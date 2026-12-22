// Required Notice: Copyright (c) 2026 Protocodus (https://protocodus.cz)
import { StereoSynth } from './stereo.mjs';
import { runtimeImports } from './runtime.mjs';

export class SimdDSP extends StereoSynth {
  constructor(sampleRate, module) {
    super(sampleRate, new WebAssembly.Instance(module, runtimeImports).exports);
  }
}
