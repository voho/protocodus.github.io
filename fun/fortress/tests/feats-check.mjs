// Feats: what earns each one, and that nothing after the win can spoil it.
import assert from 'node:assert/strict';
import { FEATS, cleanFeats, createTally } from '../feats.js';

const engines = (left, right) => ({ left: { hull: left, full: 4 }, right: { hull: right, full: 4 } });
const siege = (over = {}) => ({ difficulty: 'large', orcsRemaining: 3, stats: { destruction: 40 }, engines: engines(3, 4),
  level: { weather: 'clear', garrison: { bomber: 1 } }, siege: {}, ...over });
const ids = (feats) => feats.map(({ id }) => id).sort();
const launch = (material) => ({ type: 'launch', material });
function winning(over, events = [launch('big-bomb'), launch('big-bomb')], stars = {}, oaths = {}) {
  const sim = siege(over), tally = createTally(sim, { stars, oaths });
  const during = tally.update(events, []);
  sim.orcsRemaining = 0;
  tally.update([{ type: 'faint' }], []);
  tally.update([launch('fireball')], []);
  return ids([...during, ...tally.update([], ids(during), true)]);
}

assert.equal(new Set(FEATS.map(({ id }) => id)).size, 18);
assert.deepEqual(winning(), []);
assert.deepEqual(winning({}, [launch('small-bomb')]), ['one-shot']);
assert.deepEqual(winning({}, [launch('small-stone'), launch('big-stone')]), ['mason'], 'A shot after the win does not count');
assert.deepEqual(winning({ difficulty: 'small' }, [launch('small-stone'), launch('big-stone')]), []);
assert.deepEqual(winning({ stats: { destruction: 6 } }), ['surgeon']);
assert.deepEqual(winning({ stats: { destruction: 80 }, engines: engines(4, 4) }), ['rubble', 'untouched']);
assert.deepEqual(winning({ engines: engines(0, 1), level: { weather: 'storm' } }), ['last-legs', 'storm']);
assert.deepEqual(winning({ siege: { raid: 5 } }), ['raid']);
assert.deepEqual(winning({ siege: { march: 25 } }), ['march']);
assert.deepEqual(winning({}, undefined, { 6: 3, 7: 3, 8: 3, 9: 3, 10: 3 }), ['realm']);
assert.deepEqual(winning({}, undefined, { 6: 3, 7: 3, 8: 3, 9: 3, 10: 2 }), []);

assert.deepEqual(winning({}, undefined, {}, Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, true]))), ['oaths']);

const tally = createTally(siege(), { stars: {}, oaths: {} });
const feat = (name, count) => ({ type: 'feat', feat: name, count });
assert.deepEqual(ids(tally.update([feat('streak', 4), feat('sapper'), { type: 'loot' }, { type: 'faint', frozen: true }], [])), []);
assert.deepEqual(ids(tally.update([feat('streak', 5), feat('sapper'), feat('intercept'), feat('balloon'), { type: 'loot' }, { type: 'faint', frozen: true }, { type: 'faint', frozen: true, role: 'ogre' }], [])),
  ['balloon', 'frozen', 'intercept', 'loot', 'ogre', 'sappers', 'streak']);
assert.deepEqual(tally.update([feat('streak', 6)], ['balloon', 'frozen', 'intercept', 'loot', 'ogre', 'sappers', 'streak']), [], 'A feat is earned once');
assert.deepEqual(cleanFeats(['storm', 'nonsense', 'one-shot', 'storm']), ['one-shot', 'storm']);
assert.deepEqual(cleanFeats({}), []);
console.log('Fortress feat checks passed: every feat, repeats, shots after the win and saved feats.');
