// Required Notice: Copyright (c) 2026 Protocodus (https://protocodus.cz)
export function registerSynth(name, renderer, createSynth) {
  class YouKnowProcessor extends AudioWorkletProcessor {
    constructor(options) {
      super();
      this.synth = createSynth(sampleRate, options.processorOptions);
      this.pending = [];
      this.next = 0;
      this.configured = false;
      this.port.onmessage = ({ data }) => this.receive(data);
      this.port.postMessage({ type: 'ready', renderer });
    }

    receive(event) {
      if (event.type === 'configure') {
        this.synth.setPreset(event.preset ?? 0);
        for (const [id, value] of Object.entries(event.controls ?? {})) this.synth.setControl(id, value);
        this.next = 0;
        let frame = currentFrame;
        this.pending = (event.events ?? []).map(input => {
          frame = Math.max(frame, currentFrame + Math.round((input.delayMs || 0) * sampleRate / 1000));
          return { frame, input };
        });
        this.configured = true;
      } else if (event.type === 'panic' || event.type === 'allSoundOff') {
        this.pending.length = this.next = 0;
        this.synth.allSoundOff();
      } else if (this.next < this.pending.length) {
        this.pending.push({ frame: this.pending[this.pending.length - 1].frame, input: event });
      } else {
        this.apply(event);
      }
    }

    apply(event) {
      switch (event.type) {
        case 'noteOn': this.synth.noteOn(event.note, event.velocity, event.channel); break;
        case 'noteOff': this.synth.noteOff(event.note, event.channel); break;
        case 'controlChange': this.synth.controlChange(event.cc, event.value, event.channel); break;
        case 'pitchBend': this.synth.pitchBend(event.position, event.channel); break;
        case 'control': this.synth.setControl(event.id, event.value); break;
        case 'preset': this.synth.setPreset(event.index); break;
        case 'allKeysUp': this.synth.allKeysUp(); break;
        case 'allSoundOff':
        case 'panic': this.synth.allSoundOff(); break;
      }
    }

    process(inputs, outputs) {
      if (this.configured && outputs[0]?.length >= 2) {
        while (this.next < this.pending.length && this.pending[this.next].frame <= currentFrame) {
          this.apply(this.pending[this.next++].input);
        }
        if (this.next && this.next === this.pending.length) this.pending.length = this.next = 0;
        this.synth.render(outputs[0][0], outputs[0][1]);
      }
      return true;
    }
  }
  registerProcessor(name, YouKnowProcessor);
}
