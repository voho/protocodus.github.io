"""The close-up relief of lying snow: data/snow.webp.

    python -I tools/textures.py

One tile that repeats without a seam: red and green are the slope of the
surface in x and z, blue its height. The height is grown, not photographed:
soft drifts, the clods and crumbs of settled snow, a crust pitted by the sun,
and grain. js/ground.js lays it over the snow close to the eye.
"""
from pathlib import Path
import numpy as np
from PIL import Image

N = 512
rng = np.random.default_rng(7)
fx, fy = np.meshgrid(np.fft.fftfreq(N) * N, np.fft.fftfreq(N) * N)
radius = np.hypot(fx, fy)


def noise(low, high, power):
    """Noise that tiles: random phases, with only the waves between two lengths kept and the longer ones stronger."""
    keep = (radius >= low) & (radius <= high)
    spectrum = np.where(keep, np.maximum(radius, 1) ** -power, 0) * np.exp(2j * np.pi * rng.random((N, N)))
    out = np.fft.ifft2(spectrum).real
    return out / out.std()


drifts = noise(1, 6, 1.6)
clods = (np.clip(noise(6, 40, 1.2), -0.3, 2.5) + 0.3) ** 1.5 * 0.5             # rounded lumps standing on a flatter floor
pits = -np.clip(noise(14, 70, 0.9) - 0.9, 0, None) * 0.9                # sun cups
grain = noise(60, 250, 0.4) * 0.16
height = drifts * 0.8 + clods + pits + grain
height = (height - height.min()) / (height.max() - height.min())
# the tile covers about 1.2 m and its relief a few centimetres
slope_x = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * N / 2 * 0.045
slope_z = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * N / 2 * 0.045
pack = lambda a: np.clip(a * 0.5 + 0.5, 0, 1)
image = np.stack([pack(slope_x), pack(slope_z), height], -1)
out = Path(__file__).resolve().parent.parent / 'data/snow.webp'
Image.fromarray((image * 255).round().astype('u1')).save(out, quality=82, method=6)
print(out.name, out.stat().st_size, 'slope spread', slope_x.std().round(3))
