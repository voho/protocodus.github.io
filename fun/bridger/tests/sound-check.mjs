// Run with node fun/bridger/tests/sound-check.mjs.
import assert from 'node:assert/strict';

const nodes = [];
const resumes = [];
let forceStopThrow = false;

function makeParam() {
  return {
    value: 0,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
    setTargetAtTime() {},
  };
}
function makeNode(kind, extra = {}) {
  const n = {
    kind,
    connected: false,
    disconnected: false,
    onended: null,
    connect(dest) {
      n.connected = true;
      return dest;
    },
    disconnect() {
      n.disconnected = true;
    },
    ...extra,
  };
  nodes.push(n);
  return n;
}

class MockAudioContext {
  constructor() {
    this.sampleRate = 48000;
    this.currentTime = 0;
    this.state = 'interrupted';
    this.destination = {};
  }
  async resume() {
    resumes.push(this.state);
    this.state = 'running';
  }
  createGain() {
    return makeNode('gain', { gain: makeParam() });
  }
  createDynamicsCompressor() {
    return makeNode('compressor', { threshold: makeParam(), knee: makeParam(), ratio: makeParam() });
  }
  createDelay() {
    return makeNode('delay', { delayTime: makeParam() });
  }
  createBiquadFilter() {
    return makeNode('filter', { type: 'lowpass', frequency: makeParam(), Q: makeParam() });
  }
  createStereoPanner() {
    return makeNode('panner', { pan: makeParam() });
  }
  createBuffer(channels, length, sr) {
    const ch = new Float32Array(length);
    return { channels, length, sampleRate: sr, getChannelData: () => ch };
  }
  createOscillator() {
    return makeNode('osc', {
      type: 'sine',
      frequency: makeParam(),
      start() {},
      stop() {
        if (forceStopThrow) throw new Error('InvalidStateError');
      },
    });
  }
  createBufferSource() {
    return makeNode('src', {
      buffer: null,
      loop: false,
      playbackRate: makeParam(),
      start() {},
      stop() {
        if (forceStopThrow) throw new Error('InvalidStateError');
      },
    });
  }
  async decodeAudioData() {
    throw new Error('offline');
  }
}

globalThis.window = { AudioContext: MockAudioContext };
globalThis.localStorage = { getItem: () => 'on', setItem() {} };
globalThis.fetch = async () => ({ ok: false });
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } });

const { createSound } = await import('../js/sound.js');
const sound = createSound();

// 1. unlock() resumes from iOS Safari 'interrupted' state
sound.unlock();
assert.deepEqual(resumes, ['interrupted'], 'unlock resumes interrupted AudioContext');

// 2. preload prepares noiseBuffer
await sound.preload();

// 3. horn('train') and horn('bike') disconnect all transient nodes including StereoPanner
for (const kind of ['train', 'bike', 'car']) {
  const before = nodes.length;
  sound.horn(kind, 0.25);
  const created = nodes.slice(before);
  const panners = created.filter((n) => n.kind === 'panner');
  assert.equal(panners.length, 1, `${kind} horn allocates one StereoPanner`);
  const sources = created.filter((n) => n.onended);
  for (let i = 0; i < sources.length; i++) {
    sources[i].onended();
    if (i < sources.length - 1) assert.equal(panners[0].disconnected, false, `${kind} horn keeps panner connected until last source ends`);
  }
  for (const n of created) {
    assert.equal(n.disconnected, true, `${kind} horn disconnected ${n.kind}`);
  }
}

// 4. stopEngine() / stopAir() survive throwing source.stop()
const engineStart = nodes.length;
sound.engine(true, {
  id: 'car',
  state: 'driving',
  speed: 6,
  axles: [{ x: 2, y: 0, beam: -1, load: 1 }, { x: 0, y: 0, beam: -1, load: 1 }],
});
const engineNodes = nodes.slice(engineStart);
const loopingStart = nodes.length;
sound.weather(true, 0.4, 0, 0);
const airNodes = nodes.slice(loopingStart);
forceStopThrow = true;
let thrownCount = 0;
for (const n of nodes) {
  const origStop = n.stop?.bind(n);
  if (origStop) n.stop = (...args) => {
    try { return origStop(...args); }
    catch (err) { thrownCount++; throw err; }
  };
}
sound.toggle(); // disables sound -> calls stopEngine() and stopAir()
assert.ok(thrownCount >= 5, `expected engine+air stop() calls to throw (got ${thrownCount})`);
assert.ok(engineNodes.length >= 8, `expected engine nodes created (got ${engineNodes.length})`);
for (const n of engineNodes) assert.equal(n.disconnected, true, `engine ${n.kind} disconnected on stop throw`);
for (const n of airNodes) assert.equal(n.disconnected, true, `air ${n.kind} disconnected on stop throw`);
assert.equal(sound.enabled, false, 'toggle cleanly disables even when stop() throws');

console.log('Bridger sound checks passed: interrupted resume, node disconnect on horn/tone/noise, throwing stop().');
