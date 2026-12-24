"""Paints the tufts of grass that stand on the meadows and verges.

    python3 scripts/rally/paint-grass.py

Writes fun/rally/world/flora/grass-tufts.webp: eight tiles of 512 pixels. The
upper row holds tall meadow grass, a metre high on a base of 0.6 m, and the
lower row dense short turf. The colours are factors on the colour of the
meadow, stored at half their value, so that 188 in the file leaves it as it is.
"""
import math
import random
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from bleed import bleed

TILE = 512
FINE = 3  # drawn larger, then averaged
OUT = Path(__file__).resolve().parents[2] / "fun/rally/world/flora/grass-tufts.webp"


def ink(tone, warmth):
    """A factor on the meadow colour: dark to light, green to straw."""
    linear = np.array([1 + 0.42 * warmth, 1 + 0.1 * warmth, 1 - 0.34 * warmth]) * tone / 2
    return tuple(int(255 * min(1, max(0, v)) ** (1 / 2.2)) for v in linear)


def curve(root, lean, height, droop, n=14):
    """The spine of a blade from its root up, in tile units (y up)."""
    points = []
    for i in range(n + 1):
        t = i / n
        points.append((root + lean * t ** 1.7, height * (t - droop * t ** 3)))
    return points


class Tile:
    def __init__(self, seed):
        self.random = random.Random(seed)
        self.size = TILE * FINE
        self.image = Image.new("RGBA", (self.size, self.size))
        self.draw = ImageDraw.Draw(self.image)

    def at(self, x, y):
        return (0.5 + x) * self.size, (1 - y) * self.size

    def blade(self, spine, width, tone, warmth, foot=0.66):
        """A tapering ribbon, a little darker at its foot. The game darkens the depth of tall grass."""
        n = len(spine) - 1
        for i in range(n):
            (x0, y0), (x1, y1) = spine[i], spine[i + 1]
            length = math.hypot(x1 - x0, y1 - y0) or 1
            nx, ny = (y1 - y0) / length, -(x1 - x0) / length
            wide = [width * min(1, 0.6 + 3 * t) * (1 - t ** 2.6) + 0.0004 for t in (i / n, (i + 1) / n)]
            light = tone * (foot + (1.12 - foot) * min(1, (y0 / 0.42)) ** 0.8 + 0.16 * i / n)
            left = [self.at(x0 - nx * wide[0], y0 - ny * wide[0]), self.at(x1 - nx * wide[1], y1 - ny * wide[1])]
            right = [self.at(x0 + nx * wide[0], y0 + ny * wide[0]), self.at(x1 + nx * wide[1], y1 + ny * wide[1])]
            middle = [self.at(x0, y0), self.at(x1, y1)]
            # The two halves of a folded leaf catch the light differently.
            self.draw.polygon([left[0], left[1], middle[1], middle[0]], ink(light * 1.1, warmth + 0.25 * i / n))
            self.draw.polygon([right[0], right[1], middle[1], middle[0]], ink(light * 0.84, warmth + 0.25 * i / n))

    def panicle(self, spine, tone, warmth, kind):
        """The seed head on the upper part of a stem."""
        r = self.random
        n = len(spine) - 1
        for i in range(int(n * (0.62 if kind == "loose" else 0.8)), n):
            x, y = spine[i]
            if kind == "spike":
                for side in (-1, 1):
                    self.draw.ellipse([*self.at(x + side * 0.003 - 0.0036, y + 0.02), *self.at(x + side * 0.003 + 0.0036, y - 0.02)], ink(tone * r.uniform(0.8, 1.2), warmth))
                continue
            for side in (-1, 1):
                reach = r.uniform(0.5, 1) * 0.085 * (1.1 - (i / n - 0.62) / 0.38)
                tip = (x + side * reach, y + r.uniform(0.02, 0.05))
                self.draw.line([self.at(x, y), self.at(*tip)], ink(tone * 0.9, warmth), 2)
                for _ in range(6):
                    t = r.uniform(0.3, 1.05)
                    px, py = x + side * reach * t, y + (tip[1] - y) * t + r.uniform(-0.008, 0.008)
                    self.draw.ellipse([*self.at(px - 0.0021, py + 0.0065), *self.at(px + 0.0021, py - 0.0065)], ink(tone * r.uniform(0.85, 1.25), warmth))

    def finish(self):
        small = self.image.resize((TILE, TILE), Image.BOX)
        rgba = np.asarray(small, dtype=np.float32) / 255
        # PIL averages the colours of clear pixels too. Take them out again.
        rgba = rgba.copy()
        rgba[..., :3] /= np.maximum(rgba[..., 3:], 1e-3)
        rgba[..., :3] = rgba[..., :3].clip(0, 1)
        # Clear sides and top, so that no tile shows in its neighbours.
        rgba[:6, :, 3] = rgba[:, :6, 3] = rgba[:, -6:, 3] = 0
        return rgba


def tall(seed, blades, width, warm, stems, kind):
    tile = Tile(seed)
    r = tile.random
    for layer in range(3):
        shade = (0.68, 0.86, 1.0)[layer]
        for _ in range(blades):
            root = r.gauss(0, 0.13)
            root = max(-0.33, min(0.33, root))
            height = r.uniform(0.34, 0.86) * (1.06 - 0.12 * layer) * (1 - 0.9 * abs(root))
            lean = (root * 0.7 + r.gauss(0, 0.13)) * height * 1.3
            lean = max(-0.47 - root, min(0.47 - root, lean))
            dry = warm + (r.random() < 0.14) * r.uniform(0.6, 1.3) + r.gauss(0, 0.1)
            tile.blade(curve(root, lean, height, r.uniform(0, 0.28)), width * r.uniform(0.6, 1.25), shade * r.uniform(0.76, 1.2), dry)
        for _ in range(stems):
            root = r.gauss(0, 0.13)
            height = r.uniform(0.72, 0.97)
            lean = max(-0.38 - root, min(0.38 - root, r.gauss(0, 0.12)))
            spine = curve(root, lean, height, r.uniform(0.0, 0.05), 24)
            straw = r.uniform(0.7, 1.3)
            tile.blade(spine, 0.0021, shade * 1.05, straw, 0.8)
            tile.panicle(spine, shade * r.uniform(0.95, 1.25), straw, kind)
    return tile.finish()


def turf(seed, blades, width, warm, leaves):
    tile = Tile(seed)
    r = tile.random
    for layer in range(4):
        shade = (0.66, 0.8, 0.92, 1.04)[layer]
        for i in range(blades):
            root = -0.44 + 0.88 * (i + r.random()) / blades
            # Low and spread out at the sides: a tuft that stands alone is round.
            height = r.uniform(0.42, 0.95) * (1.02 - 0.12 * layer) * (1 - 0.88 * (abs(root) / 0.46) ** 2.2)
            lean = r.gauss(0, 0.11) + 0.3 * root
            lean = max(-0.48 - root, min(0.48 - root, lean))
            dry = warm + (r.random() < 0.1) * r.uniform(0.6, 1.2) + r.gauss(0, 0.1)
            tile.blade(curve(root, lean, height, r.uniform(0, 0.3)), width * r.uniform(0.6, 1.2), shade * r.uniform(0.78, 1.18), dry)
        for _ in range(leaves):
            # Clover and plantain low in the turf.
            x, y = r.uniform(-0.4, 0.4), r.uniform(0.18, 0.55)
            tone = shade * r.uniform(0.75, 1.0)
            for k in range(3):
                a = k * 2.09 + r.uniform(0, 0.4)
                cx, cy = x + 0.022 * math.cos(a), y + 0.03 * math.sin(a)
                tile.draw.ellipse([*tile.at(cx - 0.02, cy + 0.026), *tile.at(cx + 0.02, cy - 0.026)], ink(tone * r.uniform(0.9, 1.1), warm - 0.25))
    return tile.finish()


def main():
    rows = [
        [tall(11, 22, 0.0078, 0.0, 1, "loose"), tall(23, 30, 0.0052, 0.1, 3, "loose"),
         tall(37, 24, 0.0060, 0.4, 3, "spike"), tall(41, 16, 0.0105, -0.1, 0, "loose")],
        [turf(53, 44, 0.0075, 0.0, 0), turf(67, 58, 0.0056, 0.1, 0),
         turf(71, 40, 0.0070, 0.0, 9), turf(83, 50, 0.0062, 0.35, 0)],
    ]
    sheet = np.concatenate([np.concatenate([bleed(t) for t in row], 1) for row in rows], 0)
    # The two rows touch. The clear strip on top of each tile parts them.
    image = Image.fromarray((sheet * 255 + 0.5).clip(0, 255).astype(np.uint8), "RGBA")
    image.save(OUT, quality=90, alpha_quality=92, method=6, exact=True)
    print(OUT.name, image.size, OUT.stat().st_size)


main()
