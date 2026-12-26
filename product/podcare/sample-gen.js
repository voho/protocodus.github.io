// Synthetic dual-mic podcast sample generator (48 kHz mono Float32Arrays).
// Produces an ~8 second realistic speech-like recording with common podcast
// defects so users can audition the full Podcare pipeline in one click:
//   - 50 Hz mains hum + 100/150/200 Hz harmonics
//   - Broadband room noise
//   - Sibilant high-frequency bursts & a soft unvoiced breath
//   - Low-frequency plosive/desk thump & brief click/dropout
//   - 2.25 s shared dead-air pause (trimmed when Tighten is enabled)
//   - +32 ms (+1536 sample) acoustic crosstalk lag on Track 2
//   - ~6 dB loudness drift on Track 2 relative to Track 1

const SAMPLE_RATE = 48000;
const DURATION_S = 8.0;

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rng) {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

// Simple 2-pole resonator (biquad bandpass) for formant shaping.
function makeResonator(freqHz, bwHz, sr) {
  const r = Math.exp((-Math.PI * bwHz) / sr);
  const cosW = Math.cos((2 * Math.PI * freqHz) / sr);
  return {
    a1: 2 * r * cosW,
    a2: -r * r,
    g: (1 - r) * 0.55,
    y1: 0,
    y2: 0,
    process(x) {
      const y = this.g * x + this.a1 * this.y1 + this.a2 * this.y2;
      this.y2 = this.y1;
      this.y1 = y;
      return y;
    },
    retune(newFreqHz, newBwHz) {
      const nr = Math.exp((-Math.PI * newBwHz) / sr);
      this.a1 = 2 * nr * Math.cos((2 * Math.PI * newFreqHz) / sr);
      this.a2 = -nr * nr;
      this.g = (1 - nr) * 0.55;
    },
  };
}

const VOWELS = [
  { f1: 520, b1: 75, f2: 1180, b2: 110, f3: 2450, b3: 160 },
  { f1: 390, b1: 65, f2: 2050, b2: 120, f3: 2780, b3: 170 },
  { f1: 690, b1: 90, f2: 1320, b2: 120, f3: 2550, b3: 180 },
  { f1: 440, b1: 70, f2: 960, b2: 100, f3: 2400, b3: 150 },
];

function renderSpeechSegment(dest, startS, endS, { sr, baseF0, gain, rng, sibilants = [], vowelShift = 0 }) {
  const startIdx = Math.max(0, Math.floor(startS * sr));
  const endIdx = Math.min(dest.length, Math.ceil(endS * sr));
  const len = endIdx - startIdx;
  if (len <= 0) return;

  const r1 = makeResonator(VOWELS[0].f1, VOWELS[0].b1, sr);
  const r2 = makeResonator(VOWELS[0].f2, VOWELS[0].b2, sr);
  const r3 = makeResonator(VOWELS[0].f3, VOWELS[0].b3, sr);

  let phase = 0;
  let lastVowel = -1;
  let prevNoise = 0;

  for (let i = 0; i < len; i++) {
    const tLocal = i / sr;
    const tAbs = (startIdx + i) / sr;

    // Syllabic cadence (~4.1 syllables/s) with natural dips between words.
    const syl = 0.5 + 0.5 * Math.sin(2 * Math.PI * 4.1 * tLocal - 0.7);
    const wordGate = 0.35 + 0.65 * Math.max(0, Math.sin(2 * Math.PI * 1.45 * tLocal + 0.25));
    const fadeIn = Math.min(1, tLocal / 0.035);
    const fadeOut = Math.min(1, (len - i) / (0.045 * sr));
    const env = Math.pow(syl, 0.75) * wordGate * fadeIn * fadeOut;

    const vowelIdx = (Math.floor(tLocal * 3.1) + vowelShift) % VOWELS.length;
    if (vowelIdx !== lastVowel) {
      lastVowel = vowelIdx;
      const v = VOWELS[vowelIdx];
      const fScale = baseF0 > 160 ? 1.14 : 1.0;
      r1.retune(v.f1 * fScale, v.b1);
      r2.retune(v.f2 * fScale, v.b2);
      r3.retune(v.f3 * fScale, v.b3);
    }

    // Glottal pitch contour with gentle declination + subtle vibrato/drift.
    const f0 = baseF0 * (1.06 - 0.14 * (tLocal / Math.max(0.2, endS - startS))) +
      3.5 * Math.sin(2 * Math.PI * 5.2 * tLocal);
    phase += f0 / sr;
    if (phase >= 1) phase -= 1;

    // Rich harmonic pulse (LF-like tilted saw/impulse mix).
    const pulse = phase < 0.16
      ? Math.sin((Math.PI * phase) / 0.16)
      : -0.35 * Math.exp(-(phase - 0.16) * 7.5);
    const excite = pulse + 0.025 * gaussian(rng);

    let sample = (r1.process(excite) * 1.15 + r2.process(excite) * 0.65 + r3.process(excite) * 0.28) * env;

    // Inject crisp sibilant bursts (6–8 kHz energy) inside phrases.
    for (let s = 0; s < sibilants.length; s++) {
      const sibT = sibilants[s];
      const dist = tAbs - sibT;
      if (dist >= 0 && dist < 0.11) {
        const w = Math.sin((Math.PI * dist) / 0.11);
        const raw = gaussian(rng);
        const hp = raw - prevNoise;
        prevNoise = raw;
        sample += hp * 0.26 * w;
      }
    }

    dest[startIdx + i] += sample * gain;
  }
}

function addHumAndNoise(buf, sr, { humGain, noiseGain, humPhaseOffset, rng }) {
  const w50 = (2 * Math.PI * 50) / sr;
  for (let i = 0; i < buf.length; i++) {
    const p = w50 * i + humPhaseOffset;
    const hum = humGain * (
      Math.sin(p) +
      0.52 * Math.sin(2 * p + 0.4) +
      0.34 * Math.sin(3 * p - 0.2) +
      0.16 * Math.sin(4 * p + 1.1)
    );
    const noise = noiseGain * gaussian(rng);
    buf[i] += hum + noise;
  }
}

function addPlosive(buf, atS, sr, amp) {
  const start = Math.floor(atS * sr);
  const len = Math.floor(0.085 * sr);
  for (let i = 0; i < len && start + i < buf.length; i++) {
    const t = i / sr;
    const env = Math.sin((Math.PI * i) / len) * Math.exp(-t * 18);
    buf[start + i] += amp * env * Math.sin(2 * Math.PI * 88 * t);
  }
}

function addBreath(buf, atS, durS, sr, amp, rng) {
  const start = Math.floor(atS * sr);
  const len = Math.floor(durS * sr);
  let y1 = 0;
  let y2 = 0;
  const r = makeResonator(1850, 1400, sr);
  for (let i = 0; i < len && start + i < buf.length; i++) {
    const env = Math.sin((Math.PI * i) / len);
    const n = gaussian(rng);
    const hp = n - 0.72 * y1;
    y1 = n;
    y2 = r.process(hp);
    buf[start + i] += amp * env * y2;
  }
}

function addClick(buf, atS, sr, amp) {
  const idx = Math.floor(atS * sr);
  if (idx > 0 && idx + 3 < buf.length) {
    buf[idx] += amp;
    buf[idx + 1] -= amp * 0.55;
    buf[idx + 2] += amp * 0.18;
  }
}

function addDropout(buf, atS, durMs, sr) {
  const start = Math.floor(atS * sr);
  const len = Math.floor((durMs / 1000) * sr);
  for (let i = 0; i < len && start + i < buf.length; i++) {
    buf[start + i] = 0;
  }
}

function mixBleed(target, source, delaySamples, bleedGain) {
  for (let i = 0; i < target.length; i++) {
    const srcIdx = i - delaySamples;
    if (srcIdx >= 0 && srcIdx < source.length) {
      target[i] += source[srcIdx] * bleedGain;
    }
  }
}

function peakLimit(buf, ceil = 0.92) {
  let maxAbs = 0;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a > maxAbs) maxAbs = a;
  }
  if (maxAbs > ceil) {
    const scale = ceil / maxAbs;
    for (let i = 0; i < buf.length; i++) buf[i] *= scale;
  }
}

/**
 * Generates a realistic 8-second dual-mic synthetic podcast recording.
 * @returns {Array<{ name: string, audio: Float32Array, sr: number, channels: number, durationS: number }>}
 */
export function generateSamplePodcast() {
  const n = Math.round(SAMPLE_RATE * DURATION_S);
  const hostClean = new Float32Array(n);
  const guestClean = new Float32Array(n);
  const rngHost = mulberry32(0x504f4443);
  const rngGuest = mulberry32(0x41524532);

  // Host speaks 0.45–2.25s and 6.50–7.58s (base F0 ~122 Hz).
  renderSpeechSegment(hostClean, 0.45, 2.25, {
    sr: SAMPLE_RATE,
    baseF0: 122,
    gain: 0.24,
    rng: rngHost,
    sibilants: [1.38],
    vowelShift: 0,
  });
  renderSpeechSegment(hostClean, 6.5, 7.58, {
    sr: SAMPLE_RATE,
    baseF0: 118,
    gain: 0.23,
    rng: rngHost,
    sibilants: [7.02],
    vowelShift: 2,
  });

  // Shared 2.25s dead-air pause from 2.25s to 4.50s (both tracks silent except floor).
  // Guest speaks 4.50–6.22s (~6 dB louder than host so leveler works visibly!).
  renderSpeechSegment(guestClean, 4.5, 6.22, {
    sr: SAMPLE_RATE,
    baseF0: 186,
    gain: 0.46,
    rng: rngGuest,
    sibilants: [5.32],
    vowelShift: 1,
  });

  // Assemble mic signals with +32 ms (+1536 samples) alignment lag on Guest mic.
  const lagSamples = Math.round(0.032 * SAMPLE_RATE); // 1536 samples
  const host = new Float32Array(hostClean);
  const guest = new Float32Array(n);

  // Guest receives Guest speech shifted by +32 ms plus ~22% Host room bleed shifted +32 ms.
  mixBleed(guest, guestClean, lagSamples, 1.0);
  mixBleed(guest, hostClean, lagSamples, 0.22);
  // Host receives faint unshifted room bleed from Guest (creating true acoustic delta of +32 ms).
  mixBleed(host, guestClean, 0, 0.18);

  // Inject realistic podcast issues.
  addPlosive(host, 0.62, SAMPLE_RATE, 0.34);
  addClick(host, 1.08, SAMPLE_RATE, 0.48);
  addBreath(guest, 4.18, 0.26, SAMPLE_RATE, 0.14, rngGuest); // audible breath before phrase

  // 50 Hz mains hum + broadband room noise on both mics.
  addHumAndNoise(host, SAMPLE_RATE, {
    humGain: 0.018,
    noiseGain: 0.0085,
    humPhaseOffset: 0.3,
    rng: rngHost,
  });
  addHumAndNoise(guest, SAMPLE_RATE, {
    humGain: 0.014,
    noiseGain: 0.007,
    humPhaseOffset: 1.1,
    rng: rngGuest,
  });

  // Apply 20 ms packet-loss zero dropout after room noise/hum so it is a true digital hole.
  addDropout(host, 1.84, 20, SAMPLE_RATE);

  peakLimit(host, 0.92);
  peakLimit(guest, 0.92);

  return [
    {
      name: 'host-mic.wav',
      audio: host,
      sr: SAMPLE_RATE,
      channels: 1,
      durationS: DURATION_S,
    },
    {
      name: 'guest-mic.wav',
      audio: guest,
      sr: SAMPLE_RATE,
      channels: 1,
      durationS: DURATION_S,
    },
  ];
}
