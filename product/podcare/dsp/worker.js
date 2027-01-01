// @ts-check
/**
 * Podcare DSP — ES Module Web Worker.
 * Runs the entire DSP pipeline and the encoders off the main thread with zero-copy
 * ArrayBuffer transfers. The page cancels a job by terminating the worker.
 */

import { normalizeConfig, resampleAudio } from './core.js';
import { runPipeline, STAGE_CATALOG } from './pipeline.js';
import { inspectRecording } from './recording.js';
import { encodeFormat, loadMp3Decoder } from './delivery.js';
import { measureLoudness } from './master-codec.js';
import { loadMp3WasmModule } from '../vendor/mp3-encoder.js';

function collectTransferables(arrays) {
  const seen = new Set();
  const transfers = [];
  for (const arr of arrays) {
    if (!arr || !arr.buffer || !(arr.buffer instanceof ArrayBuffer)) continue;
    if (arr.buffer.detached) continue;
    // Only transfer cleanly owned whole buffers and never transfer the same buffer twice
    if (arr.byteOffset !== 0 || arr.byteLength !== arr.buffer.byteLength) continue;
    if (seen.has(arr.buffer)) continue;
    seen.add(arr.buffer);
    transfers.push(arr.buffer);
  }
  return transfers;
}



// Helpers clean the microphones side by side. Each is this same file in a worker of its own.
// Side by side, the stages need their working memory at the same time. Too much for long recordings.
const SIDE_BY_SIDE_MAX_S = 3600;
export const COMPACT_RAW_MIX_S = 600;

/**
 * Pack long Float32 "Before" playback audio into a peak-scaled Int16Array (50% less RAM).
 * Short recordings stay exact Float32Array. Returns { audio, scale } where sample = audio[i] * scale.
 */
export function compactPlaybackAudio(audio, sr, thresholdS = COMPACT_RAW_MIX_S) {
  if (!(audio instanceof Float32Array) || !(sr > 0) || audio.length <= thresholdS * sr) {
    return { audio, scale: 1 };
  }
  let peak = 0;
  for (let i = 0; i < audio.length; i++) {
    const v = audio[i];
    if (!Number.isFinite(v)) continue;
    const a = v < 0 ? -v : v;
    if (a > peak) peak = a;
  }
  if (peak <= 0) return { audio: new Int16Array(audio.length), scale: 1 / 32767 };
  const scale = peak / 32767;
  const inv = 32767 / peak;
  const packed = new Int16Array(audio.length);
  for (let i = 0; i < audio.length; i++) {
    const v = audio[i];
    if (!Number.isFinite(v)) continue;
    const q = Math.round(v * inv);
    packed[i] = q < -32767 ? -32767 : q > 32767 ? 32767 : q;
  }
  return { audio: packed, scale };
}

export function shouldUseHelpers(tracks, { live = false, maxSeconds = SIDE_BY_SIDE_MAX_S } = {}) {
  if (live || !Array.isArray(tracks) || tracks.length < 2) return false;
  const seconds = tracks.reduce((sum, t) => sum + t.audio.length / t.sr, 0);
  return seconds <= maxSeconds;
}

/**
 * @param {{ createWorker?: any, maxWorkers?: number, concurrency?: number, collectTransfers?: any }} [opts]
 */
export function createHelperPool({
  createWorker,
  maxWorkers = 4,
  concurrency = (typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 2) || 2,
  collectTransfers = collectTransferables,
} = {}) {
  let started = null;
  const free = [];
  const waiting = [];
  const alive = new Set();
  const booting = new Map();
  const active = new Map();
  let generation = 0;

  function drop(helper, err) {
    if (!alive.delete(helper)) return;
    const idx = free.indexOf(helper);
    if (idx !== -1) free.splice(idx, 1);
    const rejectActive = active.get(helper);
    active.delete(helper);
    helper.onmessage = null;
    helper.onerror = null;
    helper.onmessageerror = null;
    try { helper.terminate?.(); } catch { /* ignore */ }
    if (rejectActive) rejectActive(err || new Error('A worker stopped'));
    if (!alive.size) {
      while (waiting.length) {
        waiting.shift().reject(err || new Error('A worker stopped'));
      }
    }
  }

  /** Starts one helper per track, as far as the processor has cores. Resolves to how many are alive. */
  function hire(tracks) {
    const wanted = Math.min(tracks, maxWorkers, concurrency - 1);
    if (wanted < 2 || !createWorker) return Promise.resolve(alive.size);
    const hireGen = generation;
    started ||= [];
    while (started.length < wanted) {
      started.push(new Promise((resolve) => {
        let helper;
        try {
          helper = createWorker();
        } catch {
          // Some browsers expose Worker but disallow a second level of workers.
          resolve(false);
          return;
        }
        booting.set(helper, resolve);
        helper.onmessage = () => {
          booting.delete(helper);
          helper.onmessage = null;
          helper.onerror = null;
          helper.onmessageerror = null;
          if (hireGen !== generation) {
            try { helper.terminate?.(); } catch { /* ignore */ }
            resolve(false);
            return;
          }
          alive.add(helper);
          free.push(helper);
          resolve(true);
        };
        // Offline, or in a browser without workers in workers: the stages run here instead.
        const fail = (event) => {
          booting.delete(helper);
          event?.preventDefault?.();
          helper.onmessage = null;
          helper.onerror = null;
          helper.onmessageerror = null;
          try { helper.terminate?.(); } catch { /* ignore */ }
          resolve(false);
        };
        helper.onerror = fail;
        helper.onmessageerror = fail;
        try {
          helper.postMessage({ type: 'hello' });
        } catch {
          fail();
        }
      }));
    }
    return Promise.all(started).then(() => alive.size);
  }

  /**
   * @param {any} stage
   * @param {any} track
   * @param {any} cfg
   * @param {{ onProgress?: any, onStatus?: any }} [opts]
   */
  async function run(stage, track, cfg, { onProgress, onStatus } = {}) {
    const helper = free.pop() || await new Promise((resolve, reject) => {
      if (!alive.size) {
        reject(new Error('No helper workers available'));
        return;
      }
      waiting.push({ resolve, reject });
    });
    if (!alive.has(helper)) throw new Error('A worker stopped');
    let dead = false;
    try {
      return await new Promise((resolve, reject) => {
        active.set(helper, reject);
        helper.onmessage = ({ data }) => {
          if (!data || typeof data !== 'object') return;
          if (data.type === 'progress') onProgress?.(data.progress);
          else if (data.type === 'status') onStatus?.(data.text);
          else if (data.type === 'error') reject(new Error(data.message));
          else resolve(data.result);
        };
        const fail = (event) => {
          event?.preventDefault?.();
          dead = true;
          const err = new Error(event?.message || 'A worker stopped');
          drop(helper, err);
          reject(err);
        };
        helper.onerror = fail;
        helper.onmessageerror = fail;
        helper.postMessage({ type: 'stage', stageId: stage.id, track, cfg }, collectTransfers([track.audio]));
      });
    } finally {
      active.delete(helper);
      helper.onmessage = null;
      helper.onerror = null;
      helper.onmessageerror = null;
      if (!dead && alive.has(helper)) {
        const next = waiting.shift();
        if (next) next.resolve(helper);
        else free.push(helper);
      }
    }
  }

  function terminate(err = new Error('Worker pool terminated')) {
    generation++;
    for (const [helper, resolve] of [...booting]) {
      booting.delete(helper);
      helper.onmessage = null;
      helper.onerror = null;
      helper.onmessageerror = null;
      try { helper.terminate?.(); } catch { /* ignore */ }
      resolve(false);
    }
    for (const helper of [...alive]) drop(helper, err);
    free.length = 0;
    started = null;
    while (waiting.length) waiting.shift().reject(err);
  }

  return {
    hire,
    run,
    terminate,
    aliveCount: () => alive.size,
    freeCount: () => free.length,
    waitingCount: () => waiting.length,
  };
}

const helpers = createHelperPool({
  createWorker: typeof Worker === 'undefined'
    ? null
    : () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }),
});

/** With one microphone, a long recording, little memory, live preview or no helpers, runPipeline runs the stages itself. */
async function pickRunner(tracks, opts) {
  if (self.name === 'light' || !shouldUseHelpers(tracks, opts)) return undefined;
  if ((await helpers.hire(tracks.length)) >= 2) return helpers.run;
  helpers.terminate();
  return undefined;
}

async function helpWith({ stageId, track, cfg }) {
  let shown = 0;
  try {
    const stage = STAGE_CATALOG.find((s) => s.id === stageId);
    if (!stage) throw new Error(`Unknown stage: ${stageId}`);
    const result = /** @type {any} */ (await (/** @type {any} */ (stage.fn))(track, cfg, {
      onProgress: (progress) => {
        if (progress < 1 && progress - shown < 0.01) return;
        shown = progress;
        self.postMessage({ type: 'progress', progress });
      },
      onStatus: (text) => self.postMessage({ type: 'status', text }),
    }));
    self.postMessage({ type: 'result', result }, { transfer: collectTransferables([result.audio]) });
  } catch (err) {
    self.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
}

// The live preview: one passage, cleaned again whenever a setting changes.
const live = { jobId: null, passage: null, cache: [], profiles: new Map(), skipProfile: false, queue: Promise.resolve() };
const cancelledEncodes = new Set();

async function runLive({ jobId, passage, tracks, config }) {
  if (live.jobId !== jobId) return;
  if (live.passage !== passage) {
    live.passage = passage;
    live.cache = [];
  }
  const activeIds = new Set(tracks.map((t) => t.id).filter(Boolean));
  for (const id of live.profiles.keys()) {
    if (!activeIds.has(id)) live.profiles.delete(id);
  }
  const preparedTracks = tracks.map((t) => (
    !t.profile && t.id && live.profiles.has(t.id)
      ? { ...t, profile: live.profiles.get(t.id) }
      : t
  ));
  const superseded = Object.assign(new Error('superseded'), { __podcareAbort: true });
  const checkLiveAbort = () => { if (live.jobId !== jobId) throw superseded; };
  try {
    const { outputAudio, outputSr, timeline, inputDurationS } = await runPipeline({
      tracks: preparedTracks,
      config,
      cache: live.cache,
      checkAbort: checkLiveAbort,
      // Live previews are short 5 s snippets: run in-worker to avoid spawning nested WASM heaps.
      onPreview: ({ stageId, audio, sr }) => {
        if (stageId === 'original') self.postMessage({ type: 'liveOriginal', jobId, audio, sr }, { transfer: [audio.buffer] });
      },
      // Lets a newer message in, so that a setting that changed again does not wait for this run.
      beforeStage: async () => {
        await new Promise((resolve) => { setTimeout(resolve); });
        checkLiveAbort();
      },
    });
    if (live.jobId !== jobId) return;
    const lead = Math.round((timeline?.leadS || 0) * outputSr);
    const targetLen = Math.round(inputDurationS * outputSr);
    const liveAudio = (lead > 0 || outputAudio.length > targetLen) && targetLen > 0
      ? outputAudio.slice(lead, Math.min(outputAudio.length, lead + targetLen))
      : outputAudio;
    self.postMessage({ type: 'live', jobId, audio: liveAudio, sr: outputSr }, { transfer: collectTransferables([liveAudio]) });
  } catch (err) {
    if (err !== superseded) self.postMessage({ type: 'liveError', jobId, message: err.message });
  }
}

if (typeof self !== 'undefined' && typeof self.addEventListener === 'function') self.addEventListener('message', async (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  const { type, jobId } = msg;

  if (type === 'hello') {
    self.postMessage({ type: 'ready' });
    return;
  }

  if (type === 'stage') {
    await helpWith(msg);
    return;
  }

  if (type === 'profile') {
    const { id, audio, sr } = msg;
    if (!id || !audio) return;
    live.queue = live.queue.then(async () => {
      if (live.skipProfile || live.profiles.has(id)) return;
      await new Promise((resolve) => { setTimeout(resolve); });
      if (live.skipProfile || live.profiles.has(id)) return;
      let clean = audio;
      for (let i = 0; i < audio.length; i++) {
        if (!Number.isFinite(audio[i])) {
          clean = audio.slice();
          for (let j = i; j < clean.length; j++) if (!Number.isFinite(clean[j])) clean[j] = 0;
          break;
        }
      }
      live.profiles.set(id, inspectRecording(clean, sr));
    }).catch(() => {});
    return;
  }

  if (type === 'live') {
    live.jobId = jobId;
    // One at a time, because they share the cache.
    live.queue = live.queue.then(() => runLive(msg)).catch(() => {});
    return;
  }

  if (type === 'stopLive') {
    live.jobId = null;
    return;
  }

  if (type === 'process') {
    live.jobId = null;
    live.skipProfile = true;
    let shown = 0;
    const finishing = (overallProgress, statusText) => self.postMessage({
      type: 'progress', jobId, stageId: 'master', overallProgress, statusText,
    });
    try {
      // Do not process a stale preview concurrently with the full episode or keep
      // its per-stage audio alive while rendering a long recording.
      await live.queue;
      live.cache = [];
      const tracks = msg.tracks;
      msg.tracks = null;
      // Do not carry live preview profiles (measured at source rate) into full cleanup,
      // which measures each track after resampling to 48 kHz.
      live.profiles.clear();
      const result = await runPipeline({
        tracks,
        releaseTracks: true,
        intro: msg.intro || null,
        outro: msg.outro || null,
        config: msg.config || {},
        runStage: await pickRunner(tracks),
        onProgress: (evt) => {
          // Delivery-rate conversion and the reference meter can take seconds.
          // Leave space for them and keep the bar moving forward across fallbacks.
          shown = Math.max(shown, evt.overallProgress * 0.94);
          self.postMessage({
            type: 'progress',
            jobId,
            stageIndex: evt.stageIndex,
            totalStages: evt.totalStages,
            stageId: evt.stageId,
            stageName: evt.stageName,
            describe: evt.describe,
            statusText: evt.statusText || '',
            stageProgress: evt.stageProgress,
            overallProgress: shown,
            elapsedMs: evt.elapsedMs,
          });
        },
        onPreview: ({ stageId, audio, sr }) => {
          self.postMessage({ type: 'preview', jobId, stageId, audio, sr }, { transfer: [audio.buffer] });
        },
        onDelivery: (part, text) => finishing(0.95 + 0.03 * part, text),
        onStageDone: (entry) => {
          self.postMessage({
            type: 'stageDone',
            jobId,
            stageId: entry.stageId,
            stageName: entry.stageName,
            durationMs: entry.durationMs,
            log: entry.log,
            metrics: entry.metrics,
          });
        },
      });

      finishing(0.99, 'Matching playback levels for comparison');
      // Don't scan an hour of speech on the UI thread when the listener switches versions.
      const originalMeter = measureLoudness(result.rawMixAudio, result.outputSr);
      const { audio: rawMixAudio, scale: rawMixScale } = compactPlaybackAudio(result.rawMixAudio, result.outputSr);
      const toTransfer = [
        result.outputAudio,
        rawMixAudio,
      ];
      self.postMessage(
        {
          type: 'complete',
          jobId,
          outputAudio: result.outputAudio,
          rawMixAudio,
          rawMixScale,
          originalMeter,
          outputSr: result.outputSr,
          qc: result.qc,
          stageLogs: result.stageLogs,
          timeline: result.timeline,
          inputDurationS: result.inputDurationS,
          outputDurationS: result.outputDurationS,
          totalTimeMs: result.totalTimeMs,
        },
        { transfer: collectTransferables(toTransfer) }
      );
      // Warm both small modules for a later download, even if the user goes offline.
      loadMp3WasmModule().catch(() => {});
      loadMp3Decoder().catch(() => {});
    } catch (err) {
      self.postMessage({
        type: 'error',
        jobId,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      live.skipProfile = false;
      live.profiles.clear();
      helpers.terminate();
    }
    return;
  }

  if (type === 'cancelEncode') {
    if (jobId) {
      cancelledEncodes.add(jobId);
      if (cancelledEncodes.size > 64) {
        const oldest = cancelledEncodes.values().next().value;
        cancelledEncodes.delete(oldest);
      }
    }
    return;
  }

  if (type === 'encode') {
    if (cancelledEncodes.delete(jobId)) return;
    try {
      const cfg = normalizeConfig(msg.config || {});
      const srcAudio = msg.audio instanceof Float32Array ? msg.audio : Float32Array.from(msg.audio || []);
      const srcSr = Number.isFinite(msg.sr) && msg.sr > 0 ? msg.sr : cfg.outSr;
      const targetSr = Number.isFinite(msg.outSr) && msg.outSr > 0 ? msg.outSr : srcSr;
      const workAudio = targetSr === srcSr ? srcAudio : resampleAudio(srcAudio, srcSr, targetSr);
      if (cancelledEncodes.delete(jobId)) return;

      const { bytes, trailer = null, mimeType, ext, effectiveSr, qc } = await encodeFormat(
        workAudio,
        targetSr,
        msg.outFormat || cfg.outFormat,
        cfg,
        msg.metadata || null,
        { asParts: Boolean(msg.asParts) },
      );
      if (cancelledEncodes.delete(jobId)) return;

      const transfers = collectTransferables(trailer ? [bytes, trailer] : [bytes]);
      self.postMessage(
        {
          type: 'encoded',
          jobId,
          bytes,
          trailer,
          mimeType,
          ext,
          effectiveSr,
          qc,
        },
        { transfer: transfers }
      );
    } catch (err) {
      if (cancelledEncodes.delete(jobId)) return;
      self.postMessage({
        type: 'error',
        jobId,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
});
