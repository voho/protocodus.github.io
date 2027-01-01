/* Nester — wiring: the puzzle, the board, the pointer and the chrome. */
import { createStage } from '../../shared/stage.js';
import { createBursts } from '../../shared/particles.js';
import { createSound } from '../../shared/sound.js';
import { createShell } from '../../shared/shell.js';
import { waitForFont } from '../../shared/slab.js';
import { randomSeed } from '../../shared/rng.js';
import { createThemeSwitch } from '../../shared/themes.js';
import { generate, generateLevel, blockers, freeCells, fullSigns, around, isSolved, stuck, hint, blankOwn, encodeOwn, decodeOwn, puzzleFromOwn } from './puzzle.js';
import { createBoard } from './board.js';

const PRAISE = ['Cosy!', 'Nice!', 'Great!', 'Sweet!', 'Super!', 'Wow!', 'Amazing!', 'Brilliant!'];
/* The rules of the adventure: a name, where they apply and what they say. */
const NEWS = [
  ['holes', (puzzle) => puzzle.holes?.length, 'Something is in the way! Nobody can live there.'],
  ['signs', (puzzle) => puzzle.signs, 'Numbers! Each one says how many animals live around it, corners too.'],
  ['guests', (puzzle) => puzzle.guests, 'Somebody is home already! The ones on a cushion stay where they are.'],
];
const canvas = document.getElementById('stage');
const loading = document.querySelector('[data-loading]');
const status = document.querySelector('[data-status]');

// The theme is picked before the table is built; a later pick redresses it.
let retheme = null, shell = null;
const themes = createThemeSwitch({ fallback: 'arctic', onChange: (theme) => retheme?.(theme), onPick: (theme) => shell?.toast(theme.label) });
const sound = createSound('nester');
const stage = createStage(canvas, { theme: themes.current, onPoke: (poke) => { sound.poke(poke); if (poke.what === 'creature') shell?.meet(); } });
if (!stage) {
  loading.classList.add('failed');
  loading.querySelector('[data-loading-text]').textContent = 'Nester needs WebGL 2, which this browser or device does not provide.';
} else {
  boot();
}

async function boot() {
  await waitForFont();
  const fx = { confetti: createBursts(stage.scene, { max: 400 }), sparks: createBursts(stage.scene, { max: 300, additive: true }) };

  let puzzle = null;
  let board = null;
  // Cells with an animal, in the order they moved in, and cells marked with a pebble.
  let animals = [];
  let pebbles = new Set();
  let undo = [];
  let solved = false;
  let assisted = false;
  // A press: the first cell, and whether the drag lays pebbles or sweeps them up.
  let drag = null;
  let cursor = -1;
  let hintedAt = null;
  let winTimer = 0;
  let explained = null;
  // How the nests of a board being built will grow: another way on every visit.
  let growth = 0;

  const ruledOut = () => {
    const free = freeCells(puzzle, animals);
    return puzzle.nest.flatMap((own, cell) => (own >= 0 && !animals.includes(cell) && !free.has(cell) ? [cell] : []));
  };
  const snapshot = () => ({ animals: animals.slice(), pebbles: new Set(pebbles) });

  function announce() {
    if (!puzzle) return;
    const total = puzzle.size;
    if (shell?.building) {
      status.textContent = `${animals.length} of ${total} animals placed.`;
      const code = encodeOwn({ world: puzzle.world, animals, growth, rocks: [...pebbles] }), full = animals.length === total, ready = full && Boolean(puzzleFromOwn(code));
      shell.keepOwn(code);
      shell.setReady(ready);
      shell.setSize(total);
      shell.setUndoAvailable(undo.length > 0);
      shell.setProgress(animals.length, total, ready ? 'Ready to play' : full ? 'Too many pebbles' : `${total - animals.length} more`);
      if (!animals.length) shell.guide(() => [stage.project(board.centre(14))]);
      return;
    }
    status.textContent = solved ? 'Solved.' : `${animals.length} of ${total} animals placed.`;
    // A rule met for the first time is explained once.
    if (shell && explained !== puzzle) {
      explained = puzzle;
      const news = NEWS.find(([key, isHere]) => isHere(puzzle) && shell.once(key));
      if (news) shell.toast(news[2], 7000);
      if (shell.isFirst() && !animals.length) shell.guide(() => [puzzle.solution[0]].map((cell) => stage.project(board.centre(cell))));
    }
    stage.wear(shell?.hat(themes.name) || 0);
    sound.setFullness(animals.length / total);
    shell?.setSize?.(puzzle.size);
    shell?.keep?.(!solved && (animals.length > (puzzle.guests?.length || 0) || pebbles.size) ? { animals, pebbles: [...pebbles] } : null);
    shell?.setProgress?.(animals.length, total, solved ? 'Everyone has a nest' : `${total - animals.length} still looking`);
    shell?.setUndoAvailable?.(!solved && undo.length > 0);
  }
  function show(settled = false) {
    board.show(animals, ruledOut(), [...pebbles], fullSigns(puzzle, animals), settled);
    announce();
  }

  function start(difficulty, seed, { level = null, own = null, world, kept = null, assisted: helped = false } = {}) {
    clearTimeout(winTimer);
    // A board being built is a meadow with the animals and pebbles put down so far.
    const drawn = own?.building && decodeOwn(own.code);
    if (drawn) { kept = { animals: drawn.animals, pebbles: drawn.rocks }; growth = Math.floor(Math.random() * 36); }
    try {
      puzzle = drawn ? blankOwn(drawn.world) : own ? puzzleFromOwn(own.code) : level ? generateLevel(level.world, level.index) : generate(difficulty, seed);
    } catch (error) {
      // An unverified board must not reach the table. Retry next turn
      // with a fresh seed, including during initial startup.
      console.error(error);
      setTimeout(() => shell.load(difficulty, randomSeed()), 0);
      return;
    }
    releasePointer();
    board?.dispose();
    board = null;
    themes.pin(world || puzzle.world, level || puzzle.mix);
    sound.setWorld(themes.name, themes.current.hour);
    board = createBoard(stage, puzzle, { theme: themes.current, fx });
    stage.land(board.group, () => sound.land());
    animals = [...(puzzle.guests || [])];
    for (const cell of kept?.animals || []) if (freeCells(puzzle, animals).has(cell)) animals.push(cell);
    pebbles = new Set((kept?.pebbles || []).filter((cell) => puzzle.nest[cell] >= 0 && !animals.includes(cell)));
    undo = [];
    hintedAt = null;
    solved = false;
    assisted = helped;
    cursor = -1;
    show(true);
  }

  /* The same board and animals, dressed in the theme just picked. */
  function rebuild() {
    releasePointer();
    board.dispose();
    board = createBoard(stage, puzzle, { theme: themes.current, fx });
    show(true);
    if (cursor >= 0) board.hover(cursor);
  }

  function finish() {
    solved = true;
    const ms = shell.finish();
    sound.win();
    show();
    board.celebrate();
    stage.react('party');
    stage.flash('#ffffff', 0.8);
    shell.pop(assisted ? 'Solved!' : 'Perfect!', { x: stage.width / 2, y: stage.height * 0.42 }, true);
    const finished = puzzle;
    winTimer = setTimeout(() => { if (puzzle === finished && solved) { shell.showWin({ ms, assisted }); announce(); } }, shell.pause);
  }

  /* A tap on a cell: an animal moves in, or out again. */
  function tap(cell) {
    if (solved || puzzle.nest[cell] < 0) return;
    shell.clearFeedback();
    if (puzzle.guests?.includes(cell)) {
      board.refuse(cell, [cell]);
      sound.buzz();
      shell.setFeedback('This one lives here already and stays.');
      return;
    }
    if (animals.includes(cell)) {
      undo.push(snapshot());
      animals = animals.filter((other) => other !== cell);
      sound.lift();
      show();
      return;
    }
    const inTheWay = blockers(puzzle, animals, cell);
    if (inTheWay.length) {
      board.refuse(cell, inTheWay);
      sound.buzz();
      stage.react('frown', board.centre(cell));
      const n = puzzle.size, other = inTheWay[0];
      if (!puzzle.open && puzzle.nest[other] === puzzle.nest[cell]) shell.setFeedback('This nest is taken. One animal in each colour.');
      else if (Math.floor(other / n) === Math.floor(cell / n)) shell.setFeedback('This row is taken. One animal in each row.');
      else if (other % n === cell % n) shell.setFeedback('This column is taken. One animal in each column.');
      else shell.setFeedback('Too close! Animals never touch, not even at a corner.');
      return;
    }
    const full = fullSigns(puzzle, animals).find((sign) => around(puzzle.size, sign.cell).includes(cell));
    if (full) {
      board.refuse(cell, [], full);
      sound.buzz();
      stage.react('frown', board.centre(cell));
      shell.setFeedback(full.count ? `The ${full.count} has all its animals around it already.` : 'Nobody lives around a 0.');
      return;
    }
    undo.push(snapshot());
    pebbles.delete(cell);
    animals.push(cell);
    shell.begin();
    if (!shell.building && isSolved(puzzle, animals)) { sound.place(animals.length); finish(); return; }
    show();
    sound.place(animals.length);
    const crowded = stuck(puzzle, animals);
    if (crowded) {
      stage.react('frown', board.centre(cell));
      shell.setFeedback(`Hmm, one ${crowded.kind} has no room left ${crowded.kind === 'number' ? 'around it ' : ''}now. Somebody has to move.`);
    } else {
      stage.react('cheer', board.centre(cell));
      shell.pop(PRAISE[Math.min(animals.length - 1, PRAISE.length - 1)], stage.project(board.centre(cell)));
    }
  }

  /* A pebble says "nobody lives here". A drag lays them, or sweeps them up
     when it starts on one. */
  function mark(cell, lay) {
    if (puzzle.nest[cell] < 0 || animals.includes(cell) || pebbles.has(cell) === lay) return;
    if (lay) pebbles.add(cell); else pebbles.delete(cell);
    sound.pebble();
    shell.begin();
    show();
  }

  const cellFromEvent = (event) => {
    const point = stage.pick(event.clientX, event.clientY, 0.14);
    return point ? board.cellAt(point) : -1;
  };
  function releasePointer() {
    const pointer = drag?.pointerId;
    drag = null;
    if (pointer !== undefined && canvas.hasPointerCapture?.(pointer)) canvas.releasePointerCapture(pointer);
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (!board || solved || drag || event.isPrimary === false || event.button === 1) return;
    const cell = cellFromEvent(event);
    if (cell < 0) return;
    sound.unlock();
    canvas.focus({ preventScroll: true });
    drag = { pointerId: event.pointerId, cell, last: cell, before: null, lay: !pebbles.has(cell) };
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      if (event.isTrusted) { drag = null; return; }
    }
    // The right button marks at once.
    if (event.button === 2) { drag.before = snapshot(); mark(cell, drag.lay); }
    board.hover(cell);
  });
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  canvas.addEventListener('pointermove', (event) => {
    if (!board) return;
    if (!drag) { if (event.pointerType === 'mouse') board.hover(cellFromEvent(event)); return; }
    if (event.pointerId !== drag.pointerId) return;
    for (const sample of [...(event.getCoalescedEvents?.() || []), event]) {
      const cell = cellFromEvent(sample);
      if (cell < 0 || cell === drag.last) continue;
      if (!drag.before) { drag.before = snapshot(); mark(drag.cell, drag.lay); }
      drag.last = cell;
      mark(cell, drag.lay);
    }
    board.hover(drag.last);
  });
  const release = (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const { before, cell } = drag;
    releasePointer();
    if (event.pointerType !== 'mouse') board.hover(-1);
    if (before) {
      if (before.pebbles.size !== pebbles.size) undo.push(before);
      announce();
    } else if (event.type === 'pointerup') tap(cell);
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('lostpointercapture', release);
  canvas.addEventListener('pointerleave', () => { if (!drag) board?.hover(-1); });
  canvas.addEventListener('blur', () => { releasePointer(); board?.hover(-1); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) releasePointer(); });

  canvas.addEventListener('keydown', (event) => {
    if (!board || solved || drag || event.altKey || event.ctrlKey || event.metaKey) return;
    const n = puzzle.size, from = Math.max(0, cursor), c = from % n, r = Math.floor(from / n);
    const moves = { ArrowUp: [c, r - 1], ArrowDown: [c, r + 1], ArrowLeft: [c - 1, r], ArrowRight: [c + 1, r] };
    if (event.key in moves) {
      event.preventDefault();
      const [nc, nr] = moves[event.key];
      cursor = Math.max(0, Math.min(n - 1, nr)) * n + Math.max(0, Math.min(n - 1, nc));
      board.hover(cursor);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      sound.unlock();
      if (cursor < 0) { cursor = 0; board.hover(cursor); } else tap(cursor);
    } else if (event.key === 'x' && cursor >= 0) {
      event.preventDefault();
      const before = snapshot();
      mark(cursor, !pebbles.has(cursor));
      if (before.pebbles.size !== pebbles.size) { undo.push(before); announce(); }
    }
  });

  retheme = (theme) => {
    stage.setTheme(theme);
    sound.setWorld(themes.name, themes.current.hour);
    if (board) rebuild();
  };
  shell = createShell({
    storageKey: 'nester', sound,
    isOwn: (code) => Boolean(decodeOwn(code) && puzzleFromOwn(code)),
    onNew: start,
    onReset() {
      if (!board) return;
      releasePointer();
      clearTimeout(winTimer);
      solved = false;
      if (animals.length) sound.lift();
      animals = [...(puzzle.guests || [])];
      pebbles = new Set();
      undo = [];
      shell.clearFeedback();
      shell.restart();
      show();
    },
    onUndo() {
      if (!board || solved || !undo.length) return;
      releasePointer();
      shell.clearFeedback();
      ({ animals, pebbles } = undo.pop());
      sound.back();
      show();
    },
    onHint() {
      if (!board || solved) return;
      const next = hint(puzzle, animals);
      assisted = true;
      if (next.type === 'lift') {
        board.showHint([next.cell], { mistake: true });
        shell.toast('This animal is in the wrong place. Tap it to let it out.', 5000);
      } else if (next.type === 'place') {
        // First where to look; asked again about the same animals, the cell itself.
        const state = animals.join();
        const area = next.unit && hintedAt !== state;
        hintedAt = state;
        board.showHint(area ? next.unit.cells : [next.cell]);
        const look = next.unit?.kind === 'number' ? 'Look around this number: there is just enough room left.' : `Look at this ${next.unit?.kind}: only one cell in it can work.`;
        shell.toast(area ? `${look} Ask again to see it.` : 'An animal lives in the highlighted cell. Tap it.', 5000);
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
