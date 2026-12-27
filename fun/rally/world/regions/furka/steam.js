import * as THREE from 'three';
import { weather } from '../../daylight.js';

// One transparent draw. The steam leaves the stack quickly, spreads, then
// loses upward speed as the valley wind carries it back over the coaches.
export function steam(c, chimney) {
  const pos = [], uv = [], phase = [], indices = [];
  for (let i = 0; i < 24; i++) {
    const t = i / 24;
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      pos.push(-18 * t * t + u * (1 + t * 5), (18 - 6 * t) * t + v * (1 + t * 5), -4 * t);
      uv.push(u, v);
      phase.push(t);
    }
    const a = i * 4;
    indices.push(a, a + 1, a + 2, a, a + 2, a + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('phase', new THREE.Float32BufferAttribute(phase, 1));
  geo.setIndex(indices);
  const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.seconds = c.windTime;
    shader.uniforms.cloudLight = weather.air;
    shader.vertexShader = 'uniform float seconds; attribute float phase; varying vec3 puff;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      float t = fract(phase + seconds / 6.4);
      float a = phase * 119. + t * 3.;
      vec3 drift = vec3(-18.*t*t, (18. - 6.*t)*t, -4.*t);
      drift += t * vec3(1.25*sin(a), cos(a*1.6), 1.37*cos(a));
      vec4 mvPosition = modelViewMatrix * vec4(drift, 1.);
      mvPosition.xy += uv * (.38 + t * (5. + .8 * cos(a*2.)));
      puff = vec3(mat2(cos(a), sin(a), -sin(a), cos(a)) * uv, t);
      gl_Position = projectionMatrix * mvPosition;
    `);
    shader.fragmentShader = 'uniform vec3 cloudLight; varying vec3 puff;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
      vec2 p = puff.xy;
      float r = length(p) + .08 * sin(p.x*11.) * cos(p.y*8.) + .035*sin(dot(p, vec2(15., 21.)));
      float alpha = (1. - smoothstep(.18, .99, r)) * (1. - smoothstep(.08, 1., puff.z));
      diffuseColor = vec4(cloudLight * mix(.46, 1.27, smoothstep(0., .2, puff.z)), .47 * alpha);
    `);
  };
  mat.customProgramCacheKey = () => 'furka-steam';
  const plume = new THREE.Mesh(geo, mat);
  plume.position.copy(chimney);
  plume.userData.range = 1200;
  c.root.add(plume);
}
