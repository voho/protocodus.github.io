/* Slider — the board on the table: the floor, everything that slides on it
   and the gate the cart has to reach. */
import * as THREE from 'three';
import { createTileBatch } from '../../shared/tiles.js';
import { slabGeometry, arrowPainter, labelSheet } from '../../shared/slab.js';
import { createTray, createObstacles } from '../../shared/tray.js';
import { buddyPiece, LEAN } from '../../shared/creatures.js';
import { clayMaterial } from '../../shared/kit.js';
import { gateRow, cellsOf } from './puzzle.js';
import { barPiece, cratePiece, cartPiece, gatePiece } from './pieces.js';

const TILE = 0.92, TILE_H = 0.07, TILE_R = 0.13;

export function createBoard(stage, puzzle, { theme, fx }) {
  const n = puzzle.size, N = n * n, mid = (n - 1) / 2;
  const group = new THREE.Group();
  stage.scene.add(group);
  const cellX = (cell) => (cell % n) - mid, cellZ = (cell) => Math.floor(cell / n) - mid;
  const tray = createTray(stage, group, n, theme);
  const obstacles = createObstacles(stage, group, n, puzzle.holes, theme);
  const batch = createTileBatch(stage, slabGeometry(TILE, TILE, TILE_H, TILE_R, 0.02), N, {
    roughness: puzzle.ice ? 0.12 : 0.6, metalness: 0, clearcoat: puzzle.ice ? 1 : 0.2, clearcoatRoughness: 0.15, envMapIntensity: puzzle.ice ? 1 : 0.4,
  });
  const { tiles } = batch;
  group.add(batch.mesh);
  const accent = new THREE.Color(theme.accent), ice = new THREE.Color('#d8f3ff');
  for (let cell = 0; cell < N; cell++) {
    const across = (cell % n + Math.floor(cell / n)) / (2 * n - 2);
    const colour = tiles[cell].material.color.set(theme.tileA).lerp(new THREE.Color(theme.tileB), across);
    colour.multiplyScalar((cell % n + Math.floor(cell / n)) % 2 ? 0.8 : 1);
    if (puzzle.ice) colour.lerp(ice, 0.36);
    tiles[cell].material.emissive.copy(accent);
    tiles[cell].position.set(cellX(cell), puzzle.holes.includes(cell) ? -3 : 0, cellZ(cell));
    tiles[cell].userData = { glow: 0 };
    group.add(tiles[cell]);
  }

  // The way out: a mat with arrows and two posts, on the frame of the board.
  const disposables = [], time = { value: 0 }, clay = clayMaterial(time, { roughness: 0.45 });
  const add = (geometry, parent = group) => {
    const mesh = new THREE.Mesh(geometry, clay);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    disposables.push(geometry);
    return mesh;
  };
  const exitZ = gateRow(n) - mid;
  const mat = new THREE.Mesh(slabGeometry(1.15, 0.86, 0.05, 0.12, 0.015), new THREE.MeshStandardMaterial({ color: accent, roughness: 0.7 }));
  mat.position.set(n / 2 + 0.62, 0.005, exitZ);
  mat.receiveShadow = true;
  group.add(mat);
  disposables.push(mat.material);
  const arrows = labelSheet([arrowPainter('#1a1420')], { size: 128 });
  disposables.push(arrows);
  const arrow = arrows.mesh(0, 0.72);
  arrow.position.set(n / 2 + 0.6, 0.06, exitZ);
  group.add(arrow);
  const gate = add(gatePiece(theme.wall));
  gate.position.set(n / 2 + 0.16, 0, exitZ);

  const pairOf = (i) => puzzle.tied?.findIndex((pair) => pair.includes(i)) ?? -1;
  const hsl = {};
  const pieces = puzzle.pieces.map((piece, i) => {
    // The palette is pale, for patches with dark ink on them; toys are bolder.
    const colour = new THREE.Color(theme.palette[(pairOf(i) < 0 ? i : puzzle.tied[pairOf(i)][0]) % theme.palette.length]).offsetHSL(0, 0.1, -0.13);
    // White would vanish among snow and marshmallows.
    if (colour.getHSL(hsl).s < 0.15 && hsl.l > 0.5) colour.setHSL(0.6, 0.25, 0.32);
    const mesh = add(i === 0 ? cartPiece() : piece.way === 'any' ? cratePiece(colour) : barPiece(theme.world, piece.length, colour));
    mesh.name = 'piece';
    // Turned pieces show their front to the player.
    if (piece.way === 'down') mesh.rotation.y = -Math.PI / 2;
    return { mesh, colour, reach: (piece.length - 1) / 2, down: piece.way === 'down', x: 0, z: 0, goalX: 0, goalZ: 0, shake: 0, lift: 0, landed: -9 };
  });
  const [cart] = pieces;
  const driver = add(buddyPiece(theme.world), cart.mesh);
  driver.position.set(-0.24, 0.3, 0.02);
  driver.rotation.x = LEAN;
  driver.scale.setScalar(0.78);

  // A rope between two pieces that move as one.
  const ropes = (puzzle.tied || []).map(([a, b]) => {
    const mesh = add(new THREE.BoxGeometry(1, 0.05, 0.07));
    mesh.material = new THREE.MeshStandardMaterial({ color: '#d9a05a', emissive: '#d9a05a', emissiveIntensity: 0.25, roughness: 0.8 });
    disposables.push(mesh.material);
    return { a: pieces[a], b: pieces[b], mesh };
  });

  // Where a hint wants a piece to go.
  const ghost = new THREE.Mesh(slabGeometry(1, 1, 0.05, 0.16, 0.015), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.5, depthWrite: false }));
  ghost.visible = false;
  group.add(ghost);
  disposables.push(ghost.material);

  let held = -1, hovered = -1, hinted = -1, hintUntil = -1, leftAt = -1;
  batch.flush();
  stage.invalidateShadows?.();
  // Wide enough to show the arrow outside the gate on a narrow screen.
  stage.frame(tray.half + 0.3, tray.half);

  const goal = (piece, cell) => [cellX(cell) + (piece.down ? 0 : piece.reach), cellZ(cell) + (piece.down ? piece.reach : 0)];
  const dust = (piece) => fx.sparks.burst({
    origin: new THREE.Vector3(piece.x, TILE_H + 0.05, piece.z), count: stage.reduced ? 0 : 10, colours: ['#ffffff', piece.colour],
    speed: [0.6, 1.8], spread: 1.4, gravityPull: 2, airDrag: 2.4, lifespan: [0.25, 0.55], size: [0.05, 0.05], spinRate: 5, scatter: piece.reach + 0.3,
  });

  function update(dt, now) {
    time.value = stage.reduced ? 0 : now;
    let moving = false;
    if (leftAt >= 0) {
      // Out through the gate and away, faster and faster.
      const since = Math.max(0, now - leftAt - 0.25);
      cart.goalX = n / 2 - 1 + (stage.reduced ? 1.6 : Math.min(9, since * 1.2 + since ** 2 * 3.5));
    }
    pieces.forEach((piece, i) => {
      const { mesh } = piece, dx = piece.goalX - piece.x, dz = piece.goalZ - piece.z, far = Math.abs(dx) + Math.abs(dz);
      const lift = held === i ? 0.09 : hovered === i ? 0.035 : 0, glow = now < hintUntil && hinted === i;
      if (!far && piece.lift === lift && !piece.shake && !glow && now - piece.landed > 0.6) return;
      const pull = stage.reduced ? 1 : 1 - Math.exp(-dt * (held === i ? 30 : puzzle.ice ? 9 : 16));
      piece.x += dx * pull; piece.z += dz * pull;
      if (far && Math.abs(piece.goalX - piece.x) + Math.abs(piece.goalZ - piece.z) < 0.004) {
        piece.x = piece.goalX; piece.z = piece.goalZ;
        if (held !== i && leftAt < 0) { piece.landed = now; dust(piece); }
      }
      piece.lift += (lift - piece.lift) * (stage.reduced ? 1 : 1 - Math.exp(-dt * 16));
      if (Math.abs(piece.lift - lift) < 0.001) piece.lift = lift;
      piece.shake = Math.max(0, piece.shake - dt * 3);
      const wobble = stage.reduced ? 0 : Math.sin(now * 50) * 0.05 * piece.shake;
      const since = now - piece.landed, spring = since < 0.6 && !stage.reduced ? Math.exp(-9 * since) * Math.sin(24 * since) * 0.05 : 0;
      const nod = glow && !stage.reduced ? Math.sin(now * 6) * 0.03 + 0.03 : 0;
      mesh.position.set(piece.x + (piece.down ? 0 : wobble + spring), TILE_H + piece.lift + nod, piece.z + (piece.down ? wobble + spring : 0));
      // It leans back as it sets off, like anything that is pushed.
      const lean = stage.reduced ? 0 : Math.max(-0.09, Math.min(0.09, (piece.down ? dz : dx) * 0.05));
      mesh.rotation.z = lean;
      stage.invalidateShadows?.();
      moving = true;
    });
    if (moving || leftAt >= 0) for (const { a, b, mesh } of ropes) {
      const dx = b.x - a.x, dz = b.z - a.z;
      mesh.position.set((a.x + b.x) / 2, 0.86, (a.z + b.z) / 2);
      mesh.rotation.y = -Math.atan2(dz, dx);
      mesh.scale.x = Math.max(0.01, Math.hypot(dx, dz));
    }
    // The driver bounces with joy on the way out and looks about before.
    const joy = leftAt >= 0 && !stage.reduced ? Math.abs(Math.sin(now * 9)) * 0.22 : 0;
    driver.position.y = 0.3 + joy;
    driver.rotation.y = stage.reduced ? 0 : Math.sin(now * 0.8) * 0.3;
    if (ghost.visible) {
      ghost.material.opacity = 0.42 + (stage.reduced ? 0 : Math.sin(now * 5) * 0.16);
      if (now > hintUntil) ghost.visible = false;
      moving = true;
    }
    arrow.position.x = n / 2 + 0.6 + (stage.reduced ? 0 : Math.sin(now * 2.4) * 0.05);
    batch.flush();
    fx.confetti.update(dt);
    fx.sparks.update(dt);
    if (moving || fx.confetti.alive || fx.sparks.alive) stage.wake(0.25);
  }
  const stopFrames = stage.onFrame(update);

  return {
    group,
    cellAt(point, clamp = false) {
      let c = Math.round(point.x + mid), r = Math.round(point.z + mid);
      if (clamp) { c = Math.max(0, Math.min(n - 1, c)); r = Math.max(0, Math.min(n - 1, r)); }
      return c < 0 || c >= n || r < 0 || r >= n ? -1 : r * n + c;
    },
    centre: (cell) => new THREE.Vector3(cellX(cell), TILE_H + 0.3, cellZ(cell)),
    hover(piece) { if (piece !== hovered) { hovered = piece; stage.wake(); } },
    /* Show the pieces at `position`; `settled` puts them there at once. */
    show(position, settled = false) {
      ghost.visible = false;
      hinted = held = -1;
      leftAt = -1;
      pieces.forEach((piece, i) => {
        [piece.goalX, piece.goalZ] = goal(piece, position[i]);
        if (settled) { piece.x = piece.goalX; piece.z = piece.goalZ; piece.landed = stage.time; }
      });
      stage.wake();
    },
    /* Pieces held by a finger follow it, `dx` and `dz` cells from `position`. */
    drag(moved, position, dx, dz) {
      [held] = moved;
      for (const i of moved) {
        const [x, z] = goal(pieces[i], position[i]);
        pieces[i].goalX = x + dx; pieces[i].goalZ = z + dz;
      }
      stage.wake();
    },
    /* The cells a stroke covers, while the player builds a board; none hides them. */
    mark(cells) {
      ghost.visible = cells.length > 0;
      if (!cells.length) return;
      const a = cells[0], b = cells[cells.length - 1];
      ghost.position.set((cellX(a) + cellX(b)) / 2, TILE_H + 0.5, (cellZ(a) + cellZ(b)) / 2);
      ghost.scale.set(Math.abs(cellX(a) - cellX(b)) + 0.9, 1, Math.abs(cellZ(a) - cellZ(b)) + 0.9);
      hintUntil = Infinity;
      stage.wake();
    },
    /* A piece just added comes down from above. */
    drop(piece) { pieces[piece].lift = stage.reduced ? 0 : 0.8; stage.wake(); },
    /* Something that cannot move shakes. */
    refuse(piece) { pieces[piece].shake = 1; stage.wake(); },
    /* Point at a piece, and with `cell` at the place it should slide to. */
    showHint(piece, cell = -1) {
      hinted = piece;
      hintUntil = stage.time + 5;
      ghost.visible = cell >= 0;
      if (cell >= 0) {
        const cells = cellsOf(puzzle, puzzle.pieces[piece], cell), [x, z] = goal(pieces[piece], cell);
        ghost.position.set(x, TILE_H + 0.01, z);
        ghost.scale.set(pieces[piece].down ? 0.9 : cells.length - 0.1, 1, pieces[piece].down ? cells.length - 0.1 : 0.9);
      }
      stage.wake(5.2);
    },
    celebrate() {
      leftAt = stage.time;
      stage.pulse(new THREE.Vector3(n / 2, 0.5, exitZ), '#ffffff', 1.4);
      stage.kick(1.1);
      stage.wake(4);
      fx.confetti.burst({ origin: new THREE.Vector3(n / 2 - 0.5, 1.2, exitZ), count: stage.reduced ? 0 : 200, colours: theme.palette, speed: [4, 9], spread: 0.9, gravityPull: 8, lifespan: [1.4, 2.6], size: [0.14, 0.09], scatter: n * 0.5 });
    },
    dispose() {
      stopFrames();
      stage.scene.remove(group);
      stage.invalidateShadows?.();
      stage.afterRender(() => {
        batch.dispose();
        tray.dispose();
        obstacles.dispose();
        for (const item of disposables) item.dispose();
        clay.dispose();
      });
    },
  };
}
