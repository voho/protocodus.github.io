#!/usr/bin/env python3
"""Record the co-driver with the open Kokoro-82M speech model.

Usage: node scripts/rally/list-calls.mjs | build-codriver.py MODEL.onnx VOICE.bin
Needs kokoro-onnx, scipy and ffmpeg. The weights and the voice are Apache-2.0.
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from kokoro_onnx import Kokoro
from scipy.signal import butter, sosfilt

OUT = Path(__file__).resolve().parents[2] / 'fun/rally/audio'
SR = 24000
# Everything the co-driver says apart from the pace notes: (key, words).
LINES = [
    ('ready', 'Notes are ready. Let\'s go!'),
    ('go', 'Go, go, go!'),
    ('ahead', 'We\'re up on the split. Keep pushing!'),
    ('behind', 'We\'re down on the split. Push!'),
    ('crash', 'Careful!'),
    ('off', 'Get it back on the road!'),
    ('recover', 'Okay. Lost three seconds. Go!'),
    ('wrong', 'Wrong way! Turn it around!'),
    ('last', 'Flat out to the finish!'),
    ('best', 'Over the finish. That is our best time!'),
    ('done', 'Over the finish. Good run.'),
]


def intercom(x):
    """A helmet microphone: no lows, no air, and heavy levelling."""
    x = sosfilt(butter(3, [280, 4300], 'bandpass', fs=SR, output='sos'), x)
    level = np.sqrt(sosfilt(butter(1, 14, fs=SR, output='sos'), x * x).clip(1e-7))
    x = x / (level + 0.35 * level.max()) * level.max()
    return np.tanh(2.4 * x / np.abs(x).max()) * 0.86


model, voice = sys.argv[1:]
with tempfile.TemporaryDirectory() as work:
    voices = Path(work) / 'voices.npz'
    np.savez(voices, codriver=np.fromfile(voice, dtype=np.float32).reshape(-1, 1, 256))
    kokoro = Kokoro(model, str(voices))
    lines = [(words, words[0].upper() + words[1:] + '!') for words in sys.stdin.read().split('\n') if words] + LINES
    clips, sprite, at = {}, [], 0.05
    sprite.append(np.zeros(int(at * SR)))
    for key, words in lines:
        sound, rate = kokoro.create(words, voice='codriver', speed=1.2, lang='en-us')
        loud = np.flatnonzero(np.abs(sound) > 0.02 * np.abs(sound).max())
        sound = intercom(sound[max(0, loud[0] - 480): loud[-1] + 1200].astype(np.float64))
        fade = np.linspace(0, 1, 240)
        sound[:240] *= fade
        sound[-240:] *= fade[::-1]
        clips[key] = [round(at, 3), round(len(sound) / SR, 3)]
        # Silence between clips keeps MP3 frames from bleeding into the next one.
        sprite += [sound, np.zeros(int(0.08 * SR))]
        at += len(sound) / SR + int(0.08 * SR) / SR
    pcm = (np.concatenate(sprite) * 32767).astype('<i2').tobytes()
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', '1', '-i', '-',
                    '-b:a', '40k', str(OUT / 'codriver.mp3')], input=pcm, check=True)
manifest = json.loads((OUT / 'manifest.json').read_text())
manifest['codriver'] = {'file': 'codriver.mp3', 'clips': clips}
(OUT / 'manifest.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')
print(f'{len(clips)} clips, {at:.1f} s')
