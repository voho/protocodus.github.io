// Makes the before and after at the top of the Podcare page by running the sample recording
// (scripts/podcare-sample.py) through Podcare itself. Run it again after changing either.
// Pauses are kept, so that the two versions stay in step.
//
// Usage: node scripts/podcare-demo.mjs   (needs ffmpeg)
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runPipeline } from '../product/podcare/dsp/pipeline.js';
import { encodeMp3 } from '../product/podcare/dsp/master-codec.js';
import { analyse } from '../product/podcare/print.js';
import { FACTORY_PRESETS } from '../product/podcare/presets.js';

const dir = fileURLToPath(new URL('../product/podcare/sample/', import.meta.url));

function read(name) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', `${dir}${name}.flac`, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
  return { name, sr: 48000, audio: new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)) };
}

const result = await runPipeline({
  tracks: [read('host-mic'), read('guest-mic')],
  config: { ...FACTORY_PRESETS[0].config, tighten: false },
});

for (const [name, audio] of [['before', result.rawMixAudio], ['after', result.outputAudio]]) {
  writeFileSync(`${dir}${name}.mp3`, await encodeMp3(audio, result.outputSr, 160));
  const { ink, cols, rows } = analyse(audio, result.outputSr);
  execFileSync(
    'ffmpeg',
    ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${cols}x${rows}`, '-i', '-', '-frames:v', '1', `${dir}${name}.png`],
    { input: Buffer.from(ink) },
  );
}
