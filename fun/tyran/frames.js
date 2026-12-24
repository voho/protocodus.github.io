/* Pilot ships. The Vanguard is issued at launch; the others are bought once in
 * the shop. Hull, shield, speed, dash and graze are multipliers on the upgraded
 * ship; `art` is the fleet atlas cell the ship is painted from. */
export const FRAMES = Object.freeze([
  { id: 'vanguard', name: 'Vanguard', tag: 'All-rounder', cost: 0, hull: 1, shield: 1, speed: 1, dash: 1, graze: 1, nova: 1, color: '#a4ffee', art: ['fleet', 0],
    description: 'Balanced armor, shield and thrust. Nothing to unlearn.' },
  { id: 'wasp', name: 'Wasp', tag: 'Interceptor', cost: 1800, hull: .7, shield: .9, speed: 1.16, dash: .7, graze: 1.6, nova: 1, color: '#ffd37a', art: ['fleetVoid', 3],
    description: 'Dashes recharge 30% sooner and near misses charge Overdrive 60% faster.' },
  { id: 'bastion', name: 'Bastion', tag: 'Gunship', cost: 2200, hull: 1.4, shield: 1.15, speed: .87, dash: 1.2, graze: 1, nova: 1.3, color: '#9cc4ff', art: ['fleetDesert', 2],
    description: 'Novas hit 30% harder, but dashes recharge 20% later.' },
]);
const byId = new Map(FRAMES.map(frame => [frame.id, frame]));
export const frameInfo = id => byId.get(id) || FRAMES[0];
