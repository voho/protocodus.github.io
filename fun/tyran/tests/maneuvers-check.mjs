import assert from 'node:assert/strict';
import { createCampaign, update, spawnEnemy, killEnemy, hurtPlayer, choosePerk, beginLevel, buyGear, sectorClearBonus, GAUNTLET, GAUNTLET_GUARDIANS, primaryStats, dashCooldown, overdriveTime, PRIMARIES, MAX_POWER, PLAYER_SPEED, DASH_TIME, OVERDRIVE_FULL, OVERDRIVE_SLOW, BLITZ_WAVES } from '../sim.js';
import { blitzFlight, betterBlitz } from '../blitz.js';
import { dailyFlight, recordDaily } from '../daily.js';
import { MEDALS, readRecord, countEvent, earnedMedals } from '../medals.js';
import { PAINTS, paintInfo } from '../paints.js';
import { sectorSky, skyLight } from '../campaign.js';
import { volleyLights } from '../projectile-sprites.js';
import { nextHint } from '../hints.js';
import { signContract } from '../contracts.js';
import { PERKS, draftPerks, normalizePerks } from '../perks.js';
import { SIGNATURES } from '../guardians.js';
import { scheduleStrikes, strikesFor, STRIKE_WARNING, STRIKE_RADIUS } from '../hazards.js';
import { serializeRun, restoreRun } from '../save-game.js';

let failures = 0;
function check(name, fn) {
  try { fn(); console.log(`PASS ${name}`); }
  catch (error) { failures++; console.error(`FAIL ${name}: ${error.stack}`); }
}
const STEP = 1 / 60;
/** An empty arena: no waves arrive while a check runs. */
function arena(level = 0) {
  const s = createCampaign(level);
  s.director = null; s.enemies = []; s.bullets = [];
  return s;
}
const run = (s, seconds, input = {}) => { for (let i = 0; i < Math.round(seconds * 60); i++) update(s, STEP, [input]); };
const round = (x, y, extra = {}) => ({ x, y, px: x, py: y, vx: 0, vy: 0, damage: 10, radius: 4, team: -1, life: 5, color: '#ffffff', kind: 'hostile', variant: 0, age: 0, ...extra });

check('a dash covers ground quickly, once per press, then recharges', () => {
  const s = arena(), p = s.players[0], x = p.x;
  run(s, DASH_TIME, { x: 1, dash: true });
  assert(p.x - x > PLAYER_SPEED * DASH_TIME * 3, `moved ${p.x - x}`);
  run(s, 3, { dash: true });
  assert.equal(s.events.filter(e => e.type === 'dash').length, 1, 'a held key must not repeat');
  run(s, STEP, {}); run(s, STEP, { dash: true });
  assert.equal(s.events.filter(e => e.type === 'dash').length, 2);
  run(s, STEP, {}); run(s, STEP, { dash: true });
  assert.equal(s.events.filter(e => e.type === 'dash').length, 2, 'the cooldown must hold');
});
check('a dash without steering goes forward and stays in the arena', () => {
  const s = arena(), p = s.players[0], y = p.y;
  run(s, DASH_TIME, { dash: true }); assert(p.y < y - 150);
  p.x = 40; p.dashWait = 0; run(s, STEP, {}); run(s, .5, { x: -1, dash: true });
  assert.equal(p.x, 30);
});
check('dashing swallows rounds and charges Overdrive without damage', () => {
  const s = arena(), p = s.players[0], shield = p.shield;
  for (let i = 0; i < 4; i++) s.bullets.push(round(p.x + 40 + i * 30, p.y));
  run(s, DASH_TIME, { x: 1, dash: true });
  assert.equal(p.shield, shield); assert.equal(s.bullets.length, 0);
  assert.equal(s.events.filter(e => e.type === 'absorb').length, 4); assert.equal(p.charge, 16);
});
check('Overdrive needs a full meter, slows the enemy and runs out', () => {
  const s = arena(), p = s.players[0];
  p.charge = OVERDRIVE_FULL - 1; run(s, STEP, { overdrive: true }); assert.equal(p.overdrive, 0);
  p.charge = OVERDRIVE_FULL; run(s, STEP, {}); run(s, STEP, { overdrive: true }); assert.equal(p.overdrive, overdriveTime(s));
  s.bullets.push(round(100, 200, { vy: 120 })); run(s, 1);
  assert(Math.abs(s.bullets[0].y - 200 - 120 * OVERDRIVE_SLOW) < 1);
  run(s, overdriveTime(s)); assert.equal(p.overdrive, 0); assert.equal(p.charge, 0);
});
check('kills fill the meter', () => {
  const s = arena(); killEnemy(s, spawnEnemy(s, 2, 300, 300)); assert(s.players[0].charge > 2);
});
check('each sector offers three different modifications, stable for a save', () => {
  const s = createCampaign(3, null, 'easy', 1234); s.status = 'hangar';
  s.draft = draftPerks(s);
  assert.equal(new Set(s.draft).size, 3); assert.deepEqual(draftPerks(s), s.draft);
  const [pick] = s.draft; assert(!choosePerk(s, 'missing')); assert(choosePerk(s, pick)); assert.equal(s.perks[pick], 1);
  assert(!choosePerk(s, pick), 'only one pick per sector');
  s.perks = Object.fromEntries(PERKS.map(perk => [perk.id, perk.max])); assert.deepEqual(draftPerks(s), []);
  assert.deepEqual(normalizePerks({ phase: 99, bogus: 3, magnet: -1 }), { phase: 3 });
});
check('two matching modifications open their fusion', () => {
  const s = arena(), p = s.players[0];
  assert(PERKS.filter(perk => perk.needs).every(perk => perk.needs.every(id => PERKS.some(other => other.id === id && !other.needs))));
  s.perks = { rack: 1 }; assert(!draftPerks(s).some(id => PERKS.find(perk => perk.id === id).needs));
  s.perks = { rack: 1, volatile: 1 }; assert.equal(draftPerks(s)[0], 'cluster'); assert.equal(new Set(draftPerks(s)).size, 3);
  s.perks.cluster = 1; assert(!draftPerks(s).includes('cluster'));
  update(s, STEP, [{ fire: true }]); assert(s.bullets.some(b => b.splash === 95), 'missiles burst');
  s.bullets = []; s.perks = { interceptor: 3, mirror: 1, aegis: 1 }; s.bullets.push(round(p.x, p.y - 100)); update(s, STEP, [{}]);
  assert(s.bullets.some(b => b.team === 0 && b.homing), 'the laser answers');
  s.bullets = []; s.perks = { phase: 1, wake: 1, comet: 1 }; run(s, .1, { dash: true, x: 1 }); s.bullets.push(round(p.x + 160, p.y - 60)); run(s, .15);
  assert(!s.bullets.some(b => b.team < 0), 'the dash blast burns rounds');
});
check('modifications do what they say', () => {
  const s = arena(), p = s.players[0], base = dashCooldown(s);
  s.perks = { phase: 1, overdrive: 2, nanites: 1, volatile: 3, reserve: 1, interceptor: 3 };
  assert(dashCooldown(s) < base); assert.equal(overdriveTime(s), 9);
  p.hull -= 20; const hull = p.hull, near = spawnEnemy(s, 0, 340, 300); near.hp = 1;
  killEnemy(s, spawnEnemy(s, 0, 300, 300)); assert(near.dead); assert(p.hull > hull);
  s.bullets.push(round(p.x, p.y - 120)); run(s, STEP); assert.equal(s.bullets.length, 0, 'point defence');
  p.shield = 0; p.hurt = 0; hurtPlayer(s, p, 9999); assert(p.alive && p.hull > 0); p.guard = 0; p.hurt = 0; p.shield = 0; hurtPlayer(s, p, 9999); assert(!p.alive);
});
check('missile rack, mirror shield and shock drive strike back', () => {
  const s = arena(), p = s.players[0]; s.perks = { rack: 1, mirror: 2, wake: 3 };
  run(s, STEP, { fire: true }); assert.equal(s.bullets.filter(b => b.kind === 'seeker').length, 2);
  run(s, 1, { fire: true }); assert(s.bullets.filter(b => b.kind === 'seeker').length <= 2, 'the rack reloads between pairs');
  s.bullets = []; hurtPlayer(s, p, 5); assert.equal(s.bullets.filter(b => b.homing > 0).length, 2);
  s.bullets = []; p.shield = 0; p.hurt = 0; hurtPlayer(s, p, 5); assert.equal(s.bullets.length, 0, 'a bare hull reflects nothing');
  const e = spawnEnemy(s, 2, p.x + 90, p.y - 200); e.noFire = true; e.speed = 0; const hp = e.hp;
  for (let i = 0; i < 20; i++) { e.x = p.x + 90; e.y = p.y; s.bullets = []; update(s, STEP, [{ dash: i === 0, y: -1 }]); }
  assert(e.hp < hp);
});
check('every primary fires at every power level and can destroy a ship', () => {
  for (const weapon of PRIMARIES) for (let power = 0; power <= MAX_POWER; power++) {
    const s = arena(), p = s.players[0]; s.primary = weapon.id; p.power = power;
    assert.equal(primaryStats(s, p).volley.length, primaryStats(s, p).count);
    const e = spawnEnemy(s, 0, p.x, p.y - 300); e.noFire = true; e.speed = 0;
    for (let i = 0; i < 480 && !e.dead; i++) { e.x = p.x; e.y = p.y - 300; update(s, STEP, [{ fire: true }]); }
    assert(e.dead, `${weapon.id} power ${power}`);
  }
});
check('the Tesla Coil leaps to a second hull', () => {
  const s = arena(), p = s.players[0]; s.primary = 'arc';
  const [first, second] = [0, 90].map(dx => spawnEnemy(s, 4, p.x + dx, p.y - 200));
  for (let i = 0; i < 40; i++) { first.x = p.x; second.x = p.x + 90; first.y = second.y = p.y - 200; update(s, STEP, [{ fire: true }]); }
  assert(second.hp < second.maxHp); assert(s.events.some(e => e.type === 'arc'));
});
check('all ten guardians warn before their signature attack and stay within the round budget', () => {
  SIGNATURES.forEach((signature, level) => {
    const s = arena(level), boss = spawnEnemy(s, 9, 600, 100); s.width = 1600; let warned = 0, most = 0;
    for (const phase of [0, 1, 2]) {
      boss.hp = boss.maxHp * [1, .5, .2][phase];
      for (let i = 0; i < 60 * 12; i++) {
        s.players[0].hurt = 1; s.players[0].alive = true; s.director = null; update(s, STEP, [{}]);
        most = Math.max(most, s.bullets.filter(b => b.team < 0).length);
        assert(s.beams.length <= 16); assert(s.enemies.length <= 60);
      }
    }
    warned = s.events.filter(e => e.type === 'signature-warning').length;
    assert(warned >= 3, `${signature.id} warned ${warned}`); assert(most <= 90, `${most} rounds`);
    s.director = createCampaign(level).director;
    assert(restoreRun(serializeRun(s, { unlocked: level })), `${signature.id} must save mid-attack`);
  });
});
check('a guardian in its last phase alternates its own attack with a borrowed one', () => {
  const s = arena(0), boss = spawnEnemy(s, 9, 600, 100); s.width = 1600; s.director = null; boss.hp = boss.maxHp * .2;
  for (let i = 0; i < 60 * 26; i++) { s.players[0].hurt = 1; update(s, STEP, [{}]); }
  const ids = s.events.filter(e => e.type === 'signature-warning').map(e => e.id);
  assert.deepEqual(ids.slice(0, 4), ['orbs', 'rain', 'orbs', 'rain']);
});
check('strikes are announced, avoidable and hit both sides', () => {
  for (let level = 0; level < 10; level++) {
    const s = arena(level), p = s.players[0], wave = { state: 'wave', kind: 'sweep' };
    s.director = { ...wave, state: 'rest' }; assert.equal(scheduleStrikes(s, 60, p), null, 'rests stay clear');
    s.director = wave; const volley = scheduleStrikes(s, 60, p);
    assert.equal(!!volley, !!strikesFor(level)); s.director = null;
    if (!volley) continue;
    assert.equal(volley.length, 3); assert(volley.every(strike => strike.time >= STRIKE_WARNING && strike.x > 0 && strike.x < s.width && strike.y > 0 && strike.y < s.height));
    const enemy = spawnEnemy(s, 4, p.x, p.y), hp = p.hull + p.shield; Object.assign(enemy, { noFire: true, harmless: true });
    s.strikes = [{ ...volley[0], time: STEP * 2 }];
    for (let i = 0; i < 3; i++) { enemy.x = volley[0].x; enemy.y = volley[0].y; update(s, STEP, [{}]); }
    assert(p.hull + p.shield < hp, 'the pilot is hit inside'); assert(enemy.hp <= enemy.maxHp * .5, 'so is the enemy'); assert.equal(s.strikes.length, 0);
    p.hurt = 0; const after = p.hull + p.shield;
    s.enemies = []; s.strikes = [{ ...volley[0], x: p.x + STRIKE_RADIUS + 5, y: p.y, time: STEP }]; update(s, STEP, [{}]);
    assert(p.hull + p.shield >= after, 'outside is safe');
  }
});
check('a blitz flies three waves a sector on one ship and meets every fifth guardian', () => {
  const s = createCampaign(0, blitzFlight(0xb11c5eed), 'medium'), draws = new Set();
  for (let salt = 1; salt < 2 ** 31; salt *= 3) { const flight = blitzFlight(salt); draws.add(`${flight.primary} ${flight.secondary} ${flight.frame}`); }
  assert(draws.size > 8, `${draws.size} loadouts`); assert.equal(s.lives, 0); assert(s.owned.includes(s.primary) && s.owned.includes(s.frame));
  for (let level = 0; level < 6; level++) {
    let waves = 0, guardians = 0;
    for (let i = 0; i < 60 * 300 && s.status === 'playing'; i++) {
      s.players[0].hurt = 1; update(s, STEP, [{}]);
      waves += s.events.filter(event => event.type === 'wave').length; guardians += s.events.filter(event => event.type === 'boss').length; s.events.length = 0;
      for (const enemy of [...s.enemies]) if (!enemy.dead && enemy.age > 3) killEnemy(s, enemy);
    }
    assert.equal(s.status, 'hangar', `sector ${level + 1}`); assert.equal(waves, BLITZ_WAVES); assert.equal(guardians, Number(level === 4)); assert(!s.checkpoint && !s.challenge);
    assert.equal(s.draft.length, 3); assert.equal(s.offers.length, 0); assert.equal(Object.values(s.upgrades).reduce((sum, rank) => sum + rank, 0), level + 1);
    choosePerk(s, s.draft[0]); beginLevel(s, level + 1); assert.equal(s.difficulty, level + 1 < 5 ? 'medium' : 'hard');
  }
  s.players[0].alive = false; update(s, STEP, [{}]); assert.equal(s.status, 'defeat');
  const record = readRecord({ blitz: 9 }); s.level = 9; assert.deepEqual(countEvent(record, { type: 'hangar' }, s).filter(medal => medal.id === 'blitz').length, 1); assert.equal(record.blitz, 10);
  const best = { sector: 4, score: 900 }; assert.equal(betterBlitz(best, { sector: 3, score: 9999 }), best); assert.equal(betterBlitz(null, best), best); assert.equal(betterBlitz(best, { sector: 4, score: 901 }).score, 901);
});
check('the gauntlet goes from guardian to guardian on one clock', () => {
  let s = createCampaign(0, GAUNTLET, 'medium'), clock = 0;
  assert.equal(s.difficulty, 'medium'); assert.equal(GAUNTLET.gauntlet.time, 0);
  for (let level = 0; level < GAUNTLET_GUARDIANS; level++) {
    if (level === 2) { run(s, 1); clock += s.time; s = createCampaign(level, s); assert.equal(s.gauntlet.time.toFixed(3), clock.toFixed(3), 'a retry keeps the clock'); }
    for (let i = 0; i < 60 * 8 && !s.bossSpawned; i++) { s.players[0].hurt = 1; update(s, STEP, [{}]); }
    assert(s.bossSpawned, `guardian ${level + 1} arrives without waves`); assert.equal(s.enemies.length, 1);
    killEnemy(s, s.enemies[0]);
    if (s.enemies[0]?.form) killEnemy(s, s.enemies[0]); // The last one has a second form.
    for (let i = 0; i < 60 * 5 && s.status === 'playing'; i++) { s.players[0].hurt = 1; update(s, STEP, [{}]); }
    clock += s.time; assert(!s.challenge, 'no challenge stages');
    if (level + 1 < GAUNTLET_GUARDIANS) { assert.equal(s.status, 'hangar'); beginLevel(s, level + 1); }
  }
  assert.equal(s.status, 'victory'); assert.equal(s.gauntlet.time.toFixed(3), clock.toFixed(3));
});
const armed = (secondary, level = 0) => Object.assign(arena(level), { owned: ['pulse', 'beam', 'gravity'], secondary });
const target = (s, x, y, hp = 1e6) => Object.assign(spawnEnemy(s, 0, x, y), { hp, maxHp: hp, noFire: true, harmless: true, ai: 'hold' });
check('drone modifications aim, repair and rebuild the wing', () => {
  const s = arena(), p = s.players[0]; p.drones = 2; run(s, 1);
  const prey = target(s, p.x + 260, p.y - 330), drift = () => { s.bullets = []; run(s, .4, { fire: true }); return Math.max(...s.bullets.filter(bullet => bullet.drone).map(bullet => bullet.vx)); };
  assert(Math.abs(drift()) < 1e-6, 'drones fire straight ahead'); s.perks = { hunters: 1 }; assert(drift() > 100, 'the link turns their guns'); prey.dead = true;
  s.perks = { tenders: 2 }; p.hull = 50; run(s, 5); assert(Math.abs(p.hull - 56) < .1, `${p.hull} hull`); p.hull = p.maxHull; run(s, 1); assert.equal(p.hull, p.maxHull);
  p.drones = 1; run(s, 16); assert.equal(p.drones, 1); s.perks = { hunters: 1, tenders: 1, foundry: 1 }; run(s, 10); const saved = createCampaign(0); saved.players[0].foundry = p.foundry;
  assert(p.foundry > 9); assert.equal(restoreRun(serializeRun(saved)).state.players[0].foundry, p.foundry); run(s, 6); assert.equal(p.drones, 2); assert.equal(p.wing.length, 2);
});
check('the beam burns every ship in line and stops at a guardian', () => {
  const s = armed('beam'), p = s.players[0];
  const near = target(s, p.x, p.y - 200), far = target(s, p.x, p.y - 400), beside = target(s, p.x + 90, p.y - 300);
  run(s, STEP, { secondary: true });
  assert(near.hp < 1e6 && far.hp < 1e6, 'both ships in line are hit'); assert.equal(beside.hp, 1e6);
  assert.equal(p.fireEnergy, 95); assert(p.beam > 0); assert.equal(s.bullets.length, 0, 'a beam leaves no round behind');
  run(s, 1); assert.equal(p.beam, 0);
  const boss = spawnEnemy(s, 9, p.x, 300), behind = target(s, p.x, 60);
  Object.assign(boss, { x: p.x, y: 300, px: p.x, py: 300, vulnerable: false });
  run(s, STEP, { secondary: true });
  assert.equal(boss.hp, boss.maxHp, 'sealed armour holds'); assert.equal(behind.hp, 1e6, 'the hull shields what is behind it'); assert(p.beamEnd > 200);
});
check('a gravity well swallows fire and bursts harder for it', () => {
  const burst = shots => {
    const s = armed('gravity'), p = s.players[0], enemy = target(s, p.x + 60, p.y - 300);
    run(s, STEP, { secondary: true }); assert.equal(p.fireEnergy, 60);
    const well = s.bullets.find(b => b.pull); assert(well);
    for (let i = 0; i < 90; i++) {
      if (i < shots) s.bullets.push(round(well.x + 80, well.y - 60, { vy: 200 }));
      enemy.x = well.x + 60; enemy.y = well.y; run(s, STEP);
    }
    assert(!s.bullets.some(b => b.pull), 'the well is gone'); assert(s.events.some(e => e.type === 'collapse'));
    return { damage: 1e6 - enemy.hp, left: s.bullets.length, swallowed: s.events.filter(e => e.type === 'swallow').length };
  };
  const quiet = burst(0), fed = burst(10);
  assert.equal(fed.swallowed, 10); assert.equal(fed.left, 0); assert(quiet.damage > 0); assert(fed.damage > quiet.damage * 1.5, `${quiet.damage} against ${fed.damage}`);
});
check('secondary guns are bought once, equipped and kept', () => {
  const s = createCampaign(1); s.status = 'hangar'; s.credits = 5000;
  assert(buyGear(s, 'gravity')); assert.equal(s.secondary, 'gravity'); assert.equal(s.primary, 'pulse'); assert.equal(s.credits, 1800);
  assert(!buyGear(s, 'beam'), 'too expensive'); assert(buyGear(s, 'plasma')); assert(buyGear(s, 'gravity')); assert.equal(s.credits, 1800);
  beginLevel(s, 2); s.beams = []; assert.equal(createCampaign(2, s).secondary, 'gravity', 'a retry keeps it');
  s.players[0].fireEnergy = 100; run(s, STEP, { secondary: true });
  const saved = JSON.parse(serializeRun(s, {})), restored = restoreRun(JSON.stringify(saved)).state;
  assert.equal(restored.secondary, 'gravity'); assert.equal(restored.bullets.find(b => b.pull)?.absorbed, 0, 'a well in flight survives');
  saved.state.secondary = 'beam'; assert.equal(restoreRun(JSON.stringify(saved)).state.secondary, 'plasma', 'an unowned gun is not granted');
});
check('the sky follows the salt, stays bright over the first sector and in space, and moves smoothly', () => {
  const skies = { day: 0, night: 0, dusk: 0, dawn: 0 };
  for (let salt = 0; salt < 200; salt++) for (let level = 0; level < 20; level++) {
    const sky = sectorSky(level, salt); skies[sky]++;
    if (!level || level % 10 === 4 || level % 10 === 9) assert.equal(sky, 'day');
  }
  for (const sky of ['night', 'dusk', 'dawn']) assert(skies[sky] > 250, JSON.stringify(skies));
  for (const sky of Object.keys(skies)) for (let time = 0, last = skyLight(sky, 0, 200); time < 320; time++) {
    const light = skyLight(sky, time, 200);
    for (const key of ['night', 'warm']) { assert(light[key] >= 0 && light[key] <= 1, `${sky} ${key} ${light[key]}`); assert(Math.abs(light[key] - last[key]) < .25); }
    last = light;
  }
  assert.equal(skyLight('dawn', 0, 200).night, 1); assert.equal(skyLight('dawn', 200, 200).night, 0); assert(skyLight('dusk', 210, 200).night > .8);
});
check('volleys light the ground once each, only for the pilot, and brighter at night', () => {
  const round = (x, y, team = 0) => ({ team, kind: 'pulse', x, y, color: '#80ffff' });
  const lights = volleyLights([round(100, 100), round(120, 100), round(100, 400), round(500, 100, -1)]);
  assert.deepEqual(lights.map(light => [light.x, light.y]), [[100, 100], [100, 400]]);
  assert(volleyLights([round(1, 1)], 1)[0].color[1] > lights[0].color[1]);
  assert(volleyLights(Array.from({ length: 40 }, (_, i) => round(i * 200, 0))).length <= 6);
});
check('ship paint opens with medals and falls back to ivory', () => {
  assert.deepEqual(PAINTS.map(paint => paint.medals), PAINTS.map(paint => paint.medals).sort((a, b) => a - b));
  assert(PAINTS.at(-1).medals <= MEDALS.length, 'every paint can be earned');
  assert.equal(paintInfo('player-jade', 8).id, 'player-jade');
  for (const [id, medals] of [['player-jade', 7], [null, 13], ['constructor', 13]]) assert.equal(paintInfo(id, medals), PAINTS[0]);
});

check('medals count kills, clears and contracts once', () => {
  const record = readRecord({ kills: 999, aces: -4, tanks: 'x' }), s = { level: 9 };
  assert.equal(record.aces, 0); assert.equal(record.tanks, 0);
  const kill = { type: 'explosion', shipType: 1, cause: 'shot' };
  assert.deepEqual(countEvent(record, { ...kill, cause: 'clear' }, s), []);
  assert.deepEqual(countEvent(record, kill, s).map(medal => medal.id), ['hunter']); assert.deepEqual(countEvent(record, kill, s), []);
  assert.deepEqual(countEvent(record, { type: 'hangar', rank: 'S', contract: 'storm' }, s).map(medal => medal.id), ['wings', 'horizon']);
  assert.equal(record.contracts, 1); assert.equal(record.sRanks, 1); assert.equal(earnedMedals(record).length, 3);
});
check('ships are bought once and trade hull, speed and dashes', () => {
  const s = createCampaign(0); const start = { hull: s.players[0].maxHull, dash: dashCooldown(s) };
  s.status = 'hangar'; s.credits = 1000; assert(!buyGear(s, 'wasp')); s.credits = 5000; assert(buyGear(s, 'wasp')); assert.equal(s.credits, 3200);
  assert(buyGear(s, 'bastion')); assert(buyGear(s, 'wasp')); assert.equal(s.credits, 1000); assert.equal(s.frame, 'wasp');
  assert(restoreRun(serializeRun(s, { unlocked: 0 })), 'a ship chosen in the shop must save');
  beginLevel(s, 1); assert(s.players[0].maxHull < start.hull); assert(dashCooldown(s) < start.dash);
  const wide = createCampaign(1); const run = state => { for (let i = 0; i < 40; i++) update(state, STEP, [{ x: 1 }]); return state.players[0].x; };
  assert(run(s) > run(wide) + 20, 'the Wasp is faster');
  s.status = 'hangar'; buyGear(s, 'bastion'); const saved = restoreRun(serializeRun(s, { unlocked: 1 }));
  assert.equal((saved.state || saved).frame, 'bastion');
  beginLevel(s, 2); assert(s.players[0].maxHull > start.hull);
  assert(restoreRun(serializeRun(s, { unlocked: 2 })), 'the larger hull must save');
});
check('contracts bite in the next sector only and pay on the clear', () => {
  const finish = contract => {
    const s = createCampaign(1); s.contract = contract; const credits = s.credits;
    s.director.hold = true; s.bossSpawned = true; killEnemy(s, spawnEnemy(s, 9, s.width / 2, 200)); const paid = s.credits;
    for (let i = 0; i < 60 * 6 && s.status === 'playing'; i++) { s.players[0].hurt = 1; if (s.challenge) s.challenge.done = true; update(s, STEP, [{}]); }
    assert.equal(s.status, 'hangar'); return { s, earned: s.credits - paid, credits };
  };
  const plain = finish(null), signed = finish('drained'), s = signed.s;
  assert.equal(signed.earned - plain.earned, Math.round(sectorClearBonus(1) * 1.2)); assert.equal(s.contract, null, 'a paid contract is over');
  assert.equal(new Set(s.offers).size, 3); assert(!signContract(s, 'nonsense'));
  s.offers = ['glass', 'silent', 'veterans']; assert(signContract(s, 'glass')); assert(signContract(s, 'glass')); assert.equal(s.contract, null, 'choosing it again tears it up');
  const saved = restoreRun(serializeRun(s, {})).state; assert.deepEqual(saved.offers, s.offers);
  const hull = beginLevel(s, 2).players[0].maxHull; assert.equal(s.offers.length, 0);
  const fly = id => { const state = createCampaign(2); state.contract = id; return beginLevel(state, 2); };
  assert.equal(fly('glass').players[0].maxHull, hull / 2);
  assert.equal(spawnEnemy(fly('veterans'), 1, 300, 200).maxHp.toFixed(3), (spawnEnemy(fly(null), 1, 300, 200).maxHp * 1.35).toFixed(3));
  const silent = fly('silent'); silent.director = null; run(silent, STEP, { bomb: true }); assert(!silent.events.some(e => e.type === 'nova'));
  const dry = fly('drained'); dry.director = null; dry.players[0].shield = 10; run(dry, 8); assert.equal(dry.players[0].shield, 10);
  assert.equal(strikesFor(1), null); assert.equal(strikesFor(1, 'storm').kind, 'lightning');
  assert.equal(createCampaign(2, fly('glass')).contract, 'glass', 'a retry keeps the contract');
});
check('tips wait for their moment and skip what the pilot already does', () => {
  const s = arena(), p = s.players[0], seen = new Set();
  assert.equal(nextHint(s, {}, seen), null, 'nothing at once'); s.time = 3;
  assert.equal(nextHint(s, {}, seen).id, 'fire'); assert.equal(nextHint(s, { fire: true }, seen), null); assert(seen.has('fire'));
  s.bullets.push(round(p.x, p.y - 100)); assert.equal(nextHint(s, {}, seen).id, 'dash'); seen.add('dash');
  p.shield = 0; assert.equal(nextHint(s, {}, seen).id, 'bomb'); p.bombs = 0; assert.equal(nextHint(s, {}, seen), null);
});
check('the daily flight is fixed per day, ends after its sector and keeps a streak', () => {
  const now = Date.UTC(2026, 11, 24, 9), day = dailyFlight(now), levels = new Set();
  assert.deepEqual(dailyFlight(now + 3_600_000), day); assert.notDeepEqual(dailyFlight(now + 86_400_000), day);
  for (let i = 0; i < 40; i++) levels.add(dailyFlight(now + i * 86_400_000).level); assert(levels.size >= 8, 'sectors vary');
  const s = createCampaign(day.level, day, 'easy'), p = s.players[0];
  assert.equal(s.difficulty, 'medium'); assert.equal(s.contract, day.contract); assert.equal(s.primary, day.primary); assert.equal(s.secondary, day.secondary);
  assert.equal(p.power, 2); assert.equal(s.score, 0); assert.deepEqual(s.perks, day.perks);
  s.director.hold = true; s.bossSpawned = true; killEnemy(s, spawnEnemy(s, 9, s.width / 2, 200));
  for (let i = 0; i < 60 * 6 && s.status === 'playing'; i++) { p.hurt = 1; if (s.challenge) s.challenge.done = true; update(s, STEP, [{}]); }
  assert.equal(s.status, 'victory');
  let record = recordDaily(null, 10, 500); assert.deepEqual(record, { day: 10, best: 500, streak: 1 });
  record = recordDaily(record, 10, 400); assert.equal(record.best, 500);
  record = recordDaily(record, 11, 100); assert.deepEqual(record, { day: 11, best: 100, streak: 2 }); assert.equal(recordDaily(record, 14, 1).streak, 1);
});
check('the new flight state survives a save', () => {
  const s = createCampaign(2), p = s.players[0];
  Object.assign(p, { charge: 42, overdrive: 3, dashWait: .5, reserveUsed: true }); s.perks = { optics: 2 }; s.draft = ['phase', 'nova'];
  s.beams = []; const run_ = restoreRun(serializeRun(s, {}));
  assert.equal(run_.state.players[0].charge, 42); assert.equal(run_.state.players[0].overdrive, 3); assert(run_.state.players[0].reserveUsed);
  assert.deepEqual(run_.state.perks, { optics: 2 }); assert.deepEqual(run_.state.draft, ['phase', 'nova']);
});
if (failures) process.exitCode = 1;
