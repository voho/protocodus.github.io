// @ts-check
// Strict YouTube URL validator and fixed-template yt-dlp command builder.
// Kept outside generated files.js so scripts/stemmer-model.mjs never overwrites it.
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
  return `yt-dlp -x --audio-format wav -- "https://www.youtube.com/watch?v=${id}"`;
}
