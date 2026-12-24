// Run with: node fun/slider/tests/interaction-check.mjs
import assert from 'node:assert/strict';
import * as logic from '../js/puzzle.js';
import { gameHarness } from '../../shared/tests/interaction-harness.mjs';

// . . B .
// A A B .
// . . . .
// . C C .
const puzzle = {
  size: 4, holes: [], best: 2, start: [4, 2, 13],
  pieces: [{ length: 2, way: 'across' }, { length: 2, way: 'down' }, { length: 2, way: 'across' }],
};
const game = await gameHarness('slider', puzzle, logic);
const shown = () => game.shown.at(-1);
const tap = (cell) => { game.pointer('pointerdown', cell); game.pointer('pointerup', cell); };
const pull = (from, to) => { game.pointer('pointerdown', from); game.pointer('pointermove', to); game.pointer('pointerup', to); };

assert.deepEqual(shown(), [4, 2, 13]);
tap(5);
assert.deepEqual(shown(), [4, 2, 13], 'a blocked cart stays');
assert.match(game.feedback.at(-1), /blocked/);
assert.equal(game.begins, 0);

tap(13);
assert.deepEqual(shown(), [4, 2, 12], 'a tap on an end sends a bar that way');
assert.equal(game.begins, 1);
pull(13, 15);
assert.deepEqual(shown(), [4, 2, 14], 'a drag moves it as far as it is pulled');
pull(14, 12);
game.actions.onUndo();
assert.deepEqual(shown(), [4, 2, 14], 'undo takes one move back');
assert.deepEqual(game.kept.position, [4, 2, 14], 'an unfinished board is kept');

game.pointer('pointerdown', 14);
game.pointer('pointermove', 12);
game.pointer('pointercancel', 12);
assert.deepEqual(shown(), [4, 2, 14], 'a cancelled drag changes nothing');
pull(2, 2 + 16);
assert.deepEqual(shown(), [4, 6, 14], 'a drag stops at what is in the way');
game.actions.onUndo();
pull(15, 12);

// Hints point at a piece first and at its place the second time.
const before = shown();
game.actions.onHint();
assert.equal(game.highlights.at(-1).cells, 1);
assert.match(game.toasts.at(-1), /hops/);
game.actions.onHint();
assert.match(game.toasts.at(-1), /bright/);
assert.deepEqual(shown(), before, 'a hint moves nothing');

// With the keyboard: up to the bar, hold it, down and down, then the cart.
const keys = await gameHarness('slider', { ...puzzle, start: [4, 2, 12] }, logic);
for (const key of ['ArrowRight', 'ArrowRight', 'Enter', 'ArrowDown', 'ArrowDown', 'Enter']) keys.key(key);
assert.deepEqual(keys.shown.at(-1), [4, 10, 12]);
for (const key of ['ArrowUp', 'Enter', 'ArrowRight', 'ArrowRight']) keys.key(key);
assert.equal(keys.finishes, 1);
assert.equal(keys.kept, null, 'a solved board is not kept');
keys.runTimers();
assert.equal(keys.wins, 1);

// On ice a small pull goes all the way.
const ice = await gameHarness('slider', { ...puzzle, ice: true, start: [4, 2, 12] }, logic);
ice.pointer('pointerdown', 12);
ice.pointer('pointermove', 13);
ice.pointer('pointerup', 13);
assert.deepEqual(ice.shown.at(-1), [4, 2, 14]);

const resumed = await gameHarness('slider', puzzle, logic, { start: { kept: { position: [4, 2, 12], undo: [[4, 2, 13]] } } });
assert.deepEqual(resumed.shown.at(-1), [4, 2, 12], 'an unfinished board comes back');
console.log('Slider interaction checks passed: taps, drags, refusals, undo, hints, keys, ice and coming back.');
