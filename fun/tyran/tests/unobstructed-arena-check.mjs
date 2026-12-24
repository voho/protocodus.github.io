// Compact transparent flight instruments overlay a full-screen arena.
import assert from 'node:assert/strict';
import { chromiumOptions } from './browser-options.mjs';
import { mkdir, writeFile } from 'node:fs/promises';

const { chromium } = await import(process.env.TYRAN_PLAYWRIGHT || 'playwright');
const browser = await chromium.launch(chromiumOptions());
const url = process.env.TYRAN_URL || 'http://127.0.0.1:8774/fun/tyran/';
const output = process.env.TYRAN_UI_OUTPUT || '/tmp/tyran-ui-qa';
const errors = [], results = [];
await mkdir(output, { recursive: true });

async function newPage(touch, viewport) {
  const page = await browser.newPage({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(() => {
    localStorage.setItem('tyran-muted', 'true');
    const frames = new Map(); let id = 0, time = 1000;
    window.requestAnimationFrame = callback => { frames.set(++id, callback); return id; };
    window.cancelAnimationFrame = id => frames.delete(id);
    window.__uiFrame = (milliseconds = 0) => {
      time += milliseconds;
      const callbacks = [...frames.values()]; frames.clear();
      callbacks.forEach(callback => callback(time));
    };
    window.__uiAdvance = count => { for (let i = 0; i < count; i++) __uiFrame(1000 / 60); };
    window.__uiCanvasText = [];
    for (const method of ['fillText', 'strokeText']) {
      const original = CanvasRenderingContext2D.prototype[method];
      CanvasRenderingContext2D.prototype[method] = function (text, ...args) {
        if (this.canvas.id === 'game-canvas') __uiCanvasText.push(String(text));
        return original.call(this, text, ...args);
      };
    }
  });
  await page.goto(url);
  await page.waitForFunction(() => window.tyran && document.body.dataset.ready === 'true', null, { polling: 20 });
  return page;
}

const arena = page => page.locator('#game-canvas').boundingBox();
async function settled(page) {
  await page.waitForFunction(() => {
    const rect = document.querySelector('#game-canvas').getBoundingClientRect();
    return !tyran.state || Math.abs(tyran.state.width - 900 * rect.width / rect.height) < 1e-7;
  }, null, { polling: 20 });
  await page.evaluate(() => __uiFrame());
}

async function audit(page, label, touch) {
  const result = await page.evaluate(() => {
    const surface = document.querySelector('#game-canvas'), r = surface.getBoundingClientRect();
    const bounds = el => {
      const rect = el.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    };
    const visible = el => {
      if (!el || el.closest('[hidden]')) return false;
      const style = getComputedStyle(el), box = el.getBoundingClientRect();
      return style.display !== 'none' && style.visibility === 'visible' && Number(style.opacity) > 0 && box.width > 0 && box.height > 0;
    };
    const announcementVisible = visible(document.querySelector('#announcement'));
    const rewardVisible = visible(document.querySelector('#combat-feedback'));
    const essential = ['.hull-meter', '.shield-meter', '.energy-meter', '#p1-bombs', '#p1-lives', '#p1-power',
      ...(tyran.state.players[0].drones > 0 ? ['#p1-drones'] : []),
      '#score-value', '#credits-value', '#pause-button',
      ...(!announcementVisible ? ['#combat-feedback'] : []),
      tyran.state.challenge && !tyran.state.challenge.done ? '#challenge-count' : '#boss-status'];
    const controls = ['#touch-stick', '#touch-fire', '#touch-secondary', '#touch-bomb'].map(selector => {
      const el = document.querySelector(selector);
      return { selector, visible: visible(el), ...bounds(el) };
    });
    const interactive = '#pause-button, #touch-stick, #touch-fire, #touch-secondary, #touch-bomb, #touch-dash, #touch-overdrive';
    const hitTest = (x, y) => {
      const target = document.elementFromPoint(x, y), control = target?.closest(interactive);
      return { x, y, target: target?.id || target?.tagName, control: control?.id || null,
        passThrough: target === surface || !!control };
    };
    const pointTargets = [.01, .1, .5, .9, .99].flatMap(x => [.01, .1, .5, .9, .99].map(y =>
      hitTest(r.left + r.width * x, r.top + r.height * y)));
    const instrumentTargets = ['#p1-hull-value', '#p1-shield-value', '#p1-energy-status', '#score-value', '#credits-value',
      '#p1-bombs', '#p1-lives', '#boss-status', '#challenge-count', '#combat-feedback-score']
      .flatMap(selector => {
        const el = document.querySelector(selector);
        if (!visible(el)) return [];
        const box = el.getBoundingClientRect();
        return [{ selector, ...hitTest(box.x + box.width / 2, box.y + box.height / 2) }];
      });
    // These independent instruments may rearrange or share a slot when one is
    // hidden, but two visible groups must never cover each other's content.
    const groups = ['.player-resources', '.pilot-bonuses',
      '.loadout-line', '#announcement', '#objective-hud', '#boss-hud', '#challenge-hud', '#combat-feedback', '.scoreboard', '#pause-button']
      .flatMap(selector => {
        const el = document.querySelector(selector);
        return visible(el) ? [{ selector, ...bounds(el) }] : [];
      });
    const groupOverlaps = [];
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
      const a = groups[i], b = groups[j];
      const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (width > .75 && height > .75) groupOverlaps.push({ first: a.selector, second: b.selector, width, height });
    }
    const horizontalGroups = [
      { name: 'vital resources', selectors: ['.hull-line', '.shield-line', '.energy-line'] },
      { name: 'score and credits', selectors: ['.score-instrument', '.credits-instrument'] },
    ].map(group => ({ name: group.name, boxes: group.selectors.map(selector => ({ selector, ...bounds(document.querySelector(selector)) })) }));
    // Element boxes can fit while their text overflows a shrinking grid/flex
    // slot. Measure the actual text fragments, including clipped fragments.
    // Announcement copy and reward descriptions may intentionally use
    // ellipsis; essential values and timed combat status must remain complete.
    const textSlots = [
      ['#score-value', '.score-instrument'], ['#credits-value', '.credits-instrument'],
      ['#p1-bombs', '.loadout-item'], ['#p1-drones', '.loadout-item'], ['#p1-lives', '.loadout-item'],
      ['#p1-hull-value', '.hull-line'], ['#p1-shield-value', '.shield-line'],
      ['#p1-energy-status', '#p1-energy-line'], ['#boss-status', '#boss-hud'],
      ['#challenge-count', '#challenge-hud'], ['#objective-progress', '#objective-hud'],
      ['#p1-rapid-time', '#p1-rapid'], ['#p1-invulnerable-time', '#p1-invulnerable'],
      ['#combat-feedback-score', '.combat-feedback-totals'], ['#combat-feedback-credits', '.combat-feedback-totals'],
    ];
    const pause = document.querySelector('#pause-button').getBoundingClientRect();
    const measure = document.createElement('canvas').getContext('2d');
    const textFit = textSlots.flatMap(([selector, slotSelector]) => {
      const el = document.querySelector(selector);
      if (!visible(el)) return [];
      const style = getComputedStyle(el);
      measure.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const metrics = measure.measureText(el.textContent);
      const range = document.createRange(); range.selectNodeContents(el);
      const fragments = [...range.getClientRects()].filter(box => box.width > 0 && box.height > 0)
        .map(box => {
          // Range includes the font's empty ascent/descent space. Chakra Petch
          // has a 24px font box on a 21px line even when the digits fit easily.
          // For matching metrics, test actual vertical ink at the Range's
          // baseline; retain its full horizontal extent and pause exclusion.
          const matched = Math.abs(box.height - metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) < 1;
          return { x: box.x, y: box.y, width: box.width, height: box.height,
            inkY: matched ? box.y + metrics.fontBoundingBoxAscent - metrics.actualBoundingBoxAscent : box.y,
            inkHeight: matched ? metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent : box.height };
        });
      const slots = [];
      for (let slot = el.closest(slotSelector); slot; slot = slot.parentElement) {
        // display:contents groups have no allocated box of their own.
        if (getComputedStyle(slot).display !== 'contents') slots.push({ tag: slot.id || slot.className || slot.tagName, ...bounds(slot) });
        if (slot.id === 'flight-header') break;
      }
      const outside = slots.filter(slot => fragments.some(box => box.x < slot.x - .75 || box.inkY < slot.y - .75
        || box.x + box.width > slot.x + slot.width + .75 || box.inkY + box.inkHeight > slot.y + slot.height + .75));
      const pauseOverlap = fragments.some(box => Math.max(0, Math.min(box.x + box.width, pause.right) - Math.max(box.x, pause.left))
        * Math.max(0, Math.min(box.y + box.height, pause.bottom) - Math.max(box.y, pause.top)) > .1);
      return [{ selector, text: el.textContent, fragments, outside, pauseOverlap }];
    });
    return { arena: bounds(surface), viewport: { width: innerWidth, height: innerHeight }, instrumentTargets,
      visibleCore: essential.map(selector => ({ selector, visible: visible(document.querySelector(selector)), ...bounds(document.querySelector(selector)) })), controls, pointTargets,
      instruments: ['#flight-header'].map(selector => ({ selector, ...bounds(document.querySelector(selector)) })),
      oneOverlay: [...document.querySelector('#hud').children].length === 1
        && document.querySelector('#hud').firstElementChild.id === 'flight-header'
        && essential.every(selector => document.querySelector('#flight-header').contains(document.querySelector(selector))),
      retiredMetadata: document.querySelectorAll('#hud :is(#level-name,#level-number,#sector-value,#difficulty-value,#wave-label,#progress-fill,#weapon-value,#weapon-level,#p1-reserve)').length,
      islands: [...document.querySelectorAll('#hud .hud-island')].filter(visible).map(el => {
        const style = getComputedStyle(el);
        return { id: el.id || el.className, ...bounds(el), color: style.backgroundColor, image: style.backgroundImage,
          alpha: style.backgroundColor === 'transparent' ? 0 : Number(style.backgroundColor.match(/[\d.]+/g)?.[3] ?? 1),
          pointerEvents: style.pointerEvents };
      }),
      essentialIslands: essential.every(selector => !!document.querySelector(selector).closest('.hud-island')),
      headerStyle: (() => { const style = getComputedStyle(document.querySelector('#flight-header')); return { color: style.backgroundColor, image: style.backgroundImage, shadow: style.boxShadow }; })(),
      uniformScale: Math.abs(r.width / tyran.state.width - r.height / tyran.state.height) < 1e-9,
      rootOverflow: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight,
      valueFonts: ['#score-value','#credits-value','#p1-hull-value','#p1-shield-value','#p1-energy-status','#p1-bombs','#p1-drones','#p1-lives'].map(selector => ({ selector, size: parseFloat(getComputedStyle(document.querySelector(selector)).fontSize), shadow: getComputedStyle(document.querySelector(selector)).textShadow })),
      notice: document.querySelector('#announcement-title').textContent, announcementVisible, rewardVisible,
      objectiveVisible: visible(document.querySelector('#objective-hud')),
      persistentStatusVisible: visible(document.querySelector(tyran.state.challenge && !tyran.state.challenge.done ? '#challenge-hud' : '#boss-hud')),
      canvasText: [...__uiCanvasText], textFit, groupOverlaps, horizontalGroups,
    };
  });
  assert.deepEqual(result.canvasText, [], `${label}: HUD text remains accessible DOM content`);
  assert(result.uniformScale, `${label}: the full-screen arena retains uniform world scale`);
  assert.equal(result.rootOverflow, false, `${label}: layout stays inside the screen`);
  assert(result.oneOverlay, `${label}: flight instruments share one overlay`);
  assert.equal(result.retiredMetadata, 0, `${label}: removed mission and weapon text do not return to the active HUD`);
  assert(result.essentialIslands && result.islands.length >= 4, `${label}: combat information remains grouped`);
  assert.deepEqual(result.headerStyle, { color: 'rgba(0, 0, 0, 0)', image: 'none', shadow: 'none' }, `${label}: no painted HUD bar obscures the arena`);
  for (let i = 0; i < result.islands.length; i++) {
    const panel = result.islands[i];
    if (panel.id !== 'pause-button') {
      assert.equal(panel.alpha, 0, `${label}: ${panel.id} has no background panel`);
      assert.equal(panel.image, 'none', `${label}: ${panel.id} does not paint a background image`);
      assert.equal(panel.pointerEvents, 'none', `${label}: ${panel.id} lets flight input through`);
    }
    for (const other of result.islands.slice(i + 1)) {
      const x = Math.min(panel.x + panel.width, other.x + other.width) - Math.max(panel.x, other.x);
      const y = Math.min(panel.y + panel.height, other.y + other.height) - Math.max(panel.y, other.y);
      assert(x <= .5 || y <= .5, `${label}: ${panel.id} and ${other.id} remain separate groups`);
    }
  }
  const overlay = result.instruments[0];
  const maxOverlayHeight = result.viewport.width > 760 ? 90 : 110;
  assert(overlay.height <= maxOverlayHeight, `${label}: the compact HUD is at most ${maxOverlayHeight}px high`);
  assert(overlay.y >= result.arena.y && overlay.y + overlay.height <= result.arena.y + result.arena.height,
    `${label}: instruments sit directly on the arena`);
  if (result.announcementVisible) {
    assert(result.persistentStatusVisible, `${label}: a temporary notice never replaces the boss or challenge status`);
    assert.equal(result.rewardVisible, false, `${label}: temporary notices take priority over the reward row`);
  }
  if (result.persistentStatusVisible || result.announcementVisible) assert.equal(result.objectiveVisible, false, `${label}: combat status takes priority over objectives`);
  assert.deepEqual(result.groupOverlaps, [], `${label}: independent visible HUD instruments never overlap`);
  if (result.viewport.width >= 1200) for (const group of result.horizontalGroups) {
    const firstCenter = group.boxes[0].y + group.boxes[0].height / 2;
    for (const [index, box] of group.boxes.entries()) {
      assert(Math.abs(box.y + box.height / 2 - firstCenter) <= 1, `${label}: ${group.name} share one horizontal row`);
      if (index) assert(group.boxes[index - 1].x + group.boxes[index - 1].width <= box.x + .75,
        `${label}: ${group.name} read left to right without overlap`);
    }
  }
  assert.deepEqual(result.arena, { x: 0, y: 0, ...result.viewport }, `${label}: the arena fills the viewport without HUD or control docks`);
  assert.deepEqual(result.pointTargets.filter(point => !point.passThrough), [], `${label}: sampled flight points only intercept explicit controls`);
  assert(result.instrumentTargets.every(point => point.target === 'game-canvas'), `${label}: noninteractive HUD text passes input to the arena`);
  for (const item of result.visibleCore) {
    assert(item.visible, `${label}: ${item.selector} remains visible`);
    assert(item.x >= 0 && item.y >= 0 && item.x + item.width <= result.viewport.width + .5
      && item.y + item.height <= result.viewport.height + .5, `${label}: ${item.selector} stays on screen`);
    assert(item.y >= overlay.y && item.y + item.height <= overlay.y + overlay.height + .5, `${label}: ${item.selector} fits inside the compact overlay`);
  }
  for (const value of result.valueFonts) {
    assert(value.size >= 16, `${label}: ${value.selector} is readable without tiny text`);
    assert.notEqual(value.shadow, 'none', `${label}: ${value.selector} has a shadow for contrast over terrain`);
  }
  for (const item of result.textFit) {
    assert(item.fragments.length, `${label}: ${item.selector} renders its text`);
    assert.deepEqual(item.outside, [], `${label}: ${item.selector} (${item.text}) fits its allocated slots; text ${JSON.stringify(item.fragments)}`);
    assert.equal(item.pauseOverlap, false, `${label}: ${item.selector} (${item.text}) clears the pause target`);
  }
  for (const control of result.controls) if (touch) {
    assert(control.visible && control.width >= 44 && control.height >= 44, `${label}: ${control.selector} remains a usable touch target`);
    assert(control.x >= 0 && control.y >= 0 && control.x + control.width <= result.viewport.width + .5
      && control.y + control.height <= result.viewport.height + .5, `${label}: ${control.selector} fits the screen`);
    for (const obstacle of [...result.instruments, ...result.controls.filter(other => other !== control)]) {
      const x = Math.max(0, Math.min(control.x + control.width, obstacle.x + obstacle.width) - Math.max(control.x, obstacle.x));
      const y = Math.max(0, Math.min(control.y + control.height, obstacle.y + obstacle.height) - Math.max(control.y, obstacle.y));
      assert(x * y < .1, `${label}: ${control.selector} clears ${obstacle.selector}`);
    }
  } else assert(!control.visible, `${label}: desktop does not reserve visible touch targets`);
  results.push({ label, ...result });
  return result;
}

async function stressLongRunHUD(page, label, touch, stable) {
  const original = await page.evaluate(() => {
    const s = tyran.state, p = s.players[0], boss = s.enemies.find(enemy => enemy.boss && !enemy.dead);
    return {
      state: { level: s.level, difficulty: s.difficulty, score: s.score, credits: s.credits, lives: s.lives, combo: s.combo, comboTime: s.comboTime, comboLabel: s.comboLabel },
      pilot: { alive: p.alive, bombs: p.bombs, drones: p.drones, fireEnergy: p.fireEnergy, fireEnergyLocked: p.fireEnergyLocked, rapidFireTime: p.rapidFireTime, invulnerableTime: p.invulnerableTime },
      boss: { vulnerable: boss.vulnerable, windowClock: boss.windowClock },
    };
  });
  const cases = [
    // The last unshortened total is wider than many compact large totals.
    { total: 9999, level: 9998, energy: .99, vulnerable: false },
    { total: 999999, level: 9998, energy: .99, vulnerable: false },
    { total: 1e12, level: 9998, energy: 0, vulnerable: true },
    { total: Number.MAX_SAFE_INTEGER, level: 99989, energy: .99, vulnerable: false },
  ];
  for (const fixture of cases) {
    const hud = await page.evaluate(async fixture => {
      const { shipStats, MAX_BOMBS, MAX_LIVES, MAX_DRONES } = await import('./sim.js');
      const s = tyran.state, p = s.players[0], boss = s.enemies.find(enemy => enemy.boss && !enemy.dead);
      s.level = fixture.level; s.difficulty = 'medium'; s.score = 0; s.credits = 0; tyran.feedback.reset(s);
      s.score = fixture.total; s.credits = fixture.total; s.combo = 99; s.comboTime = 4; s.comboLabel = 'Rampage';
      p.bombs = MAX_BOMBS; p.drones = MAX_DRONES; s.lives = MAX_LIVES;
      p.rapidFireTime = 10; p.invulnerableTime = 10;
      p.fireEnergy = shipStats(s.upgrades).energy * fixture.energy; p.fireEnergyLocked = true;
      boss.vulnerable = fixture.vulnerable; boss.windowClock = 10;
      tyran.feedback.collect(s, [{ type: 'pickup', bonus: 'rapid' }, { type: 'pickup', bonus: 'invulnerable' },
        { type: 'squadron' }, { type: 'rescue' }, { type: 'nova' }]);
      // Refresh presentation without advancing a high-score simulation or
      // spawning a different world; this fixture tests fixed HUD allocation.
      tyran.step(0); __uiFrame();
      // Model the normal expiry of a temporary notice: persistent status and
      // rewards must then fit together with both timed bonuses.
      document.querySelector('#announcement').hidden = true;
      const shown = id => { const el = document.getElementById(id); return !el.closest('[hidden]') && el.getBoundingClientRect().width > 0; };
      return {
        energy: document.querySelector('#p1-energy-status').textContent,
        energyAccessible: document.querySelector('#p1-energy-status').getAttribute('aria-label'),
        boss: document.querySelector('#boss-status').textContent,
        bossAccessible: document.querySelector('#boss-status').getAttribute('aria-label'),
        simultaneous: ['p1-rapid', 'p1-invulnerable', 'boss-hud', 'combat-feedback'].every(shown),
        notices: document.querySelector('#combat-feedback-detail').textContent,
        totals: ['score-value', 'credits-value'].map(id => { const el = document.getElementById(id); return { text: el.textContent, title: el.title, accessible: el.getAttribute('aria-label') }; }),
        rewards: ['combat-feedback-score', 'combat-feedback-credits'].map(id => ({ visible: shown(id), title: document.getElementById(id).title })),
      };
    }, fixture);
    const caseLabel = `${label}-sector-${fixture.level + 1}-totals-${fixture.total}`;
    const exact = new Intl.NumberFormat('en-US').format(fixture.total);
    assert.equal(hud.energy, `↻ ${Math.floor(fixture.energy * 100)}%`);
    assert.equal(hud.energyAccessible, `Recharging · ${Math.floor(fixture.energy * 100)}%`);
    assert.equal(hud.boss, `${fixture.vulnerable ? 'Open' : 'Locked'} · 10.0s`);
    assert.equal(hud.bossAccessible, `${fixture.vulnerable ? 'Core exposed' : 'Armor sealed'} · 10.0s`);
    assert(hud.simultaneous && hud.notices.includes('+2 more'), `${caseLabel}: both timed bonuses, boss and multiple reward notices remain active together`);
    for (const total of hud.totals) {
      assert(total.title.startsWith(exact) && total.accessible.startsWith(exact), `${caseLabel}: compact totals retain their exact accessible value`);
      if (fixture.total === 9999) assert.equal(total.text, exact, 'the widest unshortened counter remains intact');
    }
    assert(hud.rewards.every(reward => reward.visible && reward.title.startsWith(`+${exact}`)), `${caseLabel}: both reward totals retain their exact value`);
    await audit(page, caseLabel, touch);
    assert.deepEqual(await arena(page), stable, `${caseLabel}: long-run content never changes arena geometry`);
  }
  await page.evaluate(() => { tyran.state.players[0].alive = false; tyran.step(0); __uiFrame(); });
  assert.equal(await page.locator('#p1-energy-status').textContent(), 'Offline');
  assert.equal(await page.locator('#p1-energy-status').getAttribute('aria-label'), 'Offline');
  await audit(page, `${label}-offline`, touch);
  assert.deepEqual(await arena(page), stable, 'offline status never changes arena geometry');
  await page.evaluate(original => {
    const s = tyran.state;
    Object.assign(s, original.state); Object.assign(s.players[0], original.pilot);
    Object.assign(s.enemies.find(enemy => enemy.boss && !enemy.dead), original.boss);
    tyran.feedback.reset({ score: 0, credits: 0 });
    tyran.feedback.collect(s, [{ type: 'pickup', bonus: 'rapid' }, { type: 'pickup', bonus: 'invulnerable' }]);
    tyran.step(0); __uiFrame();
  }, original);
}

try {
  for (const touch of [false, true]) {
    const viewports = touch
      ? [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 568, height: 320 }, { width: 667, height: 375 }, { width: 844, height: 390 }, { width: 1024, height: 768 }]
      : [{ width: 1280, height: 720 }, { width: 1200, height: 720 }, { width: 1199, height: 720 },
        { width: 1920, height: 1080 }, { width: 5120, height: 1440 }, { width: 760, height: 600 },
        { width: 601, height: 720 }, { width: 600, height: 720 }];
    const page = await newPage(touch, viewports[0]);
    for (const viewport of viewports) {
      await page.setViewportSize(viewport); await settled(page);
      const beforeLaunch = await arena(page);
      await page.evaluate(() => {
        tyran.launch(7); const s = tyran.state; s.director.hold = true;
        s.players[0].guard = 10000; __uiFrame();
      });
      await settled(page);
      assert.deepEqual(await arena(page), beforeLaunch, 'launch reuses the exact geometry prepared by the menu');
      const stable = await arena(page);
      const quiet = await page.evaluate(() => ({
        announcement: document.querySelector('#announcement').hidden,
        updatesVisible: getComputedStyle(document.querySelector('.flight-updates')).display !== 'none',
        objectiveVisible: !document.querySelector('#objective-hud').hidden && getComputedStyle(document.querySelector('#objective-hud')).display !== 'none',
        missionVisible: tyran.worlds.some(world => document.querySelector('#hud').innerText.includes(world.name)),
      }));
      assert.deepEqual(quiet, { announcement: true, updatesVisible: true, objectiveVisible: true, missionVisible: false }, 'quiet flight shows an actionable objective without world metadata');
      await page.evaluate(async () => {
        const { spawnEnemy, killEnemy } = await import('./sim.js');
        const s = tyran.state, p = s.players[0];
        for (let i = 0; i < 5; i++) killEnemy(s, spawnEnemy(s, 0, 100 + i * 65, 230));
        p.power = 4; p.drones = 2;
        for (const kind of ['rapid', 'invulnerable', 'credit']) s.pickups.push({ x: p.x, y: p.y, age: 0, kind, value: 1234567 });
        spawnEnemy(s, 9, s.width / 2, 200);
        s.events.push({ type: 'boss' }); tyran.step(1 / 60); __uiFrame();
      });
      await settled(page);
      const label = `${touch ? 'touch' : 'desktop'}-${viewport.width}x${viewport.height}`;
      await audit(page, label, touch);
      assert.deepEqual(await arena(page), stable, `${label}: boss, bonuses and reward notices never resize the arena`);
      // Every announcement variant shares the compact overlay updates group.
      for (const type of ['wave', 'challenge', 'phase']) {
        await page.evaluate(type => { tyran.state.events.push({ type, wave: 3, total: 40, kind: 'hive' }); tyran.step(1 / 60); __uiFrame(); }, type);
        await audit(page, `${label}-${type}`, touch);
        assert.deepEqual(await arena(page), stable);
      }
      await page.screenshot({ path: `${output}/${label}.png` });
      const recharge = await page.evaluate(() => {
        const p = tyran.state.players[0]; p.fireEnergy = 0; p.fireEnergyLocked = true; tyran.step(0); __uiFrame();
        const line = document.querySelector('#p1-energy-line'), status = document.querySelector('#p1-energy-status');
        const word = line.querySelector('.hud-secondary'), range = document.createRange(); range.selectNodeContents(status);
        const text = range.getBoundingClientRect(), box = line.getBoundingClientRect();
        const wordVisible = getComputedStyle(word).display !== 'none' && getComputedStyle(word).visibility === 'visible';
        const label = word.getBoundingClientRect(), statusBox = status.getBoundingClientRect();
        return { value: status.textContent, accessible: status.getAttribute('aria-label'), fits: text.left >= box.left - .5 && text.right <= box.right + .5,
          clearsLabel: !wordVisible || label.right <= text.left + .5 || label.bottom <= statusBox.top + .5 || label.top >= statusBox.bottom - .5 };
      });
      assert.match(recharge.value, /^↻ \d+%$/);
      assert.match(recharge.accessible, /Recharging/);
      assert(recharge.fits && recharge.clearsLabel, `${label}: depleted-energy status remains legible inside its instrument`);
      await audit(page, `${label}-recharging`, touch);
      assert.deepEqual(await arena(page), stable, 'depleted-energy text does not resize the arena');
      await page.evaluate(() => { const p = tyran.state.players[0]; p.fireEnergy = 100; p.fireEnergyLocked = false; tyran.step(0); __uiFrame(); });
      await stressLongRunHUD(page, label, touch, stable);
      await page.evaluate(() => { tyran.pause(); __uiFrame(); });
      assert.deepEqual(await arena(page), stable, 'pause preserves the arena geometry');
      await page.evaluate(() => { tyran.pause(); __uiFrame(); });
      assert.deepEqual(await arena(page), stable, 'resume preserves the arena geometry');
      if (touch) {
        const session = await page.context().newCDPSession(page);
        const stick = await page.locator('#touch-stick').boundingBox(), x = stick.x + stick.width / 2, y = stick.y + stick.height / 2;
        const before = await page.evaluate(() => { const p = tyran.state.players[0]; p.x = tyran.state.width / 2; return p.x; });
        await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
        await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 42, y: y - 42, id: 1 }] });
        await page.evaluate(() => __uiAdvance(12));
        assert(await page.evaluate(() => tyran.state.players[0].x) > before, 'the overlaid joystick still steers');
        await audit(page, `${label}-steering`, true);
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

        // One-thumb mode is opt-in, fires even with a neutral held stick,
        // and loses all ownership when paused. No automatic Nova or Plasma.
        await page.evaluate(() => tyran.pause());
        await page.locator('#pause-touch-assist-toggle').click();
        assert.equal(await page.locator('#pause-touch-assist-toggle').getAttribute('aria-pressed'), 'true');
        await page.evaluate(() => { tyran.pause(); tyran.state.players[0].fire = 0; });
        const shotsBefore = await page.evaluate(() => tyran.state.stats.shots);
        await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 8 }] });
        await page.evaluate(() => __uiAdvance(12));
        assert(await page.evaluate(() => tyran.state.stats.shots) > shotsBefore, 'holding the neutral stick fires the primary');
        assert.equal(await page.locator('#touch-fire').getAttribute('data-held'), 'true');
        assert.equal(await page.locator('#touch-secondary').getAttribute('data-held'), 'false');
        assert.equal(await page.locator('#touch-bomb').getAttribute('data-held'), 'false');
        await page.evaluate(() => tyran.pause());
        assert.equal(await page.locator('#touch-fire').getAttribute('data-held'), 'false', 'pause releases assisted fire');
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        assert.equal(await page.locator('#pause-touch-assist-toggle').getAttribute('aria-pressed'), 'true',
          'lifting the old stick finger cannot click a pause setting beneath it');
        await page.locator('#pause-touch-assist-toggle').click();
        assert.equal(await page.locator('#pause-touch-assist-toggle').getAttribute('aria-pressed'), 'false');
        await page.evaluate(() => tyran.pause());
        await session.detach();
      }
      await page.evaluate(async () => {
        const { startChallenge } = await import('./waves.js');
        const { spawnEnemy, killEnemy } = await import('./sim.js');
        const s = tyran.state; s.enemies.length = 0;
        startChallenge(s, spawnEnemy);
        for (const enemy of s.enemies.slice(0, 4)) killEnemy(s, enemy);
        tyran.step(1 / 60); __uiFrame(); __uiAdvance(200);
      });
      assert.equal(await page.locator('#challenge-count').textContent(), '4 / 40 hits', 'the overlaid count follows real challenge kills');
      assert(await page.locator('#announcement').isHidden(), 'the introductory challenge notice expires');
      await audit(page, `${label}-challenge-count`, touch);
      assert.deepEqual(await arena(page), stable, 'the persistent challenge readout never resizes the arena');
      await page.evaluate(() => { tyran.pause(); document.querySelector('#menu-button').click(); __uiFrame(); });
      assert.deepEqual(await arena(page), stable, 'returning to menu keeps prewarming at flight dimensions');
    }
    await page.close();
  }
  assert.deepEqual(errors, [], 'UI layout and controls produce no runtime/resource errors');
  await writeFile(`${output}/results.json`, JSON.stringify(results, null, 2));
  console.log('PASS compact full-screen overlay HUD: desktop, ultrawide, touch portrait/landscape, rendered text fit, long-run totals, simultaneous notices/boss/rewards/bonuses, stable geometry, full-screen uniformly scaled arena, pointer passthrough and working touch steering.');
} finally { await browser.close(); }
