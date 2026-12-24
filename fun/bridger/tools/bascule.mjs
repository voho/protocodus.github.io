import { memberProblem, roadDeck } from '../js/mission.js';

/* A drawbridge: each half is a truss hinged on its bank. A half that opens
   stands on a piston, the other one on braces from the lower bolt. */
export function bascule(mission, rng) {
  const { split, leaf } = mission.lift, n = mission.span, members = roadDeck(mission);
  const strong = mission.materials.includes('steel') && rng.chance(0.5) ? 'steel' : 'wood';
  const add = (a, b, mat = strong) => { const m = { a, b, mat }; if (!memberProblem(mission, members, m)) members.push(m); };
  for (const [bank, dir, side] of [[0, 1, 'left'], [n, -1, 'right']]) {
    const size = Math.abs(split - bank), at = (i, y = 0) => [bank + dir * i, y], foot = mission.anchors.find((a) => a[0] === bank && a[1] < 0);
    for (const h of rng.pick([[-1], [1], [2], [-1, 1], [1, 1]])) {
      const last = size - (rng.chance(0.4) ? 2 : 1);
      for (let i = 1; i <= last; i++) {
        add(i === 1 ? at(0) : at(i - 1, h), at(i, h)); add(at(i), at(i, h));
        if (i > 1 && rng.chance(0.5)) add(at(i - 1), at(i, h)); else add(at(i - 1, h), at(i));
      }
      add(at(last, h), at(last + 1)); if (last + 1 < size) add(at(last, h), at(size));
    }
    if (leaf === side || leaf === 'both') add(foot, rng.pick([at(1), at(2), at(2), at(1, -1), at(1, 1), at(2, -1)]), 'piston');
    else for (const p of [at(1), at(1, -1), at(2), at(2, -1)]) if (rng.chance(0.6)) add(foot, p);
  }
  return { members, kind: 'bascule' };
}
