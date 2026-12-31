# Third-Party Notices — Podcare Browser Studio Vendor Assets

This directory contains self-hosted WebAssembly binaries and pretrained model
weights so Podcare runs 100% locally in the browser with no external CDN requests.

## 1. LAME MP3 WebAssembly Encoder (`mp3.wasm`, `mp3-encoder.js`)

- **Source package**: [`wasm-media-encoders`](https://github.com/arseneyr/wasm-media-encoders) v0.7.0 (`wasm/mp3.wasm`)
- **JS Wrapper License**: MIT License — Copyright (c) 2020-2024 arseneyr
- **Underlying Codec**: LAME MP3 Encoder — GNU Lesser General Public License (LGPL-2.0 / LGPL-3.0)
- `mp3.wasm` is loaded dynamically at runtime without modification. The full source
  for `wasm-media-encoders` and LAME is available from the upstream repository.

## 2. DeepFilterNet3 WebAssembly Runtime & Weights (`df_bg.wasm`, `DeepFilterNet3_onnx.tar.gz`)

- **Model & Rust Runtime**: [`Rikorose/DeepFilterNet`](https://github.com/Rikorose/DeepFilterNet) (`libDF` + `DeepFilterNet3_onnx.tar.gz`)
  - Copyright (c) 2021 Hendrik Schröter
  - License: Dual-licensed under **MIT License** or **Apache License 2.0**
- **WASM Build**: Extracted unchanged from [`@workadventure/noise-suppression`](https://github.com/workAdventure/noise-suppression) v0.2.0 (`dist/assets/deepfilternet/df_bg.wasm`)
  - License: **MIT License**

## 3. Fast English transcription (`transcript/model.gz.1` to `model.gz.5`, `transcript/tokens.txt`)

- **Model**: [parakeet-tdt_ctc-110m](https://huggingface.co/nvidia/parakeet-tdt_ctc-110m) by **NVIDIA** NeMo and Suno.ai
  - License: [**CC-BY-4.0**](https://creativecommons.org/licenses/by/4.0/)
- **ONNX export**: the CTC part, 8-bit weights, by the [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) project,
  from its release [`asr-models`](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models), file
  `sherpa-onnx-nemo-parakeet_tdt_ctc_110m-en-36000-int8.tar.bz2`
  - `model.int8.onnx`, sha256 `9177a9146cf32ee0cc8152276ef95116f312018d316be37ccf57f7efea81fc1a`
- Changes: only gzipped and split by `scripts/podcare-transcript-model.mjs`.

### Multilingual transcription (`transcript/whisper/`)

- [Whisper base](https://huggingface.co/openai/whisper-base) by OpenAI.
  The model card lists the [Apache License 2.0](LICENSE-Apache-2.0.txt).
  The [upstream implementation and weights](https://github.com/openai/whisper)
  are also available under the [MIT License](LICENSE-Whisper.txt).
- [ONNX Community timestamped export, revision 608c49e](https://huggingface.co/onnx-community/whisper-base_timestamped/tree/608c49e61301901684bc36cac8f74b95ff6b5a8e).
  The quantized encoder and merged decoder from `onnx/` are gzipped and split.
  The byte vocabulary is derived from `tokenizer.json` and stored as length-prefixed
  tokens. The generation configuration is unchanged.

### Extended language coverage (`transcript/omni-v2/`)

- [Omnilingual ASR CTC 300M v2](https://github.com/facebookresearch/omnilingual-asr).
  Copyright 2025 (c) Meta Platforms, Inc. and affiliates.
  Licensed under the [Apache License 2.0](LICENSE-Apache-2.0.txt).
- [sherpa-onnx export](https://huggingface.co/csukuangfj2/sherpa-onnx-omnilingual-asr-1600-languages-300M-ctc-v2-2026-02-05),
  [8-bit quantization by clairemcw, revision 2f9e1a6](https://huggingface.co/clairemcw/omnilingual-asr-300M-ctc-v2-int8/tree/2f9e1a61183194f4902b340bc70cac619977dea7).
  `model.int8.onnx` is gzipped and split. `tokens.txt` is unchanged.

To reproduce the two multilingual packages, put the original files together
in a directory and run `node scripts/podcare-languages.mjs DIR` with Node
26.13.1. The script checks each upstream SHA-256 digest before packaging.
The loader uses the compressed and uncompressed sizes in `dsp/languages.js`.

### Czech, Slovak, Polish, German, French, Spanish and Ukrainian (`transcript/tinyasr/`)

- [TinyASR](https://github.com/dkaraush/tinyasr), revision `c2e03f26442ab2e4b9e14c3919a85eede2f86d84`.
  WebAssembly and models, [Apache License 2.0](LICENSE-Apache-2.0.txt). The authors trained the models
  primarily on [YODAS v3](https://huggingface.co/datasets/espnet/yodas3) (CC BY 3.0).
- `vad.gz.1` is [Silero VAD](https://github.com/snakers4/silero-vad),
  copyright (c) 2020-present Silero Team, [MIT License](LICENSE-Silero-VAD.txt).
- Changes: the gzipped models are only split by `node scripts/podcare-tinyasr.mjs CLONE`, which prints
  the sizes used in `dsp/languages.js` and these SHA-256 digests of the upstream files:
  - `pl-cs-sk.tzf.gz` `571550b959e5214de3d8426db75cf108eda63bb532795200c32f0838fbb91849`
  - `fr-de.tzf.gz` `bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226`
  - `en-es-it-pt.tzf.gz` `7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20`
  - `en-ru-uk.tzf.gz` `5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53`
  - `silero_vad.onnx.gz` `4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13`
  - `tinyasr.wasm` `feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7`
  - `tinyasr-relaxed.wasm` `02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d`

## 4. ONNX Runtime Web (`transcript/ort.wasm.bundle.min.mjs`, `transcript/ort-wasm-simd-threaded.wasm`)

- **Source package**: [`onnxruntime-web`](https://github.com/microsoft/onnxruntime) v1.31.1 (`dist/`), unchanged
  except for the removed source map link
- License: **MIT License** — Copyright (c) Microsoft Corporation

## 5. Studio noise removal (`dpdfnet8-48k.onnx`, `dpdfnet8-init.f32`)

- [DPDFNet8 48 kHz HR](https://huggingface.co/Ceva-IP/DPDFNet/tree/dd6818d00f50c836fed43a6243ebe49116de5964/onnx)
  by Ceva Inc., [Apache License 2.0](LICENSE-Apache-2.0.txt).
- The unchanged `dpdfnet8_48khz_hr.onnx` has SHA-256
  `7b3afbb260a08fe9af3d16e3bda992971be1e7e951d1dee7c2d235f5c43f5631`.
  To reproduce `dpdfnet8-init.f32`, read the model's ONNX metadata entries
  `erb_norm_init` and `spec_norm_init` in that order. Split each at commas,
  convert the 577 numbers to little-endian 32-bit floats and concatenate
  without a header. The SHA-256 of the result is
  `a5e681599ecb11cba78f94a5be6f21bbda920f6e4bd2a06e1b5e38cf9f30c034`.

## 6. Studio speech detection (`fireredvad.onnx`, `fireredvad-cmvn.ark`)

- [FireRedVAD](https://github.com/FireRedTeam/FireRedVAD/tree/c30ec49e8cc69642b0ee65362eba11b9d11c6e54/pretrained_models/onnx_models)
  by FireRedTeam, [Apache License 2.0](LICENSE-Apache-2.0.txt).
- Unchanged non-streaming `fireredvad_vad.onnx` and `cmvn.ark`. SHA-256
  `a226e68e695548754a9ab5480a55bbcb8522aa69111cb97e4f093ddce63ad5dc` and
  `c87f6f13edf0f0ec7535ddfc9cc3387d9268cb234b70182d566c5e2edf3ca473`.

## 7. MP3 import and verification (`mpg123-decoder.min.mjs`)

- [mpg123-decoder 1.0.3](https://github.com/eshaz/wasm-audio-decoders/tree/8f2428c1cd96b54dab74836c8471ff75fe35cbee/src/mpg123-decoder)
  by Ethan Halsall. The distribution's UMD registration was replaced with an ES module
  export of MPEGDecoder. The embedded WASM is unchanged.
- [libmpg123 source](https://github.com/madebr/mpg123/tree/08247b317163175e62035893af3ff9e71a5dfefd),
  copyright (c) 1995–2020 by Michael Hipp and others, free software under the
  [LGPL v2.1](LICENSE-mpg123.txt). This decoder module is loaded separately and can
  be replaced independently. The [build scripts and pinned source tree](https://github.com/eshaz/wasm-audio-decoders/tree/8f2428c1cd96b54dab74836c8471ff75fe35cbee)
  are available upstream.

### MIT License for mpg123-decoder

Copyright (c) 2021–2025 Ethan Halsall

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
