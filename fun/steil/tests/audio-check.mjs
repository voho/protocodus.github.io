// Run with: node tests/audio-check.mjs   (from fun/steil)
// Part 1, always: the mapping from a snapshot to what each voice should be
// doing, as plain numbers.
// Part 2, when the dev server answers: canned rides rendered through an
// OfflineAudioContext in headless Chromium and measured. Nobody can listen to
// a test, so it checks what a meter would show: levels, peaks, silence where
// there should be silence, a spectrum that moves with speed, and a freewheel
// that clicks at the rate the wheel turns.
//   STEIL_URL        the game page (default http://127.0.0.1:8790/fun/steil/)
//   STEIL_AUDIO_OUT  a directory to write each ride into as a 16-bit WAV
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { voiceTargets } from '../js/audio.js';
import { AUDIO } from '../js/config.js';
import { createSnapshot } from '../js/snapshot.js';
import { SURFACES, SURFACE_ID } from '../js/surfaces.js';

const TAU = Math.PI * 2;
let checks = 0;
const ok = (value, message) => { assert.ok(value, message); checks += 1; };
const near = (a, b, eps, message) => ok(Math.abs(a - b) <= eps, `${message}: ${a} vs ${b}`);

/* ==========================================================================
   Part 1 — the mapping
   ========================================================================== */

function riding(speed, changes = {}) {
  const snap = createSnapshot();
  snap.speed = speed;
  snap.contactF = 1;
  snap.contactR = 1;
  snap.loadF = 1;
  snap.loadR = 1;
  return Object.assign(snap, changes);
}
const at = (snap, time = 0, streams = []) => voiceTargets(snap, time, {}, streams);
const GROUND_VOICES = ['roll', 'hiss', 'crunch', 'skid', 'planks', 'brake'];

for (const surface of SURFACES) ok(AUDIO.surfaces[surface.sound], `no sound for surface ${surface.key}`);

{
  // Standing still, only the bed is left.
  const m = at(riding(0));
  for (const name of [...GROUND_VOICES, 'wind', 'air', 'hub', 'chain']) ok(m[name] === 0, `${name} sounds at rest`);
  ok(m.trees > 0 && m.trees <= AUDIO.bed.trees, 'the trees are the bed');
  ok(m.calm === 1, 'bells may ring at rest');
}
{
  // Wind: with the square of speed, up to a cap.
  const slow = at(riding(5));
  const quick = at(riding(10));
  near(quick.wind / slow.wind, 4, 1e-9, 'wind follows speed squared');
  ok(quick.windHz > slow.windHz, 'wind brightens with speed');
  ok(at(riding(3)).air === 0 && at(riding(16)).air > quick.air, 'the hiss of air comes with speed');
  ok(at(riding(60)).wind <= AUDIO.wind.gain * AUDIO.wind.max * (1 + AUDIO.wind.gust), 'wind is capped');
}
{
  // The freewheel clicks once per engagement point of overrun, and only then.
  const omega = 12 / 0.254;
  const coasting = at(riding(12, { freehub: omega }));
  near(coasting.hubHz, omega / TAU * AUDIO.freehub.points, 1e-9, 'pawl rate');
  ok(coasting.hub > 0, 'coasting buzzes');
  const driving = at(riding(12, { freehub: 0, pedalling: 1, cadence: 15 }));
  ok(driving.hub === 0 && driving.hubHz === 0, 'pedalling silences the freewheel');
  near(driving.chainHz, 15 / TAU * AUDIO.chain.teeth, 1e-9, 'one tick per chainring tooth');
  ok(driving.chain > 0 && coasting.chain === 0, 'the chain is heard only under power');
  ok(at(riding(20, { freehub: 20 / 0.254 })).hub <= coasting.hub * 1.0001, 'the buzz stops getting louder');
}
{
  // In the air the tyres stop at once; the wind does not.
  const air = at(riding(12, { contactF: 0, contactR: 0, mode: 1, freehub: 40, braking: 1 }));
  for (const name of GROUND_VOICES) ok(air[name] === 0, `${name} sounds in the air`);
  ok(air.wind > 0 && air.hub > 0, 'wind and freewheel carry through a jump');
  // One wheel down is half the tyre noise.
  near(at(riding(8, { contactF: 0 })).roll, at(riding(8)).roll / 2, 1e-9, 'one wheel, half the roll');
  // Crashed, the snapshot's wheels are a tumbling frame.
  const down = at(riding(9, { mode: 2, freehub: 30, pedalling: 1, cadence: 9, braking: 1, skidR: 1 }));
  for (const name of [...GROUND_VOICES, 'hub', 'chain']) ok(down[name] === 0, `${name} sounds in a crash`);
  ok(down.wind > 0, 'a tumbling bike still moves through air');
}
{
  // Each surface is its own sound.
  const on = (key, speed = 9) => at(riding(speed, { surfaceF: SURFACE_ID[key], surfaceR: SURFACE_ID[key] }));
  ok(on('loose').crunch > 4 * on('hardpack').crunch, 'gravel crunches');
  ok(on('grass').crunch === 0 && on('grass').hissHz > 4 * on('hardpack').hissHz, 'grass swishes, high and without grit');
  ok(on('wood').planks > 0 && on('hardpack').planks === 0, 'only a deck has boards');
  near(on('wood').planksHz, 9 / AUDIO.planks.spacing, 1e-9, 'one tick per board');
  ok(on('wood').rollQ > 2 * on('hardpack').rollQ, 'a deck is hollow');
  near(on('hardpack', 6).hissHz, 6 / AUDIO.tyre.knobPitch, 1e-9, 'tread buzz at the knob rate');
  ok(on('loose', 12).crunchRate > on('loose', 5).crunchRate, 'more stones a second when faster');
  ok(on('hardpack', 12).rollHz > on('hardpack', 5).rollHz, 'tyres brighten with speed');
  // Front on the bridge, rear on dirt: both are heard.
  const split = at(riding(9, { surfaceF: SURFACE_ID.wood, surfaceR: SURFACE_ID.hardpack }));
  ok(split.planks > 0 && split.rollHz > on('wood').rollHz && split.rollHz < on('hardpack').rollHz, 'mixed ground mixes');
  // Load: a compression is louder and brighter, an unweighted tyre quieter.
  const heavy = at(riding(9, { loadF: AUDIO.tyre.loadMax, loadR: AUDIO.tyre.loadMax }));
  const light = at(riding(9, { loadF: 0.2, loadR: 0.2 }));
  ok(heavy.roll > on('hardpack').roll && light.roll < on('hardpack').roll, 'load sets the level');
  ok(heavy.rollHz > on('hardpack').rollHz, 'load brightens');
  near(at(riding(9, { loadF: 30, loadR: 30 })).roll, heavy.roll, 1e-9, 'load is capped');
}
{
  // Brakes scrub a turning wheel, squeal as it stops, and a locked wheel skids.
  const scrub = at(riding(10, { braking: 0.6 }));
  ok(scrub.brake > 0 && at(riding(10)).brake === 0, 'brakes are heard when pulled');
  ok(at(riding(10, { braking: 1 })).brake > scrub.brake, 'harder is louder');
  ok(at(riding(0, { braking: 1 })).brake === 0, 'no scrub from a stopped wheel');
  ok(at(riding(2, { braking: 1 })).brakeQ > 2 * scrub.brakeQ, 'a squeal near the stop');
  const locked = at(riding(8, { braking: 1, skidR: 1 }));
  ok(locked.skid > 0 && locked.brake < at(riding(8, { braking: 1 })).brake, 'a locked wheel skids instead');
  ok(at(riding(8, { slipR: 0.4, slipF: -0.4 })).skid === 0, 'cornering slip is silent');
  const drift = at(riding(8, { slipR: 4 }));
  ok(drift.skid > 0 && at(riding(8, { slipR: -4 })).skid === drift.skid, 'a slide is heard, either way');
  ok(at(riding(8, { slipR: 4, surfaceR: SURFACE_ID.loose, surfaceF: SURFACE_ID.loose })).crunch
    > at(riding(8, { surfaceR: SURFACE_ID.loose, surfaceF: SURFACE_ID.loose })).crunch, 'a slide on gravel throws stones');
}
{
  // Water is heard near a bridge and nowhere else.
  ok(at(riding(0, { s: 300 }), 0, [300]).stream > 0, 'a stream at the bridge');
  ok(at(riding(0, { s: 300 + AUDIO.bed.streamReach }), 0, [300]).stream === 0, 'and not past its reach');
  ok(at(riding(0, { s: 300 })).stream === 0, 'no bridge, no stream');
  ok(at(riding(AUDIO.bed.calmBelow)).calm === 0, 'no bells at speed');
}
{
  // Whatever the bike does, every target is a finite, non-negative number.
  let seed = 12345;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 5000; i++) {
    const snap = riding(random() * 40, {
      contactF: random(), contactR: random(), loadF: random() * 8, loadR: random() * 8,
      slipF: random() * 20 - 10, slipR: random() * 20 - 10, skidR: random(),
      surfaceF: Math.floor(random() * SURFACES.length), surfaceR: Math.floor(random() * SURFACES.length),
      freehub: random() * 160, cadence: random() * 20, pedalling: random(), braking: random(),
      mode: Math.floor(random() * 3), s: random() * 2400,
    });
    const m = at(snap, random() * 600, [330, 1500]);
    for (const [name, value] of Object.entries(m)) {
      assert.ok(Number.isFinite(value) && value >= 0, `${name} = ${value}`);
    }
  }
  checks += 1;
}

/* ==========================================================================
   Part 1b — the page's side, against a stand-in AudioContext
   ========================================================================== */

{
  const param = (value = 0) => ({
    value, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {}, cancelScheduledValues() {}, cancelAndHoldAtTime() {},
  });
  const node = () => ({
    connect: (to) => to, disconnect() {}, start() {}, stop() {},
    gain: param(1), frequency: param(), Q: param(), playbackRate: param(1),
    threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
  });
  class StandIn {
    constructor() {
      this.state = 'suspended';
      this.currentTime = 0;
      this.sampleRate = 8000;
      this.destination = node();
      this.resumes = 0;
      this.suspends = 0;
    }
    createGain() { return node(); }
    createBiquadFilter() { return node(); }
    createBufferSource() { return node(); }
    createOscillator() { return node(); }
    createDynamicsCompressor() { return node(); }
    createBuffer(channels, length, rate) {
      const data = new Float32Array(length);
      return { duration: length / rate, getChannelData: () => data };
    }
    resume() { this.resumes += 1; this.state = 'running'; return Promise.resolve(); }
    suspend() { this.suspends += 1; this.state = 'suspended'; return Promise.resolve(); }
  }
  const page = new EventTarget();
  page.hidden = false;
  globalThis.document = page;
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  const { createAudio } = await import('../js/audio.js');
  const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
  const hide = (hidden) => {
    page.hidden = hidden;
    page.dispatchEvent(new Event('visibilitychange'));
  };

  // Safari throws from the constructor at its context limit: the game must still start, silent.
  window.AudioContext = class { constructor() { throw new Error('NotSupportedError'); } };
  const broken = createAudio();
  broken.start();
  broken.start();
  broken.ambience(createSnapshot());
  broken.impact(9, 0, 'torso');
  broken.quiet();
  ok(broken.context === null && !broken.needsGesture, 'a context that cannot be made leaves the game silent, not stuck');
  hide(true);
  hide(false);

  let made = null;
  window.AudioContext = class extends StandIn { constructor() { super(); made = this; } };
  const pause = AUDIO.parkAfter * 1000 + 50;

  // The title or result screen in a hidden tab: nobody pauses it, so the audio parks itself and wakes on return.
  const menu = createAudio();
  menu.start();
  await settle();
  ok(made.state === 'running', 'started');
  hide(true);
  await settle(pause);
  ok(made.state === 'suspended', 'a hidden tab outside a run goes quiet');
  hide(false);
  await settle();
  ok(made.state === 'running', 'and comes back with the tab');

  // A run that main pauses on the same event stays paused when the tab returns.
  const run = createAudio();
  run.start();
  await settle();
  const runCtx = made;
  page.addEventListener('visibilitychange', () => { if (page.hidden) run.quiet(); }, { once: true });
  hide(true);
  await settle(pause);
  ok(runCtx.state === 'suspended', 'a paused run is quiet');
  const resumes = runCtx.resumes;
  hide(false);
  await settle();
  ok(runCtx.resumes === resumes && runCtx.state === 'suspended', 'and the returning tab does not wake a paused run');
  run.start();
  await settle();
  ok(runCtx.state === 'running', 'until the player resumes it');
  delete globalThis.window;
  delete globalThis.document;
}

/* ==========================================================================
   Part 2 — rendered rides
   ========================================================================== */

const RATE = 48000;

/* Runs in the page. Each ride is a function that fills a snapshot for a
   time, plus one-shots at fixed times; the synth is driven at 60 Hz exactly
   as the game drives it, and the result comes back as raw float samples. */
async function renderRides(rate) {
  const { createSynth, voiceTargets: targetsFor } = await import('./js/audio.js');
  const { createSnapshot: makeSnapshot } = await import('./js/snapshot.js');
  const WHEEL = 0.254;
  const RATIO = 44 / 16;
  const ground = (snap, speed, surface = 0) => {
    snap.mode = 0;
    snap.speed = speed;
    snap.contactF = 1; snap.contactR = 1; snap.loadF = 1; snap.loadR = 1;
    snap.surfaceF = surface; snap.surfaceR = surface;
    snap.pedalling = 0; snap.cadence = 0; snap.braking = 0; snap.skidR = 0;
    snap.freehub = speed / WHEEL;
  };
  const airborne = (snap) => {
    snap.mode = 1;
    snap.contactF = 0; snap.contactR = 0; snap.loadF = 0; snap.loadR = 0;
  };
  const rides = {
    // 0 → 50 km/h under power on hardpack, then six seconds of coasting.
    roll: {
      seconds: 12,
      snap(t, snap) {
        ground(snap, t < 6 ? 13.9 * t / 6 : 13.9 - 0.4 * (t - 6));
        if (t < 6) {
          snap.pedalling = 1;
          snap.cadence = snap.speed / WHEEL / RATIO;
          snap.freehub = 0;
        }
      },
    },
    // Loose gravel at 32 km/h, a locked rear wheel from 3 s to 5 s, then rolling on.
    gravel: {
      seconds: 8,
      snap(t, snap) {
        ground(snap, t < 3 ? 9 : t < 5 ? 9 - 3 * (t - 3) : 3 + (t - 5), 1);
        if (t >= 3 && t < 5) {
          snap.braking = 1;
          snap.skidR = 0.85;
          snap.freehub = 0;
        }
      },
    },
    // A clean jump, then one that bottoms out and throws the rider.
    crash: {
      seconds: 9,
      snap(t, snap) {
        ground(snap, 12);
        if ((t >= 1 && t < 1.8) || (t >= 3 && t < 3.9)) airborne(snap);
        if (t >= 3.9) {
          airborne(snap);
          snap.mode = 2;
          snap.speed = Math.max(0, 12 - 6 * (t - 3.9));
        }
      },
      events: [
        [1, 'launch'], [1.8, 'land', 3, 'clean'], [3, 'launch'], [3.9, 'land', 6.2, 'bottom'], [3.9, 'crash'],
        [3.95, 'impact', 7, 0], [4.05, 'impact', 6, 0, 'bike'], [4.3, 'impact', 4, 0], [4.5, 'impact', 3, -1],
        [4.6, 'impact', 3.5, 0, 'bike'], [4.8, 'impact', 2.5, 0], [5.5, 'impact', 1.2, 0],
      ],
    },
    // Grass at 36 km/h: a split ahead, a split behind, then gold at the line.
    finish: {
      seconds: 9,
      snap(t, snap) {
        ground(snap, t < 5 ? 10 : Math.max(0, 10 - 4 * (t - 5)), 3);
        if (t >= 5) snap.braking = snap.speed > 0 ? 0.6 : 0;
      },
      events: [[1, 'checkpoint', -0.4], [3, 'checkpoint', 0.8], [5, 'finish', 'gold']],
    },
    // The bridge at 29 km/h, then tarmac and a hard stop.
    bridge: {
      seconds: 7,
      snap(t, snap) {
        ground(snap, t < 3 ? 8 : Math.max(0, 8 - 2.6 * (t - 3)), t < 3 ? 6 : 8);
        if (t >= 3 && snap.speed > 0) snap.braking = 0.9;
        snap.s = 300 + 8 * Math.min(t, 3);
      },
      streams: [310],
    },
    // Hardpack with the freewheel held still, on the ground and in the air, at 29 and at 47 km/h:
    // what is left in the air is the wind alone.
    air: {
      seconds: 8,
      snap(t, snap) {
        ground(snap, t < 4 ? 8 : 13);
        snap.freehub = 0;
        if (t % 4 >= 2) airborne(snap);
      },
    },
    // Half a minute of standing in the meadow.
    still: {
      seconds: 30,
      snap(t, snap) {
        ground(snap, 0);
      },
    },
    // The worst that can coincide: 65 km/h, a bottom-out, the crash, a body hit and a chime.
    pile: {
      seconds: 4,
      snap(t, snap) {
        ground(snap, 18, 5);
        if (t >= 1) snap.loadF = snap.loadR = 2.5;
        if (t >= 1.2) {
          airborne(snap);
          snap.mode = 2;
        }
      },
      events: [
        [1, 'land', 9, 'bottom'], [1, 'checkpoint', -1], [1.01, 'crash'], [1.02, 'impact', 9, 5], [1.03, 'impact', 9, 5, 'bike'], [1.1, 'impact', 9, -1],
      ],
    },
    /* The ragdoll reports a frame's contacts in body order: a hand brushing
       the ground, then the torso landing, at the same instant. Then the
       same for the bike. `hard` is the hard hits alone. */
    gate: {
      seconds: 2.5,
      snap(t, snap) {
        ground(snap, 0);
      },
      events: [[0.5, 'impact', 1.6, 0, 'hand_l'], [0.5, 'impact', 9, 0, 'torso'], [1.5, 'impact', 1.6, 0, 'bike'], [1.5, 'impact', 9, 0, 'bike']],
    },
    hard: {
      seconds: 2.5,
      snap(t, snap) {
        ground(snap, 0);
      },
      events: [[0.5, 'impact', 9, 0, 'torso'], [1.5, 'impact', 9, 0, 'bike']],
    },
    // A pause at 50 km/h with a chime ringing: the frames stop with it.
    fade: {
      seconds: 3,
      drive: 2,
      snap(t, snap) {
        ground(snap, 13.9);
      },
      events: [[1.9, 'checkpoint', -0.3], [2, 'quiet']],
    },
    // Standing in the meadow until a cowbell is struck, and pausing just after.
    hush: {
      seconds: 26,
      hushAfterBell: true,
      snap(t, snap) {
        ground(snap, 0);
      },
    },
  };

  const out = {};
  for (const [name, ride] of Object.entries(rides)) {
    const ctx = new OfflineAudioContext(1, Math.round(rate * ride.seconds), rate);
    let nodes = 0;
    let buffers = 0;
    for (const make of ['createGain', 'createBiquadFilter', 'createBufferSource', 'createOscillator', 'createDynamicsCompressor']) {
      const original = ctx[make].bind(ctx);
      ctx[make] = (...args) => {
        nodes += 1;
        if (make === 'createBufferSource') buffers += 1;
        return original(...args);
      };
    }
    const synth = createSynth(ctx, 7);
    const standing = nodes;
    const snap = makeSnapshot();
    const targets = {};
    let events = ride.events ?? [];
    let hushAt = null;
    // A paused game stops driving the voices: nothing is steered after `drive`.
    for (let tick = 0; tick / 60 < (ride.drive ?? ride.seconds); tick++) {
      const t = tick / 60;
      ride.snap(t, snap);
      const before = buffers;
      synth.drive(targetsFor(snap, t, targets, ride.streams), t);
      // A standing bike starts no buffer but a bell's: pause 50 ms into its first strike.
      if (ride.hushAfterBell && buffers > before) {
        hushAt = t + 0.07;
        events = [[hushAt, 'quiet']];
        break;
      }
    }
    for (const [t, call, ...args] of events) {
      // What audio.quiet() does to the synth.
      if (call === 'quiet') {
        synth.silence(t);
        synth.retire(t, true);
      } else synth[call](t, ...args);
    }
    const samples = (await ctx.startRendering()).getChannelData(0);
    const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    out[name] = { standing, hushAt, samples: btoa(binary) };
  }
  return out;
}

const dB = (value) => 20 * Math.log10(Math.max(value, 1e-9));

function rms(samples, from, to) {
  let sum = 0;
  const a = Math.round(from * RATE);
  const b = Math.min(samples.length, Math.round(to * RATE));
  for (let i = a; i < b; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / (b - a));
}

function peak(samples, from = 0, to = Infinity) {
  let max = 0;
  const b = Math.min(samples.length, Math.round(to * RATE));
  for (let i = Math.round(from * RATE); i < b; i++) max = Math.max(max, Math.abs(samples[i]));
  return max;
}

// Magnitude spectrum of 2^14 Hann-windowed samples from `from` s; bin = RATE / 16384 Hz.
function spectrum(samples, from) {
  const n = 16384;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const start = Math.round(from * RATE);
  for (let i = 0; i < n; i++) re[i] = samples[start + i] * (0.5 - 0.5 * Math.cos(TAU * i / n));
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const step = -TAU / size;
    for (let block = 0; block < n; block += size) {
      for (let k = 0; k < size / 2; k++) {
        const cos = Math.cos(step * k);
        const sin = Math.sin(step * k);
        const a = block + k;
        const b = a + size / 2;
        const xr = re[b] * cos - im[b] * sin;
        const xi = re[b] * sin + im[b] * cos;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
  const magnitude = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) magnitude[i] = Math.hypot(re[i], im[i]);
  return magnitude;
}

function centroid(samples, from) {
  const magnitude = spectrum(samples, from);
  let weighted = 0;
  let total = 0;
  for (let i = 1; i < magnitude.length; i++) {
    weighted += i * magnitude[i] * magnitude[i];
    total += magnitude[i] * magnitude[i];
  }
  return weighted / total * RATE / 16384;
}

/* Clicks per second from `from` s: the spacing of the harmonics a click
   train puts through the 2–7 kHz band, read off the autocorrelation of that
   band's spectrum. */
function clickRate(samples, from, expected) {
  const magnitude = spectrum(samples, from);
  const bin = RATE / 16384;
  const lo = Math.round(2000 / bin);
  const hi = Math.round(7000 / bin);
  let best = 0;
  let bestLag = 0;
  for (let lag = Math.round(expected * 0.6 / bin); lag <= Math.round(expected * 1.6 / bin); lag++) {
    let sum = 0;
    for (let i = lo; i + lag < hi; i++) sum += magnitude[i] * magnitude[i + lag];
    if (sum > best) {
      best = sum;
      bestLag = lag;
    }
  }
  return bestLag * bin;
}

function wav(samples) {
  const bytes = Buffer.alloc(44 + samples.length * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(36 + samples.length * 2, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(RATE, 24);
  bytes.writeUInt32LE(RATE * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  }
  return bytes;
}

async function rendered() {
  const url = process.env.STEIL_URL ?? 'http://127.0.0.1:8790/fun/steil/';
  let chromium;
  try {
    ({ chromium } = createRequire(import.meta.url)('playwright'));
    await fetch(new URL('./js/audio.js', url));
  } catch {
    return null;
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    // An empty page on the game's origin: the modules load, the game does not.
    const blank = new URL('./audio-check-blank', url).href;
    await page.route(blank, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>audio</title>' }));
    await page.goto(blank);
    const raw = await page.evaluate(renderRides, RATE);
    return Object.fromEntries(Object.entries(raw).map(([name, ride]) => {
      const bytes = Buffer.from(ride.samples, 'base64');
      return [name, { standing: ride.standing, hushAt: ride.hushAt, samples: new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4) }];
    }));
  } finally {
    await browser.close();
  }
}

const rides = await rendered();
if (rides) {
  const outDir = process.env.STEIL_AUDIO_OUT;
  if (outDir) mkdirSync(outDir, { recursive: true });
  for (const [name, { standing, samples }] of Object.entries(rides)) {
    if (outDir) writeFileSync(join(outDir, `${name}.wav`), wav(samples));
    ok(samples.every(Number.isFinite), `${name}: a sample is not finite`);
    ok(rms(samples, 0, samples.length / RATE) > 1e-4, `${name}: silent`);
    // −3 dBFS: nothing a ride can stack up reaches the top of the scale.
    ok(peak(samples) < 0.708, `${name}: peaks at ${dB(peak(samples)).toFixed(1)} dBFS`);
    ok(standing <= 40, `${name}: ${standing} nodes standing`);
  }

  const { roll, gravel, crash, finish, bridge, air, still, pile, gate, hard, fade, hush } = rides;
  // The riding bed sits where a one-shot can still be heard over it.
  for (const [name, level] of [
    ['roll at 46 km/h under power', rms(roll.samples, 5, 6)],
    ['coasting at 47 km/h', rms(roll.samples, 7, 9)],
    ['gravel at 32 km/h', rms(gravel.samples, 1, 3)],
    ['grass at 36 km/h', rms(finish.samples, 3.6, 4.9)],
    ['65 km/h on rock', rms(pile.samples, 0.4, 1)],
  ]) ok(dB(level) > -27 && dB(level) < -16, `${name}: bed at ${dB(level).toFixed(1)} dBFS`);
  // Standing still is the ambient bed and nothing else: far below the ride.
  ok(dB(rms(still.samples, 1, 30)) < -36, `at rest: ${dB(rms(still.samples, 1, 30)).toFixed(1)} dBFS`);
  ok(dB(rms(roll.samples, 0, 0.2)) < -36, 'the start of a ride is quiet');
  ok(dB(rms(crash.samples, 7, 9)) < -36, 'a rider lying still is quiet');
  ok(dB(rms(bridge.samples, 6.3, 7)) < -34, 'a stopped bike is quiet');

  // Louder and brighter with speed, and never a held note.
  ok(rms(roll.samples, 5, 6) > 2 * rms(roll.samples, 1, 2), 'the ride grows with speed');
  ok(centroid(roll.samples, 1) !== centroid(roll.samples, 5), 'the spectrum moves with speed');
  // Tyres lead below 40 km/h and the wind above it: in power, the wind alone
  // (the airborne half) against what the ground adds to it.
  const windShare = (from) => (rms(air.samples, from + 2.5, from + 4) / rms(air.samples, from + 0.5, from + 2)) ** 2;
  ok(windShare(0) < 0.5, `wind is ${(windShare(0) * 100).toFixed(0)}% of the power at 29 km/h`);
  ok(windShare(4) > 0.5, `wind is ${(windShare(4) * 100).toFixed(0)}% of the power at 47 km/h`);
  // The freewheel: silent under power, then one click per engagement point.
  const coastRate = (13.9 - 0.4 * (8 + 8192 / RATE - 6)) / 0.254 / TAU * AUDIO.freehub.points;
  const measured = clickRate(roll.samples, 8, coastRate);
  ok(Math.abs(measured / coastRate - 1) < 0.04, `freewheel at ${measured.toFixed(0)} Hz, wheel says ${coastRate.toFixed(0)}`);
  // A skid is louder than rolling at the same place, and a jump takes the tyres away.
  ok(rms(gravel.samples, 3.2, 3.8) > rms(gravel.samples, 2, 3), 'the skid is heard over the roll');
  ok(rms(crash.samples, 1.3, 1.7) < rms(crash.samples, 0.3, 0.9), 'the air is quieter than the ground');
  // One-shots stand out of the bed they play over.
  ok(peak(crash.samples, 3.9, 4.1) > 3 * rms(crash.samples, 0.3, 0.9), 'the crash lands');
  ok(peak(finish.samples, 1, 1.4) > 2.5 * rms(finish.samples, 0.3, 0.9), 'the chime is heard');
  // A soft touch first must not swallow the slam that follows it in the same frame.
  for (const [who, from] of [['rider', 0.5], ['bike', 1.5]]) {
    const ratio = peak(gate.samples, from, from + 0.5) / peak(hard.samples, from, from + 0.5);
    ok(ratio > 0.8, `${who}: a soft hit then a hard one peaks at ${dB(ratio).toFixed(1)} dB of the hard one alone`);
  }
  // A pause is silent within a tenth of a second, chime included.
  const riding50 = rms(fade.samples, 1.5, 1.9);
  const after = dB(rms(fade.samples, 2.09, 2.11) / riding50);
  ok(after < -40, `100 ms into a pause the ride is at ${after.toFixed(1)} dB`);
  // And a bell already struck stops with everything else instead of ringing on.
  ok(hush.hushAt != null, 'a bell rang while standing');
  if (hush.hushAt != null) {
    const left = dB(rms(hush.samples, hush.hushAt + 0.1, hush.hushAt + 1.5));
    ok(left < -75, `after a pause at a bell: ${left.toFixed(1)} dBFS`);
  }
}

console.log(`audio-check: ${checks} checks passed${rides ? '' : ' (dev server or Playwright not available: rendered rides skipped)'}`);
