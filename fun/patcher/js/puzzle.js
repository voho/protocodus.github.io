/* Patcher — the puzzle, with no screen attached.

   A board is a square grid with clue cells. The board is cut into
   rectangles ("patches") so that every patch holds exactly one clue and
   matches it: the icon is the patch's shape — square, wide (wider than
   tall) or tall — and a number, when there is one, its cell count.

   A puzzle starts as a random tiling of the grid, each patch given a clue
   cell and a clue. The solver then looks for a second cutting; while one
   exists, a clue that differs between the two is strengthened (a number
   added, or the clue cell moved) until only the intended one fits. A
   deduction pass grades what it takes to solve, so each difficulty plays
   as it says.

   Adventure boards add twists: `holes` no patch may cover, `fences` between
   two cells that no patch may cross, `bows` that tie two cells into one patch, and clues of `any` shape, which give
   only a number or nothing at all. */
import { createRng } from '../../shared/rng.js';
import { WORLDS, mixOf } from '../../shared/journey.js';

/* `kinds`: how clues are written. full: shape and number; shape: the shape
   alone, which the neighbours have to size. `level` is the deduction a
   board may need: 1 means some clue always has one patch left, 2 that some
   cell can be covered one way only, 3 that it takes looking ahead. */
export const DIFFICULTIES = {
  easy: { size: 5, maxArea: 6, singles: 0, kinds: { full: 0.8, shape: 0.2 }, level: [1, 1] },
  medium: { size: 7, maxArea: 8, singles: 0, kinds: { full: 0.55, shape: 0.45 }, level: [1, 2] },
  hard: { size: 9, maxArea: 10, singles: 0, kinds: { full: 0.35, shape: 0.65 }, level: [2, 3] },
};

/* The nine boards of each adventure world and its golden one. A world brings one idea in and
   the later ones mix them. `kinds` may add count (a number, any shape) and
   blank (any patch at all). */
const adventure = (rows) => rows.map(([size, maxArea, kinds, level, extra = {}]) => ({ size, maxArea, singles: 0, kinds, level, ...extra }));
const told = { full: 1 }, mixed = { full: 0.6, shape: 0.4 }, sparse = { full: 0.35, shape: 0.65 };
const counts = { full: 0.3, count: 0.7 }, riddles = { full: 0.2, count: 0.45, shape: 0.2, blank: 0.15 };
export const LEVELS = {
  jungle: adventure([[4, 4, told, [1, 1]], [4, 6, told, [1, 1]], [5, 6, told, [1, 1]], [5, 6, mixed, [1, 1]], [5, 6, mixed, [1, 2]], [5, 6, sparse, [1, 2]], [6, 6, told, [1, 1]], [6, 8, mixed, [1, 2]], [6, 8, sparse, [1, 2]], [7, 8, sparse, [2, 3]]]),
  ocean: adventure([[4, 4, told, [1, 1], { holes: 1 }], [5, 6, told, [1, 1], { holes: 2 }], [5, 6, mixed, [1, 2], { holes: 2 }], [5, 6, mixed, [1, 2], { holes: 3 }], [6, 6, mixed, [1, 1], { holes: 2 }], [6, 8, mixed, [1, 2], { holes: 3 }], [6, 8, sparse, [1, 2], { holes: 4 }], [7, 8, mixed, [1, 2], { holes: 3 }], [7, 8, sparse, [1, 2], { holes: 5 }], [8, 9, sparse, [2, 3], { holes: 7 }]]),
  arctic: adventure([[5, 6, told, [1, 1], { fences: 4 }], [5, 6, mixed, [1, 2], { fences: 4 }], [5, 6, sparse, [1, 2], { fences: 5 }], [6, 8, mixed, [1, 2], { fences: 5 }], [6, 8, sparse, [1, 2], { fences: 6 }], [6, 8, sparse, [1, 2], { fences: 4, holes: 2 }], [7, 8, mixed, [1, 2], { fences: 6 }], [7, 8, sparse, [1, 2], { fences: 7 }], [7, 8, sparse, [2, 3], { fences: 6, holes: 2 }], [8, 9, sparse, [2, 3], { fences: 6, holes: 4 }]]),
  industrial: adventure([[5, 6, counts, [1, 2]], [5, 6, counts, [1, 2]], [6, 6, counts, [1, 2]], [6, 8, counts, [1, 2]], [6, 8, counts, [1, 2], { fences: 5 }], [6, 8, counts, [1, 2], { holes: 3 }], [7, 8, counts, [1, 2]], [7, 8, counts, [1, 3], { fences: 5 }], [7, 9, counts, [1, 3], { holes: 3 }], [8, 9, counts, [2, 3], { holes: 5, fences: 4 }]]),
  volcano: adventure([[6, 8, mixed, [1, 2], { holes: 4 }], [6, 8, counts, [1, 2], { holes: 4 }], [6, 8, riddles, [1, 3], { holes: 2 }], [7, 8, sparse, [1, 2], { holes: 4 }], [7, 8, counts, [1, 3], { holes: 5 }], [7, 8, riddles, [1, 3], { holes: 4 }], [7, 9, riddles, [1, 3], { holes: 3, fences: 4 }], [8, 9, mixed, [1, 2], { holes: 5 }], [8, 9, counts, [1, 3], { holes: 6 }], [9, 10, counts, [2, 3], { holes: 9 }]]),
  moon: adventure([[7, 8, riddles, [1, 3], { fences: 5 }], [7, 8, sparse, [2, 3], { holes: 4, fences: 4 }], [7, 9, riddles, [1, 3], { holes: 5 }], [8, 9, sparse, [1, 3], { fences: 6 }], [8, 9, counts, [1, 3], { holes: 5, fences: 4 }], [8, 9, riddles, [1, 3], { holes: 4, fences: 5 }], [9, 10, sparse, [1, 3], { holes: 6 }], [9, 10, counts, [1, 3], { fences: 7 }], [9, 10, riddles, [1, 3], { holes: 6, fences: 5 }], [9, 10, riddles, [2, 3], { holes: 7, fences: 6 }]]),
  candy: adventure([[5, 6, mixed, [1, 2], { bows: 3 }], [5, 6, sparse, [1, 2], { bows: 4 }], [6, 8, sparse, [1, 2], { bows: 4 }], [6, 8, counts, [1, 2], { bows: 5 }], [7, 8, sparse, [1, 2], { bows: 6 }], [7, 8, riddles, [1, 3], { bows: 5 }], [7, 9, riddles, [1, 3], { bows: 5, holes: 3 }], [8, 9, sparse, [2, 3], { bows: 7 }], [8, 9, riddles, [1, 3], { bows: 7 }], [9, 10, riddles, [2, 3], { bows: 8 }]]),
  spooky: adventure([[7, 8, riddles, [1, 3], { bows: 3, fences: 4 }], [7, 9, riddles, [2, 3], { bows: 4, holes: 4 }], [8, 9, counts, [1, 3], { bows: 4, fences: 5 }], [8, 9, riddles, [1, 3], { bows: 4, holes: 5 }], [8, 10, riddles, [2, 3], { bows: 5, fences: 5 }], [9, 10, sparse, [2, 3], { bows: 5, holes: 6 }], [9, 10, counts, [1, 3], { bows: 5, fences: 6 }], [9, 10, riddles, [1, 3], { bows: 6, holes: 6 }], [9, 10, riddles, [2, 3], { bows: 5, fences: 5, holes: 5 }], [9, 10, riddles, [2, 3], { bows: 7, fences: 6, holes: 6 }]]),
};

export const shapeOf = (w, h) => (w === h ? 'square' : w > h ? 'wide' : 'tall');

/* Whether a w×h patch of this clue's shape and number is allowed. A single
   cell is never a patch: it would be a free move. */
export function fitsClue(clue, w, h) {
  if (w * h === 1) return false;
  if (clue.number && clue.number !== w * h) return false;
  return clue.shape === 'any' || clue.shape === shapeOf(w, h);
}

/* A random cutting of the grid into rectangles: the first free cell (in
   reading order) gets a patch whose size is drawn from what fits there.
   A single cell only appears when forced, and such a cutting is dropped. */
function tiling(n, maxArea, rng, holes = []) {
  const grid = new Int16Array(n * n).fill(-1);
  for (const cell of holes) grid[cell] = -2;
  const rects = [];
  const free = (x, y) => x < n && y < n && grid[y * n + x] === -1;
  const weight = (w, h) => {
    const area = w * h;
    let weight = area === 1 ? 0.02 : area <= 2 ? 1 : area <= 4 ? 1.3 : area <= 6 ? 1 : area <= 8 ? 0.55 : 0.3;
    if (Math.max(w, h) >= 5) weight *= 0.5; // long strips look odd and solve the same
    return weight;
  };
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (grid[y * n + x] !== -1) continue;
      const options = [];
      for (let w = 1; x + w - 1 < n && free(x + w - 1, y); w++) {
        for (let h = 1; w * h <= maxArea; h++) {
          let open = true;
          for (let i = 0; i < w && open; i++) open = free(x + i, y + h - 1);
          if (!open) break;
          options.push({ w, h, weight: weight(w, h) });
        }
      }
      let pick = options[0];
      let roll = rng.next() * options.reduce((sum, o) => sum + o.weight, 0);
      for (const option of options) { roll -= option.weight; if (roll <= 0) { pick = option; break; } }
      const id = rects.length;
      rects.push({ x, y, w: pick.w, h: pick.h });
      for (let j = 0; j < pick.h; j++) for (let i = 0; i < pick.w; i++) grid[(y + j) * n + x + i] = id;
    }
  }
  return rects;
}

/* Whether a fence runs through the inside of a rectangle. */
const fenced = (n, fences, rect) => fences.some(([a, b]) => holds(n, rect, a) && holds(n, rect, b));
/* Whether a rectangle holds only one end of a bow. */
const torn = (n, bows, rect) => bows.some(([a, b]) => holds(n, rect, a) !== holds(n, rect, b));
const holds = (n, rect, cell) => {
  const x = cell % n, y = Math.floor(cell / n);
  return x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
};

/* Every patch a clue could be, given the board alone. */
function candidatesFor({ size: n, clues, holes = [], fences = [], bows = [] }, k) {
  const clue = clues[k];
  const cx = clue.cell % n, cy = Math.floor(clue.cell / n);
  const clueAt = new Int8Array(n * n);
  clues.forEach((c, i) => { clueAt[c.cell] = i === k ? 0 : 1; });
  for (const cell of holes) clueAt[cell] = 1;
  const list = [];
  for (let w = 1; w <= n; w++) {
    for (let h = 1; h <= n; h++) {
      if (!fitsClue(clue, w, h)) continue;
      for (let x = Math.max(0, cx - w + 1); x <= cx && x + w <= n; x++) {
        for (let y = Math.max(0, cy - h + 1); y <= cy && y + h <= n; y++) {
          let clean = true;
          const cells = [];
          for (let j = 0; j < h && clean; j++) for (let i = 0; i < w; i++) {
            const cell = (y + j) * n + x + i;
            if (clueAt[cell]) { clean = false; break; }
            cells.push(cell);
          }
          if (clean && !fenced(n, fences, { x, y, w, h }) && !torn(n, bows, { x, y, w, h })) list.push({ clue: k, x, y, w, h, cells });
        }
      }
    }
  }
  return list;
}

export function allCandidates(puzzle) {
  return puzzle.clues.map((_, k) => candidatesFor(puzzle, k));
}

/* Every way to finish the board from `placed` (patches already down, each
   `{ clue, x, y, w, h }`), up to `limit` of them. */
export function solve(puzzle, { limit = 2, placed = [], candidates = allCandidates(puzzle), budget = 2e5 } = {}) {
  const n = puzzle.size;
  const cover = new Int16Array(n * n).fill(-1);
  for (const cell of puzzle.holes || []) cover[cell] = -2;
  const used = new Uint8Array(puzzle.clues.length);
  const chosen = new Array(puzzle.clues.length).fill(null);
  for (const patch of placed) {
    used[patch.clue] = 1;
    chosen[patch.clue] = patch;
    for (let j = 0; j < patch.h; j++) for (let i = 0; i < patch.w; i++) cover[(patch.y + j) * n + patch.x + i] = patch.clue;
  }
  // Index once in the same order as the clue lists. The search repeatedly
  // asks which patches cover one cell; scanning every patch at every node
  // spends most of its time checking rectangles elsewhere on the board.
  const byCell = Array.from({ length: n * n }, () => []);
  for (const list of candidates) for (const candidate of list) {
    for (const cell of candidate.cells) byCell[cell].push(candidate);
  }
  const solutions = [];
  let nodes = 0;
  let exhausted = false;
  const open = (candidate) => {
    for (const cell of candidate.cells) if (cover[cell] !== -1) return false;
    return true;
  };
  const step = () => {
    if (exhausted || solutions.length >= limit) return;
    if (++nodes > budget) { exhausted = true; return; }
    // The free cell with the fewest patches that could still cover it.
    let bestCell = -1, bestList = null;
    for (let cell = 0; cell < n * n; cell++) {
      if (cover[cell] !== -1) continue;
      const list = [];
      for (const candidate of byCell[cell]) {
        if (!used[candidate.clue] && open(candidate)) list.push(candidate);
      }
      if (bestList === null || list.length < bestList.length) { bestCell = cell; bestList = list; }
      if (list.length === 0) break;
    }
    if (bestCell === -1) { solutions.push(chosen.map((patch) => ({ clue: patch.clue, x: patch.x, y: patch.y, w: patch.w, h: patch.h }))); return; }
    for (const candidate of bestList) {
      used[candidate.clue] = 1;
      chosen[candidate.clue] = candidate;
      for (const cell of candidate.cells) cover[cell] = candidate.clue;
      step();
      for (const cell of candidate.cells) cover[cell] = -1;
      chosen[candidate.clue] = null;
      used[candidate.clue] = 0;
      if (exhausted || solutions.length >= limit) return;
    }
  };
  step();
  return { solutions, exhausted };
}

/* Solve by deduction alone and report the strongest step it took: 1 when
   a clue had a single patch left, 2 when a cell had a single patch that
   could cover it, 3 when neither moved it on. */
export function grade(puzzle, candidates = allCandidates(puzzle)) {
  const n = puzzle.size;
  const cover = new Int16Array(n * n).fill(-1);
  for (const cell of puzzle.holes || []) cover[cell] = -2;
  const used = new Uint8Array(puzzle.clues.length);
  let placedCount = 0;
  let level = 1;
  const open = (candidate) => candidate.cells.every((cell) => cover[cell] === -1);
  const place = (candidate) => {
    used[candidate.clue] = 1;
    for (const cell of candidate.cells) cover[cell] = candidate.clue;
    placedCount++;
  };
  while (placedCount < puzzle.clues.length) {
    const live = candidates.map((list, k) => (used[k] ? [] : list.filter(open)));
    const forced = live.find((list, k) => !used[k] && list.length === 1);
    if (forced) { place(forced[0]); continue; }
    let single = null;
    for (let cell = 0; cell < n * n && !single; cell++) {
      if (cover[cell] !== -1) continue;
      let only = null, count = 0;
      for (const list of live) for (const candidate of list) if (candidate.cells.includes(cell)) { only = candidate; if (++count > 1) break; }
      if (count === 1) single = only;
    }
    if (single) { level = Math.max(level, 2); place(single); continue; }
    return 3;
  }
  return level;
}

function clueFor(rect, kind, rng) {
  const cells = [];
  for (let j = 0; j < rect.h; j++) for (let i = 0; i < rect.w; i++) cells.push((rect.y + j) * rect.n + rect.x + i);
  return {
    cell: rng.pick(cells),
    number: kind === 'full' || kind === 'count' ? rect.w * rect.h : null,
    shape: kind === 'count' || kind === 'blank' ? 'any' : shapeOf(rect.w, rect.h),
  };
}

function pickKind(kinds, rng) {
  let roll = rng.next();
  for (const [kind, p] of Object.entries(kinds)) { roll -= p; if (roll <= 0) return kind; }
  return 'full';
}

/* Make the clue that differs between the two cuttings say more. */
function strengthen(puzzle, other, rng) {
  const n = puzzle.size;
  const differing = puzzle.solution
    .map((rect, k) => ({ k, rect, alt: other.find((p) => p.clue === k) }))
    .filter(({ rect, alt }) => alt.x !== rect.x || alt.y !== rect.y || alt.w !== rect.w || alt.h !== rect.h);
  rng.shuffle(differing);
  for (const { k, rect, alt } of differing) {
    const clue = puzzle.clues[k];
    if (!clue.number) { clue.number = rect.w * rect.h; return true; }
    if (clue.shape === 'any' && shapeOf(alt.w, alt.h) !== shapeOf(rect.w, rect.h)) { clue.shape = shapeOf(rect.w, rect.h); return true; }
    // Same size and shape, another place: move the clue off the other patch.
    const inside = (p, cell) => { const x = cell % n, y = Math.floor(cell / n); return x >= p.x && x < p.x + p.w && y >= p.y && y < p.y + p.h; };
    const moves = [];
    for (let j = 0; j < rect.h; j++) for (let i = 0; i < rect.w; i++) {
      const cell = (rect.y + j) * n + rect.x + i;
      if (!inside(alt, cell)) moves.push(cell);
    }
    if (moves.length) { clue.cell = rng.pick(moves); return true; }
  }
  return false;
}

function attempt(difficulty, seed, spec, rng) {
  const n = spec.size;
  const cells = (count) => rng.shuffle(Array.from({ length: n * n }, (_, cell) => cell)).slice(0, count);
  const twists = {};
  if (spec.holes) twists.holes = cells(spec.holes);
  const rects = tiling(n, spec.maxArea, rng, twists.holes);
  if (rects.filter((r) => r.w * r.h === 1).length > spec.singles) return null;
  if (spec.fences || spec.bows) {
    // Fences stand where two patches of the solution meet, bows inside one.
    const owner = (cell) => rects.findIndex((rect) => holds(n, rect, cell));
    const seams = [], insides = [];
    for (let cell = 0; cell < n * n; cell++) for (const other of [cell % n < n - 1 ? cell + 1 : -1, cell + n < n * n ? cell + n : -1]) {
      if (other >= 0 && owner(cell) >= 0 && owner(other) >= 0) (owner(cell) === owner(other) ? insides : seams).push([cell, other]);
    }
    if (spec.fences) twists.fences = rng.shuffle(seams).slice(0, spec.fences);
    if (spec.bows) twists.bows = rng.shuffle(insides).slice(0, spec.bows);
  }
  const clues = rects.map((rect) => clueFor({ ...rect, n }, pickKind(spec.kinds, rng), rng));
  const puzzle = {
    difficulty, seed, size: n, clues, ...twists,
    solution: rects.map((rect, k) => ({ clue: k, x: rect.x, y: rect.y, w: rect.w, h: rect.h })),
  };
  if (!settle(puzzle, rng)) return null;
  const level = grade(puzzle);
  if (level < spec.level[0] || level > spec.level[1]) return null;
  // Bows that change nothing would only be decoration.
  if (puzzle.bows && solve({ ...puzzle, bows: [] }).solutions.length === 1) return null;
  puzzle.level = level;
  return puzzle;
}

/* Let the clues of `puzzle` say more until only its own cutting fits; false
   when they cannot. */
function settle(puzzle, rng) {
  for (let round = 0; round < 40; round++) {
    const { solutions, exhausted } = solve(puzzle, { limit: 2 });
    if (exhausted) return false;
    if (solutions.length === 1) return true;
    const other = solutions.find((s) => s.some((p) => { const r = puzzle.solution[p.clue]; return p.x !== r.x || p.y !== r.y || p.w !== r.w || p.h !== r.h; }));
    if (!strengthen(puzzle, other, rng)) return false;
  }
  return false;
}

/* A puzzle of the difficulty for the seed. The same two always give the
   same board. */
export function generate(difficulty, seed) {
  if (difficulty === 'mix') return surprise(seed);
  const spec = DIFFICULTIES[difficulty] || DIFFICULTIES.medium;
  const rng = createRng(`patcher:${difficulty}:${seed}`);
  for (let tries = 0; tries < 400; tries++) {
    const puzzle = attempt(difficulty, seed, spec, rng);
    if (puzzle) return puzzle;
  }
  throw new Error(`Patcher: no puzzle for ${difficulty}/${seed}`);
}

/* Board `index` (0 to 9) of an adventure world: always the same one. */
export function generateLevel(world, index) {
  return fit(world, String(index + 1), LEVELS[world][index], createRng(`patcher:adventure:${world}:${index}`));
}

/* A new board after one of the adventure's, with the rules of its world. */
function surprise(seed) {
  const mix = mixOf(seed);
  return { ...fit('mix', seed, LEVELS[mix.world][mix.index], createRng(`patcher:mix:${seed}`)), world: mix.world, mix };
}

function fit(difficulty, seed, spec, rng) {
  for (let tries = 0; tries < 4000; tries++) {
    const puzzle = attempt(difficulty, seed, spec, rng);
    if (puzzle) return puzzle;
  }
  throw new Error(`Patcher: no board for ${difficulty} ${seed}`);
}

/* ---------- boards of the player's own ---------- */

const OWN_SIZE = 6;
/* The fewest patches that make a puzzle. */
export const OWN_LEAST = 3;

/* The board patches are drawn on: every one brings its own clue. */
export const blankOwn = (world, rects) => ({
  difficulty: 'own', seed: '', world, size: OWN_SIZE,
  clues: rects.map(({ x, y, w, h }) => ({ cell: (y + ((h - 1) >> 1)) * OWN_SIZE + x + ((w - 1) >> 1), number: w * h, shape: shapeOf(w, h) })),
  solution: rects.map(({ x, y, w, h }, k) => ({ clue: k, x, y, w, h })),
});

/* Patches as a code short enough for a link: the world, then the first cell
   and the size of each. */
export const encodeOwn = (world, rects) => WORLDS.indexOf(world).toString(36)
  + rects.map(({ x, y, w, h }) => (y * OWN_SIZE + x).toString(36) + ((h - 1) * OWN_SIZE + w - 1).toString(36)).join('');

/* { world, rects } of a code, or null when it is not one. */
export function decodeOwn(code) {
  const world = WORLDS[parseInt(code[0], 36)], rects = [];
  if (!world || !/^.([0-9a-z]{2})*$/.test(code)) return null;
  for (const [, at, size] of code.slice(1).matchAll(/(.)(.)/g)) {
    const cell = parseInt(at, 36), sides = parseInt(size, 36);
    const rect = { x: cell % OWN_SIZE, y: Math.floor(cell / OWN_SIZE), w: sides % OWN_SIZE + 1, h: Math.floor(sides / OWN_SIZE) + 1 };
    if (!sides || rect.x + rect.w > OWN_SIZE || rect.y + rect.h > OWN_SIZE || rects.some((other) => overlaps(other, rect))) return null;
    rects.push(rect);
  }
  return { world, rects };
}

/* The puzzle that patches make: what they leave bare becomes obstacles, and
   the clues say no more than it takes to leave one way to cut the board. */
export function puzzleFromOwn(code) {
  const { world, rects } = decodeOwn(code), blank = blankOwn(world, rects);
  const holes = Array.from({ length: OWN_SIZE ** 2 }, (_, cell) => cell).filter((cell) => !rects.some((rect) => holds(OWN_SIZE, rect, cell)));
  for (let tries = 0; tries < 8; tries++) {
    const rng = createRng(`patcher:own:${code}:${tries}`);
    const clues = rects.map((rect) => clueFor({ ...rect, n: OWN_SIZE }, pickKind({ full: 0.5, shape: 0.5 }, rng), rng));
    const puzzle = { ...blank, seed: code, holes, clues };
    if (settle(puzzle, rng)) return puzzle;
  }
  // Clues that cannot leave one way only still make a puzzle, with several.
  return { ...blank, seed: code, holes };
}

/* ---------- play ---------- */

/* How many cells the patches have to cover. */
export const cellCount = (puzzle) => puzzle.size * puzzle.size - (puzzle.holes?.length || 0);

/* The clues inside a rectangle. */
export function cluesInside(puzzle, rect) {
  const n = puzzle.size;
  const list = [];
  puzzle.clues.forEach((clue, k) => {
    const x = clue.cell % n, y = Math.floor(clue.cell / n);
    if (x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h) list.push(k);
  });
  return list;
}

export const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/* Why a drawn rectangle cannot go down, or null when it can. `patches`
   are the ones already on the board. */
export function rejectReason(puzzle, patches, rect) {
  const inside = cluesInside(puzzle, rect);
  if (inside.length === 0) return 'no-clue';
  if (inside.length > 1) return 'two-clues';
  for (const patch of patches) if (overlaps(patch, rect)) return 'overlap';
  if (puzzle.holes?.some((cell) => holds(puzzle.size, rect, cell))) return 'hole';
  if (puzzle.fences && fenced(puzzle.size, puzzle.fences, rect)) return 'fence';
  if (rect.w * rect.h === 1) return 'single';
  if (puzzle.bows && torn(puzzle.size, puzzle.bows, rect)) return 'bow';
  const clue = puzzle.clues[inside[0]];
  if (clue.number && clue.number !== rect.w * rect.h) return 'number';
  if (!fitsClue(clue, rect.w, rect.h)) return 'shape';
  return null;
}

export function isSolved(puzzle, patches) {
  let covered = 0;
  for (const patch of patches) covered += patch.w * patch.h;
  return covered === cellCount(puzzle);
}

/* Guidance for a hint: identify a patch to reconsider, or show the patch
   of a clue that can be worked out now. The caller only highlights it. */
export function hint(puzzle, patches) {
  const same = (a, b) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
  const wrong = patches.find((patch) => !same(patch, puzzle.solution[patch.clue]));
  if (wrong) return { type: 'lift', patch: wrong };
  if (patches.length === puzzle.clues.length) return { type: 'done' };
  const placed = new Set(patches.map((p) => p.clue));
  const candidates = allCandidates(puzzle);
  const n = puzzle.size;
  const cover = new Int16Array(n * n).fill(-1);
  for (const patch of patches) for (let j = 0; j < patch.h; j++) for (let i = 0; i < patch.w; i++) cover[(patch.y + j) * n + patch.x + i] = patch.clue;
  const live = candidates.map((list, k) => (placed.has(k) ? [] : list.filter((c) => c.cells.every((cell) => cover[cell] === -1))));
  const forced = live.findIndex((list) => list.length === 1);
  const k = forced >= 0 ? forced : puzzle.clues.findIndex((_, i) => !placed.has(i));
  return { type: 'show', patch: puzzle.solution[k] };
}
