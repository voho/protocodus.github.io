/* props.glb and the two rock files, read with the game's own GLB reader:
   the nodes a renderer asks for are there, inside their triangle budgets,
   standing where their extras say, with the attributes the materials
   sample. Run from fun/steil: node tests/props-check.mjs */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseGlb, glbImages } from '../js/glb.js';

const models = new URL('../assets/models/', import.meta.url);
const load = async (file) => {
  const b = await readFile(new URL(file, models));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};

// node → triangle budget
const PROPS = {
  prop_start_hut: 1600, prop_finish_arch: 1800, prop_chalet: 6000, prop_hay_barn: 1500, prop_fence: 150,
  prop_tape_pole: 40, prop_sign: 320, prop_marker: 80, prop_bridge: 200, prop_bench: 150,
};
const ROLES = ['timber', 'timberDark', 'planks', 'roof', 'stone', 'plaster', 'metal', 'steelDark', 'bannerRed',
  'bannerWhite', 'signYellow', 'signBlack', 'markerRed', 'glass', 'flowerRed', 'leafGreen', 'fibreglass', 'tape'];
// Roles a tiling photograph is laid on: their UVs must be metres.
const TEXTURED = ['timber', 'timberDark', 'planks', 'roof', 'stone'];

const number = (v) => typeof v === 'number' && Number.isFinite(v);

/* Every vertex of a node as { x, y, z, role, n: [nx, ny, nz] }, and its
   bounds. */
function survey(node) {
  const verts = [];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const { role, attributes: a } of node.prims) {
    for (let i = 0; i < a.POSITION.length; i += 3) {
      const p = [a.POSITION[i], a.POSITION[i + 1], a.POSITION[i + 2]];
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], p[k]);
        hi[k] = Math.max(hi[k], p[k]);
      }
      verts.push({ x: p[0], y: p[1], z: p[2], role, n: [a.NORMAL[i], a.NORMAL[i + 1], a.NORMAL[i + 2]] });
    }
  }
  return { verts, lo, hi };
}

const span = (verts, key) => [Math.min(...verts.map((v) => v[key])), Math.max(...verts.map((v) => v[key]))];
const near = (a, b, tolerance, what) => assert.ok(Math.abs(a - b) <= tolerance, `${what}: ${a} is not ${b}`);

const buffer = await load('props.glb');
assert.ok(buffer.byteLength < 1.5e6, `props.glb weighs ${buffer.byteLength} bytes`);
assert.equal(glbImages(buffer).length, 0, 'props.glb carries no image: its looks are the game\'s');
const props = parseGlb(buffer);
assert.deepEqual(Object.keys(props).sort(), Object.keys(PROPS).sort(), 'the prop nodes');

let total = 0;
const seen = {};
for (const [name, budget] of Object.entries(PROPS)) {
  const node = props[name];
  let triangles = 0;
  for (const { role, attributes: a, index } of node.prims) {
    assert.ok(ROLES.includes(role), `${name}: unknown role ${role}`);
    const count = a.POSITION.length / 3;
    assert.ok(a.NORMAL && a.TEXCOORD_0 && a._AO && a._TONE, `${name}/${role}: normal, uv, _AO and _TONE`);
    assert.equal(a._AO.length, count, `${name}/${role}: one _AO per vertex`);
    assert.ok(a._AO.every((v) => v >= 0.39 && v <= 1.001), `${name}/${role}: _AO within 0.4..1`);
    assert.ok(a._TONE.every((v) => v >= 0.45 && v <= 1.2), `${name}/${role}: _TONE near 1`);
    for (let i = 0; i < a.NORMAL.length; i += 3) {
      near(Math.hypot(a.NORMAL[i], a.NORMAL[i + 1], a.NORMAL[i + 2]), 1, 1e-3, `${name}/${role}: unit normal`);
    }
    triangles += index.length / 3;
    if (!TEXTURED.includes(role)) continue;
    /* One UV unit is one metre: over a planar projection a triangle's UV
       area is its own area. Round posts and field stones stretch it, which
       is why this is asked of the median. */
    const ratios = [];
    for (let t = 0; t < index.length; t += 3) {
      const [i, j, k] = [index[t], index[t + 1], index[t + 2]];
      const e = (u, v, c) => a.POSITION[v * 3 + c] - a.POSITION[u * 3 + c];
      const ab = [e(i, j, 0), e(i, j, 1), e(i, j, 2)];
      const ac = [e(i, k, 0), e(i, k, 1), e(i, k, 2)];
      const area = Math.hypot(ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]);
      const uv = (u, v, c) => a.TEXCOORD_0[v * 2 + c] - a.TEXCOORD_0[u * 2 + c];
      if (area > 1e-5) ratios.push(Math.abs(uv(i, j, 0) * uv(i, k, 1) - uv(i, j, 1) * uv(i, k, 0)) / area);
    }
    ratios.sort((x, y) => x - y);
    near(ratios[ratios.length >> 1], 1, 0.08, `${name}/${role}: UVs in metres`);
    seen[role] = true;
  }
  assert.ok(triangles <= budget, `${name}: ${triangles} triangles, budget ${budget}`);
  total += triangles;

  // Footing: the ground line is y = 0 and the prop carries on `below` it.
  const { lo, hi } = survey(node);
  const below = node.extras.below;
  assert.ok(number(below) && below >= 0, `${name}: extras.below`);
  near(lo[1], -below, 0.05, `${name}: its foot`);
  assert.ok(hi[1] > 0, `${name}: stands above the ground`);
}
assert.ok(total <= 14000, `props: ${total} triangles, budget 14000`);
for (const role of TEXTURED) assert.ok(seen[role], `a ${role} surface with UVs`);

{
  // The start hut: the line, both ramps, a clear way through.
  const { extras } = props.prop_start_hut;
  const { verts, lo, hi } = survey(props.prop_start_hut);
  const [lineY, lineZ] = extras.line;
  assert.deepEqual(extras.ramp.find(([z]) => z === lineZ), [lineZ, lineY], 'the start line is on the ramp profile');
  assert.deepEqual(extras.access[extras.access.length - 1], extras.ramp[0], 'the access ramp meets the platform');
  const profile = [...extras.access, ...extras.ramp.slice(1)];
  for (let i = 1; i < profile.length; i++) assert.ok(profile[i][0] > profile[i - 1][0], 'the profile runs forward');
  near(profile[0][1], 0, 1e-3, 'the access ramp starts on the ground');
  near(profile[profile.length - 1][1], 0, 1e-3, 'the start ramp ends on the ground');
  const slopes = profile.slice(1).map(([z, y], i) => Math.atan2(y - profile[i][1], z - profile[i][0]));
  for (let i = 1; i < slopes.length; i++) {
    assert.ok(Math.abs(slopes[i] - slopes[i - 1]) < 0.07, 'no kink in the profile');
  }
  near(Math.max(...slopes.map(Math.abs)), Math.max(extras.rampShape.angle, extras.accessShape.angle), 1e-3, 'ramp angle');
  const height = (z) => {
    const i = Math.max(1, profile.findIndex(([pz]) => pz >= z));
    const [[z0, y0], [z1, y1]] = [profile[i - 1], profile[i]];
    return y0 + (y1 - y0) * (z - z0) / (z1 - z0);
  };
  const deck = verts.filter((v) => v.role === 'planks' && v.n[1] > 0.9);
  assert.ok(deck.length >= 100, 'a plank deck');
  for (const v of deck) near(v.y, height(v.z), 0.004, `the deck at z = ${v.z.toFixed(2)} follows extras`);
  near(Math.max(...deck.map((v) => Math.abs(v.x))), extras.halfWidth, 1e-3, 'the deck\'s half width');
  near(Math.min(...deck.map((v) => v.z)), profile[0][0], 1e-3, 'the deck starts at the access toe');
  near(Math.max(...deck.map((v) => v.z)), profile[profile.length - 1][0], 1e-3, 'and ends at the ramp toe');
  near(lo[0] + hi[0], 0, 0.02, 'centred in x');
  // Nothing stands in the rider's way from the doorway to the gate.
  const way = Math.min(extras.doorway.width, extras.gate.clearWidth) / 2 - 0.02;
  const head = lineY + Math.min(extras.doorway.height, extras.gate.clearHeight) - 0.02;
  assert.ok(!verts.some((v) => Math.abs(v.x) < way && v.y > lineY + 0.02 && v.y < head),
    'the way through the hut and the gate is clear');
  assert.ok(verts.some((v) => v.role === 'bannerWhite' && v.y > lineY + extras.gate.clearHeight), 'START over the gate');
}
{
  const { extras } = props.prop_finish_arch;
  const { verts, hi } = survey(props.prop_finish_arch);
  assert.ok(extras.clearWidth >= 5.5 && extras.clearHeight >= 3.5, 'a finish arch a rider fits under');
  assert.ok(!verts.some((v) => Math.abs(v.x) < extras.clearWidth / 2 - 1e-3 && v.y < extras.clearHeight - 1e-3),
    'the arch\'s opening is clear');
  near(hi[1], 4.55, 0.05, 'the arch\'s height');
  const letters = verts.filter((v) => v.role === 'bannerWhite' && Math.abs(v.x) < 1 && v.y > extras.clearHeight + 0.1);
  assert.ok(letters.some((v) => v.n[2] > 0.9) && letters.some((v) => v.n[2] < -0.9), 'ZIEL on both faces');
  assert.ok(verts.some((v) => v.role === 'signYellow'), 'the timekeeper\'s case');
}
for (const name of ['prop_chalet', 'prop_hay_barn']) {
  const { extras } = props[name];
  const { verts } = survey(props[name]);
  const [hx, hz] = extras.footprint;
  near(Math.max(...verts.filter((v) => v.role === 'roof').map((v) => v.y)), extras.height, 0.01, `${name}: ridge height`);
  const walls = verts.filter((v) => v.role === (name === 'prop_chalet' ? 'plaster' : 'timberDark') && v.y < extras.height - 2.5);
  const reach = name === 'prop_chalet' ? 0 : 0.25;   // the barn's logs run on past its corners
  near(Math.max(...walls.map((v) => Math.abs(v.x))), hx + reach, 0.02, `${name}: half width`);
  near(Math.max(...walls.map((v) => Math.abs(v.z))), hz + reach, 0.02, `${name}: half depth`);
}
{
  const { extras } = props.prop_chalet;
  const { verts } = survey(props.prop_chalet);
  near(extras.footprint[0], 4.5, 1e-6, 'a 9 m chalet');
  near(extras.footprint[1], 3.5, 1e-6, '7 m deep');
  near(Math.max(...verts.map((v) => v.y)), extras.chimney[1], 0.01, 'the chimney is its highest point');
  assert.ok(verts.some((v) => v.role === 'flowerRed') && verts.some((v) => v.role === 'leafGreen'), 'geraniums');
  const roof = verts.filter((v) => v.role === 'roof' && v.n[1] > 0.8);
  near(Math.max(...roof.map((v) => Math.acos(v.n[1]))), 25 * Math.PI / 180, 0.01, 'a 25 degree roof');
}
{
  const { extras } = props.prop_fence;
  const { verts, hi } = survey(props.prop_fence);
  near(hi[1], extras.height, 0.01, 'fence height');
  const post = verts.filter((v) => v.y < 0);
  assert.ok(post.every((v) => Math.hypot(v.x, v.z) < 0.07), 'the post stands on the origin');
  assert.ok(hi[0] >= extras.bay && hi[0] < extras.bay + 0.1, 'the rails reach the next bay\'s post');
}
{
  const { extras } = props.prop_tape_pole;
  const { verts, hi } = survey(props.prop_tape_pole);
  near(hi[1], extras.height, 1e-3, 'stake height');
  const [y0, y1] = span(verts.filter((v) => v.role === 'tape'), 'y');
  near((y0 + y1) / 2, extras.clip, 1e-3, 'the clip');
}
for (const name of ['prop_sign', 'prop_marker']) {
  near(survey(props[name]).hi[1], props[name].extras.height, 1e-3, `${name}: height`);
  assert.ok(props[name].prims.some((p) => p.role === 'markerRed'), `${name}: white-red-white`);
}
assert.equal(props.prop_sign.prims.find((p) => p.role === 'signYellow').index.length / 3, 12, 'three blades, two faces');
{
  const { extras } = props.prop_bridge;
  const { verts, lo, hi } = survey(props.prop_bridge);
  near(lo[2], 0, 1e-4, 'a bridge bay starts at z = 0');
  near(hi[2], extras.length, 1e-4, 'and chains at its length');
  const planks = verts.filter((v) => v.role === 'planks');
  near(Math.max(...planks.map((v) => v.y)), extras.deck, 1e-4, 'the deck\'s top');
  near(Math.max(...planks.map((v) => Math.abs(v.x))), extras.halfWidth, 1e-4, 'the deck\'s half width');
  near(hi[1], extras.kerb, 1e-4, 'the kerb');
}
{
  const { extras } = props.prop_bench;
  const { verts } = survey(props.prop_bench);
  assert.ok(verts.some((v) => v.n[1] > 0.99 && Math.abs(v.y - extras.seat) < 1e-3), 'the bench\'s seat');
  near(span(verts, 'x')[1], extras.halfLength, 1e-3, 'bench length');
}

/* The rocks: Alpen's two files, each one material over one embedded WebP
   atlas that glbImages hands out. */
const ROCKS = {
  'alpine-boulders.glb': [['boulder_slate', 'boulder_iron', 'boulder_granite_a', 'boulder_granite_b', 'boulder_granite_c'], 2500],
  'alpine-crags.glb': [['crag_face', 'crag_buttress', 'crag_block'], 5000],
};
let rocks = 0;
for (const [file, [names, budget]] of Object.entries(ROCKS)) {
  const data = await load(file);
  const images = glbImages(data);
  assert.equal(images.length, 1, `${file}: one atlas`);
  const [{ mimeType, bytes }] = images;
  assert.equal(mimeType, 'image/webp', `${file}: the atlas is WebP`);
  const ascii = (from, to) => String.fromCharCode(...bytes.subarray(from, to));
  assert.equal(ascii(0, 4) + ascii(8, 12), 'RIFFWEBP', `${file}: the image bytes are a WebP file`);
  assert.equal(new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true) + 8, bytes.length, `${file}: all of it`);
  const nodes = parseGlb(data);
  assert.deepEqual(Object.keys(nodes).sort(), [...names].sort(), `${file}: its nodes`);
  for (const name of names) {
    const [prim, ...rest] = nodes[name].prims;
    assert.equal(rest.length, 0, `${name}: one primitive`);
    assert.ok(prim.index.length / 3 <= budget, `${name}: ${prim.index.length / 3} triangles, budget ${budget}`);
    assert.ok(prim.attributes.NORMAL && prim.attributes.TEXCOORD_0, `${name}: normals and UVs`);
    assert.ok(prim.attributes.TEXCOORD_0.every((v) => v >= 0 && v <= 1), `${name}: UVs inside the atlas`);
    const { lo, hi } = survey(nodes[name]);
    near(lo[1], 0, 1e-3, `${name}: stands on y = 0`);
    near(lo[0] + hi[0], 0, 2e-3, `${name}: centred in x`);
    near(lo[2] + hi[2], 0, 2e-3, `${name}: centred in z`);
    const { aspect, sink } = nodes[name].extras;
    near(hi[1] / (Math.max(hi[0] - lo[0], hi[2] - lo[2]) / 2), aspect, 0.01 * aspect, `${name}: height over half width`);
    assert.ok(number(sink) && sink > 0 && sink < 0.5, `${name}: extras.sink`);
    rocks++;
  }
}

console.log(`props-check: ok — ${Object.keys(PROPS).length} props, ${total} triangles; ${rocks} rocks, 2 atlases`);
