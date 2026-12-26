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

## 3. Speech Recognition Model (`transcript/model.gz.1` to `model.gz.5`, `transcript/tokens.txt`)

- **Model**: [parakeet-tdt_ctc-110m](https://huggingface.co/nvidia/parakeet-tdt_ctc-110m) by **NVIDIA** NeMo and Suno.ai
  - License: [**CC-BY-4.0**](https://creativecommons.org/licenses/by/4.0/)
- **ONNX export**: the CTC part, 8-bit weights, by the [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) project,
  from its release [`asr-models`](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models), file
  `sherpa-onnx-nemo-parakeet_tdt_ctc_110m-en-36000-int8.tar.bz2`
  - `model.int8.onnx`, sha256 `9177a9146cf32ee0cc8152276ef95116f312018d316be37ccf57f7efea81fc1a`
- Changes: only gzipped and split by `scripts/podcare-transcript-model.mjs`.

## 4. ONNX Runtime Web (`transcript/ort.wasm.bundle.min.mjs`, `transcript/ort-wasm-simd-threaded.wasm`)

- **Source package**: [`onnxruntime-web`](https://github.com/microsoft/onnxruntime) v1.31.1 (`dist/`), unchanged
  except for the removed source map link
- License: **MIT License** — Copyright (c) Microsoft Corporation
