// Run with: node fun/patcher/tests/puzzle-check.mjs
import assert from 'node:assert/strict';
import { generate, generateLevel, solve, grade, isSolved, rejectReason, hint, fitsClue, shapeOf, DIFFICULTIES, LEVELS, encodeOwn, decodeOwn, puzzleFromOwn } from '../js/puzzle.js';

const seeds = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima'];
const report = [];
for (const difficulty of Object.keys(DIFFICULTIES)) {
  const spec = DIFFICULTIES[difficulty];
  let total = 0, worst = 0, patches = 0, numbered = 0, levels = 0;
  for (const seed of seeds) {
    const started = performance.now();
    const puzzle = generate(difficulty, seed);
    const took = performance.now() - started;
    total += took; worst = Math.max(worst, took);
    patches += puzzle.solution.length; levels += puzzle.level;
    numbered += puzzle.clues.filter((c) => c.number).length;
    assert.equal(puzzle.size, spec.size);
    const n = puzzle.size;
    // The solution tiles the board, one clue per patch, every clue satisfied.
    const cover = new Int16Array(n * n).fill(-1);
    for (const patch of puzzle.solution) {
      for (let j = 0; j < patch.h; j++) for (let i = 0; i < patch.w; i++) {
        const cell = (patch.y + j) * n + patch.x + i;
        assert.equal(cover[cell], -1, 'patches overlap');
        cover[cell] = patch.clue;
      }
      const clue = puzzle.clues[patch.clue];
      assert.equal(cover[clue.cell], patch.clue, 'the clue sits in its patch');
      assert.ok(fitsClue(clue, patch.w, patch.h), 'the patch matches its clue');
    }
    assert.ok(cover.every((c) => c !== -1), 'the whole board is covered');
    assert.ok(isSolved(puzzle, puzzle.solution));
    assert.ok(puzzle.solution.filter((p) => p.w * p.h === 1).length <= spec.singles);
    assert.ok(puzzle.clues.every((c) => ['square', 'wide', 'tall'].includes(c.shape)), 'every clue names a rectangle shape');
    const { solutions, exhausted } = solve(puzzle, { limit: 3 });
    assert.equal(exhausted, false, `${difficulty}/${seed}: solver ran out of budget`);
    assert.equal(solutions.length, 1, `${difficulty}/${seed}: exactly one cutting`);
    const level = grade(puzzle);
    assert.ok(level >= spec.level[0] && level <= spec.level[1], `${difficulty}/${seed}: level ${level}`);
    const again = generate(difficulty, seed);
    assert.deepEqual(again.clues, puzzle.clues);
    assert.deepEqual(again.solution, puzzle.solution);
    // Placing the solution patch by patch is always accepted.
    const down = [];
    for (const patch of puzzle.solution) {
      assert.equal(isSolved(puzzle, down), false);
      assert.equal(rejectReason(puzzle, down, patch), null);
      down.push(patch);
    }
    assert.ok(isSolved(puzzle, down));
    // Hints identify a wrong patch or suggest one to draw; none once solved.
    const first = hint(puzzle, []);
    assert.equal(first.type, 'show');
    assert.equal(rejectReason(puzzle, [], first.patch), null);
    assert.equal(hint(puzzle, puzzle.solution).type, 'done');
  }
  report.push(`${difficulty}: ${spec.size}×${spec.size}, avg ${(total / seeds.length).toFixed(0)} ms (worst ${worst.toFixed(0)} ms), ` +
    `${(patches / seeds.length).toFixed(1)} patches, ${(100 * numbered / patches).toFixed(0)}% numbered, level ${(levels / seeds.length).toFixed(2)}`);
}
// Every adventure board has one cutting, and its twists hold in it.
for (const [world, specs] of Object.entries(LEVELS)) {
  let worst = 0;
  for (const [index, spec] of specs.entries()) {
    const started = performance.now(), puzzle = generateLevel(world, index), name = `${world} ${index + 1}`;
    worst = Math.max(worst, performance.now() - started);
    assert.equal(solve(puzzle, { limit: 3 }).solutions.length, 1, `${name}: exactly one cutting`);
    for (const twist of ['holes', 'fences', 'bows']) assert.equal(puzzle[twist]?.length || 0, spec[twist] || 0, `${name}: ${twist}`);
    puzzle.solution.forEach((patch, k) => assert.equal(rejectReason(puzzle, puzzle.solution.slice(0, k), patch), null, name));
    if (puzzle.bows) assert.equal(solve({ ...puzzle, bows: [] }).solutions.length, 2, `${name}: the bows matter`);
  }
  report.push(`${world}: worst ${worst.toFixed(0)} ms`);
}
const tied = { size: 3, clues: [{ cell: 0, number: null, shape: 'any' }], bows: [[1, 2]] };
assert.equal(rejectReason(tied, [], { x: 0, y: 0, w: 2, h: 1 }), 'bow', 'a patch takes both ends of a bow');
assert.equal(rejectReason(tied, [], { x: 0, y: 0, w: 3, h: 1 }), null);
// Rejections: a rectangle with no clue, two clues, an overlap, a wrong count or shape.
const puzzle = generate('medium', 'alpha');
const [first, second] = puzzle.solution;
assert.equal(rejectReason(puzzle, [first], first), 'overlap');
const wide = puzzle.solution.find((p, k) => puzzle.clues[k].number && p.w > 1);
if (wide) {
  const clue = puzzle.clues[wide.clue];
  assert.equal(rejectReason(puzzle, [], { ...wide, w: wide.w - 1 }), clue.number ? 'number' : 'shape');
}
const whole = { x: 0, y: 0, w: puzzle.size, h: puzzle.size };
assert.equal(rejectReason(puzzle, [], whole), 'two-clues');
const empty = (() => {
  const n = puzzle.size;
  const clueCells = new Set(puzzle.clues.map((c) => c.cell));
  for (let cell = 0; cell < n * n; cell++) if (!clueCells.has(cell)) return { x: cell % n, y: Math.floor(cell / n), w: 1, h: 1 };
})();
assert.equal(rejectReason(puzzle, [], empty), 'no-clue');
assert.deepEqual([shapeOf(2, 2), shapeOf(3, 1), shapeOf(1, 3)], ['square', 'wide', 'tall']);
assert.equal(fitsClue({ number: null, shape: 'wide' }, 4, 1), true);
assert.equal(fitsClue({ number: 4, shape: 'wide' }, 2, 2), false);
// Indexing by covered cell preserves ambiguous solution order, already placed
// patches and the search budget, all of which generation relies on.
const strips = {
  size: 4,
  clues: [{ cell: 0, number: null, shape: 'tall' }, { cell: 15, number: null, shape: 'tall' }],
};
const stripSolutions = [3, 2, 1].map((w) => [
  { clue: 0, x: 0, y: 0, w, h: 4 },
  { clue: 1, x: w, y: 0, w: 4 - w, h: 4 },
]);
assert.deepEqual(solve(strips, { limit: 10 }), { solutions: stripSolutions, exhausted: false });
assert.deepEqual(solve(strips, { placed: [stripSolutions[1][0]] }), { solutions: [stripSolutions[1]], exhausted: false });
assert.deepEqual(solve(strips, { budget: 1 }), { solutions: [], exhausted: true });
// A player's own patches come back from their code and are the only way to cut the board.
const drawn = [{ x: 0, y: 0, w: 2, h: 2 }, { x: 2, y: 0, w: 4, h: 1 }, { x: 0, y: 2, w: 3, h: 3 }, { x: 4, y: 3, w: 1, h: 3 }];
const own = encodeOwn('ocean', drawn);
assert.deepEqual(decodeOwn(own), { world: 'ocean', rects: drawn });
assert.deepEqual(solve(puzzleFromOwn(own)).solutions, [drawn.map((rect, clue) => ({ clue, ...rect }))]);
assert.equal(puzzleFromOwn(own).holes.length, 36 - 20);
for (const bad of ['', '9', '00', '000', '057', '007007']) assert.equal(decodeOwn(bad), null, `"${bad}" is no board`);

console.log('Patcher checks passed: unique seeded cuttings, graded deduction, rejections, hints.\n' + report.join('\n'));
