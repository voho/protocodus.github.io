/* What every board is built on: the tray with its dark bed, the glowing
   walls between cells and the things that stand where a cell is missing. */
import * as THREE from 'three';
import { slabGeometry } from './slab.js';
import { obstacleGeometry } from './scenery.js';
import { clayMaterial } from './kit.js';

/* A tray for `n` cells either way, its cells' tops level with the table.
   Returns the half width the camera has to frame. */
export function createTray(stage, group, n, theme) {
  const size = n + 0.6;
  const golden = theme.hour === 3, colour = new THREE.Color(golden ? '#ffb01f' : theme.plinth || '#0b1220');
  // Gold has a little light of its own, so it shines in the dusk too.
  const tray = new THREE.Mesh(slabGeometry(size, size, 0.3, 0.26, 0.05),
    stage.material({ color: colour, roughness: golden ? 0.24 : 0.45, metalness: golden ? 0.6 : 0, emissive: golden ? '#8a4a00' : '#000000', clearcoat: 0.6, clearcoatRoughness: 0.2, envMapIntensity: golden ? 1.6 : 0.7 }));
  tray.position.y = -0.3;
  tray.castShadow = tray.receiveShadow = true;
  // The tiles lie in a darker bed, so the tray reads as a frame.
  const bed = new THREE.Mesh(slabGeometry(n + 0.09, n + 0.09, 0.03, 0.2, 0.01),
    new THREE.MeshStandardMaterial({ color: colour.clone().multiplyScalar(0.28), roughness: 0.9 }));
  bed.receiveShadow = true;
  group.add(tray, bed);
  return { half: size / 2, dispose() { tray.material.dispose(); bed.material.dispose(); } };
}

/* Glowing walls between pairs of side-by-side cells. */
export function createWalls(stage, group, n, pairs, theme) {
  const colour = new THREE.Color(theme.wall || '#f6d155'), mid = (n - 1) / 2;
  const walls = new Map();
  const key = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  for (const [a, b] of pairs) {
    const material = new THREE.MeshStandardMaterial({ color: colour, emissive: colour, emissiveIntensity: 0.9, roughness: 0.4 });
    const mesh = new THREE.Mesh(Math.abs(a - b) === 1 ? slabGeometry(0.1, 0.96, 0.34, 0.05, 0.015) : slabGeometry(0.96, 0.1, 0.34, 0.05, 0.015), material);
    mesh.position.set((a % n + b % n) / 2 - mid, 0, (Math.floor(a / n) + Math.floor(b / n)) / 2 - mid);
    mesh.castShadow = true;
    mesh.userData.flash = 0;
    group.add(mesh);
    walls.set(key(a, b), mesh);
  }
  return {
    /* Shake the wall between two cells; false when there is none. */
    flash(a, b) {
      const wall = walls.get(key(a, b));
      if (wall) wall.userData.flash = 1;
      return Boolean(wall);
    },
    update(dt, time) {
      for (const wall of walls.values()) {
        if (wall.userData.flash === 0 && wall.position.y === 0) continue;
        wall.userData.flash = Math.max(0, wall.userData.flash - dt * 4);
        wall.material.emissiveIntensity = 0.9 + wall.userData.flash * 2.6;
        wall.position.y = stage.reduced ? 0 : Math.sin(time * 50) * 0.03 * wall.userData.flash;
        stage.invalidateShadows?.();
      }
    },
    dispose() { for (const wall of walls.values()) wall.material.dispose(); },
  };
}

/* Something of the world on every hole of the board: one mesh. */
export function createObstacles(stage, group, n, holes, theme) {
  if (!holes?.length) return { dispose() {} };
  const time = { value: 0 }, mid = (n - 1) / 2;
  const mesh = new THREE.Mesh(obstacleGeometry(theme.world, holes.map((cell) => [cell % n - mid, Math.floor(cell / n) - mid])), clayMaterial(time));
  mesh.name = 'obstacles';
  mesh.position.y = 0.03;
  mesh.castShadow = true;
  group.add(mesh);
  const stop = stage.onFrame((dt, now) => { time.value = stage.reduced ? 0 : now; });
  return { dispose() { stop(); mesh.geometry.dispose(); mesh.material.dispose(); } };
}
