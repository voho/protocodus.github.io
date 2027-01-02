/* Alpenjump: one jump on a ski jumping hill, from the bar to a standstill, seen from
   inside the helmet. */
import * as THREE from 'three';
import { createJump, setSize, SIZES, INRUN, HILL, inrunAt, hillY, hillSlope, hillMark } from './model.js';
import { loadWorld } from './world.js';
import { createJumper } from './jumper.js';
import { createSpray } from './spray.js';
import { createPost } from './post.js';
import { createAudio } from './audio.js';
import { createCameras } from './camera.js';
import { createInput } from './input.js';
import { clock, cheer as stands, SKIES } from './light.js';
import { createSnowfall } from './snowfall.js';
import { createTracks } from './tracks.js';
import { toBeat } from './hill.js';
import { createFireworks } from './fireworks.js';

const $ = (name) => document.querySelector(`[data-${name}]`);
const body = document.body;
const STEP = 1 / 120;

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage can be closed off */ }
}
const KINDS = { small: 'A normal hill', medium: 'A large hill', large: 'A flying hill, as big as any that stands', huge: 'A hill nobody has built, twice the biggest there is' };
const NAMES = { small: 'Small hill', medium: 'Medium hill', large: 'Large hill', huge: 'Huge hill' };
const stat = (label, value) => `<p><span>${label}</span><strong>${value}</strong></p>`;

async function boot() {
  const canvas = document.getElementById('stage');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 30000);
  const startButton = $('start'), startLabel = $('start-label');
  const progress = (part) => {
    $('bar').firstElementChild.style.width = `${Math.round(part * 100)}%`;
    $('bar').setAttribute('aria-valuenow', Math.round(part * 100));
  };

  let size = read('alpenjump-size');
  if (!SIZES[size]) size = 'large';
  setSize(SIZES[size]);
  let hour = read('alpenjump-hour');
  if (!SKIES[hour]) hour = 'day';
  const world = await loadWorld(renderer, scene, progress, hour);
  const { sky } = world;
  const jumper = createJumper(world.rider);
  const spray = createSpray(), post = createPost(renderer), audio = createAudio(), snowfall = createSnowfall();
  const weather = () => { post.expose(world.hour.exposure); snowfall.fall(world.hour.flakes); };
  weather();
  let cameras = createCameras(camera);   // their posts stand along the hill, so each size has its own
  const tracks = createTracks(), fireworks = createFireworks(() => audio.thud(0.22));
  scene.add(jumper.group, spray.points, snowfall.points, tracks.mesh, fireworks.points);

  const jump = createJump();
  let screen = 'loading', mode = 'head', busy = true, thinned = false;
  // One best for each size. (The first version kept a single one, for the large hill.)
  let bests = read('alpenjump-best') || {};
  if (bests.metres) bests = { large: bests };
  let time = 0, tape = [], tapeAt = 0, tapeTime = 0, cardIn = 0, beat = 0, pulse = 0, breath = 0, waited = 0, cheer = 0, jumps = 0, hinted = '';

  const show = (name) => {
    screen = name;
    body.dataset.screen = name;
    const card = name === 'loading' ? 'title' : name;
    for (const curtain of document.querySelectorAll('.curtain')) curtain.classList.toggle('on', curtain.dataset.card === card);
    frameUp();
    if (name !== 'run') document.querySelector(`[data-card="${name}"] .main`)?.focus({ preventScroll: true });
    else document.activeElement?.blur();
  };
  const hint = (text) => {
    if (text === hinted) return;
    hinted = text;
    $('hint').textContent = text || $('hint').textContent;
    $('hint').classList.toggle('on', !!text);
  };
  const words = (keyboard, touch, gamepad) => ({ keyboard, touch, gamepad }[input.device]);

  function paintTitle() {
    const best = bests[size], top = inrunAt(INRUN.gate).y, drop = Math.round((top - hillY(HILL.end * 0.93)) / 10) * 10;
    $('lead').textContent = `${KINDS[size]}: ${HILL.hs} metres to the hill size, seen from inside the helmet. You sit on a bar above a drop of ${drop} metres, you let go, and for ${Math.round(8 * Math.sqrt(HILL.scale))} seconds nothing holds you but the air.`;
    for (const button of document.querySelectorAll('[data-size]')) button.setAttribute('aria-pressed', String(button.dataset.size === size));
    for (const button of document.querySelectorAll('[data-hour]')) button.setAttribute('aria-pressed', String(button.dataset.hour === hour));
    $('best').innerHTML = best ? stat('Your longest', `${best.metres.toFixed(1)} m`) + stat('Most points', best.points.toFixed(1)) : '';
    $('footer-hill').textContent = `HS ${HILL.hs}`;
  }

  function begin() {
    // Mostly a head wind, which carries; now and then from behind, which does not.
    const wind = Math.round((Math.random() < 0.18 ? -Math.random() * 0.8 : 0.4 + Math.random() * 2.2) * 10) / 10;
    // Now and then it comes across the hill as well, and has to be leaned into.
    const cross = Math.random() < 0.45 ? Math.round((Math.random() - 0.5) * 2.4 * world.hour.gusts * 10) / 10 : 0;
    jump.reset(wind, undefined, { cross, gusts: world.hour.gusts, track: world.hour.track });
    world.hill.wind.value = wind;
    $('wind').parentElement.setAttribute('aria-label', `Wind ${Math.abs(wind).toFixed(1)} metres a second ${wind < 0 ? 'from behind' : 'in your face'}${Math.abs(cross) >= 0.3 ? `, ${Math.abs(cross).toFixed(1)} from the ${cross > 0 ? 'left' : 'right'}` : ''}`);
    $('hill').innerHTML = `HS ${HILL.hs} <span>${NAMES[size]}</span>`;
    $('longest').textContent = bests[size] ? `Your longest ${bests[size].metres.toFixed(1)} m` : '';
    tape = []; cardIn = 0; waited = 0; cheer = 0;
    tracks.clear(); fireworks.stop();
    toBeat.value = bests[size]?.metres || 0;
    $('call').classList.remove('on');
    jumper.cut(); cameras.cut(); post.cut();
    input.calm();
    audio.start();
    show('run');
  }

  function toTitle() {
    jump.reset(1);
    tape = [];
    tracks.clear(); fireworks.stop();
    jumper.cut(); cameras.cut(); post.cut();
    audio.rest();
    paintTitle();
    show('title');
  }

  function landed() {
    const r = jump.result;
    // A telemark lands one ski ahead of the other; a fall ploughs its own width.
    tracks.lay(jump.pos[0], jump.pos[2], r.fell ? [[0, 0.55]] : [[-0.14, 0.06], [0.14, 0.06]]);
    audio.thud(Math.min(1.2, 0.5 + r.hit / 6));
    cameras.knock(Math.min(1.4, r.hit / 4));
    input.rumble(0.6, Math.min(1, 0.35 + r.hit / 6), r.fell ? 700 : 260);
    cheer = r.fell ? 0.35 : Math.min(1, 0.35 + Math.max(0, r.metres / HILL.hs - 0.5) / 0.46);
    world.hill.paint([r.metres.toFixed(1), r.fell ? 'FALL' : r.metres >= HILL.hs ? 'HILL SIZE' : r.metres >= HILL.k ? 'OVER THE K POINT' : 'METRES']);
    $('call').innerHTML = `<p class="event-kicker">${r.fell ? 'Fall' : r.telemark ? 'Telemark' : 'Stood'}</p><p class="event-name">${r.metres.toFixed(1)} <small>m</small></p>`;
    $('call').dataset.tone = r.fell ? 'bad' : 'good';
    $('call').classList.add('on');
    cardIn = r.fell ? 4.2 : 5.5;
    hint('');
  }

  function result() {
    const r = jump.result, old = bests[size];
    jumps++;
    $('final').textContent = `${r.metres.toFixed(1)} m`;
    const away = r.early === null ? null : r.early / r.takeoff;
    const timing = away === null ? 'never came' : Math.abs(away) < 0.035 ? 'on the edge' : `${Math.abs(away).toFixed(2)} s ${away > 0 ? 'early' : 'late'}`;
    $('verdict').textContent = r.fell
      ? { flat: 'You met the snow still lying in the air. Stand up before it comes: it is the last thing you do, and the only one that is not optional.', tips: 'Over the tips. The air holds you a long way forward, and then all at once it does not.', side: 'One ski dropped and the hill took the rest. Level yourself before you ask for the ground.', wide: 'Off the prepared snow. A dropped shoulder carries you sideways the whole way down.', hard: 'Too far down the curve for those legs. Past the hill size the ground comes up to meet you.' }[r.why]
      : r.metres >= HILL.hs ? 'Hill size. There is nothing down there but the flat, and you stood it.'
        : r.push < 0.5 ? `The table was gone before your legs were: the push ${timing === 'never came' ? 'never came' : `came ${timing}`}. Everything after it was borrowed height.`
          : r.metres < HILL.k ? 'Short of the K point. Come further out over your skis and hold it there: every wobble is height given away.'
            : r.telemark ? 'Past the K point, and a telemark at the end of it.' : 'Past the K point. Stand up a moment sooner and the judges will like it more.';
    $('facts').innerHTML = [
      ['Take-off', timing], ['At the table', `${(r.takeoff * 3.6).toFixed(1)} km/h`], ['In the air', `${r.air.toFixed(1)} s`],
      // What the legs took: the speed into the slope, stopped over the half metre they can bend.
      ['Landing', `${(1 + r.hit * r.hit / (2 * 0.5 * 9.81)).toFixed(1)} g`],
      ['Judges', r.judges.map((mark, i) => (r.struck.includes(i) ? `<s>${mark.toFixed(1)}</s>` : mark.toFixed(1))).join(' ')],
      ['Wind', `${r.windPoints > 0 ? '+' : ''}${r.windPoints.toFixed(1)}`], ['Points', r.points.toFixed(1)],
    ].map(([k, v]) => stat(k, v)).join('');
    $('record').textContent = !r.fell && (!old || r.metres > old.metres) ? (old ? `Your longest, by ${(r.metres - old.metres).toFixed(1)} m.` : 'Your first mark on this hill.') : old ? `Your longest is ${old.metres.toFixed(1)} m.` : '';
    if (!r.fell && (!old || r.metres > old.metres || r.points > old.points)) {
      bests[size] = { metres: Math.max(r.metres, old?.metres || 0), points: Math.max(r.points, old?.points || 0) };
      save('alpenjump-best', bests);
    }
    // A new longest jump is answered from behind the end stand, once the light is low enough to see it.
    if (!r.fell && old && r.metres > old.metres && world.hour.indoors > 1) fireworks.show(9, [HILL.end + 45, hillY(HILL.end), 0]);
    $('call').classList.remove('on');
    if (tape.length > 60) { tapeAt = 0; tapeTime = tape[0].time; jumper.cut(); cameras.cut(); post.cut(); }
    show('result');
  }

  const act = (name) => {
    if (name === 'mute') {
      const off = audio.toggle();
      document.querySelector('[data-do="mute"]').setAttribute('aria-pressed', String(!off));
      return;
    }
    if (name === 'camera') { mode = mode === 'head' ? 'chase' : 'head'; cameras.cut(); post.cut(); return; }
    if (name === 'pause') {
      if (screen === 'run') { show('pause'); audio.sleep(); } else if (screen === 'pause') { show('run'); audio.wake(); }
      return;
    }
    if (name === 'title') { audio.wake(); toTitle(); return; }
    if (name === 'restart') { if (screen === 'run' || screen === 'pause' || screen === 'result') { audio.wake(); begin(); } return; }
    if (name === 'go') {
      if (busy) return;
      if (screen === 'title' || screen === 'result') begin();
      else if (screen === 'run') {
        if (jump.phase === 'gate' && jump.time < 0.35) return;   // the press that started the run is not the one that lets go
        const was = jump.phase;
        jump.act();
        if (was === 'gate') audio.breath(true, 1.6);
      }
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
    frameUp();
    spray.material.uniforms.uScale.value = h;
    snowfall.size(h); fireworks.size(h);
    post.cut();
  }
// On a wide screen a card covers the left, so the picture moves over.
  function frameUp() {
    const card = (screen === 'title' || screen === 'loading' || screen === 'result' || screen === 'pause') && innerWidth > 900 ? Math.min(500, innerWidth) * 0.5 : 0;
    if (card) camera.setViewOffset(innerWidth, innerHeight, -card, 0, innerWidth, innerHeight); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }
    window.addEventListener('resize', resize);
  function watchPace(raw) {
    if (raw > 0.2) return;
    slow += raw > 0.0215 ? 1 : -slow * 0.05;
    quick = raw < 0.0175 ? quick + 1 : 0;
    if (slow > 40 && scale > 0.5) { scale = Math.max(0.5, scale * 0.86); slow = 0; quick = 0; resize(); if (scale < 0.75) { thinned = true; world.forest.thin(); } }
    else if (quick > 900 && scale < 1) { scale = Math.min(1, scale * 1.1); quick = 0; resize(); }
  }

  const hips = new THREE.Vector3();
  /* Stand the figure where the model says the jumper is. */
  function place(j) {
    if (j.phase === 'gate' || j.phase === 'inrun') {
      const at = inrunAt(Math.max(0, j.d));
      jumper.place([at.x, at.y, 0], [Math.cos(at.a), -Math.sin(at.a), 0], [Math.sin(at.a), Math.cos(at.a), 0]);
    } else if (j.phase === 'flight') {
      // The skis leave along the table, come up flat against the air, and go down to the slope to land.
      const path = Math.atan2(j.vel[1], j.vel[0]), rise = Math.min(1, j.air / 0.5);
      let ski = -INRUN.alpha + (Math.min(0.1, path + 0.55) + INRUN.alpha) * rise * rise * (3 - 2 * rise);
      ski += (-hillSlope(j.pos[0]) - ski) * j.open;
      jumper.place(j.pos, [Math.cos(ski), Math.sin(ski), 0], [-Math.sin(ski), Math.cos(ski), 0]);
    } else {
      const a = hillSlope(j.pos[0]);
      jumper.place(j.pos, [Math.cos(a), -Math.sin(a), 0], [Math.sin(a), Math.cos(a), 0]);
      if (j.result?.fell) {
        // Rolled about the hips, not the skis: the head, and the camera in it, stay above the snow.
        jumper.group.rotateY(0.9);
        jumper.group.position.add(hips.set(0, 0.9, 0).applyQuaternion(jumper.group.quaternion));
        jumper.group.rotateX(j.tumble || 0);
        jumper.group.position.sub(hips.set(0, 0.9, 0).applyQuaternion(jumper.group.quaternion));
      }
      else jumper.group.rotateY((j.brake || 0) * 1.25);
    }
  }
  const snap = () => ({
    phase: jump.phase, d: jump.d, pos: jump.pos.slice(), vel: jump.vel.slice(), speed: jump.speed, lean: jump.lean, leanRate: jump.leanRate, tilt: jump.tilt, tiltRate: jump.tiltRate,
    open: jump.open, air: jump.air, time: jump.time, load: jump.load, tumble: jump.tumble, brake: jump.brake, pushed: jump.pushed, result: jump.result,
  });

  const gustOf = (j) => Math.sin(j.time * 1.13 + 2) * 0.5 + Math.sin(j.time * 2.71) * 0.32 + Math.sin(j.time * 5.3) * 0.18;
  let owed = 0, rattle = 0;
  const gaze = new THREE.Vector3();
  const spy = {};   // the checks put a camera where they like: { at, to, lens }

  function frame(raw) {
    const dt = Math.min(raw, 0.05);
    time += dt;
    clock.value = time;
    const stick = input.read(dt);
    let shown = jump, filmed = false;

    if (screen === 'run') {
      const before = jump.phase;
      owed += dt;
      while (owed >= STEP) {
        owed -= STEP;
        const was = jump.phase;
        jump.step(STEP, stick);
        if (was === 'inrun' && jump.phase === 'flight') { audio.whoosh(); cameras.knock(0.25); input.rumble(0.5, 0.2, 120); }
        if (was === 'flight' && jump.phase !== 'flight') landed();
      }
      if (jump.phase !== 'gate') tape.push(snap());
      // The tracks come up through the skis, harder the faster they go by.
      if (jump.phase === 'inrun' && (rattle -= dt) <= 0) { rattle = 0.15; input.rumble(Math.min(0.5, (jump.speed / 28) ** 2 * 0.4), 0, 160); }
      if (jump.phase === 'gate') {
        waited += dt;
        hint(jump.time > 1.2 ? words('Space: let go of the bar', 'Tap the button to let go of the bar', 'A: let go of the bar') : '');
      } else if (jump.phase === 'inrun') hint(jump.pushed || jumps > 2 ? '' : words('Space when the rings meet', 'Tap when the rings meet', 'A when the rings meet'));
      else if (jump.phase === 'flight') {
        hint(jump.called ? '' : jump.air < 2.6 ? words('↑ lean out over your skis, and hold it level', 'Push forward to lean out over your skis, and hold it level', 'Stick forward to lean out over your skis, and hold it level')
          : jumps < 3 || jump.height < 4 * Math.sqrt(HILL.scale) ? words('Space: stand up just before the snow', 'Tap: stand up just before the snow', 'A: stand up just before the snow') : '');
      }
      if (before !== jump.phase && jump.phase === 'inrun') hint('');
      if (cardIn > 0) { cardIn -= dt; if (cardIn <= 0 || jump.phase === 'done' && cardIn < 3.2) { cardIn = 0; result(); } }
    }
    if (screen === 'result' && tape.length > 60) {
      // The film runs slow through the two moments that matter: the edge of the table, and the snow.
      const left = tape.find((s) => s.phase === 'flight')?.time ?? -9, down = tape.at(-1).result?.at ?? -9;
      const near = Math.min(Math.abs(tapeTime - left - 0.15), Math.abs(tapeTime - down));
      tapeTime += dt * (near < 0.55 ? 0.3 : 0.85);
      while (tapeAt < tape.length - 1 && tape[tapeAt + 1].time <= tapeTime) tapeAt++;
      shown = tape[tapeAt]; filmed = true;
      // Between two frames of the tape, so that the slow passages do not stutter.
      const next = tape[tapeAt + 1];
      if (next && next.phase === shown.phase && next.time > shown.time) {
        const f = Math.min(1, Math.max(0, (tapeTime - shown.time) / (next.time - shown.time))), mix = (key) => shown[key] + (next[key] - shown[key]) * f;
        shown = { ...shown, pos: shown.pos.map((v, i) => v + (next.pos[i] - v) * f), time: mix('time') };
        for (const key of ['d', 'lean', 'tilt', 'open', 'air', 'tumble', 'brake', 'speed']) shown[key] = mix(key);
      }
      if (tapeTime > tape.at(-1).time + 1.5) { tapeAt = 0; tapeTime = tape[0].time; jumper.cut(); cameras.cut(); post.cut(); }
    }

    place(shown);
    jumper.pose(shown, dt, shown.result && !shown.result.fell && shown.result.metres >= HILL.k);
    const inHelmet = screen !== 'title' && !filmed && mode === 'head';
    jumper.inside(inHelmet);
    if (screen === 'title' || screen === 'loading') cameras.tour(time);
    else if (filmed) { if (cameras.film(shown, dt)) post.cut(); } else if (screen !== 'pause') cameras.follow(shown, jumper, mode, dt, { x: stick.lookX, y: stick.lookY }, mode === 'head' ? pulse : 0);
    if (spy.at) { camera.position.fromArray(spy.at); camera.up.set(0, 1, 0); camera.lookAt(...spy.to); camera.fov = spy.lens || 50; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();

    // Snow off the skis, and a burst of it where they came down.
    const on = shown.phase === 'ride' || shown.phase === 'fall';
    if (on && shown.time - (shown.result?.at ?? -9) < 0.25) spray.throw(3000, dt, [shown.pos[0] + shown.vel[0] * 0.1, shown.pos[1] + shown.vel[1] * 0.1 + 0.2, shown.pos[2]], [shown.vel[0] * 1.05, shown.vel[1] * 1.05 + 3, 0], 4.5, 0.1, 1.1);
    if (on && shown.speed > 2) spray.throw(90 + shown.speed * (shown.phase === 'fall' ? 60 : 14), dt, [shown.pos[0] - 0.6, shown.pos[1] + 0.05, shown.pos[2]], [shown.vel[0] * 0.55, shown.vel[1] * 0.55 + 1.6, 0], shown.phase === 'fall' ? 3 : 1.5, 0.06, 0.8);
    // Stopping throws snow off the edges, down the hill.
    if (shown.phase === 'ride' && shown.brake > 0.3 && shown.speed > 1.5) spray.throw(500 * shown.brake, dt, [shown.pos[0] + 0.5, shown.pos[1] + 0.1, shown.pos[2]], [shown.vel[0] * 0.9 + 2, 2.2, -1.5], 2.4, 0.09, 0.9);
    tracks.reach(on || shown.phase === 'done' ? shown.pos[0] : -1e9);
    spray.update(dt, camera.position, time);
    fireworks.update(dt);
    if (world.hour.flakes) snowfall.blow(dt, ...(screen === 'title' ? [1, 0] : jump.windNow()));
    sky.follow(shown.pos[0], shown.pos[1], shown.pos[2]);
    if (screen === 'run') world.hill.wind.value = jump.windNow()[0];
    world.hill.signal(shown.phase !== 'gate' || shown.time > 1.2);
    world.forest.update(camera.position);
    world.hill.look(camera.position);

    // The heart: faster the longer the bar is held, fastest in the air.
    const live = screen === 'run' && !filmed;
    if (live && inHelmet) {
      const rate = jump.phase === 'gate' ? 84 + Math.min(40, waited * 3) : jump.phase === 'inrun' ? 138 : jump.phase === 'flight' ? 152 : 120;
      beat -= dt * rate / 60;
      if (beat <= 0) { beat += 1; pulse = 1; audio.heart(jump.phase === 'gate' ? 0.55 + Math.min(0.4, waited * 0.03) : jump.phase === 'flight' ? 0.8 : jump.phase === 'inrun' ? 0.7 : 0.4); }
      if (jump.phase === 'gate') {
        breath -= dt;
        if (breath <= 0) { breath = 3.4; audio.breath(false); setTimeout(() => audio.breath(true), 1500); }
        // Breathed out, it hangs in the cold in front of the visor.
        if (breath < 1.9 && breath > 1.3) {
          camera.getWorldDirection(gaze);
          spray.throw(70, dt, [camera.position.x + gaze.x * 0.45, camera.position.y + gaze.y * 0.45 - 0.12, camera.position.z + gaze.z * 0.45], [gaze.x * 0.9, gaze.y * 0.9 + 0.2, gaze.z * 0.9], 0.18, 0.16, 1.3);
        }
      }
    }
    pulse *= Math.exp(-dt * 7);
    cheer *= Math.exp(-dt * 0.22);
    const gust = gustOf(shown), x = shown.pos[0];
    const mood = shown.phase === 'flight' ? 0.12 + 0.35 * Math.min(1, Math.max(0, (hillMark(Math.max(0, x)) / HILL.hs - 0.5) / 0.46)) : on || shown.phase === 'done' ? 0.25 + cheer : 0.1;
    stands.value = screen === 'title' ? 0.05 : Math.min(1, mood);
    if (screen !== 'pause') {
      audio.update(dt, {
        track: shown.phase === 'inrun' ? 1 : 0, slide: on ? 1 : 0, speed: screen === 'title' ? 0 : shown.speed * (filmed ? 0.4 : 1), gust,
        near: screen === 'title' ? 0.06 : Math.min(1, mood) * (filmed ? 0.5 : 1), calm: shown.phase === 'gate' ? 1 : 0,
      });
    }

    if (screen === 'run') {
      $('speed').textContent = Math.round(jump.speed * 3.6);
      const poise = $('poise'), count = $('count');
      poise.classList.toggle('on', jump.phase === 'flight' || jump.phase === 'inrun');
      poise.classList.toggle('fly', jump.phase === 'flight');
      if (jump.phase === 'flight') {
        poise.firstElementChild.style.transform = `translate(${(jump.tilt * 46).toFixed(1)}px, ${(-(jump.lean - jump.best) * 46).toFixed(1)}px)`;
        poise.classList.toggle('risk', Math.abs(jump.tilt) > 0.5 || jump.lean > 0.55 || jump.lean < -0.45);
      }
      // The way to the edge: a ring that closes on the one in the middle, and the last three seconds counted.
      const left = jump.phase === 'inrun' && !jump.pushed ? jump.toPush() : -1;
      count.classList.toggle('on', left >= 0);
      if (left >= 0) {
        count.style.transform = `scale(${(1 + Math.min(left, 3) * 0.8).toFixed(3)})`;
        const number = left > 3 || left <= 0.02 ? '' : String(Math.ceil(left));
        if ($('number').textContent !== number) $('number').textContent = number;
      } else if ($('number').textContent) $('number').textContent = '';
      const metres = (jump.result ? jump.result.metres : jump.phase === 'flight' ? hillMark(Math.max(0, jump.pos[0])) : 0).toFixed(1);
      if ($('metres').textContent !== metres) $('metres').textContent = metres;
      // The wind as it is this moment, gusts and all.
      const [head, side] = jump.windNow(), blowing = `${Math.hypot(head, side).toFixed(1)} m/s`;
      if ($('wind').textContent !== blowing) $('wind').textContent = blowing;
      $('wind-arrow').style.transform = `rotate(${(-Math.atan2(side, head) * 57.3).toFixed(0)}deg)`;
      const label = { gate: 'LET GO', inrun: 'JUMP', flight: 'STAND UP' }[jump.phase] || '';
      if ($('pad').textContent !== label) $('pad').textContent = label;
    }

    const fear = !inHelmet || screen !== 'run' ? 0 : jump.phase === 'gate' ? 0.16 + 0.12 * pulse : jump.phase === 'inrun' ? 0.1 + 0.08 * pulse
      : jump.phase === 'flight' ? 0.08 + 0.06 * pulse + 0.7 * Math.max(0, Math.abs(jump.tilt) - 0.45, jump.lean - 0.5) : 0;
    post.focus(filmed && !spy.at ? camera.position.distanceTo(jumper.group.position) : 0);
    post.render(scene, camera, dt, screen === 'title' ? 0 : Math.min(1, shown.speed / 34), Math.min(1, fear));
  }

  /* Every shader is built here, behind the card, rather than on the way down;
     and the standing shadows are drawn once: the land and the far trees cast
     in them, the jumper does not. */
  async function settle() {
    toTitle();
    await renderer.compileAsync(scene, camera);
    frame(0.016);
    jumper.group.visible = false;
    for (const mesh of world.land) mesh.castShadow = true;
    sky.wide.shadow.needsUpdate = true;
    frame(0.016);
    jumper.group.visible = true;
    for (const mesh of world.land) mesh.castShadow = false;
    busy = false;
    startButton.disabled = false;
    startLabel.textContent = 'Up to the bar';
  }
  async function choose(name) {
    if (busy || name === size || screen !== 'title') return;
    busy = true;
    startButton.disabled = true;
    startLabel.textContent = 'Building the hill';
    size = name;
    save('alpenjump-size', size);
    paintTitle();
    // Two frames, so that the button says what is happening before the page stops to do it.
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    setSize(SIZES[size]);
    await world.build();
    if (thinned) world.forest.thin();
    cameras = createCameras(camera);
    await settle();
  }
  for (const button of document.querySelectorAll('[data-size]')) button.addEventListener('click', () => choose(button.dataset.size));
  /* Another hour: nothing is built again, but the standing shadows fall differently. */
  async function relight(name) {
    if (busy || name === hour || screen !== 'title') return;
    busy = true;
    startButton.disabled = true;
    hour = name;
    save('alpenjump-hour', hour);
    world.light(hour);
    weather();
    await settle();
  }
  for (const button of document.querySelectorAll('[data-hour]')) button.addEventListener('click', () => relight(button.dataset.hour));

  resize();
  await settle();
  progress(1);
  body.classList.add('ready', 'loaded');
  startButton.focus({ preventScroll: true });

  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    const raw = Math.max(0.0005, (now - last) / 1000);
    last = now;
    frame(raw);
    watchPace(raw);
  });
  window.alpenjump = { jump, act, frame, renderer, camera, jumper, spy, choose, relight, fireworks, get busy() { return busy; }, get screen() { return screen; }, get mode() { return mode; } };   // for the checks
}

boot().catch((error) => {
  console.error(error);
  const note = $('failed');
  if (document.createElement('canvas').getContext('webgl2')) note.textContent = 'The hill could not be loaded. Reload the page to try again.';
  note.hidden = false;
});
