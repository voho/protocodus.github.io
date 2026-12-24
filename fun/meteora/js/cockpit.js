/* Meteora — the cockpit round the pilot in the nose view.

   A canopy frame, a coaming with its lamps under the lip, and the side
   consoles, built here from tubes and slabs and lit by the place's own sun
   and sky. The HUD's panels sit over the consoles, where instruments would.

   It answers the ship: it lags a little as the fighter is thrown about, the
   lamps under the coaming go amber for a missile, red for a failing hull
   and gold while the Lantern burns, and the glass cracks as the hull goes. */

import * as THREE from 'three';

// Drawn larger and further off than life, to stay clear of the near plane:
// from one eye point it looks the same.
const SCALE = 2.2;
const LAMPS = { calm: [0.25, 0.6, 1], lantern: [1, 0.62, 0.2], missile: [1, 0.42, 0.05], hull: [1, 0.06, 0.03] };

const mirrored = points => points.map(([x, y, z]) => [-x, y, z]);
const strut = (points, r) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p))), 28, r, 6);

/* A slab with this outline across (x, y) and its front edge at z. */
function slab(outline, z, depth, bevel = 0.012) {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 4 });
  g.translate(0, 0, z);
  return g;
}

/* Cracks running out from a point on the glass: jagged spokes, and a few
   threads across them. */
function cracks(at, size, seed) {
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const p = [], spokes = [];
  for (let i = 0; i < 9; i++) {
    let a = i / 9 * Math.PI * 2 + rnd() * 0.5, x = 0, y = 0;
    const spoke = [[0, 0]], n = 3 + Math.floor(rnd() * 4);
    for (let k = 0; k < n; k++) {
      a += (rnd() - 0.5) * 0.7;
      const l = size * (0.12 + 0.2 * rnd()), nx = x + Math.cos(a) * l, ny = y + Math.sin(a) * l;
      p.push(x, y, 0, nx, ny, 0);
      x = nx; y = ny; spoke.push([x, y]);
    }
    spokes.push(spoke);
  }
  for (let i = 0; i < 9; i++) for (const k of [1, 2]) {
    if (rnd() < 0.35) continue;
    const a = spokes[i][k], b = spokes[(i + 1) % 9][k];
    p.push(a[0], a[1], 0, b[0], b[1], 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xcfe2f5, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false }));
  lines.position.set(...at);
  return lines;
}

export function createCockpit() {
  const root = new THREE.Group();
  root.scale.setScalar(SCALE);
  root.visible = false;
  const frame = new THREE.MeshStandardMaterial({ color: 0x363c44, roughness: 0.5, metalness: 0.55, flatShading: true });
  const trim = new THREE.MeshStandardMaterial({ color: 0x15181c, roughness: 0.85, metalness: 0.1 });
  const lamp = new THREE.MeshBasicMaterial({ color: 0x4099ff });
  const add = (geometry, material) => { const m = new THREE.Mesh(geometry, material); m.frustumCulled = false; root.add(m); return m; };

  // The canopy: the windscreen's bow, the rails it stands on, and the hoop
  // behind the pilot's head.
  const bow = [[0.8, -0.56, -1.36], [0.98, -0.12, -1.18], [1.0, 0.3, -0.94], [0.72, 0.72, -0.62], [0, 0.9, -0.5]];
  const rail = [[0.8, -0.56, -1.36], [1.12, -0.52, -0.9], [1.2, -0.46, -0.3], [1.2, -0.44, 0.3]];
  for (const side of [bow, rail]) {
    const r = side === bow ? 0.036 : 0.06;
    add(strut(side, r), frame); add(strut(mirrored(side), r), frame);
  }
  // The coaming: a hood over the instruments, higher in the middle.
  const top = [[-1.0, -0.62], [-0.62, -0.585], [-0.34, -0.55], [-0.2, -0.525], [0.2, -0.525], [0.34, -0.55], [0.62, -0.585], [1.0, -0.62]];
  add(slab([...top, [1.0, -0.72], [-1.0, -0.72]], -1.42, 0.34), trim);
  add(slab([[-1.0, -0.72], [1.0, -0.72], [1.1, -1.3], [-1.1, -1.3]], -1.3, 0.05), frame);
  // Side consoles, falling away toward the seat.
  for (const s of [-1, 1]) {
    const c = add(new THREE.BoxGeometry(0.34, 0.05, 1.1), trim);
    c.position.set(s * 1.0, -0.72, -0.75); c.rotation.z = s * 0.35;
  }
  // Lamps under the coaming's lip, following it.
  for (let i = 0; i + 1 < top.length; i++) {
    const [x0, y0] = top[i], [x1, y1] = top[i + 1], l = Math.hypot(x1 - x0, y1 - y0);
    const m = add(new THREE.BoxGeometry(l * 0.92, 0.0045, 0.004), lamp);
    m.position.set((x0 + x1) / 2, (y0 + y1) / 2 - 0.022, -1.064); m.rotation.z = Math.atan2(y1 - y0, x1 - x0);
  }
  const glass = [cracks([0.74, 0.36, -1.05], 0.2, 11), cracks([-0.74, -0.16, -1.1], 0.24, 29)];
  for (const g of glass) { g.frustumCulled = false; root.add(g); }

  const sway = new THREE.Vector3(), wish = new THREE.Vector3(), eye = new THREE.Vector3();
  const colour = new THREE.Color(...LAMPS.calm), goal = new THREE.Color();
  let time = 0;
  return {
    root,
    /* Round the eye point `at` of the player's ship `pose` (an Object3D). */
    update(world, pose, at, dt) {
      const p = world.player, a = p.ship.accelLocal, w = p.ship.omega ?? [0, 0, 0], hull = p.hull / p.maxHull;
      time += dt;
      wish.set(-a[0] * 2e-4 + w[1] * 0.012, -a[1] * 2e-4 - w[0] * 0.012, -a[2] * 2e-4).clampLength(0, 0.05);
      sway.lerp(wish, 1 - Math.exp(-dt * 7));
      root.quaternion.copy(pose.quaternion);
      root.position.copy(pose.position).add(eye.set(at[0] + sway.x * SCALE, at[1] + sway.y * SCALE, at[2] + sway.z * SCALE).applyQuaternion(pose.quaternion));
      const inbound = world.weapons.missiles.some(m => m.team === 1 && m.targetId === p.id);
      const state = inbound ? 'missile' : p.lantern.left > 0 ? 'lantern' : hull < 0.3 ? 'hull' : 'calm';
      const beat = state === 'missile' || state === 'hull' ? 0.35 + 0.65 * (Math.sin(time * (state === 'missile' ? 18 : 7)) > 0) : 1;
      colour.lerp(goal.setRGB(...LAMPS[state]), 1 - Math.exp(-dt * 10));
      lamp.color.copy(colour).multiplyScalar(2.2 * beat);
      // What light they throw on the frame.
      frame.emissive.copy(colour).multiplyScalar(state === 'calm' ? 0.012 : 0.02 * beat);
      trim.emissive.copy(frame.emissive);
      glass[0].visible = hull < 0.55; glass[1].visible = hull < 0.28;
    },
  };
}
