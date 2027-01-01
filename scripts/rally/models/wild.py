"""Shrubs and weathered rock that more than one stage abroad can use."""
from mathutils import noise

from kit import *


def leaf(m, p, heading, length, width, color, droop=0.0):
    """A folded blade from `p`, two triangles to each side of its rib."""
    d = Vector(heading).normalized()
    side = d.cross(UP) if abs(d.z) < 0.95 else Vector((1, 0, 0))
    side = side.normalized() * width / 2
    p = Vector(p)
    middle, tip = p + d * length * 0.55, p + d * length - UP * droop * length
    m.mesh('leaf', [p, middle + side, tip, middle - side], [(0, 1, 2), (0, 2, 3)], [shade(as_color(color), 0.55), color, color, color], uvs=[(0, 0)] * 4)


def shrub(name, seed, lobes, leaves, size, greens, bloom=None, share=0.0, up=0.5, slim=0.34):
    """A round bush of loose blades round a dark heart. `lobes` are (x, y, z, radius, height),
    `slim` is the width of a blade against its length. Flowers hang where `up` is negative."""
    m = Model(name, seed=seed, ao=0.75, reach=0.9, crease=180)
    rng = m.random
    # What one sees between the leaves: twigs in the shade, not the meadow behind.
    for x, y, z, r, h in lobes:
        for i in range(18):
            a, c = i * 2.39996, 0.15 + 0.8 * ((i * 0.618) % 1)
            d = Vector((math.cos(a) * math.sqrt(1 - c * c) * r, math.sin(a) * math.sqrt(1 - c * c) * r, c * h))
            leaf(m, Vector((x, y, z)) + d * 0.1, d, d.length * rng.uniform(0.66, 0.84), r * 0.34, shade(as_color(rng.choice(greens)), 0.34))
    for n in range(leaves):
        x, y, z, r, h = lobes[n % len(lobes)]
        a, c = rng.random() * math.tau, rng.random()
        d = Vector((math.cos(a) * math.sqrt(1 - c * c), math.sin(a) * math.sqrt(1 - c * c), c))
        depth = 0.55 + 0.45 * math.sqrt(rng.random())
        p = Vector((x + d.x * r * depth, y + d.y * r * depth, z + d.z * h * depth))
        heading = d + Vector((rng.gauss(0, 0.5), rng.gauss(0, 0.5), up + rng.gauss(0, 0.3)))
        flower = bloom and c > 0.12 and rng.random() < share
        tone = shade(as_color(rng.choice(bloom if flower else greens)), (0.62 + 0.38 * c) * rng.uniform(0.8, 1.15))
        k = size * rng.uniform(0.7, 1.3)
        if not flower:
            leaf(m, p, heading, k, k * slim, tone)
            continue
        for _ in range(3):
            at = p + d * size * 0.3 + Vector([rng.gauss(0, size * 0.3) for _ in range(3)])
            leaf(m, at, (rng.gauss(0, 0.3), rng.gauss(0, 0.3), -1) if up < 0 else heading + Vector([rng.gauss(0, 0.5) for _ in range(3)]), k * 0.5, k * (0.22 if up < 0 else 0.36), tone)
    return m


def gorse():
    return shrub('gorse', 3, [(0, 0, 0.05, 0.75, 1.0), (0.65, 0.25, 0, 0.6, 0.75), (-0.55, 0.4, 0, 0.6, 0.8), (0.1, -0.55, 0, 0.6, 0.65)], 800, 0.17,
                 [0x587a3a, 0x668a42, 0x4c6c36, 0x749448], [0xf2c21c, 0xe8b212, 0xf7d23a], 0.32)


def boulder(name, seed, half, height, bands, fissures=0.12, lean=0.0, ledge=0.10, columns=44, rows=26, power=2.6, foot=0.5):
    """A mass of bedded sandstone, wider than it is deep. The beds that weathered
    out stand back, and `bands` colours them from the ground up."""
    m = Model(name, seed=seed, ao=0.7, reach=height * 0.35, crease=62)
    rng, (hx, hy) = m.random, half
    off = Vector((rng.uniform(0, 90), rng.uniform(0, 90), rng.uniform(0, 90)))
    verts, faces, colors = [], [], []
    size = max(hx, hy)
    for j in range(rows + 1):
        t = j / rows
        z = -foot + (height + foot) * t
        rise = max(0.0, z / height)
        for i in range(columns):
            a = i / columns * math.tau
            c, s = math.cos(a), math.sin(a)
            square = (abs(c) ** power + abs(s) ** power) ** (-1 / power)
            wide = (1 - rise ** 3.2) ** 0.62 if rise < 1 else 0.0
            p = Vector((c * square * hx, s * square * hy, z))
            broad = noise.noise(p / size * 1.4 + off) * 0.34 + noise.noise(p / size * 3.6 + off) * 0.13
            # Beds dip a little to one side.
            bed = z + p.x * 0.16 + noise.noise(p / size * 1.8 + off) * height * 0.07
            step = noise.noise(Vector((bed / height * 9, 0, off.x))) + 0.6 * noise.noise(Vector((bed / height * 23, 4, off.y)))
            crack = -fissures * max(0, 1 - abs(noise.noise(Vector((c * 2.3, s * 2.3, z / height * 0.5)) + off)) * 9)
            k = wide * (1 + broad * (0.4 + 0.6 * rise)) + (step * ledge + crack) * wide ** 0.5
            verts.append((p.x * k + lean * rise ** 2 * hx, p.y * k, z + noise.noise(p / size * 2.2 - off) * height * 0.08 * rise))
            f = (bed / height * 1.05 + 0.02 * step) * (len(bands) - 1)
            f = max(0, min(len(bands) - 1.001, f))
            q = f - int(f)
            tone = mix(rgb(bands[int(f)]), rgb(bands[int(f) + 1]), q * q * (3 - 2 * q))
            colors.append(shade(tone, 0.88 + 0.3 * step + 0.12 * noise.noise(p * 1.3 + off)))
            if j:
                n, k0 = (j - 1) * columns, (i + 1) % columns
                faces.append((n + i, n + k0, n + columns + k0, n + columns + i))
    m.mesh('rock@far', verts, faces, [tuple(max(0.0, v) for v in c) for c in colors])
    return m
