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

/** Check WCAG contrast ratio with proper alpha compositing across ancestor backgrounds. */
export async function checkContrast(page, selectors, minRatio = 4.5) {
  const list = Array.isArray(selectors) ? selectors : [selectors];
  const { measured, failures } = await page.evaluate(({ list, minRatio }) => {
    const parseRgba = (value) => {
      const m = value && value.match(/[\d.]+/g);
      if (!m || m.length < 3) return [0, 0, 0, 0];
      return [Number(m[0]), Number(m[1]), Number(m[2]), m.length >= 4 ? Number(m[3]) : 1];
    };
    const composite = (fg, bg) => {
      const a = fg[3];
      return [
        fg[0] * a + bg[0] * (1 - a),
        fg[1] * a + bg[1] * (1 - a),
        fg[2] * a + bg[2] * (1 - a),
        1,
      ];
    };
    const lum = (rgb) => {
      const [r, g, b] = rgb.slice(0, 3).map(v => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const measured = [];
    const failures = [];
    for (const selector of list) {
      for (const el of document.querySelectorAll(selector)) {
        const rect = el.getBoundingClientRect();
        if (!rect.width && !rect.height) continue;
        const style = getComputedStyle(el);
        if (style.visibility === 'hidden' || style.display === 'none') continue;
        const text = (el.textContent || '').trim().slice(0, 40);
        if (!text) continue;
        const layers = [];
        for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
          const bg = parseRgba(getComputedStyle(node).backgroundColor);
          if (bg[3] > 0) layers.push(bg);
          if (bg[3] >= 1) break;
        }
        let back = [255, 255, 255, 1];
        for (let i = layers.length - 1; i >= 0; i--) back = composite(layers[i], back);
        const fg = composite(parseRgba(style.color), back);
        const [hi, lo] = [lum(fg), lum(back)].sort((a, b) => b - a);
        const ratio = (hi + 0.05) / (lo + 0.05);
        measured.push({ selector, text, ratio: Number(ratio.toFixed(2)) });
        if (ratio < minRatio) {
          failures.push(`${selector} ("${text}") contrast ${ratio.toFixed(2)}:1 < ${minRatio}:1`);
        }
      }
    }
    return { measured, failures };
  }, { list, minRatio });
  assert.deepEqual(failures, [], `contrast check failed: ${failures.join('; ')}`);
  return measured;
}

/** Validate live-region roles, politeness attributes, unique IDs, and nesting conflicts. */
export async function checkLiveRegions(page) {
  const { regions, failures } = await page.evaluate(() => {
    const validPoliteness = new Set(['polite', 'assertive', 'off']);
    const nodes = [...document.querySelectorAll('[role="status"], [role="alert"], [aria-live]')];
    const seenIds = new Set();
    const failures = [];
    const effectiveOf = (el) => {
      const explicit = el.getAttribute('aria-live');
      if (explicit) return explicit;
      const role = el.getAttribute('role');
      return role === 'alert' ? 'assertive' : role === 'status' ? 'polite' : '';
    };
    const regions = nodes.map(el => {
      const role = el.getAttribute('role') || '';
      const ariaLive = el.getAttribute('aria-live') || '';
      const politeness = effectiveOf(el);
      if (el.id) {
        if (seenIds.has(el.id)) failures.push(`duplicate live region id #${el.id}`);
        seenIds.add(el.id);
      }
      if (ariaLive && !validPoliteness.has(ariaLive)) {
        failures.push(`invalid aria-live="${ariaLive}" on ${el.tagName}${el.id ? '#' + el.id : ''}`);
      }
      if (role === 'status' && ariaLive === 'assertive') {
        failures.push(`conflicting role="status" with aria-live="assertive" on ${el.tagName}${el.id ? '#' + el.id : ''}`);
      }
      if (role === 'alert' && ariaLive === 'polite') {
        failures.push(`conflicting role="alert" with aria-live="polite" on ${el.tagName}${el.id ? '#' + el.id : ''}`);
      }
      let parent = el.parentElement;
      while (parent) {
        if (parent.matches('[role="status"], [role="alert"], [aria-live]')) {
          const parentPoliteness = effectiveOf(parent);
          if (parentPoliteness && politeness && parentPoliteness !== politeness) {
            failures.push(`nested live region politeness mismatch (${politeness} inside ${parentPoliteness}) on ${el.tagName}${el.id ? '#' + el.id : ''}`);
          }
          break;
        }
        parent = parent.parentElement;
      }
      return { id: el.id || null, role: role || null, ariaLive: ariaLive || null, politeness };
    });
    return { regions, failures };
  });
  assert.deepEqual(failures, [], `live region check failed: ${failures.join('; ')}`);
  return { count: regions.length, regions };
}
