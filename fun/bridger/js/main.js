/* Bridger: build a bridge on the grid, then test it with the real
   simulation. Build mode edits a list of members; test mode runs a sim of a
   copy of it and colours every member by how close it is to breaking. */
import { randomSeed, hashSeed } from '../../shared/rng.js';
import { CELL, MATERIALS, VEHICLES, STEP, createSim, memberLength, key } from './physics.js';
import { memberProblem, pairKey, isAnchor, jointAllowed, attachmentPoints, along, onMember, roadDeck, startMembers, isOld, buildCost, DESIGN_NAMES } from './mission.js';
import { createView, draw, prepareView, stressColor, anchorHalfSize, jointRadius, beamWidth, projectTestBridge } from './render.js';
import { mirrorMember, mirrorPoint, moveJoint, designText, readDesign } from './edit.js';
import { openSurvey, hasSurvey, newRiverSeed, dailySeed, levelOf, reshape } from './survey.js';
import { isWorkshop, workshopSeed } from './workshop.js';
import { createPlanner } from './planner.js';
import { LEVELS, REGIONS, SOLID, starsFor } from './journey.js';
import { cleared, dailyStreak, nextLevel, progressOf, recordDaily, recordResult } from './progress.js';
import { award, medal } from './badges.js';
import { advice, nextBeam, stands } from './coach.js';
import { drawPostcard, savePostcard, takePicture } from './postcard.js';
import { createAtlas, starRow } from './atlas.js';
import { createSound } from './sound.js';
import { THEMES, THEME_IDS, buildScenery, prepareSceneryArt, banksFor } from './scenery.js';
import { preloadArt } from './art.js';
import { createCamera } from './camera.js';
import { BOLT_LIFE } from './weather.js';
import { createEffects } from './effects.js';
import { swayBodies } from './vehicles.js';
import { createCelebration, CELEBRATION_LENGTH, LAUNCH_LENGTH } from './celebration.js';

const $ = (selector) => document.querySelector(selector);
const canvas = $('#stage');
const ctx = canvas.getContext('2d');
const labelCanvas = $('[data-labels]');
const labelCtx = labelCanvas.getContext('2d');
const sound = createSound();
const toastEl = $('[data-toast]');
const status = $('[data-status]');
const help = $('[data-dialog="help"]');
const win = $('[data-dialog="win"]');
const map = $('[data-dialog="map"]');
const workshop = $('[data-dialog="plan"]'), planForm = $('[data-plan]');
const brief = $('[data-brief]');
const loadCard = $('[data-dialog="load"]');
const confirmDialog = $('[data-dialog="confirm"]');
const undoButton = $('[data-action="undo"]');
const testLabel = $('[data-test-label]');
const DIFFICULTIES = ['easy', 'medium', 'hard'];
const TOOLS = ['wood', 'steel', 'cable', 'stone', 'move', 'erase', 'piston'];
const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const read = (name) => { try { return localStorage.getItem(`bridger-${name}`); } catch { return null; } };
const store = (name, value) => { try { localStorage.setItem(`bridger-${name}`, value); } catch { /* private mode */ } };
const track = (event, fields = {}) => window.protocodusAnalytics?.track(event, {
  game_name: 'bridger', game_mode: mission?.level ? 'journey' : seed === dailySeed() ? 'daily' : 'mission', difficulty, level: mission?.vehicle, ...fields,
});

let difficulty = 'medium', seed = '', mission = null, view = null, parked = null, scenery = null;
let preparedSim = null, assetsPromise = null;
// Each river has its own world, picked from its seed; ?theme= previews one.
const requestedTheme = new URLSearchParams(location.search).get('theme');
const themeOverride = THEME_IDS.includes(requestedTheme) ? requestedTheme : null;
let theme = null, survey = null, pendingSurvey = null, busy = false;
let members = [], undoStack = [], redoStack = [], roadGaps = [], tool = 'wood', mirror = false;
let joints = [], sites = [];
let mode = 'build', sim = null, simClock = 0, resultShown = false, drawnBroken = new Set();
let celebration = null, vehicleGone = false;
let peaks = new Map(), weak = null, weakAt = 0, weakPulled = false, breakWord = 'Broke first', replay = null;
let recentSolutions = [], picture = null, opening = null;
let pointer = null, hover = null, drag = null, focus = null, cursor = null;
const camera = createCamera(), effects = createEffects();
let settleTimer = 0, pace = 1, slow = 0, shake = 0, bolt = null, lastBolt = 0;
let atlas = null, planner = null;
let toastTimer = 0, last = performance.now(), time = 0, frameId = null;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const peakKey = (m) => `${pairKey(m)}:${m.mat}`;

/* ---------- missions ---------- */

function prepareAssets() {
  if (!assetsPromise) {
    assetsPromise = Promise.all([
      preloadArt(Object.values(THEMES), share => { $('[data-loading-bar]').style.width = `${share * 100}%`; }).then(() => prepareSceneryArt(ctx)),
      sound.preload(),
      document.fonts.ready,
    ]).catch(error => {
      assetsPromise = null;
      throw error;
    });
  }
  return assetsPromise;
}

function fromHash() {
  const [river, design] = location.hash.slice(1).toLowerCase().split('~'), level = levelOf(river);
  if (level) return { difficulty: read('difficulty') || 'medium', seed: level.seed, design };
  const match = /^(easy|medium|hard)-((?:v[2345]-)?[a-z0-9]{3,16})$/.exec(river);
  return match ? { difficulty: match[1], seed: match[2], design } : null;
}

const hashOf = (difficulty, seed) => (levelOf(seed) ? `#${seed}` : `#${difficulty}-${seed}`);

async function load(nextDifficulty, nextSeed, pushRiver = false, design = '') {
  cancelDrag();
  if (sim) stopTest();
  if (confirmDialog.open) confirmDialog.close('cancel');
  pendingSurvey?.close();
  const previousMission = mission;
  const current = openSurvey(DIFFICULTIES.includes(nextDifficulty) ? nextDifficulty : 'medium', nextSeed);
  pendingSurvey = current;
  busy = true;
  $('[data-retry]').hidden = true;
  $('[data-loading-text]').textContent = 'Preparing Bridger';
  try {
    const [nextMission] = await Promise.all([current.mission(), prepareAssets()]);
    if (pendingSurvey !== current || !nextMission) return;
    clearTimeout(toastTimer);
    toastEl.classList.remove('on');
    const keepBridge = mission && nextSeed === seed;
    mission = nextMission;
    difficulty = current.difficulty;
    seed = nextSeed;
    recentSolutions = [];
    cursor = null;
    hint = hintDesigns = null;
    store('difficulty', difficulty);
    const { level } = mission;
    store('mode', level ? 'journey' : 'free');
    const hash = hashOf(difficulty, seed);
    if (location.hash !== hash) {
      if (pushRiver) history.pushState(null, '', hash);
      else history.replaceState(null, '', hash);
    }
    document.querySelectorAll('input[name="difficulty"]').forEach((r) => { r.checked = r.value === difficulty; });
    $('[data-seed]').textContent = seed;
    $('[data-vehicle-name]').textContent = VEHICLES[mission.vehicle].name;
    $('[data-river-width]').textContent = `${mission.right - mission.left} m river`;
    document.body.classList.toggle('journey', !!level);
    $('[data-improve]').textContent = level ? 'Improve it' : 'Make it cheaper';
    $('h1').textContent = level ? level.name : 'Bridger';
    const hazardNote = $('[data-hazard-note]');
    hazardNote.hidden = !mission.hazard;
    hazardNote.textContent = mission.hazard ? HAZARD_NOTES[mission.hazard.kind](mission.hazard) : '';
    for (const mat of ['wood', 'steel', 'cable', 'stone', 'piston']) $(`[data-tool="${mat}"]`).hidden = mission.materials ? !mission.materials.includes(mat) : mat === 'piston';
    if ($(`[data-tool="${tool}"]`).hidden) setTool('wood');
    const rule = mission.clearance;
    const note = $('[data-clearance-note]');
    note.hidden = !rule && !mission.lift;
    note.textContent = !rule ? 'A tall ship has to pass first.' : rule.kind === 'channel'
      ? 'Keep the marked channel clear for boats.'
      : `Build no higher than ${rule.y0 - mission.deck} m above the road.`;
    if (!keepBridge) {
      let saved = null;
      try { saved = JSON.parse(read(`bridge-${seed}`) || 'null'); } catch { /* broken save */ }
      const deck = roadDeck(mission);
      // Older saves always contained the original road. New saves also record gaps.
      const roads = new Set(deck.map(pairKey));
      const savedMembers = Array.isArray(saved) ? saved : saved?.members;
      members = Array.isArray(saved) || !Array.isArray(savedMembers) ? startMembers(mission) : [];
      for (const m of Array.isArray(savedMembers) ? savedMembers : []) {
        if (!m || !Object.hasOwn(MATERIALS, m.mat) ||
            ![m.a, m.b].every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) continue;
        if (m.mat === 'road' && !roads.has(pairKey(m))) continue;
        if (!memberProblem(mission, members, m)) members.push(m);
      }
      if (saved?.borrowed) borrowed.add(members);
      undoStack = [];
      redoStack = [];
      peaks = new Map();
    }
    const themeId = themeOverride || level?.theme || THEME_IDS[mission.theme] || THEME_IDS[hashSeed(`${seed}:world`) % THEME_IDS.length];
    theme = THEMES[themeId];
    document.body.dataset.theme = themeId;
    document.body.dataset.ui = theme.ui;
    stopTest();
    if (win.open) win.close();
    if (map.open) map.close();
    if (!keepBridge) showBrief(level);
    if (!keepBridge || !view) {
      scenery = buildScenery(mission);
      resize();
      $('[data-action="fit"]').hidden = true;
    } else framedMission = mission;
    updateBudget();
    paintFrame();
    survey?.close();
    survey = current;
    if (!document.body.classList.contains('ready') && !read('seen-help')) help.showModal();
    $('.hud').inert = false;
    document.body.classList.add('ready');
    if (design) showShared(design);
    say(`${VEHICLES[mission.vehicle].name} needs to cross a ${mission.right - mission.left} metre river. Budget ${money(mission.budget)}.${rule ? ` ${note.textContent}` : ''}`);
  } catch (error) {
    if (pendingSurvey !== current) return;
    current.close();
    if (survey && mission === previousMission) {
      history.replaceState(null, '', hashOf(difficulty, seed));
      document.querySelector(`input[name="difficulty"][value="${difficulty}"]`).checked = true;
      toast('This river could not be surveyed. Try New river.', true, 5000);
    } else {
      survey?.close();
      survey = mission = null;
      $('.hud').inert = true;
      document.body.classList.remove('ready');
      $('[data-loading-text]').textContent = 'Bridger couldn’t finish loading.';
      $('[data-retry]').hidden = false;
    }
    console.error(error);
  }
  pendingSurvey = null;
  busy = false;
}

/* The tip for a Journey level stays until the player starts to build. */
function showBrief(level) {
  brief.hidden = !level;
  if (!level) return;
  $('[data-brief-eyebrow]').textContent = `${REGIONS[level.region].name} · ${level.index + 1} of ${LEVELS.length}`;
  $('[data-brief-tip]').textContent = level.tip;
}

function coach(title, tip) {
  $('[data-brief-eyebrow]').textContent = title;
  $('[data-brief-tip]').textContent = tip;
  brief.hidden = false;
  toastEl.classList.remove('on');
}
/* After a collapse: why it happened, in the place where the tips are. */
function explain() {
  const offers = (mat) => !$(`[data-tool="${mat}"]`).hidden;
  if (weak && breakWord === 'Hit the ship') coach('Why it failed', 'The ship needs more room. The closer a piston pushes to the bank, the further it lifts the road.');
  else if (!built()) coach('Why it failed', 'The road cannot carry this much alone. Draw beams from the red bolts to support it.');
  else if (weak && breakWord === 'Broke first' && sim?.rocks.length && weakAt < sim.start) coach('Why it failed', 'A rock broke this beam. Use steel under the marks, or join more beams there to share the blow.');
  else if (weak && breakWord === 'Broke first') coach('Why it failed', advice(weak.mat, weakPulled, offers));
  else coach('Why it failed', 'Something stood in the way. Keep level beams at least 4 m above the road.');
}
/* One beam at a time, for a player who does not want the whole solution. */
function showHint() {
  hintDesigns ??= mission.pool ?? Array.from({ length: 4 }, () => survey.solution([]));
  hint = nextBeam(hintDesigns, members, mission.anchors);
  brief.hidden = true;
  if (hint) setTool(hint.mat);
  else toast('Every beam of a bridge that works is there. Press Go!, or remove the beams that do not belong.', false, 5200);
  updateGuide();
  requestFrame();
}

function showGoals(cost) {
  if (!mission.level) return;
  const { stars } = progressOf(seed), peak = Math.max(0, ...members.map((m) => peaks.get(peakKey(m)) ?? 0));
  const goals = [
    ['On budget', cost <= mission.budget],
    [`Under ${money(mission.thrift + 1)}`, cost <= mission.thrift],
    [`Strain up to ${SOLID * 100}%`, peak > 0 && peak <= SOLID],
  ];
  $('[data-goals]').innerHTML = goals.map(([text, met], i) =>
    `<li class="${stars[i] ? 'on' : ''}${met ? ' met' : ''}">${starRow([stars[i]])}<span>${text}</span></li>`).join('');
}

/* Every joint, then those plus the gold sockets along the beams. */
function sitesOf(members) {
  const points = new Map(mission.anchors.map((p) => [key(p), p]));
  for (const m of members) {
    points.set(key(m.a), m.a);
    points.set(key(m.b), m.b);
  }
  const joints = [...points.values()];
  for (const m of members) {
    for (const p of attachmentPoints(m)) if (jointAllowed(mission, p)) points.set(key(p), p);
  }
  return { joints, sites: [...points.values()] };
}

function updateBudget() {
  prepareTest();
  hover = null;
  requestFrame();
  ({ joints, sites } = sitesOf(members));
  const roads = new Set(members.filter(m => m.mat === 'road').map(pairKey));
  roadGaps = roadDeck(mission).filter(m => !roads.has(pairKey(m)));
  updateGuide();
  showCost();
  undoButton.disabled = undoStack.length === 0;
  $('[data-action="redo"]').disabled = redoStack.length === 0;
  $('[data-action="clear"]').disabled = !built();
  store(`bridge-${seed}`, JSON.stringify({ borrowed: borrowed.has(members), members: members.map(({ a, b, mat }) => ({ a, b, mat })) }));
}

/* The first level shows where its two beams go, then points at Go! */
let guide = null, hint = null, hintDesigns = null;
function updateGuide() {
  const steps = cleared(seed) ? null : mission.level?.guide;
  if (hint && stands(members, hint)) {
    hint = null;
    coach('Well placed', 'Try it, or ask for another beam.');
  }
  guide = hint ?? steps?.find((g) => !members.some((m) => pairKey(m) === pairKey(g))) ?? null;
  $('.go').classList.toggle('urge', !!steps && !guide && !steps[0].mat);
  $('[data-tool="piston"]').classList.toggle('urge', guide?.mat === 'piston' && tool !== 'piston');
}

function showCost() {
  const cost = buildCost(mission, members);
  $('[data-cost]').textContent = money(cost);
  $('[data-limit]').textContent = money(mission.budget);
  const ratio = cost / mission.budget;
  $('[data-meter]').style.width = `${Math.min(100, ratio * 100)}%`;
  $('[data-meter]').style.background = '';
  showGoals(cost);
  const box = $('[data-budget]');
  box.classList.toggle('over', ratio > 1);
  box.classList.toggle('close', ratio > 0.9 && ratio <= 1);
}

// Bridges that came from a solution or a link, and whatever is built from them.
const borrowed = new WeakSet();
function commit(next, lent = borrowed.has(members)) {
  if (lent) borrowed.add(next);
  redoStack.length = 0;
  undoStack.push(members);
  if (undoStack.length > 200) undoStack.shift();
  members = next;
  updateBudget();
}

/* ---------- feedback ---------- */

function say(text) { status.textContent = text; }
function toast(text, bad = false, ms = 2800) {
  brief.hidden = true;
  toastEl.textContent = text;
  toastEl.classList.toggle('bad', bad);
  toastEl.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('on'), ms);
  say(text);
}
const PROBLEMS = {
  long: (mat) => `${MATERIALS[mat].name} can only be ${MATERIALS[mat].maxLength.toFixed(0)} m long.`,
  ground: () => 'You can\'t build in the rock or the water.',
  anchors: () => 'Those two bolts are already fixed to the ground.',
  channel: () => 'Leave the marked shipping channel clear for boats.',
  ceiling: () => 'Keep the bridge at or below the marked height limit.',
  steep: () => 'Road that steep would be too hard to drive up.',
  exists: () => 'There is already a beam there.',
  material: (mat) => `There is no ${mat} on this river.`,
  deck: () => 'The road stays where it is. Move a joint above or below it.',
};

const HAZARD_NOTES = {
  snow: ({ load }) => `${load < 50 ? 'Light' : 'Heavy'} snow adds ${load} kg to every metre.`,
  wind: () => 'Strong gusts push and lift the bridge.',
  quake: () => 'Earthquakes shake the ground.',
  rocks: ({ at, mass }) => `${at.length === 1 ? 'A rock' : `${['Two', 'Three', 'Four'][at.length - 2]} rocks`} of ${mass} kg will fall first.`,
};

/* ---------- geometry for the pointer ---------- */

function gridAt(px, py) {
  return [Math.round(view.wx(px) / CELL), Math.round(view.wy(py) / CELL)];
}
const screenOf = (p) => [view.sx(p[0] * CELL), view.sy(p[1] * CELL)];
function nearestSite(px, py, options, radius) {
  let best = null, plate = null, shortest = radius;
  const half = anchorHalfSize(view);
  for (const p of options) {
    const [sx, sy] = screenOf(p);
    const d = Math.hypot(sx - px, sy - py);
    if (d < shortest) { shortest = d; best = p; }
    if (Math.abs(sx - px) <= half && Math.abs(sy - py) <= half && isAnchor(mission, p)) plate = p;
  }
  return best || plate;
}
const snapRadius = () => Math.max(9, jointRadius(view), Math.min(20, view.scale * CELL * 0.4));
function memberNear(px, py, existing = members, nodes = null) {
  let best = null, bestD = 14;
  // Walk the paint order backwards so a tap on crossing strokes picks the visible beam.
  for (let i = existing.length - 1; i >= 0; i--) {
    const m = existing[i];
    if (nodes && m.broken) continue;
    const ax = view.sx(nodes ? nodes[m.a].x : m.a[0] * CELL);
    const ay = view.sy(nodes ? nodes[m.a].y : m.a[1] * CELL);
    const dx = view.sx(nodes ? nodes[m.b].x : m.b[0] * CELL) - ax;
    const dy = view.sy(nodes ? nodes[m.b].y : m.b[1] * CELL) - ay;
    const length2 = dx * dx + dy * dy;
    if (!length2) continue;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length2));
    const d = Math.hypot(px - ax - dx * t, py - ay - dy * t);
    if (d <= beamWidth(view, m.mat) / 2 + 1) return m;
    if (d < bestD) { bestD = d; best = m; }
  }
  return best;
}
const reach = (mat) => MATERIALS[mat].maxLength;
function reachTarget(drag, px, py) {
  const { from, mat, targets } = drag;
  const snap = nearestSite(px, py, targets, snapRadius());
  if (snap) return snap;
  const target = gridAt(px, py);
  const max = reach(mat) / CELL;
  if (Math.hypot(target[0] - from[0], target[1] - from[1]) <= max + 1e-6) return target;
  const wx = view.wx(px) / CELL, wy = view.wy(py) / CELL;
  let best = from, bestD = Infinity;
  for (let x = Math.ceil(from[0] - max); x <= from[0] + max; x++) {
    for (let y = Math.ceil(from[1] - max); y <= from[1] + max; y++) {
      if (Math.hypot(x - from[0], y - from[1]) > max + 1e-6) continue;
      const d = Math.hypot(x - wx, y - wy);
      if (d < bestD) { bestD = d; best = [x, y]; }
    }
  }
  return best;
}

/* ---------- building ---------- */

function pieces(m, points) {
  if (m.mat === 'piston') return [m];
  const inside = points.map((p) => ({ p, t: along(m, p) }))
    .filter(({ t }) => t > 1e-6 && t < 1 - 1e-6)
    .sort((a, b) => a.t - b.t);
  if (!inside.length) return [m];
  const cuts = [m.a];
  for (const { p } of inside) {
    const prev = cuts[cuts.length - 1];
    if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 2e-6) cuts.push(p);
  }
  cuts.push(m.b);
  return cuts.slice(1).map((b, i) => ({ a: cuts[i], b, mat: m.mat }));
}

function plan(from, to, mat, existing = members, points = sites) {
  const add = [], whole = { a: from, b: to, mat };
  // Drawn over a beam of another material, it takes that beam's place.
  const same = existing.find((m) => pairKey(m) === pairKey(whole) && m.mat !== mat && m.mat !== 'road');
  if (same) {
    const problem = memberProblem(mission, existing.filter((m) => m !== same), whole);
    return { add: problem ? [] : [whole], problem };
  }
  const onDeck = (p) => p[1] === 0 && Number.isInteger(p[0]) && p[0] >= 0 && p[0] <= mission.span;
  // Drawing across a gap in the deck reinstalls its original road pieces.
  const repair = onDeck(from) && onDeck(to);
  const proposed = repair
    ? roadDeck(mission).slice(Math.min(from[0], to[0]), Math.max(from[0], to[0]))
    : pieces(whole, points);
  for (const piece of proposed) {
    // A drag may follow an existing beam for part of its length.
    if (existing.some((m) => onMember(m, piece))) continue;
    const problem = memberProblem(mission, existing, piece);
    if (problem) return { add: [], problem };
    add.push(piece);
  }
  return { add, problem: add.length ? null : 'exists' };
}

function build(planned, existing = members) {
  const ends = new Map();
  for (const m of planned.add) { ends.set(key(m.a), m.a); ends.set(key(m.b), m.b); }
  const points = [...ends.values()], taken = new Set(planned.add.map(pairKey));
  return [...existing.filter((m) => !taken.has(pairKey(m))).flatMap((m) => m.mat === 'road' ? [m] : pieces(m, points)), ...planned.add];
}

function setTool(next, moveFocus = false) {
  cancelDrag();
  hover = null;
  if ($(`[data-tool="${next}"]`).hidden) return;
  tool = next;
  document.querySelectorAll('[data-tool]').forEach((b) => {
    const selected = b.dataset.tool === tool;
    b.setAttribute('aria-checked', String(selected));
    b.tabIndex = selected ? 0 : -1;
    if (selected && moveFocus) b.focus();
  });
  if (mission) updateGuide();
}

function erase(px, py, replaceLastEdit) {
  const joint = nearestSite(px, py, joints, Math.max(5, jointRadius(view), Math.min(10, view.scale * CELL * 0.22)));
  const source = replaceLastEdit ? undoStack[undoStack.length - 1] : members;
  let next = joint ? source.filter((m) => key(m.a) !== key(joint) && key(m.b) !== key(joint)) : source;
  if (next.length === source.length) {
    const member = memberNear(px, py, source);
    if (!member) return;
    next = source.filter((m) => m !== member);
  }
  if (mirror) {
    const twins = new Set(source.filter((m) => !next.includes(m)).map((m) => pairKey(mirrorMember(mission, m))));
    next = next.filter((m) => !twins.has(pairKey(m)));
  }
  // A first click may have swapped the material. Undo the entire double-click as one edit.
  if (replaceLastEdit) { members = next; updateBudget(); }
  else commit(next);
  hover = null;
  sound.erase();
}

function swapMaterial(m) {
  if (m.mat === tool || m.mat === 'road' || !Object.hasOwn(MATERIALS, tool)) return;
  const swapped = { ...m, mat: tool };
  const problem = memberProblem(mission, members.filter((o) => o !== m), swapped);
  if (problem) { toast(PROBLEMS[problem]?.(tool) || 'That doesn\'t fit there.', true); sound.buzz(); return; }
  const twin = mirror ? pairKey(mirrorMember(mission, m)) : null;
  // A twin has the same length, so it takes the new material too.
  commit(members.map((o) => (o === m || (pairKey(o) === twin && o.mat !== 'road') ? { ...o, mat: tool } : o)));
  sound.place(tool, memberLength(m));
}

/* A double click or double tap erases whatever is under it, with any tool. */
const DOUBLE_TAP_MS = 450;
let lastTap = null;

/* Two fingers pinch and pan the drawing. One finger or the mouse can pull an
   empty part of it around once it is larger than the window. */
const fingers = new Map();
let pinch = null;
function trackFinger(event) {
  if (event.pointerType !== 'touch') return false;
  if (event.type === 'pointerdown') fingers.set(event.pointerId, [event.offsetX, event.offsetY]);
  else if (event.type === 'pointermove' && fingers.has(event.pointerId)) fingers.set(event.pointerId, [event.offsetX, event.offsetY]);
  else if (event.type !== 'pointermove') fingers.delete(event.pointerId);
  if (fingers.size < 2 || mode !== 'build' || !mission) {
    const ended = pinch;
    pinch = null;
    return !!ended;
  }
  const [a, b] = [...fingers.values()];
  const now = { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, d: Math.max(24, Math.hypot(a[0] - b[0], a[1] - b[1])) };
  if (pinch) {
    camera.pan(now.x - pinch.x, now.y - pinch.y);
    camera.zoomAt(now.d / pinch.d, now.x, now.y);
    afterGesture();
  } else cancelDrag();
  pinch = now;
  return true;
}

function onDown(event) {
  if (trackFinger(event)) return;
  if (busy || !survey || mode !== 'build' || event.button !== 0 || !event.isPrimary || pointer) return;
  sound.unlock();
  requestFrame();
  const x = event.offsetX, y = event.offsetY;
  const previous = lastTap && lastTap.members === members && lastTap.tool === tool &&
    lastTap.type === event.pointerType && performance.now() - lastTap.at < DOUBLE_TAP_MS &&
    Math.hypot(x - lastTap.x, y - lastTap.y) < Math.min(12, view.scale * CELL * 0.35) ? lastTap : null;
  lastTap = null;
  hover = null;
  brief.hidden = true;
  if (event.pointerType !== 'keys') {
    try {
      canvas.setPointerCapture?.(event.pointerId);
    } catch {
      if (event.isTrusted) return;
    }
  }
  pointer = { id: event.pointerId, x, y, moved: false, previous };
  if (tool === 'erase') return;
  if (tool === 'move') { grabJoint(x, y); return; }
  const from = nearestSite(x, y, sites, snapRadius());
  if (!from) { pointer.pan = camera.zoom > 1 && !memberNear(x, y); return; }
  const targets = sites.filter((p) => key(p) !== key(from) &&
    memberLength({ a: from, b: p }) <= reach(tool) + 1e-6 && !plan(from, p, tool).problem);
  drag = { from, to: null, ok: false, mat: tool, targets };
  focus = [...from, reach(tool) / CELL];
}

/* Move tool: the bridge follows the finger and settles as one edit. */
function grabJoint(x, y) {
  const from = nearestSite(x, y, joints.filter((p) => !isAnchor(mission, p)), Math.max(14, snapRadius()));
  if (!from) { pointer.pan = camera.zoom > 1; return; }
  drag = { move: true, from, original: members, at: from, problem: null };
  focus = [...from, 3];
}

function updateMove(px, py) {
  const to = gridAt(px, py);
  if (key(to) === key(drag.at)) return;
  drag.at = to;
  let moved = key(to) === key(drag.from) ? { members: drag.original } : moveJoint(mission, drag.original, drag.from, to);
  if (mirror && moved.members !== drag.original && !moved.problem) {
    const twin = mirrorPoint(mission, drag.from), exists = drag.original.some((m) => key(m.a) === key(twin) || key(m.b) === key(twin));
    const pair = exists && key(twin) !== key(drag.from) ? moveJoint(mission, moved.members, twin, mirrorPoint(mission, to)) : null;
    if (pair && !pair.problem) moved = pair;
  }
  drag.problem = moved.problem ?? null;
  drag.mat = moved.mat;
  if (moved.members) { members = moved.members; prepareTest(); }
}

function updateDrag(px, py) {
  if (drag.move) { updateMove(px, py); return; }
  const to = reachTarget(drag, px, py);
  if (drag.to && key(to) === key(drag.to)) return;
  drag.to = key(to) === key(drag.from) ? null : to;
  drag.plan = drag.to ? plan(drag.from, to, drag.mat) : null;
  drag.ok = !!drag.plan && !drag.plan.problem;
  if (drag.ok) {
    drag.next = build(drag.plan);
    drag.twin = null;
    if (mirror) {
      const twin = plan(mirrorPoint(mission, drag.from), mirrorPoint(mission, to), drag.mat, drag.next, sitesOf(drag.next).sites);
      if (!twin.problem) { drag.next = build(twin, drag.next); drag.twin = twin.add; }
    }
    const total = buildCost(mission, drag.next);
    drag.cost = total - buildCost(mission, members);
    drag.overBudget = Math.max(0, total - mission.budget);
  }
  hover = null;
}

function onMove(event) {
  if (trackFinger(event)) return;
  if (event.pointerType !== 'keys' && cursor) { cancelDrag(); cursor = null; }
  if (!mission || !event.isPrimary || (pointer && pointer.id !== event.pointerId)) return;
  requestFrame();
  const px = event.offsetX, py = event.offsetY;
  if (pointer && Math.hypot(px - pointer.x, py - pointer.y) > 6) pointer.moved = true;
  if (pointer && event.pointerType === 'touch') pointer.touch = [px, py];
  if (pointer?.pan) {
    if (pointer.moved) { camera.pan(px - (pointer.lastX ?? pointer.x), py - (pointer.lastY ?? pointer.y)); pointer.lastX = px; pointer.lastY = py; afterGesture(); }
  } else if (drag) { if (pointer.moved) updateDrag(px, py); }
  else updateHover(px, py);
}

function updateHover(px, py) {
  hover = null;
  if (mode === 'build') {
    const m = memberNear(px, py);
    if (!m) {
      if (memberNear(px, py, roadGaps)) hover = { px, py, label: 'Road gap · drag along the deck to repair', color: '#ffd469' };
      return;
    }
    const peak = peaks.get(peakKey(m));
    hover = {
      member: m, px, py, targets: tool === 'erase' ? [] : attachmentPoints(m).filter((p) => jointAllowed(mission, p)),
      label: `${MATERIALS[m.mat].name} · ${memberLength(m).toFixed(1)} m${isOld(mission, m) ? ' · old, free' : ''}${peak != null ? ` · ${Math.round(peak * 100)}% last test` : ''}`,
      color: peak != null ? stressColor(peak) : '#fff',
    };
  } else if (sim) {
    const best = memberNear(px, py, sim.beams, sim.nodes);
    if (best) hover = { beam: best, px, py };
  }
}

function onUp(event) {
  if (trackFinger(event)) return;
  if (!pointer || pointer.id !== event.pointerId) return;
  requestFrame();
  const { x, y, previous } = pointer;
  if (Math.hypot(event.offsetX - x, event.offsetY - y) > 6) pointer.moved = true;
  if (!pointer.moved) {
    const before = members;
    if (previous) {
      if (tool !== 'erase') erase(previous.x, previous.y, previous.changed);
    } else {
      const m = memberNear(x, y);
      if (tool === 'erase') erase(x, y, false);
      else if (tool === 'move') { if (!drag) toast('Drag a joint to move it.'); }
      else if (m) swapMaterial(m);
      else if (!drag) toast('Drag from a bolt, joint or marked spot on a beam.');
      lastTap = { x, y, at: performance.now(), type: event.pointerType, tool, members, changed: before !== members };
    }
  } else if (drag?.move) {
    updateDrag(event.offsetX, event.offsetY);
    const { original, problem, mat } = drag, moved = members;
    members = original;
    if (moved !== original) { commit(moved); sound.place('wood', 2); }
    else if (problem) { toast(PROBLEMS[problem]?.(mat) || 'That joint doesn\'t fit there.', true); sound.buzz(); }
  } else if (drag) {
    updateDrag(event.offsetX, event.offsetY);
    if (drag.ok) {
      commit(drag.next);
      sound.place(drag.plan.add[0].mat, memberLength({ a: drag.from, b: drag.to }));
    } else if (drag.to) {
      toast(PROBLEMS[drag.plan.problem]?.(drag.mat) || 'That beam doesn\'t fit there.', true);
      sound.buzz();
    }
  }
  drag = null; focus = null; pointer = null;
}

/* The keyboard moves a cursor over the grid. Enter picks a beam up there and
   puts it down, as a pointer would. */
const ARROWS = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, 1], arrowdown: [0, -1] };
const keyPointer = () => ({ type: 'keys', pointerType: 'keys', pointerId: -1, isPrimary: true, button: 0, offsetX: view.sx(cursor[0] * CELL), offsetY: view.sy(cursor[1] * CELL) });
function moveCursor([dx, dy]) {
  const { minX, maxX, minY, maxY } = mission.bounds;
  cursor = cursor ? [Math.max(minX, Math.min(maxX, cursor[0] + dx)), Math.max(minY, Math.min(maxY, cursor[1] + dy))] : [0, 0];
  canvas.focus();
  onMove(keyPointer());
}
function pressCursor() {
  const held = pointer;
  if (!held) onDown(keyPointer());
  if (held || !drag) onUp(keyPointer());
  requestFrame();
}

function cancelDrag() {
  if (drag?.move && members !== drag.original) { members = drag.original; prepareTest(); }
  drag = null; focus = null; pointer = null; lastTap = null;
  requestFrame();
}

/* ---------- testing ---------- */

/* Where the parts of a drawbridge end up when it opens, and whether the ship
   gets past them. */
function previewOpening() {
  if (!members.some((m) => m.mat === 'piston')) return null;
  const trial = createSim(mission, members), start = trial.nodes.map(({ x, y }) => [x, y]);
  while (!trial.result && trial.lift.sail < 0.7) trial.step();
  const moved = (i) => Math.hypot(trial.nodes[i].x - start[i]?.[0], trial.nodes[i].y - start[i]?.[1]) > 0.4;
  return {
    clear: !trial.result && !trial.brokeCount,
    lines: trial.beams.filter((b) => !b.broken && !b.piece && (moved(b.a) || moved(b.b)))
      .map((b) => [trial.nodes[b.a].x, trial.nodes[b.a].y, trial.nodes[b.b].x, trial.nodes[b.b].y]),
  };
}

function prepareTest() {
  opening = mission.lift ? previewOpening() : null;
  preparedSim = createSim(mission, members);
  parked = preparedSim.car;
  if (view) projectTestBridge(view, preparedSim);
}

function startTest({ attempt = true } = {}) {
  last = performance.now();
  clearTimeout(toastTimer);
  toastEl.classList.remove('on');
  cancelDrag();
  brief.hidden = true;
  sim = preparedSim;
  // Replays and automatic load tests run the same simulation as a real crossing.
  sim.attempt = attempt;
  if (attempt) track('game_start', { action: 'test' });
  preparedSim = null;
  simClock = 0;
  resultShown = false;
  drawnBroken = new Set();
  weak = null;
  mode = 'test';
  hover = null;
  document.body.classList.add('testing');
  document.body.classList.remove('failed');
  picture = null;
  shownStrain = -1;
  showStrain();
  slow = shake = 0;
  lastBolt = -4;
  if (!reducedMotion.matches) camera.aim(testFrame(), 5);
  testLabel.textContent = 'Stop';
  $('[data-action="test"]').setAttribute('aria-label', 'Stop the test');
  sound.horn(mission.vehicle, vehiclePan());
  say(`The ${VEHICLES[mission.vehicle].name.toLowerCase()} is driving onto your bridge.`);
}

/* Watch the last crossing again, from just before the first beam broke. */
function replayBreak() {
  if (mode !== 'test' || ballast || !document.body.classList.contains('failed')) return;
  const again = { beam: members.indexOf(weak), at: weakAt };
  stopTest();
  startTest({ attempt: false });
  replay = again;
  weak = members[again.beam];
  while (sim.time < replay.at - 1.3) sim.step();
  const b = sim.beams[replay.beam], na = sim.nodes[b.a], nb = sim.nodes[b.b];
  if (!reducedMotion.matches) camera.aim({ k: Math.max(2.1, testFrame().k * 1.5), x: (na.x + nb.x) / 2, y: (na.y + nb.y) / 2 }, 5);
}
const weakMark = () => ({ x: (weak.a[0] + weak.b[0]) / 2 * CELL, y: (weak.a[1] + weak.b[1]) / 2 * CELL, text: breakWord });
function replayMark() {
  const b = sim.beams[replay.beam], na = sim.nodes[b.a], nb = sim.nodes[b.b];
  return { x: (na.x + nb.x) / 2, y: (na.y + nb.y) / 2, text: b.broken || sim.hit === replay.beam ? breakWord : breakWord !== 'Broke first' ? 'In the way' : `${Math.round(b.usage * 100)}% strain` };
}

/* The load test drives the same vehicle across with ever more weight on it,
   until the bridge gives way. A crossing with little strain shows that much
   more weight is safe, so the next one can skip ahead. */
const loadStep = (x, strain) => Math.max(Math.round(Math.max(x + 0.25, x * 1.15) * 4) / 4, Math.min(20, Math.floor(0.95 * x / strain * 4) / 4));
let ballast = 0, held = 1, loadBest = 1;
function breakIt() {
  // Skip the loads that this crossing already shows to be easy.
  const first = Math.max(1.25, Math.floor(0.75 / Math.max(0.05, sim.peakUsage()) * 4) / 4);
  win.close();
  stopTest();
  held = 1;
  loadBest = Number(read(`load-${seed}`)) || 1;
  drive(first);
}
function drive(load) {
  preparedSim = createSim(mission, members, mission.vehicle, { load });
  startTest({ attempt: false });
  ballast = load;
  $('[data-load]').textContent = `${load}× load`;
  document.body.classList.add('loading-up');
  toast(`${load}× the weight`, false, 1500);
}
function finishLoad(result) {
  const finished = sim, name = VEHICLES[mission.vehicle].name.toLowerCase();
  if (result === 'win' && !sim.brokeCount && ballast < 20) {
    held = ballast;
    sound.star(Math.min(2, Math.floor(held / 2)));
    setTimeout(() => { if (sim === finished) drive(loadStep(held, sim.peakUsage())); }, 500);
    return;
  }
  if (result === 'win') held = ballast;
  sound.fail();
  setTimeout(() => {
    if (sim !== finished) return;
    const tonnes = VEHICLES[mission.vehicle].axles.reduce((sum, [, mass]) => sum + mass, 0) * held / 1000, record = held > loadBest;
    if (record && !borrowed.has(members)) store(`load-${seed}`, held);
    $('[data-load-title]').textContent = held > 1 ? `It held ${held}× the ${name}` : `One ${name} was all it could take`;
    $('[data-load-tonnes]').textContent = `${tonnes < 10 ? tonnes.toFixed(1) : Math.round(tonnes)} tonnes`;
    $('[data-load-note]').textContent = borrowed.has(members) ? 'Now see how much a bridge of your own can carry.'
      : record ? 'Your record on this river. The red beams gave way first.' : `Your record on this river is ${loadBest}×.`;
    showBadges($('[data-load-badges]'), { peak: 1, load: held });
    loadCard.showModal();
  }, 2600);
}

function stopTest() {
  const failed = replay || (sim?.result && sim.result !== 'win' && resultShown && !ballast);
  replay = null;
  document.body.classList.remove('loading-up', 'failed');
  requestFrame();
  if (failed) explain();
  if (sim) {
    // Keep every member's worst moment on the drawing so weak spots stay visible.
    peaks = new Map();
    members.forEach((m, i) => { const b = sim.beams[i]; if (b) peaks.set(peakKey(m), b.broken ? 1 : b.peak); });
    prepareTest();
  }
  sim = null;
  ballast = 0;
  showCost();
  celebration = null;
  vehicleGone = false;
  effects.clear();
  sound.weather(false);
  slow = shake = 0;
  if (mode === 'test' && camera.base) camera.wide(reducedMotion.matches ? 0 : 7);
  mode = 'build';
  sound.engine(false);
  document.body.classList.remove('testing');
  testLabel.textContent = 'Go!';
  $('[data-action="test"]').setAttribute('aria-label', 'Test the bridge');
  hover = null;
  // A rotation during the drive measured the smaller test toolbar.
  if (measuredInTest) resize();
}

function stepTest(dt) {
  simClock += Math.min(dt, 0.25);
  while (simClock >= STEP) {
    simClock -= STEP;
    sim.step();
    for (const event of sim.events) {
      if (event === 'splash') {
        const { x, speed } = sim.waterEntry;
        const mass = sim.car.axles.reduce((sum, axle) => sum + axle.mass, 0);
        const pan = Math.max(-0.8, Math.min(0.8, 2 * view.sx(x) / view.width - 1));
        sound.splash(mass, speed, pan);
        if (!reducedMotion.matches) effects.splash(x, mission.water, speed);
      }
      if (event === 'open' || event === 'close') sound.hydraulics(2.6);
      if (event === 'sail') sound.horn('ship');
      if (event === 'lock') sound.thud(0.35);
      if (event === 'rock-fall') sound.rockFall();
      if (event === 'rock') {
        sound.rock();
        if (!reducedMotion.matches) { effects.rock(sim.rockAt.x, sim.rockAt.y); shake = Math.max(shake, 0.35); }
      }
      if (event === 'rock-splash') {
        sound.splash(mission.hazard.mass, 9, 0);
        if (!reducedMotion.matches) effects.splash(sim.rockAt.x, mission.water, 3);
      }
      if (sim.hit >= 0 && !resultShown && !weak && members[sim.hit] && members[sim.hit].mat !== 'road') {
        weak = members[sim.hit]; weakAt = sim.time; breakWord = 'In the way';
      }
      if (sim.result === 'ship' && !resultShown) {
        weak = members[sim.hit]; weakAt = sim.time; breakWord = 'Hit the ship';
        sound.thud(0.8);
        if (!reducedMotion.matches) shake = 0.6;
      }
      if (event === 'fall') { sound.engine(false); dramatize(); }
      if (event.startsWith('impact:') && sim.car.axles[0].y > mission.water) {
        const strength = Number(event.slice(7));
        sound.thud(strength);
        if (!reducedMotion.matches) {
          shake = Math.max(shake, strength);
          effects.thud(sim.car.axles[0].x, sim.car.axles[0].y, strength);
        }
      }
    }
  }
  sound.weather(!document.hidden && !sim.settled, sim.push);
  // Animals keep quiet in a storm and once the bridge comes down.
  if (sim.car.state === 'driving' && !sim.push && Math.random() < dt * 0.45) sound.wildlife(document.body.dataset.theme);
  if (sim.push?.wind && sim.push.gust > 0.75 && sim.time - lastBolt > 5) {
    lastBolt = sim.time;
    if (!reducedMotion.matches) bolt = { age: 0, seed: Math.floor(Math.random() * 200) };
    sound.thunder(0.5 + Math.random());
  }
  if (sim.push?.swell && !reducedMotion.matches) {
    shake = Math.max(shake, 0.4 * sim.push.swell);
    if (Math.random() < dt * 26 * sim.push.swell) {
      const x = Math.random() < 0.5 ? mission.left - Math.random() * 3 : mission.right + Math.random() * 3;
      effects.grit(x, mission.ground(x));
    }
  }
  sim.beams.forEach((b, i) => {
    if (b.broken && !drawnBroken.has(i)) {
      drawnBroken.add(i);
      // A crash breaks whatever is near it, which says nothing about weak spots.
      if (sim.result !== 'collision' && !weak && members[i]) { weak = members[i]; weakAt = sim.time; weakPulled = b.smooth > 0; breakWord = 'Broke first'; }
      const na = sim.nodes[b.a], nb = sim.nodes[b.b];
      sound.snap(b.mat);
      if (!reducedMotion.matches) {
        effects.snap((na.x + nb.x) / 2, (na.y + nb.y) / 2, b.mat, Math.atan2(nb.y - na.y, nb.x - na.x));
        shake = Math.max(shake, 0.35);
      }
    }
  });
  if (sim.brokeCount) for (const n of sim.nodes) {
    if (n.wet || n.body || n.rock || n.y > mission.water) continue;
    n.wet = true;
    if (n.vy < -2) { sound.plop(); if (!reducedMotion.matches) effects.dip(n.x, mission.water, -n.vy); }
  }
  if (sim.waterEntry && !reducedMotion.matches && Math.random() < dt * 26 * Math.exp(-(sim.time - sim.waterEntry.time) / 3)) {
    const { first, rest } = sim.car.bodies[Math.floor(Math.random() * sim.car.bodies.length)], n = sim.nodes[first + Math.floor(Math.random() * rest.length)];
    if (n.y < mission.water - 0.3) effects.bubble(n.x, n.y, mission.water);
  }
  showStrain();
  if (sim.car.state !== 'crossed') {
    sound.engine(sim.car.state === 'driving' && !document.hidden, sim.car, vehiclePan());
  }
  const strained = sim.beams.reduce((worst, b) =>
    !b.broken && !b.piece && b.usage > (worst?.usage ?? 0.6) ? b : worst, null);
  if (strained && !reducedMotion.matches && Math.random() < dt * (strained.usage - 0.6) * 22) {
    const n = sim.nodes[Math.random() < 0.5 ? strained.a : strained.b];
    effects.grit(n.x, n.y);
  }
  if (sim.car.state === 'driving' && !reducedMotion.matches) effects.drive(sim.car, sim.car.def.speed, dt);
  if (sim.car.state === 'driving' && !reducedMotion.matches) swayBodies(sim.car, dt);
  if (strained && Math.random() < dt * (strained.usage - 0.5) * 4) sound.creak(strained.usage, strained.mat);
  if (sim.result && !resultShown) {
    resultShown = true;
    finishTest(sim.result);
  }
}

/* While a test runs, the budget meter shows the worst strain so far. */
let shownStrain = -1;
function showStrain() {
  const peak = sim.peakUsage(), percent = Math.round(peak * 100);
  if (percent === shownStrain) return;
  shownStrain = percent;
  $('[data-strain]').textContent = sim.brokeCount ? 'Broken' : `${percent}%`;
  $('[data-meter]').style.width = `${percent}%`;
  $('[data-meter]').style.background = stressColor(peak);
}

/* Move in on a fall, slowly at first, then show the whole river again. */
function dramatize() {
  if (reducedMotion.matches || replay) return;
  const [front] = sim.car.axles, rear = sim.car.axles.at(-1);
  slow = 1.1;
  camera.aim({ k: Math.max(1.5, camera.zoom * 1.3), x: (front.x + rear.x) / 2, y: (front.y + rear.y) / 2 - 1.5 }, 4);
}

/* The crossing fills more of the window than the drawing grid does. */
function testFrame() {
  const { base } = camera;
  let top = 3.6;
  for (const m of members) top = Math.max(top, m.a[1] * CELL, m.b[1] * CELL);
  if (mission.lift && !ballast) top = Math.max(top, 7.5);
  const low = Math.max(mission.bed, mission.water - 2.6), narrow = base.width < 600;
  // The people watching stand in the first metres of the far bank.
  const x0 = mission.left - (narrow ? 3 : 6.5), x1 = mission.right + (narrow ? 4.6 : 6);
  const k = Math.min(1.9, base.width / ((x1 - x0) * base.scale), base.height * 0.78 / ((top + 1 - low) * base.scale));
  return { k, x: (x0 + x1) / 2, y: (top + 1 + low) / 2 + 0.3 };
}

function vehiclePan() {
  return Math.max(-1, Math.min(1, 1.5 * (view.sx(sim.car.axles[0].x) / view.width - 0.5)));
}

function showWin() {
  if (picture) drawPostcard($('[data-postcard]'), picture, mission.level?.name ?? `${mission.right - mission.left} m river`,
    `${VEHICLES[mission.vehicle].name} · ${money(buildCost(mission, members))} · Bridger`);
  win.showModal();
  if (!mission.level) return;
  // One chime as each earned star lands.
  $('[data-win-stars]').querySelectorAll('li').forEach((li, i) => {
    if (li.classList.contains('on')) setTimeout(() => { if (win.open) sound.star(i); }, reducedMotion.matches ? 0 : 160 + i * 190);
  });
}

function driveAway(dt) {
  sim.advanceRunout(dt);
  const rear = sim.runoutRearX(), edge = view.wx(view.width + 2);
  vehicleGone = rear >= edge;
  const distance = Math.max(0.01, edge - celebration.startRear);
  const progress = Math.max(0, Math.min(1, (rear - celebration.startRear) / distance));
  // A wider window can extend the drive, but the receding engine stays quiet.
  const gain = 1 - progress * progress * (3 - 2 * progress);
  celebration.gain = Math.min(celebration.gain, gain);
  sound.engine(!vehicleGone && !document.hidden, sim.car, vehiclePan(), celebration.gain);
}

function finishTest(result) {
  if (ballast) { finishLoad(result); return; }
  const finishedSim = sim;
  const name = VEHICLES[mission.vehicle].name.toLowerCase();
  const cost = buildCost(mission, members);
  if (sim.attempt) {
    const outcome = result !== 'win' ? 'loss' : cost > mission.budget ? 'over_budget' : 'win';
    track('game_end', {
      result: outcome, duration_seconds: Math.round(sim.time), hints_used: borrowed.has(members) ? 1 : 0,
      ...(outcome === 'win' && { score: mission.budget - cost }),
    });
  }
  if (result === 'win') {
    const broken = sim.brokeCount;
    celebration = createCelebration(mission, sim, reducedMotion.matches);
    celebration.showCard = cost <= mission.budget;
    celebration.startRear = sim.runoutRearX();
    celebration.gain = 1;
    sound.win();
    sound.weather(false);
    if (cost > mission.budget) {
      toast(`It works! But it costs ${money(cost)}, which is ${money(cost - mission.budget)} over budget. Try a cheaper shape.`, true, 5200);
      return;
    }
    if (!mission.level) {
      const days = seed === dailySeed() ? recordDaily(seed, yesterdaySeed()) : 0;
      $('[data-win-eyebrow]').textContent = !days ? 'It made it' : `River of the day${days > 1 ? ` · ${days} days in a row` : ''}`;
    }
    const { best } = progressOf(seed), own = !borrowed.has(members);
    if (mission.level) showStars(cost, own);
    if (own && !(bestBridge()?.cost <= cost)) store(`best-${seed}`, JSON.stringify({ cost, design: designText(members) }));
    showBadges($('[data-win-badges]'), {
      peak: sim.peakUsage(), days: dailyStreak(dailySeed(), yesterdaySeed()).days, met: [mission.vehicle, ...(mission.hazard ? [mission.hazard.kind] : [])],
    });
    $('[data-win-cost]').textContent = money(cost);
    const saved = mission.budget - cost;
    $('[data-win-title]').textContent = broken ? 'Wobbly, but across!' : mission.vehicle === 'rocket' ? 'We have liftoff!' : 'Safe across!';
    $('[data-win-note]').textContent = `${saved > 0 ? `${money(saved)} left over from ${money(mission.budget)}.` : `Right on the budget of ${money(mission.budget)}.`}${!own ? mission.level ? ' Build your own to earn the other stars.' : ' Now try one of your own.'
      : best === null || !mission.level ? ' Can you build it cheaper?' : cost < best ? ` That beats your best of ${money(best)}.` : ` Your best here is ${money(best)}.`}`;
  } else {
    sound.fail();
    testLabel.textContent = 'Fix it';
    document.body.classList.toggle('failed', !!weak);
    if (replay) return;
    setTimeout(() => {
      if (sim === finishedSim) toast(result === 'ship' ? 'The ship hit your bridge. Open it wider, or clear the beams in its way.'
        : sim.lift?.stuck ? 'The two halves of the road did not meet again. Stiffen them with triangles.'
        : result === 'collision' && built() && (!weak || breakWord === 'In the way')
        ? `The ${name} hit an obstacle. Check for low beams or fallen pieces in its path.`
        : roadGaps.length ? 'The road has a gap. Drag along the dashed deck line to restore the missing road.'
        : !built() ? `The road can't hold the ${name} on its own. Draw beams from the red bolts to support it.`
        : 'The bridge gave way. Replay shows the first break slowly.', true, 4600);
    }, 900);
  }
}

const STAR_TEXT = () => ['On budget', `Under ${money(mission.thrift + 1)}`, `Strain up to ${SOLID * 100}%`];
/* The cheapest bridge of the player's own that carried the vehicle here. */
function bestBridge() { try { return JSON.parse(read(`best-${seed}`)); } catch { return null; } }

function showBadges(list, facts) {
  const fresh = borrowed.has(members) ? [] : award({ mission, members, cost: buildCost(mission, members), own: isWorkshop(seed), ...facts });
  list.innerHTML = fresh.map((badge) => `<li>${medal(badge)}<div><small>New badge</small><b>${badge.name}</b></div></li>`).join('');
}

function showStars(cost, own) {
  // A borrowed design opens the next river; the other stars are for your own.
  const stars = starsFor(mission, members, sim).map((s, i) => s && (own || !i));
  const fresh = recordResult(seed, stars, own ? cost : null), text = STAR_TEXT();
  $('[data-win-stars]').innerHTML = stars.map((s, i) =>
    `<li class="${s ? 'on' : ''}${fresh[i] ? ' fresh' : ''}" style="--i:${i}">${starRow([s])}<span>${text[i]}</span></li>`).join('');
  $('[data-win-eyebrow]').textContent = `Strain reached ${Math.round(sim.peakUsage() * 100)}%`;
}

/* ---------- loop ---------- */

let measuredInTest = false, framedMission = null;
// Device pixels per CSS pixel at most. A slow device gets a softer, smoother picture.
let sharpness = 2, lag = 0;
function resize() {
  const ratio = Math.min(window.devicePixelRatio || 1, sharpness);
  const width = Math.round(innerWidth * ratio), height = Math.round(innerHeight * ratio);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  // Words stay readable when the picture gets softer than the screen.
  const letters = Math.max(ratio, Math.min(window.devicePixelRatio || 1, 1));
  labelCanvas.width = Math.round(innerWidth * letters); labelCanvas.height = Math.round(innerHeight * letters);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.imageSmoothingQuality = 'high';
  labelCtx.setTransform(letters, 0, 0, letters, 0, 0);
  if (!mission) return;
  const footer = $('.hud-bottom');
  const splitControls = getComputedStyle(footer).display === 'contents';
  let upperEdge = $('.hud-top').getBoundingClientRect().bottom;
  if (splitControls) upperEdge = Math.max(upperEdge,
    $('.budget').getBoundingClientRect().bottom, $('.materials').getBoundingClientRect().bottom);
  const lowerEdge = (splitControls ? $('.toolbar') : footer).getBoundingClientRect().top;
  measuredInTest = mode === 'test';
  const base = createView(mission, innerWidth, innerHeight, upperEdge + 6, innerHeight - lowerEdge + 6);
  scenery.rasters?.clear();
  camera.reset(base, framedMission === mission);
  if (mode === 'test' && !reducedMotion.matches) camera.aim(testFrame(), 0);
  framedMission = mission;
  camera.settle();
  view = camera.shot().screen;
  requestFrame();
}

/* Sharpen the scenery once a pinch or a scroll has come to rest. */
function afterGesture() {
  view = camera.shot().screen;
  $('[data-action="fit"]').hidden = camera.zoom < 1.02;
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => { camera.settle(); view = camera.shot().screen; requestFrame(); }, 160);
  requestFrame();
}

function requestFrame() {
  if (frameId === null && !document.hidden && mission && view) frameId = requestAnimationFrame(frame);
}

function paintFrame() {
  const effectLength = reducedMotion.matches ? 0.4 : CELEBRATION_LENGTH;
  const shot = camera.shot();
  view = shot.screen;
  const jolt = shake > 0.01 ? { x: Math.sin(time * 71) * shake * 7, y: Math.cos(time * 57) * shake * 6 } : null;
  draw(ctx, labelCtx, {
    mission, view: shot.view, moving: !!shot.live, live: jolt ? joltShot(shot, jolt) : shot.live, screen: shot.screen, base: camera.base,
    time, theme, scenery, mode, members, roadGaps, sim, parked, particles: effects.list, focus,
    drag: drag?.move ? null : drag, grabbed: drag?.move ? drag : cursor && mode === 'build' ? { at: cursor } : null, mirror, guide: drag ? null : guide,
    opening, celebration: celebration && (celebration.elapsed < effectLength || celebration.launch) ? celebration : null,
    vehicleGone, reducedMotion: reducedMotion.matches,
    hover: hover?.beam?.broken ? null : hover,
    mark: replay && sim ? replayMark() : mode === 'build' && !hint && members.includes(weak) ? weakMark() : null, touch: drag && pointer?.moved ? pointer.touch : null, bolt, peaks, peakOf: (m) => peaks.get(peakKey(m)),
  });
  if (camera.coming) prepareView(ctx, camera.base, camera.coming, { mission, scenery, theme });
  if (!picture && !ballast && sim?.car.state === 'driving' && midway(sim.car)) picture = takePicture(canvas, view, mission);
}

const midway = ({ axles }) => axles[0].x + axles.at(-1).x > mission.left + mission.right;

// Scale up by a hair while shaking, so no edge of the painting shows. The
// margin follows the shake, or the picture would jump as it starts and ends.
function joltShot({ live, view: painted }, { x, y }) {
  const more = 1 + 16 * shake / Math.min(painted.width, painted.height), { a, x: lx, y: ly } = live ?? { a: 1, x: 0, y: 0 };
  return { a: a * more, x: lx * more + x - painted.width * (more - 1) / 2, y: ly * more + y - painted.height * (more - 1) / 2 };
}

function frame(now) {
  frameId = null;
  const dt = Math.min(0.1, (now - last) / 1000);
  lag += (dt - lag) * 0.03;
  if (lag > 0.03 && dt < 0.1) {
    const softer = [1.5, 1, 0.75].find((ratio) => ratio < Math.min(window.devicePixelRatio || 1, sharpness));
    if (softer) { sharpness = softer; lag = 0; resize(); }
  }
  last = now;
  time += dt;
  const paused = help.open || confirmDialog.open || map.open;
  if (mission && view) {
    camera.step(dt);
    if (bolt && !paused && (bolt.age += dt) > BOLT_LIFE) bolt = null;
    if (!paused) shake *= Math.exp(-6 * dt);
    slow = Math.max(0, slow - dt);
    if (slow === 0 && sim?.car.state === 'falling' && camera.frame.k > testFrame().k + 0.01 && sim.time > sim.resultAt + 1.6) camera.aim(testFrame(), 2.5);
    if (replay && sim && sim.time > replay.at + 0.7) { replay = null; camera.aim(testFrame(), reducedMotion.matches ? 0 : 2.5); }
    const rate = replay ? 0.2 : pace * (slow > 0 ? 0.3 : 1);
    if (!paused && mode === 'test' && sim && !sim.settled) stepTest(dt * rate);
    const effectLength = reducedMotion.matches ? 0.4 : CELEBRATION_LENGTH;
    if (celebration && !paused) {
      celebration.elapsed += dt;
      driveAway(dt * pace);
      if (!reducedMotion.matches) { effects.drive(sim.car, sim.car.def.speed, dt * pace); swayBodies(sim.car, dt * pace); }
      if (vehicleGone && mission.vehicle === 'rocket' && !reducedMotion.matches && celebration.showCard) {
        if (!celebration.launch) sound.launch();
        celebration.launch = (celebration.launch ?? 0) + dt;
      }
      if (vehicleGone && celebration.elapsed >= effectLength && !(celebration.launch < LAUNCH_LENGTH)) {
        if (celebration.showCard) showWin();
        celebration = null;
      }
    }
    if (!paused) effects.step(dt * rate, sim?.push?.wind ? sim.push.gust * 3 : 0);
    if (hover?.beam) {
      hover.label = `${MATERIALS[hover.beam.mat].name} · ${Math.round(hover.beam.usage * 100)}%`;
      hover.color = stressColor(hover.beam.usage);
    }
    paintFrame();
  }
  if (!reducedMotion.matches || (!paused && (celebration || (sim && !sim.settled))) || effects.list.length || camera.moving) requestFrame();
}

/* ---------- controls ---------- */

function newMission() {
  load(difficulty, isWorkshop(seed) ? reshape(seed) : newRiverSeed(seed.startsWith('v4-')), true);
}

function showSolution() {
  if (busy || !mission) return;
  const { members: solution, kind } = survey.solution(recentSolutions);
  recentSolutions = [...recentSolutions.slice(-7), solution];
  peaks = new Map();
  commit(solution, true);
  sound.place('steel');
  toast(`Here is ${/^[aeiou]/.test(DESIGN_NAMES[kind]) ? 'an' : 'a'} ${DESIGN_NAMES[kind]} that works, for ${money(buildCost(mission, solution))}. Press Go! to watch it.`, false, 4200);
}

function membersOf(design) {
  const next = roadDeck(mission);
  for (const m of readDesign(design)) if (!memberProblem(mission, next, m)) next.push(m);
  return next;
}
/* Somebody else's bridge, from a link. Undo and the next visit bring back your own. */
function showShared(design) {
  const next = membersOf(design), own = read(`bridge-${seed}`);
  if (next.length === mission.span) return;
  peaks = new Map();
  commit(next, true);
  if (own) store(`bridge-${seed}`, own);
  toast('Somebody built this bridge for you. Press Go! to watch it.', false, 5200);
}

/* Anything that throws away the player's bridge asks first. Nothing built
   yet means nothing to lose, so it just goes ahead. */
const built = () => {
  if (!mission) return false;
  const start = new Set(startMembers(mission).map(peakKey));
  return members.length !== start.size || members.some((m) => !start.has(peakKey(m)));
};
function confirmThen(title, text, ok, run, other) {
  cancelDrag();
  if (!built() && !other) { run(); return; }
  $('[data-confirm-other]').hidden = !other;
  $('[data-confirm-other]').textContent = other?.label ?? '';
  $('[data-confirm-title]').textContent = title;
  $('[data-confirm-text]').textContent = text;
  $('[data-confirm-ok]').textContent = ok;
  const current = survey;
  confirmDialog.returnValue = '';
  confirmDialog.onclose = () => {
    const go = { ok: run, other: other?.run }[confirmDialog.returnValue];
    if (current === survey && !busy) go?.();
  };
  sound.engine(false);
  sound.weather(false);
  confirmDialog.showModal();
}

function yesterdaySeed() {
  const day = new Date();
  day.setDate(day.getDate() - 1);
  return dailySeed(day);
}
function openMap() {
  cancelDrag();
  const streak = dailyStreak(dailySeed(), yesterdaySeed());
  $('[data-daily]').textContent = `River of the day${streak.done ? ' ✓' : ''}${streak.days > 1 ? ` · ${streak.days} days` : ''}`;
  if (win.open) win.close();
  sound.engine(false);
  sound.weather(false);
  atlas ??= createAtlas($('[data-regions]'));
  $('[data-map-total]').textContent = `${atlas.refresh(seed, (river) => read(`load-${river}`))} of ${LEVELS.length * 3} stars`;
  map.showModal();
  atlas.focus();
}

async function copyLink(link, done) {
  try { await navigator.clipboard.writeText(link); toast(done); return true; } catch { toast(link); return false; }
}

const actions = {
  test: () => (mode === 'build' ? startTest() : stopTest()),
  undo: () => {
    if (mode !== 'build' || !undoStack.length) return;
    cancelDrag();
    redoStack.push(members);
    members = undoStack.pop(); updateBudget(); sound.erase();
  },
  redo: () => {
    if (mode !== 'build' || !redoStack.length) return;
    cancelDrag();
    undoStack.push(members);
    members = redoStack.pop(); updateBudget(); sound.place('wood');
  },
  clear: () => confirmThen('Clear the bridge?', mission.old ? 'This removes your repairs and leaves the old bridge as you found it.' : 'This removes your supports and restores the full road.', 'Clear', () => {
    commit(startMembers(mission), false); peaks = new Map(); sound.erase();
  }),
  solution: () => {
    const mine = bestBridge(), offer = mine && designText(members) !== mine.design;
    confirmThen('Show a solution?', offer ? 'Or go back to the cheapest bridge of your own that worked here. Undo brings the present one back.' : 'It replaces the bridge you built. Undo brings yours back.', 'Show solution', showSolution,
      offer && { label: `My best, ${money(mine.cost)}`, run: () => { peaks = new Map(); commit(membersOf(mine.design), false); sound.place('steel'); } });
  },
  new: () => confirmThen('Start a new river?', 'Your bridge here stays saved, but you leave this river. Its link takes you back.', 'New river', newMission),
  next: () => {
    win.close();
    loadCard.close();
    if (!mission.level) { newMission(); return; }
    const ahead = LEVELS[mission.level.index + 1];
    if (ahead) load(difficulty, ahead.seed, true); else openMap();
  },
  map: () => openMap(),
  'close-map': () => map.close(),
  free: () => load(difficulty, newRiverSeed(), true),
  wild: () => load(difficulty, newRiverSeed(true), true),
  plan: () => {
    planner ??= createPlanner(planForm, read('workshop'));
    map.close();
    workshop.showModal();
  },
  'close-plan': () => workshop.close(),
  surprise: () => planner.surprise(),
  daily: () => load(difficulty, dailySeed(), true),
  brief: () => { brief.hidden = true; },
  hint: () => showHint(),
  mirror: () => {
    if (mode !== 'build') return;
    cancelDrag();
    mirror = !mirror;
    $('[data-action="mirror"]').setAttribute('aria-pressed', String(mirror));
    say(mirror ? 'Mirror on. Both halves are built together.' : 'Mirror off.');
  },
  replay: () => replayBreak(),
  postcard: () => savePostcard($('[data-postcard]'), `bridger-${seed}`),
  overload: () => breakIt(),
  rebuild: () => { loadCard.close(); stopTest(); },
  improve: () => { win.close(); stopTest(); },
  fit: () => { camera.wide(reducedMotion.matches ? 0 : 9); afterGesture(); },
  speed: () => {
    pace = pace === 1 ? 2 : pace === 2 ? 0.5 : 1;
    const label = pace === 0.5 ? '½×' : `${pace}×`;
    $('[data-speed]').textContent = label;
    $('[data-action="speed"]').setAttribute('aria-label', `Test speed ${pace === 0.5 ? 'half' : pace === 2 ? 'double' : 'normal'}`);
  },
  help: () => { sound.engine(false); sound.weather(false); help.showModal(); },
  sound: () => {
    const on = sound.toggle();
    const button = $('[data-action="sound"]');
    button.classList.toggle('off', !on);
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', on ? 'Sound on' : 'Sound off');
  },
  share: () => copyLink(location.href, 'Link to this river copied.'),
  'share-bridge': async (button) => {
    // The message shows behind the dialog, so the button answers too.
    if (await copyLink(`${location.href}~${designText(members)}`, 'Link to your bridge copied.')) button.textContent = 'Link copied';
    setTimeout(() => { button.textContent = 'Copy link'; }, 2500);
  },
};

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-action], [data-tool], [data-level]');
  if (!button) return;
  if (busy || !survey) return;
  sound.unlock();
  if (button.dataset.level) {
    const { seed: next } = LEVELS[button.dataset.level];
    if (next === seed) map.close(); else load(difficulty, next, true);
  } else if (button.dataset.tool) setTool(button.dataset.tool);
  else actions[button.dataset.action]?.(button);
});
planForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  const go = $('[data-plan-go]'), label = go.textContent;
  // The proof can take a few seconds on a phone.
  go.disabled = true;
  go.textContent = 'Checking it can be crossed';
  let river;
  // Now and then nothing holds between two banks. Other banks do.
  for (let tries = 0; tries < 3 && seed !== river; tries++) {
    river = workshopSeed(planner.read(), randomSeed().slice(0, 3));
    await load(difficulty, river, true);
  }
  store('workshop', river);
  go.disabled = false;
  go.textContent = label;
  workshop.close();
  if (seed === river) toast('Your river is ready. Press its name to copy a link for a friend.', false, 5200);
});
document.querySelectorAll('input[name="difficulty"]').forEach((radio) => radio.addEventListener('change', () => {
  // Same river, a different budget.
  if (radio.checked && survey) load(radio.value, survey.seed);
}));
canvas.addEventListener('pointerdown', onDown);
canvas.addEventListener('pointermove', onMove);
canvas.addEventListener('pointerup', onUp);
for (const name of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, (event) => { trackFinger(event); if (pointer?.id === event.pointerId) cancelDrag(); });
}
canvas.addEventListener('wheel', (event) => {
  event.preventDefault();
  if (mode !== 'build' || busy || !mission || drag) return;
  camera.zoomAt(Math.exp(-Math.max(-60, Math.min(60, event.deltaY)) * (event.ctrlKey ? 0.012 : 0.004)), event.offsetX, event.offsetY);
  afterGesture();
}, { passive: false });
window.addEventListener('blur', cancelDrag);
canvas.addEventListener('pointerleave', (event) => { if (!pointer) { hover = null; requestFrame(); } else onMove(event); });
window.addEventListener('resize', resize);
reducedMotion.addEventListener('change', requestFrame);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    cancelDrag();
    cancelAnimationFrame(frameId);
    frameId = null;
    sound.engine(false);
    sound.weather(false);
  } else {
    last = performance.now();
    requestFrame();
  }
});
window.addEventListener('hashchange', () => {
  const target = fromHash();
  const selected = pendingSurvey || survey;
  if (!target) return;
  if (target.seed === selected?.seed && (target.difficulty === selected.difficulty || mission?.level)) {
    if (target.design && !busy) { if (win.open) win.close(); if (loadCard.open) loadCard.close(); stopTest(); history.replaceState(null, '', hashOf(difficulty, seed)); showShared(target.design); }
    return;
  }
  // An externally opened, unsurveyed legacy link gets its own startup.
  // New rivers, difficulty changes and revisits have their proofs in memory.
  if (mission && !hasSurvey(target.seed)) location.reload();
  else load(target.difficulty, target.seed, false, target.design);
});
document.addEventListener('keydown', (event) => {
  if (busy || !survey || event.defaultPrevented || event.altKey) return;
  if (event.target.isContentEditable || event.target.closest?.('input, textarea, select, dialog[open]')) return;
  const k = event.key.toLowerCase();
  if (event.metaKey || event.ctrlKey) {
    if (mode === 'build' && (k === 'z' || (k === 'y' && !event.metaKey))) {
      event.preventDefault();
      if (!event.repeat) (k === 'y' || event.shiftKey ? actions.redo : actions.undo)();
    }
    return;
  }
  const material = event.target.closest?.('[data-tool]');
  if (material && ['arrowleft', 'arrowup', 'arrowright', 'arrowdown'].includes(k)) {
    event.preventDefault();
    const step = k === 'arrowleft' || k === 'arrowup' ? -1 : 1;
    const offered = TOOLS.filter((t) => !$(`[data-tool="${t}"]`).hidden);
    setTool(offered[(offered.indexOf(material.dataset.tool) + step + offered.length) % offered.length], true);
    return;
  }
  if (mode === 'build' && ARROWS[k]) { event.preventDefault(); moveCursor(ARROWS[k]); return; }
  if (k === 'enter' && mode === 'build' && cursor && event.target === canvas) {
    event.preventDefault();
    if (!event.repeat) pressCursor();
    return;
  }
  if (k === ' ' || k === 'enter') {
    if (event.repeat) { event.preventDefault(); return; }
    if (event.target.closest?.('button, a[href], summary')) return;
    event.preventDefault(); sound.unlock(); actions.test();
    return;
  }
  if (event.repeat) return;
  if (/^[1-7]$/.test(k)) setTool(TOOLS[Number(k) - 1], !!material);
  else if (k === 'e') setTool('erase', !!material);
  else if (k === 'x') actions.mirror();
  else if (k === 'j') actions.map();
  else if (k === 'u' || k === 'backspace') { event.preventDefault(); actions.undo(); }
  else if (k === 'n' && !mission.level) actions.new();
  else if (k === 'f' && mode === 'test') actions.speed();
  else if (k === 'r') actions.replay();
  else if (mode === 'build' && (k === '+' || k === '=' || k === '-')) { camera.zoomAt(k === '-' ? 0.8 : 1.25, innerWidth / 2, view.sy(0)); afterGesture(); }
  else if (mode === 'build' && k === '0') actions.fit();
  else if (k === 'm') actions.sound();
  else if (k === 'escape') { cancelDrag(); cursor = null; }
});
help.addEventListener('click', () => sound.unlock(), { once: true });
help.addEventListener('close', () => store('seen-help', '1'));
loadCard.addEventListener('close', stopTest);
for (const dialog of [help, confirmDialog, map, workshop]) dialog.addEventListener('close', () => {
  last = performance.now();
  requestFrame();
});

for (const [mat, def] of Object.entries(MATERIALS)) {
  const price = document.querySelector(`[data-price="${mat}"]`);
  if (price) price.textContent = `$${def.cost}/m`;
}
if (!sound.enabled) { const b = $('[data-action="sound"]'); b.classList.add('off'); b.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-label', 'Sound off'); }
resize();
const firstRiver = fromHash() ?? {
  difficulty: read('difficulty') || 'medium',
  seed: read('mode') === 'free' ? `v2-${randomSeed()}` : nextLevel(LEVELS).seed,
};
function startGame() {
  const target = fromHash() ?? firstRiver;
  load(target.difficulty, target.seed, false, target.design);
}
$('[data-retry]').addEventListener('click', startGame);
startGame();

// Read-only handles for the browser checks in tests/.
window.bridger = { get mission() { return mission; }, get view() { return view; }, get members() { return members; }, get sim() { return sim; } };
