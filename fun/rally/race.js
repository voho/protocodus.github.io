import { makeRouteMap } from './map.js';
import { blendVehicle, createVehicle, stepVehicle, resetVehicle, setRoadWeather } from './physics.js';
import { CONDITIONS } from './conditions.js';
import { createAutopilot, pushKey, readPush } from './autopilot.js';
import { PUSH } from './autopilot-table.js';
import { easyGuide, turnWheel } from './controls.js';
import { createTiming, noteWords, readNotes, stageTime } from './run.js';
import { recordTrace, TRACE, traceStep } from './ghost.js';
import { createRecorder, createReplay } from './replay.js';
import { compareRuns, drawGap } from './telemetry.js';
import { activeFrameSeconds, measureDisplayCadence } from './loading.js';

const $ = (id) => document.getElementById(id);
const keys = {
  ArrowUp: 'throttle',
  KeyW: 'throttle',
  ArrowDown: 'brake',
  KeyS: 'brake',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  Space: 'handbrake',
};
// Turn, rise and zoom of the picture camera.
const photoKeys = {
  ArrowLeft: [-0.06, 0, 1],
  ArrowRight: [0.06, 0, 1],
  ArrowUp: [0, 0.04, 1],
  ArrowDown: [0, -0.04, 1],
  Equal: [0, 0, 0.94],
  Minus: [0, 0, 1.06],
};
const fixed = 1 / 120;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// A gap of a hundredth is still ahead or behind.
const signed = (seconds) => (seconds < 0 ? '−' : '+') + Math.abs(seconds).toFixed(2);

export async function startRace({
  stage,
  base,
  route,
  reverse,
  car,
  condition: chosen,
  gameMode,
  legLabel,
  getFit,
  newcomer,
  practice: firstPractice,
  getGhost,
  placeAt,
  view,
  sound,
  getBestSplits,
  onFinish,
  onExit,
  onNext,
  onReady,
  signal,
  onProgress,
}) {
  const canvas = $('road-view');
  // The weather that the car feels, the one asked for and the one in view. The
  // O key changes them, and they differ while a sky loads.
  let condition = chosen, wanted = chosen, onScreen = chosen;
  const track = (kind, fields) =>
    window.protocodusAnalytics?.track(kind, {
      game_name: 'rally',
      game_mode: practice ? 'practice' : gameMode,
      level: stage.id + (reverse ? '_reverse' : '_forward') + (chosen.id === 'dusk' ? '' : '_' + chosen.id),
      ...fields,
    });
  const state = createVehicle(car, stage, route, condition, getFit());
  // The view draws `shown`, a blend of the last two physics steps.
  const previous = {}, shown = {};
  const settle = () => blendVehicle(previous, state, state, 1);
  // Clear a retained car's heat, tyre marks and dust before preparing the
  // grid. The countdown can then display that frame without drawing twice.
  view.reset();
  await view.startingGrid(state, { signal, onProgress });
  signal.throwIfAborted();
  const events = new AbortController();
  const on = (el, type, fn) => el.addEventListener(type, fn, { signal: events.signal });
  const map = makeRouteMap($('race-map'), base, 2);
  const notes = readNotes(route);
  // The choice in the controls dialog is the driving guide in use. It can change during a run.
  const guide = $('guide');
  let easy, autopilot;
  function planDrive() {
    easy = easyGuide({ car, stage, route, condition });
    autopilot = createAutopilot({ car, stage, route, condition, push: readPush(PUSH[pushKey(stage, reverse, condition, car)]) });
  }
  planDrive();
  // Whether the autopilot drove any of this run, how far it got, and the seconds since then.
  let autopiloted, furthest, idle;
  // Whether the weather changed during this run, and the change on its way.
  let reweathered, weatherLoad, weatherChange = Promise.resolve();
  const pacePanel = $('pace-note'), paceCall = $('pace-call'), paceDistance = $('pace-distance');
  const paceSymbol = $('pace-symbol'), paceNext = $('pace-next');
  let timing,
    elapsed,
    countdown,
    accumulated = 0,
    hudTimer = 0,
    frame = 0,
    last = performance.now(),
    previousGap = 0,
    mode,
    previousMode;
  let bestSplits, ghost, trace, record, replay, photo, frozen, lastRank = 0;
  let pace = 1;
  const fingers = new Map();
  let restoring = Promise.resolve();
  let restoreController, finishSummary;
  let penaltyMessage = 0,
    startHeld = false,
    activePad = false,
    gamepadIndex = -1;
  const held = new Set(),
    touches = new Map(),
    input = { throttle: 0, brake: 0, steer: 0, handbrake: 0 };
  // How far a thumb on the steering buttons turns the wheel.
  let reach = 1;
  let keySteer = 0, shift = 0, shiftHeld = false;
  // Metres flown since the car last touched the road.
  let flight = 0;
  let facts;
  // One sector on its own, timed from its first metre after a short run-up.
  let practice, worstSector;
  const practiceBest = [];
  let rumbled = 0;
  const splits = [];
  let splitDisplayUntil = 0;
  let calledNotes = 0, offRoadFor = 0, lastImpact = 0, warned = false;
  let toastTimer = null;
  // Open the game with ?stats to see what the quality governor settled on.
  const perfReadout = new URLSearchParams(location.search).has('stats')
    ? $('race-hud').appendChild(Object.assign(document.createElement('output'), { className: 'perf-readout' }))
    : null;
  function showCameraToast(label) {
    const toast = $('camera-toast');
    if (!toast || !label) return;
    toast.textContent = label;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, 1300);
  }
  function clear() {
    held.clear();
    touches.clear();
    reach = 1;
    document.querySelectorAll('[data-drive]').forEach((b) => b.classList.remove('active'));
    keySteer = 0;
    Object.assign(input, { throttle: 0, brake: 0, steer: 0, handbrake: 0 });
  }
  function setPractice(index) {
    const { start, end, name } = route.sectors[index], lead = Math.max(0, start - 110);
    practice = { index, name, start, end, lead, timed: false };
  }
  // The stage time that the ghost had when the clock started.
  const ghostLag = () => (practice ? ghost.timeAt(practice.start) : 0);
  function startCountdown() {
    if (practice) setPractice(practice.index);
    timing = createTiming(route, practice?.lead);
    bestSplits = getBestSplits();
    ghost = getGhost();
    autopiloted = reweathered = false;
    if (condition !== chosen) {
      condition = chosen;
      planDrive();
    }
    showWeather(chosen);
    trace = [];
    record = createRecorder(getFit());
    Object.assign(state, createVehicle(car, stage, route, condition, record.fit));
    if (practice) resetVehicle(state, route, practice.lead, car.mass);
    furthest = state.distance;
    idle = 0;
    shift = flight = 0;
    facts = { top: 0, jump: 0, sideways: 0, off: 0 };
    view.chase(null);
    $('hud-gap').hidden = $('hud-place').hidden = true;
    lastRank = 0;
    delete $('hud-place').dataset.trend;
    splits.length = 0;
    splitDisplayUntil = 0;
    settle();
    elapsed = 0;
    countdown = 3;
    clear();
    accumulated = 0;
    hudTimer = 0;
    penaltyMessage = 0;
    offRoadFor = lastImpact = 0;
    calledNotes = notes.findIndex((note) => note.end > state.distance);
    warned = false;
    mode = 'countdown';
    measureDisplayCadence();
    last = performance.now();
    $('race-menu').hidden = true;
    $('countdown').textContent = '3';
    $('countdown').dataset.step = '3';
    $('countdown').hidden = false;
    $('hud-stage').textContent = practice ? 'Practice' : legLabel;
    sound.resume().then(() => {
      sound.countdownBeep?.(false);
      sound.say('ready');
    }).catch(() => {});
    canvas.focus();
    renderHud();
  }
  function showMenu(done, summary) {
    $('restore-progress').hidden = true;
    clear();
    if (!done) sound.suspend().catch(() => {});
    $('race-menu').hidden = false;
    $('race-menu').firstElementChild.dataset.best = String(!!(done && summary?.best));
    $('menu-kicker').textContent = (practice ? 'Practice' : legLabel) + ' · ' + condition.name;
    $('menu-title').textContent = done ? 'Stage complete' : 'Stage paused';
    $('menu-detail').textContent = done
      ? stageTime(elapsed) + (summary.best ? ' · Personal best' : summary.previous ? ' · Best ' + stageTime(summary.previous) : '')
      : car.name + ' · ' + stageTime(elapsed);
    $('finish-report').hidden = !done;
    $('finish-report').innerHTML = done ? summary.report : '';
    const whole = done && !practice;
    $('split-times').hidden = $('run-facts').hidden = !whole;
    $('gap-chart').hidden = !whole || !ghost;
    if (practice) $('menu-title').textContent = practice.name;
    if (whole) {
      const times = [...splits, elapsed];
      $('split-times').innerHTML = route.sectors
        .map((sector, i) => {
          const sec = times[i] - (times[i - 1] ?? 0);
          const prev = bestSplits?.[i];
          const diff = Number.isFinite(prev) ? sec - prev : null;
          const badge =
            diff == null
              ? ''
              : ` <small class="split-delta ${diff <= 0 ? 'ahead' : 'behind'}">${diff <= 0 ? '-' : '+'}${Math.abs(diff).toFixed(2)}s</small>`;
          return `<div><dt>${sector.name}${badge}</dt><dd>${stageTime(sec)}</dd></div>`;
        })
        .join('');
    }
    $('resume').hidden = done;
    $('replay').hidden = !whole;
    $('practice').hidden = practice ? false : !done || worstSector === undefined || gameMode === 'rally';
    $('practice').textContent = practice ? 'Drive the whole stage' : `Practise ${route.sectors[worstSector ?? 0].name}`;
    $('recover').hidden = done || previousMode === 'countdown';
    $('menu-controls').hidden = done;
    const next = done && summary.next;
    $('next-leg').hidden = !next;
    if (next) $('next-leg').textContent = next;
    $('restart').textContent = practice ? 'Practise again' : done ? 'Drive again' : 'Restart stage';
    (next ? $('next-leg') : done ? $('restart') : $('resume')).focus();
  }
  function pause() {
    if (mode !== 'running' && mode !== 'countdown') return;
    previousMode = mode;
    mode = 'paused';
    showMenu(false);
  }
  function resume() {
    if (mode !== 'paused' || $('resume').disabled || $('controls-dialog').open) return;
    mode = previousMode;
    last = performance.now();
    accumulated = 0;
    clear();
    $('race-menu').hidden = true;
    sound.resume().catch(() => {});
    canvas.focus();
  }
  function recover() {
    if (mode !== 'running') return;
    elapsed += 3;
    penaltyMessage = 1.8;
    record.recover(timing.recoverDistance());
    resetVehicle(state, route, timing.recoverDistance(), car.mass);
    furthest = state.distance;
    idle = 0;
    settle();
    view.snap();
    renderHud();
    calledNotes = Math.max(0, notes.findIndex((note) => note.end > state.distance));
    sound.say('recover', { urgent: true });
  }
  function showGuide() {
    $('guide-name').textContent = guide.selectedOptions[0].text;
    $('guide-switch').setAttribute('aria-label', `Driving guide: ${guide.selectedOptions[0].text}`);
    $('race-hud').dataset.guide = guide.value;
  }
  function changeGuide() {
    guide.selectedIndex = (guide.selectedIndex + 1) % guide.options.length;
    guide.dispatchEvent(new Event('change'));
    showCameraToast(guide.value === 'autopilot' ? 'Autopilot · time does not count' : `${guide.selectedOptions[0].text} driving`);
  }
  // Puts a weather on screen. Resolves to false if another one was asked for meanwhile.
  function showWeather(next) {
    if (next === wanted) return weatherChange;
    wanted = next;
    weatherLoad?.abort();
    const { signal } = (weatherLoad = new AbortController());
    sound.changeWeather({ rain: next.rain, night: next.id === 'night' });
    weatherChange = view.setCondition(next, signal).then(() => {
      onScreen = next;
      return !signal.aborted;
    }, () => {
      if (!signal.aborted) {
        wanted = onScreen;
        showCameraToast('The weather could not load');
      }
      return false;
    });
    return weatherChange;
  }
  async function changeWeather() {
    const next = CONDITIONS[(CONDITIONS.indexOf(wanted) + 1) % CONDITIONS.length];
    const run = record;
    showCameraToast(`${next.name} · time does not count`);
    if (!(await showWeather(next)) || run !== record || mode === 'finished' || mode === 'replay') return;
    condition = next;
    reweathered = true;
    setRoadWeather(state, stage, next);
    record.changeWeather(next);
    planDrive();
  }
  // It can take over anywhere. Where it cannot drive on, it puts the car back like a player would.
  function driveAutopilot() {
    autopiloted = true;
    if (state.distance > furthest + 1) {
      furthest = state.distance;
      idle = 0;
    } else idle += fixed;
    if (idle > 4 || state.distance > timing.nextGate + 10) recover();
    autopilot(state, input);
  }
  // Read the corners early enough to act on, then use the quiet stretches.
  function codrive(dt) {
    const speed = Math.max(8, Math.abs(state.speed)), note = notes[calledNotes];
    const wrongWay = timing.wrongWay(state);
    if (wrongWay && !warned) warned = sound.say('wrong', { urgent: true });
    else if (!wrongWay) warned = false;
    const away = note ? note.distance - state.distance : Infinity;
    if (away < -12) calledNotes++;
    else if (away < speed * (note?.link ? 5.2 : 4.2) + 12) {
      if (sound.say(noteWords(note))) calledNotes++;
      else if (away < speed * 1.6) {
        sound.paceNoteCue(note.label);
        calledNotes++;
      }
    } else if (!note && calledNotes === notes.length && state.distance > notes.at(-1).end) {
      if (sound.say('last')) calledNotes++;
    }
    const free = away > speed * 6.5;
    offRoadFor = state.offRoad > 0.6 && speed > 9 ? offRoadFor + dt : 0;
    if (offRoadFor > 1.1 && free && sound.say('off')) offRoadFor = -6;
    const impact = state.impact || 0;
    if (impact > 0.45 && impact > lastImpact + 0.2) sound.say('crash');
    lastImpact = impact;
  }
  function finishPractice() {
    mode = 'finished';
    const { index, start, end } = practice, previous = practiceBest[index], best = !autopiloted && !reweathered && !(previous <= elapsed);
    if (best) practiceBest[index] = elapsed;
    const target = ghost && (index === route.sectors.length - 1 ? ghost.time : ghost.timeAt(end)) - ghost.timeAt(start);
    const report = ghost ? `<p class="medal-line"><b>${ghost.label} ${signed(elapsed - target)} s</b><span>${stageTime(target)} here</span></p>` : '';
    finishSummary = { best, previous, report };
    renderHud();
    sound.splitChime?.(true);
    sound.say(best && previous ? 'best' : 'done', { urgent: true });
    setTimeout(() => {
      if (mode === 'finished') sound.suspend().catch(() => {});
    }, 2400);
    showMenu(true, finishSummary);
  }
  function finish() {
    mode = 'finished';
    const times = [...splits, elapsed];
    const sectorDurations = route.sectors.map((_, i) => times[i] - (times[i - 1] ?? 0));
    recordTrace(trace, state);
    finishSummary = onFinish(elapsed, sectorDurations, Float32Array.from(trace), { amount: state.damage, bend: state.bend, dents: state.dents }, { autopiloted, reweathered, top: facts.top, jump: facts.jump });
    track('game_end', { result: 'win', duration_seconds: Math.round(elapsed) });
    renderHud();
    $('run-facts').innerHTML = [
      ['Top speed', Math.round(facts.top * 3.6) + ' km/h'],
      ['Longest jump', facts.jump > 1 ? Math.round(facts.jump) + ' m' : 'None'],
      ['Sideways', facts.sideways.toFixed(1) + ' s'],
      ['Off the road', facts.off.toFixed(1) + ' s'],
    ].map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join('');
    worstSector = undefined;
    if (ghost) {
      const comparison = compareRuns({ trace: Float32Array.from(trace), time: elapsed }, ghost, route);
      worstSector = comparison.worst.index;
      drawGap($('gap-chart'), comparison, ghost, route);
    }
    sound.splitChime?.(true);
    const spoken = sound.say(finishSummary.best ? 'best' : 'done', { urgent: true });
    setTimeout(() => {
      if (mode === 'finished') sound.suspend().catch(() => {});
    }, spoken ? 2400 : 450);
    showMenu(true, finishSummary);
  }
  function startReplay() {
    replay = createReplay({ record, car, stage, route, condition: chosen });
    showWeather(chosen);
    mode = 'replay';
    clear();
    view.reset();
    $('race-menu').hidden = true;
    $('race-hud').classList.add('replaying');
    $('replay-bar').hidden = false;
    $('replay-end').focus();
    last = performance.now();
    sound.resume().catch(() => {});
  }
  function endReplay() {
    if (mode !== 'replay') return;
    if (photo) togglePhoto();
    mode = 'finished';
    replay = undefined;
    view.film(null);
    view.chase(null);
    sound.suspend().catch(() => {});
    $('race-hud').classList.remove('replaying');
    $('replay-bar').hidden = true;
    showMenu(true, finishSummary);
  }
  function drawReplay(delta, active) {
    // The film slows down while the car is in the air.
    pace += ((replay.state.air > 0.12 ? 0.35 : 1) - pace) * (1 - Math.exp(-active * 9));
    const before = replay.condition;
    const { shown: seen, moved } = replay.advance(photo ? 0 : active * pace);
    if (moved) view.snap();
    if (replay.condition !== before) showWeather(replay.condition);
    const pose = ghost?.at(replay.elapsed);
    view.chase(pose && !pose.finished ? pose : null);
    if (photo) {
      frozen = seen;
      view.film(photo.shot);
      framePhoto();
      view.draw(seen, 0, false);
      return;
    }
    view.film(replay.film.frame(seen, active));
    view.draw(seen, Math.min(delta, 0.15));
    replay.state.openness = seen.openness;
    sound.update(replay.state, replay.input, stage, route, view.hear(seen));
    hudTimer -= delta;
    if (hudTimer <= 0) {
      hudTimer = 0.07;
      $('replay-time').textContent = stageTime(replay.elapsed);
      $('replay-speed').textContent = Math.round(Math.abs(seen.speed) * 3.6) + ' km/h';
    }
    if (replay.finished) endReplay();
  }
  // Stop the replay and walk around the car with the camera.
  function togglePhoto() {
    if (photo) photo = undefined;
    else {
      // A tall screen has to step back to fit the car in.
      const reach = Math.max(6.2, 6.5 * canvas.clientHeight / canvas.clientWidth);
      photo = { turn: 0.65, rise: 0.13, reach, shot: { still: true, eye: {}, target: {}, fov: 38, blur: 0 } };
      replay.film.next();
      // Frame it now: the save button may be faster than the next free frame.
      drawReplay(0, 0);
    }
    fingers.clear();
    (photo ? sound.suspend() : sound.resume()).catch(() => {});
    $('race-hud').classList.toggle('photographing', Boolean(photo));
    $('replay-photo').querySelector('span').textContent = photo ? 'Back to the replay' : 'Take a picture';
    $('replay-camera').hidden = Boolean(photo);
    $('photo-tools').hidden = !photo;
  }
  function framePhoto() {
    const { eye, target } = photo.shot, angle = frozen.heading + photo.turn, y = frozen.supportY ?? frozen.y;
    const out = Math.cos(photo.rise) * photo.reach;
    Object.assign(target, { x: frozen.x, y: y + 0.62, z: frozen.z });
    Object.assign(eye, { x: frozen.x + Math.sin(angle) * out, z: frozen.z - Math.cos(angle) * out });
    eye.y = Math.max(target.y + Math.sin(photo.rise) * photo.reach, route.heightAt(eye.x, eye.z, frozen.distance) + 0.25);
    photo.shot.blur = Number($('photo-blur').value) / 1000;
  }
  function movePhoto(turn, rise, zoom) {
    photo.turn += turn;
    photo.rise = clamp(photo.rise + rise, -0.12, 1.35);
    photo.reach = clamp(photo.reach * zoom, 2.9, 24);
  }
  async function savePhoto() {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await view.picture(frozen));
    link.download = `rally-atlas-${stage.id}-${stageTime(replay.elapsed).replace(/[:.]/g, '-')}.jpg`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }
  function readInputs(dt) {
    const pads = navigator.getGamepads?.() || [];
    let pad = pads[gamepadIndex];
    if (!pad || pad.mapping !== 'standard') pad = Array.from(pads).find((p) => p?.mapping === 'standard');
    if (activePad && !pad) pause();
    activePad = !!pad;
    gamepadIndex = pad?.index ?? -1;
    const start = !!pad?.buttons[9]?.pressed;
    if (start && !startHeld && mode === 'replay') endReplay();
    else if (start && !startHeld) {
      if (mode === 'paused') resume();
      else pause();
    }
    startHeld = start;
    if (guide.value === 'autopilot') {
      keySteer = 0;
      return;
    }
    const down = (key) => {
      for (const code of held) if (keys[code] === key) return true;
      for (const drive of touches.values()) if (drive === key) return true;
      return false;
    };
    const analog = pad?.axes[0] || 0;
    const digitalTarget = (Number(down('right')) - Number(down('left'))) * reach;
    keySteer = dt > 0 ? turnWheel(keySteer, digitalTarget, state.speed, dt) : digitalTarget;
    input.steer = clamp(
      keySteer +
        (Math.abs(analog) > 0.1 ? (analog - Math.sign(analog) * 0.1) / 0.9 : 0),
      -1,
      1,
    );
    input.throttle = Math.max(Number(down('throttle')), pad?.buttons[7]?.value || 0);
    input.brake = Math.max(Number(down('brake')), pad?.buttons[6]?.value || 0);
    input.handbrake = Number(down('handbrake') || !!pad?.buttons[0]?.pressed);
    if (guide.value === 'easy') easy(state, input);
    const change = Number(!!pad?.buttons[5]?.pressed) - Number(!!pad?.buttons[4]?.pressed);
    if (change && !shiftHeld) shift = change;
    shiftHeld = change !== 0;
  }
  // The pad shakes with the road, the tyres and every knock. A phone only
  // answers the knocks, because its motor cannot vary its strength.
  function rumble(now) {
    const knock = Math.max(state.impact || 0, (state.landingImpact || 0) * 0.8);
    const pad = activePad && navigator.getGamepads()[gamepadIndex];
    if (pad?.vibrationActuator?.playEffect && now - rumbled > 60) {
      rumbled = now;
      const buzz = state.air > 0.03 ? 0 : Math.min(1, Math.abs(state.speed) / 20) * (0.3 * state.offRoad + 0.35 * state.slip + 0.25 * state.bumpIntensity);
      if (knock > 0.08 || buzz > 0.03)
        pad.vibrationActuator.playEffect('dual-rumble', { duration: 80, strongMagnitude: Math.min(1, knock), weakMagnitude: Math.min(1, buzz + knock * 0.5) }).catch(() => {});
    } else if (touches.size && knock > 0.3 && now - rumbled > 400) {
      rumbled = now;
      navigator.vibrate?.(Math.round(60 * knock));
    }
  }
  function renderHud() {
    $('key-hints').hidden = !newcomer || state.distance > 160;
    const km = (state.distance / 1000).toFixed(2);
    $('timer').textContent = stageTime(elapsed);
    $('hud-split').hidden = elapsed >= splitDisplayUntil;
    $('speed').textContent = Math.round(Math.abs(state.speed) * 3.6);
    $('gear').textContent = state.gear < 0 ? 'R' : state.gear;
    const rpm = clamp(state.rpm / state.setup.redline, 0, 1);
    $('rpm-fill').style.transform = 'scaleX(' + rpm + ')';
    $('damage-row').hidden = !state.fragile || state.damage < 0.01;
    $('damage-fill').style.transform = 'scaleX(' + state.damage + ')';
    $('boost-fill').style.transform = 'scaleX(' + clamp(state.boost || 0, 0, 1) + ')';
    $('pedal-gas').style.transform = 'scaleY(' + clamp(input.throttle, 0, 1) + ')';
    $('pedal-brake').style.transform = 'scaleY(' + clamp(Math.max(input.brake, input.handbrake), 0, 1) + ')';
    $('gauge').dataset.shift = rpm > 0.9 ? '1' : '0';
    $('gauge').dataset.rpmZone = rpm > 0.9 ? '3' : rpm > 0.78 ? '2' : rpm > 0.55 ? '1' : '0';
    $('gauge').dataset.slip = (state.slip || 0) > 0.34 ? '1' : '0';
    $('progress').textContent = km + ' / ' + (route.length / 1000).toFixed(2) + ' km';
    $('progress-fill').style.transform = 'scaleX(' + clamp(state.distance / route.length, 0, 1) + ')';
    $('sector').textContent = (
      route.sectors.find((s) => state.distance < s.end) || route.sectors.at(-1)
    ).name;
    const note = notes.find((n) => n.end >= state.distance + 1);
    let next;
    let call = '', distance = '', turn = '', symbol = '', severity = '';
    if (penaltyMessage > 0) call = 'Recovery +3 s';
    else if (state.distance > timing.nextGate + 10) call = 'Missed gate · Recover car';
    else if (timing.wrongWay(state)) {
      call = 'Wrong way';
      symbol = '#bend-Hairpin';
      severity = 'WrongWay';
    } else if (note && note.distance - state.distance < Math.max(55, Math.abs(state.speed) * 4.5)) {
      const meters = Math.max(0, Math.round((note.distance - state.distance) / 5) * 5);
      turn = note.jump ? '' : note.right ? 'right' : 'left';
      symbol = '#bend-' + note.symbol;
      severity = note.symbol;
      call = note.jump ? 'Jump' : (note.grade ? `${turn} ${note.grade}` : `Hairpin ${turn}`) + (note.shape ? ' ' + note.shape : '');
      next = notes[notes.indexOf(note) + 1];
      distance = meters > 5 ? ' ' + meters + ' m' : ' Now';
    } else if (route.length - state.distance < 90) call = 'Finish';
    if (paceCall.textContent !== call) paceCall.textContent = call;
    if (paceDistance.textContent !== distance) paceDistance.textContent = distance;
    if (pacePanel.dataset.turn !== turn) pacePanel.dataset.turn = turn;
    if (pacePanel.dataset.severity !== severity) pacePanel.dataset.severity = severity;
    if (symbol && paceSymbol.getAttribute('href') !== symbol) paceSymbol.setAttribute('href', symbol);
    const follows = next && next.distance - note.end < 90 ? next.jump ? 'Jump' : (next.grade ? (next.right ? 'R' : 'L') + next.grade : 'H' + (next.right ? 'R' : 'L')) : '';
    if (paceNext.textContent !== follows) paceNext.textContent = follows;
    pacePanel.hidden = !call;
    const gap = ghost && mode === 'running' && state.distance > (practice?.start ?? 0) + 25 ? elapsed + ghostLag() - ghost.timeAt(state.distance) : null;
    $('hud-gap').hidden = gap === null;
    if (gap !== null) {
      $('hud-gap').textContent = `${ghost.label} ${signed(gap)}`;
      $('hud-gap').dataset.delta = gap < 0 ? 'ahead' : 'behind';
    }
    // The crews are taken to share out their time along the stage as the ghost does.
    const place = placeAt && !practice && mode === 'running' && state.distance > 25
      ? placeAt(ghost ? ghost.timeAt(state.distance) / ghost.time : state.distance / route.length, elapsed) : null;
    $('hud-place').hidden = !place;
    if (place && $('hud-place').textContent !== place.text) {
      $('hud-place').textContent = place.text;
      // A place won or lost flashes once.
      if (lastRank) $('hud-place').dataset.trend = place.rank < lastRank ? 'gained' : place.rank > lastRank ? 'lost' : '';
      $('hud-place').style.animation = 'none';
      void $('hud-place').offsetWidth;
      $('hud-place').style.animation = '';
      lastRank = place.rank;
    }
    map(reverse, state, ghost && mode === 'running' ? ghost.at(elapsed + ghostLag()) : null);
    if (perfReadout) {
      const { fps, detail, scale, drawn, reach, gpu, calls, triangles, sight } = view.getStats();
      perfReadout.textContent = `${fps} fps · trees ${Math.round(sight.branches)}/${Math.round(sight.crowns)}/${Math.round(sight.skyline)} m · detail ${detail} · scale ${scale}/${drawn} · reach ${reach} · ${gpu ? gpu.toFixed(1) + ' ms gpu · ' : ''}${calls} calls · ${Math.round(triangles / 1000)}k tris`;
    }
  }
  function loop(now) {
    frame = requestAnimationFrame(loop);
    if (view.busy()) return;
    const delta = Math.max(0, (now - last) / 1000);
    last = now;
    readInputs(delta);
    if (mode === 'paused' || mode === 'finished') return;
    const activeDelta = activeFrameSeconds(delta, previousGap);
    previousGap = delta;
    if (mode === 'replay') return drawReplay(delta, activeDelta);
    if (mode === 'countdown') {
      // The clock waits for a sky that is still loading.
      if (wanted === onScreen) countdown -= activeDelta;
      if (countdown <= 0) {
        mode = 'running';
        // The chosen sky may have failed to come back after a restart.
        reweathered ||= onScreen !== chosen;
        track('game_start');
        $('countdown').textContent = 'Go';
        $('countdown').dataset.step = 'Go';
        sound.countdownBeep?.(true);
        sound.say('go', { urgent: true });
        accumulated = 0;
      } else {
        const remaining = String(Math.ceil(countdown));
        if ($('countdown').textContent !== remaining) {
          $('countdown').textContent = remaining;
          $('countdown').dataset.step = remaining;
          sound.countdownBeep?.(false);
        }
      }
    } else {
      elapsed += activeDelta;
      penaltyMessage = Math.max(0, penaltyMessage - activeDelta);
      $('countdown').hidden = elapsed > 0.75 || state.distance > (practice?.lead ?? 0) + 8;
      accumulated += activeDelta;
      while (accumulated >= fixed) {
        const before = state.recoveries;
        settle();
        input.shift = shift;
        shift = 0;
        if (guide.value === 'autopilot') driveAutopilot();
        record.step(input);
        stepVehicle(state, input, fixed, car, stage, route);
        const speed = Math.abs(state.speed);
        facts.top = Math.max(facts.top, speed);
        if (speed > 6 && Math.abs(state.sideSpeed) > speed * 0.2) facts.sideways += fixed;
        if (state.offRoad > 0.5) facts.off += fixed;
        if (state.air > 0.03) flight += Math.abs(state.speed) * fixed;
        else if (flight) {
          facts.jump = Math.max(facts.jump, flight);
          if (flight > 7) showCameraToast(`Jump ${Math.round(flight)} m`);
          flight = 0;
        }
        if (state.recoveries !== before) recover();
        timing.advance(state);
        if (practice && !practice.timed) {
          elapsed = accumulated;
          practice.timed = timing.recoverDistance() >= practice.start;
        }
        accumulated -= fixed;
        // A recovery adds three seconds at once. The ghost waits them out.
        while ((trace.length / TRACE.length) * traceStep <= elapsed - accumulated) recordTrace(trace, state);
        const sector = route.sectors[splits.length];
        if (!practice && splits.length < route.sectors.length - 1 && timing.recoverDistance() >= sector.end) {
          const split = Math.max(0, elapsed - accumulated);
          const duration = split - (splits.at(-1) ?? 0);
          splits.push(split);
          splitDisplayUntil = split + 4;
          const prevSplit = bestSplits?.[splits.length - 1];
          const delta = Number.isFinite(prevSplit) ? duration - prevSplit : null;
          const deltaStr = delta == null ? '' : ` (${delta <= 0 ? '-' : '+'}${Math.abs(delta).toFixed(2)} s)`;
          $('hud-split').textContent = `Split ${splits.length} · ${stageTime(duration)}${deltaStr}`;
          if (delta == null) delete $('hud-split').dataset.delta;
          else $('hud-split').dataset.delta = delta <= 0 ? 'ahead' : 'behind';
          sound.splitChime?.(false);
          const gap = ghost ? split - ghost.timeAt(sector.end) : delta;
          if (gap !== null && !(notes[calledNotes]?.distance - state.distance < 6.5 * state.speed)) sound.say(gap < 0 ? 'ahead' : 'behind');
        }
        if (practice ? timing.finished || timing.recoverDistance() >= practice.end : timing.finished) {
          (practice ? finishPractice : finish)();
          break;
        }
      }
    }
    if (mode === 'running') {
      codrive(activeDelta);
      rumble(now);
    }
    if (mode !== 'finished') sound.update(state, input, stage, route, view.hear(state));
    if (mode === 'countdown') {
      view.drawGrid(state);
      return;
    }
    const pose = ghost?.at(elapsed + ghostLag());
    view.chase(pose && !pose.finished ? pose : null);
    view.draw(blendVehicle(shown, previous, state, accumulated / fixed), Math.min(delta, 0.15));
    // The view measures how enclosed the road is. The reverb follows it.
    state.openness = shown.openness;
    hudTimer -= delta;
    if (hudTimer <= 0) {
      renderHud();
      hudTimer = 0.07;
    }
  }
  on(window, 'keydown', (e) => {
    // Let the controls dialog handle Escape and keyboard navigation while the race stays paused.
    if (e.defaultPrevented || $('controls-dialog').open) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      if (!e.repeat) {
        if (mode === 'paused') resume();
        else if (mode === 'replay') endReplay();
        else pause();
      }
      return;
    }
    if (mode === 'replay' && photo) {
      const move = photoKeys[e.code];
      if (move && e.target !== $('photo-blur')) {
        e.preventDefault();
        movePhoto(...move);
      }
    } else if (mode === 'replay' && e.code === 'KeyC') replay.film.next();
    if (mode === 'replay' && e.code === 'KeyP' && !e.repeat) togglePhoto();
    if (mode !== 'running' && mode !== 'countdown') return;
    if (keys[e.code]) {
      e.preventDefault();
      if (!e.repeat) sound.unlockOnInput();
      held.add(e.code);
    }
    if (!e.repeat && (e.code === 'KeyE' || e.code === 'KeyQ')) shift = e.code === 'KeyE' ? 1 : -1;
    if (!e.repeat && e.code === 'KeyP') changeGuide();
    if (!e.repeat && e.code === 'KeyO') changeWeather();
    if (!e.repeat && e.code === 'KeyR') recover();
    if (!e.repeat && e.code === 'KeyC') showCameraToast(view.changeCamera());
    if (!e.repeat && e.code === 'KeyM') $('race-sound')?.click();
  });
  on(window, 'keyup', (e) => {
    if (keys[e.code]) held.delete(e.code);
  });
  on($('replay'), 'click', startReplay);
  on($('replay-end'), 'click', endReplay);
  on($('replay-camera'), 'click', () => replay.film.next());
  on($('replay-photo'), 'click', togglePhoto);
  on($('photo-save'), 'click', savePhoto);
  // Drag to go around the car, pinch or scroll to come closer.
  on(canvas, 'pointerdown', (e) => {
    if (!photo) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      if (e.isTrusted) { fingers.delete(e.pointerId); return; }
    }
  });
  on(canvas, 'pointermove', (e) => {
    const finger = fingers.get(e.pointerId);
    if (!finger || !photo) return;
    let other;
    for (const f of fingers.values()) if (f !== finger) { other = f; break; }
    const before = other && Math.hypot(finger.x - other.x, finger.y - other.y);
    if (!other) movePhoto((finger.x - e.clientX) * 0.006, (e.clientY - finger.y) * 0.005, 1);
    finger.x = e.clientX;
    finger.y = e.clientY;
    if (other) movePhoto(0, 0, before / Math.max(1, Math.hypot(finger.x - other.x, finger.y - other.y)));
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) on(canvas, type, (e) => fingers.delete(e.pointerId));
  on(canvas, 'wheel', (e) => photo && movePhoto(0, 0, Math.exp(clamp(e.deltaY, -60, 60) * 0.002)));
  on(window, 'blur', pause);
  on(document, 'visibilitychange', () => {
    if (!document.hidden) return;
    endReplay();
    pause();
  });
  on(canvas, 'webglcontextlost', (e) => {
    e.preventDefault();
    restoreController?.abort();
    endReplay();
    pause();
    $('menu-title').textContent = 'Graphics interrupted';
    $('menu-detail').textContent = 'Waiting for the browser to restore graphics…';
    $('restore-progress').hidden = true;
    for (const id of ['resume', 'restart', 'recover']) $(id).disabled = true;
    $('exit').focus();
  });
  on(canvas, 'webglcontextrestored', () => {
    if (mode !== 'paused' && mode !== 'finished') return;
    const controller = new AbortController();
    restoreController = controller;
    const { signal } = controller;
    const bar = $('restore-progress');
    bar.value = 0;
    bar.hidden = false;
    function onProgress(fraction, phase) {
      if (signal.aborted) return;
      bar.value = Math.max(bar.value, fraction);
      if ($('menu-detail').textContent !== phase) $('menu-detail').textContent = phase;
    }
    onProgress(0, 'Restoring the driving view');
    // A second loss can interrupt a partially uploaded stage. Wait for that
    // attempt to leave the renderer before starting work on the new context.
    restoring = restoring.then(async () => {
      try {
        signal.throwIfAborted();
        await view.configure(route, car, { signal, onProgress });
        await view.startingGrid(state, { signal, onProgress });
        signal.throwIfAborted();
        for (const id of ['resume', 'restart', 'recover']) $(id).disabled = false;
        showMenu(mode === 'finished', finishSummary);
      } catch {
        if (!signal.aborted) {
          bar.hidden = true;
          $('menu-detail').textContent = 'Return to the hub to reload the stage.';
        }
      } finally {
        if (restoreController === controller) restoreController = undefined;
      }
    });
  });
  on($('pause'), 'click', pause);
  on($('resume'), 'click', resume);
  on($('restart'), 'click', () => {
    view.reset();
    startCountdown();
  });
  on($('practice'), 'click', () => {
    if (practice) practice = undefined;
    else setPractice(worstSector);
    view.reset();
    startCountdown();
  });
  on($('recover'), 'click', () => {
    resume();
    recover();
  });
  on($('exit'), 'click', onExit);
  on($('next-leg'), 'click', onNext);
  on($('view-camera'), 'click', () => {
    showCameraToast(view.changeCamera());
    canvas.focus();
  });
  on($('guide-switch'), 'click', () => {
    changeGuide();
    canvas.focus();
  });
  on(guide, 'change', () => {
    // The autopilot counts its progress from where it takes over.
    furthest = state.distance;
    idle = 0;
    showGuide();
  });
  showGuide();
  const driveButtons = Array.from(document.querySelectorAll('[data-drive]'));
  const showTouches = () => {
    for (let i = 0; i < driveButtons.length; i++) {
      const b = driveButtons[i];
      const drive = b.dataset.drive;
      let active = false;
      for (const value of touches.values()) if (value === drive) { active = true; break; }
      b.classList.toggle('active', active);
    }
  };
  let steeringBox = null;
  on(window, 'resize', () => { steeringBox = null; });
  driveButtons.forEach((b) => {
    const steering = b.closest('.steering');
    on(b, 'pointerdown', (e) => {
      e.preventDefault();
      sound.unlockOnInput();
      touches.set(e.pointerId, b.dataset.drive);
      try {
        b.setPointerCapture(e.pointerId);
      } catch {
        if (e.isTrusted) { touches.delete(e.pointerId); return; }
      }
      if (steering) steeringBox = steering.getBoundingClientRect();
      showTouches();
      slide(e);
    });
    // The wheel turns fully from the middle of a button outwards, less towards
    // the gap between the two, and the thumb may cross over.
    function slide(e) {
      if (!steering || !touches.has(e.pointerId)) return;
      const box = steeringBox || (steeringBox = steering.getBoundingClientRect());
      if (!box.width) return;
      const turn = clamp((e.clientX - box.left - box.width / 2) / (box.width / 4), -1, 1);
      reach = Math.abs(turn);
      touches.set(e.pointerId, turn < 0 ? 'left' : 'right');
      showTouches();
    }
    on(b, 'pointermove', slide);
    const release = (e) => {
      touches.delete(e.pointerId);
      if (steering) { reach = 1; steeringBox = null; }
      showTouches();
    };
    on(b, 'pointerup', release);
    on(b, 'pointercancel', release);
    on(b, 'lostpointercapture', release);
  });
  for (const id of ['resume', 'restart', 'recover']) $(id).disabled = false;
  $('restore-progress').hidden = true;
  $('camera-toast').hidden = true;
  onReady?.();
  if (firstPractice !== null) {
    setPractice(firstPractice);
    view.reset();
  }
  startCountdown();
  if (document.hidden) pause();
  last = performance.now();
  frame = requestAnimationFrame(loop);
  return {
    dispose() {
      cancelAnimationFrame(frame);
      clearTimeout(toastTimer);
      $('camera-toast').hidden = true;
      endReplay();
      restoreController?.abort();
      weatherLoad?.abort();
      events.abort();
      perfReadout?.remove();
      clear();
      return Promise.all([restoring, weatherChange]);
    },
  };
}
