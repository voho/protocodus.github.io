/* The read-out: a broadcast-style time-trial overlay, in DOM.

   Text stays native so it is sharp at every render scale, and there is as
   little of it as a time trial needs, because the picture is the point: the
   clock and the course line top left, the speed top right, one line in the
   middle when something has happened, and nothing else.

   Everything arrives through `update(view, …)`; this file imports nothing
   from the bike, the run or the track. Text is written only when the string
   to show has changed, meters move by transform, and anything that fades
   does it in CSS, so a steady read-out costs the page no layout at all.

   The curtain's menu behaviour (controller focus, the Tab trap, help that
   does not start a run) lives here too, as in Alpen. */

import { HUD } from './config.js';

const MEDALS = ['gold', 'silver', 'bronze'];
const capital = (word) => word[0].toUpperCase() + word.slice(1);

/* ==========================================================================
   Formatting — pure, tested in Node
   ========================================================================== */

/* m:ss.cc, truncated: a clock never shows a time that has not been reached,
   and the hundredths are worked out in whole numbers so that 59.999 s is
   0:59.99 and not 0:60.00. */
export function formatTime(seconds) {
  const cs = Math.floor(Math.max(0, seconds) * 100 + 1e-6);
  const minutes = Math.floor(cs / 6000);
  const rest = cs - minutes * 6000;
  return `${minutes}:${String(Math.floor(rest / 100)).padStart(2, '0')}.${String(rest % 100).padStart(2, '0')}`;
}

/* A gap in signed whole hundredths, rounded half away from zero. The chip,
   its tone and the spoken split all read this one number, so they cannot
   disagree (Math.round alone takes −0.005 to 0 and +0.005 to 1). */
const gapCs = (delta) => Math.sign(delta) * Math.round(Math.abs(delta) * 100);
// Hundredths as the clock shows them: truncated.
const clockCs = (seconds) => Math.floor(Math.max(0, seconds) * 100 + 1e-6);

/* A gap to the best: −0.42 ahead, +1.08 behind, with a true minus sign so
   the two are the same width. Over a minute it grows a minutes field. */
export function formatDelta(delta) {
  const cs = gapCs(delta);
  if (cs === 0) return '±0.00';
  const size = Math.abs(cs);
  return (cs > 0 ? '+' : '−') + (size >= 6000 ? formatTime(size / 100) : (size / 100).toFixed(2));
}

// 'ahead' | 'behind' | 'level', by what formatDelta will show.
export function deltaTone(delta) {
  const cs = gapCs(delta);
  return cs < 0 ? 'ahead' : cs > 0 ? 'behind' : 'level';
}

// The best medal the clock has not yet run past: { medal, time }, or null.
export function nextTarget(time, medals) {
  if (!medals) return null;
  for (const medal of MEDALS) {
    if (time <= medals[medal]) return { medal, time: medals[medal] };
  }
  return null;
}

/* The line under a finish time: how the run compares with the best before
   it, and how far the next medal up was. `previous` is that earlier best.
   The gap to the best is the difference of the two times as the screen
   shows them, so the player can check the sum. The gap to a medal rounds
   up: a run that missed gold by 4 ms missed it, and "0.00 s away" would
   say otherwise. */
export function finishNote({ time, medal, improved, previous }, medals) {
  const parts = [];
  const gap = previous == null ? 0 : (clockCs(time) - clockCs(previous)) / 100;
  if (previous == null) parts.push('First time down: that is the time to beat.');
  else if (improved) parts.push(gapCs(gap) === 0 ? 'A new personal best.' : `A new personal best, ${formatDelta(gap)} on the old one.`);
  else parts.push(`${formatDelta(gap)} on your best.`);
  const above = MEDALS[(medal ? MEDALS.indexOf(medal) : MEDALS.length) - 1];
  if (above && medals) {
    const short = Math.ceil((time - medals[above]) * 100 - 1e-6) / 100;
    parts.push(`${capital(above)} was ${short.toFixed(2)}\u00a0s away.`);
  }
  return parts.join(' ');
}

// What a screen reader is told at a checkpoint: the chip's number.
export function splitSpeech(index, delta) {
  if (!Number.isFinite(delta)) return `Split ${index}`;
  const tone = deltaTone(delta);
  if (tone === 'level') return `Split ${index}, level with your best`;
  return `Split ${index}, ${(Math.abs(gapCs(delta)) / 100).toFixed(2)} seconds ${tone}`;
}

/* ==========================================================================
   The overlay
   ========================================================================== */

const CRASH = { text: 'Crash', tone: 'bad', skip: true };
const WRONG_WAY = { text: 'Wrong way', tone: 'warn', skip: false };

export function createHud(root) {
  root.insertAdjacentHTML('beforeend', `
    <div class="ride-ui" data-hud="ride" hidden aria-hidden="true">
      <section class="ride-clock">
        <p class="ride-eyebrow" data-hud="section"></p>
        <div class="clock-line"><strong data-hud="time">0:00.00</strong><b class="split-chip" data-hud="split" hidden></b></div>
        <div class="progress-line"><i data-hud="progress"></i><span data-hud="ticks"></span></div>
        <p class="targets"><span data-hud="best" hidden></span><span data-hud="target" hidden></span></p>
      </section>
      <section class="ride-speed">
        <div class="speed-line"><strong data-hud="speed">0</strong><span>km/h</span></div>
        <p class="assist-line" data-hud="assist"></p>
      </section>
      <div class="ride-event">
        <div class="event-card" data-hud="event" hidden>
          <p class="event-name" data-hud="event-name"></p>
          <p class="event-sub" data-hud="event-sub" hidden><span data-input-help="keyboard"><kbd>Space</kbd> to skip</span><span data-input-help="gamepad"><kbd>A</kbd> to skip</span><span data-input-help="touch">Tap <kbd>Hop</kbd> to skip</span></p>
        </div>
        <p class="ride-tools" data-hud="audio-unlock" hidden>Tap or press a key for sound</p>
      </div>
      <div class="ride-charge" data-hud="charge" hidden><p>Crouch</p><i class="meter"><i data-hud="charge-fill"></i></i></div>
      <p class="ride-hint" data-hud="hint">
        <span data-input-help="keyboard"><span><kbd>W</kbd> pedal</span><span><kbd>A</kbd> <kbd>D</kbd> steer</span><span><kbd>S</kbd> brake</span><span><kbd>Space</kbd> hold, release to hop</span></span>
        <span data-input-help="gamepad"><span><kbd>RT</kbd> pedal</span><span><kbd>Stick</kbd> steer</span><span><kbd>LT</kbd> brake</span><span><kbd>A</kbd> hold, release to hop</span></span>
        <span data-input-help="touch"><span>Hold <kbd>Pedal</kbd> to go</span><span>Hold <kbd>Hop</kbd> then let go to jump</span></span>
      </p>
    </div>`);
  const fields = Object.fromEntries([...root.querySelectorAll('[data-hud]')].map((node) => [node.dataset.hud, node]));
  const readout = root.querySelector('[data-readout]');
  const callout = root.querySelector('[data-callout]');
  const curtain = document.querySelector('.curtain');
  const guide = curtain?.querySelector('.control-guide');
  const guideSummary = guide?.querySelector('summary');
  const primaryButton = curtain?.querySelector('.drop-in');
  const exitLink = curtain?.querySelector('.exit-link');
  const menuScroller = curtain?.querySelector('.curtain-inner');
  // The result and pause screens are the curtain's own markup, filled from here.
  const panel = Object.fromEntries(['finish-time', 'finish-note', 'finish-flag', 'finish-medal', 'finish-best',
    'finish-splits', 'pause-time', 'pause-best', 'pause-note', 'sound-off']
    .map((name) => [name, curtain?.querySelector(`[data-${name}]`)]));

  let medals = null;
  let lastMode = '';
  let lastTime = 0;
  let shownCs = -1;        // the hundredths the clock shows, so it is formatted only when they change
  const meters = {};       // the scale each meter was last given
  let lastSection = '';
  let lastSplit = null;
  let lastBest = null;
  let lastMuted = null;
  let splitLeft = 0;
  let flash = null;        // the timed banner: { text, tone, skip }
  let flashLeft = 0;
  let shown = null;        // whichever banner is on screen
  let ridden = 0;          // seconds at riding speed this run; the hints go after HUD.hintFor
  let drawIn = 0, sayIn = 0;
  let inputDevice = document.body.dataset.inputDevice || 'keyboard';
  let controllerFocus = null;

  // Written only on change: a steady read-out costs the DOM nothing.
  const text = (name, value) => {
    if (fields[name].textContent !== value) fields[name].textContent = value;
  };
  const hidden = (name, value) => {
    if (fields[name].hidden !== value) fields[name].hidden = value;
  };
  const mark = (name, key, value) => {
    if (fields[name].dataset[key] !== value) fields[name].dataset[key] = value;
  };
  // Compared as a number: building the transform string every frame was
  // most of what a steady read-out allocated.
  const meter = (name, value) => {
    const scale = Math.round(Math.max(0, Math.min(1, value)) * 1000) / 1000;
    if (meters[name] === scale) return;
    meters[name] = scale;
    fields[name].style.transform = `scaleX(${scale})`;
  };
  const say = (words) => {
    if (callout) callout.textContent = words;
  };

  /* --- the curtain as a menu --------------------------------------------- */

  const menuTargets = () => (curtain
    ? [...curtain.querySelectorAll('button, summary, a[href], input')]
      .filter((node) => !node.disabled && node.getClientRects().length)
    : []);
  function clearControllerFocus() {
    if (controllerFocus) delete controllerFocus.dataset.controllerFocus;
    controllerFocus = null;
  }
  function focusMenu(target) {
    if (controllerFocus !== target) {
      clearControllerFocus();
      controllerFocus = target;
      target.dataset.controllerFocus = 'true';
    }
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  }

  /* Help is taller than a landscape menu, and a controller has no wheel.
     While the open help's summary has focus, the stick pages through the
     text before it moves on to another control (as in Alpen). Layout is read
     only on a press, never by an idle menu. */
  function scrollGuide(direction) {
    if (!guide?.open || document.activeElement !== guideSummary || !menuScroller?.clientHeight) return false;
    const top = menuScroller.getBoundingClientRect().top + (menuScroller.clientTop || 0);
    const current = menuScroller.scrollTop;
    const limit = Math.max(0, menuScroller.scrollHeight - menuScroller.clientHeight);
    const start = Math.min(limit, Math.max(0, current + guideSummary.getBoundingClientRect().top - top));
    const end = Math.max(start, Math.min(limit,
      current + guide.getBoundingClientRect().bottom - top - menuScroller.clientHeight));
    if (direction > 0 ? current >= end - 1 : current <= start + 1) return false;
    const step = Math.max(40, menuScroller.clientHeight * 0.75);
    menuScroller.scrollTop = direction > 0
      ? Math.min(end, Math.max(start, current + step)) : Math.max(start, current - step);
    return true;
  }

  function menu(action) {
    if (!curtain || lastMode === 'playing' || lastMode === 'crash') return false;
    if (action === 'back') {
      if (!guide?.open) return false;
      guide.open = false;
      if (guideSummary) focusMenu(guideSummary);
      return true;
    }
    if (!['next', 'previous', 'activate'].includes(action)) return false;
    const targets = menuTargets();
    const at = targets.indexOf(document.activeElement);
    if (action === 'activate') {
      const target = at >= 0 ? targets[at] : targets.includes(primaryButton) ? primaryButton : null;
      if (!target) return false;
      focusMenu(target);
      target.click();
      return true;
    }
    if (!targets.length) return false;
    const direction = action === 'next' ? 1 : -1;
    if (at >= 0 && scrollGuide(direction)) return true;
    const next = direction < 0 ? (at <= 0 ? targets.length - 1 : at - 1) : (at + 1) % targets.length;
    focusMenu(targets[next]);
    return true;
  }

  // Help and navigation must not trigger the curtain's click-anywhere start.
  // Browser chords pass through before any menu state or focus is changed.
  exitLink?.addEventListener('click', (event) => event.stopPropagation());
  exitLink?.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    clearControllerFocus();
    if (event.key !== 'Tab' && event.key !== 'Escape') event.stopPropagation();
  });
  guide?.addEventListener('click', (event) => event.stopPropagation());
  guide?.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    clearControllerFocus();
    if (event.key === 'Tab' || (event.key === 'Escape' && !guide.open)) return;
    event.stopPropagation();
    if (event.key === 'Escape') {
      guide.open = false;
      guideSummary.focus();
    }
  });
  curtain?.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    clearControllerFocus();
    if (event.key !== 'Tab') return;
    event.preventDefault();
    event.stopPropagation(); // Tab must never become the game's "any key".
    const targets = menuTargets();
    if (!targets.length) return;
    const at = targets.indexOf(document.activeElement);
    const next = event.shiftKey ? (at <= 0 ? targets.length - 1 : at - 1) : (at + 1) % targets.length;
    targets[next].focus();
  });
  curtain?.addEventListener('pointerdown', clearControllerFocus, true);

  /* --- the course, the size, the device ---------------------------------- */

  /* Once, from main: where the checkpoints fall along the course (0..1 of
     the way from start to finish) and the medal times in seconds. */
  function setCourse(course) {
    medals = course.medals ?? null;
    fields.ticks.replaceChildren(...course.ticks.map((at) => {
      const tick = document.createElement('i');
      tick.style.left = `${(at * 100).toFixed(2)}%`;
      return tick;
    }));
    drawIn = 0;
  }

  // The safe-area insets arrive measured, in CSS pixels; the stylesheet
  // falls back to env() until they do. Everything else scales in CSS.
  function setSize(width, height, insets = null) {
    if (insets) {
      for (const edge of ['top', 'right', 'bottom', 'left']) {
        root.style.setProperty(`--hud-inset-${edge}`, `${insets[edge] || 0}px`);
      }
    }
    drawIn = 0;
  }

  function setInputDevice(device) {
    if (!['keyboard', 'gamepad', 'touch'].includes(device)) return;
    if (device !== 'gamepad') clearControllerFocus();
    if (device === inputDevice) return;
    inputDevice = device;
    // CSS selects retained help nodes, so switching never rebuilds a focused menu.
    document.body.dataset.inputDevice = device;
  }

  /* --- banners ----------------------------------------------------------- */

  /* One line in the middle of the screen for `hold` seconds. A crash and
     riding the wrong way are states, not moments: they come from the view,
     take the line for as long as they last, and this waits behind them. */
  function banner(words, tone = '', hold = HUD.bannerHold) {
    flash = { text: words, tone, skip: false };
    flashLeft = hold;
    say(words);
  }

  /* --- the result and the pause ------------------------------------------ */

  /* The finish panel. `result` = { time, medal: 'gold'|'silver'|'bronze'|null,
     best, improved, splits: [{ name, time, delta }] }, delta null where there
     was no earlier best to compare with. */
  function finish(result) {
    if (!curtain) return;
    panel['finish-time'].textContent = formatTime(result.time);
    panel['finish-note'].textContent = finishNote({ ...result, previous: lastBest }, medals);
    panel['finish-flag'].hidden = !result.improved;
    panel['finish-medal'].textContent = result.medal ? capital(result.medal) : 'No medal';
    panel['finish-medal'].dataset.medal = result.medal ?? 'none';
    panel['finish-best'].textContent = result.best == null ? '—' : formatTime(result.best);
    panel['finish-splits'].replaceChildren(...result.splits.map((split) => {
      const row = document.createElement('li');
      const name = document.createElement('b');
      const time = document.createElement('span');
      const delta = document.createElement('i');
      name.textContent = split.name;
      time.textContent = formatTime(split.time);
      if (split.delta != null) {
        delta.textContent = formatDelta(split.delta);
        delta.dataset.tone = deltaTone(split.delta);
      }
      row.append(name, time, delta);
      return row;
    }));
    // The result opens at its top, whatever the pause screen was scrolled to.
    if (menuScroller) menuScroller.scrollTop = 0;
    say(`Finished in ${formatTime(result.time)}. ${result.medal ? `${capital(result.medal)} medal. ` : ''}${panel['finish-note'].textContent}`);
  }

  function showPause(view) {
    if (!panel['pause-time']) return;
    panel['pause-time'].textContent = formatTime(view.time);
    panel['pause-best'].textContent = view.best == null ? '—' : formatTime(view.best);
    panel['pause-note'].textContent = view.section
      ? `Paused in ${view.section}. The clock is stopped.` : 'Paused. The clock is stopped.';
  }

  /* --- every frame ------------------------------------------------------- */

  function newRun() {
    lastSection = '';
    lastSplit = null;
    splitLeft = 0;
    flash = null;
    ridden = 0;
    hidden('split', true);
    mark('hint', 'gone', 'false');
  }

  function drawNumbers(view) {
    text('speed', String(Math.round(view.speed * 3.6)));
    text('assist', view.assist === 'sim' ? 'Sim' : 'Assisted');
    hidden('best', view.best == null);
    if (view.best != null) text('best', `Best ${formatTime(view.best)}`);
    const target = nextTarget(view.time, medals);
    hidden('target', !target);
    if (target) {
      text('target', `${capital(target.medal)} ${formatTime(target.time)}`);
      mark('target', 'medal', target.medal);
    }
  }

  /* `view` is the design's list plus `muted` (the sound banner and the menu
     notice) and `canSkip` (a press ends the crash now, so say so). */
  function update(view, dt, needsGesture = false) {
    const riding = view.mode === 'playing' || view.mode === 'crash';
    const modeChanged = view.mode !== lastMode;
    if (modeChanged) {
      const from = lastMode;
      lastMode = view.mode;
      hidden('ride', !riding);
      if (riding) {
        if (from !== 'paused' && from !== 'playing' && from !== 'crash') newRun();
        clearControllerFocus();
        if (guide) guide.open = false;
        // A focused drop-in button must not intercept Space during riding.
        if (curtain?.contains(document.activeElement)) document.activeElement.blur();
      } else {
        if (view.mode === 'paused') showPause(view);
        if (!menuTargets().includes(document.activeElement)) curtain?.focus({ preventScroll: true });
      }
      drawIn = 0;
    }
    // A clock that has gone backwards is a restart from the gate.
    if (view.time < lastTime) newRun();
    lastTime = view.time;
    // The menus have no ♪ button on them, so a mute made there is said in words.
    const soundOff = panel['sound-off'];
    if (soundOff && soundOff.hidden === !!view.muted) soundOff.hidden = !view.muted;
    if (!riding) {
      // The best as it stood before a finish, for the result's comparison.
      if (view.mode !== 'finished') lastBest = view.best;
      return;
    }
    lastBest = view.best;

    const cs = clockCs(view.time);
    if (cs !== shownCs) {
      shownCs = cs;
      text('time', formatTime(view.time));
    }
    meter('progress', view.progress);
    // The preload bar is a transform, so it can follow every frame too.
    hidden('charge', !(view.preload > 0.02));
    meter('charge-fill', view.preload);
    hidden('audio-unlock', !needsGesture);

    if (view.section !== lastSection) {
      lastSection = view.section;
      text('section', view.section);
      if (view.section) banner(view.section, 'section', HUD.sectionHold);
    }
    if (view.split !== lastSplit) {
      lastSplit = view.split;
      hidden('split', !view.split);
      if (view.split) {
        const { index, delta } = view.split;
        const known = Number.isFinite(delta);
        text('split', known ? formatDelta(delta) : `Split ${index}`);
        mark('split', 'tone', known ? deltaTone(delta) : 'level');
        splitLeft = HUD.splitHold;
        say(splitSpeech(index, delta));
      }
    }
    if (splitLeft > 0) {
      splitLeft -= dt;
      if (splitLeft <= 0) hidden('split', true);
    }
    if (view.muted !== lastMuted) {
      if (lastMuted !== null) banner(view.muted ? 'Sound off' : 'Sound on');
      lastMuted = view.muted;
    }

    if (flashLeft > 0) {
      flashLeft -= dt;
      if (flashLeft <= 0) flash = null;
    }
    const next = view.mode === 'crash' ? CRASH : view.wrongWay ? WRONG_WAY : flash;
    if (next !== shown) {
      shown = next;
      hidden('event', !next);
      if (next) {
        text('event-name', next.text);
        mark('event', 'tone', next.tone);
        if (next !== flash) say(next.text);
      }
    }
    // Only offered while main says a press would really end the crash.
    hidden('event-sub', !(next?.skip && view.canSkip));

    if (ridden < HUD.hintFor && view.speed > HUD.hintSpeed) {
      ridden += dt;
      if (ridden >= HUD.hintFor) mark('hint', 'gone', 'true');
    }

    drawIn -= dt;
    if (drawIn <= 0) {
      drawIn = HUD.numbersEvery;
      drawNumbers(view);
    }
    sayIn -= dt;
    if (readout && sayIn <= 0) {
      sayIn = HUD.speakEvery;
      const words = `${formatTime(view.time).slice(0, -3)}, ${Math.round(view.speed * 3.6)} kilometres per hour`
        + (view.section ? `, ${view.section}.` : '.');
      if (readout.textContent !== words) readout.textContent = words;
    }
  }

  return { update, banner, finish, setCourse, setInputDevice, menu, setSize };
}
