// Peak waveform outline for a generated mono or stereo sample.
const COLUMNS = 1200;

export class Wave {
  constructor(canvas, color) {
    Object.assign(this, { canvas, color });
    this.peaks = null;
    this.resize = new ResizeObserver(() => this.draw());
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

  draw() {
    const { canvas, peaks } = this;
    const width = Math.round(canvas.clientWidth * devicePixelRatio);
    const height = Math.round(canvas.clientHeight * devicePixelRatio);
    if (!width || !height) return;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, width, height);
    if (!peaks) return;
    ctx.fillStyle = this.color;
    const bar = 2 * devicePixelRatio;
    const gap = devicePixelRatio;
    for (let x = 0; x < width; x += bar + gap) {
      let peak = 0;
      const start = Math.floor((x / width) * COLUMNS);
      const end = Math.max(start + 1, Math.floor(((x + bar + gap) / width) * COLUMNS));
      for (let i = start; i < end && i < COLUMNS; i++) {
        if (peaks[i] > peak) peak = peaks[i];
      }
      const tall = Math.max(devicePixelRatio, Math.sqrt(Math.min(1, peak)) * height);
      ctx.fillRect(x, (height - tall) / 2, bar, tall);
    }
  }

  remove() {
    this.resize.disconnect();
  }
}
