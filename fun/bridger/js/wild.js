/* Wild rivers: free rivers with any vehicle and any weather. A seed picks one
   of the proven layouts in wild-catalog.js; tools/bake-wild.mjs makes them. */
import { createRng, hashSeed } from '../../shared/rng.js';
import { bridgeCost } from './physics.js';
import { MARGINS } from './mission.js';
import { levelTerrain, unpackDesign } from './journey.js';
import rows from './wild-catalog.js';

const SPANS = { bike: [6, 9], car: [5, 9], bus: [4, 7], convoy: [6, 10], truck: [5, 8], train: [6, 8], rocket: [5, 6] };

/* What a layout asks for, before anyone has shown that it can be built. */
export function wildLevel(slot) {
  const rng = createRng(`wild-${slot}`);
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
