/* Meteora — the daily run: Survival with the same dice for everyone.

   The date (UTC) seeds the waves and the upgrades on offer, and picks the
   sector and the day's condition, which bends the run one way. The best score of the day
   is kept; tomorrow is another run. */

import { SURVIVAL } from './missions/survival.js';
import { SECTORS, inSector } from './sectors.js';

/* `fit` changes what the fighter starts from (`p.base`); the rest is read
   by Survival's script. */
export const CONDITIONS = [
  { id: 'gilded', name: 'Gilded day', text: 'Elites from the first wave. Kills are worth a quarter more.', elitesFrom: 1, score: 1.25 },
  { id: 'glass', name: 'Glass and thunder', text: 'Your guns hit 70% harder. Your shields are half what they were.', fit: B => ({ ...B, gun: { ...B.gun, damage: B.gun.damage * 1.7 }, shield: B.shield * 0.5 }) },
  { id: 'swarm', name: 'Mite season', text: 'A swarm of Mites with every wave. Kills are worth a quarter more.', swarmEvery: 1, score: 1.25 },
  { id: 'lamplight', name: 'By lamplight', text: 'Every kill feeds the Lantern three times over.', oil: 2 },
  { id: 'wreckers', name: 'Wreckers\' moon', text: 'Every kill leaves salvage. Shields recharge at a third of the speed.', salvage: 1, fit: B => ({ ...B, regen: B.regen / 3 }) },
  { id: 'duel', name: 'Duelling weather', text: 'An ace leads every second wave. Kills are worth a quarter more.', aceEvery: 2, score: 1.25 },
  { id: 'knives', name: 'Long knives', text: 'Every elite is a Lancer, from the second wave. Watch for the line of light.', elitesFrom: 2, elite: 'lancer', score: 1.1 },
  { id: 'thunder', name: 'Thunderhead', text: 'The storm has spread: lightning in every sector. It does not take sides. Kills are worth a tenth more.', storm: true, score: 1.1 },
  { id: 'hot', name: 'Hot reactors', text: 'Your ship and its guns are a fifth faster. Your hull is a third thinner.', fit: B => ({ ...B, gun: { ...B.gun, rate: B.gun.rate * 1.2 }, hull: B.hull * 0.67, flight: { ...B.flight, fa: { ...B.flight.fa, forwardSpeed: B.flight.fa.forwardSpeed * 1.2, boostSpeed: B.flight.fa.boostSpeed * 1.2 } } }) },
];

export function dailyRun(date = new Date()) {
  const day = date.toISOString().slice(0, 10), n = Math.floor(date.getTime() / 864e5);
  const condition = CONDITIONS[n % CONDITIONS.length];
  // Nine conditions and four sectors share no factor, so every pair comes round.
  const places = Object.keys(SECTORS), sector = places[n % places.length];
  return { ...inSector({ ...SURVIVAL, seed: (n * 2654435761) >>> 0, title: 'Daily run', condition, bestKey: 'meteora.daily' }, sector), ...(condition.storm && { storm: true }), day, sector };
}
