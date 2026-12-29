// Exercise the public controls, including exact shot charges, seeded retries and the full-window projection.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { stat, readFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { checkFortressAudio } from './audio-check.mjs';
import { checkOrcArt } from './orc-art-check.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const types = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
};
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    let file = resolve(root, '.' + pathname);
    if (!file.startsWith(resolve(root) + sep)) throw new Error('path');
    if ((await stat(file)).isDirectory()) file = resolve(file, 'index.html');
    response.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
    response.end(await readFile(file));
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch(
    process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
  );
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await page.addInitScript(() => { window.protocodusAnalyticsConfig = { debug: true, transport: 'gtm', tagManagerId: '' }; });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.url().startsWith(origin) && response.status() >= 400) errors.push(response.url());
  });
  const oldLink = '/fun/fortress/#1/7/4/2/1/3';
  await page.goto(origin + oldLink);
  const spent = page.locator('#spent');
  const battlefield = page.locator('#battlefield');
  const sound = page.locator('#sound-button');
  const player = page.locator('#soundtrack');
  const gameToggle = page.getByRole('button', { name: 'Game menu' });
  async function gameOption(button) {
    if (await page.locator('#game-options').isHidden()) await gameToggle.click();
    await page.locator(button).click();
    if (await page.locator('#game-options').isVisible() && await page.locator('dialog[open]').count() === 0) await gameToggle.click();
  }
  async function switchFortress(button) {
    await page.locator(button).click();
    await page.locator('main[aria-busy="true"]').waitFor({ state: 'detached' });
  }
  async function prepared() {
    await page.locator('#preflight').waitFor({ state: 'hidden' });
  }
  await prepared();
  assert.match(page.url(), /#small\/7$/);
  assert.deepEqual(await page.locator('#fort-size option').allTextContents(), ['Small', 'Medium', 'Large']);
  const style = page.getByRole('combobox', { name: 'Fortress style' });
  const styles = ['random', 'linked-towers', 'gatehouse', 'pillar-hall', 'stair-tower', 'curtain-keep', 'spire', 'citadel'];
  assert.deepEqual(await page.locator('#fort-style option').evaluateAll((options) => options.map((o) => o.value)), styles);
  assert.equal(await page.locator('#fort-style').inputValue(), 'random', 'An existing seed opens with random generation selected');
  assert.equal(await sound.getAttribute('aria-pressed'), 'true');
  assert.ok(await page.locator('#game-options').isHidden());
  assert.ok(await page.locator('#siege-console').isVisible());
  assert.ok(await player.evaluate((p) => p.paused));
  assert.deepEqual(await battlefield.boundingBox(), { x: 0, y: 0, width: 1440, height: 900 });
  await gameToggle.focus();
  await page.keyboard.press('Enter');
  assert.equal(await gameToggle.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Tab');
  assert.ok(await page.locator('#game-options').evaluate((menu) => menu.contains(document.activeElement)));
  await page.keyboard.press('Escape');
  assert.ok(await gameToggle.evaluate((button) => button === document.activeElement));
  assert.equal(await gameToggle.getAttribute('aria-expanded'), 'false');

  function fieldProjection() {
    return battlefield.evaluate(async (canvas) => {
      await new Promise(requestAnimationFrame);
      const { a, d, e, f } = canvas.getContext('2d').getTransform();
      return [a, d, e, f];
    });
  }
  const reference = await page.evaluateHandle(async () => {
    const { FortressSimulation } = await import('./simulation.js');
    return new FortressSimulation('small', 7, 1);
  });
  async function aimAtReachablePoint(angle, power, range, side = 'left') {
    const target = await reference.evaluate((sim, { angle, power, range, side }) => {
      sim.selectSide(side);
      const x = sim.release.x + (side === 'left' ? range : -range);
      return { x, y: sim.heightAt('small-stone', angle, power, x) };
    }, { angle, power, range, side });
    const point = await battlefield.evaluate((canvas, target) => {
      const pixel = new DOMPoint(target.x, target.y).matrixTransform(canvas.getContext('2d').getTransform());
      const rect = canvas.getBoundingClientRect();
      return { x: rect.x + pixel.x * rect.width / canvas.width, y: rect.y + pixel.y * rect.height / canvas.height };
    }, target);
    await page.mouse.move(point.x, point.y);
    assert.equal(await battlefield.getAttribute('data-side'), side);
    const controls = { angle: Number(await page.locator('#angle').inputValue()), power: Number(await page.locator('#power').inputValue()) };
    const miss = await reference.evaluate((sim, { target, controls }) =>
      Math.abs(sim.heightAt('small-stone', controls.angle, controls.power, target.x) - target.y), { target, controls });
    assert.ok(miss < 3, `The ${side} crew’s launch passes through the pointer (miss ${miss.toFixed(2)} world units)`);
  }
  await aimAtReachablePoint(32, 70, 190);
  const startingView = await fieldProjection();
  await aimAtReachablePoint(32, 70, 190, 'right');
  await page.waitForFunction(() => document.querySelector('#aim-hint').dataset.side === 'right');
  assert.deepEqual(await fieldProjection(), startingView, 'Switching crews by mouse preserves the overview');
  assert.ok((await page.locator('#aim-hint').boundingBox()).x > 720, 'The mouse firing hint follows the right crew');
  await aimAtReachablePoint(32, 80, 280);
  await aimAtReachablePoint(52, 80, 320);
  const hint = page.locator('#aim-hint');
  await page.waitForFunction(() => document.querySelector('#aim-hint').dataset.side === 'left');
  assert.ok((await hint.boundingBox()).x < 320, 'The mouse firing hint returns to the left crew');
  assert.equal(await hint.textContent(), 'Click to fire');
  await page.locator('#angle').fill('52');
  await page.locator('#power').fill('80');
  await page.locator('#angle').focus();
  await page.keyboard.press('ArrowLeft');
  assert.deepEqual([await page.locator('#angle').inputValue(), await page.locator('#power').inputValue()], ['51', '80']);
  assert.ok(await page.locator('#angle').evaluate(input => input === document.activeElement));
  await page.keyboard.press('ArrowRight');
  await battlefield.focus();
  await page.keyboard.press('ArrowLeft');
  assert.deepEqual([await page.locator('#angle').inputValue(), await page.locator('#power').inputValue()], ['52', '79']);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  assert.deepEqual([await page.locator('#angle').inputValue(), await page.locator('#power').inputValue()], ['52', '80']);
  assert.match(await hint.textContent(), /← → Power.*↑ ↓ Angle.*Space to fire/);
  for (const physical of [true, false]) {
    for (const [i, key] of Array.from('+ěščřžýáí').entries()) {
      const code = physical ? 'Digit' + (i + 1) : 'Unidentified';
      await battlefield.dispatchEvent('keydown', { key, code, bubbles: true });
      assert.equal(await page.locator('.ammo').nth(i).getAttribute('aria-pressed'), 'true');
    }
  }
  await page.keyboard.press('Numpad2');
  assert.equal(await page.locator('.ammo').nth(1).getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('1');
  assert.equal(await spent.textContent(), '0', 'Ammunition shortcuts select without firing');
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.match(await hint.textContent(), /Space to fire/);
  await aimAtReachablePoint(47, 70, 260);
  assert.equal(await hint.textContent(), 'Click to fire');
  await gameOption('#zoom-in');
  await page.waitForFunction(() => document.getElementById('zoom-fit').textContent === '135%');
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await aimAtReachablePoint(32, 70, 190);
  const manualView = await fieldProjection();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.keyboard.press('d');
  assert.equal(await battlefield.getAttribute('data-side'), 'right');
  const afterCrewChange = await fieldProjection();
  assert.ok(Math.abs(afterCrewChange[0] - manualView[0]) < 0.15 &&
    Math.abs(afterCrewChange[2] - manualView[2]) < 90, 'Switching crews avoids a sudden pan or zoom');
  await page.mouse.move(350, 420);
  assert.equal(await battlefield.getAttribute('data-side'), 'left');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gameOption('#zoom-fit');

  // The rest of this siege, its soundtrack and fresh forts in other realms must
  // work from the prepared session even with the network completely disconnected.
  const requests = [];
  page.on('request', (r) => {
    if (r.url().startsWith(origin + '/fun/fortress/')) requests.push(r.url());
  });
  await page.locator('body[data-loaded]').waitFor();
  await page.context().setOffline(true);
  await page.keyboard.press('1');
  await page.waitForFunction(() => document.querySelector('audio').currentTime > 0.05);
  const trackURLs = new Set();
  for (let i = 0; i < 3; i++) {
    const src = await player.evaluate((p) => p.currentSrc);
    assert.match(src, /^blob:/);
    trackURLs.add(src);
    const duration = await player.evaluate((p) => p.duration);
    assert.ok(duration > 160 && duration < 190);
    await player.evaluate((p) => {
      p.currentTime = p.duration - 0.09;
    });
    await page.waitForFunction((old) => {
      const p = document.querySelector('audio');
      return p.currentSrc !== old && p.currentTime > 0.02;
    }, src);
  }
  assert.equal(trackURLs.size, 3);
  await gameOption('#help-button');
  assert.ok(await player.evaluate((p) => p.paused));
  await page.locator('#close-dialog').click();
  await page.waitForFunction(() => !document.querySelector('audio').paused);
  await gameOption('#sound-button');
  assert.equal(await sound.getAttribute('aria-pressed'), 'false');
  assert.ok(await player.evaluate((p) => p.paused));
  await battlefield.click({ position: { x: 850, y: 470 } });
  assert.equal(await spent.textContent(), '10', 'One click fires one small stone');
  await page.locator('#fire-button').click();
  assert.equal(await spent.textContent(), '20');
  await switchFortress('#restart-button');
  assert.match(page.url(), /#small\/7$/);
  assert.equal(await spent.textContent(), '0');

  await page.keyboard.press('6');
  await battlefield.click({ position: { x: 800, y: 450 } });
  assert.equal(await spent.textContent(), '90', 'One click launches one siege bomb');
  await page.getByRole('button', { name: 'Detonate bomb' }).waitFor();
  assert.equal(await hint.textContent(), 'Click to detonate');
  await page.mouse.move(510, 360);
  assert.equal(await battlefield.getAttribute('data-side'), 'right', 'Crossing the field keeps the launching crew active');
  assert.equal(await hint.textContent(), 'Click to detonate');
  await page.keyboard.press('KeyA');
  await page.keyboard.press('1');
  assert.equal(await battlefield.getAttribute('data-side'), 'right');
  assert.match(await hint.textContent(), /Space to detonate/);
  await battlefield.click({ position: { x: 510, y: 360 } });
  assert.equal(await spent.textContent(), '90', 'The next field click detonates and consumes no ammunition');
  assert.equal(await page.getByRole('button', { name: 'Detonate bomb' }).count(), 0);
  await page.keyboard.press('7');
  await battlefield.click({ position: { x: 510, y: 360 } });
  assert.equal(await spent.textContent(), '200', 'The following click can launch from the opposite crew');
  assert.equal(await battlefield.getAttribute('data-side'), 'left');
  const implode = page.getByRole('button', { name: 'Activate implosion' });
  await implode.waitFor();
  await page.mouse.move(920, 360);
  assert.equal(await battlefield.getAttribute('data-side'), 'left');
  assert.equal(await hint.textContent(), 'Click to implode');
  await page.keyboard.press('KeyD');
  assert.equal(await battlefield.getAttribute('data-side'), 'left');
  await page.keyboard.press('6');
  assert.match(await hint.textContent(), /Space to implode/);
  await battlefield.click({ position: { x: 920, y: 360 } });
  assert.equal(await spent.textContent(), '200', 'An opposite-half click activates the airborne Magic bomb for free');
  assert.equal(await implode.count(), 0);
  await page.keyboard.press('KeyD');
  assert.equal(await battlefield.getAttribute('data-side'), 'right');

  await switchFortress('#restart-button');
  await page.keyboard.press('7');
  await page.keyboard.press('Space');
  await implode.waitFor();
  await page.keyboard.press('KeyD');
  await page.keyboard.press('Space');
  assert.equal(await implode.count(), 0);
  assert.equal(await spent.textContent(), '110', 'Space activates the last launch');
  await page.keyboard.press('KeyD');
  await page.keyboard.press('6');
  await page.locator('#fire-button').click();
  await page.getByRole('button', { name: 'Detonate bomb' }).click();
  assert.equal(await spent.textContent(), '200', 'The Fire control activates the charge even during reload');
  assert.equal(await page.getByRole('button', { name: 'Detonate bomb' }).count(), 0);
  await switchFortress('#restart-button');
  const fireball = page.getByRole('button', { name: 'Fireball, 45 gold' });
  assert.equal(await page.locator('.ammo').count(), 9);
  await page.keyboard.press('5');
  assert.equal(await fireball.getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Space');
  assert.equal(await spent.textContent(), '45');
  await switchFortress('#restart-button');

  const size = page.getByRole('combobox', { name: 'Fortress size' });
  for (const choice of ['medium', 'large', 'small']) {
    await size.selectOption(choice);
    await page.waitForFunction((choice) => location.hash.startsWith('#' + choice + '/'), choice);
    assert.match(new URL(page.url()).hash, /^#\w+\/[a-z0-9]+\/v4$/);
    assert.equal(await style.inputValue(), 'random', 'Size changes keep Random selected');
    assert.equal(await spent.textContent(), '0');
    const first = page.url();
    await switchFortress('#new-button');
    assert.notEqual(page.url(), first);
    const second = page.url();
    await switchFortress('#restart-button');
    assert.equal(page.url(), second);
  }
  await style.selectOption('linked-towers');
  await page.waitForFunction(() => /^#small\/[a-z0-9]+\/v4\/linked-towers$/.test(location.hash));
  const linked = page.url();
  assert.match(await page.locator('#construction-material').textContent(), /^(Mostly (wood|stone|steel|glass)|Mixed materials)$/);
  await switchFortress('#restart-button');
  assert.equal(page.url(), linked, 'A retry restores the chosen architecture and seed');
  await switchFortress('#new-button');
  assert.notEqual(page.url(), linked);
  assert.match(new URL(page.url()).hash, /^#small\/[a-z0-9]+\/v4\/linked-towers$/);
  await size.selectOption('medium');
  await page.waitForFunction(() => /^#medium\/[a-z0-9]+\/v4\/linked-towers$/.test(location.hash));
  await page.evaluate(() => { location.hash = 'medium/6/v2/spire'; });
  await page.waitForFunction(() => document.querySelector('#fort-style').value === 'spire' &&
    !document.querySelector('main[aria-busy]'));
  assert.equal(await page.locator('#construction').evaluate((row) => row.hidden), true);
  await style.selectOption('random');
  await page.waitForFunction(() => /^#medium\/[a-z0-9]+\/v4$/.test(location.hash));

  // A late idle slice from a superseded size must never replace the requested seed.
  await size.selectOption('large');
  await page.evaluate(() => { location.hash = 'medium/6'; });
  await page.waitForFunction(() => location.hash === '#medium/6' && document.querySelector('#fort-size').value === 'medium' &&
    document.querySelector('#fort-style').value === 'random' && !document.querySelector('main[aria-busy]'));
  for (const [seed, weather] of [['e', 'storm'], ['9', 'snow'], ['b', 'rain']]) {
    await page.evaluate((seed) => { location.hash = 'large/' + seed; }, seed);
    await page.waitForFunction((weather) =>
      document.body.dataset.weather === weather && document.querySelector('#weather-label').textContent === weather &&
      !document.querySelector('main[aria-busy]'), weather);
  }
  // A sentry on this seed intercepts the right crew's first Siege bomb during flight.
  await page.evaluate(() => { location.hash = 'medium/1/v3'; });
  await page.waitForFunction(() => document.querySelector('#fort-size').value === 'medium' &&
    !document.querySelector('main[aria-busy]'));
  await page.mouse.move(510, 360);
  await page.keyboard.press('KeyD');
  await page.keyboard.press('6');
  await page.locator('#angle').fill('40');
  await page.locator('#power').fill('80');
  await page.keyboard.press('Space');
  const detonate = page.getByRole('button', { name: 'Detonate bomb' });
  await detonate.waitFor();
  await page.mouse.down();
  await detonate.waitFor({ state: 'hidden', timeout: 5000 });
  await page.mouse.up();
  assert.equal(await spent.textContent(), '90', 'An interception during a detonation click consumes that click');
  await page.keyboard.press('1');
  await battlefield.click({ position: { x: 510, y: 360 } });
  assert.equal(await battlefield.getAttribute('data-side'), 'left');
  assert.equal(await spent.textContent(), '100', 'The other catapult is available after the interception');
  assert.deepEqual(
    requests,
    [],
    'No game asset requests during play, soundtrack changes, or fortress generation',
  );
  await page.context().setOffline(false);
  await page.reload();
  await prepared();
  assert.equal(await sound.getAttribute('aria-pressed'), 'false', 'Mute survives a reload');
  await page.keyboard.press('1');
  assert.ok(await player.evaluate((p) => p.paused), 'A gameplay gesture respects stored mute');
  await gameOption('#sound-button');
  await page.waitForFunction(() => !document.querySelector('audio').paused);
  await page.evaluate(() => {
    location.hash = 'small/1';
  });
  await page.waitForFunction(() =>
    document.querySelector('#fort-size').value === 'small' && !document.querySelector('main[aria-busy]') &&
      document.querySelector('#wind-label').textContent.includes('Strong headwind'),
  );
  // A low shot through the keep sets off its powder stores and clears the garrison.
  async function clearSmallKeep() {
    await page.keyboard.press('a');
    await page.keyboard.press('4');
    await page.locator('#angle').fill('30');
    await page.locator('#power').fill('94');
    await page.locator('#fire-button').click();
    await page.getByRole('heading', { name: /has fallen/i }).waitFor({ timeout: 16000 });
  }
  const attempts = () => page.evaluate(() => window.dataLayer.filter(row =>
    ['protocodus.game_start', 'protocodus.game_end'].includes(row.event)));
  const previous = (await attempts()).length;
  await clearSmallKeep();
  const siege = (await attempts()).slice(previous);
  assert.deepEqual(siege.map(row => row.event), ['protocodus.game_start', 'protocodus.game_end']);
  assert.ok(siege.every(row => row.analytics.game_name === 'fortress'));
  assert.equal(siege[1].analytics.result, 'win');
  const victoryTrack = await player.evaluate((p) => {
    if (p.paused) throw new Error('The soundtrack stopped at victory');
    p.currentTime = p.duration - 0.09;
    return p.currentSrc;
  });
  await page.waitForFunction((previous) => {
    const p = document.querySelector('audio');
    return !p.paused && p.currentSrc !== previous && p.currentTime > 0.02;
  }, victoryTrack);
  const nextTrack = await player.evaluate((p) => p.currentSrc);
  const winningCost = +(await spent.textContent());
  assert.equal(winningCost, 60);
  const report = page.locator('#victory-report');
  assert.equal(await report.locator('#victory-cost').textContent(), winningCost + ' gold');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await report.getByRole('button', { name: 'Copy challenge' }).click();
  await report.getByRole('button', { name: 'Copied' }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()),
    `I took this fort for ${winningCost} gold. Can you do it for less? ${page.url()}`);
  assert.ok(await report.isVisible());
  assert.ok((await report.boundingBox()).y < 160);
  for (const name of ['New fortress', 'Try cheaper']) {
    const action = report.getByRole('button', { name });
    assert.ok(await action.isVisible());
    assert.ok(await action.evaluate((button) => {
      const r = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }), 'The victory actions accept clicks beside the report');
  }
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await page.keyboard.press('6');
  await page.keyboard.press('Space');
  assert.equal(+(await spent.textContent()), winningCost + 90);
  await page.getByRole('button', {name: 'Detonate bomb'}).waitFor();
  await battlefield.click({ position: { x: 620, y: 440 } });
  assert.equal(await report.locator('#victory-cost').textContent(), winningCost + ' gold');
  assert.ok(await report.isVisible(), 'Further demolition leaves the victory report visible');
  await page.getByRole('button', {name: 'Dismiss victory report'}).click();
  assert.ok(await report.isHidden());

  assert.match(await page.locator('#orcs').textContent(), /^0 \/ /);
  await switchFortress('#restart-button');
  assert.deepEqual(await player.evaluate((p) => [p.currentSrc, p.paused]), [nextTrack, false]);
  assert.match(await page.locator('#objective').textContent(), new RegExp('Best siege.*' + winningCost));
  await clearSmallKeep();
  await report.getByRole('button', { name: 'Watch again' }).click();
  const ending = page.getByRole('button', { name: 'End replay' });
  await ending.waitFor();
  await page.keyboard.press('Space');
  await ending.waitFor({ state: 'hidden', timeout: 30000 });
  assert.equal(+(await spent.textContent()), winningCost, 'The replay wins with the same shot, and takes no orders');
  assert.ok(await report.isVisible(), 'The report returns after the replay');
  await switchFortress('#victory-retry');
  assert.match(page.url(), /#small\/1$/);
  assert.equal(await spent.textContent(), '0');
  assert.match(await page.locator('#objective').textContent(), new RegExp('Best siege.*' + winningCost));
  await clearSmallKeep();
  await switchFortress('#victory-new');
  assert.doesNotMatch(page.url(), /#small\/1$/);
  assert.deepEqual(await player.evaluate((p) => [p.currentSrc, p.paused]), [nextTrack, false]);
  await page.evaluate(() => {
    location.hash = 'small/1';
  });
  await page.waitForFunction(
    () =>
      location.hash === '#small/1' && document.querySelector('#objective').textContent.includes('Best siege'),
  );
  await page.reload();
  await prepared();
  assert.match(await page.locator('#objective').textContent(), new RegExp('Best siege.*' + winningCost));
  await switchFortress('#new-button');
  assert.doesNotMatch(page.url(), /#small\/1$/);
  assert.doesNotMatch(await page.locator('#objective').textContent(), /Best siege/);

  await gameOption('#zoom-in');
  assert.equal(await page.locator('#zoom-fit').textContent(), '135%');
  await gameOption('#zoom-fit');
  await page.locator('#fold-controls').click();
  assert.equal(await page.locator('#siege-console').isVisible(), false);
  assert.equal(await hint.isVisible(), true);
  assert.equal(await hint.textContent(), 'Click to fire');
  await page.locator('#fold-controls').click();
  for (const [width, height] of [
    [320, 700],
    [390, 844],
    [620, 900],
    [812, 375],
    [3840, 2160],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(
      ([w, h]) => {
        const field = document.getElementById('battlefield');
        // A slow machine may draw with fewer pixels, always in the window's shape.
        return field.width >= w * 0.6 && field.width <= w && Math.abs(field.width * h - field.height * w) <= w + h;
      },
      [width, height],
    );
    assert.deepEqual(await battlefield.boundingBox(), { x: 0, y: 0, width, height });
    assert.ok(await battlefield.evaluate(async (canvas) => {
      const { WORLD } = await import('./simulation.js');
      const transform = canvas.getContext('2d').getTransform();
      const left = new DOMPoint(WORLD.release.x - 136, WORLD.ground).matrixTransform(transform);
      const right = new DOMPoint(WORLD.rightRelease.x + 136, WORLD.ground).matrixTransform(transform);
      return left.x >= 0 && right.x <= canvas.width && left.y > 0 && left.y < canvas.height;
    }), 'The overview includes both catapult crews');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    const hud = page.locator('#hud');
    const panels = hud.locator('#game-menu, #siege-menu');
    assert.equal(await panels.count(), 2);
    assert.ok(await hud.evaluate((header) => {
      const r = header.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= Math.max(150, innerHeight * 0.39);
    }), 'The game and firing controls leave the battlefield below the compact top HUD');
    assert.ok(await unobstructed(hud.locator('select, button, input')), 'Every visible tactical control has a reachable hit target');
    const [sizeRect, styleRect] = await Promise.all([size.boundingBox(), style.boundingBox()]);
    assert.ok(sizeRect.x + sizeRect.width <= styleRect.x + 1 && Math.abs(sizeRect.y - styleRect.y) <= 5,
      'The style choice is alongside the size at every screen width');
    assert.ok(await battlefield.evaluate((canvas) => [0.1, 0.5, 0.9].every((x) =>
      document.elementFromPoint(innerWidth * x, innerHeight - 8) === canvas)),
      'The bottom of the field remains playable from either crew');
    await gameToggle.click();
    assert.ok(await unobstructed(page.locator('#game-options').locator('button, a')),
      'Game options fit on screen and accept pointer input');
    await gameToggle.click();
    if (width === 3840) {
      await page.waitForFunction(() => document.getElementById('scenery').naturalWidth === 3840);
      assert.equal(await page.locator('#panorama').evaluate((c) => c.height), 2160);
    }
  }
  assert.deepEqual(errors, []);
  await checkFortressAudio(page);
  await checkOrcArt(page);
  await checkAimGuide(page);
  await checkOpenBay(page);
  await checkFallenTorch(page);
  await checkFlankTerrain(page);
  await checkDeepSnowCuts(page);
  await checkFireTransitions(page);
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await phone.goto(origin + '/fun/fortress/#large/6/v2/pillar-hall');
  await phone.locator('#preflight').waitFor({ state: 'hidden' });
  assert.equal(await phone.getByRole('combobox', { name: 'Fortress style' }).inputValue(), 'pillar-hall',
    'A shared style link restores the selected architecture on a fresh device');
  // The page ships with the mouse wording. The first rendered frame replaces it.
  await phone.locator('#aim-hint').filter({ hasText: 'Tap to fire' }).waitFor();
  const finger = (id, x) => ({ id, x, y: 450 });
  const touch = await phone.context().newCDPSession(phone);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger(1, 150), finger(2, 230)] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [finger(1, 125), finger(2, 256)] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await phone.waitForFunction(() => parseInt(document.querySelector('#zoom-fit').textContent) > 100);
  assert.equal(await phone.locator('#spent').textContent(), '0', 'pinching to inspect the keep never fires');
  await phone.locator('#game-toggle').tap();
  await phone.locator('#zoom-fit').tap();
  await phone.locator('#game-toggle').tap();
  await phone.getByRole('button', { name: 'Siege bomb, 90 gold' }).tap();
  await phone.touchscreen.tap(240, 320);
  await phone.getByRole('button', { name: 'Detonate bomb' }).waitFor();
  await phone.waitForFunction(() => document.querySelector('#aim-hint').dataset.side === 'right');
  assert.equal(await phone.locator('#aim-hint').textContent(), 'Tap to detonate');
  assert.equal(await phone.locator('#spent').textContent(), '90');
  await phone.touchscreen.tap(145, 320);
  assert.equal(await phone.locator('#spent').textContent(), '90', 'An opposite-half tap activates the armed charge');
  assert.equal(await phone.getByRole('button', { name: 'Detonate bomb' }).count(), 0);
  await phone.touchscreen.tap(145, 320);
  assert.equal(await phone.locator('#spent').textContent(), '180', 'The following tap can use the loaded left crew');
  assert.equal(await phone.locator('#battlefield').getAttribute('data-side'), 'left');
  await phone.touchscreen.tap(220, 320);
  assert.equal(await phone.getByRole('button', { name: 'Detonate bomb' }).count(), 0);
  assert.equal(await phone.locator('#spent').textContent(), '180');
  await phone.close();
  await checkCampaign(browser, errors);
  console.log(
    'Fortress browser checks passed: compact top menus, style selection and seeded retries, pointer trajectories, stereo audio, offline play, volleys, mobile and native 4K.',
  );
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}

async function checkCampaign(browser, errors) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  page.on('pageerror', (error) => errors.push(error.message));
  const ready = () => page.locator('#preflight').waitFor({ state: 'hidden' });
  const settled = () => page.waitForFunction(() => !document.querySelector('main[aria-busy]'));
  const url = origin + '/fun/fortress/';
  await page.goto(url);
  await ready();
  assert.match(page.url(), /#march\/1$/, 'A first visit starts the campaign without a menu');
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.equal(await page.locator('.ammo:visible').count(), 2, 'The crew starts with two kinds of stone');
  await page.keyboard.press('7');
  assert.equal(await page.locator('.ammo').first().getAttribute('aria-pressed'), 'true', 'A shot not yet learned cannot be chosen');
  assert.match(await page.locator('#spent').textContent(), /^0 \/ \d+$/);
  assert.ok(await page.locator('.setup').isHidden() && await page.locator('#new-button').isHidden());

  // Play on until the first siege is won, as a careless player might.
  await page.keyboard.press('2');
  const next = page.getByRole('button', { name: 'Next siege' });
  const aims = await page.evaluate(async () => {
    const { FortressSimulation } = await import('./simulation.js');
    const { SIEGES, siegeRules } = await import('./campaign.js');
    const { size, seed, style } = SIEGES[0];
    return [...new FortressSimulation(size, seed, 4, style, siegeRules(SIEGES[0])).guards].map(({ x, y }) => ({ x, y }));
  });
  await playOut(page, aims);
  const won = await next.isVisible();
  if (won) {
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('fortress.v1.march')));
    assert.ok(saved.stars[1] >= 1 && saved.best[1] > 0, 'A win is saved with its stars and its cost');
    await next.click();
    await settled();
    assert.match(page.url(), /#march\/2$/);
  } else {
    await page.getByRole('button', { name: 'Try again' }).click();
    await settled();
    assert.match(page.url(), /#march\/1$/);
  }

  await page.evaluate(() => localStorage.setItem('fortress.v1.march',
    JSON.stringify({ stars: { 1: 3, 2: 3, 3: 1 }, best: { 1: 60 }, bought: {} })));
  await page.goto(url + '?map');
  await ready();
  const map = page.getByRole('dialog', { name: 'The Iron March' });
  assert.ok(await map.isVisible(), 'A returning player chooses from the map');
  assert.equal(await map.locator('#stars-won').textContent(), '7 / 75');
  assert.equal(await map.locator('.camp:enabled').count(), 4, 'Won sieges and the next one are open');
  await map.getByRole('button', { name: 'Workshop' }).click();
  await map.locator('[data-upgrade="purse"]').click();
  assert.equal(await map.locator('#workshop header b').textContent(), '4');
  assert.ok(await map.locator('[data-upgrade="purse"]').isDisabled(), 'The next level costs more than the stars left');
  await map.getByRole('button', { name: 'Workshop' }).click();
  await map.getByRole('button', { name: /^Siege 1, Harvest Gate/ }).click();
  await map.getByRole('button', { name: 'Begin siege' }).click();
  await map.waitFor({ state: 'hidden' });
  await settled();
  const { chest } = await page.evaluate(async () => (await import('./campaign.js')).SIEGES[0]);
  assert.equal(await page.locator('#spent').textContent(), '0 / ' + 5 * Math.round(chest * 1.1 / 5), 'The upgrade fills the chest');
  await page.getByRole('button', { name: 'War map' }).click();
  await map.getByRole('button', { name: 'Free siege' }).click();
  await map.waitFor({ state: 'hidden' });
  await settled();
  assert.match(page.url(), /#small\/[0-9a-z]+\/v4$/);
  assert.equal(await page.locator('.ammo:visible').count(), 9, 'A free siege has every shot');
  await page.goto(url + '?locked#march/20');
  await ready();
  assert.match(page.url(), /#march\/4$/, 'A link to a siege not yet reached opens the next one instead');
  for (const [width, height] of [[320, 640], [390, 844], [812, 375], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    await page.getByRole('button', { name: 'War map' }).click();
    const begin = map.getByRole('button', { name: 'Begin siege' });
    assert.ok(await unobstructed(begin) && await unobstructed(map.locator('.map-bar button')),
      `The map's controls fit at ${width} by ${height}`);
    await map.getByRole('button', { name: 'Close the war map' }).click();
  }
  await page.getByRole('button', { name: 'War map' }).click();
  await map.getByRole('button', { name: 'Workshop' }).click();
  await map.getByRole('button', { name: /^Feats \d+\/19$/ }).click();
  assert.equal(await map.locator('#feats li').count(), 19);
  assert.ok(await map.locator('#workshop').isHidden(), 'One panel at a time covers the map');
  await map.getByRole('button', { name: 'Close the war map' }).click();
  await checkRaid(page, map, settled);
  await page.close();
}

// Fire at where each orc stood until the siege is won or lost.
async function playOut(page, aims) {
  const report = page.locator('#result[open]');
  for (let shot = 0; shot < 30; shot++) {
    if (await report.isVisible()) return;
    // The last of the gold may only pay for a small stone.
    if (await page.locator('.ammo[aria-pressed="true"][data-dear]').count()) await page.keyboard.press('1');
    const point = await page.locator('#battlefield').evaluate((canvas, { x, y }) => {
      const pixel = new DOMPoint(x, y).matrixTransform(canvas.getContext('2d').getTransform());
      const rect = canvas.getBoundingClientRect();
      return [pixel.x * rect.width / canvas.width, pixel.y * rect.height / canvas.height];
    }, aims[shot % aims.length]);
    await page.mouse.move(...point);
    await page.mouse.click(...point);
    await page.waitForTimeout(700);
  }
  await report.waitFor({ timeout: 25000 });
}

async function checkRaid(page, map, settled) {
  const aims = await page.evaluate(async () => {
    const { FortressSimulation } = await import('./simulation.js');
    const { raidOrders, startRaid } = await import('./raid.js');
    const run = { ...startRaid(4242), gold: 1900 };
    localStorage.setItem('fortress.v1.raid', JSON.stringify({ best: 5, run }));
    const { size, seed, version, style, siege } = raidOrders(run);
    return [...new FortressSimulation(size, seed, version, style, siege).guards].map(({ x, y }) => ({ x, y }));
  });
  await page.reload();
  await page.locator('#preflight').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'War map' }).click();
  await map.getByRole('button', { name: 'Long Raid · best 5' }).click();
  await map.waitFor({ state: 'hidden' });
  await settled();
  assert.match(page.url(), /#raid$/);
  assert.equal(await page.locator('#spent').textContent(), '0 / 1900', 'A raid resumes with the gold it had');
  assert.ok(await page.locator('#restart-button').isHidden(), 'A raid has no second tries');
  await page.keyboard.press('4');
  await playOut(page, aims);
  assert.equal(await page.locator('.boon').count(), 3);
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('fortress.v1.raid')));
  assert.equal(after.run.fort, 2, 'The raid moves on before the boon is chosen');
  await page.getByRole('button', { name: 'Watch again' }).click();
  await page.getByRole('button', { name: 'End replay' }).click();
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('fortress.v1.raid'))), after, 'A replay is not paid twice');
  await page.locator('.boon').first().click();
  await page.locator('#result').waitFor({ state: 'hidden' });
  await settled();
  assert.match(await page.locator('#march-title').textContent(), /fort 2$/);
}

async function unobstructed(controls) {
  return controls.evaluateAll((items) => items.filter((el) => el.getClientRects().length).every((el) => {
    const r = el.getBoundingClientRect();
    const under = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight &&
      (el.contains(under) || el.labels && Array.from(el.labels).some((label) => label.contains(under)));
  }));
}

async function checkAimGuide(page) {
  const spans = await page.evaluate(async () => {
    const { createRenderer } = await import('./renderer.js');
    const { FortressSimulation, WORLD } = await import('./simulation.js');
    const sim = new FortressSimulation('small', 1);
    for (const piece of sim.bodies) sim.remove(piece);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const renderer = createRenderer(canvas);
    const view = { x: WORLD.minX, y: -230, width: WORLD.maxX - WORLD.minX, height: 696 };
    const frame = { angle: 38, power: 87, time: 0, reducedMotion: true, scenery: {}, view };
    const read = () => ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    return ['left', 'right'].map((side) => {
      sim.selectSide(side);
      renderer.draw(sim, { ...frame, aiming: false });
      const baseline = read();
      const direction = side === 'left' ? 1 : -1;
      function paintedRange(options) {
        renderer.draw(sim, options);
        const pixels = read();
        let near = Infinity, far = -Infinity;
        for (let i = 0; i < pixels.length; i += 4) {
          if (Math.abs(pixels[i] - baseline[i]) < 45 && Math.abs(pixels[i + 3] - baseline[i + 3]) < 45) continue;
          const x = view.x + (i / 4 % canvas.width) * view.width / canvas.width;
          const downrange = (x - sim.release.x) * direction;
          near = Math.min(near, downrange);
          far = Math.max(far, downrange);
        }
        return { near, far };
      }
      const ordinary = paintedRange(frame);
      const pointed = paintedRange({ ...frame, aimTargetX: sim.release.x + 850 * direction });
      return { ordinary, pointed };
    });
  });
  for (const { ordinary: { near, far }, pointed } of spans) {
    assert.ok(Math.abs(near) < 12, 'The visible guide begins at the selected sling');
    assert.ok(far > 490 && far < 810, 'The extended guide projects inward from that crew alone');
    assert.ok(pointed.far > 810 && pointed.far < 870, 'A distant pointer extends the painted guide to its target');
  }
}

async function checkOpenBay(page) {
  const samples = await page.evaluate(async () => {
    const { createRenderer } = await import('./renderer.js');
    const { FortressSimulation } = await import('./simulation.js');
    const { default: Matter } = await import('./vendor/matter.min.js');
    const sim = new FortressSimulation('small', 1);
    for (const piece of sim.bodies) sim.remove(piece);
    sim.level.sections = [{ left: 500, right: 592, base: 278, spans: [92], heights: [1], storey: 78,
      gate: 0, pattern: 0, orcs: [], barrels: [] }];
    sim.level.phase = 'day';
    sim.level.weather = 'clear';
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const renderer = createRenderer(canvas);
    const frame = { aiming: false, reducedMotion: true, time: 0, scenery: {},
      view: { x: 0, y: 0, width: 1200, height: 480 } };
    function snapshot() {
      renderer.draw(sim, frame);
      const pixels = (x, y, w, h) => ctx.getImageData(x, y, w, h).data;
      return { opening: pixels(524, 222, 42, 37), lintel: pixels(524, 202, 42, 8) };
    }
    const empty = snapshot();
    const post = sim.add('block', 'wood', 500, 245, 18, 66, 'beam');
    sim.add('block', 'wood', 592, 245, 18, 66, 'beam');
    sim.add('block', 'stone', 546, 206, 110, 12, 'masonry');
    renderer.reset();
    const intact = snapshot();
    Matter.Body.translate(post.body, { x: -20, y: 0 });
    sim.sync(post);
    const shifted = snapshot();
    // The shade map rounds a color up or down by one.
    const changed = (a, b) => a.reduce((n, value, i) => n + (Math.abs(value - b[i]) > 2), 0);
    return { intact: changed(intact.opening, empty.opening), shifted: changed(shifted.opening, empty.opening),
      lintel: changed(intact.lintel, empty.lintel) };
  });
  assert.equal(samples.intact, 0, 'The landscape remains visible through the gap between two supports');
  assert.equal(samples.shifted, 0, 'A shifting support keeps that gap clear of decorative walls or dust');
  assert.ok(samples.lintel > 280, 'The structural lintel still has a visible material face');
}

async function checkFallenTorch(page) {
  const bounds = await page.evaluate(async () => {
    const { createRenderer } = await import('./renderer.js');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const r = createRenderer(canvas);
    const terrain = [
      { x: 0, y: 389 },
      { x: 1200, y: 389 },
    ];
    const test = {
      bodies: [],
      level: { phase: 'day', terrain, catapults: {},
        sections: [{ left: 400, right: 492, base: 389, storey: 49, spans: [92], heights: [0], pattern: 0 }] },
      projectiles: new Set(), guards: new Set(), firePots: [], sappers: [], engines: {},
      themeIndex: 1,
      terrain,
      stats: { ready: false, reloadRemaining: 0 },
      terrainHeight: () => 389,
    };
    const frame = {
      time: 0,
      aiming: false,
      reducedMotion: true,
      scenery: {},
      view: { x: 0, y: 0, width: 1200, height: 480 },
    };
    r.draw(test, frame);
    const pixels = () => new Uint32Array(ctx.getImageData(580, 100, 185, 185).data.buffer);
    const before = pixels();
    // The extinguished wick last burned far above its fallen and rotated fixture.
    test.bodies.push({
      kind: 'torch',
      id: 1,
      x: 750,
      y: 265,
      angle: Math.PI / 2,
      width: 5,
      height: 12,
      lit: false,
      flameX: 600,
      flameY: 120,
    });
    r.draw(test, frame);
    const after = pixels();
    let left = 1200,
      right = 0,
      top = 480,
      bottom = 0;
    for (let i = 0; i < after.length; i++) {
      if (after[i] === before[i]) continue;
      const x = 580 + (i % 185),
        y = 100 + Math.floor(i / 185);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    return { left, right, top, bottom };
  });
  assert.ok(
    bounds.left >= 741 && bounds.right <= 759 && bounds.right - bounds.left >= 9,
    'Fallen shaft retains its length around the body',
  );
  assert.ok(
    bounds.top >= 260 && bounds.bottom <= 270,
    'Fallen fixture rotates in place after losing its flame',
  );
}

async function checkFlankTerrain(page) {
  const samples = await page.evaluate(async () => {
    const { FortressSimulation, WORLD } = await import('./simulation.js');
    const { paintTerrain } = await import('./terrain.js');
    const sim = new FortressSimulation('small', 11);
    const image = document.getElementById('scenery');
    const probes = [-40, 1340, 1515];
    const original = paintTerrain(sim.terrain, image, sim.level.phase);
    function sample(paint, x, y) {
      const px = Math.round((x - paint.left) * paint.canvas.width / paint.width);
      const py = Math.round((y - paint.top) * paint.canvas.height / paint.height);
      return [...paint.canvas.getContext('2d').getImageData(px, py, 1, 1).data];
    }
    const turf = probes.map((x) => sample(original, x, WORLD.ground + 2));
    for (const x of probes) sim.excavate({ x, y: sim.terrainHeight(x) - 3 }, 120);
    const cut = paintTerrain(sim.terrain, image, sim.level.phase, original, sim.level.terrain);
    return probes.map((x, i) => ({
      turf: turf[i],
      lip: sample(cut, x, WORLD.ground + 4),
      bedrock: sample(cut, x, WORLD.ground + 21),
      depth: sim.terrainHeight(x) - WORLD.ground,
    }));
  });
  for (const { turf, lip, bedrock, depth } of samples) {
    assert.ok(turf[3] > 225 && depth > 25, 'Both flanks have solid turf that bombs can excavate');
    assert.ok(lip[3] > 235 && bedrock[3] > 235, 'Earth and rock textures cover the flank crater');
    assert.notDeepEqual(lip.slice(0, 3), bedrock.slice(0, 3));
  }
}

async function checkDeepSnowCuts(page) {
  const result = await page.evaluate(async () => {
    const { FortressSimulation } = await import('./simulation.js');
    const { paintTerrain } = await import('./terrain.js');
    const sim = new FortressSimulation('large', parseInt('hbprzc', 36), 3);
    const snow = new Image();
    snow.src = './assets/frostpeak-4k.webp';
    await snow.decode();
    const original = sim.terrain;
    let patch = paintTerrain(original, snow, 'dusk');
    for (const x of [160, 270, 220, 120, 300, 1180, 1120, 1210]) {
      sim.excavate({ x, y: sim.terrainHeight(x) - 2 }, 210);
      patch = paintTerrain(sim.terrain, snow, 'dusk', patch, original);
    }
    const full = paintTerrain(sim.terrain, snow, 'dusk', null, original);
    const pixels = (p) => p.canvas.getContext('2d').getImageData(0, 0, p.canvas.width, p.canvas.height).data;
    const a = pixels(patch), b = pixels(full);
    let stale = 0;
    for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 12) stale++;
    function pixel(p, data, x, y) {
      const col = Math.floor((x - p.left) * p.canvas.width / p.width);
      const row = Math.floor((y - p.top) * p.canvas.height / p.height);
      return data.subarray((row * p.canvas.width + col) * 4, (row * p.canvas.width + col) * 4 + 4);
    }
    let rim = 0, wall = 0, feather = 0;
    for (let x = 100; x < 300; x++) {
      rim += pixel(full, b, x, 391)[1];
      wall += pixel(full, b, x, 410)[1];
      const alpha = pixel(full, b, x, 385)[3];
      if (alpha > 12 && alpha < 244) feather++;
    }

    // Contrasting rock bands expose any texture restart below a deep cut.
    const strata = document.createElement('canvas');
    strata.width = strata.naturalWidth = 1200;
    strata.height = strata.naturalHeight = 480;
    const ctx = strata.getContext('2d');
    ctx.fillStyle = '#304070'; ctx.fillRect(0, 0, 1200, 480);
    ctx.fillStyle = '#dba342'; ctx.fillRect(0, 460, 1200, 20);
    const pad = [{ x: 0, y: 389 }, { x: 1200, y: 389 }];
    const pit = [pad[0], { x: 500, y: 427 }, { x: 700, y: 427 }, pad[1]];
    const earth = paintTerrain(pit, strata, 'day', null, pad), d = pixels(earth);
    const seam = Math.abs(pixel(earth, d, 600, 442)[0] - pixel(earth, d, 600, 445)[0]);
    return { stale, feather, seam, lipContrast: Math.abs(rim - wall) / 200 };
  });
  assert.ok(result.stale < 32, 'Incremental paints match a fresh cache across merged pits and both flanks');
  assert.ok(result.feather > 55 && result.lipContrast < 28, 'Rock blends into the snowy landscape across the old shelf');
  assert.ok(result.seam < 10, 'The deep rock band continues across the texture boundary');
}

async function checkFireTransitions(page) {
  const brightness = await page.evaluate(async () => {
    const { createEffects } = await import('./effects.js');
    const effects = createEffects();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 96;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const timber = { id: 7, kind: 'block', burning: true, ignitedAt: 0, burn: 0, x: 48, y: 55, angle: 0, height: 12, width: 30 };
    const brightness = (age, burn) => {
      timber.burn = burn;
      ctx.clearRect(0, 0, 96, 96);
      effects.update([], [timber], 0, age, true, 1, 'night', [], 0, age);
      effects.drawFront(ctx);
      const data = ctx.getImageData(0, 0, 96, 96).data;
      let sum = 0;
      for (let i = 3; i < data.length; i += 4) sum += data[i];
      return sum;
    };
    return [brightness(0, 0), brightness(0.15, 0.02), brightness(1, 0.3), brightness(6, 0.85), brightness(7, 1)];
  });
  const [first, lighting, burning, dying, last] = brightness;
  assert.equal(first, 0);
  assert.ok(lighting > first && lighting < burning);
  assert.ok(dying > last && dying < burning);
  assert.equal(last, 0, 'Flame and cast light both fade out before the timber disappears');
}
