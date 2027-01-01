/* Sound for the puzzles: no files, nothing to load. Every world has its own
   instrument, key and quiet music, and the moves are played on the same
   instrument in the same key, so a run of moves is part of the tune.

   Each instrument is worked out once, as a short recording, and a note is
   that recording played faster or slower. The context opens on the first
   gesture, as browsers require, and sleeps while the page is hidden. */
import { fallAt } from './themes.js';

const STORAGE_KEY = 'puzzle-sound';
const MODES = ['all', 'effects', 'off'];

/* Partials as [ratio, loudness, seconds until it has faded to a third]. */
const VOICES = {
  marimba: [[1, 1, 0.24], [3.93, 0.32, 0.07], [9.2, 0.12, 0.03]],
  glass: [[1, 1, 0.7], [2.01, 0.28, 0.5], [2.76, 0.22, 0.36], [5.4, 0.1, 0.16]],
  musicBox: [[1, 1, 0.5], [3, 0.24, 0.25], [6.27, 0.2, 0.1], [9.1, 0.08, 0.05]],
  tankDrum: [[1, 1, 0.55], [2, 0.4, 0.34], [2.98, 0.2, 0.2], [4.1, 0.08, 0.1]],
  kalimba: [[1, 1, 0.36], [2.02, 0.2, 0.2], [5.4, 0.22, 0.05], [8.9, 0.1, 0.02]],
  toyPiano: [[1, 1, 0.3], [2.98, 0.35, 0.14], [5.9, 0.22, 0.06], [8.2, 0.1, 0.03]],
  vibes: [[1, 1, 0.6], [2, 0.12, 0.4], [3.98, 0.3, 0.2], [9.9, 0.05, 0.04]],
  star: [[1, 0.8, 0.8], [1.004, 0.6, 0.8], [2.003, 0.25, 0.6], [4.01, 0.08, 0.3]],
};
const BASE = 523.25;
/* The rate of the recordings, which are made before there is a context to ask. */
const RATE = 44100;
const MAJOR = [0, 2, 4, 7, 9], MINOR = [0, 3, 5, 7, 10];
/* `root` is a MIDI note, `chords` are semitones from it, one a bar.
   `beat` is how much of the soft drum there is, `bed` the noise of the
   place: its filter, its loudness and how slowly it comes and goes. */
const MUSIC = {
  jungle: { voice: 'marimba', root: 60, scale: MAJOR, chords: [[0, 4, 7], [-3, 0, 4], [-7, -3, 0], [-5, -1, 2]], bpm: 104, beat: 0.8, bed: ['bandpass', 5200, 0.012, 0.31] },
  ocean: { voice: 'glass', root: 58, scale: MAJOR, chords: [[0, 4, 7], [-7, -3, 0], [-3, 0, 4], [-7, -3, 2]], bpm: 72, beat: 0, bed: ['lowpass', 480, 0.11, 0.11] },
  arctic: { voice: 'musicBox', root: 62, scale: MAJOR, chords: [[-3, 0, 4], [-7, -3, 0], [0, 4, 7], [-5, -1, 2]], bpm: 80, beat: 0, bed: ['bandpass', 760, 0.05, 0.07] },
  industrial: { voice: 'tankDrum', root: 57, scale: MINOR, chords: [[0, 3, 7], [0, 3, 7], [-4, 0, 3], [-2, 2, 5]], bpm: 96, beat: 1, bed: ['lowpass', 150, 0.12, 0.19] },
  volcano: { voice: 'kalimba', root: 55, scale: MINOR, chords: [[0, 3, 7], [-4, 0, 3], [3, 7, 10], [-2, 2, 5]], bpm: 88, beat: 0.9, bed: ['lowpass', 210, 0.16, 0.13] },
  moon: { voice: 'star', root: 59, scale: MINOR, chords: [[0, 3, 7], [-4, 0, 3], [-2, 2, 5], [0, 3, 10]], bpm: 62, beat: 0, bed: ['bandpass', 320, 0.02, 0.05] },
  candy: { voice: 'toyPiano', root: 64, scale: MAJOR, chords: [[0, 4, 7], [-5, -1, 2], [-3, 0, 4], [-7, -3, 0]], bpm: 112, beat: 0.7, bed: ['bandpass', 3400, 0.006, 0.17] },
  spooky: { voice: 'vibes', root: 57, scale: [0, 2, 3, 7, 8], chords: [[0, 3, 7], [-4, 0, 3], [-7, -4, 0], [-5, -1, 2]], bpm: 92, beat: 0.6, bed: ['bandpass', 420, 0.05, 0.09] },
};
/* What a buddy says when it is poked: slides of [wave, from, to, seconds, gain, start]. */
MUSIC.jungle.cry = [['triangle', 170, 290, 0.07, 0.4, 0], ['triangle', 160, 380, 0.13, 0.4, 0.1]];
MUSIC.ocean.cry = [['sine', 300, 900, 0.08, 0.3, 0], ['sine', 400, 1200, 0.08, 0.26, 0.1], ['sine', 340, 1000, 0.1, 0.24, 0.19]];
MUSIC.arctic.cry = [['triangle', 700, 1150, 0.09, 0.22, 0], ['triangle', 1050, 640, 0.15, 0.22, 0.11]];
MUSIC.industrial.cry = [['square', 880, 880, 0.06, 0.07, 0], ['square', 1320, 1320, 0.06, 0.07, 0.08], ['square', 660, 990, 0.12, 0.07, 0.16]];
MUSIC.volcano.cry = [['sawtooth', 120, 75, 0.26, 0.14, 0], ['triangle', 240, 420, 0.16, 0.3, 0.1]];
MUSIC.moon.cry = [['sine', 500, 1250, 0.14, 0.24, 0], ['sine', 1250, 560, 0.24, 0.24, 0.14]];
MUSIC.candy.cry = [['triangle', 620, 940, 0.1, 0.24, 0], ['triangle', 900, 700, 0.07, 0.22, 0.12], ['triangle', 760, 1180, 0.16, 0.24, 0.2]];
MUSIC.spooky.cry = [['triangle', 520, 780, 0.12, 0.26, 0], ['triangle', 780, 430, 0.26, 0.26, 0.12]];
const frequency = (midi) => 440 * 2 ** ((midi - 69) / 12);
/* The music slows down towards the evening and the night, and is brisk on a golden board. */
const CALM = [1, 0.93, 0.84, 1.08];
/* Rain on leaves and roofs takes the place of a world's own murmur. */
const RAIN_BED = ['bandpass', 2400, 0.05, 0.13];
/* The music plays on for this long after the last move. */
const PLAY_ON = 120;

export function createSound(storageKey) {
  let mode = 'all';
  try {
    const saved = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(`${storageKey}-sound`);
    if (MODES.includes(saved)) mode = saved;
  } catch { /* private mode */ }
  let world = MUSIC.jungle, calm = 1, raining = false;
  let context = null, effects = null, music = null, echo = null, bed = null;
  let noiseBuffer = null, padBuffer = null;
  const recordings = new Map();

  /* Recordings are made one by one in quiet moments, so that neither the
     first touch nor a new world waits for them. */
  const jobs = [];
  const rest = (run) => (window.requestIdleCallback ? requestIdleCallback(run, { timeout: 600 }) : setTimeout(run, 40));
  function work() { jobs.shift()(); if (jobs.length) rest(work); }
  function later(...more) { if (!jobs.length) rest(work); jobs.push(...more); }
  function learn(voice) { if (!recordings.has(voice)) recordings.set(voice, record(VOICES[voice])); return recordings.get(voice); }

  function record(partials) {
    const seconds = Math.min(3, partials[0][2] * 5), rate = RATE;
    const buffer = new AudioBuffer({ length: Math.ceil(rate * seconds), sampleRate: rate }), data = buffer.getChannelData(0);
    for (const [ratio, loudness, fade] of partials) {
      const turn = 2 * Math.PI * BASE * ratio / rate, decay = Math.exp(-1 / (fade * rate));
      if (turn > Math.PI) continue;
      // A decaying sine as a recurrence: far cheaper than calling sin().
      const a = 2 * decay * Math.cos(turn), b = -decay * decay;
      let before = 0, now = loudness * Math.sin(turn);
      for (let i = 1; i < data.length; i++) { data[i] += now; const next = a * now + b * before; before = now; now = next; }
    }
    const attack = rate * 0.002, tail = rate * 0.05;
    for (let i = 0; i < data.length; i++) data[i] *= 0.6 * Math.min(1, i / attack, (data.length - i) / tail);
    return buffer;
  }
  /* Four seconds of a soft choir that loop without a seam: every partial
     fits a whole number of times. */
  function recordPad() {
    const length = RATE * 4, buffer = new AudioBuffer({ numberOfChannels: 2, length, sampleRate: RATE });
    for (let channel = 0; channel < 2; channel++) {
      const data = buffer.getChannelData(channel);
      [[1, 0.5], [2, 0.26], [3, 0.12], [4, 0.06], [5, 0.03]].forEach(([harmonic, loudness], k) => later(() => {
        for (const drift of [-1, 1]) {
          const cycles = 523 * harmonic + drift * (1 + k) * (channel ? 1 : 2), turn = 2 * Math.PI * cycles / length;
          const a = 2 * Math.cos(turn);
          let before = Math.sin(k + drift), now = Math.sin(k + drift + turn);
          for (let i = 0; i < length; i++) { data[i] += before * loudness * 0.4; const next = a * now - before; before = now; now = next; }
        }
      }));
    }
    later(() => { padBuffer = buffer; if (context && mode !== 'off') startMusic(); });
  }
  const PAD_BASE = 523 / 4;
  function recordNoise() {
    const buffer = new AudioBuffer({ length: RATE * 2, sampleRate: RATE }), data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }
  function recordRoom(room) {
    // An echo has to be of the context's own rate.
    const rate = context.sampleRate, buffer = context.createBuffer(2, rate * 1.6, rate);
    for (const channel of [0, 1]) later(() => {
      const data = buffer.getChannelData(channel);
      let soft = 0;
      for (let i = 0; i < data.length; i++) {
        const u = i / data.length;
        // The echo loses its top as it fades.
        soft += (Math.random() * 2 - 1 - soft) * (0.7 - 0.55 * u);
        data[i] = soft * (1 - u) ** 3;
      }
    });
    later(() => { room.buffer = buffer; });
  }

  function ensure() {
    if (!context) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return null;
      context = new Context();
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -14;
      limiter.ratio.value = 5;
      limiter.connect(context.destination);
      const bus = (level, to) => { const node = context.createGain(); node.gain.value = level; node.connect(to); return node; };
      effects = bus(0.62, limiter);
      music = bus(0, limiter);
      const room = context.createConvolver();
      room.connect(bus(0.5, limiter));
      echo = bus(1, room);
      noiseBuffer ||= recordNoise();
      recordRoom(room);
    }
    if (context.state === 'closed') return null;
    // Suspended, or interrupted by a phone call on iOS.
    if (context.state !== 'running' && !document.hidden) context.resume().catch(() => {});
    return context;
  }

  /* ---------- one note ---------- */
  function send(source, level, wet, to, pan = 0) {
    let out = level, panner = null, share = null;
    if (pan && context.createStereoPanner) {
      panner = context.createStereoPanner();
      panner.pan.value = pan;
      out = panner;
      level.connect(panner);
    }
    source.connect(level);
    out.connect(to);
    if (wet) {
      share = context.createGain();
      share.gain.value = wet;
      out.connect(share).connect(echo);
    }
    return () => {
      level.disconnect();
      panner?.disconnect();
      share?.disconnect();
    };
  }
  function strike(freq, { gain = 0.3, at = 0, wet = 0.25, to = effects, pan = 0, voice = world.voice } = {}) {
    const source = context.createBufferSource(), level = context.createGain();
    source.buffer = learn(voice);
    source.playbackRate.value = freq / BASE;
    level.gain.value = gain;
    const cleanup = send(source, level, wet, to, pan);
    source.onended = () => { source.disconnect(); cleanup(); };
    source.start(context.currentTime + at);
  }
  /* A tone that slides, for whooshes, thumps and grumbles. */
  function slide({ type = 'sine', from, to, duration, gain, at = 0, wet = 0, out = effects }) {
    const t0 = context.currentTime + at, osc = context.createOscillator(), level = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t0);
    osc.frequency.exponentialRampToValueAtTime(to, t0 + duration);
    level.gain.setValueAtTime(0, t0);
    level.gain.linearRampToValueAtTime(gain, t0 + 0.005);
    level.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    const cleanup = send(osc, level, wet, out);
    osc.onended = () => { osc.disconnect(); cleanup(); };
    osc.start(t0);
    osc.stop(t0 + duration + 0.03);
  }
  function hiss({ duration, gain, filter, sweep = filter, type = 'lowpass', at = 0, wet = 0, out = effects }) {
    const t0 = context.currentTime + at, source = context.createBufferSource(), biquad = context.createBiquadFilter(), level = context.createGain();
    source.buffer = noiseBuffer;
    biquad.type = type;
    biquad.frequency.setValueAtTime(filter, t0);
    biquad.frequency.exponentialRampToValueAtTime(sweep, t0 + duration);
    level.gain.setValueAtTime(gain, t0);
    level.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    source.connect(biquad);
    const cleanup = send(biquad, level, wet, out);
    source.onended = () => { source.disconnect(); biquad.disconnect(); cleanup(); };
    source.start(t0, Math.random());
    source.stop(t0 + duration + 0.03);
  }
  // Steps climb the scale of the world.
  const note = (step, octave = 0) => frequency(world.root + 12 * (octave + Math.floor(step / 5)) + world.scale[step % 5]);

  /* ---------- the music ---------- */
  let timer = 0, nextAt = 0, tick = 0, touchedAt = 0, fullness = 0, melody = [], where = 2;
  const random = (list) => list[Math.floor(Math.random() * list.length)];

  /* Two bars of eighths as steps of the scale, null for a rest: a walk that
     stays near the middle. */
  function compose() {
    return Array.from({ length: 16 }, (_, i) => {
      if (Math.random() > (i % 4 === 0 ? 0.85 : i % 2 ? 0.28 : 0.5)) return null;
      where = Math.max(0, Math.min(9, where + random([-2, -1, -1, 1, 1, 2]) + (where > 6 ? -1 : where < 2 ? 1 : 0)));
      return where;
    });
  }
  function eighth(at) {
    // Three rounds of eight bars, then a bridge: the same chords backwards, the
    // tune an octave up and hardly a drum.
    const bridge = tick % 256 >= 192;
    const bar = Math.floor(tick / 8) % 4, beat = tick % 8, chord = world.chords[bridge ? 3 - bar : bar], length = 30 / (world.bpm * calm);
    // The tune comes back three times out of four, so it can be hummed.
    if (tick % 64 === 0) melody = compose();
    const pos = tick % 16;
    const step = tick % 64 >= 32 && tick % 64 < 48 ? melody[melody.length - 1 - pos] : melody[pos];
    if (step !== null) {
      strike(note(step, bridge ? 1 : 0), { gain: (bridge ? 0.08 : 0.12) + (beat % 4 ? 0 : 0.03), at, wet: bridge ? 0.9 : 0.5, to: music, pan: (step - 4) * 0.09 });
      // A second voice joins in once the board is well under way.
      if (fullness > 0.6 && beat % 4 === 0 && step > 1) strike(note(step - 2), { gain: 0.07, at, wet: 0.5, to: music, pan: (4 - step) * 0.09 });
    }
    if (beat === 0) {
      for (const semitone of chord) pad(frequency(world.root + semitone - 12), at, length * 8);
      strike(frequency(world.root + chord[0] - 12), { gain: 0.2, at, wet: 0.1, to: music });
    }
    // The fuller the board, the more goes on.
    if (fullness > 0.35 && beat % 2 === 1) strike(frequency(world.root + 12 + chord[(tick >> 1) % 3]), { gain: 0.045, at, wet: 0.6, to: music, pan: beat % 4 === 1 ? -0.5 : 0.5 });
    // The last bar of a round rolls into the next one.
    if (tick % 64 >= 60) strike(frequency(world.root + chord[tick % 3]), { gain: 0.06 + 0.015 * (tick % 4), at, wet: 0.4, to: music });
    // Crickets at night.
    if (calm === CALM[2] && beat % 4 === 2 && tick % 16 < 11) for (let i = 0; i < 3; i++) slide({ from: 4300, to: 4100, duration: 0.035, gain: 0.014, at: at + i * 0.055, wet: 0.3, out: music });
    if (world.beat && !(bridge && tick % 64 < 48)) {
      if (beat === 0 || beat === 5) slide({ from: 120, to: 48, duration: 0.18, gain: 0.2 * world.beat * calm, at, out: music });
      if (beat % 2 === 0 || fullness > 0.6) hiss({ duration: 0.05, gain: (beat % 4 === 2 ? 0.05 : 0.022) * world.beat, filter: 6500, type: 'highpass', at, out: music });
    }
  }
  function pad(freq, at, length) {
    const t0 = context.currentTime + at, source = context.createBufferSource(), level = context.createGain();
    source.buffer = padBuffer;
    source.loop = true;
    source.playbackRate.value = freq / PAD_BASE;
    level.gain.setValueAtTime(0, t0);
    level.gain.linearRampToValueAtTime(0.085, t0 + length * 0.4);
    level.gain.setValueAtTime(0.085, t0 + length * 0.7);
    level.gain.linearRampToValueAtTime(0, t0 + length * 1.35);
    const cleanup = send(source, level, 0.3, music);
    source.onended = () => { source.disconnect(); cleanup(); };
    source.start(t0);
    source.stop(t0 + length * 1.4);
  }
  function layBed() {
    bed?.stop();
    const [type, pitch, loudness, pace] = raining ? RAIN_BED : world.bed;
    const source = context.createBufferSource(), filter = context.createBiquadFilter(), level = context.createGain();
    const swell = context.createOscillator(), depth = context.createGain();
    source.buffer = noiseBuffer;
    source.loop = true;
    filter.type = type;
    filter.frequency.value = pitch;
    level.gain.value = loudness;
    swell.frequency.value = pace;
    depth.gain.value = loudness * 0.7;
    swell.connect(depth).connect(level.gain);
    source.connect(filter).connect(level).connect(music);
    source.start();
    swell.start();
    bed = {
      stop() {
        try { source.stop(); } catch { /* Already stopped or closed. */ }
        try { swell.stop(); } catch { /* Already stopped or closed. */ }
        source.disconnect();
        filter.disconnect();
        level.disconnect();
        swell.disconnect();
        depth.disconnect();
      },
    };
  }
  function keepPlaying() {
    if (context.state !== 'running') return;
    if (context.currentTime - touchedAt > PLAY_ON) { stopMusic(); return; }
    if (nextAt < context.currentTime) nextAt = context.currentTime + 0.05;
    while (nextAt < context.currentTime + 0.35) {
      eighth(nextAt - context.currentTime);
      nextAt += 30 / (world.bpm * calm);
      tick++;
    }
  }
  function startMusic() {
    touchedAt = context.currentTime;
    if (timer || !padBuffer || mode !== 'all') return;
    nextAt = context.currentTime + 0.3;
    tick = 0;
    layBed();
    music.gain.cancelScheduledValues(context.currentTime);
    music.gain.setTargetAtTime(0.55, context.currentTime, 0.8);
    timer = setInterval(keepPlaying, 120);
  }
  function stopMusic() {
    if (!timer) return;
    clearInterval(timer);
    timer = 0;
    music.gain.cancelScheduledValues(context.currentTime);
    music.gain.setTargetAtTime(0, context.currentTime, 0.25);
    bed?.stop();
    bed = null;
  }
  document.addEventListener('visibilitychange', () => {
    if (!context || context.state === 'closed') return;
    if (document.hidden) context.suspend().catch(() => {});
    else if (mode !== 'off') context.resume().catch(() => {});
  });

  // A short buzz in the hand where the device has one (phones, mostly).
  const tap = (pattern) => { try { navigator.vibrate?.(pattern); } catch { /* not allowed here */ } };
  /* An effect is played only when sound is on and the device has any. */
  const effect = (play, pattern) => (...values) => {
    if (mode !== 'off' && ensure()) { startMusic(); play(...values); }
    if (pattern && mode !== 'off') tap(typeof pattern === 'function' ? pattern(...values) : pattern);
  };

  later(() => { noiseBuffer ||= recordNoise(); });
  recordPad();

  return {
    /* 'all' with music, 'effects' without it, or 'off'. */
    get mode() { return mode; },
    next() {
      mode = MODES[(MODES.indexOf(mode) + 1) % MODES.length];
      try { localStorage.setItem(STORAGE_KEY, mode); } catch { /* private mode */ }
      if (mode === 'all') { if (ensure()) startMusic(); } else if (context) stopMusic();
      return mode;
    },
    unlock() { if (mode !== 'off' && ensure()) startMusic(); },
    setWorld(name, hour = 0) {
      const before = world, wasRaining = raining;
      calm = CALM[hour];
      world = MUSIC[name];
      later(() => learn(MUSIC[name].voice));
      raining = fallAt(name, hour)?.kind === 'rain';
      if (!timer) return;
      if (world !== before || raining !== wasRaining) layBed();
      if (world !== before) tick = 0;
    },
    /* How full the board is, 0 to 1. */
    setFullness(value) { fullness = value; },
    /* A line grows: one step up the scale for each cell since the last
       number, so the tune restarts and climbs again. */
    step: effect((run) => strike(note(Math.min(run, 14)), { gain: 0.3 }), 6),
    back: effect(() => strike(note(0, -1), { gain: 0.16, wet: 0.1 })),
    /* A number reached: a chord, a step higher each time. */
    number: effect((count = 1) => {
      const step = Math.min(count, 9);
      [0, 2, 4].forEach((k, i) => strike(note(step + k), { gain: 0.26 - i * 0.05, at: i * 0.055, wet: 0.5, pan: (i - 1) * 0.4 }));
    }, 14),
    key: effect(() => { [7, 9, 12].forEach((step, i) => strike(note(step), { gain: 0.2, at: i * 0.05, wet: 0.5 })); hiss({ duration: 0.06, gain: 0.1, filter: 5000, type: 'highpass', at: 0.16 }); }, 14),
    portal: effect(() => {
      hiss({ duration: 0.5, gain: 0.16, filter: 400, sweep: 5000, type: 'bandpass', wet: 0.5 });
      slide({ from: 220, to: 1100, duration: 0.34, gain: 0.09, wet: 0.6 });
      [4, 6, 8].forEach((step, i) => strike(note(step), { gain: 0.16, at: 0.2 + i * 0.06, wet: 0.8 }));
    }, [8, 30, 16]),
    /* Something slides along the floor and clicks into place, higher the
       nearer the way out is, 0 to 1. */
    slide: effect((along = 0) => {
      hiss({ duration: 0.16, gain: 0.14, filter: 500, sweep: 1300 });
      slide({ from: 190, to: 110, duration: 0.09, gain: 0.3, at: 0.13 });
      strike(note(Math.round(along * 7)), { gain: 0.24, at: 0.14, wet: 0.3 });
    }, 9),
    /* A patch or an animal lands: a thump, and a chime that climbs with
       every one of an unbroken streak. */
    place: effect((streak = 1) => {
      slide({ from: 230, to: 80, duration: 0.16, gain: 0.5 });
      hiss({ duration: 0.05, gain: 0.2, filter: 1800 });
      const step = Math.min(streak - 1, 12);
      strike(note(step), { gain: 0.3, at: 0.03, wet: 0.4 });
      strike(note(step + 2), { gain: 0.14, at: 0.09, wet: 0.5, pan: 0.3 });
    }, (streak = 1) => (streak > 2 ? [10, 30, 14] : 12)),
    /* A new board comes down; silent until the player has touched the page. */
    land() {
      if (!context || mode === 'off') return;
      slide({ from: 150, to: 45, duration: 0.24, gain: 0.5 });
      hiss({ duration: 0.12, gain: 0.14, filter: 900, wet: 0.2 });
    },
    /* The last seconds of a rush. */
    tick: effect(() => strike(note(4), { gain: 0.12, wet: 0 })),
    /* A tap on the buddy, on a passing creature or on the ground, which is
       tuned from left to right like a big xylophone. A buddy may have
       another world for a `home`. */
    poke: effect(({ what, place, home }) => {
      const pitch = 0.9 + Math.random() * 0.25;
      if (what === 'buddy') for (const [type, from, to, duration, gain, at] of (MUSIC[home] || world).cry) slide({ type, from: from * pitch, to: to * pitch, duration, gain, at, wet: 0.2 });
      else if (what === 'creature') [0, 0.07, 0.14].forEach((at, i) => slide({ from: (1500 + i * 250) * pitch, to: (2100 + i * 250) * pitch, duration: 0.06, gain: 0.12, at, wet: 0.3 }));
      else strike(note(Math.max(0, Math.min(14, Math.round(place + 7))), -1), { gain: 0.2, wet: 0.4, pan: Math.max(-0.8, Math.min(0.8, place / 7)) });
    }, 8),
    pebble: effect(() => { slide({ type: 'triangle', from: 900 + Math.random() * 300, to: 500, duration: 0.05, gain: 0.14 }); }, 5),
    lift: effect(() => {
      hiss({ duration: 0.16, gain: 0.1, filter: 900, sweep: 2600, type: 'highpass' });
      slide({ type: 'triangle', from: 300, to: 560, duration: 0.14, gain: 0.14 });
    }),
    buzz: effect(() => {
      slide({ type: 'triangle', from: 170, to: 105, duration: 0.2, gain: 0.32 });
      slide({ type: 'triangle', from: 178, to: 98, duration: 0.2, gain: 0.24, at: 0.09 });
    }, [18, 40, 18]),
    win: effect(() => {
      // The music steps back for the fanfare.
      const t = context.currentTime;
      music.gain.cancelScheduledValues(t);
      if (timer) { music.gain.setTargetAtTime(0.12, t, 0.08); music.gain.setTargetAtTime(0.55, t + 2.4, 0.7); }
      [0, 2, 4, 5, 7, 9].forEach((step, i) => {
        strike(note(step), { gain: 0.32, at: i * 0.09, wet: 0.6, pan: (i - 2.5) * 0.2 });
        strike(note(step, -1), { gain: 0.16, at: i * 0.09, wet: 0.3 });
      });
      [0, 2, 4].forEach((step) => strike(note(step + 5), { gain: 0.24, at: 0.66, wet: 0.9 }));
      slide({ from: 140, to: 50, duration: 0.35, gain: 0.5, at: 0.62 });
      hiss({ duration: 1.1, gain: 0.07, filter: 5000, sweep: 9000, type: 'highpass', at: 0.6, wet: 0.5 });
      // Fireworks at night and on a golden board: a whistle up, a thud and a crackle, in time with stage.js.
      if (calm === CALM[2] || calm === CALM[3]) for (let i = 0; i < 7; i++) {
        const at = 0.25 + i * 0.34;
        slide({ from: 700, to: 1900 + i * 90, duration: 0.2, gain: 0.03, at: at - 0.2, wet: 0.4 });
        slide({ from: 120, to: 40, duration: 0.22, gain: 0.22, at, wet: 0.3 });
        hiss({ duration: 0.45, gain: 0.05, filter: 2600, sweep: 7000, type: 'bandpass', at: at + 0.03, wet: 0.5 });
      }
      // A last glitter of high notes as the confetti falls.
      [10, 12, 14, 12, 14].forEach((step, i) => strike(note(step), { gain: 0.08, at: 0.95 + i * 0.08, wet: 0.9, pan: i % 2 ? 0.6 : -0.6 }));
    }, [30, 50, 30, 50, 70]),
  };
}
