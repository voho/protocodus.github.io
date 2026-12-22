# Third-party notices

## Acoustic reference and numerical calibration

Since 2.0.0 the piano itself (strings, hammers, soundboard, microphones) is a
physical model, `Source/DSP/PianoModel.cpp`: it holds no recording and no
table fitted from one. The recordings below serve historical action fits and
numerical calibration/benchmarks. No recorded waveform or
impulse response is loaded by the instrument, and none is in this repository,
a Keyra build or any audio Keyra publishes.

**The action's mechanics.** `1.0.0` fitted body modes, knock levels and phases,
and band noise densities from recordings in `Source/DSP/Measured*.h`. Since
`2.29.0`, keybed landings, key returns, falling dampers, and pedal mechanics
are physically synthesized inside `Source/DSP/PianoModel.cpp` (with the unused
`Source/DSP/Measured*.h` headers removed in `3.0.0`). The historical
attributions below cover those earlier fits and the ongoing benchmarks.

Salamander Grand Piano V3 recordings are by **Alexander Holm**, licensed under
[Creative Commons Attribution 3.0 Unported](https://creativecommons.org/licenses/by/3.0/).
The pinned upstream source, original metadata, license and modification record
are retained under `Experiments/Research/GrandPianoV2/reference/`. See
[ATTRIBUTION.md](./SALAMANDER-ATTRIBUTION.md) and
[LICENSE-CC-BY-3.0.txt](./SALAMANDER-CC-BY-3.0.txt).

The grands' action is fitted from these recordings (the set pinned in
`Tools/corpus/salamander-v3.json`), and they are the grand's benchmark
(`Tools/benchmark_recordings.py`). This attribution does not imply
endorsement by the recording author or instrument maker.

The upright's action is fitted the same way from the **Helsinki 1967
Tube-Ribbon Edition** recordings by **Mikko Patama**. Its author permits Keyra
to derive numerical parameters from its recordings provided the recordings
themselves are not distributed (his permission, as the project owner relayed
it on 28 October 2026). `Tools/corpus/helsinki-1967.json` pins the measured
set by SHA256 and `Tools/decode_helsinki.py` reads it from a copy of the
library. This attribution does not imply endorsement by the recording author.

**Constants of the model.** The hammers' stiffness, the strings' losses and
the frame's knock were set against notes of "Steinway Grand" for Decent
Sampler by **Jon Meyer**, from a copy of the library
(`Tools/corpus/hamburg-grand.json` pins the set by SHA256 and
`Tools/decode_hamburg.py` reads it). The upright's hammer stiffness was set
against eleven forte notes of the ENSTDkCl upright in **MAPS** (V. Emiya,
N. Bertin, B. David and R. Badeau, "MAPS: a piano database for multipitch
estimation and automatic transcription of music", Télécom ParisTech, 2010),
licensed under
[CC BY-NC-SA 2.0 FR](https://creativecommons.org/licenses/by-nc-sa/2.0/fr/).
Since 2.1.0 the velocity's law, how steeply the felt stiffens, what the
bridge takes from the upper strings, where the board's radiation begins to
fall and how far apart a pair's channels may be were set against the
Salamander recordings above, and the velocity's law was compared with the
same MAPS upright's notes. Since 2.3.0 how far the iron frame gives under a
blow, and up to what frequency, were set against the Salamander recordings
and against pedal-down notes of "Yamaha C3" for Decent Sampler by
**wesleywilson29** (Pianobook), from a copy of the library
(`Tools/corpus/yamaha-c3.json` pins it by SHA256, and
`Tools/corpus/yamaha-c3-pedal-wash.json` holds the band levels
`Tools/benchmark_pedal_wash.py` compares, no audio). Since 2.4.0 the two
knocks under a note, the top octave's hammers and strings, the close pair's
share of the room and how far the action's noises vary were set against the
Salamander recordings, and the upright's thump against the same MAPS
upright's notes at three loudnesses. From each, a handful
of numbers was compared and a constant chosen; nothing is copied. These
credits do not imply endorsement by the authors or the instruments' makers.

**Benchmarks.** 1.x also measured VCSL Keys' "Grand Piano, K" (Versilian
Studios, CC0 1.0) and "Grandpa's Piano" (David Hawkins, Pianobook) for two
pianos that 2.0.0 no longer has; their corpus pins remain under
`Tools/corpus/`.

Keyra's playing of whole phrases is set beside the openings of thirty
performances of **MAESTRO v3.0.0** (Curtis Hawthorne and others, "Enabling
Factorized Piano Music Modeling and Generation with the MAESTRO Dataset",
ICLR 2019), licensed under
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).
Nothing from the dataset is copied: no recording, MIDI file or excerpt of it
is in this repository, a Keyra build or any audio Keyra publishes.
`Tools/fetch_maestro.py` fetches the openings for measurement and
`Tools/corpus/maestro-v3.json` pins them by SHA256; the differences
`Tools/benchmark_phrases.py` reads are reported as numbers. This credit does not imply endorsement by the dataset's authors,
the performers or the instrument's maker.

## ProtocodusDSP

Keyra's reverberator (`ConcertHall.h`), microphone models (`Microphone.h`), and
output limiter (`OutputStage.h`) come from the `External/ProtocodusDSP`
submodule, covered by [`External/ProtocodusDSP/LICENSE`](./PROTOCODUS-DSP-LICENSE.txt)
(PolyForm Noncommercial License 1.0.0 with official-build commercial-use
permission; shipped as `ProtocodusDSP-LICENSE.txt` in release packages):

> Required Notice: Copyright (c) 2026 Protocodus (https://protocodus.cz)

Complete third-party numerical attributions for `External/ProtocodusDSP` are
retained in [`External/ProtocodusDSP/THIRD_PARTY_NOTICES.md`](#protocodus-dsp-notices)
(shipped as `ProtocodusDSP-THIRD_PARTY_NOTICES.md` in release packages),
including the required notices used via `ProtocodusDSP/Math/FastMath.h`:

- **fdlibm** (Sun Microsystems, as FreeBSD's msun carries it): polynomial
  coefficients of `Sin` and `Cos` (`__kernel_sin`, `__kernel_cos`) and the
  three-part pi/2 reduction (`__ieee754_rem_pio2`) in `FastMath.h`:
  > Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
  > Developed at SunSoft, a Sun Microsystems, Inc. business.
  > Permission to use, copy, modify, and distribute this software is freely
  > granted, provided that this notice is preserved.
- **Cephes Mathematical Library** (Stephen L. Moshier): polynomial and rational
  coefficients of `Tanh`, `Tan`, and `Atan` in `FastMath.h` (may be used freely;
  redistributed under the 3-clause BSD licence as carried by SciPy).
- **SplitMix64** (CC0, Sebastiano Vigna; Steele, Lea & Flood 2014) and **the
  ziggurat method** (Marsaglia & Tsang 2000; Doornik 2005), alongside circuit
  references in `Circuits/PiezoPreamp.h`, are detailed in
  [`External/ProtocodusDSP/THIRD_PARTY_NOTICES.md`](#protocodus-dsp-notices).

## Protocodus DSP notices

Protocodus DSP's own source code is covered by `LICENSE`. Apart from the
MIT-licensed DSPFilters prototype synthesis adapted in
`Source/ProtocodusDSP/Filters/IirDesign.h` (reproduced with its copyright and
permission notice below), the library bundles no third-party source code; the
other published works below supply numbers or equations that the code uses, and
are credited beside the code that uses them.

- Cephes Mathematical Library, Stephen L. Moshier: the polynomial and
  rational coefficients of `Tanh`, `Tan` and `Atan` in
  `Source/ProtocodusDSP/Math/FastMath.h`. Cephes states that it "may be used
  freely"; its author has also permitted its redistribution under the
  3-clause BSD licence (as SciPy carries it).
- fdlibm (Sun Microsystems, as FreeBSD's msun carries it): the polynomial
  coefficients of `Sin` and `Cos` (`__kernel_sin`, `__kernel_cos`) and the
  three-part pi/2 of their reduction (`__ieee754_rem_pio2`), in
  `Source/ProtocodusDSP/Math/FastMath.h`. "Copyright (C) 1993 by Sun
  Microsystems, Inc. All rights reserved. Developed at SunSoft, a Sun
  Microsystems, Inc. business. Permission to use, copy, modify, and
  distribute this software is freely granted, provided that this notice is
  preserved."
- SplitMix64 (Guy L. Steele Jr., Doug Lea and Christopher H. Flood, "Fast
  splittable pseudorandom number generators", OOPSLA 2014) with the mixing
  constants of Sebastiano Vigna's `splitmix64.c`, which he dedicated to the
  public domain (CC0): `Random` in `Source/ProtocodusDSP/Math/Random.h`.
- The ziggurat method (George Marsaglia and Wai Wan Tsang, "The Ziggurat
  Method for Generating Random Variables", Journal of Statistical Software
  5(8), 2000) in Jurgen A. Doornik's layout ("An Improved Ziggurat Method to
  Generate Normal Random Samples", 2005): the 128-layer constants of
  `Random::Gaussian`, in the same header.
- Rod Elliott, ESP Project 202 Figure 1, and Texas Instruments, OPA2134
  datasheet SBOS058B, supply the preamp topology and component limits in
  `Circuits/PiezoPreamp.h`. Manfred Zollner, *Physics of the Electric Guitar*,
  chapter 6, supplies the measured Ovation piezo element characteristics.
- DSPFilters ("A Collection of Useful C++ Classes for Digital Signal
  Processing"), Copyright (c) 2009 by Vinnie Falco
  (`https://github.com/vinniefalco/DSPFilters`), MIT License: analog prototype
  pole/zero layouts, Laguerre complex polynomial root finder, Constantinides
  s-to-z frequency transforms, and Papoulis Optimum 'L' Legendre polynomial
  synthesis (after C. Bond / A. Papoulis, Proc. IRE 1959) adapted in
  `Source/ProtocodusDSP/Filters/IirDesign.h`. Closed-form Landen-transformation
  Jacobi elliptic synthesis and Type I/II/Elliptic shelving equations follow
  S. J. Orfanidis (*Lecture Notes on Elliptic Filter Design*, 2005; *High-Order
  Digital Parametric Equalizer Design*, 2005).

  > MIT License — Copyright (c) 2009 by Vinnie Falco
  >
  > Permission is hereby granted, free of charge, to any person obtaining a copy
  > of this software and associated documentation files (the "Software"), to deal
  > in the Software without restriction, including without limitation the rights
  > to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  > copies of the Software, and to permit persons to whom the Software is
  > furnished to do so, subject to the following conditions:
  >
  > The above copyright notice and this permission notice shall be included in
  > all copies or substantial portions of the Software.
  >
  > THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  > IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  > FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  > AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  > LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  > OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
  > THE SOFTWARE.

- **Signalsmith Audio DSP** — Modified real-time mixed-radix / Stockham FFT
  (`MixedRadixFft`, `ModifiedRealFft` in
  `Source/ProtocodusDSP/Spectral/MixedRadixFft.h`), Kaiser bandwidth &
  perfect-reconstruction window scaling (`KaiserBetaForBandwidth`,
  `ForcePerfectReconstruction` in `Source/ProtocodusDSP/Spectral/Windows.h`),
  drift-free ring box filter & cascaded box-stack smoother (`BoxSum`,
  `BoxStackFilter` in `Source/ProtocodusDSP/Control/Smoother.h`), and
  one-sided / Nyquist-matched biquad designs (`DesignOneSided`, `DesignVicanek`,
  `DesignWithMethod` in `Source/ProtocodusDSP/Filters/Biquad.h`), adapted from
  Geraint Luff's Signalsmith Audio C++ DSP library.

  > MIT License — Copyright (c) 2020–2024 Geraint Luff / Signalsmith Audio
  >
  > Permission is hereby granted, free of charge, to any person obtaining a copy
  > of this software and associated documentation files (the "Software"), to deal
  > in the Software without restriction, including without limitation the rights
  > to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  > copies of the Software, and to permit persons to whom the Software is
  > furnished to do so, subject to the following conditions:
  >
  > The above copyright notice and this permission notice shall be included in
  > all copies or substantial portions of the Software.
  >
  > THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  > IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  > FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  > AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  > LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  > OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
  > THE SOFTWARE.

- **Cycfi Q DSP Library** — Bitstream XOR autocorrelation sub-sample pitch
  detector (`BitstreamPitchDetector` in
  `Source/ProtocodusDSP/Spectral/PitchDetector.h`) and Pascal binomial
  FIR 2x decimators (`BinomialDecimator2x`, `BinomialDecimatorChain` in
  `Source/ProtocodusDSP/Oversampling/BinomialDecimator.h`), adapted from
  Joel de Guzman's Cycfi Q DSP Library (`zero_crossing_collector.hpp`,
  `bitstream_acf.hpp`, `bacf_period_detector.hpp`, `fast_downsample.hpp`).

  > MIT License — Copyright (c) 2014–2024 Joel de Guzman / Cycfi Research
  >
  > Permission is hereby granted, free of charge, to any person obtaining a copy
  > of this software and associated documentation files (the "Software"), to deal
  > in the Software without restriction, including without limitation the rights
  > to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  > copies of the Software, and to permit persons to whom the Software is
  > furnished to do so, subject to the following conditions:
  >
  > The above copyright notice and this permission notice shall be included in
  > all copies or substantial portions of the Software.
  >
  > THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  > IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  > FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  > AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  > LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  > OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
  > THE SOFTWARE.

- **MoogLadders (HyperionModel)** — Ratio-gain relinearized ZDF transistor ladder
  equations (`MoogLadderT`, `MoogLadder`, `MoogLadderPair`, `MoogLadderTanh`,
  `MoogLadderTanhPair` in `Source/ProtocodusDSP/Filters/MoogLadder.h`)
  adapted from Dimitri Diakopoulos's `MoogLadders` (`HyperionModel.h`),
  released under the Unlicense (public domain).

## Browser runtime

The browser builds include routines from LLVM, WASI libc and musl. Binaryen generates the JavaScript build. [Runtime licenses](../../oregana/dsp/RUNTIME-LICENSES.txt)
