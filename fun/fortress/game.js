import { AMMO, DIFFICULTIES, LAYOUT_VERSION, WORLD, FortressSimulation } from './simulation.js';
import { FORTRESS_STYLES } from './architecture.js';
import { createRenderer } from './renderer.js';
import { createView } from './view.js';
import { createAudio } from './audio.js';
import { createMusic } from './music.js';
import { createPace } from './pace.js';
import { prepareAssets } from './assets.js';
import { FOES, SIEGES, ammoOf, cleanProgress, isOpen, nextSiege, oathKept, oathText, recordWin, siegeRules, starsFor } from './campaign.js';
import { advance, cleanRaid, offer, raidOrders, spoilsOf, startRaid, take } from './raid.js';
import { cleanFeats, createTally } from './feats.js';
import { createReport, createWarMap, starRow } from './war-map.js';
import { whenSpritesReady } from './sprites.js';

const $ = (id) => document.getElementById(id);
const descriptions = [
  'A light, inexpensive stone for taking out a support.',
  'A heavy stone for shoving piers and toppling towers.',
  'A compact blast for breaking clustered supports.',
  'A wide blast that can excavate the ground beneath a tower.',
  'A magical burst that sets timber and exposed powder stores alight.',
  'A slow, heavy charge. Your next battlefield click detonates it. An orc can set it off in flight.',
  'Your next battlefield click starts an implosion, followed by a magical blast 20% stronger and wider than the Siege bomb’s.',
  'A net of seven stones. Your next battlefield click cuts it open in flight, and they fan out.',
  'Freezes everything it reaches. Frozen walls shatter at a touch, guards stand still, and wards break.',
];
const rollSeed = () => crypto.getRandomValues(new Uint32Array(1))[0] || 1;
const validSize = (value) => DIFFICULTIES.some(({ id }) => id === value);
function readFortress() {
  const [id, ...parts] = location.hash.slice(1).split('/');
  if (id === 'march' || !id) {
    const siege = SIEGES[parts[0] - 1];
    return ordersFor(siege && isOpen(progress, siege.number) ? siege : nextSiege(progress));
  }
  if (id === 'raid') return raidOrders(raidRun());
  const size = validSize(id) ? id : null;
  const parseSeed = (word) => {
    const n = /^[0-9a-z]{1,7}$/.test(word ?? '') ? parseInt(word, 36) : 0;
    return n > 0 && n <= 0xffffffff ? n : 0;
  };
  if (size && parseSeed(parts[0])) {
    if (parts.length === 1) return { size, seed: parseSeed(parts[0]), version: 1 };
    if (/^v[234]$/.test(parts[1]) &&
        (parts.length === 2 || parts.length === 3 && FORTRESS_STYLES.includes(parts[2]))) {
      return { size, seed: parseSeed(parts[0]), version: Number(parts[1].slice(1)), style: parts[2] };
    }
  }
  // Earlier prototype links carried five seeds. Use the seed of the selected fort.
  if (/^[1-5]$/.test(id) && parts.length === 5 && parseSeed(parts[+id - 1])) {
    return { size: ['small', 'medium', 'medium', 'large', 'large'][+id - 1], seed: parseSeed(parts[+id - 1]), version: 1 };
  }
  const preferred = stored('size', 'small');
  return { size: validSize(preferred) ? preferred : 'small', seed: rollSeed(), version: LAYOUT_VERSION };
}
const progress = cleanProgress(stored('march', null));
// A campaign siege is an ordinary fort with a fixed seed, plus its own rules.
const ordersFor = (siege) => ({ size: siege.size, seed: siege.seed, version: 4, style: siege.style, siege: siegeRules(siege, progress) });
const raid = cleanRaid(stored('raid', null));
function raidRun() {
  if (!raid.run) saveRaid(startRaid(rollSeed()));
  return raid.run;
}
function saveRaid(run) {
  raid.run = run;
  store('raid', raid);
}
const initial = readFortress();
let sim = new FortressSimulation(initial.size, initial.seed, initial.version, initial.style, initial.siege);
const feats = cleanFeats(stored('feats', null));
let tally = createTally(sim, progress);
const marching = () => SIEGES[sim.siege.march - 1];
const camera = createView($('battlefield'), $('panorama'), $('scenery'), $('hud'));
const renderer = createRenderer($('battlefield'));
const audio = createAudio();
const music = createMusic($('soundtrack'));
const pace = createPace();
let landscapes;
let ready = false;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const overlay = $('overlay'), warMap = $('war-map'), result = $('result');
const covered = () => overlay.open || warMap.open || result.open || nextFort?.requested;
// Set while the last siege plays again.
let replay = null;
const angles = $('angle');
const powers = $('power');
const settings = { ammo: AMMO[0].id, angle: +angles.value, power: +powers.value };
const icon = (name) => '<svg class="icon" aria-hidden="true"><use href="#icon-' + name + '"/></svg>';

function stored(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem('fortress.v1.' + key)) ?? fallback;
  } catch {
    return fallback;
  }
}
function store(key, value) {
  try {
    localStorage.setItem('fortress.v1.' + key, JSON.stringify(value));
  } catch {
    /* Private browsing can block storage. */
  }
}

function fortressKey(separator) {
  if (marching()) return 'march' + separator + marching().number;
  if (sim.siege.raid) return 'raid';
  const parts = [sim.difficulty, sim.seed.toString(36)];
  if (sim.level.version > 1) parts.push('v' + sim.level.version);
  if (sim.styleChoice !== 'random') parts.push(sim.styleChoice);
  return parts.join(separator);
}
// A seed from the earlier tower-chain generator represented a different battlefield.
const scoreTable = 'keep-siege-bests';
const savedBests = stored(scoreTable, {});
const bests = Object.fromEntries(
  Object.entries(savedBests && typeof savedBests === 'object' ? savedBests : {})
    .filter(
      ([key, value]) => /^(small|medium|large)\.[0-9a-z]{1,7}(\.v[234](\.[a-z-]+)?)?$/.test(key) &&
        Number.isInteger(value) && value > 0,
    )
    .slice(-200),
);
let soundOn = stored('sound', true) === true;
let clock = 0;
let previousFrame = null;
let victoryRecorded = false;
let lastStats = '';
let slowUntil = 0;
let windBand = 0;
let lastAnnouncedOrcs = sim.stats.orcsRemaining;
let inputMode = matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse';
const ammoButtons = [];
const czechAmmoKeys = ['+', 'ě', 'š', 'č', 'ř', 'ž', 'ý', 'á', 'í'];

function selectAmmo(index) {
  settings.ammo = AMMO[index].id;
  ammoButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(index === i)));
  if (ready) syncHud();
}
for (const [i, ammo] of AMMO.entries()) {
  const button = document.createElement('button');
  button.className = 'ammo';
  button.title = descriptions[i] + ' Reloads in ' + ammo.reload + ' seconds.';
  button.setAttribute('aria-label', ammo.name + ', ' + ammo.cost + ' gold');
  button.innerHTML =
    '<span class="shortcut" aria-hidden="true">' +
    (i + 1) +
    '</span>' +
    '<img class="ammo-art" src="./assets/ammo-' +
    ammo.id +
    '.webp" alt="">' +
    '<span class="ammo-name">' +
    ammo.name +
    '</span><span class="cost"><i class="coin" aria-hidden="true"></i>' +
    ammo.cost +
    '</span>';
  button.addEventListener('click', (event) => {
    selectAmmo(i);
    if (event.detail) $('battlefield').focus({ preventScroll: true });
  });
  $('ammunition').appendChild(button);
  ammoButtons.push(button);
}
selectAmmo(0);

function updateSliders() {
  for (const input of [angles, powers]) {
    const suffix = input === angles ? '°' : '%';
    settings[input.id] = +input.value;
    $(input.id + '-value').value = Math.round(input.value) + suffix;
    input.setAttribute('aria-valuetext', Math.round(input.value) + (input === angles ? ' degrees' : ' percent'));
    input.style.setProperty('--value', (100 * (input.value - input.min)) / (input.max - input.min) + '%');
  }
}
for (const input of [angles, powers]) input.addEventListener('input', () => {
  clearPointerAim();
  updateSliders();
});
updateSliders();

function updateSound() {
  audio.setEnabled(soundOn);
  music.enable(soundOn);
  const button = $('sound-button');
  button.querySelector('use').setAttribute('href', soundOn ? '#icon-sound' : '#icon-mute');
  button.title = soundOn ? 'Mute sound' : 'Enable sound';
  button.querySelector('span').textContent = button.title;
  button.setAttribute('aria-label', button.title);
  button.setAttribute('aria-pressed', String(soundOn));
}
updateSound();
$('sound-button').addEventListener('click', () => {
  soundOn = !soundOn;
  updateSound();
  if (soundOn) {
    audio.unlock();
    music.activate();
  }
  store('sound', soundOn);
});

function track(event, extra) {
  window.protocodusAnalytics?.track(event, {
    game_name: 'fortress',
    game_mode: marching() ? 'campaign' : sim.siege.raid ? 'raid'
      : sim.difficulty === 'medium' && sim.seed === dailySeed() ? 'daily' : 'skirmish',
    ...((marching() || sim.siege.raid) && { level: sim.siege.march ?? sim.siege.raid }),
    difficulty: sim.difficulty,
    ...extra,
  });
}
function syncHud() {
  const s = sim.stats;
  const remote = sim.armedBomb();
  const key = `${s.orcsRemaining}/${s.destruction}/${s.spent}/${s.ready}/${s.cleared}/${remote?.material}/${sim.side}/${inputMode}/${s.chest}`;
  if (key === lastStats) return;
  lastStats = key;
  $('orcs').textContent = s.orcsRemaining + ' / ' + s.orcsTotal;
  $('destruction').textContent = s.destruction + '%';
  const siege = marching();
  const chest = s.chest + s.spent, limited = chest !== Infinity;
  $('spent').textContent = limited ? s.spent + ' / ' + chest : String(s.spent);
  const gold = $('gold-stat');
  gold.style.setProperty('--par-used', Math.min(1, s.spent / (limited ? chest : sim.level.par)));
  gold.toggleAttribute('data-over', !limited && s.spent > sim.level.par);
  gold.toggleAttribute('data-low', limited && s.chest < chest / 4);
  if (siege && !s.cleared) {
    const stars = starsFor(siege, s.spent);
    $('objective').innerHTML = starRow(stars) + (stars > 1 ? ' up to ' + siege.stars[stars - 1] + ' gold' : ' for a win');
  }
  ammoButtons.forEach((button, i) => button.toggleAttribute('data-dear', !sim.affords(AMMO[i])));
  const state = $('state');
  const touch = inputMode === 'touch', keyboard = inputMode === 'keyboard';
  $('aim-hint').dataset.mode = inputMode;
  const action = !s.ready ? 'Reloading' : keyboard ? 'Space to fire' : touch ? 'Tap to fire' : 'Click to fire';
  const verb = remote?.implosionRadius ? 'implode' : remote?.scatter ? 'scatter' : 'detonate';
  const detonate = (touch ? 'Tap to ' : 'Click to ') + verb;
  $('aim-hint').textContent = keyboard
    ? (sim.side === 'left' ? 'Left crew' : 'Right crew') + ' · ← → Power · ↑ ↓ Angle · ' + (remote ? 'Space to ' + verb : action)
    : remote ? detonate : action;
  state.toggleAttribute('data-busy', !s.ready && !remote);
  state.toggleAttribute('data-won', s.orcsRemaining === 0);
  state.querySelector('span').textContent =
    remote ? (keyboard ? 'Space to ' : touch ? 'Tap field to ' : 'Click field to ') + verb
      : s.ready ? 'Ready to fire' : 'Reloading';
  const fireButton = $('fire-button');
  fireButton.disabled = !s.ready && !remote;
  fireButton.querySelector('span').textContent = remote ? (remote.implosionRadius ? 'Activate implosion' : remote.scatter ? 'Cut the net' : 'Detonate bomb')
    : s.ready ? 'Fire catapult' : 'Reloading';
  if (s.orcsRemaining !== lastAnnouncedOrcs) {
    $('announcement').textContent = s.orcsRemaining + ' orcs left. ' + s.destruction + '% of the fort destroyed.';
    lastAnnouncedOrcs = s.orcsRemaining;
  }
}

function primaryFire() {
  if (!ready || covered() || replay) return;
  if (sim.detonateRemote()) {
    syncHud();
    return;
  }
  if (heldPointer) aimThrough(heldPointer.x, heldPointer.y, true);
  if (!sim.fire(settings.ammo, settings.angle, settings.power)) {
    if (sim.stats.ready) $('announcement').textContent = 'The chest cannot pay for that shot.';
    return;
  }
  $('siege-banner').hidden = true;
  if (sim.armedBomb()) clearPointerAim();
  audio.unlock();
  if (soundOn) music.activate();
  if (sim.shots === 1) track('game_start', { action: 'fire' });
  syncHud();
}
$('fire-button').addEventListener('click', primaryFire);

function chooseSide(side) {
  if (!sim.selectSide(side)) return false;
  showCrew();
  return true;
}
function showCrew() {
  camera.selectCrew(sim.release.x);
  field.dataset.side = sim.side;
  windBand = 0;
  updateWind(sim.wind);
  syncHud();
}
let heldPointer, lastAim, pressedCharge;
function clearPointerAim() {
  heldPointer = lastAim = undefined;
  settings.aimTargetX = undefined;
}
function aimThrough(clientX, clientY, firing = false) {
  const windTick = sim.level.gust ? (firing ? sim.weatherTick : sim.weatherTick - sim.weatherTick % 6) : 0;
  const { x, y } = camera.target(clientX, clientY);
  if (lastAim && lastAim.x === x && lastAim.y === y && lastAim.windTick === windTick &&
      lastAim.ammo === settings.ammo && lastAim.side === sim.side && lastAim.world === sim) return;
  lastAim = { x, y, windTick, ammo: settings.ammo, side: sim.side, world: sim };
  const { angle, power } = sim.aimForPoint(settings.ammo, x, y);
  camera.focusAt(x);
  settings.aimTargetX = x;
  if (angle !== settings.angle || power !== settings.power) {
    angles.value = angle;
    powers.value = power;
    updateSliders();
  }
}
function aimAt(event) {
  if (!ready || covered() || replay || sim.armedBomb()) return;
  const fieldBounds = field.getBoundingClientRect();
  const side = event.clientX < fieldBounds.left + fieldBounds.width / 2 ? 'left' : 'right';
  const newCrew = chooseSide(side);
  // Entering the field and changing crews give immediate feedback. During
  // motion the frame loop solves the latest pointer sample once for display.
  if (!heldPointer || newCrew || event.type === 'click') aimThrough(event.clientX, event.clientY, event.type === 'click');
  if (event.pointerType !== 'touch') heldPointer = { x: event.clientX, y: event.clientY };
}
function finishHoverAim() {
  if (heldPointer) aimThrough(heldPointer.x, heldPointer.y);
  heldPointer = undefined;
}
const field = $('battlefield');
let mouseX, mouseY;
function useInput(mode) {
  if (mode === 'keyboard') {
    finishHoverAim();
    clearPointerAim();
  }
  if (inputMode === mode) return;
  inputMode = mode;
  if (ready) syncHud();
}
document.addEventListener('pointerdown', (event) => useInput(event.pointerType === 'touch' ? 'touch' : 'mouse'));
document.addEventListener('pointermove', (event) => {
  if (event.pointerType === 'touch') return;
  if (event.clientX === mouseX && event.clientY === mouseY) return;
  // A touchscreen can report a resting cursor once when the page lays out.
  const resting = mouseX === undefined && inputMode === 'touch';
  mouseX = event.clientX;
  mouseY = event.clientY;
  if (resting) return;
  useInput('mouse');
  if (event.target === field && !event.buttons) aimAt(event);
});
field.addEventListener('pointerleave', finishHoverAim);
field.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  heldPointer = undefined;
  pressedCharge = sim.armedBomb();
});
field.addEventListener('pointercancel', () => { pressedCharge = undefined; });
field.addEventListener('click', (event) => {
  const charge = pressedCharge;
  pressedCharge = undefined;
  if (event.button !== 0 || camera.dragged() || !ready || covered() || replay) return;
  // A defender can set off the charge between pointerdown and release.
  if (charge && charge !== sim.armedBomb()) return;
  aimAt(event);
  primaryFire();
});

let nextFort = null;
let idleTicket = 0;
const main = document.querySelector('main');
const idle = window.requestIdleCallback?.bind(window) ||
  ((work) => setTimeout(() => work({ timeRemaining: () => 3, didTimeout: false }), 0));
const cancelIdle = window.cancelIdleCallback?.bind(window) || clearTimeout;

function reserve(orders) {
  if (idleTicket) cancelIdle(idleTicket);
  idleTicket = 0;
  const { size, seed, version, style, siege } = orders;
  nextFort = { orders, steps: FortressSimulation.prepareLevel(size, seed, version, style, siege),
    world: null, requested: false };
}

function updateWind(wind) {
  const speed = Math.abs(wind);
  const band = (wind < 0 ? -1 : 1) * (speed < 14 ? 1 : speed < 20 ? 2 : speed < 39 ? 3 : 4);
  if (band === windBand) return;
  windBand = band;
  const strength = ['Light', 'Moderate', 'Strong', 'Gale'][Math.abs(band) - 1];
  const headwind = sim.side === 'left' ? band < 0 : band > 0;
  const windText = strength + (headwind ? ' headwind' : ' tailwind');
  $('wind-label').textContent = (band < 0 ? '← ' : '→ ') + windText;
  $('wind-label').title = windText + (band < 0 ? ' blowing left' : ' blowing right');
}

function enterFortress(world, recording) {
  clearPointerAim();
  pressedCharge = undefined;
  sim = world;
  tally = createTally(sim, progress);
  field.dataset.side = sim.side;
  windBand = 0;
  const { difficulty: size, seed } = sim;
  const siege = marching();
  renderer.reset();
  const level = sim.level;
  $('fort-size').value = size;
  $('fort-style').value = sim.styleChoice;
  const sizeName = DIFFICULTIES.find((item) => item.id === size).name;
  const architecture = level.sections[0].style;
  const layoutName = architecture === 'keep' ? 'fortress' : architecture.replaceAll('-', ' ');
  $('phase-label').textContent = level.phase;
  const weather = level.weather || 'clear';
  $('weather-label').textContent = weather;
  document.body.dataset.weather = weather;
  updateWind(sim.wind ?? level.wind ?? 0);
  const best = bests[fortressKey('.')];
  $('objective').hidden = false;
  $('objective').textContent = best ? 'Best siege · ' + best + ' gold' : 'Par · ' + level.par + ' gold';
  const { raid: fort } = sim.siege;
  if (fort) $('objective').textContent = raid.best ? 'Your record · fort ' + raid.best : 'Your first raid';
  $('gold-stat').title = siege || fort ? 'Gold spent, and gold in the war chest' : 'Par for this fortress: ' + level.par + ' gold';
  document.body.dataset.mode = siege ? 'march' : fort ? 'raid' : 'free';
  $('march-title').hidden = !siege && !fort;
  $('march-title').textContent = siege ? siege.number + ' · ' + siege.name : 'Raid · fort ' + fort;
  const today = size === 'medium' && seed === dailySeed();
  replay = null;
  $('siege-banner').hidden = true;
  if (recording) startReplay(recording);
  else showBanner(siege ? { kicker: 'Siege ' + siege.number, title: siege.name, text: siege.brief, oath: progress.oaths[siege.number] ? '' : oathText(siege), foe: siege.newFoe, shots: siege.number > 1 ? siege.newAmmo : [] }
    : fort ? { kicker: 'The Long Raid', title: 'Fort ' + fort, text: `${sim.chest} gold in the chest. What you save, you keep.`, shots: [] }
    : { kicker: today ? 'Siege of the day' : 'Free siege', title: sizeName + ' ' + layoutName, text: 'Par is ' + level.par + ' gold.', shots: [] });
  ammoButtons.forEach((button, i) => { button.hidden = Boolean(siege) && !siege.ammo.includes(AMMO[i].id); });
  document.body.dataset.phase = level.phase;
  camera.frame(level.phase, seed, landscapes.get(sim.themeIndex), level.sections);
  if (replay) camera.closeUp(true);
  renderer.prepare(sim, landscapes.get(sim.themeIndex));
  const composition = level.materialProfile === 'mixed' ? 'mixed materials' : 'mostly ' + level.materialProfile;
  $('construction').hidden = !level.materialProfile;
  $('construction-material').textContent = level.materialProfile ? composition[0].toUpperCase() + composition.slice(1) : '';
  $('announcement').textContent = sizeName + ' ' + layoutName + (level.materialProfile ? ', ' + composition : '') +
    ', ' + weather + ' at ' + level.phase + '. ' + sim.stats.orcsTotal + ' orcs.';
  lastAnnouncedOrcs = sim.stats.orcsRemaining;
  lastStats = '';
  clock = 0;
  victoryRecorded = false;
  slowUntil = 0;
  $('victory-report').hidden = true;
  $('mission').hidden = false;
  angles.value = level.aim?.angle ?? 38;
  powers.value = level.aim?.power ?? 75;
  updateSliders();
  selectAmmo(0);
  syncHud();
  $('end-replay').hidden = !replay;
  const hash = '#' + fortressKey('/');
  if (hash !== location.hash) history.replaceState(null, '', hash);
  main.removeAttribute('aria-busy');
  reserve(siege ? ordersFor(SIEGES[siege.number] ?? siege)
    : { size, seed: rollSeed(), version: LAYOUT_VERSION, style: sim.styleChoice });
}

function showBanner({ kicker, title, text, oath, foe, shots }) {
  const banner = $('siege-banner');
  banner.innerHTML = `<p class="kicker">${kicker}</p><h2>${title}</h2><p>${text}</p>` +
    (oath ? `<p class="oath">${icon('seal')}Oath: ${oath}.</p>` : '') +
    (foe ? `<p class="lesson"><img src="${map.portrait(foe)}" alt=""><span><b>${FOES[foe].name}.</b> ${FOES[foe].tip}</span></p>` : '') +
    shots.map((id) => `<p class="lesson"><img src="./assets/ammo-${id}.webp" alt=""><span><b>${ammoOf(id).name}.</b> ${descriptions[AMMO.indexOf(ammoOf(id))]}</span></p>`).join('');
  // Restart the fade when one siege follows another.
  banner.hidden = true;
  void banner.offsetWidth;
  banner.hidden = false;
}

function prepareNextFort() {
  const job = nextFort;
  if (!job || job.world || idleTicket || document.hidden || battleInProgress()) return;
  idleTicket = idle((deadline) => {
    idleTicket = 0;
    if (nextFort !== job || job.world || document.hidden || battleInProgress()) return;
    const budget = deadline.timeRemaining() - 1;
    if (budget >= 1) raise(job, Math.min(budget, 2.5));
  }, { timeout: 100 });
}

// Works on a fort for some milliseconds.
function raise(job, budget) {
  const end = performance.now() + budget;
  do {
    const step = job.steps.next();
    if (step.done) {
      job.steps = null;
      job.world = step.value;
      return;
    }
  } while (performance.now() < end);
}

function battleInProgress() {
  // A speculative fort uses spare time before firing or once the rubble sleeps.
  return replay || (sim.shots > 0 && !sim.resting && !covered());
}

// The realm's painting may still be on its way when its fort is ready.
async function openFort(job) {
  await landscapes.load(job.world.themeIndex);
  if (nextFort === job && job.fromHash === location.hash) enterFortress(job.world, job.recording);
}

function requestFortress({ size, seed, version = LAYOUT_VERSION, style = 'random', siege, recording }) {
  const orders = { size, seed, version, style, siege };
  if (JSON.stringify(nextFort?.orders) !== JSON.stringify(orders)) reserve(orders);
  nextFort.requested = true;
  nextFort.recording = recording;
  nextFort.fromHash = location.hash;
  main.setAttribute('aria-busy', 'true');
  for (const dialog of [overlay, warMap, result]) if (dialog.open) dialog.close();
  if (nextFort.world) openFort(nextFort);
}
function newFortress(size, style = $('fort-style').value) {
  store('size', size);
  const spare = nextFort?.orders;
  const seed = spare && !spare.siege && spare.size === size && spare.style === style && !nextFort.requested ? spare.seed : rollSeed();
  requestFortress({ size, seed, style });
}
const march = (siege) => requestFortress(ordersFor(siege));
// Everybody meets the same fort on the same date.
function dailySeed(date = new Date()) {
  return Math.imul(date.getFullYear() * 372 + date.getMonth() * 31 + date.getDate(), 0x9e3779b1) >>> 0;
}
const map = createWarMap({
  progress,
  save: () => store('march', progress),
  dailyBest: () => bests['medium.' + dailySeed().toString(36) + '.v' + LAYOUT_VERSION],
  onMarch: march,
  onFree: () => newFortress(validSize(stored('size', 'small')) ? stored('size', 'small') : 'small', 'random'),
  raid,
  feats,
  onRaid: () => requestFortress(raidOrders(raidRun())),
  onDaily: () => requestFortress({ size: 'medium', seed: dailySeed() }),
});
const report = createReport({
  onNext: () => march(SIEGES[marching().number]),
  onRetry: restartFortress,
  onMap: openMap,
  onReplay: () => watchReplay(result),
  onBoon: (id) => {
    saveRaid(take(raid.run, id));
    requestFortress(raidOrders(raid.run));
  },
});
function openMap() {
  setGameMenu(false);
  map.open(marching());
  syncMusicPause();
}
$('map-button').addEventListener('click', openMap);
warMap.addEventListener('close', syncMusicPause);
for (const style of FORTRESS_STYLES) {
  const name = (style[0].toUpperCase() + style.slice(1)).replaceAll('-', ' ');
  $('fort-style').add(new Option(name, style));
}
$('fort-size').addEventListener('change', (event) => newFortress(event.target.value));
$('fort-style').addEventListener('change', () => newFortress($('fort-size').value));
function restartFortress() {
  if (marching()) march(marching());
  else if (sim.siege.raid) requestFortress(raidOrders(raidRun()));
  else requestFortress({ size: sim.difficulty, seed: sim.seed, version: sim.level.version, style: sim.styleChoice });
}
$('restart-button').addEventListener('click', restartFortress);

// `dialog` is where the siege was reported, or null for the strip under the title.
function watchReplay(dialog) {
  requestFortress({ size: sim.difficulty, seed: sim.seed, version: sim.level.version, style: sim.styleChoice, siege: sim.siege, recording: { orders: sim.orders, dialog } });
}
function startReplay({ orders, dialog }) {
  replay = { dialog, slowUntil: 0 };
  sim.replay(orders);
  // Whoever watched the weather for a minute before the first shot need not do it twice.
  while (!sim.shots && orders[0].at - sim.weatherTick > 90) sim.update(0.1);
}
// Orders come thick and fast: a crew's pause for thought is run through, and
// a blow that fells several orcs is worth a slower look.
function replayPace(events, now) {
  if (events.some((e) => e.type === 'feat' && e.feat === 'streak' && e.count >= 3)) replay.slowUntil = now + 700;
  if (now < replay.slowUntil) return 0.35;
  const next = sim.script[0];
  const quiet = !sim.projectiles.size && !sim.implosions.length && sim.time - sim.lastFaint > 1.5;
  return next && quiet && next.at - sim.weatherTick > 60 ? 5 : 1;
}
function endReplay() {
  const { dialog } = replay;
  replay = null;
  sim.script = null;
  victoryRecorded = true;
  camera.closeUp(false);
  $('end-replay').hidden = true;
  if (dialog) dialog.showModal();
  else {
    $('mission').hidden = true;
    $('victory-report').hidden = false;
    camera.invalidate();
  }
  lastStats = '';
  syncHud();
}
$('end-replay').addEventListener('click', endReplay);
$('victory-replay').addEventListener('click', () => watchReplay(null));
$('new-button').addEventListener('click', () => newFortress($('fort-size').value));
$('fold-controls').addEventListener('click', () => {
  const folded = !$('siege-console').hidden;
  $('siege-console').hidden = folded;
  const button = $('fold-controls');
  button.setAttribute('aria-expanded', String(!folded));
  button.title = folded ? 'Show siege controls' : 'Hide siege controls';
  button.setAttribute('aria-label', button.title);
  camera.invalidate();
});

const gameToggle = $('game-toggle'), gameOptions = $('game-options');
function setGameMenu(open) {
  gameOptions.hidden = !open;
  gameToggle.setAttribute('aria-expanded', String(open));
}
gameToggle.addEventListener('click', () => setGameMenu(gameOptions.hidden));
document.addEventListener('pointerdown', (event) => {
  if (!gameOptions.hidden && !event.target.closest('.game-disclosure')) setGameMenu(false);
});
document.addEventListener('focusin', (event) => {
  if (!gameOptions.hidden && !event.target.closest('.game-disclosure')) setGameMenu(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !gameOptions.hidden && !covered()) {
    setGameMenu(false);
    gameToggle.focus();
  }
});

function syncMusicPause() {
  music.pause(document.hidden || overlay.open);
  if (document.hidden || overlay.open || warMap.open) audio.pauseWeather();
}
overlay.addEventListener('close', syncMusicPause);
$('close-dialog').addEventListener('click', () => overlay.close());
overlay.addEventListener('click', (event) => {
  if (event.target !== overlay) return;
  const b = overlay.getBoundingClientRect();
  if (event.clientX < b.left || event.clientY < b.top || event.clientX > b.right || event.clientY > b.bottom)
    overlay.close();
});
function showHelp() {
  if (!gameOptions.hidden) {
    setGameMenu(false);
    gameToggle.focus();
  }
  const lesson = (image, name, text) => `<li><img src="${image}" alt=""><span><b>${name}</b>${text}</span></li>`;
  $('dialog-body').innerHTML = `
    <div class="modal-kicker">${icon('help')}Field guide</div><h2 id="dialog-title">How to play</h2>
    <p>Defeat every orc for the least gold. Your score locks when the last orc falls.</p>
    <h3>Aim and fire</h3>
    <ul class="rules">
      <li>Point at a target to send the dotted arc through it, then click to fire. On a touchscreen, one tap does both.</li>
      <li>The left half of the field aims the left catapult, the right half the right one. Each crew reloads on its own.</li>
      <li>Zoom and drag to inspect the keep. On a touchscreen, pinch to zoom.</li>
    </ul>
    <dl class="keys">
      <div><dt><kbd>A</kbd> <kbd>D</kbd></dt><dd>Choose a crew</dd></div>
      <div><dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>Power</dd></div>
      <div><dt><kbd>↑</kbd> <kbd>↓</kbd></dt><dd>Angle</dd></div>
      <div><dt><kbd>Space</kbd></dt><dd>Fire, or set off a bomb</dd></div>
      <div><dt><kbd>1</kbd> to <kbd>9</kbd></dt><dd>Choose a shot</dd></div>
    </dl>
    <h3>The shots</h3>
    <ul class="lessons">${AMMO.map(({ id, name, cost }, i) => lesson(`./assets/ammo-${id}.webp`, `${name} <em>${cost} gold</em>`, descriptions[i])).join('')}</ul>
    <h3>The garrison</h3>
    <ul class="lessons">${Object.entries(FOES).map(([role, { name, tip }]) => lesson(map.portrait(role), name, tip)).join('')}</ul>
    <h3>Good to know</h3>
    <ul class="rules">
      <li>Guards with crossbows shoot back. A bolt can knock a stone off course, split it, or set off a charge early.</li>
      <li>A strongbox hidden in the rooms gives back 20 gold when it breaks.</li>
      <li>With half of the fort broken, the last few orcs soon hang out a white flag, unless a Warlord still stands.</li>
      <li>Burning timber weakens and can ignite powder barrels. Rain puts out exposed fires, but a roof shelters them.</li>
      <li>A grazing stone skips off steel and loses speed against timber. Glass shatters around the strike, and overloaded steel bends.</li>
      <li>Check the wind before a high shot. Strong gusts can push a cracked support over.</li>
      ${sim.level.materialProfile ? '<li>Beams hold best where they meet posts squarely. Breaking or burning the post frees the beam.</li>' : ''}
    </ul>
    <h3>Ways to play</h3>
    <ul class="rules">
      <li><b>The Iron March</b> is a campaign of 25 sieges. Spend little to win stars, and trade them for upgrades in the workshop. Each siege also has an oath, an extra goal that earns a seal on the map.</li>
      <li><b>The Long Raid</b> is one chest against fort after fort. Gold and damage carry over, and every win brings a boon.</li>
    </ul>
    <button class="primary-button" data-dismiss>Back to the siege</button>`;
  overlay.showModal();
  syncMusicPause();
  overlay.querySelector('[data-dismiss]').addEventListener('click', () => overlay.close());
}
$('help-button').addEventListener('click', showHelp);
$('victory-new').addEventListener('click', () => newFortress(sim.difficulty));
$('victory-retry').addEventListener('click', restartFortress);
$('victory-share').addEventListener('click', async () => {
  const dare = `I took this fort for ${sim.winningCost} gold. Can you do it for less? ${location.href}`;
  const copied = await navigator.clipboard?.writeText(dare).then(() => true, () => false);
  $('victory-share').textContent = copied ? 'Copied' : 'Copy the address instead';
});
function showOutcome() {
  victoryRecorded = true;
  const won = !sim.lost;
  if (sim.siege.raid) showRaidReport();
  else if (sim.lost) {
    track('game_end', { result: 'loss', score: sim.spent, duration_seconds: Math.round(sim.time) });
    $('announcement').textContent = 'The siege is lost.';
    report.lost(sim.lost, marching());
  } else if (marching()) showSiegeReport(marching());
  else showReport();
  // The report has just counted the stars that some feats ask for.
  if (won) award(tally.update([], feats, true));
}
function award(met) {
  if (!met.length) return;
  feats.push(...met.map(({ id }) => id));
  store('feats', feats);
  const toast = $('feat-toast');
  toast.innerHTML = met.map(({ name, text }) => `<p>${icon('trophy')}<span><b>${name}</b> ${text}</span></p>`).join('');
  // A dialog covers the page, so the toast goes inside whichever one is open.
  (result.open ? result : document.body).append(toast);
  toast.hidden = false;
  toast.style.animation = 'none';
  void toast.offsetWidth;
  toast.style.animation = '';
  $('announcement').textContent = 'Feat: ' + met.map(({ name }) => name).join(', ');
}
function showRaidReport() {
  const { raid: fort } = sim.siege, won = !sim.lost;
  track('game_end', { result: won ? 'win' : 'loss', score: fort, duration_seconds: Math.round(sim.time) });
  if (!won) {
    $('announcement').textContent = 'The raid ends at fort ' + fort + '.';
    report.raidOver(sim.lost, fort, raid.best);
    raid.best = Math.max(raid.best, fort);
    saveRaid(null);
    return;
  }
  const { run } = raid, saved = sim.stats.chest, spoils = spoilsOf(run, sim.level.par);
  // The march to the next fort is saved at once; leaving now only forfeits the boon.
  saveRaid(advance(run, { chest: saved, spoils, engines: sim.engines }));
  $('announcement').textContent = 'Fort ' + fort + ' has fallen. Choose a boon.';
  report.raidWon(fort, { saved, spoils, run: raid.run, boons: offer(run) });
}
function showSiegeReport(siege) {
  const spent = sim.winningCost;
  const outcome = recordWin(progress, siege, spent, oathKept(siege, sim));
  store('march', progress);
  track('game_end', { result: 'win', score: spent, stars: outcome.stars, duration_seconds: Math.round(sim.time) });
  $('announcement').textContent = siege.name + ' has fallen. ' + outcome.stars + ' of 3 stars.';
  report.won(siege, { ...outcome, spent, best: progress.best[siege.number] });
}
function showReport() {
  const cost = sim.winningCost;
  const key = fortressKey('.');
  const record = !bests[key] || cost < bests[key];
  if (record) {
    bests[key] = cost;
    store(scoreTable, Object.fromEntries(Object.entries(bests).slice(-200)));
  }
  track('game_end', { result: 'win', score: cost, duration_seconds: Math.round(sim.time) });
  const title = 'Fortress has fallen';
  $('victory-share').textContent = 'Copy challenge';
  $('victory-title').textContent = title;
  $('victory-cost').textContent = cost + ' gold';
  $('victory-par').textContent = 'Par ' + sim.level.par;
  $('victory-best').textContent = record ? 'New best' : 'Best ' + bests[key];
  $('mission').hidden = true;
  $('victory-report').hidden = false;
  $('objective').hidden = true;
  $('objective').textContent = 'Best siege · ' + bests[key] + ' gold';
  $('announcement').textContent = title + '. Winning cost ' + cost + ' gold. You can keep firing.';
  camera.invalidate();
}
$('dismiss-victory').addEventListener('click', () => {
  $('objective').hidden = false;
  $('victory-report').hidden = true;
  $('mission').hidden = false;
  camera.invalidate();
  $('battlefield').focus({ preventScroll: true });
});

const fullscreen = $('fullscreen-button');
if (!document.fullscreenEnabled) fullscreen.hidden = true;
fullscreen.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    $('announcement').textContent = 'Fullscreen is unavailable in this browser.';
  }
});
document.addEventListener('fullscreenchange', () => {
  fullscreen.title = document.fullscreenElement ? 'Exit fullscreen' : 'Enter fullscreen';
  fullscreen.setAttribute('aria-label', fullscreen.title);
  fullscreen.querySelector('span').textContent = fullscreen.title;
});

document.addEventListener('keydown', (event) => {
  if (
    !ready ||
    covered() ||
    replay ||
    event.target.tagName === 'SELECT' ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey
  )
    return;
  if (event.key === '?') {
    showHelp();
    return;
  }
  if (event.code === 'KeyA' || event.code === 'KeyD') {
    event.preventDefault();
    useInput('keyboard');
    chooseSide(event.code === 'KeyA' ? 'left' : 'right');
    field.focus({ preventScroll: true });
    return;
  }
  const physicalAmmo = /^(?:Digit|Numpad)([1-9])$/.exec(event.code);
  let ammo = physicalAmmo ? +physicalAmmo[1] : 0;
  if (!ammo && /^[1-9]$/.test(event.key)) ammo = +event.key;
  // Some virtual keyboards omit a physical code. Czech top-row keys are unshifted.
  if (!ammo && (!event.code || event.code === 'Unidentified')) ammo = czechAmmoKeys.indexOf(event.key) + 1;
  if (ammo && ammo <= AMMO.length && !ammoButtons[ammo - 1].hidden) {
    event.preventDefault();
    useInput('keyboard');
    selectAmmo(ammo - 1);
    $('battlefield').focus({ preventScroll: true });
    return;
  }
  if (event.code === 'Space') {
    if (event.target.closest('button,a') && event.target !== $('fire-button')) return;
    event.preventDefault();
    useInput('keyboard');
    if (!event.repeat) primaryFire();
    return;
  }
  const arrows = {
    ArrowLeft: [powers, -1],
    ArrowRight: [powers, 1],
    ArrowDown: [angles, -1],
    ArrowUp: [angles, 1],
  };
  const instruction = arrows[event.key];
  if (!instruction) return;
  event.preventDefault();
  useInput('keyboard');
  const slider = event.target === angles || event.target === powers;
  const control = slider ? event.target : instruction[0];
  const delta = slider ? (['ArrowLeft', 'ArrowDown'].includes(event.key) ? -1 : 1) : instruction[1];
  if (!slider) field.focus({ preventScroll: true });
  control.value = +control.value + delta;
  updateSliders();
});

// A great collapse can cost a phone more time to work out than it lasts. The
// battle then slows down a little, instead of dropping to a few frames a second.
// Where the drawing takes longer still, the battle may use as much time again.
const SIM_BUDGET = 0.03;
let simCost = 0, simSpent = 0;
function advanceSim(seconds, frame) {
  const step = Math.min(seconds, Math.max(SIM_BUDGET, frame - simSpent) / simCost);
  const started = performance.now();
  sim.update(step);
  simSpent = (performance.now() - started) / 1000;
  if (step) simCost += (simSpent / step - simCost) * 0.2;
  return step;
}

// What a phone does in the hand, in milliseconds. Browsers without a motor lack vibrate.
const BUZZES = { launch: () => 12, explosion: ({ strength }) => 25 + 45 * strength, 'engine-hit': () => 60, 'engine-wreck': () => 180 };
function buzz(events) {
  let longest = 0;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const ms = BUZZES[e.type]?.(e) ?? 0;
    if (ms > longest) longest = ms;
  }
  if (longest) navigator.vibrate?.(longest);
}

function tick(now) {
  // First, so that one failed frame can never stop the game for good.
  requestAnimationFrame(tick);
  const elapsed = previousFrame === null ? 0 : (now - previousFrame) / 1000, dt = Math.min(0.1, elapsed);
  previousFrame = now;
  if (nextFort?.requested) {
    // Whoever waits for a fort has left the last battle, so the walls get the whole frame.
    if (!nextFort.world) {
      raise(nextFort, 24);
      if (nextFort.world) openFort(nextFort);
    }
    return;
  }
  // The battle goes on behind the report of a siege.
  if (!document.hidden && !overlay.open && !warMap.open) {
    const step = advanceSim(now < slowUntil ? dt * 0.22 : dt * (replay?.pace ?? 1), dt);
    clock += step;
    pace.measure(elapsed);
    if (sim.level.gust) updateWind(sim.wind);
    const events = sim.drainEvents();
    if (events.some(({ type }) => type === 'engine-wreck') || field.dataset.side !== sim.side) showCrew();
    const view = camera.update(sim, events, step, reduced.matches);
    if (heldPointer) aimThrough(heldPointer.x, heldPointer.y);
    audio.play(events, sim, view, clock);
    music.duck(events, dt);
    if (!replay && !reduced.matches) buzz(events);
    if (replay) replay.pace = replayPace(events, now);
    else award(tally.update(events, feats));
    renderer.draw(sim, {
      ...settings,
      aiming: !sim.armedBomb() && !replay,
      time: clock,
      sharpness: pace.sharpness,
      events,
      reducedMotion: reduced.matches,
      view,
      scenery: landscapes.get(sim.themeIndex),
    });
    syncHud();
    // Let the last blow land before the report covers it.
    if (!victoryRecorded && (sim.winningCost !== null || sim.lost)) {
      if (!slowUntil) slowUntil = now + (reduced.matches ? 0 : 1300);
      if (now >= slowUntil + 1700) replay ? endReplay() : showOutcome();
    }
  }
  prepareNextFort();
}
document.addEventListener('visibilitychange', () => {
  previousFrame = null;
  syncMusicPause();
});
window.addEventListener('hashchange', () => {
  if (!ready) return;
  requestFortress(readFortress());
});

let soundActivated = false;
function activateSound(event) {
  if (!ready || !soundOn || event.target.closest?.('#sound-button')) return;
  const activates = event.type === 'pointerup' ||
    (!event.ctrlKey && !event.metaKey && !event.altKey && (event.key?.length === 1 || event.key === 'Enter' || event.key === ' '));
  if (!activates) return;
  if (!audio.isRunning()) audio.unlock();
  if (!soundActivated) {
    soundActivated = true;
    music.activate();
  }
}
window.addEventListener('pointerup', activateSound);
window.addEventListener('keydown', activateSound);

async function boot() {
  const message = $('prep-message');
  const bar = $('prep-progress');
  const retry = $('prep-retry');
  retry.hidden = true;
  message.textContent = 'Preparing the battlefield…';
  try {
    landscapes = await prepareAssets(
      audio,
      music,
      camera,
      sim.themeIndex,
      async () => {
        // Pre-bake each lighting grade at the scales available through this camera.
        const longest = Math.max(innerWidth, innerHeight, screen.width, screen.height);
        const maxScale = (Math.min(3840, longest * (devicePixelRatio || 1)) * 2.5) / WORLD.width;
        const scales = [1, 1.65, 3].filter((threshold, index) => index === 0 || threshold <= maxScale);
        for (const phase of ['day', 'dawn', 'dusk', 'night']) {
          for (const scale of scales) await whenSpritesReady(phase, scale);
        }
      },
      (count, total) => {
        bar.value = count / total;
      },
    );
    const entry = location.hash && location.hash !== initialHash ? readFortress() : initial;
    if (entry !== initial) sim.loadLevel(entry.size, entry.seed, entry.version, entry.style ?? 'random', entry.siege);
    await landscapes.load(sim.themeIndex);
    enterFortress(sim);
    ready = true;
    document.querySelector('main').inert = false;
    document.querySelector('header').inert = false;
    $('preflight').hidden = true;
    requestAnimationFrame(tick);
  } catch {
    message.textContent = 'The battlefield could not be prepared.';
    retry.hidden = false;
    return;
  }
  // A first visit starts at the first siege. Later visits choose from the map.
  if (!initialHash && progress.stars[1]) openMap();
  await landscapes.loadRest();
  document.body.dataset.loaded = '';
}
const initialHash = location.hash;
$('prep-retry').addEventListener('click', () => location.reload());
boot();
