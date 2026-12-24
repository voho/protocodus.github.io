// Plays every campaign siege many times with a simple aiming crew and prints
// the gold it took. Run by hand after changing the physics, the garrison or
// the roster: node tests/campaign-balance.mjs [first] [last] [games] [seeds]
// or, for how often a crew bound by a siege's oath keeps it: ... oaths [first] [last] [games]
// or, for how far the same crew gets in the Long Raid: ... raid [first seed] [raids]
import { FortressSimulation, AMMO, LAYOUT_VERSION } from '../simulation.js';
import { SIEGES, oathKept, oathText, siegeRules } from '../campaign.js';
import { advance, offer, raidOrders, spoilsOf, startRaid, take } from '../raid.js';

const [first = 1, last = SIEGES.length, games = 12, tries = 1] = (['raid', 'oaths'].includes(process.argv[2]) ? [1, 0] : process.argv.slice(2)).map(Number);
const cost = new Map(AMMO.map((a) => [a.id, a.cost]));

function play({ size, seed, style, ammo, siege }, luck, crew) {
  let state = luck * 2654435761 >>> 0;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  const pick = (list) => list[Math.floor(random() * list.length)];
  const sim = new FortressSimulation(size, seed, LAYOUT_VERSION, style, siege);
  const run = (seconds) => { for (let i = 0; i < seconds * 30 && sim.orcsRemaining; i++) sim.update(1 / 30); };
  let stale = 0;
  // Every other game undermines the keep first and hunts the survivors after.
  const [keep] = sim.level.sections, sapping = luck % 2 === 0;
  while (sim.orcsRemaining && !sim.lost && sim.spent < 1500 && sim.time < 400) {
    const guards = [...[...sim.guards].filter((g) => g.yieldedAt === undefined), ...(sim.ogre?.health > 0 ? [{ x: sim.ogre.x, y: sim.ogre.y - 30 }] : [])];
    const bombers = guards.filter((g) => g.role === 'bomber');
    const target = bombers.length && random() < 0.5 ? pick(bombers) : pick(guards);
    const barrels = sim.bodies.filter((e) => e.kind === 'barrel');
    const [sapper] = sim.sappers;
    // A runner has to be led by about the time a shot spends in the air.
    let aim = sapper && random() < 0.7 ? { x: sapper.x + sapper.dir * 75, y: sapper.y - 16 }
      : barrels.length && random() < 0.3 ? pick(barrels) : target;
    const digging = sapping && guards.length > 4 && !sapper;
    if (digging) Object.assign(aim = {}, { x: keep.left + (keep.right - keep.left) * (0.15 + random() * 0.7), y: keep.base - keep.storey * (0.5 + random() * 1.6) });
    // Cheap shots for lone or exposed orcs, heavier ones for a crowd.
    // A balloon over the roofs is worth a stone, led by the time it takes.
    const { balloon } = sim, over = balloon && balloon.poppedAt === undefined && balloon.x + balloon.vx * 1.8;
    const delivery = over > keep.left && over < keep.right && random() < 0.5;
    if (delivery) aim = { x: over, y: balloon.y - 62 };
    const crowd = guards.filter((g) => Math.hypot(g.x - aim.x, g.y - aim.y) < 130).length;
    const breakers = ammo.filter((id) => stale < 3 && sim.garrison.wardOver(aim, sim.release) && (id === 'scatter-shot' || id === 'frost-orb'));
    // Whatever is not working gets replaced by something heavier.
    const options = ammo.filter((id) => stale > 2 ? cost.get(id) >= 45 : crowd > 1 ? cost.get(id) >= 20 : cost.get(id) <= 45);
    const heavy = ['big-stone', 'big-bomb', 'small-bomb'].filter((id) => ammo.includes(id));
    const id = delivery ? 'small-stone' : digging ? pick(heavy) : pick(breakers.length ? breakers : options.length ? options : ammo);
    const nearer = aim.x < sim.level.sections[0].center ? 'left' : 'right';
    const side = crew ?? (sim.engines[nearer].hull > 0 && random() < 0.85 ? nearer : nearer === 'left' ? 'right' : 'left');
    sim.selectSide(side);
    if (!sim.stats.ready) { run(0.3); sim.selectSide(sim.engines.left.hull > 0 ? 'left' : 'right'); }
    const { angle, power } = sim.aimForPoint(id, aim.x + (random() - 0.5) * 24, aim.y + (random() - 0.5) * 20);
    if (!sim.fire(id, angle, power)) {
      // A thin purse leaves only the stones.
      if (sim.stats.ready && sim.fire('small-stone', angle, power)) run(2);
      run(0.5);
      continue;
    }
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
  return { sim, spent: sim.winningCost, end: sim.lost ?? (sim.orcsRemaining ? sim.spent < 1500 ? 'time' : 'gold' : 'won') };
}

for (const siege of SIEGES.slice(first - 1, last)) {
  for (let t = 0; t < tries; t++) {
    const seed = siege.seed + t * 104729;
    const costs = [];
    const losses = {};
    for (let i = 1; i <= games; i++) {
      const { spent, end } = play({ ...siege, seed, siege: { ...siegeRules(siege), chest: Infinity } }, i + t * 100);
      if (end === 'won') costs.push(spent); else losses[end] = (losses[end] ?? 0) + 1;
    }
    costs.sort((a, b) => a - b);
    const at = (q) => costs[Math.min(costs.length - 1, Math.floor(q * costs.length))];
    console.log(JSON.stringify({ siege: siege.number, seed, name: siege.name, losses, p10: at(0.1), p25: at(0.25), p50: at(0.5), p80: at(0.8) }));
  }
}

if (process.argv[2] === 'raid') {
  const start = Number(process.argv[3] ?? 1);
  for (let seed = start; seed < start + Number(process.argv[4] ?? 3); seed++) {
    let run = startRaid(seed * 7919);
    const purse = [];
    for (;;) {
      const { sim, end } = play({ ...raidOrders(run), ammo: AMMO.map(({ id }) => id) }, seed + run.fort);
      if (end !== 'won' || run.fort === 25) { console.log(JSON.stringify({ seed, fort: run.fort, end, purse })); break; }
      run = advance(run, { chest: sim.stats.chest, spoils: spoilsOf(run, sim.level.par), engines: sim.engines });
      run = take(run, offer(run)[0].id);
      purse.push(run.gold);
    }
  }
}

if (process.argv[2] === 'oaths') {
  const [from = 1, to = SIEGES.length, tries = 10] = process.argv.slice(3).map(Number);
  for (const siege of SIEGES.slice(from - 1, to)) {
    const [kind, limit] = siege.oath, shots = [], seconds = [];
    const ammo = siege.ammo.filter((id) => kind === 'stones' ? id.endsWith('stone') : kind !== 'bombless' || !id.endsWith('bomb'));
    let kept = 0;
    for (let i = 1; i <= tries; i++) {
      const { sim, end } = play({ ...siege, ammo, siege: siegeRules(siege) }, i, kind === 'crew' ? limit : undefined);
      if (end !== 'won') continue;
      if (oathKept(siege, sim)) kept++;
      shots.push(sim.shots);
      seconds.push(Math.round(sim.wonAt));
    }
    for (const list of [shots, seconds]) list.sort((a, b) => a - b);
    console.log(JSON.stringify({ siege: siege.number, oath: oathText(siege), kept: kept + '/' + tries, shots, seconds }));
  }
}
