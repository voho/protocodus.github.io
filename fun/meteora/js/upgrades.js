/* Meteora — what a Survival run is built from.

   After each wave the pilot picks one of three upgrades. They last for the
   run and stack up to `max` times. `apply` changes the numbers in
   `p.mods` (pilot-systems.js), or hands something over on the spot.

   Rarer ones are stronger and turn up more often the longer the run lasts:
   `tier` 1 common, 2 rare, 3 one-off. The wave's number is all the luck
   there is; the draw uses the world's own seeded dice, like everything else. */

import { refit } from './world.js';

const mul = (key, by) => (p, n) => { p.mods[key] = 1 + by * n; };
const add = (key, by) => (p, n) => { p.mods[key] = by * n; };

/* `n` is how many of it the pilot now has. */
export const UPGRADES = {
  barrels: { name: 'Hot barrels', kind: 'guns', tier: 1, max: 5, text: 'Guns fire 12% faster.', apply: mul('rate', 0.12) },
  charges: { name: 'Overcharged bolts', kind: 'guns', tier: 1, max: 5, text: 'Bolts hit 14% harder.', apply: mul('damage', 0.14) },
  sink: { name: 'Heat sinks', kind: 'guns', tier: 1, max: 3, text: 'Guns cool 35% faster.', apply: mul('cool', 0.35) },
  tungsten: { name: 'Tungsten cores', kind: 'guns', tier: 1, max: 3, text: 'Bolts ignore another 25% of armour.', apply: add('pierce', 0.25) },
  gimbal: { name: 'Loose gimbals', kind: 'guns', tier: 1, max: 2, text: 'Guns swing 5° further toward the crosshair.', apply: add('gimbal', 5 * Math.PI / 180) },
  twin: { name: 'Twin cast', kind: 'guns', tier: 2, max: 3, text: 'Every fourth shot fires both barrels, then every third, then every second.', apply: add('twin', 1) },
  arc: { name: 'Arc discharge', kind: 'guns', tier: 2, max: 3, text: 'A kill throws lightning into one more nearby hostile.', apply: add('arc', 1) },
  gyros: { name: 'Drift gyros', kind: 'guns', tier: 2, max: 3, text: 'Bolts fired while drifting hit 50% harder.', apply: add('drift', 0.5) },

  capacitor: { name: 'Shield capacitor', kind: 'shields', tier: 1, max: 5, text: '20% more shield.', apply: mul('shield', 0.2) },
  emitters: { name: 'Quick emitters', kind: 'shields', tier: 1, max: 3, text: 'Shields recharge 35% faster.', apply: mul('regen', 0.35) },
  relay: { name: 'Fast relays', kind: 'shields', tier: 1, max: 2, text: 'Shields start recharging 25% sooner.', apply: (p, n) => { p.mods.delay = 0.75 ** n; } },
  plating: { name: 'Spaced plating', kind: 'hull', tier: 1, max: 3, text: '8% more armour and 15% more hull.', apply: (p, n) => { p.mods.armor = 0.08 * n; p.mods.hull = 1 + 0.15 * n; } },
  weave: { name: 'Mending weave', kind: 'hull', tier: 1, max: 3, text: 'Repairs 12% of the hull after every wave.', apply: add('mend', 0.12) },
  leech: { name: 'Salvage claws', kind: 'hull', tier: 2, max: 3, text: 'Every kill patches 3 points of hull.', apply: add('leech', 3) },
  prow: { name: 'Ram prow', kind: 'hull', tier: 2, max: 2, text: 'Collisions hurt you half as much, and whatever you ram four times as much.', apply: add('ram', 1) },
  wind: { name: 'Second wind', kind: 'shields', tier: 3, max: 1, text: 'Once a wave, falling below a quarter hull refills the shields.', apply: add('secondWind', 1) },

  nozzles: { name: 'Bored nozzles', kind: 'engines', tier: 1, max: 3, text: '8% faster.', apply: mul('speed', 0.08) },
  thrusters: { name: 'Hot thrusters', kind: 'engines', tier: 1, max: 3, text: 'Turns 10% quicker and slides 20% harder.', apply: (p, n) => { p.mods.turn = 1 + 0.1 * n; p.mods.lateral = 1 + 0.2 * n; } },
  burner: { name: 'Deep burner', kind: 'engines', tier: 1, max: 3, text: '35% more afterburner, back 35% sooner.', apply: mul('burner', 0.35) },
  static: { name: 'Static hull', kind: 'engines', tier: 2, max: 3, text: 'Skimming a rock charges the hull; the charge leaps to the nearest hostile.', apply: add('static', 1) },

  loader: { name: 'Autoloader', kind: 'ordnance', tier: 1, max: 3, text: 'Secondaries rearm a quarter faster.', apply: (p, n) => { p.mods.rearm = 0.75 ** n; } },
  warheads: { name: 'Shaped warheads', kind: 'ordnance', tier: 1, max: 3, text: 'Missiles do 25% more damage over a 20% wider blast.', apply: (p, n) => { p.mods.missileDamage = 1 + 0.25 * n; p.mods.blast = 1 + 0.2 * n; } },
  salvo: { name: 'Ripple launcher', kind: 'ordnance', tier: 2, max: 2, text: 'One more missile in every launch, at no cost.', apply: add('salvo', 1) },
  flares: { name: 'Flare rack', kind: 'ordnance', tier: 1, max: 2, text: 'Three more flares, and a full rack now.', apply: (p, n) => { p.mods.flares = 3 * n; p.flares.count = 6 + 3 * n; } },
  backdraft: { name: 'Backdraft', kind: 'ordnance', tier: 2, max: 3, text: 'Flares go off like a warhead and scorch every hostile close by.', apply: add('backdraft', 1) },

  wick: { name: 'Long wick', kind: 'lantern', tier: 1, max: 3, text: 'The Lantern burns 2 seconds longer.', apply: add('span', 2) },
  oil: { name: 'Lamp oil', kind: 'lantern', tier: 1, max: 3, text: 'The Lantern charges 30% faster.', apply: mul('charge', 0.3) },
  tender: { name: 'Spare Tender', kind: 'wing', tier: 1, max: 3, text: 'One more Tender on call.', apply: (p, n, world) => { world.repair.charges++; } },
  wing: {
    name: 'Call the wing', kind: 'wing', tier: 2, max: 2, text: 'Saint flies in to join you, then Wren.',
    apply: (p, n, world) => {
      const [e] = world.mission.m.wing('kestrel', 1, { names: [n === 1 ? 'Saint' : 'Wren'], fold: true });
      if (n === 2) e.slot = [-36, -4, 32];
    },
  },
};

const rank = (p, id) => p.upgrades?.[id] ?? 0;

/* Three to choose from, all different, none already at its limit. */
export function drawUpgrades(world, n = 3) {
  const p = world.player, wave = world.wave;
  const pool = Object.entries(UPGRADES).filter(([id, u]) => rank(p, id) < u.max && (u.tier < 3 || wave >= 4));
  const weight = ([, u]) => (u.tier === 1 ? 10 : u.tier === 2 ? 3 + Math.min(5, wave * 0.6) : 2.5);
  const out = [];
  while (out.length < n && pool.length) {
    let at = world.rng.next() * pool.reduce((s, x) => s + weight(x), 0), i = 0;
    while (i < pool.length - 1 && (at -= weight(pool[i])) > 0) i++;
    out.push(pool.splice(i, 1)[0][0]);
  }
  return out;
}

export function takeUpgrade(world, id) {
  const p = world.player, u = UPGRADES[id];
  if (!world.draft?.options.includes(id)) return false;
  world.draft = null;
  p.upgrades ??= {};
  const n = p.upgrades[id] = rank(p, id) + 1;
  u.apply(p, n, world);
  refit(world);
  world.events.push({ type: 'upgrade', id, name: u.name, n });
  return true;
}
