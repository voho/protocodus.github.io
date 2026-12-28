"""Small working craft seen across the sound and beyond the Breton cliffs."""
from kit import Model, Vector, math, rgb, shade

WHITE, BLACK, SPRUCE = 0xfff6dc, 0x233640, 0xa97749
PLAIN = 'metal@far'


def hull(m, length, beam, freeboard):
    """Flared bow, sweeping gunwale and a small square stern."""
    prev = None
    for t, w in [(-1, 0.02), (-0.84, 0.47), (-0.52, 0.83), (-0.22, 0.99), (0.32, 1), (0.77, 0.82), (1, 0.57)]:
        x, y = w * beam, t * length
        z = freeboard * (1 + t ** 4 * (0.6 if t < 0 else 0.14))
        rib = [(-x, y, z), (-x, y, z - 0.16), (-0.92 * x, y * 0.98, 0.28), (-0.62 * x, y * 0.92, -0.75),
               (0.62 * x, y * 0.92, -0.75), (0.92 * x, y * 0.98, 0.28), (x, y, z - 0.16), (x, y, z)]
        if prev is None:
            m.poly(PLAIN, rib, BLACK)
        else:
            for i, colour in enumerate((WHITE, 0xffffff, BLACK, BLACK, BLACK, 0xffffff, WHITE, 0x947b63)):
                j = (i + 1) % len(rib)
                m.poly(PLAIN + (':hull' if i in (1, 5) else ''), [prev[i], rib[i], rib[j], prev[j]], colour)
        prev = rib
    m.poly(PLAIN + ':hull', rib[::-1], 0xffffff)


def cutter():
    """Gaff main, staysail and jib. A breeze bows the cloth between the spars."""
    m = Model('cutter', seed=9, ground=False, ao=0.56)
    hull(m, 6.4, 2.0, 1.15)
    for a, b, r in [((0, -1.6, 1), (0, -1.5, 15.4), 0.14), ((0, -3.2, 1.26), (0, -9.0, 2.18), 0.11),
                    ((0, -1.6, 2.1), (2.1, 6.1, 2.4), 0.095), ((0, -1.6, 10.1), (1.3, 3.2, 13.8), 0.105)]:
        m.tube(PLAIN, [a, b], [r, r * 0.72], SPRUCE, sides=6)
    for x, y, z in [(-1.75, 0, 1.1), (1.75, 0, 1.1), (0, -9, 2.18), (0, 6, 1.26)]:
        m.tube(PLAIN, [(x, y, z), (0, -1.5, 14.8)], 0.026, BLACK, sides=4)

    def cloth(a, b, c, d, colour):
        previous = None
        for i in range(7):
            t = i / 6
            low, high = Vector(a).lerp(Vector(b), t), Vector(d).lerp(Vector(c), t)
            bend = Vector((0.7 * math.sin(math.pi * t), 0, 0))
            seam = [low + 0.1 * bend, (low + high) / 2 + bend, high + 0.07 * bend]
            if previous:
                for j in (0, 1):
                    m.poly(PLAIN + ':canvas', [previous[j], seam[j], seam[j + 1], previous[j + 1]], shade(rgb(colour), 0.95 + 0.04 * (i % 2)))
            previous = seam

    cloth((0, -1.46, 2.2), (2.02, 5.85, 2.47), (1.27, 3.1, 13.6), (0, -1.48, 10), 0xfff2d2)
    cloth((0, -5.75, 2.1), (0.66, -1.05, 2.52), (0, -1.61, 10.8), (0, -1.65, 10.76), 0xffe6c2)
    cloth((0, -8.65, 2.4), (0.8, -4.25, 3.04), (0.0, -1.76, 14.1), (0, -1.79, 14.0), WHITE)
    return m


def trawler():
    """Dingle harbour inshore boat, wheelhouse forward and gallows aft."""
    m = Model('trawler', seed=7, ground=False, ao=0.6)
    hull(m, 7.65, 2.65, 1.75)
    m.box(PLAIN, (-1.84, -3.7, 1.65), (1.84, 0.72, 4.9), WHITE)
    m.box(PLAIN, (-2, -3.9, 4.83), (2, 0.91, 5.1), WHITE)
    m.box(PLAIN, (-1.35, -0.2, 4.95), (-0.5, 0.63, 6.02), BLACK)
    for i in range(4):
        x = i * 0.86 - 1.65
        m.box(PLAIN, (x, -3.75, 3.6), (x + 0.73, -3.69, 4.62), 0x354956)
    for s in (-1, 1):
        for i in range(3):
            y = -3.5 + 1.3 * i
            m.box(PLAIN, (1.85 * s - 0.04, y, 3.6), (1.85 * s + 0.04, y + 1.14, 4.62), 0x354956)
        m.tube(PLAIN, [(s * 1.7, 5.6, 1.7), (s * 1.3, 6.5, 5.8), (0, 6.5, 5.8)], 0.135, 0xc36a31, sides=5)
        m.tube(PLAIN, [(0, 0.92, 8.73), (s * 1.3, 6.5, 5.8)], 0.036, BLACK, sides=4)
    m.tube(PLAIN, [(0, 0.92, 1.68), (0, 0.92, 10.1)], [0.17, 0.103], WHITE, sides=6)
    m.tube(PLAIN, [(-1.75, 0.92, 8.7), (1.75, 0.92, 8.7)], 0.094, WHITE, sides=5)
    m.tube(PLAIN, [(0, 0.92, 5.6), (0.8, 5.8, 7.65)], 0.11, 0xc36a31, sides=5)
    return m


def wall():
    """A low-cost, centred core for a 3 m dry stone wall, also visible far away."""
    m = Model('dryWallFar', seed=75, reach=0.8, crease=24)
    old = None
    for x, h in ((-1.52, 1.07), (-0.94, 1.1), (-0.33, 1.04), (0.18, 1.13), (0.85, 1.06), (1.52, 1.07)):
        edge = [(x, -0.215, -0.52), (x, -0.17, h), (x, 0.17, h), (x, 0.215, -0.52)]
        if old is None:
            m.poly('stone', edge, 0xada497)
        else:
            for j in range(3):
                colour = 0xc3b9a9 if j == 1 else 0xb6aea1
                m.poly('stone', [old[j], edge[j], edge[j + 1], old[j + 1]], shade(rgb(colour), m.random.uniform(0.9, 1.04)))
        old = edge
    m.poly('stone', old[::-1], 0xada497)
    return m


def hedge(furze=False):
    """Three tangled crowns, pruned by salt wind, with loose sprays beyond the outline."""
    m = Model('hedge', seed=13 if furze else 44, ground=True, ao=0.55, reach=0.65, crease=110)
    rng = m.random
    for x, y, r, h in ((-1.03, -0.14, 0.79, 0.71), (0, 0.04, 0.96, 1.02), (1.09, 0.17, 0.81, 0.88)):
        verts, faces, tones = [], [], []
        for j, (z, width) in enumerate(((-0.49, 0.58), (0.22, 1), (0.72, 0.95), (1.15, 0.65), (1.34, 0.12))):
            for i in range(8):
                a, k = (i + rng.uniform(-0.21, 0.21)) * math.tau / 8, rng.uniform(0.83, 1.12)
                verts.append((x + math.cos(a) * r * k * width, y + math.sin(a) * r * k * width, (z + rng.uniform(-0.18, 0.12)) * h))
                tones.append(shade(rgb(rng.choice((0x739442, 0x779042, 0x658442))), (0.24 + 0.17 * j) * rng.uniform(0.65, 1.08)))
                if not j:
                    continue
                a, b = 8 * (j - 1) + i, 8 * (j - 1) + (i + 1) % 8
                faces.append((a, b, b + 8, a + 8))
        faces.append(tuple(range(32, 40)))
        m.mesh('leaf', verts, faces, tones)
        for i in range(62):
            a = rng.uniform(0, math.tau)
            s = rng.uniform(0.17, 1.0)
            q = math.sqrt(1 - s * s)
            leaf = Vector((x + math.cos(a) * r * q, y + math.sin(a) * r * q, h * (0.39 + 0.88 * s)))
            axis = Vector((math.cos(a), math.sin(a), s))
            lateral = Vector((-math.sin(a), math.cos(a), 0)) * rng.uniform(0.08, 0.14)
            blossom = rng.random() < (0.23 if furze else 0.058)
            colour = (0xeeb51a if furze else 0xeee7d9) if blossom else rng.choice((0x58823a, 0x729342, 0x799447))
            tip = leaf + axis * rng.uniform(0.12, 0.28)
            m.mesh('leaf', [leaf - axis * 0.07, leaf + lateral, tip, leaf - lateral], [(0, 1, 2), (0, 2, 3)],
                   [shade(rgb(colour), b) for b in (0.33, 0.83, 1.0, 0.75)])
    return m
