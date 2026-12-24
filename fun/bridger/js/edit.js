/* Edits that touch several members at once: mirroring and moving a joint. */
import { key } from './physics.js';
import { memberProblem } from './mission.js';

export const mirrorPoint = (mission, p) => [mission.span - p[0], p[1]];
export const mirrorMember = (mission, m) => ({ ...m, a: mirrorPoint(mission, m.a), b: mirrorPoint(mission, m.b) });

/* Move the joint at `from`, with every member attached to it. */
export function moveJoint(mission, members, from, to) {
  const at = key(from), moved = [];
  if (members.some((m) => m.mat === 'road' && [m.a, m.b].some((p) => key(p) === at))) return { problem: 'deck' };
  const rest = members.filter((m) => key(m.a) !== at && key(m.b) !== at);
  for (const m of members) {
    if (rest.includes(m)) { moved.push(m); continue; }
    const next = { ...m, a: key(m.a) === at ? to : m.a, b: key(m.b) === at ? to : m.b };
    const problem = memberProblem(mission, [...rest, ...moved.filter((o) => !rest.includes(o))], next);
    if (problem) return { problem, mat: m.mat };
    moved.push(next);
  }
  return { members: moved };
}

/* A bridge as text for a link, without its road: a letter for the material,
   then both ends. */
const LETTERS = { w: 'wood', s: 'steel', c: 'cable', t: 'stone', p: 'piston' };
const letterOf = Object.fromEntries(Object.entries(LETTERS).map(([letter, mat]) => [mat, letter]));
export const designText = (members) => members.filter((m) => m.mat !== 'road')
  .map((m) => letterOf[m.mat] + [...m.a, ...m.b].join(',')).join('');
export const readDesign = (text) => [...text.matchAll(/([wsctp])(-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)/g)]
  .map(([, letter, ...n]) => { const [ax, ay, bx, by] = n.map(Number); return { a: [ax, ay], b: [bx, by], mat: LETTERS[letter] }; })
  .filter((m) => [...m.a, ...m.b].every(Number.isFinite));
