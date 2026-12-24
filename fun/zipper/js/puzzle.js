/* Zipper — the puzzle, with no screen attached.

   A board is a square grid. A path starts on cell 1, ends on the highest
   number, passes the numbers in order, visits every cell exactly once and
   moves only between side-by-side cells that no wall separates.

   A puzzle is made the way the daily ones are: first a random path that
   covers the grid (a serpentine shaken by many "backbite" moves), then the
   numbers and walls are drawn from that path, and the solver is asked
   whether any other path fits. While one does, a number or a wall is added
   where the two paths part, until only the intended path is left.

   Adventure boards add twists: `holes` the line goes round, a `portal` of
   two cells that lead into each other, `arrows`, cells the line may only
   leave one way, `locks`, pairs of a key and a cell that opens once the key
   is taken, and `hidden` cells, whose number is a secret: the board can be
   solved knowing only which numbers are missing. */
import { createRng } from '../../shared/rng.js';
import { WORLDS, mixOf } from '../../shared/journey.js';

export const DIFFICULTIES = {
  easy: { size: 5, numbers: [4, 5], maxNumbers: 7, decorWalls: [0, 0], maxWalls: 0, fixWithWalls: 0 },
  medium: { size: 6, numbers: [5, 6], maxNumbers: 9, decorWalls: [1, 3], maxWalls: 7, fixWithWalls: 0.6 },
  hard: { size: 7, numbers: [5, 7], maxNumbers: 10, decorWalls: [3, 6], maxWalls: 12, fixWithWalls: 0.8 },
};

/* The nine boards of each adventure world and its golden one. A world brings one idea in and
   the later ones mix them; a row grows from a warm-up to a finale. */
const adventure = (rows) => rows.map(([size, numbers, extra = {}]) => ({
  size, numbers: [numbers, numbers], maxNumbers: numbers + 4, decorWalls: [0, 0], maxWalls: 0, fixWithWalls: 0, ...extra,
}));
const walls = (count) => ({ decorWalls: [count, count], maxWalls: count + 6, fixWithWalls: 0.7 });
const holes = (count) => ({ holes: count });
const arrows = (count) => ({ arrows: count, maxArrows: count + 4 });
const portal = { portal: true };
const locks = (count) => ({ locks: count });
const hidden = (count) => ({ hidden: count });
export const LEVELS = {
  jungle: adventure([[4, 4], [4, 3], [5, 6], [5, 5], [5, 5, holes(2)], [5, 4, holes(3)], [5, 4], [6, 7, holes(2)], [6, 6, holes(4)], [7, 6, holes(6)]]),
  ocean: adventure([[4, 4, portal], [5, 6, portal], [5, 5, portal], [5, 5, holes(3)], [5, 4, { ...portal, ...holes(2) }], [6, 7, portal], [6, 6, portal], [6, 6, { ...portal, ...holes(3) }], [6, 5, { ...portal, ...holes(4) }], [7, 6, { ...portal, ...holes(6) }]]),
  arctic: adventure([[5, 5, arrows(2)], [5, 4, arrows(3)], [5, 4, { ...arrows(3), ...holes(2) }], [6, 6, arrows(3)], [6, 5, walls(3)], [6, 5, { ...arrows(3), ...walls(2) }], [6, 5, { ...arrows(4), ...holes(3) }], [6, 4, arrows(5)], [7, 7, { ...arrows(4), ...walls(3) }], [8, 8, { ...arrows(6), ...walls(4), ...holes(3) }]]),
  industrial: adventure([[5, 4, walls(3)], [6, 6, walls(4)], [6, 5, { ...walls(3), ...portal }], [6, 5, { ...walls(4), ...arrows(2) }], [6, 5, { ...walls(4), ...holes(3) }], [6, 4, { ...walls(5), ...portal }], [7, 7, walls(5)], [7, 6, { ...walls(5), ...arrows(3) }], [7, 6, { ...walls(6), ...portal }], [8, 7, { ...walls(8), ...portal, ...holes(3) }]]),
  volcano: adventure([[6, 6, { ...holes(5) }], [6, 5, { ...holes(4), ...walls(3) }], [6, 5, { ...holes(4), ...portal }], [6, 5, { ...holes(4), ...arrows(3) }], [7, 7, holes(5)], [7, 7, { ...holes(5), ...portal }], [7, 6, { ...holes(4), ...walls(5) }], [7, 6, { ...holes(5), ...arrows(4) }], [7, 6, { ...holes(6), ...portal, ...walls(3) }], [8, 8, { ...holes(9), ...walls(4), ...portal }]]),
  moon: adventure([[6, 5, { ...portal, ...arrows(3) }], [7, 7, { ...portal, ...walls(3) }], [7, 7, { ...holes(6), ...arrows(4) }], [7, 6, { ...portal, ...holes(5) }], [7, 6, { ...walls(6), ...arrows(4) }], [7, 6, { ...portal, ...holes(4), ...arrows(3) }], [8, 9, { ...walls(6), ...holes(4) }], [8, 9, { ...portal, ...arrows(5) }], [8, 8, { ...portal, ...holes(5), ...walls(4), ...arrows(4) }], [8, 7, { ...portal, ...holes(6), ...arrows(5), ...walls(5) }]]),
  candy: adventure([[5, 5, locks(1)], [5, 4, locks(1)], [6, 6, { ...locks(1), ...holes(3) }], [6, 5, locks(2)], [6, 5, { ...locks(2), ...walls(3) }], [6, 5, { ...locks(2), ...arrows(3) }], [7, 7, { ...locks(2), ...portal }], [7, 7, { ...locks(2), ...holes(5) }], [7, 6, { ...locks(3), ...walls(4), ...arrows(2) }], [8, 8, { ...locks(4), ...arrows(3), ...walls(4) }]]),
  spooky: adventure([[5, 5, hidden(1)], [6, 6, hidden(2)], [6, 6, { ...hidden(2), ...holes(3) }], [7, 7, { ...hidden(2), ...portal }], [7, 7, { ...hidden(3), ...walls(4) }], [7, 7, { ...hidden(2), ...locks(2) }], [8, 9, { ...hidden(3), ...holes(5) }], [8, 9, { ...hidden(3), ...arrows(4), ...walls(2) }], [8, 9, { ...hidden(3), ...locks(2), ...holes(4), ...walls(3) }], [8, 8, { ...hidden(4), ...locks(3), ...holes(5), ...walls(4) }]]),
};

export const edgeKey = (a, b) => (a < b ? a * 1024 + b : b * 1024 + a);

/* The four grid neighbours of a cell, walls ignored. */
function gridNeighbours(n, cell) {
  const c = cell % n;
  const list = [];
  if (cell >= n) list.push(cell - n);
  if (cell + n < n * n) list.push(cell + n);
  if (c > 0) list.push(cell - 1);
  if (c < n - 1) list.push(cell + 1);
  return list;
}

/* Neighbours with the walls and holes taken out and the portal joined up,
   for every cell. */
export function neighbourTable(n, walls, holes = [], portal = null) {
  const blocked = new Set(walls.map(([a, b]) => edgeKey(a, b))), gone = new Set(holes);
  return Array.from({ length: n * n }, (_, cell) => {
    if (gone.has(cell)) return [];
    const list = gridNeighbours(n, cell).filter((other) => !gone.has(other) && !blocked.has(edgeKey(cell, other)));
    if (portal?.includes(cell)) list.push(otherEnd(portal, cell));
    return list;
  });
}
const otherEnd = (portal, cell) => (portal[0] === cell ? portal[1] : portal[0]);

/* How many cells the line has to cover. */
export const cellCount = (puzzle) => puzzle.size * puzzle.size - (puzzle.holes?.length || 0);

/* Whether the line, at `head` after `previous`, may go to `cell` by the rules
   of portals and arrows: a portal always leads to its other end, and an
   arrow is only left the way it points. */
function twistAllows({ portal, arrows }, previous, head, cell) {
  if (portal && (portal[0] === head || portal[1] === head)) {
    const other = otherEnd(portal, head);
    if ((previous === other) === (cell === other)) return false;
  }
  return arrows?.[head] === undefined || arrows[head] === cell;
}

/* Whether a line that has been to the cells `been` says yes to may go
   to `cell`: a locked cell wants its key first. */
const unlocked = (locks, cell, been) => !locks?.some(([key, door]) => door === cell && !been(key));

/* A random path through every cell. Starts from a serpentine and applies
   backbite moves: take one end of the path, step to a grid neighbour that
   is already on the path, and reverse everything beyond it. Repeated a few
   hundred times this walks the space of covering paths well. */
function coveringPath(n, rng) {
  const path = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) path.push(r * n + (r % 2 ? n - 1 - c : c));
  const at = new Int32Array(n * n);
  const steps = n * n * 14;
  for (let s = 0; s < steps; s++) {
    if (rng.chance(0.5)) path.reverse();
    for (let i = 0; i < path.length; i++) at[path[i]] = i;
    const last = path.length - 1;
    const head = path[last];
    const options = gridNeighbours(n, head).filter((cell) => cell !== path[last - 1]);
    if (!options.length) continue;
    const pivot = at[rng.pick(options)];
    for (let i = pivot + 1, j = last; i < j; i++, j--) [path[i], path[j]] = [path[j], path[i]];
  }
  return path;
}

/* Every path that fits the board, up to `limit` of them. `exhausted` means
   the search ran out of budget first, so nothing is known. */
export function solve(puzzle, limit = 2, budget = 1.5e6) {
  const { size: n, numbers, waypoints } = puzzle;
  const N = cellCount(puzzle);
  const neighbours = puzzle.neighbours || neighbourTable(n, puzzle.walls, puzzle.holes, puzzle.portal);
  const twisted = Boolean(puzzle.portal || puzzle.arrows);
  // A hidden cell may hold any of the numbers that are not on show.
  const secret = new Set(puzzle.hidden), missing = new Set(puzzle.hidden?.map((cell) => numbers[cell]));
  const been = (cell) => visited[cell];
  // The neighbours in one flat list, those of a cell from `from[cell]` on: this is where all the time goes.
  const links = Uint8Array.from(neighbours.flat()), from = new Uint16Array(n * n + 1);
  neighbours.forEach((list, cell) => { from[cell + 1] = from[cell] + list.length; });
  const start = waypoints[0], endCell = waypoints[waypoints.length - 1], gone = new Set(puzzle.holes);
  const visited = new Uint8Array(n * n);
  const path = new Int32Array(N);
  const stack = new Int32Array(n * n);
  const mark = new Int32Array(n * n);
  let stamp = 0;
  let nodes = 0;
  const solutions = [];
  let exhausted = false;

  /* Whether the line, now at `head`, can still get in and out of a free cell. */
  const open = (cell, head, remaining) => {
    let degree = 0, others = 0;
    for (let k = from[cell]; k < from[cell + 1]; k++) {
      if (links[k] === head) degree++;
      else if (!visited[links[k]]) { degree++; others++; }
    }
    // The finishing cell may be a dead end. Reachable only through the head, it must be entered next, and last.
    return degree > 1 || (degree === 1 && cell === endCell && (remaining === 1 || others === 1));
  };
  /* The cells still free must all be reachable from the head, and none of
     them may be a dead end except the finishing cell. Once that holds, only
     the cells beside the head's last place can become one. */
  const feasible = (head, last, remaining) => {
    if (!open(endCell, head, remaining)) return false;
    if (last === start) {
      for (let cell = 0; cell < n * n; cell++) if (!visited[cell] && !gone.has(cell) && !open(cell, head, remaining)) return false;
    } else for (let k = from[last]; k < from[last + 1]; k++) if (!visited[links[k]] && !open(links[k], head, remaining)) return false;
    stamp++;
    let top = 0;
    let reached = 0;
    stack[top++] = head;
    mark[head] = stamp;
    while (top) {
      const cell = stack[--top];
      for (let i = from[cell]; i < from[cell + 1]; i++) {
        const next = links[i];
        if (visited[next] || mark[next] === stamp) continue;
        mark[next] = stamp;
        if (++reached === remaining) return true;
        stack[top++] = next;
      }
    }
    return false;
  };

  const step = (head, depth, nextNumber) => {
    if (exhausted || solutions.length >= limit) return;
    if (++nodes > budget) { exhausted = true; return; }
    if (depth === N) {
      if (head === endCell) solutions.push(Array.from(path));
      return;
    }
    const list = neighbours[head];
    for (let i = 0; i < list.length; i++) {
      const cell = list[i];
      if (visited[cell]) continue;
      if (twisted && !twistAllows(puzzle, path[depth - 2], head, cell)) continue;
      const number = numbers[cell];
      if (number && (secret.has(cell) ? !missing.has(nextNumber) : number !== nextNumber)) continue;
      if (!unlocked(puzzle.locks, cell, been)) continue;
      if (cell === endCell && depth + 1 !== N) continue;
      visited[cell] = 1;
      path[depth] = cell;
      if (depth + 1 === N || feasible(cell, head, N - depth - 1)) step(cell, depth + 1, number ? nextNumber + 1 : nextNumber);
      visited[cell] = 0;
      if (exhausted || solutions.length >= limit) return;
    }
  };

  visited[start] = 1;
  path[0] = start;
  step(start, 1, 2);
  return { solutions, exhausted };
}

/* Positions along the path for `count` numbers: the two ends, and the rest
   spread evenly with some give, never two next to each other. */
function spreadNumbers(length, count, rng) {
  const gap = (length - 1) / (count - 1);
  const positions = [0];
  for (let k = 1; k < count - 1; k++) {
    const jitter = (rng.next() - 0.5) * gap * 0.6;
    const p = Math.round(k * gap + jitter);
    positions.push(Math.max(positions[k - 1] + 2, Math.min(length - 2 - 2 * (count - 2 - k), p)));
  }
  positions.push(length - 1);
  return positions;
}

function build(difficulty, seed, n, path, positions, walls, twists = {}) {
  const numbers = new Array(n * n).fill(0);
  const waypoints = positions.map((p) => path[p]);
  waypoints.forEach((cell, i) => { numbers[cell] = i + 1; });
  return {
    difficulty, seed, size: n, numbers, waypoints,
    walls: walls.map(([a, b]) => [a, b]),
    neighbours: neighbourTable(n, walls, twists.holes, twists.portal),
    solution: path.slice(),
    ...twists, ...(twists.arrows && { arrows: { ...twists.arrows } }),
  };
}

/* Another path that fits: a number added so that it breaks the other path's
   order, or a wall across an edge only the other path uses. Returns the new
   puzzle, or null when the limits of the difficulty are reached. */
function disambiguate(puzzle, other, spec, rng, positions, walls, path, twists) {
  const n = puzzle.size;
  const N = path.length;
  const at = new Int32Array(n * n);
  other.forEach((cell, i) => { at[cell] = i; });
  // Two secrets that could change places: tell one of them.
  if (twists.hidden) {
    const met = other.filter((cell) => puzzle.numbers[cell]);
    if (met.some((cell, i) => cell !== puzzle.waypoints[i])) {
      const told = rng.pick(twists.hidden);
      twists.hidden = twists.hidden.filter((cell) => cell !== told);
      return twists.hidden.length ? build(puzzle.difficulty, puzzle.seed, n, path, positions, walls, twists) : null;
    }
  }
  let divergence = 0;
  while (divergence < N && other[divergence] === path[divergence]) divergence++;

  const wallFix = () => {
    if (walls.length >= spec.maxWalls) return false;
    const onPath = new Set();
    for (let i = 1; i < N; i++) onPath.add(edgeKey(path[i - 1], path[i]));
    const candidates = [];
    for (let i = 1; i < N; i++) {
      if (!onPath.has(edgeKey(other[i - 1], other[i]))) candidates.push({ edge: [other[i - 1], other[i]], distance: Math.abs(i - divergence) });
    }
    if (!candidates.length) return false;
    candidates.sort((a, b) => a.distance - b.distance);
    const chosen = candidates[Math.min(candidates.length - 1, rng.int(Math.min(3, candidates.length)))];
    walls.push(chosen.edge);
    return true;
  };

  const numberFix = () => {
    if (positions.length >= spec.maxNumbers) return false;
    const candidates = [];
    for (let k = 1; k < positions.length; k++) {
      const a = at[path[positions[k - 1]]];
      const b = at[path[positions[k]]];
      for (let p = positions[k - 1] + 2; p <= positions[k] - 2; p++) {
        const q = at[path[p]];
        // The other path must visit this cell outside its window between the two numbers.
        if (q > a && q < b) continue;
        if (occupied(twists, path[p])) continue;
        candidates.push({ p, distance: Math.abs(p - divergence) });
      }
    }
    if (!candidates.length) return false;
    candidates.sort((a, b) => a.distance - b.distance);
    const chosen = candidates[Math.min(candidates.length - 1, rng.int(Math.min(3, candidates.length)))];
    positions.push(chosen.p);
    positions.sort((a, b) => a - b);
    return true;
  };

  // An arrow where the other path leaves a cell another way.
  const arrowFix = () => {
    if (!twists.arrows || Object.keys(twists.arrows).length >= spec.maxArrows) return false;
    const candidates = [];
    for (let i = 1; i < N - 1; i++) if (plain(twists, positions, path, i) && other[at[path[i]] + 1] !== path[i + 1]) candidates.push(i);
    if (!candidates.length) return false;
    const chosen = rng.pick(candidates);
    twists.arrows[path[chosen]] = path[chosen + 1];
    return true;
  };

  const wallsFirst = rng.chance(spec.fixWithWalls);
  const done = arrowFix() || (wallsFirst ? (wallFix() || numberFix()) : (numberFix() || wallFix()));
  if (!done) return null;
  return build(puzzle.difficulty, puzzle.seed, n, path, positions, walls, twists);
}

/* Whether the cell at position `i` of the path has nothing on it yet. */
const plain = (twists, positions, path, i) =>
  !positions.includes(i) && !occupied(twists, path[i]);
const occupied = (twists, cell) =>
  Boolean(twists.portal?.includes(cell)) || twists.arrows?.[cell] !== undefined || Boolean(twists.locks?.some((pair) => pair.includes(cell)));

/* Work the twists of `spec` into a covering path. Holes are its two ends,
   cut off; a portal is a jump, made by turning round all that follows it.
   Returns null when this path has no good place for one. */
function twist(spec, path, rng) {
  const n = spec.size, twists = {};
  if (spec.holes) {
    const front = rng.int(spec.holes + 1);
    twists.holes = [...path.splice(0, front), ...path.splice(path.length - (spec.holes - front))];
  }
  if (spec.portal) {
    const end = path[path.length - 1], spots = [];
    for (let i = Math.floor(path.length * 0.25); i < path.length * 0.75; i++) {
      if (Math.abs(path[i] % n - end % n) + Math.abs(Math.floor(path[i] / n) - Math.floor(end / n)) >= 3) spots.push(i);
    }
    if (!spots.length) return null;
    const jump = rng.pick(spots);
    path.push(...path.splice(jump + 1).reverse());
    twists.portal = [path[jump], path[jump + 1]];
  }
  if (spec.arrows) twists.arrows = {};
  return twists;
}

function attempt(difficulty, seed, spec, rng) {
  const n = spec.size;
  const path = coveringPath(n, rng);
  const twists = twist(spec, path, rng);
  if (!twists) return null;
  const N = path.length;
  const positions = spreadNumbers(N, rng.range(spec.numbers[0], spec.numbers[1]), rng);
  if (twists.portal && positions.some((p) => twists.portal.includes(path[p]))) return null;
  if (spec.hidden) twists.hidden = rng.shuffle(positions.slice(1, -1)).slice(0, spec.hidden).map((p) => path[p]);
  if (spec.locks) {
    twists.locks = [];
    for (let k = 0; k < spec.locks; k++) {
      // The line passes the locked cell on its way to the key, so it matters.
      const pairs = [];
      for (let i = 3; i < N - 3; i++) for (let j = i + 2; j < N - 1; j++) {
        if (!plain(twists, positions, path, i) || !plain(twists, positions, path, j)) continue;
        if (gridNeighbours(n, path[j]).some((cell) => { const at = path.indexOf(cell); return at >= 0 && at < i; })) pairs.push([path[i], path[j]]);
      }
      if (!pairs.length) return null;
      twists.locks.push(rng.pick(pairs));
    }
  }
  if (twists.arrows) {
    const free = [];
    for (let i = 1; i < N - 1; i++) if (plain(twists, positions, path, i)) free.push(i);
    for (const i of rng.shuffle(free).slice(0, spec.arrows)) twists.arrows[path[i]] = path[i + 1];
  }
  const walls = [];
  const onPath = new Set();
  for (let i = 1; i < N; i++) onPath.add(edgeKey(path[i - 1], path[i]));
  const decor = rng.range(spec.decorWalls[0], spec.decorWalls[1]);
  if (decor) {
    const free = [];
    for (let cell = 0; cell < n * n; cell++) {
      if (twists.holes?.includes(cell)) continue;
      for (const other of gridNeighbours(n, cell)) if (other > cell && !twists.holes?.includes(other) && !onPath.has(edgeKey(cell, other))) free.push([cell, other]);
    }
    rng.shuffle(free);
    walls.push(...free.slice(0, decor));
  }
  return settle(build(difficulty, seed, n, path, positions, walls, twists), spec, rng, positions, walls, path, twists);
}

/* Add numbers and walls to `puzzle` until its own path is the only one, or null. */
function settle(puzzle, spec, rng, positions, walls, path, twists) {
  for (let round = 0; round < 24; round++) {
    const { solutions, exhausted } = solve(puzzle, 2, spec.budget);
    if (exhausted) return null;
    if (solutions.length === 1) return puzzle;
    const other = solutions.find((s) => s.some((cell, i) => cell !== path[i]));
    puzzle = disambiguate(puzzle, other, spec, rng, positions, walls, path, twists);
    if (!puzzle) return null;
  }
  return null;
}

/* A puzzle of the difficulty for the seed. The same two always give the
   same board. */
export function generate(difficulty, seed) {
  if (difficulty === 'mix') return surprise(seed);
  const spec = DIFFICULTIES[difficulty] || DIFFICULTIES.medium;
  const rng = createRng(`zipper:${difficulty}:${seed}`);
  for (let tries = 0; tries < 60; tries++) {
    const puzzle = attempt(difficulty, seed, spec, rng);
    if (puzzle) return puzzle;
  }
  throw new Error(`Zipper: no puzzle for ${difficulty}/${seed}`);
}

/* Where the dice stand after the failed tries of the slowest boards, which
   then need not be made again while the player waits. */
const START = { 'moon-4': 2375828595, 'candy-7': 1339901481, 'spooky-4': 2051498281, 'spooky-6': 2456971041 };
/* Board `index` (0 to 9) of an adventure world: always the same one. */
export function generateLevel(world, index) {
  return fit(world, String(index + 1), LEVELS[world][index], createRng(START[`${world}-${index + 1}`] ?? `zipper:adventure:${world}:${index}`));
}

/* A new board after one of the adventure's, with the rules of its world. The
   player waits for it, so two more numbers and an early end to long searches
   keep the making short. */
function surprise(seed) {
  const mix = mixOf(seed), spec = LEVELS[mix.world][mix.index];
  return { ...fit('mix', seed, { ...spec, numbers: spec.numbers.map((n) => n + 2), maxNumbers: spec.maxNumbers + 2, budget: 5e4 }, createRng(`zipper:mix:${seed}`)), world: mix.world, mix };
}

function fit(difficulty, seed, spec, rng) {
  for (let tries = 0; tries < 400; tries++) {
    const puzzle = attempt(difficulty, seed, spec, rng);
    if (puzzle) return puzzle;
  }
  throw new Error(`Zipper: no board for ${difficulty} ${seed}`);
}

/* ---------- boards of the player's own ---------- */

const OWN_SIZE = 6;
/* The shortest line that makes a puzzle. */
export const OWN_LEAST = 8;
const TURNS = [-OWN_SIZE, 1, OWN_SIZE, -1];

/* The board a line is drawn on, from any cell and with nothing in its way. */
export function blankOwn(world, start) {
  const puzzle = build('own', '', OWN_SIZE, [start], [0], []);
  return { ...puzzle, world };
}

/* A line as a code short enough for a link: the world, the first cell, then
   a letter for every two steps and one for a last single step. */
export function encodeOwn(world, path) {
  const turns = path.slice(1).map((cell, i) => TURNS.indexOf(cell - path[i]));
  let code = WORLDS.indexOf(world).toString(36) + path[0].toString(36);
  for (let i = 0; i < turns.length; i += 2) code += String.fromCharCode(97 + (i + 1 < turns.length ? turns[i] * 4 + turns[i + 1] : 16 + turns[i]));
  return code;
}

/* { world, path } of a code, or null when it is not one. */
export function decodeOwn(code) {
  const world = WORLDS[parseInt(code[0], 36)];
  if (!world || !/^.([0-9a-z][a-p]*[q-t]?)?$/.test(code)) return null;
  // The world alone is a board not begun.
  const path = [parseInt(code[1] ?? 'e', 36)];
  for (const letter of code.slice(2)) {
    const value = letter.charCodeAt(0) - 97;
    for (const turn of value < 16 ? [value >> 2, value & 3] : [value - 16]) {
      const next = path.at(-1) + TURNS[turn];
      if (!gridNeighbours(OWN_SIZE, path.at(-1)).includes(next) || path.includes(next)) return null;
      path.push(next);
    }
  }
  return { world, path };
}

/* The puzzle a line makes: cells it leaves out become obstacles, and it gets
   enough numbers and walls to be the only way. */
export function puzzleFromOwn(code) {
  const { world, path } = decodeOwn(code), N = path.length;
  const twists = { holes: Array.from({ length: OWN_SIZE ** 2 }, (_, cell) => cell).filter((cell) => !path.includes(cell)) };
  const spec = { maxNumbers: 12, maxWalls: 14, fixWithWalls: 0.5 };
  for (let tries = 0; ; tries++) {
    const rng = createRng(`zipper:own:${code}:${tries}`), positions = spreadNumbers(N, Math.max(3, Math.round(N / 6)), rng), walls = [];
    const first = build('own', code, OWN_SIZE, path, positions, walls, twists);
    // A line nothing can pin down is still a puzzle, only with more than one way.
    const puzzle = settle(first, spec, rng, positions, walls, path, twists) || (tries > 8 && first);
    if (puzzle) return { ...puzzle, world };
  }
}

/* ---------- play ---------- */

/* Whether the path may step from its head onto `cell`. */
export function canStep(puzzle, path, cell) {
  const head = path[path.length - 1];
  if (!puzzle.neighbours[head].includes(cell)) return false;
  if (path.includes(cell)) return false;
  if (!twistAllows(puzzle, path[path.length - 2], head, cell)) return false;
  if (!unlocked(puzzle.locks, cell, (key) => path.includes(key))) return false;
  const number = puzzle.numbers[cell];
  if (number) {
    let seen = 0;
    for (const c of path) if (puzzle.numbers[c]) seen++;
    if (number !== seen + 1) return false;
  }
  const last = puzzle.waypoints[puzzle.waypoints.length - 1];
  if (cell === last && path.length + 1 !== cellCount(puzzle)) return false;
  return true;
}

export function isSolved(puzzle, path) {
  const N = cellCount(puzzle);
  if (path.length !== N) return false;
  if (path[path.length - 1] !== puzzle.waypoints[puzzle.waypoints.length - 1]) return false;
  if (puzzle.locks?.some(([key, door]) => path.indexOf(key) > path.indexOf(door))) return false;
  let expected = 1;
  for (const cell of path) {
    const number = puzzle.numbers[cell];
    if (number) {
      if (number !== expected) return false;
      expected++;
    }
  }
  return new Set(path).size === N;
}

/* The other end when the line has just walked into a portal, else -1. */
export function through(puzzle, path) {
  const head = path[path.length - 1];
  if (!puzzle.portal?.includes(head)) return -1;
  const other = otherEnd(puzzle.portal, head);
  return path[path.length - 2] === other ? -1 : other;
}

/* The cells from `from` to `to` in a straight line, `from` excluded, or
   null when they do not share a row or column. Fast drags skip cells. */
export function straightLine(n, from, to) {
  const fr = Math.floor(from / n), fc = from % n, tr = Math.floor(to / n), tc = to % n;
  if (fr !== tr && fc !== tc) return null;
  const cells = [];
  const dr = Math.sign(tr - fr), dc = Math.sign(tc - fc);
  let r = fr, c = fc;
  while (r !== tr || c !== tc) {
    r += dr; c += dc;
    cells.push(r * n + c);
  }
  return cells;
}

/* Guidance for a hint: identify the part to retrace after a wrong turn,
   or the way to the next number. The caller only highlights these cells. */
export function hint(puzzle, path) {
  const { solution } = puzzle;
  let good = 0;
  while (good < path.length && path[good] === solution[good]) good++;
  if (good < path.length) return { type: 'cut', keep: good };
  if (good === solution.length) return { type: 'done' };
  const cells = [];
  for (let i = good; i < solution.length; i++) {
    cells.push(solution[i]);
    if (puzzle.numbers[solution[i]]) break;
  }
  return { type: 'extend', cells };
}
