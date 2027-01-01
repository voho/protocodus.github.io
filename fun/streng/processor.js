// Required Notice: Copyright (c) 2026 Protocodus (https://protocodus.cz)
// Live keyboard and MIDI input for Streng.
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
      this.keyPlayed = false;
      this.e.prepare(sampleRate);
    }
    load(values) {
      this.e.value(31, 0); // Clear a previous tremolo keyswitch latch on patch recall.
      this.events = [];
      this.idx = 0;
      this.keyPlayed = false;
      this.notes.fill(0);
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
          this.gate(key, ev[1] === 128 ? 0 : val);
        }
        let span = n - i;
        if (this.idx < this.events.length) span = Math.min(span, this.events[this.idx][0] - position - i);
        this.e.process(span);
        for (let j = 0; j < span; j++, i++) {
          outL[offset + i] = this.L[j];
          outR[offset + i] = this.R[j];
        }
      }
    }
  }
  class StrengPlayer extends AudioWorkletProcessor {
    constructor(options) {
      super();
      const p = options.processorOptions;
      this.instrument = new Instrument(p.module);
      this.port.onmessage = (e) => this.handle(e.data);
      this.instrument.load(p.patch);
      this.running = false;
      this.seq = 0;
      this.time = 0;
      this.statusDue = 0;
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
      this.instrument.silence();
      this.running = false;
      this.time = 0;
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
          if (d.patch) this.instrument.load(d.patch);
          break;
        // Preserve the first gesture if it finished during the download.
        case 'intro':
          this.instrument.events = d.events;
          this.instrument.idx = 0;
          this.time = 0;
          this.running = true;
          this.changed = true;
          break;
        case 'gate':
          if (this.instrument.idx < this.instrument.events.length) {
            // Append a release behind a queued attack, even during startup.
            const events = this.instrument.events;
            events.push([events[events.length - 1][0], d.vel ? 144 : 128, d.note, d.vel]);
          } else this.instrument.gate(d.note, d.vel);
          this.running = true;
          this.changed = true;
          break;
        case 'parameter':
          this.instrument.set(d.i, d.value);
          this.changed = true;
          break;
      }
    }
    communicate() {
      const a = this.instrument,
        active = [];
      for (let i = 21; i <= 108; i++) if (a.notes[i] && a.e.held(i)) active.push(i);
      this.port.postMessage({
        kind: 'status',
        seq: this.seq,
        active,
        art: a.e.articulation(),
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
      if (this.running) this.instrument.render(l, r, size, this.time, 0);
      for (let out = 0; out < size; out++) {
        let a = l[out],
          b = r[out];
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
      this.statusDue -= size;
      this.time += size;
      if (!this.playReported && this.instrument.keyPlayed) {
        this.port.postMessage({ kind: 'played' });
        this.playReported = true;
      }
      if (this.changed || this.statusDue <= 0) this.communicate();
      if (this.running && !this.instrument.e.playing() && this.max < 1e-8) {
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
