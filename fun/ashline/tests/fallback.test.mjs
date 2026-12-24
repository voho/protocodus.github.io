import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, updateGame, addEntity, fallBack, needRepair, NEXUS_REPAIR_RANGE } from '../sim.js';

// Open tiles 12 to 18 from the nexus, joined to the ground the opening squad stands on.
const setup = () => {
  const s = createGame('FALLBACK', 'normal', { width: 144, height: 112, races: ['organics', 'aiUnity'], aiTeams: [], field: false });
  updateGame(s, .1);
  const core = s.entities.find(e => e.team === 0 && e.type === 'core'), centre = { x: core.x + core.size / 2, y: core.y + core.size / 2 };
  const region = p => s.regions[Math.floor(p.y) * s.width + Math.floor(p.x)], home = region(s.entities.find(e => e.type === 'rifle')), open = [];
  for (let y = 1.5; y < s.height; y += 2) for (let x = 1.5; x < s.width; x += 2) {
    const d = Math.hypot(x - centre.x, y - centre.y);
    if (d > 12 && d < 18 && region({ x, y }) === home) open.push({ x, y });
  }
  return { s, core, centre, add: (type, i, hp) => { const u = addEntity(s, 0, 'unit', type, open[i].x, open[i].y); u.hp = u.maxHp * hp; return u; } };
};

test('only badly hurt vehicles and aircraft fall back, and they are mended at the nexus', () => {
  const { s, centre, add } = setup();
  const tank = add('tank', 0, .3), ship = add('gunship', 2, .4), fresh = add('tank', 4, .9), rifle = add('rifle', 6, .2);
  const all = [tank, ship, fresh, rifle], before = new Map(all.map(u => [u, u.hp]));
  assert.deepEqual(needRepair(all), [tank, ship]);
  assert.equal(fallBack(s, all.map(u => u.id)), 2);
  assert.equal(fresh.order.type, 'idle'); assert.equal(rifle.order.type, 'idle');
  for (let t = 0; t < 400; t++) updateGame(s, .1);
  for (const u of [tank, ship]) {
    assert(Math.hypot(u.x - centre.x, u.y - centre.y) < NEXUS_REPAIR_RANGE, `${u.type} stands within repair range`);
    assert(u.hp > before.get(u), `${u.type} is being mended`);
  }
});

test('a large group all finds room inside the repair range', () => {
  const { s, centre, add } = setup(), tanks = Array.from({ length: 14 }, (_, i) => add('tank', i, .5));
  assert.equal(fallBack(s, tanks.map(u => u.id)), 14);
  for (let t = 0; t < 500; t++) updateGame(s, .1);
  const parked = tanks.filter(u => Math.hypot(u.x - centre.x, u.y - centre.y) < NEXUS_REPAIR_RANGE).length;
  assert.equal(parked, 14, `${parked} of 14 stand within repair range`);
});

test('without a nexus nobody is ordered anywhere', () => {
  const { s, core, add } = setup(), tank = add('tank', 0, .3);
  s.entities = s.entities.filter(e => e !== core);
  assert.equal(fallBack(s, [tank.id]), 0); assert.equal(tank.order.type, 'idle');
});
