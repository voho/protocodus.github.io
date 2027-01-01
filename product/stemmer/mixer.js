// @ts-check
// Plays the stems of a song together. All start on the same tick of the audio clock, and each has a
// fader of its own, so that mute and solo never move them apart.
import { bindAudioRecovery, disposeAudioNode, unlockAudioContext } from '../../assets/js/audio-tools.js';

const FADE_S = 0.012;
const MAX_LEVEL = 1.5;
const finiteOr = (value, fallback) => (Number.isFinite(value) ? value : fallback);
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
    this._awaitingResume = false;
    this._ended = false;
    this._pendingTimers = new Set();
    this._pendingNodes = new Set();
    this._unbindRecovery = null;
  }

  _rebuildTracks() {
    const bus = this._ensureBus();
    const now = finiteOr(this.ctx.currentTime, 0);
    for (const track of this.tracks) {
      disposeAudioNode(track.gain);
      disposeAudioNode(track.panner);
      const gain = this.ctx.createGain();
      const panner = typeof this.ctx.createStereoPanner === 'function' ? this.ctx.createStereoPanner() : null;
      if (panner) {
        panner.channelCount = 2;
        panner.channelCountMode = 'explicit';
        gain.connect(panner);
        panner.connect(bus);
      } else {
        gain.connect(bus);
      }
      track.gain = gain;
      track.panner = panner;
      const target = this.targetGain(track);
      if (Number.isFinite(target)) {
        if (gain.gain.setValueAtTime) gain.gain.setValueAtTime(target, now);
        else gain.gain.value = target;
      }
      if (panner?.pan) {
        const pan = clampPan(track.pan ?? 0);
        if (panner.pan.setValueAtTime) panner.pan.setValueAtTime(pan, now);
        else panner.pan.value = pan;
      }
    }
  }

  /** Browsers allow sound only from a click, so the context is made here and resumed in play(). */
  get context() {
    const wasClosed = this.ctx?.state === 'closed' || this._needsRebuild;
    if (wasClosed) {
      this._clearPending();
      if (this.nodes) {
        const staleNodes = this.nodes;
        this.nodes = null;
        this._disconnectNodes(staleNodes);
      }
      this._unbindRecovery?.();
      this._unbindRecovery = null;
      this.ctx = null;
      this.bus = null;
      this.playing = false;
      this._awaitingResume = false;
    }
    if (!this.ctx) {
      const Ctor = this.AudioContextCtor || globalThis.AudioContext || globalThis.webkitAudioContext;
      this.ctx = new Ctor();
      this._unbindRecovery = bindAudioRecovery(this.ctx, {
        onStateChange: () => this._handleStateChange(),
        shouldResume: (state) => this.playing && state === 'interrupted',
      });
      if (wasClosed && this.tracks.length) {
        this._needsRebuild = false;
        this._rebuildTracks();
      }
      this._needsRebuild = false;
    }
    return this.ctx;
  }

  _handleStateChange() {
    const state = this.ctx?.state;
    if (state === 'closed') {
      this._unbindRecovery?.();
      this._unbindRecovery = null;
      this._clearPending();
      this._stop(true);
      this.ctx = null;
      this.bus = null;
      this._needsRebuild = true;
      this.playing = false;
      this._awaitingResume = false;
      this.onChange();
      return;
    }
    if (!this.playing) return;
    if (state === 'running') {
      this._awaitingResume = false;
      return;
    }
    if (state === 'suspended' && this._awaitingResume) return;
    if (state === 'interrupted' || state === 'suspended') {
      // Snapshot position while this.playing is still true before stopping.
      this.position = this.time();
      this.playing = false;
      this._awaitingResume = false;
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
    this._clearPending();
    for (const { gain, panner } of this.tracks) {
      disposeAudioNode(gain);
      disposeAudioNode(panner);
    }
    this.tracks = [];
    this._needsRebuild = false;
    const bus = this._ensureBus();
    this.tracks = buffers.map((buffer) => {
      const gain = this.context.createGain();
      const panner = typeof this.context.createStereoPanner === 'function' ? this.context.createStereoPanner() : null;
      if (panner) {
        panner.channelCount = 2;
        panner.channelCountMode = 'explicit';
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
    this._ended = false;
    this.onChange();
  }

  get duration() {
    const d = this.tracks[0]?.buffer.duration;
    return Number.isFinite(d) && d > 0 ? d : 0;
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
    const now = finiteOr(this.context.currentTime, this.startedAt);
    const raw = this.position + Math.max(0, now - this.startedAt) * this.rate;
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
      // Snapshot song position before updating rate so the playhead never jumps,
      // and avoid pulling startedAt earlier than a pending 30 ms start lookahead.
      const now = finiteOr(this.context.currentTime, 0);
      this.position = this.time();
      this.startedAt = Math.max(finiteOr(this.startedAt, now), now);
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
    const resumeAt = this.playing ? this.time() : 0;
    this.loop = !this.loop;
    if (this.playing) this.play(resumeAt);
    else this.onChange();
  }

  setLoopIn(at = this.time()) {
    if (!Number.isFinite(at) || !this.duration) return;
    const resumeAt = this.playing ? this.time() : 0;
    this.loopStart = clampTime(at, this.duration);
    if (this.loopEnd !== null && this.loopEnd <= this.loopStart + 0.25) this.loopEnd = null;
    this.loop = true;
    if (this.playing) this.play(resumeAt);
    else this.onChange();
  }

  setLoopOut(at = this.time()) {
    if (!Number.isFinite(at) || !this.duration) return;
    const resumeAt = this.playing ? this.time() : 0;
    const end = clampTime(at, this.duration);
    this.loopEnd = Math.max(Math.min(0.25, this.duration), end);
    if (this.loopStart === null) this.loopStart = 0;
    else if (this.loopEnd <= this.loopStart + 0.25) this.loopStart = Math.max(0, this.loopEnd - 0.25);
    this.loop = true;
    if (this.playing) this.play(resumeAt);
    else this.onChange();
  }

  clearLoop() {
    const resumeAt = this.playing ? this.time() : 0;
    this.loop = false;
    this.loopStart = null;
    this.loopEnd = null;
    if (this.playing) this.play(resumeAt);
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
    const now = finiteOr(this.context.currentTime, 0);
    for (const track of this.tracks) {
      const param = track.gain.gain;
      const target = this.targetGain(track);
      if (!Number.isFinite(target)) continue;
      if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now);
      else param.cancelScheduledValues?.(now);
      param.setTargetAtTime(target, now, FADE_S);
    }
  }

  toggle(track, what) {
    if (!track) return;
    track[what] = !track[what];
    this._syncGains();
    this.onChange();
  }

  setLevel(track, level) {
    if (!track) return;
    const next = clampLevel(level);
    if (Math.abs(next - (track.level ?? 1)) === 0) return;
    track.level = next;
    const param = track.gain.gain;
    const now = finiteOr(this.context.currentTime, 0);
    const target = this.targetGain(track);
    if (Number.isFinite(target)) {
      if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now);
      else param.cancelScheduledValues?.(now);
      param.setTargetAtTime(target, now, FADE_S);
    }
    this.onChange();
  }

  _syncPan(track, pan) {
    const param = track.panner?.pan;
    if (!param) return;
    const safePan = clampPan(pan);
    const now = finiteOr(this.context.currentTime, 0);
    if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now);
    else param.cancelScheduledValues?.(now);
    if (param.setTargetAtTime) param.setTargetAtTime(safePan, now, FADE_S);
    else param.value = safePan;
  }

  setPan(track, pan) {
    if (!track) return;
    const next = clampPan(pan);
    if (Math.abs(next - (track.pan ?? 0)) === 0) return;
    track.pan = next;
    this._syncPan(track, next);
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
    if (!this.tracks.length || !this.duration) return;
    try {
      if (globalThis.navigator?.audioSession && globalThis.navigator.audioSession.type !== 'playback') {
        globalThis.navigator.audioSession.type = 'playback';
      }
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
    this.startedAt = finiteOr(context.currentTime, 0) + 0.03;
    const nodes = [];
    try {
      for (const { buffer, gain } of this.tracks) {
        const fade = context.createGain();
        fade.gain.value = 0;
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
        const entry = { source, fade, fadeStart: this.startedAt };
        nodes.push(entry);
        source.start(this.startedAt, this.position);
      }
    } catch (err) {
      console.warn?.('Mixer start failed:', err);
      for (const { source } of nodes) {
        source.onended = null;
        try { source.stop(0); } catch {}
      }
      this._disconnectNodes(nodes);
      this.playing = false;
      this._awaitingResume = false;
      this.onChange();
      return;
    }
    this.nodes = nodes;
    nodes[0].source.onended = () => {
      if (this.nodes !== nodes) return;
      this.nodes = null;
      this._awaitingResume = false;
      this._disconnectNodes(nodes);
      this.playing = false;
      this._ended = true;
      this.position = 0;
      this.onChange();
    };
    this.playing = true;
    this._ended = false;
    this._awaitingResume = context.state === 'suspended';
    try {
      const resumed = context.state !== 'running' ? unlockAudioContext(context) : context.resume?.();
      if (resumed && typeof resumed.then === 'function') {
        resumed.then(
          (ok) => {
            if (this.nodes !== nodes) return;
            if (ok === false) {
              this.playing = false;
              this._awaitingResume = false;
              this._stop(true);
              this.onChange();
            } else {
              this._awaitingResume = false;
            }
          },
          () => {
            if (this.nodes !== nodes) return;
            this.playing = false;
            this._awaitingResume = false;
            this._stop(true);
            this.onChange();
          },
        );
      } else {
        this._awaitingResume = false;
      }
    } catch {
      this.playing = false;
      this._awaitingResume = false;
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
    this._ended = false;
    this._stop();
    this.onChange();
  }

  seek(to) {
    if (!Number.isFinite(to)) return;
    if (this.playing) {
      if (!this.loopRange() && this.duration > 0 && to >= this.duration - 0.05) {
        this.position = this.duration;
        this.playing = false;
        this._stop();
        this.onChange();
        return;
      }
      this.play(to);
    } else {
      this.position = clampTime(to, this.duration);
      this.onChange();
    }
  }

  _clearPending() {
    for (const timer of this._pendingTimers) clearTimeout(timer);
    this._pendingTimers.clear();
    for (const nodes of this._pendingNodes) {
      for (const { source } of nodes) disposeAudioNode(source, { stop: true });
      this._disconnectNodes(nodes);
    }
    this._pendingNodes.clear();
  }

  dispose() {
    this.pause();
    this._clearPending();
    for (const { gain, panner } of this.tracks) {
      disposeAudioNode(gain);
      disposeAudioNode(panner);
    }
    this.tracks = [];
    if (this.bus) {
      disposeAudioNode(this.bus);
      this.bus = null;
    }
    this.position = 0;
    this.rate = 1;
    this.loop = false;
    this.loopStart = null;
    this.loopEnd = null;
    this.mono = false;
    this._ended = false;
    this._awaitingResume = false;
    this._unbindRecovery?.();
    this._unbindRecovery = null;
    const ctx = this.ctx;
    this.ctx = null;
    try {
      const closed = ctx?.close?.();
      if (closed && typeof closed.catch === 'function') closed.catch(() => {});
    } catch {}
  }

  _disconnectNodes(nodes) {
    for (const { source, fade } of nodes) {
      disposeAudioNode(source);
      disposeAudioNode(fade);
    }
  }

  _stop(immediate = false) {
    this._awaitingResume = false;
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
    const now = finiteOr(ctx.currentTime, 0);
    const stopAt = now + 2 * FADE_S;
    for (const { source, fade, fadeStart } of nodes) {
      source.onended = null;
      if (typeof fade.gain.cancelAndHoldAtTime === 'function') {
        fade.gain.cancelAndHoldAtTime(now);
      } else {
        fade.gain.cancelScheduledValues(now);
        const cur = Math.max(0, Math.min(1, (now - fadeStart) / FADE_S));
        fade.gain.setValueAtTime(cur, now);
      }
      fade.gain.setTargetAtTime(0, now, FADE_S / 3);
      try { source.stop(stopAt); } catch {}
    }
    this._pendingNodes.add(nodes);
    const timer = setTimeout(() => {
      this._pendingTimers.delete(timer);
      this._pendingNodes.delete(nodes);
      this._disconnectNodes(nodes);
    }, Math.ceil(2.5 * FADE_S * 1000));
    this._pendingTimers.add(timer);
    /** @type {{ unref?: () => void }} */ (/** @type {unknown} */ (timer))?.unref?.();
  }
}
