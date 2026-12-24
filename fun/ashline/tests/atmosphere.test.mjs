import test from 'node:test';
import assert from 'node:assert/strict';
import {skyAt, strikeSpan, strikeTime, WEATHER, WEATHER_BLOCK, DAY_LENGTH} from '../atmosphere.js';

const sector = (seed, environment = 'ash') => ({seed, environment});
const seeds = Array.from({length: 40}, (_, i) => `SKY-${i}`);

test('the sky is a pure function of the seed and the clock', () => {
  for (const seed of seeds) for (const clock of [0, 91.5, 640, 5000.25]) assert.deepEqual(skyAt(sector(seed), clock), skyAt(sector(seed), clock));
});

test('every operation opens in clear daylight', () => {
  for (const seed of seeds) for (const environment of ['ash', 'jungle', 'desert', 'tundra']) {
    const sky = skyAt(sector(seed, environment), 0);
    assert.equal(sky.weather, 'clear'); assert(sky.night < .1, `${seed} opens at night ${sky.night}`);
  }
});

test('night comes round and never darkens the ground past readability', () => {
  for (const environment of ['ash', 'jungle', 'desert', 'tundra']) {
    let darkest = 255, nights = 0;
    for (let clock = 0; clock < DAY_LENGTH * 6; clock += 3) {
      const sky = skyAt(sector('SKY-NIGHT', environment), clock);
      assert(sky.ambient.every(c => c >= 0 && c <= 255) && sky.night >= 0 && sky.night <= 1);
      const [r, g, b] = sky.ambient; darkest = Math.min(darkest, .3 * r + .59 * g + .11 * b);
      if (sky.night > .95) nights++;
    }
    assert(nights > 100, 'Nights happen'); assert(darkest > 120, `Ambient light bottoms out at ${darkest}`);
  }
});

test('light and weather change without steps', () => {
  for (const environment of ['ash', 'jungle', 'desert', 'tundra']) {
    let last = skyAt(sector('SKY-SMOOTH', environment), 0);
    for (let clock = .1; clock < DAY_LENGTH * 4; clock += .1) {
      const sky = skyAt(sector('SKY-SMOOTH', environment), clock);
      assert(Math.abs(sky.night - last.night) < .02 && Math.abs(sky.cloud - last.cloud) < .02, `Jump at ${clock}`);
      if (sky.weather !== last.weather) assert(Math.min(sky.strength, last.strength) < .02, `${last.weather} cut to ${sky.weather} at ${clock}`);
      last = sky;
    }
  }
});

test('each environment draws its own weather, and only storms flash', () => {
  const allowed = {ash: ['clear', 'ashfall', 'squall'], jungle: ['clear', 'rain', 'storm'], desert: ['clear', 'dust', 'sandstorm'], tundra: ['clear', 'snow', 'blizzard']};
  for (const [environment, names] of Object.entries(allowed)) {
    const met = new Set();
    for (const seed of seeds) for (let block = 0; block < 30; block++) {
      const sky = skyAt(sector(seed, environment), (block + .5) * WEATHER_BLOCK); met.add(sky.weather);
      if (!WEATHER[sky.weather].lightning) assert.equal(sky.flash, 0);
    }
    assert.deepEqual([...met].sort(), [...names].sort());
  }
});

test('lightning strikes inside its own span, so flash and thunder agree', () => {
  let strikes = 0;
  for (let span = 0; span < 400; span++) {
    const at = strikeTime(sector('SKY-STORM', 'jungle'), span);
    if (at === null) continue;
    strikes++; assert.equal(strikeSpan(at), span); assert.equal(strikeSpan(at + .5), span);
  }
  assert(strikes > 120 && strikes < 300);
});
