import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame, updateGame, addEntity, placementCheck, hurt, MAP_SIZES, MAP_PROFILES} from '../sim.js';
import {CARGO_DROP, SUPPORT, SUPPORT_IDS, AUTHORITY_CAP, RELAY_INCOME, authorityRate, callSupport, relayGround, relaysHeld, supportStatus, supportTarget, visibleCalls} from '../field.js';
import {encodeGame, decodeGame} from '../save.js';
import {resolveSkirmish} from '../skirmish-setup.js';

const run = (s, seconds) => { for (let i = 0; i < Math.round(seconds * 20); i++) updateGame(s, .05); };
const game = (options = {}) => createGame('FIELD-1', 'normal', {...MAP_SIZES.standard, races: ['organics', 'aiUnity'], aiTeams: [], field: true, ...options});
const at = (s, p) => Math.floor(p.y) * s.width + Math.floor(p.x);
const squad = (s, team, p, count = 3) => Array.from({length: count}, (_, i) => addEntity(s, team, 'unit', team ? 'unityTank' : 'tank', p.x - 1 + i, p.y + 1));

test('every sector gets a mirrored, reachable, buildable-free relay network', () => {
  for (const profile of Object.keys(MAP_PROFILES)) for (const seed of ['R-1', 'R-2']) {
    const s = createGame(seed, 'normal', {...MAP_SIZES.standard, profile, field: true}), {relays} = s.field;
    assert(relays.length >= 3 && relays.length <= 7, `${profile} ${seed}: ${relays.length} relays`);
    assert.equal(new Set(relays.map(r => r.name)).size, relays.length, 'Every relay has its own name');
    const home = s.entities.find(e => e.team === 0 && e.kind === 'unit');
    for (const r of relays) {
      assert.equal(s.regions[at(s, r)], s.regions[at(s, home)], `${profile} ${seed}: ${r.name} can be walked to`);
      assert(relayGround(s, Math.floor(r.x), Math.floor(r.y)));
      if (r.id !== 'relay-centre') assert(relays.some(q => Math.abs(q.x + r.x - s.width) < 1e-9 && Math.abs(q.y + r.y - s.height) < 1e-9), `${r.name} has a mirror`);
    }
  }
  assert.equal(createGame('R-1', 'normal', MAP_SIZES.standard).field, undefined, 'Field command is opt-in');
});

test('a relay is taken by presence, frozen while contested and pays its holder', () => {
  const s = game(), r = s.field.relays[0], tanks = squad(s, 0, r);
  run(s, 2); assert.equal(r.owner, null); assert(r.progress > 0 && r.side === 0);
  run(s, 9); assert.equal(r.owner, 0); assert.equal(r.known[0], 0);
  assert(s.events.some(e => e.kind === 'relay' && e.team === 0));
  assert(s.visible[0][at(s, r)], 'A relay lights its own ground');
  const credits = s.teams[0].credits, spent = s.teams[0].stats.spent, mined = s.teams[0].stats.mined;
  run(s, 1);
  assert(Math.abs(s.teams[0].credits - credits - (s.teams[0].stats.mined - mined) + (s.teams[0].stats.spent - spent) - RELAY_INCOME) < 1e-6, 'Income arrives');
  assert(authorityRate(s, 0) > authorityRate(s, 1) && relaysHeld(s, 0) === 1);
  // Armed forces from both sides on the ring stop the clock. Neither can shoot here.
  for (const e of tanks) e.x = r.x - 2;
  const rival = squad(s, 1, r); for (const e of [...tanks, ...rival]) e.cooldown = 1e6;
  run(s, 1); assert.equal(r.progress, 1); assert.equal(r.owner, 0);
  s.entities = s.entities.filter(e => !tanks.includes(e));
  run(s, 14); assert.equal(r.owner, 1, 'The rival drains it, then claims it');
  assert(s.events.some(e => e.kind === 'relayLost' && e.team === 0));
});

test('an empty relay settles back to its holder and unarmed units never claim one', () => {
  const s = game(), r = s.field.relays[0]; r.owner = r.side = 0; r.progress = .4; r.known = [0, null];
  run(s, 12); assert.equal(r.progress, 1); assert.equal(r.owner, 0);
  const t = game(), q = t.field.relays[0]; addEntity(t, 0, 'unit', 'engineer', q.x, q.y); run(t, 3);
  assert.equal(q.side, null);
});

test('ownership under fog is only what a side has seen', () => {
  const s = game(), r = s.field.relays.at(-1);
  squad(s, 1, r); run(s, 12);
  assert.equal(r.owner, 1); assert.equal(r.known[0], s.visible[0][at(s, r)] ? 1 : null); assert.equal(r.known[1], 1);
  assert(!s.events.some(e => e.team === 0 && /relay/i.test(e.text)), 'A capture out of sight is not reported');
});

test('nothing can be built on a relay pad', () => {
  const s = game(), r = s.field.relays[0]; s.visible[0].fill(1); s.teams[0].credits = 1e4;
  assert.equal(placementCheck(s, 0, 'reactor')(Math.floor(r.x), Math.floor(r.y)).reason, 'Relay ground must stay clear');
});

test('support costs authority, recharges and refuses bad targets', () => {
  const s = game(), core = s.entities.find(e => e.team === 0 && e.type === 'core'), open = {x: core.x + 1.5, y: core.y - 3};
  s.field.teams[0].authority = 0;
  assert.match(callSupport(s, 0, 'sweep', open).reason, /Needs 20 command authority/);
  s.field.teams[0].authority = AUTHORITY_CAP;
  const dark = {x: s.width - core.x, y: s.height - core.y};
  assert.equal(supportTarget(s, 0, 'strike', dark), 'Target unexplored ground');
  for (const id of ['drop', 'repair']) assert.equal(supportTarget(s, 0, id, dark), 'Needs current vision');
  for (const p of [null, {x: -1, y: 3}, {x: NaN, y: 1}, {x: s.width, y: 1}]) assert.equal(callSupport(s, 0, 'sweep', p).ok, false);
  assert.equal(s.field.teams[0].authority, AUTHORITY_CAP, 'A refused call costs nothing');
  assert(callSupport(s, 0, 'sweep', dark).ok); run(s, .3);
  assert(s.visible[0][at(s, dark)], 'A sweep lights unexplored ground');
  assert.match(callSupport(s, 0, 'sweep', dark).reason, /Recharging/);
  run(s, SUPPORT.sweep.duration); assert(!s.visible[0][at(s, dark)], 'and goes dark again');
  assert.equal(callSupport(createGame('F', 'normal'), 0, 'sweep', open).ok, false);
});

test('a strike lands after its warning, spares its own side and earns nobody a rank', () => {
  const s = game(), core = s.entities.find(e => e.team === 0 && e.type === 'core'), p = {x: core.x + 1.5, y: core.y + 7};
  const near = addEntity(s, 1, 'unit', 'unityTank', p.x, p.y), friend = addEntity(s, 0, 'unit', 'tank', p.x + 2, p.y);
  for (const e of [near, friend]) { e.cooldown = 1e6; e.order = {type: 'move', x: e.x, y: e.y}; }
  s.visible.forEach(v => v.fill(1)); s.explored[0].fill(1); s.field.teams[0].authority = AUTHORITY_CAP;
  const hp = near.hp;
  assert(callSupport(s, 0, 'strike', p).ok);
  assert.equal(visibleCalls(s, 1).length, 1, 'The victim sees it coming on ground it watches');
  assert(s.events.some(e => e.team === 1 && e.kind === 'incoming'));
  run(s, SUPPORT.strike.delay - .5); const before = near.hp; assert(before > hp - 100);
  run(s, 1); assert(near.hp <= 0 || near.hp < before - 300); assert.equal(friend.hp, friend.maxHp); assert.equal(friend.kills, 0);
});

test('a call on unwatched ground stays unknown to the other side', () => {
  const s = game(), core = s.entities.find(e => e.team === 0 && e.type === 'core'); s.field.teams[0].authority = AUTHORITY_CAP;
  assert(callSupport(s, 0, 'drop', {x: core.x + 1.5, y: core.y - 3}).ok);
  assert.equal(visibleCalls(s, 1).length, 0); assert(!s.events.some(e => e.team === 1 && ['support', 'incoming'].includes(e.kind)));
  const units = s.entities.filter(e => e.team === 0 && e.kind === 'unit').length;
  run(s, SUPPORT.drop.delay + .1); assert.equal(s.entities.filter(e => e.team === 0 && e.kind === 'unit').length, units + 6);
});

test('the workshop mends units and structures in its circle only', () => {
  const s = game(), core = s.entities.find(e => e.team === 0 && e.type === 'core'), far = s.entities.find(e => e.team === 0 && e.type === 'refinery');
  core.hp = 1000; far.hp = 500; far.x += 0; s.field.teams[0].authority = AUTHORITY_CAP;
  const away = Math.hypot(far.x + 1.5 - core.x - 1.5, far.y + 1.5 - core.y - 1.5) > SUPPORT.repair.radius + 1.5;
  assert(callSupport(s, 0, 'repair', {x: core.x + 1.5, y: core.y + 1.5}).ok); run(s, SUPPORT.repair.duration + .2);
  assert(core.hp > 1000 + core.maxHp * .35); if (away) assert.equal(far.hp, 500);
});

test('field command survives a save at any moment and damaged state is refused', () => {
  const s = game({aiTeams: [0, 1]}); s.field.teams.forEach(t => { t.authority = AUTHORITY_CAP; });
  run(s, 60); const core = s.entities.find(e => e.team === 0 && e.type === 'core');
  s.field.teams[0].authority = AUTHORITY_CAP; s.field.teams[0].ready = {}; assert(callSupport(s, 0, 'strike', {x: core.x, y: core.y}).ok);
  const text = encodeGame(s), loaded = decodeGame(text).game;
  assert.deepEqual(loaded.field, s.field);
  run(s, 30); run(loaded, 30);
  assert.equal(JSON.stringify(loaded.field), JSON.stringify(s.field)); assert.equal(loaded.rng, s.rng); assert.equal(loaded.entities.length, s.entities.length);
  for (const damage of [f => { f.relays[0].owner = 2; }, f => { f.teams[0].authority = 500; }, f => { f.calls[0].id = 'nuke'; }, f => { f.calls[0].at += 99; }, f => { f.teams.pop(); }, f => { f.relays[1].id = f.relays[0].id; }]) {
    const data = JSON.parse(text); damage(data.game.field); assert.throws(() => decodeGame(JSON.stringify(data)));
  }
});

test('commanders contest relays and spend support on what they can see', () => {
  const s = createGame('M-1', 'hard', {...MAP_SIZES.standard, races: ['organics', 'aiUnity'], aiTeams: [0, 1], field: true});
  const calls = []; let events = 0;
  while (s.time < 420 && s.status === 'playing') {
    const vision = s.visible.map(v => v.slice()); updateGame(s, .05);
    for (; events < s.events.length; events++) { const e = s.events[events]; if (e.kind === 'support' && e.status === 'called') calls.push(e), SUPPORT[e.support].sight && assert(vision[e.team][at(s, e)] || s.visible[e.team][at(s, e)], `${e.support} needs vision`); }
  }
  assert(s.events.some(e => e.kind === 'relay' && e.team === 1), 'The rival takes a relay');
  assert(calls.length > 0, 'Support is used');
});

test('skirmish modes choose their own field rules', () => {
  const options = mode => resolveSkirmish('Q', {mode}).options.field;
  assert.equal(options('annihilation'), true); assert.deepEqual(options('relay'), {centre: false}); assert.deepEqual(options('lastLight'), {relays: false});
  const s = createGame('Q', 'normal', {...resolveSkirmish('Q', {mode: 'lastLight', size: 'standard'}).options, mission: 'last-light'});
  assert.equal(s.field.relays.length, 0); assert(SUPPORT_IDS.every(id => supportStatus(s, 0, id)));
});

test('engineers strip wrecks for part of their price until these burn out', () => {
  const s = game(), r = s.field.relays[0];
  const victims = [addEntity(s, 1, 'unit', 'unityTank', r.x, r.y), addEntity(s, 1, 'unit', 'unityRifle', r.x + 1, r.y)];
  const killer = addEntity(s, 0, 'unit', 'tank', r.x - 3, r.y);
  for (const v of victims) hurt(s, v, 1e5, killer);
  updateGame(s, .05);
  assert.equal(s.field.wrecks.length, 1, 'Infantry leaves nothing to salvage');
  assert.equal(s.field.wrecks[0].value, 70);
  assert.doesNotThrow(() => decodeGame(encodeGame(s)));
  const {credits} = s.teams[0];
  run(s, 5); assert.equal(s.teams[0].credits, credits, 'Nobody else can strip it');
  addEntity(s, 0, 'unit', 'engineer', r.x, r.y + 2);
  run(s, 5);
  assert(Math.abs(s.teams[0].credits - credits - 70) < 25 && s.teams[0].credits >= credits + 70);
  assert.equal(s.field.wrecks, undefined);
  assert.equal(s.events.filter(e => e.kind === 'salvage' && e.team === 0 && e.amount === 70).length, 1);
  hurt(s, addEntity(s, 1, 'unit', 'unityTank', r.x + 20 > s.width - 2 ? r.x - 20 : r.x + 20, r.y), 1e5, killer);
  run(s, 101); assert.equal(s.field.wrecks, undefined, 'An unattended wreck burns out');
  const plain = createGame('FIELD-1', 'normal', {...MAP_SIZES.standard, aiTeams: []});
  hurt(plain, addEntity(plain, 1, 'unit', 'tank', 40, 40), 1e5, killer);
  assert.equal(plain.field, undefined);
});

test('lost cargo lies in fair pairs, and the first unit to reach a canister keeps what is inside', () => {
  for (const [name, size] of Object.entries(MAP_SIZES)) {
    const s = createGame('CARGO', 'normal', {...size, field: true}), {cargo, relays} = s.field;
    assert(cargo.length >= 4 && cargo.length % 2 === 0, `${name}: ${cargo.length} canisters`);
    for (const c of cargo) {
      const twin = cargo.find(q => Math.abs(q.x + c.x - s.width) < 1e-9 && Math.abs(q.y + c.y - s.height) < 1e-9);
      assert.equal(twin?.kind, c.kind); assert.equal(s.blocked[at(s, c)], 0); assert(relays.every(r => Math.hypot(r.x - c.x, r.y - c.y) >= 9));
    }
  }
  const s = game(), [supply, crew, signal] = ['credits', 'crew', 'authority'].map(kind => s.field.cargo.find(c => c.kind === kind));
  const flyer = addEntity(s, 0, 'unit', 'gunship', supply.x, supply.y); run(s, 1);
  assert(s.field.cargo.includes(supply) && supply.known[0] && !supply.known[1], 'Aircraft see a canister but cannot open it');
  flyer.x = flyer.y = 5; const credits = s.teams[0].credits, haulers = s.entities.filter(e => e.type === 'harvester'); for (const h of haulers) h.hp = 0;
  const rifle = addEntity(s, 0, 'unit', 'rifle', supply.x, supply.y); run(s, .5);
  assert(s.teams[0].credits - credits >= 400); assert(!s.field.cargo.includes(supply));
  assert(s.events.some(e => e.kind === 'cargo' && e.team === 0) && !s.events.some(e => e.kind === 'cargo' && e.team === 1), 'Only the finder is told');
  const authority = s.field.teams[0].authority; rifle.x = signal.x; rifle.y = signal.y; run(s, .5); assert(s.field.teams[0].authority > authority + 29);
  rifle.x = crew.x; rifle.y = crew.y; const before = s.entities.length; run(s, .5);
  const tank = s.entities.at(-1); assert.equal(s.entities.length, before + 1); assert.equal(tank.type, 'tank'); assert.equal(tank.kills, 5); assert.equal(tank.hp, tank.maxHp);
});

test('a canister opened out of sight stays remembered until its ground is seen again', () => {
  const s = game(), c = s.field.cargo[0], scout = addEntity(s, 0, 'unit', 'scout', c.x, c.y - 6); run(s, .5); assert(c.known[0]);
  scout.hp = 0; run(s, .5); const thief = addEntity(s, 1, 'unit', 'unityRifle', c.x, c.y); run(s, .5);
  assert(c.opened && c.known[0] && !c.known[1]); thief.hp = 0; run(s, .1);
  const copy = decodeGame(encodeGame(s, {x: 20, y: 20, zoom: 8})).game; assert.deepEqual(copy.field.cargo, s.field.cargo);
  addEntity(s, 0, 'unit', 'scout', c.x, c.y - 6); run(s, .5); assert(!s.field.cargo.includes(c));
});

test('fresh cargo comes down on a clock in fair pairs, opens only once it lands, and survives a save', () => {
  const s = game(); s.field.cargo = undefined; delete s.field.cargo; s.time = s.field.nextCheck = 239.9;
  run(s, .5);
  const drop = s.field.cargo; assert.equal(drop.length, 2); assert.equal(drop[0].kind, drop[1].kind);
  assert(Math.abs(drop[0].x + drop[1].x - s.width) < 1e-9 && Math.abs(drop[0].y + drop[1].y - s.height) < 1e-9);
  assert(drop.every(c => c.known[0] && c.known[1] && c.lands > s.time), 'Both sides are told while it falls');
  for (const team of [0, 1]) assert.equal(s.events.filter(e => e.kind === 'cargoDrop' && e.team === team).length, 1);
  assert.deepEqual(decodeGame(encodeGame(s, {x: 20, y: 20, zoom: 8})).game.field, s.field);
  addEntity(s, 0, 'unit', 'scout', drop[0].x, drop[0].y);
  run(s, 5); assert(!drop[0].opened, 'Nothing opens in the air');
  run(s, 8); assert(drop[0].opened); assert(!drop[1].opened);
  // A sector already littered with canisters gets no more.
  s.field.cargo = Array.from({length: CARGO_DROP.most}, (_, i) => ({x: 10.5 + i, y: 10.5, kind: 'credits', known: [false, false]}));
  s.time = s.field.nextCheck = 479.9; run(s, .5); assert(s.field.cargo.length <= CARGO_DROP.most); assert.equal(s.field.drops, 2);
});
