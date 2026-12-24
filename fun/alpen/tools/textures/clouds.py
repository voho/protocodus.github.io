"""Fair-weather clouds for the sky over the run.

    python3 clouds.py ../../assets/textures/clouds/cumulus.webp

Needs numpy, scipy, numba and pillow. Each cloud is heaped up out of spheres,
large ones carrying smaller ones, frayed with noise and cut level at the foot,
and then lit three times: from the right, from the left and from overhead. The
picture keeps those three in red, green and blue and the cloud's cover in
alpha, so clouds.js can light it from wherever the sun is. Two across and four
down, eight clouds.
"""
import sys

import numpy as np
from numba import njit, prange
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter, zoom

W, H, D = 512, 256, 200     # voxels: across, up, and away from the eye
CELL = 1 / 256              # a cloud is two units wide and one high


@njit(parallel=True, cache=True)
def heap(balls, w, h, d, cell):
    """How far inside the nearest sphere each voxel is, in units."""
    out = np.full((h, d, w), -1.0, np.float32)
    for j in prange(h):
        y = (j + 0.5) * cell
        for b in range(balls.shape[0]):
            bx, by, bz, r = balls[b]
            reach = r + 0.06
            if abs(y - by) > reach:
                continue
            i0 = max(0, int((bx - reach) / cell))
            i1 = min(w, int((bx + reach) / cell) + 1)
            k0 = max(0, int((bz - reach) / cell))
            k1 = min(d, int((bz + reach) / cell) + 1)
            for k in range(k0, k1):
                z = (k + 0.5) * cell
                for i in range(i0, i1):
                    x = (i + 0.5) * cell
                    v = r - ((x - bx) ** 2 + (y - by) ** 2 + (z - bz) ** 2) ** 0.5
                    if v > out[j, k, i]:
                        out[j, k, i] = v
    return out


def balls_for(rng, long, tall):
    """A row of heaps along a level foot, each carrying smaller ones."""
    depth = D * CELL
    out = []
    n = int(rng.integers(5, 9))
    for i in range(n):
        t = (i + 0.5) / n
        x = 1.0 + (t - 0.5) * long + rng.normal() * 0.04
        crown = (np.sin(np.pi * t) ** 0.8) * rng.uniform(0.55, 1.0)
        r = 0.09 + 0.13 * crown
        top = 0.16 + tall * crown
        y = 0.16
        while True:
            out.append((x + rng.normal() * 0.03, y, depth / 2 + rng.normal() * 0.05, r))
            y += r * 0.75
            r *= rng.uniform(0.78, 0.95)
            if y > top or r < 0.04:
                break
    grown = list(out)
    for size, each in ((0.45, 14), (0.42, 9)):
        child = []
        for bx, by, bz, r in grown:
            for _ in range(each):
                v = rng.normal(size=3)
                v /= np.linalg.norm(v)
                v[1] = abs(v[1]) * 0.9 - 0.15
                s = r * size * rng.uniform(0.6, 1.15)
                child.append((bx + v[0] * r * 0.92, by + v[1] * r * 0.92, bz + v[2] * r * 0.92, s))
        out += child
        grown = child
    return np.array(out)


def fbm(rng, shape, cells):
    out = np.zeros(shape, np.float32)
    amp = 1.0
    for c in cells:
        lattice = rng.standard_normal([max(2, int(np.ceil(s / c)) + 3) for s in shape])
        big = zoom(lattice, [(s + 2 * c) / l for s, l in zip(shape, lattice.shape)], order=3)
        out += amp * big[:shape[0], :shape[1], :shape[2]]
        amp *= 0.55
    return out / out.std()


def cloud(rng, long, tall):
    inside = heap(balls_for(rng, long, tall), W, H, D, CELL)
    fray = fbm(rng, (H, D, W), (22, 11, 5))
    y = ((np.arange(H) + 0.5) * CELL)[:, None, None]
    inside = inside + fray * (0.007 + 0.010 * np.clip(1 - y * 3, 0, 1))
    foot = np.clip((y - 0.115 - 0.012 * fbm(rng, (H, D, W), (40, 20))) / 0.05, 0, 1)
    rho = np.clip(inside / 0.030, 0, 1) * foot
    # light, one axis at a time: what each voxel has over it on the way out
    k = 38.0 * CELL
    lit = []
    for axis, flip in ((2, True), (2, False), (0, True)):
        r = np.flip(rho, axis) if flip else rho
        tau = np.cumsum(r, axis) * k
        tau = np.flip(tau, axis) if flip else tau
        # light that has bounced goes further: three orders of it
        lit.append(0.50 * np.exp(-tau) + 0.30 * np.exp(-tau * 0.35) + 0.20 * np.exp(-tau * 0.10))
    step = rho * (62.0 * CELL)
    seen = np.exp(-np.cumsum(step, 1))
    here = np.concatenate([np.ones((H, 1, W), np.float32), seen[:, :-1]], 1) - seen
    alpha = 1 - seen[:, -1]
    rgb = [np.sum(here * l, 1) / np.maximum(alpha, 1e-4) for l in lit]
    out = np.stack(rgb + [alpha], -1)
    # the frame's own edge never cuts a cloud
    x = np.linspace(0, 1, W)[None, :, None]
    v = np.linspace(0, 1, H)[:, None, None]
    out[..., 3:] *= np.clip(x * 25, 0, 1) * np.clip((1 - x) * 25, 0, 1) * np.clip((1 - v) * 16, 0, 1)
    # colour carried out past the edge, so filtering never finds black there
    bare = out[..., 3] < 0.02
    nearest = distance_transform_edt(bare, return_distances=False, return_indices=True)
    for c in range(3):
        out[..., c] = np.where(bare, gaussian_filter(out[..., c][tuple(nearest)], 2), out[..., c])
    return out[::-1]


def main(path):
    kinds = [(1.55, 0.50), (1.60, 0.34), (1.30, 0.62), (1.65, 0.22),
             (0.90, 0.44), (1.50, 0.42), (1.70, 0.16), (1.10, 0.30)]
    tiles = [cloud(np.random.default_rng(40 + i), *k) for i, k in enumerate(kinds)]
    sheet = np.vstack([np.hstack(tiles[i:i + 2]) for i in range(0, 8, 2)])
    Image.fromarray(np.round(np.clip(sheet, 0, 1) * 255).astype(np.uint8), 'RGBA').save(
        path, quality=86, alpha_quality=90, method=6, exact=True)


main(sys.argv[1])
