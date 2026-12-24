/* One signature attack per environment, on top of the guardians' regular
 * volleys. Each is announced and charged for a moment before it lands, and all
 * of them reuse rounds, beams, mines and rocks the pilot already knows. */
export const SIGNATURE_WARNING = 1.2;
export const SIGNATURES = Object.freeze([
  { id: 'orbs', name: 'Hunter orbs', advice: 'They turn slowly. Lead them away, then cut back.' },
  { id: 'beams', name: 'Ice lances', advice: 'Stand between the lines.' },
  { id: 'mines', name: 'Mine belt', advice: 'Shoot a gap.' },
  { id: 'rain', name: 'Plunging fire', advice: 'Find the open lane.' },
  { id: 'rocks', name: 'Rock fall', advice: 'Shoot or dodge.' },
  { id: 'lunge', name: 'Ramming run', advice: 'Leave its lane.' },
  { id: 'bombs', name: 'Cluster drop', advice: 'Get clear before they burst.' },
  { id: 'sweep', name: 'Sweeping beam', advice: 'Outrun it or dash through.' },
  { id: 'orbs', name: 'Spore swarm', advice: 'They turn slowly. Lead them away, then cut back.' },
  { id: 'sweep', name: 'Void scythe', advice: 'Outrun it or dash through.' },
]);
const INTERVAL = [9, 7.5, 6];
// The last guardian of a circuit hides a second one: its armor falls away and
// the core fights on alone, with every attack of the campaign in turn.
export const HIDES_CORE = 1, BARE_CORE = 2;
export const CORE_WORLD = 9, CORE_HULL = .4, CORE_RADIUS = 74, CORE_INTERVAL = 4.8;

/** A guardian in its last phase, or in any phase from the third circuit on,
 * alternates its own attack with one borrowed from another environment. */
export function chooseSignature(e, world, cycle = 0) {
  if (e.form === BARE_CORE) return e.signatureIndex = ((e.signatureIndex ?? world) + 1) % SIGNATURES.length;
  const borrow = (e.phase >= 2 || cycle >= 2) && e.signatureIndex === world;
  return e.signatureIndex = borrow ? (world + 3) % SIGNATURES.length : world;
}

/** Advance a guardian's signature clock; returns 'warn' or 'fire' on the step it happens. */
export function advanceSignature(e, dt) {
  e.signature = (e.signature ?? 6) - dt;
  if (e.signature > 0) {
    if (e.signature <= SIGNATURE_WARNING && !e.signatureWarned) { e.signatureWarned = true; return 'warn'; }
    return null;
  }
  e.signature = e.form === BARE_CORE ? CORE_INTERVAL : INTERVAL[e.phase] ?? INTERVAL[0]; e.signatureWarned = false;
  return 'fire';
}
