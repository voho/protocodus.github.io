// Paints an equirectangular sky for a stage condition and writes it as Radiance .hdr:
// node scripts/rally/paint-sky.mjs <day|rain|mist|night|snow> <out.hdr>
// Then bake-sky.mjs turns the .hdr into the textures that the stage loads.
// Single scattering through a spherical atmosphere, with a cloud slab marched
// towards the light. The sun or moon sits at azimuth 0 so that bake-sky can turn it.
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

import { chromium } from 'playwright';
const SKIES = {
  // elevation of the light in degrees, its colour, cloud cover and slab, haze
  day: { place: [7.3, 5.1], elevation: 44, light: [20, 19.4, 18.6], cover: 0.45, density: 1.5, base: 1.5, top: 3.4, scale: 0.42, haze: 1, gain: 1, detail: 0.95, fade: 0.032, pale: 1, bounce: 0.4, cirrus: 0.4 },
  rain: { place: [42.3, 30.1], elevation: 52, light: [11, 11.4, 12.2], cover: 0.62, density: 0.3, base: 0.8, top: 1.5, scale: 0.6, haze: 5, gain: 1, detail: 1.1, fade: 0.05, ceiling: 1 },
  mist: { place: [7.3, 5.1], elevation: 15, light: [20, 18.2, 16.4], cover: 0.36, density: 0.5, base: 4.4, top: 5.0, scale: 0.17, haze: 7, gain: 1, detail: 0.5, fade: 0.035, veil: 1 },
  snow: { place: [7.3, 5.1], elevation: 17, light: [20, 18.6, 17.4], cover: 0.6, density: 0.8, base: 1.9, top: 2.8, scale: 0.34, haze: 2.4, gain: 1, detail: 0.45, fade: 0.045, veil: 0.4, pale: 0.75, bounce: 0.25 },
  night: { place: [42.3, 30.1], elevation: 21, light: [0.42, 0.5, 0.66], cover: 0.40, density: 0.75, base: 2.6, top: 3.6, scale: 0.30, haze: 0.8, gain: 1, detail: 0.42, fade: 0.03, stars: 1, pale: 1 },
};
const [name, out] = process.argv.slice(2);
const sky = SKIES[name];
if (!sky || !out) throw new Error('Pass one of ' + Object.keys(SKIES).join(', ') + ' and an output file.');

const fragment = `
precision highp float;
#define STEPS 96
uniform vec3 uSun, uLight;
uniform float uCover, uDensity, uBase, uTop, uScale, uHaze, uStars, uDetail, uFade, uVeil, uPale, uBounce, uCirrus, uCeiling;
uniform vec2 uSize, uPlace;
const float PI = 3.14159265, R = 6360., A = 6420.;
float hash(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p, int n) { float a = .5, s = 0.; for (int i = 0; i < 8; i++) { if (i >= n) break; s += a * noise(p); p = p * 2.03 + vec3(17.1, 9.2, 5.7); a *= .5; } return s; }
float worley(vec3 p) {
  vec3 i = floor(p), f = fract(p); float d = 1.;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    vec3 g = vec3(x, y, z), o = vec3(hash(i + g), hash(i + g + 41.7), hash(i + g + 93.1));
    vec3 q = g + o - f; d = min(d, dot(q, q));
  }
  return 1. - sqrt(d);
}
vec2 shell(vec3 o, vec3 d, float r) { float b = dot(o, d), c = dot(o, o) - r * r, h = b * b - c; if (h < 0.) return vec2(-1.); h = sqrt(h); return vec2(-b - h, -b + h); }
const vec3 rayleigh = vec3(.0058, .0135, .0331), ozone = vec3(.00065, .00188, .00008);
vec3 depthTo(vec3 p, vec3 d) {
  float len = shell(p, d, A).y, st = len / 8.; vec3 od = vec3(0.);
  for (int i = 0; i < 8; i++) { float h = length(p + d * st * (float(i) + .5)) - R; h = max(h, 0.); od += vec3(exp(-h / 8.), exp(-h / 1.2), max(0., 1. - abs(h - 25.) / 15.)) * st; }
  return od;
}
vec3 extinction(vec3 od) { return exp(-(rayleigh * od.x + vec3(.0036 * uHaze) * od.y + ozone * od.z)); }
vec3 air(vec3 d, float maxLen) {
  vec3 o = vec3(0., R + .35, 0.); float len = min(maxLen, shell(o, d, A).y), st = len / 28.;
  vec3 od = vec3(0.), sr = vec3(0.), sm = vec3(0.);
  for (int i = 0; i < 28; i++) {
    vec3 p = o + d * st * (float(i) + .5); float h = max(0., length(p) - R);
    vec3 dens = vec3(exp(-h / 8.), exp(-h / 1.2), max(0., 1. - abs(h - 25.) / 15.)) * st;
    od += dens; vec3 t = extinction(od + depthTo(p, uSun));
    // A little isotropic light stands in for the later bounces.
    vec3 more = extinction(od) * extinction(depthTo(p, normalize(uSun + vec3(0, .7, 0)))) * .22;
    sr += dens.x * (t + more); sm += dens.y * (t + more);
  }
  float mu = dot(d, uSun), g = .76;
  float pr = 3. / (16. * PI) * (1. + mu * mu);
  float pm = 3. / (8. * PI) * (1. - g * g) * (1. + mu * mu) / ((2. + g * g) * pow(1. + g * g - 2. * g * mu, 1.5));
  return uLight * (sr * rayleigh * pr + sm * .0032 * uHaze * (pm * .75 + .02));
}
float billows(vec3 p, int n) { float a = .58, s = 0., t = 0.; for (int i = 0; i < 4; i++) { if (i >= n) break; s += a * worley(p); t += a; p = p * 2.17 + vec3(7.3, 3.1, 11.9); a *= .5; } return s / t; }
// Every column of air has its own amount of cloud, which also sets how tall the
// cloud grows, so that the bases are level and only the big clouds tower.
float cloud(vec3 p, bool fine) {
  float h = (p.y - uBase) / (uTop - uBase); if (h < 0. || h > 1.) return 0.;
  vec2 w = p.xz * uScale + uPlace;
  float column = fbm(vec3(w * 1.5, .5), 4) * .8 + (fbm(vec3(w * .32, 8.5), 3) - .44) * .9;
  column = clamp((column - .72 + .66 * uCover) * 4.6, 0., 1.);
  if (column <= 0.) return 0.;
  float tall = mix(.3, 1., column * column) * (.55 + .75 * fbm(vec3(w * 2.4, 20.), 2));
  float d = sqrt(column) * smoothstep(0., .07, h) * (1. - smoothstep(tall * .35, tall, h));
  if (d <= 0.) return 0.;
  vec3 q = p * uScale * 3.1 + vec3(0., -h * .4, 0.);
  float gaps = (1. - billows(q, fine ? 3 : 2)) * .95;
  d = clamp((d - gaps) / (1. - gaps), 0., 1.);
  if (fine && d > 0. && d < .7) {
    // Wisps under the base, small puffs on top.
    vec3 r = q * 4.1 + 1.2 * fbm(q * 2.5, 3);
    float small = mix(fbm(r * 1.7, 5) * 1.5 - .2, billows(r, 4), smoothstep(.05, .3, h));
    d = clamp(d - (1. - small) * uDetail * (1. - d / .7), 0., 1.);
  }
  return smoothstep(0., .5, d);
}
// Ice clouds far above the rest, combed out by the wind.
float cirrus(vec3 d) {
  if (d.y < .02) return 0.;
  vec2 p = d.xz * 9. / (d.y + .06) * .1;
  p += .9 * vec2(fbm(vec3(p * .8, 1.), 4), fbm(vec3(p * .8, 5.), 4));
  float comb = fbm(vec3(p.x * .9 + p.y * .5, p.y * 6. - p.x * 3.1, 3.), 7);
  return smoothstep(.62, 1.05, comb * .62 + fbm(vec3(p * .55, 9.), 4) * .75) * smoothstep(.02, .22, d.y);
}
float phase(float mu, float g) { return (1. - g * g) / (4. * PI * pow(1. + g * g - 2. * g * mu, 1.5)); }
vec4 clouds(vec3 d, vec3 sunCol, vec3 ambient, float jitter) {
  if (d.y < .012) return vec4(0., 0., 0., 1.);
  float a = uBase / d.y, b = min(uTop / d.y, a + 30.), st = (b - a) / float(STEPS);
  if (a > 150.) return vec4(0., 0., 0., 1.);
  float T = 1.; vec3 L = vec3(0.); float mu = dot(d, uSun);
  float ph = mix(phase(mu, .72), phase(mu, -.18), .42);
  for (int i = 0; i < STEPS; i++) {
    vec3 p = d * (a + st * (float(i) + jitter));
    float dn = cloud(p, true); if (dn < .003) continue;
    float od = 0., reach = 0., spot = fract(jitter + float(i) * .618);
    for (int j = 0; j < 7; j++) { float len = .035 * pow(1.65, float(j)); od += cloud(p + uSun * (reach + len * spot), j < 3) * len; reach += len; }
    od *= uDensity * 20.;
    float h = (p.y - uBase) / (uTop - uBase);
    float beam = exp(-od) * ph + exp(-od * .3) * .058 + exp(-od * .07) * .034;
    float powder = 1. - .5 * exp(-dn * uDensity * 7.);
    vec3 src = sunCol * beam * powder * 1.5 + ambient * (.5 + .6 * h);
    float ex = dn * uDensity * 20. * st; float t = exp(-ex);
    L += T * (1. - t) * src; T *= t; if (T < .004) break;
  }
  return vec4(L, T);
}
vec3 galaxy(vec3 d) {
  // The band of the galaxy, broken by dust lanes.
  float off = dot(d, normalize(vec3(.55, .35, -.76)));
  float band = exp(-off * off * 16.) * (.35 + .65 * fbm(d * 5., 5));
  return vec3(.032, .035, .047) * band * smoothstep(.22, .6, fbm(d * 8. + 9., 6) + .12);
}
vec4 look(vec2 at, float jitter) {
  vec2 uv = at / uSize; float lat = (uv.y - .5) * PI, lon = (uv.x - .5) * 2. * PI;
  vec3 d = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
  vec3 up = vec3(d.x, max(d.y, .0025), d.z); up = normalize(up);
  vec3 ground = vec3(0., R + .35, 0.);
  vec3 sunCol = uLight * extinction(depthTo(ground + vec3(0., uBase, 0.), uSun));
  vec3 zenith = air(vec3(0., 1., 0.), 1e5), side = air(normalize(vec3(-.6, .35, .7)), 1e5);
  vec3 ambient = zenith * .55 + side * .5 + sunCol * .008;
  if (uCeiling > 0.) ambient = sunCol * vec3(.025, .027, .03);
  vec3 col = air(up, 1e5);
  // The later bounces are nearly white. They bring the overhead blue to the
  // colour of a measured clear zenith, about 0.33 : 0.55 : 1 in linear light.
  col += uBounce * dot(col, vec3(.21, .72, .07)) * vec3(1., 1.05, 1.15);
  if (uStars > 0.) col += (galaxy(d) + vec3(.012, .016, .028)) * extinction(depthTo(ground, up));
  float mu = dot(d, uSun);
  vec3 disc = vec3(0.);
  if (uStars > 0.) {
    // Moon with a few soft maria, wider than life so that it reads on screen.
    float ang = acos(clamp(mu, -1., 1.)), r = .0125;
    if (ang < r * 1.3) disc = vec3(7., 7.4, 7.9) * (1. - smoothstep(r * .9, r * 1.08, ang)) * (.55 + .6 * fbm(d * 150., 4));
  } else if (uCeiling == 0.) disc = uLight * 40. * smoothstep(cos(.0075), cos(.0045), mu) * extinction(depthTo(ground, uSun));
  vec4 c = clouds(up, sunCol * (1. - .93 * uCeiling), ambient, jitter);
  // Aerial perspective buries the far cloud deck in the horizon haze.
  float far = uBase / max(up.y, .004); float haze = 1. - exp(-far * uFade);
  vec3 clear = col + disc * smoothstep(.3, 1., c.a);
  // A closed layer of rain cloud, thinner in places. Ragged scraps drift below it.
  vec2 roof = d.xz / (max(d.y, 0.) + .12) * 1.3;
  roof += .5 * vec2(fbm(vec3(roof, 2.), 4), fbm(vec3(roof, 6.), 4));
  float thin = smoothstep(.18, .74, fbm(vec3(roof, 4.), 7));
  clear = mix(clear, sunCol * vec3(.035, .0375, .041) * (.7 + .8 * thin), uCeiling);
  float ice = cirrus(d) * uCirrus;
  clear = mix(clear, sunCol * (.05 + .12 * phase(mu, .6)) + ambient * .5, ice);
  vec3 lit = c.rgb + clear * c.a;
  col = mix(lit, uCeiling > 0. ? sunCol * vec3(.042, .0445, .047) : col, haze);
  // Light scattered many times refills the blue that a single scattering
  // loses on the long way to the horizon. Without it the horizon is yellow.
  vec3 refilled = dot(col, vec3(.32, .56, .12)) * vec3(.9, 1., 1.16);
  col = mix(col, refilled, uPale * exp(-max(d.y, 0.) * 11.) * (1. - .6 * pow(max(mu, 0.), 6.)));
  // Ground fog: thick at the horizon, thinning overhead, bright around the sun.
  float fog = uVeil * exp(-max(d.y, 0.) * 3.6);
  col = mix(col, vec3(.36, .385, .40) + vec3(.62, .50, .34) * pow(max(mu, 0.), 9.), clamp(fog, 0., 1.));
  // Alpha keeps how much of the clear sky shows, for the stars added later.
  return vec4(max(col, 0.), c.a * (1. - haze) * step(.0125, d.y));
}
void main() {
  gl_FragColor = vec4(0.);
  for (int i = 0; i < 2; i++)
    gl_FragColor += .5 * look(gl_FragCoord.xy + float(i) * .5 - .25, fract(hash(vec3(gl_FragCoord.xy, 3.)) + float(i) * .5));
}`;

const root = new URL('../../', import.meta.url);
const server = createServer(async (req, res) => {
  if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<script type="importmap">{"imports":{"three":"/assets/vendor/three/three.module.min.js"}}</script>');
  try { res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(await readFile(new URL('.' + req.url, root))); } catch { res.writeHead(404).end(); }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage();
  page.on('console', (m) => m.type() === 'error' && console.error(m.text().slice(0, 1500)));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const size = 4096;
  const rgbe = await page.evaluate(async ({ sky, fragment, size }) => {
    const THREE = await import('three');
    const renderer = new THREE.WebGLRenderer({ canvas: new OffscreenCanvas(8, 8) });
    const w = size, h = size / 2, band = 32, e = (sky.elevation * Math.PI) / 180;
    const target = new THREE.WebGLRenderTarget(w, h, { type: THREE.FloatType, depthBuffer: false });
    const material = new THREE.ShaderMaterial({ fragmentShader: fragment, vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}', depthTest: false, uniforms: {
      uSun: { value: new THREE.Vector3(Math.cos(e), Math.sin(e), 0) }, uLight: { value: new THREE.Vector3(...sky.light) }, uSize: { value: new THREE.Vector2(w, h) }, uPlace: { value: new THREE.Vector2(...sky.place) },
      uCover: { value: sky.cover }, uDensity: { value: sky.density }, uBase: { value: sky.base }, uTop: { value: sky.top }, uScale: { value: sky.scale },
      uHaze: { value: sky.haze }, uStars: { value: sky.stars || 0 }, uDetail: { value: sky.detail }, uFade: { value: sky.fade }, uVeil: { value: sky.veil || 0 }, uPale: { value: sky.pale || 0 }, uBounce: { value: sky.bounce || 0 }, uCirrus: { value: sky.cirrus || 0 }, uCeiling: { value: sky.ceiling || 0 } } });
    const scene = new THREE.Scene().add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material)), camera = new THREE.Camera();
    scene.children[0].frustumCulled = false;
    target.scissorTest = true;
    renderer.autoClear = false;
    const pixels = new Float32Array(w * h * 4);
    renderer.setRenderTarget(target);
    for (let y = 0; y < h; y += band) { target.scissor.set(0, y, w, band); renderer.setRenderTarget(target); renderer.render(scene, camera); renderer.readRenderTargetPixels(target, 0, y, w, band, pixels.subarray(y * w * 4, (y + band) * w * 4)); }
    if (sky.stars) {
      let seed = 77;
      const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
      for (let n = 0; n < 3600; n++) {
        const y = random(), lon = random() * w, row = (Math.asin(y) / Math.PI + 0.5) * h, warm = random();
        const mag = 0.02 + 1.5 * random() ** 40 + 0.13 * random() ** 6, stretch = 1 / Math.sqrt(1 - y * y + 1e-4);
        for (let j = -2; j <= 2; j++) for (let i = -Math.ceil(2 * stretch); i <= 2 * stretch; i++) {
          const px = (Math.floor(lon) + i + w) % w, py = Math.min(h - 1, Math.floor(row) + j);
          const dx = (Math.floor(lon) + i + 0.5 - lon) / stretch, dy = Math.floor(row) + j + 0.5 - row;
          const at = (py * w + px) * 4, k = mag * Math.exp(-(dx * dx + dy * dy) * 3.4) * pixels[at + 3];
          pixels[at] += k * (1.05 - 0.35 * warm); pixels[at + 1] += k * 0.9; pixels[at + 2] += k * (0.7 + 0.5 * warm);
        }
      }
    }
    const bytes = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = ((h - 1 - y) * w + x) * 4, o = (y * w + x) * 4, v = Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) * sky.gain;
      if (v < 1e-32) continue;
      const ex = Math.floor(Math.log2(v)) + 1, s = (sky.gain * 256) / 2 ** ex;
      for (let c = 0; c < 3; c++) bytes[o + c] = Math.min(255, pixels[i + c] * s);
      bytes[o + 3] = ex + 128;
    }
    let text = ''; for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(text);
  }, { sky, fragment, size });
  const raw = Buffer.from(rgbe, 'base64'), h = size / 2, parts = [Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${h} +X ${size}\n`)];
  // Channel-planar scanlines made of literal runs, the coding bake-sky reads.
  for (let y = 0; y < h; y++) {
    parts.push(Buffer.from([2, 2, size >> 8, size & 255]));
    for (let c = 0; c < 4; c++) for (let x = 0; x < size; x += 128) {
      const n = Math.min(128, size - x), run = Buffer.alloc(n + 1); run[0] = n;
      for (let k = 0; k < n; k++) run[k + 1] = raw[(y * size + x + k) * 4 + c];
      parts.push(run);
    }
  }
  await writeFile(out, Buffer.concat(parts));
} finally { await browser.close(); server.close(); }
