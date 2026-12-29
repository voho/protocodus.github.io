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
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'no sideways scrolling');
    assert.ok(await page.locator('.file-download').evaluateAll(buttons => buttons.every(button => {
      const icon = button.querySelector('svg').getBoundingClientRect();
      const label = button.querySelector('.format-name').getBoundingClientRect();
      return icon.width > 0 && icon.right < label.left && button.clientHeight >= 44 && button.scrollWidth <= button.clientWidth;
    })), 'file buttons are tappable with an icon on the left');
  }
}
