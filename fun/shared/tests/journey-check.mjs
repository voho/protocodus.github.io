// Run with: node fun/shared/tests/journey-check.mjs
import assert from 'node:assert/strict';
import { WORLDS, LEVELS_PER_WORLD, TO_OPEN_NEXT, createJourney } from '../journey.js';
import { THEMES } from '../themes.js';
import * as zipper from '../../zipper/js/puzzle.js';
import * as patcher from '../../patcher/js/puzzle.js';
import * as nester from '../../nester/js/puzzle.js';
import * as slider from '../../slider/js/puzzle.js';

for (const world of WORLDS) assert.ok(THEMES[world], `${world} has a look`);
for (const { LEVELS } of [zipper, patcher, nester, slider]) for (const world of WORLDS) assert.equal(LEVELS[world].length, LEVELS_PER_WORLD);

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
for (let i = 6; i < 9; i++) journey.record('jungle', i, 3);
assert.deepEqual(journey.next('jungle', 8), { world: 'ocean', index: 0 }, 'a finished world leads to the next');
assert.equal(createJourney('test', storage).worldStars('jungle'), journey.worldStars('jungle'), 'stars survive a reload');
assert.equal(createJourney('other', storage).worldStars('jungle'), 0, 'each puzzle has its own stars');
for (const world of WORLDS) for (let i = 0; i < 9; i++) journey.record(world, i, 3);
assert.equal(journey.hat('spooky'), 3);
assert.deepEqual(journey.next('spooky', 8), { world: 'jungle', index: 0 }, 'after everything it starts over');
assert.doesNotThrow(() => createJourney('blocked', { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } }).record('jungle', 0, 3));
console.log('Journey checks passed: opening of boards and worlds, best results, the next board and private mode.');
