/* Where things stand beside each run: cameras, loudspeakers, boards, the
   crowd, flags and sun sails. St. Moritz's were placed by hand, bend by bend;
   another run's are placed from its bends by the same habits: people at the
   start, the finish and inside the biggest bends, boards along the straights. */
import { venue } from './weather.js';

const ST_MORITZ = {
  start: 'ST. MORITZ', finish: 'FINISH · CELERINA', flag: 'ch',
  cameras: [[34, 1], [352, -1], [512, 1], [772, -1], [996, -1], [1200, 1], [1518, -1], [1690, 1]],
  speakers: [[22, -1], [525, 1], [758, -1], [1508, -1], [1722, 1], [1722, -1]],
  boards: [['ST. MORITZ', '#173a63', '#fff'], ['CELERINA', '#b3152b', '#fff'], ['OLYMPIA BOB RUN', '#f1efe9', '#173a63'], ['ENGADIN', '#173a63', '#fff'], ['SEIT 1904', '#f1efe9', '#b3152b']],
  boardRuns: [[152, 184, -1], [422, 452, 1], [574, 640, -1], [650, 726, 1], [1052, 1104, 1], [1322, 1350, -1], [1402, 1456, 1], [1584, 1604, -1]],
  // from, to, side, metres between people, rows
  crowd: [[2, 40, 1, 1.5, 2], [4, 40, -1, 2, 1], [330, 372, -1, 2.6, 1], [500, 530, 1, 2.2, 1], [742, 800, -1, 1.05, 3],
    [980, 1012, -1, 2.4, 1], [1188, 1214, 1, 2.4, 1], [1496, 1540, -1, 1.7, 2], [1625, 1660, -1, 1.7, 2], [1700, 1760, 1, 1.1, 3], [1704, 1750, -1, 1.2, 2]],
  flags: [[6, 4.4], [6, -4.4], [30, -4.6], [520, 8], [764, -6.6], [786, -6.6], [1500, -6.5], [1716, 5.2], [1716, -5.2], [1735, 5.2], [1735, -5.2], [1754, 5.2], [1754, -5.2]],
  sails: [[290, 400, 1], [1470, 1560, 1]],
  roofs: [], masts: [],
};

const SIGNS = {
  igls: { start: 'INNSBRUCK · IGLS', finish: 'ZIEL · IGLS', flag: 'at',
    boards: [['INNSBRUCK', '#b3152b', '#fff'], ['OLYMPIA EISKANAL', '#f1efe9', '#173a63'], ['IGLS', '#173a63', '#fff'], ['TIROL', '#f1efe9', '#b3152b'], ['1964 · 1976', '#173a63', '#fff']] },
  lakeplacid: { start: 'LAKE PLACID', finish: 'FINISH', flag: 'us',
    boards: [['LAKE PLACID', '#173a63', '#fff'], ['MT. VAN HOEVENBERG', '#f1efe9', '#173a63'], ['ADIRONDACKS', '#b3152b', '#fff'], ['1932 · 1980', '#f1efe9', '#b3152b']] },
};

export function layoutFor(track) {
  if (venue.key === 'stmoritz' || !SIGNS[venue.key]) return ST_MORITZ;
  const F = track.finish, bends = track.bends;
  // A left-hand bend (turn > 0) stands its wall on the right, so its inside is the left: -1.
  const inside = (b) => (b.turn > 0 ? -1 : 1);
  const big = bends.filter((b) => Math.abs(b.turn) >= 55).sort((a, b) => Math.abs(b.turn) - Math.abs(a.turn));
  const crowd = [[2, 40, 1, 1.5, 2], [4, 40, -1, 2, 1], [F - 24, F + 36, 1, 1.1, 3], [F - 20, F + 28, -1, 1.2, 2]];
  for (const b of big.slice(0, 4)) {
    const mid = (b.from + b.to) / 2, half = Math.min(22, (b.to - b.from) / 2 - 4);
    if (mid > 70 && mid < F - 60 && half > 6) crowd.push([Math.round(mid - half), Math.round(mid + half), inside(b), 1.7, 2]);
  }
  const cameras = [[34, 1], ...big.filter((b) => b.from > 80).map((b) => [Math.round((b.from + b.to) / 2), inside(b)]), [F - 32, 1]];
  const speakers = [[22, -1], ...big.slice(0, 3).map((b) => [b.from, inside(b)]), [F, 1], [F, -1]];
  // Boards where the walls are low: between one bend and the next.
  const boardRuns = [];
  let side = -1;
  for (let i = 0; i <= bends.length; i++) {
    const from = (i ? bends[i - 1].to : 44) + 8, to = (i < bends.length ? bends[i].from : F - 26) - 8;
    if (to - from >= 14) boardRuns.push([from, Math.min(to, from + 76), side = -side]);
  }
  const flags = [[6, 4.4], [6, -4.4], [30, -4.6], ...[-6, 13, 32].flatMap((k) => [[F + k, 5.2], [F + k, -5.2]]),
    ...crowd.slice(4).flatMap(([a, b, k]) => [[a, k * 6.6], [b, k * 6.6]])];
  // A built run is roofed against the sun over its high bends, and lit from masts for racing after dark.
  const roofs = bends.filter((b) => Math.abs(b.turn) >= 55 && b.to - b.from > 30).map((b) => [b.from + 6, b.to - 6, -inside(b)]);
  const masts = [];
  for (let s = 60; s < F + 40; s += 85) masts.push([s, masts.length % 2 ? 1 : -1]);
  return { ...SIGNS[venue.key], cameras, speakers, boardRuns, crowd, flags, sails: [], roofs, masts };
}
