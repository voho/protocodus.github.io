import assert from 'node:assert/strict';

// The Journey in the browser: a first visit, stars, the map, the building
// tools and the camera.
export async function checkJourney(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 700 }, permissions: ['clipboard-read', 'clipboard-write'] });
  try {
    await context.route('**/*', (route) => (route.request().url().startsWith(origin) ? route.continue() : route.abort()));
    const page = await context.newPage(), errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}/fun/bridger/`);
    await page.waitForSelector('body.ready');
    await page.click('[data-dialog="help"] button');
    assert.equal(await page.evaluate(() => location.hash), '#journey-1', 'a first visit starts the Journey');
    assert.ok(await page.evaluate(async () => {
      const [{ LEVELS }, { THEMES }] = await Promise.all([import('./js/journey.js'), import('./js/scenery.js')]);
      return LEVELS.every((level) => THEMES[level.theme]);
    }), 'every level has a painted world');

    const at = (gx, gy) => page.evaluate(([x, y]) => [bridger.view.sx(x * 2), bridger.view.sy(y * 2)], [gx, gy]);
    const drag = async (from, to) => {
      await page.mouse.move(...await at(...from));
      await page.mouse.down();
      await page.mouse.move(...await at(...to), { steps: 6 });
      await page.mouse.up();
    };
    const supports = () => page.evaluate(() => bridger.members.filter((m) => m.mat !== 'road').map((m) => `${m.a}>${m.b}`));

    assert.ok(await page.locator('[data-brief]').isVisible(), 'the level opens with its tip');
    assert.equal(await page.locator('[data-tool="steel"]').isVisible(), false, 'only the materials of the level are offered');
    await page.click('[data-action="mirror"]');
    await drag([0, -1], [1, 0]);
    assert.deepEqual(await supports(), ['0,-1>1,0', '4,-1>3,0'], 'Mirror builds both halves');
    assert.equal(await page.locator('[data-brief]').isVisible(), false, 'the tip leaves when building starts');
    await page.click('[data-action="undo"]');
    assert.deepEqual(await supports(), [], 'one Undo removes both halves');

    // The same beams, with the keyboard alone.
    for (const key of ['ArrowDown', 'ArrowDown', 'Enter', 'ArrowRight', 'ArrowUp', 'Enter']) await page.keyboard.press(key);
    assert.deepEqual(await supports(), ['0,-1>1,0', '4,-1>3,0'], 'arrows and Enter build a beam');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await page.keyboard.press('u');
    assert.deepEqual(await supports(), [], 'Escape drops the beam in hand');

    // Mirrored joints move together, as far as the building area allows.
    await drag([0, 0], [1, 1]);
    await drag([1, 1], [1, 0]);
    await page.click('[data-tool="move"]');
    await drag([1, 1], [1, 2]);
    assert.deepEqual(await supports(), ['0,0>1,2', '4,0>3,2', '1,2>1,0', '3,2>3,0'], 'Move takes every attached beam along, on both sides');
    await drag([1, 2], [1, 9]);
    assert.ok(await page.evaluate(() => bridger.members.every((m) => Math.max(m.a[1], m.b[1]) <= bridger.mission.bounds.maxY)), 'a joint stops at the edge of the building area');
    await page.click('[data-action="undo"]');
    if ((await supports())[0] === '0,0>1,2') await page.click('[data-action="undo"]');
    assert.deepEqual(await supports(), ['0,0>1,1', '4,0>3,1', '1,1>1,0', '3,1>3,0'], 'Undo puts the joints back');

    await page.click('[data-action="mirror"]');
    await page.click('[data-action="solution"]');
    await page.click('[data-dialog="confirm"] button[value="ok"]');
    await page.waitForFunction(() => document.querySelector('[data-toast]').textContent.startsWith('Here is '));
    await page.click('[data-action="test"]');
    await page.waitForFunction(() => bridger.sim?.time > 0.5);
    assert.match(await page.locator('[data-strain]').textContent(), /^\d+%$/, 'the test shows the worst strain so far');
    await page.click('[data-action="speed"]');
    await page.locator('[data-dialog="win"]').waitFor({ state: 'visible', timeout: 30000 });
    assert.deepEqual(await page.locator('[data-win-stars] li').evaluateAll((els) => els.map((el) => el.classList.contains('on'))),
      [true, false, false], 'a borrowed design earns the first star only');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.action), 'next', 'Enter goes on to the next river');
    await page.setViewportSize({ width: 1100, height: 820 });
    const [picture] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="postcard"]')]);
    assert.equal(picture.suggestedFilename(), 'bridger-journey-1.png');
    await page.setViewportSize({ width: 1100, height: 700 });
    // The bridge travels in a link, and the load test drives it until it breaks.
    await page.click('[data-dialog="win"] [data-action="share-bridge"]');
    const link = await page.evaluate(() => navigator.clipboard.readText()), built = (await supports()).sort();
    await page.click('[data-action="overload"]');
    await page.waitForFunction(() => bridger.sim?.car.load > 1);
    await page.waitForFunction(() => document.querySelector('[data-dialog="load"]').open, null, { timeout: 90_000 });
    assert.match(await page.locator('[data-load-title]').textContent(), /bicycle/);
    await page.click('[data-action="rebuild"]');
    assert.equal(await page.evaluate(() => bridger.sim), null, 'the load test ends back in the builder');
    await page.evaluate((hash) => { location.hash = hash; }, '#journey-1~w0,-1,1,0w4,-1,3,0');
    await page.waitForFunction(() => bridger.members.filter((m) => m.mat !== 'road').length === 2);
    await page.click('[data-action="undo"]');
    assert.deepEqual((await supports()).sort(), built, 'Undo brings your own bridge back after a shared one');
    await page.evaluate((hash) => { location.hash = hash; }, new URL(link).hash);
    await page.waitForFunction(() => document.querySelector('[data-toast]').textContent.startsWith('Somebody'));
    assert.deepEqual((await supports()).sort(), built, 'a shared link rebuilds the same bridge');
    assert.equal(await page.evaluate(() => location.hash), '#journey-1');

    // A collapse can be watched again from just before the first break.
    await page.evaluate((hash) => { location.hash = hash; }, '#journey-6~w0,-2,1,0');
    await page.waitForFunction(() => bridger.mission.seed === 'journey-6' && document.body.classList.contains('ready') && bridger.members.some((m) => m.mat === 'wood'));
    await page.click('[data-action="test"]');
    await page.locator('[data-action="replay"]').waitFor({ state: 'visible', timeout: 30000 });
    const collapse = await page.evaluate(() => bridger.sim.beams.findIndex((b) => b.broken));
    await page.click('[data-action="replay"]');
    assert.ok(await page.evaluate(() => bridger.sim.brokeCount === 0), 'the replay starts before the break');
    await page.waitForFunction(() => bridger.sim.brokeCount > 0, null, { timeout: 30000 });
    assert.ok(await page.evaluate((i) => bridger.sim.beams[i].broken, collapse), 'the replay breaks the same beam');
    await page.click('[data-action="test"]');

    assert.equal(await page.locator('[data-brief-eyebrow]').textContent(), 'Why it failed');
    const hinted = await page.evaluate(async () => {
      const { nextBeam, stands } = await import('./js/coach.js');
      const { mission } = bridger, built = [...bridger.members];
      let steps = 0;
      for (let beam; (beam = nextBeam(mission.pool, built, mission.anchors)); steps++) built.push(beam);
      return steps > 0 && mission.pool.some((d) => d.members.every((m) => m.mat === 'road' || stands(built, m)));
    });
    assert.ok(hinted, 'one hint after another ends in a proven bridge');
    await page.click('[data-action="hint"]');
    assert.equal(await page.locator('[data-brief]').isVisible(), false);
    // Steel drawn over wood takes its place.
    await page.evaluate((hash) => { location.hash = hash; }, '#journey-7~w0,0,1,1');
    await page.waitForFunction(() => bridger.mission.seed === 'journey-7' && bridger.members.some((m) => m.mat === 'wood'));
    await page.click('[data-tool="steel"]');
    await drag([0, 0], [1, 1]);
    assert.deepEqual(await page.evaluate(() => bridger.members.filter((m) => m.mat !== 'road').map((m) => m.mat)), ['steel']);

    // A drawbridge opens for the ship and closes again before the car sets off.
    await page.evaluate((hash) => { location.hash = hash; }, '#journey-37');
    await page.waitForFunction(() => bridger.mission.seed === 'journey-37' && bridger.mission.lift);
    assert.ok(await page.locator('[data-tool="piston"]').isVisible());
    await page.click('[data-action="solution"]');
    await page.waitForFunction(() => bridger.members.some((m) => m.mat === 'piston'));
    await page.click('[data-action="test"]');
    await page.waitForFunction(() => bridger.sim.lift.sail > 0.4, null, { timeout: 30000 });
    assert.ok(await page.evaluate(() => Math.max(...bridger.sim.nodes.map((n) => n.y)) > 4), 'the road stands up while the ship passes');
    await page.waitForFunction(() => bridger.sim.car.state === 'driving', null, { timeout: 30000 });
    assert.ok(await page.evaluate(() => bridger.sim.lift.lock === 1 && !bridger.sim.lift.stuck), 'the road is whole again before the car sets off');
    await page.click('[data-action="test"]');
    await page.evaluate((hash) => { location.hash = hash; }, '#journey-6');
    await page.waitForFunction(() => bridger.mission.seed === 'journey-6');
    assert.equal(await page.locator('[data-tool="piston"]').isVisible(), false);

    await page.keyboard.press('j');
    const levels = page.locator('[data-level]');
    assert.equal(await levels.count(), 48);
    assert.equal(await page.locator('[data-level]:enabled').count(), 4, 'one cleared river leaves three more open');
    await page.locator('[data-level="1"]').click();
    await page.waitForFunction(() => bridger.mission.seed === 'journey-2');

    assert.deepEqual(await page.evaluate(async () => {
      const { recordDaily, dailyStreak } = await import('./js/progress.js');
      const days = [recordDaily('d1', 'd0'), recordDaily('d1', 'd0'), recordDaily('d2', 'd1'), dailyStreak('d3', 'd2').days, dailyStreak('d9', 'd8').days, recordDaily('d9', 'd8')];
      localStorage.removeItem('bridger-daily');
      return days;
    }), [1, 1, 2, 2, 0, 1], 'the river of the day counts days in a row');

    // Zooming keeps the pointer on the same spot and the whole river is one press away.
    const spot = await at(1, 1), wide = await page.evaluate(() => bridger.view.scale);
    await page.mouse.move(...spot);
    await page.mouse.wheel(0, -200);
    await page.waitForFunction((scale) => bridger.view.scale > scale * 1.1, wide);
    const moved = await at(1, 1);
    assert.ok(Math.hypot(moved[0] - spot[0], moved[1] - spot[1]) < 2, 'the wheel zooms around the pointer');
    await page.click('[data-action="fit"]');
    await page.waitForFunction((scale) => Math.abs(bridger.view.scale - scale) < 0.01, wide);

    // A solution stays a borrowed one after a reload. The player's own best bridge is on offer.
    const cross = async () => {
      await page.click('[data-action="test"]');
      if (await page.locator('[data-speed]').textContent() === '1×') await page.click('[data-action="speed"]');
      await page.waitForFunction(() => document.querySelector('[data-dialog="win"]').open, null, { timeout: 60000 });
      const note = await page.locator('[data-win-note]').textContent();
      await page.click('[data-action="improve"]');
      return note;
    };
    await page.click('[data-action="solution"]');
    await page.reload();
    await page.waitForSelector('body.ready');
    assert.match(await cross(), /Build your own/);
    await page.evaluate(() => localStorage.setItem('bridger-bridge-journey-2', JSON.stringify({ members: bridger.mission.pool[1].members })));
    await page.reload();
    await page.waitForSelector('body.ready');
    const mine = (await supports()).sort();
    assert.doesNotMatch(await cross(), /Build your own/);
    await page.click('[data-action="clear"]');
    await page.click('[data-confirm-ok]');
    await page.waitForFunction(() => bridger.members.every((m) => m.mat === 'road'));
    await page.click('[data-action="solution"]');
    await page.click('[data-confirm-other]');
    await page.waitForFunction((count) => bridger.members.filter((m) => m.mat !== 'road').length === count, mine.length);
    assert.deepEqual((await supports()).sort(), mine);

    await page.reload();
    await page.waitForSelector('body.ready');
    await page.keyboard.press('j');
    assert.match(await page.locator('[data-map-total]').textContent(), /^[1-6] of 144/, 'stars survive a reload');
    await page.click('[data-action="daily"]');
    await page.waitForFunction(() => /^v3-20\d{6}$/.test(bridger.mission.seed));
    assert.ok(await page.locator('.segmented').isVisible(), 'free rivers let the player choose a budget');
    await page.keyboard.press('j');
    await page.click('[data-action="wild"]');
    await page.waitForFunction(() => bridger.mission.seed.startsWith('v4-'));
    const wild = await page.evaluate(() => bridger.mission.seed);
    await page.click('[data-action="new"]:visible');
    await page.waitForFunction((seed) => bridger.mission.seed.startsWith('v4-') && bridger.mission.seed !== seed, wild);
    // The workshop makes the river that was asked for, and its link brings it back.
    await page.keyboard.press('j');
    await page.click('[data-action="plan"]');
    for (const [name, value] of [['vehicle', 'truck'], ['middle', 'island'], ['weather', 'snow'], ['theme', '7']]) await page.check(`[data-plan] input[name="${name}"][value="${value}"]`, { force: true });
    await page.click('[data-plan-go]');
    await page.waitForFunction(() => bridger.mission.seed.startsWith('v5-') && !document.querySelector('dialog[open]'));
    const own = () => page.evaluate(() => [bridger.mission.vehicle, bridger.mission.feature?.kind, bridger.mission.hazard?.kind, document.body.dataset.theme, bridger.mission.budget]);
    const made = await own();
    assert.deepEqual(made.slice(0, 4), ['truck', 'island', 'snow', 'city']);
    await page.reload();
    await page.waitForSelector('body.ready');
    assert.deepEqual(await own(), made);
    // Every control stays inside the window, with all six tools showing.
    for (const hash of ['#journey-24', '#medium-v3-abc12']) {
      await page.evaluate((value) => { location.hash = value; }, hash);
      await page.waitForFunction((value) => value.endsWith(bridger.mission.seed), hash);
      for (const [width, height] of [[320, 568], [390, 844], [667, 375], [721, 900], [768, 1024], [820, 1180], [844, 390], [1024, 768]]) {
        await page.setViewportSize({ width, height });
        await page.waitForFunction((w) => bridger.view.width === w, width);
        const outside = await page.evaluate(() => [...document.querySelectorAll('.hud button, .hud .wordmark, .hud .budget')].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width && (r.left < -0.5 || r.right > innerWidth + 0.5 || r.top < -0.5 || r.bottom > innerHeight + 0.5);
        }).map((el) => el.dataset.action ?? el.className));
        assert.deepEqual(outside, [], `${width}×${height} ${hash}: every control is inside the window`);
      }
    }
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}
