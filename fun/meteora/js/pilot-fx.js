/* Meteora — the light of the pilot's own systems: flares burning out
   behind the ship, salvage pods turning, the lightning of an arc discharge, and the Lantern,
   which wraps the fighter in lamplight for as long as it burns. All of it
   goes into the glow batch. */

import { FLARES } from './pilot-systems.js';
import { LIFE, SALVAGE } from './salvage.js';
import { LANCE } from './lancer.js';

const ARC_LIFE = 0.28, JOINTS = 9;

export function createPilotFx(glow) {
  const arcs = [], rings = [];
  // How far the Lantern's light has come up, 0 to 1.
  let lamp = 0;

  // A jagged bolt between two points, its joints thrown again every frame.
  function lightning(a, b, k) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    let x = a[0], y = a[1], z = a[2];
    for (let i = 1; i <= JOINTS; i++) {
      const t = i / JOINTS, off = i === JOINTS ? 0 : L * 0.05;
      const nx = a[0] + (b[0] - a[0]) * t + (Math.random() - 0.5) * 2 * off;
      const ny = a[1] + (b[1] - a[1]) * t + (Math.random() - 0.5) * 2 * off;
      const nz = a[2] + (b[2] - a[2]) * t + (Math.random() - 0.5) * 2 * off;
      const dx = nx - x, dy = ny - y, dz = nz - z, d = Math.hypot(dx, dy, dz) || 1;
      glow.add((x + nx) / 2, (y + ny) / 2, (z + nz) / 2, 2.2, 0.35, 0.65, 1, 2.6 * k, dx / d, dy / d, dz / d, d);
      glow.add((x + nx) / 2, (y + ny) / 2, (z + nz) / 2, 0.5, 0.9, 0.96, 1, 7 * k, dx / d, dy / d, dz / d, d);
      x = nx; y = ny; z = nz;
    }
    glow.add(b[0], b[1], b[2], 14 * k, 0.4, 0.7, 1, 4 * k);
  }

  return {
    get lamp() { return lamp; },
    handle(e) {
      if (e.type === 'arc') arcs.push({ from: e.from, to: e.to, age: 0 });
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
          glow.add(x + dx * at, y + dy * at, z + dz * at, held ? 0.5 : 0.28, 0.8, 0.25, 1, 2.6 * k, dx, dy, dz, len / 8);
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
      for (let i = arcs.length - 1; i >= 0; i--) {
        const a = arcs[i];
        a.age += dt;
        if (a.age > ARC_LIFE) { arcs.splice(i, 1); continue; }
        lightning(a.from, a.to, 1 - a.age / ARC_LIFE);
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
    clear() { arcs.length = 0; rings.length = 0; lamp = 0; },
  };
}
