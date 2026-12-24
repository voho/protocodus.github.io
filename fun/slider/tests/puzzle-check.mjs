// Run with: node fun/slider/tests/puzzle-check.mjs
import assert from 'node:assert/strict';
import { generate, generateLevel, route, slides, slide, cellsOf, isSolved, gateRow, DIFFICULTIES, LEVELS } from '../js/puzzle.js';

function checkBoard(name, puzzle) {
  const n = puzzle.size, taken = new Set(puzzle.holes);
  puzzle.pieces.forEach((piece, i) => {
    const cells = cellsOf(puzzle, piece, puzzle.start[i]);
    for (const cell of cells) { assert.ok(!taken.has(cell), `${name}: nothing overlaps`); taken.add(cell); }
    if (piece.way === 'across') assert.equal(Math.floor(cells[0] / n), Math.floor(cells.at(-1) / n), `${name}: a bar stays in its row`);
  });
  assert.deepEqual(puzzle.pieces[0], { length: 2, way: 'across' }, `${name}: the cart comes first`);
  assert.equal(Math.floor(puzzle.start[0] / n), gateRow(n), `${name}: the cart stands in the row of the gate`);
  // The way out takes as many moves as it says, each of them allowed.
  const way = route(puzzle, puzzle.start);
  assert.equal(way.length, puzzle.best, `${name}: the fewest moves`);
  let position = puzzle.start;
  for (const { piece, position: next } of way) {
    assert.ok(!isSolved(puzzle, position));
    const by = next[piece] - position[piece];
    assert.ok(slides(puzzle, position, piece).some(({ step, far }) => (puzzle.ice ? by === step * far : by % step === 0 && by / step > 0 && by / step <= far)), `${name}: an allowed move`);
    assert.deepEqual(slide(puzzle, position, piece, by), next, name);
    position = next;
  }
  assert.ok(isSolved(puzzle, position), name);
}

const report = [];
for (const [difficulty, spec] of Object.entries(DIFFICULTIES)) {
  let worst = 0;
  for (const seed of ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot']) {
    const started = performance.now(), puzzle = generate(difficulty, seed);
    worst = Math.max(worst, performance.now() - started);
    assert.equal(puzzle.size, spec.size);
    assert.ok(puzzle.best <= spec.moves[1] && puzzle.best > spec.moves[0] / 2, `${difficulty}/${seed}: ${puzzle.best} moves`);
    checkBoard(`${difficulty}/${seed}`, puzzle);
    assert.deepEqual(generate(difficulty, seed), puzzle, 'the same seed gives the same board');
  }
  report.push(`${difficulty}: worst ${worst.toFixed(0)} ms`);
}
for (const [world, levels] of Object.entries(LEVELS)) {
  assert.equal(levels.length, 10, `${world}: nine boards and a golden one`);
  levels.forEach((_, index) => checkBoard(`${world} ${index + 1}`, generateLevel(world, index)));
}

// Ice, tied pieces and round ones on a small floor.
const floor = { size: 4, holes: [15], pieces: [{ length: 2, way: 'across' }, { length: 2, way: 'down' }, { length: 1, way: 'any' }] };
const spot = [4, 3, 13];
assert.deepEqual(slides(floor, spot, 0), [{ step: 1, far: 1 }], 'a bar in the way stops the cart');
assert.deepEqual(slides(floor, spot, 1), [{ step: 4, far: 1 }], 'a hole stops a bar');
assert.deepEqual(slides(floor, spot, 2), [{ step: -1, far: 1 }, { step: 1, far: 1 }, { step: -4, far: 1 }], 'a round one goes every free way');
const roped = { ...floor, holes: [], tied: [[0, 2]] };
assert.deepEqual(slide(roped, [4, 3, 13], 2, 1), [5, 3, 14], 'tied pieces move together');
assert.deepEqual(slides({ ...roped, holes: [15] }, [4, 3, 13], 0), [{ step: 1, far: 1 }]);
assert.equal(route({ size: 4, holes: [6], pieces: [{ length: 2, way: 'across' }] }, [4]), null, 'no way is no way');
console.log(`Slider checks passed: boards that can be solved in the moves they say, ice, ropes and round pieces.\n${report.join('\n')}`);
