# Third-party notices for Stemmer

## Stem Fission (`model/v2/`)

- [Stem Fission](https://github.com/facebookresearch/stem-fission) 1.0.0, model `v1-Small`, by Reuben Dunn,
  Labinot Polisi, Zhentian Qian, Jiahui Cheng and Gene-Ping Yang. [Paper](https://arxiv.org/abs/2612.27694),
  [weights](https://huggingface.co/facebook/stem-fission/tree/ae009a93ae9a4eeecc05568b55ce9f13056ca335).
  Copyright (c) Meta Platforms, Inc. and affiliates. MIT License.
- The audio encoder's weights are derived from [PupuM2D](https://github.com/sizigi/PupuM2D).
  Copyright (c) 2026 PupuM2D contributors. MIT License.
- Changed: `scripts/stemmer-export.py` writes the encoder as an ONNX graph with 4-bit symmetric weights
  (`block_size=256`, `DequantizeLinear` to `MatMul`) and incremental adapters, and splits the separator into 11
  ONNX graphs with 8-bit weights (`block_size=32`, `DequantizeLinear` to `MatMul`) and 16-bit floats.
  `scripts/stemmer-model.mjs` compresses (`deflate-raw`) and splits the weight files into parts of at most 20 MiB.
  `engine/signal.js` is a JavaScript version of the steps around the networks.
- Source weights, SHA-256:
  - `stem-fission-v1-Small-encoder-da2aaa09.pt` `da2aaa09c546e89a4cb7329797e0dc8c7430befb42652e62fe184f6b71b3ceee`
  - `stem-fission-v1-Small-separator-967e9642.pt` `967e9642af28005e741453542be00846cccb0dbd58bff67c0164514f60ebcef3`

## ONNX Runtime Web (`vendor/ort.jspi.bundle.min.mjs`, `vendor/ort-jspi.wasm.gz`, `vendor/ort.webgpu.bundle.min.mjs`, `vendor/ort-asyncify.wasm.gz`)

- [onnxruntime-web](https://github.com/microsoft/onnxruntime) 1.31.1. Copyright (c) Microsoft Corporation. MIT License.
- Changed: the source map links are removed and the WebAssembly files are gzipped.

## Sample songs (`sample/`)

All three 20-second excerpts are public domain works dedicated under
[CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/), sourced via
[SoundSafari/CC0-1.0-Music](https://github.com/SoundSafari/CC0-1.0-Music), loudness-normalized to
−14 LUFS with short fade-in/fade-out, and encoded as 44.1 kHz stereo 192 kbps MP3:

- `sample/acoustic.mp3`: *All The Ugly Space Folk* by **HoliznaCC0** (Free Music Archive, excerpt `1:05–1:25`). CC0 1.0.
- `sample/edm.mp3`: *Classic Edm* by **Aminudinaszad** ([Freesound #572169](https://freesound.org/people/Aminudinaszad/sounds/572169/), excerpt `0:18–0:38`). CC0 1.0.
- `sample/pop.mp3`: *Why Oh You Are L O V E* by **Dancefloor is Lava** (Free Music Archive / Loyalty Freak Music, excerpt `0:55–1:15`). CC0 1.0.

The MP3 encoder and the other shared parts are Podcare's:
[its notices](../../podcare/vendor/THIRD_PARTY_NOTICES.md).

## MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
