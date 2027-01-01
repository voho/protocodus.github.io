// Run with node fun/shared/tests/sound-check.mjs.
import assert from 'node:assert/strict';

const nodes = [];
const resumes = [];
let suspends = 0;
let latestCtx = null;
let stopThrows = false;
let stopCalls = 0;
const idleJobs = [];

function makeParam() {
  return {
    value: 0,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
    setTargetAtTime() {},
    cancelScheduledValues() {},
  };
}
function makeNode(kind, extra = {}) {
  const n = {
    kind,
    disconnected: false,
    onended: null,
    connect(dest) { return dest; },
    disconnect() { n.disconnected = true; },
    ...extra,
  };
  nodes.push(n);
  return n;
}

class MockAudioBuffer {
  constructor({ length, sampleRate, numberOfChannels = 1 }) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.numberOfChannels = numberOfChannels;
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData(i) { return this.channels[i]; }
}

class MockAudioContext {
  constructor() {
    this.sampleRate = 48000;
    this.currentTime = 0;
    this.state = 'interrupted';
    this.destination = {};
    latestCtx = this;
  }
  async resume() { resumes.push(this.state); this.state = 'running'; }
  async suspend() { suspends++; this.state = 'suspended'; }
  createBuffer(channels, length, sr) { return new MockAudioBuffer({ numberOfChannels: channels, length, sampleRate: sr }); }
  createGain() { return makeNode('gain', { gain: makeParam() }); }
  createDynamicsCompressor() { return makeNode('compressor', { threshold: makeParam(), ratio: makeParam() }); }
  createConvolver() { return makeNode('convolver', { buffer: null }); }
  createBiquadFilter() { return makeNode('filter', { type: 'lowpass', frequency: makeParam() }); }
  createStereoPanner() { return makeNode('panner', { pan: makeParam() }); }
  createOscillator() {
    return makeNode('osc', {
      type: 'sine',
      frequency: makeParam(),
      start() {},
      stop() { stopCalls++; if (stopThrows) throw new Error('InvalidStateError'); },
    });
  }
  createBufferSource() {
    return makeNode('src', {
      buffer: null,
      loop: false,
      playbackRate: makeParam(),
      start() {},
      stop() { stopCalls++; if (stopThrows) throw new Error('InvalidStateError'); },
    });
  }
}

const listeners = new Map();
globalThis.AudioBuffer = MockAudioBuffer;
globalThis.window = {
  AudioContext: MockAudioContext,
  requestIdleCallback(fn) { idleJobs.push(fn); return idleJobs.length; },
};
globalThis.requestIdleCallback = globalThis.window.requestIdleCallback;
globalThis.document = {
  hidden: false,
  addEventListener(type, fn) { listeners.set(type, fn); },
};
globalThis.localStorage = { getItem: () => 'all', setItem() {} };

const { createSound } = await import('../sound.js');
const sound = createSound('test');

// 1. unlock() resumes from iOS Safari 'interrupted' state
sound.unlock();
assert.deepEqual(resumes, ['interrupted']);

// 2. strike / slide / hiss disconnect all transient nodes (incl. panner + wet share) on onended
const before = nodes.length;
sound.number(2); // 3 wet strikes (2 panned, 1 center)
sound.portal();  // hiss + slide + 3 wet strikes
const created = nodes.slice(before);
const panners = created.filter((n) => n.kind === 'panner');
assert.equal(panners.length, 2, 'number() creates stereo panners for non-center notes');
assert.ok(panners.every((p) => !p.disconnected), 'panners stay connected while playing');
for (const n of created) if (n.onended) n.onended();
for (const n of created) assert.equal(n.disconnected, true, `transient ${n.kind} disconnected on ended`);

// 3. Flush idle jobs so padBuffer builds and layBed() actually starts
const beforeBed = nodes.length;
while (idleJobs.length) idleJobs.shift()();
const bedNodes = nodes.slice(beforeBed);
assert.equal(bedNodes.length, 5, 'layBed creates source, filter, level, swell, depth');
assert.ok(bedNodes.some((n) => n.kind === 'src' && n.loop), 'looping bed source is active');

// 4. throwing stop() in layBed() does not prevent mode toggle or disconnecting all 5 bed nodes
stopThrows = true;
const callsBefore = stopCalls;
sound.next(); // all -> effects (calls stopMusic -> bed.stop())
assert.equal(sound.mode, 'effects');
assert.equal(stopCalls, callsBefore + 2, 'layBed called stop() on both source and swell');
for (const n of bedNodes) assert.equal(n.disconnected, true, `bed ${n.kind} disconnected even when stop() threw`);
sound.next(); // effects -> off
assert.equal(sound.mode, 'off');

// 5. closed AudioContext is skipped on both visibilitychange and unlock()
latestCtx.state = 'closed';
const resumesBeforeClosed = resumes.length;
const suspendsBeforeClosed = suspends;
const vis = listeners.get('visibilitychange');
assert.equal(typeof vis, 'function');
globalThis.document.hidden = true;
vis();
globalThis.document.hidden = false;
vis();
sound.next(); // off -> all (calls ensure())
assert.equal(resumes.length, resumesBeforeClosed, 'closed context never calls resume()');
assert.equal(suspends, suspendsBeforeClosed, 'closed context never calls suspend()');
const nodesBeforeClosedPlay = nodes.length;
sound.number(2);
assert.equal(nodes.length, nodesBeforeClosedPlay, 'closed context creates zero nodes even when sound is on');

console.log('Shared sound checks passed: interrupted resume, full node/panner/share disconnect, bed disconnect on throwing stop(), closed-context guards.');
