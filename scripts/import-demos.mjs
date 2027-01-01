// Encodes the recordings product/DEMOS.json lists and records what the pages need of them.
//
//   node scripts/import-demos.mjs [product ...]
//
// A track's `source` is a WAV in a checkout beside this one (dsp-product-lib or
// reason-rack-extensions); a track without one names an MP3 already in the page's audio/.
// Each WAV becomes a 256 kb/s MP3 turned up or down by one gain, towards -18 LUFS with the
// peak at most -1 dBFS, so that no clip on a page is much quieter than the next. The
// script fills in `file`, `seconds`, `peaks` (the waveform drawn on the page), `gain_db`
// and the checksums. A track whose recording has not changed is left alone.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = new URL('../', import.meta.url);
const list = new URL('product/DEMOS.json', root);
const BARS = 120, TARGET_LUFS = -18, MAX_PEAK_DB = -1;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const ffmpeg = (...args) => run('ffmpeg', ['-hide_banner', '-nostats', ...args], { encoding: 'buffer', maxBuffer: 1 << 28 });

async function gain(path) {
  const { stderr } = await ffmpeg('-i', path, '-af', 'ebur128=peak=sample', '-f', 'null', '-');
  const summary = stderr.toString().split('Summary:')[1];
  const loudness = Number(summary.match(/I:\s+(-?[\d.]+) LUFS/)[1]), peak = Number(summary.match(/Peak:\s+(-?[\d.]+) dBFS/)[1]);
  return Math.round(Math.min(TARGET_LUFS - loudness, MAX_PEAK_DB - peak) * 10) / 10;
}

// One base-36 digit per bar: the loudest sample in it, on a scale that keeps quiet parts visible.
async function waveform(path) {
  const { stdout } = await ffmpeg('-i', path, '-ac', '1', '-ar', '12000', '-f', 'f32le', '-');
  const samples = new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + (stdout.length & ~3)));
  const bars = Array.from({ length: BARS }, (_, bar) => {
    let peak = 0;
    for (let i = Math.floor(bar * samples.length / BARS); i < Math.floor((bar + 1) * samples.length / BARS); i++) peak = Math.max(peak, Math.abs(samples[i]));
    return peak;
  });
  const loudest = Math.max(...bars);
  return { seconds: Math.round(samples.length / 1200) / 10, peaks: bars.map(bar => Math.round(35 * (bar / loudest) ** 0.7).toString(36)).join('') };
}

async function importTrack(product, track) {
  const folder = new URL(`product/${product}/audio/`, root);
  if (!track.source) {
    const path = new URL(track.file, folder);
    const checksum = sha(await readFile(path));
    if (checksum !== track.sha256) Object.assign(track, await waveform(path.pathname), { sha256: checksum });
    return;
  }
  const source = new URL(`../${track.source}`, root);
  const original = sha(await readFile(source));
  track.file = track.source.split('/audio/')[1].replaceAll('/', '-').replace(/\.wav$/, '.mp3');
  const target = new URL(track.file, folder);
  const current = await readFile(target).then(sha, () => null);
  if (original === track.source_sha256 && current === track.sha256) return;
  await mkdir(folder, { recursive: true });
  const gain_db = await gain(source.pathname);
  await ffmpeg('-y', '-i', source.pathname, '-af', `volume=${gain_db}dB`, '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', '256k', target.pathname);
  Object.assign(track, await waveform(target.pathname), { gain_db, source_sha256: original, sha256: sha(await readFile(target)) });
  console.log(`${product}/audio/${track.file}: ${track.seconds} s, ${gain_db} dB`);
}

const demos = JSON.parse(await readFile(list, 'utf8'));
const queue = (process.argv.length > 2 ? process.argv.slice(2) : Object.keys(demos)).flatMap(product => {
  if (!demos[product]) throw new Error(`${product}: not in product/DEMOS.json`);
  return demos[product].tracks.map(track => [product, track]);
});
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let next; (next = queue.shift());) await importTrack(...next);
}));
await writeFile(list, `${JSON.stringify(demos, null, 2)}\n`);
console.log(`Demo import passed: ${Object.values(demos).reduce((total, entry) => total + entry.tracks.length, 0)} recordings.`);
