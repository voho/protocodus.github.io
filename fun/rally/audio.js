// A single oscillator cycle spans two crank revolutions. Each pulse is an
// exhaust event. Unequal header lengths give the boxer its offbeat rumble.
const ENGINES = {
  subaru: {
    phase: [0, 0.19, 0.50, 0.69],
    level: [1, 0.82, 0.97, 0.79],
    intake: 360,
    resFreq: 185,
    whine: 0.026,
    surgeHz: 11.5,
    subLevel: 0.24,
    valveMult: 2.0,
    valveGain: 0.055,
    raspFreq: 860,
  },
  lancia: {
    phase: [0, 0.25, 0.50, 0.75],
    level: [1, 0.89, 0.96, 0.86],
    intake: 460,
    resFreq: 245,
    whine: 0.032,
    surgeHz: 16.0,
    subLevel: 0.19,
    valveMult: 3.0,
    valveGain: 0.075,
    raspFreq: 1180,
  },
  audi: {
    phase: [0, 0.20, 0.40, 0.60, 0.80],
    level: [1, 0.92, 0.84, 0.94, 0.87],
    intake: 420,
    resFreq: 215,
    whine: 0.042,
    surgeHz: 14.5,
    subLevel: 0.28,
    valveMult: 2.5,
    valveGain: 0.088,
    raspFreq: 980,
  },
};

const DRIVE_BANDS = ['low', 'pickup', 'mid', 'high'];
const COAST_BANDS = ['low', 'coast', 'overrun'];
const ENGINE_BANDS = [...DRIVE_BANDS, 'coast', 'overrun'];

// Only adjacent takes overlap. Centre each fade between their native pitches
// in octaves so neither note hangs at an artificial playback-rate limit.
function blendRpmBands(meta, bands, rpm, amount, weights) {
  for (let i = 1; i < bands.length; i++) {
    const low = bands[i - 1], high = bands[i];
    const interval = Math.log2(meta[high].baseRpm / meta[low].baseRpm);
    const position = Math.log2(rpm / meta[low].baseRpm) / interval;
    if (position >= 0.70) continue;
    const angle = Math.max(0, (position - 0.30) / 0.40) * Math.PI / 2;
    weights[low] += amount * Math.cos(angle);
    weights[high] += amount * Math.sin(angle);
    return;
  }
  weights[bands[bands.length - 1]] += amount;
}

function exhaustWave(ctx, engine, inlet) {
  const real = new Float32Array(81),
    imag = new Float32Array(81);
  for (let n = 1; n < real.length; n++) {
    const envelope = 1 / (1 + (n / (inlet ? 8 : 18)) ** 1.6);
    for (let i = 0; i < engine.phase.length; i++) {
      const phase = 2 * Math.PI * n * (engine.phase[i] + (inlet ? i * 0.007 : 0));
      real[n] += engine.level[i] * envelope * Math.cos(phase);
      imag[n] += engine.level[i] * envelope * Math.sin(phase);
    }
  }
  return ctx.createPeriodicWave(real, imag);
}

function makeManifoldCurve() {
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * 2.2 + 0.16 * x * x);
  }
  return curve;
}

function makeEarlyReflectionsBuffer(ctx) {
  const sr = ctx.sampleRate || 48000;
  const len = Math.max(256, Math.floor(sr * 0.36));
  const buf = ctx.createBuffer(2, len, sr);
  const left = buf.getChannelData(0);
  const right = buf.getChannelData(1);
  let seed = 7391823;
  const rand = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const decay = Math.exp(-t * 10.5) * Math.min(1, t / 0.006);
    left[i] = rand() * decay * 0.24;
    right[i] = rand() * decay * 0.24;
  }
  // Discrete stereo canyon / stone courtyard reflection taps
  const taps = [
    [0.019, 0.55, 0.36],
    [0.037, 0.31, 0.52],
    [0.061, 0.42, 0.28],
    [0.093, 0.22, 0.34],
    [0.134, 0.24, 0.18],
  ];
  for (const [sec, lAmp, rAmp] of taps) {
    const idx = Math.floor(sec * sr);
    if (idx < len) {
      left[idx] += lAmp;
      right[idx] += rAmp;
    }
  }
  return buf;
}

function buildGraph(ctx) {
  const oscillators = [],
    buffers = [];
  function gain(destination, initial) {
    const node = ctx.createGain();
    node.gain.value = initial;
    node.connect(destination);
    return node;
  }
  function filter(destination, type, cutoff, q, gainVal = 0) {
    const node = ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = cutoff;
    node.Q.value = q;
    if (node.gain) node.gain.value = gainVal;
    node.connect(destination);
    return node;
  }
  function oscillator(destination, frequency, type) {
    const node = ctx.createOscillator();
    node.type = type;
    node.frequency.value = frequency;
    node.connect(destination);
    oscillators.push(node);
    return node;
  }

  const master = gain(ctx.destination, 0);
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -12;
  compressor.knee.value = 12;
  compressor.ratio.value = 3.2;
  compressor.attack.value = 0.004;
  compressor.release.value = 0.14;
  compressor.connect(master);

  // Environmental stereo early-reflections reverb
  const reverb = ctx.createConvolver();
  reverb.buffer = makeEarlyReflectionsBuffer(ctx);
  reverb.connect(compressor);
  const reverbFilter = filter(reverb, 'lowpass', 3600, 0.6);
  const reverbSend = gain(reverbFilter, 0.08);

  // Layer 1: Exhaust through asymmetric manifold waveshaper + resonant chest + cabinet roll-off
  const exhaustGain = gain(compressor, 0);
  exhaustGain.connect(reverbSend);
  const exhaustCabinet = filter(exhaustGain, 'lowpass', 2900, 0.65);
  const exhaustRes = filter(exhaustCabinet, 'peaking', 245, 1.4, 4.0);
  const exhaustShaper = ctx.createWaveShaper();
  exhaustShaper.curve = makeManifoldCurve();
  exhaustShaper.oversample = '2x';
  exhaustShaper.connect(exhaustRes);
  const exhaustDrive = gain(exhaustShaper, 0.9);
  const exhaustFilter = filter(exhaustDrive, 'lowpass', 1400, 0.70);
  const exhaust = oscillator(exhaustFilter, 8.17, 'sine');

  // Layer 1b: Real recorded multi-RPM engine bus (crossfades over synth when decoded)
  const realEngineGain = gain(compressor, 0);
  realEngineGain.connect(reverbSend);
  const realEngineRes = filter(realEngineGain, 'peaking', 215, 1.2, 2.5);
  const realEngineFilter = filter(realEngineRes, 'lowpass', 2800, 0.72);
  const bandGains = Object.fromEntries(ENGINE_BANDS.map(band => [band, gain(realEngineFilter, 0)]));

  // Layer 2: Intake induction roar
  const intakeGain = gain(compressor, 0);
  const intakeFilter = filter(intakeGain, 'bandpass', 560, 0.82);
  const intake = oscillator(intakeFilter, 8.17, 'sine');

  // Layer 3: Sub-harmonic crank rumble / overrun burble
  const subGain = gain(compressor, 0);
  const subFilter = filter(subGain, 'lowpass', 155, 0.7);
  const subOsc = oscillator(subFilter, 4.085, 'triangle');

  // Layer 3b: Valvetrain & upper-harmonic mechanical rasp
  const valveGain = gain(compressor, 0);
  const valveFilter = filter(valveGain, 'bandpass', 900, 2.2);
  const valveOsc = oscillator(valveFilter, 16.34, 'sawtooth');

  // Layer 4: Straight-cut dogbox transmission whine
  const gearboxGain = gain(compressor, 0);
  gearboxGain.connect(reverbSend);
  const gearboxFilter = filter(gearboxGain, 'bandpass', 420, 4.2);
  const gearboxOsc = oscillator(gearboxFilter, 420, 'sawtooth');

  function makePanner(dest, initial = 0) {
    if (typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = initial;
      p.connect(dest);
      return p;
    }
    return dest;
  }

  // Long seeded noise loop feeding turbo, tyres, spray, gravel, brook, impacts, brakes & ambience
  const sr = ctx.sampleRate || 48000;
  const noise = ctx.createBuffer(1, Math.floor(sr * 2.77), sr);
  const samples = noise.getChannelData(0);
  let seed = 31873193;
  for (let i = 0; i < samples.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    samples[i] = seed / 2147483648 - 1;
  }
  const noiseSource = ctx.createBufferSource();
  noiseSource.buffer = noise;
  noiseSource.loop = true;
  buffers.push(noiseSource);

  function noiseBand(type, cutoff, q, dest = compressor) {
    const amount = gain(dest, 0);
    const tone = filter(amount, type, cutoff, q);
    noiseSource.connect(tone);
    return { amount, tone };
  }

  const brookPanner = makePanner(compressor, 0.25);
  const passByPanner = makePanner(compressor, 0);
  const gravel = noiseBand('bandpass', 670, 0.8);
  const wetSpray = noiseBand('bandpass', 3200, 0.85);
  const brook = noiseBand('bandpass', 740, 0.75, brookPanner);
  const wind = noiseBand('lowpass', 450, 0.4);
  const passBy = noiseBand('bandpass', 380, 0.9, passByPanner);
  const ambience = noiseBand('lowpass', 620, 0.5);
  const brakeSqueal = noiseBand('bandpass', 3650, 14.0);
  const turbo = noiseBand('bandpass', 2100, 2.6);
  const thud = noiseBand('lowpass', 185, 1.0);
  const crunch = noiseBand('bandpass', 520, 1.2);

  // Dual-formant filtered noise tyre screech (replaces tonal triangle oscillator)
  const skidGain = gain(compressor, 0);
  skidGain.connect(reverbSend);
  const skidLo = filter(skidGain, 'bandpass', 720, 7.5);
  const skidHi = filter(skidGain, 'bandpass', 1480, 9.5);
  noiseSource.connect(skidLo);
  noiseSource.connect(skidHi);

  // Real recorded FX buses (skid, gravel, brook)
  const realSkidGain = gain(compressor, 0);
  realSkidGain.connect(reverbSend);
  const realSkidFilter = filter(realSkidGain, 'bandpass', 1100, 1.1);
  const realGravelPanner = makePanner(compressor, 0);
  const realGravelGain = gain(realGravelPanner, 0);
  const realGravelFilter = filter(realGravelGain, 'lowpass', 2400, 0.7);
  const realBrookGain = gain(brookPanner, 0);

  const turboGain = gain(compressor, 0);
  const turboTone = oscillator(turboGain, 1200, 'sine');

  const waves = {};
  for (const [id, engine] of Object.entries(ENGINES)) {
    waves[id] = [exhaustWave(ctx, engine, false), exhaustWave(ctx, engine, true)];
  }
  exhaust.setPeriodicWave(waves.subaru[0]);
  intake.setPeriodicWave(waves.subaru[1]);
  for (const node of [...oscillators, ...buffers]) node.start();

  return {
    master,
    compressor,
    reverbSend,
    realEngineGain,
    realEngineRes,
    realEngineFilter,
    bandGains,
    realSkidGain,
    realSkidFilter,
    realGravelGain,
    realGravelFilter,
    realGravelPanner,
    realBrookGain,
    exhaustGain,
    exhaustDrive,
    exhaustFilter,
    exhaustRes,
    exhaust,
    intakeGain,
    intakeFilter,
    intake,
    subGain,
    subOsc,
    valveGain,
    valveFilter,
    valveOsc,
    gearboxGain,
    gearboxFilter,
    gearboxOsc,
    gravel,
    wetSpray,
    brook,
    brookPanner,
    wind,
    passBy,
    passByPanner,
    ambience,
    brakeSqueal,
    turbo,
    thud,
    crunch,
    skidGain,
    skidLo,
    skidHi,
    turboGain,
    turboTone,
    noiseBuffer: noise,
    waves,
    sources: [...oscillators, ...buffers],
  };
}

export function createAudio() {
  let ctx, graph, connecting;
  let wantsSound = false,
    useSilentSink = true;
  let muted = false,
    disposed = false,
    carId,
    selectedCar = 'subaru',
    lastGear,
    previousLoad = 0,
    release = 0,
    lastUpdate = 0,
    prevBackfire = 0,
    prevLanding = 0,
    prevBump = 0,
    lastBackfireAt = -1,
    lastPebbleAt = -1,
    lastLandingAt = -1,
    lastBumpAt = -1,
    lastOverrunAt = -1,
    rngSeed = 48271;

  const nextRand = () => {
    rngSeed = (Math.imul(rngSeed, 1664525) + 1013904223) >>> 0;
    return rngSeed / 4294967296;
  };

  let manifest = null,
    manifestRequest = null,
    bankAbort = null;
  const decodedBuffers = new Map();
  const pendingFiles = new Set();
  const activeCarLoops = { bands: {}, drive: [], coast: [] };
  const weights = Object.fromEntries(ENGINE_BANDS.map(band => [band, 0]));
  const activeFxLoops = { skid: null, gravel: null, brook: null };

  function stopSourceNode(src) {
    if (!src) return;
    try {
      src.stop();
    } catch {}
    try {
      src.disconnect();
    } catch {}
  }

  function stopCarLoops() {
    for (const k of ENGINE_BANDS) {
      stopSourceNode(activeCarLoops.bands[k]);
      activeCarLoops.bands[k] = null;
    }
    activeCarLoops.drive = [];
    activeCarLoops.coast = [];
  }

  function stopAllSampleLoops() {
    stopCarLoops();
    for (const k of ['skid', 'gravel', 'brook']) {
      stopSourceNode(activeFxLoops[k]);
      activeFxLoops[k] = null;
    }
  }

  function startLoopNode(meta, buffer, dest) {
    if (!ctx || disposed || !buffer) return null;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const loopStart = Number.isFinite(meta?.loopStart) ? meta.loopStart : 0;
    const loopEnd = Number.isFinite(meta?.loopEnd) ? meta.loopEnd : buffer.duration || 1;
    src.loopStart = loopStart;
    src.loopEnd = Math.max(loopStart + 0.05, loopEnd);
    src.connect(dest);
    src.start(0, loopStart);
    return src;
  }

  async function fetchDecodeAudio(file) {
    if (!ctx || disposed || decodedBuffers.has(file) || pendingFiles.has(file)) return;
    if (typeof fetch !== 'function' || typeof ctx.decodeAudioData !== 'function') return;
    pendingFiles.add(file);
    const localCtx = ctx;
    try {
      const url = new URL('./audio/' + file, import.meta.url).href;
      const res = await fetch(url, bankAbort ? { signal: bankAbort.signal } : undefined);
      if (!res.ok) return;
      const bytes = await res.arrayBuffer();
      if (disposed || ctx !== localCtx || localCtx.state === 'closed') return;
      const buf = await localCtx.decodeAudioData(bytes);
      if (!disposed && ctx === localCtx && buf) decodedBuffers.set(file, buf);
    } catch {
      // Offline / sandboxed environment: synth layer remains active seamlessly.
    } finally {
      pendingFiles.delete(file);
    }
  }

  async function loadAudioBank(requestedCar = 'subaru') {
    if (!ctx || disposed || typeof fetch !== 'function' || typeof ctx.decodeAudioData !== 'function') return;
    bankAbort ??= typeof AbortController === 'function' ? new AbortController() : null;
    if (!manifest) {
      // prepare, resume and the first driving frame may all request different
      // cars while this fetch is pending. Each must finish loading its own bank.
      manifestRequest ??= fetch(new URL('./audio/manifest.json', import.meta.url), {
        signal: bankAbort?.signal,
      }).then(res => res.ok ? res.json() : null).catch(() => null).finally(() => { manifestRequest = null; });
      manifest = await manifestRequest;
    }
    if (!manifest || disposed) return;
    const jobs = [];
    const carBands = manifest.engines?.[requestedCar];
    if (carBands) {
      for (const band of ENGINE_BANDS) {
        if (carBands[band]?.file) jobs.push(fetchDecodeAudio(carBands[band].file));
      }
    }
    const fx = manifest.fx || {};
    for (const key of ['skid', 'gravel', 'brook']) {
      if (fx[key]?.file) jobs.push(fetchDecodeAudio(fx[key].file));
    }
    for (const pop of fx.pops || []) {
      if (pop?.file) jobs.push(fetchDecodeAudio(pop.file));
    }
    if (jobs.length) await Promise.allSettled(jobs);
  }

  function ease(param, value, seconds = 0.055) {
    if (!Number.isFinite(value) || !Number.isFinite(seconds)) return;
    param.setTargetAtTime(value, ctx.currentTime, seconds);
  }

  function fireRecordedPop(amp, rateMin = 0.84, rateSpan = 0.34, dur = 0.24) {
    const pops = manifest?.fx?.pops;
    if (!pops?.length) return false;
    const pick = pops[Math.floor(nextRand() * pops.length) % pops.length];
    const buf = pick?.file ? decodedBuffers.get(pick.file) : null;
    if (!buf) return false;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    if (src.playbackRate) src.playbackRate.value = rateMin + nextRand() * rateSpan;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(amp, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0006, now + dur);
    src.connect(g);
    g.connect(graph.compressor);
    g.connect(graph.reverbSend);
    src.onended = () => {
      src.disconnect();
      g.disconnect();
    };
    src.start(now);
    return true;
  }

  function fireBackfire(intensity) {
    const now = ctx.currentTime;
    const amp = Math.min(1, Math.max(0.2, intensity));

    // Sub-thump punch
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.09);
    oscGain.gain.setValueAtTime(0.001, now);
    oscGain.gain.linearRampToValueAtTime(0.24 * amp, now + 0.005);
    oscGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.095);
    osc.connect(oscGain);
    oscGain.connect(graph.compressor);
    oscGain.connect(graph.reverbSend);
    osc.onended = () => {
      osc.disconnect();
      oscGain.disconnect();
    };
    osc.start(now);
    osc.stop(now + 0.105);

    if (fireRecordedPop(0.36 * amp, 0.88, 0.28, 0.22)) return;

    // Fallback synth exhaust crack when recorded pops are still loading/offline
    const crack = ctx.createBufferSource();
    crack.buffer = graph.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 680 + amp * 260;
    bp.Q.value = 1.5;
    const crackGain = ctx.createGain();
    crackGain.gain.setValueAtTime(0.001, now);
    crackGain.gain.linearRampToValueAtTime(0.34 * amp, now + 0.004);
    crackGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.11);
    crack.connect(bp);
    bp.connect(crackGain);
    crackGain.connect(graph.compressor);
    crackGain.connect(graph.reverbSend);
    crack.onended = () => {
      crack.disconnect();
      bp.disconnect();
      crackGain.disconnect();
    };
    crack.start(now, nextRand() * 1.5, 0.12);

    // Optional trailing overrun crackles
    if (amp > 0.65) {
      for (const delay of [0.065, 0.14]) {
        const t = now + delay;
        const pop = ctx.createBufferSource();
        pop.buffer = graph.noiseBuffer;
        const popFilter = ctx.createBiquadFilter();
        popFilter.type = 'bandpass';
        popFilter.frequency.value = 1250 + nextRand() * 450;
        popFilter.Q.value = 2.0;
        const popGain = ctx.createGain();
        popGain.gain.setValueAtTime(0.0008, t);
        popGain.gain.linearRampToValueAtTime(0.14 * amp, t + 0.003);
        popGain.gain.exponentialRampToValueAtTime(0.0005, t + 0.055);
        pop.connect(popFilter);
        popFilter.connect(popGain);
        popGain.connect(graph.compressor);
        popGain.connect(graph.reverbSend);
        pop.onended = () => {
          pop.disconnect();
          popFilter.disconnect();
          popGain.disconnect();
        };
        pop.start(t, nextRand() * 1.5, 0.065);
      }
    }
  }

  function firePebble(intensity, panPos = 0) {
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = graph.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2400 + nextRand() * 2200;
    bp.Q.value = 11;
    const g = ctx.createGain();
    const peak = 0.035 + Math.min(1, intensity) * 0.06;
    g.gain.setValueAtTime(0.0005, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0004, now + 0.018);
    let panner = null;
    src.connect(bp);
    bp.connect(g);
    if (typeof ctx.createStereoPanner === 'function') {
      panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, panPos));
      g.connect(panner);
      panner.connect(graph.compressor);
    } else {
      g.connect(graph.compressor);
    }
    src.onended = () => {
      src.disconnect();
      bp.disconnect();
      g.disconnect();
      panner?.disconnect();
    };
    src.start(now, nextRand() * 1.8, 0.024);
  }

  function fireShiftClunk(upshift) {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(upshift ? 310 : 250, now);
    osc.frequency.exponentialRampToValueAtTime(88, now + 0.042);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.095, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.048);
    osc.connect(g);
    g.connect(graph.compressor);
    osc.onended = () => {
      osc.disconnect();
      g.disconnect();
    };
    osc.start(now);
    osc.stop(now + 0.055);
  }

  function fireOverrunPop() {
    if (fireRecordedPop(0.11, 0.78, 0.36, 0.16)) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = graph.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 390 + nextRand() * 340;
    bp.Q.value = 1.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0006, now);
    g.gain.linearRampToValueAtTime(0.085, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.068);
    src.connect(bp);
    bp.connect(g);
    g.connect(graph.compressor);
    g.connect(graph.reverbSend);
    src.onended = () => {
      src.disconnect();
      bp.disconnect();
      g.disconnect();
    };
    src.start(now, nextRand() * 1.6, 0.075);
  }

  function fireBump(intensity) {
    const now = ctx.currentTime;
    const amp = Math.min(1, Math.max(0.15, intensity));
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(84, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.065);
    g.gain.setValueAtTime(0.0008, now);
    g.gain.linearRampToValueAtTime(0.12 * amp, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0004, now + 0.072);
    osc.connect(g);
    g.connect(graph.compressor);
    osc.onended = () => {
      osc.disconnect();
      g.disconnect();
    };
    osc.start(now);
    osc.stop(now + 0.08);
  }

  function fireLanding(intensity) {
    const now = ctx.currentTime;
    const amp = Math.min(1, Math.max(0.2, intensity));
    const osc = ctx.createOscillator();
    const og = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(44, now + 0.105);
    og.gain.setValueAtTime(0.001, now);
    og.gain.linearRampToValueAtTime(0.28 * amp, now + 0.006);
    og.gain.exponentialRampToValueAtTime(0.0006, now + 0.11);
    osc.connect(og);
    og.connect(graph.compressor);
    osc.onended = () => {
      osc.disconnect();
      og.disconnect();
    };
    osc.start(now);
    osc.stop(now + 0.12);

    const src = ctx.createBufferSource();
    src.buffer = graph.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 260;
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.001, now);
    sg.gain.linearRampToValueAtTime(0.18 * amp, now + 0.005);
    sg.gain.exponentialRampToValueAtTime(0.0006, now + 0.09);
    src.connect(lp);
    lp.connect(sg);
    sg.connect(graph.compressor);
    src.onended = () => {
      src.disconnect();
      lp.disconnect();
      sg.disconnect();
    };
    src.start(now, nextRand() * 1.5, 0.10);
  }

  function playTone(freq, startOffset, dur, gainPeak = 0.085, type = 'triangle') {
    if (!graph || !ctx || ctx.state !== 'running' || muted) return;
    if (!Number.isFinite(freq) || freq <= 0) return;
    const t = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0005, t);
    g.gain.linearRampToValueAtTime(gainPeak, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0004, t + dur);
    osc.connect(g);
    g.connect(graph.compressor);
    osc.onended = () => {
      osc.disconnect();
      g.disconnect();
    };
    osc.start(t);
    osc.stop(t + dur + 0.01);
  }

  function openGraph(Context) {
    let context;
    if (useSilentSink && 'sinkId' in Context.prototype && typeof Context.prototype.setSinkId === 'function') {
      try {
        // Open the actual output device asynchronously after browser activation.
        // An explicit sample rate also avoids a synchronous device-rate query.
        context = new Context({ sampleRate: 48000, sinkId: { type: 'none' } });
      } catch {
        useSilentSink = false;
      }
    }
    context ??= new Context();
    try {
      graph = buildGraph(context);
      ctx = context;
    } catch (error) {
      context.close().catch(() => {});
      throw error;
    }
  }

  function closeGraph() {
    if (!ctx) return;
    bankAbort?.abort();
    bankAbort = null;
    stopAllSampleLoops();
    decodedBuffers.clear();
    pendingFiles.clear();
    graph.master.disconnect();
    for (const source of graph.sources) source.stop();
    graph = null;
    carId = undefined;
    lastUpdate = previousLoad = release = prevBackfire = prevLanding = prevBump = 0;
    lastBackfireAt = lastPebbleAt = lastLandingAt = lastBumpAt = lastOverrunAt = -1;
    const closing = ctx.close();
    ctx = null;
    return closing;
  }

  async function connectDefault(context, Context) {
    try {
      await context.setSinkId('');
    } catch {
      // An embedded browser can expose sink selection yet deny it by policy.
      // Its ordinary context still plays through the user's default output.
      if (disposed || ctx !== context) return;
      useSilentSink = false;
      closeGraph()?.catch(() => {});
      if (wantsSound && !muted) openGraph(Context);
      return;
    }
    if (ctx === context && !disposed && (!wantsSound || muted)) await context.suspend();
  }

  function ensureContext() {
    if (disposed || ctx) return;
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Context) return;
    openGraph(Context);
    if (ctx.sinkId?.type === 'none') {
      ctx.resume().catch(() => {});
      connecting = connectDefault(ctx, Context).finally(() => {
        connecting = undefined;
      });
    }
  }

  async function prepare(requestedCar = 'subaru') {
    if (disposed || wantsSound || muted) return;
    ensureContext();
    if (!ctx || disposed) return;
    const localCtx = ctx;
    graph.master.gain.value = 0;
    selectedCar = requestedCar || 'subaru';
    loadAudioBank(selectedCar).catch(() => {});
    if (localCtx.state === 'running') await localCtx.suspend().catch(() => {});
    if (connecting) await connecting;
    if (!wantsSound && !disposed && ctx === localCtx) {
      if (localCtx.state === 'running') await localCtx.suspend().catch(() => {});
    }
  }

  async function resume() {
    if (disposed) return;
    wantsSound = true;
    if (muted) return;
    ensureContext();
    if (connecting) await connecting;
    if (!wantsSound || muted || disposed || !ctx) return;
    ease(graph.master.gain, 0.68, 0.035);
    loadAudioBank(selectedCar).catch(() => {});
    return ctx.resume();
  }

  return {
    prepare,
    resume,
    unlockOnInput() {
      // A browser that blocked playback at launch can resume directly inside
      // the next driving gesture. Paused and muted sessions stay silent.
      if (wantsSound && !muted && (ctx?.state === 'suspended' || ctx?.state === 'interrupted'))
        ctx.resume().catch(() => {});
    },
    setMuted(value) {
      muted = !!value;
      if (graph) ease(graph.master.gain, muted || !wantsSound ? 0 : 0.68, 0.025);
      if (!muted && wantsSound) resume().catch(() => {});
    },
    suspend() {
      wantsSound = false;
      if (graph && ctx && ctx.state !== 'closed') ease(graph.master.gain, 0, 0.015);
      return ctx && ctx.state !== 'closed' ? ctx.suspend() : Promise.resolve();
    },
    countdownBeep(isGo) {
      playTone(isGo ? 1320 : 880, 0, isGo ? 0.24 : 0.11, isGo ? 0.11 : 0.08, 'triangle');
    },
    paceNoteCue(severity) {
      if (severity === 'Hairpin') {
        playTone(1180, 0, 0.045, 0.055, 'sine');
        playTone(1180, 0.075, 0.045, 0.055, 'sine');
      } else if (severity === 'Tight') {
        playTone(980, 0, 0.05, 0.048, 'sine');
      }
    },
    splitChime(isFinish) {
      if (isFinish) {
        playTone(1046.5, 0, 0.12, 0.075, 'sine');
        playTone(1318.5, 0.08, 0.12, 0.08, 'sine');
        playTone(1568.0, 0.16, 0.24, 0.09, 'sine');
      } else {
        playTone(1046.5, 0, 0.09, 0.065, 'sine');
        playTone(1318.5, 0.07, 0.14, 0.075, 'sine');
      }
    },
    update(state, input, stage, route) {
      if (!graph || !wantsSound || ctx.state !== 'running') return;
      const now = ctx.currentTime;
      const dt = Math.min(0.12, Math.max(0, now - lastUpdate));
      lastUpdate = now;
      const id = ENGINES[state.carId] ? state.carId : 'subaru';
      const engine = ENGINES[id];
      if (id !== carId) {
        selectedCar = carId = id;
        stopCarLoops();
        graph.exhaust.setPeriodicWave(graph.waves[id][0]);
        graph.intake.setPeriodicWave(graph.waves[id][1]);
        ease(graph.exhaustRes.frequency, engine.resFreq, 0.02);
        ease(graph.realEngineRes.frequency, engine.resFreq, 0.02);
        loadAudioBank(id).catch(() => {});
        lastGear = state.gear;
        previousLoad = 0;
        release = 0;
        prevBackfire = 0;
        prevLanding = 0;
        prevBump = 0;
      } else if (!manifest && !manifestRequest) {
        loadAudioBank(id).catch(() => {});
      }

      const load = state.engineLoad ?? (input?.throttle || 0);
      const rpm = Math.max(400, Number.isFinite(state.rpm) ? state.rpm : 980);
      const speed = Math.abs(state.speed || 0);
      const gear = state.gear ?? 1;
      const surface = state.surface || stage?.surface?.toLowerCase() || 'asphalt';
      const offRoad = state.offRoad || 0;
      const wetness = state.wetness || 0;
      const grit = Math.max(offRoad, surface === 'gravel' ? 0.95 : surface === 'broken tarmac' ? 0.38 : 0.10);
      const boost = state.boost ?? Math.min(1, Math.max(0, (rpm - 1900) / 3700));
      const rolling = Math.min(1, speed / 28);
      const slip = state.slip || 0;
      const flutter = Math.sin(now * 15.7) * 0.0015 + Math.sin(now * 8.1) * 0.002;
      const frequency = Math.max(4, (rpm / 120) * (1 + flutter));

      const redline = state.setup?.redline ?? 7000;
      const limiter = rpm >= redline * 0.965 && load > 0.1
        ? (Math.sin(now * 22 * Math.PI * 2) > -0.15 ? 1 : 0.18)
        : 1;

      // Activate & modulate real multi-RPM sample engine bank when loaded
      const carMeta = manifest?.engines?.[id];
      let addedBand = false;
      for (const band of ENGINE_BANDS) {
        const meta = carMeta?.[band];
        const buffer = meta && decodedBuffers.get(meta.file);
        if (buffer && !activeCarLoops.bands[band]) {
          activeCarLoops.bands[band] = startLoopNode(meta, buffer, graph.bandGains[band]);
          addedBand = true;
        }
      }
      if (addedBand) {
        const available = band => Boolean(activeCarLoops.bands[band]);
        activeCarLoops.drive = DRIVE_BANDS.filter(available);
        activeCarLoops.coast = COAST_BANDS.filter(available);
      }
      const driveBands = activeCarLoops.drive;
      const coastBands = activeCarLoops.coast.length > 1 ? activeCarLoops.coast : driveBands;
      const hasRealEngine = driveBands.length > 0;
      if (hasRealEngine) {
        const power = Math.min(1, Math.max(0, load * (0.85 + 0.25 * boost)));
        for (const k of ENGINE_BANDS) weights[k] = 0;
        blendRpmBands(carMeta, coastBands, rpm, 1 - power, weights);
        blendRpmBands(carMeta, driveBands, rpm, power, weights);
        // Normalise after adding the shared idle take so it stays the same
        // level on either pedal, including at the centre of a crossfade.
        let sumSquares = 0;
        for (const k of ENGINE_BANDS) sumSquares += weights[k] ** 2;
        const norm = 1 / Math.sqrt(sumSquares);
        for (const k of ENGINE_BANDS) {
          const source = activeCarLoops.bands[k];
          if (!source) continue;
          ease(source.playbackRate, rpm / carMeta[k].baseRpm, 0.018);
          ease(graph.bandGains[k].gain, weights[k] * norm, 0.032);
        }
        const shiftCut = state.shiftTimer > 0 ? 0.52 : 1;
        ease(graph.realEngineGain.gain, (0.50 + 0.60 * power) * limiter * shiftCut, 0.020);
        ease(graph.realEngineFilter.frequency, 1800 + 6500 * power + rpm * 0.32, 0.042);
      } else {
        ease(graph.realEngineGain.gain, 0, 0.04);
      }
      const synthLevel = hasRealEngine ? 0 : 1;

      ease(graph.exhaust.frequency, frequency, 0.026);
      ease(graph.intake.frequency, frequency, 0.025);
      ease(graph.subOsc.frequency, frequency * 2, 0.028);
      ease(graph.valveOsc.frequency, frequency * engine.valveMult, 0.028);
      ease(graph.valveFilter.frequency, engine.raspFreq + rpm * 0.28, 0.04);

      ease(graph.exhaustDrive.gain, 0.72 + 1.65 * load, 0.04);
      ease(graph.exhaustGain.gain, (0.23 + 0.37 * load) * limiter * synthLevel, 0.02);
      ease(graph.exhaustFilter.frequency, 460 + rpm * 0.21 + 1750 * load);
      ease(graph.intakeGain.gain, (0.14 + 0.27 * load) * synthLevel);
      ease(graph.intakeFilter.frequency, engine.intake + rpm * 0.105 + 160 * load);
      ease(graph.subGain.gain, synthLevel * engine.subLevel * (0.45 + 0.55 * load + (load < 0.15 && rpm > 2600 ? 0.25 : 0)));
      ease(
        graph.valveGain.gain,
        engine.valveGain * (0.35 + 0.65 * load) * (0.35 + 0.65 * (rpm / redline)) * limiter * synthLevel,
        0.03,
      );

      // Dogbox gearbox whine
      const gearFreq = Math.max(120, speed * (gear < 0 ? 52 : 28 + gear * 9) + 160);
      ease(graph.gearboxOsc.frequency, gearFreq, 0.035);
      ease(graph.gearboxFilter.frequency, gearFreq, 0.04);
      ease(
        graph.gearboxGain.gain,
        rolling * engine.whine * (0.42 + 0.58 * load + (load < 0.15 && speed > 10 ? 0.35 : 0)),
        0.04,
      );

      // Turbo spool, Group B wastegate compressor surge & sequential shift clunk
      if (gear !== lastGear) {
        if (lastGear !== undefined) fireShiftClunk(gear > lastGear);
        release = Math.max(release, previousLoad * boost);
      } else if (previousLoad - load > 0.35) {
        release = Math.max(release, previousLoad * boost);
      }
      release *= Math.exp(-dt * 8);
      previousLoad = load;
      lastGear = gear;
      const blowoff = Math.max(release, state.turboBlowoff || 0);
      const surge = blowoff > 0.06 ? 0.52 + 0.48 * Math.sin(now * engine.surgeHz * Math.PI * 2) : 1;
      ease(graph.turbo.amount.gain, (0.028 * load + blowoff * 0.22 * surge) * Math.max(boost, blowoff));
      ease(graph.turbo.tone.frequency, 1600 + 1150 * boost + 650 * blowoff);
      ease(graph.turboTone.frequency, 940 + 1200 * boost, 0.15);
      ease(graph.turboGain.gain, 0.003 * load * boost, 0.14);

      // Gravel, wet spray, wind, dual-formant tyre screech, brake squeal, pass-by, ambience & brook
      const fxMeta = manifest?.fx;
      for (const [key, filterDest] of [
        ['skid', graph.realSkidFilter],
        ['gravel', graph.realGravelFilter],
        ['brook', graph.realBrookGain],
      ]) {
        const meta = fxMeta?.[key];
        if (!activeFxLoops[key] && meta?.file && decodedBuffers.has(meta.file)) {
          activeFxLoops[key] = startLoopNode(meta, decodedBuffers.get(meta.file), filterDest);
        }
      }

      const gravelPulse = 0.87 + 0.13 * Math.sin((state.wheelSpin || 0) * 0.41);
      const gravelAmt = rolling * (0.09 + 0.24 * grit + 0.26 * slip) * gravelPulse;
      const hasRealGravel = Boolean(activeFxLoops.gravel);
      ease(graph.gravel.amount.gain, gravelAmt * (hasRealGravel ? 0.18 : 1.0));
      ease(graph.gravel.tone.frequency, 410 + 520 * grit + speed * 4);
      if (hasRealGravel) {
        ease(graph.realGravelGain.gain, gravelAmt * 1.45, 0.045);
        ease(graph.realGravelFilter.frequency, 1100 + 2100 * grit + speed * 45, 0.05);
        if (activeFxLoops.gravel.playbackRate) {
          ease(activeFxLoops.gravel.playbackRate, 0.78 + 0.45 * rolling, 0.06);
        }
        if (graph.realGravelPanner?.pan) {
          const wo = state.wheelOff || [0, 0, 0, 0];
          const gPan = Math.max(-0.85, Math.min(0.85, ((wo[1] + wo[3]) - (wo[0] + wo[2])) * 0.45));
          ease(graph.realGravelPanner.pan, gPan, 0.06);
        }
      }

      ease(graph.wetSpray.amount.gain, wetness * rolling * 0.22, 0.04);
      ease(graph.wetSpray.tone.frequency, 2400 + speed * 48, 0.05);

      ease(graph.wind.amount.gain, Math.min(0.19, (speed / 48) ** 2 * 0.12));
      ease(graph.wind.tone.frequency, 350 + speed * 10);

      const enclosure = 1 - (state.openness ?? 0.85);
      ease(graph.passBy.amount.gain, rolling * enclosure * 0.085, 0.08);
      ease(graph.passBy.tone.frequency, 320 + speed * 14, 0.08);
      if (graph.passByPanner?.pan) ease(graph.passByPanner.pan, Math.sin((state.distance || 0) * 0.14) * 0.72, 0.08);

      const idleDuck = 1 - Math.min(1, speed / 8);
      ease(graph.ambience.amount.gain, 0.018 * idleDuck, 0.25);

      const brakeHeat = state.brakeHeat || 0;
      const braking = state.braking || 0;
      const squealAmt = brakeHeat > 0.35 && braking > 0.45 && speed > 5
        ? Math.min(1, (brakeHeat - 0.35) * 1.6) * braking * 0.032
        : 0;
      ease(graph.brakeSqueal.amount.gain, squealAmt, 0.05);
      ease(graph.brakeSqueal.tone.frequency, 3450 + speed * 28, 0.05);

      const chatter = Math.sin(now * 29) * 35;
      const skidLevel = Math.max(0, slip - 0.18) * (1 - grit * 0.85) * (1 - wetness * 0.72) * 0.24 * Math.min(1, speed / 4);
      const hasRealSkid = Boolean(activeFxLoops.skid);
      ease(graph.skidLo.frequency, 580 + 340 * slip + chatter, 0.04);
      ease(graph.skidHi.frequency, 1220 + 580 * slip + chatter * 1.4, 0.04);
      ease(graph.skidGain.gain, skidLevel * (hasRealSkid ? 0.15 : 1.0), 0.035);
      if (hasRealSkid) {
        ease(graph.realSkidGain.gain, skidLevel * 1.4, 0.035);
        ease(graph.realSkidFilter.frequency, 880 + 560 * slip + chatter, 0.04);
        if (activeFxLoops.skid.playbackRate) {
          ease(activeFxLoops.skid.playbackRate, 0.86 + Math.min(0.35, speed * 0.008 + slip * 0.15), 0.05);
        }
      }

      const impact = state.impact || 0;
      ease(graph.thud.amount.gain, impact ** 2 * 0.95, 0.015);
      ease(graph.crunch.amount.gain, impact ** 1.6 * 0.48, 0.015);

      let brookLevel = 0;
      if (route?.brook && Number.isFinite(route.brook.distance)) {
        const brookDelta = (state.distance || 0) - route.brook.distance;
        const distToBrook = Math.abs(brookDelta);
        if (distToBrook < 48) {
          brookLevel = (1 - distToBrook / 48) ** 1.5 * 0.055;
          if (graph.brookPanner?.pan) ease(graph.brookPanner.pan, Math.max(-0.85, Math.min(0.85, -brookDelta / 22)), 0.1);
        }
      }
      const hasRealBrook = Boolean(activeFxLoops.brook);
      ease(graph.brook.amount.gain, hasRealBrook ? 0 : brookLevel, 0.12);
      if (hasRealBrook) ease(graph.realBrookGain.gain, brookLevel * 2.9, 0.12);

      // Dynamic environmental reverb send
      const sectorName =
        route?.sectors?.find((s) => (state.distance || 0) < s.end)?.name || '';
      const canyonBoost = sectorName.includes('Janova') ? 0.14 : sectorName.includes('Bukovina') ? 0.06 : 0;
      const targetReverb = Math.min(0.36, Math.max(0.06, 0.06 + enclosure * 0.22 + canyonBoost));
      ease(graph.reverbSend.gain, targetReverb, 0.12);

      // One-shot transients: exhaust backfire bang, overrun burble, suspension bumps, pebbles, landing thump
      const bf = state.backfire || 0;
      if (bf > 0.28 && bf > prevBackfire + 0.08 && now - lastBackfireAt > 0.11) {
        lastBackfireAt = now;
        fireBackfire(bf);
      }
      prevBackfire = bf;

      if (load < 0.14 && blowoff > 0.08 && rpm > 2800 && speed > 8 && gear > 0 && now - lastOverrunAt > 0.14) {
        if (nextRand() < -Math.expm1(-dt * 5)) {
          lastOverrunAt = now;
          fireOverrunPop();
        }
      }

      const bump = state.bumpIntensity || 0;
      if (bump > 0.42 && bump > prevBump + 0.14 && now - lastBumpAt > 0.12) {
        lastBumpAt = now;
        fireBump(bump);
      }
      prevBump = bump;

      const landing = state.landingImpact || 0;
      if (landing > 0.24 && landing > prevLanding + 0.08 && now - lastLandingAt > 0.18) {
        lastLandingAt = now;
        fireLanding(landing);
      }
      prevLanding = landing;

      if ((offRoad > 0.12 || slip > 0.38) && speed > 7 && now - lastPebbleAt > 0.065) {
        const intensity = Math.min(1, offRoad * 0.9 + slip * 0.55);
        if (nextRand() < 0.32 + intensity * 0.45) {
          lastPebbleAt = now;
          const wo = state.wheelOff || [0, 0, 0, 0];
          const panBias = ((wo[1] + wo[3]) - (wo[0] + wo[2])) * 0.45;
          const panPos = Math.abs(panBias) > 0.12 ? panBias : (nextRand() - 0.5) * 1.1;
          firePebble(intensity, panPos);
        }
      }
    },
    dispose() {
      disposed = true;
      wantsSound = false;
      return closeGraph();
    },
  };
}
