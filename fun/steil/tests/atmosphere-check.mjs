// node tests/atmosphere-check.mjs     (from fun/steil; the browser part needs the dev server on :8790)
//
// Node: the scattering model, the sky bake and the cloud plate, against what
// a clear July afternoon at 2000 m looks like. Browser: tests/pages/atmosphere.html
// on all three tiers: compiles clean, the sampler budget, and the rendered
// light (shadow depth and colour, the rider's map, the far mask, the drifting
// cloud shadows) measured off the canvas.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createSkyModel, bakeSky, bakeCloud } from '../js/atmosphere.js';
import { SKY } from '../js/config/sky.js';

const PAGE = 'http://127.0.0.1:8790/fun/steil/tests/pages/atmosphere.html';
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} is not within ${tol} of ${b}`);
let checks = 0;

/* --- the fixed sun --------------------------------------------------------- */

const [sx, sy, sz] = SKY.sunDir;
near(Math.hypot(sx, sy, sz), 1, 1e-3, 'sunDir is a unit vector');
// Azimuth clockwise from north (-z) through east (+x).
near((Math.atan2(sx, -sz) * 180 / Math.PI + 360) % 360, 231, 0.5, 'sun azimuth');
near(Math.asin(sy) * 180 / Math.PI, 38, 0.5, 'sun elevation');
checks += 3;

/* --- the model ------------------------------------------------------------- */

const model = createSkyModel(SKY);
const compass = (az, el) => {
  const a = az * Math.PI / 180, e = el * Math.PI / 180;
  return [Math.cos(e) * Math.sin(a), Math.sin(e), -Math.cos(e) * Math.cos(a)];
};
const sky = (az, el) => model.radiance(...compass(az, el), [0, 0, 0]);

// A white card lying in the sun is neutral and exactly SKY.sunlitWhite.
for (let c = 0; c < 3; c++) {
  near((model.sunIrradiance[c] * sy + model.skyIrradiance[c]) / Math.PI, SKY.sunlitWhite, 1e-6, `white card, channel ${c}`);
}
// Shadowed level ground 2.5-3 stops under sunlit, and blue: the sky is its only light.
const sunlit = lum(model.sunIrradiance) * sy + lum(model.skyIrradiance);
const stops = Math.log2(sunlit / lum(model.skyIrradiance));
assert.ok(stops >= 2.5 && stops <= 3, `sunlit/shadow on level ground is ${stops.toFixed(2)} stops`);
assert.ok(model.skyIrradiance[2] > 2 * model.skyIrradiance[0], 'skylight is blue');
assert.ok(model.sunIrradiance[0] > model.sunIrradiance[2], 'sunlight is warm');
checks += 6;

const zenith = sky(0, 90);
assert.ok(zenith[2] / zenith[0] > 2.5, `zenith is deep blue (B/R ${(zenith[2] / zenith[0]).toFixed(2)})`);
assert.ok(lum(sky(180, 1)) > 3 * lum(zenith), 'the horizon is much brighter than the zenith');
assert.ok(sky(180, 1)[2] / sky(180, 1)[0] < sky(180, 30)[2] / sky(180, 30)[0], 'paler toward the horizon');
// Distance goes blue, not teal: the mountain's green does not leak into the air's light.
const north = sky(0, 1);
assert.ok(north[2] > north[1] && north[1] > north[0], `the horizon away from the sun is blue (${north.map((v) => v.toFixed(3))})`);
assert.ok(model.ambient[2] > model.ambient[1], 'the second bounce is not green');
checks += 2;
const sunward = sky(231, 2), away = sky(51, 2);
assert.ok(lum(sunward) > 2.5 * lum(away), 'the haze glows toward the sun');
assert.ok(sunward[0] / sunward[2] > away[0] / away[2], 'and is warmer there');
checks += 5;

// What the shader's steilFog does to a radiance (the same formula, in doubles).
function fog(color, ray, cameraHeight) {
  const dist = Math.hypot(...ray);
  const column = (x) => (Math.abs(x) < 1e-3 ? 1 : (1 - Math.exp(-x)) / x);
  const mu = (ray[0] * sx + ray[1] * sy + ray[2] * sz) / dist;
  const g = SKY.hazeG, lobe = 1 + g * g - 2 * g * mu;
  const pR = 3 / (16 * Math.PI) * (1 + mu * mu);
  const pM = SKY.hazeAlbedo * (1 - g * g) / (4 * Math.PI) / (lobe * Math.sqrt(lobe));
  const through = [], out = [];
  for (let c = 0; c < 3; c++) {
    const tR = model.betaR[c] * dist * Math.exp(-cameraHeight / SKY.rayleighHeight) * column(ray[1] / SKY.rayleighHeight);
    const tM = model.betaM[c] * dist * Math.exp(-cameraHeight / SKY.hazeHeight) * column(ray[1] / SKY.hazeHeight);
    const glow = (tR * (model.sunIrradiance[c] * pR + model.ambient[c])
      + tM * (model.sunIrradiance[c] * pM + SKY.hazeAlbedo * model.ambient[c])) / (tR + tM);
    through[c] = Math.exp(-tR - tM);
    out[c] = color[c] * through[c] + glow * (1 - through[c]);
  }
  return { out, through };
}
// Land far away fades into exactly the sky drawn behind it, in every direction.
for (const az of [0, 51, 140, 231, 300]) {
  const d = compass(az, 0.6);
  const horizon = sky(az, 0.6);
  const far = fog([0, 0, 0], d.map((v) => v * 60000), 0).out;
  for (let c = 0; c < 3; c++) near(far[c] / horizon[c], 1, 0.08, `fog meets the sky at azimuth ${az}, channel ${c}`);
  checks += 1;
}
// How far you see: crisp at 500 m, and the range 10 km south (a ray rising
// 600 m to its flanks, 2000 m to its peaks) well into the haze, blue first.
const T = (dist, rise) => lum(fog([0, 0, 0], [0, rise, dist], 0).through);
assert.ok(T(500, -80) > 0.92, `500 m keeps ${T(500, -80).toFixed(2)} of its contrast`);
assert.ok(T(2000, -300) > 0.7 && T(2000, -300) < 0.9, `2 km keeps ${T(2000, -300).toFixed(2)}`);
assert.ok(T(10000, 600) > 0.35 && T(10000, 600) < 0.55, `the flanks at 10 km keep ${T(10000, 600).toFixed(2)}`);
assert.ok(T(10000, 2000) > T(10000, 600) && T(10000, 2000) < 0.7, `the peaks at 10 km keep ${T(10000, 2000).toFixed(2)}`);
const blue = fog([0, 0, 0], [0, 600, 10000], 0).through;
assert.ok(blue[2] < 0.7 * blue[0], 'blue is lost first');
checks += 5;

/* --- the bakes ------------------------------------------------------------- */

const W = 512, H = 256;
const plate = bakeSky(model, W, H);
assert.equal(plate.length, W * H * 4);
assert.ok(plate.every((v) => Number.isFinite(v) && v >= 0), 'sky bake is finite and non-negative');
// Under 65504, or the half float overflows to infinity.
assert.ok(plate.every((v) => v < 100), 'sky bake fits a half float with room to spare');
// The seam at due west is continuous: the last column meets the first.
let seam = 0, step = 0;
for (let j = 0; j < H; j++) {
  const a = (j * W) * 4 + 2, b = (j * W + W - 1) * 4 + 2, c = (j * W + 1) * 4 + 2;
  seam = Math.max(seam, Math.abs(plate[a] - plate[b]));
  step = Math.max(step, Math.abs(plate[a] - plate[c]));
}
assert.ok(seam <= 1.5 * step + 1e-6, `sky seam ${seam} against a neighbouring step of ${step}`);
checks += 4;

const SIZE = 256;
const clouds = bakeCloud(SIZE, SKY.cloud.cover);
let covered = 0;
for (let i = 0; i < clouds.length; i += 4) covered += clouds[i] > 127;
near(covered / (SIZE * SIZE), SKY.cloud.cover, 0.01, 'cloud cover');
// Tiles: the step across the wrap is no bigger than any other step.
let wrapStep = 0, innerStep = 0;
for (let j = 0; j < SIZE; j++) {
  for (let ch = 0; ch < 3; ch++) {
    wrapStep = Math.max(wrapStep, Math.abs(clouds[(j * SIZE) * 4 + ch] - clouds[(j * SIZE + SIZE - 1) * 4 + ch]));
    for (let i = 1; i < SIZE; i++) {
      innerStep = Math.max(innerStep, Math.abs(clouds[(j * SIZE + i) * 4 + ch] - clouds[(j * SIZE + i - 1) * 4 + ch]));
    }
  }
}
assert.ok(wrapStep <= innerStep, `cloud plate wraps (step ${wrapStep} against ${innerStep})`);
checks += 2;

/* --- the browser part ------------------------------------------------------ */

if (!await fetch(PAGE).then((response) => response.ok, () => false)) {
  console.log(`atmosphere-check: ok, ${checks} model checks (no dev server on :8790, browser part skipped)`);
  process.exit(0);
}

// Where the sunward ray from a ground point crosses the cloud deck, and how
// covered the plate is there at a given time: the GPU must agree.
function coverAt(x, y, z, time) {
  const { height, tile, wind } = SKY.cloud;
  const wrap = (v) => v - Math.floor(v);
  const u = (x + sx * (height - y) / sy) / tile + wrap(-wind[0] * time / tile);
  const v = (z + sz * (height - y) / sy) / tile + wrap(-wind[1] * time / tile);
  const fx = u * SIZE - 0.5, fy = v * SIZE - 0.5;
  const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
  const at = (i, j) => clouds[((((j % SIZE) + SIZE) % SIZE) * SIZE + (((i % SIZE) + SIZE) % SIZE)) * 4] / 255;
  return (at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty;
}

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const OWN = ['uSunShadow', 'uRiderShadow', 'uFarShadow', 'uCloud'];
try {
  for (const tier of ['low', 'medium', 'high']) {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
    await page.route(/googletagmanager|google-analytics/, (route) => route.abort());
    const problems = [];
    page.on('console', (message) => {
      // SwiftShader's note on every readPixels is not a problem with the page.
      if (['error', 'warning'].includes(message.type()) && !/GPU stall due to ReadPixels/.test(message.text())) {
        problems.push(message.text());
      }
    });
    page.on('pageerror', (error) => problems.push(error.message));
    await page.goto(`${PAGE}?quality=${tier}`);
    await page.waitForFunction(() => window.__atmo, null, { timeout: 120000 });

    const result = await page.evaluate(() => {
      const A = window.__atmo, { THREE } = A;
      const out = {};
      // apply() chains an earlier onBeforeCompile and is idempotent.
      const chained = new THREE.MeshLambertMaterial();
      chained.onBeforeCompile = () => { out.chained = true; };
      A.atmosphere.apply(chained);
      const hook = chained.onBeforeCompile;
      A.atmosphere.apply(chained);
      out.idempotent = chained.onBeforeCompile === hook;
      // Three shares a program between materials with equal keys, so the
      // earlier hook must be in the key; a clone (which copies userData but
      // not the hook) is patched afresh; a patch without a key is refused.
      const plain = A.atmosphere.apply(new THREE.MeshLambertMaterial());
      const clone = A.atmosphere.apply(plain.clone());
      try { A.atmosphere.apply(new THREE.MeshLambertMaterial(), { patch() {} }); } catch { out.keyless = 'refused'; }
      for (const [material, x] of [[chained, 0], [plain, 0.3], [clone, -0.3]]) {
        const extra = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), material);
        extra.position.set(x, A.groundY(3) + 0.1, 3);
        A.scene.add(extra);
      }
      A.draw(0);
      const program = (material) => A.renderer.properties.get(material).currentProgram;
      out.ownProgram = program(chained) !== program(plain);
      out.clonePatched = program(clone) === program(plain);
      /* The rider's pass and the main one must see the same lights, or three
         looks every lit program up again twice a frame. */
      let lookups = 0;
      const key = plain.customProgramCacheKey;
      plain.customProgramCacheKey = () => { lookups += 1; return key(); };
      for (let i = 1; i <= 3; i++) A.draw(i / 60, 1 / 60);
      out.lookups = lookups;
      plain.customProgramCacheKey = key;
      /* The sun's map on low redraws at 30 Hz from 60 Hz frames whose
         timestamps are coarsened to 0.1 ms, as Chrome's are. */
      const { shadowMap } = A.renderer;
      let redraws = 0, last = 0;
      for (let n = 1; n <= 60; n++) {
        const now = Math.round(n * 1000 / 60 * 10) / 10;
        A.atmosphere.update({ snap: A.snap, dt: (now - last) / 1000, time: now / 1000, mode: 'playing' });
        last = now;
        A.atmosphere.renderShadows();
        redraws += shadowMap.needsUpdate;
        shadowMap.needsUpdate = false;
      }
      out.redraws = redraws;

      A.tone('linear', 1);
      const probe = (x, z) => { const [u, v] = A.project(x, A.groundY(z) + 0.01, z); return A.probe(u, v, 3, 3); };
      A.draw(0);
      out.zenith = (A.view([0, A.groundY(0) + 2, 0], [0.01, A.groundY(0) + 100, 0.5], 40), A.probe(0.5, 0.5));
      // Meadow in the open and in the shadow of the 6 x 3 x 4 m box at (10, 30).
      A.view([8, A.groundY(20) + 8, 20], [10, A.groundY(29), 29]);
      out.meadowSun = probe(4.5, 34);
      out.meadowShade = probe(12.5, 26.8);
      // The grey card in the open and in the shadow of the stand-in rider,
      // which only the rider's map knows about.
      A.view([0, A.groundY(1) + 3, 1], [0, A.groundY(6), 6]);
      out.cardSun = probe(-1.5, 6);
      out.riderShade = probe(0.75, 4.35);
      // The far mask: all terrain shadow, then all open again.
      A.atmosphere.setFarShadow(new Uint8Array(8 * 8 * 2).fill(0).map((v, i) => (i % 2 ? 255 : 0)), [-500, -500, 1000, 1000]);
      out.cardMasked = probe(-1.5, 6);
      A.atmosphere.setFarShadow(new Uint8Array(8 * 8 * 2).fill(255), [-500, -500, 1000, 1000]);
      out.cardUnmasked = probe(-1.5, 6);
      out.groundY6 = A.groundY(6);

      const gl = A.renderer.getContext();
      const kinds = [gl.SAMPLER_2D, gl.SAMPLER_2D_SHADOW, gl.SAMPLER_CUBE, gl.SAMPLER_2D_ARRAY, gl.SAMPLER_3D];
      out.programs = A.renderer.info.programs.map(({ program }) => {
        const names = [];
        for (let i = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) {
          const { type, name } = gl.getActiveUniform(program, i);
          if (kinds.includes(type)) names.push(name);
        }
        return names;
      });
      out.errors = A.errors;
      out.glError = gl.getError();
      return out;
    });

    assert.deepEqual(result.errors, [], `${tier}: shader errors`);
    assert.equal(result.glError, 0, `${tier}: GL error`);
    assert.ok(result.chained, `${tier}: an earlier onBeforeCompile still runs`);
    assert.ok(result.idempotent, `${tier}: apply twice is apply once`);
    assert.ok(result.ownProgram, `${tier}: an earlier onBeforeCompile gets its own program`);
    assert.ok(result.clonePatched, `${tier}: a clone of an applied material is applied`);
    assert.equal(result.keyless, 'refused', `${tier}: a patch without a key`);
    assert.equal(result.lookups, 0, `${tier}: program lookups over three frames`);
    near(result.redraws, { low: 30, medium: 30, high: 60 }[tier], 0, `${tier}: sun map redraws in 60 frames at 60 Hz`);
    checks += 5;
    for (const names of result.programs) {
      const own = names.filter((name) => OWN.includes(name));
      // Lit programs carry all four, fog-only and depth programs none.
      assert.ok(own.length <= 4, `${tier}: ${names.join(', ')}`);
      assert.ok(names.length <= 6, `${tier}: ${names.length} samplers in one test program`);
    }
    checks += 4;

    const z = result.zenith;
    assert.ok(z[2] > 1.8 * z[0] && z[2] > z[1], `${tier}: the drawn zenith is blue (${z.map((v) => v.toFixed(3))})`);
    const meadow = Math.log2(lum(result.meadowSun) / lum(result.meadowShade));
    assert.ok(meadow > 2.3 && meadow < 3.2, `${tier}: shadowed meadow ${meadow.toFixed(2)} stops under sunlit`);
    const shadeBR = result.meadowShade[2] / result.meadowShade[0], sunBR = result.meadowSun[2] / result.meadowSun[0];
    assert.ok(shadeBR > 1.5 * sunBR, `${tier}: shadow is bluer than sun (${shadeBR.toFixed(2)} vs ${sunBR.toFixed(2)})`);
    assert.ok(lum(result.riderShade) < 0.35 * lum(result.cardSun), `${tier}: the rider's map shades the card`);
    assert.ok(lum(result.cardMasked) < 0.35 * lum(result.cardSun), `${tier}: the far mask's R shades the card`);
    near(lum(result.cardUnmasked) / lum(result.cardSun), 1, 0.05, `${tier}: and an open mask does not`);
    checks += 6;

    // Cloud shadows: a time when the card lies under a cloud's core and one
    // when it is clear, found from the plate, then rendered.
    const y = result.groundY6 + 0.01;
    let underTime = -1, clearTime = -1;
    for (let t = 0; t < 4000 && (underTime < 0 || clearTime < 0); t += 1) {
      const cover = coverAt(-1.5, y, 6, t);
      if (underTime < 0 && cover > 0.9) underTime = t;
      if (clearTime < 0 && cover < 0.1) clearTime = t;
    }
    assert.ok(underTime >= 0 && clearTime >= 0, 'a cloud passes over the card within 4000 s');
    const [under, clear] = await page.evaluate(([a, b]) => {
      const A = window.__atmo;
      const read = (t) => {
        A.draw(t);
        const [u, v] = A.project(-1.5, A.groundY(6) + 0.01, 6);
        return A.probe(u, v, 3, 3);
      };
      return [read(a), read(b)];
    }, [underTime, clearTime]);
    const dimmed = lum(under) / lum(clear);
    assert.ok(dimmed < 0.6 && dimmed > 0.2, `${tier}: a cloud's shadow leaves ${dimmed.toFixed(2)} of the light`);
    checks += 2;

    assert.deepEqual(problems, [], `${tier}: console`);
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(`atmosphere-check: ok, ${checks} checks (model, bakes, and the page on low, medium and high)`);
