"""The valley of Cao Phạ: stilt houses of the Thái, plank houses of the H'Mông, bamboo and bananas."""
from mediterranean import sides
from wild import *

WOOD, DARK, PALM, TIN = 0xa8845c, 0x6b4f38, 0xa98d60, 0x8f9ba6


def ribbed(m, x0, x1, y0, y1, z0, z1, color, key='metal:tin', fold=0.034):
    """A slope of corrugated sheet that climbs from (y0, z0) to (y1, z1)."""
    n = max(8, int((x1 - x0) / 0.14))
    flat, faces, tones = [], [], []
    for i in range(n + 1):
        x, up = x0 + (x1 - x0) * i / n, fold * (i % 2)
        flat += [(x, y0, z0 + up), (x, y1, z1 + up)]
        tone = shade(as_color(color), 0.9 + 0.2 * m.random.random())
        tones += [tone, tone]
        if i:
            q = (2 * i - 2, 2 * i, 2 * i + 1, 2 * i - 1)
            faces.append(q if y1 > y0 else q[::-1])
    m.mesh(key, flat, faces, tones)


def stilt():
    """A Thái house: the rooms stand on posts, with a gallery and a stair in front."""
    m = Model('stilt', seed=4)
    m.cuts = [('z', [0.5, 1.6, 3]), ('x', [-4, 0, 4])]
    floor, top = 2.15, 4.35
    for x in (-5, -2.5, 0, 2.5, 5):
        for y in (-3.9, -2.4, 0.4, 3):
            m.box('paintedWood', (x - 0.13, y - 0.13, -1.2), (x + 0.13, y + 0.13, floor if y > -3 else top - 0.3), DARK, skip='t')
            m.box('stone', (x - 0.22, y - 0.22, -1.2), (x + 0.22, y + 0.22, 0.12), 0xa8a196)
    m.box('paintedWood', (-5.5, -4.1, floor), (5.5, 3.3, floor + 0.14), WOOD)
    sides(m, 'paintedWood:wall', -5.2, 5.2, -2.4, 3, floor + 0.1, top, WOOD, gable=2.7,
          front=[door(2.0, floor + 0.14, 1.0, 1.85, color=DARK), window(4.4, floor + 0.75, 1.1, 0.95, frame=DARK, panes=(3, 1)), door(6.6, floor + 0.14, 1.0, 1.85, color=DARK), window(8.8, floor + 0.75, 1.1, 0.95, frame=DARK, panes=(3, 1))],
          back=[window(3, floor + 0.75, 1.0, 0.9, frame=DARK, panes=(3, 1)), window(7.4, floor + 0.75, 1.0, 0.9, frame=DARK, panes=(3, 1))])
    # The roof of palm leaves reaches far over the gallery.
    m.gable_roof('lime@far:palm', -5.2, 5.2, -4.1, 3.4, top - 0.45, 3.1, PALM, eave=0.5, verge=0.65, thick=0.22, under=0x7a623f)
    m.tube('lime@far:palm', [(-5.95, -0.35, 6.98), (5.95, -0.35, 6.98)], 0.17, shade(rgb(PALM), 0.8), sides=8)
    for h in (0.4, 0.85):  # the railing of the gallery
        m.beam('paintedWood@yard', (-5.3, -4.0, floor + h), (1.6, -4.0, floor + h), 0.07, 0.07, DARK)
        m.beam('paintedWood@yard', (3.4, -4.0, floor + h), (5.3, -4.0, floor + h), 0.07, 0.07, DARK)
    for i in range(30):
        x = -5.2 + i * 0.36
        if not 1.5 < x < 3.4:
            m.box('paintedWood@near', (x - 0.025, -4.03, floor + 0.14), (x + 0.025, -3.97, floor + 0.85), DARK, skip='td')
    for i in range(9):
        m.box('paintedWood', (1.8, -6.1 + i * 0.24, 0.12 + i * 0.24), (3.2, -5.8 + i * 0.24, 0.18 + i * 0.24), WOOD)
    for x in (1.8, 3.2):
        m.beam('paintedWood', (x, -6.2, -0.1), (x, -4.0, floor + 0.1), 0.08, 0.2, DARK)
    # Firewood and jars under the floor.
    for i in range(34):
        m.tube('paintedWood@yard', [(-4.4 + (i % 9) * 0.25 + 0.12 * (i // 9 % 2), 0.6, 0.12 + (i // 9) * 0.21), (-4.4 + (i % 9) * 0.25 + 0.12 * (i // 9 % 2), 1.9, 0.12 + (i // 9) * 0.21)], 0.1, shade(rgb(0xa3835c), m.random.uniform(0.7, 1.1)), sides=6)
    for x in (1.4, 2.1, 2.9):
        with m.at(x, 1.4, 0):
            m.lathe('metal@yard', [(0.2, 0), (0.34, 0.3), (0.3, 0.62), (0.16, 0.75), (0.2, 0.82)], 0x6b4330, sides=10)
    return m


def hmong():
    """An H'Mông house of upright planks, close to the ground, under a cement roof."""
    m = Model('hmong', seed=8)
    m.cuts = [('z', [0.4, 1.3]), ('x', [-3, 0, 3])]
    top, rise = 2.35, 1.75
    sides(m, 'paintedWood:wall', -5, 5, -2.8, 2.8, -0.9, top, WOOD, gable=rise,
          front=[door(5, 0.05, 1.5, 1.95, color=DARK, planks=4), door(1.9, 0.05, 0.9, 1.85, color=DARK), window(8.2, 0.85, 0.9, 0.8, frame=DARK, panes=(3, 1))], back=[window(5, 0.9, 0.8, 0.7, frame=DARK, panes=(3, 1))])
    m.box('rubble', (-5.4, -3.6, -1.2), (5.4, 3.2, 0.05), 0xb5a68f, skip='d')
    slope = rise / 2.8
    ribbed(m, -5.6, 5.6, -3.8, 0, top + 0.1 - slope, top + 0.1 + rise, TIN, 'slate:roof')
    ribbed(m, -5.6, 5.6, 3.6, 0, top + 0.1 - slope * 0.8, top + 0.1 + rise, TIN, 'slate:roof')
    for x in (-4.8, -1.6, 1.6, 4.8):
        m.box('paintedWood', (x - 0.08, -3.45, 0), (x + 0.08, -3.29, top - 0.35), DARK)
    for k in range(5):  # maize dries under the eave
        for i in range(9):
            x = -4.4 + k * 0.5
            m.box('metal@near', (x, -3.0, top - 0.45 - i * 0.1), (x + 0.16, -2.88, top - 0.37 - i * 0.1), shade(rgb(0xe0a52e), m.random.uniform(0.8, 1.1)))
    return m


def shop():
    """A roadside stall with fruit, drinks and an awning of blue sheet."""
    m = Model('shop', seed=5)
    m.cuts = [('z', [0.4, 1.3])]
    sides(m, 'lime:wall', -3.2, 3.2, -1.6, 2.6, -0.8, 2.8, 0xe8d9a8, front=[hole(3.2, 0.05, 4.6, 2.3, reveal=0.15, jamb='lime')], back=[window(3.2, 1.2, 0.9, 0.8)])
    m.box('lime', (-3.1, 1.9, 0), (3.1, 2.4, 2.7), 0x6d6048, skip='bd')
    m.box('paving', (-3.2, -4.0, -0.8), (3.2, 2.4, 0.04), 0xb9b1a2, skip='d')
    ribbed(m, -3.6, 3.6, -1.7, 2.9, 3.35, 2.75, 0x4d7f9e)
    ribbed(m, -3.5, 3.5, -4.0, -1.6, 2.25, 2.85, 0x4d7f9e)
    for x in (-3.3, 0, 3.3):
        m.tube('metal', [(x, -3.85, 0), (x, -3.85, 2.25)], 0.035, 0x9aa0a2, sides=6)
    for row in range(3):  # crates on a stepped shelf
        for i in range(7):
            x, y, z = -2.0 + i * 0.6, 0.7 + row * 0.42, 0.5 + row * 0.42
            m.box('paintedWood@yard', (x, y, z), (x + 0.52, y + 0.38, z + 0.14), WOOD, skip='d')
            tone = m.random.choice([0xe08a1e, 0xd8b52c, 0xb63a2c, 0x7f9c34, 0xd9622a])
            for k in range(6):
                with m.at(x + 0.1 + (k % 3) * 0.16, y + 0.12 + (k // 3) * 0.16, z + 0.15):
                    m.lathe('metal@near', [(0, -0.05), (0.075, 0.02), (0, 0.09)], tone, sides=6)
    for x in (-2.2, -0.9, 1.3):  # red plastic stools
        m.box('metal@yard', (x - 0.16, -3.2, 0.04), (x + 0.16, -2.88, 0.44), 0xc23a2e, skip='d')
    m.box('metal@yard', (-0.7, -3.3, 0.55), (0.6, -2.7, 0.6), 0x3a6ea8)
    m.box('metal@yard', (-0.1, -3.05, 0.04), (0.0, -2.95, 0.55), 0x3a6ea8)
    return m


def wheel():
    """A bamboo wheel that lifts water from the stream to the fields."""
    m = Model('wheel', seed=3, ground=False)
    r, n, tone = 2.9, 20, 0xb59a63
    hub = 2.4
    for y in (-0.32, 0.32):
        rim = [(math.cos(i / 40 * math.tau) * r, y, hub + math.sin(i / 40 * math.tau) * r) for i in range(41)]
        m.tube('paintedWood', rim, 0.045, tone, sides=5, caps=False)
        inner = [(math.cos(i / 30 * math.tau) * r * 0.62, y, hub + math.sin(i / 30 * math.tau) * r * 0.62) for i in range(31)]
        m.tube('paintedWood', inner, 0.035, tone, sides=5, caps=False)
    for i in range(n):
        a = i / n * math.tau
        c, s = math.cos(a), math.sin(a)
        for y in (-0.32, 0.32):
            m.beam('paintedWood', (c * 0.15, y * 0.4, hub + s * 0.15), (c * r, y, hub + s * r), 0.05, 0.05, shade(rgb(tone), m.random.uniform(0.75, 1.1)))
        m.mesh('paintedWood', [(c * r * 0.86, -0.45, hub + s * r * 0.86), (c * r * 0.86, 0.45, hub + s * r * 0.86), (c * r * 1.04, 0.45, hub + s * r * 1.04), (c * r * 1.04, -0.45, hub + s * r * 1.04)], [(0, 1, 2, 3)], shade(rgb(tone), 0.85))
        with m.frame(Matrix.Translation((c * r, 0.5, hub + s * r)) @ Matrix.Rotation(-a - 0.5, 4, 'Y')):
            m.tube('paintedWood@yard', [(0, 0, -0.24), (0, 0.1, 0.24)], 0.06, 0x9c8a4c, sides=6)
    m.tube('paintedWood', [(0, -0.9, hub), (0, 0.9, hub)], 0.09, DARK, sides=8)
    for y in (-0.8, 0.8):
        for x in (-1.1, 1.1):
            m.beam('paintedWood', (x, y, -1.6), (0, y, hub + 0.15), 0.12, 0.12, DARK)
    return m


def hut():
    """A thatched watch hut among the terraces."""
    m = Model('hut', seed=2)
    for x in (-1.3, 1.3):
        for y in (-1.0, 1.0):
            m.tube('paintedWood', [(x, y, -1.0), (x, y, 2.1)], 0.06, DARK, sides=6)
    m.box('paintedWood', (-1.5, -1.2, 0.7), (1.5, 1.2, 0.8), WOOD)
    m.gable_roof('lime:palm', -1.4, 1.4, -1.1, 1.1, 2.05, 1.0, PALM, eave=0.4, verge=0.35, thick=0.16, under=0x7a623f)
    m.box('paintedWood', (-1.4, 0.98, 0.8), (1.4, 1.04, 1.35), WOOD)
    return m


def parapet():
    """One side of the concrete bridge: kerb, posts and rails, in red and white."""
    m = Model('parapet', seed=6, ground=False)
    m.box('lime', (-7, -0.35, -3.4), (7, 0.3, 0.16), 0xb9b4a8, skip='d')
    for i in range(8):
        x = -6.8 + i * 1.94
        m.box('lime', (x - 0.12, -0.12, 0.16), (x + 0.12, 0.12, 1.05), 0xe9e6dc, skip='d')
        m.box('lime', (x - 0.125, -0.125, 0.75), (x + 0.125, 0.125, 0.95), 0xb23a30, skip='td')
    for z in (0.5, 0.88):
        m.tube('metal', [(-6.8, 0, z), (6.8, 0, z)], 0.045, 0xd9d6cc, sides=6)
    m.box('metal@near', (-3, -0.37, -2.3), (3, -0.34, -0.7), 0x1a1712, skip='b')
    return m


def post():
    """A white guard post with a red head."""
    m = Model('post', seed=7)
    m.box('lime', (-0.09, -0.09, -0.4), (0.09, 0.09, 0.62), 0xeeebe2, skip='d')
    m.box('lime', (-0.092, -0.092, 0.62), (0.092, 0.092, 0.82), 0xb8322a, skip='d')
    return m


def bamboo(name, seed, culms, height):
    m = Model(name, seed=seed, ao=0.6, reach=1.4, crease=180)
    rng = m.random
    for n in range(culms):
        a, r = rng.random() * math.tau, 0.75 * math.sqrt(rng.random())
        base, out = Vector((math.cos(a) * r, math.sin(a) * r, -0.3)), Vector((math.cos(a), math.sin(a), 0))
        tall, arc = height * rng.uniform(0.7, 1.1), rng.uniform(0.1, 0.42)
        at = lambda t: base + UP * tall * (t - 0.16 * t ** 4 * arc / 0.3) + out * tall * arc * t ** 2.6
        tone = shade(rgb(rng.choice([0x7f9a3c, 0x94a248, 0x6c8a36])), rng.uniform(0.8, 1.05))
        m.tube('leaf', [at(k / 7) for k in range(8)], [0.055 * (1 - 0.8 * k / 7) for k in range(8)], tone, sides=4, caps=False)
        for i in range(30):
            t = 0.28 + 0.72 * (i + rng.random()) / 30
            p = at(t)
            b = rng.random() * math.tau
            q = p + Vector((math.cos(b), math.sin(b), 0.25)) * rng.uniform(0.2, 0.85)
            for k in range(3):
                c = b + rng.uniform(-0.9, 0.9)
                leaf(m, q, (math.cos(c), math.sin(c), rng.uniform(-0.75, 0.15)), rng.uniform(0.5, 0.8), 0.15, shade(rgb(rng.choice([0x7a9c3a, 0x8fae48, 0x668a32, 0xa3b450])), rng.uniform(0.75, 1.1)))
    return m


def banana():
    m = Model('banana', seed=11, ao=0.6, reach=1.4, crease=70)
    rng = m.random
    for x, y, tall in ((0, 0, 2.3), (0.9, 0.35, 1.6), (-0.55, 0.75, 1.9)):
        top = Vector((x + 0.1, y, tall))
        m.tube('leaf', [(x, y, -0.3), (x, y, tall * 0.6), top], [0.15, 0.12, 0.07], [0x9c9a58, 0x93a04c, 0x86a044], sides=8)
        for i in range(8):
            a, lift = i / 8 * math.tau + rng.uniform(-0.25, 0.25), rng.uniform(0.5, 1.3)
            out, side = Vector((math.cos(a), math.sin(a), 0)), Vector((-math.sin(a), math.cos(a), 0))
            long_, wide = rng.uniform(1.5, 2.1) * tall / 2.2, 0.3
            verts, faces, tones = [], [], []
            for j in range(8):
                t = j / 7
                rib = top + out * long_ * (0.12 + 0.88 * t) * (1 - 0.12 * t) + UP * long_ * (lift * 0.6 * t - 0.95 * t * t)
                w = wide * math.sin(math.pi * min(1, 0.06 + t * 0.94)) ** 0.55
                # The wind tears the blade between its veins.
                for s in (-1, 0, 1):
                    verts.append(rib + side * s * w * rng.uniform(0.85, 1.05) - UP * abs(s) * w * (0.25 + 0.5 * rng.random()))
                    tones.append(shade(rgb(0xb2c25c if s == 0 else 0x6f9a35), rng.uniform(0.85, 1.12) * (0.8 + 0.2 * t)))
                if j:
                    k = j * 3
                    faces += [(k - 3, k - 2, k + 1, k), (k - 2, k - 1, k + 2, k + 1)]
            m.mesh('leaf', verts, faces, tones, uvs=[(0, 0)] * len(verts))
    return m


def sheaf():
    """Cut rice, stood up to dry."""
    m = Model('sheaf', seed=9, ao=0.6, reach=0.6, crease=180)
    rng = m.random
    for i in range(120):
        a, r = rng.random() * math.tau, rng.uniform(0.0, 0.3)
        leaf(m, (math.cos(a) * 0.36 * r / 0.3, math.sin(a) * 0.36 * r / 0.3, 0), (math.cos(a) * -0.25 + rng.gauss(0, 0.12), math.sin(a) * -0.25 + rng.gauss(0, 0.12), 1), rng.uniform(0.8, 1.1), 0.09, shade(rgb(rng.choice([0xd8b45a, 0xc9a048, 0xe2c472])), rng.uniform(0.8, 1.1)))
    return m


MODELS = [stilt, hmong, shop, wheel, hut, parapet, post, lambda: bamboo('bambooA', 1, 15, 9), lambda: bamboo('bambooB', 2, 10, 6.5), banana, sheaf]
