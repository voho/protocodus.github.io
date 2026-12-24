/* Shared controls, the adventure and free boards, feedback, an unfinished
   board kept for next time and a clock that counts play time. */
import { randomSeed } from './rng.js';
import { THEMES, dailySeed, hourOf } from './themes.js';
import { createPictures } from './pictures.js';
import { createCalendar, dayOf, recordDay } from './calendar.js';
import { WORLDS, LEVELS_PER_WORLD, GOLDEN, TO_OPEN_NEXT, createJourney } from './journey.js';
import { createMap } from './map.js';
import { createAlbum, picture, STICKERS, GAMES } from './album.js';

// The sizes of free play, and surprises with the rules of all the worlds.
const DIFFICULTIES = ['easy', 'medium', 'hard', 'mix'];
// The curtain between two worlds: how long it takes to close, and stays.
const CLOSE_MS = 420, STAY_MS = 900;
const RUSH_MS = 180000, RUSH_EASY = 3;
const HATS = ['a party hat', 'a top hat', 'the crown'];
const HAND = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 11.5v-7a1.6 1.6 0 0 1 3.2 0V10l5 .9a2.5 2.5 0 0 1 2 2.8l-.6 4.5a3.2 3.2 0 0 1-3.2 2.8h-3.9a3.2 3.2 0 0 1-2.5-1.2L4.9 15a1.6 1.6 0 0 1 2.4-2.1L9 14.5z"/></svg>';

/* `isOwn` tells a good code of a board built by a player, in the puzzle that has such. */
export function createShell({ storageKey, sound, onNew, onReset, onHint, onUndo, isOwn }) {
  const $ = (selector) => document.querySelector(selector);
  const radios = [...document.querySelectorAll('input[name="difficulty"]')];
  const timerOut = $('[data-timer]');
  const shareButton = $('[data-action="share"]');
  const seedOut = $('[data-seed]');
  const toast = $('[data-toast]');
  const help = $('[data-dialog="help"]');
  const win = $('[data-dialog="win"]');
  const soundButton = $('[data-action="sound"]');
  const hintButton = $('[data-action="hint"]');
  const undoButton = $('[data-action="undo"]');
  const feedback = $('[data-feedback]');
  const playFeedback = feedback?.textContent || '';
  let defaultFeedback = playFeedback;
  const rushButton = $('[data-action="rush"]');
  const dailyButton = $('[data-action="daily"]');
  const canvas = $('#stage');
  const curtain = $('[data-loading]');
  const pops = $('[data-pops]');
  const progress = $('[data-progress]');
  const progressCount = $('[data-progress-count]');
  const progressDetail = $('[data-progress-detail]');
  const read = (name) => { try { return localStorage.getItem(`${storageKey}-${name}`); } catch { return null; } };
  const store = (name, value) => { try { localStorage.setItem(`${storageKey}-${name}`, value); } catch { /* private mode */ } };

  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const newButton = $('[data-action="new"]');
  const journey = createJourney(storageKey);
  // `level` is { world, index } on an adventure board and null on a free one.
  // `own` is { code, building } on a board built by a player.
  let difficulty = 'easy', seed = null, level = null, own = null, startedAt = null, elapsed = 0;
  let ticking = false, hints = 0, toastTimer = 0;
  // A rush: as many boards as three minutes hold. `used` is the time spent on
  // earlier boards and on hints.
  let rush = null, rushAgain = false;
  // The puzzle whose daily board comes after this one, on the card of a solved daily board.
  let nextDaily = null;
  // The seconds of the friend whose challenge this is, and the ending of a link that makes one of this solve.
  let rival = 0, dare = '';
  let analyticsStarted = false, analyticsFinished = false;
  const track = (event, parameters = {}) => window.protocodusAnalytics?.track(event, {
    game_name: storageKey, ...(level ? { game_mode: 'adventure', level: `${level.world}-${level.index + 1}` } : { game_mode: own ? 'own' : rush ? 'rush' : seed === dailySeed() ? 'daily' : 'puzzle', difficulty }), ...parameters,
  });
  const format = (ms) => {
    const seconds = Math.floor(ms / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  };
  const now = () => elapsed + (startedAt === null ? 0 : performance.now() - startedAt);
  const left = () => Math.max(0, RUSH_MS - rush.used - now());
  const showClock = () => {
    const text = format(rush ? left() + 999 : now());
    if (timerOut.textContent === text) return;
    timerOut.textContent = text;
    if (rush && left() < 10000) sound.tick();
    timerOut.classList.toggle('low', Boolean(rush) && left() < 10000);
  };
  const pauseClock = () => {
    if (startedAt !== null) { elapsed += performance.now() - startedAt; startedAt = null; }
  };
  const resumeClock = () => {
    if (ticking && startedAt === null && !document.hidden && !$('dialog[open]')) startedAt = performance.now();
  };
  // Four ticks a second keep the clock prompt; only a new second touches the page.
  setInterval(() => {
    if (startedAt === null) return;
    showClock();
    if (rush && !left()) endRush();
  }, 250);
  /* The board an address names. A friend's challenge ends in the seconds they took. */
  const parse = (hash) => {
    const dare = /^(.+)~([1-9]\d{0,3})$/.exec(hash);
    if (dare) { const wanted = parse(dare[1]); return wanted && { ...wanted, rival: Number(dare[2]) }; }
    const free = /^#(easy|medium|hard|mix)-([a-z0-9]{3,16})$/i.exec(hash);
    if (free) return { difficulty: free[1].toLowerCase(), seed: free[2].toLowerCase() };
    const built = /^#own-([a-z0-9]+)$/i.exec(hash)?.[1].toLowerCase();
    if (built) return isOwn?.(built) ? { own: built } : null;
    const step = /^#([a-z]+)-([1-9]|10)$/i.exec(hash);
    return step && WORLDS.includes(step[1].toLowerCase()) ? { level: { world: step[1].toLowerCase(), index: step[2] - 1 } } : null;
  };

  function load(nextDifficulty, nextSeed, run = null) {
    rush = run;
    difficulty = DIFFICULTIES.includes(nextDifficulty) ? nextDifficulty : 'medium';
    seed = nextSeed;
    level = own = null;
    if (!rush) store('difficulty', difficulty);
    open(`#${difficulty}-${seed}`, rush ? `${rush.score} solved` : seed === dailySeed() ? 'Today' : dayOf(seed)?.toLocaleDateString('en', { day: 'numeric', month: 'short' }) || seed);
  }
  function loadLevel(world, index) {
    rush = own = null;
    level = { world, index };
    seed = String(index + 1);
    open(`#${world}-${index + 1}`, index === GOLDEN ? 'Golden' : `${THEMES[world].label} ${index + 1}`);
  }
  /* A board a player has built, to play or to work on. */
  function loadOwn(code, building = false) {
    rush = level = null;
    own = { code, building };
    seed = code;
    open(`#own-${code}`, building ? 'Share' : 'Homemade');
  }
  function open(hash, name) {
    dropHand();
    document.body.classList.toggle('building', Boolean(own?.building));
    defaultFeedback = own?.building ? feedback.dataset.build : playFeedback;
    newButton.disabled = false;
    // The boards of a rush leave no trace: the one before it is still the last.
    if (!rush) { history.replaceState(null, '', hash); store('last', hash); }
    radios.forEach((radio) => { radio.checked = !level && !own && radio.value === difficulty; });
    seedOut.textContent = name;
    shareButton.disabled = Boolean(rush);
    // A board left unfinished comes back as it was.
    let kept = null;
    try { kept = JSON.parse(read('kept')); } catch { /* nothing sensible stored */ }
    if (kept?.hash !== hash) kept = null;
    startedAt = null; elapsed = kept?.elapsed || 0; ticking = false; hints = kept?.hints || 0;
    analyticsStarted = false; analyticsFinished = false;
    document.body.classList.toggle('rushing', Boolean(rush));
    rushButton?.setAttribute('aria-pressed', String(Boolean(rush)));
    showClock();
    hintButton.disabled = false;
    const badge = hintButton.querySelector('[data-hints]');
    if (badge) badge.textContent = hints ? String(hints) : '';
    if (undoButton) undoButton.disabled = true;
    rushAgain = false;
    nextDaily = null;
    rival = 0;
    tickDaily();
    if (win.open) win.close();
    toast.classList.remove('on');
    if (feedback) feedback.textContent = defaultFeedback;
    dailyButton?.setAttribute('aria-pressed', String(!level && !own && seed === dailySeed()));
    const newLabel = newButton.querySelector('span');
    if (newLabel) newLabel.textContent = own ? (own.building ? 'Play' : 'Change') : level ? 'Next' : rush ? 'Skip' : 'New';
    const resetLabel = $('[data-action="reset"] span');
    if (resetLabel) resetLabel.textContent = own?.building ? 'Clear' : 'Again';
    newButton.classList.toggle('next', Boolean(level || own));
    newButton.setAttribute('aria-label', own ? (own.building ? 'Play this board' : 'Change this board') : level ? 'Next board' : rush ? 'Skip this board' : 'New puzzle');
    onNew(difficulty, seed, { level, own, world: level?.world || (rush && document.body.dataset.world), kept: kept?.state || null, assisted: hints > 0 });
  }
  /* To a board of the adventure, behind a curtain when it is in another world. */
  function travel(world, index) {
    const { classList, dataset } = document.body;
    if (classList.contains('travelling')) return;
    const hour = hourOf(index), sameWorld = world === dataset.world;
    if (reduced || (sameWorld && level && hourOf(level.index) === hour)) { loadLevel(world, index); return; }
    if (win.open) win.close();
    curtain.dataset.to = world;
    curtain.querySelector('[data-loading-text]').textContent = (sameWorld && ['Morning', 'Evening', 'Night', 'Golden board'][hour]) || THEMES[world].label;
    classList.add('travelling');
    setTimeout(() => loadLevel(world, index), CLOSE_MS);
    setTimeout(() => classList.remove('travelling'), CLOSE_MS + STAY_MS);
  }
  function openWanted(wanted) {
    if (wanted.own) loadOwn(wanted.own);
    else if (wanted.level) loadLevel(wanted.level.world, wanted.level.index);
    else load(wanted.difficulty, wanted.seed);
    if (!wanted.rival) return;
    rival = wanted.rival;
    seedOut.textContent = `Beat ${format(rival * 1000)}`;
    showToast(`A friend did this board in ${format(rival * 1000)}. Can you beat that?`, 7000);
  }
  /* On to another board: the next of the adventure, or a fresh free one. */
  function advance() {
    if (newButton.disabled) return;
    if (own) { loadOwn(own.code, !own.building); return; }
    if (rush) { rushBoard(); return; }
    if (!level) { shell.fresh(); return; }
    const next = journey.next(level.world, level.index);
    travel(next.world, next.index);
  }

  function startRush() {
    rush = { used: 0, score: 0, running: false };
    elapsed = 0; startedAt = null;
    rushBoard();
    showToast('Three minutes! Solve as many boards as you can. A hint costs 15 seconds.', 6000);
  }
  function rushBoard() {
    pauseClock();
    rush.used += elapsed;
    load(rush.score < RUSH_EASY ? 'easy' : 'medium', randomSeed(), rush);
    // The clock waits for the first move of the rush, not of every board.
    if (rush.running) { ticking = true; resumeClock(); }
  }
  function endRush() {
    pauseClock();
    ticking = false;
    const { score } = rush, best = Number(read('rush-best')) || 0;
    if (score > best) store('rush-best', String(score));
    track('game_end', { result: 'complete', score, duration_seconds: RUSH_MS / 1000 });
    rush = null;
    rushAgain = true;
    if (score) sound.win();
    document.body.classList.remove('rushing');
    rushButton?.setAttribute('aria-pressed', 'false');
    showResult({
      eyebrow: 'Time is up', title: score ? `${score} board${score === 1 ? '' : 's'} in three minutes!` : 'So close!', big: String(score),
      stars: score >= 8 ? 3 : score >= 4 ? 2 : score ? 1 : 0,
      note: score > best ? (best ? `A new record, up from ${best}!` : 'Your first record. Can you beat it?') : best ? `Your record is ${best}.` : 'Your first board is waiting.',
    });
  }

  /* The card at the end of a board or a rush. */
  const solvedTitle = win.querySelector('h2').textContent;
  function showResult({ eyebrow = 'Solved', title = solvedTitle, big, stars, note }) {
    win.querySelector('.eyebrow').textContent = eyebrow;
    win.querySelector('h2').textContent = title;
    win.querySelector('[data-win-time]').textContent = big;
    win.querySelector('[data-win-note]').textContent = note;
    const rating = win.querySelector('[data-win-stars]');
    rating.setAttribute('data-stars', String(stars));
    rating.setAttribute('aria-label', `${stars} of 3 stars`);
    win.querySelector('[data-action="next"] span').textContent = rushAgain ? 'Again' : own ? 'Change' : nextDaily ? nextDaily[0].toUpperCase() + nextDaily.slice(1) : 'Next';
    win.querySelector('[data-action="harder"]').hidden = rushAgain || Boolean(level || own) || ['hard', 'mix'].includes(difficulty);
    win.querySelector('[data-action="win-map"]').hidden = !level && !own && !rushAgain;
    win.querySelector('[data-action="stay"]').hidden = win.querySelector('[data-action="dare"]').hidden = rushAgain;
    const fresh = album.collect(), row = win.querySelector('[data-win-stickers]');
    row.hidden = !fresh.length;
    row.innerHTML = fresh.slice(0, 3).map((sticker) => `<i class="sticker" style="${picture(sticker)}"></i>`).join('') + `<b>New sticker${fresh.length > 1 ? 's' : ''}!<small>Use ${fresh.length > 1 ? 'them' : 'it'} in a picture</small></b>`;
    if (!win.open) win.showModal();
  }

  function showToast(text, ms = 2600) {
    clearTimeout(toastTimer);
    // It waits for the board to be in sight.
    if (!document.body.classList.contains('ready') || help.open) { toastTimer = setTimeout(() => showToast(text, ms), 300); return; }
    toast.textContent = text;
    toast.classList.add('on');
    toastTimer = setTimeout(() => toast.classList.remove('on'), ms);
  }
  /* A hand that shows the first move again and again until the player makes it. */
  let hand = null, handTimer = 0;
  function dropHand() { clearTimeout(handTimer); hand?.remove(); hand = null; }
  function moveHand(points) {
    // It waits for the rules to be read.
    if ($('dialog[open]')) { handTimer = setTimeout(() => moveHand(points), 400); return; }
    if (!hand) { hand = document.createElement('i'); hand.className = 'hand'; hand.innerHTML = HAND; pops.append(hand); }
    const spots = points(), last = spots.length - 1, total = 900 + spots.length * 380;
    const at = ({ x, y }, size) => `translate(${x}px, ${y}px) scale(${size})`;
    const run = hand.animate([
      { opacity: 0, transform: at(spots[0], 1.3), offset: 0 },
      { opacity: 1, transform: at(spots[0], 1.3), offset: 300 / total },
      ...spots.map((spot, i) => ({ opacity: 1, transform: at(spot, 1), offset: (480 + i * 380) / total })),
      { opacity: 1, transform: at(spots[last], 1.3), offset: (total - 250) / total },
      { opacity: 0, transform: at(spots[last], 1.3), offset: 1 },
    ], { duration: total });
    // A hand taken away still finishes its last run.
    const shown = hand;
    run.onfinish = () => { if (hand === shown) handTimer = setTimeout(() => moveHand(points), 700); };
  }
  /* The puzzles whose daily board is solved today get a tick on their tab.
     Returns the names of the others. */
  function tickDaily() {
    const left = GAMES.filter((game) => { try { return JSON.parse(localStorage.getItem(`${game}-daily`))?.day !== dailySeed(); } catch { return true; } });
    for (const tab of document.querySelectorAll('[data-game-link]')) tab.classList.toggle('daily-done', !left.includes(tab.dataset.gameLink));
    return left;
  }
  /* Solved daily boards in a row, today's included. */
  function countDaily() {
    let kept = {};
    try { kept = JSON.parse(read('daily')) || {}; } catch { /* nothing sensible stored */ }
    if (kept.day === seed) return kept.run;
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const run = kept.day === dailySeed(yesterday) ? kept.run + 1 : 1;
    store('daily', JSON.stringify({ day: seed, run }));
    return run;
  }

  const shell = {
    get difficulty() { return difficulty; }, get level() { return level; }, get seed() { return seed; }, get hints() { return hints; },
    load, loadLevel,
    get building() { return Boolean(own?.building); },
    /* The board being built is now this one, and whether it can be played. */
    keepOwn(code) { dropHand(); own.code = code; history.replaceState(null, '', `#own-${code}`); store('last', location.hash); store('own', code); },
    setReady(ready) { newButton.disabled = !ready; },
    setSize(size) { const out = $('[data-board-size]'); if (out) out.textContent = `${size} × ${size}`; },
    /* Whether this is the very first board and has never been solved. */
    isFirst: () => Boolean(level) && level.index === 0 && level.world === WORLDS[0] && !journey.stars(level.world, 0),
    guide(points) { if (!reduced) handTimer = setTimeout(() => moveHand(points), 1500); },
    hat: (world) => journey.hat(world),
    /* The player tapped a creature of this world; the first time it leaves a sticker. */
    meet() {
      const id = `${document.body.dataset.world}-creature`, sticker = album.collect(id).find((earned) => earned.id === id);
      if (!sticker) return;
      sound.number(4);
      const note = document.createElement('p');
      note.className = 'found';
      note.innerHTML = `<i class="sticker" style="${picture(sticker)}"></i><b>New sticker!</b>`;
      note.addEventListener('animationend', (event) => { if (event.target === note) note.remove(); });
      pops.append(note);
    },
    /* True the first time it is asked about `key`, ever. */
    once(key) { if (read(`met-${key}`)) return false; store(`met-${key}`, '1'); return true; },
    /* Keep an unfinished board; null forgets it. */
    keep(state) { if (!rush && !rushAgain) store('kept', state ? JSON.stringify({ hash: location.hash, elapsed: Math.round(now()), hints, state }) : ''); },
    fresh: (nextDifficulty = difficulty) => load(nextDifficulty, randomSeed()),
    /* How long to enjoy a solved board before the next thing happens; at
       night and on a golden board there are fireworks. */
    get pause() { return rush ? 700 : level && hourOf(level.index) >= 2 && !reduced ? 2800 : 1600; },
    begin() {
      if (own?.building) return;
      dropHand();
      if (!analyticsStarted) { analyticsStarted = true; if (!rush?.running) track('game_start'); }
      if (rush) rush.running = true;
      ticking = true; resumeClock();
    },
    finish() {
      pauseClock(); ticking = false;
      if (analyticsStarted && !analyticsFinished && !rush) {
        analyticsFinished = true;
        track('game_end', { result: 'win', duration_seconds: Math.round(elapsed / 1000), hints_used: hints });
      }
      showClock();
      hintButton.disabled = true;
      if (undoButton) undoButton.disabled = true;
      return elapsed;
    },
    restart() {
      pauseClock();
      if (rush) rush.used += elapsed;
      elapsed = 0; ticking = false;
      analyticsStarted = false; analyticsFinished = false;
      showClock();
      hintButton.disabled = false;
      if (rush?.running) { ticking = true; resumeClock(); }
    },
    setProgress(done, total, detail = '', score = `${done} / ${total}`) {
      if (progress) { progress.max = total; progress.value = done; progress.setAttribute('aria-valuetext', `${done} of ${total}. ${detail}`); }
      if (progressCount) progressCount.textContent = score;
      if (progressDetail) progressDetail.textContent = detail;
    },
    setFeedback(text) { if (feedback && feedback.textContent !== text) feedback.textContent = text; },
    clearFeedback() { if (feedback && feedback.textContent !== defaultFeedback) feedback.textContent = defaultFeedback; },
    setUndoAvailable(available) { if (undoButton) undoButton.disabled = !available; },
    countHint() { hints++; const badge = hintButton.querySelector('[data-hints]'); if (badge) badge.textContent = String(hints); if (rush) { rush.used += 15000; shell.begin(); } },
    toast: showToast,
    /* A word of praise or a score that pops up at `at` (page pixels) and
       floats away; `big` for the rarer, louder ones. */
    pop(text, at, big = false) {
      const word = document.createElement('span');
      word.className = big ? 'pop big' : 'pop';
      word.textContent = text;
      word.style.left = `${at.x}px`;
      word.style.top = `${at.y}px`;
      pops.append(word);
      setTimeout(() => word.remove(), 1200);
    },
    showWin({ ms, assisted, note: extra = '' }) {
      if (rush) {
        rush.score++;
        rushBoard();
        shell.pop(String(rush.score), { x: innerWidth / 2, y: innerHeight * 0.4 }, true);
        return;
      }
      // Three stars for an unaided solve, two with a hint or two, one beyond.
      const stars = !assisted ? 3 : hints <= 2 ? 2 : 1;
      let note;
      const hinted = `${hints} hint${hints === 1 ? '' : 's'}`;
      if (level) {
        const { world, index } = level, before = journey.solved(world), hat = journey.hat(world), after = WORLDS[WORLDS.indexOf(world) + 1];
        journey.record(world, index, stars);
        const done = journey.solved(world), place = THEMES[world].label;
        if (done > before && done === LEVELS_PER_WORLD) note = `${place} is complete, and its golden board is open!`;
        else if (index === GOLDEN) note = `The golden board of ${place} is yours! That makes ${journey.golden} of ${WORLDS.length}.`;
        else if (done > before && done === TO_OPEN_NEXT && after) note = `${THEMES[after].label} is open now!`;
        else if (journey.hat(world) > hat) note = `Your buddy in ${place} has earned ${HATS[hat]}!`;
        else note = assisted ? `${place} ${index + 1} with ${hinted}. Solve it without for three stars.` : `${place} ${index + 1} · ${journey.worldStars(world)} of ${LEVELS_PER_WORLD * 3} stars here.`;
      } else if (own) {
        if (!assisted) store('built', '1');
        note = 'Send the link to a friend: can they do it too?';
      } else {
        const bestKey = `best-${difficulty}`;
        const previous = Number(read(bestKey)) || 0;
        const record = !assisted && (!previous || ms < previous);
        if (record) store(bestKey, String(Math.round(ms)));
        const name = difficulty === 'mix' ? 'Surprise' : `${difficulty[0].toUpperCase()}${difficulty.slice(1)}`;
        if (assisted) note = `${name} · ${hinted}. Best without hints: ${previous ? format(previous) : '—'}.`;
        else if (record) note = `${name} · a new best time${previous ? `, down from ${format(previous)}` : ''}!`;
        else note = `${name} · best ${format(previous)}.`;
        if (dayOf(seed)) recordDay(storageKey, seed);
        if (seed === dailySeed()) {
          const run = countDaily(), left = tickDaily();
          // On to the daily board of the next puzzle along the tabs.
          nextDaily = [...GAMES, ...GAMES].slice(GAMES.indexOf(storageKey) + 1).find((game) => left.includes(game)) || null;
          note = `Daily puzzle complete${run > 1 ? `, ${run} days in a row` : ''}! ${left.length ? `${GAMES.length - left.length} of ${GAMES.length} today.` : 'All four today!'} ${note}`;
        }
      }
      // Only a solve without hints beats a friend, or is a time to beat.
      const seconds = Math.max(1, Math.floor(ms / 1000));
      dare = assisted || seconds > 9999 ? '' : `~${seconds}`;
      if (rival) note = !assisted && seconds < rival ? `You beat your friend’s ${format(rival * 1000)}! ${note}` : `Your friend’s ${format(rival * 1000)} still stands. ${note}`;
      showResult({ big: format(ms), stars, note: extra ? `${extra} ${note}` : note });
    },
  };

  const focusBoard = () => { if (!$('dialog[open]')) canvas.focus({ preventScroll: true }); };
  radios.forEach((radio) => radio.addEventListener('change', () => { if (radio.checked && (level || own || radio.value !== difficulty)) shell.fresh(radio.value); }));
  newButton.addEventListener('click', () => { advance(); focusBoard(); });
  const map = createMap({ journey, dialog: $('[data-dialog="map"]'), onPick: (world, index) => { travel(world, index); focusBoard(); }, onSurprise: () => { shell.fresh('mix'); focusBoard(); } });
  const album = createAlbum({ dialog: $('[data-dialog="album"]') });
  const albumButton = $('[data-action="album"]');
  albumButton.addEventListener('click', () => album.open());
  const pictures = createPictures({ dialog: $('[data-dialog="pictures"]'), sound });
  for (const button of [$('[data-action="pictures"]'), win.querySelector('[data-win-stickers]')]) button.addEventListener('click', () => pictures.open(document.body.dataset.world, album.has));
  const openMap = () => { pauseClock(); if (win.open) win.close(); album.collect(); albumButton.querySelector('span').textContent = `${album.count} / ${STICKERS.length}`; map.open(level); };
  $('[data-action="map"]').addEventListener('click', openMap);
  win.querySelector('[data-action="win-map"]').addEventListener('click', openMap);
  $('[data-dialog="map"]').addEventListener('close', () => { resumeClock(); focusBoard(); });
  $('[data-action="build"]')?.addEventListener('click', () => {
    $('[data-dialog="map"]').close();
    loadOwn(own?.code || read('own') || String(WORLDS.indexOf(document.body.dataset.world)), true);
    focusBoard();
  });
  const calendar = createCalendar({ dialog: $('[data-dialog="calendar"]'), onPick: (day) => { load(difficulty, day); focusBoard(); } });
  dailyButton?.addEventListener('click', () => { pauseClock(); calendar.open(); });
  $('[data-dialog="calendar"]').addEventListener('close', () => { resumeClock(); focusBoard(); });
  rushButton?.addEventListener('click', () => { startRush(); focusBoard(); });
  $('[data-action="reset"]').addEventListener('click', () => { onReset(); focusBoard(); });
  hintButton.addEventListener('click', () => { onHint(); focusBoard(); });
  undoButton?.addEventListener('click', () => { onUndo?.(); focusBoard(); });
  const openHelp = () => { pauseClock(); help.showModal(); };
  $('[data-action="help"]').addEventListener('click', openHelp);
  help.addEventListener('close', () => { resumeClock(); focusBoard(); });
  win.addEventListener('close', () => {
    // After a rush the board from before it returns.
    if (rushAgain) {
      if (DIFFICULTIES.includes(read('difficulty'))) difficulty = read('difficulty');
      openWanted(parse(location.hash));
    }
    focusBoard();
  });
  win.querySelector('[data-action="next"]').addEventListener('click', () => {
    if (nextDaily) { location.href = `?game=${nextDaily}#${difficulty}-${dailySeed()}`; return; }
    if (rushAgain) startRush(); else advance();
    focusBoard();
  });
  win.querySelector('[data-action="harder"]').addEventListener('click', () => { shell.fresh(DIFFICULTIES[Math.min(2, DIFFICULTIES.indexOf(difficulty) + 1)]); focusBoard(); });
  win.querySelector('[data-action="stay"]').addEventListener('click', () => win.close());
  async function share(url, done) {
    try { await navigator.clipboard.writeText(url); showToast(done); }
    catch {
      history.replaceState(null, '', url);
      showToast('Copy the address to share this puzzle.');
    }
  }
  shareButton.addEventListener('click', () => share(location.href, 'Puzzle link copied.'));
  win.querySelector('[data-action="dare"]').addEventListener('click', async () => {
    const url = location.href + dare;
    // Phones have a sheet for sending things; closing it is not an error.
    if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ url }).catch(() => {});
    else { win.close(); share(url, dare ? 'Link copied. Your time is in it: send it to a friend!' : 'Link copied. Send it to a friend!'); }
  });
  const SOUND = { all: 'Sound and music on', effects: 'Sound on, music off', off: 'Sound off' };
  const reflectSound = () => {
    soundButton.setAttribute('aria-label', SOUND[sound.mode]);
    soundButton.title = SOUND[sound.mode];
    soundButton.dataset.mode = sound.mode;
  };
  const nextSound = () => { sound.next(); reflectSound(); showToast(SOUND[sound.mode]); };
  soundButton.addEventListener('click', nextSound);
  reflectSound();
  document.addEventListener('keydown', (event) => {
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || $('dialog[open]')) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target?.tagName) || event.target?.isContentEditable) return;
    const key = event.key.toLowerCase();
    if (key === 'n') advance();
    else if (key === 'r') onReset();
    else if (key === 'h') onHint();
    else if ((key === 'u' || key === 'z') && onUndo) onUndo();
    else if (key === 'm') nextSound();
    else if (key === 'j') { openMap(); event.preventDefault(); return; }
    else if (event.key === '?') { openHelp(); event.preventDefault(); return; }
    else return;
    focusBoard(); event.preventDefault();
  });
  window.addEventListener('hashchange', () => {
    const wanted = parse(location.hash);
    if (!wanted) return;
    if (wanted.rival) openWanted(wanted);
    else if (wanted.own) { if (wanted.own !== own?.code) loadOwn(wanted.own); }
    else if (wanted.level) { if (wanted.level.world !== level?.world || wanted.level.index !== level.index) loadLevel(wanted.level.world, wanted.level.index); }
    else if (level || own || wanted.seed !== seed || wanted.difficulty !== difficulty) load(wanted.difficulty, wanted.seed);
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseClock(); else resumeClock(); });
  if (!read('seen')) { store('seen', '1'); help.showModal(); }
  if (DIFFICULTIES.includes(read('difficulty'))) difficulty = read('difficulty');
  // A shared link first, then the board of the last visit or the one after it.
  let wanted = parse(location.hash);
  if (!wanted) {
    wanted = parse(read('last') || '') || { level: journey.next() };
    if (wanted.level && journey.stars(wanted.level.world, wanted.level.index)) wanted.level = journey.next(wanted.level.world, wanted.level.index);
  }
  openWanted(wanted);
  return shell;
}
