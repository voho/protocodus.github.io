"""Render Podcare's sample podcast: two AI voices, then every fault Podcare repairs.

Needs `pip install kokoro-onnx soundfile scipy pyroomacoustics` and, in MODEL_DIR, the
Kokoro v1.0 model files (Apache-2.0) from
https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0

Usage: python scripts/podcare-sample.py MODEL_DIR
"""
import sys
from pathlib import Path

import numpy as np
import pyroomacoustics as pra
import soundfile as sf
from kokoro_onnx import Kokoro
from scipy.signal import butter, fftconvolve, resample_poly, sosfilt

SR = 48000
OUT = Path(__file__).resolve().parent.parent / "product/podcare/sample"
HOST, GUEST = "af_heart", "am_michael"

# (voice, gap in seconds before the line, text)
SCRIPT = [
    (HOST, 0.9, "Welcome back to the show. This week we've both been playing with things from Protocodus."),
    (GUEST, 0.35, "That's the small audio studio in Prague, right? And sorry about the sound. I'm in the kitchen, next to the fridge."),
    (HOST, 0.3, "Perfect! We'll fix it later. So, what did you try?"),
    (GUEST, 0.35, "The church organ. Fifty-one stops, and none of it is recorded. They model how the pipes and the wind really behave."),
    (HOST, 0.3, "A whole church, on your laptop."),
    (GUEST, 0.3, "And the neighbours love it."),
    (HOST, 3.4, "Sorry, I bumped the desk. Anyway, I tried Podcare. It cleans up podcasts, right in the browser."),
    (GUEST, 0.35, "Even this one? With the hum, the echo and the hiss?"),
    (HOST, 0.3, "Especially this one. It's free, and nothing leaves your computer."),
    (GUEST, 0.3, "Okay. Press the button."),
]

rng = np.random.default_rng(78)


def db(x):
    return 10 ** (x / 20)


def band(x, lo, hi, order=2):
    return sosfilt(butter(order, [lo, hi], "bandpass", fs=SR, output="sos"), x)


def speech_rms(x):
    active = np.abs(x) > 0.01
    return np.sqrt(np.mean(x[active] ** 2))


def room(x, size, absorption, source, mic):
    shoebox = pra.ShoeBox(size, fs=SR, materials=pra.Material(absorption), max_order=60)
    shoebox.add_source(source)
    shoebox.add_microphone(mic)
    shoebox.compute_rir()
    ir = shoebox.rir[0][0]
    ir = ir[np.argmax(np.abs(ir)):]  # keep the direct sound on time
    return fftconvolve(x, ir / np.abs(ir).max())[: len(x)]


def hum(n, freq, level):
    t = np.arange(n) / SR
    parts = [(1, 1), (2, 0.6), (3, 0.5), (4, 0.25), (5, 0.3), (7, 0.15)]
    return db(level) * sum(a * np.sin(2 * np.pi * freq * k * t + k) for k, a in parts)


def hiss(n, level):
    pink = np.fft.irfft(
        np.fft.rfft(rng.standard_normal(n)) / np.maximum(1, np.arange(n // 2 + 1) * SR / n / 200) ** 0.35, n
    )
    return db(level) * pink / pink.std()


def burst(x, at, dur, freq, amp, decay):
    i, n = int(at * SR), int(dur * SR)
    t = np.arange(n) / SR
    x[i : i + n] += amp * np.sin(2 * np.pi * freq * t) * np.exp(-t * decay) * np.minimum(1, t / 0.004)


def main(model_dir):
    tts = Kokoro(f"{model_dir}/kokoro-v1.0.onnx", f"{model_dir}/voices-v1.0.bin")
    lines, cursor = [], 0.0
    for voice, gap, text in SCRIPT:
        audio, sr = tts.create(text, voice=voice, speed=1.06, lang="en-us")
        audio = resample_poly(audio, SR, sr)
        cursor += gap
        lines.append((voice, cursor, audio))
        cursor += len(audio) / SR
    n = int((cursor + 1.6) * SR)
    host, guest = np.zeros(n), np.zeros(n)
    for voice, start, audio in lines:
        i = int(start * SR)
        (host if voice == HOST else guest)[i : i + len(audio)] += audio
    host *= db(-17) / speech_rms(host)
    guest *= db(-17) / speech_rms(guest)

    # Each mic also hears the other person.
    host_mic = room(host, [4.2, 3.6, 2.6], 0.35, [1.2, 1.5, 1.2], [1.4, 1.6, 1.2]) + 0.05 * guest
    guest_mic = room(guest, [6.4, 5.2, 3.0], 0.14, [1.6, 1.7, 1.4], [2.7, 2.4, 1.2]) + 0.1 * host

    starts = [s for _, s, _ in lines]
    ends = [s + len(a) / SR for _, s, a in lines]

    # Host: mains hum, popped P, bumped desk, breaths, lip smacks, and a gain set so hot that peaks clip.
    host_mic = host_mic * db(7)
    burst(host_mic, starts[2] - 0.01, 0.11, 70, 0.75, 22)
    burst(host_mic, ends[5] + 1.5, 0.22, 95, 0.85, 20)
    for i in (2, 6, 8):
        m = int(0.26 * SR)
        breath = band(rng.standard_normal(m), 900, 5200) * np.hanning(m)
        j = int((starts[i] - 0.3) * SR)
        host_mic[j : j + m] += 0.09 * breath
    for at in (0.45, ends[5] + 0.7, ends[5] + 2.4):
        m = int(0.006 * SR)
        smack = band(rng.standard_normal(m), 2000, 7000) * np.exp(-np.arange(m) / (0.0015 * SR))
        j = int(at * SR)
        host_mic[j : j + m] += 0.35 * smack
    host_mic = np.clip(host_mic + hum(n, 50, -36) + hiss(n, -56), -0.6, 0.6)

    # Guest: across a hard kitchen, quiet, noisy, late by 32 ms, with short dropouts and digital clicks.
    guest_mic = guest_mic * db(-9) + hum(n, 50, -46) + hiss(n, -44)
    guest_mic = np.concatenate([np.zeros(int(0.032 * SR)), guest_mic])[:n]
    for line, at, ms in ((1, 2.0, 18), (3, 1.4, 24), (3, 4.6, 15), (7, 1.0, 20)):
        j = int((starts[line] + at) * SR)
        guest_mic[j : j + int(ms / 1000 * SR)] = 0
    for line, at in ((1, 1.1), (1, 3.7), (3, 2.7), (7, 1.9)):
        j = int((starts[line] + at) * SR)
        guest_mic[j : j + 2] += [0.5, -0.35]

    OUT.mkdir(parents=True, exist_ok=True)
    for name, x in (("host-mic", host_mic), ("guest-mic", guest_mic)):
        sf.write(OUT / f"{name}.flac", np.clip(x, -1, 1).astype(np.float32), SR, subtype="PCM_16")
        print(name, f"{len(x) / SR:.1f}s peak {np.abs(x).max():.2f}")
    for (voice, _, text), s, e in zip(SCRIPT, starts, ends):
        print(f"{s:6.2f} {e:6.2f} {voice} {text}")


main(sys.argv[1])
