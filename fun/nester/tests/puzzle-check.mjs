// Run with: node fun/nester/tests/puzzle-check.mjs
import assert from 'node:assert/strict';
import { generate, generateLevel, solve, grade, isSolved, around, freeCells, blockers, stuck, hint, units, DIFFICULTIES, LEVELS, encodeOwn, decodeOwn, puzzleFromOwn } from '../js/puzzle.js';

const report = [];
function checkBoard(name, spec, build) {
  const started = performance.now();
  const puzzle = build();
  const took = performance.now() - started;
  const n = puzzle.size;
  assert.equal(n, spec.size, name);
  assert.equal(puzzle.holes.length, spec.holes || 0, name);
  assert.equal(puzzle.signs?.length || 0, spec.signs || 0, name);
  assert.equal(puzzle.guests?.length || 0, spec.guests || 0, name);
  for (const { cell, count } of puzzle.signs || []) assert.equal(around(n, cell).filter((other) => puzzle.solution.includes(other)).length, count, `${name}: a sign tells the truth`);
  for (const twist of ['signs', 'guests']) if (puzzle[twist]) assert.equal(solve({ ...puzzle, [twist]: undefined }).length, 2, `${name}: ${twist} matter`);
  assert.equal(new Set(puzzle.nest.filter((k) => k >= 0)).size, n, `${name}: as many nests as rows`);
  const solutions = solve(puzzle, 3);
  assert.equal(solutions.length, 1, `${name}: exactly one placement`);
  assert.deepEqual(solutions[0], puzzle.solution, name);
  assert.ok(grade(puzzle) >= spec.level[0] && grade(puzzle) <= spec.level[1], `${name}: graded`);
  // Every nest is one piece.
  for (const unit of units(puzzle).filter(({ kind }) => kind === 'nest')) {
    const seen = new Set([unit.cells[0]]), queue = [unit.cells[0]];
    while (queue.length) {
      const cell = queue.pop();
      for (const other of unit.cells) if (!seen.has(other) && Math.abs(cell % n - other % n) + Math.abs(Math.floor(cell / n) - Math.floor(other / n)) === 1) { seen.add(other); queue.push(other); }
    }
    assert.equal(seen.size, unit.cells.length, `${name}: nest ${unit.index} is connected`);
  }
  // Following the hints alone solves it.
  const animals = [...(puzzle.guests || [])];
  while (!isSolved(puzzle, animals)) {
    assert.equal(stuck(puzzle, animals), null, `${name}: the way to the solution never gets stuck`);
    const next = hint(puzzle, animals);
    assert.equal(next.type, 'place', name);
    assert.ok(next.unit, `${name}: every hint has a reason`);
    assert.deepEqual(blockers(puzzle, animals, next.cell), [], name);
    animals.push(next.cell);
  }
  assert.equal(hint(puzzle, animals).type, 'done');
  assert.deepEqual(build().nest, puzzle.nest, `${name}: the same seed gives the same board`);
  return took;
}
for (const [difficulty, spec] of Object.entries(DIFFICULTIES)) {
  const times = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel'].map((seed) => checkBoard(`${difficulty}/${seed}`, spec, () => generate(difficulty, seed)));
  report.push(`${difficulty}: worst ${Math.max(...times).toFixed(0)} ms`);
}
for (const [world, specs] of Object.entries(LEVELS)) {
  assert.equal(specs.length, 10, `${world}: nine boards and a golden one`);
  const times = specs.map((spec, index) => checkBoard(`${world} ${index + 1}`, spec, () => generateLevel(world, index)));
  report.push(`${world}: worst ${Math.max(...times).toFixed(0)} ms`);
}
const puzzle = generate('easy', 'alpha');
const [first, second] = puzzle.solution;
assert.deepEqual(blockers(puzzle, [first], first + 1), [first], 'an animal keeps its neighbours out');
assert.deepEqual(blockers(puzzle, [first], second), []);
assert.equal(isSolved(puzzle, puzzle.solution.slice(1)), false);
const wrong = puzzle.nest.findIndex((k, cell) => k >= 0 && !puzzle.solution.includes(cell));
assert.deepEqual(hint(puzzle, [wrong]), { type: 'lift', cell: wrong });
const sweets = generateLevel('candy', 3), sign = sweets.signs.find(({ count }) => count === 1);
const near = around(sweets.size, sign.cell), lodger = sweets.solution.find((cell) => near.includes(cell));
assert.ok(near.every((cell) => !freeCells(sweets, [lodger]).has(cell)), 'a sign with all its animals closes the cells around it');
// Nests grow around a player's own animals, another way for every growth.
const drawn = { world: 'ocean', animals: [35, 0, 8, 16, 19, 27], growth: 4, rocks: [30, 31] }, own = encodeOwn(drawn);
assert.deepEqual(decodeOwn(own), drawn);
const grown = puzzleFromOwn(own);
assert.deepEqual(solve(grown), [[0, 8, 16, 19, 27, 35]]);
assert.deepEqual(grown.holes, [30, 31]);
assert.notDeepEqual(puzzleFromOwn(encodeOwn({ ...drawn, growth: 5 })).nest, grown.nest);
assert.equal(puzzleFromOwn(encodeOwn({ ...drawn, animals: [0, 8] })), null, 'some animals are missing');
assert.equal(puzzleFromOwn(encodeOwn({ ...drawn, rocks: [24, 31] })), null, 'no nest reaches a corner behind rocks');
for (const bad of ['', '9', '07', '0201', '0205', '0-']) assert.equal(decodeOwn(bad), null, `"${bad}" is no board`);

console.log(`Nester checks passed: unique, connected and graded boards whose hints explain themselves.\n${report.join('\n')}`);
