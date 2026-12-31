import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Check the actual tracker with Google requests intercepted by the browser tests.
export async function toolEvents(page, tool) {
  const { direct, layer } = await page.evaluate(id => {
    const relevant = name => name?.startsWith(id + '_') || name === 'ui_action';
    const prefix = 'protocodus.';
    return {
      direct: window.dataLayer.filter(e => e[0] === 'event' && relevant(e[1])).map(e => e[1]),
      layer: window.dataLayer.filter(e => e.event?.startsWith(prefix) && relevant(e.event.slice(prefix.length)))
        .map(e => [e.event.slice(prefix.length), e.analytics]),
    };
  }, tool);
  assert.deepEqual(direct, layer.map(([name]) => name), 'one GA command per tool event');
  for (const [, params] of layer) assert.equal(params.product_id, tool);
  return layer;
}

export async function checkBatch(page, tool, depth) {
  const events = async () => (await toolEvents(page, tool)).filter(([name]) => name === tool + '_download').length;
  const before = await events();
  const files = [];
  const button = `#save-all [data-format="wav_${depth}"]`;
  await Promise.all([
    page.waitForEvent('download', file => files.push(file) === 4),
    page.click(button),
  ]);
  await page.waitForSelector(button + ':enabled');
  assert.equal(new Set(files.map(file => file.suggestedFilename())).size, 4);
  for (const file of files) assert.equal((await readFile(await file.path())).readUInt16LE(34), depth);
  assert.equal(await events(), before + 4, 'each batch file is counted once');
}

export async function checkResponsiveOverflow(page, widths = [320, 375, 390, 768, 1024], height = 844) {
  for (const width of widths) {
    await page.setViewportSize({ width, height });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `no sideways scrolling at ${width}px`);
  }
}

export async function checkTouchTargets(page, selectors, minSize = 44) {
  const list = Array.isArray(selectors) ? selectors : [selectors];
  const failures = await page.evaluate(({ list, minSize }) => {
    const bad = [];
    for (const selector of list) {
      for (const el of document.querySelectorAll(selector)) {
        const rect = el.getBoundingClientRect();
        if (!rect.width && !rect.height) continue;
        const style = getComputedStyle(el);
        if (style.visibility === 'hidden' || style.display === 'none') continue;
        if (rect.height < minSize - 0.5 || rect.width < minSize - 0.5) {
          const name = (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 32);
          bad.push(`${selector} ("${name}") is ${Math.round(rect.width)}x${Math.round(rect.height)}px`);
        }
      }
    }
    return bad;
  }, { list, minSize });
  assert.deepEqual(failures, [], `touch targets must be >=${minSize}px: ${failures.join('; ')}`);
}

export async function checkFocusVisible(page, selector) {
  const loc = page.locator(selector).first();
  await loc.scrollIntoViewIfNeeded();
  // Set keyboard interaction modality so browsers activate :focus-visible on focus().
  await page.keyboard.press('Shift');
  await loc.focus();
  const result = await loc.evaluate(el => {
    const style = getComputedStyle(el);
    return {
      matches: el.matches(':focus-visible'),
      outlineStyle: style.outlineStyle,
      outlineWidth: parseFloat(style.outlineWidth) || 0,
      boxShadow: style.boxShadow,
    };
  });
  assert.ok(
    result.matches && ((result.outlineStyle !== 'none' && result.outlineWidth >= 1) || result.boxShadow !== 'none'),
    `expected visible focus indicator on ${selector}, got ${JSON.stringify(result)}`,
  );
  return result;
}

export async function checkFileButtons(page) {
  const button = page.locator('.rows .file-download').first();
  await page.mouse.move(0, 0);
  await button.hover();
  await page.waitForFunction(() => {
    const [first, next] = document.querySelectorAll('.rows .file-download');
    const style = getComputedStyle(first);
    return style.backgroundColor !== getComputedStyle(next).backgroundColor && style.color === 'rgb(255, 255, 255)';
  });
  await page.mouse.move(0, 0);
  // End on 390x844 so callers that capture phone.png right after stay at mobile width.
  for (const width of [320, 375, 768, 1024, 390]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `no sideways scrolling at ${width}px`);
    assert.ok(await page.locator('.file-download').evaluateAll(buttons => buttons.every(button => {
      const icon = button.querySelector('svg').getBoundingClientRect();
      const label = button.querySelector('.format-name').getBoundingClientRect();
      return icon.width > 0 && icon.right < label.left && button.clientHeight >= 44 && button.scrollWidth <= button.clientWidth;
    })), `file buttons are tappable with an icon on the left at ${width}px`);
  }
}

const luminance = (rgb) => {
  const [r, g, b] = rgb.map(v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** Every switched-on button must stay readable, also under the pointer. */
export async function checkPressedButtons(page) {
  const buttons = page.locator('.tool-studio button[aria-pressed="true"]:visible');
  assert.ok(await buttons.count() > 0);
  for (const button of await buttons.all()) {
    for (const hover of [false, true]) {
      if (hover) await button.hover();
      else await page.mouse.move(0, 0);
      await page.waitForTimeout(250); // Colours fade.
      const { text, back, name } = await button.evaluate(el => {
        const parse = value => value.match(/[\d.]+/g).map(Number);
        const style = getComputedStyle(el);
        let node = el;
        while (parse(getComputedStyle(node).backgroundColor)[3] === 0) node = node.parentElement;
        return { name: el.textContent.trim(), text: parse(style.color).slice(0, 3), back: parse(getComputedStyle(node).backgroundColor).slice(0, 3) };
      });
      const [hi, lo] = [luminance(text), luminance(back)].sort((a, b) => b - a);
      assert.ok((hi + 0.05) / (lo + 0.05) >= 4.5, `"${name}" is readable when on${hover ? ' and hovered' : ''}`);
    }
  }
}

/** On wide screens the row's downloads sit under its waveform only, clear of the row's own controls. */
export async function checkDownloadAlignment(page, row, paper, control) {
  const box = selector => page.locator(`${row} ${selector}`).first().boundingBox();
  const [formats, wave, left] = await Promise.all([box('.formats'), box(paper), box(control)]);
  assert.ok(Math.abs(formats.x - wave.x) <= 2 && formats.x + formats.width <= wave.x + wave.width + 2, 'downloads line up with the waveform');
  assert.ok(formats.y >= wave.y + wave.height, 'downloads are below the waveform');
  assert.ok(left.x + left.width <= formats.x, `no download below ${control}`);
}
