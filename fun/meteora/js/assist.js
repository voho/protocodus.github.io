/* Meteora — a steadier hand for a thumb.

   A thumb on a stick cannot hold a crosshair on a lead marker the way a
   mouse does. So with a gamepad or a touch screen, when the crosshair is
   within a few degrees of where the target will be, the guns aim there.
   Only the guns: the ship still goes where it is steered, and the gimbal
   still limits how far the barrels swing. */

import { leadPoint } from './weapons.js';
import { dot, len, normalize, qRotate, sub } from './vec.js';

const NEAR = Math.cos(6 * Math.PI / 180);
const COOL = 0.85;   // of the heat that locks the guns: where they rest by themselves
const aimDir = [0, 0, 0], leadDir = [0, 0, 0], nose = [0, 0, 0];

/* Where the guns should point: { point, inReach }, or null when the target
   is nowhere near the crosshair. `inReach`: a bolt fired now would get
   there, and the barrels can swing that far. */
export function assist(world, aimPoint) {
  const p = world.player, t = world.target;
  if (!aimPoint || !p?.alive || !t?.alive || t.team !== 1 || t.folding || t.big) return null;
  const G = p.gun.params;
  const point = leadPoint([0, 0, 0], p.ship.pos, p.ship.vel, t.ship.pos, t.ship.vel, G.speed);
  if (!point) return null;
  normalize(aimDir, sub(aimDir, aimPoint, p.ship.pos));
  sub(leadDir, point, p.ship.pos);
  const range = len(leadDir);
  normalize(leadDir, leadDir);
  if (dot(aimDir, leadDir) < NEAR) return null;
  qRotate(nose, p.ship.q, [0, 0, -1]);
  return { point, inReach: range < G.speed * G.life * 0.9 && dot(nose, leadDir) > Math.cos(G.gimbal ?? 0) };
}
/* Whether the guns, left to themselves, should fire: on target, and with
   heat to spare so that they never lock. */
export const shouldFire = (world, aid) => !!aid?.inReach && world.player.gun.heat < world.player.gun.params.lockAt * COOL;
