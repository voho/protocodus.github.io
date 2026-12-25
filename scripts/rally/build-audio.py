#!/usr/bin/env python3
"""Build loop-engineered real rally audio assets from verified licensed sources."""
import json
import math
import shutil
import subprocess
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / 'work/rally/audio-src'
OUT = ROOT / 'fun/rally/audio'
SR = 44100
PAD_SEC = 0.10


def load_pcm(path: Path, sr: int = SR, max_sec: float | None = None) -> np.ndarray:
    cmd = ['ffmpeg', '-v', 'error', '-i', str(path)]
    if max_sec is not None:
        cmd += ['-t', str(max_sec)]
    cmd += ['-ac', '1', '-ar', str(sr), '-f', 'f32le', '-']
    res = subprocess.run(cmd, capture_output=True, check=True)
    return np.frombuffer(res.stdout, dtype=np.float32).copy()


def highpass_zero_phase(x: np.ndarray, cutoff_hz: float = 28.0, sr: int = SR) -> np.ndarray:
    X = np.fft.rfft(x)
    freqs = np.fft.rfftfreq(len(x), 1.0 / sr)
    gain = np.clip((freqs - cutoff_hz * 0.7) / max(1.0, cutoff_hz * 0.6), 0.0, 1.0)
    return np.fft.irfft(X * gain, n=len(x)).astype(np.float32)


def phase_locked_loop(x: np.ndarray, fade_sec: float = 0.12, max_search_sec: float = 0.05) -> np.ndarray:
    """Overlap-add tail onto head at maximum waveform correlation so loop is click- and phase-free."""
    fade = min(int(SR * fade_sec), len(x) // 4)
    search = min(int(SR * max_search_sec), len(x) - 2 * fade - 64)
    if fade < 256 or search < 32:
        return x.copy()
    head = x[:fade]
    head_norm = float(np.linalg.norm(head)) + 1e-9
    base_end = len(x) - fade
    best_i = 0
    best_corr = -2.0
    for shift in range(0, search, 2):
        pos = base_end - shift
        tail = x[pos : pos + fade]
        corr = float(np.dot(head, tail)) / (head_norm * (float(np.linalg.norm(tail)) + 1e-9))
        if corr > best_corr:
            best_corr = corr
            best_i = pos
    loop = x[:best_i].copy()
    t = np.linspace(0.0, math.pi * 0.5, fade, dtype=np.float32)
    w_in = np.sin(t)
    w_out = np.cos(t)
    loop[:fade] = loop[:fade] * w_in + x[best_i : best_i + fade] * w_out
    return loop


def normalize_and_encode_mp3(
    loop: np.ndarray,
    out_path: Path,
    target_dbfs: float = -14.0,
    wrap_pad: bool = True,
) -> dict:
    x = highpass_zero_phase(loop, 28.0, SR)
    x = x - float(np.mean(x))
    rms = float(np.sqrt(np.mean(x * x))) + 1e-9
    target_rms = 10.0 ** (target_dbfs / 20.0)
    x = x * (target_rms / rms)
    peak = float(np.max(np.abs(x)))
    if peak > 0.88:
        x = np.tanh(x / 0.88) * 0.88
    if wrap_pad:
        pad = int(SR * PAD_SEC)
        # Repeat-safe wrap buffer on both ends eliminates MP3 encoder padding seams.
        padded = np.concatenate([x[-pad:], x, x[:pad]])
    else:
        padded = x
    padded = np.clip(padded, -0.98, 0.98).astype(np.float32)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            'ffmpeg', '-y', '-v', 'error',
            '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', 'pipe:0',
            '-c:a', 'libmp3lame', '-b:a', '112k', '-ac', '1', '-ar', str(SR),
            str(out_path),
        ],
        input=padded.tobytes(),
        check=True,
    )
    # Decode back and verify sanity
    check = load_pcm(out_path, SR)
    chk_rms = float(np.sqrt(np.mean(check * check)))
    chk_peak = float(np.max(np.abs(check)))
    if not (0.01 < chk_rms < 0.60 and chk_peak <= 1.05 and len(check) > SR * 0.12):
        raise RuntimeError(f'Decoded verification failed for {out_path}: rms={chk_rms}, peak={chk_peak}')
    loop_sec = len(x) / SR
    return {
        'file': out_path.name,
        'loopStart': round(PAD_SEC, 4) if wrap_pad else 0.0,
        'loopEnd': round(PAD_SEC + loop_sec, 4) if wrap_pad else round(loop_sec, 4),
        'duration': round(len(check) / SR, 4),
        'rmsDbfs': round(20.0 * math.log10(chk_rms + 1e-9), 2),
        'bytes': out_path.stat().st_size,
    }


def build_gravel_bed(out_path: Path) -> dict:
    # Stitch all 10 CC0 gravel crunches with overlapping crossfades into a dense rolling spray loop
    clips = [load_pcm(SRC / f'footsteps/footsteps/gravel/{i}.ogg', SR) for i in range(10)]
    total = int(SR * 2.45)
    bed = np.zeros(total + int(SR * 0.4), dtype=np.float32)
    rng = np.random.default_rng(1985)
    t = 0
    step = int(SR * 0.075)
    while t < total:
        clip = clips[int(rng.integers(0, len(clips)))].copy()
        # Trim silent head/tail & pitch-jitter lightly by resampling every other hit
        nz = np.where(np.abs(clip) > 0.025)[0]
        if len(nz) > 400:
            clip = clip[max(0, nz[0] - 120) : min(len(clip), nz[-1] + 240)]
        rate = float(rng.uniform(0.85, 1.25))
        idx = np.arange(0, len(clip) - 1, rate)
        clip = np.interp(idx, np.arange(len(clip)), clip).astype(np.float32)
        fade = min(len(clip) // 4, int(SR * 0.02))
        if fade > 8:
            clip[:fade] *= np.linspace(0.0, 1.0, fade, dtype=np.float32)
            clip[-fade:] *= np.linspace(1.0, 0.0, fade, dtype=np.float32)
        end = min(len(bed), t + len(clip))
        bed[t:end] += clip[: end - t] * float(rng.uniform(0.75, 1.15))
        t += int(step * float(rng.uniform(0.65, 1.35)))
    bed = phase_locked_loop(bed[:total], fade_sec=0.18, max_search_sec=0.06)
    return normalize_and_encode_mp3(bed, out_path, target_dbfs=-15.5, wrap_pad=True)


def main():
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True, exist_ok=True)

    manifest = {'fx': {}}
    # Tyre skid loop, gravel spray bed and brook stream
    skid = load_pcm(SRC / 'skid.wav', SR)
    skid_loop = phase_locked_loop(skid[: int(SR * 2.2)], fade_sec=0.14, max_search_sec=0.05)
    manifest['fx']['skid'] = normalize_and_encode_mp3(skid_loop, OUT / 'skid.mp3', target_dbfs=-15.5, wrap_pad=True)

    manifest['fx']['gravel'] = build_gravel_bed(OUT / 'gravel.mp3')

    brook = load_pcm(SRC / 'brook.ogg', SR)
    brook_seg = brook[int(SR * 1.5) : int(SR * 6.0)]
    brook_loop = phase_locked_loop(brook_seg, fade_sec=0.22, max_search_sec=0.08)
    manifest['fx']['brook'] = normalize_and_encode_mp3(brook_loop, OUT / 'brook.mp3', target_dbfs=-17.5, wrap_pad=True)

    (OUT / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')

    credits = """Bohemian Pass — Real Audio Recordings & Licenses

All sound recordings stored in fun/rally/audio/ are trimmed, phase-crossfaded,
loudness-normalized, and converted to mono MP3 by scripts/rally/build-audio.py.

1. Car Tire Squeal Skid Loop (`skid.mp3`) — CC BY 3.0
   Author: qubodup (OpenGameArt)
   Source: https://opengameart.org/content/car-tire-squeal-skid-loop

2. Gravel Surface Footsteps (`gravel.mp3`) — CC0 1.0 (Public Domain)
   Derived from Gravel Footsteps pack by Ali_6868 via congusbongus (OpenGameArt)
   Source: https://opengameart.org/content/footsteps-on-different-surfaces

3. Mountain Brook Stream (`brook.mp3`) — CC BY 3.0
   Author: TwoWings (Wikimedia Commons)
   Source: https://commons.wikimedia.org/wiki/File:Brook_sound.ogg
"""
    (OUT / 'CREDITS.txt').write_text(credits)
    total_kb = sum(p.stat().st_size for p in OUT.glob('*.mp3')) / 1024.0
    print(f'Built {len(list(OUT.glob("*.mp3")))} real MP3 assets totaling {total_kb:.1f} KB')


if __name__ == '__main__':
    main()
