// The light and weather pass in a real canvas: lamps appear after dark, nothing concealed gives off light, a paused
// clock holds still, and switching the pass off removes it.
// Run with ASHLINE_PLAYWRIGHT=/path/to/playwright/index.mjs against a local server (ASHLINE_URL).
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.ASHLINE_PLAYWRIGHT || 'playwright');
const browser = await chromium.launch({ channel: process.env.ASHLINE_BROWSER || 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } }), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.ASHLINE_URL || 'http://127.0.0.1:8000/fun/ashline/');
  await page.waitForFunction(() => window.ashline?.booted);
  const checks = await page.evaluate(async () => {
    const { startAssets } = await import('./assets.js'), { createGame, addEntity } = await import('./sim.js'), { Renderer } = await import('./render.js'), { skyAt } = await import('./atmosphere.js');
    await startAssets();
    const world = document.createElement('canvas');
    world.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:480px;z-index:99999'; document.body.append(world);
    document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
    const renderer = new Renderer(world, null), s = createGame('atmosphere-check', 'normal', { environment: 'jungle', races: ['organics', 'aiUnity'] });
    s.terrain.fill(0); s.minerals.fill(0); s.entities = []; s.effects = []; s.sites = [];
    s.visible.forEach(v => v.fill(1)); s.explored.forEach(v => v.fill(1));
    const view = { x: 40, y: 40, zoom: 38, selected: new Set() };
    // Clear weather only: rain would drown the frame differences below.
    const find = test => { for (let t = 90; t < 9000; t += 2) { const sky = skyAt(s, t); if (sky.weather === 'clear' && test(sky)) return t; } };
    const day = find(sky => sky.night === 0 && sky.cloud === .1), night = find(sky => sky.night === 1);
    const render = () => { renderer.draw(s, view); return renderer.ctx.getImageData(0, 0, world.width, world.height).data; };
    const difference = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++; return n; };
    const brightness = data => { let n = 0; for (let i = 0; i < data.length; i += 4) n += data[i] + data[i + 1] + data[i + 2]; return n / data.length / .75 / 3; };
    const result = {};
    s.time = day; const noon = render(), lamplessNoon = brightness(noon);
    s.time = night; const dark = render(); result.day = lamplessNoon; result.night = brightness(dark);
    result.paused = difference(dark, render());
    addEntity(s, 0, 'unit', 'tank', 40, 40); const lit = render();
    const ahead = data => { const p = renderer.worldToScreen(42.4, 40, view), i = (Math.round(p.y * renderer.dpr) * world.width + Math.round(p.x * renderer.dpr)) * 4; return data[i] + data[i + 1] + data[i + 2]; };
    result.headlight = ahead(lit) - ahead(dark);
    // A concealed vehicle keeps its lights to itself.
    s.entities = []; for (let y = 34; y < 46; y++) for (let x = 34; x < 46; x++) s.visible[0][y * s.width + x] = 0;
    const fog = render(); addEntity(s, 1, 'unit', 'unityTank', 40, 40); addEntity(s, 1, 'building', 'unityReactor', 41, 41);
    s.effects = [{ type: 'shot', weapon: 'tank', x: 40, y: 40, tx: 41, ty: 40, life: .1, maxLife: .13, team: 1 }];
    result.concealed = difference(fog, render()); s.effects = []; s.entities = []; s.visible[0].fill(1);
    view.atmosphere = false; const off = render(); s.time = day; result.off = brightness(off); result.offSteady = Math.abs(brightness(render()) - brightness(off));
    return result;
  });
  assert(checks.night < checks.day * .8 && checks.night > checks.day * .4, `Night is darker but readable (${JSON.stringify(checks)})`);
  assert.equal(checks.paused, 0, 'One clock draws one frame');
  assert(checks.headlight > 15, `A tank lights the ground ahead after dark (${checks.headlight})`);
  assert.equal(checks.concealed, 0, 'Concealed forces give off no light');
  assert(checks.offSteady < 1, 'Without the sky pass the hour does not change the light');
  assert.deepEqual(errors, []);
  console.log('Atmosphere checks passed', JSON.stringify(checks));
} finally { await browser.close(); }
