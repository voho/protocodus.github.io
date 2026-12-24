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

/** A guardian in its last phase alternates its own attack with one borrowed from another environment. */
export function chooseSignature(e, world) {
  const borrow = e.phase >= 2 && e.signatureIndex === world;
  return e.signatureIndex = borrow ? (world + 3) % SIGNATURES.length : world;
}

/** Advance a guardian's signature clock; returns 'warn' or 'fire' on the step it happens. */
export function advanceSignature(e, dt) {
  e.signature = (e.signature ?? 6) - dt;
  if (e.signature > 0) {
    if (e.signature <= SIGNATURE_WARNING && !e.signatureWarned) { e.signatureWarned = true; return 'warn'; }
    return null;
  }
  e.signature = INTERVAL[e.phase] ?? INTERVAL[0]; e.signatureWarned = false;
  return 'fire';
}
