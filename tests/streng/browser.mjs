// Run with node tests/streng/browser.mjs. Set CHROMIUM_PATH to use system Chromium.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('../../', import.meta.url));
const mime = {
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.wasm': 'application/wasm',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2'
};
const simdPath = '/fun/streng/dsp/streng-simd.wasm';
const scalarPath = '/fun/streng/dsp/streng-scalar.wasm';
// AudioWorklet module fetches may bypass the page's request observer. Record
// successful responses at the static server instead, per fresh browser context.
const servedPaths = new Set();
const server = createServer(async (request, response) => {
  try {
    const { pathname } = new URL(request.url, 'http://localhost');
    const path = resolve(
      root,
      '.' + decodeURIComponent(pathname) + (pathname.endsWith('/') ? 'index.html' : '')
    );
    if (!path.startsWith(resolve(root) + sep)) throw new Error('Invalid path');
    const body = await readFile(path);
    servedPaths.add(pathname);
    response.writeHead(200, { 'Content-Type': mime[extname(path)] || 'application/octet-stream' }).end(body);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = 'http://127.0.0.1:' + server.address().port;

// Observe real worklet messages and samples. Only the MIDI hardware is simulated.
function observeInstrument(hasMidi) {
  const qa = (window.stringQA = { messages: [], peaks: [0, 0], stereoDifference: 0 });
  const WorkletNode = window.AudioWorkletNode;
  window.AudioWorkletNode = class extends WorkletNode {
    constructor(context, ...args) {
      super(context, ...args);
      const send = this.port.postMessage.bind(this.port);
      this.port.postMessage = (message, ...extra) => {
        qa.messages.push(message);
        return send(message, ...extra);
      };
      const splitter = context.createChannelSplitter(2);
      this.connect(splitter);
      const meters = [0, 1].map((channel) => {
        const meter = context.createAnalyser();
        meter.fftSize = 2048;
        splitter.connect(meter, channel);
        return meter;
      });
      const samples = meters.map((meter) => new Float32Array(meter.fftSize));
      const timer = setInterval(() => {
        if (context.state === 'closed') return clearInterval(timer);
        meters.forEach((meter, i) => meter.getFloatTimeDomainData(samples[i]));
        const [left, right] = samples;
        for (let i = 0; i < left.length; ++i) {
          qa.peaks[0] = Math.max(qa.peaks[0], Math.abs(left[i]));
          qa.peaks[1] = Math.max(qa.peaks[1], Math.abs(right[i]));
          qa.stereoDifference = Math.max(qa.stereoDifference, Math.abs(left[i] - right[i]));
        }
      }, 20);
    }
  };

  const port = {
    id: 'streng-qa',
    open: async () => {},
    name: 'Streng QA Keyboard',
    type: 'input',
    state: 'connected',
    close: async () => {}
  };
  const access = { inputs: new Map([[port.id, port]]) };
  qa.midi = (...data) => {
    if (port.state === 'connected')
      port.onmidimessage?.({ data: new Uint8Array(data), target: port, currentTarget: port });
  };
  qa.connect = (state) => {
    port.state = state;
    access.onstatechange?.({ port });
  };
  Object.defineProperty(navigator, 'requestMIDIAccess', { value: hasMidi ? async () => access : undefined });
}

const errors = [];
async function load(context, hasMidi) {
  servedPaths.clear();
  await context.addInitScript(observeInstrument, hasMidi);
  await context.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    return route.fulfill({ contentType: 'text/javascript', body: '' });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('response', (response) => {
    if (response.url().startsWith(origin + '/fun/streng/') && response.status() >= 400) {
      errors.push(response.status() + ' ' + response.url());
    }
  });
  await page.goto(origin + '/fun/streng/');
  await key(page, 60).waitFor();
  return page;
}

function key(page, note) {
  return page.locator('#piano [data-note="' + note + '"]');
}

const tab = (page, index) => page.locator('[data-ctrl="player_page"][data-index="' + index + '"]');
const fader = (page, mic) => page.locator('[data-ctrl="mic_' + mic + '"]');

let browser;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
  const desktop = await browser.newContext({ viewport: { width: 1360, height: 940 }, reducedMotion: 'reduce' });
  const page = await load(desktop, true);
  await page.waitForSelector('#rack[data-ready="true"]');
  assert.equal(await page.locator('#patch option').count(), 8);
  assert.equal(await page.locator('aside,#group,#clip,#real,#model,#downloads,#play').count(), 0);
  assert.equal(await page.evaluate(() => 'StrengPerformances' in window), false);
  assert.ok(![...servedPaths].some((path) => /recordings|performances|\.zip$/.test(path)));
  assert.equal(await page.locator('#patch').inputValue(), '0');
  assert.equal(await page.locator('[data-ctrl=player_page]').count(), 4);
  assert.ok(
    ![...servedPaths].some((p) => p.endsWith('.wav') || p.endsWith('.wasm')),
    'No audio download until the user plays'
  );
  // The brass edge should open only under the selected button. Test the
  // decoded canvas so the check also sees resampling and sprite offsets.
  for (const active of [0, 1, 3, 2]) {
    await tab(page, active).click();
    await page.waitForFunction((index) => {
      const rack = document.querySelector('#rack');
      if (rack.dataset.ready !== 'true') return false;
      const row = rack.getContext('2d').getImageData(0, 552, rack.width, 1).data;
      const tabs = window.StrengArt.view.front.filter((w) => w.prop === 'player_page' && w.kind === 'radio_button');
      const selected = tabs.find((w) => w.index === index);
      for (let x = tabs[0].x + 2; x < tabs.at(-1).x + tabs.at(-1).w - 2; x++) {
        const d = Math.min(x - selected.x, selected.x + selected.w - x);
        if (d >= 2 && row[x * 8] > 62) return false;
        if (d <= -1 && row[x * 8] < 63) return false;
      }
      return true;
    }, active);
  }
  assert.equal(await page.locator('[data-ctrl^=mic_]').count(), 4);
  await page.keyboard.down('KeyA');
  await page.waitForFunction(() => window.stringQA.peaks.every((x) => x > 0.001));
  await page.keyboard.up('KeyA');
  assert.equal(await page.getAttribute('#engine', 'data-renderer'), 'simd');
  assert.ok(servedPaths.has(simdPath));
  assert.ok((await page.evaluate(() => window.stringQA.stereoDifference)) > 1e-5);
  for (const [pos, id] of ['close', 'live', 'xy', 'distant'].entries()) {
    const control = fader(page, id);
    await control.press('End');
    await page.waitForFunction(
      (i) => window.stringQA.messages.some((e) => e.kind === 'parameter' && e.i === i && e.value === 1),
      44 + pos
    );
    await control.press('Home');
  }
  await fader(page, 'xy').press('End');
  await page.locator('#S_manual_bowing').click({ position: { x: 140, y: 8 } });
  await page.locator('#S_bow').waitFor();
  assert.equal(await page.locator('[data-ctrl=bow_lift]').count(), 1);
  assert.equal(await page.locator('[data-ctrl^=mic_]').count(), 4);
  const rect = await page.locator('#S_bow').boundingBox();
  await page.keyboard.down('KeyD');
  await page.mouse.move(rect.x + 4, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width - 4, rect.y + rect.height / 2, { steps: 10 });
  await page.mouse.up();
  await page.keyboard.up('KeyD');
  await tab(page, 3).click();
  assert.equal(await page.locator('[data-ctrl=manual_bowing],[data-ctrl^=mic_]').count(), 0);
  await page.click('#midi');
  await page.waitForSelector('#midi[aria-pressed=true]');
  await tab(page, 0).click();
  const preferences = page.locator('[data-ctrl^=prefer_]');
  const choices = () => preferences.evaluateAll(nodes => nodes
    .filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.ctrl).sort());
  assert.equal(await preferences.count(), 4);
  assert.deepEqual(await choices(), []);
  for (const [k, x] of [['iv', 5], ['ii', 22]]) {
    await page.locator('[data-ctrl=prefer_' + k + ']').click({ position: { x, y: 7 } });
  }
  assert.deepEqual(await choices(), ['prefer_ii', 'prefer_iv']);
  await tab(page, 1).click();
  const cueButton = page.locator('[data-ctrl=keyswitches]');
  const sendLowKey = async () => page.evaluate(() => {
    const { midi, messages } = window.stringQA;
    const before = messages.length;
    for (let n = 12; n <= 15; n++) {
      midi(144, n, 93);
      midi(128, n, 0);
    }
    return messages.slice(before).filter(m => m.kind === 'gate').map(m => [m.note, m.vel]);
  });
  assert.equal(await cueButton.inputValue(), '0');
  assert.deepEqual(await sendLowKey(), []);
  await cueButton.selectOption('1');
  assert.deepEqual(await sendLowKey(), [12, 13, 14, 15].flatMap(n => [[n, 93], [n, 0]]));
  await cueButton.selectOption('0');
  await tab(page, 0).click();
  assert.deepEqual(await choices(), ['prefer_ii', 'prefer_iv']);
  await page.evaluate(() => {
    window.stringQA.midi(144, 67, 96);
    window.stringQA.midi(176, 16, 75);
    window.stringQA.midi(128, 67, 0);
  });
  assert.ok(
    await page.evaluate(() =>
      window.stringQA.messages.some((m) => m.kind === 'gate' && m.note === 67 && m.vel === 96)
    )
  );
  // Two overlapping MIDI notes at one pitch should both strike. A lift on
  // either channel only releases the sound once the last note has ended.
  const repeated = await page.evaluate(() => {
    const { midi, messages } = window.stringQA;
    const before = messages.length;
    const gates = () => messages.slice(before).filter((m) => m.kind === 'gate').map((m) => m.vel);
    midi(144, 67, 87);
    midi(144, 67, 105);
    midi(128, 67, 64);
    const firstLift = gates();
    midi(145, 67, 78);
    midi(144, 67, 0);
    const otherChannel = gates();
    midi(129, 67, 64);
    return [firstLift, otherChannel, gates()];
  });
  assert.deepEqual(repeated, [[87, 105], [87, 105, 78], [87, 105, 78, 0]]);
  await page.evaluate(() => {
    for (let i = 0; i < 4; i++) window.stringQA.midi(176, 24 + i, 19 + 21 * i);
  });
  assert.deepEqual(
    await page.evaluate(() =>
      window.stringQA.messages
        .filter((m) => m.kind === 'parameter' && m.i >= 44 && m.i <= 47)
        .slice(-4)
        .map((m) => [m.i, Math.round(127 * m.value)])
    ),
    [
      [44, 19],
      [45, 40],
      [46, 61],
      [47, 82]
    ]
  );
  await page.keyboard.down('KeyA');
  const unplug = await page.evaluate(() => {
    const { midi, connect, messages } = window.stringQA;
    const before = messages.length;
    midi(144, 67, 86);
    midi(144, 67, 92);
    midi(176, 64, 127);
    connect('disconnected');
    return messages.slice(before).map((m) => [m.kind, m.note ?? m.i, m.vel ?? m.value]);
  });
  assert.deepEqual(unplug, [
    ['gate', 67, 86],
    ['gate', 67, 92],
    ['parameter', 52, 1],
    ['gate', 67, 0],
    ['parameter', 52, 0]
  ]);
  await page.keyboard.up('KeyA');
  await page.evaluate(() => window.stringQA.connect('connected'));
  await page.click('#midi');
  const saved = page.waitForEvent('download');
  await page.click('#save');
  const bytes = await readFile(await (await saved).path());
  assert.ok(bytes.toString().includes('deviceVersion="0.62.0d1"'));
  assert.equal((bytes.toString().match(/<Value property=/g) || []).length, 55);
  await page.setInputFiles('#localFile', {
    name: 'My local patch.repatch',
    mimeType: 'application/xml',
    buffer: bytes
  });
  await page.waitForFunction(() =>
    document.querySelector('#patch').selectedOptions[0].text.includes('My local patch')
  );
  await tab(page, 0).click();
  assert.deepEqual(await choices(), ['prefer_ii', 'prefer_iv']);
  // Legacy files store a single step (Auto, IV..I). Step 2 must recall III alone.
  const legacy = bytes.toString()
    .replace(/<Value property="prefer_iv" type="number">[01]<\/Value>/, '<Value property="string_choice" type="number">2</Value>')
    .replace(/<Value property="prefer_(?:iii|ii|i)" type="number">[01]<\/Value>/g, '');
  assert.ok(!legacy.includes('property="prefer_'));
  for (const version of ['0.61.3d1', '0.61.1d1', '0.61.0d1', '0.60.0d1', '0.59.0d1', '0.58.0d1', '0.57.0d2', '0.57.0d1', '0.56.0d1']) {
    const label = 'Patch ' + version;
    await page.setInputFiles('#localFile', {
      name: label + '.repatch',
      mimeType: 'application/xml',
      buffer: Buffer.from(legacy.replace('deviceVersion="0.62.0d1"', 'deviceVersion="' + version + '"'))
    });
    await page.waitForFunction(
      name => document.querySelector('#patch').selectedOptions[0].text.includes(name),
      label
    );
    await tab(page, 0).click();
    assert.deepEqual(await choices(), ['prefer_iii']);
  }
  await page.click('#attributions');
  await page.waitForSelector('#credits[open]');
  await page.keyboard.press('Escape');
  await page.click('#side');
  await page.click('#fold');
  await page.click('#side');
  await page.click('#fold');
  for (const width of [1280, 1024, 768, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 855 });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      'horizontal overflow at ' + width
    );
  }
  await desktop.close();
  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true
  });
  // The shipping scalar module also has to work when SIMD is unavailable.
  await mobile.addInitScript(() => {
    const compile = WebAssembly.compile.bind(WebAssembly);
    let first = true;
    WebAssembly.compile = (...args) => {
      if (first) {
        first = false;
        return Promise.reject(new Error('try scalar'));
      }
      return compile(...args);
    };
  });
  const touch = await load(mobile, false);
  await touch.locator('#rack[data-ready="true"]').waitFor();
  await key(touch, 64).tap();
  await touch.waitForFunction(() => window.stringQA.peaks.every((x) => x > 0.00001));
  assert.equal(await touch.getAttribute('#engine', 'data-renderer'), 'scalar');
  assert.ok(servedPaths.has(scalarPath));
  await tab(touch, 2).tap();
  await fader(touch, 'live').waitFor();
  for (const width of [390, 320]) {
    await touch.setViewportSize({ width, height: 844 });
    const normal = await fader(touch, 'live').boundingBox();
    await touch.tap('#zoom');
    const large = await fader(touch, 'live').boundingBox();
    assert.ok(large.height > normal.height * 1.7);
    for (const id of ['close', 'distant']) {
      const field = await fader(touch, id).boundingBox();
      assert.ok(field.x > 0 && field.x + field.width < width);
    }
    await touch.tap('#panelLeft');
    assert.ok((await touch.locator('#rack').boundingBox()).x >= 0);
    await touch.tap('#panelRight');
    await touch.tap('#zoom');
    assert.ok(await touch.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
  await mobile.close();
  assert.deepEqual(errors, []);
  console.log(
    'Streng passed desktop and touch, SIMD and scalar audio, four mics, Manual Bow, MIDI, patch round trip and narrow screens.'
  );
} finally {
  if (errors.length) console.error(errors);
  await browser?.close();
  server.close();
}
