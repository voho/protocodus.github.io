"""The Furka pass: Hotel Belvédère in its hairpin, Gletsch, the steam railway,
alpine huts and what stands along the road."""
from kit import *

GRANITE, PALE, ROOF = 0xcfdae6, 0xf1eee6, 0xaebccb
GREEN, RED, LARCH = 0x3f5b48, 0xb5452f, 0x7a5236


def pane(u, z, w=1.0, h=1.6, shutter=GREEN, trim=0xd2dae0, **more):
    return window(u, z, w, h, frame=0xf4f1ea, panes=(2, 3), trim=trim, trim_key='stone@near:trim', sill=trim, shutter=shutter, **more)


def letters(m, slot, w, h, key='signage'):
    """A panel from the sign atlas, whose rows are sixteen to the texture."""
    v0 = 1 - (slot + 1) / 16
    m.mesh(key, [(-w / 2, 0, 0), (w / 2, 0, 0), (w / 2, 0, h), (-w / 2, 0, h)], [(0, 1, 2, 3)], 0xffffff,
           uvs=[(0.002, v0 + 0.001), (0.998, v0 + 0.001), (0.998, v0 + 0.0615), (0.002, v0 + 0.0615)], flat=True)


def mansard(m, x0, x1, y0, y1, z, height, inset, color, bays):
    a = [(x0 - 0.35, y0 - 0.35), (x1 + 0.35, y0 - 0.35), (x1 + 0.35, y1 + 0.35), (x0 - 0.35, y1 + 0.35)]
    b = [(x0 + inset, y0 + inset), (x1 - inset, y0 + inset), (x1 - inset, y1 - inset), (x0 + inset, y1 - inset)]
    for i in range(4):
        j = (i + 1) % 4
        m.slab('slate@far:roof', [(*a[i], z), (*a[j], z), (*b[j], z + height), (*b[i], z + height)], 0.1, color)
    m.hip_roof('slate@far:roof', x0 + inset, x1 - inset, y0 + inset, y1 - inset, z + height, 1.0, color, eave=0.12, thick=0.08)
    m.box('stone@far:trim', (x0 - 0.45, y0 - 0.45, z - 0.28), (x1 + 0.45, y1 + 0.45, z), 0xd2dae0)
    slope = (inset + 0.35) / height
    for i in range(4):
        with m.along(a[i], a[(i + 1) % 4]):
            length = math.dist(a[i], a[(i + 1) % 4])
            n = bays[i % 2]
            for k in range(n):
                with m.at(length * (k + 0.5) / n, 0.5 * slope + 0.02, z + 0.45):
                    w, h = 1.15, 1.85
                    m.wall('paintedWood:trim', (-w / 2, 0), (w / 2, 0), 0, h, 0xe8e6df, [window(w / 2, 0.22, 0.72, 1.35, frame=0xf4f1ea, panes=(2, 2))], gable=[(w / 2, h + 0.35)], reveal=0.06)
                    for s in (-1, 1):
                        pts = [(s * w / 2, 0, 0), (s * w / 2, h * slope, h), (s * w / 2, 0, h)]
                        m.poly('slate:roof', pts if s > 0 else pts[::-1], color)
                        pts = [(s * (w / 2 + 0.12), -0.12, h - 0.08), (s * (w / 2 + 0.12), h * slope + 0.3, h - 0.08), (0, h * slope + 0.3, h + 0.4), (0, -0.12, h + 0.4)]
                        m.slab('slate:roof', pts if s > 0 else [pts[1], pts[0], pts[3], pts[2]], 0.06, color)


def belvedere():
    """Four granite storeys and a mansard, with a round red veranda at the bend."""
    m = Model('belvedere', seed=1882, reach=3.2)
    storey = 3.15
    m.cuts = [('z', [0.6, 1.8] + [storey * i + k for i in range(1, 4) for k in (0.0, 1.7)]), ('x', [-8, -4, 0, 4, 8]), ('y', [-3, 0, 3])]
    x0, x1, y0, y1, top = -11, 11, -6, 6, storey * 4
    long_ = [pane(u, storey * f + 0.85) for f in range(4) for u in (2.0, 5.6, 9.2, 12.8, 16.4, 20.0) if f or u not in (9.2, 12.8)]
    long_ += [door(9.2, 0, 1.4, 2.6, color=0x4b3a2c, trim=0xd2dae0, trim_key='stone:trim', arch=0.3, glass=1.0), door(12.8, 0, 1.4, 2.6, color=0x4b3a2c, trim=0xd2dae0, trim_key='stone:trim', arch=0.3, glass=1.0)]
    end = [pane(u, storey * f + 0.85) for f in range(4) for u in (2.2, 6.0, 9.8)]
    key = 'stone@far:wall'
    m.wall(key, (x0, y0), (x1, y0), -4, top, GRANITE, long_)
    m.wall(key, (x1, y0), (x1, y1), -4, top, GRANITE, [o for o in end if o['z'] > 3])
    m.wall(key, (x1, y1), (x0, y1), -4, top, GRANITE, [pane(u, storey * f + 0.85) for f in range(4) for u in (2.0, 5.6, 9.2, 12.8, 16.4, 20.0)])
    m.wall(key, (x0, y1), (x0, y0), -4, top, GRANITE, end)
    for x in (x0, x1):
        for y in (y0, y1):
            for i in range(26):
                s, t = (0.5, 0.8) if i % 2 else (0.8, 0.5)
                a, b = x - math.copysign(s, x), y - math.copysign(t, y)
                m.box('stone@yard:trim', (min(a, x) - 0.04 * (x < 0), min(b, y) - 0.04 * (y < 0), i * 0.485), (max(a, x) + 0.04 * (x > 0), max(b, y) + 0.04 * (y > 0), i * 0.485 + 0.46), 0xc9d2da, skip='td')
    for f in (1, 3):
        for ax, bx, ay, by in ((x0 - 0.08, x1 + 0.08, y0 - 0.08, y0), (x0 - 0.08, x1 + 0.08, y1, y1 + 0.08), (x0 - 0.08, x0, y0, y1), (x1, x1 + 0.08, y0, y1)):
            m.box('stone:trim', (ax, ay, storey * f + 0.05), (bx, by, storey * f + 0.27), 0xc9d2da)
    mansard(m, x0, x1, y0, y1, top, 3.3, 1.5, ROOF, (6, 3))
    # The veranda bulges out towards the valley.
    with m.at(x1, 0, 0):
        r, n, high = 5.3, 14, 3.3
        pts = [(r * math.sin(i / n * math.pi), -r * math.cos(i / n * math.pi)) for i in range(n + 1)]
        for i in range(n):
            a, b = pts[i], pts[i + 1]
            length = math.dist(a, b)
            m.wall('paintedWood@far:veranda', a, b, -4, high, RED, [window(length / 2, 0.95, length - 0.24, 1.75, frame=0xf4f1ea, panes=(2, 3))], reveal=0.1)
            with m.along(a, b):
                m.box('paintedWood:veranda', (0.1, -0.05, 0.12), (length - 0.1, 0, 0.82), shade(rgb(RED), 0.82), skip='b')
                m.box('paintedWood:trim', (0, -0.12, high - 0.02), (length, 0.2, high + 0.2), 0xf0ede4)
                for h in (0.5, 1.05):
                    m.beam('metal@near', (0, 0, high + h), (length, 0, high + h), 0.04, 0.04, 0xf0ede4)
                m.beam('metal@near', (0, 0, high + 0.1), (0, 0, high + 1.05), 0.05, 0.05, 0xf0ede4, up=Vector((0, 1, 0)))
        m.poly('paving', [(x, y, high + 0.12) for x, y in pts], 0xe2ddd2)
    # The name stands above the third storey on both long sides, and at the end.
    for turn, y in ((0, y0), (math.pi, -y1)):
        with m.at(0, 0, 0, turn=turn):
            with m.at(0, y - 0.1, storey * 3 - 0.42):
                letters(m, 0, 9.4, 1.18, 'signage@far')
    with m.at(x1 + 0.1, 0, storey * 3 - 0.42, turn=math.pi / 2):
        letters(m, 1, 6.4, 0.8, 'signage@far')
    for x in (-6.5, 1.5, 7.0):
        m.box('stone:trim', (x - 0.5, -0.5, top + 3.6), (x + 0.5, 0.5, top + 5.6), 0xc9d2da)
        m.box('stone:trim', (x - 0.6, -0.6, top + 5.45), (x + 0.6, 0.6, top + 5.65), 0xc8c5bd)
    m.tube('metal@yard', [(9.4, 0, top + 4.0), (9.4, 0, top + 9.2)], [0.06, 0.03], 0xf0f0ee, sides=6)
    m.mesh('metal@yard:flag', [(9.4, 0, top + 7.4), (10.3, 0.12, top + 7.3), (11.2, 0.02, top + 7.36), (11.2, 0.02, top + 9.0), (10.3, 0.12, top + 8.94), (9.4, 0, top + 9.0)], [(0, 1, 4, 5), (1, 2, 3, 4)], 0xc8202a)
    m.box('metal@yard', (9.98, 0.02, top + 8.02), (10.72, 0.2, top + 8.32), 0xf6f6f4)
    m.box('metal@yard', (10.2, 0.02, top + 7.8), (10.5, 0.2, top + 8.54), 0xf6f6f4)
    return m


def grand():
    """Hotel Glacier du Rhône at Gletsch, five storeys in the empty valley."""
    m = Model('grand', seed=5, reach=3.2)
    storey, top = 3.1, 15.2
    m.cuts = [('z', [0.6, 1.8] + [storey * i for i in range(1, 5)]), ('x', [-14, -7, 7, 14]), ('y', [0])]
    x0, x1, y0, y1 = -18, 18, -6.5, 6.5
    row = [1.9 + i * 3.22 for i in range(11)]
    def floors(us):
        return [pane(u, storey * f + 0.85, shutter=GREEN, slats=False) for f in range(5) for u in us]
    front = [o for o in floors(row) if o['z'] > 3 or abs(o['u'] - 18) > 2] + [door(18, 0, 1.7, 2.7, color=0x4b3a2c, trim=0xc9d2da, trim_key='stone:trim', arch=0.4, glass=1.1)]
    m.wall('lime@far:wall', (x0, y0), (x1, y0), -3, top, PALE, front)
    m.wall('lime@far:wall', (x1, y0), (x1, y1), -3, top, PALE, floors((2.4, 6.5, 10.6)))
    m.wall('lime@far:wall', (x1, y1), (x0, y1), -3, top, PALE, floors(row))
    m.wall('lime@far:wall', (x0, y1), (x0, y0), -3, top, PALE, floors((2.4, 6.5, 10.6)))
    m.box('stone:trim', (x0 - 0.06, y0 - 0.06, -3), (x1 + 0.06, y1 + 0.06, 0.7), 0xc9d2da, skip='td')
    m.box('stone@far:trim', (x0 - 0.35, y0 - 0.35, top - 0.1), (x1 + 0.35, y1 + 0.35, top + 0.2), 0xd2dae0)
    m.hip_roof('slate@far:roof', x0, x1, y0, y1, top + 0.2, 4.6, 0xa3acb6, eave=0.6, thick=0.14)
    with m.at(0, y0 + 0.2, top + 0.2):  # the gable over the door
        m.wall('lime@far:wall', (-4.4, 0), (4.4, 0), 0, 2.0, PALE, [pane(2.3, 0.4, h=1.4), pane(6.5, 0.4, h=1.4)], gable=[(4.4, 4.3)])
        with m.at(0, 0, 0, turn=-math.pi / 2):
            m.gable_roof('slate@far:roof', -6.4, 0, -4.4, 4.4, 2.0, 2.3, 0xa3acb6, eave=0.45, verge=0.35, thick=0.12)
    with m.at(0, y0 - 0.08, storey * 4 - 0.3):
        letters(m, 2, 13.0, 1.02, 'signage@far')
    for x in (-12, -4, 6, 13):
        m.box('lime:wall', (x - 0.5, 0.6, top + 2.5), (x + 0.5, 1.6, top + 5.8), PALE)
    for x in (-9.6, 9.6):
        for f in (1, 2, 3):
            z = storey * f + 0.72
            m.box('paintedWood:trim', (x - 1.5, y0 - 1.1, z - 0.12), (x + 1.5, y0, z), 0xe8e6df)
            for i in range(15):
                m.box('paintedWood@near:trim', (x - 1.46 + i * 0.205, y0 - 1.08, z), (x - 1.38 + i * 0.205, y0 - 1.04, z + 0.95), LARCH, skip='bdt')
            m.box('paintedWood@near:trim', (x - 1.5, y0 - 1.1, z + 0.93), (x + 1.5, y0 - 1.02, z + 1.02), LARCH)
    return m


def chapel():
    """The little English chapel of Gletsch."""
    m = Model('chapel', seed=8)
    m.cuts = [('z', [0.5, 1.6, 3.0])]
    lancet = lambda u: window(u, 1.3, 0.6, 1.8, frame=0x4a4540, panes=(1, 4), arch=0.55, trim=0xc9d2da, trim_key='stone@near:trim', reveal=0.3)
    with m.at(0, 0, 0, turn=math.pi / 2):
        m.wall('rubble:base', (-5, -3), (5, -3), -2, 3.6, GRANITE, [lancet(u) for u in (2, 5, 8)])
        m.wall('rubble:base', (5, 3), (-5, 3), -2, 3.6, GRANITE, [lancet(u) for u in (2, 5, 8)])
        m.wall('rubble:base', (5, -3), (5, 3), -2, 3.6, GRANITE, [lancet(3)], gable=[(3, 7.6)])
        m.wall('rubble:base', (-5, 3), (-5, -3), -2, 3.6, GRANITE, [door(3, 0, 1.3, 2.5, color=0x4b3a2c, trim=0xc9d2da, trim_key='stone@near:trim', arch=0.9), lancet(3) | {'z': 4.2, 'outline': arched(3, 4.2, 0.8, 1.4, 0.7), 'h': 1.4, 'w': 0.8}], gable=[(3, 7.6)])
        m.gable_roof('slate:roof', -5, 5, -3, 3, 3.6, 4.0, 0x98a2ad, eave=0.3, verge=0.2, thick=0.1)
    with m.at(0, -4.4, 7.2):
        for x, y in ((-0.45, -0.45), (0.45, -0.45), (0.45, 0.45), (-0.45, 0.45)):
            m.box('paintedWood', (x - 0.07, y - 0.07, 0), (x + 0.07, y + 0.07, 1.5), LARCH, skip='td')
        m.hip_roof('slate:roof', -0.5, 0.5, -0.5, 0.5, 1.5, 1.9, 0x98a2ad, eave=0.15, thick=0.05)
        m.lathe('metal@yard', [(0.28, 0.6), (0.22, 0.8), (0.14, 1.1), (0, 1.15)], 0x6b6a46, sides=10)
    return m


def hut():
    """An alp hut: field stone below, sun-black larch above, a roof of slabs."""
    m = Model('hut', seed=27, crease=25)
    m.cuts = [('z', [0.5, 1.5])]
    rng = m.random
    m.wall('rubble:base', (-4, -3), (4, -3), -1.5, 2.2, GRANITE, [door(1.7, 0, 1.0, 1.9, color=0x4b3626), window(5.6, 0.9, 0.7, 0.7, frame=0xe8e0d0, panes=(2, 2))])
    m.wall('rubble:base', (4, -3), (4, 3), -1.5, 2.2, GRANITE, [window(3, 0.9, 0.7, 0.7, frame=0xe8e0d0, panes=(2, 2))])
    m.wall('rubble:base', (4, 3), (-4, 3), -1.5, 2.2, GRANITE)
    m.wall('rubble:base', (-4, 3), (-4, -3), -1.5, 2.2, GRANITE)
    sash_ = lambda u, z: window(u, z, 0.75, 0.85, frame=0xe8e0d0, panes=(2, 2), shutter=0x9a3b2c, slats=False)
    for a, b, o, g in (((-4, -3), (4, -3), [sash_(2, 2.9), sash_(6, 2.9)], None), ((4, -3), (4, 3), [sash_(3, 3.0)], [(3, 6.1)]), ((4, 3), (-4, 3), [], None), ((-4, 3), (-4, -3), [sash_(3, 3.0)], [(3, 6.1)])):
        m.wall('boards', a, b, 2.2, 4.4, 0xb98a62, o, gable=g, reveal=0.1)
        with m.along(a, b):
            length = math.dist(a, b)
            for i in range(7):
                m.box('boards@near', (-0.18, -0.035, 2.2 + i * 0.32), (length + 0.18, 0.02, 2.47 + i * 0.32), shade(rgb(0xb98a62), rng.uniform(0.75, 1.05)), skip='b') if not o else None
    pitch = 1.7 / 3
    for s in (-1, 1):  # stone slabs laid from the eave to the ridge
        for row in range(7):
            y = 3.7 - row * 0.56
            x = -4.6
            while x < 4.6:
                w = min(rng.uniform(0.5, 1.0), 4.6 - x)
                z = 4.4 + (3 - y) * pitch + 0.1 + rng.uniform(0, 0.03)
                a, b = (x + 0.01, x + w - 0.01)
                pts = [(a, -y, z), (b, -y, z), (b, -y + 0.72, z + 0.72 * pitch - 0.05), (a, -y + 0.72, z + 0.72 * pitch - 0.05)]
                pts = pts if s < 0 else [(p[0], -p[1], p[2]) for p in reversed(pts)]
                m.slab('stone:roof', pts, 0.06, shade(rgb(0xb6c2ce), rng.uniform(0.6, 1.0)))
                x += w
    m.box('boards', (-4.5, -3.4, 4.05), (4.5, -3.25, 4.25), 0x8a6444)
    chimney(m, 1.8, 0.9, 5.0, 1.7, 0.6, 0.6, key='rubble:base', color=GRANITE, cap=None)
    m.box('stone@near', (-3.4, -4.2, -0.4), (-1.6, -3.5, 0.45), 0xb6c2ce, bevel=0.03)
    for i in range(24):  # firewood
        m.tube('boards@near', [(2.0 + (i % 8) * 0.22, -3.02, 0.12 + (i // 8) * 0.21), (2.0 + (i % 8) * 0.22, -3.55, 0.12 + (i // 8) * 0.21)], 0.1, shade(rgb(0xc79c6e), rng.uniform(0.7, 1.1)), sides=6)
    return m


def track():
    """Six metres of the metre-gauge rack railway."""
    m = Model('track', seed=1, reach=0.6)
    m.extrude('metal', [(-1.7, -0.5), (1.7, -0.5), (1.25, 0.02), (-1.25, 0.02)], 6.0, 0x8d8a84)
    for i in range(9):
        y = 0.33 + i * 0.667
        m.box('boards', (-0.92, y - 0.11, 0), (0.92, y + 0.11, 0.1), shade(rgb(0x7d6a58), m.random.uniform(0.7, 1.05)), skip='d')
    for x in (-0.53, 0.53):
        m.box('metal', (x - 0.055, 0, 0.1), (x + 0.055, 6, 0.12), 0x6a4a38, skip='d')
        m.box('metal', (x - 0.03, 0, 0.12), (x + 0.03, 6, 0.24), 0x9a9a9c, skip='d')
    m.box('metal', (-0.06, 0, 0.1), (0.06, 6, 0.27), 0x5a4a40, skip='d')
    return m


def loco():
    """An HG 3/4 of 1913 in black and brass, at the head of the train."""
    m = Model('loco', seed=9, reach=1.0, crease=45)
    black, brass, red = 0x23262a, 0xb08a3e, 0xa8261c
    with m.at(0, 0, 0.24):
        m.box('metal', (-1.0, -4.2, 0.62), (1.0, 4.2, 0.86), black)
        m.tube('metal', [(0, -4.0, 1.85), (0, -3.9, 1.85), (0, 1.0, 1.85)], [0.62, 0.68, 0.68], black, sides=18)
        for y in (-3.2, -1.8, -0.4):
            m.tube('metal@near', [(0, y - 0.04, 1.85), (0, y + 0.04, 1.85)], 0.7, brass, sides=18)
        with m.at(0, -3.2, 2.4):
            m.lathe('metal', [(0.2, 0), (0.17, 0.75), (0.26, 0.8), (0.24, 1.0), (0.16, 1.0)], black, sides=14)
        for y, r in ((-1.9, 0.3), (-0.7, 0.36)):
            with m.at(0, y, 2.4):
                m.lathe('metal', [(r, 0), (r, 0.42), (r * 0.7, 0.62), (0, 0.68)], brass if y > -1 else black, sides=14)
        for s in (-1, 1):  # side tanks, cylinders, wheels and rods
            a, b = sorted((s * 0.72, s * 1.2))
            m.box('metal', (a, -2.4, 0.95), (b, 1.0, 1.95), black, bevel=0.03)
            a, b = sorted((s * 0.62, s * 1.12))
            m.box('metal', (a, -3.5, 0.35), (b, -2.6, 0.9), black, bevel=0.06)
            for y, r in ((-2.05, 0.45), (-0.65, 0.45), (0.75, 0.45), (-3.6, 0.3), (3.0, 0.32)):
                m.tube('metal', [(s * 0.55, y, r), (s * 0.66, y, r)], r, red if r > 0.4 else black, sides=18)
                m.tube('metal@near', [(s * 0.66, y, r), (s * 0.7, y, r)], r * 0.35, 0xb9bcc0, sides=10)
            m.beam('metal@near', (s * 0.76, -2.05, 0.38), (s * 0.76, 0.75, 0.38), 0.1, 0.05, 0xb9bcc0)
            m.beam('metal@near', (s * 0.8, -2.8, 0.6), (s * 0.8, -0.65, 0.38), 0.07, 0.05, 0xb9bcc0)
            a, b = sorted((s * 1.08, s * 1.2))
            m.box('metal', (a, 1.0, 0.86), (b, 2.9, 1.9), black)
            m.box('metal', (a, 1.0, 1.9), (b, 1.15, 2.85), black)
            m.box('metal', (a, 2.75, 1.9), (b, 2.9, 2.85), black)
        m.box('metal', (-1.2, 1.0, 0.86), (1.2, 1.1, 2.85), black)
        m.box('metal', (-1.2, 2.8, 0.86), (1.2, 4.0, 1.9), black, bevel=0.04)
        m.box('metal', (-0.9, 3.0, 1.9), (0.9, 3.85, 2.15), 0x0d0c0b)
        arc = arched(0, 0, 2.7, 0.35, 0.35, steps=8)
        with m.at(0, 0.8, 2.85):
            m.extrude('metal', arc, 2.4, black)
        for x in (-0.5, 0.5):
            m.tube('metal@near', [(x, -4.32, 1.05), (x, -4.18, 1.05)], 0.13, 0xf2e8c4, sides=10)
        m.tube('metal@near', [(0, -4.12, 2.75), (0, -3.98, 2.75)], 0.13, 0xf2e8c4, sides=10)
        for s in (-1, 1):
            m.tube('metal@near', [(s * 0.55, -4.5, 0.72), (s * 0.55, -4.2, 0.72)], [0.17, 0.08], black, sides=10)
    return m


def coach():
    """A wooden coach of the summit railway."""
    m = Model('coach', seed=11, reach=1.2)
    red, cream = 0x8f2a22, 0xe8dcc0
    with m.at(0, 0, 0.24):
        m.box('metal', (-1.15, -5.6, 0.62), (1.15, 5.6, 0.85), 0x23262a)
        for s in (-1, 1):
            a, b = ((s * 1.25, -4.6), (s * 1.25, 4.6)) if s > 0 else ((s * 1.25, 4.6), (s * 1.25, -4.6))
            m.wall('paintedWood', a, b, 0.8, 2.95, red, [window((i + 0.5) * 9.2 / 7, 1.65, 0.95, 0.9, frame=cream, panes=(1, 2)) for i in range(7)], reveal=0.06)
            with m.along(a, b):
                m.box('paintedWood', (0, -0.02, 1.48), (9.2, 0.02, 1.55), cream, skip='b')
                m.box('paintedWood', (0, -0.02, 2.66), (9.2, 0.02, 2.95), cream, skip='b')
            a, b = ((-1.25, -4.6), (1.25, -4.6)) if s < 0 else ((1.25, 4.6), (-1.25, 4.6))
            m.wall('paintedWood', a, b, 0.8, 2.95, red, [door(1.25, 0.86, 0.75, 1.95, color=0x6b2019, glass=0.8)], reveal=0.06)
            for x in (-1.15, 1.15):
                m.beam('metal@near', (x, s * 5.5, 0.85), (x, s * 5.5, 2.95), 0.05, 0.05, 0x23262a, up=Vector((0, 1, 0)))
            m.beam('metal@near', (-1.15, s * 5.5, 1.75), (1.15, s * 5.5, 1.75), 0.05, 0.05, 0x23262a)
            for y in (s * 3.4 - 0.65, s * 3.4 + 0.65):
                for x in (-0.6, 0.6):
                    m.tube('metal', [(x - 0.06, y, 0.35), (x + 0.06, y, 0.35)], 0.35, 0x3a3632, sides=14)
        with m.at(0, -5.7, 2.95):
            m.extrude('metal', arched(0, 0, 2.75, 0.42, 0.42, steps=8), 11.4, 0xb9bcb8)
    return m


def postbus():
    """The yellow alpine post coach of the fifties, parked at the hotel."""
    m = Model('postbus', seed=2, reach=1.0, crease=42)
    yellow, ivory, dark = 0xf2b51d, 0xf0e9d2, 0x1c1d1f
    side = [(-4.4, 0.45), (4.3, 0.45), (4.45, 1.2), (4.35, 2.3), (4.0, 2.85), (3.4, 3.05), (-1.9, 3.05), (-2.3, 2.9), (-2.75, 1.85), (-4.2, 1.7), (-4.5, 1.35)]
    with m.at(0, 0, 0, turn=math.pi / 2):
        with m.at(0, -1.2, 0):
            m.extrude('metal', side, 2.4, yellow)
        for s in (-1, 1):
            y = s * 1.2
            for i in range(6):
                a = -1.75 + i * 0.98
                quad = [(a, y + s * 0.012, 1.75), (a + 0.86, y + s * 0.012, 1.75), (a + 0.86, y + s * 0.012, 2.55), (a, y + s * 0.012, 2.55)]
                m.poly('metal', quad if s < 0 else quad[::-1], 0x1c2a33, flat=True)
            m.box('metal', (-4.35, min(y, y + s * 0.03), 1.18), (4.4, max(y, y + s * 0.03), 1.27), ivory)
            m.box('metal', (-1.9, min(y, y + s * 0.02), 2.72), (3.9, max(y, y + s * 0.02), 3.0), ivory)
            for x in (-3.1, 2.7):
                a, b = sorted((y - s * 0.34, y + s * 0.07))
                with m.at(x, a, 0):
                    m.extrude('metal', [(-0.72, 0.42), (-0.6, 0.42), (-0.42, 0.84), (0, 1.0), (0.42, 0.84), (0.6, 0.42), (0.72, 0.42), (0.52, 0.95), (0, 1.13), (-0.52, 0.95)], b - a, shade(rgb(yellow), 0.88))
                m.tube('metal', [(x, y - s * 0.28, 0.47), (x, y + s * 0.03, 0.47)], 0.47, dark, sides=18)
                m.tube('metal', [(x, y, 0.47), (x, y + s * 0.05, 0.47)], 0.24, ivory, sides=12)
        m.poly('metal', [(-2.77, 1.08, 1.93), (-2.77, -1.08, 1.93), (-2.39, -1.04, 2.82), (-2.39, 1.04, 2.82)], 0x1c2a33, flat=True)
        m.box('metal', (-4.56, -0.45, 0.7), (-4.4, 0.45, 1.45), 0xb9bcc0, bevel=0.02)
        m.box('metal', (-4.7, -1.2, 0.42), (-4.4, 1.2, 0.58), 0xb9bcc0)
        for y in (-0.85, 0.85):
            m.tube('metal', [(-4.6, y, 1.1), (-4.42, y, 1.1)], 0.15, 0xf4f0dc, sides=12)
        m.box('metal', (-1.2, -1.0, 3.05), (3.2, 1.0, 3.12), ivory)
    return m


def bollard():
    """A granite post of the old pass road."""
    m = Model('bollard', seed=6, ao=0.25, reach=0.6, crease=30)
    m.lathe('lime', [(0.2, -0.5), (0.19, 0.0), (0.175, 0.35), (0.165, 0.6), (0.135, 0.73), (0.07, 0.79), (0, 0.8)], 0x9a9c96, sides=9)
    return m


def snow_pole():
    m = Model('snowPole', seed=6, reach=0.5)
    for i in range(6):
        m.tube('metal', [(0, 0, -0.3 + i * 0.5), (0, 0, 0.2 + i * 0.5)], 0.032, 0xe4502a if i % 2 else 0xf3f1ea, sides=7, caps=i == 5)
    return m


def signpost():
    """The yellow arrows of the Swiss footpaths."""
    m = Model('signpost', seed=6, reach=0.5)
    m.tube('metal', [(0, 0, -0.5), (0, 0, 2.6)], 0.03, 0xb9bcc0, sides=8)
    for i, (z, turn) in enumerate(((2.35, 0.2), (2.12, 0.2), (1.89, math.pi + 0.5))):
        with m.at(0, 0, z, turn=turn):
            outline = [(-0.08, 0), (0.62, 0), (0.74, 0.09), (0.62, 0.18), (-0.08, 0.18)]
            with m.at(0, -0.02, 0):
                m.extrude('metal', outline, 0.02, 0xf2c21d)
            for k in range(2):
                m.box('metal', (0.04, -0.026, 0.04 + k * 0.07), (0.44 - 0.1 * k, -0.019, 0.07 + k * 0.07), 0x1c1a18, skip='b')
            m.poly('metal', [(0.62, -0.024, 0), (0.74, -0.024, 0.09), (0.62, -0.024, 0.18)], 0xc8202a)
    return m


MODELS = [belvedere, grand, chapel, hut, track, loco, coach, postbus, bollard, snow_pole, signpost]
