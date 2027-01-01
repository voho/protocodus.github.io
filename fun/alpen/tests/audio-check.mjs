// Run with: node tests/audio-check.mjs
// Exercise the production audio graph and scheduling; the browser companion
// renders that graph through OfflineAudioContext to check the actual waveform.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createAudio } from '../js/audio.js';
import * as THREE from '../../../assets/vendor/three/three.module.min.js';
import { Rider } from '../js/rider.js';
import { RIDER } from '../js/config.js';

let clock = 100;
let context;
let nextTimer = 0;
const timers = new Map();
const saved = new Map();
globalThis.performance = { now: () => clock };
globalThis.localStorage = {
  getItem: key => saved.get(key) ?? null,
  setItem: (key, value) => saved.set(key, value),
};
globalThis.setTimeout = (callback, delay) => {
  callback.delay = delay; timers.set(++nextTimer, callback); return nextTimer;
};
globalThis.clearTimeout = id => timers.delete(id);
globalThis.requestAnimationFrame = () => {};

class Param {
  value = 0;
  events = [];
  automation = [];
  setTargetAtTime(value, time, response) {
    assert.ok(Number.isFinite(value) && Number.isFinite(time) && response > 0);
    this.value = value;
    this.events.push({ value, time, response });
  }
  record(kind, value, time) {
    this.value = value;
    this.events.push({ kind, value, time }); this.automation.push({ kind, value, time });
  }
  setValueAtTime(value, time) { this.record('set', value, time); }
  exponentialRampToValueAtTime(value, time) { this.record('exponential', value, time); }
  linearRampToValueAtTime(value, time) { this.record('linear', value, time); }
  at(time) {
    let previous = { time: 0, value: 0 };
    for (const event of this.automation) {
      if (time < event.time) {
        const t = (time - previous.time) / (event.time - previous.time);
        if (event.kind === 'linear') return previous.value + (event.value - previous.value) * t;
        if (event.kind === 'exponential') return previous.value * (event.value / previous.value) ** t;
        return previous.value;
      }
      previous = event;
    }
    return previous.value;
  }
  cancelScheduledValues(time) {
    this.events.push({ kind: 'cancel', time });
    this.automation = this.automation.filter(event => event.time < time);
  }
  cancelAndHoldAtTime(time) {
    const value = this.at(time);
    this.cancelScheduledValues(time); this.record('hold', value, time);
  }
}

class Node {
  connections = [];
  connect(node) { this.connections.push(node); return node; }
  disconnect() { this.connections.length = 0; }
}
class Source extends Node {
  starts = [];
  stops = [];
  ended = false;
  start(time = 0) { this.starts.push(time); }
  stop(time = 0) { this.stops.push(time); }
  finish() { this.ended = true; this.onended?.(); }
}

class TestContext {
  sampleRate = 44100;
  currentTime = 0;
  state = 'running';
  destination = new Node();
  sources = [];
  filters = [];
  gains = [];
  panners = [];
  oscillators = [];
  constructor() { context = this; }
  createGain() {
    const node = Object.assign(new Node(), { gain: new Param() });
    this.gains.push(node); return node;
  }
  createDynamicsCompressor() {
    return Object.assign(new Node(), Object.fromEntries(
      ['threshold', 'knee', 'ratio', 'attack', 'release'].map(key => [key, new Param()])));
  }
  createBuffer(channels, length) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { getChannelData: channel => data[channel] };
  }
  createBufferSource() {
    const node = Object.assign(new Source(), { playbackRate: new Param() });
    this.sources.push(node); return node;
  }
  createBiquadFilter() {
    const node = Object.assign(new Node(), { frequency: new Param(), Q: new Param() });
    this.filters.push(node); return node;
  }
  createStereoPanner() {
    const node = Object.assign(new Node(), { pan: new Param() });
    this.panners.push(node); return node;
  }
  createOscillator() {
    const node = Object.assign(new Source(), { frequency: new Param() });
    this.oscillators.push(node); return node;
  }
  async suspend() { this.state = 'suspended'; }
  async resume() { this.state = 'running'; }
}

globalThis.window = { AudioContext: TestContext, addEventListener() {}, removeEventListener() {} };

const audio = createAudio();
audio.start();
assert.equal(context.sources.length, 10, 'ten continuous voices');
assert.equal(context.panners.length, 1, 'one shared snow panner');
assert.equal(context.gains[4].connections[0], context.panners[0], 'edge is spatial');
assert.equal(context.gains[5].connections[0], context.panners[0], 'wash shares the same panner');
for (const index of [1, 2, 3, 6]) {
  assert.equal(context.gains[index].connections[0], context.gains[0], 'wind, rumble and body remain central');
}

const snowGains = () => context.gains.slice(3, 7).map(node => node.gain.value);
const target = (speed, grounded = true, lean = 0, surface = null) => {
  clock += 40;
  audio.ambience(speed, 7, grounded, 0, 0.8, 0, surface, 0, lean);
};
target(30, true, -RIDER.lean);
assert.equal(context.panners[0].pan.value, 0.38, 'physical right carve places the edge on the right');
target(30, true, RIDER.lean);
assert.equal(context.panners[0].pan.value, -0.38, 'left carve places the edge on the left');
target(30, true, -RIDER.lean * 100);
assert.equal(context.panners[0].pan.value, 0.38, 'pan stays bounded');

// The established speed range has the same filter targets as before.
target(21);
assert.equal(context.filters[0].frequency.value, 260 + 0.25 * 1500);
assert.equal(context.filters[1].frequency.value, 950 + ((0.5 - 0.45) / 0.55) * 1750);
target(42);
const at42 = context.filters.map(node => node.frequency.value);
const gains42 = context.gains.slice(1).map(node => node.gain.value);
target(84);
const at84 = context.filters.map(node => node.frequency.value);
assert.equal(at84[0] - at42[0], 450, 'wind keeps brightening beyond the old ceiling');
assert.equal(at84[1] - at42[1], 750, 'whistle distinguishes flow speed');
assert.equal(at84[3] - at42[3], 400, 'loaded edge also gains high-speed timbre');
assert.deepEqual(context.gains.slice(1).map(node => node.gain.value), gains42,
  'extra speed adds no loudness');
target(1e9);
for (const [index, bound] of [[0, 900], [1, 1500], [2, 70], [3, 800]]) {
  assert.ok(context.filters[index].frequency.value > at84[index]);
  assert.ok(context.filters[index].frequency.value < at42[index] + bound,
    'extreme speed stays within the authored filter range');
}

// Takeoff arrives inside the ordinary control throttle. It still retires all
// four snow voices immediately; the wind remains and airborne lean is ignored.
clock += 1;
audio.ambience(30, 7, false, 0, 0.8, 0, null, 0, RIDER.lean);
assert.deepEqual(snowGains(), [0, 0, 0, 0]);
assert.equal(Math.abs(context.panners[0].pan.value), 0);
assert.ok(context.gains[1].gain.value > 0, 'air movement retains wind');
assert.equal(context.gains[3].gain.events.at(-1).response, 0.025, 'snow leaves promptly');
const writes = context.filters[0].frequency.events.length;
clock += 1;
audio.ambience(35, 0, false, 0);
assert.equal(context.filters[0].frequency.events.length, writes, 'steady-state controls retain the throttle');
clock += 1;
audio.ambience(30, 7, true, 0, 0.8);
assert.ok(snowGains()[0] > 0, 'touchdown also bypasses the throttle');

// The actual rider stays ungrounded through a fall, even when its body is
// sliding on snow. Feed the same body-contact signal main uses; ordinary
// board voices must remain silent until the rider gets up.
{
  const r = new Rider(THREE, { height: () => 0, canStall: () => false });
  r.pos.set(0, 3, 0); r.vel.set(0, -2, -20);
  r.state = 'air'; r.grounded = false; r.airTime = .8;
  let impacts = 0, airborne = 0, sliding = 0, rising = 0;
  r.on('impact', () => impacts++);
  assert.equal(r.strike(0, 1, 1), 'fall');
  const dt = 1 / 120;
  const input = { turn: 0, tuck: false, brake: false, jump: false, trickGrab: false, trickFlip: false };
  for (let i = 0; r.state !== 'ride' && i < 1200; i++) {
    r.step(dt, input);
    const tumbleSlide = r.state === 'fall' && !r.airborne ? r.speed : 0;
    clock += dt * 1000; context.currentTime += dt;
    audio.ambience(r.speed, r.slide, r.grounded, 0, r.carveLoad, tumbleSlide, null, r.chatter, r.roll);
    if (r.state === 'fall') {
      assert.equal(r.grounded, false, 'a sliding body is not a grounded snowboard');
      assert.deepEqual(snowGains().slice(0, 3), [0, 0, 0], 'tumbling never adds board rumble, edge or wash');
      if (r.airborne) {
        airborne++;
        assert.equal(snowGains()[3], 0, 'an airborne tumble has no continuous body scrape');
      } else if (r.speed > 0) {
        sliding++;
        assert(snowGains()[3] > 0, 'real moving body contact produces the missing scrape');
      }
    } else if (r.state === 'rise') {
      rising++;
      assert.equal(snowGains()[3], 0, 'getting up clears body drag');
      assert(snowGains()[0] > 0, 'the board mix returns during recovery');
    }
  }
  assert.equal(r.state, 'ride');
  assert(impacts > 0 && airborne > 0 && sliding > 0 && rising > 0,
    'the real trace includes ballistic tumbling, bounce impacts, sliding and recovery');
  assert.equal(context.sources.length, 10, 'body sliding reuses the existing ten continuous voices');
}

const bodyTarget = (speed, bodySpeed, grounded = false, rock = 0, elapsed = 40) => {
  clock += elapsed;
  audio.ambience(speed, 7, grounded, 0, .8, bodySpeed,
    { rock, ice: 0, powder: 0 }, 0, RIDER.lean);
  return context.gains[6].gain.value;
};
bodyTarget(20, 0);
const contactWrites = context.gains[6].gain.events.length;
assert(bodyTarget(20, 20, false, 0, 1) > 0, 'body touchdown inside the throttle immediately starts scraping');
assert.equal(context.gains[6].gain.events.length, contactWrites + 1);
assert.deepEqual(snowGains().slice(0, 3), [0, 0, 0]);
assert.equal(Math.abs(context.panners[0].pan.value), 0, 'a fallen body remains central despite the old carve lean');
const bodyWrites = context.filters[0].frequency.events.length;
bodyTarget(21, 21, false, 0, 1);
assert.equal(context.filters[0].frequency.events.length, bodyWrites, 'unchanged body contact retains the 35 ms throttle');
assert.equal(bodyTarget(20, 0, false, 0, 1), 0, 'a body leaving the snow immediately retires its scrape');
assert.equal(context.gains[6].gain.events.at(-1).response, .025, 'airborne body scrape releases promptly');
assert(bodyTarget(20, 20, false, 0, 1) > 0, 'a later body contact can return inside the same throttle window');
const slowBody = bodyTarget(.3, .3), movingBody = bodyTarget(3, 3);
assert(slowBody > 0 && slowBody < movingBody * .05, 'body drag fades smoothly near a stop');
assert.equal(bodyTarget(0, 0), 0, 'a stopped body adds no scrape');
assert.equal(bodyTarget(20, 0, false, 1), 0, 'flying over rock cannot scrape without body or board contact');
assert(bodyTarget(20, 0, true, 1) > 0, 'ordinary board-on-rock scraping remains audible');
assert.equal(bodyTarget(20, 0, true, 0), 0, 'ordinary clean snow does not gain a body scrape');

target(0, true, RIDER.lean, { rock: 1, ice: 0, powder: 0 });
assert.deepEqual(snowGains(), [0, 0, 0, 0], 'a stationary board does not scrape or rumble');
assert.equal(Math.abs(context.panners[0].pan.value), 0, 'stationary lean cannot move the sound');
audio.toggleMute();
target(84, true, -RIDER.lean);
assert.equal(context.gains[0].gain.value, 0);
assert.ok(context.gains[3].gain.value > 0, 'muted voices still track the current ride');
assert(bodyTarget(20, 20) > 0, 'muted body contact still tracks the current fall');
assert.equal(context.gains[0].gain.value, 0, 'the master keeps body drag muted');
audio.toggleMute();

const pausedWrites = context.filters[0].frequency.events.length;
audio.quiet();
assert.equal(bodyTarget(20, 20), 0, 'paused body contact cannot repopulate the quiet mix');
target(120, false);
audio.land(10);
assert.equal(context.filters[0].frequency.events.length, pausedWrites);
assert.equal(context.sources.length, 10, 'pause never queues stale one-shots');
assert.equal(context.oscillators.length, 0);
for (const timer of timers.values()) timer();
await Promise.resolve();
assert.equal(context.state, 'suspended');
audio.start();
assert.equal(context.state, 'running');
assert(bodyTarget(20, 20, false, 0, 0) > 0, 'resume immediately restores a current body slide');
audio.ambience(30, 0, true, 0);
assert.ok(context.gains[3].gain.value > 0, 'resume immediately repopulates the ride mix');
assert.equal(context.sources.length, 10, 'resume reuses the graph');

// Older browsers keep all six voices when the optional panner is missing or
// refuses creation. No per-update nodes are needed in either path.
for (const panner of [undefined, () => { throw new Error('unsupported'); }]) {
  window.AudioContext = class extends TestContext {
    createStereoPanner = panner;
  };
  const mono = createAudio();
  mono.start();
  for (let i = 0; i < 100; i++) {
    clock += 40;
    mono.ambience(20 + i, 3, true, 0, 0.5, 0, null, 0, -RIDER.lean);
  }
  assert.equal(context.sources.length, 10);
  assert.equal(context.panners.length, 0);
  assert.ok(context.gains[4].gain.value > 0, 'mono fallback keeps the carve');
  clock += 40;
  mono.ambience(20, 7, false, 0, .8, 20);
  assert(context.gains[6].gain.value > 0, 'mono fallback keeps body dragging');
  assert.deepEqual(context.gains.slice(3, 6).map(node => node.gain.value), [0, 0, 0]);
  assert.equal(context.sources.length, 10, 'mono body contact adds no extra voice');
}

const shots = ctx => [...ctx.oscillators, ...ctx.sources.slice(10)];
const envelope = source => {
  let node = source.connections[0];
  while (!node.gain) node = node.connections[0];
  return node;
};
const fresh = (fallback = false) => {
  timers.clear();
  window.AudioContext = class extends TestContext {
    createGain() {
      const node = super.createGain();
      if (fallback) node.gain.cancelAndHoldAtTime = undefined;
      return node;
    }
  };
  const audio = createAudio(); audio.start();
  return { audio, ctx: context };
};

// Thunder borrows the existing brown noise and schedules one quiet, rounded
// arrival. Repeated or adjacent strikes cannot pile up pending/active voices.
{
  const { audio, ctx } = fresh();
  audio.thunder();
  assert.equal(shots(ctx).length, 1);
  const source = shots(ctx)[0], gain = envelope(source), start = source.starts[0], end = source.stops[0];
  const attack = gain.gain.automation.find(event => event.kind === 'linear');
  assert(start > 0 && start < .5, 'a distant rumble follows the flash after a short delay');
  assert(attack.time - start >= .15 && attack.time - start <= .3);
  assert.equal(gain.gain.at(start), 0);
  assert(Math.abs(gain.gain.at((start + attack.time) / 2) - attack.value / 2) < 1e-12,
    'thunder grows from silence instead of starting with an impact');
  assert(attack.value > 0 && attack.value < .16, 'thunder stays below the existing impact burst gain');
  assert.equal(source.buffer, ctx.sources[0].buffer, 'thunder reuses the existing brown buffer');
  assert.equal(gain.connections[0], ctx.gains[0], 'thunder shares the mute gain and limiter');
  assert.equal(ctx.oscillators.length, 0); assert.equal(ctx.panners.length, 1);
  assert(ctx.sources.slice(0, 10).every(loop => loop.stops.length === 0));
  assert.equal(timers.size, 0, 'the delayed cue creates no wall-clock timer');
  for (const time of [0, start / 2, start, attack.time, 1, end - .001]) {
    ctx.currentTime = time; audio.thunder();
  }
  assert.equal(shots(ctx).length, 1, 'one authored-end bound covers pending, attacking and decaying thunder');
  ctx.currentTime = end; source.finish(); audio.thunder(.5);
  assert.equal(shots(ctx).length, 2, 'a later strike can sound after the old source has stopped');
  const nextAttack = envelope(shots(ctx)[1]).gain.automation.find(event => event.kind === 'linear');
  assert.equal(nextAttack.value, attack.value / 2, 'weaker lightning gives a quieter rumble');
  audio.toggleMute(); assert.equal(ctx.gains[0].gain.value, 0, 'muting also silences a scheduled rumble');
  audio.toggleMute();
}
{
  const unstarted = createAudio(); unstarted.thunder();
  assert.equal(unstarted.context, null, 'weather never creates audio before a user starts it');
}
for (const unavailable of ['suspended', 'interrupted', 'muted', 'parked']) {
  const { audio, ctx } = fresh();
  if (unavailable === 'muted') audio.toggleMute();
  else if (unavailable === 'parked') audio.quiet();
  else ctx.state = unavailable;
  audio.thunder(); assert.equal(shots(ctx).length, 0, unavailable + ': no stale thunder is scheduled');
  if (unavailable === 'muted') audio.toggleMute();
  else { ctx.state = 'running'; audio.start(); }
  audio.thunder(0); audio.thunder(-1); audio.thunder(NaN);
  audio.thunder(10);
  assert.equal(shots(ctx).length, 1, 'rejected calls reserve no cooldown');
  assert.equal(envelope(shots(ctx)[0]).gain.automation.find(event => event.kind === 'linear').value, .06 * 2.6,
    'out-of-range strength cannot exceed the authored gain');
}
// The shared retirement path must understand the new soft burst attack,
// including the older AudioParam fallback and cancellation before onset.
for (const fallback of [false, true]) for (const pauseAt of [.1, .4, 1]) {
  const { audio, ctx } = fresh(fallback); audio.thunder();
  const source = shots(ctx)[0], gain = envelope(source), authoredEnd = source.stops[0];
  const level = gain.gain.at(pauseAt);
  ctx.currentTime = pauseAt; audio.quiet();
  const stop = source.stops.at(-1);
  if (pauseAt < source.starts[0]) {
    assert.equal(stop, pauseAt); assert.equal(gain.gain.at(pauseAt), 0, 'pause cancels the delayed arrival');
  } else {
    assert(Math.abs(gain.gain.at(pauseAt) - level) < 1e-12, 'pause holds the true thunder attack/decay level');
    assert(stop > pauseAt && stop <= pauseAt + .03); assert.equal(gain.gain.at(stop), 0);
  }
  audio.start(); audio.thunder();
  assert.equal(shots(ctx).length, 1, 'rapid resume neither revives the old cue nor overlaps its retirement');
  assert.equal(source.stops.at(-1), stop);
  ctx.currentTime = authoredEnd; source.finish(); audio.thunder();
  assert.equal(shots(ctx).length, 2, 'quiet does not permanently block future thunder');
}

// Execute main's actual event bridge: cell identity, not the visible flash
// envelope, owns a cue. Dropped events are consumed rather than replayed.
{
  const main = await readFile(new URL('../js/main.js', import.meta.url), 'utf8');
  const start = main.indexOf('let lastLightningCell = -1;'), end = main.indexOf('\nconst onWildlifeNear =', start);
  assert(start >= 0 && end > start, 'locate the production weather-audio bridge');
  const game = { mode: 'attract' }, attempts = [], played = [];
  let available = true;
  const bridge = vm.createContext({ game, audio: { thunder(strength) {
    attempts.push(strength); if (available) played.push(strength);
  } } });
  new vm.Script(main.slice(start, end)).runInContext(bridge);
  const w = { lightningCell: 20, lightningStrength: .6, flash: 1 };
  const update = () => bridge.updateWeatherAudio(w);
  update(); game.mode = 'playing'; update(); assert.equal(attempts.length, 0, 'starting skips the demo strike');
  w.lightningCell++; update();
  w.flash = 0; update(); w.flash = .8; update();
  assert.equal(attempts.length, 1, 'decay, zero-dt redraws and motion preference changes cannot retrigger a cell');
  w.lightningCell = -1; update(); w.lightningCell = 21; update();
  assert.equal(attempts.length, 1, 'a temporary non-strike cannot rearm the same cell');
  w.lightningCell++; update(); assert.equal(attempts.length, 2, 'adjacent cells remain distinct events');
  available = false; w.lightningCell++; update();
  available = true; update(); assert.equal(attempts.length, 3); assert.equal(played.length, 2,
    'audio unlock or unmute cannot replay a consumed strike');
  game.mode = 'paused'; update(); game.mode = 'playing'; game.score = 0; update();
  assert.equal(attempts.length, 3, 'pause/resume and checkpoint restart retain the current strike identity');
  w.lightningCell = -1; w.lightningStrength = 0; update();
  w.lightningCell = 24; update(); assert.equal(attempts.length, 3, 'non-strikes and zero strength stay silent');
  w.lightningCell++; w.lightningStrength = .8; update();
  assert.equal(played.at(-1), .8, 'a later storm event still sounds normally');

  // Restart uses the same proven retirement path without parking the graph.
  // Run the production guard/ordering with real active and delayed cues.
  const restartAt = main.indexOf('function restartRun() {');
  const restartEnd = main.indexOf('\n/* Any key starts', restartAt);
  assert(restartAt >= 0 && restartEnd > restartAt);
  const restartHandler = new vm.Script(main.slice(restartAt, restartEnd));
  for (const fallback of [false, true]) {
    const { audio, ctx } = fresh(fallback);
    audio.crash(RIDER.hardImpact, 'hit'); audio.cocoa(); audio.thunder();
    const old = shots(ctx), stops = old.map(source => source.stops.at(-1));
    const loops = ctx.sources.slice(0, 10);
    let calms = 0, resets = 0, suspends = 0;
    ctx.suspend = async () => { suspends++; ctx.state = 'suspended'; };
    const run = vm.createContext({ audio, music: { quiet() {} }, race: null, rivals: null, letters: null, snowmen: null, session: null, traps: null, runStarted: true, bootReady: true, contextLost: false,
      game: { mode: 'playing' }, input: { calm() { calms++; } }, restart() { resets++; },
      curtainPointers: new Map(), curtainRelease: null,
      controllerNotice: { hidden: false }, pausedRendered: true, pausedWorldReady: true,
      curtain: { classList: { remove() {} } }, retro: { fade() {} }, showMuted() {}, trackRunStart() {},
    });
    restartHandler.runInContext(run);
    for (const [flag, blocked] of [['runStarted', false], ['bootReady', false], ['contextLost', true]]) {
      const previous = run[flag]; run[flag] = blocked; run.restartRun(); run[flag] = previous;
    }
    assert.equal(calms, 0); assert.equal(resets, 0);
    assert.deepEqual(old.map(source => source.stops.at(-1)), stops, 'rejected restarts leave current feedback alone');
    ctx.currentTime = .15; run.restartRun();
    assert.equal(resets, 1); assert.equal(run.game.mode, 'playing');
    for (const source of old) {
      assert(source.stops.at(-1) <= .175, 'restart retires every old cue within the existing 25 ms fade');
      assert.equal(envelope(source).gain.at(.25), 0, 'no old cue survives into the fresh run');
      if (source.starts[0] > .15) assert.equal(source.stops.at(-1), .15, 'pending arrivals are cancelled before onset');
    }
    assert.equal(calms, 1, 'accepted restart calms prior input feedback');
    const retired = old.map(source => source.stops.at(-1));
    ctx.currentTime = .155; run.game.mode = 'paused'; audio.quiet(); run.restartRun();
    assert.deepEqual(old.map(source => source.stops.at(-1)), retired, 'a second restart cannot extend old fades');
    assert.equal(timers.size, 0); assert.equal(suspends, 0); assert.equal(ctx.state, 'running');
    assert.equal(audio.context, ctx); assert.deepEqual(ctx.sources.slice(0, 10), loops);
    assert(loops.every(source => source.stops.length === 0), 'restart reuses all ten continuous voices');
    audio.ambience(20, 0, true, 0);
    assert(ctx.gains[1].gain.value > 0, 'the new ride immediately restores its current ambience');
    audio.jump(.7);
    const current = shots(ctx).filter(source => !old.includes(source));
    assert.equal(current.length, 2);
    assert(current.every(source => source.stops[0] > ctx.currentTime + .1), 'new feedback keeps its full envelope');
  }
}

// Observe production source schedules and independent AudioParam timelines,
// including attack, decay, delayed tones and both burst routing branches.
for (const fallback of [false, true]) for (const pauseAt of [.005, .05]) {
  const { audio, ctx } = fresh(fallback);
  audio.cocoa(); audio.speedClub(); audio.whoosh(.5);
  const old = shots(ctx).map(source => ({ source, gain: envelope(source),
    level: envelope(source).gain.at(pauseAt), stop: source.stops.at(-1) }));
  ctx.currentTime = pauseAt; audio.quiet();
  let active = 0, delayed = 0;
  for (const { source, gain, level, stop } of old) {
    const retiredAt = source.stops.at(-1);
    assert(retiredAt < stop, 'pause brings an already scheduled one-shot stop forward');
    if (source.starts[0] > pauseAt) {
      delayed++;
      assert.equal(retiredAt, pauseAt, 'future notes stop before they can start');
      assert.equal(gain.gain.at(pauseAt), 0, 'future envelope automation is silenced');
    } else {
      active++;
      assert(retiredAt > pauseAt && retiredAt <= pauseAt + .03, 'active cues get a short bounded fade');
      assert(Math.abs(gain.gain.at(pauseAt) - level) < 1e-12, 'retirement holds the real attack/decay level');
      assert(gain.gain.at((pauseAt + retiredAt) / 2) > 0, 'an active cue fades instead of cutting abruptly');
      assert.equal(gain.gain.at(retiredAt), 0, 'the envelope reaches silence at source retirement');
    }
  }
  assert(active > 0 && delayed > 0);
  assert(ctx.sources.slice(0, 10).every(source => source.stops.length === 0), 'the ten continuous loops survive pause');
  assert.equal(ctx.sources.length, 12, 'only the two requested noise bursts were allocated');
  assert.equal(timers.size, 1); assert.equal([...timers.values()][0].delay, 350, 'parking still waits for the loop fade');
  // The old cue must retire before the 350 ms park, independently of how
  // long wall time then passes while the native audio clock stays frozen.
  ctx.currentTime = pauseAt + .35;
  for (const { source, gain } of old) {
    assert(source.stops.at(-1) <= ctx.currentTime);
    source.finish();
    assert.equal(source.connections.length, 0); assert.equal(gain.connections.length, 0);
    assert.equal(source.onended, null, 'ended sources release their cleanup closure');
  }
  for (const callback of timers.values()) callback();
  await Promise.resolve(); assert.equal(ctx.state, 'suspended');
  const frozen = ctx.currentTime; clock += 10000;
  audio.start(); assert.equal(ctx.state, 'running'); assert.equal(ctx.currentTime, frozen);
  const stopCounts = old.map(({ source }) => source.stops.length);
  audio.quiet();
  assert.deepEqual(old.map(({ source }) => source.stops.length), stopCounts, 'ended shots are absent from later retirement');
}

// Resume during the old fade: no old envelope can be resurrected, while a
// newly requested cue retains its ordinary lifetime and can end naturally.
{
  const { audio, ctx } = fresh(); audio.cocoa();
  ctx.currentTime = .05; audio.quiet();
  const old = shots(ctx).map(source => ({ source, stop: source.stops.at(-1), writes: envelope(source).gain.events.length }));
  ctx.currentTime = .055; audio.start(); audio.perfectPop();
  assert.equal(timers.size, 0, 'rapid resume cancels the pending park');
  for (const { source, stop, writes } of old) {
    assert.equal(source.stops.at(-1), stop); assert.equal(envelope(source).gain.events.length, writes);
  }
  const current = shots(ctx).slice(old.length);
  assert.equal(current.length, 2);
  assert(current.every(source => source.stops.length === 1 && source.stops[0] > .15), 'fresh cues receive their full new envelopes');
  ctx.currentTime = .4;
  for (const source of current) source.finish();
  audio.quiet();
  assert(current.every(source => source.stops.length === 1), 'natural onended cleanup removes shots from pause tracking');
  assert(old.every(({ source }) => source.stops.length === 2), 'another pause cannot extend already retired fades');
}

// A suspended/interrupted clock cannot play a fade now. Saving one for the
// next resume would retain precisely the stale tail that pause must discard.
for (const state of ['suspended', 'interrupted']) {
  const { audio, ctx } = fresh(); audio.cocoa(); audio.whoosh(-.5);
  ctx.currentTime = .05; ctx.state = state;
  const old = shots(ctx).map(source => ({ source, gain: envelope(source) }));
  audio.quiet(); audio.start();
  for (const { source, gain } of old) {
    assert.equal(source.stops.at(-1), .05, state + ': no old source survives into resume');
    assert.equal(gain.gain.at(.05), 0, state + ': the frozen envelope has no saved fade');
  }
  assert(ctx.sources.slice(0, 10).every(source => source.stops.length === 0));
}

// A browser interruption can freeze an already retiring source mid-fade.
// A second quiet must still find it and discard that remaining fragment.
for (const quietAgain of [false, true]) {
  const { audio, ctx } = fresh(); audio.chime(1);
  ctx.currentTime = .1; audio.quiet();
  const old = shots(ctx).map(source => ({ source, gain: envelope(source) }));
  assert(old.every(({ source }) => source.stops.at(-1) > .11), 'the first fade is still in progress');
  ctx.currentTime = .105; audio.quiet();
  assert(old.every(({ source }) => source.stops.at(-1) <= .125), 'repeated running quiet never extends a fade');
  ctx.currentTime = .11; ctx.state = 'interrupted';
  if (quietAgain) audio.quiet();
  audio.start();
  for (const { source, gain } of old) {
    assert.equal(source.stops.at(-1), .11, 'a frozen retiring source stops before resume');
    assert.equal(gain.gain.at(.11), 0, 'no remainder of the first fade survives');
  }
}

// Browser resume/suspend promises can settle after another UI action. Use
// real event dispatch and execute the RAF/timer callbacks production queued,
// while controlling when native resume/suspend promises settle.
const flushAudioPromises = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
class BrowserEvents extends EventTarget {
  listeners = new Map();
  get activeListeners() { return [...this.listeners.values()].reduce((sum, list) => sum + list.size, 0); }
  listenerKey(type, options) { return type + ':' + !!(typeof options === 'boolean' ? options : options?.capture); }
  addEventListener(type, listener, options) {
    super.addEventListener(type, listener, options);
    const key = this.listenerKey(type, options);
    if (!this.listeners.has(key)) this.listeners.set(key, new Set());
    this.listeners.get(key).add(listener);
  }
  // Node's EventTarget does not remove a capture listener with boolean true.
  // Normalize that browser-supported overload while retaining native dispatch.
  removeEventListener(type, listener, options) {
    super.removeEventListener(type, listener, typeof options === 'boolean' ? { capture: options } : options);
    this.listeners.get(this.listenerKey(type, options))?.delete(listener);
  }
}
function lifecycle() {
  timers.clear();
  const events = new BrowserEvents(), frames = [];
  globalThis.window = events;
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  events.AudioContext = class extends TestContext {
    state = 'suspended';
    resumeMode = 'reject';
    suspendMode = 'resolve';
    resumes = [];
    suspends = [];
    operation(list, state, mode) {
      let resolve, reject;
      const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
      const call = { settled: false, finish: (allowed = true) => {
        assert.equal(call.settled, false, 'each native operation settles once');
        call.settled = true;
        if (allowed) { this.state = state; resolve(); }
        else reject(new Error('browser refused audio operation'));
      } };
      list.push(call);
      if (mode !== 'pending') call.finish(mode === 'resolve');
      return promise;
    }
    resume() { return this.operation(this.resumes, 'running', this.resumeMode); }
    suspend() { return this.operation(this.suspends, 'suspended', this.suspendMode); }
  };
  const audio = createAudio();
  return {
    audio, events, get ctx() { return audio.context; },
    async frame() { for (const callback of frames.splice(0)) callback(); await flushAudioPromises(); },
    async park() {
      assert.equal(timers.size, 1, 'one pending parking deadline');
      const [id, callback] = [...timers][0];
      assert.equal(callback.delay, 350, 'parking retains the authored fade deadline');
      timers.delete(id); clock += 350; callback(); await flushAudioPromises();
    },
    async gesture(type) { events.dispatchEvent(new Event(type)); await flushAudioPromises(); },
  };
}
const oldWindow = window, oldRAF = requestAnimationFrame;
await flushAudioPromises();
try {
  // The hint reports an existing recoverable wait; observing it must never
  // initiate playback, alter gesture ownership, or promise to fix other states.
  {
    const previousMute = saved.get('alpen.muted');
    saved.set('alpen.muted', '0');
    const f = lifecycle();
    assert.equal(f.audio.needsGesture, false, 'an untouched title needs no audio gesture');
    f.audio.start(); await flushAudioPromises();
    assert.equal(f.audio.needsGesture, false, 'a resume in flight is not yet an armed retry');
    await f.frame();
    assert.equal(f.audio.needsGesture, true, 'a refused suspended start exposes its existing retry');
    const listeners = f.events.activeListeners, resumes = f.ctx.resumes.length;
    for (let i = 0; i < 100; i++) assert.equal(f.audio.needsGesture, true);
    assert.equal(f.events.activeListeners, listeners);
    assert.equal(f.ctx.resumes.length, resumes, 'reading presentation status cannot resume audio');
    assert.equal(timers.size, 0, 'reading status schedules no work');
    assert.equal(f.ctx.sources.length, 10);
    for (const state of ['interrupted', 'closed', 'running']) {
      f.ctx.state = state;
      assert.equal(f.audio.needsGesture, false, state + ' is not a suspended gesture wait');
    }
    f.ctx.state = 'suspended';
    f.audio.toggleMute(); assert.equal(f.audio.needsGesture, false, 'muting retires the invitation');
    f.audio.toggleMute(); assert.equal(f.audio.needsGesture, true, 'unmuting can expose the same pending retry');
    await f.gesture('pointerdown');
    assert.equal(f.audio.needsGesture, true, 'a refused gesture keeps the explanation available');
    f.audio.quiet();
    assert.equal(f.audio.needsGesture, false, 'parking immediately retires the invitation');
    await f.park();
    f.audio.start(); await flushAudioPromises(); await f.frame();
    f.ctx.resumeMode = 'resolve'; await f.gesture('click');
    assert.equal(f.audio.needsGesture, false, 'successful recovery clears the invitation');
    assert.equal(f.ctx.state, 'running');
    if (previousMute === undefined) saved.delete('alpen.muted');
    else saved.set('alpen.muted', previousMute);

    const unavailable = lifecycle();
    delete unavailable.events.AudioContext;
    unavailable.audio.start(); await unavailable.frame();
    assert.equal(unavailable.audio.context, null);
    assert.equal(unavailable.audio.needsGesture, false, 'missing Web Audio cannot be repaired by a gesture');
  }
  for (const armBeforePause of [false, true]) {
    const f = lifecycle(); f.audio.start(); await flushAudioPromises();
    assert.equal(f.ctx.state, 'suspended'); assert.equal(f.ctx.resumes.length, 1);
    if (armBeforePause) { await f.frame(); assert(f.events.activeListeners > 0, 'a refused active start arms gesture recovery'); }
    f.audio.quiet();
    assert.equal(f.events.activeListeners, 0, 'pause immediately removes existing gesture retries');
    // This also runs a start's previously queued arming callback after pause.
    await f.frame(); assert.equal(f.events.activeListeners, 0, 'a deferred RAF cannot arm retries after pause');
    await f.park();
    f.ctx.resumeMode = 'resolve';
    for (const type of ['pointerdown', 'touchstart', 'keydown', 'click']) await f.gesture(type);
    f.audio.toggleMute();
    assert.equal(f.ctx.resumes.length, 1, 'paused menu gestures cannot wake a parked context');
    assert.equal(f.ctx.state, 'suspended'); assert.equal(timers.size, 0);
    assert.equal(f.ctx.sources.length, 10, 'parking reuses the nine-loop graph');
    // A later real start can still need browser activation. A refused first
    // gesture must leave the retry available for the subsequent valid click.
    f.ctx.resumeMode = 'reject'; f.audio.start(); await flushAudioPromises(); await f.frame();
    await f.gesture('pointerdown');
    assert.equal(f.ctx.resumes.length, 3); assert.equal(f.ctx.state, 'suspended');
    assert(f.events.activeListeners > 0, 'a refused gesture keeps recovery armed');
    f.ctx.resumeMode = 'resolve'; await f.gesture('click');
    assert.equal(f.ctx.resumes.length, 4); assert.equal(f.ctx.state, 'running');
    assert.equal(f.events.activeListeners, 0, 'successful recovery releases its gesture listeners');
    f.audio.ambience(30, 0, true, 0);
    assert(f.ctx.gains[3].gain.value > 0, 'genuine later playback restores the riding mix');
    assert.equal(f.ctx.sources.length, 10);
  }

  // A successful resume before the fade deadline must not park early.
  {
    const f = lifecycle(); f.audio.start(); await flushAudioPromises(); await f.frame();
    f.ctx.resumeMode = 'pending'; await f.gesture('click');
    f.audio.quiet(); const deadline = [...timers.keys()][0];
    f.ctx.resumes.at(-1).finish(); await flushAudioPromises();
    assert.equal(f.ctx.state, 'running'); assert.equal(f.ctx.suspends.length, 0,
      'a pre-deadline settlement lets the existing fade finish');
    assert(timers.has(deadline), 'the late settlement preserves the original parking deadline');
    await f.park(); assert.equal(f.ctx.state, 'suspended'); assert.equal(f.ctx.suspends.length, 1);
  }

  // A refused initial start and a retry can both remain pending past the
  // completed parking deadline. Their late fulfilments must coalesce into
  // one suspension, with no unowned running loops left behind.
  {
    const f = lifecycle();
    f.events.AudioContext = class extends f.events.AudioContext { resumeMode = 'pending'; };
    f.audio.start(); await f.frame(); await f.gesture('click');
    assert.equal(f.ctx.resumes.length, 2);
    f.audio.quiet(); await f.park(); assert.equal(f.ctx.state, 'suspended');
    f.ctx.suspendMode = 'pending';
    for (const call of f.ctx.resumes) call.finish();
    await flushAudioPromises();
    assert.equal(f.ctx.suspends.length, 1, 'late resume settlements share one re-parking request');
    await f.gesture('click'); assert.equal(f.ctx.resumes.length, 2, 'paused clicks cannot add another late retry');
    f.ctx.suspends[0].finish(); await flushAudioPromises();
    assert.equal(f.ctx.state, 'suspended'); assert.equal(timers.size, 0);
    assert(f.ctx.gains.slice(1, 7).every(node => node.gain.value === 0), 'late settlements cannot repopulate the parked mix');
    assert.equal(f.ctx.sources.length, 10);
  }

  // An intentional start can race the context's asynchronous suspension.
  // Its completion must respect the latest intent, including a second pause.
  for (const pauseAgain of [false, true]) {
    const f = lifecycle();
    f.events.AudioContext = class extends f.events.AudioContext { resumeMode = 'resolve'; };
    f.audio.start(); await flushAudioPromises();
    f.ctx.suspendMode = 'pending'; f.audio.quiet(); await f.park();
    assert.equal(f.ctx.suspends.length, 1); assert.equal(f.ctx.state, 'running');
    f.audio.start();
    if (pauseAgain) f.audio.quiet();
    f.ctx.suspends[0].finish(); await flushAudioPromises();
    assert.equal(f.ctx.state, pauseAgain ? 'suspended' : 'running', 'suspension settlement follows the newest play/pause intent');
    assert.equal(f.ctx.resumes.length, pauseAgain ? 1 : 2);
    if (pauseAgain) await f.park();
    assert.equal(timers.size, 0); assert.equal(f.ctx.sources.length, 10);
  }
  // One-shot burst() and tone() must disconnect their filter and panner nodes on end and on stop() throw.
  {
    const f = lifecycle();
    f.events.AudioContext = class extends f.events.AudioContext { resumeMode = 'resolve'; };
    f.audio.start(); await flushAudioPromises();
    f.ctx.state = 'running';
    const sourcesBefore = f.ctx.sources.length;
    const filtersBefore = f.ctx.filters.length;
    const pannersBefore = f.ctx.panners.length;
    const oscsBefore = f.ctx.oscillators.length;
    // Trigger a panned burst (yetiStep) and verify filter + panner disconnect when finished.
    f.audio.yetiStep(0.5);
    assert(f.ctx.sources.length > sourcesBefore, 'yetiStep schedules burst source');
    assert(f.ctx.filters.length > filtersBefore, 'yetiStep creates burst filter');
    assert(f.ctx.panners.length > pannersBefore, 'panned yetiStep creates stereo panner');
    const burstSource = f.ctx.sources.at(-1);
    const burstFilter = f.ctx.filters.at(-1);
    const burstPanner = f.ctx.panners.at(-1);
    burstSource.finish();
    assert.equal(burstFilter.connections.length, 0, 'burst filter disconnected on end');
    assert.equal(burstPanner.connections.length, 0, 'burst panner disconnected on end');

    // Trigger a panned tone (owl) and verify its panner disconnects when finished.
    const tonePannersBefore = f.ctx.panners.length;
    f.audio.owl(0.4);
    assert(f.ctx.oscillators.length > oscsBefore, 'owl schedules tone oscillator');
    const toneOsc = f.ctx.oscillators.at(-1);
    const tonePanner = f.ctx.panners.slice(tonePannersBefore).at(-1);
    assert.ok(tonePanner, 'panned owl creates stereo panner');
    toneOsc.finish();
    assert.equal(tonePanner.connections.length, 0, 'tone panner disconnected on end');

    // Throwing stop() during retireShots() (triggered by quiet()) must still disconnect filter/panner/gain/source.
    const h = lifecycle();
    h.events.AudioContext = class extends h.events.AudioContext { resumeMode = 'resolve'; };
    h.audio.start(); await flushAudioPromises();
    h.ctx.state = 'running';
    h.audio.yetiStep(-0.5);
    const throwSource = h.ctx.sources.at(-1);
    const throwFilter = h.ctx.filters.at(-1);
    const throwPanner = h.ctx.panners.at(-1);
    throwSource.stop = () => { throw new Error('InvalidStateError'); };
    h.audio.quiet();
    assert.equal(throwSource.connections.length, 0, 'throwing stop disconnects source');
    assert.equal(throwFilter.connections.length, 0, 'throwing stop disconnects filter');
    assert.equal(throwPanner.connections.length, 0, 'throwing stop disconnects panner');
  }
} finally {
  globalThis.window = oldWindow; globalThis.requestAnimationFrame = oldRAF;
  timers.clear();
}

console.log('Audio checks passed: riding mix, body contact, six-voice budget, bounded storm cues, one-shot retirement, node cleanup and gesture/parking promise races.');
