/* Everything built on the mountain: the prepared snow of the landing hill
   with its lines, the inrun on its tower, the judges, the boards, the stands
   and the people in them. */
import * as THREE from 'three';
import { INRUN, HILL, inrunAt, hillY, hillSlope, hillMark, hillHalf, xAtMark } from './model.js';
import { natural } from './terrain.js';
import { snowMaterial } from './snow.js';
import { dress } from './light.js';
import { builder, words } from './kit.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
/* The mark to beat, in metres: a green line thrown across the hill, as television draws it. 0 for none. */
export const toBeat = { value: 0 };
const UP = V(0, 1, 0);

function landingHill() {
  const position = [], normal = [], uv = [], index = [];
  const ACROSS = 24, cols = ACROSS + 5;
  let rows = 0;
  for (let x = -8; x <= HILL.end; x += 1, rows++) {
    const half = hillHalf(x), a = hillSlope(x), y = hillY(x), mark = x < 0 ? x : hillMark(x);
    for (let c = 0; c < cols; c++) {
      // Two extra columns each side: the bank out to the land, and a skirt below it.
      const k = Math.min(Math.max(c - 2, 0), ACROSS) / ACROSS * 2 - 1, out = c < 2 ? -1 : c > ACROSS + 2 ? 1 : 0;
      const skirt = c === 0 || c === cols - 1;
      const z = k * half + out * 10;
      position.push(x, out ? natural(x, z) - (skirt ? 6 : 0) : y, z);
      normal.push(Math.sin(a), Math.cos(a), 0);
      uv.push(mark, (z / half));
    }
  }
  for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) {
    const a = r * cols + c;
    index.push(a, a + 1, a + cols, a + 1, a + cols + 1, a + cols);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  const S = HILL.scale, f = (v) => (v * S).toFixed(1);
  const material = snowMaterial({
    key: `hill${HILL.hs}`, uniforms: { uBeat: toBeat },
    pars: 'varying vec2 vMark;', vertex: 'vMark = uv;', head: 'varying vec2 vMark; uniform float uBeat;',
    colour: `
      float m = vMark.x, side = abs(vMark.y), wm = fwidth(m) * 1.2 + 0.02;
      // Groomed flat, then marked by every pair of skis that has come down it.
      diffuseColor.rgb = mix(vec3(0.84, 0.875, 0.92), vec3(0.91, 0.925, 0.945), lumps);
      float ruts = texture2D(uNoise, vec2(vWorld.z * 0.55, m * 0.006)).g;
      diffuseColor.rgb *= 1.0 - 0.10 * smoothstep(0.55, 0.8, ruts) * smoothstep(1.1, 0.5, side) * smoothstep(${f(110)}, ${f(170)}, m) * smoothstep(${f(470)}, ${f(330)}, m);
      float lined = step(side, 1.0) * smoothstep(4.0, 10.0, m);
      float border = (1.0 - smoothstep(0.006, 0.006 + fwidth(side), abs(side - 0.955))) * lined;
      float to10 = abs(fract(m / 10.0 + 0.5) - 0.5) * 10.0, to5 = abs(fract(m / 5.0 + 0.5) - 0.5) * 5.0;
      float twigs = texture2D(uNoise, vWorld.zx * 1.7).g;
      float cross = (1.0 - smoothstep(0.09, 0.09 + wm, to10)) * mix(0.55, 1.0, smoothstep(0.7, 0.8, side));
      cross = max(cross, (1.0 - smoothstep(0.07, 0.07 + wm, to5)) * smoothstep(0.86, 0.88, side));
      cross *= step(${f(49)}, m) * step(m, ${f(256)}) * step(side, 0.955) * smoothstep(0.25, 0.5, twigs + 0.3);
      float red = max(1.0 - smoothstep(0.17, 0.17 + wm, abs(m - ${HILL.k}.0)), 1.0 - smoothstep(0.17, 0.17 + wm, abs(m - ${HILL.hs}.0))) * step(side, 0.955);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.11, 0.055), cross * 0.9);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.12, 0.42), border * 0.92);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.60, 0.02, 0.03), red * 0.92);
      float beat = (1.0 - smoothstep(0.11, 0.11 + wm, abs(m - uBeat))) * step(side, 0.955) * step(1.0, uBeat);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.02, 0.30, 0.08), beat * 0.85);
      totalEmissiveRadiance += vec3(0.04, 1.3, 0.22) * beat;
      snowy = 1.0 - 0.7 * max(max(cross, border), max(red, beat));`,
    relief: 'slope.y += sin(vWorld.z * 31.0) * 0.10 * exp(-far / 22.0) * step(abs(vMark.y), 1.0) * snowy;',
  });
  const mesh = new THREE.Mesh(g, material);
  mesh.receiveShadow = true;
  return mesh;
}

/* The inrun: a steel trough on a lattice, with two tracks of ice in its floor. */
function inrun(steel, concrete) {
  const group = new THREE.Group();
  const frame = (d) => {
    const at = inrunAt(d);
    return { o: V(at.x, at.y, 0), n: V(Math.sin(at.a), Math.cos(at.a), 0), a: at.a };
  };
  const spot = (f, z, n) => f.o.clone().addScaledVector(f.n, n).setZ(z);
  const position = [], normal = [], uv = [], index = [];
  const TOP = INRUN.top, H = INRUN.half;
  for (let d = 0; d <= TOP; d++) {
    const f = frame(d);
    for (const k of [-1, 1]) { position.push(f.o.x, f.o.y, k * H); normal.push(f.n.x, f.n.y, 0); uv.push(k, d); }
    if (!d) continue;
    const g = frame(d - 1), o = (d - 1) * 2;
    index.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
    const grey = d % 2 ? '#8e979f' : '#89929a';
    for (const k of [-1, 1]) {
      const q = (a, b, c, e, tint) => (k > 0 ? steel.quad(a, b, c, e, tint) : steel.quad(e, c, b, a, tint));
      // wall: inside, top, outside; then half the belly of the girder
      // The inside of the walls in panels of two greys, which go by faster and faster.
      q(spot(g, k * H, 0), spot(f, k * H, 0), spot(f, k * H, 0.62), spot(g, k * H, 0.62), Math.floor(d / 2) % 2 ? '#dfe5ea' : '#c3cbd3');
      q(spot(g, k * H, 0.62), spot(f, k * H, 0.62), spot(f, k * (H + 0.22), 0.62), spot(g, k * (H + 0.22), 0.62), '#e8ecef');
      q(spot(g, k * (H + 0.22), 0.62), spot(f, k * (H + 0.22), 0.62), spot(f, k * (H + 0.22), -1.1), spot(g, k * (H + 0.22), -1.1), grey);
      q(spot(f, 0, -1.1), spot(g, 0, -1.1), spot(g, k * (H + 0.22), -1.1), spot(f, k * (H + 0.22), -1.1), '#6d757c');
    }
    // The stairs down the left side, and the rail outside them.
    const step0 = spot(g, -H - 0.22, 0), step1 = spot(f, -H - 0.22, 0), out0 = spot(g, -H - 1.6, 0), out1 = spot(f, -H - 1.6, 0);
    steel.quad(step1, step0, out0, out1, d % 2 ? '#7d858c' : '#9aa2a9');
    steel.quad(out1, out0, spot(g, -H - 1.6, -0.3), spot(f, -H - 1.6, -0.3), '#6d757c');
    if (d % 2 === 0) steel.beam(spot(f, -H - 1.55, 0), spot(f, -H - 1.55, 1.05), 0.06, '#d8dce0');
    steel.beam(spot(g, -H - 1.55, 1.05), spot(f, -H - 1.55, 1.05), 0.06, '#d8dce0');
    if (d % 3 === 0) steel.beam(spot(f, H + 0.11, 0.62), spot(f, H + 0.11, 1.25), 0.05, '#d8dce0');
    steel.beam(spot(g, H + 0.11, 1.25), spot(f, H + 0.11, 1.25), 0.05, '#d8dce0');
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  const ice = dress(new THREE.MeshStandardMaterial({ roughness: 0.5 }), (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vAt; uniform sampler2D uNoise;')
      .replace('#include <map_fragment>', `
        float ax = abs(vAt.x) * ${H.toFixed(2)}, w = fwidth(ax);
        float frost = texture2D(uNoise, vAt * vec2(1.3, 0.21)).g, streak = texture2D(uNoise, vec2(vAt.x * 6.0, vAt.y * 0.013)).r;
        vec3 c = mix(vec3(0.80, 0.85, 0.90), vec3(0.93, 0.95, 0.97), frost);
        // two tracks cut for the skis, polished blue by them
        float track = 1.0 - smoothstep(0.062, 0.062 + w, abs(ax - 0.20));
        c = mix(c, mix(vec3(0.42, 0.62, 0.76), vec3(0.66, 0.82, 0.90), streak), track);
        float lip = (1.0 - smoothstep(0.012, 0.012 + w, abs(abs(ax - 0.20) - 0.085)));
        c = mix(c, vec3(0.97), lip * 0.6);
        float stripe = 1.0 - smoothstep(0.035, 0.035 + w, abs(ax - 1.18));
        c = mix(c, vec3(0.62, 0.03, 0.04), stripe * 0.9);
        // a mark across the floor every five metres, and the cuts the ice is laid in
        float wy = fwidth(vAt.y);
        c = mix(c, vec3(0.30, 0.36, 0.44), (1.0 - smoothstep(0.04, 0.04 + wy, abs(fract(vAt.y / 5.0 + 0.5) - 0.5) * 5.0)) * (1.0 - track) * step(ax, 1.14) * 0.55);
        c *= 1.0 - 0.10 * (1.0 - smoothstep(0.012, 0.012 + wy, abs(fract(vAt.y + 0.5) - 0.5))) * (1.0 - track);
        // the edge of the table, in fir green
        c = mix(c, vec3(0.03, 0.14, 0.06), (1.0 - smoothstep(0.28, 0.32, vAt.y)) * (1.0 - track));
        c = mix(c, vec3(0.03, 0.12, 0.42), (1.0 - smoothstep(0.1, 0.13, abs(vAt.y - ${INRUN.table.toFixed(1)}))) * (1.0 - track) * 0.8);
        diffuseColor.rgb = c;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.62, 0.16, track);');
  }, `track${HILL.hs}`);
  const floor = new THREE.Mesh(g, ice);
  floor.receiveShadow = true;
  group.add(floor);

  // Legs down to the rock, braced to each other.
  let last = null;
  for (let d = 26; d <= TOP; d += 14) {
    const f = frame(d), feet = [-1, 1].map((k) => { const x = f.o.x + 1.5, z = k * 4.6; return V(x, natural(x, z) - 1, z); });
    const heads = [-1, 1].map((k) => spot(f, k * 1.5, -1.1));
    feet.forEach((foot, i) => concrete.beam(heads[i], foot, 0.55, '#aab1b7'));
    steel.beam(heads[0], feet[1], 0.14, '#8e979f'); steel.beam(heads[1], feet[0], 0.14, '#8e979f');
    if (last) for (const i of [0, 1]) { steel.beam(last.heads[i], feet[i], 0.16, '#8e979f'); steel.beam(last.feet[i].clone().lerp(last.heads[i], 0.5), feet[i].clone().lerp(heads[i], 0.5), 0.12, '#8e979f'); }
    last = { heads, feet };
  }

  // The head of the tower: a lift shaft, and the cabin the jumpers wait in.
  const top = frame(TOP), I = new THREE.Matrix4();
  const sx = top.o.x - 4.5, base = natural(sx, 0) - 2;
  concrete.box(I, sx, (base + top.o.y + 1) / 2, 0, 4.2, (top.o.y + 1 - base) / 2, 4.2, '#b9bfc4');
  concrete.box(I, sx, top.o.y + 1.15, 0, 5.4, 0.18, 5.6, '#7d858c');
  steel.box(I, sx - 1, top.o.y + 2.9, 0, 4.2, 1.6, 5.2, '#27323c');
  concrete.box(I, sx - 0.6, top.o.y + 4.7, 0, 5.6, 0.22, 6.2, '#e8ecef');
  // Start gates: bars across the trough, the lowest one in use.
  for (let d = INRUN.gate; d < TOP - 2; d += 3.2) {
    const f = frame(d);
    steel.beam(spot(f, -H - 0.3, 0.46), spot(f, H + 0.3, 0.46), d === INRUN.gate ? 0.09 : 0.06, d === INRUN.gate ? '#c8102e' : '#d8dce0');
  }
  // The block under the table, and its face above the knoll.
  concrete.box(I, -4, (0 + hillY(0)) / 2 - 1.2, 0, 4.0, (0 - hillY(0)) / 2 + 0.1, H + 0.22, '#b9bfc4');
  return group;
}

function atlas(lines, { width = 1024, row = 128, paper, ink = '#fff', font = '700 86px' }) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = row * lines.length;
  const c = canvas.getContext('2d');
  lines.forEach((text, i) => {
    c.fillStyle = paper[i % paper.length]; c.fillRect(0, i * row, width, row);
    c.fillStyle = Array.isArray(ink) ? ink[i % ink.length] : ink; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = `${font} "Barlow Condensed", "Arial Narrow", sans-serif`;
    c.fillText(text, width / 2, i * row + row / 2 + 4);
  });
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

/* People: the near ones are Alpenslide's twelve spectators (see buildCrowd in
   fun/alpenslide/js/village.js, which this follows), drawn whole close to the
   camera, lighter beyond, and from far up the hill as the two boxes each that the
   thousands in the stands always are: from the gate they are a few pixels tall. */
const CROWD_BAY = 40, CROWD_NEAR = 45, CROWD_FAR = 170;
function people(models, whole, boxes) {
  const group = new THREE.Group();
  const coats = ['#b3152b', '#1d3f73', '#e0a021', '#2c6e5a', '#22262b', '#c9542c', '#7c8fa6', '#5a2a5c', '#ece7dd', '#3f86b5'];
  const poses = Object.keys(models).filter((name) => !name.endsWith('-far'));
  const cloth = dress(new THREE.MeshStandardMaterial({ roughness: 0.85 }), (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aPart; attribute vec4 aWho; varying vec3 vCloth; varying vec3 vWorn; uniform float uClock;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        // aPart.x: 0 jacket, 1 trousers, 2 boots, 3 skin, 4 hat, 5 gloves, 6 scarf, 7 hair, 8 sunglasses, 9 bobble, 10 brass, 11 black, 12 white
        float part = aPart.x, id = aWho.w;
        vec4 dice = fract(id * vec4(0.137, 0.53, 0.29, 0.71));
        vec3 hat = mix(vec3(0.03), fract(aWho.zxy * 2.7 + dice.x) * 0.45, step(0.4, dice.y));
        vec3 legs = dice.z > 0.72 ? vec3(0.045, 0.085, 0.16) : vec3(0.022, 0.026, 0.036) + 0.05 * fract(id * 0.37) * vec3(1.0, 0.9, 0.8);
        vec3 face = mix(vec3(0.60, 0.36, 0.26), vec3(0.24, 0.12, 0.075), step(0.8, dice.z));
        vec3 hair = dice.x < 0.35 ? vec3(0.50, 0.33, 0.13) : dice.x < 0.8 ? vec3(0.10, 0.05, 0.025) : vec3(0.015);
        vec3 scarf = 0.06 + 0.5 * fract(aWho.yzx * 3.1 + dice.w);
        vCloth = part < 0.5 ? aWho.rgb : part < 1.5 ? legs : part < 2.5 ? vec3(0.05, 0.035, 0.025) : part < 3.5 ? face : part < 4.5 ? hat
          : part < 5.5 ? vec3(0.02) : part < 6.5 ? scarf : part < 7.5 ? hair : part < 8.5 ? vec3(0.008) : part < 9.5 ? mix(hat, vec3(0.8), step(0.5, dice.x))
          : part < 10.5 ? vec3(0.55, 0.38, 0.12) : part < 11.5 ? vec3(0.012) : vec3(0.8);
        // x: open to the sky; y: a quilted jacket's seams, for some
        vWorn = vec3(aPart.y, part < 0.5 && dice.w > 0.45 ? 1.0 : 0.0, position.y);
        // not everyone has a scarf, sunglasses or a bobble: theirs shrink to nothing
        if ((abs(part - 6.0) < 0.5 && dice.y < 0.45) || (abs(part - 8.0) < 0.5 && dice.z < 0.55) || (abs(part - 9.0) < 0.5 && dice.w < 0.6)) transformed = vec3(0.0, 1.3, 0.0);
        float beat = uClock * (4.5 + dice.w * 3.0) + id, high = smoothstep(1.0, 1.9, position.y);
        transformed.y += max(0.0, sin(beat)) * 0.05 * step(0.6, fract(id * 0.618));
        transformed.x += sin(uClock * 1.3 + id) * 0.02 * position.y + sin(beat * 1.3) * 0.07 * high * high;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCloth; varying vec3 vWorn;')
      .replace('#include <map_fragment>', 'diffuseColor.rgb = vCloth * (1.0 - 0.3 * vWorn.y * smoothstep(0.80, 0.98, abs(sin(vWorn.z * 36.0))));')
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        reflectedLight.indirectDiffuse *= vWorn.x; reflectedLight.indirectSpecular *= vWorn.x; reflectedLight.directDiffuse *= 0.55 + 0.45 * vWorn.x;`);
  }, 'people');
  const tint = new THREE.Color(), m = new THREE.Matrix4(), turn = new THREE.Quaternion(), at = new THREE.Vector3(), size = new THREE.Vector3();
  const shapes = {};
  for (const pose of Object.keys(models)) {
    const { attributes: from, index } = models[pose].prims[0], g = shapes[pose] = new THREE.BufferGeometry();
    const part = new Float32Array(from._PART.length * 2);
    for (let i = 0; i < from._PART.length; i++) part.set([from._PART[i], from._AO[i]], i * 2);
    g.setAttribute('position', new THREE.BufferAttribute(from.POSITION, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(from.NORMAL, 3));
    g.setAttribute('aPart', new THREE.BufferAttribute(part, 2));
    g.setIndex(new THREE.BufferAttribute(index, 1));
  }
  // Who stands where: by stretch of hill and side of it, then by pose.
  const bays = new Map();
  whole.forEach((spot, i) => {
    const key = `${Math.floor(spot[0] / CROWD_BAY)} ${Math.sign(spot[2])} ${poses[(i * 7 + (i >> 2)) % poses.length]}`;
    if (!bays.has(key)) bays.set(key, []);
    bays.get(key).push([...spot, i]);
  });
  // A body and a head; they bob out of step so the stand is never still.
  const body = new THREE.BoxGeometry(0.46, 1.25, 0.3).translate(0, 0.78, 0), head = new THREE.BoxGeometry(0.22, 0.26, 0.23).translate(0, 1.6, 0);
  const sway = (material) => dress(material, (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uClock, uCheer; varying float vFlash;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float who = float(gl_InstanceID);
        // They jump higher the louder it gets, and here and there a camera flashes.
        transformed.y += max(0.0, sin(uClock * (4.0 + fract(who * 0.71) * 3.0) + who)) * (0.06 + 0.16 * uCheer) * step(0.45 - 0.3 * uCheer, fract(who * 0.618));
        vFlash = step(1.0 - 0.0012 - 0.01 * uCheer, fract(sin(who * 12.9898 + floor(uClock * 14.0) * 78.233) * 43758.5453));`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vFlash;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(26.0, 28.0, 32.0) * vFlash;');
  }, 'bodies');
  const coat = sway(new THREE.MeshStandardMaterial({ roughness: 0.9 })), skin = sway(new THREE.MeshStandardMaterial({ roughness: 0.8 }));
  // spots: [x, y, z, facing, who]
  const blocks = (spots) => {
    const bodies = new THREE.InstancedMesh(body, coat, spots.length), heads = new THREE.InstancedMesh(head, skin, spots.length);
    spots.forEach(([x, y, z, facing, i], n) => {
      turn.setFromAxisAngle(UP, facing);
      m.compose(at.set(x, y, z), turn, size.setScalar(0.9 + ((i * 29) % 10) * 0.02));
      bodies.setMatrixAt(n, m); heads.setMatrixAt(n, m);
      bodies.setColorAt(n, tint.set(coats[(i * 7 + (i >> 3)) % coats.length]));
      heads.setColorAt(n, tint.set(i % 3 ? coats[(i * 5) % coats.length] : '#9a6a52'));
    });
    bodies.computeBoundingSphere(); heads.computeBoundingSphere();
    group.add(bodies, heads);
    return [bodies, heads];
  };
  const stretches = new Map();
  for (const [key, here] of bays) {
    const stretch = key.slice(0, key.lastIndexOf(' '));
    if (!stretches.has(stretch)) stretches.set(stretch, { spots: [] });
    stretches.get(stretch).spots.push(...here);
  }
  for (const stretch of stretches.values()) {
    stretch.dots = blocks(stretch.spots);
    stretch.mid = stretch.dots[0].boundingSphere.center;
  }
  const lods = [];
  for (const [key, here] of bays) {
    const pose = key.split(' ')[2];
    const who = new THREE.InstancedBufferAttribute(new Float32Array(here.length * 4), 4);
    const [near, far] = [pose, `${pose}-far`].map((shape) => {
      const g = new THREE.BufferGeometry();          // the same buffers for every bay; only who stands there differs
      for (const name of ['position', 'normal', 'aPart']) g.setAttribute(name, shapes[shape].getAttribute(name));
      g.setIndex(shapes[shape].getIndex());
      g.setAttribute('aWho', who);
      const mesh = new THREE.InstancedMesh(g, cloth, here.length);
      mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    });
    here.forEach(([x, y, z, facing, i], n) => {
      turn.setFromAxisAngle(UP, facing + (((i * 17) % 9) - 4) * 0.09);
      m.compose(at.set(x, y, z), turn, size.setScalar(0.95 + ((i * 29) % 10) * 0.011));
      near.setMatrixAt(n, m); far.setMatrixAt(n, m);
      tint.set(coats[(i * 7 + (i >> 3)) % coats.length]).toArray(who.array, n * 4);
      who.array[n * 4 + 3] = i;
    });
    near.computeBoundingSphere(); far.computeBoundingSphere();
    near.visible = false;
    lods.push({ near, far, mid: near.boundingSphere.center, stretch: stretches.get(key.slice(0, key.lastIndexOf(' '))) });
  }
  const look = (eye) => {
    for (const stretch of stretches.values()) stretch.dots[0].visible = stretch.dots[1].visible = stretch.mid.distanceToSquared(eye) > CROWD_FAR * CROWD_FAR;
    for (const { near, far, mid, stretch } of lods) {
      near.visible = !stretch.dots[0].visible && mid.distanceToSquared(eye) < CROWD_NEAR * CROWD_NEAR;
      far.visible = !stretch.dots[0].visible && !near.visible;
    }
  };
  blocks(boxes.map((spot, i) => [...spot, i]));
  return { group, look };
}

function flags(spots, wood) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const c = canvas.getContext('2d');
  c.fillStyle = '#c8102e'; c.fillRect(0, 0, 128, 128);
  c.fillStyle = '#fff'; c.fillRect(0, 44, 128, 40);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const cloth = new THREE.PlaneGeometry(2.2, 1.5, 12, 6).translate(1.1, 0, 0);
  const wind = { value: 1 };
  const mesh = new THREE.InstancedMesh(cloth, dress(new THREE.MeshStandardMaterial({ map, side: THREE.DoubleSide, roughness: 0.8 }), (shader) => {
    shader.uniforms.uWind = wind;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uClock, uWind;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float w = uv.x, blow = 0.35 + 0.65 * min(1.0, abs(uWind) / 2.5), ph = uClock * (3.0 + 3.5 * blow) + float(gl_InstanceID) * 1.9;
        transformed.z += w * (sin(ph - w * 6.0) * 0.17 + sin(ph * 1.7 - w * 9.0 + uv.y * 2.0) * 0.06);
        transformed.y -= w * w * mix(0.75, 0.12, blow);
        transformed.x *= mix(0.72, 1.0, blow);`);
  }, 'flag'), spots.length);
  const m = new THREE.Matrix4();
  spots.forEach(([x, z, high = 7], i) => {
    const y = natural(x, z);
    wood.beam(V(x, y - 0.5, z), V(x, y + high + 0.9, z), 0.09, '#d8dce0');
    // A head wind blows up the hill, so the cloth streams back towards the tower.
    mesh.setMatrixAt(i, m.makeRotationY(Math.PI + (i % 3 - 1) * 0.12).setPosition(x, y + high, z));
  });
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  return { mesh, wind };
}

export function buildHill(models) {
  const group = new THREE.Group();
  const plain = () => dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }));
  const steel = builder(), concrete = builder(), wood = builder(), lamps = builder(), I = new THREE.Matrix4();
  group.add(landingHill(), inrun(steel, concrete));

  // Boards along both edges of the hill, and the metre signs above them.
  const S = HILL.scale;
  const names = ['PROTOCODUS', 'NORDWIND', 'ALPENHOF', 'ALPENJUMP', 'GIPFELBAHN', 'ALPENSLIDE'];
  const boards = builder(), signs = builder();
  for (let x = 24 * S; x < HILL.end; x += 6) for (const k of [-1, 1]) {
    const half = (at) => k * (hillHalf(at) + 1.4), y0 = hillY(x) - 0.2, y1 = hillY(x + 6) - 0.2;
    const a = V(x, y0, half(x)), b = V(x + 6, y1, half(x + 6)), row = (Math.floor(x / 6) + (k > 0 ? 3 : 0)) % names.length;
    const v0 = 1 - (row + 1) / names.length, v1 = 1 - row / names.length;
    const pts = [a, b, b.clone().setY(y1 + 1.1), a.clone().setY(y0 + 1.1)];
    if (k > 0) boards.quad(pts[1], pts[0], pts[3], pts[2], '#fff', [0, v0, 1, v0, 1, v1, 0, v1]);
    else boards.quad(pts[0], pts[1], pts[2], pts[3], '#fff', [0, v0, 1, v0, 1, v1, 0, v1]);
    wood.quad(...(k > 0 ? pts : [pts[1], pts[0], pts[3], pts[2]]), '#3c444b');
  }
  const marks = [];
  // A sign every ten metres over the part of the hill people land on; every twenty on the huge one.
  const every = S > 1.5 ? 20 : 10;
  for (let m = Math.ceil(HILL.hs * 0.42 / every) * every; m <= HILL.hs + 10; m += every) marks.push(m);
  const nearest = (m) => marks.reduce((a, b) => (Math.abs(b - m) < Math.abs(a - m) ? b : a));
  const red = [nearest(HILL.k), HILL.hs];
  marks.forEach((m, i) => {
    const x = xAtMark(m), y = hillY(x);
    for (const k of [-1, 1]) {
      const z = k * (hillHalf(x) + 2.6), v0 = 1 - (i + 1) / marks.length, v1 = 1 - i / marks.length;
      // Turned to face up the hill, where the jumper comes from.
      const a = V(x, y + 1.5, z - 0.9), b = V(x, y + 1.5, z + 0.9);
      signs.quad(b, a, a.clone().setY(y + 2.5), b.clone().setY(y + 2.5), '#fff', [0, v0, 1, v0, 1, v1, 0, v1]);
      wood.beam(V(x + 0.05, y - 0.5, z), V(x + 0.05, y + 2.4, z), 0.09, '#3c444b');
    }
  });
  const boardMesh = boards.mesh(dress(new THREE.MeshStandardMaterial({ map: atlas(names, { paper: ['#0e3a7a', '#f4f6f8', '#c8102e', '#10243d', '#e0a021', '#f4f6f8'], ink: ['#fff', '#0e3a7a', '#fff', '#f3c34b', '#10243d', '#c8102e'] }), roughness: 0.6 })));
  const signMesh = signs.mesh(dress(new THREE.MeshStandardMaterial({ map: atlas(marks.map(String), { width: 256, row: 128, paper: marks.map((m) => (red.includes(m) ? '#c8102e' : '#10243d')), font: '700 104px' }), roughness: 0.6 })));
  group.add(boardMesh, signMesh);

  // The judges' tower, a third of the way down on the left.
  {
    const x = 96 * S, z = -(hillHalf(x) + 21), y = natural(x, z);
    concrete.box(I, x, y + 5, z, 3.0, 7, 3.6, '#c5cbd0');
    wood.box(I, x, y + 14.5, z + 0.5, 4.2, 2.6, 5.0, '#5b4431');
    steel.box(I, x, y + 15.0, z + 5.52, 3.9, 1.0, 0.05, '#1a2730');
    concrete.box(I, x, y + 17.3, z + 0.8, 4.9, 0.22, 6.0, '#eef1f3');
    // The trainers' stand, beside the knoll on the right.
    const tx = 20 * S, tz = hillHalf(tx) + 6, ty = natural(tx, tz);
    wood.box(I, tx, ty + 2.6, tz, 4.5, 0.12, 1.6, '#6b5138');
    for (const [dx, dz] of [[-4, -1.3], [4, -1.3], [-4, 1.3], [4, 1.3]]) wood.beam(V(tx + dx, ty - 1, tz + dz), V(tx + dx, ty + 2.6, tz + dz), 0.18, '#5b4431');
    wood.beam(V(tx - 4.4, ty + 3.7, tz - 1.55), V(tx + 4.4, ty + 3.7, tz - 1.55), 0.07, '#5b4431');
  }

  // The stands round the outrun, stepped away from it.
  const whole = [], boxes = [];
  const ROWS = 11;
  let seats = 0;
  const seat = (x, y, z, facing, row) => {
    const n = seats++;
    if ((n * 37) % 100 < 14) return;
    (row < 2 ? whole : boxes).push([x, y, z, facing]);
  };
  for (const k of [-1, 1]) for (let r = 0; r < ROWS; r++) {
    const from = 424 * S, to = Math.min(from + 128 * Math.max(1, S), HILL.end - 8);
    const z = (x) => k * (hillHalf(x) + 4.6 + r * 0.95);
    const y = (x) => hillY(x) + 0.5 + r * 0.52;
    for (let x = from; x < to; x += 8) concrete.box(I, x + 4, y(x + 4) - 0.6, z(x + 4), 4, 0.6, 0.475, r % 2 ? '#9aa2a9' : '#a7aeb4');
    for (let x = from + 0.5; x < to; x += 0.66) seat(x, y(x), z(x), k > 0 ? Math.PI : 0, r);
  }
  for (let r = 0; r < ROWS; r++) {
    const x = HILL.end + 6 + r * 0.95, y = hillY(HILL.end) + 0.5 + r * 0.52;
    concrete.box(I, x, y - 0.6, 0, 0.475, 0.6, 40, r % 2 ? '#9aa2a9' : '#a7aeb4');
    for (let z = -39.5; z < 40; z += 0.66) seat(x, y, z, -Math.PI / 2, r);
  }
  // The back wall of the end stand, and the fence across the outrun.
  concrete.box(I, HILL.end + 6 + ROWS * 0.95 + 0.3, hillY(HILL.end) + 3, 0, 0.3, 3.4, 40.5, '#8e979f');
  // People standing in the snow along the fences, and on the trainers' stand.
  for (let x = 150 * S; x < 420 * S; x += 1.7) for (const k of [-1, 1]) {
    if ((x * 7 + k) % 5 < 1.6) continue;
    const z = k * (hillHalf(x) + 2.4 + ((x * 13) % 7) * 0.22);
    whole.push([x, natural(x, z), z, k > 0 ? Math.PI : 0]);
  }
  for (let i = 0; i < 9; i++) whole.push([20 * S - 3.6 + i * 0.9, natural(20 * S, hillHalf(20 * S) + 6) + 2.72, hillHalf(20 * S) + 5.6, Math.PI]);
  const crowd = people(models, whole, boxes);
  group.add(crowd.group);

  // The big screen over the end stand.
  const screen = document.createElement('canvas');
  screen.width = 768; screen.height = 384;
  const screenMap = new THREE.CanvasTexture(screen);
  screenMap.colorSpace = THREE.SRGBColorSpace;
  const sx = HILL.end + 19, sy = hillY(HILL.end) + 17;
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(26, 13), dress(new THREE.MeshBasicMaterial({ map: screenMap, color: new THREE.Color(2.1, 2.1, 2.1) })));
  panel.position.set(sx - 0.45, sy, 0); panel.rotation.y = -Math.PI / 2;
  steel.box(I, sx, sy, 0, 0.4, 7, 13.6, '#1a2026');
  for (const k of [-1, 1]) steel.beam(V(sx + 0.5, hillY(HILL.end) - 1, k * 9), V(sx + 0.5, sy - 6, k * 9), 0.7, '#3c444b');
  group.add(panel);
  const paint = (lines) => {
    const c = screen.getContext('2d');
    c.fillStyle = '#071527'; c.fillRect(0, 0, 768, 384);
    c.fillStyle = '#c8102e'; c.fillRect(0, 0, 768, 14);
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#fff';
    c.font = '700 210px "Barlow Condensed", "Arial Narrow", sans-serif';
    c.fillText(lines[0], 384, 170);
    c.font = '600 64px "Barlow Condensed", "Arial Narrow", sans-serif';
    c.fillStyle = '#f3c34b';
    c.fillText(lines[1] || '', 384, 320);
    screenMap.needsUpdate = true;
  };
  paint([`HS ${HILL.hs}`, 'ALPENJUMP']);

  // Masts with lamps, as tall as the trees, and flags that show the wind.
  for (const [at, k] of [[70, -1], [150, 1], [250, -1], [340, 1], [470, -1], [470, 1]]) {
    const x = at * S, z = k * (hillHalf(x) + 15 + (at > 400 ? 14 : 0)), y = natural(x, z);
    steel.beam(V(x, y - 1, z), V(x, y + 34, z), 0.5, '#aab1b7');
    steel.box(I, x, y + 34.5, z, 0.5, 1.1, 2.6, '#2c343b');
    // Three rows of lamps, turned down onto the hill.
    for (let row = 0; row < 3; row++) for (let n = -2; n <= 2; n++) {
      const at = V(x + n * 1.0, y + 33.6 + row * 0.8, z - k * (0.3 + row * 0.12));
      lamps.quad(...[[-0.36, -0.28], [0.36, -0.28], [0.36, 0.28], [-0.36, 0.28]].map(([dx, dy]) => at.clone().add(V(dx * k, dy, 0))), '#fff');
    }
  }
  // And a row of small ones under the rail of the inrun, for the tracks.
  for (let d = 6; d < INRUN.top; d += 8) {
    if (Math.abs(d - INRUN.gate) < 5) continue;       // not at the jumper's elbow on the bar
    const at = inrunAt(d), o = V(at.x, at.y, 0).addScaledVector(V(Math.sin(at.a), Math.cos(at.a), 0), 1.18);
    for (const k of [-1, 1]) lamps.quad(...[[-0.3, -0.05], [0.3, -0.05], [0.3, 0.05], [-0.3, 0.05]].map(([dx, dy]) => o.clone().add(V(dx * k * Math.cos(at.a), dy - dx * k * Math.sin(at.a), k * (INRUN.half + 0.02)))), '#2a2a2a');
  }
  // The light itself, where it comes down through the air: a cone from each mast, seen only at night.
  const beam = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uOn: { value: 0 } },
    vertexShader: 'varying float vAlong, vFace; void main() { vAlong = uv.y; vec4 at = modelViewMatrix * vec4(position, 1.0); vFace = abs(dot(normalize(normalMatrix * normal), normalize(at.xyz))); gl_Position = projectionMatrix * at; }',
    fragmentShader: 'varying float vAlong, vFace; uniform float uOn; void main() { gl_FragColor = vec4(vec3(1.0, 0.93, 0.8) * uOn * vFace * vFace * vAlong * vAlong * vAlong, 1.0); }',
  });
  for (const [at, k] of [[70, -1], [150, 1], [250, -1], [340, 1], [470, -1], [470, 1]]) {
    const x = at * S, z = k * (hillHalf(x) + 15 + (at > 400 ? 14 : 0)), from = V(x, natural(x, z) + 34.4, z), to = V(x, hillY(x), 0), long = from.distanceTo(to) * 0.8;
    // uv.y runs from 0 at the wide end to 1 at the lamp
    const cone = new THREE.Mesh(new THREE.ConeGeometry(long * 0.24, long, 20, 1, true).translate(0, -long / 2, 0), beam);
    cone.position.copy(from);
    cone.quaternion.setFromUnitVectors(V(0, -1, 0), to.sub(from).normalize());
    cone.renderOrder = 7;
    group.add(cone);
  }
  // The start signal, on the right wall a few metres below the bar: red, then green when the track is free.
  const signal = dress(new THREE.MeshBasicMaterial());
  {
    const at = inrunAt(INRUN.gate - 5), up = V(Math.sin(at.a), Math.cos(at.a), 0), o = V(at.x, at.y, INRUN.half + 0.11).addScaledVector(up, 1.55);
    steel.beam(V(at.x, at.y, INRUN.half + 0.11).addScaledVector(up, 0.62), o, 0.06, '#2c343b');
    steel.box(I, o.x, o.y, o.z, 0.1, 0.22, 0.22, '#15191d');
    const lamp = new THREE.Mesh(new THREE.CircleGeometry(0.15, 20), signal);
    lamp.position.copy(o).add(V(-0.11, 0, 0)); lamp.rotation.y = -Math.PI / 2;
    group.add(lamp);
  }
  const glow = dress(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, vertexColors: true }));
  const lampMesh = lamps.mesh(glow);
  lampMesh.castShadow = lampMesh.receiveShadow = false;
  group.add(lampMesh);
  const flagSpots = [[3, -7], [3, 7], [40 * S, -(hillHalf(40 * S) + 4)], [40 * S, hillHalf(40 * S) + 4]];
  for (let x = 110 * S; x <= 410 * S; x += 60 * S) for (const k of [-1, 1]) flagSpots.push([x, k * (hillHalf(x) + 5.5), 8]);
  for (const k of [-1, 1]) for (let x = 440 * S; x < HILL.end; x += 28 * S) flagSpots.push([x, k * (hillHalf(x) + 17), 9]);
  const flag = flags(flagSpots, wood);
  group.add(flag.mesh);

  group.add(steel.mesh(dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.55 }))), concrete.mesh(plain()), wood.mesh(plain()));
  return {
    group, paint, wind: flag.wind, look: crowd.look,
    /* The lamps burn at night, and the screen is turned down so as not to dazzle. */
    /* The signal at the bar: green when the jumper may go. */
    signal(go) { signal.color.setRGB(go ? 0.1 : 6, go ? 6 : 0.1, 0.15); },
    light(hour) {
      beam.uniforms.uOn.value = hour.flood * 0.05;
      glow.color.setRGB(1, 0.93, 0.8).multiplyScalar(hour.flood ? 34 : 0.06);
      panel.material.color.setScalar(hour.flood ? 1.5 : 2.1);
    },
  };
}
