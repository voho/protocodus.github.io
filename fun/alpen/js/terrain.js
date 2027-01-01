/* One deterministic heightfield serves riding, scenery, and the mesh and
   shadow workers. A broad groomed line crosses asymmetric glacial shoulders;
   the surrounding mountains rise over hundreds of metres rather than forming
   a continuous wall. The graded grid keeps fine detail under the board and
   world-fixed coarse samples across the distant slopes. */

import { snoise2, snoise2Smooth, noise2, hash2, getWorldSeed } from './noise.js';
import { TERRAIN, RENDER } from './config.js';
import { buildShadowRegion, buildShadowTiles } from './shadow-cache.js';
import { createSnowpack, SNOW_TILES } from './snowpack.js';

/* THE SNOWPACK — what the ground is made of, as against how it is lit.

   The hill's shape was already a function of where you are on it and its
   surface was not. Every flat was the same snow and every steep face was the
   same rock, which is a mountain built out of one material and then bent, and
   the eye reads that immediately even when it cannot say why: two kilometres
   of descent went past and nothing about the ground had changed.

   So the cover is now a small budget that four things spend, and rock is
   simply what is left where the budget runs out.

   ALTITUDE is the strongest of them and it is the one a real mountain wears
   most plainly. The run loses about 0.28 metres of height per metre of z, so
   a kilometre of riding is nearly three hundred metres of descent, and three
   hundred metres is the difference between ground the wind has scoured to ice
   and ground that has held everything that fell on it since November. It is
   `ctx.base` — the grade's own integral, which is metres below the summit and
   already computed once a row — and so it costs a subtraction.

   It saturates, and that is not a fudge. The run is endless: taken literally,
   an absolute snow line is crossed once in the first four kilometres and then
   the mountain is one material for ever, which is the bug this is meant to
   fix. What actually happens on a mountain is that below the scour zone the
   pack stops deepening with height and starts varying with everything else,
   and below the snow line proper there is no snow at all — which this run
   cannot have, because it is a snowboard game. So the altitude term does its
   work over the first kilometre and a half of descent and then hands over —
   to the CHAPTERS now, not to statistics: the massif cycle (see
   TERRAIN.chapters and `chapterTraitsAt`) keeps re-weighing cover, ice,
   octaves, corridor and treeline every couple of kilometres for as long as
   the run goes, which is what "endless" failed to mean before.

   RELIEF is what it hands over to, and it is permanent because it is local:
   `h - ctx.base` is how far this vertex stands above the plane the grade says
   the run should be on. Inside the corridor that is the ridge and roll
   octaves, so the broad swells get their crests scoured and their hollows
   filled — wind scour and lee drift, from a subtraction that was already
   free. Outside it, it is the lip and then the containment wall, which climb
   sixty metres and more, and which therefore become the scoured rock ribs of
   a valley rather than two white banks standing beside the piste. The run
   reads as a trough on a mountain, which is what it is.

   ASPECT. A slope that faces the sun keeps less snow than one that does not,
   and this is measured against a fixed bearing rather than against the live
   sun. That was the second attempt. The first read `shading.uniforms.uSunDir`
   at fill time, which is wrong twice over: snow depth is a season and not a
   moment, so a slope does not grow rock at noon and lose it at four; and the
   vertex colours are only rebuilt when the mesh re-anchors, so a rider who
   stopped would have watched the mountain change material underneath them one
   LOD ring at a time. The bearing here is the mean of the azimuth swing in
   `weather.js` — where the sun spends its day — and it is a constant.

   BANDS. A slow noise along the run, sheared so that its edges run diagonally
   across the hill instead of squarely across it, saying that this stretch is
   a rock band and that one is a snowfield. The grade already gives the run
   chapters; this gives the same stretches a material.

   And the corridor is exempted from most of it, because a piste is groomed.
   Machines put that snow there and keep it there, which is exactly why a real
   high alpine piste is a white ribbon laid over bare rock — and it is also
   what keeps the run legible when the mountain around it has gone to stone.

   THE COLOUR. Three snow stops, and the axis between them is not brightness,
   it is what the snow has been through. Deep soft cover is the palest and the
   least saturated, because fresh snow is a heap of air; scoured névé is
   darker and frankly cyan, because ice is blue and the more of it light has
   to travel through the bluer it comes back. So the top of the mountain is
   blue, the bottom is bright, and neither of them is white — which is the
   rule, and it is now a rule with a mechanism behind it rather than a colour
   picked to obey it.

   All three came down about a tenth in luminance from what was here, for a
   reason that is downstream of this file: `GRADE.shoulder` compresses the top
   of the range, snow is the brightest thing in the frame, and blue was the
   brightest channel in the snow — so the shoulder was squeezing the blue back
   towards the other two and handing back a neutral. Measured at midday, the
   ground averaged 215,222,221 with eight per cent of it over luma 240, which
   is white with a rounding error. Lower albedo and more chroma at this end is
   what lets the grade downstream do its job instead of clipping. */
export const SNOWPACK = {
  /* Metres of descent from the top of the run over which the pack goes from
     high-alpine scour to full winter cover. */
  snowLine: [70, 1500],

  /* The chapters. `shear` is how far a band leans across the hill per metre
     down it: at zero the mountain is drawn in horizontal stripes, which is
     visible the moment you look sideways, and at much over one the bands stop
     reading as strata at all. Two octaves, so a band has an edge and a grain
     rather than being one smooth swell. */
  band: { freq: 0.0016, shear: 0.62, seed: 37 },

  /* Relief, in metres above the run's own plane, over which each of the three
     things it decides comes on. `crest` is the corridor's own swells, `scour`
     is the lip and the wall, `drift` is the hollows — and note that drift runs
     downwards, because a hollow is negative relief. */
  crest: [1.6, 7.0],
  scour: [3, 17],
  drift: [-6, -0.8],

  /* The bearing the sun spends its day around: `weather.js` swings its
     azimuth 1.15 ± 0.8 radians, so this is sin and −cos of the middle of that
     swing. Not normalised beyond what those two already are. */
  sunX: 0.913,
  sunZ: -0.409,

  /* What each of them is worth against a cover of one. They are summed and
     then clamped, so the extremes genuinely reach bare rock and full cover
     rather than crowding towards the middle the way a product would. */
  base: 0.26,
  altitude: 0.46,
  bandWeight: 0.22,
  crestWeight: 0.17,
  scourWeight: 0.44,
  driftWeight: 0.16,
  aspectWeight: 0.24,
  shadeWeight: 0.10,
  groomed: 0.22,

  /* How much of the surface the groomer actually replaces, which is what the
     lift towards `groom` is scaled by.

     At one the piste comes off the weather axis completely and takes the
     groomed stop whole. Measured on the vertex colours that is a 36 per cent
     jump in luminance and two and a half times the contrast across the piste
     edge — correct in principle, and it reads as a painted stripe laid over
     the mountain rather than as part of it, because the ground either side has
     been through a winter and this has not been through anything at all.

     Seven tenths keeps the run unmistakably the brightest thing on the hill
     while leaving the last of what the weather did to it showing through: the
     altitude, the band it is crossing, the aspect it faces. The piste still
     goes bluer as the run climbs, which is the whole reason those terms exist,
     and it is still the piste. */
  groomLift: 0.70,

  /* Where snow lets go of a slope. `slip` is the steepness it starts and
     finishes letting go at with no cover at all, and `hold` is how much
     steeper it can be before letting go when the cover is full — so thin snow
     slides off ground that deep snow sits on quite happily, which is one term
     rather than two because it is one phenomenon. `thin` is the other way in:
     ground with nearly no cover shows stone however flat it is lying. */
  slip: [0.30, 0.86],
  hold: 0.46,
  thin: [0.30, 0.04],
  /* And where a face too steep to hold snow holds it anyway: in its
     hollows, which is where everything that sloughs off the ribs either side
     comes to rest. The lattice's own curvature, per metre, over which a
     hollow keeps its cover against the steepness or the scour that would
     strip it. */
  gully: [0.002, 0.024],

  /* Cover over which the snow goes from névé to deep cover. */
  pack: [0.22, 0.90],

  /* THE PALETTE. Snow first, coldest last.

     `deep` is soft winter cover: the brightest thing on the mountain and the
     least saturated, because a metre of new snow is mostly air and scatters
     out of the first millimetre of it.

     `ice` is what the wind leaves: névé, wind slab, the blue-white glaze on a
     scoured shoulder. Cyan rather than blue — ice absorbs the red end first
     and the green last, so the green channel sits nearer the blue than the
     red, and that is the difference between glacier and a grey with a hint.
     Only the wind's share of it, though: clear ice has a colour of its own
     where the shader finds it, and the two together painted whole hillsides
     turquoise.

     `shade` is snow lying in the mountain's own shadow, which is a deeper and
     slightly more violet blue than the ice is, because what is lighting it is
     the sky and the sky at this altitude is close to navy.

     `groom` is the piste, and it is the one stop that is above `deep` rather
     than below it. Every other surface on this hill is snow that something was
     done *to* — scoured, buried, blown into a crust — and the whole palette is
     an axis of how much. A groomed run is the opposite: it is snow that is
     maintained, tilled flat and fine-grained twice a day, and a flat
     fine-grained surface returns more of the light that hits it than a rough
     one does, because a rough one shadows itself. So the run is genuinely the
     brightest ground on the mountain, and now it is drawn that way.

     It is still not white, and it must not become white — the rule this
     palette is built on survives at #e4edf8, which is four per cent of value
     over `deep` and a shade less blue with it.

     KNOW WHAT THIS DOES AND WHAT IT DOES NOT. Measured on the vertex colours
     it doubles the contrast across the piste edge, from 0.12 to 0.25. Measured
     on the *screen*, with the sun up, it does nothing at all: the near ground
     already renders at about 223 of 255 and `GRADE.shoulder` has spent the top
     of the range, which is the same fact that made this palette come down a
     tenth in the first place — see the head of `SNOWPACK`. So the lift is
     worth having where the picture still has somewhere to go, which is thin
     cover, the mountain's own shadow, and night under the headlamp, and the
     thing that actually carries the piste edge in daylight is the geometry:
     `corridor.crown` and the crest-and-cavity shading its transition earns.

     Then two stones, and the point of there being two is that a single grey
     makes every cliff on the mountain the same cliff. `slate` is a cold
     blue-grey, `iron` a russet one — barely saturated, but enough that a rock
     band made of one does not look like a rock band made of the other. Both
     stay under the snow in value by a long way, because rock against snow is
     the strongest contrast on the hill and it does not need help. Each is a
     pair: the cleft and the ridge it catches the light on. */
  deep: '#d6e2f0',
  groom: '#e4edf8',
  ice: '#c2d1de',
  shade: '#a7bcd1',
  slate: ['#2c3646', '#7d8ba3'],
  iron: ['#443a41', '#948579'],
};

const { wander, route, corridor, wall, cliffs, knolls, zones, guide,
  ridges, rolls, moguls, chatter, warp, bulgeVary, character,
  chapters, sideHits, tors, pillows, crests } = TERRAIN;
const GRADE = TERRAIN.grade;
const SHADE = TERRAIN.shade;
/* The grade's integral is taken for every row context, and so for nearly
   every point query in the game, and half of its trigonometry was a
   constant: each wave's `amp / freq` and `cos(phase)` are fixed by the
   config. Taken once here, the sum is the same operations on the same
   values, bit for bit. */
const GRADE_TERMS = GRADE.waves.map((w) => ({
  freq: w.freq, phase: w.phase, scale: w.amp / w.freq, rest: Math.cos(w.phase),
}));

/* Which octave each column of a character profile belongs to. The profiles in
   the config are written as bare arrays because five aligned numbers under a
   header row is the only layout in which three of them can be *compared*,
   which is the whole point of there being three. */
const CH_RIDGES = 0;
const CH_ROLLS = 1;
const CH_MOGULS = 2;
const CH_CHATTER = 3;
const CH_KNOLLS = 4;

const TAU = Math.PI * 2;

/* The peak of s(u) = 2u·e^(−u²), which is the shape of the containment wall's
   own outward gradient — the profile is `height·(1 − e^(−u²))` and this is its
   derivative up to the constant. Dividing by the peak turns it into a plain
   0…1 answer to "how steep is the flank here", which is what the runnels ride
   so that their depth can never out-climb the mountain they are cut into. */
const WALL_STEEP_PEAK = Math.SQRT2 * Math.exp(-0.5);

const smoothstep = (a, b, t) => {
  const u = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
const smooth01 = (u) => u * u * (3 - 2 * u);
/* The same ease with its curvature continuous too, for blends along the run
   that move the walls. The snowpack reads the lattice's curvature, and
   `smooth01`'s second derivative jumps at both ends: every fork's four
   joins and every chapter's two creased the walls straight across, and the
   gully and rib thresholds drew each crease as a ruled line down the rock. */
const smoother01 = (u) => u * u * u * (u * (u * 6 - 15) + 10);
const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);

/* `Math.hypot`, written out for the mesh build, which normalises a normal or
   measures a slope at every vertex it touches — hundreds of thousands of
   times a build. V8 runs the built-in out of line and copies its arguments
   into a fresh array on every call; these are the operations that built-in
   performs (each magnitude scaled by the largest, Kahan-summed, rooted and
   scaled back), so on V8 they return the same bits, and on other engines
   they differ from the native one by at most the last place of a double —
   far below the float32 the mesh stores. */
function hypot2(a, b) {
  const x = Math.abs(a);
  const y = Math.abs(b);
  let max = 0;
  if (x > max) max = x;
  if (y > max) max = y;
  if (max === Infinity) return Infinity;
  if (a !== a || b !== b) return NaN;
  if (max === 0) return 0;
  let n = x / max;
  let sum = n * n;
  const comp = (sum - 0) - n * n;
  n = y / max;
  sum += n * n - comp;
  return Math.sqrt(sum) * max;
}
function hypot3(a, b, c) {
  const x = Math.abs(a);
  const y = Math.abs(b);
  const z = Math.abs(c);
  let max = 0;
  if (x > max) max = x;
  if (y > max) max = y;
  if (z > max) max = z;
  if (max === Infinity) return Infinity;
  if (a !== a || b !== b || c !== c) return NaN;
  if (max === 0) return 0;
  let n = x / max;
  let sum = n * n;
  let comp = (sum - 0) - n * n;
  n = y / max;
  const s = n * n - comp;
  const pre = sum + s;
  comp = (pre - sum) - s;
  sum = pre;
  n = z / max;
  sum += n * n - comp;
  return Math.sqrt(sum) * max;
}

/* Value noise along a line. The band field is its only caller and it wants a
   field that varies down one axis, so `noise2` would be paying for four hashed
   lattice corners to interpolate between two — and this runs twice per vertex
   over sixteen thousand vertices every time the mesh re-anchors, which is
   several times a second. Half the hashes is worth a function. */
function noise1(u, seed) {
  const i = Math.floor(u);
  const f = u - i;
  const a = hash2(i, 0, seed);
  const b = hash2(i + 1, 0, seed);
  return a + (b - a) * smooth01(f);
}

const CLIFF_SPAN = cliffs.fall + cliffs.runout;

/* Past this row offset from the anchor the haze has closed completely, in
   every weather the game has: `RENDER.fogFar` is 560 m on the clearest day and
   a storm only ever pulls the curtain closer. The fifty-metre margin covers
   the camera trailing the anchor point. Rows out there keep their exact
   heights and their central-difference normals — the silhouette against the
   sky is the one thing fog does not hide — but every material decision made
   below is invisible by construction, so those rows do not pay for one. */
const FOG_ROW_SKIP = RENDER.fogFar + 50;
const FOG_SKIP_SQ = FOG_ROW_SKIP * FOG_ROW_SKIP;

/* ==========================================================================
   The route
   ========================================================================== */

/* The mid-line: where the run would be if it never split. */
export function wanderAt(z) {
  let x = doglegAt(z);
  for (let i = 0; i < wander.length; i++) x += Math.sin(z * wander[i].freq) * wander[i].amp;
  return x;
}

/* How far a stretch of the run stands to one side: see `dogleg` in config.
   The first two stand where the run always has, so the top is unmoved. */
const dogleg = TERRAIN.dogleg;
const DOGLEG_CACHE = [0, 1].map(() => ({ seed: NaN, k: -1, x: 0 }));
function doglegOf(k) {
  const seed = getWorldSeed();
  const e = DOGLEG_CACHE[k & 1];
  if (e.k === k && e.seed === seed) return e.x;
  e.k = k;
  e.seed = seed;
  e.x = k < 2 || hash2(k, 4111, 47) > dogleg.chance ? 0
    : (k & 1 ? -1 : 1) * dogleg.reach * (0.6 + 0.4 * hash2(k, 4113, 47));
  return e.x;
}
// The curvature the easing adds, for the row that banks the piste by it
let doglegCurve = 0;
function doglegAt(z) {
  const d = Math.max(0, -z);
  const k = Math.floor(d / dogleg.period);
  const from = doglegOf(k);
  const t = (d - (k + 1) * dogleg.period) / dogleg.ease + 1;
  doglegCurve = 0;
  if (t <= 0) return from;
  const step = doglegOf(k + 1) - from;
  doglegCurve = step * t * (t * (t * 120 - 180) + 60) / (dogleg.ease * dogleg.ease);
  return from + step * smoother01(t);
}

/* Metres the ground stands above the plain grade at z, and how much flatter
   that makes it there: see `terrace` in config. */
const terrace = TERRAIN.terrace;
const TERRACE_CACHE = [0, 1].map(() => ({ seed: NaN, k: -1, drop: 0 }));
function terraceOf(k) {
  const seed = getWorldSeed();
  const e = TERRACE_CACHE[k & 1];
  if (e.k === k && e.seed === seed) return e.drop;
  e.k = k;
  e.seed = seed;
  e.drop = 0;
  // Not in the first three, which are the top of every run
  if (k >= 3 && hash2(k, 5209, 48) < terrace.chance) {
    const room = clamp01((plainGradeAt(-(k + 0.4) * terrace.period) - terrace.from) / (terrace.full - terrace.from))
      * clamp01((terrace.over - plainGradeAt(-(k + 1 - terrace.wall / 2) * terrace.period)) / terrace.ease);
    e.drop = room * (terrace.drop[0] + (terrace.drop[1] - terrace.drop[0]) * hash2(k, 5211, 48));
  }
  return e.drop;
}
let terraceGrade = 0;
function terraceAt(z) {
  const d = Math.max(0, -z);
  const k = Math.floor(d / terrace.period);
  const drop = terraceOf(k);
  terraceGrade = 0;
  if (!drop) return 0;
  const u = d / terrace.period - k;
  const shelf = 1 - terrace.wall;
  const t = u < shelf ? u / shelf : (1 - u) / terrace.wall;
  const len = terrace.period * (u < shelf ? shelf : -terrace.wall);
  // 30t²(1 − t)², the slope of `smoother01`
  terraceGrade = -drop * 30 * t * t * (1 - t) * (1 - t) / len;
  return drop * smoother01(t);
}

/* A grand fork: three or four ways over two fork windows' worth of hill.
   Answers 3 or 4 for the pair of windows that holds one, and 0 for a pair
   that keeps its ordinary forks of two. The first pair always does, so the
   top of every run is the piste it has always been. */
function grandWays(pair) {
  return pair < 1 ? 0 : grandOf(pair).n;
}

/* Everything about a pair's grand fork that its hashes decide, remembered:
   the rider's row, the mesh's rows and every prop and rider that asks where
   the ways are all ask about the same one or two pairs, many times a frame. */
const GRAND_CACHE = [0, 1].map(() => ({
  seed: NaN, pair: -1, n: 0, top: 0, twice: 1, sidePhase: [0, 0], ownPhase: [0, 0, 0, 0],
}));
function grandOf(pair) {
  const seed = getWorldSeed();
  const e = GRAND_CACHE[pair & 1];
  if (e.pair === pair && e.seed === seed) return e;
  e.pair = pair;
  e.seed = seed;
  const r = hash2(pair, 6143, 44);
  e.n = r < route.grand[0] ? 3 : r < route.grand[1] ? 4 : 0;
  const window = route.period * 2;
  e.top = -(pair * window) - (window - route.grandSpan) * hash2(pair, 991, 46);
  // Which side parts a second time, when only one does
  e.twice = hash2(pair, 3307, 45) < 0.5 ? -1 : 1;
  e.sidePhase[0] = TAU * hash2(pair, 7, 45);
  e.sidePhase[1] = TAU * hash2(pair, 9, 45);
  for (let i = 0; i < 4; i++) e.ownPhase[i] = TAU * hash2(pair, i, 45);
  return e;
}

/* How far through its grand fork z is, 0 at the top to 1 where it has closed. */
function grandT(pair, z) {
  return (grandOf(pair).top - z) / route.grandSpan;
}

/* Half the separation between the two branches, and zero wherever the run is
   whole. A fork gets one window per `period` metres of hill, takes it four
   times in five, and opens and closes over the first and last two fifths
   of the window it occupies — so from inside, a fork is a piste that widens,
   grows an island, and closes again. A grand fork answers with its first
   parting on the same scale: `route.split` when that is fully open. */
function forkSplit(z) {
  const b = Math.floor(-z / route.period);
  if (b < 0) return 0;
  // Wider than the 0.32 the cubic used, because the quintic is steeper in
  // the middle: at 0.4 the branches part no faster than they did.
  let edge = 0.4;
  let t;
  if (grandWays(b >> 1)) {
    t = grandT(b >> 1, z);
    edge = route.second[0];
  } else {
    if (hash2(b, 7717, 41) > route.chance) return 0;
    const top = -(b * route.period) - (route.period - route.span) * hash2(b, 991, 42);
    t = (top - z) / route.span;
  }
  if (t <= 0 || t >= 1) return 0;
  const k = t < edge ? t / edge : t > 1 - edge ? (1 - t) / edge : 1;
  return route.split * smoother01(k);
}

/* One number per fork for its hashes: an ordinary fork keeps its window's,
   and a grand fork takes a negative one, which no window has. */
function forkId(z) {
  const b = Math.floor(-z / route.period);
  return grandWays(b >> 1) ? -(b >> 1) : b;
}

/* Which of a fork's ways the course takes — one decision per fork, so the
   racing line never hops ways inside one. */
function courseWay(id, n) {
  return Math.min(n - 1, Math.floor(hash2(id, 5501, 53) * n));
}

/* The centre of every way at z, left to right, and how many there are: one
   wherever the run is whole. `s` is `forkSplit(z)`.

   An ordinary fork parts in two, symmetrically, as it always has. A grand
   fork parts in two as well, further, and then one of those ways (for three)
   or both (for four) parts again lower down and closes again sooner, so a
   rider chooses twice and no way leaves the fall line faster than a rider
   can turn. Each way also sways on its own phase, so they go off in
   different directions instead of as parallel lanes; the sway rides the
   square of the opening, so the ways still meet on one line and one heading,
   and it is far smaller than their spacing, so they never cross. */
function waysFrom(z, mid, s, out) {
  if (s <= 0) {
    out[0] = mid;
    return 1;
  }
  const pair = Math.floor(-z / route.period) >> 1;
  const n = grandWays(pair);
  if (!n) {
    out[0] = mid - s;
    out[1] = mid + s;
    return 2;
  }
  const open = s / route.split;
  const t = grandT(pair, z);
  const second = smoother01(clamp01((Math.min(t, 1 - t) - route.second[0])
    / (route.second[1] - route.second[0]))) * route.grandSecond;
  const first = open * route.grandFirst;
  waySecond = second / route.grandSecond;
  if (n === 4) {
    out[0] = -first - second;
    out[1] = -first + second;
    out[2] = first - second;
    out[3] = first + second;
    waySide[0] = waySide[1] = -1;
    waySide[2] = waySide[3] = 1;
    wayTwin[0] = wayTwin[2] = -1;
    wayTwin[1] = wayTwin[3] = 1;
  } else {
    // The lone way stands a little closer in than the side that parts twice
    const side = grandOf(pair).twice;
    const lone = -side * first * route.grandLone;
    const pairA = side * first - second;
    const pairB = side * first + second;
    const l = side > 0 ? 0 : 2;
    const a = side > 0 ? 1 : 0;
    out[l] = lone;
    out[a] = pairA;
    out[a + 1] = pairB;
    waySide[l] = -side;
    waySide[a] = waySide[a + 1] = side;
    wayTwin[l] = 0;
    wayTwin[a] = -1;
    wayTwin[a + 1] = 1;
  }
  /* Two ways that have not parted yet sway as one: each way's own sway
     arrives with its second parting, and until then it rides its side's. */
  const grand = grandOf(pair);
  for (let i = 0; i < n; i++) {
    out[i] += mid + route.sway * (
      open * open * Math.sin(z * route.swayFreq + grand.sidePhase[waySide[i] > 0 ? 1 : 0])
      + waySecond * Math.sin(z * route.swayFreq * 1.3 + grand.ownPhase[i]));
  }
  return n;
}
const wayScratch = [0, 0, 0, 0];
/* What `waysFrom` last worked out about a grand fork's ways: which side of
   the first parting each is on, which of a pair that parts a second time
   (0 for a lone way), and how far open the second parting is, 0 to 1. */
const waySide = [0, 0, 0, 0];
const wayTwin = [0, 0, 0, 0];
let waySecond = 0;

function nearestWay(x, ways, n) {
  let best = ways[0];
  for (let i = 1; i < n; i++) {
    if (Math.abs(x - ways[i]) < Math.abs(x - best)) best = ways[i];
  }
  return best;
}

/* ==========================================================================
   The chapters — the massif cycle. See TERRAIN.chapters in the config.

   Each profile is a set of multipliers over generators that already exist,
   so a chapter can only re-weigh the mountain, never invent a new failure
   mode: the slope budget, the containment guarantee and the collision
   normals all survive because every term they protect is scaled, not
   replaced. Everything is keyed off block index and world seed alone —
   the same purity rule the forks, gates, cliffs and knolls follow — so a
   chapter stands exactly where it stood however the run is re-entered.

   `oct` is per octave channel: ridges, rolls, moguls, chatter, knolls.
   `icy`/`cover` bias the snowpack (blue scoured hardpack vs deep fill),
   `trees` is read by the props' treeline, and `cliffs` gates the drop
   generator. `tors`, `pillows` and `crest` weigh the three landforms in
   TERRAIN — outcrops, powder pillows and the walls' arêtes. The opening block is always the forest vale, so the first
   minute of every run reads as the familiar treelined piste before the
   range starts turning. */
const CHAPTERS = [
  { name: 'glacier shelf', corridor: 1.30, lip: 0.74, wallH: 0.86, wallW: 2.30,
    powder: 0.62, rock: 1.35, oct: [0.85, 0.72, 0.45, 0.78, 0.70],
    icy: 0.72, cover: -0.20, trees: 0.15, cliffs: 1.35,
    tors: 0.75, pillows: 0.30, crest: 1.25 },
  { name: 'walled couloir', corridor: 0.88, lip: 1.15, wallH: 1.22, wallW: 1.45,
    powder: 0.72, rock: 1.28, oct: [1.12, 1.18, 0.85, 1.10, 0.85],
    icy: 0.28, cover: -0.05, trees: 0.40, cliffs: 1.5,
    tors: 1.35, pillows: 0.55, crest: 1.40 },
  { name: 'forest vale', corridor: 1.00, lip: 0.85, wallH: 0.70, wallW: 2.50,
    powder: 1.16, rock: 0.66, oct: [0.85, 1.00, 1.15, 1.00, 1.10],
    icy: 0.03, cover: 0.15, trees: 1.45, cliffs: 0.55,
    tors: 0.40, pillows: 0.85, crest: 0.55 },
  { name: 'powder bowls', corridor: 1.22, lip: 0.80, wallH: 0.82, wallW: 2.80,
    powder: 1.38, rock: 0.88, oct: [1.22, 1.15, 1.32, 0.85, 1.40],
    icy: 0.08, cover: 0.22, trees: 0.72, cliffs: 0.85,
    tors: 0.65, pillows: 1.60, crest: 0.85 },
  { name: 'wind crest', corridor: 0.96, lip: 1.00, wallH: 1.05, wallW: 1.90,
    powder: 0.85, rock: 1.14, oct: [1.32, 0.88, 0.62, 1.28, 1.00],
    icy: 0.40, cover: -0.12, trees: 0.48, cliffs: 1.1,
    tors: 1.40, pillows: 0.60, crest: 1.30 },
];

/* The resolved chapter walk, memoised per seed.

   The old dedupe compared this block's raw pick against the previous
   block's RAW pick — but the previous block may itself have been remapped
   by the same rule, and when its remap landed on this block's raw pick the
   test passed and the same cirque ran twice in a row anyway. "Resolved
   index" is inherently sequential (each depends on the one before), so it
   is walked once from the vale and cached; the walk is a handful of hashes
   per block, still a pure function of block index and world seed, and a
   re-entered run replays it identically. */
const chapterWalk = { seed: NaN, resolved: [2] };

function chapterIndexAt(b) {
  if (b <= 0) return 2; // the vale, always, for the opening
  // `hash2` reads the world seed globally, so the cache keys on that —
  // the same key `chapterTraitsAt`'s memo already uses.
  const worldSeed = getWorldSeed();
  if (chapterWalk.seed !== worldSeed) {
    chapterWalk.seed = worldSeed;
    chapterWalk.resolved.length = 1;
  }
  const resolved = chapterWalk.resolved;
  for (let k = resolved.length; k <= b; k++) {
    const pick = Math.floor(hash2(k, chapters.seed, 91) * CHAPTERS.length)
      % CHAPTERS.length;
    resolved[k] = pick !== resolved[k - 1] ? pick
      // Never the same cirque twice in a row: variety is the whole point.
      // The offset stays in [1, N-2], so the remap can land anywhere but
      // where it started — which is the previous block's chapter.
      : (pick + 1 + Math.floor(hash2(k, chapters.seed, 93) * (CHAPTERS.length - 2)))
        % CHAPTERS.length;
  }
  return resolved[b];
}

const chapterScratch = {
  z: NaN, seed: NaN, name: '', corridor: 1, lip: 1, wallH: 1, wallW: 1,
  powder: 1, rock: 1, oct: [1, 1, 1, 1, 1], icy: 0, cover: 0,
  trees: 1, cliffs: 1, tors: 1, pillows: 1, crest: 1,
  flatBlock: NaN, flatSeed: NaN,
};

/* The blended profile at z. One shared scratch, memoised on (z, seed):
   every caller inside one row — the corridor, the bands, the row context,
   the material — asks about the same z and pays for one blend. Callers
   must copy out anything they hold past their own call. */
function chapterTraitsAt(z) {
  const seed = getWorldSeed();
  const out = chapterScratch;
  if (out.z === z && out.seed === seed) return out;
  out.z = z;
  out.seed = seed;
  const p = -z / chapters.period;
  const b = Math.floor(p);
  const f = p - b;
  const span = chapters.edge / chapters.period;
  const t = smoother01(clamp01((f - (1 - span)) / span));
  /* Away from a chapter's edge the blend weight is exactly zero, and then
     nothing below depends on z: every row and point query in the same
     chapter interior as the last one blends the same two chapters by the
     same zero. Most of the run is interior, so the scratch already holds
     the answer and only its key moves. */
  if (t === 0 && out.flatBlock === b && out.flatSeed === seed) return out;
  out.flatBlock = t === 0 ? b : NaN;
  out.flatSeed = seed;
  const cur = CHAPTERS[chapterIndexAt(b)];
  const nxt = CHAPTERS[chapterIndexAt(b + 1)];
  out.name = t < 0.5 ? cur.name : nxt.name;
  out.corridor = cur.corridor + (nxt.corridor - cur.corridor) * t;
  out.lip = cur.lip + (nxt.lip - cur.lip) * t;
  out.wallH = cur.wallH + (nxt.wallH - cur.wallH) * t;
  out.wallW = cur.wallW + (nxt.wallW - cur.wallW) * t;
  out.powder = cur.powder + (nxt.powder - cur.powder) * t;
  out.rock = cur.rock + (nxt.rock - cur.rock) * t;
  for (let i = 0; i < 5; i++) out.oct[i] = cur.oct[i] + (nxt.oct[i] - cur.oct[i]) * t;
  out.icy = cur.icy + (nxt.icy - cur.icy) * t;
  out.cover = cur.cover + (nxt.cover - cur.cover) * t;
  out.trees = cur.trees + (nxt.trees - cur.trees) * t;
  out.cliffs = cur.cliffs + (nxt.cliffs - cur.cliffs) * t;
  out.tors = cur.tors + (nxt.tors - cur.tors) * t;
  out.pillows = cur.pillows + (nxt.pillows - cur.pillows) * t;
  out.crest = cur.crest + (nxt.crest - cur.crest) * t;
  return out;
}

/* For the props: how much of a treeline this stretch of the range keeps. */
export function chapterTreesAt(z) {
  return chapterTraitsAt(z).trees;
}

/* For the HUD and the debugger: where the run is. */
export function chapterNameAt(z) {
  return chapterTraitsAt(z).name;
}

/* The groomed half-width, which breathes on a long sine — and with the
   chapter: a glacier shelf is a boulevard, a couloir is a corridor you
   thread. Scaled here, at the single definition, so the height field, the
   colour pass, the props' verge, the huts and the rider's stall rule all
   agree about where the groomed edge is. */
export function corridorHalfAt(z) {
  return (corridor.half + corridor.vary * Math.sin(z * corridor.freq))
    * chapterTraitsAt(z).corridor;
}

/* The two shoulder bands past the groomed edge — ungroomed snow, then the
   rocky ground — as row facts. One definition, used by the height field,
   the colour pass, the surface materials, the props and the cable car, so
   none of them can disagree about where the powder ends and the talus
   starts. */
export function bandWidthsAt(z, out = [0, 0]) {
  const tr = chapterTraitsAt(z);
  out[0] = (zones.powder[0] + (zones.powder[1] - zones.powder[0])
    * (0.5 + 0.5 * snoise2(z * zones.freq, 5.1, 173))) * tr.powder;
  out[1] = (zones.rock[0] + (zones.rock[1] - zones.rock[0])
    * (0.5 + 0.5 * snoise2(z * zones.freq, -3.7, 179))) * tr.rock;
  return out;
}

/* Everything the cable car needs to hang itself over the rocky band: the
   groomed edge, and where the band it flies above begins and ends. */
export function rockBandAt(z, out = {}) {
  const w = bandWidthsAt(z, rockBandScratch);
  out.half = corridorHalfAt(z);
  out.powder = w[0];
  out.rock = w[1];
  return out;
}
const rockBandScratch = [0, 0];

/* ==========================================================================
   The guide — the racing line, and the groomed ribbon that follows it.

   Gates stand on a fixed rhythm down the mountain: one per `guide.every`
   metres, jittered inside its own slot, everything about it hashed off the
   slot index alone so a gate stands in the same place however the terrain
   around it is rebuilt, restarted or re-entered. The guide line is the
   smooth curve through those gates — flat through each gate, swinging
   between them — and the groomer drives exactly that line: glass corduroy
   `guide.tol` metres to either side, regular snow across the rest of the
   corridor. Height field, colour pass, surface materials and the props all
   read the same slots, so the ribbon the rider sees is the line the gates
   score.
   ========================================================================== */

function gateSlotZ(k) {
  // 0.25..0.75 into the slot: adjacent gates can never stand closer than
  // half a slot — a cadence, not a cluster.
  return -(k + 0.25 + 0.50 * hash2(k, 61, 47)) * guide.every;
}

/* The course's own centre: the piste centre, taking whichever branch the
   fork window's hash chose — one decision per window, so the line never
   hops branches mid-fork. Continuous by construction, because the split
   itself opens and closes smoothly and the side holds while it does. */
function courseCentreAt(z) {
  return courseCentreFrom(z, wanderAt(z), forkSplit(z));
}

// The same, from a mid-line and split the caller has already worked out.
function courseCentreFrom(z, mid, s) {
  if (s <= 0) return mid;
  const n = waysFrom(z, mid, s, wayScratch);
  return wayScratch[courseWay(forkId(z), n)];
}

/* Remembered per slot, as the side hits are: every row asks for the gates
   either side of it, and each answer is a chapter blend at the gate's own z —
   a pure function of slot and seed that was being re-blended for every row. */
const SLOT_CACHE = [0, 1, 2, 3].map(() => ({ seed: NaN, k: -1, off: 0 }));

function gateSlotOff(k) {
  const seed = getWorldSeed();
  const e = SLOT_CACHE[k & 3];
  if (e.k === k && e.seed === seed) return e.off;
  const z = gateSlotZ(k);
  // Capped so consecutive gates never ask for more than a carveable swing.
  const drift = Math.min(16, Math.max(0, corridorHalfAt(z) - guide.margin));
  e.k = k;
  e.seed = seed;
  e.off = (hash2(k, 397, 11) * 2 - 1) * drift;
  return e.off;
}

function gateSlotX(k) {
  return courseCentreAt(gateSlotZ(k)) + gateSlotOff(k);
}

/* The line itself, at any z. The course centre is evaluated *here*, not at
   the bracketing gates — so through bends and forks the line sweeps with
   the same geometry the corridor does, and only the gate-to-gate offset is
   eased between slots: flat through every gate, swinging between them.
   Slot zero is a virtual gate on the centre line, which keeps the line
   defined from the start hut to the first panel. */
export function guideAt(z) {
  return guideFrom(z, courseCentreAt(z));
}

/* The line about a course centre the caller already has. The row context
   works out the mid-line and the split for itself, and asking `guideAt`
   there evaluated both a second time for every row and every point query. */
function guideFrom(z, centre) {
  let k = Math.max(0, Math.floor(-z / guide.every));
  let zA = k === 0 ? -0.25 * guide.every : gateSlotZ(k);
  if (z > zA) {
    if (k === 0) return centre;
    k -= 1;
    zA = k === 0 ? -0.25 * guide.every : gateSlotZ(k);
  }
  const zB = gateSlotZ(k + 1);
  const t = smooth01(clamp01((zA - z) / (zA - zB)));
  const offA = k === 0 ? 0 : gateSlotOff(k);
  return centre + offA + (gateSlotOff(k + 1) - offA) * t;
}

/* Every gate slot inside [zLo, zHi), for whoever plants the poles. */
export function gateSlotsIn(zLo, zHi, out = []) {
  out.length = 0;
  const kLo = Math.max(1, Math.floor(-zHi / guide.every));
  const kHi = Math.max(1, Math.floor(-zLo / guide.every) + 1);
  for (let k = kLo; k <= kHi; k++) {
    const z = gateSlotZ(k);
    if (z < zLo || z >= zHi) continue;
    out.push({ k, z, x: gateSlotX(k) });
  }
  return out;
}

/* Optional side hits beside the groomed ribbon.

   Each seeded gate slot can carry a rounded roller, a drift, or a wind lip.
   Cubic faces vary the crown slope; a matching Hermite lee keeps the join
   smooth. The face's steepest derivative sets its length, and normalization
   bounds the true maximum height, including the crown's slight overshoot.

   Width, shoulder shape, lateral sweep and taper vary the footprint. These
   are cached per feature and resolved once per terrain row, so height queries
   need no additional noise samples. The ribbon mask remains exactly zero on
   the racing line, while placement leaves the crest inside the corridor.
   Takeoff still follows the actual surface tangent and incoming momentum. */

const SIDE_HIT_SHAPES = ['roller', 'drift', 'windlip'];
const SIDE_HIT_CACHE = [0, 1, 2, 3].map(() => ({
  seed: NaN, k: -1, on: false, zc: 0, x: 0, rx: 1, h: 0, face: 1, lee: 1, side: 1,
  shape: 'drift', crownSlope: 2, normalization: 1, shoulder: 0, sweep: 0, taper: 0,
}));

/* The halfpipes, as config's `TERRAIN.pipe` describes them. Both ends hang on
   gates, so the slot decides everything about one, and the longest stretch in a
   block that will take a pipe is the block's. */
const PIPE = TERRAIN.pipe;
const PIPE_R = PIPE.height / (1 - Math.cos(PIPE.angle));
/** Metres off the racing line to the lip, and to the foot of the back slope. */
export const PIPE_LIP = PIPE.floor + PIPE_R * Math.sin(PIPE.angle);
const PIPE_FOOT = PIPE_LIP + PIPE.deck + PIPE.back;
const PIPE_CACHE = [0, 1].map(() => ({ seed: NaN, block: -1, k: -1, z0: 0, z1: 0 }));

function isKickerSlot(k) {
  const { every } = sideHits.kicker;
  return k % every === Math.floor(hash2(Math.floor(k / every), sideHits.seed, 114) * every);
}

function pipeFits(k, z0, z1) {
  // …and nobody flies into one off the slot above
  if (k < PIPE.from || isKickerSlot(k) || isKickerSlot(k - 1)) return false;
  for (let i = 0; i <= 8; i++) {
    const z = z0 + (z1 - z0) * i / 8;
    if (forkSplit(z) > 0) return false;
    if (Math.abs(guideAt(z) - wanderAt(z)) + PIPE.edge > corridorHalfAt(z)) return false;
  }
  return true;
}

function pipeInBlock(block) {
  const seed = getWorldSeed();
  const e = PIPE_CACHE[block & 1];
  if (e.block === block && e.seed === seed) return e;
  e.block = block;
  e.seed = seed;
  e.k = -1;
  let longest = PIPE.length;
  for (let k = block * PIPE.every; k < (block + 1) * PIPE.every; k++) {
    const z0 = gateSlotZ(k) - PIPE.margin[0];
    const z1 = gateSlotZ(k + 1) + PIPE.margin[1];
    if (z0 - z1 < longest || !pipeFits(k, z0, z1)) continue;
    longest = z0 - z1;
    e.k = k;
    e.z0 = z0;
    e.z1 = z1;
  }
  return e;
}

function isPipeSlot(k) {
  return k >= PIPE.from && pipeInBlock(Math.floor(k / PIPE.every)).k === k;
}

/* How much of the pipe's walls stand at `z`, none to all. */
let pipeSlot = -1;   // whose they are
function pipeShareAt(z) {
  // A pipe hangs below its gate, so its slot is this row's or the one above
  const kz = Math.floor(-z / guide.every);
  for (let k = kz; k >= kz - 1 && k >= PIPE.from; k--) {
    if (!isPipeSlot(k)) continue;
    const e = pipeInBlock(Math.floor(k / PIPE.every));
    if (z >= e.z0 || z <= e.z1) continue;
    pipeSlot = k;
    return smooth01(Math.min(1, (e.z0 - z) / PIPE.rampIn))
      * smooth01(Math.min(1, (z - e.z1) / PIPE.rampOut));
  }
  return 0;
}

/* The wall's height `u` metres off the line, for a whole pipe. */
function pipeWall(u) {
  if (u <= PIPE.floor) return 0;
  if (u < PIPE_LIP) return PIPE_R - Math.sqrt(PIPE_R * PIPE_R - (u - PIPE.floor) ** 2);
  const past = u - PIPE_LIP - PIPE.deck;
  return past <= 0 ? PIPE.height : PIPE.height * (1 - smooth01(Math.min(1, past / PIPE.back)));
}

/* The halfpipe round (x, z), or null: how much of it stands there, how far off
   the line that is and to which side, which way the line runs, and which pipe
   it is. One record, reused. */
const pipeHere = { share: 0, off: 0, side: 1, run: 0, slot: 0 };
export function pipeAt(x, z) {
  const share = pipeShareAt(z);
  if (share <= 0) return null;
  const across = x - guideAt(z);
  pipeHere.share = share;
  pipeHere.off = Math.abs(across);
  pipeHere.side = across < 0 ? -1 : 1;
  pipeHere.run = guideAt(z - 1) - guideAt(z);
  pipeHere.slot = pipeSlot;
  return pipeHere;
}

/* Every halfpipe any part of which lies inside [zLo, zHi). */
export function pipesIn(zLo, zHi, out = []) {
  out.length = 0;
  const every = guide.every * PIPE.every;
  const bLo = Math.max(0, Math.floor(-zHi / every) - 1);
  for (let b = bLo; b <= Math.floor(-zLo / every); b++) {
    const e = pipeInBlock(b);
    if (e.k >= 0 && e.z1 < zHi && e.z0 >= zLo) out.push({ k: e.k, z0: e.z0, z1: e.z1 });
  }
  return out;
}

/* The built kicker in slot `k`, written over `e`, if this is its block's slot
   and the hill below has room to land. */
function kickerIn(k, zc, line, first, e) {
  const S = sideHits;
  const K = S.kicker;
  const block = Math.floor(k / K.every);
  if (k % K.every !== Math.floor(hash2(block, S.seed, 114) * K.every)) return false;
  const off = guide.tol + S.clear * K.halfWidth;
  for (const side of [first, -first]) {
    const x = line + side * off;
    const over = (z) => Math.abs(x - nearestCenter(x, z)) - corridorHalfAt(z);
    if (over(zc) + S.inside * K.halfWidth > 0) continue;
    if (K.clearAhead.some((d) => over(zc - d) > -3)) continue;
    const h = K.rise[0] + (K.rise[1] - K.rise[0]) * hash2(k, S.seed, 106);
    shapeHit(e, h, K.lip, K.crownSlope, K.lee);
    e.zc = zc;
    e.x = x;
    e.rx = K.halfWidth;
    e.shape = 'kicker';
    // Squared off: full height across the middle, falling away at the sides
    e.shoulder = -0.9;
    e.sweep = 0;
    e.taper = 0;
    e.side = side;
    return true;
  }
  return false;
}

/* The lengths that keep a hit's steepest face at `lip` and its true maximum,
   the rounded crown included, at `h`. */
function shapeHit(e, h, lip, m, leeRatio) {
  const r = m * leeRatio, t = r / (6 + 3 * r);
  const peak = 2 * t * t * t - 3 * t * t + 1 + r * (t * t * t - 2 * t * t + t);
  const maxDerivative = m >= 1.5 ? m : (3 - m) * (3 - m) / (3 * (2 - m));
  e.h = h;
  e.crownSlope = m;
  e.normalization = 1 / peak;
  e.face = maxDerivative * h * e.normalization / lip;
  e.lee = e.face * leeRatio;
}

function sideHitFor(k) {
  const seed = getWorldSeed();
  const e = SIDE_HIT_CACHE[k & 3];
  if (e.k === k && e.seed === seed) return e.on ? e : null;
  e.k = k;
  e.seed = seed;
  e.on = false;
  const S = sideHits;
  if (k < S.from || S.chance < 0 || isPipeSlot(k)) return null;
  const zA = gateSlotZ(k);
  const zB = gateSlotZ(k + 1);
  const zc = zA + (zB - zA) * (S.between[0]
    + (S.between[1] - S.between[0]) * hash2(k, S.seed, 102));
  const line = guideAt(zc);
  const centre = nearestCenter(line, zc);
  const half = corridorHalfAt(zc);
  const wantR = S.halfWidth[0] + (S.halfWidth[1] - S.halfWidth[0]) * hash2(k, S.seed, 103);
  const wantOff = S.offset[0] + (S.offset[1] - S.offset[0]) * hash2(k, S.seed, 104);
  /* The roomier side of the line, when the line has been swung to one side
     of the corridor; either, by hash, when it runs down the middle. And
     never so far out that the crest's working middle leaves the groomed
     corridor: the trees begin a couple of metres past its edge, and a rider
     who takes a hit must land on the run, not in the forest. A couloir is
     narrow, so where the hashed hit does not fit it is tried narrower —
     which also brings it in towards the ribbon, since its offset is partly
     its own width — and on the other side, before the slot is given up. */
  const lean = line - centre;
  const first = Math.abs(lean) > 2 ? -Math.sign(lean)
    : (hash2(k, S.seed, 105) < 0.5 ? -1 : 1);
  if (kickerIn(k, zc, line, first, e)) {
    e.on = true;
    return e;
  }
  if (hash2(k, S.seed, 101) > S.chance) return null;
  let side = 0;
  let x = 0;
  let rx = 0;
  for (let attempt = 0; attempt < 4 && !side; attempt++) {
    const trySide = attempt < 2 ? first : -first;
    const tryR = attempt % 2 === 0 ? wantR : S.halfWidth[0] * 0.8;
    const off = guide.tol + Math.max(wantOff, S.clear * tryR);
    const tryX = line + trySide * off;
    if (Math.abs(tryX - centre) + S.inside * tryR <= half) {
      side = trySide;
      x = tryX;
      rx = tryR;
    }
  }
  if (!side) return null;
  const h = S.rise[0] + (S.rise[1] - S.rise[0]) * hash2(k, S.seed, 106);
  const lip = S.lip[0] + (S.lip[1] - S.lip[0]) * hash2(k, S.seed, 107);
  const kind = Math.min(2, Math.floor(hash2(k, S.seed, 108) * 3));
  const range = S.crownSlope[kind];
  const m = range[0] + (range[1] - range[0]) * hash2(k, S.seed, 109);
  const leeRatio = S.lee[0] + (S.lee[1] - S.lee[0]) * hash2(k, S.seed, 110);
  shapeHit(e, h, lip, m, leeRatio);
  e.zc = zc;
  e.x = x;
  e.rx = rx;
  e.shape = SIDE_HIT_SHAPES[kind];
  e.shoulder = S.shoulder[0] + (S.shoulder[1] - S.shoulder[0]) * hash2(k, S.seed, 111);
  e.sweep = (hash2(k, S.seed, 112) * 2 - 1) * S.sweep;
  e.taper = (hash2(k, S.seed, 113) * 2 - 1) * S.taper;
  e.side = side;
  e.on = true;
  return e;
}

/* The along-slope profile of a hit, as a share of its height. `s` is metres
   past the crest down the fall line: the face below zero, the lee above. */
function sideHitProfile(hit, s) {
  if (s <= -hit.face || s >= hit.lee) return 0;
  if (s <= 0) {
    const u = 1 + s / hit.face;
    return u * u * ((3 - hit.crownSlope) + (hit.crownSlope - 2) * u);
  }
  /* Cubic Hermite from (crest, height 1, the face's slope) to (end of the
     lee, 0, flat): slope-continuous at both ends, so the normals never see
     a crease, and never below zero on the way down. */
  const t = s / hit.lee;
  const r = hit.crownSlope * hit.lee / hit.face;
  return 2 * t * t * t - 3 * t * t + 1 + r * (t * t * t - 2 * t * t + t);
}

/* Every side hit whose crest lies inside [zLo, zHi), for whoever marks them
   (the waymarks in props.js) and for the checks. */
export function sideHitsIn(zLo, zHi, out = []) {
  out.length = 0;
  const kLo = Math.max(sideHits.from, Math.floor(-zHi / guide.every) - 2);
  const kHi = Math.floor(-zLo / guide.every) + 1;
  for (let k = kLo; k <= kHi; k++) {
    const hit = sideHitFor(k);
    if (!hit || hit.zc < zLo || hit.zc >= zHi) continue;
    out.push({
      k, z: hit.zc, x: hit.x, halfWidth: hit.rx, height: hit.h,
      face: hit.face, lee: hit.lee, side: hit.side,
      shape: hit.shape, crownSlope: hit.crownSlope, shoulder: hit.shoulder,
      sweep: hit.sweep, taper: hit.taper,
    });
  }
  return out;
}

/* Where the middle of the piste is. When the run has forked there are several,
   and this is the line between them — an island, or the middle way of three.
   Anything placing itself on rideable ground wants `nearestCenter`. */
export function pisteCenter(z) {
  return wanderAt(z);
}

export function centersAt(z, out = []) {
  const n = waysFrom(z, wanderAt(z), forkSplit(z), wayScratch);
  out[0] = wayScratch[0];
  out[1] = wayScratch[n - 1];
  return out;
}

/* The grand fork z is inside: where it opens, where it has closed and how
   many ways it has. Null anywhere else, an ordinary fork included. */
export function grandForkAt(z, out = {}) {
  const pair = Math.floor(-z / route.period) >> 1;
  const n = grandWays(pair);
  if (!n) return null;
  const top = grandOf(pair).top;
  if (z >= top || z <= top - route.grandSpan) return null;
  out.top = top;
  out.bottom = top - route.grandSpan;
  out.ways = n;
  return out;
}

/* Every way's centre at z, left to right: one entry where the run is whole,
   up to four through a fork. `centersAt` above is the outermost two. */
export function waysAt(z, out = []) {
  out.length = waysFrom(z, wanderAt(z), forkSplit(z), out);
  return out;
}

/* Where the groomed mountain stops.

   The quarterpipe transition is part of the run — it is the thing a rider
   commits speed to and gets thrown off — so the boundary is not the corridor's
   edge but the top of the lip, past which the containment wall begins. The lip
   is modulated along the hill by the same section noise `heightIn` uses, so
   this has to read it rather than assume the nominal width; otherwise the
   mellow-bank stretches would be judged out of bounds while a rider was still
   on ground the mesh is drawing as a ramp. */
export function lipEdgeAt(z) {
  const ctx = findRowContext(z);
  if (ctx) return ctx.half + ctx.powderW + ctx.rockW + ctx.lipW;
  const vary = 1 + wall.lipVary * snoise2(z * wall.lipFreq, 0, 23);
  const w = bandWidthsAt(z, lipEdgeScratch);
  return corridorHalfAt(z) + w[0] + w[1] + wall.lipWidth * vary;
}
const lipEdgeScratch = [0, 0];

/* How far past that a point is, in metres. Negative anywhere on the run. */
export function beyondLipAt(x, z) {
  const ctx = findRowContext(z);
  if (ctx) {
    const centre = nearestWay(x, ctx.ways, ctx.wayN);
    return Math.abs(x - centre) - (ctx.half + ctx.powderW + ctx.rockW + ctx.lipW);
  }
  return Math.abs(x - nearestCenter(x, z)) - lipEdgeAt(z);
}

export function nearestCenter(x, z) {
  const ctx = findRowContext(z);
  if (ctx) return nearestWay(x, ctx.ways, ctx.wayN);
  return nearestWay(x, wayScratch, waysFrom(z, wanderAt(z), forkSplit(z), wayScratch));
}

/* What the board is standing on, as the four weights the physics and the
   audio mix by. Read straight off the zone model — the same row facts the
   height field and the colour pass use — so the ground that looks like
   talus is the ground that grinds, and the corduroy that looks groomed is
   the corduroy that grips. The groomed fade matches `heightIn`'s bump
   mask exactly: where the surface starts visibly roughening is where the
   board starts feeling it. */
const surfScratch = [0, 0];
/* One record, reused — the same convention as `surfScratch` a line up, and
   for the same caller: this runs inside every 120 Hz physics step (plus once
   a frame for the audio), and a fresh four-field object per call was the
   last steady allocation left in the fixed-step path. Both consumers read
   the weights synchronously and never hold the reference. */
const surfMaterial = { rock: 0, groomed: 1, ice: 0, powder: 0 };
export function getTerrainMaterialAt(x, z) {
  const ctx = findRowContext(z);
  let half;
  let d;
  let w0;
  let w1;
  let guideX;
  let icy;
  if (ctx) {
    half = ctx.half;
    d = Math.abs(x - nearestWay(x, ctx.ways, ctx.wayN));
    w0 = ctx.powderW;
    w1 = ctx.rockW;
    guideX = ctx.guideX;
    icy = ctx.chapterIcy;
  } else {
    half = corridorHalfAt(z);
    d = Math.abs(x - nearestCenter(x, z));
    const w = bandWidthsAt(z, surfScratch);
    w0 = w[0];
    w1 = w[1];
    guideX = guideAt(z);
    icy = chapterTraitsAt(z).icy;
  }

  /* Full machine hardpack on the ribbon; the regular corridor snow rides
     as a blend — a bit under half groomed response, the rest soft. */
  const corridorF = 1 - smoothstep(half - 4, half + 10, d);
  const ribbonF = 1 - smoothstep(guide.tol - 3, guide.tol + 6,
    Math.abs(x - guideX));
  const groomed = corridorF * (0.45 + 0.55 * ribbonF);
  const past = Math.max(0, d - half);
  /* Capped to match what the colour pass now paints. The two have to agree —
     the ground that looks like talus is the ground that grinds — and the
     picture out here is snow with stone through it rather than bare stone,
     so the handling should be too. */
  const rock = smoothstep(w0, w0 + 12, past)
    * (1 - 0.7 * smoothstep(w0 + w1, w0 + w1 + 90, past))
    * 0.74;
  // Scoured névé where the wall starts shedding its cover — and, in a
  // glacier or crest chapter, spread across the open ground as well: the
  // picture up there is blue hardpack, so the handling is too. The groomed
  // ribbon keeps its machine surface; the piste stays the reliable line.
  const chapIce = icy * 0.55 * (1 - groomed);
  const ice = Math.min(1,
    smoothstep(w0 + w1, w0 + w1 + 50, past) * 0.6 + chapIce);
  const powder = Math.max(0, (1 - groomed) * (1 - rock) * (1 - ice));

  surfMaterial.rock = rock;
  surfMaterial.groomed = groomed;
  surfMaterial.ice = ice;
  surfMaterial.powder = powder;
  return surfMaterial;
}

/* The coordinate frame a grooming machine would actually have driven.

   Before a fork has opened far enough to expose an island, it reads as one
   temporarily wide piste and keeps one origin. Once the middle is already
   outside the groomed mask, each side spends only the *new* separation beyond
   that threshold. A texture phase does not need the branch's accumulated
   lateral offset; it needs its derivative. Starting the excess at zero hides
   the left/right seam in ungroomed snow without swinging the origin by the
   branch's full 30–70 metres over a two-metre gate. */
function groomFrameOriginAt(z, side) {
  const mid = wanderAt(z);
  const split = forkSplit(z);
  if (split <= 0) return mid;
  /* With three or four ways the course may take a middle one, which a frame
     keyed on the side of the mid-line would cut in half. Only the course's
     way is groomed, so both sides follow that. */
  if (grandWays(Math.floor(-z / route.period) >> 1)) return courseCentreFrom(z, mid, split);
  const half = corridorHalfAt(z);
  const excess = Math.max(0, split - (half + 3.2));
  const branchPhase = excess * smoothstep(0, 2, excess);
  return mid + side * branchPhase;
}

/* ==========================================================================
   The height, as a row and a point on it

   Almost everything structural depends only on z: the grade's integral, the
   route, the corridor's width, the wall and which drops reach it. The mesh
   fills a row at a time, so all of that is computed once per row; only the
   genuinely 2D noise fields run per vertex. It is still much cheaper than
   asking `heightAt` for every one, and because `heightAt` itself uses these
   same two functions there is one definition of the mountain and no chance
   of the mesh and physics disagreeing about where the ground is.
   ========================================================================== */

function makeContext() {
  return {
    z: NaN,
    base: 0,
    mid: 0,
    split: 0,
    ways: [0, 0, 0, 0],   // every way's centre, left to right
    wayN: 1,
    lift: [0, 0, 0, 0],   // how far each way stands above or below the mean
    isleH: [0, 0, 0],     // a grand fork's island ridges: height, middle, half-width
    isleX: [0, 0, 0],
    isleW: [1, 1, 1],
    half: 0,
    powderW: 30,   // ungroomed snow band width — see TERRAIN.zones
    rockW: 50,     // rocky band width
    bandW: 80,     // the two together: where the wall's lip finally begins
    guideX: 0,     // where the racing line — and its corduroy — runs
    groomRoll: 0,
    turnBank: 0,
    lipW: 1,
    lipH: 0,
    wallBroadLeft: 0.5,
    wallBroadRight: 0.5,
    wallDetailLeft: 0.5,
    wallDetailRight: 0.5,
    wallReady: false,     // the four wall fields above are this row's
    hazardsReady: false,  // …and so are the drops and knolls below
    nCliffs: 0,
    cliffX: [0, 0],
    cliffA: [0, 0],
    nKnolls: 0,
    kx: [0, 0, 0, 0],
    krx: [0, 0, 0, 0],
    kdz: [0, 0, 0, 0],   // the along-axis distance, already leaned and scaled
    kh: [0, 0, 0, 0],
    nHits: 0,            // side hits whose face or lee crosses this row
    hitX: [0, 0],
    hitR: [1, 1],
    hitP: [0, 0],        // …and their height at this row, profile applied
    hitShoulder: [0, 0],
    pipe: 0,             // how much of a halfpipe's walls stand on this row
    // What this stretch of mountain is made of: one multiplier per octave,
    // mixed from the three characters. See `TERRAIN.character`.
    mix: [1, 1, 1, 1, 1],
    chapterIcy: 0,       // the chapter's snowpack bias — see TERRAIN.chapters
    chapterCover: 0,
    chapterWallH: 1,
    chapterWallW: 1,
    chapterTors: 1,      // the three landforms' weights — see TERRAIN.tors
    chapterPillows: 1,
    chapterCrest: 1,
    plain: 0,            // …and the mixture itself, for anything that wants
    bumps: 0,            // to know what kind of ground this is rather than
    swells: 0,           // merely how rough it is
  };
}

/* The mixture at a point down the run.

   `busy` is how much is going on and `fine` is how short its wavelength is,
   and the three characters fall out of the two of them: calm ground is a
   plain whichever way `fine` leans, busy ground is bumps or swells depending
   on which way it leans. The weights sum to one by construction, which is what
   keeps the slope budget linear — see the note in the config. */
function characterAt(z, ctx) {
  const band = character.band;
  const busy = smoothstep(band[0], band[1], noise1(z * character.busyFreq, character.seed));
  const fine = smoothstep(band[0], band[1], noise1(z * character.fineFreq, character.seed + 5));

  const plain = 1 - busy;
  const bumps = busy * fine;
  const swells = busy - bumps;
  ctx.plain = plain;
  ctx.bumps = bumps;
  ctx.swells = swells;

  const P = character.plain;
  const B = character.bumps;
  const S = character.swells;
  for (let i = 0; i < 5; i++) {
    ctx.mix[i] = P[i] * plain + B[i] * bumps + S[i] * swells;
  }
}

/* Where a drop and a knoll stand is a fact about its block and the seed, the
   same purity rule the side hits follow, so it is remembered per block rather
   than re-hashed and re-blended through the chapters for every row in range. */
const CLIFF_CACHE = [0, 1, 2, 3].map(() => ({
  seed: NaN, b: -1, on: false, lip: 0, drop: 0, x: 0,
}));

function cliffBlock(b) {
  const seed = getWorldSeed();
  const e = CLIFF_CACHE[b & 3];
  if (e.b === b && e.seed === seed) return e.on ? e : null;
  e.b = b;
  e.seed = seed;
  e.on = false;
  /* The chapter dials the drop generator, and it is evaluated at the
     block's own anchor rather than at this row — a cliff whose existence
     varied row by row across a chapter edge would be a step in the height
     field. Forested vales lose most of their drops; couloirs and glacier
     walls gain them. */
  const cliffGate = chapterTraitsAt(-(b * cliffs.period)).cliffs;
  if (hash2(b, 5501, 61) > cliffs.chance * cliffGate) return null;
  // Placed anywhere in its block that leaves room for the whole feature —
  // the face and its runout — to finish before the next block starts
  const lip = -(b * cliffs.period) - (cliffs.period - CLIFF_SPAN) * hash2(b, 173, 62);
  e.lip = lip;
  e.drop = cliffs.drop[0] + (cliffs.drop[1] - cliffs.drop[0]) * hash2(b, 907, 63);
  // Placed against a branch of the route at the lip, never against x = 0 —
  // the route wanders thirty metres and a drop pinned to the world would
  // spend most of its life in the trees
  const lipMid = wanderAt(lip);
  const lipSplit = forkSplit(lip);
  const side = hash2(b, 311, 64) < 0.5 ? -1 : 1;
  const branch = lipSplit > 0 ? lipMid + side * lipSplit : lipMid;
  const spread = (hash2(b, 613, 65) * 2 - 1) * corridorHalfAt(lip) * 0.55;
  e.x = branch + spread;
  e.on = true;
  return e;
}

const KNOLL_CACHE = [0, 1, 2, 3, 4, 5, 6, 7].map(() => ({
  seed: NaN, b: -1, on: false, cz: 0, rz: 0, lee: 0, rise: 0, rx: 0, x: 0,
}));

function knollBlock(b) {
  const seed = getWorldSeed();
  const e = KNOLL_CACHE[b & 7];
  if (e.b === b && e.seed === seed) return e.on ? e : null;
  e.b = b;
  e.seed = seed;
  e.on = false;
  if (hash2(b, 4021, 81) > knolls.chance) return null;
  e.cz = -(b * knolls.period) - knolls.period * hash2(b, 77, 82);
  e.rz = knolls.radius[0] + (knolls.radius[1] - knolls.radius[0]) * hash2(b, 149, 83);
  e.lee = knolls.lee[0] + (knolls.lee[1] - knolls.lee[0]) * hash2(b, 233, 84);
  e.rise = knolls.rise[0] + (knolls.rise[1] - knolls.rise[0]) * hash2(b, 331, 85);
  e.rx = e.rz * (1 + (hash2(b, 419, 86) * 2 - 1) * knolls.eccentric);
  const half = corridorHalfAt(e.cz);
  const mid = wanderAt(e.cz);
  const sp = forkSplit(e.cz);
  const branch = sp > 0 ? mid + (hash2(b, 503, 87) < 0.5 ? -sp : sp) : mid;
  e.x = branch + (hash2(b, 601, 88) * 2 - 1) * half * knolls.spread;
  e.on = true;
  return e;
}

const ctxBandScratch = [0, 0];

function rowContext(z, ctx) {
  /* Keyed on the seed as well as the row: `setWorldSeed` (a reset, or the
     shadow worker's own realm) changes every field this caches, and a
     context reused across that boundary hands back the previous mountain's
     heights for one poisoned row. `drawnHeightAt` already keys its cell
     cache the same way. */
  const seed = getWorldSeed();
  if (ctx.z === z && ctx.seed === seed) return ctx;
  ctx.z = z;
  ctx.seed = seed;
  characterAt(z, ctx);
  /* The chapter's re-weighing of this row. The octave channels multiply
     into the character mix (same slope-budget arithmetic — a product of
     bounded weights), and the snowpack/wall factors ride the context so
     the height and colour passes read one agreed set of numbers. */
  const chap = chapterTraitsAt(z);
  for (let i = 0; i < 5; i++) {
    ctx.mix[i] = Math.min(2.6, ctx.mix[i] * chap.oct[i]);
  }
  ctx.chapterIcy = chap.icy;
  ctx.chapterCover = chap.cover;
  ctx.chapterWallH = chap.wallH;
  ctx.chapterWallW = chap.wallW;
  ctx.chapterTors = chap.tors;
  ctx.chapterPillows = chap.pillows;
  ctx.chapterCrest = chap.crest;
  const chapterLip = chap.lip;
  const chapterCliffs = chap.cliffs;

  // The grade, integrated. d/dz of this is base + Σ amp·sin(freq·z + phase),
  // which is the pitch the rider actually feels underneath them.
  let base = GRADE.base * z;
  for (let i = 0; i < GRADE_TERMS.length; i++) {
    const w = GRADE_TERMS[i];
    base -= w.scale * (Math.cos(w.freq * z + w.phase) - w.rest);
  }
  ctx.base = base + terraceAt(z);

  /* The mid-line and the route's curvature read the same sines: `wanderAt`
     and the banking sum below, taken in one pass over the waves. Each sum
     still adds its terms in its own order, so both are what they were. */
  let mid = doglegAt(z);
  let curvature = doglegCurve;
  for (let i = 0; i < wander.length; i++) {
    const w = wander[i];
    const s = Math.sin(z * w.freq);
    mid += s * w.amp;
    curvature -= s * w.amp * w.freq * w.freq;
  }
  ctx.mid = mid;
  ctx.split = forkSplit(z);
  ctx.wayN = waysFrom(z, mid, ctx.split, ctx.ways);
  // Straight after `waysFrom`, whose side facts about the ways this reads
  /* Which of the ways are the high ones, and by how much. Hashed off
     the fork's own block so a given crossroads always leans the same way,
     and faded in with the split so the offset arrives as the branches part
     and is gone again by the time they rejoin — otherwise the run would step
     vertically at the moment the fork opened. */
  if (ctx.split > 0) {
    const b = forkId(z);
    const drop = route.drop * (ctx.split / route.split);
    if (ctx.wayN === 2) {
      const side = hash2(b, 2287, 43) < 0.5 ? -1 : 1;
      ctx.lift[0] = -side * drop;
      ctx.lift[1] = side * drop;
    } else {
      /* A grand fork's heights part as its ways do: one side of the first
         parting stands above the other, and within a pair one way rises over
         its twin only as far as the two have parted. A height that did not
         wait for the parting would be a cliff between two ways still ten
         metres apart. */
      const high = hash2(b, 2287, 43) < 0.5 ? -1 : 1;
      const twin = route.drop * route.grandDrop * waySecond;
      for (let i = 0; i < ctx.wayN; i++) {
        ctx.lift[i] = high * waySide[i] * drop
          + (hash2(b, 2290 + waySide[i], 43) < 0.5 ? -1 : 1) * wayTwin[i] * twin;
      }
    }
  }
  ctx.half = corridorHalfAt(z);
  /* The islands of a grand fork stand up as ridges, which is what makes its
     ways separate ways rather than lanes of one wide piste: a rider sees
     ground between them and has to mean it to cross. A ridge grows with the
     room its island has, so it rises out of nothing where two ways part and
     sinks back where they meet, and it keeps `isle.clear` metres off both
     corridors. It is entirely lateral relief, as the corridor's dish is, and
     costs the fall line nothing. */
  if (ctx.wayN > 2) {
    const isle = route.isle;
    for (let i = 0; i < ctx.wayN - 1; i++) {
      const w = (ctx.ways[i + 1] - ctx.ways[i]) * 0.5 - ctx.half - isle.clear;
      ctx.isleH[i] = w <= 0 ? 0 : isle.height * smoothstep(isle.room[0], isle.room[1], w)
        * (0.55 + 0.45 * noise1(z * isle.freq, 6400 + i));
      ctx.isleX[i] = (ctx.ways[i + 1] + ctx.ways[i]) * 0.5;
      ctx.isleW[i] = Math.max(1, w);
    }
  }
  const zw = bandWidthsAt(z, ctxBandScratch);
  ctx.powderW = zw[0];
  ctx.rockW = zw[1];
  ctx.bandW = zw[0] + zw[1];
  // `guideAt(z)`, from the centre this context already holds.
  ctx.guideX = guideFrom(z, ctx.wayN === 1 ? mid
    : ctx.ways[courseWay(forkId(z), ctx.wayN)]);
  // Broad, low rollers stay comfortably below the downhill grade. Banking
  // follows actual route curvature and vanishes gently through a fork.
  ctx.groomRoll = (noise1(z * 0.018, 211) * 2 - 1)
    * (0.35 + 0.75 * ctx.swells + 0.25 * ctx.bumps);
  ctx.turnBank = Math.max(-0.045, Math.min(0.045, -curvature * 180))
    * (1 - smoothstep(0, ctx.half, ctx.split));
  // Some stretches get a wall worth aiming at and some get a mellow bank
  const v = 1 + wall.lipVary * snoise2(z * wall.lipFreq, 0, 23);
  ctx.lipW = wall.lipWidth * v;
  ctx.lipH = wall.lipHeight * v * chapterLip;
  /* The flank fields, and the drops and knolls in range, are row facts that
     only some ground reads: the wall's lip and face, and whatever lies
     outside the corridor. A row of the mesh asks for all of them, and so do
     its first vertices; but most single-point queries — the rider, the
     board's track, the other riders, the animals — stand on the groomed run
     and never reach them. So they are worked out on first use (see
     `wallFields` and `hazardFields` below), from this same row, which makes
     them the same numbers whoever asks first. */
  ctx.wallReady = false;
  ctx.hazardsReady = false;

  /* Side hits crossing this row. A hit stands between its own gate and the
     next, so only the three slots at and above this row can reach it; the
     along-slope profile is a row fact and is resolved here, leaving the
     vertex loop one lateral falloff per hit. */
  ctx.nHits = 0;
  const kz = Math.floor(-z / guide.every);
  for (let k = kz - 2; k <= kz && ctx.nHits < 2; k++) {
    if (k < sideHits.from) continue;
    const hit = sideHitFor(k);
    if (!hit) continue;
    const s = hit.zc - z;
    const p = sideHitProfile(hit, s);
    if (p <= 0) continue;
    const along = s / (hit.face + hit.lee);
    ctx.hitX[ctx.nHits] = hit.x + hit.sweep * hit.rx * along;
    ctx.hitR[ctx.nHits] = hit.rx * (1 + hit.taper * along);
    ctx.hitP[ctx.nHits] = hit.h * hit.normalization * p;
    ctx.hitShoulder[ctx.nHits] = hit.shoulder;
    ctx.nHits += 1;
  }
  ctx.pipe = pipeShareAt(z);
  return ctx;
}

/* The flank fields of `rowContext`'s row, on first use. Precomputing both
   sides once a row avoids four identical noise samples for every lateral
   vertex in a generated row — and `heightAt`, which asks for only one point,
   still takes the exact same route through the same context. Smooth noise,
   like the ribs and channels they scale: see `snoise2Smooth`. */
function wallFields(ctx) {
  const z = ctx.z;
  const S = wall.structure;
  ctx.wallBroadLeft = 0.5
    + 0.5 * snoise2Smooth(z * S.broadFreq, -7.3, S.broadSeed);
  ctx.wallBroadRight = 0.5
    + 0.5 * snoise2Smooth(z * S.broadFreq, 7.3, S.broadSeed);
  ctx.wallDetailLeft = 0.5
    + 0.5 * snoise2Smooth(z * S.detailFreq, -11.9, S.detailSeed);
  ctx.wallDetailRight = 0.5
    + 0.5 * snoise2Smooth(z * S.detailFreq, 11.9, S.detailSeed);
  ctx.wallReady = true;
  return ctx;
}

/* The drops and knolls that reach `rowContext`'s row, on first use: only the
   ground outside the corridor carries them. */
function hazardFields(ctx) {
  const z = ctx.z;
  /* Any drop whose face or runout reaches this far down the hill. A drop
     spans about seventy metres against a period of two hundred and sixty, so
     only this block and the one above it can ever be in range. */
  ctx.nCliffs = 0;
  const b0 = Math.floor(-z / cliffs.period);
  for (let k = 0; k <= 1; k++) {
    const b = b0 - k;
    if (b < 1) continue;   // the first stretch of the run is left alone
    const cliff = cliffBlock(b);
    if (!cliff) continue;
    const t = cliff.lip - z;
    if (t <= 0 || t >= CLIFF_SPAN) continue;

    // No floor under the amount: it already fades to nothing at both ends,
    // and a one-centimetre floor was a one-centimetre step across the drop.
    const amount = cliff.drop
      * smoothstep(0, cliffs.fall, t)
      * (1 - smoothstep(cliffs.fall, CLIFF_SPAN, t));

    ctx.cliffX[ctx.nCliffs] = cliff.x;
    ctx.cliffA[ctx.nCliffs] = amount;
    ctx.nCliffs += 1;
  }

  /* Knolls in range. Their blocks are short and their radii can be three
     times the block length, so several overlap at any point — which is the
     intention: two knolls that run into each other make a shape neither of
     them had on its own, and the hill stops looking like it was stamped. */
  ctx.nKnolls = 0;
  const knollMix = ctx.mix[CH_KNOLLS];
  const k0 = Math.floor(-z / knolls.period);
  // A plain is a plain. Below a fifth of a knoll there is nothing there worth
  // four samples of arithmetic per vertex to add up to almost zero.
  for (let k = -3; k <= 3 && ctx.nKnolls < 4 && knollMix > 0.05; k++) {
    const b = k0 + k;
    if (b < 2) continue;
    const knoll = knollBlock(b);
    if (!knoll) continue;

    // Downhill of the crest is z < cz, and that half is squashed so it falls
    // away far faster than it rose — which is what turns a bump into a lip
    let dz = (z - knoll.cz) / knoll.rz;
    if (dz < 0) dz /= knoll.lee;
    if (dz <= -1 || dz >= 1) continue;

    // Height comes out of the radius, never on its own — see the note on
    // `rise` in the config. A knoll's job is curvature, not altitude.
    /* …and scaled by what this stretch of mountain is made of. A knoll is the
       mountain's own kicker, so a bumps chapter keeps all of it, a swells
       chapter keeps most, and a plain keeps a fifth — which is what makes a
       plain read as somewhere you can finally put the board flat and go.

       Scaled rather than skipped, because a knoll that blinks out of existence
       at a chapter boundary is a step in the height field, and the rider's
       normals are central differences of that. */
    ctx.kx[ctx.nKnolls] = knoll.x;
    ctx.krx[ctx.nKnolls] = knoll.rx;
    ctx.kdz[ctx.nKnolls] = dz;
    ctx.kh[ctx.nKnolls] = knoll.rise * knoll.rz * knollMix;
    ctx.nKnolls += 1;
  }
  ctx.hazardsReady = true;
  return ctx;
}

/* ==========================================================================
   Landforms — outcrops, pillows. See TERRAIN.tors and TERRAIN.pillows.

   Both are one candidate per world cell, centred in the middle two fifths
   of it and never reaching past three tenths of a cell from that centre —
   so a feature lies wholly inside its own cell, and a sample asks only the
   cell it stands in and never sees a neighbour's feature end in a step.
   Presence fades against a per-feature threshold as the chapter's density
   moves, so a chapter edge grows and shrinks the ground rather than cutting
   it. Both are pure functions of the seed, like everything else here.
   ========================================================================== */

// The furthest the crag noise can push an outline out: its own amplitude,
// shrinking the distance. Every reach test below is against this.
const TOR_REACH = 1 / (1 - tors.crag);

/* A tor as a lattice of `cell`-metre cells can carry it. Its flanks are a
   metre or three wide, and once the cells outgrow them the samples alias —
   and the far lattice slides by a ring's stride on most re-anchors, so an
   aliased tor is one that changes shape between commits: outcrops beside the
   run were jumping by metres from one commit to the next. So each is
   filtered for its cells. The crag and the broken top leave with the chatter
   octaves; the flanks round into a dome as soon as the cells grow at all;
   and the dome is lowered until the sag these cells would show across it —
   an eighth of its curvature times the cell squared, beyond what the finest
   lattice already sags — is fifteen centimetres. Untouched on the finest
   lattice, which is the one the board rides. */
function torAt(x, z, density, cell) {
  const T = tors;
  const ci = Math.floor(x / T.cell);
  const cj = Math.floor(z / T.cell);
  const u = hash2(ci, cj, T.seed);
  const present = smoothstep(u - 0.06, u + 0.06, T.chance * density);
  if (present <= 0) return 0;
  const cx = (ci + 0.3 + 0.4 * hash2(ci, cj, T.seed + 1)) * T.cell;
  const cz = (cj + 0.3 + 0.4 * hash2(ci, cj, T.seed + 2)) * T.cell;
  const r = T.radius[0] + (T.radius[1] - T.radius[0]) * hash2(ci, cj, T.seed + 3);
  // Turned and stretched, so an outcrop is a fin or a block as often as a stump.
  const stretch = T.stretch[0] + (T.stretch[1] - T.stretch[0]) * hash2(ci, cj, T.seed + 5);
  const h = r * (T.aspect[0] + (T.aspect[1] - T.aspect[0]) * hash2(ci, cj, T.seed + 7));
  // The flank is what the cells must hold, so the narrow axis is what counts.
  const over = cell - TERRAIN.spacing;
  const rMin = r * stretch;
  const edge = 0.45 + 0.55 * smoothstep(0, 0.1, over / rMin);
  const sag = 0.75 * h * (cell * cell - TERRAIN.spacing ** 2) / (edge * rMin) ** 2;
  const sink = sag > 0.15 ? 0.15 / sag : 1;
  if (sink < 0.02) return 0;
  const dx = x - cx;
  const dz = z - cz;
  const reach = r * TOR_REACH;
  if (dx * dx + dz * dz >= reach * reach) return 0;
  const a = hash2(ci, cj, T.seed + 4) * Math.PI;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const along = (dx * ca + dz * sa) / r;
  const across = (dz * ca - dx * sa) / (r * stretch);
  // A three-metre wobble, then a metre and a half: gone by the cells that
  // could only alias them.
  const crag = T.crag * (1 - smoothstep(0, 0.75, over));
  const d = Math.sqrt(along * along + across * across)
    * (1 + crag * snoise2(x * 0.32, z * 0.32, T.seed + 6));
  const t = 1 - d;
  if (t <= 0) return 0;
  const grain = 0.07 * (1 - smoothstep(0, 0.3, over));
  // Steep flanks over the outer half of the radius, then a broken top.
  return present * sink * h * smoothstep(0, edge, t)
    * (0.88 + 0.12 * t + grain * snoise2(x * 0.7, z * 0.7, T.seed + 8));
}

function pillowAt(x, z, density) {
  const P = pillows;
  const ci = Math.floor(x / P.cell);
  const cj = Math.floor(z / P.cell);
  const u = hash2(ci, cj, P.seed);
  const present = smoothstep(u - 0.08, u + 0.08, P.chance * density);
  if (present <= 0) return 0;
  const cx = (ci + 0.3 + 0.4 * hash2(ci, cj, P.seed + 1)) * P.cell;
  const cz = (cj + 0.3 + 0.4 * hash2(ci, cj, P.seed + 2)) * P.cell;
  const r = P.radius[0] + (P.radius[1] - P.radius[0]) * hash2(ci, cj, P.seed + 3);
  const dx = (x - cx) / r;
  const dz = (z - cz) / r;
  const q = 1 - dx * dx - dz * dz;
  if (q <= 0) return 0;
  // The knolls' squared dome, which meets the snow at zero slope.
  const rise = P.rise[0] + (P.rise[1] - P.rise[0]) * hash2(ci, cj, P.seed + 4);
  return present * rise * r * q * q;
}

/* The outcrops a row holds at x, `past` metres beyond its corridor: in the
   bouldery band and up the face past the lip, never on the lip itself — that
   quarterpipe is ridden. Each is filtered for the cells it is sampled on;
   see `torAt`. */
function torsIn(ctx, x, past, cell) {
  if (past <= 0 || ctx.chapterTors <= 0.001) return 0;
  const rocky = smoothstep(ctx.powderW + 4, ctx.powderW + 14, past)
    * (1 - smoothstep(ctx.bandW - 10, ctx.bandW - 2, past));
  const top = ctx.bandW + ctx.lipW;
  const face = smoothstep(top + 6, top + 22, past)
    * (1 - smoothstep(top + 120, top + 170, past));
  const mask = Math.max(rocky, face);
  return mask > 0 ? torAt(x, ctx.z, ctx.chapterTors, cell) * mask : 0;
}

/* |v| with its kink rounded into a parabola over ±e: the same value outside
   that, and continuous in slope everywhere, so a lattice can sample it. */
function roundedAbs(v, e) {
  const a = Math.abs(v);
  return a >= e ? a : (v * v) / (2 * e) + e / 2;
}

/* How much of a ridged crest octave's crease to round, per metre of cell.
   A crease is a kink, and a kink has detail at every scale, so on cells
   metres wide the arêtes aliased and changed height between commits. Where
   snoise2 crosses zero it moves about 0.96 per unit of input, so these are
   twice each octave's own rate per metre: the crease is rounded over about
   two cells either side, which on the finest lattice is a metre and a half
   of a ridge a hundred metres long. Rounding lowers the ridge's mean by
   about 0.45·e² (measured, within a tenth over the range used), and that is
   added back so the walls still stand where they stood at every distance. */
const CREST_ROUND = [0.0206, 0.058];

/* How deep the runnels cut at the point `heightIn` last answered for, so
   the mesh builder can take their regular fluting back out of a curvature
   that is meant to see only the face's irregular gullies — see `gullyHold`. */
let runnelCut = 0;

function heightIn(ctx, x, coarseDetail = 1, fineDetail = coarseDetail,
  mogulDetail = 1, flankDetail = 1, bulkDetail = 1, cell = TERRAIN.spacing) {
  const z = ctx.z;
  let h = ctx.base;
  runnelCut = 0;

  const branchCentre = nearestWay(x, ctx.ways, ctx.wayN);
  const d = Math.abs(x - branchCentre);

  /* Three surfaces, two masks. The groomer drives the guide line, so glass
     corduroy exists only within `guide.tol` of it; the rest of the corridor
     is regular skied-in snow — the same octaves at `guide.rough` strength —
     and past the corridor's edge the full spectrum fades in over the first
     metres of the powder band, the way a real piste edge roughens rather
     than snapping to moguls on a painted line. */
  const ribbonF = 1.0 - smoothstep(guide.tol - 3.0, guide.tol + 6.0,
    Math.abs(x - ctx.guideX));
  const corridorF = 1.0 - smoothstep(ctx.half - 4.0, ctx.half + 10.0, d);
  let offPisteFactor = (1.0 - corridorF)
    + corridorF * (1.0 - ribbonF) * guide.rough;
  // A halfpipe is cut, not skied in: smooth from deck to deck
  const offLine = Math.abs(x - ctx.guideX);
  if (ctx.pipe > 0) {
    offPisteFactor *= 1 - ctx.pipe
      * (1 - smoothstep(PIPE_LIP + PIPE.deck, PIPE_FOOT, offLine));
  }

  // The centre ribbon is groomed flat. Avoid evaluating the roughness
  // octaves at all when their common multiplier is zero.
  if (offPisteFactor > 0) {
    const wx = x + snoise2(x * warp.freq, z * warp.freq, warp.seed) * warp.amp;
    const wz = z + snoise2(x * warp.freq, z * warp.freq, warp.seed + 1) * warp.amp;

    const ridgeX = x * 0.966 - z * 0.259;
    const ridgeZ = x * 0.259 + z * 0.966;
    const rollX = wx * 0.819 + wz * 0.574;
    const rollZ = -wx * 0.574 + wz * 0.819;
    const mogulX = wx * 0.643 - wz * 0.766;
    const mogulZ = wx * 0.766 + wz * 0.643;

    const rollVary = bulgeVary.floor + (1 - bulgeVary.floor) * noise2(
      (x * 0.731 - z * 0.682) * bulgeVary.freq,
      (x * 0.682 + z * 0.731) * bulgeVary.freq,
      bulgeVary.seed,
    );

    const mix = ctx.mix;

    h += snoise2(ridgeX * ridges.freq, ridgeZ * ridges.freq, ridges.seed)
      * ridges.amp * mix[CH_RIDGES] * offPisteFactor;
    h += snoise2(rollX * rolls.freq, rollZ * rolls.freq, rolls.seed)
      * rolls.amp * rollVary * mix[CH_ROLLS] * offPisteFactor;

    if (mogulDetail > 0.001) {
      const mogulVary = bulgeVary.floor + (1 - bulgeVary.floor) * noise2(
        (x * 0.526 + z * 0.851) * bulgeVary.freq,
        (-x * 0.851 + z * 0.526) * bulgeVary.freq,
        bulgeVary.seed + 17,
      );
      h += snoise2(mogulX * moguls.freq, mogulZ * moguls.freq, moguls.seed)
        * moguls.amp * mogulVary * mix[CH_MOGULS] * mogulDetail * offPisteFactor;
    }

    if (coarseDetail > 0.001 || fineDetail > 0.001) {
      const windPatch = 0.55 + 0.45 * noise2(
        (x * 0.411 + z * 0.912) * chatter.patchFreq,
        (-x * 0.912 + z * 0.411) * chatter.patchFreq,
        chatter.coarse.seed + 13,
      );
      const wc = chatter.coarse;
      const wf = chatter.fine;
      const rotatedAcross = x * 0.985 - z * 0.174;
      const rotatedAlong = x * 0.174 + z * 0.985;
      const chatterMix = 0.82 + 0.18 * mix[CH_CHATTER];
      const coarseN = snoise2(
        rotatedAcross * wc.acrossFreq, rotatedAlong * wc.alongFreq, wc.seed,
      );
      h += (coarseN * wc.amp + coarseN * Math.abs(coarseN) * wc.bulge)
        * windPatch * chatterMix * coarseDetail * offPisteFactor;
      if (fineDetail > 0.001) {
        h += snoise2(rotatedAcross * wf.acrossFreq, rotatedAlong * wf.alongFreq, wf.seed)
          * wf.amp * windPatch * chatterMix * fineDetail * offPisteFactor;
      }
    }
  }
  const lane = (x - ctx.mid) / Math.max(1, ctx.half);
  // …and level, so both walls ask the same of a rider
  h += corridorF * (ctx.groomRoll + ctx.turnBank * (1 - ctx.pipe) * ctx.half * lane);

  if (ctx.split > 0) {
    /* The two ways sit at different heights, blended by inverse-square
       proximity rather than switched at the midpoint. Switching would put a
       vertical step down the middle of the island; weighting means each
       branch reaches its own elevation, the island between settles at the
       mean, and the surface is smooth everywhere — which it has to be,
       because the rider's normals are central differences of this and a step
       would fling them sideways for a frame. */
    let lifted = 0;
    let weights = 0;
    for (let i = 0; i < ctx.wayN; i++) {
      const di = x - ctx.ways[i];
      const w = 1 / (di * di + 25);
      lifted += ctx.lift[i] * w;
      weights += w;
    }
    h += lifted / weights;
    for (let i = 0; ctx.wayN > 2 && i < ctx.wayN - 1; i++) {
      if (ctx.isleH[i] <= 0) continue;
      const u = (x - ctx.isleX[i]) / ctx.isleW[i];
      const in1 = 1 - u * u;
      if (in1 > 0) h += ctx.isleH[i] * in1 * in1;
    }
  }
  const past = d - ctx.half;
  // Inside the groomed part, a shallow dish that gathers a drifting rider
  // back towards the fall line. It never pushes — at the corridor's edge it
  // is a slope of about a fifteenth — and being entirely lateral it costs
  // nothing against the budget the octaves are fighting over.
  if (past <= 0) {
    /* THE PISTE STANDS PROUD OF THE MOUNTAIN, and it stands proud of all of
       it: a constant inside the corridor, so there is no lateral gradient
       here to argue with the dish below. See `corridor.crown`.

       It does NOT ride on `corridorF`, which was the first version and was
       wrong in the one place it mattered. That mask starts fading four metres
       *inside* the groomed edge, because a piste edge roughens rather than
       snapping to moguls on a painted line — the right shape for a texture and
       the wrong one for the ground. What it did was tilt the outer four metres
       of the corridor outwards by about a twelfth, cancelling a third of the
       bowl's restoring slope exactly where a drifting rider needs it most, and
       deliver only 0.72 m of the 0.9 at the edge. The measurement that was
       supposed to catch that binned its samples at `half - 6` and never looked
       at the last six metres. */
    h += corridor.crown;
    let u = d / Math.max(1, ctx.half);
    // Under a halfpipe the dish is level, at the height it has on the line
    if (ctx.pipe > 0) {
      u += (Math.abs(ctx.guideX - branchCentre) / ctx.half - u) * ctx.pipe
        * (1 - smoothstep(PIPE_LIP, PIPE.edge, offLine));
    }
    /* A PARABOLA, AND IT WAS WORTH FINDING OUT WHY.

       The obvious complaint about u² is that its gradient vanishes in the
       middle of the corridor, which is exactly where the rider is supposed to
       be held — so a hands-off rider feels nothing until they are most of the
       way to the edge. u^1.4 fixes that on paper and was measured: it changed
       the share of a hands-off run spent past the lip from 26-34% to 27-34%,
       which is nothing.

       The reason is that the drift is not a settling error, it is an
       OSCILLATION. There is almost no lateral damping on a board running
       straight, so a restoring gradient does not pull a rider to the middle
       and hold them there — it swings them through it. Raising the gradient
       raises the frequency and leaves the amplitude where it was, and the
       amplitude is what `beyondLip` measures. The only thing that moves it is
       taking away the forcing, which is the octaves' own lateral pull: see
       `wander` in config, where it has been. So this stays a parabola, and it
       stays a parabola specifically because the cheaper shape is the one that
       works — `heightAt` is called about twenty-five times a physics step at
       120 Hz and a `Math.pow` in it is not free. */
    // Zero slope at the shoulder removes the old abrupt edge in the dish.
    h += corridor.bowl * u * u * (2 - u * u);
    /* And within the dish, a shallower one centred on the ribbon itself.
       The groomed line is the guide, so the ground agrees: half a metre of
       gather, pulling a drifting rider back to the corduroy by gravity
       rather than by a wall. It only has to stop arguing with the profile
       outside right at the join — fading it over the outer third of the
       corridor too, the first attempt, switched it off exactly where a
       drifting rider needs it most and measured as part of the runaway
       above `corridor.bowl` was fixed for. */
    const gd = Math.min(1, Math.abs(x - ctx.guideX) / 22);
    h += guide.gather * gd * gd
      * (1 - smoothstep(ctx.half - 2, ctx.half, d));
  } else {
    h += corridor.bowl;
    /* …and comes back down entirely outside the groomed snow. Flat at both
       ends like everything else that joins here, so the collision normal stays
       smooth, and steepest at about a ninth — which is out on the powder
       shoulder where the zone rise below is already climbing anyway. */
    h += corridor.crown
      * (1 - smooth01(Math.min(1, past / corridor.crownFade)));

    /* The shoulder: ungroomed snow first, then the rocky band, together
       `ctx.bandW` metres of ground a rider can actually use before the wall
       stands up. A gentle smooth01 rise across the whole of it — flat at
       both joins — keeps gravity pointing home without fencing the powder. */
    h += zones.rise * smooth01(Math.min(1, past / ctx.bandW));

    /* The boulder field. Two octaves that exist only where the rock zone
       does: swells the size of a van and lumps the size of a board. They
       fade in past the powder, and fade most of the way back out as the
       wall climbs — the wall has its own geology, and bounded noise on a
       62-metre exponential would be invisible anyway. */
    const rockZone = smoothstep(ctx.powderW, ctx.powderW + 12, past)
      * (1 - 0.7 * smooth01(Math.min(1, Math.max(0, past - ctx.bandW) / 90)));
    if (rockZone > 0 && coarseDetail > 0.001) {
      let bump = snoise2(x * 0.083, z * 0.083, 57) * zones.rockBump[0] * coarseDetail;
      if (fineDetail > 0.001) {
        bump += snoise2(x * 0.21, z * 0.21, 91) * zones.rockBump[1] * fineDetail;
      }
      h += bump * rockZone;
    }

    /* Pillows through the powder band, clear of the groomed edge and gone
       before the boulders start. Built only where the lattice is fine
       enough to hold a mound three metres across. */
    if (coarseDetail > 0.001 && past > 3) {
      const band = smoothstep(3, 8, past)
        * (1 - smoothstep(ctx.powderW - 6, ctx.powderW, past));
      if (band > 0) h += pillowAt(x, z, ctx.chapterPillows) * band * coarseDetail;
    }
  }
  const over = past - ctx.bandW;
  if (over > 0) {
    if (!ctx.wallReady) wallFields(ctx);
    /* The launchable bank remains a smooth quarterpipe across its width, but
       its shoulder now follows the same slow left/right geology as the wall
       behind it. That creates broad folds down the valley without putting a
       metre-scale bump under a board or mirroring both mountain sides. */
    const bankDetail = x < branchCentre
      ? ctx.wallDetailLeft : ctx.wallDetailRight;
    const bankHeight = ctx.lipH * (0.82 + 0.30 * bankDetail);
    h += bankHeight * smooth01(Math.min(1, over / ctx.lipW));
    const w = over - ctx.lipW;
    if (w > 0) {
      const left = x < branchCentre;
      const broad = left ? ctx.wallBroadLeft : ctx.wallBroadRight;
      const detail = left ? ctx.wallDetailLeft : ctx.wallDetailRight;
      const localScale = wall.scale * ctx.chapterWallW * (0.72 + broad * 0.76);
      const u = w / localScale;
      const eu = Math.exp(-u * u);
      const rise = 1 - eu;
      // Each side has its own drainage basin, shoulder breadth and summit.
      // At normal riding distances this is an open snow apron; the large
      // mountain arrives farther out and can be seen across intervening bowls.
      const summit = wall.height * ctx.chapterWallH * (0.62 + detail * 0.92);
      const creepEase = wall.creepEase * 5;
      const creep = w - creepEase * (1 - Math.exp(-w / creepEase));
      h += summit * rise + wall.creep * 0.45 * creep;

      // Ridges cut diagonally across the face rather than forming repeated
      // horizontal terraces. Smooth squared noise gives broad ribs separated
      // by glacial channels, with no absolute-value crease under the board.
      // Their wavelength survives the outer grid; only smaller erosion fades.
      const ridge = snoise2Smooth(w * 0.006 + z * 0.0018,
        z * 0.008 - w * 0.0025, left ? 101 : 203);
      const rib = 1 - ridge * ridge;
      h += rise * (rib * rib - 0.58) * (22 + detail * 34);
      if (bulkDetail > 0.001) {
        const channel = snoise2Smooth(w * 0.013 + z * 0.003,
          z * 0.021, left ? 307 : 409);
        const steep = (2 * u * eu) / WALL_STEEP_PEAK;
        h -= wall.bulk.depth * bulkDetail * steep * steep
          * (0.5 + 0.5 * channel);
      }
      if (flankDetail > 0.001) {
        const R = wall.runnels;
        const drift = detail * R.meander;
        const t = 0.5 - 0.5 * Math.cos((z + w * 0.28 + drift) * TAU / R.wave);
        const steep = (2 * u * eu) / WALL_STEEP_PEAK;
        runnelCut = R.depth * flankDetail * steep * steep * t * t;
        h -= runnelCut;
      }
      /* Arêtes and couloirs on the face — see TERRAIN.crests. Nothing for the
         first dozen metres past the lip, which is as far up as a carve off
         the quarterpipe reaches; then they grow with the face. Not with the
         wall's own rise, which on a broad chapter is still a fifth a hundred
         metres out and would have kept the sharpening off everything but the
         skyline. */
      const crestScale = smoothstep(12, 70, w) * (0.35 + 0.65 * rise) * ctx.chapterCrest;
      if (crestScale > 0) {
        const n1 = snoise2(w * 0.0105 + z * 0.0043, z * 0.0072 - w * 0.0021,
          left ? crests.seed : crests.seed + 7);
        const e1 = CREST_ROUND[0] * cell;
        const a1 = 1 - roundedAbs(n1, e1);
        // Sharper arêtes keep their full relief on fine flank cells. Begin
        // their fade earlier so wide rings carry broad ribs without
        // introducing detail their triangles cannot hold.
        const far = 1 - 0.68 * smoothstep(6, 24, cell);
        h += crestScale * far * crests.amp * (a1 * a1 - 0.35 + 0.45 * e1 * e1);
        // The second octave is a thirty-five metre ridge, nearer the runnels'
        // scale than the gullies', so it leaves with the runnels.
        if (flankDetail > 0.001) {
          const n2 = snoise2(w * 0.029 + z * 0.0107, z * 0.023 - w * 0.0061,
            left ? crests.seed + 13 : crests.seed + 19);
          const e2 = CREST_ROUND[1] * cell;
          const a2 = 1 - roundedAbs(n2, e2);
          h += crestScale * crests.fine * (a2 * a2 - 0.35 + 0.45 * e2 * e2) * flankDetail;
        }
      }
    }
  }

  if (ctx.pipe > 0 && offLine < PIPE_FOOT) h += ctx.pipe * pipeWall(offLine);

  h += torsIn(ctx, x, past, cell);

  /* Side hits, which are the exception to the rule below and are allowed to
     be one because they are not hidden: each stands beside the ribbon, on
     the skied-in snow between the corduroy and the corridor's edge, marked
     by a waymark. Their rounded shoulders vary independently; the mask
     is what keeps the ribbon itself exactly as groomed as it was — zero
     within `guide.tol` of the line, released over `sideHits.mask` metres. */
  for (let i = 0; i < ctx.nHits; i++) {
    const dx = (x - ctx.hitX[i]) / ctx.hitR[i];
    if (dx <= -1 || dx >= 1) continue;
    const q = 1 - dx * dx;
    const keep = smoothstep(guide.tol, guide.tol + sideHits.mask,
      Math.abs(x - ctx.guideX));
    const shoulder = q * q * (1 + ctx.hitShoulder[i] * (q - 1));
    h += ctx.hitP[i] * shoulder * keep;
  }

  /* Knolls and cliffs live outside the corridor entirely — a rideable run
     with a hidden three-metre ledge on it is an ambush, not terrain. They
     fade in with the powder band and are at full strength by the talus. */
  /* Gated on zero, as are the landform weights above: each is exactly zero
     wherever its work can be skipped, and a small epsilon instead left steps
     of up to a centimetre and a half in the ground the physics stands on. */
  const beyondF = 1 - corridorF;
  if (beyondF > 0) {
    if (!ctx.hazardsReady) hazardFields(ctx);
    for (let i = 0; i < ctx.nKnolls; i++) {
      const dx = (x - ctx.kx[i]) / ctx.krx[i];
      if (dx <= -1 || dx >= 1) continue;
      const dz = ctx.kdz[i];
      const r2 = dx * dx + dz * dz;
      if (r2 >= 1) continue;
      const f = 1 - r2;
      h += ctx.kh[i] * f * f * beyondF;
    }

    for (let i = 0; i < ctx.nCliffs; i++) {
      const ax = Math.abs(x - ctx.cliffX[i]);
      if (ax >= cliffs.halfWidth + cliffs.shoulder) continue;
      h -= ctx.cliffA[i]
        * (1 - smoothstep(cliffs.halfWidth, cliffs.halfWidth + cliffs.shoulder, ax))
        * beyondF;
    }
  }

  return h;
}

/* The pure form, for everyone who is asking about one point rather than a
   row of them. It is the row path with a row of one. A small ring of contexts
   keeps central-difference probes (`z ± EPS` around `z`) and `drawnHeightAt`'s
   bracketing grid rows (`gz` and `gz + s`) from evicting one another on every
   sample. */
const ROW_POOL_SIZE = 8;
const rowPool = Array.from({ length: ROW_POOL_SIZE }, makeContext);
let rowPoolHead = 0;

function findRowContext(z) {
  const seed = getWorldSeed();
  for (let i = 0; i < ROW_POOL_SIZE; i++) {
    const ctx = rowPool[(rowPoolHead - i + ROW_POOL_SIZE) & (ROW_POOL_SIZE - 1)];
    if (ctx.z === z && ctx.seed === seed) return ctx;
  }
  return null;
}

function cachedRowContext(z) {
  const hit = findRowContext(z);
  if (hit) return hit;
  rowPoolHead = (rowPoolHead + 1) & (ROW_POOL_SIZE - 1);
  return rowContext(z, rowPool[rowPoolHead]);
}

export function heightAt(x, z) {
  return heightIn(cachedRowContext(z), x);
}

/* Metres of outcrop standing at (x, z) on the finest lattice. Props keep off
   it: a tor is filtered for the cells it is drawn on (see `torAt`), so
   anything planted on the full-detail rock would hang over the rounder,
   lower one the mesh draws a hundred metres out. */
// How far past its corridor x lies: the nearest-branch distance `heightIn`
// measures, less the half-width.
function pastCorridor(ctx, x) {
  return Math.abs(x - nearestWay(x, ctx.ways, ctx.wayN)) - ctx.half;
}

export function torHeightAt(x, z) {
  const ctx = cachedRowContext(z);
  return torsIn(ctx, x, pastCorridor(ctx, x), TERRAIN.spacing);
}

/* The pillows' share of the snow at x, z, at full detail: the other
   landform the far lattice drops (see where `heightIn` adds them), so props
   keep off pillows as they keep off tors. A shrub planted on one stood up
   to a metre above the snow at range, where the mound is not drawn, and
   settled into it as the rider came close. */
export function pillowHeightAt(x, z) {
  const ctx = cachedRowContext(z);
  const past = pastCorridor(ctx, x);
  if (past <= 3) return 0;
  const band = smoothstep(3, 8, past)
    * (1 - smoothstep(ctx.powderW - 6, ctx.powderW, past));
  return band > 0 ? pillowAt(x, z, ctx.chapterPillows) * band : 0;
}

/* THE SNOW AS IT IS DRAWN, which is not the snow the physics stands on.

   `heightAt` is exact at any coordinate. The mesh is only its linear
   interpolation across a `TERRAIN.spacing` lattice, and a straight line
   between two samples of a hollow stands *above* the hollow. Measured over
   the groomed corridor that gap averages a millimetre and reaches eight
   centimetres in the sharper compressions — nothing to a rider, and
   everything to anything printed flat onto the snow, because the board's
   trail spends a total of two centimetres on clearance. Six per cent of the
   piste is enough to bury the mark's packed floor and about one per cent
   buries the berms with it, and a buried mark does not vanish cleanly: the
   depth test drops whichever fragments the drawn surface happens to be over
   and keeps the rest, so bright snow tears through the trench in slivers that
   change with every metre the camera moves. That is the flicker, and it is
   worst in the air, where the frame lifts, looks down, and hands the whole
   strip of fresh mark to the bottom of the screen while nothing is redrawing
   it.

   THE CELL IS CUT ONE PARTICULAR WAY and this answers with that triangle, not
   with the higher of the two. Taking the maximum was the first version and it
   is wrong by more than it sounds: on a saddle the unused split runs as much
   as twelve centimetres above the one the renderer draws, and a clearance
   built on it would hold the trench that far off the snow — trading a mark
   that tears for a mark that hovers. `CELL_PARITY` carries the index buffer's
   own alternation, which the anchor cannot disturb, so the right triangle is
   one compare away.

   Only meaningful within `TERRAIN.uniformNear` of the rider. That is exactly
   where the mesh samples this function at these corners — the anchor snaps by
   whole cells, so the near field lands on this world lattice every time — and
   it is also the only place anything prints itself on the snow. */
const cell = { seed: -1, gx: NaN, gz: NaN, h00: 0, h10: 0, h01: 0, h11: 0 };

export function drawnHeightAt(x, z) {
  const s = TERRAIN.spacing;
  const gx = Math.floor(x / s) * s;
  const gz = Math.floor(z / s) * s;
  /* One cell, remembered. The caller is a cross-section of a board:
     twenty-five lanes strung along a line shorter than three cells, walked in
     order, so nearly every lane after the first lands on the cell its
     predecessor already paid four height samples for. The seed is in the key
     because `heightAt` is a function of it and a worker re-seeds this module
     per message. */
  const seed = getWorldSeed();
  if (cell.gx !== gx || cell.gz !== gz || cell.seed !== seed) {
    // Two rows, two samples each, and `cachedRowContext` keeps both rows in
    // its ring — so crossing a lateral cell boundary on the same board strip
    // or stepping one cell downhill reuses the contexts already built.
    const back = cachedRowContext(gz);
    cell.h00 = heightIn(back, gx);
    cell.h10 = heightIn(back, gx + s);
    const front = cachedRowContext(gz + s);
    cell.h01 = heightIn(front, gx);
    cell.h11 = heightIn(front, gx + s);
    cell.gx = gx;
    cell.gz = gz;
    cell.seed = seed;
  }
  const { h00, h10, h01, h11 } = cell;
  const fx = (x - gx) / s;
  const fz = (z - gz) / s;
  /* Parity one is the diagonal from the low-x/high-z corner to its opposite,
     which in this frame is the split along `fx + fz = 1`; parity zero is the
     other one. See `CELL_PARITY`. */
  if ((CELL_PARITY + Math.round(gx / s) + Math.round(gz / s)) & 1) {
    return fx + fz <= 1
      ? h00 + (h10 - h00) * fx + (h01 - h00) * fz
      : h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
  }
  return fx >= fz
    ? h00 + (h10 - h00) * fx + (h11 - h10) * fz
    : h00 + (h11 - h01) * fx + (h01 - h00) * fz;
}

/* Surface normal by central difference. `fn` is passed in so the rider can
   ask about the hill *plus* whatever kickers are sitting on it, while the
   mesh asks about the bare hill. */
const EPS = 0.35;

export function normalFrom(fn, x, z, out) {
  const dx = (fn(x + EPS, z) - fn(x - EPS, z)) / (2 * EPS);
  const dz = (fn(x, z + EPS) - fn(x, z - EPS)) / (2 * EPS);
  return out.set(-dx, 1, -dz).normalize();
}

/* The pitch of the bare hill down the fall line, which is what the rider's
   climb scrub and the attract-mode steering both want to know. */
export function gradeAt(z) {
  terraceAt(z);
  return plainGradeAt(z) + terraceGrade;
}

// The grade before the terraces, which are sized by it
function plainGradeAt(z) {
  let g = GRADE.base;
  for (let i = 0; i < GRADE.waves.length; i++) {
    const w = GRADE.waves[i];
    g += w.amp * Math.sin(w.freq * z + w.phase);
  }
  return g;
}

/* ==========================================================================
   The grid
   ========================================================================== */

/* Offsets that start at `step` and grow until they have covered `reach` —
   IN DYADIC RINGS, and that structure is the whole flicker fix.

   The lattice is anchor-relative: a vertex samples the ground at
   `anchor + offset`, and the anchor hops in six-metre strides. Whether a hop
   redraws the mountain comes down to one question per vertex: does the world
   point it now samples already carry a vertex from before the hop? Inside
   `uniformReach` the answer was always yes — offsets one cell apart, hop a
   whole number of cells, so the data re-indexed along the buffer and the
   surface never moved. That is why the ground under the board has always
   been welded to the hill.

   Past it the offsets used to be a geometric series rounded to the cell,
   which is on-grid but SPARSE: after a hop, roughly a third of graded
   samples landed on world points no vertex had ever held. Those heights
   genuinely changed, and no easing rate can hide a measurement that keeps
   changing — fast convergence read as a pop two or three times a second,
   slow convergence read as the whole rock face crawling. Both were
   reported, because both are real.

   So the graded region is now rings of constant spacing, each a power of
   two times the cell: 1.5 m, 3 m, 6 m, 12 m, 24 m, doubling whenever the
   old geometric ideal has grown past the next power (the 1.2 bias keeps
   the total vertex count at par with the old series). Within a ring every
   offset is a multiple of its stride and consecutive offsets differ by
   exactly it — so for strides up to the six-metre hop, every hop re-indexes
   the ring exactly, and for wider strides the world-snap in `snapLattice`
   holds each sample still on its own world grid until the anchor crosses a
   stride boundary, where it re-indexes too. Either way the drawn surface
   is the same set of world samples before and after: nothing is ever
   re-measured mid-ring. Ring boundaries and the far edge still take fresh samples;
   they are one or two rows deep, and the far edge is behind the curtain.

   `strides[k]` is the ring stride the k-th offset belongs to, which is the
   grid `snapLattice` snaps that lane of samples onto. */
function graded(step, growth, reach, uniformReach = 0) {
  const offsets = [0];
  const strides = [step];
  let d = 0;
  let s = step;
  let q = step;
  while (d < reach) {
    if (d >= uniformReach) {
      s *= growth;
      if (s >= q * 1.2 && q < 24) q *= 2;
    }
    /* The next lane is the previous one rounded UP onto the ring's grid —
       one stride within a ring, and at a doubling either the old or the new
       stride, whichever the grid demands. NEVER more: an earlier draft
       aligned the running distance before advancing and opened holes of up
       to two coarse strides at every seam, and a hole is a band of lanes
       whose re-index partner does not exist — a strip beside each seam that
       re-measured fresh ground on every hop, which is the artifact this
       whole function exists to end. */
    let next = Math.ceil((d + 1e-9) / q) * q;
    if (next <= d + 1e-9) next = d + q;
    d = next;
    offsets.push(d);
    strides.push(q);
  }
  return { offsets, strides };
}

/* Columns mirrored about the rider, rows graded in both directions from them.
   All four fans share the same uniform near field, which is what lets the
   anchor snap: inside `uniformNear` every offset is a whole number of cells,
   so those vertices land on the same world lattice every time the mesh
   re-anchors and the facets under the board stay welded to the hill. Only past
   it do the rings widen.

   It is built out here rather than inside `createTerrain` because it depends
   on nothing but `TERRAIN`, and because `drawnHeightAt` above has to agree with
   it exactly — down to which way each quad is cut. Two copies of this
   arithmetic would be two chances to disagree about that. */
const half = graded(TERRAIN.spacing, TERRAIN.sideGrowth, TERRAIN.side,
  TERRAIN.uniformNear);
const xs = [];
const xStrides = [];
for (let i = half.offsets.length - 1; i >= 1; i--) {
  xs.push(-half.offsets[i]);
  xStrides.push(half.strides[i]);
}
for (let i = 0; i < half.offsets.length; i++) {
  xs.push(half.offsets[i]);
  xStrides.push(half.strides[i]);
}

const bwd = graded(TERRAIN.spacing, TERRAIN.behindGrowth, TERRAIN.behind,
  TERRAIN.uniformNear);
const fwd = graded(TERRAIN.spacing, TERRAIN.aheadGrowth, TERRAIN.ahead,
  TERRAIN.uniformNear);
const zs = [];
const zStrides = [];
for (let i = bwd.offsets.length - 1; i >= 1; i--) {
  zs.push(bwd.offsets[i]);
  zStrides.push(bwd.strides[i]);
}
for (let i = 0; i < fwd.offsets.length; i++) {
  zs.push(-fwd.offsets[i]);
  zStrides.push(fwd.strides[i]);
}

const vertsX = xs.length;
const vertsZ = zs.length;

/* Which way a given world cell is cut, as a parity.

   The index build below alternates the diagonal on `(row + column) & 1`, and
   both indices are fixed offsets from the lattice: column zero sits at
   `half.length - 1`, row zero at `bwd.length - 1`, x runs with the column and
   z runs *against* the row. The anchor moves in whole multiples of eight
   cells, so it drops out of the parity entirely and a world cell is cut the
   same way for the whole run. This constant is everything about the mesh's
   index buffer that a point query needs to know. */
const CELL_PARITY = ((half.offsets.length - 1) + (bwd.offsets.length - 1) + 1) & 1;

/* The anchor moves by whole multiples of this many metres, so a lane chosen
   on a grid no wider stays on the same world points through every hop. */
const ANCHOR_STRIDE = TERRAIN.spacing * 8;

/* THE TRIANGLES, WHICH ARE FEWER THAN THE CELLS.

   Rows ahead stand wider apart with distance, but a column is three quarters
   of a metre wide all the way to the horizon: cells four hundred metres out
   were twelve metres long and a pixel across. A pixel is shaded once for every
   triangle that touches it, so that ground cost several times the ground at
   the rider's feet. So a row keeps only the columns as far apart as the rows
   are there: nothing the lattice can show is lost, since a landform is
   filtered by the longer side of its cell. Two rows that keep different
   columns are zipped together, vertex by vertex, with no gap between. */
function groundTriangles() {
  const triangles = [];
  const keptColumns = (r) => {
    const width = Math.min(zStrides[r], ANCHOR_STRIDE);
    const kept = [];
    for (let c = 0; c < vertsX; c++) {
      if (xStrides[c] >= width || xs[c] % width === 0) kept.push(c);
    }
    return kept;
  };
  let near = keptColumns(0);
  for (let r = 0; r + 1 < vertsZ; r++) {
    // Columns run left to right and rows run from behind the rider to in
    // front of them, so this is the winding that faces up
    const far = keptColumns(r + 1);
    const a = r * vertsX;
    const b = a + vertsX;
    let i = 0;
    let j = 0;
    while (i + 1 < near.length || j + 1 < far.length) {
      const nextNear = i + 1 < near.length ? near[i + 1] : vertsX;
      const nextFar = j + 1 < far.length ? far[j + 1] : vertsX;
      if (nextNear === nextFar) {
        // Alternate the diagonal through successive quads. Repeating one
        // diagonal across the whole mountain creates long false creases.
        if ((r + i) & 1) {
          triangles.push(a + near[i], a + nextNear, b + nextFar,
            a + near[i], b + nextFar, b + far[j]);
        } else {
          triangles.push(a + near[i], a + nextNear, b + far[j],
            a + nextNear, b + nextFar, b + far[j]);
        }
        i++;
        j++;
      } else if (nextNear < nextFar) {
        triangles.push(a + near[i], a + nextNear, b + far[j]);
        i++;
      } else {
        triangles.push(a + near[i], b + nextFar, b + far[j]);
        j++;
      }
    }
    near = far;
  }
  return new (vertsX * vertsZ > 65535 ? Uint32Array : Uint16Array)(triangles);
}

/* ==========================================================================
   The lattice
   ========================================================================== */

/* The graded grid as plain numbers: the lanes, their ring strides, and the
   radius past which the haze has closed. `createLattice` takes it as an
   argument because a worker cannot work it out for itself. `config.js` sizes
   the grid once, from the pointer this page has, and a worker has no pointer
   to ask about — it would lay the desktop mountain out on a phone. So the
   main thread's own numbers travel to it instead. */
export function terrainLayout() {
  return { xs, xStrides, zs, zStrides, fogSkipSq: FOG_SKIP_SQ };
}

/* EVERYTHING A RE-ANCHOR COMPUTES, and nothing it draws with.

   The same code runs on both sides of a thread. `createTerrain` keeps one of
   these to stand on — the first fill, a restart's fill, and any build the
   worker could not deliver in time — and `terrain-worker.js` runs a replica,
   which builds every ordinary re-anchor off the main thread and hands the
   result back as typed arrays (see `adopt`). Three never appears in here:
   the palette arrives converted and the grid arrives as `layout`, so the
   lanes, the haze radius and the colours below are always the caller's. */
export function createLattice(layout, palette) {
  const { xs, xStrides, zs, zStrides } = layout;
  const FOG_SKIP_SQ = layout.fogSkipSq;
  const { cDeep, cGroom, cIce, cShade, cSlate, cIron } = palette;
  const P = SNOWPACK;
  const vertsX = xs.length;
  const vertsZ = zs.length;
  const count = vertsX * vertsZ;

  let positions = new Float32Array(count * 3);
  let normals = new Float32Array(count * 3);
  let colors = new Float32Array(count * 3);
  /* Four broad material facts consumed by the surface shader.

     X is how far the pack has gone from powder towards névé, which sets the
     sheen's roughness. Y is the machine-groomed share of the snow. Z is the
     exact snow-to-rock transition and W is the stone family, from blue slate
     to warmer iron rock. Keeping the actual material decisions on the
     generated lattice avoids trying to recover geology from luminance after
     lighting and colour grading have already changed it. */
  let surface = new Float32Array(count * 4);
  // Local lateral phase origin and tangent for the corduroy pattern.
  let groomFrame = new Float32Array(count * 2);
  // Double buffering keeps the complete live surface visible while rows build.
  let buildPositions = new Float32Array(count * 3);
  let buildNormals = new Float32Array(count * 3);
  let buildColors = new Float32Array(count * 3);
  let buildSurface = new Float32Array(count * 4);
  let buildGroomFrame = new Float32Array(count * 2);
  const coarseDetailMask = new Float32Array(count);
  const fineDetailMask = new Float32Array(count);
  const mogulDetailMask = new Float32Array(count);
  const flankDetailMask = new Float32Array(count);
  const bulkDetailMask = new Float32Array(count);
  // And the cell size itself, for the landforms that filter by their own size.
  const cellSizes = new Float32Array(count);
  let heights = new Float64Array(count);
  let previousHeights = new Float64Array(count);
  // Each height's share of `runnelCut`, kept and reused alongside it.
  let runnelCuts = new Float32Array(count);
  let previousRunnelCuts = new Float32Array(count);
  /* THE GEOMORPH. Each re-anchor regenerates part of the mesh, and some of
     that ground genuinely changes: a lane that crosses a ring seam is
     sampled under a different detail mask and a different stencil, so out
     past the uniform field the same world point can come back up to a metre
     higher, with another normal and another snowpack. Measured over a run,
     thousands of vertices between 72 and 560 m did that on every six-metre
     hop — distant slopes visibly re-shaping and re-lighting several times a
     second.

     So the swap is walked in two halves of `MORPH_SECONDS` each. First the
     lead: every old vertex walks to the new surface at its own world point.
     Then the swap, and the follow: every new vertex walks from the old
     lattice as the lead left it — the old vertex where the lattices share
     the point, the old triangle where they do not — to its own value. The
     follow alone covered ground the commit refines; ground it coarsens lost
     its fine detail in one frame at the swap, beside and behind the rider,
     and the lead is what lays that detail down first (see `fillLeadRows`).
     Stored as deltas, so the overwhelming majority of the mesh, which
     re-indexed exactly, carries zeros and lands bit-exact; packed to a float
     height and normalised bytes, so each half uploads fourteen bytes a
     vertex. Written in place while the previous half is still playing,
     because the GPU keeps its own copy until the next upload — or, when
     the worker built them, swapped in as their half begins (`adoptMorph`). */
  let morphDY = new Float32Array(count);
  let morphDN = new Int8Array(count * 3);   // normal delta / 2
  let morphDC = new Int8Array(count * 3);   // vertex colour delta
  let morphDS = new Int8Array(count * 4);   // snowpack delta

  // The smoothed lane gaps the mask loop below reads — see the note there.
  const cellXSmooth = new Float64Array(vertsX);
  for (let c = 0; c < vertsX; c++) {
    const lo = Math.max(0, c - 3);
    const hi = Math.min(vertsX - 1, c + 3);
    cellXSmooth[c] = Math.abs(xs[hi] - xs[lo]) / Math.max(1, hi - lo);
  }
  const cellZSmooth = new Float64Array(vertsZ);
  for (let r = 0; r < vertsZ; r++) {
    const lo = Math.max(0, r - 3);
    const hi = Math.min(vertsZ - 1, r + 3);
    cellZSmooth[r] = Math.abs(zs[hi] - zs[lo]) / Math.max(1, hi - lo);
  }

  let m = 0;
  for (let r = 0; r < vertsZ; r++) {
    for (let c = 0; c < vertsX; c++, m++) {
      /* Geometry LOD is also the anti-aliasing filter for the two finest
         height octaves. Fade them before a cell grows wide enough to sample
         them unreliably; the rider's collision query keeps full detail.

         The cell size is a ±3-lane average of the actual gaps, and the
         smoothing is load-bearing. Keyed to the lane's own ring stride the
         masks were exactly constant per ring — and therefore STEPPED at
         every seam, so a world point handed across one on an anchor hop was
         regenerated under a detail level a whole fade-step away: the seam
         band snapped by the masked octave's amplitude, every hop, on
         exactly the wall flutes this rework is for. Averaged over seven
         lanes the step becomes a ramp, and any handoff — across a seam or
         within a ring — changes a sample's mask by one lane's gradient:
         millimetres of the faded octaves, snapped invisibly. */
      const cell = Math.max(cellXSmooth[c], cellZSmooth[r]);
      coarseDetailMask[m] = 1 - smoothstep(
        chatter.lod.coarse[0], chatter.lod.coarse[1], cell,
      );
      fineDetailMask[m] = 1 - smoothstep(
        chatter.lod.fine[0], chatter.lod.fine[1], cell,
      );
      mogulDetailMask[m] = 1 - smoothstep(
        moguls.lod[0], moguls.lod[1], cell,
      );
      // The flank fluting is much longer than the mogul octave and survives
      // much wider cells, so it keeps its own fade rather than borrowing one
      // that would delete it while the wall is still the whole left of frame.
      flankDetailMask[m] = 1 - smoothstep(
        wall.runnels.lod[0], wall.runnels.lod[1], cell,
      );
      // The bulk is an octave coarser again, and it is the term that has to
      // survive furthest: a seventy-metre gully is still the shape of the
      // valley at a range where the fluting inside it is long gone.
      bulkDetailMask[m] = 1 - smoothstep(
        wall.bulk.lod[0], wall.bulk.lod[1], cell,
      );
      cellSizes[m] = cell;
    }
  }

  const ctx = makeContext();

  /* The snapped lattice for the anchor a build is running against.

     Each lane's world sample is the nearest multiple of its ring stride —
     see `graded`. For strides that divide the six-metre anchor grid this is
     the identity (the anchor is itself a multiple of every one of them), so
     the uniform field and the sub-hop rings sample exactly where they
     always did; only the 12 m and 24 m rings genuinely snap, which is what
     holds their world samples still between stride crossings instead of
     dragging them six metres through never-sampled ground on every hop.
     Recomputed whenever a build begins, into fixed arrays the two fill
     passes read in place of the nominal offsets. */
  const sxs = new Float64Array(vertsX);
  const szs = new Float64Array(vertsZ);

  function snapLattice(ax, az) {
    for (let c = 0; c < vertsX; c++) {
      const g = xStrides[c];
      sxs[c] = Math.round((ax + xs[c]) / g) * g - ax;
    }
    /* Ring boundaries can tie or cross for a few anchor phases; a monotonic
       guard keeps the mesh from folding. THE GUARD STAYS ON A GRID: the
       colliding lane is pushed one whole neighbour-stride along, so it lands
       on a world point the neighbouring ring holds anyway and re-indexes
       with it. The first cut nudged by half a cell instead, which put the
       lane off every grid — one lane at each affected seam re-sampled fresh
       ground on every hop, a single vertical shimmer line standing on the
       wall, on exactly the snow-flute band the whole rework is for. */
    for (let c = 1; c < vertsX; c++) {
      if (sxs[c] <= sxs[c - 1] + 1e-6) sxs[c] = sxs[c - 1] + xStrides[c - 1];
    }
    for (let r = 0; r < vertsZ; r++) {
      const g = zStrides[r];
      szs[r] = Math.round((az + zs[r]) / g) * g - az;
    }
    // zs runs from behind (+) to ahead (−), so the guard descends.
    for (let r = 1; r < vertsZ; r++) {
      if (szs[r] >= szs[r - 1] - 1e-6) szs[r] = szs[r - 1] - zStrides[r - 1];
    }
  }

  /* THE SIDE FANS' SNOWPACK, on the columns' own spacing.

     Out to either side the rows beside the rider are still three quarters
     of a metre apart where the columns have grown to six, twelve and twenty-
     four, and the snowpack turns curvature and slope into snow or stone over
     a few metres. Across the columns that edge can only move a whole column
     at a time; down a column it moved within one row. So a couloir or an
     arête crossing a wall on the diagonal was drawn as a staircase — each
     column band its own short, sharp-ended stretch of it, one band along
     from the last — and from the piste every far wall wore a comb of teeth.
     Most of what crosses a wall that way is the arêtes and couloirs of
     `TERRAIN.crests`; without them the comb goes too.

     So where a column is coarser than the rows, the full pass runs only on
     the rows whose world z is a whole number of that column's stride: a
     square grid on the wall, on the same world rows every hop. The rows in
     between take the straight line from one of those to the next, which is
     how a square mesh would have drawn the crease. Their heights, positions
     and normals stay their own, so the ground and its lighting are exactly
     what they were; only the colour stops resolving along the wall what the
     lattice cannot resolve across it. The near field is square already, and
     the far run ahead keeps every column: its rows are the coarse ones, and
     its fine columns are what draw the piste's edges. */
  const unit = Math.min(...xStrides, ...zStrides);
  const columnUnits = Int32Array.from(xStrides, (s) => Math.round(s / unit));
  const rowUnits = Int32Array.from(zStrides, (s) => Math.round(s / unit));

  // Whether vertex (r, c) of the lattice anchored at `az` is one of those rows
  // in between: finer than its column, off the column's world grid, not the
  // first or last row, and short of the haze, which keeps its own shortcut.
  function inBetween(r, c, az) {
    const s = columnUnits[c];
    if (rowUnits[r] >= s || r === 0 || r === vertsZ - 1) return false;
    const lz = szs[r];
    const lx = sxs[c];
    if (lz * lz + lx * lx >= FOG_SKIP_SQ) return false;
    return (Math.round((az + lz) / unit) & (s - 1)) !== 0;
  }

  /* Row r has just been worked out in full wherever it is not in between, so
     each column it closes a run of rows in gets them drawn in now, from the
     column's last full row above. Rows always build in order, and a build's
     arrays persist across its batches, so that row is always there. */
  function fillBetween(r, az, outColors, outSurface) {
    if (r === 0) return;
    for (let c = 0; c < vertsX; c++) {
      if (!inBetween(r - 1, c, az) || inBetween(r, c, az)) continue;
      let top = r - 1;
      while (inBetween(top, c, az)) top--;
      const a = top * vertsX + c;
      const b = r * vertsX + c;
      const z0 = szs[top];
      const span = szs[r] - z0;
      for (let k = top + 1; k < r; k++) {
        const t = (szs[k] - z0) / span;
        const v = k * vertsX + c;
        for (let e = 0; e < 3; e++) {
          outColors[v * 3 + e] = outColors[a * 3 + e]
            + (outColors[b * 3 + e] - outColors[a * 3 + e]) * t;
        }
        for (let e = 0; e < 4; e++) {
          outSurface[v * 4 + e] = outSurface[a * 4 + e]
            + (outSurface[b * 4 + e] - outSurface[a * 4 + e]) * t;
        }
      }
    }
  }

  const previousXs = new Float64Array(vertsX);
  const previousZs = new Float64Array(vertsZ);
  const reuseColumns = new Int32Array(vertsX);
  const reuseRows = new Int32Array(vertsZ);
  // Where each new lane falls in the old lattice: the lower old lane and the
  // fraction towards the next, or -1 outside it. The geomorph reads these.
  const bracketColumns = new Int32Array(vertsX);
  const bracketRows = new Int32Array(vertsZ);
  const fracColumns = new Float64Array(vertsX);
  const fracRows = new Float64Array(vertsZ);
  // And the other way round, for the lead: where each old lane falls in the
  // new lattice, and the new lane it coincides with exactly, or -1.
  const leadColumns = new Int32Array(vertsX);
  const leadRows = new Int32Array(vertsZ);
  const leadFracColumns = new Float64Array(vertsX);
  const leadFracRows = new Float64Array(vertsZ);
  const leadExactColumns = new Int32Array(vertsX);
  const leadExactRows = new Int32Array(vertsZ);
  let morphSource = false;
  const heightReused = new Uint8Array(count);
  // Vertices whose whole surface was copied from the live mesh: nothing about
  // them changed, so the geomorph writes them zeros without looking.
  const surfaceReused = new Uint8Array(count);
  let heightsReady = false;
  let heightsSeed, heightsAnchorX, heightsAnchorZ;
  let reusedHeights = 0;
  let reusedSurfaces = 0;
  let surfaceSourceMatches = false;

  /* `liveX`, `liveZ` and `liveSeed` name the anchor the live surface was
     built for, which is what the surface reuse copies from and the
     geomorph walks from. */
  function prepareHeightReuse(ax, az, liveX, liveZ, liveSeed) {
    const reusable = heightsReady && heightsSeed === getWorldSeed();
    surfaceSourceMatches = reusable && heightsSeed === liveSeed
      && heightsAnchorX === liveX && heightsAnchorZ === liveZ;
    morphSource = false;
    if (reusable) {
      for (let c = 0; c < vertsX; c++) previousXs[c] = heightsAnchorX + sxs[c];
      for (let r = 0; r < vertsZ; r++) previousZs[r] = heightsAnchorZ + szs[r];
      [heights, previousHeights] = [previousHeights, heights];
      [runnelCuts, previousRunnelCuts] = [previousRunnelCuts, runnelCuts];
    }
    heightsReady = false;
    reusedHeights = 0;
    reusedSurfaces = 0;
    heightReused.fill(0);
    snapLattice(ax, az);
    reuseColumns.fill(-1);
    reuseRows.fill(-1);
    if (!reusable) return;

    // Both grids are sorted world lattices. Match exact coordinates once per
    // axis; never resample, round, or interpolate a retained height.
    let before = 0;
    for (let c = 0; c < vertsX; c++) {
      const x = ax + sxs[c];
      while (before < vertsX && previousXs[before] < x) before++;
      if (before < vertsX && previousXs[before] === x) reuseColumns[c] = before;
    }
    before = 0;
    for (let r = 0; r < vertsZ; r++) {
      const z = az + szs[r];
      while (before < vertsZ && previousZs[before] > z) before++;
      if (before < vertsZ && previousZs[before] === z) reuseRows[r] = before;
    }

    /* The live surface is the one the geomorph starts from, and it is only
       known to be this lattice's predecessor when it was built from these
       very heights. */
    morphSource = surfaceSourceMatches;
    if (!morphSource) return;
    let lo = 0;
    for (let c = 0; c < vertsX; c++) {
      const x = ax + sxs[c];
      while (lo + 2 < vertsX && previousXs[lo + 1] <= x) lo++;
      const span = previousXs[lo + 1] - previousXs[lo];
      const f = (x - previousXs[lo]) / span;
      bracketColumns[c] = f >= -1e-9 && f <= 1 + 1e-9 ? lo : -1;
      fracColumns[c] = Math.min(1, Math.max(0, f));
    }
    lo = 0;
    for (let r = 0; r < vertsZ; r++) {
      const z = az + szs[r];
      while (lo + 2 < vertsZ && previousZs[lo + 1] >= z) lo++;
      const span = previousZs[lo] - previousZs[lo + 1];
      const f = (previousZs[lo] - z) / span;
      bracketRows[r] = f >= -1e-9 && f <= 1 + 1e-9 ? lo : -1;
      fracRows[r] = Math.min(1, Math.max(0, f));
    }
    leadExactColumns.fill(-1);
    leadExactRows.fill(-1);
    for (let c = 0; c < vertsX; c++) if (reuseColumns[c] >= 0) leadExactColumns[reuseColumns[c]] = c;
    for (let r = 0; r < vertsZ; r++) if (reuseRows[r] >= 0) leadExactRows[reuseRows[r]] = r;
    lo = 0;
    for (let c = 0; c < vertsX; c++) {
      const x = previousXs[c];
      while (lo + 2 < vertsX && ax + sxs[lo + 1] <= x) lo++;
      const f = (x - ax - sxs[lo]) / (sxs[lo + 1] - sxs[lo]);
      leadColumns[c] = f >= -1e-9 && f <= 1 + 1e-9 ? lo : -1;
      leadFracColumns[c] = Math.min(1, Math.max(0, f));
    }
    lo = 0;
    for (let r = 0; r < vertsZ; r++) {
      const z = previousZs[r];
      while (lo + 2 < vertsZ && az + szs[lo + 1] >= z) lo++;
      const f = (az + szs[lo] - z) / (szs[lo] - szs[lo + 1]);
      leadRows[r] = f >= -1e-9 && f <= 1 + 1e-9 ? lo : -1;
      leadFracRows[r] = Math.min(1, Math.max(0, f));
    }
  }

  /* The surface on screen at each new vertex, as a delta from the new one.

     Where the old lattice holds the same world point the old vertex is read
     directly; elsewhere the old cell is interpolated on the same diagonal
     the index buffer cut it along, so a vertex added inside an old triangle
     starts exactly on that triangle. Ground the old mesh never covered —
     the leading rows of the far edge, deep in the fog — starts as itself.

     That is the follow, the second half of the geomorph. The lead, the
     first, is the same sum the other way round: before the swap, each old
     vertex walks to the new surface at its own world point. Where a commit
     refines the lattice the follow does the work, the new vertices rising
     out of the old triangles; where it coarsens — beside and behind the
     rider, wherever the rings slide outwards — the follow alone cannot,
     because the old fine detail between the new vertices would vanish at the
     swap. The lead lays the old fine mesh down onto the new coarse surface
     first, so by the swap both lattices draw the same ground wherever one
     nests in the other. */
  const byte = (v) => (v > 1 ? 127 : v < -1 ? -127 : Math.round(v * 127));

  // The three corners of cell (r0, c0) under the point (fu, fv) inside it,
  // cut on the diagonal the index buffer cuts that cell on, and their weights.
  const corner = new Int32Array(3);
  const weight = new Float64Array(3);
  function cellCorners(r0, c0, fu, fv) {
    const A = r0 * vertsX + c0;
    const B = A + 1;
    const C = A + vertsX;
    const D = C + 1;
    if ((r0 + c0) & 1) {
      // Cut from A to D: see the index build.
      if (fu >= fv) { corner[0] = A; weight[0] = 1 - fu; corner[1] = B; weight[1] = fu - fv; corner[2] = D; weight[2] = fv; }
      else { corner[0] = A; weight[0] = 1 - fv; corner[1] = C; weight[1] = fv - fu; corner[2] = D; weight[2] = fu; }
    } else if (fu + fv <= 1) {
      corner[0] = A; weight[0] = 1 - fu - fv; corner[1] = B; weight[1] = fu; corner[2] = C; weight[2] = fv;
    } else {
      corner[0] = D; weight[0] = fu + fv - 1; corner[1] = C; weight[1] = 1 - fu; corner[2] = B; weight[2] = 1 - fv;
    }
  }

  function clearDelta(t) {
    const p = t * 3;
    const q = t * 4;
    morphDY[t] = 0;
    morphDN[p] = morphDN[p + 1] = morphDN[p + 2] = 0;
    morphDC[p] = morphDC[p + 1] = morphDC[p + 2] = 0;
    morphDS[q] = morphDS[q + 1] = morphDS[q + 2] = morphDS[q + 3] = 0;
  }

  /* Vertex t's delta, into the morph attributes, from its own surface (the
     `to` arrays) to the `from` surface at the same world point: from-vertex
     `exact` where the lattices share the point, else the `from` cell that
     `cellCorners` last set up. True if any of it is not zero. */
  function writeDelta(t, exact, fromH, fromN, fromC, fromS, toH, toN, toC, toS) {
    let h, n0, n1, n2, c0, c1, c2, s0, s1, s2, s3;
    if (exact >= 0) {
      const e3 = exact * 3;
      const e4 = exact * 4;
      h = fromH[exact];
      n0 = fromN[e3]; n1 = fromN[e3 + 1]; n2 = fromN[e3 + 2];
      c0 = fromC[e3]; c1 = fromC[e3 + 1]; c2 = fromC[e3 + 2];
      s0 = fromS[e4]; s1 = fromS[e4 + 1]; s2 = fromS[e4 + 2]; s3 = fromS[e4 + 3];
    } else {
      h = n0 = n1 = n2 = c0 = c1 = c2 = s0 = s1 = s2 = s3 = 0;
      for (let k = 0; k < 3; k++) {
        const a = corner[k];
        const w = weight[k];
        const a3 = a * 3;
        const a4 = a * 4;
        h += fromH[a] * w;
        n0 += fromN[a3] * w; n1 += fromN[a3 + 1] * w; n2 += fromN[a3 + 2] * w;
        c0 += fromC[a3] * w; c1 += fromC[a3 + 1] * w; c2 += fromC[a3 + 2] * w;
        s0 += fromS[a4] * w; s1 += fromS[a4 + 1] * w;
        s2 += fromS[a4 + 2] * w; s3 += fromS[a4 + 3] * w;
      }
      const len = hypot3(n0, n1, n2) || 1;
      n0 /= len; n1 /= len; n2 /= len;
    }
    const p = t * 3;
    const q = t * 4;
    morphDY[t] = h - toH[t];
    morphDN[p] = byte((n0 - toN[p]) * 0.5);
    morphDN[p + 1] = byte((n1 - toN[p + 1]) * 0.5);
    morphDN[p + 2] = byte((n2 - toN[p + 2]) * 0.5);
    morphDC[p] = byte(c0 - toC[p]);
    morphDC[p + 1] = byte(c1 - toC[p + 1]);
    morphDC[p + 2] = byte(c2 - toC[p + 2]);
    morphDS[q] = byte(s0 - toS[q]);
    morphDS[q + 1] = byte(s1 - toS[q + 1]);
    morphDS[q + 2] = byte(s2 - toS[q + 2]);
    morphDS[q + 3] = byte(s3 - toS[q + 3]);
    return morphDY[t] !== 0 || (morphDN[p] | morphDN[p + 1] | morphDN[p + 2]
      | morphDC[p] | morphDC[p + 1] | morphDC[p + 2]
      | morphDS[q] | morphDS[q + 1] | morphDS[q + 2] | morphDS[q + 3]) !== 0;
  }

  // The follow: new vertex i, from the old surface to its own.
  function fillMorphRows(rowFrom, rowTo) {
    let i = rowFrom * vertsX;
    for (let r = rowFrom; r < rowTo; r++) {
      const exactRow = reuseRows[r];
      const or = bracketRows[r];
      const fv = fracRows[r];
      for (let c = 0; c < vertsX; c++, i++) {
        if (heightReused[i] && surfaceReused[i]) { clearDelta(i); continue; }
        const exactColumn = reuseColumns[c];
        let exact = -1;
        if (exactRow >= 0 && exactColumn >= 0) {
          exact = exactRow * vertsX + exactColumn;
        } else {
          const oc = bracketColumns[c];
          if (or < 0 || oc < 0) { clearDelta(i); continue; }
          cellCorners(or, oc, fracColumns[c], fv);
        }
        writeDelta(i, exact, previousHeights, normals, colors, surface,
          heights, buildNormals, buildColors, buildSurface);
      }
    }
  }

  // The lead: old vertex j, from its own surface to the new one there. Old
  // ground the new lattice has let go of, at its trailing edge, stays put.
  // `leadMoved` remembers which ones it moved: a few per cent of them, and
  // the fold need touch no others.
  const leadMoved = new Uint8Array(count);
  function fillLeadRows(rowFrom, rowTo) {
    let j = rowFrom * vertsX;
    for (let r = rowFrom; r < rowTo; r++) {
      const exactRow = leadExactRows[r];
      const nr = leadRows[r];
      const fv = leadFracRows[r];
      for (let c = 0; c < vertsX; c++, j++) {
        const exactColumn = leadExactColumns[c];
        let exact = -1;
        leadMoved[j] = 0;
        if (exactRow >= 0 && exactColumn >= 0) {
          exact = exactRow * vertsX + exactColumn;
          if (heightReused[exact] && surfaceReused[exact]) { clearDelta(j); continue; }
        } else {
          const nc = leadColumns[c];
          if (nr < 0 || nc < 0) { clearDelta(j); continue; }
          cellCorners(nr, nc, leadFracColumns[c], fv);
        }
        // Lead deltas are the old vertex's (from its own surface to the new
        // one), so the roles of the two surfaces swap.
        leadMoved[j] = writeDelta(j, exact, heights, buildNormals, buildColors,
          buildSurface, previousHeights, normals, colors, surface) ? 1 : 0;
      }
    }
  }

  /* The lead has played: what is on screen is the old surface plus its
     deltas, exactly as the GPU dequantises them, so that is the surface the
     follow must start from. Folded into the old arrays, which the swap is
     about to retire anyway — and which are therefore not the old lattice's
     own surface any more, which `reset` knows. In row batches like
     everything else here: the whole lattice at once is a frame's hitch on a
     slow machine. */
  function foldLeadRows(rowFrom, rowTo) {
    for (let j = rowFrom * vertsX; j < rowTo * vertsX; j++) {
      if (!leadMoved[j]) continue;
      const p = j * 3;
      const q = j * 4;
      previousHeights[j] += morphDY[j];
      const n0 = normals[p] + morphDN[p] * (2 / 127);
      const n1 = normals[p + 1] + morphDN[p + 1] * (2 / 127);
      const n2 = normals[p + 2] + morphDN[p + 2] * (2 / 127);
      const len = hypot3(n0, n1, n2) || 1;
      normals[p] = n0 / len; normals[p + 1] = n1 / len; normals[p + 2] = n2 / len;
      colors[p] += morphDC[p] / 127;
      colors[p + 1] += morphDC[p + 1] / 127;
      colors[p + 2] += morphDC[p + 2] / 127;
      surface[q] += morphDS[q] / 127;
      surface[q + 1] += morphDS[q + 1] / 127;
      surface[q + 2] += morphDS[q + 2] / 127;
      surface[q + 3] += morphDS[q + 3] / 127;
    }
  }

  function fillHeightRows(ax, az, rowFrom, rowTo) {
    let i = rowFrom * vertsX;
    for (let r = rowFrom; r < rowTo; r++) {
      const previousRow = reuseRows[r];
      let contextReady = false;
      for (let c = 0; c < vertsX; c++, i++) {
        const previousColumn = reuseColumns[c];
        const old = previousRow * vertsX + previousColumn;
        // The same coordinate can cross a detail fade when the camera moves.
        // Reuse only if every actual height-generator input still matches.
        if (previousRow >= 0 && previousColumn >= 0
          && coarseDetailMask[i] === coarseDetailMask[old]
          && fineDetailMask[i] === fineDetailMask[old]
          && mogulDetailMask[i] === mogulDetailMask[old]
          && flankDetailMask[i] === flankDetailMask[old]
          && bulkDetailMask[i] === bulkDetailMask[old]
          && cellSizes[i] === cellSizes[old]) {
          heights[i] = previousHeights[old];
          runnelCuts[i] = previousRunnelCuts[old];
          heightReused[i] = 1;
          reusedHeights++;
          continue;
        }
        if (!contextReady) {
          rowContext(az + szs[r], ctx);
          contextReady = true;
        }
        heights[i] = heightIn(
          ctx, ax + sxs[c], coarseDetailMask[i], fineDetailMask[i],
          mogulDetailMask[i], flankDetailMask[i], bulkDetailMask[i], cellSizes[i],
        );
        runnelCuts[i] = runnelCut;
      }
    }
    if (rowTo === vertsZ) {
      heightsReady = true;
      heightsSeed = getWorldSeed();
      heightsAnchorX = ax;
      heightsAnchorZ = az;
    }
  }

  function fillSurfaceRows(
    ax, az, ay, outPositions, outNormals, outColors, outSurface, outGroomFrame,
    rowFrom, rowTo,
  ) {
    surfaceReused.fill(0, rowFrom * vertsX, rowTo * vertsX);
    let i = rowFrom * vertsX;
    let p = i * 3;
    let q = i * 4;
    let g = i * 2;
    for (let r = rowFrom; r < rowTo; r++) {
      const lz = szs[r];
      const wz = az + lz;
      const rPrev = Math.max(0, r - 1);
      const rNext = Math.min(vertsZ - 1, r + 1);
      const dz2 = szs[rNext] - szs[rPrev] || 1;
      const oldRow = reuseRows[r];
      const reuseSurfaceRow = surfaceSourceMatches && outColors !== colors
        && r > 0 && r + 1 < vertsZ && oldRow > 0 && oldRow + 1 < vertsZ
        && reuseRows[r - 1] === oldRow - 1 && reuseRows[r + 1] === oldRow + 1;
      // The haze is radial and this test used to be one-dimensional, so a
      // vertex four hundred metres down the hill *and* four hundred to the
      // side — a corner of the grid, and there are a great many of them — was
      // paying the full materials pass to decide a colour a kilometre away
      // behind a curtain that closes at five hundred and sixty. Squared, so
      // the row's own share is one compare and no root.
      const lzSq = lz * lz;
      /* Even rows whose full material pass is hidden by haze still need the
         row-level flank facts. They are four slow noise samples shared by the
         entire row, and keeping them lets the silhouette remain the same
         slate/iron mountain instead of turning back into deep snow as soon as
         the radial material shortcut begins. */
      if (!rowContext(wz, ctx).wallReady) wallFields(ctx);
      const grade = gradeAt(wz);

      /* Vertices past `FOG_ROW_SKIP` are behind a closed curtain in every
         weather, so the snowpack's whole materials pass — two band octaves,
         the mottle, the aspect, the groom — would be deciding colours nobody
         can see. Heights stay exact because the skyline is the one thing fog
         leaves, and the central-difference normal is kept because it is a
         handful of arithmetic and it is what lights that skyline. The colour
         is the deep-snow stop and both surface fields are zero, which is also
         what the real pass converges to under a kilometre of altitude. */
      if (lzSq >= FOG_SKIP_SQ) {
        for (let c = 0; c < vertsX; c++, i++, p += 3, q += 4, g += 2) {
          const h = heights[i];
          const wx = ax + sxs[c];
          outPositions[p] = sxs[c];
          outPositions[p + 1] = h - ay;
          outPositions[p + 2] = lz;
          const cPrev = Math.max(0, c - 1);
          const cNext = Math.min(vertsX - 1, c + 1);
          const dx2 = sxs[cNext] - sxs[cPrev] || 1;
          const dx = (heights[r * vertsX + cNext] - heights[r * vertsX + cPrev]) / dx2;
          const dz = (heights[rNext * vertsX + c] - heights[rPrev * vertsX + c]) / dz2;
          const invNormal = 1 / hypot3(dx, 1, dz);
          outNormals[p] = -dx * invNormal;
          outNormals[p + 1] = invNormal;
          outNormals[p + 2] = -dz * invNormal;
          /* The full snowpack is invisible here, but the silhouette's slope is
             not. Classify obvious walls from the normal already being paid for
             so a distant side mountain cannot collapse into one featureless
             white sheet merely because its material noise was skipped. */
          /* Same nearest-branch rule as `heightIn`'s wall terms: inside a
             fork the flank fields belong to whichever branch is nearer, and
             measuring the side off the raw midline instead handed geometry
             built from one flank's noise the other flank's palette across
             up to a full split width of ground. */
          const farCentre = nearestWay(wx, ctx.ways, ctx.wayN);
          const farToCentre = Math.abs(wx - farCentre);
          const farSide = wx < farCentre;
          const farBroad = farSide ? ctx.wallBroadLeft : ctx.wallBroadRight;
          const farDetail = farSide ? ctx.wallDetailLeft : ctx.wallDetailRight;
          const farFlank = smoothstep(ctx.half + ctx.lipW * 0.55,
            ctx.half + ctx.lipW + 70, farToCentre)
            * smoothstep(5, 34, h - ctx.base);
          const farSteep = hypot2(-dx, grade - dz);
          const farRock = Math.max(
            smoothstep(0.48, 0.92, farSteep),
            farFlank * smoothstep(0.30, 0.95, farSteep)
              * (0.25 + 0.65 * farDetail),
          );
          const farKind = smoothstep(0.22, 0.78,
            farBroad * 0.62 + farDetail * 0.38);
          const farRockR = cSlate[1][0] + (cIron[1][0] - cSlate[1][0]) * farKind;
          const farRockG = cSlate[1][1] + (cIron[1][1] - cSlate[1][1]) * farKind;
          const farRockB = cSlate[1][2] + (cIron[1][2] - cSlate[1][2]) * farKind;
          const farStone = farRock * 0.86;
          outColors[p] = cDeep[0] + (farRockR - cDeep[0]) * farStone;
          outColors[p + 1] = cDeep[1] + (farRockG - cDeep[1]) * farStone;
          outColors[p + 2] = cDeep[2] + (farRockB - cDeep[2]) * farStone;
          outSurface[q] = 0;
          outSurface[q + 1] = 0;
          outSurface[q + 2] = farRock;
          outSurface[q + 3] = farKind;
          outGroomFrame[g] = 0;
          outGroomFrame[g + 1] = 0;
        }
        fillBetween(r, az, outColors, outSurface);
        continue;
      }

      /* One-metre central differences are far below the route's hundred-
         metre wander wavelengths but broad enough to ignore float chatter.
         Both possible branch frames are row facts; choosing between them per
         vertex is then one compare and two array writes. */
      const frameLeft = groomFrameOriginAt(wz, -1);
      const frameRight = groomFrameOriginAt(wz, 1);
      const frameSlopeLeft = (groomFrameOriginAt(wz + 1, -1)
        - groomFrameOriginAt(wz - 1, -1)) * 0.5;
      const frameSlopeRight = (groomFrameOriginAt(wz + 1, 1)
        - groomFrameOriginAt(wz - 1, 1)) * 0.5;

      /* Altitude, and it is free. `ctx.base` is the grade's own integral,
         which is exactly how far below the top of the run this row lies, and
         the row context has already worked it out. Everything downhill of the
         snow line's lower stop reads one, so past about five kilometres of
         riding the altitude term has said all it has to say and the bands and
         the relief carry the mountain on their own. */
      const alt = smoothstep(P.snowLine[0], P.snowLine[1], -ctx.base);
      /* The altitude term saturates by design (see the head of the file);
         the chapter is what varies the pack for ever after: a glacier
         shelf sheds cover, a powder bowl deepens it. */
      const rowCover = P.base + P.altitude * alt + ctx.chapterCover;
      const bandZ = wz * P.band.freq;

      for (let c = 0; c < vertsX; c++, i++, p += 3, q += 4, g += 2) {
        const lx = sxs[c];
        const wx = ax + lx;
        const h = heights[i];

        outPositions[p] = lx;
        outPositions[p + 1] = h - ay;
        outPositions[p + 2] = lz;

        /* One of the rows in between (see `inBetween`): its own normal and
           groom frame, and its snowpack drawn in by `fillBetween` once the
           column's next full row is down. */
        if (inBetween(r, c, az)) {
          const cPrev = Math.max(0, c - 1);
          const cNext = Math.min(vertsX - 1, c + 1);
          const dx2 = sxs[cNext] - sxs[cPrev] || 1;
          const dx = (heights[r * vertsX + cNext] - heights[r * vertsX + cPrev]) / dx2;
          const dz = (heights[rNext * vertsX + c] - heights[rPrev * vertsX + c]) / dz2;
          const invNormal = 1 / hypot3(dx, 1, dz);
          outNormals[p] = -dx * invNormal;
          outNormals[p + 1] = invNormal;
          outNormals[p + 2] = -dz * invNormal;
          // Which fork this is, so the change-over lies on the island between them
          const rightSide = wx >= ctx.mid;
          outGroomFrame[g] = rightSide ? frameRight : frameLeft;
          outGroomFrame[g + 1] = rightSide ? frameSlopeRight : frameSlopeLeft;
          continue;
        }

        // Material and curvature are unchanged only when the whole five-point
        // stencil survived. Copy from the separate live buffers, never from a
        // partially written build or across the fog shortcut's boundary —
        // and only from a vertex that was worked out in full itself, which
        // the same lane strides at the same world point guarantee.
        const oldColumn = reuseColumns[c];
        if (reuseSurfaceRow && c > 0 && c + 1 < vertsX
          && oldColumn > 0 && oldColumn + 1 < vertsX
          && reuseColumns[c - 1] === oldColumn - 1
          && reuseColumns[c + 1] === oldColumn + 1
          && xStrides[oldColumn] === xStrides[c] && zStrides[oldRow] === zStrides[r]
          && heightReused[i] && heightReused[i - 1] && heightReused[i + 1]
          && heightReused[i - vertsX] && heightReused[i + vertsX]
          && lzSq + lx * lx < FOG_SKIP_SQ) {
          const old = oldRow * vertsX + oldColumn;
          const op = old * 3;
          const oldX = positions[op], oldZ = positions[op + 2];
          if (oldX * oldX + oldZ * oldZ < FOG_SKIP_SQ) {
            for (let a = 0; a < 3; a++) {
              outNormals[p + a] = normals[op + a];
              outColors[p + a] = colors[op + a];
            }
            for (let a = 0; a < 4; a++) outSurface[q + a] = surface[old * 4 + a];
            outGroomFrame[g] = groomFrame[old * 2];
            outGroomFrame[g + 1] = groomFrame[old * 2 + 1];
            reusedSurfaces++;
            surfaceReused[i] = 1;
            continue;
          }
        }

        const cPrev = Math.max(0, c - 1);
        const cNext = Math.min(vertsX - 1, c + 1);
        const dx2 = sxs[cNext] - sxs[cPrev] || 1;
        const dx = (heights[r * vertsX + cNext] - heights[r * vertsX + cPrev]) / dx2;
        const dz = (heights[rNext * vertsX + c] - heights[rPrev * vertsX + c]) / dz2;

        // The other half of the radial skip: the far corners of the fan, which
        // the row test above cannot reach because their row is well inside it.
        if (lzSq + lx * lx >= FOG_SKIP_SQ) {
          const invFar = 1 / hypot3(dx, 1, dz);
          outNormals[p] = -dx * invFar;
          outNormals[p + 1] = invFar;
          outNormals[p + 2] = -dz * invFar;
          /* Same nearest-branch rule as `heightIn`'s wall terms: inside a
             fork the flank fields belong to whichever branch is nearer, and
             measuring the side off the raw midline instead handed geometry
             built from one flank's noise the other flank's palette across
             up to a full split width of ground. */
          const farCentre = nearestWay(wx, ctx.ways, ctx.wayN);
          const farToCentre = Math.abs(wx - farCentre);
          const farSide = wx < farCentre;
          const farBroad = farSide ? ctx.wallBroadLeft : ctx.wallBroadRight;
          const farDetail = farSide ? ctx.wallDetailLeft : ctx.wallDetailRight;
          const farFlank = smoothstep(ctx.half + ctx.lipW * 0.55,
            ctx.half + ctx.lipW + 70, farToCentre)
            * smoothstep(5, 34, h - ctx.base);
          const farSteep = hypot2(-dx, grade - dz);
          const farRock = Math.max(
            smoothstep(0.48, 0.92, farSteep),
            farFlank * smoothstep(0.30, 0.95, farSteep)
              * (0.25 + 0.65 * farDetail),
          );
          const farKind = smoothstep(0.22, 0.78,
            farBroad * 0.62 + farDetail * 0.38);
          const farRockR = cSlate[1][0] + (cIron[1][0] - cSlate[1][0]) * farKind;
          const farRockG = cSlate[1][1] + (cIron[1][1] - cSlate[1][1]) * farKind;
          const farRockB = cSlate[1][2] + (cIron[1][2] - cSlate[1][2]) * farKind;
          const farStone = farRock * 0.86;
          outColors[p] = cDeep[0] + (farRockR - cDeep[0]) * farStone;
          outColors[p + 1] = cDeep[1] + (farRockG - cDeep[1]) * farStone;
          outColors[p + 2] = cDeep[2] + (farRockB - cDeep[2]) * farStone;
          outSurface[q] = 0;
          outSurface[q + 1] = 0;
          outSurface[q + 2] = farRock;
          outSurface[q + 3] = farKind;
          outGroomFrame[g] = 0;
          outGroomFrame[g + 1] = 0;
          continue;
        }

        /* Object-space curvature replaces the broad screen-space occlusion
           that used to band the lower frame. Uneven-grid second differences
           find real bowls and crests in the sampled heightfield; a restrained
           colour response then preserves those folds when diffuse light is
           nearly frontal. Because it follows metres of world geometry and is
           filtered by the same LOD mask, it cannot form display-row moire. */
        let curvature = 0;
        // And the same with the runnels taken back out, for `gullyHold`.
        let gullyCurve = 0;
        const hg = h + runnelCuts[i];
        if (c > 0 && c + 1 < vertsX) {
          const stepL = Math.abs(sxs[c] - sxs[cPrev]);
          const stepR = Math.abs(sxs[cNext] - sxs[c]);
          const iL = r * vertsX + cPrev;
          const iR = r * vertsX + cNext;
          const slopeL = (h - heights[iL]) / stepL;
          const slopeR = (heights[iR] - h) / stepR;
          curvature += 2 * (slopeR - slopeL) / (stepL + stepR);
          gullyCurve += 2 * ((heights[iR] + runnelCuts[iR] - hg) / stepR
            - (hg - heights[iL] - runnelCuts[iL]) / stepL) / (stepL + stepR);
        }
        if (r > 0 && r + 1 < vertsZ) {
          const stepB = Math.abs(szs[r] - szs[rPrev]);
          const stepF = Math.abs(szs[rNext] - szs[r]);
          const iB = rPrev * vertsX + c;
          const iF = rNext * vertsX + c;
          const slopeB = (h - heights[iB]) / stepB;
          const slopeF = (heights[iF] - h) / stepF;
          curvature += 2 * (slopeF - slopeB) / (stepB + stepF);
          gullyCurve += 2 * ((heights[iF] + runnelCuts[iF] - hg) / stepF
            - (hg - heights[iB] - runnelCuts[iB]) / stepB) / (stepB + stepF);
        }
        /* The new rider-scale pillows are deliberately low: geometry that
           stays believable under a board only moves a few pixels in profile.
           Let real object-space curvature carry more of their visual read.
           This remains tied to metres and the spectral LOD masks above, so it
           cannot reform the old screen-row bands or lower-frame moire. */
        const cavityShade = smoothstep(0.0006, 0.010, curvature) * 0.20;
        const crestLift = smoothstep(0.0008, 0.012, -curvature) * 0.070;

        /* Height-field normal at this sample. Using the finite differences
           already needed by the snow/rock palette makes this effectively free
           and, unlike averaging triangle faces, independent of which diagonal
           a graded cell happens to use. */
        const invNormal = 1 / hypot3(dx, 1, dz);
        outNormals[p] = -dx * invNormal;
        outNormals[p + 1] = invNormal;
        outNormals[p + 2] = -dz * invNormal;

        /* The horizontal part of the surface normal, taken against the grade
           rather than against flat — the whole hill is tilted, and a piste is
           not a cliff just for being a piste.

           That subtraction used to be an addition, and it was a real bug
           rather than a taste: the height rises with z and so does `gradeAt`,
           so `dz + grade` on perfectly groomed ground came to twice the
           grade — 0.64 at the top of the run and 0.47 in a mellow chapter —
           against a rock threshold that started at 0.5. Every steep chapter
           of the mountain therefore had a grey wash of stone mixed into its
           flattest snow, every mellow chapter had none, and nothing else on
           the hill could get a word in. It is also why aspect was never going
           to work until it was fixed: a bearing measured off a vector that is
           mostly the grade is a bearing that says "downhill" everywhere. */
        const sx = -dx;
        const sz = grade - dz;
        const steep = Math.sqrt(sx * sx + sz * sz);

        // Which way this face is turned, against the bearing the sun spends
        // its day around, and normalised so it is a direction and not a
        // steepness. The constant keeps flat ground — where there is no
        // meaningful aspect at all — from being handed a loud one.
        const face = (sx * P.sunX + sz * P.sunZ) / (steep + 0.22);

        // How far above the plane the grade says this row should be on. In
        // the corridor that is the ridge and roll octaves, so it reads as
        // crests and hollows; outside it, it is the lip and then the wall.
        const relief = h - ctx.base;

        // Which stretch of mountain this is. Sheared, so the strata run
        // across the hill on the diagonal rather than squarely, and two
        // octaves so a band has a grain as well as an edge.
        const bu = bandZ + wx * P.band.shear * P.band.freq;
        const band = noise1(bu, P.band.seed) * 0.68
          + noise1(bu * 3.1 + 11.3, P.band.seed + 4) * 0.32;

        // Machine-compacted snow, measured to whichever branch is nearer, so
        // both sides of a route island get the same hardpack response. The
        // branch centre itself is kept: every side-keyed field below must
        // agree with `heightIn`, which keys its walls off the nearest
        // branch, not the raw midline.
        const nearCentre = nearestWay(wx, ctx.ways, ctx.wayN);
        const toCentre = Math.abs(wx - nearCentre);
        /* Corduroy exists only on the ribbon the groomer actually drove —
           the guide line through the gates — while the corridor around it
           is regular skied-in snow: still compacted enough to keep most of
           its cover, but matte, and with no machine pattern on it. */
        const corridorMask = 1 - smoothstep(ctx.half - 4, ctx.half + 10, toCentre);
        const ribbon = 1 - smoothstep(guide.tol - 3, guide.tol + 6,
          Math.abs(wx - ctx.guideX));
        const groomed = ribbon * corridorMask;
        const pisteCover = corridorMask * (0.55 + 0.45 * ribbon);

        /* The budget. Everything above, summed and then clamped — summed
           rather than multiplied because a product crowds towards the middle
           and never reaches either end, and the ends are the whole point:
           ground that is genuinely bare and ground that is genuinely buried.

           The groomed term is last and it is the one that is not about
           weather. A piste is a machine's work: that snow was put there and
           is kept there, which is exactly why a real high-alpine run is a
           white ribbon laid across bare rock — and why the route stays
           legible here after the mountain around it has gone to stone. */
        const cover = clamp01(rowCover
          + P.bandWeight * (band * 2 - 1)
          - P.crestWeight * smoothstep(P.crest[0], P.crest[1], relief)
            * smoothstep(0.12, 0.70, steep)
          - P.scourWeight * smoothstep(P.scour[0], P.scour[1], relief)
            * smoothstep(0.38, 1.10, steep)
          + P.driftWeight * (1 - smoothstep(P.drift[0], P.drift[1], relief))
          - P.aspectWeight * (face > 0 ? face : 0)
          + P.shadeWeight * (face < 0 ? -face : 0)
          + P.groomed * pisteCover);

        /* Rock, which is not a separate decision from the snow — it is where
           the snow ran out. Two ways for that to happen: the ground got too
           steep to hold what little it had, and the ground had nothing to
           hold in the first place. The first threshold slides with the cover,
           because thin snow slides off slopes deep snow sits on quite
           happily, and that is one phenomenon and so it is one term. */
        /* Broad flank outcrops. The containment wall eventually lies back to
           a modest grade, so steepness alone reburied its largest visible
           faces in a smooth white sheet. The same kilometre-scale material
           band and side-specific geology that shape the wall expose coherent
           ribs through that snow. Nothing is screen-space and nothing moves
           with the sun; it is a fixed property of the terrain.

           Hoisted above the rock terms because `steepRock` needs it too. It
           used to be computed after them and therefore could not reach the
           one term that matters most on the biggest thing in frame. */
        const sideDetail = wx < nearCentre
          ? ctx.wallDetailLeft : ctx.wallDetailRight;
        const outcropBand = smoothstep(0.30, 0.70,
          band * 0.55 + sideDetail * 0.45);
        const slip = P.slip[0] + P.hold * cover;
        /* …and the steep face keeps snow in its ledges.

           This term saturates at one across the whole containment wall, and
           because the four rock reasons are combined with `Math.max` a
           saturated `steepRock` overrode every other one — including the
           outcrop field that exists precisely to stop a face reading as a
           single material. The result was the largest object on the screen
           rendered as one flat slab of brown with no variation anywhere in
           it, which is the honest description of what a real face never
           looks like: rock steep enough to shed a snowfield still holds it
           on every bench, ledge and hollow, and those are what give a
           mountainside its shape at distance. Modulated by the same field
           the flank band already uses, so the two agree about where the
           geology is rather than each inventing its own. */
        /* Mountain cliff rock on steep faces and containment flanks */
        const steepRock = smoothstep(slip, slip + (P.slip[1] - P.slip[0]) * 0.85, steep)
          * (0.65 + 0.35 * outcropBand);
        const thinRock = smoothstep(P.thin[0], P.thin[1], cover)
          * smoothstep(0.18, 0.65, steep);
        const zoneRock = smoothstep(ctx.half + ctx.powderW + 4,
          ctx.half + ctx.powderW + 18, toCentre)
          * (0.08 + 0.40 * outcropBand);
        /* The side mountain walls: steep rocky cliff faces framing the valley */
        const flank = smoothstep(ctx.half + ctx.bandW * 0.5,
          ctx.half + ctx.bandW + ctx.lipW + 32, toCentre);
        const flankRock = flank * smoothstep(5, 24, relief)
          * smoothstep(0.22, 0.75, steep) * (0.35 + 0.65 * outcropBand);
        /* Wind scours the ribs. A face's convex ribs and arêtes lose their
           snow to the wind long before its hollows do, and those dark lines
           down the snow are most of what makes a mountainside read as one at
           a distance. Curvature is the lattice's own, so it is there on the
           widest cells wherever the ribs are. */
        const ridgeRock = flank * smoothstep(5, 24, relief)
          * smoothstep(0.003, 0.015, -curvature)
          * smoothstep(0.10, 0.40, steep) * (0.45 + 0.55 * outcropBand);
        /* No stone inside the corridor at all — the physics has no plate of
           rock under three centimetres of snow in its model, so the picture
           must not either. Outside it, all four reasons apply, except in the
           hollows, where whatever slid off the ribs either side is lying. A
           scoured face used to be stone from edge to edge, and in shade, with
           its plates mipped to their mean, that read as one smooth blue dome;
           snow in its gullies draws the couloirs down it. The runnels are
           left out of the hollows: they are a regular fluting, and snow in
           every channel drew a comb down the lower face wherever the cells
           were fine enough to carry them.

           The hold is graded and broken up. It came on over so little
           curvature that a broad channel's floor went to full snow inside
           one far cell, a straight, ruled stripe down the face. Now it
           builds across the hollow's whole concave width, so a couloir fades
           into the rock either side, and a noise twice as long down the
           fall line as across it scales the curvature it is judged on, so
           the snow lies in tongues and fans with stone showing between
           them. Only asked where it can change anything. */
        const bare = Math.max(steepRock, thinRock, zoneRock, flankRock);
        let gullyHold = 0;
        if (bare > 0 && gullyCurve * 1.5 > P.gully[0]) {
          // Half to one and a half times the curvature, by the patchwork
          const patch = 0.5 + noise2(wx * 0.05, wz * 0.025, 517);
          gullyHold = smoothstep(P.gully[0], P.gully[1], gullyCurve * patch);
        }
        const rock = (1 - corridorMask) * Math.max(bare * (1 - gullyHold), ridgeRock);

        /* Snow, along the axis of what it has been through rather than of how
           bright it is. Deep cover is soft and pale; thin cover is what the
           wind left, which is névé, which is ice, which is blue. Then a
           lift towards the shade stop for the broad wind-packed patches and
           for faces turned away from where the sun goes — snow lying in the
           mountain's own shadow is the bluest thing on it. */
        /* Albedo describes snowpack, not a lamp. The old lee-face term baked a
           permanent cobalt shadow into the vertex colour and the live sun,
           hemisphere, terrain horizon and post grade all shaded it again.
           Broad wind crust keeps the material variation, but its direction is
           now free to respond honestly when the sun moves across the sky. */
        const packField = noise2(wx * 0.02, wz * 0.02, 7);
        const icy = clamp01((1 - smoothstep(P.pack[0], P.pack[1], cover))
          + ctx.chapterIcy * (1 - pisteCover) * (0.45 + 0.55 * packField));
        /* Wind crust and the broad pack mottle are both things that happen to
           snow nobody is maintaining, and the machine takes out both. The
           suppression used to be `groomed` — the corduroy ribbon alone, sixteen
           metres of a fifty-metre run — so four fifths of the piste kept a
           wind-crust dimming it has not had since the last time a groomer drove
           over it. It is `pisteCover` now, which is the whole corridor with the
           ribbon weighted highest, and the mottle goes with it: a tilled
           surface is uniform, and the patchiness that gives the open mountain
           its shape is exactly what a piste does not have. */
        const crust = (1 - pisteCover) * icy * (0.35 + 0.65 * packField);
        const dim = packField * 0.18 * (1 - 0.75 * pisteCover) + crust * 0.14;
        let cr = cDeep[0] + (cIce[0] - cDeep[0]) * icy;
        let cg = cDeep[1] + (cIce[1] - cDeep[1]) * icy;
        let cb = cDeep[2] + (cIce[2] - cDeep[2]) * icy;
        cr += (cShade[0] - cr) * dim;
        cg += (cShade[1] - cg) * dim;
        cb += (cShade[2] - cb) * dim;
        cr += (cShade[0] - cr) * cavityShade;
        cg += (cShade[1] - cg) * cavityShade;
        cb += (cShade[2] - cb) * cavityShade;
        cr += (cDeep[0] - cr) * crestLift;
        cg += (cDeep[1] - cg) * crestLift;
        cb += (cDeep[2] - cb) * crestLift;
        /* …and then the piste is lifted off the top of the snow axis entirely.

           Everything above this line is a scale of what the weather has done to
           the ground, and `deep` is its bright end. A maintained run is not on
           that scale at all, so it gets its own stop above it — and it is taken
           after the relief terms rather than before them, because `crestLift`
           pulls towards `deep` and would otherwise spend part of its lift
           dragging the piste back down its own axis.

           Scaled by `pisteCover`, so the corduroy is the brightest of it, the
           corridor around the ribbon most of the way there, and the fade dies
           exactly where the mask does — which is the same edge the crown is
           standing on, so the tonal step and the geometric one are one step. */
        const lift = pisteCover * P.groomLift;
        if (lift > 0.002) {
          cr += (cGroom[0] - cr) * lift;
          cg += (cGroom[1] - cg) * lift;
          cb += (cGroom[2] - cb) * lift;
        }
        const cavityValue = 1 - cavityShade * 0.70;
        cr *= cavityValue;
        cg *= cavityValue;
        cb *= cavityValue;

        const rockKind = smoothstep(0.34, 0.72, band);
        if (rock > 0.002) {
          /* Rock catches the light along its ridges and holds none of it in
             the clefts, which is most of what makes a cliff read as rock.

             And which rock is the band's decision, so a stretch of mountain
             is made of one stone all the way through instead of every cliff
             on the hill being the same grey. That was the complaint that is
             hardest to argue with: a single stone colour makes a hundred
             separate cliffs read as one repeated asset. */
          const mottle = noise2(wx * 0.16, wz * 0.16, 11);
          const d0 = cSlate[0], d1 = cSlate[1], w0 = cIron[0], w1 = cIron[1];
          const lo0 = d0[0] + (w0[0] - d0[0]) * rockKind;
          const lo1 = d0[1] + (w0[1] - d0[1]) * rockKind;
          const lo2 = d0[2] + (w0[2] - d0[2]) * rockKind;
          const hi0 = d1[0] + (w1[0] - d1[0]) * rockKind;
          const hi1 = d1[1] + (w1[1] - d1[1]) * rockKind;
          const hi2 = d1[2] + (w1[2] - d1[2]) * rockKind;
          cr += (lo0 + (hi0 - lo0) * mottle - cr) * rock;
          cg += (lo1 + (hi1 - lo1) * mottle - cg) * rock;
          cb += (lo2 + (hi2 - lo2) * mottle - cb) * rock;
        }

        /* Thin wind slab and machine-compacted piste carry the sharper ice
           reflection. Deep snow keeps a small value because its crystal
           facets still return the sun; exposed rock gets none. This stays a
           continuous vertex field, so the light travels in broad patches
           rather than sparkling at screen-pixel frequency. */
        const reliefReflect = clamp01(1 - cavityShade * 2.1 + crestLift * 1.4);
        outSurface[q] = clamp01(0.16 + icy * 0.78 + groomed * 0.16)
          * (1 - rock) * reliefReflect;
        // Corduroy belongs only to snow. Keeping rock out here makes the
        // fragment mask independent of the palette's luminance threshold.
        outSurface[q + 1] = groomed * (1 - rock);
        outSurface[q + 2] = rock;
        outSurface[q + 3] = rockKind;
        const frameRightSide = wx >= ctx.mid;
        outGroomFrame[g] = frameRightSide ? frameRight : frameLeft;
        outGroomFrame[g + 1] = frameRightSide ? frameSlopeRight : frameSlopeLeft;

        outColors[p] = cr;
        outColors[p + 1] = cg;
        outColors[p + 2] = cb;
      }
      fillBetween(r, az, outColors, outSurface);
    }
  }

  /* A whole lattice straight into the live surface: the first frame, a
     restart, and the worker's replica catching up with a surface the main
     thread laid down itself. There is no live surface to reuse or walk from,
     only heights. `cold` forgets those too. */
  function fill(ax, az, ay, cold = false) {
    if (cold) heightsReady = false;
    prepareHeightReuse(ax, az, NaN, NaN, undefined);
    fillHeightRows(ax, az, 0, vertsZ);
    fillSurfaceRows(
      ax, az, ay, positions, normals, colors, surface, groomFrame,
      0, vertsZ,
    );
  }

  // The finished build becomes the live surface, and the live surface the
  // next build's scratch. Every commit, on either thread, is this swap.
  function commitSurface() {
    [positions, buildPositions] = [buildPositions, positions];
    [normals, buildNormals] = [buildNormals, normals];
    [colors, buildColors] = [buildColors, colors];
    [surface, buildSurface] = [buildSurface, surface];
    [groomFrame, buildGroomFrame] = [buildGroomFrame, groomFrame];
  }

  /* A build the worker finished, taken in exactly as `fillHeightRows` and
     `fillSurfaceRows` would have left it: its heights and its surface in
     place of this lattice's scratch. Returns the arrays it displaced, which
     nothing here reads again, so the worker can fill them next time. */
  function adopt(result, ax, az) {
    const spent = [heights, runnelCuts, buildPositions, buildNormals,
      buildColors, buildSurface, buildGroomFrame];
    ({ heights, runnelCuts } = result);
    [buildPositions, buildNormals, buildColors, buildSurface,
      buildGroomFrame] = result.surface;
    heightsReady = true;
    heightsSeed = result.seed;
    heightsAnchorX = ax;
    heightsAnchorZ = az;
    reusedHeights = result.reusedHeights;
    reusedSurfaces = result.reusedSurfaces;
    return spent;
  }

  // …and one half of its geomorph, in place of deltas that have played out.
  function adoptMorph(deltas) {
    const spent = [morphDY, morphDN, morphDC, morphDS];
    [morphDY, morphDN, morphDC, morphDS] = deltas;
    return spent;
  }

  function clearMorph() {
    morphDY.fill(0);
    morphDN.fill(0);
    morphDC.fill(0);
    morphDS.fill(0);
  }

  // Rows `rowFrom` to `rowTo` of one stage of a build. The stages are listed
  // above `startLead`; 3 and 4 are waits and have no rows.
  function buildRows(stage, ax, az, ay, rowFrom, rowTo) {
    if (stage === 0) {
      fillHeightRows(ax, az, rowFrom, rowTo);
    } else if (stage === 1) {
      fillSurfaceRows(
        ax, az, ay, buildPositions, buildNormals, buildColors, buildSurface,
        buildGroomFrame, rowFrom, rowTo,
      );
    } else if (stage === 2) {
      fillLeadRows(rowFrom, rowTo);
    } else if (stage === 5) {
      foldLeadRows(rowFrom, rowTo);
    } else {
      fillMorphRows(rowFrom, rowTo);
    }
  }

  return {
    vertsX,
    vertsZ,
    get positions() { return positions; },
    get normals() { return normals; },
    get colors() { return colors; },
    get surface() { return surface; },
    get groomFrame() { return groomFrame; },
    // The five in the order above, as the next commit will show them
    get nextSurface() {
      return [buildPositions, buildNormals, buildColors, buildSurface, buildGroomFrame];
    },
    get heights() { return heights; },
    get runnelCuts() { return runnelCuts; },
    get morphDY() { return morphDY; },
    get morphDN() { return morphDN; },
    get morphDC() { return morphDC; },
    get morphDS() { return morphDS; },
    get morphSource() { return morphSource; },
    get reusedHeights() { return reusedHeights; },
    get reusedSurfaces() { return reusedSurfaces; },
    prepareHeightReuse,
    buildRows,
    fill,
    commitSurface,
    adopt,
    adoptMorph,
    clearMorph,
  };
}

export function createTerrain(THREE, shading, maxAnisotropy = 1) {
  const { spacing } = TERRAIN;

  const count = vertsX * vertsZ;

  /* The palette, unpacked into plain numbers.

     `THREE.Color` is what these are written as, because a hex string is the
     only form of a colour anybody can read — but its `lerp` is a method call
     on an object and the colour pass is the innermost loop in this file, so
     the values are pulled out into flat triples once and the loop does its
     own arithmetic. Six mixes per vertex that used to be six method calls.
     And they are pulled out here, where three is, because the lattice that
     mixes them also runs in a worker that never imports it.

     SNOW IS NEVER WHITE, and the numbers themselves are in `SNOWPACK`. */
  const rgb = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
  const P = SNOWPACK;
  const palette = {
    cDeep: rgb(P.deep),
    cGroom: rgb(P.groom),
    cIce: rgb(P.ice),
    cShade: rgb(P.shade),
    cSlate: [rgb(P.slate[0]), rgb(P.slate[1])],
    cIron: [rgb(P.iron[0]), rgb(P.iron[1])],
  };
  const lattice = createLattice(terrainLayout(), palette);

  const indices = groundTriangles();

  /* ------------------------------------------------------------------------
     THE SUN'S SHADOW, as a world-fixed horizon cache

     The render mesh is camera-centred and graded; lighting must be neither.
     A five-by-six torus of canonical 96 m tiles is sampled directly in world
     coordinates — five across the run, six along it, the extra tile resident
     downhill. Its 32 sun bearings are complete before the first frame.
     Later, a module worker prepares only the row or column entering the
     wanted window ~288 m out and writes it into a slot whose previous world
     tile is equally far behind; the shader's fade radius (shading.js,
     `2·tileSpan − 6` = 186 m) sits inside the two-tile residency guarantee,
     so a texel that can be seen never changes. That was the claim before,
     too, but with a square torus the incoming row appeared exactly at the
     192 m guarantee with no worker lead — at speed its install landed
     visibly, a 96 m square of slope changing its shadow ahead of the rider.
     ------------------------------------------------------------------------ */
  const shadeDirections = SHADE.directions;
  const shadeSpacing = (2 * SHADE.half) / SHADE.size;
  const shadeTileSamples = SHADE.tileSamples;
  const shadeTileGridX = SHADE.tileGrid;
  const shadeTileGridZ = SHADE.tileGrid + SHADE.tileGridAhead;
  const shadeTileSpan = shadeTileSamples * shadeSpacing;
  const shadePageSamplesX = shadeTileSamples * shadeTileGridX;
  const shadePageSamplesZ = shadeTileSamples * shadeTileGridZ;
  const shadePageSpanX = shadePageSamplesX * shadeSpacing;
  const shadePageSpanZ = shadePageSamplesZ * shadeSpacing;
  const shadeLayerSamplesX = shadePageSamplesX + 2; // one wrapped gutter each side
  const shadeLayerSamplesZ = shadePageSamplesZ + 2;
  const shadeDirectionCols = SHADE.directionGrid[0];
  const shadeDirectionRows = SHADE.directionGrid[1];
  const shadeAtlasWidth = shadeLayerSamplesX * shadeDirectionCols;
  const shadeAtlasHeight = shadeLayerSamplesZ * shadeDirectionRows;
  const shadeAtlasData = new Uint16Array(shadeAtlasWidth * shadeAtlasHeight * 2);
  const shadeHeightData = new Uint16Array(shadePageSamplesX * shadePageSamplesZ);
  const shadeTexture = new THREE.DataTexture(
    shadeAtlasData, shadeAtlasWidth, shadeAtlasHeight,
    THREE.RGFormat, THREE.HalfFloatType,
  );
  shadeTexture.colorSpace = THREE.NoColorSpace;
  shadeTexture.minFilter = THREE.LinearFilter;
  shadeTexture.magFilter = THREE.LinearFilter;
  shadeTexture.wrapS = THREE.ClampToEdgeWrapping;
  shadeTexture.wrapT = THREE.ClampToEdgeWrapping;
  shadeTexture.generateMipmaps = false;
  /* A whole upload of the atlas is four megabytes, and it used to happen
     every time the worker handed in a row of tiles — a hitch every hundred
     metres or so. A tile only changes its own band of rows in each layer
     (and the layers' wrapped gutters), so those rows are all that is sent,
     unless a whole upload is still owed: three uploads only the ranges when
     there are any, the first upload included. */
  let shadeFullPending = true;
  shadeTexture.onUpdate = () => { shadeFullPending = false; };
  function uploadShadeAtlas() {
    shadeTexture.clearUpdateRanges();
    shadeFullPending = true;
    shadeTexture.needsUpdate = true;
  }
  function uploadShadeRows(pageRow0, pageRows) {
    if (shadeFullPending) {
      shadeTexture.needsUpdate = true;
      return;
    }
    /* three counts a texture range in four elements per texel whatever
       the format (WebGLTextures divides start and count by four), and only
       merges a range within one row: so one range per atlas row, in those
       units. */
    const addRow = (y) => shadeTexture.addUpdateRange(y * shadeAtlasWidth * 4, shadeAtlasWidth * 4);
    for (let row = 0; row < shadeDirectionRows; row++) {
      const oy = row * shadeLayerSamplesZ;
      addRow(oy);
      for (let y = 0; y < pageRows; y++) addRow(oy + 1 + pageRow0 + y);
      addRow(oy + shadePageSamplesZ + 1);
    }
    shadeTexture.needsUpdate = true;
  }
  const shadeHeightTexture = new THREE.DataTexture(
    shadeHeightData, shadePageSamplesX, shadePageSamplesZ,
    THREE.RedFormat, THREE.HalfFloatType,
  );
  shadeHeightTexture.colorSpace = THREE.NoColorSpace;
  shadeHeightTexture.minFilter = THREE.LinearFilter;
  shadeHeightTexture.magFilter = THREE.LinearFilter;
  shadeHeightTexture.wrapS = THREE.RepeatWrapping;
  shadeHeightTexture.wrapT = THREE.RepeatWrapping;
  shadeHeightTexture.generateMipmaps = false;

  // Geometric distances preserve the old near detail and cover the same reach.
  const shadeStep = new Float64Array(SHADE.steps);
  {
    let total = 0;
    const growth = 1.34;
    let s = 1;
    for (let k = 0; k < SHADE.steps; k++) { total += s; s *= growth; }
    let d = 0;
    s = SHADE.reach / total;
    for (let k = 0; k < SHADE.steps; k++) {
      d += s;
      shadeStep[k] = d;
      s *= growth;
    }
  }
  const shadowSpec = {
    tileSamples: shadeTileSamples,
    spacing: shadeSpacing,
    directions: shadeDirections,
    azimuth: SHADE.azimuth,
    steps: Array.from(shadeStep),
    // Broad side mountains cast onto the run from beyond the 160 m near
    // march. Three coarse probes add reach without enlarging its dense halo.
    farSteps: [SHADE.reach * 1.5, SHADE.reach * 2.25, SHADE.reach * 3.375],
    farSpacing: shadeSpacing * 4,
    raise: SHADE.raise,
    gradeBase: GRADE.base,
    // Workers have a separate module realm and therefore a separate copy of
    // noise.js state. Carry the chosen mountain seed with every batch so an
    // off-screen tile is bit-identical to the canonical height field here.
    worldSeed: getWorldSeed(),
  };
  const mod = (v, n) => ((v % n) + n) % n;
  const EMPTY_TILE = -2147483648;
  const slotTileX = new Int32Array(shadeTileGridX * shadeTileGridZ);
  const slotTileZ = new Int32Array(shadeTileGridX * shadeTileGridZ);
  slotTileX.fill(EMPTY_TILE);
  slotTileZ.fill(EMPTY_TILE);
  const wantedSlot = new Array(shadeTileGridX * shadeTileGridZ).fill('');
  const pendingShadeTiles = new Set();
  let shadeWorker = null;
  let shadeWorkerBatch = 0;
  let shadeWorkerHealthy = true;
  let shadeHealth = 1;
  let shadeReady = false;
  let shadeCenterX = NaN;
  let shadeCenterZ = NaN;
  let sunLevel = 1;

  const slotIndex = (tx, tz) => mod(tz, shadeTileGridZ) * shadeTileGridX
    + mod(tx, shadeTileGridX);
  const tileKey = (tx, tz) => `${tx}:${tz}`;

  function copyRG(src, srcIndex, dst, dstIndex) {
    dst[dstIndex] = src[srcIndex];
    dst[dstIndex + 1] = src[srcIndex + 1];
  }

  /* Direction layers carry a one-texel wrapped gutter. Without it, bilinear
     filtering at the torus seam would blend the last spatial texel with the
     next sun bearing in the 2D atlas. */
  function refreshShadeGutters() {
    for (let direction = 0; direction < shadeDirections; direction++) {
      const ox = (direction % shadeDirectionCols) * shadeLayerSamplesX;
      const oy = Math.floor(direction / shadeDirectionCols) * shadeLayerSamplesZ;
      for (let y = 1; y <= shadePageSamplesZ; y++) {
        const left = ((oy + y) * shadeAtlasWidth + ox) * 2;
        const first = ((oy + y) * shadeAtlasWidth + ox + 1) * 2;
        const last = ((oy + y) * shadeAtlasWidth + ox + shadePageSamplesX) * 2;
        const right = ((oy + y) * shadeAtlasWidth + ox + shadePageSamplesX + 1) * 2;
        copyRG(shadeAtlasData, last, shadeAtlasData, left);
        copyRG(shadeAtlasData, first, shadeAtlasData, right);
      }
      const top = oy * shadeAtlasWidth + ox;
      const firstRow = (oy + 1) * shadeAtlasWidth + ox;
      const lastRow = (oy + shadePageSamplesZ) * shadeAtlasWidth + ox;
      const bottom = (oy + shadePageSamplesZ + 1) * shadeAtlasWidth + ox;
      for (let x = 0; x < shadeLayerSamplesX; x++) {
        copyRG(shadeAtlasData, (lastRow + x) * 2, shadeAtlasData, (top + x) * 2);
        copyRG(shadeAtlasData, (firstRow + x) * 2, shadeAtlasData, (bottom + x) * 2);
      }
    }
  }

  function installShadowRegion(result, publish = true) {
    const { originTileX, originTileZ, tilesX, tilesZ, width, height } = result;
    const pageX = mod(originTileX * shadeTileSamples, shadePageSamplesX);
    const pageZ = mod(originTileZ * shadeTileSamples, shadePageSamplesZ);
    // World rows are contiguous except at the atlas torus seam. Split there
    // and copy the typed ranges without per-texel modulo and channel writes.
    for (let y = 0; y < height; y++) {
      const py = (pageZ + y) % shadePageSamplesZ;
      for (let x = 0, px = pageX; x < width; px = 0) {
        const n = Math.min(width - x, shadePageSamplesX - px);
        const src = y * width + x;
        shadeHeightData.set(result.ground.subarray(src, src + n), py * shadePageSamplesX + px);
        x += n;
      }
    }
    for (let direction = 0; direction < shadeDirections; direction++) {
      const ox = (direction % shadeDirectionCols) * shadeLayerSamplesX + 1;
      const oy = Math.floor(direction / shadeDirectionCols) * shadeLayerSamplesZ + 1;
      const srcBase = direction * width * height * 2;
      for (let y = 0; y < height; y++) {
        const py = (pageZ + y) % shadePageSamplesZ;
        for (let x = 0, px = pageX; x < width; px = 0) {
          const n = Math.min(width - x, shadePageSamplesX - px);
          const src = srcBase + (y * width + x) * 2;
          const dst = ((oy + py) * shadeAtlasWidth + ox + px) * 2;
          shadeAtlasData.set(result.horizon.subarray(src, src + n * 2), dst);
          x += n;
        }
      }
    }
    for (let z = 0; z < tilesZ; z++) {
      for (let x = 0; x < tilesX; x++) {
        const tx = originTileX + x;
        const tz = originTileZ + z;
        const slot = slotIndex(tx, tz);
        slotTileX[slot] = tx;
        slotTileZ[slot] = tz;
      }
    }
    if (publish) {
      refreshShadeGutters();
      uploadShadeAtlas();
      shadeHeightTexture.needsUpdate = true;
    }
  }

  function publishShadowCache() {
    const u = shading.uniforms;
    u.uShadeMap.value = shadeTexture;
    u.uShadeHeightMap.value = shadeHeightTexture;
    uploadShadeAtlas();
    shadeHeightTexture.needsUpdate = true;
  }

  function startShadeWorker() {
    if (shadeWorker) return;
    if (typeof Worker === 'undefined') {
      shadeWorkerHealthy = false;
      return;
    }
    try {
      shadeWorker = new Worker(
        new URL('./shadow-worker.js', import.meta.url), { type: 'module' },
      );
      shadeWorkerHealthy = true;
      shadeWorker.onmessage = (event) => {
        if (event.data.worldSeed !== shadowSpec.worldSeed) return;
        /* Every reply is processed, whatever batch it came from. A bake is a
           pure function of the tile and the world seed, and the per-result
           `wantedSlot` test below already rejects tiles the window has moved
           off. The old `id !== shadeWorkerBatch` gate dropped a superseded
           batch wholesale — but its tiles stayed in `pendingShadeTiles`, so
           a tile that was still wanted was never re-queued (pending) and
           never installed (dropped): a stale horizon square riding along in
           the visible window until the next big teleport rebuilt everything.
           Two boundary crossings inside one worker turnaround was all it
           took, which is ordinary riding speed. */
        const dirtyRows = [];
        for (const result of event.data.results) {
          const { tile, horizon, ground } = result;
          const key = tileKey(tile.x, tile.z);
          pendingShadeTiles.delete(key);
          const slot = slotIndex(tile.x, tile.z);
          if (wantedSlot[slot] !== key) continue;
          installShadowRegion({
            originTileX: tile.x,
            originTileZ: tile.z,
            tilesX: 1,
            tilesZ: 1,
            width: shadeTileSamples,
            height: shadeTileSamples,
            horizon,
            ground,
          }, false);
          const row0 = mod(tile.z * shadeTileSamples, shadePageSamplesZ);
          if (!dirtyRows.includes(row0)) dirtyRows.push(row0);
        }
        if (dirtyRows.length) {
          refreshShadeGutters();
          for (const row0 of dirtyRows) uploadShadeRows(row0, shadeTileSamples);
          shadeHeightTexture.needsUpdate = true;
        }
      };
      shadeWorker.onerror = () => {
        shadeWorker?.terminate();
        shadeWorker = null;
        pendingShadeTiles.clear();
        /* Never let stale torus slots masquerade as another stretch of
           mountain. Module workers are expected on the WebGL2 target, but a
           CSP/import/runtime failure degrades by fading the optional terrain
           self-shadow; dynamic object shadows and all lighting remain live. */
        shadeWorkerHealthy = false;
      };
    } catch {
      shadeWorker = null;
      shadeWorkerHealthy = false;
    }
  }

  /* The wanted window: symmetric across the run, one extra tile downhill
     (travel is towards −z), matching the atlas's 5×6 torus. */
  const shadeRadiusX = (shadeTileGridX - 1) >> 1;
  const shadeBehindZ = (SHADE.tileGrid - 1) >> 1;
  const shadeAheadZ = shadeBehindZ + SHADE.tileGridAhead;

  function queueShadowTiles(centerX, centerZ) {
    if (!shadeWorker) {
      shadeWorkerHealthy = false;
      return;
    }
    const tiles = [];
    for (let tz = centerZ - shadeAheadZ; tz <= centerZ + shadeBehindZ; tz++) {
      for (let tx = centerX - shadeRadiusX; tx <= centerX + shadeRadiusX; tx++) {
        const slot = slotIndex(tx, tz);
        const key = tileKey(tx, tz);
        wantedSlot[slot] = key;
        if (slotTileX[slot] === tx && slotTileZ[slot] === tz) continue;
        if (pendingShadeTiles.has(key)) continue;
        pendingShadeTiles.add(key);
        tiles.push({ x: tx, z: tz });
      }
    }
    if (!tiles.length) return;
    shadeWorker.postMessage({
      id: ++shadeWorkerBatch,
      tiles,
      spec: shadowSpec,
    });
  }

  /* A restart on the same mountain keeps what the torus already holds: it is
     world-fixed, so only tiles missing from the new window are built — here
     where the chase camera can see them, by the worker for the row behind it.
     Rebuilding all thirty froze every restart for half a second. */
  function recentreShadowCache(x, z) {
    startShadeWorker();
    shadeCenterX = Math.floor(x / shadeTileSpan);
    shadeCenterZ = Math.floor(z / shadeTileSpan);
    const missing = [];
    for (let tz = shadeCenterZ - shadeAheadZ; tz <= shadeCenterZ + shadeBehindZ; tz++) {
      for (let tx = shadeCenterX - shadeRadiusX; tx <= shadeCenterX + shadeRadiusX; tx++) {
        const slot = slotIndex(tx, tz);
        wantedSlot[slot] = tileKey(tx, tz);
        if (slotTileX[slot] === tx && slotTileZ[slot] === tz) continue;
        if (shadeWorker && tz > shadeCenterZ + 1) continue;
        missing.push({ x: tx, z: tz });
      }
    }
    if (missing.length) {
      for (const { tile, horizon, ground } of buildShadowTiles(shadowSpec, missing, heightAt)) {
        installShadowRegion({
          originTileX: tile.x,
          originTileZ: tile.z,
          tilesX: 1,
          tilesZ: 1,
          width: shadeTileSamples,
          height: shadeTileSamples,
          horizon,
          ground,
        }, false);
      }
      refreshShadeGutters();
      uploadShadeAtlas();
      shadeHeightTexture.needsUpdate = true;
    }
    queueShadowTiles(shadeCenterX, shadeCenterZ);
  }

  function initializeShadowCache(x, z) {
    if (shadeReady && shadowSpec.worldSeed === getWorldSeed()) {
      recentreShadowCache(x, z);
      return;
    }
    shadowSpec.worldSeed = getWorldSeed();
    /* Residency is centred on the tile containing the rider, with the
       6-deep torus's extra tile resident downhill. When the centre tile
       changes, the slot being replaced held a tile three complete rows
       (288 m) behind, and the incoming row is equally far ahead — both far
       outside the 186 m fade the shader applies — and the worker gets a
       whole tile of travel as lead time before its result could matter. */
    pendingShadeTiles.clear();
    ++shadeWorkerBatch;
    shadeCenterX = Math.floor(x / shadeTileSpan);
    shadeCenterZ = Math.floor(z / shadeTileSpan);
    const result = buildShadowRegion({
      ...shadowSpec,
      originTileX: shadeCenterX - shadeRadiusX,
      originTileZ: shadeCenterZ - shadeAheadZ,
      tilesX: shadeTileGridX,
      tilesZ: shadeTileGridZ,
    }, heightAt);
    installShadowRegion(result);
    for (let tz = shadeCenterZ - shadeAheadZ; tz <= shadeCenterZ + shadeBehindZ; tz++) {
      for (let tx = shadeCenterX - shadeRadiusX; tx <= shadeCenterX + shadeRadiusX; tx++) {
        wantedSlot[slotIndex(tx, tz)] = tileKey(tx, tz);
      }
    }
    shadeReady = true;
    publishShadowCache();
    startShadeWorker();
  }

  function updateShadowCache(x, z) {
    if (!shadeReady) {
      initializeShadowCache(x, z);
      return;
    }
    const cx = Math.floor(x / shadeTileSpan);
    const cz = Math.floor(z / shadeTileSpan);
    if (cx === shadeCenterX && cz === shadeCenterZ) return;
    if (Math.abs(cx - shadeCenterX) > 1 || Math.abs(cz - shadeCenterZ) > 1) {
      initializeShadowCache(x, z);
      return;
    }
    shadeCenterX = cx;
    shadeCenterZ = cz;
    queueShadowTiles(cx, cz);
  }

  const geometry = new THREE.BufferGeometry();
  /* The surface is on the card twice over: the set being drawn, and the set
     the next hop is sent to (see `sendNext`). The shader knows nothing of
     the `next` names, but three sends whatever a geometry carries. */
  const SURFACE = [
    ['position', 3], ['aSmoothNormal', 3], ['color', 3], ['aSurface', 4], ['aGroomFrame', 2]];
  for (const [i, [name, size]] of SURFACE.entries()) {
    for (const attribute of [name, `next-${name}`]) {
      geometry.setAttribute(attribute, new THREE.BufferAttribute(lattice.nextSurface[i], size)
        .setUsage(THREE.DynamicDrawUsage));
    }
  }
  geometry.setAttribute('aMorphDY',
    new THREE.BufferAttribute(lattice.morphDY, 1).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('aMorphDN',
    new THREE.BufferAttribute(lattice.morphDN, 3, true).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('aMorphDC',
    new THREE.BufferAttribute(lattice.morphDC, 3, true).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('aMorphDS',
    new THREE.BufferAttribute(lattice.morphDS, 4, true).setUsage(THREE.DynamicDrawUsage));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  // The corner of the grid, not its longest side. `ahead` alone was already
  // short of the far columns and is now short of the tail as well; the mesh is
  // never frustum-culled so nothing was reading it, but a bounding volume that
  // does not bound is a trap left for whoever turns culling back on.
  geometry.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(),
    Math.hypot(TERRAIN.side, Math.max(TERRAIN.ahead, TERRAIN.behind)),
  );

  /* The generated corduroy plate, packed as data rather than as baked light.

     R is albedo variation centred at one half and G is height centred at one
     half. B and A are the height's own slope, baked offline along the two
     world axes the shader used to difference it along (`GENERATED.md`), so
     the relief is one fetch and its mip chain is a correctly filtered mean
     slope rather than a noisy difference of filtered heights. The terrain
     has no UVs by design, so it is sampled from stable world XZ below. A
     shared neutral one-pixel texture — half grey in every channel, which is
     a flat plate with zero slope — keeps the material identical to the
     procedural fallback while a WebP is loading, or forever if an asset
     cannot be fetched. */
  const neutralSurface = new THREE.DataTexture(
    new Uint8Array([128, 128, 128, 128]), 1, 1, THREE.RGBAFormat,
  );
  neutralSurface.colorSpace = THREE.NoColorSpace;
  neutralSurface.needsUpdate = true;

  /* The photographs' stand-ins are not the data plates' half grey. They are
     colour, decoded like the photographs they stand in for (see
     `colourSurface`), so each is one pixel of its own plate's mean colour:
     the cliff renders at the tone the loaded photograph averages to, rather
     than at a grey the shader's per-plate gain would push to nearly twice
     it while the JPEG is still on the wire. */
  const plateMean = (r, g, b) => {
    const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1, THREE.RGBAFormat);
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  const groomedSurface = { value: neutralSurface };
  const rockSurface = { value: plateMean(67, 71, 76) };        // rock-slate.jpg
  const sandstoneSurface = { value: plateMean(89, 89, 86) };   // rock-granite.jpg
  // The far range's eroded relief, lent by the sky once it has loaded. Level
  // until then: half grey is no slope and nothing standing out.
  const facesSurface = { value: plateMean(128, 128, 128) };
  const snowReady = { value: 0 };
  let snowReadyTarget = 0;

  // The two sizes of tile the corduroy is folded in: its passes and its ribs.
  const snowTile = { value: new THREE.Vector2(SNOW_TILES.wide.metres, 4.0) };
  // The corduroy plate's relief.
  const snowHeight = { value: 0.72 };
  /* What has happened to the snow lately: new snow lying on it (1 in a storm,
     and settling for a few minutes after), glaze (what the sun melted, frozen
     again overnight), thaw (the wet, coarse snow of a warm afternoon). */
  const packMood = { value: new THREE.Vector4(0, 0, 0, 0) };

  /* WHERE THE TEXTURE COORDINATES COUNT FROM, and why they cannot count from
     the top of the mountain.

     This run is twenty-six kilometres long and every surface on it is tiled
     off world z. Held in a float32 varying, a coordinate that size is quantised
     to a couple of millimetres — and the ground at the bottom of the screen,
     which is the nearest ground and therefore the ground whose texture
     coordinate changes slowest per pixel, moves about four millimetres of world
     z across one. Measured: sixty-seven quanta per pixel in the first half
     kilometre, four by eight kilometres, and **one** by twenty. Past that the
     rasteriser's derivative is not a rate of change, it is noise — the macro
     and detail footprints flip between nothing and everything from one 2x2
     quad to the next, and the gradient fetches choose their mip out of a hat.
     Flat rectangular patches along the bottom of the frame, on whichever
     driver rounds least kindly.

     The fix is to stop counting from the summit. This is a whole number of
     macro tiles, kept near the rider, and the tiling reads `vTileZ` — the same
     coordinate with this taken out. Because it moves only in multiples of the
     macro tile, and the macro tile is a whole number of detail tiles, every
     pattern on the ground is bit-identical across a move: nothing slides, and
     the arithmetic never sees the big number at all. */
  const tileFine = { value: new THREE.Vector2() };
  const tileWide = { value: new THREE.Vector2() };
  const tileGroomZ = { value: 0 };
  // How much of the old surface is still showing: 1 at a commit, 0 once the
  // geomorph has played out. See morphDY.
  const morphK = { value: 0 };
  /* Work out where each tiling counts from, given where the mesh is anchored.

     All of it is done in doubles, which hold a coordinate this size to a
     picometre, and every result is wrapped into its own tile — the textures
     repeat, so a whole tile is free to throw away, and throwing it away is the
     entire point. What reaches the shader is a fraction, and what the shader
     adds to it never exceeds the grid's own nine hundred metres.

     Nothing slides when the anchor moves, as long as the shader only ever
     scales one of these coordinates by a whole number: a whole tile thrown
     away has to stay a whole tile. The check is in terrain-shadow-check.mjs. */
  function setTileOrigins(ax, az) {
    const wrap = (v, tile) => v / tile - Math.floor(v / tile);
    const { fine, wide } = SNOW_TILES;
    tileFine.value.set(wrap(ax, fine.metres), wrap(az, fine.metres));
    tileWide.value.set(wrap(ax, wide.metres), wrap(az, wide.metres));
    /* One scalar for the ribs and the skied piste: the piste's tile is a
       whole number of the ribs', so a z wrapped into the one is wrapped into
       the other as well. */
    tileGroomZ.value = wrap(az, snowTile.value.x) * snowTile.value.x;
  }

  const snowpack = createSnowpack(THREE);
  const prepareSurface = (texture) => {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.colorSpace = THREE.NoColorSpace;
    texture.anisotropy = Math.min(4, maxAnisotropy);
    texture.generateMipmaps = true;
    return texture;
  };
  const surfaceLoader = new THREE.TextureLoader();
  /* …and one promise over the pair of them, so the page can tell a player
     that the snow is still arriving.

     It settles rather than resolving: a plate that fails to fetch leaves the
     neutral one-pixel texture in place and the ground keeps its procedural
     fallback, which is a complete and playable mountain. A progress read-out
     that waits forever on a 404 would be reporting a problem the game does
     not have. */
  const loadSurface = (name, apply) => new Promise((settle) => {
    surfaceLoader.load(
      new URL(`../assets/textures/snow/${name}`, import.meta.url).href,
      (texture) => {
        apply(prepareSurface(texture));
        settle();
      },
      undefined,
      settle,
    );
  });
  /* THE PHOTOGRAPHS ARE COLOUR, AND COLOUR ARRIVES ENCODED.

     The corduroy plate is data — height and baked slopes in its channels —
     and `prepareSurface` rightly tags it as having no colour space. The
     rock plates went through the same door, and they are not
     data: they are photographs, stored with the sRGB transfer curve like
     every photograph. Read as linear, a crevice stored at 0.14 was used as
     0.14 instead of the 0.018 of light it actually is — dark fissures came
     out up to six times too bright, the whole face compressed into a milky
     middle grey, and the mip chain averaged the plate in gamma space, which
     is why cliffs went flat and pale with distance faster than the snow in
     front of them. Tagged as sRGB, the GPU decodes on fetch and filters
     in linear light, and the face gets back the contrast its photograph
     had. The shader rescales each plate to the mean it used to have, so
     the average tone of a cliff — which the palette was tuned against —
     is unchanged, and only the spread about it is corrected. */
  const colourSurface = (texture) => {
    prepareSurface(texture);
    texture.colorSpace = THREE.SRGBColorSpace;
    // The cliffs face the rider, and they are six reads already
    texture.anisotropy = Math.min(2, maxAnisotropy);
    return texture;
  };
  const loadRock = (name, target) => new Promise((settle) => {
    surfaceLoader.load(
      new URL(`../assets/textures/rock/${name}`, import.meta.url).href,
      (texture) => {
        target.value = colourSurface(texture);
        settle();
      },
      undefined,
      settle,
    );
  });
  const surfacesReady = Promise.all([
    snowpack.ready,
    loadSurface('groomed-surface.webp', (t) => {
      groomedSurface.value = t;
      snowReadyTarget = 1;
    }),
    loadRock('rock-slate.jpg', rockSurface),
    loadRock('rock-granite.jpg', sandstoneSurface),
  ]);

  /* Surface detail, in the fragment shader rather than in the mesh.

     A snowfield at these cell sizes is geometrically smooth and visually
     blank, and a blank ground is the one thing that will not sell speed: the
     eye reads velocity from texture passing underneath, and there was none.
     So the snow and the ribs in it are read in stable world coordinates,
     welded to the ground, and explicit derivative and distance gates remove
     the corduroy before it can collapse into moire. Geometry, tracks, spray
     and the broad snow sheen carry the speed cues after that point. */
  /* The graded grid has cells tens of metres wide at the fog curtain. A flat
     normal per triangle exposes that shipping topology as a row of enormous
     light and dark wedges. The colour shader therefore uses the continuous
     height-field normal below. `flatShading` deliberately stays enabled so
     three's separate depth/shadow shader keeps its old no-normal path: adding
     the built-in `normal` attribute would also move every terrain shadow
     lookup by the sun light's receiver normalBias. */
  // A stone's middle tone, for the shader
  const stoneOf = ([dark, light]) => {
    const c = new THREE.Color(dark).lerp(new THREE.Color(light), 0.5);
    return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
  };
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  material.defines = { ...material.defines, N64_SNOWPACK: 1 };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      ...snowpack.uniforms,
      uPackMood: packMood,
      uSnowGroomed: groomedSurface,
      uRockTex: rockSurface,
      uSandstoneTex: sandstoneSurface,
      uFaces: facesSurface,
      uSnowReady: snowReady,
      uSnowTile: snowTile,
      uTileFine: tileFine,
      uTileWide: tileWide,
      uTerrainMorphK: morphK,
      uTileGroomZ: tileGroomZ,
      uSnowHeight: snowHeight,
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aSmoothNormal;
        attribute vec4 aSurface;
        attribute vec2 aGroomFrame;
        attribute float aMorphDY;
        attribute vec3 aMorphDN;
        attribute vec3 aMorphDC;
        attribute vec4 aMorphDS;
        uniform float uTerrainMorphK;
        varying vec3 vWorld;
        varying vec2 vLocal;
        varying float vLocalY;
        varying vec3 vSmoothNormal;
        varying float vDist;
        varying float vGroomed;
        varying float vRock;
        varying float vRockKind;
        varying vec2 vGroomFrame;`)
      // The geomorph's remaining share of the old surface — see morphDY.
      .replace('#include <color_vertex>', `#include <color_vertex>
        vColor.rgb += aMorphDC * uTerrainMorphK;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed.y += aMorphDY * uTerrainMorphK;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        /* THE MESH'S OWN COORDINATES, WHICH ARE THE ONLY ONES A FLOAT CAN
           STILL SEE.

           Every texture on this ground is tiled off world position, and the run
           goes to twenty-six kilometres. A float32 varying holding 26000 has an
           ulp of 2.4 mm; the near ground at the bottom of the frame — the
           closest ground, and therefore the ground whose texture coordinate
           changes slowest per pixel — moves about 4 mm of world z across one.
           So dFdx of that varying comes back quantised to one or two steps,
           and everything downstream is noise: the macro and detail footprints
           flip between nothing and everything from one 2x2 quad to the next,
           and the explicit-gradient fetches choose their mip out of a hat. What
           that draws is hard-edged rectangular patches of flat colour along the
           bottom of the screen, and which driver you are on decides how bad it
           gets. See tileOrigins for the measurements.

           transformed is the position the mesh was built with — metres from
           the anchor, never more than nine hundred of them, and exact. The
           anchor's own share of each tiling arrives as a uniform, worked out in
           double precision on the way in and already wrapped into its own tile.
           Nothing here ever forms the big number. */
        vLocal = transformed.xz;
        vLocalY = transformed.y;
        vSmoothNormal = normalize(normalMatrix
          * (aSmoothNormal + aMorphDN * (2.0 * uTerrainMorphK)));
        vec4 n64Surface = aSurface + aMorphDS * uTerrainMorphK;
        vN64Ice = n64Surface.x;
        vN64Sheen = 1.0 - n64Surface.z;
        vGroomed = n64Surface.y;
        vRock = n64Surface.z;
        vRockKind = n64Surface.w;
        vGroomFrame = aGroomFrame;
        vDist = -mvPosition.z;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWorld;
        /* The mesh's own x and z, in metres from its anchor. Everything that
           is tiled, differentiated, or fetched with a gradient is built from
           this and its matching uTile* origin, and never from vWorld — see
           the note beside it in the vertex shader. vWorld stays true world
           space for the things that genuinely need it: the far field's phases
           and patch noise are read at world scale on purpose. */
        varying vec2 vLocal;
        varying float vLocalY;
        uniform vec2 uTileFine;
        uniform vec2 uTileWide;
        uniform float uTileGroomZ;
        varying vec3 vSmoothNormal;
        varying float vDist;
        varying float vGroomed;
        varying float vRock;
        varying float vRockKind;
        varying vec2 vGroomFrame;
        uniform sampler2D uPackLit;
        uniform sampler2D uPackStand;
        uniform sampler2D uPackWide;
        uniform vec4 uPackMood;
        uniform sampler2D uSnowGroomed;
        uniform sampler2D uRockTex;
        uniform sampler2D uSandstoneTex;
        uniform float uSnowReady;
        uniform sampler2D uFaces;
        uniform vec2 uSnowTile;
        uniform float uSnowHeight;
        /* Ground seen along itself: a pixel covers eight times as much of it
           away from the eye as across. Filtering all of that properly is
           eight reads for every one here, and the snow makes eight. So the
           long side is cut to less than twice the short one and one read
           does, and the little it skips is in the direction the ground
           streams past in. The samplers must not filter by angle themselves:
           two reads each was half of what this shader cost. */
        void n64Foreshorten(inout vec2 dx, inout vec2 dy) {
          float across = max(dot(dx, dx), 1e-14);
          float away = max(dot(dy, dy), 1e-14);
          dx *= min(1.0, 1.6 * sqrt(away / across));
          dy *= min(1.0, 1.6 * sqrt(across / away));
        }
        // Value noise and its two slopes, for the price of the one
        vec3 n64Swell(vec2 p) {
          vec2 i = floor(p);
          vec2 f = p - i;
          vec2 u = f * f * (3.0 - 2.0 * f);
          vec2 du = 6.0 * f * (1.0 - f);
          float a = n64Hash(i);
          float b = n64Hash(i + vec2(1.0, 0.0)) - a;
          float c = n64Hash(i + vec2(0.0, 1.0)) - a;
          float d = n64Hash(i + 1.0) - a - b - c;
          return vec3(a + b * u.x + c * u.y + d * u.x * u.y,
            du * (vec2(b, c) + d * u.yx));
        }
        /* The wind's drifts, metres long and lying aslant the fall line, each
           a pillow with a softened crest: x is the height in metres, yz its
           slopes in world X and Z. */
        vec3 n64Drifts(vec2 p, float bend) {
          vec2 q = vec2(p.x * 0.80 - p.y * 0.60, p.x * 0.60 + p.y * 0.80 + bend);
          vec3 drift = vec3(0.0);
          for (int i = 0; i < 2; i++) {
            vec2 rate = i == 0 ? vec2(0.10, 0.34) : vec2(0.26, 0.85);
            vec3 n = n64Swell(q * rate + (i == 0 ? 0.0 : 7.7));
            float across = 2.0 * n.x - 1.0;
            float crest = sqrt(across * across + 0.025);
            float tall = i == 0 ? 0.46 : 0.12;
            drift += tall * (1.0 - crest) * vec3(1.0 - crest, -4.0 * across / crest * n.yz * rate);
          }
          return vec3(drift.x, drift.y * 0.80 + drift.z * 0.60, drift.z * 0.80 - drift.y * 0.60);
        }
        /* THE DAY'S TRAFFIC. A piste is corduroy at eight in the morning and
           carved up by ten, and unbroken ribs from edge to edge combed the
           whole frame into one stripe pattern. Five riders' lines wander down
           the ribbon in the groomer's own frame, each a pair of grooves that
           has flattened the ribs under it, and slow patches between them are
           skidded smooth. x is how much of the corduroy is gone, yz the
           grooves' lean in world X and Z.
           p is metres across the ribbon and down it; foot is how many of
           those metres across one pixel covers, and a groove lets go before
           it is thinner than that. */
        vec3 n64Skied(vec2 p, float foot) {
          float seen = 1.0 - smoothstep(0.10, 0.34, foot);
          float worn = smoothstep(0.50, 0.78,
            n64Noise(vec2(p.x * 0.19 + 3.7, p.y * 0.045))) * 0.8;
          vec3 skied = vec3(worn, 0.0, 0.0);
          if (seen < 0.01) return skied;
          for (int i = 0; i < 5; i++) {
            float k = float(i);
            // Carved lines come and go: a rider joins, stops, takes the lift.
            float live = smoothstep(-0.15, 0.25,
              sin(p.y * (0.0131 + 0.0017 * k) + k * 2.7) + 0.6 * sin(p.y * 0.0047 + k * 4.1));
            if (live < 0.01) continue;
            float swing = 1.1 + 0.55 * k;
            float rate = 0.33 - 0.045 * k;
            float bend = p.y * rate + k * 2.4;
            float drift = p.y * 0.031 + k * 1.9;
            float across = p.x - (k * 2.6 - 5.2) - sin(bend) * swing - sin(drift) * 1.6;
            float slope = cos(bend) * swing * rate + cos(drift) * 0.05;
            float d = across / sqrt(1.0 + slope * slope);
            // Two edges a hip's width apart, the outside one cut deeper.
            float side = d < 0.0 ? -1.0 : 1.0;
            float g = (abs(d) - 0.19) / 0.085;
            float cut = exp(-g * g) * live * seen
              * (0.72 + 0.28 * side * sign(sin(bend)));
            skied.x = max(skied.x, max(cut,
              (1.0 - smoothstep(0.24, 0.46, abs(d))) * live * seen * 0.75));
            float lean = -g * side * cut * 0.8;
            skied.y += lean;
            skied.z -= lean * slope;
          }
          return skied;
        }`)
      .replace('#include <map_fragment>', `
        // Fogged fragments must still supply their neighbours' gradients.
        // Only coordinates and derivatives run here; texture reads, material
        // detail and lighting stay below the fully fogged early exit.
        vec2 n64FineUv = uTileFine + vLocal / ${SNOW_TILES.fine.metres.toFixed(1)};
        vec2 n64FineDx = dFdx(n64FineUv);
        vec2 n64FineDy = dFdy(n64FineUv);
        vec2 n64WideUv = uTileWide + vLocal / ${SNOW_TILES.wide.metres.toFixed(1)};
        vec2 n64WideDx = dFdx(n64WideUv);
        vec2 n64WideDy = dFdy(n64WideUv);
        // The piste's own copy follows the ribbon as it winds
        vec2 n64LaneUv = vec2(vWorld.x - vGroomFrame.x, vLocal.y + uTileGroomZ) / uSnowTile.x;
        vec2 n64LaneDx = dFdx(n64LaneUv);
        vec2 n64LaneDy = dFdy(n64LaneUv);
        n64Foreshorten(n64FineDx, n64FineDy);
        n64Foreshorten(n64WideDx, n64WideDy);
        n64Foreshorten(n64LaneDx, n64LaneDy);
        vec2 n64CordColorUv = vec2(vLocal.y + uTileGroomZ, vWorld.x - vGroomFrame.x)
          / uSnowTile.y;
        vec2 n64CordColorDx = dFdx(n64CordColorUv);
        vec2 n64CordColorDy = dFdy(n64CordColorUv);
        float n64SlateC = vWorld.y + vWorld.x * 0.22 + vWorld.z * 0.11;
        float n64SlateFoot = fwidth(n64SlateC);
        float n64IronC = vWorld.y * 0.62 - vWorld.x * 0.14 + vWorld.z * 0.18;
        float n64IronFoot = fwidth(n64IronC);
        float n64JointC = vWorld.x * 0.39 - vWorld.z * 0.27;
        float n64JointFoot = fwidth(n64JointC);
        // The rock's gradients and facet are vWorld's own differences, taken
        // from the mesh's coordinates: twenty kilometres down, vWorld moves in
        // two-millimetre steps and its differences turn to noise.
        vec3 n64WorldDx = dFdx(vec3(vLocal.x, vLocalY, vLocal.y));
        vec3 n64WorldDy = dFdy(vec3(vLocal.x, vLocalY, vLocal.y));
        vec3 n64TriRaw = cross(n64WorldDx, n64WorldDy);
        vec2 n64GroomDetailUv = n64CordColorUv;
        vec2 n64GroomDetailDx = n64CordColorDx;
        vec2 n64GroomDetailDy = n64CordColorDy;
        /* The far drift lines meander. Dead straight across a whole slope
           they read as a washboard from anywhere above it, and on the side
           slopes, which they cross square, as contour lines stacked up the
           hill. So a slow warp, the sky's value noise at about a hundred
           metres and at thirty, bends each line up to a dozen metres
           sideways and stretches and squeezes its spacing by as much as a
           half: lines bunch, part and run out the way drifts do. Only past
           fifty-five metres, because the field is never live nearer than
           sixty, so nothing shows the seam this leaves in the phase's own
           footprint there. */
        float n64FarWarp = 0.0;
        if (vDist > 55.0) {
          n64FarWarp = (n64Noise(vWorld.xz * 0.0105) - 0.5) * 26.0
            + (n64Noise(vWorld.xz * 0.034 + 5.3) - 0.5) * 7.0;
        }
        float n64FarAcross = vWorld.x * 0.985 - vWorld.z * 0.174 + n64FarWarp;
        float n64FarAlong = vWorld.x * 0.174 + vWorld.z * 0.985;
        float n64FarSwayA = n64FarAlong * 0.0628;
        float n64FarPhaseA = n64FarAcross * 0.816 + sin(n64FarSwayA) * 2.1;
        float n64FarSwayB = n64FarAlong * 0.224 + 2.1;
        float n64FarPhaseB = n64FarAcross * 1.904 + sin(n64FarSwayB) * 1.3;
        float n64FarPhaseG = (vWorld.x - vGroomFrame.x) * 1.30;
        float n64FarFadeA = 1.0 - smoothstep(0.55, 1.55, fwidth(n64FarPhaseA));
        float n64FarFadeB = 1.0 - smoothstep(0.55, 1.55, fwidth(n64FarPhaseB));
        float n64FarFadeG = 1.0 - smoothstep(0.55, 1.55, fwidth(n64FarPhaseG));
        {
          float n64EarlyD = length(vN64View);
          if (n64EarlyD * uFogPull >= uFogFar) {
            vec3 n64EarlyDir = vN64View * (1.0 / max(n64EarlyD, 1e-4)) * mat3(viewMatrix);
            gl_FragColor = vec4(n64Sky(n64EarlyDir), 1.0);
            return;
          }
        }
        #include <map_fragment>`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        /* Material identity is generated with the terrain. Recovering it from
           albedo luminance made blue shaded snow look like rock and let the
           palest rock sparkle like ice; the explicit continuous mask is both
           cheaper and correct through every time-of-day palette. */
        float n64SnowMask = 1.0 - clamp(vRock, 0.0, 1.0);

        /* Machine corduroy is a surface state, not a second ground material.
           A storm lays powder over it continuously, so the same weather dial
           that roughens the shared snow response also reveals the powder
           here. The broad vertex mask keeps the transition at the
           piste edge soft and agrees with the cover calculation exactly. */
        float n64FreshCover = smoothstep(0.10, 0.82, uPackMood.x);
        float n64GroomBlend = clamp(vGroomed * (1.0 - n64FreshCover * 0.55), 0.0, 1.0);
        vec3 n64Traffic = vec3(0.0);
        if (n64GroomBlend > 0.02 && vDist < 150.0) {
          n64Traffic = n64Skied(vec2(vWorld.x - vGroomFrame.x, vWorld.z),
              (abs(n64CordColorDx.y) + abs(n64CordColorDy.y)) * uSnowTile.y)
            * vec3(1.0, vGroomed, vGroomed)
            * (1.0 - n64FreshCover) * (1.0 - smoothstep(90.0, 150.0, vDist));
          n64GroomBlend *= 1.0 - n64Traffic.x;
          // Packed snow is a shade denser than the ribs it was made from.
          diffuseColor.rgb *= 1.0 - n64Traffic.x * vGroomed * vec3(0.075, 0.055, 0.030);
        }
        /* WHAT HAS HAPPENED TO THE SNOW HERE.

           No two metres of a mountain have had the same winter. The wind has
           scoured what faced it down to slab and dropped it in the lee; the
           sun has melted the slopes it looks at and the night has frozen them
           to a glaze; edges have polished the steep of the piste and swept
           what they cut off into heaps. All of it is one number, how hard the
           surface is, from powder through slab to ice, and a second for how
           broken up it is, and what the four kinds of snow look like is lit
           elsewhere (snowpack.js). The seams between them follow the relief,
           because that is where a slab breaks through and powder settles.
           (No back-ticks in here: this comment is inside a template literal.) */
        float n64PackLit = 1.0;
        float n64PackSky = 1.0;
        float n64PackGloss = clamp(vN64Ice, 0.0, 1.0) * 0.6;
        float n64PackWorn = 0.0;
        float n64PackHoar = 0.0;
        vec2 n64PackTilt = vec2(0.0);
        vec4 n64Kind = vec4(0.0, 1.0, 0.0, 0.0);
        if (n64SnowMask > 0.004) {
          vec3 n64PackN = normalize(vSmoothNormal) * mat3(viewMatrix);
          float n64Slow = n64Noise(vWorld.xz * vec2(0.021, 0.013) + 5.1);
          float n64Mid = n64Noise(vWorld.xz * vec2(0.13, 0.075) + n64Slow * 5.0 + 1.7);

          // Lit now, and how it stands: the wind's surface, and the skiers'.
          vec2 n64Open = vec2(${(1 / SNOW_TILES.range).toFixed(4)}, 0.5);
          if (vGroomed < 0.996) {
            /* Twenty metres, repeated up a whole valley side, is a pattern.
               Two readings of it lie side by side in patches, neither with
               the other's neighbours, and only their seams pay for both. */
            float n64Patch = smoothstep(0.44, 0.56, n64Slow * 0.6 + n64Mid * 0.4);
            if (n64Patch < 0.996) n64Open = texture2DGradEXT(uPackWide, n64WideUv, n64WideDx, n64WideDy).rb;
            if (n64Patch > 0.004) n64Open = mix(n64Open,
              texture2DGradEXT(uPackWide, n64WideUv + vec2(0.37, 0.61), n64WideDx, n64WideDy).rb, n64Patch);
          }
          vec2 n64Lane = vec2(${(1 / SNOW_TILES.range).toFixed(4)}, 0.5);
          if (vGroomed > 0.004) {
            n64Lane = texture2DGradEXT(uPackWide, n64LaneUv, n64LaneDx, n64LaneDy).ga;
          }
          float n64Calm = 1.0 - n64FreshCover * 0.75;
          n64Lane = mix(vec2(${(1 / SNOW_TILES.range).toFixed(4)}, 0.5), n64Lane, n64Calm);
          vec2 n64Wide = mix(n64Open, n64Lane, vGroomed);

          // By a hundred metres a pixel holds the whole small tile, and it
          // reads as its own average: no need to ask.
          bool n64Close = vDist < 100.0;
          vec4 n64Stand = n64Close ? texture2DGradEXT(uPackStand, n64FineUv, n64FineDx, n64FineDy) : vec4(0.5);
          float n64Sunny = max(0.0, dot(n64PackN, vec3(0.75, 0.57, -0.33)));
          float n64Hard = 0.30 + (n64Slow - 0.5) * 0.75 + (n64Mid - 0.5) * 0.55
            + (n64Open.y - 0.5) * 0.9 * (1.0 - vGroomed)
            - n64PackN.x * 0.55 * (1.0 - vGroomed) + vGroomed * 0.14
            + clamp(vN64Ice - 0.25, 0.0, 1.0) * 0.62
            + uPackMood.y * (n64Sunny * 0.62 - 0.22)
            - n64FreshCover * 0.55;
          float n64Scraped = vGroomed * smoothstep(0.485, 0.40, n64Lane.y);
          n64Hard += n64Scraped * 0.20;
          float n64Broken = max(vGroomed * smoothstep(0.525, 0.60, n64Lane.y + (n64Stand.w - 0.5) * 0.12),
            smoothstep(0.52, 0.72, uPackMood.z * (0.55 + n64Sunny * 0.5) + (n64Mid - 0.5) * 0.7
              + (n64Stand.w - 0.5) * 0.2)) * n64Calm;

          float n64Slab = smoothstep(0.32, 0.50, n64Hard + (n64Stand.y - n64Stand.x) * 0.22);
          float n64Glazed = smoothstep(0.66, 0.84, n64Hard + (0.5 - n64Stand.y) * 0.30);
          n64Kind = vec4(1.0 - n64Slab, n64Slab * (1.0 - n64Glazed), n64Slab * n64Glazed, 0.0)
            * (1.0 - n64Broken) + vec4(0.0, 0.0, 0.0, n64Broken);
          // Skis take the ribs off, and so does the ice under them.
          n64PackWorn = vGroomed * max(smoothstep(0.012, 0.06, abs(n64Lane.y - 0.5)), n64Kind.z * 0.8) * n64Calm;

          /* The same snow a little over three times the size as well: lumps are
             made of lumps, and it hides where the small tile begins again. */
          vec4 n64LitNear = n64Close ? texture2DGradEXT(uPackLit, n64FineUv, n64FineDx, n64FineDy)
            : vec4(${(1 / SNOW_TILES.range).toFixed(4)});
          vec4 n64LitFar = texture2DGradEXT(uPackLit, n64WideUv * 4.0, n64WideDx * 4.0, n64WideDy * 4.0);
          n64PackLit = dot(n64Kind, n64LitNear) * ${SNOW_TILES.range.toFixed(1)}
            * mix(1.0, dot(n64Kind, n64LitFar) * ${SNOW_TILES.range.toFixed(1)}, 0.55 - n64Kind.y * 0.35)
            * n64Wide.x * ${SNOW_TILES.range.toFixed(1)};
          float n64High = dot(n64Kind, n64Stand) - 0.5;
          /* Inside a storm the light comes from everywhere, off the snow and
             back again: no lit side to a lump, and a floor nearly as pale as
             the air over it. */
          n64PackLit = mix(n64PackLit, 1.4, uPackMood.w * 0.9);
          // The sky is brighter towards the sun, so even in the shade it models
          n64PackSky = (1.0 + (n64High * 0.26 + (n64Wide.y - 0.5) * 0.45) * (1.0 - uPackMood.w * 0.6))
            * mix(1.0, min(n64PackLit, 1.6), 0.16 + uPackMood.w * 0.68);

          /* Slab is packed grey-white; clear ice has no white in it, only the
             blue of its own depth, with old air frozen into it in sheets a
             hand down: read where the eye's ray gets to, they lie under the
             surface and slide against it. */
          vec3 n64Tone = n64Kind.x * vec3(1.015, 1.01, 1.0) + n64Kind.y * vec3(0.955, 0.965, 0.975)
            + n64Kind.w * vec3(0.965, 0.97, 0.98);
          if (n64Kind.z > 0.004) {
            vec3 n64Down = normalize(vN64View * mat3(viewMatrix));
            vec2 n64Under = n64Down.xz / max(0.35, -n64Down.y) * 0.075;
            float n64Air = texture2DGradEXT(uPackStand, n64WideUv * 4.0 + n64Under, n64WideDx * 4.0, n64WideDy * 4.0).x;
            n64Tone += n64Kind.z * mix(vec3(0.70, 0.83, 0.90), vec3(0.90, 0.945, 0.97),
              smoothstep(0.30, 0.74, n64Air + (n64Mid - 0.5) * 0.5));
          }
          /* What shines is never flat: the ripples and scratches of the ice
             and the lie of the slab each turn their own bit of sky and sun to
             the eye. Two neighbours a centimetre off give the slope. */
          float n64Shine = n64Kind.z + n64Kind.y * 0.4 + n64Kind.w * 0.4;
          if (n64Shine > 0.05 && vDist < 70.0) {
            vec4 n64Slick = n64Kind * vec4(0.0, 0.7, 1.0, 0.8);
            n64PackTilt = (vec2(
              dot(n64Slick, texture2DGradEXT(uPackStand, n64FineUv + vec2(${(4 / SNOW_TILES.fine.size).toFixed(6)}, 0.0), n64FineDx, n64FineDy)),
              dot(n64Slick, texture2DGradEXT(uPackStand, n64FineUv + vec2(0.0, ${(4 / SNOW_TILES.fine.size).toFixed(6)}), n64FineDx, n64FineDy)))
              - dot(n64Slick, n64Stand)) * 1.1 * (1.0 - smoothstep(35.0, 70.0, vDist));
          }
          // Old snow is not one white: dust, needles, last week's warm wind.
          n64Tone *= 1.0 - (1.0 - n64FreshCover) * vec3(0.03, 0.045, 0.07) * smoothstep(0.45, 0.8, n64Mid * 0.5 + n64Slow * 0.5);
          diffuseColor.rgb *= mix(vec3(1.0), n64Tone, n64SnowMask);
          n64PackGloss = dot(n64Kind, vec4(0.04, 0.46, 1.0, 0.26 + uPackMood.z * 0.4))
            * clamp(1.0 - abs(n64High) * 1.4, 0.0, 1.0);
          n64PackHoar = n64Kind.x + n64Kind.y * 0.35 + n64Kind.w * 0.5;
          n64PackLit = mix(1.0, n64PackLit, n64SnowMask);
          n64PackSky = mix(1.0, n64PackSky, n64SnowMask);
        }
        n64GroomBlend *= 1.0 - n64PackWorn * 0.85;
        float n64GroomWeight = n64GroomBlend * uSnowReady;
        /* A trace of the ribs'
           height as value in the immediate riding space, then dissolve
           it before the stripe period approaches a pixel. This keeps the
           piste readable beside the board without exporting moire into the
           landscape or the retro resolution pass. */
        float n64CordColorFoot = abs(n64CordColorDx.y)
          + abs(n64CordColorDy.y);
        float n64CordColorResolve = 1.0
          - smoothstep(0.20, 0.58, n64CordColorFoot / 0.021);
        float n64CordColor = n64GroomWeight * n64CordColorResolve
          * (1.0 - smoothstep(22.0, 52.0, vDist)) * n64SnowMask;
        if (n64CordColor > 0.002) {
          float n64CordHeight = texture2DGradEXT(uSnowGroomed,
            n64CordColorUv, n64CordColorDx, n64CordColorDy).g;
          diffuseColor.rgb *= 1.0 + (n64CordHeight - 0.5)
            * 0.20 * n64CordColor;
        }
        /* Two stones, with two structures. Blue slate is thin, tilted bedding;
           iron rock breaks into broader shelves crossed by dark vertical
           joints. Both coordinates wrap at 64 m with integer periods, and all
           carriers dissolve against their own screen footprint before they
           can turn into distant stripes. The material family is the generated
           W channel, so a geological band stays one stone from base to crest. */
        /* THE FACET NORMAL, TAKEN OUT HERE ON PURPOSE.

           This is the triplanar blend's normal, and it used to be derived
           inside the rock branch below, next to where it is consumed. That is
           the one thing a derivative may not do. The mask it branches on is a
           per-fragment value, so that branch is non-uniform control flow, and
           dFdx/dFdy are defined only in uniform control flow: they are
           differences taken across a 2x2 quad, so a fragment that skipped the
           branch never supplied its neighbours anything to difference
           against. On a mountain the snow/rock threshold runs through
           practically every quad on the face — so practically every quad
           differenced against nothing. A garbage cross product, a normalize
           of near-zero, and NaN. NaN rasterises white, which is the flashing;
           the quads that survived got wild weights, which is the texture
           crawl. Both only on rock, both only where the mask is mixed, and
           both immune to every shading switch, because none of them turned
           this branch off.

           The same rule is behind every explicit-gradient fetch in here, and every other derivative in this shader already sits at
           this level. This was the one that got away.

           Guarded rather than normalized outright: at a silhouette, or where
           two quad neighbours land on one world position, the cross product
           is zero and a bare normalize would put the NaN straight back.
           (No back-ticks in here: this comment is inside a template literal.) */
        float n64TriLen = length(n64TriRaw);
        vec3 n64TriN = n64TriLen > 1e-12
          ? n64TriRaw / n64TriLen
          : vec3(0.0, 1.0, 0.0);
        /* CRAGS. The mesh out on the flanks has cells tens of metres wide and
           the plates are eighteen-metre tiles that average to a flat tone by
           two hundred, so a whole mountainside arrived as one smooth dome.
           The relief between those two scales is the far range's own eroded
           slope, laid down the wall at two sizes: gullies that join on their
           way down and ribs that stand between them. Along the wall is z and
           down it is height, which is the way water runs on ground whose
           fall is mostly across the run. x and y are its slopes, z is how
           far a point stands out. Its mips are its own footprint fade. */
        vec3 n64WallN = vSmoothNormal * mat3(viewMatrix);
        float n64Wall = smoothstep(0.07, 0.30, 1.0 - normalize(n64WallN).y)
          * smoothstep(35.0, 110.0, vDist) * (1.0 - vGroomed);
        vec3 n64Face = vec3(0.0);
        if (n64Wall > 0.004 || n64SnowMask < 0.998) {
          vec2 n64FaceK = vec2(1.0 / 470.0, 1.0 / 260.0);
          vec2 n64FaceUv = vWorld.zy * n64FaceK
            + sin(vWorld.xz * vec2(0.011, 0.0071)) * vec2(0.09, 0.05);
          vec2 n64FaceDx = n64WorldDx.zy * n64FaceK;
          vec2 n64FaceDy = n64WorldDy.zy * n64FaceK;
          n64Face = (texture2DGradEXT(uFaces, n64FaceUv, n64FaceDx, n64FaceDy).rgb - 0.5)
            + (texture2DGradEXT(uFaces, n64FaceUv * 3.7 + 0.19, n64FaceDx * 3.7, n64FaceDy * 3.7).rgb - 0.5) * 0.7;
        }
        float n64Crag = 0.46 + n64Face.z * 0.75;
        float n64RockW = 0.0;
        // Snow lies thinner on the ribs and keeps the gullies' blue.
        diffuseColor.rgb *= 1.0 + n64Face.z * 0.22 * n64Wall * n64SnowMask;
        if (n64SnowMask < 0.998) {
          float n64SlateW = mod(n64SlateC, 64.0);
          float n64IronW = mod(n64IronC, 64.0);
          float n64JointW = mod(n64JointC, 64.0);
          // Only faces steep enough to have shed their snow show their beds —
          // the up axis is the view matrix's second column, which is world up
          // in the space vSmoothNormal already lives in. Each frequency then
          // dissolves before its own period can approach the pixel: this game
          // has been burned by resampled near-pixel patterns before, so the
          // fades are the load-bearing part and not a nicety.
          /* And they are taken from the periods themselves now: each carrier
             is whole at eight pixels a period and gone at four, the footprint
             being the period over eight and over four. The old gates were set
             by hand and ran on far past that. The slate beds, 4.9 m apart,
             were still at nine tenths of their strength at three and a half
             pixels a period and only gone at one and a half, below the two
             any pattern can be drawn at, so a far slate face could only show
             them as an even hatch. The joints are thin lines rather than a
             wave, so they keep a wider margin, gone at eight. */
          float n64StrataUp = dot(normalize(vSmoothNormal), viewMatrix[1].xyz);
          float n64SlateBeds = sin(n64SlateW * 1.276272)
              * (1.0 - smoothstep(0.62, 1.23, n64SlateFoot))
            + sin(n64SlateW * 3.926991) * 0.7
              * (1.0 - smoothstep(0.20, 0.40, n64SlateFoot));
          float n64SlateInk = smoothstep(0.08, 0.92, n64SlateBeds) * 0.18;

          float n64IronBeds = sin(n64IronW * 0.785398)
            * (1.0 - smoothstep(1.0, 2.0, n64IronFoot));
          float n64IronShelf = smoothstep(-0.35, 0.72, n64IronBeds) * 0.11;
          float n64JointWave = abs(sin(n64JointW * 0.589049));
          float n64IronJoint = (1.0 - smoothstep(0.03, 0.24, n64JointWave))
            * (1.0 - smoothstep(0.30, 0.67, n64JointFoot)) * 0.15;
          float n64RockInk = mix(n64SlateInk, n64IronShelf + n64IronJoint,
            clamp(vRockKind, 0.0, 1.0));
          /* TRIPLANAR, because a top-down projection has no area to give a
             cliff.

             This sampled the plate at vWorld.xz — projected straight down.
             On the piste and the shoulder that is
             fine and it is what the whole surface used, but the containment
             wall and the flanks are the steepest ground in the game, and a
             face approaching vertical has almost no XZ footprint to sample
             across: one row of texels gets smeared down the entire height of
             it. That is the diagonal streaking the flanks wore, and it is why
             the largest object on the screen read as a slab of wet cardboard
             rather than as rock.

             So the plate is projected from all three axes and blended by the
             surface normal, which is the standard answer and the only one
             that needs no UVs on a heightfield that has none. The normal is
             taken from the world position's own derivatives rather than from
             vSmoothNormal: the weights want the *facet* the fragment is
             actually on, and this way the term needs nothing plumbed through
             from the vertex stage. It is computed above the branch, not here
             — see the note there for why that is not a stylistic choice.
             Raised to a fourth power so the blend band
             is narrow — a wide one cross-fades two projections over most of
             the mountain and doubles the visible texture everywhere.

             Three samples instead of one, and only inside this branch, which
             is already gated on there being any rock here at all. */
          vec3 n64TriW = abs(n64TriN);
          n64TriW *= n64TriW;
          n64TriW *= n64TriW;
          n64TriW /= max(n64TriW.x + n64TriW.y + n64TriW.z, 1e-4);
          // A projection worth less than a twentieth is a read nobody sees
          n64TriW = max(n64TriW - 0.05, 0.0);
          n64TriW /= n64TriW.x + n64TriW.y + n64TriW.z;
          float n64RockKind = clamp(vRockKind, 0.0, 1.0);
          vec3 n64RockSample = vec3(0.0);
          if (n64RockKind < 0.998) {
            if (n64TriW.x > 0.0) {
              n64RockSample += texture2DGradEXT(uRockTex, vWorld.zy * 0.055,
                n64WorldDx.zy * 0.055, n64WorldDy.zy * 0.055).rgb * n64TriW.x;
            }
            if (n64TriW.y > 0.0) {
              n64RockSample += texture2DGradEXT(uRockTex, vWorld.xz * 0.055,
                n64WorldDx.xz * 0.055, n64WorldDy.xz * 0.055).rgb * n64TriW.y;
            }
            if (n64TriW.z > 0.0) {
              n64RockSample += texture2DGradEXT(uRockTex, vWorld.xy * 0.055,
                n64WorldDx.xy * 0.055, n64WorldDy.xy * 0.055).rgb * n64TriW.z;
            }
          }
          vec3 n64GraniteSample = vec3(0.0);
          if (n64RockKind > 0.002) {
            if (n64TriW.x > 0.0) {
              n64GraniteSample += texture2DGradEXT(uSandstoneTex, vWorld.zy * 0.04,
                n64WorldDx.zy * 0.04, n64WorldDy.zy * 0.04).rgb * n64TriW.x;
            }
            if (n64TriW.y > 0.0) {
              n64GraniteSample += texture2DGradEXT(uSandstoneTex, vWorld.xz * 0.04,
                n64WorldDx.xz * 0.04, n64WorldDy.xz * 0.04).rgb * n64TriW.y;
            }
            if (n64TriW.z > 0.0) {
              n64GraniteSample += texture2DGradEXT(uSandstoneTex, vWorld.xy * 0.04,
                n64WorldDx.xy * 0.04, n64WorldDy.xy * 0.04).rgb * n64TriW.z;
            }
          }
          /* Both plates are decoded to linear on fetch (see colourSurface),
             and each is scaled back to the mean it had as an encoded value
             — slate 0.278 over a linear 0.076, granite 0.347 over 0.129 —
             so the tint, the contact threshold and the ledge rule below
             keep their tuned meaning and only the contrast inside a plate
             changes. The two need separate factors because the two
             photographs are not equally bright. */
          vec3 n64RockTexel = mix(n64RockSample * 3.66,
            n64GraniteSample * 2.69, n64RockKind);
          /* THE CONTACT. The vertex field says how much of this cell is
             rock; the plate says where on the face it breaks through. Snow
             settles in the plate's dark seams and the bright ribs shed it,
             so the transition sharpens from a cross-fade a cell wide into
             stone standing out of snow. No extra fetch: the texel is the one
             already in hand. The 4r(1-r) hump confines the breakup to the
             mixed band, so pure snow and pure rock are exactly what they were.
             (No back-ticks in here: this comment is inside a template literal.) */
          float n64RockLum = dot(n64RockTexel, vec3(0.30, 0.55, 0.15));
          float n64RockRaw = 1.0 - n64SnowMask;
          /* GRIT. Between the ribs, twenty metres apart, and a plate whose
             stones have averaged out by then there was nothing, and a face
             of soft ribs alone looked poured. Two fields, eight metres and
             three, long down the face, break every edge below. Each is gone
             by two pixels to a cell. */
          float n64GritFoot = length(n64WorldDx) + length(n64WorldDy);
          vec2 n64GritAt = vec2(vWorld.z + vWorld.x * 0.35, vWorld.y * 0.42 - vWorld.x * 0.12);
          float n64Grit = 0.0;
          if (n64GritFoot < 3.6) {
            n64Grit = (n64Noise(n64GritAt * 0.13) - 0.5) * (1.0 - smoothstep(1.8, 3.6, n64GritFoot))
              + (n64Noise(n64GritAt * vec2(0.40, 0.34) + 3.7) - 0.5) * 0.8
                * (1.0 - smoothstep(0.7, 1.4, n64GritFoot));
          }
          n64RockW = smoothstep(0.32, 0.68, n64RockRaw
            + ((n64RockLum - 0.44) * 2.4 + (n64Crag - 0.46) * 6.0 + n64Grit * 5.0)
              * n64RockRaw * (1.0 - n64RockRaw));
          /* The vertex colour is the two already stirred together, and ground
             a third stone was a third brown all over: mud, where a real slope
             is white with stone standing out of it. So they are parted again,
             the stone's own colour being known, and each is laid where it is.
             Far out on the rock there is no snow left in it to find, and
             there it is PALETTE.deep in linear light. */
          vec3 n64Stone = mix(${stoneOf(SNOWPACK.slate)}, ${stoneOf(SNOWPACK.iron)}, n64RockKind);
          vec3 n64SnowBody = mix(
            clamp((diffuseColor.rgb - n64Stone * n64RockRaw) / max(1.0 - n64RockRaw, 0.2),
              diffuseColor.rgb, vec3(0.84, 0.90, 1.0)),
            vec3(0.672, 0.760, 0.871), smoothstep(0.35, 0.75, n64RockRaw));
          n64Stone = mix(n64Stone, diffuseColor.rgb, smoothstep(0.75, 1.0, n64RockRaw));
          diffuseColor.rgb = mix(n64SnowBody, n64Stone * mix(vec3(1.0), n64RockTexel * 2.15, 0.82), n64RockW);
          // The gullies between the ribs see less sky.
          diffuseColor.rgb *= mix(1.0, (0.45 + 1.15 * n64Crag) * (1.0 + n64Grit * 1.1), n64RockW);
          diffuseColor.rgb *= 1.0 - n64RockInk * n64RockW
            * smoothstep(0.20, 0.72, 1.0 - n64StrataUp);
          /* Benches and ledges on a steep face hold snow, and hold it in the
             seams first. */
          float n64LedgeSnow = smoothstep(0.42, 0.76, n64StrataUp) * n64RockW
            * clamp(0.55 + 0.9 * (0.5 - n64RockLum) + 2.6 * (0.46 - n64Crag) - 2.4 * n64Grit, 0.0, 1.0);
          if (n64LedgeSnow > 0.005) {
            diffuseColor.rgb = mix(diffuseColor.rgb, n64SnowBody * 1.04,
              min(n64LedgeSnow * 0.5, 0.6));
          }
          // Couloirs: the deepest gullies are full of snow, steep or not.
          diffuseColor.rgb = mix(diffuseColor.rgb, n64SnowBody,
            smoothstep(0.42, 0.36, n64Crag + (n64RockLum - 0.44) * 0.45 + n64Grit * 0.42)
              * n64RockW * 0.9);
        }`)
      // Terrain always uses its height-field normal. Skip Three's unused
      // flat-normal derivatives, which would otherwise run after the fog exit.
      // The material's flatShading flag still preserves the shadow layout.
      .replace('#include <normal_fragment_begin>', `
        float faceDirection = gl_FrontFacing ? 1.0 : -1.0;
        vec3 normal = normalize(vSmoothNormal);
        vec3 nonPerturbedNormal = normal;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        /* The same beds that break up rock albedo lean its normal a few
           degrees, so they catch and lose the moving sun instead of reading as
           stripes painted on a smooth wall. Slate leans across its thin beds;
           iron follows the broader shelf dip. Their derivative gates are the
           ones already measured above, and it is the stone that is drawn that
           leans, not the ground that has some: by the vertex field, the snow
           on a mixed slope was ruled with level bands eight metres apart. */
        // Gone at four pixels a period, like the beds they lean (see there).
        if (n64RockW > 0.002) {
          float n64SlateLean = cos(mod(n64SlateC, 64.0) * 1.276272)
            * (1.0 - smoothstep(0.62, 1.23, n64SlateFoot));
          float n64IronLean = cos(mod(n64IronC, 64.0) * 0.785398)
            * (1.0 - smoothstep(1.0, 2.0, n64IronFoot));
          vec3 n64SlateDir = normalize(vec3(-0.22, 0.0, -0.11));
          vec3 n64IronDir = normalize(vec3(0.14, 0.0, -0.18));
          vec3 n64RockLean = mix(n64SlateDir * n64SlateLean,
            n64IronDir * n64IronLean, clamp(vRockKind, 0.0, 1.0));
          normal = normalize(normal + mat3(viewMatrix) * (n64RockLean * 0.18) * n64RockW);
        }
        if (n64Wall > 0.004) {
          vec2 n64Out = n64WallN.xz / max(length(n64WallN.xz), 1e-3);
          normal = normalize(normal + mat3(viewMatrix)
            * (vec3(n64Out.x, 0.0, n64Out.y) * n64Face.y * 0.6 - vec3(0.0, 0.0, n64Face.x * 1.3))
            * n64Wall * mix(0.55, 1.0, vRock));
        }
        /* The ribs' height, spent as light rather than geometry: its slope
           leans the smooth normal, at a scale the 75 cm mesh cannot carry.
           THE SLOPES ARE BAKED. The plate's B and A channels carry the two
           finite differences this block used to take with three fetches: the
           same 1.8 cm probe, along the same world axes, so the lean is the
           lean it was. One fetch now — and because a mip level of a slope map is the mean slope
           over its footprint, the relief anti-aliases itself with distance
           instead of needing to be cut off at a range. The old forward
           difference of a mip-filtered height turned to noise once a pixel
           outgrew the probe, and its gates had to kill it inside thirty
           metres at native resolution — which is most of why the mountain
           past the board read as a sheet of paper. The gates that remain are
           the two the mip chain cannot supply: a coherent early-out for the
           fetch once the footprint is reading a mip whose mean slope is
           nothing, and the corduroy's own rib footprint, because a regular
           carrier still owes the screen a Nyquist margin.
           (No back-ticks in here: this comment is inside a template literal.) */
        float n64CordFoot = abs(n64GroomDetailDx.y) + abs(n64GroomDetailDy.y);
        float n64GroomResolve = 1.0
          - smoothstep(0.55, 1.25, n64CordFoot / 0.021);
        float n64GroomDetail = n64GroomWeight * n64GroomResolve
          * (1.0 - smoothstep(90.0, 150.0, vDist));
        if (n64GroomDetail * n64SnowMask > 0.002) {
            /* B is the difference along +V, which is world X; A is along +U,
               which is world Z. The route tangent the vertex carries bends
               the second one with the ribs, exactly as the offset fetch it
               replaces did. */
            vec2 n64GroomSlope = texture2DGradEXT(uSnowGroomed, n64GroomDetailUv,
              n64GroomDetailDx, n64GroomDetailDy).ba * 2.0 - 1.0;
            normal = normalize(normal + mat3(viewMatrix) * (n64SnowMask * uSnowHeight * n64GroomDetail
              * vec3(n64GroomSlope.x, 0.0, n64GroomSlope.y - vGroomFrame.y * n64GroomSlope.x)));
        }
        /* The drifts' own shape, within reach of the board; past that the far
           drift lines below take over. On the piste the machine has been
           over them, and only what has fallen since lies in any. */
        float n64DriftLive = mix(1.0, 0.10 + 0.45 * n64FreshCover, vGroomed) * n64SnowMask
          * (1.0 - smoothstep(55.0, 110.0, vDist));
        if (n64DriftLive > 0.01) {
          n64DriftLive *= smoothstep(0.18, 0.62, n64Noise(vWorld.xz * 0.045 + 3.1));
          vec3 n64Drift = n64Drifts(vWorld.xz, n64Noise(vWorld.xz * 0.11 + 2.3) * 5.0);
          normal = normalize(normal - mat3(viewMatrix)
            * vec3(n64Drift.y, 0.0, n64Drift.z) * n64DriftLive);
          n64PackSky *= 1.0 + (n64Drift.x - 0.20) * 0.45 * n64DriftLive;
        }
        if (n64Traffic.x > 0.002) {
          normal = normalize(normal + mat3(viewMatrix)
            * vec3(n64Traffic.y, 0.0, n64Traffic.z + vGroomFrame.y * -n64Traffic.y)
            * n64SnowMask);
        }
        /* THE SNOW BETWEEN THE PLATES AND THE CURTAIN.

           Every surface this mountain has has let go by a hundred and eighty
           metres: the corduroy at 38, the plate normals at 90, the plate
           albedo at 180, and the geometry's own wind octaves at whatever cell
           size the graded grid has reached by then. Past that the ground is a
           sheet of paper — and on a surface that fills two thirds of the
           frame, a sheet of paper is the single loudest thing in the picture
           saying this is a rendering of snow rather than snow. Every fade in
           this file is individually correct and together they leave four
           hundred metres of mountain with nothing on it at all.

           What is genuinely out there is the same wind relief the near field
           has, at the only scale still worth resolving at that range: drift
           lines about eight metres apart, stretched a hundred metres down the
           prevailing wind. So this is that field continued — analytically,
           because a sine has an exact derivative and this is spent entirely
           as a normal, and because the one thing that must not happen at this
           distance is a repeating carrier landing on the pixel grid. It rides
           the same anisotropic axes as the chatter octave in the config and
           arrives as that octave's LOD gives up, so the near ground and the
           far ground are one surface described twice rather than two surfaces
           meeting at a ring.
           (No back-ticks in here: this comment is inside a template literal.)

           Three things stop it becoming wallpaper. The ridge lines are bent
           by their own long axis, so they braid and lean instead of combing;
           a slow warp, taken with the phases above the fog exit, makes them
           meander and vary their spacing as well; and two slow noise fields
           decide where the wind has actually worked, so the drifts come in
           runs and fields with smooth snow between them.

           ON THE PISTE IT IS A DIFFERENT SURFACE, chosen by the same groom
           mask the plates use — because a piste is not wind-blown. What a
           groomed slope shows at two hundred metres is not corduroy; the ribs
           went at 38. It is the seams between the machine's own passes, about
           five metres apart, running down the fall line in the groomer's
           frame and therefore bending with the route and forking with it. */
        float n64FarLive = smoothstep(60.0, 125.0, vDist)
          * (1.0 - smoothstep(380.0, 520.0, vDist)) * n64SnowMask;
        /* THE THREE PHASES AND THEIR FOOTPRINTS are measured before the
           fog exit, while every fragment in the quad is still present. Derivatives are only defined in uniform control flow, and
           the gate below is not uniform: it varies with distance across the
           60-125 m and 380-520 m fades and with the snow mask at every rock
           boundary, so a quad split along any of those owes the fragments
           inside no meaningful rate of change. Taking fwidth in there would
           hand the anti-moire gate a driver-dependent number in exactly the
           places it exists to protect. The same argument, and the same
           remedy, as the plate fetches above.
           (No back-ticks in here: this comment is inside a template literal.) */
        // Drift lines: eight metres across, a hundred down the wind.
        // Soft sastrugi over the top: three metres across, thirty along.
        // The machine's passes, in the groomer's own frame.
        /* Each carrier dissolves against its own screen footprint, and this
           is the load-bearing part rather than a nicety: measured in radians
           of phase per pixel, past about one and a half there are fewer than
           four pixels to a cycle and what reaches the screen is not drift, it
           is the moire this file has been burned by before. The anisotropy is
           what keeps the gate open at all down a piste seen nearly edge-on —
           almost all of the variation is across the run, which is the axis a
           grazing view foreshortens least. */
        if (n64FarLive > 0.003) {
          // Firm edges, so the fields read as fields and the snow between
          // them as calm, rather than one ripple at two strengths; and broken
          // again at a third of the scale, so a field is drifts in runs of a
          // few dozen metres, never one ripple carried across a whole slope.
          float n64FarPatch = 0.18 + 0.82 * smoothstep(0.30, 0.75,
            n64Noise(vWorld.xz * 0.0135));
          float n64FarRuns = smoothstep(0.28, 0.68,
            n64Noise(vWorld.xz * 0.027 + 11.7));
          /* THE MATERIAL, NOT THE TEXTURE. Which of the two far fields this
             ground gets is a question about whether a machine drove over it,
             and the groom *blend* is that answer — the generated groom mask
             with the storm's burial of it. The groom *weight* is the same
             answer multiplied by whether a WebP has finished decoding, which
             is the right gate for a texture fetch and the wrong one for this:
             none of these three carriers reads a texture. Keyed to readiness,
             a plate that never arrives left the piste permanently wind-drifted
             and permanently without its groomer seams, in a fallback the
             loader explicitly supports.
             (No back-ticks in here: this comment is inside a template literal.) */
          /* And only on ground the wind can lay them on. The carriers are
             straight stripes in world x, which on open snow are drifts and
             on a wall face stack into contour rings, a fingerprint up the
             face: nothing drifts in regular stripes up forty degrees.
             Whole to twenty-six, as steep as the run itself gets. */
          float n64FarWindLevel = n64FarLive * n64FarPatch * n64FarRuns
            * (1.0 - n64GroomBlend)
            * smoothstep(0.77, 0.90, dot(normalize(vSmoothNormal), viewMatrix[1].xyz));
          float n64FarA = 0.215 * n64FarWindLevel * n64FarFadeA;
          float n64FarB = 0.082 * n64FarWindLevel * n64FarFadeB;
          float n64FarG = 0.062 * n64FarLive * n64GroomBlend * n64FarFadeG;

          float n64FarCosA = cos(n64FarPhaseA) * n64FarA;
          float n64FarCosB = cos(n64FarPhaseB) * n64FarB;
          // The two field axes, then the same two rotated back into world XZ.
          float n64FarDAcross = n64FarCosA * 0.816 + n64FarCosB * 1.904;
          float n64FarDAlong = n64FarCosA * (2.1 * 0.0628 * cos(n64FarSwayA))
            + n64FarCosB * (1.3 * 0.224 * cos(n64FarSwayB));
          float n64FarSlopeX = n64FarDAcross * 0.985 + n64FarDAlong * 0.174;
          float n64FarSlopeZ = -n64FarDAcross * 0.174 + n64FarDAlong * 0.985;
          /* The groomer's V axis moves with x at unity and with z at minus the
             route tangent the vertex already carries, so a pass seam bends
             with the piste and chooses its own branch through a fork exactly
             as the corduroy does. */
          float n64FarCosG = cos(n64FarPhaseG) * n64FarG * 1.30;
          n64FarSlopeX += n64FarCosG;
          n64FarSlopeZ += n64FarCosG * -vGroomFrame.y;
          /* The drifts read in flat light too. A windward face is packed
             and pale and a lee is loose and shaded, so a little of the same
             carrier goes into the albedo, and the slow patch field leaves
             the worked ground a shade darker than the smooth snow between —
             which is what keeps the mid-field from going blank the moment a
             cloud takes the sun. Both reuse values already in registers. */
          diffuseColor.rgb *= 1.0 + (n64FarCosA + n64FarCosB) * 0.22
            - (1.0 - n64FarPatch) * 0.025 * n64FarLive;

          normal = normalize(normal + mat3(viewMatrix)
            * vec3(n64FarSlopeX, 0.0, n64FarSlopeZ));
        }`);
  };
  /* Keep direction-aware atmospheric fog and continuous Lambert response,
     then add the analytic snow/ice microfacet reflection that nothing else on
     the mountain receives. */
  /* The ground reads the shadow field the same way everything else does.

     It used to carry its own copy per vertex, which was free and which was
     also wrong in a way that took a player about a minute to notice. The
     shade of a vertex is a fact about where that vertex *is*, and out in the
     graded field a vertex moves every time the mesh re-anchors — it glides to
     its new sampling position over a few frames while its shade snaps to the
     destination at once. Every six metres of travel, four times a second, a
     band of far terrain was shaded for somewhere it had not arrived yet. That
     was the regular flicker.

     Sampling per fragment cannot have that problem, because the field is
     indexed by where the pixel is rather than by which vertex it came from:
     wherever a vertex glides to, the ground under it is lit correctly on the
     way. It costs one cached fetch on the largest surface in the frame, and
     it deletes the entire second code path — one march, one consumer, one
     way for the mountain and everything standing on it to be shaded. */
  shading.apply(material, { sheen: 1, canopy: true, hutLight: true });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  /* After everything that stands on it, and before the far range (0.5). Its
     fragments are the dearest in the frame, and in a forest a third of them
     were painted first and then covered by trees. */
  mesh.renderOrder = 0.4;

  /* THE SHADOW PROXY IS GONE, and this is where it stood.

     It was already the second attempt at the same problem. The full graded
     grid used to be drawn into the sun's depth map — two hundred and
     seventeen thousand triangles rasterised into a window that can only ever
     see the middle of them — and the proxy cut that to a near-field index
     over the same live buffers, about a hundred and thirteen thousand. Better
     by a factor of two and still, every frame, redrawing a picture of
     something that had not moved.

     Because it never does. A cast shadow is a function of the caster, the
     receiver and the light, and for the mountain shadowing itself all three
     are either fixed or changing on the timescale of a three-minute day. That
     is precisely what a precomputation is for, and `TERRAIN.shade` is it: the
     horizon march at the head of this function, published as one small
     texture and folded into the light loop above — on the ground and on
     everything standing on it. The depth map now holds only the things that
     genuinely move through it — the trees, the huts, the animals and the
     rider — which is what it was worth having for. */

  let anchorX = NaN;
  let anchorZ = NaN;
  let anchorY = NaN;
  let anchorSeed;

  /* A hop replaces sixty bytes a vertex, and all eight megabytes of it used
     to be sent in the frame of the swap: a long frame twice a second. The
     next surface is finished before its lead starts to play, so it goes up
     behind that, one attribute a frame, into the set nothing is drawn from. */
  let sent = 0;
  function sendNext() {
    const next = geometry.attributes[`next-${SURFACE[sent][0]}`];
    next.array = lattice.nextSurface[sent];
    next.needsUpdate = true;
    sent++;
  }

  /* Show the live surface: the set it was sent to becomes the one drawn,
     after whatever the lead had no frame for. The lattice swaps arrays
     rather than copying them, at every commit and whenever a build comes back
     from the worker, so both sets are left pointing at what it holds now: a
     retired array may be the worker's by the time a lost context asks for it. */
  function publish() {
    const live = [lattice.positions, lattice.normals, lattice.colors, lattice.surface,
      lattice.groomFrame];
    for (const [i, [name]] of SURFACE.entries()) {
      const shown = geometry.attributes[name];
      const next = geometry.attributes[`next-${name}`];
      shown.array = next.array = live[i];
      if (i >= sent) next.needsUpdate = true;
      geometry.setAttribute(name, next);
      geometry.setAttribute(`next-${name}`, shown);
    }
    sent = 0;
    uploadMorph();
  }

  /* Each half takes a fifth of a second: long enough that a distant slope
     settling into its new shape reads as nothing at all, short enough that a
     fast run's next build is seldom kept waiting for the pair. A lead never
     starts over a follow still in progress — the surface it recorded as "on
     screen" would no longer be — so the morph is also the floor on the
     commit cadence. `morphPhase` is which half the attributes hold: 0 none,
     1 the lead (until the swap), 2 the follow. */
  const MORPH_SECONDS = 0.2;
  let morphT = 1;
  let morphPhase = 0;
  const easeMorph = (t) => t * t * (3 - 2 * t);
  // Nothing to walk from: a cold fill shows its own surface at once.
  function settleMorph() {
    lattice.clearMorph();
    morphT = 1;
    morphPhase = 0;
    morphK.value = 0;
  }
  function uploadMorph() {
    const a = geometry.attributes;
    a.aMorphDY.array = lattice.morphDY;
    a.aMorphDN.array = lattice.morphDN;
    a.aMorphDC.array = lattice.morphDC;
    a.aMorphDS.array = lattice.morphDS;
    a.aMorphDY.needsUpdate = true;
    a.aMorphDN.needsUpdate = true;
    a.aMorphDC.needsUpdate = true;
    a.aMorphDS.needsUpdate = true;
  }

  // Six-metre anchor steps keep the fine lattice fixed in world space.
  const stride = ANCHOR_STRIDE;

  // Adapt rebuild cadence to CPU duty; a two-stride cap preserves the
  // collision-exact near field. Keep the old console probe harmless.
  // `buildHere` keeps every re-anchor on the main thread, worker or not.
  const probe = { snapMorph: false, buildHere: false };

  const ANCHOR_MUL_MAX = 2;
  const ANCHOR_DWELL = 3;    // commits to hold a level before moving again
  /* The anchor leads the rider by about one commit cycle of travel. Taken
     where the rider stood when its build began, it was a cycle behind at the
     commit and two by the next, and past forty metres a second the board ran
     off the fine lattice onto coarse rings: drawn snow and trail no longer the
     ground underfoot. Capped so the fine lattice still reaches past the camera. */
  const ANCHOR_LEAD_SECONDS = 0.7;
  const ANCHOR_LEAD_MAX = TERRAIN.uniformNear * 0.5;
  let leadX = NaN;
  let leadZ = NaN;
  let leadVX = 0;
  let leadVZ = 0;
  let frameMs = 1000 / 60;
  let anchorMul = 1;
  let anchorDwell = 0;
  let buildStartedAt = 0;
  let buildIdleFrom = 0;

  // Fill the next lattice in short row batches while the current one stays
  // fixed in world space, whenever it is built here rather than in the
  // worker (see below). Shadow tiles are prepared in a worker of their own.
  const BUILD_BUDGET_MS = 4.0;
  /* …and twice that while the rider is outrunning the fine lattice, which
     only flow speeds do. Hurrying the morph instead shortened the cycle as
     well, but snapped metres of re-measured ground in view and the snow
     under the board with it; spending time is the one fix nobody can see. */
  const BUILD_BUDGET_OUTRUN_MS = 8.0;
  /* The deadline is only tested between batches, so a batch is also the
     budget's overrun. Eight rows cost about 1.3 ms and turned a 4 ms budget
     into a measured 6; four rows halve the tail for no extra per-row work. */
  const BUILD_BATCH_ROWS = 4;
  let build = null;
  const clockNow = () => (globalThis.performance?.now?.() ?? Date.now());

  /* THE BUILD, OFF THE MAIN THREAD.

     A re-anchor is some thirty milliseconds of arithmetic on a fast laptop:
     heights, surface and both halves of the geomorph for a hundred and
     thirty-six thousand vertices, which the budget above spread over a
     dozen frames, four milliseconds at a time, every time the anchor moved.
     Nothing else on the main thread cost as much, and on a phone it cost
     several times more. So a module worker builds it: `terrain-worker.js`
     runs the same `createLattice` over the same seeded modules, from a
     replica of this lattice, and posts the finished arrays back. Swapping
     them in costs nothing, and they are the bits the stages below would
     have computed. The stages stay, for browsers without module workers, a
     worker that has failed, and a build that would not arrive in time.

     In time means before the rider outruns the live lattice. A result still
     has to wait out any follow that is playing and then play its own lead,
     and all of that before the rider is three quarters of the uniform field
     from the anchor, where `update` calls it outrunning. If the worker's
     usual turnaround would miss that and a build here would not, the build
     is finished here, at once: one long frame is cheaper than the board
     running out onto coarse rings. If neither would make it, which only
     flow speeds manage, the worker is still the sooner of the two, and no
     frame is spent. A worker that goes quiet for a second hands its builds
     back to the rows-a-frame stages, and after five it is retired. */
  const MESH_FIRST_LATENCY_MS = 250; // before any answer: module load, a cold replica
  const MESH_STALL_MS = 1000;        // past this an answer is not coming soon,
  const MESH_DEAD_MS = 5000;         // and past this not at all: retire the worker
  let meshWorker = null;
  let meshJobId = 0;
  const meshJobs = new Map();        // posted and not yet answered, by id
  let meshSpare = [];                // arrays this thread is done with, for the worker to refill
  let meshLatency = 0;               // post to answer, smoothed
  let meshBuildMs = 0;               // the worker's own time per build, smoothed
  let meshLateBuilds = 0;            // builds finished here because it would have been late

  function startMeshWorker() {
    if (typeof Worker === 'undefined') return;
    try {
      meshWorker = new Worker(
        new URL('./terrain-worker.js', import.meta.url), { type: 'module' },
      );
      meshWorker.onmessage = onMeshResult;
      meshWorker.onerror = retireMeshWorker;
      meshWorker.onmessageerror = retireMeshWorker;
      // The grid and the palette as this thread has them; see `terrainLayout`.
      meshWorker.postMessage({ layout: terrainLayout(), palette });
    } catch {
      retireMeshWorker();
    }
  }

  function retireMeshWorker() {
    meshWorker?.terminate();
    meshWorker = null;
    meshJobs.clear();
    meshSpare = [];
    // A build that was waiting on it carries on here, as builds always did.
    if (build) build.job = null;
  }

  function spend(arrays) {
    if (meshWorker) meshSpare.push(...arrays);
  }

  function postMeshJob(next) {
    if (!meshWorker || probe.buildHere) return;
    const job = { id: ++meshJobId, postedAt: clockNow(), result: null };
    const spare = [...new Set(meshSpare.map((a) => a.buffer))]
      .filter((buffer) => buffer.byteLength > 0);
    meshSpare = [];
    meshJobs.set(job.id, job);
    next.job = job;
    try {
      meshWorker.postMessage({
        id: job.id,
        seed: getWorldSeed(),
        ax: next.ax,
        az: next.az,
        ay: next.ay,
        morph: next.morph,
        // The live surface, which the geomorph walks from.
        from: { ax: anchorX, az: anchorZ, ay: anchorY },
        spare,
      }, spare);
    } catch {
      retireMeshWorker();
    }
  }

  function onMeshResult(event) {
    const result = event.data;
    const job = meshJobs.get(result.id);
    if (!job) return;
    meshJobs.delete(result.id);
    const latency = clockNow() - job.postedAt;
    meshLatency = meshLatency ? meshLatency + (latency - meshLatency) * 0.25 : latency;
    meshBuildMs = meshBuildMs
      ? meshBuildMs + (result.buildMs - meshBuildMs) * 0.25 : result.buildMs;
    if (build?.job === job) {
      job.result = result;
      return;
    }
    // Answered after it stopped being wanted (a restart, a new seed, or a
    // build finished here first): only its arrays are still worth anything.
    spend([result.heights, result.runnelCuts, ...result.surface,
      ...(result.lead ?? []), ...(result.follow ?? [])]);
  }

  // The worker's build, taken in where stages 0 to 2 would have left it.
  function installMeshResult(next) {
    const { result } = next.job;
    next.job = null;
    spend(lattice.adopt(result, next.ax, next.az));
    next.lead = result.lead;
    next.follow = result.follow;
    next.busy += result.buildMs;
    next.stage = next.morph ? 3 : 2;
    next.row = 0;
  }

  /* Whether a build still waiting on the worker should go on here instead,
     and with what budget: 0 to keep waiting, `budget` to carry on a few
     rows a frame as builds always did, Infinity to finish it now. */
  function meshTakeOver(next, budget) {
    const now = clockNow();
    const waited = now - next.job.postedAt;
    // The worker answers in order, so its silence dates from the oldest job
    // still unanswered, which may be one a build here has already replaced.
    let silent = waited;
    for (const job of meshJobs.values()) silent = Math.max(silent, now - job.postedAt);
    if (silent > MESH_DEAD_MS) {
      retireMeshWorker();
      return budget;
    }
    // An answer already overdue is expected to keep it up for half as long
    // again as it has been waited for; a worker that has stalled, for ever.
    const expected = meshLatency || MESH_FIRST_LATENCY_MS;
    const stalled = silent > Math.max(4 * expected, MESH_STALL_MS);
    const eta = stalled ? Infinity : Math.max(expected - waited, waited / 2);
    // What a result still has to sit through: the rest of any follow that is
    // playing, and its own lead.
    const need = (1 - morphT + (next.morph ? 1 : 0)) * MORPH_SECONDS * 1000;
    // When the rider, carrying on as now, is outrunning the live lattice.
    const edge = TERRAIN.uniformNear * 0.75;
    const rx = leadX - anchorX;
    const rz = leadZ - anchorZ;
    const rv = rx * leadVX + rz * leadVZ;
    const vv = leadVX * leadVX + leadVZ * leadVZ;
    const inside = rx * rx + rz * rz - edge * edge;
    const left = inside >= 0 ? 0
      : vv > 1e-4 ? (Math.sqrt(rv * rv - vv * inside) - rv) / vv * 1000 : Infinity;
    if (eta + need <= left) return 0;
    const here = meshBuildMs || expected;
    if (!stalled) return here + need <= left ? Infinity : 0;
    // A worker that has gone quiet hands back to the rows-a-frame build,
    // unless only finishing at once would still be in time.
    const sliced = Math.ceil(here / budget) * frameMs;
    return sliced + need > left && here + need <= left ? Infinity : budget;
  }

  startMeshWorker();

  function beginBuild(ax, az, ay) {
    // The snapped lattice belongs to the build's own anchor and holds still
    // for its whole amortised run — the live surface never reads it.
    lattice.prepareHeightReuse(ax, az, anchorX, anchorZ, anchorSeed);
    build = {
      ax, az, ay, stage: 0, row: 0, morph: lattice.morphSource && !probe.snapMorph,
      busy: 0, job: null, lead: null, follow: null,
    };
    buildStartedAt = clockNow();
    postMeshJob(build);
  }

  function commitBuild(next) {
    // Publish one complete surface atomically. The dyadic world lattice does
    // not morph: copying/translation through a third buffer only cost time
    // and exposed the previous surface for an extra frame at each anchor.
    if (next.follow) spend(lattice.adoptMorph(next.follow));
    lattice.commitSurface();
    anchorX = next.ax;
    anchorZ = next.az;
    anchorY = next.ay;
    anchorSeed = getWorldSeed();
    mesh.position.set(anchorX, anchorY, anchorZ);
    setTileOrigins(anchorX, anchorZ);
    if (next.morph) {
      morphPhase = 2;
      morphT = 0;
      morphK.value = 1;
    } else {
      settleMorph();
    }
    build = null;
    publish();

    const settled = clockNow();
    // Busy time only: a finished build waiting out a morph is not load.
    const span = next.busy;
    const idle = Math.max(0, settled - buildIdleFrom - span);
    buildIdleFrom = settled;
    if (anchorDwell > 0) {
      anchorDwell -= 1;
    } else {
      const duty = span / Math.max(1e-3, span + idle);
      if (duty > 0.75 && anchorMul < ANCHOR_MUL_MAX) {
        anchorMul += 1;
        anchorDwell = ANCHOR_DWELL;
      } else if (duty < 0.35 && anchorMul > 1) {
        anchorMul -= 1;
        anchorDwell = ANCHOR_DWELL;
      }
    }
  }

  /* The stages: 0 heights, 1 surface, 2 the lead's deltas, 3 waiting for
     the last follow to finish, 4 the lead playing, 5 folding it in, 6 the
     follow's deltas, then the swap. A build with nothing to morph from goes
     from 1 to the swap once the last follow has finished. A build from the
     worker arrives at 3 (or 2) with 5 and 6 done as well, and swaps as soon
     as its lead has played. Busy time is the work stages' own, or the
     worker's, for the anchor's duty cycle: waiting out a morph is not load. */
  function startLead() {
    if (build.lead) spend(lattice.adoptMorph(build.lead));
    uploadMorph();
    morphPhase = 1;
    morphT = 0;
    morphK.value = 0;
    build.stage = 4;
  }

  function advanceBuild(budget = BUILD_BUDGET_MS) {
    if (!build) return;
    if (build.job) {
      if (build.job.result) {
        installMeshResult(build);
      } else {
        const takeOver = meshTakeOver(build, budget);
        if (!takeOver) return;
        // Its answer will be thrown away when it lands.
        meshLateBuilds++;
        build.job = null;
        budget = takeOver;
      }
    }
    if (build.stage === 2 && !build.morph) {
      if (morphT >= 1) commitBuild(build);
      return;
    }
    if (build.stage === 3) {
      if (morphT >= 1) startLead();
      return;
    }
    if (build.stage === 4) {
      if (sent < SURFACE.length) sendNext();
      if (morphT < 1) return;
      if (build.follow) {
        commitBuild(build);
        return;
      }
      build.stage = 5;
      build.row = 0;
    }
    const started = clockNow();
    const deadline = started + budget;
    do {
      const rowTo = Math.min(vertsZ, build.row + BUILD_BATCH_ROWS);
      lattice.buildRows(build.stage, build.ax, build.az, build.ay, build.row, rowTo);
      build.row = rowTo;

      if (build.row >= vertsZ) {
        build.row = 0;
        build.stage = build.stage === 2 ? 3 : build.stage + 1;
        if (build.stage === 2 && !build.morph) break;
        if (build.stage === 3 || build.stage === 7) break;
      }
    } while (clockNow() < deadline);
    build.busy += clockNow() - started;
    if (build.stage === 7) commitBuild(build);
    else if (build.stage === 2 && !build.morph && morphT >= 1) commitBuild(build);
    else if (build.stage === 3 && morphT >= 1) startLead();
  }

  function update(x, z, dt = 1 / 60) {
    if (dt > 0 && Number.isFinite(leadX)) {
      const k = 1 - Math.exp(-dt / 0.25);
      leadVX += ((x - leadX) / dt - leadVX) * k;
      leadVZ += ((z - leadZ) / dt - leadVZ) * k;
    }
    leadX = x;
    leadZ = z;
    if (dt > 0) frameMs = dt * 1000;
    const outrun = Math.hypot(x - anchorX, z - anchorZ) > TERRAIN.uniformNear * 0.75;
    if (morphT < 1) {
      morphT = Math.min(1, morphT + Math.max(0, dt) / MORPH_SECONDS);
      // The lead walks the old mesh out to the new ground, the follow walks
      // the new mesh in from the old.
      const e = easeMorph(morphT);
      morphK.value = morphPhase === 1 ? e : 1 - e;
    }
    const surfaceReveal = 1 - Math.exp(-3.2 * dt);
    snowReady.value += (snowReadyTarget - snowReady.value) * surfaceReveal;
    updateShadowCache(x, z);
    // Failure fallback is itself a lighting transition, never a state cut.
    const shadeHealthTarget = shadeWorkerHealthy ? 1 : 0;
    shadeHealth += (shadeHealthTarget - shadeHealth)
      * (1 - Math.exp(-3.5 * Math.max(0, dt)));
    shading.uniforms.uShadeLevel.value = sunLevel * shadeHealth;
    /* The rail under the control loop above. Coarsening trades the anchor's
       proximity for frames, and the one thing it must never spend is the
       rider's own footing: past three quarters of the uniform near lattice
       the grid goes straight back to one stride whatever the duty cycle
       thinks, and holds there for a dwell. With the anchor leading the rider
       this is a guard against a runaway rather than part of the ordinary
       cycle — but a controller with no bound on the quantity it is allowed
       to degrade is not a controller. */
    if (anchorMul > 1 && outrun) {
      anchorMul = 1;
      anchorDwell = ANCHOR_DWELL;
    }
    const step = stride * anchorMul;
    let leadDX = leadVX * ANCHOR_LEAD_SECONDS;
    let leadDZ = leadVZ * ANCHOR_LEAD_SECONDS;
    const lead = Math.hypot(leadDX, leadDZ);
    if (lead > ANCHOR_LEAD_MAX) {
      leadDX *= ANCHOR_LEAD_MAX / lead;
      leadDZ *= ANCHOR_LEAD_MAX / lead;
    }
    const ax = Math.round((x + leadDX) / step) * step;
    const az = Math.round((z + leadDZ) / step) * step;

    const ay = heightAt(ax, az);
    if (!Number.isFinite(anchorX)) {
      anchorX = ax;
      anchorZ = az;
      anchorY = ay;
      anchorSeed = getWorldSeed();
      mesh.position.set(ax, ay, az);
      setTileOrigins(ax, az);
      lattice.fill(ax, az, ay);
      settleMorph();
      publish();
      return;
    }

    const budget = outrun ? BUILD_BUDGET_OUTRUN_MS : BUILD_BUDGET_MS;
    if (build) {
      advanceBuild(budget);
      return;
    }
    if (ax === anchorX && az === anchorZ) return;

    beginBuild(ax, az, ay);
    advanceBuild(budget);
  }

  function snapSnowReady() {
    if (snowReadyTarget === 1) snowReady.value = 1;
  }

  /* The snow's own light and its recent past, before the frame that shows
     them. New snow comes with a storm and takes a few minutes to settle into
     what lies there; the sun's melt freezes overnight and is a glaze until the
     middle of the morning, and the afternoon is warm enough to turn it coarse. */
  function relight(renderer, w, dt = 0) {
    const m = packMood.value;
    m.x = Math.max(w.storm, m.x * Math.exp(-dt / 140));
    const hour = w.tod * 24;
    const warm = smoothstep(11, 13.5, hour) * (1 - smoothstep(16, 18, hour));
    m.y = 1 - smoothstep(9.5, 12.5, hour) * (1 - smoothstep(16.5, 18.5, hour));
    m.z = warm * (1 - w.storm);
    m.w = smoothstep(0.3, 0.9, w.storm);
    snowpack.relight(renderer, shading.uniforms.uSunDir.value);
  }

  function reset(x, z) {
    build = null;
    sent = 0;

    // A restart is a fresh read on the machine, not a continuation of the
    // last one's verdict: give the near lattice back and let it re-earn any
    // coarsening from the frames that follow.
    anchorMul = 1;
    anchorDwell = 0;
    buildIdleFrom = clockNow();
    // A restart is a standing start: no speed to lead the anchor by.
    leadX = NaN;
    leadVX = 0;
    leadVZ = 0;
    const ax = Math.round(x / stride) * stride;
    const az = Math.round(z / stride) * stride;
    const ay = heightAt(ax, az);

    /* The whole-lattice fill is a hundred and eleven thousand vertices taken
       in one frame — the same work `advanceBuild` deliberately spreads over
       ten at a four-millisecond budget — and a restart that resumes exactly
       where it already was does not need any of it. A checkpoint restart
       lands the rider back on the gate they took, so the rounded anchor is
       routinely the one already standing, and the buffers already hold it.
       (This cannot be extended to a moved anchor by routing through
       `beginBuild`: `commitBuild` translates the previous anchor's world
       state into the new one, and on the uncurtained `R` path that would
       show two or three frames of the old location.) */
    const sameAnchor = ax === anchorX && az === anchorZ && !Number.isNaN(anchorY)
      && anchorSeed === getWorldSeed();

    anchorX = ax;
    anchorZ = az;
    anchorY = ay;
    anchorSeed = getWorldSeed();
    mesh.position.set(ax, ay, az);
    setTileOrigins(ax, az);

    /* A lead that has started is drawn over the live buffers, and once it
       has played they hold it folded in (see `foldLeadRows`) — no longer this
       lattice's own surface. So the abandoned build takes them down with
       it: a fresh fill, the same as a moved anchor. */
    if (!sameAnchor || morphPhase === 1) {
      lattice.fill(ax, az, ay);
      settleMorph();
      publish();
    } else if (morphT < 1) {
      // The same ground, cut to rather than walked to.
      settleMorph();
      uploadMorph();
    }

    initializeShadowCache(x, z);
    snapSnowReady();
  }

  /* Where the sun is, and how much of its shadow is being spent. `main.js`
     hands both over once a frame from the shared shading block and from the
     sky's own fade, so the mountain's precomputed shadow arrives and leaves
     on exactly the same dusk as the depth map's. */
  function setSun(dirX, dirY, dirZ, level) {
    sunLevel = level;
    let azimuth = Math.atan2(dirX, -dirZ);
    if (azimuth < SHADE.azimuth[0] - Math.PI) azimuth += Math.PI * 2;
    if (azimuth > SHADE.azimuth[1] + Math.PI) azimuth -= Math.PI * 2;
    const along = Math.max(0, Math.min(1,
      (azimuth - SHADE.azimuth[0]) / (SHADE.azimuth[1] - SHADE.azimuth[0])));
    shading.uniforms.uShadeSlice.value = along * (shadeDirections - 1);
    shading.uniforms.uShadeLevel.value = level * shadeHealth;
  }

  return {
    mesh,
    setSun,
    update,
    reset,
    snapSnowReady,
    // Settles once both snow plates have finished arriving, one way or the
    // other. The loading read-out is its only consumer; nothing in the game
    // waits on it, because nothing in the game has to.
    surfacesReady,
    relight,
    lendFaces: (texture) => { facesSurface.value = texture; },
    vertexCount: count,
    probe,
    debug: () => ({
      anchorX, anchorY, anchorZ, morphing: morphT < 1, morph: +morphK.value.toFixed(3), morphPhase, anchorMul,
      snow: packMood.value,
      reusedHeights: lattice.reusedHeights,
      reusedSurfaces: lattice.reusedSurfaces,
      chapter: chapterNameAt(anchorZ),
      worker: {
        running: !!meshWorker,
        latency: +meshLatency.toFixed(1),
        buildMs: +meshBuildMs.toFixed(1),
        pending: meshJobs.size,
        lateBuilds: meshLateBuilds,
      },
      shade: {
        page: [shadePageSamplesX, shadePageSamplesZ],
        span: [shadePageSpanX, shadePageSpanZ],
        texel: +shadeSpacing.toFixed(2),
        directions: shadeDirections,
        slice: +shading.uniforms.uShadeSlice.value.toFixed(2),
        level: +sunLevel.toFixed(2),
        health: +shadeHealth.toFixed(2),
        center: [shadeCenterX, shadeCenterZ],
        pending: pendingShadeTiles.size,
      },
      building: build ? {
        stage: build.stage,
        row: build.row,
        rows: vertsZ,
      } : null,
    }),
  };
}
