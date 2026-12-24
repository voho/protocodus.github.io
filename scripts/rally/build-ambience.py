#!/usr/bin/env python3
"""Make the crowd, rain, night and birdsong loops. Nothing here is a field recording.

Usage: build-ambience.py MODEL.onnx VOICES_DIR
The crowd is many voices of the open Kokoro-82M speech model (Apache-2.0),
layered with synthesized claps, whistles and an air horn; the rest is synthesized.
Needs kokoro-onnx, scipy and ffmpeg.
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from kokoro_onnx import Kokoro
from scipy.signal import butter, resample, sosfilt

OUT = Path(__file__).resolve().parents[2] / 'fun/rally/audio'
SR = 32000
LEAD = 0.1
rng = np.random.default_rng(1985)
VOICES = ['am_adam', 'am_eric', 'am_fenrir', 'am_liam', 'am_michael', 'am_puck', 'bm_george', 'bm_lewis',
          'af_bella', 'af_nova', 'af_sarah', 'bf_emma', 'em_alex', 'ef_dora', 'im_nicola', 'if_sara']
SHOUTS = ['Woo! Woo hoo!', 'Hey! Hey! Hey!', 'Yeah! Yeah!', 'Go! Go! Go! Go!', 'Come on! Come on!', 'Whoa! Yeah!']


def shape(x, kind, cutoff, order=2):
    return sosfilt(butter(order, cutoff, kind, fs=SR, output='sos'), x)


def add(loop, at, sound):
    """Mix a sound into a loop; what runs past the end continues at the start."""
    index = (int(at * SR) + np.arange(len(sound))) % len(loop)
    np.add.at(loop, index, sound)


def level(x, rms):
    return x * rms / np.sqrt(np.mean(x * x))


def circular(x, impulse):
    """Convolve so that the tail wraps, which keeps the loop seamless."""
    return np.fft.irfft(np.fft.rfft(x) * np.fft.rfft(impulse, len(x)), len(x))


def crowd(model, voices, seconds=11):
    voiced, claps, extras = (np.zeros(int(seconds * SR)) for _ in range(3))
    with tempfile.TemporaryDirectory() as work:
        styles = Path(work) / 'voices.npz'
        np.savez(styles, **{v: np.fromfile(voices / f'{v}.bin', dtype=np.float32).reshape(-1, 1, 256) for v in VOICES})
        kokoro = Kokoro(model, str(styles))
        for i, voice in enumerate(VOICES):
            for words in (SHOUTS[i % len(SHOUTS)], SHOUTS[(i * 3 + 1) % len(SHOUTS)]):
                sound, rate = kokoro.create(words, voice=voice, speed=0.85, lang='en-us')
                for _ in range(3):
                    # Raised voices are higher and flatter in level than speech.
                    lifted = resample(sound, int(len(sound) * SR / rate / rng.uniform(1.12, 1.42)))
                    lifted = np.tanh(5 * shape(lifted / np.abs(lifted).max(), 'highpass', 350))
                    add(voiced, rng.uniform(0, seconds), level(lifted, 0.1) * rng.uniform(0.25, 1))
    for _ in range(26):
        beat, at, loud, tone = rng.uniform(0.19, 0.27), rng.uniform(0, 0.3), rng.uniform(0.2, 1), rng.uniform(750, 1700)
        while at < seconds:
            n = int(0.035 * SR)
            clap = shape(rng.normal(size=n) * np.exp(-np.arange(n) / SR / 0.006), 'bandpass', [tone, tone * 2.2], 1)
            add(claps, at, clap * loud)
            at += beat * rng.uniform(0.93, 1.07)
    for at in np.arange(4) * seconds / 4 + rng.uniform(0, 1.5, 4):
        t = np.arange(int(rng.uniform(0.5, 0.9) * SR)) / SR
        pitch = rng.uniform(2100, 2700) * (1 + 0.28 * np.sin(np.pi * t / t[-1]) ** 2)
        add(extras, at, np.sin(2 * np.pi * np.cumsum(pitch) / SR) * np.sin(np.pi * t / t[-1]) ** 0.5 * 0.5)
    t = np.arange(int(1.1 * SR)) / SR
    horn = sum(np.tanh(3 * np.sin(2 * np.pi * f * t)) for f in (415, 523))
    add(extras, seconds * 0.55, shape(horn, 'lowpass', 2300) * np.minimum(1, np.minimum(t, t[-1] - t) / 0.03) * 0.4)
    dry = level(voiced, 0.11) + level(claps, 0.05) + level(extras, 0.025)
    t = np.arange(int(0.9 * SR)) / SR
    echo = shape(rng.normal(size=len(t)), 'lowpass', 2600) * np.exp(-t * 7)
    return dry + level(circular(dry, echo), 0.055)


def rain(seconds=7):
    """Drops on a thin roof: a hiss and thousands of small resonant taps."""
    n = int(seconds * SR)
    loop = np.zeros(n)
    t = np.arange(int(0.03 * SR)) / SR
    for _ in range(int(seconds * 420)):
        tone = 320 * 2 ** rng.uniform(0, 3.4)
        tap = np.sin(2 * np.pi * tone * t + rng.uniform(0, 6)) * np.exp(-t / rng.uniform(0.0015, 0.007))
        add(loop, rng.uniform(0, seconds), tap * rng.exponential(0.5) ** 1.4)
    hiss = np.fft.rfft(rng.normal(size=n))
    f = np.fft.rfftfreq(n, 1 / SR)
    hiss *= 1 / (1 + (f / 900) ** 1.1) * (f > 90)
    return level(loop, 0.1) + level(np.fft.irfft(hiss, n), 0.075)


def night(seconds=8):
    """Field crickets, each with its own pitch, rhythm and distance."""
    loop = np.zeros(int(seconds * SR))
    t = np.arange(int(0.017 * SR)) / SR
    for _ in range(9):
        tone, loud = rng.uniform(3900, 5100), rng.uniform(0.12, 1) ** 1.5
        chirps = round(seconds / rng.uniform(0.42, 0.95))
        pulses, offset = rng.integers(3, 6), rng.uniform(0, 1)
        for k in range(chirps):
            for j in range(pulses):
                pulse = np.sin(2 * np.pi * tone * t) * np.sin(np.pi * t / t[-1]) ** 2
                add(loop, (k * seconds / chirps + offset + j * 0.031) % seconds, pulse * loud * (0.6 + 0.13 * j))
    return level(loop, 0.06)


def birds(seconds=14):
    loop = np.zeros(int(seconds * SR))
    for _ in range(9):
        at, loud = rng.uniform(0, seconds), rng.uniform(0.15, 1)
        base, notes = rng.uniform(2600, 4600), rng.integers(3, 9)
        for _ in range(notes):
            t = np.arange(int(rng.uniform(0.05, 0.16) * SR)) / SR
            u = t / t[-1]
            pitch = base * (1 + rng.uniform(-0.18, 0.22) + rng.uniform(-0.25, 0.25) * u + 0.03 * np.sin(2 * np.pi * 34 * t))
            add(loop, at, np.sin(2 * np.pi * np.cumsum(pitch) / SR) * np.sin(np.pi * u) ** 1.3 * loud)
            at += t[-1] + rng.uniform(0.03, 0.1)
    t = np.arange(int(0.8 * SR)) / SR
    echo = rng.normal(size=len(t)) * np.exp(-t * 8)
    return level(loop, 0.05) + level(circular(loop, echo), 0.014)


model, voices = sys.argv[1], Path(sys.argv[2])
manifest = json.loads((OUT / 'manifest.json').read_text())
for name, loop, rate in (('crowd', crowd(model, voices), '56k'), ('rain', rain(), '56k'), ('night', night(), '40k'), ('birds', birds(), '40k')):
    loop = np.tanh(loop / max(1, np.abs(loop).max() / 1.4))
    lead = int(LEAD * SR)
    pcm = (np.concatenate([loop[-lead:], loop, loop[:lead]]) * 32000).astype('<i2').tobytes()
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', '1', '-i', '-',
                    '-b:a', rate, str(OUT / f'{name}.mp3')], input=pcm, check=True)
    manifest['fx'][name] = {'file': f'{name}.mp3', 'loopStart': LEAD, 'loopEnd': round(LEAD + len(loop) / SR, 4)}
    print(name, (OUT / f'{name}.mp3').stat().st_size, 'peak', round(np.abs(loop).max(), 2), 'rms', round(float(np.sqrt(np.mean(loop ** 2))), 3))
(OUT / 'manifest.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')
