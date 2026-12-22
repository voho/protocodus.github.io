// Required Notice: Copyright (c) 2026 Protocodus (https://protocodus.cz)
import { registerSynth } from './processor-base.js';
import { SimdDSP } from './dsp/simd.mjs';

registerSynth('youknow-scalar', 'scalar', (rate, { module }) => new SimdDSP(rate, module));
