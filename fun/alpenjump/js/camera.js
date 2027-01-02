/* The cameras: inside the helmet, behind the jumper, and the television
   posts down the hill that film the title and the replay. */
import * as THREE from 'three';
import { inrunAt, hillY, hillSlope, hillHalf, xAtMark, INRUN, HILL } from './model.js';

const UP = new THREE.Vector3(0, 1, 0);

export function createCameras(camera) {
  const eye = new THREE.Vector3(), way = new THREE.Vector3(1, 0, 0), right = new THREE.Vector3(), up = new THREE.Vector3(), aim = new THREE.Vector3(), at = new THREE.Vector3();
  const soft = new THREE.Vector3(), spin = new THREE.Quaternion();
  let fresh = true, pitch = 0, roll = 0, fov = 70, kick = 0, shot = -1, weight = 0;

  // Television: [where the jumper is when the shot starts, the post, lens]
  const S = HILL.scale;
  const beside = (part, k, high, out = 4) => { const x = xAtMark(part * HILL.hs); return new THREE.Vector3(x, hillY(x) + high, k * (hillHalf(x) + out)); };
  const top = inrunAt(INRUN.gate);
  const posts = [
    { from: -1e9, at: new THREE.Vector3(top.x + 30, top.y - 15.5, 4.2), lens: 38 },
    { from: -42 * S, at: new THREE.Vector3(9, 3.2, 7.5), lens: 40 },
    { from: 4, at: beside(0.29, -1, 9, 10), lens: 30 },
    { from: xAtMark(0.5 * HILL.hs), at: beside(0.77, 1, 3, 2), lens: 24 },
    { from: xAtMark(0.9 * HILL.hs), at: new THREE.Vector3(430 * S, hillY(430 * S) + 2.2, -7), lens: 15 },
  ];

  return {
    cut() { fresh = true; shot = -1; },
    knock(size) { kick = Math.min(1.5, kick + size); },

    /* In the helmet, or behind it. look: where the head is turned, -1 to 1 each way. */
    follow(jump, jumper, mode, dt, look = { x: 0, y: 0 }, pulse = 0) {
      const t = jump.time, v = jump.speed;
      // Which way the eyes rest: down the track, then down the hill ahead of the fall.
      let down;
      if (jump.phase === 'gate' || jump.phase === 'inrun') down = inrunAt(Math.max(0, jump.d)).a * 0.86 + 0.04;
      else if (jump.phase === 'flight') down = Math.min(0.95, -Math.atan2(jump.vel[1], jump.vel[0]) * 0.55 + 0.30 + jump.lean * 0.16 * (1 - jump.open));
      else down = hillSlope(jump.pos[0]) * 0.75 + 0.06;
      const quick = fresh ? 1 : 1 - Math.exp(-dt * (jump.phase === 'flight' ? 3.2 : 6));
      pitch += (down - pitch) * quick;
      // A fall throws the head about before it settles to watching the snow go by.
      const since = jump.result?.fell ? jump.time - jump.result.at : 9, thrown = Math.exp(-since * 1.3);
      const lean = jump.phase === 'flight' ? jump.tilt * 0.42 : jump.result?.fell ? Math.sin(since * 6.5) * 1.1 * thrown + 0.35 * (1 - thrown) : 0;
      if (jump.result?.fell) pitch += Math.cos(since * 5.2) * 0.5 * thrown * dt * 8;
      roll += (lean - roll) * (fresh ? 1 : 1 - Math.exp(-dt * 9));
      kick *= Math.exp(-dt * 5);
      // In the curve of the inrun the body weighs nearly twice what it did: the head is pressed down between the knees.
      weight += ((jump.phase === 'inrun' ? Math.max(0, (jump.load || 1) - 1) : 0) - weight) * (fresh ? 1 : 1 - Math.exp(-dt * 4));

      // What shakes the head: the tracks, then the air, then the ground.
      const rattle = jump.phase === 'inrun' ? (v / 28) ** 2 * 0.006 : jump.phase === 'flight' ? 0.0022 + 0.004 * Math.abs(jump.leanRate) + 0.004 * Math.abs(jump.tiltRate) : jump.phase === 'ride' || jump.phase === 'fall' ? (v / 30) * 0.004 : 0;
      const breath = jump.phase === 'gate' ? 1 : 0;
      const jx = (Math.sin(t * 71) + Math.sin(t * 113.3)) * rattle + kick * 0.03 * Math.sin(t * 40) + breath * Math.sin(t * 0.7) * 0.012;
      const jy = (Math.sin(t * 89) + Math.sin(t * 131.7)) * rattle + kick * 0.06 * Math.cos(t * 33) + breath * Math.sin(t * 1.5) * 0.008;

      const yaw = look.x * (mode === 'head' ? 0.75 : 0.35) + jx, tip = pitch + look.y * 0.5 + jy + weight * 0.13;
      way.set(Math.cos(tip) * Math.cos(yaw), -Math.sin(tip), Math.cos(tip) * Math.sin(yaw));
      right.crossVectors(way, UP).normalize();
      up.crossVectors(right, way).applyQuaternion(spin.setFromAxisAngle(way, roll + jx * 0.6));

      jumper.eye.getWorldPosition(eye);
      if (mode === 'head') {
        // Just ahead of the face, so that nothing of the head is in the way.
        camera.position.copy(eye).addScaledVector(way, 0.16).addScaledVector(up, 0.10 - weight * 0.05);
        // A fall lays the head in the snow; the eyes stay out of it.
        if (jump.phase === 'fall' || jump.phase === 'done') camera.position.y = Math.max(camera.position.y, hillY(camera.position.x) + 0.3);
        camera.near = 0.08;
      } else {
        at.set(jump.pos[0], jump.pos[1] + 0.9, jump.pos[2]);
        soft.lerp(at, fresh ? 1 : 1 - Math.exp(-dt * 14));
        camera.position.copy(soft).addScaledVector(way, -5.6).addScaledVector(up, 1.7);
        camera.near = 0.3;
      }
      camera.up.copy(up);
      camera.lookAt(aim.copy(camera.position).add(way));
      const wide = (mode === 'head' ? 80 : 62) + 20 * Math.min(1.15, v / 30) ** 2 + (jump.phase === 'flight' ? 7 * Math.exp(-jump.air * 1.6) : 0) + pulse * 0.7;
      fov += (wide - fov) * (fresh ? 1 : 1 - Math.exp(-dt * 5));
      if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
      fresh = false;
    },

    /* From the posts, with a long lens that never quite keeps up. */
    film(jump, dt) {
      let next = 0;
      posts.forEach((post, i) => { if (jump.pos[0] >= post.from) next = i; });
      if (jump.phase === 'gate') next = 0;
      const cutNow = next !== shot || fresh;
      shot = next;
      const post = posts[shot];
      // Aimed a little ahead of the jumper, as an operator who knows the hill does.
      at.set(jump.pos[0] + jump.vel[0] * 0.07, jump.pos[1] + 0.8 + jump.vel[1] * 0.07, jump.pos[2]);
      soft.lerp(at, cutNow ? 1 : 1 - Math.exp(-dt * 9));
      camera.position.copy(post.at);
      camera.up.copy(UP);
      camera.lookAt(soft);
      camera.near = 0.5;
      const far = camera.position.distanceTo(soft), lens = Math.max(8, Math.min(post.lens, 2 * Math.atan(9 / far) * 57.3));
      fov = cutNow ? lens : fov + (lens - fov) * (1 - Math.exp(-dt * 3));
      camera.fov = fov; camera.updateProjectionMatrix();
      fresh = false;
      return cutNow;
    },

    /* Behind the title: a slow flight round the whole hill. */
    tour(time) {
      // Low over the outrun, looking back up the whole hill to the tower.
      const a = time * 0.05 + 0.6, x = (318 + Math.sin(a * 0.7) * 26) * S, z = Math.sin(a) * 30 * Math.min(1, S + 0.3);
      camera.position.set(x, hillY(x) + 11 + Math.sin(a * 1.3) * 4, z);
      camera.up.copy(UP);
      camera.lookAt(aim.set(70 * S, -52 * S, 0));
      camera.near = 0.5;
      if (camera.fov !== 52) { camera.fov = 52; camera.updateProjectionMatrix(); }
      fresh = true;
    },
  };
}
