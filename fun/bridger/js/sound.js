/* Construction foley, vehicle engines and a recorded water impact. */
import { BURST_AT } from './celebration.js';

export function createSound() {
  const key = 'bridger-sound';
  let context = null, mix = null, master = null, noiseBuffer = null, engine = null, air = null;
  let splashBuffer = null, preparation = null, lastPlop = 0;
  const lastBreak = new Map();
  let enabled = true;
  let deviceUnavailable = false;
  try { enabled = localStorage.getItem(key) !== 'off'; } catch { /* private mode */ }

  const ensure = (resume = true) => {
    if (!context) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context || deviceUnavailable) return null;
      try {
        context = new Context();
        configureOutput();
      } catch {
        context?.close?.().catch(() => {});
        context = mix = master = null;
        deviceUnavailable = true;
        return null;
      }
    }
    if (resume && (context.state === 'suspended' || context.state === 'interrupted')) context.resume().catch(() => {});
    return context;
  };
  function configureOutput() {
    mix = context.createGain();
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 8;
    limiter.ratio.value = 8;
    master = context.createGain();
    master.gain.value = 0.74;
    mix.connect(limiter).connect(master).connect(context.destination);
    // Two quiet, dark reflections from the banks leave the hammer attack clear.
    for (const [seconds, level, pan] of [[0.078, 0.13, -0.65], [0.143, 0.08, 0.7]]) {
      const echo = context.createDelay();
      echo.delayTime.value = seconds;
      const air = context.createBiquadFilter();
      air.frequency.value = 1700;
      const amount = context.createGain();
      amount.gain.value = level;
      const side = context.createStereoPanner();
      side.pan.value = pan;
      mix.connect(echo).connect(air).connect(amount).connect(side).connect(limiter);
    }
  }
  const unlock = () => {
    if (enabled) {
      deviceUnavailable = false;
      ensure();
    }
  };
  /* One decaying partial. */
  const tone = ({ type = 'sine', freq = 440, to = null, duration = 0.1, gain = 0.2, at = 0, attack = 0.004, output, onEnd }) => {
    const c = enabled && ensure();
    if (!c) { onEnd?.(); return; }
    const t0 = c.currentTime + at;
    const osc = c.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, t0 + duration);
    const env = c.createGain();
    env.gain.setValueAtTime(0, t0);
    env.gain.linearRampToValueAtTime(gain, t0 + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(env);
    env.connect(output || mix);
    osc.onended = () => { osc.disconnect(); env.disconnect(); onEnd?.(); };
    osc.start(t0);
    osc.stop(t0 + duration + 0.05);
  };
  /* Filtered noise with an optional sweep of the filter. */
  const noise = ({ duration = 0.1, gain = 0.2, filter = 2000, to = null, q = 1, type = 'lowpass', at = 0, attack = 0.002, output, onEnd }) => {
    const c = enabled && ensure();
    if (!c || !noiseBuffer) { onEnd?.(); return; }
    const t0 = c.currentTime + at;
    const source = c.createBufferSource();
    source.buffer = noiseBuffer;
    source.playbackRate.value = 0.9 + Math.random() * 0.2;
    const biquad = c.createBiquadFilter();
    biquad.type = type;
    biquad.Q.value = q;
    biquad.frequency.setValueAtTime(filter, t0);
    if (to) biquad.frequency.exponentialRampToValueAtTime(to, t0 + duration);
    const env = c.createGain();
    env.gain.setValueAtTime(0, t0);
    env.gain.linearRampToValueAtTime(gain, t0 + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    source.connect(biquad).connect(env);
    env.connect(output || mix);
    source.onended = () => { source.disconnect(); biquad.disconnect(); env.disconnect(); onEnd?.(); };
    source.start(t0, Math.random());
    source.stop(t0 + duration + 0.05);
  };
  /* A struck object: a click of noise plus partials that ring down, higher
     ones faster. Each hit is detuned a little so repeats don't sound canned. */
  const strike = ({ partials, decay, gain, click = 3000, at = 0, pitch = 1 }) => {
    const detune = pitch * (0.96 + Math.random() * 0.08);
    noise({ duration: 0.03, gain: gain * 0.9, filter: click, type: 'bandpass', q: 0.8, at });
    partials.forEach(([ratio, level], i) => tone({
      freq: ratio * detune, duration: decay / (1 + i * 0.6), gain: gain * level, at,
    }));
  };
  // Calls are a few gliding whistles or pulses, kept well under the engine.
  const animals = {
    songbird({ output, gain }) {
      const key = 2300 + Math.random() * 1100, notes = 3 + Math.floor(Math.random() * 5);
      for (let i = 0, at = 0; i < notes; i++, at += 0.09 + Math.random() * 0.09) {
        const freq = key * [1, 1.125, 1.25, 1.5][Math.floor(Math.random() * 4)];
        tone({ freq, to: freq * (Math.random() < 0.5 ? 1.22 : 0.82), duration: 0.09, attack: 0.018, gain: 0.03 * gain, at, output });
      }
    },
    cuckoo({ output, gain }) {
      for (const at of [0, 0.95]) for (const [freq, wait] of [[698, 0], [554, 0.3]]) tone({ freq, to: freq * 0.98, duration: 0.3, attack: 0.05, gain: 0.035 * gain, at: at + wait, output });
    },
    hawk({ output, gain }) {
      tone({ type: 'triangle', freq: 2900, to: 1750, duration: 0.95, attack: 0.05, gain: 0.02 * gain, output });
      noise({ filter: 2900, to: 1800, type: 'bandpass', q: 9, duration: 0.95, attack: 0.05, gain: 0.05 * gain, output });
    },
    raven({ output, gain }) {
      for (const at of [0, 0.34, 0.68]) {
        tone({ type: 'sawtooth', freq: 430, to: 330, duration: 0.22, attack: 0.03, gain: 0.03 * gain, at, output });
        noise({ filter: 1300, type: 'bandpass', q: 3, duration: 0.2, attack: 0.03, gain: 0.12 * gain, at, output });
      }
    },
    cricket({ output, gain }) {
      for (let chirp = 0; chirp < 4; chirp++) for (let i = 0; i < 3; i++) tone({ freq: 4300, duration: 0.03, attack: 0.008, gain: 0.03 * gain, at: chirp * 0.36 + i * 0.045, output });
    },
    owl({ output, gain }) {
      for (const [at, duration] of [[0, 0.22], [0.36, 0.16], [0.56, 0.6]]) tone({ freq: 370, to: 340, duration, attack: 0.06, gain: 0.05 * gain, at, output });
    },
    gull({ output, gain }) {
      for (let i = 0; i < 4; i++) tone({ type: 'triangle', freq: 1500 - i * 40, to: 980, duration: 0.26, attack: 0.04, gain: 0.045 * gain, at: i * 0.3, output });
    },
    frog({ output, gain }) {
      for (let i = 0; i < 7; i++) tone({ type: 'triangle', freq: 620, to: 780, duration: 0.05, attack: 0.012, gain: 0.03 * gain, at: i * 0.075, output });
    },
    cicada({ output, gain }) {
      for (let i = 0; i < 26; i++) noise({ filter: 4600, type: 'bandpass', q: 6, duration: 0.04, attack: 0.012, gain: 0.14 * gain * Math.sin((i + 1) / 27 * Math.PI), at: i * 0.05, output });
    },
    bell({ output, gain }) {
      for (const at of [0, 1.1]) for (const [ratio, level, duration] of [[1, 1, 2.2], [2.4, 0.5, 1.2], [3.9, 0.2, 0.6]]) tone({ freq: 392 * ratio, duration, gain: 0.03 * gain * level, at, output });
    },
  };
  const WILDLIFE = {
    mesa: ['hawk', 'cricket'], snow: ['raven'], night: ['cricket', 'owl', 'cricket'], forest: ['songbird', 'cuckoo'],
    sandstone: ['hawk', 'songbird'], dunes: ['hawk', 'cicada'], city: ['bell', 'cricket'], desert: ['cicada', 'hawk'],
    meadow: ['songbird', 'cuckoo'], 'tropical-island': ['gull'], jungle: ['frog', 'songbird', 'cicada'], 'canadian-forest': ['songbird', 'raven'],
  };
  const WOOD = [[175, 0.8], [382, 0.5], [917, 0.32], [1570, 0.1]];
  const STONE = [[128, 0.9], [301, 0.55], [742, 0.3], [1190, 0.12]];
  const STEEL = [[233, 0.65], [536, 0.35], [859, 0.47], [872, 0.24], [2180, 0.22], [3270, 0.1]];
  // Sample the Karplus–Strong string at a few tensions up front. Playback
  // tunes the nearest note to the actual cable length.
  const cables = {
    place: { pitches: [75, 91, 110, 133, 160, 175], duration: 0.29 },
    snap: { pitches: [95], duration: 0.32 },
    creak: { pitches: [115, 130, 145], duration: 0.22 },
  };
  function makeString(c, pitch, duration) {
    const period = Math.round(c.sampleRate / pitch);
    const buffer = c.createBuffer(1, Math.ceil(c.sampleRate * duration), c.sampleRate);
    const data = buffer.getChannelData(0);
    const loss = Math.exp(-4 / (pitch * duration));
    let previous = 0;
    for (let i = 0; i < data.length; i++) {
      if (i < period) {
        previous = 0.5 * previous + 0.5 * (Math.random() * 2 - 1);
        data[i] = previous;
      } else {
        data[i] = loss * 0.5 * (data[i - period] + data[i - period + 1]);
      }
    }
    return buffer;
  }
  const pluck = (effect, pitch, gain, bend) => {
    const c = enabled && ensure();
    const notes = cables[effect].samples;
    if (!c || !notes) return;
    const note = notes.reduce((best, n) => Math.abs(n.pitch - pitch) < Math.abs(best.pitch - pitch) ? n : best);
    const source = c.createBufferSource();
    source.buffer = note.buffer;
    const tuning = pitch / note.pitch;
    source.playbackRate.setValueAtTime(tuning * bend, c.currentTime);
    source.playbackRate.setTargetAtTime(tuning, c.currentTime, 0.07);
    const volume = c.createGain();
    volume.gain.value = gain;
    source.connect(volume).connect(mix);
    source.start();
  };

  // Road engines fire uneven exhaust pulses over a four-stroke cycle. A
  // steam engine has four separate bursts of exhaust per wheel revolution.
  const MOTORS = {
    car: { kind: 'petrol', rate: 1 }, convoy: { kind: 'petrol', rate: 0.94 }, truck: { kind: 'diesel', rate: 1 },
    bus: { kind: 'diesel', rate: 1.12 }, rocket: { kind: 'diesel', rate: 0.8 }, train: { kind: 'steam', rate: 1 }, bike: { kind: 'freewheel', rate: 1 },
  };
  const motors = new Map();
  /* A bicycle's freewheel: a light, slightly uneven ticking of the pawls. */
  function makeFreewheel(c) {
    const ticks = 24, buffer = c.createBuffer(1, Math.round(c.sampleRate * 1.7), c.sampleRate), data = buffer.getChannelData(0);
    for (let k = 0; k < ticks; k++) {
      const start = Math.round((k + Math.random() * 0.06) * data.length / ticks), level = 0.7 + 0.3 * Math.random();
      for (let i = 0; i < c.sampleRate * 0.012 && start + i < data.length; i++) {
        data[start + i] = level * Math.exp(-i / (c.sampleRate * 0.0018)) * (Math.sin(i / c.sampleRate * 2 * Math.PI * 2350) + 0.5 * (Math.random() * 2 - 1));
      }
    }
    return buffer;
  }
  function makeMotor(c, kind) {
    if (kind === 'freewheel') return makeFreewheel(c);
    const steam = kind === 'steam', diesel = kind === 'diesel';
    const pulses = diesel ? 6 : 4;
    const cycles = steam ? 3 : 12;
    const cycleTime = steam ? 1.12 : diesel ? 0.113 : 0.068;
    const samples = Math.round(c.sampleRate * cycleTime * cycles);
    const buffer = c.createBuffer(1, samples, c.sampleRate);
    const data = buffer.getChannelData(0);
    let breath = 0;
    for (let i = 0; i < samples; i++) {
      const cycle = i / samples * cycles;
      const firing = cycle * pulses;
      const stroke = Math.floor(firing);
      const phase = firing - stroke;
      const attack = Math.min(1, phase * (steam ? 12 : 25));
      const accent = 0.8 + 0.2 * Math.cos(stroke % pulses * 2 * Math.PI / pulses);
      const envelope = attack * Math.exp(-(steam ? 6 : 5) * phase) * accent;
      breath = 0.72 * breath + 0.28 * (Math.random() * 2 - 1);
      if (steam) {
        data[i] = envelope * (2.7 * breath + 0.3 * Math.sin(phase * 65));
      } else {
        const exhaust = Math.sin(phase * 2 * Math.PI) + 0.4 * Math.sin(phase * 4 * Math.PI);
        const crank = Math.sin(cycle * 2 * Math.PI);
        data[i] = envelope * (exhaust + (diesel ? 0.78 : 0.28) * breath) + 0.1 * crank;
      }
    }
    return buffer;
  }
  function stopEngine() {
    if (!engine) return;
    const active = engine;
    engine = null;
    const now = context.currentTime;
    // Release even when a player presses Stop at full volume. Ten time
    // constants take the waveform below -86 dB before the sources end.
    active.gain.gain.setTargetAtTime(0, now, 0.02);
    let failed = false;
    try { active.motor.stop(now + 0.2); } catch { failed = true; }
    try { active.rolling.stop(now + 0.2); } catch { failed = true; }
    if (failed) {
      active.motor.disconnect();
      active.exhaust.disconnect();
      active.motorGain.disconnect();
      active.rolling.disconnect();
      active.surface.disconnect();
      active.rollingGain.disconnect();
      active.gain.disconnect();
      active.position.disconnect();
    }
  }
  /* The river, the wind and the ground during a crossing. */
  function startAir(c) {
    const layer = (type, frequency, q, rate) => {
      const source = c.createBufferSource(), filter = c.createBiquadFilter(), gain = c.createGain();
      source.buffer = noiseBuffer; source.loop = true; source.playbackRate.value = rate;
      filter.type = type; filter.frequency.value = frequency; filter.Q.value = q;
      gain.gain.value = 0;
      source.connect(filter).connect(gain).connect(mix);
      source.start(0, Math.random());
      return { source, filter, gain };
    };
    return { river: layer('bandpass', 620, 0.5, 0.62), wind: layer('bandpass', 420, 2.6, 0.8), quake: layer('lowpass', 95, 0.9, 0.5) };
  }
  function stopAir() {
    if (!air) return;
    const now = context.currentTime;
    for (const { source, filter, gain } of Object.values(air)) {
      gain.gain.setTargetAtTime(0, now, 0.12);
      try { source.stop(now + 1.2); } catch { source.disconnect(); filter.disconnect(); gain.disconnect(); }
    }
    air = null;
  }
  // A muted game or refused output device can prepare its buffers offline.
  // They can be played by a different AudioContext when sound is unlocked.
  async function prepareAudio() {
    let c = enabled && ensure(false);
    if (!c) {
      const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!Offline) return;
      try { c = new Offline(1, 1, 44100); } catch { return; }
    }
    noiseBuffer = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    for (const kind of ['petrol', 'diesel', 'steam', 'freewheel']) motors.set(kind, makeMotor(c, kind));
    for (const cable of Object.values(cables)) {
      cable.samples = cable.pitches.map(pitch => ({ pitch, buffer: makeString(c, pitch, cable.duration) }));
    }
    const url = new URL('../assets/splash.mp3', import.meta.url);
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetch(url);
        if (!response.ok) throw new Error('Splash unavailable');
        splashBuffer = await c.decodeAudioData(await response.arrayBuffer());
        return;
      } catch {
        if (!navigator.onLine) break;
        // The prepared noise envelope supplies the impact if the recording fails.
      }
    }
  }
  const tap = (pattern) => { try { navigator.vibrate?.(pattern); } catch { /* not allowed */ } };

  return {
    get enabled() { return enabled; },
    toggle() {
      enabled = !enabled;
      try { localStorage.setItem(key, enabled ? 'on' : 'off'); } catch { /* private mode */ }
      if (enabled) unlock();
      else { stopEngine(); stopAir(); }
      if (master) master.gain.setTargetAtTime(enabled ? 0.74 : 0, context.currentTime, 0.008);
      return enabled;
    },
    unlock,
    preload() {
      // Playback is optional when a device refuses sound buffers.
      return preparation ??= prepareAudio().catch(() => {});
    },
    /* A plank knocked into place, a girder bolted on, a cable pulled taut. */
    place(mat, length = 3) {
      const pitch = Math.max(0.65, Math.min(1.45, Math.sqrt(3 / length)));
      if (mat === 'steel') {
        // The bolt seats against the flange, then the heavier hammer lands.
        strike({ partials: STEEL, decay: 0.11, gain: 0.09, click: 4600, pitch });
        strike({ partials: STEEL, decay: 0.85, gain: 0.23, click: 3300, pitch, at: 0.063 });
      } else if (mat === 'cable') {
        pluck('place', (115 + Math.random() * 5) * pitch, 0.18, 0.985);
        noise({ duration: 0.025, gain: 0.045, filter: 1050, type: 'bandpass', q: 0.8 });
      } else if (mat === 'stone') {
        // The block grinds into its mortar, then settles with a dull knock.
        noise({ duration: 0.13, gain: 0.13, filter: 1300, to: 420, type: 'bandpass', q: 0.9, attack: 0.03 });
        strike({ partials: STONE, decay: 0.13, gain: 0.4, click: 1900, pitch, at: 0.085 });
        tone({ freq: 74, to: 48, duration: 0.16, gain: 0.24, at: 0.085 });
      } else if (mat === 'road') {
        noise({ duration: 0.15, filter: 1700, to: 230, gain: 0.45 });
        tone({ freq: 116, to: 57, duration: 0.18, gain: 0.27 });
      } else {
        noise({ duration: 0.055, gain: 0.23, filter: 3700, to: 880, type: 'bandpass' });
        strike({ partials: WOOD, decay: 0.19, gain: 0.36, click: 1350, pitch });
        strike({ partials: WOOD, decay: 0.085, gain: 0.1, click: 1700, pitch, at: 0.076 });
      }
      tap(8);
    },
    erase() {
      noise({ duration: 0.22, gain: 0.12, filter: 3000, to: 500, type: 'bandpass', q: 1.5 });
      strike({ partials: [[180, 1], [410, 0.4]], decay: 0.12, gain: 0.1, click: 900, at: 0.02 });
    },
    buzz() {
      strike({ partials: [[120, 1], [250, 0.3]], decay: 0.12, gain: 0.16, click: 500 });
      strike({ partials: [[100, 1], [210, 0.3]], decay: 0.14, gain: 0.14, click: 400, at: 0.11 });
      tap([14, 30, 14]);
    },
    /* A member giving way: wood splinters with a crackle, steel shears with
       a ringing bang, a cable whips. */
    snap(mat) {
      const c = enabled && ensure();
      if (!c || c.currentTime - (lastBreak.get(mat) ?? -1) < 0.09) return;
      lastBreak.set(mat, c.currentTime);
      if (mat === 'steel' || mat === 'road') {
        noise({ duration: 0.35, gain: 0.35, filter: 2500, to: 600, type: 'bandpass', q: 0.7 });
        strike({ partials: STEEL, decay: 1.2, gain: 0.14, click: 4000 });
        tone({ freq: 90, to: 45, duration: 0.4, gain: 0.25 });
      } else if (mat === 'stone') {
        tone({ freq: 82, to: 38, duration: 0.45, gain: 0.34 });
        for (let i = 0; i < 9; i++) strike({ partials: STONE, decay: 0.07, gain: 0.2 / (1 + i * 0.35), click: 1600, pitch: 0.8 + Math.random() * 0.7, at: i * 0.035 + Math.random() * 0.03 });
        noise({ duration: 0.6, gain: 0.16, filter: 1500, to: 260, attack: 0.03 });
      } else if (mat === 'cable') {
        pluck('snap', 95, 0.35, 1.22);
        noise({ duration: 0.12, gain: 0.13, filter: 2600, to: 700, type: 'bandpass', q: 1 });
      } else {
        for (let i = 0; i < 6; i++) noise({ duration: 0.04 + Math.random() * 0.05, gain: 0.25, filter: 1500 + Math.random() * 2500, type: 'bandpass', q: 2, at: i * (0.015 + Math.random() * 0.03) });
        tone({ freq: 120, to: 55, duration: 0.3, gain: 0.25 });
      }
      tap(25);
    },
    /* A stressed joint slips in a cluster of tiny, uneven stick-slip knocks. */
    creak(level, mat) {
      const start = 115 + Math.random() * 30;
      if (mat === 'cable') {
        pluck('creak', start, 0.1 * level, 1.025);
        return;
      }
      for (let i = 0; i < 5; i++) {
        const at = i * 0.026 + i * i * 0.003 + Math.random() * 0.008;
        const pitch = start - i * 5;
        tone({ freq: pitch, to: pitch * 0.85, duration: 0.056, gain: 0.115 * level, at });
        noise({ filter: mat === 'steel' ? 2100 : 960, q: 2.5, type: 'bandpass', duration: 0.06, gain: 0.17 * level, at });
      }
    },
    splash(massKg = 1500, speed = 5, pan = 0) {
      const c = enabled && ensure();
      if (!c) return;
      const weight = Math.max(0, Math.min(1, Math.log2(massKg / 1500) / 3));
      const impact = Math.max(0.4, Math.min(1, speed / 7));
      if (!splashBuffer) {
        noise({ duration: 0.27, gain: 0.65 * impact, filter: 680, to: 150, attack: 0.008 });
        noise({ duration: 0.75, gain: 0.32 * impact, filter: 3600, to: 570, attack: 0.04, at: 0.025 });
        return;
      }
      const source = c.createBufferSource();
      source.buffer = splashBuffer;
      source.playbackRate.value = 0.94 - 0.22 * weight;
      const volume = c.createGain();
      volume.gain.value = (0.63 + 0.15 * weight) * impact;
      const position = c.createStereoPanner();
      position.pan.value = pan;
      source.connect(volume).connect(position).connect(mix);
      source.start();
    },
    /* A piece of wreckage dropping into the river. */
    plop() {
      if (!enabled || !context || context.currentTime - lastPlop < 0.09) return;
      lastPlop = context.currentTime;
      noise({ duration: 0.16, gain: 0.18, filter: 1500, to: 420, attack: 0.01 });
      tone({ freq: 210 + Math.random() * 120, to: 520, duration: 0.09, gain: 0.09, at: 0.05 });
    },
    /* A boulder: the blow, then its pieces rattling away. */
    rock() {
      tone({ freq: 95, to: 34, duration: 0.5, gain: 0.4 });
      noise({ duration: 0.18, gain: 0.4, filter: 1400, to: 260 });
      for (let i = 0; i < 6; i++) noise({ duration: 0.07, gain: 0.13 * (1 - i / 7), filter: 1900 - i * 190, to: 500, at: 0.12 + i * 0.075 + Math.random() * 0.04 });
    },
    /* The whistle of a boulder on its way down. */
    rockFall() {
      tone({ freq: 1250, to: 480, duration: 1.35, gain: 0.07, attack: 0.5 });
      noise({ duration: 1.35, gain: 0.1, filter: 2600, to: 900, q: 3, type: 'bandpass', attack: 0.7 });
    },
    /* A wreck hitting the ground or the river bed. */
    thud(strength = 1) {
      tone({ freq: 80, to: 40, duration: 0.35, gain: 0.3 * strength });
      noise({ duration: 0.25, gain: 0.25 * strength, filter: 900, to: 200 });
      strike({ partials: STEEL, decay: 0.5, gain: 0.05 * strength, click: 2500, at: 0.01 });
    },
    /* Match the motor and rolling sounds to the vehicle's position and
       load. The wheels mark each actual deck joint as an axle crosses it. */
    engine(on, car, pan = 0, level = 1) {
      level = Math.max(0, Math.min(1, level));
      const c = on && enabled && level > 0 && motors.size && ensure();
      if (!c) { stopEngine(); return; }
      const { kind, rate } = MOTORS[car.id];
      const train = kind === 'steam', bike = kind === 'freewheel';
      const now = c.currentTime;
      if (!engine) {
        const gain = c.createGain();
        gain.gain.value = 0;
        const position = c.createStereoPanner();
        position.pan.value = pan;
        gain.connect(position).connect(mix);
        const motorGain = c.createGain();
        motorGain.gain.value = train ? 0.42 : bike ? 0.1 : 0.28;
        motorGain.connect(gain);

        const motor = c.createBufferSource();
        motor.buffer = motors.get(kind);
        motor.loop = true;
        const exhaust = c.createBiquadFilter();
        exhaust.frequency.value = train ? 2300 : bike ? 6000 : 820;
        exhaust.Q.value = 0.65;
        motor.connect(exhaust).connect(motorGain);
        const rolling = c.createBufferSource();
        rolling.buffer = noiseBuffer;
        rolling.loop = true;
        const surface = c.createBiquadFilter();
        surface.type = 'bandpass';
        surface.frequency.value = train ? 1540 : 490;
        surface.Q.value = 0.7;
        const rollingGain = c.createGain();
        rollingGain.gain.value = bike ? 0.05 : 0.15;
        rolling.connect(surface).connect(rollingGain).connect(motorGain);
        motor.start();
        rolling.start();
        engine = { gain, position, motor, exhaust, motorGain, rolling, surface, rollingGain, started: now, beams: car.axles.map(a => a.beam) };
      }
      const front = car.axles[0], rear = car.axles.at(car.id === 'truck' || car.id === 'rocket' ? -1 : 1);
      const grade = (front.y - rear.y) / Math.max(1, front.x - rear.x);
      const load = Math.max(-0.3, Math.min(0.45, grade));
      const throttle = Math.min(1, (now - engine.started) / 0.85);
      engine.motor.playbackRate.setTargetAtTime(train || bike ? 1 : rate * (0.78 + throttle * 0.24 + load * 0.5), now, 0.09);
      const cutoff = train ? 2200 : bike ? 6000 : (kind === 'diesel' ? 820 : 1100) * (1 + load);
      engine.exhaust.frequency.setTargetAtTime(cutoff * (0.65 + 0.35 * level), now, 0.09);
      engine.position.pan.setTargetAtTime(pan, now, 0.06);
      engine.gain.gain.setTargetAtTime(level, now, 0.07);
      engine.rollingGain.gain.setTargetAtTime((front.beam < 0 ? 0.23 : 0.11) * (bike ? 0.4 : 1), now, 0.06);
      car.axles.forEach((axle, i) => {
        if (axle.beam >= 0 && axle.beam !== engine.beams[i]) {
          tone({ freq: train ? 420 : 97, to: train ? 365 : 64, gain: train ? 0.075 : bike ? 0.012 : 0.06, duration: 0.052, output: engine.gain });
          noise({ filter: train ? 2900 : 870, to: 620, type: 'bandpass', duration: 0.045, gain: train ? 0.19 : bike ? 0.035 : 0.11, output: engine.gain });
        }
        engine.beams[i] = axle.beam;
      });
    },
    /* Weather and water, heard only while a test runs. `push` is the
       hazard's current push from the simulation. */
    weather(on, push) {
      const c = on && enabled && noiseBuffer && ensure();
      if (!c) { stopAir(); return; }
      air ??= startAir(c);
      const now = c.currentTime, gust = push?.wind ? push.gust : 0;
      air.river.gain.gain.setTargetAtTime(0.035, now, 0.6);
      air.wind.gain.gain.setTargetAtTime(0.02 + 0.34 * gust * gust, now, 0.18);
      air.wind.filter.frequency.setTargetAtTime(330 + 520 * gust, now, 0.22);
      air.quake.gain.gain.setTargetAtTime(1.5 * (push?.swell ?? 0), now, 0.08);
    },
    /* One call from whatever lives in this landscape. */
    wildlife(theme) {
      const c = enabled && ensure();
      if (!c) return;
      const calls = WILDLIFE[theme] ?? ['songbird'], call = calls[Math.floor(Math.random() * calls.length)];
      const far = c.createBiquadFilter(), side = c.createStereoPanner();
      far.frequency.value = 5200;
      side.pan.value = Math.random() * 1.6 - 0.8;
      far.connect(side).connect(mix);
      animals[call]({ output: far, gain: 0.8 + Math.random() * 0.7 });
    },
    /* Oil under pressure while the pistons move for `seconds`. */
    hydraulics(seconds) {
      noise({ duration: seconds, gain: 0.13, filter: 420, to: 640, type: 'bandpass', q: 1.6, attack: 0.5 });
      tone({ type: 'sawtooth', freq: 62, to: 84, duration: seconds, gain: 0.05, attack: 0.6 });
      noise({ duration: 0.5, gain: 0.1, filter: 3000, to: 900, type: 'bandpass', at: seconds - 0.2 });
    },
    launch() {
      noise({ duration: 4.4, gain: 0.5, filter: 130, to: 420, at: 0, attack: 0.7 });
      noise({ duration: 3.8, gain: 0.09, filter: 900, to: 240, type: 'bandpass', q: 0.6, at: 0.5, attack: 0.5 });
    },
    /* A crack, then a long roll that arrives `delay` seconds after the flash. */
    thunder(delay) {
      noise({ duration: 0.5, gain: 0.16, filter: 1500, to: 180, at: delay });
      for (const [at, duration, gain, filter] of [[0.05, 1.5, 0.5, 210], [0.6, 1.9, 0.36, 150], [1.5, 2.4, 0.22, 110]]) {
        noise({ duration, gain, filter, to: 60, at: delay + at, attack: 0.12 });
      }
    },
    /* Each vehicle says hello as it sets off and as it reaches the far bank. */
    horn(id, pan = 0) {
      const c = enabled && ensure();
      if (!c) return;
      const position = c.createStereoPanner?.();
      if (position) {
        position.pan.value = pan;
        position.connect(mix);
      }
      const out = position || mix;
      let pendingNodes = 0;
      const done = () => {
        if (--pendingNodes === 0 && position) position.disconnect();
      };
      const chord = (notes, at, duration, gain, type = 'sawtooth', cutoff = 1500) => {
        const filter = c.createBiquadFilter();
        filter.frequency.value = cutoff;
        filter.connect(out);
        let chordLeft = notes.length;
        for (const freq of notes) {
          const osc = c.createOscillator(), env = c.createGain(), t0 = c.currentTime + at;
          osc.type = type; osc.frequency.value = freq;
          env.gain.setValueAtTime(0, t0);
          env.gain.linearRampToValueAtTime(gain / notes.length, t0 + 0.025);
          env.gain.setValueAtTime(gain / notes.length, t0 + duration);
          env.gain.linearRampToValueAtTime(0, t0 + duration + 0.07);
          osc.connect(env).connect(filter);
          pendingNodes++;
          osc.onended = () => {
            osc.disconnect();
            env.disconnect();
            if (--chordLeft === 0) filter.disconnect();
            done();
          };
          osc.start(t0); osc.stop(t0 + duration + 0.1);
        }
      };
      if (id === 'train') {
        for (const [at, duration] of [[0, 0.22], [0.34, 0.62]]) {
          chord([466, 554, 698], at, duration, 0.16, 'triangle', 2600);
          pendingNodes++;
          noise({ duration: duration + 0.1, gain: 0.035, filter: 2400, type: 'bandpass', q: 1.2, at, attack: 0.03, output: out, onEnd: done });
        }
      } else if (id === 'bike') {
        for (const at of [0, 0.09, 0.18, 0.42, 0.51, 0.6]) for (const [freq, gain] of [[2093, 0.05], [3322, 0.03], [5030, 0.012]]) {
          pendingNodes++;
          tone({ freq, duration: 0.42, gain, at, output: out, onEnd: done });
        }
      } else if (id === 'ship') chord([98, 147, 196], 0, 1.1, 0.2, 'sawtooth', 520);
      else if (id === 'truck' || id === 'rocket') chord(id === 'rocket' ? [139, 175, 208] : [185, 233], 0, 0.42, 0.13, 'sawtooth', 900);
      else for (const [at, duration] of id === 'bus' ? [[0, 0.34]] : [[0, 0.09], [0.17, 0.16]]) chord(id === 'bus' ? [294, 370] : [392, 494], at, duration, 0.1);
    },
    star(index) {
      const freq = [659.25, 830.61, 987.77][index];
      for (const [ratio, gain, duration] of [[1, 0.13, 0.9], [2.76, 0.03, 0.4], [5.4, 0.012, 0.2]]) tone({ freq: freq * ratio, gain, duration });
      tap(12);
    },
    win() {
      // Small bell attacks follow the light across the span. The high note
      // and a soft paper pop land together when the two banks' lights meet.
      for (const [at, freq] of [[0, 523.25], [0.16, 659.25], [0.35, 783.99], [BURST_AT, 1046.5]]) {
        tone({ freq, duration: 1.1, gain: 0.085, at });
        tone({ freq: freq * 2.76, duration: 0.35, gain: 0.018, at });
      }
      noise({ duration: 0.16, gain: 0.12, filter: 2100, to: 480, at: BURST_AT });
      [261.63, 392, 493.88, 659.25].forEach((freq) => tone({ type: 'triangle', freq, duration: 1.55, gain: 0.045, at: BURST_AT, attack: 0.06 }));
      tap([14, BURST_AT * 1000 - 14, 32]);
      // Four people clapping, each in their own rhythm.
      for (let person = 0; person < 4; person++) {
        const beat = 0.17 + person * 0.013, pitch = 1000 + person * 330;
        for (let at = person * 0.07; at < 1.9; at += beat * (0.92 + Math.random() * 0.16)) {
          noise({ duration: 0.045, gain: 0.075 * Math.min(1, (2.1 - at) * 1.1), filter: pitch, type: 'bandpass', q: 1.4, at: BURST_AT + at });
        }
      }
    },
    fail() {
      [392, 349.23, 293.66, 246.94].forEach((freq, i) => tone({ type: 'triangle', freq, to: freq * 0.97, duration: 0.45, gain: 0.08, at: 0.3 + i * 0.17 }));
    },
  };
}
