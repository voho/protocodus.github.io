// Decoded one-shot effects are ready before the first flight; songs stream.
// Byte counts identify the shipped effect files: a cached or HTTP-cached copy
// of a different size is stale and is fetched again from the network.
export const SAMPLE_BYTES = Object.freeze({
  'laser-small-1': 15167, 'laser-small-2': 18509, 'laser-small-3': 18979, 'laser-small-4': 16241,
  'laser-retro-1': 21251, 'laser-retro-2': 19967, 'laser-retro-3': 24212,
  'laser-heavy-1': 37185, 'laser-heavy-2': 35274, 'laser-heavy-3': 36721,
  'enemy-shot-1': 16421, 'enemy-shot-2': 17594, 'enemy-shot-3': 16867,
  'enemy-shot-heavy-1': 15773, 'enemy-shot-heavy-2': 18549,
  'explosion-1': 35011, 'explosion-2': 39105, 'explosion-3': 34480, 'explosion-4': 34526,
  'explosion-large-1': 33142, 'explosion-large-2': 51007, 'explosion-large-3': 52481,
  'boom-1': 27458, 'boom-2': 18812,
  'debris-1': 48469,
  'impact-1': 19716, 'impact-2': 18298, 'impact-3': 24951,
  'shield-hit-1': 11309, 'shield-hit-2': 12034, 'shield-hit-3': 11585,
  'deflect-1': 13473, 'deflect-2': 12865, 'deflect-3': 12099,
  'shield-break-1': 14860, 'shield-break-2': 15496,
  'glass-break-1': 14598, 'glass-break-2': 14806,
  'weak-break-1': 13952, 'weak-break-2': 15925,
  'shield-up-1': 30342,
  'pickup-1': 18400, 'pickup-2': 19098, 'pickup-3': 18365,
  'purchase-1': 15908, 'purchase-2': 13600,
  'weapon-1': 18106, 'weapon-2': 20213,
  'power-up-1': 23520, 'power-up-2': 26029,
  'drone-1': 18879, 'drone-2': 18869,
  'extra-life-1': 37042,
  'power-down-1': 21344, 'power-down-2': 24258,
  'rescue-1': 22259,
  'bonus-1': 21428, 'bonus-2': 20591,
  'ace-1': 35809,
  'combo-1': 16322, 'combo-2': 16458,
  'alarm-1': 87813,
  'alert-1': 44389,
  'hull-alarm-1': 13295,
  'boss-open-1': 41302,
  'boss-close-1': 41336,
  'notify-1': 13914,
  'challenge-1': 39727,
  'objective-1': 19827,
  'checkpoint-1': 18261,
  'split-1': 17642,
  'dive-1': 19348,
  'tractor-charge-1': 49026,
  'tractor-1': 27615,
  'respawn-1': 16334,
  'beam-charge-1': 60317,
  'beam-1': 47684,
  'graze-1': 9509,
});
// Each cue group plays one of its numbered variants, sfx/<group>-<n>.flac.
export const SAMPLE_GROUPS = {};
for (const key of Object.keys(SAMPLE_BYTES)) (SAMPLE_GROUPS[key.replace(/-\d+$/, '')] ??= []).push(key);
// Songs stream from the server while they play, so music starts within moments
// on any connection and nothing waits for a whole file. The browser's own HTTP
// cache (revalidated on every visit) makes repeat plays cheap and never stale.
export const SONGS = {
  flight: { file: '1.mp3', gain: .245 },
  flight2: { file: '2.mp3', gain: .251 },
  flight3: { file: '3.mp3', gain: .237 },
  boss: { file: '4.mp3', gain: .235 },
  challenge: { file: '5.mp3', gain: .249 }
};
export const songUrl = key => new URL(`./assets/audio/music/${SONGS[key].file}`, import.meta.url).href;
// Bump when the shipped effects change shape; older caches are removed on open
// (including complete songs that earlier versions stored there).
export const AUDIO_CACHE = 'tyran-audio-v6';
// Launch waits at most this long for effects. Downloads still running keep
// going and each effect is used as soon as it is ready.
export const STARTUP_BUDGET = 15000;
// Effects decode at their shipped rate; playback resamples once to the device.
const SAMPLE_RATE = 44100;
const effects = Object.keys(SAMPLE_BYTES).map(key => ({ key, path: `sfx/${key}.flac`, bytes: SAMPLE_BYTES[key] }));
const progress = { ready: false, completed: 0, total: effects.length, loaded: 0, failed: 0 };
// `progress` keeps counting after launch while late downloads settle.
export const audioAssets = { samples: new Map(), ready: false, get progress() { return { ...progress }; } };
const listeners = new Set();
let pending;
const notify = () => {
  for (const callback of listeners) {
    try { callback({ ...progress }); } catch { /* Progress UI cannot interrupt loading. */ }
  }
};

async function load(asset, cache, decoder) {
  const url = new URL(`./assets/audio/${asset.path}`, import.meta.url).href;
  const download = async mode => {
    const fetched = await fetch(url, { cache: mode });
    if (!fetched.ok) throw new Error('Audio asset unavailable');
    return fetched;
  };
  const read = response => response.arrayBuffer();
  const size = body => body.byteLength;
  let response, source = 'cache';
  try { response = await cache?.match(url); } catch { /* Fall through to HTTP cache/network. */ }
  if (!response) { response = await download('force-cache'); source = 'http'; }
  let copy = response.clone(), body = await read(response);
  // A stale copy of a replaced file, from either cache, is replaced from the network.
  if (size(body) !== asset.bytes) { response = await download('reload'); source = 'network'; copy = response.clone(); body = await read(response); }
  if (source !== 'cache' && size(body) === asset.bytes) {
    try { await cache?.put(url, copy); } catch { /* The in-memory copy still works. */ }
  }
  if (!decoder) throw new Error('Offline audio decoder unavailable');
  audioAssets.samples.set(asset.key, await decoder.decodeAudioData(body));
}

export function preloadAudio(onProgress) {
  if (typeof onProgress === 'function') {
    try { onProgress({ ...progress }); } catch { /* Optional progress UI. */ }
    if (!progress.ready) listeners.add(onProgress);
  }
  if (pending) return pending;
  pending = (async () => {
    // One budget covers the whole startup wait, including storage and decode.
    let timer;
    const startup = new Promise(resolve => { timer = setTimeout(resolve, STARTUP_BUDGET); });
    const loading = (async () => {
      let decoder, cache;
      try {
        const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
        decoder = new OfflineContext(1, 1, SAMPLE_RATE);
      } catch { /* Effects use the synthesizer if offline decoding is unavailable. */ }
      try {
        cache = await globalThis.caches?.open(AUDIO_CACHE);
        // Older caches hold replaced effects, and complete songs that now stream.
        for (const name of await globalThis.caches?.keys() || []) if (name.startsWith('tyran-audio-') && name !== AUDIO_CACHE) globalThis.caches.delete(name).catch(() => {});
      } catch { /* Storage is optional. */ }
      const run = (queue, workers) => Promise.all(Array.from({ length: workers }, async () => {
        while (queue.length) {
          const asset = queue.shift();
          try { await load(asset, cache, decoder); progress.loaded++; }
          catch { progress.failed++; /* A missing effect uses the synthesizer. */ }
          finally { progress.completed++; notify(); }
        }
      }));
      await run([...effects], 4);
    })();
    await Promise.race([loading, startup]);
    clearTimeout(timer);
    audioAssets.ready = progress.ready = true;
    notify(); listeners.clear();
    return { ...progress };
  })();
  return pending;
}
