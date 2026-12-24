// Feats: one-off challenges that any kind of siege can meet. A tally follows
// one siege through its events, and each feat reads what it needs from it.
import { SIEGES } from './campaign.js';

const stonesOnly = (shots) => [...shots].every((id) => id.endsWith('stone'));
const big = ({ sim }) => sim.difficulty !== 'small';

// `won` feats are judged when the last orc falls, the others as they happen.
export const FEATS = [
  { id: 'one-shot', name: 'One and done', text: 'Win a siege with a single shot', won: true, met: ({ fired }) => fired === 1 },
  { id: 'mason', name: 'Stonemason', text: 'Take a medium or large fort with stones alone', won: true, met: (t) => big(t) && stonesOnly(t.shots) },
  { id: 'surgeon', name: 'Clean hands', text: 'Take a medium or large fort with a tenth of it broken or less', won: true, met: (t) => big(t) && t.sim.stats.destruction <= 10 },
  { id: 'rubble', name: 'No stone standing', text: 'Win with 80% of the fort destroyed', won: true, met: ({ sim }) => sim.stats.destruction >= 80 },
  { id: 'streak', name: 'Massacre', text: 'Fell five orcs in one streak', met: ({ streak }) => streak >= 5 },
  { id: 'intercept', name: 'Clay pigeon', text: 'Shoot a fire pot out of the air', met: ({ intercepts }) => intercepts > 0 },
  { id: 'sappers', name: 'Not one step', text: 'Stop two sappers in one siege', met: ({ sappers }) => sappers > 1 },
  { id: 'frozen', name: 'Cold snap', text: 'Fell three frozen orcs in one siege', met: ({ frozen }) => frozen > 2 },
  { id: 'balloon', name: 'Air mail', text: 'Bring down a powder balloon', met: ({ balloons }) => balloons > 0 },
  { id: 'ogre', name: 'Giant slayer', text: 'Bring down an ogre', met: ({ ogres }) => ogres > 0 },
  { id: 'yield', name: 'White flag', text: 'Leave the last orcs so little fort that one gives up', met: ({ yields }) => yields > 0 },
  { id: 'loot', name: 'Tomb raider', text: 'Break both strongboxes of a large fort', met: ({ loot }) => loot > 1 },
  { id: 'untouched', name: 'Fresh paint', text: 'Beat a bombardier without a scratch on either catapult', won: true,
    met: ({ sim }) => sim.level.garrison?.bomber > 0 && Object.values(sim.engines).every(({ hull, full }) => hull === full) },
  { id: 'last-legs', name: 'Held by a nail', text: 'Win with one point of hull left between both catapults', won: true,
    met: ({ sim }) => sim.engines.left.hull + sim.engines.right.hull === 1 },
  { id: 'storm', name: 'Weatherproof', text: 'Win a siege in a storm', won: true, met: ({ sim }) => sim.level.weather === 'storm' },
  { id: 'raid', name: 'Long way home', text: 'Take five forts in one Long Raid', won: true, met: ({ sim }) => sim.siege.raid >= 5 },
  { id: 'oaths', name: 'Oathkeeper', text: 'Keep ten oaths of the Iron March', won: true, met: ({ oaths }) => Object.keys(oaths).length >= 10 },
  { id: 'march', name: 'Kingmaker', text: 'Win the last siege of the Iron March', won: true, met: ({ sim }) => sim.siege.march === SIEGES.length },
  { id: 'realm', name: 'Spotless', text: 'Earn all fifteen stars of one realm', won: true,
    met: ({ stars }) => [0, 1, 2, 3, 4].some((realm) => SIEGES.every((s) => s.realm !== realm || stars[s.number] === 3)) },
];

export const cleanFeats = (saved) => (Array.isArray(saved) ? FEATS.filter(({ id }) => saved.includes(id)).map(({ id }) => id) : []);

export function createTally(sim, { stars, oaths }) {
  const tally = { sim, stars, oaths, shots: new Set(), fired: 0, over: false, streak: 0, intercepts: 0, sappers: 0, frozen: 0, ogres: 0, balloons: 0, yields: 0, loot: 0 };
  return {
    // The feats newly met by these events, or by winning.
    update(events, earned, won = false) {
      if (!events.length && !won) return [];
      for (const e of events) {
        if (e.type === 'launch') {
          // The crews may go on firing at the ruins once the siege is won.
          if (tally.over) continue;
          tally.shots.add(e.material);
          tally.fired++;
        } else if (e.type === 'loot') tally.loot++;
        else if (e.type === 'yield') tally.yields++;
        else if (e.type === 'faint') {
          if (e.frozen) tally.frozen++;
          if (e.role === 'ogre') tally.ogres++;
        } else if (e.type === 'feat' && e.feat === 'intercept') tally.intercepts++;
        else if (e.type === 'feat' && e.feat === 'sapper') tally.sappers++;
        else if (e.type === 'feat' && e.feat === 'balloon') tally.balloons++;
        else if (e.type === 'feat') tally.streak = Math.max(tally.streak, e.count);
      }
      tally.over = !sim.orcsRemaining;
      return FEATS.filter((feat) => !earned.includes(feat.id) && (won || !feat.won) && feat.met(tally));
    },
  };
}
