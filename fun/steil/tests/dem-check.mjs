// Run from fun/steil: node tests/dem-check.mjs
/* The baked mountain (assets/terrain/, built by tools/terrain/build_dem.py):
   that it decodes, that it is the mountain the course was fitted to, that
   the ground built on it keeps the hillside rules of DESIGN 3.2, and that the
   range stands where the view expects it. */
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { COURSE } from '../js/course.js';
import { buildTrack } from '../js/track.js';
import { decodeDem } from '../js/dem.js';
import { createGround } from '../js/ground.js';
import { SKY } from '../js/config.js';

const dir = new URL('../assets/terrain/', import.meta.url);
const json = JSON.parse(readFileSync(new URL('dem.json', dir), 'utf8'));
const bytes = readFileSync(new URL('dem.bin', dir));
const dem = decodeDem(json, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

/* ----------------------------------------------------------------- the files */
assert.equal(json.size, 1024);
assert.equal(json.cell, 20);
assert.equal(json.scale, 0.05);
assert.ok(json.base >= 825, `base ${json.base}`);
// The baked lighting and the live sun are one sun.
assert.deepEqual(json.sunDir, SKY.sunDir, 'dem.json sunDir is SKY.sunDir');
assert.equal(bytes.byteLength, 2 * 1024 * 1024);

/* far-cover.webp: lossless (VP8L, so the four data channels cannot bleed
   into each other), 2048², under its 3 MB share of the asset budget. */
const cover = readFileSync(new URL('far-cover.webp', dir));
assert.equal(cover.toString('latin1', 0, 4), 'RIFF');
assert.equal(cover.toString('latin1', 8, 16), 'WEBPVP8L', 'far-cover.webp is lossless WebP');
const dims = cover.readUInt32LE(21);
assert.equal((dims & 0x3fff) + 1, 2048, 'far-cover width');
assert.equal(((dims >>> 14) & 0x3fff) + 1, 2048, 'far-cover height');
assert.ok(((dims >>> 28) & 1) === 1, 'far-cover has alpha');
assert.ok(statSync(new URL('far-cover.webp', dir)).size < 3e6, 'far-cover.webp under 3 MB');

/* Round trip: the decoded heights encode back to the same words. */
const words = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
for (let i = 0; i < words.length; i++) {
  const h = dem.heights[i];
  assert.ok(Number.isFinite(h), `height ${i} is ${h}`);
  assert.equal(Math.round((h - json.base) / json.scale), words[i], `word ${i} does not survive a round trip`);
}

/* at() is finite everywhere, the border and beyond it included, and never
   leaves the range the file can hold. */
const top = json.base + json.scale * 65535;
const span = (json.size - 1) * json.cell;
for (let x = json.originX - 500; x <= json.originX + span + 500; x += 97.3) {
  for (let z = json.originZ - 500; z <= json.originZ + span + 500; z += 97.3) {
    const y = dem.at(x, z);
    assert.ok(Number.isFinite(y) && y >= json.base && y <= top, `dem.at(${x}, ${z}) = ${y}`);
  }
}

/* ----------------------------------------------------------- the course on it */
const track = buildTrack(COURSE);
const frame = {};
let worstDem = 0;
for (let s = 0; s <= track.length; s += 2) {
  track.frameAt(s, frame);
  const miss = Math.abs(frame.y - dem.at(frame.x, frame.z));
  worstDem = Math.max(worstDem, miss);
  assert.ok(miss <= 10, `the DEM misses the centre line by ${miss.toFixed(2)} m at s = ${s}`);
}
// The start line is the world origin.
assert.ok(Math.abs(dem.at(0, 0) - 2050) <= 10, `dem.at(0, 0) = ${dem.at(0, 0)}`);

const ground = createGround(track, dem);
let worstMacro = 0;
for (let s = 0; s <= track.length; s += 2) {
  track.frameAt(s, frame);
  const miss = Math.abs(ground.macro(frame.x, frame.z) - frame.y);
  worstMacro = Math.max(worstMacro, miss);
  assert.ok(miss <= 0.3, `the mountain misses the centre line by ${miss.toFixed(3)} m at s = ${s}`);
}
let steepest = 0;
{
  const spot = {};
  for (let x = track.bounds.minX - 60; x <= track.bounds.maxX + 60; x += 1.3) {
    for (let z = track.bounds.minZ - 60; z <= track.bounds.maxZ + 60; z += 1.3) {
      track.locate(x, z, null, spot);
      if (spot.dist > 60) continue;
      const slope = Math.hypot(ground.macro(x + 0.5, z) - ground.macro(x - 0.5, z),
        ground.macro(x, z + 0.5) - ground.macro(x, z - 0.5));
      steepest = Math.max(steepest, slope);
      assert.ok(slope <= 1.0, `the hillside slopes ${slope.toFixed(3)} at (${x.toFixed(1)}, ${z.toFixed(1)})`);
    }
  }
}

/* ------------------------------------------------------------- the landscape */
/* A deep valley below the finish: the ground 1.5 km on to the south lies
   more than 500 m under the finish line. */
const finish = track.frameAt(track.finishS, {});
let valley = Infinity;
for (let x = finish.x - 1500; x <= finish.x + 1500; x += 50) {
  for (let z = finish.z + 1000; z <= finish.z + 2500; z += 50) valley = Math.min(valley, dem.at(x, z));
}
assert.ok(valley < finish.y - 500, `the valley floor below the finish is at ${valley.toFixed(0)} m`);

/* The range: its summits, 8 to 12 km south of the start, stand between
   3900 and 4100 m, and nothing on the map stands higher. */
let rangeTop = -Infinity, rangeAt = null, mapTop = -Infinity;
for (let x = json.originX; x <= json.originX + span; x += 20) {
  for (let z = json.originZ; z <= json.originZ + span; z += 20) {
    const y = dem.at(x, z);
    mapTop = Math.max(mapTop, y);
    if (z >= 8000 && z <= 12000 && y > rangeTop) {
      rangeTop = y;
      rangeAt = [x, z];
    }
  }
}
assert.ok(rangeTop >= 3900 && rangeTop <= 4100, `the range's top is ${rangeTop.toFixed(0)} m`);
assert.equal(mapTop, rangeTop, `the highest point (${mapTop.toFixed(0)} m) is not in the range`);
// More than one summit: 4 km apart or more, every one above 3800 m.
const summits = [];
for (let x = json.originX + 500; x <= json.originX + span - 500; x += 100) {
  for (let z = 8000; z <= 12000; z += 100) {
    const y = dem.at(x, z);
    if (y > 3800 && summits.every(([sx, sz]) => Math.hypot(sx - x, sz - z) > 4000)) summits.push([x, z]);
  }
}
assert.ok(summits.length >= 3, `${summits.length} summits over 3800 m in the range`);

console.log(`dem-check: ok — centre line within ${worstDem.toFixed(2)} m of the DEM, macro within ${worstMacro.toFixed(3)} m, `
  + `hillside ≤ ${steepest.toFixed(2)} within 60 m, valley floor ${valley.toFixed(0)} m, `
  + `range top ${rangeTop.toFixed(0)} m at (${rangeAt.map((v) => (v / 1000).toFixed(1)).join(', ')}) km, ${summits.length} summits over 3800 m`);
