// Peak waveform outline for a generated mono or stereo sample.
const COLUMNS = 1200;

export class Wave {
  constructor(canvas, color) {
    Object.assign(this, { canvas, color });
    this.peaks = null;
    this.lastW = 0;
    this.lastH = 0;
    this.resize = new ResizeObserver(() => this.draw(true));
    this.resize.observe(canvas);
  }

  setBuffer(buffer) {
    if (!buffer) {
      this.peaks = null;
      this.clear();
      return;
    }
    const peaks = new Float32Array(COLUMNS);
    const step = buffer.length / COLUMNS;
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const data = buffer.getChannelData(c);
      for (let i = 0; i < data.length; i++) {
        const col = Math.min(COLUMNS - 1, Math.floor(i / step));
        const abs = Math.abs(data[i]);
        if (abs > peaks[col]) peaks[col] = abs;
      }
    }
    this.peaks = peaks;
    this.draw();
  }

  clear() {
    const { canvas } = this;
    const ctx = canvas.getContext('2d');
    if (ctx && canvas.width && canvas.height) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  draw(fromResize = false) {
    const { canvas, peaks } = this;
    const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1));
    const width = Math.round(canvas.clientWidth * dpr);
    const height = Math.round(canvas.clientHeight * dpr);
    if (!width || !height) return;
    if (fromResize && width === this.lastW && height === this.lastH) return;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    this.lastW = width;
    this.lastH = height;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, width, height);
    if (!peaks) return;
    ctx.fillStyle = this.color;
    const bar = 2 * dpr;
    const gap = dpr;
    for (let x = 0; x < width; x += bar + gap) {
      let peak = 0;
      const start = Math.floor((x / width) * COLUMNS);
      const end = Math.max(start + 1, Math.floor(((x + bar + gap) / width) * COLUMNS));
      for (let i = start; i < end && i < COLUMNS; i++) {
        if (peaks[i] > peak) peak = peaks[i];
      }
      const tall = Math.max(dpr, Math.sqrt(Math.min(1, peak)) * height);
      ctx.fillRect(x, (height - tall) / 2, bar, tall);
    }
  }

  remove() {
    this.resize.disconnect();
  }
}
