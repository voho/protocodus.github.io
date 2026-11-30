// Verify Web Audio rally synthesizer graph, parameter finiteness, one-shot transients, and cleanup.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const created = { osc: 0, bufferSrc: 0, waveShaper: 0, convolver: 0, compressor: 0, panner: 0, calls: 0, contexts: [], gains: [] };
const loopNodes = [];
let activeSampleNodes = 0;

function makeParam(initial = 0, positiveOnly = false) {
  let val = initial;
  return {
    get value() {
      return val;
    },
    set value(v) {
      assert.ok(Number.isFinite(v), 'AudioParam value must be finite: ' + v);
      val = v;
    },
    setTargetAtTime(v, t, c) {
      assert.ok(Number.isFinite(v) && Number.isFinite(t) && Number.isFinite(c), 'setTargetAtTime finite');
      val = v;
      created.calls++;
    },
    setValueAtTime(v, t) {
      assert.ok(Number.isFinite(v) && Number.isFinite(t), 'setValueAtTime finite');
      val = v;
      created.calls++;
    },
    linearRampToValueAtTime(v, t) {
      assert.ok(Number.isFinite(v) && Number.isFinite(t), 'linearRampToValueAtTime finite');
      val = v;
      created.calls++;
    },
    exponentialRampToValueAtTime(v, t) {
      assert.ok(Number.isFinite(v) && Number.isFinite(t), 'exponentialRampToValueAtTime finite');
      if (positiveOnly) assert.ok(v > 0, 'exponentialRamp target must be > 0: ' + v);
      val = v;
      created.calls++;
    },
  };
}

class MockAudioContext {
  constructor() {
    this.sampleRate = 48000;
    this.currentTime = 0;
    this.state = 'suspended';
    this.destination = { connect() {} };
    created.contexts.push(this);
  }
  createGain() {
    const g = { gain: makeParam(1, true), connect() {}, disconnect() {} };
    created.gains.push(g);
    return g;
  }
  createStereoPanner() {
    created.panner++;
    return { pan: makeParam(0, false), connect() {}, disconnect() {} };
  }
  createBiquadFilter() {
    return {
      type: 'lowpass',
      frequency: makeParam(350, true),
      Q: makeParam(1, false),
      gain: makeParam(0, false),
      connect() {},
      disconnect() {},
    };
  }
  createOscillator() {
    created.osc++;
    return {
      type: 'sine',
      frequency: makeParam(440, true),
      setPeriodicWave() {},
      connect() {},
      disconnect() {},
      start() {},
      stop() {},
    };
  }
  createWaveShaper() {
    created.waveShaper++;
    return { curve: null, oversample: 'none', connect() {}, disconnect() {} };
  }
  createConvolver() {
    created.convolver++;
    return { buffer: null, connect() {}, disconnect() {} };
  }
  createDynamicsCompressor() {
    created.compressor++;
    return {
      threshold: makeParam(-24),
      knee: makeParam(30),
      ratio: makeParam(12),
      attack: makeParam(0.003),
      release: makeParam(0.25),
      connect() {},
      disconnect() {},
    };
  }
  createBuffer(channels, length, sr) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { sampleRate: sr, length, numberOfChannels: channels, getChannelData: (c) => data[c] };
  }
  createBufferSource() {
    created.bufferSrc++;
    const node = {
      buffer: null,
      loop: false,
      loopStart: 0,
      loopEnd: 0,
      playbackRate: makeParam(1, true),
      _started: false,
      _stopped: false,
      connect(destination) { node.destination = destination; },
      disconnect() {},
      start() {
        node._started = true;
        if (node.loop) activeSampleNodes++;
        loopNodes.push(node);
      },
      stop() {
        if (node._started && !node._stopped && node.loop) activeSampleNodes--;
        node._stopped = true;
      },
    };
    return node;
  }
  async decodeAudioData(bytes) {
    assert.ok(bytes && bytes.byteLength > 0, 'decodeAudioData receives non-empty audio bytes');
    return { file: bytes.file, sampleRate: this.sampleRate, length: 44100, duration: 1.0, numberOfChannels: 1, getChannelData: () => new Float32Array(128) };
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

const { createAudio } = await import('../audio.js');
const audio = createAudio();
await audio.resume();

assert.equal(created.waveShaper, 1, 'creates asymmetric manifold waveshaper');
assert.equal(created.convolver, 1, 'creates stereo early-reflections convolver');
assert.equal(created.compressor, 1, 'creates master dynamics compressor');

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

for (const carId of ['subaru', 'lancia', 'audi']) {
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
assert.ok(created.osc > oscBeforeEvents + 4, 'triggers one-shot backfire/landing/shift/bump/beep/chime oscillators');
assert.ok(created.bufferSrc > bufBeforeEvents + 2, 'triggers one-shot exhaust crack and pebble buffer bursts');
assert.ok(created.calls > 80, 'drives continuous DSP parameter updates');

audio.setMuted(true);
audio.setMuted(false);
await audio.suspend();
await audio.dispose();
assert.equal(activeSampleNodes, 0, 'dispose stops all looping noise/sample sources cleanly');

// Verify real sample-bank manifest + multi-RPM crossfade + FX playback + cleanup
const audioDir = path.resolve(import.meta.dirname, '../audio');
const manifest = JSON.parse(fs.readFileSync(path.join(audioDir, 'manifest.json')));
const fetched = new Set();
globalThis.fetch = async (url) => {
  const file = String(url).split('/').pop();
  fetched.add(file);
  const full = path.join(audioDir, file);
  const buf = fs.readFileSync(full);
  return {
    ok: true,
    async json() {
      return JSON.parse(buf.toString('utf8'));
    },
    async arrayBuffer() {
      const bytes = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      bytes.file = file;
      return bytes;
    },
  };
};

const gainsBeforePrep = created.gains.length;
const realAudio = createAudio();
await realAudio.prepare('lancia');
await new Promise((r) => setTimeout(r, 25));
const prepCtx = created.contexts.at(-1);
assert.equal(prepCtx.state, 'suspended', 'prepare keeps AudioContext suspended while map loads');
const prepMaster = created.gains[gainsBeforePrep];
assert.equal(prepMaster.gain.value, 0, 'master gain stays 0 while map loads');
assert.ok(fetched.has('manifest.json') && fetched.has('lancia-mid.mp3'), 'prepare preloads real sample bank silently');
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

for (const carId of ['subaru', 'lancia', 'audi']) {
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
  const bank = manifest.engines[carId];
  st.boost = 1;
  for (const load of [0, 0.5, 1]) {
    st.engineLoad = load;
    for (const rpm of [980, 1650, 2700, 3850, 5200, 7100]) {
      st.rpm = rpm;
      realAudio.update(st, { throttle: load }, mockStage, mockRoute);
      let energy = 0;
      for (const [band, meta] of Object.entries(bank)) {
        const source = loopNodes.findLast(n => !n._stopped && n.buffer?.file === meta.file);
        assert.ok(source, carId + ' starts the decoded ' + band + ' take');
        const weight = source.destination.gain.value;
        energy += weight ** 2;
        if (weight < 0.001) continue;
        assert.ok(Math.abs(source.playbackRate.value * meta.baseRpm - rpm) < 0.01,
          carId + ' keeps overlapping recordings on the same engine order');
        if (load === 0) assert.ok(['low', 'coast', 'overrun'].includes(band));
        if (load === 1) assert.ok(['low', 'pickup', 'mid', 'high'].includes(band));
      }
      assert.ok(Math.abs(energy - 1) < 0.001, carId + ' maintains power through RPM and pedal transitions');
    }
  }
}

assert.ok(fetched.has('manifest.json'), 'loads manifest.json');
assert.ok(fetched.has('subaru-mid.mp3') && fetched.has('lancia-mid.mp3') && fetched.has('audi-mid.mp3'), 'loads real car engine loops');
assert.ok(fetched.has('skid.mp3') && fetched.has('gravel.mp3') && fetched.has('brook.mp3') && fetched.has('pop-0.mp3'), 'loads real FX loops and exhaust pops');
const activeRealLoops = loopNodes.filter((n) => n.loop && n._started && !n._stopped && n.loopEnd > n.loopStart);
assert.ok(activeRealLoops.length >= 6, 'starts looping real engine and FX BufferSource nodes with wrap-safe bounds');
await realAudio.dispose();
assert.equal(activeSampleNodes, 0, 'real sample-bank dispose stops every looping source');
// Switch car before the shared manifest resolves. Both requests must resume
// after it arrives, even when one optional recording fails to download.
const serveFile = globalThis.fetch;
let releaseManifest;
const pendingManifest = new Promise(resolve => { releaseManifest = resolve; });
globalThis.fetch = async url => {
  if (String(url).endsWith('manifest.json')) await pendingManifest;
  if (String(url).endsWith('audi-pickup.mp3')) return { ok: false };
  return serveFile(url);
};
const switching = createAudio();
await switching.prepare('subaru');
await switching.resume();
const quattro = { carId: 'audi', gear: 2, rpm: 4300, engineLoad: 1 };
switching.update(quattro, {}, mockStage, mockRoute);
releaseManifest();
await new Promise(resolve => setImmediate(resolve));
switching.update(quattro, {}, mockStage, mockRoute);
assert.ok(loopNodes.some(n => !n._stopped && n.buffer?.file === 'audi-mid.mp3' && n.destination.gain.value > 0.9),
  'the selected car plays its recorded bank after a concurrent preload and partial download');
await switching.dispose();
assert.equal(activeSampleNodes, 0);
delete globalThis.fetch;

console.log('Rally audio DSP graph, real multi-RPM sample bank, transients, reverb, and lifecycle passed.');
