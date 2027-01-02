/* The cameras: behind the sled, in the helmet, and the television posts
   along the run that film the title screen and the replay. */
import * as THREE from 'three';
import { lipOf } from './track.js';

const UP = new THREE.Vector3(0, 1, 0);

export function createCameras(track, camera, ground) {
  const pos = new THREE.Vector3(), dir = new THREE.Vector3(), up = new THREE.Vector3();
  const softDir = new THREE.Vector3(0, 0, 1), softUp = new THREE.Vector3(0, 1, 0), look = new THREE.Vector3(), side = new THREE.Vector3();
  let fov = 60, shake = 0, fresh = true, shot = -1, focus = 0;

  // A post on the inside of every bend, and along the straights between them.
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
  add(140, -1, 1.8, 2.7);
  // High enough to look over the fences and the heads along them.
  for (const b of track.bends.slice(2)) add(b.from + (b.to - b.from) * 0.55, b.turn < 0 ? 1 : -1, 2.2, 2.7);
  add(648, 1, 1.6, 2.7); add(1420, -1, 1.7, 2.7);
  // The finish is filmed head on, from over the run-out: the slider comes through the gantry at the lens.
  const over = track.centre(1772);
  posts.push({ s: 1742, at: new THREE.Vector3(over.x, over.y + 2.3, over.z) });
  posts.sort((a, b) => a.s - b.s);

  return {
    get shot() { return shot; },
    /* Metres to what a television camera is focused on: the slider. */
    get focus() { return focus; },
    cut() { fresh = true; shot = -1; },
    knock(size) { shake = Math.min(1.4, shake + size); },

    follow(sled, mode, dt, { on = 1, time = 0 } = {}) {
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
        camera.position.copy(pos).addScaledVector(dir, 0.72).addScaledVector(up, 0.245)
          .addScaledVector(side, jx * 0.5).addScaledVector(up, jy * 0.5);
        look.copy(camera.position).addScaledVector(softDir, 6).addScaledVector(softUp, -0.24);
      } else {
        const back = 3.9 - 0.75 * on + sled.speed * 0.006, high = 1.55 - 0.55 * on;
        camera.position.copy(pos).addScaledVector(softDir, -back).addScaledVector(softUp, high)
          .addScaledVector(side, jx + (1 - on) * -0.9).addScaledVector(softUp, jy);
        look.copy(pos).addScaledVector(softDir, 5).addScaledVector(softUp, 0.52);
      }
      camera.up.copy(softUp);
      camera.lookAt(look);
      const wide = (mode === 'helmet' ? 74 : 56) + Math.min(1, sled.speed / 42) * 20;
      fov += (wide - fov) * (fresh ? 1 : 1 - Math.exp(-dt * 3));
      if (innerWidth < innerHeight) camera.fov = Math.min(100, fov * 1.25); else camera.fov = fov;
      camera.updateProjectionMatrix();
      fresh = false;
    },

    /* From whichever post the sled is nearest to. Returns true on a cut. */
    televise(sled, dt) {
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

    /* A slider thrown off the run: stay a few metres behind, and keep looking. */
    watch(at, dt) {
      pos.fromArray(at);
      side.subVectors(camera.position, pos);
      side.y = 0;
      side.setLength(Math.min(Math.max(side.length(), 5.5), 9));
      look.lerp(pos, 1 - Math.exp(-dt * 9));
      camera.position.lerp(side.add(pos).setY(Math.max(pos.y + 2.2, ground(side.x, side.z) + 1.4)), 1 - Math.exp(-dt * 8));
      fov += (46 - fov) * (1 - Math.exp(-dt * 5));
      camera.fov = fov;
      camera.updateProjectionMatrix();
      camera.up.lerp(UP, 1 - Math.exp(-dt * 4)).normalize();
      camera.lookAt(look);
      fresh = true;
    },
  };
}
