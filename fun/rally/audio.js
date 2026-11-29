// A single oscillator cycle spans two crank revolutions. Each pulse is an
// exhaust event. Unequal header lengths give the boxer its offbeat rumble.
const ENGINES = {
  subaru: { phase: [0, 0.19, 0.50, 0.69], level: [1, 0.82, 0.97, 0.79], intake: 360 },
  lancia: { phase: [0, 0.25, 0.50, 0.75], level: [1, 0.89, 0.96, 0.86], intake: 460 },
  audi: { phase: [0, 0.20, 0.40, 0.60, 0.80], level: [1, 0.92, 0.84, 0.94, 0.87], intake: 420 }
};

function exhaustWave(ctx, engine, inlet) {
  const real = new Float32Array(81), imag = new Float32Array(81);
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

function buildGraph(ctx) {
  const oscillators = [], buffers = [];
  function gain(destination, initial) {
    const node = ctx.createGain();
    node.gain.value = initial;
    node.connect(destination);
    return node;
  }
  function filter(destination, type, cutoff, q) {
    const node = ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = cutoff;
    node.Q.value = q;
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
  compressor.ratio.value = 3;
  compressor.connect(master);
  const exhaustGain = gain(compressor, 0.31);
  const exhaustFilter = filter(exhaustGain, 'lowpass', 1400, 0.70);
  const exhaust = oscillator(exhaustFilter, 8.17, 'sine');
  const intakeGain = gain(compressor, 0.12);
  const intakeFilter = filter(intakeGain, 'bandpass', 560, 0.82);
  const intake = oscillator(intakeFilter, 8.17, 'sine');

  // A long seeded noise loop feeds the turbo, tyres, body strikes and slipstream.
  const noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 2.77), ctx.sampleRate);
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
  function noiseBand(type, cutoff, q) {
    const amount = gain(compressor, 0);
    const tone = filter(amount, type, cutoff, q);
    noiseSource.connect(tone);
    return { amount, tone };
  }
  const gravel = noiseBand('bandpass', 670, 0.8);
  const wind = noiseBand('lowpass', 450, 0.4);
  const turbo = noiseBand('bandpass', 2100, 2.5);
  const thud = noiseBand('lowpass', 195, 1);
  const skidGain = gain(compressor, 0);
  const skid = oscillator(skidGain, 750, 'triangle');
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
    master, exhaustGain, exhaustFilter, exhaust, intakeGain, intakeFilter, intake,
    gravel, wind, turbo, thud, skidGain, skid, turboGain, turboTone, waves,
    sources: [...oscillators, ...buffers]
  };
}

export function createAudio() {
  let ctx, graph, connecting;
  let wantsSound = false, useSilentSink = true;
  let muted = false, disposed = false, carId, lastGear, previousLoad = 0, release = 0, lastUpdate = 0;
  function ease(param, value, seconds = 0.055) {
    param.setTargetAtTime(value, ctx.currentTime, seconds);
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
    graph.master.disconnect();
    for (const source of graph.sources) source.stop();
    graph = null;
    carId = undefined;
    lastUpdate = previousLoad = release = 0;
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
  async function resume() {
    if (disposed) return;
    wantsSound = true;
    if (muted) return;
    if (!ctx) {
      const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Context) return;
      openGraph(Context);
      if (ctx.sinkId?.type === 'none') {
        ctx.resume().catch(() => {});
        connecting = connectDefault(ctx, Context).finally(() => { connecting = undefined; });
      }
    }
    if (connecting) await connecting;
    if (!wantsSound || muted || disposed || !ctx) return;
    ease(graph.master.gain, 0.68, 0.025);
    return ctx.resume();
  }

  return {
    resume,
    unlockOnInput() {
      // A browser that blocked playback at launch can resume directly inside
      // the next driving gesture. Paused and muted sessions stay silent.
      if (wantsSound && !muted && (ctx?.state === 'suspended' || ctx?.state === 'interrupted'))
        ctx.resume().catch(() => {});
    },
    setMuted(value) {
      muted = !!value;
      if (graph) ease(graph.master.gain, muted ? 0 : 0.68, 0.025);
      if (!muted && wantsSound) resume().catch(() => {});
    },
    suspend() {
      wantsSound = false;
      return ctx && ctx.state !== 'closed' ? ctx.suspend() : Promise.resolve();
    },
    update(state, input, stage) {
      if (!graph || ctx.state !== 'running') return;
      const now = ctx.currentTime;
      const dt = Math.min(0.12, Math.max(0, now - lastUpdate));
      lastUpdate = now;
      const id = ENGINES[state.carId] ? state.carId : 'subaru';
      if (id !== carId) {
        carId = id;
        graph.exhaust.setPeriodicWave(graph.waves[id][0]);
        graph.intake.setPeriodicWave(graph.waves[id][1]);
        lastGear = state.gear;
        previousLoad = 0;
        release = 0;
      }
      const load = state.engineLoad ?? input.throttle;
      const rpm = state.rpm;
      const speed = Math.abs(state.speed);
      const surface = state.surface || stage.surface?.toLowerCase();
      const grit = Math.max(state.offRoad || 0, surface === 'gravel' ? 0.95 : surface === 'broken tarmac' ? 0.38 : 0.10);
      const boost = state.boost ?? Math.min(1, Math.max(0, (rpm - 1900) / 3700));
      const rolling = Math.min(1, speed / 28);
      const slip = state.slip || 0;
      const flutter = Math.sin(now * 15.7) * 0.0015 + Math.sin(now * 8.1) * 0.002;
      const frequency = rpm / 120 * (1 + flutter);
      ease(graph.exhaust.frequency, frequency, 0.026);
      ease(graph.intake.frequency, frequency, 0.025);
      ease(graph.exhaustGain.gain, 0.25 + 0.40 * load);
      ease(graph.exhaustFilter.frequency, 460 + rpm * 0.19 + 1650 * load);
      ease(graph.intakeGain.gain, 0.15 + 0.28 * load);
      ease(graph.intakeFilter.frequency, ENGINES[id].intake + rpm * 0.105 + 160 * load);
      if (state.gear !== lastGear || previousLoad - load > 0.35) release = Math.max(release, previousLoad * boost);
      release *= Math.exp(-dt * 8);
      previousLoad = load;
      lastGear = state.gear;
      ease(graph.turbo.amount.gain, (0.030 * load + release * 0.20) * boost);
      ease(graph.turbo.tone.frequency, 1600 + 1100 * boost + 650 * release);
      ease(graph.turboTone.frequency, 940 + 1150 * boost, 0.15);
      ease(graph.turboGain.gain, 0.009 * load * boost, 0.14);
      const gravelPulse = 0.87 + 0.13 * Math.sin(state.wheelSpin * 0.41);
      ease(graph.gravel.amount.gain, rolling * (0.09 + 0.24 * grit + 0.26 * slip) * gravelPulse);
      ease(graph.gravel.tone.frequency, 410 + 520 * grit + speed * 4);
      ease(graph.wind.amount.gain, Math.min(0.19, (speed / 48) ** 2 * 0.12));
      ease(graph.wind.tone.frequency, 350 + speed * 10);
      ease(graph.skid.frequency, 650 + 410 * slip + 35 * Math.sin(now * 27));
      ease(graph.skidGain.gain, Math.max(0, slip - 0.20) * (1 - grit * 0.88) * 0.13, 0.035);
      ease(graph.thud.amount.gain, (state.impact || 0) ** 2 * 0.95, 0.015);
    },
    dispose() {
      disposed = true;
      wantsSound = false;
      return closeGraph();
    }
  };
}
