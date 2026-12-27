// Spectrogram prints: time runs across, pitch runs up, and a louder sound is denser and
// moves from the first ink to the second. Hum shows as
// lines along the bottom, noise as a haze and echo as smears, none of which a waveform shows.
import { rfft } from './dsp/core.js';

const NFFT = 1024;
const ROWS = 72;
const LOW_HZ = 40;
const HIGH_HZ = 12000;
const RANGE_DB = 58;
const PAPER = '#fafbf8'; // --sheet in style.css

const WINDOW = Float64Array.from({ length: NFFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / NFFT));

// Optional waveform view for the two full-length recordings.
// Combine RMS with peak so a single click doesn't dominate a whole column. Scale to the 99th
// percentile per recording to keep quiet microphones legible. This never changes the audio.
export function waveform(audio, cols = 800) {
  const envelope = new Float32Array(cols);
  const step = audio.length / cols;
  for (let x = 0; x < cols; x++) {
    const from = Math.floor(x * step);
    const to = Math.max(from + 1, Math.floor((x + 1) * step));
    let peak = 0;
    let energy = 0;
    for (let i = from; i < to; i++) {
      const sample = audio[i] || 0;
      peak = Math.max(peak, Math.abs(sample));
      energy += sample * sample;
    }
    envelope[x] = 0.28 * peak + 0.72 * Math.sqrt(energy / (to - from));
  }
  const sorted = envelope.slice().sort();
  const reference = sorted[Math.floor(0.99 * cols)] || sorted[cols - 1] || 1;
  return { peaks: Array.from(envelope, v => Math.round(255 * Math.min(1, (v / reference) ** 0.75))) };
}

function drawWave(ctx, peaks, width, height, ratio, [quiet, loud]) {
  const step = height > 36 * ratio ? 4 : 3;
  const bars = Math.max(1, Math.floor(width / (step * ratio)));
  const stride = width / bars;
  // The dense ink is in the middle, so that quiet passages stay visible.
  const ink = ctx.createLinearGradient(0, 0, 0, height);
  ink.addColorStop(0, `rgb(${quiet})`);
  ink.addColorStop(0.35, `rgb(${loud})`);
  ink.addColorStop(0.65, `rgb(${loud})`);
  ink.addColorStop(1, `rgb(${quiet})`);
  ctx.strokeStyle = ink;
  ctx.lineWidth = Math.max(1, stride * 0.62);
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < bars; i++) {
    const x = (i + 0.5) * stride;
    let peak = 0;
    const to = Math.ceil((i + 1) * peaks.length / bars);
    for (let j = Math.floor(i * peaks.length / bars); j < to; j++) peak = Math.max(peak, peaks[j]);
    const amplitude = Math.max(0.1, (height - ctx.lineWidth) * 0.46 * peak / 255);
    ctx.moveTo(x, height / 2 - amplitude);
    ctx.lineTo(x, height / 2 + amplitude);
  }
  ctx.stroke();
}

/** Ink density (0..255), row 0 at the top, `cols` wide. */
export function analyse(audio, sr, cols = 640) {
  const scale = audio instanceof Int16Array ? 1 / 32767 : 1;
  const levels = new Float32Array(cols * ROWS);
  const edges = Array.from({ length: ROWS + 1 }, (_, r) => {
    const hz = LOW_HZ * (HIGH_HZ / LOW_HZ) ** (r / ROWS);
    return (hz * NFFT) / sr;
  });
  const frame = new Float64Array(NFFT);
  const step = audio.length / cols;
  for (let c = 0; c < cols; c++) {
    // Two looks per column, so that a short sound between them is less likely to be missed.
    for (const part of [0.25, 0.75]) {
      const start = Math.round((c + part) * step - NFFT / 2);
      for (let i = 0; i < NFFT; i++) frame[i] = (audio[start + i] || 0) * scale * WINDOW[i];
      const { re, im } = rfft(frame);
      for (let r = 0; r < ROWS; r++) {
        const from = Math.floor(edges[r]);
        const to = Math.max(from + 1, Math.floor(edges[r + 1]));
        let peak = 0;
        for (let k = from; k < to && k < re.length; k++) peak = Math.max(peak, re[k] * re[k] + im[k] * im[k]);
        const idx = (ROWS - 1 - r) * cols + c;
        levels[idx] = Math.max(levels[idx], peak);
      }
    }
  }
  const db = levels.map((v) => 10 * Math.log10(v + 1e-12));
  const sorted = Float32Array.from(db).sort();
  const loudest = Math.max(sorted[Math.floor(sorted.length * 0.995)], -30);
  const ink = new Uint8ClampedArray(db.length);
  for (let i = 0; i < db.length; i++) {
    const v = Math.max(0, Math.min(1, 1 + (db[i] - loudest) / RANGE_DB));
    ink[i] = 255 * v ** 1.5;
  }
  return { ink, cols, rows: ROWS };
}

/** Draws the print in the given inks, on rounded paper. In full it is `fraction` of the canvas wide.
 * `pieces` says which stretches of it to show and where, in the same unit. */
export function drawPrint(canvas, { peaks, ink, cols, rows }, inks, fraction = 1, pieces = [{ from: 0, to: fraction, at: 0 }]) {
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(canvas.clientWidth * ratio);
  canvas.height = Math.round(canvas.clientHeight * ratio);
  if (!canvas.width || !canvas.height) return;
  const ctx = canvas.getContext('2d');
  const full = canvas.width * fraction;
  const radius = Math.min(10 * ratio, canvas.height * 0.2);
  const draw = (paint) => {
    for (const { from, to, at } of pieces) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(at * canvas.width, 0, (to - from) * canvas.width, canvas.height, radius);
      ctx.clip();
      ctx.fillStyle = PAPER;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.translate((at - from) * canvas.width, 0);
      paint();
      ctx.restore();
    }
  };
  if (peaks) return draw(() => drawWave(ctx, peaks, full, canvas.height, ratio, inks));
  const sheet = document.createElement('canvas');
  sheet.width = cols;
  sheet.height = rows;
  const sheetCtx = sheet.getContext('2d');
  const image = sheetCtx.createImageData(cols, rows);
  const [quiet, loud] = inks;
  for (let i = 0; i < ink.length; i++) {
    const level = ink[i] / 255;
    for (let c = 0; c < 3; c++) image.data[i * 4 + c] = quiet[c] + (loud[c] - quiet[c]) * level;
    image.data[i * 4 + 3] = 255 * Math.sqrt(level); // covers more than the ink, so that quiet sound keeps its color
  }
  sheetCtx.putImageData(image, 0, 0);

  ctx.imageSmoothingQuality = 'high';
  draw(() => ctx.drawImage(sheet, 0, 0, full, canvas.height));
}
