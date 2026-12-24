/* Wild rivers: free rivers with any vehicle and any weather. A seed picks one
   of the proven layouts in wild-catalog.js; tools/bake-wild.mjs makes them. */
import { createRng, hashSeed } from '../../shared/rng.js';
import { bridgeCost } from './physics.js';
import { MARGINS } from './mission.js';
import { levelTerrain, unpackDesign } from './journey.js';
import rows from './wild-catalog.js';

const SPANS = { bike: [6, 9], car: [5, 9], bus: [4, 7], convoy: [6, 10], truck: [5, 8], train: [6, 8], rocket: [5, 6] };

/* Layouts from here on are drawbridges. */
export const DRAWBRIDGES = 160;
const LEAVES = { car: [6, 8], bus: [6, 7], convoy: [6, 8], truck: [6, 7], train: [6, 7] };

/* What a layout asks for, before anyone has shown that it can be built. */
export function wildLevel(slot) {
  const rng = createRng(`wild-${slot}`);
  if (slot >= DRAWBRIDGES) {
    const vehicle = rng.pick(Object.keys(LEAVES)), span = rng.range(...LEAVES[vehicle]), leaf = rng.pick(['left', 'both', 'right']);
    return {
      seed: `wild-${slot}`, vehicle, span, water: -rng.range(66, 74) / 10, bolts: 2, feature: 'none',
      hazard: rng.pick([null, null, { kind: 'snow', load: 40 }, { kind: 'wind', force: 400 }]),
      lift: { leaf, split: { left: Math.ceil(span / 2), both: Math.round(span / 2), right: Math.floor(span / 2) }[leaf] },
      materials: ['wood', 'steel', 'cable', 'piston'],
    };
  }
  const vehicle = rng.pick(Object.keys(SPANS)), heavy = vehicle === 'rocket' ? 0.5 : 1;
  const feature = rng.chance(0.35) ? rng.pick(['pier', 'island']) : 'none';
  const kind = rng.pick(['snow', 'wind', 'quake', null]), clearance = feature === 'none' && rng.chance(0.25) ? rng.pick(['channel', 'ceiling']) : undefined;
  const hazard = kind && {
    snow: { kind, load: Math.round(rng.range(6, 14) * heavy) * 10 },
    wind: { kind, force: Math.round(rng.range(3, 9) * heavy) * 100 },
    quake: { kind, force: Math.round(rng.range(3, 7) * heavy) },
  }[kind];
  return {
    seed: `wild-${slot}`, vehicle, span: rng.range(...SPANS[vehicle]) + (feature === 'none' ? 0 : 2),
    water: -rng.range(25, 75) / 10, feature, clearance, hazard, materials: ['wood', 'steel', 'cable', 'stone'],
  };
}

export const isWild = (seed) => seed.startsWith('v4-');
export function wildMission(difficulty, seed) {
  const [slot, attempt, designs] = rows[hashSeed(`${seed}:layout`) % rows.length];
  const { level, ...terrain } = levelTerrain(wildLevel(slot), attempt);
  const proofs = designs.map(([kind, packed]) => ({ kind, members: unpackDesign(terrain, packed) }));
  const budget = Math.ceil(bridgeCost(proofs[0].members) * (1 + MARGINS[difficulty]) / 10) * 10;
  return {
    ...terrain, seed, difficulty, budget, reference: proofs[0].members, referenceKind: proofs[0].kind,
    pool: proofs.filter((d) => bridgeCost(d.members) <= budget),
  };
}
