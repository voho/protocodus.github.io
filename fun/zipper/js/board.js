/* Zipper — the board on the table: tiles, numbered pucks, glowing walls
   and the line itself, which grows and shrinks after the player's path. */
import * as THREE from 'three';
import { createTileBatch } from '../../shared/tiles.js';
import { slabGeometry, digitPainter, labelSheet } from '../../shared/slab.js';
import { createHead } from '../../shared/creatures.js';

const CELL = 1;
const TILE = 0.9, TILE_H = 0.16, TILE_R = 0.16;
const LINE_Y = TILE_H + 0.16;
// The creature: a body of beads on a thinner thread.
const LINE_R = 0.165, BEAD_R = 0.23;
const STEP_TIME = 0.085;
const LINE_GLOW = 0.16;
const easeOut = (t) => 1 - (1 - t) ** 3;
const ease = (value, goal, dt, speed) => {
  const next = value + (goal - value) * (1 - Math.exp(-dt * speed));
  return Math.abs(next - goal) < 0.0001 ? goal : next;
};

export function createBoard(stage, puzzle, { accent, theme = {}, fx }) {
  const n = puzzle.size, N = n * n;
  const group = new THREE.Group();
  stage.scene.add(group);
  const mid = (n - 1) / 2;
  const cellX = (cell) => ((cell % n) - mid) * CELL;
  const cellZ = (cell) => (Math.floor(cell / n) - mid) * CELL;
  const accentColour = new THREE.Color(accent);
  const disposables = [];

  const plinthSize = n * CELL + 0.5;
  const plinth = new THREE.Mesh(slabGeometry(plinthSize, plinthSize, 0.3, 0.26, 0.05),
    stage.material({ color: theme.plinth || '#0b1220', roughness: 0.45, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.2, envMapIntensity: 0.7 }));
  plinth.position.y = -0.3;
  plinth.castShadow = plinth.receiveShadow = true;
  group.add(plinth);
  // The tiles lie in a darker bed, so the tray reads as a frame.
  const bed = new THREE.Mesh(slabGeometry(n * CELL + 0.08, n * CELL + 0.08, 0.03, 0.2, 0.01),
    new THREE.MeshStandardMaterial({ color: new THREE.Color(theme.plinth || '#0b1220').multiplyScalar(0.28), roughness: 0.9 }));
  bed.receiveShadow = true;
  group.add(bed);
  disposables.push(plinth.material, bed.material);

  const tileGeometry = slabGeometry(TILE, TILE, TILE_H, TILE_R, 0.035);
  const tileBatch = createTileBatch(stage, tileGeometry, N, {
    roughness: 0.4, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.2, envMapIntensity: 0.5,
  });
  const { tiles } = tileBatch;
  group.add(tileBatch.mesh);
  for (let cell = 0; cell < N; cell++) {
    // Each seeded world shades between two jewel tones, then lights up
    // with its candy palette beneath the line.
    const gradient = ((cell % n) + Math.floor(cell / n)) / Math.max(1, 2 * (n - 1));
    const base = new THREE.Color(theme.tileA || '#164350').lerp(new THREE.Color(theme.tileB || '#392957'), gradient)
      .multiplyScalar(((cell % n) + Math.floor(cell / n)) % 2 ? 0.94 : 1.12); // a faint checkerboard helps counting
    // Covered tiles turn into the world's jewels, in diagonal bands.
    // The palette is pastel, for dark ink on Patcher's patches; a jewel wants
    // the same hue deep and saturated.
    const lit = accentColour.clone().lerp(new THREE.Color(theme.secondary || '#8f7cff'), gradient);
    if (theme.palette) {
      const hsl = new THREE.Color(theme.palette[((cell % n) + Math.floor(cell / n)) % theme.palette.length]).getHSL({});
      lit.setHSL(hsl.h, Math.max(0.8, hsl.s), 0.62);
    } else lit.multiplyScalar(0.35);
    const mesh = tiles[cell];
    mesh.material.color.copy(base);
    mesh.material.emissive.copy(accentColour);
    mesh.position.set(cellX(cell), 0, cellZ(cell));
    mesh.userData = { glow: 0, lift: 0, press: 0, shake: 0, hopAt: -1, on: false, base, lit, hue: -1 };
    group.add(mesh);
  }

  const puckGeometry = new THREE.CylinderGeometry(0.3, 0.3, 0.09, 24);
  disposables.push(puckGeometry);
  const pucks = new Map();
  // A numeral covers about half a cell, so a small square of the sheet is enough.
  const digits = labelSheet(puzzle.waypoints.map((cell, index) => digitPainter(String(index + 1), '#0d0e12')), { size: 160 });
  // The path passes through numbered cells; their numerals stay readable
  // over it, including the initial 1 beneath the line's starting point.
  digits.material.depthTest = false;
  disposables.push(digits);
  puzzle.waypoints.forEach((cell, index) => {
    const material = stage.material({ color: '#ffffff', roughness: 0.15, metalness: 0, emissive: '#ffffff', emissiveIntensity: 0, clearcoatRoughness: 0.05 });
    const puck = new THREE.Mesh(puckGeometry, material);
    puck.position.set(cellX(cell), TILE_H + 0.045, cellZ(cell));
    puck.castShadow = true;
    const label = digits.mesh(index, 0.48);
    label.position.y = 0.047;
    label.renderOrder = 4;
    puck.add(label);
    puck.userData = { glow: 0, pulse: 0, reached: false };
    group.add(puck);
    pucks.set(cell, puck);
    disposables.push(material);
  });

  const wallColour = new THREE.Color(theme.wall || '#f6d155');
  const wallAlong = slabGeometry(0.1, 0.96, 0.34, 0.05, 0.015);
  const wallAcross = slabGeometry(0.96, 0.1, 0.34, 0.05, 0.015);
  const walls = new Map();
  for (const [a, b] of puzzle.walls) {
    const sameRow = Math.abs(a - b) === 1;
    const material = new THREE.MeshStandardMaterial({ color: wallColour, emissive: wallColour, emissiveIntensity: 0.9, roughness: 0.4 });
    const mesh = new THREE.Mesh(sameRow ? wallAlong : wallAcross, material);
    mesh.position.set((cellX(a) + cellX(b)) / 2, 0, (cellZ(a) + cellZ(b)) / 2);
    mesh.castShadow = true;
    mesh.userData = { flash: 0 };
    group.add(mesh);
    walls.set(a < b ? `${a}-${b}` : `${b}-${a}`, mesh);
    disposables.push(material);
  }

  const lineMaterial = stage.material({ color: '#ffffff', emissive: accentColour, emissiveIntensity: LINE_GLOW, roughness: 0.3, clearcoatRoughness: 0.08 });
  // Fixed instanced segments avoid allocating a new tube geometry on every
  // animation frame. Rounded joins keep the line smooth at the cell centres.
  const tubeGeometry = new THREE.CylinderGeometry(LINE_R, LINE_R, 1, 12);
  const jointGeometry = new THREE.SphereGeometry(BEAD_R, 18, 12);
  const tube = new THREE.InstancedMesh(tubeGeometry, lineMaterial, N - 1);
  const joints = new THREE.InstancedMesh(jointGeometry, lineMaterial, N);
  for (const mesh of [tube, joints]) {
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = true;
  }
  const lineDummy = new THREE.Object3D();
  const lineDirection = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  // Beads run from the accent to the second colour and back along the body.
  const secondColour = new THREE.Color(theme.secondary || '#ffd166'), bead = new THREE.Color();
  for (let i = 0; i < N; i++) {
    bead.copy(accentColour).lerp(secondColour, 0.5 - 0.5 * Math.cos(i * 0.5));
    joints.setColorAt(i, bead);
    if (i < N - 1) tube.setColorAt(i, bead);
  }
  const crawler = createHead(theme.world || 'jungle');
  const head = crawler.group;
  // Which way it faces: up at the player until it sets off.
  let heading = 0, wantHeading = 0;
  const lamp = new THREE.PointLight(accentColour, 3, 4.5, 1.6);
  lamp.position.y = 0.45;
  head.add(lamp);
  head.scale.setScalar(1.18);
  const nextRing = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.40, 32),
    new THREE.MeshBasicMaterial({ color: accentColour, side: THREE.DoubleSide }));
  nextRing.rotation.x = -Math.PI / 2;
  group.add(tube, joints, head, nextRing);
  disposables.push(lineMaterial, tubeGeometry, jointGeometry, crawler, nextRing.geometry, nextRing.material);

  tileBatch.flush();
  stage.invalidateShadows?.();
  stage.frame(plinthSize / 2, plinthSize / 2);

  let target = [puzzle.waypoints[0]];
  let common = 1;
  let nextNumber = 2;
  const shown = { cells: [puzzle.waypoints[0]], t: 1 };
  const onLine = new Uint8Array(N);
  const points = [];
  let hovered = -1;
  let linePulse = 0;
  // A number just eaten travels down the body as a bulge, in beads from the head.
  let bulge = -1;
  let headShake = 0;
  let dirty = true;
  let hintCells = new Set();
  let hintUntil = -1;
  let hintMistake = false;
  const mistakeColour = new THREE.Color('#ff7777');
  // A ripple: every tile rises and flashes in turn by its distance from a move.
  const rippleAt = new Float32Array(N).fill(-1);
  const rippleColour = new THREE.Color(accent);
  let rippleStrength = 1;
  let rippleStarted = -1;
  let sparkleAt = 0;
  const celebrationTimers = new Set();
  const distance = (a, b) => Math.abs((a % n) - (b % n)) + Math.abs(Math.floor(a / n) - Math.floor(b / n));
  function ripple(from, colour, strength = 1) {
    // A fast drag steps several times a second; the small ripples wait their
    // turn so the board pulses rather than whites out.
    if (strength < 0.5 && stage.time - rippleStarted < 0.3) return;
    rippleStarted = stage.time;
    rippleColour.set(colour);
    rippleStrength = strength;
    for (let cell = 0; cell < N; cell++) rippleAt[cell] = stage.time + distance(from, cell) * 0.04;
    stage.wake(1.5);
  }
  const at = (cell, y = LINE_Y) => new THREE.Vector3(cellX(cell), y, cellZ(cell));

  function rebuildLine() {
    const cells = shown.cells;
    for (let i = 0; i < cells.length; i++) {
      points[i] = points[i] || new THREE.Vector3();
      points[i].set(cellX(cells[i]), LINE_Y, cellZ(cells[i]));
    }
    points.length = cells.length;
    onLine.fill(0);
    for (let i = 0; i < cells.length; i++) onLine[cells[i]] = i === cells.length - 1 && shown.t < 0.5 ? 0 : 1;
    if (cells.length > 1 && shown.t < 1) {
      const last = points[points.length - 1];
      last.lerpVectors(points[points.length - 2], last, Math.max(0.03, easeOut(shown.t)));
    }
    head.position.copy(points[points.length - 1]);
    if (points.length > 1) {
      const from = points[points.length - 2];
      wantHeading = Math.atan2(head.position.x - from.x, head.position.z - from.z);
    } else wantHeading = 0;
    // The number under the head is hidden rather than drawn over its face.
    for (const [cell, puck] of pucks) puck.children[0].visible = cell !== cells[cells.length - 1];
    tube.count = Math.max(0, points.length - 1);
    joints.count = points.length > 1 ? points.length : 0;
    for (let i = 0; i < points.length; i++) {
      lineDummy.position.copy(points[i]);
      lineDummy.quaternion.identity();
      // The body tapers to its tail and swells where the bulge is.
      const fromHead = points.length - 1 - i;
      lineDummy.scale.setScalar(Math.min(1, 0.72 + i * 0.1) * (bulge < 0 ? 1 : 1 + 0.45 * Math.exp(-((fromHead - bulge) ** 2) * 0.7)));
      lineDummy.updateMatrix();
      joints.setMatrixAt(i, lineDummy.matrix);
      if (!i) continue;
      lineDirection.subVectors(points[i], points[i - 1]);
      const length = lineDirection.length();
      lineDummy.position.copy(points[i]).add(points[i - 1]).multiplyScalar(0.5);
      lineDummy.quaternion.setFromUnitVectors(up, lineDirection.normalize());
      lineDummy.scale.set(1, Math.max(0.001, length), 1);
      lineDummy.updateMatrix();
      tube.setMatrixAt(i - 1, lineDummy.matrix);
    }
    tube.instanceMatrix.needsUpdate = true;
    joints.instanceMatrix.needsUpdate = true;
  }

  function update(dt, time) {
    const pending = (shown.cells.length - common) + (target.length - common);
    const rate = (1 / STEP_TIME) * Math.max(1, pending * 0.75);
    if (shown.cells.length > common) {
      shown.t -= dt * rate;
      if (shown.t <= 0) { shown.cells.pop(); shown.t = 1; }
      dirty = true;
    } else if (target.length > shown.cells.length) {
      if (shown.t >= 1) { shown.cells.push(target[shown.cells.length]); common++; shown.t = 0; }
      shown.t = Math.min(1, shown.t + dt * rate);
      dirty = true;
    } else if (shown.t < 1) {
      shown.t = Math.min(1, shown.t + dt * rate);
      dirty = true;
    }
    if (bulge >= 0) {
      bulge += dt * 16;
      if (bulge > shown.cells.length + 2) bulge = -1;
      dirty = true;
    }
    if (dirty) { rebuildLine(); dirty = false; stage.invalidateShadows?.(); stage.wake(0.3); }
    if (fx.confetti.alive || fx.sparks.alive) stage.wake(0.3);
    // The head sheds a sparkle or two while the line is on the move.
    if (!stage.reduced && shown.t < 1 && time > sparkleAt) {
      sparkleAt = time + 0.08;
      fx.sparks.burst({ origin: head.position, count: 1, colours: ['#ffffff', accent], speed: [0.3, 0.8], spread: Math.PI, gravityPull: -0.6, airDrag: 2, lifespan: [0.25, 0.45], size: [0.04, 0.04], spinRate: 3 });
    }
    nextRing.visible = nextNumber <= puzzle.waypoints.length;
    if (nextRing.visible) {
      const cell = puzzle.waypoints[nextNumber - 1];
      nextRing.position.set(cellX(cell), TILE_H + 0.105 + tiles[cell].position.y, cellZ(cell));
      const pulse = stage.reduced ? 1 : 1 + Math.sin(time * 3) * 0.045;
      nextRing.scale.set(pulse, pulse, 1);
    }

    for (let cell = 0; cell < N; cell++) {
      const tile = tiles[cell];
      const data = tile.userData;
      const on = onLine[cell] === 1;
      const glow = on ? 0.5 : hovered === cell ? 0.2 : 0;
      const lift = hovered === cell && !on ? 0.05 : 0;
      const hinted = time < hintUntil && hintCells.has(cell);
      if (data.glow === glow && data.lift === lift && data.press === 0 && data.shake === 0 && data.hopAt < 0 && rippleAt[cell] < 0 && !hinted && !data.hinted) continue;
      data.hinted = hinted;
      data.glow = ease(data.glow, on ? 0.5 : hovered === cell ? 0.2 : 0, dt, 12);
      // Covered tiles show their candy colour; the accent glow stays a tint.
      data.lift = ease(data.lift, hovered === cell && !on ? 0.05 : 0, dt, 14);
      data.press = Math.max(0, data.press - dt * 5);
      data.shake = Math.max(0, data.shake - dt * 4);
      let hop = 0;
      if (data.hopAt >= 0) {
        const u = (time - data.hopAt) / 0.5;
        if (u >= 1) data.hopAt = -1;
        else if (u > 0) hop = Math.sin(u * Math.PI);
      }
      let wave = 0;
      if (rippleAt[cell] >= 0) {
        const u = (time - rippleAt[cell]) / 0.45;
        if (u >= 1) rippleAt[cell] = -1;
        else if (u > 0) wave = Math.sin(u * Math.PI) * rippleStrength;
      }
      const emissive = tile.material.emissive;
      emissive.copy(hinted && hintMistake ? mistakeColour : accentColour);
      if (wave > 0) emissive.lerp(rippleColour, Math.min(1, wave));
      // A solved board runs a rainbow along the line as the tiles hop.
      if (hop > 0 && data.hue >= 0) emissive.setHSL((data.hue + time * 0.15) % 1, 1, 0.6, THREE.SRGBColorSpace);
      tile.material.emissiveIntensity = data.glow * 0.18 + data.press * 0.7 + hop * 0.5 + wave * 0.24
        + (hinted ? 0.5 + (stage.reduced ? 0 : Math.sin(time * 6) * 0.2) : 0);
      if (hinted) stage.wake(0.3);
      tile.material.color.lerpColors(data.base, data.lit, Math.min(1, data.glow * 2));
      tile.position.y = stage.reduced ? 0 : data.lift - data.press * 0.06 + hop * 0.18 + wave * 0.07;
      tile.position.x = cellX(cell) + (stage.reduced ? 0 : Math.sin(time * 60) * 0.04 * data.shake);
    }
    for (const [cell, puck] of pucks) {
      const data = puck.userData;
      const reached = onLine[cell] === 1;
      if (reached && !data.reached) data.pulse = 1;
      if (reached === data.reached && data.pulse === 0 && data.glow === (reached ? 0.12 : 0) && puck.position.y === TILE_H + 0.045 + tiles[cell].position.y) continue;
      data.reached = reached;
      const previousY = puck.position.y, previousScale = puck.scale.x;
      data.glow = ease(data.glow, reached ? 0.12 : 0, dt, 10);
      data.pulse = Math.max(0, data.pulse - dt * 3);
      puck.material.emissiveIntensity = data.glow + data.pulse * 0.15;
      puck.material.color.set('#ffffff').lerp(accentColour, reached ? 0.23 : 0);
      const scale = stage.reduced ? 1 : 1 + Math.sin(data.pulse * Math.PI) * 0.22;
      puck.scale.set(scale, 1, scale);
      puck.position.y = TILE_H + 0.045 + tiles[cell].position.y;
      if (puck.position.y !== previousY || puck.scale.x !== previousScale) stage.invalidateShadows?.();
    }
    for (const wall of walls.values()) {
      if (wall.userData.flash === 0 && wall.position.y === 0) continue;
      wall.userData.flash = Math.max(0, wall.userData.flash - dt * 4);
      wall.material.emissiveIntensity = 0.9 + wall.userData.flash * 2.6;
      wall.position.y = stage.reduced ? 0 : Math.sin(time * 50) * 0.03 * wall.userData.flash;
      stage.invalidateShadows?.();
    }
    linePulse = Math.max(0, linePulse - dt * 1.2);
    lineMaterial.emissiveIntensity = LINE_GLOW + linePulse * 0.6;
    headShake = Math.max(0, headShake - dt * 5);
    // Turn the short way round to the direction of travel.
    const swing = Math.atan2(Math.sin(wantHeading - heading), Math.cos(wantHeading - heading));
    if (Math.abs(swing) > 0.002) { heading += swing * (stage.reduced ? 1 : 1 - Math.exp(-dt * 18)); stage.wake(0.1); }
    head.rotation.y = heading + (stage.reduced ? 0 : Math.sin(time * 40) * 0.35 * headShake);
    crawler.update(stage.reduced ? 1 : time);
    const beat = 1.18 * (stage.reduced ? 1 : 1 + headShake * 0.2);
    if (head.scale.x !== beat) {
      head.scale.set(beat, beat, beat);
      stage.invalidateShadows?.();
    }
    lamp.intensity = 1.6 + (stage.reduced ? 0 : Math.sin(time * 4) * 0.4) + linePulse * 4;
    tileBatch.flush();
    fx.confetti.update(dt);
    fx.sparks.update(dt);
  }
  const stopFrames = stage.onFrame(update);

  const wallKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);

  return {
    /* The cell under a point on the table, or -1 off the board. */
    cellAt(point) {
      const c = Math.round(point.x / CELL + mid), r = Math.round(point.z / CELL + mid);
      return c < 0 || c >= n || r < 0 || r >= n ? -1 : r * n + c;
    },
    hover(cell) { if (cell !== hovered) { hovered = cell; stage.wake(); } },
    /* The middle of a cell's top, on the table. */
    centre(cell) { return new THREE.Vector3(cellX(cell), TILE_H, cellZ(cell)); },
    /* `settled` shows the line as it stands, without growing it, as
       after a change of theme. */
    setPath(cells, settled = false) {
      hintCells.clear();
      const grew = !settled && cells.length > target.length;
      const shrank = !settled && cells.length < target.length;
      target = cells.slice();
      common = 0;
      while (common < shown.cells.length && common < target.length && shown.cells[common] === target[common]) common++;
      nextNumber = 2;
      for (const cell of cells) if (puzzle.numbers[cell]) nextNumber = puzzle.numbers[cell] + 1;
      if (settled) { shown.cells = cells.slice(); common = shown.cells.length; shown.t = 1; dirty = true; stage.wake(); return; }
      const head = cells[cells.length - 1];
      if (grew) {
        tiles[head].userData.press = 1;
        const number = puzzle.numbers[head];
        // Every step sends a small ripple across the board; a number reached
        // sends a bright one and lights the ground.
        ripple(head, number ? '#ffffff' : accent, number ? 0.6 : 0.25);
        fx.sparks.burst({ origin: at(head), count: stage.reduced ? 0 : number ? 26 : 4, colours: ['#ffffff', accent, theme.wall || '#f6d155'], speed: [0.8, number ? 3 : 1.4], spread: 1.3, gravityPull: number ? 2 : -0.5, airDrag: 2, lifespan: [0.3, number ? 0.9 : 0.5], size: [0.06, 0.06], spinRate: 5 });
        if (number) { bulge = stage.reduced ? -1 : 0; stage.pulse(at(head), accent, 1); stage.kick(0.6); }
      } else if (shrank) {
        ripple(head, '#ffffff', 0.2);
      }
      stage.wake();
    },
    /* The line was pushed against a wall, or at a number out of turn. */
    bump(from, to) {
      const wall = walls.get(wallKey(from, to));
      if (wall) wall.userData.flash = 1;
      else tiles[to].userData.shake = 1;
      headShake = 1;
      stage.wake();
    },
    /* Cells removed by the player flare once. */
    flare(cells) {
      for (const cell of cells) tiles[cell].userData.press = 1;
      stage.wake();
    },
    /* Show guidance without adding or removing any part of the line. */
    showHint(cells, { mistake = false } = {}) {
      hintCells = new Set(cells);
      hintMistake = mistake;
      hintUntil = stage.time + 5;
      stage.wake(5.2);
    },
    celebrate() {
      const time = stage.time;
      if (!stage.reduced) target.forEach((cell, i) => { tiles[cell].userData.hopAt = time + 0.1 + i * 0.03; tiles[cell].userData.hue = i / target.length; });
      linePulse = 0.7;
      ripple(target[target.length - 1], '#ffffff', 1.2);
      stage.pulse(new THREE.Vector3(0, 0.5, 0), '#ffffff', 1.4);
      stage.kick(1.3);
      stage.wake(4);
      const colours = theme.palette || [accent, '#f6d155', '#ffffff', '#f29e8e', '#9fb8ff'];
      fx.confetti.burst({ origin: new THREE.Vector3(0, 1, 0), count: stage.reduced ? 0 : 220, colours, speed: [4, 9], spread: 0.9, gravityPull: 8, lifespan: [1.4, 2.6], size: [0.14, 0.09], scatter: n * 0.6 });
      if (!stage.reduced) target.filter((_, i) => i % 3 === 0).forEach((cell, i) => {
        const timer = setTimeout(() => {
          celebrationTimers.delete(timer);
          fx.sparks.burst({ origin: new THREE.Vector3(cellX(cell), LINE_Y, cellZ(cell)), count: 10, colours: [accent, '#ffffff'], speed: [0.6, 1.8], spread: 1.2, gravityPull: 1.5, airDrag: 2, lifespan: [0.5, 0.9], size: [0.06, 0.06], spinRate: 4 });
        }, 100 + i * 90);
        celebrationTimers.add(timer);
      });
    },
    dispose() {
      stopFrames();
      for (const timer of celebrationTimers) clearTimeout(timer);
      stage.scene.remove(group);
      stage.invalidateShadows?.();
      stage.afterRender(() => {
        tileBatch.dispose();
        tube.dispose();
        joints.dispose();
        for (const item of disposables) item.dispose();
      });
    },
  };
}
