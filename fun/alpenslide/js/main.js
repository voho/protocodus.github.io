/* Alpenslide: the screens, the loop, and what is drawn in each. */
import * as THREE from 'three';
import { loadWorld } from './world.js';
import { createRun, courseOf, readTape, readFall, showTape, medalFor, SPLITS, MEDALS, FALL_POINTS } from './run.js';
import { createSled, STEP } from './physics.js';
import { createPilot } from './pilot.js';
import { createRider } from './rider.js';
import { createCameras } from './camera.js';
import { createSpray } from './spray.js';
import { createPost } from './post.js';
import { createSnowfall } from './snowfall.js';
import { createConfetti } from './confetti.js';
import { createAudio } from './audio.js';
import { createGuide } from './guide.js';
import { createInput } from './input.js';
import { createHud, clockText, gapText } from './hud.js';
import { clock } from './light.js';
import { venue, weather, windAt, addressOf, RUNS, WEATHERS } from './weather.js';
import { createFramePacer } from '../../alpen/js/frame-pacer.js';

const $ = (name) => document.querySelector(`[data-${name}]`);
// Each run keeps its own best, in whatever weather it was slid.
const STORE = venue.key === 'stmoritz' ? 'alpenslide-best-2' : `alpenslide-best-2-${venue.key}`;
const LEVEL = 'alpenslide-level';
const LEVELS = { easy: 'The ice forgives: only a wall\'s lip can throw you', medium: 'Steer, or a wall will knock you off the sled', hard: 'The ice forgives nothing: let go and you are off, more than once' };
const body = document.body;

// Each level keeps its own best; medium's is where the only one used to be.
const store = (level) => (level === 'medium' ? STORE : `${STORE}-${level}`);
function readLevel() {
  try { const level = localStorage.getItem(LEVEL); return level in LEVELS ? level : 'medium'; } catch { return 'medium'; }
}
function readBest(level) {
  try { return JSON.parse(localStorage.getItem(store(level))); } catch { return null; }
}
// The falls of a run, for its ghost: centimetres are enough, and a run that is mostly falls keeps none.
function keepFalls(falls) {
  return falls.length > 4 ? [] : falls.map(({ from, frames }) => ({ from, frames: frames.map((f) => Array.from(f, (v) => Math.round(v * 100) / 100)) }));
}
function saveBest(run) {
  // Three decimals are a millimetre on the ice and a tenth of the size.
  const tape = Array.from(run.tape, (v) => Math.round(v * 1000) / 1000);
  try { localStorage.setItem(store(run.level), JSON.stringify({ time: run.time, splits: run.splits, top: run.top, tape, falls: keepFalls(run.falls) })); } catch { /* a full or closed store costs the ghost, not the game */ }
}

function track(event, parameters) {
  window.protocodusAnalytics?.track(event, { game_name: 'alpenslide', game_mode: 'time_trial', level: venue.key === 'stmoritz' ? 'st_moritz' : venue.key, weather: weather.key, ...parameters });
}

async function boot() {
  const canvas = document.getElementById('stage');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.08, 60000);
  const progress = (share) => {
    const percent = Math.round(share * 100);
    $('loading-fill').style.width = `${percent}%`;
    $('loading-bar').setAttribute('aria-valuenow', percent);
    $('loading-label').textContent = `Preparing the ice · ${percent}%`;
  };

  const world = await loadWorld(renderer, scene, progress);
  const { track: ice, line, sky, ground, forest, village } = world;
  const rider = createRider(world.rider), rival = createRider(world.rider);
  const spray = createSpray(), snowfall = createSnowfall(), post = createPost(renderer), audio = createAudio();
  const cameras = createCameras(ice, camera, ground.height), hud = createHud(ice);
  const guide = createGuide(ice, line);
  const confetti = createConfetti();
  scene.add(rider.group, rival.group, spray.points, spray.powder, snowfall.points, guide.mesh, confetti.points);

  // The best run slides along as a figure of pale light.
  const shade = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uSeen: { value: 0 } },
    vertexShader: `#include <common>\n#include <skinning_pars_vertex>\nvarying float vRim;
      void main() {
        #include <beginnormal_vertex>\n#include <skinbase_vertex>\n#include <skinnormal_vertex>\n#include <defaultnormal_vertex>\n#include <begin_vertex>\n#include <skinning_vertex>
        vec4 at = modelViewMatrix * vec4(transformed, 1.0);
        vRim = 1.0 - abs(dot(normalize(transformedNormal), normalize(at.xyz)));
        gl_Position = projectionMatrix * at;
      }`,
    fragmentShader: 'varying float vRim; uniform float uSeen; void main() { gl_FragColor = vec4(vec3(0.75, 1.5, 2.0), uSeen * (0.16 + 0.75 * vRim * vRim)); }',
  });
  rival.group.traverse((o) => { if (o.isMesh) { o.material = shade; o.castShadow = false; } });
  rival.group.visible = false;

  ice.ground = ground.height;            // where a slider who leaves the run comes down
  ice.trunks = forest.trunks;            // and what stands in their way there
  let level = readLevel();
  const run = createRun(ice, line, level), film = createSled(ice);
  const pilot = createPilot(ice), idle = { steer: 0, toes: 0 };

  /* A slider with no run of their own yet chases the pilot's, slowed to the bronze time. */
  function slide(wind) {
    const trial = createRun(ice, line), drive = createPilot(ice);
    let side = -1, next = 0;
    ice.wind = wind;
    for (let time = 0; trial.phase !== 'done' && time < 120; time += STEP) {
      if (time >= next && (trial.phase === 'block' || trial.phase === 'push')) { trial.foot(side = -side); next += 1 / 8; }
      trial.advance(STEP, drive(trial.sled, STEP));
    }
    return trial;
  }
  /* The medals allow for the day's wind: what its steady part costs the pilot, to the half second. */
  if (weather.wind > 2) {
    const a = weather.towards * Math.PI / 180, still = slide(null).time;
    ice.handicap = Math.round((slide([Math.sin(a) * weather.wind, -Math.cos(a) * weather.wind]).time - still) * 2) / 2;
    courseOf(ice, line);
  }
  function pacer() {
    const trial = slide(null);
    const quick = trial.time / MEDALS.at(-1)[1];
    return { tape: trial.tape, quick, splits: trial.splits.map((t) => t / quick) };
  }
  let screen = 'loading', mode = 'chase', best = readBest(level);
  let setter = best ? null : pacer();
  let tape = null, falls = null, tapeTime = 0, cardIn = 0, time = 0, shown = {};
  const fallen = new Float32Array(FALL_POINTS * 3), ghostFallen = new Float32Array(FALL_POINTS * 3);

  const levelButtons = [...document.querySelectorAll('[data-level]')];
  function paintLevel() {
    for (const button of levelButtons) button.setAttribute('aria-pressed', String(button.dataset.level === level));
    $('level-note').textContent = LEVELS[level];
  }
  function setLevel(name) {
    if (!(name in LEVELS) || name === level || screen !== 'title') return;
    level = name;
    try { localStorage.setItem(LEVEL, level); } catch { /* the choice lasts the visit */ }
    run.setLevel(level);
    best = readBest(level);
    if (!best && !setter) setter = pacer();
    paintLevel(); paintBest();
  }

  // One curtain is the menu, the pause and the result; off it, the ride and its HUD.
  const curtain = document.querySelector('.curtain'), PLACE = `Skeleton · ${venue.place}`;
  const CURTAIN = { loading: 'start', title: 'start', pause: 'paused', result: 'result' };
  const show = (name) => {
    screen = name;
    curtain.classList.toggle('on', name !== 'run');
    hud.show(name === 'run');
    if (name === 'run') { document.activeElement?.blur(); return; }
    curtain.dataset.screen = CURTAIN[name];
    if (name !== 'result') $('eyebrow').textContent = PLACE;
    curtain.querySelector('.drop-in').focus({ preventScroll: true });
  };
  const capital = (word) => `${word[0].toUpperCase()}${word.slice(1)}`;
  const stat = (label, value, unit = '') => `<p><span>${label}</span><strong>${value}${unit && ` <small>${unit}</small>`}</strong></p>`;

  function paintBest() {
    $('best').innerHTML = (best ? stat('Your best', clockText(best.time)) : '') + MEDALS.map(([name, limit]) => stat(capital(name), clockText(limit))).join('');
    hud.best(best?.time);
  }

  function begin(action) {
    run.reset();
    rider.caked.value = 0;
    tape = falls = null; cardIn = 0;
    hud.reset();
    cameras.cut(); post.cut();
    input.calm();
    audio.start();
    audio.announce(1.6);
    audio.bell();
    show('run');
    hud.say('On the block', { keyboard: 'Tap ← → ← → to sprint', touch: 'Tap left, right, left, right to sprint', gamepad: 'LB, RB, LB, RB to sprint' }[input.device]);
    track('game_start', { action });
  }

  function toTitle() {
    run.reset();
    tape = falls = null;
    cameras.cut(); post.cut();
    audio.rest();
    paintBest();
    show('title');
    demo();
  }

  /* Behind the menu the pilot rides, already on the sled. */
  function demo() {
    run.phase = 'ride'; run.on = 1;
    run.sled.place(210, 0, 17);
  }

  /* A slider thrown off the run turns over and over, and the sled goes its own way. */
  const roll = new THREE.Euler();
  function thrown(rig, turned) {
    if (!turned && !rig.loose) return;
    rig.loose = turned > 0;
    const away = Math.min(3.2, turned * 0.28);
    rig.figure.quaternion.setFromEuler(roll.set(turned * 0.83, turned * 0.31, turned));
    rig.figure.position.set(0, turned ? 0.25 : 0, 0);
    rig.sled.quaternion.setFromEuler(roll.set(turned * 0.4, turned * 1.3, turned * 0.6));
    rig.sled.position.set(away * 0.8, 0, away);
  }

  function result() {
    const medal = medalFor(run.time), old = best;
    $('eyebrow').textContent = medal ? `${capital(medal)} medal` : 'Finish';
    if (medal) body.dataset.medal = medal; else delete body.dataset.medal;
    $('final').textContent = clockText(run.time);
    const goal = MEDALS.filter(([, limit]) => run.time > limit).pop();
    $('verdict').textContent = old && run.time >= old.time ? `${(run.time - old.time).toFixed(2)} s off your best, ${clockText(old.time)}.`
      : goal ? `${old ? `Your best by ${(old.time - run.time).toFixed(2)} s. ` : ''}${(run.time - goal[1]).toFixed(2)} s from ${goal[0]}.` : 'Your best, and nothing left above it but the clock.';
    $('splits').innerHTML = hud.table(run.splits, old?.splits);
    $('facts').innerHTML = stat('Push', Math.round(run.start * 3.6), 'km/h') + stat('Top speed', Math.round(run.top * 3.6), 'km/h') + stat('Hardest', run.peak.toFixed(1), 'g')
      + stat('Wall hits', run.slams) + (run.crashes ? stat('Off the run', run.crashes) : '');
    if (!old || run.time < old.time) { saveBest(run); best = { time: run.time, splits: run.splits.slice(), top: run.top, tape: run.tape.slice(), falls: keepFalls(run.falls) }; }
    track('game_end', { result: run.crashes ? 'finish_after_crash' : 'finish', score: Math.round(run.time * 100), duration_seconds: Math.round(run.since) });
    tape = run.tape; falls = run.falls; tapeTime = 0;
    cameras.cut(); post.cut();
    show('result');
  }

  /* The menu's two choices, each a link: another run or another sky is another page of the game. */
  const choice = (label, table, now, to) => `<p><span>${label}</span>${Object.entries(table).map(([key, { name, note }]) =>
    `<a href="${to(key)}"${key === now ? ' aria-current="true"' : ''}${note ? ` title="${note}"` : ''} data-analytics-cta="curtain_${label.toLowerCase()}_${key}">${name}</a>`).join('')}</p>`;
  $('choices').innerHTML = choice('Run', RUNS, venue.key, (key) => addressOf(key)) + choice('Weather', WEATHERS, weather.key, (key) => addressOf(undefined, key));
  for (const label of document.querySelectorAll('[data-place]')) label.textContent = venue.name;
  $('tagline').innerHTML = `Head first down the ice${venue.key === 'stmoritz' ? ' from St. Moritz to Celerina' : ` of ${venue.place}`}. <br>${ice.finish.toLocaleString('en')} metres, and only your shoulders to steer with.`;
  ice.wind = windAt(0);

  const act = (name) => {
    if (name === 'mute') { sound(audio.toggle()); return; }
    if (name in LEVELS) { setLevel(name); return; }
    if (screen === 'loading') return;
    if (name === 'go') {
      if (screen === 'run') run.dive();
      else if (screen === 'pause') act('pause');
      else begin(screen === 'result' ? 'retry' : 'start');
    } else if (name === 'restart') { if (screen !== 'title') begin('restart'); }
    else if (name === 'title') toTitle();
    else if (name === 'camera') { mode = mode === 'chase' ? 'helmet' : 'chase'; cameras.cut(); post.cut(); }
    else if (name === 'pause') {
      if (screen === 'run') { show('pause'); audio.sleep(); input.calm(); stale = true; }
      else if (screen === 'pause') { show('run'); audio.wake(); }
    } else if ((name === 'left' || name === 'right') && screen === 'run' && (run.phase === 'block' || run.phase === 'push')) {
      run.foot(name === 'left' ? -1 : 1);
      audio.foot(name === 'left' ? -1 : 1);
    }
  };
  const input = createInput(act);
  function sound(off) {
    document.querySelector('[data-do="mute"]').setAttribute('aria-pressed', String(off));
    $('muted').hidden = !off;
  }
  sound(audio.muted);
  for (const button of document.querySelectorAll('[data-do]')) button.addEventListener('click', () => act(button.dataset.do));
  for (const button of levelButtons) button.addEventListener('click', () => act(button.dataset.level));
  paintLevel();
  // The whole menu is its main button, as the hint under it says.
  curtain.addEventListener('click', (e) => { if (!e.target.closest('a, button, details')) act('go'); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && screen === 'run') act('pause'); });

  // ---- size and pace: fewer pixels before fewer frames
  let scale = 1, slow = 0, quick = 0, stale = true;
  function resize() {
    stale = true;
    const ratio = Math.min(devicePixelRatio || 1, 1.75) * scale;
    renderer.setPixelRatio(1);
    const w = Math.max(2, Math.round(innerWidth * ratio)), h = Math.max(2, Math.round(innerHeight * ratio));
    renderer.setSize(w, h, false);
    post.size(w, h);
    snowfall.size(h); confetti.size(h);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    spray.material.uniforms.uScale.value = h;
    post.cut();
  }
  window.addEventListener('resize', resize);
  function watchPace(raw) {
    if (raw > 0.2) return;
    slow += raw > 0.0215 ? 1 : -slow * 0.05;
    quick = raw < 0.0175 ? quick + 1 : 0;
    if (slow > 40 && scale > 0.5) { scale = Math.max(0.5, scale * 0.86); slow = 0; quick = 0; resize(); if (scale < 0.75) { forest.thin(); post.lean(); } }
    else if (quick > 900 && scale < 1) { scale = Math.min(1, scale * 1.1); quick = 0; resize(); }
  }

  const middle = new THREE.Vector3(), ahead = new THREE.Vector3();
  let windShown = 0;
  $('wind').textContent = weather.key === 'clear' ? '' : weather.name;
  let won = 0;
  const nearest = [0, 0];
  const nearCrowd = (x, z) => {
    let d = 1e9;
    for (let i = 0; i < village.crowd.length; i += 4) { const [a, , b] = village.crowd[i], to = (a - x) ** 2 + (b - z) ** 2; if (to < d) { d = to; nearest[0] = a; nearest[1] = b; } }
    return Math.max(0, 1 - Math.sqrt(d) / 45);
  };
  /* What the sound needs to know of this frame. Filmed, the sled is heard from the camera: far off, going by, gone. */
  let heardFrom = 0, closing = 0;
  function listen(dt, state, control, filmed, cut, rival) {
    const { sled } = state, at = camera.position, m = camera.matrixWorld.elements;
    const right = (x, z) => { const k = Math.hypot(x, z) || 1; return (x * m[0] + z * m[2]) / k; };
    const near = nearCrowd(sled.pos[0], sled.pos[2]);
    let ear = null;
    if (filmed) {
      const distance = Math.hypot(sled.pos[0] - at.x, sled.pos[1] - at.y, sled.pos[2] - at.z);
      closing += ((cut || !dt ? 0 : Math.max(-50, Math.min(50, (distance - heardFrom) / dt))) - closing) * (cut ? 1 : 0.25);
      heardFrom = distance;
      ear = { distance, closing, pan: right(sled.pos[0] - at.x, sled.pos[2] - at.z) };
    }
    // A railway bridge overhead, and the nearest loudspeaker.
    let under = 0, speaker = 0, speakerSide = 0;
    for (const s of village.bridges || []) under = Math.max(under, 1 - Math.abs(sled.s - s) / 9);
    for (const [s, where] of village.speakers || []) { const k = 1 - Math.abs(sled.s - s) / 50; if (k > speaker) { speaker = k; speakerSide = filmed ? 0 : where * Math.sign(s + 6 - sled.s); } }
    // The day's weather, where there is any: the wind along the run (east and south, m/s) and the snow in the air.
    const blown = ice.wind, sky = window.alpenslide?.weather;
    const gale = blown ? Math.hypot(blown[0], blown[1]) : 1.2, headwind = blown && !sled.off ? -(blown[0] * sled.dir[0] + blown[1] * sled.dir[2]) : 0;
    // Thrown over the wall a slider flies; knocked off the sled in the run (`spilled`, where the physics has it) they slide on down the ice.
    const airborne = sled.off && !sled.rest && !(sled.plough > 0) && !sled.spilled;
    audio.update(dt, {
      riding: sled.air > 0 || sled.off ? 0 : 0.3 + 0.7 * state.on, speed: sled.speed, load: sled.load, rub: sled.off ? 0 : sled.rub, side: sled.q, yaw: sled.yaw,
      toes: control.toes, plough: sled.off ? sled.plough || 0 : 0, fall: airborne ? sled.speed : 0, tumble: sled.tumble || 0, slide: sled.off && !sled.rest && !airborne && !(sled.plough > 0) ? sled.speed : 0,
      strain: sled.level && Number.isFinite(sled.level.seat) && !sled.off ? Math.abs(sled.shift || 0) / sled.level.seat : 0,
      wind: Math.min(1, gale / 11), headwind, snowing: Math.max(0, ((sky?.fall ?? 0) - 0.3) / 0.7), under: sled.off ? 0 : under, speaker, speakerSide, near, crowdSide: right(nearest[0] - at.x, nearest[1] - at.z),
      inside: !filmed && !sled.off && mode === 'helmet', level: screen === 'title' ? 0.55 : 1, ear, rival,
    });
  }
  const lineAt = (s) => line.q[Math.min(line.q.length - 1, Math.round(s / line.step))];

  const swing = [0, 0], bounce = [0, 0];      // the trailing legs, sideways and up: where and how fast
  let stepped = 0, landed = 9;      // the last stride that chipped the ice, and how long the slider has lain on the sled
  function dust(state, dt, toes) {
    const { sled } = state, v = sled.speed;
    // Out of the run it is snow, and a body going through it leaves a cloud standing.
    if (sled.plough > 1.5) spray.puff(sled.plough * 1.2, dt, sled.pos, sled.dir.map((d) => d * sled.plough * 0.3), 0.8, 0.55, 1.4, 0.45);
    // In the run a body on its suit scrapes up a little of what the runners do.
    if (state === run && run.doll.live && !sled.plough && sled.speed > 5 && run.doll.age > 0.3) spray.puff(sled.speed * 0.5, dt, sled.pos, sled.dir.map((d) => d * sled.speed * 0.2), 0.5, 0.3, 0.9, 0.25);
    // Sprinting, the spikes chip the ice as each foot lands: the left as the stride comes round, the right half way.
    const step = Math.floor(state.stride / Math.PI);
    if (step !== stepped && state.on === 0 && v > 1) {
      const { dir, up } = sled, out = step % 2 ? 0.33 : 0.55, right = [up[1] * dir[2] - up[2] * dir[1], up[2] * dir[0] - up[0] * dir[2], up[0] * dir[1] - up[1] * dir[0]];
      spray.throw(24 + v * 3, 1, sled.pos.map((p, i) => p + right[i] * out - dir[i] * 0.3 + up[i] * 0.03), dir.map((d, i) => d * (v - 2) + up[i] * 1.3), 1.1, 0.025, 0.4);
    }
    stepped = step;
    if (v < 4 || sled.air > 0) return;
    const at = sled.pos, back = (k) => at.map((p, i) => p + sled.dir[i] * k + sled.up[i] * 0.04), way = sled.dir.map((d, i) => d * v * 0.45 + sled.up[i] * 1.1);
    spray.throw(v * (3 + Math.abs(sled.yaw) * 90), dt, back(-0.45), way, 0.7, 0.03, 0.45);
    // What the runners shave off hangs behind as a thin mist, thicker when the sled is askew and cutting.
    const fast = Math.min(1, (v - 12) / 22);
    if (fast > 0) spray.puff(10 + 26 * fast + Math.abs(sled.yaw) * 400, dt, back(-0.9), way.map((w) => w * 0.55), 0.5, 0.16, 0.55, (0.12 + Math.abs(sled.yaw) * 2.2) * fast);
    if (sled.rub > 0.1) spray.throw(220 * sled.rub, dt, back(0.1), way, 1.6, 0.03, 0.45);
    if (toes > 0.1) { spray.throw(260 * toes, dt, back(-1.35), way, 1.1, 0.03, 0.5); spray.puff(toes * Math.min(1, v / 20) * 14, dt, back(-1.5), way.map((w) => w * 0.5), 0.4, 0.35, 0.8, 0.3 * toes); }
    if (sled.slam) spray.throw(70, 1, back(0), way, 3, 0.05, 0.7);
  }

  function pace(dt) {
    let state = run, control = idle;
    if (screen === 'run' || screen === 'title') {
      if (screen === 'title') {
        control = run.sled.s > ice.finish ? { steer: 0, toes: 1 } : pilot(run.sled, dt);
        if (run.phase === 'stopped') { run.reset(); demo(); cameras.cut(); }
      } else {
        control = input.read(dt);
        // Past the finish the slider brakes without being told.
        if (run.phase === 'done') control = { steer: control.steer, toes: 1 };
      }
      const before = run.phase;
      for (const [what, a, b] of run.advance(dt, control)) {
        if (screen === 'title') continue;
        if (what === 'slam') {
          audio.thud(a, { snow: run.sled.off && run.sled.plough > 0, body: run.sled.off, side: run.sled.q }); cameras.knock(a); input.rumble(0.5 + a * 0.5, 0.6);
          if (run.sled.off) { spray.throw(900 * a, 0.1, run.sled.pos, [0, 2.5, 0], 3.5, 0.08, 1.1); spray.puff(3 + 5 * a, 1, run.sled.pos, [0, 1.2, 0], 2, 0.75, 2, 0.7); }
        }
        else if (what === 'on') { audio.thud(0.35); hud.say('On the sled', { keyboard: '← → to steer. Small touches', touch: 'Left and right to steer. Small touches', gamepad: 'Left stick to steer. Small touches' }[input.device] + (best && medalFor(best.time) ? '' : '. Keep to the blue line'), best ? 2 : 4.5); }
        else if (what === 'split') { hud.split(b - (best || setter).splits[a]); audio.beep(a === SPLITS.length - 1); audio.pass(); }
        else if (what === 'finish') { if (medalFor(a)) { audio.pop(); confetti.burst([[15, 3], [15, -3], [45, 3], [45, -3], [80, 3], [80, -3]].map(([on, k]) => { const c = ice.centre(ice.finish + on); return [c.x - c.fz * k, c.y + 1, c.z + c.fx * k]; })); } audio.finish(medalFor(a)); audio.cheer(medalFor(a) ? 1 : 0.6); hud.say(medalFor(a) ? `${capital(medalFor(a))} medal` : 'Finish', clockText(a), 4); cardIn = 4; }
        else if (what === 'paddle') hud.say('Out of speed', 'Paddling along by hand', 3, 'warn');
        else if (what === 'crash') {
          audio.thud(1); audio.clatter(); audio.gasp(); cameras.knock(0.8); input.rumble(1, 1);
          rider.caked.value = b === 'lip' ? 0.8 : 0.25;
          hud.say('Thrown off', { lip: 'Off the run!', wall: 'The wall knocked you off the sled', askew: 'The sled went sideways and rolled', drop: 'Too hard a landing' }[b], 2.5, 'bad');
        }
        else if (what === 'back') { cameras.cut(); post.cut(); landed = 0; hud.say('Back on the ice, and slower', 'Steer down the wall before it throws you', 4.5, 'warn'); }
      }
      if (before === 'block' && run.phase === 'push') hud.say('Sprint', 'Faster! Left, right, left, right', 3.5);
      if (screen === 'run' && cardIn > 0 && (cardIn -= dt) <= 0) { result(); return { sled: run.sled, phase: 'cut', on: 1, stride: 0 }; }
    } else if (screen === 'result' && tape) {
      tapeTime += dt;
      const at = readTape(tape, tapeTime, shown);
      if (!at) { tapeTime = 0; cameras.cut(); return pace(0); }
      showTape(film, at);
      state = { sled: film, phase: 'film', on: at.on, stride: at.stride, fall: readFall(falls, tapeTime, fallen) };
      if (state.fall) {
        // The cameras follow the body, as they did when it happened.
        for (let k = 0; k < 3; k++) film.pos[k] = (fallen[9 + k] + fallen[12 + k] + fallen[3 + k] + fallen[6 + k]) / 4;
      }
      control = { steer: at.steer, toes: 0 };
    }
    state.control = control;
    return state;
  }

  function frame(raw) {
    const dt = Math.min(raw, 0.05), still = screen === 'pause';
    if (!still) {
      time += dt; clock.value = time;
      // The wind of the moment: it carries the snow in the air, and the sled feels it in the face or the back.
      ice.wind = windAt(time);
      snowfall.blow(ice.wind, dt);
      // A gale shakes the slider about, harder in the gusts.
      if (weather.wind > 8 && screen === 'run') cameras.knock(dt * 0.6 * (ice.wind[0] ** 2 + ice.wind[1] ** 2) / 100);
    }
    const state = pace(still ? 0 : dt), { sled } = state, control = state.control || idle;
    const filmed = screen === 'title' || (screen === 'result' && tape);

    // Past the finish with a medal: the result card comes up four seconds later, long before the sled is slow.
    won += ((!filmed && run.phase !== 'ride' && state.on === 1 && medalFor(run.time) && sled.s > ice.finish ? 1 : 0) - won) * Math.min(1, dt * 5);
    // A slider off the sled is their own joints, live or on the tape.
    const fall = state === run && run.doll.live ? run.doll.points : state.fall;
    if (!sled.off) rider.caked.value = Math.max(0, rider.caked.value - dt * sled.speed * 0.0025);
    if (fall) rider.rag(fall);
    else {
      rider.place(sled.pos, sled.dir, sled.up); thrown(rider, sled.tumble);
      // Knocked across the saddle, the body is seen there, hanging off the side it was thrown to, until it is back.
      if (!sled.off) { rider.figure.position.x = -(sled.shift || 0) * (state.on || 0); rider.figure.rotation.z = (sled.shift || 0) * 1.1 * (state.on || 0); }
    }
    if (fall) { /* the joints are the pose */ } else if (sled.off) rider.pose({ on: 0.72, stride: time * 6, time, flail: sled.rest ? 0 : Math.min(1, 0.25 + sled.speed / 14) });
    else {
      landed = state.on < 1 ? 0 : landed + dt;
      // The legs hang loose behind the saddle: they swing out when the sled turns under them or a wall knocks it,
      // and bounce as the ice presses and lets go. Two springs, stepped no coarser than they can take.
      for (let left = Math.min(dt, 0.1); left > 0; left -= 1 / 120) {
        const h = Math.min(left, 1 / 120);
        swing[1] += ((-(sled.yaw || 0) * 2.2 - (sled.shift || 0) * 1.5 - swing[0]) * 150 - swing[1] * 9) * h; swing[0] += swing[1] * h;
        bounce[1] += (((1 - sled.load) * 0.05 - bounce[0]) * 260 - bounce[1] * 11) * h; bounce[0] += bounce[1] * h;
      }
      rider.pose({ on: state.on, stride: state.stride, pace: Math.min(1, sled.speed / 12), steer: control.steer, toes: control.toes, load: sled.load, shake: Math.min(1, sled.speed / 30), time, cheer: won, landed, swing: Math.max(-0.5, Math.min(0.5, swing[0])), bounce: Math.max(-0.25, Math.min(0.25, bounce[0])) });
    }
    if (!still) dust(state, dt, control.toes);
    confetti.update(still ? 0 : dt);

    let cut = false;
    if (filmed) cut = cameras.televise(sled, dt);
    else if (sled.off) { if (!still) cameras.watch(sled.pos, dt); }
    else if (!still) cameras.follow(sled, mode, dt, { on: state.on, time });
    if (cut) post.cut();
    rider.helmet.visible = filmed || sled.off || mode === 'chase' || state.on < 0.9;

    const ghost = screen === 'run' && run.phase !== 'block' && readTape((best || setter).tape, (run.since - run.pushed) * (best ? 1 : setter.quick), shown);
    rival.group.visible = !!ghost;
    guide.update(sled.s, screen === 'run' && !filmed && !sled.off && !(best && medalFor(best.time)), dt);
    if (ghost) {
      showTape(film, ghost);
      // A best run with a fall in it falls again, joint for joint.
      const fell = best && readFall(best.falls, run.since - run.pushed, ghostFallen);
      if (fell) rival.rag(fell);
      else {
        rival.place(film.pos, film.dir, film.up);
        thrown(rival, film.tumble);
        rival.pose({ on: ghost.on, stride: ghost.stride, pace: Math.min(1, film.speed / 12), steer: ghost.steer, load: 1, time });
      }
      shade.uniforms.uSeen.value = Math.min(1, Math.max(0, (Math.abs(ghost.s - sled.s) - 1.5) / 4));
    }

    // On a wide screen the card covers the left, so the picture moves over.
    if (filmed && innerWidth > 640) camera.setViewOffset(innerWidth, innerHeight, -250, 0, innerWidth, innerHeight);
    else if (camera.view?.enabled) camera.clearViewOffset();
    camera.updateMatrixWorld();
    middle.copy(camera.position).lerp(rider.group.position.lengthSq() ? rider.group.position : camera.position, 0.5);
    sky.follow(middle.x + (camera.position.x - middle.x) * -0.6, middle.y, middle.z + (camera.position.z - middle.z) * -0.6);
    forest.update(camera.position, camera.getWorldDirection(ahead));
    village.update(camera.position, rider.group.position, dt);
    if (!still) spray.update(dt, camera, time);
    const quickness = filmed ? 0 : Math.min(1, sled.speed / 42), press = filmed ? 0 : Math.max(0, Math.min(1, (sled.load - 3.2) / 3));
    post.render(scene, camera, dt, quickness, press * (state.on || 0), !filmed && !sled.off && mode === 'helmet' ? Math.max(0, ((state.on || 0) - 0.8) * 5) : 0, filmed ? cameras.focus : 0);

    // The board past the finish shows the clock, whoever is sliding.
    if (screen === 'run' || screen === 'title') village.score(screen === 'title' ? venue.board : medalFor(run.time) && run.phase === 'done' ? `${medalFor(run.time).toUpperCase()} MEDAL` : 'ALPENSLIDE',
      run.phase === 'done' || run.phase === 'stopped' ? clockText(run.time) : clockText(Math.floor(run.time * 10) / 10).slice(0, -1), `${Math.round((run.phase === 'done' || run.phase === 'stopped' ? run.top : sled.speed) * 3.6)} KM/H`);
    if (screen === 'run') {
      hud.update(run, lineAt(sled.s), dt);
      if (weather.wind > 2 && (windShown -= dt) < 0) {
        windShown = 0.5;
        const on = ice.wind[0] * sled.dir[0] + ice.wind[1] * sled.dir[2], speed = Math.hypot(ice.wind[0], ice.wind[1]);
        $('wind').textContent = `${Math.abs(on) < speed * 0.45 ? 'Crosswind' : on < 0 ? 'Headwind' : 'Tailwind'} ${Math.round(speed * 3.6)} km/h`;
      }
      // The run through the pad: the hum of the runners, the weight of a bend, a wall rubbed along.
      if (state.on === 1 && !sled.off && sled.air === 0) {
        const fast = Math.min(1, sled.speed / 40);
        input.rumble(Math.max(0, sled.load - 2.5) * 0.09 + sled.rub * 0.35 + Math.abs(sled.shift) * 3, fast * fast * 0.22 + sled.rub * 0.4 + control.toes * 0.3);
        // Most of the way to being thrown: say so while there is still time to let the sled settle.
        if (Math.abs(sled.shift) > sled.level.seat * 0.7) hud.say('Hold on', 'One more knock like that and you are off', 1.2, 'warn');
      }
    }
    if (!still) {
      listen(dt, state, control, filmed, cut, ghost && ghost.on > 0.9 && !sled.off ? { ahead: ghost.s - sled.s, speed: ghost.speed || 0 } : null);
    }
  }

  resize();
  toTitle();
  // Every shader is built here, behind the loading picture, rather than in the first bend.
  rival.group.visible = true;
  await renderer.compileAsync(scene, camera);
  rival.group.visible = false;
  frame(0.016);
  // The standing shadows, drawn once: the ground casts in them, the slider does not.
  rider.group.visible = false;
  sky.wide.shadow.needsUpdate = true;
  frame(0.016);
  rider.group.visible = true;
  for (const mesh of world.land) mesh.castShadow = false;
  progress(1);
  $('loading').hidden = true;
  // The loading picture gives way to the run itself, and the menu gains its buttons.
  body.classList.add('ready', 'loaded');
  curtain.querySelector('.drop-in').focus({ preventScroll: true });

  // Alpen's pacing: a panel faster than sixty a second is not a reason to draw more.
  const skip = createFramePacer(17.2);
  let last = 0;
  renderer.setAnimationLoop((now) => {
    input.poll();
    // A paused run is not drawn twice, unless the window has changed under it.
    if (screen === 'pause' && !stale) { last = 0; return; }
    if (skip(now, last)) return;
    stale = false;
    const raw = last ? Math.max(0.0005, (now - last) / 1000) : 0.016;
    last = now;
    frame(raw);
    watchPace(raw);
  });
  // For the checks, and for tools/stills.mjs: what a picture is taken with.
  window.alpenslide = { run, rider, act, frame, renderer, scene, camera, post, line, venue, weather, track: ice, get screen() { return screen; } };
}

boot().catch((error) => {
  console.error(error);
  const webgl = !!document.createElement('canvas').getContext('webgl2');
  $('loading').classList.add('failed');
  $('loading-label').textContent = webgl ? 'The run could not be loaded · try reloading' : 'Alpenslide needs WebGL 2 · try another browser, or turn on hardware acceleration';
  body.classList.toggle('no-webgl', !webgl);
});
