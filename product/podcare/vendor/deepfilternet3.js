/**
 * Zero-build ES module wrapper for local DeepFilterNet3 WebAssembly inference
 * (`./df_bg.wasm` + `./DeepFilterNet3_onnx.tar.gz`, MIT / Apache-2.0).
 *
 * Runs 100% locally in browser Web Workers (with Cache API persistence for
 * instant offline reloads) and in Node.js (via fs/promises).
 */

const MODEL_CACHE_NAME = 'podcare-models-v1';
const DFN3_SAMPLE_RATE = 48000;
const DFN3_DELAY_SAMPLES = 1440; // Exact lag: 3 frames (nfft=960, hop=480, conv_lookahead=2)
const DFN3_PROGRESS_INTERVAL = 16;

let cachedAssetsPromise = null;

async function fetchWithCache(url) {
  if (url.protocol === 'file:' && typeof process !== 'undefined' && process.versions?.node) {
    const { readFile } = await import('node:fs/promises');
    const buf = await readFile(url);
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice();
  }

  const href = url.href;
  let cache = null;
  if (typeof caches !== 'undefined' && caches && typeof caches.open === 'function') {
    try {
      cache = await caches.open(MODEL_CACHE_NAME);
      const hit = await cache.match(href);
      if (hit && hit.ok) {
        return new Uint8Array(await hit.arrayBuffer());
      }
    } catch {
      cache = null;
    }
  }

  const res = await fetch(href);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url.pathname.split('/').pop()} (HTTP ${res.status})`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());

  if (cache) {
    try {
      await cache.put(
        href,
        new Response(bytes, {
          status: 200,
          headers: {
            'Content-Type': href.endsWith('.wasm') ? 'application/wasm' : 'application/gzip',
          },
        })
      );
    } catch {
      // Cache quota or opaque mode — safe to ignore, memory cache still holds assets.
    }
  }

  return bytes;
}

async function loadDfn3Assets(onStatus) {
  if (cachedAssetsPromise) return cachedAssetsPromise;

  cachedAssetsPromise = (async () => {
    onStatus?.('Loading DeepFilterNet3 neural model…');
    const wasmUrl = new URL('./df_bg.wasm', import.meta.url);
    const modelUrl = new URL('./DeepFilterNet3_onnx.tar.gz', import.meta.url);
    const [wasmBytes, modelBytes] = await Promise.all([
      fetchWithCache(wasmUrl),
      fetchWithCache(modelUrl),
    ]);
    onStatus?.('Compiling DeepFilterNet3 WebAssembly runtime…');
    const wasmModule = await WebAssembly.compile(wasmBytes);
    return { wasmModule, modelBytes };
  })().catch((err) => {
    cachedAssetsPromise = null;
    throw err;
  });

  return cachedAssetsPromise;
}

function createDfn3Instance(wasmModule) {
  let wasm = null;
  const textDecoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });
  const getU8 = () => new Uint8Array(wasm.memory.buffer);
  const getF32 = () => new Float32Array(wasm.memory.buffer);

  const imports = {
    './df_bg.js': {
      __wbg___wbindgen_throw_6b64449b9b9ed33c(ptr, len) {
        const start = ptr >>> 0;
        throw new Error(textDecoder.decode(getU8().subarray(start, start + len)));
      },
      __wbg_getRandomValues_cc7f052a444bb2ce(ptr, len) {
        const start = ptr >>> 0;
        const target = getU8().subarray(start, start + len);
        if (typeof globalThis.crypto?.getRandomValues === 'function') {
          globalThis.crypto.getRandomValues(target);
        } else {
          for (let i = 0; i < target.length; i++) {
            target[i] = Math.floor(Math.random() * 256);
          }
        }
      },
      __wbg_new_from_slice_b6858b485924da4e(ptr, len) {
        const start = (ptr >>> 0) / 4;
        return new Float32Array(getF32().subarray(start, start + len));
      },
      __wbindgen_init_externref_table() {
        const table = wasm.__wbindgen_externrefs;
        const offset = table.grow(4);
        table.set(0, undefined);
        table.set(offset + 0, undefined);
        table.set(offset + 1, null);
        table.set(offset + 2, true);
        table.set(offset + 3, false);
      },
    },
  };

  return WebAssembly.instantiate(wasmModule, imports).then((instance) => {
    wasm = instance.exports;
    if (typeof wasm.__wbindgen_start === 'function') {
      wasm.__wbindgen_start();
    }
    return { wasm, getU8, getF32 };
  });
}

/**
 * Denoise a mono 48 kHz Float32Array with DeepFilterNet3 (Rust libDF WASM).
 * The output is aligned with the input to the sample (the network's 1440-sample
 * latency is removed) and has the same length.
 *
 * @param {Float32Array} audio
 * @param {object} [opts]
 * @param {number} [opts.sr=48000]
 * @param {number} [opts.attenLimDb=48] Most reduction: libDF mixes the input back in to hold this limit.
 * @param {number} [opts.gain=1] Level the network hears: the input is scaled by it and the output scaled back.
 * @param {(frac: number) => void} [opts.onProgress]
 * @param {(text: string) => void} [opts.onStatus]
 * @param {() => void} [opts.checkAbort]
 * @returns {Promise<Float32Array>}
 */
export async function denoiseDeepFilterNet3(
  audio,
  { sr = DFN3_SAMPLE_RATE, attenLimDb = 48, gain = 1, onProgress, onStatus, checkAbort } = {}
) {
  const input = audio instanceof Float32Array ? audio : Float32Array.from(audio || []);
  const n = input.length;
  if (n === 0) return new Float32Array(0);

  if (sr !== DFN3_SAMPLE_RATE) {
    throw new Error(`DeepFilterNet3 requires 48000 Hz audio (got ${sr} Hz)`);
  }
  if (!(attenLimDb > 0)) {
    onProgress?.(1);
    return input.slice();
  }

  checkAbort?.();
  const { wasmModule, modelBytes } = await loadDfn3Assets(onStatus);
  checkAbort?.();

  // Instantiate fresh WASM module per track so GRU/STFT state starts clean
  // and the entire WASM heap is released when the call returns.
  onStatus?.('Initializing DeepFilterNet3 neural denoiser…');
  const { wasm, getU8, getF32 } = await createDfn3Instance(wasmModule);

  const modelPtr = wasm.__wbindgen_malloc_command_export(modelBytes.length, 1) >>> 0;
  getU8().set(modelBytes, modelPtr);
  const state = wasm.df_create(modelPtr, modelBytes.length, attenLimDb) >>> 0;
  if (!state) {
    throw new Error('DeepFilterNet3 df_create() returned null state');
  }

  const frameLen = wasm.df_get_frame_length(state) >>> 0;
  if (!frameLen) {
    throw new Error('DeepFilterNet3 returned invalid frame length');
  }

  const delaySamples = frameLen === 480 ? DFN3_DELAY_SAMPLES : frameLen * 3;
  // Silence is fed after the end until the delayed tail has come out.
  const totalFrames = Math.ceil((n + delaySamples) / frameLen);
  const out = new Float32Array(n);
  const invGain = 1 / gain;

  onStatus?.('');
  onProgress?.(0);

  for (let f = 0; f < totalFrames; f++) {
    if (f % DFN3_PROGRESS_INTERVAL === 0) {
      checkAbort?.();
      onProgress?.(f / totalFrames);
    }
    const off = f * frameLen;
    // libDF takes ownership of the frame and frees it.
    const fPtr = wasm.__wbindgen_malloc_command_export(frameLen * 4, 4) >>> 0;
    const frame = getF32().subarray(fPtr / 4, fPtr / 4 + frameLen);
    const have = Math.max(0, Math.min(frameLen, n - off));
    for (let i = 0; i < have; i++) frame[i] = input[off + i] * gain;
    frame.fill(0, have);
    const outFrame = wasm.df_process_frame(state, fPtr, frameLen);
    const first = Math.max(0, delaySamples - off);
    const last = Math.min(frameLen, n + delaySamples - off);
    for (let i = first; i < last; i++) {
      const sample = outFrame[i] * invGain;
      if (!Number.isFinite(sample)) {
        throw new Error('DeepFilterNet3 produced non-finite output sample');
      }
      out[off - delaySamples + i] = sample;
    }
  }

  onProgress?.(1);
  return out;
}
