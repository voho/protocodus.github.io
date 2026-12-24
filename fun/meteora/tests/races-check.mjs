// Run with: node tests/races-check.mjs
// The races: every course can be flown clean, its medals are in reach, and
// the ghosts fly the lines they were recorded on.
import fs from 'node:fs';
import { test, run, assert, near } from './harness.mjs';
import { COURSES } from '../js/races.js';
import { GATE, createRace, ghostAt, ghostOf, raceClock, raceMedal, readGhost, stepRace } from '../js/race.js';
import { freshProgress, recordRace } from '../js/campaign.js';
import { BOLD, SAINT, flyCourse } from '../tools/race-ghost.mjs';

const flown = Object.fromEntries(Object.entries(COURSES).map(([id, def]) => [id, { saint: flyCourse(def, SAINT), bold: flyCourse(def, BOLD) }]));

test('Saint flies every course clean, a little inside silver; a bolder line takes gold', () => {
  for (const [id, { saint, bold }] of Object.entries(flown)) {
    const { race } = COURSES[id];
    assert.ok(saint.race.done && saint.missed === 0, `${id}: gate ${saint.race.next}, missed ${saint.missed}`);
    assert.equal(raceMedal(race, saint.race.time), 'silver', `${id} ${saint.race.time}`);
    assert.equal(raceMedal(race, bold.race.time), 'gold', `${id} ${bold.race.time}`);
    assert.equal(saint.world.mission.outcome ?? 'won', 'won');
  }
});
test('the ghosts in assets/ghosts are Saint\'s runs as the ship flies now', () => {
  for (const [id, { saint }] of Object.entries(flown)) {
    const file = JSON.parse(fs.readFileSync(new URL(`../assets/ghosts/${id}.json`, import.meta.url)));
    assert.ok(readGhost(file, COURSES[id].race), id);
    near(file.time, saint.race.time, 0.02, `${id}: record them again with tools/race-ghost.mjs --write`);
  }
});
test('a ghost passes through every gate at the time it did', () => {
  for (const [id, { saint, bold }] of Object.entries(flown)) for (const { race } of [saint, bold]) {
    const ghost = ghostOf(race, 'swift'), pos = [0, 0, 0], q = [0, 0, 0, 1];
    race.gates.forEach((g, i) => {
      ghostAt(ghost, ghost.splits[i], pos, q);
      const off = Math.hypot(...pos.map((c, k) => c - g.pos[k]));
      assert.ok(off < GATE.radius + 4, `${id} gate ${i}: ${off}`);
      near(Math.hypot(...q), 1, 1e-6);
    });
    // And never jumps in between.
    let last = null;
    for (let t = 0; t <= ghost.time; t += 0.02) {
      ghostAt(ghost, t, pos, q);
      if (last) assert.ok(Math.hypot(...pos.map((c, k) => c - last[k])) < 22, `${id} jumps at ${t}`);
      last = [...pos];
    }
  }
});
test('a gate counts from the front and through the hoop, and gives fuel back', () => {
  const def = COURSES.ring.race, g = def.gates[0];
  const at = (d, side = 0) => { const s = Math.abs(g.normal[1]) < 0.9 ? [g.normal[2], 0, -g.normal[0]] : [1, 0, 0]; return g.pos.map((c, k) => c + g.normal[k] * d + s[k] * side); };
  const go = (...places) => {
    const ship = { pos: places[0], q: [0, 0, 0, 1], vel: [0, 0, 0], boost: 10, stats: { boost: { capacity: 100 } } };
    const w = { race: createRace(def), player: { alive: true, ship }, events: [] };
    for (const p of places) { ship.pos = p; stepRace(w, 1 / 120); }
    return { next: w.race.next, boost: ship.boost, events: w.events.map(e => e.type).join() };
  };
  assert.deepEqual(go(at(-3), at(3)), { next: 1, boost: 10 + GATE.fuel, events: 'gate' });
  assert.deepEqual(go(at(3), at(-3)), { next: 0, boost: 10, events: '' });
  assert.deepEqual(go(at(-3, 100), at(3, 100)), { next: 0, boost: 10, events: 'gateMissed' });
  assert.deepEqual(go(at(-3, 2000), at(3, 2000)), { next: 0, boost: 10, events: '' });
});
test('the best time is kept, and gold everywhere is a commendation', () => {
  const p = freshProgress(), res = { won: true, stats: { kills: {}, hullTaken: 0 }, objectives: [] };
  const go = (id, time, medal) => recordRace(p, res, { id, time, medal, hull: 'swift' });
  const first = go('ring', 50, 'bronze');
  assert.ok(first.newBest); assert.deepEqual(first.commendations, [], 'a race is no mission won');
  assert.ok(!go('ring', 55, 'bronze').newBest);
  assert.deepEqual(go('ring', 40, 'gold').commendations.map(c => c.id), ['racer']);
  go('needle', 70, 'gold');
  assert.deepEqual(go('sling', 69, 'gold').commendations.map(c => c.id), ['grandprix']);
  assert.equal(p.races.ring.time, 40);
  assert.equal(raceClock(69.5), '1:09.50');
});
test('a ghost that is not one is not flown', () => {
  const { race } = COURSES.ring, good = ghostOf(flown.ring.saint.race, 'swift');
  assert.ok(readGhost(JSON.parse(JSON.stringify(good)), race));
  for (const bad of [null, {}, { ...good, track: good.track.slice(0, 70) }, { ...good, splits: [] }, { ...good, track: [...good.track.slice(0, -1), 'x'] }]) assert.equal(readGhost(bad, race), null);
  assert.equal(readGhost(good, COURSES.needle.race), null, 'another course');
});
await run();
