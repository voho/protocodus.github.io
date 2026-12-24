/* Meteora — what the pilot has beyond the stick and the trigger.

   Three systems, all the player's own:

     power    the reactor's spare output goes to the guns, the engines or
              the shields, or is shared evenly. Every bias gives with one
              hand and takes with the other (POWER below).
     flares   decoys against homing missiles. Every missile after the
              ship within reach turns for the flares and goes off among
              them; torpedoes, which want bigger game, ignore them.
     lantern  the wing's name for the capacitor behind the cockpit. Kills,
              hits, shot-down torpedoes, bolts that pass close by and
              flying close along a rock charge it; lit, it burns for a few seconds: the guns fire faster,
              hit harder and do not heat, the ship turns quicker and (in
              main.js) time itself seems to slow.

   `retune` is the one place where the ship's numbers are worked out, from
   what the loadout gave it (`p.base`), the upgrades it has picked up in
   Survival (`p.mods`, see upgrades.js), the power setting and the lantern. */

import { forward } from './flight.js';
import { qRotate } from './vec.js';

export const POWER = {
  even: { name: 'Even', rate: 1, cool: 1, regen: 1, delay: 1, speed: 1, lateral: 1, burner: 1 },
  guns: { name: 'Guns', rate: 1.2, cool: 1.5, regen: 0.5, delay: 1, speed: 0.92, lateral: 1, burner: 0.8 },
  engines: { name: 'Engines', rate: 1, cool: 0.7, regen: 0.6, delay: 1, speed: 1.15, lateral: 1.25, burner: 2 },
  shields: { name: 'Shields', rate: 0.88, cool: 0.8, regen: 1.9, delay: 0.7, speed: 0.92, lateral: 1, burner: 0.8 },
};

export const FLARES = { capacity: 6, cooldown: 1.2, life: 2.8, reach: 1500, burst: 6 };
export const LANTERN = {
  full: 100, span: 6,
  hit: 0.7, graze: 3, grazeRange: 14, torpedo: 12, subsystem: 12, killScale: 0.2, killMin: 7, killMax: 30,
  rate: 1.5, damage: 1.3, turn: 1.3,
  // Skimming: this fast, this close to a rock at least so big, charges so much a second.
  skimSpeed: 150, skimGap: 26, skimRock: 7, skim: 6,
};

// Survival's upgrades: what skimming stores, and what flares do to whoever is close.
const STATIC = { fill: 0.8, reach: 600, damage: 50 };
const BACKDRAFT = { damage: 40, blast: 240, push: 5e5, shieldMul: 1, hullMul: 1, rockMul: 0, pierce: 0.3 };

/* What upgrades can change; every entry neutral. */
export const freshMods = () => ({
  rate: 1, damage: 1, cool: 1, pierce: 0, gimbal: 0, speed: 1, lateral: 1, turn: 1, burner: 1,
  shield: 1, regen: 1, delay: 1, hull: 1, armor: 0, charge: 1, span: 0, blast: 1, missileDamage: 1, lockTime: 1,
  twin: 0, arc: 0, leech: 0, mend: 0, ram: 0, secondWind: 0, flares: 0, rearm: 1, salvo: 0,
  drift: 0, static: 0, backdraft: 0,
});

export function fitSystems(p, stats) {
  p.base = {
    flight: stats.flight, gun: stats.gun, shield: stats.shield, hull: stats.hull, armor: stats.armor,
    regen: stats.shieldRegen, delay: stats.shieldDelay,
  };
  p.mods = freshMods();
  p.power = 'even';
  p.flares = { count: FLARES.capacity, max: FLARES.capacity, cool: 0 };
  p.lantern = { charge: 0, left: 0, span: LANTERN.span };
  p.skim = { close: 0, wait: 0, static: 0 };
}

export function retune(p) {
  const B = p.base, M = p.mods, P = POWER[p.power], lit = p.lantern.left > 0;
  const F = B.flight, speed = P.speed * M.speed, lateral = P.lateral * M.lateral, turn = M.turn * (lit ? LANTERN.turn : 1);
  p.ship.stats = {
    ...F,
    accel: { ...F.accel, forward: F.accel.forward * speed, lateral: F.accel.lateral * lateral, boost: F.accel.boost * Math.sqrt(M.burner) },
    fa: { ...F.fa, forwardSpeed: F.fa.forwardSpeed * speed, boostSpeed: F.fa.boostSpeed * speed, strafeSpeed: F.fa.strafeSpeed * lateral },
    rate: F.rate.map(v => v * turn), angAccel: F.angAccel.map(v => v * turn),
    boost: { ...F.boost, capacity: F.boost.capacity * M.burner, regen: F.boost.regen * P.burner * M.burner },
  };
  const G = B.gun;
  p.gun.params = {
    ...G, rate: G.rate * P.rate * M.rate * (lit ? LANTERN.rate : 1), damage: G.damage * M.damage * (lit ? LANTERN.damage : 1),
    heat: lit ? 0 : G.heat, cool: G.cool * P.cool * M.cool, pierce: Math.min(1, G.pierce + M.pierce), gimbal: G.gimbal + M.gimbal,
  };
  p.shieldRegen = B.regen * P.regen * M.regen;
  p.shieldDelay = B.delay * P.delay * M.delay;
  p.armor = Math.min(0.75, B.armor + M.armor);
  // More shield or hull than before arrives charged.
  const shield = B.shield * M.shield, hull = B.hull * M.hull;
  if (shield !== p.maxShield) {
    const more = (shield - p.maxShield) / 4;
    p.quad = p.quad.map(q => Math.max(0, q + more));
    p.maxShield = shield; p.shield = p.quad[0] + p.quad[1] + p.quad[2] + p.quad[3];
  }
  if (hull !== p.maxHull) { p.hull = Math.max(1, p.hull + hull - p.maxHull); p.maxHull = hull; }
  p.flares.max = FLARES.capacity + M.flares;
  p.lantern.span = LANTERN.span + M.span;
}

export function setPower(world, key) {
  const p = world.player;
  // The same key again shares the power out evenly.
  p.power = p.power === key ? 'even' : key;
  retune(p);
  world.events.push({ type: 'power', to: p.power });
}

export function charge(world, amount) {
  const p = world.player, L = p?.lantern;
  if (!L || !p.alive || L.left > 0 || L.charge >= LANTERN.full) return;
  L.charge = Math.min(LANTERN.full, L.charge + amount * p.mods.charge);
  if (L.charge >= LANTERN.full) world.events.push({ type: 'lanternReady' });
}

function light(world) {
  const p = world.player, L = p.lantern;
  if (L.left > 0) return;
  if (L.charge < LANTERN.full) { world.events.push({ type: 'lanternDenied', charge: L.charge }); return; }
  L.charge = 0; L.left = L.span;
  p.gun.heat = 0; p.gun.overheated = false;
  retune(p);
  world.events.push({ type: 'lanternLit', span: L.span, pos: [...p.ship.pos] });
}

function dropFlares(world) {
  const p = world.player, F = p.flares;
  if (F.cool > 0) return;
  if (F.count <= 0) { world.events.push({ type: 'dryFire', weapon: 'flares' }); return; }
  F.count--; F.cool = FLARES.cooldown;
  const fooled = popFlares(world, p);
  if (fooled) charge(world, 6 * fooled);
  if (p.mods.backdraft) {
    world.events.push({ type: 'backdraft', pos: [...p.ship.pos], vel: [...p.ship.vel], radius: BACKDRAFT.blast });
    world.blast({ ...BACKDRAFT, damage: BACKDRAFT.damage * p.mods.backdraft }, p.ship.pos, p.id);
  }
}

/* Any ship's flares: how many missiles fell for them. */
export function popFlares(world, e) {
  const decoys = [];
  for (let k = 0; k < FLARES.burst; k++) {
    const a = k / FLARES.burst * Math.PI * 2;
    const out = qRotate([0, 0, 0], e.ship.q, [Math.cos(a) * 45, Math.sin(a) * 45, 35 + world.rng.range(0, 25)]);
    decoys.push({ alive: true, team: e.team, age: 0, ship: { pos: [...e.ship.pos], vel: e.ship.vel.map((v, i) => v * 0.6 + out[i]) } });
  }
  world.flares.push(...decoys);
  let fooled = 0;
  for (const m of world.weapons.missiles) {
    if (m.targetId !== e.id || m.p.torpedo) continue;
    if (Math.hypot(m.pos[0] - e.ship.pos[0], m.pos[1] - e.ship.pos[1], m.pos[2] - e.ship.pos[2]) > FLARES.reach) continue;
    m.targetId = null; m.decoy = decoys[fooled++ % decoys.length];
  }
  world.events.push({ type: 'decoys', id: e.id, pos: [...e.ship.pos], fooled });
  return fooled;
}

/* A hostile bolt that passes close by and misses, once per bolt. */
function grazes(world) {
  const p = world.player, s = p.ship, reach = p.radius + LANTERN.grazeRange;
  for (const b of world.weapons.bolts) {
    if (b.team !== 1 || b.grazed) continue;
    const x = b.pos[0] - s.pos[0], y = b.pos[1] - s.pos[1], z = b.pos[2] - s.pos[2];
    if (x * x + y * y + z * z > reach * reach) continue;
    // Only once it is on its way out: until then it may still hit.
    if (x * (b.vel[0] - s.vel[0]) + y * (b.vel[1] - s.vel[1]) + z * (b.vel[2] - s.vel[2]) <= 0) continue;
    b.grazed = true;
    world.stats.grazes++;
    charge(world, LANTERN.graze);
    world.events.push({ type: 'graze', pos: [...b.pos] });
  }
}

/* Flying fast along a rock, close enough to scrape the paint. Looked for
   ten times a second. */
function skims(world, dt) {
  const p = world.player, S = p.skim, s = p.ship;
  S.wait -= dt;
  if (S.wait <= 0) {
    S.wait = 0.1;
    S.close = 0;
    if (Math.hypot(...s.vel) > LANTERN.skimSpeed) {
      for (const r of world.field.queryRadius(s.pos, p.radius + LANTERN.skimGap)) {
        if (r.radius < LANTERN.skimRock) continue;
        const gap = Math.hypot(r.pos[0] - s.pos[0], r.pos[1] - s.pos[1], r.pos[2] - s.pos[2]) - r.radius - p.radius;
        S.close = Math.max(S.close, 1 - Math.max(0, gap) / LANTERN.skimGap);
      }
    }
  }
  if (S.close > 0) charge(world, LANTERN.skim * dt);
  if (!p.mods.static) return;
  if (S.close > 0) S.static = Math.min(1, S.static + dt / STATIC.fill);
  if (S.static < 1) return;
  let to = null, near = STATIC.reach;
  for (const e of world.smalls) {
    if (!e.alive || e.team !== 1 || e.folding) continue;
    const d = Math.hypot(e.ship.pos[0] - s.pos[0], e.ship.pos[1] - s.pos[1], e.ship.pos[2] - s.pos[2]);
    if (d < near) { near = d; to = e; }
  }
  if (!to) return;
  S.static = 0;
  world.events.push({ type: 'arc', from: [...s.pos], to: [...to.ship.pos], id: to.id });
  world.damage(to, STATIC.damage * p.mods.static, [...to.ship.pos], null, { sourceId: p.id, sourceTeam: 0 });
}

export function stepSystems(world, input, dt) {
  const p = world.player, L = p.lantern;
  if (input.powerGuns) setPower(world, 'guns');
  if (input.powerEngines) setPower(world, 'engines');
  if (input.powerShields) setPower(world, 'shields');
  if (input.flares) dropFlares(world);
  if (input.lantern) light(world);
  p.flares.cool = Math.max(0, p.flares.cool - dt);
  if (L.left > 0) {
    L.left = Math.max(0, L.left - dt);
    if (L.left === 0) { retune(p); world.events.push({ type: 'lanternOut' }); }
  }
  grazes(world);
  skims(world, dt);
}

export function stepFlares(world, dt) {
  const list = world.flares;
  for (let i = list.length - 1; i >= 0; i--) {
    const f = list[i];
    f.age += dt;
    for (let k = 0; k < 3; k++) { f.ship.vel[k] *= 1 - 0.8 * dt; f.ship.pos[k] += f.ship.vel[k] * dt; }
    if (f.age >= FLARES.life) { f.alive = false; list.splice(i, 1); }
  }
}

/* How a kill was made, when it was made well: { label, share } — the share
   of the kill's worth it adds. */
const nose = [0, 0, 0];
export function styleOf(p, e) {
  const s = p.ship, speed = Math.hypot(...s.vel);
  const d = Math.hypot(e.ship.pos[0] - s.pos[0], e.ship.pos[1] - s.pos[1], e.ship.pos[2] - s.pos[2]);
  if (s.drifting && speed > 60) {
    forward(nose, s);
    if ((nose[0] * s.vel[0] + nose[1] * s.vel[1] + nose[2] * s.vel[2]) / speed < Math.cos(35 * Math.PI / 180)) return { label: 'Drift kill', share: 0.5 };
  }
  if (e.big) return null;
  if (p.hull < p.maxHull * 0.15) return { label: 'By a thread', share: 0.5 };
  if (d < 130) return { label: 'Point blank', share: 0.3 };
  if (d > 1100) return { label: 'Long shot', share: 0.4 };
  return null;
}
