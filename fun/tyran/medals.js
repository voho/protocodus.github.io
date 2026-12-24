/* The pilot's lifetime record and the medals read from it. The record only
 * counts; a medal is earned the moment its count reaches the goal. */
export const MEDALS = Object.freeze([
  { id: 'wings', icon: '⋁', name: 'Wings', text: 'Clear a sector', count: 'sectors', goal: 1 },
  { id: 'hunter', icon: '✦', name: 'Thousand down', text: 'Destroy 1,000 enemies', count: 'kills', goal: 1000 },
  { id: 'legend', icon: '✹', name: 'One-ship war', text: 'Destroy 10,000 enemies', count: 'kills', goal: 10000 },
  { id: 'slayer', icon: '◆', name: 'Giant slayer', text: 'Defeat 10 guardians', count: 'guardians', goal: 10 },
  { id: 'horizon', icon: '◎', name: 'Last horizon', text: 'Clear sector 10', count: 'farthest', goal: 10 },
  { id: 'elite', icon: 'S', name: 'Distinguished', text: 'Earn 5 S ranks', count: 'sRanks', goal: 5 },
  { id: 'marksman', icon: '⌖', name: 'Forty of forty', text: 'Fly a perfect challenge stage', count: 'perfects', goal: 1 },
  { id: 'aces', icon: '★', name: 'Ace of aces', text: 'Shoot down 10 aces', count: 'aces', goal: 10 },
  { id: 'armor', icon: '▣', name: 'Armor breaker', text: 'Destroy 25 tanks', count: 'tanks', goal: 25 },
  { id: 'shipbreaker', icon: '⬢', name: 'Shipbreaker', text: 'Destroy 3 dreadnoughts', count: 'dreadnoughts', goal: 3 },
  { id: 'rival', icon: '⚔', name: 'Settled', text: 'Shoot down a rival at the third meeting', count: 'rivals', goal: 1 },
  { id: 'escort', icon: '⛨', name: 'Safe passage', text: 'Bring 5 transports through', count: 'escorts', goal: 5 },
  { id: 'contractor', icon: '✎', name: 'Fine print', text: 'Clear 5 contracts', count: 'contracts', goal: 5 },
  { id: 'gauntlet', icon: '◈', name: 'Ten in a row', text: 'Finish the guardian gauntlet', count: 'gauntlets', goal: 1 },
  { id: 'blitz', icon: 'ϟ', name: 'On one ship', text: 'Clear 10 sectors in one blitz run', count: 'blitz', goal: 10 },
  { id: 'regular', icon: '☀', name: 'Regular', text: 'Clear 7 daily flights', count: 'dailies', goal: 7 },
]);
export const MEDAL_CREDITS = 50;
const COUNTS = [...new Set(MEDALS.map(medal => medal.count))];

/** A complete record from whatever storage held. */
export const readRecord = raw => Object.fromEntries(COUNTS.map(key => [key, Number.isSafeInteger(raw?.[key]) && raw[key] > 0 ? raw[key] : 0]));
export const earnedMedals = record => MEDALS.filter(medal => record[medal.count] >= medal.goal);

/** Count one simulation event; returns the medals it earns. */
export function countEvent(record, event, s) {
  const add = {};
  if (event.type === 'explosion' && event.shipType !== undefined && event.cause !== 'clear') {
    add.kills = 1;
    if (event.boss) add.guardians = 1;
    if (event.role === 'ace') add.aces = 1;
    if (event.role === 'rival') add.rivals = 1;
    if (event.role === 'tank') add.tanks = 1;
    if (event.role === 'reactor') add.dreadnoughts = 1;
  } else if (event.type === 'challenge-result' && event.perfect) add.perfects = 1;
  else if (event.type === 'escort-saved') add.escorts = 1;
  else if (event.type === 'hangar') {
    add.sectors = 1;
    if (event.rank === 'S') add.sRanks = 1;
    if (event.contract) add.contracts = 1;
    add.farthest = Math.max(0, s.level + 1 - record.farthest);
    if (s.blitz) add.blitz = Math.max(0, s.level + 1 - record.blitz);
  } else if (event.type === 'victory') add[s.gauntlet ? 'gauntlets' : 'dailies'] = 1;
  const before = { ...record };
  for (const key of Object.keys(add)) record[key] += add[key];
  return MEDALS.filter(({ count, goal }) => before[count] < goal && record[count] >= goal);
}
