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
    const step = this.length / COLUMNS;
    for (const channel of channels) {
      for (let i = 0; i < channel.length; i++) {
        const column = Math.floor((from + i) / step);
        const level = Math.abs(channel[i]);
        if (level > this.peaks[column]) this.peaks[column] = level;
      }
    }
    this.draw();
  }

  draw() {
    const { canvas, peaks } = this;
    const width = Math.round(canvas.clientWidth * devicePixelRatio);
    const height = Math.round(canvas.clientHeight * devicePixelRatio);
    if (!width || !height) return;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = this.color;
    const bar = 2 * devicePixelRatio;
    const gap = devicePixelRatio;
    for (let x = 0; x < width; x += bar + gap) {
      let peak = 0;
      const last = Math.max(1, Math.floor(((x + bar + gap) / width) * COLUMNS));
      for (let i = Math.floor((x / width) * COLUMNS); i < last && i < COLUMNS; i++) peak = Math.max(peak, peaks[i]);
      // The square root lifts quiet parts, which are what tells one stem from another.
      const tall = Math.max(devicePixelRatio, Math.sqrt(Math.min(1, peak)) * height);
      ctx.fillRect(x, (height - tall) / 2, bar, tall);
    }
  }

  remove() {
    this.resize.disconnect();
  }
}
