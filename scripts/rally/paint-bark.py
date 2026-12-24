"""Paints the furrowed bark of the trees.

    python3 scripts/rally/paint-bark.py

Writes flora/furrowed-bark.webp and flora/furrowed-bark-normal.webp in
fun/rally/world. One tile covers a metre around the trunk and two metres along
it, and repeats both ways.
"""
from pathlib import Path

import numpy as np
from PIL import Image

SIZE = 1024
OUT = Path(__file__).resolve().parents[2] / "fun/rally/world/flora"
rng = np.random.default_rng(7)
across, along = np.meshgrid((np.arange(SIZE) + 0.5) / SIZE, (np.arange(SIZE) + 0.5) / SIZE)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def noise(u, v, nu, nv):
    """Smooth noise with nu by nv cells to a tile."""
    grid = rng.random((nv, nu))
    x, y = u * nu, v * nv
    i, j = np.floor(x).astype(int), np.floor(y).astype(int)
    f, g = x - i, y - j
    f, g = f * f * (3 - 2 * f), g * g * (3 - 2 * g)
    at = lambda a, b: grid[b % nv, a % nu]
    return (at(i, j) * (1 - f) + at(i + 1, j) * f) * (1 - g) + (at(i, j + 1) * (1 - f) + at(i + 1, j + 1) * f) * g


def fractal(u, v, nu, nv, octaves=4):
    total, weight = 0, 0
    for k in range(octaves):
        total = total + noise(u, v, nu << k, nv << k) * 0.55 ** k
        weight += 0.55 ** k
    return total / weight


def plates(u, v, nu, nv):
    """Distance to the nearest seam between staggered plates, and a number for each plate."""
    offset, tone = rng.random((nv, nu, 2)) * 0.8 + 0.1, rng.random((nv, nu))
    x, y = u * nu, v * nv
    i, j = np.floor(x).astype(int), np.floor(y).astype(int)
    first, second = np.full(u.shape, 9.0), np.full(u.shape, 9.0)
    own = np.zeros(u.shape)
    for dj in (-1, 0, 1):
        for di in (-1, 0, 1):
            a, b = i + di, j + dj
            spot = offset[b % nv, a % nu]
            shift = 0.5 * (b % 2)
            d = np.hypot(a + spot[..., 0] + shift - 0.25 - x, (b + spot[..., 1] - y) * 1.1)
            nearer = d < first
            second = np.where(nearer, first, np.minimum(second, d))
            own = np.where(nearer, tone[b % nv, a % nu], own)
            first = np.where(nearer, d, first)
    return second - first, own


def ridged(u, v, nu, nv, octaves):
    """Zero along winding lines that fork and meet, which follow the trunk."""
    return np.abs(2 * fractal(u, v, nu, nv, octaves) - 1)


u = across + 0.022 * (fractal(across, along, 7, 6) - 0.5) + 0.016 * (fractal(across, along, 38, 26) - 0.5)
v = along + 0.03 * (fractal(across, along, 16, 7) - 0.5)
fray = 0.16 * (fractal(across, along, 60, 30) - 0.5)
grain = fractal(across, along, 150, 26, 3)
long = np.minimum(ridged(u, v, 15, 4, 2), 0.06 + ridged(u + 0.37, v, 24, 7, 2))
seam, own = plates(u, v, 15, 13)
# The ridges break across here and there.
broken = smooth(0.35, 0.6, fractal(across, along, 9, 9))
furrow = smooth(0.0, 0.17, long + 0.6 * fray) * (1 - broken * (1 - smooth(0.02, 0.18, seam + fray)))
scales, chip = plates(u + 0.02 * grain, v, 30, 34)
flakes = np.floor((chip * 0.6 + fractal(across, along, 20, 18) * 1.1) * 4) / 4
height = furrow * (0.5 + 0.2 * smooth(0.1, 0.7, long) + 0.16 * flakes + 0.14 * grain)

# The floor of a furrow is dark and warm, the weathered plates are grey.
lichen = smooth(0.56, 0.72, fractal(across, along, 5, 5)) * smooth(0.5, 0.8, height)
light = 0.048 + 0.185 * height ** 1.5 * (0.72 + 0.35 * own + 0.3 * chip - 0.12) + 0.03 * (grain - 0.5) * furrow
warm = np.stack([1.24 - 0.16 * height, 0.99 + 0 * height, 0.76 + 0.14 * height], -1)
colour = light[..., None] * warm * (1 + lichen[..., None] * (np.array([1.05, 1.32, 1.08]) - 1))
print("mean linear colour", colour.mean((0, 1)))
srgb = np.where(colour < 0.0031308, colour * 12.92, 1.055 * np.maximum(colour, 1e-6) ** (1 / 2.4) - 0.055)
Image.fromarray((srgb.clip(0, 1) * 255 + 0.5).astype(np.uint8)).save(OUT / "furrowed-bark.webp", quality=88, method=6)

# Furrows are 14 mm deep. A step is a millimetre around and two along.
relief = height * 14
dx = (np.roll(relief, -1, 1) - np.roll(relief, 1, 1)) / 2 * SIZE / 1000
dy = (np.roll(relief, 1, 0) - np.roll(relief, -1, 0)) / 2 * SIZE / 2000
normal = np.stack([-dx, -dy, np.ones_like(dx)], -1)
normal /= np.linalg.norm(normal, axis=-1, keepdims=True)
Image.fromarray(((normal * 0.5 + 0.5) * 255 + 0.5).astype(np.uint8)).save(OUT / "furrowed-bark-normal.webp", quality=88, method=6)
for name in ("furrowed-bark.webp", "furrowed-bark-normal.webp"):
    print(name, (OUT / name).stat().st_size)
