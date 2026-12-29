// The outline of a sound that may still be growing.
const COLUMNS = 1600;

export class Wave {
  constructor(canvas, color, length) {
    Object.assign(this, { canvas, color, length });
    this.peaks = new Float32Array(COLUMNS);
    this.resize = new ResizeObserver(() => this.draw());
    this.resize.observe(canvas);
  }

  /** Reads channels that start `from` samples into the sound. */
  add(channels, from = 0) {
    const { peaks, length } = this;
    const invStep = COLUMNS / length;
    for (let c = 0; c < channels.length; c++) {
      const channel = channels[c];
      const len = channel.length;
      for (let i = 0; i < len; i++) {
        let column = Math.floor((from + i) * invStep);
        if (column >= COLUMNS) column = COLUMNS - 1;
        else if (column < 0) continue;
        const level = Math.abs(channel[i]);
        if (level > peaks[column]) peaks[column] = level;
      }
    }
    this.draw();
  }

  draw() {
    const { canvas, peaks } = this;
    const width = Math.round(canvas.clientWidth * devicePixelRatio);
    const height = Math.round(canvas.clientHeight * devicePixelRatio);
    if (!width || !height) return;
    const ctx = canvas.getContext('2d');
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    } else {
      ctx.clearRect(0, 0, width, height);
    }
    ctx.fillStyle = this.color;
    const bar = 2 * devicePixelRatio;
    const gap = devicePixelRatio;
    const stride = bar + gap;
    for (let x = 0; x < width; x += stride) {
      let peak = 0;
      const last = Math.max(1, Math.floor(((x + stride) / width) * COLUMNS));
      for (let i = Math.floor((x / width) * COLUMNS); i < last && i < COLUMNS; i++) {
        if (peaks[i] > peak) peak = peaks[i];
      }
      // The square root lifts quiet parts, which are what tells one stem from another.
      const tall = Math.max(devicePixelRatio, Math.sqrt(Math.min(1, peak)) * height);
      ctx.fillRect(x, (height - tall) / 2, bar, tall);
    }
  }

  remove() {
    this.resize.disconnect();
  }
}
