// Job serialization and stale-error guards shared by Samplay's worker and page.

/** Serializes async jobs so two runs never touch the same ORT WebGPU sessions at once. */
export function createJobQueue() {
  let tail = Promise.resolve();
  return {
    enqueue(task) {
      const run = tail.then(task, task);
      tail = run.catch(() => {});
      return run;
    },
  };
}

/** Returns true when a worker error belongs to a superseded or cancelled job. */
export function isStaleJobError({ loading = false, id } = {}, currentJobId = 0) {
  return !loading && id != null && id !== currentJobId;
}

/** Rejects and clears all pending request entries (e.g. when a worker crashes). */
export function rejectPendingMap(pending, error) {
  const entries = Array.from(pending.values());
  pending.clear();
  for (const entry of entries) entry.reject(error);
  return entries.length;
}

/** Normalizes conditioning cache key across prompt whitespace and tag split without delimiter collisions. */
export function condCacheKey({ promptText = '', baseText, tagsText, seconds = 0 }) {
  const norm = (v) => String(v ?? '').trim().replace(/\s+/g, ' ');
  const sec = Number.isFinite(seconds) ? Number(seconds).toFixed(4) : '0.0000';
  if (baseText !== undefined) {
    const b = norm(baseText);
    const t = norm(tagsText);
    return `T:${b.length}:${b}:${t.length}:${t}:${sec}`;
  }
  const p = norm(promptText);
  return `P:${p.length}:${p}:${sec}`;
}

/** Bounded LRU cache for conditioning embeddings (8 entries < 1.6 MB). */
export function createCondCache(maxEntries = 8) {
  const limit = Number.isFinite(maxEntries) ? Math.max(1, Math.floor(maxEntries)) : 8;
  const map = new Map();
  return {
    get(key) {
      if (!map.has(key)) return null;
      const value = map.get(key);
      map.delete(key);
      map.set(key, value);
      return value;
    },
    set(key, value) {
      if (map.has(key)) map.delete(key);
      map.set(key, value);
      while (map.size > limit) {
        const oldest = map.keys().next().value;
        map.delete(oldest);
      }
    },
    clear() { map.clear(); },
    get size() { return map.size; },
  };
}
