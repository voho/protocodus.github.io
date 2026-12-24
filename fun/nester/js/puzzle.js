/* Nester — the puzzle, with no screen attached.

   A square meadow is divided into as many coloured nests as it has rows.
   Every row, every column and every nest gets one animal, and no two
   animals may touch, corners included.

   A puzzle starts from a random placement that keeps the rule. A nest grows
   round each animal until the meadow is full; while a second placement
   fits, one of its cells moves to a neighbouring nest, which spoils that
   placement and never the intended one. A deduction pass then grades the
   board, so an easy one can be solved without trying things out.

   Adventure boards add twists: `holes` that belong to no nest, `signs`,
   which are holes that say how many animals live around them, corners
   included, and `guests`, animals that are home from the start. */
import { createRng } from '../../shared/rng.js';
import { WORLDS, mixOf } from '../../shared/journey.js';

/* `level` is the deduction a board may need: 1 means some row, column or
   nest always has one cell left, 2 that a cell can be ruled out because an
   animal there would leave another nest or line without room. */
export const DIFFICULTIES = {
  easy: { size: 5, level: [1, 1] },
  medium: { size: 6, level: [1, 2] },
  hard: { size: 8, level: [2, 2] },
};

/* The nine boards of each adventure world and its golden one. */
const adventure = (rows) => rows.map(([size, level, holes = 0, twists]) => ({ size, level, holes, ...twists }));
export const LEVELS = {
  jungle: adventure([[4, [1, 1]], [4, [1, 1]], [5, [1, 1]], [5, [1, 1]], [5, [1, 2]], [5, [2, 2]], [6, [1, 1]], [6, [1, 2]], [6, [2, 2]], [7, [2, 2]]]),
  ocean: adventure([[5, [1, 1], 2], [5, [1, 2], 3], [5, [2, 2], 2], [6, [1, 1], 3], [6, [1, 2], 4], [6, [2, 2], 3], [6, [2, 2], 5], [7, [1, 1], 4], [7, [1, 2], 5], [8, [2, 2], 9]]),
  arctic: adventure([[6, [1, 2]], [6, [2, 2]], [6, [2, 2], 4], [7, [1, 1]], [7, [1, 2]], [7, [2, 2]], [7, [2, 2], 4], [7, [2, 2], 6], [7, [2, 2]], [8, [2, 2], 5]]),
  industrial: adventure([[6, [2, 2], 3], [7, [1, 2], 5], [7, [2, 2]], [7, [2, 2], 4], [7, [2, 2], 7], [8, [1, 1]], [8, [1, 2]], [8, [2, 2]], [8, [2, 2], 5], [9, [2, 2], 8]]),
  volcano: adventure([[7, [2, 2], 5], [7, [2, 2], 7], [8, [1, 2], 6], [8, [2, 2]], [8, [2, 2], 4], [8, [2, 2], 6], [8, [2, 2], 8], [8, [2, 2]], [8, [2, 2], 10], [9, [2, 2], 13]]),
  moon: adventure([[8, [2, 2]], [8, [2, 2], 6], [8, [2, 2], 8], [8, [2, 2], 10], [9, [1, 2]], [9, [1, 2], 6], [9, [2, 2]], [9, [2, 2], 6], [9, [2, 2], 9], [9, [2, 2], 14]]),
  candy: adventure([[5, [1, 2], 0, { signs: 3 }], [5, [2, 2], 0, { signs: 4 }], [6, [1, 1], 0, { signs: 4 }], [6, [2, 2], 0, { signs: 5 }], [7, [1, 2], 0, { signs: 5 }], [7, [2, 2], 0, { signs: 6 }], [7, [2, 2], 3, { signs: 5 }], [8, [1, 2], 0, { signs: 7 }], [8, [2, 2], 0, { signs: 8 }], [9, [2, 2], 0, { signs: 9 }]]),
  spooky: adventure([[6, [1, 2], 0, { guests: 1 }], [7, [2, 2], 0, { guests: 1 }], [7, [2, 2], 3, { signs: 4, guests: 1 }], [8, [2, 2], 0, { guests: 2 }], [8, [2, 2], 4, { signs: 4, guests: 1 }], [8, [2, 2], 0, { signs: 8, guests: 1 }], [9, [2, 2], 0, { guests: 2 }], [9, [2, 2], 0, { signs: 8, guests: 1 }], [9, [2, 2], 4, { signs: 8, guests: 1 }], [9, [2, 2], 6, { signs: 8, guests: 2 }]]),
};

/* The cells side by side with `cell`. */
function beside(n, cell) {
  const list = [];
  if (cell >= n) list.push(cell - n);
  if (cell + n < n * n) list.push(cell + n);
  if (cell % n > 0) list.push(cell - 1);
  if (cell % n < n - 1) list.push(cell + 1);
  return list;
}

/* The cells around `cell`, corners included. */
export function around(n, cell) {
  const list = [], row = Math.floor(cell / n), column = cell % n;
  for (let r = Math.max(0, row - 1); r <= Math.min(n - 1, row + 1); r++) {
    for (let c = Math.max(0, column - 1); c <= Math.min(n - 1, column + 1); c++) if (r * n + c !== cell) list.push(r * n + c);
  }
  return list;
}

/* The signs that already have all their animals. */
export const fullSigns = ({ size: n, signs = [] }, animals) => signs.filter(({ cell, count }) => around(n, cell).filter((other) => animals.includes(other)).length >= count);

/* One animal in each row, given as its column, none touching. */
function placement(n, rng) {
  const columns = [];
  const step = () => {
    if (columns.length === n) return true;
    for (const column of rng.shuffle(Array.from({ length: n }, (_, i) => i))) {
      if (columns.includes(column) || Math.abs(column - columns.at(-1)) < 2) continue;
      columns.push(column);
      if (step()) return true;
      columns.pop();
    }
    return false;
  };
  step();
  return columns.map((column, row) => row * n + column);
}

/* Grow the nests from the animals over every cell that is not a hole. Some
   grow more eagerly than others, which gives small and large nests. */
function growNests(n, animals, holes, rng) {
  const nest = new Array(n * n).fill(-1);
  for (const cell of holes) nest[cell] = -2;
  animals.forEach((cell, i) => { nest[cell] = i; });
  const appetite = animals.map(() => 0.25 + rng.next() ** 2);
  let left = n * n - holes.length - n;
  while (left) {
    const edge = [];
    let total = 0;
    for (let cell = 0; cell < n * n; cell++) {
      if (nest[cell] !== -1) continue;
      for (const other of beside(n, cell)) if (nest[other] >= 0) { edge.push([cell, nest[other]]); total += appetite[nest[other]]; }
    }
    if (!edge.length) return null; // holes cut a corner off
    let roll = rng.next() * total;
    const [cell, owner] = edge.find(([, k]) => (roll -= appetite[k]) <= 0) || edge.at(-1);
    nest[cell] = owner;
    left--;
  }
  return nest.map((k) => (k === -2 ? -1 : k));
}

/* Whether a nest stays in one piece without `cell`. */
function holdsTogether(n, nest, cell) {
  const own = nest[cell], cells = [];
  for (let i = 0; i < n * n; i++) if (nest[i] === own && i !== cell) cells.push(i);
  if (!cells.length) return false;
  const seen = new Set([cells[0]]), queue = [cells[0]];
  while (queue.length) for (const other of beside(n, queue.pop())) {
    if (other !== cell && nest[other] === own && !seen.has(other)) { seen.add(other); queue.push(other); }
  }
  return seen.size === cells.length;
}

/* Whether animals on two cells break the rule between them. An `open`
   board, one being built, has no nests yet. */
export function clash({ size: n, nest, open }, a, b) {
  const row = Math.floor(a / n) - Math.floor(b / n), column = a % n - b % n;
  return row === 0 || column === 0 || (!open && nest[a] === nest[b]) || (Math.abs(row) === 1 && Math.abs(column) === 1);
}

/* Up to `limit` full placements, each a cell per row. */
export function solve(puzzle, limit = 2) {
  const { size: n, nest, guests = [] } = puzzle;
  const solutions = [], cells = [], columns = new Uint8Array(n), nests = new Uint8Array(n);
  const home = new Map(guests.map((cell) => [Math.floor(cell / n), cell]));
  const signs = (puzzle.signs || []).map(({ cell, count }) => ({ count, last: Math.min(n - 1, Math.floor(cell / n) + 1), near: new Set(around(n, cell)) }));
  // Never more than a sign says, and all of them once the rows by it are done.
  const fits = (row) => signs.every(({ count, last, near }) => {
    const seen = cells.filter((cell) => near.has(cell)).length;
    return seen <= count && (row <= last || seen === count);
  });
  const step = (row) => {
    if (signs.length && !fits(row)) return;
    if (row === n) { solutions.push(cells.slice()); return; }
    for (let column = 0; column < n; column++) {
      const cell = row * n + column, own = nest[cell];
      if (home.has(row) && home.get(row) !== cell) continue;
      if (own < 0 || columns[column] || nests[own] || (row && Math.abs(cells[row - 1] % n - column) < 2)) continue;
      columns[column] = nests[own] = 1;
      cells.push(cell);
      step(row + 1);
      cells.pop();
      columns[column] = nests[own] = 0;
      if (solutions.length >= limit) return;
    }
  };
  step(0);
  return solutions;
}

/* Every row, column, nest and sign, as { kind, index, cells, count }: that
   many animals live in those cells. */
export function units({ size: n, nest, signs = [], open }) {
  const list = [];
  for (let i = 0; i < n; i++) {
    if (!open) list.push({ kind: 'nest', index: i, count: 1, cells: nest.flatMap((k, cell) => (k === i ? [cell] : [])) });
    list.push({ kind: 'row', index: i, count: 1, cells: Array.from({ length: n }, (_, k) => i * n + k).filter((cell) => nest[cell] >= 0) });
    list.push({ kind: 'column', index: i, count: 1, cells: Array.from({ length: n }, (_, k) => k * n + i).filter((cell) => nest[cell] >= 0) });
  }
  signs.forEach(({ cell, count }, index) => { if (count) list.push({ kind: 'number', index, count, cells: around(n, cell).filter((other) => nest[other] >= 0) }); });
  return list;
}

/* How many animals a row, column, nest or sign still waits for. */
const missing = (unit, animals) => unit.count - unit.cells.filter((cell) => animals.includes(cell)).length;

/* The next thing that follows from the animals already down. `free` holds
   the cells still possible and is narrowed as cells are ruled out. Returns
   { cell, unit, level } or null when it would take a guess. */
function deduce(puzzle, all, animals, free) {
  const open = all.filter((unit) => missing(unit, animals) > 0);
  let level = 1;
  while (true) {
    for (const unit of open) {
      const left = unit.cells.filter((cell) => free.has(cell));
      const wanted = missing(unit, animals);
      if (left.length === wanted) return { cell: left[0], unit, level };
      if (left.length < wanted) return null;
    }
    const spoiler = [...free].find((cell) => open.some((unit) => !unit.cells.includes(cell) && unit.cells.every((other) => !free.has(other) || clash(puzzle, cell, other))));
    if (spoiler === undefined) return null;
    free.delete(spoiler);
    level = 2;
  }
}

/* The cells that can still get an animal. */
export function freeCells(puzzle, animals) {
  const closed = new Set(fullSigns(puzzle, animals).flatMap(({ cell }) => around(puzzle.size, cell)));
  return new Set(puzzle.nest.flatMap((k, cell) => (k >= 0 && !closed.has(cell) && !animals.some((other) => clash(puzzle, cell, other)) ? [cell] : [])));
}

/* The strongest deduction a board needs; 3 when deduction is not enough. */
export function grade(puzzle) {
  const all = units(puzzle), animals = [...(puzzle.guests || [])];
  let level = 1;
  while (animals.length < puzzle.size) {
    const next = deduce(puzzle, all, animals, freeCells(puzzle, animals));
    if (!next) return 3;
    level = Math.max(level, next.level);
    animals.push(next.cell);
  }
  return level;
}

function attempt(difficulty, seed, spec, rng) {
  const n = spec.size;
  const solution = placement(n, rng);
  const { holes: gaps = 0, signs = 0 } = spec;
  const gone = gaps + signs ? rng.shuffle(Array.from({ length: n * n }, (_, cell) => cell).filter((cell) => !solution.includes(cell))).slice(0, gaps + signs) : [];
  const nest = growNests(n, solution, gone, rng);
  if (!nest) return null;
  const puzzle = { difficulty, seed, size: n, nest, holes: gone.slice(0, gaps), solution };
  if (signs) puzzle.signs = gone.slice(gaps).map((cell) => ({ cell, count: around(n, cell).filter((other) => solution.includes(other)).length }));
  if (spec.guests) puzzle.guests = rng.shuffle(solution.slice()).slice(0, spec.guests);
  if (!settle(puzzle, rng)) return null;
  const level = grade(puzzle);
  // A nest of one cell gives itself away; one is a welcome start.
  const tiny = solution.filter((_, i) => nest.filter((k) => k === i).length === 1).length;
  if (level < spec.level[0] || level > spec.level[1] || tiny > 1) return null;
  // A twist that changes nothing would only be decoration.
  if (['signs', 'guests'].some((twist) => puzzle[twist] && solve({ ...puzzle, [twist]: undefined }).length === 1)) return null;
  puzzle.level = level;
  return puzzle;
}

/* Move cells between the nests of `puzzle` until only its own placement
   fits; false when that leads nowhere. */
function settle(puzzle, rng) {
  const { size: n, nest, solution } = puzzle;
  for (let round = 0; round < 80; round++) {
    const other = solve(puzzle, 2).find((cells) => cells.some((cell, row) => cell !== solution[row]));
    if (!other) return true;
    const moves = [];
    for (const cell of other) {
      if (solution.includes(cell) || !holdsTogether(n, nest, cell)) continue;
      for (const neighbour of beside(n, cell)) if (nest[neighbour] >= 0 && nest[neighbour] !== nest[cell]) moves.push([cell, nest[neighbour]]);
    }
    if (!moves.length) return false;
    const [cell, owner] = rng.pick(moves);
    nest[cell] = owner;
  }
  return false;
}

function firstFit(difficulty, seed, spec, rng) {
  for (let tries = 0; tries < 6000; tries++) {
    const puzzle = attempt(difficulty, seed, spec, rng);
    if (puzzle) return puzzle;
  }
  throw new Error(`Nester: no puzzle for ${difficulty}/${seed}`);
}

/* A puzzle of the difficulty for the seed. The same two always give the
   same board. */
export function generate(difficulty, seed) {
  // A surprise: a new board after one of the adventure's, with the rules of its world.
  if (difficulty === 'mix') {
    const mix = mixOf(seed);
    return { ...firstFit(difficulty, seed, LEVELS[mix.world][mix.index], createRng(`nester:mix:${seed}`)), world: mix.world, mix };
  }
  return firstFit(difficulty, seed, DIFFICULTIES[difficulty] || DIFFICULTIES.medium, createRng(`nester:${difficulty}:${seed}`));
}

/* Where the dice stand after the failed tries of the slowest boards, which
   then need not be made again while the player waits. */
const START = { 'jungle-7': 1185205177, 'arctic-4': 3775801375, 'industrial-6': 3037270315, 'moon-5': 4243559642, 'moon-9': 372047574 };
/* Board `index` (0 to 9) of an adventure world: always the same one. */
export function generateLevel(world, index) {
  return firstFit(world, String(index + 1), LEVELS[world][index], createRng(START[`${world}-${index + 1}`] ?? `nester:adventure:${world}:${index}`));
}

/* ---------- boards of the player's own ---------- */

const OWN_SIZE = 6;

/* The meadow animals are put on: no nests yet, only rows and columns. */
export const blankOwn = (world) => ({ difficulty: 'own', seed: '', world, size: OWN_SIZE, open: true, holes: [], nest: new Array(OWN_SIZE ** 2).fill(0), solution: [] });

/* A code short enough for a link: the world, how many animals and where, a
   letter for how the nests grow, and the cells that are to be obstacles. */
export const encodeOwn = ({ world, animals, growth, rocks }) => [WORLDS.indexOf(world), animals.length, ...animals, growth, ...rocks].map((value) => value.toString(36)).join('');

/* What `encodeOwn` was given, or null when it is no such code. */
export function decodeOwn(code) {
  const [at, count = 0, ...rest] = [...code].map((digit) => parseInt(digit, 36)), world = WORLDS[at];
  if (!world || !(count <= OWN_SIZE)) return null;
  const animals = rest.slice(0, count), [growth = 0, ...rocks] = rest.slice(count), blank = blankOwn(world);
  if (animals.length < count || rest.some(Number.isNaN) || new Set([...animals, ...rocks]).size < animals.length + rocks.length) return null;
  return animals.some((cell, i) => animals.some((other, k) => k < i && clash(blank, cell, other))) ? null : { world, animals, growth, rocks };
}

/* The puzzle whose answer is where the animals of the code are: nests grow
   around them. Null while some are missing or where obstacles leave a corner
   that no nest can reach. */
export function puzzleFromOwn(code) {
  const { world, animals, rocks } = decodeOwn(code);
  if (animals.length < OWN_SIZE) return null;
  const solution = animals.slice().sort((a, b) => a - b);
  let kept = null;
  for (let tries = 0; tries < 60; tries++) {
    const rng = createRng(`nester:own:${code}:${tries}`), nest = growNests(OWN_SIZE, solution, rocks, rng);
    if (!nest) return null;
    const puzzle = { difficulty: 'own', seed: code, world, size: OWN_SIZE, nest, holes: rocks, solution };
    if (!settle(puzzle, rng)) continue;
    // Rather one that takes no guessing.
    if (grade(puzzle) < 3) return puzzle;
    kept ||= puzzle;
  }
  return kept;
}

/* ---------- play ---------- */

/* The animals that keep `cell` from getting one. */
export const blockers = (puzzle, animals, cell) => animals.filter((other) => clash(puzzle, cell, other));

export const isSolved = (puzzle, animals) => animals.length === puzzle.size
  && fullSigns(puzzle, animals).length === (puzzle.signs?.length || 0)
  && animals.every((cell, i) => puzzle.nest[cell] >= 0 && animals.every((other, k) => k <= i || !clash(puzzle, cell, other)));

/* A row, column, nest or sign without enough cells left for its animals. */
export function stuck(puzzle, animals) {
  const free = freeCells(puzzle, animals);
  return units(puzzle).find((unit) => unit.cells.filter((cell) => free.has(cell)).length < missing(unit, animals)) || null;
}

/* Guidance for a hint: an animal to reconsider, or a cell for the next one
   with the row, column or nest that gives it away. The caller only
   highlights it. */
export function hint(puzzle, animals) {
  const wrong = animals.find((cell) => !puzzle.solution.includes(cell));
  if (wrong !== undefined) return { type: 'lift', cell: wrong };
  if (animals.length === puzzle.size) return { type: 'done' };
  const next = deduce(puzzle, units(puzzle), animals, freeCells(puzzle, animals));
  return { type: 'place', cell: next ? next.cell : puzzle.solution.find((cell) => !animals.includes(cell)), unit: next?.unit || null };
}
