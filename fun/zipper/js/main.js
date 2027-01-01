/* Zipper — wiring: the puzzle, the board, the pointer and the chrome. */
import { createStage } from '../../shared/stage.js';
import { createBursts } from '../../shared/particles.js';
import { createSound } from '../../shared/sound.js';
import { createShell } from '../../shared/shell.js';
import { waitForFont } from '../../shared/slab.js';
import { randomSeed } from '../../shared/rng.js';
import { createThemeSwitch } from '../../shared/themes.js';
import { generate, generateLevel, canStep, isSolved, hint, straightLine, through, cellCount, blankOwn, encodeOwn, decodeOwn, puzzleFromOwn, OWN_LEAST } from './puzzle.js';
import { createBoard } from './board.js';

const PRAISE = ['Nice!', 'Great!', 'Sweet!', 'Super!', 'Wow!', 'Amazing!', 'Brilliant!'];
/* The rules of the adventure: a name, where they apply and what they say. */
const NEWS = [
  ['holes', (puzzle) => puzzle.holes?.length, 'Something is in the way! The line goes round it.'],
  ['portal', (puzzle) => puzzle.portal, 'Portals! Walk into one and come out of the other.'],
  ['arrows', (puzzle) => puzzle.arrows && Object.keys(puzzle.arrows).length, 'Arrows! Leave them only the way they point.'],
  ['locks', (puzzle) => puzzle.locks, 'Locks! Pick up the key first, and its lock falls off.'],
  ['hidden', (puzzle) => puzzle.hidden, 'A secret number! Which one is missing on the board?'],
  ['walls', (puzzle) => puzzle.walls.length, 'Walls! The line cannot cross a glowing wall.'],
];
const canvas = document.getElementById('stage');
const loading = document.querySelector('[data-loading]');
const status = document.querySelector('[data-status]');

// The theme is picked before the table is built; a later pick redresses it.
let retheme = null, shell = null;
const themes = createThemeSwitch({ fallback: 'ocean', onChange: (theme) => retheme?.(theme), onPick: (theme) => shell?.toast(theme.label) });
const sound = createSound('zipper');
const stage = createStage(canvas, { theme: themes.current, onPoke: (poke) => { sound.poke(poke); if (poke.what === 'creature') shell?.meet(); } });
if (!stage) {
  loading.classList.add('failed');
  loading.querySelector('[data-loading-text]').textContent = 'Zipper needs WebGL 2, which this browser or device does not provide.';
} else {
  boot();
}

async function boot() {
  await waitForFont();
  const fx = { confetti: createBursts(stage.scene, { max: 400 }), sparks: createBursts(stage.scene, { max: 300, additive: true }) };

  let puzzle = null;
  let board = null;
  let path = [];
  let solved = false;
  let assisted = false;
  let activePointer = null;
  let lastPoint = null;
  let lastCell = -1;
  let winTimer = 0;
  let explained = null;
  let pointerBatch = false;
  let pathDirty = false;
  let pathSound = null;
  let numberReached = false;
  const erasedCells = new Set();

  const N = () => cellCount(puzzle);
  const head = () => path[path.length - 1];

  function announce() {
    if (!puzzle) return;
    if (shell?.building) {
      status.textContent = `${path.length} cells.`;
      shell.keepOwn(encodeOwn(puzzle.world, path));
      shell.setReady(path.length >= OWN_LEAST);
      shell.setSize(puzzle.size);
      shell.setUndoAvailable(path.length > 1);
      shell.setProgress(path.length, N(), path.length < OWN_LEAST ? 'Make it longer' : 'Ready to play');
      if (path.length === 1) shell.guide(() => (path[0] % puzzle.size < 3 ? [0, 1, 2] : [0, -1, -2]).map((by) => stage.project(board.centre(path[0] + by))));
      return;
    }
    let next = 1;
    for (const cell of path) if (puzzle.numbers[cell]) next = puzzle.numbers[cell] + 1;
    next = Math.min(next, puzzle.waypoints.length);
    status.textContent = solved ? 'Solved.' : `${path.length} of ${N()} cells. Next number ${next}.`;
    // A rule met for the first time is explained once.
    if (shell && explained !== puzzle) {
      explained = puzzle;
      const news = NEWS.find(([key, isHere]) => isHere(puzzle) && shell.once(key));
      if (news) shell.toast(news[2], 7000);
      if (shell.isFirst() && path.length === 1) shell.guide(() => puzzle.solution.slice(0, 1 + puzzle.solution.findIndex((cell) => puzzle.numbers[cell] === 2)).map((cell) => stage.project(board.centre(cell))));
    }
    stage.wear(shell?.hat(themes.name) || 0);
    sound.setFullness(path.length / N());
    shell?.setSize?.(puzzle.size);
    shell?.keep?.(!solved && path.length > 1 ? path : null);
    shell?.setProgress?.(path.length, N(), solved ? 'Every cell connected' : `Next: ${next} of ${puzzle.waypoints.length}`);
    shell?.setUndoAvailable?.(!solved && path.length > 1);
  }

  function start(difficulty, seed, { level = null, own = null, world, kept = null, assisted: helped = false } = {}) {
    // A board being built is a line on an empty one.
    const drawn = own?.building && decodeOwn(own.code);
    if (drawn) kept = drawn.path;
    try {
      puzzle = drawn ? blankOwn(drawn.world, drawn.path[0]) : own ? puzzleFromOwn(own.code) : level ? generateLevel(level.world, level.index) : generate(difficulty, seed);
    } catch (error) {
      // An unverified board must not reach the table. Retry next turn
      // with a fresh seed, including during initial startup.
      console.error(error);
      setTimeout(() => shell.load(difficulty, randomSeed()), 0);
      return;
    }
    releasePointer();
    clearTimeout(winTimer);
    board?.dispose();
    board = null;
    themes.pin(world || puzzle.world, level || puzzle.mix);
    sound.setWorld(themes.name, themes.current.hour);
    const theme = themes.current;
    board = createBoard(stage, puzzle, { accent: theme.accent, theme, fx });
    stage.land(board.group, () => sound.land());
    path = [puzzle.waypoints[0]];
    for (const cell of kept || []) if (canStep(puzzle, path, cell)) path.push(cell);
    solved = false;
    assisted = helped;
    board.setPath(path, path.length > 1);
    announce();
  }

  /* The same board and line, dressed in the theme just picked. */
  function rebuild() {
    releasePointer();
    board.dispose();
    const theme = themes.current;
    board = createBoard(stage, puzzle, { accent: theme.accent, theme, fx });
    board.setPath(path, true);
  }

  // A fast swipe can traverse many cells in one browser event. Keep every
  // logical step, but upload the line, update the HUD and play feedback once.
  function publishPath(force = false) {
    if (pointerBatch && !force) { pathDirty = true; return; }
    pathDirty = false;
    if (erasedCells.size) { board.flare([...erasedCells]); erasedCells.clear(); }
    board.setPath(path);
    if (pathSound === 'step') {
      // The tune starts over at each number and climbs with the run since.
      let run = 0;
      while (run < path.length - 1 && !puzzle.numbers[path[path.length - 1 - run]]) run++;
      sound.step(run);
    } else if (pathSound === 'back') sound.back();
    else if (pathSound === 'portal') sound.portal();
    else if (pathSound === 'key') sound.key();
    if (numberReached) {
      const reached = puzzle.numbers[head()] || path.filter((cell) => puzzle.numbers[cell]).length;
      sound.number(reached - 1);
      if (!solved) stage.react('cheer', board.centre(head()));
      if (!solved) shell.pop(PRAISE[Math.min(reached - 2, PRAISE.length - 1)], stage.project(board.centre(head())));
    }
    pathSound = null;
    numberReached = false;
    announce();
  }

  function finish() {
    solved = true;
    publishPath(true);
    const ms = shell.finish();
    sound.win();
    board.celebrate();
    stage.react('party');
    stage.flash(themes.current.accent, 1);
    shell.pop(assisted ? 'Solved!' : 'Perfect!', { x: stage.width / 2, y: stage.height * 0.42 }, true);
    const finished = puzzle;
    winTimer = setTimeout(() => { if (puzzle === finished && solved) { shell.showWin({ ms, assisted }); announce(); } }, shell.pause);
  }

  function step(cell) {
    if (solved) return false;
    if (canStep(puzzle, path, cell)) {
      shell.clearFeedback();
      path.push(cell);
      shell.begin();
      pathSound = 'step';
      if (puzzle.numbers[cell]) numberReached = true;
      if (puzzle.locks?.some(([key]) => key === cell)) pathSound = 'key';
      // A portal swallows the line and lets it out at its other end.
      const other = through(puzzle, path);
      if (other >= 0) {
        path.push(other);
        pathSound = 'portal';
        shell.setFeedback('Whoosh! Draw on from the other portal.');
      }
      if (isSolved(puzzle, path)) finish();
      else publishPath();
      return true;
    }
    if (!path.includes(cell)) {
      const c = cell % puzzle.size, r = Math.floor(cell / puzzle.size);
      const hc = head() % puzzle.size, hr = Math.floor(head() / puzzle.size);
      if (Math.abs(c - hc) + Math.abs(r - hr) === 1) {
        board.bump(head(), cell);
        sound.buzz();
        stage.react('frown', board.centre(cell));
        const nextNumber = 1 + path.filter(square => puzzle.numbers[square]).length;
        const arrow = puzzle.arrows?.[head()];
        if (puzzle.holes?.includes(cell)) shell.setFeedback('Something is in the way here. Go round it.');
        else if (puzzle.portal?.includes(head())) shell.setFeedback('This portal leads to the other one.');
        else if (arrow !== undefined && arrow !== cell) shell.setFeedback('Leave an arrow the way it points.');
        else if (!puzzle.neighbours[head()].includes(cell)) shell.setFeedback('A wall blocks this edge. Try another side.');
        else if (puzzle.locks?.some(([key, door]) => door === cell && !path.includes(key))) shell.setFeedback('Locked! Fetch the key of the same colour first.');
        else if (puzzle.hidden?.includes(cell)) shell.setFeedback(`This secret number is not ${nextNumber}.`);
        else if (puzzle.numbers[cell] !== nextNumber) shell.setFeedback(`Reach number ${nextNumber} first.`);
        else shell.setFeedback('Cover every cell before the final number.');
      }
    }
    return false;
  }

  function cutTo(index) {
    index = Math.max(0, index);
    if (index >= path.length - 1) return;
    // The line cannot stop inside a portal, so it backs out of it.
    if (through(puzzle, path.slice(0, index + 1)) >= 0) index--;
    shell.clearFeedback();
    for (let i = index + 1; i < path.length; i++) erasedCells.add(path[i]);
    path.length = index + 1;
    pathSound = 'back';
    publishPath();
  }

  /* The pointer has reached `cell`: on the line it cuts the line back,
     next to the head it steps, and a drag that skipped cells in a straight
     run fills them in. */
  function moveTo(cell, dragged) {
    if (solved) return;
    const index = path.indexOf(cell);
    if (index !== -1) { cutTo(index); return; }
    if (puzzle.neighbours[head()].includes(cell)) { step(cell); return; }
    if (!dragged) { step(cell); return; }
    const line = straightLine(puzzle.size, head(), cell);
    if (line) for (const c of line) if (!step(c)) break;
  }

  // Sample the pointer's actual route through the table. A quick swipe can
  // skip several cells between browser events, including around a corner;
  // interpolating table coordinates keeps the line under the finger.
  function followPointer(event) {
    const point = stage.pick(event.clientX, event.clientY, 0.16);
    if (!point) { lastPoint = null; return; }
    const next = { x: point.x, z: point.z };
    const previous = lastPoint || next;
    const distance = Math.hypot(next.x - previous.x, next.z - previous.z);
    const samples = Math.min(160, Math.max(1, Math.ceil(distance / 0.22)));
    for (let i = 1; i <= samples; i++) {
      const t = i / samples;
      const cell = board.cellAt({ x: previous.x + (next.x - previous.x) * t, z: previous.z + (next.z - previous.z) * t });
      if (cell >= 0 && cell !== lastCell) {
        lastCell = cell;
        moveTo(cell, true);
      }
    }
    lastPoint = next;
  }

  function samplePointer(event, coalesced = false) {
    pointerBatch = true;
    try {
      if (coalesced) for (const sample of event.getCoalescedEvents?.() || []) followPointer(sample);
      followPointer(event);
    } finally {
      pointerBatch = false;
      if (pathDirty) publishPath();
    }
  }

  function releasePointer() {
    const pointer = activePointer;
    activePointer = null;
    lastPoint = null;
    lastCell = -1;
    if (pointer !== null && canvas.hasPointerCapture?.(pointer)) canvas.releasePointerCapture(pointer);
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (!board || solved || event.button > 0 || event.isPrimary === false || activePointer !== null) return;
    const point = stage.pick(event.clientX, event.clientY, 0.16);
    const cell = point ? board.cellAt(point) : -1;
    if (cell < 0) return;
    sound.unlock();
    canvas.focus({ preventScroll: true });
    activePointer = event.pointerId;
    lastPoint = { x: point.x, z: point.z };
    lastCell = cell;
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      if (event.isTrusted) { activePointer = null; lastPoint = null; lastCell = -1; return; }
    }
    // A line being built may begin anywhere.
    if (shell.building && path.length === 1 && cell !== head()) {
      puzzle = blankOwn(puzzle.world, cell);
      path = [cell];
      board.dispose();
      board = createBoard(stage, puzzle, { accent: themes.current.accent, theme: themes.current, fx });
      board.setPath(path, true);
      announce();
      return;
    }
    moveTo(cell, false);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!board) return;
    if (activePointer !== null) {
      if (event.pointerId !== activePointer) return;
      samplePointer(event, true);
    } else if (event.pointerType === 'mouse') {
      const point = stage.pick(event.clientX, event.clientY, 0.16);
      board.hover(point ? board.cellAt(point) : -1);
    }
  });
  canvas.addEventListener('pointerup', (event) => {
    if (event.pointerId !== activePointer) return;
    samplePointer(event);
    releasePointer();
  });
  canvas.addEventListener('pointercancel', (event) => {
    if (event.pointerId === activePointer) releasePointer();
  });
  canvas.addEventListener('lostpointercapture', (event) => {
    if (event.pointerId === activePointer) releasePointer();
  });
  canvas.addEventListener('pointerleave', () => { if (activePointer === null) board?.hover(-1); });
  canvas.addEventListener('blur', () => { releasePointer(); board?.hover(-1); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) releasePointer(); });

  canvas.addEventListener('keydown', (event) => {
    if (!board || solved || activePointer !== null || event.altKey || event.ctrlKey || event.metaKey) return;
    const n = puzzle.size;
    const h = head();
    const moves = { ArrowUp: h - n, ArrowDown: h + n, ArrowLeft: h % n > 0 ? h - 1 : -1, ArrowRight: h % n < n - 1 ? h + 1 : -1 };
    if (event.key in moves) {
      const cell = moves[event.key];
      event.preventDefault();
      if (cell < 0 || cell >= n * n) return;
      if (path.length > 1 && path[path.length - 2] === cell) cutTo(path.length - 2);
      else step(cell);
    } else if (event.key === 'Backspace') {
      event.preventDefault();
      cutTo(path.length - 2);
    }
  });

  retheme = (theme) => {
    stage.setTheme(theme);
    sound.setWorld(themes.name, themes.current.hour);
    if (board) rebuild();
  };
  shell = createShell({
    storageKey: 'zipper', sound,
    // On a visit from a link too, the board has to be long enough.
    isOwn: (code) => decodeOwn(code)?.path.length >= OWN_LEAST,
    onNew: start,
    onReset() {
      if (!board) return;
      releasePointer();
      clearTimeout(winTimer);
      if (solved) solved = false;
      if (path.length > 1) cutTo(0);
      else board.setPath(path, true);
      shell.clearFeedback();
      shell.restart();
      announce();
    },
    onUndo() {
      if (!board || solved) return;
      releasePointer();
      cutTo(path.length - 2);
    },
    onHint() {
      if (!board || solved) return;
      const next = hint(puzzle, path);
      assisted = true;
      if (next.type === 'cut') {
        board.showHint(path.slice(next.keep), { mistake: true });
        shell.toast('The highlighted part takes a wrong turn. Retrace it to the last unmarked cell.', 5000);
      } else if (next.type === 'extend') {
        board.showHint(next.cells);
        const number = puzzle.numbers[next.cells.at(-1)];
        shell.toast(`Follow the highlighted cells to ${number}. Draw the line yourself.`, 5000);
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
