import { MathUtils, ShaderChunk } from 'three';

// World X, world Z and cosine-weighted open sky, measured from the same capture.
// The underlying scenery assets are attributed in asset-credits.txt.
const landmarks = [
  [-29.7, 9.7, 0.908],
  [40.8, -216.8, 0.947],
  [29, -433.7, 0.936],
  [71.6, -618.9, 0.767],
  [148.7, -738, 0.699],
  [108.7, -834.1, 0.759],
  [182.2, -900, 0.712],
  [213.2, -1031.1, 0.567],
  [206.1, -1133.7, 0.92],
  [333.6, -1380.6, 0.655],
  [252.9, -1590, 0.86],
  [337.1, -1758.8, 0.822],
  [315.2, -1851.8, 0.752],
  [196.9, -2086.4, 0.98],
  [215.9, -2381.5, 0.933],
  [231.9, -2686, 0.905],
];

export function sampleRoadside(x, z, target) {
  let best = Infinity;
  for (let i = 1; i < landmarks.length; i++) {
    const a = landmarks[i - 1],
      b = landmarks[i],
      dx = b[0] - a[0],
      dz = b[1] - a[1];
    const t = MathUtils.clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz), 0, 1);
    const distance = (x - a[0] - dx * t) ** 2 + (z - a[1] - dz * t) ** 2;
    if (distance < best) {
      best = distance;
      const blend = t * t * (3 - 2 * t);
      target.set(i - 1, i, blend, MathUtils.lerp(a[2], b[2], blend));
    }
  }
  return target;
}

const localRadiance = `
uniform sampler2D roadsideAtlas;
uniform vec3 uAir;

vec4 probeFetch(float index, vec2 oct, float level) {
  vec2 tile=vec2(mod(index,4.),3.-floor(index*.25));
  vec2 st=(tile+(vec2(7.)+(oct*.5+.5)*114.)/128.)*.25;
  return textureLod(roadsideAtlas,st,level);
}
vec3 roadRadiance(vec3 dir, float roughness, vec3 sky, vec3 blend) {
  vec2 oct=dir.xz/(abs(dir.x)+abs(dir.y)+abs(dir.z));
  if(dir.y<0.) oct=(1.-abs(oct.yx))*mix(vec2(-1.),vec2(1.),step(vec2(0.),oct));
  float blur=min(3.05,log2(1.+31.*roughness*roughness));
  vec4 local=mix(probeFetch(blend.x,oct,blur),probeFetch(blend.y,oct,blur),blend.z);
  // The probes were captured in afternoon light. Dim them to the stage's hour.
  return sky*(1.-local.a)+local.rgb*vec3(.34,.33,.37)*uAir;
}
`;

export function roadsideEnvironment(blend, condition) {
  const shaded = `return roadRadiance(reflectVec, roughness, envMapColor.rgb, ${blend}) * envMapIntensity;`;
  const sky = 'return envMapColor.rgb * envMapIntensity;';
  return (
    localRadiance +
    ShaderChunk.envmap_physical_pars_fragment.replace(
      sky, condition ? `if (${condition}) { ${shaded} }
${sky}` : shaded,
    )
  );
}
