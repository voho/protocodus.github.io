// Web Audio sample-accurate A/B player + high-DPI Canvas waveform viewer.

export function formatTime(seconds) {
  const s = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalTenths = Math.round(s * 10);
  const mins = Math.floor(totalTenths / 600);
  const secs = Math.floor((totalTenths % 600) / 10);
  const tenths = totalTenths % 10;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function activeRmsAndPeak(audio) {
  if (!audio || !audio.length) return { rms: 0, peak: 0 };
  const floor = 0.001778; // -55 dBFS
  let sumSq = 0;
  let count = 0;
  let peak = 0;
  for (let i = 0; i < audio.length; i++) {
    const v = audio[i];
    const a = v < 0 ? -v : v;
    if (a > peak) peak = a;
    if (a >= floor) {
      sumSq += v * v;
      count++;
    }
  }
  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
  return { rms, peak };
}

function computePeaks(audio, numBins = 700) {
  const min = new Float32Array(numBins);
  const max = new Float32Array(numBins);
  const rms = new Float32Array(numBins);
  if (!audio || !audio.length) return { min, max, rms };
  const n = audio.length;
  const step = n / numBins;
  for (let b = 0; b < numBins; b++) {
    const i0 = Math.floor(b * step);
    const i1 = Math.min(n, Math.max(i0 + 1, Math.floor((b + 1) * step)));
    let lo = 1;
    let hi = -1;
    let sq = 0;
    for (let i = i0; i < i1; i++) {
      const v = audio[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
      sq += v * v;
    }
    min[b] = lo;
    max[b] = hi;
    rms[b] = Math.sqrt(sq / (i1 - i0));
  }
  return { min, max, rms };
}

export class StudioPlayer {
  constructor({ onTimeUpdate, onStateChange } = {}) {
    this.onTimeUpdate = onTimeUpdate || (() => {});
    this.onStateChange = onStateChange || (() => {});
    this.ctx = null;
    this.buffers = new Map(); // key: 'original' | 'processed' | 'snapshot:<id>'
    this.stats = new Map();   // key -> { rms, peak, duration }
    this.rawArrays = new Map(); // key -> { audio, sr }
    this.sourceNodes = [];
    this.gainNodes = new Map();
    this.activeSource = 'processed'; // 'original' | 'processed' | 'snapshot:<id>'
    this.loudnessMatch = true;
    this.loop = false;
    this.playing = false;
    this.startedAtCtxTime = 0;
    this.offsetS = 0;
    this.rafId = null;
    this.matchGainA = 1;
    this.matchGainDb = 0;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  _buildBuffer(key, audio, sr) {
    if (!audio || !audio.length || !sr) return;
    this.rawArrays.set(key, { audio, sr });
    this.stats.set(key, { ...activeRmsAndPeak(audio), duration: audio.length / sr });
    if (this.ctx) {
      const buf = this.ctx.createBuffer(1, audio.length, sr);
      buf.copyToChannel(audio, 0, 0);
      this.buffers.set(key, buf);
    }
  }

  loadResults({ originalAudio, processedAudio, sr, snapshots = [] }) {
    this.stop(true);
    this.buffers.clear();
    this.stats.clear();
    this.rawArrays.clear();

    if (originalAudio) this._buildBuffer('original', originalAudio, sr);
    if (processedAudio) this._buildBuffer('processed', processedAudio, sr);
    for (const snap of snapshots) {
      if (snap?.stageId && snap?.audio) {
        this._buildBuffer(`snapshot:${snap.stageId}`, snap.audio, snap.sr || sr);
      }
    }

    this._recomputeMatchGain();
    this.offsetS = 0;
    if (!this.rawArrays.has(this.activeSource)) {
      this.activeSource = this.rawArrays.has('processed') ? 'processed' : 'original';
    }
    this._emitState();
    this.onTimeUpdate(0, this.getDuration());
  }

  _materializeBuffers() {
    const ctx = this.ensureContext();
    for (const [key, { audio, sr }] of this.rawArrays.entries()) {
      if (!this.buffers.has(key)) {
        const buf = ctx.createBuffer(1, audio.length, sr);
        buf.copyToChannel(audio, 0, 0);
        this.buffers.set(key, buf);
      }
    }
  }

  _recomputeMatchGain() {
    const a = this.stats.get('original');
    const b = this.stats.get('processed');
    if (!a || !b || a.rms < 1e-5 || b.rms < 1e-5) {
      this.matchGainA = 1;
      this.matchGainDb = 0;
      return;
    }
    let ratio = b.rms / a.rms;
    ratio = Math.max(0.1, Math.min(10, ratio));
    // Soft safety cap to keep matched audition clean without hard clipping.
    if (a.peak > 0 && a.peak * ratio > 0.99) {
      ratio = Math.max(0.1, 0.99 / a.peak);
    }
    this.matchGainA = ratio;
    this.matchGainDb = 20 * Math.log10(ratio);
  }

  getDuration(sourceKey = this.activeSource) {
    return this.stats.get(sourceKey)?.duration || 0;
  }

  getMaxDuration() {
    let max = 0;
    for (const st of this.stats.values()) {
      if (st.duration > max) max = st.duration;
    }
    return max;
  }

  getCurrentTime() {
    if (!this.playing || !this.ctx) return this.offsetS;
    const dur = this.getDuration();
    if (dur <= 0) return 0;
    const elapsed = this.ctx.currentTime - this.startedAtCtxTime;
    const raw = this.offsetS + elapsed;
    if (this.loop) return raw % dur;
    return Math.min(dur, Math.max(0, raw));
  }

  getMatchGainDb() {
    return this.matchGainDb;
  }

  hasAudio() {
    return this.rawArrays.size > 0;
  }

  _targetGain(key) {
    if (key !== this.activeSource) return 0;
    if (key === 'original' && this.loudnessMatch) return this.matchGainA;
    return 1.0;
  }

  _applyGains(immediate = false) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const ramp = immediate ? 0.002 : 0.008;
    for (const [key, gainNode] of this.gainNodes.entries()) {
      const target = this._targetGain(key);
      gainNode.gain.cancelScheduledValues(now);
      gainNode.gain.setValueAtTime(gainNode.gain.value, now);
      gainNode.gain.linearRampToValueAtTime(target, now + ramp);
    }
  }

  _teardownNodes() {
    for (const node of this.sourceNodes) {
      node.onended = null;
      try {
        node.stop();
      } catch {
        // already stopped
      }
      try {
        node.disconnect();
      } catch {
        // ignore
      }
    }
    for (const gain of this.gainNodes.values()) {
      try {
        gain.disconnect();
      } catch {
        // ignore
      }
    }
    this.sourceNodes = [];
    this.gainNodes.clear();
  }

  _startGraph(offsetS) {
    this._teardownNodes();
    if (!this.hasAudio()) return;
    this._materializeBuffers();
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.01;
    const activeDur = this.getDuration();
    const clampedOffset = activeDur > 0 ? Math.max(0, Math.min(offsetS, Math.max(0, activeDur - 0.01))) : 0;

    this.offsetS = clampedOffset;
    this.startedAtCtxTime = now;

    // Launch primary A/B pair (plus active snapshot if selected) synchronized on one clock.
    const keys = new Set(['original', 'processed']);
    if (this.activeSource.startsWith('snapshot:')) keys.add(this.activeSource);

    for (const key of keys) {
      const buf = this.buffers.get(key);
      if (!buf) continue;
      if (clampedOffset >= buf.duration && !this.loop) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = this.loop;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(this._targetGain(key), now);
      src.connect(gain);
      gain.connect(ctx.destination);
      const startOff = this.loop ? clampedOffset % buf.duration : clampedOffset;
      src.start(now, startOff);
      this.sourceNodes.push(src);
      this.gainNodes.set(key, gain);
      if (key === this.activeSource) {
        src.onended = () => {
          if (this.playing && !this.loop && this.activeSource === key) {
            this.playing = false;
            this.offsetS = 0;
            this._stopRaf();
            this._teardownNodes();
            this._emitState();
            this.onTimeUpdate(0, this.getDuration());
          }
        };
      }
    }
  }

  play() {
    if (!this.hasAudio() || this.playing) return;
    this.ensureContext();
    const dur = this.getDuration();
    if (dur > 0 && this.offsetS >= dur - 0.02) this.offsetS = 0;
    this.playing = true;
    this._startGraph(this.offsetS);
    this._startRaf();
    this._emitState();
  }

  pause() {
    if (!this.playing) return;
    this.offsetS = this.getCurrentTime();
    this.playing = false;
    this._stopRaf();
    this._teardownNodes();
    this._emitState();
    this.onTimeUpdate(this.offsetS, this.getDuration());
  }

  stop(silent = false) {
    this.playing = false;
    this.offsetS = 0;
    this._stopRaf();
    this._teardownNodes();
    if (!silent) {
      this._emitState();
      this.onTimeUpdate(0, this.getDuration());
    }
  }

  togglePlay() {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(timeS) {
    const dur = this.getDuration();
    if (dur <= 0) return;
    const clamped = Math.max(0, Math.min(dur, timeS));
    this.offsetS = clamped;
    if (this.playing) {
      this._startGraph(clamped);
    }
    this.onTimeUpdate(clamped, dur);
  }

  skip(deltaS) {
    this.seek(this.getCurrentTime() + deltaS);
  }

  setLoop(enabled) {
    this.loop = Boolean(enabled);
    if (this.playing) {
      this.offsetS = this.getCurrentTime();
      this._startGraph(this.offsetS);
    }
    this._emitState();
  }

  setLoudnessMatch(enabled) {
    this.loudnessMatch = Boolean(enabled);
    this._applyGains(false);
    this._emitState();
  }

  setSource(sourceKey) {
    if (!this.rawArrays.has(sourceKey)) return;
    if (this.activeSource === sourceKey) return;
    const wasPlaying = this.playing;
    const currentT = this.getCurrentTime();
    const prevWasSnapshot = this.activeSource.startsWith('snapshot:');
    const nextIsSnapshot = sourceKey.startsWith('snapshot:');
    this.activeSource = sourceKey;

    if (wasPlaying) {
      const nextDur = this.getDuration(sourceKey);
      const needsRestart = prevWasSnapshot || nextIsSnapshot || currentT >= nextDur - 0.02 || !this.gainNodes.has(sourceKey);
      if (needsRestart) {
        this._startGraph(Math.min(currentT, Math.max(0, nextDur - 0.02)));
      } else {
        this._applyGains(false);
        // Rebind onended to active source so playback terminates accurately.
        const activeDur = nextDur;
        if (!this.loop && this.getCurrentTime() >= activeDur - 0.02) {
          this.stop();
          return;
        }
      }
    } else {
      this.offsetS = Math.min(this.offsetS, Math.max(0, this.getDuration(sourceKey)));
    }
    this._emitState();
    this.onTimeUpdate(this.getCurrentTime(), this.getDuration());
  }

  _startRaf() {
    this._stopRaf();
    const tick = () => {
      if (!this.playing) return;
      const t = this.getCurrentTime();
      const dur = this.getDuration();
      this.onTimeUpdate(t, dur);
      if (!this.loop && dur > 0 && t >= dur - 0.005) {
        this.playing = false;
        this.offsetS = 0;
        this._teardownNodes();
        this._emitState();
        this.onTimeUpdate(0, dur);
        return;
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _stopRaf() {
    if (this.rafId != null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  _emitState() {
    this.onStateChange({
      playing: this.playing,
      activeSource: this.activeSource,
      loudnessMatch: this.loudnessMatch,
      matchGainDb: this.matchGainDb,
      loop: this.loop,
      duration: this.getDuration(),
      hasAudio: this.hasAudio(),
    });
  }

  dispose() {
    this.stop(true);
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

export class WaveformView {
  constructor(canvas, { onSeek } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onSeek = onSeek || (() => {});
    this.peaksBefore = null;
    this.peaksAfter = null;
    this.peaksSnapshot = null;
    this.activeSource = 'processed';
    this.durationBefore = 0;
    this.durationAfter = 0;
    this.playheadS = 0;
    this.activeDuration = 0;
    this.hoverFrac = null;
    this.dragging = false;

    this._bindEvents();
    this.resizeObserver = new ResizeObserver(() => this.draw());
    this.resizeObserver.observe(canvas);
  }

  _bindEvents() {
    const fracFromEvent = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width) return 0;
      return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.activeDuration <= 0) return;
      this.dragging = true;
      this.canvas.setPointerCapture?.(e.pointerId);
      this.onSeek(fracFromEvent(e) * this.activeDuration);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const frac = fracFromEvent(e);
      this.hoverFrac = frac;
      if (this.dragging && this.activeDuration > 0) {
        this.onSeek(frac * this.activeDuration);
      }
      this.draw();
    });
    const endDrag = () => {
      this.dragging = false;
    };
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
    this.canvas.addEventListener('pointerleave', () => {
      this.hoverFrac = null;
      this.draw();
    });
  }

  setData({ peaksBefore, peaksAfter, durationBefore, durationAfter, snapshotAudio }) {
    this.peaksBefore = peaksBefore || null;
    this.peaksAfter = peaksAfter || null;
    this.durationBefore = durationBefore || 0;
    this.durationAfter = durationAfter || 0;
    this.peaksSnapshot = snapshotAudio ? computePeaks(snapshotAudio, 640) : null;
    this.draw();
  }

  setSnapshotAudio(audio) {
    this.peaksSnapshot = audio ? computePeaks(audio, 640) : null;
    this.draw();
  }

  setPlayhead(timeS, duration, activeSource) {
    this.playheadS = timeS || 0;
    if (duration !== undefined) this.activeDuration = duration || 0;
    if (activeSource) this.activeSource = activeSource;
    this.draw();
  }

  _drawEnvelope(peaks, w, midY, amp, fill, stroke, maxBinsFrac = 1) {
    if (!peaks || !peaks.max || !peaks.max.length) return;
    const ctx = this.ctx;
    const n = peaks.max.length;
    const drawW = w * maxBinsFrac;

    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * drawW;
      const y = midY - Math.min(1, Math.max(-1, peaks.max[i])) * amp;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let i = n - 1; i >= 0; i--) {
      const x = (i / (n - 1)) * drawW;
      const y = midY - Math.min(1, Math.max(-1, peaks.min[i])) * amp;
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  draw() {
    const canvas = this.canvas;
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(120, Math.round(rect.width));
    const cssH = Math.max(96, Math.round(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== cssW * dpr || canvas.height !== cssH * dpr) {
      canvas.width = cssW * dpr;
      canvas.height = cssH * dpr;
    }

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // Subtle well center line & faint -6 dB guide ticks.
    const midY = cssH / 2;
    const amp = cssH * 0.43;

    ctx.fillStyle = '#0d0f13';
    ctx.fillRect(0, 0, cssW, cssH);

    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY - amp * 0.5);
    ctx.lineTo(cssW, midY - amp * 0.5);
    ctx.moveTo(0, midY + amp * 0.5);
    ctx.lineTo(cssW, midY + amp * 0.5);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,255,255,0.11)';
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(cssW, midY);
    ctx.stroke();

    if (!this.peaksBefore && !this.peaksAfter) {
      const wrapLines = (text, maxWidth) => {
        const words = text.split(' ');
        const lines = [];
        let line = '';
        for (const word of words) {
          const candidate = line ? `${line} ${word}` : word;
          if (ctx.measureText(candidate).width <= maxWidth || !line) {
            line = candidate;
          } else {
            lines.push(line);
            line = word;
          }
        }
        if (line) lines.push(line);
        return lines;
      };

      const maxTextW = Math.max(100, cssW - 28);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      ctx.font = '500 13px "Space Grotesk", sans-serif';
      const titleLines = wrapLines('Load tracks or try the sample podcast to view waveforms', maxTextW);
      ctx.font = '400 12px "Inter", sans-serif';
      const subLines = wrapLines('Original and processed envelopes appear here for instant A/B scrubbing', maxTextW);

      const titleH = 17;
      const subH = 16;
      const gap = 5;
      const totalH = titleLines.length * titleH + gap + subLines.length * subH;
      let y = midY - totalH / 2 + titleH / 2;

      ctx.font = '500 13px "Space Grotesk", sans-serif';
      ctx.fillStyle = '#a3abb7';
      for (const line of titleLines) {
        ctx.fillText(line, cssW / 2, y);
        y += titleH;
      }

      y += gap - (titleH - subH) / 2;
      ctx.font = '400 12px "Inter", sans-serif';
      ctx.fillStyle = '#8b94a2';
      for (const line of subLines) {
        ctx.fillText(line, cssW / 2, y);
        y += subH;
      }
      return;
    }

    const isOriginal = this.activeSource === 'original';
    const isSnapshot = this.activeSource.startsWith('snapshot:');

    // Draw muted ghost layer first, then active foreground envelope.
    if (isOriginal) {
      this._drawEnvelope(this.peaksAfter, cssW, midY, amp, 'rgba(246, 209, 85, 0.10)', null);
      this._drawEnvelope(this.peaksBefore, cssW, midY, amp, 'rgba(173, 179, 189, 0.32)', 'rgba(210, 216, 224, 0.55)');
    } else if (isSnapshot && this.peaksSnapshot) {
      this._drawEnvelope(this.peaksBefore, cssW, midY, amp, 'rgba(173, 179, 189, 0.13)', null);
      this._drawEnvelope(this.peaksSnapshot, cssW, midY, amp, 'rgba(135, 215, 190, 0.32)', 'rgba(135, 215, 190, 0.8)');
    } else {
      this._drawEnvelope(this.peaksBefore, cssW, midY, amp, 'rgba(173, 179, 189, 0.16)', 'rgba(173, 179, 189, 0.25)');
      this._drawEnvelope(this.peaksAfter, cssW, midY, amp, 'rgba(246, 209, 85, 0.34)', 'rgba(246, 209, 85, 0.88)');
    }

    // Playhead progress tint & crisp vertical cursor.
    if (this.activeDuration > 0) {
      const frac = Math.max(0, Math.min(1, this.playheadS / this.activeDuration));
      const x = frac * cssW;
      ctx.fillStyle = isOriginal ? 'rgba(255,255,255,0.03)' : 'rgba(246, 209, 85, 0.04)';
      ctx.fillRect(0, 0, x, cssH);

      ctx.strokeStyle = isOriginal ? '#f3f4f4' : isSnapshot ? '#87D7BE' : '#F6D155';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, cssH);
      ctx.stroke();

      ctx.fillStyle = ctx.strokeStyle;
      ctx.beginPath();
      ctx.moveTo(x - 5, 0);
      ctx.lineTo(x + 5, 0);
      ctx.lineTo(x, 7);
      ctx.closePath();
      ctx.fill();
    }

    // Hover guide line & timestamp pill.
    if (this.hoverFrac !== null && this.activeDuration > 0) {
      const hx = this.hoverFrac * cssW;
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, 0);
      ctx.lineTo(hx, cssH);
      ctx.stroke();
      ctx.setLineDash([]);

      const label = formatTime(this.hoverFrac * this.activeDuration);
      ctx.font = '500 11px "Inter", sans-serif';
      const tw = ctx.measureText(label).width + 10;
      const lx = Math.max(4, Math.min(cssW - tw - 4, hx - tw / 2));
      ctx.fillStyle = 'rgba(13, 14, 18, 0.9)';
      ctx.fillRect(lx, cssH - 22, tw, 18);
      ctx.fillStyle = '#f3f4f4';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx + tw / 2, cssH - 13);
    }
  }

  dispose() {
    this.resizeObserver?.disconnect();
  }
}

export function drawMiniWaveform(canvas, audio, color = '#87D7BE') {
  if (!canvas || !audio) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const peaks = computePeaks(audio, Math.max(60, Math.min(180, w)));
  const mid = h / 2;
  const amp = h * 0.44;
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, mid);
  ctx.lineTo(w, mid);
  ctx.stroke();

  ctx.fillStyle = color;
  const n = peaks.max.length;
  for (let i = 0; i < n; i++) {
    const x = (i / n) * w;
    const bw = Math.max(1, w / n - 0.5);
    const yTop = mid - Math.min(1, peaks.max[i]) * amp;
    const yBot = mid - Math.max(-1, peaks.min[i]) * amp;
    ctx.fillRect(x, yTop, bw, Math.max(1, yBot - yTop));
  }
}
