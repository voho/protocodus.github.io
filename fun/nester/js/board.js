/* Nester — the board on the table: nests as patches of one colour, the
   animals that move in and the pebbles that rule a cell out. */
import * as THREE from 'three';
import { createTileBatch } from '../../shared/tiles.js';
import { slabGeometry, digitPainter, labelSheet } from '../../shared/slab.js';
import { createTray, createObstacles } from '../../shared/tray.js';
import { buddyPiece, LEAN } from '../../shared/creatures.js';
import { createKit, clayMaterial } from '../../shared/kit.js';

const TILE = 0.9, TILE_H = 0.15, TILE_R = 0.15;
const ANIMAL = 0.7;
/* What stands under a sign: a biscuit with a frilly edge. */
function biscuit() {
  const kit = createKit();
  for (let i = 0; i < 14; i++) kit.put('ball', '#e8a95c', [Math.cos(i / 14 * Math.PI * 2) * 0.34, 0.07, Math.sin(i / 14 * Math.PI * 2) * 0.34], [0.09, 0.07, 0.09], [0, 0, 0], { shade: false });
  kit.put('tube', '#e8a95c', [0, 0, 0], [0.36, 0.13, 0.36], [0, 0, 0], { shade: false });
  kit.put('tube', '#fff3dc', [0, 0.12, 0], [0.29, 0.03, 0.29], [0, 0, 0], { shade: false });
  return kit.geometry();
}
/* The cushion of an animal that is home from the start. */
function cushion() {
  const kit = createKit();
  kit.put('ball', '#ffcf4d', [0, 0.05, 0], [0.4, 0.07, 0.4], [0, 0, 0], { shade: false });
  for (let i = 0; i < 4; i++) kit.put('ball', '#ff5d7e', [(i & 1 ? 1 : -1) * 0.31, 0.05, (i & 2 ? 1 : -1) * 0.31], 0.055, [0, 0, 0], { shade: false });
  return kit.geometry();
}
const ease = (value, goal, dt, speed) => {
  const next = value + (goal - value) * (1 - Math.exp(-dt * speed));
  return Math.abs(next - goal) < 0.0005 ? goal : next;
};
/* Nine hues that stay apart, also in brightness, for up to nine nests. */
export const NEST_COLOURS = ['#ff8f7a', '#ffd257', '#7fd668', '#59c9e8', '#7d8ff5', '#cf86f0', '#f7f0dc', '#b87842', '#3fb596'];

export function createBoard(stage, puzzle, { theme, fx }) {
  const n = puzzle.size, N = n * n, mid = (n - 1) / 2;
  const group = new THREE.Group();
  stage.scene.add(group);
  const cellX = (cell) => (cell % n) - mid, cellZ = (cell) => Math.floor(cell / n) - mid;
  const tray = createTray(stage, group, n, theme);
  const obstacles = createObstacles(stage, group, n, puzzle.holes, theme);
  const batch = createTileBatch(stage, slabGeometry(TILE, TILE, TILE_H, TILE_R, 0.035), N, {
    roughness: 0.5, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.3, envMapIntensity: 0.5,
  });
  const { tiles } = batch;
  group.add(batch.mesh);
  const accent = new THREE.Color(theme.accent), dim = new THREE.Color('#2a3040');
  for (let cell = 0; cell < N; cell++) {
    const own = puzzle.nest[cell], base = new THREE.Color(NEST_COLOURS[Math.max(0, own)]);
    // Ruled-out cells keep the hue of their nest, in shade.
    tiles[cell].userData = { base, shaded: base.clone().lerp(dim, 0.52), shade: 0, press: 0, glow: 0, shake: 0 };
    tiles[cell].material.color.copy(base);
    tiles[cell].material.emissive.copy(accent);
    tiles[cell].position.set(cellX(cell), own < 0 ? -9 : 0, cellZ(cell));
    group.add(tiles[cell]);
  }

  // Bridges fill the gaps inside a nest, so it reads as one shape and the
  // dark bed shows only between nests. Where four
  // cells of it meet, a stopper closes the hole in the middle.
  const joins = [];
  for (let cell = 0; cell < N; cell++) {
    const own = puzzle.nest[cell], right = cell % n < n - 1, below = cell + n < N;
    if (own < 0) continue;
    if (right && puzzle.nest[cell + 1] === own) joins.push([cell, cell + 1, 0.26, 0.8]);
    if (below && puzzle.nest[cell + n] === own) joins.push([cell, cell + n, 0.8, 0.26]);
    if (right && below && [1, n, n + 1].every((step) => puzzle.nest[cell + step] === own)) joins.push([cell, cell + n + 1, 0.3, 0.3]);
  }
  const bridges = new THREE.InstancedMesh(new THREE.BoxGeometry(1, TILE_H - 0.045, 1), new THREE.MeshStandardMaterial({ roughness: 0.6 }), joins.length);
  const dummy = new THREE.Object3D(), tint = new THREE.Color();
  joins.forEach(([a, b, width, depth], i) => {
    dummy.position.set((cellX(a) + cellX(b)) / 2, (TILE_H - 0.045) / 2, (cellZ(a) + cellZ(b)) / 2);
    dummy.scale.set(width, 1, depth);
    dummy.updateMatrix();
    bridges.setMatrixAt(i, dummy.matrix);
  });
  // A bridge goes dark with the cells it joins.
  const paintBridges = () => {
    joins.forEach(([a, b], i) => {
      const dark = [a, b].filter((cell) => blocked.has(cell) && !animals.has(cell)).length;
      bridges.setColorAt(i, tint.copy(tiles[a].userData.base).lerp(tiles[a].userData.shaded, dark / 2).multiplyScalar(0.8));
    });
    bridges.instanceColor.needsUpdate = true;
  };
  dummy.scale.set(1, 1, 1);
  bridges.receiveShadow = true;
  bridges.frustumCulled = false;
  group.add(bridges);

  const pebbles = new THREE.InstancedMesh(new THREE.SphereGeometry(0.11, 12, 8).scale(1, 0.55, 1), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5 }), N);
  pebbles.count = 0;
  pebbles.frustumCulled = false;
  group.add(pebbles);

  // A sign says how many animals live around it. It turns green when they do.
  const signs = puzzle.signs || [], guests = puzzle.guests || [], disposables = [];
  const labels = signs.length ? labelSheet(['0', '1', '2', '3', '4'].flatMap((digit) => [digitPainter(digit, '#451a04'), digitPainter(digit, '#0a6a22')]), { size: 160 }) : null;
  const dough = clayMaterial({ value: 0 }, { roughness: 0.6 });
  if (labels) disposables.push(labels);
  disposables.push(dough);
  const stand = (geometry, cell, y) => {
    const mesh = new THREE.Mesh(geometry, dough);
    mesh.position.set(cellX(cell), y, cellZ(cell));
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const biscuitShape = signs.length ? biscuit() : null, cushionShape = guests.length ? cushion() : null;
  for (const shape of [biscuitShape, cushionShape]) if (shape) disposables.push(shape);
  const plates = signs.map(({ cell, count }) => {
    const mesh = stand(biscuitShape, cell, 0.03);
    const faces = [0, 1].map((k) => {
      const face = labels.mesh(count * 2 + k, 0.7);
      face.position.y = 0.155;
      mesh.add(face);
      return face;
    });
    faces[1].visible = false;
    return { cell, mesh, faces, full: false, at: -9, shake: 0 };
  });
  for (const cell of guests) stand(cushionShape, cell, TILE_H - 0.01);

  const time = { value: 0 };
  const fur = clayMaterial(time, { roughness: 0.5 });
  const shape = buddyPiece(theme.world);
  const animals = new Map(), leaving = [];
  let hovered = -1, blocked = new Set(), marks = new Set();
  let hintCells = new Set(), hintUntil = -1, hintMistake = false;
  const hintColour = new THREE.Color('#ffffff'), mistakeColour = new THREE.Color('#ff3b3b');

  paintBridges();
  batch.flush();
  stage.invalidateShadows?.();
  stage.frame(tray.half, tray.half);

  const dust = (cell, count, colours) => fx.sparks.burst({
    origin: new THREE.Vector3(cellX(cell), TILE_H + 0.1, cellZ(cell)), count: stage.reduced ? 0 : count, colours,
    speed: [0.8, 2.4], spread: 1.4, gravityPull: 2, airDrag: 2.2, lifespan: [0.3, 0.7], size: [0.06, 0.06], spinRate: 5,
  });

  function update(dt, now) {
    time.value = stage.reduced ? 0 : now;
    let moving = leaving.length > 0;
    for (let cell = 0; cell < N; cell++) {
      if (puzzle.nest[cell] < 0) continue;
      const tile = tiles[cell], data = tile.userData;
      const shade = blocked.has(cell) && !animals.has(cell) ? 1 : 0, glow = hovered === cell && !shade ? 1 : 0;
      const hinted = now < hintUntil && hintCells.has(cell);
      if (data.shade === shade && data.glow === glow && !data.press && !data.shake && !hinted && !data.hinted) continue;
      data.hinted = hinted;
      data.shade = stage.reduced ? shade : ease(data.shade, shade, dt, 10);
      data.glow = ease(data.glow, glow, dt, 14);
      data.press = Math.max(0, data.press - dt * 5);
      data.shake = Math.max(0, data.shake - dt * 3);
      tile.material.color.lerpColors(data.base, data.shaded, data.shade);
      tile.material.emissive.copy(hinted ? (hintMistake ? mistakeColour : hintColour) : accent);
      tile.material.emissiveIntensity = data.glow * 0.12 + (hinted ? 0.4 + (stage.reduced ? 0 : Math.sin(now * 6) * 0.25) : 0);
      tile.position.y = stage.reduced ? 0 : data.glow * 0.04 + (hinted ? 0.05 + Math.sin(now * 6) * 0.05 : 0) - data.shade * 0.045 - data.press * 0.07;
      tile.position.x = cellX(cell) + (stage.reduced ? 0 : Math.sin(now * 55) * 0.05 * data.shake);
      if (data.shade !== shade || data.glow !== glow || data.press || data.shake || hinted) moving = true;
    }
    for (const [cell, animal] of animals) {
      const before = animal.mesh.position.y;
      if (animal.drop < 1) {
        animal.drop = stage.reduced ? 1 : Math.min(1, animal.drop + dt / 0.22);
        if (animal.drop === 1) { animal.landed = now; tiles[cell].userData.press = 1; dust(cell, 14, ['#ffffff', NEST_COLOURS[puzzle.nest[cell]]]); stage.kick(0.35); }
        moving = true;
      }
      const since = now - animal.landed;
      const spring = animal.drop === 1 && since < 0.9 && !stage.reduced ? Math.exp(-7 * since) * Math.sin(20 * since) : 0;
      let hop = 0;
      if (animal.hopAt >= 0) {
        const u = (now - animal.hopAt) / 0.45;
        if (u >= animal.hops) animal.hopAt = -1;
        else if (u > 0 && !stage.reduced) hop = Math.sin((u % 1) * Math.PI);
        moving = true;
      }
      // Left alone they breathe, each in its own time.
      const breath = stage.reduced ? 0 : Math.sin(now * 2 + cell) * 0.018;
      const tall = 1 - spring * 0.25 + breath + hop * 0.08;
      animal.mesh.scale.set(ANIMAL / Math.sqrt(tall), ANIMAL * tall, ANIMAL / Math.sqrt(tall));
      animal.mesh.position.y = TILE_H + tiles[cell].position.y + (1 - animal.drop ** 2) * 1.6 + hop * 0.4;
      animal.mesh.rotation.y = stage.reduced ? 0 : Math.sin(now * 0.7 + cell * 1.3) * 0.22 + (animal.shakeUntil > now ? Math.sin(now * 40) * 0.35 : 0);
      if (animal.shakeUntil > now || spring) moving = true;
      if (Math.abs(animal.mesh.position.y - before) > 0.001) stage.invalidateShadows?.();
    }
    for (const plate of plates) {
      const since = now - plate.at;
      if (since > 1 && !plate.shake) continue;
      plate.shake = Math.max(0, plate.shake - dt * 3);
      plate.mesh.position.x = cellX(plate.cell) + (stage.reduced ? 0 : Math.sin(now * 55) * 0.05 * plate.shake);
      plate.mesh.scale.setScalar(1 + (stage.reduced ? 0 : Math.exp(-5 * since) * Math.sin(16 * since) * 0.25));
      stage.invalidateShadows?.();
      moving = true;
    }
    for (let i = leaving.length - 1; i >= 0; i--) {
      const animal = leaving[i];
      animal.t = stage.reduced ? 1 : Math.min(1, animal.t + dt / 0.2);
      animal.mesh.position.y = TILE_H + animal.t * 0.9;
      animal.mesh.scale.setScalar(ANIMAL * (1 - animal.t ** 2));
      stage.invalidateShadows?.();
      if (animal.t === 1) { group.remove(animal.mesh); leaving.splice(i, 1); }
    }
    batch.flush();
    fx.confetti.update(dt);
    fx.sparks.update(dt);
    if (moving || fx.confetti.alive || fx.sparks.alive) stage.wake(0.25);
  }
  const stopFrames = stage.onFrame(update);

  return {
    group,
    cellAt(point) {
      const c = Math.round(point.x + mid), r = Math.round(point.z + mid);
      return c < 0 || c >= n || r < 0 || r >= n || puzzle.nest[r * n + c] < 0 ? -1 : r * n + c;
    },
    centre: (cell) => new THREE.Vector3(cellX(cell), TILE_H, cellZ(cell)),
    hover(cell) { if (cell !== hovered) { hovered = cell; stage.wake(); } },
    /* Show these animals, ruled-out cells and pebbles. Animals that are new
       drop in; `settled` puts them straight down. */
    show(cells, ruledOut, stones, fullSigns = [], settled = false) {
      hintCells = new Set();
      for (const [i, plate] of plates.entries()) {
        const full = fullSigns.includes(signs[i]);
        if (full === plate.full) continue;
        plate.full = full;
        plate.faces[0].visible = !full;
        plate.faces[1].visible = full;
        if (full && !settled) plate.at = stage.time;
      }
      for (const [cell, animal] of animals) if (!cells.includes(cell)) {
        animals.delete(cell);
        animal.mesh.castShadow = false;
        leaving.push({ mesh: animal.mesh, t: 0 });
      }
      for (const cell of cells) if (!animals.has(cell)) {
        const mesh = new THREE.Mesh(shape, fur);
        mesh.name = 'animal';
        mesh.castShadow = true;
        mesh.position.set(cellX(cell), TILE_H + (settled ? 0 : 1.6), cellZ(cell) + 0.04);
        mesh.rotation.order = 'YXZ';
        mesh.rotation.x = LEAN;
        mesh.scale.setScalar(ANIMAL);
        group.add(mesh);
        animals.set(cell, { mesh, drop: settled ? 1 : 0, landed: -9, hopAt: -1, hops: 1, shakeUntil: -1 });
      }
      blocked = new Set(ruledOut);
      paintBridges();
      marks = new Set(stones);
      let count = 0;
      for (const cell of marks) {
        dummy.position.set(cellX(cell), TILE_H + 0.04, cellZ(cell));
        dummy.rotation.y = 0;
        dummy.updateMatrix();
        pebbles.setMatrixAt(count++, dummy.matrix);
      }
      pebbles.count = count;
      pebbles.instanceMatrix.needsUpdate = true;
      stage.invalidateShadows?.();
      stage.wake();
    },
    /* A cell that is taken: it shakes, and so do the animals or the sign in its way. */
    refuse(cell, blockers, sign = null) {
      tiles[cell].userData.shake = 1;
      if (sign) plates[signs.indexOf(sign)].shake = 1;
      for (const other of blockers) if (animals.has(other)) animals.get(other).shakeUntil = stage.time + 0.5;
      stage.wake();
    },
    showHint(cells, { mistake = false } = {}) {
      hintCells = new Set(cells);
      hintMistake = mistake;
      hintUntil = stage.time + 5;
      stage.wake(5.2);
    },
    celebrate() {
      [...animals.values()].forEach((animal, i) => { animal.hopAt = stage.time + 0.15 + i * 0.08; animal.hops = 5; });
      stage.pulse(new THREE.Vector3(0, 0.5, 0), '#ffffff', 1.4);
      stage.kick(1.3);
      stage.wake(4);
      fx.confetti.burst({ origin: new THREE.Vector3(0, 1.2, 0), count: stage.reduced ? 0 : 200, colours: theme.palette, speed: [4, 9], spread: 0.9, gravityPull: 8, lifespan: [1.4, 2.6], size: [0.14, 0.09], scatter: n * 0.6 });
    },
    dispose() {
      stopFrames();
      stage.scene.remove(group);
      stage.invalidateShadows?.();
      stage.afterRender(() => {
        batch.dispose();
        tray.dispose();
        obstacles.dispose();
        for (const mesh of [bridges, pebbles]) { mesh.geometry.dispose(); mesh.material.dispose(); mesh.dispose(); }
        shape.dispose();
        fur.dispose();
        for (const item of disposables) item.dispose();
      });
    },
  };
}
