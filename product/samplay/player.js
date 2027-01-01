// @ts-check
// Plays one of the four generated samples at a time, with optional seamless looping and seek.
import { bindAudioRecovery, createAudioContext, disposeAudioNode, resumeAudioContext, unlockAudioContext } from '../../assets/js/audio-tools.js';

const FADE_S = 0.008;

/** Converts audition semitones (-12..+12) to WebAudio playbackRate. */
export function semitonesToRate(semitones) {
  const st = Number.isFinite(semitones) ? Math.max(-12, Math.min(12, semitones)) : 0;
  return 2 ** (st / 12);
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
    this._disposed = false;
    this._pendingTimers = new Set();
    this._pendingNodes = new Set();
    this._unbindRecovery = null;
    this._onVisibility = () => this._handleVisibility();
    this._onStateChange = () => this._handleStateChange();
    const doc = this.env.document ?? globalThis.document;
    doc?.addEventListener?.('visibilitychange', this._onVisibility);
  }

  get context() {
    if (this.ctx?.state === 'closed') {
      this._unbindRecovery?.();
      this._unbindRecovery = null;
      this.ctx = null;
    }
    if (!this.ctx) {
      const factory = this.env.createContext || (() => createAudioContext());
      this.ctx = factory();
      if (this.ctx) {
        this._unbindRecovery = bindAudioRecovery(this.ctx, {
          onStateChange: this._onStateChange,
          shouldResume: (state) => state === 'interrupted' || (state === 'suspended' && (this.playing || this._interrupted)),
        });
      }
    }
    return this.ctx;
  }

  _resumeSafe() {
    if (!this.ctx) return Promise.resolve();
    const state = this.ctx.state;
    if (state !== 'suspended' && state !== 'interrupted') return Promise.resolve();
    return resumeAudioContext(this.ctx).then(() => {});
  }

  _elapsedPosition(index) {
    if (index !== this.activeIndex || !this.ctx) return this.position;
    const duration = this.durationOf(index);
    const elapsed = Math.max(0, this.ctx.currentTime - this.startedAt) * this.rate;
    const pos = this.position + elapsed;
    return this.loop && duration > 0 ? pos % duration : Math.min(duration, pos);
  }

  _handleStateChange() {
    if (this._disposed || !this.ctx) return;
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
    } else if (state === 'suspended') {
      if (this.playing) {
        this.position = this._elapsedPosition(this.activeIndex);
        this.playing = false;
        this._stopNode(true);
        this.onChange();
      }
    } else if (state === 'closed') {
      this._interrupted = false;
      this._unbindRecovery?.();
      this._unbindRecovery = null;
      this.ctx = null;
      if (this.playing || this.node) {
        this.playing = false;
        this.position = 0;
        this._stopNode(true);
        this.onChange();
      }
    }
  }

  async _handleVisibility() {
    if (this._disposed) return;
    const doc = this.env.document ?? globalThis.document;
    if (doc?.visibilityState !== 'visible' || !this.ctx) return;
    if (this.ctx.state !== 'suspended' && this.ctx.state !== 'interrupted') {
      if (this.ctx.state === 'closed' && this.playing) {
        this._interrupted = false;
        this.playing = false;
        this.position = 0;
        this._stopNode(true);
        this.onChange();
      }
      return;
    }
    if (!this.playing && !this._interrupted) return;
    const ctx = this.ctx;
    const node = this.node;
    const activeIndex = this.activeIndex;
    await this._resumeSafe();
    if (this._disposed || this.ctx !== ctx) return;
    if (this.node !== node || this.activeIndex !== activeIndex) return;
    if (ctx.state !== 'running' && this.playing) {
      this.position = this.timeOf(this.activeIndex);
      this.playing = false;
      this._stopNode();
      this.onChange();
    } else if (ctx.state === 'running') {
      if (this._interrupted && this.playing) this.startedAt = ctx.currentTime;
      this._interrupted = false;
      this.onChange();
    }
  }

  setBuffers(buffers) {
    this.stop();
    this.buffers = buffers;
    this.loopBuffers = [];
    this.onChange();
  }

  setBuffer(index, buffer, loopBuffer = null) {
    this.buffers[index] = buffer;
    this.loopBuffers[index] = loopBuffer;
    if (this.activeIndex === index) {
      if (this.playing) this.stop();
      else if (!buffer || !(buffer.duration > 0)) this.position = 0;
      else this.position = Math.min(this.position, buffer.duration);
    }
    this.onChange();
  }

  _bufferFor(index) {
    if (this.loop && this.loopBuffers[index]) return this.loopBuffers[index];
    return this.buffers[index];
  }

  setLoop(value) {
    const next = Boolean(value);
    if (this.loop === next) return;
    const currentAt = this.playing && this.activeIndex >= 0 ? this.timeOf(this.activeIndex) : this.position;
    this.loop = next;
    if (this.node) {
      const target = this._bufferFor(this.activeIndex);
      const wrappedSameBuf = !this.loop && this.playing && this.ctx && target
        && (this.position + Math.max(0, this.ctx.currentTime - this.startedAt) * this.rate) >= target.duration;
      if (target && this.playing && (this.node.source.buffer !== target || wrappedSameBuf)) {
        if (!this.loop && currentAt >= Math.max(0, target.duration - 0.03)) {
          this.position = Math.min(target.duration, currentAt);
          this.playing = false;
          this._stopNode();
          this.onChange();
          return;
        }
        this.play(this.activeIndex, currentAt);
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
    if (Math.abs(st - this.semitones) === 0) return;
    const nextRate = semitonesToRate(st);
    if (this.playing && this.ctx && !this._interrupted) {
      this.position = this._elapsedPosition(this.activeIndex);
      this.startedAt = Math.max(this.startedAt, this.ctx.currentTime);
    }
    this.semitones = st;
    this.rate = nextRate;
    if (this.node?.source?.playbackRate) {
      const when = Math.max(this.startedAt, this.ctx?.currentTime ?? 0);
      if (Number.isFinite(when) && Number.isFinite(nextRate)) {
        if (typeof this.node.source.playbackRate.setValueAtTime === 'function' && this.ctx) {
          this.node.source.playbackRate.setValueAtTime(nextRate, when);
        } else {
          this.node.source.playbackRate.value = nextRate;
        }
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
    if (this._disposed) return;
    if (this.activeIndex === index && this.playing) {
      this.pause();
      return;
    }
    this.env.prepareBuffer?.(index);
    if (!this.buffers[index]) return;
    if (this.activeIndex === index) {
      this.play(index, this.position);
    } else {
      this.play(index, 0);
    }
  }

  play(index, from = 0) {
    if (this._disposed) return;
    this.env.prepareBuffer?.(index);
    const buffer = this._bufferFor(index);
    if (!buffer || !(buffer.duration > 0)) return;
    if (this.env.navigator) {
      try {
        if (this.env.navigator.audioSession && this.env.navigator.audioSession.type !== 'playback') {
          this.env.navigator.audioSession.type = 'playback';
        }
      } catch {
        // Read-only or unsupported audioSession must never block playback.
      }
    }
    const { context } = this;
    if (!context) return;
    const unlockPromise = context.state !== 'running' ? unlockAudioContext(context) : null;
    if (!unlockPromise) this._resumeSafe();
    this._stopNode();
    this._interrupted = false;
    this.activeIndex = index;
    const safeFrom = Number.isFinite(from) ? from : 0;
    const endGuard = Math.max(0, buffer.duration - 0.03);
    this.position = this.loop
      ? (safeFrom >= buffer.duration ? 0 : Math.max(0, safeFrom))
      : (safeFrom >= endGuard ? 0 : Math.max(0, safeFrom));
    const now = Number.isFinite(context.currentTime) ? context.currentTime : 0;
    this.startedAt = now + 0.015;

    let fade;
    let source;
    try {
      fade = context.createGain();
      fade.gain.value = 0;
      fade.gain.setValueAtTime(0, now);
      fade.gain.setValueAtTime(0, this.startedAt);
      fade.gain.linearRampToValueAtTime(1, this.startedAt + FADE_S);
      fade.connect(context.destination);

      source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = this.loop;
      source.loopEnd = buffer.duration;
      if (source.playbackRate && Number.isFinite(this.rate)) source.playbackRate.value = this.rate;
      source.connect(fade);
    } catch (err) {
      console.warn?.('SamplePlayer setup failed:', err);
      if (source) this._disconnectNode({ source, fade });
      else if (fade) { try { fade.disconnect(); } catch {} }
      this.playing = false;
      this.onChange();
      return;
    }
    const node = { source, fade, fadeStart: this.startedAt, timer: null };
    source.onended = () => {
      if (node.timer) {
        clearTimeout(node.timer);
        this._pendingTimers.delete(node.timer);
        node.timer = null;
      }
      this._pendingNodes.delete(node);
      this._disconnectNode(node);
      if (this.node !== node) return;
      this.node = null;
      this.playing = false;
      this.position = 0;
      this.onChange();
    };
    try {
      source.start(this.startedAt, this.position);
    } catch (err) {
      console.warn?.('SamplePlayer start failed:', err);
      this._disconnectNode(node);
      this.playing = false;
      this.onChange();
      return;
    }
    this.node = node;
    this.playing = true;
    this.onChange();
    if (unlockPromise) {
      unlockPromise.then((ok) => {
        if (!ok && !this._disposed && this.node === node && this.playing) {
          this.position = this.timeOf(this.activeIndex);
          this.playing = false;
          this._stopNode(true);
          this.onChange();
        }
      });
    }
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
    if (this._disposed) return;
    const duration = this.durationOf(index);
    if (!duration) return;
    const safeTo = Number.isFinite(to) ? to : 0;
    const clamped = Math.max(0, Math.min(duration, safeTo));
    const endGuard = Math.max(0, duration - 0.03);
    if (this.activeIndex === index && this.playing) {
      if (!this.loop && clamped >= endGuard) {
        this._stopNode();
        this.playing = false;
        this.position = clamped;
        this.onChange();
      } else {
        this.play(index, clamped);
      }
    } else {
      if (this.playing) this._stopNode();
      this.playing = false;
      this.activeIndex = index;
      this.position = clamped;
      this.onChange();
    }
  }

  _disconnectNode({ source, fade }) {
    disposeAudioNode(source);
    disposeAudioNode(fade);
  }

  _stopNode(immediate = false) {
    if (!this.node) return;
    const node = this.node;
    const { source, fade, fadeStart } = node;
    this.node = null;
    const ctx = this.ctx;
    if (immediate || !ctx || (ctx.state && ctx.state !== 'running')) {
      try { source.stop(0); } catch {}
      this._disconnectNode(node);
      return;
    }
    const now = ctx.currentTime;
    try {
      if (typeof fade.gain.cancelAndHoldAtTime === 'function') {
        fade.gain.cancelAndHoldAtTime(now);
      } else {
        fade.gain.cancelScheduledValues(now);
        const cur = Math.max(0, Math.min(1, (now - fadeStart) / FADE_S));
        fade.gain.setValueAtTime(cur, now);
      }
      fade.gain.setTargetAtTime(0, now, FADE_S / 3);
      source.stop(now + 2 * FADE_S);
    } catch {
      // Source may have already stopped.
    }
    this._pendingNodes.add(node);
    const timer = setTimeout(() => {
      node.timer = null;
      this._pendingTimers.delete(timer);
      this._pendingNodes.delete(node);
      this._disconnectNode(node);
    }, Math.ceil((2 * FADE_S + 0.05) * 1000));
    node.timer = timer;
    this._pendingTimers.add(timer);
    /** @type {{ unref?: () => void }} */ (/** @type {unknown} */ (timer))?.unref?.();
  }

  dispose() {
    this._disposed = true;
    this.playing = false;
    this.position = 0;
    this.activeIndex = -1;
    this._stopNode(true);
    for (const timer of this._pendingTimers) clearTimeout(timer);
    this._pendingTimers.clear();
    for (const node of this._pendingNodes) {
      node.timer = null;
      disposeAudioNode(node.source, { stop: true });
      disposeAudioNode(node.fade);
    }
    this._pendingNodes.clear();
    this.buffers = [];
    this.loopBuffers = [];
    const doc = this.env.document ?? globalThis.document;
    doc?.removeEventListener?.('visibilitychange', this._onVisibility);
    this._unbindRecovery?.();
    this._unbindRecovery = null;
    const ctx = this.ctx;
    this.ctx = null;
    try {
      const closed = ctx?.close?.();
      if (closed && typeof closed.catch === 'function') closed.catch(() => {});
    } catch {}
  }
}
