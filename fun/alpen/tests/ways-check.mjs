// Run with: node tests/ways-check.mjs
import assert from 'node:assert/strict';
import {
  waysAt, centersAt, grandForkAt, outsideAt, nearestCenter, corridorHalfAt, guideAt, heightAt, wanderAt,
} from '../js/terrain.js';
import { setWorldSeed } from '../js/noise.js';
import { TERRAIN } from '../js/config.js';

const R = TERRAIN.route;
let grand = 0;
let three = 0;
let four = 0;
let steepest = 0;
let tallest = 0;
for (const seed of [0x1EE9566, 0xA11CE, 0x5EED5, 'matterhorn']) {
  setWorldSeed(seed);
  let prev = waysAt(0);
  let inFork = null;
  for (let z = -1; z > -30000; z -= 1) {
    const ways = waysAt(z);
    const fork = grandForkAt(z);
    assert.ok(ways.length >= 1 && ways.length <= 4, 'one to four ways');
    assert.equal(ways.length > 2, fork !== null, 'three or four ways only inside a grand fork');
    if (z > -R.period * 2) assert.ok(ways.length <= 2, 'the first two windows keep their ordinary forks');
    if (fork) {
      assert.equal(ways.length, fork.ways);
      if (!inFork || inFork.top !== fork.top) {
        inFork = { ...fork };
        grand += 1;
        if (fork.ways === 3) three += 1;
        else four += 1;
        // It opens on one line and closes on one
        for (const end of [fork.top - 0.01, fork.bottom + 0.01]) {
          const at = waysAt(end);
          assert.ok(at[at.length - 1] - at[0] < 0.01, `a grand fork's ways meet at its ends (${at[at.length - 1] - at[0]})`);
        }
        assert.equal(fork.top - fork.bottom, R.grandSpan);
        // Halfway down every way has an island either side
        const mid = waysAt((fork.top + fork.bottom) / 2);
        const half = corridorHalfAt((fork.top + fork.bottom) / 2);
        for (let i = 1; i < mid.length; i++) {
          assert.ok(mid[i] - mid[i - 1] > 2 * half + 20, `${seed}: an island ${(mid[i] - mid[i - 1] - 2 * half).toFixed(0)} m wide`);
        }
      }
    }
    for (let i = 1; i < ways.length; i++) assert.ok(ways[i] >= ways[i - 1], 'left to right, never crossing');
    const [left, right] = centersAt(z);
    assert.equal(left, ways[0]);
    assert.equal(right, ways[ways.length - 1]);
    // No way leaves the fall line faster than a rider can follow
    if (ways.length === prev.length) {
      for (let i = 0; i < ways.length; i++) steepest = Math.max(steepest, Math.abs(ways[i] - prev[i]));
    }
    prev = ways.slice();

    if (z % 25 === 0) {
      // The racing line is on one of the ways, and that way is a groomed corridor
      const g = guideAt(z);
      const own = nearestCenter(g, z);
      assert.ok(ways.some((w) => w === own));
      assert.ok(Math.abs(g - own) < corridorHalfAt(z), 'the racing line stays inside its way');
      const outside = outsideAt(g, z);
      if (ways.length === 1) assert.equal(outside, 0);
      else if (own === ways[0]) assert.equal(outside, -1);
      else if (own === ways[ways.length - 1]) assert.equal(outside, 1);
      else assert.equal(outside, null, 'a middle way has no open side');
      // An island's ridge stands above the ways either side of it, clear of both corridors
      if (fork) {
        const half = corridorHalfAt(z);
        for (let i = 1; i < ways.length; i++) {
          if (ways[i] - ways[i - 1] < 2 * (half + R.isle.clear + R.isle.room[1])) continue;
          const crest = heightAt((ways[i] + ways[i - 1]) / 2, z);
          const flank = Math.max(heightAt(ways[i - 1] + half, z), heightAt(ways[i] - half, z));
          tallest = Math.max(tallest, crest - flank);
        }
      }
    }
  }
  assert.ok(Number.isFinite(wanderAt(-30000)));
}
assert.ok(grand >= 8, `${grand} grand forks in 120 km`);
assert.ok(three > 0 && four > 0, `${three} of three ways and ${four} of four`);
assert.ok(steepest < 1.5, `a way moves ${steepest.toFixed(2)} m across per metre down`);
assert.ok(tallest > 3, `the tallest island ridge stands ${tallest.toFixed(1)} m over its ways`);
console.log(`ways: ${grand} grand forks in 120 km, ${three} of three ways and ${four} of four; `
  + `a way crosses the hill at up to ${steepest.toFixed(2)} m per metre; island ridges up to ${tallest.toFixed(1)} m`);
