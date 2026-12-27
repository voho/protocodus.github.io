import * as THREE from 'three';
import { ditherPhase } from '../daylight.js';
import { branchFractionGLSL } from '../sight.js';

const up = new THREE.Vector3(0, 1, 0);
const east = new THREE.Vector3(1, 0, 0);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const radial = (angle, radius, rise) => V(Math.sin(angle) * radius, rise, Math.cos(angle) * radius);
function buffer() {
  return { p: [], uv: [], c: [], i: [] };
}
function finish(b) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.p, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(b.c, 3));
  g.setIndex(b.i);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

// Lights the crown as one volume. Every card faces away from the middle of the
// crown, whichever way it is turned, and what is inside stands in the shade.
export function crown(wood, leaves) {
  const box = new THREE.Box3().setFromBufferAttribute(leaves.attributes.position);
  const middle = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  middle.y -= size.y * 0.2;
  const out = new THREE.Vector3(), card = new THREE.Vector3();
  for (const part of [wood, leaves]) {
    const { position, normal, color } = part.attributes;
    for (let i = 0; i < position.count; i++) {
      out.fromBufferAttribute(position, i).sub(middle).divide(size);
      const shade = 0.42 + 0.66 * THREE.MathUtils.smoothstep(out.length(), 0.25, 0.95);
      color.setXYZ(i, color.getX(i) * shade, color.getY(i) * shade, color.getZ(i) * shade);
      if (part === wood) continue;
      out.normalize();
      card.fromBufferAttribute(normal, i);
      out.addScaledVector(card, card.dot(out) < 0 ? -0.55 : 0.55).normalize();
      normal.setXYZ(i, out.x, out.y, out.z);
    }
  }
  return { wood, leaves };
}

export const speciesNames = ['oak', 'beech', 'pine', 'spruce'];

export function treePrototype(species, variation) {
  let seed = 35023 + variation * 17477 + speciesNames.indexOf(species) * 177187;
  const rng = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const wood = buffer(),
    leaves = buffer();
  const oak = species === 'oak',
    pine = species === 'pine',
    spruce = species === 'spruce',
    needle = pine || spruce;
  const phase = rng() * Math.PI * 2;
  const asymmetric = variation === 2;
  const barkTint = oak
    ? [1.08, 1.0, 0.85]
    : pine
      ? [1.16, 1.04, 0.86]
      : spruce
        ? [0.96, 1.0, 0.86]
        : [1.3, 1.27, 1.18];
  function tube(points, radii, sides = 6) {
    const base = wood.p.length / 3;
    let dist = 0;
    for (let j = 0; j < points.length; j++) {
      const point = points[j];
      if (j) dist += point.distanceTo(points[j - 1]);
      const axis = points[Math.min(j + 1, points.length - 1)]
        .clone()
        .sub(points[Math.max(0, j - 1)])
        .normalize();
      const a = new THREE.Vector3().crossVectors(axis, Math.abs(axis.x) > 0.87 ? up : east).normalize();
      const b = new THREE.Vector3().crossVectors(axis, a);
      for (let i = 0; i <= sides; i++) {
        const angle = (i / sides) * Math.PI * 2;
        const lobe = 1 + 0.072 * Math.cos(angle * 3 + phase) + 0.038 * Math.sin(angle * 5 - phase);
        const r = radii[j] * lobe;
        const v = point
          .clone()
          .addScaledVector(a, Math.cos(angle) * r)
          .addScaledVector(b, Math.sin(angle) * r);
        wood.p.push(v.x, v.y, v.z);
        wood.uv.push((i / sides) * 2, dist * 10 + phase);
        const shade = 0.62 + 0.34 * THREE.MathUtils.smoothstep(point.y, 0, 0.38);
        // An old pine sheds its grey plates higher up and shows orange bark.
        const bare = pine ? THREE.MathUtils.smoothstep(point.y, 0.16, 0.5) : 0;
        wood.c.push(barkTint[0] * shade * (1 + 0.75 * bare), barkTint[1] * shade * (1 + 0.12 * bare), barkTint[2] * shade * (1 - 0.3 * bare));
        if (j && i) {
          const q = base + j * (sides + 1) + i;
          wood.i.push(q - sides - 2, q - sides - 1, q - 1, q - sides - 1, q, q - 1);
        }
      }
    }
  }
  const group = species === 'hazel' || species === 'willow' ? 1 : speciesNames.indexOf(species);
  function spray(base, angle, rise, len, width, roll, tone) {
    const start = leaves.p.length / 3,
      dir = radial(angle, 1, rise).normalize();
    const side = new THREE.Vector3().crossVectors(dir, up).normalize().applyAxisAngle(dir, roll);
    const normal = new THREE.Vector3().crossVectors(side, dir).normalize();
    const x0 = (group % 2) * 0.5,
      y0 = group < 2 ? 0.5 : 0;
    for (let j = 0; j < 3; j++)
      for (let i = 0; i < 2; i++) {
        const t = j * 0.5,
          u = i;
        const v = base
          .clone()
          .addScaledVector(dir, len * t)
          .addScaledVector(side, (u - 0.5) * width);
        v.y += Math.sin(t * Math.PI) * len * (needle ? 0.21 : 0.16);
        v.addScaledVector(normal, (u - 0.5) * Math.sin(Math.PI * t) * width * 0.18);
        leaves.p.push(v.x, v.y, v.z);
        leaves.uv.push(x0 + 0.002 + u * 0.496, y0 + 0.002 + t * 0.496);
        const outside = THREE.MathUtils.smoothstep(Math.hypot(v.x, v.z), 0.05, needle ? 0.3 : 0.43);
        const light =
          tone *
          (0.79 + 0.28 * t) *
          (0.85 + 0.29 * THREE.MathUtils.smoothstep(v.y, 0.25, 0.95)) *
          (0.8 + 0.34 * outside);
        leaves.c.push(light * (needle ? 0.9 : 1.0), light, light * (needle ? 1.02 : 0.92));
        if (j && i) {
          const n = start + j * 2 + i;
          leaves.i.push(n - 3, n - 1, n - 2, n - 2, n - 1, n);
        }
      }
  }
  if (species === 'hazel' || species === 'willow') {
    const willow = species === 'willow',
      n = willow ? 7 : 10;
    for (let i = 0; i < n; i++) {
      const heading = phase + i * 2.39996 + rng() * 0.55;
      const radius = (0.18 + rng() * 0.29) * (willow ? 0.89 : 1);
      const root = radial(heading, rng() * 0.05, -0.005);
      const y = 0.49 + 0.27 * rng();
      const elbow = root.clone().add(radial(heading, radius * 0.36, y * 0.55));
      const tip = root.clone().add(radial(heading + 0.35, radius, y));
      tube([root, elbow, tip], [willow ? 0.027 : 0.016, 0.011, 0.0027], 5);
      for (let j = 0; j < 7; j++) {
        const a = heading + (j - 3) * 0.51 + rng() * 0.56;
        const shoot = elbow.clone().lerp(tip, 0.14 + rng() * 0.84);
        const fork = shoot.clone().add(radial(a, 0.07 + 0.09 * rng(), 0.06 + 0.1 * rng()));
        tube([shoot, fork], [0.0063, 0.002], 3);
        for (let k = 0; k < 6; k++) {
          const b = a + (k - 2.5) * 0.68 + 0.48 * rng(),
            pt = fork.clone().add(radial(b, 0.018 + rng() * 0.035, 0.014 * rng()));
          const ln = (0.13 + rng() * 0.13) * 1.14;
          spray(
            pt,
            b,
            willow ? -0.56 - rng() : 0.22 + rng() * 0.95,
            ln * (willow ? 1.48 : 1),
            ln * (willow ? 0.42 : 0.78 + rng() * 0.31),
            (rng() - 0.5) * 2.6,
            0.78 + 0.45 * rng(),
          );
        }
      }
    }
    return crown(finish(wood), finish(leaves));
  }
  const trunkRadius = oak ? 0.033 : pine ? 0.022 : spruce ? 0.021 : 0.023;
  const leaderHeight = oak ? 0.77 : pine ? 0.89 : spruce ? 0.98 : 0.93,
    trunk = [];
  for (let j = 0; j <= 9; j++) {
    const t = j / 9;
    const drift = (oak ? 0.078 : pine ? 0.045 : 0.02) * (asymmetric ? 1.65 : 1);
    trunk.push(
      V(
        drift * (Math.sin(t * 4.7 + phase) - Math.sin(phase)) * t,
        t * leaderHeight,
        drift * Math.sin(t * 3.1) * t + (asymmetric ? 0.10 * t * t : 0),
      ),
    );
  }
  tube(
    trunk,
    trunk.map((p, j) => trunkRadius * (1 - (j / 9) * 0.9) * (j === 0 ? 1.52 : j === 1 ? 1.05 : 1)),
    8,
  );
  for (let i = 0; i < 8; i++) {
    const a = phase + (i / 8) * Math.PI * 2 + 0.3 * rng(),
      r = trunkRadius * (1.6 + rng() * 1.6);
    tube(
      [radial(a, r, -0.008), radial(a, r * 0.6, 0.011), radial(a, r * 0.2, 0.095)],
      [0.007, trunkRadius * 0.46, trunkRadius * 0.48],
      4,
    );
  }
  const fromTrunk = (t) => {
    const i = Math.min(8, Math.floor(t * 9));
    return trunk[i].clone().lerp(trunk[i + 1], t * 9 - i);
  };
  if (spruce) {
    for (let layer = 0; layer < 13; layer++) {
      const t = layer / 12,
        count = Math.round((asymmetric ? 6.3 : 8.4) - 3 * t);
      for (let j = 0; j < count; j++) {
        const a = phase + (j / count) * 6.283 + layer * 2.17 + rng() * 0.25;
        const base = fromTrunk((asymmetric ? 0.24 + 0.70 * t : 0.12 + 0.82 * t) + (rng() - 0.5) * 0.067);
        const reach = 0.245 * (1 - 0.84 * t) * (0.82 + 0.32 * rng()) * (asymmetric ? 1 + .42 * Math.cos(a - phase) : 1),
          tip = base.clone().add(radial(a, reach, -0.006 + 0.038 * t));
        const mid = base.clone().lerp(tip, 0.58);
        mid.y -= reach * 0.19;
        tube([base, mid, tip], [0.004 * (1 - 0.56 * t), 0.0026 * (1 - 0.55 * t), 0.0009], 3);
        const nodes = t > 0.6 ? 3 : 5;
        for (let k = 0; k < nodes; k++) {
          const u = 0.22 + 0.69 * (k / (nodes - 1)),
            node = base.clone().lerp(tip, u);
          for (const s of [-1, 1]) {
            spray(
              node,
              a + s * (0.4 + rng() * 0.48),
              -0.12 + rng() * 0.92,
              reach * (0.5 + 0.25 * rng()) * 1.12,
              reach * 0.64,
              (rng() - 0.5) * 2.64,
              0.9 + 0.39 * rng(),
            );
            if (k % 2 === 0)
              spray(
                node,
                a + s * 0.44,
                -0.95 - rng(),
                reach * (0.31 + 0.2 * rng()) * 1.12,
                reach * 0.43,
                (rng() - 0.5) * 2,
                0.81 + 0.28 * rng(),
              );
          }
        }
      }
    }
  } else {
    const limbs = asymmetric ? (oak ? 10 : pine ? 13 : 14) : oak ? 16 : pine ? 20 : 18;
    for (let j = 0; j < limbs; j++) {
      const t = j / (limbs - 1);
      // A low spreading oak, a high-crowned beech and a flat-topped pine
      // have distinct scaffold limbs even when their leaves are silhouettes.
      const first = asymmetric ? (oak ? .16 : pine ? .63 : .46) : oak ? .26 : pine ? .50 : .32;
      const last = oak ? .95 : pine ? .98 : .94;
      const level = first + (last - first) * t;
      const joint = fromTrunk(level),
        a = phase + j * 2.39996 + (rng() - 0.5) * 0.8;
      const spread = asymmetric ? (oak ? 1.20 : pine ? 1.40 : .87) * (1 + .36 * Math.cos(a - phase)) : 1;
      const reach = (oak ? 0.39 : pine ? 0.27 : 0.29) * (1 - 0.68 * t * t) * (0.79 + 0.34 * rng()) * spread;
      const upturn = (oak ? 0.12 : pine ? 0.08 : 0.14) + 0.06 * rng();
      const elbow = joint.clone().add(radial(a + 0.23, reach * 0.39, upturn * 0.79));
      const arm = joint.clone().add(radial(a, reach, upturn));
      const size = trunkRadius * (0.36 - 0.22 * t);
      const shoulder = joint
        .clone()
        .lerp(elbow, 0.52)
        .add(radial(a - 0.2, reach * 0.027, 0.007));
      const bend = elbow
        .clone()
        .lerp(arm, 0.46)
        .add(radial(a + 0.66, reach * 0.04, -0.013));
      tube([joint, shoulder, elbow, bend, arm], [size, size * 0.8, size * 0.61, size * 0.39, 0.0034], 5);
      for (let k = 0; k < (pine ? 4 : 5); k++) {
        const u = 0.02 + k * 0.2,
          sign = k % 2 === 0 ? 1 : -1;
        const shoot = elbow.clone().lerp(arm, u),
          b = a + sign * (0.55 + 0.66 * rng());
        const stretch = (oak ? 0.105 : pine ? 0.085 : 0.095) * (0.8 + 0.45 * rng()) * (1 - 0.28 * t);
        const twig = shoot.clone().add(radial(b, stretch, 0.072 + rng() * 0.075));
        const kink = shoot
          .clone()
          .lerp(twig, 0.49)
          .add(radial(b + 0.75, 0.009, 0.004));
        tube([shoot, kink, twig], [size * 0.4, 0.0026, 0.0009], 3);
        // The last three leave from halfway, so that no bare rods show under the crown.
        const sprayCount = 9;
        for (let m = 0; m < sprayCount; m++) {
          const angle = b + (m - (sprayCount - 1) * 0.5) * 0.68 + (rng() - 0.5) * 0.83;
          const anchor = (m < sprayCount - 3 ? twig : kink).clone().add(radial(angle, 0.009 + rng() * 0.027, (rng() - 0.5) * 0.036));
          const length = (pine ? 0.141 : oak ? 0.143 : 0.139) * (0.69 + rng() * 0.64) * (1 - 0.11 * t) * 1.12;
          spray(
            anchor,
            angle,
            (pine ? -0.1 : -0.55) + rng() * (pine ? 1 : 1.9),
            length,
            length * (pine ? 0.90 : 0.82 + rng() * 0.49),
            (rng() - 0.5) * 2.95,
            0.82 + 0.53 * rng(),
          );
        }
      }
    }
    if (pine)
      for (let j = 0; j < 6; j++) {
        const base = fromTrunk(0.28 + j * 0.05),
          a = phase + j * 2.4,
          mid = base.clone().add(radial(a, 0.047, 0.014)),
          tip = base.clone().add(radial(a + 0.15, 0.072 + 0.045 * rng(), -0.009 + 0.045 * rng()));
        tube([base, mid, tip], [0.0036, 0.0024, 0.0008], 4);
      }
  }
  return crown(finish(wood), finish(leaves));
}

export function treeMaterials(texture, picture = 'flora/branch-sprays') {
  const norm = texture('flora/furrowed-bark-normal');
  norm.colorSpace = THREE.NoColorSpace;
  const bark = new THREE.MeshStandardMaterial({
    map: texture('flora/furrowed-bark'),
    normalMap: norm,
    roughness: 0.96,
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  const sprays = texture(picture, true);
  const foliage = new THREE.MeshLambertMaterial({
    map: sprays,
    vertexColors: true,
    alphaTest: 0.42,
    alphaToCoverage: true,
    side: THREE.DoubleSide,
  });
  return { bark, foliage };
}

export const stillDither = { value: 0 };

// The projected views use this same turn. Position is in the stage frame,
// so reversing a run or restarting it cannot turn a tree around.
export const treeYaw = (x, z) => (x * .37 + z * .51) % (2 * Math.PI);
export const trunkSeed = root => `fract(dot(${root},vec2(.40179,.30738)))`;

// A single threshold chooses the representation for a whole ray, including
// the trunk and all leaves in front of one another. Randomising per leaf
// instead can make both versions opaque at the midpoint. The two sides of
// the transition share a root, even where the impostor extends into the soil.
export function treeLodShader(shader, eye, distant, paired = 'true', phase = ditherPhase, rows = false) {
  const shadow = phase === stillDither;
  const tree = !rows && !shadow;
  const height = tree ? branchFractionGLSL + (distant ? '' : 'attribute float treeHeight;') : '';
  const end = shadow && rows ? 'treeEye.w * .5' : 'treeEye.w';
  const varying = 'varying float vTreeLod; ' + (shadow ? 'varying vec3 vTreeSpot;' : 'varying float vTreeSeed;');
  // A shadow map is redrawn only occasionally. Keep its original fixed
  // distances, stationary clumps and overlap, independent of frame time.
  const transition = shadow ? `
    vTreeSpot=position*13.;
    vTreeLod=${paired} ? smoothstep(stopAt - ${rows ? '8.' : '14.'}, stopAt, distance(treeEye.xyz,treeOrigin)) : 1.;` : `
    vTreeSeed=${rows ? '0.' : trunkSeed('treeOrigin.xz')};
    ${tree ? `stopAt*=branchFraction(length(instanceMatrix[1].xyz)${distant ? '' : '*treeHeight'});` : ''}
    stopAt*=1.-.086*vTreeSeed;
    float band=min(${rows ? '15.' : '42.'}, stopAt*.51);
    vTreeLod=${paired} ? smoothstep(stopAt-band,stopAt,length(treeEye.xz-treeOrigin.xz)) : 1.;`;
  shader.uniforms.treeEye = { value: eye };
  shader.uniforms.treePhase = phase;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nuniform vec4 treeEye; ' + height + varying)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3 treeOrigin=(modelMatrix*instanceMatrix)[3].xyz;
      float stopAt=${end};
      ${transition}`);
  if (!distant) {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n if(vTreeLod>=0.999)gl_Position=vec4(2.,2.,2.,1.);',
    );
  }
  const threshold = shadow ? `
    vec3 clump=floor(vTreeSpot+.45*sin(vTreeSpot.yzx*1.7));
    treeDither=mix(fract(sin(dot(clump,vec3(12.9898,78.233,37.719)))*43758.5453),treeDither,.06);
    if(${distant ? 'treeDither>=vTreeLod*1.7' : 'treeDither<vTreeLod*1.7-.7'})discard;` : `
    treeDither=fract(treeDither+vTreeSeed);
    if(treeDither${distant ? '>=' : '<'}vTreeLod)discard;`;
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform float treePhase; ' + varying)
    .replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
      float treeDither=fract(treePhase+52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
      ${threshold}`);
}
