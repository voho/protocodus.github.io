/* The cameras: behind the sled, in the helmet, and the television posts
   along the run that film the title screen and the replay. */
import * as THREE from 'three';
import { lipOf } from './track.js';

const UP = new THREE.Vector3(0, 1, 0);

export function createCameras(track, camera, ground) {
  const pos = new THREE.Vector3(), dir = new THREE.Vector3(), up = new THREE.Vector3();
  const softDir = new THREE.Vector3(0, 0, 1), softUp = new THREE.Vector3(0, 1, 0), look = new THREE.Vector3(), side = new THREE.Vector3();
  let fov = 60, shake = 0, fresh = true, shot = -1, focus = 0;
  const arm = new THREE.Vector3();
  let watching = false;

  // A camera every forty metres, hung over the inside lip of the bend it is in: the slider is
  // never far from one, and no bank or stand comes between.
  const posts = [];
  const add = (s, k, out, high) => {
    const mid = track.centre(s), r = k * (lipOf(k < 0 ? mid.left : mid.right) * 0.85 + out);
    const at = new THREE.Vector3(mid.x - mid.fz * r, 0, mid.z + mid.fx * r);
    at.y = Math.max(ground(at.x, at.z), mid.y) + high;
    posts.push({ s, at });
  };
  // The start is filmed from over the run, clear of the fences: the sprint comes at the lens.
  const down = track.centre(52);
  posts.push({ s: 20, at: new THREE.Vector3(down.x, down.y + 2.4, down.z) });
  for (let s = 120, k = 1; s < 1710; s += 40, k = -k) {
    const bend = track.bend(s);
    add(s, Math.abs(bend) < 0.004 ? k : Math.sign(bend), 0, 2.7);
  }
  // The finish is filmed head on, from over the run-out: the slider comes through the gantry at the lens.
  const over = track.centre(1772);
  posts.push({ s: 1742, at: new THREE.Vector3(over.x, over.y + 2.3, over.z) });
  posts.sort((a, b) => a.s - b.s);

  const neck = { nod: 0, swing: 0, tip: 0, lift: 0 };

  return {
    get shot() { return shot; },
    /* Metres to what a television camera is focused on: the slider. */
    get focus() { return focus; },
    cut() { fresh = true; shot = -1; },
    knock(size) { shake = Math.min(1.4, shake + size); },

    follow(sled, mode, dt, { on = 1, time = 0, head = null } = {}) {
      watching = false;
      /* In the helmet the view goes where the head goes (js/loose.js): it nods, swings and tips with the
         neck. Only the slow part, and a fraction of it: the chatter stays in the picture's rattle. */
      const slow = fresh ? 1 : 1 - Math.exp(-dt * 5), held = head && mode === 'helmet' ? on * on : 0;
      neck.nod += ((head ? head.headDown : 0) * 0.2 * held - neck.nod) * slow;
      neck.swing += ((head ? head.headSide : 0) * 0.12 * held - neck.swing) * slow;
      neck.tip += ((head ? Math.max(-0.1, Math.min(0.1, head.headTurn * 0.2 + head.headSide * 0.18)) : 0) * held - neck.tip) * slow;
      neck.lift += ((head ? head.lift : 0) * 0.6 * held - neck.lift) * slow;
      pos.fromArray(sled.pos); dir.fromArray(sled.dir); up.fromArray(sled.up);
      const quick = fresh ? 1 : 1 - Math.exp(-dt * (mode === 'helmet' ? 26 : 9));
      softDir.lerp(dir, quick).normalize();
      // The view leans with the ice, but less than the sled does, so there is still a horizon.
      side.copy(up).lerp(UP, mode === 'helmet' ? 0.22 : 0.46).normalize();
      softUp.lerp(side, fresh ? 1 : 1 - Math.exp(-dt * 7)).normalize();
      shake *= Math.exp(-dt * 5.5);
      const rattle = shake * 0.05 + (sled.speed / 40) ** 2 * (0.0035 + 0.006 * sled.rub) * on;
      const jx = (Math.sin(time * 71) + Math.sin(time * 113.3)) * rattle, jy = (Math.sin(time * 89) + Math.sin(time * 131.7)) * rattle;
      side.crossVectors(softDir, softUp).normalize();
      if (mode === 'helmet') {
        camera.position.copy(pos).addScaledVector(dir, 0.72).addScaledVector(up, 0.245 + neck.lift)
          .addScaledVector(side, jx * 0.5).addScaledVector(up, jy * 0.5);
        look.copy(camera.position).addScaledVector(softDir, 6).addScaledVector(softUp, -0.24 - neck.nod * 6).addScaledVector(side, neck.swing * 6);
      } else {
        // The start is filmed from close behind the runner's shoulder, low, with the sled beside them;
        // as they get on the camera swings in behind the sled.
        const off = 1 - on * on * (3 - 2 * on);
        const back = 2.55 + sled.speed * 0.006 - 0.15 * off, high = 0.86 + 0.24 * off;
        camera.position.copy(pos).addScaledVector(softDir, -back).addScaledVector(softUp, high)
          .addScaledVector(side, jx - 1.25 * off).addScaledVector(softUp, jy);
        look.copy(pos).addScaledVector(softDir, 6 - 4.6 * off).addScaledVector(softUp, 0.5 + 0.12 * off).addScaledVector(side, -0.1 * off);
      }
      camera.up.copy(softUp);
      if (mode === 'helmet') camera.up.addScaledVector(side, neck.tip);
      camera.lookAt(look);
      const wide = (mode === 'helmet' ? 74 : 56) + Math.min(1, sled.speed / 42) * 20;
      fov += (wide - fov) * (fresh ? 1 : 1 - Math.exp(-dt * 3));
      if (innerWidth < innerHeight) camera.fov = Math.min(100, fov * 1.25); else camera.fov = fov;
      camera.updateProjectionMatrix();
      fresh = false;
    },

    /* From whichever post the sled is nearest to. Returns true on a cut. */
    televise(sled, dt) {
      watching = false;
      pos.fromArray(sled.pos);
      let best = 0;
      posts.forEach((p, i) => { if (Math.abs(p.s - sled.s - 6) < Math.abs(posts[best].s - sled.s - 6)) best = i; });
      const cut = best !== shot;
      shot = best;
      const post = posts[best];
      camera.position.copy(post.at);
      const far = camera.position.distanceTo(pos);
      focus = far;
      const quick = cut ? 1 : 1 - Math.exp(-dt * 40);
      look.lerp(pos, quick);
      camera.up.copy(UP);
      camera.lookAt(look);
      const want = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(2.7 / far)), 9, 64);
      fov += (want - fov) * (cut ? 1 : 1 - Math.exp(-dt * 9));
      camera.fov = fov;
      camera.updateProjectionMatrix();
      fresh = true;
      return cut;
    },

    /* A slider off the sled: go with the body, close enough to see every limb, and keep looking. */
    watch(at, dt) {
      pos.fromArray(at);
      if (!watching) { arm.subVectors(camera.position, pos); watching = true; }
      // The camera keeps its place beside the body and closes in; it does not fall behind and catch up.
      const high = arm.y;
      arm.y = 0;
      const far = arm.length() || 1;
      arm.multiplyScalar((far + (Math.min(Math.max(far, 2.8), 4.0) - far) * (1 - Math.exp(-dt * 6))) / far);
      side.copy(pos).add(arm);
      const floor = Math.max(pos.y + 1.25, ground(side.x, side.z) + 1.1);
      arm.y = high + (floor - pos.y - high) * (1 - Math.exp(-dt * 5));
      camera.position.copy(pos).add(arm);
      look.lerp(pos, 1 - Math.exp(-dt * 16));
      fov += (52 - fov) * (1 - Math.exp(-dt * 5));
      camera.fov = fov;
      camera.updateProjectionMatrix();
      camera.up.lerp(UP, 1 - Math.exp(-dt * 4)).normalize();
      camera.lookAt(look);
      fresh = true;
    },
  };
}
