import * as THREE from 'three';
import { models } from './models.js';

// The suspension crossing to Lìm Mông is widened for the stage. Its two
// portals sit over the existing parapets, outside both wheel tracks.
export function bridge(c, set) {
  const { route } = c, d = route.brook.distance, p = route.sample(d);
  const parapet = set.repeated('parapet', 620);
  const deck = set.frame(p.x, p.y, p.z, -p.heading);
  const span = 6.8, curb = p.width / 2 + .55;
  for (const end of [-span, span]) deck.at(0, p.grade * end, -end).model(models.tower);

  for (const side of [-1, 1]) {
    const { x, z } = c.at(d, side * curb);
    parapet(x, p.y, z, Math.PI / 2 - p.heading + (side > 0 ? Math.PI : 0), { roll: side * -Math.atan(p.grade) });
    for (let l = -span; l <= span; l += .85) {
      const at = c.at(d + l, side * (route.sample(d + l).width / 2 + .55));
      route.obstacles.push({ x: at.x, z: at.z, radius: .3 });
      c.reservations.push({ x: at.x, z: at.z, sx: .9, sz: .9 });
    }

    // One suspender over each intermediate railing post. The constant
    // load along the deck gives the main cable its parabolic profile.
    const wire = (l) => [side * curb, 4.12 + 3.09 * (l / span) ** 2 + l * p.grade, -l];
    for (let k = 1; k <= 28; k++) {
      const l = span * (k / 14 - 1), a = wire(l);
      deck.rod('metal', 0x4c4940, wire(l - span / 14), a, .065, .065, 6);
      if (k % 4 === 0 && k < 28) {
        deck.rod('metal', 0x716b62, [a[0], .52 + l * p.grade, -l], a, .028, .028, 5);
        deck.box('metal', 0xa99985, a[0], a[1] - .07, -l, .18, .32, .16, 300);
      }
    }
    for (const s of [-1, 1]) {
      // Splay the stays towards the banks, away from the turn on each end.
      const anchor = c.at(d + s * 17, side * 7.1);
      const dx = anchor.x - p.x, dz = anchor.z - p.z;
      const u = dx * deck.cos - dz * deck.sin, v = dz * deck.cos + dx * deck.sin;
      const foot = [u, anchor.y - p.y + .08, v];
      deck.rod('metal', 0x4c4940, wire(s * span), foot, .075, .075, 7);
      deck.box('lime', 0xaeaa9d, u, foot[1] - .54, v, .88, 1.17, 1.18);
      deck.rod('metal', 0x87827a, foot, [u, foot[1] + .14, v], .16, .155, 8);
    }
  }

  const trough = set.repeated('trough', 520);
  for (const [at, scale] of [[15, 1], [24.5, .82], [-13, .92]]) {
    const stations = route.brook.stations, i = stations.findIndex((q) => q.l <= at);
    const a = stations[i], b = stations[i + 1], yaw = Math.atan2(a.z - b.z, b.x - a.x);
    trough(a.x, a.y, a.z, yaw, { scale });
    waterWheel(c, set, a, scale, yaw);
  }
}

// Only the paddles, cups and spokes turn. Keep the axle centred on the
// two bamboo tripods. The +X direction of the wheel points downstream.
function waterWheel(c, set, a, scale, yaw) {
  const mounting = new THREE.Group(), wheel = new THREE.Group();
  mounting.position.set(a.x, a.y + 2.4 * scale, a.z);
  mounting.scale.setScalar(scale);
  mounting.rotation.y = yaw;
  for (const { geometry, finish } of models.wheel) {
    const mesh = new THREE.Mesh(geometry, set.material(finish));
    mesh.position.y = -2.4;
    mesh.userData.range = 520;
    wheel.add(mesh);
  }
  mounting.add(wheel);
  c.root.add(mounting);
  c.animations.push((time) => {
    wheel.rotation.z = time * .69 / (2.9 * scale);
    wheel.updateMatrixWorld(true);
  });
}
