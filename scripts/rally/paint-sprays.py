"""Paint the leaf and needle sprays of the Rally Atlas trees. Run with Python, Pillow and NumPy.

Each quarter of the picture is one branch, from its cut end at the bottom to
its tip: oak and beech above, pine and spruce below. It covers about two metres.
"""
import math
import random
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from bleed import bleed

SIZE = 1024  # one branch in the finished picture
SHARP = 2  # drawn at twice that and scaled down, for smooth edges
N = SIZE * SHARP
rng = random.Random(1907)


def turn(x, y, angle):
    c, s = math.cos(angle), math.sin(angle)
    return x * c - y * s, x * s + y * c


def tint(colour, light):
    return tuple(max(0, min(255, round(v * light))) for v in colour) + (255,)


def outline(kind):
    """Half the outline of a leaf that points up, from its stalk to its tip."""
    if kind == "oak":
        half = []
        for i in range(33):
            t = i / 32
            swell = math.sin(math.pi * t ** 1.3) ** 0.75
            half.append((0.31 * swell * (0.76 - 0.24 * math.cos(t * 8 * math.pi)) + 0.012, t))
        return half
    return [(0.27 * math.sin(math.pi * (i / 16) ** 0.86) ** 1.05, i / 16) for i in range(17)]


def leaf(draw, half, x, y, angle, length, squash, colour, light):
    """A folded leaf: one half catches more light than the other."""
    fold = rng.uniform(0.02, 0.16) * rng.choice((-1, 1))
    for side in (-1, 1):
        points = [(0, 0)] + [(side * w * squash, t) for w, t in half] + [(0, 1)]
        spot = [turn(px * length, -py * length, angle) for px, py in points]
        draw.polygon([(x + a, y + b) for a, b in spot], fill=tint(colour, light * (1 + side * fold)))
    tip = turn(0, -length * 0.93, angle)
    draw.line([(x, y), (x + tip[0], y + tip[1])], fill=tint(colour, light * 1.22), width=max(1, round(length * 0.02)))


def limb(start, angle, length, bend, steps=14):
    """Points of a gently curved twig and its direction at each."""
    x, y = start
    path = []
    for i in range(steps + 1):
        path.append((x, y, angle))
        angle += bend / steps
        x += math.sin(angle) * length / steps
        y -= math.cos(angle) * length / steps
    return path


def stroke(draw, path, thick, thin, colour):
    for i in range(len(path) - 1):
        width = thick + (thin - thick) * i / (len(path) - 1)
        draw.line([path[i][:2], path[i + 1][:2]], fill=colour, width=max(1, round(width)))


def along(path, t):
    i = min(len(path) - 2, int(t * (len(path) - 1)))
    f = t * (len(path) - 1) - i
    a, b = path[i], path[i + 1]
    return tuple(p + (q - p) * f for p, q in zip(a, b))


def twigs(spread, reach, count, rise):
    """The main stem and its side shoots, alternating left and right."""
    stem = limb((N * 0.5, N * 1.0), rng.uniform(-0.04, 0.04), N * 0.74, rng.uniform(-0.22, 0.22))
    shoots = []
    for i in range(count):
        t = 0.06 + 0.92 * i / (count - 1)
        side = 1 if i % 2 else -1
        x, y, angle = along(stem, t)
        size = N * reach * math.sin(math.pi * (0.20 + 0.66 * t) ** 0.85) ** 0.6 * rng.uniform(0.82, 1.12)
        shoots.append(limb((x, y), angle + side * spread * rng.uniform(0.8, 1.15) * (1 - 0.45 * t), size, -side * rise * rng.uniform(0.6, 1.3)))
    return stem, shoots + [stem[-5:]]


def broadleaf(kind, palette, wood, length):
    image = Image.new("RGBA", (N, N))
    draw = ImageDraw.Draw(image)
    stem, shoots = twigs(1.2, 0.40, 19, 0.5)
    half = outline(kind)
    leaves = []
    for shoot in shoots:
        for step in range(15):
            t = 0.12 + 0.88 * step / 14
            x, y, angle = along(shoot, t)
            for side in (-1, 1):
                if rng.random() < 0.10:
                    continue
                size = N * length * rng.uniform(0.72, 1.18) * (0.86 + 0.2 * math.sin(math.pi * t))
                turned = angle + side * rng.uniform(0.35, 1.25) + rng.uniform(-0.25, 0.25)
                leaves.append((rng.random(), x + rng.gauss(0, N * 0.006), y + rng.gauss(0, N * 0.006), turned, size, t))
        leaves.append((0.99, *shoot[-1][:2], shoot[-1][2], N * length, 1))
    leaves.sort()
    # Leaves behind the twigs are in the shade of the ones in front.
    cut = len(leaves) // 2
    for i, (layer, x, y, turned, size, t) in enumerate(leaves):
        if i == cut:
            stroke(draw, stem, N * 0.010, N * 0.003, wood)
            for shoot in shoots[:-1]:
                stroke(draw, shoot, N * 0.0042, N * 0.0016, wood)
        light = (0.52 + 0.55 * layer) * rng.uniform(0.86, 1.14)
        leaf(draw, half, x, y, turned, size, rng.uniform(0.42, 1.0), rng.choice(palette), light)
    return image


def needles(draw, path, length, density, palette, light, spread, tuft):
    """Needles all round a twig. On a pine they crowd towards its tip."""
    for i in range(density):
        t = i / density
        if tuft:
            t = 1 - (1 - t) ** 1.7 * 0.62
        x, y, angle = along(path, min(0.999, t))
        side = rng.uniform(-1, 1)
        turned = angle + spread * side
        size = length * rng.uniform(0.7, 1.12) * (0.75 + 0.25 * abs(side))
        end = (x + math.sin(turned) * size, y - math.cos(turned) * size)
        draw.line([(x, y), end], fill=tint(rng.choice(palette), light * rng.uniform(0.72, 1.28)), width=rng.choice((2, 3, 3)))


def conifer(palette, wood, pine):
    image = Image.new("RGBA", (N, N))
    draw = ImageDraw.Draw(image)
    stem, shoots = twigs(1.15, 0.38 if pine else 0.42, 19 if pine else 27, 0.6 if pine else 0.35)
    stroke(draw, stem, N * 0.011, N * 0.004, wood)
    layers = []
    for shoot in shoots:
        layers.append((shoot, 1.0))
        for i in range(5 if pine else 8):
            t = 0.22 + 0.7 * i / (4 if pine else 7)
            x, y, angle = along(shoot, t)
            side = 1 if i % 2 else -1
            size = N * (0.115 if pine else 0.10) * (1.12 - 0.62 * t) * rng.uniform(0.8, 1.2)
            layers.append((limb((x, y), angle + side * rng.uniform(0.5, 0.9), size, -side * 0.35, 6), 0.72))
    rng.shuffle(layers)
    for i, (path, share) in enumerate(layers):
        light = 0.62 + 0.62 * i / len(layers)
        stroke(draw, path, N * 0.0036 * share, N * 0.0016, tint(wood[:3], light))
        if pine:
            needles(draw, path, N * 0.036, round(210 * share), palette, light, 0.95, True)
        else:
            needles(draw, path, N * 0.0135, round(250 * share), palette, light, 1.15, False)
    return image


def finish(image):
    small = np.asarray(image.resize((SIZE, SIZE), Image.LANCZOS), dtype=np.float32) / 255
    return bleed(small)


OAK = [(104, 117, 58), (92, 108, 52), (117, 126, 66), (84, 99, 50), (123, 124, 62)]
BEECH = [(108, 126, 60), (96, 117, 55), (121, 135, 70), (88, 107, 52), (131, 133, 70)]
PINE = [(92, 103, 74), (82, 93, 66), (102, 111, 78), (75, 86, 62), (114, 113, 76)]
SPRUCE = [(75, 86, 55), (67, 78, 50), (84, 94, 59), (60, 70, 47), (98, 103, 63)]

if __name__ == "__main__":
    top = [finish(broadleaf("oak", OAK, (82, 70, 54, 255), 0.066)), finish(broadleaf("beech", BEECH, (92, 82, 70, 255), 0.058))]
    low = [finish(conifer(PINE, (112, 82, 58, 255), True)), finish(conifer(SPRUCE, (92, 74, 54, 255), False))]
    sheet = np.concatenate([np.concatenate(top, 1), np.concatenate(low, 1)], 0)
    path = Path(__file__).resolve().parents[2] / "fun/rally/world/flora/branch-sprays.webp"
    Image.fromarray(np.clip(sheet * 255 + 0.5, 0, 255).astype(np.uint8), "RGBA").save(path, quality=80, alpha_quality=90, method=6, exact=True)
