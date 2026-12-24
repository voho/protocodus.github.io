// The powder balloon: the garrison's supply line. It drifts to and fro over
// the roofs with two lit kegs under its basket. One hole in the cloth and the
// kegs fall on whatever is below, so the crews wait for the right moment.
import Matter from './vendor/matter.min.js';

const { Body } = Matter;
export const CLOTH = { width: 29, height: 32, rise: 62 };
const CLEARANCE = 16, REACH = 80, PERIOD = 26, KEGS = 2;

// The lane over a fort. The view has to leave room for it.
export function balloonLane({ left, right, base, heights, storey }) {
  const y = base - Math.max(...heights) * storey - 24 - CLEARANCE;
  return { x: (left + right) / 2, sway: (right - left) / 2 + REACH, y, top: y - CLOTH.rise - CLOTH.height };
}

export function createBalloon(sim) {
  const lane = balloonLane(sim.level.sections[0]);
  // Start at one end of the lane, so nobody gets a free drop with the first shot.
  const start = sim.seed & 2 ? Math.PI / 2 : -Math.PI / 2;
  const balloon = { vx: 0, poppedAt: undefined };

  function drift() {
    const turn = start + sim.time * Math.PI * 2 / PERIOD;
    balloon.x = lane.x + lane.sway * Math.sin(turn);
    balloon.vx = lane.sway * Math.cos(turn) * Math.PI * 2 / PERIOD;
    balloon.y = lane.y + 4 * Math.sin(sim.time * 1.1);
  }
  drift();

  function pop() {
    if (balloon.poppedAt !== undefined) return;
    balloon.poppedAt = sim.time;
    const { x, y, vx } = balloon;
    sim.events.push({ type: 'balloon-pop', x, y: y - CLOTH.rise, strength: 0.9 });
    sim.events.push({ type: 'feat', feat: 'balloon', x, y: y - CLOTH.rise, strength: 0.7 });
    sim.events.push({ type: 'faint', x, y: y - 14, material: 'orc', strength: 0.6, id: 2, role: 'pilot', frozen: false,
      vx, vy: -60, angle: 0, gunAngle: vx < 0 ? Math.PI : 0 });
    for (let i = 0; i < KEGS; i++) {
      const keg = sim.add('barrel', 'barrel', x + (i * 2 - 1) * 13, y + 10, 24, 32, 'powder');
      Body.setVelocity(keg.body, { x: vx / 60, y: 0 });
      // They go off when they land hard. A soft landing only waits for the fuse.
      keg.fuse = sim.time + 1.5 + i * 0.3;
    }
  }

  return Object.assign(balloon, {
    blast(origin, radius) {
      if (Math.hypot(origin.x - balloon.x, origin.y - balloon.y + CLOTH.rise) < radius * 0.7 + CLOTH.width) pop();
    },
    update() {
      if (balloon.poppedAt !== undefined) return;
      drift();
      for (const { radius, body: { position: p } } of sim.projectiles)
        if (Math.hypot((p.x - balloon.x) / (CLOTH.width + radius), (p.y - balloon.y + CLOTH.rise) / (CLOTH.height + radius)) < 1) return pop();
    },
  });
}
