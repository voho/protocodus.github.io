// @ts-check
// Plays every sound in the studio, one at a time.
//
// Sounds in the same group belong to the same recording, so switching between them keeps your
// place. A sound's timeline is 'raw' (the recording's own clock), 'aligned', 'cut' (after long pauses were
// shortened) or 'final' (an intro was added too), and the time map converts between them.

import { measureLoudness, verifyChunks } from './dsp/master-codec.js';
import {
  bindAudioRecovery, createAudioContext, disposeAudioNode, formatClock, resumeAudioContext, unlockAudioContext,
} from '../../assets/js/audio-tools.js';

const FADE_S = 0.012;
const MATCH_LIMIT = 10;
const WINDOW_S = 30;
const COMPARISON = { 'demo-after': 'demo-before', 'live-after': 'live-before', final: 'original' };

function* int16Chunks(pcm, scale = 1 / 32767) {
  const scratch = new Float32Array(65536);
  for (let pos = 0; pos < pcm.length; pos += scratch.length) {
    const count = Math.min(scratch.length, pcm.length - pos);
    for (let i = 0; i < count; i++) scratch[i] = pcm[pos + i] * scale;
    yield scratch.subarray(0, count);
  }
}

export function formatTime(seconds) {
  return formatClock(seconds, { showHours: true });
}

function levelOfMeter({ lufsDualMono, truePeakDb }) {
  return { level: 10 ** (lufsDualMono / 20), peak: 10 ** (truePeakDb / 20) };
}

export class StudioPlayer {
  constructor({ onChange, onTime }) {
    this.onChange = onChange;
    this.onTime = onTime;
    this.sources = new Map();
    this.map = { cuts: [], introS: 0 };
    this.active = null;
    this.playing = false;
    this.matchLoudness = true;
    this.position = 0; // seconds on the active source's own clock
    this.ctx = null;
    this.voice = null; // { nodes, gain, startedAt, offset }
    this.buffers = new Map();
    this._longWinKey = null;
    this._longWinBufs = new Map();
    this._fadeTimers = new Set();
    this.frame = null;
    this._unbindRecovery = null;
    this._disposed = false;
  }

  /**
   * audio: Float32Array or Int16Array. matchTo: with "same volume" on, the key of the sound this
   * one should be as loud as. levelOf: whose gain to borrow, for the sounds of a difference.
   * loops: starts over at the end.
   * @param {string} key
   * @param {{ audio: any, sr: number, group?: any, timeline?: string, matchTo?: any, levelOf?: any, loops?: boolean, meter?: any, scale?: any }} opts
   */
  add(key, { audio, sr, group = key, timeline = 'raw', matchTo = null, levelOf = key, loops = false, meter, scale }) {
    const wasActive = this.active === key;
    const at = this.time();
    const sampleScale = Number.isFinite(scale) && scale > 0
      ? scale
      : (audio instanceof Int16Array ? 1 / 32767 : 1);
    this.buffers.delete(key);
    if (this._longWinKey === key) this._clearLongWins();
    this.sources.set(key, { audio, sr, group, timeline, matchTo, levelOf, loops, duration: audio.length / sr,
      scale: sampleScale, level: meter && levelOfMeter(meter) });
    if (wasActive) {
      this.position = Math.min(at, this.duration());
      if (this.playing) this._start();
    } else {
      this._updateGain(); // the new sound may be the one to match
    }
    this.onChange();
  }

  remove(match) {
    for (const key of [...this.sources.keys()]) {
      if (!match(key)) continue;
      if (key === this.active) {
        this._stopTick();
        this._silence();
        this.playing = false;
        this.active = null;
        this.position = 0;
      }
      this.sources.delete(key);
      this.buffers.delete(key);
      if (this._longWinKey === key) this._clearLongWins();
    }
    this.onChange();
  }

  has(key) {
    return this.sources.has(key);
  }

  setTimeMap(map) {
    this.map = map;
  }

  duration(key = this.active) {
    return this.sources.get(key)?.duration || 0;
  }

  /** Position on the active source's clock. */
  time() {
    if (!this.playing || !this.voice) return this.position;
    const elapsed = Math.max(0, this.ctx.currentTime - this.voice.startedAt);
    const t = this.voice.offset + elapsed;
    const dur = this.duration();
    return this.sources.get(this.active)?.loops && dur ? t % dur : Math.min(t, dur);
  }

  /** The same moment on another source's clock, or null if it is a different recording. */
  timeOn(key) {
    const from = this.sources.get(this.active);
    const to = this.sources.get(key);
    if (!from || !to || from.group !== to.group) return null;
    const t = this.time();
    if (from.timeline === to.timeline) return t;
    const mapped = this._fromRaw(this._toRaw(t, from.timeline), to.timeline);
    return Math.max(0, Math.min(to.duration, mapped));
  }

  _fromRaw(t, timeline) {
    if (timeline === 'raw') return t;
    t += this.map.leadS || 0;
    if (timeline === 'aligned') return t;
    const introS = timeline === 'final' ? (this.map.introS || 0) : 0;
    let shift = 0;
    for (const cut of this.map.cuts || []) {
      if (t < cut.start) break;
      if (t < cut.end) return Math.max(0, cut.start - shift) + introS;
      shift += cut.shift;
    }
    return Math.max(0, t - shift) + introS;
  }

  _toRaw(t, timeline) {
    if (timeline === 'raw') return t;
    const lead = this.map.leadS || 0;
    if (timeline === 'aligned') return t - lead;
    let raw = Math.max(0, t - (timeline === 'final' ? (this.map.introS || 0) : 0));
    for (const cut of this.map.cuts || []) {
      if (raw < cut.start) break;
      raw += cut.shift;
    }
    return raw - lead;
  }

  /** Seconds on the clock that Before and After share: the recording's, behind any intro.
   * On it a pause that was cut is still there, so the same word is at the same place in both. */
  toShared(key, t) {
    const source = this.sources.get(key);
    if (!source) return t;
    const { group, timeline } = source;
    const { introS = 0, leadS = 0 } = this.map;
    if (group !== 'episode' || (timeline === 'final' && t < introS)) return t;
    return this._toRaw(t, timeline) + leadS + introS;
  }

  fromShared(key, s) {
    const source = this.sources.get(key);
    if (!source) return 0;
    const { group, timeline, duration } = source;
    const { introS = 0, leadS = 0 } = this.map;
    const own = group !== 'episode' || (timeline === 'final' && s < introS);
    return Math.max(0, Math.min(duration, own ? s : this._fromRaw(s - leadS - introS, timeline)));
  }

  /** The stretches of a sound between its cuts, and where each starts on the shared clock. */
  pieces(key) {
    const source = this.sources.get(key);
    if (!source) return [];
    const { timeline, duration } = source;
    if (timeline !== 'final') return [{ from: 0, to: duration, at: this.toShared(key, 0) }];
    const introS = this.map.introS || 0;
    const pieces = [];
    let from = 0;
    let shift = 0;
    for (const cut of this.map.cuts || []) {
      const to = cut.start - shift + introS;
      pieces.push({ from, to, at: from + shift });
      from = to;
      shift += cut.shift;
    }
    return [...pieces, { from, to: duration, at: from + shift }];
  }

  toggle(key = this.active) {
    if (this._disposed || !this.sources.has(key)) return;
    if (this.playing && key === this.active) this.pause();
    else this.play(key);
  }

  play(key, at) {
    if (this._disposed || !this.sources.has(key)) return;
    const safeAt = Number.isFinite(at) ? at : undefined;
    const t = safeAt ?? (key === this.active ? this.time() : this.timeOn(key) ?? 0);
    this.active = key;
    const dur = this.duration();
    const restartWindow = Math.min(0.05, dur * 0.1);
    this.position = dur > 0 && t >= dur - restartWindow ? 0 : Math.max(0, Math.min(dur, t));
    this.playing = true;
    this._start();
    this._tick();
    this.onChange();
  }

  pause() {
    if (!this.playing) return;
    this.position = this.time();
    this.playing = false;
    this._stopTick();
    this._silence();
    this.onChange();
  }

  seek(t) {
    if (!this.active || !Number.isFinite(t)) return;
    this.position = Math.max(0, Math.min(this.duration(), t));
    if (this.playing) this._start(true);
    this.onTime();
  }

  setMatchLoudness(on) {
    this.matchLoudness = on;
    this._updateGain();
    this.onChange();
  }

  _updateGain() {
    if (this.playing && this.voice && this.ctx && this.ctx.state !== 'closed') {
      const g = this._gain();
      const safe = Number.isFinite(g) && g >= 0 ? g : 1;
      this.voice.gain.gain.setTargetAtTime(safe, this.ctx.currentTime, 0.02);
    }
  }

  _gain() {
    const source = this.sources.get(this.active);
    if (!this.matchLoudness || !source?.matchTo) return 1;
    const level = this._level(source.levelOf);
    // While a cleanup is still running there is no finished version to match yet.
    let target = this._level(source.matchTo).level || 0.13;
    if (!level.level) return 1;
    // Both versions must be able to reach the common listening level.
    // If the original's peaks need more headroom, turn the result down too.
    for (const key of [source.matchTo, COMPARISON[source.matchTo]]) {
      const peer = this._level(key);
      if (peer.level) target = Math.min(target, peer.level * Math.min(MATCH_LIMIT, 0.97 / peer.peak));
    }
    const peak = Math.max(level.peak, this._level(this.active).peak, 1e-4);
    return Math.min(MATCH_LIMIT, target / level.level, 0.97 / peak);
  }

  _level(key) {
    const source = this.sources.get(key);
    if (!source) return { level: 0, peak: 0 };
    if (!source.level) {
      const meter = source.audio instanceof Int16Array
        ? verifyChunks(int16Chunks(source.audio, source.scale), source.sr, {}, source.audio.length)
        : measureLoudness(source.audio, source.sr);
      source.level = levelOfMeter(meter);
    }
    return source.level;
  }

  _pauseFromInterruption() {
    if (this._disposed || !this.playing) return;
    this.position = this.time();
    this.playing = false;
    this._stopTick();
    this._silence();
    this.onChange();
  }

  /** @param {AudioContextState | 'interrupted' | undefined} [state] */
  _handleStateChange(state = this.ctx?.state) {
    if (this._disposed) return;
    if (state === 'closed') {
      this._unbindContext();
      this._stopTick();
      const pendingVoice = this.voice;
      this.voice = null;
      this._detachNodes(pendingVoice);
      this.ctx = null;
      this.buffers.clear();
      this._clearLongWins();
      this.playing = false;
      this.position = 0;
      this.onChange();
      return;
    }
    if (this.playing && (state === 'interrupted' || (state === 'suspended' && !this._awaitingResume))) {
      this._pauseFromInterruption();
    }
  }

  _bindContext(ctx) {
    this._unbindContext();
    this._unbindRecovery = bindAudioRecovery(ctx, {
      onStateChange: (/** @type {AudioContextState | 'interrupted' | undefined} */ state) => this._handleStateChange(state),
      shouldResume: () => !this._disposed && this.playing,
    });
  }

  _unbindContext() {
    this._unbindRecovery?.();
    this._unbindRecovery = null;
  }

  _detachNodes(voice) {
    if (!voice) return;
    for (const node of voice.nodes) disposeAudioNode(node);
    voice.nodes.clear();
    disposeAudioNode(voice.gain);
  }

  /** Browsers allow sound only from a click, so call this before waiting for anything. */
  unlock() {
    if (this._disposed) return;
    if (this.ctx && this.ctx.state === 'closed') {
      this._unbindContext();
      this.ctx = null;
      this.buffers.clear();
      this._clearLongWins();
    }
    if (!this.ctx) {
      const Ctor = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
      this.ctx = Ctor ? new Ctor() : createAudioContext();
      if (!this.ctx) return;
      this._bindContext(this.ctx);
    }
    // Resumes after a phone call or a locked screen too, not only the first time.
    // Always routes through shared helpers so audioSession.type stays 'playback'.
    const ctx = this.ctx;
    const state = /** @type {AudioContextState | 'interrupted'} */ (ctx.state);
    this._awaitingResume = true;
    const run = state === 'interrupted' ? resumeAudioContext(ctx) : unlockAudioContext(ctx);
    run.then((ok) => {
      if (this.ctx === ctx) this._awaitingResume = false;
      if (!ok && this.ctx === ctx && ctx.state !== 'running' && this.playing) this._pauseFromInterruption();
    }, () => {
      if (this.ctx === ctx) this._awaitingResume = false;
    });
  }

  dispose() {
    this._disposed = true;
    this._stopTick();
    const pendingVoice = this.voice;
    this._silence();
    this._detachNodes(pendingVoice);
    this.playing = false;
    this.buffers.clear();
    this._clearLongWins();
    for (const { timer, voice } of this._fadeTimers) {
      clearTimeout(timer);
      this._detachNodes(voice);
    }
    this._fadeTimers.clear();
    this.sources.clear();
    this.active = null;
    this.position = 0;
    const ctx = this.ctx;
    this.ctx = null;
    this._unbindContext();
    try { ctx?.close?.(); } catch { /* ignore */ }
  }

  _buffer(source, start, end) {
    const buffer = this.ctx.createBuffer(1, end - start, source.sr);
    const out = buffer.getChannelData(0);
    if (source.audio instanceof Int16Array) {
      const scale = source.scale;
      for (let i = 0; i < out.length; i++) out[i] = source.audio[start + i] * scale;
    } else {
      out.set(source.audio.subarray(start, end));
    }
    return buffer;
  }

  _clearLongWins() {
    this._longWinKey = null;
    this._longWinBufs.clear();
  }

  _start(reuseWindow = false) {
    this.unlock();
    if (!this.ctx) {
      this._silence();
      this.playing = false;
      this._stopTick();
      return;
    }
    const source = this.sources.get(this.active);
    const { audio, sr, loops } = source;
    if (!audio.length) {
      this._silence();
      this.playing = false;
      this.position = 0;
      this._stopTick();
      return;
    }
    if (this.position >= source.duration) {
      if (loops) {
        this.position = 0;
      } else {
        this._silence();
        this.playing = false;
        this.position = source.duration;
        this._stopTick();
        this.onChange();
        return;
      }
    }
    const window = sr * WINDOW_S;
    const long = audio.length > 3 * window;
    if (long && this._longWinKey !== this.active) {
      this._clearLongWins();
      this._longWinKey = this.active;
    }
    const rawLevel = this._gain();
    const level = Number.isFinite(rawLevel) && rawLevel >= 0 ? rawLevel : 1;
    const gain = this.ctx.createGain();
    gain.connect(this.ctx.destination);
    const nodes = new Set();
    let pos = long ? Math.min(audio.length - 1, Math.round(this.position * sr)) : 0;
    const offset = long ? pos / sr : this.position;
    const voice = { nodes, gain, offset };
    const findLongWin = (at) => {
      for (const entry of this._longWinBufs.values()) {
        if (at >= entry.start && at < entry.end) return entry;
      }
      return null;
    };
    const cacheLongWin = (entry) => {
      this._longWinBufs.delete(entry.start);
      this._longWinBufs.set(entry.start, entry);
      if (this._longWinBufs.size > 2) this._longWinBufs.delete(this._longWinBufs.keys().next().value);
    };
    const prepare = () => {
      const node = this.ctx.createBufferSource();
      let buffer;
      let bufEnd;
      let bufOffset = 0;
      const hit = long && reuseWindow ? findLongWin(pos) : null;
      if (hit) {
        buffer = hit.buffer;
        bufEnd = hit.end;
        bufOffset = pos - hit.start;
      } else {
        const bufStart = pos;
        bufEnd = Math.min(audio.length, long ? pos + window : audio.length);
        buffer = !long ? this.buffers.get(this.active) : null;
        if (!buffer) buffer = this._buffer(source, bufStart, bufEnd);
        if (long) cacheLongWin({ start: bufStart, end: bufEnd, buffer });
        if (!long) {
          // Keep only the most recent A/B pair, even when auditioning every stage.
          this.buffers.delete(this.active);
          this.buffers.set(this.active, buffer);
          if (this.buffers.size > 2) this.buffers.delete(this.buffers.keys().next().value);
        }
      }
      node.buffer = buffer;
      node.loop = !long && loops;
      node.connect(gain);
      nodes.add(node);
      pos = bufEnd === audio.length && loops ? 0 : bufEnd;
      node.onended = () => {
        nodes.delete(node);
        disposeAudioNode(node);
        if (this.voice !== voice) return;
        queueNext();
        if (nodes.size) return;
        disposeAudioNode(voice.gain);
        this.playing = false;
        this.position = 0;
        this.voice = null;
        this._stopTick();
        this.onChange();
      };
      return { node, bufOffset };
    };
    // Two scheduled buffers cover long episodes. Schedule in sample frames
    // on the audio clock, independent of UI timers or tab visibility.
    let queued = 0;
    const queueNext = () => {
      if (!long || pos === audio.length) return;
      let next;
      try {
        const prepared = prepare();
        next = prepared.node;
        next.start(voice.startedAt + queued / sr, prepared.bufOffset / sr);
        queued += next.buffer.length - prepared.bufOffset;
      } catch {
        if (next) {
          nodes.delete(next);
          disposeAudioNode(next);
        }
        if (this.voice === voice && !nodes.size) {
          this.voice = null;
          disposeAudioNode(voice.gain);
          this.playing = false;
          this._stopTick();
          this.onChange();
        }
      }
    };
    this._silence();
    const now = this.ctx.currentTime;
    try {
      const { node: first, bufOffset } = prepare();
      queued = first.buffer.length - (long ? bufOffset : 0);
      this.voice = voice;
      voice.startedAt = now;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(level, now + FADE_S);
      first.start(now, long ? bufOffset / sr : offset);
      queueNext();
    } catch {
      if (this.voice === voice) this.voice = null;
      this._detachNodes(voice);
      this.playing = false;
      this._stopTick();
      this.onChange();
    }
  }

  _silence() {
    const { voice } = this;
    if (!voice) return;
    this.voice = null;
    if (!this.ctx || this.ctx.state === 'closed') {
      this._detachNodes(voice);
      return;
    }
    const now = this.ctx.currentTime;
    try {
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setTargetAtTime(0, now, FADE_S / 3);
      for (const node of voice.nodes) {
        try { node.stop(now + FADE_S * 2); } catch { /* already ended or unstarted */ }
      }
    } catch {
      this._detachNodes(voice);
      return;
    }
    const entry = { timer: null, voice };
    entry.timer = setTimeout(() => {
      this._fadeTimers.delete(entry);
      this._detachNodes(voice);
    }, Math.ceil(FADE_S * 3000));
    entry.timer?.unref?.();
    this._fadeTimers.add(entry);
  }

  _stopTick() {
    if (this.frame !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.frame);
    }
    this.frame = null;
  }

  _tick() {
    this._stopTick();
    if (typeof requestAnimationFrame !== 'function') return;
    const step = () => {
      if (!this.playing) {
        this.frame = null;
        return;
      }
      this.onTime();
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }
}
