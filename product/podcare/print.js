// Spectrogram prints: time runs across, pitch runs up, and a louder sound is denser and
// moves from the first ink to the second. Hum shows as
// lines along the bottom, noise as a haze and echo as smears, none of which a waveform shows.
import { transformComplex } from './dsp/core.js';

const NFFT = 1024;
const N_BINS = (NFFT >>> 1) + 1;
const ROWS = 72;
const LOW_HZ = 40;
const HIGH_HZ = 12000;
const RANGE_DB = 58;
const PAPER = '#fafbf8'; // --sheet in style.css

const WINDOW = Float64Array.from({ length: NFFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / NFFT));

/** Ink density (0..255), row 0 at the top, `cols` wide. */
export function analyse(audio, sr, cols = 640, sampleScale) {
  const scale = Number.isFinite(sampleScale) && sampleScale > 0
    ? sampleScale
    : (audio instanceof Int16Array ? 1 / 32767 : 1);
  const len = audio.length;
  const levels = new Float32Array(cols * ROWS);
  const edgeFrom = new Int32Array(ROWS);
  const edgeTo = new Int32Array(ROWS);
  let prevEdge = (LOW_HZ * NFFT) / sr;
  for (let r = 0; r < ROWS; r++) {
    const nextEdge = (LOW_HZ * (HIGH_HZ / LOW_HZ) ** ((r + 1) / ROWS) * NFFT) / sr;
    const from = Math.floor(prevEdge);
    edgeFrom[r] = from;
    edgeTo[r] = Math.min(N_BINS, Math.max(from + 1, Math.floor(nextEdge)));
    prevEdge = nextEdge;
  }
  const re = new Float64Array(NFFT);
  const im = new Float64Array(NFFT);
  const power = new Float64Array(N_BINS);
  const step = len / cols;
  for (let c = 0; c < cols; c++) {
    // Two looks per column, so that a short sound between them is less likely to be missed.
    for (const part of [0.25, 0.75]) {
      const start = Math.round((c + part) * step - NFFT / 2);
      const iLo = Math.max(0, -start);
      const iHi = Math.min(NFFT, len - start);
      if (iLo > 0) re.fill(0, 0, iLo);
      for (let i = iLo; i < iHi; i++) re[i] = (audio[start + i] || 0) * scale * WINDOW[i];
      if (iHi < NFFT) re.fill(0, Math.max(0, iHi), NFFT);
      im.fill(0);
      transformComplex(re, im);
      for (let k = 0; k < N_BINS; k++) power[k] = re[k] * re[k] + im[k] * im[k];
      for (let r = 0; r < ROWS; r++) {
        const from = edgeFrom[r];
        const to = edgeTo[r];
        let peak = 0;
        for (let k = from; k < to; k++) {
          const p = power[k];
          if (p > peak) peak = p;
        }
        const idx = (ROWS - 1 - r) * cols + c;
        if (peak > levels[idx]) levels[idx] = peak;
      }
    }
  }
  for (let i = 0; i < levels.length; i++) levels[i] = 10 * Math.log10(levels[i] + 1e-12);
  const sorted = Float32Array.from(levels).sort();
  const loudest = Math.max(sorted[Math.floor(sorted.length * 0.995)], -30);
  const ink = new Uint8ClampedArray(levels.length);
  for (let i = 0; i < levels.length; i++) {
    const v = Math.max(0, Math.min(1, 1 + (levels[i] - loudest) / RANGE_DB));
    ink[i] = 255 * v ** 1.5;
  }
  return { ink, cols, rows: ROWS };
}

/** Draws the print in the given inks, on rounded paper. In full it is `fraction` of the canvas wide.
 * `pieces` says which stretches of it to show and where, in the same unit. */
export function drawPrint(canvas, { ink, cols, rows }, inks, fraction = 1, pieces = [{ from: 0, to: fraction, at: 0 }]) {
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  const nextW = Math.round(canvas.clientWidth * ratio);
  const nextH = Math.round(canvas.clientHeight * ratio);
  if (!nextW || !nextH) return;
  const ctx = canvas.getContext('2d');
  if (canvas.width !== nextW || canvas.height !== nextH) {
    canvas.width = nextW;
    canvas.height = nextH;
  } else {
    ctx.clearRect(0, 0, nextW, nextH);
  }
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
