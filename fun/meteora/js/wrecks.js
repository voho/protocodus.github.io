/* Meteora — ships that come apart.

   A destroyed ship breaks into pieces of itself: its nose and its two
   sides for a small craft, three lengths of hull for a large one. Each
   piece is the whole model drawn with everything outside the piece cut
   away in the shader (scars.js), the torn edges white-hot and cooling. The
   pieces drift apart, tumble, trail fire, and burn up: a small one ends in
   a last pop — or against the first rock in its way — a large one is eaten
   from its edges inward.

   They are pictures only: nothing hits them. */

import * as THREE from 'three';
import { cloneMaterial } from './models.js';
import { createCut } from './scars.js';

const MOST = 18;
const inverse = new THREE.Matrix4(), turn = new THREE.Quaternion(), axis = new THREE.Vector3(), at = new THREE.Vector3(), before = [0, 0, 0], now = [0, 0, 0];
const rand = (a, b) => a + (b - a) * Math.random();

/* Where the pieces are cut, in the hull's own frame: [half-space A,
   half-space B, centre], a half-space kept where normal · p > distance. */
function pieces(length, big) {
  const L = length / 2;
  if (big) {
    const a = -L * rand(0.2, 0.4), b = L * rand(0.15, 0.4), t = rand(-0.35, 0.35), u = rand(-0.35, 0.35);
    return [
      [[t, 0, -1, -a], [0, 0, -1, -L * 9], [0, 0, (a - L) / 2]],
      [[-t, 0, 1, a], [u, 0, -1, -b], [0, 0, (a + b) / 2]],
      [[-u, 0, 1, b], [0, 0, 1, -L * 9], [0, 0, (b + L) / 2]],
    ];
  }
  const a = -L * rand(0, 0.35), s = rand(-0.25, 0.25), x = rand(-0.06, 0.06) * L;
  return [
    [[s, 0, -1, -a], [0, 0, -1, -L * 9], [0, 0, (a - L) / 2]],
    [[-s, 0, 1, a], [-1, 0.2, 0, -x], [-L * 0.35, 0, (a + L) / 2]],
    [[-s, 0, 1, a], [1, -0.2, 0, x], [L * 0.35, 0, (a + L) / 2]],
  ];
}

export function createWrecks(scene, fx) {
  const list = [];

  /* `model` is the view's placed model (its scale and pose on it), drawn
     under `root`, the entity's own frame. */
  function piece(root, model, [a, b, centre], vel, spin, life, big, length) {
    const cut = createCut(a, b, length);
    const pivot = new THREE.Group(), body = model.clone(true);
    body.traverse(o => {
      if (!o.isMesh) return;
      const own = material => {
        const c = cloneMaterial(material);
        c.cut = cut;
        c.side = THREE.DoubleSide;
        c.emissiveIntensity = 0;
        return c;
      };
      o.material = Array.isArray(o.material) ? o.material.map(own) : own(o.material);
      o.castShadow = false;
    });
    body.position.sub(at.fromArray(centre));
    pivot.add(body);
    pivot.quaternion.copy(root.quaternion);
    pivot.position.fromArray(centre).applyQuaternion(root.quaternion).add(root.position);
    // Before the torn frame it is cut in: the hull's, not the pivot's.
    const w = { pivot, cut, centre, vel, spin, axis: new THREE.Vector3().randomDirection(), age: 0, life, big, length, smoke: Math.random() };
    scene.add(pivot);
    list.push(w);
  }

  function drop(i) { scene.remove(list[i].pivot); list.splice(i, 1); }

  return {
    get count() { return list.length; },
    /* Break up a view whose entity has died. */
    add(view, e) {
      const model = view.root.children[0];
      if (!model || view.placeholder || !view.model || view.model.startsWith('rock:')) return;
      const length = view.hp.length || e.radius * 2, big = !!e.big;
      while (list.length > MOST - 3) drop(0);
      for (const part of pieces(length, big)) {
        const out = at.fromArray(part[2]).applyQuaternion(view.root.quaternion).normalize(), v = big ? rand(5, 11) : rand(9, 22);
        const vel = e.ship.vel.map((x, k) => x * (big ? 1 : 0.92) + out.getComponent(k) * v + rand(-3, 3));
        piece(view.root, model, part, vel, big ? rand(0.03, 0.1) : rand(1.2, 3.6), big ? rand(9, 12) : rand(2.2, 4.2), big, length);
      }
    },
    update(dt, field) {
      for (let i = list.length - 1; i >= 0; i--) {
        const w = list[i], p = w.pivot.position;
        w.age += dt;
        before[0] = p.x; before[1] = p.y; before[2] = p.z;
        for (let k = 0; k < 3; k++) now[k] = before[k] + w.vel[k] * dt;
        const struck = !w.big && dt > 0 && field.sweepSphere(before, now, 1.5);
        if (w.age >= w.life || struck) {
          if (!w.big) fx.pop(before, w.vel);
          drop(i);
          continue;
        }
        p.fromArray(now);
        w.pivot.quaternion.premultiply(turn.setFromAxisAngle(w.axis, w.spin * dt));
        w.pivot.updateMatrix();
        w.cut.uToHull.value.makeTranslation(w.centre[0], w.centre[1], w.centre[2]).multiply(inverse.copy(w.pivot.matrix).invert());
        const t = w.age / w.life;
        w.cut.uTorn.value.set(Math.exp(-w.age / (w.big ? 5 : 1.6)), w.big ? Math.max(0, (t - 0.45) / 0.55) : Math.max(0, (t - 0.7) / 0.3) * 0.6);
        w.smoke += dt * (w.big ? 7 : 26);
        while (w.smoke >= 1) {
          w.smoke -= 1;
          axis.randomDirection().multiplyScalar(w.big ? w.length * 0.09 : 1).add(p);
          fx.smoulder([axis.x, axis.y, axis.z], w.vel, w.big ? w.length * 0.03 : 0.9, 1.5 * (1 - t));
        }
        if (w.big && Math.random() < dt * 1.2 * (1 - t)) {
          axis.randomDirection().multiplyScalar(w.length * 0.12).add(p);
          fx.blast([axis.x, axis.y, axis.z], w.vel);
        }
      }
    },
    /* One piece of a model, for the renderer to get ready on (warmup.js). */
    sample(model) {
      const body = model.clone(true), cut = createCut([0, 0, 1, 0], [0, 0, 1, -1e6], 1);
      body.traverse(o => {
        if (!o.isMesh) return;
        const own = m => { const c = cloneMaterial(m); c.cut = cut; c.side = THREE.DoubleSide; return c; };
        o.material = Array.isArray(o.material) ? o.material.map(own) : own(o.material);
      });
      return body;
    },
    clear() { while (list.length) drop(0); },
  };
}
