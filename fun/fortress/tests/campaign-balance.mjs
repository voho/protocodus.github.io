// Plays every campaign siege many times with a simple aiming crew and prints
// the gold it took. Run by hand after changing the physics, the garrison or
// the roster: node tests/campaign-balance.mjs [first] [last] [games] [seeds]
import { FortressSimulation, AMMO, LAYOUT_VERSION } from '../simulation.js';
import { SIEGES, siegeRules } from '../campaign.js';

const [first = 1, last = SIEGES.length, games = 12, tries = 1] = process.argv.slice(2).map(Number);
const cost = new Map(AMMO.map((a) => [a.id, a.cost]));

function play(siege, seed, luck) {
  let state = luck * 2654435761 >>> 0;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  const pick = (list) => list[Math.floor(random() * list.length)];
  const sim = new FortressSimulation(siege.size, seed, LAYOUT_VERSION, siege.style, { ...siegeRules(siege), chest: Infinity });
  const run = (seconds) => { for (let i = 0; i < seconds * 30 && sim.orcsRemaining; i++) sim.update(1 / 30); };
  let stale = 0;
  while (sim.orcsRemaining && !sim.lost && sim.spent < 1500 && sim.time < 400) {
    const guards = [...sim.guards];
    const bombers = guards.filter((g) => g.role === 'bomber');
    const target = bombers.length && random() < 0.5 ? pick(bombers) : pick(guards);
    const barrels = sim.bodies.filter((e) => e.kind === 'barrel');
    const aim = barrels.length && random() < 0.3 ? pick(barrels) : target;
    // Cheap shots for lone or exposed orcs, heavier ones for a crowd.
    const crowd = guards.filter((g) => Math.hypot(g.x - aim.x, g.y - aim.y) < 130).length;
    const breakers = siege.ammo.filter((id) => stale < 3 && sim.garrison.wardOver(aim, sim.release) && (id === 'scatter-shot' || id === 'frost-orb'));
    // Whatever is not working gets replaced by something heavier.
    const options = siege.ammo.filter((id) => stale > 2 ? cost.get(id) >= 45 : crowd > 1 ? cost.get(id) >= 20 : cost.get(id) <= 45);
    const id = pick(breakers.length ? breakers : options.length ? options : siege.ammo);
    const nearer = aim.x < sim.level.sections[0].center ? 'left' : 'right';
    const side = sim.engines[nearer].hull > 0 && random() < 0.85 ? nearer : nearer === 'left' ? 'right' : 'left';
    sim.selectSide(side);
    if (!sim.stats.ready) { run(0.3); sim.selectSide(sim.engines.left.hull > 0 ? 'left' : 'right'); }
    const { angle, power } = sim.aimForPoint(id, aim.x + (random() - 0.5) * 24, aim.y + (random() - 0.5) * 20);
    if (!sim.fire(id, angle, power)) { run(0.5); continue; }
    const before = sim.orcsRemaining;
    for (let i = 0; i < 90 && sim.armedBomb(); i++) {
      run(1 / 30);
      const bomb = sim.armedBomb();
      const near = bomb && Math.hypot(bomb.body.position.x - aim.x, bomb.body.position.y - aim.y);
      if (bomb && (bomb.scatter ? near < 190 : near < 45 || bomb.body.speed < 1 && sim.time - bomb.born > 1)) sim.detonateRemote();
    }
    if (sim.armedBomb()) sim.detonateRemote();
    run(2.6);
    stale = sim.orcsRemaining < before ? 0 : stale + 1;
  }
  return { spent: sim.winningCost, end: sim.lost ?? (sim.orcsRemaining ? sim.spent < 1500 ? 'time' : 'gold' : 'won') };
}

for (const siege of SIEGES.slice(first - 1, last)) {
  for (let t = 0; t < tries; t++) {
    const seed = siege.seed + t * 104729;
    const costs = [];
    const losses = {};
    for (let i = 1; i <= games; i++) {
      const { spent, end } = play(siege, seed, i + t * 100);
      if (end === 'won') costs.push(spent); else losses[end] = (losses[end] ?? 0) + 1;
    }
    costs.sort((a, b) => a - b);
    const at = (q) => costs[Math.min(costs.length - 1, Math.floor(q * costs.length))];
    console.log(JSON.stringify({ siege: siege.number, seed, name: siege.name, losses, p10: at(0.1), p25: at(0.25), p50: at(0.5), p80: at(0.8) }));
  }
}
