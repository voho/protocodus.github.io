"""The Luberon: Sénanque abbey, dry-stone huts and walls, farms and Gordes."""
from vineyard_market import breadbasket, handcart, orchard, pitchers
from mediterranean import *
from senanque import applique, chapelle, climbing_rose, distillerie, fontaine, portail, restanque, ruche, savon

LIME, WARM = 0xfff6e6, 0xffeccd
BLUE, SAGE, GREY = 0x8fa9b4, 0x8d9a7e, 0xb9b4a6


def pane(u, z, w=0.9, h=1.4, shutter=BLUE, **more):
    return window(u, z, w, h, frame=0xe6e1d4, panes=(2, 3), trim=0xe9dfca, trim_key='stone@near:trim', sill=0xe9dfca, shutter=shutter, **more)


def mas():
    """An L-shaped farm of field stone with a lower wing."""
    m = Model('mas', seed=5)
    m.cuts = [('z', [0.4, 1.4, 3, 4.6]), ('x', [-4, 0, 4]), ('y', [0])]
    top = 5.9
    sides(m, 'rubble:wall', -7, 7, -4, 4, -1.5, top, WARM, gable=1.35,
          front=[door(4.6, 0, 1.25, 2.3, color=BLUE, trim=0xe9dfca, trim_key='stone:trim', arch=0.25), pane(2.0, 0.9), pane(8.2, 0.9), pane(11.6, 0.9),
                 pane(2.0, 3.5, h=1.2), pane(5.0, 3.5, h=1.2), pane(8.2, 3.5, h=1.2), pane(11.6, 3.5, h=1.2)],
          right=[pane(2.6, 3.5, h=1.2), pane(5.6, 0.9)], back=[pane(4, 3.5, h=1.0), pane(10, 3.5, h=1.0)], left=[pane(4, 3.5, h=1.2)])
    tiled_gable(m, -7, 7, -4, 4, top, 1.35, eave=0.3, genoise=0xf1e6d2)
    sides(m, 'rubble:wall', -13.5, -7, -4.8, 2.4, -1.5, 3.3, WARM, gable=1.15, skip='r',
          front=[door(3.0, 0, 2.6, 2.55, color=BLUE, trim=0xe9dfca, trim_key='stone:trim', arch=0.5, planks=8)], left=[pane(3.6, 1.0, h=1.0)],
          back=[window(3, 1.4, 0.6, 0.7, frame=0xe6e1d4, panes=(1, 1), trim=0xe9dfca)])
    tiled_gable(m, -13.5, -7, -4.8, 2.4, 3.3, 1.15, eave=0.3, genoise=0xf1e6d2)
    # A pergola shades the terrace.
    for x in (0.6, 3.4, 6.4):
        m.box('stone', (x - 0.2, -7.4, -1), (x + 0.2, -7.0, 2.5), 0xe9dfca, skip='d')
    m.beam('boards', (0.2, -7.2, 2.58), (6.9, -7.2, 2.58), 0.16, 0.16, 0xb39a7e)
    for i in range(8):
        m.beam('boards@yard', (0.5 + i * 0.86, -7.6, 2.7), (0.5 + i * 0.86, -4.0, 2.85), 0.1, 0.1, 0xb39a7e)
    chimney(m, 3.4, 0.9, top + 0.6, 1.7, key='rubble:wall', color=WARM)
    for x in (-1.6, 1.0):
        with m.at(x, -4.5):
            pot(m, 0, 0, 0, size=1.7, bloom=0x8d7fc4, leaf=0x7c8b68)
    return m


def cabanon():
    m = Model('cabanon', seed=8)
    m.cuts = [('z', [0.4, 1.4])]
    sides(m, 'rubble:wall', -2.6, 2.6, -2, 2, -1.2, 2.9, WARM, gable=0.8,
          front=[door(1.6, 0, 1.0, 2.0, color=SAGE, trim=0xe9dfca, trim_key='stone@near:trim'), pane(3.7, 1.0, 0.7, 0.9, shutter=SAGE)],
          right=[window(2, 1.2, 0.5, 0.6, frame=0xe6e1d4, panes=(1, 1), trim=0xe9dfca)])
    tiled_gable(m, -2.6, 2.6, -2, 2, 2.9, 0.8, eave=0.28)
    return m


def village(name, seed, w, floors, shutter, wall):
    """A tall house of Gordes. They stand shoulder to shoulder down the hill."""
    m = Model(name, seed=seed)
    d, top = 7.5, 3.0 * floors + 0.6
    m.cuts = [('z', [0.4] + [3 * i + 0.4 for i in range(1, floors)])]
    n = 2 if w < 8 else 3
    us = [w * (i + 0.5) / n for i in range(n)]
    front = [pane(u, 3.67, h=2.04, shutter=shutter) if f == 1 and u == us[-1] else
             pane(u, 3 * f + 0.8, h=1.45 if f < floors - 1 else 1.0, shutter=shutter)
             for f in range(floors) for u in us if f or u != us[0]]
    front.append(door(us[0], 0, 1.15, 2.3, color=shutter, trim=0xe9dfca, trim_key='stone:trim', arch=0.3))
    side = [pane(d * k, 3 * f + 0.8, h=1.2, shutter=shutter) for f in range(1, floors) for k in (0.35, 0.72)]
    if name == 'houseB':
        left = [pane(d * 0.65, 3.68, h=2.02, shutter=shutter), pane(d * 0.35, 6.8, h=1.3, shutter=shutter)]
    else:
        left = [side[0], pane(d * 0.62, top - 2.71, 0.78, 1.13, shutter=shutter, slats=False)]
        if name == 'houseA':
            left.append(pane(d * 0.55, 1.58, 0.62, 0.71, shutter=None))
    sides(m, wall, -w / 2, w / 2, -d / 2, d / 2, -4, top, LIME if wall.startswith('stone') else WARM, gable=1.1, front=front, right=side, back=front[:-1], left=left)
    tiled_gable(m, -w / 2, w / 2, -d / 2, d / 2, top, 1.1, eave=0.28, verge=0.1, genoise=0xf1e6d2)
    chimney(m, w * 0.22, 0.8, top + 0.5, 1.5, key='rubble:wall', color=WARM)
    with m.at(0, -d / 2):
        sill = us[0] - w / 2
        m.box('stone@near', (sill - 0.87, -0.54, -0.54), (sill + 0.87, 0.06, -0.081), LIME, skip='bd')
        with m.at(sill + 0.98, 0, 2.84):
            applique(m)
        u = us[-1] - w / 2
        balcony(m, u, 3.67, 1.78, depth=0.56)
        for side in (-1, 1):
            with m.at(u + 0.53 * side, -0.3, 3.68):
                pot(m, 0, 0, 0, size=1.55, bloom=0xc13842)
    if name == 'houseB':
        with m.at(-w / 2, 0, turn=-math.pi / 2):
            balcony(m, d * 0.15, 3.66, 1.66, depth=0.53)
    return m


def borie():
    """A shepherd's hut of flat stones laid dry, each course a little further in."""
    m = Model('borie', seed=14, reach=1.2, crease=20)
    rng, rows, around = m.random, 26, 26
    height = 4.4
    def radius(t):
        return 2.9 * (1 - 0.18 * t) if t < 0.32 else 2.9 * 0.942 * math.sqrt(max(0.0, 1 - ((t - 0.32) / 0.70) ** 2.1))
    for j in range(rows):
        z0, z1 = height * j / rows, height * (j + 1) / rows
        r = max(0.35, radius((j + 0.5) / rows))
        count = max(6, int(around * r / 2.9))
        turn = rng.random()
        for i in range(count):
            a = (i + turn) / count * math.tau
            # The doorway looks out to the front.
            if z1 < 1.75 and abs(math.atan2(math.sin(a + math.pi / 2), math.cos(a + math.pi / 2))) < 0.2:
                continue
            half = math.pi / count * 0.97
            out, deep = r + rng.uniform(-0.05, 0.05), r - 0.42
            tone = shade(rgb(0xd9d0be), rng.uniform(0.68, 1.06))
            low, high = z0 + rng.uniform(0, 0.012), z1 - rng.uniform(0.004, 0.02)
            ring = [(out, a - half), (out, a + half), (deep, a + half), (deep, a - half)]
            v = [(q * math.cos(b), q * math.sin(b), z) for z in (low, high) for q, b in ring]
            m.mesh('stone', v, [(0, 1, 5, 4), (4, 5, 6, 7), (1, 2, 6, 5), (3, 0, 4, 7)], tone)
    m.box('stone', (-0.85, -3.05, 1.72), (0.85, -2.2, 1.93), 0xd9d0be, bevel=0.03)
    m.box('stone', (-0.42, -0.42, height - 0.16), (0.42, 0.42, height + 0.02), 0xcfc6b4, bevel=0.05)
    m.poly('metal', [(-0.62, -2.35, 0), (0.62, -2.35, 0), (0.62, -2.35, 1.72), (-0.62, -2.35, 1.72)], 0x0b0a09, flat=True)
    return m


def dry_wall():
    """Three metres of dry-stone wall. The coping stones stand on edge."""
    m = Model('dryWall', seed=31, reach=0.8, crease=20)
    rng = m.random
    for side in (-1, 1):
        z = -0.5
        while z < 0.86:
            h = rng.uniform(0.07, 0.16)
            x = -1.5
            while x < 1.5:
                w = min(rng.uniform(0.18, 0.52), 1.5 - x)
                if 1.5 - x - w < 0.12:
                    w = 1.5 - x
                lean = 0.27 - 0.05 * z
                y = side * (lean + rng.uniform(-0.025, 0.025))
                tone = shade(rgb(0xdcd3c1), rng.uniform(0.62, 1.05))
                a, b, c, d = x + 0.008, x + w - 0.008, z + 0.006, z + h - 0.006
                inner = side * 0.06
                corners = [(a, y, c), (b, y, c), (b, y + side * rng.uniform(-0.02, 0.02), d), (a, y, d), (a, inner, c), (b, inner, c), (b, inner, d), (a, inner, d)]
                faces = [(0, 1, 2, 3), (3, 2, 6, 7), (1, 5, 6, 2), (4, 0, 3, 7)]
                m.mesh('stone', corners, faces if side < 0 else [tuple(reversed(f)) for f in faces], tone)
                x += w
            z += h
    x = -1.5
    while x < 1.48:
        t = rng.uniform(0.07, 0.13)
        h, lean = rng.uniform(0.2, 0.3), rng.uniform(-0.03, 0.05)
        t = min(t, 1.5 - x)
        tone = shade(rgb(0xd6cdba), rng.uniform(0.66, 1.05))
        v = [(x + 0.004, -0.27, 0.9), (x + t - 0.004, -0.27, 0.9), (x + t - 0.004, 0.27, 0.9), (x + 0.004, 0.27, 0.9),
             (x + lean, -0.2, 0.9 + h), (x + t + lean - 0.012, -0.2, 0.9 + h), (x + t + lean - 0.012, 0.2, 0.9 + h), (x + lean, 0.2, 0.9 + h)]
        m.mesh('stone', v, [(4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], tone)
        x += t
    for s in (-1, 1):
        m.poly('stone', [(s * 1.49, -s * 0.24, -0.5), (s * 1.49, s * 0.24, -0.5), (s * 1.49, s * 0.24, 0.9), (s * 1.49, -s * 0.24, 0.9)], 0x9b9384)
    return m


def dry_wall_far():
    """The same wall from a distance. It hides inside the near one."""
    m = Model('dryWallFar', seed=31, reach=0.8)
    m.extrude('stone', [(-1.52, -0.5), (1.52, -0.5), (1.52, 0.88), (-1.52, 0.88)], 0.4, 0xb4ab9b)
    for i in range(16):
        x = -1.5 + i * 0.19
        m.box('stone', (x, 0.02, 0.88), (x + 0.12, 0.38, 1.08 + 0.05 * (i % 3)), 0xb0a797, skip='d')
    return m


def abbey():
    """Notre-Dame de Sénanque: the church with its squat bell tower, the
    dormitory above the chapter house and the wings around the cloister."""
    m = Model('abbey', seed=1148, reach=5)
    m.cuts = [('z', [0.6, 2.5, 5, 8, 11]), ('x', [-30, -24, -18, -12, -6, 0, 6, 12, 18]), ('y', [-24, -18, -12, -6, 0, 6, 12])]
    key, roof, lauze = 'stone@far:wall', 'slate@far:lauze', 0xd8d0c0
    round_ = lambda u, z, w=0.8, h=2.4: window(u, z, w, h, frame=0x7d776b, panes=(1, 4), arch=True, trim=LIME, trim_key='stone@yard:trim', reveal=0.55)
    small = lambda u, z, w=0.8, h=1.3: window(u, z, w, h, frame=0x9a9384, panes=(2, 2), trim=LIME, trim_key='stone@yard:trim', reveal=0.4)

    def hall(x0, x1, y0, y1, top, rise, along='x', finish=roof, tone=lauze, **openings):
        if along == 'x':
            sides(m, key, x0, x1, y0, y1, -3, top, LIME, gable=rise, reveal=0.4, **openings)
            m.gable_roof(finish, x0, x1, y0, y1, top, rise, tone, eave=0.3, verge=0.12, thick=0.16)
        else:
            with m.at((x0 + x1) / 2, (y0 + y1) / 2, 0, turn=math.pi / 2):
                half = ((y1 - y0) / 2, (x1 - x0) / 2)
                sides(m, key, -half[0], half[0], -half[1], half[1], -3, top, LIME, gable=rise, reveal=0.4, **openings)
                m.gable_roof(finish, -half[0], half[0], -half[1], half[1], top, rise, tone, eave=0.3, verge=0.12, thick=0.16)

    # Church: the nave runs along x, the transept crosses it at the right end.
    hall(-20, 4, -3.6, 3.6, 11.2, 2.6, left=[round_(3.6, 6.8, 1.0, 3.0), hole(3.6, 9.9, 1.5, 1.5, 0.75, build=lambda m, o: sash(m, o, 0x7d776b, (3, 3)))],
         front=[round_(u, 7.6) for u in (4, 10, 16, 21)], back=[round_(u, 7.6) for u in (4, 10, 16, 21)])
    for s in (-1, 1):  # aisles
        y0, y1 = (3.6, 7.2) if s > 0 else (-7.2, -3.6)
        openings = {'back' if s > 0 else 'front': [round_(u, 3.2, 0.7, 2.0) for u in (3, 9, 15, 20)]}
        sides(m, key, -20, 1, y0, y1, -3, 6.0, LIME, skip='f' if s > 0 else 'b', left=[door(1.8, 0, 1.3, 2.5, color=0x6b5440, trim=LIME, trim_key='stone@yard:trim', arch=True)], **openings)
        outer, inner = (y1 + 0.3, y0) if s > 0 else (y0 - 0.3, y1)
        ring = [(-20.1, outer, 5.8), (1, outer, 5.8), (1, inner, 7.4), (-20.1, inner, 7.4)]
        m.slab(roof, ring if s < 0 else list(reversed(ring)), 0.16, lauze)
        for x in (-20, -13, -6.4, 0):
            m.box(key, (x - 0.5, y1 if s > 0 else y0 - 0.9, -3), (x + 0.5, y1 + 0.9 if s > 0 else y0, 4.8), LIME)
    hall(4, 11, -11.5, 11.5, 11.2, 2.5, 'y', left=[round_(3.5, 6.2, 1.0, 3.0)], right=[round_(3.5, 6.2, 1.0, 3.0)], front=[round_(3, 5), round_(20, 5)], back=[round_(4, 6)])
    # Apse with its half dome of stone slabs.
    with m.at(11, 0, 0):
        m.lathe(key, [(4.0, -3), (4.0, 7.8)], LIME, sides=18, arc=math.pi, start=-math.pi / 2)
        m.lathe(roof, [(4.35, 7.6), (4.35, 7.8), (3.0, 9.6), (1.4, 10.6), (0, 11.0)], lauze, sides=18, arc=math.pi, start=-math.pi / 2)
        for a in (-0.85, 0, 0.85):
            with m.at(math.cos(a) * 4.02, math.sin(a) * 4.02, 0, turn=a + math.pi / 2):
                o = window(0, 3.8, 0.7, 2.2, frame=0x7d776b, panes=(1, 3), arch=True)
                band(m, 'stone@yard:trim', o['outline'], 0.2, 0.08, LIME)
                m.poly('metal', [(u, -0.02, z) for u, z in o['outline']], 0x16181a)
    # Bell tower over the crossing.
    twin = lambda: [round_(1.7, 15.4, 0.8, 1.9), round_(3.5, 15.4, 0.8, 1.9)]
    sides(m, key, 4.9, 10.1, -2.6, 2.6, 12, 18.0, LIME, front=twin(), right=twin(), back=twin(), left=twin())
    m.box('stone@far:wall', (4.7, -2.8, 14.8), (10.3, 2.8, 15.02), LIME)
    m.box('stone@far:wall', (4.65, -2.85, 17.9), (10.35, 2.85, 18.2), LIME)
    m.hip_roof(roof, 4.9, 10.1, -2.6, 2.6, 18.2, 2.3, lauze, eave=0.1, thick=0.14)
    m.beam('metal@yard', (7.5, 0, 20.4), (7.5, 0, 21.8), 0.07, 0.07, 0x2c2a28, up=Vector((0, 1, 0)))
    m.beam('metal@yard', (7.1, 0, 21.3), (7.9, 0, 21.3), 0.07, 0.07, 0x2c2a28)
    # Dormitory and chapter house continue the transept to the front.
    hall(3.4, 11.6, -36, -11.5, 9.0, 2.3, 'y', finish='barrel@far:roof', tone=0xe9dccb,
         front=[small(u, 5.6) for u in (2.5, 6, 9.5, 13, 16.5, 20, 23)] + [round_(u, 1.2, 1.2, 2.0) for u in (4, 8, 12, 17, 21.5)],
         back=[small(u, 5.6) for u in (2.5, 6, 9.5, 13, 16.5, 20, 23)], left=[small(2.4, 5.6), small(5.8, 5.6), round_(4.1, 1.0, 1.4, 2.4)], right=[])
    # The wing of the monks' hall and the refectory close the cloister.
    hall(-20, 3.4, -36, -28.5, 7.4, 1.9, finish='barrel@far:roof', tone=0xe9dccb,
         front=[small(u, 4.6) for u in (3, 7, 11, 15, 19)] + [round_(u, 0.8, 1.1, 1.9) for u in (5, 12, 18.5)], back=[small(u, 4.6) for u in (3, 7, 11, 15, 19)])
    hall(-27, -20, -36, -7.2, 6.6, 1.8, 'y', finish='barrel@far:roof', tone=0xe9dccb,
         back=[small(u, 3.9) for u in (3, 7, 11, 15, 19, 24)] + [door(14, 0, 1.6, 2.6, color=0x6b5440, trim=LIME, trim_key='stone@yard:trim', arch=True)],
         left=[small(3.5, 3.9)], right=[small(2, 3.9), small(5, 3.9)])
    # Cloister walks around the garth.
    for (ax, ay), (bx, by) in (((-19.8, -8.2), (3.2, -8.2)), ((3.2, -27.4), (-19.8, -27.4))):
        s = 1 if ay > -20 else -1
        n = 11
        y0, y1 = (ay - 3.0, ay) if s > 0 else (ay, ay + 3.0)
        arches = [hole((i + 0.5) * 23 / n, 0.5, 1.3, 2.1, True, reveal=0.5, jamb='stone@yard:trim') for i in range(n)]
        yy = y0 if s > 0 else y1
        m.wall(key, (-19.8, yy) if s > 0 else (3.2, yy), (3.2, yy) if s > 0 else (-19.8, yy), -3, 3.4, LIME, arches)
        ring = [(-19.8, y0 - 0.25, 3.3), (3.2, y0 - 0.25, 3.3), (3.2, y1 + 0.8, 4.3), (-19.8, y1 + 0.8, 4.3)] if s > 0 else \
               [(3.2, y1 + 0.25, 3.3), (-19.8, y1 + 0.25, 3.3), (-19.8, y0 - 0.8, 4.3), (3.2, y0 - 0.8, 4.3)]
        m.slab('barrel@far:roof', ring, 0.14, 0xe9dccb)
    m.box('paving', (-19.8, -28.4, -1), (3.2, -7.2, 0.06), 0xd8d2c4, skip='d')
    # Garden walls and the lodge by the lavender.
    for a, b in (((-40, -36), (-27, -36)), ((-40, -8), (-40, -36)), ((-27, -8), (-40, -8))):
        length = math.dist(a, b)
        d = ((b[0] - a[0]) / length, (b[1] - a[1]) / length)
        n = (d[1] * 0.25, -d[0] * 0.25)
        m.mesh('rubble:garden', [(a[0] + n[0] * i, a[1] + n[1] * i, z) for z in (-3, 1.7) for i in (1, -1)] + [(b[0] + n[0] * i, b[1] + n[1] * i, z) for z in (-3, 1.7) for i in (1, -1)],
               [(0, 4, 6, 2), (5, 1, 3, 7), (2, 6, 7, 3), (1, 0, 2, 3), (4, 5, 7, 6)], WARM)
    return m


MODELS = [breadbasket, handcart, orchard, pitchers, mas, cabanon, lambda: village('houseA', 3, 7.0, 3, BLUE, 'stone:wall'), lambda: village('houseB', 17, 9.5, 3, SAGE, 'rubble:wall'),
          lambda: village('houseC', 29, 6.2, 4, GREY, 'stone:wall'), borie, dry_wall, dry_wall_far, abbey, chapelle, distillerie, fontaine, portail, restanque, climbing_rose, ruche, savon]
