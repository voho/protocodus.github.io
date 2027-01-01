/* Alpen — assembly and the loop.

   Nothing here decides anything about how the game feels; it wires together
   the pieces that do and keeps them in step. The shape of it:

     input → rider (fixed 120 Hz) → collisions → scoring
                                  ↘ camera, particles, trail, wildlife, sky
                                  ↘ HUD

   The physics runs on a fixed step and the rest runs per frame. That split
   matters more than it looks: a spring, a grip limit and a ballistic launch
   test all behave differently at 30 fps than at 144 unless the step they see
   is constant, and "the jump was smaller on my laptop" is not a thing anyone
   should have to debug.

   Before the first key is pressed the game is already running, with the
   rider steering itself down the hill. An attract mode costs one function
   and is the difference between a page that waits and a page that is
   already somewhere. */

import * as THREE from 'three';

import { createFramePacer } from './frame-pacer.js';
import { RENDER, RIDER, SCORE, PROPS, GRADE, HARD, SOFT } from './config.js';
import {
  createTerrain, heightAt, nearestCenter, corridorHalfAt, beyondLipAt,
  getTerrainMaterialAt, guideAt, chapterNameAt, pipeAt, waysAt, grandForkAt,
} from './terrain.js';
import { createProps } from './props.js';
import { createCanopy } from './canopy.js';
import { createWildlife } from './wildlife.js';
import { createSky } from './sky.js';
import { createWeather } from './weather.js';
import {
  createSnowfall, createSpray, createStreaks, setPointSizeCap,
} from './particles.js';
import { createTrail } from './trail.js';
import { createHuts } from './huts.js';
import { createGoals, createGoalsPanel, BOARDS, KITS } from './goals.js';
import { createAvalanche } from './avalanche.js';
import { createYeti } from './yeti.js';
import { createTorches } from './torches.js';
import { createSnowmaking } from './snowmaking.js';
import { bankAt, createGroomer } from './groomer.js';
import { createFireworks } from './fireworks.js';
import { createBigAir } from './bigair.js';
import { clockText, createRace, createRaceClock, dayName, gapText, medalFor, raceDay, today } from './race.js';
import { createRivals } from './rivals.js';
import { createLetters, letterCue, LETTERS } from './letters.js';
import { createDays } from './days.js';
import { createSnowmen } from './snowmen.js';
import { createSpeedTraps, TRAP } from './speedtrap.js';
import { countdownText, createSession, SESSION, sessionMedal, sessionTarget } from './session.js';
import { createPhotoMode } from './photo.js';
import { createRails, RAIL_STEEL, RAIL_LOG } from './rails.js';
import { createMountainLife } from './mountainLife.js';
import {
  Rider, trickName, grindName, butterName, butterHalfTurns, CLEAN, SKETCHY, BAIL,
} from './rider.js';
import { createRiderModel } from './riderModel.js';
import { loadRiderModels } from './riderAssets.js';
import { createRiderShadow, RIDER_SHADOW_LAYER } from './riderShadow.js';
import { createChaseCamera } from './camera.js';
import { createRetro } from './retro.js';
import { createShading } from './shading.js';
import { createInput } from './input.js';
import { createMusic } from './music.js';
import { createAudio } from './audio.js';
import { createHud } from './hud.js';
import {
  comboFor, feedFlow, flowFromPoints, stepFlowMeter, scoreTrick, scoreGrind, stepPowderLine, scorePowder, repeatShare,
  firstGrabShare, GRAB_DISCOVERY_BONUS,
} from './flow.js';
import {
  randomWorldSeed, setWorldSeed, worldSeedCode,
} from './noise.js';
import { allTracked, trackManager } from './loading.js';

// Before anything below starts a load, so every one of three's is counted.
trackManager(THREE.DefaultLoadingManager);

const STEP = 1 / 120;
const TAU = Math.PI * 2;
const BEST_KEY = 'alpen.best';

/* The loading bar's first stage closes on this line, and it is the earliest
   instant at which closing it would be true: imports are evaluated before any
   statement in a module body, so by the time this runs the engine, this file
   and everything it pulls in have all been fetched, parsed and executed.

   That is also why the read-out itself is an inline script in `index.html`
   rather than a module of its own. A module cannot report its own arrival —
   only its successor can, and on a cold cache the arrival is the longest
   stage of the four.

   Everything downstream is written to survive the object not being there at
   all. This is one page's worth of progress read-out; nothing in the game may
   depend on it, and a host that embeds `main.js` without the markup must
   still get a mountain. */
const rawBoot = window.__alpenBoot || { step() {}, giveUp() {} };
let bootGameRef = null;
/* The canvas title card mirrors the four stages onto the game object, and
   the mirror only ever moves forwards. The DOM read-out gets that for free
   from its `done` map; this one did not, and the stages genuinely finish out
   of order — the snow plates race a six-second timeout while the shader
   stage closes on the first frame, so on any slow network 'snow' lands
   *after* 'shaders' and used to drag the title card from READY back to a
   loading bar stuck at 85% for the rest of the session. */
const BOOT_STAGES = {
  engine: { at: 0.42, label: 'FETCHING ENGINE' },
  mountain: { at: 0.72, label: 'MARCHING HORIZON' },
  snow: { at: 0.85, label: 'DECODING SNOW' },
  shaders: { at: 1.0, label: 'READY' },
};
const boot = {
  step(id) {
    if (rawBoot && rawBoot.step) rawBoot.step(id);
    const stage = BOOT_STAGES[id];
    if (bootGameRef && stage && stage.at > bootGameRef.loadingProgress) {
      bootGameRef.loadingProgress = stage.at;
      bootGameRef.loadingLabel = stage.label;
    }
  },
  giveUp() { if (rawBoot && rawBoot.giveUp) rawBoot.giveUp(); }
};
boot.step('engine');

const seedParams = new URLSearchParams(window.location.search);
// A race is its date: the same mountain for everyone who opens it.
const racing = raceDay(seedParams.get('race'));
// A trick session is the same day's mountain with a different question
const sessionDay = racing ? null : raceDay(seedParams.get('session'));
const suppliedSeed = racing || sessionDay ? `race-${racing || sessionDay}` : seedParams.get('seed');
const runSeed = setWorldSeed(suppliedSeed || randomWorldSeed());
const runCode = worldSeedCode(runSeed);

// Put generated seeds in the address bar. A run can now be shared, replayed
// and regression-tested without turning the endless world into stored data.
if (!suppliedSeed) {
  try {
    const seededUrl = new URL(window.location.href);
    seededUrl.searchParams.set('seed', runCode);
    window.history.replaceState(null, '', seededUrl);
  } catch { /* an embedded host may forbid history changes; the run still works */ }
}

const canvas = document.getElementById('stage');
const hudRoot = document.querySelector('.hud');
const curtain = document.querySelector('.curtain');
const pad = document.querySelector('.pad');
const seedLabel = document.querySelector('[data-seed]');
if (seedLabel) seedLabel.textContent = runCode;

/* ==========================================================================
   Renderer
   ========================================================================== */

/* If WebGL is off, unsupported, or simply out of contexts, the module stops
   here — so the curtain has to stop inviting input before it does. Left to
   rethrow on its own it sat there saying "press any key" to a page that
   could no longer do anything with one. */
let renderer;
try {
  renderer = new THREE.WebGLRenderer({
    canvas,
    /* NOT on the default framebuffer, because nothing is ever drawn to it
       except one fullscreen quad. The world is rendered into an offscreen
       target that carries its own MSAA (`scene3d.samples`, retro.js), and
       the only draw that reaches the canvas is the post stack's final
       two-triangle blit — which has no interior edges to antialias. Asking
       for a multisampled default framebuffer bought a resolve every frame
       and a second full-size colour buffer at the panel's own resolution,
       to smooth the outline of a rectangle exactly covering the screen. */
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
  });
} catch (err) {
  document.body.classList.add('no-webgl');
  const inner = curtain.querySelector('.curtain-inner');
  if (inner) {
    inner.querySelectorAll('.keys, .go, .pause-only').forEach((n) => n.remove());
    const note = inner.querySelector('.tagline');
    if (note) {
      note.textContent = 'Alpen could not start WebGL. Try enabling graphics acceleration '
        + 'in your browser or updating your graphics driver.';
    }
  }
  curtain.classList.add('on');
  curtain.style.cursor = 'default';
  // Nothing else is going to arrive, so the read-out must stop saying it is
  // waiting for it. The message above is the page now.
  boot.giveUp();
  throw err;
}
renderer.setClearColor(0x000000, 1);
renderer.toneMapping = THREE.NoToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;

/* Shadows, softened.

   The sun is half a
   degree wide, so every shadow on a mountain has a penumbra that widens with
   distance from whatever cast it — a tree's shadow is sharp at the trunk and
   soft at its tip, and hard-edged shadows are the single most reliable tell
   of a real-time renderer. Soft PCF plus a radius on the light gets most of
   that for one extra tap pattern. */
renderer.shadowMap.enabled = true;
// r185 folds the former soft variant into the unified PCF implementation;
// using the current enum preserves the filtered result without a deprecation
// warning on every boot. The light's radius still sets the kernel in sky.js.
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = true;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(RENDER.fov, 16 / 9, RENDER.near, RENDER.far);
const retro = createRetro(THREE, renderer);
scene.fog = new THREE.Fog(0xe3ecf6, RENDER.fogNear, RENDER.fogFar);

/* ==========================================================================
   World
   ========================================================================== */

/* The shared shading first, because everything with a surface takes it.

   It owns one block of uniforms — the sky's three stops, the sun, the fog —
   and hands the *same objects* to every material it patches, so the single
   `shading.update(w, camera)` below moves the light on the terrain, the
   trees, the animals, the huts, the lift and the rider at once. Six
   modules that know nothing about each other end up agreeing about what time
   of day it is, which is the only reason a day/night cycle across this many
   materials costs nothing per frame. */
const shading = createShading(THREE);

const weather = createWeather(THREE);
const terrain = createTerrain(THREE, shading, renderer.capabilities.getMaxAnisotropy());
const props = createProps(THREE, shading);
// The sky the forest hides from the snow under it — see canopy.js.
const canopy = createCanopy(THREE, shading);
const canopyHeading = new THREE.Vector3();
const wildlife = createWildlife(THREE, shading);
const sky = createSky(THREE);
// Every fogged surface dissolves into the dome as drawn — see renderProbe.
shading.uniforms.uSkyProbe.value = sky.probe;
shading.uniforms.uProbeWindow.value = sky.probeWindow;
sky.backdropReady.then(() => { if (sky.faces.value) terrain.lendFaces(sky.faces.value); });
// The particles share the shading block's sun uniforms by reference, so a
// low sun backlights the powder without a single per-frame copy.
const snowfall = createSnowfall(THREE, shading);
const spray = createSpray(THREE, shading);
const streaks = createStreaks(THREE);
// Long snow smears are sized in pixels and the hardware has an opinion.
setPointSizeCap(renderer.getContext()
  .getParameter(renderer.getContext().ALIASED_POINT_SIZE_RANGE)[1]);
const trail = createTrail(THREE, shading);
const huts = createHuts(THREE, shading);
const rails = createRails(THREE, shading);
const bigAir = createBigAir(THREE, shading);

scene.add(sky.group, sky.lights, terrain.mesh, props.group, wildlife.group,
  huts.group, rails.group, bigAir.group, trail.mesh, snowfall.points, spray.points, spray.powder,
  streaks.lines);

/* Who casts and who receives, decided here and by name.

   Not by traversing the scene and switching everything on, which is the
   tempting one-liner and is wrong twice over. The sky is a dome, a haze cone
   and four mountain ranges drawn at a radius of nearly three kilometres —
   put those in the shadow pass and the depth map is a picture of the inside
   of a sphere, and the entire mountain is in shadow. And the snowfall, the
   spray and the trail are transparent point clouds and ribbons, which cast
   quadrilateral blocks of darkness rather than anything resembling snow.

   So it is the solid world only, and the split matters: the terrain receives
   and everything standing *on* it casts. */
/* The mountain receives and no longer casts, and this time that is not the
   old mistake being made again.

   It was left out of the depth pass once before, on the reasoning that a
   heightfield lit from above barely shadows itself. That reasoning was wrong
   about *this* heightfield — the knolls' lee sides fall away sharply, the
   cliffs are near vertical and the containment walls stand sixty metres over
   the piste — so it went back in, first whole and then as a near-field proxy
   over the same live buffers. A hundred and thirteen thousand triangles a
   frame, rasterised into a 2048² map, to draw a shadow that had not changed
   since the frame before.

   Because it cannot change quickly. The mountain's shadow of itself is a
   function of the height field and the sun, and the height field is fixed
   while the sun takes three minutes to cross the sky. `terrain.js` now
   marches it — the horizon test at `TERRAIN.shade` — and ships one float per
   vertex, rebuilt on the same amortised pass that already produces the
   heights. Everything that genuinely moves through the light still casts:
   the trees, the huts, the animals, the rider.

   `setSun` below is the join. The sky owns both the direction and how much
   shadow the light is worth at this hour, so the precomputed shadow arrives
   and leaves on exactly the same dusk as the depth map's. */
terrain.mesh.castShadow = false;
terrain.mesh.receiveShadow = true;

function shadowCasting(root) {
  root.traverse((o) => {
    if (!o.isMesh && !o.isInstancedMesh) return;
    // A few luminous/translucent surfaces carry their own visual falloff and
    // must not become opaque cards in Three's depth-only shadow material.
    if (o.userData.noShadow) {
      o.castShadow = false;
      o.receiveShadow = false;
      return;
    }
    o.castShadow = true;
    o.receiveShadow = true;
  });
}

for (const group of [props.group, wildlife.group, huts.group]) shadowCasting(group);

/* The one thing the rider knows about the mountain: how high it is here.
   Everything else — normals, launches, landings — is derived from this single
   function.

   It used to be `heightAt(x, z) + props.liftAt(x, z)`, and the second term was
   the built kickers. There are none now: everything that throws a rider into
   the air on this mountain is the mountain, so the ground the physics reads
   and the ground the mesh draws are not merely consistent, they are the same
   call. It is also the hottest function in the game — about twenty-five
   samples per physics step at 120 Hz — and it no longer walks a list first. */
/* The chase camera's per-frame shortlist of trunks — see `beginBlockedSpan`.
   One reused array; it never escapes the frame that filled it. */
const blockedSpan = [];
const cameraPropSolids = [];
let blockedSpanActive = false;
// The indexed prop shortlist and the hut list are filled in place, so one
// hoisted pair serves every frame.
const cameraSolids = [cameraPropSolids, huts.solids];

const world = {
  // …plus the one heap of snow that moves
  height: (x, z) => heightAt(x, z) + bankAt(x, z),
  surfaceAt: getTerrainMaterialAt,
  rails: rails.at,
  kickerAt: bigAir.kickerAt,
  pipeAt,
  /* Running out of momentum on the wall is a real failed commitment. Doing
     the same on a steep-looking patch inside the groomed piste is not: the
     board can wash out and recover downhill there without a hidden wipeout. */
  canStall: (x, z) => (
    Math.abs(x - nearestCenter(x, z)) > corridorHalfAt(z)
  ),
  /* And how far past the quarterpipe lip the ground is, which is where the
     groomed mountain ends and the boundary's own unpisted snow begins. The
     rider spends it as deep-snow drag and, past a point, as a flat refusal to
     climb — see `RIDER.wallSpan`. Everything inside the lip reads negative,
     so the transition stays exactly as rideable as it has always been. */
  beyond: beyondLipAt,
  // Weather changes the surface continuously. The rider reads both inside
  // the fixed physics step; visuals and handling therefore describe the
  // same snow rather than two unrelated systems.
  grip: 1,
  surfaceDrag: 1,
  // Only the chase camera asks this, and only about the hard things (trunks,
  // rocks, hut walls): is there something solid standing here?
  /* …and a shortlist for the fifteen-odd probes the boom makes along one
     segment every frame.

     Each probe used to walk the entire solids array — three hundred to
     twelve hundred entries — so the chase camera was scanning tens of
     thousands of records a frame, several times the cost of the rider's own
     collision pass, to ask about a handful of trunks beside one line. The
     probes all lie between the rider and the wanted boom point. The prop
     index first selects this segment's z interval, then the bounding box
     narrows it for all of this frame's probes.

     Conservative by construction, and therefore bit-identical: the box is
     the whole segment, grown by the largest radius any probe can ask for,
     and every probe's own reach is at most that — `min(r, cameraPad)` can
     only shrink it. Nothing that would have answered true can be missing. */
  beginBlockedSpan: (x0, z0, x1, z1, maxR) => {
    const loX = (x0 < x1 ? x0 : x1) - maxR;
    const hiX = (x0 > x1 ? x0 : x1) + maxR;
    const loZ = (z0 < z1 ? z0 : z1) - maxR;
    const hiZ = (z0 > z1 ? z0 : z1) + maxR;
    props.querySolids(loZ, hiZ, cameraPropSolids);
    blockedSpan.length = 0;
    for (const solids of cameraSolids) {
      for (let i = 0; i < solids.length; i++) {
        const s = solids[i];
        if (s.kind !== HARD) continue;
        if (s.x + s.r < loX || s.x - s.r > hiX) continue;
        if (s.z + s.r < loZ || s.z - s.r > hiZ) continue;
        blockedSpan.push(s);
      }
    }
    blockedSpanActive = true;
  },
  endBlockedSpan: () => { blockedSpanActive = false; },
  blocked: (x, z, r, bottomY) => (blockedSpanActive
    ? blockedIn(blockedSpan, x, z, r, bottomY)
    : blockedIn(props.solids, x, z, r, bottomY) || blockedIn(huts.solids, x, z, r, bottomY)),
};

function blockedIn(solids, x, z, r, bottomY) {
  for (let i = 0; i < solids.length; i++) {
    const s = solids[i];
    if (s.kind !== HARD) continue;
    // Bounded rocks and huts can sit below the entire view. Trees have no
    // cameraPad and their top: 99 is a collision sentinel, not a canopy height.
    if (s.cameraPad !== undefined && Number.isFinite(bottomY)
      && Number.isFinite(s.top) && bottomY > s.top) continue;
    const dz = s.z - z;
    // The caller's large radius describes a tree crown. A boulder's own
    // camera pad is much smaller, otherwise a two-metre rock yanks the boom
    // inward as though it carried four metres of foliage.
    const pad = s.cameraPad === undefined ? r : Math.min(r, s.cameraPad);
    const reach = s.r + pad;
    if (dz > reach || dz < -reach) continue;
    const dx = s.x - x;
    if (dx * dx + dz * dz >= reach * reach) continue;
    if (s.hw === undefined) return true;
    // A hut's box, not the circle round it
    const ox = Math.max(0, Math.abs(dx * s.cos - dz * s.sin) - s.hw);
    const oz = Math.max(0, Math.abs(dx * s.sin + dz * s.cos) - s.hd);
    if (ox * ox + oz * oz < pad * pad) return true;
  }
  return false;
}

// Hoisted out of the frame loop: an array literal there is a fresh
// allocation per frame, and this list never changes.
const foggedPoints = [snowfall.points, spray.points, spray.powder, wildlife.eyes];
const flashWhite = new THREE.Color(1, 1, 1);

const rider = new Rider(THREE, world);
const model = createRiderModel(THREE, shading);
scene.add(model.root, model.shadow, model.headlamp.beam, model.headlamp.pool);
snowfall.shareLamp(model.headlamp.uniforms);
shadowCasting(model.root);
/* The blob is a fake shadow and stays out of the real one. Left in the pass
   it would cast a hard disc of its own onto the snow underneath it, and
   receive the rider's shadow on top of that — a shadow inside a shadow.
   It still earns its place: it is the only cue for height above ground when
   the rider is over a hollow the real shadow has fallen into. */
model.shadow.castShadow = false;
model.shadow.receiveShadow = false;
/* And the rider casts into a shadow of their own, redrawn every frame at a
   few millimetres a texel, rather than into the sun's 30 Hz map, where they
   fell half a metre behind themselves on every other frame at speed — see
   riderShadow.js. The sun's map still shadows the rider. */
model.root.traverse((o) => {
  if (!o.isMesh || o.userData.noShadow) return;
  o.castShadow = false;
  o.layers.enable(RIDER_SHADOW_LAYER);
});
/* The lights join that layer too, though the pass draws depth and lights
   nothing. three keeps one light state per scene and gathers only the lights
   the camera's layers can see, so a pass without them changed that state
   twice a frame — and every lit material in the world then re-derived its
   shader program on every frame. */
sky.lights.traverse((o) => {
  if (o.isLight) o.layers.enable(RIDER_SHADOW_LAYER);
});
const riderShadow = createRiderShadow(THREE, renderer, shading);

const chase = createChaseCamera(THREE, camera);
const audio = createAudio();
const music = createMusic(audio);
const avalanche = createAvalanche(THREE, shading, {
  start() {
    audio.avalancheCrack();
    chase.kick(1.2);
    input.rumble(0.5, 0.2, 420);
    hud.banner('AVALANCHE', 0, 'bad', { kicker: 'Outrun it', hold: 1.8, urgent: true });
  },
  escaped(s) {
    const nerve = Math.max(0, 1 - s.closest / SCORE.avalancheNerveFrom);
    award((SCORE.avalanche + SCORE.avalancheNerve * nerve) * game.combo,
      'OUTRAN THE AVALANCHE', 'near', { kicker: `Closest ${Math.round(s.closest)} m`, hold: 2.8 });
    feedFlow(game, SCORE.flowAvalanche);
    syncCombo();
    audio.avalancheEscaped();
    goal('escape');
    if (s.closest < 15) goal('nerve');
    input.rumble(0.4, 0.4, 300);
  },
  buried() {
    rider.fall('avalanche', RIDER.hardImpact);
  },
});
scene.add(avalanche.group);
const yetiPan = (s) => Math.max(-1, Math.min(1, (s.x - rider.pos.x) / 12));
const yeti = createYeti(THREE, shading, spray, {
  start(s) {
    audio.yetiRoar(1, yetiPan(s));
    hud.banner('YETI!', 0, 'bad', { kicker: 'When it leaps, change your line or jump', hold: 2.4, urgent: true });
    input.rumble(0.5, 0.2, 380);
  },
  step(s) { audio.yetiStep(yetiPan(s)); },
  windup(s) { audio.yetiRoar(0.6, yetiPan(s)); },
  leap() { audio.whoosh(0); },
  miss(s) {
    audio.yetiLand();
    chase.kick(0.7);
    award(SCORE.yetiDodge * s.leaps * game.combo, 'DODGED THE YETI', 'near');
    feedFlow(game, SCORE.flowYeti);
    syncCombo();
  },
  lost() {
    audio.yetiLand();
    chase.kick(0.7);
    award(SCORE.yeti * game.combo, 'THE YETI GIVES UP', 'near', { hold: 2.8 });
    feedFlow(game, SCORE.flowYeti);
    syncCombo();
    audio.avalancheEscaped();
    goal('yeti');
    input.rumble(0.4, 0.4, 300);
  },
  caught() {
    audio.yetiRoar(1, 0);
    rider.vel.y += 7;
    rider.fall('yeti', RIDER.hardImpact);
  },
});
scene.add(yeti.group);

const fireworks = createFireworks(THREE, (pan) => audio.firework(pan));
scene.add(fireworks.points);
const mountainLife = createMountainLife(THREE, scene, shading, spray, audio);
const groomer = createGroomer(THREE, shading, {
  over() {
    award(SCORE.groomer * game.combo, 'OVER THE GROOMER', 'near', { hold: 2.4 });
    feedFlow(game, SCORE.flowAvalanche);
    syncCombo();
    audio.cheer(0.5);
    goal('groomer');
  },
});
scene.add(groomer.group, groomer.mound);
cameraSolids.push(groomer.solids);

const torches = createTorches(THREE, shading, mountainLife.npcs.length);
scene.add(torches.group);
const snowmaking = createSnowmaking(THREE, mountainLife.guns);
scene.add(snowmaking.mesh);
foggedPoints.push(snowmaking.mesh);
/* The modelled riders (see riderAssets.js). Both rigs are already drawing
   their procedural selves, so this is a swap and never a wait: the boot
   below gives it the same few seconds as the snow plates, so the title
   normally opens on the modelled figures, and if the files never come the
   mountain is just as playable with the riders it already has. */
const ridersReady = loadRiderModels().then((m) => {
  model.adopt(m.rider);
  mountainLife.adopt(m.npcs);
  return m.rider;
}).catch((err) => {
  console.warn('Alpen: keeping the procedural riders —', err);
});
const hud = createHud(hudRoot);
const touchPause = pad.querySelector('[data-action="pause"]');
const touchMute = pad.querySelector('[data-action="mute"]');
const controllerNotice = curtain.querySelector('[data-controller-disconnected]');
const curtainPointers = new Map();
let curtainRelease = null;

let goalStore = null;
try { goalStore = window.localStorage; } catch { /* storage can be refused outright */ }
const goals = createGoals(goalStore);
const goalsPanel = createGoalsPanel(curtain.querySelector('[data-goals]'), goals, (kit) => {
  model.wear(kit);
  pausedRendered = false;   // the paused frame is a still, and he is in it
}, racing ? null : (board) => {
  rider.ride(board);
  model.ride(board);
  pausedRendered = false;
});
model.wear(goals.kit);
if (!racing) {
  rider.ride(goals.board);
  model.ride(goals.board);
}

/* Something a goal might be counting. */
function goal(on, value = 1) {
  if (game.mode !== 'playing') return;
  const before = goals.count;
  const finished = goals.report(on, value);
  if (!finished) return;
  for (const g of finished) hud.banner(g.text, 0, 'near', { kicker: 'Goal done' });
  const kit = KITS.find((k) => k.after > before && k.after <= goals.count);
  if (kit) hud.banner(`${kit.name} outfit`, 0, 'near', { kicker: 'Unlocked · wear it from the pause screen', hold: 3 });
  const board = BOARDS.find((b) => b.after > before && b.after <= goals.count);
  if (board && !race) hud.banner(`${board.name} board`, 0, 'near', { kicker: 'Unlocked · take it from the pause screen', hold: 3 });
  audio.goal();
  hud.showGoals(goals, goals.open());
  goals.save();
}

const race = racing ? createRace(THREE, shading, goalStore, racing) : null;
if (race) scene.add(race.group);
const raceClock = document.createElement('p');
raceClock.className = 'race-clock';
raceClock.hidden = true;
raceClock.append(document.createElement('strong'), document.createElement('span'));
hudRoot.querySelector('.ride-ui').append(raceClock);

function showRace() {
  const { time, gap } = race.clock;
  const [clock, behind] = raceClock.children;
  raceClock.hidden = false;
  clock.textContent = clockText(time);
  behind.textContent = gap === null ? '' : gapText(gap);
  behind.classList.toggle('ahead', gap < 0);
}

const session = sessionDay ? createSession(goalStore, sessionDay) : null;

/* A race or a session of today finished: the day counts towards the days in
   a row. An older day's, opened from a link, does not. */
const days = createDays(goalStore);
// For the menu of either, after what it says of the day
const daysText = () => (days.streak(today()) > 1 ? ` ${days.streak(today())} days in a row.` : '');
function dailyDone(day) {
  if (day !== today()) return;
  const row = days.mark(day);
  if (row > 1) hud.banner(`${row} days in a row`, 0, 'near', { kicker: 'Back every day', hold: 3 });
  if (row) goal('days', row);
}

// Not in the daily race, which is against the clock, nor in a session
const rivals = race || session ? null : createRivals(THREE, shading, world, spray, {
  start({ slot, togo }) {
    hud.banner(`Race ${slot.who.name}`, 0, 'near', { kicker: `First to the arch · ${Math.round(togo / 10) * 10} m`, hold: 2.4 });
    audio.chime(4);
  },
  win({ slot, lead }) {
    award(SCORE.rival * game.combo, `BEAT ${slot.who.name.toUpperCase()}`, 'near', { kicker: `By ${Math.round(lead)} m`, hold: 2.8 });
    feedFlow(game, SCORE.flowAvalanche);
    syncCombo();
    audio.cheer(1);
    goal('rival');
  },
  lose({ slot }) {
    hud.banner(`${slot.who.name} was faster`, 0, 'warn', { kicker: 'Another one is waiting further down', hold: 2.4 });
    audio.gateMiss();
  },
  off() {},
});
if (rivals) {
  scene.add(rivals.group);
  // Undefined when the files never came, and then the built figure rides
  ridersReady.then((figure) => figure && rivals.adopt(figure));
}

// Freeride only, like the rivals: a race is the clock and nothing else
const letters = race ? null : createLetters(THREE, shading, (x, z, r) => world.blocked(x, z, r), {
  letter(letter, run, y) {
    const count = LETTERS.word.length;
    let got = 0;
    for (let i = 0; i < count; i++) if (run.got & (1 << i)) got++;
    award(SCORE.letter * game.combo, letter.ch, 'near', { kicker: `Letter ${got} of ${count}`, hold: 1.2 });
    feedFlow(game, SCORE.flowLetter, false);
    syncCombo();
    audio.chime(got + 2);
    input.rumble(0.25, 0.1, 120);
    letterBurst.set(letter.x, y, letter.z);
    spray.sparks(letterBurst, rider.vel.x * 0.1, rider.vel.z * 0.1, 26);
    game.lettersGot++;
    goal('letter');
  },
  word(run, text) {
    const row = 1 + SCORE.wordRowStep * (Math.min(run.row, SCORE.wordRowMax) - 1);
    award(SCORE.word * row * game.combo, text.split('').join(' '), 'near', {
      kicker: `${run.row > 1 ? `${run.row} words in a row` : 'Whole word'} · double points for ${SCORE.wordDouble} s`, hold: 3,
    });
    // After its own bonus, which it does not double
    game.double = SCORE.wordDouble;
    feedFlow(game, SCORE.flowWord);
    syncCombo();
    audio.cheer(1);
    input.rumble(0.6, 0.35, 320);
    for (let i = 0; i < 3; i++) fireworks.launch(rider.pos);
    goal('word');
  },
});
const letterBurst = new THREE.Vector3();
if (letters) scene.add(letters.group);

/* The word in the corner, and where its next letter is once that is near.
   Nothing is written, or even worded, until a letter or the ten metres the
   line counts in has changed. */
let lettersShown = -1;
function showLetters(playing) {
  const { run } = letters;
  const z = rider.pos.z;
  const double = Math.ceil(game.double);
  // The line also counts a rider in to a speed trap, when no letter needs it
  const toTrap = z - traps.run.slot.z;
  const trap = toTrap > 0 && toTrap < TRAP.warn ? 1 + Math.round(toTrap / 10) : 0;
  const shown = playing && (double > 0 || trap > 0 || z - run.letters[0].z < LETTERS.ahead);
  const next = run.letters.find((l) => !((run.got | run.missed) & (1 << l.i)));
  const near = shown && next && z > next.z && z - next.z < LETTERS.cueWithin;
  const state = !shown ? 0
    : 1 + run.got + (run.missed << 5) + (run.k % 64 << 10) + ((near ? 1 + Math.round((z - next.z) / 10) : 0) << 16)
      + (double << 22) + trap * 2 ** 26;
  if (state === lettersShown) return;
  lettersShown = state;
  // Of a letter and a trap, the one that comes first
  const cue = trap && (!near || toTrap < z - next.z) ? `Speed trap · ${Math.max(10, (trap - 1) * 10)} m`
    : near ? letterCue(next, z) : '';
  hud.showLetters(run, shown, double ? `Double points · ${double} s` : cue, double > 0);
}

const snowmen = race ? null : createSnowmen(THREE, shading, spray, (man, inRow) => {
  const row = Math.min(inRow, SCORE.snowmanRowMax);
  award(SCORE.snowman * row * (man.gold ? SCORE.snowmanGold : 1) * game.combo, man.gold ? 'GOLDEN SNOWMAN' : 'SNOWMAN', 'near', {
    kicker: inRow > 1 ? `${inRow} in a row` : 'Ridden through', hold: man.gold ? 2 : 1.2,
  });
  feedFlow(game, SCORE.flowGate * 2, false);
  syncCombo();
  audio.thud();
  audio.chime(row);
  input.rumble(0.45, 0.2, 140);
  snowmanHinted = true;
  game.snowmenGot++;
  goal('snowman');
  if (man.gold) goal('goldSnowman');
  goal('snowmenRow', inRow);
});
if (snowmen) scene.add(snowmen.mesh);
let snowmanHinted = false;

/* A grand fork, said as it opens: nothing on the snow tells three or four
   ways from a wide piste until the islands rise, and by then a rider has
   taken one without having chosen. */
const waysAhead = [];
let waysSaid = 1;
const forkNow = {};
// The halfway line of the grand fork last paid for, so each pays once a descent
let wayPaid = 0;
function announceWays(playing) {
  const ways = waysAt(rider.pos.z - 90, waysAhead).length;
  if (ways > 2 && waysSaid <= 2) {
    // Held while paused or tumbling, so it never cuts a wipeout's banner short
    if (!playing || rider.state === 'fall') return;
    hud.banner(ways === 3 ? 'Three ways down' : 'Four ways down', 0, 'near', {
      kicker: 'The piste parts · take any, they meet again below', hold: 2.6,
    });
  }
  waysSaid = ways;
  /* And paid for, halfway down, where every way has parted: the gates, the
     letters and the snowmen all follow the racing line, so a rider who took
     another way has given those up and is owed something for it. Not in the
     daily race, which is against the clock. A restart above the halfway
     line makes it payable again. */
  if (race) return;
  if (rider.pos.z > wayPaid) wayPaid = 0;
  const fork = grandForkAt(rider.pos.z, forkNow);
  if (!playing || !fork) return;
  const halfway = (fork.top + fork.bottom) / 2;
  if (halfway === wayPaid || rider.pos.z >= halfway) return;
  wayPaid = halfway;
  const mine = nearestCenter(rider.pos.x, rider.pos.z);
  // Ridden or flown across, not tumbled: a fall over the line spends the fork
  if ((rider.state === 'ride' || rider.state === 'air')
    && mine !== nearestCenter(guideAt(rider.pos.z), rider.pos.z)
    && Math.abs(rider.pos.x - mine) < corridorHalfAt(rider.pos.z)) {
    award(SCORE.ownWay * game.combo, 'Your own way', 'near', { kicker: 'Off the racing line', hold: 2.2 });
    audio.chime(2);
  }
}

/* A map of the ways for the next half kilometre, shown while any of it is
   forked: the choice a fork offers is made two hundred metres before the
   islands show which way is which. Every way in white, the racing line over
   its own in the accent, the rider at the foot. It is as wide as the ways
   it shows, so the far side of a grand fork is on it from an outer way. Redrawn a few times a
   second; nothing on it moves faster than that can show. */
const WAYS_MAP = { ahead: 520, step: 20, across: 560, margin: 80, every: 0.2 };
const waysMap = hudRoot.querySelector('[data-hud="ways"]');
const waysPen = waysMap.getContext('2d');
const mapRows = Array.from({ length: WAYS_MAP.ahead / WAYS_MAP.step + 1 }, () => []);
let waysMapDue = 0;
function drawWaysMap(playing, dt) {
  waysMapDue -= dt;
  if (waysMapDue > 0) return;
  waysMapDue = WAYS_MAP.every;
  let forked = false;
  for (let i = 0; i < mapRows.length; i++) {
    if (waysAt(rider.pos.z - i * WAYS_MAP.step, mapRows[i]).length > 1) forked = true;
  }
  let lo = rider.pos.x;
  let hi = lo;
  for (const row of mapRows) {
    lo = Math.min(lo, row[0]);
    hi = Math.max(hi, row[row.length - 1]);
  }
  const show = playing && forked;
  if (waysMap.hidden === show) waysMap.hidden = !show;
  if (!show) return;
  const { width, height } = waysMap;
  const sx = width / Math.max(WAYS_MAP.across, hi - lo + WAYS_MAP.margin);
  const sy = (height - 16) / WAYS_MAP.ahead;
  const px = (x) => width / 2 + (x - (lo + hi) / 2) * sx;
  const py = (i) => height - 10 - i * WAYS_MAP.step * sy;
  waysPen.clearRect(0, 0, width, height);
  waysPen.lineCap = 'round';
  waysPen.lineWidth = 5;
  waysPen.strokeStyle = 'rgba(247, 245, 239, 0.62)';
  waysPen.beginPath();
  for (let i = 1; i < mapRows.length; i++) {
    const a = mapRows[i - 1];
    const b = mapRows[i];
    // Where the count changes the ways are meeting: each joins the nearest
    const [many, few, iMany, iFew] = a.length >= b.length ? [a, b, i - 1, i] : [b, a, i, i - 1];
    for (let k = 0; k < many.length; k++) {
      let to = few[Math.min(k, few.length - 1)];
      if (few.length !== many.length) {
        for (const x of few) if (Math.abs(x - many[k]) < Math.abs(to - many[k])) to = x;
      }
      waysPen.moveTo(px(many[k]), py(iMany));
      waysPen.lineTo(px(to), py(iFew));
    }
  }
  waysPen.stroke();
  waysPen.lineWidth = 3;
  waysPen.strokeStyle = '#f6a16d';
  waysPen.beginPath();
  for (let i = 0; i < mapRows.length; i++) {
    const x = px(guideAt(rider.pos.z - i * WAYS_MAP.step));
    if (i) waysPen.lineTo(x, py(i));
    else waysPen.moveTo(x, py(i));
  }
  waysPen.stroke();
  waysPen.fillStyle = '#ffffff';
  waysPen.beginPath();
  waysPen.arc(px(rider.pos.x), py(0), 6, 0, Math.PI * 2);
  waysPen.fill();
}

// Not in the daily race, where an arch is the finish
const traps = race ? null : createSpeedTraps(THREE, shading, goalStore, {
  ahead(run) {
    hud.banner('Speed trap ahead', 0, 'near', {
      kicker: run.best ? `Your fastest · ${run.best} km/h` : 'As fast as you dare', hold: 2.2,
    });
    audio.chime(2);
  },
  missed() {
    hud.banner('No reading', 0, 'warn', { kicker: 'Speed trap · through the arch next time', hold: 2 });
  },
  through({ kmh, points, record, previous }) {
    const kicker = record && previous ? `A new fastest · was ${previous} km/h`
      : record ? 'Your first reading' : `Your fastest · ${previous} km/h`;
    if (points) award(points * game.combo, `${kmh} KM/H`, 'near', { kicker, hold: 2.6 });
    else hud.banner(`${kmh} km/h`, 0, 'near', { kicker: 'Too slow to pay', hold: 2 });
    audio.chime(record ? 5 : 3);
    if (record && previous) audio.cheer(1);
    game.trapBest = Math.max(game.trapBest, kmh);
    goal('trap', kmh);
  },
});
if (traps) scene.add(traps.group);

// Two minutes, counted down where the race's clock runs up
function showSession() {
  const [clock, behind] = raceClock.children;
  raceClock.hidden = false;
  const left = countdownText(session.left);
  if (clock.textContent !== left) clock.textContent = left;
  // Worded again only when the score has moved, which is not every frame
  const score = Math.floor(game.score);
  const second = Math.ceil(session.left);
  if (score !== sessionScore || second !== sessionSecond) {
    sessionScore = score;
    const pace = session.pace(score);
    behind.textContent = pace === null ? sessionTarget(score, session.best)
      : `${pace < 0 ? '−' : '+'}${scoreText.format(Math.abs(pace))} on your best`;
    behind.classList.toggle('ahead', pace >= 0 && pace !== null);
  }
  // The last five seconds are counted out loud
  if (second !== sessionSecond) {
    if (second <= 5 && second > 0 && second < sessionSecond) audio.chime(1);
    raceClock.classList.toggle('last', second <= 10);
    sessionSecond = second;
  }
}
let sessionScore = -1;
let sessionSecond = 0;
const scoreText = new Intl.NumberFormat('en-US');

function onSession(result) {
  hud.banner(`${scoreText.format(result.score)} points`, 0, 'near',
    { kicker: result.medal ? `Time · ${result.medal}` : 'Time', hold: 4 });
  audio.cheer(1);
  goal('session');
  dailyDone(session.day);
  if (result.medal) goal('sessionMedal');
  window.protocodusAnalytics?.track('game_end', {
    game_name: 'alpen', game_mode: 'freeride', result: result.medal ? 'win' : 'complete',
    duration_seconds: SESSION.seconds,
  });
  pause();
}

function showRival() {
  const racing = rivals.run.phase === 'racing';
  raceClock.hidden = !racing;
  if (!racing) return;
  const { lead, togo, slot } = rivals.run;
  const [clock, behind] = raceClock.children;
  clock.textContent = `${Math.round(togo)} m`;
  behind.textContent = `${Math.round(Math.abs(lead))} m ${lead >= 0 ? 'ahead of' : 'behind'} ${slot.who.name}`;
  behind.classList.toggle('ahead', lead >= 0);
}

const raceTagline = curtain.querySelectorAll('.tagline');
const raceLink = curtain.querySelector('[data-race]');
const raceCopy = curtain.querySelector('[data-race-copy]');
function showRaceMenu() {
  for (const line of raceTagline) line.textContent = `Race of ${dayName(race.day)}. ${race.status()}${daysText()}`;
  raceCopy.hidden = !race.clock.best;
}
if (race) {
  showRaceMenu();
  curtain.querySelector('.restart-run').textContent = 'Restart the race';
  raceLink.textContent = 'Leave the race and ride freely';
  raceLink.nextElementSibling.remove();
  hudRoot.querySelector('.ride-eyebrow span').textContent = '/ Race';
}
// What the run has taken so far, as a sentence for a menu, or nothing
function tookText() {
  const took = [
    game.lettersGot && `${game.lettersGot} ${game.lettersGot === 1 ? 'letter' : 'letters'}`,
    game.snowmenGot && `${game.snowmenGot} ${game.snowmenGot === 1 ? 'snowman' : 'snowmen'}`,
    game.trapBest && `${game.trapBest} km/h through a speed trap`,
  ].filter(Boolean);
  return took.length ? ` ${took.join(', ')}.` : '';
}
const sessionLink = curtain.querySelector('[data-session]');
function showSessionMenu() {
  for (const line of raceTagline) {
    line.textContent = `Trick session of ${dayName(session.day)}. ${session.status()}${
      session.over ? tookText() : ''}${daysText()}`;
  }
  // Over, there is nothing to go back to: the button starts the next attempt
  curtain.querySelector('.drop-in .pause-only').textContent = session.over ? 'Ride again' : 'Keep riding';
  const title = curtain.querySelector('.wordmark .pause-only');
  if (!pauseTitle) pauseTitle = title.innerHTML;
  if (session.over) title.textContent = 'Time.';
  else title.innerHTML = pauseTitle;
  raceCopy.hidden = !session.best;
  // "Ride again" is the restart
  curtain.querySelector('.restart-run').hidden = session.over;
}
let pauseTitle = '';
if (session) {
  showSessionMenu();
  curtain.querySelector('.restart-run').textContent = 'Restart the session';
  raceCopy.textContent = 'Copy my score';
  sessionLink.textContent = 'Leave the session and ride freely';
  sessionLink.nextElementSibling.remove();
  raceLink.parentElement.hidden = true;
  hudRoot.querySelector('.ride-eyebrow span').textContent = '/ Session';
}
if (race) sessionLink.parentElement.hidden = true;
// Riding freely, the title says how today's two stand, which is the reason
// to go back to either
if (!race && !session) {
  const medal = (name) => (name ? `, ${name}` : '');
  const raced = createRaceClock(goalStore, today(), 0).best;
  if (raced) raceLink.nextElementSibling.textContent = `Your best today · ${clockText(raced.time)}${medal(medalFor(raced.time))}`;
  const scored = createSession(goalStore, today()).best;
  if (scored) sessionLink.nextElementSibling.textContent = `Your best today · ${scoreText.format(scored)}${medal(sessionMedal(scored))}`;
  const row = days.streak(today());
  if (row > 1) {
    const line = document.createElement('p');
    line.className = 'race-today start-only';
    line.textContent = `${row} days in a row${days.counted(today()) ? '' : '. Finish either today to keep it'}`;
    sessionLink.parentElement.after(line);
  }
}
sessionLink.href = session ? './' : `./?session=${today()}`;
sessionLink.addEventListener('click', (e) => e.stopPropagation());
sessionLink.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.stopPropagation(); });
raceLink.href = race ? './' : `./?race=${today()}`;
raceLink.addEventListener('click', (e) => e.stopPropagation());
raceLink.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.stopPropagation(); });
raceCopy.addEventListener('click', async (e) => {
  e.stopPropagation();
  try {
    const link = (query) => new URL(query, window.location.href).href;
    await navigator.clipboard.writeText(race ? race.share(link(`?race=${race.day}`))
      : session.share(link(`?session=${session.day}`)));
    raceCopy.textContent = 'Copied';
  } catch { raceCopy.textContent = 'Copying was blocked'; }
});
raceCopy.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
});

function onRace(event) {
  if (event.type === 'split') {
    if (event.gap !== null) {
      hud.banner(gapText(event.gap), 0, event.gap < 0 ? 'near' : 'warn',
        { kicker: `${event.metres} m · against your best`, hold: 1.6 });
      if (event.gap < 0) audio.chime(3); else audio.gateMiss();
    }
    return;
  }
  hud.banner(clockText(event.time), 0, 'near',
    { kicker: event.medal ? `Finish · ${event.medal}` : 'Finish', hold: 4 });
  if (event.record && event.previous !== null) {
    hud.banner(`${(event.previous - event.time).toFixed(2)} s faster`, 0, 'near', { kicker: 'Your best run' });
  }
  audio.cheer(1);
  goal('race');
  dailyDone(race.day);
  if (event.medal) goal('medal');
  if (event.medal === 'Gold') goal('gold');
  window.protocodusAnalytics?.track('game_end', {
    game_name: 'alpen', game_mode: 'race', result: event.medal ? 'win' : 'complete',
    duration_seconds: Math.round(event.time),
  });
}

/* ==========================================================================
   Game state
   ========================================================================== */

const game = {
  mode: 'attract',       // attract | playing | paused
  loadingProgress: 0.42,
  loadingLabel: 'FETCHING ENGINE',
  score: 0,
  combo: 1,
  best: 0,
  /* The record as it stood when this run dropped in, held still.

     `best` cannot be the thing the read-out shows, because `award` overwrites
     it the instant the score passes it — so on any decent run the BEST line
     was a second copy of the SCORE line counting up beside it. This is the
     target, and it stops being one exactly once. */
  bestAtStart: 0,
  seed: runCode,
  rider,
  weather: weather.state,
  liveTrick: '',
  avalanche: null,       // the slide's state while there is one
  gateRun: 0,
  flow: 0,
  flowHold: 0,           // seconds of riding before the surplus starts to fade
  flowMaxAnnounced: false,
  maxDistanceAnnounced: 0,
  maxSpeedAnnounced: 0,
  topSpeedKmh: 0,
  double: 0,             // seconds left of the double points a whole word gives
  // What this run took, for the line a finished session is summed up in
  lettersGot: 0,
  snowmenGot: 0,
  trapBest: 0,
  pendingMilestones: [], // earned during a tumble; celebrate once back in control
  manualWeather: 0,
  pisteOffset: 0,
  recentTricks: [],      // the previous landings' names — see `repeatShare`
  discoveredGrabs: new Set(), // first clean landing of each grab this run
  chapter: '',           // the stretch of range the run is in, once announced
};
bootGameRef = game;

function readBest() {
  try {
    const best = Number(localStorage.getItem(BEST_KEY));
    return Number.isFinite(best) && best >= 0 ? best : 0;
  } catch { return null; } // Unavailable storage must not look like an empty record.
}
game.best = readBest() ?? 0;
// Set here as well as in `restart`, because the HUD draws through attract mode
// and `restart` is only reached from `begin` or the R key — so the very first
// frame the page ever draws would otherwise format an undefined.
game.bestAtStart = game.best;

// An interrupted charge is not a deliberate release-to-pop.
function cancelJump() {
  rider.charging = false;
  rider.charge = rider._jumpBuffer = rider._bufferCharge = 0;
  rider.lipReady = rider.lipAhead = false;
}

const input = createInput(window, {
  key: onKey,
  device: hud.setInputDevice,
  menu: onMenuAction,
  disconnect() {
    if (game.mode !== 'playing') return;
    pause();
    controllerNotice.hidden = false;
  },
  cancelJump,
});
if (window.matchMedia('(hover: none)').matches || 'ontouchstart' in window) {
  document.body.classList.add('touch');
  input.bindTouch(pad);
  if (window.matchMedia('(hover: none)').matches) input.setDevice('touch');
}

const demo = { t: 0, turn: 0, stall: 0 };
let sparkCarry = 0;   // fractional overdrive sparks owed — see the emit below
let railCarry = 0;    // …and for what comes off a board on a rail
let scrapeCarry = 0;  // fractional fall-scrape puffs owed — the same idea
let chatterBuzz = 0;  // seconds until the next ice-chatter pulse on the pad
let chapterCheck = 0; // seconds until the chapter is next looked up
const prev = new THREE.Vector3();
const wind = new THREE.Vector3();
const riderScreen = new THREE.Vector3();
const pushSnow = new THREE.Vector3();
let pausedRendered = false;
let pausedWorldReady = false;

/* Render-time interpolation of the fixed step.

   The physics runs at 120 Hz and the picture runs at whatever the panel
   runs at, and nothing used to bridge the two: the camera and the model
   sampled the rider as of the last completed step. On a 144 Hz display a
   frame is shorter than a step, so some frames ran zero steps and some ran
   one — a 0-1-1 cadence the eye reads as a continuous ~24 Hz stutter on
   everything that moves. The fix is the textbook one: keep the position and
   yaw from before the newest step, and draw the rider a fraction
   `lastStep / STEP` of the way between there and now. Physics is untouched;
   only what the lens sees moves between the steps.

   The swap is scoped to the drawing half of the frame: the interpolated
   state is written into the rider for the camera, model, trail and spray to
   read, and the true state is restored before the frame returns — so the
   next physics step, the collision sweeps and every event callback see only
   the integrator's own numbers. */
const stepFrom = new THREE.Vector3();
const truePos = new THREE.Vector3();
const viewPos = new THREE.Vector3();
let stepFromYaw = 0;
let stepFromFlip = 0;
let hadStep = false;

function showMuted(value) {
  hud.setMuted(value);
  if (touchMute) touchMute.setAttribute('aria-pressed', String(!!value));
}

/* THE DROP-IN WAITS FOR THE MOUNTAIN, and waits all the way.

   Every listener that can call this is live from the moment the module
   evaluates, which is three frames and a whole mountain build before the
   game can show anything. A press during that window used to be queued and
   honoured the instant the boot finished — which read as the game starting
   *itself*: the player taps a loading screen to see whether it is alive,
   looks away, and seconds later a run is in progress without them. The
   loading card never shows the invitation — "press any key" only appears
   once the mountain is ready — so a press that arrives before then is not
   an answer to anything, and the honest response is to stay paused on the
   title until the player answers the invitation they can actually see.

   `audio.start()` is the exception and stays on this side of the gate. An
   audio context can only be unlocked from inside the gesture that asked for
   it; deferred to a later animation frame the gesture is gone and the run
   comes up silent. Unlocking it early costs nothing — there is nothing
   playing yet. */
let bootReady = false;
// Whether a run has been dropped into yet — not the same as being in attract
// mode, which a lost graphics context also leaves (see `webglcontextlost`).
let runStarted = false;
// Nothing draws while the context is gone, so nothing may start a run.
let contextLost = false;

function trackRunStart(action) {
  window.protocodusAnalytics?.track('game_start', {
    game_name: 'alpen', game_mode: race ? 'race' : 'freeride', level: chapterNameAt(rider.pos.z), action,
  });
}

function begin() {
  if (game.mode === 'playing') return;
  // A finished session has nothing to resume
  if (session?.over && bootReady && !contextLost) {
    restartRun();
    return;
  }
  audio.start();
  showMuted(audio.muted);
  if (!bootReady || contextLost) return;
  curtainPointers.clear();
  curtainRelease = null;
  controllerNotice.hidden = true;
  /* A run starts at the top of the mountain. `restart()` alone resumes from
     wherever the rider is standing, and on the title screen that is wherever
     the attract demo has carved to — so a player who read the controls for
     a minute dropped in kilometres down the hill, with the 1,000 m milestone
     already behind them and nothing above them but a mountain they never
     rode. The full reset forgets any checkpoint and puts them on the start
     line at z = 0, where the seeded mountain begins. */
  if (!runStarted) {
    restart(true);
    trackRunStart('drop_in');
  }
  runStarted = true;
  game.mode = 'playing';
  pausedRendered = false;
  pausedWorldReady = false;
  curtain.classList.remove('on');
  retro.fade(1);
}

function pause() {
  if (game.mode !== 'playing') return;
  curtainPointers.clear();
  curtainRelease = null;
  game.mode = 'paused';
  pausedRendered = false;
  pausedWorldReady = false;
  curtain.classList.add('on');
  curtain.dataset.screen = 'paused';
  retro.fade(0.42);
  audio.quiet();
  music.quiet();
  // The steering ramp and any half-spent tap go; the keys the player is
  // physically still holding stay, because they will still be held when the
  // run resumes and nothing will ever announce them again. See `input.calm`.
  input.calm();
  // A release while physics is paused must not spend a stale charge on resume.
  // A key still held then begins charging again through the normal riding step.
  cancelJump();
  persistBest(true);
  goals.save();
  goalsPanel.refresh();
  if (race) showRaceMenu();
  if (session) showSessionMenu();
  // Riding freely, which is where there are letters and no session
  if (letters && !session) curtain.querySelector('.tagline.pause-only').textContent = `Paused.${tookText()}`;
}

let lastPassedGate = null;

let rearmProps = false;

function restart(fullReset = false) {
  /* A restart resumes from the last gate taken — the run is a course now,
     and a course has checkpoints — and always on the groomed piste line:
     no spawn or reset can ever land off piste or on a mogul. */
  if (fullReset) lastPassedGate = null;
  // No checkpoint yet: a full reset is the top of the mountain, and an `R`
  // before the first gate is a respawn where the rider stands.
  const start = lastPassedGate ? lastPassedGate.z : (fullReset ? 0 : rider.pos.z);
  const rawX = lastPassedGate ? lastPassedGate.x : guideAt(start);
  const center = nearestCenter(rawX, start);
  const half = corridorHalfAt(start);
  // Ensure startX is ALWAYS safely centered within the groomed piste
  const startX = Math.max(center - half * 0.35, Math.min(center + half * 0.35, rawX));

  rider.reset(start, startX);
  hadStep = false;
  rider.pos.x = startX;
  rider.pos.z = start;
  rider.pos.y = world.height(startX, start);
  game.score = 0;
  game.topSpeedKmh = 0;
  game.double = 0;
  game.lettersGot = game.snowmenGot = game.trapBest = 0;
  game.combo = 1;
  game.gateRun = 0;
  game.liveTrick = '';
  game.powder = null;
  // Another tab may have finished a better run. Keep this attempt's target
  // fixed while riding, then pick up the saved record at the next drop-in.
  game.best = Math.max(game.best, readBest() ?? 0);
  game.bestAtStart = game.best;
  game.flow = 0;
  game.flowHold = 0;
  game.flowMaxAnnounced = false;
  /* Seeded from where the run resumes, not zeroed. A restart picks up from
     the last gate taken, so the rider can already be four kilometres down
     the mountain — with the flags at zero, every checkpoint restart replayed
     "1,000M DESCENT!" (and banked its points) the instant the first frame
     measured the position. A milestone is only news the first time the run
     is on the shallow side of it. */
  const resumeDist = Math.floor(-rider.pos.z);
  game.maxDistanceAnnounced = resumeDist >= 5000 ? 5000
    : resumeDist >= 1000 ? 1000 : 0;
  game.maxSpeedAnnounced = 0;
  game.pendingMilestones.length = 0;
  game.recentTricks.length = 0;
  game.discoveredGrabs.clear();
  // Where the run resumes is not news; only crossing into the next one is.
  game.chapter = chapterNameAt(rider.pos.z);
  chapterCheck = 0;
  goalMetres = rider.distance;
  chase.reset();
  retro.clearCrash();
  spray.clear();
  trail.clear();
  wildlife.reset();
  huts.reset();
  rails.reset();
  bigAir.reset();
  avalanche.reset(rider.pos.z);
  yeti.reset(rider.pos.z);
  groomer.reset();
  race?.reset();
  session?.reset();
  rivals?.reset(rider.pos.z);
  letters?.reset(rider.pos.z);
  snowmen?.reset(rider.pos.z);
  traps?.reset(rider.pos.z);
  mountainLife.reset(rider.pos.z);
  model.reset();
  shading.reset();
  hud.resetScore();
  hud.showGoals(goals, goals.open(), 7);
  /* The course below the checkpoint is unridden again. Without this the gates
     the rider had already reached — taken, or missed, which counts the same —
     stayed marked, so the replay scored nothing for them, their light on the
     snow stayed at the dimmed ember, and both lead indicators pointed past the
     gate directly ahead at one further down the hill. */
  props.reopenGatesBelow(rider.pos.z);
  rearmProps = false;
  props.reset(rider.pos.z, 1);
  terrain.reset(rider.pos.x, rider.pos.z);
}

function newMountain() {
  const url = new URL(window.location.href);
  // Either daily would otherwise keep its own mountain
  url.searchParams.delete('race');
  url.searchParams.delete('session');
  url.searchParams.set('seed', worldSeedCode(randomWorldSeed()));
  window.location.assign(url);
}

function toggleFullscreen() {
  const active = document.fullscreenElement || document.webkitFullscreenElement;
  const action = active
    ? (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)
    : (document.documentElement.requestFullscreen
      || document.documentElement.webkitRequestFullscreen)?.call(document.documentElement);
  action?.catch?.(() => { /* fullscreen can be blocked by an embedding page */ });
}

function onKey(e) {
  // Browser/OS shortcuts must not trigger even the game's own shortcuts.
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.code === 'Escape') {
    if (game.mode === 'playing') pause();
    else begin();
    return;
  }
  if (e.code === 'KeyM') {
    showMuted(audio.toggleMute());
    return;
  }
  if (e.code === 'KeyB') {
    toggleMusic();
    return;
  }
  if (e.code === 'KeyN') {
    newMountain();
    return;
  }
  if (e.code === 'KeyT') {
    game.manualWeather = (game.manualWeather + 1) % 4;
    if (game.manualWeather === 0) {
      weather.release();
    } else if (game.manualWeather === 1) {
      weather.pin(8 / 24); // Morning
    } else if (game.manualWeather === 2) {
      weather.pin(17.5 / 24); // Sunset
    } else if (game.manualWeather === 3) {
      weather.pin(21 / 24); // Night
    }
    return;
  }
  if (e.code === 'KeyR' && game.mode !== 'attract') {
    restartRun();
    return;
  }
  /* Only a key that reads as "go" starts or resumes the run. Unmodified
     system keys such as F12 or a volume key leave the current mode alone. */
  const key = e.key || '';
  if (key.length !== 1 && key !== 'Enter' && !key.startsWith('Arrow')) return;
  if (game.mode !== 'playing') begin();
}

function onMenuAction(action) {
  if (game.mode === 'playing') return;
  if (hud.menu(action)) return;
  // B backs out of help first. Only an already-started, paused run resumes;
  // the title, loading gate and graphics recovery keep their usual guards.
  if (action === 'back' && game.mode === 'paused') begin();
}

/* Back to the last gate, from anywhere a run can be: R on the keyboard, the
   pad's Back/View button (see `input.js`), and the pause screen's own button
   for touch, which had no way to restart at all.

   It wakes the audio as well, which the keyboard path never did — a pause
   parks the context (see `audio.quiet`), and R pressed from the pause
   screen used to resume the run in silence until something else happened
   to call `begin`. */
function restartRun() {
  if (!runStarted || !bootReady || contextLost) return;
  curtainPointers.clear();
  curtainRelease = null;
  controllerNotice.hidden = true;
  // The checkpoint is a fresh attempt: retire the old crash or reward with
  // the pose and HUD. Starting immediately keeps audio ready without parking.
  input.calm();
  audio.quiet();
  music.quiet();
  audio.start();
  showMuted(audio.muted);
  restart(!!race || !!session);   // the clock starts at the top or not at all
  trackRunStart('restart');
  game.mode = 'playing';
  pausedRendered = false;
  pausedWorldReady = false;
  curtain.classList.remove('on');
  retro.fade(1);
}

/* Any key starts via onKey's fallthrough; the curtain overlays the whole
   screen whenever the game is not playing, so a click anywhere lands here.
   Chrome grants touch user activation on the synthesized click, not always on
   pointerdown, which is why the tap path starts from this click handler. */
// Releasing a finger that was holding Jump when Pause hid the pad can land
// a click on this curtain. Only gestures begun on the menu may dismiss it.
curtain.addEventListener('pointerdown', (e) => {
  if (curtain.classList.contains('on')) {
    curtainPointers.set(e.pointerId, e.pointerType === 'touch' ? 'touch' : 'keyboard');
  }
});
// Help and Tab navigation stop propagation before the game key listener.
// Observe those gestures without changing focus or forwarding game commands.
curtain.addEventListener('keydown', (e) => {
  if (!e.repeat && !e.altKey && !e.ctrlKey && !e.metaKey
    && (['Tab', 'Enter', ' ', 'Escape'].includes(e.key) || e.key?.startsWith('Arrow'))) {
    input.setDevice('keyboard');
  }
}, true);
document.addEventListener('pointerup', (e) => {
  const device = curtainPointers.get(e.pointerId);
  curtainRelease = device ? { id: e.pointerId, device } : null;
  curtainPointers.delete(e.pointerId);
}, true);
document.addEventListener('pointercancel', (e) => {
  curtainPointers.delete(e.pointerId);
  curtainRelease = null;
}, true);
curtain.addEventListener('click', (e) => {
  const release = curtainRelease;
  curtainRelease = null;
  // WebKit can synthesize a mouse click with a new ID after a touch release.
  // Older versions send a MouseEvent with no pointer ID at all.
  const startedHere = release && (e.pointerId === release.id || e.pointerId == null
    || (release.device === 'touch' && e.pointerType === 'mouse'));
  // Ignore shortcut activations without cancelling a link's native default.
  // Immediate propagation also covers a click targeted at the curtain itself.
  if (input.isShortcutClick(e)) {
    e.stopImmediatePropagation();
    return;
  }
  if (e.detail !== 0 && !startedHere) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  // Wait for the click target to be fixed before changing help layout:
  // moving a menu button between pointerdown and pointerup can lose a tap.
  if (startedHere && e.detail !== 0) input.setDevice(release.device);
}, true);
curtain.addEventListener('click', begin);
// The pause screen's restart. It must not also reach the curtain's
// click-anywhere resume, which would run `begin` on top of it.
curtain.querySelector('.restart-run')?.addEventListener('click', (e) => {
  e.stopPropagation();
  restartRun();
});
touchPause?.addEventListener('click', (e) => {
  if (input.isShortcutClick(e)) return;
  e.preventDefault();
  input.setDevice('touch');
  pause();
});
touchMute?.addEventListener('click', (e) => {
  if (input.isShortcutClick(e)) return;
  e.preventDefault();
  input.setDevice('touch');
  showMuted(audio.toggleMute());
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
});
const photo = createPhotoMode({
  camera, stage: canvas, curtain, bar: document.querySelector('.photo-bar'), rider, heightAt,
  onToggle(on) {
    streaks.lines.visible = !on;
    retro.setSpeed(on ? 0 : rider.speed);
    retro.setFocus(0.5, 0.5);
    if (game.mode === 'paused') retro.fade(on ? 1 : 0.42);
  },
  redraw() {
    const s = sky.project(camera);
    retro.setSun(s.x, s.y, s.visible, shading.uniforms.uSkyGlow.value);
    pausedRendered = false;
    pausedWorldReady = false;
  },
});
curtain.querySelector('[data-photo]').addEventListener('click', (e) => {
  e.stopPropagation();
  photo.open();
});
curtain.querySelector('[data-photo]').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
});
const musicButton = curtain.querySelector('[data-music]');
function showMusic() {
  musicButton.textContent = music.on ? 'Music on' : 'Music off';
  musicButton.setAttribute('aria-pressed', String(music.on));
}
function toggleMusic() {
  music.toggle();
  showMusic();
}
showMusic();
musicButton.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleMusic();
});
musicButton.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
});

// Focus going to another window releases every held key (input.js), so a run
// left going after it is a run nobody is steering.
window.addEventListener('blur', pause);

canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  contextLost = true;
  game.mode = 'paused';
  pausedRendered = true;
  pausedWorldReady = false;
  curtain.dataset.screen = 'paused';
  curtain.classList.add('on');
  const note = curtain.querySelector('.pause-only.tagline');
  if (note) note.textContent = 'Graphics paused while the browser restores WebGL.';
  audio.quiet();
  input.calm();
  cancelJump();
});

canvas.addEventListener('webglcontextrestored', () => {
  contextLost = false;
  if (!runStarted) {
    game.mode = 'attract';
    curtain.dataset.screen = 'start';
  }
  pausedWorldReady = false;
  sky.refreshProbe();
  const note = curtain.querySelector('.pause-only.tagline');
  if (note) note.textContent = 'Paused.';
  chase.reset();
  scheduleResize();
});

/* ==========================================================================
   Scoring
   ========================================================================== */

/* The record's write to disk is debounced. `localStorage.setItem` is
   synchronous main-thread I/O, and a run that is continuously beating the
   record fired it on every gate and landing — landing the stall on the exact
   frame the banner pops. The in-memory record is always current; the disk
   copy follows within a few seconds, and immediately when the run pauses or
   the tab goes to the background. */
let bestDirty = false;
let bestWrittenAt = 0;

function persistBest(force = false) {
  if (!bestDirty) return;
  const now = performance.now();
  if (!force && now - bestWrittenAt < 4000) return;
  bestWrittenAt = now;
  const saved = readBest();
  if (saved === null) return;
  try {
    // An older tab must not overwrite a higher record saved since it opened.
    localStorage.setItem(BEST_KEY, String(Math.max(Math.round(game.best), saved)));
    bestDirty = false;
  } catch { /* Keep the pending record for a later pause or save attempt. */ }
}

window.addEventListener('pagehide', () => { persistBest(true); goals.save(); });

function award(points, name, tone, opts = null) {
  if (game.double > 0) points *= 2;
  game.score += points;
  if (game.score > game.best) {
    game.best = game.score;
    bestDirty = true;
    persistBest();
  }
  if (name) hud.banner(name, points, tone, opts);
}

function showMilestone(kind, points) {
  if (kind === 'speed') {
    hud.banner('100 KM/H CLUB!', points, 'near');
    audio.speedClub();
    input.rumble(0.5, 0.2, 220);
  } else if (kind === 'descent1000') {
    hud.banner('1,000M DESCENT!', points, 'near');
    audio.descentMilestone(1000);
    input.rumble(0.45, 0.25, 250);
  } else {
    hud.banner('5,000M ALPINE LEGEND!', points, 'near');
    audio.descentMilestone(5000);
    input.rumble(0.7, 0.5, 350);
  }
}

function earnMilestone(kind, points) {
  // Bank the crossing's multiplier now. Waiting to pay until recovery would
  // reduce an earned bonus as flow fades while the rider gets up.
  award(points);
  if (rider.state === 'ride' || rider.state === 'air') showMilestone(kind, points);
  else game.pendingMilestones.push({ kind, points });
}

let goalMetres = 0;   // how much of `rider.distance` the goals have been told

function reportLanding(s) {
  if (s.halfTurns || s.flipTurns || s.grabTime > RIDER.grabHold[0]) goal('trick');
  if (s.halfTurns) goal('spin', s.halfTurns * 180);
  if (s.flipTurns) goal('flip');
  if (s.flipTurns && s.halfTurns >= 2) goal('cork');
  if (s.grabTime > RIDER.grabHold[0]) goal('grab');
  if (s.flown) goal('flown', s.flown);
  if (s.wall) goal('wall', s.wall);
}

function scoreLanding(s) {
  if (!s.judged || s.verdict === BAIL) return;
  // The same numbers the banner shows, so a landed 540 is always paid as a
  // 540 — the label and the score used to round in different directions.
  // The sum itself, and the factors that shaped it, are `scoreTrick`'s.
  const trick = scoreTrick(s);
  const name = trickName(s, s.verdict);
  if (s.verdict === CLEAN || trick.points >= SCORE.minTrickScore) reportLanding(s);
  if (!name || trick.points < SCORE.minTrickScore) {
    // A short attempt can cost speed without earning a named payout. Keep
    // its correction visible without awarding points or feeding flow.
    if (s.verdict === SKETCHY) {
      hud.banner('SKETCHY LANDING', 0, 'warn', { kicker: s.reason });
      audio.thud();
    }
    return;
  }

  const earned = trick.points;   // before the multiplier: the meter pays for the trick
  // The same move a third time in five pays less (see `repeatShare`). Its
  // identity is its clean name — SWITCH, the grab and all.
  const repeat = repeatShare(game.recentTricks, trickName(s, CLEAN));
  const grabShare = firstGrabShare(game.discoveredGrabs, s);
  const pts = earned * repeat * grabShare * game.combo;
  /* The kicker says why the number is what it is: what went wrong first,
     if anything, then the multiplier and every factor that paid. "×7 · LIP
     · FAST · SWITCH" is the scoring rules taught one landing at a time;
     the old banner's "PERFECT POP · " prefix is now the LIP factor, and the
     pop itself was announced as it happened. */
  const kicker = [
    s.reason,
    game.combo > 1 ? `×${game.combo}` : '',
    ...trick.factors,
    grabShare > 1 ? `New grab +${Math.round(GRAB_DISCOVERY_BONUS * 100)}%` : '',
    repeat < 1 ? `Repeat ×${repeat}` : '',
  ].filter(Boolean).join(' · ');
  award(pts, name, s.verdict === SKETCHY ? 'warn' : '', kicker ? { kicker } : null);
  goal('grabKinds', game.discoveredGrabs.size);
  /* The trick is what fills the meter now, and it fills it by how good the
     trick was rather than by the fact that one happened. A tidy 180 nudges
     it; a switch cork 900 held to the snow is most of a bar. The multiplier
     is deliberately NOT in that number — paying flow on the already-
     multiplied score would compound, and a meter that fills faster the
     fuller it is has no middle. Neither repeat penalties nor first-grab
     premiums feed the meter: it still follows the original trick payout. */
  feedFlow(game, flowFromPoints(earned)
    * (s.verdict === CLEAN ? 1 : SCORE.flowSketchy));
  syncCombo();
  if (s.verdict !== CLEAN) audio.thud();
}

rider.on('land', (s) => {
  if (game.mode !== 'playing') return;
  scoreLanding(s);
  audio.land(s.impact);
  if (s.flown > 0 && s.verdict !== BAIL) audio.cheer(Math.min(1, s.flown / 70));
  if (s.wall > 0) audio.cheer(Math.min(0.9, 0.3 + 0.2 * s.wall));
  // `chase.land` applies the impact kick itself; a second kick here doubled
  // every landing's shake over what the camera authored.
  chase.land(s.impact);
  // A stomp is the emphatic landing, not every landing: half of hardImpact,
  // rather than a hair over soft, keeps the big radial ring and its bass hit
  // for the airs that earn them.
  if (s.impact > RIDER.hardImpact * 0.5) {
    audio.stomp(s.impact / RIDER.hardImpact);
    if (spray) spray.radialBurst(rider.pos, Math.min(60, Math.floor(s.impact * 1.5)));
    input.rumble(0.5, Math.min(1, s.impact / RIDER.hardImpact), 240);
  } else {
    input.rumble(0.25, Math.min(0.6, (s.impact / RIDER.softImpact) * 0.4), 140);
  }
  if (spray) {
    spray.burst(rider.pos, -rider.vel.x * 0.1, -rider.vel.z * 0.1,
      Math.round(8 + Math.min(34, s.impact * 2.2)), 0.5 + Math.min(1.4, s.impact * 0.07));
  }
});

rider.on('launch', (vy) => {
  // A deliberate pop still lifts the board off a steep downhill surface
  // when its world-space velocity points down. The title's demo never owns
  // player feedback; passive rollers in a run keep their existing threshold.
  if (game.mode === 'playing' && (rider.airPop > 0 || vy > 3.5)) {
    audio.jump(Math.min(1, Math.max(rider.airPop || 0, vy) / 12));
    input.rumble(0.18, 0.0, 70);
  }
  // The new flight owns the band. A buffered pop can arrive before the last
  // landing was readable, so carry unread results on its kicker instead.
  if (game.mode === 'playing' && rider.kicker) audio.cheer(0.45);
  if (game.mode === 'playing') hud.beginFlight();
  else hud.clearBanner();
});

/* The lip pop, told as it happens rather than a second later.

   `perfectPop` has been emitted from both release paths (on the lip, and in
   the late window just past it) since the timing bonus was written, and
   nothing was listening — so the one piece of timing the game asks for was
   confirmed only by a prefix on the landing banner, after the fact and only
   if the landing was clean. Now it is a callout, a sound and a pulse at the
   moment of release. It is emitted AFTER `launch` in the same step, so the
   flight handoff above cannot take it back, and in the air the HUD puts it on
   the kicker line over the air clock instead of hiding the flight's own
   read-out (see `FLASH_HOLD` in hud.js). */
rider.on('perfectPop', () => {
  if (game.mode !== 'playing') return;
  hud.banner('PERFECT POP', 0, 'near');
  goal('pop');
  audio.perfectPop();
  input.rumble(0.35, 0.12, 90);
});

rider.on('fall', (cause, into = 0, reason = '') => {
  /* A wipeout costs most of the meter, not all of it. Flow is the
     multiplier now, and zeroing it on one caught edge is the punishment
     that stops people trying tricks at all — which is the opposite of what
     a trick game wants. Losing over half of it still hurts, and the run
     keeps something to build on. */
  game.flow = Math.max(0, game.flow * (1 - SCORE.flowBail));
  // …and the chain it was holding up ends here: what is left starts to fade.
  game.flowHold = 0;
  syncCombo();
  game.flowMaxAnnounced = false;
  // Re-armed after this physics batch: cleared from inside a strike, the
  // flags would let the solid just hit strike again in the same step.
  rearmProps = true;
  if (game.mode !== 'playing') return;

  const physical = Math.max(0, Math.min(1, into / RIDER.hardImpact));
  const severity = Math.max(cause === 'stall' ? 0.12 : 0.3, physical);
  const horizontal = Math.hypot(rider.vel.x, rider.vel.z);
  const backX = horizontal > 0.1 ? -rider.vel.x / horizontal : -rider.heading.x;
  const backZ = horizontal > 0.1 ? -rider.vel.z / horizontal : -rider.heading.z;

  audio.crash(into, cause);
  chase.kick(1.0 + severity * 1.35);
  retro.crash(severity);
  input.rumble(0.7 + severity * 0.3, 0.8 + severity * 0.2, 380);

  // The first contact throws a broad powder curtain back into the chase
  // camera. Both its mass and its reach come from the impact that launched
  // the tumble, instead of every fall receiving the old fixed forty dots.
  const plume = 0.72 + severity * 1.08;
  const push = 1.0 + severity * 2.3;
  spray.burst(rider.pos, backX * push, backZ * push,
    Math.round(34 + severity * 58), plume);
  // …and why, on the kicker: HARD LANDING, UNDER-ROTATED, UPSIDE DOWN, a
  // stall or a tree. "WIPEOUT" alone told the player what, never what to fix.
  // Retire earlier celebrations so the reason arrives with the crash, not
  // after recovery. Their points have already been banked.
  hud.clearBanner();
  hud.banner('WIPEOUT', 0, 'bad', reason ? { kicker: reason } : null);
});

rider.on('rail', (rail, fromAir) => {
  if (game.mode !== 'playing') return;
  audio.railOn(rail.kind, fromAir);
  chase.kick(fromAir ? 0.5 : 0.25);
  input.rumble(0.3, 0.35, 110);
});

rider.on('grind', (g) => {
  if (game.mode !== 'playing') return;
  audio.railOff(g.rail.kind);
  const { points, factors } = scoreGrind(g);
  if (!points) return;
  goal('rail');
  goal('railMetres', g.metres);
  goal('across', g.across / g.time * g.metres);
  if (g.full) goal('wholeRail');
  if (g.halfTurns) goal('railSpin');
  const name = grindName(g);
  const repeat = repeatShare(game.recentTricks, name);
  const kicker = [
    `${Math.round(g.metres)} m`,
    game.combo > 1 ? `×${game.combo}` : '',
    ...factors,
    repeat < 1 ? `Repeat ×${repeat}` : '',
  ].filter(Boolean).join(' · ');
  award(points * repeat * game.combo, name, 'near', { kicker });
  feedFlow(game, flowFromPoints(points));
  syncCombo();
});

rider.on('impact', (v) => {
  if (rider.state === 'fall') {
    const severity = Math.max(0, Math.min(1, v / (RIDER.hardImpact * 0.7)));
    audio.bodyImpact(v);
    if (v > 1.5) {
      const horizontal = Math.hypot(rider.vel.x, rider.vel.z);
      const backX = horizontal > 0.1 ? -rider.vel.x / horizontal : -rider.heading.x;
      const backZ = horizontal > 0.1 ? -rider.vel.z / horizontal : -rider.heading.z;
      const puff = 0.48 + severity * 0.88;
      spray.burst(rider.pos, backX * (0.5 + severity), backZ * (0.5 + severity),
        Math.round(8 + severity * 26), puff);
    }
    // A genuinely heavy body contact can put a second dusting on the lens;
    // small chatter is left entirely to sound and particles.
    if (v > RIDER.softImpact) retro.crash(0.12 + severity * 0.28);
  }
  if (v > 6) chase.kick(Math.min(1.2, v * 0.05));
});

rider.on('push', (impulse) => {
  if (game.mode !== 'playing') return;
  audio.push(impulse / RIDER.pushImpulse);
  pushSnow.copy(rider.pos).addScaledVector(rider.right, 0.32);
  spray.burst(pushSnow,
    rider.right.x * 0.85 - rider.heading.x * 0.45,
    rider.right.z * 0.85 - rider.heading.z * 0.45,
    8, 0.48);
});

/* A butter, judged once when the board settles back onto both ends.

   The two floors are what stop this paying out for a shift of weight. Under
   a hundred and fifty degrees the press carried a wobble rather than a
   rotation; under a third of a second the board never really came up. Neither
   is a failure and neither says anything — a press that did not become a
   butter is simply a press, which is a perfectly good thing to be doing. */
rider.on('butter', (spin, time) => {
  if (game.mode !== 'playing') return;
  if (time < RIDER.pressMinTime || spin < RIDER.pressMinSpin) return;
  // The half turns that actually came round — see `butterHalfTurns`, which
  // the name below reads too, so the callout and the payout are one figure.
  const halves = butterHalfTurns(spin);
  const pts = halves * 0.5 * SCORE.butterPerTurn * game.combo;
  award(pts, butterName(spin), '');
  feedFlow(game, SCORE.flowButter * halves * 0.5);
  syncCombo();
});

/* A pump pays in speed, so it is deliberately not paid in points as well.

   What it gets instead is the only feedback it needs and the two the sport
   gives you: the board is driven into the snow, so it throws some, and the
   number in the corner goes up. A banner here would be the HUD announcing a
   thing the player can already feel — and there is a standing rule in this
   file about banners that fire constantly ceasing to mean anything. */
rider.on('pump', (drive) => {
  if (game.mode !== 'playing') return;
  spray.burst(rider.pos, -rider.heading.x * 0.5, -rider.heading.z * 0.5,
    Math.round(3 + drive * 2), 0.3 + drive * 0.12);
  chase.kick(Math.min(0.5, drive * 0.09));
});

/* Flow, from carving — built, bled and spent on the physics clock.

   This was three fragments in two places: an event fired from inside every
   120 Hz step, a decay in the render loop on frame time, and a speed boost
   in the render loop that scaled only the horizontal velocity — which on any
   real pitch rotated the rider a little out of the fall line every frame,
   and did it harder at low refresh rates. It is one function now, run once
   per fixed step like every other force on the rider, reading the same
   public fields the HUD and camera already read. The boost scales the whole
   velocity vector, so it pushes along the slope the rider is actually on. */
/* THE MULTIPLIER, derived rather than counted.

   `game.combo` used to be an integer that a clean landing incremented and a
   fall reset, and `game.flow` was a separate meter that governed speed and
   paid out once. Two currencies, and only one of them was about how well
   the run was going. They are one thing now: flow is the meter, and the
   multiplier is where the meter has got to. Everything downstream still
   reads `game.combo`, and it still steps in whole numbers so the HUD and
   the combo tone have something to land on. The step itself is `comboFor`
   in flow.js, beside the rules that fill the meter it reads. */
function syncCombo() {
  const want = comboFor(game.flow);
  if (want > game.combo) {
    game.combo = want;
    audio.combo(game.combo);
    goal('combo', want);
  } else {
    game.combo = want;
  }
}

function stepFlow() {
  if (game.mode === 'playing') {
    /* What fills the meter, what holds it and what W spends it on are all in
       flow.js now — see the note at its head for why riding alone stopped
       filling the bar. `rider.flowDrive` (read by the powered floor) is what
       is left after this step. */
    stepFlowMeter(game, rider, STEP);
    rider.flowDrive = game.flow;
    // The multiplier catches up with the meter *before* the announcement
    // pays out: a meter the player just filled promises the top multiplier,
    // and the MAX FLOW bonus paying the previous step's combo contradicted
    // the number sliding onto the screen beside it.
    syncCombo();
    if (game.flow >= 0.99 && !game.flowMaxAnnounced) {
      game.flowMaxAnnounced = true;
      award(500 * game.combo, 'MAX FLOW', 'near');
      audio.flowMax();
      input.rumble(0.4, 0.1, 180);
    } else if (game.flow < 0.5) {
      game.flowMaxAnnounced = false;   // armed again once it has genuinely dropped
    }
  }

  /* The speed ceiling that used to be enforced here — flow opening it, the
     surface under the board deciding how much of it is available — now
     lives in the rider (`speedCeiling` and the shed in `groundStep`),
     because it was wrong here in two ways: it rescaled an airborne rider to
     the ceiling of whatever surface they happened to be flying over, and it
     snapped the speed back every step instead of letting the snow plough it
     off. `rider.flowDrive`, written above, is the flow share it reads. */
}

/* Near miss encounters with wildlife. */
function nearMiss(kind, side = 0) {
  if (kind !== 'hare' && kind !== 'rabbit') return;
  award(SCORE.nearMiss * game.combo, 'HARE DODGED', 'near', { minor: true });
  audio.whoosh(side);
  input.rumble(0.2, 0.0, 80);
}

/* Threading a gate.

   The slalom poles have stood on this mountain as scenery since the start —
   drawn, and then forgotten by everything downstream, so the one thing on the
   run that describes a *line* was the one thing the game could not tell you
   had been ridden. This is that, and it is deliberately the cheapest kind of
   detection: a gate is a point and a half-width, the rider crossed it if the
   step straddled its z, and they took it if the interpolated x at that moment
   was inside the poles.

   Interpolating matters. At forty metres a second a physics step covers a
   third of a metre and a rendered frame covers most of a board length, so
   testing the rider's position at either end of the step against a gate they
   passed through the middle of is how a gate you clearly took pays nothing.

   Consecutive gates build a run: each one taken without missing one is worth
   more than the last, and missing one puts you back to the start of the
   ladder. That is what makes a line of them read as a course rather than as a
   row of scoring gates. */
function checkGates() {
  if (game.mode !== 'playing') return;
  const gates = props.gates;
  const zFrom = prev.z;
  const zTo = rider.pos.z;
  if (zTo >= zFrom) return;           // only ever going down the hill
  for (let i = 0; i < gates.length; i++) {
    const g = gates[i];
    if (g.taken || g.z > zFrom || g.z <= zTo) continue;
    g.taken = true;
    /* Every gate crossed is the checkpoint, threaded or not. A gate is a
       pair of race panels on the racing line now, and a rider who misses
       them all must not have R send them back to the last one they happened
       to thread — which could be kilometres uphill. It respawns on the line
       itself, which is the middle of the groomed ribbon. */
    lastPassedGate = { x: g.x, z: g.z - 3.0 };
    // A body tumbling through the panels, or still getting up, did not ride
    // them: no payout, and the run of linked gates ends as it would on a miss.
    if (rider.state === 'fall' || rider.state === 'rise') {
      game.gateRun = 0;
      continue;
    }
    const t = (zFrom - g.z) / (zFrom - zTo || 1);
    const x = prev.x + (rider.pos.x - prev.x) * t;
    if (Math.abs(x - g.x) > g.half) {
      /* A run of gates broken is news; a single gate missed is not. The
         ladder resetting silently was the only rule in the scoring nobody
         was ever told about — the next gate simply paid a third of what the
         player expected. A quiet callout and a falling blip, only once the
         run was worth something (two or more linked). */
      if (game.gateRun > 1) {
        hud.banner('GATE MISSED', 0, 'warn',
          { kicker: `Run of ${game.gateRun} ended`, hold: 1.1 });
        audio.gateMiss();
      }
      game.gateRun = 0;
      continue;
    }
    game.gateRun = Math.min(SCORE.gateRunMax, game.gateRun + 1);
    const pts = SCORE.gate * game.gateRun * game.combo;
    goal('gate');
    goal('line', game.gateRun);
    award(pts, game.gateRun > 1 ? `GATE ×${game.gateRun}` : 'GATE', 'near');
    /* Taking the line is riding well, so it pays the meter — scaled by the
       run, because the fifth gate in a row is the one that was hard. It does
       not hold the meter, though: the gates stand on the racing line the
       groomed ribbon already marks, so a run of them is the reward for
       riding that line, not a trick. */
    feedFlow(game, SCORE.flowGate * Math.sqrt(game.gateRun), false);
    syncCombo();
    audio.chime(game.gateRun);
    if (spray) {
      spray.burst({ x: g.x, y: world.height(g.x, g.z) + 0.4, z: g.z }, 0, -6, 14, 1.2);
    }
  }
}

/* ==========================================================================
   Collisions
   ========================================================================== */

const sweepHit = { t: 0, nx: 0, nz: 1, px: 0, pz: 0, distance: 0, approach: 0 };

/* Sweep a moving point against the obstacle circle already expanded by the
   rider radius. Entry normal and travel direction together distinguish a
   tangent brush from a square hit without depending on how far one 120 Hz
   substep happened to penetrate. Reusing one record keeps this in the
   allocation-free physics path. */
function sweepCircle(ax, az, bx, bz, cx, cz, radius, out) {
  const dx = bx - ax;
  const dz = bz - az;
  const mx = ax - cx;
  const mz = az - cz;
  const a = dx * dx + dz * dz;
  const c = mx * mx + mz * mz - radius * radius;
  let t = 0;

  if (c > 0) {
    if (a < 1e-10) return false;
    const b = mx * dx + mz * dz;
    const disc = b * b - a * c;
    if (disc < 0) return false;
    t = (-b - Math.sqrt(disc)) / a;
    if (t < 0 || t > 1) return false;
  }

  const closestT = a > 1e-10
    ? Math.max(0, Math.min(1, -(mx * dx + mz * dz) / a))
    : 0;
  const closeX = mx + dx * closestT;
  const closeZ = mz + dz * closestT;
  out.distance = Math.hypot(closeX, closeZ);
  out.t = t;

  let nx = mx + dx * t;
  let nz = mz + dz * t;
  let n = Math.hypot(nx, nz);
  if (n < 1e-6) {
    nx = -dx;
    nz = -dz;
    n = Math.hypot(nx, nz);
  }
  if (n < 1e-6) {
    out.nx = 0;
    out.nz = 1;
  } else {
    out.nx = nx / n;
    out.nz = nz / n;
  }
  out.approach = a > 1e-10
    ? Math.max(0, Math.min(1, -(dx * out.nx + dz * out.nz) / Math.sqrt(a)))
    : Math.max(0, Math.min(1, 1 - out.distance / radius));
  // Where the rider is held, if this is a volume: on the circle, along the normal
  out.px = cx + out.nx * radius;
  out.pz = cz + out.nz * radius;
  return true;
}

/* The same sweep against a box (a hut's), in the box's own frame and against
   the box grown by `radius` with its corners rounded, which is exactly the
   shape a circle of that radius cannot enter: a face is met flat, and a
   corner is a circle of the rider's own radius. Fills the same record. */
function sweepBox(ax, az, bx, bz, s, radius, out) {
  const { cos, sin, hw, hd } = s;
  const ux = ax - s.x;
  const uz = az - s.z;
  const lax = ux * cos - uz * sin;
  const laz = ux * sin + uz * cos;
  const ldx = (bx - ax) * cos - (bz - az) * sin;
  const ldz = (bx - ax) * sin + (bz - az) * cos;
  const a = ldx * ldx + ldz * ldz;
  let t = 0;
  let nx = 0;
  let nz = 0;
  let hx;
  let hz;

  const cx = Math.max(-hw, Math.min(hw, lax));
  const cz = Math.max(-hd, Math.min(hd, laz));
  const ex = lax - cx;
  const ez = laz - cz;
  const e = Math.hypot(ex, ez);
  if (e <= radius) {
    // Already in: out the nearest way, which inside the box itself is
    // through whichever side is closest
    if (e > 1e-6) {
      nx = ex / e;
      nz = ez / e;
      hx = cx + nx * radius;
      hz = cz + nz * radius;
    } else if (hw - Math.abs(lax) < hd - Math.abs(laz)) {
      nx = lax < 0 ? -1 : 1;
      hx = nx * (hw + radius);
      hz = laz;
    } else {
      nz = laz < 0 ? -1 : 1;
      hx = lax;
      hz = nz * (hd + radius);
    }
  } else {
    // Where the line enters the grown box's slabs, and if that is off a
    // corner, whether it meets the rounding there at all
    const gx = hw + radius;
    const gz = hd + radius;
    let t0 = 0;
    let t1 = 1;
    let axis = -1;
    if (Math.abs(ldx) < 1e-12) {
      if (Math.abs(lax) > gx) return false;
    } else {
      const ta = (-Math.sign(ldx) * gx - lax) / ldx;
      if (ta > t0) { t0 = ta; axis = 0; }
      t1 = Math.min(t1, (Math.sign(ldx) * gx - lax) / ldx);
    }
    if (Math.abs(ldz) < 1e-12) {
      if (Math.abs(laz) > gz) return false;
    } else {
      const ta = (-Math.sign(ldz) * gz - laz) / ldz;
      if (ta > t0) { t0 = ta; axis = 1; }
      t1 = Math.min(t1, (Math.sign(ldz) * gz - laz) / ldz);
    }
    if (t0 > t1) return false;
    const qx = lax + ldx * t0;
    const qz = laz + ldz * t0;
    if (Math.abs(qx) > hw && Math.abs(qz) > hd) {
      const kx = qx < 0 ? -hw : hw;
      const kz = qz < 0 ? -hd : hd;
      if (!sweepCircle(lax, laz, lax + ldx, laz + ldz, kx, kz, radius, out)) return false;
      t = out.t;
      nx = out.nx;
      nz = out.nz;
      hx = kx + nx * radius;
      hz = kz + nz * radius;
    } else {
      t = t0;
      if (axis === 0) nx = -Math.sign(ldx);
      else nz = -Math.sign(ldz);
      hx = qx;
      hz = qz;
    }
  }
  out.t = t;
  out.nx = nx * cos + nz * sin;
  out.nz = -nx * sin + nz * cos;
  out.px = s.x + hx * cos + hz * sin;
  out.pz = s.z - hx * sin + hz * cos;
  out.approach = a > 1e-10
    ? Math.max(0, Math.min(1, -(ldx * nx + ldz * nz) / Math.sqrt(a)))
    : Math.max(0, Math.min(1, 1 - e / radius));
  return true;
}

// Stamped on a shared contact the rider began this step inside; see `collideWith`.
let collideStep = 0;
const collisionPropSolids = [];

function collide() {
  const zLo = Math.min(prev.z, rider.pos.z) - RIDER.radius;
  const zHi = Math.max(prev.z, rider.pos.z) + RIDER.radius;
  collideStep += 1;
  // The huts keep their own short list; see `HUT_BOXES` in huts.js.
  props.querySolids(zLo, zHi, collisionPropSolids);
  if (collideWith(collisionPropSolids, zLo, zHi)) return;
  if (collideWith(huts.solids, zLo, zHi)) return;
  collideWith(groomer.solids, zLo, zHi);
}

// A volume holds the rider out of itself: back to the swept entry point,
// and no velocity left aimed into it, so a graze slides on round it.
function holdOut(restitution) {
  rider.pos.x = sweepHit.px + sweepHit.nx * 0.03;
  rider.pos.z = sweepHit.pz + sweepHit.nz * 0.03;
  const inward = rider.vel.x * sweepHit.nx + rider.vel.z * sweepHit.nz;
  if (inward < 0) {
    rider.vel.x -= inward * restitution * sweepHit.nx;
    rider.vel.z -= inward * restitution * sweepHit.nz;
  }
}

// One list's pass; true when the rider went down and the step is over.
function collideWith(solids, zLo, zHi) {
  /* A stone, a log or a fence is several circles sharing one contact, and
     inside any of them is inside the whole thing. Marked before the pass,
     whatever order the circles come in: a rider who came down into one
     circle of a stone was struck by the next one they slid into. */
  for (let i = 0; i < solids.length; i++) {
    const s = solids[i];
    if (!s.contact || s.hw !== undefined) continue;
    if (s.z + s.r < zLo || s.z - s.r > zHi) continue;
    const dx = prev.x - s.x;
    const dz = prev.z - s.z;
    const reach = s.r + RIDER.radius;
    if (dx * dx + dz * dz <= reach * reach) s.contact.inside = collideStep;
  }
  for (let i = 0; i < solids.length; i++) {
    const s = solids[i];
    if (s.z + s.r < zLo || s.z - s.r > zHi) continue;
    if (Math.abs(s.x - rider.pos.x) > s.r + 6) continue;

    // Threading a tree no longer pays out, so a miss is simply a miss
    if (!(s.hw === undefined
      ? sweepCircle(prev.x, prev.z, rider.pos.x, rider.pos.z,
        s.x, s.z, s.r + RIDER.radius, sweepHit)
      : sweepBox(prev.x, prev.z, rider.pos.x, rider.pos.z,
        s, RIDER.radius, sweepHit))) continue;
    // Anything with a real top can be cleared in the air. Trees carry top: 99
    // because you do not jump a tree. Height is judged at horizontal impact,
    // not at the end of the step, so a landing cannot clear or strike solely
    // because the two axes were sampled at different times.
    const impactY = prev.y + (rider.pos.y - prev.y) * sweepHit.t;
    if (impactY > s.top + 0.15) continue;
    /* Grace, and the demo loop, spare the rider a strike — not the volume.
       Skipping outright let a rider getting up from a wipeout walk on through
       the trunk that had just put them down. */
    if (rider.grace > 0 || game.mode === 'attract') {
      if (s.volume) holdOut(1);
      continue;
    }
    const contact = s.contact || s;
    /* Inside a rock or a log when the step began, never having touched it:
       the rider came down onto it from above, having cleared its side in the
       air. Pushing them out from there threw them up to a metre and a half
       sideways — often back up their own path and into a full-speed strike —
       so they ride off it instead. A hut's box is a building: landing on it
       is still a crash. */
    if (!contact.hit && s.hw === undefined
      && (sweepHit.t === 0 || contact.inside === collideStep)) continue;
    // A tumbling body is held out of what it slides into, and only held: the
    // wipeout has already happened. Left out, it slid through every trunk,
    // rock and hut wall in its path.
    if (rider.state === 'fall') {
      if (s.volume) holdOut(1);
      continue;
    }
    if (s.kind === SOFT) {
      if (contact.hit) continue;
      contact.hit = true;
      s.hit = true;
      rider.brush(s.drag ?? PROPS.shrubDrag);
      spray.burst(rider.pos,
        (rider.pos.x - s.x) * 0.6, (rider.pos.z - s.z) * 0.6, 18, 0.7);
      audio.thud();
      chase.kick(0.5);
      input.rumble(0.25, 0.1, 90);
      continue;
    }
    // One response per contact. `collide()` runs per physics substep, so a
    // rider still inside the trunk's radius on the next step would take a fresh
    // impulse and a fresh multiplicative speed cut each time — which made
    // the same graze measurably harsher on a 144 Hz display than a 60 Hz one.
    /* …but one response is not a hole. This used to skip a struck volume
       outright, so a rock, a fence or a log was solid exactly once: a rider
       who glanced off it and steered back in rode straight through. */
    if (contact.hit) {
      if (s.volume) holdOut(1);
      continue;
    }
    contact.hit = true;
    s.hit = true;
    s.grazed = true;

    /* What happens next is the rider's decision, not this loop's. It used to
       be judged here, on how centrally the trunk was caught and nothing
       else, so a tree clipped at walking pace and the same tree at 150 km/h
       were the same event. All this hands over now is the direction of the
       push and how square the contact was; the speed going into it is what
       decides whether that is a wobble or a very long tumble. */
    const closeness = sweepHit.approach;
    const outcome = rider.strike(sweepHit.nx, sweepHit.nz, closeness);
    if (s.volume) {
      /* A rock, a fence or a tree is a volume, not a trigger. Resolve to the
         swept entry point and remove only velocity still aimed into it; the
         tangential component remains, so a graze slides past while a direct
         fall stops. */
      holdOut(outcome === 'fall' ? 1.12 : 1.02);
    }
    // A fall changes the simulation state immediately. Do not let another
    // overlapping hull reposition or strike the tumbling rider in this step.
    if (outcome === 'fall') return true;
    if (outcome === 'brush') {
      audio.thud();
      chase.kick(0.4);
      input.rumble(0.3, 0.1, 100);
    } else if (outcome === 'graze') {
      audio.thud();
      chase.kick(1.0);
      spray.burst(rider.pos, (rider.pos.x - s.x) * 0.5, (rider.pos.z - s.z) * 0.5, 22, 0.9);
      input.rumble(0.6, 0.35, 180);
    }
  }
  return false;
}

/* ==========================================================================
   Attract mode
   ========================================================================== */

const demoControl = {
  turn: 0,
  tuck: false,
  brake: false,
  jump: false,
  trickGrab: false,
  trickFlip: false,
};

function demoInput(dt) {
  demo.t += dt;
  // Steer for the middle of whichever branch of the piste is nearer, with a
  // lazy wander laid over it, so the hill is being ridden rather than tracked
  // The demo rider knows the course: it carves about the guide line, which
  // keeps the attract loop on the corduroy the camera is there to sell.
  const target = guideAt(rider.pos.z - 26) + Math.sin(demo.t * 0.31) * 4;
  const err = target - rider.pos.x;
  const heading = Math.atan2(rider.vel.x, -rider.vel.z);
  const want = Math.atan2(err, 30) - heading;
  demo.turn += (Math.max(-1, Math.min(1, want * 2.4)) - demo.turn) * Math.min(1, dt * 5);
  demoControl.turn = demo.turn;
  demoControl.tuck = Math.sin(demo.t * 0.17) > 0.55;
  demoControl.trickGrab = !rider.grounded && rider.airTime > 0.2;
  return demoControl;
}

/* ==========================================================================
   Loop
   ========================================================================== */

const liveTrickQuery = {
  spin: 0,
  flips: 0,
  halfTurns: 0,
  flipTurns: 0,
  grabTime: 0,
  grabKind: null,
  airTime: 0,
  switchStance: false,
};

function liveTrickName() {
  /* On the snow the live line is the press, once it has carried enough to
     have a name — which is the only feedback a butter gets while it is
     happening, and it is what tells a rider they have made the half turn
     before they let go of it. */
  if (rider.grind) return rider.grind.name;
  if (rider.grounded) {
    if (rider.press > 0.35 && Math.abs(rider.pressSpin) >= RIDER.pressMinSpin) {
      return butterName(Math.abs(rider.pressSpin));
    }
    return '';
  }
  liveTrickQuery.spin = rider.spinAccum;
  liveTrickQuery.flips = rider.flipAccum;
  liveTrickQuery.halfTurns = Math.floor(Math.abs(rider.spinAccum) / Math.PI);
  liveTrickQuery.flipTurns = Math.floor(Math.abs(rider.flipAccum) / TAU);
  liveTrickQuery.grabTime = rider.grabTime;
  liveTrickQuery.grabKind = rider.grabKind;
  liveTrickQuery.airTime = rider.airTime;
  // Nothing in the air changes the stance, so this is the take-off stance —
  // the one the landing will be named and paid by. See `land` in rider.js.
  liveTrickQuery.switchStance = rider.switchStance;
  return trickName(liveTrickQuery, CLEAN) || '';
}

/* The per-frame callbacks, built once. Arrow literals in the loop body are
   a fresh closure allocation every frame — individually nothing, together
   the steady GC churn behind the occasional minor-collection hitch. */
let lastLightningCell = -1;
function updateWeatherAudio(w) {
  if (w.lightningCell < 0 || w.lightningCell === lastLightningCell) return;
  // Consume the event even in the demo or before audio unlock. The storm
  // continues across checkpoint restarts; missed strikes never queue up.
  lastLightningCell = w.lightningCell;
  if (game.mode === 'playing' && w.lightningStrength > 0) {
    audio.thunder(w.lightningStrength);
  }
}

// The village church marks the turns of the day, four strokes at a time.
const BELL_PHASES = ['DAWN', 'DAY', 'BLUE HOUR'];
let lastPhase = '';
function ringTheHour(phase) {
  if (phase === lastPhase) return;
  const first = !lastPhase;
  lastPhase = phase;
  if (!first && game.mode === 'playing' && BELL_PHASES.includes(phase)) audio.bell(4);
}

// Something of the mountain's own every so often, louder than nothing only
// because the wind is not: at speed it is lost in it, as it should be.
let nextVoice = 12;
function mountainVoices(dt, w) {
  nextVoice -= dt;
  if (nextVoice > 0) return;
  nextVoice = 14 + Math.random() * 20;
  const pan = (Math.random() < 0.5 ? -1 : 1) * (0.3 + Math.random() * 0.5);
  if (w.storm > 0.45) audio.creak(pan);
  else if (w.night > 0.6) audio.owl(pan);
  else if (w.night < 0.2) audio.chough(pan);
}

const onWildlifeNear = (x, z, kind) => {
  if (game.mode === 'playing' && (rider.state === 'ride' || rider.state === 'air')) {
    // Use the last drawn view: world X reverses the cue on a traverse, and
    // the rider's facing can spin independently of the chase camera.
    const view = camera.matrixWorld.elements;
    const side = (x - rider.pos.x) * view[0] + (z - rider.pos.z) * view[2];
    nearMiss(kind, Math.sign(side) * 0.7);
  }
};
const onCocoa = () => {
  if (game.mode !== 'playing') return;
  award(SCORE.cocoa * game.combo, 'COCOA STOP', 'near');
  goal('cocoa');
  // A stop at the hut is a rest, and it hands back a chunk of meter.
  feedFlow(game, 0.22);
  syncCombo();
  audio.cocoa();
  input.rumble(0.3, 0.15, 200);
};

let lastStep = 0;
let last = 0;
let tickStep = 0;
let cpuFrameMs = 0;
const skipFrame = createFramePacer(RENDER.frameMs);

/* The top of a big-air flight is held for a second: the whole world runs slow
   while the rider hangs there, and is back to speed well before the landing
   has to be judged. Not in a race, where a second is a second. */
const HANG = { rate: 0.42, clear: 5, up: -3, down: -15 };
const stillPreferred = window.matchMedia?.('(prefers-reduced-motion: reduce)');
let worldRate = 1;
function hangTime(dt) {
  const hanging = game.mode === 'playing' && !race && !stillPreferred?.matches
    && rider.state === 'air' && rider.kicker
    && rider.vel.y < HANG.up && rider.vel.y > HANG.down
    && rider.pos.y - heightAt(rider.pos.x, rider.pos.z) > HANG.clear;
  worldRate += ((hanging ? HANG.rate : 1) - worldRate) * (1 - Math.exp(-7 * dt));
  return worldRate;
}

function frame(now) {
  requestAnimationFrame(frame);
  // A pending resize clears the canvas, so its frame is always drawn.
  if (skipFrame(now, last) && !resizeFrame) return;
  const cpuStart = performance.now();
  /* A pending resize is applied here, before this frame draws, rather than in
     its own callback. That callback was queued after this one, so it resized
     — and thereby cleared — the canvas after the frame had been drawn, and
     every resize, rotation or pixel-ratio change showed one black frame. */
  if (resizeFrame) {
    cancelAnimationFrame(resizeFrame);
    resize();
  }
  if (!last) last = now;
  // The unclamped delta exists for exactly one consumer: the resolution
  // governor, which has to tell a sustained 20 fps (act) from a one-off
  // stall (ignore), and cannot do either through the simulation clamp.
  const frameDt = (now - last) / 1000;
  const dt = Math.min(0.05, frameDt) * hangTime(Math.min(0.05, frameDt));
  last = now;

  // Controllers have no key events: menu actions remain available while the
  // world is paused, with ownership kept separate from riding commands.
  if (!document.hidden) {
    input.update(dt, game.mode !== 'playing');
    if (input.state.anyPressed) {
      input.state.anyPressed = false;
      if (game.mode !== 'playing') begin();
    }
  }
  const running = game.mode !== 'paused';
  if (running) photo.close();   // a controller can resume from behind the lens
  /* The resolution governor decides FIRST, so a scale step lands before any
     system converts metres to pixels for this frame. Run at the tail of the
     loop, a step's target resize arrived after the particle systems had
     already baked the old buffer height into their point-size uniforms —
     one frame of subtly mis-sized sprites on exactly the frame the governor
     acted. The unclamped delta is deliberate; see `updatePerformance`. */
  retro.updatePerformance(flickerProbe.freezeResolution ? 0 : frameDt, running);
  if (running) {
    pausedRendered = false;
    pausedWorldReady = false;
    /* The demo rider is a salesman, not a survivor: if it stalls on the
       shoulder or loses the course entirely, it is quietly stood back on
       the line a couple of metres further down and the loop goes on. A
       player never sees a spawn; they see a rider who always knows the way. */
    if (game.mode === 'attract') {
      demo.stall = rider.speed < 2.5 ? demo.stall + dt : 0;
      const offLine = Math.abs(rider.pos.x - guideAt(rider.pos.z));
      if (demo.stall > 2.5 || offLine > 34) {
        const z = rider.pos.z - 4;
        // On the line, so the board frame is built from the snow it stands on.
        rider.reset(z, guideAt(z));
        hadStep = false;
        demo.stall = 0;
        /* The spawn is meant to be invisible, and two systems could still
           betray it: the trail bridged the teleport with a dead-straight
           ribbon the rider never rode (its catch-up interpolation is built
           for motion, not relocation), and the chase camera swept across the
           gap at spring rate. A cleared mark and a cut are what an attract
           loop actually wants. */
        trail.clear();
        chase.reset();
      }
    }
    const control = game.mode === 'attract' ? demoInput(dt) : input.state;

    // Fixed-step physics, so a jump is the same size on every machine
    let steps = 0;
    lastStep += dt;
    while (lastStep >= STEP && steps < 8) {
      prev.copy(rider.pos);
      // Where the newest step began, kept for the render interpolation below.
      stepFrom.copy(rider.pos);
      // The drawn angles: physics plus the landing snap's undrained glide.
      stepFromYaw = rider.yaw + rider.yawGlide;
      stepFromFlip = rider.flip + rider.flipGlide;
      hadStep = true;
      rider.step(STEP, control);
      // A latched tap is retired by the step that read it, never by the frame
      // that produced it — above 120 Hz some frames run no steps at all, and
      // an ollie consumed by one of those was an ollie that never happened.
      input.stepped();
      // Obstacle sweeps belong to the same clock as motion. Running this once
      // per rendered frame made a fast tree impact subtly display-rate
      // dependent even though the rider itself was fixed-step.
      collide();
      checkGates();
      stepFlow();
      lastStep -= STEP;
      steps += 1;
    }
    if (steps >= 8) lastStep = 0;
    if (rearmProps) {
      // Once down, everything is solid again: what put the rider over can put
      // them over afresh once they are up.
      props.rearm();
      rearmProps = false;
    }

    /* The environment is rendered, so its positional half uses the same
       fixed-step interpolation as the lens and rider model. Keep this as a
       separate immutable sample: simulation, collisions and streaming below
       still consume the integrator's true position. */
    const stepAlpha = Math.min(1, lastStep / STEP);
    if (hadStep && game.mode !== 'paused') {
      viewPos.copy(stepFrom).lerp(rider.pos, stepAlpha);
    } else {
      viewPos.copy(rider.pos);
    }

    /* Resolve the whole environment before any system consumes it. Terrain
       used to start its amortised work from the previous frame's sun and the
       forest received the previous wind; that one-frame lag was normally
       small, but it became an obvious discontinuity whenever a build happened
       to begin near dawn, dusk or a storm front. */
    /* A called storm, over and above whatever the ambient dial is doing —
       the guarantee that a session sees real weather without waiting on the
       noise's tail. The call only *opens* a front: the weather walks it in
       over twelve seconds, holds the whiteout, and hands back — see the
       envelope beside `triggerStorm`, which also ignores calls while a front
       is still on the mountain, so this line can stay a plain rate. */
    if (game.mode === 'playing') {
      // Neither clock is run against the luck of the weather
      if (!race && !session && Math.random() < dt / 180) { // on average one call every 3 minutes
        weather.triggerStorm();
      }
    }
    const slide = avalanche.update(dt, rider, camera, game.mode === 'playing');
    game.avalanche = slide;
    weather.setPowder(slide.phase === 'falling' ? 0 : slide.threat * 0.85);
    if (slide.threat > 0) chase.kick(Math.max(0, slide.threat * 0.8 - chase.shake));
    audio.avalanche(slide.threat);
    const w = weather.update(dt);
    updateWeatherAudio(w);
    ringTheHour(w.phase);
    mountainVoices(dt, w);
    retro.setGrade(w, dt);
    // Falling snow is fresh snow: progressively softer, slower and easier to
    // wash out on. The endpoints stay arcade-readable rather than punitive.
    world.grip = 1 - w.storm * (1 - RIDER.stormGrip);
    world.surfaceDrag = 1 + w.storm * (RIDER.stormFriction - 1);
    // The same surface wind the trees and snowfall already answer to now
    // reaches the physics: an airborne rider is leaned on by the storm.
    world.windX = w.windX;
    world.windZ = w.windZ;
    scene.fog.color.copy(w.haze);
    // Lightning whitens the dome, so everything dissolving into the dome
    // whitens with it — a strike that leaves the fog its old colour reads
    // as a bug, not weather.
    if (w.flash > 0.003) scene.fog.color.lerp(flashWhite, w.flash * 0.8);
    scene.fog.near = w.fogNear;
    scene.fog.far = w.fogFar;
    // Everything with a hand-written fog term needs telling where the
    // curtain is this frame; three only does it for its own materials
    for (let i = 0; i < foggedPoints.length; i++) {
      const u = foggedPoints[i].material.uniforms;
      u.uFog.value.copy(scene.fog.color);
      u.uNear.value = w.fogNear;
      u.uFar.value = w.fogFar;
    }
    sky.update(viewPos, w, dt);
    fireworks.update(dt, w, rider.pos, camera);
    // The demo rider is spared a knock-down, as it is spared every solid.
    mountainLife.update(dt, rider, w, game.mode === 'attract');
    torches.update(dt, mountainLife.npcs, w);
    snowmaking.update(dt, w, sky.sunDir, camera, mountainLife.gunNozzle, mountainLife.gunAim);
    groomer.update(dt, rider, w);
    // The terrain's horizon atlas evaluates this direction immediately; a
    // re-anchor only precalculates geometry and the direction-independent
    // horizon facts for the next patch of mountain.
    terrain.setSun(sky.sunDir.x, sky.sunDir.y, sky.sunDir.z, sky.shadowLevel);
    terrain.update(rider.pos.x, rider.pos.z, dt);
    const maxSpacing = RIDER.maxSpeed / RIDER.baseMaxSpeed;
    const spacingSpeed = rider.state === 'ride' || rider.state === 'air'
      ? rider.speed : 0;
    props.update(rider.pos.z, 1 + (maxSpacing - 1)
      * Math.min(1, spacingSpeed / RIDER.maxSpeed));
    // The forest answers this exact frame's weather: crowns lash in a storm
    // wind, flags ripple, and a calm day barely stirs.
    props.setAir(dt, w.windX, w.windZ);

    // A blip per half-rotation, so a 720 sounds like a 720
    if (rider.grounded) {
      tickStep = 0;
    } else {
      const step = Math.floor(Math.abs(rider.spinAccum) / Math.PI)
        + Math.floor(Math.abs(rider.flipAccum) / Math.PI);
      if (step > tickStep) audio.trick(step);
      tickStep = step;
    }

    wildlife.update(dt, rider, onWildlifeNear);
    
    if (game.mode === 'playing') {
      // A tumble can cross a milestone before its crash pulse even finishes.
      // Keep that feedback intact; these at-most-three notices belong to the
      // return to controlled riding. Their points have already been banked.
      if ((rider.state === 'ride' || rider.state === 'air') && game.pendingMilestones.length) {
        for (let i = 0; i < game.pendingMilestones.length; i++) {
          const milestone = game.pendingMilestones[i];
          showMilestone(milestone.kind, milestone.points);
        }
        game.pendingMilestones.length = 0;
      }
      const kmh = rider.speed * 3.6;
      game.topSpeedKmh = Math.max(game.topSpeedKmh, kmh);
      if (kmh >= 100 && game.maxSpeedAnnounced < 100) {
        game.maxSpeedAnnounced = 100;
        earnMilestone('speed', SCORE.comboStep * 200 * game.combo);
      }
      
      /* THE CHAPTER, announced. The range changes character every couple
         of kilometres — glacier shelf, walled couloir, forest vale, powder
         bowls, wind crest (see `CHAPTERS` in terrain.js) — and the only
         place that was ever written down was the debugger. A quiet banner
         at the crossing, which is the blend's midpoint where the name
         flips, says what kind of mountain the next stretch is. Looked up
         twice a second: it changes once in a couple of minutes. */
      chapterCheck -= dt;
      // Let the crash explain itself, then announce the area the rider has
      // recovered into. Keeping the elapsed check due also avoids losing the
      // notice to the tumble, without a queue of places already passed.
      if (chapterCheck <= 0 && (rider.state === 'ride' || rider.state === 'air')) {
        chapterCheck = 0.5;
        goal('metres', Math.max(0, rider.distance - goalMetres));
        goalMetres = rider.distance;
        goal('speed', game.topSpeedKmh);
        goal('score', game.score);
        const chapter = chapterNameAt(rider.pos.z);
        if (chapter !== game.chapter) {
          game.chapter = chapter;
          hud.banner(chapter.toUpperCase(), 0, '', { kicker: 'Entering', hold: 2.4 });
        }
      }

      const powder = stepPowderLine(game, rider,
        getTerrainMaterialAt(rider.pos.x, rider.pos.z).powder, dt);
      if (powder) {
        const points = scorePowder(powder);
        goal('powder', powder);
        award(points * game.combo, 'POWDER LINE', 'near', {
          kicker: [`${Math.round(powder)} m`, game.combo > 1 ? `×${game.combo}` : '']
            .filter(Boolean).join(' · '),
        });
        feedFlow(game, flowFromPoints(points));
        syncCombo();
        audio.chime(Math.min(8, 1 + Math.floor(powder / 60)));
      }

      const dist = Math.floor(-rider.pos.z);
      if (dist >= 1000 && game.maxDistanceAnnounced < 1000) {
        game.maxDistanceAnnounced = 1000;
        earnMilestone('descent1000', SCORE.comboStep * 250 * game.combo);
      } else if (dist >= 5000 && game.maxDistanceAnnounced < 5000) {
        game.maxDistanceAnnounced = 5000;
        earnMilestone('descent5000', SCORE.comboStep * 500 * game.combo);
      }
    }

    huts.update(dt, rider, w, onCocoa);
    rails.update(rider.pos.z, w.night);
    bigAir.update(dt, rider, w.night, rider.state === 'air' && (!!rider.kicker || rider.wall));
    if (race) {
      if (game.mode === 'playing') {
        const event = race.update(dt, rider, w.night);
        if (event) onRace(event);
        showRace();
      } else race.place(rider, w.night);
    } else {
      const playing = game.mode === 'playing';
      if (!session) {
        rivals.update(dt, rider, w, camera, playing && avalanche.state.phase === 'idle' && rider.state !== 'fall');
        showRival();
      }
      if (playing && game.double > 0) game.double = Math.max(0, game.double - dt);
      letters.update(dt, rider, camera, w, playing);
      snowmen.update(rider, playing);
      // Once a visit, the first time one is near: they look like scenery
      if (!snowmanHinted && playing) {
        const ahead = snowmen.live.find((man) => !man.gone && man.z < rider.pos.z && rider.pos.z - man.z < 90);
        if (ahead) {
          snowmanHinted = true;
          hud.banner('Snowman ahead', 0, 'near', {
            kicker: `Ride through it · ${ahead.x < rider.pos.x ? 'left' : 'right'} edge`, hold: 2.4,
          });
        }
      }
      traps.update(rider, w.night, playing);
      showLetters(playing);
      // After everything this frame paid, so the result is the score shown
      if (session) {
        const result = playing ? session.update(dt, game.score) : null;
        showSession();
        if (result) onSession(result);
      }
      yeti.update(dt, rider, w.night, playing && avalanche.state.phase === 'idle' && rivals?.run.phase !== 'racing',
        camera.aspect);
    }
    // In the daily race too: its gates take one way, and the map shows which
    announceWays(game.mode === 'playing');
    drawWaysMap(game.mode === 'playing', dt);

    const center = nearestCenter(rider.pos.x, rider.pos.z);
    const half = corridorHalfAt(rider.pos.z);
    game.pisteOffset = (rider.pos.x - center) / Math.max(1, half);

    /* Everything below this line is drawing, so it reads the interpolated
       rider. Everything above — collisions, wildlife, scoring, the huts —
       already read the integrator's own state, and the true position is
       restored before the frame returns. See the note beside `stepFrom`. */
    let viewSwapped = false;
    let trueYaw = 0;
    let trueFlip = 0;
    if (hadStep && game.mode !== 'paused') {
      truePos.copy(rider.pos);
      trueYaw = rider.yaw;
      trueFlip = rider.flip;
      rider.pos.copy(viewPos);
      /* What is interpolated is the DRAWN angle — the physics angle plus the
         glide the last landing snap left behind (presentation only, never
         seen by the physics that wrote it). That sum is continuous through a
         landing, where the raw yaw snaps one way and the glide the other;
         interpolating the raw yaw and adding the new glide on top drew the
         landing frame up to sixty degrees off for a frame.

         Each delta is wrapped to the nearest whole turn before it is scaled:
         the snap rewrites the yaw by whole turns (a landed 720 is about 4π)
         and lerping across that raw gap swept the model through every
         heading in between. The flip is drawn the same way so a flip does not
         advance in the 0-1-1 cadence of a fast panel; the rig adds
         `flipGlide` itself, so it is taken back out here. */
      const yawStep = trueYaw + rider.yawGlide - stepFromYaw;
      rider.yaw = stepFromYaw + (yawStep - TAU * Math.round(yawStep / TAU)) * stepAlpha;
      const flipStep = trueFlip + rider.flipGlide - stepFromFlip;
      rider.flip = stepFromFlip + (flipStep - TAU * Math.round(flipStep / TAU)) * stepAlpha
        - rider.flipGlide;
      viewSwapped = true;
    }

    chase.update(rider, dt, world);
    // One write, and every material in the world agrees about the sky it is
    // dissolving into. It follows both the sky and the chase camera so the
    // view-space sun cannot lag a carve by one rendered frame.
    shading.update(w, camera, dt, world.height(rider.pos.x, rider.pos.z), rider.pos);
    camera.getWorldDirection(canopyHeading);
    canopy.update(props.solids, rider.pos, canopyHeading, sky.shadowLevel, props.querySolids);
    /* THE BISECT, applied after every system that writes these, so a switch
       actually holds for the frame. Four things can change how a mountain
       looks between one frame and the next, and telling them apart by eye is
       the only method available for a report that software rendering cannot
       reproduce. See `flickerProbe` below for what each one is. */
    applyHides();
    if (flickerProbe.noShade) shading.uniforms.uShadeLevel.value = 0;
    if (flickerProbe.noCloud) shading.uniforms.uCloud.value = 0;
    if (flickerProbe.shadowEveryFrame || flickerProbe.noShadow) {
      const key = keyLight();
      if (key) {
        key.shadow.needsUpdate = !flickerProbe.noShadow;
        // Only `noShadow` touches intensity. `shadowEveryFrame` is about the
        // refresh cadence alone, and pinning intensity here would also freeze
        // the sky's dusk fade — a second variable in a one-variable test.
        if (flickerProbe.noShadow) key.shadow.intensity = 0;
      }
    }
    model.update(rider, dt, w, camera);
    // The animals' eyes answer the lamp: retroreflection needs to know where
    // the beam is, and only the model knows that after its pose is written.
    wildlife.setLamp(model.headlamp.level, model.headlamp.origin, model.headlamp.direction);
    /* The track owns continuous board spray because it already commits the
       contact path at fixed spatial intervals. One interpolated sample now
       drives both the cut in the snow and the sheet thrown from that cut, so
       density is independent of refresh rate and the two effects cannot
       disagree about the buried edge. Fall scraping remains an impact plume,
       as do landing, pushing and collision bursts above. */
    trail.update(rider, dt,
      rider.state === 'ride' ? spray.edgeSample : null);

    if (rider.state === 'fall' && !rider.airborne && rider.speed > 1) {
      // Snow only comes off a fallen body while it is actually touching the
      // hill. Airborne tumbles are wind and silence; the scrape resumes with
      // a low, speed-weighted wake when the body lands again.
      const horizontal = Math.hypot(rider.vel.x, rider.vel.z);
      const backX = horizontal > 0.1 ? -rider.vel.x / horizontal : -rider.heading.x;
      const backZ = horizontal > 0.1 ? -rider.vel.z / horizontal : -rider.heading.z;
      const drag = Math.min(1, rider.speed / 24);
      /* Budgeted against time, like the sparks below: the authored look is
         one frame's puffs at 60 Hz. Emitted per frame, a 144 Hz panel threw
         2.4 times the powder, and at 240 Hz five puffs a frame turned the
         1300-slot spray pool over in about a second, recycling the
         wipeout's own plume before it had settled. Never more in one frame
         than a 60 Hz frame throws, so a slower device does no more work
         than it did; what it cannot fit is forgiven, not banked. */
      const perFrame = Math.max(1, Math.round(1 + drag * 4));
      scrapeCarry += dt * 60 * perFrame;
      const puffs = Math.min(perFrame, Math.round(scrapeCarry));
      scrapeCarry = Math.min(1, scrapeCarry - puffs);
      if (puffs > 0) {
        spray.burst(rider.pos, backX * (0.5 + drag), backZ * (0.5 + drag),
          puffs, 0.38 + drag * 0.62);
      }
    } else {
      scrapeCarry = 0;
    }

    if (rider.grind) {
      railCarry += dt * (rider.grind.rail.kind === RAIL_STEEL ? 95 : 55);
      const chips = Math.min(4, Math.floor(railCarry));
      railCarry = Math.min(1, railCarry - chips);
      if (chips > 0) {
        if (rider.grind.rail.kind === RAIL_LOG) {
          spray.burst(rider.pos, -rider.vel.x * 0.12, -rider.vel.z * 0.12, chips, 0.3);
        } else {
          spray.sparks(rider.pos, -rider.vel.x * 0.05, -rider.vel.z * 0.05, chips);
        }
      }
    }

    /* The max-flow crystal wake (see `sparks` in particles.js), budgeted
       against time rather than frames — a per-frame emit was twice as dense
       at 120 Hz as at 60, and rolled the whole spray pool over in seconds,
       cutting rooster tails short mid-flight. 120 a second is the authored
       60 Hz look. */
    if (game.combo >= SCORE.comboMax && rider.state === 'ride' && rider.grounded && rider.speed > 5) {
      sparkCarry += dt * 120;
      const embers = Math.min(4, Math.floor(sparkCarry));
      if (embers > 0) {
        sparkCarry -= embers;
        spray.sparks(rider.pos, -rider.vel.x * 0.1, -rider.vel.z * 0.1, embers);
      }
      // Sparks the frame cap refused are forgiven, not banked: below 30 fps
      // the debt otherwise grows without bound and is then paid back at the
      // full four-per-frame the moment performance recovers — rolling the
      // spray pool over during the exact recovery the cap exists to protect.
      sparkCarry = Math.min(sparkCarry, 1);
    } else {
      sparkCarry = 0;
    }

    wind.set(w.windX, 0, w.windZ);
    snowfall.setIntensity(w.snow);
    snowfall.update(dt, camera, wind);
    spray.update(dt, camera, wind);
    streaks.update(dt, camera, rider.vel, rider.speed, wind);

    const tumbleSlide = rider.state === 'fall' && !rider.airborne ? rider.speed : 0;
    const surfMat = getTerrainMaterialAt(rider.pos.x, rider.pos.z);
    if (game.mode === 'playing') {
      music.update(dt, {
        flow: game.flow, speed: rider.speed, night: w.night, threat: avalanche.state.threat,
        air: rider.state === 'air' && !rider.grind ? rider.airTime : 0,
      });
    }
    audio.engine(groomer.group.visible
      ? Math.max(0, 1 - groomer.group.position.distanceTo(rider.pos) / 90) : 0);
    audio.ambience(rider.speed, rider.slide, rider.grounded, w.storm,
      rider.carveLoad, tumbleSlide, surfMat, rider.chatter,
      rider.state === 'ride' ? rider.roll : 0, rider.grind);
    /* The icy edge's rattle, in the hands. A pulse every tenth of a second
       while it lasts rather than a rumble per frame: the pad's own motor
       smooths the train into a buzz, and a request every frame at 144 Hz
       is a request the actuator mostly drops. */
    chatterBuzz -= dt;
    // A takeoff or impact can end the last physics step before chatter is
    // cleared. The old edge buzz must not replace that event's pad pulse.
    if (game.mode === 'playing' && rider.state === 'ride' && rider.grounded
      && rider.chatter > 0.25 && chatterBuzz <= 0) {
      chatterBuzz = 0.1;
      input.rumble(0.12 + rider.chatter * 0.28, 0.04, 90);
    }
    retro.setSpeed(rider.speed);
    riderScreen.copy(rider.pos).addScaledVector(rider.normal, 0.9).project(camera);
    retro.setFocus(riderScreen.x * 0.5 + 0.5, riderScreen.y * 0.5 + 0.5);

    /* Where the sun is on the screen, for the rays to march towards. The sky
       owns the answer because it owns the sun — including whether it is
       behind the camera, under the horizon, or smothered by a storm, all of
       which come back as a strength of zero so the whole pass is skipped
       rather than fading. It has to be asked *after* the camera has been
       moved this frame or the rays trail the picture by one. */
    if (sky.project) {
      const s = sky.project(camera);
      // The glow stop rides along so the ray march inherits the sun's own
      // colour — white at noon, amber through the golden hour.
      retro.setSun(s.x, s.y, s.visible, shading.uniforms.uSkyGlow.value);
    }

    game.liveTrick = liveTrickName();

    // The integrator's numbers come back before anything else can run — the
    // next physics step must never see the lens's in-between state.
    if (viewSwapped) {
      rider.pos.copy(truePos);
      rider.yaw = trueYaw;
      rider.flip = trueFlip;
    }
  }

  /* The read-out runs whether or not the world does. It is the surface the
     pause and title screens are drawn on — gated behind `running` it could
     never show the one word ("PAUSED") that explains why nothing is moving,
     and the resume prompt froze mid-blink. Its own signature check keeps a
     still menu costing nothing. */
  hud.update(game, dt, audio.needsGesture);

  retro.updateEffects(dt, running);
  if (running || !pausedRendered || retro.animating) {
    // The frame's statistics start here, so they count the sky probe and the
    // rider's own shadow as well as the world and the post stack.
    renderer.info.reset();
    if (running || !pausedWorldReady || !retro.renderComposite()) {
      const gpuFrame = running ? retro.beginGpuFrame(!!keyLight()?.shadow.needsUpdate) : 0;
      let complete = false;
      try {
        // Where the rider is drawn, which between steps is not where they are.
        riderShadow.update(scene, model.root, camera, sky.shadowLevel, sky.lights);
        sky.renderProbe(renderer, camera);
        terrain.relight(renderer, weather.state, running ? dt : 0);
        retro.render(scene, camera);
        complete = true;
      } finally {
        // Failed or partial submissions are closed, but never become a
        // falsely cheap sample that stops the resolution governor reacting.
        retro.endGpuFrame(gpuFrame, complete);
      }
      pausedWorldReady = !running;
    }
    pausedRendered = !running && !retro.animating;
    if (pausedRendered) photo.drawn();
  }
  cpuFrameMs = performance.now() - cpuStart;
}

/* ==========================================================================
   Fitting the window
   ========================================================================== */

/* Three separate things can change the size of the picture and only one of
   them fires `resize`: the window itself, the visual viewport (a phone's
   URL bar sliding away, or a pinch-zoom), and the device pixel ratio (a
   laptop moved to an external display, or the browser zoomed). The last one
   has no event at all — the standard trick is a media query that matches
   only the current ratio, which stops matching the moment it changes. */
let resizeFrame = 0;

/* Where the phone's own hardware is standing in front of the picture.

   `index.html` opts into `viewport-fit=cover`, which is what lets the mountain
   run under the notch and into the rounded corners — and which also put the
   score behind the camera housing, because the read-out measures its margins
   from the raw edge of the buffer. CSS knows the answer and JavaScript cannot
   ask for it directly, so this is the standard trick: an element whose padding
   is the four `env()` values, measured rather than read.

   It is a zero-size, `aria-hidden` div that never paints. `.hud` is already
   the fixed, full-window layer, so it inherits the right containing block. */
const probe = document.createElement('div');
probe.setAttribute('aria-hidden', 'true');
probe.style.cssText = 'position:absolute;width:0;height:0;visibility:hidden;'
  + 'padding:env(safe-area-inset-top) env(safe-area-inset-right) '
  + 'env(safe-area-inset-bottom) env(safe-area-inset-left)';
hudRoot.appendChild(probe);

function safeInsets(ratio) {
  const s = getComputedStyle(probe);
  const px = (v) => Math.max(0, Math.round(parseFloat(v) * ratio)) || 0;
  return {
    top: px(s.paddingTop),
    right: px(s.paddingRight),
    bottom: px(s.paddingBottom),
    left: px(s.paddingLeft),
  };
}

function resize() {
  resizeFrame = 0;
  pausedRendered = false;
  pausedWorldReady = false;
  const viewport = window.visualViewport;
  const w = Math.max(1, Math.round(viewport?.width || window.innerWidth));
  const h = Math.max(1, Math.round(viewport?.height || window.innerHeight));
  // Browser chrome can change the visible phone area without changing the
  // layout viewport. Size controls and menus to the same glass as the camera.
  document.body.style.width = `${w}px`;
  document.body.style.height = `${h}px`;
  const size = retro.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  // The HUD stays at display resolution even if the 3D world temporarily
  // steps down under GPU pressure. The insets are in CSS pixels and the
  // read-out's buffer is in device ones, so they are scaled on the way in.
  hud.setSize(size.displayWidth, size.displayHeight, 1, 0, 0,
    safeInsets(size.displayHeight / h));
}

function scheduleResize() {
  if (!resizeFrame) resizeFrame = requestAnimationFrame(resize);
}

let ratioQuery = null;

function watchPixelRatio() {
  if (ratioQuery) ratioQuery.removeEventListener('change', onRatioChange);
  ratioQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
  ratioQuery.addEventListener('change', onRatioChange);
}

function onRatioChange() {
  scheduleResize();
  watchPixelRatio();
}

window.addEventListener('resize', scheduleResize);
window.addEventListener('orientationchange', scheduleResize);
document.addEventListener('fullscreenchange', scheduleResize);
document.addEventListener('webkitfullscreenchange', scheduleResize);
if (window.visualViewport) window.visualViewport.addEventListener('resize', scheduleResize);
watchPixelRatio();
resize();

/* A hatch for tuning. Everything in the game is a plain object, so this is
   the whole debugger: read the numbers, or write one and watch what it does
   to the run. */
/* WHAT MIGHT BE MOVING ON THAT MOUNTAIN. Four independent systems change a
   distant face frame to frame, and a flicker report cannot say which: the
   baked horizon self-shadow, the drifting cloud-shadow field, the depth map
   (which deliberately re-renders on alternate frames), and the LOD morph that
   walks re-sampled far-field vertices to their new positions.

   Set one at a time from the console — `__alpen.flicker.noShadow = true` —
   and whichever one stops it is the culprit. `shadowEveryFrame` is the
   interesting one: it undoes the alternate-frame interleave, so if the
   flicker stops with it on, the interleave is what you were seeing. */
const flickerProbe = {
  noShade: false,           // the terrain's own baked horizon shadow
  noCloud: false,           // cloud shadows drifting over the slope
  noShadow: false,          // the dynamic depth map, off entirely
  shadowEveryFrame: false,  // …or on, but refreshed every frame not every other
  get snapMorph() { return terrain.probe.snapMorph; },
  set snapMorph(v) { terrain.probe.snapMorph = !!v; },
  /* AND THE OTHER AXIS. The five above all change how a surface is *shaded*,
     and none of them moved the reported flicker — which rules shading out and
     points at which surface is being drawn at all. These hide whole objects
     instead, so the question becomes "which one of you is it" rather than
     "which effect".

     The relief is the one to try first. `sky.js` puts its mid-distance
     massifs on a shell running from 750 m to 1950 m, the sky group is
     re-centred on the viewer every frame, and the terrain mesh reaches 900 m
     ahead — so the two interpenetrate permanently between 750 and 900 m.
     Both write depth. And the relief's material sets `fog: false` while the
     terrain at that range is entirely fog colour, so the two sides of that
     depth comparison are not even the same colour: whichever wins a given
     pixel, flipping as the far edge of the terrain re-samples under it, is a
     visible difference rather than a harmless one. */
  hideRelief: false,        // sky.js 'mid-distance massifs'
  hideRanges: false,        // the two far fallback ribbons behind it
  hideDome: false,          // the painted sky dome itself
  hideTerrain: false,       // the ground, to see what is behind it
  freezeResolution: false,  // pin the adaptive render scale
};
const hideByName = { hideRelief: 'mid-distance massifs', hideRanges: 'far-range', hideDome: 'sky-dome' };
/* Costs nothing until something is actually hidden, and one more frame after
   that to put it back. A debug switch that traverses the sky graph on every
   frame of every session is a debug switch that has become a tax. */
let hidesActive = false;
function applyHides() {
  const want = flickerProbe.hideRelief || flickerProbe.hideRanges
    || flickerProbe.hideDome || flickerProbe.hideTerrain;
  if (!want && !hidesActive) return;
  hidesActive = want;
  for (const [flag, name] of Object.entries(hideByName)) {
    const show = !flickerProbe[flag];
    sky.group.traverse((o) => { if (o.name === name) o.visible = show; });
  }
  terrain.mesh.visible = !flickerProbe.hideTerrain;
}
let keyLightCache = null;
function keyLight() {
  if (!keyLightCache && sky.lights) {
    keyLightCache = sky.lights.children.find((c) => c.isDirectionalLight) || null;
  }
  return keyLightCache;
}

window.__alpen = {
  flicker: flickerProbe,
  game, rider, camera, chase, world, weather, scene, sky, terrain, props, retro, renderer,
  // `model` is on here for one reason: the rider's drawn orientation is
  // derived from the physics yaw and has been wrong before — mirrored about
  // the fall line, which is invisible going straight and 180° out in a carve.
  // Without a handle on it that can only be checked by eye, and it is exactly
  // the class of bug an eye slides over.
  wildlife, audio, trail, huts, rails, bigAir, avalanche, yeti, groomer, mountainLife, fireworks, rivals, model,
  letters, snowmen, session, traps,
  /* And the handles needed to *drive* the game from here rather than only
     read it. `input` is the live control state, so a carve can be held from
     the console; the three particle systems are the parts of the picture
     whose output cannot be judged from a still frame taken at whatever moment
     the loop happened to be in. Between them the plume a committed turn
     throws can be produced deliberately and then looked at. */
  input, spray, snowfall, streaks,
  /* And the block that decides how everything on the mountain is lit. It is
     the one shared piece of state with no other handle on it: the sun, the
     fog curtain, the cloud deck and its shadow, and the terrain's own baked
     horizon all arrive through here, so a question of the form "which of
     these is putting that on the wall" can only be answered by switching
     them off one at a time. `mountainLife` is here for the same reason —
     its riders are the only things on the hill that move under their own
     steam, and a pose that is wrong is a pose you have to be able to stop. */
  shading, mountainLife, canopy,
  config: { RENDER, RIDER, SCORE, PROPS, GRADE },
  debug: () => ({
    mode: game.mode,
    speed: +(rider.speed * 3.6).toFixed(1),
    flow: +game.flow.toFixed(3),
    flowHold: +game.flowHold.toFixed(2),
    combo: game.combo,
    pos: [rider.pos.x, rider.pos.y, rider.pos.z].map((v) => +v.toFixed(1)),
    state: rider.state,
    grounded: rider.grounded,
    switchStance: rider.switchStance,
    boardForward: +rider.boardForward.toFixed(2),
    upCourse: rider.vel.z > 0.05,
    airTime: +rider.airTime.toFixed(2),
    climbRate: +rider.climbRate.toFixed(2),
    edge: +(rider.edge || 0).toFixed(2),
    bend: +rider.bend.toFixed(2),
    carveLoad: +rider.carveLoad.toFixed(2),
    balance: +rider.balance.toFixed(2),
    contactFootprint: +rider.contactFootprint.toFixed(2),
    compression: +rider.compression.toFixed(3),
    slide: +rider.slide.toFixed(2),
    scrub: +rider.scrub.toFixed(2),
    chatter: +rider.chatter.toFixed(2),
    brake: +rider.brake.toFixed(2),
    pushing: rider.pushing,
    pushPhase: +rider.pushPhase.toFixed(3),
    pushStroke: rider.pushStroke,
    camDistance: +camera.position.distanceTo(rider.pos).toFixed(2),
    fov: +camera.fov.toFixed(1),
    seed: game.seed,
    buffer: [retro.width, retro.height, `${Math.round(retro.scale * 100)}%`],
    msaa: retro.samples,
    performance: {
      frameMs: +retro.frameMs.toFixed(2),
      cpuMs: +cpuFrameMs.toFixed(2),
      gpuMs: retro.gpuMs === null ? null : +retro.gpuMs.toFixed(2),
      gpuFreshShadowMs: retro.gpuFreshShadowMs === null ? null : +retro.gpuFreshShadowMs.toFixed(2),
      gpuReusedShadowMs: retro.gpuReusedShadowMs === null ? null : +retro.gpuReusedShadowMs.toFixed(2),
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
    },
    display: [retro.displayWidth, retro.displayHeight, `${retro.dpr.toFixed(2)} dpr`],
    speedFx: {
      blur: +retro.blur.toFixed(5),
      aberration: +retro.aberration.toFixed(5),
      vignette: +retro.speedVignette.toFixed(3),
      rays: +retro.rayStrength.toFixed(3),
      fall: +retro.fallEffect.toFixed(3),
    },
    solids: props.solids.length,
    biomes: props.debugBiomes(),
    terrainVerts: terrain.vertexCount,
    weather: {
      tod: +weather.state.tod.toFixed(3),
      phase: weather.state.phase,
      night: +weather.state.night.toFixed(3),
      headlamp: +model.headlamp.level.toFixed(3),
      conditions: weather.state.conditions,
      storm: +weather.state.storm.toFixed(2),
      fog: [Math.round(weather.state.fogNear), Math.round(weather.state.fogFar)],
      keyI: +weather.state.keyI.toFixed(2),
      snowGrip: +world.grip.toFixed(2),
      snowDrag: +world.surfaceDrag.toFixed(2),
    },
  }),
};

/* THE REST OF THE BOOT, broken across three paints instead of run as one.

   Everything below this line used to be a single synchronous block at the end
   of the module, and it is by some distance the longest thing the page does:
   the mountain's opening horizon cache is a quarter of a million probes
   marched on the main thread, and compiling the world's shaders is the sort
   of work a driver can take most of a second over. Measured on a slow machine
   it was two and a half seconds in one task — two and a half seconds in which
   the browser cannot paint, cannot respond, and cannot show a loading bar that
   would otherwise have been the whole point of having one.

   None of that work got faster. What changed is that it now happens in three
   pieces with a paint between them, so the read-out can say which piece is
   running and the title card stays alive while it does. Nothing is deferred
   past the first frame — the mountain is still complete and the shaders are
   still warm before a single pixel of it is shown — and the order is exactly
   the order it was in.

   Two frames rather than one, because one only guarantees the callback runs
   *before* the next paint. The second is what puts the work after it. */
function afterPaint(fn) {
  requestAnimationFrame(() => requestAnimationFrame(fn));
}

/* The plates arrive on the network's own clock and nothing waits for them, so
   this stage closes whenever it closes — usually during the horizon march.

   And it closes on a timer as well, because "whenever it closes" is not the
   same as "eventually". A request that is stalled rather than failed fires
   neither load nor error, and an image element will sit on one for as long as
   the network lets it — which would leave the bar stuck at ninety per cent and
   the invitation hidden over a mountain that is complete, drawn and playable.
   Nothing in the game waits for these plates: the terrain keeps its procedural
   fallback and takes the real one whenever it lands. So after a while the
   honest thing for the read-out to say is that the wait is over, and the
   plate is welcome to arrive afterwards.

   Every other model and map is waited for here as well (see loading.js): one
   that lands after the boot brings its shaders and textures with it, and
   they compile and upload in the middle of a run — a freeze on the snow. So
   the patience is long enough for a slow connection to bring them all, and
   only a stalled request runs it out. */
const SNOW_PATIENCE = 20000;
// The modelled range too, so the title opens on the mountains
const surfacesPromise = Promise.race([
  Promise.all([terrain.surfacesReady, sky.backdropReady, ridersReady, allTracked()]),
  new Promise((settle) => setTimeout(settle, SNOW_PATIENCE)),
]);

/* `compile` builds the programs but uploads nothing: a texture goes up on
   the first frame that draws it, and the boot's one frame draws only what is
   in view. Everything else — the far forest's cards, a crag round the next
   bend, the head torch's halo at the first nightfall — would upload while
   being ridden past. */
function uploadTextures(root) {
  const textures = new Set();
  root.traverse((o) => {
    const materials = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of materials) {
      for (const v of Object.values(m)) if (v?.isTexture) textures.add(v);
      if (m.uniforms) for (const u of Object.values(m.uniforms)) if (u?.value?.isTexture) textures.add(u.value);
    }
  });
  for (const t of textures) if (t.image && !t.isRenderTargetTexture) renderer.initTexture(t);
}

/* Nor does `compile` know of the shadow pass, whose programs are built for
   the first caster of each kind to come by: the yeti, met at speed. So the
   boot's one frame draws every caster, in view or not. */
function showEveryCaster(root) {
  const undo = [];
  const set = (o, key, value) => {
    if (o[key] === value) return;
    undo.push([o, key]);
    o[key] = value;
  };
  root.traverse((o) => {
    if (!o.isMesh || !o.castShadow) return;
    set(o, 'frustumCulled', false);
    for (let up = o; up; up = up.parent) set(up, 'visible', true);
  });
  return () => { for (const [o, key] of undo) o[key] = !o[key]; };
}

afterPaint(async () => {
  /* The sun, before the ground it has to light. The world-fixed horizon cache
     itself is direction-independent, but its very first shader evaluation
     still needs the correct bearing and fade. Zero-length ticks advance no
     clock. */
  const w0 = weather.update(0);
  retro.setGrade(w0, 0);
  sky.update(rider.pos, w0, 0);
  terrain.setSun(sky.sunDir.x, sky.sunDir.y, sky.sunDir.z, sky.shadowLevel);

  restart();
  game.mode = 'attract';
  showMuted(audio.muted);
  boot.step('mountain');

  await surfacesPromise;
  boot.step('snow');
  terrain.snapSnowReady();
  sky.snapBackdrop();

  afterPaint(() => {
    /* Compile every currently resident world material, allocate the shadow
       map, upload the complete opening horizon cache and warm the post stack
       while the canvas is still covered. First use during a landing is the
       wrong time for a driver to discover a shader or a 3.3 MiB texture. */
    retro.compile(scene, camera);
    uploadTextures(scene);
    sky.renderProbe(renderer, camera);
    terrain.relight(renderer, weather.state);
    // A faint sun on screen, so the shafts' pass is compiled and its target
    // allocated now rather than the first time the sun comes into view; the
    // first frame sets the real one.
    retro.setSun(0.5, 0.5, 0.01);
    const hideAgain = showEveryCaster(scene);
    retro.render(scene, camera);
    hideAgain();
    requestAnimationFrame((now) => {
      frame(now);
      document.body.classList.add('ready');
      // Last, and after the first real frame rather than before it, because
      // that frame is where a driver finishes linking what `compile` only
      // asked for. "Ready" should mean the mountain is on the screen.
      boot.step('shaders');
      /* …and only now does the invitation mean anything. See `bootReady`:
         presses during the boot unlocked audio and nothing else, so the
         game is guaranteed to still be sitting on the title card here. */
      bootReady = true;
    });
  });
});
