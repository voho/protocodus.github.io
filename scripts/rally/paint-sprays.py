"""Paint the leaf and needle sprays of the Rally Atlas trees. Run with Python, Pillow and NumPy:

    python scripts/rally/paint-sprays.py [northern southern crops]

Each quarter of a picture is one branch, from its cut end at the bottom to its
tip. Northern trees: oak and beech above, pine and spruce below, about two
metres each. Southern trees: olive and holm oak above, stone pine and cypress
below, about one metre each. The crops are eight tiles, listed in crops().
"""
import math
import random
import sys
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
    if kind == "vine":  # five lobes round the end of the stalk
        half = []
        for i in range(41):
            a = math.pi * i / 40
            reach = 0.36 + 0.17 * abs(math.cos(a * 2.5)) ** 0.7 + 0.03 * math.cos(a * 23) - 0.12 * math.exp(-((math.pi - a) / 0.35) ** 2)
            half.append((math.sin(a) * reach, 0.5 - math.cos(a) * reach))
        return half[::-1] if half[0][1] > half[-1][1] else half
    if kind in ("olive", "holm"):  # a narrow lance, a broader one
        wide, belly = (0.115, 0.95) if kind == "olive" else (0.25, 0.8)
        return [(wide * math.sin(math.pi * (i / 12) ** belly), i / 12) for i in range(13)]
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


def broadleaf(kind, palette, wood, length, spread=1.2, reach=0.40, count=19):
    image = Image.new("RGBA", (N, N))
    draw = ImageDraw.Draw(image)
    stem, shoots = twigs(spread, reach, count, 0.5)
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


def conifer(palette, wood, pine, length=0.036):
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
            needles(draw, path, N * length, round(210 * share), palette, light, 0.95, True)
        else:
            needles(draw, path, N * 0.0135, round(250 * share), palette, light, 1.15, False)
    return image


def cypress(palette, wood):
    """Flat fans of scaly twigs that all strive upwards."""
    image = Image.new("RGBA", (N, N))
    draw = ImageDraw.Draw(image)
    stem, shoots = twigs(0.62, 0.34, 27, 0.45)
    stroke(draw, stem, N * 0.010, N * 0.004, wood)
    sprigs = []
    for shoot in shoots:
        sprigs.append((shoot, 1.0))
        for i in range(13):
            t = 0.1 + 0.88 * i / 12
            x, y, angle = along(shoot, t)
            side = 1 if i % 2 else -1
            size = N * 0.105 * (1.1 - 0.55 * t) * rng.uniform(0.75, 1.25)
            sprigs.append((limb((x, y), angle + side * rng.uniform(0.35, 0.75), size, -side * 0.4, 6), 0.8))
    rng.shuffle(sprigs)
    for i, (path, share) in enumerate(sprigs):
        light = 0.5 + 0.72 * i / len(sprigs)
        colour = rng.choice(palette)
        stroke(draw, path, N * 0.0085 * share, N * 0.005 * share, tint(colour, light * rng.uniform(0.85, 1.1)))
        needles(draw, path, N * 0.0115, round(110 * share), palette, light, 0.75, False)
    return image


def blank():
    image = Image.new("RGBA", (N, N))
    return image, ImageDraw.Draw(image)


def lavender():
    """A sheaf of flowering stalks over a cushion of grey leaves."""
    image, draw = blank()
    for i in range(420):
        a = rng.gauss(0, 0.5)
        x = N * (0.5 + 0.10 * math.sin(a) + rng.gauss(0, 0.05))
        size = N * rng.uniform(0.18, 0.42)
        end = (x + math.sin(a) * size, N - math.cos(a) * size)
        draw.line([(x, N), end], fill=tint(rng.choice([(118, 128, 98), (100, 112, 84), (138, 146, 116)]), rng.uniform(0.55, 1.05)), width=9)
    stalks = sorted(((rng.gauss(0, 0.36), rng.uniform(0.62, 0.97)) for _ in range(84)), key=lambda s: rng.random())
    for n, (a, tall) in enumerate(stalks):
        a = max(-0.72, min(0.72, a))
        light = 0.62 + 0.5 * n / len(stalks)
        path = limb((N * (0.5 + 0.12 * a + rng.gauss(0, 0.02)), N), a * 0.8, N * tall, a * 0.35, 20)
        stroke(draw, path[:17], 7, 5, tint((126, 134, 92), light))
        for k in range(15):
            t = 0.70 + 0.30 * k / 14 if k else 0.61
            x, y, angle = along(path, min(0.999, t))
            r = N * 0.0125 * (1.05 - 0.5 * (t - 0.7) / 0.3)
            for side in (-1, 0, 1):
                cx, cy = x + math.cos(angle) * side * r * 0.9 + rng.gauss(0, 2), y + math.sin(angle) * side * r * 0.9 + rng.gauss(0, 2)
                q = r * rng.uniform(0.55, 0.95)
                draw.ellipse([cx - q, cy - q * 1.25, cx + q, cy + q * 1.25], fill=tint(rng.choice([(122, 98, 176), (104, 82, 160), (140, 118, 190), (92, 72, 146), (156, 136, 200)]), light * rng.uniform(0.8, 1.15)))
    return image


def strap():
    """A maize leaf from its sheath to its tip, filling a third of the tile."""
    image, draw = blank()
    for y in range(0, N, 4):
        t = 1 - y / N
        half = N * 0.155 * min(1, 0.55 + t * 3) * max(0, 1 - t ** 2.6) ** 0.8
        for x in range(int(-half), int(half), 4):
            u = x / max(1, half)
            vein = 0.93 + 0.10 * math.sin(x * 0.21)
            light = (0.74 + 0.32 * abs(u) ** 0.8) * vein * (1.0 + 0.12 * math.sin(y * 0.011 + u))
            colour = (164, 178, 112) if abs(x) < 9 else (92, 124, 48)
            draw.rectangle([N / 2 + x, y, N / 2 + x + 4, y + 4], fill=tint(colour, light))
    return image


def tassel():
    image, draw = blank()
    stem = limb((N * 0.5, N), 0.0, N * 0.92, 0.1, 20)
    stroke(draw, stem, 26, 8, tint((150, 146, 84), 1))
    for i in range(16):
        x, y, angle = along(stem, 0.30 + 0.45 * i / 15)
        branch = limb((x, y), angle + (1 if i % 2 else -1) * rng.uniform(0.25, 0.75), N * rng.uniform(0.32, 0.46), (1 if i % 2 else -1) * 0.75, 16)
        stroke(draw, branch, 12, 6, tint((176, 158, 96), rng.uniform(0.8, 1.05)))
        for k in range(34):
            bx, by, ba = along(branch, 0.08 + 0.9 * k / 34)
            side = 1 if k % 2 else -1
            end = (bx + math.sin(ba + side * 0.5) * 34, by - math.cos(ba + side * 0.5) * 34)
            draw.line([(bx, by), end], fill=tint((196, 172, 106), rng.uniform(0.75, 1.1)), width=11)
    return image


def sunflower():
    """The face of a flower head, seen from straight in front."""
    image, draw = blank()
    c = N / 2
    for ring, count, inner, outer in ((0, 34, 0.24, 0.485), (1, 30, 0.23, 0.43)):
        for i in range(count):
            a = (i + 0.5 * ring) / count * math.tau + rng.gauss(0, 0.04)
            r = N * outer * rng.uniform(0.9, 1.0)
            w = 0.085
            pts = [(c + math.sin(a + dw) * N * rr, c - math.cos(a + dw) * N * rr) for dw, rr in ((-w * 0.7, inner), (-w, (inner * N + r) / 2 / N), (0, r / N), (w, (inner * N + r) / 2 / N), (w * 0.7, inner))]
            draw.polygon(pts, fill=tint((238, 178, 30) if ring else (222, 152, 22), rng.uniform(0.86, 1.08)))
            draw.line([pts[0], pts[2]], fill=tint((196, 124, 18), 1), width=4)
    draw.ellipse([c - N * 0.265, c - N * 0.265, c + N * 0.265, c + N * 0.265], fill=(84, 58, 28, 255))
    for i in range(1500):
        r, a = N * 0.262 * math.sqrt(i / 1500), i * 2.39996
        x, y = c + math.cos(a) * r, c + math.sin(a) * r
        t = i / 1500
        q = 9 + 5 * t
        draw.ellipse([x - q, y - q, x + q, y + q], fill=tint((96, 92, 44) if t < 0.3 else (74, 48, 24) if t < 0.72 else (166, 112, 34), rng.uniform(0.7, 1.2)))
    return image


def heart():
    """One broad leaf of a sunflower."""
    image, draw = blank()
    def half(t):
        return 0.40 * math.sin(math.pi * min(1, t + 0.10) ** 0.62) ** 0.9
    for side in (-1, 1):
        points = [(N * (0.5 + side * half(i / 40) * (1 + 0.03 * (i % 2))), N * (0.97 - 0.94 * i / 40)) for i in range(41)]
        draw.polygon([(N / 2, N * 0.99), *points, (N / 2, N * 0.02)], fill=tint((98, 122, 52), 0.94 + 0.12 * side))
    for i in range(7):
        t = 0.06 + 0.12 * i
        for side in (-1, 1):
            u = min(0.98, t + 0.17)
            draw.line([(N / 2, N * (0.97 - 0.94 * t)), (N * (0.5 + side * half(u) * 0.93), N * (0.97 - 0.94 * u))], fill=tint((146, 160, 92), 1), width=11)
    draw.line([(N / 2, N), (N / 2, N * 0.05)], fill=tint((156, 168, 102), 1), width=20)
    return image


def plain():
    image, draw = blank()
    draw.rectangle([0, 0, N, N], fill=(255, 255, 255, 255))
    return image


def finish(image):
    small = np.asarray(image.resize((SIZE, SIZE), Image.LANCZOS), dtype=np.float32) / 255
    return bleed(small)


OAK = [(104, 117, 58), (92, 108, 52), (117, 126, 66), (84, 99, 50), (123, 124, 62)]
BEECH = [(108, 126, 60), (96, 117, 55), (121, 135, 70), (88, 107, 52), (131, 133, 70)]
PINE = [(92, 103, 74), (82, 93, 66), (102, 111, 78), (75, 86, 62), (114, 113, 76)]
SPRUCE = [(75, 86, 55), (67, 78, 50), (84, 94, 59), (60, 70, 47), (98, 103, 63)]

OLIVE = [(120, 128, 92), (104, 114, 80), (150, 155, 124), (92, 102, 70), (166, 170, 142)]
HOLM = [(72, 84, 48), (62, 74, 42), (86, 96, 54), (54, 66, 40), (104, 108, 72)]
STONE_PINE = [(92, 110, 60), (78, 98, 52), (106, 122, 68), (70, 88, 50), (118, 124, 74)]
CYPRESS = [(62, 76, 46), (54, 68, 41), (72, 85, 50), (47, 60, 38), (82, 90, 54)]


def northern():
    return [
        broadleaf("oak", OAK, (82, 70, 54, 255), 0.066), broadleaf("beech", BEECH, (92, 82, 70, 255), 0.058),
        conifer(PINE, (112, 82, 58, 255), True), conifer(SPRUCE, (92, 74, 54, 255), False)]


def southern():
    rng.seed(1912)
    return [
        broadleaf("olive", OLIVE, (118, 110, 94, 255), 0.098, spread=0.95, reach=0.40, count=17),
        broadleaf("holm", HOLM, (88, 80, 66, 255), 0.062, reach=0.42, count=23),
        conifer(STONE_PINE, (120, 92, 66, 255), True, 0.062), cypress(CYPRESS, (92, 76, 58, 255))]


def crops():
    """Vine shoot, lavender, maize leaf, maize tassel; soy, sunflower head, sunflower leaf, and plain white."""
    rng.seed(1916)
    vine = [(104, 126, 52), (92, 114, 46), (118, 138, 60), (134, 144, 62), (84, 104, 44)]
    soy = [(94, 126, 52), (82, 112, 46), (108, 140, 60), (74, 102, 42)]
    return [
        broadleaf("vine", vine, (128, 104, 72, 255), 0.175, spread=1.25, reach=0.36, count=9), lavender(), strap(), tassel(),
        broadleaf("beech", soy, (112, 122, 70, 255), 0.150, spread=1.1, reach=0.40, count=11), sunflower(), heart(), plain()]


if __name__ == "__main__":
    world = Path(__file__).resolve().parents[2] / "fun/rally/world"
    sheets = {"northern": (northern, 2, 1024, "flora/branch-sprays"), "southern": (southern, 2, 1024, "flora/southern/sprays"), "crops": (crops, 4, 512, "regions/crops")}
    for name in sys.argv[1:] or sheets:
        paint, columns, SIZE, path = sheets[name]
        tiles = [finish(image) for image in paint()]
        sheet = np.concatenate([np.concatenate(tiles[i:i + columns], 1) for i in range(0, len(tiles), columns)], 0)
        Image.fromarray(np.clip(sheet * 255 + 0.5, 0, 255).astype(np.uint8), "RGBA").save(world / f"{path}.webp", quality=80, alpha_quality=90, method=6, exact=True)
