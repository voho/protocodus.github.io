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
    # Step straight through the central French door onto the red veranda.
    access = [o for o in end if o['z'] > 3 and not (o['u'] == 6 and o['z'] < 5)]
    access.append(pane(6, 3.42, 1.22, 2.178))
    m.wall(key, (x1, y0), (x1, y1), -4, top, GRANITE, access)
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
    front = []
    for f in range(5):
        for u in row:
            if not f and abs(u - 18) < 2:
                continue
            if 1 <= f <= 3 and abs(abs(u - 18) - 9.6) < 0.1:
                front.append(pane(u, storey * f + 0.72, 1.093, 1.983, slats=False))
            else:
                front.append(pane(u, storey * f + 0.85, slats=False))
    front.append(door(18, 0, 1.7, 2.7, color=0x4b3a2c, trim=0xc9d2da, trim_key='stone:trim', arch=0.4, glass=1.1))
    m.wall('lime@far:wall', (x0, y0), (x1, y0), -3, top, PALE, front)
    m.wall('lime@far:wall', (x1, y0), (x1, y1), -3, top, PALE, floors((2.4, 6.5, 10.6)))
    m.wall('lime@far:wall', (x1, y1), (x0, y1), -3, top, PALE, floors(row))
    m.wall('lime@far:wall', (x0, y1), (x0, y0), -3, top, PALE, floors((2.4, 6.5, 10.6)))
    # The stone base stops either side of the main entrance.
    m.box('stone:trim', (x0 - 0.06, y0, -3), (x1 + 0.06, y1 + 0.06, 0.7), 0xc9d2da, skip='tdf')
    for a, b in ((x0 - 0.06, -0.856), (0.856, x1 + 0.06)):
        m.box('stone:trim', (a, y0 - 0.06, -3), (b, y0, 0.7), 0xc9d2da, skip='db')
    m.box('paintedWood@near', (-0.036, y0 + 0.132, 0), (0.036, y0 + 0.18, 2.652), 0x705038, skip='b')
    for s in (-1, 1):
        m.box('metal@near', (s * 0.138 - 0.026, y0 + 0.081, 0.91), (s * 0.138 + 0.026, y0 + 0.202, 1.198), 0xc9a66c)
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


def larch_courses(m, length, windows, gable):
    """Through tenons at the corner alternate from one face to the next.
    Cut the courses back to the jambs so the openings stay recessed."""
    for i in range(7):
        z = 2.2 + i * 0.314
        proud = (i % 2 == 0) != gable
        end = 0.26 if proud else -0.1
        gaps = []
        for o in windows:
            if z + 0.306 > o['z'] and z < o['z'] + o['h']:
                gaps.extend([o['u'] - o['w'] / 2, o['u'] + o['w'] / 2])
        stops = [-end, *gaps, length + end]
        colour = shade(rgb(0xb98a62), (0.92, 0.85, 1.08, 0.837, 0.977, 1.03, 0.89)[i])
        for start, finish in zip(stops[::2], stops[1::2]):
            m.box('boards@near:larch', (start, -0.037, z), (finish, 0.113, z + 0.295), colour, skip='b')
        if proud:
            # Exposed end grain weathers to grey more slowly under the eaves.
            for x in (-end, length + end):
                m.box('boards@near:larch', (x - 0.006, -0.036, z + 0.003), (x + 0.006, 0.112, z + 0.292), 0xbb9167, skip='tbdf')


def hut():
    """An alp hut: field stone below, sun-black larch above, a roof of slabs."""
    m = Model('hut', seed=27, crease=25)
    m.cuts = [('z', [0.5, 1.5])]
    rng = m.random
    m.wall('rubble:base', (-4, -3), (4, -3), -1.5, 2.2, GRANITE, [door(1.7, 0, 1.0, 1.9, color=0x4b3626), window(5.6, 0.9, 0.7, 0.7, frame=0xe8e0d0, panes=(2, 2))])
    m.wall('rubble:base', (4, -3), (4, 3), -1.5, 2.2, GRANITE, [window(3, 0.9, 0.7, 0.7, frame=0xe8e0d0, panes=(2, 2))])
    m.wall('rubble:base', (4, 3), (-4, 3), -1.5, 2.2, GRANITE)
    m.wall('rubble:base', (-4, 3), (-4, -3), -1.5, 2.2, GRANITE)
    sash_ = lambda u, z: window(u, z, 0.75, 0.85, frame=0xe8e0d0, panes=(2, 2), shutter=0xffffff, slats=True)
    for a, b, o, g in (((-4, -3), (4, -3), [sash_(2, 2.9), sash_(6, 2.9)], None), ((4, -3), (4, 3), [sash_(3, 3.0)], [(3, 6.1)]), ((4, 3), (-4, 3), [], None), ((-4, 3), (-4, -3), [sash_(3, 3.0)], [(3, 6.1)])):
        m.wall('boards:larch', a, b, 2.2, 4.4, 0xb98a62, o, gable=g, reveal=0.1)
        with m.along(a, b):
            larch_courses(m, math.dist(a, b), o, g is not None)
    # Dark purlins below the projecting roof on both gables.
    for y in (-2.28, 0, 2.28):
        z = 5.97 - abs(y) * 1.7 / 3
        m.box('boards@near:larch', (-4.414, y - 0.09, z - 0.19), (4.414, y + 0.09, z + 0.16), 0x8e603d, skip='t')
    m.box('metal@near', (-2.029, -2.876, 0.947), (-1.862, -2.82, 0.992), 0xaca59d)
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
    m.box('stone@yard', (-3.25, -3.76, -1.02), (-1.35, -2.97, 0.03), 0xb6c2ce, bevel=0.03)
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
    """A long-bonnet Alpine coach, canvas roof and a cobbled hotel stop."""
    m = Model('postbus', seed=2, reach=1.0, crease=38)
    yellow, ivory, dark = 0xffbb1d, 0xf0e9d2, 0x202327
    chrome, red, glass = 0xbfc4c6, 0x94281c, 0x1d313e
    # In the coach frame x runs from the radiator to the tail.
    with m.at(0, 0, 0, turn=math.pi / 2):
        def shell(sections, paint):
            points, faces = [], []
            for j, (z, nose, rear, w) in enumerate(sections):
                points.extend((x, y, z) for x, y in ((nose, -w+0.12), (nose+0.14, -w), (rear-0.18, -w), (rear, -w+0.17),
                                                    (rear, w-0.17), (rear-0.18, w), (nose+0.14, w), (nose, w-0.12)))
                if j:
                    for i in range(8):
                        a, b = 8*(j-1)+i, 8*(j-1)+(i+1) % 8
                        faces.append((a, b, b+8, a+8))
            faces.append(tuple(range(len(points) - 8, len(points))))
            m.mesh('metal', points, faces, paint)

        shell([(0.43, -2.59, 4.3, 1.09), (0.63, -2.68, 4.43, 1.19), (1.55, -2.67, 4.44, 1.19),
               (2.57, -2.33, 4.36, 1.19), (2.76, -2.2, 4.28, 1.14)], yellow)
        shell([(2.69, -2.3, 4.3, 1.19), (2.89, -2.09, 4.18, 1.069), (3.03, -1.86, 3.93, 0.83)], ivory)
        shell([(0.63, -4.45, -2.38, 0.68), (1.46, -4.47, -2.47, 0.71), (1.71, -4.19, -2.36, 0.56),
               (1.79, -4.11, -2.45, 0.45)], yellow)
        m.box('metal', (-4.49, -0.46, 0.65), (-4.4, 0.46, 1.51), chrome, bevel=0.052)
        m.box('metal', (-4.514, -0.402, 0.697), (-4.48, 0.402, 1.46), dark, bevel=0.028)
        for i in range(-4, 5):
            m.box('metal@near', (-4.527, i*0.086 - 0.009, 0.71), (-4.51, i*0.086 + 0.009, 1.44), chrome, skip='brl')
        m.box('metal', (-4.7, -1.2, 0.40), (-4.48, 1.2, 0.55), chrome, bevel=0.026)
        m.box('metal', (4.39, -1.2, 0.40), (4.56, 1.2, 0.55), chrome)
        m.box('metal@near', (-4.735, -0.29, 0.39), (-4.69, 0.29, 0.56), dark)
        for s in (-1, 1):
            # Divided windscreen, top-mounted mirrors, enamel radiator shutters.
            a, b = sorted((s*0.022, s*1.04))
            m.poly('metal', [(-2.66, a, 1.80), (-2.66, b, 1.80), (-2.38, b, 2.57), (-2.38, a, 2.57)], glass, flat=True)
            m.beam('metal@near', (-2.24, s*1.18, 2.48), (-2.57, s*1.45, 2.31), 0.029, 0.029, chrome)
            m.tube('metal@near', [(-2.59, s*1.45, 2.31), (-2.54, s*1.45, 2.31)], 0.102, dark, sides=8)
            m.tube('metal', [(-4.54, s*0.89, 1.0), (-4.22, s*0.89, 1.0)], [0.19, 0.14], chrome, sides=12)
            m.tube('metal', [(-4.56, s*0.89, 1.0), (-4.54, s*0.89, 1.0)], 0.151, 0xf6ecc8, sides=12)
            m.tube('metal', [(4.42, s*0.85, 0.77), (4.5, s*0.85, 0.77)], 0.089, red, sides=8)
            m.box('metal', (4.42, a, 1.61), (4.45, b, 2.47), glass, skip='fldtr')
            for i in range(10):
                x = -3.88 + i*0.105
                m.beam('metal@near', (x, s*0.715, 1.14), (x+0.062, s*0.715, 1.418), 0.018, 0.026, dark)
            y = s * 1.2
            for i in range(7):
                x = -2.08 + i * 0.89
                for w, v, color in [(0.822, 0.0, chrome), (0.765, 0.012, glass)]:
                    a, b = x + 0.42 - w/2, x + 0.42 + w/2
                    low, high = 1.645 + v*2, 2.56 - v*2
                    m.poly('metal', [(a, y+s*v, low), (b, y+s*v, low), (b, y+s*v, high), (a, y+s*v, high)], color, flat=True)
                m.beam('metal@near', (x, y+s*0.02, 2.34), (x+0.84, y+s*0.02, 2.34), 0.018, 0.018, chrome)
            for z, w, color in ((1.45, 0.094, red), (1.54, 0.039, ivory), (0.6, 0.056, dark)):
                m.beam('metal', (-2.51, y, z), (4.27, y, z), 0.036, w, color)
            for x in (-2.117, -1.213):
                m.beam('metal@near', (x, y+s*0.021, 0.56), (x, y+s*0.021, 2.59), 0.014, 0.028, dark)
            m.beam('metal', (-2.62, y, 0.39), (-1.10, y, 0.39), 0.36, 0.09, chrome)
            for x in (-3.38, 2.73):
                a, b = sorted((y - s*0.64, y+s*0.11))
                with m.at(x, a, 0):
                    arch = [(math.cos(i*math.pi/10)*r, 0.47+math.sin(i*math.pi/10)*r) for r, steps in ((0.71, range(11)), (0.58, range(10,-1,-1))) for i in steps]
                    m.extrude('metal', arch, b - a, 0x292a28)
                m.tube('metal', [(x, y-s*0.29, 0.47), (x, y+s*0.045, 0.47)], 0.47, dark, sides=18)
                m.tube('metal', [(x, y+s*0.045, 0.47), (x, y+s*0.069, 0.47)], 0.267, ivory, sides=14)
                m.tube('metal', [(x, y+s*0.069, 0.47), (x, y+s*0.099, 0.47)], [0.186, 0.121], chrome, sides=12)
        # Pleats in the pale canvas, and the rear luggage rack.
        m.box('paintedWood', (-1.77, -0.77, 3.025), (2.31, 0.77, 3.079), 0xaba78a)
        for i in range(8):
            x = -1.61 + i*0.53
            m.beam('metal@near', (x, -0.78, 3.08), (x, 0.78, 3.08), 0.05, 0.03, 0xbcb798)
        for s in (-1, 1):
            m.tube('metal', [(2.46, s*0.76, 3.01), (2.46, s*0.76, 3.33), (3.85, s*0.76, 3.33), (3.85, s*0.76, 3.01)], 0.025, chrome, sides=6)
        for x in (2.61, 2.87, 3.13, 3.39, 3.65):
            m.beam('metal', (x, -0.8, 3.09), (x, 0.8, 3.09), 0.071, 0.066, chrome)
        m.box('paintedWood', (2.55, -0.52, 3.119), (3.49, 0.38, 3.54), 0x654332, bevel=0.041)
        for x in (2.68, 3.36):
            m.box('paintedWood', (x-0.026,-0.526,3.126), (x+0.026,0.386,3.55), 0xbc9965)
    # The hotel forecourt has its own level apron, set into the bank.
    m.box('paving', (-2.98, -6.9, -0.66), (3.01, 7.16, -0.022), 0xb6aba0, skip='d')
    for s in (-1, 1):
        m.box('stone', (-2.94, s*7.0 - 0.11, -0.4), (2.92, s*7.0 + 0.11, 0.05), 0xbfb8ad)
    m.box('stone', (-3.04, -7.16, -0.45), (-2.72, 7.16, 0.018), 0xc4bfb4, skip='d')
    m.tube('metal', [(-2.13, 5.68, -0.07), (-2.13, 5.68, 3.0)], 0.041, 0x434846, sides=8)
    m.box('metal', (-2.52, 5.61, 2.44), (-1.74, 5.75, 2.93), yellow, bevel=0.035)
    m.box('metal', (-2.31, 5.62, 1.15), (-1.95, 5.742, 1.69), ivory)
    for z in (2.65, 2.76):
        m.box('metal@near', (-2.41, 5.597, z), (-1.85, 5.611, z+0.024), dark)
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


def station():
    """The stone station at Gletsch, with a flat-roofed goods office and clock."""
    m = Model('station', seed=22, reach=2.2)
    m.cuts = [('z', [-1, 0.6, 2, 4.1, 6.1]), ('x', [-4, 0, 4])]
    light, trim, dark = 0xfff8eb, 0xe9e0ca, 0x393e3e
    hatch = lambda u, z: pane(u, z, 1.04, 1.48, shutter=0x9d3e31, slats=False)
    for s in (-1, 1):
        windows = [hatch(u, 4.3) for u in (1.7, 5.2, 8.8, 12.3)]
        windows += [hatch(1.7, 0.88), hatch(12.3, 0.88),
                    door(5.2, 0, 1.35, 2.45, color=GREEN, glass=1.1), door(8.8, 0, 1.35, 2.45, color=GREEN, glass=1.1)]
        m.wall('rubble', (s * 7, s * 3.45), (-s * 7, s * 3.45), -4.7, 6.5, 0xdad6cd, windows, reveal=0.25)
        m.wall('rubble', (s * 7, -s * 3.45), (s * 7, s * 3.45), -4.7, 6.5, 0xdad6cd,
               [hatch(u, z) for u in (1.82, 5.08) for z in (0.88, 4.3)], gable=[(3.45, 8.95)])
    m.box('stone', (-7.09, -3.51, 2.77), (7.09, 3.51, 2.96), trim)
    m.gable_roof('slate', -7, 7, -3.45, 3.45, 6.5, 2.45, ROOF, eave=0.78, verge=0.55, thick=0.16, ridge=0.11)
    chimney(m, -4.4, 0.4, 8.1, 2.1, w=0.95, key='rubble', color=0xdad6cd)
    # Platform canopy and triangular brackets.
    m.shed_roof('slate', -6.86, 6.86, -4.79, -3.33, 2.86, 3.16, ROOF, eave=0.08, verge=0.08)
    for x in (-5.85, -3.2, -0.02, 3.2, 5.85):
        m.beam('paintedWood', (x, -4.63, 2.85), (x, -3.4, 2.85), 0.12, 0.13, GREEN)
        m.beam('paintedWood', (x, -4.48, 2.84), (x, -3.4, 2.12), 0.11, 0.1, GREEN)
    m.box('rubble', (6.98, -3.15, -4.7), (11.4, 3.14, 3.38), 0xc3bfb7)
    m.box('metal', (6.98, -3.37, 3.35), (11.64, 3.36, 3.48), 0x687579)
    m.box('boards', (7.72, -3.19, -0.28), (10.7, -3.1, 2.6), LARCH)
    m.box('stone', (-6.35, -4.25, -0.34), (6.35, -3.3, 0.06), 0xb9b4a9)
    # Reuse the blue place-name panel on both the gable and platform side.
    for x, y, turn in ((-7.03, 0, -math.pi / 2), (0, -3.48, 0), (0, 3.48, math.pi)):
        with m.at(x, y, 3.14, turn=turn):
            m.mesh('signage', [(-1.73, 0, 0), (1.73, 0, 0), (1.73, 0, 0.86), (-1.73, 0, 0.86)], [(0, 1, 2, 3)], 0xffffff,
                   uvs=[(0.002, 0.751), (0.498, 0.751), (0.498, 0.811), (0.002, 0.811)], flat=True)
    with m.at(-7.03, 0, 6.8, turn=-math.pi / 2):
        m.tube('metal', [(0, 0, 0), (0, -0.13, 0)], 0.67, dark, sides=18)
        m.tube('lime', [(0, -0.132, 0), (0, -0.143, 0)], 0.598, light, sides=18)
        for i in range(12):
            with m.at(roll=i * math.pi / 6):
                m.box('metal@near', (-0.025, -0.153, 0.43), (0.025, -0.14, 0.56), dark, skip='lrtbd')
        for length, turn in ((0.47, 1.05), (0.34, -1.02)):
            with m.at(roll=turn):
                m.box('metal', (-0.039, -0.18, -0.08), (0.039, -0.16, length), dark)
    return m


def inn():
    """Pass inn with a cross-gabled older wing and five-bay 1903 extension.
    Beyond the finish the window recesses need only their outline and shutters."""
    m = Model('passInn', seed=33, reach=2.5)
    pale, graphite, soffit = 0xe3dbc6, 0x6a747d, 0x624837
    m.cuts = [('z', [0.8, 2.7, 5.8, 9.0, 12.0])]

    def row(centre, bottom, cols, spacing, turn=0):
        with m.at(*centre, bottom, turn=turn):
            for i in range(cols):
                x = (i - (cols - 1) / 2) * spacing
                m.box('paintedWood@far', (x - 1.02, -0.06, 0), (x + 1.02, 0, 1.56), GREEN, skip='lrtbd')
                m.box('panes@far', (x - 0.5, -0.09, 0), (x + 0.5, -0.07, 1.56), 0x9cabb7, skip='lrtbd')
                m.box('lime@far', (x - 0.03, -0.115, 0), (x + 0.03, -0.1, 1.56), 0xf2eee6, skip='lrtbd')
                m.box('stone@far', (x - 0.57, -0.16, -0.10), (x + 0.57, 0, 0.01), 0xc2bdb4, skip='lrb')

    m.box('lime@far', (-15, -5, -4.2), (1.8, 5, 6.6), pale)
    m.gable_roof('slate@far', -15, 1.8, -5, 5, 6.6, 3.65, 0x898f97, eave=0.46, verge=0.5, thick=0.21, under=soffit)
    for x in (-15, 1.8):
        m.poly('lime@far', [(x, -5, 6.58), (x, 5, 6.58), (x, 0, 10.25)], pale)
    for z in (0.91, 4.1):
        row((-6.6, -5.02), z, 6, 2.7)
        row((-15.02, 0), z, 3, 2.9, -math.pi / 2)
        row((-6.6, 5.02), z, 6, 2.7, math.pi)
    # Central projecting gable, entrance and terrace.
    m.box('lime@far', (-9.1, -6.17, -1), (-4.12, 0, 8.02), pale)
    m.poly('lime@far', [(-9.1, -6.17, 8), (-4.12, -6.17, 8), (-6.61, -6.17, 10.65)], pale)
    with m.at(-6.61, -3.1, 0, turn=math.pi / 2):
        m.gable_roof('slate@far', -3.1, 3.1, -2.5, 2.5, 8.02, 2.63, 0x8e9399, eave=0.25, verge=0.4, thick=0.16, under=soffit)
    row((-6.61, -6.2), 4.1, 2, 2.28)
    row((-6.61, -6.2), 7.1, 1, 2)
    m.box('paintedWood@far', (-7.46, -6.24, -0.3), (-5.74, -6.16, 2.75), 0x653a2e)
    m.box('rubble@far', (-14.6, -8.04, -4), (13.7, -4.9, 0.08), GRANITE)
    m.box('lime@far', (1.8, -5.8, -4.2), (15.8, 8.2, 12.8), 0xeee8da)
    m.hip_roof('slate@far', 1.8, 15.8, -5.8, 8.2, 12.8, 1.64, graphite, eave=0.56, thick=0.26)
    for floor in range(4):
        z = 0.96 + 3.11 * floor
        row((8.8, -5.83), z, 5, 2.72)
        row((15.83, 1.2), z, 5, 2.72, math.pi / 2)
        row((8.8, 8.23), z, 5, 2.72, math.pi)
        if floor > 1:
            row((1.77, 1.2), z, 5, 2.72, -math.pi / 2)
    for x, y, h in ((-11.2, 0, 9.5), (5.9, 0.5, 13.7), (11.9, 0.5, 13.7)):
        chimney(m, x, y, h, 2.3, w=0.85, d=0.95, key='lime@far', color=pale)
    return m


def crossing():
    """Swiss St Andrew's cross, paired signal hoods and a raised half barrier."""
    m = Model('crossing', seed=32, ao=0.65, reach=0.7)
    red, white, iron, black = 0xe23329, 0xfff9ec, 0x8e9599, 0x232829
    m.tube('metal', [(0, 0, -0.5), (0, 0, 3.28)], 0.058, iron, sides=8)
    for i, slope in enumerate((-0.41, 0.41)):
        with m.at(0, -0.08 - i * 0.045, 3.1, roll=slope):
            m.box('metal', (-0.94, -0.025, -0.095), (0.94, 0.015, 0.095), red)
            m.poly('metal', [(-0.88, -0.028, -0.055), (0.88, -0.028, -0.055), (0.88, -0.028, 0.055), (-0.88, -0.028, 0.055)], white)
    for x in (-0.19, 0.19):
        with m.at(x, -0.12, 2.3):
            m.tube('metal', [(0, 0.12, 0), (0, -0.1, 0)], 0.19, black, sides=12)
            m.tube('metal', [(0, -0.11, 0), (0, -0.094, 0)], 0.135, 0x732723, sides=12)
            with m.at(0, -0.095, 0, tilt=math.pi / 2):
                m.lathe('metal', [(0.157, 0), (0.156, 0.145)], black, sides=8, arc=math.pi)
    # Counterweight and lifting pivot sit clear of the train as well as the road.
    m.box('metal', (0.14, 0.48, -0.4), (0.63, 0.92, 0.15), 0x656562)
    m.box('metal', (0.2, 0.56, 0.12), (0.55, 0.84, 1.24), iron, bevel=0.035)
    m.tube('metal', [(0.39, 0.33, 1.07), (0.39, 0.94, 1.07)], 0.115, black, sides=12)
    with m.at(0.39, 0.46, 1.07, roll=-0.13):
        m.box('metal', (-0.12, -0.08, -0.72), (0.12, 0.08, 0.05), black)
        for i in range(10):
            m.box('metal', (-0.075, -0.052, i * 0.42), (0.075, 0.052, (i + 1) * 0.42), white if i % 2 else red, skip='d' if i == 9 else 'td')
    return m


def grotto():
    """Timber ticket kiosk on the glacier path, with a glass display front."""
    m = Model('grotto', seed=396, reach=1.9)
    timber, blue = 0x916948, 0x236277
    m.box('rubble', (-5.08, -3.1, -3.8), (5.08, 3.08, 0.21), GRANITE, skip='d')
    m.box('paintedWood', (-5, -3, 0.16), (5, 3, 3.26), timber)
    m.gable_roof('slate', -5, 5, -3, 3, 3.22, 1.59, ROOF, eave=0.64, verge=0.52, thick=0.15, under=0x5d4834)
    for s in (-1, 1):
        m.poly('paintedWood', [(5*s, -3, 3.21), (5*s, 3, 3.21), (5*s, 0, 4.81)], timber)
        with m.at(5.02*s, 0, 0, turn=s*math.pi/2):
            for i in (-1, 1):
                m.box('paintedWood', (i*1.15-0.8, -0.07, 0.88), (i*1.15+0.8, 0, 2.44), PALE)
                m.box('panes', (i*1.15-0.72, -0.089, 0.96), (i*1.15+0.72, -0.07, 2.36), 0x8e9da8, skip='lrbtd')
        for i in range(3):
            x = s*(1.55+i*1.24)
            m.box('paintedWood', (x-0.62, -3.10, 0.71), (x+0.62, -3.01, 2.25), PALE)
            m.box('panes', (x-0.57, -3.121, 0.76), (x+0.57, -3.09, 2.2), 0x99a7ae, skip='lrbtd')
            if i != 1:
                m.box('paintedWood', (x-0.48, -3.159, 0.76), (x+0.48, -3.12, 1.10), blue)
                for k, colour in enumerate((0xe2d6be, 0x6a949a, 0xf0c678)):
                    m.box('lime@near', (x-0.43+k*0.3, -3.177, 0.811), (x-0.17+k*0.3, -3.16, 1.05), colour)
        m.box('paintedWood', (4.78*s-0.11, -3.68, 0), (4.78*s+0.11, -3.44, 3.04), timber)
        m.beam('paintedWood', (4.78*s, -3.56, 2.38), (4.31*s, -3.56, 2.85), 0.105, 0.105, timber)
    m.box('paintedWood', (-0.89, -3.147, 0.05), (0.89, -3.01, 2.31), blue)
    for x in (-0.414, 0.414):
        m.box('panes', (x-0.32, -3.166, 0.57), (x+0.32, -3.14, 2.16), 0x627885, skip='lrbtd')
    m.box('stone', (-5.25, -4.46, -3.2), (5.25, -3.0, 0.12), 0xb9b5b1)
    m.box('stone', (-1.6, -4.84, -0.5), (1.6, -4.43, -0.036), 0xcac1b2)
    m.box('paintedWood', (-5.25, -3.72, 2.29), (5.25, -3.36, 3.04), blue)
    # White stick lettering on the bargeboard. Each character uses a
    # centreline in half-height units, with broad strokes for legibility.
    strokes = {
        'E': [[(1,2),(0,2),(0,0),(1,0)], [(0,1),(0.85,1)]],
        'I': [[(0.5,2),(0.5,0)]],
        'S': [[(1,2),(0,2),(0,1),(1,1),(1,0),(0,0)]],
        'G': [[(1,2),(0,2),(0,0),(1,0),(1,1),(0.57,1)]],
        'R': [[(0,0),(0,2),(1,2),(1,1),(0.1,1),(1,0)]],
        'O': [[(0,0),(0,2),(1,2),(1,0),(0,0)]],
        'T': [[(0,2),(1,2)],[(0.5,2),(0.5,0)]],
    }
    for i, letter in enumerate('EISGROTTE'):
        for stroke in strokes[letter]:
            for a,b in zip(stroke,stroke[1:]):
                def ends(p, sign):
                    x = (i-4)*0.51+(p[0]-0.5)*0.293
                    z = 2.439+p[1]*0.22
                    return (x+sign*0.022*(b[1]-a[1]), -3.745, z-sign*0.033*(b[0]-a[0]))
                m.poly('lime', [ends(a,-1), ends(a,1), ends(b,1), ends(b,-1)], PALE)
    return m


def seat():
    """Slatted station bench on a cast iron frame."""
    m = Model('seat', seed=479)
    for s in (-0.74, 0.74):
        m.beam('metal', (s, -0.23, -0.04), (s, -0.22, 0.41), 0.056, 0.066, GREEN)
        m.beam('metal', (s, 0.19, -0.04), (s, 0.32, 0.96), 0.056, 0.066, GREEN)
        m.beam('metal', (s, -0.23, 0.40), (s, 0.25, 0.40), 0.056, 0.066, GREEN)
    for i in range(4):
        y = -0.28 + i * 0.13
        m.box('paintedWood', (-0.93, y, 0.411), (0.93, y+0.11, 0.46), 0x997253)
    for z in (0.613, 0.77):
        m.box('paintedWood', (-0.93, 0.225, z), (0.93, 0.27, z+0.14), 0x997253)
    return m


def geraniums():
    """Trough of trailing pelargoniums against a window sill."""
    m = Model('geraniums', seed=3661, ground=False, ao=0.42)
    m.box('paintedWood', (-0.58, -0.17, 0), (0.58, 0.17, 0.23), 0x735137)
    for x in (-0.46, 0.46):
        m.box('metal', (x-0.034, -0.177, -0.01), (x+0.034, 0.19, 0.19), 0x3e4543)
    for i in range(55):
        x, y = m.random.uniform(-0.56, 0.56), m.random.uniform(-0.25, 0.16)
        h = 0.06 + 0.24*(y+0.25) + m.random.uniform(-0.03,0.07)
        z = 0.154 + h
        bloom = i < 21
        r = 0.076 if bloom else 0.126
        tone = m.random.choice((0xae2525, 0xd52f28, 0xea4731, 0xffdbc3) if bloom else (0x4c772e, 0x648033, 0x37603b))
        p = [(x+math.sin(j*math.pi/2)*r, y+math.cos(j*math.pi/2)*r, z) for j in range(4)]
        p.append((x, y-r*0.46, z+r))
        m.mesh('paintedWood', p, [(j,4,(j+1)%4) for j in range(4)], tone)
    return m


MODELS = [grotto, seat, geraniums, station, inn, crossing, belvedere, grand, chapel, hut, track, loco, coach, postbus, bollard, snow_pole, signpost]
