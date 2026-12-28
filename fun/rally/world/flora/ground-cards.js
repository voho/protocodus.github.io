import * as THREE from 'three';
import { cutLeaves, thinLeafLighting } from './lighting.js';
import { stemWind } from './wind.js';

// One atlas and spatial batch cover herbs, flowers and small scrub. The yaw
// of each instance identifies its tile; its silhouette faces the driver.
const slots = [
  'flora/bracken0',
  'flora/bracken1',
  'flora/nettles0',
  'flora/nettles1',
  'flora/forbs0',
  'flora/forbs1',
  'flora/periwinkle0',
  'flora/periwinkle1',
  'flora/oxeye',
  'flora/yarrow',
  'flora/knapweed',
  'flora/fireweed',
  'flora/seedhead',
  'scrub0',
  'scrub1',
  'flora/bilberry',
];
const tile = new Map(
  slots.map((name, i) => {
    const yaw = (i * Math.PI) / 8;
    return [name, { yaw, cos: Math.cos(yaw), sin: Math.sin(yaw) }];
  }),
);

export function groundCards(ctx) {
  const geom = new THREE.PlaneGeometry(1, 1, 2, 1).translate(0, 0.5, 0);
  const mat = new THREE.MeshLambertMaterial({
    map: ctx.texture('flora/ground-plants', true),
    alphaTest: 0.28,
    alphaToCoverage: true,
    side: THREE.DoubleSide,
  });
  mat.userData.understory = true;
  mat.userData.layer = 'herbs';
  mat.userData.cellSize = 50;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.plantRange = ctx.plantRange;
    shader.uniforms.windTime = ctx.windTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec4 plantRange;\n' + stemWind)
      .replace(
        '#include <uv_vertex>',
        `
      #include <uv_vertex>
      float turn = atan(instanceMatrix[2].x, instanceMatrix[2].z);
      float slot = mod(floor(turn * 2.5464791 + 0.5) + 16., 16.);
      vec2 tileBase = vec2(mod(slot,4.), 3. - floor(slot / 4.));
      vMapUv = (tileBase + mix(vec2(6. / 336.), vec2(330. / 336.), uv)) * .25;
    `,
      )
      .replace(
        '#include <defaultnormal_vertex>',
        `
      vec3 base = (modelMatrix * instanceMatrix * vec4(0.,0.,0.,1.)).xyz;
      vec2 viewFacing = normalize(cameraPosition.xz - base.xz + vec2(.000001));
      float phase = fract(sin(dot(floor(base.xz * 12.), vec2(43.39,27.123))) * 3762.71);
      vec2 across = vec2(viewFacing.y,-viewFacing.x);
      float wide = length(instanceMatrix[0].xyz);
      float tall = length(instanceMatrix[1].xyz);
      float head = position.y;
      float planeX = position.x * (phase < .5 ? -1. : 1.);
      // A cupped silhouette and splayed stem tips give a different contour
      // on approach from either direction. The base stays on its soil contact.
      vec2 offset = across * wide * planeX * (.87 + phase*.17) +
                    viewFacing * ((1.-abs(planeX)*2.)*.16 - .065) * wide * head +
                    vec2(sin(phase*6.283),cos(phase*6.283)) * tall * (.05+.13*phase) * head;
      float distantScale = 1. - smoothstep(.7 * plantRange.y, plantRange.y, length(cameraPosition.xz - base.xz));
      offset *= distantScale;
      vec3 soilNormal = instanceMatrix[1].xyz / tall;
      float groundSlope = -dot(soilNormal.xz, offset) / max(.55, soilNormal.y);
      vec3 placed = base + vec3(offset.x, tall * head * distantScale + groundSlope*(1.-.56*head), offset.y);
      // The scrub and bilberry at the end of the atlas are woody.
      placed.xz += stemSway(base.xz, tall * head * distantScale, slot >= 13. ? .031 : .072);
      vec2 spread = across*planeX*.88 + viewFacing*(.18+.16*head);
      vec3 clusterNormal = normalize(soilNormal * (.84 - .22*head) + vec3(spread.x,.22,spread.y));
      vec3 transformedNormal = mat3(viewMatrix)*clusterNormal;
    `,
      )
      .replace(
        '#include <project_vertex>',
        `vec4 mvPosition=viewMatrix*vec4(placed,1.);
        gl_Position=projectionMatrix*mvPosition;`,
      )
      .replace('#include <worldpos_vertex>', 'vec4 worldPosition=vec4(placed,1.);');
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nnormal*=faceDirection;',
    );
    thinLeafLighting(shader, 0.66);
    cutLeaves(shader);
  };
  const tint = new THREE.Color();
  const grades = new Map();
  // All mats take their contact plane from the terrain. Nearby plants share
  // slope samples, preserving continuous coverage on a ditch or an uphill bank.
  function soilGradient(x, z) {
    const ix = Math.floor(x / 2.8),
      iz = Math.floor(z / 2.8),
      key = ix + ',' + iz;
    if (!grades.has(key)) {
      const cx = (ix + 0.5) * 2.8,
        cz = (iz + 0.5) * 2.8;
      const d = ctx.route.project(cx, cz).distance,
        h = ctx.route.heightAt(cx, cz, d);
      const dx = THREE.MathUtils.clamp((ctx.route.heightAt(cx + 0.67, cz, d) - h) / 0.67, -0.85, 0.85);
      const dz = THREE.MathUtils.clamp((ctx.route.heightAt(cx, cz + 0.67, d) - h) / 0.67, -0.85, 0.85);
      grades.set(key, { dx, dz, n: Math.hypot(dx, 1, dz) });
    }
    return grades.get(key);
  }
  return (kind, x, y, z, h, w, color) => {
    const slot = tile.get(kind);
    if (slot === undefined) return false;
    // Ground-hugging dock rosettes stay below the surrounding nettle stems.
    const plantScale = kind.startsWith('flora/forbs') ? 0.31 : kind.startsWith('flora/bracken') ? 0.81 : 1;
    const { dx, dz, n } = soilGradient(x, z);
    const pitch = Math.atan(-slot.sin * dx - slot.cos * dz);
    const roll = Math.asin((slot.cos * dx - slot.sin * dz) / n);
    const shade = ctx.shadeAt(x, z);
    // The scans were taken in the shade of a wood. Out on the turf they need lifting.
    tint.set(color).multiplyScalar((slots.indexOf(kind) < 8 || slots.indexOf(kind) > 12 ? 1.75 : 1.2) - 0.12 * shade);
    ctx.instance(
      geom,
      mat,
      x,
      y,
      z,
      w * plantScale,
      h * plantScale,
      w * plantScale,
      slot.yaw,
      tint,
      pitch,
      roll,
    );
    return true;
  };
}
