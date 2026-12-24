/* The workshop: rivers that a player puts together. The seed spells out the
   choices, and the first bridges that carry the vehicle across set the budget. */
import { createRng } from '../../shared/rng.js';
import { bridgeCost, createSim } from './physics.js';
import { MARGINS, bascule, design, strengthen } from './mission.js';
import { levelTerrain, packDesign, unpackDesign } from './journey.js';

/* Their order is part of the link. Add new ones at the end. */
export const CHOICES = {
  vehicle: ['bike', 'car', 'bus', 'convoy', 'truck', 'train', 'rocket'],
  middle: ['none', 'pier', 'island', 'ship'],
  weather: ['calm', 'snow', 'wind', 'quake', 'rocks'],
};
const WIDEST = { bike: 11, car: 11, bus: 9, convoy: 11, truck: 9, train: 9, rocket: 5 };
const FULL = { snow: { kind: 'snow', load: 90 }, wind: { kind: 'wind', force: 600 }, quake: { kind: 'quake', force: 5 }, rocks: { kind: 'rocks', mass: 300 } };
const LIGHT = { snow: { kind: 'snow', load: 40 }, wind: { kind: 'wind', force: 300 }, quake: { kind: 'quake', force: 2 }, rocks: { kind: 'rocks', mass: 150 } };

/* The narrowest and widest span, in cells of two metres. */
export const spanLimits = ({ vehicle, middle }) => (middle === 'ship' ? [6, 7] : [middle === 'none' ? 4 : 7, WIDEST[vehicle] + (middle === 'none' ? 0 : 2)]);
/* Snow or shaking is too much for an open bridge, and no piston lifts a road
   for a rocket. */
export const fits = ({ vehicle, middle, weather }) => middle !== 'ship' || (vehicle !== 'rocket' && (weather === 'calm' || weather === 'wind'));

export const isWorkshop = (seed) => seed.startsWith('v5-');
export const workshopSeed = (river, shape) => `v5-${[
  CHOICES.vehicle.indexOf(river.vehicle), river.span, CHOICES.middle.indexOf(river.middle), CHOICES.weather.indexOf(river.weather), river.theme,
].map((n) => n.toString(36)).join('')}${shape}`;
export function parseWorkshop(seed) {
  const [vehicle, span, middle, weather, theme] = [...seed.slice(3, 8)].map((c) => parseInt(c, 36));
  const river = { span, vehicle: CHOICES.vehicle[vehicle], middle: CHOICES.middle[middle], weather: CHOICES.weather[weather], theme };
  if (!river.vehicle || !river.middle || !river.weather || Number.isNaN(theme) || !fits(river)) return null;
  const [low, high] = spanLimits(river);
  return span >= low && span <= high ? river : null;
}

function terrainFor(seed, attempt) {
  const { vehicle, span, middle, weather } = parseWorkshop(seed), rng = createRng(`${seed}:river:${attempt}`), ship = middle === 'ship';
  const leaf = rng.pick(['left', 'both', 'right']);
  const hazard = (ship || vehicle === 'rocket' || attempt >= 3 ? LIGHT : FULL)[weather];
  const { level, ...terrain } = levelTerrain({
    seed, vehicle, span, water: -(ship ? 7 : rng.range(40, 66) / 10), bolts: ship ? 2 : undefined, feature: ship ? 'none' : middle,
    // Weather that no bridge survives gets milder.
    hazard: weather === 'rocks' ? { ...hazard, at: [Math.round(span * 0.3), Math.round(span * 0.7)] } : hazard,
    lift: ship ? { leaf, split: { left: Math.ceil(span / 2), both: Math.round(span / 2), right: Math.floor(span / 2) }[leaf] } : undefined,
    materials: ['wood', 'steel', 'cable', ship ? 'piston' : 'stone'],
  }, attempt) ?? {};
  return level ? terrain : null;
}

/* The same seed has to give the same budget everywhere, so the search stops
   after a number of designs, never after a time. */
export function prepareWorkshop(seed) {
  if (!parseWorkshop(seed)) throw new Error('No such river');
  let best = null;
  for (let attempt = 0; attempt < 10; attempt++) {
    const mission = terrainFor(seed, attempt);
    if (!mission) continue;
    const rng = createRng(`${seed}:build:${attempt}`), designs = [];
    for (let i = 0; i < (mission.lift ? 45 : 14) && designs.length < (mission.lift ? 2 : 4); i++) {
      const draft = mission.lift ? bascule(mission, rng) : design(mission, rng, i < 9 ? ['warren', 'bowstring', 'fan'][i % 3] : undefined);
      const strong = draft && strengthen(mission, draft.members);
      if (!strong) continue;
      const packed = packDesign(strong), sim = createSim(mission, unpackDesign(mission, packed), mission.vehicle, { abortOnBreak: true });
      if (sim.run() && sim.peakUsage() < 0.95) designs.push([draft.kind, packed]);
    }
    if (designs.length > (best?.designs.length ?? 0)) best = { seed, attempt, designs };
    if (designs.length > 1) break;
  }
  if (!best) throw new Error('No bridge found');
  return best;
}

export function workshopMission({ seed, attempt, designs }, difficulty) {
  const terrain = terrainFor(seed, attempt);
  const proofs = designs.map(([kind, packed]) => ({ kind, members: unpackDesign(terrain, packed) }))
    .sort((a, b) => bridgeCost(a.members) - bridgeCost(b.members));
  const budget = Math.ceil(bridgeCost(proofs[0].members) * (1 + MARGINS[difficulty]) / 10) * 10;
  return {
    ...terrain, seed, difficulty, budget, theme: parseWorkshop(seed).theme, reference: proofs[0].members, referenceKind: proofs[0].kind,
    pool: proofs.filter((d) => bridgeCost(d.members) <= budget),
  };
}
