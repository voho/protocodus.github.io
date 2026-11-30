/* Steil — assembly and the loop.

   Nothing here decides how the bike rides or how the mountain looks; it
   wires together the pieces that do and keeps them in step:

     input (or the pilot) → bike (fixed 240 Hz) → run rules
                                              ↘ snapshot pair → interpolated snapshot
                                              ↘ camera, atmosphere, terrain, vegetation,
                                                props, bike model, particles, audio, HUD
                                              ↘ post

   The physics runs on a fixed step and everything drawn reads one
   interpolated snapshot, so a jump is the same size on every machine and
   the picture is smooth at any refresh rate.

   Before the first key is pressed the game is already running behind the
   curtain, with the pilot riding the course. */

import * as THREE from 'three';

import { createFramePacer } from './frame-pacer.js';
import * as config from './config.js';
import { COURSE } from './course.js';
import { buildTrack } from './track.js';
import { createGround } from './ground.js';
import { createSnapshot, copySnapshot, lerpSnapshot } from './snapshot.js';
import { createAtmosphere } from './atmosphere.js';
import { createPost } from './post.js';
import { createTerrain } from './terrain.js';
import { createVegetation } from './vegetation.js';
import { createProps } from './props.js';
import { createBikeModel } from './bike-model.js';
import { createParticles } from './particles.js';
import { createCamera } from './camera.js';
import { createHud } from './hud.js';
import { createAudio } from './audio.js';
import { createInput } from './input.js';
import { allTracked, trackManager } from './loading.js';

/* ==========================================================================
   WAVE 0 SWAP 1 of 2 — the bike and the source of the ground's heights.

   Until bike.js, the baked DEM, terrain-build.js and solids.js exist, the
   page rides a kinematic bike over an analytic slope. To swap, replace this
   block with
     import { createBike } from './bike.js';
   and a `loadWorld(tier)` that fetches assets/terrain/dem.json and dem.bin,
   decodes them with decodeDem, starts the terrain build (worker, or
   buildTerrain directly) and returns
     { dem, build: Promise<terrain-build result>, solids }
   with registerSolids(solids, result.scattered, PROPS.solidSizes) chained
   onto `build`. Nothing below this block changes.
   ========================================================================== */
import { createKinematicBike as createBike } from './dev/kinematic-bike.js';
import { decodeDem } from './dem.js';
import { buildTerrain } from './terrain-build.js';
import { createSolids, registerSolids } from './solids.js';

async function loadWorld(tier) {
  const fetchAsset = async (name, read) => {
    const response = await fetch(new URL(`../assets/terrain/${name}`, import.meta.url).href);
    if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
    return response[read]();
  };
  const [demJson, demBuffer] = await Promise.all([fetchAsset('dem.json', 'json'), fetchAsset('dem.bin', 'arrayBuffer')]);
  const dem = decodeDem(demJson, demBuffer);
  // The worker gets a copy: the buffer it is sent is detached here.
  const build = new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./terrain-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') return;
      worker.terminate();
      if (data.type === 'done') resolve(data.result);
      else reject(new Error(data.message));
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(event);
    };
    worker.postMessage({ course: COURSE, demJson, demBuffer: demBuffer.slice(0), tier });
  }).catch((err) => {
    console.warn('[steil] terrain worker failed, building on the page:', err);
    return buildTerrain({ course: COURSE, demJson, demBuffer, tier });
  });
  const solids = createSolids();
  return {
    dem,
    build: build.then((result) => {
      registerSolids(solids, result.scattered, config.PROPS.solidSizes);
      return result;
    }),
    solids,
  };
}
/* ============================ end of swap 1 ============================== */

/* ==========================================================================
   WAVE 0 SWAP 2 of 2 — stand-ins for run.js, pilot.js and course-rules.js.

   Shaped like DESIGN §3.4. To swap, replace this block with
     import { createRun } from './run.js';
     import { createPilot } from './pilot.js';
     import { designSpeed } from './course-rules.js';
   What main reads beyond the §3.4 signatures: `run.state.time` (seconds on
   the clock), `run.best?.time`, and `run.splits` as [{ index, time, delta }].
   ========================================================================== */
function designSpeed() {
  return null;
}

function createRun(track, { load, save }) {
  const state = { phase: 'ready', time: 0 };
  const splits = [];
  const events = [];
  // A bike length short of the line, so the clock starts on a rolling wheel.
  const start = track.frameAt(track.startS - 3, {});
  let best = load();
  let startedAt = 0;
  let next = 1;
  const medalFor = (time) => {
    const m = COURSE.medals;
    return !m ? null : time <= m.gold ? 'gold' : time <= m.silver ? 'silver' : time <= m.bronze ? 'bronze' : null;
  };
  const payload = (assist) => ({
    game_name: 'steil', game_mode: 'time_trial', level: track.id, difficulty: assist,
  });
  return {
    state,
    splits,
    get best() { return best; },
    medalFor,
    reset() {
      state.phase = 'ready';
      state.time = 0;
      splits.length = 0;
      next = 1;
    },
    update(snapshot, simTime) {
      events.length = 0;
      if (state.phase === 'ready' && snapshot.s >= track.startS) {
        state.phase = 'running';
        startedAt = simTime;
        events.push({ type: 'start' });
      }
      if (state.phase !== 'running') return events;
      state.time = simTime - startedAt;
      const last = track.checkpoints.length - 1;
      while (next <= last && snapshot.s >= track.checkpoints[next].s) {
        const was = best?.splits?.[next - 1];
        const delta = was == null ? null : state.time - was;
        splits.push({ index: next, time: state.time, delta });
        if (next < last) {
          events.push({ type: 'checkpoint', index: next, time: state.time, delta });
          const section = track.sections[next];
          if (section) events.push({ type: 'section', id: section.id, name: section.name });
        } else {
          state.phase = 'finished';
          const improved = !best || state.time < best.time;
          if (improved) {
            best = { time: state.time, splits: splits.map((split) => split.time) };
            save(best);
          }
          events.push({
            type: 'finish', time: state.time, medal: medalFor(state.time), best: best.time, improved,
          });
        }
        next += 1;
      }
      return events;
    },
    respawnPoint: () => ({ s: start.s, x: start.x, z: start.z, heading: start.heading, speed: 0 }),
    analyticsStart: (action, assist) => ({ ...payload(assist), action }),
    analyticsEnd: (assist) => ({
      ...payload(assist),
      result: 'win',
      score: ['bronze', 'silver', 'gold'].indexOf(medalFor(state.time)) + 1,
      duration_seconds: Math.round(state.time),
    }),
  };
}

function createPilot(track) {
  const ahead = {};
  return {
    reset() {},
    control(snapshot, out) {
      track.frameAt(snapshot.s + 6, ahead);
      out.steer = Math.max(-1, Math.min(1, ahead.curvature * 8 - snapshot.d * 0.25));
      out.pedal = snapshot.speed < 7 ? 1 : 0;
      out.brake = snapshot.speed > 11 ? 0.5 : 0;
      out.hop = false;
      out.shift = 0;
      return out;
    },
  };
}
/* ============================ end of swap 2 ============================== */

// Before anything below starts a load, so every one of three's is counted.
trackManager(THREE.DefaultLoadingManager);

const { RENDER, MOBILE_RENDER, RUN } = config;
// bike.step advances exactly this much (BIKE.dt), so the loop must feed it
// exactly this much.
const STEP = 1 / 240;
const ASSIST_KEY = 'steil.assist';
const BEST_KEY = 'steil.best.v1';
// Seconds the result stays up before anything can restart the run: a press
// already on its way when the wheel crossed the line must not skip it.
const FINISH_GUARD = 1;
// How far past the finish the attract rider goes before starting over. The
// centre line continues 60 m beyond the line.
const ATTRACT_RUNOUT = 30;

/* The loading bar's first stage closes on this line: imports are evaluated
   before any statement in a module body, so by now the engine, this file and
   everything it pulls in have been fetched and parsed. Nothing in the game
   depends on the read-out being there. */
const boot = window.__steilBoot || { step() {}, giveUp() {}, fail() {} };
boot.step('engine');

const canvas = document.getElementById('stage');
const hudRoot = document.querySelector('.hud');
const curtain = document.querySelector('.curtain');
const pad = document.querySelector('.pad');

/* ==========================================================================
   Renderer
   ========================================================================== */

/* If WebGL is off, unsupported or out of contexts, the module stops here, so
   the curtain has to stop inviting input before it does. */
let renderer;
try {
  renderer = new THREE.WebGLRenderer({
    canvas,
    // Nothing reaches the default framebuffer but the post stack's final
    // fullscreen triangle; the scene target carries its own MSAA.
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
  });
} catch (err) {
  document.body.classList.add('no-webgl');
  const inner = curtain.querySelector('.curtain-inner');
  inner.querySelectorAll('.keys, .go, .pause-only, .finish-only').forEach((node) => node.remove());
  const note = inner.querySelector('.tagline');
  if (note) {
    note.textContent = 'Steil could not start WebGL. Try enabling graphics acceleration '
      + 'in your browser or updating your graphics driver.';
  }
  curtain.classList.add('on');
  curtain.style.cursor = 'default';
  // Nothing else is going to arrive; the message above is the page now.
  boot.giveUp();
  throw err;
}
renderer.setClearColor(0x000000, 1);
// The tone map is the composite's job (post.js), on an HDR target.
renderer.toneMapping = THREE.NoToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
// r185 folded the soft variant into this one; the old enum warns on boot.
renderer.shadowMap.type = THREE.PCFShadowMap;

/* The tier is fixed for the page load. A coarse pointer is a phone; a
   software rasteriser is CI or a machine with no GPU, a hundred times slower
   than one. Everything else starts high, and `?quality=` overrides. */
const askedTier = new URLSearchParams(window.location.search).get('quality');
function softwareGl() {
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return !!info && /swiftshader|llvmpipe/i.test(String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)));
}
const tier = ['low', 'medium', 'high'].includes(askedTier) ? askedTier
  : MOBILE_RENDER || softwareGl() ? 'low' : 'high';

/* ==========================================================================
   World
   ========================================================================== */

// A failed DEM fetch leaves nothing to ride on; the bar must say so.
const world = await loadWorld(tier).catch((err) => {
  boot.fail();
  throw err;
});
const track = buildTrack(COURSE);
const ground = createGround(track, world.dem);

const scene = new THREE.Scene();
// Stock USE_FOG needs a fog on the scene; atmosphere.apply supplies the
// actual fog, so these numbers are never seen.
scene.fog = new THREE.Fog(0, 1, 2);
const camera = new THREE.PerspectiveCamera(RENDER.fov, 16 / 9, RENDER.near, RENDER.far);

const ctx = {
  renderer, scene, camera, tier, mobile: MOBILE_RENDER,
  atmosphere: null, track, ground, config,
};
// First: every material made below goes through atmosphere.apply.
const atmosphere = createAtmosphere(THREE, ctx);
ctx.atmosphere = atmosphere;
const post = createPost(THREE, ctx);
const terrain = createTerrain(THREE, ctx, world.build);
const bikeModel = createBikeModel(THREE, ctx);
const particles = createParticles(THREE, ctx);
const chase = createCamera(THREE, ctx, { solids: world.solids });
// Everything with a `ready` promise and an optional `restore()`. Vegetation
// and props join once the terrain build they are placed from has finished.
const modules = [atmosphere, terrain, bikeModel, particles, chase];

const hud = createHud(hudRoot);
// The course line's checkpoint ticks (the interior ones) and the medal targets.
hud.setCourse({
  ticks: track.checkpoints.slice(1, -1).map((point) => (point.s - track.startS) / (track.finishS - track.startS)),
  medals: COURSE.medals,
});
const audio = createAudio();
// Water is heard where a bridge crosses it.
audio.setStreams(track.features.filter((feature) => feature.type === 'bridge')
  .map((feature) => (feature.s0 + feature.s1) / 2));

/* ==========================================================================
   Game state
   ========================================================================== */

function readAssist() {
  try {
    return localStorage.getItem(ASSIST_KEY) === 'sim' ? 'sim' : 'assisted';
  } catch { return 'assisted'; } // storage can be blocked; the default still rides
}

function loadBest() {
  try {
    return JSON.parse(localStorage.getItem(BEST_KEY));
  } catch { return null; }
}

function saveBest(best) {
  try {
    localStorage.setItem(BEST_KEY, JSON.stringify(best));
  } catch { /* the record still stands for this session */ }
}

const game = {
  mode: 'attract',       // attract | playing | crash | paused | finished
  resume: 'playing',     // what a pause interrupted: playing or crash
  assist: readAssist(),
  time: 0,               // seconds of running frames; what shaders animate on
  section: '',
  split: null,           // { index, delta } of the last checkpoint
  medal: null,
  wrongWay: false,
  autopilot: false,
};

const bike = createBike({
  sample: ground.sample, height: ground.height, solids: world.solids, track,
}, { assist: game.assist });
const pilot = createPilot(track, ground, {});
const run = createRun(track, { designSpeed: designSpeed(track, ground), load: loadBest, save: saveBest });

/* The newest two physics states and the blend of them that is drawn. Only
   `view` reaches the modules; `cur` is what the rules and the pilot read. */
const prev = createSnapshot();
const cur = createSnapshot();
const view = createSnapshot();
// timeScale: simulated seconds per drawn second (slow motion), for what ages on sim time.
const frameInfo = { dt: 0, time: 0, snap: view, mode: 'attract', reducedMotion: false, timeScale: 1 };
const hudView = {
  mode: 'attract', time: 0, speed: 0, section: '', split: null, best: null, medal: null,
  assist: game.assist, preload: 0, wrongWay: false, progress: 0, muted: audio.muted,
};
const pilotControl = { steer: 0, pedal: 0, brake: 0, hop: false, shift: 0 };
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const riderPos = new THREE.Vector3();

let accumulator = 0;
// The run's clock source. It advances in real seconds through a crash's slow
// motion, so a crash costs what it took and no less.
let simTime = 0;
let crashTimer = 0;
let finishedFor = 0;
let attractStall = 0;
let pausedFor = 0;
let frozenTime = null;   // qa.freeze: the time shaders see, pinned
/* The drop-in waits for the mountain. Listeners are live long before the
   game can show anything, and a press made at a loading screen must not
   start a run seconds later with nobody watching. `audio.start()` is the
   exception: a context can only be unlocked inside the gesture itself. */
let bootReady = false;
// Whether a run has been dropped into, which attract mode alone cannot say.
let runStarted = false;
// Nothing draws while the context is gone, so nothing may start a run.
let contextLost = false;
// Set once the governor has sat on its floor too long; acted on at the next
// pause or respawn, where a reload costs least.
let tierTired = false;
let floorFor = 0;

const touchPause = pad.querySelector('[data-action="pause"]');
const touchMute = pad.querySelector('[data-action="mute"]');
const controllerNotice = curtain.querySelector('[data-controller-disconnected]');
const graphicsNotice = curtain.querySelector('[data-graphics-lost]');
const assistChooser = curtain.querySelector('[data-assist]');
const curtainPointers = new Map();
let curtainClickReady = false;
let curtainClickDevice = null;

const riding = () => game.mode === 'playing' || game.mode === 'crash';

function showMuted(value) {
  hudView.muted = !!value;
  touchMute?.setAttribute('aria-pressed', String(!!value));
}

function placeBike(point) {
  bike.reset(point);
  bike.snapshot(cur);
  copySnapshot(cur, prev);
  copySnapshot(cur, view);
  chase.reset(cur);
}

// The start gate, for the player and for the attract rider alike.
function startRun() {
  run.reset();
  pilot.reset();
  game.resume = 'playing';
  game.section = track.sections[0]?.name ?? '';
  game.split = null;
  game.medal = null;
  game.wrongWay = false;
  attractStall = 0;
  placeBike(run.respawnPoint());
}

function reloadAsMedium() {
  const url = new URL(window.location.href);
  url.searchParams.set('quality', 'medium');
  window.location.replace(url);
}

function respawn() {
  placeBike(run.respawnPoint());
  game.mode = 'playing';
  hud.banner('Back on the trail');
  if (tierTired) reloadAsMedium();
}

function trackRunStart(action) {
  window.protocodusAnalytics?.track('game_start', run.analyticsStart(action, game.assist));
}

function trackRunEnd() {
  window.protocodusAnalytics?.track('game_end', run.analyticsEnd(game.assist));
}

function begin() {
  if (riding()) return;
  audio.start();
  showMuted(audio.muted);
  if (!bootReady || contextLost) return;
  if (game.mode === 'finished') {
    if (finishedFor >= FINISH_GUARD) restartRun();
    return;
  }
  curtainPointers.clear();
  curtainClickReady = false;
  curtainClickDevice = null;
  controllerNotice.hidden = true;
  // A run starts at the gate, not wherever the attract rider has got to.
  if (!runStarted) {
    startRun();
    trackRunStart('drop_in');
  }
  runStarted = true;
  game.mode = game.resume;
  curtain.classList.remove('on');
  post.fade(1);
}

function pause() {
  if (!riding()) return;
  curtainPointers.clear();
  curtainClickReady = false;
  curtainClickDevice = null;
  game.resume = game.mode;
  game.mode = 'paused';
  pausedFor = 0;
  curtain.dataset.screen = 'paused';
  curtain.classList.add('on');
  post.fade(0.42);
  audio.quiet();
  // The steering ramp and any half-spent tap go; keys still physically held
  // stay, because nothing will announce them again on resume.
  input.calm();
  if (tierTired) reloadAsMedium();
}

/* Back to the gate with the clock at zero: the pause screen's button, R on
   the pause and result screens, and "Ride again". It wakes the audio as
   well, because a pause parks the context. */
function restartRun() {
  if (!runStarted || !bootReady || contextLost) return;
  curtainPointers.clear();
  curtainClickReady = false;
  curtainClickDevice = null;
  controllerNotice.hidden = true;
  input.calm();
  audio.quiet();
  audio.start();
  showMuted(audio.muted);
  startRun();
  trackRunStart('restart');
  game.mode = 'playing';
  curtain.classList.remove('on');
  post.fade(1);
}

function showFinish(e) {
  hud.finish({
    time: e.time,
    medal: game.medal,
    best: e.best,
    improved: e.improved,
    // Checkpoint i closes section i - 1; the last one is the finish line.
    splits: run.splits.map((split) => ({
      name: track.sections[split.index - 1]?.name ?? `Split ${split.index}`,
      time: split.time,
      delta: split.delta,
    })),
  });
}

function finishRun(e) {
  game.mode = 'finished';
  game.medal = e.medal && e.medal !== 'none' ? e.medal : null;
  finishedFor = 0;
  showFinish(e);
  curtain.dataset.screen = 'finished';
  curtain.classList.add('on');
  post.fade(0.6);
  audio.finish(game.medal);
  input.calm();
  // A scripted ride is not a player's result.
  if (!game.autopilot) trackRunEnd();
}

function onRunEvent(e) {
  if (e.type === 'section') game.section = e.name;
  else if (e.type === 'checkpoint') {
    game.split = { index: e.index, delta: e.delta };
    audio.checkpoint(e.delta);
  } else if (e.type === 'wrongway') game.wrongWay = e.on;
  else if (e.type === 'finish') finishRun(e);
}

function onKey(e) {
  // Browser/OS shortcuts must not trigger even the game's own shortcuts.
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.code === 'Escape') {
    if (riding()) pause();
    else begin();
    return;
  }
  if (e.code === 'KeyM') {
    showMuted(audio.toggleMute());
    return;
  }
  if (e.code === 'KeyR') {
    // On the trail R is a respawn and the clock keeps running; on a menu it
    // is a fresh run from the gate.
    if (game.mode === 'playing') respawn();
    else if (game.mode === 'paused') restartRun();
    else if (game.mode === 'finished') begin();
    return;
  }
  if (riding()) return;
  /* Only a key that reads as "go" starts or resumes: F12 or a volume key
     leaves the mode alone. And on the result screen only Enter does, because
     the keys under the player's fingers at the line are riding keys. */
  const key = e.key || '';
  if (game.mode === 'finished' ? key !== 'Enter'
    : key.length !== 1 && key !== 'Enter' && !key.startsWith('Arrow')) return;
  begin();
}

function onMenuAction(action) {
  if (riding()) return;
  if (hud.menu(action)) return;
  // B backs out of help first; only a paused run resumes on it.
  if (action === 'back' && game.mode === 'paused') begin();
}

const input = createInput(window, {
  key: onKey,
  device: hud.setInputDevice,
  menu: onMenuAction,
  disconnect() {
    if (!riding()) return;
    pause();
    controllerNotice.hidden = false;
  },
});
if (window.matchMedia('(hover: none)').matches || 'ontouchstart' in window) {
  document.body.classList.add('touch');
  input.bindTouch(pad);
  if (window.matchMedia('(hover: none)').matches) input.setDevice('touch');
}

bike.on('launch', () => {
  if (riding()) audio.launch();
});
bike.on('hop', () => {
  if (riding()) audio.hop();
});
bike.on('land', (e) => {
  particles.emit('land', cur.cRx, cur.cRy, cur.cRz, cur.vx, cur.vy, cur.vz, Math.min(1, e.vn / 6));
  if (!riding()) return;
  audio.land(e.vn, e.quality);
  if (e.quality !== 'clean') input.rumble(0.4, 0.8, 180);
});
/* The crash sequence is main's: a short slow-motion tumble, then back on the
   trail at the last safe point. The attract rider's crashes are handled where
   it is stepped, and after the finish there is nothing left to respawn for. */
bike.on('crash', () => {
  if (game.mode !== 'playing') return;
  game.mode = 'crash';
  crashTimer = RUN.crashHold;
  audio.crash();
  input.rumble(0.9, 1, 380);
});

/* ==========================================================================
   Curtain
   ========================================================================== */

for (const radio of assistChooser.querySelectorAll('input')) radio.checked = radio.value === game.assist;
assistChooser.addEventListener('change', (e) => {
  game.assist = e.target.value === 'sim' ? 'sim' : 'assisted';
  bike.setAssist(game.assist);
  try {
    localStorage.setItem(ASSIST_KEY, game.assist);
  } catch { /* the choice still holds for this session */ }
});
// Choosing an assist level is not "click anywhere to ride", and the arrow
// keys that move between the two radios are not "any key".
assistChooser.addEventListener('click', (e) => e.stopPropagation());
assistChooser.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab' && e.key !== 'Escape' && e.key !== 'Enter') e.stopPropagation();
});

/* The curtain covers the whole screen whenever the game is not being ridden,
   so a click anywhere lands here. Chrome grants touch user activation on the
   synthesized click, not always on pointerdown, which is why the tap path
   starts from the click handler.

   Releasing a finger that was holding a pad button when the pause hid the
   pad can land a click on this curtain. Only gestures begun on the curtain
   may dismiss it. */
curtain.addEventListener('pointerdown', (e) => {
  if (curtain.classList.contains('on')) {
    curtainPointers.set(e.pointerId, e.pointerType === 'touch' ? 'touch' : 'keyboard');
  }
});
// Help and Tab navigation stop propagation before the game's key listener.
// Observe those gestures without changing focus or forwarding commands.
curtain.addEventListener('keydown', (e) => {
  if (!e.repeat && !e.altKey && !e.ctrlKey && !e.metaKey
    && (['Tab', 'Enter', ' ', 'Escape'].includes(e.key) || e.key?.startsWith('Arrow'))) {
    input.setDevice('keyboard');
  }
}, true);
document.addEventListener('pointerup', (e) => {
  // Older Safari sends a MouseEvent click without a pointerId.
  curtainClickReady = curtainPointers.has(e.pointerId);
  curtainClickDevice = curtainPointers.get(e.pointerId);
}, true);
document.addEventListener('pointercancel', (e) => {
  curtainPointers.delete(e.pointerId);
  curtainClickReady = false;
  curtainClickDevice = null;
}, true);
curtain.addEventListener('click', (e) => {
  // A label passes its click on to its radio as a second click from the same
  // pointer, after the first has already spent the gesture's approval.
  if (e.target.name === 'difficulty') return;
  const startedHere = typeof e.pointerId === 'number'
    ? curtainPointers.has(e.pointerId) : curtainClickReady;
  const device = typeof e.pointerId === 'number'
    ? curtainPointers.get(e.pointerId) : curtainClickDevice;
  curtainPointers.delete(e.pointerId);
  curtainClickReady = false;
  curtainClickDevice = null;
  // Ignore shortcut activations without cancelling a link's native default.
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
  if (startedHere && e.detail !== 0) input.setDevice(device);
}, true);
curtain.addEventListener('click', begin);
// It must not also reach the click-anywhere resume, which would run `begin`
// on top of it.
curtain.querySelector('.restart-run').addEventListener('click', (e) => {
  e.stopPropagation();
  restartRun();
});
touchPause?.addEventListener('click', (e) => {
  if (input.isShortcutClick(e)) return;
  e.preventDefault();
  if (e.pointerType !== 'mouse') input.setDevice('touch');
  pause();
});
touchMute?.addEventListener('click', (e) => {
  if (input.isShortcutClick(e)) return;
  e.preventDefault();
  if (e.pointerType !== 'mouse') input.setDevice('touch');
  showMuted(audio.toggleMute());
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
});
// Focus going to another window releases every held key (input.js), so a run
// left going after it is a run nobody is steering.
window.addEventListener('blur', pause);

canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  contextLost = true;
  pause();
  graphicsNotice.hidden = false;
});
canvas.addEventListener('webglcontextrestored', () => {
  contextLost = false;
  graphicsNotice.hidden = true;
  for (const module of modules) module.restore?.();
  chase.reset(view);
  scheduleResize();
});

/* ==========================================================================
   The loop
   ========================================================================== */

/* One physics step and everything that belongs to its clock: the control
   source, the tap latch, the run rules and the crash hold. */
function step() {
  const mode = game.mode;
  if (mode === 'paused') return;
  copySnapshot(cur, prev);
  const racing = mode === 'playing' || mode === 'crash';
  let control = input.state;
  if (!racing || game.autopilot) {
    control = pilot.control(cur, pilotControl);
    if (mode === 'finished') {
      // The pilot keeps the bike on the trail; that the run is over, and the
      // bike should come to a stop, is main's to know.
      control.pedal = 0;
      control.brake = Math.max(control.brake, 0.6);
    }
  }
  bike.step(control);
  // A latched tap is retired by the step that read it, never by the frame
  // that produced it: some frames run no steps at all.
  input.stepped();
  bike.snapshot(cur);

  if (mode === 'attract') {
    /* The attract rider is a salesman, not a competitor: a fall, a stall or
       the end of the course quietly puts it back in the gate. The run rules
       never see it, so it cannot set a record. */
    attractStall = cur.speed < 1 ? attractStall + STEP : 0;
    if (cur.mode === 2 || attractStall > 4 || cur.s > track.finishS + ATTRACT_RUNOUT) startRun();
    return;
  }
  if (!racing) return;

  // A slow-motion step stands for more of the player's time than a normal one.
  const realStep = mode === 'crash' ? STEP / RUN.crashSlow : STEP;
  simTime += realStep;
  const events = run.update(cur, simTime);
  let respawnAsked = false;
  for (let i = 0; i < events.length; i++) {
    if (events[i].type === 'respawn') respawnAsked = true;
    else onRunEvent(events[i]);
  }
  if (game.mode === 'crash') {
    crashTimer -= realStep;
    if (crashTimer <= 0) respawnAsked = true;
  }
  if (respawnAsked && riding()) respawn();
}

function simulate(dt) {
  frameInfo.timeScale = game.mode === 'crash' ? RUN.crashSlow : 1;
  accumulator += dt * frameInfo.timeScale;
  let steps = 0;
  while (accumulator >= STEP && steps < RENDER.maxSteps) {
    step();
    accumulator -= STEP;
    steps += 1;
  }
  // A machine this far behind cannot be caught up by simulating more.
  if (steps >= RENDER.maxSteps) accumulator = 0;
}

/* The drawn half of a frame: one interpolated snapshot, read by every module
   in the contract's order. */
function present(dt) {
  lerpSnapshot(prev, cur, Math.min(1, accumulator / STEP), view);
  frameInfo.dt = dt;
  frameInfo.time = frozenTime ?? game.time;
  frameInfo.mode = game.mode;
  frameInfo.reducedMotion = reducedMotion.matches;
  chase.update(frameInfo);
  atmosphere.update(frameInfo);
  terrain.update(frameInfo);
  vegetation.update(frameInfo);
  props.update(frameInfo);
  bikeModel.update(frameInfo);
  particles.update(frameInfo);
}

function renderWorld() {
  post.setSpeed(view.speed);
  // Half a metre above the bottom bracket is the middle of bike and rider.
  post.setRider(view.px, view.py + 0.5, view.pz);
  post.beginGpuFrame();
  try {
    atmosphere.renderShadows?.();
    post.render(scene, camera);
  } finally {
    // A failed submission is still closed, or the timer query leaks.
    post.endGpuFrame();
  }
}

function fillHudView() {
  hudView.mode = game.mode;
  hudView.time = run.state.time;
  hudView.speed = view.speed;
  hudView.section = game.section;
  hudView.split = game.split;
  hudView.best = run.best?.time ?? null;
  hudView.medal = game.medal;
  hudView.assist = game.assist;
  hudView.preload = view.preload;
  hudView.wrongWay = game.wrongWay;
  hudView.progress = Math.max(0, Math.min(1, (view.s - track.startS) / (track.finishS - track.startS)));
  return hudView;
}

let last = 0;
let cpuFrameMs = 0;
const skipFrame = createFramePacer(RENDER.frameMs);

function frame(now) {
  requestAnimationFrame(frame);
  // A pending resize clears the canvas, so its frame is always drawn.
  if (skipFrame(now, last) && !resizeFrame) return;
  const cpuStart = performance.now();
  /* A pending resize is applied here, before this frame draws, rather than
     in its own callback: that callback would clear the canvas after the
     frame had been drawn, and every resize would show one black frame. */
  if (resizeFrame) {
    cancelAnimationFrame(resizeFrame);
    resize();
  }
  if (!last) last = now;
  // The unclamped delta is for the resolution governor alone, which has to
  // tell a sustained 20 fps from a one-off stall.
  const frameDt = (now - last) / 1000;
  const dt = Math.min(0.05, frameDt);
  last = now;

  // Controllers have no key events, so menus are polled while paused too.
  if (!document.hidden) {
    input.update(dt, !riding());
    if (input.state.anyPressed) {
      input.state.anyPressed = false;
      // Riding keys are still under the fingers at the line; see `onKey`.
      if (game.mode !== 'finished') begin();
    }
  }
  const running = game.mode !== 'paused';
  // First, so a scale step lands before anything converts metres to pixels.
  post.updatePerformance(frozenTime === null ? frameDt : 0, running);
  if (running) {
    if (tier === 'high' && !askedTier) {
      floorFor = post.scale <= RENDER.minScale + 0.01 ? floorFor + dt : 0;
      if (floorFor >= RENDER.floorPatience) tierTired = true;
    }
    if (game.mode === 'finished') finishedFor += dt;
    // A frozen picture is a still one: qa.step moves the bike, the clock
    // moves nothing, and the modules see no time pass.
    if (frozenTime === null) {
      game.time += dt;
      simulate(dt);
    }
    present(frozenTime === null ? dt : 0);
    audio.ambience(view);
  }
  // The read-out runs whether or not the world does: it is the surface the
  // pause and result screens are drawn on.
  hud.update(fillHudView(), dt, audio.needsGesture);

  if (!contextLost) {
    if (running) {
      pausedFor = 0;
      renderWorld();
    } else if (pausedFor <= RENDER.fadeSettle) {
      // The world is drawn once for the pause; after that only the dimming
      // composite is repeated, and then nothing at all.
      if (pausedFor === 0 || !post.renderComposite()) renderWorld();
      pausedFor += dt;
    }
  }
  cpuFrameMs = performance.now() - cpuStart;
}

/* ==========================================================================
   Fitting the window
   ========================================================================== */

/* Three things can change the size of the picture and only one of them
   fires `resize`: the window, the visual viewport (a phone's URL bar sliding
   away), and the device pixel ratio (a laptop moved to another display),
   which has no event at all and is watched with a media query that matches
   only the current ratio. */
let resizeFrame = 0;

/* `viewport-fit=cover` lets the picture run under a notch, and CSS knows
   where the notch is while JavaScript cannot ask. So: an element whose
   padding is the four `env()` values, measured rather than read. */
const probe = document.createElement('div');
probe.setAttribute('aria-hidden', 'true');
probe.style.cssText = 'position:absolute;width:0;height:0;visibility:hidden;'
  + 'padding:env(safe-area-inset-top) env(safe-area-inset-right) '
  + 'env(safe-area-inset-bottom) env(safe-area-inset-left)';
hudRoot.appendChild(probe);

function safeInsets() {
  const s = getComputedStyle(probe);
  const px = (v) => Math.max(0, Math.round(parseFloat(v))) || 0;
  return {
    top: px(s.paddingTop), right: px(s.paddingRight), bottom: px(s.paddingBottom), left: px(s.paddingLeft),
  };
}

function resize() {
  resizeFrame = 0;
  // A resized canvas is a cleared one, so a paused picture is drawn again.
  pausedFor = 0;
  const viewport = window.visualViewport;
  const w = Math.max(1, Math.round(viewport?.width || window.innerWidth));
  const h = Math.max(1, Math.round(viewport?.height || window.innerHeight));
  // Browser chrome can change the visible phone area without changing the
  // layout viewport. Size controls and menus to the same glass as the camera.
  document.body.style.width = `${w}px`;
  document.body.style.height = `${h}px`;
  const maxPixels = MOBILE_RENDER ? RENDER.mobileMaxPixels : RENDER.maxPixels;
  post.setSize(w, h, Math.min(window.devicePixelRatio || 1, Math.sqrt(maxPixels / (w * h))));
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  hud.setSize(w, h, safeInsets());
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

/* ==========================================================================
   The rest of the boot
   ========================================================================== */

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
// Two frames: one only guarantees the callback runs before the next paint.
const afterPaint = () => nextFrame().then(nextFrame);

const build = await world.build;
const vegetation = createVegetation(THREE, ctx, { build });
const props = createProps(THREE, ctx, { build });
modules.push(vegetation, props);
await terrain.ready;
boot.step('terrain');

/* Every model and map is waited for, because one that lands after the boot
   compiles and uploads in the middle of a run. But a stalled request fires
   neither load nor error, so the wait also ends on a timer; the stand-ins
   stay and the real thing is welcome whenever it arrives. */
await Promise.race([
  Promise.all([...modules.map((module) => module.ready), allTracked()]),
  new Promise((settle) => setTimeout(settle, RENDER.assetPatienceMs)),
]);
boot.step('assets');

/* `compile` builds the programs but uploads nothing: a texture goes up on
   the first frame that draws it, and the first frame draws only what is in
   view. Everything else would upload while being ridden past. */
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

/* Two frames with nothing culled, so every program is linked against the
   real targets and every buffer is on the GPU before the curtain can lift.
   Instance counts are clamped to one: the point is the program and the
   upload, not ten thousand trees drawn behind a title. */
function warmFrames() {
  const restore = [];
  scene.traverse((o) => {
    if (!o.isMesh && !o.isPoints && !o.isLine) return;
    const instances = o.isInstancedMesh && o.count > 1 ? o.count : 0;
    restore.push([o, o.frustumCulled, instances]);
    o.frustumCulled = false;
    if (instances) o.count = 1;
  });
  present(0);
  renderWorld();
  renderWorld();
  for (const [o, culled, instances] of restore) {
    o.frustumCulled = culled;
    if (instances) o.count = instances;
  }
}

// The attract rider takes the gate only now, over a mountain that exists.
startRun();
showMuted(audio.muted);
await afterPaint();
// Without the parallel-compile extension compileAsync only polls a timer
// around the same blocking link, and three warns about it on every boot.
// A target is bound for the synchronous part: post draws the scene into one,
// and three builds a different (linear-output) program for a target than for
// the canvas.
const compileTarget = new THREE.WebGLRenderTarget(1, 1);
renderer.setRenderTarget(compileTarget);
const compiled = renderer.extensions.has('KHR_parallel_shader_compile')
  ? renderer.compileAsync(scene, camera) : renderer.compile(scene, camera);
renderer.setRenderTarget(null);
await compiled;
compileTarget.dispose();
uploadTextures(scene);
warmFrames();

/* A hatch for tuning and for the tests. Everything in the game is a plain
   object, so this is the whole debugger. `qa` is what the browser checks
   drive: none of it waits on the animation clock. */
const qa = {
  teleport(s, speed = 0, d = 0) {
    const at = track.frameAt(s, {});
    placeBike({ s, x: at.x + d * at.lx, z: at.z + d * at.lz, heading: at.heading, speed });
  },
  /* Fixed steps, synchronous, nothing drawn. Does nothing while paused. The
     chase camera saw none of those steps, so it is put behind the bike
     rather than left to swing across the gap. */
  step(seconds) {
    for (let n = Math.round(seconds / STEP); n > 0; n--) step();
    chase.reset(cur);
  },
  /* Pins the time every shader animates on, and with it the picture: the
     loop stops stepping the bike (qa.step still does) and the governor holds
     its scale. `freeze(null)` releases it. */
  freeze(time) {
    frozenTime = time ?? null;
    post.freeze(frozenTime !== null);
  },
  /* Rendered and read in one task, because the drawing buffer is not
     preserved: after the next composite the canvas reads back empty. */
  capture(width = 480) {
    present(0);
    renderWorld();
    const glError = renderer.getContext().getError();
    const height = Math.max(1, Math.round(width * canvas.height / canvas.width));
    const small = document.createElement('canvas');
    small.width = width;
    small.height = height;
    const context = small.getContext('2d', { willReadFrequently: true });
    context.drawImage(canvas, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    const mean = [0, 0, 0];
    let lumaMin = 255, lumaMax = 0;
    for (let i = 0; i < data.length; i += 4) {
      mean[0] += data[i];
      mean[1] += data[i + 1];
      mean[2] += data[i + 2];
      const luma = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      lumaMin = Math.min(lumaMin, luma);
      lumaMax = Math.max(lumaMax, luma);
    }
    const pixels = data.length / 4;
    return {
      dataURL: small.toDataURL('image/jpeg', 0.8),
      mean: mean.map((sum) => sum / pixels),
      lumaMin,
      lumaMax,
      // A NaN in the pose or the lens draws a black frame with no error.
      finite: camera.matrixWorld.elements.every(Number.isFinite)
        && [view.px, view.py, view.pz, view.qx, view.qy, view.qz, view.qw].every(Number.isFinite),
      glError,
    };
  },
  counts: () => post.counts(),
  /* For a real M1, never a test: the cost of AO, blur, MSAA and grass at
     eight points down the course, the pilot riding (see post.bench). */
  async bench(frames) {
    const was = game.autopilot;
    game.autopilot = true;
    const stations = Array.from({ length: 8 }, (_, i) => () => qa.teleport(track.startS + (track.finishS - track.startS) * (i + 0.5) / 8, 12));
    const grass = (on) => scene.traverse((o) => { if (o.name.startsWith('grass')) o.visible = on; });
    try {
      return await post.bench(stations, grass, frames);
    } finally {
      game.autopilot = was;
    }
  },
  autopilot(on) {
    game.autopilot = !!on;
  },
};

window.__steil = {
  game, bike, track, ground, run, pilot, renderer, scene, camera, post, atmosphere,
  terrain, vegetation, props, input, audio, config,
  // Beyond the contract's list: the remaining modules and the raw snapshot.
  chase, bikeModel, particles, hud, snapshot: cur,
  debug: () => ({
    mode: game.mode,
    tier,
    assist: game.assist,
    autopilot: game.autopilot,
    frozen: frozenTime,
    time: +run.state.time.toFixed(3),
    section: game.section,
    speed: +(cur.speed * 3.6).toFixed(1),
    s: +cur.s.toFixed(2),
    d: +cur.d.toFixed(2),
    pos: [cur.px, cur.py, cur.pz].map((v) => +v.toFixed(2)),
    bikeMode: cur.mode,
    airTime: +cur.airTime.toFixed(2),
    camDistance: +camera.position.distanceTo(riderPos.set(cur.px, cur.py, cur.pz)).toFixed(2),
    buffer: [canvas.width, canvas.height, `${Math.round(post.scale * 100)}%`],
    performance: {
      cpuMs: +cpuFrameMs.toFixed(2),
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
    },
    muted: audio.muted,
  }),
  qa,
};

frame(await nextFrame());
document.body.classList.add('ready');
// Last, and after the first real frame: "ready" means the trail is on screen.
boot.step('shaders');
/* Only now does the invitation mean anything. Presses during the boot
   unlocked audio and nothing else, so the game is still on the title card. */
bootReady = true;
