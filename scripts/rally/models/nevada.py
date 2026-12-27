"""The Valley of Fire: red and striped sandstone, a stone cabin and desert plants."""
from mediterranean import sides
from wild import *

RED = [0xc96a48, 0xe08058, 0xd4744e, 0xeb9068, 0xda7a54, 0xf2a27c, 0xe0845c]
STRIPED = [0xd4744e, 0xf0b48c, 0xdc8058, 0xffd8b4, 0xe49470, 0xffe8d0, 0xe08860, 0xfff0dc, 0xf0bc98, 0xffe0c4]
PALE = [0xf0c4a4, 0xffe6cc, 0xf8d2b4, 0xfff4e2, 0xffe2c6, 0xfff8ea]


def arch():
    """A window that the wind has worn through a fin of sandstone."""
    m = Model('arch', seed=9, ao=0.7, reach=3, crease=58)
    off, n, ring = Vector((3, 8, 1)), 40, 16
    verts, faces, colors = [], [], []
    for i in range(n + 1):
        t = i / n * math.pi
        r = 5.0 + 0.9 * math.sin(t * 2.1 + 0.6)
        mid = Vector((-math.cos(t) * r * 1.12, 0, math.sin(t) * r * 0.92 - 0.8))
        out = Vector((-math.cos(t), 0, math.sin(t)))
        thick = 1.35 + 1.5 * abs(math.cos(t)) ** 2.4
        for j in range(ring):
            a = j / ring * math.tau
            p = mid + out * math.cos(a) * thick + Vector((0, 1, 0)) * math.sin(a) * thick * 1.15
            p += (p - mid) * (noise.noise(p * 0.42 + off) * 0.55 + noise.noise(Vector((0, 0, p.z * 1.9)) + off) * 0.16)
            verts.append(p)
            f = (p.z + 1.5 + noise.noise(p * 0.3) * 1.2) / 8 * (len(RED) - 1)
            f = max(0, min(len(RED) - 1.001, f))
            colors.append(shade(mix(rgb(RED[int(f)]), rgb(RED[int(f) + 1]), f - int(f)), 0.9 + 0.35 * noise.noise(p * 0.9 + off)))
            if i:
                k, b = i * ring + j, i * ring + (j + 1) % ring
                faces.append((k, b, b - ring, k - ring))
    m.mesh('rock@far', verts, faces, colors)
    return m


def cabin():
    """The travellers' cabins that the CCC built of sandstone blocks in the 1930s."""
    m = Model('cabin', seed=6)
    m.cuts = [('z', [0.4, 1.4]), ('x', [-4, 0, 4])]
    wall, wood = 0xd98a62, 0x5a3a28
    sash_ = lambda u: window(u, 0.95, 0.9, 1.0, frame=wood, panes=(2, 2), trim=0xb8694a, sill=0xb8694a)
    sides(m, 'rubble:wall', -7.5, 7.5, -2.6, 2.6, -1.2, 2.9, wall,
          front=[door(2.2, 0, 1.0, 2.1, color=wood), sash_(4.1), door(7.2, 0, 1.0, 2.1, color=wood), sash_(9.1), door(12.2, 0, 1.0, 2.1, color=wood), sash_(13.9)],
          back=[sash_(3), sash_(8), sash_(12)], left=[sash_(2.6)], right=[sash_(2.6)])
    # A flat roof of poles behind a low parapet.
    m.box('paving', (-7.3, -2.4, 2.55), (7.3, 2.4, 2.62), 0xc79a78, skip='d')
    for i in range(16):
        m.tube('boards@yard', [(-7 + i * 0.93, -3.0, 2.42), (-7 + i * 0.93, -2.5, 2.42)], 0.085, 0x7a5a42, sides=6)
    for x in (-5, 0, 5):
        chimney(m, x, 1.6, 2.6, 1.3, w=0.9, d=0.8, key='rubble:wall', color=wall)
    return m


def shelter():
    """A picnic shade: a slatted roof on stone piers, with its table."""
    m = Model('shelter', seed=2)
    for x in (-2.7, 2.7):
        for y in (-1.8, 1.8):
            m.box('rubble', (x - 0.35, y - 0.35, -0.8), (x + 0.35, y + 0.35, 2.3), 0xd98a62, bevel=0.04)
    for y in (-1.8, 1.8):
        m.beam('boards', (-3.5, y, 2.42), (3.5, y, 2.42), 0.2, 0.24, 0x7a5238)
    for i in range(18):
        m.box('boards', (-3.5 + i * 0.4, -2.5, 2.55), (-3.27 + i * 0.4, 2.5, 2.64), 0x8a6044)
    m.box('boards', (-1.2, -0.42, 0.72), (1.2, 0.42, 0.79), 0x9a7050)
    for y in (-0.85, 0.85):
        m.box('boards', (-1.2, y - 0.15, 0.42), (1.2, y + 0.15, 0.48), 0x9a7050)
    for x in (-0.8, 0.8):
        m.box('metal', (x - 0.05, -0.9, -0.2), (x + 0.05, 0.9, 0.42), 0x4a3a30)
        m.box('metal', (x - 0.05, -0.05, 0.42), (x + 0.05, 0.05, 0.72), 0x4a3a30)
    return m


def creosote():
    return shrub('creosote', 4, [(0, 0, 0.25, 0.8, 0.9), (0.5, 0.3, 0.15, 0.6, 0.8), (-0.5, -0.2, 0.2, 0.6, 0.85)], 330, 0.16,
                 [0x6a7038, 0x7c8044, 0x5a6230], [0xe0bd3a], 0.06, up=0.9)


def brittlebush():
    return shrub('brittlebush', 5, [(0, 0, 0, 0.5, 0.5), (0.3, 0.1, 0, 0.35, 0.4)], 260, 0.15, [0xa9ab90, 0xb9ba9f, 0x989c80], [0xf0c229, 0xf5cf3c], 0.3)


def yucca():
    """Mojave yucca: a shaggy trunk or two under rosettes of stiff blades."""
    m = Model('yucca', seed=7, ao=0.7, reach=1.0, crease=180)
    rng = m.random
    for x, y, height, lean in ((0, 0, 1.7, 0.12), (0.4, 0.25, 0.85, -0.2), (-0.35, 0.2, 0.45, 0.3)):
        top = Vector((x + lean, y, height))
        m.tube('leaf', [(x, y, -0.2), (x + lean * 0.4, y, height * 0.5), top], [0.13, 0.15, 0.14], 0x7d6446, sides=7)
        for i in range(60):  # last years' blades hang down
            t = rng.random()
            a = rng.random() * math.tau
            leaf(m, (x + lean * t, y, height * t), (math.cos(a) * 0.5, math.sin(a) * 0.5, -1), 0.42, 0.05, shade(rgb(0xa58a62), rng.uniform(0.7, 1.1)))
        for i in range(95):
            a, up = rng.random() * math.tau, rng.uniform(-0.15, 1.6)
            leaf(m, top, (math.cos(a), math.sin(a), up), rng.uniform(0.62, 0.85), 0.055, shade(rgb(rng.choice([0x7d8a4a, 0x8c9654, 0x6d7c40])), rng.uniform(0.8, 1.15)))
    return m


def cactus():
    """A cluster of beavertail and barrel cactus."""
    m = Model('cactus', seed=12, ao=0.7, reach=0.6, crease=60)
    rng = m.random
    for x, y, r, h in ((0, 0, 0.24, 0.75), (0.45, 0.15, 0.2, 0.5)):
        with m.at(x, y, 0, tilt=0.12):
            verts, faces, tone = [], [], []
            for j in range(9):
                t = j / 8
                for i in range(26):
                    a, k = i / 26 * math.tau, 1 if i % 2 else 0.84
                    q = r * math.sqrt(max(0, 1 - max(0, (t - 0.35) / 0.65) ** 2.4)) * k
                    verts.append((math.cos(a) * q, math.sin(a) * q, t * h))
                    tone.append(rgb(0xc2664a) if i % 2 else rgb(0x5c6b3c))
                    if j:
                        n = (j - 1) * 26
                        faces.append((n + i, n + (i + 1) % 26, n + 26 + (i + 1) % 26, n + 26 + i))
            m.mesh('leaf', verts, faces, tone)
    for i in range(16):
        a = rng.random() * math.tau
        x, y, z = -0.5 + rng.uniform(-0.3, 0.3), rng.uniform(-0.3, 0.3), rng.uniform(0.05, 0.4)
        side, ring = Vector((math.cos(a), math.sin(a), 0)), []
        for k in range(8):
            b = k / 8 * math.tau
            ring.append(Vector((x, y, z)) + side * math.cos(b) * 0.1 + UP * math.sin(b) * 0.14)
        m.poly('leaf', ring, shade(rgb(rng.choice([0x8b9a72, 0x7a8a66])), rng.uniform(0.8, 1.1)))
    return m


def hoodoo():
    """A block of harder stone balanced on its waist."""
    return boulder('hoodoo', 23, (2.0, 1.7), 6.4, RED, fissures=0.06, ledge=0.24, columns=26, rows=26, power=2.2)


MODELS = [
    lambda: boulder('domeA', 1, (9, 6.5), 9.5, RED, fissures=0.2), lambda: boulder('domeB', 14, (12, 7.5), 7.5, RED, fissures=0.26, power=3.2),
    lambda: boulder('fin', 5, (11, 3.6), 12, RED, fissures=0.22, lean=0.14, ledge=0.14, power=3.4), lambda: boulder('stripedA', 8, (10, 7.5), 7, STRIPED, fissures=0.12, ledge=0.07),
    lambda: boulder('stripedB', 17, (8, 5), 5, STRIPED, fissures=0.1, lean=0.2, ledge=0.07), lambda: boulder('whiteDome', 21, (13, 10), 12, PALE, fissures=0.14, ledge=0.07),
    lambda: boulder('cobble', 30, (1.6, 1.2), 1.2, RED[:4], fissures=0.08, columns=16, rows=9, foot=0.4), hoodoo, arch, cabin, shelter, creosote, brittlebush, yucca, cactus,
]
