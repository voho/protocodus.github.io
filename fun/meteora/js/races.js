/* Meteora — the race courses (race.js runs them), each a mission of its own:
   a line of gates, the rock cleared just enough to fly it, and nobody to
   shoot at. */

import { defineMission } from './mission.js';
import { belt, lanesOf } from './missions/belt.js';
import { normalize, sub } from './vec.js';
import { refit } from './world.js';
import { GATE } from './race.js';

/* Racing trim: side thrusters several times stronger, so that a ship at speed
   goes round a corner instead of past it. */
const TRIM = { lateral: 4, forward: 1.5, reverse: 2.5 };
const trimmed = B => ({ ...B, flight: { ...B.flight, accel: { ...B.flight.accel, ...Object.fromEntries(Object.entries(TRIM).map(([k, v]) => [k, B.flight.accel[k] * v])) } } });

/* ---------- the courses ---------- */

const RIM = [0, 900, 9500];
const loop = Array.from({ length: 15 }, (_, i) => {
  const a = i / 15 * Math.PI * 2, r = 2250 + 520 * Math.sin(3 * a);
  return [Math.sin(a) * r, 330 * Math.sin(2 * a), -Math.cos(a) * r];
});
const needle = Array.from({ length: 16 }, (_, i) => {
  const out = i < 8, k = out ? i : 15 - i, side = i % 2 ? 1 : -1;
  return [(out ? -900 : 900) + side * 330, side * 170 * (k % 3 ? 1 : -1), 2600 - k * 740];
});
// Down toward the hole, round it, and out again with what the fall gave.
const sling = Array.from({ length: 21 }, (_, i) => {
  const a = i / 20 * Math.PI * 1.25, k = Math.sin(i / 20 * Math.PI), r = 9500 - 5200 * k;
  return [Math.sin(a) * r, 900 - 1100 * k, Math.cos(a) * r];
});

/* `gold` and `silver` in seconds; finishing at all is bronze. Silver is a
   little slower than Saint. */
const course = (id, title, points, { lane = 50, field = {}, text, location, silver, gold, ...def }) => {
  const gates = points.map((pos, i) => {
    const a = points[i - 1] ?? pos, b = points[i + 1] ?? pos;
    return { pos, normal: normalize([0, 0, 0], sub([0, 0, 0], b, a)) };
  });
  // A run up to the first gate, straight through it.
  const start = gates[0].pos.map((c, k) => c - gates[0].normal[k] * 700);
  return defineMission({
    id, title, location, text, race: { gates, silver, gold }, seed: 9, hints: false, music: 'combat',
    fieldSeed: 1234, start: { pos: start, forward: gates[0].normal, speed: 110 },
    field: belt({ spawn: start, spawnClear: 120, lanes: lanesOf([start, ...points], lane), clear: points.map(pos => ({ pos, r: GATE.radius + 18 })), ...field }),
    models: ['fighter', 'swift', 'anvil'], area: { centre: [0, 0, 0], radius: 14000 },
    recommend: { hull: 'swift', primary: 'pulse', secondaries: ['hornet'], reactor: 'hearth', why: 'The Swift: nothing in the Watch turns or burns like it.' },
    *script(m) {
      const race = m.world.race, p = m.player;
      p.base = trimmed(p.base); refit(m.world);
      m.objective('gates', 'Fly through every gate', { count: { n: 0, of: gates.length } });
      const nav = m.nav('gate', 'Gate 1', gates[0].pos, { r: GATE.radius });
      m.on('gate', ev => {
        m.progress('gates', ev.i + 1, gates.length);
        if (race.next < gates.length) { nav.pos = [...gates[race.next].pos]; nav.name = race.next === gates.length - 1 ? 'Finish' : `Gate ${race.next + 1}`; }
      });
      yield m.until(() => race.done);
      m.hideNav('gate');
      m.complete('gates');
      m.win();
    },
    ...def,
  });
};

export const COURSES = {
  ring: course('ring', 'The Ring Road', loop, {
    location: 'Sector Seven', text: 'Fifteen gates round the home belt: wide turns, room to burn.',
    lane: 60, silver: 46.5, gold: 40.5,
  }),
  needle: course('needle', 'Needlework', needle, {
    location: 'Kalavryta Deep', text: 'Sixteen gates sewn through the thickest rock in the belt. Drift the corners, skim the walls.',
    lane: 34, env: 'kalavryta', fieldSeed: 777, silver: 82, gold: 74,
    field: { density: 1.25, sizes: [1, 1, 1.3, 1.4, 1.1], landmarks: 5 },
  }),
  sling: course('sling', 'Slingshot', sling, {
    location: 'The rim of the Well', text: 'Twenty-one gates down past a black hole and out again. Let it pull you, and be pointing the right way when it lets go.',
    env: 'well', soundtrack: 'gravity', field: { density: 0, landmarks: 0 }, silver: 65, gold: 62.6,
    well: { pos: [0, 0, 0], rs: 1500, gm: 2.4e8, disk: { normal: [0.2, 1, 0.1], inner: 3, outer: 14, gain: 2.2 } },
    area: { centre: [0, 0, 0], radius: 22000 },
  }),
};
