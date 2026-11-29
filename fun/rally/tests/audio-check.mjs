// Verify Web Audio rally synthesizer graph, parameter finiteness, one-shot transients, and cleanup.
import assert from 'node:assert/strict';

const created = { osc: 0, bufferSrc: 0, waveShaper: 0, convolver: 0, compressor: 0, panner: 0, calls: 0 };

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
  }
  createGain() {
    return { gain: makeParam(1, true), connect() {}, disconnect() {} };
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
    return { buffer: null, loop: false, connect() {}, disconnect() {}, start() {}, stop() {} };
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
console.log('Rally audio DSP graph, transients, reverb, and lifecycle passed.');
