// Plays every sound in the studio through one transport.
//
// Sounds in the same group belong to the same recording, so switching between them keeps your
// place. A sound's timeline is 'raw' (the recording's own clock), 'aligned', 'cut' (after long pauses were
// shortened) or 'final' (an intro was added too), and the time map converts between them.

import { measureLoudness } from './dsp/master-codec.js';

const FADE_S = 0.012;
const MATCH_LIMIT = 10;
const WINDOW_S = 30;
const COMPARISON = { 'demo-after': 'demo-before', 'live-after': 'live-before', final: 'original' };

export function formatTime(seconds) {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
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
    this.loop = false;
    this.matchLoudness = true;
    this.position = 0; // seconds on the active source's own clock
    this.ctx = null;
    this.voice = null; // { nodes, gain, startedAt, offset }
    this.buffers = new Map();
  }

  /**
   * audio: Float32Array or Int16Array. label and detail say what it is, inks are its colors
   * for quiet and for loud sound, each [r, g, b]. matchTo: with "same volume" on, the key of the sound this
   * one should be as loud as. levelOf: whose gain to borrow, for the sounds of a difference.
   * loops: starts over at the end even when Loop is off.
   */
  add(key, { audio, sr, label, detail = '', inks, group = key, timeline = 'raw', matchTo = null, levelOf = key, loops = false, meter }) {
    const wasActive = this.active === key;
    const at = this.time();
    this.buffers.delete(key);
    this.sources.set(key, { audio, sr, label, detail, inks, group, timeline, matchTo, levelOf, loops, duration: audio.length / sr,
      level: meter && levelOfMeter(meter) });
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
        this._silence();
        this.playing = false;
        this.active = null;
        this.position = 0;
      }
      this.sources.delete(key);
      this.buffers.delete(key);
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
    return this._loops() && dur ? t % dur : Math.min(t, dur);
  }

  /** The same moment on another source's clock, or null if it is a different recording. */
  timeOn(key) {
    const from = this.sources.get(this.active);
    const to = this.sources.get(key);
    if (!from || !to || from.group !== to.group) return null;
    const t = this.time();
    if (from.timeline === to.timeline) return t;
    return this._fromRaw(this._toRaw(t, from.timeline), to.timeline);
  }

  _fromRaw(t, timeline) {
    if (timeline === 'raw') return t;
    t += this.map.leadS || 0;
    if (timeline === 'aligned') return t;
    const introS = timeline === 'final' ? this.map.introS : 0;
    let shift = 0;
    for (const cut of this.map.cuts) {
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
    let raw = Math.max(0, t - (timeline === 'final' ? this.map.introS : 0));
    for (const cut of this.map.cuts) {
      if (raw < cut.start) break;
      raw += cut.shift;
    }
    return raw - lead;
  }

  /** Seconds on the clock that Before and After share: the recording's, behind any intro.
   * On it a pause that was cut is still there, so the same word is at the same place in both. */
  toShared(key, t) {
    const { group, timeline } = this.sources.get(key);
    const { introS, leadS = 0 } = this.map;
    if (group !== 'episode' || (timeline === 'final' && t < introS)) return t;
    return this._toRaw(t, timeline) + leadS + introS;
  }

  fromShared(key, s) {
    const { group, timeline, duration } = this.sources.get(key);
    const { introS, leadS = 0 } = this.map;
    const own = group !== 'episode' || (timeline === 'final' && s < introS);
    return Math.max(0, Math.min(duration, own ? s : this._fromRaw(s - leadS - introS, timeline)));
  }

  /** The stretches of a sound between its cuts, and where each starts on the shared clock. */
  pieces(key) {
    const { timeline, duration } = this.sources.get(key);
    if (timeline !== 'final') return [{ from: 0, to: duration, at: this.toShared(key, 0) }];
    const pieces = [];
    let from = 0;
    let shift = 0;
    for (const cut of this.map.cuts) {
      const to = cut.start - shift + this.map.introS;
      pieces.push({ from, to, at: from + shift });
      from = to;
      shift += cut.shift;
    }
    return [...pieces, { from, to: duration, at: from + shift }];
  }

  toggle(key = this.active) {
    if (!this.sources.has(key)) return;
    if (this.playing && key === this.active) this.pause();
    else this.play(key);
  }

  play(key, at) {
    if (!this.sources.has(key)) return;
    const t = at ?? (key === this.active ? this.position : this.timeOn(key) ?? 0);
    this.active = key;
    this.position = t >= this.duration() - 0.05 ? 0 : Math.max(0, t);
    this.playing = true;
    this._start();
    this._tick();
    this.onChange();
  }

  pause() {
    if (!this.playing) return;
    this.position = this.time();
    this.playing = false;
    this._silence();
    this.onChange();
  }

  seek(t) {
    if (!this.active) return;
    this.position = Math.max(0, Math.min(this.duration(), t));
    if (this.playing) this._start();
    this.onTime();
  }

  skip(delta) {
    this.seek(this.time() + delta);
  }

  setLoop(loop) {
    this.position = this.time();
    this.loop = loop;
    if (this.playing) this._start();
    this.onChange();
  }

  setMatchLoudness(on) {
    this.matchLoudness = on;
    this._updateGain();
    this.onChange();
  }

  _updateGain() {
    if (this.playing) this.voice.gain.gain.setTargetAtTime(this._gain(), this.ctx.currentTime, 0.02);
  }

  _loops() {
    return this.loop || Boolean(this.sources.get(this.active)?.loops);
  }

  _gain() {
    const source = this.sources.get(this.active);
    if (!this.matchLoudness || !source.matchTo) return 1;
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
      const pcm = source.audio instanceof Int16Array
        ? Float32Array.from(source.audio, v => v / 32767) : source.audio;
      source.level = levelOfMeter(measureLoudness(pcm, source.sr));
    }
    return source.level;
  }

  /** Browsers allow sound only from a click, so call this before waiting for anything. */
  unlock() {
    this.ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    // Resumes after a phone call or a locked screen too, not only the first time.
    if (this.ctx.state !== 'running') this.ctx.resume();
  }

  _buffer(source, start, end) {
    const buffer = this.ctx.createBuffer(1, end - start, source.sr);
    const out = buffer.getChannelData(0);
    if (source.audio instanceof Int16Array) {
      for (let i = 0; i < out.length; i++) out[i] = source.audio[start + i] / 32767;
    } else {
      out.set(source.audio.subarray(start, end));
    }
    return buffer;
  }

  _start() {
    this.unlock();
    const source = this.sources.get(this.active);
    const { audio, sr } = source;
    const window = sr * WINDOW_S;
    const long = audio.length > 3 * window;
    const loop = this._loops();
    const level = this._gain();
    const gain = this.ctx.createGain();
    gain.connect(this.ctx.destination);
    const nodes = new Set();
    if (this.position >= source.duration) this.position = 0;
    let pos = long ? Math.min(audio.length - 1, Math.round(this.position * sr)) : 0;
    const offset = long ? pos / sr : this.position;
    const voice = { nodes, gain, offset };
    const prepare = () => {
      const end = Math.min(audio.length, long ? pos + window : audio.length);
      const node = this.ctx.createBufferSource();
      let buffer = this.buffers.get(this.active);
      if (!buffer) buffer = this._buffer(source, pos, end);
      if (!long) {
        // Keep only the most recent A/B pair, even when auditioning every stage.
        this.buffers.delete(this.active);
        this.buffers.set(this.active, buffer);
        if (this.buffers.size > 2) this.buffers.delete(this.buffers.keys().next().value);
      }
      node.buffer = buffer;
      node.loop = !long && loop;
      node.connect(gain);
      nodes.add(node);
      pos = end === audio.length && loop ? 0 : end;
      node.onended = () => {
        nodes.delete(node);
        if (this.voice !== voice) return;
        queueNext();
        if (nodes.size) return;
        this.playing = false;
        this.position = 0;
        this.voice = null;
        this.onChange();
      };
      return node;
    };
    // Two scheduled buffers cover long episodes. Schedule in sample frames
    // on the audio clock, independent of UI timers or tab visibility.
    let queued = 0;
    const queueNext = () => {
      if (!long || pos === audio.length) return;
      const next = prepare();
      next.start(voice.startedAt + queued / sr);
      queued += next.buffer.length;
    };
    const first = prepare();
    queued = first.buffer.length;
    this._silence();
    const now = this.ctx.currentTime;
    this.voice = voice;
    voice.startedAt = now;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(level, now + FADE_S);
    first.start(now, long ? 0 : offset);
    queueNext();
  }

  _silence() {
    const { voice } = this;
    if (!voice) return;
    this.voice = null;
    const now = this.ctx.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setTargetAtTime(0, now, FADE_S / 3);
    for (const node of voice.nodes) node.stop(now + FADE_S * 2);
  }

  _tick() {
    cancelAnimationFrame(this.frame);
    const step = () => {
      if (!this.playing) return;
      this.onTime();
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }
}
