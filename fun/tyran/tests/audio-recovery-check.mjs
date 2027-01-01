import assert from 'node:assert/strict';

// Minimal DOM/media stubs for importing AudioEngine and Effects in pure Node.
globalThis.window = globalThis;
globalThis.matchMedia = () => ({ matches: false });
globalThis.document = {
  createElement: () => ({
    width: 1, height: 1,
    getContext: () => ({
      createRadialGradient: () => ({ addColorStop() {} }),
      fillRect() {}, clearRect() {}, drawImage() {}, beginPath() {}, arc() {}, fill() {},
    }),
  }),
};
globalThis.Image = class { set src(_) {} get complete() { return false; } };
globalThis.Audio = class {
  constructor() { this.paused = true; this.preload = 'none'; this.src = ''; this.playbackRate = 1; }
  addEventListener() {}
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
};

class FakeParam {
  constructor(v = 0) { this.value = v; this.calls = []; }
  setValueAtTime(v, t) { this.calls.push(['set', v, t]); }
  setTargetAtTime(v, t, k) { this.calls.push(['target', v, t, k]); }
  linearRampToValueAtTime(v, t) { this.calls.push(['ramp', v, t]); }
  exponentialRampToValueAtTime(v, t) { this.calls.push(['exp', v, t]); }
  cancelScheduledValues(t) { this.calls.push(['cancel', t]); }
}
class FakeNode {
  constructor() { this.disconnected = 0; this.connected = []; }
  connect(dest) { this.connected.push(dest); return dest; }
  disconnect() { this.disconnected++; }
}
class FakeGain extends FakeNode { constructor() { super(); this.gain = new FakeParam(1); allGains.push(this); } }
class FakeFilter extends FakeNode { constructor() { super(); this.type = ''; this.frequency = new FakeParam(1000); this.Q = new FakeParam(1); } }
class FakeCompressor extends FakeNode {
  constructor() {
    super();
    this.threshold = new FakeParam(); this.knee = new FakeParam();
    this.ratio = new FakeParam(); this.attack = new FakeParam(); this.release = new FakeParam();
  }
}
class FakeConvolver extends FakeNode { constructor() { super(); this.buffer = null; } }
class FakeSource extends FakeNode {
  constructor() {
    super();
    this.loop = false;
    this.buffer = null;
    this.type = '';
    this.frequency = new FakeParam(440);
    this.detune = new FakeParam(0);
    this.playbackRate = new FakeParam(1);
    this.onended = null;
    this.stopCalls = 0;
    this.stopThrows = false;
    allSources.push(this);
  }
  start() {}
  stop() {
    this.stopCalls++;
    if (this.stopThrows) throw new Error('InvalidStateError');
  }
}

const allSources = [];
const allGains = [];
let resumeCalls = 0;
class FakeAudioContext {
  constructor() {
    this.state = 'suspended';
    this.sampleRate = 48000;
    this.currentTime = 1;
    this.destination = new FakeNode();
  }
  createGain() { return new FakeGain(); }
  createBiquadFilter() { return new FakeFilter(); }
  createDynamicsCompressor() { return new FakeCompressor(); }
  createConvolver() { return new FakeConvolver(); }
  createOscillator() { return new FakeSource(); }
  createBufferSource() { return new FakeSource(); }
  createBuffer(c, l) { return { getChannelData: () => new Float32Array(l) }; }
  resume() { resumeCalls++; this.state = 'running'; return Promise.resolve(); }
}
globalThis.AudioContext = FakeAudioContext;

const { AudioEngine } = await import('../audio.js');
const { Effects } = await import('../effects.js');

// 1. iOS Safari 'interrupted' state must call context.resume() in start().
const audio = new AudioEngine();
audio.start();
assert.equal(resumeCalls, 1, 'suspended context resumes');
audio.context.state = 'interrupted';
assert.equal(audio.needsGesture(), true);
audio.start();
assert.equal(resumeCalls, 2, 'interrupted context resumes on gesture');
assert.equal(audio.context.state, 'running');

// 2. stopAmbience() throwing stop() disconnects all sources AND nodes (including bus) idempotently.
const srcBefore = allSources.length;
const gainBefore = allGains.length;
audio.playAmbience(4); // open space (has drone oscillators + bus)
assert.ok(audio.ambience, 'ambience created');
const ambSources = allSources.slice(srcBefore);
const ambGains = allGains.slice(gainBefore);
const ambBus = audio.ambience.bus;
const ambNoise = ambSources[0];
ambSources[1].stopThrows = true;
audio.stopAmbience(0.5);
assert.equal(audio.ambience, null);
assert.equal(ambBus.disconnected, 1, 'ambience bus disconnected on stop throw');
for (const s of ambSources) assert.equal(s.disconnected, 1, 'ambience source disconnected once');
for (const g of ambGains) assert.equal(g.disconnected, 1, 'ambience gain node disconnected once');
ambNoise.onended();
assert.equal(ambBus.disconnected, 1, 'ambience onended is idempotent after throw cleanup');

// 3. holdBeam() throwing stop() disconnects beam nodes and clears beamVoice so next call recovers.
const beamSrcBefore = allSources.length;
audio.holdBeam(0);
assert.ok(audio.beamVoice, 'beamVoice created');
const beamSources = allSources.slice(beamSrcBefore);
const firstBeam = audio.beamVoice;
beamSources[0].stopThrows = true;
audio.holdBeam(0);
assert.equal(audio.beamVoice, null, 'beamVoice cleared when stop() throws');
assert.equal(audio.synthVoices.size, 0, 'all beam synthVoices entries cleaned up on throw');
for (const s of beamSources) assert.equal(s.disconnected, 1, 'beam source disconnected on stop throw');
assert.ok(firstBeam.nodes.every(n => n.disconnected === 1), 'beam filter/gain nodes disconnected');
audio.holdBeam(0);
assert.ok(audio.beamVoice && audio.beamVoice !== firstBeam, 'subsequent holdBeam creates a fresh voice');

// 4. Effects.shocks() and Effects.groundLights() filter, sort, and reuse output buffers.
const fx = new Effects();
fx.rings.push(
  { x: 100, y: 100, radius: 400, age: 0.1, life: 1, explosion: true, closing: false },
  { x: 100, y: 100, radius: 200, age: 0.1, life: 1, explosion: true, closing: false },
  { x: 100, y: 100, radius: 400, age: 0.99, life: 1, explosion: true, closing: false },
  { x: 9999, y: 9999, radius: 400, age: 0.1, life: 1, explosion: true, closing: false },
  { x: 100, y: 100, radius: 400, age: 0.1, life: 1, explosion: true, closing: true },
);
const shocks1 = fx.shocks(800, 600);
assert.equal(shocks1.length, 2);
assert.ok(shocks1[0].strength >= shocks1[1].strength, 'shocks sorted descending by strength');
const shocks2 = fx.shocks(800, 600);
assert.equal(shocks2, shocks1, 'shocks reuses output array');

fx.lights.push(
  { x: 200, y: 200, radius: 120, age: 0.1, life: 1, color: '#ffbb6b', fire: true },
  { x: 200, y: 200, radius: 50, age: 0.1, life: 1, color: '#ff9e7d', fire: false },
  { x: 200, y: 200, radius: 80, age: 0.99, life: 1, color: '#ffbb6b', fire: true },
  { x: 9999, y: 9999, radius: 100, age: 0.1, life: 1, color: '#ffbb6b', fire: true },
);
const lights1 = fx.groundLights(800, 600);
assert.equal(lights1.length, 2);
assert.ok(lights1[0].power * lights1[0].radius >= lights1[1].power * lights1[1].radius, 'lights sorted descending');
const lights2 = fx.groundLights(800, 600);
assert.equal(lights2, lights1, 'groundLights reuses output array');

console.log('tyran audio-recovery-check: PASS');
