/* Patcher — wiring: the puzzle, the board, the pointer and the chrome. */
import { createStage } from '../../shared/stage.js';
import { createBursts } from '../../shared/particles.js';
import { createSound } from '../../shared/sound.js';
import { createShell } from '../../shared/shell.js';
import { waitForFont } from '../../shared/slab.js';
import { randomSeed } from '../../shared/rng.js';
import { createThemeSwitch } from '../../shared/themes.js';
import { generate, generateLevel, cellCount, cluesInside, rejectReason, isSolved, hint, overlaps, blankOwn, encodeOwn, decodeOwn, puzzleFromOwn, OWN_LEAST } from './puzzle.js';
import { createBoard } from './board.js';

const REASONS = {
  'no-clue': 'A patch needs a clue inside it.',
  'two-clues': 'Only one clue per patch.',
  single: 'A patch needs at least two cells.',
  number: 'Wrong size for that number.',
  shape: 'Wrong shape for that clue.',
  hole: 'A patch cannot cover that.',
  fence: 'A patch cannot cross a fence.',
  bow: 'Both sides of a bow belong in one patch.',
};
/* The rules of the adventure: a name, where they apply and what they say. */
const NEWS = [
  ['holes', (puzzle) => puzzle.holes?.length, 'Something is in the way! Patches fit around it.'],
  ['fences', (puzzle) => puzzle.fences?.length, 'Fences! No patch may cross one.'],
  ['bows', (puzzle) => puzzle.bows, 'Bows! The two squares under a bow belong to one patch.'],
  ['blank', (puzzle) => puzzle.clues.some((clue) => clue.shape === 'any' && !clue.number), 'A question mark! This patch can be any size and shape.'],
  ['counts', (puzzle) => puzzle.clues.some((clue) => clue.shape === 'any'), 'Only a number! The patch has that many squares, in any shape.'],
];
const canvas = document.getElementById('stage');
const loading = document.querySelector('[data-loading]');
const status = document.querySelector('[data-status]');

// The theme is picked before the table is built; a later pick redresses it.
let retheme = null, shell = null;
const themes = createThemeSwitch({ fallback: 'jungle', onChange: (theme) => retheme?.(theme), onPick: (theme) => shell?.toast(theme.label) });
const sound = createSound('patcher');
const stage = createStage(canvas, { theme: themes.current, onPoke: (poke) => { sound.poke(poke); if (poke.what === 'creature') shell?.meet(); } });
if (!stage) {
  loading.classList.add('failed');
  loading.querySelector('[data-loading-text]').textContent = 'Patcher needs WebGL 2, which this browser or device does not provide.';
} else {
  boot();
}

async function boot() {
  await waitForFont();
  const fx = { confetti: createBursts(stage.scene, { max: 400 }), dust: createBursts(stage.scene, { max: 300, additive: true }) };

  let puzzle = null;
  let board = null;
  let patches = [];
  let undo = [];
  let colours = new Map();
  let solved = false;
  let assisted = false;
  let drag = null;
  let tapAnchor = -1;
  let winTimer = 0;
  let explained = null;
  // Patches placed one after another without a slip; the chime climbs with it.
  let streak = 0, placedAt = 0;
  // Keyboard: a cursor cell, and the cell a patch is being grown from.
  let cursor = -1;
  let keyAnchor = -1;

  const inside = (patch, cell) => {
    const x = cell % puzzle.size, y = Math.floor(cell / puzzle.size);
    return x >= patch.x && x < patch.x + patch.w && y >= patch.y && y < patch.y + patch.h;
  };
  const rectBetween = (a, b) => {
    const n = puzzle.size;
    const ax = a % n, ay = Math.floor(a / n), bx = b % n, by = Math.floor(b / n);
    return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(ax - bx) + 1, h: Math.abs(ay - by) + 1 };
  };
  const colourFor = (clue) => {
    if (!colours.has(clue)) {
      const palette = themes.current.palette;
      colours.set(clue, palette[colours.size % palette.length]);
    }
    return colours.get(clue);
  };

  // The first cell of a patch, or with 1 its last.
  const corner = ({ x, y, w, h }, end) => (y + end * (h - 1)) * puzzle.size + x + end * (w - 1);

  function announce() {
    if (!puzzle) return;
    const covered = patches.reduce((sum, patch) => sum + patch.w * patch.h, 0);
    if (shell?.building) {
      status.textContent = `${patches.length} patches.`;
      shell.keepOwn(encodeOwn(puzzle.world, patches));
      shell.setReady(patches.length >= OWN_LEAST);
      shell.setSize(puzzle.size);
      shell.setUndoAvailable(undo.length > 0);
      shell.setProgress(covered, cellCount(puzzle), patches.length < OWN_LEAST ? `${OWN_LEAST} patches or more` : 'Ready to play');
      if (!patches.length) shell.guide(() => [7, 15].map((cell) => stage.project(board.centre(cell))));
      return;
    }
    status.textContent = solved ? 'Solved.' : `${patches.length} of ${puzzle.clues.length} patches placed. ${covered} of ${cellCount(puzzle)} cells covered.`;
    // A rule met for the first time is explained once.
    if (shell && explained !== puzzle) {
      explained = puzzle;
      const news = NEWS.find(([key, isHere]) => isHere(puzzle) && shell.once(key));
      if (news) shell.toast(news[2], 7000);
      if (shell.isFirst() && !patches.length) shell.guide(() => [corner(puzzle.solution[0], 0), corner(puzzle.solution[0], 1)].map((cell) => stage.project(board.centre(cell))));
    }
    stage.wear(shell?.hat(themes.name) || 0);
    sound.setFullness(covered / cellCount(puzzle));
    shell?.setSize?.(puzzle.size);
    shell?.keep?.(!solved && patches.length ? patches : null);
    shell?.setProgress?.(covered, cellCount(puzzle), `${patches.length} / ${puzzle.clues.length} patches`);
    shell?.setUndoAvailable?.(!solved && undo.length > 0);
  }

  function start(difficulty, seed, { level = null, own = null, world, kept = null, assisted: helped = false } = {}) {
    clearTimeout(winTimer);
    // A board being built is shown with the patches drawn so far.
    const drawn = own?.building && decodeOwn(own.code);
    try {
      puzzle = drawn ? blankOwn(drawn.world, drawn.rects) : own ? puzzleFromOwn(own.code) : level ? generateLevel(level.world, level.index) : generate(difficulty, seed);
      if (drawn) kept = puzzle.solution;
    } catch (error) {
      // An unverified board must not reach the table. Retry next turn
      // with a fresh seed, including during initial startup.
      console.error(error);
      setTimeout(() => shell.load(difficulty, randomSeed()), 0);
      return;
    }
    cancelSelection();
    board?.dispose();
    board = null;
    themes.pin(world || puzzle.world, level || puzzle.mix);
    sound.setWorld(themes.name, themes.current.hour);
    const theme = themes.current;
    board = createBoard(stage, puzzle, { accent: theme.accent, fx, theme });
    stage.land(board.group, () => sound.land());
    patches = [];
    undo = [];
    streak = 0;
    placedAt = 0;
    colours = new Map();
    solved = false;
    assisted = helped;
    drag = null;
    cursor = -1;
    keyAnchor = -1;
    for (const patch of kept || []) {
      if (rejectReason(puzzle, patches, patch) !== null) continue;
      patches.push(patch);
      board.place(patch, colourFor(patch.clue), null, true);
    }
    announce();
  }

  /* The same board and patches, dressed in the theme just picked. */
  function rebuild() {
    cancelSelection();
    board.dispose();
    const theme = themes.current;
    board = createBoard(stage, puzzle, { accent: theme.accent, fx, theme });
    colours = new Map();
    for (const patch of patches) board.place(patch, colourFor(patch.clue), null, true);
    if (solved) board.wakeAll();
    if (cursor >= 0) board.hover(cursor);
  }

  /* While the player builds, every patch changes the board itself. */
  function redraw(rects, fresh = false) {
    puzzle = blankOwn(puzzle.world, rects);
    patches = puzzle.solution;
    const added = fresh && patches.pop();
    rebuild();
    if (added) {
      patches.push(added);
      board.place(added, colourFor(added.clue), () => stage.kick(0.35));
    }
    announce();
  }
  function draw(rects, fresh) {
    undo.push(patches);
    if (fresh) sound.place(1); else sound.lift();
    redraw(rects, fresh);
  }

  function finish() {
    solved = true;
    const ms = shell.finish();
    sound.win();
    board.celebrate();
    stage.react('party');
    stage.flash('#ffffff', 0.8);
    shell.pop(assisted ? 'Solved!' : 'Perfect!', { x: stage.width / 2, y: stage.height * 0.42 }, true);
    announce();
    const finished = puzzle;
    clearTimeout(winTimer);
    winTimer = setTimeout(() => { if (puzzle === finished && solved) { shell.showWin({ ms, assisted }); announce(); } }, shell.pause);
  }

  function place(patch, record = true) {
    patches.push(patch);
    if (record) undo.push({ type: 'place', patch });
    sound.place(Math.max(1, streak));
    const combo = streak;
    board.place(patch, colourFor(patch.clue), () => {
      stage.flash(colourFor(patch.clue), 0.12);
      stage.kick(0.35 + Math.min(combo, 6) * 0.08);
      if (solved) return;
      stage.react('cheer', board.centre(puzzle.clues[patch.clue].cell));
      const at = stage.project(board.centre(puzzle.clues[patch.clue].cell));
      if (combo >= 3) shell.pop(`Combo ×${combo}`, at, true);
      else shell.pop(`+${patch.w * patch.h}`, at);
    });
    shell.begin();
    announce();
    if (isSolved(puzzle, patches)) finish();
  }

  function placeOver(patch) {
    if (shell.building) { draw([...patches.filter((other) => !overlaps(other, patch)), patch], true); return; }
    const replaced = patches.filter((p) => overlaps(p, patch));
    for (const old of replaced) lift(old, false);
    undo.push({ type: 'place', patch, replaced });
    streak = !replaced.length && performance.now() - placedAt < 8000 ? streak + 1 : 1;
    placedAt = performance.now();
    place(patch, false);
  }

  function lift(patch, record = true) {
    if (shell.building) { draw(patches.filter((other) => other !== patch)); return; }
    patches = patches.filter((p) => p !== patch);
    if (record) undo.push({ type: 'lift', patch });
    board.lift(patch.clue);
    streak = 0;
    sound.lift();
    announce();
  }

  const cellFromEvent = (event, clamp) => {
    const point = stage.pick(event.clientX, event.clientY, 0.14);
    return point ? board.cellAt(point, clamp) : -1;
  };
  function cancelSelection() {
    const pointerId = drag?.pointerId;
    drag = null;
    tapAnchor = -1;
    keyAnchor = -1;
    board?.preview(null);
    shell?.clearFeedback?.();
    if (pointerId !== undefined && canvas.hasPointerCapture?.(pointerId)) canvas.releasePointerCapture(pointerId);
  }

  // A new patch may be drawn over placed ones; it replaces them on landing.
  const reasonFor = (rect) => (shell?.building ? (rect.w * rect.h === 1 ? 'single' : null) : rejectReason(puzzle, [], rect));
  function preview(rect) {
    const reason = reasonFor(rect);
    board.preview(rect, reason === null);
    const dimensions = `${rect.w} × ${rect.h} · ${rect.w * rect.h} cells`;
    const replaced = reason ? 0 : patches.filter(patch => overlaps(rect, patch)).length;
    const action = replaced ? `Replaces ${replaced} patch${replaced > 1 ? 'es' : ''}` : 'Ready to place';
    shell?.setFeedback?.(`${dimensions} · ${reason ? REASONS[reason] : action}`);
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (!board || solved || drag || event.button > 0 || event.isPrimary === false) return;
    sound.unlock();
    canvas.focus({ preventScroll: true });
    const cell = cellFromEvent(event, false);
    if (cell < 0) { cancelSelection(); return; }
    keyAnchor = -1;
    board.preview(null);
    shell?.clearFeedback?.();
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      if (event.isTrusted) { cancelSelection(); return; }
    }
    if (tapAnchor === cell) { cancelSelection(); return; }
    const anchor = tapAnchor >= 0 ? tapAnchor : cell;
    const completingTap = tapAnchor >= 0;
    const covering = completingTap ? null : patches.find((p) => inside(p, cell));
    tapAnchor = -1;
    drag = { pointerId: event.pointerId, anchor, cell, rect: rectBetween(anchor, cell),
      moved: completingTap, completingTap, covering, startX: event.clientX, startY: event.clientY };
    if (!covering) preview(drag.rect);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!board) return;
    if (drag) {
      if (event.pointerId !== drag.pointerId) return;
      const cell = cellFromEvent(event, true);
      if (drag.covering) {
        if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 8) drag.moved = true;
        // Leaving the first cell turns a press on a placed patch into a new rectangle.
        if (cell < 0 || cell === drag.cell) return;
        drag.covering = null;
      }
      if (cell >= 0 && cell !== drag.cell) {
        drag.cell = cell;
        drag.moved = true;
        // The opposite corner follows the pointer in both directions, so
        // overshooting a small patch never forces the player to start over.
        drag.rect = rectBetween(drag.anchor, cell);
        preview(drag.rect);
      }
    } else if (event.pointerType === 'mouse') {
      const cell = cellFromEvent(event, false);
      board.hover(cell);
      if (tapAnchor >= 0 && cell >= 0) preview(rectBetween(tapAnchor, cell));
    }
  });
  /* A rectangle lands on release; feedback explains an invalid choice. */
  function commit(rect, moved, anchor) {
    board.preview(null);
    shell?.clearFeedback?.();
    if (solved) return;
    const reason = reasonFor(rect);
    if (!reason) { placeOver({ clue: cluesInside(puzzle, rect)[0], ...rect }); return; }
    const isClue = puzzle.clues.some((clue) => clue.cell === anchor);
    if (!moved && !isClue) shell.toast('Drag between opposite corners, or tap both corners.');
    else if (!moved && (reason === 'number' || reason === 'shape')) shell.toast('Choose the opposite corner to make a bigger patch.');
    else { board.reject(rect); sound.buzz(); stage.react('frown', board.centre(anchor)); streak = 0; shell.toast(REASONS[reason]); }
  }
  const release = (event) => {
    if (!drag || !board || event.pointerId !== drag.pointerId) return;
    if (event.type === 'pointercancel' || event.type === 'lostpointercapture') { cancelSelection(); return; }
    const current = drag;
    drag = null;
    // A quick drag can deliver its opposite corner for the first time on release,
    // including when it started on an existing patch.
    const cell = cellFromEvent(event, true);
    if (current.covering && (cell < 0 || cell === current.anchor)) {
      if (Math.hypot(event.clientX - current.startX, event.clientY - current.startY) > 8) current.moved = true;
      if (!current.moved) lift(current.covering);
      return;
    }
    // Some devices deliver a final position only on pointerup.
    if (cell >= 0 && cell !== current.cell) {
      current.rect = rectBetween(current.anchor, cell);
      current.moved = true;
    }
    if (!current.moved && reasonFor(current.rect)) {
      tapAnchor = current.anchor;
      preview(current.rect);
      shell?.setFeedback?.('Corner selected · tap the opposite corner, or tap here to cancel');
      return;
    }
    commit(current.rect, current.moved, current.anchor);
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('lostpointercapture', release);
  canvas.addEventListener('pointerleave', () => { if (!drag) board?.hover(-1); });
  canvas.addEventListener('blur', () => { cancelSelection(); board?.hover(-1); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancelSelection(); });

  canvas.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape' && (drag || keyAnchor >= 0 || tapAnchor >= 0)) {
      event.preventDefault();
      cancelSelection();
      return;
    }
    if (!board || solved || drag) return;
    const n = puzzle.size;
    if (cursor < 0) cursor = 0;
    const c = cursor % n, r = Math.floor(cursor / n);
    const moves = { ArrowUp: [c, r - 1], ArrowDown: [c, r + 1], ArrowLeft: [c - 1, r], ArrowRight: [c + 1, r] };
    if (event.key in moves) {
      event.preventDefault();
      if (tapAnchor >= 0) { tapAnchor = -1; board.preview(null); shell?.clearFeedback?.(); }
      const [nc, nr] = moves[event.key];
      cursor = Math.max(0, Math.min(n - 1, nr)) * n + Math.max(0, Math.min(n - 1, nc));
      board.hover(cursor);
      if (keyAnchor >= 0) {
        const rect = rectBetween(keyAnchor, cursor);
        preview(rect);
      }
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      sound.unlock();
      tapAnchor = -1;
      if (keyAnchor >= 0) {
        const anchor = keyAnchor;
        keyAnchor = -1;
        commit(rectBetween(anchor, cursor), anchor !== cursor, anchor);
        return;
      }
      const covering = patches.find((p) => inside(p, cursor));
      if (covering && !event.shiftKey) { cancelSelection(); lift(covering); return; }
      keyAnchor = cursor;
      board.hover(cursor);
      preview(rectBetween(cursor, cursor));
    } else if (event.key === 'x' || event.key === 'Delete' || event.key === 'Backspace') {
      const covering = patches.find((p) => inside(p, cursor));
      if (covering) { event.preventDefault(); cancelSelection(); lift(covering); }
    }
  });

  retheme = (theme) => {
    stage.setTheme(theme);
    sound.setWorld(themes.name, themes.current.hour);
    if (board) rebuild();
  };
  shell = createShell({
    storageKey: 'patcher', sound,
    isOwn: (code) => decodeOwn(code)?.rects.length >= OWN_LEAST,
    onNew: start,
    onReset() {
      if (!board) return;
      clearTimeout(winTimer);
      cancelSelection();
      if (shell.building) { draw([]); return; }
      board.clearHint?.();
      if (solved) solved = false;
      for (const patch of patches.slice()) board.lift(patch.clue);
      if (patches.length) sound.lift();
      patches = [];
      undo = [];
      streak = 0;
      placedAt = 0;
      shell.restart();
      announce();
    },
    onUndo() {
      if (!board || solved) return;
      cancelSelection();
      const last = undo.pop();
      if (!last) return;
      if (shell.building) { sound.back(); redraw(last); return; }
      if (last.type === 'place') {
        lift(last.patch, false);
        for (const old of last.replaced || []) place(old, false);
      } else place(last.patch, false);
    },
    onHint() {
      if (!board || solved) return;
      cancelSelection();
      const next = hint(puzzle, patches);
      assisted = true;
      if (next.type === 'lift') {
        board.show(next.patch, { mistake: true });
        shell.toast('The highlighted patch blocks the solution. Tap it to lift it, then try another shape.', 5000);
      } else if (next.type === 'show') {
        board.show(next.patch);
        shell.toast(`Try the highlighted ${next.patch.w} wide × ${next.patch.h} tall patch. Draw it yourself.`, 5000);
      }
      shell.countHint();
    },
  });

  announce();
  await stage.warm();
  stage.start();
  document.body.classList.add('ready');
  // For the browser check: where a cell is on the page.
  canvas.puzzleTest = { cellPoint: (cell) => stage.project(board.centre(cell)) };
}
