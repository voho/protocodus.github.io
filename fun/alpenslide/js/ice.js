/* The channel itself: the ice the sled runs on, and the snow banked round it. */
import * as THREE from 'three';
import { lipOf, floorOf, bankFall } from './track.js';
import { dress } from './light.js';
import { snowMaterial, WORLD_VERTEX } from './ground.js';
import { venue, weather } from './weather.js';

const ACROSS = [0, 0.08, 0.16, 0.24, 0.31, 0.38, 0.45, 0.52, 0.59, 0.66, 0.74, 0.82, 0.90, 0.96, 1];
const BANK = [0, 0.10, 0.28, 0.55, 1.0, 1.7, 2.7, 4.0, 5.8, 8.0, 10.8];
const PIECE = 48;      // metres of run in one mesh

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function iceMaterial() {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0 });
  return dress(material, (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aIce; attribute vec3 aAlong; varying vec4 vIce; varying vec3 vWorld; varying vec3 vAlong;`)
      .replace(WORLD_VERTEX[0], `${WORLD_VERTEX[1]}\nvIce = aIce; vAlong = aAlong;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uNoise, uMirror; uniform mat4 uMirrorView; uniform float uClock, uMirrorOn;
        varying vec4 vIce; varying vec3 vWorld; varying vec3 vAlong;
        float polish, rime, farIce, glint;`)
      .replace('#include <map_fragment>', `
        // vIce: metres along, metres across, 0 at the floor to 1 at the lip, metres from the worn line
        farIce = length(vWorld - cameraPosition);
        vec2 sq = vIce.xy;
        float edge = vIce.z;
        float lumps = texture2D(uNoise, sq * vec2(0.055, 0.16)).r;
        float cloud = texture2D(uNoise, sq * vec2(0.21, 0.37) + 0.3).g;
        float cracks = texture2D(uNoise, sq * vec2(0.10, 0.13) + lumps * 0.15).b;
        // Runners cut fine lines down the run, thickest where every sled goes.
        float worn = exp(-pow(vIce.w / (0.34 + edge * 0.35), 2.0));
        float cut = texture2D(uNoise, vec2(sq.x * 0.0016 + 0.13, sq.y * 1.7)).a * 0.6 + texture2D(uNoise, vec2(sq.x * 0.0007, sq.y * 4.1)).g * 0.6;
        float lines = smoothstep(0.60, 0.95, cut) * (0.35 + 0.65 * worn) * smoothstep(60.0, 12.0, farIce);
        rime = smoothstep(0.80, 1.0, edge + (cloud - 0.5) * 0.18);
        float frost = smoothstep(0.34, 0.68, lumps * 0.6 + cloud * 0.4);
        polish = worn * (1.0 - rime);
        vec3 deep = vec3(0.47, 0.64, 0.72), milk = vec3(0.76, 0.84, 0.88);
        vec3 ice = mix(deep, milk, 0.25 + 0.75 * frost);
        ice = mix(ice, deep * 1.06, worn * 0.42);
        ice += vec3(0.10, 0.11, 0.11) * smoothstep(0.86, 0.97, cracks);
        // Close to, the ice is scraped, pitted and full of small trapped air.
        float scrape = texture2D(uNoise, vec2(sq.x * 0.31, sq.y * 2.3)).b, pits = texture2D(uNoise, sq * vec2(1.3, 1.7)).g;
        float fineness = smoothstep(26.0, 3.0, farIce);
        ice *= 1.0 + ((scrape - 0.55) * 0.34 + (pits - 0.5) * 0.30) * fineness * (1.0 - worn * 0.5);
        ice += vec3(0.16, 0.17, 0.17) * smoothstep(0.90, 0.97, texture2D(uNoise, sq * vec2(0.37, 0.52) + 0.7).b) * fineness;
        // Ice is clear for a hand's depth: the cracks and the frozen-in air lie under the surface, and slide against it as the eye moves.
        vec3 eyeWay = normalize(vWorld - cameraPosition), lie = inverseTransformDirection(normalize(vNormal), viewMatrix);
        vec3 alongIce = normalize(vAlong), overIce = normalize(cross(lie, alongIce));
        vec2 slant = vec2(dot(eyeWay, alongIce), dot(eyeWay, overIce)) / max(0.3, -dot(eyeWay, lie));
        float clear = fineness * (1.0 - rime) * (1.0 - frost * 0.6);
        float under1 = smoothstep(0.84, 0.96, texture2D(uNoise, (sq + slant * 0.035) * vec2(0.23, 0.31) + 0.41).b);
        float under2 = smoothstep(0.80, 0.95, texture2D(uNoise, (sq + slant * 0.09) * vec2(0.17, 0.26) + 0.77).b);
        ice = mix(ice, ice * 0.80, clear * 0.5 * smoothstep(0.35, 0.75, texture2D(uNoise, (sq + slant * 0.12) * vec2(0.09, 0.14)).r));
        ice += (vec3(0.20, 0.22, 0.22) * under1 + vec3(0.09, 0.12, 0.13) * under2) * clear;
        ice = mix(ice, vec3(0.80, 0.88, 0.92), lines * 0.55);
        // The ice is laid in sections: on a built run over the joints of the concrete, on a natural one block by block.
        // The seams go by under the chin several times a second, which is most of what speed looks like from a sled.
        float gap = ${venue.natural ? '7.0' : '4.5'};
        float joint = abs(fract((sq.x + (lumps - 0.5) * ${venue.natural ? '0.5' : '0.06'}) / gap + 0.5) - 0.5) * gap;
        float seam = (1.0 - smoothstep(0.05, 0.13, joint)) * smoothstep(140.0, 40.0, farIce) * (1.0 - rime);
        ice = mix(ice, ice * vec3(0.62, 0.68, 0.72), seam * 0.75);
        ice += vec3(0.07) * (1.0 - smoothstep(0.13, 0.34, joint)) * (1.0 - seam) * smoothstep(60.0, 15.0, farIce) * (1.0 - rime);
        // Frost crystals on the surface, each catching the sun at its own angle.
        vec2 cell = sq * vec2(34.0, 41.0);
        float crystal = texture2D(uNoise, cell / 256.0).a, facet = texture2D(uNoise, cell / 256.0 + 0.5).a;
        glint = smoothstep(0.95, 1.0, fract(crystal * 7.0 + facet + dot(eyeWay, vec3(7.1, 3.3, 5.9)) * 2.5)) * step(0.55, facet)
          * smoothstep(34.0, 6.0, farIce) * (0.3 + 0.7 * frost);
        diffuseColor.rgb = mix(ice, vec3(0.88, 0.91, 0.94), rime);`)
      .replace('#include <roughnessmap_fragment>', `
        float roughnessFactor = mix(mix(0.34, 0.13, polish), 0.85, rime);
        roughnessFactor = mix(roughnessFactor + lines * 0.22 + frost * 0.07 + (scrape - 0.5) * 0.16 * fineness, 0.42, smoothstep(15.0, 220.0, farIce) * 0.7);`)
      .replace('#include <normal_fragment_maps>', `
        // Sprayed and smoothed by hand, so never quite flat.
        vec2 e = vec2(0.012, 0.0);
        vec2 p = sq * vec2(0.22, 0.50), fine = sq * vec2(0.9, 2.1);
        vec2 dent = 0.16 * vec2(texture2D(uNoise, p - e.xy).r - texture2D(uNoise, p + e.xy).r, texture2D(uNoise, p - e.yx).r - texture2D(uNoise, p + e.yx).r)
          + 0.05 * exp(-farIce / 18.0) * vec2(texture2D(uNoise, fine - e.xy).g - texture2D(uNoise, fine + e.xy).g, texture2D(uNoise, fine - e.yx).g - texture2D(uNoise, fine + e.yx).g);
        dent.y += (cut - 0.55) * 0.05 * exp(-farIce / 10.0) * (1.0 - rime);
        vec3 along = normalize((viewMatrix * vec4(vAlong, 0.0)).xyz);
        vec3 over = normalize(cross(normal, along));
        normal = normalize(normal + along * dent.x - over * dent.y);`)
      .replace('#include <aomap_fragment>', `
        // Down in the channel the walls hide part of the sky.
        float open = mix(0.66, 1.0, smoothstep(0.0, 1.0, edge));
        reflectedLight.indirectDiffuse *= open;
        // But ice in the shade is lit by the sunlit snow and the wall across from it, and stays pale.
        reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.105, 0.11, 0.115) * (1.0 - ${weather.gloom.toFixed(2)} * 0.6);
        reflectedLight.indirectSpecular *= mix(0.75, 1.0, edge);
        // Light that went in through the back of the wall comes out green-blue.
        vec3 sunView = normalize((viewMatrix * vec4(uSun, 0.0)).xyz);
        float through = max(dot(-sunView, normal), 0.0) * smoothstep(0.35, 1.0, edge) * (1.0 - rime * 0.6);
        reflectedLight.directDiffuse += vec3(0.14, 0.38, 0.44) * through * 0.8;
        // Where the sun reaches, the crystals flash.
        float sunlit = smoothstep(0.03, 0.25, dot(reflectedLight.directDiffuse, vec3(0.33)));
        reflectedLight.directSpecular += vec3(1.0, 0.93, 0.82) * glint * sunlit * 9.0;
        // Polished ice is a mirror at a low angle. What it shows is the last frame: a point a few metres
        // along the reflected ray, found in that picture. Rough, and a frame late, as a blurred reflection may be.
        vec3 normalWorld = inverseTransformDirection(normal, viewMatrix);
        vec3 bounce = reflect(eyeWay, normalWorld);
        float graze = pow(1.0 - max(dot(-eyeWay, normalWorld), 0.0), 5.0);
        vec4 there = uMirrorView * vec4(vWorld + bounce * (2.0 + farIce * 0.25), 1.0);
        vec2 spot = there.xy / there.w * 0.5 + 0.5;
        vec2 rim = min(spot, 1.0 - spot);
        float seenAt = uMirrorOn * step(0.0, there.w) * smoothstep(0.0, 0.12, min(rim.x, rim.y)) * (1.0 - roughnessFactor) * (1.0 - rime);
        if (seenAt > 0.01) {
          vec2 soft = vec2(0.004 + roughnessFactor * 0.02) * vec2(1.0, 1.6);
          vec3 seen = texture2D(uMirror, spot + soft * vec2(0.6, 0.3)).rgb + texture2D(uMirror, spot - soft * vec2(0.6, 0.3)).rgb
            + texture2D(uMirror, spot + soft * vec2(-0.3, 0.7)).rgb + texture2D(uMirror, spot - soft * vec2(-0.3, 0.7)).rgb;
          seen = min(seen * 0.25, vec3(6.0));
          reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, seen * (0.05 + 0.9 * graze) * mix(0.75, 1.0, edge), seenAt * 0.5);
        }`);
  }, 'ice');
}

/* One material for the walls' lettering, frozen in under the surface. */
function wordMaterial(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = 128;
  const c = canvas.getContext('2d');
  c.font = '700 104px "Barlow Condensed", "Arial Narrow", sans-serif';
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillStyle = '#b3152b';
  c.fillText(text.toUpperCase().split('').join('\u200a'), 512, 68);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return dress(new THREE.MeshStandardMaterial({
    map, transparent: true, opacity: 0.6, roughness: 0.25, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }));
}

export function buildRun(track, line, ground) {
  const group = new THREE.Group();
  const ice = iceMaterial();
  const timber = dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }), null, 'lip');
  const snow = snowMaterial({ key: 'bank' });
  snow.side = THREE.DoubleSide;
  const mid = {}, side = {}, p = [0, 0, 0], a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0], d = [0, 0, 0];
  const wornAt = (s) => {
    const t = Math.min(s / line.step, line.q.length - 1.001), i = Math.floor(t);
    return line.q[i] + (line.q[i + 1] - line.q[i]) * (t - i);
  };
  const rows = [];
  for (let s = 0; s <= track.length; s += Math.abs(track.bend(Math.min(s, track.length - 2))) > 0.012 ? 0.75 : 1.5) rows.push(s);

  const across = ACROSS.length * 2 - 1, half = ACROSS.length - 1;
  for (let start = 0; start < rows.length - 1;) {
    let end = start;
    while (end < rows.length - 1 && rows[end] < rows[start] + PIECE) end++;
    const n = end - start + 1;
    const position = [], normal = [], info = [], along = [], index = [];
    for (let j = 0; j < n; j++) {
      const s = rows[start + j], worn = wornAt(s);
      track.centre(s, mid);
      const lips = [lipOf(mid.left), lipOf(mid.right)];
      const wall = [mid.left, mid.right];
      for (let i = 0; i < across; i++) {
        const k = i < half ? 0 : 1, t = ACROSS[Math.abs(i - half)];
        const q = t * lips[k] * (k ? 1 : -1);
        track.point(s, q, p);
        track.point(s, q - 0.01, a); track.point(s, q + 0.01, b);
        track.point(s - 0.2, q, c); track.point(s + 0.2, q, d);
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - c[0], vy = d[1] - c[1], vz = d[2] - c[2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const len = 1 / Math.hypot(nx, ny, nz), vl = 1 / Math.hypot(vx, vy, vz);
        position.push(p[0], p[1], p[2]);
        normal.push(nx * len, ny * len, nz * len);
        along.push(vx * vl, vy * vl, vz * vl);
        const floor = floorOf(wall[k]);
        info.push(s, q, Math.max(0, (Math.abs(q) - floor) / (lips[k] - floor)), q - worn);
        if (i && j) {
          const o = j * across + i;
          index.push(o - across - 1, o - across, o - 1, o - across, o, o - 1);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    g.setAttribute('aIce', new THREE.Float32BufferAttribute(info, 4));
    g.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 3));
    g.setIndex(index);
    const mesh = new THREE.Mesh(g, ice);
    mesh.receiveShadow = true;
    group.add(mesh);

    // The boards along the lip of a tall wall, which hang over the ice and turn a sled back down (LIP_HOLD in physics.js).
    for (const k of [-1, 1]) {
      const at = [], tint = [];
      let last = null;
      for (let j = 0; j < n; j++) {
        const s = rows[start + j];
        track.centre(s, mid);
        const rise = k < 0 ? mid.left : mid.right, wide = 0.24 * smooth(0.28, 0.5, rise);
        if (wide < 0.02) { last = null; continue; }
        const q = k * lipOf(rise);
        track.point(s, q, p); track.point(s, q - 0.01, a); track.point(s, q + 0.01, b);
        track.point(s - 0.2, q, c); track.point(s + 0.2, q, d);
        const up = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize().multiplyScalar(k);
        const out = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new THREE.Vector3(d[0] - c[0], d[1] - c[1], d[2] - c[2])).normalize();
        const foot = new THREE.Vector3(p[0], p[1], p[2]);
        const here = [foot, foot.clone().addScaledVector(out, wide), foot.clone().addScaledVector(out, wide).addScaledVector(up, 0.05), foot.clone().addScaledVector(up, 0.05)];
        if (last) {
          // underneath, the edge and the top, which the snow lies on
          for (const [i0, i1, paint] of [[0, 1, '#5d4735'], [1, 2, '#6d5440'], [2, 3, '#dfe6ee']]) {
            const quad = k > 0 ? [last[i0], here[i0], here[i1], last[i1]] : [last[i0], last[i1], here[i1], here[i0]];
            const ink = new THREE.Color(paint);
            for (const v of [quad[0], quad[1], quad[2], quad[0], quad[2], quad[3]]) { at.push(v.x, v.y, v.z); tint.push(ink.r, ink.g, ink.b); }
          }
        }
        last = here;
      }
      if (at.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
        g.computeVertexNormals();
        const boards = new THREE.Mesh(g, timber);
        boards.castShadow = boards.receiveShadow = true;
        group.add(boards);
      }
    }

    // A built run is a concrete trough: along the low walls its white-painted rim stands clear of the snow.
    if (!venue.natural) for (const k of [-1, 1]) {
      const at = [], tint = [];
      let last = null;
      for (let j = 0; j < n; j++) {
        const s = rows[start + j];
        track.centre(s, mid);
        const rise = k < 0 ? mid.left : mid.right, tall = 0.15 * (1 - smooth(0.2, 0.32, rise));
        if (tall < 0.02) { last = null; continue; }
        track.point(s, k * lipOf(rise), p);
        const foot = new THREE.Vector3(p[0], p[1], p[2]), out = new THREE.Vector3(-mid.fz * k, 0, mid.fx * k), up = new THREE.Vector3(0, 1, 0);
        const here = [foot, foot.clone().addScaledVector(up, tall), foot.clone().addScaledVector(up, tall).addScaledVector(out, 0.2), foot.clone().addScaledVector(out, 0.2).addScaledVector(up, -0.12)];
        if (last) {
          for (const [i0, i1, paint] of [[0, 1, '#eef1f3'], [1, 2, '#aeb4b8'], [2, 3, '#8f9599']]) {
            const quad = k > 0 ? [last[i0], here[i0], here[i1], last[i1]] : [last[i0], last[i1], here[i1], here[i0]];
            const ink = new THREE.Color(paint);
            for (const v of [quad[0], quad[1], quad[2], quad[0], quad[2], quad[3]]) { at.push(v.x, v.y, v.z); tint.push(ink.r, ink.g, ink.b); }
          }
        }
        last = here;
      }
      if (at.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
        g.computeVertexNormals();
        const rim = new THREE.Mesh(g, timber);
        rim.castShadow = rim.receiveShadow = true;
        group.add(rim);
      }
    }

    for (const k of [-1, 1]) {
      const spots = [], order = [];
      for (let j = 0; j < n; j++) {
        const s = rows[start + j];
        track.centre(s, mid);
        const rise = k < 0 ? mid.left : mid.right, lip = lipOf(rise);
        track.across(lip, rise, side);
        const top = side.h, out = side.a;
        for (let i = 0; i < BANK.length; i++) {
          const o = BANK[i], r = k * (out + o);
          const x = mid.x - mid.fz * r, z = mid.z + mid.fx * r;
          const land = ground(x, z);
          // A rounded crest, then the snow the run was dug out of, sloping away.
          const crest = mid.y + top + 0.09 * Math.sin(Math.min(1, o / 0.55) * Math.PI) + 0.05 * Math.sin(s * 0.9 + k) * smooth(0, 0.5, o);
          const fall = bankFall(top, o);
          const y = i === BANK.length - 1 ? land - 0.6 : crest * (1 - fall) + (land + 0.03) * fall;
          spots.push(x, y, z);
          if (i && j) {
            const v = j * BANK.length + i, w = BANK.length;
            if (k > 0) order.push(v - w - 1, v - 1, v - w, v - w, v - 1, v);
            else order.push(v - w - 1, v - w, v - 1, v - w, v, v - 1);
          }
        }
      }
      const bank = new THREE.BufferGeometry();
      bank.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
      bank.setIndex(order);
      bank.computeVertexNormals();
      const mesh = new THREE.Mesh(bank, snow);
      mesh.receiveShadow = mesh.castShadow = true;
      group.add(mesh);
    }
    start = end;
  }

  for (const bend of track.bends) {
    const k = bend.turn < 0 ? -1 : 1;           // the outer wall
    const wide = 7.6;
    const s0 = bend.from + (bend.to - bend.from) * 0.34;
    track.centre(s0, mid);
    const rise = k < 0 ? mid.left : mid.right;
    if (rise < 0.25) continue;
    const lip = lipOf(rise), low = lip * 0.74, high = low + Math.min(lip * 0.17, wide / 8);
    const position = [], normal = [], uv = [], index = [], N = 24, M = 4;
    for (let j = 0; j <= N; j++) for (let i = 0; i <= M; i++) {
      const s = s0 + (j / N) * wide, q = k * (low + (high - low) * (i / M));
      track.point(s, q, p); track.point(s, q - 0.01, a); track.point(s, q + 0.01, b);
      track.point(s - 0.2, q, c); track.point(s + 0.2, q, d);
      const nv = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new THREE.Vector3(d[0] - c[0], d[1] - c[1], d[2] - c[2])).normalize();
      position.push(p[0] + nv.x * 0.012, p[1] + nv.y * 0.012, p[2] + nv.z * 0.012);
      normal.push(nv.x, nv.y, nv.z);
      uv.push(k > 0 ? 1 - j / N : j / N, i / M);
      if (i && j) { const o = j * (M + 1) + i; if (k < 0) index.push(o - M - 2, o - 1, o - M - 1, o - M - 1, o - 1, o); else index.push(o - M - 2, o - M - 1, o - 1, o - M - 1, o, o - 1); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(index);
    const word = new THREE.Mesh(g, wordMaterial(bend.name));
    word.receiveShadow = true;
    group.add(word);
  }
  return group;
}
