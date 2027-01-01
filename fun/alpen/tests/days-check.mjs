// Run with: node tests/days-check.mjs
import assert from 'node:assert/strict';
import { createDays } from '../js/days.js';

const saved = new Map();
const storage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) };
const days = createDays(storage);
assert.equal(days.streak('2026-12-30'), 0);
assert.equal(days.mark('2026-12-30'), 1);
assert.equal(days.mark('2026-12-30'), null, 'a day counts once');
assert.equal(days.streak('2026-12-30'), 1);
assert.ok(days.counted('2026-12-30') && !days.counted('2026-12-31'));
assert.equal(days.mark('2026-12-31'), 2);
// Over the turn of a month and a year, and kept between visits
assert.equal(createDays(storage).mark('2027-01-01'), 3);
assert.equal(createDays(storage).streak('2027-01-01'), 3);
assert.equal(createDays(storage).streak('2027-01-02'), 3, 'still standing the day after');
assert.equal(createDays(storage).streak('2027-01-03'), 0, 'and gone after a day missed');
assert.equal(createDays(storage).mark('2027-01-03'), 1);
// No storage, or a broken one, is no count and no error
assert.equal(createDays(null).mark('2027-01-01'), 1);
saved.set('alpen.days', '{broken');
assert.equal(createDays(storage).streak('2027-01-03'), 0);
console.log('days ok');
