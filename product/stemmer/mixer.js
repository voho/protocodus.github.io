// Plays the stems of a song together. All start on the same tick of the audio clock, and each has a
// fader of its own, so that mute and solo never move them apart.
const FADE_S = 0.012;

export class Mixer {
  constructor(onChange) {
    this.onChange = onChange;
    this.tracks = []; // { buffer, gain, muted, solo }
    this.playing = false;
    this.position = 0;
  }

  /** Browsers allow sound only from a click, so the context is made here and resumed in play(). */
  get context() {
    this.ctx ||= new AudioContext();
    return this.ctx;
  }

  load(buffers) {
    this.pause();
    for (const { gain } of this.tracks) gain.disconnect();
    this.tracks = buffers.map((buffer) => {
      const gain = this.context.createGain();
      gain.connect(this.context.destination);
      return { buffer, gain, muted: false, solo: false };
    });
    this.position = 0;
    this.onChange();
  }

  get duration() {
    return this.tracks[0]?.buffer.duration || 0;
  }

  time() {
    if (!this.playing) return this.position;
    return Math.min(this.duration, this.position + Math.max(0, this.context.currentTime - this.startedAt));
  }

  audible(track) {
    return this.tracks.some(({ solo }) => solo) ? track.solo : !track.muted;
  }

  toggle(track, what) {
    track[what] = !track[what];
    for (const other of this.tracks) other.gain.gain.setTargetAtTime(this.audible(other) ? 1 : 0, this.context.currentTime, FADE_S);
    this.onChange();
  }

  play(from = this.position) {
    const { context } = this;
    context.resume();
    this._stop();
    this.position = from >= this.duration - 0.05 ? 0 : Math.max(0, from);
    this.startedAt = context.currentTime + 0.03;
    this.nodes = this.tracks.map(({ buffer, gain }) => {
      const fade = context.createGain();
      fade.gain.setValueAtTime(0, this.startedAt);
      fade.gain.linearRampToValueAtTime(1, this.startedAt + FADE_S);
      fade.connect(gain);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(fade);
      source.start(this.startedAt, this.position);
      return { source, fade };
    });
    const { nodes } = this;
    nodes[0].source.onended = () => {
      if (this.nodes !== nodes) return;
      this.nodes = null;
      this.playing = false;
      this.position = 0;
      this.onChange();
    };
    this.playing = true;
    this.onChange();
  }

  pause() {
    if (!this.playing) return;
    this.position = this.time();
    this.playing = false;
    this._stop();
    this.onChange();
  }

  seek(to) {
    if (this.playing) this.play(to);
    else {
      this.position = Math.max(0, Math.min(this.duration, to));
      this.onChange();
    }
  }

  _stop() {
    if (!this.nodes) return;
    const now = this.context.currentTime;
    for (const { source, fade } of this.nodes) {
      fade.gain.cancelScheduledValues(now);
      fade.gain.setTargetAtTime(0, now, FADE_S / 3);
      source.stop(now + 2 * FADE_S);
    }
    this.nodes = null;
  }
}
