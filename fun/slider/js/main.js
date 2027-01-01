/* Slider — wiring: the puzzle, the board, the pointer and the chrome. */
import { createStage } from '../../shared/stage.js';
import { createBursts } from '../../shared/particles.js';
import { createSound } from '../../shared/sound.js';
import { createShell } from '../../shared/shell.js';
import { waitForFont } from '../../shared/slab.js';
import { randomSeed } from '../../shared/rng.js';
import { createThemeSwitch } from '../../shared/themes.js';
import { generate, generateLevel, cellsOf, slides, slide, together, isSolved, route, decodeOwn } from './puzzle.js';
import { createBoard } from './board.js';
import { createWorkshop } from './workshop.js';

/* The rules of the adventure: a name, where they apply and what they say. */
const NEWS = [
  ['holes', (puzzle) => puzzle.holes.length, 'Something is in the way, and it never moves!'],
  ['ice', (puzzle) => puzzle.ice, 'Ice! Everything slides until something stops it.'],
  ['crates', (puzzle) => puzzle.pieces.some(({ way }) => way === 'any'), 'The round ones with arrows slide all four ways.'],
  ['tied', (puzzle) => puzzle.tied, 'A rope! These two always move together.'],
];
const canvas = document.getElementById('stage');
const loading = document.querySelector('[data-loading]');
const status = document.querySelector('[data-status]');

// The theme is picked before the table is built; a later pick redresses it.
let retheme = null, shell = null;
const themes = createThemeSwitch({ fallback: 'jungle', onChange: (theme) => retheme?.(theme), onPick: (theme) => shell?.toast(theme.label) });
const sound = createSound('slider');
const stage = createStage(canvas, { theme: themes.current, onPoke: (poke) => { sound.poke(poke); if (poke.what === 'creature') shell?.meet(); } });
if (!stage) {
  loading.classList.add('failed');
  loading.querySelector('[data-loading-text]').textContent = 'Slider needs WebGL 2, which this browser or device does not provide.';
} else {
  boot();
}

async function boot() {
  await waitForFont();
  const fx = { confetti: createBursts(stage.scene, { max: 400 }), sparks: createBursts(stage.scene, { max: 300, additive: true }) };

  let puzzle = null;
  let board = null;
  // The first cell of every piece, and the positions before it, one for each move.
  let position = [];
  let undo = [];
  let solved = false;
  let assisted = false;
  // A press: the piece, how far it can go each way and how far it has been pulled.
  let drag = null;
  let cursor = -1, grabbed = -1;
  let hintedAt = null;
  let winTimer = 0;
  let explained = null;

  const pieceAt = (cell) => position.findIndex((first, i) => cellsOf(puzzle, puzzle.pieces[i], first).includes(cell));
  const count = (moves) => `${moves} move${moves === 1 ? '' : 's'}`;

  function announce() {
    if (!puzzle) return;
    const n = puzzle.size, column = position[0] % n, from = puzzle.start[0] % n;
    status.textContent = solved ? 'Solved.' : `${count(undo.length)}. The cart is in column ${column + 1} of ${n - 1}.`;
    // A rule met for the first time is explained once.
    if (shell && explained !== puzzle) {
      explained = puzzle;
      const news = NEWS.find(([key, isHere]) => isHere(puzzle) && shell.once(key));
      if (news) shell.toast(news[2], 7000);
      if (shell.isFirst() && !undo.length) {
        const [{ piece, position: after }] = route(puzzle, position), { length, way } = puzzle.pieces[piece], half = (length - 1) * (way === 'down' ? n : 1);
        shell.guide(() => [position[piece], after[piece]].map((cell) => {
          const from = stage.project(board.centre(cell)), to = stage.project(board.centre(cell + half));
          return { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
        }));
      }
    }
    stage.wear(shell?.hat(themes.name) || 0);
    sound.setFullness(column / (n - 2));
    shell?.setSize?.(n);
    shell?.keep?.(!solved && undo.length ? { position, undo } : null);
    shell?.setProgress?.(Math.max(0, column - from), Math.max(1, n - 2 - from), solved ? `Out in ${count(undo.length)}` : `Best: ${count(puzzle.best)}`, undo.length);
    shell?.setUndoAvailable?.(!solved && undo.length > 0);
  }

  function start(difficulty, seed, { level = null, own = null, world, kept = null, assisted: helped = false } = {}) {
    clearTimeout(winTimer);
    try {
      puzzle = level ? generateLevel(level.world, level.index) : own ? decodeOwn(own.code) : generate(difficulty, seed);
      if (own && !own.building) puzzle.best = route(puzzle, puzzle.start)?.length;
    } catch (error) {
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
    const fits = Array.isArray(kept?.undo) && kept.position?.length === puzzle.start.length;
    position = fits ? kept.position : puzzle.start;
    undo = fits ? kept.undo : [];
    hintedAt = null;
    solved = false;
    assisted = helped;
    cursor = grabbed = -1;
    board.show(position, true);
    if (own?.building) { solved = true; workshop.open(); } else announce();
  }

  /* The same board and pieces, dressed in the theme just picked. */
  function rebuild() {
    releasePointer();
    board.dispose();
    board = createBoard(stage, puzzle, { theme: themes.current, fx });
    board.show(position, true);
  }

  /* While the player builds, the board is made anew after every stroke. */
  const workshop = createWorkshop({
    canvas, stage, sound,
    get shell() { return shell; }, get board() { return board; }, get puzzle() { return puzzle; },
    show(next) {
      puzzle = next;
      position = next.start;
      rebuild();
    },
  });

  function finish() {
    solved = true;
    const ms = shell.finish(), best = undo.length <= puzzle.best;
    sound.win();
    announce();
    board.celebrate();
    stage.react('party');
    stage.flash('#ffffff', 0.8);
    shell.pop(assisted ? 'Free!' : best ? 'Perfect!' : 'Bravo!', { x: stage.width / 2, y: stage.height * 0.42 }, true);
    const finished = puzzle, note = best ? 'In the fewest moves there are!' : `In ${count(undo.length)}; ${puzzle.best} would do.`;
    winTimer = setTimeout(() => { if (puzzle === finished && solved) { shell.showWin({ ms, assisted, note }); announce(); } }, shell.pause);
  }

  /* Slide a piece by a change of cell. */
  function move(piece, by) {
    if (!by) { board.show(position); return; }
    undo.push(position);
    position = slide(puzzle, position, piece, by);
    shell.begin();
    shell.clearFeedback();
    board.show(position);
    if (isSolved(puzzle, position)) { sound.slide(1); finish(); return; }
    sound.slide(position[0] % puzzle.size / (puzzle.size - 2));
    if (piece === 0) stage.react('cheer', board.centre(position[0]));
    announce();
  }

  function refuse(piece) {
    board.refuse(piece);
    sound.buzz();
    stage.react('frown', board.centre(position[piece]));
    shell.setFeedback(piece ? 'Stuck! Make room for this one first.' : 'The road is blocked. Clear the way to the gate.');
  }

  /* A tap sends a piece as far as it goes, towards the end that was tapped. */
  function tap(piece, cell) {
    const ways = slides(puzzle, position, piece);
    if (!ways.length) { refuse(piece); return; }
    if (ways.length > 1 && puzzle.pieces[piece].way === 'any') { shell.setFeedback('Drag it the way it should go.'); board.refuse(piece); return; }
    const cells = cellsOf(puzzle, puzzle.pieces[piece], position[piece]);
    const forward = cells.indexOf(cell) >= cells.length / 2;
    const { step, far } = ways.find((way) => way.step > 0 === forward) || ways[0];
    move(piece, step * far);
  }

  const pointFrom = (event) => stage.pick(event.clientX, event.clientY, 0.3);
  function releasePointer() {
    const pointer = drag?.pointerId;
    drag = null;
    if (pointer !== undefined && canvas.hasPointerCapture?.(pointer)) canvas.releasePointerCapture(pointer);
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (!board || solved || drag || event.isPrimary === false || event.button > 0) return;
    const point = pointFrom(event), cell = point ? board.cellAt(point) : -1, piece = cell < 0 ? -1 : pieceAt(cell);
    if (piece < 0) return;
    sound.unlock();
    canvas.focus({ preventScroll: true });
    drag = { pointerId: event.pointerId, piece, cell, x: point.x, z: point.z, ways: slides(puzzle, position, piece), step: 0, pull: 0, moved: false };
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      if (event.isTrusted) { drag = null; return; }
    }
    board.hover(piece);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!board) return;
    if (!drag) {
      if (event.pointerType !== 'mouse' || solved) return;
      const point = pointFrom(event), cell = point ? board.cellAt(point) : -1;
      board.hover(cell < 0 ? -1 : pieceAt(cell));
      return;
    }
    const point = event.pointerId === drag.pointerId && pointFrom(event);
    if (!point) return;
    const n = puzzle.size, dx = point.x - drag.x, dz = point.z - drag.z;
    // The way pulled the most; a round piece may change its mind near its place.
    const pulls = drag.ways.map((way) => ({ ...way, pull: (Math.abs(way.step) === n ? dz : dx) * Math.sign(way.step) })).sort((a, b) => b.pull - a.pull);
    const way = drag.pull > 0.3 ? pulls.find(({ step }) => step === drag.step || step === -drag.step) : pulls[0];
    if (Math.hypot(dx, dz) > 0.16) drag.moved = true;
    if (!way || !drag.moved) return;
    drag.step = way.step;
    drag.far = way.far;
    drag.pull = Math.max(0, Math.min(way.far, way.pull));
    const by = drag.pull * Math.sign(way.step);
    board.drag(together(puzzle, drag.piece), position, Math.abs(way.step) === n ? 0 : by, Math.abs(way.step) === n ? by : 0);
  });
  const release = (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const { piece, cell, step, far, pull, moved, ways } = drag;
    releasePointer();
    if (event.pointerType !== 'mouse') board.hover(-1);
    if (event.type !== 'pointerup') { board.show(position); return; }
    if (!moved) tap(piece, cell);
    else if (!ways.length) refuse(piece);
    // A flick is enough on ice, where only the far end is a place to stop.
    else move(piece, step * (puzzle.ice ? (pull > 0.25 ? far : 0) : Math.round(pull)));
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('lostpointercapture', release);
  canvas.addEventListener('pointerleave', () => { if (!drag) board?.hover(-1); });
  const letGo = () => { if (drag) { releasePointer(); board.show(position); } };
  canvas.addEventListener('blur', () => { letGo(); board?.hover(-1); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) letGo(); });

  canvas.addEventListener('keydown', (event) => {
    if (!board || solved || drag || event.altKey || event.ctrlKey || event.metaKey) return;
    const n = puzzle.size, step = { ArrowUp: -n, ArrowDown: n, ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step) {
      event.preventDefault();
      if (grabbed >= 0) {
        const way = slides(puzzle, position, grabbed).find((other) => other.step === step);
        if (way) move(grabbed, step * (puzzle.ice ? way.far : 1)); else refuse(grabbed);
        if (!solved) { cursor = position[grabbed]; board.hover(grabbed); }
        return;
      }
      // From one piece to the nearest one that way.
      const from = cursor < 0 ? position[0] : cursor, [c, r] = [from % n, Math.floor(from / n)], own = pieceAt(from);
      const cost = position.flatMap((first, i) => (i === own ? [] : cellsOf(puzzle, puzzle.pieces[i], first).map((cell) => {
        const dx = cell % n - c, dz = Math.floor(cell / n) - r, ahead = Math.abs(step) === n ? dz * Math.sign(step) : dx * step, aside = Math.abs(Math.abs(step) === n ? dx : dz);
        return ahead > 0 ? { cell, cost: ahead + aside * 1.5 } : null;
      }))).filter(Boolean).sort((a, b) => a.cost - b.cost);
      cursor = cursor < 0 ? from : cost[0]?.cell ?? cursor;
      board.hover(pieceAt(cursor));
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      sound.unlock();
      if (cursor < 0) cursor = position[0];
      grabbed = grabbed < 0 ? pieceAt(cursor) : -1;
      board.hover(pieceAt(cursor));
      if (grabbed >= 0) { sound.pebble(); shell.setFeedback('Now slide it with the arrow keys. Enter lets go.'); } else shell.clearFeedback();
    } else if (event.key === 'Escape' && grabbed >= 0) { grabbed = -1; shell.clearFeedback(); }
  });

  retheme = (theme) => {
    stage.setTheme(theme);
    sound.setWorld(themes.name, themes.current.hour);
    if (board) rebuild();
  };
  shell = createShell({
    storageKey: 'slider', sound,
    onNew: start,
    isOwn: (code) => Boolean(decodeOwn(code)),
    onReset() {
      if (!board) return;
      if (shell.building) { workshop.clear(); return; }
      releasePointer();
      clearTimeout(winTimer);
      solved = false;
      if (undo.length) sound.lift();
      position = puzzle.start;
      undo = [];
      grabbed = -1;
      shell.clearFeedback();
      shell.restart();
      board.show(position);
      announce();
    },
    onUndo() {
      if (shell.building) { workshop.undo(); return; }
      if (!board || solved || !undo.length) return;
      releasePointer();
      shell.clearFeedback();
      position = undo.pop();
      sound.back();
      board.show(position);
      announce();
    },
    onHint() {
      if (!board || solved) return;
      const way = route(puzzle, position);
      assisted = true;
      if (!way) shell.toast('There is no way out from here. Take a few steps back with Undo.', 5000);
      else {
        // First which piece; asked again about the same position, where to.
        const [{ piece, position: after }] = way, state = position.join();
        const again = hintedAt === state;
        hintedAt = state;
        board.showHint(piece, again ? after[piece] : -1);
        shell.toast(again ? 'Slide it to the bright place.' : `Move the one that hops. ${count(way.length)} to go. Ask again to see where.`, 5000);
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
