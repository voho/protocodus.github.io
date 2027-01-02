/* Everything heard is made here: steel on ice, the wind, the walls, feet on
   the start, cowbells and the crowd. */
export function createAudio() {
  let ctx = null, out, far, muffle, parts;
  const audio = { muted: false };
  try { audio.muted = localStorage.getItem('alpenslide-muted') === '1'; } catch { /* storage can be closed off */ }

  const noise = (seconds, colour) => {
    const buffer = ctx.createBuffer(2, ctx.sampleRate * seconds, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buffer.getChannelData(c);
      let low = 0;
      for (let i = 0; i < d.length; i++) {
        const white = Math.random() * 2 - 1;
        low += (white - low) * 0.06;
        d[i] = colour === 'brown' ? low * 4 : white;
      }
    }
    return buffer;
  };
  const layer = (buffer, type, frequency, q) => {
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
    source.buffer = buffer; source.loop = true; source.start(0, Math.random());
    filter.type = type; filter.frequency.value = frequency; filter.Q.value = q;
    gain.gain.value = 0;
    source.connect(filter).connect(gain).connect(out);
    return { source, filter, gain };
  };
  const ease = (param, value, time = 0.06) => param.setTargetAtTime(value, ctx.currentTime, time);

  function start() {
    if (ctx) { ctx.resume(); return; }
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    ctx = new Context();
    out = ctx.createGain();
    out.gain.value = audio.muted ? 0 : 0.85;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -14; limit.ratio.value = 5;
    // Inside the helmet the highs are shut out.
    muffle = ctx.createBiquadFilter();
    muffle.type = 'lowpass'; muffle.frequency.value = 18000;
    out.connect(muffle).connect(limit).connect(ctx.destination);
    const white = noise(3, 'white'), brown = noise(3, 'brown');
    // The valley answers every knock, bell and shout: a second and a half of dying noise.
    const valley = ctx.createConvolver(), tail = ctx.createBuffer(2, ctx.sampleRate * 1.6, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = tail.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3 * (i < ctx.sampleRate * 0.03 ? 0 : 1);
    }
    valley.buffer = tail;
    far = ctx.createGain();
    far.gain.value = 0.3;
    far.connect(valley).connect(out);
    parts = {
      roar: layer(brown, 'bandpass', 130, 0.7), hiss: layer(white, 'bandpass', 2400, 0.8), ring: layer(white, 'bandpass', 610, 9),
      wind: layer(brown, 'lowpass', 500, 0.4), scrape: layer(white, 'bandpass', 1150, 1.6), crowd: layer(white, 'bandpass', 950, 1.1),
    };
    parts.white = white; parts.brown = brown;
    // The runners chatter over the ice when they are pressed into it.
    const chatter = ctx.createOscillator(), depth = ctx.createGain();
    chatter.type = 'triangle'; chatter.frequency.value = 20; depth.gain.value = 0;
    chatter.connect(depth).connect(parts.roar.gain.gain);
    chatter.start();
    Object.assign(parts, { chatter, depth });
  }

  const burst = (buffer, type, frequency, q, level, length, pan = 0) => {
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain(), side = ctx.createStereoPanner();
    source.buffer = buffer; filter.type = type; filter.frequency.value = frequency; filter.Q.value = q; side.pan.value = pan;
    gain.gain.setValueAtTime(level, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + length);
    source.connect(filter).connect(gain).connect(side).connect(out);
    side.connect(far);
    source.start(0, Math.random() * 2, length);
  };
  const tone = (frequency, level, length, at = 0, type = 'sine') => {
    const o = ctx.createOscillator(), gain = ctx.createGain(), t = ctx.currentTime + at;
    o.type = type; o.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(level, t + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    o.connect(gain).connect(out);
    gain.connect(far);
    o.start(t); o.stop(t + length);
  };
  /* Many voices at once: noise through a mouth that opens and closes again. */
  const voices = (level, rise, length, from, to) => {
    const source = ctx.createBufferSource(), mouth = ctx.createBiquadFilter(), gain = ctx.createGain(), t = ctx.currentTime;
    source.buffer = parts.white; source.loop = true;
    mouth.type = 'bandpass'; mouth.Q.value = 1.3;
    mouth.frequency.setValueAtTime(from, t);
    mouth.frequency.linearRampToValueAtTime(to, t + rise);
    mouth.frequency.linearRampToValueAtTime(from, t + length);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(level, t + rise);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    source.connect(mouth).connect(gain).connect(out);
    gain.connect(far);
    source.start(t, Math.random() * 2); source.stop(t + length);
  };

  let nextBell = 0;
  return Object.assign(audio, {
    start,
    get running() { return ctx?.state === 'running'; },
    toggle() {
      audio.muted = !audio.muted;
      try { localStorage.setItem('alpenslide-muted', audio.muted ? '1' : '0'); } catch { /* as above */ }
      if (ctx) ease(out.gain, audio.muted ? 0 : 0.85, 0.03);
      return audio.muted;
    },
    /* riding 0..1, speed in m/s, load in g, near: how close the crowd is, 0..1 */
    update(dt, { riding = 0, speed = 0, load = 1, rub = 0, yaw = 0, near = 0, inside = false }) {
      if (!ctx) return;
      const v = Math.min(1.2, speed / 36) * riding, press = Math.max(0, Math.min(1, (load - 1) / 4));
      ease(parts.roar.gain.gain, v * (0.55 + press * 1.0) * Math.min(1, load * 1.5));
      ease(parts.roar.filter.frequency, 70 + v * 120 + press * 90);
      ease(parts.hiss.gain.gain, v * v * (0.045 + Math.min(0.12, Math.abs(yaw) * 1.2)));
      ease(parts.hiss.filter.frequency, 1700 + v * 1900);
      ease(parts.ring.gain.gain, v * (0.05 + press * 0.22));
      ease(parts.ring.filter.frequency, 380 + v * 330 + press * 120);
      ease(parts.wind.gain.gain, (v * v * (inside ? 1.0 : 0.62)) + 0.035, 0.12);
      ease(parts.wind.filter.frequency, 240 + v * v * 900, 0.12);
      ease(parts.depth.gain, v * press * 0.5);
      ease(parts.chatter.frequency, 16 + v * 34);
      ease(muffle.frequency, inside ? 5200 : 18000, 0.2);
      ease(parts.scrape.gain.gain, rub * v * 0.42, 0.03);
      ease(parts.crowd.gain.gain, near * 0.13, 0.15);
      ease(parts.crowd.filter.frequency, 900 + Math.sin(ctx.currentTime * 2.1) * 120);
      nextBell -= dt;
      if (near > 0.1 && nextBell <= 0) {
        nextBell = 0.09 + Math.random() * 0.2;
        const f = 520 + Math.random() * 500;
        for (const [k, a] of [[1, 1], [1.51, 0.7], [2.43, 0.45]]) tone(f * k, near * 0.05 * a, 0.22);
      }
    },
    foot() { if (ctx) burst(parts.white, 'bandpass', 1500 + Math.random() * 500, 1.2, 0.32, 0.09, Math.random() * 0.4 - 0.2); },
    thud(size) { if (ctx) { burst(parts.brown, 'lowpass', 240, 0.7, 1.3 * size, 0.32); burst(parts.white, 'bandpass', 1900, 0.8, 0.5 * size, 0.2); } },
    /* The bell that sends a rider off. */
    bell() { if (ctx) for (const [k, a, long] of [[1, 1, 1.6], [2.02, 0.5, 1.1], [2.76, 0.35, 0.8], [5.4, 0.2, 0.4]]) tone(660 * k, 0.1 * a, long); },
    cheer(size) { if (ctx) { voices(0.22 * size, 0.5, 3.5, 800, 1500); for (let i = 0; i < 14 * size; i++) tone(520 + Math.random() * 600, 0.03, 0.25, 0.3 + Math.random() * 2.2); } },
    gasp() { if (ctx) voices(0.12, 0.12, 0.9, 1300, 700); },
    beep(high) { if (ctx) tone(high ? 1320 : 880, 0.16, high ? 0.5 : 0.16, 0, 'triangle'); },
    fanfare(medal) { if (ctx) [523, 659, 784, ...(medal ? [1047] : [])].forEach((f, i) => { tone(f, 0.12, 0.7, i * 0.13, 'triangle'); tone(f / 2, 0.08, 0.7, i * 0.13, 'triangle'); }); },
    rest() { if (ctx) this.update(0, {}); },
    sleep() { ctx?.suspend(); },
    wake() { ctx?.resume(); },
  });
}
