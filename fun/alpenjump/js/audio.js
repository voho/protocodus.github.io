/* Everything heard is made here: skis in the ice tracks, the wind in the
   helmet, a heart, breath, cowbells and the crowd. (Grown from Eiskanal's.) */
export function createAudio() {
  let ctx = null, out, parts;
  const audio = { muted: false };
  try { audio.muted = localStorage.getItem('alpenjump-muted') === '1'; } catch { /* storage can be closed off */ }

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
    out.connect(limit).connect(ctx.destination);
    const white = noise(3, 'white'), brown = noise(3, 'brown');
    parts = {
      roar: layer(brown, 'bandpass', 110, 0.7), hiss: layer(white, 'bandpass', 2600, 0.8),
      wind: layer(brown, 'lowpass', 500, 0.4), whistle: layer(white, 'bandpass', 1500, 5), crowd: layer(white, 'bandpass', 950, 1.1),
    };
    parts.white = white; parts.brown = brown;
  }

  const burst = (buffer, type, frequency, q, level, length, pan = 0) => {
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain(), side = ctx.createStereoPanner();
    source.buffer = buffer; filter.type = type; filter.frequency.value = frequency; filter.Q.value = q; side.pan.value = pan;
    gain.gain.setValueAtTime(level, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + length);
    source.connect(filter).connect(gain).connect(side).connect(out);
    source.start(0, Math.random() * 2, length);
  };
  const tone = (frequency, level, length, at = 0, type = 'sine') => {
    const o = ctx.createOscillator(), gain = ctx.createGain(), t = ctx.currentTime + at;
    o.type = type; o.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(level, t + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    o.connect(gain).connect(out);
    o.start(t); o.stop(t + length);
  };

  let bell = 0;
  return Object.assign(audio, {
    start,
    get running() { return ctx?.state === 'running'; },
    toggle() {
      audio.muted = !audio.muted;
      try { localStorage.setItem('alpenjump-muted', audio.muted ? '1' : '0'); } catch { /* as above */ }
      if (ctx) ease(out.gain, audio.muted ? 0 : 0.85, 0.03);
      return audio.muted;
    },
    /* track: 0..1 skis in the tracks, speed in m/s through the air, gust -1..1,
       slide: 0..1 skis on snow, near: how loud the crowd is, 0..1 */
    update(dt, { track = 0, speed = 0, gust = 0, slide = 0, near = 0, calm = 0 }) {
      if (!ctx) return;
      const v = Math.min(1.3, speed / 30);
      ease(parts.roar.gain.gain, track * v * 0.9 + slide * v * 0.35);
      ease(parts.roar.filter.frequency, 60 + v * 110);
      ease(parts.hiss.gain.gain, track * v * v * 0.10 + slide * v * 0.16);
      ease(parts.hiss.filter.frequency, 1700 + v * 2100);
      ease(parts.wind.gain.gain, v * v * (0.7 + 0.3 * gust) + 0.05 + calm * 0.05 * (1 + gust), 0.1);
      ease(parts.wind.filter.frequency, 220 + v * v * 800 * (1 + 0.25 * gust), 0.1);
      ease(parts.whistle.gain.gain, v * v * Math.max(0, 0.05 + 0.09 * gust), 0.08);
      ease(parts.whistle.filter.frequency, 1100 + v * 700 + gust * 500, 0.1);
      ease(parts.crowd.gain.gain, near * 0.2, 0.25);
      ease(parts.crowd.filter.frequency, 900 + Math.sin(ctx.currentTime * 2.1) * 120);
      bell -= dt;
      if (near > 0.12 && bell <= 0) {
        bell = 0.07 + Math.random() * 0.25 / near;
        const f = 520 + Math.random() * 500;
        for (const [k, a] of [[1, 1], [1.51, 0.7], [2.43, 0.45]]) tone(f * k, near * 0.035 * a, 0.22);
      }
    },
    /* One beat of the heart: two soft thumps. */
    heart(level) {
      if (!ctx) return;
      for (const [at, f, a] of [[0, 58, 1], [0.13, 47, 0.7]]) tone(f, 0.55 * level * a, 0.16, at);
    },
    breath(out, level = 1) { if (ctx) burst(parts.white, 'bandpass', out ? 700 : 1300, 0.9, 0.05 * level, out ? 0.9 : 0.6); },
    /* Off the table: the tracks let go, and the air takes over. */
    whoosh() { if (ctx) { burst(parts.brown, 'lowpass', 900, 0.5, 1.1, 0.7); burst(parts.white, 'bandpass', 3200, 0.7, 0.12, 0.35); } },
    foot() { if (ctx) burst(parts.white, 'bandpass', 1500 + Math.random() * 500, 1.2, 0.32, 0.09, Math.random() * 0.4 - 0.2); },
    thud(size) { if (ctx) { burst(parts.brown, 'lowpass', 240, 0.7, 1.3 * size, 0.32); burst(parts.white, 'bandpass', 1900, 0.8, 0.5 * size, 0.2); } },
    beep(high) { if (ctx) tone(high ? 1320 : 880, 0.16, high ? 0.5 : 0.16, 0, 'triangle'); },
    fanfare(medal) { if (ctx) [523, 659, 784, ...(medal ? [1047] : [])].forEach((f, i) => { tone(f, 0.12, 0.7, i * 0.13, 'triangle'); tone(f / 2, 0.08, 0.7, i * 0.13, 'triangle'); }); },
    rest() { if (ctx) this.update(0, {}); },
    sleep() { ctx?.suspend(); },
    wake() { ctx?.resume(); },
  });
}
