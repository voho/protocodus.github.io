// Run with: node fun/shared/tests/journey-check.mjs
import assert from 'node:assert/strict';
import { WORLDS, GOLDEN, TO_OPEN_NEXT, createJourney } from '../journey.js';
import { THEMES } from '../themes.js';
import * as zipper from '../../zipper/js/puzzle.js';
import * as patcher from '../../patcher/js/puzzle.js';
import * as nester from '../../nester/js/puzzle.js';
import * as slider from '../../slider/js/puzzle.js';

for (const world of WORLDS) assert.ok(THEMES[world], `${world} has a look`);
for (const { LEVELS } of [zipper, patcher, nester, slider]) for (const world of WORLDS) assert.equal(LEVELS[world].length, GOLDEN + 1);

const kept = new Map(), storage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
const journey = createJourney('test', storage);
assert.deepEqual(journey.next(), { world: 'jungle', index: 0 }, 'a first visit starts at the first board');
assert.ok(journey.isOpen('jungle', 1) && !journey.isOpen('jungle', 2), 'two unsolved boards are open at a time');
assert.ok(!journey.worldOpen('ocean'));
for (let i = 0; i < TO_OPEN_NEXT; i++) journey.record('jungle', i, 2);
assert.ok(journey.worldOpen('ocean') && journey.isOpen('ocean', 0), 'enough boards open the next world');
assert.ok(!journey.worldOpen('arctic'));
assert.equal(journey.record('jungle', 0, 1), false, 'a worse result never replaces a better one');
assert.equal(journey.record('jungle', 0, 3), true);
assert.equal(journey.worldStars('jungle'), 13);
assert.equal(journey.hat('jungle'), 1, 'nine stars earn the first hat');
assert.deepEqual(journey.next('jungle', 5), { world: 'jungle', index: 6 });
assert.ok(!journey.isOpen('jungle', GOLDEN), 'the golden board waits for all nine');
for (let i = 6; i < 9; i++) journey.record('jungle', i, 3);
assert.deepEqual(journey.next('jungle', 8), { world: 'jungle', index: GOLDEN }, 'a finished world leads to its golden board');
const before = journey.worldStars('jungle');
journey.record('jungle', GOLDEN, 3);
assert.equal(journey.worldStars('jungle'), before, 'golden stars are extra');
assert.equal(journey.golden, 1);
assert.deepEqual(journey.next('jungle', GOLDEN), { world: 'ocean', index: 0 }, 'a finished world leads to the next');
assert.equal(createJourney('test', storage).worldStars('jungle'), journey.worldStars('jungle'), 'stars survive a reload');
assert.equal(createJourney('other', storage).worldStars('jungle'), 0, 'each puzzle has its own stars');
for (const world of WORLDS) for (let i = 0; i <= GOLDEN; i++) journey.record(world, i, 3);
assert.equal(journey.hat('spooky'), 3);
assert.deepEqual(journey.next('spooky', GOLDEN), { world: 'jungle', index: 0 }, 'after everything it starts over');
assert.doesNotThrow(() => createJourney('blocked', { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } }).record('jungle', 0, 3));
// Surprises: a seed always gives the same playable board, dressed in its world.
for (const [name, game] of Object.entries({ zipper, patcher, nester, slider })) for (let i = 0; i < 12; i++) {
  const board = game.generate('mix', `s${i}`);
  assert.deepEqual(board, game.generate('mix', `s${i}`), `${name}: the same surprise twice`);
  assert.ok(WORLDS.includes(board.world) && board.mix.index >= 2);
  if (name === 'slider') assert.equal(slider.route(board, board.start).length, board.best, 'the way out is as long as it says');
}
console.log('Journey checks passed: opening of boards and worlds, best results, the next board and private mode.');
