"""Join the pictures of bake-crops.mjs into world/regions/crop-rows.webp. Run with Python, Pillow and NumPy:

    python scripts/rally/pack-crops.py /tmp/crops
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

from bleed import bleed

folder = Path(sys.argv[1])
colour = np.asarray(Image.open(folder / "colour.png").convert("RGBA"), dtype=np.float32) / 255
cover = np.asarray(Image.open(folder / "cover.png").convert("L"), dtype=np.float32) / 255
rgba = bleed(np.concatenate([colour[..., :3], np.minimum(colour[..., 3], cover)[..., None]], -1))
out = Path(__file__).resolve().parents[2] / "fun/rally/world/regions/crop-rows.webp"
Image.fromarray((rgba * 255 + 0.5).clip(0, 255).astype(np.uint8), "RGBA").save(out, quality=88, alpha_quality=95, method=6, exact=True)
