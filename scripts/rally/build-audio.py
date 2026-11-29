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


def est_pitch_hz(seg: np.ndarray, sr: int = SR, fmin: float = 26.0, fmax: float = 240.0) -> tuple[float, float]:
    x = seg - float(np.mean(seg))
    X = np.fft.rfft(x)
    freqs = np.fft.rfftfreq(len(x), 1.0 / sr)
    X[(freqs < fmin) | (freqs > 480.0)] = 0.0
    xb = np.fft.irfft(X, n=len(x))
    nfft = 1 << int(math.ceil(math.log2(max(8, 2 * len(xb)))))
    R = np.fft.irfft(np.abs(np.fft.rfft(xb, n=nfft)) ** 2)[: len(xb)]
    lmin = max(1, int(sr / fmax))
    lmax = min(len(R) - 1, int(sr / fmin))
    if lmax <= lmin or R[0] < 1e-10:
        return 0.0, 0.0
    sub = R[lmin:lmax]
    idx = int(np.argmax(sub)) + lmin
    clarity = float(sub[idx - lmin] / R[0])
    return float(sr / idx), clarity


def find_best_segment(
    files: list[tuple[str, Path]],
    min_hz: float,
    max_hz: float,
    target_hz: float,
    win_sec: float = 0.78,
    hop_sec: float = 0.14,
) -> dict:
    best = None
    win = int(SR * win_sec)
    hop = int(SR * hop_sec)
    half = win // 2
    for tag, path in files:
        y = load_pcm(path, SR)
        for s in range(0, len(y) - win, hop):
            seg = y[s : s + win]
            rms = float(np.sqrt(np.mean(seg * seg)))
            peak = float(np.max(np.abs(seg)))
            if rms < 0.035 or rms > 0.65 or peak > 0.995:
                continue
            hz, clar = est_pitch_hz(seg, SR, fmin=max(22.0, min_hz * 0.8), fmax=min(280.0, max_hz * 1.25))
            if hz < min_hz or hz > max_hz or clar < 0.42:
                continue
            hz1, c1 = est_pitch_hz(seg[:half], SR, fmin=hz * 0.75, fmax=hz * 1.35)
            hz2, c2 = est_pitch_hz(seg[half:], SR, fmin=hz * 0.75, fmax=hz * 1.35)
            if c1 < 0.35 or c2 < 0.35 or hz1 <= 0 or hz2 <= 0:
                continue
            drift = abs(hz1 - hz2) / max(1.0, (hz1 + hz2) * 0.5)
            if drift > 0.06:
                continue
            dist_penalty = abs(math.log2(hz / target_hz))
            score = clar * 1.6 + min(c1, c2) * 0.8 - drift * 8.0 - dist_penalty * 0.45
            if best is None or score > best['score']:
                best = {
                    'tag': tag,
                    'path': path,
                    'start': s,
                    'y': y,
                    'hz': hz,
                    'clar': clar,
                    'drift': drift,
                    'score': score,
                }
    if best is None:
        raise RuntimeError(f'No steady engine segment found for {min_hz}..{max_hz} Hz across {files}')
    return best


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


def extract_pop(y: np.ndarray, out_path: Path, threshold_ratio: float = 4.2, offset_rank: int = 0) -> dict:
    win = int(SR * 0.018)
    # Look for sharp impulse transients whose 18 ms peak strongly exceeds surrounding 180 ms RMS
    abs_y = np.abs(y)
    hop = int(SR * 0.025)
    peaks = []
    half_ctx = int(SR * 0.14)
    for s in range(half_ctx, len(y) - int(SR * 0.25), hop):
        local_peak = float(np.max(abs_y[s : s + win]))
        bg_rms = float(np.sqrt(np.mean(y[s - half_ctx : s] ** 2))) + 1e-4
        if local_peak > 0.22 and local_peak / bg_rms > threshold_ratio:
            peaks.append((local_peak / bg_rms, s))
    peaks.sort(reverse=True)
    # Deduplicate picks within 0.4 s
    chosen = []
    for ratio, s in peaks:
        if all(abs(s - cs) > int(SR * 0.4) for cs in chosen):
            chosen.append(s)
        if len(chosen) > offset_rank + 1:
            break
    s0 = chosen[min(offset_rank, len(chosen) - 1)] if chosen else int(len(y) * 0.2)
    clip_len = int(SR * 0.26)
    seg = y[max(0, s0 - int(SR * 0.008)) : max(0, s0 - int(SR * 0.008)) + clip_len].copy()
    att = int(SR * 0.004)
    rel = int(SR * 0.18)
    seg[:att] *= np.linspace(0.0, 1.0, att, dtype=np.float32)
    seg[-rel:] *= np.exp(-np.linspace(0.0, 5.5, rel, dtype=np.float32))
    info = normalize_and_encode_mp3(seg, out_path, target_dbfs=-11.5, wrap_pad=False)
    return info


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

    sources = {
        'subaru': {
            'order': 30.0,  # 4-cyl firing rate: f * 30 = RPM
            'files': [('subaru1', SRC / 'subaru1.opus'), ('subaru2', SRC / 'subaru2.opus')],
            'bands': {
                'low': (25.0, 44.0, 31.0, 0.90),
                'mid': (64.0, 130.0, 92.0, 0.85),
                'high': (145.0, 225.0, 175.0, 0.72),
            },
        },
        'lancia': {
            'order': 30.0,
            'files': [('lancia1', SRC / 'lancia1.opus'), ('lancia2', SRC / 'lancia2.opus')],
            'bands': {
                'low': (25.0, 50.0, 32.0, 0.88),
                'mid': (60.0, 125.0, 82.0, 0.82),
                'high': (140.0, 225.0, 170.0, 0.70),
            },
        },
        'audi': {
            'order': 24.0,  # 5-cyl 4-stroke: 2.5 fires/rev => f * 24 = RPM
            'files': [('audi_5cyl', SRC / 'audi_5cyl.ogg'), ('audi_quattro', SRC / 'audi_quattro.ogg')],
            'bands': {
                'low': (30.0, 62.0, 40.0, 0.85),
                'mid': (75.0, 150.0, 108.0, 0.75),
                'high': (155.0, 240.0, 188.0, 0.60),
            },
        },
    }

    manifest = {'engines': {}, 'fx': {}}
    for car_id, cfg in sources.items():
        manifest['engines'][car_id] = {}
        for band_name, (fmin, fmax, ftgt, wsec) in cfg['bands'].items():
            best = find_best_segment(cfg['files'], fmin, fmax, ftgt, win_sec=wsec)
            raw_seg = best['y'][best['start'] : best['start'] + int(SR * wsec)]
            loop = phase_locked_loop(raw_seg, fade_sec=0.11, max_search_sec=0.045)
            info = normalize_and_encode_mp3(loop, OUT / f'{car_id}-{band_name}.mp3', target_dbfs=-14.0, wrap_pad=True)
            info['baseRpm'] = round(best['hz'] * cfg['order'], 1)
            info['source'] = best['tag']
            info['clarity'] = round(best['clar'], 2)
            manifest['engines'][car_id][band_name] = info
            print(f"{car_id}-{band_name}: src={best['tag']} hz={best['hz']:.1f} rpm={info['baseRpm']} clar={best['clar']:.2f} len={info['loopEnd']-info['loopStart']:.2f}s {info['bytes']}B")

    # Shared real tyre skid loop, gravel spray bed, brook stream, and real exhaust pops
    skid = load_pcm(SRC / 'skid.wav', SR)
    skid_loop = phase_locked_loop(skid[: int(SR * 2.2)], fade_sec=0.14, max_search_sec=0.05)
    manifest['fx']['skid'] = normalize_and_encode_mp3(skid_loop, OUT / 'skid.mp3', target_dbfs=-15.5, wrap_pad=True)

    manifest['fx']['gravel'] = build_gravel_bed(OUT / 'gravel.mp3')

    brook = load_pcm(SRC / 'brook.ogg', SR)
    brook_seg = brook[int(SR * 1.5) : int(SR * 6.0)]
    brook_loop = phase_locked_loop(brook_seg, fade_sec=0.22, max_search_sec=0.08)
    manifest['fx']['brook'] = normalize_and_encode_mp3(brook_loop, OUT / 'brook.mp3', target_dbfs=-17.5, wrap_pad=True)

    sub1 = load_pcm(SRC / 'subaru1.opus', SR)
    lan1 = load_pcm(SRC / 'lancia1.opus', SR)
    manifest['fx']['pops'] = [
        extract_pop(sub1, OUT / 'pop-0.mp3', threshold_ratio=4.0, offset_rank=0),
        extract_pop(lan1, OUT / 'pop-1.mp3', threshold_ratio=3.6, offset_rank=0),
    ]

    (OUT / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')

    credits = """Bohemian Pass — Real Audio Recordings & Licenses

All sound recordings stored in fun/rally/audio/ are trimmed, phase-crossfaded,
loudness-normalized, and converted to mono MP3 by scripts/rally/build-audio.py.

1. Subaru Impreza WRX STI (Modified Exhaust) — CC BY 3.0
   Sources:
   - https://commons.wikimedia.org/wiki/File:Subaru_Impreza_STI_with_modified_exhaust_-_engine_and_exhaust_sound_(YouTube_7c4BSSRq3bo).opus (Great Explorer, YouTube)
   - https://commons.wikimedia.org/wiki/File:Subaru_WRX_STI_-_engine_and_exhaust_sound_(YouTube--bynUdphkbc).opus (Hungarian Supercar Spotters, YouTube)

2. Lancia Delta HF Integrale — CC BY 3.0
   Sources:
   - https://commons.wikimedia.org/wiki/File:Lancia_Delta_Integrale_-_engine_and_exhaust_sound_(YouTube_sZjyzjk3m9E).opus (Lancia Thema Semiz, YouTube)
   - https://commons.wikimedia.org/wiki/File:Lancia_Delta_Integrale_-_engine_and_exhaust_sound_(YouTube_0qq7MZ00ipI).opus (Grzegorz Kalinecki, YouTube)

3. Audi Sport Quattro S1 (1985) & 5-Cylinder Engine — CC BY-SA 3.0 / CC BY-SA 4.0
   Sources:
   - https://commons.wikimedia.org/wiki/File:Audi_Sport_Quattro_S1_(1985).ogg
   - https://commons.wikimedia.org/wiki/File:5_cylinder_engine_sound.ogg

4. Car Tire Squeal Skid Loop (`skid.mp3`) — CC BY 3.0
   Author: qubodup (OpenGameArt)
   Source: https://opengameart.org/content/car-tire-squeal-skid-loop

5. Gravel Surface Footsteps (`gravel.mp3`) — CC0 1.0 (Public Domain)
   Derived from Gravel Footsteps pack by Ali_6868 via congusbongus (OpenGameArt)
   Source: https://opengameart.org/content/footsteps-on-different-surfaces

6. Mountain Brook Stream (`brook.mp3`) — CC BY 3.0
   Author: TwoWings (Wikimedia Commons)
   Source: https://commons.wikimedia.org/wiki/File:Brook_sound.ogg
"""
    (OUT / 'CREDITS.txt').write_text(credits)
    total_kb = sum(p.stat().st_size for p in OUT.glob('*.mp3')) / 1024.0
    print(f'Built {len(list(OUT.glob("*.mp3")))} real MP3 assets totaling {total_kb:.1f} KB')


if __name__ == '__main__':
    main()
