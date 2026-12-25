#!/usr/bin/env python3
"""Make every sound loop of the stage in stereo. Nothing here is a field recording.

Usage: build-loops.py MODEL.onnx VOICES_DIR
The voices in the crowd come from the open Kokoro-82M speech model (Apache-2.0).
Everything else is built from the events that make the sound: single raindrops,
bubbles, stones, wing beats and notes. Needs kokoro-onnx, scipy and ffmpeg.
LOOPS in fun/rally/audio.js holds the length of each one.
"""
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from kokoro_onnx import Kokoro
from scipy.signal import butter, resample, sosfilt

OUT = Path(__file__).resolve().parents[2] / 'fun/rally/audio'
SR = 48000
LEAD = 0.1  # of the loop is repeated on both sides, because MP3 smears its edges
rng = np.random.default_rng(1985)


def seconds_of(seconds):
    return np.arange(int(seconds * SR)) / SR


def shape(x, kind, cutoff, order=2):
    return sosfilt(butter(order, cutoff, kind, fs=SR, output='sos'), x)


def level(x, rms):
    return x * rms / np.sqrt(np.mean(x * x))


def ears(side):
    """How loud each ear hears a source at `side`, from -1 (left) to 1 (right)."""
    return np.sqrt(0.5 * (1 + 0.8 * np.multiply.outer([-1, 1], side)))


def coloured(n, curve, link=0.2):
    """Endless stereo noise with a given loudness over frequency. `link` is how much both ears share."""
    f = np.fft.rfftfreq(n, 1 / SR)
    f[0] = 1
    shared, own = (np.fft.rfft(rng.normal(size=(2, n))) for _ in range(2))
    return np.fft.irfft((np.sqrt(1 - link) * own + np.sqrt(link) * shared[:1]) * curve(f), n)


def sway(n, period, depth):
    """A slow, endless rise and fall around 1, different in each ear."""
    t, waves = np.arange(n) / n, max(1, round(n / SR / period))
    out = np.ones((2, n))
    for ear in out:
        for k in range(1, waves + 1):
            ear += depth / np.sqrt(waves) * np.sin(2 * np.pi * (k * t + rng.uniform()))
    return np.maximum(0.05, out)


def add(loop, at, sound, side=0.0):
    """Mix a sound into a loop. What runs past the end continues at the start."""
    index = (int(at * SR) + np.arange(len(sound))) % loop.shape[1]
    for ear, loud in zip(loop, ears(side)):
        np.add.at(ear, index, sound * loud)


def echo(loop, seconds, low, high):
    """The sound that comes back from trees and slopes. It wraps, so the loop stays seamless."""
    t = seconds_of(seconds * 5)
    tail = shape(rng.normal(size=(2, len(t))), 'bandpass', [low, high], 1) * np.exp(-t / seconds) * np.minimum(1, t / 0.02)
    return np.fft.irfft(np.fft.rfft(loop) * np.fft.rfft(tail, loop.shape[1]), loop.shape[1])


def scatter(n, sounds, rate, loud, width=1.0, gate=None):
    """Drop many copies of short sounds at random moments and places."""
    total = np.zeros((2, n // 2 + 1), complex)
    for sound, count in zip(sounds, rng.poisson(rate * n / SR / len(sounds), len(sounds))):
        at, side = rng.integers(0, n, count), rng.uniform(-width, width, count)
        amount = loud(count) * rng.choice([-1, 1], count) * (1 if gate is None else gate[at])
        # The far ear hears it quieter and up to 0.6 ms later.
        late = (np.abs(side) * 0.0006 * SR).astype(int)
        hits = np.zeros((2, n))
        for ear, sign, near in zip(hits, (-1, 1), ears(side)):
            np.add.at(ear, (at + np.where(side * sign < 0, late, 0)) % n, amount * near)
        total += np.fft.rfft(hits) * np.fft.rfft(sound, n)
    return np.fft.irfft(total, n)


def around(near, steep=1.0):
    """Loudness of sources spread evenly over the ground: a few close by, no louder than `near`, most far away."""
    return lambda count: np.minimum(near, 0.03 * rng.uniform(0.0004, 1, count) ** (-0.5 * steep))


def ticks(count, low, high, ring):
    """A drop or a stone hits something hard: a click and a short ring."""
    out = []
    for _ in range(count):
        t = seconds_of(0.02)
        tone = low * (high / low) ** rng.uniform()
        click = shape(rng.normal(size=len(t)) * np.exp(-t / rng.uniform(0.0003, 0.0012)), 'highpass', 900, 1)
        body = np.sin(2 * np.pi * tone * t + rng.uniform(0, 6)) * np.exp(-t / rng.uniform(*ring))
        out.append(level(click * rng.uniform(0.4, 1.2) + body, 0.1))
    return out


def bubbles(count, low, high):
    """An air bubble under water rings at a pitch set by its size, and rises as it nears the surface."""
    out = []
    for _ in range(count):
        tone = low * (high / low) ** rng.uniform()
        radius = 3.2 / tone
        damp = 0.13 / radius + 0.0072 * radius ** -1.5
        t = seconds_of(min(0.25, 7 / damp))
        rise = damp * rng.choice([0, 0.02, 0.06, 0.12], p=[0.35, 0.3, 0.25, 0.1])
        phase = 2 * np.pi * np.cumsum(tone * (1 + rise * t)) / SR
        out.append((tone / 1000) ** -0.6 * np.sin(phase) * np.exp(-damp * t) * np.minimum(1, t / 0.0006))
    return out


def rain(seconds=20):
    """Thousands of drops on grass, leaves, road and puddles, over the hiss of all the far ones."""
    n = seconds * SR
    far = coloured(n, lambda f: (f / 500) ** 0.5 / (1 + (f / 2600) ** 1.25) * (f > 60) / (1 + (f / 12000) ** 4)) * sway(n, 2.5, 0.12)
    ground = scatter(n, ticks(48, 1600, 9000, (0.0004, 0.002)), 2600, around(0.45))
    leaves = scatter(n, ticks(32, 500, 2600, (0.001, 0.004)), 260, around(0.45))
    puddles = scatter(n, bubbles(40, 1100, 6500), 34, around(0.6))
    return level(far, 0.06) + level(ground, 0.05) + level(leaves, 0.02) + level(puddles, 0.009)


def roof(seconds=16):
    """The same rain heard from the seat: drops drum on the sheet metal and tick on the glass."""
    n = seconds * SR
    drums = []
    for _ in range(48):
        t = seconds_of(0.05)
        hit = shape(rng.normal(size=len(t)) * np.exp(-t / 0.0011), 'lowpass', 5200, 1) * 1.6
        for tone in rng.uniform(260, 2100, 7):
            hit += np.sin(2 * np.pi * tone * t + rng.uniform(0, 6)) * np.exp(-t / (1.9 / tone + 0.0012)) * rng.uniform(0.2, 0.6)
        drums.append(level(hit * np.minimum(1, t / 0.0002), 0.1))
    drum = scatter(n, drums, 520, around(0.3), 0.9)
    glass = scatter(n, ticks(32, 1900, 5200, (0.0006, 0.0025)), 420, around(0.35), 0.8)
    outside = coloured(n, lambda f: (f / 400) ** 0.5 / (1 + (f / 1500) ** 1.5) * (f > 60), 0.3) * sway(n, 2.5, 0.12)
    return level(drum, 0.06) + level(glass, 0.03) + level(outside, 0.022)


def brook(seconds=16):
    """Water falls over a few stones, each with its own rhythm, and rushes on between them."""
    n = seconds * SR
    fall = np.zeros((2, n))
    for _ in range(5):
        beat = np.maximum(0, sway(n, 0.35, 0.8)[0]) ** 1.5
        fall += rng.uniform(0.5, 1) * scatter(n, bubbles(60, 380, 5200), 330, lambda count: rng.exponential(1, count) ** 1.5, 1.0, beat)
    rush = coloured(n, lambda f: (f / 400) ** 0.6 / (1 + (f / 1300) ** 1.5) * (f > 120)) * sway(n, 0.6, 0.25)
    return level(fall, 0.065) + level(rush, 0.065)


def night(seconds=16):
    """A summer meadow: crickets near and far, bush crickets that hiss, and a breath of air."""
    n = seconds * SR

    def song(count, louds):
        loop = np.zeros((2, n))
        for _ in range(count):
            pitch, loud = rng.uniform(4800, 6900), rng.uniform(*louds)
            chirps, pulses, gap = round(seconds * rng.uniform(1.6, 3)), rng.integers(3, 6), rng.uniform(0.03, 0.04)
            start, one = rng.uniform(), np.zeros((1, n))
            for k in range(chirps):
                at, tone = (k + start + 0.06 * rng.normal()) * seconds / chirps, pitch * (1 + 0.006 * rng.normal())
                for j in range(pulses):
                    # Every closing of the wings is one pulse, which falls a little in pitch.
                    t = seconds_of(rng.uniform(0.014, 0.02))
                    u = t / t[-1]
                    phase = 2 * np.pi * np.cumsum(tone * (1.015 - 0.035 * u)) / SR
                    add(one, at + j * gap, (np.sin(phase) + 0.1 * np.sin(2 * phase)) * np.sin(np.pi * u ** 0.7) * (0.5 + 0.5 * j / pulses) * loud)
            loop += np.outer(ears(rng.uniform(-1, 1)), one)
        return loop

    close, away = song(5, (0.3, 1)), song(24, (0.05, 0.3))
    # Far songs cross grass and trees, which smear them.
    away = echo(away, 0.08, 2000, 12000)
    bush = np.zeros((2, n))
    for _ in range(5):
        centre, beat = rng.uniform(8000, 11500), round(rng.uniform(28, 60) * seconds) / seconds
        hiss = coloured(n, lambda f: np.exp(-((f - centre) / 1400) ** 2))[0]
        song_on = np.clip(3 * sway(n, 4, 0.9)[0] - 2, 0, 1)
        bush += np.outer(ears(rng.uniform(-1, 1)), hiss * song_on * np.maximum(0, np.sin(2 * np.pi * beat * np.arange(n) / SR)) ** 1.5) * rng.uniform(0.3, 1)
    air = coloured(n, lambda f: (f / 200) ** -0.5 * (f > 60) / (1 + (f / 6000) ** 2)) * sway(n, 4, 0.3)
    return level(close, 0.045) + level(away, 0.035) + level(bush, 0.008) + level(air, 0.012)


def note(start, end, seconds, bend=0.0, flutter=0.0, rate=30.0):
    """One whistled note of a bird that glides from one pitch to another."""
    t = seconds_of(seconds)
    u = t / t[-1]
    pitch = start * (end / start) ** u * (1 + bend * np.sin(np.pi * u) + flutter * np.sin(2 * np.pi * rate * t))
    phase = 2 * np.pi * np.cumsum(pitch) / SR
    return (np.sin(phase) + 0.07 * np.sin(2 * phase) + 0.02 * np.sin(3 * phase)) * np.sin(np.pi * np.minimum(1, u * 1.02) ** 0.6) ** 1.2


def chaffinch():
    """Three runs of falling notes that speed up, and a flourish."""
    out, at, key = [], 0.0, rng.uniform(0.94, 1.06)
    for count, high, low, step in ((rng.integers(4, 7), 5600, 3600, 0.135), (rng.integers(4, 7), 4700, 2900, 0.11), (rng.integers(3, 6), 3900, 2300, 0.095)):
        for k in range(count):
            out.append((at, note(high * key * (1 - 0.01 * k), low * key, step * 0.62, 0.05), 0.55 + 0.1 * len(out) ** 0.5))
            at += step * rng.uniform(0.96, 1.04)
    out.append((at, note(2300 * key, 4700 * key, 0.09), 0.9))
    out.append((at + 0.1, note(4900 * key, 3000 * key, 0.17, 0.08, 0.05, 42), 0.9))
    return out


def great_tit():
    """Two clear notes, high and low, repeated like a squeaky pump."""
    high, low, step = rng.uniform(4600, 5400), rng.uniform(3300, 3900), rng.uniform(0.17, 0.21)
    return [(k * 2 * step + j * step, note(tone * 1.01, tone, step * (0.62 + 0.2 * j)), 0.8) for k in range(rng.integers(4, 7)) for j, tone in enumerate((high, low))]


def blackbird():
    """Slow, fluted whistles that end in a thin, hurried chatter."""
    out, at = [], 0.0
    for _ in range(rng.integers(3, 6)):
        tone, length = rng.uniform(1700, 2700), rng.uniform(0.14, 0.36)
        out.append((at, note(tone, tone * rng.uniform(0.82, 1.22), length, rng.uniform(-0.08, 0.08), rng.uniform(0, 0.012), 22), rng.uniform(0.7, 1)))
        at += length + rng.uniform(0.02, 0.09)
    for _ in range(rng.integers(3, 8)):
        tone = rng.uniform(4200, 7200)
        out.append((at, note(tone, tone * rng.uniform(0.7, 1.3), rng.uniform(0.03, 0.07), 0, 0.06, 90), rng.uniform(0.12, 0.3)))
        at += rng.uniform(0.05, 0.09)
    return out


def chiffchaff():
    """Its own name over and over, on two or three pitches."""
    tones = rng.uniform(4300, 4800) * np.array([1, 0.84, 0.92])
    return [(k * 0.27 + rng.normal() * 0.006, note(tones[p] * 1.35, tones[p] * 0.92, 0.1), 0.8) for k, p in enumerate(rng.choice(3, rng.integers(8, 14), p=[0.45, 0.4, 0.15]))]


def cuckoo():
    tone = rng.uniform(640, 690)
    return [(k * 1.35 + j * 0.36, note(tone * drop, tone * drop * 0.985, 0.2 + 0.06 * j), 1) for k in range(4) for j, drop in enumerate((1, 0.82))]


def birds(seconds=30):
    """A spring morning at the edge of a wood: five kinds of birds that answer each other."""
    n = seconds * SR
    near, away = np.zeros((2, n)), np.zeros((2, n))
    for kind, singers, songs in ((chaffinch, 3, 4), (great_tit, 3, 3), (blackbird, 3, 5), (chiffchaff, 2, 3), (cuckoo, 1, 2)):
        for _ in range(singers):
            side, distance, start = rng.uniform(-1, 1), 1 if kind is cuckoo else rng.uniform(0, 1), rng.uniform(0, seconds)
            for k in range(songs):
                begin = start + (k + rng.uniform(-0.15, 0.15)) * seconds / songs
                for at, sound, loud in kind():
                    add(near, begin + at, sound * loud * (1 - distance) ** 1.5, side)
                    add(away, begin + at, sound * loud * (0.12 + 0.3 * distance), side)
    leaves = coloured(n, lambda f: (f / 1500) ** 0.6 / (1 + (f / 3500) ** 1.8) * (f > 150)) * sway(n, 3, 0.45)
    return level(near + 0.3 * away, 0.045) + level(echo(away, 0.22, 500, 6500), 0.02) + level(leaves, 0.006)


def gravel(seconds=8):
    """Tyres grind over loose stones, large and small, and throw some against the floor."""
    n = seconds * SR
    # The tread bites in clumps, so the crunch comes in quick bursts.
    bite = np.maximum(0, 1 + 0.6 * level(shape(rng.normal(size=n), 'bandpass', [6, 60], 1), 1)) ** 1.4
    stones = []
    for _ in range(96):
        t = seconds_of(0.04)
        tone = 160 * (6000 / 160) ** rng.uniform()
        knock = shape(rng.normal(size=len(t)), 'bandpass', [tone * 0.6, tone * 1.6], 1)
        knock *= np.exp(-t / (rng.uniform(0.0015, 0.005) * (500 / tone) ** 0.4)) * np.minimum(1, t * tone * 4)
        stones.append(level(knock, 0.1) * (tone / 500) ** -0.6)
    crunch = scatter(n, stones, 5000, lambda count: rng.exponential(1, count) ** 1.3, 0.9, bite)
    floor = scatter(n, ticks(24, 900, 3800, (0.004, 0.012)), 26, around(0.7), 0.9)
    grind = coloured(n, lambda f: (f / 250) ** 0.7 / (1 + (f / 700) ** 1.3) * (f > 45)) * bite
    rumble = coloured(n, lambda f: f / 60 / (1 + (f / 110) ** 3) * (f > 30), 0.6) * sway(n, 0.3, 0.3)
    return level(crunch, 0.08) + level(floor, 0.012) + level(grind, 0.04) + level(rumble, 0.04)


def skid(seconds=8):
    """Rubber slides over tarmac: dozens of tread blocks squeal at once, each on its own unsteady pitch.

    The range of pitches, how much they blur together and the share of low and high
    sound follow a recorded skid; CREDITS.txt names it.
    """
    n = seconds * SR
    squeal = np.zeros((2, n))
    for _ in range(seconds * 120):
        t = seconds_of(rng.uniform(0.12, 0.7))
        u = t / t[-1]
        drift = np.interp(u, np.linspace(0, 1, 8), np.cumsum(rng.normal(size=8))) * 0.015
        tremble = level(shape(rng.normal(size=len(t)), 'lowpass', 160, 1), 0.05)
        phase = 2 * np.pi * np.cumsum(700 * 3.1 ** rng.beta(1.6, 1.6) * np.exp(drift + tremble)) / SR
        block = (np.sin(phase) + 0.08 * np.sin(2 * phase) + 0.04 * np.sin(3 * phase)) * np.minimum(1, np.minimum(u, 1 - u) / 0.18)
        # The four tyres lie at four places in front of the ears.
        add(squeal, rng.uniform(0, seconds), block * rng.exponential(1), rng.choice([-0.75, 0.75, -0.4, 0.4]) + rng.uniform(-0.15, 0.15))
    rubber = coloured(n, lambda f: (1 + ((f - 1300) / 450) ** 2) ** -1.5) * sway(n, 0.12, 0.4)
    scrub = coloured(n, lambda f: (f / 200) ** 0.5 / (1 + (f / 420) ** 2) * (f > 40))
    rasp = coloured(n, lambda f: f / 2000 / (1 + (f / 3500) ** 2) * (f > 800)) * sway(n, 0.3, 0.4)
    return level(squeal, 0.08) + level(rubber, 0.03) + level(scrub, 0.012) + level(rasp, 0.011)


VOICES = ['am_adam', 'am_eric', 'am_fenrir', 'am_liam', 'am_michael', 'am_puck', 'bm_george', 'bm_lewis',
          'af_bella', 'af_nova', 'af_sarah', 'bf_emma', 'em_alex', 'ef_dora', 'im_nicola', 'if_sara']
SHOUTS = ['Woo! Woo hoo!', 'Hey! Hey! Hey!', 'Yeah! Yeah!', 'Go! Go! Go! Go!', 'Come on! Come on!', 'Whoa! Yeah!', 'Wooooo!', 'Yeeeah!']


def crowd(model, voices, seconds=16):
    """People along the road who shout, clap, whistle and ring cowbells as the cars go by."""
    n = seconds * SR
    near, away, claps, extras = (np.zeros((2, n)) for _ in range(4))
    with tempfile.TemporaryDirectory() as work:
        styles = Path(work) / 'voices.npz'
        np.savez(styles, **{v: np.fromfile(voices / f'{v}.bin', dtype=np.float32).reshape(-1, 1, 256) for v in VOICES})
        kokoro = Kokoro(str(model), str(styles))
        for i, voice in enumerate(VOICES):
            for words in (SHOUTS[i % 8], SHOUTS[(i * 3 + 1) % 8], SHOUTS[(i * 5 + 6) % 8]):
                sound, rate = kokoro.create(words, voice=voice, speed=0.85, lang='en-us')
                for k in range(12):
                    # Raised voices are higher and flatter in level than speech.
                    lifted = resample(sound, int(len(sound) * SR / rate / rng.uniform(1.12, 1.5)))
                    lifted = level(np.tanh(4 * shape(lifted / np.abs(lifted).max(), 'highpass', 300)), 0.1)
                    if k < 2:
                        add(near, rng.uniform(0, seconds), lifted * rng.uniform(0.3, 1), rng.uniform(-1, 1))
                    else:
                        add(away, rng.uniform(0, seconds), lifted * rng.uniform(0.3, 1), rng.uniform(-1, 1))
    for _ in range(60):
        beat, at, loud, side = rng.uniform(0.17, 0.3), rng.uniform(0, 0.3), min(1, 0.15 / rng.uniform(0.1, 1)), rng.uniform(-1, 1)
        palms, snap, fade = rng.uniform(700, 1500), rng.uniform(1900, 3600), rng.uniform(0.003, 0.007)
        while at < seconds:
            t = seconds_of(0.05)
            clap = sum(shape(rng.normal(size=len(t)), 'bandpass', [tone * 0.72, tone * 1.38], 1) * np.exp(-t / length) * loud
                       for tone, length in ((palms, fade), (snap, fade * 0.7)))
            add(claps, at, clap * rng.uniform(0.5, 1), side)
            at += beat * rng.uniform(0.88, 1.12)
    for at in np.arange(5) * seconds / 5 + rng.uniform(0, 1.5, 5):
        length = rng.uniform(0.35, 0.8)
        tone = rng.uniform(2000, 2700)
        breath = shape(rng.normal(size=int(length * SR)), 'bandpass', [tone * 0.8, tone * 1.6], 1)
        whistle = note(tone, tone * rng.uniform(0.75, 1.1), length, 0.3)
        add(extras, at, whistle * 0.4 + 0.25 * breath[:len(whistle)] * np.abs(whistle), rng.uniform(-1, 1))
    for side, tone in ((-0.6, 640), (0.7, 790)):
        for at in np.cumsum(rng.uniform(0.2, 0.36, int(seconds / 0.29))):
            t = seconds_of(0.4)
            bell = sum(np.sin(2 * np.pi * tone * p * t) * np.exp(-t * 9 * p ** 0.6) / p ** 0.4 for p in (1, 1.51, 2.32, 3.4, 4.7))
            add(extras, at, bell * np.minimum(1, t / 0.001) * rng.uniform(0.05, 0.14), side)
    t = seconds_of(1.1)
    horn = sum(np.tanh(3 * np.sin(2 * np.pi * f * t)) for f in (415, 523))
    add(extras, seconds * 0.55, shape(horn, 'lowpass', 2600) * np.minimum(1, np.minimum(t, t[-1] - t) / 0.03) * 0.3, 0.4)
    dry = level(near, 0.06) + level(claps, 0.03) + level(extras, 0.018)
    return dry + level(shape(away, 'lowpass', 4500, 1), 0.075) + level(echo(dry + away, 0.13, 250, 3500), 0.05)


def save(name, loop, rate):
    loop = np.tanh(loop / max(1, np.abs(loop).max() / 1.4))
    lead = int(LEAD * SR)
    pcm = np.concatenate([loop[:, -lead:], loop, loop[:, :lead]], axis=1)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', '2', '-i', '-', '-b:a', rate, str(OUT / f'{name}.mp3')],
                   input=(pcm.T * 32000).astype('<i2').tobytes(), check=True)
    print(name, (OUT / f'{name}.mp3').stat().st_size, 'peak', round(np.abs(loop).max(), 2), 'rms', round(float(np.sqrt(np.mean(loop ** 2))), 3))


if __name__ == '__main__':
    model, voices = map(Path, sys.argv[1:])
    for make in (skid, gravel, brook, night, birds):
        save(make.__name__, make(), '256k')
    save('crowd', crowd(model, voices), '256k')
    # Rain is almost pure noise, the hardest sound for MP3, so it gets the most room.
    for make in (rain, roof):
        save(make.__name__, make(), '320k')
