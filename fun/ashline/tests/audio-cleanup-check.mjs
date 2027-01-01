import assert from 'node:assert/strict';
import { createAudio } from '../audio.js';

const createdSources = [];
const createdGains = [];
const createdPanners = [];

class FakeParam {
  constructor(value = 0) { this.value = value; this.calls = []; }
  cancelScheduledValues(t) { this.calls.push(['cancel', t]); }
  setTargetAtTime(v, t, k) { this.calls.push(['target', v, t, k]); }
  setValueAtTime(v, t) { this.calls.push(['set', v, t]); }
}
class FakeNode {
  constructor() { this.connected = []; this.disconnected = 0; }
  connect(dest) { this.connected.push(dest); return dest; }
  disconnect() { this.disconnected++; }
}
class FakeGain extends FakeNode {
  constructor() { super(); this.gain = new FakeParam(1); createdGains.push(this); }
}
class FakePanner extends FakeNode {
  constructor() { super(); this.pan = new FakeParam(0); createdPanners.push(this); }
}
class FakeFilter extends FakeNode {
  constructor() { super(); this.type = ''; this.frequency = new FakeParam(1000); this.Q = new FakeParam(1); }
}
class FakeCompressor extends FakeNode {
  constructor() {
    super();
    this.threshold = new FakeParam(); this.knee = new FakeParam();
    this.ratio = new FakeParam(); this.attack = new FakeParam(); this.release = new FakeParam();
  }
}
class FakeConvolver extends FakeNode {
  constructor() { super(); this.normalize = false; this.buffer = null; }
}
class FakeBuffer {
  constructor(channels, length, sampleRate) {
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.duration = length / sampleRate;
    this.data = Array.from({ length: channels }, () => new Float32Array(length));
  }
  copyToChannel(arr, ch) { this.data[ch].set(arr.subarray(0, this.length)); }
}
class FakeSource extends FakeNode {
  constructor() {
    super();
    this.buffer = null;
    this.loop = false;
    this.playbackRate = new FakeParam(1);
    this.onended = null;
    this.stopThrows = false;
    this.stopCalls = 0;
    createdSources.push(this);
  }
  start() {}
  stop() {
    this.stopCalls++;
    if (this.stopThrows) throw new Error('InvalidStateError: already stopped');
  }
}

let activeContext = null;
class FakeAudioContext {
  constructor() {
    this.state = 'running';
    this.sampleRate = 48000;
    this.currentTime = 1;
    this.destination = new FakeNode();
    activeContext = this;
  }
  createGain() { return new FakeGain(); }
  createStereoPanner() { return new FakePanner(); }
  createBiquadFilter() { return new FakeFilter(); }
  createDynamicsCompressor() { return new FakeCompressor(); }
  createConvolver() { return new FakeConvolver(); }
  createMediaElementSource() { return new FakeNode(); }
  createBuffer(c, l, r) { return new FakeBuffer(c, l, r); }
  createBufferSource() { return new FakeSource(); }
  addEventListener() {}
  removeEventListener() {}
  resume() { this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
  close() { this.state = 'closed'; return Promise.resolve(); }
}

class FakeAudioElement {
  constructor() { this.paused = true; this.preload = 'none'; this.src = ''; this.currentTime = 0; this.buffered = { length: 0, start: () => 0, end: () => 0 }; }
  addEventListener() {}
  removeEventListener() {}
  hasAttribute() { return Boolean(this.src); }
  getAttribute(k) { return k === 'src' ? this.src : null; }
  setAttribute(k, v) { if (k === 'src') this.src = v; }
  removeAttribute(k) { if (k === 'src') this.src = ''; }
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  load() {}
}

const origAudioContext = globalThis.AudioContext;
const origAudio = globalThis.Audio;
const origAudioBuffer = globalThis.AudioBuffer;
const origFetch = globalThis.fetch;
globalThis.AudioContext = FakeAudioContext;
globalThis.Audio = FakeAudioElement;
globalThis.AudioBuffer = undefined;
globalThis.fetch = async () => ({ ok: false, status: 404, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) });

const wait = ms => new Promise(r => setTimeout(r, ms));
const audio = createAudio({ storage: null });
try {
  // 0. Calling stopAmbient() paths before unlock() (null context) must not throw.
  assert.equal(audio.setVolume('ambient', 0), true);
  audio.setSfxEnabled(false);
  audio.setVolume('ambient', 0.7);
  audio.setSfxEnabled(true);

  await audio.unlock();
  // Wait for background bank rendering to populate at least wind ambient and a UI cue.
  for (let i = 0; i < 60 && !audio.status.bank.ready; i++) await wait(25);
  assert.equal(audio.status.bank.ready, true, 'bank should finish rendering');

  // 1. Throwing stop() during fadeOut() (triggered by stopEffects via setSfxEnabled(false)) must disconnect immediately.
  const srcBefore = createdSources.length;
  const gainBefore = createdGains.length;
  const pannerBefore = createdPanners.length;
  assert.equal(audio.play('select', { pan: 0.4 }), true, 'ui select should play');
  assert.equal(createdSources.length, srcBefore + 1);
  const voiceSource = createdSources.at(-1);
  const voiceGain = createdGains.at(-1);
  const voicePanner = createdPanners.at(-1);
  voiceSource.stopThrows = true;
  audio.setSfxEnabled(false);
  assert.equal(voiceSource.stopCalls, 1, 'stop() should have been attempted');
  assert.equal(voiceSource.disconnected, 1, 'voice source disconnected on stop throw');
  assert.equal(voiceGain.disconnected, 1, 'voice gain disconnected on stop throw');
  assert.equal(voicePanner.disconnected, 1, 'voice panner disconnected on stop throw');
  assert.equal(createdPanners.length, pannerBefore + 1);
  assert.equal(createdGains.length, gainBefore + 1);

  // 2. Ambient bed onended disconnects source, gain, and panner (and is idempotent).
  audio.setSfxEnabled(true);
  audio.setAmbient({ wind: { gain: 0.5, pan: -0.2 } });
  assert.equal(audio.status.ambientActive, 1);
  const windSource = createdSources.at(-1);
  const windGain = createdGains.at(-1);
  const windPanner = createdPanners.at(-1);
  assert.equal(typeof windSource.onended, 'function', 'ambient bed wires onended');
  windSource.onended();
  windSource.onended();
  assert.equal(windSource.disconnected, 1, 'wind source disconnected once');
  assert.equal(windGain.disconnected, 1, 'wind gain disconnected once');
  assert.equal(windPanner.disconnected, 1, 'wind panner disconnected once');

  // 3. stopAmbient() cancels scheduled values before fading and disconnects immediately if stop() throws.
  audio.setAmbient({ wind: { gain: 0, pan: 0 } });
  activeContext.currentTime = 5;
  audio.setAmbient({ wind: { gain: 0.6, pan: 0.1 } });
  const wind2Source = createdSources.at(-1);
  const wind2Gain = createdGains.at(-1);
  const wind2Panner = createdPanners.at(-1);
  wind2Source.stopThrows = true;
  const callsBefore = wind2Gain.gain.calls.length;
  audio.setVolume('ambient', 0);
  const stopCalls = wind2Gain.gain.calls.slice(callsBefore);
  assert.deepEqual(stopCalls[0], ['cancel', 5], 'stopAmbient cancels scheduled gain changes first');
  assert.equal(stopCalls[1][0], 'target');
  assert.equal(stopCalls[1][1], 0);
  assert.equal(wind2Source.stopCalls, 1);
  assert.equal(wind2Source.disconnected, 1);
  assert.equal(wind2Gain.disconnected, 1);
  assert.equal(wind2Panner.disconnected, 1);

  // 4. Quiet timeout in setAmbient() disconnects immediately if stop() throws.
  audio.setVolume('ambient', 0.7);
  activeContext.currentTime = 10;
  audio.setAmbient({ wind: { gain: 0.5, pan: 0 } });
  const wind3Source = createdSources.at(-1);
  const wind3Gain = createdGains.at(-1);
  const wind3Panner = createdPanners.at(-1);
  wind3Source.stopThrows = true;
  audio.setAmbient({ wind: { gain: 0, pan: 0 } });
  activeContext.currentTime = 14;
  audio.setAmbient({ wind: { gain: 0, pan: 0 } });
  assert.equal(audio.status.ambientActive, 0);
  assert.equal(wind3Source.stopCalls, 1);
  assert.equal(wind3Source.disconnected, 1);
  assert.equal(wind3Gain.disconnected, 1);
  assert.equal(wind3Panner.disconnected, 1);

  // 5. Overlapping alert ducking stacks deepest dip cleanly.
  activeContext.currentTime = 20;
  audio.play('victory');
  const firstDuck = audio.status.ducking;
  assert.ok(firstDuck.combat >= 0, 'ducking combat depth readable');
  audio.play('alert.warning');
  assert.ok(audio.status.ducking.combat >= firstDuck.combat && audio.status.ducking.combat > 0, 'overlapping duck keeps deepest dip');

  console.log('ashline audio-cleanup-check: PASS');
} finally {
  audio.dispose();
  globalThis.AudioContext = origAudioContext;
  globalThis.Audio = origAudio;
  globalThis.AudioBuffer = origAudioBuffer;
  globalThis.fetch = origFetch;
}
