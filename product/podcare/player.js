// Plays every sound in the studio through one transport.
//
// Sounds in the same group belong to the same recording, so switching between them keeps your
// place. A sound's timeline is 'raw' (the recording's own clock), 'cut' (after long pauses were
// shortened) or 'final' (an intro was added too), and the time map converts between them.

const FADE_S = 0.012;
const MATCH_LIMIT = 10;

export function formatTime(seconds) {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

/** Level of the speech, ignoring everything quieter than -45 dBFS, and the peak. */
function measure(audio) {
  const scale = audio instanceof Int16Array ? 1 / 32767 : 1;
  let sum = 0;
  let count = 0;
  let peak = 0;
  for (let i = 0; i < audio.length; i++) {
    const a = Math.abs(audio[i]) * scale;
    if (a > peak) peak = a;
    if (a >= 0.0056) {
      sum += a * a;
      count++;
    }
  }
  return { rms: count ? Math.sqrt(sum / count) : 0, peak };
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
    this.voice = null; // { node, gain, startedAt, offset }
  }

  /**
   * audio: Float32Array or Int16Array. label and detail say what it is, ink is its color as
   * [r, g, b]. matchTo: with "same volume" on, the key of the sound this
   * one should be as loud as. levelOf: whose gain to borrow, for the "removed" sounds.
   * loops: starts over at the end even when Loop is off.
   */
  add(key, { audio, sr, label, detail = '', ink, group = key, timeline = 'raw', matchTo = null, levelOf = key, loops = false }) {
    const wasActive = this.active === key;
    const at = this.time();
    this.sources.set(key, { audio, sr, label, detail, ink, group, timeline, matchTo, levelOf, loops, duration: audio.length / sr });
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
    let raw = Math.max(0, t - (timeline === 'final' ? this.map.introS : 0));
    for (const cut of this.map.cuts) {
      if (raw < cut.start) break;
      raw += cut.shift;
    }
    return raw;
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
    this.position = t >= this.duration() - 0.05 ? 0 : t;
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
    const target = this._level(source.matchTo).rms || 0.13;
    if (!level.rms) return 1;
    const peak = Math.max(level.peak, this._level(this.active).peak, 1e-4);
    return Math.min(MATCH_LIMIT, target / level.rms, 0.99 / peak);
  }

  _level(key) {
    const source = this.sources.get(key);
    if (!source) return { rms: 0, peak: 0 };
    source.level ||= measure(source.audio);
    return source.level;
  }

  /** Browsers allow sound only from a click, so call this before waiting for anything. */
  unlock() {
    this.ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    // Resumes after a phone call or a locked screen too, not only the first time.
    if (this.ctx.state !== 'running') this.ctx.resume();
  }

  _start() {
    this.unlock();
    const source = this.sources.get(this.active);
    if (!source.buffer) {
      source.buffer = this.ctx.createBuffer(1, source.audio.length, source.sr);
      const out = source.buffer.getChannelData(0);
      if (source.audio instanceof Int16Array) {
        for (let i = 0; i < out.length; i++) out[i] = source.audio[i] / 32767;
      } else {
        out.set(source.audio);
      }
    }
    this._silence();
    const now = this.ctx.currentTime;
    const node = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    node.buffer = source.buffer;
    node.loop = this._loops();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(this._gain(), now + FADE_S);
    node.connect(gain).connect(this.ctx.destination);
    node.start(now, this.position);
    // onended also fires when the tab is in the background, where animation frames stop.
    node.onended = () => {
      if (this.voice?.node !== node) return;
      this.playing = false;
      this.position = 0;
      this.voice = null;
      this.onChange();
    };
    this.voice = { node, gain, startedAt: now, offset: this.position };
  }

  _silence() {
    const { voice } = this;
    if (!voice) return;
    this.voice = null;
    const now = this.ctx.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setTargetAtTime(0, now, FADE_S / 3);
    voice.node.stop(now + FADE_S * 2);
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
