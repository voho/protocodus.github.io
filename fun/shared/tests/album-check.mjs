#!/usr/bin/env node
// Stickers are earned once, kept, and read off what each puzzle stores.
import assert from 'node:assert/strict';
import { createAlbum, picture, STICKERS } from '../album.js';

const storage = new Map();
const kept = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
const dialog = { addEventListener() {} };
const ids = (stickers) => stickers.map(({ id }) => id);
const album = createAlbum({ dialog, storage: kept });

assert.equal(new Set(ids(STICKERS)).size, 42, 'forty-two different stickers');
assert.equal(picture(STICKERS[7]), '--x: 1; --y: 1');
assert.deepEqual(album.collect(), [], 'nothing is given away');
assert.deepEqual(ids(album.collect('ocean-creature')), ['ocean-creature']);
assert.deepEqual(album.collect('ocean-creature'), [], 'only once');

storage.set('zipper-journey', JSON.stringify({ jungle: [3, 3, 3, 3, 3, 3, 3, 3, 3], ocean: [1, 1] }));
assert.deepEqual(ids(album.collect()), ['jungle-3', 'jungle-9', 'jungle-27']);
storage.set('patcher-journey', JSON.stringify({ ocean: [1] }));
assert.deepEqual(album.collect(), [], 'boards of two puzzles are not added together');
storage.set('nester-journey', JSON.stringify({ jungle: [1] }));
storage.set('nester-daily', JSON.stringify({ day: '20260101', run: 3 }));
storage.set('patcher-best-hard', '90000');
storage.set('zipper-rush-best', '6');
assert.deepEqual(ids(album.collect()), ['daily', 'all-three', 'streak', 'hard', 'rush-5']);

storage.set('nester-daily', JSON.stringify({ day: '20260105', run: 1 }));
for (const game of ['zipper', 'patcher']) storage.set(`${game}-daily`, JSON.stringify({ day: '20260105', run: 1 }));
assert.deepEqual(album.collect(), [], 'three daily boards are not four');
storage.set('slider-daily', JSON.stringify({ day: '20260105', run: 1 }));
assert.deepEqual(ids(album.collect()), ['daily-four']);
const later = createAlbum({ dialog, storage: kept });
assert.equal(later.count, 10, 'a broken streak keeps its sticker');
assert.deepEqual(later.collect(), []);
console.log('Album checks passed: forty-two stickers, earned once and kept.');
