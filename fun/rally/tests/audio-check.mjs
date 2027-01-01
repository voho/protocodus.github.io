// Verify Web Audio rally synthesizer graph, parameter finiteness, one-shot transients, UI cues, and cleanup.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const created = { osc: 0, bufferSrc: 0, waveShaper: 0, convolver: 0, compressor: 0, panner: 0, calls: 0, contexts: [], gains: [], filters: [], oscNodes: [], voices: [] };
const loopNodes = [];
let activeSampleNodes = 0;

function makeParam(initial = 0, positiveOnly = false) {
  let val = initial;
  const param = {
    history: [],
    get value() {
      return val;
    },
    set value(v) {
      assert.ok(Number.isFinite(v), 'AudioParam value must be finite: ' + v);
      val = v;
    },
    setTargetAtTime(v, t, c) {
      assert.ok(Number.isFinite(v) && Number.isFinite(t) && Number.isFinite(c), 'setTargetAtTime finite: ' + [v, t, c]);
      val = v;
      param.history.push(v);
      created.calls++;
    },
    setValueAtTime(v, t) {
      assert.ok(Number.isFinite(v) && Number.isFinite(t), 'setValueAtTime finite');
      val = v;
      param.history.push(v);
      created.calls++;
    },
    linearRampToValueAtTime(v, t) {
      assert.ok(Number.isFinite(v) && Number.isFinite(t), 'linearRampToValueAtTime finite');
      val = v;
      param.history.push(v);
      created.calls++;
    },
    exponentialRampToValueAtTime(v, t) {
      assert.ok(Number.isFinite(v) && Number.isFinite(t), 'exponentialRampToValueAtTime finite');
      if (positiveOnly) assert.ok(v > 0, 'exponentialRamp target must be > 0: ' + v);
      val = v;
      param.history.push(v);
      created.calls++;
    },
    cancelScheduledValues(t) {
      assert.ok(Number.isFinite(t), 'cancelScheduledValues finite');
    },
  };
  return param;
}

// Every mock node records what it is connected to, so tests can trace signal paths.
function node(props) {
  const n = {
    ...props,
    dests: [],
    connect(d) {
      n.dests.push(d);
      return d;
    },
    disconnect() {
      n.dests.length = 0;
    },
  };
  return n;
}

function reaches(from, target, seen = new Set()) {
  if (from === target) return true;
  if (!from?.dests || seen.has(from)) return false;
  seen.add(from);
  return from.dests.some((d) => reaches(d, target, seen));
}

class MockAudioContext {
  constructor() {
    this.sampleRate = 48000;
    this.currentTime = 0;
    this.state = 'suspended';
    this.destination = { connect() {} };
    this.audioWorklet = { async addModule() {} };
    created.contexts.push(this);
  }
  createGain() {
    const g = node({ gain: makeParam(1, true) });
    created.gains.push(g);
    return g;
  }
  createStereoPanner() {
    created.panner++;
    return node({ pan: makeParam(0, false) });
  }
  createBiquadFilter() {
    const f = node({ type: 'lowpass', frequency: makeParam(350, true), Q: makeParam(1, false), gain: makeParam(0, false) });
    created.filters.push(f);
    return f;
  }
  createOscillator() {
    created.osc++;
    const o = node({ type: 'sine', frequency: makeParam(440, true), setPeriodicWave() {}, start() {}, stop() {} });
    created.oscNodes.push(o);
    return o;
  }
  createWaveShaper() {
    created.waveShaper++;
    return node({ curve: null, oversample: 'none' });
  }
  createConvolver() {
    created.convolver++;
    const c = node({ buffer: null });
    created.convolverNode = c;
    return c;
  }
  createDynamicsCompressor() {
    created.compressor++;
    return node({
      threshold: makeParam(-24),
      knee: makeParam(30),
      ratio: makeParam(12),
      attack: makeParam(0.003),
      release: makeParam(0.25),
    });
  }
  createBuffer(channels, length, sr) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { sampleRate: sr, length, numberOfChannels: channels, getChannelData: (c) => data[c] };
  }
  createBufferSource() {
    created.bufferSrc++;
    const src = node({
      buffer: null,
      loop: false,
      loopStart: 0,
      loopEnd: 0,
      playbackRate: makeParam(1, true),
      _started: false,
      _stopped: false,
      start() {
        src._started = true;
        if (src.loop) activeSampleNodes++;
        loopNodes.push(src);
      },
      stop() {
        if (src._started && !src._stopped && src.loop) activeSampleNodes--;
        src._stopped = true;
      },
    });
    return src;
  }
  async decodeAudioData(bytes) {
    assert.ok(bytes && bytes.byteLength > 0, 'decodeAudioData receives non-empty audio bytes');
    return { sampleRate: this.sampleRate, length: 44100, duration: 1.0, numberOfChannels: 1, getChannelData: () => new Float32Array(128) };
  }
  createPeriodicWave(real, imag) {
    assert.ok(real.length === imag.length && real.length > 0);
    return { real, imag };
  }
  async resume() {
    this.state = 'running';
  }
  async suspend() {
    this.state = 'suspended';
  }
  async close() {
    this.state = 'closed';
  }
}

globalThis.AudioContext = MockAudioContext;
globalThis.AudioWorkletNode = class {
  constructor(ctx, name, { processorOptions }) {
    assert.equal(name, 'engine-voice');
    const names = ['rpm', 'load', 'boost', 'bang', 'cut', 'speed', 'gear'];
    const voice = node({ car: processorOptions.car, parameters: new Map(names.map((key) => [key, makeParam()])) });
    voice.port = { postMessage: (car) => (voice.car = car) };
    created.voices.push(voice);
    return voice;
  }
};

const { createAudio, lineFile, LOOPS } = await import('../audio.js');
const audio = createAudio();
await audio.resume();

assert.equal(created.waveShaper, 1, 'creates output safety curve');
assert.equal(created.voices.length, 1, 'starts the engine model');
assert.equal(created.convolver, 1, 'creates stereo environment convolver');
assert.equal(created.compressor, 2, 'creates bus glue compressor and output limiter');

const mockStage = { surface: 'Broken tarmac' };
const mockRoute = {
  brook: { distance: 2560 },
  sectors: [
    { name: 'Valdštejn Meadows', start: 0, end: 850 },
    { name: 'Janova vyhlídka', start: 850, end: 1850 },
    { name: 'Bukovina Woods', start: 1850, end: 2780 },
    { name: 'Hrubá Skála', start: 2780, end: 3780 },
  ],
};

const oscBeforeEvents = created.osc;
const bufBeforeEvents = created.bufferSrc;

for (const carId of ['subaru', 'lancia', 'peugeot', 'mitsubishi', 'audi']) {
  const state = {
    carId,
    rpm: 980,
    speed: 0,
    gear: 1,
    engineLoad: 0,
    boost: 0,
    slip: 0,
    offRoad: 0,
    wetness: 0,
    wheelSpin: 0,
    impact: 0,
    backfire: 0,
    turboBlowoff: 0,
    landingImpact: 0,
    openness: 0.9,
    distance: 100,
    setup: { redline: 7200 },
  };
  audio.update(state, { throttle: 0 }, mockStage, mockRoute);

  // Full throttle acceleration + redline + upshift backfire/blowoff in Janova canyon
  Object.assign(state, {
    rpm: 7100,
    speed: 34,
    gear: 3,
    engineLoad: 1,
    boost: 0.92,
    slip: 0.45,
    offRoad: 0.35,
    wetness: 0.4,
    wheelSpin: 120,
    backfire: 0.88,
    turboBlowoff: 0.82,
    landingImpact: 0.65,
    impact: 0.55,
    openness: 0.45,
    distance: 1100,
  });
  audio.update(state, { throttle: 1 }, mockStage, mockRoute);

  // Brook crossing, brake squeal, suspension bumps, overrun burble, and off-road pebble pings
  Object.assign(state, {
    distance: 2560,
    gear: 2,
    rpm: 4800,
    speed: 22,
    offRoad: 0.8,
    wheelOff: [0, 0.9, 0, 0.85],
    slip: 0.6,
    brakeHeat: 0.72,
    braking: 0.85,
    bumpIntensity: 0.78,
    backfire: 0,
    landingImpact: 0,
    impact: 0,
  });
  audio.update(state, { throttle: 0.05 }, mockStage, mockRoute);
}

audio.countdownBeep(false);
audio.countdownBeep(true);
audio.paceNoteCue('Tight');
audio.paceNoteCue('Hairpin');
audio.splitChime(false);
audio.splitChime(true);

assert.ok(created.panner >= 2, 'uses StereoPannerNode spatialization');
assert.ok(created.osc > oscBeforeEvents + 4, 'triggers one-shot landing/shift/bump/beep/chime oscillators');
assert.ok(created.bufferSrc > bufBeforeEvents + 2, 'triggers one-shot blow-off and pebble buffer bursts');
assert.ok(created.calls > 80, 'drives continuous DSP parameter updates');
assert.equal(created.voices[0].car, 'audi', 'the engine model follows the chosen car');
const cuts = created.voices[0].parameters.get('cut').history;
assert.ok(cuts.includes(1) && cuts.at(-1) === 0, 'the rev limiter cuts the spark only at the redline');
assert.ok(created.voices[0].parameters.get('bang').history.some((v) => v > 0.8), 'a backfire lights the fuel in the exhaust');

audio.setMuted(true);
audio.setMuted(false);
await audio.suspend();
await audio.dispose();
assert.equal(activeSampleNodes, 0, 'dispose stops all looping noise/sample sources cleanly');

// Verify the real sound files, their playback and cleanup
const audioDir = path.resolve(import.meta.dirname, '../audio');
const fetched = new Set();
globalThis.fetch = async (url) => {
  const file = String(url).split('/audio/').pop();
  fetched.add(file);
  const full = path.join(audioDir, file);
  const buf = fs.readFileSync(full);
  return {
    ok: true,
    async arrayBuffer() {
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
  };
};

const gainsBeforePrep = created.gains.length;
const realAudio = createAudio();
await realAudio.prepare({ rain: 1, calls: ['left four', 'right four'] });
await new Promise((r) => setTimeout(r, 25));
const prepCtx = created.contexts.at(-1);
assert.equal(prepCtx.state, 'suspended', 'prepare keeps AudioContext suspended while map loads');
const prepMaster = created.gains[gainsBeforePrep];
assert.equal(prepMaster.gain.value, 0, 'master gain stays 0 while map loads');
assert.ok(fetched.has('gravel.mp3'), 'prepare preloads real sample bank silently');
const callsBeforePrepUpdate = created.calls;
realAudio.update(
  { carId: 'lancia', rpm: 3200, speed: 12, gear: 1, setup: { redline: 7200 } },
  { throttle: 0.8 },
  mockStage,
  mockRoute,
);
assert.equal(created.calls, callsBeforePrepUpdate, 'update remains silent while stage is still loading');
await realAudio.resume();
await new Promise((r) => setTimeout(r, 25));

for (const carId of ['subaru', 'lancia', 'peugeot', 'mitsubishi', 'audi']) {
  const st = {
    carId,
    rpm: 1100,
    speed: 18,
    gear: 2,
    engineLoad: 0.7,
    boost: 0.5,
    slip: 0.45,
    offRoad: 0.4,
    wetness: 0.1,
    wheelOff: [0, 0.8, 0, 0.7],
    wheelSpin: 60,
    distance: 2560,
    openness: 0.6,
    backfire: 0.9,
    setup: { redline: 7200 },
  };
  realAudio.update(st, { throttle: 0.7 }, mockStage, mockRoute);
  await new Promise((r) => setTimeout(r, 25));
  for (const rpm of [950, 2700, 5200, 7100]) {
    st.rpm = rpm;
    realAudio.update(st, { throttle: 0.9 }, mockStage, mockRoute);
  }
}

// A car that is far down the road is quieter, and lower once it drives away.
{
  const st = { carId: 'audi', rpm: 5200, speed: 30, gear: 4, engineLoad: 0.9, setup: { redline: 7200 } };
  const pitch = () => created.voices.at(-1).parameters.get('rpm').value;
  realAudio.update(st, { throttle: 1 }, mockStage, mockRoute, { far: 60, closing: 30, crowd: 0.8, crowdSide: -0.5, rain: 1 });
  const near = pitch();
  realAudio.update(st, { throttle: 1 }, mockStage, mockRoute, { far: 60, closing: -30, night: true });
  const away = pitch();
  assert.ok(near > away * 1.15, 'the engine note falls as the car passes a roadside camera');
}
for (const file of ['skid.mp3', 'gravel.mp3', 'brook.mp3', 'crowd.mp3', 'rain.mp3', 'roof.mp3']) assert.ok(fetched.has(file), 'loads ' + file);
for (const file of ['night.mp3', 'birds.mp3', lineFile('left three')]) assert.ok(!fetched.has(file), 'a wet day does without ' + file);

assert.ok(realAudio.say('left four'), 'the co-driver reads a note');
assert.ok(!realAudio.say('right four'), 'a second note waits for the first');
assert.ok(realAudio.say('recover', { urgent: true }), 'an urgent line cuts in');
assert.ok(!realAudio.say('no such line'));
const activeRealLoops = loopNodes.filter((n) => n.loop && n._started && !n._stopped && n.loopEnd > n.loopStart);
assert.ok(activeRealLoops.length >= 6, 'starts looping real FX BufferSource nodes with wrap-safe bounds');
await realAudio.dispose();
assert.equal(activeSampleNodes, 0, 'real sample-bank dispose stops every looping source');
delete globalThis.fetch;

// Every sound file is stereo MP3 of at least 256 kbit/s, and every loop is as long as the game believes.
for (const entry of fs.readdirSync(audioDir, { recursive: true })) {
  if (!entry.endsWith('.mp3')) continue;
  const bytes = fs.readFileSync(path.join(audioDir, entry));
  let at = bytes.toString('latin1', 0, 3) === 'ID3' ? 10 + bytes.subarray(6, 10).reduce((size, b) => size * 128 + b, 0) : 0, frames = 0;
  for (; at + 4 <= bytes.length; frames++) {
    assert.equal(bytes.readUInt16BE(at) & 0xfffe, 0xfffa, entry + ' is MPEG-1 layer III');
    const rate = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320][bytes[at + 2] >> 4];
    assert.ok(rate >= 256 && bytes[at + 3] >> 6 !== 3, entry + ' is stereo at 256 kbit/s or more');
    assert.equal((bytes[at + 2] >> 2) & 3, 1, entry + ' is sampled at 48 kHz');
    at += 3 * rate + ((bytes[at + 2] >> 1) & 1);
  }
  const loop = LOOPS[entry.slice(0, -4)];
  if (loop) assert.ok(Math.abs((frames * 1152) / 48000 - loop - 0.2) < 0.1, entry + ' lasts as long as its loop');
}


const tick = () => new Promise((r) => setTimeout(r, 0));
// The first two gains a fresh graph creates are the game bus and the cue bus.
function openedGraph(gainsBefore) {
  const ctx = created.contexts.at(-1);
  const [master, cues] = created.gains.slice(gainsBefore, gainsBefore + 2);
  const convolver = created.convolverNode;
  const reverbSend = created.gains.slice(gainsBefore).find((g) => g.dests.some((d) => d.dests?.includes(convolver)));
  return { ctx, master, cues, convolver, reverbSend };
}
const drivingState = (carId) => ({
  carId,
  rpm: 6900,
  speed: 30,
  gear: 3,
  engineLoad: 1,
  boost: 0.9,
  slip: 0.5,
  wheelSlip: [0.2, 0.7, 0.3, 0.9],
  wheelLoad: [0.2, 0.35, 0.18, 0.31],
  turboBlowoff: 0,
  impact: 0,
  openness: 0.5,
  distance: 400,
  setup: { redline: 7200 },
});

// ui(): plays from the hub without ever opening the game bus, respects mute, hover never wakes a context
{
  const gainsBefore = created.gains.length;
  const contextsBefore = created.contexts.length;
  const hub = createAudio();
  hub.ui('hover');
  assert.equal(created.contexts.length, contextsBefore, 'hover does not create an AudioContext');
  hub.ui('select');
  const g = openedGraph(gainsBefore);
  assert.equal(created.contexts.length, contextsBefore + 1, 'a click cue creates the AudioContext itself');
  await tick();
  assert.equal(g.ctx.state, 'running', 'a click cue resumes the context');
  const uiVoices = created.oscNodes.filter((o) => reaches(o, g.cues));
  assert.ok(uiVoices.length >= 2, 'select plays a voice on the cue bus');
  assert.ok(uiVoices.every((o) => !reaches(o, g.convolver) && !reaches(o, g.master)), 'UI cues bypass reverb and the game bus');
  assert.equal(g.master.gain.value, 0, 'engine bus stays silent after a hub click');

  let osc = created.osc;
  hub.ui('hover');
  hub.ui('hover');
  assert.equal(created.osc, osc + 2, 'hover plays once and is rate limited');
  hub.ui('nonsense');
  assert.equal(created.osc, osc + 2, 'unknown ui kinds are ignored');

  hub.setMuted(true);
  osc = created.osc;
  for (const kind of ['hover', 'select', 'confirm', 'back']) hub.ui(kind);
  await tick();
  assert.equal(created.osc, osc, 'ui() is silent while muted');
  hub.setMuted(false);

  // A race, then the menu: suspend fades the game bus and later UI cues never lift it.
  await hub.resume();
  assert.ok(g.master.gain.value > 0, 'resume opens the game bus');
  for (let i = 0; i < 5; i++) hub.update(drivingState('audi'), { throttle: 1 }, mockStage, mockRoute);
  const suspended = hub.suspend();
  const mark = g.master.gain.history.length;
  for (const kind of ['select', 'confirm', 'back', 'hover']) hub.ui(kind);
  await tick();
  hub.update(drivingState('audi'), { throttle: 1 }, mockStage, mockRoute);
  assert.ok(g.master.gain.history.slice(mark).every((v) => v === 0), 'ui() and update() never raise the engine bus after suspend');
  assert.equal(g.master.gain.value, 0, 'engine bus remains at 0 in the menu');
  await hub.dispose();
  await suspended;
  osc = created.osc;
  hub.ui('confirm');
  assert.equal(created.osc, osc, 'ui() is a no-op after dispose');
}

// prepare() keeps the engine silent even if a menu click already woke the context
{
  const gainsBefore = created.gains.length;
  const loader = createAudio();
  loader.ui('confirm');
  await tick();
  const g = openedGraph(gainsBefore);
  await Promise.race([loader.prepare(), tick()]);
  assert.equal(g.master.gain.value, 0, 'engine bus stays at 0 during loading after a UI click');
  await loader.dispose();
}

// Reverb wet follows openness; nothing non-finite reaches an AudioParam for odd but plausible states
{
  const gainsBefore = created.gains.length;
  const env = createAudio();
  await env.resume();
  const g = openedGraph(gainsBefore);
  assert.ok(g.reverbSend, 'finds the reverb send feeding the convolver');
  const meadowRoute = { sectors: [{ name: 'Meadow', end: 1e6 }] };
  const wetAt = (openness) => {
    env.update({ ...drivingState('subaru'), openness }, { throttle: 0.6 }, mockStage, meadowRoute);
    return g.reverbSend.gain.value;
  };
  const enclosedWet = wetAt(0),
    midWet = wetAt(0.5),
    openWet = wetAt(1);
  assert.ok(enclosedWet > midWet && midWet > openWet, `reverb wet falls as openness rises (${enclosedWet}, ${midWet}, ${openWet})`);
  assert.ok(Number.isFinite(wetAt(undefined)), 'undefined openness still gives a finite wet level');

  let seed = 12345;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const odd = [undefined, NaN, Infinity, -Infinity, null];
  const pick = (v) => (rand() < 0.08 ? odd[Math.floor(rand() * odd.length)] : v);
  for (let i = 0; i < 1500; i++) {
    const redline = 6600 + rand() * 1200;
    const state = {
      carId: ['subaru', 'lancia', 'audi', 'unknown'][i % 4],
      rpm: pick(800 + rand() * (redline + 400)),
      speed: pick((rand() - 0.1) * 60),
      gear: pick([-1, 1, 2, 3, 4, 5][Math.floor(rand() * 6)]),
      engineLoad: pick(rand()),
      boost: pick(rand()),
      slip: pick(rand()),
      wheelSlip: rand() < 0.1 ? undefined : [0, 1, 2, 3].map(() => pick(rand())),
      wheelLoad: rand() < 0.1 ? undefined : [0, 1, 2, 3].map(() => pick(rand() * 0.8)),
      wheelOff: rand() < 0.1 ? undefined : [0, 1, 2, 3].map(() => pick(rand())),
      offRoad: pick(rand()),
      wetness: pick(rand()),
      surface: ['asphalt', 'gravel', 'broken tarmac', undefined][Math.floor(rand() * 4)],
      bumpIntensity: pick(rand()),
      landingImpact: pick(rand()),
      impact: pick(rand() < 0.1 ? rand() : 0),
      backfire: pick(rand()),
      turboBlowoff: pick(rand()),
      braking: pick(rand()),
      brakeHeat: pick(rand()),
      shiftTimer: pick(rand() * 0.1),
      openness: rand() < 0.3 ? undefined : pick(rand()),
      distance: pick(rand() * 4000),
      wheelSpin: pick(rand() * 500),
      setup: rand() < 0.1 ? undefined : { redline: pick(redline) },
    };
    env.update(state, rand() < 0.1 ? undefined : { throttle: pick(rand()) }, rand() < 0.5 ? mockStage : undefined, rand() < 0.5 ? mockRoute : undefined);
  }
  env.countdownBeep(true);
  env.splitChime(true);
  env.paceNoteCue('Hairpin');
  env.setMuted(true);
  env.setMuted(false);
  await env.suspend();
  await env.dispose();
}

// Guarded stop() prevents InvalidStateError during urgent speech interruption, suspend, and dispose
{
  const voiceCountBefore = created.voices.length;
  const srcCountBefore = loopNodes.length;
  globalThis.fetch = async (url) => {
    const file = String(url).split('/audio/').pop();
    const buf = fs.readFileSync(path.join(audioDir, file));
    return {
      ok: true,
      async arrayBuffer() {
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      },
    };
  };
  const env = createAudio();
  try {
    await env.prepare({ calls: ['left four', 'right four'] });
    await new Promise((r) => setTimeout(r, 25));
    await env.resume();
    await tick();
    const voice = created.voices[voiceCountBefore];
    env.update({ ...drivingState('subaru'), rpm: 4200, gear: 3 }, { throttle: 0.9 }, mockStage, mockRoute);
    assert.ok(voice.parameters.get('rpm').value > 0, 'cached voiceParams updates rpm');
    assert.equal(voice.parameters.get('gear').value, 3, 'cached voiceParams updates gear');
    assert.equal(env.say('left four'), true, 'first pace note plays');
    const talkingNode = loopNodes.at(-1);
    talkingNode.stop = () => {
      throw new Error('InvalidStateError: already stopped');
    };
    assert.equal(env.say('right four', { urgent: true }), true, 'urgent say survives throwing stop()');
    const secondNode = loopNodes.at(-1);
    secondNode.stop = () => {
      throw new Error('InvalidStateError: already stopped');
    };
    await env.suspend();
    for (let i = srcCountBefore; i < loopNodes.length; i++) {
      loopNodes[i].stop = () => {
        throw new Error('InvalidStateError: source already stopped');
      };
    }
    const ctxBefore = created.contexts.at(-1);
    await env.dispose();
    assert.equal(ctxBefore.state, 'closed', 'dispose closes AudioContext even when source.stop() throws');
  } finally {
    delete globalThis.fetch;
  }
}

// The engine model itself, block by block as the audio thread runs it
{
  globalThis.sampleRate = 48000;
  globalThis.AudioWorkletProcessor = class {
    port = {};
  };
  let EngineVoice;
  globalThis.registerProcessor = (name, processor) => (EngineVoice = processor);
  await import('../engine-voice.js');
  const run = (car, seconds, at) => {
    const voice = new EngineVoice({ processorOptions: { car } });
    const exhaust = new Float32Array(seconds * 48000), bay = new Float32Array(exhaust.length);
    for (let i = 0; i < exhaust.length; i += 128) {
      const values = { rpm: 980, load: 0, boost: 0, bang: 0, cut: 0, speed: 0, gear: 1, ...at(i / 48000) };
      const parameters = Object.fromEntries(EngineVoice.parameterDescriptors.map(({ name }) => [name, [values[name]]]));
      voice.process([], [[exhaust.subarray(i, i + 128), new Float32Array(128)], [bay.subarray(i, i + 128)]], parameters);
    }
    return { exhaust, bay };
  };
  const loudness = (x, from, to) => {
    const part = x.subarray(from * 48000, to * 48000);
    return Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length);
  };
  // Amplitude of one frequency over the second half of a run.
  const tone = (x, frequency) => {
    let re = 0, im = 0;
    for (let i = x.length / 2; i < x.length; i++) {
      re += x[i] * Math.cos((2 * Math.PI * frequency * i) / 48000);
      im += x[i] * Math.sin((2 * Math.PI * frequency * i) / 48000);
    }
    return Math.hypot(re, im);
  };
  // The third overtone of a pure note at a given drive, against the note itself.
  const rasp = (drive) => {
    const voice = new EngineVoice({ processorOptions: { car: 'subaru' } }), [ear] = voice.ears;
    ear.sing.tune(2000, 1.4);
    ear.tone.tune(1500, 0.8);
    const note = Float32Array.from({ length: 48000 }, (_, i) => voice.shout(ear, 0.3 * Math.sin((2 * Math.PI * 300 * i) / 48000), drive, 1, 0, 1));
    return tone(note, 900) / tone(note, 300);
  };
  assert.ok(rasp(6) > 5 * rasp(1.2), 'the exhaust rasps when it is driven hard');
  for (const [car, cylinders] of [['subaru', 4], ['lancia', 4], ['audi', 5], ['peugeot', 4], ['mitsubishi', 4]]) {
    const wild = run(car, 3, (t) => ({ rpm: [300, 12000, 980][Math.floor(t)], load: Math.floor(t * 8) % 2, boost: 1, bang: Math.floor(t * 16) % 2, cut: Math.floor(t * 3) % 2, speed: 90, gear: Math.floor(t * 2) }));
    for (const x of [wild.exhaust, wild.bay]) assert.ok(x.every((v) => Math.abs(v) < 40), car + ' engine stays finite and bounded');
    const pull = run(car, 2, () => ({ rpm: 3000, load: 1, boost: 0.8, speed: 20, gear: 2 })).exhaust;
    const firing = (3000 / 120) * cylinders;
    assert.ok(tone(pull, firing) > 4 * tone(pull, firing * 1.07), car + ' engine note follows its cylinders');
    const limited = run(car, 2, () => ({ rpm: 6500, load: 1, boost: 0.8, cut: 1 })).exhaust;
    const flatOut = run(car, 2, () => ({ rpm: 6500, load: 1, boost: 0.8 })).exhaust;
    const strokes = (6500 / 120) * cylinders;
    assert.ok(tone(limited, strokes) < 0.6 * tone(flatOut, strokes), car + ' rev limiter drops strokes');
    const lift = run(car, 7, (t) => (t < 2 ? { rpm: 5000, load: 1, boost: 0.8 } : { rpm: 5000 })).exhaust;
    assert.ok(loudness(lift, 1, 2) > 1.25 * loudness(lift, 4, 7), car + ' engine calms down on a lift');
    const idle = run(car, 3, () => ({})).exhaust;
    assert.ok(loudness(idle, 1, 3) > 0.03, car + ' engine is heard at idle');
    const bang = run(car, 2, (t) => ({ rpm: 5000, load: 0.1, bang: t > 1.5 && t < 1.506 ? 1 : 0 })).exhaust;
    const peak = (from, to) => bang.subarray(from * 48000, to * 48000).reduce((most, v) => Math.max(most, Math.abs(v)), 0);
    assert.ok(peak(1.5, 1.6) > 2 * peak(1.2, 1.5), car + ' backfire stands out');
  }
}

console.log('Rally audio DSP graph, engine model, FX sample bank, transients, reverb, UI cues, and lifecycle passed.');
