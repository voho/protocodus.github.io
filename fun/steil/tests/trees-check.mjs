/* trees.glb and the tree atlases, read with the game's own GLB reader: the
   eight nodes a forest renderer asks for are there, inside their triangle
   budgets, standing on the origin, with the attributes and extras the
   materials and the impostor cards read. Run from fun/steil:
   node tests/trees-check.mjs */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseGlb } from '../js/glb.js';

const assets = new URL('../assets/', import.meta.url);
const bytes = (path) => readFile(new URL(path, assets));

const TREES = { spruce_a: 'spruce', spruce_b: 'spruce', larch_a: 'larch', larch_b: 'larch' };
const BUDGET = { lod0: 3000, lod1: 300 };
const HEIGHT = { spruce: 22, larch: 24 };
// bark strips fill the first 256 texels of the 2048-wide sprig atlas
const BARK_U = 256 / 2048;
const MAX_ATLAS_BYTES = 1.2e6;
const MAX_TOTAL_BYTES = 5e6;

const number = (v) => typeof v === 'number' && Number.isFinite(v);

function range(array, stride = 1, at = 0) {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = at; i < array.length; i += stride) {
    lo = Math.min(lo, array[i]);
    hi = Math.max(hi, array[i]);
  }
  return [lo, hi];
}

/* Width and height from a WebP header, whichever of the three encodings
   the file uses. */
function webpSize(b) {
  assert.equal(b.toString('latin1', 0, 4) + b.toString('latin1', 8, 12), 'RIFFWEBP', 'not a WebP file');
  const kind = b.toString('latin1', 12, 16);
  if (kind === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
  if (kind === 'VP8L') {
    const v = b.readUInt32LE(21);
    return [1 + (v & 0x3fff), 1 + ((v >> 14) & 0x3fff)];
  }
  return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
}

const file = await bytes('models/trees.glb');
const glb = parseGlb(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));

const rows = new Set();
let triangles = 0;
let layout;
for (const [tree, species] of Object.entries(TREES)) {
  const first = glb[`tree_${tree}_lod0`];
  for (const lod of ['lod0', 'lod1']) {
    const name = `tree_${tree}_${lod}`;
    const node = glb[name];
    assert.ok(node, `${name} is missing`);
    assert.deepEqual(node.prims.map((p) => p.role).sort(), ['bark', 'boughs'], `${name} primitives`);

    let count = 0;
    let top = -Infinity;
    let reach = 0;
    for (const { role, attributes: a, index } of node.prims) {
      const wanted = ['POSITION', 'NORMAL', 'TEXCOORD_0', '_SWAY', '_AO', ...(role === 'bark' ? ['TEXCOORD_1'] : [])];
      for (const key of wanted) assert.ok(a[key], `${name} ${role} has no ${key}`);
      const n = a.POSITION.length / 3;
      assert.equal(a._SWAY.length, n, `${name} ${role} _SWAY is not one float a vertex`);
      assert.equal(a._AO.length, n, `${name} ${role} _AO is not one float a vertex`);
      assert.equal(index.length % 3, 0);
      assert.ok(range(index)[1] < n, `${name} ${role} index out of range`);
      count += index.length / 3;

      const [u0, u1] = range(a.TEXCOORD_0, 2, 0);
      const [v0, v1] = range(a.TEXCOORD_0, 2, 1);
      assert.ok(u0 >= 0 && u1 <= 1 && v0 >= 0 && v1 <= 1, `${name} ${role} UVs leave the atlas`);
      if (role === 'bark') assert.ok(u1 <= BARK_U, `${name} bark UVs leave the bark strips`);
      else assert.ok(u0 >= BARK_U, `${name} bough UVs run into the bark strips`);

      const [s0, s1] = range(a._SWAY);
      assert.ok(s0 >= 0 && s1 <= 1, `${name} ${role} _SWAY outside 0..1`);
      if (role === 'boughs') assert.ok(s1 > 0.8, `${name} branch tips do not sway`);
      const [o0, o1] = range(a._AO);
      assert.ok(o0 >= 0.3 && o1 <= 1, `${name} ${role} _AO outside 0.3..1`);

      for (let i = 0; i < a.NORMAL.length; i += 3) {
        const len = Math.hypot(a.NORMAL[i], a.NORMAL[i + 1], a.NORMAL[i + 2]);
        assert.ok(Math.abs(len - 1) < 1e-3, `${name} ${role} normal ${i / 3} is not unit`);
      }
      for (let i = 0; i < a.POSITION.length; i += 3) {
        top = Math.max(top, a.POSITION[i + 1]);
        if (role === 'boughs') reach = Math.max(reach, Math.hypot(a.POSITION[i], a.POSITION[i + 2]));
      }

      if (role === 'bark') {
        // The stem goes into the ground (a tree planted on a slope must not
        // float on its downhill side) and crosses y = 0 centred on the origin.
        const [y0] = range(a.POSITION, 3, 1);
        assert.ok(y0 <= -0.3 && y0 >= -1, `${name} stem ends at y ${y0}, not below ground`);
        let x = 0;
        let z = 0;
        let ring = 0;
        let sway = 0;
        const seen = new Set();
        for (let i = 0; i < n; i++) {
          // limbs are bark too, and the low ones sag this far down
          if (Math.abs(a.POSITION[i * 3 + 1]) > 0.75 || Math.hypot(a.POSITION[i * 3], a.POSITION[i * 3 + 2]) > 0.6) continue;
          // the UV seam doubles one vertex of every ring; count it once
          const key = [0, 1, 2].map((k) => Math.round(a.POSITION[i * 3 + k] * 1000)).join();
          if (seen.has(key)) continue;
          seen.add(key);
          x += a.POSITION[i * 3];
          z += a.POSITION[i * 3 + 2];
          sway = Math.max(sway, a._SWAY[i]);
          ring++;
        }
        assert.ok(ring >= 5, `${name} has no stem ring near y = 0`);
        assert.ok(Math.hypot(x / ring, z / ring) < 0.03, `${name} stem base is ${Math.hypot(x / ring, z / ring)} m off the origin`);
        assert.ok(sway < 0.02, `${name} stem base sways`);
      }
    }
    assert.ok(count <= BUDGET[lod], `${name} has ${count} triangles, budget ${BUDGET[lod]}`);
    triangles += count;

    const e = node.extras;
    assert.deepEqual(e, first.extras, `${name} extras differ from its LOD0`);
    assert.equal(e.species, species);
    for (const key of ['height', 'crownRadius', 'trunkRadius', 'crownBase']) assert.ok(number(e[key]), `${name} ${key}`);
    assert.ok(Math.abs(e.height - HEIGHT[species]) < 0.5, `${name} height ${e.height}`);
    assert.ok(Math.abs(top - e.height) < 0.6, `${name} is ${top} m tall, extras say ${e.height}`);
    assert.ok(e.crownRadius > 1.5 && e.crownRadius <= reach + 1e-3 && reach < e.crownRadius * 1.5,
      `${name} crownRadius ${e.crownRadius}, boughs reach ${reach}`);
    assert.ok(e.trunkRadius > 0.12 && e.trunkRadius < 0.35, `${name} trunkRadius ${e.trunkRadius}`);
    assert.ok(e.crownBase >= 0 && e.crownBase < e.height * 0.6, `${name} crownBase ${e.crownBase}`);
    assert.ok(Number.isInteger(e.impostor) && e.impostor >= 0 && e.impostor < 4, `${name} impostor row`);
    assert.ok(Array.isArray(e.barkTile) && e.barkTile.every(number), `${name} barkTile`);

    const l = e.impostorLayout;
    assert.ok(l, `${name} has no impostorLayout`);
    assert.deepEqual([l.cols, l.rows, l.azimuthStep], [8, 4, 45]);
    assert.ok(l.cell[0] <= 256 && l.cell[1] <= 512, 'impostor cell larger than 256x512');
    // a cell holds the whole tree: its width the crown, its height the stem above the origin row
    assert.ok(l.metres[0] / 2 > reach, `${name} is wider than its impostor cell`);
    assert.ok(l.metres[1] * (1 - l.origin[1]) > top, `${name} is taller than its impostor cell`);
    layout = l;
    if (lod === 'lod0') rows.add(e.impostor);
  }
}
assert.equal(rows.size, 4, 'two trees share an impostor row');

const sizes = { 'models/trees.glb': file.length };
const atlases = {
  'textures/tree/sprigs-a.webp': [2048, 1024],
  'textures/tree/sprigs-n.webp': [2048, 1024],
  'textures/tree/impostors-a.webp': [layout.cols * layout.cell[0], layout.rows * layout.cell[1]],
  'textures/tree/impostors-n.webp': [layout.cols * layout.cell[0], layout.rows * layout.cell[1]],
};
for (const [path, size] of Object.entries(atlases)) {
  const b = await bytes(path);
  sizes[path] = b.length;
  assert.deepEqual(webpSize(b), size, `${path} is not ${size.join('x')}`);
  assert.ok(b.length <= MAX_ATLAS_BYTES, `${path} is ${b.length} bytes`);
}
const total = Object.values(sizes).reduce((a, b) => a + b, 0);
assert.ok(total <= MAX_TOTAL_BYTES, `tree assets total ${total} bytes`);

console.log(`trees-check: ok — 8 nodes, ${triangles} triangles, 4 atlases, ${(total / 1e6).toFixed(2)} MB`);
