/* Patcher — the board on the table: clue tiles, the patches that drop onto
   them, the ghost of the patch being drawn, and the hint outline. */
import * as THREE from 'three';
import { createTileBatch } from '../../shared/tiles.js';
import { slabGeometry, cluePainter, facePainter, FACES, labelSheet } from '../../shared/slab.js';
import { createKit, clayMaterial } from '../../shared/kit.js';
import { createTray, createWalls, createObstacles } from '../../shared/tray.js';

const CELL = 1;
const TILE = 0.88, TILE_H = 0.14, TILE_R = 0.15;
const LABEL = 0.76;
const PATCH_H = 0.26, PATCH_GAP = 0.16, PATCH_R = 0.17;
const DROP_FROM = 0.48;
/* The patch being drawn: a rounded outline with a faint fill, drawn by
   distance on one flat quad. It takes any size without a new geometry, so
   dragging across the board allocates nothing. */
const FRAME_VERTEX = /* glsl */ `
uniform vec2 uSize;
varying vec2 vAt;
void main() {
  vAt = (uv - 0.5) * (uSize + 0.08);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy * (uSize + 0.08), 0.0, 1.0);
}`;
const FRAME_FRAGMENT = /* glsl */ `
uniform vec2 uSize;
uniform vec3 uColour;
uniform float uFill;
varying vec2 vAt;
void main() {
  vec2 q = abs(vAt) - uSize * 0.5 + ${PATCH_R};
  float distance = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - ${PATCH_R};
  float soft = fwidth(distance);
  float inside = 1.0 - smoothstep(-soft, soft, distance);
  float rim = smoothstep(-0.05 - soft, -0.05 + soft, distance);
  gl_FragColor = vec4(uColour * mix(1.0, 1.5, rim), inside * mix(uFill, 0.95, rim));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
/* Patches are cloth: a print in a paler or deeper shade of their own colour
   and a line of stitches along the hem. */
const CLOTH = /* glsl */ `
{
  float top = smoothstep(0.6, 0.95, vClothUp);
  vec2 c = vCloth * 3.0;
  float ink = 0.0;
  if (uPrint < 0.5) { vec2 g = fract(c * 0.8 + 0.5 * mod(floor(c.yy * 0.8), 2.0) * vec2(1.0, 0.0)) - 0.5; ink = 1.0 - smoothstep(0.17, 0.2, length(g)); }
  else if (uPrint < 1.5) ink = smoothstep(0.46, 0.5, abs(fract((c.x + c.y) * 0.55) - 0.5) * 2.0);
  else if (uPrint < 2.5) ink = 0.5 * (step(0.5, fract(c.x * 0.6)) + step(0.5, fract(c.y * 0.6)));
  else if (uPrint < 3.5) ink = smoothstep(0.42, 0.5, abs(fract(c.y * 0.6 + abs(fract(c.x * 0.6) - 0.5) * 0.9) - 0.5) * 2.0);
  else { vec2 g = fract(c * 0.7) - 0.5; float a = atan(g.y, g.x); ink = 1.0 - smoothstep(0.02, 0.05, length(g) - 0.19 - 0.09 * cos(a * 5.0)); }
  diffuseColor.rgb *= mix(1.0, mix(0.9, 1.16, ink), top);
  vec2 q = abs(vCloth) - uHalf + ${PATCH_R};
  float hem = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - ${PATCH_R} + 0.115;
  float along = q.x > q.y ? vCloth.y : vCloth.x;
  float stitch = (1.0 - smoothstep(0.013, 0.022, abs(hem))) * smoothstep(0.36, 0.42, abs(fract(along * 4.5) - 0.5) * 2.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), stitch * top * 0.85);
}`;
function clothe(material, print, patch) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uPrint = { value: print };
    shader.uniforms.uHalf = { value: new THREE.Vector2(patch.w * CELL - PATCH_GAP, patch.h * CELL - PATCH_GAP).multiplyScalar(0.5) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vCloth;\nvarying float vClothUp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCloth = position.xz;\nvClothUp = normal.y;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uPrint;\nuniform vec2 uHalf;\nvarying vec2 vCloth;\nvarying float vClothUp;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + CLOTH);
  };
  material.customProgramCacheKey = () => 'puzzle-cloth-v1';
  return material;
}
const ease = (value, goal, dt, speed) => {
  const next = value + (goal - value) * (1 - Math.exp(-dt * speed));
  return Math.abs(next - goal) < 0.0001 ? goal : next;
};

/* A ribbon over the seam of two cells, its bow on the seam. */
function bowPiece() {
  const kit = createKit(), silk = { shade: false, glow: 0.12 }, pink = '#ff4f8f';
  kit.put('box', '#ffd0e2', [0, 0, 0], [0.1, 0.03, 0.42], [0, 0, 0], silk);
  for (const s of [-1, 1]) {
    kit.put('ball', pink, [s * 0.15, 0.08, 0], [0.13, 0.07, 0.09], [0, 0, s * 0.35], silk);
    kit.put('ball', '#c92566', [s * 0.17, 0.1, 0.02], [0.07, 0.045, 0.05], [0, 0, s * 0.35], silk);
    kit.put('box', pink, [s * 0.07, 0.03, 0.08], [0.07, 0.025, 0.2], [0, s * 0.6, 0], silk);
  }
  kit.put('ball', '#ff86b4', [0, 0.09, 0], [0.065, 0.065, 0.075], [0, 0, 0], silk);
  return kit.geometry();
}

export function createBoard(stage, puzzle, { accent, fx, theme = {} }) {
  const n = puzzle.size, N = n * n;
  const group = new THREE.Group();
  stage.scene.add(group);
  const mid = (n - 1) / 2;
  const cellX = (cell) => ((cell % n) - mid) * CELL;
  const cellZ = (cell) => (Math.floor(cell / n) - mid) * CELL;
  const rectCentre = (rect) => [(rect.x + (rect.w - 1) / 2 - mid) * CELL, (rect.y + (rect.h - 1) / 2 - mid) * CELL];
  const within = (rect, cell) => cell % n >= rect.x && cell % n < rect.x + rect.w && Math.floor(cell / n) >= rect.y && Math.floor(cell / n) < rect.y + rect.h;
  const accentColour = new THREE.Color(accent);
  const disposables = [];

  const tray = createTray(stage, group, n, theme);
  const obstacles = createObstacles(stage, group, n, puzzle.holes, theme);
  const fences = createWalls(stage, group, n, puzzle.fences || [], theme);
  const holes = new Set(puzzle.holes);
  disposables.push(tray, obstacles, fences);
  const bowShape = puzzle.bows ? bowPiece() : null, silk = clayMaterial({ value: 0 }, { roughness: 0.4 });
  const bows = (puzzle.bows || []).map(([a, b]) => {
    const mesh = new THREE.Mesh(bowShape, silk);
    mesh.scale.setScalar(1.2);
    mesh.position.set((cellX(a) + cellX(b)) / 2, TILE_H, (cellZ(a) + cellZ(b)) / 2);
    if (b - a === 1) mesh.rotation.y = Math.PI / 2;
    mesh.castShadow = true;
    group.add(mesh);
    return { a, b, mesh, shake: 0 };
  });
  if (bowShape) disposables.push(bowShape);
  disposables.push(silk);

  const tileGeometry = slabGeometry(TILE, TILE, TILE_H, TILE_R, 0.035);
  const tileBatch = createTileBatch(stage, tileGeometry, N, {
    finish: 'inset', roughness: 0.38, metalness: 0.03, clearcoat: 0.42,
    clearcoatRoughness: 0.28, envMapIntensity: 0.55,
  });
  const { tiles } = tileBatch;
  group.add(tileBatch.mesh);
  const clueOf = new Int16Array(N).fill(-1);
  puzzle.clues.forEach((clue, k) => { clueOf[clue.cell] = k; });
  // Pale ink for the keys and dark ink for the patches, each drawn once per
  // board. A denser board shows smaller keys and takes smaller squares.
  const sheetSize = Math.min(256, Math.round(1440 / n));
  const keyLabels = labelSheet(puzzle.clues.map((clue) => cluePainter(clue, theme.clue || '#f6e7b8')), { size: sheetSize, intensity: 1.08 });
  const patchLabels = labelSheet([...puzzle.clues.map((clue) => cluePainter(clue, '#1a1420')), ...Array.from({ length: FACES }, (_, i) => facePainter(i))], { size: sheetSize });
  disposables.push(keyLabels, patchLabels);
  for (let cell = 0; cell < N; cell++) {
    // Satin keys retain their theme colour beneath soft studio reflections.
    const blend = ((cell % n) + Math.floor(cell / n)) / Math.max(1, 2 * (n - 1));
    const base = new THREE.Color(theme.tileA || '#221a3b').lerp(new THREE.Color(theme.tileB || '#3d192b'), blend)
      .multiplyScalar(((cell % n) + Math.floor(cell / n)) % 2 ? 0.94 : 1.12); // a faint checkerboard helps counting
    const mesh = tiles[cell];
    mesh.material.color.copy(base);
    mesh.material.emissive.copy(accentColour);
    // A missing cell keeps its place in the batch, out of sight under the ground.
    mesh.position.set(cellX(cell), holes.has(cell) ? -9 : 0, cellZ(cell));
    mesh.userData = { glow: 0, lift: 0, press: 0, label: null };
    if (clueOf[cell] >= 0) {
      const label = keyLabels.mesh(clueOf[cell], LABEL);
      label.position.y = TILE_H + 0.002;
      mesh.add(label);
      mesh.userData.label = label;
    }
    group.add(mesh);
  }

  const patchGeometry = (w, h) => slabGeometry(w * CELL - PATCH_GAP, h * CELL - PATCH_GAP, PATCH_H, PATCH_R, 0.045);
  const patches = new Map();
  const lifting = [];
  const coveredBy = new Int16Array(N).fill(-1);

  const ghostMaterial = new THREE.ShaderMaterial({
    vertexShader: FRAME_VERTEX, fragmentShader: FRAME_FRAGMENT,
    uniforms: { uSize: { value: new THREE.Vector2(1, 1) }, uColour: { value: accentColour.clone() }, uFill: { value: 0.14 } },
    transparent: true, depthTest: false, depthWrite: false,
  });
  const ghost = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), ghostMaterial);
  ghost.rotation.x = -Math.PI / 2;
  ghost.frustumCulled = false;
  ghost.visible = false;
  ghost.renderOrder = 3;
  group.add(ghost);
  disposables.push(ghost.geometry);
  const hintMaterial = new THREE.MeshBasicMaterial({ color: accentColour, transparent: true, opacity: 0.3, depthWrite: false });
  const hintGhost = new THREE.Mesh(patchGeometry(1, 1), hintMaterial);
  hintGhost.visible = false;
  hintGhost.renderOrder = 3;
  group.add(hintGhost);
  disposables.push(ghostMaterial, hintMaterial);

  tileBatch.flush();
  stage.invalidateShadows?.();
  stage.frame(tray.half, tray.half);

  let hovered = -1;
  let ghostShake = 0;
  let rejectUntil = -1;
  let hintUntil = -1;
  let hoveredPatch = null;
  let previewKey = null;
  /* The patches wake up: a face in place of the clue. */
  function smile(entry) {
    if (entry.awake) return;
    entry.awake = true;
    const { patch, mesh } = entry;
    mesh.children[0].visible = false;
    const face = patchLabels.mesh(puzzle.clues.length + patch.clue % FACES, Math.min(1.35, Math.min(patch.w, patch.h) * 0.92));
    face.position.y = PATCH_H + 0.002;
    mesh.add(face);
  }
  // A ripple: every tile rises and flashes in turn by its distance from a move.
  const rippleAt = new Float32Array(N).fill(-1);
  const rippleColour = new THREE.Color(accent);
  let rippleStrength = 1;
  function ripple(fromX, fromZ, colour, strength = 1) {
    rippleColour.set(colour);
    rippleStrength = strength;
    for (let cell = 0; cell < N; cell++) {
      rippleAt[cell] = stage.time + (Math.abs(cellX(cell) - fromX) + Math.abs(cellZ(cell) - fromZ)) * 0.04;
    }
    stage.wake(1.5);
  }

  function patchAt(cell) {
    return coveredBy[cell] >= 0 ? patches.get(coveredBy[cell]) : null;
  }

  function update(dt, time) {
    hoveredPatch = hovered >= 0 ? patchAt(hovered) : null;
    let busy = lifting.length > 0 || fx.confetti.alive || fx.dust.alive;
    for (let cell = 0; cell < N; cell++) {
      if (holes.has(cell)) continue;
      const tile = tiles[cell];
      const data = tile.userData;
      const free = coveredBy[cell] < 0;
      const glow = hovered === cell && free ? 0.16 : 0;
      const lift = hovered === cell && free ? 0.035 : 0;
      if (data.glow === glow && data.lift === lift && data.press === 0 && rippleAt[cell] < 0) continue;
      data.glow = ease(data.glow, hovered === cell && free ? 0.16 : 0, dt, 12);
      data.lift = ease(data.lift, lift, dt, 14);
      data.press = Math.max(0, data.press - dt * 5);
      let wave = 0;
      if (rippleAt[cell] >= 0) {
        const u = (time - rippleAt[cell]) / 0.45;
        if (u >= 1) rippleAt[cell] = -1;
        else if (u > 0) wave = Math.sin(u * Math.PI) * rippleStrength;
      }
      tile.material.emissive.copy(wave > 0 ? rippleColour : accentColour);
      tile.material.emissiveIntensity = data.glow + wave * 0.24;
      tile.position.y = stage.reduced ? 0 : data.lift - data.press * 0.06 + wave * 0.06;
      if (wave > 0) busy = true;
    }
    for (const entry of patches.values()) {
      const { mesh, patch } = entry;
      const wasY = mesh.position.y, wasScale = mesh.scale.y;
      const isHovered = hoveredPatch === entry;
      const bob = !stage.reduced && isHovered ? 0.035 : 0;
      if (entry.state === 'rest' && entry.settled && entry.hopAt < 0 && entry.lift === bob && entry.hovered === isHovered) continue;
      entry.hovered = isHovered;
      if (entry.state === 'drop') {
        busy = true;
        entry.t = stage.reduced ? 1 : Math.min(1, entry.t + dt / 0.18);
        mesh.position.y = TILE_H + (1 - entry.t * entry.t) * DROP_FROM;
        if (entry.t >= 1) {
          entry.state = 'rest';
          const [x, z] = rectCentre(patch);
          entry.landed = time;
          for (let j = 0; j < patch.h; j++) for (let i = 0; i < patch.w; i++) tiles[(patch.y + j) * n + patch.x + i].userData.press = 1;
          // The landing runs a ripple out across the board in the patch's
          // colour and glows in the backdrop. Gentle, since a move lands
          // many times a game: the colour should tint the board, not wash
          // over it.
          ripple(x, z, entry.colour, 0.3);
          stage.pulse(new THREE.Vector3(x, TILE_H, z), entry.colour, 0.6);
          fx.dust.burst({
            origin: new THREE.Vector3(x, TILE_H + 0.05, z), count: stage.reduced ? 0 : Math.min(18, 6 + Math.ceil(patch.w * patch.h * 1.5)),
            colours: [entry.colour, '#ffffff'], speed: [0.8, 2.2], direction: new THREE.Vector3(0, 0.35, 0), spread: 1.5,
            gravityPull: 2.5, airDrag: 2.5, lifespan: [0.35, 0.7], size: [0.07, 0.05], spinRate: 6,
            scatter: Math.max(patch.w, patch.h) * 0.8,
          });
          entry.onLand?.();
        }
      } else {
        const u = time - entry.landed;
        // Start the spring at zero so landing never jumps in scale.
        const spring = !stage.reduced && u < 1.2 ? Math.exp(-9 * u) * Math.sin(20 * u) : 0;
        if (u < 1.2 || entry.hopAt >= 0) busy = true;
        let hop = 0;
        if (entry.hopAt >= 0) {
          const v = (time - entry.hopAt) / 0.5;
          if (v >= 1) entry.hopAt = -1;
          else if (v > 0) {
            if (entry.hue >= 0) smile(entry);
            if (!stage.reduced) hop = Math.sin(v * Math.PI);
          }
        }
        entry.lift = ease(entry.lift, bob, dt, 14);
        if (entry.lift !== bob) busy = true;
        mesh.scale.set(1 + 0.06 * spring, 1 - 0.16 * spring, 1 + 0.06 * spring);
        mesh.position.y = TILE_H + entry.lift + hop * 0.28;
        // A solved board runs a rainbow across the patches as they hop.
        if (hop > 0 && entry.hue >= 0) mesh.material.emissive.setHSL((entry.hue + time * 0.15) % 1, 1, 0.6, THREE.SRGBColorSpace);
        else mesh.material.emissive.set(entry.colour);
        mesh.material.emissiveIntensity = 0.06 + hop * 0.35 + (isHovered ? 0.12 : 0);
        entry.settled = u >= 1.2 && entry.hopAt < 0;
      }
      if (mesh.position.y !== wasY || mesh.scale.y !== wasScale) stage.invalidateShadows?.();
    }
    for (let i = lifting.length - 1; i >= 0; i--) {
      const entry = lifting[i];
      entry.t = stage.reduced ? 1 : Math.min(1, entry.t + dt / 0.14);
      const t = entry.t;
      entry.mesh.position.y = TILE_H + (stage.reduced ? 0 : t * 0.32);
      const s = 1 - 0.5 * t * t;
      entry.mesh.scale.set(s, s, s);
      entry.mesh.material.opacity = 1 - t;
      if (t >= 1) {
        group.remove(entry.mesh);
        entry.mesh.material.dispose();
        lifting.splice(i, 1);
      }
    }
    fences.update(dt, time);
    for (const bow of bows) {
      // On a patch a bow lies on top of the cloth.
      const patch = patchAt(bow.a), goal = patch && patch.state === 'rest' ? patch.mesh.position.y + PATCH_H : TILE_H;
      if (bow.mesh.position.y === goal && !bow.shake) continue;
      bow.mesh.position.y = stage.reduced ? goal : ease(bow.mesh.position.y, goal, dt, 24);
      bow.shake = Math.max(0, bow.shake - dt * 3);
      bow.mesh.rotation.z = stage.reduced ? 0 : Math.sin(time * 45) * 0.35 * bow.shake;
      stage.invalidateShadows?.();
      busy = true;
    }
    ghostShake = Math.max(0, ghostShake - dt * 4);
    if (rejectUntil >= 0 && time >= rejectUntil) {
      rejectUntil = -1;
      ghost.visible = false;
      previewKey = null;
    }
    if (ghost.visible) {
      ghost.position.x += (stage.reduced ? 0 : Math.sin(time * 60) * 0.05 * ghostShake) - (ghost.userData.shakeX || 0);
      ghost.userData.shakeX = stage.reduced ? 0 : Math.sin(time * 60) * 0.05 * ghostShake;
      // A held selection breathes at the ambient cadence; it does not
      // keep the entire renderer at the active frame rate.
      ghostMaterial.uniforms.uFill.value = 0.14 + (stage.reduced ? 0 : Math.sin(time * 3) * 0.015);
    }
    if (hintGhost.visible) {
      hintMaterial.opacity = 0.24 + (stage.reduced ? 0 : Math.sin(time * 3) * 0.05);
      if (time > hintUntil) hintGhost.visible = false;
    }
    tileBatch.flush();
    fx.confetti.update(dt);
    fx.dust.update(dt);
    if (busy) stage.wake(0.3);
  }
  const stopFrames = stage.onFrame(update);

  return {
    group,
    cellAt(point, clamp = false) {
      let c = Math.round(point.x / CELL + mid), r = Math.round(point.z / CELL + mid);
      if (clamp) { c = Math.max(0, Math.min(n - 1, c)); r = Math.max(0, Math.min(n - 1, r)); }
      return c < 0 || c >= n || r < 0 || r >= n ? -1 : r * n + c;
    },
    hover(cell) { if (cell !== hovered) { hovered = cell; stage.wake(); } },
    /* The middle of a cell's top, on the table. */
    centre(cell) { return new THREE.Vector3(cellX(cell), TILE_H, cellZ(cell)); },
    /* The patch being drawn, or null for none. */
    preview(rect, ok) {
      const key = rect ? `${rect.x}:${rect.y}:${rect.w}:${rect.h}:${ok}` : null;
      if (key === previewKey && rejectUntil < 0) return;
      previewKey = key;
      rejectUntil = -1;
      if (!rect) { ghost.visible = false; return; }
      const [x, z] = rectCentre(rect);
      ghost.position.set(x, TILE_H + 0.06, z);
      ghost.userData.shakeX = 0;
      ghostMaterial.uniforms.uSize.value.set(rect.w * CELL - PATCH_GAP, rect.h * CELL - PATCH_GAP);
      ghostMaterial.uniforms.uColour.value.set(ok ? accent : '#ff6b6b');
      ghost.visible = true;
      stage.wake();
    },
    reject(rect) {
      for (const [a, b] of puzzle.fences || []) if (within(rect, a) && within(rect, b)) fences.flash(a, b);
      if (rect) for (const bow of bows) if (within(rect, bow.a) !== within(rect, bow.b)) bow.shake = 1;
      if (rect) this.preview(rect, false);
      ghostShake = stage.reduced ? 0 : 1;
      rejectUntil = stage.time + 0.35;
      stage.wake(0.5);
    },
    /* A patch drops onto the board in its colour, with the clue on top;
       `settled` puts it straight down, as after a change of theme. */
    place(patch, colour, onLand, settled = false) {
      hintGhost.visible = false;
      const material = clothe(stage.material({ color: colour, roughness: 0.55, metalness: 0, emissive: colour, emissiveIntensity: 0.06, clearcoat: 0.35, clearcoatRoughness: 0.3, envMapIntensity: 0.6 }), patch.clue % 5, patch);
      const mesh = new THREE.Mesh(patchGeometry(patch.w, patch.h), material);
      const [x, z] = rectCentre(patch);
      mesh.position.set(x, TILE_H + (settled ? 0 : DROP_FROM), z);
      mesh.castShadow = mesh.receiveShadow = true;
      const clue = puzzle.clues[patch.clue];
      const label = patchLabels.mesh(patch.clue, LABEL);
      label.position.set(cellX(clue.cell) - x, PATCH_H + 0.002, cellZ(clue.cell) - z);
      mesh.add(label);
      group.add(mesh);
      const tileLabel = tiles[clue.cell].userData.label;
      if (tileLabel) tileLabel.visible = false;
      for (let j = 0; j < patch.h; j++) for (let i = 0; i < patch.w; i++) coveredBy[(patch.y + j) * n + patch.x + i] = patch.clue;
      patches.set(patch.clue, { patch, mesh, colour, state: settled ? 'rest' : 'drop', t: 0, landed: settled ? -10 : 0, settled, hovered: false, lift: 0, hopAt: -1, hue: -1, onLand });
      stage.invalidateShadows?.();
      stage.wake(2);
    },
    lift(clueIndex) {
      const entry = patches.get(clueIndex);
      if (!entry) return;
      hintGhost.visible = false;
      patches.delete(clueIndex);
      for (let cell = 0; cell < N; cell++) if (coveredBy[cell] === clueIndex) coveredBy[cell] = -1;
      entry.mesh.material.transparent = true;
      entry.mesh.castShadow = false;
      stage.invalidateShadows?.();
      lifting.push({ mesh: entry.mesh, t: 0 });
      const tileLabel = tiles[puzzle.clues[clueIndex].cell].userData.label;
      if (tileLabel) tileLabel.visible = true;
      const [x, z] = rectCentre(entry.patch);
      ripple(x, z, '#ffffff', 0.3);
      fx.dust.burst({
        origin: new THREE.Vector3(x, TILE_H + 0.2, z), count: stage.reduced ? 0 : 8, colours: [entry.colour],
        speed: [0.4, 1.2], spread: 1.4, gravityPull: -0.5, airDrag: 2, lifespan: [0.3, 0.6], size: [0.05, 0.05], scatter: 0.6,
      });
    },
    /* Outline the patch a hint points at, for a few seconds. */
    show(rect, { mistake = false } = {}) {
      hintGhost.geometry = patchGeometry(rect.w, rect.h);
      const [x, z] = rectCentre(rect);
      hintGhost.position.set(x, TILE_H + (mistake ? PATCH_H + 0.025 : 0.06), z);
      hintMaterial.color.set(mistake ? '#ff7777' : accent);
      hintGhost.visible = true;
      hintUntil = stage.time + 5;
      stage.wake(5.2);
    },
    clearHint() { hintGhost.visible = false; },
    wakeAll() { for (const entry of patches.values()) smile(entry); },
    celebrate() {
      const time = stage.time;
      const order = [...patches.values()].sort((a, b) => (a.patch.x + a.patch.y) - (b.patch.x + b.patch.y));
      order.forEach((entry, i) => { entry.hopAt = time + 0.1 + i * 0.05; entry.hue = i / order.length; });
      ripple(0, 0, '#ffffff', 1.2);
      stage.pulse(new THREE.Vector3(0, 0.5, 0), '#ffffff', 1.4);
      stage.kick(1.3);
      stage.wake(4);
      const colours = [...(theme.palette || []), '#ffffff'];
      fx.confetti.burst({ origin: new THREE.Vector3(0, 1.2, 0), count: stage.reduced ? 0 : 180, colours, speed: [4, 9], spread: 0.9, gravityPull: 8, lifespan: [1.4, 2.6], size: [0.14, 0.09], scatter: n * 0.6 });
    },
    dispose() {
      stopFrames();
      stage.scene.remove(group);
      stage.invalidateShadows?.();
      stage.afterRender(() => {
        tileBatch.dispose();
        for (const entry of patches.values()) entry.mesh.material.dispose();
        for (const entry of lifting) entry.mesh.material.dispose();
        for (const item of disposables) item.dispose();
      });
    },
  };
}
