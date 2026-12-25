#!/usr/bin/env python3
"""Record the co-driver with the open Kokoro-82M speech model.

Usage: node scripts/rally/list-calls.mjs | build-codriver.py MODEL.onnx VOICE.bin
Needs kokoro-onnx, scipy and ffmpeg. The weights and the voice are Apache-2.0.
"""
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from kokoro_onnx import Kokoro
from scipy.signal import butter, resample, sosfilt

OUT = Path(__file__).resolve().parents[2] / 'fun/rally/audio/codriver'
SR = 48000
rng = np.random.default_rng(1985)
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
    """A good helmet microphone: little rumble, a firm level and a trace of its amplifier."""
    x = sosfilt(butter(2, 150, 'highpass', fs=SR, output='sos'), x)
    x = x + 0.35 * sosfilt(butter(1, [2200, 5200], 'bandpass', fs=SR, output='sos'), x)
    level = np.sqrt(sosfilt(butter(1, 9, fs=SR, output='sos'), x * x).clip(1e-9))
    x = x / (level + 0.6 * level.max()) * level.max()
    return np.tanh(1.5 * x / np.abs(x).max()) / np.tanh(1.5)


def cabin(x):
    """The voice in the middle, and what the glass and the doors return to each ear."""
    t = np.arange(int(0.06 * SR)) / SR
    walls = sosfilt(butter(1, [250, 4200], 'bandpass', fs=SR, output='sos'), rng.normal(size=(2, len(t))) * np.exp(-t / 0.009) * (t > 0.0015))
    walls *= 0.3 / np.sqrt((walls ** 2).sum(axis=1, keepdims=True))
    ears = np.array([np.convolve(x, wall) for wall in walls])
    ears[:, :len(x)] += x
    return ears * 0.72 / np.abs(ears).max()


model, voice = sys.argv[1:]
OUT.mkdir(exist_ok=True)
with tempfile.TemporaryDirectory() as work:
    voices = Path(work) / 'voices.npz'
    np.savez(voices, codriver=np.fromfile(voice, dtype=np.float32).reshape(-1, 1, 256))
    kokoro = Kokoro(model, str(voices))
    lines = [(words, words[0].upper() + words[1:] + '!') for words in sys.stdin.read().split('\n') if words] + LINES
    for key, words in lines:
        sound, rate = kokoro.create(words, voice='codriver', speed=1.2, lang='en-us')
        loud = np.flatnonzero(np.abs(sound) > 0.02 * np.abs(sound).max())
        sound = sound[max(0, loud[0] - 480): loud[-1] + 1200].astype(np.float64)
        sound = intercom(resample(sound, len(sound) * SR // rate))
        fade = np.linspace(0, 1, 480)
        sound[:480] *= fade
        sound[-480:] *= fade[::-1]
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', '2', '-i', '-',
                        '-b:a', '256k', str(OUT / f'{key.replace(" ", "-")}.mp3')], input=(cabin(sound).T * 32767).astype('<i2').tobytes(), check=True)
print(f'{len(lines)} lines')
