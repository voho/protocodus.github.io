// A strip is one playable sound: a play button, a name and a print that shows the
// position and takes you anywhere you click.
import { analyse, drawPrint } from './print.js';
import { formatTime } from './player.js';
import { t } from './i18n.js';

const PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path class="i-play" d="M4 2.2v11.6L13.6 8z"/><path class="i-pause" d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z"/></svg>';

const DRAG_SLOP_PX = 8;

/** Calls `start` where the paper is pressed and `move` while a mouse or horizontal touch drags, with 0..1 across it. */
export function scrub(paper, start, move) {
  const at = (event) => {
    const box = paper.getBoundingClientRect();
    if (!box.width) return 0;
    return Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
  };
  const release = (id) => {
    if (paper.hasPointerCapture?.(id)) paper.releasePointerCapture?.(id);
  };
  const capture = (id) => {
    try { paper.setPointerCapture?.(id); } catch { /* synthetic or already-ended pointer */ }
  };
  let touch = null;
  let sawButtons = false;
  let rafId = null;
  let pendingX = null;
  const cancelRaf = () => {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    rafId = null;
    pendingX = null;
  };
  const flushRaf = () => {
    if (rafId === null) return;
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    rafId = null;
    const next = pendingX;
    pendingX = null;
    if (next !== null) move(next);
  };
  const scheduleMove = (x) => {
    if (typeof requestAnimationFrame !== 'function') {
      move(x);
      return;
    }
    pendingX = x;
    if (rafId !== null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      const next = pendingX;
      pendingX = null;
      if (next !== null) move(next);
    });
  };
  paper.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    if (event.pointerType === 'mouse') {
      sawButtons = Boolean(event.buttons);
      capture(event.pointerId);
      cancelRaf();
      start(at(event));
      return;
    }
    // Wait for a horizontal slop threshold before engaging so vertical scrolling passes through.
    if (touch) return;
    touch = { id: event.pointerId, startX: event.clientX, startY: event.clientY, active: false, cancelled: false };
  });
  paper.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'mouse') {
      if (paper.hasPointerCapture?.(event.pointerId)) {
        if (event.buttons) sawButtons = true;
        else if (sawButtons && event.buttons === 0) {
          sawButtons = false;
          cancelRaf();
          release(event.pointerId);
          return;
        }
        scheduleMove(at(event));
      }
      return;
    }
    if (!touch || event.pointerId !== touch.id || touch.cancelled) return;
    if (!touch.active) {
      const dx = Math.abs(event.clientX - touch.startX);
      const dy = Math.abs(event.clientY - touch.startY);
      if (dy >= DRAG_SLOP_PX && dy > dx) {
        touch.cancelled = true;
        return;
      }
      if (dx < DRAG_SLOP_PX) return;
      touch.active = true;
      capture(event.pointerId);
      cancelRaf();
      start(at(event));
      return;
    }
    scheduleMove(at(event));
  });
  paper.addEventListener('pointerup', (event) => {
    if (event.pointerType === 'mouse') {
      sawButtons = false;
      flushRaf();
      release(event.pointerId);
      return;
    }
    if (!touch || event.pointerId !== touch.id) return;
    const done = touch;
    touch = null;
    flushRaf();
    release(event.pointerId);
    if (!done.cancelled && !done.active && !event.button) start(at(event));
  });
  paper.addEventListener('pointercancel', (event) => {
    if (event.pointerType === 'mouse') {
      sawButtons = false;
      cancelRaf();
      release(event.pointerId);
      return;
    }
    if (touch && event.pointerId === touch.id) {
      touch = null;
      cancelRaf();
      release(event.pointerId);
    }
  });
  paper.addEventListener('lostpointercapture', (event) => {
    if (event.pointerType === 'mouse') {
      sawButtons = false;
      cancelRaf();
      return;
    }
    if (touch && event.pointerId === touch.id && touch.active) {
      touch = null;
      cancelRaf();
    }
  });
  return cancelRaf;
}

export class Strips {
  constructor(player) {
    this.player = player;
    this.strips = new Map();
    this.resize = new ResizeObserver((entries) => {
      for (const { target } of entries) this._draw(this.strips.get(target.dataset.key));
    });
  }

  /**
   * Fills `host` with a strip. `span` is how many seconds the full width stands for, so that
   * strips under each other line up; leave it out to fill the width. `shared` strips stand on the
   * clock that Before and After share, and show one playhead between them. `actions` makes the
   * buttons at its end. `pick` is for a strip that shows more than it plays: pressing it moves the
   * part that plays, `{ total, at, move }` in seconds.
   */
  mount(host, options) {
    const { key, number, note = '', inks, span, shared, actions, prepare, pick } = options;
    const label = t(options.label);
    this.unmount(key);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'strip-play';
    button.innerHTML = PLAY;
    const kind = key.replace(/^track-.*/, 'track');
    button.dataset.analyticsCta = `play-${kind}`;
    button.addEventListener('click', () => this._go(strip));

    const text = document.createElement('div');
    text.className = 'strip-text';
    const name = document.createElement('span');
    name.className = 'strip-name';
    name.title = label;
    if (number) {
      const num = document.createElement('span');
      num.className = 'num strip-num';
      num.textContent = number;
      name.append(num, ' ');
    }
    name.append(label);
    const sub = document.createElement('span');
    sub.className = 'strip-note';
    sub.textContent = t(note);
    text.append(name, sub);

    const paper = document.createElement('div');
    paper.className = 'strip-paper';
    paper.tabIndex = 0;
    paper.dataset.analyticsCta = `position-${kind}`;
    paper.setAttribute('role', 'slider');
    paper.setAttribute('aria-label', t('Position in {name}', { name: label }));
    paper.setAttribute('aria-valuemin', '0');
    paper.setAttribute('aria-valuemax', '0');
    paper.setAttribute('aria-valuenow', '0');
    const canvas = document.createElement('canvas');
    canvas.dataset.key = key;
    const head = document.createElement('i');
    head.className = 'strip-head';
    paper.append(canvas, head);
    if (pick) {
      const part = document.createElement('i');
      part.className = 'strip-part';
      part.append(head);
      paper.append(part);
    }

    const tail = document.createElement('div');
    tail.className = 'strip-actions';
    tail.append(...actions?.() || []);

    host.classList.add('strip');
    host.dataset.key = key;
    host.replaceChildren(button, text, paper, tail);
    const strip = {
      options, key, label, inks, span, shared, host, button, paper, canvas, head, sub,
      note: t(note), prepare, print: null, lastNow: -1, lastMax: -1, lastLeft: '', lastSub: '', lastValueText: '',
    };
    this.strips.set(key, strip);

    const timeAt = (x) => {
      const t = x * this._span(strip);
      return shared ? this.player.fromShared(key, t) : Math.min(t, this.player.duration(key));
    };
    const cancelScrub = pick ? scrub(paper, (x) => pick.move(x * pick.total()), (x) => pick.move(x * pick.total()))
      : scrub(
        paper,
        (x) => this._go(strip, () => timeAt(x)),
        (x) => { if (this.player.active === key) this.player.seek(timeAt(x)); },
      );
    strip.cancelScrub = cancelScrub;
    paper.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const delta = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 }[event.key];
      if (!delta && event.key !== 'Home' && event.key !== 'End') return;
      event.preventDefault();
      if (pick) {
        pick.move(event.key === 'Home' ? 0 : event.key === 'End' ? pick.total() : pick.at() + delta);
        return;
      }
      const time = () => event.key === 'Home' ? 0
        : event.key === 'End' ? Math.max(0, this.player.duration(key) - 0.1)
        : Math.max(0, Math.min(this.player.duration(key) - 0.1, (this.player.timeOn(key) ?? 0) + delta));
      if (this.player.active === key) this.player.seek(time());
      else this._go(strip, time);
    });
    this.resize.observe(canvas);
    if (this.player.has(key)) this.refresh(key);
    this.sync();
  }

  /** Builds every strip again, in the language that was just chosen. */
  relabel() {
    for (const { host, options, print } of [...this.strips.values()]) {
      this.mount(host, options);
      this.setPrint(options.key, print);
    }
  }

  unmount(key) {
    const strip = this.strips.get(key);
    if (!strip) return;
    strip.cancelScrub?.();
    strip.cancelScrub = null;
    this.resize.unobserve(strip.canvas);
    strip.print = null;
    strip.loading = null;
    this.strips.delete(key);
  }

  dispose() {
    this.resize.disconnect();
    for (const strip of this.strips.values()) {
      strip.cancelScrub?.();
      strip.cancelScrub = null;
      strip.print = null;
      strip.loading = null;
    }
    this.strips.clear();
  }

  /** Reads the sound again after it changed. */
  refresh(key) {
    const strip = this.strips.get(key);
    if (!strip || !this.player.has(key)) return;
    strip.print = this.printOf(key);
    this._draw(strip);
  }

  /** The print of a loaded sound, made once. */
  printOf(key) {
    const source = this.player.sources.get(key);
    source.print ||= analyse(source.audio, source.sr, 640, source.scale);
    return source.print;
  }

  setNote(key, note) {
    const strip = this.strips.get(key);
    if (!strip) return;
    strip.note = strip.sub.textContent = strip.lastSub = t(note);
  }

  /** Uses a print that was made earlier, for sounds that are not loaded yet. */
  setPrint(key, print) {
    const strip = this.strips.get(key);
    if (!strip) return;
    strip.print = print;
    this._draw(strip);
  }

  /** Plays or pauses a sound, and loads it first if it has to be. */
  go(key) {
    const strip = this.strips.get(key);
    if (strip) this._go(strip);
  }

  async _go(strip, time) {
    // A second click while loading supersedes the first. A hidden sample or preview must
    // never start by itself after moving on to another step.
    const request = this.request = {};
    if (!this.player.has(strip.key)) {
      if (!strip.prepare) return;
      this.player.unlock();
      strip.loading ||= strip.prepare();
      strip.host.classList.add('is-loading');
      try {
        await strip.loading;
      } finally {
        strip.loading = null;
        strip.host.classList.remove('is-loading');
      }
      if (this.request !== request || !this.player.has(strip.key) || !strip.host.getClientRects().length) return;
    }
    if (!time) this.player.toggle(strip.key);
    else this.player.play(strip.key, time());
  }

  _span(strip) {
    return strip.span?.() || this.player.duration(strip.key);
  }

  _draw(strip) {
    if (!strip?.print) return;
    const duration = this.player.duration(strip.key);
    if (!duration || strip.options.pick) return drawPrint(strip.canvas, strip.print, strip.inks);
    const span = this._span(strip);
    if (!span) return;
    const pieces = strip.shared && this.player.pieces(strip.key)
      .map(({ from, to, at }) => ({ from: from / span, to: to / span, at: at / span }));
    drawPrint(strip.canvas, strip.print, strip.inks, Math.min(1, duration / span), pieces || undefined);
  }

  /** The sound of a difference has no strip of its own: it belongs to the step that made it. */
  _holdsActive(strip) {
    const source = this.player.sources.get(this.player.active);
    return source?.levelOf === strip.key;
  }

  /** Shows which strip plays. */
  sync() {
    for (const strip of this.strips.values()) {
      const active = this._holdsActive(strip);
      const playing = this.player.active === strip.key && this.player.playing;
      strip.host.classList.toggle('is-active', active);
      if (!active && strip.lastSub !== strip.note) {
        strip.sub.textContent = strip.lastSub = strip.note;
      }
      strip.host.classList.toggle('is-playing', playing);
      strip.button.setAttribute('aria-label', t(playing ? 'Pause {name}' : 'Play {name}', { name: strip.label }));
      const { pick } = strip.options;
      const maxSec = Math.round(pick?.total() ?? this.player.duration(strip.key));
      strip.paper.setAttribute('aria-valuemax', String(maxSec));
      strip.lastMax = maxSec;
      if (pick) {
        const atSec = Math.round(pick.at());
        const atText = formatTime(pick.at());
        strip.paper.setAttribute('aria-valuenow', String(atSec));
        strip.paper.setAttribute('aria-valuetext', atText);
        strip.lastNow = atSec;
        strip.lastValueText = atText;
      } else if (!active) {
        strip.paper.setAttribute('aria-valuenow', '0');
        strip.paper.removeAttribute('aria-valuetext');
        strip.lastNow = -1;
        strip.lastValueText = '';
      }
    }
    this.moveHeads();
  }

  /** Only the active strip has a playhead, so that there is one answer to where the sound is.
   * It runs through both strips of a pair. */
  moveHeads() {
    const { active } = this.player;
    const activeSource = this.player.sources.get(active);
    const inPair = this.strips.get(active)?.shared;
    for (const strip of this.strips.values()) {
      const span = this._span(strip);
      const holds = this._holdsActive(strip);
      const follows = inPair && strip.shared && this.player.timeOn(strip.key) !== null;
      strip.head.hidden = !(holds || follows) || !span;
      if (strip.head.hidden) continue;
      const t = this.player.time();
      const at = strip.shared ? this.player.toShared(active, t) : t;
      const left = `${Math.min(100, (at / span) * 100)}%`;
      if (strip.lastLeft !== left) {
        strip.lastLeft = left;
        strip.head.style.left = left;
      }
      if (!holds || strip.options.pick) continue;
      const dur = this.player.duration();
      const tStr = formatTime(t);
      if (!activeSource?.loops) {
        const label = `${tStr} / ${formatTime(dur)}`;
        if (strip.lastSub !== label) strip.sub.textContent = strip.lastSub = label;
      }
      const maxRound = Math.round(dur);
      if (strip.lastMax !== maxRound) {
        strip.paper.setAttribute('aria-valuemax', String(maxRound));
        strip.lastMax = maxRound;
      }
      const nowRound = Math.round(t);
      if (strip.lastNow !== nowRound) {
        strip.paper.setAttribute('aria-valuenow', String(nowRound));
        strip.lastNow = nowRound;
      }
      if (strip.lastValueText !== tStr) {
        strip.paper.setAttribute('aria-valuetext', tStr);
        strip.lastValueText = tStr;
      }
    }
  }
}
