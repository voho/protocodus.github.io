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
