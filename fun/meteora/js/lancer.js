/* Meteora — the Lancer: a Harrow elite that shoots from far away.

   It keeps its distance, picks its moment and draws a line of light onto
   its target. The line follows for a second, holds still for a third of
   one, and then the shot goes down it. That third is the whole fight: be
   somewhere else, or behind a rock. */

import { fireBolt, leadPoint } from './weapons.js';
import { NPC_GUNS } from './loadout.js';
import { forward } from './flight.js';
import { dot, len, normalize, sub } from './vec.js';

export const LANCE = { charge: 1.35, hold: 0.32, cool: [3.2, 5], range: 2600, near: 800, far: 1500, cone: Math.cos(14 * Math.PI / 180) };

export const createLance = rng => ({ charge: 0, cool: rng.range(1.5, 4), aim: [0, 0, -1], reach: 0 });

const nose = [0, 0, 0], to = [0, 0, 0];

export function stepLance(world, e, dt) {
  const L = e.lance, target = e.brain.target;
  if (L.charge <= 0) {
    L.cool -= dt;
    if (L.cool > 0 || !target?.alive) return;
    const range = len(sub(to, target.ship.pos, e.ship.pos));
    if (range > LANCE.range || dot(normalize(to, to), forward(nose, e.ship)) < LANCE.cone) return;
    if (world.field.sweepSphere(e.ship.pos, target.ship.pos, 1)) { L.cool = 0.4; return; }
    L.charge = LANCE.charge;
    world.events.push({ type: 'lanceCharge', id: e.id, targetId: target.id, pos: [...e.ship.pos] });
  }
  L.charge -= dt;
  if (!target?.alive) { L.charge = 0; L.cool = 1; return; }
  if (L.charge > LANCE.hold) {
    sub(to, target.ship.pos, e.ship.pos);
    L.reach = len(to);
    // Led for a shot that leaves when the hold is over, as things stand now.
    for (let k = 0; k < 3; k++) to[k] = target.ship.pos[k] + (target.ship.vel[k] - e.ship.vel[k]) * LANCE.hold;
    const lead = leadPoint(nose, e.ship.pos, e.ship.vel, to, target.ship.vel, NPC_GUNS.lance.speed);
    if (lead) normalize(L.aim, sub(to, lead, e.ship.pos));
  }
  if (L.charge > 0) return;
  L.charge = 0;
  L.cool = world.rng.range(LANCE.cool[0], LANCE.cool[1]);
  const bolt = fireBolt(world.weapons, e, null, NPC_GUNS.lance, null, { from: e.ship.pos.map((c, k) => c + L.aim[k] * (e.radius + 3)), dir: L.aim });
  e.lastFired = world.time;
  world.events.push({ type: 'fire', team: e.team, shipId: e.id, pos: [...bolt.pos], vel: [...bolt.vel], weapon: 'lance' });
}
