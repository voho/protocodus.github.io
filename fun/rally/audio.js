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

const BANDS = ['low', 'mid', 'high'];
const GAME_LEVEL = 0.68;
const VOICE_LEVEL = 0.8;
const FX_LOOPS = ['skid', 'gravel', 'brook', 'crowd', 'rain', 'night', 'birds'];
const UI_KINDS = new Set(['hover', 'select', 'confirm', 'back']);
// Menu clicks keep the context awake this long so hover cues can play between clicks.
const UI_AWAKE_MS = 4000;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const finite = (v, fallback = 0) => (Number.isFinite(v) ? v : fallback);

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

// The limiter's attack lets the first milliseconds of a hit through. This curve
// is the identity below 0.8 and bends above it, so the output stays under 0.95.
function makeSafetyCurve() {
  const n = 2048;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    curve[i] = Math.sign(x) * (a < 0.8 ? a : 0.8 + 0.18 * Math.tanh((a - 0.8) / 0.18));
  }
  return curve;
}

function makeEnvironmentImpulse(ctx) {
  const sr = ctx.sampleRate || 48000;
  const len = Math.floor(sr * 1.1);
  const buf = ctx.createBuffer(2, len, sr);
  let seed = 7391823;
  const rand = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
  // Stereo slap echoes off rock walls and tree lines
  const taps = [
    [0.019, 0.55, 0.36],
    [0.037, 0.31, 0.52],
    [0.061, 0.42, 0.28],
    [0.093, 0.22, 0.34],
    [0.134, 0.24, 0.18],
    [0.191, 0.11, 0.15],
  ];
  for (let c = 0; c < 2; c++) {
    const data = buf.getChannelData(c);
    let smooth = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      // Foliage and air absorb highs first, so the diffuse tail darkens as it decays.
      const damping = 0.2 + 0.72 * Math.min(1, t / 0.8);
      smooth += (rand() - smooth) * (1 - damping);
      data[i] = smooth * Math.exp(-t * 6.8) * Math.min(1, t / 0.015) * 0.45;
    }
    for (const tap of taps) {
      const start = Math.floor(tap[0] * sr);
      // A few milliseconds of smear stops single-sample taps ringing like a comb filter.
      for (let j = 0; j < 120 && start + j < len; j++) data[start + j] += tap[1 + c] * rand() * Math.exp(-j / 30);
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
  function makePanner(dest, initial = 0) {
    if (typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = initial;
      p.connect(dest);
      return p;
    }
    return dest;
  }

  // Output stage shared by the game mix and the cues: brickwall-ish limiter + safety curve
  const safety = ctx.createWaveShaper();
  safety.curve = makeSafetyCurve();
  safety.connect(ctx.destination);
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -4;
  limiter.knee.value = 2;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.12;
  limiter.connect(safety);

  // `master` fades the whole game world; menu and HUD cues bypass it on `cues`.
  const master = gain(limiter, 0);
  const cues = gain(limiter, 1);
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 10;
  compressor.ratio.value = 3;
  compressor.attack.value = 0.006;
  compressor.release.value = 0.18;
  compressor.connect(master);

  // Everything the car makes. Heard from the roadside it is quieter and duller.
  const carAir = filter(compressor, 'lowpass', 20000, 0.5);
  const carBus = gain(carAir, 1);

  // The wet return skips the glue compressor so engine peaks don't pump the tail.
  const reverb = ctx.createConvolver();
  reverb.buffer = makeEnvironmentImpulse(ctx);
  reverb.connect(master);
  const reverbTone = filter(reverb, 'lowpass', 4200, 0.6);
  const reverbSend = gain(reverbTone, 0.08);

  // Every engine layer passes one gain so shifts and the rev limiter cut them together.
  const engineCut = gain(carBus, 1);
  engineCut.connect(reverbSend);

  // Layer 1: Exhaust through asymmetric manifold waveshaper + resonant chest + cabinet roll-off
  const exhaustGain = gain(engineCut, 0);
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
  const realEngineGain = gain(engineCut, 0);
  const realEngineBark = filter(realEngineGain, 'peaking', 1500, 0.9, 0);
  const realEngineRes = filter(realEngineBark, 'peaking', 215, 1.2, 2.5);
  const realEngineFilter = filter(realEngineRes, 'lowpass', 2800, 0.72);
  const bandGains = {
    low: gain(realEngineFilter, 0),
    mid: gain(realEngineFilter, 0),
    high: gain(realEngineFilter, 0),
  };

  // Layer 2: Intake induction roar
  const intakeGain = gain(engineCut, 0);
  const intakeFilter = filter(intakeGain, 'bandpass', 560, 0.82);
  const intake = oscillator(intakeFilter, 8.17, 'sine');

  // Layer 3: Sub-harmonic crank rumble / overrun burble
  const subGain = gain(engineCut, 0);
  const subFilter = filter(subGain, 'lowpass', 155, 0.7);
  const subOsc = oscillator(subFilter, 4.085, 'triangle');

  // Layer 3b: Valvetrain & upper-harmonic mechanical rasp
  const valveGain = gain(engineCut, 0);
  const valveFilter = filter(valveGain, 'bandpass', 900, 2.2);
  const valveOsc = oscillator(valveFilter, 16.34, 'sawtooth');

  // Layer 4: Straight-cut dogbox transmission whine
  const gearboxGain = gain(carBus, 0);
  const gearboxFilter = filter(gearboxGain, 'bandpass', 420, 4.2);
  const gearboxOsc = oscillator(gearboxFilter, 420, 'sawtooth');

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

  function noiseBand(type, cutoff, q, dest = carBus) {
    const amount = gain(dest, 0);
    const tone = filter(amount, type, cutoff, q);
    noiseSource.connect(tone);
    return { amount, tone };
  }

  const brookPanner = makePanner(compressor, 0.25);
  const passByPanner = makePanner(compressor, 0);
  const gravelPanner = makePanner(carBus, 0);
  const skidPanner = makePanner(carBus, 0);
  const gravel = noiseBand('bandpass', 670, 0.8, gravelPanner);
  const roll = noiseBand('lowpass', 220, 0.9);
  const wetSpray = noiseBand('bandpass', 3200, 0.85);
  const brook = noiseBand('bandpass', 740, 0.75, brookPanner);
  const wind = noiseBand('lowpass', 450, 0.4);
  const passBy = noiseBand('bandpass', 380, 0.9, passByPanner);
  const ambience = noiseBand('lowpass', 620, 0.5, compressor);
  const brakeSqueal = noiseBand('bandpass', 3650, 14.0);
  const roof = noiseBand('bandpass', 1050, 0.6, compressor);
  // The rotor beats the air about 13 times a second.
  const rotorPanner = makePanner(compressor, 0);
  const rotorGain = gain(rotorPanner, 0);
  const rotorBeat = gain(rotorGain, 0.45);
  noiseSource.connect(filter(rotorBeat, 'lowpass', 240, 0.9));
  noiseSource.connect(filter(rotorBeat, 'bandpass', 900, 0.5));
  const rotorDepth = gain(rotorBeat.gain, 0.45);
  oscillator(rotorDepth, 13, 'sawtooth');
  const wiper = noiseBand('bandpass', 1500, 2.2, compressor);
  const turbo = noiseBand('bandpass', 2100, 2.6);
  const thud = noiseBand('lowpass', 185, 1.0);
  const crunch = noiseBand('bandpass', 520, 1.2);

  // Dual-formant filtered noise tyre screech, panned toward the slipping side
  const skidGain = gain(skidPanner, 0);
  skidGain.connect(reverbSend);
  const skidLo = filter(skidGain, 'bandpass', 720, 7.5);
  const skidHi = filter(skidGain, 'bandpass', 1480, 9.5);
  noiseSource.connect(skidLo);
  noiseSource.connect(skidHi);

  // Real recorded FX buses (skid, gravel, brook)
  const realSkidGain = gain(skidPanner, 0);
  realSkidGain.connect(reverbSend);
  const realSkidFilter = filter(realSkidGain, 'bandpass', 1100, 1.1);
  const realGravelGain = gain(gravelPanner, 0);
  const realGravelFilter = filter(realGravelGain, 'lowpass', 2400, 0.7);
  const realBrookGain = gain(brookPanner, 0);

  // The stage around the car: spectators to one side, rain, crickets, birds.
  const crowdPanner = makePanner(compressor, 0);
  const crowdGain = gain(crowdPanner, 0);
  crowdGain.connect(reverbSend);
  const crowdFilter = filter(crowdGain, 'lowpass', 6000, 0.5);
  const rainGain = gain(compressor, 0);
  const nightGain = gain(compressor, 0);
  const birdsGain = gain(compressor, 0);

  const turboGain = gain(carBus, 0);
  const turboTone = oscillator(turboGain, 2400, 'sine');

  const waves = {};
  for (const [id, engine] of Object.entries(ENGINES)) {
    waves[id] = [exhaustWave(ctx, engine, false), exhaustWave(ctx, engine, true)];
  }
  exhaust.setPeriodicWave(waves.subaru[0]);
  intake.setPeriodicWave(waves.subaru[1]);
  for (const node of [...oscillators, ...buffers]) node.start();

  return {
    master,
    cues,
    compressor,
    carBus,
    carAir,
    crowdPanner,
    crowdGain,
    crowdFilter,
    rainGain,
    nightGain,
    birdsGain,
    reverbSend,
    engineCut,
    realEngineGain,
    realEngineBark,
    realEngineRes,
    realEngineFilter,
    bandGains,
    realSkidGain,
    realSkidFilter,
    realGravelGain,
    realGravelFilter,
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
    gravelPanner,
    roll,
    wetSpray,
    brook,
    brookPanner,
    wind,
    passBy,
    passByPanner,
    ambience,
    brakeSqueal,
    roof,
    wiper,
    rotorPanner,
    rotorGain,
    turbo,
    thud,
    crunch,
    skidGain,
    skidLo,
    skidHi,
    skidPanner,
    turboGain,
    turboTone,
    noiseBuffer: noise,
    waves,
    sources: [...oscillators, ...buffers],
  };
}

// Each recording only sounds right near its own rpm, so the equal-power
// crossfade happens in a narrow window around the midpoint between two loops.
function bandWeights(rpm, meta) {
  const lr = Math.log2(Math.max(400, rpm));
  const [l0, l1, l2] = BANDS.map((k) => Math.log2(Math.max(300, meta[k].baseRpm || 2000)));
  const fade = (from, to) => {
    const half = clamp((to - from) / 2, 0.12, 0.3);
    return clamp((lr - (from + to) / 2 + half) / (2 * half), 0, 1);
  };
  const u1 = fade(l0, l1) * Math.PI * 0.5,
    u2 = fade(l1, l2) * Math.PI * 0.5;
  return { low: Math.cos(u1), mid: Math.sin(u1) * Math.cos(u2), high: Math.sin(u2) };
}

export function createAudio() {
  let ctx, graph, connecting;
  let wantsSound = false,
    useSilentSink = true;
  let muted = false,
    disposed = false,
    carId,
    lastGear,
    prevBackfire = 0,
    prevLanding = 0,
    prevBump = 0,
    prevImpact = 0,
    prevBlowoff = 0,
    lastBackfireAt = -1,
    lastPebbleAt = -1,
    lastLandingAt = -1,
    lastBumpAt = -1,
    lastOverrunAt = -1,
    lastLimiterAt = -1,
    lastBlowoffAt = -1,
    lastCrashAt = -1,
    lastHoverAt = -1,
    cueTailUntil = 0,
    talkingUntil = 0,
    talking,
    uiAwakeUntil = 0,
    sleepTimer,
    rngSeed = 48271;
  const sleepWaiters = [];

  const nextRand = () => {
    rngSeed = (Math.imul(rngSeed, 1664525) + 1013904223) >>> 0;
    return rngSeed / 4294967296;
  };

  let manifest = null,
    manifestLoading = false,
    bankAbort = null;
  const decodedBuffers = new Map();
  const pendingFiles = new Set();
  const activeCarLoops = { id: null, bands: {} };
  const activeFxLoops = {};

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
    for (const k of BANDS) {
      stopSourceNode(activeCarLoops.bands[k]);
      activeCarLoops.bands[k] = null;
    }
    activeCarLoops.id = null;
  }

  function stopAllSampleLoops() {
    stopCarLoops();
    for (const k of FX_LOOPS) {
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
    if (!manifest && !manifestLoading) {
      manifestLoading = true;
      const localCtx = ctx;
      try {
        const res = await fetch(
          new URL('./audio/manifest.json', import.meta.url).href,
          bankAbort ? { signal: bankAbort.signal } : undefined,
        );
        if (res.ok && !disposed && ctx === localCtx) {
          manifest = await res.json();
        }
      } catch {
      } finally {
        manifestLoading = false;
      }
    }
    if (!manifest || disposed) return;
    const jobs = [];
    const carBands = manifest.engines?.[requestedCar];
    if (carBands) {
      for (const band of BANDS) {
        if (carBands[band]?.file) jobs.push(fetchDecodeAudio(carBands[band].file));
      }
    }
    const fx = manifest.fx || {};
    for (const key of FX_LOOPS) {
      if (fx[key]?.file) jobs.push(fetchDecodeAudio(fx[key].file));
    }
    if (manifest.codriver?.file) jobs.push(fetchDecodeAudio(manifest.codriver.file));
    for (const pop of fx.pops || []) {
      if (pop?.file) jobs.push(fetchDecodeAudio(pop.file));
    }
    if (jobs.length) await Promise.allSettled(jobs);
  }

  function ease(param, value, seconds = 0.055) {
    param.setTargetAtTime(value, ctx.currentTime, seconds);
  }

  // Dips every engine layer at once. Cancelling first drops the recovery of an
  // earlier cut, which would otherwise end this one early.
  function cutEngine(depth, hold) {
    const param = graph.engineCut.gain;
    const now = ctx.currentTime;
    param.cancelScheduledValues(now);
    param.setTargetAtTime(depth, now, 0.006);
    param.setTargetAtTime(1, now + hold, 0.02);
  }

  // Routes a one-shot into the mix and releases its nodes when the source ends.
  function oneShot(source, nodes, { verb = true, at = ctx.currentTime, offset, duration } = {}) {
    const out = nodes.at(-1);
    let prev = source;
    for (const node of nodes) {
      prev.connect(node);
      prev = node;
    }
    out.connect(graph.carBus);
    if (verb) out.connect(graph.reverbSend);
    source.onended = () => {
      source.disconnect();
      for (const node of nodes) node.disconnect();
    };
    if (source.buffer) source.start(at, offset ?? nextRand() * 1.5, duration);
    else {
      source.start(at);
      source.stop(at + duration);
    }
  }

  function envelope(peak, attack, decay, at = ctx.currentTime) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0008, at);
    g.gain.linearRampToValueAtTime(peak, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0005, at + decay);
    return g;
  }

  function band(type, frequency, q = 1) {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = frequency;
    f.Q.value = q;
    return f;
  }

  function noiseSource() {
    const src = ctx.createBufferSource();
    src.buffer = graph.noiseBuffer;
    return src;
  }

  function sweep(type, from, to, seconds, at = ctx.currentTime) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + seconds);
    return osc;
  }

  function fireRecordedPop(amp, rateMin = 0.84, rateSpan = 0.34, dur = 0.24) {
    const pops = manifest?.fx?.pops;
    if (!pops?.length) return false;
    const pick = pops[Math.floor(nextRand() * pops.length) % pops.length];
    const buf = pick?.file ? decodedBuffers.get(pick.file) : null;
    if (!buf) return false;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    if (src.playbackRate) src.playbackRate.value = rateMin + nextRand() * rateSpan;
    oneShot(src, [envelope(amp, 0.004, dur)], { offset: 0 });
    return true;
  }

  function fireBackfire(intensity) {
    const amp = clamp(intensity, 0.2, 1);
    // Sub-thump punch
    oneShot(sweep('sine', 92, 36, 0.09), [envelope(0.24 * amp, 0.005, 0.095)], { duration: 0.105 });
    if (fireRecordedPop(0.36 * amp, 0.88, 0.28, 0.22)) return;

    // Fallback synth exhaust crack when recorded pops are still loading/offline
    oneShot(noiseSource(), [band('bandpass', 680 + amp * 260, 1.5), envelope(0.34 * amp, 0.004, 0.11)], {
      duration: 0.12,
    });
    if (amp > 0.65) {
      for (const delay of [0.065, 0.14]) {
        const at = ctx.currentTime + delay;
        oneShot(noiseSource(), [band('bandpass', 1250 + nextRand() * 450, 2), envelope(0.14 * amp, 0.003, 0.055, at)], {
          at,
          duration: 0.065,
        });
      }
    }
  }

  function firePebble(intensity, panPos = 0) {
    const nodes = [band('bandpass', 2400 + nextRand() * 2200, 11), envelope(0.035 + Math.min(1, intensity) * 0.06, 0.002, 0.018)];
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = clamp(panPos, -1, 1);
      nodes.push(panner);
    }
    oneShot(noiseSource(), nodes, { verb: false, offset: nextRand() * 1.8, duration: 0.024 });
  }

  function fireShiftClunk(upshift) {
    oneShot(sweep('triangle', upshift ? 310 : 250, 88, 0.042), [envelope(0.095, 0.003, 0.048)], {
      verb: false,
      duration: 0.055,
    });
  }

  function fireOverrunPop() {
    if (fireRecordedPop(0.11, 0.78, 0.36, 0.16)) return;
    oneShot(noiseSource(), [band('bandpass', 390 + nextRand() * 340, 1.8), envelope(0.085, 0.004, 0.068)], {
      offset: nextRand() * 1.6,
      duration: 0.075,
    });
  }

  // Blow-off valve hiss falling in pitch, chopped by compressor surge.
  function fireBlowoff(amount, surgeHz) {
    const now = ctx.currentTime;
    const dur = 0.24 + 0.22 * amount;
    const peak = 0.15 * amount;
    const tone = band('bandpass', 3600, 1.1);
    tone.frequency.setValueAtTime(3600, now);
    tone.frequency.exponentialRampToValueAtTime(1250, now + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0008, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.012);
    const half = 0.5 / surgeHz;
    let level = peak;
    for (let t = now + 0.012; t + 2 * half < now + dur * 0.7; t += 2 * half) {
      g.gain.linearRampToValueAtTime(level * 0.35, t + half);
      level *= 0.78;
      g.gain.linearRampToValueAtTime(level, t + 2 * half);
    }
    g.gain.exponentialRampToValueAtTime(0.0005, now + dur);
    oneShot(noiseSource(), [band('highpass', 700, 0.7), tone, g], { duration: dur + 0.02 });
  }

  function fireBump(intensity) {
    const amp = clamp(intensity, 0.15, 1);
    oneShot(sweep('sine', 84, 38, 0.065), [envelope(0.12 * amp, 0.004, 0.072)], { verb: false, duration: 0.08 });
  }

  function fireLanding(intensity) {
    const amp = clamp(intensity, 0.2, 1);
    oneShot(sweep('sine', 115, 44, 0.105), [envelope(0.28 * amp, 0.006, 0.11)], { duration: 0.12 });
    oneShot(noiseSource(), [band('lowpass', 260), envelope(0.18 * amp, 0.005, 0.09)], { verb: false, duration: 0.1 });
  }

  // Body hit: low thump, crumpling panel noise and a short inharmonic metal ring.
  function fireCrash(intensity) {
    const amp = clamp(intensity, 0.2, 1);
    oneShot(sweep('sine', 72, 30, 0.16), [envelope(0.42 * amp, 0.004, 0.18)], { duration: 0.19 });
    oneShot(noiseSource(), [band('bandpass', 850 + nextRand() * 400, 0.8), envelope(0.34 * amp, 0.003, 0.24)], {
      duration: 0.25,
    });
    for (const ratio of [1, 2.56, 4.27]) {
      const f = (430 + nextRand() * 120) * ratio;
      oneShot(sweep('triangle', f, f * 0.97, 0.3), [envelope(0.04 * amp, 0.002, 0.3)], { duration: 0.31 });
    }
  }

  // Every HUD and menu cue uses this voice so they read as one family: a soft sine
  // whose octave partial fades first, plus an optional airy noise tick on the attack.
  function voice(freq, at, dur, peak, { octave = 0.22, tick = 0 } = {}) {
    const t = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const upper = ctx.createOscillator();
    const upperGain = ctx.createGain();
    const env = ctx.createGain();
    osc.type = upper.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    upper.frequency.setValueAtTime(freq * 2, t);
    upperGain.gain.setValueAtTime(Math.max(0.0001, octave), t);
    upperGain.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.4);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(peak, t + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(env);
    upper.connect(upperGain);
    upperGain.connect(env);
    env.connect(graph.cues);
    osc.onended = () => {
      osc.disconnect();
      upper.disconnect();
      upperGain.disconnect();
      env.disconnect();
    };
    for (const o of [osc, upper]) {
      o.start(t);
      o.stop(t + dur + 0.02);
    }
    if (tick > 0) {
      const src = noiseSource();
      const tone = band('bandpass', 5200, 1.2);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(tick, t + 0.001);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.014);
      src.connect(tone);
      tone.connect(g);
      g.connect(graph.cues);
      src.onended = () => {
        src.disconnect();
        tone.disconnect();
        g.disconnect();
      };
      src.start(t, nextRand() * 2, 0.02);
    }
    cueTailUntil = Math.max(cueTailUntil, t + dur + 0.03);
  }

  const cueReady = () => graph && ctx.state === 'running' && !muted;

  function playUi(kind) {
    if (kind === 'hover') voice(2093, 0, 0.04, 0.014, { octave: 0, tick: 0.008 });
    else if (kind === 'select') voice(1568, 0, 0.08, 0.05, { tick: 0.02 });
    else if (kind === 'confirm') {
      voice(1046.5, 0, 0.12, 0.055, { tick: 0.024 });
      voice(1568, 0.075, 0.24, 0.06);
    } else {
      voice(1174.7, 0, 0.1, 0.05, { tick: 0.02 });
      voice(784, 0.065, 0.18, 0.045);
    }
  }

  // Stop talking, and drop the engine's return that was timed to the last word.
  function hush() {
    talking?.stop();
    talkingUntil = 0;
    graph.master.gain.cancelScheduledValues(ctx.currentTime);
  }

  // Engine fades are frozen while the context is suspended, so a fade that was
  // cut short would replay on the next wake. Pin the game bus at 0 instead.
  function silenceGame() {
    const param = graph.master.gain;
    if (ctx.state === 'running') return ease(param, 0, 0.015);
    param.cancelScheduledValues(0);
    param.setValueAtTime(0, ctx.currentTime);
  }

  // Suspends once the game fade and cue tails have finished, unless the game
  // resumed meanwhile or the player is still moving through the menus.
  function sleepWhenIdle(minMs) {
    clearTimeout(sleepTimer);
    const cueMs = ctx ? (cueTailUntil - ctx.currentTime) * 1000 : 0;
    const delay = Math.max(minMs, cueMs, uiAwakeUntil - performance.now());
    return new Promise((resolve) => {
      sleepWaiters.push(resolve);
      sleepTimer = setTimeout(() => {
        sleepTimer = undefined;
        const waiters = sleepWaiters.splice(0);
        const done = () => waiters.forEach((wake) => wake());
        if (wantsSound || !ctx || ctx.state === 'closed') return done();
        ctx.suspend().then(done, done);
      }, delay);
    });
  }

  function keepAwake() {
    uiAwakeUntil = performance.now() + UI_AWAKE_MS;
    if (!wantsSound) sleepWhenIdle(0);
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
    graph.cues.disconnect();
    for (const source of graph.sources) source.stop();
    graph = null;
    carId = undefined;
    prevBackfire = prevLanding = prevBump = prevImpact = prevBlowoff = cueTailUntil = talkingUntil = 0;
    lastBackfireAt = lastPebbleAt = lastLandingAt = lastBumpAt = lastOverrunAt = -1;
    lastLimiterAt = lastBlowoffAt = lastCrashAt = lastHoverAt = -1;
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
      if ((wantsSound || performance.now() < uiAwakeUntil) && !muted) openGraph(Context);
      return;
    }
    if (ctx === context && !disposed && (!wantsSound || muted) && performance.now() >= uiAwakeUntil) {
      await context.suspend();
    }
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
    silenceGame();
    loadAudioBank(requestedCar || 'subaru').catch(() => {});
    if (connecting) await connecting;
    if (!wantsSound && !disposed && ctx === localCtx) await sleepWhenIdle(0);
  }

  async function resume() {
    if (disposed) return;
    wantsSound = true;
    if (muted) return;
    ensureContext();
    if (connecting) await connecting;
    if (!wantsSound || muted || disposed || !ctx) return;
    ease(graph.master.gain, GAME_LEVEL, 0.035);
    loadAudioBank(carId || 'subaru').catch(() => {});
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
      if (graph) {
        hush();
        ease(graph.master.gain, muted || !wantsSound ? 0 : GAME_LEVEL, 0.025);
        ease(graph.cues.gain, muted ? 0 : 1, 0.02);
      }
      if (!muted && wantsSound) resume().catch(() => {});
    },
    suspend() {
      wantsSound = false;
      if (!graph || ctx.state === 'closed') return Promise.resolve();
      hush();
      ease(graph.master.gain, 0, 0.015);
      return sleepWhenIdle(90);
    },
    ui(kind) {
      if (disposed || muted || !UI_KINDS.has(kind)) return;
      if (kind === 'hover') {
        // Hover is not a user activation, so it never opens or wakes a context.
        if (!graph || ctx.state !== 'running' || connecting || ctx.currentTime - lastHoverAt < 0.06) return;
        lastHoverAt = ctx.currentTime;
        playUi(kind);
        keepAwake();
        return;
      }
      // Re-arm the idle timer first: prepare() may have queued a suspend in this same click.
      keepAwake();
      ensureContext();
      if (!ctx) return;
      if (!wantsSound) silenceGame();
      const play = () => {
        if (!cueReady()) return;
        playUi(kind);
        keepAwake();
      };
      if (ctx.state === 'running' && !connecting) return play();
      // resume() must be called inside the click for the browser to allow it. A
      // denied output device swaps in a new context, which sticky activation may resume.
      ctx
        .resume()
        .then(() => connecting)
        .then(() => ctx?.resume())
        .then(play)
        .catch(() => {});
    },
    countdownBeep(isGo) {
      if (!cueReady()) return;
      if (isGo) {
        voice(1318.5, 0, 0.42, 0.11, { tick: 0.03 });
        voice(659.25, 0, 0.42, 0.05, { octave: 0 });
      } else {
        voice(880, 0, 0.16, 0.09, { tick: 0.022 });
      }
    },
    // Read a line from the co-driver's recording. A waiting line follows the
    // current one without a gap; an urgent one cuts it off. Returns false when
    // it could not be said, so that the caller can fall back to a cue.
    say(key, { urgent = false } = {}) {
      const clip = manifest?.codriver?.clips[key], buffer = decodedBuffers.get(manifest?.codriver?.file);
      if (!cueReady() || !clip || !buffer) return false;
      const now = ctx.currentTime;
      if (urgent) {
        talking?.stop();
        talkingUntil = now;
      } else if (talkingUntil - now > 0.3) return false;
      const at = Math.max(now, talkingUntil), end = at + clip[1];
      const source = ctx.createBufferSource(), level = ctx.createGain();
      source.buffer = buffer;
      level.gain.value = VOICE_LEVEL;
      source.connect(level);
      level.connect(graph.cues);
      source.onended = () => {
        source.disconnect();
        level.disconnect();
        if (talking === source) talking = undefined;
      };
      source.start(at, clip[0], clip[1]);
      talking = source;
      talkingUntil = end;
      cueTailUntil = Math.max(cueTailUntil, end + 0.05);
      // The engine drops back while the notes are read.
      const { gain } = graph.master;
      gain.cancelScheduledValues(now);
      gain.setTargetAtTime(GAME_LEVEL * 0.6, now, 0.05);
      gain.setTargetAtTime(GAME_LEVEL, end, 0.16);
      return true;
    },
    paceNoteCue(severity) {
      if (!cueReady()) return;
      if (severity === 'Hairpin') {
        voice(1174.7, 0, 0.06, 0.055, { tick: 0.012 });
        voice(1174.7, 0.085, 0.07, 0.055, { tick: 0.012 });
      } else if (severity === 'Tight') {
        voice(987.8, 0, 0.07, 0.05, { tick: 0.012 });
      }
    },
    splitChime(isFinish) {
      if (!cueReady()) return;
      voice(1046.5, 0, 0.12, 0.07, { tick: 0.02 });
      voice(1318.5, 0.075, isFinish ? 0.14 : 0.22, 0.075);
      if (isFinish) voice(1568, 0.15, 0.42, 0.085);
    },
    // `around` is what the camera hears: { rain, night } from the conditions,
    // { crowd, crowdSide }, and for a roadside camera how far away the car is
    // and how fast it approaches ({ far, closing }).
    update(state, input, stage, route, around = {}) {
      if (!graph || !wantsSound || ctx.state !== 'running') return;
      const now = ctx.currentTime;
      const id = ENGINES[state.carId] ? state.carId : 'subaru';
      const engine = ENGINES[id];
      const gear = finite(state.gear, 1);
      if (id !== carId) {
        carId = id;
        stopCarLoops();
        graph.exhaust.setPeriodicWave(graph.waves[id][0]);
        graph.intake.setPeriodicWave(graph.waves[id][1]);
        ease(graph.exhaustRes.frequency, engine.resFreq, 0.02);
        ease(graph.realEngineRes.frequency, engine.resFreq, 0.02);
        loadAudioBank(id).catch(() => {});
        lastGear = gear;
        prevBackfire = prevLanding = prevBump = prevImpact = prevBlowoff = 0;
      } else if (!manifest && !manifestLoading) {
        loadAudioBank(id).catch(() => {});
      }

      const throttle = clamp(finite(input?.throttle), 0, 1);
      const load = clamp(finite(state.engineLoad, throttle), 0, 1);
      const rpm = clamp(finite(state.rpm, 980), 300, 12000);
      const redline = Math.max(3000, finite(state.setup?.redline, 7000));
      const speed = Math.min(90, Math.abs(finite(state.speed)));
      const surface = state.surface || stage?.surface?.toLowerCase() || 'asphalt';
      const offRoad = clamp(Math.max(finite(state.offRoad), 0.8 * finite(state.brush)), 0, 1);
      const wetness = clamp(finite(state.wetness), 0, 1);
      const grit = Math.max(offRoad, surface === 'gravel' ? 0.95 : surface === 'snow' ? 0.5 : surface === 'broken tarmac' ? 0.38 : 0.10);
      const boost = clamp(finite(state.boost, (rpm - 1900) / 3700), 0, 1);
      // Off the ground the road goes quiet and only the engine is left.
      const rolling = finite(state.air) > 0.03 ? 0 : Math.min(1, speed / 28);
      const slip = clamp(finite(state.slip), 0, 1);
      const distance = finite(state.distance);
      const far = Math.max(0, finite(around.far));
      const doppler = 1 / (1 - clamp(finite(around.closing), -60, 60) / 343);
      const flutter = Math.sin(now * 15.7) * 0.0015 + Math.sin(now * 8.1) * 0.002;
      const frequency = Math.max(4, (rpm / 120) * (1 + flutter) * doppler);
      const overrun = load < 0.15 && rpm > 2600;

      // Gear changes and the rev limiter cut ignition: a short hole in every engine layer.
      if (gear !== lastGear) {
        const upshift = gear > lastGear;
        if (lastGear !== undefined) {
          fireShiftClunk(upshift);
          if (gear > 0 && lastGear > 0) cutEngine(upshift ? 0.3 : 0.55, upshift ? 0.1 : 0.06);
        }
        lastGear = gear;
      } else if (throttle > 0.5 && rpm >= redline * 0.975 && now - lastLimiterAt > 0.085) {
        lastLimiterAt = now;
        cutEngine(0.2, 0.03);
        if (nextRand() < 0.3) fireOverrunPop();
      }

      // Activate & modulate real multi-RPM sample engine bank when loaded
      const carMeta = manifest?.engines?.[id];
      const hasRealEngine =
        carMeta && BANDS.every((k) => carMeta[k]?.file && decodedBuffers.has(carMeta[k].file));
      if (hasRealEngine) {
        if (activeCarLoops.id !== id) {
          stopCarLoops();
          for (const k of BANDS) {
            activeCarLoops.bands[k] = startLoopNode(carMeta[k], decodedBuffers.get(carMeta[k].file), graph.bandGains[k]);
          }
          activeCarLoops.id = id;
        }
        const weights = bandWeights(rpm, carMeta);
        for (const k of BANDS) {
          const bandNode = activeCarLoops.bands[k];
          const base = Math.max(300, carMeta[k].baseRpm || 2000);
          const rate = clamp((rpm / base) * (1 + flutter * 0.6) * doppler, 0.35, 2.6);
          if (bandNode?.playbackRate) ease(bandNode.playbackRate, rate, 0.03);
          ease(graph.bandGains[k].gain, weights[k], 0.045);
        }
        // On throttle the recording opens up and barks; off throttle it darkens into a hollow boom.
        ease(graph.realEngineGain.gain, 0.4 + 0.6 * load, 0.04);
        ease(graph.realEngineFilter.frequency, 900 + rpm * 0.32 + 5200 * load, 0.04);
        ease(graph.realEngineBark.gain, -3 + 7 * load, 0.05);
        ease(graph.realEngineRes.gain, 1.5 + (overrun ? 3.5 : 0), 0.08);
      } else {
        ease(graph.realEngineGain.gain, 0, 0.04);
      }
      const synthExhaustScale = hasRealEngine ? 0.14 : 1.0;

      ease(graph.exhaust.frequency, frequency, 0.026);
      ease(graph.intake.frequency, frequency, 0.025);
      ease(graph.subOsc.frequency, frequency * 0.5, 0.028);
      ease(graph.valveOsc.frequency, frequency * engine.valveMult, 0.028);
      ease(graph.valveFilter.frequency, engine.raspFreq + rpm * 0.28, 0.04);

      ease(graph.exhaustDrive.gain, 0.72 + 1.65 * load, 0.04);
      ease(graph.exhaustGain.gain, (0.23 + 0.37 * load) * synthExhaustScale, 0.02);
      ease(graph.exhaustFilter.frequency, 460 + rpm * 0.21 + 1750 * load);
      // Intake roar is a throttle sound; the exhaust burble below carries the overrun.
      ease(graph.intakeGain.gain, (0.06 + 0.36 * load ** 1.3) * (hasRealEngine ? 0.32 : 1.0));
      ease(graph.intakeFilter.frequency, engine.intake + rpm * 0.105 + 160 * load);
      ease(graph.subGain.gain, engine.subLevel * (0.45 + 0.55 * load + (overrun ? 0.25 : 0)));
      ease(
        graph.valveGain.gain,
        engine.valveGain * (0.35 + 0.65 * load) * (0.35 + 0.65 * Math.min(1, rpm / redline)) * (hasRealEngine ? 0.35 : 1.0),
        0.03,
      );

      // Straight-cut gears and diff whine follow road speed; reverse is the loud one.
      const gearFreq = gear < 0 ? 220 + speed * 70 : 150 + speed * 30;
      ease(graph.gearboxOsc.frequency, gearFreq, 0.035);
      ease(graph.gearboxFilter.frequency, gearFreq, 0.04);
      ease(
        graph.gearboxGain.gain,
        rolling * engine.whine * (gear < 0 ? 2.5 : 1) * (around.inside ? 2.2 : 1) * (0.42 + 0.58 * load + (load < 0.15 && speed > 10 ? 0.35 : 0)),
        0.04,
      );

      // Turbo: whoosh and whistle rise with boost; the blow-off is a one-shot on each lift or upshift.
      const spool = boost * (0.35 + 0.65 * load);
      ease(graph.turbo.amount.gain, 0.03 * spool, 0.05);
      ease(graph.turbo.tone.frequency, 1700 + 2400 * boost, 0.06);
      ease(graph.turboTone.frequency, 2200 + 3000 * boost + rpm * 0.08, 0.12);
      ease(graph.turboGain.gain, 0.008 * spool * boost, 0.1);
      const blowoff = clamp(finite(state.turboBlowoff), 0, 1);
      if (blowoff > 0.2 && blowoff > prevBlowoff + 0.1 && now - lastBlowoffAt > 0.3) {
        lastBlowoffAt = now;
        fireBlowoff(blowoff, engine.surgeHz);
      }
      prevBlowoff = blowoff;

      // Gravel, tarmac roll, wet spray, wind, tyre screech, brake squeal, pass-by, ambience & brook
      const fxMeta = manifest?.fx;
      for (const [key, filterDest] of [
        ['skid', graph.realSkidFilter],
        ['gravel', graph.realGravelFilter],
        ['brook', graph.realBrookGain],
        ['crowd', graph.crowdFilter],
        ['rain', graph.rainGain],
        ['night', graph.nightGain],
        ['birds', graph.birdsGain],
      ]) {
        const meta = fxMeta?.[key];
        if (!activeFxLoops[key] && meta?.file && decodedBuffers.has(meta.file)) {
          activeFxLoops[key] = startLoopNode(meta, decodedBuffers.get(meta.file), filterDest);
        }
      }

      const wheelOff = state.wheelOff || [0, 0, 0, 0];
      const offPan = clamp((finite(wheelOff[1]) + finite(wheelOff[3]) - finite(wheelOff[0]) - finite(wheelOff[2])) * 0.45, -0.85, 0.85);
      const gravelPulse = 0.87 + 0.13 * Math.sin(finite(state.wheelSpin) * 0.41);
      const gravelAmt = rolling * (0.09 + 0.24 * grit + 0.26 * slip) * gravelPulse;
      const hasRealGravel = Boolean(activeFxLoops.gravel);
      ease(graph.gravel.amount.gain, gravelAmt * (hasRealGravel ? 0.18 : 1.0));
      ease(graph.gravel.tone.frequency, 410 + 520 * grit + speed * 4);
      if (graph.gravelPanner.pan) ease(graph.gravelPanner.pan, offPan, 0.06);
      if (hasRealGravel) {
        ease(graph.realGravelGain.gain, gravelAmt * 1.45, 0.045);
        ease(graph.realGravelFilter.frequency, 1100 + 2100 * grit + speed * 45, 0.05);
        if (activeFxLoops.gravel.playbackRate) {
          ease(activeFxLoops.gravel.playbackRate, 0.78 + 0.45 * rolling, 0.06);
        }
      }

      // Smooth tarmac gives a low tyre roar that the gravel loop replaces off the road.
      ease(graph.roll.amount.gain, rolling * (1 - grit) * (0.025 + 0.035 * rolling), 0.08);
      ease(graph.roll.tone.frequency, 140 + speed * 9, 0.08);

      ease(graph.wetSpray.amount.gain, wetness * rolling * 0.22, 0.04);
      ease(graph.wetSpray.tone.frequency, 2400 + speed * 48, 0.05);

      ease(graph.wind.amount.gain, Math.min(0.17, (speed / 46) ** 2 * 0.12), 0.1);
      ease(graph.wind.tone.frequency, 300 + speed * 13, 0.1);

      const openness = clamp(finite(state.openness, 0.85), 0, 1);
      const enclosure = 1 - openness;
      ease(graph.passBy.amount.gain, rolling * enclosure * 0.085, 0.08);
      ease(graph.passBy.tone.frequency, 320 + speed * 14, 0.08);
      if (graph.passByPanner.pan) ease(graph.passByPanner.pan, Math.sin(distance * 0.14) * 0.72, 0.08);

      const idleDuck = 1 - Math.min(1, speed / 8);
      ease(graph.ambience.amount.gain, 0.018 * idleDuck, 0.25);

      ease(graph.carBus.gain, 1 / (1 + (far / 22) ** 1.4), 0.08);
      // The bodywork takes the edge off the exhaust for the driver.
      ease(graph.carAir.frequency, around.inside ? 4200 : Math.max(900, 20000 / (1 + far / 16)), 0.08);
      const crowd = clamp(finite(around.crowd), 0, 1), rain = clamp(finite(around.rain), 0, 1);
      ease(graph.crowdGain.gain, crowd * (0.25 + 0.75 * Math.min(1, speed / 9)) * 1.8, 0.22);
      ease(graph.crowdFilter.frequency, 900 + 8000 * crowd, 0.2);
      if (graph.crowdPanner.pan) ease(graph.crowdPanner.pan, clamp(finite(around.crowdSide), -0.9, 0.9), 0.1);
      ease(graph.rainGain.gain, rain * (around.inside ? 0.45 : 0.75), 0.4);
      // Inside, the rain drums on the roof and the blades rub over the glass.
      ease(graph.roof.amount.gain, around.inside ? rain * (0.05 + 0.05 * Math.min(1, speed / 40)) : 0, 0.3);
      ease(graph.rotorGain.gain, clamp(finite(around.rotor), 0, 1) * (around.inside ? 0.25 : 0.55), 0.1);
      if (graph.rotorPanner.pan) ease(graph.rotorPanner.pan, clamp(finite(around.rotorSide), -0.9, 0.9), 0.1);
      ease(graph.wiper.amount.gain, 0.05 * clamp(finite(around.wiper), 0, 1), 0.04);
      // A racing engine hides the animals; they return when it calms down.
      const calm = 0.12 + 0.88 * Math.max(idleDuck, 1 - 1 / (1 + far / 30));
      ease(graph.nightGain.gain, around.night ? 0.75 * calm : 0, 0.3);
      ease(graph.birdsGain.gain, around.night ? 0 : 0.6 * calm * (1 - rain), 0.3);

      const brakeHeat = finite(state.brakeHeat);
      const braking = finite(state.braking);
      const squealAmt = brakeHeat > 0.35 && braking > 0.45 && speed > 5
        ? Math.min(1, (brakeHeat - 0.35) * 1.6) * braking * 0.032
        : 0;
      ease(graph.brakeSqueal.amount.gain, squealAmt, 0.05);
      ease(graph.brakeSqueal.tone.frequency, 3450 + speed * 28, 0.05);

      // Each tyre screams in proportion to its slip and the load pressing it into the road.
      let left = 0,
        right = 0;
      for (let i = 0; i < 4; i++) {
        const wheelSlip = clamp(finite(state.wheelSlip?.[i], slip), 0, 1);
        const wheelLoad = clamp(finite(state.wheelLoad?.[i], 0.25) * 4, 0, 1.8);
        const scrub = Math.max(0, wheelSlip - 0.16) * wheelLoad;
        if (i & 1) right += scrub;
        else left += scrub;
      }
      const scrub = rolling ? Math.min(1.4, (left + right) * 0.5) : 0;
      const chatter = Math.sin(now * 29) * 35;
      const skidLevel = scrub * (1 - grit * 0.85) * (1 - wetness * 0.72) * 0.26 * Math.min(1, speed / 4);
      const hasRealSkid = Boolean(activeFxLoops.skid);
      if (graph.skidPanner.pan) ease(graph.skidPanner.pan, ((right - left) / (left + right + 0.05)) * 0.6, 0.05);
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

      // The crash one-shot carries the hit; these layers only add the scrape while it lasts.
      const impact = clamp(finite(state.impact), 0, 1);
      ease(graph.thud.amount.gain, impact ** 2 * 0.3, 0.02);
      ease(graph.crunch.amount.gain, impact ** 1.6 * 0.16, 0.02);

      let brookLevel = 0;
      if (route?.brook && Number.isFinite(route.brook.distance)) {
        const brookDelta = distance - route.brook.distance;
        const distToBrook = Math.abs(brookDelta);
        if (distToBrook < 48) {
          brookLevel = (1 - distToBrook / 48) ** 1.5 * 0.055;
          if (graph.brookPanner.pan) ease(graph.brookPanner.pan, clamp(-brookDelta / 22, -0.85, 0.85), 0.1);
        }
      }
      const hasRealBrook = Boolean(activeFxLoops.brook);
      ease(graph.brook.amount.gain, hasRealBrook ? 0 : brookLevel, 0.12);
      if (hasRealBrook) ease(graph.realBrookGain.gain, brookLevel * 2.9, 0.12);

      // Rock walls and dense trees bounce the car back at you; open meadow stays dry.
      const country = route?.character?.(distance) ?? 0;
      const canyonBoost = country > 0.22 && country < 0.48 ? 0.1 : country > 0.48 && country < 0.74 ? 0.05 : 0;
      ease(graph.reverbSend.gain, clamp(0.04 + enclosure * 0.28 + canyonBoost, 0.04, 0.38), 0.35);

      // One-shot transients: crash, exhaust backfire bang, overrun burble, suspension bumps, pebbles, landing thump
      if (impact > 0.12 && impact > prevImpact + 0.08 && now - lastCrashAt > 0.15) {
        lastCrashAt = now;
        fireCrash(impact);
      }
      prevImpact = impact;

      const bf = finite(state.backfire);
      if (bf > 0.28 && bf > prevBackfire + 0.08 && now - lastBackfireAt > 0.11) {
        lastBackfireAt = now;
        fireBackfire(bf);
      }
      prevBackfire = bf;

      if (load < 0.14 && rpm > 2800 && speed > 8 && gear > 0 && now - lastOverrunAt > 0.095) {
        if (nextRand() < 0.38) {
          lastOverrunAt = now;
          fireOverrunPop();
        }
      }

      const bump = finite(state.bumpIntensity);
      if (bump > 0.42 && bump > prevBump + 0.14 && now - lastBumpAt > 0.12) {
        lastBumpAt = now;
        fireBump(bump);
      }
      prevBump = bump;

      const landing = finite(state.landingImpact);
      if (landing > 0.24 && landing > prevLanding + 0.08 && now - lastLandingAt > 0.18) {
        lastLandingAt = now;
        fireLanding(landing);
      }
      prevLanding = landing;

      if ((offRoad > 0.12 || slip > 0.38) && speed > 7 && now - lastPebbleAt > 0.065) {
        const intensity = Math.min(1, offRoad * 0.9 + slip * 0.55);
        if (nextRand() < 0.32 + intensity * 0.45) {
          lastPebbleAt = now;
          const panPos = Math.abs(offPan) > 0.12 ? offPan : (nextRand() - 0.5) * 1.1;
          firePebble(intensity, panPos);
        }
      }
    },
    dispose() {
      disposed = true;
      wantsSound = false;
      clearTimeout(sleepTimer);
      for (const wake of sleepWaiters.splice(0)) wake();
      return closeGraph();
    },
  };
}
