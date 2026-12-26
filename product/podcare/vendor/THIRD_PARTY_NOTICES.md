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
