/**
 * Podcare DSP — ES Module Web Worker.
 * Runs the entire DSP pipeline and lossless WAV/FLAC encoders off the main thread
 * with cooperative cancellation and zero-copy ArrayBuffer transfers.
 */

import { normalizeConfig, resampleAudio } from './core.js';
import { runPipeline } from './pipeline.js';
import { encodeWav, encodeFlac16, encodeMp3, effectiveMp3SampleRate, verifyDelivery } from './master-codec.js';

const ABORT_SENTINEL = { __podcareAbort: true };
const cancelledJobs = new Set();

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

self.addEventListener('message', async (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  const { type, jobId } = msg;

  if (type === 'cancel') {
    if (jobId !== undefined) cancelledJobs.add(jobId);
    return;
  }

  if (type === 'process') {
    const checkAbort = () => {
      if (cancelledJobs.has(jobId)) {
        throw ABORT_SENTINEL;
      }
    };

    try {
      const result = await runPipeline({
        tracks: msg.tracks,
        intro: msg.intro || null,
        outro: msg.outro || null,
        config: msg.config || {},
        checkAbort,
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
        result.peaksBefore?.min,
        result.peaksBefore?.max,
        result.peaksBefore?.rms,
        result.peaksAfter?.min,
        result.peaksAfter?.max,
        result.peaksAfter?.rms,
      ];
      if (Array.isArray(result.snapshots)) {
        for (const snap of result.snapshots) {
          toTransfer.push(snap.audio);
        }
      }

      cancelledJobs.delete(jobId);
      self.postMessage(
        {
          type: 'complete',
          jobId,
          outputAudio: result.outputAudio,
          rawMixAudio: result.rawMixAudio,
          outputSr: result.outputSr,
          qc: result.qc,
          stageLogs: result.stageLogs,
          snapshots: result.snapshots,
          peaksBefore: result.peaksBefore,
          peaksAfter: result.peaksAfter,
          inputDurationS: result.inputDurationS,
          outputDurationS: result.outputDurationS,
          totalTimeMs: result.totalTimeMs,
        },
        collectTransferables(toTransfer)
      );
    } catch (err) {
      cancelledJobs.delete(jobId);
      if (err === ABORT_SENTINEL) {
        self.postMessage({ type: 'cancelled', jobId });
      } else {
        self.postMessage({
          type: 'error',
          jobId,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return;
  }

  if (type === 'encode') {
    try {
      if (cancelledJobs.has(jobId)) {
        cancelledJobs.delete(jobId);
        self.postMessage({ type: 'cancelled', jobId });
        return;
      }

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
      cancelledJobs.delete(jobId);
      self.postMessage({
        type: 'error',
        jobId,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
});
