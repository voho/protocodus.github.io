"""One length of row, 2.4 m along x, of each crop: vines on their wires,
lavender, maize, soy and sunflowers. Leaves are cut from regions/crops.webp.
world/rows.js sets the lengths end to end along the surveyed parcels.
"""
from kit import *

TILES = ['vine', 'lavender', 'strap', 'tassel', 'soy', 'sunflower', 'heart', 'plain']
HALF = 1.2


def tile(name, u, v):
    """Where (u, v) of one picture, both 0 to 1, lies in the sheet."""
    i = TILES.index(name)
    return ((i % 4 + 0.004 + 0.992 * u) / 4, (1 - i // 4 + 0.004 + 0.992 * v) / 2)


PLAIN = [tile('plain', 0.5, 0.5)]


def solid(m, make):
    """Runs `make` and gives everything that it adds the plain white tile."""
    before = len(m.part('leaf').faces)
    make()
    bm = m.part('leaf')
    uv, fixed = bm.loops.layers.uv['map'], bm.faces.layers.int['fixed']
    bm.faces.ensure_lookup_table()
    for f in bm.faces[before:]:
        f[fixed] = 1
        for loop in f.loops:
            loop[uv].uv = PLAIN[0]


def card(m, name, base, heading, length, width, roll, tone, rows=2, bend=0.0, u=(0, 1), v=(0, 1)):
    """A picture on a strip that starts at `base`, follows `heading` and bends down on the way."""
    d = Vector(heading).normalized()
    side = d.cross(UP) if abs(d.z) < 0.97 else Vector((1, 0, 0))
    side = Matrix.Rotation(roll, 3, d) @ side.normalized()
    verts, uvs, colors = [], [], []
    for j in range(rows + 1):
        t = j / rows
        for k in (0, 1):
            verts.append(Vector(base) + d * length * t + side * (k - 0.5) * width - UP * bend * length * t * t)
            uvs.append(tile(name, u[0] + (u[1] - u[0]) * k, v[0] + (v[1] - v[0]) * t))
            colors.append(shade(tone, 0.8 + 0.2 * t) if isinstance(tone, tuple) else (min(1, tone * (0.8 + 0.2 * t)),) * 3)
    m.mesh('leaf', verts, [(j * 2, j * 2 + 1, j * 2 + 3, j * 2 + 2) for j in range(rows)], colors, uvs)


def vine():
    m = Model('vine', seed=1787, ground=False, ao=0, crease=70)
    rng = m.random
    wood, steel = rgb(0x6d5a48), rgb(0x8f8f8a)

    def frame():
        for x in (-0.6, 0.6):
            m.tube('leaf', [(x, 0, -0.1), (x + rng.uniform(-0.05, 0.05), rng.uniform(-0.04, 0.04), 0.35), (x + 0.03, 0, 0.72)], [0.042, 0.028, 0.03], wood, sides=5, caps=False)
            m.tube('leaf', [(x + 0.03, 0, 0.72), (x + 0.55, 0, 0.8)], [0.024, 0.012], wood, sides=4, caps=False)
            m.tube('leaf', [(x + 0.03, 0, 0.72), (x - 0.5, 0, 0.79)], [0.024, 0.012], wood, sides=4, caps=False)
        m.box('leaf', (-1.2, -0.035, -0.3), (-1.13, 0.035, 1.95), rgb(0xa99d8c), skip='d')
        for z in (0.78, 1.2, 1.62):
            m.box('leaf', (-HALF, -0.004, z - 0.004), (HALF, 0.004, z + 0.004), steel, skip='lr')
        for i in range(7):  # bunches hang under the first leaves
            x, y, z = rng.uniform(-1.1, 1.1), rng.choice((-0.13, 0.13)) + rng.uniform(-0.03, 0.03), rng.uniform(0.62, 0.86)
            with m.at(x, y, z):
                m.lathe('leaf', [(0.012, 0.17), (0.055, 0.13), (0.045, 0.05), (0, 0)], shade(rgb(0x3b2748), rng.uniform(0.8, 1.6)), sides=5)
    solid(m, frame)
    for i in range(96):
        x = -HALF + 2.4 * (i + rng.random()) / 96
        side = rng.choice((-1, 1))
        z = rng.uniform(0.66, 1.72)
        lean = side * rng.uniform(0.2, 1.0)
        tone = rng.uniform(0.62, 1.0)
        autumn = rng.random() < 0.10
        card(m, 'vine', (x, side * rng.uniform(0, 0.12), z), (rng.gauss(0, 0.6), lean, rng.uniform(-0.25, 0.9)), rng.uniform(0.3, 0.5), rng.uniform(0.32, 0.46), rng.uniform(-1, 1),
             (tone, tone * 0.86, tone * 0.5) if autumn else tone, bend=0.35)
    for i in range(12):  # shoots that have outgrown the top wire
        x = -HALF + 0.2 * (i + rng.random())
        card(m, 'vine', (x, rng.uniform(-0.08, 0.08), 1.55), (rng.gauss(0, 0.25), rng.gauss(0, 0.25), 1), rng.uniform(0.4, 0.68), 0.3, rng.uniform(-1.5, 1.5), rng.uniform(0.85, 1.0), bend=0.12)
    return m


def lavender():
    m = Model('lavender', seed=1853, ground=False, ao=0, crease=70)
    rng = m.random
    for k in range(3):
        cx = -0.8 + 0.8 * k + rng.uniform(-0.05, 0.05)
        for i in range(24):
            a = i * 2.39996 + rng.gauss(0, 0.2)
            lean = 1.05 * math.sqrt((i + 0.5) / 24) + rng.gauss(0, 0.05)
            d = (math.cos(a) * math.sin(lean), math.sin(a) * math.sin(lean), math.cos(lean))
            size = rng.uniform(0.62, 0.76) * (1 - 0.12 * lean)
            card(m, 'lavender', (cx + d[0] * 0.03, d[1] * 0.03, -0.03), d, size, 0.5, rng.uniform(-0.5, 0.5) + (0 if i % 2 else math.pi / 2), rng.uniform(0.8, 1.0) * (1.02 - 0.12 * lean), bend=0.06)
    return m


def maize():
    m = Model('maize', seed=1492, ground=False, ao=0, crease=70)
    rng = m.random
    for k in range(9):
        x = -HALF + 2.4 * (k + 0.5) / 9 + rng.uniform(-0.05, 0.05)
        y, high = rng.uniform(-0.05, 0.05), rng.uniform(2.05, 2.35)
        lean = (rng.gauss(0, 0.03), rng.gauss(0, 0.03))
        at = lambda z: (x + lean[0] * z, y + lean[1] * z, z)
        solid(m, lambda: m.tube('leaf', [at(-0.1), at(high)], [0.016, 0.008], rgb(0x93a05e), sides=3, caps=False))
        turn = rng.random() * 6.28
        for i in range(9):
            z = 0.32 + (high - 0.55) * i / 8
            a = turn + i * math.pi + rng.gauss(0, 0.35)
            long_ = rng.uniform(0.62, 0.86) * (0.72 + 0.5 * math.sin(math.pi * (0.15 + 0.75 * i / 8)))
            dry = i == 0 or (i == 1 and rng.random() < 0.5)
            tone = rng.uniform(0.75, 1.0) * (0.66 + 0.34 * i / 8)
            card(m, 'strap', at(z), (math.cos(a), math.sin(a), 1.15 + 0.4 * i / 8), long_, 0.30, rng.uniform(-0.25, 0.25), (min(1, tone * 1.25), tone * 0.9, tone * 0.6) if dry else tone, rows=3, bend=0.95, u=(0.12, 0.88))
        card(m, 'tassel', at(high - 0.05), (rng.gauss(0, 0.1), rng.gauss(0, 0.1), 1), 0.46, 0.42, rng.random() * 3, 1.0, rows=1)
        a = turn + 1.57
        ear = Vector(at(1.05)) + Vector((math.cos(a), math.sin(a), 0)) * 0.04
        solid(m, lambda: m.tube('leaf', [ear, ear + Vector((math.cos(a) * 0.05, math.sin(a) * 0.05, 0.14)), ear + Vector((math.cos(a) * 0.09, math.sin(a) * 0.09, 0.27))], [0.02, 0.034, 0.008], [rgb(0x8fa05a), rgb(0xa9b56c), rgb(0x8a5a34)], sides=5, caps=False))
    return m


def soy():
    m = Model('soy', seed=1804, ground=False, ao=0, crease=70)
    rng = m.random
    for i in range(66):
        x = -HALF + 2.4 * (i + rng.random()) / 66
        lean = rng.gauss(0, 0.62)
        d = (rng.gauss(0, 0.35), lean, 1.0)
        z = rng.uniform(0.0, 0.42) * (1 - min(0.8, abs(lean)))
        card(m, 'soy', (x, lean * 0.08, z), d, rng.uniform(0.38, 0.5), rng.uniform(0.38, 0.5), rng.uniform(-1.4, 1.4), rng.uniform(0.68, 1.0), bend=0.3)
    return m


def sunflower(name='sunflower', seed=1888):
    m = Model(name, seed=seed, ground=False, ao=0, crease=70)
    rng = m.random
    for k in range(7):
        x = -HALF + 2.4 * (k + 0.5) / 7 + rng.uniform(-0.05, 0.05)
        y, high = rng.uniform(-.12, .12), rng.uniform(1.26, 1.81)
        green = shade(rgb(0x7f9141), rng.uniform(.72, 1.09))
        lean = Vector((rng.uniform(-.097, .08), rng.uniform(-.16, .16), 0))
        def stalk(z):
            return Vector((x, y, z)) + lean * (z / high)
        # The ripest heads bow under their own weight, while younger
        # flowers still turn upwards into the morning sun.
        ripe = rng.random()
        face = Vector((1, rng.gauss(0, .34), .18 - .97 * ripe ** 1.9)).normalized()
        neck = stalk(high) + Vector((.054, 0, .026))
        solid(m, lambda: m.tube('leaf', [stalk(-.115), stalk(high * .78), stalk(high - .08), neck, neck + face * .108],
                               [.024, .016, .014, .016, .024], green, sides=4, caps=False))
        turn = rng.random() * math.tau
        for i in range(10):
            z = .17 + (high - .35) * i / 9
            a = turn + i * 2.4 + rng.gauss(0, .18)
            size = .82 + .28 * math.sin(math.pi * i / 9)
            root = stalk(z)
            dry = i < 2 and rng.random() < .33
            tone = rng.uniform(.69, 1.) * (.65 + .35 * i / 9)
            card(m, 'heart', root, (math.cos(a), math.sin(a), rng.uniform(.15, .81)), size * rng.uniform(.34, .50),
                 size * rng.uniform(.30, .39), rng.uniform(-.6, .6), (tone * 1.53, tone * .83, tone * .47) if dry else tone, bend=.61)
        c, r = neck + face * .112, rng.uniform(.15, .202) * (.90 + .19 * ripe)
        side = face.cross(UP).normalized()
        up = side.cross(face)
        ring = [(0, 0, 0.02)] + [(math.cos(t), math.sin(t), 0) for t in (i / 6 * math.tau for i in range(6))]
        verts = [c + side * u * r * 1.1 + up * v * r * 1.1 + face * d for u, v, d in ring]
        uvs = [tile('sunflower', 0.5 + 0.5 * u, 0.5 + 0.5 * v) for u, v, _ in ring]
        m.mesh('leaf', verts, [(0, i + 1, (i + 1) % 6 + 1) for i in range(6)], (1, 1, 1), uvs)
        # The green back, a little behind.
        back = [c - face * 0.05] + [c + side * math.cos(t) * r * 0.56 + up * math.sin(t) * r * 0.56 - face * 0.012 for t in (i / 6 * math.tau for i in range(6))]
        m.mesh('leaf', back, [(0, (i + 1) % 6 + 1, i + 1) for i in range(6)], shade(green, 0.8), [PLAIN[0]] * 7)
    return m


MODELS = [vine, lavender, maize, soy, sunflower, lambda: sunflower('sunflowerB', 3187), lambda: sunflower('sunflowerC', 650)]
