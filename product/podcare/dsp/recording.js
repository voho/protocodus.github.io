// @ts-check
// Decide whether automatic voice processing has anything to fix. Inspect
// the unprocessed PCM, before filters can remove the evidence. Keep only
// block energies so the working set does not include another whole track.
import { blockRms, butterworthSos, dbToLin, filteredEnergy, percentile } from './core.js';

export const DRY_T60_S = 0.25;

/**
 * Blind reverberation time: sound cannot fade faster than the room lets it, so the
 * steepest fades in the recording are the room's own. Fits a line to the level over
 * every 150 ms that starts loud and stays above the noise. Returns 0 if unknown.
 */
function decayTime(rms, speechBand) {
  const hopS = 0.01;
  const span = 15;
  const level = Float64Array.from(rms, (v) => 20 * Math.log10(v + 1e-9));
  const floor = percentile(level, 10);
  const quietest = floor + (speechBand ? 2 : 6);
  const loud = Math.max(percentile(level, 95) - 15, speechBand ? floor + 11 : quietest);
  const required = speechBand ? 7 : span;
  const mid = (span - 1) / 2;
  const norm = (span * (span * span - 1)) / 12;
  const slopes = []; // dB per second
  for (let i = 0; i + span <= level.length; i++) {
    if (level[i] < loud) continue;
    let slope = 0.0;
    let k = 0;
    for (; k < span; k++) {
      if (k < required && level[i + k] < quietest) break;
      slope += (k - mid) * Math.max(floor + 1, level[i + k]);
    }
    if (k === span) slopes.push(slope / (norm * hopS));
  }
  if (slopes.length < 30) return 0.0;
  const steepest = percentile(slopes, 3.0);
  const t60 = steepest < 0.0 ? -60.0 / steepest : 0.0;
  // Slower than any room people record in: a held sound, not a decay.
  return t60 <= 3.0 ? t60 : 0.0;
}

export function estimateT60(audio, sr) {
  if (!audio?.length || !(sr > 0)) return 0.0;
  const hop = Math.round(0.01 * sr);
  if (hop < 1) return 0.0;
  const broadband = decayTime(blockRms(audio, hop), false);
  if (broadband <= DRY_T60_S) return broadband;
  // A fan hides the fastest fades as soon as the voice falls to the floor.
  // Check again without the rumble, counting fades that reach the noise
  // after 70 ms. Only shorten a decay estimate on this second pass.
  const band = butterworthSos(2, [280, Math.min(5000, sr * 0.45)], 'bandpass', sr);
  const energy = filteredEnergy(band, audio, hop);
  const speech = decayTime(Float32Array.from(energy, e => Math.sqrt(e / hop)), true);
  return speech > 0.0 ? Math.min(broadband, speech) : broadband;
}

/** Frequency-dependent room decay estimate across low/mid/high/air bands.
 * Each sub-band is bounded above by the broadband T60 so a noisy band can never
 * over-suppress beyond the room's actual decay. Returns null when dry/unknown. */
export function estimateSubbandT60(audio, sr, broadbandT60 = null) {
  if (!audio?.length || !(sr > 0)) return null;
  const broad = broadbandT60 !== null ? broadbandT60 : estimateT60(audio, sr);
  if (!(broad > 0.0) || !Number.isFinite(broad)) return null;
  const hop = Math.round(0.01 * sr);
  if (hop < 1) return null;
  const nyqCap = sr * 0.45;
  const defs = [
    [100, Math.min(400, nyqCap * 0.5)],
    [400, Math.min(1600, nyqCap * 0.7)],
    [1600, Math.min(4800, nyqCap * 0.9)],
    [4800, Math.min(12000, nyqCap)],
  ];
  const centers = [];
  const t60s = [];
  for (const [lo, hi] of defs) {
    if (hi <= lo * 1.2 || lo >= nyqCap) {
      centers.push(Math.min(lo, nyqCap));
      t60s.push(broad);
      continue;
    }
    const band = butterworthSos(2, [lo, hi], 'bandpass', sr);
    const energy = filteredEnergy(band, audio, hop);
    const measured = decayTime(Float32Array.from(energy, e => Math.sqrt(e / hop)), true);
    const bounded = measured > 0.0 ? Math.min(broad, Math.max(0.12, measured)) : broad;
    centers.push(Math.sqrt(lo * hi));
    t60s.push(bounded);
  }
  return { centers, t60s, broadband: broad };
}

// On an otherwise clean mic, a passing truck or desk knock should not
// thin every voice. Measure again at the actual repair point, since the
// user may have moved alignment ahead of it. One gain per 20 ms.
// A low-pass also picks up DC and subsonic vibration below 19 Hz.
export function rumbleEnvelope(audio, sr) {
  if (!audio?.length || !(sr > 0)) return { mask: new Float32Array(0), hop: 1 };
  const hop = Math.max(1, Math.round(sr / 50));
  if (sr * 0.45 <= 42) return { mask: new Float32Array(Math.ceil(audio.length / hop)), hop };
  const energy = filteredEnergy(butterworthSos(8, 42, 'lowpass', sr), audio, hop, true);
  const rawRef = percentile(blockRms(audio, hop, true), 95);
  const reference = Number.isFinite(rawRef) ? Math.max(1e-8, rawRef) : 1e-8;
  const mask = Float32Array.from(energy, (p) => {
    if (!Number.isFinite(p) || p <= 0) return 0;
    return Math.max(0, Math.min(1, (Math.sqrt(p / hop) / reference - 0.04) / 0.1));
  });
  // Open over 120 ms ahead of a burst and close over 300 ms. A finite
  // ramp returns to the exact original samples outside the disturbance.
  for (let j = 1; j < mask.length; j++) mask[j] = Math.max(mask[j], mask[j - 1] - 1 / 15);
  for (let j = mask.length - 2; j >= 0; j--) mask[j] = Math.max(mask[j], mask[j + 1] - 1 / 6);
  return { mask, hop };
}

export function inspectRecording(audio, sr) {
  if (!audio?.length || !(sr > 0)) return { clear: true, rumble: false };
  // Non-finite samples poison the IIR detectors below, flipping noisy/rumbly
  // recordings to { clear: true, rumble: false }. Copy & sanitize only when dirty.
  for (let i = 0; i < audio.length; i++) {
    if (!Number.isFinite(audio[i])) {
      audio = Float32Array.from(audio, (v) => (Number.isFinite(v) ? v : 0));
      break;
    }
  }
  const hop = Math.max(1, Math.round(0.02 * sr));
  const levels = blockRms(audio, hop, true);
  let peak = 0, power = 0;
  for (const v of levels) {
    if (!Number.isFinite(v)) continue;
    peak = Math.max(peak, v);
    power += v * v;
  }
  if (!Number.isFinite(peak) || peak < 1e-8) return { clear: true, rumble: false };
  // Ignore digital padding and edits with a dead-silent background when
  // estimating the floor. Otherwise a minute of silence can mask a fan.
  const active = levels.filter(v => v > peak * 1e-4);
  const reference = percentile(active, 95);
  // Steep separation from low adult fundamentals around 65–85 Hz.
  // A broad 58 Hz detector still trips on the voice in that range.
  const bass = sr * 0.45 > 50
    ? filteredEnergy(butterworthSos(6, [19, 50], 'bandpass', sr), audio, hop, true)
    : new Float64Array(levels.length);
  let low = 0, burst = 0, mean = 0;
  for (const value of bass) {
    low += value;
    burst = Math.max(burst, value);
  }
  for (let i = 0; i < audio.length; i++) mean += audio[i];
  // A low fundamental alone should not trigger the 80 Hz filter. Check
  // the band below normal voice pitch, short knocks and DC bias separately.
  const rumble = low > power * hop * dbToLin(-22) ** 2 ||
    burst > hop * (reference * dbToLin(-12)) ** 2 || Math.abs(mean / audio.length) > 0.02 * reference;
  if (audio.length < sr) return { rumble, clear: false };

  // A low-frequency burst alone is not evidence that the voice needs
  // denoising, EQ or compression. Require an especially quiet room here.
  const floor = percentile(active, 10);
  if (rumble && floor > reference * dbToLin(-36)) return { rumble, clear: false };
  // An edited recording may contain no natural room tone at all. In
  // that case require a lower hiss floor in the soft parts of speech.
  const edited = active.length < 0.9 * levels.length && floor > reference * dbToLin(-31);
  if (floor > reference * dbToLin(edited ? -26 : -31)) return { rumble, clear: false };
  const high = filteredEnergy(butterworthSos(3, Math.min(3500, sr * 0.4), 'highpass', sr), audio, hop, true);
  const quietHigh = high.filter((_, i) => levels[i] <= floor && levels[i] > peak * 1e-4);
  const hiss = Math.sqrt(percentile(quietHigh, 50) / hop);
  if (hiss > reference * dbToLin(edited ? -53 : -48)) return { rumble, clear: false };

  // Don't exempt an entire show because one room or speaker was clean.
  // Overlapping six-second windows also catch a late change in noise.
  for (let i = 0; i + 150 <= levels.length; i += 150) {
    const local = levels.subarray(i, i + 300);
    if (percentile(local, 10) > reference * dbToLin(-25)) return { rumble, clear: false };
  }
  return { rumble, clear: estimateT60(audio, sr) <= 0.27 };
}
