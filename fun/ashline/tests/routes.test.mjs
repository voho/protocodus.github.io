import test from 'node:test';
import assert from 'node:assert/strict';
import {addEntity, createGame, getEntity, issueOrder, patrolUnits, ROUTE_LIMIT, stopUnits, updateGame} from '../sim.js';
import {decodeGame, encodeGame} from '../save.js';

// Open ground with one friendly squad and no commanders.
function range(types = ['rifle']) {
  const s = createGame('ROUTES', 'normal');
  s.aiTeams = [];
  const cores = s.entities.filter(e => e.kind === 'building');
  s.entities = cores;
  for (const grid of [s.terrain, s.minerals, s.blocked]) grid.fill(0);
  s.regions.fill(1); s.navVersion++;
  const units = types.map((type, i) => addEntity(s, 0, 'unit', type, 30 + i, 28));
  updateGame(s, .05);
  return {s, units, ids: units.map(u => u.id)};
}
const near = (u, x, y, d = 2.5) => Math.hypot(u.x - x, u.y - y) < d;
function until(s, done, limit = 90) {
  for (let t = 0; t < limit; t += .05) { updateGame(s, .05); if (done()) return true; }
  return false;
}

test('queued orders run in turn and end idle', () => {
  const {s, units: [u], ids} = range();
  issueOrder(s, ids, {type: 'move', x: 36, y: 28, queue: true});
  assert.equal(u.route, undefined, 'an idle unit starts at once');
  issueOrder(s, ids, {type: 'attackMove', x: 36, y: 34, queue: true});
  issueOrder(s, ids, {type: 'move', x: 30, y: 34, queue: true});
  assert.deepEqual(u.route.legs.map(leg => leg.type), ['attackMove', 'move']);
  assert.ok(until(s, () => u.order.type === 'attackMove')); assert.ok(near(u, 36, 28));
  assert.ok(until(s, () => !u.route)); assert.ok(near(u, 36, 34));
  assert.ok(until(s, () => u.order.type === 'idle')); assert.ok(near(u, 30, 34));
});

test('a direct order, Explore and Stop clear the route; the queue is bounded', () => {
  const {s, units: [u], ids} = range();
  const queueAll = () => { for (let i = 0; i < ROUTE_LIMIT + 5; i++) issueOrder(s, ids, {type: 'move', x: 32 + i % 4, y: 30, queue: i > 0}); };
  queueAll(); assert.equal(u.route.legs.length, ROUTE_LIMIT);
  issueOrder(s, ids, {type: 'move', x: 40, y: 30}); assert.equal(u.route, undefined);
  queueAll(); issueOrder(s, ids, {type: 'explore'}); assert.equal(u.route, undefined);
  queueAll(); stopUnits(s, ids); assert.equal(u.route, undefined); assert.equal(u.order.type, 'idle');
});

test('a patrol loops through every point and takes new ones', () => {
  const {s, units, ids} = range(['rifle', 'rifle', 'tank', 'harvester']);
  patrolUnits(s, ids, {x: 40, y: 28});
  const [u] = units;
  assert.equal(units[3].route, undefined, 'haulers do not patrol');
  assert.ok(until(s, () => near(u, 40, 28))); assert.ok(until(s, () => near(u, 31, 28))); assert.ok(until(s, () => near(u, 40, 28)));
  patrolUnits(s, ids, {x: 36, y: 36, queue: true});
  assert.equal(u.route.legs.length, 3); assert.equal(u.route.loop, true);
  assert.ok(until(s, () => near(u, 36, 36))); assert.ok(until(s, () => near(u, 31, 28)));
  assert.ok(units.slice(0, 3).every(unit => unit.route.legs.length === 3));
});

test('a queued attack moves on once its target is seen destroyed', () => {
  const {s, units: [u], ids} = range(['tank']);
  const a = addEntity(s, 1, 'unit', 'rifle', 34, 28), b = addEntity(s, 1, 'unit', 'rifle', 34, 31);
  for (const enemy of [a, b]) enemy.cooldown = 1e6;
  updateGame(s, .25);
  issueOrder(s, ids, {type: 'attack', x: a.x, y: a.y, targetId: a.id});
  issueOrder(s, ids, {type: 'attack', x: b.x, y: b.y, targetId: b.id, queue: true});
  issueOrder(s, ids, {type: 'move', x: 26, y: 28, queue: true});
  assert.ok(until(s, () => !getEntity(s, a.id)));
  assert.ok(until(s, () => !getEntity(s, b.id)));
  assert.ok(until(s, () => u.order.type === 'idle')); assert.ok(near(u, 26, 28));
});

test('routes survive a save and reject damaged legs', () => {
  const {s, units: [u], ids} = range();
  patrolUnits(s, ids, {x: 40, y: 28});
  const text = encodeGame(s), copy = decodeGame(text).game;
  assert.deepEqual(getEntity(copy, u.id).route, u.route);
  for (let i = 0; i < 400; i++) { updateGame(s, .05); updateGame(copy, .05); }
  assert.deepEqual(getEntity(copy, u.id), u);
  for (const damage of [r => { r.legs = []; }, r => { r.legs.length = 1; }, r => { r.legs[0].type = 'harvest'; }, r => { r.legs[0].x = -4; }, r => { r.loop = 1; }]) {
    const data = JSON.parse(text); damage(data.game.entities.find(e => e.id === u.id).route);
    assert.throws(() => decodeGame(JSON.stringify(data)));
  }
});
