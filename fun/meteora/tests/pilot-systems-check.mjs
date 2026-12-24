// Run with: node tests/pilot-systems-check.mjs
// The pilot's own systems: drift, power routing, flares, the Lantern, and
// the upgrades a Survival run is built from.
import { test, run, assert, near } from './harness.mjs';
import { createWorld, startRun, stepWorld, spawn, drainEvents, IDLE } from '../js/world.js';
import { FLARES, LANTERN, POWER, charge } from '../js/pilot-systems.js';
import { UPGRADES, drawUpgrades, takeUpgrade } from '../js/upgrades.js';
import { launchMissile } from '../js/weapons.js';
import { SECONDARIES } from '../js/loadout.js';
import { applyDamage } from '../js/combat.js';
import { forward } from '../js/flight.js';
import { defineMission } from '../js/mission.js';
import { SURVIVAL } from '../js/missions/survival.js';
import { ELITES } from '../js/elites.js';
import { SECTORS, inSector } from '../js/sectors.js';
import { freshProgress, recordRun } from '../js/campaign.js';
import { CONTRACTS, payContract } from '../js/contracts.js';
import { assist, shouldFire } from '../js/assist.js';
import { LANCE } from '../js/lancer.js';
import { STEP } from '../js/config.js';
import { LIFE, SALVAGE, dropSalvage } from '../js/salvage.js';
import { CONDITIONS, dailyRun } from '../js/daily.js';

const empty = () => defineMission({ id: 'range', title: 'Range', field: { ...SURVIVAL.field, types: SURVIVAL.field.types.map(t => ({ ...t, count: 0 })), landmarks: { ...SURVIVAL.field.landmarks, count: 0 } }, fieldSeed: 3, seed: 3 });
const open = () => { const w = createWorld({ mission: empty(), difficulty: 'pilot' }); startRun(w); return w; };
const fly = (w, input, seconds) => { for (let i = 0; i < seconds / STEP; i++) stepWorld(w, { ...IDLE, ...input }, STEP); };
const once = (w, input) => stepWorld(w, { ...IDLE, ...input }, STEP);

test('drift keeps the course while the nose comes round, and letting go straightens it out', () => {
  const w = open(), s = w.player.ship;
  fly(w, { throttleSet: 1 }, 6);
  const before = [...s.vel], speed = Math.hypot(...before);
  fly(w, { throttleSet: 1, drift: true, yaw: 1 }, 1);
  s.vel.forEach((v, k) => near(v, before[k], 1e-6, 'the velocity is untouched'));
  const along = () => { const f = forward([0, 0, 0], s); return (f[0] * s.vel[0] + f[1] * s.vel[1] + f[2] * s.vel[2]) / Math.hypot(...s.vel); };
  assert.ok(along() < 0.5, `the nose is off the course: ${along()}`);
  fly(w, { throttleSet: 1 }, 12);
  assert.ok(along() > 0.99 && Math.hypot(...s.vel) > speed * 0.95, 'flight assist takes over again');
});
test('power: each bias gives and takes, and the same key again shares it evenly', () => {
  const w = open(), p = w.player;
  const at = () => ({ rate: p.gun.params.rate, speed: p.ship.stats.fa.forwardSpeed, regen: p.shieldRegen });
  const even = at();
  once(w, { powerGuns: true }); assert.ok(at().rate > even.rate && at().regen < even.regen);
  once(w, { powerEngines: true }); assert.ok(at().speed > even.speed && at().regen < even.regen);
  once(w, { powerShields: true }); assert.ok(at().regen > even.regen && at().rate < even.rate);
  once(w, { powerShields: true }); assert.deepEqual(at(), even); assert.equal(p.power, 'even');
  for (const P of Object.values(POWER)) if (P.name !== 'Even') assert.ok(Object.values(P).some(v => v < 1), `${P.name} costs something`);
});
test('flares: a homing missile turns for them and misses; without them it hits', () => {
  const shot = flares => {
    const w = open(), p = w.player;
    fly(w, { throttleSet: 1 }, 3);
    const foe = spawn(w, 'talon', { team: 1, pos: p.ship.pos.map((c, k) => c + (k === 2 ? 900 : 0)), vel: [...p.ship.vel] });
    foe.frozen = true;
    launchMissile(w.weapons, foe, [0, 0, -10], p.id, SECONDARIES.barb);
    fly(w, { throttleSet: 1 }, 1);
    if (flares) once(w, { flares: true });
    fly(w, { throttleSet: 1 }, 6);
    return w;
  };
  const hit = shot(false), saved = shot(true);
  assert.ok(hit.stats.damageTaken > 10, `without: ${hit.stats.damageTaken}`);
  assert.equal(saved.stats.damageTaken, 0);
  assert.equal(saved.player.flares.count, FLARES.capacity - 1);
  assert.equal(saved.flares.length, 0, 'burnt out');
});
test('flares do nothing to a torpedo', () => {
  const w = open(), p = w.player;
  const foe = spawn(w, 'maul', { team: 1, pos: [0, 0, 900] }); foe.frozen = true;
  const m = launchMissile(w.weapons, foe, [0, 0, -10], p.id, SECONDARIES.spike);
  once(w, { flares: true });
  assert.equal(m.targetId, p.id);
});
test('the Lantern: not before it is charged; lit, it burns out and gives everything back', () => {
  const w = open(), p = w.player;
  once(w, { lantern: true }); assert.equal(p.lantern.left, 0);
  charge(w, 1000); assert.equal(p.lantern.charge, LANTERN.full);
  const before = { rate: p.gun.params.rate, heat: p.gun.params.heat };
  once(w, { lantern: true });
  assert.ok(p.lantern.left > 0 && p.gun.params.rate > before.rate && p.gun.params.heat === 0);
  charge(w, 50); assert.equal(p.lantern.charge, 0, 'no charging while it burns');
  fly(w, {}, LANTERN.span + 0.1);
  assert.equal(p.lantern.left, 0);
  assert.deepEqual({ rate: p.gun.params.rate, heat: p.gun.params.heat }, before);
});
test('a bolt that passes close by charges the Lantern once', () => {
  const w = open(), p = w.player;
  const foe = spawn(w, 'thorn', { team: 1, pos: [15, 0, -400] }); foe.frozen = true;
  w.weapons.bolts.push({ id: 1, team: 1, ownerId: foe.id, pos: [15, 0, -200], prev: [15, 0, -200], vel: [0, 0, 850], life: 2, damage: 5, radius: 0.3, w: {}, travelled: 0, fuse: Infinity });
  fly(w, {}, 0.6);
  assert.equal(w.stats.grazes, 1);
  near(p.lantern.charge, LANTERN.graze, 1e-9);
});
test('every upgrade applies up to its limit, leaves finite numbers and changes something', () => {
  for (const [id, u] of Object.entries(UPGRADES)) {
    const w = createWorld({ seed: 1234, difficulty: 'pilot' }); startRun(w);
    const p = w.player;
    for (let n = 1; n <= u.max; n++) {
      const was = JSON.stringify([p.mods, w.repair.charges, w.entities.length]);
      w.draft = { options: [id], wave: 1 };
      assert.ok(takeUpgrade(w, id), id);
      assert.notEqual(JSON.stringify([p.mods, w.repair.charges, w.entities.length]), was, `${id} ${n}`);
    }
    for (const v of [p.gun.params.rate, p.gun.params.damage, p.gun.params.cool, p.shieldRegen, p.maxShield, p.maxHull, p.hull, ...p.ship.stats.rate, p.ship.stats.fa.boostSpeed]) assert.ok(Number.isFinite(v) && v > 0, `${id}: ${v}`);
    fly(w, { fire: true, missile: true }, 1);
    assert.ok(!drawUpgrades(w, 99).includes(id), `${id} is not offered past its limit`);
  }
});
test('drift gyros, static hull and backdraft do what their cards say', () => {
  const ready = (id, at = [0, 0, -150]) => {
    const w = open(), foe = spawn(w, 'thorn', { team: 1, pos: w.player.ship.pos.map((c, k) => c + at[k]) });
    foe.brain = null; w.wave = 6;
    w.draft = { options: [id], wave: 6 }; takeUpgrade(w, id);
    return { w, foe };
  };
  let { w, foe } = ready('gyros', [0, 0, 3000]);
  fly(w, { fire: true }, 0.2);
  const straight = w.weapons.bolts[0].w.damage;
  w.weapons.bolts.length = 0;
  fly(w, { fire: true, drift: true }, 0.4);
  near(w.weapons.bolts.at(-1).w.damage, straight * 1.5, 1e-6);
  ({ w, foe } = ready('static'));
  fly(w, {}, 0.2);
  assert.equal(foe.shield, foe.maxShield);
  w.player.skim.static = 1;
  fly(w, {}, 0.2);
  assert.ok(foe.shield < foe.maxShield && w.player.skim.static === 0);
  ({ w, foe } = ready('backdraft'));
  const hull = w.player.hull;
  fly(w, { flares: true }, 0.1);
  assert.ok(foe.shield < foe.maxShield && w.player.hull === hull);
});
test('a draft offers three different cards, and only a card on offer can be taken', () => {
  const w = createWorld({ seed: 5, difficulty: 'pilot' }); startRun(w); w.wave = 6;
  for (let k = 0; k < 50; k++) assert.equal(new Set(drawUpgrades(w)).size, 3);
  w.draft = { options: ['barrels'], wave: 1 };
  assert.equal(takeUpgrade(w, 'charges'), false);
  assert.equal(takeUpgrade(w, 'barrels'), true);
  assert.equal(takeUpgrade(w, 'barrels'), false, 'once');
});
test('a run plays on through drafts, elites and a Warden without breaking', () => {
  const w = createWorld({ seed: 1234, difficulty: 'pilot' }); startRun(w);
  let drafts = 0, elites = 0, wardens = 0;
  const seen = new Set();
  for (let i = 0; i < 120 * 900 && w.wave < 12; i++) {
    stepWorld(w, IDLE, STEP);
    w.player.hull = w.player.maxHull;
    if (i % 60) continue;
    for (const e of drainEvents(w)) if (e.type === 'draft') drafts++;
    for (const e of w.entities) {
      if (e.team !== 1 || !e.alive) continue;
      if (!seen.has(e.id)) { seen.add(e.id); if (e.elite) elites++; if (e.cls === 'warden') wardens++; }
      if (!e.folding) applyDamage(e, 1e6, w.events, null, null, { sourceId: w.player.id, sourceTeam: 0 });
    }
  }
  assert.equal(w.wave, 12);
  assert.equal(drafts, 11); assert.ok(elites > 2, `${elites} elites`); assert.equal(wardens, 1);
  assert.equal(Object.values(w.player.upgrades).reduce((a, b) => a + b, 0), 11);
});
await test('salvage: a pod in reach is drawn in and used; one left alone is gone in time', () => {
  const w = open(), p = w.player;
  p.hull = p.maxHull * 0.2; p.quad.fill(0); p.shield = 0;
  dropSalvage(w, p.ship.pos.map((c, k) => c + (k === 0 ? 200 : 0)), [0, 0, 0]);
  dropSalvage(w, p.ship.pos.map((c, k) => c + (k === 0 ? 3000 : 0)), [0, 0, 0]);
  const got = [];
  for (let i = 0; i < 4 / STEP; i++) { stepWorld(w, IDLE, STEP); got.push(...drainEvents(w).filter(e => e.type === 'salvage')); }
  assert.equal(got.length, 1); assert.equal(w.salvage.length, 1);
  fly(w, {}, LIFE); assert.equal(w.salvage.length, 0);
});
test('salvage: every kind gives what it says and never more than the ship can hold', () => {
  for (const [kind, K] of Object.entries(SALVAGE)) {
    const w = open(), p = w.player;
    p.hull = 10; p.quad.fill(1); p.shield = 4; for (const b of p.banks) b.count = 0;
    const before = [p.hull, p.shield, p.banks[0].count, p.lantern.charge];
    for (let i = 0; i < 9; i++) K.take(p, w);
    assert.notDeepEqual([p.hull, p.shield, p.banks[0].count, p.lantern.charge], before, kind);
    assert.ok(p.hull <= p.maxHull && p.shield <= p.maxShield + 1e-6 && p.lantern.charge <= LANTERN.full && p.banks.every(b => b.count <= b.max));
  }
});
test('the daily run: one day, one run; every condition can be flown', () => {
  const at = n => dailyRun(new Date(864e5 * (20000 + n) + 5e6));
  assert.equal(at(0).seed, at(0).seed); assert.notEqual(at(0).seed, at(1).seed);
  const seen = new Set();
  for (let n = 0; n < CONDITIONS.length; n++) {
    const def = at(n);
    seen.add(def.condition.id);
    const w = createWorld({ mission: def, difficulty: 'pilot' });
    startRun(w); fly(w, {}, 2);
    assert.equal(w.wave, 1, def.condition.id);
    assert.ok(w.player.shield <= w.player.maxShield && w.player.hull <= w.player.maxHull);
  }
  assert.equal(seen.size, CONDITIONS.length);
});
test('the Hail throws a cone of pellets; a Firefly mote bends onto a target a Pulse bolt misses', () => {
  const shoot = primary => {
    const w = createWorld({ mission: empty(), difficulty: 'pilot', loadout: { hull: 'kestrel', primary, secondaries: ['hornet', 'hornet'], reactor: 'hearth' } });
    startRun(w);
    const s = w.player.ship, f = forward([0, 0, 0], s);
    const foe = spawn(w, 'thorn', { team: 1, pos: s.pos.map((c, k) => c + f[k] * 500 + (k === 1 ? 70 : 0)) });
    foe.frozen = true; foe.brain = null; foe.fixed = true;
    w.target = foe;
    stepWorld(w, { ...IDLE, fire: true }, STEP);
    const n = w.weapons.bolts.length;
    fly(w, {}, 2);
    return { n, hits: w.stats.hits, shots: w.stats.shots };
  };
  assert.deepEqual([shoot('hail').n, shoot('hail').shots], [7, 7]);
  assert.equal(shoot('pulse').hits, 0);
  assert.equal(shoot('firefly').hits, 1);
});
test('skimming: flying fast along a big rock charges the Lantern; slowly, or further out, it does not', () => {
  const pass = (gap, speed) => {
    const w = createWorld({ mission: SURVIVAL, difficulty: 'pilot' });
    startRun(w);
    const b = w.field.belt, p = w.player;
    let i = 0;
    while (b.collide[i] < 40) i++;
    p.ship.pos = [b.pos[3 * i] + b.collide[i] + p.radius + gap, b.pos[3 * i + 1], b.pos[3 * i + 2]];
    p.ship.vel = [0, speed, 0];
    const before = p.lantern.charge;
    for (let n = 0; n < 12; n++) stepWorld(w, IDLE, STEP);
    return p.lantern.charge - before;
  };
  assert.ok(pass(10, 220) > 0.3);
  assert.equal(pass(10, 60), 0);
});
test('a Lancer hits what holds its course and misses what breaks once the line holds still', () => {
  const duel = dodge => {
    const w = open(), p = w.player, s = p.ship;
    fly(w, { throttleSet: 1 }, 10);
    const f = forward([0, 0, 0], s);
    const foe = spawn(w, 'thorn', { team: 1, pos: s.pos.map((c, k) => c + f[k] * 2200 + (k === 1 ? 300 : 0)), forward: f.map(v => -v) });
    ELITES.lancer.fit(foe, w.rng);
    let holding = false, shots = 0;
    for (let i = 0; i < 9 / STEP && shots === 0; i++) {
      holding = foe.lance.charge > 0 && foe.lance.charge < LANCE.hold;
      stepWorld(w, { ...IDLE, throttleSet: 1, strafe: dodge && holding ? 1 : 0, boost: dodge && holding }, STEP);
      shots += drainEvents(w).filter(e => e.type === 'fire' && e.shipId === foe.id).length;
    }
    fly(w, { throttleSet: 1, strafe: dodge ? 1 : 0, boost: dodge }, 1);
    return { shots, hurt: w.stats.damageTaken };
  };
  const still = duel(false), away = duel(true);
  assert.equal(still.shots, 1); assert.ok(still.hurt > 5, `holding course: ${still.hurt}`);
  assert.equal(away.shots, 1); assert.equal(away.hurt, 0);
});
test('aim help points the guns at the lead only near it, and holds fire out of reach or hot', () => {
  const w = open(), s = w.player.ship, f = forward([0, 0, 0], s);
  const ahead = (d, side = 0) => s.pos.map((c, k) => c + f[k] * d + (k === 1 ? side : 0));
  const foe = spawn(w, 'thorn', { team: 1, pos: ahead(600), forward: f });
  foe.ship.vel = [0, 40, 0];
  w.target = foe;
  const aid = assist(w, ahead(600, 20));
  assert.ok(aid.point[1] > foe.ship.pos[1] + 5, 'it leads');
  assert.ok(shouldFire(w, aid));
  assert.equal(assist(w, ahead(600, 300)), null, 'nowhere near the crosshair');
  w.player.gun.heat = w.player.gun.params.lockAt;
  assert.ok(!shouldFire(w, aid), 'hot guns rest');
  w.player.gun.heat = 0;
  foe.ship.pos = ahead(6000);
  assert.ok(!shouldFire(w, assist(w, ahead(600))), 'out of reach');
  foe.team = 0;
  assert.equal(assist(w, ahead(600)), null, 'a friend');
});
test('a Talon drops flares against the player\'s missile on Veteran and not on Pilot', () => {
  const used = difficulty => {
    const w = createWorld({ mission: empty(), difficulty }); startRun(w);
    const s = w.player.ship, f = forward([0, 0, 0], s);
    const foe = spawn(w, 'talon', { team: 1, pos: s.pos.map((c, k) => c + f[k] * 900), forward: f });
    launchMissile(w.weapons, w.player, [0, 0, -10], foe.id, SECONDARIES.hornet);
    fly(w, {}, 4);
    return 1 - foe.decoys;
  };
  assert.deepEqual([used('veteran'), used('pilot')], [1, 0]);
});
test('lightning strips whoever stays by the charge, Harrow or not, and nobody else', () => {
  const w = createWorld({ mission: { ...empty(), storm: true } }); startRun(w);
  const p = w.player, by = spawn(w, 'thorn', { team: 1, pos: [0, 0, -4000] }), clear = spawn(w, 'thorn', { team: 1, pos: [0, 1200, -4000] });
  w.storm.next = Infinity;
  for (const e of [by, clear]) e.brain = null;
  w.storm.strikes.push({ pos: p.ship.pos.map((c, k) => c + (k === 0 ? 100 : 0)), left: 0.5, radius: 190 }, { pos: [0, 0, -3900], left: 0.5, radius: 190 });
  const hull = p.hull;
  fly(w, {}, 0.4);
  assert.equal(p.hull, hull);
  fly(w, {}, 0.2);
  assert.ok(p.shield < 1 && p.hull < hull);
  assert.ok(by.shield < 1 && by.hull < by.maxHull);
  assert.equal(clear.hull, clear.maxHull);
});
test('every sector flies its waves, and the day decides the daily one', () => {
  for (const key of Object.keys(SECTORS)) {
    const w = createWorld({ mission: inSector(SURVIVAL, key) }); startRun(w);
    let met = 0;
    for (let i = 0; i < 12 / STEP; i++) { stepWorld(w, IDLE, STEP); met = Math.max(met, w.entities.filter(e => e.team === 1).length); drainEvents(w); }
    assert.ok(met >= 2, key);
    assert.ok(w.player.alive && w.player.ship.pos.every(Number.isFinite), key);
  }
  const days = [...Array(36).keys()].map(i => dailyRun(new Date(864e5 * (20000 + i))));
  assert.equal(new Set(days.map(d => `${d.sector} ${d.condition.id}`)).size, 36);
});
test('a run keeps the furthest wave of its sector and earns its commendations once', () => {
  const p = freshProgress(), run1 = { wave: 8, sector: 'storm', daily: true, stats: { killCount: 0, kills: {}, bestStreak: 0, struck: 8 }, objectives: [] };
  assert.deepEqual(recordRun(p, run1).commendations.map(c => c.id).sort(), ['storm', 'today']);
  assert.deepEqual(recordRun(p, { ...run1, wave: 5 }).commendations, []);
  assert.equal(p.sectors.storm, 8);
});
test('a contract kept pays in points and salvage, a broken one costs nothing', () => {
  const outcome = act => {
    const w = open(), m = w.mission.m, p = w.player;
    const ships = [0, 1].map(k => spawn(w, 'thorn', { team: 1, pos: [k * 300, 0, -2500] }));
    for (const e of ships) e.brain = null;
    const c = { ...CONTRACTS.mark.open(m, { ships, count: 2 }), key: 'mark', id: 'x', wave: 3 };
    const first = act === 'mark' ? c.mark : ships.find(e => e !== c.mark);
    w.damage(first, 1e6, first.ship.pos, [0, 0, 1], { sourceId: p.id, sourceTeam: 0 });
    fly(w, {}, 0.1);
    const verdict = CONTRACTS.mark.check(m, c, false), score = w.score;
    if (verdict === 'done') payContract(m, c);
    return [verdict, w.score > score, w.salvage.length];
  };
  assert.deepEqual(outcome('mark'), ['done', true, 2]);
  assert.deepEqual(outcome('other'), ['failed', false, 0]);
});
test('a stray Skiff leaves by a clear lane and is paid for alive; a cache is there to be reached in time', () => {
  const w = createWorld({ mission: inSector(SURVIVAL, 'belt') }); startRun(w);
  const m = w.mission.m, ships = [spawn(w, 'thorn', { team: 1, pos: [0, 0, -9000] })];
  ships[0].brain = null;
  const stray = CONTRACTS.stray.open(m, { ships, wave: 4 });
  assert.equal(CONTRACTS.stray.check(m, stray, false), null);
  assert.ok(!w.field.sweepSphere(stray.skiff.ship.pos, stray.skiff.helm.path[0], 20));
  assert.equal(ships[0].prefer, 'stray');
  stray.skiff.alive = false;
  assert.equal(CONTRACTS.stray.check(m, stray, false), 'failed');
  const cache = CONTRACTS.cache.open(m, { wave: 4 });
  assert.equal(w.nav, cache.nav);
  assert.equal(CONTRACTS.cache.check(m, cache), null);
  w.player.ship.pos = [...cache.nav.pos];
  assert.equal(CONTRACTS.cache.check(m, cache), 'done');
  CONTRACTS.cache.close(m, cache);
  assert.deepEqual([w.nav, w.navs.length], [null, 0]);
});
test('an Undertow draws a loose wing together and then blows', () => {
  const w = open(), p = w.player;
  const foes = [[-200, 0], [200, 60], [0, -230]].map(([x, y]) => spawn(w, 'thorn', { team: 1, pos: [x, y, -1500] }));
  for (const e of foes) e.brain = null;
  const spread = () => Math.max(...foes.map(e => Math.hypot(e.ship.pos[0], e.ship.pos[1], e.ship.pos[2] + 1500)));
  launchMissile(w.weapons, p, [0, 0, -10], null, { ...SECONDARIES.undertow, life: 0.01 }, { kind: 'undertow' });
  w.weapons.missiles[0].pos = [0, 0, -1500];
  const before = spread();
  fly(w, {}, 2.6);
  assert.equal(w.vortices.length, 1);
  assert.ok(spread() < before * 0.7, `${before} to ${spread()}`);
  assert.ok(foes.every(e => e.hull === e.maxHull));
  fly(w, {}, 0.6);
  assert.equal(w.vortices.length, 0);
  assert.ok(foes.some(e => e.hull < e.maxHull));
});
run();
