// Run with: node fun/shared/tests/pictures-check.mjs
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { WORLDS } from '../journey.js';
import { readPictures } from '../pictures.js';

const storage = (value) => ({ getItem: () => value });
const frog = { id: 'jungle-27', x: 0.4, y: 0.5, size: 1, turn: 5, flip: false };
const empty = Object.fromEntries(WORLDS.map((world) => [world, []]));
assert.deepEqual(readPictures(storage(null)), empty);
assert.deepEqual(readPictures(storage('nonsense')), empty);
assert.deepEqual(readPictures({ getItem() { throw new Error('blocked'); } }), empty);
const kept = readPictures(storage(JSON.stringify({ ocean: [frog, { ...frog, id: 'gone' }, { ...frog, x: null }, null], jungle: 7, elsewhere: [frog] })));
assert.deepEqual(kept, { ...empty, ocean: [frog] }, 'only stickers that can be shown are read');
for (const world of WORLDS) await access(new URL(`../../puzzles/scenes/${world}.webp`, import.meta.url));
console.log('Picture checks passed: kept stickers, nonsense, private mode and a scene for every world.');
