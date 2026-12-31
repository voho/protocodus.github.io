// Capped take history and keyboard auditioning shortcut helpers for Samplay.

const MOBILE_RE = /iPhone|iPad|iPod|Android|Mobile/i;

/** Keeps 1 previous take on mobile/low-RAM devices and 2 on desktop to bound AudioBuffer RAM. */
export function maxHistoryLimit({ deviceMemory, userAgent = '' } = {}) {
  if (Number.isFinite(deviceMemory) && deviceMemory > 0 && deviceMemory <= 4) return 1;
  if (MOBILE_RE.test(String(userAgent))) return 1;
  return 2;
}

/** Pushes a non-empty take snapshot onto the bounded history stack. */
export function pushTake(history, samples, limit = 2) {
  if (limit <= 0 || !Array.isArray(samples) || !samples.some(Boolean)) return history.slice(-Math.max(0, limit));
  const next = [...history, samples.slice()];
  return next.length > limit ? next.slice(next.length - limit) : next;
}

/** Pops the most recent take snapshot from history. */
export function popTake(history) {
  if (!history.length) return { take: null, history };
  return { take: history[history.length - 1], history: history.slice(0, -1) };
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
  if (!event || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return null;
  if (event.target?.closest?.('input, textarea, select, button, [contenteditable="true"]')) return null;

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

  if (event.key >= '1' && event.key <= '4') {
    const index = Number(event.key) - 1;
    return samples[index] ? { type: 'toggle', index } : null;
  }

  if ((event.key === 'l' || event.key === 'L') && !loopDisabled) {
    return { type: 'loop' };
  }

  return null;
}
