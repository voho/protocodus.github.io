/* Badges for special bridges, kept in this browser. */
import { VEHICLES } from './physics.js';
import { LEVELS, REGIONS } from './journey.js';
import { starCount } from './progress.js';

const count = (members, mat) => members.filter((m) => m.mat === mat).length;
const WEATHER = ['snow', 'wind', 'quake'];

/* `test` looks at one crossing with a bridge of the player's own. `of` counts
   towards a goal over many crossings, from the log of what they met. */
export const BADGES = [
  { id: 'thrift', name: 'Penny Wise', how: 'Spend 60% of the budget or less on a river of 10 m or more', art: '<circle cx="12" cy="12" r="6.5"/><path d="M14.5 9.8c-.6-.8-1.5-1.1-2.5-1.1-1.3 0-2.3.6-2.3 1.6 0 2.4 4.8 1 4.8 3.4 0 1-1.1 1.7-2.5 1.7-1.1 0-2-.4-2.6-1.2M12 7.4v9.2"/>',
    test: ({ mission, cost }) => mission.span >= 5 && cost <= mission.budget * 0.6 },
  { id: 'calm', name: 'Cool Head', how: 'Keep every beam under 45% strain on a river of 10 m or more', art: '<path d="M5 15a7 7 0 0 1 14 0M12 15l-3.6-3.4"/><circle cx="12" cy="15" r="1"/>',
    test: ({ mission, peak }) => mission.span >= 5 && peak < 0.45 },
  { id: 'few', name: 'Less Is More', how: 'Cross 14 m or more with 12 beams or fewer', art: '<path d="M4 16h16M4 16l5-8h6l5 8M9 8l3 8 3-8"/>',
    test: ({ mission, members }) => mission.span >= 7 && members.length - count(members, 'road') <= 12 },
  { id: 'strings', name: 'On a String', how: 'Hang a bridge on four cables or more', art: '<path d="M12 5v13M4 18h16M12 5 5 18M12 5l7 13M12 5 8.7 18M12 5l3.3 13"/>', test: ({ members }) => count(members, 'cable') >= 4 },
  { id: 'arch', name: 'Stone Mason', how: 'Use six stones or more in one bridge', art: '<path d="M4 18a8 8 0 0 1 16 0M8 18a4 4 0 0 1 8 0M12 10v4M6.4 12.4l2.8 2.8M17.6 12.4l-2.8 2.8"/>', test: ({ members }) => count(members, 'stone') >= 6 },
  { id: 'trees', name: 'Tree Friend', how: 'Build a bridge without any wood', art: '<path d="M12 4 6.5 11H9l-4 5h14l-4-5h2.5zM12 16v4"/>', test: ({ members }) => !count(members, 'wood') && members.some((m) => m.mat !== 'road') },
  { id: 'strong', name: 'Iron Back', how: 'Carry five times the weight in Break it', art: '<path d="M6 19h12l-1.6-9H7.6zM12 10V8.4"/><circle cx="12" cy="6.6" r="1.9"/><path d="M10.4 13h3.2"/>', test: ({ load }) => load >= 5 },
  { id: 'weather', name: 'All Weathers', how: 'Cross in snow, in wind and in an earthquake', of: (log) => [WEATHER.filter((w) => log[w]).length, 3], art: '<path d="M7.5 14a3.3 3.3 0 1 1 .6-6.5 4.4 4.4 0 0 1 8.3 1.2 2.7 2.7 0 0 1 .1 5.3zM9 17l-.7 2M12.4 17l-.7 2M15.8 17l-.7 2"/>' },
  { id: 'drivers', name: 'Road for All', how: 'Bring every kind of vehicle across', of: (log) => [Object.keys(VEHICLES).filter((v) => log[v]).length, Object.keys(VEHICLES).length], art: '<path d="M4 15v-3l2-4h8l3 4h3v3z"/><circle cx="8" cy="16" r="1.7"/><circle cx="16.4" cy="16" r="1.7"/>' },
  { id: 'region', name: 'Full House', how: 'Earn all 18 stars in one region', of: () => [Math.max(...REGIONS.map((_, r) => LEVELS.filter((l) => l.region === r).reduce((sum, l) => sum + starCount(l.seed), 0))), 18], art: '<path d="m12 5 2 4.2 4.6.6-3.3 3.2.8 4.6L12 15.4l-4.1 2.2.8-4.6-3.3-3.2 4.6-.6z"/>' },
  { id: 'streak', name: 'Three in a Row', how: 'Cross the river of the day on three days in a row', of: (log) => [Math.min(3, log.days ?? 0), 3], art: '<path d="M5.5 7h13v12h-13zM5.5 10.5h13M9 5v3M15 5v3M9.3 14.6l2 2 3.6-3.8"/>' },
  { id: 'maker', name: 'River Maker', how: 'Cross a river that you made in the workshop', art: '<path d="M5 9c2.3-2 4.7 2 7 0s4.7-2 7 0M5 13.5c2.3-2 4.7 2 7 0s4.7-2 7 0M5 18c2.3-2 4.7 2 7 0s4.7-2 7 0"/>', test: ({ own }) => own },
];

const KEY = 'bridger-badges';
let saved = { earned: {}, log: {} };
try { saved = { ...saved, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { /* private mode or a broken save */ }

export const badgeState = () => BADGES.map((badge) => ({ ...badge, earned: !!saved.earned[badge.id], progress: badge.of?.(saved.log) }));

export const medal = ({ art, earned = true }) => `<i class="medal${earned ? ' on' : ''}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${art}</svg></i>`;

/* Notes a crossing or a load test and returns the badges it adds. */
export function award({ met = [], days = 0, ...facts }) {
  for (const thing of met) saved.log[thing] = 1;
  if (days) saved.log.days = days;
  const fresh = BADGES.filter((badge) => {
    if (saved.earned[badge.id]) return false;
    if (badge.of) { const [have, need] = badge.of(saved.log); return have >= need; }
    return badge.test(facts);
  });
  for (const { id } of fresh) saved.earned[id] = 1;
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* private mode */ }
  return fresh;
}
