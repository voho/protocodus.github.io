"""Riquewihr and Hunawihr: half-timbered houses, the Dolder gate, the walled
church among the vines and the castles on the ridge."""
from vineyard_market import breadbasket, espalier, handcart, orchard, pitchers
from kit import *
from riquewihr import cellier, fontaine, horloge, kougelhopf, lavoir, parvis, pressoir, reposoir, rosier, shopfront, terrace, terrace_far, tonneau, wash_basket

OAK, SAND, ROOF = 0x5a3f2c, 0xf2d3b0, 0xb49a8e


def timbered(m, a, b, z0, z1, color, openings=(), gable=None, timber=OAK, braces=True, rails=True, skip_low=False):
    """A plastered wall behind its oak frame. The timbers stand three centimetres proud."""
    m.wall('lime:wall', a, b, z0, z1, color, openings, gable=gable, reveal=0.12)
    length, t = math.dist(a, b), 0.17
    key, tone = 'paintedWood:timber', rgb(timber)
    def beam(p, q, width=t, proud=0.035):
        d = (Vector(q) - Vector(p)).normalized()
        n = Vector((-d.y, d.x)) * width / 2
        corners = [Vector(p) - n, Vector(q) - n, Vector(q) + n, Vector(p) + n]
        k = m.random.uniform(0.82, 1.1)
        m.mesh(key, [(c.x, -proud, c.y) for c in corners] + [(c.x, 0.01, c.y) for c in corners],
               [(0, 1, 2, 3), (1, 0, 4, 5), (2, 1, 5, 6), (3, 2, 6, 7), (0, 3, 7, 4)], shade(tone, k), turned=abs(d.y) > 0.5)
    with m.along(a, b):
        edges = sorted({0.09, length - 0.09, *[o['u'] - o['w'] / 2 - 0.09 for o in openings], *[o['u'] + o['w'] / 2 + 0.09 for o in openings]})
        posts = []
        for u in edges:
            if 0.05 < u < length - 0.05 and (not posts or u - posts[-1] > 0.2):
                posts.append(u)
        gaps = [(p, q) for p, q in zip(posts, posts[1:]) if q - p > 1.7]
        for p, q in gaps:
            n = round((q - p) / 1.05)
            posts += [p + (q - p) * i / n for i in range(1, n)]
        posts.sort()
        beam((0, z0 + 0.1), (length, z0 + 0.1), 0.24, 0.06)
        beam((0, z1 - 0.1), (length, z1 - 0.1), 0.2, 0.05)
        for u in posts:
            beam((u, z0 + 0.2), (u, z1 - 0.18))
        middle = z0 + (z1 - z0) * 0.42
        for p, q in zip(posts, posts[1:]):
            held = [o for o in openings if p - 0.15 < o['u'] < q + 0.15]
            if held:
                o = held[0]
                beam((p, o['z'] - 0.09), (q, o['z'] - 0.09), 0.14)
                beam((p, o['z'] + o['h'] + 0.08), (q, o['z'] + o['h'] + 0.08), 0.13)
                if braces and o['z'] - z0 > 0.7:  # St Andrew's cross under the window
                    beam((p + 0.08, z0 + 0.24), (q - 0.08, o['z'] - 0.18), 0.12, 0.03)
                    beam((p + 0.08, o['z'] - 0.18), (q - 0.08, z0 + 0.24), 0.12, 0.025)
            elif rails:
                beam((p, middle), (q, middle), 0.14)
                if braces and (p < 0.4 or q > length - 0.4):
                    low, high = ((p + 0.06, z0 + 0.22), (q - 0.06, z1 - 0.2))
                    beam(*((low, high) if q > length - 0.4 else ((q - 0.06, z0 + 0.22), (p + 0.06, z1 - 0.2))), 0.15, 0.03)
        if gable:
            peak = max(gable, key=lambda p: p[1])
            rise = peak[1] - z1
            half = length / 2
            for k in (0.36, 0.68):
                z = z1 + rise * k
                reach = half * (1 - k)
                beam((half - reach, z), (half + reach, z), 0.17)
            for i in range(1, int(length / 1.1)):
                u = i * length / int(length / 1.1)
                top = z1 + rise * (1 - abs(u - half) / half)
                if len(gable) > 1:
                    top = min(top, gable[0][1])
                if top - z1 > 0.4:
                    beam((u, z1), (u, top - 0.08))
            for s in (-1, 1):
                beam((half + s * half * 0.92, z1 + 0.05), (half + s * half * 0.3, z1 + rise * 0.36), 0.14, 0.03)


def flower_box(m, x, y, z, w):
    m.box('paintedWood@near:timber', (x - w / 2, y - 0.24, z), (x + w / 2, y - 0.03, z + 0.17), 0x6b4a33, skip='b')
    # Upright flowers and trailing leaves. The blossom slot lets houses
    # sharing a roof type have different geraniums on their sills.
    for i in range(6):
        drop = (0.13, 0.02, 0.11, 0.22, 0.04, 0.15)[i]
        with m.at(x + w * (i / 5 - .5) * .94, y - .203, z + .196, turn=.33 * math.cos(i * 6.126 + x)):
            m.lathe('leaf@near', [(0, -drop), (.146, .029), (0, .146)], 0x5a742c if i % 2 else 0x407432, 4)
            with m.at(.031 if i % 2 else -.041, -.094, .049 + .056 * math.sin(i + x), tilt=1.126, turn=.428 * math.sin(x + i)):
                m.lathe('leaf@near:bloom', [(0, -.073), (.094, .019), (0, .044)], [0xa76e73, 0xfffcfa, 0xfbc388], 6)
                m.poly('leaf@near:bloom', [(-.123, .04, 0), (-.017, .091, .05), (-.088, .117, .01)], 0xffe6ec)


def sill_flowers():
    m = Model('sillFlowers', seed=5, ao=.55, reach=.27)
    flower_box(m, 0, 0, 0, 1.091)
    return m


def small(u, z, w=0.85, h=1.15, shutter=None, frame=0xf2ede0):
    return window(u, z, w, h, frame=frame, panes=(2, 3), shutter=shutter)


def dormer(m, x, y, z, w, h, pitch, color):
    """A small roofed window on the front slope."""
    d = (h + 0.9) / pitch
    with m.at(x, y, z):
        m.wall('lime:wall', (-w / 2, 0), (w / 2, 0), 0, h, color, [small(w / 2, 0.25, w * 0.62, h - 0.4)], gable=[(w / 2, h + 0.55)], reveal=0.08)
        for s in (-1, 1):
            pts = [(s * w / 2, 0, 0), (s * w / 2, h / pitch, h), (s * w / 2, 0, h)]
            m.poly('lime:wall', pts if s > 0 else pts[::-1], color)
            m.box('paintedWood@near:timber', (s * w / 2 - 0.07, -0.04, 0), (s * w / 2 + 0.07, 0.02, h), OAK, skip='b')
        with m.at(0, 0, 0, turn=-math.pi / 2):
            m.gable_roof('tiles:roof', -d, 0, -w / 2, w / 2, h, 0.55, ROOF, eave=0.15, verge=0.15, thick=0.07)


def house(name, seed, w, d, floors, wall, shutter, gable_front=True, clip=1.1, stone_ground=True, oriel=False, arch=True):
    """The ground floor is masonry. Every storey above it leans a little further out."""
    m = Model(name, seed=seed, reach=1.8)
    color, ground, storey = 0xffffff, 3.0, 2.6
    m.cuts = [('z', [0.5, 1.6] + [ground + storey * i + 0.3 for i in range(floors - 1)] + [ground + storey * i - 0.35 for i in range(1, floors)])]
    sill = window(w * 0.72, 0.95, 1.1, 1.3, frame=0xf2ede0, panes=(2, 3), trim=SAND, trim_key='stone@near:trim')
    front = [door(w * 0.27, 0, 1.5 if not arch else 1.9, 2.4 if not arch else 2.55, color=0xd9c7bc, trim=SAND, trim_key='stone:trim', trim_width=0.22, arch=0.6 if arch else None, planks=6, key='paintedWood:door'), sill]
    key = 'rubble:base' if stone_ground else 'lime:wall'
    tone = SAND if stone_ground else color
    x0, x1, y0, y1 = -w / 2, w / 2, -d / 2, d / 2
    m.wall(key, (x0, y0), (x1, y0), -2.5, ground, tone, front)
    m.wall(key, (x1, y0), (x1, y1), -2.5, ground, tone, [small(d * 0.5, 1.1)])
    m.wall(key, (x1, y1), (x0, y1), -2.5, ground, tone, [door(w * 0.5, 0, 1.0, 2.1, color=0x5b3d28)])
    m.wall(key, (x0, y1), (x0, y0), -2.5, ground, tone, [small(d * 0.5, 1.1)])
    for x in (x0, x1):
        for i in range(8):
            s = 0.36 if i % 2 else 0.56
            m.box('stone@yard:trim', (x - (0.03 if x < 0 else s), y0 - 0.03, i * 0.375), (x + (s if x < 0 else 0.03), y0 + 0.4, i * 0.375 + 0.36), SAND, skip='tdb')
    pitch = 1.38
    for f in range(1, floors):
        lean = 0.24 * f
        ax, bx, ay, by = x0 - lean * 0.4, x1 + lean * 0.4, y0 - lean, y1
        z0, z1 = ground + storey * (f - 1), ground + storey * f
        last = f == floors - 1
        width, deep = bx - ax, by - ay
        n = max(2, int(width / 2.1))
        row = [small((i + 0.5) * width / n, z0 + 0.95, shutter=shutter) for i in range(n)]
        span = width if gable_front else deep
        rise = span / 2 * pitch
        cut = [(span / 2 + clip, z1 + rise - clip * pitch), (span / 2 - clip, z1 + rise - clip * pitch)] if clip else [(span / 2, z1 + rise)]
        front_gable = side_gable = None
        if last:
            front_gable, side_gable = (cut, None) if gable_front else (None, cut)
        gable_windows = [small(width / 2, z1 + 0.75, 0.8, 1.05, shutter=shutter)] if last and gable_front else []
        if last and gable_front and rise > 5:
            gable_windows.append(small(width / 2, z1 + 3.2, 0.6, 0.8))
        # The frame of the gable leaves room for its windows by drawing them on top.
        timbered(m, (ax, ay), (bx, ay), z0, z1, color, row, gable=front_gable)
        for o in gable_windows:
            with m.at(ax + o['u'], ay - 0.05, o['z']):
                m.box('paintedWood:timber', (-o['w'] / 2 - 0.12, -0.02, -0.12), (o['w'] / 2 + 0.12, 0.06, o['h'] + 0.12), OAK, skip='b')
                with m.at(0, -0.03, 0):
                    sash(m, o, 0xf2ede0, (2, 2))
                    if shutter is not None and o['z'] < z1 + 2:
                        shutters(m, o, shutter)
        side = [small(deep * k, z0 + 0.95) for k in (0.3, 0.7)]
        timbered(m, (bx, ay), (bx, by), z0, z1, color, side, gable=side_gable, braces=False)
        timbered(m, (bx, by), (ax, by), z0, z1, color, [small(width / 2, z0 + 0.95)], gable=front_gable, braces=False)
        timbered(m, (ax, by), (ax, ay), z0, z1, color, side, gable=side_gable, braces=False)
        for i in range(int(width / 0.75)):  # joist ends under the overhang
            x = ax + 0.3 + i * 0.75
            m.box('paintedWood@yard:timber', (x - 0.09, ay - 0.06, z0 - 0.2), (x + 0.09, ay + 0.3, z0 + 0.0), OAK, skip='bt')
        m.box('lime:wall', (ax, ay, z0 - 0.02), (bx, by, z0), shade(rgb(color), 0.6), skip='tlrfb')
        for o in row:
            flower_box(m, ax + o['u'], ay - 0.03, z0 + 0.72, 1.0)
        if last:
            if gable_front:
                with m.at((ax + bx) / 2, (ay + by) / 2, 0, turn=math.pi / 2):
                    m.gable_roof('tiles:roof', -deep / 2, deep / 2, -width / 2, width / 2, z1, rise, ROOF, eave=0.38, verge=0.34, thick=0.1, ridge=0.11, clip=clip)
            else:
                with m.at((ax + bx) / 2, (ay + by) / 2, 0):
                    m.gable_roof('tiles:roof', -width / 2, width / 2, -deep / 2, deep / 2, z1, rise, ROOF, eave=0.38, verge=0.3, thick=0.1, ridge=0.11, clip=clip)
                for i in range(2):
                    dormer(m, ax + width * (0.28 + 0.44 * i), ay + 0.75, z1 + 0.62, 1.35, 1.35, pitch, color)
            chimney(m, (0.24 if gable_front else 0.3) * width, (0.18 if gable_front else 0.12) * deep, z1 + rise * 0.4, rise * 0.6 + 0.1, 0.62, 0.62, key='lime:wall', color=0xf0e6d4, cap='pots')
    shopfront(m, name, w, y0)
    if oriel:
        with m.at(w * 0.12, y0 - 0.24, ground + 0.1):
            for k in range(3):
                s = 0.45 + 0.2 * k
                m.box('stone:trim', (-s, -0.25 * (k + 1), -0.75 + 0.25 * k), (s, 0.1, -0.5 + 0.25 * k), SAND, skip='b')
            timbered(m, (-1.05, -0.85), (1.05, -0.85), 0, 2.35, color, [small(0.62, 0.85, 0.62, 1.1), small(1.48, 0.85, 0.62, 1.1)])
            timbered(m, (1.05, -0.85), (1.05, 0.1), 0, 2.35, color, braces=False)
            timbered(m, (-1.05, 0.1), (-1.05, -0.85), 0, 2.35, color, braces=False)
            m.slab('tiles:roof', [(-1.25, -1.1, 2.3), (1.25, -1.1, 2.3), (0.9, 0.05, 3.3), (-0.9, 0.05, 3.3)], 0.08, ROOF)
            for s in (-1, 1):
                pts = [(s * 1.25, -1.1, 2.3), (s * 1.25, 0.05, 2.3), (s * 0.9, 0.05, 3.3)]
                m.poly('tiles:roof', pts if s > 0 else pts[::-1], ROOF)
    return m


def dolder():
    """The Dolder of 1291, stone to the outside, timber and plaster towards the town."""
    m = Model('dolder', seed=1291, reach=2.6)
    m.cuts = [('z', [0.6, 2.5, 4.5, 7, 9.5, 12, 14.5]), ('x', [0])]
    w, d, key = 7.4, 6.4, 'rubble@far:base'
    x0, x1, y0, y1 = -w / 2, w / 2, -d / 2, d / 2
    # Two arcs meet above the stone jambs. Carry their profile all the
    # way through the gateway, including the red sandstone string courses.
    radius, spring = 2.178, 2.55
    apex = math.acos(1 - 1.75 / radius)
    half = [(1.75 - radius * (1 - math.cos(apex * i / 7)), spring + radius * math.sin(apex * i / 7))
            for i in range(8)]
    arc = half + [(-x, z) for x, z in reversed(half[:-1])]
    outline = [(-1.75, 0), (1.75, 0), *arc]

    def gate():
        def jamb(m, o):
            band(m, 'stone:trim', outline, .224, .123, 0xe3aa87)
            band(m, 'stone@yard:trim', outline, .083, .151, 0xf6c694)
        return hole(w / 2, 0, 3.5, 4.7, outline=[(x + w / 2, z) for x, z in outline],
                    reveal=.28, jamb='stone:trim', front=jamb)

    slit = lambda u, z: window(u, z, 0.45, 1.0, frame=0x4a3a2c, panes=(1, 2), reveal=0.35)
    top = 16.2
    m.wall(key, (x1, y1), (x0, y1), -2, top, SAND, [gate(), slit(1.9, 7), slit(5.4, 7), slit(3.7, 10.2), slit(1.9, 13), slit(5.4, 13)])
    m.wall(key, (x1, y0), (x1, y1), -2, top, SAND, [slit(3.2, 8.5), slit(3.2, 12.5)])
    m.wall(key, (x0, y1), (x0, y0), -2, top, SAND, [slit(3.2, 8.5), slit(3.2, 12.5)])
    m.wall(key, (x0, y0), (x1, y0), -2, 5.31, SAND, [gate()])
    for lo, hi in [(x0, -2.265), (2.265, x1)]:
        m.wall(key, (lo, y0), (hi, y0), 5.31, top, SAND)
    vault = [(1.75, 0), *arc, (-1.75, 0)]
    n = len(vault)
    m.mesh(key, [(x, y, z) for y in (y0 + .28, y1 - .28) for x, z in vault],
           [(i, i + 1, n + i + 1, n + i) for i in range(n - 1)], shade(rgb(SAND), .72))
    # The guard's dwelling is a narrow projecting bay in the stone tower.
    # Grouping changes from paired windows to three lights and the clock.
    pairs = [(-1.027, .617), (1.027, .617)]
    rows = [pairs, [(-1.086, 1.098), (1.086, 1.098)], [(-.698, .546), (0, .546), (.698, .546)],
            [(-1.617, .714), (1.617, .714)]]
    for f, windows in enumerate(rows):
        z, front = 5.31 + f * 2.62, y0 - .117 * (f + 1)
        openings = [small(2.265 + x, z + .88, width, 1.116) for x, width in windows]
        timbered(m, (-2.265, front), (2.265, front), z, z + 2.62, 0xffffff, openings)
        for t in (-1, 1):
            x = 2.265 * t
            a, b = ((x, front), (x, y0)) if t > 0 else ((x, y0), (x, front))
            m.wall('lime:wall', a, b, z, z + 2.62, 0xfff8de)
        m.box('paintedWood:timber', (-2.319, front - .069, z - .157), (2.319, y0 + .076, z + .032), OAK)
        for i in range(-3, 4):
            x = i * .626
            m.box('paintedWood@yard:timber', (x - .087, front - .044, z - .286),
                  (x + .087, y0 + .026, z - .115), OAK, skip='tb')
        for x, width in windows:
            flower_box(m, x, front - .03, z + .646, width + .128)
    with m.at(0, y0 - .537, 14.56, tilt=math.pi / 2, scale=.596):
        horloge(m, gate=True)
    m.shed_roof('tiles@yard:roof', -2.342, 2.342, -3.985, y0, 15.602, 15.921, ROOF, eave=.172, verge=.096)
    m.box('paintedWood:timber', (-2.275, y0 - .265, 15.722), (2.275, y0 + .026, top), OAK)
    m.box('stone@far:trim', (x0 - .15, y0 - .48, top - .011), (x1 + .15, y1 + .15, top + .18), SAND)
    timbered(m, (x0, y0 - .462), (x1, y0 - .462), top + .173, top + .514, 0xffffff,
             gable=[(w / 2, top + 5.47)], braces=False, rails=False)
    m.wall(key, (x1, y1), (x0, y1), top + .173, top + .514, SAND, gable=[(w / 2, top + 5.47)])
    for h, width in [(top + 1.11, 1.061), (top + 2.722, .684)]:
        with m.at(0, y0 - .542, h):
            m.box('paintedWood:timber', (-width / 2 - .09, -.038, -.072),
                  (width / 2 + .09, .084, 1.061), OAK)
            sash(m, small(0, 0, width, .982), 0x896e43, (2, 2))
    with m.at(0, -.32, 0, turn=math.pi / 2):
        m.gable_roof('tiles@far:roof', -3.52, 3.52, x0, x1, top + .28, 5.28, ROOF,
                     eave=.376, verge=.364, thick=.1, ridge=.11)
    # The bell turret and its onion.
    with m.at(0, -0.3, top + 4.4):
        for a in range(8):
            t = a / 8 * math.tau + math.pi / 8
            m.beam('paintedWood@yard:timber', (0.62 * math.cos(t), 0.62 * math.sin(t), 0), (0.62 * math.cos(t), 0.62 * math.sin(t), 1.9), 0.11, 0.11, OAK, up=Vector((0, 1, 0)))
        m.lathe('lime@far:wall', [(0.74, 0), (0.74, 0.7)], 0xe9dcc4, sides=8, start=math.pi / 8)
        m.lathe('metal@far', [(0.95, 1.85), (0.8, 2.0), (0.62, 2.15), (0.66, 2.5), (0.5, 2.9), (0.2, 3.3), (0.06, 3.9), (0, 4.6)], 0x5d7a6e, sides=8, start=math.pi / 8)
        m.lathe('metal@yard', [(0.34, 0.85), (0.28, 1.05), (0.18, 1.45), (0, 1.55)], 0x6b6a46, sides=10)
    return m


def church():
    """Saint-Jacques of Hunawihr inside its hexagon of walls and round bastions."""
    m = Model('church', seed=1500, reach=4)
    m.cuts = [('z', [0.6, 2.5, 5, 8, 12, 16]), ('x', [-12, -6, 0, 6, 12]), ('y', [-3, 0, 3])]
    pale, key, roof = 0xf6e3c6, 'lime@far:wall', 'tiles@far:roof'
    pointed = lambda u, z, w=1.1, h=3.6: window(u, z, w, h, frame=0x6b6256, panes=(2, 5), arch=w * 0.62, trim=SAND, trim_key='stone@yard:trim', trim_width=0.22, reveal=0.4)
    # The nave, its ridge along x, and the many-sided choir.
    for a, b, o, g in (((-9, -5.6), (9, -5.6), [pointed(u, 3.2) for u in (3, 8.4, 13.8)], None), ((9, 5.6), (-9, 5.6), [pointed(u, 3.2) for u in (4, 9.6, 15)], None),
                       ((9, -5.6), (9, 5.6), [], [(5.6, 15.4)]), ((-9, 5.6), (-9, -5.6), [], [(5.6, 15.4)])):
        m.wall(key, a, b, -3, 8.2, pale, o, gable=g)
    m.gable_roof(roof, -9, 9, -5.6, 5.6, 8.2, 7.2, ROOF, eave=0.4, verge=0.1, thick=0.12, ridge=0.14)
    ring = [(9, -4), (13, -4), (16.2, -1.6), (16.2, 1.6), (13, 4), (9, 4)]
    for i in range(5):
        a, b = ring[i], ring[i + 1]
        m.wall(key, a, b, -3, 8.0, pale, [pointed(math.dist(a, b) / 2, 2.8, 1.0, 4.0)])
    peak = (12.6, 0, 13.6)
    grown = [(9, -4.4), (13.2, -4.4), (16.6, -1.8), (16.6, 1.8), (13.2, 4.4), (9, 4.4)]
    for i in range(5):
        a, b = grown[i], grown[i + 1]
        tip = [peak] if 0 < i < 4 else [peak, (9, 0, 13.6)] if i == 0 else [(9, 0, 13.6), peak]
        m.slab(roof, [(*a, 7.8), (*b, 7.8), *tip], 0.12, ROOF)
    for x, y, t in ((-4.5, -5.6, 0), (0.9, -5.6, 0), (6.3, -5.6, 0), (-4.5, 5.6, math.pi), (0.9, 5.6, math.pi), (6.3, 5.6, math.pi), (13, -4, 0.4), (16.2, -1.6, 1.2), (16.2, 1.6, 1.95), (13, 4, 2.75)):
        with m.at(x, y, 0, turn=t):
            m.mesh('stone:trim', [(-0.4, -1.3, -3), (0.4, -1.3, -3), (0.4, 0, -3), (-0.4, 0, -3), (-0.4, -1.1, 4.6), (0.4, -1.1, 4.6), (0.4, 0, 6.4), (-0.4, 0, 6.4)],
                   [(0, 1, 5, 4), (1, 2, 6, 5), (3, 0, 4, 7), (4, 5, 6, 7)], SAND)
    # The square tower was a keep in troubled times.
    tx, tw, top = -13.2, 4.1, 19.5
    belfry = lambda u: window(u, 15.1, 1.65, 2.85, frame=0x4a4036, panes=(2, 6), arch=0.88, trim=SAND, trim_key='stone@yard:trim', reveal=0.5)
    slit = lambda u, z: window(u, z, 0.4, 1.2, frame=0x4a4036, panes=(1, 2), reveal=0.4)
    corners = [(tx - tw, -tw), (tx + tw, -tw), (tx + tw, tw), (tx - tw, tw)]
    for i in range(4):
        m.wall('rubble@far:base', corners[i], corners[(i + 1) % 4], -3, top, 0xfff3e7,
               [belfry(4.1), slit(4.1, 6.0), slit(4.1, 9.3)] + ([door(4.1, 0, 1.5, 2.9, color=0xd9c7bc, trim=SAND, trim_key='stone@yard:trim', arch=0.9)] if i == 3 else []))
    for x, y in corners:
        for i in range(24):
            sx, sy = (0.95, 0.63) if i % 2 else (0.63, 0.95)
            x0, y0 = x - sx + 0.04 if x > tx else x - 0.04, y - sy + 0.04 if y > 0 else y - 0.04
            m.box('stone@yard:trim', (x0, y0, 0.8 * i), (x0 + sx, y0 + sy, 0.8 * i + 0.786), 0xd7a086, skip='td')
    for z in (5, 10.6, top - 0.3):
        m.box('stone@far:trim', (tx - tw - 0.12, -tw - 0.12, z), (tx + tw + 0.12, tw + 0.12, z + 0.26), SAND)
    m.hip_roof(roof, tx - tw, tx + tw, -tw, tw, top, 8.73, 0xb69e8a, eave=0.35, thick=0.12, ridge=0.12)
    m.beam('metal@yard', (tx, 0, top + 8.6), (tx, 0, top + 10.48), 0.08, 0.08, 0x2c2a28, up=Vector((0, 1, 0)))
    m.beam('metal@yard', (tx - 0.5, 0, top + 9.92), (tx + 0.5, 0, top + 9.92), 0.08, 0.08, 0x2c2a28)
    for i in range(4):  # clock faces
        with m.at(tx, 0, 0, turn=i * math.pi / 2):
            with m.at(0, -tw - 0.04, 12.6, tilt=math.pi / 2):
                horloge(m)
    # The hexagon with a half-round bastion on every corner.
    hexagon = [(25 * math.cos(math.radians(a)) + 1, 20 * math.sin(math.radians(a))) for a in range(0, 360, 60)]
    m.poly('leaf@yard', [(x, y, -0.19) for x, y in hexagon], 0x999760)
    for i in range(6):
        a, b = hexagon[i], hexagon[(i + 1) % 6]
        opening = [hole(math.dist(a, b) / 2, -0.4, 2.6, 3.2, True, reveal=0.7, jamb='stone:trim')] if i == 4 else []
        if opening:
            with m.at(1, a[1], -0.4):
                parvis(m, opening[0])
        m.wall('rubble@far:base', a, b, -7, 3.6, 0xffe6d3, opening)
        with m.along(a, b):
            m.box('rubble@far:base', (0, 0, 3.0), (math.dist(a, b), 0.8, 3.75), SAND, skip='lrd')
            m.box('stone@yard:trim', (-0.08, -0.099, 3.74), (math.dist(a, b) + 0.08, 0.87, 3.917), 0xdcae97, skip='lr')
            m.poly('rubble@far:base', [(0, 0.8, -1), (0, 0.8, 3.0), (math.dist(a, b), 0.8, 3.0), (math.dist(a, b), 0.8, -1)] if not opening else
                   [(0, 0.8, 3.0), (0, 0.8, 3.01), (math.dist(a, b), 0.8, 3.01), (math.dist(a, b), 0.8, 3.0)], SAND)
        x, y = a
        with m.at(x, y, 0, turn=math.atan2(y, x - 1)):
            m.lathe('rubble@far:base', [(3.5, -7), (3.1, 3.4), (3.3, 3.5), (3.3, 3.8), (2.6, 3.8), (2.6, 1.2)], 0xffe6d3, sides=14, arc=math.radians(230), start=-math.radians(115))
            for k in (-0.8, 0, 0.8):
                with m.at(3.14 * math.cos(k), 3.14 * math.sin(k), 1.3, turn=k + math.pi / 2):
                    m.box('metal@yard', (-0.12, -0.03, 0), (0.12, 0.1, 0.9), 0x14110e, skip='bd')
    return m


def castle():
    """One of the three castles of Ribeauvillé, a keep and a roofless hall."""
    m = Model('castle', seed=9, reach=5)
    m.cuts = [('z', [1, 4, 8, 12, 16])]
    key, tone = 'rubble@far:base', 0xf6dcc0
    slit = lambda u, z: window(u, z, 0.7, 1.7, frame=0x2c241c, panes=(1, 1), arch=True, reveal=0.8)
    corners = [(-5, -5), (5, -5), (5, 5), (-5, 5)]
    for i in range(4):
        broken = [(8.2, 24.5), (6.4, 25.2), (5.0, 22.8), (3.4, 25.4), (1.4, 24.0)] if i % 2 else [(9, 24.2), (6, 23.4), (4.2, 25.0), (2, 24.8)]
        m.wall(key, corners[i], corners[(i + 1) % 4], -8, 23.5, tone, [slit(5, 9), slit(5, 17)], gable=broken, reveal=0.9)
    hall = [(9, -7), (27, -7), (27, 6), (9, 6)]
    for i in range(4):
        length = math.dist(hall[i], hall[(i + 1) % 4])
        jag = [(length - 1.5, 13 + i), (length * 0.72, 11.2), (length * 0.5, 13.4), (length * 0.3, 9.0), (1.2, 12.4)]
        windows = [slit(length * k, 5.6) for k in ((0.2, 0.4, 0.6, 0.8) if length > 15 else (0.33, 0.66))]
        m.wall(key, hall[i], hall[(i + 1) % 4], -8, 11.5, tone, windows, gable=jag, reveal=0.8)
    ring = [(-14, -13), (12, -17), (33, -11), (35, 9), (12, 16), (-12, 12)]
    for i in range(6):
        a, b = ring[i], ring[(i + 1) % 6]
        length = math.dist(a, b)
        m.wall(key, a, b, -12, 3.2, tone, gable=[(length * 0.8, 4.4), (length * 0.55, 2.6), (length * 0.25, 4.8)])
    return m


def nest():
    """A stork's nest on its iron wheel, with both birds at home."""
    m = Model('nest', seed=66, reach=0.6, crease=60)
    rng = m.random
    m.tube('metal@yard', [(0, 0, -1.6), (0, 0, 0)], 0.05, 0x2c2a28, sides=6)
    for i in range(150):
        a, z = rng.random() * math.tau, rng.uniform(0, 0.42)
        r = 0.62 + z * 0.25
        p = Vector((math.cos(a) * r, math.sin(a) * r, z))
        d = Vector((-math.sin(a), math.cos(a), rng.uniform(-0.25, 0.25))) * rng.uniform(0.25, 0.5)
        m.beam('boards@yard', p - d, p + d, 0.026, 0.026, shade(rgb(0xb39a7e), rng.uniform(0.6, 1.1)))
    m.lathe('boards@yard', [(0.2, 0.02), (0.62, 0.05), (0.7, 0.36), (0, 0.32)], 0x8a7355, sides=12)
    for x, y, turn, high in ((0.22, 0.1, 0.6, 1.0), (-0.28, -0.12, 2.9, 0.72)):
        with m.at(x, y, 0.32, turn=turn, scale=0.95):
            white, black, red = 0xf6f4ee, 0x1a1a1c, 0xc8401f
            for s in (-1, 1):
                m.tube('metal@yard', [(0, s * 0.05, 0), (0, s * 0.05, 0.42 * high)], 0.011, red, sides=4, caps=False)
            z = 0.42 * high
            m.tube('metal@yard', [(-0.42, 0, z + 0.02), (-0.2, 0, z + 0.1), (0.05, 0, z + 0.16), (0.2, 0, z + 0.27)], [0.02, 0.13, 0.15, 0.06], [black, mix(rgb(black), rgb(white), 0.5), white, white], sides=8)
            m.tube('metal@yard', [(0.2, 0, z + 0.26), (0.27, 0, z + 0.42), (0.24, 0, z + 0.58), (0.3, 0, z + 0.66)], [0.055, 0.035, 0.032, 0.045], white, sides=6)
            m.tube('metal@yard', [(0.33, 0, z + 0.66), (0.56, 0, z + 0.58)], [0.02, 0.004], red, sides=5)
    return m


def calvary():
    """A sandstone wayside cross at the edge of the vines."""
    m = Model('calvary', seed=3)
    m.box('stone', (-0.75, -0.6, -0.8), (0.75, 0.6, 0.22), SAND, bevel=0.03)
    m.box('stone', (-0.42, -0.34, 0.2), (0.42, 0.34, 1.35), SAND, bevel=0.03)
    m.box('stone', (-0.52, -0.42, 1.35), (0.52, 0.42, 1.5), SAND, bevel=0.03)
    m.box('stone', (-0.11, -0.1, 1.5), (0.11, 0.1, 3.7), SAND, bevel=0.02)
    m.box('stone', (-0.62, -0.1, 2.95), (0.62, 0.1, 3.17), SAND, bevel=0.02)
    m.tube('metal', [(0, -0.13, 2.25), (0, -0.16, 2.7), (0, -0.14, 3.02)], [0.05, 0.09, 0.07], 0x8b8577, sides=6)
    for s in (-1, 1):
        m.tube('metal', [(0, -0.14, 3.0), (s * 0.45, -0.13, 3.08)], [0.05, 0.03], 0x8b8577, sides=5)
    return m


MODELS = [breadbasket, espalier, handcart, orchard, pitchers, lambda: house('houseA', 3, 8.2, 9.5, 3, None, 0x4c6a3c, oriel=True), lambda: house('houseB', 5, 6.6, 9.0, 3, None, 0x7a3a2c, clip=0, stone_ground=False),
          lambda: house('houseC', 8, 11.0, 8.2, 2, None, 0x3f5f78, gable_front=False), lambda: house('houseD', 12, 7.4, 10.5, 4, None, None, arch=False, stone_ground=False),
          dolder, church, castle, nest, calvary, fontaine, cellier, pressoir, reposoir, terrace, terrace_far, rosier, tonneau, lavoir, kougelhopf, wash_basket, sill_flowers]
