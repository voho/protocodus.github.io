// Orcs with a trade. They join the ordinary crossbow sentries from the fourth
// castle plans onward, and each one asks for a different kind of shot:
//   shield    a tower shield takes the first blow meant for its bearer
//   shaman    holds a ward that burns up shots; wear it down, burst it with
//             frost, or bring the floor down underneath it
//   bomber    lobs fire pots at the catapult that fired last
//   warlord   two layers of plate, and the sentries reload faster around him
//   sapper    leaves the fort and runs at the catapult with a lit powder keg.
//             He is not one of the defenders to beat, only a danger on its way
export const ROLES = ['shield', 'shaman', 'bomber', 'warlord'];
export const WARD_RADIUS = 88;
const WARD_STRENGTH = 3, WARD_RECOVERY = 10;
const SAPPER_SPEED = 50, SAPPER_BOUNTY = 10;
// The last few orcs give up in a ruined fort, one after another. The less of it
// is left, the more of them lose heart.
const RUIN = 50, RUBBLE = 75, NERVE = 4.5;
const WINDUP = 1.15, POT_RADIUS = 8, GRAVITY = 680;
const armor = { shield: 1, warlord: 2 };
// How much of a ward each shot wears away. Anything unlisted breaks it.
const wear = { 'small-stone': 1, stone: 1, 'big-stone': 2, 'scatter-shot': 2 };

export function rollGarrison(difficulty, random) {
  const n = (low, high) => low + Math.floor(random() * (high - low + 1));
  if (difficulty === 'small') return random() < 0.5 ? { shield: 1 } : { bomber: 1 };
  if (difficulty === 'medium') return { shield: n(1, 2), shaman: n(0, 1), bomber: 1, warlord: random() < 0.3 ? 1 : 0, sapper: n(0, 1), balloon: random() < 0.35 ? 1 : 0 };
  return { shield: n(2, 3), shaman: n(1, 2), bomber: n(1, 2), warlord: 1, sapper: n(1, 2), ogre: random() < 0.35 ? 1 : 0, balloon: random() < 0.4 ? 1 : 0 };
}

export const garrisonCost = (garrison = {}) => 10 * (garrison.shield || 0) + 35 * (garrison.shaman || 0) +
  15 * (garrison.bomber || 0) + 10 * (garrison.sapper || 0) + 70 * (garrison.ogre || 0) + 40 * (garrison.warlord || 0);

// Hand the trades to orcs whose post suits them.
export function assignRoles(sim, garrison, random) {
  const ward = sim.level.sections[0];
  const free = Array.from(sim.guards, (guard, index) => ({ guard, index, height: ward.base - guard.y, luck: random() }));
  const openSky = ({ guard }) => {
    for (const e of sim.entities.values()) {
      if (e.kind === 'block' && e.y < guard.y - 12 && Math.abs(e.x - guard.x) < e.width / 2 + 9) return false;
    }
    return true;
  };
  for (const pot of free) pot.open = openSky(pot);
  const fit = {
    warlord: (p) => p.height + (p.guard.exterior ? -900 : 0),
    bomber: (p) => (p.open ? 900 : 0) + (p.guard.exterior ? 0 : 60) + p.luck * 200,
    shaman: (p) => (p.guard.exterior ? -900 : 0) - Math.abs(p.guard.x - ward.center) - Math.abs(p.height - ward.storey * 2) + p.luck * 120,
    shield: (p) => (p.index === 0 ? 300 : 0) + p.luck * 200,
  };
  for (const role of ['warlord', 'bomber', 'shaman', 'shield']) {
    for (let n = garrison[role] || 0; n > 0 && free.length; n--) {
      free.sort((a, b) => fit[role](b) - fit[role](a));
      const { guard } = free.shift();
      guard.role = role;
      if (armor[role]) guard.armor = armor[role];
      if (role === 'shaman') guard.ward = { strength: WARD_STRENGTH, up: true, raisedAt: -1, hitAt: -9, returnsAt: Infinity };
      if (role === 'bomber') guard.nextThrow = 3.2 + random() * 2.5;
    }
  }
}

export function createGarrison(sim) {
  const pots = sim.firePots = [];
  const sappers = sim.sappers = [];
  let waiting = sim.level.garrison?.sapper || 0, nextSapper = 9;
  let randomState = (sim.seed ^ 0x6d2b79f5) >>> 0;
  function random() {
    randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
    return randomState / 4294967296;
  }
  const able = (guard) => sim.time >= (guard.frozenUntil || 0);
  const fighting = (guard) => guard.yieldedAt === undefined;

  // Nobody yields while a warlord is there to see it. An ogre never does.
  function loseHeart() {
    if (sim.level.version < 4 || sim.time - sim.lastFaint < NERVE) return;
    const { destruction } = sim.stats, few = Math.max(1, Math.floor(sim.orcsTotal / (destruction < RUBBLE ? 6 : 3)));
    if (destruction < RUIN || sim.orcsRemaining - (sim.ogre?.health > 0) > few) return;
    const band = Array.from(sim.guards).filter(fighting);
    if (band.some(({ role }) => role === 'warlord')) return;
    const guard = band.find((orc) => able(orc) && orc.body.speed < 0.6);
    if (!guard) return;
    guard.yieldedAt = sim.time;
    guard.windupAt = undefined;
    if (guard.ward?.up) breakWard(guard);
    const { x, y } = guard.body.position;
    sim.fell({ type: 'yield', x, y, strength: 0.6, id: guard.id, role: guard.role });
  }

  function breakWard(shaman) {
    const { ward } = shaman;
    ward.up = false;
    ward.returnsAt = sim.time + WARD_RECOVERY;
    sim.emit('ward-break', shaman, 0.9).radius = WARD_RADIUS;
  }
  function wearWard(shaman, amount, point) {
    const { ward } = shaman;
    ward.strength -= amount;
    ward.hitAt = sim.time;
    ward.hitAngle = Math.atan2(point.y - shaman.body.position.y, point.x - shaman.body.position.x);
    if (ward.strength <= 0) breakWard(shaman);
    else sim.emit('ward-hit', shaman, 0.6, point);
  }

  // The ward covering a point, unless the origin already lies inside it.
  function wardOver(point, origin) {
    for (const shaman of sim.guards) {
      if (!shaman.ward?.up) continue;
      const { x, y } = shaman.body.position;
      if (Math.hypot(point.x - x, point.y - y) < WARD_RADIUS && Math.hypot(origin.x - x, origin.y - y) >= WARD_RADIUS)
        return shaman;
    }
  }

  function guardWards() {
    // A ward feeds on the courage of the band. With no warrior left it dies,
    // so a siege never ends in a hunt for shamans behind their domes.
    const company = Array.from(sim.guards).some((guard) => !guard.ward && fighting(guard));
    for (const shaman of sim.guards) {
      const { ward } = shaman;
      if (!ward) continue;
      if (!company) {
        if (ward.up) breakWard(shaman);
        continue;
      }
      if (!ward.up) {
        if (sim.time >= ward.returnsAt && fighting(shaman) && able(shaman) && shaman.body.speed < 0.6) {
          Object.assign(ward, { up: true, strength: WARD_STRENGTH, raisedAt: sim.time });
          sim.emit('ward-raise', shaman, 0.6).radius = WARD_RADIUS;
        }
        continue;
      }
      const { x, y } = shaman.body.position;
      for (const shot of sim.projectiles) {
        const p = shot.body.position, prev = shot.body.positionPrev;
        if (Math.hypot(p.x - x, p.y - y) >= WARD_RADIUS) continue;
        // Shots already within when the ward rose, or rubble rolling about in
        // the room, are none of its business.
        if (shot.wardPass === shaman.id || shot.lastImpact >= 0 && shot.body.speed < 3) continue;
        const from = Math.hypot(prev.x - x, prev.y - y);
        if (from < WARD_RADIUS && sim.time - shot.born > 0.05) { shot.wardPass = shaman.id; continue; }
        const point = { x: p.x, y: p.y };
        if (shot.frostRadius || shot.blast || shot.flameRadius || shot.implosionRadius) {
          sim.explode(shot);
          if (ward.up) wearWard(shaman, WARD_STRENGTH, point);
        } else {
          const force = wear[shot.material] ?? 1;
          // A heavy stone carries on through the last thread of a ward.
          if (force > ward.strength) shot.wardPass = shaman.id;
          else sim.disintegrate(shot, 'ward-burn', point);
          wearWard(shaman, force, point);
        }
        if (!ward.up) break;
      }
    }
  }

  function throwPot(guard) {
    const from = { x: guard.body.position.x, y: guard.body.position.y - 22 };
    lob(from, guard.targetSide);
    guard.threwAt = sim.time;
    guard.windupAt = undefined;
    guard.nextThrow = sim.time + 8.2 + random() * 3;
    sim.emit('pot-throw', guard, 0.6, from);
  }

  function lob(from, side, boulder = false) {
    const sling = sim.level.catapults[side];
    const away = sling.x < from.x ? -1 : 1;
    const hit = random() < 0.66;
    // The sling hangs in front of the machine. Aim at the middle of its frame.
    const target = { x: sling.x + away * 62 + (hit ? (random() - 0.5) * 40 : -away * (95 + random() * 60)), y: sim.level.sections[0] && 372 };
    const flight = 1.45 + Math.abs(target.x - from.x) / 620;
    pots.push({
      x: from.x, y: from.y, side, born: sim.time, spin: away,
      vx: (target.x - from.x) / flight,
      vy: (target.y - from.y) / flight - 0.5 * GRAVITY * flight,
      hit, boulder,
    });
  }

  function bombard() {
    for (const guard of sim.guards) {
      if (guard.role !== 'bomber' || !fighting(guard)) continue;
      if (!able(guard) || guard.body.speed > 1.4 || Math.abs(guard.body.angle) > 0.5) {
        guard.windupAt = undefined;
        guard.nextThrow = Math.max(guard.nextThrow, sim.time + 1.5);
        continue;
      }
      if (guard.windupAt !== undefined) {
        if (sim.time >= guard.windupAt + WINDUP) throwPot(guard);
      } else if (sim.time >= guard.nextThrow) {
        const other = sim.lastFired === 'left' ? 'right' : 'left';
        guard.targetSide = sim.engines[sim.lastFired].hull > 0 ? sim.lastFired : other;
        if (sim.engines[guard.targetSide].hull <= 0) { guard.nextThrow = Infinity; continue; }
        guard.windupAt = sim.time;
        guard.gunAngle = guard.targetSide === 'left' ? Math.PI : 0;
        sim.emit('pot-windup', guard, 0.4);
      }
    }
  }

  function burst(index, radius = 62) {
    const [pot] = pots.splice(index, 1);
    if (pot.boulder) sim.events.push({ type: 'fracture', x: pot.x, y: pot.y, material: 'stone', strength: 0.9 });
    else sim.events.push({ type: 'explosion', x: pot.x, y: pot.y, radius, material: 'fire-pot', strength: 0.45 });
    return pot;
  }

  function advancePots(dt) {
    for (let i = pots.length - 1; i >= 0; i--) {
      const pot = pots[i];
      pot.vy += GRAVITY * dt;
      pot.x += pot.vx * dt;
      pot.y += pot.vy * dt;
      let stopped = false;
      for (const shot of sim.projectiles) {
        const p = shot.body.position;
        if (Math.hypot(p.x - pot.x, p.y - pot.y) > shot.radius + POT_RADIUS + 7) continue;
        burst(i);
        sim.events.push({ type: 'feat', feat: 'intercept', x: pot.x, y: pot.y, strength: 0.7 });
        stopped = true;
        break;
      }
      if (stopped) continue;
      const sling = sim.level.catapults[pot.side], away = pot.side === 'left' ? -1 : 1;
      const struck = pot.vy > 0 && pot.y > 318 && Math.abs(pot.x - (sling.x + away * 62)) < 74;
      if (struck) { burst(i); sim.damageEngine(pot.side); }
      else if (pot.y >= sim.terrainHeight(pot.x) - POT_RADIUS) burst(i);
      else if (sim.time - pot.born > 8) pots.splice(i, 1);
    }
  }

  function sendSapper() {
    const other = sim.lastFired === 'left' ? 'right' : 'left';
    const side = sim.engines[sim.lastFired].hull > 0 ? sim.lastFired : other;
    const keep = sim.level.sections[0], x = side === 'left' ? keep.left + 12 : keep.right - 12;
    const sapper = { x, y: sim.terrainHeight(x), start: x, side, dir: side === 'left' ? -1 : 1, born: sim.time, frozenUntil: 0,
      goal: sim.level.catapults[side].x + (side === 'left' ? -20 : 20) };
    sappers.push(sapper);
    waiting--;
    nextSapper = sim.time + 15 + random() * 7;
    sim.events.push({ type: 'sapper-run', x, y: sapper.y - 16, strength: 0.7 });
  }

  function advanceSappers(dt) {
    for (const sapper of sappers.slice()) {
      const { side } = sapper, chest = { x: sapper.x, y: sapper.y - 20 };
      // He hops over a spent stone in the grass; only one still flying or rolling floors him.
      for (const { radius, body: { position: p, speed } } of sim.projectiles)
        if (speed > 1 && Math.hypot(p.x - chest.x, p.y - chest.y) < radius + 17) sapper.hit = true;
      if (sapper.hit) {
        sappers.splice(sappers.indexOf(sapper), 1);
        sim.events.push({ type: 'faint', ...chest, material: 'orc', strength: 0.6, id: Math.round(sapper.start), role: 'sapper',
          frozen: false, vx: sapper.dir * -60, vy: -90, angle: 0, gunAngle: side === 'left' ? Math.PI : 0 });
        sim.events.push({ type: 'feat', feat: 'sapper', gold: sim.refund(SAPPER_BOUNTY), ...chest, strength: 0.7 });
        // His keg is real powder. Close to the walls it does your work for you.
        sim.explode(sim.add('barrel', 'barrel', chest.x, chest.y - 14, 24, 32, 'powder'));
      } else if ((sapper.goal - sapper.x) * sapper.dir <= 0) {
        sappers.splice(sappers.indexOf(sapper), 1);
        sim.events.push({ type: 'explosion', ...chest, radius: 95, material: 'barrel', strength: 0.8 });
        sim.damageEngine(side);
        sim.damageEngine(side);
      } else if (sim.time >= sapper.frozenUntil) {
        sapper.x += sapper.dir * SAPPER_SPEED * dt;
        sapper.y = sim.terrainHeight(sapper.x);
      }
    }
  }

  return {
    lob,
    wardOver,
    able,
    // Every blast from outside also strains the wards it washes over.
    absorbBlast(origin, radius) {
      for (const shaman of sim.guards) {
        if (!shaman.ward?.up) continue;
        const { x, y } = shaman.body.position, gap = Math.hypot(origin.x - x, origin.y - y) - WARD_RADIUS;
        if (gap > 0 && gap < radius * 0.6) wearWard(shaman, 2, origin);
      }
      for (const sapper of sappers) if (Math.hypot(sapper.x - origin.x, sapper.y - 16 - origin.y) < radius * 0.8) sapper.hit = true;
      for (let i = pots.length - 1; i >= 0; i--)
        if (Math.hypot(pots[i].x - origin.x, pots[i].y - origin.y) < radius) burst(i);
    },
    freeze(origin, radius, until) {
      for (const sapper of sappers)
        if (Math.hypot(sapper.x - origin.x, sapper.y - 16 - origin.y) < radius) Object.assign(sapper, { frozenAt: sim.time, frozenUntil: until });
    },
    breakWards(origin, radius) {
      for (const shaman of sim.guards) {
        const { x, y } = shaman.body.position;
        if (shaman.ward?.up && Math.hypot(origin.x - x, origin.y - y) < WARD_RADIUS + radius) breakWard(shaman);
      }
    },
    update(dt) {
      guardWards();
      if (sim.orcsRemaining && !sim.lost) {
        loseHeart();
        bombard();
        if (waiting && sim.time >= nextSapper) sendSapper();
        advanceSappers(dt);
      }
      if (pots.length) advancePots(dt);
    },
  };
}
