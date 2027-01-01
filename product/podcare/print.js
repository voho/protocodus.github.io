// @ts-check
// Spectrogram prints: time runs across, pitch runs up, and a louder sound is denser and
// moves from the first ink to the second. Hum shows as
// lines along the bottom, noise as a haze and echo as smears, none of which a waveform shows.
const NFFT = 1024;
const HALF = NFFT >>> 1;
const N_BINS = HALF + 1;
const ROWS = 72;
const LOW_HZ = 40;
const HIGH_HZ = 12000;
const RANGE_DB = 58;
const PAPER = '#fafbf8'; // --sheet in style.css

const WINDOW = Float64Array.from({ length: NFFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / NFFT));

// Precomputed packed N/2=512 complex FFT tables for zero-alloc real 1024-pt transforms (~2x faster).
const BITREV = new Uint16Array(HALF);
for (let i = 0; i < HALF; i++) {
  let x = i, r = 0;
  for (let bit = 1; bit < HALF; bit <<= 1) {
    r = (r << 1) | (x & 1);
    x >>>= 1;
  }
  BITREV[i] = r;
}
const TW_R = new Float64Array(HALF);
const TW_I = new Float64Array(HALF);
for (let i = 0; i < HALF; i++) {
  const a = (-2 * Math.PI * i) / HALF;
  TW_R[i] = Math.cos(a);
  TW_I[i] = Math.sin(a);
}
const UNPACK_R = new Float64Array((HALF >>> 1) + 1);
const UNPACK_I = new Float64Array((HALF >>> 1) + 1);
for (let k = 0; k <= (HALF >>> 1); k++) {
  const a = (-Math.PI * k) / HALF;
  UNPACK_R[k] = Math.cos(a);
  UNPACK_I[k] = Math.sin(a);
}
const scratchFrame = new Float64Array(NFFT);
const scratchRe = new Float64Array(HALF);
const scratchIm = new Float64Array(HALF);
const scratchPower = new Float64Array(N_BINS);

function rfft1024Power(frame, power) {
  for (let i = 0; i < HALF; i++) {
    const j = BITREV[i];
    scratchRe[j] = frame[2 * i];
    scratchIm[j] = frame[2 * i + 1];
  }
  for (let i = 0; i < HALF; i += 2) {
    const r0 = scratchRe[i], i0 = scratchIm[i], r1 = scratchRe[i + 1], i1 = scratchIm[i + 1];
    scratchRe[i] = r0 + r1; scratchIm[i] = i0 + i1;
    scratchRe[i + 1] = r0 - r1; scratchIm[i + 1] = i0 - i1;
  }
  for (let size = 4; size <= HALF; size <<= 1) {
    const half = size >>> 1;
    const step = HALF / size;
    for (let start = 0; start < HALF; start += size) {
      for (let k = 0; k < half; k++) {
        const ti = k * step;
        const wr = TW_R[ti], wi = TW_I[ti];
        const i0 = start + k, i1 = i0 + half;
        const tr = wr * scratchRe[i1] - wi * scratchIm[i1];
        const tm = wr * scratchIm[i1] + wi * scratchRe[i1];
        scratchRe[i1] = scratchRe[i0] - tr; scratchIm[i1] = scratchIm[i0] - tm;
        scratchRe[i0] += tr; scratchIm[i0] += tm;
      }
    }
  }
  const x0 = scratchRe[0] + scratchIm[0];
  const xN = scratchRe[0] - scratchIm[0];
  power[0] = x0 * x0;
  power[HALF] = xN * xN;
  const q = HALF >>> 1;
  for (let k = 1; k < q; k++) {
    const j = HALF - k;
    const er = 0.5 * (scratchRe[k] + scratchRe[j]);
    const ei = 0.5 * (scratchIm[k] - scratchIm[j]);
    const or = 0.5 * (scratchIm[k] + scratchIm[j]);
    const oi = 0.5 * (scratchRe[j] - scratchRe[k]);
    const wr = UNPACK_R[k], wi = UNPACK_I[k];
    const tr = wr * or - wi * oi;
    const ti = wr * oi + wi * or;
    const rk = er + tr, ik = ei + ti;
    const rj = er - tr, ij = ei - ti;
    power[k] = rk * rk + ik * ik;
    power[j] = rj * rj + ij * ij;
  }
  power[q] = scratchRe[q] * scratchRe[q] + scratchIm[q] * scratchIm[q];
}

// O(N) in-place Hoare quickselect for exact 99.5th percentile without sorting all 46k pixels.
function nthElement(arr, k) {
  let lo = 0, hi = arr.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    // Median-of-three pivot
    const a = arr[lo], b = arr[mid], c = arr[hi];
    const pivot = (a < b ? (b < c ? b : a < c ? c : a) : (a < c ? a : b < c ? c : b));
    let i = lo, j = hi;
    while (i <= j) {
      while (arr[i] < pivot) i++;
      while (arr[j] > pivot) j--;
      if (i <= j) {
        const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
        i++; j--;
      }
    }
    if (j < k) lo = i;
    if (k < i) hi = j;
  }
  return arr[k];
}

/** Ink density (0..255), row 0 at the top, `cols` wide. */
export function analyse(audio, sr, cols = 640, sampleScale) {
  const safeCols = Math.max(0, cols | 0);
  if (!safeCols || !Number.isFinite(sr) || sr <= 0) {
    return { ink: new Uint8ClampedArray(safeCols * ROWS), cols: safeCols, rows: ROWS };
  }
  const scale = Number.isFinite(sampleScale) && sampleScale > 0
    ? sampleScale
    : (audio instanceof Int16Array ? 1 / 32767 : 1);
  const len = audio.length;
  const levels = new Float32Array(safeCols * ROWS);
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
  const step = len / safeCols;
  for (let c = 0; c < safeCols; c++) {
    // Two looks per column, so that a short sound between them is less likely to be missed.
    for (const part of [0.25, 0.75]) {
      const start = Math.round((c + part) * step - NFFT / 2);
      const iLo = Math.max(0, -start);
      const iHi = Math.min(NFFT, len - start);
      if (iLo > 0) scratchFrame.fill(0, 0, iLo);
      for (let i = iLo; i < iHi; i++) {
        const s = audio[start + i];
        scratchFrame[i] = Number.isFinite(s) ? s * scale * WINDOW[i] : 0;
      }
      if (iHi < NFFT) scratchFrame.fill(0, Math.max(0, iHi), NFFT);
      rfft1024Power(scratchFrame, scratchPower);
      for (let r = 0; r < ROWS; r++) {
        const from = edgeFrom[r];
        const to = edgeTo[r];
        let peak = 0;
        for (let k = from; k < to; k++) {
          const p = scratchPower[k];
          if (p > peak) peak = p;
        }
        const idx = (ROWS - 1 - r) * safeCols + c;
        if (peak > levels[idx]) levels[idx] = peak;
      }
    }
  }
  // Percentile on monotonic linear power avoids 46k log10 calls for silent pixels.
  const copy = Float32Array.from(levels);
  const p995Lin = nthElement(copy, Math.floor(copy.length * 0.995));
  const loudest = Math.max(10 * Math.log10(p995Lin + 1e-12), -30);
  const floorDb = loudest - RANGE_DB;
  const floorLin = Math.max(0, 10 ** (floorDb / 10) - 1e-12);
  const ink = new Uint8ClampedArray(levels.length);
  for (let i = 0; i < levels.length; i++) {
    const pwr = levels[i];
    if (pwr <= floorLin) continue;
    const db = 10 * Math.log10(pwr + 1e-12);
    const v = Math.max(0, Math.min(1, 1 + (db - loudest) / RANGE_DB));
    ink[i] = 255 * v ** 1.5;
  }
  return { ink, cols: safeCols, rows: ROWS };
}

let cachedSheet = null;
let cachedSheetCtx = null;
let cachedImage = null;

function getSheet(cols, rows) {
  if (!cachedSheet) {
    cachedSheet = document.createElement('canvas');
    cachedSheetCtx = cachedSheet.getContext('2d');
  }
  if (cachedSheet.width !== cols || cachedSheet.height !== rows) {
    cachedSheet.width = cols;
    cachedSheet.height = rows;
    cachedImage = cachedSheetCtx.createImageData(cols, rows);
  }
  return { sheet: cachedSheet, sheetCtx: cachedSheetCtx, image: cachedImage };
}

/** Draws the print in the given inks, on rounded paper. In full it is `fraction` of the canvas wide.
 * `pieces` says which stretches of it to show and where, in the same unit. */
export function drawPrint(canvas, { ink, cols, rows }, inks, fraction = 1, pieces = [{ from: 0, to: fraction, at: 0 }]) {
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  const nextW = Math.min(4096, Math.round(canvas.clientWidth * ratio));
  const nextH = Math.min(1024, Math.round(canvas.clientHeight * ratio));
  if (!nextW || !nextH || !cols || !rows) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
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
      const x = at * canvas.width;
      const w = (to - from) * canvas.width;
      if (typeof ctx.roundRect === 'function') ctx.roundRect(x, 0, w, canvas.height, radius);
      else ctx.rect(x, 0, w, canvas.height);
      ctx.clip();
      ctx.fillStyle = PAPER;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.translate((at - from) * canvas.width, 0);
      paint();
      ctx.restore();
    }
  };
  const { sheet, sheetCtx, image } = getSheet(cols, rows);
  const data = image.data;
  const [quiet, loud] = inks;
  const dr = loud[0] - quiet[0], dg = loud[1] - quiet[1], db = loud[2] - quiet[2];
  for (let i = 0; i < ink.length; i++) {
    const level = ink[i] / 255;
    const off = i * 4;
    data[off] = quiet[0] + dr * level;
    data[off + 1] = quiet[1] + dg * level;
    data[off + 2] = quiet[2] + db * level;
    data[off + 3] = 255 * Math.sqrt(level); // covers more than the ink, so that quiet sound keeps its color
  }
  sheetCtx.putImageData(image, 0, 0);

  ctx.imageSmoothingQuality = 'high';
  draw(() => ctx.drawImage(sheet, 0, 0, full, canvas.height));
}
