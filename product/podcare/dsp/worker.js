/**
 * Podcare DSP — ES Module Web Worker.
 * Runs the entire DSP pipeline and the encoders off the main thread with zero-copy
 * ArrayBuffer transfers. The page cancels a job by terminating the worker.
 */

import { normalizeConfig, resampleAudio } from './core.js';
import { runPipeline, STAGE_CATALOG } from './pipeline.js';
import { encodeWav, encodeFlac16, encodeMp3, effectiveMp3SampleRate, verifyDelivery } from './master-codec.js';
import { loadMp3WasmModule } from '../vendor/mp3-encoder.js';

function collectTransferables(arrays) {
  const seen = new Set();
  const transfers = [];
  for (const arr of arrays) {
    if (!arr || !arr.buffer || !(arr.buffer instanceof ArrayBuffer)) continue;
    // Only transfer cleanly owned whole buffers and never transfer the same buffer twice
    if (arr.byteOffset !== 0 || arr.byteLength !== arr.buffer.byteLength) continue;
    if (seen.has(arr.buffer)) continue;
    seen.add(arr.buffer);
    transfers.push(arr.buffer);
  }
  return transfers;
}

async function encodeFormat(audio, sr, outFormat) {
  const fmt = String(outFormat || 'wav16').trim().toLowerCase();
  if (fmt === 'wav16' || fmt === 'wav' || fmt === 'wav_16') {
    return {
      bytes: encodeWav(audio, sr, 16),
      mimeType: 'audio/wav',
      ext: 'wav',
      effectiveSr: sr,
    };
  }
  if (fmt === 'wav24' || fmt === 'wav_24') {
    return {
      bytes: encodeWav(audio, sr, 24),
      mimeType: 'audio/wav',
      ext: 'wav',
      effectiveSr: sr,
    };
  }
  if (fmt === 'wav32' || fmt === 'wav_32' || fmt === 'wav32f') {
    return {
      bytes: encodeWav(audio, sr, 32),
      mimeType: 'audio/wav',
      ext: 'wav',
      effectiveSr: sr,
    };
  }
  if (fmt === 'flac16' || fmt === 'flac' || fmt === 'flac_16') {
    return {
      bytes: encodeFlac16(audio, sr),
      mimeType: 'audio/flac',
      ext: 'flac',
      effectiveSr: sr,
    };
  }
  if (fmt === 'mp3_320' || fmt === 'mp3-320' || fmt === 'mp3320' || fmt === 'mp3') {
    const effectiveSr = effectiveMp3SampleRate(sr, 320);
    return {
      bytes: await encodeMp3(audio, sr, 320),
      mimeType: 'audio/mpeg',
      ext: 'mp3',
      effectiveSr,
    };
  }
  if (fmt === 'mp3_160' || fmt === 'mp3-160' || fmt === 'mp3160') {
    const effectiveSr = effectiveMp3SampleRate(sr, 160);
    return {
      bytes: await encodeMp3(audio, sr, 160),
      mimeType: 'audio/mpeg',
      ext: 'mp3',
      effectiveSr,
    };
  }
  if (fmt === 'opus' || fmt === 'webm') {
    throw new Error('Opus encoding requires WebCodecs on the main thread; export MP3, WAV or FLAC from the worker.');
  }
  throw new Error(`Unsupported export format: ${outFormat}`);
}

// Helpers clean the microphones side by side. Each is this same file in a worker of its own.
const helpers = { all: null, free: [], waiting: [] };

// Side by side, the stages need their working memory at the same time. Too much for long recordings.
const SIDE_BY_SIDE_MAX_S = 3600;

/** Starts one helper per track, as far as the processor has cores. Resolves to how many there are. */
function hireHelpers(tracks) {
  const wanted = Math.min(tracks, 4, (navigator.hardwareConcurrency || 2) - 1);
  if (wanted < 2 || typeof Worker === 'undefined') return Promise.resolve(0);
  helpers.all ||= [];
  while (helpers.all.length < wanted) {
    helpers.all.push(new Promise((resolve) => {
      const helper = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      helper.onmessage = () => {
        helpers.free.push(helper);
        resolve(true);
      };
      // Offline, or in a browser without workers in workers: the stages run here instead.
      helper.onerror = (event) => {
        event.preventDefault();
        resolve(false);
      };
      helper.postMessage({ type: 'hello' });
    }));
  }
  return Promise.all(helpers.all).then((started) => started.filter(Boolean).length);
}

async function runOnHelper(stage, track, cfg, { onProgress, onStatus }) {
  const helper = helpers.free.pop() || await new Promise((resolve) => { helpers.waiting.push(resolve); });
  try {
    return await new Promise((resolve, reject) => {
      helper.onmessage = ({ data }) => {
        if (data.type === 'progress') onProgress(data.progress);
        else if (data.type === 'status') onStatus(data.text);
        else if (data.type === 'error') reject(new Error(data.message));
        else resolve(data.result);
      };
      helper.onerror = (event) => {
        event.preventDefault();
        reject(new Error(event.message || 'A worker stopped'));
      };
      helper.postMessage({ type: 'stage', stageId: stage.id, track, cfg }, collectTransferables([track.audio]));
    });
  } finally {
    const next = helpers.waiting.shift();
    if (next) next(helper);
    else helpers.free.push(helper);
  }
}

/** With one microphone, a long recording or no helpers, runPipeline runs the stages itself. */
async function pickRunner(tracks) {
  const seconds = tracks.reduce((sum, t) => sum + t.audio.length / t.sr, 0);
  return tracks.length > 1 && seconds <= SIDE_BY_SIDE_MAX_S && await hireHelpers(tracks.length) ? runOnHelper : undefined;
}

async function helpWith({ stageId, track, cfg }) {
  let shown = 0;
  try {
    const result = await STAGE_CATALOG.find((stage) => stage.id === stageId).fn(track, cfg, {
      onProgress: (progress) => {
        if (progress < 1 && progress - shown < 0.01) return;
        shown = progress;
        self.postMessage({ type: 'progress', progress });
      },
      onStatus: (text) => self.postMessage({ type: 'status', text }),
    });
    self.postMessage({ type: 'result', result }, collectTransferables([result.audio]));
  } catch (err) {
    self.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
}

// The live preview: one passage, cleaned again whenever a setting changes.
const live = { jobId: null, passage: null, cache: [], queue: Promise.resolve() };

async function runLive({ jobId, passage, tracks, config }) {
  if (live.jobId !== jobId) return;
  if (live.passage !== passage) {
    live.passage = passage;
    live.cache = [];
  }
  const superseded = new Error('superseded');
  try {
    const { outputAudio, outputSr } = await runPipeline({
      tracks,
      config,
      cache: live.cache,
      runStage: await pickRunner(tracks),
      onPreview: ({ stageId, audio, sr }) => {
        if (stageId === 'original') self.postMessage({ type: 'liveOriginal', jobId, audio, sr }, [audio.buffer]);
      },
      // Lets a newer message in, so that a setting that changed again does not wait for this run.
      beforeStage: async () => {
        await new Promise((resolve) => { setTimeout(resolve); });
        if (live.jobId !== jobId) throw superseded;
      },
    });
    self.postMessage({ type: 'live', jobId, audio: outputAudio, sr: outputSr }, collectTransferables([outputAudio]));
  } catch (err) {
    if (err !== superseded) self.postMessage({ type: 'liveError', jobId, message: err.message });
  }
}

self.addEventListener('message', async (event) => {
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

  if (type === 'live') {
    live.jobId = jobId;
    // One at a time, because they share the cache.
    live.queue = live.queue.then(() => runLive(msg));
    return;
  }

  if (type === 'process') {
    live.jobId = null;
    try {
      const result = await runPipeline({
        tracks: msg.tracks,
        intro: msg.intro || null,
        outro: msg.outro || null,
        config: msg.config || {},
        runStage: await pickRunner(msg.tracks),
        onProgress: (evt) => {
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
            overallProgress: evt.overallProgress,
            elapsedMs: evt.elapsedMs,
          });
        },
        onPreview: ({ stageId, audio, sr }) => {
          self.postMessage({ type: 'preview', jobId, stageId, audio, sr }, [audio.buffer]);
        },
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

      const toTransfer = [
        result.outputAudio,
        result.rawMixAudio,
      ];
      self.postMessage(
        {
          type: 'complete',
          jobId,
          outputAudio: result.outputAudio,
          rawMixAudio: result.rawMixAudio,
          outputSr: result.outputSr,
          qc: result.qc,
          stageLogs: result.stageLogs,
          timeline: result.timeline,
          inputDurationS: result.inputDurationS,
          outputDurationS: result.outputDurationS,
          totalTimeMs: result.totalTimeMs,
        },
        collectTransferables(toTransfer)
      );
      // Everything an export needs is now loaded, so the page keeps working offline.
      loadMp3WasmModule().catch(() => {});
    } catch (err) {
      self.postMessage({
        type: 'error',
        jobId,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (type === 'encode') {
    try {
      const cfg = normalizeConfig(msg.config || {});
      const srcAudio = msg.audio instanceof Float32Array ? msg.audio : Float32Array.from(msg.audio || []);
      const srcSr = Number.isFinite(msg.sr) && msg.sr > 0 ? msg.sr : cfg.outSr;
      const targetSr = Number.isFinite(msg.outSr) && msg.outSr > 0 ? msg.outSr : srcSr;
      const workAudio = targetSr === srcSr ? srcAudio : resampleAudio(srcAudio, srcSr, targetSr);

      const { bytes, mimeType, ext, effectiveSr } = await encodeFormat(workAudio, targetSr, msg.outFormat || cfg.outFormat);
      const qc = verifyDelivery(workAudio, targetSr, cfg);

      const transfers = collectTransferables([bytes]);
      self.postMessage(
        {
          type: 'encoded',
          jobId,
          bytes,
          mimeType,
          ext,
          effectiveSr,
          qc,
        },
        transfers
      );
    } catch (err) {
      self.postMessage({
        type: 'error',
        jobId,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
});
