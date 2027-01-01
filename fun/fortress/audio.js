import { SALUTES } from './effects.js';
import { stormStrikePosition, stormStrikeTime } from './weather-effects.js';

// The simulation supplies contact material, impact strength, and position. The
// sound bank is generated locally and uses one playback voice per event.
const RATE = 32000;
const cues = {
  // Render length, minimum retrigger interval, playback priority.
  launch: [0.63, 0.12, 3],
  'guard-shot': [0.33, 0.12, 2],
  impact: [0.46, 0.07, 1],
  'earth-hit': [0.34, 0.09, 1],
  'stone-hit': [0.37, 0.075, 1],
  'wood-hit': [0.3, 0.075, 1],
  'steel-hit': [0.68, 0.09, 1],
  'glass-hit': [0.48, 0.09, 1],
  stone: [0.76, 0.085, 0],
  wood: [0.53, 0.075, 0],
  glass: [0.85, 0.12, 0],
  steel: [0.92, 0.13, 0],
  burnout: [0.56, 0.14, 0],
  'far-songbird': [1.5, 2, 0],
  'far-owl': [1.9, 2, 0],
  'far-frogs': [1.5, 2, 0],
  'far-anvil': [2.1, 2, 0],
  'far-ice': [1.9, 2, 0],
  'far-bell': [3.4, 2, 0],
  'stone-dust': [0.46, 0.14, 0],
  explosion: [1.18, 0.095, 3],
  barrel: [1.1, 0.095, 3],
  'magic-release': [1.65, 0.095, 3],
  fireburst: [0.95, 0.08, 3],
  implosion: [0.82, 0.12, 3],
  thunder: [2.4, 2, 1],
  'weather-noise': [1.8, 0, 0],
  crackle: [0.85, 0.4, 0],
  ignite: [1.42, 0.3, 1],
  extinguish: [0.48, 0.2, 1],
  faint: [0.95, 0.16, 2],
  'orc-shout': [0.7, 1.6, 2],
  'orc-laugh': [1.5, 3, 3],
  'ward-raise': [1.5, 0.4, 2],
  'ward-hit': [0.75, 0.07, 2],
  'ward-break': [1.3, 0.2, 3],
  'pot-windup': [0.95, 0.3, 2],
  'pot-throw': [0.6, 0.2, 2],
  'sapper-run': [1.5, 0.5, 3],
  'balloon-pop': [1.1, 0.3, 3],
  yield: [1.1, 0.5, 3],
  'ogre-roar': [1.9, 0.8, 4],
  'ogre-hurt': [0.9, 0.15, 3],
  'ogre-throw': [0.7, 0.3, 2],
  'engine-hit': [0.9, 0.15, 4],
  'engine-wreck': [1.7, 0.2, 4],
  'armor-break': [0.8, 0.09, 2],
  frost: [1.5, 0.12, 3],
  scatter: [0.42, 0.1, 3],
  feat: [0.85, 0.5, 3],
  lost: [2.2, 2, 4],
  loot: [1, 0.15, 3],
  rumble: [1.4, 0.35, 1],
  firework: [1, 0.2, 2],
  clear: [1.3, 0.9, 4],
};
// Cries sound wrong when every orc repeats the same one.
const variants = { 'far-songbird': 3, 'far-frogs': 2, 'far-anvil': 2, stone: 3, wood: 3, glass: 3, steel: 3, faint: 5, 'orc-shout': 3 };
// What can be heard beyond each realm's fort, in theme order.
const farCalls = ['far-songbird', 'far-frogs', 'far-anvil', 'far-ice', 'far-bell'];
const materials = new Set(['stone', 'wood', 'glass', 'steel']);
const fanfares = new Set(['clear', 'feat', 'lost', 'orc-laugh']);
const variation = (amount) => 1 + (Math.random() * 2 - 1) * amount;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const rainLoops = {
  rain: { seconds: 22, gain: 0.20, fallbackGain: 0.052 },
  downpour: { seconds: 24, gain: 0.25, fallbackGain: 0.088 },
};
const thunderClips = ['thunder-rift', 'thunder-roll', 'thunder-peal'];
const recordings = new Map();
let weatherPreparation;

function prepareWeather() {
  if (!weatherPreparation) weatherPreparation = (async () => {
    const Decoder = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
    if (!Decoder) return;
    let decoder;
    try {
      decoder = new Decoder(2, 1, 44100);
    } catch {
      return;
    }
    await Promise.all([...Object.keys(rainLoops), ...thunderClips].map(async (name) => {
      try {
        const response = await fetch(new URL('./assets/weather/' + name + '.mp3', import.meta.url));
        if (response.ok) recordings.set(name, await decoder.decodeAudioData(await response.arrayBuffer()));
      } catch {
        // A missing recording falls back to the locally synthesized weather bank.
      }
    }));
  })();
  return weatherPreparation;
}

function synthesize(sound) {
  const data = new Float32Array(Math.ceil(cues[sound][0] * RATE));

  function ring(at, seconds, level, pitch, end = pitch, attack = 0.002) {
    const offset = Math.round(at * RATE);
    const count = Math.min(Math.ceil(seconds * RATE), data.length - offset);
    let phase = 0,
      amplitude = level,
      hz = pitch;
    const fall = Math.exp(-5 / count),
      bend = (end / pitch) ** (1 / count);
    for (let i = 0; i < count; i++) {
      phase += (2 * Math.PI * hz) / RATE;
      data[offset + i] += Math.sin(phase) * amplitude * Math.min(1, i / (attack * RATE));
      amplitude *= fall;
      hz *= bend;
    }
  }

  // Filtered, decaying noise. A descending cutoff turns a hard crack into
  // rolling dust; a slower attack produces the air displaced by the sling.
  function grit(at, seconds, level, low, high, attack = 0.001, finalHigh = high) {
    const offset = Math.round(at * RATE);
    const count = Math.min(Math.ceil(seconds * RATE), data.length - offset);
    const coefficient = (hz) => 1 - Math.exp((-2 * Math.PI * hz) / RATE);
    let upper = coefficient(high),
      slow = 0,
      fast = 0,
      amplitude = level;
    const lower = coefficient(low),
      fall = Math.exp(-5 / count);
    const sweep = (coefficient(finalHigh) / upper) ** (1 / count);
    for (let i = 0; i < count; i++) {
      const impulse = 2 * Math.random() - 1;
      fast += upper * (impulse - fast);
      slow += lower * (impulse - slow);
      data[offset + i] += (fast - slow) * amplitude * Math.min(1, i / (attack * RATE));
      amplitude *= fall;
      upper *= sweep;
    }
  }

  // A short damped delay line gives the released sling a fibrous twang.
  function cord(at, pitch, level, seconds) {
    const period = Math.round(RATE / pitch);
    const wire = Float32Array.from({ length: period }, () => Math.random() * 2 - 1);
    const count = Math.round(seconds * RATE),
      offset = Math.round(at * RATE);
    const loss = Math.exp(-3 / (seconds * pitch));
    for (let i = 0; i < count && offset + i < data.length; i++) {
      const j = i % period,
        v = wire[j];
      wire[j] = loss * (0.56 * v + 0.44 * wire[(j + 1) % period]);
      data[offset + i] += v * level * Math.min(1, i / 90);
    }
  }

  // An orc's throat: a rough buzzing source through the resonances of an open
  // mouth. Each vowel is [first formant, second formant] in hertz.
  function growl(at, seconds, level, pitch, end, from, to, rasp = 0.35) {
    const offset = Math.round(at * RATE);
    const count = Math.min(Math.ceil(seconds * RATE), data.length - offset);
    const mouth = from.map((hz, i) => ({ hz, to: to[i], a: 0, b: 0, gain: i ? 0.2 : 0.17 }));
    let phase = 0, rough = 0;
    for (let i = 0; i < count; i++) {
      const t = i / count;
      rough += 0.02 * (2 * Math.random() - 1 - rough);
      phase += pitch * (end / pitch) ** t * (1 + 0.05 * Math.sin(38 * t * seconds) + rough * 1.6) / RATE;
      // Every second pulse is weaker, which the ear hears as a growl an octave down.
      const pulse = (1 - 2 * (phase % 1)) * (Math.floor(phase) % 2 ? 1 - rasp : 1) + rasp * 0.35 * (2 * Math.random() - 1);
      let voice = 0;
      for (const formant of mouth) {
        const w = 2 * Math.PI * (formant.hz + (formant.to - formant.hz) * t) / RATE, r = 0.985;
        const y = pulse * (1 - r) * 2 + 2 * r * Math.cos(w) * formant.a - r * r * formant.b;
        formant.b = formant.a;
        formant.a = y;
        voice += y * formant.gain;
      }
      data[offset + i] += voice * level * Math.min(1, t * 14) * Math.min(1, (1 - t) * 3.5);
    }
  }

  // Each successive debris contact comes sooner and carries less energy.
  function tumble(at, spacing, count, level, pitch, brightness) {
    for (let i = 0; i < count; i++) {
      const f = pitch * variation(0.24);
      grit(at, 0.046, level, 400, brightness);
      ring(at, 0.076, level * 0.25, f, f * 0.84);
      at += spacing * variation(0.13);
      spacing *= 0.76;
      level *= 0.77;
    }
  }

  switch (sound) {
    case 'weather-noise':
      for (let i = 0; i < data.length; i++) data[i] = 2 * Math.random() - 1;
      break;
    case 'thunder':
      grit(0, 1.8, 1, 32, 290, 0.11, 100);
      grit(0.24, 1.9, 0.65, 22, 185, 0.17, 65);
      ring(0.12, 1.5, 0.21, 69, 35, 0.15);
      break;
    // Far calls are quiet and dull, because the air takes the edge off a distant sound.
    case 'far-songbird': {
      const home = 2300 * variation(0.14);
      for (let at = 0.02; at < 1.2; at += 0.1 + Math.random() * 0.16) {
        const hz = home * variation(0.2);
        ring(at, 0.09 + Math.random() * 0.07, 0.2, hz, hz * (Math.random() < 0.5 ? 1.24 : 0.82), 0.016);
      }
      break;
    }
    case 'far-owl':
      for (const [at, seconds, level] of [[0.02, 0.3, 0.12], [0.62, 0.16, 0.08], [0.84, 0.95, 0.15]]) {
        ring(at, seconds, level, 372, 338, 0.05);
        ring(at, seconds, level * 0.16, 744, 676, 0.06);
      }
      break;
    case 'far-frogs':
      for (let frog = 0; frog < 3; frog++) {
        const hz = 250 * variation(0.3);
        let at = Math.random() * 0.7;
        for (let i = 0; i < 9; i++) {
          ring(at, 0.045, 0.13, hz * 1.12, hz, 0.005);
          ring(at, 0.03, 0.065, hz * 4.6, hz * 4.2, 0.005);
          at += 0.052;
        }
      }
      break;
    case 'far-anvil': {
      const hz = 910 * variation(0.08);
      for (const [at, level] of [[0.01, 0.11], [0.52, 0.09], [0.7, 0.045], [1.05, 0.12]]) {
        ring(at, 0.75, level, hz);
        ring(at, 0.42, level * 0.5, hz * 2.76);
        grit(at, 0.03, level * 0.7, 300, 1900);
      }
      break;
    }
    case 'far-ice':
      // A frozen lake sings downwards as a crack runs across it.
      ring(0.03, 0.85, 0.12, 1250, 170, 0.004);
      ring(0.2, 1.2, 0.08, 760, 118, 0.01);
      ring(0.62, 0.9, 0.05, 1480, 230, 0.004);
      grit(0.02, 0.5, 0.05, 300, 1500, 0.002, 400);
      break;
    case 'far-bell':
      for (const [ratio, level, seconds] of [[0.5, 0.07, 3.3], [1, 0.11, 2.8], [1.19, 0.06, 2.2], [1.5, 0.04, 1.8], [2, 0.05, 1.4], [2.67, 0.025, 0.8]])
        ring(0.01, seconds, level, 262 * ratio, 262 * ratio, 0.008);
      break;
    case 'guard-shot':
      cord(0, 342, 0.76, 0.22);
      cord(0.005, 512, 0.24, 0.12);
      grit(0.003, 0.028, 0.54, 850, 3900);
      ring(0.012, 0.085, 0.26, 176, 122);
      break;
    case 'launch':
      grit(0, 0.09, 0.57, 540, 3100);
      ring(0.014, 0.22, 0.46, 172, 79);
      cord(0.025, 114, 1.15, 0.32);
      cord(0.034, 226, 0.39, 0.16);
      grit(0.043, 0.46, 1.5, 200, 3650, 0.058, 560);
      ring(0.145, 0.25, 0.24, 103, 62);
      grit(0.144, 0.074, 0.49, 260, 1720);
      break;
    case 'impact':
      ring(0, 0.35, 0.78, 138, 43);
      ring(0.004, 0.13, 0.23, 288, 166);
      grit(0, 0.22, 0.86, 85, 2300, 0.001, 440);
      tumble(0.11, 0.105, 3, 0.32, 345, 2200);
      break;
    case 'earth-hit':
      ring(0, 0.24, 0.63, 107, 44);
      grit(0.002, 0.23, 1.65, 65, 920, 0.003, 280);
      tumble(0.046, 0.073, 3, 0.19, 180, 1280);
      break;
    case 'stone-hit':
      grit(0, 0.06, 1.15, 520, 3050);
      ring(0, 0.16, 0.61, 265, 134);
      ring(0.004, 0.11, 0.22, 626, 464);
      tumble(0.065, 0.082, 3, 0.32, 402, 3300);
      break;
    case 'wood-hit':
      for (const [at, hz, volume] of [
        [0, 155, 0.54],
        [0.002, 334, 0.29],
        [0.008, 794, 0.13],
      ]) {
        ring(at, 0.23, volume, hz, hz * 0.89);
      }
      grit(0, 0.058, 0.85, 440, 3600);
      break;
    case 'steel-hit':
      grit(0, 0.053, 0.69, 340, 3900);
      for (const [hz, decay, volume] of [
        [215, 0.48, 0.42],
        [559, 0.63, 0.24],
        [1126, 0.4, 0.16],
        [1893, 0.19, 0.1],
      ]) {
        ring(0.002, decay, volume, hz);
      }
      break;
    case 'glass-hit':
      grit(0, 0.035, 0.43, 1100, 6500);
      ring(0.002, 0.38, 0.28, 1151);
      ring(0.004, 0.31, 0.19, 2673);
      ring(0.005, 0.22, 0.09, 4784);
      break;
    case 'stone':
      ring(0, 0.32, 0.54, 144, 63);
      grit(0, 0.39, 1.3, 95, 3300, 0.003, 660);
      grit(0.047, 0.18, 0.59, 310, 1940);
      tumble(0.077, 0.17, 5, 0.68, 400, 3000);
      break;
    case 'wood':
      grit(0, 0.12, 0.91, 900, 6400, 0.001, 1800);
      for (const [at, hz, vol] of [
        [0.006, 176, 0.51],
        [0.023, 469, 0.39],
        [0.067, 292, 0.26],
      ]) {
        grit(at, 0.091, vol * 1.6, 570, 4400);
        ring(at, 0.18, vol * 0.65, hz, hz * 0.81);
      }
      tumble(0.142, 0.12, 4, 0.32, 320, 3800);
      break;
    case 'glass':
      grit(0, 0.12, 0.93, 1450, 9800, 0.001, 3300);
      for (const [at, hz, vol] of [
        [0.002, 1750, 0.24],
        [0.021, 3420, 0.15],
        [0.072, 2200, 0.18],
        [0.129, 4100, 0.1],
        [0.24, 2620, 0.1],
        [0.39, 3260, 0.065],
      ]) {
        const f = hz * variation(0.07);
        ring(at, 0.43, vol, f, f * 0.997);
        ring(at, 0.18, vol * 0.47, f * 1.62);
      }
      break;
    case 'steel':
      ring(0, 0.58, 0.37, 251, 165, 0.015);
      ring(0.004, 0.72, 0.23, 726, 497, 0.029);
      ring(0.007, 0.47, 0.16, 1178, 849, 0.035);
      grit(0.021, 0.24, 0.76, 420, 3200, 0.032);
      grit(0.12, 0.047, 0.76, 1400, 5800);
      ring(0.123, 0.73, 0.22, 605, 600);
      ring(0.123, 0.43, 0.12, 1618);
      break;
    case 'burnout':
      grit(0, 0.42, 0.56, 350, 4400, 0.042, 520);
      tumble(0.035, 0.086, 4, 0.27, 318, 3920);
      break;
    case 'stone-dust':
      grit(0.005, 0.32, 0.75, 170, 2460, 0.014, 510);
      tumble(0.018, 0.091, 5, 0.29, 380, 3050);
      break;
    case 'explosion':
    case 'barrel':
    case 'magic-release':
      ring(0.004, 0.63, 1.3, sound === 'barrel' ? 144 : 122, 34);
      ring(0.039, 0.59, 0.26, 96, 48, 0.013);
      grit(0, 0.105, 1.28, 890, 7800, 0.001, 2200);
      grit(0.01, 0.96, 3, 28, 1850, 0.018, 220);
      grit(0.095, 0.57, 0.59, 95, 1420, 0.037, 440);
      if (sound === 'barrel') {
        cord(0.058, 192, 0.34, 0.21);
        tumble(0.101, 0.155, 5, 0.65, 308, 4200);
      } else if (sound === 'magic-release') {
        // A widening, bell-like chord hangs in the air after the pressure front.
        for (const [at, frequency, gain] of [[0.065, 440, 0.23], [0.115, 660, 0.18], [0.18, 997, 0.11]]) {
          ring(at, 1.28, gain, frequency * 0.96, frequency, 0.035);
          ring(at + 0.045, 0.95, gain * 0.31, frequency * 2.01);
        }
      } else tumble(0.208, 0.2, 5, 0.51, 355, 2900);
      break;
    case 'implosion': {
      // Shrinking harmonic intervals and a rising envelope lead into the instant of collapse.
      const duration = Math.round(0.36 * RATE);
      let phase = 0, overtone = 0;
      for (let i = 0; i < duration; i++) {
        const t = i / duration;
        const hz = 83 + 290 * t * t;
        phase += 2 * Math.PI * hz / RATE;
        overtone += 2 * Math.PI * hz * (2.24 - 0.24 * t) / RATE;
        const gain = 0.4 * t * (1 - Math.max(0, (t - 0.95) / 0.05));
        data[i] += gain * (Math.sin(phase) + 0.28 * Math.sin(overtone));
      }
      grit(0.347, 0.06, 0.67, 1200, 6600, 0.002, 1900);
      ring(0.35, 0.42, 0.49, 165, 49);
      ring(0.353, 0.36, 0.27, 1120, 954);
      break;
    }
    case 'fireburst':
      grit(0, 0.56, 1.05, 170, 4800, 0.026, 580);
      ring(0.012, 0.26, 0.3, 296, 108);
      grit(0.14, 0.7, 0.62, 690, 6900, 0.08, 1800);
      break;
    case 'crackle':
      grit(0, 0.8, 0.28, 140, 1400, 0.065, 680);
      for (const at of [0.06, 0.22, 0.29, 0.51, 0.68]) {
        grit(at * variation(0.12), 0.03, 0.32 * variation(0.4), 1300, 6500);
      }
      break;
    case 'ignite':
      grit(0, 0.61, 0.9, 190, 3150, 0.056, 1150);
      for (const at of [0.07, 0.19, 0.39, 0.55, 0.81, 1.08]) {
        grit(at * variation(0.07), 0.05 * variation(0.21), 0.5 * variation(0.3), 820, 5700);
      }
      break;
    case 'extinguish':
      grit(0, 0.43, 0.91, 860, 6900, 0.028, 1600);
      grit(0.102, 0.24, 0.27, 500, 3300, 0.032, 1100);
      break;
    case 'faint': {
      // A cry that drops away as he does.
      const pitch = 150 * variation(0.28);
      growl(0, 0.34 + 0.5 * Math.random(), 0.5, pitch * 1.5, pitch * 0.62, [790, 1350], [420, 900], 0.3);
      break;
    }
    case 'orc-shout': {
      const pitch = 105 * variation(0.2);
      growl(0, 0.15, 1.3, pitch * 0.9, pitch * 1.2, [400, 860], [560, 1000]);
      growl(0.17, 0.42, 1.7, pitch * 1.35, pitch, [760, 1250], [610, 1080]);
      break;
    }
    case 'orc-laugh':
      for (let i = 0; i < 6; i++) {
        growl(0.21 * i, 0.17, 1.5 - 0.13 * i, 128 - 7 * i, 92 - 6 * i, [700, 1180], [520, 1000]);
      }
      break;
    case 'ward-raise':
      for (const [at, hz] of [[0, 196], [0.12, 294], [0.24, 440], [0.4, 587]]) {
        ring(at, 1.05, 0.2, hz, hz * 1.01, 0.12);
        ring(at, 0.8, 0.1, hz * 2.02, hz * 2, 0.16);
      }
      break;
    case 'ward-hit':
      ring(0, 0.62, 0.42, 880, 610, 0.003);
      ring(0.004, 0.5, 0.24, 1322, 960);
      ring(0.01, 0.34, 0.12, 2210, 1720);
      grit(0, 0.11, 0.5, 900, 5200);
      break;
    case 'ward-break':
      grit(0, 0.3, 0.95, 700, 8200, 0.001, 1500);
      for (const [at, hz] of [[0, 1320], [0.05, 988], [0.11, 740], [0.18, 554], [0.27, 370]]) {
        ring(at, 0.75, 0.26, hz * 1.06, hz * 0.7);
        ring(at, 0.3, 0.12, hz * 2.4, hz * 1.9);
      }
      ring(0.02, 0.6, 0.5, 120, 42);
      break;
    case 'pot-windup':
      growl(0, 0.3, 0.5, 92, 118, [430, 900], [520, 980]);
      grit(0.05, 0.86, 0.36, 2300, 8200, 0.18, 9000);
      break;
    case 'ogre-roar':
      growl(0, 0.35, 2.2, 52, 74, [300, 640], [520, 900]);
      growl(0.3, 1.0, 2.6, 78, 44, [560, 980], [330, 700]);
      grit(0.2, 1.1, 0.5, 90, 900, 0.1, 240);
      break;
    case 'ogre-hurt':
      growl(0, 0.34, 2, 96 * variation(0.1), 58, [480, 900], [340, 720]);
      grit(0, 0.12, 0.8, 120, 1500);
      break;
    case 'ogre-throw':
      growl(0, 0.3, 1.8, 66, 108, [360, 760], [600, 1050]);
      grit(0.03, 0.3, 0.5, 200, 1600, 0.08);
      break;
    case 'balloon-pop':
      // A sharp tear, then the hot air rushing out.
      grit(0, 0.08, 1.3, 400, 7200, 0.001);
      ring(0, 0.2, 0.6, 210, 70);
      grit(0.05, 0.9, 0.7, 700, 5200, 0.03, 600);
      break;
    case 'yield':
      // A small, sorry whimper that slides down twice.
      growl(0, 0.34, 0.8, 262, 196, [520, 1080], [400, 900], 0.12);
      growl(0.42, 0.62, 0.8, 236, 128, [500, 1040], [330, 760], 0.12);
      break;
    case 'sapper-run':
      // Three grunts at a run over the hiss of the fuse.
      for (let i = 0; i < 3; i++) growl(0.24 * i, 0.16, 1.5, 118 + 16 * i, 150 + 20 * i, [560, 1040], [760, 1300]);
      grit(0, 1.4, 0.5, 3200, 9500, 0.05);
      break;
    case 'pot-throw':
      growl(0, 0.24, 0.72, 135, 96, [690, 1200], [470, 940]);
      grit(0.06, 0.45, 0.8, 260, 2600, 0.09, 700);
      break;
    case 'engine-hit':
    case 'engine-wreck':
      ring(0, 0.42, 0.95, 118, 41);
      grit(0, 0.16, 1.3, 300, 5200, 0.001, 1200);
      for (const [at, hz] of [[0.02, 210], [0.07, 330], [0.15, 178]]) {
        grit(at, 0.09, 0.95, 520, 4200);
        ring(at, 0.24, 0.4, hz, hz * 0.8);
      }
      tumble(0.2, 0.15, 5, 0.5, 260, 3300);
      if (sound === 'engine-wreck') {
        grit(0.3, 0.9, 0.9, 60, 1300, 0.12, 260);
        cord(0.34, 88, 0.9, 0.6);
        tumble(0.55, 0.22, 7, 0.75, 230, 2900);
        ring(0.5, 0.8, 0.6, 82, 34);
      }
      break;
    case 'armor-break':
      grit(0, 0.05, 1, 900, 6800);
      for (const [hz, decay, volume] of [[418, 0.5, 0.42], [1043, 0.62, 0.3], [1710, 0.44, 0.2], [2903, 0.24, 0.1]]) {
        ring(0.001, decay, volume, hz, hz * 0.985);
      }
      grit(0.12, 0.04, 0.6, 900, 5200);
      ring(0.121, 0.4, 0.24, 760);
      break;
    case 'frost':
      ring(0, 0.3, 0.6, 150, 60);
      grit(0, 0.9, 0.95, 1700, 9500, 0.02, 3600);
      for (const [at, hz] of [[0.03, 2093], [0.09, 2637], [0.16, 3136], [0.25, 3951], [0.36, 4699], [0.52, 3520]]) {
        ring(at * variation(0.1), 0.7, 0.13, hz, hz * 1.004, 0.006);
      }
      break;
    case 'scatter':
      cord(0, 260, 0.8, 0.12);
      cord(0.03, 190, 0.7, 0.16);
      grit(0, 0.05, 0.9, 700, 6000);
      grit(0.03, 0.33, 0.7, 300, 3200, 0.05, 900);
      break;
    case 'feat':
      // Two horn calls, the second a fifth higher.
      for (const [at, hz, long] of [[0, 294, 0.2], [0.15, 440, 0.62]]) {
        for (const [part, volume] of [[1, 0.3], [2, 0.22], [3, 0.13], [4, 0.07], [5, 0.04]]) {
          ring(at, long, volume, hz * part * 0.985, hz * part, 0.028);
        }
      }
      break;
    case 'loot':
      grit(0, 0.07, 0.8, 500, 3800);
      for (let i = 0; i < 9; i++) {
        const at = 0.03 + 0.055 * i + 0.03 * Math.random(), hz = 2300 * variation(0.3);
        ring(at, 0.32, 0.2 * 0.9 ** i, hz, hz * 1.003);
        ring(at, 0.2, 0.12 * 0.9 ** i, hz * 1.51);
      }
      break;
    case 'lost':
      for (const [at, hz, long] of [[0, 220, 0.7], [0.48, 196, 0.7], [0.96, 147, 1.2]]) {
        for (const [part, volume] of [[1, 0.34], [2, 0.2], [3, 0.12], [4, 0.05]]) {
          ring(at, long, volume, hz * part, hz * part * 0.97, 0.06);
        }
      }
      break;
    case 'firework':
      ring(0, 0.3, 0.5, 170, 52);
      grit(0, 0.5, 0.9, 120, 2400, 0.002, 300);
      for (let i = 0; i < 11; i++) grit(0.22 + 0.6 * Math.random(), 0.025, 0.2, 2400, 8800);
      break;
    case 'rumble':
      grit(0, 1.3, 1.6, 34, 420, 0.12, 120);
      tumble(0.1, 0.2, 7, 0.36, 230, 1700);
      break;
    case 'clear':
      for (const [at, hz] of [
        [0, 392],
        [0.13, 494],
        [0.27, 587],
        [0.46, 784],
      ]) {
        ring(at, 0.74, 0.36, hz, hz, 0.012);
        ring(at, 0.42, 0.12, 2 * hz, 2 * hz, 0.014);
        ring(at, 0.21, 0.08, 2.99 * hz, 3 * hz);
      }
      break;
  }
  return data;
}

function effect({ type, material }) {
  if (type === 'fracture') return materials.has(material) ? material : 'stone';
  if (type === 'impact' || type === 'damage') {
    if (materials.has(material)) return material + '-hit';
    return material === 'earth' ? 'earth-hit' : 'impact';
  }
  if (type === 'wall-fall') return 'rumble';
  if (type === 'explosion' && material === 'barrel') return 'barrel';
  if (type === 'explosion' && material === 'magic-bomb') return 'magic-release';
  return Object.hasOwn(cues, type) ? type : null;
}

export function createAudio() {
  let enabled = true,
    context,
    master,
    mix,
    preparation;
  const samples = new Map(),
    nextTime = new Map(),
    active = new Map();
  let breeze = null, rain = null, nextWeatherCheck = 0, weatherScene = null, lastStrike = -Infinity;

  // Standalone AudioBuffers can be filled before the first user gesture.
  // Older browsers retain PCM and copy it into a playback buffer on first use.
  function sampleFor(sound, variant) {
    let bank = samples.get(sound);
    if (!bank) {
      bank = [];
      samples.set(sound, bank);
    }
    let sample = bank[variant];
    if (!sample) {
      sample = synthesize(sound);
      bank[variant] = sample;
    }
    if (sample instanceof Float32Array) {
      let buffer;
      if (context) buffer = context.createBuffer(1, sample.length, RATE);
      else if (globalThis.AudioBuffer) {
        try {
          buffer = new AudioBuffer({ length: sample.length, sampleRate: RATE, numberOfChannels: 1 });
        } catch {
          /* The cached PCM also works on devices without this constructor. */
        }
      }
      if (buffer) {
        buffer.getChannelData(0).set(sample);
        bank[variant] = buffer;
        return buffer;
      }
    }
    return sample;
  }

  function prepare() {
    if (!preparation) {
      preparation = (async () => {
        let deadline = performance.now() + 6;
        for (const sound of Object.keys(cues)) {
          for (let i = 0; i < (variants[sound] ?? 1); i++) {
            sampleFor(sound, i);
            if (performance.now() >= deadline) {
              await new Promise((resolve) => setTimeout(resolve, 0));
              deadline = performance.now() + 6;
            }
          }
        }
      })();
    }
    return preparation;
  }

  function unlock() {
    if (!enabled) return;
    try {
      if (!context) {
        const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!Context) return;
        const device = new Context();
        const bus = device.createGain(),
          output = device.createGain(),
          limiter = device.createDynamicsCompressor();
        output.gain.value = 0.55;
        limiter.threshold.value = -11;
        limiter.knee.value = 8;
        limiter.ratio.value = 6;
        limiter.attack.value = 0.004;
        limiter.release.value = 0.18;
        bus.connect(limiter).connect(output).connect(device.destination);
        // Short, dark valley reflections preserve the direct hit on each side.
        for (const [delay, amount, side] of [
          [0.079, 0.115, -0.58],
          [0.146, 0.066, 0.63],
        ]) {
          const echo = device.createDelay(),
            air = device.createBiquadFilter(),
            send = device.createGain();
          echo.delayTime.value = delay;
          air.frequency.value = 1820;
          send.gain.value = amount;
          bus.connect(echo).connect(air).connect(send);
          const panner = device.createStereoPanner?.();
          if (panner) {
            panner.pan.value = side;
            send.connect(panner).connect(limiter);
          } else send.connect(limiter);
        }
        context = device;
        mix = bus;
        master = output;
      }
      if (context.state !== 'running' && context.state !== 'closed') context.resume()?.catch(() => {});
    } catch {
      /* Sound is optional when a device is unavailable. */
    }
  }

  function setEnabled(value) {
    enabled = Boolean(value);
    if (!master) return;
    const now = context.currentTime;
    master.gain.setTargetAtTime(enabled ? 0.55 : 0, now, 0.008);
    if (!enabled) {
      pauseWeather();
      for (const source of active.keys()) {
        try { source.stop(now + 0.025); } catch { /* Already stopped or closed. */ }
      }
      nextTime.clear();
    }
  }

  function startWeatherLoop(name, now) {
    const source = context.createBufferSource(), gain = context.createGain();
    const recording = recordings.get(name);
    source.buffer = recording || sampleFor('weather-noise', 0);
    source.loop = true;
    gain.gain.value = 0;
    let filter;
    if (recording) {
      // Each edited bed has a quarter-second of matching audio on both sides
      // of its join, including enough margin for MP3 decoder priming differences.
      source.loopStart = 0.25;
      source.loopEnd = source.loopStart + rainLoops[name].seconds;
      source.connect(gain);
    } else {
      filter = context.createBiquadFilter();
      filter.type = name === 'wind' ? 'lowpass' : 'highpass';
      filter.frequency.value = name === 'wind' ? 260 : 2400;
      filter.Q.value = 0.707;
      source.connect(filter).connect(gain);
    }
    gain.connect(mix);
    source.onended = () => {
      source.disconnect();
      filter?.disconnect();
      gain.disconnect();
    };
    const length = recording ? rainLoops[name].seconds : source.buffer.duration;
    source.start(now, source.loopStart + Math.random() * length);
    return { source, filter, gain, name };
  }

  function fadeLoop(loop, now, fade) {
    if (!loop) return;
    loop.gain.gain.setTargetAtTime(0, now, fade);
    try { loop.source.stop(now + 6 * fade); } catch { /* Already stopped or closed. */ }
  }

  function fadeThunder(now) {
    for (const [source, voice] of active) {
      if (voice.sound !== 'thunder') continue;
      voice.gain.gain.setTargetAtTime(0, now, 0.035);
      source.stop(now + 0.22);
    }
  }

  function pauseWeather() {
    if (!context) return;
    const now = context.currentTime;
    fadeLoop(breeze, now, 0.035);
    fadeLoop(rain, now, 0.035);
    fadeThunder(now);
    rain = breeze = null;
    nextWeatherCheck = 0;
  }

  function weatherAudio(sim, clock, now) {
    if (weatherScene !== sim) {
      if (weatherScene) fadeThunder(now);
      weatherScene = sim;
      lastStrike = -Infinity;
      nextWeatherCheck = 0;
    }
    if (now < nextWeatherCheck) return;
    nextWeatherCheck = now + 0.22;
    const weather = sim.level.weather, wind = Math.abs(sim.wind ?? sim.level.wind ?? 0);
    const breezeLevel = Math.min(0.19, 0.0022 * Math.max(0, wind - 11));
    if (breezeLevel) {
      breeze ??= startWeatherLoop('wind', now);
      breeze.filter.frequency.setTargetAtTime(160 + 6 * wind, now, 0.38);
      breeze.gain.gain.setTargetAtTime(breezeLevel, now, 0.44);
    } else if (breeze) {
      fadeLoop(breeze, now, 0.15);
      breeze = null;
    }

    const bed = weather === 'storm' ? 'downpour' : weather === 'rain' ? 'rain' : null;
    // The recording can arrive after its synthesized stand-in has started.
    if (rain && (rain.name !== bed || rain.filter && recordings.has(bed))) {
      fadeLoop(rain, now, 0.22);
      rain = null;
    }
    if (bed) {
      rain ??= startWeatherLoop(bed, now);
      const levels = rainLoops[bed];
      const level = recordings.has(bed) ? levels.gain : levels.fallbackGain;
      rain.gain.gain.setTargetAtTime(level * (1 + Math.min(0.16, wind * 0.002)), now, 0.34);
    }
    if (weather === 'storm') {
      const strike = stormStrikeTime(sim.seed, clock), age = clock - strike;
      const distance = strike % 1;
      const delay = 0.85 + distance * 1.7;
      if (age >= delay && age < delay + 0.7 && strike !== lastStrike) {
        lastStrike = strike;
        const index = (Math.floor(clock / 19) + (sim.seed >>> 0)) % thunderClips.length;
        return { type: 'thunder', recording: thunderClips[index], screenX: stormStrikePosition(sim.seed, clock),
          strength: 0.83 - 0.44 * distance };
      }
    }
  }

  // The garrison is never quite silent, and it enjoys a siege that goes wrong.
  let nextShout = 0;
  function banter(sim, now) {
    if (now < nextShout) return;
    const waiting = nextShout > 0;
    nextShout = now + 9 + Math.random() * 12;
    if (!waiting || !sim.orcsRemaining) return;
    if (sim.lost) return { type: 'orc-laugh', strength: 0.5 };
    const pool = sim.guards ?? sim.entities.values();
    let orc = null, count = 0;
    for (const e of pool) {
      if (e.kind !== 'orc' || e.fainted || sim.isFrozen(e)) continue;
      count++;
      if (Math.random() * count < 1) orc = e;
    }
    return orc && { type: 'orc-shout', x: orc.x, strength: 0.1 };
  }

  // Something beyond the fort calls now and then, so a quiet valley sounds alive.
  let nextCall = 0;
  function farCall(sim, now) {
    if (now < nextCall) return;
    const waiting = nextCall > 0;
    nextCall = now + 7 + Math.random() * 11;
    if (!waiting) return;
    const { phase, weather } = sim.level;
    const type = phase === 'night' && sim.themeIndex !== 1 && Math.random() < 0.6 ? 'far-owl' : farCalls[sim.themeIndex];
    const sheltering = weather === 'rain' || weather === 'storm';
    if (sheltering && (type === 'far-owl' || type === 'far-songbird')) return;
    if (type === 'far-songbird' && phase === 'night') return;
    return { type, screenX: Math.random(), strength: 0.2 + Math.random() * 0.3 };
  }

  let nextFireCheck = 0, saluteAt = -Infinity, saluteHeard = 0;
  function play(events, sim, view, clock = sim?.time ?? 0) {
    if (!enabled || !context || context.state === 'closed' || context.state === 'interrupted') return;
    const now = context.currentTime;
    const thunder = sim?.level && weatherAudio(sim, clock, now);
    let crackle;
    if (sim && now >= nextFireCheck) {
      let sumX = 0,
        pieces = 0;
      for (const body of sim.entities.values()) {
        if (body.burning) {
          sumX += body.x;
          pieces++;
        }
      }
      nextFireCheck = now + (pieces ? 0.54 + Math.random() * 0.26 : 0.35);
      if (pieces) crackle = { type: 'crackle', x: sumX / pieces, strength: Math.min(0.75, 0.08 + pieces * 0.1) };
    }
    const shout = sim?.level && banter(sim, now);
    const call = sim?.level && farCall(sim, now);
    if (clock < saluteHeard) saluteAt = -Infinity;
    if (events?.some((e) => e.type === 'clear')) saluteAt = clock;
    const salute = SALUTES.find(([at]) => clock - saluteAt >= at && saluteHeard < saluteAt + at);
    saluteHeard = clock;
    if (!events?.length && !crackle && !thunder && !shout && !call && !salute) return;
    const selected = new Map();
    const left = view?.x ?? 0;
    const width = view?.width ?? 1200;
    function consider(event) {
      const sound = effect(event);
      if (!sound) return;
      const isContact = event.type === 'impact' || event.type === 'damage' || event.type === 'fracture' ||
        event.type === 'burnout' || event.type === 'stone-dust';
      const screenX = event.screenX ?? ((event.x ?? left + width / 2) - left) / width;
      const offset = fanfares.has(sound) ? 0 : 2 * screenX - 1;
      const pan = clamp(offset * 0.94, -0.9, 0.9);
      // Adjacent blocks share their loudest hit. Separate parts of a collapse
      // can still sound simultaneously on opposite sides of the listener.
      const key = isContact ? sound + '/' + Math.round(pan * 1.4) : sound;
      if ((nextTime.get(key) || 0) > now) return;
      const strength = clamp(event.strength ?? 0.6, 0, 1);
      let gain = 0.28 + strength * 0.64;
      let pitch = 1.055 * (1 - 0.11 * strength);
      if (isContact) {
        const size = clamp(Math.sqrt((event.size ?? 24) / 36), 0.34, 1.65);
        const severity = event.type === 'damage' ? 0.72 * (event.damage ?? strength) + 0.28 * strength : strength;
        gain = Math.min(1.45, (0.025 + 0.96 * severity ** 1.3) * size);
        pitch = clamp(1.12 / Math.sqrt(size) - 0.12 * severity, 0.64, 1.65);
      } else if (sound === 'launch' || event.type === 'explosion') {
        const size = sound === 'launch' ? (event.size ?? 22) / 22 : (event.radius ?? 125) / 125;
        gain *= Math.sqrt(size);
        pitch /= size ** 0.42;
      }
      gain /= 1 + Math.max(0, Math.abs(offset) - 1) * 0.48;
      if (!selected.has(key) || selected.get(key).gain < gain)
        selected.set(key, { sound, event, gain, pitch, pan });
    }
    if (crackle) consider(crackle);
    if (thunder) consider(thunder);
    if (shout) consider(shout);
    if (call) consider(call);
    if (salute) consider({ type: 'firework', x: salute[1], strength: 0.42 });
    for (const event of events ?? []) consider(event);
    const ordered = [...selected].sort(([, a], [, b]) => cues[b.sound][2] - cues[a.sound][2] || b.gain - a.gain);
    for (const [key, voice] of ordered) {
      const { sound, event } = voice;
      const [, cooldown, priority] = cues[sound];
      if (active.size >= 10 && priority < 2) continue;
      if (active.size >= 12) {
        const quiet = [...active].find(([, voice]) => voice.priority < priority);
        if (!quiet) continue;
        const [old, voice] = quiet;
        voice.gain.gain.setTargetAtTime(0, now, 0.004);
        old.stop(now + 0.018);
        active.delete(old);
      }
      const variant = Math.floor(Math.random() * (variants[sound] ?? 1));
      const source = context.createBufferSource();
      source.buffer = recordings.get(event.recording) || sampleFor(sound, variant);
      source.playbackRate.value = fanfares.has(sound) ? 1 : voice.pitch * variation(0.04);
      const gain = context.createGain();
      gain.gain.value = voice.gain;
      source.connect(gain);
      const pan = context.createStereoPanner?.();
      if (pan) {
        const start = voice.pan;
        pan.pan.setValueAtTime(start, now);
        if (sound === 'launch') pan.pan.linearRampToValueAtTime(Math.min(0.9, start + 0.48), now + 0.38);
        gain.connect(pan).connect(mix);
      } else gain.connect(mix);
      active.set(source, { sound, priority, gain });
      source.onended = () => {
        active.delete(source);
        source.disconnect();
        gain.disconnect();
        pan?.disconnect();
      };
      nextTime.set(key, now + cooldown);
      // The leading impact stays sharp; the secondary fracture follows just
      // behind it, even if both events arrived in the same simulation tick.
      source.start(now + (event.type === 'fracture' && ordered.length > 1 ? 0.018 + Math.random() * 0.012 : 0));
    }
  }
  function isRunning() {
    return Boolean(context && context.state === 'running');
  }
  return { prepare, prepareWeather, unlock, isRunning, setEnabled, play, pauseWeather };
}
