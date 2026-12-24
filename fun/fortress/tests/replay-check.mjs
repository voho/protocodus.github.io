// The orders of a finished siege, given again, fell the same fort the same way.
import assert from 'node:assert/strict';
import { FortressSimulation, seededRandom } from '../simulation.js';
import { SIEGES, siegeRules } from '../campaign.js';

const state = (sim) => ({ ticks: sim.ticks, weather: sim.weatherTick, orcs: sim.orcsRemaining, spent: sim.spent, bounty: sim.bounty,
  engines: [sim.engines.left.hull, sim.engines.right.hull], pieces: sim.bodies.map(({ id, body }) => [id, body.position.x, body.position.y, body.angle]) });

// Frost and nets, rain and a balloon, a storm with every kind of shot.
for (const number of [9, 12, 23]) {
  const siege = SIEGES[number - 1], random = seededRandom(number);
  const stage = () => new FortressSimulation(siege.size, siege.seed, 4, siege.style, siegeRules(siege));
  const played = stage();
  // A player’s frames come at uneven lengths, and he takes his time over the first shot.
  const wait = (frames) => { for (let i = 0; i < frames; i++) played.update(0.004 + random() * 0.03); };
  wait(120);
  for (let shot = 0; shot < 7 && played.guards.size && !played.lost; shot++) {
    played.selectSide(random() < 0.5 ? 'left' : 'right');
    const ammo = siege.ammo[Math.floor(random() * siege.ammo.length)];
    const mark = [...played.guards][Math.floor(random() * played.guards.size)];
    const { angle, power } = played.aimForPoint(ammo, mark.x, mark.y);
    played.fire(ammo, angle, power);
    wait(110);
    played.detonateRemote();
    wait(60);
  }
  assert.ok(played.orders.length > 4 && played.stats.destruction > 0);
  const again = stage();
  again.replay(played.orders);
  while (again.weatherTick < played.weatherTick) again.update(Math.min(0.1, (played.weatherTick - again.weatherTick) / 120));
  assert.deepEqual(state(again), state(played), siege.name + ' falls the same way twice');
}
console.log('Fortress replay checks passed: three sieges repeat to the last fragment.');
