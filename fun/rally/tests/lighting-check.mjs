import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { finishSteps } from '../world/construction.js';
import { stageSkylight } from '../world/skylight.js';
import { approachSight, sightRanges, terrainSteps } from '../world/sight.js';
import { fieldMargins } from '../world/grass-surface.js';

const three = new URL('../../../assets/vendor/three/three.module.min.js', import.meta.url).href;
registerHooks({ resolve: (id, context, next) => id === 'three' ? { url: three, shortCircuit: true } : next(id, context) });
const { DirectionalLight, Group, Scene, Vector3 } = await import('three');
const { carShadow, outsideShadowCache, positionShadow, sunDirection } = await import('../world/daylight.js');

function bake(software, placeCover) {
  const field = stageSkylight({ minX: -20, minZ: -20, maxX: 20, maxZ: 20 }, new Vector3(0, .125, -1).normalize(), software);
  for (let z = -20; z <= 20; z += 2)
    for (let x = -20; x <= 20; x += 2) field.terrain(x, 0, z);
  placeCover?.(field);
  finishSteps(field.bake());
  return field.sample;
}

const wall = field => field.cover(0, -6, 5, 2, 10);
const open = bake(true);
const shade = bake(true, wall);
const hardware = bake(false, wall);
const trees = bake(true, field => field.cover(0, -6, 5, 2, 10, 3));
const summit = bake(true, field => {
  wall(field);
  field.cover(0, -6, 5, 2, 17, 11);
});
const ridge = bake(true, field => field.terrain(0, 3, -6));
assert.equal(open(0, 0), 1);
assert.ok(shade(0, 0) < open(0, 0));
assert.ok(shade(0, 0, 1) < .1 && shade(0, -12, 1) === 1, 'a wall shadows only the side facing away from the sun');
assert.ok(ridge(0, 0, 1) < .1, 'the hill interrupts grazing sunlight');
assert.equal(trees(0, 0, 1), 1, 'sunlight passes beneath the crown');
assert.equal(summit(0, 0, 1), shade(0, 0, 1), 'the wall below a tree still blocks low rays');
assert.ok(trees(0, 20, 1) < .5, 'the same ray crosses foliage further away');
assert.equal(hardware(0, 0), shade(0, 0));
assert.equal(hardware(0, 0, 1), 1, 'hardware shadow maps supply direct visibility exactly once');
assert.equal(shade(5, 0, 1), (shade(4, 0, 1) + shade(6, 0, 1)) / 2);
assert.equal(shade(-500, 300), 1);

const light = new DirectionalLight();
light.shadow.mapSize.setScalar(1536);
Object.assign(light.shadow.camera, { left: -34, right: 34, bottom: -18, top: 18 });
const centre = new Vector3(231.354, 28.19, -856.29);
positionShadow(light, centre, 174);
const right = new Vector3(sunDirection.z, 0, -sunDirection.x).normalize();
const up = new Vector3().crossVectors(sunDirection, right);
const target = light.target.position;
for (const [axis, span] of [[right, 68], [up, 36]]) {
  const texel = target.dot(axis) * 1536 / span;
  assert.ok(Math.abs(texel - Math.round(texel)) < 1e-8, 'map remains aligned to texels on both axes');
}
const moved = (axis, d) => target.clone().addScaledVector(axis, d);
assert.ok(!outsideShadowCache(light, moved(sunDirection, 12)), 'reuse depth when travelling along the light');
assert.ok(outsideShadowCache(light, moved(up, 5)));
assert.ok(outsideShadowCache(light, moved(right, 9)));
assert.ok(!outsideShadowCache(light, moved(right, 9), true));
assert.ok(outsideShadowCache(light, moved(sunDirection, 70), true));

const scene = new Scene(), car = new Group(), broad = new DirectionalLight();
const passes = [];
const vehicleLight = carShadow(scene, {
  shadowPass: (vehicle, far) => passes.push([vehicle, far, car.visible]),
  endShadows: () => passes.push('colour'),
}, broad, () => car);
const marker = scene.children[0];
function renderShadows() {
  for (const source of [light, broad, vehicleLight])
    marker.onBeforeShadow(null, marker, null, source.shadow.camera);
  scene.onAfterRender();
}
renderShadows();
assert.deepEqual(passes, [[false, false, false], [false, true, false], [true, false, true], 'colour']);
assert.ok(car.visible);
car.visible = false;
renderShadows();
assert.ok(!car.visible && !passes.at(-2)[2], 'sector warm-up keeps the car out of every pass');
vehicleLight.userData.disposeMarker();
assert.ok(!scene.children.includes(marker));
// The quality controller can change direction before the last fade is done.
const shrinking = approachSight(1, 0, 1 / 60);
assert.ok(shrinking < 1 && shrinking > .98);
assert.ok(approachSight(shrinking, 1, 1 / 60) > shrinking);
assert.equal(approachSight(.999, 1, 1), 1);
assert.ok(approachSight(1, 0, 5) > .9, 'a stalled frame cannot remove the whole treeline');
assert.equal(sightRanges(0).blades, 0);
for (let i = 1; i <= 20; i++) {
  const ranges = sightRanges(i / 20), previous = sightRanges((i - 1) / 20);
  for (const key of Object.keys(ranges)) {
    if (key !== 'ground') assert.ok(ranges[key] >= previous[key], key);
  }
  assert.ok(ranges.ground.every((d, j) => d >= previous.ground[j] && (!j || d > ranges.ground[j - 1])));
  assert.ok(ranges.branches < ranges.crowns && ranges.rowModels < ranges.rows && ranges.tufts < ranges.grass);
}

// A saddle distinguishes the two possible diagonals. The final surface
// must match the coarsest grid even at the boundary with an outer tile.
for (const n of [16, 64]) {
  const vertices = [], pitch = n + 1, step = n / 8;
  for (let z = 0; z <= n; z++) for (let x = 0; x <= n; x++) {
    const u = x / step, v = z / step;
    vertices.push(u, u * v, v);
  }
  const changes = terrainSteps(vertices, n);
  for (let z = 0; z <= n; z++) for (let x = 0; x <= n; x++) {
    const k = (z * pitch + x) * 3;
    let y = vertices[k + 1];
    for (let level = 0; level < 3; level++) {
      y += changes[k + level];
      const grid = Math.max(1, n / (32 >> level));
      const a = x % grid, b = z % grid;
      const expected = (x * z + Math.min(a, b) * (grid - Math.max(a, b))) / (step * step);
      assert.equal(y, expected, 'terrain reaches the next mesh before its vertices disappear');
    }
  }
}

const shelf = { x: 0, z: 0, sx: 12, sz: 6, cutHeight: 8 };
const margins = fieldMargins({ fences: [], drives: [], reservations: [shelf] });
assert.equal(margins.cutBank(0, 0, 4, 18), 8, 'clear the uphill veranda');
assert.equal(margins.cutBank(0, 0, 4, 6), 6, 'preserve the downhill bank');
assert.equal(margins.cutBank(0, 0, 0, 18), 18, 'preserve the driving line');
assert.equal(margins.cutBank(50, 0, 4, 18), 18, 'preserve the hillside beyond the building');
console.log('Rally skylight, shadow, sight range and terrain checks passed.');
