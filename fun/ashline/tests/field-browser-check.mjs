// Field command in the running game: the support panel, its keys and targeting, relays on the battlefield and the
// tactical map, and what fog keeps from the player.
// Run with ASHLINE_PLAYWRIGHT=/path/to/playwright/index.mjs against a local server (ASHLINE_URL).
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { prepareSkirmish } from './setup-fixture.mjs';
const { chromium } = await import(process.env.ASHLINE_PLAYWRIGHT || 'playwright');
const out = process.env.ASHLINE_QA || '/tmp/ashline-field-qa'; mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: process.env.ASHLINE_BROWSER || 'chrome', headless: true });
const open = async options => {
  const page = await browser.newPage(options), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.ASHLINE_URL || 'http://127.0.0.1:8000/fun/ashline/');
  await page.waitForFunction(() => window.ashline?.booted);
  await page.locator('#map-size').selectOption('standard'); await prepareSkirmish(page); await page.locator('#seed').fill('FIELD-UI');
  await page.locator('#deploy').click(); await page.waitForFunction(() => ashline.state && !ashline.loading && !ashline.paused, null, { timeout: 60000 });
  await page.evaluate(() => { ashline.state.aiTeams = []; });
  return { page, errors };
};
try {
  const { page, errors } = await open({ viewport: { width: 1280, height: 800 } });
  assert(await page.locator('#support').isVisible(), 'A skirmish shows the support panel');
  assert.match(await page.locator('#support-relays').textContent(), /0\/5/);
  await page.evaluate(() => { ashline.state.field.teams[0].authority = 0; });
  await page.keyboard.press('z');
  assert(await page.locator('#order-hint').isHidden(), 'A call without authority does not open targeting');
  assert.match(await page.locator('#notifications').textContent(), /Needs 20 command authority/);
  const charge = () => page.evaluate(() => { ashline.state.field.teams[0].authority = 100; ashline.state.field.teams[0].ready = {}; });
  await charge(); await page.waitForFunction(() => document.querySelector('#support-strike').getAttribute('aria-disabled') === 'false');
  await page.keyboard.press('z'); assert(await page.locator('#order-hint').isVisible());
  assert(await page.locator('#support-sweep').evaluate(e => e.classList.contains('active')));
  await page.keyboard.press('Escape'); assert(await page.locator('#order-hint').isHidden(), 'Escape cancels targeting');
  assert.equal(await page.evaluate(() => Math.round(ashline.state.field.teams[0].authority)), 100);
  // The tactical map takes the target, here far under fog.
  await page.locator('#support-sweep').click(); const map = await page.locator('#minimap').boundingBox();
  await page.mouse.click(map.x + map.width * .8, map.y + map.height * .8);
  assert(await page.evaluate(() => ashline.state.reveals?.some(r => r.source === 'sweep' && r.team === 0)), 'A sweep lands where the map was clicked');
  await charge(); await page.keyboard.press('v'); await page.mouse.click(640, 250);
  await page.keyboard.press('c'); await page.mouse.click(640, 300);
  await page.waitForFunction(() => ashline.state.field.calls.length === 2);
  await page.screenshot({ path: `${out}/calls.png` });
  await page.waitForFunction(() => ashline.state.events.some(e => e.kind === 'support' && e.status === 'landed'), null, { timeout: 30000 });
  // A relay in view changes hands; one under fog keeps the look the player remembers, to the pixel.
  const fog = await page.evaluate(() => {
    const s = ashline.state, { renderer } = ashline, view = { ...ashline.view, atmosphere: false }, r = s.field.relays.at(-1);
    s.time += 60; renderer.reducedMotion = { matches: true };
    view.x = r.x; view.y = r.y; s.explored[0].fill(1); s.visible[0].fill(0); r.known[0] = null;
    const shot = () => { renderer.draw(s, view); renderer.drawMinimap(s, view, () => false); return [renderer.canvas ?? renderer.ctx.canvas, renderer.minimap].map(c => c.toDataURL()).join(); };
    shot(); const before = shot(); Object.assign(r, { owner: 1, side: 1, progress: .7 });
    s.field.calls.push({ id: 'strike', team: 1, x: r.x + 1, y: r.y, from: s.time, at: s.time + 4 });
    const hidden = shot() === before; s.visible[0].fill(1); const lit = shot(); s.field.calls = []; r.known[0] = 1;
    return { hidden, shown: lit !== before && shot() !== lit };
  });
  assert(fog.hidden, 'A rival capture and a rival strike under fog draw nothing'); assert(fog.shown, 'and both show in vision');
  assert.deepEqual(errors, []); await page.close();

  const phone = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const boxes = await phone.page.locator('.support-calls button').evaluateAll(list => list.map(e => { const b = e.getBoundingClientRect(); return [b.width, b.height]; }));
  assert(boxes.length === 4 && boxes.every(([w, h]) => w >= 40 && h >= 40), 'Support buttons are touch-sized on phones');
  await phone.page.screenshot({ path: `${out}/phone.png` }); assert.deepEqual(phone.errors, []);
  console.log('Field command browser check passed: panel, keys, map targeting, fogged relays and strikes, phone layout.');
} finally { await browser.close(); }
