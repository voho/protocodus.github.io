/* What to say after a collapse, and which beam to build next. */
import { onMember } from './mission.js';
import { key, memberLength } from './physics.js';

/* Why the first member gave way. `pulled` tells tension from compression and
   `offers` whether this river has a material. */
export function advice(mat, pulled, offers) {
  const share = 'Add a triangle beside it to share the load.';
  switch (mat) {
    case 'road': return pulled ? 'The road was pulled apart. Hold up its joints with more beams.' : 'The road was squeezed until it broke. A row of beams above or below it takes most of that push.';
    case 'wood': return pulled ? `This beam was pulled apart. ${offers('steel') ? 'Swap it for steel, or add a triangle beside it.' : share}`
      : `This beam was squeezed until it broke. ${offers('stone') ? 'Stone and steel take far more.' : offers('steel') ? 'Swap it for steel, or add a triangle beside it.' : share}`;
    case 'steel': return `Even steel was ${pulled ? 'pulled' : 'squeezed'} too hard here. A taller truss needs less force to carry the same load.`;
    case 'cable': return 'This cable snapped. Add a second one, or hang it from higher up so that it pulls more steeply.';
    case 'stone': return pulled ? 'Stone cracks when it is pulled. Use it where beams push: in an arch from bolt to bolt.' : 'Even stone was squeezed too hard here. Add a second row to the arch.';
    default: return 'The piston carried too much. Make its half of the bridge lighter, or brace it better.';
  }
}

/* Whether a beam is already there, as part of a longer one or in pieces. */
export const stands = (members, beam) => members.some((m) => m.mat === beam.mat && onMember(m, beam)) ||
  members.reduce((sum, m) => sum + (m.mat !== 'road' && onMember(beam, m) && memberLength(m) < memberLength(beam) - 1e-3 ? memberLength(m) : 0), 0) > memberLength(beam) - 1e-3;

/* The next beam of whichever proven design is closest to what is built. */
export function nextBeam(designs, members, anchors) {
  const plans = designs.map((d) => {
    const beams = d.members.filter((m) => m.mat !== 'road'), missing = beams.filter((m) => !stands(members, m));
    return { missing, share: 1 - missing.length / beams.length };
  });
  const { missing } = plans.reduce((best, p) => (p.share > best.share ? p : best));
  const joints = new Set([...anchors, ...members.flatMap((m) => [m.a, m.b])].map(key));
  const held = (m) => joints.has(key(m.a)) + joints.has(key(m.b));
  const next = missing.reduce((best, m) => (!best || held(m) > held(best) ? m : best), null);
  // A beam is drawn from something that already stands.
  return next && !joints.has(key(next.a)) ? { ...next, a: next.b, b: next.a } : next;
}
