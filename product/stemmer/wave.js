// @ts-check
// The outline of a sound that may still be growing.
export const WAVE_COLUMNS = 1600;
const MAX_DPR = 2;
const MAX_CANVAS_EDGE = 8192;
const MAX_CANVAS_AREA = 4_000_000;

function safeCanvasSize(clientW, clientH, dpr) {
  let width = Math.min(MAX_CANVAS_EDGE, Math.max(0, Math.round(clientW * dpr) || 0));
  let height = Math.min(MAX_CANVAS_EDGE, Math.max(0, Math.round(clientH * dpr) || 0));
  if (width > 0 && height > 0 && width * height > MAX_CANVAS_AREA) {
    const scale = Math.sqrt(MAX_CANVAS_AREA / (width * height));
    width = Math.max(1, Math.floor(width * scale));
    height = Math.max(1, Math.floor(height * scale));
  }
  return { width, height };
}

/** Scans chunk samples into column peaks using slice bounds (bit-exact with per-sample floor).
 * Returns the maximum absolute sample value seen in `channels` (for zero-extra-pass headroom). */
export function scanPeaksInto(peaks, channels, length, from = 0) {
  const columns = peaks.length;
  if (!(length > 0) || !columns || !Number.isFinite(from)) return 0;
  let maxLevel = 0;
  const invStep = columns / length;
  const step = length / columns;
  for (let c = 0; c < channels.length; c++) {
    const channel = channels[c];
    const len = channel.length;
    if (!len) continue;
    let colStart = Math.floor(from * invStep);
    if (colStart < 0) colStart = 0;
    else if (colStart >= columns) colStart = columns - 1;
    let colEnd = Math.floor((from + len - 1) * invStep);
    if (colEnd < 0) continue;
    if (colEnd >= columns) colEnd = columns - 1;

    let i0 = Math.max(0, Math.min(len, Math.floor(colStart * step - from)));
    while (i0 < len && Math.floor((from + i0) * invStep) < colStart) i0++;
    while (i0 > 0 && Math.floor((from + i0 - 1) * invStep) >= colStart) i0--;

    for (let col = colStart; col <= colEnd; col++) {
      let i1;
      if (col === columns - 1) {
        i1 = len;
      } else {
        i1 = Math.max(i0, Math.min(len, Math.ceil((col + 1) * step - from)));
        while (i1 > i0 && Math.floor((from + i1 - 1) * invStep) > col) i1--;
        while (i1 < len && Math.floor((from + i1) * invStep) <= col) i1++;
      }
      let peak = peaks[col];
      for (let i = i0; i < i1; i++) {
        const v = channel[i];
        if (!Number.isFinite(v)) continue;
        const level = v < 0 ? -v : v;
        if (level > maxLevel) maxLevel = level;
        if (level > peak) peak = level;
      }
      peaks[col] = peak;
      i0 = i1;
    }
  }
  return maxLevel;
}

export class Wave {
  constructor(canvas, color, length) {
    this.canvas = canvas;
    this.color = color;
    this.length = length;
    this.peaks = new Float32Array(WAVE_COLUMNS);
    this._raf = 0;
    this._width = 0;
    this._height = 0;
    this._dpr = 0;
    this.resize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
      if (!this.canvas) return;
      const dpr = Math.min(MAX_DPR, Math.max(1, globalThis.devicePixelRatio || 1));
      const { width, height } = safeCanvasSize(this.canvas.clientWidth, this.canvas.clientHeight, dpr);
      if (width === this._width && height === this._height && dpr === this._dpr) return;
      this.scheduleDraw();
    }) : null;
    this.resize?.observe(canvas);
  }

  /** Reads channels that start `from` samples into the sound. Returns the chunk's peak level. */
  add(channels, from = 0) {
    const maxLevel = scanPeaksInto(this.peaks, channels, this.length, from);
    this.scheduleDraw();
    return maxLevel;
  }

  scheduleDraw() {
    if (this._raf) return;
    if (typeof requestAnimationFrame !== 'function') {
      this.draw();
      return;
    }
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      this.draw();
    });
  }

  draw() {
    const { canvas, peaks } = this;
    if (!canvas) return;
    const dpr = Math.min(MAX_DPR, Math.max(1, globalThis.devicePixelRatio || 1));
    const { width, height } = safeCanvasSize(canvas.clientWidth, canvas.clientHeight, dpr);
    if (!width || !height) return;
    this._width = width;
    this._height = height;
    this._dpr = dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    } else {
      ctx.clearRect(0, 0, width, height);
    }
    ctx.fillStyle = this.color;
    const bar = 2 * dpr;
    const gap = dpr;
    const stride = bar + gap;
    const colScale = WAVE_COLUMNS / width;
    for (let x = 0; x < width; x += stride) {
      let peak = 0;
      const first = Math.floor(x * colScale);
      const last = Math.max(first + 1, Math.floor((x + stride) * colScale));
      for (let i = first; i < last && i < WAVE_COLUMNS; i++) {
        if (peaks[i] > peak) peak = peaks[i];
      }
      // The square root lifts quiet parts, which are what tells one stem from another.
      const tall = Math.max(dpr, Math.sqrt(Math.min(1, peak)) * height);
      ctx.fillRect(x, (height - tall) / 2, bar, tall);
    }
  }

  remove() {
    if (this._raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this._raf);
    this._raf = 0;
    this.resize?.disconnect();
    this.resize = null;
    this.canvas = null;
  }
}
