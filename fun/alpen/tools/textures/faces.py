"""The relief of an alpine face, for the mountains round the run.

    python3 faces.py ../../assets/textures/backdrop/alps-faces.webp

Needs numpy, scipy, numba and pillow. A steep slope that repeats both ways is
rained on: every drop runs down it, cuts where it is fast and drops what it
carries where it slows, and what is left is what a real face has, ribs that
branch, couloirs that join, and fans under them. Noise has none of that.

The picture's x runs along the slope and its y up it. Red and green are the
slope of the relief along each, blue is how far a point stands out of the
ground round it: ribs bright, couloirs dark. backdrop.js reads it.
"""
import sys

import numpy as np
from numba import njit
from PIL import Image
from scipy.ndimage import gaussian_filter

N = 1024
TILT = 0.9          # drop per cell of the slope itself, in the units of `h`
DROPS = 900_000


def noise(rng, cells_x, cells_y, seed_amp=1.0):
    """Smooth periodic noise from a random spectrum's low band."""
    fx = np.fft.fftfreq(N) * N / cells_x
    fy = np.fft.fftfreq(N) * N / cells_y
    r2 = fx[None, :] ** 2 + fy[:, None] ** 2
    spec = np.fft.fft2(rng.standard_normal((N, N))) * np.exp(-((np.sqrt(r2) - 1) ** 2) * 3)
    out = np.real(np.fft.ifft2(spec))
    return seed_amp * out / out.std()


@njit(cache=True)
def rain(h, tilt, drops, seed):
    np.random.seed(seed)
    n = h.shape[0]
    for _ in range(drops):
        x = np.random.random() * n
        y = np.random.random() * n
        vx = vy = 0.0
        speed = 1.0
        water = 1.0
        load = 0.0
        for _step in range(90):
            i = int(x) % n
            j = int(y) % n
            fx = x - int(x)
            fy = y - int(y)
            i1 = (i + 1) % n
            j1 = (j + 1) % n
            a, b, c, d = h[j, i], h[j, i1], h[j1, i], h[j1, i1]
            gx = (b - a) * (1 - fy) + (d - c) * fy
            gy = (c - a) * (1 - fx) + (d - b) * fx - tilt
            here = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy
            vx = vx * 0.35 - gx * 0.65
            vy = vy * 0.35 - gy * 0.65
            size = (vx * vx + vy * vy) ** 0.5
            if size < 1e-6:
                break
            vx /= size
            vy /= size
            x = (x + vx) % n
            y = (y + vy) % n
            p = int(x) % n
            q = int(y) % n
            fx2 = x - int(x)
            fy2 = y - int(y)
            p1 = (p + 1) % n
            q1 = (q + 1) % n
            there = ((h[q, p] * (1 - fx2) + h[q, p1] * fx2) * (1 - fy2)
                     + (h[q1, p] * (1 - fx2) + h[q1, p1] * fx2) * fy2)
            fall = there - here - tilt * vy
            room = max(-fall, 0.02) * speed * water * 5.0
            if load > room or fall > 0:
                drop = min(fall, load) if fall > 0 else (load - room) * 0.25
                load -= drop
                take = -drop
            else:
                take = min((room - load) * 0.22, -fall * 0.5)
                load += take
            h[j, i] -= take * (1 - fx) * (1 - fy)
            h[j, i1] -= take * fx * (1 - fy)
            h[j1, i] -= take * (1 - fx) * fy
            h[j1, i1] -= take * fx * fy
            speed = min(4.0, max(0.1, speed * speed - fall * 3.0) ** 0.5)
            water *= 0.985


def main(path):
    rng = np.random.default_rng(7)
    h = np.zeros((N, N))
    # ribs before the rain: taller than they are wide, at every size
    for cells, amp in ((4, 26.0), (9, 12.0), (20, 5.0), (44, 2.2), (100, 0.8)):
        ridge = noise(rng, cells, cells * 0.45)
        h += amp * (0.7 - np.abs(ridge)) + amp * 0.35 * noise(rng, cells * 1.3, cells)
    # strata: hard bands that stand out of the face, dipping across it
    y = np.arange(N)[:, None]
    x = np.arange(N)[None, :]
    band = (y * 11 + x * 2) / N + 0.10 * noise(rng, 3, 3)
    h += 2.6 * np.clip(np.sin(band * 2 * np.pi) * 2.2, -1, 1)
    h = np.ascontiguousarray(h)
    rain(h, TILT, DROPS, 3)
    h = gaussian_filter(h, 0.6, mode='wrap')

    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5
    dy = -(np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5   # the picture's rows run down
    stand = sum(w * (lambda d: d / d.std())(h - gaussian_filter(h, s, mode='wrap'))
                for s, w in ((5, 0.35), (16, 0.4), (48, 0.45)))
    print('slopes', dx.std(), dy.std(), 'height', h.std())

    def byte(v, scale):
        v = v - v.mean()
        return np.clip(np.round(127.5 + 127.5 * np.tanh(v / scale)), 0, 255).astype(np.uint8)
    out = np.stack([byte(dx, dx.std() * 2.4), byte(dy, dy.std() * 2.4), byte(stand, 1.9)], -1)
    Image.fromarray(out).save(path, quality=82, method=6)


main(sys.argv[1])
