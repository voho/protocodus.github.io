import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { STAGES, createRouteLayout } from '../route.js';
import { CONDITIONS } from '../conditions.js';
import { finishSteps } from '../world/construction.js';
import { stageSkylight } from '../world/skylight.js';
import { approachSight, branchFraction, sightRanges, terrainIndices, terrainSteps } from '../world/sight.js';
import { openWoodland } from '../world/flora/woodland.js';
import { cropSurface, fieldEdge, fieldPigment, packPigment, ripeness, tramlines, tuftRoots } from '../world/geology/fields.js';
import { CLOVER, CORN, HAY, PLOUGHED, RICE, SOY, WHEAT, YARD, cropAt, smooth } from '../world/geology/surface.js';
import { fieldMargins } from '../world/grass-surface.js';
import { gradeLane, stairLane } from '../world/architecture/hillside.js';
import { crownDimensions } from '../world/flora/impostors.js';
import { views as northern } from '../world/flora/tree-views.js';
import { views as southern } from '../world/flora/southern/tree-views.js';

const three = new URL('../../../assets/vendor/three/three.module.min.js', import.meta.url).href;
registerHooks({ resolve: (id, context, next) => id === 'three' ? { url: three, shortCircuit: true } : next(id, context) });
const { BoxGeometry, Color, DirectionalLight, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshBasicMaterial, Scene, Vector3 } = await import('three');
const { plantBatches } = await import('../world/plant-batches.js');
const { footpath } = await import('../world/architecture/driveways.js');
const { fillFarTuftLimits, fillTuftLevels, tuftTiers } = await import('../world/grassland.js');
const { carShadow, outsideShadowCache, positionShadow, setDaylight, stageUniforms, sunDirection } = await import('../world/daylight.js');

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

// The reflection probe is registered with the pond, before any of the
// surrounding canopy has been planted. It must see the final heights.
{
  let shore;
  bake(false, field => {
    shore = field.shoreline(0, 3, 0, 8);
    field.terrain(-2, 4, 0);
    field.cover(0, 0, 1, 1, 11, 6);
    field.terrain(2, 50, 0);
  });
  assert.deepEqual([shore.left, shore.top], [-9, -9], 'texel centres are registered to the two-metre grid');
  assert.deepEqual([...shore.data.slice(34, 38)], [0, 24, 80, 255], 'saturate both ends of the relative height range');
}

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
assert.ok(sightRanges(0).skyline >= 1700);
assert.ok(sightRanges(1).skyline >= 2400);
assert.ok(sightRanges(0).branches >= 40 && sightRanges(1).branches >= 100);
assert.ok(branchFraction(2) < branchFraction(10) && branchFraction(10) < branchFraction(16));
assert.ok(branchFraction(2) * sightRanges(0).branches >= 36, 'small trees keep their branches on the approach');
assert.equal(branchFraction(24), 1, 'a tall tree cannot outgrow the CPU cell range');
for (const hz of [24, 30, 60, 120]) {
  let sight = 1;
  for (let frame = 0; frame < hz; frame++) {
    const next = approachSight(sight, 0, 1 / hz);
    assert.ok(sightRanges(sight).branches - sightRanges(next).branches < 1.25, 'a dropped frame cannot skip the branch fade');
    sight = next;
  }
  assert.ok(Math.abs(sight - .54) < 1e-8, 'a second of falling quality covers the same distance at every frame rate');
}
const projections = new Set();
for (const atlas of [northern, southern]) {
  assert.ok(atlas.columns * atlas.rows >= atlas.views * Object.keys(atlas.spans).length);
  assert.ok(atlas.tile * Math.max(atlas.columns, atlas.rows) <= 2048);
  assert.ok(atlas.views >= 8 && atlas.border >= 8);
  for (const [key, span] of Object.entries(atlas.spans)) {
    assert.ok(span >= .999 && span <= 1.5, 'the projected width encloses the same crown in every view');
    projections.add(key);
  }
}
assert.deepEqual(projections, new Set(Object.keys(crownDimensions).map(name => 'flora/' + name)));
for (let i = 1; i <= 20; i++) {
  const ranges = sightRanges(i / 20), previous = sightRanges((i - 1) / 20);
  for (const key of Object.keys(ranges)) {
    if (key !== 'ground') assert.ok(ranges[key] >= previous[key], key);
  }
  assert.ok(ranges.ground.every((d, j) => d >= previous.ground[j] && (!j || d > ranges.ground[j - 1])));
  assert.ok(.78 * ranges.skyline > ranges.crowns, 'the silhouette is opaque before its crown leaves');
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

// All interior edges in each road-cutting mesh must have a matching
// neighbour. Use a bend that crosses several 8 m and 4 m cell boundaries.
for (const stride of [1, 2, 4]) {
  const edges = new Map(), margins = [];
  const x = i => i % 65, z = i => Math.floor(i / 65);
  for (let i = 0; i < 65 * 65; i++) margins.push(Math.abs(Math.hypot(x(i), z(i)) * 2 - 66) - 3, 0, 0, 0);
  const indices = terrainIndices(64, stride, margins);
  let area = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    const twice = (z(b) - z(a)) * (x(c) - x(a)) - (x(b) - x(a)) * (z(c) - z(a));
    assert.ok(twice > 0, 'upward-facing terrain');
    area += twice / 2;
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      const key = Math.min(p, q) * 65 ** 2 + Math.max(p, q);
      edges.set(key, (edges.get(key) || 0) + 1);
    }
  }
  assert.equal(area, 64 ** 2);
  for (const [key, count] of edges) {
    const p = Math.floor(key / 65 ** 2), q = key % 65 ** 2;
    const boundary = (x(p) === x(q) && x(p) % 64 === 0) || (z(p) === z(q) && z(p) % 64 === 0);
    assert.equal(count, boundary ? 1 : 2);
    if (margins[p * 4] < 6) assert.ok(Math.hypot(x(q) - x(p), z(q) - z(p)) <= Math.SQRT2);
  }
  if (stride > 1) assert.ok(indices.length < 6 * 64 ** 2, 'still simplify the open slopes');
}

const survey = { x: -18, z: 42, width: 2, height: 2, step: 24, packed: btoa(String.fromCharCode(1, 241)) };
const cover = openWoodland(survey);
assert.equal(cover(-6, 54), .5);
assert.equal(cover(-6, 60), .75);
assert.equal(cover(10, 54), 0);
assert.throws(() => openWoodland({ ...survey, width: 3 }), /Invalid woodland/);

// A larger draw range is useless if the source raster ends at the edge
// of the road survey. Check the real data used by each wooded stage.
for (const stage of STAGES) {
  if (stage.id === 'nevada') continue;
  const { woodland: grid } = await import(`../world/regions/${stage.id}/woodland.js`);
  const { minX, minZ, maxX, maxZ } = createRouteLayout(stage).bounds;
  const { x, z, width, height, step } = grid;
  assert.ok(Math.min(minX - x, minZ - z, x + (width - 1) * step - maxX,
    z + (height - 1) * step - maxZ) >= 2220, stage.id + ' skyline coverage');
  const sample = openWoodland(grid);
  let trees = false;
  for (let i = 0; i < width && !trees; i += 4) for (let j = 0; j < height; j += 4) {
    const east = x + i * step, south = z + j * step;
    if (Math.max(east - maxX, minX - east, south - maxZ, minZ - south) < 600) continue;
    if (sample(east, south) > .24) { trees = true; break; }
  }
  assert.ok(trees, stage.id + ' has trees outside the roadside survey');
}

// The menu can change weather on an already planted stage. Exercise the
// same shared value after leaving each autumn preset, including in snow.
{
  const land = { clarity: 1, mistTop: 1e5, mistLayer: [4, 24] };
  const tint = (id, leafFall = 1) => {
    setDaylight(CONDITIONS.find(c => c.id === id), { ...land, leafFall });
    return stageUniforms.uAutumn.value;
  };
  const mist = tint('mist');
  assert.ok(mist > .5 && mist < 1);
  assert.equal(tint('day'), 0);
  assert.ok(tint('rain') > mist);
  assert.equal(tint('mist', .36), mist * .36);
  for (const { id } of CONDITIONS) if (id !== 'rain' && id !== 'mist') assert.equal(tint(id), 0);
  tint('dusk');
}

// Convex rises dry before shallow hollows. A tilted plane must not look
// like either one, and paddy water and farmyard pigments stay independent.
{
  const plane = (x, z) => .4 * x - .17 * z + 2;
  const ridge = (x, z) => -.002 * (x * x + z * z), hollow = (x, z) => -ridge(x, z);
  const sample = (height, kind) => {
    const color = { r: .3, g: .5, b: .2 };
    const wet = fieldPigment({ parcel: { kind }, kind, weight: 1 }, color, .4, height, 0, 0);
    return { ...color, wet };
  };
  for (const kind of [CORN, SOY, WHEAT, HAY, CLOVER]) {
    const dry = sample(ridge, kind), flat = sample(plane, kind), damp = sample(hollow, kind);
    assert.ok(Math.abs(flat.r - .3) < 1e-10);
    assert.ok(dry.r / dry.g > flat.r / flat.g && flat.r / flat.g > damp.r / damp.g);
  }
  assert.ok(sample(ridge, PLOUGHED).wet < sample(hollow, PLOUGHED).wet);
  for (const kind of [RICE, YARD]) assert.deepEqual(sample(hollow, kind), sample(ridge, kind));
  for (let u = -65; u <= 65; u += 5) {
    const low = ripeness(u, 10, 0, 0, hollow), high = ripeness(u, 10, 0, 0, ridge);
    const normal = ripeness(u, 10, 0, 0);
    assert.ok(-.5 <= low && low < normal && normal < high && high <= .5);
  }
}

// Field texture, wheel marks in 3D grass and standing row models share
// one coordinate frame. The edge perturbation can never move a farmyard.
const parcel = { kind: WHEAT, along: { x: .6, z: .8 }, tone: .56 };
const crop = { weight: 1, kind: WHEAT, parcel };
const marks = [], plot = [], rows = [];
tramlines(crop, marks);
cropSurface(new Map(), crop, 11, -9, plot);
assert.ok(Math.abs(11 * marks[0] - 9 * marks[1] + marks[2] - plot[1] / plot[3]) < 1e-10);
const plans = new Map([[parcel, { along: { x: 0, z: 1 }, low: -30, gap: 2.4 }]]);
cropSurface(plans, crop, 11, -9, rows);
assert.deepEqual(rows, [-9, 19, -1, 2.4]);
const yard = fieldEdge({ ...crop, weight: .8, kind: YARD }, 11, -9), empty = [];
assert.equal(yard.weight, .8);
const meadow = { ...crop, kind: HAY };
const baled = new Set([meadow.parcel]);
const standing = [], cutHay = [];
tramlines(meadow, standing);
tramlines(meadow, cutHay, baled);
assert.ok(standing[2] > 0 && cutHay[2] < 0);
assert.deepEqual(cutHay.map((v, i) => i === 2 ? Math.abs(v) : v), standing, 'mowing preserves the tramlines');
assert.equal(fieldEdge(meadow, 10, 4).cut, 0);
const cut = fieldEdge(meadow, 10, 4, baled).cut;
assert.ok(cut > 0 && cut <= 1 && fieldEdge(meadow, 10, 4, baled).cut === cut);
assert.equal(fieldEdge({ ...meadow, kind: YARD }, 10, 4, baled).cut, 0);
assert.equal(fieldEdge(meadow, 10, 4, new Set()).cut, 0, 'a reused sample must forget the last harvest');
cropSurface(plans, yard, 11, -9, empty);
assert.deepEqual(empty, [0, 0, 0, 0]);
const lawn = [];
cropSurface(plans, { ...crop, kind: CLOVER }, 11, -9, lawn);
assert.deepEqual(lawn, [0, 0, 0, 0]);
const wheat = cropAt(208, 10, 20, 0);
assert.equal(wheat.kind, WHEAT);
assert.deepEqual(wheat.parcel, cropAt(209, 10, 20, 0).parcel);
cropAt(209, 10, 0, 0, wheat);
assert.equal(wheat.parcel, null, 'clear the plot on the shoulder when reusing the sample');
assert.equal(marks[3], 1);
for (const [kind, stand] of [[RICE, .75], [CLOVER, -.75], [HAY, -.75], [YARD, 0]]) {
  const tracks = [];
  tramlines({ kind, weight: .75 }, tracks);
  assert.equal(tracks[3], stand, 'the seed head type can be selected without a surveyed parcel');
}
// A batch may lose distant tufts, but never one that still contributes a
// pixel. Check the nearest edge of each tier where its coverage is greatest.
{
  const levels = new Uint8Array(tuftTiers.length);
  for (let range = 56; range <= 130; range++) {
    fillTuftLevels(range, levels);
    for (const [i, { distance: d }] of tuftTiers.entries()) {
      const density = .35 + .65 * smooth(56, 116, range);
      const keep = 1 - .4 * smooth(8, 16, d) - .25 * smooth(16, 30, d)
        - .15 * smooth(30, 55, d) - .08 * smooth(55, 90, d);
      const required = keep * (density + .62 * (1 - density) * (1 - smooth(6, 23, d)));
      assert.ok(levels[i] <= i && tuftTiers[levels[i]].fraction >= required, 'the batch covers the entire fade');
    }
  }
  fillTuftLevels(59, levels);
  assert.ok(tuftTiers[levels.at(-1)].fraction >= .75, 'keep dense verges close to the car');
  assert.ok(tuftTiers[levels[4]].fraction <= .17, 'reclaim the cost across distant fields');
}
// A cached 4 m patch must include all cards still visible after the
// longest allowed increase in sight range. Each card uses six indices.
{
  const limits = [];
  for (let i = 0; i <= 100; i++) {
    const range = sightRanges(i / 100).grass;
    const next = sightRanges(Math.min(1, (i + 4) / 100)).grass;
    const reach = fillFarTuftLimits(range, 12, limits);
    assert.ok(reach >= next - 1e-6);
    const density = .35 + .65 * smooth(105, 290, next);
    for (const [j, fraction] of [.5, 1].entries()) {
      assert.equal(limits[j], 6 * Math.ceil(12 * fraction * density));
    }
  }
  assert.deepEqual(limits, [36, 72], 'the outermost patches keep half the stand at full detail');
}
const furrow = [];
cropSurface(new Map(), { ...crop, kind: PLOUGHED }, 39, 27, furrow);
assert.ok(furrow[3] < 0 && Math.hypot(furrow[0], furrow[1]) > 6);
assert.ok(Math.abs(furrow[0] * parcel.along.x + furrow[1] * parcel.along.z) < 1e-8, 'plough cuts follow this parcel');
for (const rgb of [[0, 1, .7], [.005, .044, .34], [1, 1, 1]]) {
  const [r, g, b] = rgb, packed = Math.fround(packPigment({ r, g, b }));
  const decoded = [16, 8, 0].map(bits => (((packed >> bits) & 255) / 255) ** 2);
  decoded.forEach((value, i) => assert.ok(Math.abs(value - rgb[i]) < .004));
}
const roots = tuftRoots(96);
for (const count of [12, 24, 96]) {
  const prefix = roots.slice(0, count);
  assert.deepEqual(tuftRoots(count), prefix, 'lower density keeps the surviving roots in place');
  for (const [i, [x, z]] of prefix.entries()) {
    assert.ok(x >= 0 && z >= 0 && x < 1 && z < 1);
    for (const [u, v] of prefix.slice(0, i)) {
      const dx = Math.abs(x - u), dz = Math.abs(z - v);
      assert.ok(Math.hypot(Math.min(dx, 1 - dx), Math.min(dz, 1 - dz)) > .4 / Math.sqrt(count),
        'no clumped roots where the planting pattern wraps');
    }
  }
}

const shelf = { x: 0, z: 0, sx: 12, sz: 6, cutHeight: 8 };
const margins = fieldMargins({ fences: [], drives: [], reservations: [shelf] });
assert.equal(margins.cutBank(0, 0, 4, 18), 8, 'clear the uphill veranda');
assert.equal(margins.cutBank(0, 0, 4, 6), 6, 'preserve the downhill bank');
assert.equal(margins.cutBank(0, 0, 0, 18), 18, 'preserve the driving line');
assert.equal(margins.cutBank(50, 0, 4, 18), 18, 'preserve the hillside beyond the building');
const stoop = { x: 41, z: -16, cos: 0, sin: 1, halfX: 3, halfZ: 5, sx: 5, sz: 3, padHeight: 8, lawn: true };
const garden = fieldMargins({ fences: [], drives: [], reservations: [stoop] });
assert.equal(garden.cutBank(47, -16, 4, 6), 8, 'grade the seats in front of a rotated cottage');
assert.equal(garden.cutBank(47, -16, .6, 6), 6, 'grading preserves the driving surface');
assert.equal(garden.cutBank(69, -16, 4, 6), 6);
assert.equal(garden.lawnDistance(47, -16), 1);

{
  const c = { drives: [], reservations: [], fences: [] };
  const gate = { x: 1, y: 1, z: 2 }, door = { x: 13, y: 4, z: 18 };
  gradeLane(c, gate, door);
  footpath(c, [gate, gate, { x: 7, z: 10 }, door], 1.6);
  const yards = fieldMargins(c);
  assert.equal(yards.cutBank(7, 10, 4, 12), 2.5, 'the lane cuts through a ridge');
  assert.equal(yards.cutBank(7, 10, 4, -1), 2.5, 'the same lane fills a hollow');
  assert.equal(yards.cutBank(7, 10, .45, 12), 12, 'preserve the road deck');
  assert.equal(yards.cutBank(-1, 16, 5, 12), 12, 'a distant bank keeps its natural contour');
  assert.equal(c.drives.length, 2, 'duplicate points do not create zero length ribbons');
  assert.ok(c.reservations.length > 2 && c.reservations.every(r => r.path), 'planting respects every leg of the path');
}

{
  const treads = [], rails = [];
  const gate = { x: 0, z: 0 }, door = { x: 0, z: 14, y: 7.3 };
  const c = {
    route: { heightAt: () => 2 }, geos: {}, mats: { plaster: 'cap' },
    instance(_, mat, x, y, z, width, h, depth) {
      if (mat === 'cap') treads.push({ top: y + h / 2, end: z + depth / 2, depth });
    },
    beam(...args) { rails.push(args.slice(0, 7)); },
  };
  stairLane(c, gate, door, { start: 2, inset: .5 });
  assert.ok(c.stairGates.has(gate), 'wheel tracks stop at the entrance to a stair');
  assert.ok(treads.length > 16 && treads.some(q => q.depth > .8), 'long staircases have landings');
  for (const [i, q] of treads.entries()) {
    const rise = q.top - (i ? treads[i - 1].top : 2);
    assert.ok(rise > 0 && rise < .174 && q.depth > .27, 'walkable tread and riser');
  }
  assert.ok(Math.abs(treads.at(-1).top - door.y) < .01 && Math.abs(treads.at(-1).end - 13.5) < .01);
  assert.ok(rails.length && rails.every(segment => segment.every(Number.isFinite)));
}

// Two cells of the same model use one colour draw. Neither the shadow
// instances nor the car's addresses into those cells may be reordered.
{
  const stand = new Group(), plants = plantBatches(stand);
  const geometry = new BoxGeometry(1, 2, 1), material = new MeshBasicMaterial();
  geometry.computeBoundingSphere();
  const matrix = new Matrix4(), colour = new Color();
  const cells = [5, 9].map(x => {
    const node = new InstancedMesh(geometry, material, 3);
    for (const [i, z] of [-150, -30, 42].entries()) {
      node.setMatrixAt(i, matrix.makeTranslation(x, 0, z));
      node.setColorAt(i, colour.setRGB(x / 16, i / 2, 1));
    }
    plants.register({ node, layer: 'branches' });
    return node;
  });
  const draw = () => plants.draw(0, 0, 0, -1, .8, .6, sightRanges(0));
  draw();
  assert.equal(stand.children.length, 1);
  const [visible] = stand.children;
  assert.equal(visible.count, 2);
  assert.ok(!visible.castShadow && visible.receiveShadow);
  for (const [i, node] of cells.entries()) {
    assert.equal(node.count, 3);
    assert.equal(node.instanceMatrix.array[14], -150);
    assert.equal(visible.instanceMatrix.array[16 * i + 14], -30);
    assert.equal(visible.instanceColor.array[3 * i + 1], .5);
  }
  assert.equal(plants.moved(), false);
  cells[0].setMatrixAt(1, matrix.makeTranslation(5, 0, -93));
  cells[0].instanceMatrix.needsUpdate = true;
  assert.equal(plants.moved(), true, 'a falling sapling invalidates a stationary camera');
  cells.forEach(node => { node.visible = true; });
  draw();
  assert.equal(visible.count, 1);
  assert.equal(visible.instanceMatrix.array[12], 9);
  plants.clear();
  assert.equal(visible.visible, false, 'disable colour batches for the road visibility bake');
}
// Two instances of a unit tree at the same distance. The taller one
// still needs branches while the small one has finished its fade.
{
  const root = new Group(), plants = plantBatches(root);
  const geometry = new BoxGeometry(1, 1, 1);
  geometry.computeBoundingSphere();
  geometry.setAttribute('treeHeight', new InstancedBufferAttribute(new Float32Array([1]), 1, false, 0xffff));
  const cell = new InstancedMesh(geometry, new MeshBasicMaterial(), 2);
  for (const [i, h] of [3, 15].entries()) {
    cell.setMatrixAt(i, new Matrix4().makeScale(h, h, h).setPosition(0, 0, -50));
    cell.setColorAt(i, new Color());
  }
  plants.register({ node: cell, layer: 'branches' });
  plants.draw(0, 0, 0, -1, .8, .6, sightRanges(0));
  assert.equal(root.children[0].count, 1);
  assert.equal(root.children[0].instanceMatrix.array[5], 15);
}
console.log('Rally skylight, shadow, sight range and terrain checks passed.');
