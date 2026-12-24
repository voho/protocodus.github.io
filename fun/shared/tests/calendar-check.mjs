// Run with: node fun/shared/tests/calendar-check.mjs
import assert from 'node:assert/strict';
import { dailySeed } from '../themes.js';
import { dayOf, recordDay, solvedDays } from '../calendar.js';

assert.equal(dayOf('day20260228').getDate(), 28);
assert.equal(dayOf('day20260230'), null, 'no such day');
assert.equal(dayOf('alpha'), null);
const tomorrow = new Date();
tomorrow.setDate(tomorrow.getDate() + 1);
assert.ok(dayOf(dailySeed()), 'today has a board');
assert.equal(dayOf(dailySeed(tomorrow)), null, 'tomorrow has none yet');

const kept = new Map([['zipper-daily', '{"day":"day20260105","run":2}'], ['nester-days', 'nonsense']]);
const storage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
assert.deepEqual([...solvedDays('zipper', storage)], ['day20260105'], 'a daily board from before the calendar counts');
recordDay('zipper', 'day20260104', storage);
recordDay('zipper', 'day20260104', storage);
assert.deepEqual([...solvedDays('zipper', storage)], ['day20260104', 'day20260105'].reverse());
assert.equal(solvedDays('nester', storage).size, 0, 'nonsense is no day');
assert.doesNotThrow(() => recordDay('slider', 'day20260104', { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } }));
console.log('Calendar checks passed: days with a board, solved days and private mode.');
