import * as THREE from 'three';
import { weather } from '../../daylight.js';
import { hash } from '../../geology/surface.js';

// Small groups riding the updraught off the cliffs. Each flight is a single
// gliding circuit with a brief burst of wingbeats on the windward leg.
const flights = {
  ireland: [
    [640, 86, 59, 5], [2530, 87, 62, 4], [2960, 79, 67, 7], [3260, 111, 55, 3],
    [3530, 74, 60, 6], [4380, 124, 48, 3], [4650, 86, 37, 5],
  ],
  bretagne: [
    [2800, 78, 28, 4], [2990, 123, 36, 3], [3570, 88, 41, 4], [4300, 97, 48, 6],
    [4510, 88, 59, 5], [4790, 108, 58, 4], [5180, 84, 66, 8], [5330, 107, 66, 3], [5600, 126, 71, 6],
  ],
};

export function seabirds(c) {
  const pos = [], centre = [], flight = [], colours = [], indices = [];
  const white = 0xfff9ea, grey = 0xb9c2c8, black = 0x34383b;
  const tone = new THREE.Color();
  for (const [d, left, height, count] of flights[c.stage.id]) {
    const { x, z } = c.at(d, -left);
    for (let i = 0; i < count; i++) {
      const pick = (n) => hash(d, i, n);
      const ox = x + (pick(1) - 0.5) * 13, oz = z + (pick(2) - 0.5) * 13, oy = height + 12 * (pick(3) - 0.5);
      const radius = 19 + 14 * pick(4), phase = pick(5) * 6.28, speed = (7 + 4 * pick(6)) / radius;
      const size = 0.89 + 0.23 * pick(7);
      const patch = (colour, ...points) => {
        const first = pos.length / 3;
        tone.setHex(colour);
        for (const p of points) {
          pos.push(ox + p[0] * size, oy + p[1] * size, oz + p[2] * size);
          centre.push(ox, oy, oz);
          flight.push(radius, phase, speed);
          colours.push(tone.r, tone.g, tone.b);
        }
        for (let k = 2; k < points.length; k++) indices.push(first, first + k - 1, first + k);
      };
      // Tapered body, fork of the tail, grey coverts and black primaries.
      const nose = [0, 0.04, 0.32], back = [0, 0, -0.21];
      for (const s of [-1, 1]) {
        patch(white, nose, [s*0.086, 0, 0], back, [0, 0.096, 0]);
        patch(grey, nose, [s*0.086, 0, 0], back, [0, -0.092, 0]);
        patch(white, [0, 0, -0.1], [s*0.13, 0, -0.34], [0, 0.015, -0.32]);
        patch(grey, [s*0.04,0,0.07], [s*0.39,0.092,0.14], [s*0.59,0.07,0.036], [s*0.52,0.075,-0.096], [s*0.06,0,-0.14]);
        patch(black, [s*0.59,0.07,0.036], [s*0.85,0.04,-0.17], [s*0.52,0.075,-0.096]);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  for (const [name, data] of Object.entries({ position: pos, centre, flight, color: colours }))
    geo.setAttribute(name, new THREE.Float32BufferAttribute(data, 3));
  geo.setIndex(indices);
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.seconds = c.windTime;
    shader.uniforms.skylight = weather.air;
    shader.vertexShader = 'uniform float seconds; attribute vec3 centre, flight;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      float t = seconds * flight.z + flight.y;
      vec3 radial = vec3(cos(t), 0., sin(t));
      vec3 tangent = vec3(-radial.z, 0., radial.x);
      float bank = .25 + .16 * sin(t + flight.y);
      vec3 bird = position - centre;
      float wing = abs(bird.x);
      float beat = smoothstep(.44, .92, cos(t + flight.y * 1.65));
      float flap = sin(seconds * 17. + flight.y - wing * .84);
      bird.y += bank * bird.x + beat * flap * max(0., wing - .085) * .63;
      bird.x *= 1. - .15 * beat * abs(flap);
      vec3 transformed = centre + radial * (flight.x + bird.x) + tangent * bird.z;
      transformed.y += bird.y + 3.65 * sin(t + flight.y) + 1.42 * cos(t * 2.);
    `);
    shader.fragmentShader = 'uniform vec3 skylight;\n' + shader.fragmentShader.replace('#include <color_fragment>',
      '#include <color_fragment>\n diffuseColor.rgb *= skylight * .74;');
  };
  material.customProgramCacheKey = () => 'atlantic-seabirds';
  const birds = new THREE.Mesh(geo, material);
  birds.frustumCulled = false;
  birds.userData.hill = true;
  c.root.add(birds);
}
