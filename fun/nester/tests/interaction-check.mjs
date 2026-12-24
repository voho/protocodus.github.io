// Run with: node fun/nester/tests/interaction-check.mjs
import assert from 'node:assert/strict';
import * as logic from '../js/puzzle.js';
import { gameHarness } from '../../shared/tests/interaction-harness.mjs';

const puzzle = logic.generate('medium', 'interaction');
const game = await gameHarness('nester', puzzle, logic);
const shown = () => game.mutations.filter(([kind]) => kind === 'show').at(-1)[1];
const tap = (cell) => { game.pointer('pointerdown', cell); game.pointer('pointerup', cell); };

const [home, second] = puzzle.solution;
tap(home);
assert.deepEqual(shown().animals, [home], 'a tap moves an animal in');
assert.ok(shown().ruledOut.includes(home + puzzle.size), 'the cells it rules out are shown');
assert.equal(game.begins, 1);
tap(home + puzzle.size);
assert.deepEqual(shown().animals, [home], 'a cell that is ruled out is refused');
assert.equal(game.refused.length, 1);
assert.match(game.feedback.at(-1), /taken|close/);
tap(home);
assert.deepEqual(shown().animals, [], 'a tap on an animal lets it out');
game.actions.onUndo();
assert.deepEqual(shown().animals, [home]);

// A drag marks cells, also those it skipped between two events, and undoes as one.
const row = [6, 7, 8].map((cell) => cell + 18);
game.pointer('pointerdown', row[0]);
game.pointer('pointermove', row[1]);
game.pointer('pointermove', row[2]);
game.pointer('pointerup', row[2]);
assert.deepEqual(shown().pebbles.toSorted((a, b) => a - b), row);
assert.deepEqual(game.kept.pebbles.toSorted((a, b) => a - b), row, 'marks are kept for the next visit');
game.actions.onUndo();
assert.deepEqual(shown().pebbles, []);

// Cancelled presses change nothing.
game.pointer('pointerdown', second);
game.pointer('pointercancel', second);
assert.deepEqual(shown().animals, [home]);

game.checkHint();
for (const cell of puzzle.solution.slice(1)) tap(cell);
assert.equal(game.finishes, 1);
assert.equal(game.kept, null, 'a solved board is not kept');
game.runTimers();
assert.equal(game.wins, 1);

const resumed = await gameHarness('nester', puzzle, logic, { start: { kept: { animals: [home, second, home + 1], pebbles: [row[0]] } } });
const back = resumed.mutations.filter(([kind]) => kind === 'show').at(-1)[1];
assert.deepEqual(back.animals, [home, second], 'an unfinished board comes back, without animals that break the rule');
console.log('Nester interaction checks passed: moving in and out, refusals, marks, undo, hints, solving and coming back.');
