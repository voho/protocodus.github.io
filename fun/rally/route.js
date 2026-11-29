import { CatmullRomCurve3, MathUtils, Vector3 } from '../../assets/vendor/three/three.core.min.js';

import { surveyPavement } from './road-surface.js';

export const STAGES = [
  {
    id: 'czech',
    name: 'Bohemian Pass',
    region: 'Bohemian Paradise',
    country: 'Czechia',
    surface: 'Broken tarmac',
    description:
      'A narrow rally road links the meadow hamlets, sandstone towers and high forest of Bohemian Paradise.',
    seed: 9013,
  },
];

// Survey stations in local metres: right (bearing 220°), forward (130°),
// height relative to the 350 m Baltic datum. The splines preserve the
// individual radius and entry/exit asymmetry of each authored corner.
const surveys = {
  czech: [
    // Valdštejn approach: a farm straight, climbing sweep and meadow S.
    [-30, -40, 28],
    [-27, 27, 29],
    [-4, 91, 25],
    [39, 143, 22],
    [46, 205, 19],
    [14, 248, 20],
    [-31, 293, 24],
    [-44, 351, 29],
    [-14, 412, 35],
    [48, 443, 38],
    [103, 489, 36],
    [106, 549, 33],
    // Janova vyhlídka: uneven linked radii between sandstone walls.
    [74, 602, 35],
    [78, 655, 38],
    [132, 709, 41],
    [154, 758, 41],
    [142, 801, 38],
    [106, 841, 34],
    [130, 884, 31],
    [197, 907, 29],
    [237, 961, 31],
    [234, 1014, 34],
    [186, 1040, 37],
    [146, 1028, 38],
    [121, 1046, 39],
    [134, 1079, 38],
    [195, 1123, 35],
    [242, 1182, 32],
    [251, 1265, 30],
    // Bukovina ridge: fast crest, off-camber descent and two tight returns.
    [280, 1332, 33],
    [331, 1376, 37],
    [348, 1444, 36],
    [323, 1503, 32],
    [271, 1540, 27],
    [253, 1592, 22],
    [278, 1641, 18],
    [333, 1661, 16],
    [364, 1695, 15],
    [354, 1744, 13],
    [312, 1768, 12],
    [274, 1755, 12],
    [250, 1774, 11],
    [267, 1820, 9],
    [323, 1860, 8],
    [342, 1932, 9],
    [311, 1995, 13],
    [250, 2019, 16],
    [204, 2063, 18],
    [197, 2125, 19],
    // Hrubá Skála: long valley sightline, cliff bend and château hamlet.
    [226, 2190, 17],
    [278, 2247, 14],
    [291, 2310, 12],
    [258, 2363, 10],
    [201, 2389, 8],
    [171, 2422, 9],
    [186, 2462, 11],
    [237, 2491, 13],
    [269, 2544, 15],
    [265, 2614, 16],
    [244, 2662, 15],
    [228, 2700, 15],
    [238, 2744, 17],
    [275, 2782, 18],
    [291, 2836, 17],
  ],
};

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

function boxDistance(x, z, node) {
  const dx = Math.max(0, node.minX - x, x - node.maxX);
  const dz = Math.max(0, node.minZ - z, z - node.maxZ);
  return dx * dx + dz * dz;
}

export function createRouteLayout(stage) {
  const curve = new CatmullRomCurve3(
    surveys[stage.id].map(([x, north, y]) => new Vector3(x, y, -north)),
  );
  curve.arcLengthDivisions = 8000;
  const length = curve.getLength();
  const segments = Math.ceil(length / 3.5);
  const step = length / segments;
  const baseWidth = 6.15;
  const surface = stage.surface.toLowerCase();
  const points = [];
  const v = new Vector3(),
    dir = new Vector3();
  for (let i = 0; i <= segments; i++) {
    const t = i / segments,
      parameter = curve.getUtoTmapping(t);
    curve.getPoint(parameter, v);
    curve.getTangent(parameter, dir);
    const distance = t * length;
    points.push({
      x: v.x,
      y: v.y,
      z: v.z,
      distance,
      surface,
      width: baseWidth + 0.44 * Math.sin(distance / 63) + 0.24 * Math.cos(distance / 33),
      heading: Math.atan2(dir.x, -dir.z),
      grade: dir.y / Math.hypot(dir.x, dir.z),
    });
  }
  surveyPavement(points, step, length);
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
  // Each viewpoint looks into its sector's distinctive scenery: the farm
  // joinery, sandstone cleft, brook crossing and château hamlet respectively.
  const divisions = [
    ['Valdštejn Meadows', 0, 0.052],
    ['Janova vyhlídka', 0.227, 0.305],
    ['Bukovina Woods', 0.487, 0.67],
    ['Hrubá Skála', 0.735, 0.955],
  ];
  const sectors = divisions.map(([name, start, viewpoint], i) => ({
    name,
    start: start * length,
    end: (divisions[i + 1]?.[1] ?? 1) * length,
    viewpoint: viewpoint * length,
  }));
  return { length, points, sample, sampleInto, project, projectInto, sectors, bounds };
}
