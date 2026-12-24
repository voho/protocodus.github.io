"""Puffs of thrown powder, for the plume behind the board.

    python3 powder.py ../../assets/textures/snow/powder-puffs.webp

Needs numpy, scipy and pillow. Each puff is a ball of snow dust torn by noise,
in a volume, with the light marched through it three times: from the right,
from the left and from overhead. The picture keeps those three in red, green
and blue and how much the puff covers in alpha, as `clouds.py` does, so
`js/powder.js` can light it from wherever the sun is. Two by two, four puffs.
"""
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

N = 128


def noise(rng, octaves):
    """Fractal noise over the volume, 0..1: smoothed white noise, each octave
    half the size and a little over half the strength of the last."""
    out = np.zeros((N, N, N), np.float32)
    size, gain = N / 7, 1.0
    for _ in range(octaves):
        n = gaussian_filter(rng.standard_normal(out.shape).astype(np.float32), size / 2, mode='wrap')
        out += n / n.std() * gain
        size, gain = size / 2, gain * 0.58
    return np.clip(0.5 + out / out.std() * 0.2, 0, 1)


def puff(seed):
    rng = np.random.default_rng(seed)
    z, y, x = np.meshgrid(*[(np.arange(N) + 0.5) / N * 2 - 1] * 3, indexing='ij')
    # a few overlapping lobes rather than one ball
    body = np.full((N, N, N), -1.0, np.float32)
    for k in range(6):
        c = rng.normal(0, 0.20, 3)
        r = rng.uniform(0.38, 0.56)
        body = np.maximum(body, 1 - np.sqrt((x - c[0]) ** 2 + (y - c[1]) ** 2 + (z - c[2]) ** 2) / r)
    rim = 1 - np.sqrt(x * x + y * y + z * z)
    dens = np.clip(body * 1.1 + (noise(rng, 5) - 0.58) * 2.6, 0, 1) * np.clip(rim * 5, 0, 1)
    dens = dens.astype(np.float32) * 6.5 * 2 / N
    # row 0 of y is the top of the picture; the eye looks along +z
    def depth(axis, back=False):
        d = np.flip(dens, axis) if back else dens
        s = np.cumsum(d, axis) - d * 0.5
        return np.flip(s, axis) if back else s
    seen = np.exp(-depth(0)) * dens
    # a third of the light goes on through what it meets: snow dust scatters
    # mostly forwards, and plain absorption leaves a puff looking like soot
    lit = [np.exp(-depth(2, back=True) * 0.55), np.exp(-depth(2) * 0.55), np.exp(-depth(1) * 0.55)]
    cover = seen.sum(0)
    rgb = [np.where(cover > 1e-4, (seen * l).sum(0) / np.maximum(cover, 1e-4), 0.7) for l in lit]
    alpha = 1 - np.exp(-dens.sum(0))
    return np.dstack([gaussian_filter(c, 0.8) for c in rgb] + [alpha])


sheet = np.vstack([np.hstack([puff(3), puff(8)]), np.hstack([puff(21), puff(34)])])
Image.fromarray((np.clip(sheet, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGBA').save(sys.argv[1], quality=90, method=6, exact=True)
