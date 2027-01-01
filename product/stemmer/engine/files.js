// Written by scripts/stemmer-model.mjs.
export const PART = 20971520;
export const SEP_STAGES = ["spec_enc","core_pre","core_l0","core_l1","core_l2","core_l34","core_l5","core_l6","core_l7","core_post","spec_dec"];
export const FILES = {
  encoder: { path: 'model/v2/encoder.onnx', size: 161050 },
  encoderWide: { path: 'model/v2/encoder.fp32.onnx', size: 211652 },
  encoderWeights: { path: 'model/v2/encoder.data.z', parts: 9, size: 168450220, rawSize: 210631296, encoding: 'deflate-raw' },
  spec_enc: { path: 'model/v2/spec_enc.onnx', size: 4721 },
  spec_encWide: { path: 'model/v2/spec_enc.fp32.onnx', size: 6369 },
  core_pre: { path: 'model/v2/core_pre.onnx', size: 1027 },
  core_preWide: { path: 'model/v2/core_pre.fp32.onnx', size: 1343 },
  core_l0: { path: 'model/v2/core_l0.onnx', size: 37423 },
  core_l0Wide: { path: 'model/v2/core_l0.fp32.onnx', size: 42478 },
  core_l1: { path: 'model/v2/core_l1.onnx', size: 38969 },
  core_l1Wide: { path: 'model/v2/core_l1.fp32.onnx', size: 44544 },
  core_l2: { path: 'model/v2/core_l2.onnx', size: 14722 },
  core_l2Wide: { path: 'model/v2/core_l2.fp32.onnx', size: 19812 },
  core_l34: { path: 'model/v2/core_l34.onnx', size: 28827 },
  core_l34Wide: { path: 'model/v2/core_l34.fp32.onnx', size: 38439 },
  core_l5: { path: 'model/v2/core_l5.onnx', size: 14701 },
  core_l5Wide: { path: 'model/v2/core_l5.fp32.onnx', size: 19508 },
  core_l6: { path: 'model/v2/core_l6.onnx', size: 39405 },
  core_l6Wide: { path: 'model/v2/core_l6.fp32.onnx', size: 44697 },
  core_l7: { path: 'model/v2/core_l7.onnx', size: 37459 },
  core_l7Wide: { path: 'model/v2/core_l7.fp32.onnx', size: 42514 },
  core_post: { path: 'model/v2/core_post.onnx', size: 608 },
  core_postWide: { path: 'model/v2/core_post.fp32.onnx', size: 811 },
  spec_dec: { path: 'model/v2/spec_dec.onnx', size: 4420 },
  spec_decWide: { path: 'model/v2/spec_dec.fp32.onnx', size: 5967 },
  separatorWeights: { path: 'model/v2/separator.data.z', parts: 2, size: 36145947, rawSize: 39817568, encoding: 'deflate-raw' },
  runtime: { path: 'vendor/ort-jspi.wasm.gz', size: 4405492 },
  runtimeFallback: { path: 'vendor/ort-asyncify.wasm.gz', size: 7101248 },
};

/** Bytes a first visit loads on JSPI-capable browsers. Wide (fp32) graphs differ by a few kB. */
export const DOWNLOAD = ["runtime","encoder","encoderWeights","spec_enc","core_pre","core_l0","core_l1","core_l2","core_l34","core_l5","core_l6","core_l7","core_post","spec_dec","separatorWeights"]
  .reduce((sum, name) => sum + FILES[name].size, 0);

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);
const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_NO_SCHEME_RE = /^(?:(?:www|m|music)\.)?youtube\.com\/|^youtu\.be\//i;

/** Extracts a strictly validated 11-character YouTube video ID, or null for any invalid/disallowed input. */
export function extractYouTubeId(input) {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 2048 || /[\s\u0000-\u001f\u007f'"`$\\;|<>(){}[\]]/.test(trimmed)) return null;
  const raw = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : YOUTUBE_NO_SCHEME_RE.test(trimmed)
      ? `https://${trimmed}`
      : trimmed;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) return null;

  let candidate = '';
  if (host === 'youtu.be') {
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length !== 1) return null;
    candidate = parts[0];
  } else {
    const parts = url.pathname.split('/').filter(Boolean);
    if (url.pathname === '/watch') {
      const vAll = url.searchParams.getAll('v');
      if (vAll.length !== 1) return null;
      candidate = vAll[0];
    } else if (parts.length === 2 && ['shorts', 'embed', 'live'].includes(parts[0])) {
      candidate = parts[1];
    } else {
      return null;
    }
  }
  return YOUTUBE_ID_RE.test(candidate) ? candidate : null;
}

/** Builds a safe, fixed-template yt-dlp command for a validated YouTube URL, or null. */
export function buildYtDlpCommand(input) {
  const id = extractYouTubeId(input);
  if (!id) return null;
  return `yt-dlp -x --audio-format wav -- 'https://www.youtube.com/watch?v=${id}'`;
}
