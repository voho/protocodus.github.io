# Streng playing room

The [player](https://protocodus.cz/fun/streng/) has a live keyboard, patch import
and export, and 51 performances. Use [the cello comparison](https://protocodus.cz/fun/streng/#mic-cellos-live)
to open the mixer. Press Play, then R to switch between the model and the recording.
On a narrow screen, Zoom brings either half of the panel closer. Use the arrows or
swipe the wood to move between sides. Fit restores the whole panel.

## Building the instrument

Use WASI SDK 25.0 (Clang and LLD 19.1.5), a native C++17 compiler and Python 3.
Initialize the product checkout's `External/ProtocodusDSP` before building. The
build reads committed trees at `revision.txt` and the corresponding shared library
gitlink. It writes both revisions to `fun/streng/dsp/SOURCE.txt`.

```sh
export WASI_SDK_PATH=/path/to/wasi-sdk-25.0
products=/path/to/dsp-product-lib
git -C "$products" fetch origin main
bash scripts/streng/build-dsp.sh "$products"
node tests/player-sources.mjs "$products"
node tests/streng/parity.mjs "$products"
```

The two renderers compile the same product and bridge. Both expose the 48 model
controls in their original order, followed by six performance inputs. The build
exports the control scales and eight factory sounds from the product. Native
parity tests cover all eight, microphone automation, a manual bow and lift,
pedals and note overlap at 44.1, 48 and 96 kHz. The supplied comparisons use
a fixed 48 kHz timeline. A stereo safety ceiling of 0.98 applies after the mix.

## Updating the listening material

Use the reviewed local Streng playing room for the same revision. Pass the
directory containing `Play.html` and `Play/`. Its embedded scalar renderer must
match the fresh WebAssembly build. The importer takes the panel layout, original
artwork, reconstructed scores, credited excerpts and download files. The browser
draws its own patch icons and rear connections. Host SDK artwork stays local.

```sh
python3 scripts/streng/import-player.py /path/to/playing-room
node tests/streng/assets.mjs
npm run test:streng
```

The importer uses Python 3.10 or later. Each take's ZIP contains a MIDI file and
patch per part, automation, notes and source links. The references are independent
of the synthesizer. They load on comparison playback, and related examples reuse
the same recording. The credits manifest records SHA-256 for each delivered WAV.
For lessons with a 16-bit listening copy it also records the source master hash.
After changing a reference, check the matched levels, timing, licence and source
links in the player and downloads. The Spheres excerpts and derived timing data
use [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

## Performance inputs

Click MIDI to grant access. The browser accepts note on and off, pitch bend, and
the following controllers. Browser assignments are independent of Reason Remote.

| CC | Function |
| --- | --- |
| 1 / 33 | Mod wheel and low seven bits |
| 5 / 7 / 11 | Timing, volume and expression |
| 16 / 17 / 18 / 19 | Absolute bow position, lift, tilt and string |
| 20 / 21 / 22 / 23 | Speed, vibrato input, pressure and texture |
| 24 / 25 / 26 / 27 | Close, Live, XY and Distant mic pairs |
| 64 | Sustain pedal |
| 73 / 74 | Attack and contact point |
| 76 / 78 / 80 | Vibrato rate, onset and manual bowing |
| 91 / 92 | Reverb and tremolo |
| 120 / 123 | Silence |

The player reports the first playable model note once per page. Recording-only
playback and controller movement do not count. Audio, MIDI, patches and local
file names stay on the listener's device.
