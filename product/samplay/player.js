// Plays one of the four generated samples at a time, with optional seamless looping and seek.
const FADE_S = 0.008;

/** Converts audition semitones (-12..+12) to WebAudio playbackRate. */
export function semitonesToRate(semitones) {
  const st = Number.isFinite(semitones) ? Math.max(-12, Math.min(12, semitones)) : 0;
  return 2 ** (st / 12);
}

function setPlaybackAudioSession(nav) {
  try {
    if (nav?.audioSession && nav.audioSession.type !== 'playback') {
      nav.audioSession.type = 'playback';
    }
  } catch {
    // Read-only or unsupported audioSession must never block playback.
  }
}

export class SamplePlayer {
  constructor(onChange, env = {}) {
    this.onChange = onChange;
    this.env = env;
    this.buffers = [];
    this.loopBuffers = [];
    this.activeIndex = -1;
    this.playing = false;
    this.position = 0;
    this.loop = false;
    this.semitones = 0;
    this.rate = 1;
    this.startedAt = 0;
    this.node = null;
    this.ctx = null;
    this._interrupted = false;
    this._onVisibility = () => this._handleVisibility();
    this._onStateChange = () => this._handleStateChange();
    const doc = this.env.document ?? globalThis.document;
    doc?.addEventListener?.('visibilitychange', this._onVisibility);
  }

  get context() {
    if (!this.ctx) {
      const factory = this.env.createContext || (() => {
        const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
        return new Ctx();
      });
      this.ctx = factory();
      this.ctx.addEventListener?.('statechange', this._onStateChange);
    }
    return this.ctx;
  }

  _resumeSafe() {
    if (!this.ctx) return Promise.resolve();
    try {
      const state = this.ctx.state;
      if (state === 'suspended' || state === 'interrupted') {
        const result = this.ctx.resume?.();
        return result?.then ? result.catch(() => {}) : Promise.resolve();
      }
    } catch {
      // Ignore blocked resume errors; UI state sync handles recovery below.
    }
    return Promise.resolve();
  }

  _elapsedPosition(index) {
    if (index !== this.activeIndex || !this.ctx) return this.position;
    const duration = this.durationOf(index);
    const elapsed = Math.max(0, this.ctx.currentTime - this.startedAt) * this.rate;
    const pos = this.position + elapsed;
    return this.loop && duration > 0 ? pos % duration : Math.min(duration, pos);
  }

  _handleStateChange() {
    if (!this.ctx) return;
    const state = this.ctx.state;
    if (state === 'interrupted') {
      if (!this._interrupted && this.playing) {
        this.position = this._elapsedPosition(this.activeIndex);
      }
      this._interrupted = true;
      return;
    }
    if (state === 'running') {
      if (this._interrupted) {
        this._interrupted = false;
        if (this.playing) this.startedAt = this.ctx.currentTime;
        this.onChange();
      }
    }
  }

  async _handleVisibility() {
    const doc = this.env.document ?? globalThis.document;
    if (doc?.visibilityState !== 'visible' || !this.ctx) return;
    if (this.ctx.state !== 'suspended' && this.ctx.state !== 'interrupted') return;
    if (!this.playing && !this._interrupted) return;
    await this._resumeSafe();
    if (this.ctx.state !== 'running' && this.playing) {
      this.position = this.timeOf(this.activeIndex);
      this.playing = false;
      this._stopNode();
      this.onChange();
    } else if (this.ctx.state === 'running') {
      this._interrupted = false;
      this.onChange();
    }
  }

  setBuffers(buffers) {
    this.stop();
    this.buffers = buffers;
    this.onChange();
  }

  setBuffer(index, buffer, loopBuffer = null) {
    this.buffers[index] = buffer;
    this.loopBuffers[index] = loopBuffer;
    if (this.activeIndex === index && this.playing) this.stop();
    this.onChange();
  }

  _bufferFor(index) {
    if (this.loop && this.loopBuffers[index]) return this.loopBuffers[index];
    return this.buffers[index];
  }

  setLoop(value) {
    const next = Boolean(value);
    if (this.loop === next) return;
    this.loop = next;
    if (this.node) {
      const target = this._bufferFor(this.activeIndex);
      if (target && this.node.source.buffer !== target && this.playing) {
        this.play(this.activeIndex, this.timeOf(this.activeIndex));
        return;
      }
      this.node.source.loop = this.loop;
      if (this.loop && target) {
        this.node.source.loopEnd = target.duration;
      }
    }
    this.onChange();
  }

  setPitch(semitones) {
    const st = Number.isFinite(semitones) ? Math.max(-12, Math.min(12, semitones)) : 0;
    const nextRate = semitonesToRate(st);
    if (this.playing && this.ctx && !this._interrupted) {
      this.position = this._elapsedPosition(this.activeIndex);
      this.startedAt = this.ctx.currentTime;
    }
    this.semitones = st;
    this.rate = nextRate;
    if (this.node?.source?.playbackRate) {
      if (typeof this.node.source.playbackRate.setValueAtTime === 'function' && this.ctx) {
        this.node.source.playbackRate.setValueAtTime(nextRate, this.ctx.currentTime);
      } else {
        this.node.source.playbackRate.value = nextRate;
      }
    }
    this.onChange();
  }

  durationOf(index) {
    return this.buffers[index]?.duration || 0;
  }

  timeOf(index) {
    if (index !== this.activeIndex) return 0;
    if (!this.playing || !this.ctx || this._interrupted || this.ctx.state === 'interrupted') return this.position;
    return this._elapsedPosition(index);
  }

  toggle(index) {
    this.env.prepareBuffer?.(index);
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
    this.env.prepareBuffer?.(index);
    const buffer = this._bufferFor(index);
    if (!buffer) return;
    setPlaybackAudioSession(this.env.navigator ?? globalThis.navigator);
    const { context } = this;
    this._resumeSafe();
    this._stopNode();
    this._interrupted = false;
    this.activeIndex = index;
    const safeFrom = Number.isFinite(from) ? from : 0;
    const endGuard = Math.max(0, buffer.duration - 0.03);
    this.position = safeFrom >= endGuard && !this.loop ? 0 : Math.max(0, Math.min(buffer.duration, safeFrom));
    this.startedAt = context.currentTime + 0.015;

    const fade = context.createGain();
    fade.gain.setValueAtTime(0, this.startedAt);
    fade.gain.linearRampToValueAtTime(1, this.startedAt + FADE_S);
    fade.connect(context.destination);

    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = this.loop;
    source.loopEnd = buffer.duration;
    if (source.playbackRate) source.playbackRate.value = this.rate;
    source.connect(fade);
    source.start(this.startedAt, this.position);

    const node = { source, fade, timer: null };
    this.node = node;
    source.onended = () => {
      try { source.disconnect(); } catch {}
      try { fade.disconnect(); } catch {}
      if (node.timer) clearTimeout(node.timer);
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
    const safeTo = Number.isFinite(to) ? to : 0;
    const clamped = Math.max(0, Math.min(duration, safeTo));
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
    const node = this.node;
    const { source, fade } = node;
    this.node = null;
    try {
      fade.gain.cancelScheduledValues(now);
      fade.gain.setTargetAtTime(0, now, FADE_S / 3);
      source.stop(now + 2 * FADE_S);
    } catch {
      // Source may have already stopped.
    }
    node.timer = setTimeout(() => {
      try { source.disconnect(); } catch {}
      try { fade.disconnect(); } catch {}
    }, Math.ceil((2 * FADE_S + 0.05) * 1000));
  }

  dispose() {
    this.stop();
    const doc = this.env.document ?? globalThis.document;
    doc?.removeEventListener?.('visibilitychange', this._onVisibility);
    this.ctx?.removeEventListener?.('statechange', this._onStateChange);
  }
}
