/* The Journey: forty-eight rivers in eight regions, each adding something new.
   Terrain comes from the level's seed; tools/bake-journey.mjs picks the seed
   and proves a cheap and a sturdy bridge for every level. */
import { createRng } from '../../shared/rng.js';
import { CELL } from './physics.js';
import { createTerrain, buildCost, chooseClearance, roadDeck } from './mission.js';
import proofs from './journey-catalog.js';

const W = ['wood'], WS = ['wood', 'steel'], WSC = ['wood', 'steel', 'cable'], ALL = ['wood', 'steel', 'cable', 'stone'];
const WP = ['wood', 'piston'], WSP = ['wood', 'steel', 'piston'], WSCP = ['wood', 'steel', 'cable', 'piston'];

export const REGIONS = [
  { name: 'Green Hills', note: 'Wood and triangles', levels: [
    { name: 'First Planks', theme: 'meadow', vehicle: 'bike', span: 4, water: -5.4, bolts: 1, feature: 'none', materials: W, tip: 'The road needs help from below. Draw beams from the lower red bolts up to the road.',
      guide: [{ a: [0, -1], b: [1, 0] }, { a: [4, -1], b: [3, 0] }] },
    { name: 'Sunday Drive', theme: 'meadow', vehicle: 'car', span: 5, water: -5.6, bolts: 1, feature: 'none', materials: W, tip: 'Triangles hold their shape. Squares fold flat.' },
    { name: 'Stepping Stone', theme: 'valley', vehicle: 'car', span: 8, water: -5.2, feature: 'pier', materials: W, tip: 'Rest the road on the rock, then brace each half.' },
    { name: 'High Meadow', theme: 'valley', vehicle: 'car', span: 7, water: -2.6, bolts: 3, feature: 'none', materials: W, tip: 'No room below? Build your triangles above the road.' },
    { name: 'Island Hop', theme: 'forest', vehicle: 'convoy', span: 10, water: -5.6, feature: 'island', materials: W, tip: 'Three cars press on the bridge together.' },
    { name: 'School Run', theme: 'forest', vehicle: 'bus', span: 4, water: -5.6, bolts: 2, feature: 'none', materials: W, tip: 'A bus weighs as much as five cars. Watch for red beams, then share their load.' },
  ] },
  { name: 'Red Canyon', note: 'Steel and cable arrive', levels: [
    { name: 'Steel Country', theme: 'sandstone', vehicle: 'truck', span: 8, water: -6.2, feature: 'none', materials: WS, tip: 'Steel is nearly three times as strong as wood. Use it only where beams turn red.' },
    { name: 'Low Clouds', theme: 'sandstone', vehicle: 'truck', span: 7, water: -2.4, bolts: 3, feature: 'none', clearance: 'ceiling', materials: WS, tip: 'Stay under the dashed line and leave room for the truck.' },
    { name: 'Cable Gulch', theme: 'desert', vehicle: 'car', span: 10, water: -2.6, bolts: 3, feature: 'none', materials: WSC, tip: 'Cables only pull. Hang the road from a tall mast, and tie the mast back to the land.' },
    { name: 'River Trade', theme: 'desert', vehicle: 'truck', span: 9, water: -5.8, feature: 'none', clearance: 'channel', materials: WSC, tip: 'Boats need the marked channel. Hold the road from above.' },
    { name: 'Tour Bus', theme: 'mesa', vehicle: 'bus', span: 11, water: -5.4, feature: 'pier', materials: WSC, tip: 'One pier, two spans. The longer one needs the deeper truss.' },
    { name: 'Canyon Express', theme: 'mesa', vehicle: 'train', span: 8, water: -6.4, feature: 'none', materials: WSC, tip: 'A train loads the whole bridge at once.' },
  ] },
  { name: 'Frozen North', note: 'Stone arches and snow', levels: [
    { name: 'First Snow', theme: 'snow', vehicle: 'car', span: 8, water: -5.8, feature: 'none', hazard: { kind: 'snow', load: 90 }, materials: WSC, tip: 'Snow lies on every level beam. The bridge carries it before the car arrives.' },
    { name: 'Keystone', theme: 'canadian-forest', vehicle: 'truck', span: 6, water: -7.6, bolts: 3, feature: 'none', materials: ['wood', 'stone'], tip: 'Stone is strong when squeezed and weak when pulled. Curve it up from the cliff bolts as an arch.' },
    { name: 'Lake Line', theme: 'canadian-forest', vehicle: 'train', span: 11, water: -5.6, feature: 'island', materials: ALL, tip: 'Use the island. Short spans are cheap spans.' },
    { name: 'Heavy Winter', theme: 'snow', vehicle: 'truck', span: 8, water: -6.4, feature: 'none', hazard: { kind: 'snow', load: 120}, materials: ALL, tip: 'Snow falls straight past cables and steep beams.' },
    { name: 'Night Freight', theme: 'night', vehicle: 'train', span: 8, water: -7.6, bolts: 3, feature: 'none', materials: ALL, tip: 'Deep cliff bolts, heavy freight: a good night for an arch.' },
    { name: 'Avalanche Pass', theme: 'night', vehicle: 'convoy', span: 12, water: -6.2, feature: 'pier', hazard: { kind: 'snow', load: 110 }, materials: ALL, tip: 'Snow, a long gap and three cars. The rock in the middle is your friend.' },
  ] },
  { name: 'Storm Coast', note: 'Wind that pushes and lifts', levels: [
    { name: 'Sea Breeze', theme: 'tropical-island', vehicle: 'car', span: 9, water: -5.4, feature: 'none', hazard: { kind: 'wind', force: 700 }, materials: WSC, tip: 'Gusts push along the bridge and lift it. Tie the ends down.' },
    { name: 'Palm Causeway', theme: 'tropical-island', vehicle: 'bus', span: 11, water: -5.2, feature: 'island', hazard: { kind: 'wind', force: 900 }, materials: ALL, tip: 'Every beam catches wind. Fewer, shorter beams catch less.' },
    { name: 'Canopy Trail', theme: 'jungle', vehicle: 'bike', span: 8, water: -3.4, bolts: 3, feature: 'none', hazard: { kind: 'wind', force: 300}, materials: ['wood', 'cable'], tip: 'A light rider, a long gap and no steel. A tall truss or a wooden mast can both do it.' },
    { name: 'Monsoon Mail', theme: 'jungle', vehicle: 'truck', span: 8, water: -5.8, feature: 'none', hazard: { kind: 'wind', force: 900}, materials: ALL, tip: 'Wind can make a cable go slack. Stiff triangles do not mind.' },
    { name: 'Harbour Gate', theme: 'tropical-island', vehicle: 'convoy', span: 9, water: -5.4, feature: 'none', clearance: 'channel', hazard: { kind: 'wind', force: 600}, materials: ALL, tip: 'Ships below, storm above, three cars in between.' },
    { name: 'Storm Train', theme: 'jungle', vehicle: 'train', span: 8, water: -6.2, feature: 'none', hazard: { kind: 'wind', force: 700}, materials: ALL, tip: 'Leave some strength to spare for the gusts.' },
  ] },
  { name: 'Restless City', note: 'Earthquakes and a rocket', levels: [
    { name: 'Tremor', theme: 'dunes', vehicle: 'car', span: 9, water: -5.6, feature: 'none', hazard: { kind: 'quake', force: 7 }, materials: ALL, tip: 'The ground shakes in bursts. Heavy bridges shake hardest, so build light.' },
    { name: 'Evening Rush', theme: 'city', vehicle: 'convoy', span: 12, water: -5.6, feature: 'pier', hazard: { kind: 'quake', force: 7 }, materials: ALL, tip: 'Brace every square: a loose one will swing.' },
    { name: 'Aftershock', theme: 'dunes', vehicle: 'truck', span: 8, water: -6, feature: 'none', hazard: { kind: 'quake', force: 8}, materials: ALL, tip: 'Stone is heavy, and shaking pulls it apart.' },
    { name: 'Rocket Road', theme: 'city', vehicle: 'rocket', span: 6, water: -7.4, bolts: 3, feature: 'none', materials: ALL, tip: 'Nineteen tonnes on five axles. Put steel under every wheel.' },
    { name: 'City Line', theme: 'city', vehicle: 'train', span: 11, water: -6, feature: 'island', hazard: { kind: 'quake', force: 8 }, materials: ALL, tip: 'Let the island take the weight and the triangles take the shaking.' },
    { name: 'Launch Day', theme: 'dunes', vehicle: 'rocket', span: 8, water: -7.2, bolts: 3, feature: 'island', hazard: { kind: 'quake', force: 3 }, materials: ALL, tip: 'Everything you have learned, under one rocket.' },
  ] },
  { name: 'Old Bridges', note: 'Repair what is left', levels: [
    { name: 'Half a Bridge', theme: 'forest', vehicle: 'car', span: 7, water: -5.4, bolts: 1, feature: 'none', ruin: 'left', materials: W, tip: 'Somebody stopped halfway. The old beams are free: finish the job.' },
    { name: 'Loose Squares', theme: 'valley', vehicle: 'bus', span: 7, water: -6, feature: 'none', ruin: 'frame', materials: WS, tip: 'The frame still stands, but its diagonals are gone.' },
    { name: 'Rusty Rails', theme: 'canadian-forest', vehicle: 'train', span: 8, water: -6.2, feature: 'none', ruin: 'ends', materials: WSC, tip: 'Both ends held. Close the gap in the middle.' },
    { name: 'Dry Pier', theme: 'desert', vehicle: 'convoy', span: 11, water: -5.6, feature: 'pier', ruin: 'left', materials: ALL, tip: 'One span is ready. Build the other to match.' },
    { name: 'Frozen Works', theme: 'snow', vehicle: 'truck', span: 8, water: -6, feature: 'none', hazard: { kind: 'snow', load: 90 }, ruin: 'frame', materials: ALL, tip: 'Snow lies on the old frame too. Brace it before it folds.' },
    { name: 'Last Train Home', theme: 'city', vehicle: 'train', span: 10, water: -5.8, feature: 'island', hazard: { kind: 'quake', force: 5 }, ruin: 'ends', materials: ALL, tip: 'Old ends, a shaking middle and a full train. Tie them together.' },
  ] },
  { name: 'Tall Ships', note: 'Bridges that open', levels: [
    { name: 'Raise the Road', theme: 'canadian-forest', vehicle: 'car', span: 6, water: -6.6, bolts: 2, feature: 'none', lift: { split: 4, leaf: 'left' }, materials: WP, tip: 'The ship is taller than the road. Pistons grow while the bridge opens, so push the long half up from the lower bolt.',
      guide: [{ a: [0, -2], b: [2, 0], mat: 'piston' }] },
    { name: 'Two Leaves', theme: 'valley', vehicle: 'car', span: 8, water: -6.6, bolts: 2, feature: 'none', lift: { split: 4, leaf: 'both' }, materials: WP, tip: 'The road parts in the middle. Each half needs a piston and stiff triangles.' },
    { name: 'Customs House', theme: 'city', vehicle: 'truck', span: 7, water: -6.8, bolts: 2, feature: 'none', lift: { split: 3, leaf: 'right' }, materials: WSP, tip: 'Once closed, a piston is also a strong post. Let it carry the truck.' },
    { name: 'Trade Winds', theme: 'tropical-island', vehicle: 'bus', span: 6, water: -6.8, bolts: 2, feature: 'none', hazard: { kind: 'wind', force: 500 }, lift: { split: 3, leaf: 'both' }, materials: WSCP, tip: 'An open leaf catches the wind like a sail. Keep it small and stiff.' },
    { name: 'Ice Harbour', theme: 'snow', vehicle: 'convoy', span: 7, water: -7, bolts: 2, feature: 'none', hazard: { kind: 'snow', load: 40 }, lift: { split: 4, leaf: 'right' }, materials: WSCP, tip: 'The pistons lift the snow as well. Leave out every beam that only rests.' },
    { name: 'Grand Opening', theme: 'city', vehicle: 'train', span: 6, water: -7.2, bolts: 2, feature: 'none', lift: { split: 3, leaf: 'both' }, materials: WSCP, tip: 'One ship, one train, one bridge that serves them both.' },
  ] },
  { name: 'Thunder Pass', note: 'Rocks from above', levels: [
    { name: 'Loose Stones', theme: 'mesa', vehicle: 'car', span: 6, water: -5.6, bolts: 2, feature: 'none', hazard: { kind: 'rocks', mass: 150, at: [3] }, materials: W, tip: 'A rock falls where the dashed line points, then the car comes. Join several beams at that spot.' },
    { name: 'Rockfall Road', theme: 'valley', vehicle: 'truck', span: 7, water: -5.8, feature: 'none', hazard: { kind: 'rocks', mass: 250, at: [2, 5] }, materials: WS, tip: 'Steel takes a blow better than wood. Spend it under the marks.' },
    { name: 'Goat Track', theme: 'snow', vehicle: 'bike', span: 8, water: -3.4, bolts: 3, feature: 'none', hazard: { kind: 'rocks', mass: 220, at: [2, 4, 6] }, materials: WSC, tip: 'The rider weighs nothing. The rocks weigh more than enough.' },
    { name: 'Quarry Line', theme: 'sandstone', vehicle: 'train', span: 8, water: -6.2, feature: 'none', hazard: { kind: 'rocks', mass: 350, at: [3, 5] }, materials: ALL, tip: 'Rocks first, then a train over the same beams.' },
    { name: 'Boulder Island', theme: 'jungle', vehicle: 'bus', span: 11, water: -5.6, feature: 'island', hazard: { kind: 'rocks', mass: 300, at: [2, 5, 9] }, materials: ALL, tip: 'A beam from the island straight up to a mark sends the blow into the ground.' },
    { name: 'The Last Pass', theme: 'dunes', vehicle: 'convoy', span: 11, water: -6, feature: 'pier', hazard: { kind: 'rocks', mass: 400, at: [2, 4, 7, 9] }, materials: ALL, tip: 'Four rocks, three cars and one bridge to bring them home.' },
  ] },
];
export const LEVELS = REGIONS.flatMap((region, r) => region.levels.map((level) => ({ ...level, region: r })))
  .map((level, i) => ({ ...level, index: i, seed: `journey-${i + 1}` }));

/* The river of a level, without a budget. Null when this attempt has no room
   for what the level asks for. */
export function levelTerrain(level, attempt) {
  const rng = createRng(`${level.seed}:${attempt}`);
  const terrain = createTerrain(rng, level);
  if ((level.feature !== 'none') !== !!terrain.feature) return null;
  // A short river needs less room around it, so it can fill more of the window.
  terrain.bounds = { ...terrain.bounds, minX: terrain.bounds.minX + 1, maxX: terrain.bounds.maxX - 1, maxY: Math.min(5, Math.max(3, Math.ceil(level.span / 2))) };
  if (level.clearance) {
    terrain.clearance = chooseClearance(terrain, level.clearance, rng);
    if (!terrain.clearance) return null;
  }
  if (level.lift) {
    // The ship passes over the opened half, or down the middle of two.
    const { split, leaf } = level.lift, middle = split * CELL + { left: -1.8, both: 0, right: 1.8 }[leaf];
    for (let x = middle - 1.6; x <= middle + 1.6; x += 0.2) if (terrain.ground(x) > terrain.water - 0.3) return null;
    terrain.lift = { split, leaf, ship: { x0: middle - 1.7, x1: middle + 1.7, top: terrain.deck + 5 } };
  }
  return { ...terrain, seed: level.seed, materials: level.materials, hazard: level.hazard ?? null, level };
}

const MATS = ['wood', 'steel', 'cable', 'stone', 'piston'];
export const packDesign = (members) => members.filter((m) => m.mat !== 'road').flatMap((m) => [...m.a, ...m.b, MATS.indexOf(m.mat)]);
export function unpackDesign(mission, packed) {
  const members = [...roadDeck(mission)];
  for (let i = 0; i < packed.length; i += 5) {
    members.push({ a: [packed[i], packed[i + 1]], b: [packed[i + 2], packed[i + 3]], mat: MATS[packed[i + 4]] });
  }
  return members;
}

export const SOLID = 0.7;
export function levelMission(index) {
  const level = LEVELS[index], [attempt, budget, thrift, designs, ruin] = proofs[index];
  const terrain = levelTerrain(level, attempt);
  if (ruin) terrain.old = unpackDesign(terrain, ruin).filter((m) => m.mat !== 'road');
  const pool = designs.map(([kind, packed]) => ({ kind, members: unpackDesign(terrain, packed) }));
  return { ...terrain, difficulty: 'medium', budget, thrift, pool, reference: pool[0].members, referenceKind: pool[0].kind };
}

/* Three stars, each earned on its own and kept for good. */
export function starsFor(mission, members, sim) {
  if (sim.result !== 'win') return [false, false, false];
  const cost = buildCost(mission, members);
  return [cost <= mission.budget, cost <= mission.thrift, cost <= mission.budget && sim.peakUsage() <= SOLID];
}
export const spanMetres = (level) => level.span * CELL;
