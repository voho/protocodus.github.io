/* Slider — the puzzle, with no screen attached.

   A little one in a cart has to leave the board through the gate at the
   right end of its row. Long pieces are in the way; each slides along its
   own length and none may be lifted.

   A board starts as a random crowd with the cart at the gate. Every
   position that can be reached from there is worked out, each with the
   number of moves it takes from it, and the game begins at the one that
   takes the most, up to what the difficulty allows. So every board can be
   solved, and the fewest moves are known.

   Adventure boards are kept as maps in levels.js, picked by
   tools/make-levels.mjs, and add twists: `holes`
   that nothing passes, crates of one cell that slide all four ways, `ice` on which a piece stops only when
   something is in its way, and pieces `tied` together that move as one. */
import { createRng } from '../../shared/rng.js';
import { WORLDS, mixOf } from '../../shared/journey.js';
import { LEVELS, CROWDS } from './levels.js';

export { LEVELS };

/* `moves` is the range of the fewest moves a board may take. Crowds that take
   many are rare, so medium and hard boards begin with one from CROWDS. */
export const DIFFICULTIES = {
  easy: { size: 5, bars: 6, moves: [4, 7] },
  medium: { size: 6, bars: 10, moves: [8, 13] },
  hard: { size: 6, bars: 12, moves: [15, 30] },
};

/* A crowd with more positions than this is not worth the wait. */
const LIMIT = 6000;

/* The row of the cart and its gate. */
export const gateRow = (n) => Math.floor((n - 1) / 2);

/* The cells a piece covers when its first one is `cell`. */
export function cellsOf({ size: n }, { length, way }, cell) {
  const step = way === 'down' ? n : 1;
  return Array.from({ length }, (_, i) => cell + i * step);
}

/* A position is a list with the first cell of every piece; piece 0 is the cart. */
export const isSolved = ({ size: n }, position) => position[0] % n === n - 2;

/* The pieces that move with `piece`, itself included. */
export const together = ({ tied = [] }, piece) => tied.find((pair) => pair.includes(piece)) || [piece];

/* 1 for every cell with something on it. */
function crowd(puzzle, position) {
  const taken = new Uint8Array(puzzle.size ** 2);
  for (const cell of puzzle.holes) taken[cell] = 1;
  puzzle.pieces.forEach((piece, i) => { for (const cell of cellsOf(puzzle, piece, position[i])) taken[cell] = 1; });
  return taken;
}

/* How far `piece` can slide each way it may: { step, far }, `step` being the
   change of cell. On ice only the far end is a place to stop. */
export function slides(puzzle, position, piece, taken = crowd(puzzle, position)) {
  const n = puzzle.size, { way } = puzzle.pieces[piece], list = [];
  const own = together(puzzle, piece).flatMap((i) => cellsOf(puzzle, puzzle.pieces[i], position[i]));
  for (const cell of own) taken[cell] = 0;
  for (const step of way === 'down' ? [-n, n] : way === 'across' ? [-1, 1] : [-1, 1, -n, n]) {
    const open = (cell) => {
      const next = cell + step;
      return next >= 0 && next < n * n && !taken[next] && (step === n || step === -n || Math.floor(next / n) === Math.floor(cell / n));
    };
    let far = 0;
    while (own.every((cell) => open(cell + far * step))) far++;
    if (far) list.push({ step, far });
  }
  for (const cell of own) taken[cell] = 1;
  return list;
}

export const slide = (puzzle, position, piece, by) => {
  const moving = together(puzzle, piece);
  return position.map((cell, i) => (moving.includes(i) ? cell + by : cell));
};

/* Every position that can be reached from `start`, nearest first, up to
   `limit` of them. `visit(from, to, cart)` is called for each single move
   between two of them, by their numbers, and may end the search with false. This is the heart of making a board and
   of the hints, thousands of times over, so a position is a run of bytes in
   one list and its key a number that a move changes by a sum. */
function explore(puzzle, start, limit, visit) {
  const { size: n, pieces, holes, ice } = puzzle, count = pieces.length, N = n * n;
  const groups = pieces.flatMap(({ way }, piece) => {
    const moving = together(puzzle, piece);
    return moving[0] === piece ? [{ moving, steps: way === 'down' ? [-n, n] : way === 'across' ? [-1, 1] : [-1, 1, -n, n] }] : [];
  });
  // A bar has at most eight places along its line, a crate all the cells.
  let weight = 1;
  const weights = pieces.map(({ way }) => { const own = way === 'down' ? weight / n : weight; weight *= way === 'any' ? 64 : 8; return own; });
  const covers = pieces.map((piece) => cellsOf(puzzle, piece, 0));
  const list = new Uint8Array(limit * count), taken = new Uint8Array(N), numbers = new Map(), keys = new Float64Array(limit);
  list.set(start);
  numbers.set(0, 0);
  let total = 1;
  for (let at = 0; at < total; at++) {
    taken.fill(0);
    for (const cell of holes) taken[cell] = 1;
    for (let i = 0; i < count; i++) for (const cover of covers[i]) taken[list[at * count + i] + cover] = i + 2;
    for (const { moving, steps } of groups) for (const step of steps) {
      const sideways = step === 1 || step === -1;
      for (let k = 1, open = true; open; k++) {
        for (const i of moving) for (const cover of covers[i]) {
          const from = list[at * count + i] + cover + step * (k - 1), to = from + step, there = taken[to];
          if (to < 0 || to >= N || (sideways && (step > 0 ? to % n === 0 : from % n === 0)) || (there && !moving.includes(there - 2))) open = false;
        }
        // Without ice every cell on the way is a place to stop.
        const stop = ice ? (open ? 0 : k - 1) : open ? k : 0;
        if (!stop) continue;
        let key = keys[at];
        for (const i of moving) key += stop * step * weights[i];
        let next = numbers.get(key);
        if (next === undefined) {
          if (total === limit) return null;
          next = total++;
          numbers.set(key, next);
          keys[next] = key;
          list.copyWithin(next * count, at * count, (at + 1) * count);
          for (const i of moving) list[next * count + i] += stop * step;
        }
        if (visit(at, next, list[next * count]) === false) return { list, total };
      }
    }
  }
  return { list, total };
}
const positionAt = (list, count, at) => [...list.subarray(at * count, (at + 1) * count)];

/* The fewest moves to the gate, as a list of { piece, position }, or null
   when there is no way any more, which only ice can do. */
export function route(puzzle, start, limit = 60000) {
  if (isSolved(puzzle, start)) return [];
  const count = start.length, before = [-1];
  let goal = -1;
  const found = explore(puzzle, start, limit, (from, to, cart) => {
    if (to !== before.length) return true;
    before.push(from);
    if (!isSolved(puzzle, [cart])) return true;
    goal = to;
    return false;
  });
  if (goal < 0) return null;
  const { list } = found;
  const steps = [];
  for (let at = goal; at > 0; at = before[at]) {
    const position = positionAt(list, count, at), last = positionAt(list, count, before[at]);
    steps.unshift({ piece: position.findIndex((cell, i) => cell !== last[i]), position });
  }
  return steps;
}

/* One try at a board of `spec`, or null. */
export function attempt(difficulty, seed, spec, rng) {
  const n = spec.size, { bars, holes = 0, crates = 0, tied = 0 } = spec;
  const puzzle = { difficulty, seed, size: n, holes: [], pieces: [{ length: 2, way: 'across' }] };
  if (spec.ice) puzzle.ice = true;
  const position = [gateRow(n) * n + n - 2], taken = new Set(cellsOf(puzzle, puzzle.pieces[0], position[0]));
  const gate = (cell) => Math.floor(cell / n) === gateRow(n);
  // Put something down on a free place; `length` 1 is a rock or a crate.
  const put = (way, length) => {
    for (let tries = 0; tries < 30; tries++) {
      const column = rng.range(0, way === 'across' ? n - length : n - 1), row = rng.range(0, way === 'down' ? n - length : n - 1);
      const cell = row * n + column, cells = cellsOf(puzzle, { length, way }, cell);
      // Only the cart and what crosses its row may stand in it.
      if (cells.some((other) => taken.has(other)) || (way !== 'down' && gate(cell))) continue;
      cells.forEach((other) => taken.add(other));
      return cell;
    }
    return -1;
  };
  for (let i = 0; i < holes; i++) { const cell = put('any', 1); if (cell < 0) return null; puzzle.holes.push(cell); }
  for (let i = 0; i < bars + crates; i++) {
    const crate = i >= bars, length = crate ? 1 : n > 4 && rng.chance(0.4) ? 3 : 2, way = crate ? 'any' : rng.chance(0.65) ? 'down' : 'across';
    const cell = put(way, length);
    if (cell < 0) return null;
    puzzle.pieces.push({ length, way });
    position.push(cell);
  }
  if (tied) {
    puzzle.tied = [];
    const free = rng.shuffle(puzzle.pieces.map((_, i) => i).slice(1, bars + 1));
    while (puzzle.tied.length < tied) {
      const first = free.pop(), at = free.findIndex((i) => puzzle.pieces[i].way === puzzle.pieces[first]?.way);
      if (at < 0) return null;
      puzzle.tied.push([first, free.splice(at, 1)[0]].sort((a, b) => a - b));
    }
  }
  if (!begin(puzzle, position, spec.moves, rng)) return null;
  // Crates and tied pieces have to be part of the way out.
  const used = new Set(route(puzzle, puzzle.start).flatMap(({ piece }) => together(puzzle, piece)));
  if (puzzle.pieces.some(({ way }, i) => way === 'any' && !used.has(i)) || puzzle.tied?.some(([i]) => !used.has(i))) return null;
  return puzzle;
}

/* Let `puzzle` begin at a position that can be reached from `position` and
   takes the most moves within the range, or with `any` some number in it;
   false when there is none. */
function begin(puzzle, position, [least, most], rng, any = false) {
  const n = puzzle.size;
  // Linked lists of the moves into every position, to walk them backwards.
  const into = new Int32Array(LIMIT).fill(-1), source = [], follows = [];
  const found = explore(puzzle, position, LIMIT, (from, to) => { follows.push(into[to]); into[to] = source.push(from) - 1; });
  if (!found) return false;
  const { list, total } = found, count = position.length;
  const far = new Int16Array(total).fill(-1);
  let front = [], best = 0;
  for (let at = 0; at < total; at++) if (list[at * count] % n === n - 2) { far[at] = 0; front.push(at); }
  for (let d = 1; front.length && d <= most; d++) {
    const next = [];
    for (const at of front) for (let k = into[at]; k >= 0; k = follows[k]) if (far[source[k]] < 0) { far[source[k]] = best = d; next.push(source[k]); }
    front = next;
  }
  if (best < least) return false;
  if (any) best = rng.range(least, best);
  const starts = [];
  far.forEach((d, at) => { if (d === best) starts.push(at); });
  puzzle.start = positionAt(list, count, rng.pick(starts));
  puzzle.best = best;
  return true;
}

/* A puzzle of the difficulty for the seed. The same two always give the
   same board. */
export function generate(difficulty, seed) {
  const spec = DIFFICULTIES[difficulty] || DIFFICULTIES.medium, rng = createRng(`slider:${difficulty}:${seed}`);
  // A surprise: the crowd of one of the adventure's boards in another muddle.
  if (difficulty === 'mix') {
    const mix = mixOf(seed), puzzle = read(LEVELS[mix.world][mix.index], difficulty, seed);
    begin(puzzle, puzzle.start, [Math.ceil(puzzle.best * 0.6), puzzle.best + 8], rng, true);
    return Object.assign(puzzle, { world: mix.world, mix });
  }
  if (CROWDS[difficulty]) {
    const puzzle = read({ map: rng.pick(CROWDS[difficulty]) }, difficulty, seed);
    begin(puzzle, puzzle.start, spec.moves, rng, true);
    return puzzle;
  }
  for (;;) {
    const puzzle = attempt(difficulty, seed, spec, rng);
    if (puzzle) return puzzle;
  }
}

/* Board `index` (0 to 8) of an adventure world. */
export const generateLevel = (world, index) => read(LEVELS[world][index], world, String(index + 1));

/* A board from its map in levels.js. */
function read({ map, best, tied, ice }, difficulty, seed) {
  const rows = map.split('/'), n = rows.length, cells = rows.join('');
  const names = [...new Set(cells.replace(/[.#]/g, ''))].sort();
  const puzzle = {
    difficulty, seed, size: n, best,
    holes: [...cells].flatMap((mark, cell) => (mark === '#' ? [cell] : [])),
    pieces: names.map((name) => {
      const length = cells.split(name).length - 1;
      return { length, way: length === 1 ? 'any' : cells.indexOf(name) + 1 === cells.indexOf(name, cells.indexOf(name) + 1) ? 'across' : 'down' };
    }),
    start: names.map((name) => cells.indexOf(name)),
  };
  if (ice) puzzle.ice = true;
  if (tied) puzzle.tied = tied.map((pair) => [...pair].map((name) => names.indexOf(name)));
  return puzzle;
}

/* ---------- boards of the player's own ---------- */

const OWN_SIZE = 6;
/* What a letter of a board's code puts down; h is a rock. */
const KINDS = { a: [2, 'across'], b: [3, 'across'], c: [2, 'down'], d: [3, 'down'], e: [1, 'any'] };
/* More than this and a position no longer has a key of its own in `explore`,
   whose numbers hold 53 bits. */
const MOST = { bars: 12, crates: 2 };

/* A board with nothing on it but the cart. */
export const emptyOwn = (world) => ({ world, size: OWN_SIZE, holes: [], pieces: [{ length: 2, way: 'across' }], start: [gateRow(OWN_SIZE) * OWN_SIZE] });

/* A code short enough for a link: the world, then a cell and a letter for
   everything on the board but the cart. */
export const encodeOwn = ({ world, pieces, start, holes }) => WORLDS.indexOf(world).toString(36)
  + pieces.map(({ length, way }, i) => start[i].toString(36) + Object.keys(KINDS).find((kind) => KINDS[kind][0] === length && KINDS[kind][1] === way)).slice(1).join('')
  + holes.map((cell) => `${cell.toString(36)}h`).join('');

/* The board of a code, or null when it is not one. */
export function decodeOwn(code) {
  const world = WORLDS[parseInt(code[0], 36)];
  if (!world || !/^.([0-9a-z][a-eh])*$/.test(code)) return null;
  let puzzle = emptyOwn(world);
  for (const [, at, kind] of code.slice(1).matchAll(/(.)(.)/g)) {
    puzzle = kind === 'h' ? addOwn(puzzle, 1, 'rock', parseInt(at, 36)) : addOwn(puzzle, ...KINDS[kind], parseInt(at, 36));
    if (!puzzle) return null;
  }
  return puzzle;
}

/* `puzzle` with one more thing on it, or null where there is no room. */
function addOwn(puzzle, length, way, cell) {
  const n = puzzle.size, cells = cellsOf(puzzle, { length, way }, cell), taken = crowd(puzzle, puzzle.start);
  if (cells.some((other) => other >= n * n || taken[other]) || (way === 'across' && cell % n + length > n)) return null;
  if (way === 'rock') return { ...puzzle, holes: [...puzzle.holes, cell] };
  const crates = puzzle.pieces.filter((piece) => piece.way === 'any').length;
  if (way === 'any' ? crates === MOST.crates : puzzle.pieces.length - 1 - crates === MOST.bars) return null;
  return { ...puzzle, pieces: [...puzzle.pieces, { length, way }], start: [...puzzle.start, cell] };
}

/* What a stroke from one cell to another makes of the board, or null for
   nothing. Two or three cells become a long piece. A tap takes a long piece
   away and turns a free cell into a crate, a crate into a rock and a rock
   into a free cell. */
export function drawOwn(puzzle, from, to) {
  const n = puzzle.size;
  if (from !== to) {
    const dx = to % n - from % n, dz = Math.floor(to / n) - Math.floor(from / n), across = Math.abs(dx) >= Math.abs(dz), by = across ? dx : dz;
    const length = Math.min(3, Math.abs(by) + 1), step = (across ? 1 : n) * Math.sign(by);
    return addOwn(puzzle, length, across ? 'across' : 'down', by > 0 ? from : from + step * (length - 1));
  }
  if (puzzle.holes.includes(from)) return { ...puzzle, holes: puzzle.holes.filter((cell) => cell !== from) };
  const piece = puzzle.pieces.findIndex((other, i) => cellsOf(puzzle, other, puzzle.start[i]).includes(from));
  if (piece === 0) return null;
  if (piece < 0) return addOwn(puzzle, 1, 'any', from) || addOwn(puzzle, 1, 'rock', from);
  const without = { ...puzzle, pieces: puzzle.pieces.filter((_, i) => i !== piece), start: puzzle.start.filter((_, i) => i !== piece) };
  return puzzle.pieces[piece].way === 'any' ? addOwn(without, 1, 'rock', from) : without;
}
