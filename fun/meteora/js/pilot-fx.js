/* Meteora — the light of the pilot's own systems: flares burning out
   behind the ship, salvage pods turning, the lightning of an arc discharge, and the Lantern,
   which wraps the fighter in lamplight for as long as it burns. All of it
   goes into the glow batch. */

import { FLARES } from './pilot-systems.js';
import { LIFE, SALVAGE } from './salvage.js';
import { LANCE } from './lancer.js';
import { STORM } from './storm.js';
import { VORTEX } from './vortex.js';
import { qRotate } from './vec.js';

const ARC_LIFE = 0.28, JOINTS = 9;

export function createPilotFx(glow) {
  const arcs = [], fires = [], rings = [], bolts = [];
  // Lightning far off in the cloud: where it is, and how long it has left.
  const sheet = { x: 0, y: 0, z: 0, left: 0, next: 1 };
  // How far the Lantern's light has come up, 0 to 1.
  let lamp = 0;

  // A jagged bolt between two points, its joints thrown again every frame.
  function lightning(a, b, k, wide = 1) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    let x = a[0], y = a[1], z = a[2];
    for (let i = 1; i <= JOINTS; i++) {
      const t = i / JOINTS, off = i === JOINTS ? 0 : L * 0.05;
      const nx = a[0] + (b[0] - a[0]) * t + (Math.random() - 0.5) * 2 * off;
      const ny = a[1] + (b[1] - a[1]) * t + (Math.random() - 0.5) * 2 * off;
      const nz = a[2] + (b[2] - a[2]) * t + (Math.random() - 0.5) * 2 * off;
      const dx = nx - x, dy = ny - y, dz = nz - z, d = Math.hypot(dx, dy, dz) || 1;
      glow.add((x + nx) / 2, (y + ny) / 2, (z + nz) / 2, 2.2 * wide, 0.35, 0.65, 1, 2.6 * k, dx / d, dy / d, dz / d, d);
      glow.add((x + nx) / 2, (y + ny) / 2, (z + nz) / 2, 0.5 * wide, 0.9, 0.96, 1, 7 * k, dx / d, dy / d, dz / d, d);
      x = nx; y = ny; z = nz;
    }
    glow.add(b[0], b[1], b[2], 14 * k * Math.min(1, wide), 0.4, 0.7, 1, 4 * k);
  }

  // An open Undertow: streaks winding down into a bright throat.
  function whirl(v, time) {
    const open = Math.min(1, (VORTEX.life - v.left) / 0.4), [x, y, z] = v.pos;
    for (let i = 0; i < 90; i++) {
      const u = (time * (0.55 + 0.25 * (i % 5) / 5) + i * 0.618) % 1, r = (14 + 190 * (1 - u) ** 1.6) * open, a = i * 2.4 + 9 * u + time * 2;
      // A disk, a little thick, tipped toward whoever looks.
      const c = Math.cos(a), s = Math.sin(a), lift = Math.sin(i * 7.1) * 0.16 * r, k = Math.min(1, u * 4) * (0.35 + u);
      const px = c * r, py = lift + s * r * 0.45, pz = s * r * 0.9, tx = -s, ty = c * 0.45, tz = c * 0.9, l = Math.hypot(tx, ty, tz);
      glow.add(x + px, y + py, z + pz, 0.7 + 1.1 * (1 - u), 0.55 + 0.45 * u, 0.4 + 0.35 * u, 1, 1.5 * k, tx / l, ty / l, tz / l, 6 + 26 * (1 - u));
    }
    glow.add(x, y, z, 26 * open, 0.55, 0.45, 1, 0.8);
    glow.add(x, y, z, (5 + 7 * (1 - v.left / VORTEX.life)) * open, 1, 0.9, 0.8, 5);
  }

  function storm(world, dt) {
    for (const s of world.storm.strikes) {
      // Gathers: sparks run in to a core that swells.
      const k = 1 - s.left / s.warn, [x, y, z] = s.pos;
      glow.add(x, y, z, 30 + 120 * k, 0.45, 0.4, 1, 0.5 + 0.7 * k);
      glow.add(x, y, z, 5 + 14 * k, 0.8, 0.85, 1, 3 + 6 * k * Math.random());
      for (let i = 0; i < 14; i++) {
        const a = i * 2.4, up = 1 - (2 * i + 1) / 14, flat = Math.sqrt(1 - up * up), r = s.radius * (1 - (k * 2.5 + i * 0.37) % 1);
        const dx = Math.cos(a) * flat, dz = Math.sin(a) * flat;
        glow.add(x + dx * r, y + up * r, z + dz * r, 1, 0.7, 0.75, 1, 5, dx, up, dz, 18);
      }
    }
    for (let i = bolts.length - 1; i >= 0; i--) {
      const b = bolts[i], [x, y, z] = b.pos;
      b.age += dt;
      if (b.age > 0.45) { bolts.splice(i, 1); continue; }
      // Struck twice, the second time fainter.
      // Close by it is held back, so it does not blind.
      const far = Math.hypot(...b.pos.map((c, i) => c - world.player.ship.pos[i]));
      const k = (b.age < 0.16 ? 1 - b.age / 0.2 : Math.max(0, 0.6 - (b.age - 0.16) / 0.48)) * Math.min(1, 0.14 + far / 1100);
      lightning(b.from, b.pos, k, 5); lightning(b.pos, b.to, k, 5);
      for (const f of b.forks) lightning(b.pos, f, k, 1.8);
      glow.add(x, y, z, STORM.radius * 1.4, 0.45, 0.5, 1, 1.1 * k);
    }
    // What a rod carries crawls over the hull, thicker with every charge.
    const p = world.player, n = p.alive ? world.storm.rod?.charge ?? 0 : 0;
    if (n) {
      const [x, y, z] = p.ship.pos, spot = () => { const a = Math.random() * Math.PI * 2, u = Math.random() * 2 - 1, f = Math.sqrt(1 - u * u) * 6; return [x + Math.cos(a) * f, y + u * 3, z + Math.sin(a) * f]; };
      for (let i = 0; i < n; i++) lightning(spot(), spot(), 0.4, 0.07);
      glow.add(x, y, z, 10 + 3 * n, 0.4, 0.5, 1, 0.1 * n);
    }
    sheet.left -= dt; sheet.next -= dt;
    if (sheet.next <= 0) {
      const a = Math.random() * Math.PI * 2, [x, y, z] = world.player.ship.pos;
      sheet.x = x + Math.cos(a) * 6000; sheet.y = y + (Math.random() - 0.4) * 2500; sheet.z = z + Math.sin(a) * 6000;
      sheet.left = 0.35; sheet.next = 0.8 + 3 * Math.random();
    }
    if (sheet.left > 0) glow.add(sheet.x, sheet.y, sheet.z, 1800, 0.5, 0.5, 1, 0.5 * (sheet.left / 0.35) * (0.4 + 0.6 * Math.random()));
  }

  return {
    get lamp() { return lamp; },
    handle(e) {
      if (e.type === 'arc') arcs.push({ from: e.from, to: e.to, age: 0 });
      else if (e.type === 'stormStrike') {
        // Down out of the cloud and on through it.
        const a = Math.random() * Math.PI * 2, d = [Math.cos(a) * 700, 1500, Math.sin(a) * 700];
        bolts.push({ pos: e.pos, from: e.pos.map((c, k) => c + d[k]), to: e.pos.map((c, k) => c - d[k] * 0.7), age: 0,
          forks: [0, 1, 2, 3].map(() => e.pos.map(c => c + (Math.random() - 0.5) * 520)) });
      }
      else if (e.type === 'backdraft') fires.push({ pos: [...e.pos], vel: e.vel, radius: e.radius, age: 0 });
      else if (e.type === 'lanternLit') rings.push({ age: 0 });
    },
    add(world, at, dt) {
      for (const f of world.flares) {
        const k = 1 - f.age / FLARES.life, [x, y, z] = f.ship.pos, flick = 0.75 + 0.5 * Math.random();
        glow.add(x, y, z, 9 * (0.4 + 0.6 * k), 1, 0.55, 0.22, 1.6 * k * flick);
        glow.add(x, y, z, 2.4, 1, 0.9, 0.7, 9 * Math.sqrt(k) * flick);
      }
      // A Lancer's line: thin while it follows, bright once it holds.
      for (const e of world.smalls) {
        const L = e.lance;
        if (!L || L.charge <= 0) continue;
        const [x, y, z] = e.ship.pos, [dx, dy, dz] = L.aim, len = L.reach + 400, held = L.charge < LANCE.hold;
        const k = held ? 1 : 0.25 + 0.35 * (1 - L.charge / LANCE.charge);
        // In pieces, so the near end is sorted and faded where it is.
        for (let i = 0; i < 8; i++) {
          const at = (i + 0.5) / 8 * len;
          glow.add(x + dx * at, y + dy * at, z + dz * at, held ? 0.9 : 0.4, 0.85, 0.4, 1, 3.4 * k, dx, dy, dz, len / 8);
          glow.add(x + dx * at, y + dy * at, z + dz * at, held ? 7 : 3, 0.7, 0.15, 1, 0.5 * k, dx, dy, dz, len / 8);
        }
        glow.add(x + dx * 9, y + dy * 9, z + dz * 9, 3 + 9 * (1 - L.charge / LANCE.charge), 0.85, 0.4, 1, 4 * k);
      }
      for (const s of world.salvage) {
        const c = SALVAGE[s.kind].color, [x, y, z] = s.pos;
        // Blinks as it runs out.
        const k = LIFE - s.age > 5 || Math.sin(s.age * 16) > -0.2 ? 1 : 0.25, a = s.age * 2.6;
        glow.add(x, y, z, 11, c[0], c[1], c[2], 0.5 * k);
        glow.add(x, y, z, 2.6, 0.6 + 0.4 * c[0], 0.6 + 0.4 * c[1], 0.6 + 0.4 * c[2], 5 * k);
        for (let i = 0; i < 3; i++) {
          const b = a + i * Math.PI * 2 / 3, bx = Math.cos(b), bz = Math.sin(b);
          glow.add(x + bx * 6, y + Math.sin(a * 0.7 + i) * 2, z + bz * 6, 0.5, c[0], c[1], c[2], 3.5 * k, -bz, 0, bx, 4);
        }
      }
      // A cache: a gold lamp with rings running out from it, seen from afar.
      if (world.nav?.beacon) {
        const [x, y, z] = world.nav.pos, t = world.time;
        glow.add(x, y, z, 26, 1, 0.68, 0.3, 1.1);
        glow.add(x, y, z, 6, 1, 0.9, 0.65, 6 + 3 * Math.sin(t * 9));
        for (let i = 0; i < 40; i++) {
          const u = (t * 0.45 + (i % 2) / 2) % 1, a = i * Math.PI / 20 + t * 0.3, r = 12 + 95 * u, c = Math.cos(a), s = Math.sin(a), tilt = i % 2 ? 0.35 : -0.35;
          glow.add(x + c * r, y + s * r * tilt, z + s * r, 1.1, 1, 0.75, 0.35, 4 * (1 - u), -s, c * tilt, c, 0.13 * r);
        }
      }
      for (let i = arcs.length - 1; i >= 0; i--) {
        const a = arcs[i];
        a.age += dt;
        if (a.age > ARC_LIFE) { arcs.splice(i, 1); continue; }
        // One that leaves the player's own hull starts next to the camera.
        const own = Math.hypot(...a.from.map((c, k) => c - world.player.ship.pos[k])) < 60;
        lightning(a.from, a.to, 1 - a.age / ARC_LIFE, own ? 0.35 : 1);
      }
      // A backdraft: a shell of burning streaks, thin where the pilot looks through it.
      for (let i = fires.length - 1; i >= 0; i--) {
        const f = fires[i];
        f.age += dt;
        if (f.age > 0.7) { fires.splice(i, 1); continue; }
        const u = f.age / 0.7, r = f.radius * (1 - (1 - u) ** 3), k = (1 - u) ** 1.5;
        for (let j = 0; j < 110; j++) {
          const a = j * 2.4, up = 1 - (2 * j + 1) / 110, flat = Math.sqrt(1 - up * up), dx = Math.cos(a) * flat, dz = Math.sin(a) * flat, d = 12 + r * (0.8 + 0.2 * Math.sin(j * 5.3));
          glow.add(f.pos[0] + f.vel[0] * f.age + dx * d, f.pos[1] + f.vel[1] * f.age + up * d, f.pos[2] + f.vel[2] * f.age + dz * d, 0.9 + 1.6 * u, 1, 0.5 - 0.25 * u, 0.14, 2.6 * k, dx, up, dz, 5 + 16 * (1 - u));
        }
      }
      for (const v of world.vortices) whirl(v, world.time);
      if (world.storm) storm(world, dt);
      // What feeds on the storm: the cloud keeps running down its mast, until it is stunned.
      for (const e of world.larges) {
        if (!e.mast || !e.alive || e.frozen || e.folding) continue;
        const t = (world.time * 0.9 + e.id * 0.37) % 1, k = t < 0.3 ? 1 - t / 0.3 : 0;
        const up = qRotate([0, 0, 0], e.ship.q, [0, 1, 0]), top = e.ship.pos.map((c, i) => c + up[i] * e.radius * 0.5);
        glow.add(top[0], top[1], top[2], 16 + 30 * k, 0.45, 0.5, 1, 0.8 + 2 * k);
        if (k) lightning(top.map((c, i) => c + up[i] * 1400 + (i === 1 ? 0 : 260 * Math.sin(Math.floor(world.time * 0.9) * 2.4 + i))), top, k * 0.7, 3);
      }
      const p = world.player, lit = p?.alive && p.lantern.left > 0;
      lamp += ((lit ? Math.min(1, p.lantern.left / 0.5) : 0) - lamp) * Math.min(1, dt * 8);
      if (!at) return;
      for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i];
        r.age += dt;
        if (r.age > 0.5) { rings.splice(i, 1); continue; }
        const k = 1 - r.age / 0.5;
        glow.add(at.x, at.y, at.z, 20 + 160 * (1 - k * k), 1, 0.78, 0.4, 1.2 * k * k);
      }
      if (lamp > 0.01) {
        const beat = 0.92 + 0.08 * Math.sin(world.time * 22);
        glow.add(at.x, at.y, at.z, 26, 1, 0.68, 0.3, 0.3 * lamp * beat);
        for (let i = 0; i < 6; i++) {
          // Embers drawn out along the way the ship is going.
          const v = p.ship.vel, s = Math.hypot(v[0], v[1], v[2]) || 1, a = world.time * (2 + i * 0.37) + i * 1.7, r = 7 + 3 * Math.sin(a * 0.7 + i);
          const back = -8 + ((world.time * 1.3 + i / 6) % 1) * 22;
          glow.add(at.x - v[0] / s * back + Math.cos(a) * r, at.y - v[1] / s * back + Math.sin(a) * r, at.z - v[2] / s * back + Math.cos(a * 1.3 + i) * r,
            0.11, 1, 0.55, 0.18, 2.2 * lamp, v[0] / s, v[1] / s, v[2] / s, 1.6);
        }
      }
    },
    clear() { arcs.length = 0; fires.length = 0; rings.length = 0; bolts.length = 0; lamp = 0; },
  };
}
