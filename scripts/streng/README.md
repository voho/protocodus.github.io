# Streng browser instrument

[Play Streng](https://protocodus.cz/fun/streng/) with a computer keyboard, MIDI or touch.
Use Z and X to change octaves and Esc to silence the instrument. Zoom brings
either half of the panel closer on small screens. All development recordings,
comparisons and example downloads stay in the local listening room.

## Strings

On Player leave all four string names unlit for automatic fingering. Pick
one or several for a phrase. In Sound turn on Cue keys to hold MIDI 12–15
for a temporary choice, ordered from lowest string to highest. Release
the cue to use the panel again. The player chooses another string when
the pitch is out of reach. The switches and cues affect new notes only.

Patches save all four switches. Importing an older file with a single
string choice lights its corresponding switch. CC19 chooses Auto or one
of the four strings, replacing the current selection.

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

The two renderers compile the same product and bridge. The bridge keeps slots
0–47 in model order and uses slot 42 for string IV. Slots 48–53 carry the
performance inputs. Slots 54–56 select strings III, II and I. The bridge
passes the four choices to the engine as one set of preferred strings. The build
exports the control scales and eight factory sounds from the product. Native
parity tests cover all eight, string preferences and held cues,
microphone automation, a manual bow and lift,
pedals and note overlap at 44.1, 48 and 96 kHz. The cello checks also cover
a quick low descent, a quiet string catch and a change from separated
strokes to Staccato. The Legato test crosses to the open D from both sides
with a short gap to exercise the stopping finger. A second test leaves only
11 ms between D3 and G3 at 44.1 and 48 kHz. The section test reduces
eight cellos to two during F2 and follows two seconds of release.
A stereo safety ceiling
of 0.98 applies after the mix. The worklet runs one engine per player page.

## Panel assets

Use `python3 scripts/streng/import-panel.py /path/to/Play` to refresh original
panel art from the reviewed local panel export. The browser draws its host
hardware. Only the artwork and widget layout are imported. Run
`node tests/streng/assets.mjs` and `npm run test:streng` before publishing.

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

The player reports the first playable model note once per page. Controller movement alone does not count. Audio, MIDI, patches and local
file names stay on the listener's device.
