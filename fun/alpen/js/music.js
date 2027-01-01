/* The music, played rather than played back.

   There is no recording. A small band is synthesised note by note, a quarter
   of a second ahead of the clock, and what each player does next is decided
   from how the ride is going: pads and a few plucked notes for somebody
   pottering down the piste, bass and brushes as they find a line, the whole
   kit once the flow meter is up. An avalanche takes the key to its darkest
   chords and the drums to toms; a long air closes a filter over everything,
   and the landing opens it again.

   It is written in four-bar phrases. Each phrase draws a progression, a
   motif and a drum figure from a seeded generator, keeps the motif for two
   phrases and then moves on, so it is always recognisably a tune and never
   the same ten minutes twice.

   It owns no context. `audio.js` builds one from a gesture and parks it when
   the game pauses; this plays into that context's own output, so mute, pause
   and the limiter need nothing more here. */

const KEY = 'alpen.music';
const BPM = 100;
const STEP = 60 / BPM / 4;      // a sixteenth
const AHEAD = 0.26;             // seconds scheduled in advance
const LEVEL = 0.62;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

/* Chords as [bass note, pitch classes…]. D major by day; its relative minor
   after dark; and the same minor with its leading note for the avalanche. */
const DAY = [
  [[38, 2, 6, 9, 1, 4], [35, 11, 2, 6, 9], [43, 7, 11, 2, 6], [45, 9, 2, 4, 11]],
  [[43, 7, 11, 2, 6], [45, 9, 1, 4, 11], [42, 6, 9, 1, 4], [35, 11, 2, 6, 1]],
  [[40, 4, 7, 11, 2, 6], [43, 7, 11, 2, 9], [38, 2, 6, 9, 4], [45, 9, 1, 4]],
];
const NIGHT = [
  [[35, 11, 2, 6, 9, 1], [43, 7, 11, 2, 6], [40, 4, 7, 11, 2, 6], [42, 6, 9, 1, 4]],
  [[35, 11, 2, 6, 1], [38, 2, 6, 9, 4], [45, 9, 1, 4], [40, 4, 7, 11, 2]],
];
const CHASE = [
  [[35, 11, 2, 6], [35, 11, 2, 7], [40, 4, 7, 11], [42, 6, 10, 1]],
];
// Safe over every chord above: the pentatonic the plucks wander through
const SCALE = [2, 4, 6, 9, 11];

const BASS = [
  [0, 6, 8, 14], [0, 3, 8, 11], [0, 8, 10, 14], [0, 6, 11],
];
const KICK = [
  [0, 8], [0, 7, 10], [0, 6, 8], [0, 4, 8, 12],
];

export function createMusic(audio) {
  let on = true;
  try { on = localStorage.getItem(KEY) !== '0'; } catch { /* the default stands */ }

  let ctx = null;
  let bus = null;        // everything, through the air filter
  let filter = null;
  let pads = null;
  let dry = null;
  let echo = null;       // plucks go here as well
  let noise = null;
  let nextAt = 0;
  let step = 0;
  let playing = false;

  // The player's side of it, eased
  let drive = 0;
  let level = 0;         // `drive` as the band has it: it changes on the bar
  let threat = 0;
  let night = 0;
  let closed = false;

  let seed = (Math.random() * 1e9) | 0;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
  const pick = (list) => list[Math.floor(rand() * list.length)];

  let chords = DAY[0];
  let motif = [];
  let bass = BASS[0];
  let kick = KICK[0];
  let phrase = 0;

  function build() {
    ctx = audio.context;
    bus = ctx.createGain();
    bus.gain.value = 0;
    filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 15000;
    filter.Q.value = 0.6;
    filter.connect(bus).connect(audio.output);
    pads = ctx.createGain();
    dry = ctx.createGain();
    pads.connect(filter);
    dry.connect(filter);

    // Dotted-eighth echo, each repeat a little darker and further away
    echo = ctx.createGain();
    echo.gain.value = 0.34;
    const delay = ctx.createDelay(1);
    delay.delayTime.value = STEP * 3;
    const dull = ctx.createBiquadFilter();
    dull.type = 'lowpass';
    dull.frequency.value = 2300;
    const back = ctx.createGain();
    back.gain.value = 0.46;
    echo.connect(delay).connect(dull).connect(filter);
    dull.connect(back).connect(delay);

    noise = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  // Let go of a finished note's nodes at once rather than at the collector
  function ends(source, t, ...nodes) {
    const cleanup = () => { for (const n of nodes) n.disconnect(); };
    source.onended = cleanup;
    try { source.stop(t); } catch { cleanup(); }
  }

  function osc(type, f, detune = 0) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.detune.value = detune;
    return o;
  }

  function pad(t, chord, length, gain) {
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 0.4;
    f.frequency.setValueAtTime(420, t);
    f.frequency.linearRampToValueAtTime(700 + 1300 * level, t + length * 0.5);
    f.frequency.linearRampToValueAtTime(460, t + length + 0.8);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.7);
    g.gain.setValueAtTime(gain, t + length - 0.2);
    g.gain.linearRampToValueAtTime(0, t + length + 0.9);
    f.connect(g).connect(pads);
    // Close voicing round middle C, so one chord leans into the next
    for (const pc of chord.slice(1)) {
      const midi = 53 + ((pc - 53) % 12 + 12) % 12;
      for (const cents of [-6, 7]) {
        const o = osc('sawtooth', hz(midi), cents);
        o.connect(f);
        o.start(t);
        ends(o, t + length + 1, o);
      }
    }
    // The last voice to stop would leave the filter hanging: one timer for both
    const tail = ctx.createConstantSource();
    tail.start(t);
    ends(tail, t + length + 1.1, tail, f, g);
  }

  function pluck(t, midi, gain, bright) {
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(900 + 3800 * bright, t);
    f.frequency.exponentialRampToValueAtTime(500, t + 0.35);
    const o = osc('triangle', hz(midi));
    const p = osc('square', hz(midi), 4);
    const soft = ctx.createGain();
    soft.gain.value = 0.16;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.55);
    o.connect(f);
    p.connect(soft).connect(f);
    f.connect(g);
    g.connect(dry);
    g.connect(echo);
    o.start(t);
    p.start(t);
    ends(p, t + 0.58, p, soft);
    ends(o, t + 0.6, o, f, g);
  }

  function low(t, midi, length, gain) {
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(260 + 500 * level, t);
    f.frequency.exponentialRampToValueAtTime(180, t + length);
    const o = osc('triangle', hz(midi));
    const s = osc('sawtooth', hz(midi), -5);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.012);
    g.gain.setTargetAtTime(0, t + length * 0.7, 0.06);
    o.connect(f);
    s.connect(f);
    f.connect(g).connect(dry);
    o.start(t);
    s.start(t);
    ends(s, t + length + 0.3, s);
    ends(o, t + length + 0.32, o, f, g);
  }

  function drum(t, from, to, length, gain) {
    const o = osc('sine', from);
    const g = ctx.createGain();
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + length * 0.35);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + length);
    o.connect(g).connect(dry);
    o.start(t);
    ends(o, t + length + 0.02, o, g);
  }

  function hiss(t, type, f0, length, gain) {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = f0;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + length);
    s.connect(f).connect(g).connect(dry);
    s.start(t, Math.random() * 0.2);
    ends(s, t + length + 0.02, s, f, g);
  }

  // The nearest note of the chord to `midi`
  function chordNote(chord, midi) {
    let best = midi;
    let miss = 99;
    for (const pc of chord.slice(1)) {
      const up = ((pc - midi) % 12 + 12) % 12;
      const d = up > 6 ? up - 12 : up;
      if (Math.abs(d) < miss) { miss = Math.abs(d); best = midi + d; }
    }
    return best;
  }

  function newPhrase() {
    const chasing = threat > 0.2;
    chords = pick(chasing ? CHASE : night > 0.5 ? NIGHT : DAY);
    if (phrase % 2 === 0) {
      bass = pick(BASS);
      kick = pick(KICK);
      // Two bars of a tune: a walk along the scale, resting as often as not
      motif = [];
      let at = 5 + Math.floor(rand() * 4);
      for (let i = 0; i < 32; i += 2) {
        const strong = i % 8 === 0;
        if (rand() < (strong ? 0.8 : 0.42)) {
          at = Math.max(1, Math.min(10, at + Math.floor(rand() * 5) - 2));
          motif.push({ i, at, need: strong ? 0 : rand() * 0.8 });
        }
      }
    }
    phrase += 1;
  }

  function play(t, i) {
    const bar = Math.floor(i / 16) % 4;
    const s = i % 16;
    const chasing = threat > 0.2;
    if (s === 0) {
      level = chasing ? 0.95 : drive;
      if (bar === 0) newPhrase();
      pad(t, chords[bar], STEP * 16, chasing ? 0.030 : 0.036);
    }
    const chord = chords[bar];
    const human = 0.88 + rand() * 0.24;

    if (chasing) {
      if (s % 2 === 0) low(t, chord[0], STEP * 1.6, s % 8 === 0 ? 0.21 : 0.14);
      if (s % 4 === 0) drum(t, 135, 46, 0.32, 0.46);
      if (s === 6 || s === 14 || s === 15) drum(t, 190, 88, 0.26, 0.26 * human);
      if (s === 4 || s === 12) hiss(t, 'bandpass', 1700, 0.16, 0.13);
      hiss(t, 'highpass', 7600, 0.035, (s % 4 === 2 ? 0.032 : 0.016) * human);
    } else {
      if (level > 0.22 && bass.includes(s)) {
        const up = s >= 10 && rand() < 0.35 ? 12 : 0;
        low(t, chord[0] + up, STEP * (s === 0 ? 4 : 2), 0.17 * (s === 0 ? 1 : 0.8));
      }
      if (level > 0.36 && kick.includes(s)) {
        drum(t, 128, 44, 0.30, 0.42);
        // The pads breathe out of the kick's way
        pads.gain.setTargetAtTime(0.55, t, 0.012);
        pads.gain.setTargetAtTime(1, t + 0.09, 0.11);
      }
      if (level > 0.48 && (s === 4 || s === 12)) {
        hiss(t, 'bandpass', 1900, 0.17, 0.12);
        drum(t, 210, 150, 0.10, 0.09);
      }
      if (level > 0.30 && s % 4 === 2) hiss(t, 'highpass', 8200, 0.07, 0.030 * human);
      if (level > 0.62) hiss(t, 'highpass', 9000, 0.028, (s % 2 ? 0.010 : 0.017) * human);
    }

    const at = i % 32;
    for (const n of motif) {
      if (n.i !== at || n.need > 0.25 + level) continue;
      let midi = 62 + 12 * Math.floor(n.at / 5) + SCALE[n.at % 5] - SCALE[0];
      if (at % 8 === 0 || chasing) midi = chordNote(chord, midi);
      pluck(t, midi, (0.052 + 0.03 * level) * human, 0.2 + level * 0.7);
      if (level > 0.75 && at % 8 === 0) pluck(t, midi + 12, 0.022, 0.9);
    }
    // Sparkle over the top of a full meter
    if (level > 0.82 && !chasing && s % 2 === 1 && rand() < 0.5) {
      pluck(t, 74 + SCALE[Math.floor(rand() * 5)], 0.018 * human, 1);
    }
  }

  /* Once a frame. `ride` is the run as the band hears it:
     { flow, speed, night, threat, air } */
  function update(dt, ride) {
    const running = on && !audio.muted && audio.running && audio.context?.state === 'running';
    if (!running) { playing = false; return; }
    if (!ctx) build();
    const t = ctx.currentTime;
    if (!playing) {
      playing = true;
      nextAt = t + 0.08;
      step -= step % 64;
      bus.gain.cancelScheduledValues(t);
      bus.gain.setTargetAtTime(LEVEL, t, 0.5);
    }
    const want = clamp01(0.10 + ride.flow * 0.72 + clamp01(ride.speed / 45) * 0.24);
    drive += (want - drive) * (1 - Math.exp(-dt / 2.5));
    threat = ride.threat;
    night = ride.night;
    const shut = ride.air > 0.55;
    if (shut !== closed) {
      closed = shut;
      filter.frequency.setTargetAtTime(shut ? 620 : 15000, t, shut ? 0.16 : 0.05);
    }
    // A long stall is a gap in the music, not a pile of notes at its end
    if (nextAt < t - 0.05) nextAt = t + 0.03;
    while (nextAt < t + AHEAD) {
      play(nextAt + (step % 2 ? STEP * 0.09 : 0), step);
      nextAt += STEP;
      step += 1;
    }
  }

  function quiet() {
    if (!ctx || !playing) return;
    playing = false;
    bus.gain.cancelScheduledValues(ctx.currentTime);
    bus.gain.setTargetAtTime(0, ctx.currentTime, 0.06);
  }

  function toggle() {
    on = !on;
    if (!on) quiet();
    try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* ignore */ }
    return on;
  }

  return { update, quiet, toggle, get on() { return on; }, get level() { return level; } };
}
