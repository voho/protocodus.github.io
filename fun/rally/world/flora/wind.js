// Follow cloudSun in daylight.js. Bend the leading edge of each gust with a
// slower crosswind, so open fields don't light up in parallel stripes.
// Return the broad pulse, the quicker gusts it carries and the crosswind.
export const windField = `
  vec3 windAt(vec2 root, float seconds) {
    vec2 air = root + vec2(5.5, 2.4) * seconds;
    float shear = sin(dot(air, vec2(.103, -.161)) - .37 * seconds);
    float arc = abs(fract(dot(air, vec2(.0071, .0187)) - .022 * seconds) - .5);
    float roll = 2. * smoothstep(0., .5, arc) - 1.;
    float pulse = sin(dot(air, vec2(.106, .021)) + 1.38 * shear + 1.15 * roll);
    float gust = sin(dot(air, vec2(.226, .167)) - 1.4 * shear + 1.65 * roll + .58 * pulse);
    return vec3(pulse, gust * (.72 + .28 * pulse), .65 * shear + .55 * roll);
  }
  vec2 windPush(float along, float across) {
    return vec2(-.917, -.400) * along + vec2(.400, -.917) * across;
  }`;

// The same delay at each trunk in the model, projected crown and sun shadow.
// A heavy crown keeps moving a little after the grasses have sprung back.
export const treeWind = `
  uniform float windTime;
  ${windField}
  vec2 treeSway(vec2 root, float elevation) {
    float lag = .16 + .28 * fract(dot(root, vec2(.277, .471)));
    vec3 air = windAt(root, windTime - lag);
    float height = max(0., elevation);
    float flex = height * min(.018, .003 + height * .00068);
    return flex * windPush(.17 + .61 * air.x + .28 * air.y, .16 * air.z);
  }`;

export const stemWind = `
  uniform float windTime;
  ${windField}
  vec2 stemSway(vec2 root, float elevation, float flex) {
    vec3 air = windAt(root, windTime - .075);
    return elevation * flex * windPush(.28 + .43 * air.x + .73 * air.y, .19 * air.z);
  }`;

// Apply a world-space displacement in the rotated, scaled model's frame.
// Rows can span several metres. Sample along each one so the wind joins up
// even when two short sections are replaced by one longer section.
function bendMesh(shader, clock, field, displacement) {
  shader.uniforms.windTime = clock;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + field)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      {
        vec2 axisX = instanceMatrix[0].xz, axisZ = instanceMatrix[2].xz;
        vec2 root = (modelMatrix * instanceMatrix)[3].xz;
        float height = max(0., position.y) * length(instanceMatrix[1].xyz);
        vec2 sway = ${displacement};
        transformed.x += dot(sway, axisX) / max(.0001, dot(axisX, axisX));
        transformed.z += dot(sway, axisZ) / max(.0001, dot(axisZ, axisZ));
      }`);
}

export function bendBranchMesh(shader, clock) {
  bendMesh(shader, clock, treeWind, 'treeSway(root, height)');
}

export function bendFlowers(shader, clock) {
  bendMesh(shader, clock, stemWind, 'stemSway(root, height, min(.072, .065 * height))');
}

export function bendRows(shader, clock, flex) {
  bendMesh(shader, clock, stemWind, `stemSway(root + axisX * position.x + axisZ * position.z, height, ${flex})`);
}
