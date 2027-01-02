/* Everything standing on the mountain: trees, young trees, shrubs, deadwood,
   rocks and race gates.

   The hill is filled a band at a time — forty metres of it — and every band
   is generated from its own index, so the same stretch of mountain always
   grows the same forest. Bands behind the rider are dropped and their
   instances handed to bands ahead. Nothing is stored between visits because
   nothing needs to be: the seed is the coordinate.

   NOTHING ON THIS MOUNTAIN IS BUILT ANY MORE, and the going of it is worth a
   paragraph because each piece took a whole mechanism with it.

   A kicker used to be a shape added to the height function — `liftAt` — so
   that the rider rode it for the same reason they rode the hill, and its mesh
   was built by sampling the same sum so the two could never disagree. That
   was a good design for a thing that should not have existed. A built ramp is
   a games idea: it is the same wedge every time, it announces itself in amber,
   and the moment there are two of them on a hillside the mountain reads as a
   venue somebody dressed rather than as a mountain. Worse, it made the
   interesting question — *where do I get air* — into a question with a
   printed answer.

   What replaced them is not a substitute prop. It is `TERRAIN.character`:
   the hill now rides in chapters, and a chapter of short bumps throws a rider
   further, more often and in more different ways than a row of identical
   wedges ever did, because curvature is what launches and the mountain has
   four octaves of it to spend. See the long note in `config.js`.

   The visible saving is that `world.height` is now `heightAt` and nothing
   else. That function is called about twenty-five times per physics step at
   120 Hz, and every one of those calls used to walk a list of ramps first.

   THE PARK AND ITS RAILS WENT THE SAME WAY, later and for the same reason.
   What survived the kickers was a hundred and fifty metres of hill with three
   steel bars laid down it, announced by a gate pair — which is still a venue
   somebody dressed rather than a mountain. And it was expensive in a way a
   prop is not: a rail is a line the rider gets locked onto, so it needed a
   catch test in the air step, a whole `grind` state in the physics, a friction
   constant, a scoring event, two queries on the world adapter, two instanced
   pools, and a stretch of hill that had to be *told* it was special. All of
   that is gone. What is left — the solids list, the gates, the ecology — is
   made entirely of facts about positions, with no place anywhere that has
   rules attached to it.

   The forest used to be one tree. A cylinder, a cone and a smaller cone,
   scaled to three sizes and tinted four greens — and a hillside of that
   reads as wallpaper, because every silhouette is the same silhouette and
   the eye finds the repeat immediately. These are grown instead: a trunk,
   whorls of branches that shorten as they climb it, needles carried out
   along those branches, and snow loaded on top of them. Twelve of them are
   grown once at load from fixed seeds and then instanced, so a forest of
   three hundred trees costs twelve draw calls and no two neighbours are the
   same tree.

   What differs between two of those twelve is now their shape and nothing
   else, because colour has moved out of the geometry and onto the instance.
   A conifer's needles are baked as three *values* — a dark interior, a mid,
   a lit tip — and the per-instance colour is the needle colour itself rather
   than a wash over one, so twelve shapes and twelve draw calls can carry a
   blue-green spruce standing next to a yellow-green pine next to the
   near-black of a wet fir, with the odd rust-brown one that is dying on its
   feet. The twelve tints it replaced ran from #ffffff to #eef0f4, which is
   four ways of saying "leave it alone", and a hillside of them was twelve
   trees repeated forty times each.

   That is only safe because of one float per vertex. An instance colour
   multiplies *everything* in the mesh, and the one rule this palette has is
   that snow is glacier and never white — so the first attempt, which simply
   widened the tints, was a forest wearing cream and khaki snow, and it was
   the snow that gave it away long before the needles did. `surfaceOwn` says how
   much of a surface is its tree's own colour to choose: all of it for
   needles, none of it for snow, and a third for a needled trunk, which
   should drift with its tree without ceasing to be bark. The vertex shader
   walks the instance colour back out again by whatever is left. Every tree
   on this mountain therefore wears exactly #d6e3f4 — not because the tints
   were chosen carefully, but because there is no tint that could move it.

   The rocks and the shrubs are grown the same way and for the same reason.
   Both of them used to be a single stock polyhedron, which was survivable
   while nothing on this mountain cast a shadow onto anything else.

   And the stone now comes in three jobs rather than one. A *hazard* is the
   single readable boulder standing on the verge that a rider who has left the
   line has to deal with. A *stone* is scenery further out, and it now runs
   from a cobble to a glacial erratic twenty times its volume — one family, one
   growth, a squared draw over a factor of twenty, and every one of them bedded
   against the lowest ground its own footprint covers rather than the height
   under its middle. A *crag* is the flanks' geology: a stack of tipped slabs
   standing out of the containment bank, which is the first thing on this
   mountain to put a hard edge on that skyline. Every visible scenery prop is
   solid again; only course gates and Swiss waymarks remain pass-through.

   NOTHING STANDS ON THE GROOMED SNOW. Not a tree, not a rock, nothing but the
   gates — and that is a rule about what a piste *is* rather than a difficulty
   setting. A groomer drives the full width of the corridor; anything it would
   have driven over is not there. Two things used to break it and both are
   gone: a few trees planted inside the corridor once the run had warmed up,
   and the boulder hazard, which was authored between the centre line and the
   piste lip. The forest now starts `PROPS.verge` past the groomed edge and the
   boulder stands in the powder shoulder just beyond it, which is where a blown
   turn actually puts a rider — so nothing has stopped being dangerous, it has
   only stopped being in the middle of the run. */

import {
  heightAt, nearestCenter, corridorHalfAt, centersAt, waysAt, normalFrom, SNOWPACK, getTerrainMaterialAt,
  chapterTreesAt, gateSlotsIn, guideAt, sideHitsIn, torHeightAt, pillowHeightAt, gradeAt, wanderAt,
  rockBandAt,
} from './terrain.js';
import { createModelUpgrader } from './importedModels.js';
import { growCardSpruce, createTwigAtlas, SPRUCE_LAYOUT, rootRing } from './spruce.js';
import { stream, hash2, noise2, snoise2 } from './noise.js';
import { compose, weld } from './geom.js';
import { parseGlb } from './glb.js';
import { track } from './loading.js';
import { PROPS, HARD, SOFT, JUMPABLE } from './config.js';
import { sharedTexture } from './textures.js';
import { onHutGround } from './huts.js';
import { bindDistancePrefix } from './instance-lod.js';
import { createSolidIndex } from './solid-index.js';

const {
  band, ahead, behind, biomes: BIOMES,
} = PROPS;

const TAU = Math.PI * 2;

const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smoothstep = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/* Snow on anything standing on the mountain.

   Painted in the same glacier as the ground rather than the near-white it
   used to be. Snow on a branch is snow that fell out of the same sky as the
   snow underneath it, and a tree wearing a whiter one than the hill is a tree
   that has been cut out and pasted on. */
const SNOW = '#d6e3f4';

/* A shrub's bare wood: cold, and about half the way to the drift it is
   standing in rather than the tree bark it used to be painted with. That is
   the whole of the black-sticks fix and the reasoning is in `growShrub`,
   beside the geometry that had to move with it. */
const THICKET = '#7d8496';

/* The colour of a stand, which is a range and not a list.

   Every one of these is the *final* colour of a tree's needles at its lit
   tip, because that is what the instance colour has become. The two greens
   are the ends of the axis a healthy conifer sits on; a stand is a scatter
   along it rather than six species with six fixed greens.

   `deep` and `lit` are the two ends of the value range, and they are chosen
   in the space the eye reads and squared into the space the multiply happens
   in. Picking a level straight off a linear multiplier is what puts nine
   trees out of ten at the same brightness — half the light is a long way
   from half as bright.

   Nothing here is allowed near the rider's high-vis orange. The rust is a
   dark, unsaturated brown and it is capped below full brightness on purpose:
   one warm thing in the frame is a rider, two is a mess. */
export const STAND = {
  cold: '#1f483b',       // deep alpine spruce needle green
  warm: '#2f5b28',       // sunlit mountain pine green
  rust: '#5a422d',       // the odd one dying on its feet
  ghost: '#50564b',      // and the odd one that has finished
  timberCold: '#807e78', // a dead larch, weathered grey
  timberWarm: '#857866', // and one that still has some sap in the memory
  deep: 0.42,            // how dark the back of a wet stand goes
  lit: 1.15,             // and how light a tree catching the low sun does
  odds: 0.05,            // how often a conifer is rust, and how often a ghost
  cap: 0.92,             // the brightest either of those two is allowed
  wood: 0.35,            // how much of its tree's cast a needled trunk takes
};

/* Needles and bare timber, baked as values rather than colours.

   Three stops, and the ratios between them are the ratios the hand-written
   palettes had — a spruce's `#1e4f37` was 0.34 of the light of its `#3c7d5b`
   in linear terms, which is what `#9c9c9c` is of white. Getting that from the
   old numbers rather than choosing it fresh is the only reason the trees
   still read as the same trees under the new scheme. */
const NEEDLE_STOPS = ['#9c9c9c', '#d6d6d6', '#ffffff'];
const BARE_STOP = '#ffffff';

/* How much of a surface belongs to its tree rather than to the mountain.
   See the head of the file: this is the number the vertex shader mixes on. */
const OWN_SNOW = 0;
const OWN_ALL = 1;

/* HOW MUCH SOONER A PROP GOES INTO THE WEATHER THAN THE HILL DOES.

   Everything standing on this mountain is darker than the snow it stands in,
   and that is a problem the fog cannot solve on its own. One extinction curve
   applied to both takes the ground out of the picture at about half the
   distance it takes a conifer out, so beyond a couple of hundred metres the
   hill has dissolved and the forest on it has not — which reads, unmistakably
   and wrongly, as trees hanging in the air with nothing under them.

   It is worth saying that this was measured rather than assumed. Every live
   tree instance was raycast down onto the drawn terrain, binned by range: the
   mean gap is *negative* half a metre at three hundred metres and the worst
   positive gap anywhere is one metre, against a fifteen-metre tree. Nothing is
   floating. The ground had simply gone.

   So the knob lives in the curtain and not in the placement. See `uFogPull`
   in shading.js: the number is how much further away the surface pretends to
   be when it asks how faded it should be.

   All three sit at neutral now, on purpose. The first cut (2.45 on trees)
   overshot the other way — at that strength a conifer three hundred metres
   out was already a pure white cutout against ground that still had detail,
   which is the same mismatch mirrored. Until someone re-tunes these against
   the current fog distances, neutral is the better-looking of the two
   failure modes; these constants remain the live knobs for that pass. */
const FOG_PULL_TREE = 1.0;
const FOG_PULL_STONE = 1.0;
const FOG_PULL_FLORA = 1.0;

/* WHERE THE TREES ARE, which is a different question from what they look
   like and had never been asked.

   Twelve grown variants solved the wallpaper problem one tree at a time: no
   two neighbours are the same tree. What was left was the wallpaper problem
   one *hillside* at a time — twenty-two trees scattered uniformly through
   every forty-metre band, at the top of the mountain and a mile below it,
   with a `pow(rnd, 0.6)` biasing them towards the piste and nothing else
   deciding anything. Which produced a forest of perfectly even density, and
   even density is the one property no forest anywhere has.

   Three fields fix it, and all three are things you can see out of a cable
   car window.

   STANDS. Trees grow where other trees grew, so a treeline is clumps and
   clearings at a scale of a couple of hundred metres — dense stands, thin
   scrub between them, and the odd bare shoulder where the wind or an
   avalanche path has taken everything. A slow 2D field decides how much cover
   this patch is allowed, and a candidate tree that draws above it is simply
   not planted. `clearing` is the floor, because a genuinely empty piste edge
   reads as unfinished rather than as open.

   THE TREELINE. The run descends about 0.28 metres for every metre of z, so
   two and a half kilometres of riding is seven hundred metres of altitude —
   which in the Alps is the whole distance from stunted krummholz at the top
   to closed forest at the bottom. So the cover and the size of a tree both
   ramp with how far down the mountain it is standing. It costs one
   smoothstep and it is the strongest single cue that the run is *going
   somewhere*: the forest thickens and grows as the rider descends into it.

   SIZE. And within a stand, the sizes are not uniform either — a forest is
   mostly small trees with a few emergents standing over them, which is what
   the exponent on the draw is for. */
const FOREST = {
  /* THE STAND FIELD, and why it is not round.

     It used to be one isotropic noise at ~220 m. Two consequences, and both
     of them are the reason the run reads as a tunnel. A 220 m wavelength
     barely changes across the sixty-odd metres between the left verge and
     the right one, so the two sides of the piste were handed almost the
     same density and the forest arrived as a matched pair of hedges. And
     the floor under it was a third, so even the thinnest stretch still grew
     a third of a forest — there were no clearings anywhere on the mountain.

     Anisotropic now: short across the hill, long down it. Eighty metres of
     lateral wavelength decorrelates the two verges completely — thick trees
     on the left against an open shoulder on the right is now an ordinary
     thing to ride past — while three hundred metres along z keeps a stand a
     stand rather than a stripe. And the floor is small enough that a genuine
     clearing is a place the run goes through. */
  standFreqX: 0.0125,     // ≈80 m across the hill: the two sides disagree
  standFreqZ: 0.0034,     // ≈294 m down it: stands stay long
  standBand: [0.30, 0.66],
  standSeed: 137,
  clearing: 0.05,
  /* Metres of descent over which the treeline closes, and what it closes
     from and to. */
  line: [80, 1600],
  /* THE OPENING IS THE ONE EVERY PLAYER SEES. Cover climbing from a third
     off to full over a kilometre and a half sounds like a difficulty curve
     and is not one: trees are held off the corduroy by `PROPS.verge` and
     never stand on it, so what this dial moves is scenery rather than
     hazard — while the sparsest forest on the mountain was being handed to
     a rider in their first two hundred metres, which is where they decide
     what this mountain looks like. It still opens out; it now opens out
     from a treeline rather than from a scatter. */
  lineCover: [0.88, 1.0],
  lineScale: [0.88, 1.18],
  /* How much of the ground's own normal a trunk takes. */
  lean: 0.16,
  wobble: 0.08,           // …and a little more, so no two agree
  /* A wider spread than a nursery. The old range was half a stop either
     side of one size, so a stand was thirty copies of the same tree at
     thirty slightly different scales; this reaches from genuine saplings to
     trees half again the nominal height, and the heavier bias keeps most of
     them small so the big ones read as big. */
  size: [0.58, 1.48],
  sizeBias: 1.40,
  veteran: {
    chance: 0.10,
    from: 16,
    height: [26, 38],
  },
};

/* Ecology is deliberately a set of overlapping weights, not a biome label.
   A hard label would still reveal the forty-metre stream bands eventually;
   these slow fields instead let a stony shoulder dissolve into heath and a
   moist clearing thicken into understory over hundreds of metres. Placement
   remains a pure function of world position and the run seed. */
const ECOLOGY = {
  moisture: { x: 0.0022, z: 0.00125, seed: 211 },
  exposure: { x: 0.0014, z: 0.0020, seed: 223 },
};

function ecologyAt(x, z, out) {
  const travelled = Math.max(0, -z);
  const down = smoothstep(FOREST.line[0], FOREST.line[1], travelled);
  const moisture = smoothstep(0.28, 0.72, noise2(
    x * ECOLOGY.moisture.x, z * ECOLOGY.moisture.z, ECOLOGY.moisture.seed,
  ));
  const exposure = smoothstep(0.30, 0.70, noise2(
    x * ECOLOGY.exposure.x, z * ECOLOGY.exposure.z, ECOLOGY.exposure.seed,
  ));
  const stand = FOREST.clearing + (1 - FOREST.clearing) * smoothstep(
    FOREST.standBand[0], FOREST.standBand[1],
    noise2(x * FOREST.standFreqX, z * FOREST.standFreqZ, FOREST.standSeed),
  );

  out.moisture = moisture;
  out.exposure = exposure;
  out.stand = stand;
  out.alpine = (1 - down) * lerp(0.55, 1, exposure);
  out.heath = smoothstep(0.10, 0.42, down)
    * (1 - smoothstep(0.72, 1, down)) * lerp(0.35, 1, moisture);
  out.understory = smoothstep(0.48, 0.95, down) * stand * lerp(0.30, 1, moisture);
  out.avalanche = smoothstep(0.25, 0.80, down)
    * (1 - stand) * lerp(0.40, 1, exposure);
  out.talus = lerp(0.25, 1, exposure) * (1 - 0.55 * stand);
  return out;
}

/* Two pieces of mountain furniture that belong outside the piste rather than
   on it.

   Both are deliberately sparse. The fence is large enough to read as a snow
   bridge from the middle of the run, but one cluster every few hundred metres
   is infrastructure; one in every band would be wallpaper. The waymark is a
   much smaller red-and-white point at the groomed edge and rarer again, so it
   says Switzerland without turning the valley into a run of flags.

   These numbers stay here rather than in config because nothing outside this
   module tunes either prop. Their placement uses dedicated
   `hash2` channels below, not the band's `rnd` stream, so adding them cannot
   reshuffle a tree or a gate. */
const ALPINE = {
  fence: {
    from: 320,          // leave the opening stretch visually quiet
    chance: 0.18,       // per 40 m band: a cluster about every 220 m
    margin: [30, 46],   // beyond the OUTER edge of every fork branch
    sections: [2, 3],   // six-metre sections in one short contour line
    step: 6.15,
    scale: [0.90, 1.12],
  },
  /* What a marked run and the meadows beside it carry besides. Markers stand
     down both edges; nets go round the outside of a bend that moves the run
     `net.bend` metres across for each metre down or more; the rest are rare. */
  marker: { from: 120, off: 1.4, blue: 0.30, black: 0.46 },
  net: { bend: 0.1, off: 4.5, step: 6.2, sections: 6 },
  snag: { from: 260, chance: 0.5, off: [12, 60], scale: [0.7, 1.35] },
  barn: { from: 700, chance: 0.045, margin: [30, 44], scale: [0.9, 1.1] },
  cairn: { chance: 0.22, scale: [0.9, 1.5] },
  waymark: {
    from: 180,
    chance: 0.11,       // roughly one every 360 m
    margin: [5.5, 9.0],
    scale: [0.92, 1.08],
  },
};

/* The young forest: where saplings come up, how tall, and which species.

   Firs regenerate in the shelter of the stand — along its edge and in the
   gaps a fallen tree leaves — so the odds climb where the stand field is at
   its steepest and with the understory. Pines take the exposed ground and
   the high end of the run, where above the closed forest the few trees left
   grow as low, wind-flattened krummholz; `krummholz` is how much wider and
   shorter an exposed pine gets. Candidates use their own hash channels, so
   none of this can move a tree, a rock or a gate. */
const YOUNG = {
  candidates: 18,
  near: 1.4,          // metres past the groomed edge, before the crown
  far: 46,
  height: [0.8, 2.9],
  heightBias: 1.45,   // mostly small, a few that are nearly trees
  krummholz: [1.25, 1.75],
};

/* Timber on the forest floor. A log is placed only where there is forest to
   have dropped it, lies along the ground it fell on, and is sunk `bury` of
   its height into the snow. `length` and `radius` shape the stand-in the
   pool shows until the model arrives and the collision capsule along its
   axis; `height` is the model's own, stubs and roots included. Each `node`
   is a trunk in alpine-deadwood.glb, lying along x at these sizes (the
   model check holds the file to them): a snapped spruce top, and an old
   windthrow with its torn root flare and one limb standing. */
const DEADWOOD = {
  logCandidates: 3,
  logs: [
    { node: 'log_fallen', length: 3.03, radius: 0.15, height: 0.30, bury: 0.34, scale: [1.15, 1.75] },
    { node: 'log_windthrow', length: 4.05, radius: 0.30, height: 1.02, bury: 0.20, scale: [0.85, 1.20] },
  ],
  logNear: 3.0,
  logFar: 40,
  branchCandidates: 10,
  branches: ['branch_a', 'branch_b', 'branch_c'],
  branchNear: 0.6,
  branchFar: 38,
};

/* How often each shrub slot is chosen: bare willow and alder scrub, the
   dwarf mountain pine, and a cut stump — which is forestry, so it stands only
   where the forest does. */
const SHRUB_PICK = [0.46, 0.86];

/* One line of shader, and the whole scheme rests on it.

   `<color_vertex>` leaves `vColor.rgb` holding the baked colour times the
   instance's; this walks it back towards the baked one by however much of the
   surface was never the tree's to paint. Both defines are checked because a
   material that has one and not the other has no product to undo, and an
   unguarded reference to `color` in a shader three did not compile with is a
   black screen on one driver and not on the next.

   `shading.apply` calls whatever `onBeforeCompile` the material already had
   before its own and folds that function's text into the program cache key,
   so this gets its own compiled program rather than quietly inheriting the
   terrain's. That contract is documented in shading.js and this is the second
   thing in the game to lean on it. */
const OWN_DECL = '\nattribute float surfaceOwn;';
const OWN_MIX = `#include <color_vertex>
#if defined( USE_COLOR ) && defined( USE_INSTANCING_COLOR )
  vColor.rgb = mix( color, vColor.rgb, surfaceOwn );
#endif`;

/* Wind, as the vertex shader sees it.

   The forest and the race-gate panels share these uniform records, and
   `setAir` writes them once per frame — the same one-write-moves-everything
   arrangement the shared shading uses for the sky. The time wraps at 200π
   rather than growing forever because a float's precision does not: the fixed
   frequencies reading it are multiples of 0.01 Hz-ish, so `f * 200π` is a whole
   number of turns and the wrap is invisible. The flag's wind-varying wave
   accumulates its own bounded phase.

   The sway itself runs in the tree's OWN space, before the instance matrix,
   because that is where `transformed` lives and moving it later would mean
   replacing three's `project_vertex` — the very anchor the shared shading
   appends its view varying to. So the world-space wind is carried into local
   space instead: `vec4 * instanceMatrix` is the transpose multiply, which for
   a yaw-and-scale instance is exactly the inverse rotation. The phase comes
   from a hash of the instance's world position, so a stand of one variant is
   thirty trees lashing out of step rather than one tree stamped thirty times.

   Height squared keeps the trunk planted and spends the whole travel on the
   crown, which is how a conifer actually moves — the stem is a spring loaded
   from the top.

   THAT USED TO BE ALL OF IT, and all of it was one rigid shear on one
   clock: every tree on the mountain, a knee-high sapling and a thirty-metre
   spruce alike, rocked at the same 0.3 Hz with nothing but a hashed phase
   between them, so a stand of forest in a gale read as a field of
   metronomes. Three things now, each the cheapest honest version of what a
   forest in wind does.

   THE GUST TRAVELS. Wind arrives in cells that the wind itself carries
   downwind, so a gust is something you watch cross a hillside. The field
   is two plane waves, 64 and 88 metres long, sampled at each tree and
   shifted by `uAirDrift` — the wind integrated over time on the CPU. It is
   integrated there, rather than written as dot(position, direction) − t in
   here, for two reasons that are both about this mountain. The weather's
   wind swings through direction and reverses on a half-minute period, and
   the positions are kilometres from the origin: a phase built from the
   live direction spins a distant tree's gust at k·r·dθ/dt, which at ten
   kilometres is several turns a second. And a drift is continuous by
   construction, so a change of wind changes where the cells go and never
   where they are. Each axis wraps at its own wavelength on the CPU, in
   double precision, and the waves are sampled through `mod` of the same
   length, so neither the wrap nor a float the size of the run ever shows.
   The gust sets how far the crown leans off true and how hard it rocks
   about that lean; between gusts a tree stands nearly still.

   A TALL TREE IS SLOWER. A cantilever's natural frequency falls with its
   length, so the rate is scaled by 1/√(height / 20 m) — a sapling nods at
   about a hertz, a thirty-metre spruce sways at a quarter of one — using
   the instance's own scale on the variant's grown height. Each rate is
   rounded to a hundredth of a radian a second, which is what keeps the
   200π wrap of `uAirTime` invisible now that the rates are no longer the
   two constants that were chosen for it.

   AND THE BRANCH TIPS FLUTTER, a little and quickly, in proportion to the
   square of how far out along the crown the vertex sits — measured against
   a crown radius of a quarter of the tree's height, which is what
   `spruce.js` grows — so the trunk and the inner boughs hold still and the
   ends of the branches are what move, out of step with each other by their
   own position.

   The shadow keeps up: `spruceDepth` runs this same block, so the card
   trees' depth pass sways, leans and flutters with the colour pass, and a
   tree never stands still in its own shadow. The grown fallback trees still
   cast through three's own depth material, as they always have. */
const AIR_DECL = `
uniform float uAirTime;
uniform vec2 uAirWind;
uniform vec2 uAirDrift;
uniform float uSwayHeight;`;

const AIR_ATTR_DECL = `${AIR_DECL}
attribute float aSwayH;`;

// The gust field's two wavelengths, in metres. `setAir` wraps the drift at
// exactly these, and SWAY samples the field through `mod` of the same.
const GUST_X = 64;
const GUST_Z = 88;

function makeSway(heightExpr) {
  return `#include <begin_vertex>
#ifdef USE_INSTANCING
{
  vec3 n64Rest = transformed;
  float n64SwayH = ${heightExpr};
  vec3 n64Gust = (vec4(uAirWind.x, 0.0, uAirWind.y, 0.0) * instanceMatrix).xyz;
  float n64Up = clamp(n64Rest.y / n64SwayH, 0.0, 1.0);
  n64Up *= n64Up;
  vec2 n64At = instanceMatrix[3].xz - uAirDrift;
  float n64Cell = 0.5
    + 0.25 * sin(mod(n64At.x, ${GUST_X.toFixed(1)}) * ${(Math.PI * 2 / GUST_X).toFixed(7)})
    + 0.25 * sin(mod(n64At.y, ${GUST_Z.toFixed(1)}) * ${(Math.PI * 2 / GUST_Z).toFixed(7)} + 1.3);
  float n64Tall = n64SwayH * length(instanceMatrix[1].xyz);
  float n64Rate = floor(190.0 * clamp(inversesqrt(max(n64Tall, 0.3) / 20.0), 0.6, 2.2) + 0.5) * 0.01;
  float n64Rate2 = floor(n64Rate * 195.0 + 0.5) * 0.01;
  float n64Ph = fract(dot(instanceMatrix[3].xz, vec2(0.0913, 0.0527))) * 6.2832;
  float n64Wave = sin(uAirTime * n64Rate + n64Ph)
    + 0.5 * sin(uAirTime * n64Rate2 + n64Ph * 1.7);
  transformed.xz += n64Gust.xz * (0.02 * n64Up
    * (0.65 * n64Cell + (0.35 + 0.65 * n64Cell) * 0.7 * n64Wave));
  float n64Reach = length(n64Rest.xz) / (0.25 * n64SwayH);
  float n64Tip = min(n64Reach * n64Reach, 1.0);
  transformed.y += n64Tip * n64Cell * min(length(uAirWind), 12.0) * 0.0006 * n64SwayH
    * sin(uAirTime * 6.1 + dot(n64Rest.xz, vec2(3.1, 2.3)) + n64Rest.y * 1.7 + n64Ph);
}
#endif`;
}
const SWAY = makeSway('uSwayHeight');
const SWAY_ATTR = makeSway('aSwayH');

function withSwayHeight(THREE, geometry, height) {
  const count = geometry.attributes.position.count;
  const a = new Float32Array(count);
  a.fill(height);
  geometry.setAttribute('aSwayH', new THREE.BufferAttribute(a, 1));
  return geometry;
}

/* The mask itself, built from the same array `compose` is about to eat.

   `compose` concatenates its parts in order and keeps every corner of every
   face, so the vertices a part owns are one contiguous run whose length is
   that part's stock geometry de-indexed. That is the single assumption here,
   and it is why the mask is walked out of `parts` rather than recovered from
   the geometry afterwards — the colours are jittered per part, so there is
   nothing left in the buffer to sort them by. */
const spanOf = (geo) => (geo.index ? geo.index.count : geo.attributes.position.count);

function ownership(THREE, parts) {
  let total = 0;
  for (const part of parts) total += spanOf(part.geo);
  const a = new Float32Array(total);
  let o = 0;
  for (const part of parts) {
    const n = spanOf(part.geo);
    a.fill(part.own === undefined ? OWN_ALL : part.own, o, o + n);
    o += n;
  }
  return new THREE.BufferAttribute(a, 1);
}

/* One tree's colour, from one number.

   Three decorrelated draws are folded out of a single uniform because the
   placement stream is not this function's to lengthen: `place` walks one
   `stream` through the whole band, so a second call here would move every
   tree, shrub, rock and gate downstream of it and reshuffle the mountain.
   Multiplying by an odd constant and taking the fraction is the cheapest
   decorrelation there is and at these counts it is indistinguishable from
   three real draws. The variant index goes in too, so the same instance slot
   in two different pools does not come out the same colour. */
function makeCasts(THREE) {
  const cold = new THREE.Color(STAND.cold);
  const warm = new THREE.Color(STAND.warm);
  const rust = new THREE.Color(STAND.rust);
  const ghost = new THREE.Color(STAND.ghost);
  const timberCold = new THREE.Color(STAND.timberCold);
  const timberWarm = new THREE.Color(STAND.timberWarm);
  const frac = (x) => x - Math.floor(x);

  return function cast(bare, v, u, out) {
    const level = frac(u);
    const hue = frac(u * 7.13 + v * 0.3719);
    const odd = frac(u * 31.7 + v * 0.1137);
    let shade = STAND.deep + Math.pow(level, 0.75) * (STAND.lit - STAND.deep);

    if (bare) {
      // A dead larch is coloured by its wood, so its wood is what varies
      out.lerpColors(timberCold, timberWarm, hue);
    } else if (odd < STAND.odds) {
      out.copy(rust);
      shade = Math.min(shade, STAND.cap);
    } else if (odd > 1 - STAND.odds) {
      out.copy(ghost);
      shade = Math.min(shade, STAND.cap);
    } else {
      out.lerpColors(cold, warm, hue);
    }
    return out.multiplyScalar(shade * shade);
  };
}

/* ==========================================================================
   Growing a tree

   The recursion is the oldest one in graphics and it is still the cheapest
   way to get a hundred trees that are recognisably one species and none of
   them the same tree. A conifer is not really a fractal, though — it is a
   leader with whorls of laterals hung off it, each whorl shorter than the
   one below — so that is what this builds, and the branching recursion is
   kept for the one species that genuinely wants it, the dead larch with no
   needles left to hide its structure.

   The first version of this hung ONE flattened cone of needles per whorl,
   centred on the trunk, and drew the laterals as straight cylinders radiating
   out of it. Two things were wrong with that, and both of them only became
   visible when the game stopped rendering into a 288-line buffer and started
   throwing real shadows.

   The branches came out through the needles. A cone centred on the trunk has
   exactly one radius at any height and a branch has its own length, so the
   moment a branch outran the cone — which was most of them, because the cone
   was sized to the whorl's average — the last half metre of bare brown
   cylinder emerged into the green. Close up a spruce was a cone with black
   spikes radiating from it, and the shadow it threw was a cone with black
   spikes radiating from it, so there was nowhere left to hide it.

   And a stack of cones is a stack of cones. Six of them threaded on a pole
   reads as traffic cones, because each is a closed convex silhouette with a
   hard rim and nothing ever crosses between them.

   So the needles are carried ON the branches now. A lateral is two lengths of
   wood with a joint in the middle and the outer one falling away, and its
   foliage is three sleeves that follow exactly those two directions: one that
   swells away from the trunk, one that narrows, and a point that finishes
   slightly beyond the wood. A branch therefore cannot protrude through its
   own foliage, because its foliage *is* its shape — the failure is not fixed,
   it is unrepresentable. The canopy is the union of thirty of those at thirty
   azimuths and eight heights, which has depth, gaps you can see the trunk
   through, and a silhouette made of arms rather than of arcs.

   Every sleeve's cross-section is squashed vertically, and that one number
   carries most of the difference between the species: a spruce's foliage is
   nearly round and its branches fall away hard, a fir's is a flat plate held
   level, and the layering that produces is the whole of a fir.

   Snow is loaded on the branches rather than sitting as a second cone on the
   needles — one wedge per branch, thickest at the trunk and thinning outward,
   wide and shallow in section, because that is the shape of a load of snow on
   a bough. It is also why the dead larch is worth having at all: with no
   needles, what you read at fifty metres is entirely what has settled on it.

   Everything is emitted in `compose`'s part format and baked into a single
   geometry per variant, so a tree is one draw call however many branches it
   turned out to have.
   ========================================================================== */

/* The species table.

   `foliage`       how much of the light this species' needles keep — a fir is
                   a dark plate held level, a pine is open and pale — or null
                   for a species with none, which is then coloured by its wood
   `reach`         how far a lateral gets from the trunk, per metre of height
   `bushy`         the needle sleeve's radius, as a fraction of that lateral
   `squash`        how much shallower than wide the sleeve is — a fir is a plate
   `liftLow/High`  the angle a lateral leaves the trunk at, at the foot of the
                   tree and at the crown. Conifers hold their bottom branches
                   level or below and their top ones up, and that alone is a
                   surprising amount of what makes a silhouette read as alive
   `droop`         how much further the outer length falls past the joint
   `joint`         where along a lateral the two lengths of wood meet
   `tuftFrom`      how far out along a lateral the needles start; a pine is
                   bare for half of its branch and that is the whole species
   `fringe`        chance of a curtain of needles hanging under the joint
   `flag`          how much shorter the windward side is, for a tree that has
                   had a bad time of it
   `broken`        the leader stops short and there is no crown, only splinters
   `branchy`       spend the recursion on twigs instead of hanging needles */
/* One tree of `alpine-trees.glb` (see `tools/blender/trees.py` and the
   forest's adoption in `createProps`) as the geometry a forest pool draws:
   scaled to the pool's grown `height` about its own foot, which stands on
   the trunk axis at the origin; UVs turned back to the flipY atlas; the
   baked occlusion as colour value (snow cards in the prop snow colour); and
   `surfaceOwn` exactly as the file says. Indexed, as the card trees are. */
/* THE TRACKSIDE FLORA, the small things still showing above the snow beside
   a piste: straw-coloured seed grass, a silver thistle's dried rosette, dead
   umbels holding caps of snow, alpenrose, bilberry's green winter twigs and
   a low juniper mat, and a few stones of the moraine shouldering out of the
   snow — modelled by `tools/blender/flora.py`, one node each in
   `alpine-flora.glb`. Decoration only: nothing here is a solid.

   Each primitive's material is a role; this is what the role is drawn as on
   the shared flora material — the colour, and how much of the plant it is
   (`surfaceOwn`: how much bark grain and procedural snow it takes, see
   `floraMat`). The snow the umbels have caught is the props' snow and owns
   nothing, so the shader leaves it as it is. */
export const FLORA_PLANTS = ['seedGrass', 'silverThistle', 'umbels', 'alpenrose', 'bilberry', 'juniper',
  'stones', 'rowan', 'gentian', 'rosehip', 'fern', 'grassTuft', 'bilberrySprig'];
// The last two are the ground cover's: lighter cuts of the grass and the
// bilberry, drawn in their hundreds (see the cover loop in `place`).
const COVER_FIRST = 11;
/* How many of each a clump may hold: grass, thistles, bilberry and stones
   come in little groups; a stand of umbels, an alpenrose or a juniper mat is
   already a group on its own. */
const DECOR_CLUMP = [3, 3, 1, 1, 2, 1, 3, 1, 2, 2, 3];
const DECOR_CLUMP_MAX = 3;
const COVER_CLUMP_MAX = 4;
/* Drawn for the nearest four rings of bands only — at least 160 m ahead —
   and dissolved by 110 m, well inside that ring's edge. A knee-high tuft is
   three pixels of a 1080p frame at 80 m and under two at 150, so the last
   forty metres were a third of the flora's triangles spent on specks.
   Everything further is streamed and placed all the same; only the draw
   stops, so the band cache is untouched. */
const DECOR_RINGS = 4;
const DECOR_FADE = [78, 110];
/* Straw and the bilberry's twigs take little of the flora snow: their faces
   are flat ribbons turned to the sky, and at a third of the snow a tuft went
   as white as the slope it stood in and vanished from twenty metres. */
const FLORA_LOOKS = {
  straw: ['#9c7646', 0.1], strawDark: ['#6c5232', 0.1], seed: ['#56412d', 0.3],
  stalk: ['#6e5640', 0.7], bract: ['#ddd6c2', 0.12], disc: ['#a8813f', 0.35],
  leaf: ['#2e4829', 0.4], leafRust: ['#7a4a2a', 0.4], twig: ['#5a4636', 1.0],
  twigGreen: ['#59552f', 0.15], juniper: ['#2b4434', 0.9], snowcap: ['#d6e3f4', 0],
  // stone owns most of itself: the flora grain reads as rock, and its tops hold snow
  stone: ['#7a7570', 0.8],
  // Berries and hips keep their red: they are the colour on the hill
  berry: ['#b5301c', 0.05], hip: ['#a3211b', 0.05], cane: ['#6b3b2e', 0.3],
  frond: ['#8a5a30', 0.25], frondDark: ['#6b4424', 0.25],
};
export function floraGeometry(THREE, node) {
  let verts = 0;
  let indices = 0;
  for (const p of node.prims) {
    verts += p.attributes.POSITION.length / 3;
    indices += p.index.length;
  }
  const position = new Float32Array(verts * 3);
  const normal = new Float32Array(verts * 3);
  const color = new Float32Array(verts * 3);
  const own = new Float32Array(verts);
  const index = new (verts > 65535 ? Uint32Array : Uint16Array)(indices);
  const c = new THREE.Color();
  let v = 0;
  let o = 0;
  for (const p of node.prims) {
    const look = FLORA_LOOKS[p.role];
    if (!look) throw new Error('alpine-flora.glb: no look for ' + p.role);
    c.set(look[0]);
    const n = p.attributes.POSITION.length / 3;
    position.set(p.attributes.POSITION, v * 3);
    normal.set(p.attributes.NORMAL, v * 3);
    for (let i = 0; i < n; i++) {
      color[(v + i) * 3] = c.r;
      color[(v + i) * 3 + 1] = c.g;
      color[(v + i) * 3 + 2] = c.b;
      own[v + i] = look[1];
    }
    for (let i = 0; i < p.index.length; i++) index[o + i] = p.index[i] + v;
    v += n;
    o += p.index.length;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setAttribute('surfaceOwn', new THREE.BufferAttribute(own, 1));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeBoundingSphere();
  return g;
}

/* THE FAR FOREST. A modelled tree is a thousand triangles, and the stream
   holds four hundred of them, most of them far enough away to be a few
   dozen pixels. So the trees are drawn whole only for the nearest
   `TREE_RINGS` rings of bands (at least 240 m ahead), and every tree is also
   drawn as an impostor — three crossed cards photographed from the same tree
   in Blender (`alpine-impostors.webp`, see `tools/blender/trees.py`) — that
   shares the pool's own instance buffers. Between `TREE_LOD[0]` and
   `TREE_LOD[1]` metres from the camera the one dissolves into the other on
   the same per-pixel hash, so every pixel is drawn by exactly one of them and
   the hand-over is never a pop. */
const TREE_RINGS = 6;
const TREE_LOD = [170, 220];
const LOD_HASH = 'fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453)';
const BOUGH_ATLAS_PX = 2048;
const IMPOSTOR_PX = [4096, 1024];
const IMPOSTOR_COLS = 24;
const IMPOSTOR_VIEWS = 3;

/* One tree's impostor: a card per bearing (0°, 60°, 120°) standing through
   the trunk, at the frame the bake drew it in (`extras.impostor` =
   [column, half-width, bottom, top] in the file's units), scaled to the
   pool's grown height like the tree itself. */
export function treeImpostorGeometry(THREE, node, height) {
  const [col, R, bottom, top] = node.extras.impostor;
  const k = height / node.extras.height;
  const cw = Math.floor(IMPOSTOR_PX[0] / IMPOSTOR_COLS);
  const ch = Math.floor(IMPOSTOR_PX[1] / IMPOSTOR_VIEWS);
  const position = [];
  const normal = [];
  const uv = [];
  const index = [];
  for (let r = 0; r < IMPOSTOR_VIEWS; r++) {
    const a = (r * Math.PI) / IMPOSTOR_VIEWS;
    const nx = Math.sin(a);
    const nz = Math.cos(a);
    const rx = Math.cos(a);
    const rz = -Math.sin(a);
    // half a texel in from the cell's edge, so no neighbour bleeds in
    const u0 = (col * cw + 0.5) / IMPOSTOR_PX[0];
    const u1 = ((col + 1) * cw - 0.5) / IMPOSTOR_PX[0];
    const v0 = ((IMPOSTOR_VIEWS - 1 - r) * ch + 0.5) / IMPOSTOR_PX[1];
    const v1 = ((IMPOSTOR_VIEWS - r) * ch - 0.5) / IMPOSTOR_PX[1];
    const base = position.length / 3;
    for (const [s, h, u, v] of [[-1, bottom, u0, v0], [1, bottom, u1, v0], [1, top, u1, v1], [-1, top, u0, v1]]) {
      position.push(rx * R * s * k, h * k, rz * R * s * k);
      // lit from mostly above, as a crown seen whole is
      const l = Math.hypot(nx * 0.35, 0.65, nz * 0.35);
      normal.push((nx * 0.35) / l, 0.65 / l, (nz * 0.35) / l);
      uv.push(u, v);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(position.length).fill(1), 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

function sharedImpostorGeometry(THREE) {
  const ch = Math.floor(IMPOSTOR_PX[1] / IMPOSTOR_VIEWS);
  const position = [];
  const normal = [];
  const uv = [];
  const index = [];
  for (let r = 0; r < IMPOSTOR_VIEWS; r++) {
    const a = (r * Math.PI) / IMPOSTOR_VIEWS;
    const nx = Math.sin(a);
    const nz = Math.cos(a);
    const rx = Math.cos(a);
    const rz = -Math.sin(a);
    const v0 = ((IMPOSTOR_VIEWS - 1 - r) * ch + 0.5) / IMPOSTOR_PX[1];
    const v1 = ((IMPOSTOR_VIEWS - r) * ch - 0.5) / IMPOSTOR_PX[1];
    const base = position.length / 3;
    const l = Math.hypot(nx * 0.35, 0.65, nz * 0.35);
    for (const [s, hBit, uBit, v] of [[-1, 0, 0, v0], [1, 0, 1, v0], [1, 1, 1, v1], [-1, 1, 0, v1]]) {
      position.push(rx * s, hBit, rz * s);
      normal.push((nx * 0.35) / l, 0.65 / l, (nz * 0.35) / l);
      uv.push(uBit, v);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(position.length).fill(1), 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

/* Pool i's modelled tree: slot i % 12 of SPECIES, and from the second
   dozen on that slot's second tree — the same kind with its own history
   (trees.py builds two of each). An older file with one tree a slot
   serves both. */
export function alpineNode(nodes, i) {
  const name = 'tree_' + SPECIES[i % SPECIES.length].name;
  return (i >= SPECIES.length && nodes[name + '_2']) || nodes[name];
}

const ALPINE_SNOW = [0.839, 0.890, 0.957];
export function alpineTreeGeometry(THREE, node, height) {
  let verts = 0;
  let indices = 0;
  for (const p of node.prims) {
    verts += p.attributes.POSITION.length / 3;
    indices += p.index.length;
  }
  const position = new Float32Array(verts * 3);
  const normal = new Float32Array(verts * 3);
  const uv = new Float32Array(verts * 2);
  const color = new Float32Array(verts * 3);
  const own = new Float32Array(verts);
  const index = new (verts > 65535 ? Uint32Array : Uint16Array)(indices);
  const k = height / node.extras.height;
  let v = 0;
  let o = 0;
  for (const p of node.prims) {
    const a = p.attributes;
    const n = a.POSITION.length / 3;
    for (let i = 0; i < n; i++) {
      const j = v + i;
      position[j * 3] = a.POSITION[i * 3] * k;
      position[j * 3 + 1] = a.POSITION[i * 3 + 1] * k;
      position[j * 3 + 2] = a.POSITION[i * 3 + 2] * k;
      normal.set(a.NORMAL.subarray(i * 3, i * 3 + 3), j * 3);
      // glTF counts v from the top of the image; the atlas is read flipY
      uv[j * 2] = a.TEXCOORD_0[i * 2];
      uv[j * 2 + 1] = 1 - a.TEXCOORD_0[i * 2 + 1];
      const ao = a._AO[i];
      own[j] = a._OWN[i];
      const snow = own[j] === 0;
      color[j * 3] = (snow ? ALPINE_SNOW[0] : 1) * ao;
      color[j * 3 + 1] = (snow ? ALPINE_SNOW[1] : 1) * ao;
      color[j * 3 + 2] = (snow ? ALPINE_SNOW[2] : 1) * ao;
    }
    for (let i = 0; i < p.index.length; i++) index[o + i] = p.index[i] + v;
    v += n;
    o += p.index.length;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setAttribute('surfaceOwn', new THREE.BufferAttribute(own, 1));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  withSwayHeight(THREE, g, height);
  g.computeBoundingSphere();
  return g;
}

const SPECIES = [
  {
    name: 'swissHighPine',     // Swiss Stone Pine / Zirbelkiefer — majestic, tall, tufted crown
    bark: '#644e3b',
    foliage: 1.15,
    height: [18, 28], whorls: [7, 11], perWhorl: [5, 8],
    reach: 0.40, bushy: 0.65, squash: 0.85, joint: 0.48,
    liftLow: 0.12, liftHigh: 0.46, droop: 0.22,
    spire: 1.2, snow: 0.75, lean: 0.05, bareTo: 0.36, tuftFrom: 0.40,
  },
  {
    name: 'toweringAlpineSpruce', // Tall needle spire, dense tiered horizontal boughs
    bark: '#544230',
    foliage: 0.96,
    height: [20, 32], whorls: [12, 16], perWhorl: [4, 6],
    reach: 0.34, bushy: 0.52, squash: 0.68, joint: 0.42,
    liftLow: -0.15, liftHigh: 0.44, droop: 0.62,
    spire: 1.7, snow: 0.85, lean: 0.04, fringe: 0.65, bareTo: 0.22, tuftFrom: 0.15,
  },
  {
    name: 'monarchCathedralPine', // Emergent giant pine with soaring trunk and broad crown
    bark: '#5c4533',
    foliage: 1.08,
    height: [24, 36], whorls: [9, 13], perWhorl: [6, 9],
    reach: 0.42, bushy: 0.68, squash: 0.80, joint: 0.46,
    liftLow: 0.10, liftHigh: 0.48, droop: 0.28,
    spire: 1.3, snow: 0.80, lean: 0.04, bareTo: 0.38, tuftFrom: 0.38,
  },
  {
    name: 'glacierWhitePine',  // High-altitude frosted pine with thick snow pillows
    bark: '#584638',
    foliage: 1.10,
    height: [17, 27], whorls: [8, 12], perWhorl: [5, 7],
    reach: 0.38, bushy: 0.60, squash: 0.75, joint: 0.45,
    liftLow: 0.05, liftHigh: 0.42, droop: 0.35,
    spire: 1.4, snow: 0.90, lean: 0.05, bareTo: 0.30, tuftFrom: 0.30,
  },
  {
    name: 'montaneSilverFir',  // Grand silver fir with layered snowy boughs
    bark: '#604c3a',
    foliage: 0.92,
    height: [19, 29], whorls: [10, 14], perWhorl: [5, 6],
    reach: 0.36, bushy: 0.55, squash: 0.62, joint: 0.48,
    liftLow: 0.02, liftHigh: 0.36, droop: 0.28,
    spire: 1.5, snow: 0.82, lean: 0.03, fringe: 0.45, bareTo: 0.25, tuftFrom: 0.20,
  },
  {
    name: 'highAlpineLarch',   // Weathered alpine larch with golden-amber branches
    bark: '#8c8275',
    foliage: null,
    height: [18, 26], whorls: [7, 11], perWhorl: [4, 6],
    reach: 0.44, bushy: 0, squash: 1, joint: 0.46,
    liftLow: -0.05, liftHigh: 0.38, droop: 0.30,
    spire: 0, snow: 0.65, lean: 0.08, branchy: true, bareTo: 0.32,
  },
  {
    name: 'weepingHighSpruce', // Cascading alpine weeping spruce
    bark: '#4e3d2e',
    foliage: 0.90,
    height: [22, 34], whorls: [13, 18], perWhorl: [4, 6],
    reach: 0.38, bushy: 0.58, squash: 0.65, joint: 0.38,
    liftLow: -0.35, liftHigh: 0.40, droop: 0.85,
    spire: 1.9, snow: 0.92, lean: 0.03, fringe: 0.85, bareTo: 0.20,
  },
  {
    name: 'crestedRidgePine',  // Sturdy high-elevation ridge pine
    bark: '#6a523e',
    foliage: 1.12,
    height: [16, 25], whorls: [6, 9], perWhorl: [5, 8],
    reach: 0.42, bushy: 0.70, squash: 0.90, joint: 0.50,
    liftLow: 0.15, liftHigh: 0.45, droop: 0.25,
    spire: 1.1, snow: 0.70, lean: 0.06, bareTo: 0.42, tuftFrom: 0.45,
  },
  {
    name: 'stormHighPine',     // Weather-flagged high pine with fractured crown
    bark: '#524032',
    foliage: 0.88,
    height: [17, 26], whorls: [8, 12], perWhorl: [4, 6],
    reach: 0.32, bushy: 0.50, squash: 0.68, joint: 0.40,
    liftLow: -0.25, liftHigh: 0.32, droop: 0.72,
    spire: 0, snow: 0.75, lean: 0.08, broken: true, flag: 0.65, bareTo: 0.34,
  },
  {
    name: 'frostHighPine',     // Crystalline frosted high pine
    bark: '#564436',
    foliage: 1.05,
    height: [18, 28], whorls: [8, 11], perWhorl: [5, 7],
    reach: 0.39, bushy: 0.62, squash: 0.78, joint: 0.46,
    liftLow: 0.08, liftHigh: 0.44, droop: 0.32,
    spire: 1.4, snow: 0.88, lean: 0.04, bareTo: 0.32, tuftFrom: 0.35,
  },
  {
    name: 'nobleHighSpruce',   // Lofty high-altitude spruce
    bark: '#503e2f',
    foliage: 0.94,
    height: [21, 31], whorls: [11, 15], perWhorl: [4, 6],
    reach: 0.35, bushy: 0.54, squash: 0.64, joint: 0.44,
    liftLow: -0.08, liftHigh: 0.40, droop: 0.52,
    spire: 1.6, snow: 0.85, lean: 0.03, bareTo: 0.24, tuftFrom: 0.22,
  },
  {
    name: 'alpineTimberPine',  // Stately timber pine with soaring clear trunk
    bark: '#66503c',
    foliage: 1.14,
    height: [19, 29], whorls: [7, 10], perWhorl: [5, 8],
    reach: 0.41, bushy: 0.66, squash: 0.88, joint: 0.50,
    liftLow: 0.14, liftHigh: 0.42, droop: 0.26,
    spire: 1.2, snow: 0.78, lean: 0.05, bareTo: 0.40, tuftFrom: 0.40,
  },
];

/* Turning a direction into the euler `compose` will accept. A unit cylinder
   stands on +Y, so this is the pair of angles that take (0,1,0) to `d`:
   pitch away from vertical, then yaw around it. The order matters and it is
   not the default one, which is why the array carries it.

   Leaving the third angle at zero is not laziness, it is the reason the
   flattened sleeves work. Under YXZ the local X axis of a piece comes out
   horizontal and its local Z comes out very nearly vertical for anything
   pointing sideways — so scaling a sleeve `[wide, length, shallow]` gives a
   plate lying flat, every time, without anyone having to build a frame. Put a
   roll in the third slot and it stops being true, because in this order the
   roll is applied to the vector first and takes the axis with it. */
function aim(dx, dy, dz) {
  const pitch = Math.acos(Math.max(-1, Math.min(1, dy)));
  const yaw = Math.atan2(dx, dz);
  return [pitch, yaw, 0, 'YXZ'];
}

/* A unit direction from an azimuth and a pitch above the horizon. Branches
   are specified this way rather than as vectors because every trait that
   shapes one is an angle: the lift where it leaves the trunk, the sag beyond
   the joint, the quarter of the compass the wind has stripped. */
function dirOf(a, pitch) {
  const c = Math.cos(pitch);
  return [Math.cos(a) * c, Math.sin(pitch), Math.sin(a) * c];
}

function growTree(THREE, seed, spec, geos) {
  const rnd = stream(seed);
  const parts = [];
  /* A shade of a colour. Small albedo variation survives the smooth light
     response and stops an entire crown cut from one hex value reading as a
     single painted surface. */
  const tone = (c, k) => new THREE.Color(c).multiplyScalar(k);
  const near = (c) => tone(c, 0.93 + rnd() * 0.14);
  // The same jitter for snow, but tighter on the upper side, because glacier
  // is already near the top of the range. One load of snow on a bough lit a
  // stop brighter than the one above it is a real thing; a white one is not.
  const snowy = () => tone(SNOW, 0.93 + rnd() * 0.1);

  const height = lerp(spec.height[0], spec.height[1], rnd());
  const whorls = Math.round(lerp(spec.whorls[0], spec.whorls[1], rnd()));
  const trunkR = height * 0.024 + 0.065;
  /* Whichever surface gives this species its colour is baked as a value and
     painted per instance; everything else keeps its own. A conifer is its
     needles, so its needles come out neutral and its trunk stays bark. A dead
     larch is nothing but wood, so its wood is what comes out neutral — and
     what it is then painted is a timber and not a green. */
  const bare = !spec.foliage;
  const palette = bare ? null
    : NEEDLE_STOPS.map((g) => new THREE.Color(g).multiplyScalar(spec.foliage));
  const woodOwn = bare ? OWN_ALL : STAND.wood;
  const wood = (k) => (bare ? tone(BARE_STOP, k) : tone(spec.bark, k));
  const bark = () => wood(0.93 + rnd() * 0.14);
  const bareTo = spec.bareTo || 0.13;
  const joint = spec.joint;
  const squash = spec.squash;
  const tuftFrom = spec.tuftFrom || 0;
  const wind = rnd() * TAU;
  // A topped tree stops early and grows no crown. Everything below is then
  // measured against the leader it actually has rather than the one it wanted.
  const standing = height * (spec.broken ? lerp(0.54, 0.72, rnd()) : 1);

  const SEGS = 4;
  const spine = [[0, 0, 0]];
  let lean = 0;
  let sway = rnd() * TAU;
  for (let k = 0; k < SEGS; k++) {
    const p = spine[k];
    const len = standing / SEGS;
    lean += (0.3 + rnd() * 0.7) * spec.lean;
    sway += (rnd() - 0.5) * 1.6;
    const s = Math.sin(lean);
    const d = [Math.cos(sway) * s, Math.cos(lean), Math.sin(sway) * s];
    const r = trunkR * Math.pow(0.78, k);
    parts.push({
      geo: geos.bole, color: bark(), own: woodOwn,
      pos: p, rot: aim(d[0], d[1], d[2]), scale: [r, len, r],
    });
    spine.push([p[0] + d[0] * len, p[1] + d[1] * len, p[2] + d[2] * len]);
  }

  // A root flare, which is a metre of shape for sixteen triangles and is
  // exactly the sort of thing a shadow at nine centimetres per texel finds.
  parts.push({
    geo: geos.flare, color: wood(0.84), own: woodOwn,
    pos: [0, 0, 0], rot: [0, rnd() * TAU, 0],
    scale: [trunkR * 2.2, trunkR * 3.1, trunkR * 2.2],
  });

  /* And the drift the whole tree is standing in. A bark cylinder meeting the
     snow along a clean circle is the one place a grown tree still admitted to
     being furniture: real snow banks against a trunk, and the well of it is
     the first thing the eye checks at the foot of a conifer. One steep-ish
     cone in the ground's own glacier — OWN_SNOW, so no instance tint can ever
     paint it. The proportions are set by the steepest hill a tree stands on:
     across a 5·r footprint a 22° bank drops the ground about 2·r, so the rim
     is sunk 1.6·r and the cone keeps 2.6·r of height to stay a mound on the
     uphill side. Wider and shallower looked better on paper and floated a
     hand's width above every steep bank. Verts per VARIANT, not per tree. */
  parts.push({
    geo: geos.drift, color: snowy(), own: OWN_SNOW,
    pos: [0, -trunkR * 1.6, 0], rot: [0, rnd() * TAU, 0],
    scale: [trunkR * 5, trunkR * 2.6, trunkR * 5],
  });

  /* Where the leader is, `u` of the way up it. */
  function spineAt(u) {
    const f = Math.max(0, Math.min(1, u)) * SEGS;
    const i = Math.min(SEGS - 1, f | 0);
    const k = f - i;
    const a = spine[i];
    const b = spine[i + 1];
    return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
  }

  /* A load of snow, lying on top of whatever `bed` metres of branch is under
     it. Aimed along the branch, so it is wide across the bough and shallow
     over it rather than being a ball stuck to the side, and offset straight
     up in world rather than along a computed surface normal — the branches
     that carry any real weight are the near-horizontal ones, and for those
     the two are the same answer. */
  function load(p, d, len, bed) {
    parts.push({
      geo: geos.loaf, color: snowy(), own: OWN_SNOW,
      pos: [p[0], p[1] + bed * 0.92, p[2]], rot: aim(d[0], d[1], d[2]),
      scale: [bed * (0.72 + rnd() * 0.3), len, bed * 0.5],
    });
  }

  /* The larch's fine structure, which is the one place the old fractal is
     still the right tool: with no needles to hang, what the eye reads is the
     branching itself, so it has to actually branch. */
  function twigs(p, d, len, rad, depth) {
    if (depth <= 0 || len < PROPS.trees.minLength) return;
    for (let i = 0; i < 2; i++) {
      const a = rnd() * TAU;
      const spread = 0.4 + rnd() * 0.55;
      // Push the child off its parent's direction by `spread`, around a
      // random azimuth. Cheap, and at twenty metres indistinguishable from
      // doing it properly with a frame.
      const nx = d[0] + Math.cos(a) * spread;
      const ny = d[1] + 0.2 + rnd() * 0.3;
      const nz = d[2] + Math.sin(a) * spread;
      const m = Math.hypot(nx, ny, nz) || 1;
      const nd = [nx / m, ny / m, nz / m];
      const nl = len * (0.56 + rnd() * 0.2);
      parts.push({
        geo: geos.twig, color: bark(), own: woodOwn,
        pos: p, rot: aim(nd[0], nd[1], nd[2]), scale: [rad, nl, rad],
      });
      if (depth > 1 && rnd() < spec.snow) load(p, nd, nl * 0.7, rad * 2.2);
      twigs([p[0] + nd[0] * nl, p[1] + nd[1] * nl, p[2] + nd[2] * nl],
        nd, nl, rad * 0.6, depth - 1);
    }
  }

  /* One lateral: two lengths of wood with a joint in the middle, and the
     needles that ride on them.

     `s` below is a parameter along the whole branch, zero at the trunk and
     one at the tip, and `along` turns it into a point by following whichever
     of the two segments it falls in. Every sleeve of foliage is placed as a
     span in `s` and aimed along that same segment's direction, which is the
     entire trick: the needles are described in the branch's own coordinates,
     so there is no arrangement of lift, sag and length in which the wood can
     get outside them. The last sleeve runs slightly past one, so even the
     final centimetre of twig is inside a needle. */
  function lateral(base, a, len, rad, u) {
    const lift = lerp(spec.liftLow, spec.liftHigh, u);
    const sag = spec.droop * (1 - u * 0.55);
    const d1 = dirOf(a, lift);
    const d2 = dirOf(a + (rnd() - 0.5) * 0.3, lift - sag);
    const L1 = len * joint;
    const L2 = len * (1 - joint);
    const knee = [base[0] + d1[0] * L1, base[1] + d1[1] * L1, base[2] + d1[2] * L1];
    const along = (s) => (s <= joint
      ? [base[0] + d1[0] * s * len, base[1] + d1[1] * s * len, base[2] + d1[2] * s * len]
      : [knee[0] + d2[0] * (s - joint) * len,
        knee[1] + d2[1] * (s - joint) * len,
        knee[2] + d2[2] * (s - joint) * len]);

    parts.push({
      geo: geos.limb, color: bark(), own: woodOwn,
      pos: base, rot: aim(d1[0], d1[1], d1[2]), scale: [rad, L1, rad],
    });
    parts.push({
      geo: geos.limb, color: bark(), own: woodOwn,
      pos: knee, rot: aim(d2[0], d2[1], d2[2]), scale: [rad * 0.5, L2, rad * 0.5],
    });

    const bed = palette ? len * spec.bushy : rad * 2.4;

    if (palette) {
      const R = bed;
      const end = 1.06;
      /* Three spans, and where they fall depends on whether the needles start
         before the joint. A spruce's do, so the first sleeve gets the whole
         of the inner segment; a pine's start well past it, so all three share
         the outer one and the tree is left with the bare leg that is the only
         reason anybody can tell a pine from a fir at a hundred metres. */
      let spans;
      if (tuftFrom < joint - 0.06) {
        const rest = end - joint;
        spans = [
          [tuftFrom, joint, d1],
          [joint, joint + rest * 0.7, d2],
          [joint + rest * 0.7, end, d2],
        ];
      } else {
        const s0 = Math.max(tuftFrom, joint);
        const w = end - s0;
        spans = [
          [s0, s0 + w * 0.34, d2],
          [s0 + w * 0.34, s0 + w * 0.78, d2],
          [s0 + w * 0.78, end, d2],
        ];
      }
      /* The stock ratios are chosen so the three meet without a step: `swell`
         arrives at R, `frond` leaves at R and arrives at half of it, and the
         cone starts at exactly that half. The radius of a sleeve is therefore
         never written down twice.

         `swell` widens by half rather than by the 1.85 it started at. That
         ratio put a sleeve at barely half its width where it met the trunk,
         which left a collar of bare bole showing through the middle of every
         whorl — the interior of a conifer is dark and full, not hollow, and
         the fix costs nothing because it is a number in a stock geometry. */
      const stock = [geos.swell, geos.frond, geos.sprig];
      const girth = [R * 0.67, R, R * 0.5];
      for (let i = 0; i < 3; i++) {
        const [s0, s1, d] = spans[i];
        if (s1 - s0 < 0.02) continue;
        const g = girth[i];
        parts.push({
          geo: stock[i], color: near(palette[i]), own: OWN_ALL,
          pos: along(s0), rot: aim(d[0], d[1], d[2]),
          scale: [g, (s1 - s0) * len, g * squash],
        });
      }

      /* Two side sprays, thrown off in azimuth rather than hung underneath.

         Without them a lateral is one smooth taper from trunk to point — one
         long blade — and a whorl of blades is a shuriken, which is what the
         first attempt at this looked like from anywhere above it. The chase
         camera spends the whole game looking down the hill at the tops of
         these things, so it is the *plan* of a bough that has to be broken
         up, and that wants a horizontal spread rather than a vertical one. */
      for (let i = 0; i < 2; i++) {
        const s = 0.34 + i * 0.28 + rnd() * 0.12;
        if (s < tuftFrom) continue;
        const held = s <= joint ? lift : lift - sag;
        const sd = dirOf(a + (i ? 1 : -1) * (0.5 + rnd() * 0.5), held - 0.2 - rnd() * 0.2);
        const g = R * (0.44 - i * 0.1);
        parts.push({
          geo: geos.sprig, color: near(palette[2]), own: OWN_ALL,
          pos: along(s), rot: aim(sd[0], sd[1], sd[2]),
          scale: [g, len * (0.30 + rnd() * 0.18), g * squash],
        });
      }

      // A curtain hanging under the joint. It is the one thing that stops a
      // spruce's skirt reading as a solid shell, because it is the only part
      // of the canopy with air on both sides of it.
      if (spec.fringe && rnd() < spec.fringe) {
        const fd = dirOf(a + (rnd() - 0.5) * 0.9, -1.0 - rnd() * 0.4);
        parts.push({
          geo: geos.sprig, color: near(palette[0]), own: OWN_ALL,
          pos: along(0.5 + rnd() * 0.22), rot: aim(fd[0], fd[1], fd[2]),
          scale: [R * 0.4, R * (1.1 + rnd() * 1.0), R * 0.4],
        });
      }
    }

    /* Snow, on the inner half where a bough is level enough to hold it — but
       not quite at the trunk. A load starting at the bole is buried under the
       whorl above it and does not exist as far as the picture is concerned;
       started a fifth of the way out it clears the shorter whorl overhead and
       is the first thing you see of the tree. It still thins outward, so it is
       still heaviest at the inside, which is where the physics wanted it. */
    if (rnd() < spec.snow) load(along(0.16), d1, len * (0.30 + rnd() * 0.28), bed);

    if (spec.branchy) {
      const tip = along(1);
      twigs(knee, d2, L2 * 0.95, rad * 0.46, PROPS.trees.depth - 2);
      twigs(tip, d2, L2 * 0.7, rad * 0.34, PROPS.trees.depth - 3);
    }
  }

  // A topped tree stops branching well below its break, so that the splinters
  // left standing above the last whorl are the thing you actually read.
  const whorlTop = spec.broken ? 0.84 : 0.97;
  for (let w = 0; w < whorls; w++) {
    const u = bareTo + (whorlTop - bareTo) * (whorls === 1 ? 0.5 : w / (whorls - 1));
    const at = spineAt(u);
    // Laterals shorten as they climb, which is the whole silhouette
    const len = standing * spec.reach * Math.pow(1 - u, 0.7) + 0.3;
    /* One extra lateral in the bottom half. The lowest whorl is the longest
       one, so three sleeves of needles at a hundred and twenty degrees to each
       other merge into a saucer down there and into nothing at all higher up;
       the branch a whorl needs in order to stop being a disc is only needed
       where the disc would be big enough to notice.

       Not for the larch, which has no sleeves to merge and where one extra
       lateral is eight more twigs of recursion behind it. */
    const count = Math.round(lerp(spec.perWhorl[0], spec.perWhorl[1], rnd()))
      + (u < 0.45 && !spec.branchy ? 1 : 0);
    const base = rnd() * TAU;
    const rad = trunkR * 0.32 * (1 - u * 0.5) + 0.022;

    for (let i = 0; i < count; i++) {
      const a = base + (i / count) * TAU + (rnd() - 0.5) * 0.5;
      let l = len * (0.62 + rnd() * 0.7);
      // A flagged tree has been sandblasted from one quarter for a century
      // and has almost nothing left on that side. It is a silhouette you can
      // read at three hundred metres and it costs one cosine.
      if (spec.flag) l *= 1 - spec.flag * 0.5 * (1 + Math.cos(a - wind));
      if (l < PROPS.trees.minLength) continue;
      lateral(at, a, l, rad, u);
    }
  }

  const top = spine[SEGS];
  if (palette && spec.spire > 0.2) {
    // The spire. A conifer without one reads as a bush that got tall.
    const h = standing * 0.15 * spec.spire;
    const r = standing * 0.030 * spec.spire + 0.12;
    parts.push({
      geo: geos.crown, color: palette[2], own: OWN_ALL,
      pos: [top[0], top[1] - h * 0.3, top[2]], rot: [0, rnd() * TAU, 0],
      scale: [r, h, r],
    });
    parts.push({
      geo: geos.drift, color: snowy(), own: OWN_SNOW,
      pos: [top[0], top[1] + h * 0.12, top[2]], rot: [0, rnd() * TAU, 0],
      scale: [r * 0.62, h * 0.5, r * 0.62],
    });
  } else if (spec.broken) {
    // A topped tree is read entirely by the break, so the break gets made:
    // three splinters left standing where the leader snapped, and snow caught
    // in them. They have to clear the last whorl to say anything, which is
    // what `whorlTop` above is for.
    for (let i = 0; i < 3; i++) {
      const d = dirOf(rnd() * TAU, 1.05 + rnd() * 0.4);
      const l = standing * (0.08 + rnd() * 0.09);
      parts.push({
        geo: geos.twig, color: wood(1.14), own: woodOwn,
        pos: top, rot: aim(d[0], d[1], d[2]),
        scale: [trunkR * 0.3, l, trunkR * 0.3],
      });
    }
    parts.push({
      geo: geos.drift, color: snowy(), own: OWN_SNOW,
      pos: [top[0], top[1] - trunkR * 0.4, top[2]], rot: [0, rnd() * TAU, 0],
      scale: [trunkR * 1.3, trunkR * 2.4, trunkR * 1.3],
    });
  }

  /* The mask goes on beside the colours, out of the same array and in the
     same order, and it is the reason a tree can be painted anything at all
     without its snow following the paint. */
  const geometry = compose(THREE, parts);
  geometry.setAttribute('surfaceOwn', ownership(THREE, parts));
  return { geometry, height: standing };
}

/* The height `growTree` gives a variant, without growing it: the same
   stream, drawn the same way as far as the break. The pools are sized from
   this at boot; the tree itself is grown only as the last fallback. */
function grownHeight(seed, spec) {
  const rnd = stream(seed);
  const height = lerp(spec.height[0], spec.height[1], rnd());
  rnd(); // the whorls
  rnd(); // the wind
  return height * (spec.broken ? lerp(0.54, 0.72, rnd()) : 1);
}

/* ==========================================================================
   Weathering, and the two things that needed it

   `compose` can move, turn and scale a stock shape but it cannot deform one,
   so anything built out of stock polyhedra is a crystal: every face flat,
   every edge the same length, every silhouette the same silhouette turned.
   This is the one place that reaches into a geometry and moves the vertices,
   and it does so before `compose` ever sees the result.

   The awkward part is that these geometries are non-indexed — three keeps a
   separate copy of every corner for every face that touches it — so moving a
   corner means finding its three or five duplicates and moving all of them by
   exactly the same amount. They are matched on their position rounded to a
   millimetre, which is safe here because the duplicates were written by the
   same arithmetic and are bit-identical. Miss one and the solid comes apart
   along a seam, which is a very memorable bug to look at.

   The same separateness gives every face its own normal, which is right for
   stone and wrong for anything soft. `smooth` averages the normals of the
   faces that meet at each corner, matched the same way: a snow cap is a
   pillow and a clump of needles is a cushion, and with a normal per face
   they drew as folded paper and cut stone.
   ========================================================================== */

function weather(THREE, geo, rnd, amount, smooth = false) {
  const g = geo.clone();
  const p = g.attributes.position;
  const moved = new Map();
  const keys = new Array(p.count);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const key = `${Math.round(v.x * 1e4)},${Math.round(v.y * 1e4)},${Math.round(v.z * 1e4)}`;
    keys[i] = key;
    let o = moved.get(key);
    if (!o) {
      // A radial squeeze plus a small shove: the first makes faces of unequal
      // size, the second makes edges of unequal length. Either alone still
      // looks manufactured.
      o = [1 + (rnd() - 0.5) * amount,
        (rnd() - 0.5) * amount * 0.45,
        (rnd() - 0.5) * amount * 0.45,
        (rnd() - 0.5) * amount * 0.45];
      moved.set(key, o);
    }
    p.setXYZ(i, v.x * o[0] + o[1], v.y * o[0] + o[2], v.z * o[0] + o[3]);
  }
  g.computeVertexNormals();
  if (smooth) {
    const n = g.attributes.normal;
    const sum = new Map();
    for (let i = 0; i < n.count; i++) {
      const acc = sum.get(keys[i]) || sum.set(keys[i], new THREE.Vector3()).get(keys[i]);
      acc.x += n.getX(i);
      acc.y += n.getY(i);
      acc.z += n.getZ(i);
    }
    for (const acc of sum.values()) acc.normalize();
    for (let i = 0; i < n.count; i++) {
      const acc = sum.get(keys[i]);
      n.setXYZ(i, acc.x, acc.y, acc.z);
    }
  }
  return g;
}

/* A glacial erratic, grown once and then turned and stretched by instances.
   The geometry returns its own bounds: collision therefore follows the rock
   that was actually made instead of a guessed height that can drift away as
   the silhouette changes. Slate and iron variants use the terrain palette. */
function growBoulder(THREE, seed, geos, palette) {
  const rnd = stream(seed);
  const parts = [];
  const spent = [];
  const dark = new THREE.Color(palette[0]);
  const light = new THREE.Color(palette[1]);
  const stone = (lo = 0.18, hi = 0.72) => new THREE.Color()
    .lerpColors(dark, light, lerp(lo, hi, rnd()));
  const block = (amount) => {
    const g = weather(THREE, geos.stone, rnd, amount);
    spent.push(g);
    return g;
  };

  parts.push({
    geo: block(0.58), color: stone(), own: OWN_ALL,
    pos: [0.02, 0.66, -0.03],
    rot: [(rnd() - 0.5) * 0.36, rnd() * TAU, (rnd() - 0.5) * 0.34],
    scale: [1.08 + rnd() * 0.20, 0.92 + rnd() * 0.24, 0.88 + rnd() * 0.20],
  });

  // A cleft shoulder and a few pieces of scree break both profile and shadow.
  const shoulder = rnd() < 0.5 ? -1 : 1;
  parts.push({
    geo: block(0.64), color: stone(0.12, 0.58), own: OWN_ALL,
    pos: [shoulder * (0.62 + rnd() * 0.12), 0.24, (rnd() - 0.5) * 0.32],
    rot: [(rnd() - 0.5) * 0.75, rnd() * TAU, (rnd() - 0.5) * 0.75],
    scale: [0.48 + rnd() * 0.16, 0.46 + rnd() * 0.16, 0.55 + rnd() * 0.18],
  });
  for (let i = 0; i < 2; i++) {
    const a = rnd() * TAU;
    const off = 0.78 + rnd() * 0.34;
    const s = 0.20 + rnd() * 0.16;
    parts.push({
      geo: block(0.72), color: stone(0.12, 0.52), own: OWN_ALL,
      pos: [Math.cos(a) * off, -0.08 + rnd() * 0.18, Math.sin(a) * off],
      rot: [(rnd() - 0.5) * 1.2, rnd() * TAU, (rnd() - 0.5) * 1.2],
      scale: [s, s * (0.66 + rnd() * 0.25), s * (0.82 + rnd() * 0.30)],
    });
  }

  // A shallow shelf has an edge; a white hemisphere would read as icing.
  parts.push({
    geo: block(0.42), color: SNOW, own: OWN_SNOW,
    pos: [(rnd() - 0.5) * 0.14, 1.34, (rnd() - 0.5) * 0.13],
    rot: [(rnd() - 0.5) * 0.10, rnd() * TAU, (rnd() - 0.5) * 0.10],
    scale: [0.88 + rnd() * 0.10, 0.18 + rnd() * 0.07, 0.70 + rnd() * 0.12],
  });

  const geometry = compose(THREE, parts);
  geometry.setAttribute('surfaceOwn', ownership(THREE, parts));
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  const radius = Math.max(
    Math.abs(bounds.min.x), Math.abs(bounds.max.x),
    Math.abs(bounds.min.z), Math.abs(bounds.max.z),
  );
  spent.forEach((g) => g.dispose());
  return {
    geometry, radius, bottom: bounds.min.y, top: bounds.max.y,
  };
}

/* A crag: the flanks' own geology, standing up out of the containment wall.

   The mountain already paints rock on anything steep enough — see `vRock` in
   the terrain shader — and that was doing the whole job, which is why the
   walls read as smooth white banks with brown stains on them. A cliff is not
   a colour. It is a *silhouette*: an edge that interrupts the skyline, throws
   a shadow across the snow below it and tells you which way the strata run.

   So this is a boulder built the other way up. A boulder is a lump that got
   rounder; a crag is a stack of slabs that got broken, so the primitive is
   the same weathered polyhedron squashed flat and piled with each course set
   back and tilted a degree or two further than the one below. The set-back is
   what does it — a vertical pile is a chimney, and a pile that leans reads as
   bedding planes that have been tipped, which is what an alpine face is.

   Snow only lands on the ledges, never on the faces, and that is the second
   half of the read: a white wall with horizontal white lines on a grey ground
   is a cliff even at two hundred metres, and it is the only thing out on
   those banks with a hard edge anywhere on it. */
function growCrag(THREE, seed, geos, palette) {
  const rnd = stream(seed);
  const parts = [];
  const spent = [];
  const dark = new THREE.Color(palette[0]);
  const light = new THREE.Color(palette[1]);
  const stone = (lo = 0.10, hi = 0.62) => new THREE.Color()
    .lerpColors(dark, light, lerp(lo, hi, rnd()));
  const block = (amount) => {
    const g = weather(THREE, geos.stone, rnd, amount);
    spent.push(g);
    return g;
  };

  // Which way the beds dip, and how hard. One decision for the whole crag —
  // strata that disagree with each other are rubble, not a cliff.
  const dip = (rnd() - 0.5) * 0.30;
  const lean = (rnd() < 0.5 ? -1 : 1) * (0.06 + rnd() * 0.10);
  const courses = 4 + Math.floor(rnd() * 3);
  let y = 0;
  for (let i = 0; i < courses; i++) {
    const t = i / (courses - 1);
    // Each course is thinner and narrower than the one under it, so the
    // stack tapers into a summit instead of ending in a flat table
    const thick = lerp(0.42, 0.20, t) * (0.8 + rnd() * 0.45);
    const width = lerp(1.0, 0.40, t) * (0.86 + rnd() * 0.28);
    const setBack = lean * i * 1.15;
    parts.push({
      geo: block(0.30 + rnd() * 0.22), color: stone(), own: OWN_ALL,
      pos: [setBack + (rnd() - 0.5) * 0.10, y + thick, (rnd() - 0.5) * 0.16],
      rot: [dip + (rnd() - 0.5) * 0.10, rnd() * TAU, lean * 1.6 + (rnd() - 0.5) * 0.08],
      scale: [width, thick, width * (0.72 + rnd() * 0.40)],
    });
    /* The ledge each course leaves, and the snow lying on it. Skipping the
       top one matters: a summit cap of snow turns the whole thing back into
       a boulder with a hat. */
    if (i < courses - 1 && rnd() < 0.82) {
      parts.push({
        geo: block(0.55), color: SNOW, own: OWN_SNOW,
        pos: [setBack + lean * 0.5, y + thick * 2 + 0.02, (rnd() - 0.5) * 0.14],
        rot: [dip, rnd() * TAU, lean * 1.6],
        scale: [width * (0.72 + rnd() * 0.26), 0.055 + rnd() * 0.04,
          width * (0.60 + rnd() * 0.28)],
      });
    }
    y += thick * 2 * (0.86 + rnd() * 0.18);
  }
  // Fallen blocks at the foot, which is where the courses above went
  for (let i = 0; i < 3; i++) {
    const a = rnd() * TAU;
    const off = 0.9 + rnd() * 0.7;
    const s = 0.16 + rnd() * 0.24;
    parts.push({
      geo: block(0.68), color: stone(0.08, 0.48), own: OWN_ALL,
      pos: [Math.cos(a) * off, -0.02 + rnd() * 0.16, Math.sin(a) * off],
      rot: [(rnd() - 0.5) * 1.4, rnd() * TAU, (rnd() - 0.5) * 1.4],
      scale: [s, s * (0.5 + rnd() * 0.4), s * (0.8 + rnd() * 0.4)],
    });
  }

  const geometry = compose(THREE, parts);
  geometry.setAttribute('surfaceOwn', ownership(THREE, parts));
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  const radius = Math.max(
    Math.abs(bounds.min.x), Math.abs(bounds.max.x),
    Math.abs(bounds.min.z), Math.abs(bounds.max.z),
  );
  spent.forEach((g) => g.dispose());
  return {
    geometry, radius, bottom: bounds.min.y, top: bounds.max.y,
  };
}

/* A winter shrub keeps its dark mass below the snow instead of becoming a
   white scrap.

   This slot is the bare willow and alder scrub — leafless in winter, which
   is the one thing about it everybody knows — and it was four lobes of
   foliage green half a metre across with a few blue-grey twigs lost inside
   them: at the side of the run, a mossy boulder in a snow cap, on almost half
   the shrubs on the hill. So the shrub is its stems now: a sheaf of
   red-brown and grey wands fanned up out of a little drift at their foot,
   each forking twice. Bare scrub is meant to fade at range; the forest and
   the dwarf pines keep the green on the hill. */
function growShrub(THREE, seed, geos) {
  const rnd = stream(seed);
  const parts = [];
  const spent = [];
  const bark = ['#6b4a3a', '#7a5a45', '#5e4b3f', '#836553', '#6f6a64'];

  // The drift that collects where the stems leave the ground
  for (let i = 0; i < 2; i++) {
    const a = rnd() * TAU;
    const r = 0.2 + rnd() * 0.06;
    const g = weather(THREE, geos.stone, rnd, 0.4, true);
    spent.push(g);
    parts.push({
      geo: g, color: SNOW, own: OWN_SNOW,
      pos: [Math.cos(a) * 0.07, 0.04 + rnd() * 0.03, Math.sin(a) * 0.07],
      rot: [0, rnd() * TAU, 0],
      scale: [r * 1.2, r * 0.36, r],
    });
  }

  /* Each stem is two lengths of the same slim stock, the upper one leaning
     further out, so it bows and thins to under a third of its base: a
     straight rod of one girth was a bundle of dowels. */
  const stems = 18;
  const turn = rnd() * TAU;
  for (let i = 0; i < stems; i++) {
    const a = turn + (i / stems) * TAU + (rnd() - 0.5) * 0.6;
    const pitch = 0.92 + rnd() * 0.5;
    const len = 0.6 + rnd() * 0.5;
    const r = 0.011 + rnd() * 0.004;
    const colour = bark[i % bark.length];
    const x = Math.cos(a) * (0.04 + rnd() * 0.16);
    const z = Math.sin(a) * (0.04 + rnd() * 0.16);
    const lower = dirOf(a, pitch);
    const upper = dirOf(a + (rnd() - 0.5) * 0.3, pitch - 0.2 - rnd() * 0.2);
    const l0 = len * 0.58;
    const kx = x + lower[0] * l0;
    const ky = 0.04 + lower[1] * l0;
    const kz = z + lower[2] * l0;
    parts.push({
      geo: geos.wand, color: colour, own: OWN_ALL,
      pos: [x, 0.04, z], rot: aim(lower[0], lower[1], lower[2]), scale: [r, l0, r],
    });
    parts.push({
      geo: geos.wand, color: colour, own: OWN_ALL,
      pos: [kx, ky, kz], rot: aim(upper[0], upper[1], upper[2]),
      scale: [r * 0.55, len - l0, r * 0.55],
    });
    // Two forks, off the top of the lower length and the upper one
    for (let k = 0; k < 2; k++) {
      const from = k === 0 ? [kx, ky, kz] : [
        kx + upper[0] * (len - l0) * 0.5,
        ky + upper[1] * (len - l0) * 0.5,
        kz + upper[2] * (len - l0) * 0.5,
      ];
      const fd = dirOf(a + (rnd() < 0.5 ? -1 : 1) * (0.4 + rnd() * 0.5), 0.75 + rnd() * 0.35);
      parts.push({
        geo: geos.wand, color: colour, own: OWN_ALL,
        pos: from, rot: aim(fd[0], fd[1], fd[2]),
        scale: [r * 0.45, len * (0.25 + rnd() * 0.2), r * 0.45],
      });
    }
  }

  const geometry = compose(THREE, parts);
  geometry.setAttribute('surfaceOwn', ownership(THREE, parts));
  spent.forEach((g) => g.dispose());
  return geometry;
}

/* One instance is a whole alpine ground patch: cushions, dry blades and seed
   heads. Opaque wedges stay stable under motion where alpha grass cards would
   shimmer against the snow.

   Winter grass, which is what pokes through on a scoured bank in January, is
   dead: straw and tan, fine, and in tufts. It was eleven wedges five to
   eight centimetres across and up to three quarters of a metre long,
   scattered singly, with an eight-sided yellow diamond on every fourth — at
   the side of the run, a few metres from the lens, a bed of stakes flying
   flags. So the blades are two or three centimetres across now, bunched in
   tufts at the cushions' rims and splayed out of their crowns, and the seed
   heads are what a grass carries: a slender spikelet on a stalk that stands
   above the tuft. */
function growPlantPatch(THREE, seed, geos) {
  const rnd = stream(seed);
  const parts = [];
  const spent = [];
  const green = ['#566555', '#68705a'];
  const straw = ['#a8976e', '#8f7f5c', '#bcab80', '#7d6f52'];

  const cushions = [];
  for (let i = 0; i < 4; i++) {
    const a = rnd() * TAU;
    const off = 0.18 + rnd() * 0.52;
    const r = 0.15 + rnd() * 0.12;
    const g = weather(THREE, geos.stone, rnd, 0.42, true);
    spent.push(g);
    const x = Math.cos(a) * off;
    const z = Math.sin(a) * off;
    cushions.push({ x, z, r });
    parts.push({
      geo: g, color: green[i % green.length], own: OWN_ALL,
      pos: [x, 0.10 + rnd() * 0.08, z], rot: [0, rnd() * TAU, 0],
      scale: [r, r * 0.44, r * 0.86],
    });
  }

  // A tuft grows from the rim of a cushion, not out of the middle of one
  for (let t = 0; t < 3; t++) {
    const c = cushions[t];
    const ta = rnd() * TAU;
    const tx = c.x + Math.cos(ta) * c.r * 1.05;
    const tz = c.z + Math.sin(ta) * c.r * 0.9;
    for (let i = 0; i < 11; i++) {
      const a = rnd() * TAU;
      const d = dirOf(a, 0.75 + rnd() * 0.55);
      parts.push({
        geo: geos.blade, color: straw[(t + i) % straw.length], own: OWN_ALL,
        pos: [tx + Math.cos(a) * 0.03, 0.02, tz + Math.sin(a) * 0.03],
        rot: aim(d[0], d[1], d[2]),
        scale: [0.009 + rnd() * 0.005, 0.14 + rnd() * 0.2, 0.007 + rnd() * 0.004],
      });
    }
    // The tuft's seed stalk, standing above it, and its spikelet
    const d = dirOf(rnd() * TAU, 1.2 + rnd() * 0.25);
    const len = 0.3 + rnd() * 0.15;
    parts.push({
      geo: geos.blade, color: '#8a7a58', own: OWN_ALL,
      pos: [tx, 0.02, tz], rot: aim(d[0], d[1], d[2]),
      scale: [0.005, len, 0.005],
    });
    parts.push({
      geo: geos.blade, color: '#9c8a62', own: OWN_ALL,
      pos: [tx + d[0] * len * 0.82, 0.02 + d[1] * len * 0.82, tz + d[2] * len * 0.82],
      rot: aim(d[0], d[1], d[2]),
      scale: [0.013, 0.07, 0.013],
    });
  }

  const geometry = compose(THREE, parts);
  geometry.setAttribute('surfaceOwn', ownership(THREE, parts));
  spent.forEach((g) => g.dispose());
  return geometry;
}

/* Low, sprawling Alpine Mugo Pine / Krummholz dwarf pine conifer shrub */
function growDwarfPine(THREE, seed, geos) {
  const rnd = stream(seed);
  const parts = [];
  const spent = [];
  const pineNeedles = ['#294033', '#334c3e', '#1f3529'];

  const armCount = 5 + ((rnd() * 3) | 0);
  const base = rnd() * TAU;
  for (let i = 0; i < armCount; i++) {
    const a = base + (i / armCount) * TAU + (rnd() - 0.5) * 0.55;
    const len = 0.55 + rnd() * 0.45;
    const d = dirOf(a, 0.45 + rnd() * 0.35);
    parts.push({
      geo: geos.twig, color: THICKET, own: OWN_ALL,
      pos: [Math.cos(a) * 0.08, 0.04 + rnd() * 0.06, Math.sin(a) * 0.08],
      rot: aim(d[0], d[1], d[2]), scale: [0.045, len, 0.045],
    });
    const boughCount = 3;
    for (let j = 0; j < boughCount; j++) {
      const frac = (j + 1) / boughCount;
      const bx = Math.cos(a) * (0.15 + len * frac * 0.75);
      const bz = Math.sin(a) * (0.15 + len * frac * 0.75);
      const by = 0.12 + len * frac * 0.35;
      const br = 0.22 + rnd() * 0.14;
      const g = weather(THREE, geos.stone, rnd, 0.52, true);
      spent.push(g);
      parts.push({
        geo: g, color: new THREE.Color(pineNeedles[(i + j) % pineNeedles.length]).multiplyScalar(0.85 + rnd() * 0.25),
        own: OWN_ALL,
        pos: [bx, by, bz],
        rot: [(rnd() - 0.5) * 0.35, rnd() * TAU, (rnd() - 0.5) * 0.35],
        scale: [br * 1.25, br * 0.45, br * 0.85],
      });
    }
  }
  const geometry = compose(THREE, parts);
  geometry.setAttribute('surfaceOwn', ownership(THREE, parts));
  spent.forEach((g) => g.dispose());
  return geometry;
}

/* Frosty mountain willow and deciduous scrub with bare twigs */
function growWinterBramble(THREE, seed, geos) {
  const rnd = stream(seed);
  const parts = [];
  const spent = [];
  const stemTones = ['#382d27', '#4b3c33', '#524339'];

  const mainStems = 8 + ((rnd() * 5) | 0);
  const stem = rnd() * TAU;
  for (let i = 0; i < mainStems; i++) {
    const a = stem + (i / mainStems) * TAU + (rnd() - 0.5) * 0.65;
    const tilt = 0.75 + rnd() * 0.55;
    const d = dirOf(a, tilt);
    const len = 0.52 + rnd() * 0.48;
    parts.push({
      geo: geos.twig, color: stemTones[i % stemTones.length], own: OWN_ALL,
      pos: [Math.cos(a) * 0.06, 0.02 + rnd() * 0.05, Math.sin(a) * 0.06],
      rot: aim(d[0], d[1], d[2]), scale: [0.032, len, 0.032],
    });
    if (rnd() < 0.7) {
      const subA = a + (rnd() - 0.5) * 0.9;
      const subD = dirOf(subA, tilt + 0.3);
      const subLen = len * 0.55;
      parts.push({
        geo: geos.twig, color: stemTones[(i + 1) % stemTones.length], own: OWN_ALL,
        pos: [Math.cos(a) * 0.06 + d[0] * len * 0.5, 0.02 + d[1] * len * 0.5, Math.sin(a) * 0.06 + d[2] * len * 0.5],
        rot: aim(subD[0], subD[1], subD[2]), scale: [0.022, subLen, 0.022],
      });
    }
  }
  for (let i = 0; i < 3; i++) {
    const r = 0.12 + rnd() * 0.08;
    const g = weather(THREE, geos.stone, rnd, 0.35, true);
    spent.push(g);
    parts.push({
      geo: g, color: SNOW, own: OWN_SNOW,
      pos: [(rnd() - 0.5) * 0.18, 0.08 + rnd() * 0.12, (rnd() - 0.5) * 0.18],
      scale: [r, r * 0.4, r],
    });
  }
  const geometry = compose(THREE, parts);
  geometry.setAttribute('surfaceOwn', ownership(THREE, parts));
  spent.forEach((g) => g.dispose());
  return geometry;
}

/* An alpine tussock: one bunch of grass, a fountain of dead blades out of a
   crown of its own thatch. Sixteen wedges up to seventy centimetres long and
   six to nine thick, in greens, stood off the crown on five lobes, which at
   the side of the run was a hedgehog the size of a chair.
   Thirty fine blades out of one tight crown, splayed from upright to nearly
   flat, are what a tussock is — and in winter they are straw. */
function growTussockPatch(THREE, seed, geos) {
  const rnd = stream(seed);
  const parts = [];
  const spent = [];
  const thatch = ['#6f6650', '#5f5a48', '#77705a'];
  const straw = ['#b3a27a', '#9c8b65', '#c2b28a', '#857654', '#a49372'];

  for (let i = 0; i < 3; i++) {
    const a = rnd() * TAU;
    const off = rnd() * 0.12;
    const r = 0.16 + rnd() * 0.08;
    const g = weather(THREE, geos.stone, rnd, 0.45, true);
    spent.push(g);
    parts.push({
      geo: g, color: thatch[i], own: OWN_ALL,
      pos: [Math.cos(a) * off, 0.05 + rnd() * 0.03, Math.sin(a) * off],
      rot: [0, rnd() * TAU, 0],
      scale: [r * 1.1, r * 0.32, r * 0.95],
    });
  }
  for (let i = 0; i < 30; i++) {
    const a = rnd() * TAU;
    const off = 0.02 + rnd() * 0.14;
    const d = dirOf(a, 0.5 + rnd() * 0.75);
    parts.push({
      geo: geos.blade, color: straw[i % straw.length], own: OWN_ALL,
      pos: [Math.cos(a) * off, 0.04, Math.sin(a) * off],
      rot: aim(d[0], d[1], d[2]),
      scale: [0.010 + rnd() * 0.006, 0.18 + rnd() * 0.27, 0.008 + rnd() * 0.005],
    });
  }
  const geometry = compose(THREE, parts);
  geometry.setAttribute('surfaceOwn', ownership(THREE, parts));
  spent.forEach((g) => g.dispose());
  return geometry;
}

/* ==========================================================================
   Alpine infrastructure

   The two geometries here are intentionally all silhouette. At a hundred
   metres a fence is five dark horizontal strokes held off the snow, and a
   waymark is a red square on a tall post; fasteners, lettering and timber
   grain would be sub-pixel decoration paid for twice through the shadow map.

   A snow bridge is one six-metre section. Several instances are joined into a
   short contour line by the placement code rather than baked together, which
   lets each section take the normal of the ground under its own feet. The
   caps are real thin solids rather than a texture, so their white line reads
   from both sides and casts the small broken shadow that separates one slat
   from the next.

   Both are stand-ins now, drawn until the modelled ones land (see "The same
   furniture and the scrub, modelled" below) — and the snow bridge's
   collision is still this section's box. */
function avalancheFenceGeometry(THREE) {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const steel = '#454b57';
  const timber = '#6b5844';
  const parts = [];

  // The frame leans into the upper side of the slope, with two rear braces
  // making the triangular profile that distinguishes a snow bridge from a
  // garden fence when it is seen end-on.
  for (const x of [-2.72, 2.72]) {
    parts.push({
      geo: box, color: steel, pos: [x, 1.43, 0], rot: [0.16, 0, 0],
      scale: [0.18, 2.92, 0.18],
    });
    parts.push({
      geo: box, color: steel, pos: [x, 1.18, -0.48], rot: [0.50, 0, 0],
      scale: [0.15, 2.72, 0.15],
    });
  }

  // Five broad retaining slats, each with the snow that has settled on its
  // upper edge. Their slight stagger follows the frame's lean.
  for (let i = 0; i < 5; i++) {
    const y = 0.54 + i * 0.47;
    const z = (y - 1.48) * 0.16;
    parts.push({
      geo: box, color: timber, pos: [0, y, z],
      scale: [5.82, 0.21, 0.17],
    });
    parts.push({
      geo: box, color: SNOW, pos: [0, y + 0.135, z + 0.025],
      scale: [5.94, 0.075, 0.26],
    });
  }

  const geometry = compose(THREE, parts);
  box.dispose();
  return grained(THREE, geometry);
}

/* `alpineMat` lays its world-space plank grain on as much of a surface as
   `aGrain` says. These two stand-ins wear it everywhere, as they always
   have; the modelled ones that replace them (see `roleGeometry`) say per
   role — all of it on timber, a little on painted steel, none on snow. */
function grained(THREE, geometry, amount = 1, bareSnow = false, stone = null) {
  const grain = new Float32Array(geometry.attributes.position.count).fill(amount);
  // Negative is stone: those faces take the slate photograph, not the planks
  if (stone) {
    const colour = geometry.attributes.color;
    const c = new THREE.Color(stone);
    for (let i = 0; i < grain.length; i++) {
      if (Math.abs(colour.getX(i) - c.r) + Math.abs(colour.getZ(i) - c.b) < 0.01) grain[i] = -1;
    }
  }
  // Snow has no grain: without this a roof's cap is drawn as planks
  if (bareSnow) {
    const colour = geometry.attributes.color;
    const snow = new THREE.Color(SNOW);
    for (let i = 0; i < grain.length; i++) {
      if (Math.abs(colour.getX(i) - snow.r) + Math.abs(colour.getZ(i) - snow.b) < 0.01) grain[i] = 0;
    }
  }
  geometry.setAttribute('aGrain', new THREE.BufferAttribute(grain, 1));
  return geometry;
}

/* A piste marker: the disc on a pole that stands down both edges of a marked
   run. White here, so the instance colour is the run's grade where it
   stands (blue, red or black); the pole stays dark under any of them. */
function pisteMarkerGeometry(THREE) {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const disc = new THREE.CylinderGeometry(0.27, 0.27, 0.05, 14);
  const geometry = compose(THREE, [
    { geo: box, color: '#23262b', pos: [0, 0.95, 0], scale: [0.055, 2.3, 0.055] },
    { geo: disc, color: '#ffffff', pos: [0, 1.86, 0.04], rot: [Math.PI / 2, 0, 0] },
  ]);
  box.dispose();
  disc.dispose();
  return grained(THREE, geometry, 0);
}

/* Six metres of safety net, as it is strung round the outside of a bend:
   four poles, the bands of the mesh and the snow drifted against its foot.
   Long in X, so it is laid along the run the way a snow bridge is. */
function safetyNetGeometry(THREE) {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const net = '#f0641e';
  const parts = [];
  for (let i = 0; i < 4; i++) {
    parts.push({ geo: box, color: '#c23f12', pos: [-2.94 + i * 1.96, 0.85, 0], rot: [0.09, 0, 0], scale: [0.06, 1.9, 0.06] });
  }
  for (let i = 0; i < 5; i++) {
    parts.push({ geo: box, color: net, pos: [0, 0.32 + i * 0.31, 0.03 + i * 0.028], scale: [5.94, 0.075, 0.02] });
  }
  for (let i = 0; i <= 12; i++) {
    parts.push({ geo: box, color: net, pos: [-2.94 + i * 0.49, 0.94, 0.085], rot: [0.09, 0, 0], scale: [0.035, 1.3, 0.02] });
  }
  parts.push({ geo: box, color: SNOW, pos: [0, 0.07, 0.1], scale: [6.1, 0.22, 0.5] });
  const geometry = compose(THREE, parts);
  box.dispose();
  return grained(THREE, geometry, 0);
}

/* A snag: a spruce that died standing. A bare grey trunk snapped off above
   the last of its limbs, which are bare stubs. */
function snagGeometry(THREE) {
  const wood = '#7a7268';
  const trunk = new THREE.CylinderGeometry(0.07, 0.3, 7.4, 7);
  const limb = new THREE.CylinderGeometry(0.025, 0.08, 1, 5);
  const parts = [{ geo: trunk, color: wood, pos: [0, 3.6, 0], rot: [0, 0, 0.035] }];
  // Fixed, so every snag is the same tree turned and scaled by its instance
  const limbs = [[1.7, 0.3, 2.3], [2.5, 2.3, 1.9], [3.3, 4.2, 2.1], [4.0, 1.1, 1.5], [4.7, 3.2, 1.7],
    [5.4, 5.3, 1.2], [6.1, 0.9, 1.0], [6.7, 2.9, 0.8]];
  for (const [y, turn, length] of limbs) {
    // Dead limbs stand up off the trunk; level ones read as a telegraph pole's arms
    const up = 0.35 + 0.3 * Math.sin(y * 2.7);
    const reach = Math.cos(up) * length * 0.5;
    parts.push({
      geo: limb, color: wood, pos: [Math.cos(turn) * reach, y + Math.sin(up) * length * 0.5, Math.sin(turn) * reach],
      rot: [0, -turn, up - Math.PI / 2], scale: [1, length, 1],
    });
  }
  // The splintered top
  parts.push({ geo: limb, color: '#5d564e', pos: [0.1, 7.45, 0.03], rot: [0, 0, 0.2], scale: [2.2, 0.55, 2.2] });
  const geometry = compose(THREE, parts);
  trunk.dispose();
  limb.dispose();
  return grained(THREE, geometry);
}

/* A hay barn, the small log store that stands in every alpine meadow: dark
   squared logs on a dry-stone footing, a shallow roof under a deep cap of
   snow. The footing runs well below the origin, because a barn is built
   level and the meadow under it is not. Its door faces local +Z. */
function hayBarnGeometry(THREE) {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const log = '#4a3424';
  const dark = '#33241a';
  const stone = '#7d7f84';
  const parts = [
    { geo: box, color: stone, pos: [0, -1.1, 0], scale: [4.5, 3.0, 3.7] },
    { geo: box, color: '#1d1511', pos: [0, 1.25, 1.61], scale: [1.25, 1.7, 0.08] },
    { geo: box, color: dark, pos: [0, 2.25, 1.63], scale: [1.5, 0.14, 0.1] },
  ];
  // Seven courses of logs, alternate ones standing proud at the corners
  for (let i = 0; i < 7; i++) {
    const proud = i % 2 ? 0.16 : 0;
    parts.push({ geo: box, color: i % 2 ? log : dark, pos: [0, 0.58 + i * 0.32, 0], scale: [4.2 + proud, 0.3, 3.2 - proud] });
    parts.push({ geo: box, color: i % 2 ? dark : log, pos: [0, 0.58 + i * 0.32, 0], scale: [4.0 - proud, 0.3, 3.4 + proud] });
  }
  // The gables, stepped in under the roof
  for (let i = 0; i < 3; i++) {
    parts.push({ geo: box, color: i % 2 ? dark : log, pos: [0, 2.82 + i * 0.3, 0], scale: [3.3 - i * 1.15, 0.3, 3.3] });
  }
  for (const side of [-1, 1]) {
    parts.push({ geo: box, color: dark, pos: [side * 1.32, 3.12, 0], rot: [0, 0, -side * 0.5], scale: [3.1, 0.12, 4.3] });
    parts.push({ geo: box, color: SNOW, pos: [side * 1.28, 3.36, 0], rot: [0, 0, -side * 0.5], scale: [3.2, 0.4, 4.5] });
  }
  parts.push({ geo: box, color: SNOW, pos: [0, 3.96, 0], scale: [0.9, 0.34, 4.5] });
  const geometry = compose(THREE, parts);
  box.dispose();
  return grained(THREE, geometry, 1, true, stone);
}

/* A cairn, stacked by whoever came by: flat stones narrowing to one on top,
   with snow on what ledge each leaves. */
function cairnGeometry(THREE) {
  const rock = new THREE.DodecahedronGeometry(0.5, 0);
  const box = new THREE.BoxGeometry(1, 1, 1);
  const stones = [[0.00, 0.16, 0.00, 1.25, 0.40, 0.2, '#6f7379'], [0.05, 0.44, -0.03, 1.02, 0.34, 1.1, '#82868c'],
    [-0.04, 0.70, 0.03, 0.82, 0.30, 2.3, '#676b72'], [0.03, 0.93, 0.01, 0.62, 0.26, 0.7, '#8a8d92'],
    [0.00, 1.13, -0.02, 0.44, 0.22, 1.9, '#74787e'], [0.01, 1.31, 0.00, 0.27, 0.24, 0.4, '#8d9095']];
  const parts = [];
  for (const [x, y, z, wide, tall, turn, color] of stones) {
    parts.push({ geo: rock, color, pos: [x, y, z], rot: [0.1, turn, 0.08], scale: [wide, tall, wide * 0.9] });
  }
  parts.push({ geo: box, color: SNOW, pos: [0.02, 1.45, 0], scale: [0.2, 0.07, 0.18] });
  parts.push({ geo: box, color: SNOW, pos: [-0.22, 0.6, 0.1], rot: [0, 0.5, 0], scale: [0.3, 0.06, 0.34] });
  const geometry = compose(THREE, parts);
  rock.dispose();
  box.dispose();
  return grained(THREE, geometry, -1, true);
}

/* The marker faces uphill in its local +Z direction, which is where the rider
   always approaches from. A box is used instead of a one-sided plane because
   the marker stays in the pool briefly after it has been passed, and the red
   back still reads as a deliberate object rather than a vanished polygon.
   The cross is a small piece of geometry, not a texture dependency. */
function waymarkGeometry(THREE) {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const geometry = compose(THREE, [
    { geo: box, color: '#424852', pos: [0, 1.50, 0], scale: [0.14, 3.0, 0.14] },
    { geo: box, color: '#d52b1e', pos: [0, 2.56, 0], scale: [1.42, 0.86, 0.17] },
    // Swiss cross, proud of the face so it survives the material's flat light
    { geo: box, color: '#f4f7fb', pos: [0, 2.56, 0.115], scale: [0.76, 0.16, 0.065] },
    { geo: box, color: '#f4f7fb', pos: [0, 2.56, 0.115], scale: [0.16, 0.58, 0.065] },
    // A cap thick enough to remain a pale dash at 150 metres
    { geo: box, color: SNOW, pos: [0, 3.045, 0], scale: [1.50, 0.11, 0.28] },
  ]);
  box.dispose();
  return grained(THREE, geometry);
}

/* One side of a race gate: an inner and an outer pole with the panel slung
   between them, the way a giant-slalom course is actually set.

   This replaced a line of lamp posts. Every eighteen metres down both edges
   of the piste stood an orange mast with a glowing globe on it, pulsing like
   runway lights, and every eighth pair of them was a scoring "gate" forty
   metres wide. No mountain has that. A course that trains racers does: two
   panels in the race colour, four to eight metres apart, on the fall line,
   alternating red and blue down the hill.

   Local frame: the inner pole stands on the origin, the outer one `width`
   out along +X, the fabric faces ±Z. The instance colour is the race colour
   — everything here is white but the hinge collars, which stay dark under
   any tint. The fabric's flutter weight is derived from position after the
   merge (see `aFlutter`), so the poles and collars can never move. */
const GATE_PANEL = {
  width: 0.92,        // pole to pole, a little over the 75 cm of a real panel
  bottom: 0.98,
  top: 1.62,
  pole: 1.92,         // metres of pole above the snow
  bury: 0.18,
};

function raceGatePanelGeometry(THREE) {
  const { width, bottom, top, pole, bury } = GATE_PANEL;
  const shaft = new THREE.CylinderGeometry(0.017, 0.019, pole + bury, 8);
  shaft.translate(0, (pole - bury) * 0.5, 0);
  const collar = new THREE.CylinderGeometry(0.030, 0.030, 0.13, 8);
  collar.translate(0, 0.12, 0);
  const cap = new THREE.CylinderGeometry(0.021, 0.017, 0.07, 8);
  cap.translate(0, pole + 0.02, 0);
  /* The fabric is a sheet with enough rows to ripple, bellied a few
     centimetres downwind so a still frame does not read as a sign. */
  const cloth = new THREE.PlaneGeometry(width - 0.04, top - bottom, 8, 3);
  cloth.translate(width * 0.5, (top + bottom) * 0.5, 0);
  const cp = cloth.attributes.position;
  for (let i = 0; i < cp.count; i++) {
    const u = Math.min(1, Math.max(0, cp.getX(i) / width));
    cp.setZ(i, 0.035 * Math.sin(Math.PI * u));
  }
  cloth.computeVertexNormals();
  const parts = [];
  for (const x of [0, width]) {
    parts.push({ geo: shaft, color: '#ffffff', pos: [x, 0, 0] });
    parts.push({ geo: collar, color: '#25282e', pos: [x, 0, 0], own: OWN_SNOW });
    parts.push({ geo: cap, color: '#f2f2f2', pos: [x, 0, 0] });
  }
  parts.push({ geo: cloth, color: '#ffffff' });
  const geometry = compose(THREE, parts);
  // `gateMat` walks the race colour back off whatever is not the gate's to
  // wear — here, the collars (see GATE_LOOKS for the modelled panel's)
  geometry.setAttribute('surfaceOwn', ownership(THREE, parts));
  const pos = geometry.attributes.position;
  const flutter = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const inCloth = x > 0.03 && x < width - 0.03 && y > bottom - 0.02 && y < top + 0.02;
    flutter[i] = inCloth ? Math.sin(Math.PI * (x / width)) : 0;
  }
  geometry.setAttribute('aFlutter', new THREE.BufferAttribute(flutter, 1));
  for (const g of [shaft, collar, cap, cloth]) g.dispose();
  return geometry;
}

/* ==========================================================================
   The same furniture and the scrub, modelled

   Everything above in this part of the file is a stand-in now. The gate
   panel, the piste marker and the snow bridge are modelled in Blender by
   `tools/blender/piste.py` (`assets/models/piste/piste-furniture.glb`), the
   willow-and-alder scrub, the dwarf mountain pine, the heath patch and the
   tussock by `tools/blender/shrubs.py` (`assets/models/nature/alpine-
   shrubs.glb`) — see assets/models/MODELS.md for what each one is. The
   builders above draw until the file lands, and go on drawing if it never
   does; the pools' collision is still taken from them, so the models are
   made to their sizes and footprints.

   A modelled node carries geometry and a material name per primitive and
   nothing else: the name is a ROLE, and these tables are what each role is
   drawn as — its colour, and one number per role that the material it is
   drawn with reads per vertex. For the gate that number is `surfaceOwn`,
   how much of the race colour the instance tint may put on it: the pole,
   the cloth and its sleeves wear it all, the printed sponsor field half of
   it (a lighter band, as the printed panels are), and the hinges and the
   snow none. For the marker and the snow bridge it is `aGrain`, how much of
   `alpineMat`'s world-space plank grain the surface takes — on the
   galvanised steel a little, as the weathering it reads as, on paint
   hardly any, on snow none. For the scrub it is the flora's `surfaceOwn`:
   how much bark grain and procedural snow a role takes (see `floraMat`). */
const GATE_LOOKS = {
  pole: ['#ffffff', 1], cap: ['#e6e6e6', 1], hinge: ['#202328', 0], snow: [SNOW, 0],
  cloth: ['#ffffff', 1], sleeve: ['#dcdcdc', 1], hem: ['#c6c6c6', 1], print: ['#f3f5f7', 0.45],
};
// the panel's fabric: what ripples, and the frame its weight is measured in
const GATE_CLOTH = new Set(['cloth', 'hem', 'print']);
const WAYMARK_LOOKS = {
  markPole: ['#c4271d', 0.15], markBand: ['#eef1f4', 0.08], plate: ['#c4271d', 0.06],
  plateBorder: ['#eef1f4', 0.04], numeral: ['#eef1f4', 0.04], plateBack: ['#9ea3a9', 0.3],
  clamp: ['#3a3d42', 0.3], snow: [SNOW, 0],
};
const FENCE_LOOKS = {
  girder: ['#55585d', 0.3], beam: ['#5c5f64', 0.3], strut: ['#55585d', 0.3],
  footing: ['#34363a', 0.25], anchor: ['#3b3d40', 0.25], snow: [SNOW, 0],
};
/* The scrub's roles, as the trackside flora's are (see FLORA_LOOKS): bark
   owns all of itself, the needles nearly all, the straw hardly any — a
   ribbon turned to the sky takes the flora snow and vanishes into the
   slope. The snow the model carries is the props' snow and owns nothing. */
const SHRUB_LOOKS = {
  alderBark: ['#6d665c', 1.0], alderTwig: ['#6a4d3e', 1.0], willowBark: ['#7a3d2b', 0.9],
  catkin: ['#6b4b3f', 0.6], cone: ['#3b2b22', 0.6],
  pineNeedle: ['#26402c', 0.9], pineShoot: ['#35553a', 0.85], pineWood: ['#4b3d33', 1.0],
  heath: ['#4c4038', 0.85], crowberry: ['#27321f', 0.85], azalea: ['#55372b', 0.85],
  thatch: ['#6f6650', 0.5], straw: ['#9c7646', 0.1], strawPale: ['#b39a6a', 0.1],
  strawDark: ['#6c5232', 0.1], seed: ['#56412d', 0.3], snow: [SNOW, 0],
};
// Which node replaces which pool's stand-in: the first two shrub slots
// (the third is the stump's), then the two plant patches.
const SHRUB_NODES = ['shrub_alderScrub', 'shrub_mountainPine'];
const PLANT_NODES = ['plant_heath', 'plant_tussock'];

/* One modelled node as pool geometry: positions and normals as the file
   has them, each role's colour as vertex colour, and its number from the
   looks table as the per-vertex attribute `ownName`. Indexed. */
function roleGeometry(THREE, node, looks, file, ownName) {
  let verts = 0;
  let indices = 0;
  for (const p of node.prims) {
    verts += p.attributes.POSITION.length / 3;
    indices += p.index.length;
  }
  const position = new Float32Array(verts * 3);
  const normal = new Float32Array(verts * 3);
  const color = new Float32Array(verts * 3);
  const own = new Float32Array(verts);
  const index = new (verts > 65535 ? Uint32Array : Uint16Array)(indices);
  const c = new THREE.Color();
  let v = 0;
  let o = 0;
  for (const p of node.prims) {
    const look = looks[p.role];
    if (!look) throw new Error(`${file}: no look for ${p.role}`);
    c.set(look[0]);
    const n = p.attributes.POSITION.length / 3;
    position.set(p.attributes.POSITION, v * 3);
    normal.set(p.attributes.NORMAL, v * 3);
    for (let i = 0; i < n; i++) {
      color[(v + i) * 3] = c.r;
      color[(v + i) * 3 + 1] = c.g;
      color[(v + i) * 3 + 2] = c.b;
      own[v + i] = look[1];
    }
    for (let i = 0; i < p.index.length; i++) index[o + i] = p.index[i] + v;
    v += n;
    o += p.index.length;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setAttribute(ownName, new THREE.BufferAttribute(own, 1));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/* The modelled gate panel, in the stand-in's frame (inner pole on the
   origin, outer at GATE_PANEL.width, fabric facing ±Z), with the same
   flutter weight derived the same way — sin(πx/width) across the fabric,
   and zero on anything that is not fabric or is within three centimetres
   of a pole, so the sleeves round the poles hold still and the cloth
   ripples out of them. */
function gatePanelGeometry(THREE, node) {
  const { width } = GATE_PANEL;
  const g = roleGeometry(THREE, node, GATE_LOOKS, 'piste-furniture.glb', 'surfaceOwn');
  const pos = g.attributes.position;
  const flutter = new Float32Array(pos.count);
  let v = 0;
  for (const p of node.prims) {
    const n = p.attributes.POSITION.length / 3;
    if (GATE_CLOTH.has(p.role)) {
      for (let i = v; i < v + n; i++) {
        const x = pos.getX(i);
        flutter[i] = x > 0.03 && x < width - 0.03 ? Math.sin(Math.PI * (x / width)) : 0;
      }
    }
    v += n;
  }
  g.setAttribute('aFlutter', new THREE.BufferAttribute(flutter, 1));
  return g;
}

/* YOUNG TREES, as impostors of modelled ones.

   They used to be photographs of Poly Haven's fir and pine sapling scans —
   a hundred and fifty thousand triangles a tree, every needle geometry,
   which no simplifier survives, so they were rendered instead. What they
   rendered was a scrawny nursery fir and a garden pine, and a young tree at
   the Alpine treeline is neither. These are the forest's own four species,
   grown young by `tools/blender/saplings.py` with the forest's kit: a stem,
   whorls of branches to the ground, sprig cards cut from the same
   `alpine-sprigs.webp` the grown trees wear at about life size, and a young
   tree's history — the side its light comes from, uneven years, a sweep at
   the foot where the snow bent it, and for one spruce the deer, which have
   bitten its leader back until it went bushy with three. A Norway spruce,
   a silver fir in the stand's shade and the browsed spruce are the three
   the placement puts in shelter; two Swiss stone pines (one with three
   stems, as they grow at the treeline) and a bare European larch take the
   exposed ground (`pine`).

   The bake is the forest's impostor bake: each sapling photographed from
   three bearings sixty degrees apart, orthographic across the card that
   stands there in the game, as albedo — the sprig atlas's own colour times
   the crown's occlusion, cast by rays through the finished tree — keyed
   and dilated into the gutter, one sapling per row of a 1024 × 2048 atlas.
   In game each view is a card through the trunk at the bearing it was
   drawn from, so from any side at least one card faces the lens with the
   tree on it. Twenty-four triangles a tree.

   `R` and `H` are the model's own half-width and height in metres, which is
   the frame each view was drawn in; `views` are the three UV rectangles
   [u0, v0, u1, v1] in three's flipY space. The script prints this table. */
const SAPLINGS = [
  { name: 'spruce_sapling_a', species: 'spruce', R: 1.2438, H: 2.4054, pine: false, views: [
    [0.00586, 0.83984, 0.33105, 0.99707],
    [0.33691, 0.83984, 0.66211, 0.99707],
    [0.66797, 0.83984, 0.99316, 0.99707],
  ] },
  { name: 'fir_sapling_a', species: 'fir', R: 1.3059, H: 1.8039, pine: false, views: [
    [0.00586, 0.71826, 0.33105, 0.83057],
    [0.33691, 0.71826, 0.66211, 0.83057],
    [0.66797, 0.71826, 0.99316, 0.83057],
  ] },
  { name: 'spruce_sapling_b', species: 'spruce', R: 0.8551, H: 1.3301, pine: false, views: [
    [0.00586, 0.53760, 0.33105, 0.66406],
    [0.33691, 0.53760, 0.66211, 0.66406],
    [0.66797, 0.53760, 0.99316, 0.66406],
  ] },
  { name: 'pine_sapling_a', species: 'pine', R: 0.9127, H: 2.1146, pine: true, views: [
    [0.00586, 0.33691, 0.28320, 0.49756],
    [0.28906, 0.33691, 0.56641, 0.49756],
    [0.57227, 0.33691, 0.84961, 0.49756],
  ] },
  { name: 'pine_sapling_b', species: 'pine', R: 0.6196, H: 1.3109, pine: true, views: [
    [0.00586, 0.17041, 0.30957, 0.33105],
    [0.31543, 0.17041, 0.61914, 0.33105],
    [0.62500, 0.17041, 0.92871, 0.33105],
  ] },
  { name: 'larch_sapling_a', species: 'larch', R: 1.2747, H: 2.7145, pine: true, views: [
    [0.00586, 0.00391, 0.30762, 0.16455],
    [0.31348, 0.00391, 0.61523, 0.16455],
    [0.62109, 0.00391, 0.92285, 0.16455],
  ] },
];

/* Three cards through the trunk, each a 3 × 3 grid so the normal can do
   what a crown does: lean out of the tree towards each edge and up towards
   the top. Baked like the spruce cards' canopy normals, so the whole sapling
   shades as one volume and the back of a card is lit exactly like its front. */
function saplingCardGeometry(THREE, spec) {
  const { R, H } = spec;
  const pos = [];
  const nrm = [];
  const uv = [];
  const index = [];
  const n = new THREE.Vector3();
  for (let k = 0; k < spec.views.length; k++) {
    const phi = (k / spec.views.length) * Math.PI;
    const dx = Math.cos(phi);
    const dz = Math.sin(phi);
    const [u0, v0, u1, v1] = spec.views[k];
    const base = pos.length / 3;
    for (let row = 0; row < 3; row++) {
      const t = row / 2;
      for (let col = 0; col < 3; col++) {
        const s = col - 1;
        pos.push(dx * s * R, t * H, dz * s * R);
        n.set(dx * s * 0.8, 0.35 + 0.4 * t, dz * s * 0.8).normalize();
        nrm.push(n.x, n.y, n.z);
        uv.push(u0 + (col / 2) * (u1 - u0), v0 + t * (v1 - v0));
      }
    }
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 2; col++) {
        const a = base + row * 3 + col;
        index.push(a, a + 1, a + 4, a, a + 4, a + 3);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  withSwayHeight(THREE, g, H);
  g.computeBoundingSphere();
  return g;
}

/* ==========================================================================
   Instanced pools
   ========================================================================== */

class Pool {
  constructor(THREE, geometry, material, capacity, tinted = false) {
    this.mesh = new THREE.InstancedMesh(weld(THREE, geometry), material, capacity);
    /* THREE STARTS AN InstancedMesh AT count = capacity WITH EVERY MATRIX
       ZERO, and a zero matrix is not an invisible object: it collapses every
       vertex onto w = 0, which the rasteriser is free to turn into a triangle
       stretched across the frame. These pools opt out of frustum culling, so
       any frame drawn between construction and the first `end()` — the boot
       precompile, and every `NEW MOUNTAIN` reload — was submitting six and a
       half thousand degenerate instances. Draw nothing until there is
       something to draw; `end()` raises this to what was actually written. */
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.capacity = capacity;
    this.n = 0;
    this.m = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.turn = new THREE.Quaternion();
    this.e = new THREE.Euler();
    this.v = new THREE.Vector3();
    this.s = new THREE.Vector3();
    this.up = new THREE.Vector3(0, 1, 0);
    this.tinted = tinted;
    /* Pools fill these with the end of every ahead and behind band ring so
       shadow and frustum passes can draw tight prefixes without re-sorting. */
    this.shadowEnds = null;
    this.aheadEnds = null;
    this.behindEnds = null;
    this.full = 0;
    /* And the opposite trade for the sparse furniture: a pool marked cullable
       gets a real bounding sphere from its written instances in `end()` and
       is handed back to three's frustum test, because a fence line
       is usually entirely off screen and the trees never are. */
    this.cullable = false;
    if (tinted) this.mesh.setColorAt(0, new THREE.Color(0xffffff));
  }

  begin() {
    this.n = 0;
  }

  add(x, y, z, rotY, sx, sy, sz, color) {
    if (this.n >= this.capacity) return false;
    this.e.set(0, rotY, 0);
    this.q.setFromEuler(this.e);
    return this.write(x, y, z, sx, sy, sz, color);
  }

  /* The snow bridges stand normal to the bank under them rather than upright
     in the world. Yaw is applied in the prop's own frame first and that frame
     is then carried onto the surface normal, so local +Y still lands exactly
     on `normal` at any course heading. Ordinary props keep the cheaper `add`
     path above. */
  addOnSlope(x, y, z, rotY, sx, sy, sz, normal, color) {
    if (this.n >= this.capacity) return false;
    this.q.setFromUnitVectors(this.up, normal);
    this.turn.setFromAxisAngle(this.up, rotY);
    this.q.multiply(this.turn);
    return this.write(x, y, z, sx, sy, sz, color);
  }

  write(x, y, z, sx, sy, sz, color) {
    this.v.set(x, y, z);
    this.s.set(sx, sy, sz);
    this.m.compose(this.v, this.q, this.s);
    this.mesh.setMatrixAt(this.n, this.m);
    if (this.tinted && color) this.mesh.setColorAt(this.n, color);
    this.n += 1;
    return true;
  }

  end() {
    this.mesh.count = this.n;
    /* Only the written prefix goes up. Told nothing else, three sends the
       whole array, and these are sized for the fullest window the stream
       could ever hold: 7.6 MB a rebuild, for 0.7 MB of instances. Nothing
       past `n` is ever drawn, so an emptied pool needs no upload at all —
       and a zero-length range must never be asked for, because WebGL reads
       that as "to the end of the array". */
    if (this.n > 0) {
      const matrices = this.mesh.instanceMatrix;
      matrices.clearUpdateRanges();
      matrices.addUpdateRange(0, this.n * 16);
      matrices.needsUpdate = true;
      const colors = this.tinted ? this.mesh.instanceColor : null;
      if (colors) {
        colors.clearUpdateRanges();
        colors.addUpdateRange(0, this.n * 3);
        colors.needsUpdate = true;
      }
    }
    if (this.cullable && this.n > 0) {
      /* `InstancedMesh.computeBoundingSphere` walks the live instances against
         the geometry's own sphere, so the result hugs exactly what was
         written. It runs once per band crossing, not per frame, and
         `Frustum.intersectsObject` prefers the mesh sphere over the
         geometry's whenever one exists. */
      this.mesh.computeBoundingSphere();
      this.mesh.frustumCulled = true;
    }
  }
}

/* ==========================================================================
   The field
   ========================================================================== */

export function createProps(THREE, shading) {
  const group = new THREE.Group();
  const bands = ahead + behind + 1;
  const streamSpan = Math.max(ahead, behind);

  // Every material the field makes goes through the shared shading, which is
  // the only reason a tree and the snow it is standing in are lit by the same
  // five bands and dissolve into the same sky. There is no unpatched path out
  // of these builders on purpose — a prop that forgot is a prop that stops
  // belonging to the mountain the moment the light moves. (The flat `lit`
  // helper that used to sit here went with its last caller: the gate mast was
  // the only surface left on the hill wearing a colour of its own rather than
  // one carried on the instance.)
  /* The wind uniforms, shared by every material that listens to them.
     `setAir` below is the one writer; the integrator calls it once a frame
     with the weather's own wind, and a frame that forgets simply leaves the
     forest becalmed rather than broken. */
  const air = {
    uAirTime: { value: 0 },
    uFlagPhase: { value: 0 },
    uAirWind: { value: new THREE.Vector2() },
    // how far the wind has carried the gust field, wrapped per axis at its
    // wavelength — see the note beside `SWAY`
    uAirDrift: { value: new THREE.Vector2() },
  };

  /* The same, plus the one thing a tree needs that nothing else on the
     mountain does: a say in how far its instance colour is allowed to reach.
     The patch goes on before `shading.apply`, which calls it first and folds
     its text into the program cache key — so the trees compile their own
     program and the shrubs and rocks go on sharing the plain one.

     `height` is the grown leader's length, which is what normalises the sway
     so a sapling and a seventeen-metre spruce both pivot from the ground up
     rather than sharing one absolute travel. Every closure here has the same
     text, so all twelve variants still share one compiled program and differ
     only in the uniform's value.

     `sheen: 1` puts the ground's own crystalline response on the snow the
     branches are carrying — the loaves and drifts are painted in the same
     glacier as the hill. The luminance mask alone is not enough to keep it
     off the wood: dead larch timber is nearly as pale as the drifts, and a
     glossy dead tree is a plastic one. `surfaceOwn` already knows which
     vertices are snow (0) and which belong to the tree itself (1), so it is
     routed into the shading's per-vertex sheen carve-out — written after
     the shared default because shading.apply injects its own line directly
     behind the `project_vertex` include this replacement preserves. */
  const neutralTreeTex = new THREE.DataTexture(
    new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat,
  );
  neutralTreeTex.needsUpdate = true;

  const texLoader = new THREE.TextureLoader();
  /* Photographs, so sRGB, and the loader has to be told: read as linear
     (which is what an unlabelled texture is) a photograph arrives with its
     gamma curve baked into its contrast — mid-tones twice as bright as they
     are, and every crevice and grain crushed towards one flat grey. That is
     what the bark and the stone looked like, and the gains beside each
     fetch below were tuned to compensate. They now put the mean back where
     the old decode had it, so the only thing that changes is the contrast:
     bark that is bark, stone that is stone. Anisotropy because every one of
     these is seen at a grazing angle up a trunk or across a face. */
  const photoPlate = (target) => (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    target.value = t;
  };
  const barkTex = { value: neutralTreeTex };
  texLoader.load(
    new URL('../assets/textures/tree/weathered-tree-bark.jpg', import.meta.url).href,
    photoPlate(barkTex),
  );
  /* The slate and the planks are the huts' plates as well (and the slate the
     gondola's), so these two come through the shared cache and are decoded
     and uploaded once for the whole mountain; `sharedTexture` applies the
     same three settings `photoPlate` does. */
  const rockTex = { value: neutralTreeTex };
  sharedTexture(THREE,
    new URL('../assets/textures/rock/rock-slate.jpg', import.meta.url).href,
    photoPlate(rockTex));
  const woodPlanksTex = { value: neutralTreeTex };
  sharedTexture(THREE,
    new URL('../assets/textures/huts/alpine-wood-planks.jpg', import.meta.url).href,
    photoPlate(woodPlanksTex));

  const treeMat = (height) => {
    const m = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: false });
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, air, {
        uSwayHeight: { value: height },
        uBarkTex: barkTex,
      });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>${OWN_DECL}${AIR_DECL}
        varying vec3 vTreeWorldPos;
        varying vec3 vTreeNormal;`)
        .replace('#include <color_vertex>', OWN_MIX)
        .replace('#include <begin_vertex>', SWAY)
        .replace('#include <project_vertex>', `#include <project_vertex>
        #ifdef USE_INSTANCING
          vTreeWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
          vTreeNormal = inverseTransformDirection(transformedNormal, viewMatrix);
        #else
          vTreeWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vTreeNormal = inverseTransformDirection(transformedNormal, viewMatrix);
        #endif
        vN64Sheen = 1.0 - surfaceOwn;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
        varying vec3 vTreeWorldPos;
        varying vec3 vTreeNormal;
        uniform sampler2D uBarkTex;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
        /* Triplanar bark over the tree's own timber. The gain is the plate's
           linear mean inverted, so the texture shapes the colour without
           moving its level — see the loader note. */
        float treeOwn = 1.0 - vN64Sheen;
        if (treeOwn > 0.05) {
          vec3 nAbs = abs(vTreeNormal);
          vec4 barkX = texture2D(uBarkTex, vTreeWorldPos.yz * 0.35);
          vec4 barkY = texture2D(uBarkTex, vTreeWorldPos.xz * 0.35);
          vec4 barkZ = texture2D(uBarkTex, vTreeWorldPos.xy * 0.35);
          vec3 barkColor = (barkX.rgb * nAbs.x + barkY.rgb * nAbs.y + barkZ.rgb * nAbs.z) / max(0.001, nAbs.x + nAbs.y + nAbs.z);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * barkColor * 4.75, 0.75 * treeOwn);
        }`);
    };
    return shading.apply(m, { streamFade: true, cameraFade: true, sheen: 1, fogPull: FOG_PULL_TREE });
  };

  /* Low vegetation shares one wind program and organic botanical textures */
  const floraSnow = new THREE.Color(SNOW);
  const floraSnowColour = `vec3(${floraSnow.r.toFixed(4)}, ${floraSnow.g.toFixed(4)}, ${floraSnow.b.toFixed(4)})`;
  /* `fadeFar` [start, end] dissolves the material out by distance from the
     camera — the trackside flora's, which is only ever drawn for the nearest
     rings of bands (see `DECOR_RINGS`): a hashed discard, the same kind the
     stream edge uses, finished well inside the nearest ring that can stop
     being drawn, so the cut is never seen. */
  const floraMat = (fadeFar = null) => {
    const m = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: false });
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, air, {
        uSwayHeight: { value: 1.2 },
        uBarkTex: barkTex,
      });
      if (fadeFar) {
        shader.fragmentShader = shader.fragmentShader.replace('#include <clipping_planes_fragment>', `
        {
          float floraFar = distance(vFloraWorldPos.xz, cameraPosition.xz);
          float floraGone = smoothstep(${fadeFar[0].toFixed(1)}, ${fadeFar[1].toFixed(1)}, floraFar);
          if (floraGone > 0.0 && fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453) < floraGone) discard;
        }
        #include <clipping_planes_fragment>`);
      }
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>${OWN_DECL}${AIR_DECL}
        varying vec3 vFloraWorldPos;
        varying vec3 vFloraNormal;
        varying float vFloraOwn;`)
        .replace('#include <color_vertex>', OWN_MIX)
        .replace('#include <begin_vertex>', SWAY)
        .replace('#include <project_vertex>', `#include <project_vertex>
        #ifdef USE_INSTANCING
          ${fadeFar ? `if (distance((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz, cameraPosition.xz) >= ${(fadeFar[1] + 2.5).toFixed(1)}) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);` : ''}
          vFloraWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
          vFloraNormal = inverseTransformDirection(transformedNormal, viewMatrix);
        #else
          vFloraWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vFloraNormal = inverseTransformDirection(transformedNormal, viewMatrix);
        #endif
        vFloraOwn = surfaceOwn;
        // Whatever can hold snow takes the snow response: see the fragment.
        vN64Sheen = max(1.0 - surfaceOwn, smoothstep(0.15, 0.55, vFloraNormal.y));`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
        varying vec3 vFloraWorldPos;
        varying vec3 vFloraNormal;
        varying float vFloraOwn;
        uniform sampler2D uBarkTex;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
        float floraOwn = vFloraOwn;
        if (floraOwn > 0.05) {
          /* Projected three ways and blended by the normal. Taken down the
             world's z alone, the bark smeared into long stripes across
             every top face, and a juniper cushion wore camouflage. At this
             scale its crevices read as needles and twig bark alike. */
          vec3 floraW = abs(normalize(vFloraNormal));
          floraW /= floraW.x + floraW.y + floraW.z;
          vec3 twigSample = texture2D(uBarkTex, vFloraWorldPos.zy * 1.6).rgb * floraW.x
            + texture2D(uBarkTex, vFloraWorldPos.xz * 1.6).rgb * floraW.y
            + texture2D(uBarkTex, vFloraWorldPos.xy * 1.6).rgb * floraW.z;
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * twigSample * 5.0, 0.72 * floraOwn);
          /* THE SNOW ON IT, worked out here rather than modelled. It was a
             second copy of each lobe squashed to a fifth of its height and
             laid on top, which drew a flat white plate whose edge was
             wherever one eighty-face ball happened to cut another: a jagged
             paper outline on every cushion near the run. Snow lies on
             whatever faces the sky, so it is the smooth normal that decides,
             broken up by two octaves fixed to the world so the edge wanders
             the way a real one does and stays put as the camera moves. The
             twigs take it along their tops for the same reason. The colour is
             the props' snow, and the shared snow response treats it as snow
             because the vertex stage lets every up-facing face ask. */
          vec3 floraN = normalize(vFloraNormal);
          float floraBreak = n64Noise(vFloraWorldPos.xz * 5.0 + vFloraWorldPos.y * 3.0) * 0.65
            + n64Noise(vFloraWorldPos.zx * 11.0 - vFloraWorldPos.y * 7.0) * 0.35;
          float floraSnow = smoothstep(0.66, 0.9, floraN.y + (floraBreak - 0.5) * 0.45)
            * floraOwn;
          diffuseColor.rgb = mix(diffuseColor.rgb, ${floraSnowColour}, floraSnow);
        }`);
    };
    const out = shading.apply(m, { streamFade: true, cameraFade: true, sheen: 1, fogPull: FOG_PULL_FLORA });
    if (fadeFar) {
      const key = out.customProgramCacheKey();
      out.customProgramCacheKey = () => `${key}|floraFar:${fadeFar.join(',')}`;
    }
    return out;
  };

  /* Textured props keep their baked albedo. Snow collects on their upward
     faces and in the plate's dark recesses, with a broken boundary instead
     of washing every stone and log in pale paint. The existing filtered
     texture supplies the breakup; no new map, noise field or draw is needed.
     Fresh snowfall fills more of the ledges but never a face's underside. */
  const photoMat = (map, snowAmount, fadeFar = null) => {
    const m = new THREE.MeshLambertMaterial({ map });
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { uSnowAmount: { value: snowAmount } });
      // the scrub's dissolve, for the stump that stands in a shrub pool
      if (fadeFar) {
        shader.fragmentShader = shader.fragmentShader.replace('#include <clipping_planes_fragment>', `
        if (${LOD_HASH} < smoothstep(${fadeFar[0].toFixed(1)}, ${fadeFar[1].toFixed(1)},
          length((vN64View * mat3(viewMatrix)).xz))) discard;
        #include <clipping_planes_fragment>`);
      }
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
        uniform float uSnowAmount;
        uniform float uSnowFresh;
        varying float vSnowT;`)
        .replace('#include <project_vertex>', `#include <project_vertex>
        {
          vec3 n64WN = inverseTransformDirection(transformedNormal, viewMatrix);
          float snowExposure = 1.0;
          #ifdef USE_INSTANCING
            ${fadeFar ? `if (distance((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz, cameraPosition.xz) >= ${(fadeFar[1] + 2.5).toFixed(1)}) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);` : ''}
            snowExposure = 0.68 + 0.58 * fract(sin(dot(instanceMatrix[3].xz,
              vec2(0.1271, 0.3117))) * 437.585);
          #endif
          float snowPocket = 0.88 + 0.12 * sin(position.x * 3.1 + position.z * 2.7);
          float n64SnowLoad = mix(uSnowAmount, max(uSnowAmount, 0.92), uSnowFresh);
          vSnowT = clamp(n64SnowLoad * snowExposure * snowPocket, 0.0, 1.0)
            * smoothstep(mix(0.32, 0.16, uSnowFresh), 0.82, n64WN.y);
        }
        vN64Sheen = vSnowT;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
        varying float vSnowT;`)
        .replace('#include <map_fragment>', `#include <map_fragment>
        {
          float n64Lum = dot(diffuseColor.rgb, vec3(0.30, 0.55, 0.15));
          // The hump confines the plate's influence to the snow boundary.
          // Bare vertical stone stays bare, a full snow cap stays solid,
          // and mip filtering naturally smooths its breakup in the distance.
          float n64Pocket = (0.30 - n64Lum) * 0.65;
          float n64Settle = smoothstep(0.12, 0.68, vSnowT
            + n64Pocket * (4.0 * vSnowT * (1.0 - vSnowT)));
          diffuseColor.rgb = mix(diffuseColor.rgb, ${floraSnowColour},
            clamp(n64Settle, 0.0, 0.96));
        }`);
    };
    const out = shading.apply(m, { streamFade: true, cameraFade: true, sheen: 1, fogPull: FOG_PULL_STONE });
    if (fadeFar) {
      const key = out.customProgramCacheKey();
      out.customProgramCacheKey = () => `${key}|photoFar:${fadeFar.join(',')}`;
    }
    return out;
  };

  /* Boulder snow uses the same mask without wind. A separate static program
     keeps the rock faceting still and maps authentic slate/granite textures. */
  const rockMat = () => {
    const m = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: false });
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { uRockTex: rockTex });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>${OWN_DECL}
        varying vec3 vRockWorldPos;
        varying vec3 vRockNormal;`)
        .replace('#include <project_vertex>', `#include <project_vertex>
        #ifdef USE_INSTANCING
          vRockWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
          vRockNormal = inverseTransformDirection(transformedNormal, viewMatrix);
        #else
          vRockWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vRockNormal = inverseTransformDirection(transformedNormal, viewMatrix);
        #endif
        vN64Sheen = 1.0 - surfaceOwn;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
        varying vec3 vRockWorldPos;
        varying vec3 vRockNormal;
        uniform sampler2D uRockTex;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
        float rockOwn = 1.0 - vN64Sheen;
        if (rockOwn > 0.05) {
          vec3 nAbs = abs(vRockNormal);
          vec4 rockX = texture2D(uRockTex, vRockWorldPos.yz * 0.25);
          vec4 rockY = texture2D(uRockTex, vRockWorldPos.xz * 0.25);
          vec4 rockZ = texture2D(uRockTex, vRockWorldPos.xy * 0.25);
          vec3 rockColor = (rockX.rgb * nAbs.x + rockY.rgb * nAbs.y + rockZ.rgb * nAbs.z) / max(0.001, nAbs.x + nAbs.y + nAbs.z);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * rockColor * 7.2, 0.75 * rockOwn);
        }`);
    };
    return shading.apply(m, { streamFade: true, cameraFade: true, sheen: 1, fogPull: FOG_PULL_STONE });
  };

  /* The race panels: lit like everything else (a flag at dusk is a dusk
     flag), coloured by the instance, and the fabric moving in the same wind
     as the forest. The ripple runs across the panel from the poles, which
     hold it, and grows with the weather's wind; the poles, collars and caps
     carry a flutter weight of zero and never move. The race colour reaches
     only as far as `surfaceOwn` lets it: the hinges and the snow at the
     poles' feet keep their own, the printed field takes half. */
  const gateMat = (() => {
    const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, air);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>${OWN_DECL}
        attribute float aFlutter;
        uniform float uAirTime;
        uniform float uFlagPhase;
        uniform vec2 uAirWind;`)
        .replace('#include <color_vertex>', OWN_MIX)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
        if (aFlutter > 0.0) {
          float n64Ph = 0.0;
          #ifdef USE_INSTANCING
            n64Ph = fract(dot(instanceMatrix[3].xz, vec2(0.0713, 0.0417))) * 6.2832;
          #endif
          float n64Wind = min(length(uAirWind), 18.0);
          float n64Ripple = sin(uFlagPhase - transformed.x * 7.5 + n64Ph) * 0.65
            + sin(uAirTime * 9.7 - transformed.x * 15.0 + n64Ph * 1.7) * 0.35;
          transformed.z += aFlutter * n64Ripple * (0.022 + n64Wind * 0.0045);
        }`);
    };
    return shading.apply(m, { streamFade: true });
  })();

  /* The sapling cards. Lambert over the photographed atlas, cut out by its
     alpha with alpha-to-coverage on the multisampled world target, so the
     needles' soft edges resolve instead of stair-stepping.

     COVERAGE HAS TO SURVIVE THE MIP CHAIN. A needle is a fraction of a texel
     wide at any distance worth drawing a sapling from, and averaging alpha
     down the mips takes it under the cutout a level or two in: the crowns
     thinned to a scatter of dashes by fifty metres. The alpha is lifted by
     how far down the chain the fetch landed, which keeps a distant sapling as
     dense as a near one (the technique from Golus's "Anti-aliased Alpha
     Test").

     Everything else is borrowed from the trees: the back-face normal flip is
     undone because the baked canopy normals are right from either side, the
     crowns sway in the forest's wind, and a storm settles snow on every
     up-facing part of the crown by the dial the ground answers to. The
     sway is measured against each sapling's own height (`spec.H`, which is
     what its card stands in the model's metres), so one material per kind,
     all on the one compiled program, as the forest pools do it. */
  const saplingMat = (atlas) => {
    const m = new THREE.MeshLambertMaterial({
      map: atlas, alphaTest: 0.42, side: THREE.DoubleSide,
    });
    m.alphaToCoverage = true;
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, air);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>${AIR_ATTR_DECL}`)
        .replace('#include <begin_vertex>', SWAY_ATTR);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec2 n64Texel = vMapUv * vec2(1024.0, 2048.0);
          float n64Lod = log2(max(max(length(dFdx(n64Texel)), length(dFdy(n64Texel))), 1.0));
          diffuseColor.a = min(1.0, diffuseColor.a * (1.0 + n64Lod * 0.30));
          float n64Up = dot(normalize(vNormal), viewMatrix[1].xyz);
          float n64Load = smoothstep(0.20, 0.80, n64Up) * uSnowFresh;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.839, 0.890, 0.957), n64Load * 0.45);
        }`)
        .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        normal = normalize( vNormal );
        nonPerturbedNormal = normal;`);
    };
    shading.apply(m, { streamFade: true, cameraFade: true, sheen: 1, fogPull: FOG_PULL_TREE });
    const programKey = m.customProgramCacheKey();
    m.customProgramCacheKey = () => `${programKey}|sapling`;
    return m;
  };

  const castOf = makeCasts(THREE);

  // --- the trees ------------------------------------------------------------
  /* Unit stock.

     Everything the growth emits is one of these, moved, turned and scaled by
     `compose` — which means the *taper* of a piece cannot be chosen where it
     is used, only its length and its girth, because a scale does not change a
     ratio. That is why there is a family of them rather than one cylinder: a
     limb narrowing towards its tip and a sleeve of needles swelling away from
     the trunk are the same primitive at two ratios, and the ratio has to be
     baked in at construction.

     All of them stand on the origin pointing at +Y with a bottom radius of
     one — so a scale of `[r, len, r]` is read directly as a radius and a
     length — and all are open-ended, because nothing on a tree or a rock is
     ever seen from inside.

     Instancing makes denser stock particularly valuable here: each smoother
     leader, branch and snow load is stored once per grown variant and reused
     across the whole forest. Fine twigs stay lighter than foreground trunks,
     but even they now have enough sides to remain round in a moving shadow. */
  const sides = PROPS.trees.sides;
  const radial = Math.max(12, sides * 2);
  const hull = (ratio, n) => {
    const g = new THREE.CylinderGeometry(ratio, 1, 1, n, 1, true);
    g.translate(0, 0.5, 0);
    return g;
  };
  const spike = (n) => {
    const g = new THREE.ConeGeometry(1, 1, n, 1, true);
    g.translate(0, 0.5, 0);
    return g;
  };
  const geos = {
    bole: hull(0.74, radial + 4),       // a length of leader
    flare: hull(0.45, radial + 6),      // where it meets the ground
    limb: hull(0.5, radial - 2),        // a length of branch
    twig: hull(0.55, Math.max(8, sides + 2)),
    wand: hull(0.55, 6),                // a willow stem, in two of these
    swell: hull(1.5, radial - 2),       // needles widening away from the trunk
    frond: hull(0.5, radial - 2),       // needles narrowing towards the tip
    sprig: spike(radial - 2),           // and the point they finish in
    crown: spike(radial + 4),           // the spire
    drift: spike(radial + 2),           // snow that has settled to a point
    loaf: hull(0.42, radial),           // and snow lying along a bough
    stone: new THREE.IcosahedronGeometry(1, 1),
    blade: spike(3),
  };

  const treePools = [];
  const shadowPools = [];
  const treeHeights = [];
  // Which variants have no needles, because those are coloured as timber
  // rather than as foliage and the cast has to be told which it is drawing
  const treeBare = [];
  for (let i = 0; i < PROPS.trees.variants; i++) {
    const spec = SPECIES[i % SPECIES.length];
    const height = grownHeight(0x51ed27 + i * 7919, spec);
    treeHeights.push(height);
    treeBare.push(!spec.foliage);
    // Capacity is generous: variants are chosen per tree by hash and the
    // draw is short-circuited by `count`, so an unused pool costs nothing.
    // Nothing is grown yet: every pool stands in as a card tree below.
    const pool = new Pool(THREE, new THREE.BufferGeometry(), treeMat(height),
      Math.ceil((bands * PROPS.treesPerBand + 60) / PROPS.trees.variants) * 3, true);
    /* One integer per streamed ring is the complete shadow-membership
       acceleration structure. It is rebuilt alongside the matrices, when
       those counts are already in hand, and costs no per-tree shadow test. */
    pool.shadowEnds = new Uint16Array(streamSpan + 1);
    pool.aheadEnds = new Uint16Array(ahead + 1);
    pool.behindEnds = new Uint16Array(behind + 1);
    treePools.push(pool);
    shadowPools.push(pool);
    group.add(pool.mesh);
  }

  /* A trunk collides out to a fixed allowance, 0.5 + 0.45 of its scale, which
     the low boughs of most trees hide. A few modelled ones are bare to well
     over a rider's head, and round those the allowance was a hand's breadth
     of air that put riders down. So once the modelled forest lands, each
     variant's drawing is sliced every `RUNG` of its own height, and each tree
     reads the rungs its own vertical scale and bedding put between the snow
     at its foot and a head's height over it — widened by how far its longest
     bough dips into that window on the downhill side of its lean. Where
     nothing there reaches the allowance, the collider is the trunk itself:
     the circle every rung of it holds round the axis, on the narrow side of
     its oval, centred where the leaning trunk crosses the middle of the
     window and shrunk by how far it drifts across it. */
  const RUNG = 0.1;
  const trunkReach = treePools.map(() => null);
  function fitTrunk(t) {
    const [, v, s, sy, oval, lift, x, z, ax, az] = t.fit;
    const allowance = 0.5 + s * 0.45;
    t.x = x;
    t.z = z;
    t.r = allowance;
    const rungs = trunkReach[v];
    if (!rungs) return;
    const squash = Math.abs(oval);
    const slant = Math.hypot(ax, az);
    const dip = rungs.widest * s * (1 + squash) * slant;
    const lo = Math.max(0, Math.floor((lift - dip) / sy / RUNG));
    const hi = Math.ceil((lift + 2.1 + dip) / sy / RUNG);
    if (hi >= rungs.wide.length) return;
    let wide = 0;
    for (let k = lo; k <= hi; k++) wide = Math.max(wide, rungs.wide[k]);
    if (wide * s * (1 + squash) >= allowance) return;
    let inner = Infinity;
    const from = Math.floor(lift / sy / RUNG);
    const to = Math.ceil((lift + 2.1) / sy / RUNG);
    for (let k = from; k <= to; k++) inner = Math.min(inner, rungs.inner[k]);
    if (!(inner < Infinity)) return;
    const mid = lift + 1.05;
    t.x = x + ax * mid;
    t.z = z + az * mid;
    t.r = Math.min(allowance, Math.max(0.25, inner * s * (1 - squash) - 1.05 * slant));
  }
  /* At every rung up to ten metres of a variant's own height: the farthest
     its drawing reaches from the axis, and the circle round the axis it
     holds (the nearest any slice edge comes to it). */
  function reachByRung(geometry) {
    const p = geometry.attributes.position;
    const index = geometry.index;
    const n = index ? index.count : p.count;
    const count = Math.round(10 / RUNG) + 1;
    const wide = new Float32Array(count);
    const inner = new Float32Array(count).fill(Infinity);
    const cut = [0, 0, 0, 0];
    let widest = 0;
    for (let t = 0; t < n; t += 3) {
      const ids = [0, 1, 2].map((e) => (index ? index.getX(t + e) : t + e));
      const ys = ids.map((i) => p.getY(i));
      const from = Math.max(0, Math.ceil(Math.min(...ys) / RUNG));
      const to = Math.min(count - 1, Math.floor(Math.max(...ys) / RUNG));
      for (let k = from; k <= to; k++) {
        const h = k * RUNG;
        let m = 0;
        for (let e = 0; e < 3 && m < 4; e++) {
          const a = ids[e];
          const c = ids[(e + 1) % 3];
          const ya = ys[e];
          const yc = ys[(e + 1) % 3];
          if ((ya - h) * (yc - h) > 0 || ya === yc) continue;
          const f = (h - ya) / (yc - ya);
          cut[m++] = p.getX(a) + (p.getX(c) - p.getX(a)) * f;
          cut[m++] = p.getZ(a) + (p.getZ(c) - p.getZ(a)) * f;
        }
        if (m < 4) continue;
        const [ux, uz, vx, vz] = cut;
        wide[k] = Math.max(wide[k], Math.hypot(ux, uz), Math.hypot(vx, vz));
        const dx = vx - ux;
        const dz = vz - uz;
        const along = Math.min(1, Math.max(0, -(ux * dx + uz * dz) / (dx * dx + dz * dz || 1)));
        inner[k] = Math.min(inner[k], Math.hypot(ux + dx * along, uz + dz * along));
      }
    }
    for (let k = 0; k < count; k++) widest = Math.max(widest, wide[k]);
    return { wide, inner, widest };
  }

  /* The model upgrader — the rocks and the deadwood take it below. The
     trees no longer do: every species is a card tree now. */
  const upgrader = createModelUpgrader(THREE);

  /* THE CARD MATERIAL, for the needled species and the bare ones alike.
     A sibling of `treeMat` — same wind, same instance-cast tinting through
     `surfaceOwn`, same shared shading — plus the atlas itself and a cutout,
     so the depth pass needs its own material or every card would cast a
     rectangle. Four things on top of that, all of them about a card being
     a picture of foliage rather than foliage:

     THE BACK OF A CARD IS NOT THE BACK OF A TREE. Three flips a double-sided
     material's normal on its back faces, so a card seen from behind was lit
     by a normal pointing into the ground and went black — half of every
     tree, from most angles. The baked normals point out of the canopy and
     are right from either side, so the flip is undone.

     NEEDLES LEAK LIGHT. A sprig is a few millimetres of green, and the sun
     comes through it: a wrap that carries the terminator a little past
     ninety degrees, and a lobe for the sun seen through the card from
     behind, which is the rim glow a conifer wears against a low sun. Both
     pay the real shadow test — the shared shading's recovered shadow is
     not in scope here, and a term that lit shaded needles would put a glow
     in every tree's own shade — but only on needle fragments, and only
     while the sun is where either term can do anything.

     THE WEATHER LOADS THE BRANCHES. The frost cards are baked; this is the
     storm's own snow settling on every up-facing needle by the dial the
     ground already answers to, so a whiteout leaves the forest white.

     AND THE FOOT OF THE TREE IS SOLID SNOW. The well `spruce.js` builds is
     owned by nobody — below zero, which the shared mix clamps and this
     material reads as "opaque, and the vertex colour is the whole answer",
     because the atlas has no opaque white texel to give it.

     `opts.frost` is the bare larch's snow: drawn a shade bluer than grey
     into an atlas that is otherwise luminance, and turned back into the
     prop snow colour per texel here. */
  /* The coloured bough atlas uses black outside the foliage. Derive the
     same coverage in both passes, including filtered edges and distant mips.
     Not across the bark strip at the atlas's left edge, which fills its cell
     with no background at all: keyed like the boughs, the quarter of it
     darker than the cutout — every crevice — went straight through the
     trunk, and the snow behind showed through a tree in lace. */
  const boughCoverage = `
    if (vMapUv.x > ${SPRUCE_LAYOUT.bark.u1.toFixed(3)})
      diffuseColor.a *= smoothstep(0.006, 0.065,
        max(sampledDiffuseColor.r, max(sampledDiffuseColor.g, sampledDiffuseColor.b)));`;
  /* …and what the eye sees of it, which the depth map's hard cut would draw
     as stair-steps outlined in black. The keyed brightness is left as a ramp,
     so that where it crosses the cutout can be spread over the one pixel it
     crosses in; and a texel filtered against the background is still a
     needle, so it is no darker than the dark ones are. */
  const boughEdge = `
    if (vMapUv.x > ${SPRUCE_LAYOUT.bark.u1.toFixed(3)}) {
      float n64Key = max(sampledDiffuseColor.r, max(sampledDiffuseColor.g, sampledDiffuseColor.b));
      diffuseColor.a *= min(1.0, n64Key / 0.06);
      sampledDiffuseColor.rgb *= max(1.0, 0.045 / max(n64Key, 0.004));
    }`;
  const boughStep = `
    diffuseColor.a = clamp((diffuseColor.a - alphaTest) / max(fwidth(diffuseColor.a), 0.02) + 0.5, 0.0, 1.0);
    if (diffuseColor.a < 0.05) discard;`;
  /* The modelled forest's atlas carries its own coverage in alpha, so its
     needles keep the dark they are photographed with. Two things the plain
     lookup would get wrong. A bough lying on its card (the upper row of each
     half, see `trees.py`) has snow on its top only: from underneath it is the
     green twin, in the shade of itself. And every mip averages a bough with
     the sky round it, so the cutout ate the far trees' edges until they were
     sticks: the coverage is raised by as much as each level loses. */
  const BOUGH_MAP = `
    vec2 n64BoughUv = vMapUv;
    float n64Under = 1.0;
    if (!gl_FrontFacing && vMapUv.x > ${SPRUCE_LAYOUT.bark.u1.toFixed(3)} && fract(vMapUv.y * 2.0) > 0.5) {
      n64Under = 0.6;
      if (vMapUv.y < 0.5) n64BoughUv.y += 0.5;
    }
    vec4 sampledDiffuseColor = texture2D(map, n64BoughUv);
    {
      vec2 n64Px = fwidth(vMapUv) * ${BOUGH_ATLAS_PX.toFixed(1)};
      sampledDiffuseColor.a *= 1.0 + 0.2 * max(0.0, log2(max(n64Px.x, n64Px.y)));
    }
    diffuseColor *= sampledDiffuseColor;`;
  /* THE SNOW LIGHTS THE FOREST FROM BELOW. A crown stands over a field that
     throws back nine tenths of the sun, and that is most of what reaches its
     undersides and its shaded side: without it they were black cut-outs on a
     white hill. The hemisphere light's ground half is the sky's share only.
     The far cards take it too, or the forest would change tone where one
     hands over to the other. */
  const SNOW_BOUNCE = `if (uSunLevel > 0.02) {
          float n64Bounce = 0.62 - 0.38 * dot(normal, viewMatrix[1].xyz);
          #ifdef N64_SUN_VIS
            n64Bounce *= 0.35 + 0.65 * n64SunVis;
          #endif
          reflectedLight.indirectDiffuse += diffuseColor.rgb * uSunTint
            * (uSunLevel * n64Bounce * 0.6 * RECIPROCAL_PI);
        }`;
  const spruceMat = (atlas, opts = {}) => {
    const m = new THREE.MeshLambertMaterial({
      map: atlas,
      vertexColors: true,
      alphaTest: opts.alphaTest === undefined ? 0.36 : opts.alphaTest,
      side: THREE.DoubleSide,
    });
    m.alphaToCoverage = true;
    const frost = opts.frost === true;
    const lod = opts.lod === true;
    const cut = opts.cut === true;
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, air);
      if (lod) {
        // the far forest takes over from here — see TREE_RINGS
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>
          varying float vLodFar;`)
          .replace('#include <project_vertex>', `#include <project_vertex>
          vLodFar = distance((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz, cameraPosition.xz);
          // Every vertex uses the instance's foot: beyond the completed
          // crossfade all fragments would be discarded. Clip the tree before
          // rasterization instead; its separate shadow material is unchanged.
          if (vLodFar >= ${TREE_LOD[1].toFixed(1)}) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>
          varying float vLodFar;`)
          .replace('#include <clipping_planes_fragment>', `
          if (${LOD_HASH} < smoothstep(${TREE_LOD[0].toFixed(1)}, ${TREE_LOD[1].toFixed(1)}, vLodFar)) discard;
          #include <clipping_planes_fragment>`);
      }
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>${OWN_DECL}${AIR_ATTR_DECL}`)
        .replace('#include <color_vertex>', `#include <color_vertex>
        #if defined( USE_COLOR ) && defined( USE_INSTANCING_COLOR )
          vColor.rgb = mix( color, vColor.rgb, clamp( surfaceOwn, 0.0, 1.0 ) );
        #endif`)
        .replace('#include <begin_vertex>', SWAY_ATTR)
        .replace('#include <project_vertex>', `#include <project_vertex>
        vN64Sheen = 1.0 - clamp( surfaceOwn, 0.0, 1.0 );`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <map_fragment>', `${cut ? BOUGH_MAP : '#include <map_fragment>'}
        ${opts.colored && !cut ? boughEdge : ''}
        float n64FrostTexel = ${frost
    ? 'smoothstep(1.06, 1.16, diffuseColor.b / max(diffuseColor.r, 0.02))'
    : '0.0'};`)
        .replace('#include <alphamap_fragment>', `
        ${opts.colored ? `
        // Preserve the atlas's needle colour; the instance still supplies
        // canopy occlusion and a restrained variation in stand brightness.
        if (vN64Sheen < 0.5) {
          float canopyLight = clamp(max(vColor.r, max(vColor.g, vColor.b)) * 5.5, 0.55, 1.2);
          diffuseColor.rgb = sampledDiffuseColor.rgb * canopyLight * ${cut ? 'vec3(1.55, 1.6, 1.4) * n64Under' : 'vec3(1.22, 1.52, 1.22)'};
        }` : ''}
        /* The sprig cells store needle luminance, not colour: the cast on
           the instance is the colour. Lift them back to needle brightness;
           frost (sheen 1) and bark (sheen ~0.65) keep the map's own level.
           Written as 1 − smoothstep(lo, hi, x): smoothstep with its edges
           reversed is undefined by the GLSL spec — most drivers guess the
           intent, the ones that don't draw garbage. */
        float n64Needle = 1.0 - smoothstep(0.05, 0.5, vN64Sheen);
        diffuseColor.rgb *= mix(1.0, ${opts.colored ? '1.0' : '1.85'}, n64Needle);
        {
          float n64NeedleUp = dot(normalize(vNormal), viewMatrix[1].xyz);
          float n64Load = smoothstep(0.15, 0.75, n64NeedleUp) * (0.22 + 0.78 * uSnowFresh) * n64Needle;
          /* Rime sits on the needles, not in the gaps between them. Laid on
             evenly it was a coat of flat grey paint, and the stone pines'
             broad brushes wore it as blotches. */
          float n64Tip = smoothstep(0.35, 1.0, dot(sampledDiffuseColor.rgb, vec3(4.0, 5.0, 4.0)));
          diffuseColor.rgb = mix(diffuseColor.rgb * mix(1.0, 0.62 + 0.55 * n64Tip, n64Needle),
            vec3(0.839, 0.890, 0.957), n64Load * ${cut ? '0.25' : '0.6'} * n64Tip * n64Tip);
        }
        ${cut ? `
        // the snow's own form, and the shade of the boughs above it
        float n64SnowShade = sampledDiffuseColor.g * mix(1.0, vColor.g / 0.890, 0.7);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.839, 0.890, 0.957) * 1.25 * n64SnowShade, n64FrostTexel);`
    : 'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.839, 0.890, 0.957) * 1.15, n64FrostTexel);'}
        #include <alphamap_fragment>`)
        .replace('#include <alphatest_fragment>', opts.colored ? boughStep : '#include <alphatest_fragment>')
        .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        normal = normalize( vNormal );
        nonPerturbedNormal = normal;`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        ${SNOW_BOUNCE}
        if (n64Needle > 0.01 && uSunLevel > 0.02) {
          vec3 n64V = normalize(-vN64View);
          float n64NL = dot(normal, uSunView);
          float n64Wrap = clamp((n64NL + 0.55) / 1.55, 0.0, 1.0) - clamp(n64NL, 0.0, 1.0);
          float n64Through = clamp(-dot(uSunView, n64V), 0.0, 1.0);
          n64Through *= n64Through;
          n64Through *= n64Through;
          float n64Leak = n64Wrap * 0.35 + n64Through * 0.55;
          if (n64Leak > 0.01) {
            float n64Lit = 1.0;
            #if defined( USE_SHADOWMAP ) && ( NUM_DIR_LIGHT_SHADOWS > 0 )
              n64Lit = getShadow( directionalShadowMap[ 0 ],
                directionalLightShadows[ 0 ].shadowMapSize,
                directionalLightShadows[ 0 ].shadowIntensity,
                directionalLightShadows[ 0 ].shadowBias,
                directionalLightShadows[ 0 ].shadowRadius,
                vDirectionalShadowCoord[ 0 ] );
            #endif
            /* The depth map is only one of the three things that take the
               sun off a crown. A backlit spruce standing in the wall's
               evening shadow, or under a cloud, glowed as if the sun were
               on it — at low sun, which is exactly when the leak is
               strongest and the wall's shadow longest. The shade patch
               publishes the horizon and cloud terms it applied; the leak
               takes them too. */
            #ifdef N64_SUN_VIS
              n64Lit *= n64SunVis;
            #endif
            // What has been through a needle comes out yellower than it went
            // in, and a crown's own shade is thin where its edge is.
            vec3 n64Leaf = diffuseColor.rgb * mix(vec3(1.0), vec3(2.7, 2.3, 0.95), n64Through);
            reflectedLight.directDiffuse += n64Leaf * uSunTint
              * (uSunLevel * n64Lit * n64Leak * n64Needle * RECIPROCAL_PI);
          }
        }`);
    };
    shading.apply(m, { streamFade: true, cameraFade: true, sheen: 1, fogPull: FOG_PULL_TREE });
    const programKey = m.customProgramCacheKey();
    m.customProgramCacheKey = () => `${programKey}|bough:${!!opts.colored}|frost:${frost}|lod:${lod}|cut:${cut}`;
    return m;
  };

  /* The far forest's cards (see TREE_RINGS): the impostor photograph, lit by
     the scene, brightened by the stand's cast the way the near trees' needles
     are, and drawn only where the near trees have dissolved — the vertices of
     every tree still inside the near distance are collapsed to nothing. */
  const impostorMat = (atlas) => {
    const cw = Math.floor(IMPOSTOR_PX[0] / IMPOSTOR_COLS);
    const m = new THREE.MeshLambertMaterial({
      map: atlas, vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide,
    });
    m.alphaToCoverage = true;
    m.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
        attribute vec4 aImpostor;
        varying float vLodFar;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed = vec3(position.x * aImpostor.x, mix(aImpostor.y, aImpostor.z, position.y), position.z * aImpostor.x);
        #ifdef USE_MAP
        {
          float n64Cw = ${cw.toFixed(1)};
          float n64Pw = ${IMPOSTOR_PX[0].toFixed(1)};
          vMapUv.x = mix((aImpostor.w * n64Cw + 0.5) / n64Pw, ((aImpostor.w + 1.0) * n64Cw - 0.5) / n64Pw, uv.x);
        }
        #endif`)
        .replace('#include <project_vertex>', `#include <project_vertex>
        vLodFar = distance((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz, cameraPosition.xz);
        if (vLodFar < ${TREE_LOD[0].toFixed(1)}) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        vN64Sheen = 0.0;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
        varying float vLodFar;`)
        .replace('#include <clipping_planes_fragment>', `
        if (${LOD_HASH} >= smoothstep(${TREE_LOD[0].toFixed(1)}, ${TREE_LOD[1].toFixed(1)}, vLodFar)) discard;
        #include <clipping_planes_fragment>`)
        .replace('#include <alphamap_fragment>', `
        {
          float canopyLight = clamp(max(vColor.r, max(vColor.g, vColor.b)) * 5.5, 0.55, 1.2) * 1.35;
          float snowTexel = smoothstep(0.55, 0.8, dot(sampledDiffuseColor.rgb, vec3(0.3333)));
          diffuseColor.rgb = sampledDiffuseColor.rgb * mix(canopyLight, 1.0, snowTexel);
        }
        #include <alphamap_fragment>`)
        .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        normal = normalize( vNormal );
        nonPerturbedNormal = normal;`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        ${SNOW_BOUNCE}`);
    };
    shading.apply(m, { streamFade: true, cameraFade: false, sheen: 0, fogPull: FOG_PULL_TREE });
    const key = m.customProgramCacheKey();
    m.customProgramCacheKey = () => `${key}|impostor`;
    return m;
  };

  const spruceDepth = (atlas, alphaTest, colored = false) => {
    const m = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking, map: atlas, alphaTest,
      side: THREE.DoubleSide,
    });
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, air);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>${OWN_DECL}${AIR_ATTR_DECL}`)
        .replace('#include <begin_vertex>', SWAY_ATTR);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>${colored ? boughCoverage : ''}`);
    };
    m.customProgramCacheKey = () => `spruce-depth:${colored}`;
    return m;
  };

  /* Card larches off a drawn atlas — see `createTwigAtlas` — built now,
     because a canvas has nothing to wait for. They are the bare species, and
     for the first moments they stand in for the needled ones too: a tree is
     collided with from the first frame, so one must be drawn there, and
     growing every procedural tree at boot cost eight-tenths of a second for
     a forest the modelled one replaces as soon as it lands (see
     `growConifers` for a connection too slow for that). */
  {
    const twig = createTwigAtlas(THREE);
    const twigMat = spruceMat(twig.texture, { frost: true, alphaTest: 0.22 });
    const twigDepth = spruceDepth(twig.texture, 0.22);
    for (let i = 0; i < treePools.length; i++) {
      const spec = SPECIES[i % SPECIES.length];
      const g = withSwayHeight(THREE,
        weld(THREE, growCardSpruce(THREE, 0x5be77a + i * 4211, spec, treeHeights[i], twig.layout)),
        treeHeights[i]);
      const old = treePools[i].mesh.geometry;
      treePools[i].mesh.geometry = g;
      old.dispose();
      treePools[i].mesh.material = twigMat;
      treePools[i].mesh.customDepthMaterial = twigDepth;
    }
  }

  /* The needled species grown procedurally, as they once all were: the last
     resort if neither the modelled forest nor the card conifers' atlas
     arrives, and the stand-in while the modelled forest is slow to — a
     connection that has not delivered it within `CONIFER_PATIENCE` is one
     the title will not wait for, and a forest of bare larches there reads
     wrong. One variant a task, so the boot is never blocked for the whole
     eight-tenths of a second, and none once a dressed forest has landed. */
  const CONIFER_PATIENCE = 1500;
  let forestDressed = false;
  let coniferNext = -1;
  const growConifers = () => {
    if (coniferNext >= 0) return;
    coniferNext = 0;
    const step = () => {
      while (coniferNext < treePools.length && treeBare[coniferNext]) coniferNext++;
      if (forestDressed || coniferNext >= treePools.length) return;
      const i = coniferNext++;
      const grown = growTree(THREE, 0x51ed27 + i * 7919, SPECIES[i % SPECIES.length], geos);
      const mesh = treePools[i].mesh;
      const old = mesh.geometry;
      mesh.geometry = weld(THREE, grown.geometry);
      old.dispose();
      mesh.material = treeMat(grown.height);
      mesh.customDepthMaterial = undefined;
      setTimeout(step, 0);
    };
    step();
  };
  setTimeout(() => { if (!forestDressed) growConifers(); }, CONIFER_PATIENCE);

  /* The needled species become photo-textured card conifers the moment
     their atlas lands: real fir sprigs on a few dozen instanced cards per
     tree (see spruce.js). This is now the fallback: see below. */
  const cardConifers = () => texLoader.load(
    new URL('../assets/textures/tree/spruce-boughs-v2.png', import.meta.url).href,
    (t) => {
      forestDressed = true;
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
      t.anisotropy = 8;
      const needleMat = spruceMat(t, { colored: true });
      const needleDepth = spruceDepth(t, 0.36, true);
      for (let i = 0; i < treePools.length; i++) {
        if (treeBare[i]) continue;
        const spec = SPECIES[i % SPECIES.length];
        const g = withSwayHeight(THREE,
          weld(THREE, growCardSpruce(THREE, 0x3ac1f7 + i * 6367, spec, treeHeights[i])),
          treeHeights[i]);
        const old = treePools[i].mesh.geometry;
        treePools[i].mesh.geometry = g;
        old.dispose();
        treePools[i].mesh.material = needleMat;
        treePools[i].mesh.customDepthMaterial = needleDepth;
      }
    },
    undefined,
    growConifers,
  );

  /* THE ALPINE FOREST, AS MODELLED.

     Every card tree above was one spruce in different proportions: the same
     two sprigs on the same whorls, so a "stone pine" and a "silver fir" were
     told apart by their height. The forest is now four species, built in
     Blender by `tools/blender/trees.py` the way each grows above 1500 m —
     the narrow Norway spruce with its hanging curtains, the silver fir in
     level tiers, the Swiss stone pine as a dense rounded column of brushes,
     the larch bare for the winter — and dressed in sprigs modelled needle by
     needle and photographed into `alpine-sprigs.webp` (`tools/blender/
     sprigs.py`). One tree per slot of SPECIES, each slot standing in for
     the real tree its name was reaching for.

     The file keeps to the card trees' contract, so nothing else changes:
     every pool keeps its grown height (the tree is scaled to it, about its
     own foot on the trunk axis, never re-centred), the atlas keeps bark left
     of the keyed foliage and the snow twins half an atlas down, and the
     corners carry what `spruceMat` reads — canopy normals, occlusion as
     colour (baked in Blender by casting rays through the finished crown),
     and `surfaceOwn` (needles 1, snow 0, bark 0.35). Snow-loaded cards take
     the prop snow colour, as the frost boughs always have.

     Both files or neither: until both arrive the forest is whatever stood
     before, and if either fails it becomes the card conifers above. */
  let forestLod = false;
  let farForest = null;
  let farAttr = null;
  let speciesImpostor = null;
  let farAheadEnd = 0;
  function copyTreeSlices(p, fromIdx, toIdx, dstMat, dstCol, dstImp, impTuple, writeIdx, cap) {
    const avail = toIdx - fromIdx;
    const count = Math.min(avail, cap - writeIdx);
    if (count <= 0) return writeIdx;
    const srcMat = p.mesh.instanceMatrix.array;
    const srcCol = p.mesh.instanceColor.array;
    dstMat.set(srcMat.subarray(fromIdx * 16, (fromIdx + count) * 16), writeIdx * 16);
    dstCol.set(srcCol.subarray(fromIdx * 3, (fromIdx + count) * 3), writeIdx * 3);
    const a = impTuple[0], b = impTuple[1], c = impTuple[2], d = impTuple[3];
    for (let k = 0; k < count; k++) {
      const o = (writeIdx + k) * 4;
      dstImp[o] = a; dstImp[o + 1] = b; dstImp[o + 2] = c; dstImp[o + 3] = d;
    }
    return writeIdx + count;
  }
  function fillFarForest() {
    if (!farForest || !speciesImpostor) return;
    let n = 0;
    const dstMat = farForest.instanceMatrix.array;
    const dstCol = farForest.instanceColor.array;
    const dstImp = farAttr.array;
    const cap = farForest.instanceMatrix.count;
    const ring2 = Math.min(2, nearAheadRings);
    for (let i = 0; i < treePools.length; i++) {
      const p = treePools[i], imp = speciesImpostor[i];
      if (nearAheadRings > 2) {
        n = copyTreeSlices(p, p.aheadEnds[ring2], p.aheadEnds[nearAheadRings], dstMat, dstCol, dstImp, imp, n, cap);
      }
      if (p.n > p.behindEnds[behind]) {
        n = copyTreeSlices(p, p.behindEnds[behind], p.n, dstMat, dstCol, dstImp, imp, n, cap);
      }
    }
    farAheadEnd = n;
    const behind2 = Math.min(2, behind);
    if (behind > 2) {
      for (let i = 0; i < treePools.length; i++) {
        const p = treePools[i], imp = speciesImpostor[i];
        n = copyTreeSlices(p, p.behindEnds[behind2], p.behindEnds[behind], dstMat, dstCol, dstImp, imp, n, cap);
      }
    }
    farForest.count = n;
    if (n > 0) {
      farForest.instanceMatrix.clearUpdateRanges();
      farForest.instanceMatrix.addUpdateRange(0, n * 16);
      farForest.instanceMatrix.needsUpdate = true;
      farForest.instanceColor.clearUpdateRanges();
      farForest.instanceColor.addUpdateRange(0, n * 3);
      farForest.instanceColor.needsUpdate = true;
      farAttr.clearUpdateRanges();
      farAttr.addUpdateRange(0, n * 4);
      farAttr.needsUpdate = true;
    }
  }
  const adoptAlpineForest = (atlas, nodes, impostors) => {
    // Every pool's tree is built before any is swapped: a file missing one
    // species leaves the whole forest as it was rather than half of it.
    const built = treePools.map((pool, i) => {
      const node = alpineNode(nodes, i);
      if (!node) throw new Error('alpine-trees.glb: no tree for ' + SPECIES[i % SPECIES.length].name);
      return alpineTreeGeometry(THREE, node, treeHeights[i]);
    });
    forestDressed = true;
    atlas.colorSpace = THREE.SRGBColorSpace;
    atlas.wrapS = atlas.wrapT = THREE.ClampToEdgeWrapping;
    atlas.anisotropy = 8;
    const lodOn = !!impostors;
    const bareMat = spruceMat(atlas, { colored: true, frost: true, alphaTest: 0.3, lod: lodOn, cut: true });
    const needleMat = spruceMat(atlas, { colored: true, frost: true, alphaTest: 0.45, lod: lodOn, cut: true });
    const bareDepth = spruceDepth(atlas, 0.3);
    const needleDepth = spruceDepth(atlas, 0.45);
    built.forEach((g, i) => {
      const mesh = treePools[i].mesh;
      const old = mesh.geometry;
      mesh.geometry = g;
      old.dispose();
      mesh.material = treeBare[i] ? bareMat : needleMat;
      mesh.customDepthMaterial = treeBare[i] ? bareDepth : needleDepth;
      trunkReach[i] = reachByRung(g);
    });
    refit();
    if (!impostors) return;
    impostors.colorSpace = THREE.SRGBColorSpace;
    impostors.wrapS = impostors.wrapT = THREE.ClampToEdgeWrapping;
    impostors.anisotropy = 4;
    speciesImpostor = treePools.map((_, i) => {
      const node = alpineNode(nodes, i);
      const [col, R, bottom, top] = node.extras.impostor;
      const k = treeHeights[i] / node.extras.height;
      return [R * k, bottom * k, top * k, col];
    });
    const farCapacity = Math.max(1, treePools.reduce((sum, p) => sum + p.capacity, 0));
    const farGeo = sharedImpostorGeometry(THREE);
    farAttr = new THREE.InstancedBufferAttribute(new Float32Array(farCapacity * 4), 4);
    farAttr.setUsage(THREE.DynamicDrawUsage);
    // Keep slot 0 valid for standalone clones before or between rebuilds.
    farAttr.array.set(speciesImpostor[0], 0);
    farGeo.setAttribute('aImpostor', farAttr);
    farForest = new THREE.InstancedMesh(farGeo, impostorMat(impostors), farCapacity);
    farForest.setColorAt(0, new THREE.Color(0xffffff));
    farForest.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    farForest.instanceColor.setUsage(THREE.DynamicDrawUsage);
    farForest.count = 0;
    farForest.frustumCulled = false;
    farForest.castShadow = false;
    farForest.receiveShadow = false;
    farForest.userData.noShadow = true;
    farForest.name = 'far-forest';
    let farFull = 0;
    farForest.onBeforeRender = function (renderer, scene, camera) {
      farFull = this.count;
      cameraBandWindow(renderer, camera);
      if (cullLast !== Infinity && Math.max(0, Math.min(behind, cullLast - currentBand)) < 3) {
        if (farAheadEnd < this.count) this.count = farAheadEnd;
      }
    };
    farForest.onAfterRender = function () { this.count = farFull; };
    group.add(farForest);
    forestLod = true;
    fillFarForest();
    // The shader still handles the crossfade and any distant holes inside
    // the prefix; fully faded trailing trees need no vertex invocation.
    for (const pool of treePools) {
      bindDistancePrefix(pool.mesh, TREE_LOD[1], (r, c) => frustumCap(pool, nearAheadRings, r, c));
      pool.mesh.count = Math.min(pool.mesh.count, pool.behindEnds[behind]);
    }
  };
  track(Promise.all([
    new Promise((resolve, reject) => texLoader.load(
      new URL('../assets/textures/tree/alpine-sprigs.webp', import.meta.url).href,
      resolve, undefined, reject)),
    fetch(new URL('../assets/models/nature/alpine-trees.glb', import.meta.url).href)
      .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(String(res.status)))))
      .then(parseGlb),
    // the far forest's photographs: optional, without them every tree is drawn whole
    new Promise((resolve) => texLoader.load(
      new URL('../assets/textures/tree/alpine-impostors.webp', import.meta.url).href,
      resolve, undefined, () => resolve(null))),
  ]).then(([atlas, nodes, impostors]) => adoptAlpineForest(atlas, nodes, impostors))
    .catch((err) => {
      console.warn('Alpen: keeping the card conifers —', err);
      cardConifers();
    }));

  // The trackside flora: until (or unless) the file arrives, there is none.
  track(fetch(new URL('../assets/models/nature/alpine-flora.glb', import.meta.url).href)
    .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(String(res.status)))))
    .then(parseGlb)
    .then((nodes) => {
      const built = FLORA_PLANTS.map((name) => {
        const node = nodes['flora_' + name];
        if (!node) throw new Error('alpine-flora.glb: no ' + name);
        return floraGeometry(THREE, node);
      });
      built.forEach((g, i) => {
        const mesh = decorPools[i].mesh;
        const old = mesh.geometry;
        mesh.geometry = g;
        old.dispose();
      });
    })
    .catch((err) => console.warn('Alpen: no trackside flora —', err)));

  /* The shadow pass draws only the prefix that can reach its own camera.

     This used to be a fixed three-band prefix. Every forty-metre stream step
     therefore replaced one whole row of casters while some of their long,
     low-sun shadows could still land inside the map. The depth texture was
     rebuilt correctly in the background; the visible result was still a row
     of shadows switching on at once.

     The shadow camera already owns the exact volume that can contribute. Its
     eight world-space corners give a conservative z interval, and `rebuild`
     has precalculated the prefix end for every nearest-first band ring. One
     extra ring is retained around the interval. Thus a ring can enter or
     leave the submitted prefix only while every tree in it is at least forty
     metres outside the shadow volume: membership remains discrete and cheap,
     but its change is provably invisible. The interval is cached once per
     rendered shadow camera, not recomputed for all twelve tree variants. */
  let currentBand = NaN;
  let aheadOf = NaN;           // the band whose successor has been placed early
  const nearAheadRings = Math.min(TREE_RINGS, ahead);
  const frustumCorner = new THREE.Vector3();
  const invProjWorld = new THREE.Matrix4();
  let cullFrame = -1;
  let cullCameraId = -1;
  let cullFirst = -Infinity;
  let cullLast = Infinity;
  function cameraBandWindow(renderer, camera) {
    if (!camera || !Number.isFinite(currentBand)) { cullFirst = -Infinity; cullLast = Infinity; return; }
    const frame = renderer.info.render.frame;
    if (frame === cullFrame && camera.id === cullCameraId) return;
    cullFrame = frame;
    cullCameraId = camera.id;
    invProjWorld.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let sx = -1; sx <= 1; sx += 2) {
      for (let sy = -1; sy <= 1; sy += 2) {
        for (let sz = -1; sz <= 1; sz += 2) {
          frustumCorner.set(sx, sy, sz).applyMatrix4(invProjWorld);
          if (frustumCorner.z < minZ) minZ = frustumCorner.z;
          if (frustumCorner.z > maxZ) maxZ = frustumCorner.z;
        }
      }
    }
    if (!Number.isFinite(minZ) || !Number.isFinite(maxZ)) {
      cullFirst = -Infinity;
      cullLast = Infinity;
      return;
    }
    cullFirst = Math.floor((minZ - 24) / band);
    cullLast = Math.floor((maxZ + 24) / band);
  }
  function frustumCap(pool, maxAheadRing, renderer, camera) {
    cameraBandWindow(renderer, camera);
    if (cullLast === Infinity || !pool.aheadEnds || !pool.behindEnds) return pool.mesh.count;
    const needBehind = Math.max(0, Math.min(behind, cullLast - currentBand));
    if (needBehind === 0) {
      const needAhead = Math.max(0, Math.min(maxAheadRing, currentBand - cullFirst));
      return pool.aheadEnds[needAhead];
    }
    return pool.behindEnds[needBehind];
  }

  const shadowCorner = new THREE.Vector3();
  let shadowFrame = -1;
  let shadowCameraId = -1;
  let shadowAhead = ahead;
  let shadowBehind = behind;

  function casterBands(renderer, shadowCamera) {
    if (!shadowCamera || !Number.isFinite(currentBand)) {
      shadowAhead = ahead;
      shadowBehind = behind;
      return;
    }
    const frame = renderer.info.render.frame;
    if (frame === shadowFrame && shadowCamera.id === shadowCameraId) return;

    shadowFrame = frame;
    shadowCameraId = shadowCamera.id;
    let lo = Infinity;
    let hi = -Infinity;
    for (let x = 0; x < 2; x++) {
      for (let y = 0; y < 2; y++) {
        for (let z = 0; z < 2; z++) {
          shadowCorner.set(
            x ? shadowCamera.right : shadowCamera.left,
            y ? shadowCamera.top : shadowCamera.bottom,
            z ? -shadowCamera.far : -shadowCamera.near,
          ).applyMatrix4(shadowCamera.matrixWorld);
          lo = Math.min(lo, shadowCorner.z);
          hi = Math.max(hi, shadowCorner.z);
        }
      }
    }

    /* Expand by two whole streamed bands, substantially more than the reach of
       the largest grown crown. A band endpoint may then cross this range
       without a branch touching the light frustum on the crossing frame. */
    const first = Math.floor(lo / band) - 2;
    const last = Math.floor(hi / band) + 2;
    shadowAhead = Math.max(0, Math.min(ahead, currentBand - first));
    shadowBehind = Math.max(0, Math.min(behind, last - currentBand));
  }

  function bindShadowPrefix(pool) {
    const mesh = pool.mesh;
    mesh.onBeforeShadow = (renderer, object, camera, shadowCamera) => {
      pool.full = mesh.count;
      casterBands(renderer, shadowCamera);
      let near = mesh.count;
      if (shadowBehind === 0 && shadowAhead <= nearAheadRings) near = pool.aheadEnds[shadowAhead];
      else if (shadowAhead <= nearAheadRings) near = pool.behindEnds[shadowBehind];
      if (near < mesh.count) mesh.count = near;
    };
    mesh.onAfterShadow = () => {
      mesh.count = pool.full;
    };
  }
  for (const pool of treePools) bindShadowPrefix(pool);

  // --- everything else ------------------------------------------------------
  /* The ecology's own instanced calls: plant patches, winter shrubs and the
     stone families. Shapes, snow masks and colours are baked
     now, before renderer.compile warms them; streaming later rewrites only
     matrices. Small vegetation receives light but does not cast a flickering
     sub-pixel shadow. Boulder shadows use the same conservative band prefix
     as trees, so distant instances never enter the depth pass. */
  /* The scrub and the plant patches are drawn only as far as the near forest
     (TREE_RINGS) and dissolve where it does. Past that a bush is a pixel or
     two tall, and drawn to the stream's far edge they were nearly half of
     every prop triangle in the frame. */
  const scrubMaterial = floraMat(TREE_LOD);
  const stoneMaterial = rockMat();

  const plantVariants = [
    growPlantPatch(THREE, 0x63a91d, geos),
    growTussockPatch(THREE, 0x63a91d + 3317, geos),
  ];
  const plantPools = plantVariants.map((grownGeo, i) => new Pool(
    THREE, grownGeo, scrubMaterial,
    Math.ceil((bands * BIOMES.plantCandidates + 32) / plantVariants.length),
  ));

  /* Three shrub slots, where there were five. The two that went were a
     heath in pink bloom and a bilberry hung with fruit, both on snow in the
     middle of winter; the young trees and the deadwood below took their
     place. What is left is the bare willow and alder scrub, the dwarf mountain
     pine and a cut stump — see `SHRUB_PICK` for how often each is chosen.
     The scrub, the pine and both plant patches are grown here as stand-ins
     for their Blender models (`SHRUB_NODES`, `PLANT_NODES`), which swap in
     once alpine-shrubs.glb lands; their hulls are taken from these. */
  const shrubVariants = [
    growShrub(THREE, 0x2b7f41, geos),
    growDwarfPine(THREE, 0x2b7f41 + 9913, geos),
    growWinterBramble(THREE, 0x2b7f41 + 19937, geos),
  ];
  const shrubPools = shrubVariants.map((grownGeo, i) => new Pool(
    THREE, grownGeo, scrubMaterial,
    Math.ceil((bands * BIOMES.shrubCandidates + 48) / shrubVariants.length),
  ));
  const scrubPools = shrubPools.concat(plantPools);
  for (const p of scrubPools) {
    p.aheadEnds = new Uint16Array(ahead + 1);
    p.behindEnds = new Uint16Array(behind + 1);
    bindDistancePrefix(p.mesh, TREE_LOD[1] + 2.5, (r, c) => frustumCap(p, nearAheadRings, r, c));
  }

  /* The trackside flora draws nothing until its file lands — an empty
     geometry is an InstancedMesh with nothing to submit — and is written by
     the band rebuild all the same, so it appears in place. Capacity is the
     whole candidate budget per plant, three to a clump: a run of the verge
     can be all one kind. */
  const decorMaterial = floraMat(DECOR_FADE);
  const decorPools = FLORA_PLANTS.map((name, i) => new Pool(
    THREE, new THREE.BufferGeometry(), decorMaterial,
    (i < COVER_FIRST ? BIOMES.decorCandidates * DECOR_CLUMP_MAX
      : BIOMES.coverCandidates * COVER_CLUMP_MAX) * bands + 16,
  ));
  const nearDecorRings = Math.min(DECOR_RINGS, ahead);
  for (const p of decorPools) {
    p.aheadEnds = new Uint16Array(ahead + 1);
    p.behindEnds = new Uint16Array(behind + 1);
    bindDistancePrefix(p.mesh, DECOR_FADE[1] + 2.5, (r, c) => frustumCap(p, nearDecorRings, r, c));
  }

  /* The first two are the hazard families and stay first: the verge
     boulder picks between them by index. The three after them are granite,
     stand-ins until the modelled boulders land. */
  /* THE STONE YOU HIT IS THE STONE YOU SEE. Each pool's model (see below)
     replaces its grown stone at the grown stone's height, while the
     collision is still the grown stone's radius — so the two must have the
     same proportions or a rider goes through the outer half of a visible
     rock (the photoscans these replaced were flatter than their stones and
     drew up to four times the radius). So each grown stone is brought to
     its model's height over half-width: slate, iron slab, then the three
     granites of alpine-boulders.glb, which tools/blender/rocks.py builds to
     exactly these numbers (and the model check holds it to them). A model
     fitted to that height then fills exactly the radius the rider collides
     with, and the stone is as tall as its own shape says. */
  const SCAN_ASPECT = [0.90, 0.45, 0.70, 1.34, 1.20];
  /* …but a rock's outline is lobed, and one circle of 0.88 of its widest
     reach stood up to a third of it clear of the narrow side of every stone —
     a wall the rider could not see — while its lobes stood past it on the
     other. So a stone collides as five circles in its own frame, per unit of
     instance scale, flat `[x, z, r]` five times: one round the middle (it
     carries the stone's contact shadow, see canopy.js) and four out in its
     lobes. They were fitted by casting rays across each grown stand-in and
     each model above the bed line: none stands more than 7.5 cm per metre
     of scale past the rock that is drawn, and no lobe is left more than
     13 cm per metre uncovered (18 on two of the stand-ins). The model's set
     takes over when its file lands (see `refit`). */
  const COVER_STAND_IN = [
    [0, 0, 1.022, 0.02, 0.705, 0.626, 0.055, -0.621, 0.765, 0.531, 0.165, 0.658, -0.924, -0.274, 0.257],
    [0, 0, 1.039, -0.447, 0.971, 0.393, 0.571, -0.416, 0.587, 0.321, 0.835, 0.281, -0.18, -0.135, 1.023],
    [0, 0, 1.093, -0.251, -0.424, 0.686, -1.004, -0.009, 0.358, 0.955, -0.403, 0.33, 0.218, 0.173, 0.998],
    [0, 0, 0.931, 0.646, -0.664, 0.389, -0.564, -0.876, 0.194, 0.288, 0.439, 0.577, -0.361, 0.121, 0.784],
    [0, 0, 0.9, -0.79, 0.416, 0.329, 0.226, -0.59, 0.594, 0.619, -0.013, 0.626, -0.02, 0.288, 0.809],
  ];
  const COVER_MODEL = [
    [0, 0, 1.135, 0.03, 0.059, 1.2, -0.564, 0.952, 0.419, 0.774, 0.766, 0.388, 0.182, -0.887, 0.429],
    [0, 0, 0.927, -0.572, -0.214, 0.587, 0.194, -0.473, 0.868, 0.782, -0.699, 0.415, -0.031, 0.802, 0.506],
    [0, 0, 1.04, -0.319, 0.066, 1.081, 0.93, 0.201, 0.415, -0.179, -0.831, 0.522, -0.721, 0.993, 0.387],
    [0, 0, 0.99, -0.128, -0.237, 0.879, 0.124, 0.14, 1.04, 0.466, 0.411, 0.776, -0.708, 0.372, 0.6],
    [0, 0, 0.893, 0.938, -0.526, 0.374, 0.557, -0.055, 0.818, -0.48, -0.26, 0.602, -0.881, -0.393, 0.384],
  ];
  const stoneCover = COVER_STAND_IN.slice();
  const BOULDER_NODES = ['boulder_slate', 'boulder_iron', 'boulder_granite_a', 'boulder_granite_b',
    'boulder_granite_c'];
  const boulderVariants = [
    growBoulder(THREE, 0x9d2b1f, geos, SNOWPACK.slate),
    growBoulder(THREE, 0x9d2b1f + 6151, geos, SNOWPACK.iron),
    growBoulder(THREE, 0x9d2b1f + 11213, geos, SNOWPACK.slate),
    growBoulder(THREE, 0x9d2b1f + 16301, geos, SNOWPACK.iron),
    growBoulder(THREE, 0x9d2b1f + 21347, geos, SNOWPACK.slate),
  ].map((grown, i) => {
    const k = (grown.radius * SCAN_ASPECT[i]) / (grown.top - grown.bottom);
    grown.geometry.scale(1, k, 1);
    return { ...grown, bottom: grown.bottom * k, top: grown.top * k };
  });
  const rockPools = boulderVariants.map((grown) => new Pool(
    THREE, grown.geometry, stoneMaterial,
    bands * (BIOMES.sideRockCandidates + 1) + 16,
  ));
  /* Natural rock buttresses along the mountain flanks */
  /* The crags the same way, from the other side. The modelled crags are
     broad masses and the grown stones pillars, and a model is sunk a fifth
     of its height where a pillar is sunk less than a tenth: fitted to the
     pillar as it was, a crag would draw two or three times the collision
     radius and stand metres lower than its collision top, bedded against
     the ground under the pillar's footprint rather than its own. The faces
     are the composition, so here it is the collision that moves: each grown
     crag takes its model's half-width (height over `CRAG_ASPECT` — the face,
     the buttress and the tor of alpine-crags.glb, built to these numbers by
     tools/blender/rocks.py) and its sink, so it is bedded, and collided
     with, as the rock that is drawn. */
  const CRAG_ASPECT = [1.44, 2.06, 1.10];
  const CRAG_SINK = 0.20;
  const CRAG_NODES = ['crag_face', 'crag_buttress', 'crag_block'];
  const cragVariants = [
    growCrag(THREE, 0x51c433, geos, SNOWPACK.slate),
    growCrag(THREE, 0x51c433 + 4877, geos, SNOWPACK.iron),
    growCrag(THREE, 0x51c433 + 9743, geos, SNOWPACK.slate),
  ].map((grown, i) => {
    const height = grown.top - grown.bottom;
    const radius = height / CRAG_ASPECT[i];
    const k = radius / grown.radius;
    // The stand-in, drawn until the model lands, matches as well.
    grown.geometry.scale(k, 1, k);
    grown.geometry.translate(0, -height * CRAG_SINK - grown.bottom, 0);
    return {
      ...grown, radius, bottom: -height * CRAG_SINK, top: height * (1 - CRAG_SINK),
    };
  });
  const cragPools = cragVariants.map((grown) => new Pool(
    THREE, grown.geometry, stoneMaterial, bands * 2 + 16,
  ));

  for (const p of plantPools) {
    p.mesh.name = 'alpine-plant-patches';
    p.mesh.userData.noShadow = true;
  }
  for (const p of shrubPools) {
    p.mesh.name = 'alpine-shrubs';
    p.mesh.userData.noShadow = true;
  }
  decorPools.forEach((p, i) => {
    p.mesh.name = 'trackside-flora-' + FLORA_PLANTS[i];
    p.mesh.userData.noShadow = true;
  });
  rockPools[0].mesh.name = 'slate-boulders';
  rockPools[1].mesh.name = 'iron-boulders';
  for (let i = 2; i < rockPools.length; i++) rockPools[i].mesh.name = `granite-stones-${i - 2}`;

  /* Real boulders — modelled ones (tools/blender/rocks.py; see MODELS.md):
     jointed granite blocks with their corners weathered back and their
     edges chipped, a book of slate on edge, a schist slab, each a closed
     solid wearing a texture baked from its full-detail surface — the
     stone's grain, the lichen on the faces that see the sky, the drip
     lines, the occlusion. All five come from one file and one atlas, so
     they are one request, one texture and one material. Each pool trades
     its grown stone for its model at the same height, with a snow dusting
     on every up-facing surface, sunk a little below grade so its downhill
     edge never stands on air. */
  const heightOfGrown = (grownGeo) => {
    grownGeo.computeBoundingBox();
    return grownGeo.boundingBox.max.y - grownGeo.boundingBox.min.y;
  };
  upgrader.upgradeTexturedSet('alpine-boulders.glb', BOULDER_NODES.map((node, i) => ({
    node, pool: rockPools[i], sink: i < 2 ? 0.16 : 0.14,
    height: heightOfGrown(boulderVariants[i].geometry),
    onReady: () => { stoneCover[i] = COVER_MODEL[i]; refit(); },
  })), (map) => photoMat(map, 0.62));

  cragPools.forEach((p, i) => { p.mesh.name = `flank-crag-${i}`; });

  /* The flank buttresses go the same way, from alpine-crags.glb, with less
     snow — a near-vertical face holds a dusting at most, and the ledges
     between its blocks, which face the sky, take the rest. They are closed
     solids, so the wall side — seen looking back from the quarterpipe — is
     rock, not the back of a scanned shell, and they keep their culling. */
  upgrader.upgradeTexturedSet('alpine-crags.glb', CRAG_NODES.map((node, i) => ({
    node, pool: cragPools[i], sink: CRAG_SINK,
    height: heightOfGrown(cragVariants[i].geometry),
  })), (map) => photoMat(map, 0.42));

  /* --- the young forest and the deadwood --------------------------------

     Real alpine woods are not a stand of full-grown conifers on clean snow.
     The edge of a forest is where the young trees are — firs and pines a
     metre or three tall, crowding every gap the old ones leave — and the
     floor of it is timber: trunks that came down in a storm and lie half
     buried, and the branches the snow broke off above them. Four kinds of
     object; see assets/models/MODELS.md.

     The saplings are impostor cards off one atlas (see `SAPLINGS`), six
     pools, a material each so every kind sways about its own height,
     casting through the same banded shadow prefix as the trees. The logs
     are modelled at their own scale, solid and low enough to jump. The
     branches are pure scatter: no collision, no shadow, and invisible until
     their file lands, because nothing depends on them. */
  // Fully transparent until the atlas lands: the cutout discards every
  // fragment, so a sapling is simply not there yet rather than a grey card.
  const clearTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
  clearTex.needsUpdate = true;
  // All saplings share one compiled material; `aSwayH` carries each kind's height.
  const saplingMaterial = saplingMat(clearTex);
  texLoader.load(
    new URL('../assets/textures/tree/sapling-impostors.webp', import.meta.url).href,
    (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
      t.anisotropy = 4;
      saplingMaterial.map = t;
    },
  );
  const saplingPools = SAPLINGS.map((spec) => {
    const pool = new Pool(THREE, saplingCardGeometry(THREE, spec), saplingMaterial,
      Math.ceil(bands * YOUNG.candidates * 0.5) + 16, true);
    pool.mesh.name = `sapling-${spec.name}`;
    return pool;
  });

  /* A log before its model arrives is a plain cylinder of the right size, so
     a collider is never standing on nothing for the second it takes. */
  const logStandIn = (length, radius) => {
    const g = new THREE.CylinderGeometry(radius * 0.9, radius, length, 10, 1);
    g.rotateZ(Math.PI / 2);
    g.translate(0, radius, 0);
    return g;
  };
  const logStandInMat = shading.apply(new THREE.MeshLambertMaterial({ color: '#4a3f36' }),
    { streamFade: true });
  const logPools = DEADWOOD.logs.map((spec) => {
    const pool = new Pool(THREE, logStandIn(spec.length, spec.radius), logStandInMat,
      bands * DEADWOOD.logCandidates + 8);
    pool.mesh.name = `fallen-${spec.node}`;
    return pool;
  });

  const branchPools = DEADWOOD.branches.map((node) => {
    const pool = new Pool(THREE, new THREE.BufferGeometry(), logStandInMat,
      Math.ceil(bands * DEADWOOD.branchCandidates * 0.5) + 8);
    pool.mesh.name = `deadfall-${node}`;
    pool.mesh.userData.noShadow = true;
    return pool;
  });

  /* All the deadwood is one file and one atlas (tools/blender/deadwood.py):
     the stump, the two trunks and the three branches, each with the snow
     its kind holds — a stump's cut face carries a cap, a log a dusting, a
     branch next to nothing. The trunks keep their own metres (null height);
     the branches sink a little into the snow they fell on.

     The last shrub slot becomes the stump: forest floor furniture where the
     bramble used to be, same streaming, same bands, the shrubs' no-shadow
     trade, and under a metre it never needed the wind. Its height is its
     own, not the bramble's: the model is about twice as wide across its
     roots as it is tall, and fitted to the bramble's metre the
     shrubs' scales (0.6–2.2) would make the biggest a heap the size of a
     car. Fitted to 0.4 m, the same scales give stumps from a stub of wood to
     an old-growth bole two metres across.

     The shrubs' soft collider is measured off the pool's geometry when the
     pool is made — off the bramble that stands in until the file lands — and
     again off the stump once it has, laid over every band streamed so far
     (see `refit`). */
  const logMat = (map) => photoMat(map, 0.24);
  const branchMat = (map) => photoMat(map, 0.2);
  upgrader.upgradeTexturedSet('alpine-deadwood.glb', [
    {
      node: 'stump', pool: shrubPools[2], height: 0.4, sink: 0.06,
      makeMaterial: (map) => photoMat(map, 0.55, TREE_LOD),
      onReady: remeasureScrub,
    },
    ...DEADWOOD.logs.map((spec, k) => ({ node: spec.node, pool: logPools[k], makeMaterial: logMat })),
    ...DEADWOOD.branches.map((node, k) => ({
      node, pool: branchPools[k], sink: 0.28, makeMaterial: branchMat,
    })),
  ]);

  for (const p of rockPools.concat(cragPools, saplingPools, logPools)) {
    p.shadowEnds = new Uint16Array(streamSpan + 1);
    p.aheadEnds = new Uint16Array(ahead + 1);
    p.behindEnds = new Uint16Array(behind + 1);
    shadowPools.push(p);
    bindShadowPrefix(p);
  }

  const alpineMat = (() => {
    const m = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: false });
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { uWoodTex: woodPlanksTex, uRockTex: rockTex });
      // `aGrain`: how much of the plank grain a surface takes — see `grained`
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
        attribute float aGrain;
        varying vec3 vAlpineWorldPos;
        varying float vAlpineGrain;`)
        .replace('#include <project_vertex>', `#include <project_vertex>
        vAlpineGrain = aGrain;
        #ifdef USE_INSTANCING
          vAlpineWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        #else
          vAlpineWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #endif`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
        varying vec3 vAlpineWorldPos;
        varying float vAlpineGrain;
        uniform sampler2D uWoodTex;
        uniform sampler2D uRockTex;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 woodSample = texture2D(uWoodTex, vAlpineWorldPos.xy * 0.45 + vAlpineWorldPos.yz * 0.45).rgb;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * woodSample * 5.9, 0.65 * max(vAlpineGrain, 0.0));
        vec3 rockSample = texture2D(uRockTex, vAlpineWorldPos.xy * 0.7 + vAlpineWorldPos.yz * 0.7).rgb;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * rockSample * 12.0, 0.8 * max(-vAlpineGrain, 0.0));`);
    };
    return shading.apply(m, { streamFade: true });
  })();
  const avalancheFences = new Pool(
    THREE, avalancheFenceGeometry(THREE), alpineMat, bands * ALPINE.fence.sections[1],
  );
  // One edge marker a band at most, plus one for a side hit's crest.
  const waymarks = new Pool(
    THREE, waymarkGeometry(THREE), alpineMat, bands * 2,
  );
  const pisteMarkers = new Pool(THREE, pisteMarkerGeometry(THREE), alpineMat, bands * 2, true);
  const safetyNets = new Pool(THREE, safetyNetGeometry(THREE), alpineMat, bands * ALPINE.net.sections);
  const snags = new Pool(THREE, snagGeometry(THREE), alpineMat, bands * 2);
  const hayBarns = new Pool(THREE, hayBarnGeometry(THREE), alpineMat, 6);
  const cairns = new Pool(THREE, cairnGeometry(THREE), alpineMat, bands);
  pisteMarkers.mesh.name = 'piste-markers';
  safetyNets.mesh.name = 'safety-nets';
  snags.mesh.name = 'snags';
  hayBarns.mesh.name = 'hay-barns';
  cairns.mesh.name = 'cairns';
  const furniture = [pisteMarkers, safetyNets, snags, hayBarns, cairns];
  // A net is mesh and a marker a stick: neither has a shadow worth a second draw
  pisteMarkers.mesh.userData.noShadow = safetyNets.mesh.userData.noShadow = true;
  const markerBlue = new THREE.Color('#1f6fd6');
  const markerRed = new THREE.Color('#d8281c');
  const markerBlack = new THREE.Color('#1c1d20');
  // Two panels a gate, at most one gate slot a band.
  const gatePanels = new Pool(THREE, raceGatePanelGeometry(THREE), gateMat, bands * 2 + 8, true);
  gatePanels.mesh.name = 'race-gates';
  avalancheFences.mesh.name = 'avalanche-fences';
  waymarks.mesh.name = 'swiss-waymarks';

  for (const p of [avalancheFences, waymarks, gatePanels, ...furniture]) p.cullable = true;

  /* A soft prop collides as what is drawn of it: its box, laid on the ground
     as the drawing is (see `fitSoft`). The sphere round it that this used to
     be stood two or three times over a cushion of pine or heath, so a rider
     who visibly cleared one still ploughed through it. */
  const softHull = (pool) => {
    const geometry = pool.mesh.geometry;
    geometry.computeBoundingBox();
    return geometry.boundingBox.clone();
  };
  const plantHulls = plantPools.map(softHull);
  const shrubHulls = shrubPools.map(softHull);
  const hullUp = new THREE.Vector3(0, 1, 0);
  const hullScale = new THREE.Vector3();
  const hullOffset = new THREE.Vector3();
  const hullCorner = new THREE.Vector3();
  const hullNormal = new THREE.Vector3();
  const hullQ = new THREE.Quaternion();
  const hullTurn = new THREE.Quaternion();

  function hullRotation(yaw, normal) {
    if (normal) hullQ.setFromUnitVectors(hullUp, normal);
    else hullQ.identity();
    hullTurn.setFromAxisAngle(hullUp, yaw);
    return hullQ.multiply(hullTurn);
  }

  /* A collider that depends on a drawing which can still be swapped keeps how
     it was placed in `fit`, led by the function that lays it over the shape;
     `refit` re-lays every solid streamed so far, cached bands included, so a
     model landing mid-run is collided with as soon as it is drawn. */
  /* The box's eight corners, scaled and tilted onto the bank exactly as the
     drawing is: a bush leaning down a steep verge stands higher on one side
     and reaches further over it than it does upright. The collider is the
     circle across the wider of its two turned spans, and its top is the
     highest corner. */
  function fitSoft(s) {
    const [, hulls, v, x, y, z, yaw, scale, sy, nx, ny, nz] = s.fit;
    const box = hulls[v];
    const turn = hullRotation(yaw, hullNormal.set(nx, ny, nz));
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    let uLo = Infinity;
    let uHi = -Infinity;
    let wLo = Infinity;
    let wHi = -Infinity;
    let top = -Infinity;
    for (let c = 0; c < 8; c++) {
      hullCorner.set(c & 1 ? box.max.x : box.min.x, c & 2 ? box.max.y : box.min.y,
        c & 4 ? box.max.z : box.min.z)
        .multiply(hullScale.set(scale, sy, scale)).applyQuaternion(turn);
      // along the bush's own turned across (x) and along (z), on the level
      const u = hullCorner.x * cos - hullCorner.z * sin;
      const w = hullCorner.x * sin + hullCorner.z * cos;
      uLo = Math.min(uLo, u);
      uHi = Math.max(uHi, u);
      wLo = Math.min(wLo, w);
      wHi = Math.max(wHi, w);
      top = Math.max(top, hullCorner.y);
    }
    const u = (uLo + uHi) / 2;
    const w = (wLo + wHi) / 2;
    s.x = x + u * cos + w * sin;
    s.z = z - u * sin + w * cos;
    s.r = Math.max(uHi - uLo, wHi - wLo) / 2;
    s.top = y + top;
  }
  function softSolid(hulls, v, x, y, z, yaw, scale, sy, normal, type, drag) {
    const s = {
      x: 0, z: 0, r: 0, top: 0, type, kind: SOFT, drag,
      fit: [fitSoft, hulls, v, x, y, z, yaw, scale, sy, normal.x, normal.y, normal.z],
    };
    fitSoft(s);
    return s;
  }
  function refit() {
    for (const rec of bandCache.values()) {
      for (let i = 0; i < rec.solids.length; i++) {
        const s = rec.solids[i];
        if (s.fit) s.fit[0](s);
      }
    }
    for (let i = 0; i < solids.length; i++) {
      if (solids[i].fit) solids[i].fit[0](solids[i]);
    }
    solidIndex.rebuild();
  }
  // Every soft hull measured again, once a model has replaced its stand-in.
  function remeasureScrub() {
    shrubPools.forEach((p, i) => { shrubHulls[i] = softHull(p); });
    plantPools.forEach((p, i) => { plantHulls[i] = softHull(p); });
    refit();
  }

  const fenceGeometry = avalancheFences.mesh.geometry;
  if (!fenceGeometry.boundingBox) fenceGeometry.computeBoundingBox();
  // The stand-in's box, kept: the modelled bridge below is built to its
  // footprint, and swapping the drawing must not move the collision.
  const fenceBox = fenceGeometry.boundingBox.clone();
  const fenceCells = 5;
  const fenceCellWidth = (fenceBox.max.x - fenceBox.min.x) / fenceCells;
  const fenceCenterY = (fenceBox.min.y + fenceBox.max.y) * 0.5;
  const fenceCenterZ = (fenceBox.min.z + fenceBox.max.z) * 0.5;

  /* THE MODELLED FURNITURE AND SCRUB (see the note above GATE_LOOKS). Each
     file swaps its pools' geometry in place once it lands — every node
     built before any is swapped, so a file missing one leaves all of its
     pools as they were — and the band rebuild goes on writing the same
     matrices into them. The snow bridge keeps the stand-in's cells, which
     its model is built to; the scrub's soft hulls are measured again off the
     models (see `remeasureScrub`). If a file fails, its stand-ins stay. */
  const adopt = (url, file, build) => track(fetch(url)
    .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(String(res.status)))))
    .then(parseGlb)
    .then((nodes) => {
      const node = (name) => {
        if (!nodes[name]) throw new Error(`${file}: no ${name}`);
        return nodes[name];
      };
      for (const [pool, g] of build(node)) {
        const old = pool.mesh.geometry;
        pool.mesh.geometry = g;
        old.dispose();
        // a culled pool's sphere was taken round the old drawing
        if (pool.cullable && pool.n > 0) pool.mesh.computeBoundingSphere();
      }
    }));
  adopt(new URL('../assets/models/piste/piste-furniture.glb', import.meta.url).href,
    'piste-furniture.glb', (node) => [
      [gatePanels, gatePanelGeometry(THREE, node('gate_panel'))],
      [waymarks, roleGeometry(THREE, node('waymark'), WAYMARK_LOOKS, 'piste-furniture.glb', 'aGrain')],
      [avalancheFences,
        roleGeometry(THREE, node('snow_bridge'), FENCE_LOOKS, 'piste-furniture.glb', 'aGrain')],
    ])
    .catch((err) => console.warn('Alpen: keeping the stand-in gates, markers and snow bridges —', err));
  adopt(new URL('../assets/models/nature/alpine-shrubs.glb', import.meta.url).href,
    'alpine-shrubs.glb', (node) => [
      ...SHRUB_NODES.map((name, i) => [shrubPools[i],
        roleGeometry(THREE, node(name), SHRUB_LOOKS, 'alpine-shrubs.glb', 'surfaceOwn')]),
      ...PLANT_NODES.map((name, i) => [plantPools[i],
        roleGeometry(THREE, node(name), SHRUB_LOOKS, 'alpine-shrubs.glb', 'surfaceOwn')]),
    ])
    .then(remeasureScrub)
    .catch((err) => console.warn('Alpen: keeping the grown scrub —', err));

  const pools = [
    ...plantPools, ...shrubPools, ...decorPools, ...rockPools, ...cragPools,
    ...saplingPools, ...logPools, ...branchPools,
    avalancheFences, waymarks, gatePanels, ...furniture,
  ];
  pools.forEach((p) => group.add(p.mesh));
  const allPools = pools.concat(treePools);
  const prefixPools = shadowPools.concat(scrubPools, decorPools);
  const isDecorPool = allPools.map((p) => decorPools.includes(p));
  const isScrubPool = allPools.map((p) => scrubPools.includes(p));

  // --- collision -----------------------------------------------------------
  // Flat array of {x, z, r, kind, top}, rebuilt whenever the bands change.
  // The rider and chase camera query a stable z-window shortlist.
  const solids = [];
  const solidIndex = createSolidIndex(solids, band);
  // Slalom gates, remembered rather than merely drawn, so a run can be scored
  // for taking the line the poles are describing. Rebuilt with the bands.
  const gates = [];

  // --- band generation -----------------------------------------------------
  const tint = new THREE.Color();
  /* The four tree tints that used to sit here are gone. They were multipliers
     over vertex colours that were already bark and needle, so they had to
     stay near one — and four multipliers near one is not a colour scheme, it
     is a forest painted once. What replaced them is `castOf`, which is not a
     tint at all: it is the needle colour, and it can go anywhere a conifer
     goes because the tree's snow is no longer listening. See the head of the
     file. The shrub tints that sat beside them went with the shrubs. */
  const centres = [0, 0];
  const gateSlots = [];
  const sideHitMarks = [];
  // Race red and race blue, a little under full saturation so a panel in
  // full sun on snow does not clip to a flat disc of hue.
  const gateRed = new THREE.Color('#c01d27');
  const gateBlue = new THREE.Color('#1b4db0');
  const courseAbove = [0, 0];
  const courseBelow = [0, 0];
  const bankNormal = new THREE.Vector3();
  const floraNormal = new THREE.Vector3();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const treeNormal = new THREE.Vector3();

  /* Which way a trunk stands. A conifer grows towards the light rather than
     square to the hill, so this is the ground's own slope leaned most of the
     way back to vertical — plus a little scatter, because a stand where every
     tree agrees about the wind is a stand that was placed by a loop. The
     scatter is drawn from the band's stream, so it is as deterministic as
     everything else the coordinate decides.

     Two samples rather than `normalFrom`'s four, and forward differences
     rather than central ones, because the height under the trunk is already
     in hand. The step is a metre and a bit instead of thirty-five
     centimetres, which is not a compromise: a tree stands on metres of hill
     and should lean with the bank it is on, not with whatever wind ripple
     happens to be under its roots. */
  function treeLean(x, z, y, rnd) {
    const e = 1.25;
    const gx = (heightAt(x + e, z) - y) / e;
    const gz = (heightAt(x, z + e) - y) / e;
    return treeNormal
      .set(
        -gx * FOREST.lean + (rnd() - 0.5) * FOREST.wobble,
        1,
        -gz * FOREST.lean + (rnd() - 0.5) * FOREST.wobble,
      )
      .normalize();
  }

  /* …and bedded against the lowest snow its roots reach. A spruce's root
     ring is buried at a fixed depth under the trunk (see the foot in
     spruce.js), and on a steep or breaking bank the snow downhill falls
     away faster than that: a tenth of the forest stands on ground past 28°
     and a few trees on 50°, where the ring came out of the snow as a shell
     of bark. Sinking the tree until the ring is under the lowest snow eight
     bearings find at its reach costs nothing to see — the trunk only goes
     in deeper on the uphill side — and only moves trees that need it. The
     margin covers a bearing that falls between two probes. */
  function beddedTreeY(x, z, y, height, s, sy) {
    const ring = rootRing(height);
    const reach = ring.reach * s;
    let low = y;
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4;
      low = Math.min(low, heightAt(x + Math.cos(a) * reach, z + Math.sin(a) * reach));
    }
    return Math.min(y, low + ring.depth * sy * 0.85);
  }

  /* The outside of the whole route, not merely the nearest branch. At a fork
     `centersAt` is ordered left to right, so choosing the extreme centre and
     then moving another half-width out puts a prop beyond both groomed ways
     and never on their island. */
  function outerEdgeAt(z, side) {
    centersAt(z, centres);
    return (side < 0 ? centres[0] : centres[1]) + side * corridorHalfAt(z);
  }

  /* Heading of the outer branch at a point, expressed as the Y rotation that
     makes a prop's local -Z point downhill. Markers use it directly, because
     their cross faces local +Z and therefore the approaching rider. Snow
     bridges add a quarter turn so their long X axis follows the contour of
     the side slope rather than pointing straight down it. */
  function courseYawAt(z, side) {
    const reach = 6;
    centersAt(z + reach, courseAbove);
    centersAt(z - reach, courseBelow);
    const upX = side < 0 ? courseAbove[0] : courseAbove[1];
    const downX = side < 0 ? courseBelow[0] : courseBelow[1];
    return Math.atan2(-(downX - upX), reach * 2);
  }


  /* The two ways either side of one of a fork's islands. A fork of three or
     four has more than one island, and which is keyed on the place, so the
     callers draw no more random numbers than they did for a fork of two. */
  const allWays = [];
  const isle = [0, 0];
  function islandAt(z) {
    const n = waysAt(z, allWays).length;
    const j = n > 2 ? Math.floor(hash2(Math.floor(z * 3), 977, 229) * (n - 1)) : 0;
    isle[0] = allWays[j];
    isle[1] = allWays[Math.min(j + 1, n - 1)];
    return isle;
  }

  /* A fork island is useful habitat for low vegetation. Decorative stone
     stays beyond the outer lips so it never blocks either branch. */
  function vergeXAt(z, side, distance, islandDraw, spreadDraw) {
    centersAt(z, centres);
    const half = corridorHalfAt(z);
    if (centres[0] !== centres[1] && islandDraw < 0.30) {
      islandAt(z);
      const gap = (isle[1] - isle[0]) * 0.5 - half;
      if (gap > 2.2) {
        return (isle[0] + isle[1]) * 0.5
          + (spreadDraw * 2 - 1) * (gap - 1.2);
      }
    }
    const c = side < 0 ? centres[0] : centres[1];
    return c + side * (half + distance);
  }

  function setFloraNormal(x, z) {
    normalFrom(heightAt, x, z, floraNormal);
    return floraNormal.lerp(worldUp, 0.58).normalize();
  }

  function stoneTransform(grown, groundY, sx, sy, sz) {
    const y = groundY - grown.bottom * sy - 0.04;
    return {
      y,
      r: grown.radius * Math.max(sx, sz) * 0.88,
      top: y + grown.top * sy,
    };
  }
  function boulderTransform(v, groundY, sx, sy, sz) {
    return stoneTransform(boulderVariants[v], groundY, sx, sy, sz);
  }
  /* A stone's collider, from its cover (see COVER_STAND_IN): five circles
     turned and scaled with the instance, one contact between them so a
     stone is struck once. A stone is drawn at one scale across — the mean of
     the two it is given — because a circle stretched with an oval stone
     either stands past its narrow side or leaves its long one uncovered. Its
     `r` above still beds it and spaces the band round it. */
  function fitStone(s) {
    const [, v, k, x, z, yaw, scale] = s.fit;
    const cover = stoneCover[v];
    const lx = cover[k * 3] * scale;
    const lz = cover[k * 3 + 1] * scale;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    s.x = x + lx * cos + lz * sin;
    s.z = z - lx * sin + lz * cos;
    s.r = cover[k * 3 + 2] * scale;
  }
  function pushStone(v, x, z, yaw, scale, stone, ao) {
    const contact = { hit: false };
    for (let k = 0; k < 5; k++) {
      const s = { x, z, r: 0, ...stone, contact, fit: [fitStone, v, k, x, z, yaw, scale] };
      if (k === 0) s.ao = ao;
      fitStone(s);
      solids.push(s);
    }
  }

  /* WHERE A STONE ACTUALLY SITS, which is not what one terrain sample says.

     A rock was bedded by taking the height under its centre and dropping the
     mesh four centimetres. That is exact for a rock on level ground and wrong
     for every other rock on the mountain: this hill has four octaves of
     relief on it, so the ground under a stone's uphill edge and the ground
     under its downhill edge are routinely a third of a metre apart, and a
     centre sample splits the difference — half the stone buried, the other
     half standing on air. At the sizes below it stops being subtle. A
     seven-metre erratic bedded off its centre floats a metre clear of the
     snow on its downhill side.

     The fix is to bed against the LOWEST ground the footprint covers rather
     than the average, plus a sink that scales with the stone. Sampling the
     minimum is the whole of it: a stone whose base is at or below every point
     of ground it overlaps cannot show daylight underneath, whatever the
     surface is doing. It is four extra height samples, paid once when a band
     is rebuilt and never during play.

     Sinking by a share of the radius rather than a constant is the other
     half. Four centimetres is a lot of a pebble and nothing at all of an
     erratic, and a big rock that is merely *resting on* the snow reads as
     dropped in — real ones are half buried, because the snow drifted up
     around them. */
  function beddedGroundY(x, z, r, sink) {
    let lowest = heightAt(x, z);
    const reach = Math.max(0.35, r * 0.82);
    for (let i = 0; i < 4; i++) {
      const a = i * (Math.PI / 2) + 0.6;
      const h = heightAt(x + Math.cos(a) * reach, z + Math.sin(a) * reach);
      if (h < lowest) lowest = h;
    }
    return lowest - sink;
  }

  /* Three terrain samples along a 42 m uphill sightline keep a boulder from
     becoming a blind crest ambush. This is paid only for the sparse accepted
     candidate while its band is rebuilt, never during play. */
  function visibleFromApproach(x, z, top) {
    const reach = 42;
    const eyeY = heightAt(x, z + reach) + 1.55;
    for (let i = 1; i <= 3; i++) {
      const t = i / 4;
      const sampleZ = z + reach * (1 - t);
      const sightY = lerp(eyeY, top, t);
      if (heightAt(x, sampleZ) > sightY - 0.08) return false;
    }
    return true;
  }

  /* Bare outcrop: nothing is planted on a tor. The mesh draws one rounder
     and lower the further off it stands (see `torAt` in terrain.js), so a
     tree or a stone bedded on the full-detail rock would hang over it. The
     powder band's pillows are the same story with snow, and the far mesh
     leaves them out altogether. And nothing grows on a hut's ground. */
  const ropeBand = {};
  const ropeCentres = [0, 0];
  const occupied = (x, z) => torHeightAt(x, z) > 0.2 || pillowHeightAt(x, z) > 0.1
    || onHutGround(x, z);

  function clearOfBandHazards(x, z, r, hazards, margin = 1.5) {
    for (let i = 0; i < hazards.length; i++) {
      const h = hazards[i];
      const reach = r + h.r + margin;
      const dx = x - h.x;
      const dz = z - h.z;
      if (dx * dx + dz * dz < reach * reach) return false;
    }
    return true;
  }

  function place(b, spacing = 1) {
    const rnd = stream(b * 2654435761);
    const z0 = b * band;
    const travelled = Math.max(0, -z0);
    // Candidate thinning changes average distance without moving the
    // surviving props. A factor of five therefore keeps one in five.
    const density = 1 / Math.max(1, spacing);

    // Every offset below is measured from the middle of the piste at that
    // point, never from the world's x = 0. The route wanders, and it forks,
    // so an absolute placement plants a forest across the run.

    /* How far down the mountain this band is, as the treeline sees it: nearly
       nothing at the top of the run, everything a couple of kilometres below.
       One value for the whole band, because a band is forty metres and the
       treeline moves over hundreds. */
    const down = smoothstep(FOREST.line[0], FOREST.line[1], travelled);
    /* The chapter owns the second factor: the treeline used to close over
       the first 1.6 km and then hold for ever; now a glacier shelf or a
       wind crest thins the stand back to scattered survivors and a forest
       vale doubles down, for as long as the run goes. z-keyed like every
       other placement fact, so bands re-stream identically. */
    const lineCover = lerp(FOREST.lineCover[0], FOREST.lineCover[1], down)
      * chapterTreesAt(z0 + band * 0.5);
    const lineScale = lerp(FOREST.lineScale[0], FOREST.lineScale[1], down);

    /* --- room for everything ----------------------------------------------

       Every draw below used to be independent of every other, and that is
       what a crowd is: two spruces grown through one another, a shrub inside
       a trunk, a boulder under a crown, three trees in four metres and then
       nothing for twenty. Now each thing that stands on the ground claims
       its own room as it is placed, and a later one that would stand in it is
       moved to the nearest free ground (or, with none, not planted).

       A claim has two radii. `core` is the body itself — a trunk, a stone, a
       shrub's hull — and nothing may stand inside it, whatever it is. `r` is
       the room it wants from its own kind (`layer`): crowns of a stand touch
       but do not swallow each other, and a shrub may still grow under a
       spruce's skirts, as it does.

       The list is the band's own, so a band places the same whether or not
       its neighbours exist yet; what keeps two bands' things apart is that
       each stands in from the band's edge by half its own room. */
    const claims = [];
    const roomAt = (x, z, r, core, layer) => {
      for (let k = 0; k < claims.length; k++) {
        const c = claims[k];
        const need = c.layer === layer ? c.r + r : c.core + core + 0.35;
        const dx = x - c.x;
        const dz = z - c.z;
        if (dx * dx + dz * dz < need * need) return false;
      }
      return true;
    };
    const claim = (x, z, r, core, layer) => { claims.push({ x, z, r, core, layer }); };
    // Whether a point is inside something built or made of stone: grass does
    // not grow out of the side of a boulder, a barn or a gun's foot.
    const inStone = (x, z) => {
      for (let k = 0; k < claims.length; k++) {
        const c = claims[k];
        if (c.layer !== 'hard') continue;
        const dx = x - c.x;
        const dz = z - c.z;
        if (dx * dx + dz * dz < c.core * c.core * 0.8) return true;
      }
      return false;
    };
    /* The nearest free ground to (x, z): itself, or a point on one of a few
       widening rings round it. Only ever further from the piste than it was
       (`out` is the sign of that direction) or along the hill, so a thing
       moved keeps the clearance it was drawn with. Returns `spot`, or null. */
    const spot = { x: 0, z: 0 };
    const findRoom = (x, z, r, core, layer, out, salt) => {
      const inset = Math.min(2.5, r * 0.5);
      const zLo = z0 + inset;
      const zHi = z0 + band - inset;
      const zc = Math.min(zHi, Math.max(zLo, z));
      if (roomAt(x, zc, r, core, layer)) { spot.x = x; spot.z = zc; return spot; }
      const turn = hash2(b, salt, 613) * TAU;
      for (let ring = 1; ring <= 3; ring++) {
        const reach = (r + 0.6) * ring * 1.15;
        for (let k = 0; k < 6; k++) {
          const a = turn + k * (TAU / 6) + ring * 0.5;
          const nx = x + out * Math.abs(Math.cos(a)) * reach;
          const nz = Math.min(zHi, Math.max(zLo, zc + Math.sin(a) * reach));
          if (roomAt(nx, nz, r, core, layer)) { spot.x = nx; spot.z = nz; return spot; }
        }
      }
      return null;
    };

    /* The resort's own hardware stands where mountainLife.js puts it, on
       grids of its own: a snow gun every 120 m just past the groomed edge,
       on alternate sides, and a lift tower every 200 m under the rope. They
       were there first. Nothing grows in a gun or round a tower's foot, and
       (`underRope`, below) no tree stands up through the rope. */
    for (let k = Math.ceil((40 - (z0 + band)) / 120); 40 - k * 120 >= z0; k++) {
      const z = 40 - k * 120;
      const side = k % 2 === 0 ? 1 : -1;
      centersAt(z, centres);
      const x = (side > 0 ? centres[1] : centres[0]) + side * (corridorHalfAt(z) + 3.2);
      claim(x, z, 2.2, 1.5, 'hard');
    }
    const ropeXAt = (z) => {
      rockBandAt(z, ropeBand);
      centersAt(z, ropeCentres);
      return ropeCentres[1] + ropeBand.half + ropeBand.powder + ropeBand.rock * 0.55;
    };
    for (let k = Math.ceil(z0 / 200); k * 200 < z0 + band; k++) {
      claim(ropeXAt(k * 200), k * 200, 3.0, 2.2, 'hard');
    }
    // The cut under the lift: two ropes 1.8 m either side of the line, and the cabins' width.
    // The rope hangs 19 m up at mid-span and a cabin a few metres under it.
    const ROPE_CLEAR = 11;
    const underRope = (x, z, reach) => Math.abs(x - ropeXAt(z)) < 3.4 + reach;

    /* --- readable rock hazard -------------------------------------------

       At most one band in any adjacent pair may own a boulder, its silhouette
       is visible from the uphill approach, and its finite top lets an airborne
       rider clear it. The candidate is authored before trees so their existing
       random stream can stay byte-for-byte unchanged while placements too
       close to the rock are simply refused.

       IT STANDS ON THE VERGE NOW, not on the corduroy. It used to be placed
       inside the corridor — a lane clear of the centre line, but on the
       groomed snow — and a groomed piste with a boulder parked on it is not a
       piste, it is a slalom course somebody left a rock on. Out here it is the
       thing it always was for a rider who has drifted off the line: the
       shoulder is exactly where a blown turn puts you, so a rock on it still
       has to be read and still has to be avoided, and the run down the middle
       is now genuinely clean. */
    const bandHazards = [];
    const hazardRoll = hash2(b, 3400, 227);
    const previousRoll = hash2(b - 1, 3400, 227);
    if (travelled >= BIOMES.hazardFrom
      && hazardRoll < BIOMES.hazardChance
      && previousRoll >= BIOMES.hazardChance
      && hash2(b, 3411, 227) < density) {
      const padding = BIOMES.hazardPadding;
      const z = z0 + padding + hash2(b, 3401, 227) * (band - padding * 2);
      {
        centersAt(z, centres);
        const leftBranch = hash2(b, 3402, 227) < 0.5;
        const branch = leftBranch ? centres[0] : centres[1];
        // At a fork, use the outside shoulder of the chosen branch. An
        // inward rock can be safely off one centre line yet sit squarely on
        // the other; the two outer shoulders preserve both routes at once.
        const side = centres[0] !== centres[1]
          ? (leftBranch ? -1 : 1)
          : (hash2(b, 3403, 227) < 0.5 ? -1 : 1);
        const v = hash2(b, 3404, 227) < 0.52 ? 0 : 1;
        const s = lerp(1.28, 2.15, hash2(b, 3405, 227));
        const sx = s * lerp(0.90, 1.10, hash2(b, 3406, 227));
        const sy = s * lerp(0.84, 1.08, hash2(b, 3407, 227));
        const sz = s * lerp(0.88, 1.12, hash2(b, 3408, 227));
        const half = corridorHalfAt(z);
        const rough = boulderTransform(v, 0, sx, sy, sz);
        /* Clear of the corduroy by its own radius plus the margin, and no
           further out than the powder band the rider can still reach — past
           that the deep snow has already turned them round and the rock would
           only ever be scenery with a collider on it. */
        const minOff = half + BIOMES.hazardEdge + rough.r;
        const maxOff = half + BIOMES.hazardOut - rough.r;

        if (maxOff >= minOff) {
          const off = lerp(minOff, maxOff, hash2(b, 3409, 227));
          const x = branch + side * off;
          /* Bedded against the lowest ground its own footprint covers, exactly
             like the scenic stones — which it did not need while it stood on
             the corduroy, because a groomer leaves a surface flat enough that
             the height under a boulder's middle is the height under all of it.
             The shoulder is not that surface: it carries the full mogul and
             chatter relief, and a two-metre rock bedded off its centre there
             stands half a metre clear of the snow on its downhill side. */
          const groundY = beddedGroundY(x, z, rough.r, 0.05 + rough.r * 0.16);
          const shape = boulderTransform(v, groundY, sx, sy, sz);
          // Only the hut test of `occupied`: the shoulder is where the
          // pillows are, and refusing those would thin the hazard out
          const yaw = hash2(b, 3410, 227) * TAU;
          if (!onHutGround(x, z) && visibleFromApproach(x, z, shape.top)
            && rockPools[v].add(x, shape.y, z, yaw, Math.sqrt(sx * sz), sy, Math.sqrt(sx * sz))) {
            pushStone(v, x, z, yaw, Math.sqrt(sx * sz), {
              key: `boulder:${b}`, type: 'boulder', kind: HARD, groundY, top: shape.top,
              cameraPad: 0.55, volume: true,
            }, shape.top - groundY);
            bandHazards.push({ x, z, r: shape.r });
            claim(x, z, shape.r, shape.r, 'hard');
          }
        }
      }
    }

    /* THE ORDER IS BIGGEST FIRST. The stones, the crags and the built things
       are placed before anything that grows, each on hash channels of its own,
       so that the forest and the scrub can be kept clear of them (`claim`
       below): a spruce does not stand in a barn, nor a shrub in a boulder. */
    const eco = {};
    /* Occasional natural glacial erratics along the mountain verge */
    for (let i = 0; i < BIOMES.sideRockCandidates; i++) {
      const z = z0 + hash2(b, 3500 + i, 229) * band;
      const side = hash2(b, 3520 + i, 229) < 0.5 ? -1 : 1;
      const grade = hash2(b, 3600 + i, 229);
      const s = lerp(BIOMES.stoneSize[0], BIOMES.stoneSize[1], grade);
      const distance = lerp(12.0, 60, Math.pow(hash2(b, 3540 + i, 229), 1.3))
        + s * 1.5;
      const x = outerEdgeAt(z, side) + side * distance;
      if (occupied(x, z)) continue;
      ecologyAt(x, z, eco);
      const rockCover = clamp01(0.12 + 0.50 * Math.max(eco.talus, eco.exposure));
      if (hash2(b, 3560 + i, 229) > rockCover) continue;
      /* Two in five draw one of the granite scans; the rest keep the old
         split, slate where the ground is exposed and iron where it is not. */
      const family = hash2(b, 3580 + i, 229);
      const v = family < 0.40
        ? 2 + Math.min(2, Math.floor((family / 0.40) * 3))
        : (hash2(b, 3585 + i, 229) < eco.exposure ? 0 : 1);
      const sx = s * lerp(0.85, 1.15, hash2(b, 3620 + i, 229));
      const sy = s * lerp(0.75, 1.08, hash2(b, 3640 + i, 229));
      const sz = s * lerp(0.85, 1.15, hash2(b, 3660 + i, 229));
      const rough = boulderTransform(v, 0, sx, sy, sz);
      const groundY = beddedGroundY(x, z, rough.r, 0.05 + rough.r * 0.16);
      const shape = boulderTransform(v, groundY, sx, sy, sz);
      if (hash2(b, 3690 + i, 229) > density) continue;
      if (!clearOfBandHazards(x, z, shape.r, bandHazards, 1.0)) continue;
      const yaw = hash2(b, 3680 + i, 229) * TAU;
      // Stones keep a stone's width between them: a boulder field, not a pile.
      if (!roomAt(x, z, shape.r * 1.5, shape.r, 'hard')) continue;
      if (!rockPools[v].add(x, shape.y, z, yaw, Math.sqrt(sx * sz), sy, Math.sqrt(sx * sz))) continue;
      pushStone(v, x, z, yaw, Math.sqrt(sx * sz), {
        type: 'rock', kind: JUMPABLE, top: shape.top, cameraPad: 0.55, volume: true,
      }, shape.top - groundY);
      claim(x, z, shape.r * 1.5, shape.r, 'hard');
    }

    /* Natural rock buttresses along the mountain flanks */
    if (travelled >= BIOMES.cragFrom
      && hash2(b, 3700, 233) < BIOMES.cragChance * density) {
      const z = z0 + 5 + hash2(b, 3701, 233) * (band - 10);
      const side = hash2(b, 3702, 233) < 0.5 ? -1 : 1;
      const distance = lerp(BIOMES.cragOut[0], BIOMES.cragOut[1], hash2(b, 3703, 233));
      const x = outerEdgeAt(z, side) + side * distance;
      ecologyAt(x, z, eco);
      const v = Math.floor(hash2(b, 3705, 233) * cragPools.length);
      const s = lerp(BIOMES.cragSize[0], BIOMES.cragSize[1], hash2(b, 3706, 233));
      const sx = s * lerp(0.88, 1.22, hash2(b, 3707, 233));
      const sy = s * lerp(0.90, 1.35, hash2(b, 3708, 233));
      const sz = s * lerp(0.88, 1.22, hash2(b, 3709, 233));
      const grown = cragVariants[v];
      const rough = stoneTransform(grown, 0, sx, sy, sz);
      const groundY = beddedGroundY(x, z, rough.r, 0.4 + rough.r * 0.22);
      const shape = stoneTransform(grown, groundY, sx, sy, sz);
      const yaw = (side < 0 ? Math.PI / 2 : -Math.PI / 2)
        + (hash2(b, 3710, 233) - 0.5) * 0.9;
      if (!occupied(x, z) && roomAt(x, z, shape.r, shape.r, 'hard')
        && cragPools[v].add(x, shape.y, z, yaw, sx, sy, sz)) {
        claim(x, z, shape.r, shape.r, 'hard');
        solids.push({
          type: 'rock', x, z, r: shape.r,
          kind: HARD, top: shape.top, cameraPad: 0.55, volume: true,
          ao: shape.top - groundY,
        });
      }
    }

    // --- alpine infrastructure --------------------------------------------

    /* Avalanche fences live high on the OUTER bank, never between forked
       branches. A cluster is two or three adjacent six-metre sections along
       the contour, each planted and tilted from its own terrain sample. All
       choices come from hash channels reserved for this feature, so this does
       not consume `rnd` and cannot move gameplay-bearing props downstream. */
    let fenceSide = 0;
    if (travelled >= ALPINE.fence.from
      && hash2(b, 2001, 141) < ALPINE.fence.chance * density) {
      fenceSide = hash2(b, 2002, 141) < 0.5 ? -1 : 1;
      const sections = ALPINE.fence.sections[0]
        + (hash2(b, 2003, 141) < 0.38 ? 1 : 0);
      // Keep even a three-section cluster inside the band that owns it, so
      // recycling a far band cannot pop the near end of a contour line.
      const padding = 10;
      const centreZ = z0 + padding + hash2(b, 2004, 141) * (band - padding * 2);
      const margin = lerp(ALPINE.fence.margin[0], ALPINE.fence.margin[1],
        hash2(b, 2005, 141));
      const scale = lerp(ALPINE.fence.scale[0], ALPINE.fence.scale[1],
        hash2(b, 2006, 141));

      for (let i = 0; i < sections; i++) {
        const z = centreZ + (i - (sections - 1) * 0.5) * ALPINE.fence.step;
        const stagger = (hash2(b, 2010 + i, 141) - 0.5) * 1.4;
        const x = outerEdgeAt(z, fenceSide) + fenceSide * (margin + stagger);
        if (occupied(x, z)) continue;
        const y = heightAt(x, z) + 0.06;
        normalFrom(heightAt, x, z, bankNormal);
        /* A quarter turn puts the section's long axis along the course; which
           way the turn goes decides which face looks up the bank. The bank
           rises outward on both sides, and a snow bridge holds its snowpack
           on its uphill (+Z) face with its struts behind, so the turn is
           mirrored with the side: from the piste, every one shows its struts. */
        const yaw = courseYawAt(z, fenceSide) + fenceSide * Math.PI / 2
          + (hash2(b, 2020 + i, 141) - 0.5) * 0.10;
        const sy = scale * (0.94 + hash2(b, 2030 + i, 141) * 0.12);
        if (avalancheFences.addOnSlope(
          x, y, z, yaw, scale, sy, scale, bankNormal,
        )) {
          const contact = { hit: false };
          const rotation = hullRotation(yaw, bankNormal);
          for (let cell = 0; cell < fenceCells; cell++) {
            const localX = fenceBox.min.x + fenceCellWidth * (cell + 0.5);
            hullOffset.set(localX * scale, fenceCenterY * sy, fenceCenterZ * scale)
              .applyQuaternion(rotation);
            let radius = 0;
            let top = -Infinity;
            for (const edgeX of [localX - fenceCellWidth * 0.5,
              localX + fenceCellWidth * 0.5]) {
              for (const edgeY of [fenceBox.min.y, fenceBox.max.y]) {
                for (const edgeZ of [fenceBox.min.z, fenceBox.max.z]) {
                  hullCorner.set(edgeX * scale, edgeY * sy, edgeZ * scale)
                    .applyQuaternion(rotation);
                  radius = Math.max(radius, Math.hypot(
                    hullCorner.x - hullOffset.x,
                    hullCorner.z - hullOffset.z,
                  ));
                  top = Math.max(top, y + hullCorner.y);
                }
              }
            }
            claim(x + hullOffset.x, z + hullOffset.z, radius + 0.6, radius + 0.6, 'hard');
            solids.push({
              x: x + hullOffset.x, z: z + hullOffset.z,
              r: radius + 0.03, type: 'fence', kind: HARD, top,
              cameraPad: 0.55, volume: true, contact,
            });
          }
        }
      }
    }

    /* A piste marker sits just beyond the outer groomed edge. At a fork this
       means left of the left branch or right of the right one — never on the
       island and never over either line. If a fence happens to occupy the
       same band, the marker normally takes the opposite side so the two rare
       accents do not collapse into one clump. */
    if (travelled >= ALPINE.waymark.from
      && hash2(b, 2101, 151) < ALPINE.waymark.chance) {
      let side = hash2(b, 2102, 151) < 0.5 ? -1 : 1;
      if (fenceSide && hash2(b, 2103, 151) < 0.75) side = -fenceSide;
      const padding = 6;
      const z = z0 + padding + hash2(b, 2104, 151) * (band - padding * 2);
      const margin = lerp(ALPINE.waymark.margin[0], ALPINE.waymark.margin[1],
        hash2(b, 2105, 151));
      const x = outerEdgeAt(z, side) + side * margin;
      const y = heightAt(x, z) + 0.03;
      const yaw = courseYawAt(z, side)
        + (hash2(b, 2106, 151) - 0.5) * 0.08;
      const scale = lerp(ALPINE.waymark.scale[0], ALPINE.waymark.scale[1],
        hash2(b, 2107, 151));
      waymarks.add(x, y, z, yaw, scale, scale, scale);
    }

    // --- the marked run and its meadows ------------------------------------
    /* Hashed on channels of their own, like the fences, so none of this moves
       a tree or a gate. */
    const midZ = z0 + band * 0.5;
    if (travelled >= ALPINE.marker.from) {
      const grade = gradeAt(midZ);
      const colour = grade < ALPINE.marker.blue ? markerBlue : grade < ALPINE.marker.black ? markerRed : markerBlack;
      for (const side of [-1, 1]) {
        const x = outerEdgeAt(midZ, side) + side * ALPINE.marker.off;
        pisteMarkers.add(x, heightAt(x, midZ) - 0.05, midZ, courseYawAt(midZ, side), 1, 1, 1, colour);
      }
    }

    /* A net stands where a rider who missed the bend would leave the run: on
       the side the run is turning away from. */
    const bend = (wanderAt(z0) - wanderAt(z0 + band)) / band;
    if (Math.abs(bend) > ALPINE.net.bend) {
      const side = bend > 0 ? -1 : 1;
      for (let i = 0; i < ALPINE.net.sections; i++) {
        const z = z0 + 1.5 + (i + 0.5) * ALPINE.net.step;
        const x = outerEdgeAt(z, side) + side * ALPINE.net.off;
        safetyNets.add(x, heightAt(x, z) - 0.04, z, courseYawAt(z, side) + side * Math.PI / 2, 1, 1, 1);
      }
    }

    if (travelled >= ALPINE.snag.from) {
      for (const side of [-1, 1]) {
        const i = side < 0 ? 0 : 1;
        const z = z0 + hash2(b, 2210 + i, 161) * band;
        const x = outerEdgeAt(z, side)
          + side * lerp(ALPINE.snag.off[0], ALPINE.snag.off[1], hash2(b, 2220 + i, 161));
        ecologyAt(x, z, eco);
        if (hash2(b, 2230 + i, 161) > ALPINE.snag.chance * eco.stand) continue;
        const scale = lerp(ALPINE.snag.scale[0], ALPINE.snag.scale[1], hash2(b, 2240 + i, 161));
        const y = heightAt(x, z) - 0.15;
        if (!roomAt(x, z, 1.6 * scale, 0.5 * scale, 'canopy')) continue;
        if (!snags.add(x, y, z, hash2(b, 2250 + i, 161) * TAU, scale, scale, scale)) continue;
        claim(x, z, 1.6 * scale, 0.5 * scale, 'canopy');
        solids.push({
          x, z, r: 0.26 * scale, type: 'tree', kind: HARD, top: y + 7.4 * scale, cameraPad: 0.4, volume: true,
        });
      }
    }

    // On the far side from a fence, so the two never stand in one another
    if (travelled >= ALPINE.barn.from && hash2(b, 2301, 171) < ALPINE.barn.chance) {
      const side = fenceSide ? -fenceSide : hash2(b, 2302, 171) < 0.5 ? -1 : 1;
      const x = outerEdgeAt(midZ, side)
        + side * lerp(ALPINE.barn.margin[0], ALPINE.barn.margin[1], hash2(b, 2303, 171));
      const scale = lerp(ALPINE.barn.scale[0], ALPINE.barn.scale[1], hash2(b, 2304, 171));
      const y = heightAt(x, midZ) + 0.25;
      // Its door looks down at the run
      const yaw = courseYawAt(midZ, side) - side * (1.1 + 0.5 * hash2(b, 2305, 171));
      if (roomAt(x, midZ, 4.2 * scale, 4.2 * scale, 'hard') && hayBarns.add(x, y, midZ, yaw, scale, scale, scale)) {
        // with room to walk round it
        claim(x, midZ, 4.2 * scale, 4.2 * scale, 'hard');
        solids.push({
          x, z: midZ, r: 2.7 * scale, type: 'rock', kind: HARD, top: y + 4.2 * scale, cameraPad: 0.8, volume: true,
        });
      }
    }

    /* A cairn on the crest of an island, between two ways of a fork that
       have parted far enough to leave one. */
    if (hash2(b, 2401, 181) < ALPINE.cairn.chance) {
      islandAt(midZ);
      if (isle[1] - isle[0] > 2 * (corridorHalfAt(midZ) + 9)) {
        const x = (isle[0] + isle[1]) * 0.5;
        const scale = lerp(ALPINE.cairn.scale[0], ALPINE.cairn.scale[1], hash2(b, 2402, 181));
        const y = heightAt(x, midZ) - 0.06;
        if (cairns.add(x, y, midZ, hash2(b, 2403, 181) * TAU, scale, scale, scale)) {
          claim(x, midZ, 1.2 * scale, 1.2 * scale, 'hard');
          solids.push({
            x, z: midZ, r: 0.55 * scale, type: 'rock', kind: HARD, top: y + 1.45 * scale, cameraPad: 0.4, volume: true,
          });
        }
      }
    }

    // --- forest, strictly on lower verges beside the corridor --------------
    for (let i = 0; i < PROPS.treesPerBand; i++) {
      /* One slot of the band each, and anywhere inside it: thirty-two draws
         over the whole forty metres left three trunks abreast and then a gap
         the length of a bus, which no stand field asked for. */
      let z = z0 + ((i + rnd()) / PROPS.treesPerBand) * band;
      const half = corridorHalfAt(z);
      centersAt(z, centres);
      // Outside whichever branch is on that side, and — when the run has
      // forked — sometimes on the island between the two, which is what
      // makes an island read as a place rather than a gap
      const side = rnd() < 0.5 ? -1 : 1;
      // Half of them in a grand fork, whose islands are what tell its ways
      // apart from one wide piste
      const island = centres[0] !== centres[1]
        && rnd() < (waysAt(z, allWays).length > 2 ? 0.5 : 0.25);
      let x;
      if (island) {
        // From here this tree's pair is the island's own two ways
        centres[0] = islandAt(z)[0];
        centres[1] = isle[1];
        const gap = (centres[1] - centres[0]) / 2 - half;
        if (gap < 5.0) continue;
        x = (centres[0] + centres[1]) / 2 + (rnd() * 2 - 1) * (gap - 2.2);
      } else {
        const c = side < 0 ? centres[0] : centres[1];
        /* Strictly confined to the lower valley floor near the verge.
           Trees NEVER grow on the steep mountain slopes, flanks, or peaks.

           HOW DEEP the band goes is a field rather than a constant, and
           that is the other half of the tunnel fix. Sixteen metres on both
           sides for the whole run is a hedge of fixed thickness however
           the density inside it varies: the eye reads the OUTLINE, and the
           outline never moved. This one runs from a nine-metre fringe to a
           thirty-five-metre wood, keyed on z and on the side — the two
           verges are sampled a long way apart in the field's own space, so
           a deep wood on the left against a thin fringe on the right is an
           ordinary thing to ride past rather than a coincidence. */
        const depth = 9 + 34 * smoothstep(0.32, 0.74,
          noise2(z * 0.0026, side * 37.3, 421));
        // nearly even through the wood's depth: the old 1.35 put half of them
        // in its first third, a hedge along the piste with a thin wood behind
        x = c + side * (half + PROPS.verge + Math.pow(rnd(), 1.12) * depth);
      }
      const c = side < 0 ? centres[0] : centres[1];
      // Raised in step with the deepest the band above can reach; the old
      // twenty was the real ceiling on forest depth whatever asked for more.
      if (!island && Math.abs(x - c) > half + 50.0) continue;

      /* Whether anything grows here at all. The stand field is sampled at
         the tree's own position, so a clearing has an edge that runs across
         the hill wherever the field puts it instead of starting and stopping
         at a band boundary — without it the treeline is a uniform hedge. */
      const stand = FOREST.clearing + (1 - FOREST.clearing) * smoothstep(
        FOREST.standBand[0], FOREST.standBand[1],
        noise2(x * FOREST.standFreqX, z * FOREST.standFreqZ, FOREST.standSeed),
      );
      if (rnd() > stand * lineCover) continue;
      // Mostly small, with the odd one standing over them.
      const v = (rnd() * treePools.length) | 0;
      let s = lerp(FOREST.size[0], FOREST.size[1],
        Math.pow(rnd(), FOREST.sizeBias)) * lineScale;
      // …and once in a while a tree that got away with it. See `FOREST.veteran`.
      const vet = treeHeights[v] >= FOREST.veteran.from
        && rnd() < FOREST.veteran.chance;
      if (vet) {
        s = (lerp(FOREST.veteran.height[0], FOREST.veteran.height[1], rnd())
          / treeHeights[v]) * lineScale;
      }
      const radius = 0.5 + s * 0.45;
      /* THE VERGE IS MEASURED TO THE HULL, not to the trunk, and it has to be
         because the two are metres apart on the trees that matter. `verge` is
         a trunk's own girth of clearance, which is the whole answer for the
         stand — a full-size spruce carries a metre of collision circle — and
         no answer at all for a veteran: twenty-six metres of tree is a hull
         nearly two metres across, so a draw that put its trunk at the near end
         of the range hung the circle over the corduroy. A rider clipping
         nothing, on groomed snow, is exactly the promise this file makes.

         Pushed out rather than refused, because refusing thins the treeline at
         precisely the distance the eye reads it from. The push is away from the
         nearest centre line, which on an island means towards its middle — and
         if the island is too narrow to hold the hull from both branches at
         once, then there is no room and the tree does not grow there.

         The stand field above is still sampled at the drawn position and not
         at this one. It decides whether a tree grows in this part of the hill
         at all, over a wavelength of tens of metres; moving the trunk a metre
         inside that answer changes nothing about it, and re-sampling would
         cost a noise fetch on every tree to relocate a handful. */
      {
        // `centres` is already this row's pair; the nearer of the two is the
        // line the hull has to clear.
        const near = Math.abs(x - centres[0]) < Math.abs(x - centres[1])
          ? centres[0] : centres[1];
        const clear = half + PROPS.verge + radius + 0.4;
        if (Math.abs(x - near) < clear) {
          if (island && (centres[1] - centres[0]) * 0.5 < clear + 1.2) continue;
          x = near + (Math.sign(x - near) || side) * clear;
        }
      }
      /* Its room among the other trees is most of its crown: a stand's crowns
         meet, they do not grow through each other. On an island it stays
         where it was drawn or does not grow (either way is a piste). */
      const crownRoom = Math.min(6, Math.max(0.8, treeHeights[v] * s * 0.24)) * 0.66;
      // Anything tall enough to reach the cabins is felled under the lift; the young wood stays.
      if (treeHeights[v] * s * 1.2 > ROPE_CLEAR && underRope(x, z, crownRoom)) continue;
      {
        const nearC = Math.abs(x - centres[0]) < Math.abs(x - centres[1]) ? centres[0] : centres[1];
        const free = island
          ? (roomAt(x, z, crownRoom, radius, 'canopy') ? spot : null)
          : findRoom(x, z, crownRoom, radius, 'canopy', Math.sign(x - nearC) || side, 3900 + i);
        if (!free) { for (let k = 0; k < 5; k++) rnd(); continue; }
        if (!island) { x = free.x; z = free.z; }
        if (treeHeights[v] * s * 1.2 > ROPE_CLEAR && underRope(x, z, crownRoom)) continue;
      }
      const y = heightAt(x, z);
      const yaw = rnd() * TAU;
      const sy = s * (0.85 + rnd() * 0.35);
      const normal = treeLean(x, z, y, rnd);
      // Trees never grow on steep mountain slopes
      if (normal.y < 0.88) continue;
      const colour = castOf(treeBare[v], v, rnd(), tint);
      if (hash2(b, 3800 + i, 239) > density) continue;
      if (!clearOfBandHazards(x, z, radius, bandHazards, 2.0) || occupied(x, z)) continue;
      const bed = beddedTreeY(x, z, y, treeHeights[v], s, sy);
      /* And no two crowns the same round: each is stretched a little one
         way across and pinched the other, turned with the tree, so the same
         model met twice is two shapes. */
      const oval = 0.12 * (hash2(b, 3800 + i, 251) * 2 - 1);
      if (!treePools[v].addOnSlope(x, bed, z, yaw, s * (1 + oval), sy, s * (1 - oval), normal, colour)) continue;
      /* `canopy` is the crown's radius, for the occlusion field the snow
         reads (canopy.js): a conifer's lowest whorl reaches about a quarter
         of its height out from the trunk. A bare snag hides much less sky
         than a needled crown of the same size. */
      /* A volume, like the rocks: held out of rather than passed through.
         As a trigger a trunk answered once — a fall at 20 m/s carried the
         body on through it at twelve, `fall` keeping the speed the rider
         brought, and a rider who got up from it, or steered back into one
         already grazed, rode straight through the tree. */
      const trunk = {
        x, z, r: 0, kind: HARD, top: 99, volume: true,
        canopy: Math.min(6, Math.max(0.8, treeHeights[v] * sy * 0.24)),
        canopyDensity: treeBare[v] ? 0.35 : 1,
        fit: [fitTrunk, v, s, sy, oval, y - bed, x, z, normal.x / normal.y, normal.z / normal.y],
      };
      fitTrunk(trunk);
      solids.push(trunk);
      claim(x, z, crownRoom, radius, 'canopy');
    }

    /* --- continuous vegetation biomes -----------------------------------

       Dedicated hash channels make these loops independent of the forest,
       gates. A fixed candidate budget is filtered by smooth ecology
       weights, so density changes continuously even though instances are
       rewritten only at an invisible streamed boundary. */
    for (let i = 0; i < BIOMES.plantCandidates; i++) {
      let z = z0 + hash2(b, 3200 + i, 211) * band;
      const side = hash2(b, 3220 + i, 211) < 0.5 ? -1 : 1;
      const distance = lerp(1.2, 75, Math.pow(hash2(b, 3240 + i, 211), 1.25));
      let x = vergeXAt(
        z, side, distance,
        hash2(b, 3260 + i, 211), hash2(b, 3280 + i, 211),
      );
      if (occupied(x, z)) continue;
      ecologyAt(x, z, eco);

      /* Multi-scale procedural density: alternating groves, tight clumps & clearings */
      const groveNoise = noise2(x * 0.022, z * 0.016, 733);
      const clumpNoise = Math.pow(0.5 + 0.5 * snoise2(x * 0.075, z * 0.075, 419), 2.2);
      const sideAsymmetry = 0.5 + 0.5 * snoise2(z * 0.009, side * 12.0, 911);
      const dynamicDensity = clamp01(
        (0.12 + 0.55 * groveNoise + 0.48 * clumpNoise) * (0.45 + 0.55 * sideAsymmetry) * density
      );

      const cover = clamp01(0.15 + 0.70 * Math.max(
        eco.alpine, eco.heath * 0.78, eco.exposure * 0.65,
      ));
      if (hash2(b, 3300 + i, 211) > cover * dynamicDensity) continue;
      const pv = Math.floor(hash2(b, 3210 + i, 211) * plantPools.length);
      const s = lerp(0.60, 1.65, hash2(b, 3320 + i, 211)) * (0.85 + 0.35 * clumpNoise);
      // a patch's own width from the next patch, and out of every trunk and stone
      const free = findRoom(x, z, 0.8 * s, 0.45 * s, 'low', side, 3380 + i);
      if (!free || occupied(free.x, free.z)) continue;
      x = free.x;
      z = free.z;
      const y = heightAt(x, z) - 0.02;
      const sy = s * lerp(0.78, 1.22, hash2(b, 3360 + i, 211));
      const yaw = hash2(b, 3340 + i, 211) * TAU;
      const normal = setFloraNormal(x, z);
      if (!plantPools[pv].addOnSlope(x, y, z, yaw, s, sy, s, normal)) continue;
      solids.push(softSolid(plantHulls, pv, x, y, z, yaw, s, sy, normal,
        'plant', PROPS.shrubDrag * 0.5));
      claim(x, z, 0.8 * s, 0.45 * s, 'low');
    }

    for (let i = 0; i < BIOMES.shrubCandidates; i++) {
      let z = z0 + hash2(b, 3000 + i, 223) * band;
      const side = hash2(b, 3020 + i, 223) < 0.5 ? -1 : 1;
      const distance = lerp(1.8, 85, Math.pow(hash2(b, 3040 + i, 223), 1.2));
      let x = vergeXAt(
        z, side, distance,
        hash2(b, 3060 + i, 223), hash2(b, 3080 + i, 223),
      );
      if (occupied(x, z)) continue;
      ecologyAt(x, z, eco);

      /* Multi-scale procedural density: dense alpine thickets vs open snowy basins */
      const groveNoise = noise2(x * 0.020, z * 0.015, 617);
      const thicketNoise = Math.pow(0.5 + 0.5 * snoise2(x * 0.065, z * 0.065, 827), 2.0);
      const sideAsymmetry = 0.5 + 0.5 * snoise2(z * 0.008, side * 10.0, 353);
      const dynamicDensity = clamp01(
        (0.10 + 0.58 * groveNoise + 0.50 * thicketNoise) * (0.40 + 0.60 * sideAsymmetry) * density
      );

      const shrubCover = clamp01(0.15 + 0.72 * Math.max(
        eco.heath, eco.understory, eco.avalanche * 0.45, eco.alpine * 0.35,
      ));
      if (hash2(b, 3100 + i, 223) > shrubCover * dynamicDensity) continue;
      const pick = hash2(b, 3120 + i, 223);
      let v = pick < SHRUB_PICK[0] ? 0 : pick < SHRUB_PICK[1] ? 1 : 2;
      if (v === 2 && eco.stand * down < 0.25) v = 0;
      const s = lerp(0.70, 1.85, hash2(b, 3140 + i, 223)) * (0.85 + 0.35 * thicketNoise);
      const free = findRoom(x, z, 1.0 * s, 0.6 * s, 'low', side, 3190 + i);
      if (!free || occupied(free.x, free.z)) continue;
      x = free.x;
      z = free.z;
      const y = heightAt(x, z) - 0.05;
      const sy = s * lerp(0.80, 1.30, hash2(b, 3180 + i, 223));
      const yaw = hash2(b, 3160 + i, 223) * TAU;
      const normal = setFloraNormal(x, z);
      if (!shrubPools[v].addOnSlope(x, y, z, yaw, s, sy, s, normal)) continue;
      solids.push(softSolid(shrubHulls, v, x, y, z, yaw, s, sy, normal, 'shrub'));
      claim(x, z, 1.0 * s, 0.6 * s, 'low');
    }

    /* THE TRACKSIDE FLORA. Small plants and stones along the run, in clumps
       and runs with bare stretches between: off the groomed piste — a
       groomer leaves nothing standing, so only a rare tuft survives in its
       last metre or two — and out across the verge and the terrain beyond,
       thickest near the edge where the rider can see them. They are drawn a
       little over life size, because the point of them is to be seen from
       the board. Which plant grows where follows the
       ground: alpenrose, bilberry and juniper in the heath and under trees,
       with rowan saplings, rose canes and fern; the thistle, the umbels and
       the gentian's stalks on open alpine meadow, stones where the
       rock comes near the surface, the grass nearly everywhere.

       None of it is a solid. These are for the eye: a rider runs through a
       grass tuft or over a thistle as they would on the real hill, so
       nothing is pushed into `solids` and no hazard, gate or line has to
       make room for them. */
    // One channel, a salt per draw: ninety candidates would otherwise run
    // into each other's channels, and a thistle's place would be its
    // neighbour's choice of side.
    for (let i = 0; i < BIOMES.decorCandidates; i++) {
      const z = z0 + hash2(b, 4700 + i, 271) * band;
      const side = hash2(b, 4700 + i, 272) < 0.5 ? -1 : 1;
      // from two metres inside the groomed edge to thirty out, most of them near it
      const distance = lerp(-2, 30, Math.pow(hash2(b, 4700 + i, 273), 1.3));
      const x = vergeXAt(z, side, distance, hash2(b, 4700 + i, 274), hash2(b, 4700 + i, 275));
      if (occupied(x, z) || inStone(x, z)) continue;
      // the groomed snow keeps one in ten that land on it; the rest is open ground
      const surf = getTerrainMaterialAt(x, z);
      const soft = distance < 0 ? 0.1 : clamp01((1 - surf.groomed) * 1.9);
      const rocky = surf.rock;
      ecologyAt(x, z, eco);
      const runs = Math.pow(0.5 + 0.5 * snoise2(z * 0.045, side * 17.0 + x * 0.02, 557), 1.4);
      if (hash2(b, 4700 + i, 276) > soft * (0.3 + 0.7 * runs) * density) continue;
      const open = clamp01(0.25 + Math.max(eco.alpine, eco.exposure * 0.8));
      const sheltered = clamp01(0.2 + Math.max(eco.heath, eco.understory));
      // seed grass, silver thistle, umbels, alpenrose, bilberry, juniper, stones,
      // rowan, gentian, rosehip, fern
      const weights = [0.9, 0.45 * open, 0.55 * open, 0.5 * sheltered, 0.45 * sheltered,
        0.4 * Math.max(sheltered, eco.exposure), 0.35 + 1.4 * rocky,
        0.3 * sheltered, 0.4 * open, 0.3 * sheltered, 0.5 * eco.understory];
      let pick = hash2(b, 4700 + i, 277) * weights.reduce((a, w) => a + w, 0);
      let v = 0;
      while (v < weights.length - 1 && pick > weights[v]) pick -= weights[v++];
      const s = lerp(1.1, 1.9, hash2(b, 4700 + i, 278));
      const sy = s * lerp(0.85, 1.2, hash2(b, 4700 + i, 279));
      const yaw = hash2(b, 4700 + i, 280) * TAU;
      decorPools[v].addOnSlope(x, heightAt(x, z) - 0.03 * s, z, yaw, s, sy, s, setFloraNormal(x, z));
      // …and the rest of its clump, a stride or so away, each its own size
      const clump = 1 + Math.floor(hash2(b, 4700 + i, 281) * DECOR_CLUMP[v]);
      for (let k = 1; k < clump; k++) {
        const a = hash2(b, 4700 + i * 4 + k, 282) * TAU;
        const r = s * lerp(0.45, 1.3, hash2(b, 4700 + i * 4 + k, 283));
        const cx = x + Math.cos(a) * r;
        const cz = z + Math.sin(a) * r;
        const cs = s * lerp(0.6, 1.0, hash2(b, 4700 + i * 4 + k, 284));
        decorPools[v].addOnSlope(cx, heightAt(cx, cz) - 0.03 * cs, cz,
          hash2(b, 4700 + i * 4 + k, 285) * TAU, cs, cs * sy / s, cs, setFloraNormal(cx, cz));
      }
    }

    /* THE GROUND COVER. The same grass and bilberry again, in lighter cuts
       and far more of them, over the ground either side of the run: patches
       of meadow showing through wherever the snow lies thin, thick in some
       stretches and gone in others. Off the piste — the groomed snow keeps
       only the odd tuft at its very edge. Every one a different size — from
       a few blades to a tussock as high as a knee — turned and leaning its
       own way, so that hundreds of copies of two plants never read as a
       pattern. Decoration again: nothing here is a solid. */
    for (let i = 0; i < BIOMES.coverCandidates; i++) {
      const z = z0 + hash2(b, 5200 + i, 301) * band;
      const side = hash2(b, 5200 + i, 302) < 0.5 ? -1 : 1;
      const distance = lerp(-1.5, 40, Math.pow(hash2(b, 5200 + i, 303), 1.15));
      const x = vergeXAt(z, side, distance, hash2(b, 5200 + i, 304), hash2(b, 5200 + i, 305));
      if (occupied(x, z) || inStone(x, z)) continue;
      const surf = getTerrainMaterialAt(x, z);
      const soft = distance < 0 ? 0.1 : (1 - surf.rock * 0.6);
      const meadow = Math.pow(0.5 + 0.5 * snoise2(x * 0.06, z * 0.06, 991), 1.5);
      if (hash2(b, 5200 + i, 306) > soft * (0.25 + 0.75 * meadow) * density) continue;
      ecologyAt(x, z, eco);
      const v = COVER_FIRST
        + (hash2(b, 5200 + i, 307) < 0.25 + 0.3 * Math.max(eco.heath, eco.understory) ? 1 : 0);
      const clump = 1 + Math.floor(hash2(b, 5200 + i, 308) * COVER_CLUMP_MAX);
      for (let k = 0; k < clump; k++) {
        const a = hash2(b, 5200 + i * 4 + k, 309) * TAU;
        const r = k === 0 ? 0 : lerp(0.3, 1.1, hash2(b, 5200 + i * 4 + k, 310));
        const cx = x + Math.cos(a) * r;
        const cz = z + Math.sin(a) * r;
        const cs = lerp(0.7, 2.2, Math.pow(hash2(b, 5200 + i * 4 + k, 311), 1.3));
        const sy = cs * lerp(0.75, 1.3, hash2(b, 5200 + i * 4 + k, 312));
        // its own lean, up to fifteen degrees off the snow's normal
        const tilt = hash2(b, 5200 + i * 4 + k, 313) * TAU;
        const lean = 0.26 * hash2(b, 5200 + i * 4 + k, 314);
        const n = setFloraNormal(cx, cz);
        n.x += Math.cos(tilt) * lean;
        n.z += Math.sin(tilt) * lean;
        n.normalize();
        decorPools[v].addOnSlope(cx, heightAt(cx, cz) - 0.03 * cs, cz,
          hash2(b, 5200 + i * 4 + k, 315) * TAU, cs, sy, cs, n);
      }
    }

    // --- the young forest -------------------------------------------------
    for (let i = 0; i < YOUNG.candidates; i++) {
      let z = z0 + hash2(b, 4100 + i, 241) * band;
      const side = hash2(b, 4120 + i, 241) < 0.5 ? -1 : 1;
      const draw = hash2(b, 4140 + i, 241);
      const tall = lerp(YOUNG.height[0], YOUNG.height[1],
        Math.pow(hash2(b, 4160 + i, 241), YOUNG.heightBias)) * lineScale;
      /* A fir wants the stand's shelter and a pine takes what is left:
         exposed shoulders, and the high run above the closed forest. */
      const probeX = outerEdgeAt(z, side) + side * YOUNG.far * Math.pow(draw, 1.6);
      ecologyAt(probeX, z, eco);
      const edge = 4 * eco.stand * (1 - eco.stand);
      const pine = hash2(b, 4180 + i, 241)
        < clamp01(0.20 + 0.45 * eco.exposure + 0.45 * eco.alpine - 0.35 * eco.understory);
      const v = (pine ? 3 : 0) + Math.min(2, Math.floor(hash2(b, 4200 + i, 241) * 3));
      const spec = SAPLINGS[v];
      const krummholz = pine && eco.alpine > 0.45
        ? lerp(YOUNG.krummholz[0], YOUNG.krummholz[1], hash2(b, 4220 + i, 241)) : 1;
      const sy = (tall / spec.H) / Math.sqrt(krummholz);
      const sxz = (tall / spec.H) * krummholz;
      const crown = spec.R * sxz;
      // Clear of the corduroy by the crown's own reach, like the trees.
      const distance = YOUNG.near + crown + (YOUNG.far - YOUNG.near) * Math.pow(draw, 1.6);
      let x = vergeXAt(z, side, distance,
        hash2(b, 4240 + i, 241), hash2(b, 4260 + i, 241));
      const cover = clamp01(0.08 + 0.50 * edge * (0.4 + 0.6 * down)
        + 0.30 * eco.understory + 0.32 * eco.alpine + 0.12 * eco.avalanche);
      if (hash2(b, 4280 + i, 241) > cover * density) continue;
      {
        // A young tree keeps its crown clear of the other crowns, old and young.
        const free = findRoom(x, z, Math.max(0.5, crown * 0.8), 0.3, 'canopy', side, 4360 + i);
        if (!free) continue;
        x = free.x;
        z = free.z;
      }
      if (!clearOfBandHazards(x, z, crown, bandHazards, 1.0) || occupied(x, z)) continue;
      const ground = heightAt(x, z);
      normalFrom(heightAt, x, z, floraNormal);
      floraNormal.lerp(worldUp, 0.82).normalize();
      // Standing in the snow rather than on it: the foot of a young tree is
      // buried by the same drift that buries everything else.
      const y = ground - tall * 0.05;
      const yaw = hash2(b, 4300 + i, 241) * TAU;
      const lift = 0.86 + 0.26 * hash2(b, 4320 + i, 241);
      tint.setRGB(lift * (0.94 + 0.08 * hash2(b, 4340 + i, 241)), lift, lift * 1.02);
      if (!saplingPools[v].addOnSlope(x, y, z, yaw, sxz, sy, sxz, floraNormal, tint)) continue;
      solids.push({
        x, z, r: Math.max(0.28, crown * 0.55), type: 'sapling', kind: SOFT,
        top: y + spec.H * sy, drag: PROPS.shrubDrag * 0.85,
        // A young tree's crown shades the snow under it too (canopy.js).
        canopy: crown, canopyDensity: 0.7,
      });
      claim(x, z, Math.max(0.5, crown * 0.8), 0.3, 'canopy');
    }

    // --- deadwood ---------------------------------------------------------
    /* Logs only fall where there was forest to drop them, and they are
       solid: a buried trunk is exactly what a rider carving the verge finds.
       Low enough to jump, and their collision is a capsule of three circles
       along the trunk rather than one disc as long as the log. */
    for (let i = 0; i < DEADWOOD.logCandidates; i++) {
      const z = z0 + 4 + hash2(b, 4400 + i, 251) * (band - 8);
      const side = hash2(b, 4410 + i, 251) < 0.5 ? -1 : 1;
      const distance = lerp(DEADWOOD.logNear, DEADWOOD.logFar,
        Math.pow(hash2(b, 4420 + i, 251), 1.1));
      const x = outerEdgeAt(z, side) + side * distance;
      if (occupied(x, z)) continue;
      ecologyAt(x, z, eco);
      const woods = eco.stand * (0.25 + 0.75 * down) * lineCover;
      if (hash2(b, 4430 + i, 251) > woods * 0.55 * density) continue;
      const v = hash2(b, 4440 + i, 251) < 0.58 ? 0 : 1;
      const spec = DEADWOOD.logs[v];
      const scale = lerp(spec.scale[0], spec.scale[1], hash2(b, 4450 + i, 251));
      const half = spec.length * 0.5 * scale;
      if (!clearOfBandHazards(x, z, half, bandHazards, 1.5)) continue;
      // Only where the ground is gentle enough to hold one: on a steep bank
      // a trunk slides, and one drawn lying on it reads as sticking out of
      // the snow. And across the slope rather than down it — a tree that
      // comes down a hillside ends up along the contour.
      normalFrom(heightAt, x, z, bankNormal);
      if (bankNormal.y < 0.93) continue;
      const across = courseYawAt(z, side) + Math.PI / 2;
      const yaw = across + (hash2(b, 4460 + i, 251) - 0.5) * 1.0;
      const y = heightAt(x, z) - spec.height * spec.bury * scale;
      const ax = Math.cos(yaw);
      const az = -Math.sin(yaw);
      const r = Math.max(0.42, spec.radius * scale * 1.35);
      // A fallen trunk lies between the standing ones, not through them.
      let lies = true;
      for (let k = -1; k <= 1 && lies; k++) {
        lies = roomAt(x + ax * half * 0.62 * k, z + az * half * 0.62 * k, r + 0.3, r + 0.3, 'hard');
      }
      if (!lies) continue;
      if (!logPools[v].addOnSlope(x, y, z, yaw, scale, scale, scale, bankNormal)) continue;
      for (let k = -1; k <= 1; k++) {
        claim(x + ax * half * 0.62 * k, z + az * half * 0.62 * k, r + 0.3, r + 0.3, 'hard');
      }
      const top = y + spec.height * scale;
      const contact = { hit: false };
      for (let k = -1; k <= 1; k++) {
        solids.push({
          x: x + ax * half * 0.62 * k, z: z + az * half * 0.62 * k,
          r, type: 'log', kind: JUMPABLE, top, cameraPad: 0.3, volume: true, contact,
        });
      }
    }

    /* Branches the snow broke off: scatter under and around the stands,
       lying flat and half buried. Decoration only — no collider, no shadow. */
    for (let i = 0; i < DEADWOOD.branchCandidates; i++) {
      const z = z0 + hash2(b, 4500 + i, 257) * band;
      const side = hash2(b, 4520 + i, 257) < 0.5 ? -1 : 1;
      const distance = lerp(DEADWOOD.branchNear, DEADWOOD.branchFar,
        Math.pow(hash2(b, 4540 + i, 257), 1.15));
      const x = vergeXAt(z, side, distance,
        hash2(b, 4560 + i, 257), hash2(b, 4580 + i, 257));
      if (occupied(x, z)) continue;
      ecologyAt(x, z, eco);
      if (hash2(b, 4600 + i, 257) > (0.10 + 0.75 * eco.stand * down) * density) continue;
      const v = Math.min(2, Math.floor(hash2(b, 4620 + i, 257) * 3));
      const scale = lerp(1.0, 1.8, hash2(b, 4640 + i, 257));
      normalFrom(heightAt, x, z, floraNormal);
      branchPools[v].addOnSlope(x, heightAt(x, z) - 0.02, z,
        hash2(b, 4660 + i, 257) * TAU, scale, scale, scale, floraNormal);
    }

    // --- race gates ---------------------------------------------------------
    /* A panel either side of the racing line, on the slots the terrain's
       own guide is drawn through — so every gate stands mid-corduroy on the
       groomed ribbon, at a rhythm no band rebuild can disturb, alternating
       red and blue the way a set course reads. The panels turn with the
       line, and the gate is scored across `PROPS.gateHalf` either side of
       it exactly as it is drawn. */
    for (const slot of gateSlotsIn(z0, z0 + band, gateSlots)) {
      const colour = slot.k % 2 === 0 ? gateRed : gateBlue;
      const dx = guideAt(slot.z - 2) - guideAt(slot.z + 2);
      const yaw = Math.atan2(-dx, 4);
      for (const side of [-1, 1]) {
        const x = slot.x + side * PROPS.gateHalf;
        const y = heightAt(x, slot.z) - 0.02;
        gatePanels.add(x, y, slot.z, side < 0 ? yaw + Math.PI : yaw, 1, 1, 1, colour);
      }
      gates.push({
        x: slot.x, z: slot.z, half: PROPS.gateHalf,
        taken: takenGates.has(slot.z),
      });
    }

    // --- side-hit markers ----------------------------------------------------
    /* A side hit is the one piece of the run that invites a rider off the
       corduroy (see `sideHitFor` in terrain.js), and a lip you cannot see
       coming is the ambush the knolls were banished from the corridor for.
       So each carries a waymark — the same red-and-white pole the groomed
       edge already uses, from the same pool — planted just outside the
       crest's outer end, a board length above it, where it reads from the
       approach and stands clear of the line anyone would ride over the lip.
       Pass-through like every waymark, and positioned by the terrain's own
       slot hash, so a rebuild plants it exactly where it was. */
    for (const hit of sideHitsIn(z0, z0 + band, sideHitMarks)) {
      const x = hit.x + hit.side * (hit.halfWidth * 0.9 + 0.8);
      const z = hit.z + 1.5;
      const dx = guideAt(z - 2) - guideAt(z + 2);
      waymarks.add(x, heightAt(x, z) + 0.03, z, Math.atan2(-dx, 4), 1, 1, 1);
    }
  }

  /* Which gates the run has already crossed, by their slot z — deterministic
     per seed, so the same gate gets the same key on every rebuild. Without
     this a rebuild re-pushed every gate with `taken: false`, and since a
     rebuild happens every band, about a third of the gates just passed
     re-lit from their dimmed ember to full brightness behind the rider. */
  const takenGates = new Set();
  /* A band's density is fixed when it first enters the streamed window.
     Keeping it thereafter means a change of speed only affects newly created
     scenery instead of making nearby trees pop in and out. */
  const spacingByBand = new Map();

  /* One placed band's complete contribution, captured straight out of the
     pools it just wrote into — no instrumentation on the write path, just a
     slice of each instance buffer between the marks taken either side of
     `place`. See the long note in `rebuild`. */
  const bandCache = new Map();

  function snapshotBand(spacing, startN, solidFrom, gateFrom) {
    const poolData = [];
    for (let i = 0; i < allPools.length; i++) {
      const pool = allPools[i];
      const from = startN[i];
      const count = pool.n - from;
      if (count <= 0) { poolData.push(null); continue; }
      const colors = pool.tinted && pool.mesh.instanceColor
        ? pool.mesh.instanceColor.array.slice(from * 3, pool.n * 3)
        : null;
      poolData.push({
        m: pool.mesh.instanceMatrix.array.slice(from * 16, pool.n * 16),
        c: colors,
      });
    }
    return {
      spacing,
      pools: poolData,
      solids: solids.slice(solidFrom),
      gates: gates.slice(gateFrom),
    };
  }

  // One reused map for the contact re-sharing below; never escapes a replay.
  const contactRemap = new Map();

  function replayBand(rec, wantDecor = true, wantScrub = true) {
    for (let i = 0; i < allPools.length; i++) {
      if ((!wantDecor && isDecorPool[i]) || (!wantScrub && isScrubPool[i])) continue;
      const data = rec.pools[i];
      if (!data) continue;
      const pool = allPools[i];
      const want = data.m.length / 16;
      // The order differs from the order it was captured in, so a pool can
      // run out here where it did not before. Dropping the tail is the same
      // thing a full rebuild does, and for the same reason: the far ones go.
      const room = pool.capacity - pool.n;
      const count = want < room ? want : room;
      if (count <= 0) continue;
      const src = count === want ? data.m : data.m.subarray(0, count * 16);
      pool.mesh.instanceMatrix.array.set(src, pool.n * 16);
      if (data.c && pool.mesh.instanceColor) {
        const cs = count === want ? data.c : data.c.subarray(0, count * 3);
        pool.mesh.instanceColor.array.set(cs, pool.n * 3);
      }
      pool.n += count;
    }
    /* Fresh objects: `collide` writes `hit` onto these, and a shared one
       would carry that into every later rebuild. The spread alone was not
       enough for that, twice over. The snapshot's records ARE the live
       objects of the band that was on screen when it was captured — `slice`
       copies the array, not its entries — so a shrub brushed or a trunk
       grazed after the capture wrote `hit: true` straight into the cache,
       and every replay of that band restored the prop pre-struck: silent to
       ride through, permanently inert. And a fence's cells share one
       `contact` record so a strike counts once per fence — spread copies the
       *reference*, which stitched every replay of the band (and the cached
       original) into one contact whose `hit` never reset. Both transients
       are cleared here, and shared contacts are re-shared per replay. */
    contactRemap.clear();
    for (let i = 0; i < rec.solids.length; i++) {
      const s = { ...rec.solids[i], hit: false, grazed: false };
      if (s.contact) {
        let fresh = contactRemap.get(s.contact);
        if (!fresh) {
          fresh = { hit: false };
          contactRemap.set(s.contact, fresh);
        }
        s.contact = fresh;
      }
      solids.push(s);
    }
    for (let i = 0; i < rec.gates.length; i++) {
      const g = rec.gates[i];
      gates.push({ ...g, taken: takenGates.has(g.z) });
    }
  }

  function rebuild(riderZ, currentSpacing) {
    allPools.forEach((p) => p.begin());
    solids.length = 0;
    for (let i = 0; i < gates.length; i++) {
      if (gates[i].taken) takenGates.add(gates[i].z);
    }
    // Passed gates scroll uphill and out of the stream; their keys must not
    // accumulate for the length of an endless run.
    if (takenGates.size > 256) {
      const horizon = riderZ + (behind + 2) * band;
      for (const zKey of takenGates) if (zKey > horizon) takenGates.delete(zKey);
    }
    gates.length = 0;

    /* Nearest band first, spiralling outward, rather than a straight sweep
       from behind to ahead. Every band is generated from its own seed, so the
       order changes nothing about the mountain — but it means the instances
       standing near the rider occupy the low indices of every pool, and the
       shadow pass can draw the smallest safe prefix selected from the
       pre-recorded ring ends. It also means that if a pool ever runs out of
       capacity, the trees dropped are the far ones, which is the right way
       round. */
    const bi = Math.floor(riderZ / band);
    /* THE SAME BAND, PLACED ONCE.

       This used to run `place` for all eighteen streamed bands on every
       forty-metre crossing, and `place` is the expensive half of this file:
       a couple of thousand candidates, each costing terrain height samples
       and several noise fields. Profiled, that was a 5.6-21.8 ms stall
       roughly every 1.7 seconds of riding - the one clean, recurring,
       self-inflicted hitch in the frame clock.

       Almost none of that work was new. Crossing one boundary retires one
       band and admits one; the other seventeen are the same ground, and a
       band is a pure function of its index and the world seed, so what they
       produce cannot have changed. What DOES change is where each lands in
       the pools, because the fill order is nearest-first so the shadow pass
       can draw a prefix - and re-ordering is all it ever needed.

       So a placed band keeps a snapshot of exactly what it wrote: the slice
       of each pool's instance matrices and colours, and the descriptors of
       the solids and gates it contributed. Replaying is then a typed-array
       copy into whatever offset the new order gives it, at no noise cost.
       Only a genuinely new band pays for `place`.

       Two details keep the semantics identical to a full rebuild. Solids are
       CLONED on replay rather than shared, because `collide` marks them with
       `hit` and a shared object would carry that mark into the next rebuild
       - a tree struck once would never be struck again. And a gate's `taken`
       is recomputed from `takenGates` rather than restored, which is exactly
       what `place` does, so passing and re-opening gates behave as before. */
    const placeRemembered = (b, wantDecor = true, wantScrub = true) => {
      let spacing = spacingByBand.get(b);
      if (spacing === undefined) {
        spacing = currentSpacing;
        spacingByBand.set(b, spacing);
      }
      const cached = bandCache.get(b);
      if (cached && cached.spacing === spacing) {
        replayBand(cached, wantDecor, wantScrub);
        return;
      }
      const startN = [];
      for (let i = 0; i < allPools.length; i++) startN.push(allPools[i].n);
      const solidFrom = solids.length;
      const gateFrom = gates.length;
      place(b, spacing);
      bandCache.set(b, snapshotBand(spacing, startN, solidFrom, gateFrom));
      if (!wantDecor || !wantScrub) {
        for (let i = 0; i < allPools.length; i++) {
          if ((!wantDecor && isDecorPool[i]) || (!wantScrub && isScrubPool[i])) allPools[i].n = startN[i];
        }
      }
    };
    // Partition each pool into [near-ahead 0..nearAheadRings][behind 1..behind][far-ahead]
    // so both camera frustum culling and shadow passes submit contiguous prefixes.
    for (let k = 0; k <= nearAheadRings; k++) {
      placeRemembered(bi - k, k <= DECOR_RINGS, true);
      for (let i = 0; i < prefixPools.length; i++) prefixPools[i].aheadEnds[k] = prefixPools[i].n;
    }
    for (let i = 0; i < prefixPools.length; i++) prefixPools[i].behindEnds[0] = prefixPools[i].aheadEnds[nearAheadRings];
    for (let k = 1; k <= behind; k++) {
      placeRemembered(bi + k, k <= DECOR_RINGS, k <= TREE_RINGS);
      for (let i = 0; i < prefixPools.length; i++) prefixPools[i].behindEnds[k] = prefixPools[i].n;
    }
    for (let k = nearAheadRings + 1; k <= ahead; k++) {
      placeRemembered(bi - k, false, false);
    }

    allPools.forEach((p) => p.end());
    // Near trees stop at the end of Section 2; far-forest impostors take rings >= 3 in one draw call.
    if (forestLod) {
      for (let i = 0; i < treePools.length; i++) {
        const p = treePools[i];
        p.mesh.count = Math.min(p.mesh.count, p.behindEnds[behind]);
      }
      fillFarForest();
    }

    const first = bi - ahead;
    const last = bi + behind;
    for (const b of spacingByBand.keys()) {
      if (b < first || b > last) spacingByBand.delete(b);
    }
    // The cache is bounded by the same window, plus a little slack so a
    // rider drifting back and forth over one boundary does not keep paying
    // to re-place the band they just left.
    for (const b of bandCache.keys()) {
      if (b < first - 2 || b > last + 2) bandCache.delete(b);
    }
    solidIndex.rebuild();
  }

  /* The next band down, placed a few frames before the crossing that needs
     it. Placing one is the larger half of a rebuild, and both in one frame
     was a hitch every forty metres. It is written past the end of what is
     drawn, copied into the cache and forgotten; a pool with no room left for
     all of it would cache a band with holes, so that one waits its turn. */
  function placeAhead(b, currentSpacing) {
    const spacing = spacingByBand.get(b) ?? currentSpacing;
    const startN = allPools.map((p) => p.n);
    const solidFrom = solids.length;
    const gateFrom = gates.length;
    place(b, spacing);
    if (allPools.every((p) => p.n < p.capacity)) {
      spacingByBand.set(b, spacing);
      bandCache.set(b, snapshotBand(spacing, startN, solidFrom, gateFrom));
    }
    allPools.forEach((p, i) => { p.n = startN[i]; });
    solids.length = solidFrom;
    gates.length = gateFrom;
  }

  /* Where the dissolve before the streaming edge finishes — see FRAG_STREAM
     in shading.js. The nearest the far edge of the window can ever be is
     `ahead` whole bands in front of the rider (when they are at the downhill
     end of their own band), less the two-metre dead band on a crossing;
     `STREAM_GUARD` sits inside that, so the fade is complete on ground that
     has always already been filled. It moves with the rider continuously,
     never a band at a time, which is what keeps the fade from stepping. */
  const STREAM_GUARD = 6;
  const STREAM_FADE = 200;
  const streamEdge = shading.uniforms?.uStreamEdge?.value || null;
  function setStreamEdge(riderZ) {
    if (streamEdge) streamEdge.set(riderZ - (ahead * band - STREAM_GUARD), STREAM_FADE);
  }

  function update(riderZ, spacing = 1) {
    setStreamEdge(riderZ);
    const bi = Math.floor(riderZ / band);
    if (bi === currentBand) {
      if (bi !== aheadOf && riderZ < (bi + 0.5) * band) {
        aheadOf = bi;
        if (!bandCache.has(bi - ahead - 1)) placeAhead(bi - ahead - 1, Math.max(1, spacing));
      }
      return;
    }
    /* Two metres of dead band on the boundary just crossed. A full rebuild
       regenerates all eighteen streamed bands in one frame, which is fine
       forty metres apart and pathological when a tumble bounces back and
       forth across one exact boundary — that was a rebuild per frame for as
       long as the bouncing lasted. The band the content actually needs is
       streamed eleven ahead, so arriving two metres late costs nothing. */
    if (!Number.isNaN(currentBand)) {
      const edge = (bi > currentBand ? currentBand + 1 : currentBand) * band;
      if (Math.abs(riderZ - edge) < 2) return;
    }
    currentBand = bi;
    rebuild(riderZ, Math.max(1, spacing));
  }

  /* A restart lays the window out afresh around a rider standing still, at
     the density asked for. A band otherwise keeps the density it streamed in
     with, so replaying the ones frozen at the speed they were passed at,
     beside ones placed fresh, would stripe the forest round the checkpoint.
     Re-placing the stale ones is paid once, on a restart, and never on a fall
     — see `rearm`. */
  function reset(riderZ, spacing = 1) {
    setStreamEdge(riderZ);
    const want = Math.max(1, spacing);
    for (const [b, s] of spacingByBand) if (s !== want) spacingByBand.delete(b);
    currentBand = Math.floor(riderZ / band);
    rebuild(riderZ, want);
  }

  /* After a fall everything is solid again, and nothing more. It used to
     re-place the window at full density as well — three bands at once and
     then a full rebuild a frame for the rest, twenty-nine back to back after
     a fall at speed. New bands take the density `update` is given — full
     while the rider is down — so the window refills from its far edge, where
     the stream fade hides the change. */
  function rearm() {
    for (let i = 0; i < solids.length; i++) {
      const s = solids[i];
      s.hit = false;
      if (s.contact) s.contact.hit = false;
    }
  }

  /* The frame's wind, handed over once by the caller. The time wraps at 200π
     — see the note beside `SWAY` — and everything reading these uniforms
     shares the same records, so this is the whole cost of animating the
     forest and every flag on it. */
  function setAir(dt, windX, windZ) {
    air.uAirTime.value = (air.uAirTime.value + dt) % 628.3185307;
    air.uAirWind.value.set(windX, windZ);
    // Wind changes the flag's rate from here onward, never the phase of its
    // entire elapsed history. A whole-turn wrap keeps long runs continuous.
    air.uFlagPhase.value = (air.uFlagPhase.value
      + dt * (4.6 + 0.35 * Math.min(air.uAirWind.value.length(), 18))) % TAU;
    // The gust cells ride the wind at its own speed. Each axis wraps at the
    // wavelength its wave is sampled with, so the wrap is a whole cycle.
    const d = air.uAirDrift.value;
    d.set(
      (((d.x + windX * dt) % GUST_X) + GUST_X) % GUST_X,
      (((d.y + windZ * dt) % GUST_Z) + GUST_Z) % GUST_Z,
    );
  }

  /* Everything downhill of a point is an unridden course again.

     A restart resumes from the last gate taken, which is uphill of every gate
     the rider had reached by the time they asked for it — and those gates
     carry a `taken` that outlives the reset, because the key set exists
     precisely so a band rebuild cannot forget one. Left standing, the replay
     would ride past its own first few gates scoring nothing while both lead
     indicators pointed at a gate two hundred metres further on. Downhill is
     negative, so "below" is a smaller z; the gate the checkpoint *is* sits
     above the resume point and keeps its state. */
  function reopenGatesBelow(z) {
    for (const key of takenGates) if (key < z) takenGates.delete(key);
    for (let i = 0; i < gates.length; i++) {
      if (gates[i].z < z) gates[i].taken = false;
    }
  }

  function debugBiomes() {
    const hazards = [];
    for (let i = 0; i < solids.length; i++) {
      const s = solids[i];
      if (s.type !== 'boulder' || s.ao === undefined) continue;
      hazards.push({
        key: s.key,
        x: +s.x.toFixed(2), z: +s.z.toFixed(2),
        r: +s.r.toFixed(2), top: +s.top.toFixed(2),
      });
    }
    return {
      band: currentBand,
      spacing: +(spacingByBand.get(currentBand) || 1).toFixed(2),
      plants: plantPools.reduce((sum, p) => sum + p.n, 0),
      shrubs: shrubPools.reduce((sum, p) => sum + p.n, 0),
      scenicRocks: rockPools.reduce((sum, p) => sum + p.n, 0) - hazards.length,
      saplings: saplingPools.reduce((sum, p) => sum + p.n, 0),
      logs: logPools.reduce((sum, p) => sum + p.n, 0),
      branches: branchPools.reduce((sum, p) => sum + p.n, 0),
      gatePanels: gatePanels.n,
      hazards,
    };
  }

  return {
    group, update, reset, rearm, setAir, reopenGatesBelow,
    solids, gates, debugBiomes, querySolids: solidIndex.query,
  };
}
