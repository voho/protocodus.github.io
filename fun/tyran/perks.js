/* Field modifications: one free pick of three after every cleared sector.
 * Ranks stack for the whole campaign, so each run grows its own build. */
export const PERKS = Object.freeze([
  { id: 'phase', name: 'Phase battery', icon: '⇡', max: 3, text: 'Phase dash recharges 22% sooner.' },
  { id: 'overdrive', name: 'Overdrive core', icon: '◎', max: 3, text: 'Overdrive lasts 1.5 seconds longer.' },
  { id: 'capacitor', name: 'Graze capacitor', icon: '≈', max: 3, text: 'Near misses restore 2 shield and charge Overdrive 50% faster.' },
  { id: 'nanites', name: 'Salvage nanites', icon: '✚', max: 3, text: 'Every kill repairs 0.8 hull.' },
  { id: 'volatile', name: 'Volatile rounds', icon: '✹', max: 3, text: 'Destroyed ships explode and damage their neighbours.' },
  { id: 'optics', name: 'Critical optics', icon: '⌖', max: 3, text: '8% of your shots deal 2.5 times the damage.' },
  { id: 'rounds', name: 'Dense rounds', icon: '▮', max: 3, text: 'Guns and drones deal 8% more damage.' },
  { id: 'interceptor', name: 'Point defence', icon: '✕', max: 3, text: 'A laser burns one nearby hostile round every few seconds.' },
  { id: 'rack', name: 'Missile rack', icon: '⇈', max: 3, text: 'A pair of homing missiles launches every few seconds while you fire.' },
  { id: 'mirror', name: 'Mirror shield', icon: '◐', max: 3, text: 'A hit on your shield sends a homing bolt back.' },
  { id: 'wake', name: 'Shock drive', icon: '≫', max: 3, text: 'Every phase dash ends in a blast that hurts nearby ships.' },
  { id: 'magnet', name: 'Tractor magnet', icon: '⊃', max: 2, text: 'Pull in pickups from much farther away.' },
  { id: 'salvage', name: 'Salvage rights', icon: '$', max: 3, text: 'Kills pay 12% more credits.' },
  { id: 'nova', name: 'Nova amplifier', icon: '✺', max: 2, text: 'Novas hit 35% harder and one more charge waits at each launch.' },
  { id: 'reserve', name: 'Emergency cell', icon: '♥', max: 1, text: 'Once per sector, survive a lethal hit with 30% hull.' },
  { id: 'hunters', name: 'Hunter link', icon: '⌬', max: 1, text: 'Wing drones aim at the nearest ship ahead of them.' },
  { id: 'tenders', name: 'Repair tenders', icon: '⊕', max: 3, text: 'Each wing drone repairs 0.3 hull a second.' },
  // Fusions: offered first once both of the modifications they need are fitted.
  { id: 'cluster', name: 'Cluster warheads', icon: '❋', max: 1, needs: ['rack', 'volatile'], text: 'Rack missiles burst and hurt everything around their target.' },
  { id: 'aegis', name: 'Aegis', icon: '⛊', max: 1, needs: ['interceptor', 'mirror'], text: 'Every round your laser burns is answered with a homing bolt.' },
  { id: 'comet', name: 'Comet drive', icon: '☄', max: 1, needs: ['phase', 'wake'], text: 'The dash blast hits twice as hard and burns hostile rounds.' },
  { id: 'railcore', name: 'Rail core', icon: '⟟', max: 1, needs: ['optics', 'rounds'], text: 'Critical shots deal 5 times the damage.' },
  { id: 'perpetual', name: 'Perpetual motion', icon: '∞', max: 1, needs: ['overdrive', 'capacitor'], text: 'Each near miss during Overdrive makes it last 0.3 seconds longer.' },
  { id: 'recycler', name: 'Recycler', icon: '♻', max: 1, needs: ['nanites', 'salvage'], text: 'Every kill also restores 2 shield.' },
  { id: 'foundry', name: 'Drone foundry', icon: '⚙', max: 1, needs: ['hunters', 'tenders'], text: 'A lost wing drone is replaced after 15 seconds.' },
]);
const byId = new Map(PERKS.map(perk => [perk.id, perk]));
export const perkInfo = id => byId.get(id);
/** What a modification can be fused with, or null. */
export const fusionPartner = id => { const pair = PERKS.find(perk => perk.needs?.includes(id))?.needs; return pair ? perkInfo(pair.find(other => other !== id)) : null; };
export const perkRank = (s, id) => s.perks?.[id] || 0;

/** Keep only known perks at legal ranks, e.g. from a save. */
export function normalizePerks(raw) {
  const result = {};
  for (const { id, max } of PERKS) {
    const rank = Math.floor(Number(raw?.[id]) || 0);
    if (rank > 0) result[id] = Math.min(max, rank);
  }
  return result;
}

/** Three different upgrades that still have a rank left; a campaign's salt and sector fix the offer. */
export function draftPerks(s) {
  const open = PERKS.filter(perk => perkRank(s, perk.id) < perk.max);
  const fusion = open.find(perk => perk.needs?.every(id => perkRank(s, id))), pool = open.filter(perk => !perk.needs).map(perk => perk.id);
  let seed = (Math.imul(s.salt + 1, 0x9e3779b1) ^ Math.imul(s.level + 1, 0x85ebca6b)) >>> 0;
  const draft = fusion ? [fusion.id] : [];
  while (draft.length < 3 && pool.length) {
    seed = (Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    draft.push(pool.splice(seed % pool.length, 1)[0]);
  }
  return draft;
}

export function choosePerk(s, id) {
  if (s.status !== 'hangar' || !s.draft?.includes(id)) return false;
  s.perks = { ...s.perks, [id]: perkRank(s, id) + 1 };
  s.draft = [];
  return true;
}
