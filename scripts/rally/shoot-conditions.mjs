// Prints the hub's pictures of a playable stage, one for each condition.
// Run against a local static server, e.g. node scripts/rally/shoot-conditions.mjs http://localhost:8000 furka [condition ...]
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { CONDITIONS } from '../../fun/rally/conditions.js';

const [origin, stageId, ...ids] = process.argv.slice(2);
// Where the car stands, the folder under art/, and whether it drives the other way.
const scene = {
  czech: { distance: 3740, folder: '' },
  iowa: { distance: 922, folder: 'iowa/' },
  furka: { distance: 4218, folder: 'furka/' },
  alsace: { distance: 1302, folder: 'alsace/' },
  andalusia: { distance: 3264, folder: 'andalusia/' },
  provence: { distance: 4325, folder: 'provence/' },
  tuscany: { distance: 1270, folder: 'tuscany/' },
  ireland: { distance: 3881, folder: 'ireland/' },
  nevada: { distance: 1063, folder: 'nevada/' },
  bretagne: { distance: 155, reverse: true, folder: 'bretagne/' },
  vietnam: { distance: 3303, folder: 'vietnam/' },
}[stageId];
if (!scene) throw new Error('Pass the address of the local site and the id of the stage.');
const args = ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
if (process.env.RALLY_ANGLE) args.push('--use-angle=' + process.env.RALLY_ANGLE);
const browser = await chromium.launch({ args });
try {
  const conditions = ids.length ? ids : CONDITIONS.map(c => c.id);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  // A software renderer would otherwise be given the reduced scene.
  await page.addInitScript(() => {
    const getParameter = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function (name) {
      return name === 0x9246 ? 'Stage photographer' : getParameter.call(this, name);
    };
  });
  await page.goto(new URL('/fun/rally/', origin).href);
  const sets = await page.evaluate(async ({ conditions, stageId, distance, reverse }) => {
    const [{ createView }, { loadLand, prepareDrivingRoute, STAGES }, { createRouteLayout }, { CARS }, { createVehicle, resetVehicle }, { conditionById }, { driveRoute }] =
      await Promise.all(
        ['view', 'stages', 'route', 'garage', 'physics', 'conditions', 'run'].map(
          (module) => import(new URL(`./${module}.js`, location.href).href),
        ),
      );
    const stage = STAGES.find((s) => s.id === stageId), car = CARS[1];
    const layout = createRouteLayout(stage);
    await loadLand(layout);
    const base = prepareDrivingRoute(layout), route = driveRoute(base, reverse);
    document.getElementById('hub').hidden = true;
    document.getElementById('race').hidden = false;
    const canvas = document.getElementById('road-view');
    // Change weather like the hub. Building six copies of a stage at once
    // can exhaust graphics memory on a densely planted route.
    const pictures = {}, { signal } = new AbortController();
    const view = await createView(canvas, stage, base, route, car, { signal, condition: conditionById(conditions[0]) });
    for (const [i, id] of conditions.entries()) {
      const condition = conditionById(id);
      view.film(null);
      if (i) await view.configure(route, car, { signal, condition });
      const state = createVehicle(car, stage, route, condition);
      await view.startingGrid(state);
      resetVehicle(state, route, distance, car.mass);
      Object.assign(state, { speed: 22, steer: 0.12, roll: -0.02 });
      const p = route.sample(state.distance + 9), across = Math.cos(p.heading), along = Math.sin(p.heading);
      const x = p.x + across * 3.4, z = p.z + along * 3.4;
      view.film({
        eye: { x, y: route.heightAt(x, z, p.distance) + 1, z },
        target: { x: state.x + across * 1.9, y: state.y + 1.3, z: state.z + along * 1.9 },
        fov: 50,
      });
      // Many slightly shifted frames make one clean print.
      for (let i = 0; i < 16; i++) view.draw(state, 0, false);
      const print = (width, height, quality, ...crop) => {
        const paper = Object.assign(document.createElement('canvas'), { width, height });
        const ctx = paper.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(canvas, ...crop, 0, 0, width, height);
        return paper.toDataURL('image/webp', quality).split(',')[1];
      };
      pictures[id] = { '': print(1920, 1080, 0.74, 0, 0, 1920, 1080), '-small': print(480, 270, 0.78, 660, 340, 1120, 630) };
      if (stageId === 'czech' && id === 'day') pictures[id].card = print(880, 495, .86, 0, 0, 1920, 1080);
    }
    view.dispose();
    return pictures;
  }, { conditions, stageId, ...scene });
  for (const [id, pictures] of Object.entries(sets))
    for (const [suffix, data] of Object.entries(pictures)) {
      const file = suffix === 'card' ? 'rally-card' : scene.folder + id + suffix;
      await writeFile(new URL(`../../fun/rally/art/${file}.webp`, import.meta.url), Buffer.from(data, 'base64'));
    }
} finally {
  await browser.close();
}
