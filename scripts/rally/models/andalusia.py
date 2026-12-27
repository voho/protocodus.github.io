"""Zahara de la Sierra: the white village, its church, the Nasrid keep on the
crag, a farm between the olives and the dry-country plants of the verge."""
from mediterranean import *

WHITE, IRON = 0xfffdf6, 0x2a2725
WOODS = (0x6a452b, 0x4b3324, 0x3f5a49)


def spray(m, pos, radius, count, bloom, *, slot='', flowers=0.36):
    """Folded leaves and the coloured bracts of a little flowering spray."""
    rng = m.random
    for i in range(count):
        a, t = i * 2.4, rng.uniform(-0.67, 1)
        tip = Vector((math.cos(a), math.sin(a), t)).normalized()
        across = Vector((-math.sin(a), math.cos(a), 0))
        centre = Vector(pos) + tip * (radius * rng.uniform(0.42, 0.88))
        flower = rng.random() < flowers and t > -0.5
        color = bloom if flower else rng.choice([0x799142, 0x416331, 0x577532])
        size = min(0.118, radius * 0.49) * rng.uniform(0.8, 1.2)
        wing = across * size * 0.76 + UP * (0.32 * size)
        end = centre + tip * size + UP * (0.28 * size)
        m.mesh('metal@near' + (slot if flower else ''), [centre - tip * size, centre + wing, end, centre - wing],
               [(0, 1, 2), (0, 2, 3)], shade(rgb(color), rng.uniform(0.81, 1.11)), uvs=[(0, 0)] * 4)


def geranium(m, x, y, z, bloom, size=1.0, clay=0xb76140):
    """A rolled lip of glazed clay around the soil beneath each plant."""
    with m.at(x, y, z, scale=size):
        m.lathe('metal@near', [(0, 0), (0.105, 0), (0.148, 0.19), (0.17, 0.19), (0.17, 0.235), (0, 0.224)],
                [clay, clay, clay, clay, clay, 0x3e3223], sides=8)
        spray(m, (0, 0, 0.31), 0.21, 22, bloom)


def lantern(m, x, y, z):
    """A wrought iron wall lamp with a square hood and frosted glass."""
    key = 'metal@near'
    with m.at(x, y, z):
        m.box(key, (-0.065, -0.055, -0.06), (0.065, 0, 0.2), IRON)
        m.tube(key, [(0, 0, 0.15), (0, -0.15, 0.26), (0, -0.37, 0.25), (0, -0.37, 0.15)], 0.022, IRON, sides=5)
        with m.at(0, -0.37, 0):
            m.lathe(key, [(0, -0.46), (0.05, -0.36), (0.17, -0.32), (0.17, -0.28)], IRON, sides=4, start=math.pi / 4)
            m.lathe(key, [(0.23, -0.025), (0.22, 0.012), (0.055, 0.105), (0.028, 0.19), (0, 0.19)], IRON, sides=4, start=math.pi / 4)
            m.lathe(key, [(0.147, -0.29), (0.19, 0)], 0xe9d9a8, sides=4, start=math.pi / 4)
            for sx in (-1, 1):
                for sy in (-1, 1):
                    m.tube(key, [(0.104 * sx, 0.104 * sy, -0.3), (0.135 * sx, 0.135 * sy, 0)], 0.017, IRON, sides=4)


def creeper(m, x, y, z, reach):
    """Bougainvillea trained along a balcony, with a few descending shoots."""
    with m.at(x, y, z):
        for i, origin in enumerate([0, reach * 0.4, reach * 0.87]):
            drop = [0.85, 0.48, 1.27][i]
            branch = [(origin, -0.06, 0), (origin + 0.12, -0.21, -drop * 0.4), (origin - 0.08, -0.19, -drop)]
            m.tube('metal@near', branch, [0.025, 0.02, 0.008], 0x584529, sides=4)
            for j in range(5):
                t = j / 5
                spray(m, (origin + math.sin(4 * t) * 0.14, -0.19, -drop * t), 0.28 - 0.13 * t, 14, WHITE, slot=':bloom')
        for i in range(9):
            spray(m, (reach * i / 8, -0.12, 0.16 + math.sin(i) * 0.11), 0.31, 16, WHITE, slot=':bloom', flowers=0.52)


def sunshade(m, x, y, z, width):
    """A striped canvas awning with a scalloped valance and folding arms."""
    with m.at(x, y, z):
        for x0 in (-width * 0.46, width * 0.46):
            m.tube('metal@near', [(x0, 0, -0.15), (x0, -0.55, -0.46), (x0, -1.02, -0.4)], 0.019, IRON, sides=5)
        strips = 11
        for i in range(strips):
            a = width * (i / strips - 0.5)
            b = a + width / strips
            key = 'metal@near:canvas' if i % 2 == 0 else 'metal@near'
            m.poly(key, [(a, 0, 0), (a, -1.06, -0.4), (b, -1.06, -0.4), (b, 0, 0)], WHITE)
            m.poly(key, [(a, -1.06, -0.4), (a, -1.06, -0.52), ((a + b) / 2, -1.06, -0.57), (b, -1.06, -0.52), (b, -1.06, -0.4)], WHITE)


def casa(name, seed, w, floors, roof='gable', balconies=(), wood=0, plinth=0xe5dccb, arch=False, extra=None):
    """A white house. Balconies are (floor, bay) pairs."""
    m = Model(name, seed=seed, reach=1.8)
    d, top = 7.2, 2.9 * floors + 0.35
    m.cuts = [('z', [0.5, 1.5] + [2.9 * i + 0.3 for i in range(1, floors)])]
    n = 2 if w < 7.5 else 3
    bays = [w * (i + 0.5) / n for i in range(n)]
    brown, front = WOODS[wood], []
    for f in range(floors):
        for i, u in enumerate(bays):
            if f == 0 and i == 0:
                front.append(door(u, 0, 1.15, 2.25, color=brown, trim=0xe3d3b4, trim_width=0.15, arch=True if arch else None, planks=6))
            elif (f, i) in balconies:
                front.append(window(u, 2.9 * f + 0.12, 1.05, 2.15, frame=brown, panes=(2, 4), trim=WHITE))
            else:
                small = f == floors - 1 and floors > 2
                front.append(window(u, 2.9 * f + (1.35 if small else 0.95), 0.75 if small else 0.95, 0.75 if small else 1.3, frame=brown, panes=(2, 2), sill=0xc98f63 if f else WHITE))
    back = [window(u, 2.9 * f + 1.0, 0.8, 1.1, frame=brown, panes=(2, 2)) for f in range(floors) for u in bays[1:]]
    side = [window(d * 0.62, 2.9 * f + 1.1, 0.7, 0.9, frame=brown, panes=(2, 2)) for f in range(1, floors)]
    sides(m, 'lime:wall', -w / 2, w / 2, -d / 2, d / 2, -4, top, WHITE, gable=1.05 if roof == 'gable' else None, front=front, back=back, right=side, left=side)
    if roof == 'gable':
        tiled_gable(m, -w / 2, w / 2, -d / 2, d / 2, top, 1.05, eave=0.32, verge=0.08, genoise=WHITE)
    elif roof == 'hip':
        tiled_hip(m, -w / 2, w / 2, -d / 2, d / 2, top, 1.15, eave=0.32)
    else:  # a flat terrace behind a parapet
        for x0, x1, y0, y1 in ((-w / 2, w / 2, -d / 2, -d / 2 + 0.22), (-w / 2, w / 2, d / 2 - 0.22, d / 2), (-w / 2, -w / 2 + 0.22, -d / 2, d / 2), (w / 2 - 0.22, w / 2, -d / 2, d / 2)):
            m.box('lime:wall', (x0, y0, top), (x1, y1, top + 0.95), WHITE, skip='d')
        m.box('paving', (-w / 2, -d / 2, top - 0.1), (w / 2, d / 2, top + 0.05), 0xc78d6b, skip='dlrfb')
        sides(m, 'lime:wall', w / 2 - 2.6, w / 2 - 0.25, 0.4, d / 2 - 0.25, top, top + 2.3, WHITE, front=[door(1.2, 0.05, 0.85, 1.9, color=brown)])
        m.shed_roof('barrel:roof', w / 2 - 2.6, w / 2 - 0.25, 0.4, d / 2 - 0.25, top + 2.3, top + 2.6, TILE, eave=0.2, verge=0.12)
    m.box('lime:base', (-w / 2 - 0.02, -d / 2 - 0.02, -4), (w / 2 + 0.02, d / 2 + 0.02, 0.0), plinth, skip='td')
    for a, b in ((-w / 2 - 0.02, -w / 2 + bays[0] - 0.75), (-w / 2 + bays[0] + 0.75, w / 2 + 0.02)):
        m.box('lime:base', (a, -d / 2 - 0.03, 0), (b, -d / 2 + 0.05, 0.62), plinth, skip='bd')
    for f, i in balconies:
        x = -w / 2 + bays[i]
        balcony(m, x, 2.9 * f + 0.12, 1.75, IRON, 0.6, -d / 2)
        for k in range(3):
            geranium(m, x - 0.6 + k * 0.6, -d / 2 - 0.52, 2.9 * f + 0.12, bloom=(0xc4202c, 0xd84a78, 0xe8e2dc)[k], size=0.9)
    for i, u in enumerate(bays[1:], 1):  # window grilles on the street
        grille(m, -w / 2 + u, 0.95, 1.05, 1.35, IRON, -d / 2)
        if (i + seed) % 2:
            geranium(m, -w / 2 + u + 0.85, -d / 2 - 0.12, 1.5, bloom=0xc4202c, clay=0x3f63a8, size=0.8)
            geranium(m, -w / 2 + u + 0.85, -d / 2 - 0.12, 2.05, bloom=0xd84a78, clay=0x3f63a8, size=0.8)
    if name in ('casaA', 'casaC', 'casaE'):
        lantern(m, -w / 2 + bays[0] + 1.04, -d / 2, 2.33)
    if name == 'casaB':
        creeper(m, -0.85, -d / 2 - 0.53, 3.55, 1.76)
    if name == 'casaD':
        with m.at(-w / 2 + 0.44, -d / 2 - 0.074, 0):
            m.tube('metal@near', [(0, 0, -0.38), (0.06, 0, 1.04), (-0.10, 0, 2.48),
                                  (0, 0, 3.0), (1.52, 0, 3.06), (2.5, 0, 3.1)],
                   [0.048, 0.042, 0.038, 0.035, 0.028, 0.014], 0x533e2a, sides=5)
        creeper(m, -w / 2 + 0.44, -d / 2, 3.0, 2.52)
    if name == 'casaE':
        sunshade(m, -w / 2 + bays[1], -d / 2, 2.77, 2.24)
    if name in ('casaA', 'casaB', 'casaD'):
        with m.at(-w / 2 + bays[-1], -d / 2, 3.85):
            shutters(m, {'w': 0.95, 'h': 1.3}, WHITE)
    chimney(m, w * 0.2, 1.3, top + (0.3 if roof != 'flat' else 0), 1.6, color=WHITE, key='lime:wall')
    if extra:
        extra(m, w, d, top)
    return m


def church():
    """Santa María de la Mesa: an ochre and white baroque front with a bell gable."""
    m = Model('church', seed=2, reach=3)
    m.cuts = [('z', [0.6, 2.4, 5, 8]), ('y', [-5, 0, 5, 10])]
    ochre, top = 0xe6b565, 9.2
    with m.at(0, 0, 0, turn=math.pi / 2):  # the ridge runs back from the front
        sides(m, 'lime@far:wall', -9, 11, -5.2, 5.2, -5, top, WHITE, gable=2.0,
              back=[window(u, 5.4, 1.0, 1.8, frame=0x6a5a48, panes=(2, 3), arch=True) for u in (4, 9, 14)],
              front=[window(u, 5.4, 1.0, 1.8, frame=0x6a5a48, panes=(2, 3), arch=True) for u in (4, 9, 14)])
        m.gable_roof('barrel@far:roof', -9, 11, -5.2, 5.2, top, 2.0, TILE, eave=0.35, verge=0.1, thick=0.12, ridge=0.13)
    outline = [(-5.4, -5), (5.4, -5), (5.4, 8.4), (4.2, 8.8), (3.7, 10.4), (2.0, 11.4), (-2.0, 11.4), (-3.7, 10.4), (-4.2, 8.8), (-5.4, 8.4)]
    with m.at(0, -9.5, 0):
        m.extrude('lime@far:front', outline, 0.7, ochre)
        for x in (-4.9, -2.3, 2.3, 4.9):
            m.box('lime:trim', (x - 0.36, -0.2, -5), (x + 0.36, 0, 7.6), WHITE)
            m.box('lime:trim', (x - 0.48, -0.32, 7.6), (x + 0.48, 0, 7.9), WHITE)
        m.box('lime:trim', (-5.6, -0.4, 7.9), (5.6, 0, 8.3), WHITE)
        d = door(0, 0, 2.2, 3.7, color=0x5a3b26, trim=WHITE, trim_key='lime:trim', trim_width=0.4, arch=True, planks=9)
        with m.at(0, -0.06, 0):
            d['build'](m, d); d['front'](m, d)
        w = window(0, 5.1, 1.3, 1.8, frame=0x6a5a48, panes=(2, 3), trim=WHITE, trim_key='lime:trim', trim_width=0.25, arch=True)
        with m.at(0, -0.08, 5.1):
            w['build'](m, w); w['front'](m, w)
        # Bell gable with three arches.
        bells = [arched(x, z, 1.1, 1.9) for x, z in ((-1.1, 12.0), (1.1, 12.0), (0, 14.7))]
        gable = [(-2.3, 11.4), (2.3, 11.4), (2.3, 14.2), (1.1, 14.6), (1.1, 16.8), (0, 17.7), (-1.1, 16.8), (-1.1, 14.6), (-2.3, 14.2)]
        m.fill('lime@far:wall', [[(x, 0, z) for x, z in gable]] + [[(x, 0, z) for x, z in b] for b in bells], WHITE)
        m.fill('lime@far:wall', [[(x, 0.7, z) for x, z in reversed(gable)]] + [[(x, 0.7, z) for x, z in reversed(b)] for b in bells], WHITE)
        for loop, out in [(gable, 1)] + [(b, -1) for b in bells]:
            for i, (x, z) in enumerate(loop):
                x2, z2 = loop[(i + 1) % len(loop)]
                quad = [(x, 0, z), (x, 0.7, z), (x2, 0.7, z2), (x2, 0, z2)]
                m.poly('lime@far:wall', quad if out > 0 else quad[::-1], WHITE)
        for x, z in ((-1.1, 12.5), (1.1, 12.5), (0, 15.2)):
            with m.at(x, 0.35, z):
                m.lathe('metal@yard', [(0.42, 0), (0.33, 0.25), (0.24, 0.7), (0, 0.85)], 0x6b6a46, sides=12)
        m.beam('metal@yard', (0, 0.35, 17.6), (0, 0.35, 19.2), 0.08, 0.08, IRON, up=Vector((0, 1, 0)))
        m.beam('metal@yard', (-0.45, 0.35, 18.7), (0.45, 0.35, 18.7), 0.08, 0.08, IRON)
    m.box('stone:steps', (-3.6, -11.6, -4), (3.6, -9.5, 0.0), 0xe6dccb, skip='d')
    for side in (-1, 1):
        lantern(m, 3.42 * side, -9.51, 2.76)
        geranium(m, 2.82 * side, -10.47, 0, 0xc92244, size=1.88)
    return m


def fountain(m):
    """Octagonal dressed-stone basin and a tiled middle course, seen over the rail."""
    key, clay = 'stone@yard', 0xd8c6a9
    start = math.pi / 8
    m.lathe(key, [(1.26, -0.02), (1.26, 0.13), (1.12, 0.15), (1.10, 0.54), (1.20, 0.56),
                  (1.20, 0.68), (0.99, 0.68), (0.99, 0.50)], clay, sides=8, start=start)
    m.lathe('metal@near', [(1.005, 0.54), (0, 0.54)], 0x528883, sides=8, start=start)
    for i in range(8):
        with m.at(turn=i * math.pi / 4):
            m.box('metal@near', (-0.422, -1.046, 0.19), (0.422, -1.02, 0.50), WHITE)
            for x in (-0.28, 0, 0.28):
                m.poly('metal@near', [(x - 0.13, -1.051, 0.34), (x, -1.051, 0.205),
                                      (x + 0.13, -1.051, 0.34), (x, -1.051, 0.475)], 0x315b77)
    m.lathe(key, [(0.33, 0.46), (0.3, 0.74), (0.24, 0.77), (0.19, 1.17), (0.31, 1.19),
                  (0.31, 1.25), (0.48, 1.33), (0.56, 1.46), (0.56, 1.52), (0.49, 1.52),
                  (0.42, 1.41), (0.13, 1.41), (0.09, 1.81), (0.17, 1.95), (0.08, 2.10), (0, 2.14)], clay)
    for i in range(4):
        with m.at(turn=i * math.pi / 2):
            m.tube('metal@near', [(0, -0.15, 1.07), (0, -0.29, 1.07), (0, -0.33, 1.03)], 0.034, 0x6a5437)
            m.tube('metal@near', [(0, -0.33, 1.03), (0, -0.45, 0.90), (0, -0.57, 0.54)], 0.016, 0xb9d8d1, sides=4)


def plaza():
    """A level shelf beside the church, raised over the downhill side of the street."""
    m = Model('plaza', seed=48, reach=2.2)
    for i in range(4):
        back = -11.59 - i * 0.32
        m.box('stone', (-3.55, back - 0.33, -2.0), (3.55, back, -0.155 * (i + 1)), 0xe9decd, skip='d')
    m.box('rubble', (3.51, -11.71, -3.2), (10.45, -7.3, -0.65), 0xddd0b5, skip='td')
    m.box('paving', (3.51, -11.78, -0.66), (10.5, -7.26, -0.47), 0xf2e5d0, skip='d')
    with m.at(7.81, -9.49, -0.47):
        fountain(m)

    # Open railings between white piers and a terracotta coping.
    for x, y, angle, bays in [(4.02, -11.56, 0, 3), (10.26, -11.56, math.pi / 2, 2), (10.26, -7.40, math.pi, 2)]:
        with m.at(x, y, -0.47, turn=angle):
            for i in range(bays):
                with m.at(i * 2.08):
                    m.box('lime', (-0.18, -0.18, -0.01), (0.18, 0.18, 0.92), WHITE, skip='td')
                    m.box('stone', (-0.215, -0.215, 0.90), (0.215, 0.215, 0.99), 0xb7744f)
                    m.box('lime', (0.18, -0.12, -0.01), (1.90, 0.12, 0.21), WHITE, skip='d')
                    m.box('metal@near', (0.18, -0.033, 0.81), (1.90, 0.033, 0.86), IRON)
                    for j in range(9):
                        u = 0.32 + j * 0.18
                        m.box('metal@near', (u - 0.014, -0.015, 0.21), (u + 0.014, 0.015, 0.81), IRON, skip='td')
                    if (i + bays) % 2:
                        geranium(m, 0, 0, 0.99, bloom=0xd32252, size=1.28)
    return m


def limestone():
    """The broken limestone spine beneath the Torre del Homenaje.

    The survey smooths away the last steep pitch. The rock is measured down
    from the castle yard, with the longer spur running back into the hillside.
    """
    from mathutils import noise

    m = Model('limestone', seed=84, reach=8, ao=0.86, ground=False, crease=46)
    stone, sun, iron = rgb(0xbfb8ab), rgb(0xffefd9), rgb(0xd2a379)

    def spur(x, y, z, width, depth, drop, lean, tilt, sides=12, steps=6):
        verts, faces, colors = [], [], []
        # Fissures run up the whole face and weathering follows the dipping beds.
        radius = [m.random.uniform(0.82, 1.08) for _ in range(sides)]
        for j in range(steps + 1):
            t = j / steps
            h = z - drop * t
            for i, r in enumerate(radius):
                a = i * math.tau / sides
                lip = math.sin(1.7 * h + 0.3 * x + 0.15 * y)
                k = r * (0.4 + 0.57 * t ** 0.45 + 0.04 * lip + m.random.uniform(-0.09, 0.08))
                u, v = width * k * math.cos(a), depth * k * math.sin(a)
                p = Vector((x + u + lean * t, y + v + tilt * t, h + 0.22 * u + m.random.uniform(-1.5, 1.5)))
                verts.append(p)
                tone = mix(stone, sun, 0.5 + 0.45 * noise.noise(p * 0.11))
                colors.append(shade(mix(tone, iron, max(0, 0.32 * lip)), 0.93 + 0.42 * noise.noise(p * 0.4)))
                if j:
                    b, n = j * sides + i, j * sides + (i + 1) % sides
                    faces.append((b, n, n - sides, b - sides))
        verts.append((x, y, z + 0.3))
        colors.append(sun)
        faces.extend((i, (i + 1) % sides, len(verts) - 1) for i in range(sides))
        m.mesh('rock@far', verts, faces, colors)

    # Central mass, then the individual teeth that stand proud of its flanks.
    spur(1, 0, -2, 52, 34, 78, 13, 1, 24, 9)
    spur(35, 3, -9, 40, 30, 55, 18, 8, 16)
    for x, y, z, w, d, lean, tilt in [
            (-17, 0, -4, 12, 17, -10, 0), (-9, -9, -8, 12, 10, -5, -12),
            (8, -8, -5, 14, 11, 5, -14), (22, -9, -9, 9, 13, 12, -16),
            (33, -10, -12, 13, 11, 12, -15), (43, -6, -13, 11, 15, 15, -12),
            (-6, 9, -5, 13, 11, -4, 12), (8, 11, -9, 11, 13, 4, 12),
            (23, 12, -11, 14, 11, 7, 14), (42, 15, -17, 16, 13, 12, 15)]:
        spur(x, y, z, w, d, 74 if x < 12 else 58, lean, tilt)

    # Low evergreen scrub rooted in pockets of the outcrop. Project the
    # roots onto the final overlapping teeth, avoiding the castle yard.
    rock = m.part('rock@far')
    rock.normal_update()
    cliff = BVHTree.FromBMesh(rock)
    rng = m.random
    for _ in range(94):
        x, y = rng.uniform(-25, 55), rng.uniform(-22, 23)
        if abs(x) < 19 and abs(y) < 7:
            continue
        p, normal, _, _ = cliff.ray_cast(Vector((x, y, 16)), -UP)
        if p is None or p.z < -39 or normal.z < 0.21:
            continue
        for j in range(3):
            a = 2.4 * j
            r = rng.uniform(0.55, 1.38)
            centre = p + Vector((math.cos(a), math.sin(a), 0.38)) * (0.68 * r)
            tone = rgb(rng.choice((0x636531, 0x4d5429, 0x84864d, 0x616d39)))
            verts = [centre + Vector((math.cos(i * math.tau / 5), math.sin(i * math.tau / 5),
                                     rng.uniform(-0.15, 0.23))) * r for i in range(5)]
            verts.extend((centre + UP * 0.84 * r, p - UP * 0.28))
            faces = [(i, (i + 1) % 5, 5) for i in range(5)] + [((i + 1) % 5, i, 6) for i in range(5)]
            m.mesh('leaf@far', verts, faces, [tone] * 5 + [shade(tone, 1.34), shade(tone, 0.42)],
                   uvs=[(0, 0)] * 7)
    return m


def keep():
    """Torre del Homenaje, the weathered keep above the village."""
    m = Model('keep', seed=33, reach=3)
    m.cuts = [('z', [0.5, 2, 4, 6, 8, 10, 12]), ('x', [-4, -1.3, 1.3, 4]), ('y', [-2, 0, 2])]
    tan, top = 0xfff2dc, 13.5
    slit = lambda u, z, w=0.8, h=1.5: window(u, z, w, h, frame=0x3a3028, panes=(1, 1), reveal=0.7, arch=True)
    sides(m, 'rubble@far:wall', -6.2, 6.2, -4, 4, -4, top, tan, front=[door(6.2, 0.1, 1.4, 2.7, color=0x4b3324, trim=0xe8d6b4, trim_key='stone@yard:trim', arch=True), slit(3.2, 6), slit(9.2, 6), slit(6.2, 9.6)],
          right=[slit(4, 6), slit(4, 9.8)], back=[slit(3.2, 6), slit(9.2, 6), slit(6.2, 9.6)], left=[slit(4, 6), slit(4, 9.8)])
    for x in (-6.2, 6.2):  # dressed corners
        for y in (-4, 4):
            for i in range(22):
                s, t = (0.55, 0.9) if i % 2 else (0.9, 0.55)
                a, b = x - math.copysign(s, x), y - math.copysign(t, y)
                m.box('stone@yard:trim', (min(a, x) - (0.03 if x < 0 else 0), min(b, y) - (0.03 if y < 0 else 0), i * 0.61),
                      (max(a, x) + (0.03 if x > 0 else 0), max(b, y) + (0.03 if y > 0 else 0), i * 0.61 + 0.58), 0xe8d6b4, skip='td')
    m.box('paving', (-6, -3.8, top - 0.3), (6, 3.8, top - 0.2), 0xd8c4a6, skip='dlrfb')
    n = 0
    for (ax, ay), (bx, by) in (((-6.2, -4), (6.2, -4)), ((6.2, -4), (6.2, 4)), ((6.2, 4), (-6.2, 4)), ((-6.2, 4), (-6.2, -4))):
        length = math.dist((ax, ay), (bx, by))
        for i in range(int(length / 1.5) + 1):
            t = i * 1.5 / length
            x, y = ax + (bx - ax) * t, ay + (by - ay) * t
            n += 1
            high = 1.15 if n % 5 else 0.5  # some merlons have crumbled
            m.box('rubble@far:wall', (max(-6.2, x - 0.42), max(-4, y - 0.42), top - 0.2), (min(6.2, x + 0.42), min(4, y + 0.42), top + high), tan, skip='d')
    # What is left of the curtain wall.
    for x0, x1, y, h in ((-19, -6.2, 1.5, 3.2), (6.2, 14, -1.0, 2.4), (14.6, 21, -2.6, 1.6)):
        steps = 6
        for i in range(steps):
            a, b = x0 + (x1 - x0) * i / steps, x0 + (x1 - x0) * (i + 1) / steps
            m.box('rubble@far:wall', (a, y - 0.55, -5), (b, y + 0.55, h * (0.75 + 0.5 * m.random.random())), tan, skip='d')
    return m


def cortijo():
    """A white farm around a yard, with a gate tower and an olive mill."""
    m = Model('cortijo', seed=18)
    m.cuts = [('z', [0.5, 1.6, 3.2]), ('x', [-9, -5, 5, 9]), ('y', [-6, 0, 6])]
    green = WOODS[2]
    def wing(x0, x1, y0, y1, top, along, **openings):
        with m.at((x0 + x1) / 2, (y0 + y1) / 2, 0, turn=0 if along == 'x' else math.pi / 2):
            a, b = ((x1 - x0) / 2, (y1 - y0) / 2) if along == 'x' else ((y1 - y0) / 2, (x1 - x0) / 2)
            sides(m, 'lime:wall', -a, a, -b, b, -2, top, WHITE, gable=1.1, **openings)
            tiled_gable(m, -a, a, -b, b, top, 1.1, eave=0.3, verge=0.08)
            m.box('lime:base', (-a - 0.03, -b - 0.03, -2), (a + 0.03, b + 0.03, 0.75), 0xd99a4e, skip='td')
    win = lambda u, z=1.1, h=1.1: window(u, z, 0.8, h, frame=green, panes=(2, 2), sill=0xc98f63)
    wing(-13, 13, 5, 11.4, 5.6, 'x', front=[win(3, 3.4), win(8, 3.4), win(13, 3.4), win(18, 3.4), win(23, 3.4), door(13, 0, 1.4, 2.4, color=green, trim=0xd99a4e), win(6), win(19)],
         back=[win(4, 3.4), win(13, 3.4), win(22, 3.4)], right=[win(3.2, 3.4)], left=[win(3.2, 3.4)])
    wing(-13, -7.6, -9, 5, 3.5, 'y', front=[door(4, 0, 2.2, 2.4, color=green, planks=8), win(10.5)], back=[win(4), win(10)], left=[win(2.7)], right=[])
    wing(7.6, 13, -9, 5, 3.5, 'y', back=[door(4, 0, 2.2, 2.4, color=green, planks=8), win(10)], front=[win(4), win(10)], left=[win(2.7)], right=[])
    gate = [(-7.6, -2), (7.6, -2), (7.6, 2.8), (2.4, 2.8), (2.4, 4.9), (1.2, 5.3), (0.95, 6.9), (0, 7.5), (-0.95, 6.9), (-1.2, 5.3), (-2.4, 4.9), (-2.4, 2.8), (-7.6, 2.8)]
    arches = [arched(0, 0, 3.0, 3.9), arched(0, 5.35, 0.85, 1.3)]
    for y, flip in ((-8.8, False), (-8.3, True)):
        loops = [gate, *arches]
        m.fill('lime:wall', [[(x, y, z) for x, z in (reversed(l) if flip else l)] for l in loops], WHITE)
    for loop, s in ((gate, 1), (arches[0], -1), (arches[1], -1)):
        for i, (x, z) in enumerate(loop):
            x2, z2 = loop[(i + 1) % len(loop)]
            quad = [(x, -8.8, z), (x, -8.3, z), (x2, -8.3, z2), (x2, -8.8, z2)]
            m.poly('lime:wall', quad if s > 0 else quad[::-1], WHITE)
    with m.at(0, -8.8, 0):
        band(m, 'lime:trim', arches[0], 0.28, 0.05, 0xd99a4e)
    for side in (-1, 1):
        lantern(m, 2.05 * side, -8.80, 2.49)
    m.box('paving', (-7.68, -9.02, -0.44), (7.68, 5.1, 0), 0xd9c8b0, skip='d')
    with m.at(0, -8.55, 5.5):
        m.lathe('metal@yard', [(0.3, 0), (0.24, 0.2), (0.16, 0.55), (0, 0.65)], 0x6b6a46, sides=10)
    chimney(m, 5, 8.6, 6.4, 1.6, color=WHITE, key='lime:wall')
    chimney(m, -6, 8.0, 6.4, 1.6, color=WHITE, key='lime:wall')
    return m


def kerb():
    """A whitewashed block of the kind that lines the mountain roads."""
    m = Model('kerb', seed=4, reach=0.8)
    m.box('lime', (-0.8, -0.2, -0.5), (0.8, 0.2, 0.52), WHITE, bevel=0.07)
    return m


def agave():
    m = Model('agave', seed=77, reach=0.9, crease=60)
    rng = m.random
    for i in range(34):
        t = i / 33
        turn, rise = i * 2.39996, 0.18 + 1.2 * t
        length, width = (1.35 - 0.45 * t) * rng.uniform(0.88, 1.1), 0.17 - 0.05 * t
        with m.at(0, 0, 0.03, turn=turn):
            rows, verts, colors = 6, [], []
            for j in range(rows + 1):
                s = j / rows
                bend = rise + (0.35 - 0.3 * t) * s * s * -1
                x = 0.05 + length * (math.cos(rise) * s + 0.1 * s * s)
                z = length * (math.sin(rise) * s - (0.28 - 0.22 * t) * s * s * s)
                w = width * (1 - s ** 2.6) * (0.62 + 0.6 * math.sin(min(1, s * 1.7) * math.pi / 2)) + 0.004
                trough = w * 0.42
                verts += [(x, -w / 2, z + trough), (x, 0, z), (x, w / 2, z + trough)]
                edge = mix(rgb(0xb4b98c), rgb(0x8d9c86), 0.3)
                core = shade(rgb(0x83998f), rng.uniform(0.85, 1.05) * (0.75 + 0.3 * s))
                colors += [edge, core, edge]
            faces = []
            for j in range(rows):
                a = j * 3
                faces += [(a, a + 3, a + 4, a + 1), (a + 1, a + 4, a + 5, a + 2)]
            m.mesh('metal', verts, faces, colors)
    return m


def prickly_pear():
    m = Model('pricklyPear', seed=5, reach=0.9, crease=60)
    rng = m.random
    def pad(base, along, facing, size, depth):
        side = along.cross(facing).normalized()
        n = 8
        center = base + along * size * 0.52
        verts, colors = [], []
        tone = shade(rgb(0x7d9a62), rng.uniform(0.8, 1.12))
        for s in (-1, 1):
            verts.append(center + facing * s * size * 0.075)
            colors.append(tone)
        for i in range(n):
            a = i / n * math.tau
            r = size * 0.5 * (1 + 0.1 * math.sin(a))
            verts.append(center + side * math.cos(a) * r * 0.78 + along * math.sin(a) * r)
            colors.append(shade(tone, 0.82))
        faces = [(0, 2 + (i + 1) % n, 2 + i) for i in range(n)] + [(1, 2 + i, 2 + (i + 1) % n) for i in range(n)]
        m.mesh('metal', verts, faces, colors)
        if depth == 0 or (depth < 2 and rng.random() < 0.6):
            for k in range(rng.randrange(2, 5)):  # the fruit
                p = center + side * rng.uniform(-0.3, 0.3) * size + along * size * 0.46
                m.tube('metal', [p, p + along * 0.045, p + along * 0.075], [0.014, 0.022, 0.012], 0xb4483a if rng.random() < 0.7 else 0xc98f3c, sides=5)
        if depth > 0:
            for k in range(2 if depth > 1 else rng.randrange(1, 3)):
                turn = rng.uniform(-0.75, 0.75)
                grow = (along * math.cos(turn) + side * math.sin(turn) + facing * rng.uniform(-0.45, 0.45)).normalized()
                face = (facing + side * rng.uniform(-0.8, 0.8)).normalized()
                face = (face - grow * face.dot(grow)).normalized()
                pad(center + side * math.sin(turn) * size * 0.34 + along * math.cos(turn) * size * 0.44, grow, face, size * rng.uniform(0.8, 0.98), depth - 1)
    for i in range(5):
        a = i * 2.4
        base = Vector((math.cos(a) * 0.55 * rng.random(), math.sin(a) * 0.55 * rng.random(), -0.05))
        along = Vector((math.cos(a) * 0.35, math.sin(a) * 0.35, 1)).normalized()
        facing = along.cross(Vector((math.sin(a * 1.7), math.cos(a * 1.7), 0))).normalized()
        pad(base, along, facing, rng.uniform(0.3, 0.4), 3)
    return m


def palmito():
    """The dwarf fan palm of the southern hills."""
    m = Model('palmito', seed=15, reach=0.8, crease=60)
    rng = m.random
    for i in range(20):
        a, rise = i * 2.39996, rng.uniform(0.35, 1.25)
        length = rng.uniform(0.35, 0.6)
        out = Vector((math.cos(a) * math.cos(rise), math.sin(a) * math.cos(rise), math.sin(rise)))
        hub = out * length
        m.tube('metal', [(0, 0, 0), hub], [0.012, 0.007], 0x7c8a52, sides=3, caps=False)
        side = out.cross(UP).normalized()
        top = side.cross(out).normalized()
        for k in range(11):
            t = (k - 5) / 5 * 1.45
            d = (out * math.cos(t) + side * math.sin(t)).normalized()
            w = d.cross(top).normalized() * 0.02
            tip = hub + d * rng.uniform(0.34, 0.46) - top * 0.05 - UP * 0.05
            mid = hub + d * 0.2 + top * 0.03
            tone = shade(rgb(0x7f9159), rng.uniform(0.7, 1.15))
            m.mesh('metal', [hub, mid - w, tip, mid + w], [(0, 1, 2, 3)], tone)
    return m


MODELS = [limestone, lambda: casa('casaA', 1, 6.4, 2, balconies=[(1, 0)]), lambda: casa('casaB', 4, 8.6, 2, wood=1, arch=True, balconies=[(1, 1)], plinth=0xd9a45c),
          lambda: casa('casaC', 7, 5.8, 3, wood=2, balconies=[(1, 0), (1, 1)]), lambda: casa('casaD', 10, 7.0, 2, roof='flat', wood=0),
          lambda: casa('casaE', 13, 9.4, 1, roof='gable', wood=1, plinth=0xc9d3da), church, plaza, keep, cortijo, kerb, agave, prickly_pear, palmito]
