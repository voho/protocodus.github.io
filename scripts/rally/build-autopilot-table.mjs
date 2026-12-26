// Finds how hard the autopilot can push along every stage, and writes fun/rally/autopilot-table.js.
// Run against a local static server: node scripts/rally/build-autopilot-table.mjs http://localhost:8000 [stage...]
// It starts from the lines already in the table, so a second run improves them.
// Named stages are driven again and the others keep their lines.
// Run it after changing the physics, the route, the conditions, the scenery, crew.js or autopilot.js.
import { registerHooks } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

const three = new URL('../../assets/vendor/three/three.module.min.js', import.meta.url).href;
registerHooks({ resolve: (id, context, next) => (id === 'three' ? { url: three, shortCircuit: true } : next(id, context)) });
const [{ autopilotLine, createAutopilot, leastPush, mostPush, pushCount, pushKey, pushSpacing, readPush, writePush }, { createVehicle, stepVehicle }, { createRoute, loadLand, STAGES }, { createRouteLayout }, { createTiming, driveRoute }, { CARS }, { CONDITIONS }] = await Promise.all(
  ['autopilot', 'physics', 'stages', 'route', 'run', 'garage', 'conditions'].map((name) => import(`../../fun/rally/${name}.js`)),
);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const dt = 1 / 120;
// Seconds that a metre off the road or a full crash is worth.
const penalty = 4;

// Drives the stage once. `at` is when the car reached each point of the table,
// and `harm` how badly it strayed or crashed on the way to the next one.
function drive({ car, stage, route, condition, line }, push, nudge = 0) {
  const autopilot = createAutopilot({ car, stage, route, condition, push, line }), state = createVehicle(car, stage, route, condition);
  const timing = createTiming(route), input = {}, road = {}, count = push.length;
  const at = new Float64Array(count + 1).fill(NaN), harm = new Float64Array(count + 1);
  state.x += nudge * 0.3;
  state.heading += nudge * 0.01;
  at[0] = 0;
  let time = 0, reached = 0, impact = 0;
  while (!timing.finished && time < 420 && !state.recoveries) {
    autopilot(state, input);
    if (nudge) input.steer = clamp(input.steer + nudge * 0.05 * Math.sin(time * 7 + nudge * 3), -1, 1);
    stepVehicle(state, input, dt, car, stage, route);
    time += dt;
    timing.advance(state);
    const here = Math.floor(state.distance / pushSpacing);
    while (reached < here) at[++reached] = time;
    // The middle of the car stays inside the edge of the road.
    route.sampleInto(state.distance, road);
    harm[here] = Math.max(harm[here], Math.abs(state.lateral) - road.width / 2 + 0.2);
    if (state.impact > impact + 0.02) harm[here] += state.impact;
    impact = state.impact;
    if (Math.abs(state.lateral) > 9) break;
  }
  if (timing.finished) at.fill(time, reached + 1);
  const strayed = harm.reduce((sum, value) => sum + value, 0);
  return { at, harm, strayed, time, score: timing.finished ? time + penalty * strayed : Infinity };
}

// Less push ahead of every place where one of these runs strayed.
const easeOff = (push, runs) => push.map((v, i) => (runs.some(({ harm }) => [0, 1, 2].some((ahead) => harm[i + ahead] > 0.12)) ? Math.max(leastPush, v - 0.03) : v));

// Tries a little more or less push at every sixth point at once. The car feels
// each change for a few hundred metres only, so one run judges them all.
function learn(run, starts, runs) {
  const apart = 6, count = starts[0].length, step = new Float64Array(count).fill(0.08), way = new Int8Array(count).fill(1);
  let push, best, used = 0;
  for (let start of starts) {
    let result = drive(run, start);
    for (let tries = 0; result.score === Infinity && tries < 12; tries++) result = drive(run, (start = easeOff(start, [result])));
    if (!best || result.score < best.score) [push, best] = [start, result];
  }
  if (best.score === Infinity) throw new Error('No safe start.');
  for (let first = 0; used < runs; first = (first + 1) % apart) {
    const trial = Float64Array.from(push), changed = [];
    for (let i = first; i < count; i += apart) {
      trial[i] = clamp(push[i] + way[i] * step[i], leastPush, mostPush - 0.02);
      changed.push(i);
    }
    const result = drive(run, trial);
    used++;
    const kept = changed.filter((i) => {
      const from = Math.max(0, i - 2), to = Math.min(count, i + 4);
      let gain = best.at[to] - best.at[from] - (result.at[to] - result.at[from]);
      for (let k = from; k < to; k++) gain -= penalty * (result.harm[k] - best.harm[k]);
      if (gain > 0.002) return true;
      way[i] *= -1;
      if (way[i] > 0) step[i] = Math.max(0.02, step[i] * 0.6);
      return false;
    });
    if (!kept.length) continue;
    const next = Float64Array.from(push);
    for (const i of kept) next[i] = trial[i];
    const check = kept.length === changed.length ? result : drive(run, next);
    if (check !== result) used++;
    if (check.score < best.score) [push, best] = [next, check];
  }
  // A start from a slightly different place, and a hand that trembles, must not
  // end in the trees either. Ease off ahead of every spot where one did.
  let safest;
  for (let round = 0; round < 16; round++) {
    push = Float64Array.from(readPush(writePush(push)));
    best = drive(run, push);
    const all = [best, ...[-1, -0.5, 0.5, 1].map((nudge) => drive(run, push, nudge))];
    const worst = Math.max(...all.map(({ score, strayed }) => (score < Infinity ? strayed : Infinity)));
    if (!safest || worst < safest.worst) safest = { push, best, worst };
    if (worst < 0.8) break;
    push = easeOff(push, all);
  }
  if (safest.worst === Infinity) throw new Error('No safe line.');
  return safest;
}

if (!isMainThread) {
  const { stageId, reverse, carId, obstacles, table } = workerData;
  const stage = STAGES.find(({ id }) => id === stageId), car = CARS.find(({ id }) => id === carId);
  await loadLand(createRouteLayout(stage));
  const base = createRoute(stage);
  for (const obstacle of obstacles) if (obstacle.joined !== undefined) obstacle.joined = obstacles[obstacle.joined];
  base.obstacles.push(...obstacles);
  const route = driveRoute(base, reverse), line = autopilotLine(route);
  const plain = new Float64Array(pushCount(route)).fill(0.92);
  let last;
  for (const condition of CONDITIONS) {
    const key = pushKey(stage, reverse, condition, car), known = table[key];
    const starts = [plain, last, known?.length === plain.length && Float64Array.from(readPush(known))].filter(Boolean);
    const { push, best } = learn({ car, stage, route, condition, line }, starts, starts.length > 1 ? 45 : 80);
    last = push;
    parentPort.postMessage([key, writePush(push), best.time, best.strayed]);
  }
} else {
  const [origin, ...wanted] = process.argv.slice(2);
  if (!origin) throw new Error('Pass the address of the local site.');
  const table = { ...(await import('../../fun/rally/autopilot-table.js')).PUSH };
  const stages = STAGES.filter(({ id }) => !wanted.length || wanted.includes(id)), obstacles = {};
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    for (const { id } of stages) obstacles[id] = await readObstacles(browser, origin, id);
  } finally {
    await browser.close();
  }
  const jobs = stages.flatMap(({ id }) => [false, true].flatMap((reverse) => CARS.map((car) => ({ stageId: id, reverse, carId: car.id, obstacles: obstacles[id], table }))));
  await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, async () => {
    for (let job; (job = jobs.shift()); ) await new Promise((done, fail) => {
      const worker = new Worker(fileURLToPath(import.meta.url), { workerData: job });
      worker.on('message', ([key, push, time, strayed]) => {
        table[key] = push;
        console.log(key, time.toFixed(2), strayed.toFixed(2));
      });
      worker.on('error', fail);
      worker.on('exit', done);
    });
  }));
  const rows = Object.keys(table).sort().map((key) => `  '${key}': '${table[key]}',`);
  await writeFile(new URL('../../fun/rally/autopilot-table.js', import.meta.url),
    `// Generated by scripts/rally/build-autopilot-table.mjs. autopilot.js reads the digits.\nexport const PUSH = {\n${rows.join('\n')}\n};\n`);
  console.log(`${rows.length} rows.`);
}

// The trees, walls and posts that the car can hit only exist once the scenery is built.
async function readObstacles(browser, origin, stageId) {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  // A software renderer would otherwise be given the reduced scene.
  await page.addInitScript(() => {
    const getParameter = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function (name) {
      return name === 0x9246 ? 'Autopilot' : getParameter.call(this, name);
    };
  });
  await page.goto(new URL('/fun/rally/', origin).href);
  const found = await page.evaluate(async (stageId) => {
    const [{ createView }, { loadLand, prepareDrivingRoute, STAGES }, { createRouteLayout }, { CARS }] = await Promise.all(
      ['view', 'stages', 'route', 'garage'].map((module) => import(new URL(`./${module}.js`, location.href).href)),
    );
    const stage = STAGES.find((s) => s.id === stageId), layout = createRouteLayout(stage);
    await loadLand(layout);
    const route = prepareDrivingRoute(layout);
    document.getElementById('hub').hidden = true;
    document.getElementById('race').hidden = false;
    await createView(document.getElementById('road-view'), stage, route, route, CARS[0], {});
    return route.obstacles.map(({ x, z, radius, drag, mass, holds, joined }) => ({ x, z, radius, drag, mass, holds, joined: joined && route.obstacles.indexOf(joined) }));
  }, stageId);
  await page.close();
  return found;
}
