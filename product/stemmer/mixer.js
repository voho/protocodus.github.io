// Plays the stems of a song together. All start on the same tick of the audio clock, and each has a
// fader of its own, so that mute and solo never move them apart.
const FADE_S = 0.012;
const MAX_LEVEL = 1.5;
const clampTime = (value, max) => (Number.isFinite(value) ? Math.max(0, Math.min(max, value)) : 0);
const clampLevel = (value) => (Number.isFinite(value) ? Math.max(0, Math.min(MAX_LEVEL, value)) : 1);
const clampPan = (value) => (Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0);

export class Mixer {
  constructor(onChange, AudioContextCtor) {
    this.onChange = onChange;
    this.AudioContextCtor = AudioContextCtor || null;
    this.tracks = []; // { buffer, gain, muted, solo }
    this.playing = false;
    this.position = 0;
    this.startedAt = 0;
    this.rate = 1;
    this.mono = false;
    this.loop = false;
    this.loopStart = null;
    this.loopEnd = null;
    this.bus = null;
    this.nodes = null;
    this._onStateChange = () => this._handleStateChange();
  }

  /** Browsers allow sound only from a click, so the context is made here and resumed in play(). */
  get context() {
    if (!this.ctx) {
      const Ctor = this.AudioContextCtor || globalThis.AudioContext || globalThis.webkitAudioContext;
      this.ctx = new Ctor();
      this.ctx.addEventListener?.('statechange', this._onStateChange);
    }
    return this.ctx;
  }

  _handleStateChange() {
    if (!this.playing) return;
    const state = this.ctx?.state;
    if (state === 'interrupted' || state === 'suspended') {
      // Snapshot position while this.playing is still true before stopping.
      this.position = this.time();
      this.playing = false;
      this._stop(true);
      this.onChange();
    }
  }

  _ensureBus() {
    if (!this.bus) {
      this.bus = this.context.createGain();
      this._syncMono();
      this.bus.connect(this.context.destination);
    }
    return this.bus;
  }

  _syncMono() {
    if (!this.bus) return;
    if (this.mono) {
      this.bus.channelCount = 1;
      this.bus.channelCountMode = 'explicit';
      this.bus.channelInterpretation = 'speakers';
    } else {
      this.bus.channelCount = 2;
      this.bus.channelCountMode = 'max';
      this.bus.channelInterpretation = 'speakers';
    }
  }

  toggleMono() {
    this.mono = !this.mono;
    this._syncMono();
    this.onChange();
  }

  load(buffers) {
    this.pause();
    for (const { gain, panner } of this.tracks) {
      try { gain.disconnect(); } catch {}
      try { panner?.disconnect(); } catch {}
    }
    const bus = this._ensureBus();
    this.tracks = buffers.map((buffer) => {
      const gain = this.context.createGain();
      const panner = typeof this.context.createStereoPanner === 'function' ? this.context.createStereoPanner() : null;
      if (panner) {
        gain.connect(panner);
        panner.connect(bus);
      } else {
        gain.connect(bus);
      }
      return { buffer, gain, panner, muted: false, solo: false, level: 1, pan: 0 };
    });
    this.position = 0;
    this.rate = 1;
    this.loop = false;
    this.loopStart = null;
    this.loopEnd = null;
    this.onChange();
  }

  get duration() {
    return this.tracks[0]?.buffer.duration || 0;
  }

  loopRange() {
    if (!this.loop || !this.duration) return null;
    const start = this.loopStart !== null ? clampTime(this.loopStart, this.duration) : 0;
    const end = this.loopEnd !== null ? clampTime(this.loopEnd, this.duration) : this.duration;
    if (end - start >= 0.25) return { start, end };
    return { start: 0, end: this.duration };
  }

  time() {
    if (!this.playing) return clampTime(this.position, this.duration);
    const raw = this.position + Math.max(0, this.context.currentTime - this.startedAt) * this.rate;
    const range = this.loopRange();
    if (range && raw >= range.end) {
      const span = Math.max(0.001, range.end - range.start);
      return range.start + ((raw - range.start) % span);
    }
    return Math.min(this.duration, raw);
  }

  setRate(nextRate) {
    const clamped = Number.isFinite(nextRate) ? Math.max(0.5, Math.min(1.5, nextRate)) : 1;
    if (Math.abs(clamped - this.rate) < 1e-4) return;
    if (this.playing) {
      // Snapshot song position before updating rate so the playhead never jumps.
      this.position = this.time();
      this.startedAt = this.context.currentTime;
      this.rate = clamped;
      for (const { source } of this.nodes || []) {
        if (source.playbackRate?.setValueAtTime) source.playbackRate.setValueAtTime(clamped, this.startedAt);
        else if (source.playbackRate) source.playbackRate.value = clamped;
      }
    } else {
      this.rate = clamped;
    }
    this.onChange();
  }

  toggleLoop() {
    this.loop = !this.loop;
    if (this.playing) this.play(this.time());
    else this.onChange();
  }

  setLoopIn(at = this.time()) {
    if (!Number.isFinite(at) || !this.duration) return;
    this.loopStart = clampTime(at, this.duration);
    if (this.loopEnd !== null && this.loopEnd <= this.loopStart + 0.25) this.loopEnd = null;
    this.loop = true;
    if (this.playing) this.play(this.time());
    else this.onChange();
  }

  setLoopOut(at = this.time()) {
    if (!Number.isFinite(at) || !this.duration) return;
    const end = clampTime(at, this.duration);
    this.loopEnd = Math.max(Math.min(0.25, this.duration), end);
    if (this.loopStart === null) this.loopStart = 0;
    else if (this.loopEnd <= this.loopStart + 0.25) this.loopStart = Math.max(0, this.loopEnd - 0.25);
    this.loop = true;
    if (this.playing) this.play(this.time());
    else this.onChange();
  }

  clearLoop() {
    this.loop = false;
    this.loopStart = null;
    this.loopEnd = null;
    if (this.playing) this.play(this.time());
    else this.onChange();
  }

  audible(track) {
    return this.tracks.some(({ solo }) => solo) ? track.solo : !track.muted;
  }

  targetGain(track) {
    return this.audible(track) ? clampLevel(track.level ?? 1) : 0;
  }

  hasChanges() {
    return this.tracks.some((track) => track.muted || track.solo || Math.abs((track.level ?? 1) - 1) > 1e-4 || Math.abs(track.pan ?? 0) > 1e-4);
  }

  _syncGains() {
    const now = this.context.currentTime;
    for (const track of this.tracks) track.gain.gain.setTargetAtTime(this.targetGain(track), now, FADE_S);
  }

  toggle(track, what) {
    track[what] = !track[what];
    this._syncGains();
    this.onChange();
  }

  setLevel(track, level) {
    track.level = clampLevel(level);
    track.gain.gain.setTargetAtTime(this.targetGain(track), this.context.currentTime, FADE_S);
    this.onChange();
  }

  _syncPan(track, pan) {
    if (!track.panner?.pan) return;
    if (track.panner.pan.setTargetAtTime) track.panner.pan.setTargetAtTime(pan, this.context.currentTime, FADE_S);
    else track.panner.pan.value = pan;
  }

  setPan(track, pan) {
    track.pan = clampPan(pan);
    this._syncPan(track, track.pan);
    this.onChange();
  }

  reset() {
    if (!this.tracks.length) return;
    for (const track of this.tracks) {
      track.muted = false;
      track.solo = false;
      track.level = 1;
      track.pan = 0;
      this._syncPan(track, 0);
    }
    this._syncGains();
    this.onChange();
  }

  play(from = this.position) {
    if (!this.tracks.length) return;
    try {
      if (globalThis.navigator?.audioSession) globalThis.navigator.audioSession.type = 'playback';
    } catch { /* Read-only or unsupported audioSession must not block playback. */ }
    const { context } = this;
    this._stop();
    const target = Number.isFinite(from) ? from : clampTime(this.position, this.duration);
    const range = this.loopRange();
    if (range) {
      this.position = target >= range.end - 0.05 ? range.start : clampTime(target, this.duration);
    } else {
      this.position = this.duration > 0 && target >= this.duration - 0.05 ? 0 : clampTime(target, this.duration);
    }
    this.startedAt = context.currentTime + 0.03;
    const nodes = this.tracks.map(({ buffer, gain }) => {
      const fade = context.createGain();
      fade.gain.setValueAtTime(0, this.startedAt);
      fade.gain.linearRampToValueAtTime(1, this.startedAt + FADE_S);
      fade.connect(gain);
      const source = context.createBufferSource();
      source.buffer = buffer;
      if (source.playbackRate) source.playbackRate.value = this.rate;
      if (range) {
        source.loop = true;
        source.loopStart = range.start;
        source.loopEnd = range.end;
      }
      source.connect(fade);
      source.start(this.startedAt, this.position);
      return { source, fade };
    });
    this.nodes = nodes;
    nodes[0].source.onended = () => {
      if (this.nodes !== nodes) return;
      this.nodes = null;
      this._disconnectNodes(nodes);
      this.playing = false;
      this.position = 0;
      this.onChange();
    };
    this.playing = true;
    try {
      const resumed = context.resume?.();
      if (resumed && typeof resumed.catch === 'function') {
        resumed.catch(() => {
          if (this.nodes !== nodes) return;
          this.playing = false;
          this._stop(true);
          this.onChange();
        });
      }
    } catch {
      this.playing = false;
      this._stop(true);
      this.onChange();
      return;
    }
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
    if (!Number.isFinite(to)) return;
    if (this.playing) this.play(to);
    else {
      this.position = clampTime(to, this.duration);
      this.onChange();
    }
  }

  dispose() {
    this.pause();
    for (const { gain, panner } of this.tracks) {
      try { gain.disconnect(); } catch {}
      try { panner?.disconnect(); } catch {}
    }
    this.tracks = [];
    if (this.bus) {
      try { this.bus.disconnect(); } catch {}
      this.bus = null;
    }
    this.mono = false;
    this.ctx?.removeEventListener?.('statechange', this._onStateChange);
  }

  _disconnectNodes(nodes) {
    for (const { source, fade } of nodes) {
      source.onended = null;
      try { source.disconnect(); } catch {}
      try { fade.disconnect(); } catch {}
    }
  }

  _stop(immediate = false) {
    if (!this.nodes) return;
    const nodes = this.nodes;
    this.nodes = null;
    const ctx = this.ctx;
    if (immediate || !ctx || (ctx.state && ctx.state !== 'running')) {
      for (const { source } of nodes) {
        source.onended = null;
        try { source.stop(0); } catch {}
      }
      this._disconnectNodes(nodes);
      return;
    }
    const now = ctx.currentTime;
    const stopAt = now + 2 * FADE_S;
    for (const { source, fade } of nodes) {
      source.onended = null;
      fade.gain.cancelScheduledValues(now);
      fade.gain.setTargetAtTime(0, now, FADE_S / 3);
      try { source.stop(stopAt); } catch {}
    }
    const timer = setTimeout(() => this._disconnectNodes(nodes), Math.ceil(2.5 * FADE_S * 1000));
    timer?.unref?.();
  }
}
