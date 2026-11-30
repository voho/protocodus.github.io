// Run from fun/steil: node tests/course-check.mjs
/* The course against its rules (DESIGN §1, §3.4), in stages:
     1. rules only: design speed, braking, sight lines, jumps flown and
        rolled, steep stretches, the authored layout;
     2. the pilot rides each section from its checkpoint (needs pilot.js);
     3. the pilot rides the whole course (needs pilot.js).
   Only stage 1 exists until the pilot does. The ground is the baked DEM
   when it is there, else the plane falling toward +Z that fits the centre
   line best (as in ground-check): the real DEM is built to pass close to
   the line, and flatDem's own 17% would miss it by a hundred metres. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { COURSE } from '../js/course.js';
import { buildTrack } from '../js/track.js';
import { createGround } from '../js/ground.js';
import { decodeDem, flatDem } from '../js/dem.js';
import {
  designSpeed, cornerLimit, brakeLimit, brakingZones, sightLines, jumpLandings, rollThrough, chutes,
} from '../js/course-rules.js';

const DEM = new URL('../assets/terrain/', import.meta.url);
const baked = existsSync(new URL('dem.json', DEM)) && existsSync(new URL('dem.bin', DEM));
const track = buildTrack(COURSE);
function fittedDem(line) {
  let sz = 0, sy = 0, szz = 0, szy = 0;
  for (let i = 0; i < line.count; i++) {
    sz += line.z[i];
    sy += line.y[i];
    szz += line.z[i] * line.z[i];
    szy += line.z[i] * line.y[i];
  }
  const n = line.count, slope = (sz * sy - n * szy) / (n * szz - sz * sz);
  return flatDem({ slope, y0: (sy + slope * sz) / n });
}
const dem = baked
  ? decodeDem(JSON.parse(readFileSync(new URL('dem.json', DEM), 'utf8')), readFileSync(new URL('dem.bin', DEM)).buffer)
  : fittedDem(track);
const ground = createGround(track, dem);
const { step, startS, finishS, sections, features } = track;
const index = (s) => Math.round(s / step);
const at = (s) => (s - startS).toFixed(0);

/* ===========================================================================
   Stage 1: the rules
   ======================================================================== */
function stage1() {
  // The layout DESIGN §1 asks for.
  assert.deepEqual(sections.map((section) => [section.id, section.biome]), [
    ['start-meadow', 'meadow'], ['meadow-flow', 'meadow'], ['ridge-straight', 'meadow'],
    ['treeline-granite', 'rock'], ['larch-switchbacks', 'forest'], ['forest-jump-line', 'forest'],
    ['forest-road', 'forest'], ['lower-pasture', 'meadow'], ['village-approach', 'village'], ['finish', 'village'],
  ]);
  const timed = finishS - startS;
  const descent = track.frameAt(startS).y - track.frameAt(finishS).y;
  assert.ok(timed > 2200 && timed < 2400, `${timed.toFixed(0)} m timed`);
  assert.ok(descent > 370 && descent < 430, `${descent.toFixed(0)} m of descent`);
  // The trail crosses the tree line, about 1900 m, where the rock gives way to the larches.
  const treeLine = track.frameAt(sections.find((section) => section.id === 'larch-switchbacks').s0).y;
  assert.ok(Math.abs(treeLine - 1900) < 25, `the switchbacks start at ${treeLine.toFixed(0)} m`);

  const speed = designSpeed(track, ground);
  const corner = cornerLimit(track, ground);
  const brake = brakeLimit(track);
  assert.ok(speed instanceof Float32Array && speed.length === track.count);
  assert.equal(speed[index(startS)], 0, 'the run starts from rest on the start line');
  for (let i = index(startS); i < track.count; i++) {
    assert.ok(Number.isFinite(speed[i]) && speed[i] >= 0, `design speed ${speed[i]} at s = ${at(i * step)}`);
    assert.ok(speed[i] <= corner[i] * (1 + 1e-6), `design speed over the corner limit at s = ${at(i * step)}`);
    if (i * step <= finishS) assert.ok(brake[i] > 0, `brakes cannot hold the bike at s = ${at(i * step)}`);
  }
  for (const section of sections) {
    for (let s = section.s0 + 5; s < section.s1; s += step) assert.ok(speed[index(s)] > 2, `the bike stalls at s = ${at(s)}`);
  }

  /* Every braking zone asks for at most 80% of the deceleration there is.
     The speeds are kept in single precision, which reads back as a few
     parts in ten thousand of the share. */
  const zones = brakingZones(track, speed);
  for (const zone of zones) {
    assert.ok(zone.share <= 0.8 + 1e-3, `braking at ${at(zone.s0)}–${at(zone.s1)} needs ${(100 * zone.share).toFixed(0)}% of the brakes`);
  }

  // Sustained pitches ≤ 28%; steeper is a chute: ≤ 40%, ≤ 30 m, and not
  // ending within 35 m of a corner tighter than 8 m.
  for (const chute of chutes(track)) {
    const where = `chute at ${at(chute.s0)}–${at(chute.s1)}`;
    assert.ok(chute.max <= 0.40, `${where} reaches ${(100 * chute.max).toFixed(0)}%`);
    assert.ok(chute.s1 - chute.s0 <= 30, `${where} is ${(chute.s1 - chute.s0).toFixed(0)} m long`);
    assert.ok(chute.tight >= 8, `${where} runs into a ${chute.tight.toFixed(1)} m corner`);
  }

  // Sight lines: 1.5 s of trail ahead in view everywhere.
  const sight = sightLines(track, ground, speed);
  let tightestSight = Infinity;
  for (const view of sight) {
    assert.ok(view.seen >= view.need, `at s = ${at(view.s)} only ${view.seen.toFixed(1)} of ${view.need.toFixed(1)} m is in view`);
    if (view.v > 1) tightestSight = Math.min(tightestSight, view.seen / view.v);
  }

  // No mandatory gaps: every jump is a table, a filled step-down, a drop or a roller.
  for (const feature of features) {
    assert.ok(['roller', 'tabletop', 'stepdown', 'drop', 'rockGarden', 'roots', 'berm', 'bridge'].includes(feature.type), feature.type);
  }
  // Flown at 0.85, 1 and 1.15 of design speed, every jump lands softly, the
  // tables are cleared at design speed, and nothing is jumped out of a bend.
  let hardest = 0;
  for (const flight of jumpLandings(track, ground, speed)) {
    const where = `${flight.id} at ${(flight.scale * 100).toFixed(0)}% (${flight.v.toFixed(1)} m/s)`;
    assert.ok(flight.vn < 4.5, `${where} lands at ${flight.vn.toFixed(2)} m/s`);
    hardest = Math.max(hardest, flight.vn);
    if (flight.type === 'tabletop' && flight.scale === 1) assert.ok(flight.clears, `${where} cases the deck`);
    if (flight.type !== 'roller') assert.ok(flight.bend <= 1 / 30, `${flight.id} is jumped in a ${(1 / flight.bend).toFixed(0)} m bend`);
  }
  let hardestRoll = 0;
  for (const roll of rollThrough(track, ground, 3)) {
    assert.ok(roll.vn < 4.5, `${roll.id} rolled at 3 m/s lands at ${roll.vn.toFixed(2)} m/s`);
    hardestRoll = Math.max(hardestRoll, roll.vn);
  }
  /* A passive rider is not thrown off the top of a roller at 7.5 m/s: the
     crest of a cosine bump of height h and length L bends at 2π²h/L². */
  for (const roller of features.filter((feature) => feature.type === 'roller')) {
    const bend = 2 * Math.PI ** 2 * roller.height / (roller.s1 - roller.s0) ** 2;
    assert.ok(7.5 ** 2 * bend < 9.81, `${roller.id} throws a rider at 7.5 m/s`);
  }
  // The bridge deck is as wide as the tread on it, and the bridge prop stands on it.
  for (const bridge of features.filter((feature) => feature.type === 'bridge')) {
    for (let s = bridge.s0; s <= bridge.s1; s += 0.25) {
      assert.ok(track.frameAt(s).halfWidth <= 0.5 * bridge.width + 1e-6, `the tread is wider than ${bridge.id} at s = ${at(s)}`);
    }
    assert.ok(track.props.some((prop) => prop.kind === 'bridge' && prop.s === bridge.s0), `${bridge.id} has its bridge prop`);
  }

  // Props: the hut on the start line, the arch on the finish line, and the
  // buildings clear of every leg of the trail.
  const only = (kind) => track.props.filter((prop) => prop.kind === kind);
  assert.equal(only('startHut').length, 1);
  assert.equal(only('startHut')[0].s, startS);
  assert.equal(only('finishArch').length, 1);
  assert.ok(Math.abs(only('finishArch')[0].s - finishS) < 1e-9);
  // Half the diagonal of each footprint (props.md), plus a metre.
  const reach = { chalet: Math.hypot(4.5, 3.5) + 1.4 + 1, hayBarn: Math.hypot(2, 2.5) + 1, sign: 1 };
  const spot = {};
  for (const prop of track.props) {
    if (!(prop.kind in reach)) continue;
    track.locate(prop.x, prop.z, null, spot);
    const clear = spot.dist - track.frameAt(spot.s).halfWidth;
    assert.ok(clear >= reach[prop.kind], `${prop.kind} at s = ${at(prop.s)} stands ${clear.toFixed(1)} m from the tread`);
  }
  const { medals } = COURSE;
  assert.ok(medals.gold <= medals.pilot && medals.pilot < medals.silver && medals.silver < medals.bronze);

  // The table, for the eye.
  const rows = [['section', 'from m', 'length', 'descent', 'grade %', 'max %', 'min R', 'v_d m/s', 'time s']];
  let total = 0;
  for (const section of sections) {
    const i0 = index(section.s0), i1 = index(section.s1);
    let maxGrade = -Infinity, minRadius = Infinity, low = Infinity, high = 0, time = 0;
    for (let i = i0; i < i1; i++) {
      maxGrade = Math.max(maxGrade, track.grade[i]);
      minRadius = Math.min(minRadius, 1 / Math.abs(track.curvature[i]));
      low = Math.min(low, speed[i]);
      high = Math.max(high, speed[i]);
      time += step / Math.max(0.5 * (speed[i] + speed[i + 1]), 0.5);
    }
    total += time;
    const length = section.s1 - section.s0, drop = track.y[i0] - track.y[i1];
    rows.push([section.id, at(section.s0), length.toFixed(0), drop.toFixed(1), (100 * drop / length).toFixed(1),
      (100 * maxGrade).toFixed(0), minRadius > 1e3 ? '—' : minRadius.toFixed(1), `${low.toFixed(1)}–${high.toFixed(1)}`, time.toFixed(1)]);
  }
  const widths = rows[0].map((_, column) => Math.max(...rows.map((cells) => cells[column].length)));
  for (const cells of rows) console.log(cells.map((cell, column) => cell.padStart(widths[column])).join('  '));
  return `${timed.toFixed(0)} m, ${descent.toFixed(0)} m down, ${total.toFixed(0)} s at design speed `
    + `(${baked ? 'baked DEM' : 'fitted plane'}); ${zones.length} braking zones, sight ≥ ${tightestSight.toFixed(2)} s, `
    + `hardest landing ${hardest.toFixed(2)} m/s, rolled at 3 m/s ${hardestRoll.toFixed(2)} m/s`;
}

console.log(`course-check ok: stage 1 — ${stage1()}`);
