// @ts-check
// Peak waveform outline for a generated mono or stereo sample.
const COLUMNS = 1200;

/**
 * Computes per-column peak amplitudes across mono/stereo channel arrays without
 * per-sample floating-point division or clamping in the inner loop.
 */
export function computeWavePeaks(channels, columns = COLUMNS) {
  const cols = Number.isFinite(columns) && columns >= 1 ? Math.floor(columns) : COLUMNS;
  const peaks = new Float32Array(cols);
  if (!channels?.length) return peaks;
  let len = 0;
  for (let c = 0; c < channels.length; c++) {
    const chLen = channels[c]?.length || 0;
    if (chLen > len) len = chLen;
  }
  if (!len) return peaks;
  const step = len / cols;
  for (let c = 0; c < channels.length; c++) {
    const data = channels[c];
    const chLen = data?.length || 0;
    if (!chLen) continue;
    if (len < cols) {
      for (let col = 0; col < cols; col++) {
        const idx = Math.floor(col * step);
        if (idx >= chLen) break;
        const abs = Math.abs(data[idx]);
        if (abs > peaks[col] && abs !== Infinity) peaks[col] = abs;
      }
      continue;
    }
    for (let col = 0; col < cols; col++) {
      const start = Math.floor(col * step);
      if (start >= chLen) break;
      const end = Math.min(chLen, col === cols - 1 ? len : Math.floor((col + 1) * step));
      let max = peaks[col];
      for (let i = start; i < end; i++) {
        const abs = Math.abs(data[i]);
        if (abs > max && abs !== Infinity) max = abs;
      }
      peaks[col] = max;
    }
  }
  return peaks;
}

export class Wave {
  constructor(canvas, color) {
    this.canvas = canvas;
    this.color = color;
    this.peaks = null;
    this.lastW = 0;
    this.lastH = 0;
    this.resize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.draw(true)) : null;
    this.resize?.observe(canvas);
  }

  setBuffer(buffer) {
    if (!buffer) {
      this.peaks = null;
      this.clear();
      return;
    }
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
    this.peaks = computeWavePeaks(channels, COLUMNS);
    this.draw();
  }

  clear() {
    const { canvas } = this;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx && canvas.width && canvas.height) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  draw(fromResize = false) {
    const { canvas, peaks } = this;
    if (!canvas) return;
    const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1));
    const width = Math.min(4096, Math.round(canvas.clientWidth * dpr));
    const height = Math.min(1024, Math.round(canvas.clientHeight * dpr));
    if (!(width > 0) || !(height > 0)) return;
    if (fromResize && width === this.lastW && height === this.lastH) return;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    this.lastW = width;
    this.lastH = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    if (!peaks) return;
    ctx.fillStyle = this.color;
    const bar = 2 * dpr;
    const gap = dpr;
    const colScale = COLUMNS / width;
    for (let x = 0; x < width; x += bar + gap) {
      let peak = 0;
      const start = Math.floor(x * colScale);
      const end = Math.max(start + 1, Math.floor((x + bar + gap) * colScale));
      for (let i = start; i < end && i < COLUMNS; i++) {
        if (peaks[i] > peak) peak = peaks[i];
      }
      const tall = Math.max(dpr, Math.sqrt(Math.min(1, peak)) * height);
      ctx.fillRect(x, (height - tall) / 2, bar, tall);
    }
  }

  remove() {
    this.resize?.disconnect();
    this.resize = null;
    this.peaks = null;
    if (this.canvas) {
      this.canvas.width = 0;
      this.canvas.height = 0;
      this.canvas = null;
    }
  }
}
