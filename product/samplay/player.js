// Plays one of the four generated samples at a time, with optional seamless looping and seek.
const FADE_S = 0.008;

export class SamplePlayer {
  constructor(onChange) {
    this.onChange = onChange;
    this.buffers = [];
    this.activeIndex = -1;
    this.playing = false;
    this.position = 0;
    this.loop = false;
    this.startedAt = 0;
    this.node = null;
  }

  get context() {
    this.ctx ||= new AudioContext();
    return this.ctx;
  }

  setBuffers(buffers) {
    this.stop();
    this.buffers = buffers;
    this.onChange();
  }

  setBuffer(index, buffer) {
    this.buffers[index] = buffer;
    if (this.activeIndex === index && this.playing) this.stop();
    this.onChange();
  }

  setLoop(value) {
    this.loop = Boolean(value);
    if (this.node) {
      this.node.source.loop = this.loop;
      if (this.loop && this.buffers[this.activeIndex]) {
        this.node.source.loopEnd = this.buffers[this.activeIndex].duration;
      }
    }
    this.onChange();
  }

  durationOf(index) {
    return this.buffers[index]?.duration || 0;
  }

  timeOf(index) {
    if (index !== this.activeIndex) return 0;
    if (!this.playing) return this.position;
    const duration = this.durationOf(index);
    const elapsed = Math.max(0, this.context.currentTime - this.startedAt);
    const pos = this.position + elapsed;
    return this.loop && duration > 0 ? pos % duration : Math.min(duration, pos);
  }

  toggle(index) {
    if (!this.buffers[index]) return;
    if (this.activeIndex === index && this.playing) {
      this.pause();
    } else if (this.activeIndex === index) {
      this.play(index, this.position);
    } else {
      this.play(index, 0);
    }
  }

  play(index, from = 0) {
    const buffer = this.buffers[index];
    if (!buffer) return;
    const { context } = this;
    context.resume();
    this._stopNode();
    this.activeIndex = index;
    const endGuard = Math.max(0, buffer.duration - 0.03);
    this.position = from >= endGuard && !this.loop ? 0 : Math.max(0, Math.min(buffer.duration, from));
    this.startedAt = context.currentTime + 0.015;

    const fade = context.createGain();
    fade.gain.setValueAtTime(0, this.startedAt);
    fade.gain.linearRampToValueAtTime(1, this.startedAt + FADE_S);
    fade.connect(context.destination);

    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = this.loop;
    source.loopEnd = buffer.duration;
    source.connect(fade);
    source.start(this.startedAt, this.position);

    const node = { source, fade };
    this.node = node;
    source.onended = () => {
      if (this.node !== node) return;
      this.node = null;
      this.playing = false;
      this.position = 0;
      this.onChange();
    };
    this.playing = true;
    this.onChange();
  }

  pause() {
    if (!this.playing) return;
    this.position = this.timeOf(this.activeIndex);
    this.playing = false;
    this._stopNode();
    this.onChange();
  }

  stop() {
    this.playing = false;
    this.position = 0;
    this.activeIndex = -1;
    this._stopNode();
  }

  seek(index, to) {
    const duration = this.durationOf(index);
    if (!duration) return;
    const clamped = Math.max(0, Math.min(duration, to));
    if (this.activeIndex === index && this.playing) {
      this.play(index, clamped);
    } else {
      this.activeIndex = index;
      this.position = clamped;
      this.onChange();
    }
  }

  _stopNode() {
    if (!this.node) return;
    const now = this.context.currentTime;
    const { source, fade } = this.node;
    this.node = null;
    try {
      fade.gain.cancelScheduledValues(now);
      fade.gain.setTargetAtTime(0, now, FADE_S / 3);
      source.stop(now + 2 * FADE_S);
    } catch {
      // Source may have already stopped.
    }
  }
}
