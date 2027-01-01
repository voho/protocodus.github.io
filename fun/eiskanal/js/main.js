/* Eiskanal: the screens, the loop, and what is drawn in each. */
import * as THREE from 'three';
import { loadWorld } from './world.js';
import { createRun, readTape, medalFor, SPLITS, MEDALS } from './run.js';
import { createSled } from './physics.js';
import { createPilot } from './pilot.js';
import { createRider } from './rider.js';
import { createCameras } from './camera.js';
import { createSpray } from './spray.js';
import { createPost } from './post.js';
import { createAudio } from './audio.js';
import { createInput } from './input.js';
import { createHud, clockText, gapText } from './hud.js';
import { clock } from './light.js';

const $ = (name) => document.querySelector(`[data-${name}]`);
const STORE = 'eiskanal-best';
const body = document.body;

function readBest() {
  try { return JSON.parse(localStorage.getItem(STORE)); } catch { return null; }
}
function saveBest(run) {
  // Three decimals are a millimetre on the ice and a tenth of the size.
  const tape = Array.from(run.tape, (v) => Math.round(v * 1000) / 1000);
  try { localStorage.setItem(STORE, JSON.stringify({ time: run.time, splits: run.splits, top: run.top, tape })); } catch { /* a full or closed store costs the ghost, not the game */ }
}

function track(event, parameters) {
  window.protocodusAnalytics?.track(event, { game_name: 'eiskanal', game_mode: 'time_trial', level: 'st_moritz', ...parameters });
}

async function boot() {
  const canvas = document.getElementById('stage');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.08, 60000);
  const bar = $('bar'), startButton = $('start');
  const progress = (share) => { bar.firstElementChild.style.transform = `scaleX(${share})`; bar.setAttribute('aria-valuenow', Math.round(share * 100)); };

  await document.fonts.load('600 40px "Barlow Condensed"').catch(() => {});
  const world = await loadWorld(renderer, scene, progress);
  const { track: ice, line, sky, ground, forest, village } = world;
  const rider = createRider(world.rider), rival = createRider(world.rider);
  const spray = createSpray(), post = createPost(renderer), audio = createAudio();
  const cameras = createCameras(ice, camera, ground.height), hud = createHud(ice);
  scene.add(rider.group, rival.group, spray.points);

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

  const run = createRun(ice), film = createSled(ice);
  const pilot = createPilot(ice), idle = { steer: 0, toes: 0 };
  let screen = 'loading', mode = 'chase', best = readBest(), wrecked = null;
  let tape = null, tapeTime = 0, cardIn = 0, time = 0, shown = {};

  const show = (name) => {
    screen = name;
    body.dataset.screen = name;
    if (name !== 'run') document.querySelector(`[data-card="${name}"] .main`)?.focus({ preventScroll: true });
    else document.activeElement?.blur();
  };

  function paintBest() {
    $('best').innerHTML = (best ? `<div><dt>Your best</dt><dd>${clockText(best.time)}</dd></div>` : '')
      + MEDALS.map(([name, limit]) => `<div><dt>${name[0].toUpperCase()}${name.slice(1)}</dt><dd>${clockText(limit)}</dd></div>`).join('');
  }

  function wreckOff() {
    if (!wrecked) return;
    for (const o of [rider.sled, rider.figure]) { o.position.set(0, 0, 0); o.quaternion.identity(); }
    wrecked = null;
  }

  function begin(action) {
    wreckOff();
    run.reset();
    tape = null; cardIn = 0;
    hud.reset();
    cameras.cut(); post.cut();
    input.calm();
    audio.start();
    show('run');
    hud.hint({ keyboard: 'Tap ← → ← → to sprint', touch: 'Tap left, right, left, right to sprint', gamepad: 'LB, RB, LB, RB to sprint' }[input.device]);
    track('game_start', { action });
  }

  function toTitle() {
    wreckOff();
    run.reset();
    tape = null;
    cameras.cut(); post.cut();
    audio.rest();
    paintBest();
    show('title');
    demo();
  }

  /* Behind the title the pilot rides, already on the sled. */
  function demo() {
    run.phase = 'ride'; run.on = 1;
    run.sled.place(210, 0, 17);
  }

  function crashed() {
    const { sled } = run, out = new THREE.Vector3(...sled.up), v = new THREE.Vector3(...sled.dir).multiplyScalar(sled.speed * 0.8);
    const group = rider.group;
    wrecked = [rider.figure, rider.sled].map((object, i) => ({
      object, at: group.position.clone(), turn: group.quaternion.clone(),
      speed: v.clone().addScaledVector(out, 1.5 + i * 2).add(new THREE.Vector3(0, 2.2 + i, 0)),
      axis: new THREE.Vector3(Math.sin(i * 3 + sled.s), 0.4, Math.cos(i * 2 + sled.s)).normalize(), spin: 5 + i * 4,
    }));
    group.position.set(0, 0, 0); group.quaternion.identity();
    audio.thud(1);
    cardIn = 2.4;
  }

  function tumble(dt) {
    const turn = new THREE.Quaternion();
    for (const b of wrecked) {
      b.speed.y -= 9.81 * dt;
      b.at.addScaledVector(b.speed, dt);
      const floor = ground.height(b.at.x, b.at.z) + 0.08;
      if (b.at.y < floor) {
        b.at.y = floor;
        if (b.speed.y < -2) { audio.thud(Math.min(0.5, -b.speed.y / 14)); spray.throw(500, 0.08, [b.at.x, b.at.y, b.at.z], [b.speed.x * 0.4, 2, b.speed.z * 0.4], 2.5, 0.07, 0.9); }
        b.speed.y *= -0.28;
        const slow = Math.exp(-dt * 2.4);
        b.speed.x *= slow; b.speed.z *= slow; b.spin *= slow;
      }
      b.turn.premultiply(turn.setFromAxisAngle(b.axis, b.spin * dt)).normalize();
      b.object.position.copy(b.at); b.object.quaternion.copy(b.turn);
    }
    rider.pose({ on: 0.72, stride: time * 6, time });
  }

  function result() {
    const finished = run.splits.length === SPLITS.length, medal = finished ? medalFor(run.time) : null;
    const old = best;
    $('medal').className = `medal ${medal || ''}`;
    $('medal').textContent = medal ? `${medal[0].toUpperCase()}${medal.slice(1)}` : '';
    $('final').textContent = finished ? clockText(run.time) : 'Off the run';
    const bend = run.bend || ice.bends.reduce((a, b) => (Math.abs(b.from - run.sled.s) < Math.abs(a.from - run.sled.s) ? b : a));
    const goal = MEDALS.filter(([, limit]) => run.time > limit).pop();
    $('verdict').textContent = !finished ? `Over the wall at ${bend.name}. Come in lower, and steer down before the bend lets go.`
      : old && run.time >= old.time ? `${(run.time - old.time).toFixed(2)} s off your best, ${clockText(old.time)}.`
        : goal ? `${old ? `Your best by ${(old.time - run.time).toFixed(2)} s. ` : ''}${(run.time - goal[1]).toFixed(2)} s from ${goal[0]}.` : 'Your best, and nothing left above it but the clock.';
    $('splits').innerHTML = hud.table(run.splits, old?.splits);
    $('facts').textContent = `Push ${Math.round(run.start * 3.6)} km/h, top speed ${Math.round(run.top * 3.6)} km/h, ${run.peak.toFixed(1)} g at most, ${run.slams === 1 ? 'one hit' : `${run.slams || 'no'} hits`} on the walls.`;
    if (finished && (!old || run.time < old.time)) { saveBest(run); best = { time: run.time, splits: run.splits.slice(), top: run.top, tape: run.tape.slice() }; }
    track('game_end', { result: finished ? 'finish' : 'crash', score: finished ? Math.round(run.time * 100) : 0, duration_seconds: Math.round(run.since) });
    wreckOff();
    if (run.tape.length > 60) { tape = run.tape; tapeTime = 0; cameras.cut(); post.cut(); }
    show('result');
  }

  const act = (name) => {
    if (name === 'mute') {
      const off = audio.toggle();
      document.querySelector('[data-do="mute"]').setAttribute('aria-pressed', String(!off));
      return;
    }
    if (screen === 'loading') return;
    if (name === 'go') {
      if (screen === 'run' && run.phase === 'crash') begin('retry');
      else if (screen === 'run') run.dive();
      else if (screen === 'pause') act('pause');
      else begin(screen === 'result' ? 'retry' : 'start');
    } else if (name === 'restart') { if (screen !== 'title') begin('restart'); }
    else if (name === 'title') toTitle();
    else if (name === 'camera') { mode = mode === 'chase' ? 'helmet' : 'chase'; cameras.cut(); post.cut(); }
    else if (name === 'pause') {
      if (screen === 'run') { show('pause'); audio.sleep(); input.calm(); }
      else if (screen === 'pause') { show('run'); audio.wake(); }
    } else if ((name === 'left' || name === 'right') && screen === 'run' && (run.phase === 'block' || run.phase === 'push')) {
      run.foot(name === 'left' ? -1 : 1);
      audio.foot();
    }
  };
  const input = createInput(act);
  for (const button of document.querySelectorAll('[data-do]')) button.addEventListener('click', () => act(button.dataset.do));
  document.querySelector('[data-do="mute"]').setAttribute('aria-pressed', String(!audio.muted));
  document.addEventListener('visibilitychange', () => { if (document.hidden && screen === 'run') act('pause'); });

  // ---- size and pace: fewer pixels before fewer frames
  let scale = 1, slow = 0, quick = 0;
  function resize() {
    const ratio = Math.min(devicePixelRatio || 1, 1.75) * scale;
    renderer.setPixelRatio(1);
    const w = Math.max(2, Math.round(innerWidth * ratio)), h = Math.max(2, Math.round(innerHeight * ratio));
    renderer.setSize(w, h, false);
    post.size(w, h);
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
    if (slow > 40 && scale > 0.5) { scale = Math.max(0.5, scale * 0.86); slow = 0; quick = 0; resize(); if (scale < 0.75) forest.thin(); }
    else if (quick > 900 && scale < 1) { scale = Math.min(1, scale * 1.1); quick = 0; resize(); }
  }

  const middle = new THREE.Vector3();
  const nearCrowd = (x, z) => {
    let d = 1e9;
    for (let i = 0; i < village.crowd.length; i += 4) { const [a, , b] = village.crowd[i]; d = Math.min(d, (a - x) ** 2 + (b - z) ** 2); }
    return Math.max(0, 1 - Math.sqrt(d) / 45);
  };
  const lineAt = (s) => line.q[Math.min(line.q.length - 1, Math.round(s / line.step))];

  function dust(state, dt, toes) {
    const { sled } = state, v = sled.speed;
    if (v < 4) return;
    const at = sled.pos, back = (k) => at.map((p, i) => p + sled.dir[i] * k + sled.up[i] * 0.04), way = sled.dir.map((d, i) => d * v * 0.45 + sled.up[i] * 1.1);
    spray.throw(v * (0.8 + Math.abs(sled.yaw) * 42), dt, back(-0.45), way, 0.7, 0.022, 0.4);
    if (sled.rub > 0.1) spray.throw(220 * sled.rub, dt, back(0.1), way, 1.6, 0.03, 0.45);
    if (toes > 0.1) spray.throw(260 * toes, dt, back(-1.35), way, 1.1, 0.03, 0.5);
    if (sled.slam) spray.throw(70, 1, back(0), way, 3, 0.05, 0.7);
  }

  function pace(dt) {
    let state = run, control = idle;
    if (screen === 'run' || screen === 'title') {
      if (screen === 'title') {
        control = run.sled.s > ice.finish ? { steer: 0, toes: 1 } : pilot(run.sled, dt);
        if (run.phase === 'stopped' || run.phase === 'crash') { run.reset(); demo(); cameras.cut(); }
      } else {
        control = input.read(dt);
        // Past the finish the slider brakes without being told.
        if (run.phase === 'done') control = { steer: control.steer, toes: 1 };
      }
      const before = run.phase;
      for (const [what, a, b] of run.advance(dt, control)) {
        if (screen === 'title') continue;
        if (what === 'slam') { audio.thud(a); cameras.knock(a); }
        else if (what === 'on') { audio.thud(0.35); hud.hint({ keyboard: '← → to steer. Small touches', touch: 'Left and right to steer. Small touches', gamepad: 'Left stick to steer. Small touches' }[input.device], best ? 2 : 4.5); }
        else if (what === 'split') { hud.split(best ? b - best.splits[a] : null); audio.beep(a === SPLITS.length - 1); }
        else if (what === 'finish') { audio.fanfare(medalFor(a)); hud.hint(medalFor(a) ? `${medalFor(a)[0].toUpperCase()}${medalFor(a).slice(1)}. ${clockText(a)}` : clockText(a), 4); cardIn = 4; }
        else if (what === 'crash') crashed();
      }
      if (before === 'block' && run.phase === 'push') hud.hint('Faster! Left, right, left, right', 3.5);
      if (screen === 'run' && cardIn > 0 && (cardIn -= dt) <= 0) { result(); return { sled: run.sled, phase: 'cut', on: 1, stride: 0 }; }
    } else if (screen === 'result' && tape) {
      tapeTime += dt;
      const at = readTape(tape, tapeTime, shown);
      if (!at) { tapeTime = 0; cameras.cut(); return pace(0); }
      film.place(at.s, at.q, at.speed);
      film.yaw = at.yaw; film.load = at.load;
      film.pose();
      state = { sled: film, phase: 'film', on: at.on, stride: at.stride };
      control = { steer: at.steer, toes: 0 };
    }
    state.control = control;
    return state;
  }

  function frame(raw) {
    const dt = Math.min(raw, 0.05), still = screen === 'pause';
    if (!still) { time += dt; clock.value = time; }
    const state = pace(still ? 0 : dt), { sled } = state, control = state.control || idle;
    const filmed = screen === 'title' || (screen === 'result' && tape);

    if (wrecked) tumble(still ? 0 : dt);
    else {
      rider.place(sled.pos, sled.dir, sled.up);
      rider.pose({ on: state.on, stride: state.stride, pace: Math.min(1, sled.speed / 5), steer: control.steer, toes: control.toes, load: sled.load, shake: Math.min(1, sled.speed / 30), time });
      if (!still) dust(state, dt, control.toes);
    }

    let cut = false;
    if (filmed) cut = cameras.televise(sled, dt);
    else if (wrecked) cameras.watch(wrecked[0].at, dt);
    else if (!still) cameras.follow(sled, mode, dt, { on: state.on, time });
    if (cut) post.cut();
    rider.helmet.visible = filmed || !!wrecked || mode === 'chase' || state.on < 0.9;

    const ghost = screen === 'run' && best && run.phase !== 'block' && readTape(best.tape, run.since - run.pushed, shown);
    rival.group.visible = !!ghost;
    if (ghost) {
      film.place(ghost.s, ghost.q, ghost.speed); film.yaw = ghost.yaw; film.pose();
      rival.place(film.pos, film.dir, film.up);
      rival.pose({ on: ghost.on, stride: ghost.stride, pace: 1, steer: ghost.steer, load: 1, time });
      shade.uniforms.uSeen.value = Math.min(1, Math.max(0, (Math.abs(ghost.s - sled.s) - 1.5) / 4));
    }

    // On a wide screen the card covers the left, so the picture moves over.
    if (filmed && innerWidth > 640) camera.setViewOffset(innerWidth, innerHeight, -250, 0, innerWidth, innerHeight);
    else if (camera.view?.enabled) camera.clearViewOffset();
    camera.updateMatrixWorld();
    middle.copy(camera.position).lerp(rider.group.position.lengthSq() ? rider.group.position : camera.position, 0.5);
    sky.follow(middle.x + (camera.position.x - middle.x) * -0.6, middle.y, middle.z + (camera.position.z - middle.z) * -0.6);
    forest.update(camera.position);
    village.update();
    if (!still) spray.update(dt, camera.position, time);
    const quickness = filmed ? 0 : Math.min(1, sled.speed / 42), press = filmed ? 0 : Math.max(0, Math.min(1, (sled.load - 3.2) / 3));
    post.render(scene, camera, dt, quickness, press * (state.on || 0));

    if (screen === 'run') hud.update(run, lineAt(sled.s), dt);
    if (!still) {
      const near = nearCrowd(sled.pos[0], sled.pos[2]);
      audio.update(dt, { riding: wrecked ? 0 : state.on * (filmed ? 0.45 : 1), speed: sled.speed, load: sled.load, rub: sled.rub, yaw: sled.yaw, near: near * (filmed ? 0.5 : 1), inside: mode === 'helmet' });
    }
  }

  resize();
  toTitle();
  // Every shader is built here, behind the card, rather than in the first bend.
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
  body.classList.add('ready');
  startButton.disabled = false;
  startButton.textContent = 'To the start';
  startButton.focus({ preventScroll: true });

  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    const raw = Math.max(0.0005, (now - last) / 1000);
    last = now;
    frame(raw);
    watchPace(raw);
  });
  window.eiskanal = { run, act, frame, renderer, get screen() { return screen; } };   // for tests/browser-check.mjs
}

boot().catch((error) => {
  console.error(error);
  const note = $('failed');
  if (document.createElement('canvas').getContext('webgl2')) note.textContent = 'The run could not be loaded. Reload the page to try again.';
  note.hidden = false;
});
