/* The goals' rules and their save, without a page. */
import assert from 'node:assert/strict';
import { createGoals, progressText, GOALS, KITS, BOARDS, OPEN } from '../js/goals.js';

const memory = () => {
  const map = new Map();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), map };
};
assert.equal(new Set(GOALS.map((g) => g.id)).size, GOALS.length);
assert.ok(BOARDS.every((b, i) => b.after <= GOALS.length && (!i || b.after > BOARDS[i - 1].after)));
assert.ok(KITS.every((k, i) => k.after <= GOALS.length && (!i || k.after > KITS[i - 1].after)));

const store = memory();
const goals = createGoals(store);
assert.deepEqual(goals.open().map((g) => g.id), GOALS.slice(0, OPEN).map((g) => g.id));
assert.equal(goals.kit.id, KITS[0].id);

// A sum adds up; only an open goal counts; finishing one opens the next
for (let i = 0; i < 4; i++) assert.equal(goals.report('gate'), null);
assert.equal(goals.report('cocoa'), null);
assert.equal(progressText(GOALS[0], goals.progress(GOALS[0])), '4 / 5');
assert.equal(goals.report('gate')[0].id, 'gates-5');
assert.equal(goals.count, 1);
assert.equal(goals.open().at(-1).id, GOALS[OPEN].id);

// A best keeps the best, and never moves back
const line = GOALS.find((g) => g.id === 'line-5');
while (!goals.open().includes(line)) {
  const g = goals.open()[0];
  goals.report(g.on, g.need);
}
goals.report('line', 3);
goals.report('line', 1);
assert.equal(goals.progress(line), 3);

// So do boards, and the choice is saved
assert.equal(goals.board.id, BOARDS[0].id);
assert.equal(goals.ride(BOARDS.at(-1).id), goals.count >= BOARDS.at(-1).after);
assert.equal(goals.ride(BOARDS[1].id), true);
assert.equal(createGoals(store).board.id, BOARDS[1].id);

// Kits open with the count, and a locked one cannot be worn
assert.equal(goals.wear(KITS.at(-1).id), false);
assert.equal(goals.wear(KITS[1].id), true);
goals.save();
const again = createGoals(store);
assert.equal(again.count, goals.count);
assert.equal(again.progress(line), 3);
assert.equal(again.kit.id, KITS[1].id);

// The list can be finished, one event at a time
for (let guard = 0; again.open().length; guard++) {
  assert.ok(guard < 2000);
  const g = again.open()[0];
  again.report(g.on, g.sum ? g.need / 4 : g.need);
}
assert.equal(again.count, GOALS.length);
assert.equal(again.unlocked().length, KITS.length);
assert.equal(again.report('gate'), null);

// A damaged or hostile save, and no storage at all
for (const text of ['{', '[]', '{"done":["nope",3],"progress":{"gates-5":"x","trick":-4},"kit":"summit"}']) {
  const s = memory();
  s.setItem('alpen.goals', text);
  const g = createGoals(s);
  assert.equal(g.count, 0);
  assert.equal(g.kit.id, KITS[0].id);
  assert.equal(g.open().length, OPEN);
}
const none = createGoals(null);
none.report('trick');
none.save();
assert.equal(none.count, 1);
console.log(`goals: ${GOALS.length} goals, ${KITS.length} kits; sums, bests, unlocks and saves`);
