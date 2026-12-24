import { createGpuCanvas } from './gpu-canvas.js';
import { WORLDS, PARALLAX_LAYERS, WorldRenderer } from './worlds.js';
import { ENEMY_TYPES, SHIP_PALETTES, drawShip, paintPreview, warmShipSprites, warmGpuShipSprites, warmShip } from './ships.js';
import { createCampaign, beginLevel, update, buyUpgrade, upgradeCost, UPGRADES, WEAPONS, BULLET_SPECTRUM, MAX_UPGRADE, clamp, selectWeapon, shipStats, flightStats, weaponStats, bossWeakPointPosition, applyGroundReward,
  PRIMARIES, SECONDARIES, SUPPLIES, buyGear, buySupply, supplyCost, supplyStock, primaryStats, firingInterval, MAX_POWER, SHIELD_FIRING_RECHARGE, SHIELD_REST_RECHARGE, freshSalt,
  resumeFromCheckpoint, sectorClearBonus, choosePerk, dashCooldown, overdriveTime, OVERDRIVE_FULL, GAUNTLET, BLITZ_WAVES, challengeSector } from './sim.js';
import { PERKS, perkInfo, perkRank, fusionPartner } from './perks.js';
import { contractInfo, signContract } from './contracts.js';
import { FRAMES } from './frames.js';
import { PAINTS, paintInfo } from './paints.js';
import { MEDALS, MEDAL_CREDITS, readRecord, earnedMedals, countEvent } from './medals.js';
import { BARE_CORE, CORE_WORLD, SIGNATURE_WARNING } from './guardians.js';
import { windAt, STRIKE_WARNING, STRIKE_RADIUS } from './hazards.js';
import { isDormant, createDirector, checkpointWave } from './waves.js';
import { OBJECTIVES, objectiveProgress, objectiveLabel, sectorRank, RANK_BONUS } from './objectives.js';
import { Effects, STRIKE_COLORS, warmEffectsTextures, warmGpuEffectTextures } from './effects.js';
import { CombatFeedback } from './combat-feedback.js';
import { difficultyProfile, normalizeDifficulty } from './difficulty.js';
import { RIVAL_NAMES } from './rival.js';
import { GATE_COUNT, GATE_REACH } from './gates.js';
import { eachWire, wirePhase } from './tripwire.js';
import { ESCORT_HULL } from './escort.js';
import { dreadnoughtHull } from './dreadnought.js';
import { DREADNOUGHT_GUNS, LOW_ROLES } from './roles.js';
import { AudioEngine, preloadAudio } from './audio.js';
import { readCampaign, writeCampaign } from './save-game.js';
import { spriteCell, spritesReady, spriteStatus } from './sprite-assets.js';
import { drawProjectiles, drawTracers, volleyLights, warmProjectileTextures, warmGpuProjectileTextures } from './projectile-sprites.js';
import { BONUS_KINDS, BONUS_PALETTE, pickupTexture } from './bonus-sprites.js';
import { environmentIndex, campaignCycle, sectorSky, skyLight, normalizeLevel } from './campaign.js';
import { ENCOUNTER_BRIEFS, ACE_NAMES, encounterSummary } from './encounters.js';
import { warmShopArt, shopArtMarkup } from './shop-art.js';
import { directionForKey, interfaceControls, focusInterfaceControl, moveInterfaceFocus } from './interface-navigation.js';
import { createTouchControls } from './touch-input.js';
import { dailyFlight, recordDaily } from './daily.js';
import { blitzFlight, betterBlitz } from './blitz.js';
import { nextHint } from './hints.js';
import { createGamepadInput } from './gamepad-input.js';
import { objectiveTracker, gauntletTime } from './objective-tracker.js';
import { adaptiveResolutionScale } from './adaptive-resolution.js';

const environment = level => WORLDS[environmentIndex(level)];
const sectorLabel = level => `Sector ${String(level + 1).padStart(2, '0')} · Cycle ${campaignCycle(level) + 1}`;
const sectorSeed = level => campaignCycle(level) ? `tyran-v2-cycle-${campaignCycle(level) + 1}` : 'tyran-v2';
const nextSector = level => Math.min(Number.MAX_SAFE_INTEGER, level + 1);

// CSS preloads alone do not gate launch: a slow title image could keep
// downloading behind the flight. Finish it here and disable its fallback URL
// on failure so returning to the menu cannot retry the request during a run.
async function preloadTitleArt() {
  const image = new Image();
  try {
    image.src = new URL('./assets/hero.jpg', import.meta.url).href;
    await image.decode();
  } catch { document.querySelector('.hero-art').style.backgroundImage = 'none'; }
  finally { image.src = ''; }
}

// Finish downloads, image/font loading and sound preparation before launch.
await Promise.all([
  spritesReady,
  preloadTitleArt(),
  ...[400, 500, 600, 700].map(weight => document.fonts.load(`${weight} 14px "Chakra Petch"`).catch(() => [])),
  preloadAudio(({ completed, total }) => {
    document.getElementById('startup-status').textContent = `Preparing flight… ${Math.round(completed / total * 100)}%`;
  }),
]);

const elements = new Map();
const $ = id => { if (!elements.has(id)) { const el = document.getElementById(id); if (el) elements.set(id, el); } return elements.get(id); };
const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
const setFill = (el, fraction) => { const permille = Math.round(clamp(fraction, 0, 1) * 1000); if (el._tyranFill !== permille) { el._tyranFill = permille; el.style.transform = `scaleX(${permille / 1000})`; } };
const setHidden = (el, hidden) => { if (el.hidden !== hidden) el.hidden = hidden; };
const setAttribute = (el, name, value) => { if (el.getAttribute(name) !== value) el.setAttribute(name, value); };
const setActionLabel = (el, label) => { const arrow = document.createElement('span'); arrow.setAttribute('aria-hidden', 'true'); arrow.textContent = '↗'; el.replaceChildren(label, arrow); };
const canvas = $('game-canvas'), displayCtx = canvas.getContext('2d', { alpha: false });
const gpuSurface = document.createElement('canvas');
gpuSurface.id = 'game-gpu-canvas'; gpuSurface.setAttribute('aria-hidden', 'true'); gpuSurface.hidden = true;
const gpu = new URLSearchParams(location.search).get('renderer') === 'native' ? null : createGpuCanvas(1, 1, gpuSurface);
// Shader terrain and the final image pass; `?effects=on` forces them on a software renderer, `off` disables them.
const effectsChoice = new URLSearchParams(location.search).get('effects');
if (gpu && effectsChoice !== 'off') gpu.enableEffects(effectsChoice === 'on');
// A device too slow for the full-screen passes keeps playing without them from then on.
let fullGraphics = true;
try { fullGraphics = localStorage.getItem('tyran-graphics') !== 'light'; } catch { /* optional */ }
function setFullGraphics(full) {
  fullGraphics = full; gpu?.setFullGraphics(full); renderDirty = true;
  try { localStorage.setItem('tyran-graphics', full ? 'full' : 'light'); } catch { /* optional */ }
}
gpu?.setFullGraphics(fullGraphics);
if (gpu) canvas.after(gpuSurface);
let ctx = gpu || displayCtx;
function syncGpuDisplay() {
  if (!gpu) return;
  const active = ctx === gpu && gpu.usable;
  gpuSurface.hidden = !active; canvas.classList.toggle('gpu-backing-hidden', active);
  if (gpuSurface.style.filter !== canvas.style.filter) gpuSurface.style.filter = canvas.style.filter;
  if (gpuSurface.style.opacity !== canvas.style.opacity) gpuSurface.style.opacity = canvas.style.opacity;
}
const world = new WorldRenderer(), fx = new Effects(), audio = new AudioEngine();
// The title preview starts before flight preparation; it never builds strips inside a frame.
world.deferStrips = true;
// Know the device texture limit before startup previews prepare terrain strips.
if (gpu) world.warmGpuSources(gpu);
const feedback = new CombatFeedback();
let feedbackRevision = -1;
const keys = new Set(), numberFormat = new Intl.NumberFormat('en-US'), number = n => numberFormat.format(Math.floor(n || 0));
const compactRewardFormat = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 });
const rewardNumber = n => n >= 1e15 ? `${compactRewardFormat.format(n / 1e15)}Q` : n >= 10_000 ? compactRewardFormat.format(n) : number(n);
const screens = ['menu-screen', 'pause-screen', 'hangar-screen', 'end-screen'];
let campaign = campaignSummary(readCampaign()), campaignError = null, activeCampaign = false, lastAutosaveTime = 0;
let pendingAutosave = null;
let state = null, selected = 0, scene = 'menu', unlocked = campaign.run?.unlocked || 0;
// One start/end pair per sector attempt; pausing and reopening saved reports
// must not count as another flight or victory.
let analyticsFlight = null;
function trackFlightStart() {
  if (!state || (analyticsFlight?.state === state && analyticsFlight.level === state.level)) return;
  analyticsFlight = { state, level: state.level, time: state.time, ended: false };
  window.protocodusAnalytics?.track('game_start', {
    game_name: 'tyran', game_mode: activeCampaign ? 'campaign' : state.gauntlet ? 'gauntlet' : state.daily ? 'daily' : state.blitz ? 'blitz' : 'practice',
    level: state.level + 1, difficulty: state.difficulty,
  });
}
function trackFlightEnd(result) {
  if (!analyticsFlight || analyticsFlight.state !== state || analyticsFlight.ended) return;
  analyticsFlight.ended = true;
  window.protocodusAnalytics?.track('game_end', {
    game_name: 'tyran', game_mode: activeCampaign ? 'campaign' : state.gauntlet ? 'gauntlet' : state.daily ? 'daily' : state.blitz ? 'blitz' : 'practice',
    level: state.level + 1, difficulty: state.difficulty, result,
    score: Math.floor(state.score), duration_seconds: Math.max(0, state.time - analyticsFlight.time),
  });
}
let W = 1200, H = 900, dpr = 1, previewScroll = 0, clock = 0, lastTime = 0, hudClock = 0;
let surfaceWidth = 0, surfaceHeight = 0;
let announcementUntil = 0, helpPaused = false, helpFocus = null;
// Visual effects always run at full quality; adaptive resolution handles slow displays.
const quality = 'high';
let selectedDifficulty = 'easy';
let keyboardLockEpoch = 0;
const STEP = 1 / 60;
let accumulator = 0, previousScroll = 0, renderAlpha = 1, renderDirty = true, frameHandle = 0, idleHandle = 0;
let resolutionScale = 1, frameAverage = 16.7, fastestFrame = 100, lastAdapt = 0, vignette = null, vignetteKey = 0, adaptiveResolution = true;
let endFade = null;
// Fade the floating instruments with the arena.
const fadeInstruments = $('flight-header');
function setEndFade(opacity) {
  canvas.style.opacity = opacity;
  if (fadeInstruments) fadeInstruments.style.opacity = opacity;
}
const END_IMPACT_HOLD = .22, END_FADE_SECONDS = 1.5;
let bonusOutro = null;
const BONUS_FADE_SECONDS = 1.5, BONUS_BLACK_HOLD = .12;
const perf = { fps: 60, frameMs: 16.7, renderMs: 0, updateMs: 0, renderScale: 1, frames: 0, steps: 0 };
const environmentHit = (...args) => {
  if (state) {
    let focus = 0, pilots = 0;
    for (const player of state.players) if (player.alive) { focus += player.x; pilots++; }
    world.prepareGround(state.width, state.height, args[4] ?? state.scroll, pilots ? focus / pilots : state.width * .5);
  }
  return world.hit(...args);
};
const lerp = (before, after) => (before ?? after) + (after - (before ?? after)) * renderAlpha;
const controls = [{ x: 0, y: 0, fire: false, secondary: false, bomb: false, dash: false, overdrive: false }];
const touch = createTouchControls({
  stick: $('touch-stick'),
  buttons: { fire: $('touch-fire'), secondary: $('touch-secondary'), bomb: $('touch-bomb'), dash: $('touch-dash'), overdrive: $('touch-overdrive') },
  clickRoot: window, isPlaying: () => scene === 'playing', onGesture: () => audio.start(), consume: consumeInput,
});
const gamepad = createGamepadInput({
  isPlaying: () => scene === 'playing',
  onPause: () => { if (scene === 'playing' || scene === 'pause') pause(); },
  pressKey: code => {
    const target = document.activeElement || document.body;
    for (const type of ['keydown', 'keyup']) target.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }));
  },
});

let bestScore = 0;
try {
  audio.mute(localStorage.getItem('tyran-muted') === 'true');
  selectedDifficulty = normalizeDifficulty(localStorage.getItem('tyran-difficulty'));
  touch.setAssist(localStorage.getItem('tyran-touch-assist') === 'true');
  bestScore = Math.max(0, Math.floor(Number(localStorage.getItem('tyran-best-score')) || 0));
} catch { /* Local saves are optional in private/restricted browsing. */ }

// The arcade high score: campaign flights only, kept in this browser.
function recordBestScore() {
  if (!state || !activeCampaign || state.score <= bestScore) return false;
  bestScore = Math.floor(state.score);
  try { localStorage.setItem('tyran-best-score', String(bestScore)); } catch { /* optional */ }
  return true;
}

// Resume reads the authoritative local save on demand. Keep only menu metadata
// here, rather than a second entire flight and destruction ledger after each save.
function campaignSummary(result) {
  if (!result.run) return result;
  const { scene, unlocked, state: { level, credits, score, difficulty } } = result.run;
  return { ok: result.ok, error: result.error, run: { scene, unlocked, state: { level, credits, score, difficulty } } };
}

function saveStatus(message) {
  for (const id of ['save-summary', 'pause-save-status', 'hangar-save-status']) setText($(id), message);
}

// Periodic saves run between frames, after combat has settled. Only one job is
// queued, and it gets a short idle budget before the bounded timeout. Lifecycle
// saves stay synchronous so pause, navigation and tab close retain the latest run.
function cancelQueuedAutosave() {
  if (!pendingAutosave) return;
  const pending = pendingAutosave; pendingAutosave = null;
  if (pending.idle) cancelIdleCallback(pending.handle);
  else clearTimeout(pending.handle);
}
function queueAutosave() {
  if (pendingAutosave) return;
  const pending = { state, idle: typeof requestIdleCallback === 'function', handle: 0, due: performance.now() + 1500 };
  pendingAutosave = pending;
  const schedule = () => {
    pending.handle = pending.idle
      ? requestIdleCallback(save, { timeout: Math.max(1, pending.due - performance.now()) })
      : setTimeout(save, 0);
  };
  const save = deadline => {
    if (pendingAutosave !== pending) return;
    if (pending.idle && !deadline.didTimeout && deadline.timeRemaining() < 8) { schedule(); return; }
    pendingAutosave = null;
    if (state === pending.state && scene === 'playing' && activeCampaign) autosave();
  };
  schedule();
}
function autosave() {
  cancelQueuedAutosave();
  if (!activeCampaign || !state || !['playing', 'hangar', 'victory'].includes(state.status)) return false;
  const result = writeCampaign(state, {
    seed: world.seed, damage: world.damage, destroyed: world.destroyed, unlocked,
  });
  // A failed write keeps the last resumable run and waits before trying again.
  lastAutosaveTime = state.time;
  campaignError = result.error;
  if (result.ok) campaign = campaignSummary(result);
  refreshContinue();
  return result.ok;
}

function resumeCampaign() {
  const result = readCampaign();
  campaign = campaignSummary(result); campaignError = null; refreshContinue();
  if (!result.ok || !result.run) return;
  const run = result.run;
  activeCampaign = true; lastAutosaveTime = run.state.time;
  state = run.state; unlocked = Math.max(unlocked, run.unlocked);
  // Fit the saved arena to the current screen while retaining health, velocity,
  // timers and formation relationships. Loaded flight never advances until Resume.
  const sx = W / state.width, sy = H / state.height;
  for (const list of [state.players, state.enemies, state.bullets, state.pickups]) for (const actor of list) {
    actor.x *= sx; actor.y *= sy; actor.px = actor.x; actor.py = actor.y;
    if (Number.isFinite(actor.originX)) actor.originX *= sx;
  }
  for (const pilot of state.players) {
    pilot.x = clamp(pilot.x, 30, W - 30); pilot.y = clamp(pilot.y, 105, H - 42); pilot.px = pilot.x; pilot.py = pilot.y;
    for (const drone of pilot.wing || []) { drone.x *= sx; drone.y *= sy; drone.px = drone.x; drone.py = drone.y; }
  }
  for (const enemy of state.enemies) scaleScriptX(enemy, sx);
  for (const formation of state.formations) {
    formation.x *= sx; formation.baseX *= sx; formation.y *= sy;
    for (const offset of formation.offsets) { offset.x *= sx; offset.y *= sy; }
  }
  state.width = W; state.height = H; selected = environmentIndex(state.level);
  world.setWorld(state.level, run.seed); world.restoreDamage(run.damage, run.destroyed, run.sceneryVersion);
  warmFleet(state.level); fx.reset(); sinking = shieldFlare = null; feedback.reset(state); keys.clear(); clock = state.time;
  $('announcement').hidden = true; $('boss-hud').hidden = true;
  if (run.scene === 'hangar') showHangar(0, true);
  else if (run.scene === 'end') showEnd(true, true);
  else { setScreen('pause'); $('resume-button').focus({ preventScroll: true }); }
  refreshHUD();
  if (run.migrated) autosave();
  else refreshContinue();
}

// Scripted flight anchors are stored in arena pixels; keep them with the ships on resize.
function scaleScriptX(enemy, factor) {
  for (const key of ['stationX', 'capX', 'diveX0', 'diveTx', 'pathOx']) if (Number.isFinite(enemy[key])) enemy[key] *= factor;
}

function setScreen(next) {
  scene = next;
  if (next === 'playing') trackFlightStart();
  // Only the title and shop previews wait for queued strips. Flight, the pause
  // overlay, the bonus outro and the end screen show the live arena, which may
  // still scroll and must never leave a bare row at the top.
  world.deferStrips = next === 'menu' || next === 'hangar';
  if (next !== 'end') { endFade = null; setEndFade(''); }
  if (next === 'pause') {
    const { director, checkpoint } = state;
    const wave = Math.max(0, Math.min(director.plan.length, director.wave + 1));
    const stage = state.challenge ? 'Bonus flight' : state.enemies.some(e => e.boss && !e.dead) ? 'Sector guardian'
      : state.gauntlet ? 'Guardian approach' : state.blitz ? `Wave ${Math.max(1, wave - director.plan.length + BLITZ_WAVES)} of ${BLITZ_WAVES}` : wave > 0 ? `Wave ${wave} of ${director.plan.length}` : 'Sector entry';
    $('pause-sector').textContent = environment(state.level).name;
    $('pause-wave').textContent = stage;
    $('pause-checkpoint').textContent = state.gauntlet ? `Guardian ${state.level + 1} of 10 · ${gauntletTime(state)}` : state.blitz ? 'One ship. No checkpoint.' : checkpoint ? 'Checkpoint reached' : `Checkpoint at wave ${checkpointWave(director.plan) + 1}`;
    renderObjectives();
  }
  for (const id of screens) if ($(id)) $(id).hidden = id !== `${next}-screen`;
  document.body.dataset.scene = next;
  // Overlays never change arena dimensions; launch reuses the prepared geometry.
  $('hud').hidden = false;
  $('hud').inert = next !== 'playing';
  if ($('touch-controls')) {
    $('touch-controls').hidden = false;
    $('touch-controls').inert = next !== 'playing';
  }
  syncArenaSize();
  // Also covers saved flights, sector transitions and resuming after a resize.
  if (next === 'playing' && state) { world.prepareFlight(W, H, state.scroll); warmGpuSources(); }
  if (next !== 'playing') {
    if (next !== 'bonus-outro') audio.pause();
    keys.clear(); touch.reset();
  }
  if (next !== 'bonus-outro') {
    bonusOutro = null; $('bonus-outro-fade').hidden = true;
    // Stop outgoing voices before restoring sound for shop cues or the next flight.
    audio.setTransitionGain(1);
  }
  if (next !== 'playing' && next !== 'end') canvas.style.filter = '';
  syncKeyboardLock();
  if (state) {
    previousScroll = state.scroll;
    for (const list of [state.players, state.enemies, state.bullets]) for (const actor of list) { actor.px = actor.x; actor.py = actor.y; }
  }
  accumulator = 0; renderAlpha = 1; lastTime = 0; renderDirty = true; requestFrame();
}

function requestFrame() {
  if (frameHandle || document.hidden) return;
  if (idleHandle) { clearTimeout(idleHandle); idleHandle = 0; }
  frameHandle = requestAnimationFrame(frame);
}

function sizeSurface(rect, adaptive = false) {
  surfaceWidth = rect.width; surfaceHeight = rect.height;
  const pixelBudget = quality === 'high' ? 8_300_000 : 2_200_000;
  dpr = Math.min(devicePixelRatio || 1, quality === 'high' ? 1.7 : 1, Math.sqrt(pixelBudget / (rect.width * rect.height))) * resolutionScale;
  canvas.width = Math.round(rect.width * dpr); canvas.height = Math.round(rect.height * dpr);
  gpu?.resize(canvas.width, canvas.height);
  gpu?.prepareSoftLayer(.5);
  // Automatic resolution changes reuse the prepared terrain. Only an explicit
  // viewport/quality change replaces its backing surfaces.
  if (!adaptive) world.setDetailScale(canvas.width, quality);
  perf.renderScale = dpr;
  ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
  if (buildVignette() && gpu) gpu.prewarm(vignette);
  renderDirty = true;
}

// The screen-space shade depends only on the arena's aspect ratio. A small
// rasterized gradient stretches smoothly over any backing size, so adaptive
// resolution changes in flight neither repaint nor re-upload it.
function buildVignette() {
  const key = Math.round(W * 1000);
  if (vignette && vignetteKey === key) return false;
  vignetteKey = key;
  vignette ||= document.createElement('canvas');
  vignette.width = 512; vignette.height = Math.max(1, Math.round(512 * H / W));
  const shade = vignette.getContext('2d');
  shade.setTransform(vignette.width / W, 0, 0, vignette.height / H, 0, 0);
  const gradient = shade.createRadialGradient(W * .5, H * .5, H * .25, W * .5, H * .5, Math.max(W, H) * .75);
  gradient.addColorStop(0, '#02080d00'); gradient.addColorStop(1, '#02080d9c');
  shade.fillStyle = gradient; shade.fillRect(0, 0, W, H);
  vignette._tyranTextureVersion = (vignette._tyranTextureVersion || 0) + 1;
  return true;
}

function resize() {
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const oldW = W, oldH = H;
  // Height fixes the camera scale. Additional screen width reveals more world
  // units; capping or rounding W would stretch the canvas to a different ratio.
  H = 900; W = H * Math.max(1, rect.width) / Math.max(1, rect.height);
  sizeSurface(rect);
  if (state) {
    state.width = W; state.height = H;
    for (const p of state.players) {
      p.x = clamp(p.x / oldW * W, 30, W - 30); p.y = p.y / oldH * H; p.px = p.x; p.py = p.y;
      for (const drone of p.wing || []) { drone.x = drone.x / oldW * W; drone.px = drone.x; drone.py = drone.y; }
    }
    for (const e of state.enemies) { e.x = e.x / oldW * W; e.originX = e.originX / oldW * W; e.px = e.x; e.py = e.y; scaleScriptX(e, W / oldW); }
    for (const formation of state.formations) {
      formation.x *= W / oldW; formation.baseX *= W / oldW; formation.y *= H / oldH;
      for (const offset of formation.offsets) { offset.x *= W / oldW; offset.y *= H / oldH; }
    }
    for (const b of state.bullets) { b.x *= W / oldW; b.px = b.x; b.py = b.y; }
    for (const strike of state.strikes || []) strike.x *= W / oldW;
    for (const gate of state.gates?.list || []) gate.x *= W / oldW;
    if (state.escort) for (const key of ['x', 'px', 'originX']) state.escort[key] *= W / oldW;
    for (const p of state.pickups) { p.x *= W / oldW; const prev = pickupPrev.get(p); if (prev) { prev.x = p.x; prev.y = p.y; } }
    for (const list of [fx.particles, fx.rings, fx.lights, fx.flares]) for (const effect of list) if (!effect.ground) effect.x *= W / oldW;
  }
  if (scene === 'playing') world.prepareFlight(W, H, state.scroll);
  else world.prepare(W, H, scene === 'menu' || scene === 'hangar' ? 0 : state?.scroll || 0);
  requestFrame();
}

function syncArenaSize() {
  const rect = canvas.getBoundingClientRect();
  if (rect.width !== surfaceWidth || rect.height !== surfaceHeight) resize();
}

// A sector's fleet and effect artwork is built on the world's warm queue, one hull class at a time, and uploaded as it
// is made: choosing a sector or reaching the shop spreads the work over frames, and launching finishes what is left.
function warmFleet(index) {
  index = environmentIndex(index);
  meteorWorld = METEOR_WORLDS.has(index) ? index : -1;
  const ships = (key, step) => world.queueWarm(`fleet:${key}`, () => { step(); if (gpu) warmGpuShipSprites(gpu); });
  warmShipSprites(SHIP_PALETTES[index], index, false, ships);
  warmShipSprites(paint, index, true, ships, state?.frame);
  warmShipSprites(DRONE_COLOR, index, true, ships); warmShipSprites(CAPTIVE_COLOR, index, true, ships);
  if (state?.director?.encounters?.some(entry => entry.kind === 'escort')) warmShipSprites(ESCORT_COLOR, index, true, ships, 'bastion');
  if (state?.director?.encounters?.some(entry => entry.kind === 'rival')) warmShipSprites(RIVAL_PAINT, index, true, ships, 'wasp');
  if (index === CORE_WORLD) world.queueWarm('fleet:core', () => warmShip(9, CORE_PALETTE, index));
  world.queueWarm(`fleet:art:${index}`, () => {
    warmProjectileTextures([...WEAPONS, ...PRIMARIES, { id: 'drone', kind: 'pulse', color: DRONE_COLOR }], BULLET_SPECTRUM);
    for (const kind of BONUS_KINDS) pickupTexture(kind);
    warmEffectsTextures([WORLDS[index].color, ...WEAPONS.filter(weapon => weapon.splash).map(weapon => weapon.color)]);
    pilotBarrierTexture(); shieldCellTexture(); mineTexture();
    if (gpu) warmGpuArt();
  });
  if (gpu && meteorWorld >= 0) world.queueWarm(`fleet:meteors:${index}`, () => warmGpuMeteors(index));
  if (state?.director?.encounters?.some(entry => entry.kind === 'dreadnought')) world.queueWarm(`fleet:dreadnought:${index}`, () => {
    const { canvas, shadow, core, shutter } = dreadnoughtHull(SHIP_PALETTES[index]);
    if (gpu) for (const art of [canvas, shadow, core, shutter, tankTurret(SHIP_PALETTES[index].primary)]) gpu.prewarm(art);
  });
}

function warmGpuSources() {
  if (!gpu) return;
  gpu.prepareSoftLayer(.5);
  warmGpuShipSprites(gpu); warmGpuArt(); warmGpuMeteors(meteorWorld);
  if (vignette) gpu.prewarm(vignette);
  world.warmGpuSources(gpu);
  // Uploads queued by background preparation are checked before any frame can draw with them.
  gpu.verifyUploads();
}
// Projectile, effect and pickup artwork: the same for every sector.
function warmGpuArt() {
  warmGpuProjectileTextures(gpu); warmGpuEffectTextures(gpu);
  for (const kind of BONUS_KINDS) gpu.prewarm(pickupTexture(kind));
  gpu.prewarm(pilotBarrierTexture()); gpu.prewarm(shieldCellTexture()); gpu.prewarm(mineTexture());
}
function warmGpuMeteors(index) {
  if (index >= 0) for (let variant = 0; variant < 5; variant++) { const rock = world.getSprite(METEOR_SPRITES[index], variant); gpu.prewarm(rock); gpu.prewarm(meteorShadow(rock)); }
}

// Contextual notices share a compact overlay without moving the arena.
function announce(kicker, title, description = '', seconds = 3, compact = false) {
  $('announcement').classList.toggle('compact', compact);
  $('announcement-kicker').textContent = kicker;
  $('announcement-title').textContent = title;
  $('announcement-description').textContent = description;
  $('announcement').hidden = false;
  announcementUntil = clock + seconds;
}

let seenHints;
try { seenHints = new Set(JSON.parse(localStorage.getItem('tyran-hints') || '[]')); } catch { seenHints = new Set(); }
// Tips belong to the opening sector of a campaign and never interrupt another notice.
function showHint() {
  if (!activeCampaign || state.level || !$('announcement').hidden) return;
  const known = seenHints.size, hint = nextHint(state, controls[0], seenHints);
  if (hint) {
    announce('Tip', matchMedia('(any-pointer: coarse)').matches ? hint.touch : hint.keys, hint.text, 3.2, true);
    seenHints.add(hint.id);
  }
  if (seenHints.size !== known) try { localStorage.setItem('tyran-hints', JSON.stringify([...seenHints])); } catch { /* optional */ }
}

function launch(level = 0, checkpoint = null, persist = true, fromCheckpoint = false) {
  audio.start();
  activeCampaign = persist; lastAutosaveTime = 0;
  level = normalizeLevel(level);
  selected = environmentIndex(level);
  state = createCampaign(level, checkpoint, selectedDifficulty, checkpoint ? 0 : freshSalt());
  state.startLevel = checkpoint?.startLevel ?? level;
  if (persist && !checkpoint) state.credits = MEDAL_CREDITS * earnedMedals(pilotRecord).length;
  state.width = W; state.height = H; beginLevel(state, level);
  if (fromCheckpoint && checkpoint?.checkpoint) resumeFromCheckpoint(state, checkpoint.checkpoint, checkpoint.director?.objectives);
  world.setWorld(level, sectorSeed(level)); warmFleet(level); fx.reset(); sinking = shieldFlare = null; feedback.reset(state); keys.clear(); previousScroll = 0; $('boss-hud').hidden = true;
  setScreen('playing');
  $('announcement').hidden = true;
  autosave(); refreshContinue();
  canvas.focus({ preventScroll: true });
  refreshHUD();
}

function returnToMenu() {
  autosave(); recordBestScore(); savePilotRecord(); renderMedals();
  if (state?.blitz) recordBlitz();
  state = null; activeCampaign = false; fx.reset(); sinking = shieldFlare = null; feedback.reset(state); selectWorld(selected); setScreen('menu');
  $('announcement').hidden = true; $('boss-hud').hidden = true; refreshContinue();
  $(campaign.run ? 'continue-button' : 'launch-button').focus({ preventScroll: true });
}

// Objectives with live progress for the pause screen.
function renderObjectives() {
  const objectives = state?.director?.objectives || [];
  const contract = contractInfo(state?.contract);
  $('pause-objectives').hidden = !objectives.length && !contract;
  $('pause-objectives').innerHTML = (contract ? `<li><b aria-hidden="true">${contract.icon}</b><p><strong>Contract: ${contract.name}</strong> · ${contract.text}</p></li>` : '') + objectives.map(objective => {
    const final = OBJECTIVES[objective.kind].final, progress = objectiveProgress(state, objective);
    const status = objective.done ? 'Done' : final ? (objective.kind === 'precision' ? `${progress}%` : progress ? 'On track' : 'Missed') : `${Math.min(progress, objective.target)} / ${objective.target}`;
    return `<li class="${objective.done ? 'met' : ''}"><b aria-hidden="true">${objective.done ? '✓' : '○'}</b><p><strong>${OBJECTIVES[objective.kind].title}</strong> · ${objectiveLabel(objective)}</p><span>${status}</span></li>`;
  }).join('');
}

function pause() {
  if (scene === 'playing') { setScreen('pause'); autosave(); $('resume-button').focus({ preventScroll: true }); }
  else if (scene === 'pause') { audio.start(); setScreen('playing'); canvas.focus({ preventScroll: true }); }
}

const hudFlashes = new WeakMap();
function flash(el) {
  hudFlashes.get(el)?.cancel();
  if (fx.reduced || !el.animate) return;
  // Restartable compositor animation; never force a layout during combat.
  hudFlashes.set(el, el.animate([{ opacity: .4 }, { opacity: 1 }], { duration: 450, easing: 'ease-out' }));
}

function refreshDifficultyChoice() {
  const profile = difficultyProfile(selectedDifficulty);
  for (const option of $('difficulty-picker').querySelectorAll('input')) option.checked = option.value === profile.id;
  setText($('difficulty-description'), profile.description);
  setText($('launch-route'), `Sector 01 · ${profile.label}`);
}

function renderCombatFeedback() {
  const el = $('combat-feedback');
  setHidden(el, !feedback.visible);
  if (feedbackRevision !== feedback.revision) {
    feedbackRevision = feedback.revision;
    const details = feedback.details;
    setText($('combat-feedback-chain'), feedback.chain >= 2 ? `${feedback.label} ×${feedback.chain}` : details.split(' · ')[0] || 'Rewards');
    setAttribute($('combat-feedback-chain'), 'title', details || feedback.label);
    setText($('combat-feedback-score'), `+${rewardNumber(feedback.score)}`);
    setText($('combat-feedback-credits'), `$ +${rewardNumber(feedback.credits)}`);
    setAttribute($('combat-feedback-score'), 'title', `+${number(feedback.score)} score`);
    setAttribute($('combat-feedback-credits'), 'title', `+${number(feedback.credits)} credits`);
    setHidden($('combat-feedback-score').parentElement, feedback.score <= 0);
    setHidden($('combat-feedback-credits').parentElement, feedback.credits <= 0);
    setText($('combat-feedback-detail'), details);
    setAttribute(el, 'data-rampage', String(feedback.chain >= 5));
  }
  const opacity = String(Number(feedback.opacity.toFixed(3)));
  if (el.style.opacity !== opacity) el.style.opacity = opacity;
}

function refreshHUD() {
  if (!state) return;
  renderCombatFeedback();
  const tracked = objectiveTracker(state);
  setHidden($('objective-hud'), !tracked);
  if (tracked) {
    setText($('objective-label'), tracked.label);
    setText($('objective-progress'), tracked.progress);
    setAttribute($('objective-hud'), 'aria-label', tracked.description);
    setAttribute($('objective-hud'), 'data-complete', String(tracked.complete));
  }
  const bonuses = String(state.players.some(p => p.alive && (p.rapidFireTime > 0 || p.invulnerableTime > 0)));
  if (document.body.dataset.bonuses !== bonuses) document.body.dataset.bonuses = bonuses;
  // Endless runs keep the instrument width stable; exact totals remain
  // available to assistive technology and on hover.
  for (const [id, value, label] of [['score-value', state.score, 'score'], ['credits-value', state.credits, 'credits']]) {
    const el = $(id), exact = `${number(value)} ${label}`;
    setText(el, rewardNumber(value)); setAttribute(el, 'title', exact); setAttribute(el, 'aria-label', exact);
  }
  const pilot = state.players[0], profile = primaryStats(state, pilot);
  const stats = shipStats(state.upgrades);
  setAttribute($('p1-power').parentElement, 'title', `${profile.name} · Power ${profile.power + 1} of ${MAX_POWER + 1} · Mk ${profile.level + 1}`);
  const pips = $('p1-power').children, power = pilot.power || 0;
  for (let i = 0; i < pips.length; i++) { pips[i].classList.toggle('on', i <= power); pips[i].classList.toggle('max', power >= MAX_POWER); }
  setAttribute($('p1-power'), 'aria-label', `${profile.name} · Power ${power + 1} of ${MAX_POWER + 1}`);
  for (const [id, value] of [['p1-bombs', state.contract === 'silent' ? '–' : pilot.bombs || 0], ['p1-drones', pilot.drones || 0], ['p1-lives', state.lives || 0]]) {
    const text = String(value), el = $(id);
    if (el.textContent !== text) { if (el.textContent) flash(el.parentElement); el.textContent = text; }
  }
  setHidden($('p1-drones').parentElement, !pilot.drones);
  setText($('touch-bomb-count'), String(pilot.bombs || 0)); setText($('touch-secondary-name'), SECONDARY_NAMES[state.secondary]);
  setAttribute($('touch-overdrive'), 'data-ready', String(pilot.charge >= OVERDRIVE_FULL && !pilot.overdrive));
  setText($('touch-charge'), pilot.overdrive > 0 ? 'On' : pilot.charge >= OVERDRIVE_FULL ? 'Ready' : `${Math.floor(pilot.charge)}%`);
  for (const p of state.players) {
    const prefix = `p${p.id + 1}`;
    setFill($(prefix + '-energy'), p.fireEnergy / stats.energy);
    setAttribute($(prefix + '-energy').parentElement, 'aria-label', `Pilot ${p.id + 1} fire energy ${Math.floor(p.fireEnergy)} of ${stats.energy}${p.fireEnergyLocked ? ', recharging' : ''}`);
    const energyPercent = Math.floor(p.fireEnergy / stats.energy * 100);
    const energyStatus = !p.alive ? 'Offline' : p.fireEnergyLocked ? `↻ ${energyPercent}%` : `${energyPercent}%`;
    const energyDescription = p.alive && p.fireEnergyLocked ? `Recharging · ${energyPercent}%` : energyStatus;
    setAttribute($(prefix + '-energy-status'), 'title', energyDescription);
    setAttribute($(prefix + '-energy-status'), 'aria-label', energyDescription);
    setText($(prefix + '-energy-status'), energyStatus);
    setAttribute($(prefix + '-energy-line'), 'data-depleted', String(p.fireEnergyLocked));
    setFill($(prefix + '-hull'), p.hull / p.maxHull); setFill($(prefix + '-shield'), p.shield / p.maxShield);
    setText($(prefix + '-hull-value'), `${Math.ceil(p.hull / p.maxHull * 100)}%`);
    setText($(prefix + '-shield-value'), `${Math.ceil(p.shield / p.maxShield * 100)}%`);
    setAttribute($(prefix + '-hull-value')?.parentElement, 'data-critical', String(p.alive && p.hull < p.maxHull * .3));
    setAttribute($(prefix + '-hull').parentElement, 'aria-label', `Pilot ${p.id + 1} hull ${Math.ceil(p.hull)} of ${p.maxHull}`);
    const shieldWait = Math.max(0, p.lastHit + stats.delay - state.time);
    const shieldMode = !p.alive ? 'offline' : p.shield >= p.maxShield ? 'full' : shieldWait > 0 ? 'wait' : (p.shieldFireDelay || 0) > 0 ? 'firing' : 'rest';
    const shieldRate = stats.recharge * (shieldMode === 'firing' ? SHIELD_FIRING_RECHARGE : SHIELD_REST_RECHARGE);
    const shieldStatus = shieldMode === 'firing' ? `Weapons drawing power: slower shield recharge (${shieldRate.toFixed(1)} / s)`
      : shieldMode === 'rest' ? `Weapons resting: faster shield recharge (${shieldRate.toFixed(1)} / s)`
        : shieldMode === 'full' ? 'Shield fully charged' : shieldMode === 'wait' ? `Recharge in ${Math.ceil(shieldWait)}s` : 'Shield offline';
    const shieldLabel = $(prefix + '-shield-label');
    if (shieldLabel) {
      setText(shieldLabel, shieldMode === 'firing' ? 'Shield ↓' : shieldMode === 'rest' ? 'Shield ↑' : shieldMode === 'wait' ? `Shield ${Math.ceil(shieldWait)}s` : 'Shield');
      setAttribute(shieldLabel, 'data-recharge', shieldMode); setAttribute(shieldLabel, 'title', shieldStatus);
      setAttribute(shieldLabel.parentElement, 'data-recharge', shieldMode); setAttribute(shieldLabel.parentElement, 'title', shieldStatus);
      setAttribute(shieldLabel.parentElement, 'data-collapsed', String(p.alive && p.shield <= 0));
    }
    setAttribute($(prefix + '-shield').parentElement, 'aria-label', `Pilot ${p.id + 1} shield ${Math.ceil(p.shield)} of ${p.maxShield}. ${shieldStatus}`);
    const rapid = p.alive ? p.rapidFireTime || 0 : 0, invulnerable = p.alive ? p.invulnerableTime || 0 : 0;
    setHidden($(prefix + '-bonuses'), rapid <= 0 && invulnerable <= 0);
    for (const [kind, remaining] of [['rapid', rapid], ['invulnerable', invulnerable]]) {
      setHidden($(prefix + '-' + kind), remaining <= 0);
      setText($(prefix + '-' + kind + '-time'), `${Math.ceil(remaining)}s`);
    }
  }
  const challenge = state.challenge && !state.challenge.done;
  setHidden($('challenge-hud'), !challenge);
  if (challenge) setText($('challenge-count'), `${state.challenge.hits} / ${state.challenge.total} hits`);
  const boss = state.enemies.find(e => e.boss && !e.dead);
  setHidden($('boss-hud'), !boss || !!challenge);
  if (boss) {
    const hull = Math.ceil(boss.hp / boss.maxHp * 100);
    setText($('boss-name'), `${hull}%`);
    setAttribute($('boss-name'), 'aria-label', `Guardian hull ${hull}%`);
    setAttribute($('boss-hud'), 'title', environment(state.level).bossName || 'Sector guardian');
    setFill($('boss-fill'), boss.hp / boss.maxHp);
    const bossTime = `${boss.windowClock.toFixed(1)}s`;
    setText($('boss-status'), `${boss.vulnerable ? 'Open' : 'Locked'} · ${bossTime}`);
    setAttribute($('boss-status'), 'title', `${boss.vulnerable ? 'Core exposed' : 'Armor sealed'} · ${bossTime}`);
    setAttribute($('boss-status'), 'aria-label', $('boss-status').title);
    $('boss-hud').classList.toggle('exposed', !!boss.vulnerable);
  }
}

function beginBonusOutro(bonus) {
  setScreen('bonus-outro');
  bonusOutro = { elapsed: 0, bonus, black: false, blackElapsed: 0 };
  $('bonus-outro-fade').style.opacity = '0'; $('bonus-outro-fade').hidden = false;
  $('announcement').hidden = true;
  // Rewards are already settled. Closing the tab during the fade resumes in the shop.
  if (activeCampaign) unlocked = Math.max(unlocked, nextSector(state.level));
  autosave();
}

function updateBonusOutro(dt) {
  if (!bonusOutro) return;
  if (bonusOutro.black) {
    bonusOutro.blackElapsed += dt;
    if (bonusOutro.blackElapsed >= BONUS_BLACK_HOLD) showHangar(bonusOutro.bonus);
    return;
  }
  bonusOutro.elapsed += dt;
  const progress = clamp(bonusOutro.elapsed / BONUS_FADE_SECONDS, 0, 1);
  const opacity = progress * progress * (3 - 2 * progress);
  $('bonus-outro-fade').style.opacity = String(Number(opacity.toFixed(4)));
  audio.setTransitionGain(1 - opacity);
  if (progress < 1) return;
  // Paint a fully black, silent frame before revealing the upgrade screen.
  bonusOutro.black = true; audio.pause(); fx.reset(); sinking = shieldFlare = null;
}

function showHangar(bonus, loading = false) {
  if (!loading) trackFlightEnd('win');
  const next = nextSector(state.level);
  if (activeCampaign) unlocked = Math.max(unlocked, next);
  setScreen('hangar'); $('announcement').hidden = true;
  $('hangar-title').textContent = 'Hangar';
  $('hangar-subtitle').textContent = `${sectorLabel(state.level)} cleared · ${environment(state.level).name}${bonus ? ` · +${number(bonus)} credits` : ''}${environmentIndex(state.level) === 9 ? ' · New cycle awaits' : ''}`;
  if (state.blitz) setText($('hangar-subtitle'), `${sectorLabel(state.level)} cleared · Upgraded: ${UPGRADES[state.level % UPGRADES.length].name}`);
  for (const part of ['.hangar-balance', '#hangar-shop', '#hangar-debrief', '#hangar-loadout']) document.querySelector(part).hidden = !!state.blitz;
  renderFinale();
  renderReport();
  setActionLabel($('next-button'), `Launch sector ${String(next + 1).padStart(2, '0')} — ${environment(next).name}`);
  const routeStart = campaignCycle(next) * WORLDS.length;
  $('campaign-route').setAttribute('aria-label', `Cycle ${campaignCycle(next) + 1} flight path`);
  $('campaign-route').innerHTML = WORLDS.map((world, index) => {
    const sector = routeStart + index, complete = sector >= (state.startLevel || 0) && sector <= state.level, current = sector === next;
    return `<li class="${complete ? 'complete' : current ? 'current' : ''}" ${current ? 'aria-current="step"' : ''}><span>${String(sector + 1).padStart(2, '0')}${complete ? ' ✓' : ''}</span><strong>${world.name}</strong></li>`;
  }).join('');
  renderUpgrades();
  // A fire key still held from the fight must not choose the modification.
  focusInterfaceControl(interfaceControls($('hangar-screen')).find(control => !control.dataset.perk));
  // Focus may sit below the fold; the debrief is read first.
  for (const box of [$('hangar-screen'), $('hangar-screen').firstElementChild]) box.scrollTop = 0;
  if (!loading) autosave();
  // Prepare the next world and fleet while the shop is on screen, not at launch.
  // The cleared world's destruction ledger is no longer needed after its guardian.
  const prepareNext = () => {
    if (scene !== 'hangar' || !state || nextSector(state.level) !== next) return;
    world.setWorld(next, sectorSeed(next)); warmFleet(next);
    world.prepareReady(W, H).catch(() => {});
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(prepareNext);
  else setTimeout(prepareNext, 0);
}

// The last guardian of a circuit closes a chapter before the next one opens.
function renderFinale() {
  const last = environmentIndex(state.level) === WORLDS.length - 1, cycle = campaignCycle(state.level) + 1;
  $('hangar-finale').hidden = !last;
  if (!last) return;
  $('finale-title').textContent = cycle === 1 ? 'The citadel has fallen' : `Cycle ${cycle} complete`;
  $('finale-text').textContent = cycle === 1
    ? 'Ten worlds are free and the last light is behind you. Beyond the horizon the rest of the fleet is gathering, stronger than before: from now on every ship you shoot down fires one last round at you. Your ship and everything on it goes with you.'
    : cycle === 2 ? 'Ten more sectors held. The fleet beyond the horizon has learned your name, and its guardians now mix two attacks from the start.'
    : 'Ten more sectors held. The fleet beyond the horizon grows again.';
  $('finale-stats').textContent = `Score ${number(state.score)} · ${number(state.totalKills)} ships destroyed · ${state.lives} ship${state.lives === 1 ? '' : 's'} in reserve · ${difficultyProfile(state.difficulty).label}`;
}

// Galaga-style results: shots, hits and ratio, plus this campaign's extras.
function renderReport() {
  const stats = state.stats || {}, shots = stats.shots || 0, hits = stats.hits || 0;
  const ratio = shots ? `${(hits / shots * 100).toFixed(1)}%` : '—';
  const challenge = state.challenge?.done ? state.challenge : null;
  const perfect = challenge && challenge.hits >= challenge.total;
  $('hangar-report').innerHTML = `<div><dt>Hit ratio</dt><dd>${ratio}<small>${number(hits)} hits · ${number(shots)} shots${stats.grazes ? ` · ${number(stats.grazes)} grazes` : ''}</small></dd></div><div><dt>Squadrons wiped</dt><dd>${stats.squads || 0}</dd></div><div><dt>Dive kills</dt><dd>${stats.dives || 0}<small>${stats.rescues ? `${stats.rescues} drone${stats.rescues === 1 ? '' : 's'} rescued` : 'Worth double points'}</small></dd></div><div><dt>Challenging stage</dt><dd class="${perfect ? 'perfect' : ''}">${challenge ? `${challenge.hits} / ${challenge.total}` : '—'}<small>${challenge ? (perfect ? 'Perfect!' : `+${number(challenge.credits || 0)} credits`) : 'After odd sectors'}</small></dd></div>`;
  $('hangar-report-note').textContent = [environment(state.level).name, encounterSummary(stats)].filter(Boolean).join(' · ');
  renderDebrief();
}

// Rank, this sector's objectives and the goals awaiting the next launch.
function renderDebrief() {
  const rank = sectorRank(state), bonus = Math.round(sectorClearBonus(state.level) * RANK_BONUS[rank.grade]);
  const cells = [`<div><dt>Sector rank</dt><dd class="grade">${rank.grade}<small>${rank.points} points${bonus ? ` · +${number(bonus)} credits` : ''}</small></dd></div>`];
  for (const objective of state.director?.objectives || []) {
    cells.push(`<div><dt>${OBJECTIVES[objective.kind].title}</dt><dd class="${objective.done ? 'met' : 'missed'}">${objective.done ? '✓ Met' : '✗ Missed'}<small>${objectiveLabel(objective)}</small></dd></div>`);
  }
  const next = nextSector(state.level), { objectives: goals, encounters } = createDirector(next, state.salt);
  // A pilot can shop for what the scouts have seen.
  const seen = [{ night: 'Night', dusk: 'Dusk', dawn: 'Dawn' }[sectorSky(next, state.salt)], ...['dreadnought', 'rival', 'escort', 'gale', 'carrier'].map(kind => encounters.some(entry => entry.kind === kind) && ENCOUNTER_BRIEFS[kind].label)].filter(Boolean);
  if (!state.gauntlet) cells.push(`<div><dt>Next sector goals</dt><dd>${String(next + 1).padStart(2, '0')}<small>${goals.map(objectiveLabel).join(' · ')}</small>${seen.length ? `<small>Scouts report: ${seen.join(', ').toLowerCase()}</small>` : ''}</dd></div>`);
  $('hangar-debrief').innerHTML = cells.join('');
}

function renderUpgrades() {
  $('hangar-credits').textContent = number(state.credits);
  const flying = { ...state, contract: null }, stats = flightStats(flying), weapon = primaryStats(state);
  $('hangar-loadout').innerHTML = `<div><dt>Hull capacity</dt><dd>${stats.hull}</dd></div><div><dt>Shield capacity</dt><dd>${stats.shield}</dd></div><div><dt>Fire energy</dt><dd>${stats.energy}<small>${stats.energyRecharge}/s · ${stats.energyDelay.toFixed(1)}s delay</small></dd></div><div><dt>Armament</dt><dd>Mk ${weapon.level + 1}<small>${weapon.name} · power ${weapon.power + 1}</small></dd></div>`;
  $('upgrade-list').innerHTML = UPGRADES.map(u => {
    const level = state.upgrades[u.id], maxed = level >= MAX_UPGRADE, cost = upgradeCost(state, u.id);
    const next = { ...state, upgrades: { ...state.upgrades, [u.id]: Math.min(MAX_UPGRADE, level + 1) } }, upgraded = flightStats({ ...flying, upgrades: next.upgrades }), nextWeapon = primaryStats(next);
    const preview = u.id === 'fireRate' ? `${(1 / firingInterval(weapon)).toFixed(2)} → ${(1 / firingInterval(nextWeapon)).toFixed(2)} volleys/s`
      : u.id === 'firePower' ? `${weapon.damage.toFixed(2)} → ${nextWeapon.damage.toFixed(2)} shot damage`
      : u.id === 'weapon' ? `${weapon.damage.toFixed(1)} → ${nextWeapon.damage.toFixed(1)} damage · ${(1 / firingInterval(nextWeapon)).toFixed(2)} volleys/s`
      : u.id === 'recharge' ? `${stats.recharge} → ${upgraded.recharge} shield/s · ${stats.energyRecharge} → ${upgraded.energyRecharge} energy/s`
      : `${stats[u.id]} → ${upgraded[u.id]} ${u.id}`;
    return `<button class="upgrade-card" data-upgrade="${u.id}" data-analytics-cta="tyran_upgrade_${u.id}" data-analytics-action="buy_upgrade" ${maxed || state.credits < cost ? 'disabled' : ''}>${shopArtMarkup(`upgrade:${u.id}`)}<span class="upgrade-level">Mk ${String(level + 1).padStart(2, '0')} / ${String(MAX_UPGRADE + 1).padStart(2, '0')}</span><span class="upgrade-name">${u.name}</span><span class="upgrade-description">${u.subtitle}</span><span class="upgrade-preview">${maxed ? 'Maximum level' : preview}</span><span class="upgrade-pips" aria-hidden="true">${Array.from({ length: MAX_UPGRADE }, (_, i) => `<i class="${i < level ? 'filled' : ''}"></i>`).join('')}</span><span class="upgrade-cost">${maxed ? 'Fully upgraded' : `${number(cost)} credits <span aria-hidden="true">+</span>`}</span></button>`;
  }).join('');
  renderWeapons(); renderSupplies(); renderPerks(); renderContracts();
}

// One free modification per cleared sector, then the list of what is fitted.
function renderPerks() {
  const draft = state.draft || [], fitted = PERKS.filter(perk => perkRank(state, perk.id));
  setHidden($('perk-rule'), !draft.length && !fitted.length);
  setText($('perk-note'), draft.length ? 'Choose one, free' : 'Fitted for this campaign');
  $('perk-list').innerHTML = draft.map(id => {
    const perk = perkInfo(id), rank = perkRank(state, id), partner = fusionPartner(id);
    const level = perk.needs ? `Fusion · ${perk.needs.map(need => perkInfo(need).name).join(' + ')}` : perk.max > 1 ? `Rank ${rank + 1} / ${perk.max}` : 'Unique';
    return `<button type="button" class="upgrade-card perk-card" data-fusion="${Boolean(perk.needs)}" data-perk="${id}" data-analytics-cta="tyran_perk_${id}" data-analytics-action="choose_perk"><span class="perk-icon" aria-hidden="true">${perk.icon}</span><span class="upgrade-level">${level}</span><span class="upgrade-name">${perk.name}</span><span class="upgrade-description">${perk.text}</span>${partner ? `<span class="perk-pair" data-ready="${perkRank(state, partner.id) > 0}">Fuses with ${partner.name}</span>` : ''}</button>`;
  }).join('');
  setHidden($('perk-list'), !draft.length);
  $('perk-fitted').innerHTML = fitted.map(perk => `<li title="${perk.text}"><b aria-hidden="true">${perk.icon}</b> ${perk.name}${perk.max > 1 ? ` <small>${perkRank(state, perk.id)}</small>` : ''}</li>`).join('');
  setHidden($('perk-fitted'), !fitted.length);
}

function renderContracts() {
  const offers = state.offers || [], bonus = sectorClearBonus(nextSector(state.level));
  setHidden($('contract-rule'), !offers.length); setHidden($('contract-list'), !offers.length);
  $('contract-list').innerHTML = offers.map(id => {
    const contract = contractInfo(id), signed = state.contract === id;
    return `<button type="button" class="upgrade-card perk-card" data-contract="${id}" data-analytics-cta="tyran_contract_${id}" data-analytics-action="sign_contract" aria-pressed="${signed}"><span class="perk-icon" aria-hidden="true">${contract.icon}</span><span class="upgrade-level">${signed ? 'Signed' : 'Pays'} +${number(Math.round(bonus * contract.pay))} credits</span><span class="upgrade-name">${contract.name}</span><span class="upgrade-description">${contract.text}</span></button>`;
  }).join('');
}

function renderSupplies() {
  $('supply-list').innerHTML = SUPPLIES.map(item => {
    const [stock, max] = supplyStock(state, item.id), cost = supplyCost(state, item.id), full = stock >= max;
    const label = item.id === 'life' ? 'reserve ships' : item.id === 'bomb' ? 'charges' : 'drones';
    return `<button class="upgrade-card" data-supply="${item.id}" data-analytics-cta="tyran_supply_${item.id}" data-analytics-action="buy_supply" ${full || state.credits < cost ? 'disabled' : ''}>${shopArtMarkup(`supply:${item.id}`)}<span class="upgrade-level">${stock} / ${max} ${label}</span><span class="upgrade-name">${item.name}</span><span class="upgrade-description">${item.subtitle}</span><span class="upgrade-cost">${full ? 'Fully stocked' : `${number(cost)} credits <span aria-hidden="true">+</span>`}</span></button>`;
  }).join('');
}

const SECONDARY_NAMES = { plasma: 'Plasma', beam: 'Beam', gravity: 'Gravity' };
function weaponBars(stats, count, fastestInterval) {
  const power = Math.round(Math.min(100, stats.damage * count * 1.18));
  const speed = Math.round(Math.min(100, 100 * fastestInterval / firingInterval(stats)));
  const range = Math.round(Math.min(100, stats.speed * stats.life / 12));
  return `<span class="weapon-bars" aria-label="Power ${power}, fire rate ${speed}, reach ${range}"><i style="--bar:${power}%"></i><i style="--bar:${speed}%"></i><i style="--bar:${range}%"></i></span><span class="weapon-readout"><b>${stats.damage.toFixed(1)} damage${count > 1 ? ` × ${count}` : ''}</b><b>${(1 / firingInterval(stats)).toFixed(2)} / s</b></span>`;
}
function weaponCard(weapon, stats, count, equipped, detail) {
  const owned = !weapon.cost || state.owned?.includes(weapon.id), fastestInterval = firingInterval(weaponStats(state, 'pulse'));
  const status = equipped ? 'Equipped' : owned ? 'Owned · select to equip' : `${number(weapon.cost)} credits to buy`;
  const disabled = !owned && state.credits < weapon.cost;
  return `<button type="button" class="weapon-card" data-gun="${weapon.id}" data-analytics-cta="tyran_weapon_${weapon.id}" data-analytics-action="select_weapon" data-state="${equipped ? 'equipped' : owned ? 'owned' : 'shop'}" aria-pressed="${equipped}" style="--weapon-color:${weapon.color}" ${disabled ? 'disabled' : ''}>${shopArtMarkup(`weapon:${weapon.id}`)}<span class="weapon-copy"><strong>${weapon.name}</strong><small>${detail} · ${weapon.tag}</small></span><span class="weapon-description">${weapon.description}${weapon.energyCost ? ` ${weapon.energyCost} energy/shot.` : ''}</span>${weaponBars(stats, count, fastestInterval)}<span class="weapon-status">${status}</span></button>`;
}
function frameCard(frame) {
  const owned = !frame.cost || state.owned.includes(frame.id), equipped = state.frame === frame.id;
  const stats = flightStats({ ...state, contract: null, frame: frame.id }), share = (value, best) => `${Math.round(100 * value / best)}%`;
  const status = equipped ? 'Flying' : owned ? 'Owned · select to fly' : `${number(frame.cost)} credits to buy`;
  return `<button type="button" class="weapon-card" data-gun="${frame.id}" data-analytics-cta="tyran_ship_${frame.id}" data-analytics-action="select_ship" data-state="${equipped ? 'equipped' : owned ? 'owned' : 'shop'}" aria-pressed="${equipped}" style="--weapon-color:${frame.color}" ${!owned && state.credits < frame.cost ? 'disabled' : ''}>${shopArtMarkup(`ship:${frame.id}`)}<span class="weapon-copy"><strong>${frame.name}</strong><small>Ship · ${frame.tag}</small></span><span class="weapon-description">${frame.description}</span><span class="weapon-bars" aria-label="Hull ${stats.hull}, shield ${stats.shield}, speed ${Math.round(stats.speed)}"><i style="--bar:${share(frame.hull, 1.4)}"></i><i style="--bar:${share(frame.shield, 1.4)}"></i><i style="--bar:${share(frame.speed, 1.16)}"></i></span><span class="weapon-readout"><b>${stats.hull} hull</b><b>${stats.shield} shield</b><b>${Math.round(stats.speed)} speed</b></span><span class="weapon-status">${status}</span></button>`;
}
function renderWeapons() {
  $('ship-list').innerHTML = FRAMES.map(frameCard).join('');
  const primaries = PRIMARIES.map(weapon => {
    const stats = primaryStats({ ...state, primary: weapon.id });
    return weaponCard(weapon, stats, stats.count, state.primary === weapon.id, 'Primary');
  });
  $('weapon-list').innerHTML = [...primaries, ...SECONDARIES.map(weapon => weaponCard(weapon, weaponStats(state, weapon.id), 1, state.secondary === weapon.id, 'Secondary'))].join('');
}

// Width, opacity and colour of each beam layer, from the halo to the core.
const BEAM_LAYERS = [[62, .1, '#ff8a2b'], [44, .14, '#ff9b3d'], [28, .24, '#ffb04a'], [17, .5, '#ffd27a'], [8, 1, '#fffbea']];
const gauntletKey = () => `tyran-gauntlet-${state?.difficulty || selectedDifficulty}`;
function gauntletBest() {
  try {
    const best = JSON.parse(localStorage.getItem(gauntletKey()));
    return Number.isFinite(best?.time) && typeof best.text === 'string' ? best : null;
  } catch { return null; }
}
function refreshGauntlet() {
  const best = gauntletBest();
  setText($('gauntlet-route'), best ? `Best time ${best.text}` : 'Ten guardians against the clock.');
}

function dailyRecord() {
  try { return JSON.parse(localStorage.getItem('tyran-daily')); } catch { return null; }
}
function launchDaily() { const flight = dailyFlight(); launch(flight.level, flight, false); }
function refreshDaily() {
  const flight = dailyFlight(), record = dailyRecord();
  setText($('daily-route'), `${environment(flight.level).name} · ${contractInfo(flight.contract).name}${record?.day === flight.daily ? ` · Best ${number(record.best)}` : ''}`);
}

const blitzKey = () => `tyran-blitz-${state?.blitz || selectedDifficulty}`;
function blitzBest() {
  try { return JSON.parse(localStorage.getItem(blitzKey())); } catch { return null; }
}
/** Keep the run if it beats the best one; an abandoned run counts too. */
function recordBlitz() {
  const run = { sector: state.level + 1, score: state.score }, best = betterBlitz(blitzBest(), run);
  if (best === run) try { localStorage.setItem(blitzKey(), JSON.stringify(run)); } catch { /* optional */ }
  return { run, best };
}
function launchBlitz() {
  if (state?.blitz) recordBlitz();
  launch(0, blitzFlight(freshSalt()), false);
}
function refreshBlitz() {
  const best = blitzBest();
  setText($('blitz-route'), best?.sector > 0 ? `Best: sector ${best.sector} · ${number(best.score)}` : 'One ship. Three waves a sector.');
}

function showEnd(won, loading = false) {
  const cleared = won && (state.gauntlet || state.daily);
  if (won && !cleared) { showHangar(0, loading); return; }
  if (!loading) trackFlightEnd(cleared ? 'win' : 'loss');
  setScreen('end'); $('announcement').hidden = true;
  endFade = { elapsed: 0, complete: false };
  $('end-screen').hidden = true;
  setEndFade('1');
  $('end-title').textContent = 'Signal lost';
  $('end-description').textContent = `${sectorLabel(state.level)} · ${environment(state.level).name}. Retry with your current equipment.`;
  $('end-score').textContent = number(state.score);
  const record = !loading && recordBestScore();
  $('end-best').hidden = !bestScore;
  $('end-best').classList.toggle('record', record);
  $('end-best').textContent = record ? 'New best score!' : `Best score ${number(bestScore)}`;
  setActionLabel($('retry-button'), cleared || state.daily || state.blitz ? 'Fly it again' : 'Retry sector');
  if (state.gauntlet) {
    const time = gauntletTime(state), previous = gauntletBest();
    $('end-title').textContent = cleared ? 'Gauntlet cleared' : 'Signal lost';
    $('end-description').textContent = cleared ? `All ten guardians down in ${time} on ${difficultyProfile(state.difficulty).label}.` : `Guardian ${state.level + 1} of 10. The clock stands at ${time}; a retry keeps it running.`;
    const faster = cleared && (!previous || state.gauntlet.time < previous.time);
    if (faster) try { localStorage.setItem(gauntletKey(), JSON.stringify({ time: state.gauntlet.time, text: time })); } catch { /* optional */ }
    $('end-best').hidden = !faster && !previous;
    $('end-best').classList.toggle('record', faster);
    $('end-best').textContent = faster ? 'New best time!' : previous ? `Best time ${previous.text}` : '';
  }
  if (state.daily) {
    const previous = dailyRecord(), best = previous?.day === state.daily ? previous.best : 0, entry = recordDaily(previous, state.daily, state.score);
    if (!loading) try { localStorage.setItem('tyran-daily', JSON.stringify(entry)); } catch { /* optional */ }
    $('end-title').textContent = cleared ? 'Daily flight cleared' : 'Signal lost';
    $('end-description').textContent = `${environment(state.level).name} · ${contractInfo(state.contract || dailyFlight(state.daily * 86_400_000).contract).name}.${entry.streak > 1 ? ` ${entry.streak} days in a row.` : ''} A new flight starts every day at midnight UTC.`;
    $('end-best').hidden = false; $('end-best').classList.toggle('record', state.score > best);
    $('end-best').textContent = state.score > best ? 'Best of the day!' : `Today's best ${number(best)}`;
  }
  if (state.blitz) {
    const { run, best } = recordBlitz(), farther = best === run;
    $('end-title').textContent = `You reached sector ${run.sector}`;
    $('end-description').textContent = `${number(state.totalKills)} ships destroyed, from ${difficultyProfile(state.blitz).label} up. The next run draws another ship and other guns.`;
    $('end-best').hidden = false; $('end-best').classList.toggle('record', farther);
    $('end-best').textContent = farther ? 'Your best run!' : `Best: sector ${best.sector} · ${number(best.score)}`;
  }
  // A flight that reached its checkpoint can resume from the middle of the sector.
  const checkpoint = !!state.checkpoint && !state.daily;
  $('checkpoint-button').hidden = !checkpoint;
  $('retry-button').classList.toggle('primary-button', !checkpoint); $('retry-button').classList.toggle('secondary-button', checkpoint);
  refreshContinue();
}

function updateEndFade(dt) {
  if (!endFade || endFade.complete) return;
  endFade.elapsed += dt;
  const progress = clamp((endFade.elapsed - END_IMPACT_HOLD) / END_FADE_SECONDS, 0, 1);
  const opacity = String(Number((1 - progress * progress * (3 - 2 * progress)).toFixed(4)));
  if (canvas.style.opacity !== opacity) setEndFade(opacity);
  if (progress < 1) return;
  endFade.complete = true; fx.reset(); sinking = shieldFlare = null;
  canvas.style.filter = ''; setEndFade('0');
  $('end-screen').hidden = false;
  $($('checkpoint-button').hidden ? 'retry-button' : 'checkpoint-button').focus({ preventScroll: true });
}

function refreshContinue() {
  refreshGauntlet(); refreshDaily(); refreshBlitz();
  const run = campaign.run, error = campaignError || campaign.error;
  $('continue-button').hidden = false; $('continue-button').disabled = !run;
  setText($('continue-label'), 'Resume campaign');
  setText($('continue-route'), run ? saveDescription(run) : 'No saved campaign');
  const status = campaignError ? 'Could not autosave. Previous save kept.'
    : error === 'unavailable' ? 'Storage unavailable · Progress will not save.'
    : error === 'corrupt' ? 'Save unreadable · Start a new campaign.'
    : run ? `${saveDescription(run)} · Autosaved`
    : 'Autosaved in this browser.';
  saveStatus(bestScore ? `${status} · Best ${number(bestScore)}` : status);
  if (state && !activeCampaign) {
    for (const id of ['pause-save-status', 'hangar-save-status']) setText($(id), `${state.gauntlet ? 'Gauntlet' : state.daily ? 'Daily flight' : state.blitz ? 'Blitz run' : 'Practice'} · Campaign save kept.`);
  }
}

function saveDescription(run) {
  return `${sectorLabel(run.state.level)} · ${difficultyProfile(run.state.difficulty).label} · ${run.scene === 'hangar' ? 'Shop' : 'Flight'}`;
}

function selectWorld(index) {
  selected = clamp(Math.floor(Number(index) || 0), 0, WORLDS.length - 1); world.setWorld(selected); previewScroll = 0;
  world.prepare(W, H); warmFleet(selected);
  // The preview shows bare ground until its strips exist; finish them in
  // yielded batches now rather than inside the preview's own frames.
  world.prepareReady(W, H).catch(() => {});
  document.documentElement.style.setProperty('--sector-accent', WORLDS[selected].accent || WORLDS[selected].color);
  $('world-list').querySelectorAll('[data-world]').forEach((button, i) => { button.classList.toggle('active', i === selected); button.setAttribute('aria-pressed', String(i === selected)); });
  for (const id of ['selected-world-name', 'preview-world-name']) if ($(id)) $(id).textContent = WORLDS[selected].name;
  if ($('selected-world-description')) $('selected-world-description').textContent = WORLDS[selected].subtitle || WORLDS[selected].description;
  if ($('preview-world-number')) $('preview-world-number').textContent = `Sector ${String(selected + 1).padStart(2, '0')}`;
  document.body.dataset.world = selected;
  const sectorNumber = String(selected + 1).padStart(2, '0');
  if ($('selected-world-number')) $('selected-world-number').textContent = sectorNumber;
  setText($('practice-label'), `Practice sector ${sectorNumber}`);
  renderDirty = true; requestFrame();
}

function input() {
  const pad = gamepad.state; gamepad.poll();
  controls[0].x = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft')) + touch.x + pad.x;
  controls[0].y = Number(keys.has('KeyS') || keys.has('ArrowDown')) - Number(keys.has('KeyW') || keys.has('ArrowUp')) + touch.y + pad.y;
  controls[0].fire = keys.has('Space') || keys.has('Enter') || keys.has('NumpadEnter') || touch.fire || pad.fire;
  controls[0].secondary = keys.has('KeyQ') || touch.secondary || pad.secondary;
  controls[0].bomb = keys.has('KeyE') || touch.bomb || pad.bomb;
  controls[0].dash = keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('KeyC') || touch.dash || pad.dash;
  controls[0].overdrive = keys.has('KeyR') || touch.overdrive || pad.overdrive;
  return controls;
}

const WAVE_BRIEFS = {
  hive: ['Swarm inbound', 'Shoot them as they fly in. Divers are worth double.'],
  sweep: ['Strike squadrons', 'Destroy a whole squadron before it escapes for a bonus.'],
  gunship: ['Gunships', 'Lancers paint a firing line before the beam. Leave the line.'],
  formation: ['Tactical formations', 'Break it before it passes. Downing a leader scatters its group.'],
};
// Stereo position follows the event across the arena; the pilot's own guns
// stay closer to the centre so they never pull the mix to one side.
function soundPan(e) {
  if (!Number.isFinite(e.x) || !state) return 0;
  return clamp(e.x / state.width * 2 - 1, -1, 1) * (e.type === 'shot' ? .35 : .75);
}
function soundVariant(e) {
  if (e.type === 'challenge-result') return e.perfect ? 'perfect' : '';
  if (e.type === 'hit') return e.hull ? (e.kinetic ? 'kinetic' : 'hull') : 'shield';
  if (e.type === 'blocked') return e.strong ? 'strong' : e.resist ? 'resist' : e.drone ? 'drone' : '';
  if (e.type === 'volley') return e.boss ? 'boss' : '';
  if (e.type === 'strike') return e.kind;
  return e.weapon || e.label;
}
// Campaign, practice, gauntlet and daily flights all count towards the record.
let pilotRecord = readRecord((() => { try { return JSON.parse(localStorage.getItem('tyran-record')); } catch { return null; } })());
function savePilotRecord() { try { localStorage.setItem('tyran-record', JSON.stringify(pilotRecord)); } catch { /* optional */ } }
let paint = PAINTS[0];
try { paint = paintInfo(localStorage.getItem('tyran-paint'), earnedMedals(pilotRecord).length); } catch { /* optional */ }
function renderPaints() {
  const medals = earnedMedals(pilotRecord).length;
  $('paint-list').innerHTML = PAINTS.map(item => `<button class="paint" type="button" data-paint="${item.id}" aria-pressed="${item === paint}" ${item.medals > medals ? 'disabled' : ''}><canvas width="168" height="168" aria-hidden="true"></canvas><strong>${item.name}</strong><small>${item.medals > medals ? `${item.medals} medal${item.medals > 1 ? 's' : ''}` : item === paint ? 'In use' : 'Use'}</small></button>`).join('');
  $('paint-list').querySelectorAll('canvas').forEach((swatch, i) => { const hull = paintPreview(PAINTS[i]); if (hull) swatch.getContext('2d').drawImage(hull, -45, -45, 258, 258); });
}
$('paint-list').addEventListener('click', event => {
  const id = event.target.closest('button')?.dataset.paint;
  if (!id) return;
  paint = paintInfo(id, earnedMedals(pilotRecord).length);
  try { localStorage.setItem('tyran-paint', paint.id); } catch { /* optional */ }
  renderPaints(); $('paint-list').querySelector('[aria-pressed=true]').focus();
  warmFleet(state ? state.level : selected);
});
function countMedals(event) {
  const earned = countEvent(pilotRecord, event, state);
  const total = earnedMedals(pilotRecord).length, opened = earned.length && PAINTS.find(item => item.medals <= total && item.medals > total - earned.length);
  for (const medal of earned) announce('Medal earned', medal.name, opened ? `New ship paint: ${opened.name}. Choose it under Medals.` : `${medal.text}. New campaigns start with $${MEDAL_CREDITS} more.`, 3, true);
  if (earned.length) audio.effect('objective');
  if (earned.length || event.type === 'hangar' || event.type === 'victory') savePilotRecord();
}
function renderMedals() {
  setText($('medal-count'), `${earnedMedals(pilotRecord).length} / ${MEDALS.length}`);
  $('medal-list').innerHTML = MEDALS.map(({ icon, name, text, count, goal }) => {
    const reached = Math.min(goal, pilotRecord[count]), done = reached >= goal;
    return `<li class="medal" data-earned="${done}"><span class="medal-icon" aria-hidden="true">${icon}</span><strong>${name}</strong><span>${text}</span>${goal > 1 ? `<span class="medal-bar" aria-hidden="true"><i style="--bar:${100 * reached / goal}%"></i></span><small>${number(reached)} / ${number(goal)}</small>` : `<small>${done ? 'Earned' : 'Not yet'}</small>`}</li>`;
  }).join('');
}
// What the pilot feels in the hands: [strength, milliseconds].
const HAPTICS = { nova: [.9, 320], overdrive: [.6, 240], core: [1, 700], 'shield-break': [.8, 260], strike: [.35, 120] };
function feel(event) {
  const pulse = event.type === 'hit' ? (event.hull ? [.7, 180] : [.3, 90]) : event.type === 'explosion' && (event.boss || event.player) ? [1, 900] : HAPTICS[event.type];
  if (!pulse || fx.reduced) return;
  gamepad.rumble(...pulse);
  if (navigator.userActivation?.hasBeenActive && matchMedia('(any-pointer: coarse)').matches) navigator.vibrate?.(pulse[1] * pulse[0]);
}
function processEvents() {
  const events = state.events.length ? state.events.splice(0) : state.events;
  let checkpoint = null;
  for (const e of events) {
    if (e.type === 'checkpoint') checkpoint = e;
    countMedals(e);
    fx.emit(e); feel(e);
    const sound = e.type === 'pickup' && (e.bonus === 'power' || e.bonus === 'drone') ? e.bonus : e.type;
    const soundSize = e.type === 'shot' ? (state.players[e.player || 0]?.power || 0) : (e.step ?? e.size ?? e.wave);
    audio.effect(sound, soundSize, soundVariant(e), soundPan(e));
    if (e.type === 'explosion' && e.role === 'reactor') {
      sinking = { x: e.x, y: e.y, vy: e.vy, sink: .001 };
      fx.sinkHull(e.x, e.y, DREADNOUGHT_GUNS);
      announce('Capital ship down', 'Dreadnought destroyed', `+${number(e.value)} score`, 2.6);
    }
    if (e.type === 'explosion' && e.boss && environmentIndex(state.level) === WORLDS.length - 1) fx.razeGround(W, H);
    if (e.type === 'explosion' && !e.ground) {
      const blast = e.blast || 1;
      for (const prop of environmentHit(e.x, e.y, Math.min(250, e.size * 1.5 * blast), e.size * 2 * blast, state.scroll)) {
        applyGroundReward(state, prop, blast);
      }
    }
    if (e.type === 'nova') {
      for (const prop of environmentHit(e.x, e.y, 320, 420, state.scroll)) applyGroundReward(state, prop, 1.2);
    }
    if (e.type === 'boss') announce('Warning · guardian', `${environment(state.level).bossName} incoming`, 'Break through its armor. Watch for changing attack patterns.', 3);
    if (e.type === 'explosion' && e.boss && e.value) announce('Guardian down', `${environment(state.level).bossName} destroyed`, `+${number(e.value)} score`, 2.6);
    if (e.type === 'signature-warning') announce('Guardian charging', e.name, e.advice, SIGNATURE_WARNING + .9, true);
    if (e.type === 'strike-warning' && e.first) announce('Hazard', e.name, 'Leave the marked circles. Enemies inside them are hit too.', 2.2, true);
    if (e.type === 'overdrive-ready') announce('Overdrive', matchMedia('(any-pointer: coarse)').matches ? 'Overdrive ready' : 'Overdrive ready · press R', '', 1.8, true);
    if (e.type === 'reserve') announce('Emergency cell', 'Hull breach sealed', '30% hull restored. The cell is spent for this sector.', 1.8, true);
    if (e.type === 'core') announce('Core exposed', 'It is not over', 'The armor is gone. The core fights with every attack you have met.', 3.2);
    if (e.type === 'phase') announce('Reactor surge', state.enemies.some(enemy => enemy.role === 'pod' && !enemy.dead && !enemy.gone) ? 'Shield pods raised' : 'Guardian enraged', 'New attack pattern detected.', 1.6, true);
    if (e.type === 'boss-open' && e.openCount === 1) announce('Window open', 'Core open · hit weak points', 'Aim for the glowing weak points before the armor seals.', 1.5, true);
    if (e.type === 'formation' && !state.director) announce('Tactical formation', e.label, `${e.count} contacts moving as one.`, 1.15, true);
    if (e.type === 'wave' && e.wave > 1 && WAVE_BRIEFS[e.kind]) announce(`Wave ${String(e.wave).padStart(2, '0')} / ${String(e.total).padStart(2, '0')}`, ...WAVE_BRIEFS[e.kind], 1.8, true);
    if (e.type === 'midboss') announce('Warning · heavy cruiser', 'Cruiser · drops a drone', 'Destroy it for a power core and a wing drone.', 2.4);
    if (e.type === 'captor') announce('Warning · captor', 'Captor · steals drones', 'It steals wing drones. Shoot it down to bring them home.', 2.6);
    if (e.type === 'captured') announce('Drone captured', 'Kill captor to rescue drone', 'Destroy it before it escapes to rescue your drone.', 2, true);
    if (e.type === 'captive-lost') announce('Captor escaped', 'Drone lost', '', 1.4, true);
    if (e.type === 'challenge') announce('Bonus stage', 'Bonus · no enemy fire', `${e.total} ships. No return fire. Hit every one for a perfect bonus.`, 3);
    if (e.type === 'challenge-result') announce(e.perfect ? 'Perfect!' : 'Challenge complete', `${e.hits} / ${e.total}`, `+${number(e.credits)} credits · +${number(e.score)} score`, 2.6);
    if (e.type === 'encounter' && ENCOUNTER_BRIEFS[e.kind]) {
      const brief = ENCOUNTER_BRIEFS[e.kind], calm = e.kind === 'convoy' || e.kind === 'bonusFlight';
      if (e.kind === 'rival') announce(`Rival · meeting ${e.meeting + 1} of 3`, RIVAL_NAMES[e.aceName], RIVAL_LINES[e.meeting], 3.2);
      else announce(brief.kicker, e.kind === 'ace' ? `${ACE_NAMES[e.aceName] || 'Ace'} inbound` : brief.title, brief.detail, calm ? 2.4 : 2.8);
    }
    if (e.type === 'objective') announce('Objective complete', e.title, `+${number(e.credits)} credits · +${number(e.score)} score`, 1.8, true);
    if (e.type === 'formation-broken') announce('Leader down', `${e.label} broken`, `+${number(e.bonus)} · survivors dive or scatter`, 1.4, true);
    if (e.type === 'rival-flees') announce('Rival', `${RIVAL_NAMES[e.aceName]} breaks off`, e.beaten ? 'Beaten, but not down. You will meet again.' : 'Out of fuel, still flying.', 2.4, true);
    if (e.type === 'ace-down' && e.rival) announce('Rival down', RIVAL_NAMES[e.aceName], 'There is no fourth meeting.', 2.8, true);
    else if (e.type === 'ace-down') announce('Ace down', `${ACE_NAMES[e.aceName] || 'Ace'} destroyed`, 'Its wreck released prizes.', 2, true);
    if (e.type === 'extra-life' && state.time > .05) announce('Extra ship', e.credits ? `+$${e.credits}` : 'Reserve ship +1', e.credits ? 'Reserve hangar full.' : `${e.lives} ship${e.lives === 1 ? '' : 's'} in reserve.`, 1.8, true);
    if (e.type === 'respawn') announce('Reserve ship launched', `${e.lives} reserve ship${e.lives === 1 ? '' : 's'} left`, 'Two power levels and one drone lost.', 1.6, true);
    if (e.type === 'hit' && e.shield && e.angle !== null) shieldFlare = { at: clock, angle: e.angle };
    if (e.type === 'gates-done') announce(e.perfect ? 'Perfect course!' : 'Course flown', `${e.flown} / ${GATE_COUNT} gates`, `+$${e.credits}${e.perfect ? ' · Overdrive charged' : ''}`, 2, true);
    if (e.type === 'escort-saved') announce('Escort complete', `Transport safe · ${e.hull}% hull`, `+${number(e.score)} score · +$${e.credits}`, 2.4, true);
    if (e.type === 'escort-lost') announce('Escort failed', 'Transport lost', 'The raiders got through.', 2.4, true);
    if (e.type === 'weapon') renderWeapons();
    if (e.type === 'hangar') {
      if (state.challenge?.done) beginBonusOutro(e.bonus);
      else showHangar(e.bonus);
    }
    if (e.type === 'defeat') showEnd(false);
    if (e.type === 'victory') showEnd(true);
    // Collateral destruction can add ground effects even on the final tick.
    if (state.events.length) events.push(...state.events.splice(0));
  }
  // The checkpoint wave also announces itself; share the strip with its briefing.
  if (checkpoint) {
    if (!$('announcement').hidden && clock < announcementUntil) {
      $('announcement-kicker').textContent += ' · Checkpoint';
      if (!$('announcement-title').textContent.includes('Checkpoint')) $('announcement-title').textContent += ' · Checkpoint';
    } else announce('Checkpoint', `Wave ${String(checkpoint.wave).padStart(2, '0')} reached`, 'If your last ship falls, retry from here.', 1.6, true);
  }
  feedback.collect(state, events);
  if (events.length) { refreshHUD(); hudClock = 0; }
  else renderCombatFeedback();
  // Save at a bounded cadence, after combat and reward events have settled.
  if (scene === 'playing' && activeCampaign && state.time - lastAutosaveTime >= 5) queueAutosave();
}

const DRONE_COLOR = '#ffc46b', CAPTIVE_COLOR = '#ff7a8a', ESCORT_COLOR = '#8affd7';
// A patch of shield cells facing right; it is turned towards whatever struck.
let shieldFlare = null, shieldCells = null;
function shieldCellTexture() {
  if (shieldCells) return shieldCells;
  const out = document.createElement('canvas'); out.width = out.height = 224;
  const paint = out.getContext('2d'), cell = 9; paint.scale(2, 2); paint.translate(56, 56);
  paint.beginPath(); paint.arc(0, 0, 47, 0, Math.PI * 2); paint.clip();
  paint.strokeStyle = '#c9fff4'; paint.lineWidth = 1.3; paint.fillStyle = '#6fe9ff30'; paint.fillRect(-56, -56, 112, 112);
  paint.beginPath();
  for (let row = -8; row <= 8; row++) for (let col = -5; col <= 5; col++) {
    const x = (col + (row & 1) / 2) * cell * 1.732, y = row * cell * 1.5;
    for (let i = 0; i <= 6; i++) { const a = Math.PI / 6 + i * Math.PI / 3; paint[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * cell, y + Math.sin(a) * cell); }
  }
  paint.stroke();
  paint.lineWidth = 4; paint.strokeStyle = '#f2fffb'; paint.beginPath(); paint.arc(0, 0, 45, 0, Math.PI * 2); paint.stroke();
  const side = paint.createRadialGradient(46, 0, 4, 46, 0, 58); side.addColorStop(0, '#fff'); side.addColorStop(.45, '#fff8'); side.addColorStop(1, '#fff0');
  paint.globalCompositeOperation = 'destination-in'; paint.fillStyle = side; paint.fillRect(-56, -56, 112, 112);
  return shieldCells = out;
}
function drawShieldFlare(x, y) {
  const age = clock - (shieldFlare?.at ?? -1);
  if (age < 0 || age > .5) return;
  const size = 104 + age * 26;
  ctx.save(); ctx.translate(x, y); ctx.rotate(shieldFlare.angle); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = (1 - age * 2) ** 1.5;
  ctx.drawImage(shieldCellTexture(), -size / 2, -size / 2, size, size); ctx.restore();
}
let pilotBarrier = null;
function pilotBarrierTexture() {
  if (pilotBarrier) return pilotBarrier;
  const out = document.createElement('canvas'); out.width = 128; out.height = 160;
  const paint = out.getContext('2d');
  paint.translate(64, 80); paint.strokeStyle = '#baffdb'; paint.lineWidth = 2;
  paint.shadowColor = '#6affc5'; paint.shadowBlur = 10; paint.fillStyle = '#82ffcb0a';
  paint.beginPath(); paint.moveTo(0, -58); paint.lineTo(44, -30); paint.lineTo(44, 30);
  paint.lineTo(0, 58); paint.lineTo(-44, 30); paint.lineTo(-44, -30); paint.closePath(); paint.fill(); paint.stroke();
  paint.shadowBlur = 0; paint.globalAlpha = .38; paint.lineWidth = 1;
  paint.beginPath(); paint.ellipse(0, 0, 37, 48, 0, 0, Math.PI * 2); paint.stroke();
  pilotBarrier = out; return out;
}

// Overdrive charge and dash recovery sit beside the ship, where the pilot is looking.
function drawManeuvers(p, x, y) {
  const charge = clamp((p.charge || 0) / OVERDRIVE_FULL, 0, 1), wait = p.dashWait > 0 ? p.dashWait / dashCooldown(state) : 0;
  const ready = charge >= 1 && !(p.overdrive > 0), span = Math.PI * .5;
  ctx.save(); ctx.lineCap = 'round'; ctx.emissive = 1.6;
  if (charge > .02) {
    const pulse = ready && !fx.reduced ? .72 + .28 * Math.sin(clock * 8) : 1;
    ctx.lineWidth = 3; ctx.globalAlpha = .22; ctx.strokeStyle = '#0b1a1c';
    ctx.beginPath(); ctx.arc(x, y, 58, Math.PI - span / 2, Math.PI + span / 2); ctx.stroke();
    ctx.globalAlpha = (p.overdrive > 0 || ready ? .95 : .6) * pulse; ctx.strokeStyle = p.overdrive > 0 ? '#ffe9a6' : ready ? '#ffd35c' : '#d8a94a';
    ctx.beginPath(); ctx.arc(x, y, 58, Math.PI + span / 2 - span * charge, Math.PI + span / 2); ctx.stroke();
  }
  if (wait > 0) {
    ctx.lineWidth = 2.5; ctx.globalAlpha = .6; ctx.strokeStyle = '#a4ffee';
    ctx.beginPath(); ctx.arc(x, y, 58, span / 2 - span * (1 - wait), span / 2); ctx.stroke();
  }
  ctx.restore();
}

function drawPilotBonuses(p, x, y) {
  const invulnerable = p.invulnerableTime || 0, rapid = p.rapidFireTime || 0;
  if (!invulnerable && !rapid) return;
  ctx.save();
  if (invulnerable > 0) {
    ctx.globalAlpha = fx.reduced ? .8 : invulnerable < 2 ? .5 + Math.sin(clock * 10) * .22 : .78 + Math.sin(clock * 3) * .1;
    ctx.drawImage(pilotBarrierTexture(), x - 64, y - 80);
  }
  if (rapid > 0) {
    ctx.globalAlpha = fx.reduced ? .8 : .72 + Math.sin(clock * 6) * .16;
    ctx.strokeStyle = BONUS_PALETTE.rim; ctx.lineWidth = 2; ctx.lineJoin = 'round';
    for (const side of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(x + side * 26, y + 14);
      ctx.lineTo(x + side * 32, y + 6); ctx.lineTo(x + side * 38, y + 14); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x + side * 26, y + 23);
      ctx.lineTo(x + side * 32, y + 15); ctx.lineTo(x + side * 38, y + 23); ctx.stroke();
    }
  }
  ctx.restore();
}

// Squadrons about to sweep in from a screen edge are announced by a chevron,
// so a low side entry never arrives unseen.
const warningLanes = new Map();
function drawEntryWarnings() {
  warningLanes.clear();
  for (const e of state.enemies) {
    if (!isDormant(e) || e.dead) continue;
    const eta = -e.pathD / e.pathSpeed;
    if (eta > 1.1) continue;
    const side = e.x < 0 ? -1 : e.x > W ? 1 : 0;
    if (!side) continue;
    const key = side * 1000 + Math.round(e.y / 40), prev = warningLanes.get(key);
    if (!prev || prev.eta > eta) warningLanes.set(key, { side, y: e.y, eta });
  }
  if (!warningLanes.size) return;
  ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const { side, y, eta } of warningLanes.values()) {
    const x = side < 0 ? 22 : W - 22, pulse = fx.reduced ? 1 : .7 + .3 * Math.sin(clock * 16);
    const baseAlpha = Math.min(1, .35 + (1.1 - eta) * 1.6) * pulse;
    for (let i = 0; i < 3; i++) {
      const cx = x - side * i * 15, decay = 1 - i * .22;
      ctx.beginPath(); ctx.moveTo(cx + side * 10, y - 14); ctx.lineTo(cx - side * 5, y); ctx.lineTo(cx + side * 10, y + 14);
      ctx.strokeStyle = '#ff5d3a'; ctx.lineWidth = 7; ctx.globalAlpha = baseAlpha * decay * .28; ctx.stroke();
      ctx.strokeStyle = i === 0 ? '#ffd2b8' : '#ff9a7a'; ctx.lineWidth = 2.6; ctx.globalAlpha = baseAlpha * decay; ctx.stroke();
    }
  }
  ctx.restore();
}

// Galaga's tractor beam: a cone of bright rings climbing toward the captor.
function drawTractor(e) {
  const x = lerp(e.px, e.x), y = lerp(e.py, e.y), apexY = y + e.radius * .55, depth = H - apexY;
  if (depth <= 0) return;
  const charge = e.capState === 1;
  ctx.save(); ctx.globalCompositeOperation = 'screen';
  const baseAlpha = charge ? (fx.reduced ? .4 : .25 + .25 * Math.sin(clock * 34)) : .7;
  ctx.fillStyle = charge ? '#ff9ad0' : '#a8dcff';
  for (let band = 0; band < 3; band++) {
    const reach = (band + 1) / 3, bandY = apexY + depth * reach, bandHalf = 26 + (bandY - apexY) * .3;
    ctx.globalAlpha = baseAlpha * (charge ? .13 : .16) * (1 - band * .25);
    ctx.beginPath(); ctx.moveTo(x - 26, apexY); ctx.lineTo(x + 26, apexY); ctx.lineTo(x + bandHalf, bandY); ctx.lineTo(x - bandHalf, bandY); ctx.closePath(); ctx.fill();
  }
  if (!charge) {
    ctx.strokeStyle = '#e6f6ff'; ctx.lineWidth = 2;
    for (let i = 0; i < 9; i++) {
      const t = ((fx.reduced ? 0 : clock * 1.5) + i / 9) % 1, ringY = H - t * depth, width = 26 + (ringY - apexY) * .3;
      ctx.globalAlpha = .55 * Math.sin(t * Math.PI);
      ctx.beginPath(); ctx.ellipse(x, ringY, width, Math.max(3, width * .16), 0, 0, Math.PI * 2); ctx.stroke();
    }
  }
  ctx.restore();
}

// Cloaked phantoms shimmer faintly; the sim ignores shots at them until they show.
const cloakOpacity = e => fx.reduced ? .2 : .1 + .1 * (1 + Math.sin(clock * 7 + e.seed));

// Drifting hazards use one baked mine sprite and the world's own rock sprites.
const METEOR_SPRITES = ['rock', 'rock', 'rock', 'rock', 'asteroid', 'rock', 'basalt', 'rock', 'rock', 'basalt'];
const METEOR_WORLDS = new Set([4, 5, 6, 9]);
let mineSprite = null, meteorWorld = -1;
function mineTexture() {
  if (mineSprite) return mineSprite;
  const size = 64, c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'), cx = size / 2, cy = size / 2;
  g.strokeStyle = '#4a3a3a'; g.lineWidth = 4; g.lineCap = 'round';
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    g.beginPath(); g.moveTo(cx + Math.cos(a) * 14, cy + Math.sin(a) * 14); g.lineTo(cx + Math.cos(a) * 25, cy + Math.sin(a) * 25); g.stroke();
  }
  const body = g.createRadialGradient(cx - 5, cy - 6, 2, cx, cy, 18);
  body.addColorStop(0, '#8d7d7a'); body.addColorStop(.6, '#3b2f31'); body.addColorStop(1, '#171215');
  g.fillStyle = body; g.beginPath(); g.arc(cx, cy, 18, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ff5d3a'; g.beginPath(); g.arc(cx, cy, 4, 0, Math.PI * 2); g.fill();
  return mineSprite = c;
}
function drawMine(e, x, y) {
  const size = e.radius * 3, lit = fx.reduced || Math.floor((clock + e.seed) * 4) % 2 === 0;
  ctx.save(); ctx.translate(x, y); ctx.rotate(fx.reduced ? e.seed : clock * .8 + e.seed);
  ctx.drawImage(mineTexture(), -size / 2, -size / 2, size, size); ctx.restore();
  if (lit) { ctx.save(); ctx.fillStyle = '#ff5d3a'; ctx.globalAlpha = .95; ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }
}
// Tanks use the crawler from the structure atlases, in its three states of
// damage, under a turret painted in the fleet's colour.
const TANK_CELL = 14, tankTurrets = new Map();
function tankTurret(color) {
  if (tankTurrets.has(color)) return tankTurrets.get(color);
  const c = document.createElement('canvas'); c.width = 96; c.height = 128;
  const g = c.getContext('2d'); g.translate(48, 80); g.lineJoin = 'round';
  const steel = g.createLinearGradient(-12, 0, 12, 0); steel.addColorStop(0, '#11181b'); steel.addColorStop(.35, '#d5dde0'); steel.addColorStop(1, '#3a464a');
  for (const x of [-9, 9]) {
    g.fillStyle = steel; g.fillRect(x - 3.5, -72, 7, 56);
    g.fillStyle = '#0c1113'; g.fillRect(x - 5, -76, 10, 9);
  }
  const plate = [[-15, -26], [15, -26], [27, -10], [27, 14], [14, 27], [-14, 27], [-27, 14], [-27, -10]];
  const trace = scale => { g.beginPath(); plate.forEach(([x, y], i) => i ? g.lineTo(x * scale, y * scale) : g.moveTo(x * scale, y * scale)); g.closePath(); };
  trace(1); g.fillStyle = color; g.fill();
  const sheen = g.createLinearGradient(-24, -26, 22, 27); sheen.addColorStop(0, '#ffffff66'); sheen.addColorStop(.4, '#00000022'); sheen.addColorStop(1, '#000000a0');
  g.fillStyle = sheen; g.fill(); g.strokeStyle = '#0a1012'; g.lineWidth = 3; g.stroke();
  trace(.62); g.fillStyle = '#00000038'; g.fill(); g.strokeStyle = '#ffffff42'; g.lineWidth = 1.2; g.stroke();
  g.fillStyle = '#11181b'; g.beginPath(); g.arc(-7, 6, 6.5, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ffb36b'; g.beginPath(); g.arc(8, 4, 3, 0, Math.PI * 2); g.fill();
  tankTurrets.set(color, c);
  return c;
}
function drawTank(e, x, y, palette, pilot) {
  const left = e.hp / e.maxHp, hull = spriteCell(left < .34 ? 'structureHeavy' : left < .67 ? 'structureLight' : 'structures', TANK_CELL);
  const length = e.radius * 3.1, width = length * (hull ? hull.width / hull.height : .7);
  ctx.save(); ctx.translate(x, y);
  ctx.globalAlpha = .42; ctx.fillStyle = '#05080a'; ctx.fillRect(-width * .43 + 6, -length * .45 + 8, width * .86, length * .9); ctx.globalAlpha = 1;
  if (hull) ctx.drawImage(hull, -width / 2, -length / 2, width, length);
  ctx.rotate(pilot ? Math.atan2(pilot.x - x, y - pilot.y) : Math.PI);
  ctx.drawImage(tankTurret(palette?.primary || '#b07355'), -e.radius * .9, -e.radius * 1.5, e.radius * 1.8, e.radius * 2.4);
  if (e.hurt > 0) { ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = Math.min(.5, e.hurt / .07 * .3); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, 0, e.radius * .7, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}
// The hull is drawn from its reactor; once that is gone it sinks away burning.
let sinking = null, departing = false;
function drawDreadnought(e, x, y, palette, pilot) {
  const { canvas, shadow, core, shutter, width, height } = dreadnoughtHull(palette), fall = clamp((e.sink || 0) / 2.2, 0, 1), size = 1 - fall * .2;
  ctx.save(); ctx.translate(x, y); ctx.scale(size, size); ctx.globalAlpha = .5 * (1 - fall);
  ctx.drawImage(shadow, -width / 2 + 46 * (1 - fall), -height / 2 + 60 * (1 - fall), width, height);
  ctx.globalAlpha = clamp((1 - fall) * 2.2, 0, 1); ctx.drawImage(canvas, -width / 2, -height / 2, width, height); ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'screen';
  const flicker = fx.reduced ? 1 : .85 + .15 * Math.sin(clock * 31);
  if (!fall) for (const engine of [-66, -22, 22, 66]) for (const [w, length, alpha, color] of [[26, 92, .3, '#ff7a3c'], [15, 60, .7, '#ffd08a']]) {
    ctx.globalAlpha = alpha; ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(engine - w / 2, -444); ctx.lineTo(engine, -444 - length * flicker); ctx.lineTo(engine + w / 2, -444); ctx.closePath(); ctx.fill();
  }
  // The well glows hotter as the reactor fails.
  const heat = fall ? 1 : 1 - e.hp / e.maxHp, pulse = fx.reduced ? 1 : .8 + .2 * Math.sin(clock * (4 + heat * 10));
  const spin = fx.reduced ? 0 : clock * (.5 + heat * 2), glow = 96 * (1 + heat * .5) * pulse;
  ctx.globalAlpha = 1 - fall; ctx.drawImage(core, -glow, -glow, glow * 2, glow * 2);
  ctx.globalCompositeOperation = 'source-over';
  ctx.save(); ctx.rotate(spin); ctx.drawImage(shutter, -48, -48, 96, 96); ctx.restore();
  if (e.hurt > 0) { ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = Math.min(.6, e.hurt / .07 * .4); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, 0, 44, 0, Math.PI * 2); ctx.fill(); ctx.globalCompositeOperation = 'source-over'; }
  const wreck = spriteCell('structureHeavy', 2);
  DREADNOUGHT_GUNS.forEach(([dx, dy], mount) => {
    const gun = !fall && state.enemies.find(other => other.role === 'deckgun' && other.mount === mount && !other.dead);
    ctx.save(); ctx.translate(dx, dy); ctx.globalAlpha = clamp((1 - fall) * 2.2, 0, 1);
    if (gun) {
      ctx.rotate(pilot ? Math.atan2(pilot.x - x - dx, y + dy - pilot.y) : Math.PI); ctx.drawImage(tankTurret(palette.primary), -30, -50, 60, 80);
      if (gun.hurt > 0) { ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = .45; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, 0, 25, 0, Math.PI * 2); ctx.fill(); }
    } else if (wreck) { ctx.rotate(mount * 1.7); ctx.drawImage(wreck, -29, -28, 58, 56); }
    ctx.restore();
  });
  ctx.restore();
}
function dreadnoughtNear() {
  const reactor = state?.enemies.find(e => e.role === 'reactor' && !e.dead);
  return reactor ? clamp(1.15 - Math.abs(reactor.y - H * .4) / 950, .15, 1) : 0;
}
function smoulderGuns(dt) {
  const reactor = state.enemies.find(e => e.role === 'reactor' && !e.dead);
  if (!reactor) return;
  DREADNOUGHT_GUNS.forEach(([dx, dy], mount) => {
    if (state.enemies.some(e => e.role === 'deckgun' && e.mount === mount && !e.dead)) return;
    fx.smoulder({ x: reactor.x + dx, y: reactor.y + dy, radius: 24, hp: 45, maxHp: 100, seed: mount }, dt);
  });
}
const RIVAL_LINES = ['A ship like yours, and a pilot who dashes like you do.', 'Back again, with homing rounds.', 'No way out for either of you. Finish it.'];
const RIVAL_PAINT = Object.freeze({ id: 'player-rival', primary: '#ffcf8a', plates: '#a8294a', rim: '#f2ffff', core: '#ffffff', engine: '#ff9a4b', glow: '#ff4f6d' });
function drawHullBar(x, y, ratio, color) {
  ctx.save(); ctx.fillStyle = '#09171aca'; ctx.fillRect(x - 38, y, 76, 5); ctx.fillStyle = ratio < .35 ? '#ff6c5e' : color; ctx.fillRect(x - 38, y, 76 * ratio, 5); ctx.restore();
}
function drawRival(e, x, y) {
  const options = { palette: RIVAL_PAINT, frame: 'wasp', world: environmentIndex(state.level), thrust: 1.3, quality, motion: !fx.reduced };
  ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI);
  // Afterimages trail its dash; the turned canvas flips their side.
  if (Math.abs(e.vx) > 380 && !fx.reduced) for (let i = 3; i > 0; i--) drawShip(ctx, e.vx * .035 * i, 0, 34, 'player', RIVAL_PAINT.primary, clock, { ...options, opacity: .45 - i * .1 });
  drawShip(ctx, 0, 0, 34, 'player', RIVAL_PAINT.primary, clock, { ...options, hit: e.hurt / .07 * .3 });
  ctx.restore();
}
// The last guardian without its armor: a red-hot heart in a cage of turning plates.
const CORE_PALETTE = Object.freeze({ id: 'bare-core', primary: '#ff4a5e', rim: '#ffd9a8', core: '#ffffff', engine: '#ff9a4b', glow: '#ff5a4a' });
function drawCore(e, x, y) {
  const r = e.radius, beat = fx.reduced ? .8 : .72 + .28 * Math.sin(clock * (5 + e.phase * 2)), turn = fx.reduced ? 0 : clock;
  drawShip(ctx, x, y, r, 9, CORE_PALETTE.primary, clock, { palette: CORE_PALETTE, hit: e.hurt / .07 * .3, phase: e.phase, world: environmentIndex(state.level), quality, thrust: 1.3, motion: !fx.reduced });
  ctx.save(); ctx.lineCap = 'butt';
  for (const [reach, speed, width, color] of [[1.52, .9, 9, '#c79a43'], [1.74, -.6, 5, '#ff6c5e']]) {
    ctx.emissive = width < 6 ? 2 : 1; ctx.globalAlpha = width < 6 ? .55 + .4 * beat : .9; ctx.strokeStyle = color; ctx.lineWidth = width;
    for (let i = 0; i < 5; i++) { const from = turn * speed + i * Math.PI * .4; ctx.beginPath(); ctx.arc(x, y, r * reach, from, from + .72); ctx.stroke(); }
  }
  ctx.restore();
}
// Two pylons with a curtain of light between them; the next one to fly is brightest.
// The beam strung between two linked ships: a dashed trace, then a live wire.
function drawWires() {
  eachWire(state.enemies, (a, b) => {
    const ax = lerp(a.px, a.x), ay = lerp(a.py, a.y), bx = lerp(b.px, b.x), by = lerp(b.py, b.y), phase = wirePhase(a);
    ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(ax, ay);
    if (phase < 2) {
      ctx.emissive = 1.4; ctx.globalAlpha = .22 + .5 * phase; ctx.strokeStyle = '#ff9a7a'; ctx.lineWidth = 2; ctx.setLineDash([10, 14]); ctx.lineTo(bx, by); ctx.stroke();
    } else {
      const parts = 14, sway = fx.reduced ? 0 : 5;
      for (let i = 1; i < parts; i++) ctx.lineTo(ax + (bx - ax) * i / parts, ay + (by - ay) * i / parts + Math.sin(i * 2.4 + clock * 31) * sway * Math.sin(i / parts * Math.PI));
      ctx.lineTo(bx, by); ctx.emissive = 2.2;
      ctx.globalAlpha = .3; ctx.strokeStyle = '#ff3d5e'; ctx.lineWidth = 17; ctx.stroke();
      ctx.globalAlpha = .9; ctx.strokeStyle = '#ff6f7e'; ctx.lineWidth = 6; ctx.stroke();
      ctx.globalAlpha = 1; ctx.strokeStyle = '#fff3ee'; ctx.lineWidth = 2; ctx.stroke();
    }
    ctx.restore();
  });
}
function drawGates() {
  if (!state.gates) return;
  const next = state.gates.list.find(gate => !gate.flown && gate.y < state.players[0].y + 26);
  ctx.save(); ctx.lineCap = 'round';
  for (const gate of state.gates.list) {
    const y = lerp(gate.py, gate.y), color = gate.flown ? '#ffd35c' : '#7ff0ff', lit = gate.flown ? 1 : gate === next ? .95 : .55;
    ctx.emissive = gate === next || gate.flown ? 1.8 : 1.1;
    ctx.globalAlpha = lit * .16; ctx.fillStyle = color; ctx.fillRect(gate.x - GATE_REACH, y - 9, GATE_REACH * 2, 18);
    ctx.globalAlpha = lit; ctx.strokeStyle = color; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(gate.x - GATE_REACH, y); ctx.lineTo(gate.x + GATE_REACH, y); ctx.stroke();
    ctx.lineWidth = 4;
    for (const side of [-1, 1]) {
      const post = gate.x + side * (GATE_REACH + 5);
      ctx.beginPath(); ctx.moveTo(post - side * 9, y - 21); ctx.lineTo(post + side * 4, y - 12); ctx.lineTo(post + side * 4, y + 12); ctx.lineTo(post - side * 9, y + 21); ctx.stroke();
    }
    if (gate.flown) continue;
    ctx.lineWidth = 3;
    const rise = fx.reduced ? 0 : clock * 1.6 % 1 * 9;
    for (let i = 0; i < 2; i++) { const at = y - 12 - i * 11 - rise; ctx.beginPath(); ctx.moveTo(gate.x - 10, at); ctx.lineTo(gate.x, at - 8); ctx.lineTo(gate.x + 10, at); ctx.stroke(); }
  }
  ctx.restore();
}
function drawEscort() {
  const ship = state.escort;
  if (!ship) return;
  const x = lerp(ship.px, ship.x), y = lerp(ship.py, ship.y), leaving = ship.py - ship.y > 1.5, left = ship.hp / ESCORT_HULL;
  drawShip(ctx, x, y, 52, 'player', ESCORT_COLOR, clock, { frame: 'bastion', world: environmentIndex(state.level), thrust: leaving ? 1.9 : 1, quality, motion: !fx.reduced });
  drawHullBar(x, y - 70, left, '#8affd7');
}
// The ship flies in as a sector opens and burns ahead once it is cleared. Only
// the picture moves: the simulation keeps the pilot in the arena throughout.
function departure() {
  const s = state;
  if (!s?.bossDefeated || fx.reduced) return 0;
  if (s.challenge) return s.challenge.done ? clamp((s.time - s.challenge.result - 1.5) / 1.05, 0, 1) : 0;
  return challengeSector(s) && !s.gauntlet ? 0 : clamp((s.time - s.bossDeathTime - 2) / 1.15, 0, 1);
}
function flightTravel(pilot) {
  if (fx.reduced) return 0;
  const leave = departure();
  if (leave) return 26 * Math.sin(Math.min(1, leave * 3) * Math.PI) - leave ** 3 * (pilot.y + 160);
  return state.time < 1.2 ? (1 - state.time / 1.2) ** 3 * (H - pilot.y + 140) : 0;
}
// One black silhouette per rock sprite, shared by every meteor that uses it.
const meteorShadows = new WeakMap();
function meteorShadow(sprite) {
  let shadow = meteorShadows.get(sprite);
  if (shadow) return shadow;
  shadow = document.createElement('canvas'); shadow.width = sprite.width; shadow.height = sprite.height;
  const g = shadow.getContext('2d');
  g.drawImage(sprite, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = '#000'; g.fillRect(0, 0, shadow.width, shadow.height);
  meteorShadows.set(sprite, shadow);
  return shadow;
}
function drawMeteor(e, x, y) {
  const sprite = world.getSprite(METEOR_SPRITES[e.meteorWorld ?? environmentIndex(state.level)] || 'rock', (e.variant || 0) % 5);
  if (!sprite) return;
  const size = e.radius * 3.4, spin = fx.reduced ? e.seed : e.seed + e.age * (e.spinRate || 0);
  // A tumbling rock reads as airborne through its offset shadow over the ground.
  ctx.save(); ctx.translate(x + 7, y + 11); ctx.rotate(spin); ctx.globalAlpha = .45;
  ctx.drawImage(meteorShadow(sprite), -size / 2, -size / 2, size, size); ctx.restore();
  ctx.save(); ctx.translate(x, y); ctx.rotate(spin);
  ctx.drawImage(sprite, -size / 2, -size / 2, size, size); ctx.restore();
  if (e.hurt > 0) { ctx.save(); ctx.globalAlpha = Math.min(1, e.hurt / .07) * .5; ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(x, y, e.radius, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }
}
// Small overlays tell roles apart without any new hull art.
// Any hull may carry a barrier (shielded gunships, aces, veteran elites and
// cruisers). Its ring brightens on impact and thins as it drains.
function drawBarrier(e, x, y) {
  const fresh = state.time - (e.shieldHit ?? -10) < .15, level = clamp(e.shieldHp / (e.shieldMax || 1), 0, 1), r = e.radius * (e.role === 'midboss' ? 1.25 : 1.45);
  ctx.save();
  ctx.globalAlpha = fresh ? .22 : .06 + .08 * level; ctx.fillStyle = '#8ad7ff';
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = fresh ? .95 : .28 + .42 * level; ctx.strokeStyle = fresh ? '#ffffff' : '#8ad7ff'; ctx.lineWidth = fresh ? 3 : 1.2 + level;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
  if (level < .99) {
    ctx.globalAlpha = fresh ? 1 : .75; ctx.strokeStyle = '#d6f7ff'; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.arc(x, y, r + 2.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * level); ctx.stroke();
  }
  ctx.restore();
}
function drawRoleMarker(e, x, y, palette) {
  const role = e.role, r = e.radius, top = y - r * 1.6 - 12;
  if (e.shieldHp > 0) drawBarrier(e, x, y);
  if (role === 'shielded') return;
  if (role === 'elite' || role === 'ace') {
    ctx.save(); ctx.fillStyle = '#ffd35c'; ctx.globalAlpha = fx.reduced ? .9 : .7 + .3 * Math.sin(clock * 5 + e.seed);
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3 - Math.PI / 6, px = x + Math.cos(a) * 6, py = top + Math.sin(a) * 6;
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.closePath(); ctx.fill();
    if (role === 'ace') { ctx.strokeStyle = '#ffd35c'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, top, 10, 0, Math.PI * 2); ctx.stroke(); }
    ctx.restore();
  } else if (role === 'splitter') {
    const a = fx.reduced ? e.seed : clock * 3 + e.seed;
    ctx.save(); ctx.fillStyle = palette?.rim || '#ffe6a8'; ctx.globalAlpha = .85;
    for (let i = 0; i < 3; i++) { const t = a + i * Math.PI * 2 / 3; ctx.beginPath(); ctx.arc(x + Math.cos(t) * r * 1.3, y + Math.sin(t) * r * .8, 2.5, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  } else if (role === 'medic') {
    ctx.save(); ctx.fillStyle = '#8affd7'; ctx.globalAlpha = .9;
    ctx.fillRect(x - 2, top - 7, 4, 14); ctx.fillRect(x - 7, top - 2, 14, 4); ctx.restore();
  } else if (role === 'phantom') {
    if (e.cloaked) return;
    ctx.save(); ctx.strokeStyle = '#c7b3ff'; ctx.globalAlpha = .45; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(x, y, r * 1.3, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  } else if (role === 'bomber' || role === 'miner') {
    const count = role === 'bomber' ? 3 : Math.min(4, e.mineBudget || 0);
    if (!count) return;
    ctx.save(); ctx.fillStyle = role === 'bomber' ? '#ff9a4b' : '#ffd35c'; ctx.globalAlpha = .9;
    for (let i = 0; i < count; i++) { ctx.beginPath(); ctx.arc(x + (i - (count - 1) / 2) * 7, y + r * 1.2 + 6, 2.5, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  } else if (role === 'pod') {
    const guardian = state.enemies.find(other => other.boss && !other.dead);
    if (!guardian) return;
    ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.strokeStyle = palette?.glow || '#8ad7ff'; ctx.lineWidth = 1.5;
    ctx.globalAlpha = .28; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(lerp(guardian.px, guardian.x), lerp(guardian.py, guardian.y)); ctx.stroke();
    ctx.globalAlpha = .75; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(x, y, r * 1.45, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = .12; ctx.fillStyle = ctx.strokeStyle; ctx.fill(); ctx.restore();
  } else if (role === 'carrier') {
    // Bay lights flash faster as the next pair is about to leave, and go out with the last one.
    if (!(e.mineBudget > 0) || (!fx.reduced && Math.floor(clock * (e.dropTimer < .8 ? 12 : 3)) % 2)) return;
    ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.fillStyle = '#ffb36b';
    for (const side of [-1, 1]) for (const [size, alpha] of [[12, .25], [5, .95]]) { ctx.globalAlpha = alpha; ctx.beginPath(); ctx.arc(x + side * r * .7, y + r * .3, size, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  } else if (role === 'convoy') {
    ctx.save(); ctx.fillStyle = '#ffd35c'; ctx.globalAlpha = .9;
    ctx.beginPath(); ctx.moveTo(x, top - 7); ctx.lineTo(x + 6, top); ctx.lineTo(x, top + 7); ctx.lineTo(x - 6, top); ctx.closePath(); ctx.fill(); ctx.restore();
  }
}

function drawCaptive(e, x, y) {
  const dy = y + e.radius + 24, pulse = fx.reduced ? 1 : .75 + .25 * Math.sin(clock * 7);
  ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = .55; ctx.strokeStyle = '#a8dcff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x, y + e.radius * .5); ctx.lineTo(x, dy - 10); ctx.stroke();
  ctx.globalAlpha = .5 * pulse; ctx.strokeStyle = CAPTIVE_COLOR; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(x, dy, 26, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  // The captured drone hangs upside down beneath its captor, as in the arcade.
  ctx.save(); ctx.translate(x, dy); ctx.scale(1, -1);
  drawShip(ctx, 0, 0, 19, 'player', CAPTIVE_COLOR, clock, { world: state.level, quality, motion: !fx.reduced });
  ctx.restore();
}

// Divers leave a short luminous streak so their swoop reads at a glance.
function drawDiveStreak(e, x, y, palette) {
  const speed = Math.hypot(e.vx, e.vy);
  if (speed < 120) return;
  const length = Math.min(90, speed * .09), ux = e.vx / speed, uy = e.vy / speed;
  ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.lineCap = 'round';
  ctx.strokeStyle = palette?.glow || '#ff7866';
  for (let i = 0; i < 3; i++) {
    const reach = (i + 1) / 3;
    ctx.globalAlpha = .24 - i * .06;
    ctx.lineWidth = e.radius * (1.15 - i * .28);
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - ux * length * reach, y - uy * length * reach); ctx.stroke();
  }
  ctx.strokeStyle = '#fff2df'; ctx.globalAlpha = .42; ctx.lineWidth = Math.max(2, e.radius * .34);
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - ux * length * .42, y - uy * length * .42); ctx.stroke();
  ctx.restore();
}

const BEAM_DASH = Object.freeze([12, 9]), FORMATION_DASH = Object.freeze([4, 9]), EMPTY_DASH = Object.freeze([]);
function findLiveEnemy(id) {
  for (const enemy of state.enemies) if (enemy.id === id && !enemy.dead) return enemy;
  return null;
}

// Where the environment is about to strike: a ring closes on the marked circle.
function drawStrikes() {
  if (!state.strikes?.length) return;
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.emissive = 1.3;
  for (const strike of state.strikes) {
    const k = clamp(1 - strike.time / STRIKE_WARNING, 0, 1), pulse = fx.reduced ? 1 : .7 + .3 * Math.sin(clock * (14 + k * 26));
    ctx.fillStyle = ctx.strokeStyle = STRIKE_COLORS[strike.kind];
    ctx.globalAlpha = .05 + .16 * k * pulse;
    ctx.beginPath(); ctx.arc(strike.x, strike.y, STRIKE_RADIUS, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = .35 + .4 * k; ctx.lineWidth = 1.5; ctx.setLineDash(BEAM_DASH); ctx.lineDashOffset = fx.reduced ? 0 : clock * 40; ctx.stroke(); ctx.setLineDash(EMPTY_DASH);
    ctx.globalAlpha = .3 + .6 * k * pulse; ctx.lineWidth = 2 + k * 2;
    ctx.beginPath(); ctx.arc(strike.x, strike.y, STRIKE_RADIUS * (1.6 - k * .6), 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
}

// Lancer beams: a pulsing dashed line while aiming, then a short heavy beam.
function drawBeams() {
  if (!state.beams?.length) return;
  ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.lineCap = 'round';
  for (const beam of state.beams) {
    const owner = findLiveEnemy(beam.owner);
    if (!owner) continue;
    const x = lerp(owner.px, owner.x) + beam.dx, y = lerp(owner.py, owner.y) + beam.dy;
    const ex = x + Math.cos(beam.angle) * 2200, ey = y + Math.sin(beam.angle) * 2200;
    if (beam.t < beam.warn) {
      const k = Math.max(0, beam.t / beam.warn), pulse = fx.reduced ? 1 : .65 + .35 * Math.sin(clock * 38);
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ex, ey);
      ctx.setLineDash(BEAM_DASH); ctx.lineDashOffset = fx.reduced ? 0 : -clock * 90;
      ctx.strokeStyle = '#ff6b9a'; ctx.lineWidth = 1.5 + k * 2.5;
      ctx.globalAlpha = .3 + .55 * k * pulse; ctx.stroke();
      ctx.setLineDash(EMPTY_DASH);
      ctx.fillStyle = '#ff9ab8'; ctx.globalAlpha = .35 + .5 * k;
      ctx.beginPath(); ctx.arc(x, y, 4 + k * 7, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#fff0f5'; ctx.lineWidth = 1.5; ctx.globalAlpha = .45 + .45 * k;
      ctx.beginPath(); ctx.arc(x, y, 16 - k * 10, 0, Math.PI * 2); ctx.stroke();
    } else {
      const k = beam.fire ? clamp((beam.warn + beam.fire - beam.t) / .25, 0, 1) * (.8 + .2 * Math.sin(clock * 50)) : clamp(1 - (beam.t - beam.warn) / .42, 0, 1);
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ex, ey);
      ctx.strokeStyle = '#ff4d86'; ctx.lineWidth = 40 * k; ctx.globalAlpha = .3 * k; ctx.stroke();
      ctx.strokeStyle = '#ffc2d6'; ctx.lineWidth = 16 * k; ctx.globalAlpha = .85 * k; ctx.stroke();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 5 * k; ctx.globalAlpha = k; ctx.stroke();
      ctx.fillStyle = '#ffffff'; ctx.globalAlpha = .9 * k;
      ctx.beginPath(); ctx.arc(x, y, 14 * k, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.restore();
}

// The beam flickers while it fires and thins out once the trigger is released.
function drawPilotBeam(p, x, y) {
  if (!(p.beam > 0)) return;
  const k = clamp(p.beam / .1, 0, 1) * (fx.reduced ? 1 : .88 + .12 * Math.sin(clock * 70)), top = p.beamEnd;
  ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.lineCap = 'round'; ctx.emissive = 2;
  for (const [width, alpha, color] of BEAM_LAYERS) {
    ctx.beginPath(); ctx.moveTo(x, y - 26); ctx.lineTo(x, top);
    ctx.strokeStyle = color; ctx.lineWidth = width * k; ctx.globalAlpha = alpha * k; ctx.stroke();
  }
  // Two strands wind around the core.
  if (!fx.reduced) for (const side of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(x, y - 26);
    for (let at = y - 50; at > top; at -= 24) ctx.lineTo(x + side * 11 * Math.sin(at * .035 + clock * 26), at);
    ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 1.8; ctx.globalAlpha = .7 * k; ctx.stroke();
  }
  ctx.fillStyle = '#fffbea'; ctx.globalAlpha = .9 * k;
  ctx.beginPath(); ctx.arc(x, y - 26, 10 * k, 0, Math.PI * 2); ctx.fill();
  if (top > 0) { ctx.beginPath(); ctx.arc(x, top, 17 * k, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}
function drawWells() {
  for (const b of state.bullets) {
    if (!b.pull) continue;
    // The core swells with every round it swallows and shrinks just before it bursts.
    const x = lerp(b.px, b.x), y = lerp(b.py, b.y), grow = Math.min(1, b.age * 5) * clamp(b.life / .12, 0, 1), core = (19 + b.absorbed * .6) * grow;
    if (!(core > .5)) continue;
    const spin = fx.reduced ? 0 : clock * 5;
    ctx.save(); ctx.translate(x, y); ctx.lineCap = 'round';
    ctx.fillStyle = '#12052e';
    for (let i = 1; i < 5; i++) { ctx.globalAlpha = .16; ctx.beginPath(); ctx.arc(0, 0, core * (1 + i * .55), 0, Math.PI * 2); ctx.fill(); }
    ctx.emissive = 1.9;
    for (let i = 0; i < 9; i++) {
      const radius = core * (1.5 + (i % 3) * .75), at = spin * (1.6 - (i % 3) * .4) + i * 2.1;
      ctx.beginPath(); ctx.arc(0, 0, radius, at, at + 1.25);
      ctx.strokeStyle = i % 3 === 0 ? '#d9b8ff' : i % 3 === 1 ? '#9a5cff' : '#5a3cff'; ctx.lineWidth = 4.6 - (i % 3) * 1.1; ctx.globalAlpha = .85 - (i % 3) * .22; ctx.stroke();
    }
    // A faint edge shows how far the well reaches.
    ctx.beginPath(); ctx.arc(0, 0, b.pull * grow, 0, Math.PI * 2); ctx.strokeStyle = '#b48cff'; ctx.lineWidth = 1.2; ctx.globalAlpha = .2; ctx.stroke();
    ctx.emissive = 1; ctx.globalAlpha = 1;
    ctx.fillStyle = '#05020c'; ctx.beginPath(); ctx.arc(0, 0, core, 0, Math.PI * 2); ctx.fill();
    ctx.emissive = 2.4; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, core * 1.06, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }
}

function drawBossWeakPoints(enemy, clock, x = enemy.x, y = enemy.y) {
  if (!enemy.boss) return;
  ctx.save(); ctx.globalCompositeOperation = 'screen';
  if (!enemy.vulnerable) {
    const cy = y + enemy.radius * .12, progress = clamp(1 - (enemy.windowClock || 0) / 1.3, 0, 1);
    ctx.globalAlpha = .28; ctx.strokeStyle = '#ff9a7a'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(x, cy, 16, 0, Math.PI * 2); ctx.stroke();
    if (progress > .02) {
      ctx.globalAlpha = .62; ctx.strokeStyle = '#ffe38a'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(x, cy, 20, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress); ctx.stroke();
    }
    ctx.restore();
    return;
  }
  const ox = x - enemy.x, oy = y - enemy.y;
  for (const point of enemy.weakPoints || []) {
    if (!point.alive) continue;
    const position = bossWeakPointPosition(enemy, point), pulse = .82 + Math.sin(clock * 8 + point.index) * .18;
    const hpRatio = clamp(point.hp / (point.maxHp || 1), 0, 1);
    ctx.save(); ctx.translate(position.x + ox, position.y + oy); ctx.rotate(clock * .8 + point.index);
    ctx.globalAlpha = .24 * pulse; ctx.fillStyle = '#ffd66e'; ctx.beginPath(); ctx.arc(0, 0, point.radius * 2.4, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = .75 * pulse; ctx.fillStyle = '#fff6cf'; ctx.beginPath(); ctx.arc(0, 0, point.radius * .42, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = .35; ctx.strokeStyle = '#ff9a7a'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, point.radius, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = .95; ctx.strokeStyle = '#fff1a6'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(0, 0, point.radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * hpRatio); ctx.stroke();
    ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(-point.radius * 1.55, 0); ctx.lineTo(point.radius * 1.55, 0); ctx.moveTo(0, -point.radius * 1.55); ctx.lineTo(0, point.radius * 1.55); ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

function draw() {
  const gpuFrame = !!gpu?.usable;
  try {
    drawFrame();
  } catch (error) {
    if (!gpuFrame) throw error;
    gpu.fail(error);
  }
  // The browser composites after this task. A failed GPU pass must be replaced
  // in the same frame, without stepping simulation or exposing partial pixels.
  if (gpuFrame && !gpu.usable) drawFrame();
}

// How strongly Overdrive colours the picture: quick to rise, gentle to fade.
const overdriveSurge = () => {
  const pilot = state?.players[0];
  return pilot?.overdrive > 0 ? Math.min(1, pilot.overdrive / .5, (overdriveTime(state) - pilot.overdrive) / .15 + .2) : 0;
};

// The final image pass replaces the CSS blur and the drawn vignette.
function setLook(look, index, impactMotion) {
  const moving = impactMotion && !fx.reduced;
  Object.assign(look, { world: index, time: clock, viewWidth: W, viewHeight: H, haze: !fx.reduced && index === 6 ? .55 : 0,
    defocus: moving ? Math.min(.7, Math.max(fx.damagePulse * .5, fx.impact * .55)) : 0, desaturate: moving ? fx.impact * .6 : 0,
    split: moving ? Math.min(.012, fx.damagePulse * .008 + fx.impact * .007 + fx.shake * .00012) : 0,
    edge: hullDanger() * (.16 + (fx.reduced ? 0 : .06 * Math.sin(clock * 5))), edgeColor: [1, .1, .06] });
  const surge = overdriveSurge();
  if (surge > 0) {
    look.desaturate = Math.max(look.desaturate, .25 * surge); look.split = Math.max(look.split, moving ? .0022 * surge : 0);
    if (!look.edge) { look.edge = .11 * surge; look.edgeColor = [1, .72, .28]; }
  }
  look.shocks = moving ? fx.shocks(W, H) : [];
  // Space bends around a gravity well.
  if (moving) for (const b of state.bullets) if (b.pull) look.shocks.unshift({ x: b.x, y: b.y, radius: 62 + b.absorbed, strength: 13 * Math.min(1, b.age * 4) });
}

function drawFrame() {
  ctx = gpu?.usable ? gpu : displayCtx;
  fx.fire = ctx === gpu ? gpu.fire : null;
  syncGpuDisplay();
  if (scene === 'end' && endFade?.complete) return;
  // The terrain covers the whole arena; clearing to its substrate color makes
  // the world's seam fill unnecessary on this path.
  if (ctx === gpu) { gpu.setClearColor(world.backgroundColor); gpu.beginFrame(); }
  // Finished paths are not part of Canvas's saved state. Discard them before
  // moving image-only passes so their vertices need not follow each transform.
  ctx.beginPath();
  ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
  const scroll = state ? lerp(previousScroll, state.scroll) : previewScroll, index = environmentIndex(state ? state.level : selected);
  ctx.save();
  const impactMotion = scene === 'playing' || scene === 'end';
  const shake = fx.reduced || !impactMotion ? 0 : fx.shake;
  if (shake > .3) ctx.translate((Math.random() - .5) * shake, (Math.random() - .5) * shake);
  let focusX = 0, focusPilots = 0;
  for (const pilot of state?.players || []) if (pilot.alive) { focusX += lerp(pilot.px, pilot.x); focusPilots++; }
  focusX = focusPilots ? focusX / focusPilots : W * .66;
  if (ctx === gpu && gpu.ground) {
    const pilot = state?.players[0], { night, warm } = skyLight(pilot ? sectorSky(state.level, state.salt) : 'day', state?.time, state?.duration);
    // The ground shader takes eight lights: blasts first, then passing volleys.
    gpu.ground.setLights(state ? [...fx.groundLights(W, H), ...volleyLights(state.bullets, night)] : []);
    // A lost ship takes its searchlight with it.
    gpu.ground.setSky(night, warm, pilot ? lerp(pilot.px, pilot.x) : 0, pilot?.alive ? lerp(pilot.py, pilot.y) + flightTravel(pilot) - 20 : -9999);
  }
  world.gale = state ? windAt(state) : 0;
  world.draw(ctx, W, H, scroll, clock, quality, focusX, !fx.reduced);
  ctx.beginPath();
  if (state) {
    if (state.formations?.length) {
      ctx.save(); ctx.globalAlpha = .16; ctx.strokeStyle = SHIP_PALETTES[index]?.rim || '#e7f79a'; ctx.lineWidth = 1; ctx.setLineDash(FORMATION_DASH);
      for (const formation of state.formations) {
        let members = 0; ctx.beginPath();
        for (const enemy of state.enemies) if (enemy.formation === formation && !enemy.dead) {
          const x = lerp(enemy.px, enemy.x), y = lerp(enemy.py, enemy.y);
          if (members++) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        }
        if (members > 1) ctx.stroke();
      }
      ctx.restore();
    }
    const lead = state.players.find(p => p.alive);
    if (sinking) drawDreadnought(sinking, sinking.x, sinking.y, SHIP_PALETTES[index], null);
    for (const e of state.enemies) if (e.role === 'reactor' && !e.dead) drawDreadnought(e, lerp(e.px, e.x), lerp(e.py, e.y), SHIP_PALETTES[index], lead);
    for (const e of state.enemies) if (e.role === 'tank' && !e.dead && e.y > -80) drawTank(e, lerp(e.px, e.x), lerp(e.py, e.y), SHIP_PALETTES[index], lead);
    drawEntryWarnings();
    for (const e of state.enemies) if (e.ai === 'captor' && (e.capState === 1 || e.capState === 2) && !e.dead) drawTractor(e);
    drawStrikes(); drawBeams(); drawWells();
    ctx.beginPath();
    const palette = SHIP_PALETTES[index];
    for (const e of state.enemies) {
      if (isDormant(e)) continue;
      const x = lerp(e.px, e.x), y = lerp(e.py, e.y);
      if (y < -e.radius * 2 || y > H + e.radius * 2 || x < -e.radius * 2 || x > W + e.radius * 2) continue;
      if (e.captive) drawCaptive(e, x, y);
      if (e.ai === 'dive' && !fx.reduced) drawDiveStreak(e, x, y, palette);
    }
    ctx.beginPath();
    for (const e of state.enemies) {
      if (isDormant(e)) continue;
      const x = lerp(e.px, e.x), y = lerp(e.py, e.y);
      if (y < -e.radius * 2 || y > H + e.radius * 2 || x < -e.radius * 2 || x > W + e.radius * 2) continue;
      if (e.role === 'meteor') { drawMeteor(e, x, y); continue; }
      if (e.role === 'mine') { drawMine(e, x, y); continue; }
      if (LOW_ROLES.has(e.role)) continue;
      if (e.role === 'rival') { drawRival(e, x, y); continue; }
      if (e.form === BARE_CORE) { drawCore(e, x, y); continue; }
      drawShip(ctx, x, y, e.radius * (e.type < 2 ? 1.35 : 1), e.type, palette?.primary || WORLDS[index].enemyColor || '#b07355', clock, { hit: e.hurt / .07 * .3, phase: e.phase, world: index, quality, thrust: e.thrust, palette, motion: !fx.reduced, opacity: e.cloaked ? cloakOpacity(e) : 1 });
    }
    ctx.beginPath();
    for (const e of state.enemies) {
      if (isDormant(e) || e.role === 'meteor' || e.role === 'mine') continue;
      const x = lerp(e.px, e.x), y = lerp(e.py, e.y);
      if (y < -e.radius * 2 || y > H + e.radius * 2 || x < -e.radius * 2 || x > W + e.radius * 2) continue;
      if (e.role && !e.dead) drawRoleMarker(e, x, y, palette);
      drawBossWeakPoints(e, clock, x, y);
      // Damaged heavy craft retain their local health readout; bosses use the HUD.
      if (!e.boss && !e.dead && e.hp > 0 && e.hp < e.maxHp && e.radius >= 24) {
        const ratio = Math.max(0, e.hp / e.maxHp);
        ctx.fillStyle = '#09171aca'; ctx.fillRect(x - e.radius, y - e.radius * 1.6 - 8, e.radius * 2, 3);
        ctx.fillStyle = ratio < .35 ? '#ff6c5e' : ratio < .68 ? '#ffb36b' : '#fb9f7c';
        ctx.fillRect(x - e.radius, y - e.radius * 1.6 - 8, e.radius * 2 * ratio, 3);
      }
    }
    for (const pickup of state.pickups) {
      const pulse = fx.reduced ? 0 : Math.sin(clock * 3 + pickup.age);
      const size = 76 + pulse * 2;
      // Pickups about to expire blink so a pilot knows to hurry.
      if (pickup.age > 11.5 && !fx.reduced && Math.floor(clock * 10) % 2) continue;
      const prev = pickupPrev.get(pickup), px = prev ? lerp(prev.x, pickup.x) : pickup.x, py = prev ? lerp(prev.y, pickup.y) : pickup.y;
      ctx.globalAlpha = pickup.lock > 0 ? .55 : 1;
      ctx.drawImage(pickupTexture(pickup.kind), px - size / 2, py - size / 2, size, size);
      ctx.globalAlpha = 1;
    }
    for (const pickup of state.pickups) if (pickup.lock > 0) {
      const prev = pickupPrev.get(pickup), px = prev ? lerp(prev.x, pickup.x) : pickup.x, py = prev ? lerp(prev.y, pickup.y) : pickup.y;
      const k = clamp(pickup.lock / .45, 0, 1);
      ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.strokeStyle = '#ffb36b'; ctx.lineWidth = 2; ctx.globalAlpha = .75;
      ctx.beginPath(); ctx.arc(px, py, 24 + k * 18, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - k)); ctx.stroke();
      ctx.restore();
    }
    ctx.beginPath();
    drawGates(); drawEscort(); drawWires();
    drawTracers(ctx, state.bullets, renderAlpha, clock);
    drawProjectiles(ctx, state.bullets, renderAlpha, W, H);
    for (const p of state.players) if (p.alive) {
      const travel = flightTravel(p), burn = travel ? .9 : 0;
      const color = paint.primary, x = lerp(p.px, p.x), y = lerp(p.py, p.y) + travel;
      for (const ghost of fx.ghosts) drawShip(ctx, ghost.x, ghost.y, 30, 'player', color, clock, { palette: paint, frame: state.frame, world: index, thrust: 1.4, quality, motion: !fx.reduced, opacity: .5 * (1 - ghost.age / ghost.life) });
      for (const drone of p.wing || []) drawShip(ctx, lerp(drone.px, drone.x), lerp(drone.py, drone.y) + travel, 17, 'player', DRONE_COLOR, clock, { world: index, thrust: p.thrust + burn, quality, motion: !fx.reduced });
      const guard = p.guard > 0;
      // A freshly launched ship blinks while its launch shield holds.
      if (!guard || fx.reduced || Math.floor(clock * 14) % 3) drawShip(ctx, x, y, 30, 'player', color, clock, { palette: paint, hit: p.hurt > .2 ? 1 : 0, player: p.id, frame: state.frame, world: index, thrust: p.thrust + burn, quality, motion: !fx.reduced, opacity: p.phase > 0 ? .5 : 1 });
      if (guard) {
        ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = Math.min(1, p.guard) * .7;
        ctx.strokeStyle = '#e7fff8'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 44 + Math.sin(clock * 9) * 2, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
      if (p.shield > 1) {
        const ratio = p.shield / p.maxShield, resting = ratio < 1 && state.time - p.lastHit > shipStats(state.upgrades).delay && (p.shieldFireDelay || 0) <= 0;
        ctx.save(); ctx.translate(x, y); ctx.strokeStyle = resting ? '#baffdb' : color; ctx.lineWidth = resting ? 1.6 : 1;
        ctx.globalAlpha = .08 + ratio * .13 + (p.hurt > 0 ? .45 : resting ? .12 : 0);
        ctx.beginPath(); ctx.ellipse(0, 0, 37, 46, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha *= .36; ctx.fillStyle = color; ctx.fill();
        if (resting && !fx.reduced) {
          const sweep = (clock * 3.2) % (Math.PI * 2);
          ctx.globalAlpha = .45; ctx.strokeStyle = '#e7fff8'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.ellipse(0, 0, 37, 46, 0, sweep, sweep + 1.1); ctx.stroke();
        }
        ctx.restore();
      }
      drawShieldFlare(x, y); drawPilotBeam(p, x, y); drawPilotBonuses(p, x, y); drawManeuvers(p, x, y);
    }
  } else {
    const px = W * .66 + (fx.reduced ? 0 : Math.sin(clock * .5) * 45), py = H * .57 + (fx.reduced ? 0 : Math.cos(clock * .8) * 15);
    drawShip(ctx, px, py, 45, 'player', paint.primary, clock, { palette: paint, world: index, quality, motion: !fx.reduced });
    drawShip(ctx, px + 145, py + 115, 25, 'player', '#ffd0a0', clock, { world: index, quality, motion: !fx.reduced });
  }
  ctx.beginPath();
  fx.draw(ctx, W, H);
  ctx.restore();
  const post = ctx === gpu ? gpu.post : null;
  if (post) setLook(post.look, index, impactMotion);
  else ctx.drawImage(vignette, 0, 0, W, H);
  if (ctx === gpu) gpu.present(displayCtx);
  // Brief defocus belongs to the flight canvas, keeping menus and HUD text sharp.
  const blur = !post && quality === 'high' && !fx.reduced && impactMotion
    ? Math.max(fx.damagePulse * 1.65, fx.impact * 2.4, fx.shake > 8 ? Math.min(.85, fx.shake * .045) : 0) : 0;
  const blurTenths = Math.round(blur * 10);
  const saturation = !post && quality === 'high' && !fx.reduced && impactMotion ? Math.round((1 - fx.impact * .78) * 100) : 100;
  const filter = !blurTenths && saturation >= 100 ? ''
    : [blurTenths ? `blur(${(blurTenths / 10).toFixed(1)}px)` : '', saturation < 100 ? `saturate(${saturation}%)` : ''].filter(Boolean).join(' ');
  if (canvas.style.filter !== filter) canvas.style.filter = filter;
  syncGpuDisplay();
}

const pickupPrev = new WeakMap();
function rememberPickups(pickups) {
  for (const pickup of pickups) {
    const prev = pickupPrev.get(pickup);
    if (prev) { prev.x = pickup.x; prev.y = pickup.y; }
    else pickupPrev.set(pickup, { x: pickup.x, y: pickup.y });
  }
}

// Below 30% hull the mix warns the pilot, in four steps so audio automation
// changes only when the danger level does.
function hullDanger() {
  const pilot = state?.players?.[0];
  if (scene !== 'playing' || !pilot?.alive || pilot.hull >= pilot.maxHull * .3) return 0;
  return Math.ceil((1 - pilot.hull / (pilot.maxHull * .3)) * 4) / 4;
}
function frame(time) {
  frameHandle = 0;
  if (document.hidden) { lastTime = 0; return; }
  const frameStarted = performance.now();
  const elapsed = lastTime ? Math.max(0, (time - lastTime) / 1000) : 0;
  const dt = Math.min(.1, elapsed); lastTime = time;
  // The opaque manual page hides the preview, so it idles until the manual closes.
  const preview = scene === 'menu' && document.body.dataset.preview === 'true' && $('help-screen').hidden;
  const fading = (scene === 'end' && endFade && !endFade.complete) || scene === 'bonus-outro';
  const active = scene === 'playing' || preview || fading;
  if (active) clock += dt;
  if (scene === 'playing' && state) {
    const started = performance.now();
    // Effects never pause the simulation: held movement and firing keep their
    // normal cadence through novas, shield breaks and heavy explosions.
    accumulator = Math.min(.1, accumulator + dt);
    while (accumulator + 1e-9 >= STEP && scene === 'playing') {
      previousScroll = state.scroll;
      rememberPickups(state.pickups);
      update(state, STEP, input(), environmentHit);
      accumulator -= STEP; perf.steps++;
      processEvents();
    }
    renderAlpha = scene === 'playing' ? clamp(accumulator / STEP, 0, 1) : 1;
    perf.updateMs += (performance.now() - started - perf.updateMs) * .05;
    for (const e of state.enemies) if ((e.boss || e.role === 'midboss' || e.role === 'carrier' || e.role === 'reactor') && !e.dead) fx.smoulder(e, dt);
    smoulderGuns(dt);
    const pilot = state.players[0], transport = state.escort;
    if (pilot.alive) fx.smoulder({ x: pilot.x, y: pilot.y + 8, radius: 24, hp: pilot.hull, maxHp: pilot.maxHull }, dt * .6, 1);
    if (transport) fx.smoulder({ x: transport.x, y: transport.y, radius: 46, hp: transport.hp, maxHp: ESCORT_HULL }, dt, 1);
    const leaving = departure();
    if (leaving && !departing) audio.effect('dash');
    departing = leaving > 0;
    if (sinking) { sinking.sink += dt; sinking.y += sinking.vy * dt; if (sinking.sink > 2.2) sinking = null; }
    fx.update(dt); feedback.update(dt);
    if (elapsed > .006) {
      fastestFrame = Math.min(fastestFrame, elapsed * 1000);
      // A very slow frame still counts toward load; only simulation catch-up is capped.
      frameAverage += (Math.min(elapsed, .25) * 1000 - frameAverage) * .025;
      perf.frameMs = frameAverage; perf.fps = 1000 / frameAverage;
      const wallClock = time / 1000;
      // Reduce only backing resolution under sustained load; physics and game speed stay fixed.
      const nextScale = adaptiveResolution ? adaptiveResolutionScale(resolutionScale, frameAverage, fastestFrame, perf.renderMs, wallClock - lastAdapt) : resolutionScale;
      if (nextScale !== resolutionScale) {
        resolutionScale = nextScale; sizeSurface(canvas.getBoundingClientRect(), true); lastAdapt = wallClock;
      } else if (gpu?.post && adaptiveResolution && resolutionScale <= .7 && frameAverage > 25 && wallClock - lastAdapt > 6) {
        setFullGraphics(false); syncSettings(); lastAdapt = wallClock;
      }
    }
  } else if (preview) previewScroll += dt * 45;
  else if (fading) fx.update(dt);
  if (scene === 'end') updateEndFade(dt);
  if (scene === 'bonus-outro') updateBonusOutro(dt);
  renderCombatFeedback();
  audio.update(scene === 'playing' || (scene === 'bonus-outro' && !bonusOutro?.black), state?.level || 0,
    state?.challenge ? 'challenge' : (state?.bossSpawned && !state.bossDefeated) || state?.enemies.some(e => e.role === 'rival' && e.ai !== 'retreat') ? 'boss' : '', hullDanger(), scene === 'playing' && overdriveSurge() > .5, state ? Math.abs(windAt(state)) : 0, dreadnoughtNear());
  if (clock > announcementUntil && !$('announcement').hidden) $('announcement').hidden = true;
  if (scene === 'playing') { hudClock += dt; if (hudClock > .1) { refreshHUD(); showHint(); hudClock = 0; } }
  if (active || renderDirty) {
    const started = performance.now(); draw();
    perf.renderMs += (performance.now() - started - perf.renderMs) * .05;
    perf.frames++; renderDirty = false;
  }
  // Upcoming terrain and scenery advance in small steps inside the frame's
  // spare time, so streaming never depends on idle callbacks that a busy
  // render loop may starve, and never lands a whole strip in one frame.
  // Previews and the shop stream the same way, so a world switch or the next
  // sector never waits on idle callbacks alone.
  {
    const spent = performance.now() - frameStarted;
    if (spent < 9) world.runWarmSlice(Math.min(2, 9 - spent));
  }
  if (active) requestFrame();
  else idleHandle = setTimeout(() => { idleHandle = 0; requestFrame(); }, 180);
}

const controlledKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Enter', 'NumpadEnter', 'KeyQ', 'KeyE', 'KeyR', 'KeyC', 'ShiftLeft', 'ShiftRight']);
const confirmKeys = new Set(['Enter', 'NumpadEnter', 'Space']);
const capturedKeys = new Set();
const lockKeys = [...controlledKeys, 'Escape', 'KeyP', 'KeyV', 'KeyF', 'F11'];
function consumeInput(event) {
  event.preventDefault();
  event.stopImmediatePropagation();
}
function syncKeyboardLock() {
  const keyboard = navigator.keyboard;
  if (!keyboard?.lock) return;
  const epoch = ++keyboardLockEpoch;
  const wanted = () => scene === 'playing' && !!document.fullscreenElement && !document.hidden && document.hasFocus();
  if (!wanted()) { keyboard.unlock(); return; }
  // Fullscreen browsers can deliver additional reserved shortcuts. Permission
  // denial or lack of support leaves ordinary event capture available.
  keyboard.lock(lockKeys).then(() => {
    if (epoch !== keyboardLockEpoch && !wanted()) keyboard.unlock();
  }).catch(() => {});
}
window.addEventListener('keydown', event => {
  if (scene === 'playing') {
    // Tab opens accessible pause controls; all flight input stays in the arena.
    if (event.code === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) {
      consumeInput(event); capturedKeys.add(event.code); pause(); return;
    }
    const pressed = !event.repeat && !capturedKeys.has(event.code);
    consumeInput(event); capturedKeys.add(event.code);
    if (controlledKeys.has(event.code)) {
      // A key held while confirming a menu stays inactive until released.
      // The same guard prevents a held fire key buying an item after a clear.
      if (pressed || keys.has(event.code)) keys.add(event.code);
    } else if (pressed && (event.code === 'Escape' || event.code === 'KeyP')) pause();
    else if (pressed && event.code === 'KeyV') toggleSound();
    return;
  }
  const modal = [...document.querySelectorAll('.modal-screen')].reverse().find(el => !el.hidden);
  if (event.code === 'Tab' && modal) {
    const focusable = [...modal.querySelectorAll('button:not(:disabled), a[href], [tabindex="0"]')].filter(el => el.getClientRects().length);
    const first = focusable[0], last = focusable.at(-1), current = document.activeElement;
    if (!modal.contains(current) || (event.shiftKey && current === first) || (!event.shiftKey && current === last)) {
      event.preventDefault(); (event.shiftKey ? last : first)?.focus();
    }
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.isComposing || event.target.closest?.('textarea, select, input:not([type=radio]):not([type=checkbox]), [contenteditable=true]')) return;
  if (confirmKeys.has(event.code)) {
    const pressed = !event.repeat && !capturedKeys.has(event.code);
    consumeInput(event); capturedKeys.add(event.code);
    if (pressed) {
      if (!$('help-screen').hidden) (document.activeElement.closest('.paint') || $('help-close')).click();
      else if (modal) {
        const controls = interfaceControls(modal);
        const target = controls.find(el => el === document.activeElement || el.contains(document.activeElement)) || controls[0];
        target?.click();
      } else if (scene === 'menu') {
        const active = document.activeElement;
        if (active?.matches('button:not(:disabled), a[href], input[type=radio]') && $('menu-screen').contains(active)) active.click();
        else activateMenuRow(MENU_ROWS[menuRow]);
      }
    }
    return;
  }
  const direction = directionForKey(event.code);
  if (direction && modal) {
    consumeInput(event); capturedKeys.add(event.code);
    if (modal === $('help-screen')) {
      if (direction === 'up' || direction === 'down') modal.scrollBy({ top: (direction === 'up' ? -1 : 1) * 100, behavior: 'instant' });
      else focusInterfaceControl($('help-close'));
    } else moveInterfaceFocus(modal, direction);
    return;
  }
  if (scene === 'menu' && !modal && $('help-screen').hidden && menuKey(event)) { consumeInput(event); capturedKeys.add(event.code); return; }
  if ((event.code === 'Escape' || event.code === 'KeyP') && !event.repeat) {
    if (!$('help-screen').hidden || scene === 'pause') {
      consumeInput(event); capturedKeys.add(event.code);
      if (!$('help-screen').hidden) closeHelp(); else pause();
    }
  }
  if (event.code === 'KeyV' && !event.repeat) {
    consumeInput(event); capturedKeys.add(event.code); toggleSound();
  }
}, { capture: true, passive: false });
window.addEventListener('keyup', event => {
  keys.delete(event.code);
  if (capturedKeys.delete(event.code) || scene === 'playing') consumeInput(event);
}, { capture: true, passive: false });
window.addEventListener('keypress', event => {
  if (scene === 'playing' || capturedKeys.has(event.code)) consumeInput(event);
}, { capture: true, passive: false });
window.addEventListener('blur', () => { keys.clear(); capturedKeys.clear(); if (scene === 'playing') pause(); });
document.addEventListener('fullscreenchange', syncKeyboardLock);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && scene === 'playing') pause();
  if (document.hidden && scene === 'bonus-outro') audio.pause();
  if (!document.hidden) { lastTime = 0; renderDirty = true; requestFrame(); }
});
window.addEventListener('pagehide', autosave);
matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', event => {
  fx.reduced = event.matches;
  if (fx.reduced) { fx.impact = fx.impactPeak = fx.impactDuration = fx.glitch = 0; canvas.style.filter = ''; }
  renderDirty = true; requestFrame();
});
window.addEventListener('resize', resize);
// CSS docks, device rotation and browser chrome can resize the arena without
// changing the full window. Render and collide within its actual content box.
new ResizeObserver(syncArenaSize).observe(canvas);
for (const type of ['contextmenu', 'dragstart']) canvas.addEventListener(type, consumeInput);
canvas.addEventListener('wheel', event => { if (scene === 'playing') consumeInput(event); }, { passive: false });
// Clicking the arena only restores keyboard focus; flight uses keys or touch.
canvas.addEventListener('pointerdown', event => {
  if (event.pointerType !== 'mouse' || event.button !== 0 || scene !== 'playing') return;
  canvas.focus({ preventScroll: true }); consumeInput(event);
});
function on(id, fn) { $(id)?.addEventListener('click', fn); }
function chooseDifficulty(value) {
  selectedDifficulty = normalizeDifficulty(value);
  try { localStorage.setItem('tyran-difficulty', selectedDifficulty); } catch { /* optional */ }
  refreshDifficultyChoice(); refreshGauntlet(); refreshBlitz();
}
$('difficulty-picker').addEventListener('change', event => {
  if (event.target.matches('input[name="difficulty"]')) chooseDifficulty(event.target.value);
});
// The title screen is a console menu: Up/Down (or W/S) move the highlight,
// Left/Right (or A/D) change the sector, or the difficulty when that row is
// highlighted. Enter/Space confirm once per press; C, F and H jump to
// resume, practice and the manual. Tab retains normal focus navigation.
const DIFFICULTY_ORDER = ['easy', 'medium', 'hard', 'real'];
const MENU_ROWS = ['launch', 'continue', 'sector', 'difficulty', 'practice', 'gauntlet', 'blitz', 'daily', 'manual'];
let menuRow = 0;
const menuRowElement = row => $('menu-list').querySelector(`[data-row="${row}"]`);
function highlightMenuRow(row, focus = false) {
  const index = MENU_ROWS.indexOf(row);
  if (index < 0) return;
  menuRow = index;
  for (const el of $('menu-list').querySelectorAll('[data-row]')) el.classList.toggle('active', el.dataset.row === row);
  if (!focus) return;
  const el = menuRowElement(row), target = row === 'difficulty' ? el.querySelector('input:checked') || el.querySelector('input') : el;
  focusInterfaceControl(target);
}
function stepMenuRow(delta) {
  let index = menuRow;
  for (let i = 0; i < MENU_ROWS.length; i++) {
    index = (index + delta + MENU_ROWS.length) % MENU_ROWS.length;
    const el = menuRowElement(MENU_ROWS[index]);
    if (el && !el.disabled && !el.hidden) break;
  }
  highlightMenuRow(MENU_ROWS[index], true);
}
function stepSector(delta, from = selected) {
  document.body.dataset.preview = 'true';
  selectWorld((from + delta + WORLDS.length) % WORLDS.length);
  const list = $('world-list'), card = list.querySelector(`[data-world="${selected}"]`);
  if (list.contains(document.activeElement)) focusInterfaceControl(card);
  else card?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
const stepDifficulty = delta => chooseDifficulty(DIFFICULTY_ORDER[Math.max(0, Math.min(DIFFICULTY_ORDER.length - 1, DIFFICULTY_ORDER.indexOf(selectedDifficulty) + delta))]);
function activateMenuRow(row) {
  if (row === 'launch') launch(0);
  else if (row === 'continue') { if (!$('continue-button').disabled) resumeCampaign(); }
  else if (row === 'practice') launch(selected, null, false);
  else if (row === 'gauntlet') launch(0, GAUNTLET, false);
  else if (row === 'blitz') launchBlitz();
  else if (row === 'daily') launchDaily();
  else if (row === 'manual') $('help-button').click();
  else if (row === 'sector') stepSector(1);
  else if (row === 'difficulty') stepDifficulty(1);
}
function menuKey(event) {
  const code = event.code;
  if (code === 'ArrowUp' || code === 'ArrowDown' || code === 'KeyW' || code === 'KeyS') { stepMenuRow(code === 'ArrowUp' || code === 'KeyW' ? -1 : 1); return true; }
  if (code === 'ArrowLeft' || code === 'ArrowRight' || code === 'KeyA' || code === 'KeyD') {
    const delta = code === 'ArrowLeft' || code === 'KeyA' ? -1 : 1;
    const card = document.activeElement?.closest('#world-list .world-card');
    if (card) stepSector(delta, Number(card.dataset.world));
    else if (MENU_ROWS[menuRow] === 'difficulty') { stepDifficulty(delta); highlightMenuRow('difficulty', true); }
    else stepSector(delta);
    return true;
  }
  if (event.repeat) return false;
  if (code === 'KeyC' && !$('continue-button').disabled) { resumeCampaign(); return true; }
  if (code === 'KeyF') { launch(selected, null, false); return true; }
  if (code === 'KeyH' || (code === 'Slash' && event.shiftKey)) { $('help-button').click(); return true; }
  return false;
}
$('menu-list').addEventListener('focusin', event => { const row = event.target.closest('[data-row]'); if (row) highlightMenuRow(row.dataset.row); });
$('menu-list').addEventListener('pointerover', event => { const row = event.target.closest('[data-row]'); if (row && !row.disabled) highlightMenuRow(row.dataset.row); });
on('sector-prev', () => stepSector(-1)); on('sector-next', () => stepSector(1));
on('launch-button', () => launch(0));
on('sector-flight-button', () => launch(selected, null, false));
on('continue-button', resumeCampaign);
on('hangar-menu-button', returnToMenu);
on('pause-button', pause); on('resume-button', pause); on('menu-button', returnToMenu); on('end-menu-button', returnToMenu);
on('restart-button', () => state.daily ? launchDaily() : state.blitz ? launchBlitz() : launch(state.level, state, activeCampaign));
on('retry-button', () => state.daily ? launchDaily() : state.blitz ? launchBlitz() : state.status === 'victory' ? launch(0, GAUNTLET, false) : launch(state.level, state, activeCampaign));
on('gauntlet-button', () => launch(0, GAUNTLET, false));
on('blitz-button', launchBlitz);
on('daily-button', launchDaily);
on('checkpoint-button', () => launch(state.level, state, activeCampaign, true));
on('next-button', () => {
  if (state?.status !== 'hangar') return;
  beginLevel(state, nextSector(state.level)); selected = environmentIndex(state.level); world.setWorld(state.level, sectorSeed(state.level)); warmFleet(state.level); previousScroll = 0; fx.reset(); sinking = shieldFlare = null; feedback.reset(state); setScreen('playing'); audio.start(); $('boss-hud').hidden = true;
  $('announcement').hidden = true; refreshHUD(); canvas.focus({ preventScroll: true });
  autosave();
});
for (const list of ['ship-list', 'weapon-list']) $(list).addEventListener('click', event => {
  const button = event.target.closest('[data-gun]'); if (!button || !state) return;
  const id = button.dataset.gun, owned = state.owned.includes(id);
  if (state.primary === id || state.secondary === id || state.frame === id) return;
  if (buyGear(state, id)) { if (state.frame === id) warmFleet(nextSector(state.level)); audio.effect(owned ? 'weapon' : 'upgrade'); refreshPurchasedControl(button); }
});
$('perk-list').addEventListener('click', event => {
  const button = event.target.closest('[data-perk]'); if (!button || !state) return;
  if (choosePerk(state, button.dataset.perk)) { audio.effect('power'); refreshPurchasedControl(button); }
});
$('contract-list').addEventListener('click', event => {
  const button = event.target.closest('[data-contract]'); if (!button || !state) return;
  if (signContract(state, button.dataset.contract)) { audio.effect('weapon'); refreshPurchasedControl(button); }
});
$('supply-list').addEventListener('click', event => {
  const button = event.target.closest('[data-supply]'); if (!button || !state) return;
  if (buySupply(state, button.dataset.supply)) { audio.effect('upgrade'); refreshPurchasedControl(button); }
});
$('upgrade-list').addEventListener('click', event => {
  const button = event.target.closest('[data-upgrade]'); if (!button || !state) return;
  if (buyUpgrade(state, button.dataset.upgrade)) { audio.effect('upgrade'); refreshPurchasedControl(button); }
});
function refreshPurchasedControl(button) {
  const container = $('hangar-screen'), index = interfaceControls(container).indexOf(button);
  const kind = ['gun', 'supply', 'upgrade', 'contract'].find(key => button.dataset[key]);
  const selector = `[data-${kind}="${button.dataset[kind]}"]`;
  renderUpgrades(); autosave();
  const controls = interfaceControls(container), replacement = container.querySelector(selector);
  focusInterfaceControl(controls.includes(replacement) ? replacement : controls[Math.min(Math.max(0, index), controls.length - 1)]);
}

function toggleSound() {
  audio.mute(!audio.muted); audio.start(); syncSettings();
  try { localStorage.setItem('tyran-muted', String(audio.muted)); } catch { /* optional */ }
}
function syncSettings() {
  $('sound-toggle').setAttribute('aria-pressed', String(!audio.muted)); $('sound-toggle').setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  $('sound-toggle').dataset.muted = String(audio.muted); $('sound-toggle').title = audio.muted ? 'Sound off · V' : 'Sound on · V';
  if ($('sound-label')) $('sound-label').textContent = audio.muted ? 'Sound off' : 'Sound on';
  if ($('pause-sound-toggle')) { $('pause-sound-toggle').textContent = audio.muted ? 'Sound off · V' : 'Sound on · V'; $('pause-sound-toggle').setAttribute('aria-pressed', String(!audio.muted)); }
  for (const id of ['touch-assist-toggle', 'pause-touch-assist-toggle']) {
    setText($(id), `Steer & fire ${touch.assist ? 'on' : 'off'}`);
    setAttribute($(id), 'aria-pressed', String(touch.assist));
  }
  setHidden($('pause-graphics-toggle'), !gpu?.ground);
  setText($('pause-graphics-toggle'), `Full graphics ${fullGraphics ? 'on' : 'off'}`); setAttribute($('pause-graphics-toggle'), 'aria-pressed', String(fullGraphics));
  fx.quality = quality;
}
function toggleTouchAssist() {
  touch.setAssist(!touch.assist); syncSettings();
  try { localStorage.setItem('tyran-touch-assist', String(touch.assist)); } catch { /* optional */ }
}
on('sound-toggle', toggleSound);
on('pause-sound-toggle', toggleSound);
on('pause-graphics-toggle', () => { setFullGraphics(!fullGraphics); syncSettings(); });
on('touch-assist-toggle', toggleTouchAssist);
on('pause-touch-assist-toggle', toggleTouchAssist);
on('fullscreen-toggle', async () => { try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); } catch { $('fullscreen-toggle').title = 'Fullscreen is unavailable in this browser'; } });
function closeHelp() { $('help-screen').hidden = true; requestFrame(); if (helpPaused && scene === 'pause') pause(); else helpFocus?.focus({ preventScroll: true }); helpPaused = false; }
function openManual(section = null) {
  renderMedals(); renderPaints();
  helpFocus = document.activeElement; helpPaused = scene === 'playing'; if (helpPaused) pause();
  // Arrows/WASD scroll the manual; Enter/Space or Escape return to the menu.
  $('help-screen').hidden = false; $('help-screen').scrollTop = 0; $('help-screen').focus();
  section?.scrollIntoView();
}
on('help-button', () => openManual()); on('medals-button', () => openManual($('manual-medals'))); on('help-close', closeHelp);
renderMedals();

$('world-list').innerHTML = WORLDS.map((w, i) => `<button class="world-card ${i === 0 ? 'active' : ''}" data-world="${i}" data-analytics-cta="tyran_sector_${w.id}" data-analytics-action="select_sector" aria-pressed="${i === 0}" aria-label="Preview sector ${i + 1}: ${w.name}" style="--world-color:${w.color || w.accent}"><span class="world-number">${String(i + 1).padStart(2, '0')}</span><span class="world-name">${w.name}</span><span class="world-type">${w.subtitle || w.id}</span><span class="world-orbit" aria-hidden="true"></span></button>`).join('');
  $('world-list').addEventListener('click', event => { const button = event.target.closest('button[data-world]'); if (button) { document.body.dataset.preview = 'true'; selectWorld(Number(button.dataset.world)); } });
canvas.tabIndex = -1;
document.querySelectorAll('.modal-screen').forEach(el => { el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); });
await warmShopArt();
syncSettings(); refreshDifficultyChoice(); refreshContinue(); selectWorld(0); setScreen('menu'); resize();
setText($('startup-status'), 'Preparing terrain…');
await world.prepareReady(W, H);
gpu?.setRecoveryPrewarm(warmGpuSources);
warmGpuSources();
// Readable state and deterministic stepping for browser QA and tuning.
window.tyran = {
  get state() { return state; }, get scene() { return scene; }, get world() { return world; }, get fx() { return fx; }, get feedback() { return feedback; }, worlds: WORLDS, enemyTypes: ENEMY_TYPES, weapons: WEAPONS, bulletSpectrum: BULLET_SPECTRUM, parallaxLayers: PARALLAX_LAYERS, shipPalettes: SHIP_PALETTES,
  get performance() { return { ...perf, interpolation: renderAlpha, fixedStep: STEP }; },
  // Benchmarks pin the backing resolution so A/B runs draw the same surface.
  get adaptiveResolution() { return adaptiveResolution; },
  set adaptiveResolution(value) { adaptiveResolution = !!value; },
  get renderer() { return { backend: ctx === gpu ? 'webgl2' : 'canvas2d', ...(gpu?.stats || {}) }; },
  launch, selectWorld, selectWeapon, pause, spriteStatus, buyGear, buySupply,
  step(seconds, controls = []) { for (let i = 0; i < Math.ceil(seconds * 60); i++) { if (state && scene === 'playing') { previousScroll = state.scroll; update(state, STEP, controls, environmentHit); processEvents(); } } accumulator = 0; renderAlpha = 1; renderDirty = true; refreshHUD(); requestFrame(); },
};
document.body.dataset.ready = 'true';
$('menu-screen').inert = false;
$('startup-status').hidden = true;
requestFrame();
