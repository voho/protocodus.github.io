// Full WebGL control checks on loopback, including real multi-touch events.
// Runs everything, or one part for a parallel CI job: browser-check.mjs [drive|records]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { STAGES } from '../route.js';

const part = process.argv[2];
assert.ok([undefined, 'drive', 'records'].includes(part), 'unknown part ' + part);

const root = fileURLToPath(new URL('../../../', import.meta.url));
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (path.endsWith('/')) path += 'index.html';
    const file = resolve(root, '.' + path);
    if (!file.startsWith(resolve(root) + sep)) throw new Error('Invalid path');
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }).end(data);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = 'http://127.0.0.1:' + server.address().port;
const address = origin + '/fun/rally/';
const errors = [];
// Without a graphics card a picture can take four seconds, and each moves the
// game on by at most an eighth of one. This long only stops a game that hangs.
const RACE_TIMEOUT = 300000;
let browser;

async function openPage(options = {}) {
  const context = await browser.newContext({ viewport: { width: 920, height: 580 }, deviceScaleFactor: 0.75, ...options });
  await context.route(url => url.origin !== origin, route => route.fulfill({ body: '', contentType: 'text/javascript' }));
  await context.addInitScript(() => { window.protocodusAnalyticsConfig = { debug: true, transport: 'gtm', tagManagerId: '' }; });
  const page = await context.newPage();
  page.on('console', entry => {
    if (entry.type() === 'error' || /(?:GL_|WebGL: )INVALID_(OPERATION|ENUM|VALUE)/.test(entry.text())) errors.push(entry.text());
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.url().startsWith(origin) && response.status() >= 400) errors.push(response.status() + ' ' + response.url());
  });
  await page.goto(address);
  await page.locator('.stage-card').first().waitFor();
  return page;
}

async function openRace(page, trigger = '#start') {
  await page.locator(trigger).click();
  await waitForGrid(page);
}

async function waitForGrid(page) {
  await page.waitForFunction(() => document.querySelector('#load-title').textContent === 'Stage unavailable'
    || (!document.querySelector('#race').hidden && document.querySelector('#loading').hidden), null, { timeout: 60000 });
  assert.ok(await page.locator('#race-hud').isVisible(), (await page.locator('#load-status').textContent()) + '\n' + errors.join('\n'));
}

// The car must answer within three seconds of the game's own clock, however slowly the machine draws.
async function waitForSpeed(page, speed, progress = 0) {
  const clock = await page.waitForFunction(([speed, progress]) => {
    const read = id => parseFloat(document.querySelector(id).textContent);
    const time = document.querySelector('#timer').textContent, [minutes, seconds] = time.split(':').map(Number);
    return (read('#speed') >= speed && read('#progress') >= progress || minutes * 60 + seconds >= 3) && time;
  }, [speed, progress], { timeout: RACE_TIMEOUT });
  const time = await clock.jsonValue();
  assert.match(time, /^0:0[0-2]\./, 'the car reaches ' + speed + ' km/h in time');
}

async function verifyWebGLFrame(page) {
  const canvas = page.locator('#road-view');
  assert.ok(await canvas.evaluate(canvas => {
    const gl = canvas.getContext('webgl2');
    return gl && !gl.isContextLost();
  }));
  // The stationary countdown reuses its composited frame. WebGL may discard
  // its drawing buffer after presenting it, so sample the visible road itself.
  const box = await canvas.boundingBox();
  const pixels = await page.screenshot({ clip: {
    x: box.x + box.width * 0.28, y: box.y + box.height * 0.51,
    width: box.width * 0.44, height: box.height * 0.18,
  } });
  const colors = await page.evaluate(async png => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + png;
    await image.decode();
    const copy = document.createElement('canvas');
    copy.width = 32; copy.height = 20;
    const ctx = copy.getContext('2d');
    ctx.drawImage(image, 0, 0, 32, 20);
    const rgba = ctx.getImageData(0, 0, 32, 20).data;
    const colors = new Set();
    for (let i = 0; i < rgba.length; i += 4) colors.add((rgba[i] << 16) + (rgba[i + 1] << 8) + rgba[i + 2]);
    return colors.size;
  }, pixels.toString('base64'));
  assert.ok(colors > 20, 'the starting grid is visible through the countdown');
}

async function checkHub(page) {
  assert.match(await page.title(), /Rally Atlas/);
  // An idle hub fetches the drive's code after 1.5 s, which a slow machine reaches before this line.
  const renderModules = await page.evaluate(() => performance.getEntriesByType('resource')
    .filter(entry => entry.startTime < 1500)
    .map(entry => new URL(entry.name).pathname)
    .filter(path => path.endsWith('/three.module.min.js') || path.includes('/world/scenery.js')
      || path.endsWith('/rally/view.js') || path.endsWith('/rally/cars.js')));
  assert.deepEqual(renderModules, [], 'the hub starts independently of the 3D scene and model builders');
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('#stage-choice button')]
    .every((b) => b.querySelector('.flag') && b.getBoundingClientRect().bottom <= innerHeight)), 'every stage is in view without scrolling');
  await page.locator('#stage-choice [data-stage="vietnam"]').click();
  assert.match(await page.locator('#hero-title').innerText(), /Lìm Mông\s+Terraces/i);
  assert.equal(await page.locator('#stage-surface').textContent(), 'Gravel');
  assert.match(await page.locator('.stage-card').first().textContent(), /Lìm Mông/);
  await page.locator('#stage-choice [data-stage="nevada"]').click();
  assert.match(await page.locator('.stage-card').last().textContent(), /White Domes/);
  await page.locator('#stage-choice [data-stage="czech"]').click();
  assert.equal(await page.locator('.stage-card').count(), 4);
  await page.locator('[data-mode="daily"]').click();
  assert.match(await page.locator('#stage-code').textContent(), /Stage of the day/);
  assert.ok(await page.locator('#stage-choice').isHidden() && await page.locator('#weather-shelf').isHidden() && await page.locator('#direction').isHidden());
  await page.locator('[data-mode="trial"]').click();
  assert.ok(parseFloat(await page.locator('#stage-length').textContent()) > 3);
  await page.locator('.controls-open').click();
  assert.match(await page.locator('#controls-dialog[open]').textContent(), /Handbrake/);
  await page.locator('#controls-close').click();
  await page.locator('#route-briefing').click();
  await page.locator('#map-dialog[open] #briefing-chart[aria-label]').waitFor();
  assert.match(await page.locator('#map-description').textContent(), /terrain contours/i);
  await page.locator('#map-close').click();
  await page.locator('.stage-card').first().click();
  assert.match(await page.locator('#sector-name').textContent(), /Valdštejn/i);
  await page.locator('#sector-next').click();
  assert.match(await page.locator('#sector-name').textContent(), /Janova/i);
  assert.match(await page.locator('#sector-meta').textContent(), /Sandstone corridor/);
  await page.locator('#sector-close').click();
  await page.locator('.tabs [data-panel="records"]').click();
  assert.deepEqual(await page.locator('#records time').allTextContents(), Array(12).fill('—'));
  await page.locator('.tabs [data-panel="garage"]').click();
  assert.equal(await page.locator('.garage-card').count(), 5);
  await page.locator('.showroom.live canvas').waitFor({ timeout: 30000 });
  assert.equal(await page.locator('[data-livery]:disabled').count(), 3, 'medals unlock the other liveries');
  await page.locator('[data-car="subaru"]').click();
  assert.equal(await page.locator('[data-car="subaru"]').getAttribute('aria-pressed'), 'true');
  await page.locator('#garage-panel .back-hub').click();
  assert.match(await page.locator('#car-name').textContent(), /Subaru/i);
  await page.locator('#direction').selectOption('reverse');
  assert.match(await page.locator('.stage-card').first().getAttribute('aria-label'), /Hrubá Skála/i);
  await page.locator('.stage-card').first().click();
  assert.match(await page.locator('#sector-meta').textContent(), /Château approach/);
  await page.locator('#sector-close').click();
  await page.locator('#sound').click();
  await page.reload();
  assert.equal(await page.locator('#direction').inputValue(), 'reverse');
  assert.match(await page.locator('#car-name').textContent(), /Subaru/i);
  assert.equal(await page.locator('#sound').getAttribute('aria-label'), 'Unmute audio');
  await page.locator('#direction').selectOption('forward');
  const gold = await page.locator('#targets li').first().textContent();
  await page.locator('[data-condition="rain"]').click();
  assert.equal(await page.locator('[data-condition="rain"]').getAttribute('aria-pressed'), 'true');
  assert.notEqual(await page.locator('#targets li').first().textContent(), gold, 'a wet road has slower target times');
  // A mix of the four choices is timed against the closest of the six weathers.
  const wetTarget = await page.locator('#targets li').first().textContent();
  await page.locator('[data-mix="time"][data-value="night"]').click();
  await page.locator('[data-mix="mist"][data-value="mist"]').click();
  assert.match(await page.locator('#weather-note').textContent(), /^Night, rain, mist\. Timed against autumn rain/);
  assert.equal(await page.locator('#weather-cards [aria-pressed="true"]').count(), 0);
  assert.equal(await page.locator('#targets li').first().textContent(), wetTarget);
  await page.locator('[data-mix="time"][data-value="day"]').click();
  await page.locator('[data-mix="mist"][data-value="clear"]').click();
  assert.equal(await page.locator('[data-condition="rain"]').getAttribute('aria-pressed'), 'true');
  await page.locator('[data-condition="dusk"]').click();
}

async function checkInterruptedStart(page) {
  const texture = '**/world/old_stone_wall.webp';
  let release, first = true;
  const held = new Promise(resolve => { release = resolve; });
  await page.route(texture, async route => {
    if (first) {
      first = false;
      await held;
    }
    // A truncated asset also exercises the fallback image decoder and retry.
    await route.fulfill({ contentType: 'image/webp', body: 'incomplete' });
  });
  try {
    await page.locator('#direction').selectOption('reverse');
    const request = page.waitForRequest(texture);
    await page.locator('#start').click();
    await request;
    assert.ok(await page.locator('#loading').isVisible());
    assert.equal(await page.locator('#loading').getAttribute('data-direction'), 'reverse');
    assert.ok(await page.locator('#race-hud').isHidden());
    await page.locator('#load-exit').click();
    assert.ok(await page.locator('#start').evaluate(el => document.activeElement === el));
    // Start again before releasing the first request. Its completion must
    // never dismiss the new overlay, change its selection, or start its clock.
    await page.locator('#direction').selectOption('forward');
    await page.locator('#start').click();
    release();
    await page.waitForFunction(() => document.querySelector('#load-title').textContent === 'Stage unavailable');
    assert.equal(await page.locator('#loading').getAttribute('data-direction'), 'forward');
    assert.match(await page.locator('#load-direction').textContent(), /Forward/);
    assert.ok(await page.locator('#load-retry').evaluate(el => document.activeElement === el));
    assert.ok(await page.locator('#race-hud').isHidden());
  } finally {
    release();
    await page.unroute(texture);
  }
}

async function checkKeyboardDrive() {
  const page = await openPage();
  await checkHub(page);
  // Keep the full course and renderer in use while limiting software fill rate.
  await page.setViewportSize({ width: 580, height: 365 });
  await checkInterruptedStart(page);
  await openRace(page, '#load-retry');
  const resize = await page.evaluateHandle(() => {
    const writes = [];
    const observer = new MutationObserver(records => writes.push(...records.map(record => record.attributeName)));
    observer.observe(document.querySelector('#road-view'), { attributeFilter: ['width', 'height'] });
    return { writes, observer };
  });
  await page.setViewportSize({ width: 600, height: 375 });
  await page.waitForFunction(probe => probe.writes.length >= 2, resize);
  const writes = await resize.evaluate(probe => {
    probe.observer.disconnect();
    return probe.writes.sort();
  });
  assert.deepEqual(writes, ['height', 'width'], 'resize the drawing buffer once per viewport change');
  await resize.dispose();
  await verifyWebGLFrame(page);
  assert.match(await page.locator('#hud-stage').textContent(), /Forward/i);
  assert.equal(await page.locator('#pace-symbol').getAttribute('href'), '#bend-Fast');
  assert.match(await page.locator('#pace-call').textContent(), /right/i);
  await page.keyboard.down('ArrowUp');
  await waitForSpeed(page, 19, 0.01);
  await page.keyboard.up('ArrowUp');
  for (const name of ['Autopilot', 'Normal', 'Easy']) {
    await page.keyboard.press('p');
    assert.equal(await page.locator('#guide-name').textContent(), name);
  }
  await page.keyboard.press('c');
  // A weather that cannot load leaves the old one. The next press goes on to a later one.
  const skies = [];
  page.on('request', request => /-radiance\.webp$/.test(request.url()) && skies.push(request.url().match(/(\w+)-radiance/)[1]));
  await page.route('**/world/day-radiance.webp', route => route.fulfill({ contentType: 'image/webp', body: 'incomplete' }));
  await page.keyboard.press('o');
  await page.waitForFunction(() => /could not load/.test(document.querySelector('#camera-toast').textContent), null, { timeout: 30000 });
  await page.unroute('**/world/day-radiance.webp');
  // Each texture has its own worker, so the other one can arrive before this one is even asked for.
  const mist = page.waitForResponse('**/world/mist-radiance.webp');
  await page.keyboard.press('o');
  await page.keyboard.press('o');
  await mist;
  assert.ok(!skies.includes('rain') && skies.at(-1) === 'mist', 'only the skies asked for are fetched');
  await page.keyboard.press('Escape');
  await page.locator('#race-menu').waitFor();
  await page.locator('#menu-controls').click();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#controls-dialog').open);
  assert.ok(await page.locator('#race-menu').isVisible(), 'closing the controls keeps the stage paused');
  const pausedTime = await page.locator('#timer').textContent();
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await page.locator('#timer').textContent(), pausedTime);
  await page.locator('#recover').click();
  assert.equal(await page.locator('#pace-note').textContent(), 'Recovery +3 s');
  assert.ok(await page.locator('#pace-note svg').isHidden());
  assert.equal(await page.locator('#speed').textContent(), '0');
  await page.locator('#pause').click();
  await page.locator('#restart').click();
  await page.waitForFunction(() => document.querySelector('#timer').textContent === '0:00.00');
  assert.equal(parseFloat(await page.locator('#progress').textContent()), 0);
  await page.keyboard.press('Escape');
  await page.locator('#resume').click();
  assert.ok(await page.locator('#race-menu').isHidden());
  await page.keyboard.press('Escape');
  await page.locator('#exit').click();
  assert.ok(await page.locator('#stages-panel').isVisible());
  // Record the state in the click task itself, even when the GPU prepares a
  // cached grid faster than the next automation round trip.
  const quick = await page.evaluate(() => {
    document.querySelector('#start').click();
    return {
      active: document.querySelector('#race').classList.contains('quick-grid'),
      hub: !document.querySelector('#hub').hidden && document.querySelector('#hub').inert,
      cancel: document.activeElement === document.querySelector('#load-exit'),
    };
  });
  assert.deepEqual(quick, { active: true, hub: true, cancel: true });
  await waitForGrid(page);
  assert.ok(await page.locator('#hub').isHidden());
  await verifyWebGLFrame(page);
  await page.context().close();
}

async function checkTouchDrive() {
  const page = await openPage({ hasTouch: true, isMobile: true, viewport: { width: 640, height: 360 } });
  await page.locator('#direction').selectOption('reverse');
  await openRace(page);
  assert.match(await page.locator('#hud-stage').textContent(), /Reverse/i);
  await page.locator('[data-drive="throttle"]').waitFor();
  const point = async (id, action) => {
    const box = await page.locator('[data-drive="' + action + '"]').boundingBox();
    assert.ok(box && box.width >= 32 && box.height >= 40);
    return { id, x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const gas = await point(1, 'throttle'), left = await point(2, 'left');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [gas] });
  await waitForSpeed(page, 13);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [gas, left] });
  await page.waitForFunction(() => document.querySelectorAll('[data-drive].active').length === 2);
  const right = await point(2, 'right');
  // An instant jump to the other button counts as a flick, and the browser drops the next tap.
  await page.waitForTimeout(300);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [gas, right] });
  await page.waitForFunction(() => document.querySelector('[data-drive="right"].active') && !document.querySelector('[data-drive="left"].active'));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForFunction(() => !document.querySelector('[data-drive].active'));
  await page.locator('#pause').tap();
  await page.locator('#exit').tap();
  await page.context().close();
}

// Draw identical lines at successively greater depths through the real
// render targets. A thin dark pole crosses the distant, unpatterned sky.
async function checkDistanceFocus() {
  const page = await openPage({ viewport: { width: 480, height: 320 } });
  const results = await page.evaluate(async () => {
    const [THREE, { createPostProcess }] = await Promise.all([import('three'), import('/fun/rally/postprocess.js')]);
    const width = 144, height = 1080;
    const renderer = new THREE.WebGLRenderer();
    renderer.setSize(width, height);
    const post = createPostProcess(renderer);
    if (!post) { renderer.dispose(); return null; }
    const gl = renderer.getContext(), camera = new THREE.PerspectiveCamera(58, width / height, .12, 5500);
    const distances = [20, 75, 120, 200, 300, 450, 700, 1250, 4000];
    const scene = new THREE.Scene(), material = new THREE.ShaderMaterial({
      uniforms: { distances: { value: distances } },
      vertexShader: `varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
      fragmentShader: `varying vec2 vUv;
        uniform mat4 projectionMatrix;
        uniform float distances[9];
        void main() {
          float z = distances[min(8, int(vUv.x * 9.))];
          float stripe = vUv.y < .26 ? 1. : 3.;
          float gray = mod(floor(gl_FragCoord.y / stripe), 2.) < 1. ? .12 : .42;
          if (vUv.y > .53) gray = mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.) < 1. ? .12 : .42;
          if (vUv.y > .78) {
            bool pole = abs(gl_FragCoord.x - 72.) < 2.;
            gray = pole ? .12 : .42;
            z = pole ? 28. : 2100.;
          }
          gl_FragDepth = (projectionMatrix[3][2] / z - projectionMatrix[2][2] + 1.) * .5;
          gl_FragColor = vec4(vec3(gray), 1.);
        }`
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    mesh.frustumCulled = false;
    scene.add(mesh);
    const data = new Uint8Array(width * height * 4);
    const pixel = (x, y) => data[4 * (y * width + x)];
    const contrast = (y, stripe) => distances.map((_, i) => {
      const x = 8 + 16 * i;
      let sum = 0;
      for (let j = 0; j < 240; j += 2 * stripe) sum += pixel(x, y + j + stripe) - pixel(x, y + j);
      return sum * stripe / 120;
    });
    const frames = [false, true, false].map(minimal => {
      renderer.setRenderTarget(post.ensureSize(width, height, minimal));
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      const projection = camera.projectionMatrix;
      post.renderComposite({
        exposure: 1, sunScreen: new THREE.Vector3(), sunOpenness: 0, glare: 0, impact: 0,
        aspect: camera.aspect, camera, detailed: false, reproject: projection, reprojectCar: projection,
        toCar: new THREE.Matrix4(), carBox: new THREE.Box3(), still: 0, shutter: 0,
        carView: new THREE.Vector4(), time: 0, rain: 0, focus: 20, blur: 0,
      });
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
      return { fine: contrast(18, 1), wide: contrast(306, 3), diagonal: contrast(588, 1), pole: pixel(72, 900),
        beside: pixel(74, 900), sky: pixel(81, 900) };
    });
    post.dispose();
    mesh.geometry.dispose();
    material.dispose();
    renderer.dispose();
    return frames;
  });
  await page.context().close();
  if (!results) return; // No floating-point colour target on this device.
  for (const { fine, wide, diagonal, pole, beside, sky } of results) {
    for (const levels of [fine, wide, diagonal]) {
      assert.ok(levels[0] > 45 && Math.abs(levels[0] - levels[1]) < 4, 'braking points stay sharp');
      assert.ok(levels.at(-1) < levels[0] * .85, 'the distant pattern softens');
      assert.ok(levels.every((v, i) => v >= -2 && (!i || v <= levels[i - 1] + 3)), 'lines fade without reappearing');
    }
    assert.ok(beside - pole > 50 && Math.abs(beside - sky) < 8, 'foreground detail stays out of the distant layer');
  }
}

// A shader that reads more than 16 textures draws nothing on many graphics cards.
// The software renderer allows 32 and gets simpler shaders, so pose as a card.
async function checkTextureUnits(stage) {
  const page = await openPage({ viewport: { width: 480, height: 320 } });
  page.on('console', entry => {
    if (entry.text().includes('Rally visibility table does not match')) errors.push(stage + ' needs a new visibility table');
  });
  await page.addInitScript(() => {
    const { getParameter, linkProgram } = WebGL2RenderingContext.prototype;
    const UNMASKED_RENDERER_WEBGL = 0x9246;
    window.programs = [];
    WebGL2RenderingContext.prototype.getParameter = function (name) {
      return name === UNMASKED_RENDERER_WEBGL ? 'Graphics card' : getParameter.call(this, name);
    };
    WebGL2RenderingContext.prototype.linkProgram = function (program) {
      programs.push([this, program]);
      return linkProgram.call(this, program);
    };
    // Only the shaders matter here, and drawing with them would take a minute.
    for (const draw of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'])
      WebGL2RenderingContext.prototype[draw] = () => {};
  });
  await page.reload();
  await page.locator(`#stage-choice [data-stage="${stage}"]`).click();
  await openRace(page);
  const reads = await page.evaluate(() => programs.filter(([gl, program]) => gl.isProgram(program)).map(([gl, program]) => {
    const samplers = [gl.SAMPLER_2D, gl.SAMPLER_3D, gl.SAMPLER_CUBE, gl.SAMPLER_2D_ARRAY, gl.SAMPLER_2D_SHADOW];
    return Array.from({ length: gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) }, (_, i) => gl.getActiveUniform(program, i))
      .filter(({ type }) => samplers.includes(type)).flatMap(({ name, size }) => Array(size).fill(name));
  }));
  assert.ok(reads.some(names => names.includes('soilReliefMap')), 'the ground shader was built');
  // Exercise both regional tree atlases. A shader can still link within
  // the sampler budget if a missing projection falls back to a flat card.
  if (stage === 'czech' || stage === 'provence') {
    assert.ok(reads.some(names => names.includes('treeViews') && names.includes('treeShape')),
      stage + ' must draw its tree colour and depth projections together');
  }
  for (const names of reads) assert.ok(names.length <= 16, stage + ': a shader reads ' + names.length + ' textures: ' + names.join(', '));
  await page.context().close();
}

async function checkFinishRecords() {
  const page = await openPage({ viewport: { width: 480, height: 320 } });
  await page.addStyleTag({ content: '#road-view { width: 240px; height: 135px }' });
  // Only this isolated finish-flow case supplies a rapid centreline replay.
  // Every timing gate, the finish, persistence and the UI still run normally.
  // Loading the genuine module under a query URL keeps the wrapper out of its own imports.
  await page.route(url => url.pathname === '/fun/rally/physics.js' && !url.search, route => route.fulfill({
    contentType: 'text/javascript',
    body: `export * from './physics.js?real';
      import { resetVehicle } from './physics.js?real';
      export function stepVehicle(state, input, dt, car, stage, course) {
        return resetVehicle(state, course, Math.min(course.length, state.distance + 20));
      }`
  }));
  const attempts = () => page.evaluate(() => window.dataLayer.filter(row =>
    ['protocodus.game_start', 'protocodus.game_end'].includes(row.event)));
  for (const [direction, car] of [['forward', 'audi'], ['reverse', 'lancia']]) {
    const beforeRace = (await attempts()).length;
    await page.locator('.tabs [data-panel="garage"]').click();
    await page.locator('[data-car="' + car + '"]').click();
    await page.locator('#garage-panel .back-hub').click();
    await page.locator('#direction').selectOption(direction);
    await openRace(page);
    await page.locator('#race-menu').waitFor({ timeout: RACE_TIMEOUT });
    assert.match(await page.locator('#menu-title').textContent(), /Stage complete/i);
    assert.match(await page.locator('#menu-detail').textContent(), /Personal best/i);
    const splits = await page.locator('#split-times dd').allTextContents();
    assert.equal(splits.length, 4);
    const parseTime = time => {
      assert.match(time, /^\d+:\d{2}\.\d{2}$/);
      const [minutes, seconds] = time.split(':').map(Number);
      return minutes * 60 + seconds;
    };
    const seconds = splits.map(parseTime);
    assert.match(await page.locator('#gap-chart').textContent(), /Gap to \w+[+−]\d/);
    assert.equal(await page.locator('#run-facts dd').count(), 4);
    assert.ok(seconds.every(value => Number.isFinite(value) && value > 0));
    const elapsed = parseTime(await page.locator('#timer').textContent());
    assert.ok(Math.abs(seconds.reduce((sum, time) => sum + time, 0) - elapsed) < 0.05, 'sector times add up to the finish time');
    assert.ok(await page.locator('#resume').isHidden());
    const run = (await attempts()).slice(beforeRace);
    assert.deepEqual(run.map(row => row.event), ['protocodus.game_start', 'protocodus.game_end']);
    assert.ok(run.every(row => row.analytics.game_name === 'rally' && row.analytics.game_mode === 'time_trial'));
    const finish = run[1].analytics;
    assert.equal(finish?.level, 'czech_' + direction);
    assert.equal(finish.result, 'win');
    if (direction === 'forward') {
      const contextControl = await page.locator('#road-view').evaluateHandle(canvas => canvas.getContext('webgl2').getExtension('WEBGL_lose_context'));
      await contextControl.evaluate(extension => extension.loseContext());
      await page.waitForFunction(() => document.querySelector('#restart').disabled);
      assert.ok(await page.locator('#exit').evaluate(button => button === document.activeElement));
      assert.ok(await page.locator('#restore-progress').isHidden());
      await contextControl.evaluate(extension => extension.restoreContext());
      await page.waitForFunction(() => {
        const progress = document.querySelector('#restore-progress');
        return !progress.hidden && progress.value > 0 && progress.value < 1;
      });
      await page.waitForFunction(() => !document.querySelector('#restart').disabled, null, { timeout: 60000 });
      assert.ok(await page.locator('#restore-progress').isHidden());
      assert.equal(await page.locator('#menu-title').textContent(), 'Stage complete');
      assert.deepEqual(await page.locator('#split-times dd').allTextContents(), splits);
      await contextControl.dispose();
      await page.locator('#restart').click();
      await page.locator('#race-menu').waitFor({ timeout: RACE_TIMEOUT });
      assert.equal(await page.locator('#split-times .split-delta').count(), 4, 'race again compares every sector with the previous best');
    }
    if (direction === 'forward') {
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.locator('[data-challenge]').click();
      await page.waitForFunction(() => /copied/.test(document.querySelector('[data-challenge]').textContent));
      const link = (await page.evaluate(() => navigator.clipboard.readText())).split('\n').at(-1);
      const friend = await page.context().newPage();
      await friend.goto(link);
      await friend.locator('#duel').waitFor();
      assert.match(await friend.locator('#duel-text').textContent(), /beat 0:\d\d\.\d\d set in the Audi/);
      await friend.locator('#duel-end').click();
      assert.ok(await friend.locator('#duel').isHidden());
      assert.equal(new URL(friend.url()).hash, '');
      await friend.close();
    }
    await page.locator('#replay').click();
    assert.ok(await page.locator('#race-menu').isHidden() && await page.locator('#timer').isHidden());
    // The rapid run is over in moments, and then the replay closes itself. Freeze or close it in the page, as soon as it plays.
    await page.waitForFunction(button => {
      const playing = /km/.test(document.querySelector('#replay-speed').textContent);
      if (playing) document.querySelector(button).click();
      return playing;
    }, direction === 'forward' ? '#replay-photo' : '#replay-end');
    if (direction === 'forward') {
      const frozen = await page.locator('#replay-time').textContent();
      const download = page.waitForEvent('download');
      await page.locator('#photo-save').click();
      assert.match((await download).suggestedFilename(), /^rally-atlas-czech-.*\.jpg$/);
      assert.equal(await page.locator('#replay-time').textContent(), frozen, 'the replay waits for the photographer');
      await page.locator('#replay-photo').click();
      await page.locator('#race-menu').waitFor({ timeout: RACE_TIMEOUT });
    }
    assert.equal(await page.locator('#menu-title').textContent(), 'Stage complete');
    if (direction === 'reverse') {
      const saved = () => page.evaluate(() => localStorage.getItem('rally-atlas.records'));
      const records = await saved(), sector = (await page.locator('#practice').textContent()).replace('Practise ', '');
      await page.locator('#practice').click();
      await page.locator('#race-menu').waitFor({ timeout: RACE_TIMEOUT });
      assert.equal(await page.locator('#menu-title').textContent(), sector);
      assert.match(await page.locator('#finish-report').textContent(), /\w+ [+−]\d+\.\d\d s/);
      assert.ok(await page.locator('#replay').isHidden());
      assert.equal(await saved(), records, 'practice leaves the records alone');
      await page.locator('#practice').click();
      await page.locator('#race-menu').waitFor({ timeout: RACE_TIMEOUT });
      assert.equal(await page.locator('#menu-title').textContent(), 'Stage complete');
      await page.locator('#restart').click();
      const before = await saved();
      await page.keyboard.press('o');
      // The clock stands still until the new sky is up.
      await page.waitForFunction(() => document.querySelector('#countdown').textContent === '2', null, { timeout: RACE_TIMEOUT });
      await page.route('**/world/dusk-radiance.webp', route => route.fulfill({ contentType: 'image/webp', body: 'incomplete' }));
      await page.keyboard.press('Escape');
      await page.locator('#restart').click();
      await page.locator('#race-menu').waitFor({ state: 'hidden' });
      await page.locator('#race-menu').waitFor({ timeout: RACE_TIMEOUT });
      assert.match(await page.locator('#finish-report').textContent(), /Changed weather.*does not count/, 'a run under the wrong sky does not count');
      assert.equal(await saved(), before, 'and leaves the records alone');
      await page.unroute('**/world/dusk-radiance.webp');
      await page.locator('#restart').click();
      await page.keyboard.press('p');
      await page.locator('#race-menu').waitFor({ timeout: RACE_TIMEOUT });
      assert.match(await page.locator('#finish-report').textContent(), /Autopilot.*does not count/);
      assert.equal(await saved(), before, 'the autopilot leaves the records alone');
    }
    await page.locator('#exit').click();
  }
  assert.equal(await page.locator('#guide').inputValue(), 'autopilot');
  await page.locator('.controls-open').click();
  await page.locator('#guide').selectOption('easy');
  await page.locator('#controls-close').click();
  await page.reload();
  await page.locator('.tabs [data-panel="records"]').click();
  const rows = await page.locator('#records .record').allInnerTexts();
  assert.equal(rows.length, 6);
  assert.match(rows[0], /Forward[\s\S]*\d+:\d{2}\.\d{2}[\s\S]*Audi Sport quattro[\s\S]*Reverse[\s\S]*\d+:\d{2}\.\d{2}[\s\S]*Lancia Delta/i);
  await page.locator('#records [data-run="rain"][data-reverse="true"]').click();
  assert.equal(await page.locator('#weather-cards [aria-pressed="true"]').getAttribute('data-condition'), 'rain');
  assert.equal(await page.locator('#direction').inputValue(), 'reverse');
  await page.locator('.tabs [data-panel="garage"]').click();
  assert.equal(await page.locator('#livery-points').textContent(), '6 medal points');
  const next = page.locator('[data-livery]:enabled').nth(1);
  await next.click();
  assert.equal(await next.getAttribute('aria-pressed'), 'true');
  await page.locator('.tabs [data-panel="stages"]').click();
  await page.locator('[data-mode="rally"]').click();
  assert.ok(await page.locator('#direction').isHidden());
  assert.equal(await page.locator('#standings tbody tr').count(), 8);
  assert.equal(await page.locator('#season tbody tr').count(), 8);
  assert.equal(await page.locator('[data-rally]').count(), 4);
  await page.locator('[data-rally="weekly"]').click();
  assert.match(await page.locator('#stage-code').textContent(), /Rally of the week · Leg 1 of 6/);
  assert.ok(await page.locator('#season-shelf').isHidden(), 'the rally of the week is outside the championship');
  await page.locator('[data-mode="daily"]').click();
  assert.equal(await page.locator('#standings tbody tr').count(), 7, 'the crews of the day');
  await page.locator('[data-mode="rally"]').click();
  // Each rally and level keeps its own progress.
  await page.locator('[data-rally="gravel"]').click();
  assert.equal(await page.locator('#hero-title').textContent(), 'CedarBridge');
  await page.locator('#level').selectOption('club');
  await page.locator('[data-rally="atlas"]').click();
  assert.match(await page.locator('#stage-code').textContent(), /Atlas Rally · Leg 1 of 6/);
  await openRace(page);
  assert.match(await page.locator('#hud-stage').textContent(), /Leg 1/i);
  await page.locator('#race-menu').waitFor({ timeout: RACE_TIMEOUT });
  assert.equal(await page.locator('#finish-report tbody tr').count(), 8);
  assert.match(await page.locator('#next-leg').textContent(), /leg 2/i);
  await page.locator('#next-leg').click();
  await waitForGrid(page);
  assert.match(await page.locator('#hud-stage').textContent(), /Leg 2/i);
  await page.locator('#race-menu').waitFor({ timeout: RACE_TIMEOUT });
  await page.locator('#exit').click();
  await page.reload();
  assert.match(await page.locator('#start').textContent(), /leg 3/i);
  assert.match(await page.locator('[data-rally="atlas"]').textContent(), /Leg 3 of 6/);
  await page.locator('#level').selectOption('works');
  assert.match(await page.locator('#start').textContent(), /leg 1/i, 'another level has its own rally');
  await page.locator('#level').selectOption('club');
  await openRace(page);
  assert.match(await page.locator('#hud-stage').textContent(), /Leg 3/i);
  assert.match(await page.locator('#progress').textContent(), /5\.27 km/, 'the third leg runs on the third stage');
  await page.context().close();
}

try {
  const angle = process.env.RALLY_ANGLE || 'swiftshader';
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ['--use-gl=angle', '--use-angle=' + angle,
      angle === 'swiftshader' ? '--enable-unsafe-swiftshader' : '--ignore-gpu-blocklist']
  });
  if (part !== 'records') {
    await checkDistanceFocus();
    await checkKeyboardDrive();
    console.log('Rally hub, cancelled load, failed-asset retry, keyboard driving and recovery passed.');
    await checkTouchDrive();
    console.log('Rally reverse stage and multi-touch driving passed.');
    // Each region brings its own shader mix and a table keyed to its scenery.
    for (const { id } of STAGES) await checkTextureUnits(id);
    console.log('All rally stages fit the 16 textures of common graphics cards.');
  }
  if (part !== 'drive') {
    await checkFinishRecords();
    console.log('Rally finishes, replays, practice, championship legs and saved records passed.');
  }
  assert.deepEqual(errors, [], 'browser errors or failed local assets');
  console.log('Rally browser checks passed' + (part ? ' (' + part + ').' : '.'));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
