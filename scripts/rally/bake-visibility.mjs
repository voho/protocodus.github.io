// Run against a local static server, e.g. node scripts/rally/bake-visibility.mjs http://localhost:8000 furka
// Rerun after any change to the stage scenery: the game ignores a table whose key no longer matches.
import { writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { chromium } from 'playwright';

const [origin, stageId] = process.argv.slice(2);
if (!stageId) throw new Error('Pass the address of the local site and the id of the stage.');
// Metres between viewpoints, and how far from the centre line the camera may use the table.
const step = 10,
  reach = 6;
const args = ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
if (process.env.RALLY_ANGLE) args.push('--use-angle=' + process.env.RALLY_ANGLE);
const browser = await chromium.launch({ args });
try {
  const context = await browser.newContext({ viewport: { width: 640, height: 360 } });
  await context.route((url) => url.origin !== new URL(origin).origin, (route) => route.abort());
  // A software renderer would otherwise be given the reduced scene. The table must describe the full one.
  await context.addInitScript(() => {
    const getParameter = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function (name) {
      return name === 0x9246 ? 'Visibility bake' : getParameter.call(this, name);
    };
  });
  const workers = Math.max(1, Math.min(4, availableParallelism() - 1));
  const parts = await Promise.all(
    Array.from({ length: workers }, async (_, worker) => {
      const page = await context.newPage();
      page.on('pageerror', (error) => console.error(error));
      await page.goto(new URL('/fun/rally/', origin).href);
      return page.evaluate(
        async ({ stageId, step, reach, worker, workers }) => {
          const [{ createView }, { loadLand, prepareDrivingRoute, STAGES }, { createRouteLayout }, { CARS }, { packVisibility }] =
            await Promise.all(
              ['./view.js', './stages.js', './route.js', './garage.js', './world/visibility.js'].map(
                (module) => import(new URL(module, location.href).href),
              ),
            );
          const stage = STAGES.find((s) => s.id === stageId),
            layout = createRouteLayout(stage);
          await loadLand(layout);
          const route = prepareDrivingRoute(layout);
          document.getElementById('hub').hidden = true;
          document.getElementById('race').hidden = false;
          const view = await createView(document.getElementById('road-view'), stage, route, route, CARS[0], {});
          const rows = Math.floor(route.length / step) + 1;
          const { cells, bits } = await view.bakeVisibility({
            step,
            from: Math.floor((rows * worker) / workers),
            to: Math.floor((rows * (worker + 1)) / workers),
          });
          return { stage: stage.id, cells: cells.length, table: Array.from(packVisibility(cells, step, reach, bits)) };
        },
        { stageId, step, reach, worker, workers },
      );
    }),
  );
  const table = Uint8Array.from(parts[0].table);
  for (const part of parts.slice(1)) {
    if (part.table.length !== table.length || part.table.slice(0, 16).some((v, i) => v !== table[i]))
      throw new Error('The pages did not build the same scenery.');
    for (let i = 16; i < table.length; i++) table[i] |= part.table[i];
  }
  let seen = 0;
  for (let i = 16; i < table.length; i++) for (let b = table[i]; b; b &= b - 1) seen++;
  const rows = (table.length - 16) / Math.ceil(parts[0].cells / 8);
  console.log(`${parts[0].cells} cells, ${rows} rows, ${Math.round(seen / rows)} cells seen per row on average.`);
  await writeFile(new URL(`../../fun/rally/world/visibility-${parts[0].stage}.bin`, import.meta.url), table);
} finally {
  await browser.close();
}
