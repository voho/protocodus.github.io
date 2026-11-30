// node tests/post-check.mjs [--shots DIR]     (from fun/steil, dev server on :8790)
//
// js/post.js on tests/pages/post.html, a scene whose right answers are
// known, in headless Chromium on software GL, once per tier. Without the dev
// server only the config is checked. --shots saves each tier's composite
// and debug views as PNGs.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { RENDER } from '../js/config/render.js';

const PAGE = 'http://127.0.0.1:8790/fun/steil/tests/pages/post.html';
const W = 640, H = 360;
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : null;
let checks = 0;
const ok = (value, message) => {
  assert.ok(value, message);
  checks++;
};
const near = (actual, wanted, tolerance, what) => ok(Math.abs(actual - wanted) <= tolerance,
  `${what}: ${actual}, expected ${wanted} +-${tolerance}`);

/* ---- config ---- */

const POST = RENDER.post;
ok(POST.exposure > 0, 'exposure');
ok(POST.ao.radius > 0 && POST.ao.power > 0 && POST.ao.range > 10, 'ao');
ok(POST.ao.direct[0] < POST.ao.direct[1] && POST.ao.sunlit >= 0 && POST.ao.sunlit <= 1, 'ao light split');
ok(POST.motionBlur.from < POST.motionBlur.full && POST.motionBlur.shutter <= 1, 'motion blur ramp');
// Eight taps: beyond ~3% of the height they are visibly separate copies.
ok(POST.motionBlur.max > 0 && POST.motionBlur.max <= 0.03, 'motion blur clamp');
ok(POST.bloom.amount > 0 && POST.bloom.amount <= 0.08 && POST.bloom.spread > 0 && POST.bloom.spread < 1, 'bloom');
ok(POST.motionBlur.sharp > 0.5 && POST.motionBlur.ease > 1, 'the rider\'s sharp disc');
// Past 2.6 the shoulder bump turns the curve back down before white.
ok(POST.grade.toe >= 0 && POST.grade.shoulder >= 0 && POST.grade.shoulder <= 2.6, 'tone curve lifts');
ok(POST.grade.saturation >= 1 && POST.grade.sky.saturation >= 1 && Math.abs(POST.grade.sky.turn) <= 20, 'saturation');
ok(RENDER.minScale > 0.3 && RENDER.minScale < 1, 'governor floor');

if (!await fetch(PAGE).then((response) => response.ok, () => false)) {
  console.log(`post-check: ok, ${checks} config checks (no dev server on :8790, browser part skipped)`);
  process.exit(0);
}

/* ---- browser ---- */

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

async function open(search, options = {}) {
  const context = await browser.newContext({ viewport: { width: W, height: H }, ...options });
  const page = await context.newPage();
  await page.route(/googletagmanager|google-analytics/, (route) => route.abort());
  const problems = [];
  page.on('console', (message) => {
    // Chromium's own note that a canvas was read back; everything else from
    // three (a failed compile is a console.error) or WebGL counts.
    if (/GPU stall due to ReadPixels/.test(message.text())) return;
    if (message.type() === 'error' || message.type() === 'warning') problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(String(error)));
  await page.goto(`${PAGE}?${search}`);
  await page.waitForFunction(() => window.__post, null, { timeout: 120_000 });
  return { page, problems, close: () => context.close() };
}

/* Everything measured in one tier's page. Runs in the browser. */
function measure() {
  const p = window.__post;
  const { post, camera } = p;
  const { CARD, CHART, GLINT, RIDER, WALL, ZENITH } = p.marks;
  const out = { glErrors: [], pngs: {} };
  const shot = (name, draw) => {
    const { glError } = p.shot(draw);
    if (glError) out.glErrors.push(`${name}: ${glError}`);
    if (name) out.pngs[name] = p.png();
  };
  const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const at = (x, y, z, r = 1) => {
    const [u, v] = p.project(x, y, z);
    return p.sample(u, v, r);
  };
  const colours = () => ({
    card: at(CARD.x, CARD.y, CARD.z, 5),
    chart: CHART.map((_, i) => at(-1.75 + i * 0.5, 2.7, -10, 1)),
    zenith: at(ZENITH.x, ZENITH.y, ZENITH.z, 1),
  });
  const home = () => {
    camera.position.set(0, 1.5, 0);
    camera.rotation.y = 0;
  };

  out.samples = post.stats.samples;
  out.size = [post.stats.width, post.stats.height];
  shot('composite');
  out.colours = colours();
  out.halo = { ring: at(GLINT.x + 0.45, GLINT.y, GLINT.z), sky: at(-6, GLINT.y, GLINT.z), glint: at(GLINT.x, GLINT.y, GLINT.z) };
  out.lit = { atWall: luma(at(WALL.x - 0.9, 0, WALL.z + 0.3)), riderFoot: luma(at(RIDER.x, 0, RIDER.z + 0.28)), open: luma(at(2.5, 0, -3)) };
  out.frameCalls = post.stats.calls;
  shot(null, p.reference);
  out.reference = colours();

  /* The dark poles against the sky, row by row: is the pole there at all,
     and does the row hold a partly covered pixel, one well between the sky
     and the pole's full value (the darkest the 2 px pole gets)? */
  shot(null);
  const poleRows = [0, 4].map((i) => {
    const lean = 0.06 + i * 0.03;
    const rows = [];
    for (let h = 2.2; h <= 3.8; h += 0.02) {
      const [u, v] = p.project(2 + i * 0.5 - Math.sin(lean) * (h - 2), 2 + Math.cos(lean) * (h - 2), -8 - i);
      rows.push({ sky: luma(p.sample(u - 6, v)), row: [-2, -1, 0, 1, 2].map((k) => luma(p.sample(u + k, v))) });
    }
    return rows;
  });
  const core = Math.min(...poleRows[1].map(({ row }) => Math.min(...row)));
  out.poles = poleRows.map((rows) => ({
    seen: rows.filter(({ sky, row }) => sky - Math.min(...row) > 12).length,
    partial: rows.filter(({ sky, row }) => row.some((l) => l < sky - 0.15 * (sky - core) && l > core + 0.15 * (sky - core))).length,
    rows: rows.length,
  }));

  post.debug = 'depth';
  shot('depth');
  out.depth = {
    card: at(CARD.x, CARD.y, CARD.z, 3)[0], rider: at(RIDER.x, RIDER.y, RIDER.z + 0.25, 2)[0],
    glint: at(GLINT.x, GLINT.y, GLINT.z)[0], sky: p.sample(320, 20, 2)[0],
  };
  post.debug = 'ao';
  shot('ao');
  out.ao = {
    open: [at(2.5, 0, -3)[0], at(-1, 0, -8)[0], at(3, 0, -25)[0], at(5, 0, -60)[0]],
    wallFoot: at(WALL.x - 0.9, 0.05, WALL.z + 0.18)[0], riderFoot: at(RIDER.x, 0, RIDER.z + 0.28)[0],
    sky: p.sample(320, 20, 2)[0], edge: [p.sample(1, 300)[0], p.sample(320, 358)[0]],
  };
  post.debug = 'bloom';
  shot('bloom');
  out.bloom = { glint: luma(at(GLINT.x, GLINT.y, GLINT.z)), ring: luma(at(GLINT.x + 0.45, GLINT.y, GLINT.z)), sky: luma(at(-6, GLINT.y, GLINT.z)) };
  post.debug = null;

  /* Motion: a frame after a step of 20 m/s at 60 fps into a slight bend,
     against the same pose drawn again (its own previous frame, so sharp).
     Sharpness is the summed gradient across the rows (down the columns
     with `down`): blur lowers it, grain does not. `far` is poles and
     chequer from 8 m out, `box` the rider stand-in, `ground` the chequer
     under the lens, whose receding edges run along its own streaks. */
  const sharpness = (x0, y0, w, h, down = false) => {
    let sum = 0;
    for (let j = 0; j < (down ? w : h); j++) {
      const pixel = (i) => luma(down ? p.sample(x0 + j, y0 + i) : p.sample(x0 + i, y0 + j));
      let last = pixel(0);
      for (let i = 1; i < (down ? h : w); i++) {
        const l = pixel(i);
        sum += Math.abs(l - last);
        last = l;
      }
    }
    return sum;
  };
  const moved = (speed) => {
    home();
    post.setSpeed(speed);
    shot(null);
    camera.position.z -= 0.33;
    camera.position.x += 0.02;
    camera.rotation.y += 0.006;
    const [u, v] = p.project(RIDER.x, RIDER.y, RIDER.z).map(Math.round);
    const regions = () => ({ far: sharpness(400, 90, 230, 130), box: sharpness(u - 20, v - 40, 40, 80), ground: sharpness(20, 290, 200, 60, true) });
    shot(speed === 20 && !post.debug ? `moving${out.pngs.moving ? '-frozen' : ''}` : null);
    const blurred = regions();
    shot(null);
    const still = regions();
    home();
    post.setSpeed(0);
    return { far: blurred.far / still.far, box: blurred.box / still.box, ground: blurred.ground / still.ground };
  };
  out.motion = { fast: moved(20), slow: moved(4) };
  post.freeze(true);
  out.motion.frozen = moved(20);
  post.freeze(false);
  post.debug = 'velocity';
  post.setSpeed(20);
  shot(null);
  camera.position.z -= 0.33;
  shot('velocity');
  // Straight ahead nothing moves on screen; the right edge streams right.
  out.velocity = {
    centre: at(0, 1.5, -10)[0], right: p.sample(620, 200, 2)[0], rider: at(RIDER.x, RIDER.y, RIDER.z + 0.25)[0],
    sky: p.sample(620, 20, 2)[0], ground: p.sample(40, 340, 2)[0],
  };
  post.debug = null;
  post.setSpeed(0);
  home();

  // counts() must neither disturb the frame nor the renderer's switches.
  const { shadowMap, info } = p.renderer;
  shadowMap.autoUpdate = true;
  out.counts = post.counts();
  out.switches = [shadowMap.autoUpdate, info.autoReset];

  // Fade: eased by the frame clock, redrawn from the kept targets.
  shot(null);
  post.fade(0.5);
  post.updatePerformance(0.05, false);
  out.fadeMoving = post.renderComposite();
  post.updatePerformance(2, false);
  shot(null, () => post.renderComposite());
  out.faded = at(CARD.x, CARD.y, CARD.z, 5)[1];
  post.fade(1);
  post.updatePerformance(0, false);

  /* The governor, fed a steady 30 fps that no resolution will cure: down a
     step after ~2 s, on down to the floor, then back to where it started
     because the floor bought nothing. */
  const scales = [];
  for (let i = 0; i < 30 * 40; i++) {
    post.updatePerformance(1 / 30, true);
    if (scales[scales.length - 1] !== post.scale) scales.push(post.scale);
    if (i === 30 * 4) {
      out.governed = { scale: post.scale, size: [post.stats.width, post.stats.height], composite: post.renderComposite() };
      shot('governed');
      out.governed.card = at(CARD.x, CARD.y, CARD.z, 5)[1];
      out.governed.canvas = [p.renderer.domElement.width, p.renderer.domElement.height];
    }
  }
  out.scales = scales;
  /* A real frame rate lifts the cap, so the next slowdown is walked again,
     and a freeze in the middle of that walk restores full scale. */
  for (let i = 0; i < 60 * 3; i++) post.updatePerformance(1 / 60, true);
  for (let i = 0; i < 30 * 12 && post.scale === 1; i++) post.updatePerformance(1 / 20, true);
  out.beforeFreeze = post.scale;
  post.freeze(true);
  out.frozenScale = [post.scale, post.stats.width];
  for (let i = 0; i < 300; i++) post.updatePerformance(1 / 20, true);
  out.frozenScale.push(post.scale);
  shot(null);
  shot(null);
  const first = p.png();
  shot(null);
  out.repeats = first === p.png();
  post.freeze(false);
  return out;
}

const tiers = {};
try {
  for (const tier of ['low', 'medium', 'high']) {
    const { page, problems, close } = await open(`quality=${tier}`);
    const m = tiers[tier] = await page.evaluate(measure);
    const what = (text) => `${tier}: ${text}`;
    if (shots) {
      mkdirSync(shots, { recursive: true });
      for (const [name, url] of Object.entries(m.pngs)) {
        writeFileSync(`${shots}/post-${tier}-${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
      }
    }

    assert.deepEqual(problems, [], what('console'));
    assert.deepEqual(m.glErrors, [], what('GL errors'));
    assert.equal(m.samples, { low: 0, medium: 2, high: 4 }[tier], what('MSAA samples'));
    assert.deepEqual(m.size, [W, H], what('internal size'));
    checks += 4;

    /* Tone: an 18% card must leave at AgX's mid grey. Three's own AgX and
       sRGB encode put it at 128; encoded twice it would be near 188, not at
       all near 55. The grade must not move it, must lift paper white and
       near black off AgX's flat ends, and must saturate the sky. */
    near(m.reference.card[1], 128, 1, what('three\'s AgX mid grey'));
    for (const c of m.colours.card) near(c, m.reference.card[1], 3, what('grey card'));
    const chroma = (rgb) => Math.max(...rgb) - Math.min(...rgb);
    ok(chroma(m.colours.chart[0]) > chroma(m.reference.chart[0]) + 4, what('grade adds saturation'));
    const [white, black] = [m.colours.chart[6], m.colours.chart[7]];
    ok(white[1] > m.reference.chart[6][1] + 15 && white[1] > 215 && chroma(white) <= 4, what(`paper white ${white} (AgX ${m.reference.chart[6]})`));
    ok(black[1] > m.reference.chart[7][1] + 2, what(`near black ${black} (AgX ${m.reference.chart[7]})`));
    ok(Math.max(...m.colours.chart[0]) < 254, what(`saturated red does not clip: ${m.colours.chart[0]}`));
    const [sky, agxSky] = [m.colours.zenith, m.reference.zenith];
    ok(chroma(sky) > chroma(agxSky) + 15 && sky[2] > sky[1] + 50, what(`zenith blue ${sky} (AgX ${agxSky})`));

    // Depth: metres / 50 * 255, through the MSAA resolve on medium and high.
    near(m.depth.card, 51, 1, what('depth of the card at 10 m'));
    near(m.depth.rider, 3.75 / 50 * 255, 1, what('depth of the box at 3.75 m'));
    near(m.depth.glint, 9.75 / 50 * 255, 1.5, what('depth of the sphere'));
    near(m.depth.sky, 255, 0, what('depth of the sky'));

    // Bloom: the chain holds a blurred glint, and the picture a faint halo.
    ok(m.bloom.glint > 200 && m.bloom.ring > m.bloom.sky + 20, what(`bloom chain ${JSON.stringify(m.bloom)}`));
    ok(m.halo.ring[0] > m.halo.sky[0] + 4 && m.halo.ring[0] < m.halo.sky[0] + 40, what(`halo ${m.halo.ring[0]} on sky ${m.halo.sky[0]}`));
    ok(m.halo.glint[0] > 250, what('the glint itself is white'));

    // AA: the 0.9 px dark pole is unbroken under MSAA; FXAA softens the
    // 2 px one, which with no AA at all has no partly covered pixel.
    const [thin, thick] = m.poles;
    if (tier === 'low') ok(thick.partial >= 8, what(`FXAA on a 2 px pole: ${JSON.stringify(thick)}`));
    else ok(thin.seen === thin.rows && thin.partial > 20, what(`MSAA on a 0.9 px pole: ${JSON.stringify(thin)}`));

    // AO: none on open ground at any distance, on the sky or at the
    // picture's edge; a clear crease where things stand on the ground.
    if (tier === 'high') {
      for (const v of [...m.ao.open, m.ao.sky, ...m.ao.edge]) near(v, 255, 3, what('AO where nothing occludes'));
      ok(m.ao.wallFoot < 215 && m.ao.riderFoot < 215, what(`AO creases ${m.ao.wallFoot}, ${m.ao.riderFoot}`));
    } else {
      near(m.ao.wallFoot, 255, 1, what('the AO view of a tier without AO is white'));
    }

    // Motion blur: only on medium and high, only at speed, never on the
    // rider, never under a freeze.
    const { fast, slow, frozen } = m.motion;
    if (tier === 'low') near(fast.far, 1, 0.03, what('no blur'));
    else ok(fast.far < 0.9, what(`far field blurs at 20 m/s: ${fast.far.toFixed(3)}`));
    near(fast.box, 1, 0.03, what('the rider stays sharp'));
    // Nearer than the rider, at the bottom of the frame, is where it streaks most.
    if (tier !== 'low') ok(fast.ground < 0.93, what(`ground under the lens blurs: ${fast.ground.toFixed(3)}`));
    near(slow.far, 1, 0.03, what('no blur at 4 m/s'));
    near(frozen.far, 1, 0.005, what('no blur under freeze'));
    near(m.velocity.centre, 127.5, 4, what('velocity straight ahead'));
    near(m.velocity.rider, 127.5, 1, what('velocity on the rider'));
    ok(m.velocity.right > 150, what(`velocity at the right edge ${m.velocity.right}`));
    near(m.velocity.sky, 127.5, 2, what('the sky does not move with translation'));
    if (tier !== 'low') ok(m.velocity.ground < 100, what(`the ground under the lens streams left: ${m.velocity.ground}`));

    // Counts: the bench has 24 meshes, 9 of them casters inside the light.
    assert.deepEqual(m.counts.scene, { calls: 24, triangles: 986 }, what('scene counts'));
    assert.deepEqual(m.counts.shadow, { calls: 9, triangles: 208 }, what('shadow counts'));
    assert.equal(m.frameCalls, 33, what('stats.calls is scene plus shadow'));
    ok(m.counts.programs >= 5 && m.counts.textures > 3 && m.counts.geometries >= 24, what('memory counts'));
    // Motion blur with AO reads colour, depth and AO; the bench's lit
    // materials read a map and a shadow map.
    near(m.counts.maxSamplers, 3, 1, what('sampler units'));
    assert.deepEqual(m.switches, [true, true], what('counts() restores the renderer'));
    checks += 4;

    // Fade to half: half the light, not half the code value.
    ok(m.fadeMoving === true, what('renderComposite redraws a kept frame'));
    near(m.faded, 93, 4, what('grey card at fade 0.5'));

    // Governor.
    const { governed } = m;
    ok(governed.scale < 1 && governed.scale >= RENDER.minScale, what(`governor stepped down: ${governed.scale}`));
    assert.deepEqual(governed.size, [Math.round(W * governed.scale), Math.round(H * governed.scale)], what('targets follow the scale'));
    assert.deepEqual(governed.canvas, [W, H], what('the canvas does not'));
    ok(governed.composite === false, what('no stale composite after a resize'));
    near(governed.card, 128, 4, what('grey card at reduced scale'));
    ok(Math.min(...m.scales) === RENDER.minScale, what(`governor floor: ${m.scales}`));
    ok(m.scales[m.scales.length - 1] === 1, what(`a floor that bought nothing is given up: ${m.scales}`));
    ok(m.beforeFreeze < 1, what('second walk'));
    assert.deepEqual(m.frozenScale, [1, W, 1], what('freeze holds full scale'));
    ok(m.repeats, what('frozen frames are identical'));
    checks += 3;

    // A lost context: targets and programs come back on the next frame.
    if (tier === 'high') {
      const restored = await page.evaluate(async () => {
        const p = window.__post;
        const canvas = p.renderer.domElement;
        const lose = p.renderer.getContext().getExtension('WEBGL_lose_context');
        // Bounded, so a browser that never restores fails here instead of hanging.
        const event = (name) => new Promise((done, fail) => {
          const late = setTimeout(() => fail(new Error(`no ${name}`)), 10_000);
          canvas.addEventListener(name, () => done(clearTimeout(late)), { once: true });
        });
        const lost = event('webglcontextlost');
        lose.loseContext();
        await lost;
        const kept = p.post.renderComposite();
        // Restoring from inside the loss event's dispatch, before three's
        // preventDefault has been committed, is refused.
        await new Promise((done) => setTimeout(done, 0));
        const back = event('webglcontextrestored');
        lose.restoreContext();
        await back;
        // The loss itself is reported once as CONTEXT_LOST_WEBGL.
        p.renderer.getContext().getError();
        const { glError } = p.shot();
        const [u, v] = p.project(0, 1.5, -10);
        return { kept, glError, card: p.sample(u, v, 5)[1] };
      });
      ok(restored.kept === false, what('nothing to composite from a lost context'));
      assert.equal(restored.glError, 0, what('GL error after restore'));
      near(restored.card, 128, 4, what('grey card after restore'));
      assert.deepEqual(problems.filter((text) => !/context lost|Context Lost|Context Restored|CONTEXT_LOST/i.test(text)), [], what('console after restore'));
      checks += 2;
    }
    await close();
  }

  // The same pixel with and without AO: sunlit creases darken, open ground
  // does not.
  near(tiers.high.lit.open, tiers.medium.lit.open, 1.5, 'AO leaves open ground alone');
  ok(tiers.high.lit.riderFoot < tiers.medium.lit.riderFoot - 5, 'AO darkens the ground under the rider');
  ok(tiers.high.lit.atWall < tiers.medium.lit.atWall - 3, 'AO darkens the ground at the wall');

  /* With the look taken out, the composite is three's AgX to within the
     dither, on every chart patch: the matrices, the curve and exactly one
     sRGB encode. Low takes the FXAA path through the same code. */
  for (const tier of ['low', 'high']) {
    const { page, problems, close } = await open(`quality=${tier}&flat=1`);
    const flat = await page.evaluate(() => {
      const p = window.__post;
      const read = () => [[0, 1.5, -10, 5], ...p.marks.CHART.map((_, i) => [-1.75 + i * 0.5, 2.7, -10, 1])]
        .map(([x, y, z, r]) => { const [u, v] = p.project(x, y, z); return p.sample(u, v, r); });
      p.shot();
      const ours = read();
      p.shot(p.reference);
      return { ours, three: read() };
    });
    flat.ours.forEach((rgb, i) => rgb.forEach((c, k) => near(c, flat.three[i][k], 1.5, `${tier} flat: patch ${i} channel ${k}`)));
    assert.deepEqual(problems, [], `${tier} flat: console`);
    await close();
  }

  /* The GPU timer on a stand-in extension: one frame in thirteen is timed,
     begin and end always pair, and a GPU that reports 4.2 ms of a 33 ms
     frame vetoes the walk down that the frame clock alone would start. */
  {
    const { page, problems, close } = await open('quality=high&timer=1');
    const timed = await page.evaluate(() => {
      const p = window.__post;
      const { post } = p;
      for (let i = 0; i < 40; i++) {
        post.beginGpuFrame();
        post.render(p.scene, p.camera);
        post.endGpuFrame();
      }
      // An end with no begin, and a begin left open by a throw, must not pair up wrongly.
      post.endGpuFrame();
      for (let i = 0; i < 30 * 20; i++) post.updatePerformance(1 / 30, true);
      return { log: p.timerLog.join(' '), gpuMs: post.stats.gpuMs, scale: post.scale, frameMs: post.stats.frameMs };
    });
    assert.equal(timed.log, 'begin end begin end begin end', 'timer queries pair, one frame in thirteen');
    assert.equal(timed.gpuMs, 4.2, 'GPU time read back');
    near(timed.frameMs, 1000 / 30, 0.5, 'frame time average');
    assert.equal(timed.scale, 1, 'an idle GPU vetoes the governor');
    /* bench() over a loop that draws every frame: each piece off in turn,
       every frame timed, and everything back as it was afterwards. */
    const benched = await page.evaluate(async () => {
      const p = window.__post;
      const { post } = p;
      let drawing = true;
      const loop = () => {
        if (!drawing) return;
        post.beginGpuFrame();
        post.render(p.scene, p.camera);
        post.endGpuFrame();
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
      const grass = [];
      const begun = p.timerLog.length;
      const rows = await post.bench([() => {}], (on) => grass.push(on), 2);
      drawing = false;
      const timed = p.timerLog.slice(begun).filter((e) => e === 'begin').length;
      const { glError } = p.shot();
      const [u, v] = p.project(0, 1.5, -10);
      return { rows, grass: grass.join(' '), timed, glError, card: p.sample(u, v, 5)[1] };
    });
    assert.deepEqual(benched.rows.map((r) => r.off), ['none', 'ao', 'blur', 'msaa', 'grass'], 'bench variants');
    ok(benched.rows.every((r) => r.frameMs > 0 && r.gpuMs === 4.2), `bench rows ${JSON.stringify(benched.rows)}`);
    assert.equal(benched.grass, 'true true true true false true', 'bench switches grass off once and back');
    ok(benched.timed > 40, `bench times every frame: ${benched.timed}`);
    assert.equal(benched.glError, 0, 'GL error after bench');
    near(benched.card, 128, 4, 'grey card after bench');
    assert.deepEqual(problems, [], 'timer: console');
    checks += 5;
    await close();
  }

  // prefers-reduced-motion switches the blur off at any speed.
  {
    const { page, close } = await open('quality=medium', { reducedMotion: 'reduce' });
    const calm = await page.evaluate(() => {
      const p = window.__post;
      p.post.debug = 'velocity';
      p.post.setSpeed(20);
      p.shot();
      p.camera.position.z -= 0.33;
      p.shot();
      return p.sample(620, 200, 2)[0];
    });
    near(calm, 127.5, 1, 'no velocity under prefers-reduced-motion');
    await close();
  }
} finally {
  await browser.close();
}
console.log(`post-check: ok, ${checks} checks on low, medium and high`);
