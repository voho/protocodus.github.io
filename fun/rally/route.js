import { CatmullRomCurve3, MathUtils, Vector3 } from '../../assets/vendor/three/three.core.min.js';

import { surveyPavement } from './road-surface.js';
import { sites } from './sites.js';

export const STAGES = [
  {
    id: 'czech',
    name: 'Bohemian Pass',
    region: 'Bohemian Paradise',
    country: 'Czechia',
    flag: 'czech',
    surface: 'Broken tarmac',
    ends: ['Valdštejn', 'Hrubá Skála'],
    description:
      'A narrow rally road links the meadow hamlets, sandstone towers and high forest of Bohemian Paradise.',
    seed: 9013,
  },
  {
    id: 'iowa',
    name: 'Cedar Bridge',
    region: 'Madison County, Iowa',
    country: 'United States',
    flag: 'american',
    surface: 'Gravel',
    ends: ['Winterset', 'North Section'],
    description:
      'Pale gravel runs between corn and soybeans, dives through a red covered bridge and squares its corners around the prairie sections.',
    seed: 1883,
    exposed: true,
  },
  {
    id: 'furka',
    name: 'Furka Pass',
    region: 'Valais Alps',
    country: 'Switzerland',
    flag: 'swiss',
    surface: 'Tarmac',
    ends: ['Gletsch', 'Furkapass'],
    description:
      'Stacked hairpins climb from the Rhone valley to the old Belvédère hotel, below the glacier and the bare granite of the pass.',
    seed: 2429,
    exposed: true,
  },
  {
    id: 'alsace',
    name: 'Riquewihr Vineyards',
    region: 'Alsace',
    country: 'France',
    flag: 'french',
    surface: 'Tarmac',
    ends: ['Riquewihr Forest', 'Ribeauvillé'],
    description:
      'The road falls out of the Vosges forest past the gate of Riquewihr, then sweeps over vineyard hills to the walled church of Hunawihr.',
    seed: 3150,
    exposed: true,
  },
  {
    id: 'andalusia',
    name: 'Zahara Climb',
    region: 'Andalusia',
    country: 'Spain',
    flag: 'spanish',
    surface: 'Tarmac',
    ends: ['El Embalse', 'Olive Groves'],
    description:
      'Fast bends above a turquoise reservoir lead to two hairpins and a white village under its Moorish tower, then dive between olive groves.',
    seed: 5113,
    exposed: true,
  },
  {
    id: 'provence',
    name: 'Sénanque Valley',
    region: 'Provence',
    country: 'France',
    flag: 'french',
    surface: 'Tarmac',
    ends: ['Gordes', 'Lavender Plateau'],
    description:
      'A narrow road between dry-stone walls hangs over the abbey of Sénanque, drops to its lavender and climbs through the oaks to the plateau.',
    seed: 6841,
    exposed: true,
  },
  {
    id: 'tuscany',
    name: 'Crete Senesi',
    region: 'Tuscany',
    country: 'Italy',
    flag: 'italian',
    surface: 'Gravel',
    ends: ['San Martino', 'Torre a Castello'],
    description:
      'White gravel rides the crest of the clay hills south of Siena, over blind brows and past lonely farms with their rows of cypress.',
    seed: 7759,
    exposed: true,
  },
  {
    id: 'ireland',
    name: 'Slea Head',
    region: 'Dingle, County Kerry',
    country: 'Ireland',
    flag: 'irish',
    surface: 'Tarmac',
    ends: ['Fahan', 'Coumeenoole'],
    description:
      'A narrow road between stone walls folds over the stream at Glenfahan, then clings to the cliffs of Slea Head above the Atlantic.',
    seed: 1977,
    exposed: true,
  },
  {
    id: 'nevada',
    name: 'Valley of Fire',
    region: 'Mojave Desert, Nevada',
    country: 'United States',
    flag: 'american',
    surface: 'Tarmac',
    ends: ["Mouse's Tank", 'White Domes'],
    description:
      'Smooth tarmac climbs between walls of red sandstone, leaps over a roller coaster of crests and winds through striped rock to the White Domes.',
    seed: 1935,
    exposed: true,
  },
  {
    id: 'bretagne',
    name: 'Cap Fréhel',
    region: 'Bretagne',
    country: 'France',
    flag: 'french',
    surface: 'Tarmac',
    ends: ['Pléhérel', 'Phare du Fréhel'],
    description:
      'Quick bends leave the granite houses of Pléhérel, dip to the dunes and sweep over purple heath to the lighthouse on the cliffs.',
    seed: 1950,
    exposed: true,
  },
  {
    id: 'vietnam',
    name: 'Khau Phạ Terraces',
    region: 'Mù Cang Chải, Yên Bái',
    country: 'Vietnam',
    flag: 'vietnamese',
    surface: 'Gravel',
    ends: ['Lìm Mông', 'Khau Phạ'],
    description:
      'An earth road drops through golden rice terraces to the valley of Cao Phạ, crosses the stream and climbs tight bends to the pass.',
    seed: 1032,
    exposed: true,
  },
];

const { clamp, lerp: mix } = MathUtils;

function segmentTree(points, lo, hi) {
  let minX = Infinity,
    maxX = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;
  for (let i = lo; i <= hi; i++) {
    minX = Math.min(minX, points[i].x);
    maxX = Math.max(maxX, points[i].x);
    minZ = Math.min(minZ, points[i].z);
    maxZ = Math.max(maxZ, points[i].z);
  }
  const node = { minX, maxX, minZ, maxZ, lo, hi };
  if (hi - lo > 8) {
    const mid = (lo + hi) >> 1;
    node.left = segmentTree(points, lo, mid);
    node.right = segmentTree(points, mid, hi);
  }
  return node;
}

// How far the ground on each side can take to fall from the road to the natural
// slope. Between the legs of a hairpin both must meet it halfway, or a cliff
// would run between them.
const openGround = 85;
function measureRoom(points, step) {
  for (const p of points) {
    const right = { x: Math.cos(p.heading), z: Math.sin(p.heading) };
    for (const q of points) {
      const dx = q.x - p.x, dz = q.z - p.z, gap = Math.hypot(dx, dz);
      if (gap > 2 * openGround || Math.abs(q.distance - p.distance) < gap * 1.8 + 1) continue;
      const side = dx * right.x + dz * right.z > 0 ? 'roomRight' : 'roomLeft';
      p[side] = Math.min(p[side], Math.max(4, gap / 2 - p.width / 2));
    }
  }
  // Let the room open up gradually along the road.
  for (const side of ['roomLeft', 'roomRight']) {
    for (let i = 1; i < points.length; i++) points[i][side] = Math.min(points[i][side], points[i - 1][side] + step);
    for (let i = points.length - 2; i >= 0; i--) points[i][side] = Math.min(points[i][side], points[i + 1][side] + step);
  }
}

function boxDistance(x, z, node) {
  const dx = Math.max(0, node.minX - x, x - node.maxX);
  const dz = Math.max(0, node.minZ - z, z - node.maxZ);
  return dx * dx + dz * dz;
}

export function createRouteLayout(stage) {
  const site = sites[stage.id];
  const curve = new CatmullRomCurve3(
    site.survey.map(([x, north, y]) => new Vector3(x, y, -north)),
  );
  curve.arcLengthDivisions = 8000;
  const length = curve.getLength();
  const segments = Math.ceil(length / 3.5);
  const step = length / segments;
  const surface = stage.surface.toLowerCase();
  const jumps = site.jumps.map(([station, height, reach]) => ({ distance: station * length, height, reach }));
  const points = [];
  const v = new Vector3(),
    dir = new Vector3();
  for (let i = 0; i <= segments; i++) {
    const t = i / segments,
      parameter = curve.getUtoTmapping(t);
    curve.getPoint(parameter, v);
    curve.getTangent(parameter, dir);
    const distance = t * length;
    let y = v.y, grade = dir.y / Math.hypot(dir.x, dir.z);
    for (const jump of jumps) {
      const phase = (distance - jump.distance) / jump.reach;
      if (Math.abs(phase) >= 1) continue;
      y += jump.height * (0.5 + 0.5 * Math.cos(Math.PI * phase));
      grade -= jump.height * 0.5 * Math.PI / jump.reach * Math.sin(Math.PI * phase);
    }
    points.push({
      x: v.x,
      y,
      z: v.z,
      distance,
      surface,
      width: site.width + 0.44 * Math.sin(distance / 63) + 0.24 * Math.cos(distance / 33),
      heading: Math.atan2(dir.x, -dir.z),
      grade,
    });
  }
  surveyPavement(points, step, length, site.seeps);
  for (const p of points) p.roomLeft = p.roomRight = site.room ?? openGround;
  if (site.stacked) measureRoom(points, step);
  const bounds = segmentTree(points, 0, segments);
  // These segment terms are reused by every terrain vertex and by tyre contact.
  const turns = new Float64Array(segments);
  const segmentX = new Float64Array(segments),
    segmentZ = new Float64Array(segments);
  const segmentSq = new Float64Array(segments);
  for (let i = 0; i < segments; i++) {
    const a = points[i],
      b = points[i + 1],
      delta = b.heading - a.heading;
    turns[i] = Math.atan2(Math.sin(delta), Math.cos(delta));
    segmentX[i] = b.x - a.x;
    segmentZ[i] = b.z - a.z;
    segmentSq[i] = segmentX[i] * segmentX[i] + segmentZ[i] * segmentZ[i];
  }
  function sampleInto(d, out) {
    const distance = clamp(d, 0, length);
    const index = Math.min(segments - 1, Math.floor(distance / step));
    const t = (distance - index * step) / step,
      a = points[index],
      b = points[index + 1];
    out.x = mix(a.x, b.x, t);
    out.y = mix(a.y, b.y, t);
    out.z = mix(a.z, b.z, t);
    out.distance = distance;
    out.heading = a.heading + turns[index] * t;
    out.width = mix(a.width, b.width, t);
    out.crossfall = mix(a.crossfall, b.crossfall, t);
    out.drivingLine = mix(a.drivingLine, b.drivingLine, t);
    out.seep = mix(a.seep, b.seep, t);
    out.grade = mix(a.grade, b.grade, t);
    out.roomLeft = mix(a.roomLeft, b.roomLeft, t);
    out.roomRight = mix(a.roomRight, b.roomRight, t);
    out.surface = surface;
    return out;
  }
  const sample = (d) => sampleInto(d, {});
  let _px = 0,
    _pz = 0,
    _bestSq = Infinity,
    _bestD = 0;
  function check(i) {
    const a = points[i],
      dx = segmentX[i],
      dz = segmentZ[i];
    const t = clamp(((_px - a.x) * dx + (_pz - a.z) * dz) / segmentSq[i], 0, 1);
    const ex = _px - (a.x + dx * t),
      ez = _pz - (a.z + dz * t);
    const sq = ex * ex + ez * ez;
    if (sq < _bestSq) {
      _bestSq = sq;
      _bestD = (i + t) * step;
    }
  }
  function visit(node, boundSq) {
    if (boundSq >= _bestSq) return;
    if (!node.left) {
      for (let i = node.lo; i < node.hi; i++) check(i);
    } else {
      const left = boxDistance(_px, _pz, node.left),
        right = boxDistance(_px, _pz, node.right);
      if (left < right) {
        visit(node.left, left);
        visit(node.right, right);
      } else {
        visit(node.right, right);
        visit(node.left, left);
      }
    }
  }
  function projectInto(x, z, hint, out) {
    _px = x;
    _pz = z;
    _bestSq = Infinity;
    _bestD = 0;
    if (Number.isFinite(hint)) check(clamp(Math.floor(hint / step), 0, segments - 1));
    visit(bounds, 0);
    sampleInto(_bestD, out);
    out.lateral = (x - out.x) * Math.cos(out.heading) + (z - out.z) * Math.sin(out.heading);
    out.offset = Math.sqrt(_bestSq);
    return out;
  }
  const project = (x, z, hint) => projectInto(x, z, hint, {});
  // The kind of country at a distance, on the scale described in sites.js.
  function character(d) {
    const t = d / length, marks = site.character;
    let i = 1;
    while (i < marks.length - 1 && t > marks[i][0]) i++;
    const [t0, a] = marks[i - 1], [t1, b] = marks[i];
    return a + ((t - t0) / (t1 - t0)) * (b - a);
  }
  const sectors = site.sectors.map(([name, start, viewpoint], i) => ({
    name,
    start: start * length,
    end: (site.sectors[i + 1]?.[1] ?? 1) * length,
    viewpoint: viewpoint * length,
  }));
  return { site, character, jumps, length, points, sample, sampleInto, project, projectInto, sectors, bounds };
}
