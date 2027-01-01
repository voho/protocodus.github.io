// @ts-check
// Capped take history and keyboard auditioning shortcut helpers for Samplay.
import { hasShortcutModifier, isComposingKey, isEditableTarget } from '../../../assets/js/audio-tools.js';

const MOBILE_RE = /iPhone|iPad|iPod|Android|Mobile/i;

/**
 * Keeps 1 previous take on mobile/iPadOS/low-RAM devices and 2 on desktop to bound AudioBuffer RAM.
 * @param {{ deviceMemory?: number, userAgent?: string, platform?: string, maxTouchPoints?: number }} [env]
 */
export function maxHistoryLimit({ deviceMemory, userAgent = '', platform = '', maxTouchPoints = 0 } = {}) {
  if (Number.isFinite(deviceMemory) && deviceMemory > 0 && deviceMemory <= 4) return 1;
  const ua = String(userAgent);
  const plat = String(platform);
  if (MOBILE_RE.test(ua) || (Number(maxTouchPoints) > 1 && (/Mac/i.test(plat) || /Macintosh/i.test(ua)))) return 1;
  return 2;
}

/** Drops derived AudioBuffer caches from a sample snapshot while keeping source buffer, loopPatch, and latent. */
export function compactSampleSnapshot(sample) {
  if (!sample || typeof sample !== 'object') return sample;
  const { widthCache, ...rest } = sample;
  return {
    ...rest,
    loopBuffer: null,
    trimmedBuffer: null,
    trimmedLoopBuffer: null,
    widthBuffer: null,
    widthKey: '',
    appliedStereoKey: '',
    widthShotDirty: false,
  };
}

/** Pushes a non-empty take snapshot onto the bounded history stack, releasing derived caches for GC. */
export function pushTake(history, samples, limit = 2) {
  const list = Array.isArray(history) ? history : [];
  const cap = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  if (cap <= 0) return [];
  if (!Array.isArray(samples) || !samples.some(Boolean)) return list.slice(-cap);
  const compacted = samples.map((sample) => compactSampleSnapshot(sample));
  const next = [...list, compacted];
  return next.length > cap ? next.slice(next.length - cap) : next;
}

/** Pops the most recent take snapshot from history. */
export function popTake(history) {
  const list = Array.isArray(history) ? history : [];
  if (!list.length) return { take: null, history: list };
  return { take: list[list.length - 1], history: list.slice(0, -1) };
}

/** Pops the most recent take and tucks currentSamples at the oldest end so repeated Undo cycles through all kept takes. */
export function swapTake(history, currentSamples, limit = 2) {
  const { take, history: rest } = popTake(history);
  if (!take) return { take: null, history: rest };
  const cap = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  if (cap <= 0) return { take, history: [] };
  if (!Array.isArray(currentSamples) || !currentSamples.some(Boolean)) {
    return { take, history: rest.slice(-cap) };
  }
  const compacted = currentSamples.map((sample) => compactSampleSnapshot(sample));
  const next = [compacted, ...rest];
  return { take, history: next.length > cap ? next.slice(next.length - cap) : next };
}

/**
 * Resolves global keyboard auditioning shortcuts (outside editable controls/buttons):
 * - Space: toggle active sample, or fall back to the first available sample
 * - Escape: pause active playback
 * - 1..4: toggle sample slot 1..4
 * - L: toggle loop mode
 * - ?: toggle keyboard shortcuts dialog
 */
export function resolveShortcutAction(event, { samples = [], activeIndex = -1, playing = false, loopDisabled = false } = {}) {
  if (event.defaultPrevented || isComposingKey(event) || hasShortcutModifier(event)) return null;
  if (isEditableTarget(event.target)) return null;
  if (event.code === 'Space' && event.target?.closest?.('button, summary')) return null;

  if (event.key === '?') {
    return { type: 'help' };
  }

  if (event.key === 'Escape' && playing) {
    return { type: 'pause' };
  }

  if (event.code === 'Space') {
    if (activeIndex >= 0 && samples[activeIndex]) return { type: 'toggle', index: activeIndex };
    const first = samples.findIndex(Boolean);
    return first >= 0 ? { type: 'toggle', index: first } : null;
  }

  const slot = ({ Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3 })[event.code];
  if (slot !== undefined) {
    return samples[slot] ? { type: 'toggle', index: slot } : null;
  }
  if (event.key >= '1' && event.key <= '4') {
    const index = Number(event.key) - 1;
    return samples[index] ? { type: 'toggle', index } : null;
  }

  if ((event.key === 'l' || event.key === 'L') && !loopDisabled) {
    return { type: 'loop' };
  }

  return null;
}

/** Formats screen-reader value text for the Pitch slider (-12..+12 semitones). */
export function formatPitchText(semitones) {
  const st = Number.isFinite(semitones) ? Math.max(-12, Math.min(12, Math.round(semitones))) : 0;
  if (st === 0) return '0 semitones (original)';
  return `${st > 0 ? '+' : ''}${st} ${Math.abs(st) === 1 ? 'semitone' : 'semitones'}`;
}

/** Formats screen-reader value text for the Stereo Width slider (0..150%). */
export function formatWidthText(percent) {
  const w = Number.isFinite(percent) ? Math.max(0, Math.min(150, Math.round(percent))) : 100;
  if (w === 0) return '0% (mono)';
  if (w === 100) return '100% (original stereo)';
  if (w > 100) return `${w}% (wide stereo)`;
  return `${w}% (narrow stereo)`;
}

/**
 * Resolves ARIA slider keyboard navigation on a focused waveform:
 * - ArrowLeft / ArrowDown: -0.5 s (-2.0 s with Shift)
 * - ArrowRight / ArrowUp: +0.5 s (+2.0 s with Shift)
 * - Home: jump to start (0 s)
 * - End: jump to end (duration)
 * - Enter: toggle play/pause
 */
export function resolveWaveformKey(event, currentTime = 0, duration = 0) {
  if (isComposingKey(event) || hasShortcutModifier(event)) return null;
  const dur = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const cur = Number.isFinite(currentTime) ? Math.max(0, Math.min(dur, currentTime)) : 0;
  if (event.key === 'Enter') return { type: 'toggle' };
  if (event.key === 'Home') return { type: 'seek', time: 0 };
  if (event.key === 'End') return { type: 'seek', time: dur };
  const dir = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
  if (!dir) return null;
  const step = event.shiftKey ? 2.0 : 0.5;
  return { type: 'seek', time: Math.max(0, Math.min(dur, cur + dir * step)) };
}
