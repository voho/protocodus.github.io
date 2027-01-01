import assert from 'node:assert/strict';
import worker from '../worker/samplibro.mjs';

const demo = 'https://protocodus.cz/product/acustra/audio/01-dreadnought-steel.mp3';
const headers = { 'Content-Type': 'audio/mpeg', 'Content-Length': '10', 'ETag': '"demo"' };
const env = { ASSETS: { fetch: () => new Response('0123456789', { headers }) } };
const get = (range, extra = {}, url = demo) => worker.fetch(new Request(url, {
  headers: range ? { Range: range, ...extra } : extra,
}), env);

for (const [range, expected, contentRange] of [
  ['bytes=0-', '0123456789', 'bytes 0-9/10'],
  ['bytes=0-1', '01', 'bytes 0-1/10'],
  ['bytes=5-7', '567', 'bytes 5-7/10'],
  ['bytes=4-', '456789', 'bytes 4-9/10'],
  ['bytes=-3', '789', 'bytes 7-9/10'],
  ['bytes=7-99', '789', 'bytes 7-9/10'],
]) {
  const response = await get(range);
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('Content-Range'), contentRange);
  assert.equal(response.headers.get('Accept-Ranges'), 'bytes');
  assert.equal(response.headers.get('Content-Length'), String(expected.length));
  assert.equal(response.headers.get('ETag'), '"demo"');
  assert.equal(await response.text(), expected);
}
const invalid = await get('bytes=10-');
assert.equal(invalid.status, 416);
assert.equal(invalid.headers.get('Content-Range'), 'bytes */10');
assert.equal((await get()).status, 200);
assert.equal((await get('bytes=0-1', { 'If-Range': '"old"' })).status, 200);
assert.equal((await get('bytes=0-1', {}, 'https://protocodus.cz/other.mp3')).status, 200);
console.log('Recording byte ranges and normal asset delivery passed.');
