/* Everything heard is made here, and none of it is music: steel on ice, the
   sled's own drone, the wind round the helmet, breath, the walls, spikes on
   the start, the snow beside the run, cowbells, the crowd and the loudspeakers.

   The runners are a strip of rough ice played back at the speed the sled
   passes over it, so their pitch and their chatter rise with the speed as the
   real thing's do. The sled goes through one bus that can be heard from a
   place beside the run (`ear`): further is quieter and duller, and a sled
   going by drops in pitch. */
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const rand = (a, b) => a + Math.random() * (b - a);
const LEVEL = 0.75;
const BODY = [[96, 5, 0.55], [163, 7, 0.8], [247, 7, 0.7], [410, 6, 0.5]];   // what a steel frame under a person hums at: Hz, Q, level

export function createAudio({ context = null } = {}) {
  let ctx = null, out, far, muffle, boom, sled, ear, parts, buffers;
  const audio = { muted: false };
  try { audio.muted = localStorage.getItem('alpenslide-muted') === '1'; } catch { /* storage can be closed off */ }

  const make = (seconds, fill, channels = 2, rate = ctx.sampleRate) => {
    const buffer = ctx.createBuffer(channels, Math.ceil(rate * seconds), rate);
    for (let c = 0; c < channels; c++) fill(buffer.getChannelData(c), rate);
    return buffer;
  };
  const white = (d) => { for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; };
  const pinked = () => {
    let a = 0, b = 0, c = 0;
    return () => {
      const w = Math.random() * 2 - 1;
      a = 0.99765 * a + w * 0.099046; b = 0.963 * b + w * 0.2965164; c = 0.57 * c + w * 1.0526913;
      return (a + b + c + w * 0.1848) * 0.22;
    };
  };
  const pink = (d) => { const next = pinked(); for (let i = 0; i < d.length; i++) d[i] = next(); };
  const brown = (d) => { let low = 0; for (let i = 0; i < d.length; i++) { low += (Math.random() * 2 - 1 - low) * 0.06; d[i] = low * 4; } };
  /* A strip of ice as the runners feel it at 20 m/s: grain that comes rougher
     and smoother every metre or two, and the nicks and frozen drops that knock. */
  const iced = (d, rate) => {
    const next = pinked(), fade = Math.exp(-1 / (0.004 * rate));
    let rough = 1, target = 1, hold = 0, knock = 0;
    for (let i = 0; i < d.length; i++) {
      if (--hold <= 0) { hold = rate * rand(0.02, 0.1); target = rand(0.45, 1.5); }
      rough += (target - rough) * 0.002;
      if (Math.random() < 24 / rate) knock = rand(0.3, 1) ** 2 * 2.4;
      knock *= fade;
      d[i] = next() * rough * 1.6 + (Math.random() * 2 - 1) * knock;
    }
  };
  /* Something that wanders between -1 and 1 a few times a second: gusts,
     a crowd's swell, grit. It closes on itself so it can go round for ever. */
  const wander = (d, rate) => {
    const n = d.length, lap = Math.floor(rate * 0.5), raw = new Float32Array(n + lap), k = 2 * Math.PI * 3 / rate;
    let a = 0, b = 0, top = 0;
    for (let i = -rate; i < n + lap; i++) { a += (Math.random() * 2 - 1 - a) * k; b += (a - b) * k; if (i >= 0) raw[i] = b; }
    for (let i = 0; i < n; i++) { const f = i < lap ? i / lap : 1; d[i] = raw[i] * f + (i < lap ? raw[n + i] * (1 - f) : 0); top = Math.max(top, Math.abs(d[i])); }
    for (let i = 0; i < n; i++) d[i] /= top;
  };

  /* Move a setting towards a value. Asked for the same value again, it does nothing: sixty askings a second add up. */
  const asked = new WeakMap();
  const ease = (param, value, time = 0.06) => {
    const last = asked.get(param);
    if (last !== undefined && Math.abs(value - last) <= Math.abs(last) * 0.004 + 1e-5) return;
    asked.set(param, value);
    param.setTargetAtTime(value, ctx.currentTime, time);
  };
  const filter = (type, frequency, q = 0.7) => {
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = frequency; f.Q.value = q;
    return f;
  };
  const gained = (value = 0) => { const g = ctx.createGain(); g.gain.value = value; return g; };
  const loop = (buffer, rate = 1) => {
    const source = ctx.createBufferSource();
    source.buffer = buffer; source.loop = true; source.playbackRate.value = rate;
    source.start(0, Math.random() * buffer.duration);
    return source;
  };
  /* A sound that never stops, through one filter, silent until told. */
  const layer = (buffer, type, frequency, q, to, from = null) => {
    const source = from || loop(buffer), f = filter(type, frequency, q), gain = gained();
    source.connect(f).connect(gain).connect(to);
    return { source, filter: f, gain };
  };
  /* Make `param` waver: depth can be eased, and so can how fast. */
  const waver = (param, rate, depth = 0) => {
    const source = loop(buffers.wander, rate), g = gained(depth);
    source.connect(g).connect(param);
    return { source, depth: g.gain };
  };

  function start() {
    if (ctx) { ctx.resume?.(); return; }
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!context && !Context) return;
    ctx = context || new Context();
    out = gained(audio.muted ? 0 : LEVEL);
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -9; limit.knee.value = 6; limit.ratio.value = 12; limit.attack.value = 0.003; limit.release.value = 0.18;
    // Inside the helmet the highs are shut out and the lows fill the head.
    muffle = filter('lowpass', 19000);
    boom = filter('lowshelf', 220); boom.gain.value = 0;
    // What still gets past the limiter is bent over, not cut off.
    const soft = ctx.createWaveShaper(), bend = new Float32Array(1025);
    for (let i = 0; i < bend.length; i++) { const x = i / 512 - 1, a = Math.abs(x); bend[i] = Math.sign(x) * (a < 0.7 ? a : 0.7 + 0.28 * Math.tanh((a - 0.7) / 0.28)); }
    soft.curve = bend;
    out.connect(muffle).connect(boom).connect(filter('highpass', 38, 0.7)).connect(limit).connect(soft).connect(ctx.destination);

    buffers = { white: make(2, white), pink: make(4, pink), brown: make(4, brown), ice: make(11, iced), wander: make(8, wander, 1) };
    // The valley answers every knock, bell and shout: a second and a half of dying noise, dull at the end.
    const valley = ctx.createConvolver();
    valley.buffer = make(1.7, (d, rate) => {
      let low = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / d.length;
        low += ((Math.random() * 2 - 1) - low) * (0.9 - 0.75 * t);
        d[i] = i < rate * 0.035 ? 0 : low * (1 - t) ** 3 * (1 + 2 * Math.exp(-(((t - 0.16) / 0.02) ** 2)));     // and one slope sends it back whole
      }
    });
    far = gained(0.3);
    far.connect(valley).connect(out);

    /* The sled, its feet and its knocks: what a camera beside the run hears from where it stands. */
    sled = gained(1);
    ear = { low: filter('lowpass', 20000, 0.5), gain: gained(1), pan: ctx.createStereoPanner(), far: gained(0.04) };
    sled.connect(ear.low).connect(ear.gain).connect(ear.pan).connect(out);
    ear.gain.connect(ear.far).connect(far);
    // The ice trough throws the sound back from a metre away.
    const trough = ctx.createConvolver(), walls = gained(0.5);
    trough.buffer = make(0.16, (d, rate) => { for (let i = 0; i < d.length; i++) d[i] = i < rate * 0.004 ? 0 : (Math.random() * 2 - 1) * (1 - i / d.length) ** 2 * 0.25; });
    const wall = ctx.createStereoPanner();
    sled.connect(trough).connect(walls).connect(wall).connect(ear.low);

    // Under a stone bridge the sound comes straight back down, again and again.
    const arch = gained(0), vault = ctx.createDelay(0.1), again = gained(0.6), stone = filter('lowpass', 3200);
    vault.delayTime.value = 0.013;
    sled.connect(arch).connect(vault).connect(stone).connect(again).connect(vault);
    stone.connect(ear.low);
    // The commentator, from the loudspeakers along the run, who never stops.
    const voice = ctx.createOscillator(), said = gained(0), speaker = gained(0), cone = filter('bandpass', 1500, 0.9), speakerSide = ctx.createStereoPanner();
    const mouths = [filter('bandpass', 500, 5), filter('bandpass', 1500, 6)];
    voice.type = 'sawtooth'; voice.frequency.value = 120;
    for (const m of mouths) voice.connect(m).connect(said);
    said.connect(cone).connect(speaker).connect(speakerSide).connect(out); speaker.connect(far);
    voice.start();

    const ice = loop(buffers.ice, 0.05), fine = loop(buffers.ice, 0.05);
    // The sled being chased, or chasing: only its runners, from where it is on the ice.
    const other = layer(null, 'bandpass', 700, 0.6, out, loop(buffers.ice, 0.05));
    const thin = filter('highpass', 85, 0.7);
    ice.connect(thin);
    const rumble = layer(null, 'lowpass', 120, 0.8, sled, thin);
    const frame = gained();
    const hum = BODY.map(([f, q, level]) => { const band = filter('bandpass', f, q), g = gained(level); ice.connect(band).connect(g).connect(frame); return band; });
    frame.connect(sled);
    const side = ctx.createStereoPanner(), crowdSide = ctx.createStereoPanner(), head = gained(1), crowd = gained();
    side.connect(sled); crowdSide.connect(out); crowd.connect(crowdSide); crowd.connect(far); head.connect(out);
    parts = {
      ice, fine, other, rumble, frame, hum, side, crowdSide, head, crowd, walls, wall, arch, speaker, speakerSide, talker: { voice, mouths, said },
      grit: layer(null, 'bandpass', 1200, 0.9, sled, fine),
      hiss: layer(buffers.pink, 'highpass', 2600, 0.6, sled),
      carve: layer(buffers.white, 'bandpass', 3600, 2.4, sled),
      scrape: layer(buffers.white, 'bandpass', 1350, 1.3, side),
      boards: layer(buffers.brown, 'bandpass', 310, 5, side),
      toes: layer(buffers.white, 'bandpass', 2500, 0.7, sled),
      plough: layer(buffers.brown, 'lowpass', 850, 0.6, sled),
      crunch: layer(buffers.pink, 'bandpass', 2300, 0.8, sled),
      swish: layer(buffers.pink, 'bandpass', 700, 0.9, sled),
      suit: layer(buffers.pink, 'bandpass', 1700, 0.8, sled),
      drag: layer(buffers.brown, 'lowpass', 260, 0.7, sled),
      howl: layer(buffers.pink, 'bandpass', 520, 7, out),
      flakes: layer(buffers.white, 'highpass', 6200, 0.7, head),
      windLow: layer(buffers.brown, 'bandpass', 300, 0.8, head),
      windHigh: layer(buffers.pink, 'bandpass', 1600, 0.7, head),
      whistle: layer(buffers.white, 'bandpass', 2900, 11, head),
      air: layer(buffers.pink, 'lowpass', 650, 0.5, out),
      firs: layer(buffers.pink, 'bandpass', 2600, 0.6, out),
      murmur: [[520, 0.21], [930, 0.33], [1650, 0.47]].map(([f, rate]) => {
        const voice = layer(buffers.pink, 'bandpass', f, 1.3, crowd);
        voice.gain.gain.value = 0.55;
        waver(voice.gain.gain, rate, 0.45);
        return voice;
      }),
    };
    // No two metres of ice ring the frame alike, so its notes never quite hold still.
    hum.forEach((band, i) => waver(band.detune, 0.23 + i * 0.17, 90));
    parts.buffet = waver(parts.windLow.gain.gain, 1);
    parts.rasp = waver(parts.scrape.gain.gain, 14);
    parts.rake = waver(parts.toes.gain.gain, 19);
    parts.gust = waver(parts.air.gain.gain, 0.09);
    parts.scuff = waver(parts.suit.gain.gain, 11);
    parts.patter = waver(parts.flakes.gain.gain, 23);
    waver(parts.howl.filter.detune, 0.11, 500);
    waver(parts.firs.gain.gain, 0.13, 0.012);
  }

  /* One short sound. `to` is the sled's bus unless it belongs to the place. */
  const burst = (buffer, type, frequency, q, level, length, pan = 0, to = sled, at = 0) => {
    const source = ctx.createBufferSource(), f = filter(type, frequency, q), gain = ctx.createGain(), side = ctx.createStereoPanner(), t = ctx.currentTime + at;
    source.buffer = buffer; side.pan.value = pan;
    gain.gain.setValueAtTime(level, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + length);
    source.connect(f).connect(gain).connect(side).connect(to);
    if (to === out) side.connect(far);
    source.start(t, Math.random() * (buffer.duration - length - 0.01), length + 0.02);
  };
  const tone = (frequency, level, length, at = 0, type = 'sine', pan = 0, to = out) => {
    const o = ctx.createOscillator(), gain = ctx.createGain(), side = ctx.createStereoPanner(), t = ctx.currentTime + at;
    o.type = type; o.frequency.value = frequency; side.pan.value = pan;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(level, t + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    o.connect(gain).connect(side).connect(to);
    if (to === out) side.connect(far);
    o.start(t); o.stop(t + length);
  };
  /* Many voices at once: noise through a mouth that opens and closes again. */
  const voices = (level, rise, length, from, to, pan = 0) => {
    const source = ctx.createBufferSource(), mouth = filter('bandpass', from, 1.3), gain = ctx.createGain(), side = ctx.createStereoPanner(), t = ctx.currentTime;
    source.buffer = buffers.pink; source.loop = true; side.pan.value = pan;
    mouth.frequency.setValueAtTime(from, t);
    mouth.frequency.linearRampToValueAtTime(to, t + rise);
    mouth.frequency.linearRampToValueAtTime(from, t + length);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(level * 2.2, t + rise);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    source.connect(mouth).connect(gain).connect(side).connect(out);
    side.connect(far);
    source.start(t, Math.random() * 2); source.stop(t + length);
  };
  /* One person shouting the slider on: "hopp!" */
  const yelp = (level, pan = 0, at = 0) => {
    const t = ctx.currentTime + at, pitch = rand(150, 380), length = rand(0.14, 0.3);
    const o = ctx.createOscillator(), gain = ctx.createGain(), side = ctx.createStereoPanner();
    o.type = 'sawtooth'; side.pan.value = pan;
    o.frequency.setValueAtTime(pitch, t);
    o.frequency.linearRampToValueAtTime(pitch * rand(1.15, 1.5), t + length * 0.6);
    o.frequency.linearRampToValueAtTime(pitch * 0.9, t + length);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(level, t + 0.03);
    gain.gain.setValueAtTime(level, t + length * 0.55);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    for (const [f, q, a] of [[rand(600, 820), 4, 1], [rand(1050, 1400), 5, 0.7], [2700, 4, 0.25]]) {
      const mouth = filter('bandpass', f, q), g = gained(a);
      o.connect(mouth).connect(g).connect(gain);
    }
    gain.connect(side).connect(out);
    side.connect(far);
    o.start(t); o.stop(t + length + 0.02);
  };
  /* A cowbell shaken by one hand for a second or so: beaten sheet metal, every stroke a little different. */
  const ringer = (level, pan = 0, at = 0, strokes = 3 + Math.floor(Math.random() * 7)) => {
    const t = ctx.currentTime + at, pitch = rand(310, 880), every = rand(0.11, 0.19), side = ctx.createStereoPanner(), sum = ctx.createGain();
    side.pan.value = pan; sum.gain.value = level;
    sum.connect(side).connect(out); side.connect(far);
    const end = t + strokes * every + 0.5;
    for (const [k, a, ring, type] of [[1, 1, 0.3, 'triangle'], [1.48, 0.7, 0.22, 'sine'], [2.09, 0.55, 0.16, 'sine'], [2.71, 0.4, 0.1, 'sine'], [3.62, 0.22, 0.07, 'sine']]) {
      const o = ctx.createOscillator(), gain = ctx.createGain();
      o.type = type; o.frequency.value = pitch * k * rand(0.995, 1.005);
      gain.gain.setValueAtTime(0.0001, t);
      for (let i = 0; i < strokes; i++) {
        const at = Math.max(t, t + i * every + rand(-0.012, 0.012)), hard = a * (i % 2 ? rand(0.45, 0.8) : rand(0.8, 1));
        gain.gain.setTargetAtTime(hard, at, 0.0015);
        gain.gain.setTargetAtTime(0.0001, at + 0.006, ring / 3);
      }
      o.connect(gain).connect(sum);
      o.start(t); o.stop(end);
    }
  };
  /* Steel tube knocked: the sled against a wall, or loose in the snow. */
  const clank = (level, pan = 0, at = 0) => {
    const pitch = rand(520, 760);
    for (const [k, a, long] of [[1, 1, 0.12], [2.32, 0.6, 0.08], [3.86, 0.45, 0.05], [5.9, 0.25, 0.03]]) tone(pitch * k, level * a, long, at, 'sine', pan, sled);
    burst(buffers.white, 'bandpass', 3100, 1.2, level * 1.5, 0.035, pan, sled, at);
  };
  /* A lungful in and out. Heard in the helmet, and on the sprint. */
  const breathe = (level, period) => {
    const t = ctx.currentTime;
    for (const [from, length, f, a] of [[0, 0.36, 2300, 0.55], [0.44, 0.48, 1150, 1]]) {
      const source = ctx.createBufferSource(), mouth = filter('bandpass', f, 1.1), gain = ctx.createGain(), at = t + from * period, long = length * period;
      source.buffer = buffers.pink;
      mouth.frequency.setValueAtTime(f, at);
      mouth.frequency.linearRampToValueAtTime(f * 0.8, at + long);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(level * a * 3, at + long * 0.35);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + long);
      source.connect(mouth).connect(gain).connect(parts.head);
      source.start(at, Math.random() * 2, long + 0.02);
    }
  };
  /* Speech nobody can make out, from `from` to `to`: syllables, a breath now and then, a voice that climbs when it matters. */
  const talk = ({ voice, mouths, said }, from, to, level, keen = 0) => {
    let at = from, pitch = rand(105, 135) * (1 + keen * 0.25);
    while (at < to) {
      const long = rand(0.09, 0.2) * (1 - keen * 0.25), rest = Math.random() < 0.18 - keen * 0.1 ? rand(0.15, 0.3) : rand(0.02, 0.05);
      pitch = clamp(pitch * rand(0.93, 1.07), 95, 170 + keen * 50);
      voice.frequency.setTargetAtTime(pitch, at, 0.03);
      mouths[0].frequency.setTargetAtTime(rand(300, 800), at, 0.02);
      mouths[1].frequency.setTargetAtTime(rand(950, 2300), at, 0.02);
      said.gain.setTargetAtTime(level * rand(0.6, 1), at, 0.012);
      said.gain.setTargetAtTime(0.0001, at + long, 0.02);
      at += long + rest;
    }
    return at;
  };
  /* The loudspeakers by the start and the finish: a few words, twice, as the valley has it. */
  const announce = (length = 2.2, level = 0.05, wait = 0) => {
    const t = ctx.currentTime + wait, voice = ctx.createOscillator(), said = ctx.createGain(), cone = filter('bandpass', 1500, 0.9), echo = ctx.createDelay(0.5), again = gained(0.4);
    const mouths = [filter('bandpass', 500, 5), filter('bandpass', 1500, 6)];
    voice.type = 'sawtooth'; echo.delayTime.value = 0.21;
    said.gain.setValueAtTime(0.0001, t);
    const end = talk({ voice, mouths, said }, t, t + length, level);
    for (const m of mouths) voice.connect(m).connect(said);
    said.connect(cone).connect(out);
    cone.connect(echo).connect(again).connect(out); again.connect(far); cone.connect(far);
    voice.start(t); voice.stop(end + 0.2);
  };
  /* A gas horn in somebody's hand at the finish. */
  const horn = (length = 0.9, level = 0.09, pan = 0, at = 0) => {
    const t = ctx.currentTime + at, gain = ctx.createGain(), bell = filter('lowpass', 2400, 1.5), side = ctx.createStereoPanner(), pitch = rand(390, 450);
    side.pan.value = pan;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(level, t + 0.03);
    gain.gain.setValueAtTime(level, t + length - 0.08);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    for (const k of [1, 1.262, 2.005]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(pitch * k * 0.96, t);
      o.frequency.exponentialRampToValueAtTime(pitch * k, t + 0.06);
      o.frequency.setValueAtTime(pitch * k, t + length - 0.1);
      o.frequency.exponentialRampToValueAtTime(pitch * k * 0.95, t + length);
      o.connect(bell);
      o.start(t); o.stop(t + length + 0.02);
    }
    bell.connect(gain).connect(side).connect(out);
    side.connect(far);
  };
  /* Two fingers in the mouth. */
  const whistle = (level, pan = 0, at = 0) => {
    const t = ctx.currentTime + at, o = ctx.createOscillator(), gain = ctx.createGain(), side = ctx.createStereoPanner(), f = rand(1900, 2500), long = rand(0.3, 0.6);
    side.pan.value = pan;
    o.frequency.setValueAtTime(f * 0.8, t);
    o.frequency.exponentialRampToValueAtTime(f * 1.25, t + long * 0.35);
    o.frequency.exponentialRampToValueAtTime(f, t + long);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(level, t + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + long);
    o.connect(gain).connect(side).connect(out);
    side.connect(far);
    o.start(t); o.stop(t + long + 0.02);
  };

  let lastStrain = 0, sinceScuff = 9, lastLoad = 1, sinceSurge = 0, saidUntil = 0, nextBell = 0, nextYelp = 0, nextBreath = 0, effort = 0.2, stir = 0, lastFoot = 1, wasNear = 0;
  return Object.assign(audio, {
    start,
    get running() { return ctx?.state === 'running'; },
    toggle() {
      audio.muted = !audio.muted;
      try { localStorage.setItem('alpenslide-muted', audio.muted ? '1' : '0'); } catch { /* as above */ }
      if (ctx) ease(out.gain, audio.muted ? 0 : LEVEL, 0.03);
      return audio.muted;
    },
    /* Every frame. riding 0..1: how much of the slider's weight is on the ice through the runners;
       speed in m/s; load in g; rub 0..1 against a wall, on `side` (-1 left .. 1 right); yaw in radians;
       toes 0..1 dragged; plough: how deep in the snow beside the run; fall: m/s through the air once thrown
       off, turning over by `tumble` radians; slide: m/s of a slider off the sled and sliding down the ice on their suit;
       strain 0..1: how nearly a knock has thrown the body off the saddle; headwind: m/s of the day's wind in the face
       (a tailwind is negative); snowing 0..1: snow in the air; under 0..1: a bridge overhead; speaker 0..1: a loudspeaker close by, on `speakerSide`; near 0..1: how close the crowd is,
       on `crowdSide`; inside: in the helmet; wind 0..1: the day's own wind; level: the whole mix.
       rival: { ahead (m along the run, behind is negative), speed } while another sled is on the ice.
       ear: { distance (m), closing (m/s, moving away is positive), pan } when it is heard from beside the run. */
    update(dt, { riding = 0, speed = 0, load = 1, rub = 0, side = 0, yaw = 0, toes = 0, plough = 0, fall = 0, tumble = 0, slide = 0, strain = 0, headwind = 0, snowing = 0, under = 0, speaker = 0, speakerSide = 0, near = 0, crowdSide = 0, inside = false, wind = 0.25, level = 1, ear: from = null, rival = null } = {}) {
      if (!ctx) return;
      const v = Math.min(1.25, speed / 36), press = clamp((load - 1) / 4), weight = Math.min(1, load * 1.5), skid = Math.min(1, Math.abs(yaw) * 9);
      const d = from ? from.distance : 0, shift = from ? clamp(340 / (340 + from.closing), 0.8, 1.25) : 1;
      if (!audio.muted) ease(out.gain, LEVEL * level, 0.25);
      ease(ear.gain.gain, from ? Math.min(1.15, 7 / (d + 3)) : 1, 0.05);
      ease(ear.low.frequency, from ? Math.max(1800, 16000 / (1 + d / 14)) : 20000, 0.05);
      ease(ear.pan.pan, from ? clamp(from.pan, -0.85, 0.85) : 0, 0.05);
      ease(ear.far.gain, from ? Math.min(0.5, 0.04 + d / 70) : 0.04, 0.1);

      // Steel on ice.
      const pace = Math.max(0.05, speed / 20) * shift;
      ease(parts.ice.playbackRate, pace);
      ease(parts.fine.playbackRate, pace * 1.7);
      ease(parts.rumble.gain.gain, riding * v ** 1.2 * (0.22 + press * 0.42) * weight);
      ease(parts.rumble.filter.frequency, (140 + v * 300 + press * 160) * shift);
      ease(parts.frame.gain, riding * v * (0.2 + press * 0.75) * weight);
      parts.hum.forEach((band, i) => ease(band.frequency, BODY[i][0] * shift * (1 + press * 0.05)));
      ease(parts.grit.gain.gain, riding * v * v * (0.3 + press * 0.4 + skid * 0.3));
      ease(parts.grit.filter.frequency, (900 + v * 1300) * shift);
      ease(parts.hiss.gain.gain, riding * v * v * (0.1 + skid * 0.25));
      ease(parts.hiss.filter.frequency, (2200 + v * 1500) * shift);
      // Into a bend the weight comes on all at once, and the ice answers.
      const surge = dt > 0 ? (load - lastLoad) / dt : 0;
      lastLoad = load; sinceSurge += dt;
      if (riding > 0.9 && surge > 6 && sinceSurge > 0.9 && v > 0.4) { sinceSurge = 0; burst(buffers.brown, 'lowpass', 150, 0.8, Math.min(1, surge / 25) * v * 0.9, 0.4); }
      const close = rival ? clamp(1 - Math.abs(rival.ahead) / 30) : 0, theirs = rival ? Math.min(1.25, rival.speed / 36) : 0;
      ease(parts.other.gain.gain, from ? 0 : close * close * theirs * 0.5, 0.08);
      if (rival) { ease(parts.other.source.playbackRate, Math.max(0.05, rival.speed / 20), 0.08); ease(parts.other.filter.frequency, 350 + close * 900 + theirs * 500, 0.08); }
      // Askew, the runners cut instead of sliding.
      ease(parts.carve.gain.gain, riding * v * v * skid * 0.2);
      ease(parts.carve.filter.frequency, (3200 + v * 1400) * shift);
      // A wall rubbed along: ice scraped, and the boards behind it drumming.
      const rubbed = speed > 0.5 ? rub * Math.max(0.2, v) : 0;
      ease(parts.scrape.gain.gain, rubbed * 0.3, 0.03); ease(parts.rasp.depth, rubbed * 0.22, 0.03);
      ease(parts.boards.gain.gain, rubbed * 0.9, 0.03);
      ease(parts.side.pan, clamp(side, -1, 1) * 0.7, 0.05);
      const raked = riding * toes * Math.min(1, speed / 14);
      ease(parts.toes.gain.gain, raked * 0.1, 0.03); ease(parts.rake.depth, raked * 0.08, 0.03);
      const snow = Math.min(1, plough / 4);
      ease(parts.plough.gain.gain, snow * 0.8, 0.04);
      ease(parts.crunch.gain.gain, snow * 0.1, 0.04);
      ease(parts.arch.gain, under * 0.55, 0.04);
      // The commentator is always talking; it is only by a loudspeaker that anyone hears him, and he rises with the crowd.
      if (saidUntil < ctx.currentTime + 0.25) saidUntil = talk(parts.talker, Math.max(saidUntil, ctx.currentTime), ctx.currentTime + 0.8, 1, stir);
      ease(parts.speaker.gain, speaker * speaker * 0.06, 0.08);
      ease(parts.speakerSide.pan, clamp(speakerSide, -1, 1) * 0.7, 0.1);
      // Off the sled and down the ice on the suit: cloth and plastic dragged over it, and the weight of a body behind.
      const dragged = Math.min(1, slide / 18);
      ease(parts.suit.gain.gain, dragged * 0.22, 0.04); ease(parts.scuff.depth, dragged * 0.15, 0.04);
      ease(parts.suit.filter.frequency, 1100 + dragged * 1500, 0.04);
      ease(parts.drag.gain.gain, dragged * 0.5, 0.04);
      // Nearly thrown across the saddle: the suit scuffs over it and the breath is knocked out.
      if (strain > 0.7 && lastStrain <= 0.7 && sinceScuff > 0.8) {
        sinceScuff = 0; effort = Math.min(1, effort + 0.25);
        burst(buffers.pink, 'bandpass', 800, 1, 0.55, 0.16); burst(buffers.pink, 'bandpass', 1300, 1.2, from ? 0 : 0.3, 0.3, 0, parts.head, 0.05);
      }
      lastStrain = strain; sinceScuff += dt;
      // Thrown: a body turning over in the air, heard each time round.
      const round = Math.abs(Math.sin(tumble));
      ease(parts.swish.gain.gain, Math.min(1, fall / 20) * (0.1 + 0.32 * round), 0.03);
      ease(parts.swish.filter.frequency, 450 + 700 * round, 0.03);
      // Up a wall, the wall is beside the ear and throws the sound back from there.
      ease(parts.wall.pan, clamp(side, -1, 1) * 0.6, 0.1);
      ease(parts.walls.gain, 0.4 + Math.min(0.5, Math.abs(side) * 0.35) * riding, 0.1);

      // The wind the slider makes, which a camera beside the run does not hear.
      const w = from ? 0 : clamp((speed + headwind) / 36, 0, 1.35);
      // A day's own wind howls in the gantries and the firs once it is a gale, and falling snow ticks on the visor and deadens the valley.
      ease(parts.howl.gain.gain, clamp((wind - 0.4) / 0.5) ** 2 * 0.35, 0.4);
      const flakes = from ? 0 : snowing * (0.15 + w * w);
      ease(parts.flakes.gain.gain, flakes * (inside ? 0.09 : 0.035), 0.2); ease(parts.patter.depth, flakes * (inside ? 0.08 : 0.03), 0.2);
      ease(far.gain, 0.3 * (1 - 0.55 * snowing), 0.5);
      ease(parts.windLow.gain.gain, w * w * (inside ? 0.3 : 0.16), 0.12);
      ease(parts.windLow.filter.frequency, 260 + w * w * 700, 0.12);
      ease(parts.buffet.depth, w * w * (inside ? 0.14 : 0.07), 0.12);
      ease(parts.buffet.source.playbackRate, 0.6 + w * 2.4, 0.2);
      ease(parts.windHigh.gain.gain, w ** 3 * (inside ? 0.07 : 0.12), 0.12);
      ease(parts.windHigh.filter.frequency, 1400 + w * 2600, 0.12);
      ease(parts.whistle.gain.gain, inside ? clamp(w - 0.55) ** 2 * 0.22 : 0, 0.15);
      ease(parts.whistle.filter.frequency, 2700 + w * 1100, 0.15);
      ease(muffle.frequency, inside ? 4200 : 19000, 0.2);
      ease(boom.gain, inside ? 5 : 0, 0.2);
      // The valley's own air: a breath over the snow, and the firs.
      ease(parts.air.gain.gain, 0.025 + wind * 0.11, 0.5);
      ease(parts.gust.depth, 0.012 + wind * 0.08, 0.5);
      ease(parts.firs.gain.gain, 0.012 + wind * 0.05, 0.5);

      // The crowd stirs as the sled comes, and takes a moment to settle.
      const passing = near * clamp(speed / 12);
      stir += (passing - stir) * Math.min(1, dt * (passing > stir ? 6 : 0.7));
      ease(parts.crowd.gain, near * (0.07 + stir * 0.12), 0.15);
      ease(parts.crowdSide.pan, clamp(crowdSide, -1, 1) * 0.6, 0.2);
      const where = () => clamp(crowdSide * 0.6 + rand(-0.35, 0.35), -1, 1);
      nextBell -= dt; nextYelp -= dt;
      if (near > 0.08 && nextBell <= 0) { nextBell = rand(0.35, 1.1) / (0.35 + near + stir * 2); ringer(near * (0.03 + stir * 0.035), where()); }
      if (near > 0.08 && nextYelp <= 0) { nextYelp = rand(0.3, 1.3) / (0.2 + stir * 3); if (stir > 0.05) yelp(near * (0.014 + stir * 0.032), where()); }
      if (near > 0.5 && wasNear <= 0.5 && speed > 8 && Math.random() < 0.5) whistle(0.02, where(), rand(0, 0.4));
      wasNear = near;

      // Breath: hard after the sprint, held in the weight of a bend.
      effort += (0.18 + press * 0.3 - effort) * Math.min(1, dt / 14);
      const heard = from ? 0 : inside ? 0.022 + 0.05 * effort : riding < 0.9 && speed > 0.5 ? 0.04 * effort : 0.006 * effort;
      nextBreath -= dt;
      if (nextBreath <= 0) {
        const period = 1 / (0.38 + effort * 1.05);
        if (press > 0.5 && !from) nextBreath = 0.2;
        else { nextBreath = period; if (heard > 0.002) breathe(heard, period); }
      }
    },
    /* A spiked shoe on the ice, left and right in turn. */
    foot(which = (lastFoot = -lastFoot)) {
      if (!ctx) return;
      const pan = which * 0.25;
      burst(buffers.white, 'highpass', rand(2600, 3400), 0.9, 0.3, 0.05, pan);
      burst(buffers.pink, 'bandpass', rand(1100, 1500), 1.4, 0.5, 0.09, pan);
      burst(buffers.brown, 'lowpass', 170, 0.8, 0.7, 0.11, pan);
      effort = Math.min(1, effort + 0.11);
    },
    /* Something heavy met something: the sled a wall or the ice again; with `snow` the drift beside the run; with `body` a slider without a sled, on the ice. */
    thud(size, { snow = false, body = false, side = 0 } = {}) {
      if (!ctx) return;
      const pan = clamp(side, -1, 1) * 0.6;
      burst(buffers.brown, 'lowpass', snow ? 150 : 230, 0.7, 1.5 * size, snow ? 0.42 : 0.3, pan);
      if (snow) { burst(buffers.pink, 'bandpass', 1500, 0.6, 0.55 * size, 0.28, pan); burst(buffers.pink, 'highpass', 2600, 0.6, 0.22 * size, 0.7, pan, sled, 0.03); }
      else if (body) { burst(buffers.pink, 'bandpass', 700, 0.9, 0.9 * size, 0.12, pan); burst(buffers.white, 'bandpass', 2400, 1, 0.25 * size, 0.05, pan); }
      else {
        burst(buffers.white, 'bandpass', 1900, 0.8, 0.5 * size, 0.18, pan);
        burst(buffers.brown, 'bandpass', 310, 4, 1.6 * size, 0.22, pan);
        if (size > 0.3) clank(0.1 * size, pan, 0.01);
      }
    },
    /* Paper shot into the air over the run-out. */
    pop() {
      if (!ctx) return;
      for (const [at, pan] of [[0, -0.5], [0.07, 0.5], [0.16, -0.2]]) { burst(buffers.brown, 'lowpass', 260, 0.7, 0.9, 0.25, pan, out, at); burst(buffers.white, 'bandpass', 1100, 0.7, 0.35, 0.12, pan, out, at); }
    },
    /* The sled comes loose and goes its own way. */
    clatter() { if (ctx) for (let i = 0, at = 0.05; i < 6; i++, at += rand(0.07, 0.22)) clank(0.16 * 0.75 ** i, rand(-0.5, 0.5), at); },
    /* The bell that sends a rider off. */
    bell() { if (ctx) for (const [k, a, long] of [[1, 1, 1.8], [2.02, 0.5, 1.2], [2.76, 0.35, 0.9], [4.07, 0.22, 0.6], [5.4, 0.2, 0.4]]) tone(660 * k, 0.09 * a, long); },
    announce(length, level, wait) { if (ctx) announce(length, level, wait); },
    cheer(size) {
      if (!ctx) return;
      voices(0.3 * size, 0.5, 4.5, 800, 1500);
      voices(0.18 * size, 0.8, 5.5, 500, 900, rand(-0.5, 0.5));
      for (let i = 0; i < 10 * size; i++) ringer(0.03, rand(-0.8, 0.8), rand(0.1, 2.6));
      for (let i = 0; i < 14 * size; i++) yelp(rand(0.01, 0.028), rand(-0.8, 0.8), rand(0.1, 3));
      for (let i = 0; i < 3 * size; i++) whistle(0.025, rand(-0.8, 0.8), rand(0.3, 2.5));
      stir = 1;
    },
    gasp() { if (ctx) { voices(0.12, 0.12, 0.9, 1300, 700); voices(0.08, 0.3, 2.2, 700, 420, rand(-0.4, 0.4)); } },
    /* Through a timing gate: the air shut between its posts for a moment. */
    pass() {
      if (!ctx) return;
      const source = ctx.createBufferSource(), f = filter('bandpass', 900, 1.2), gain = ctx.createGain(), t = ctx.currentTime;
      source.buffer = buffers.pink;
      f.frequency.setValueAtTime(700, t); f.frequency.exponentialRampToValueAtTime(2600, t + 0.09); f.frequency.exponentialRampToValueAtTime(500, t + 0.3);
      gain.gain.setValueAtTime(0.0001, t); gain.gain.exponentialRampToValueAtTime(0.5, t + 0.08); gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
      source.connect(f).connect(gain).connect(parts.head);
      source.start(t, Math.random() * 3, 0.36);
    },
    beep(high) { if (ctx) tone(high ? 1320 : 880, 0.13, high ? 0.5 : 0.16, 0, 'triangle'); },
    /* Over the line: horns from the stand, two for a medal, and the loudspeakers with the time. */
    finish(medal) {
      if (!ctx) return;
      horn(medal ? 1.1 : 0.7, 0.1, rand(-0.6, -0.2), 0.15);
      if (medal) { horn(0.5, 0.085, rand(0.2, 0.6), 0.5); horn(0.9, 0.085, rand(0.2, 0.6), 1.15); }
      announce(2.6, 0.04, 1.8);
    },
    fanfare(medal) { this.finish(medal); },
    rest() { if (ctx) this.update(0, {}); },
    sleep() { ctx?.suspend(); },
    wake() { ctx?.resume(); },
  });
}
