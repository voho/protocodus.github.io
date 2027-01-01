// Required Notice: Copyright (c) 2026 Protocodus (https://protocodus.cz)
// Streng audio output and sample-timed performances.
function installStrengProcessor() {
  'use strict';
  class Instrument {
    constructor(module) {
      this.e = new WebAssembly.Instance(module).exports;
      this.e._initialize();
      this.L = new Float32Array(this.e.memory.buffer, this.e.left(), 1024);
      this.R = new Float32Array(this.e.memory.buffer, this.e.right(), 1024);
      this.notes = new Uint8Array(128);
      this.events = [];
      this.idx = 0;
      this.gain = 1;
      this.keyPlayed = false;
      this.mod = 0;
      this.fine = 0;
      this.expr = 1;
      this.fineActive = false;
      this.e.prepare(sampleRate);
    }
    load(values, part = null) {
      this.e.value(31, 0); // Clear a previous tremolo keyswitch latch on patch recall.
      this.events = part ? part.events : [];
      this.idx = 0;
      this.keyPlayed = false;
      this.notes.fill(0);
      this.gain = part ? Math.pow(10, part.trim / 20) : 1;
      for (let i = 0; i < values.length; i++) if (i !== 50 || values[i] > 0) this.set(i, values[i]);
      this.e.reset();
      this.set(48, values[48]);
      this.set(49, values[49]);
      if (values[50]) this.set(50, values[50]);
      this.set(51, values[51]);
      this.set(52, values[52]);
      this.set(53, values[53] || 0);
    }
    set(k, v) {
      if (k === 49) {
        this.mod = v;
        this.fine = 0;
        this.fineActive = false;
      }
      if (k === 50) {
        this.fine = v;
        this.fineActive = true;
      }
      if (k === 34) this.lift = v;
      if (k === 30) this.pos = v;
      if (k === 51) this.expr = v;
      if (k === 3) this.dyn = v;
      this.e.value(k, v);
    }
    gate(n, v) {
      this.notes[n] = v > 0 && this.e.held(n) ? v : 0;
      if (this.notes[n]) this.keyPlayed = true;
      this.e.gate(n, v);
    }
    silence() {
      this.notes.fill(0);
      this.e.mute();
      this.events = [];
      this.idx = 0;
    }
    render(outL, outR, n, position, offset) {
      let i = 0;
      while (i < n) {
        while (this.idx < this.events.length && this.events[this.idx][0] <= position + i) {
          const ev = this.events[this.idx++],
            key = ev[2],
            val = ev[3];
          if (ev[1] === 176)
            this.set(
              key === 1 ? 49 : key === 33 ? 50 : key === 16 ? 30 : key === 21 ? 53 : key === 64 ? 52 : 51,
              val / 127
            );
          else if (ev[1] === 0) this.set(key, val);
          else this.gate(key, ev[1] === 128 ? 0 : val);
        }
        let span = n - i;
        if (this.idx < this.events.length) span = Math.min(span, this.events[this.idx][0] - position - i);
        this.e.process(span);
        for (let j = 0; j < span; j++, i++) {
          outL[offset + i] += this.L[j] * this.gain;
          outR[offset + i] += this.R[j] * this.gain;
        }
      }
    }
  }
  class StrengPlayer extends AudioWorkletProcessor {
    constructor(options) {
      super();
      const p = options.processorOptions;
      this.voices = [new Instrument(p.module), new Instrument(p.module)];
      this.port.onmessage = (e) => this.handle(e.data);
      this.voices[0].load(p.patch);
      this.count = 1;
      this.playing = false;
      this.running = false;
      this.seq = 0;
      this.time = 0;
      this.target = 0;
      this.mix = 0;
      this.statusDue = 0;
      this.rep = false;
      this.ref = null;
      this.lastL = 0;
      this.lastR = 0;
      this.heldL = 0;
      this.heldR = 0;
      this.ramp = 0;
      this.max = 0;
      this.limited = false;
      this.waiting = 0;
      this.changed = true;
      this.port.postMessage({ kind: 'ready', rate: sampleRate });
    }
    silence() {
      this.heldL = this.lastL;
      this.heldR = this.lastR;
      this.ramp = 240;
      for (const q of this.voices) q.silence();
      this.playing = false;
      this.running = false;
      this.count = 1;
      this.time = 0;
      this.ref = null;
      this.mix = 0;
      this.target = 0;
      this.statusDue = 0;
      this.changed = true;
      this.max = 0;
      this.limited = false;
    }
    handle(d) {
      switch (d.kind) {
        case 'preset':
        case 'stop':
          this.silence();
          this.seq = d.seq;
          this.limited = false;
          this.max = 0;
          if (d.patch) this.voices[0].load(d.patch);
          break;
        case 'play':
          this.silence();
          this.seq = d.seq;
          this.loop = d.loop;
          this.max = 0;
          this.limited = false;
          this.ref = d.ref;
          this.end = d.ref[0].length;
          this.edge = d.edge;
          this.mg = d.mg;
          this.rg = d.rg;
          this.count = d.parts.length;
          this.patch = d.patch;
          this.parts = d.parts;
          this.mix = this.target = d.src ? 1 : 0;
          for (let k = 0; k < this.count; k++) this.voices[k].load(d.patch, d.parts[k]);
          this.playing = this.running = true;
          this.time = 0;
          break;
        case 'source':
          this.target = d.src ? 1 : 0;
          break;
        case 'loop':
          this.loop = d.on;
          break;
        // Preserve the first gesture if it finished during the download.
        case 'intro':
          this.voices[0].events = d.events;
          this.voices[0].idx = 0;
          this.time = 0;
          this.running = true;
          this.changed = true;
          break;
        case 'gate':
          if (this.voices[0].idx < this.voices[0].events.length) {
            // Append a release behind a queued attack, even during startup.
            const events = this.voices[0].events;
            events.push([events[events.length - 1][0], d.vel ? 144 : 128, d.note, d.vel]);
          } else this.voices[0].gate(d.note, d.vel);
          this.running = true;
          this.changed = true;
          break;
        case 'parameter':
          if (this.playing) this.patch[d.i] = d.value;
          for (let k = 0; k < this.count; k++) this.voices[k].set(d.i, d.value);
          this.changed = true;
          break;
      }
    }
    communicate() {
      const a = this.voices[0],
        active = [];
      for (let i = 21; i <= 108; i++)
        if ((a.notes[i] || (this.count > 1 && this.voices[1].notes[i])) && a.e.held(i)) active.push(i);
      this.port.postMessage({
        kind: 'status',
        seq: this.seq,
        playing: this.playing,
        at: this.time,
        active,
        mod: a.mod,
        fine: a.fine,
        dual: a.fineActive,
        expr: a.expr,
        lift: a.lift,
        pos: a.pos,
        dyn: a.dyn,
        bow: a.e.direction(),
        art: a.e.articulation(),
        voices: a.e.playing(),
        max: this.max,
        limited: this.limited
      });
      this.statusDue = 1536;
      this.max = 0;
      this.changed = false;
    }
    process(inputs, outputs) {
      const o = outputs[0],
        l = o[0],
        r = o[1],
        size = l.length;
      if (!r || size > 1024) return true;
      if (!this.running && !this.ramp) {
        if (this.changed) this.communicate();
        return true;
      }
      let offset = 0;
      while (offset < size) {
        const left = size - offset;
        const n = this.playing ? Math.min(left, this.end - this.time) : left;
        if (this.running)
          for (let k = 0; k < this.count; k++) this.voices[k].render(l, r, n, this.time, offset);
        for (let i = 0; i < n; i++) {
          const out = offset + i;
          let a = l[out],
            b = r[out];
          if (this.playing) {
            const t = this.time + i,
              j = Math.min(this.edge, t, this.end - 1 - t);
            const f = j === this.edge ? 1 : Math.sin((Math.PI * 0.5 * j) / this.edge) ** 2;
            const d = this.target - this.mix;
            this.mix += Math.min(1 / 288, Math.max(-1 / 288, d));
            const main = (1 - this.mix) * this.mg * f,
              ref = this.mix * this.rg;
            a = a * main + this.ref[0][t] * ref;
            b = b * main + this.ref[1][t] * ref;
          }
          if (this.ramp > 0) {
            const t = this.ramp-- / 240;
            a += this.heldL * t;
            b += this.heldR * t;
          }
          const peak = Math.max(Math.abs(a), Math.abs(b));
          if (!Number.isFinite(peak)) {
            this.silence();
            l.fill(0);
            r.fill(0);
            this.port.postMessage({ kind: 'error' });
            return true;
          }
          if (peak > 0.98) {
            const scale = 0.98 / peak;
            a *= scale;
            b *= scale;
            this.limited = true;
          }
          l[out] = this.lastL = a;
          r[out] = this.lastR = b;
          if (peak > this.max) this.max = peak;
        }
        this.statusDue -= n;
        offset += n;
        if (!this.playing) this.time += n;
        if (!this.playReported && (!this.playing || this.target === 0) && this.voices[0].keyPlayed) {
          this.port.postMessage({ kind: 'played' });
          this.playReported = true;
        }
        if (this.playing) {
          this.time += n;
          if (this.time >= this.end) {
            if (this.loop) {
              for (let k = 0; k < this.count; k++) this.voices[k].load(this.patch, this.parts[k]);
              this.time = 0;
              this.changed = true;
            } else {
              this.port.postMessage({ kind: 'end', seq: this.seq });
              const p = this.patch;
              this.silence();
              this.voices[0].load(p);
            }
          }
        }
      }
      if (this.changed || this.statusDue <= 0) this.communicate();
      if (!this.playing && this.running && !this.voices[0].e.playing() && this.max < 1e-8) {
        if (++this.waiting > 2400) {
          this.waiting = 0;
          this.running = false;
        }
      } else this.waiting = 0;
      return true;
    }
  }
  registerProcessor('streng-instrument', StrengPlayer);
}

installStrengProcessor();
