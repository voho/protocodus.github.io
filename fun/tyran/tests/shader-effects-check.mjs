// The shader path (terrain, fire, bloom, grading) on every sector, forced on for software renderers.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.TYRAN_PLAYWRIGHT || 'playwright');
const url = new URL('?effects=on', process.env.TYRAN_URL || 'http://127.0.0.1:8773/fun/tyran/').href;
const browser = await chromium.launch({ channel: process.env.TYRAN_BROWSER || 'chrome', headless: true });
const errors = [];
async function open(address) {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' || /INVALID_|failed to/i.test(message.text())) errors.push(message.text()); });
  await page.addInitScript(() => {
    let id = 0; const frames = new Map(); window.requestAnimationFrame = fn => { frames.set(++id, fn); return id; }; window.cancelAnimationFrame = i => frames.delete(i);
    let now = 1000; window.frame = (n = 1) => { while (n--) { now += 1000 / 60; const batch = [...frames.values()]; frames.clear(); for (const fn of batch) fn(now); } };
    localStorage.clear(); localStorage.setItem('tyran-muted', 'true');
  });
  await page.goto(address);
  await page.waitForFunction(() => window.tyran && document.body.dataset.ready === 'true', null, { polling: 20 });
  return page;
}
// Mean and spread of the picture, read from a real screenshot of the arena.
async function picture(page) {
  const shot = (await page.screenshot({ type: 'png' })).toString('base64');
  return page.evaluate(async shot => {
    const image = new Image(); image.src = `data:image/png;base64,${shot}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = 80; canvas.height = 60;
    const c = canvas.getContext('2d'); c.drawImage(image, 0, 0, 80, 60);
    const data = c.getImageData(0, 0, 80, 60).data, values = [];
    for (let i = 0; i < data.length; i += 4) values.push((data[i] + data[i + 1] + data[i + 2]) / 3);
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    return { mean, spread: Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length), white: values.filter(value => value > 250).length / values.length };
  }, shot);
}
try {
  const page = await open(url);
  for (let sector = 0; sector < 10; sector++) {
    const status = await page.evaluate(async sector => {
      tyran.launch(sector, null, false); tyran.step(2);
      const { spawnEnemy, killEnemy } = await import('./sim.js'), s = tyran.state;
      s.players[0].hurt = 1e6;
      for (const [type, x] of [[3, .3], [8, .7]]) killEnemy(s, spawnEnemy(s, type, s.width * x, 300));
      tyran.step(.05); frame(8);
      return { ...tyran.renderer, shader: !!tyran.world.ground, bursts: tyran.fx.bursts.length };
    }, sector);
    assert.equal(status.backend, 'webgl2'); assert(status.shader, `sector ${sector + 1} uses shader terrain`);
    assert(status.bursts > 0, 'explosions feed the procedural fire');
    assert.deepEqual(status.errors ?? [], []);
    const { mean, spread, white } = await picture(page);
    assert(mean > 8 && mean < 190 && spread > 5, `sector ${sector + 1} shows terrain (mean ${mean.toFixed(1)}, spread ${spread.toFixed(1)})`);
    assert(white < .05, `sector ${sector + 1}: two explosions do not wash the picture out (${white.toFixed(3)})`);
  }
  // Night dims the terrain but leaves it, and the searchlight, visible.
  const views = [];
  for (const night of [false, true]) {
    await page.evaluate(async night => {
      const { sectorSky } = await import('./campaign.js'); tyran.launch(1, null, false); const s = tyran.state;
      s.salt = 0; while (sectorSky(1, s.salt) !== (night ? 'night' : 'day')) s.salt++;
      s.director.hold = true; s.enemies = []; s.time = 30; frame(6);
    }, night);
    views.push(await picture(page));
  }
  assert(views[1].mean < views[0].mean * .7 && views[1].mean > 8 && views[1].spread > 5, `night ${JSON.stringify(views)}`);
  // A lost context returns with its terrain, not a blank arena.
  await page.evaluate(async () => {
    const gl = [...document.querySelectorAll('canvas')].map(canvas => canvas.getContext('webgl2')).find(Boolean);
    const loss = gl.getExtension('WEBGL_lose_context'); loss.loseContext(); await new Promise(resolve => setTimeout(resolve, 60)); frame(3);
    loss.restoreContext(); await new Promise(resolve => setTimeout(resolve, 200)); frame(10);
  });
  const recovered = await picture(page);
  assert(recovered.mean > 8 && recovered.spread > 5, `the arena returns after a lost context (${JSON.stringify(recovered)})`);
  // The pause setting drops the full-screen passes at once and brings them back.
  await page.evaluate(() => { tyran.pause(); frame(2); });
  for (const full of [false, true]) {
    await page.evaluate(() => { document.querySelector('#pause-graphics-toggle').click(); frame(2); });
    assert.equal(await page.locator('#pause-graphics-toggle').getAttribute('aria-pressed'), String(full));
    assert.equal(await page.evaluate(() => localStorage.getItem('tyran-graphics')), full ? 'full' : 'light');
    await page.evaluate(() => { tyran.pause(); tyran.step(.2); frame(3); });
    const view = await picture(page);
    assert(view.mean > 8 && view.spread > 5, `${full ? 'full' : 'light'} graphics show the arena (${JSON.stringify(view)})`);
    await page.evaluate(() => { tyran.pause(); frame(2); });
  }
  await page.close();

  const plain = await open(url.replace('=on', '=off'));
  assert.equal(await plain.evaluate(() => { tyran.launch(0, null, false); frame(3); return !!tyran.world.ground; }), false, 'the baked path stays available');
  assert.deepEqual(errors, []);
  console.log('PASS shader terrain, fire and grading on all ten sectors, context recovery, and the baked fallback.');
} finally { await browser.close(); }
