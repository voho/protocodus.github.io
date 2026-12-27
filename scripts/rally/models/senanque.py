"""Roadside architecture on the way from Gordes to the lavender plateau."""
import math

from mediterranean import Model, band, door, hole, pot, sides, tiled_gable, window

CALCAIRE, ASHLAR, TILE = 0xffefd7, 0xfff1de, 0xe7cab5
BRONZE, IRON, OAK = 0x88774e, 0x413c37, 0x987652


def chapelle():
    """A small country chapel with a single open bellcote, or clocher-mur."""
    m = Model('chapelle', seed=73, ao=0.76, reach=2.8)
    key = 'rubble:wall'
    m.cuts = [('z', [0.58, 4.9]), ('y', [0])]
    portal = door(3.4, 0.19, 1.94, 3.03, color=0x789187, planks=10, trim=ASHLAR, trim_key='stone:trim', trim_width=0.28, arch=True, reveal=0.38)
    light = lambda u, z: window(u, z, 0.73, 1.67, frame=0x5b5048, panes=(1, 3), trim=None,
                                trim_key='stone@near:trim', arch=True, reveal=0.33)
    m.wall(key, (-3.4, -5.2), (3.4, -5.2), -2, 5.38, CALCAIRE, [portal, light(3.4, 3.93)], gable=[(3.4, 6.95)])
    m.wall(key, (3.4, 5.2), (-3.4, 5.2), -2, 5.38, CALCAIRE, [light(3.4, 3.2)], gable=[(3.4, 6.95)])
    for sign in (-1, 1):
        m.wall(key, (sign * 3.4, -sign * 5.2), (sign * 3.4, sign * 5.2), -2, 5.38, CALCAIRE, [light(x, 2.6) for x in (1.7, 5.2, 8.7)])
        for y in (-4.85, -1.72, 1.72, 4.85):
            with m.at(sign * 3.35, y, 0):
                m.box('stone', (-0.39, -0.3, -2.0), (0.39, 0.3, 4.0), ASHLAR, skip='d')
                m.box('stone', (-0.43, -0.34, 3.94), (0.43, 0.34, 4.12), ASHLAR)
        with m.at(sign * 2.18, -5.64, -0.05):
            pot(m, 0, 0, 0, size=2.5, bloom=0x8977c0, leaf=0x748255)
    with m.at(turn=math.pi / 2):
        tiled_gable(m, -5.2, 5.2, -3.4, 3.4, 5.38, 1.57, eave=0.39, verge=0.1, color=TILE, ends=False, genoise=0xf6e1bf)
    for i in range(2):
        m.box('stone', (-1.6 + i * 0.2, -5.94 + i * 0.32, -0.68), (1.6 - i * 0.2, -4.78, 0.07 + 0.13 * i), ASHLAR, skip='bd')
    for z in (0.84, 2.06):
        for hand in (-1, 1):
            m.box('metal@near', (hand * 0.56 - 0.36, -4.88, z), (hand * 0.56 + 0.36, -4.82, z + 0.045), IRON)
    # Freestanding front and back faces with an actual view through the arch.
    bell = hole(1.06, 6.97, 1.34, 1.96, True, reveal=0.65)
    m.wall('stone', (-1.06, -5.44), (1.06, -5.44), 5.97, 9.16, ASHLAR, [bell], gable=[(1.06, 9.82)])
    m.wall('stone', (1.06, -4.79), (-1.06, -4.79), 5.97, 9.16, ASHLAR, [hole(1.06, 6.97, 1.34, 1.96, True, reveal=0.01)], gable=[(1.06, 9.82)])
    with m.at(-1.06, -5.44):
        band(m, 'stone@yard', bell['outline'], 0.155, 0.07, 0xe4cba7)
    for side in (-1, 1):
        m.wall('stone', (side * 1.06, -5.115 - side * 0.325), (side * 1.06, -5.115 + side * 0.325), 6.03, 9.16, ASHLAR)
    with m.at(0, -5.115, 0, turn=math.pi / 2):
        tiled_gable(m, -0.325, 0.325, -1.06, 1.06, 9.16, 0.66, verge=0.16, eave=0.16, color=TILE)
    m.box('boards@yard', (-0.77, -5.23, 8.31), (0.77, -5.04, 8.54), OAK)
    with m.at(0, -5.115, 7.37):
        m.lathe('metal@yard', [(0.39, 0.08), (0.47, 0), (0.48, 0.07), (0.38, 0.2), (0.3, 0.59), (0.24, 0.79), (0.12, 0.85), (0.085, 1.0)], BRONZE, 12)
        m.lathe('metal@near', [(0, -0.18), (0.075, -0.11), (0.04, -0.04), (0.03, 0.49)], IRON, 7)
        m.box('metal@yard', (-0.035, -0.035, 2.4), (0.035, 0.035, 3.63), IRON)
        m.box('metal@yard', (-0.34, -0.035, 3.22), (0.34, 0.035, 3.29), IRON)
    return m


def alembic(m):
    # The copper charge tank rests above the wood-fired brick hearth. The swan
    # neck runs across to the condenser immersed in a barrel of cold water.
    copper, patina = 0xd7804b, 0x809383
    near = 'metal@near'
    m.lathe('stone@yard', [(1.02, 0.04), (1.02, 0.74), (0.91, 0.82), (0, 0.82)], 0xb77a58, 12)
    m.box(near, (-0.34, -1.015, 0.12), (0.34, -0.91, 0.59), 0x262724)
    for z in (0.2, 0.46):
        m.box(near, (-0.38, -1.04, z), (0.08, -1.013, z + 0.046), 0x5c5b52)
    m.lathe('metal@yard', [(0.895, 0.77), (0.895, 0.9), (0.822, 0.95), (0.84, 1.94), (0.925, 1.985), (0.925, 2.12),
                           (0.81, 2.17), (0.74, 2.39), (0.53, 2.64), (0.24, 2.78), (0.137, 2.94), (0.137, 3.13)], copper, 16)
    for z in (1.07, 1.84, 2.07):
        r = 0.86 if z < 2 else 0.94
        m.lathe(near, [(r, z), (r, z + 0.039)], IRON, 16)
    m.tube('metal@yard', [(0, 0, 3.09), (0.06, 0, 3.24), (0.22, 0, 3.33), (2.31, 0, 2.89), (2.54, 0, 2.76), (2.54, 0, 1.8)],
           [0.14, 0.135, 0.122, 0.087, 0.086, 0.08], copper, 9)
    with m.at(2.54, 0):
        m.lathe('boards@yard', [(0.66, 0.04), (0.72, 1.03), (0.62, 1.98), (0.56, 1.98), (0.56, 1.8), (0, 1.8)], 0xc89260, 12)
        for z, r in ((0.18, 0.68), (1.0, 0.736), (1.85, 0.653)):
            m.lathe(near, [(r, z), (r, z + 0.078)], IRON, 12)
        m.tube(near, [(0, -0.624, 0.77), (0, -0.964, 0.72), (0, -1, 0.62)], 0.051, patina, 6)
        with m.at(0, -1):
            m.lathe(near, [(0.23, 0), (0.23, 0.34), (0.12, 0.4), (0.096, 0.49), (0, 0.49)], patina, 8)


def distillerie():
    """Small lavender distillery. Timber-framed open bay at the end of the mas."""
    m = Model('distillerie', seed=68, reach=2.3)
    m.cuts = [('z', [0.58, 3.58])]
    key, shutter = 'rubble:wall', 0x638497
    light = lambda u: window(u, 1.32, 0.95, 1.4, frame=0xd7d5c9, panes=(2, 2), slats=False, shutter=shutter, trim=ASHLAR, trim_key='stone@near:trim')
    sides(m, key, -6.4, -1.3, -3.4, 3.4, -2.6, 4.07, CALCAIRE, gable=1.36,
          front=[door(1.42, 0.08, 1.68, 2.58, color=shutter, trim=ASHLAR, arch=0.34, planks=8), light(3.69)],
          right=[light(4.5)], back=[light(2.56)], left=[light(2.05), light(4.86)])
    m.wall(key, (6.4, 3.4), (-1.3, 3.4), -2.6, 4.07, CALCAIRE)
    m.wall(key, (-1.3, 3.14), (6.4, 3.14), 0, 4.07, CALCAIRE)
    m.box('rubble', (-1.34, -3.68, -2.6), (6.59, 3.5, 0.093), CALCAIRE, skip='d')
    for x in (-1.1, 2.44, 6.19):
        for y in (-3.25, 3.23):
            m.box('boards', (x - 0.113, y - 0.113, 0.09), (x + 0.113, y + 0.113, 4.09), OAK)
            m.beam('boards@yard', (x, y, 3.02), (x, y * 0.69, 3.96), 0.124, 0.124, OAK)
        m.beam('boards@yard', (x, -3.5, 3.94), (x, 3.5, 3.94), 0.19, 0.2, OAK)
        for side in (-1, 1):
            m.beam('boards', (x, 3.69 * side, 3.83), (x, 0, 5.32), 0.16, 0.19, OAK)
    m.beam('boards', (-1.42, -3.25, 3.9), (6.35, -3.25, 3.9), 0.18, 0.2, OAK)
    tiled_gable(m, -6.4, 6.4, -3.4, 3.4, 4.07, 1.36, color=TILE, ends=False)
    m.lathe('stone@yard', [(0.46, 0.05), (0.36, 6.75), (0.46, 6.78), (0.43, 6.99), (0, 6.99)], 0xbc7652, 8)
    with m.at(0.61, -1.67, 0.09):
        alembic(m)
    # Bundles hang upside down from the drying pole in the cool end bay.
    m.beam('boards@near', (5.82, -2.9, 2.86), (5.82, 2.96, 2.86), 0.068, 0.074, 0x8e7158)
    for j in range(8):
        z = 2.94 - m.random.uniform(0, 0.16)
        with m.at(5.82, -2.4 + j * 0.66, z):
            m.lathe('leaf@near', [(0, -0.97), (0.165, -0.82), (0.113, -0.46), (0.04, -0.09), (0.043, 0.17)],
                    [0x715b92, 0x8462ab, 0x878677, 0x72784a, 0xd0c98e], 5)
            for k in range(9):
                t = k * 2.4 + j
                a, b = 0.19 * math.cos(t), 0.19 * math.sin(t)
                m.poly('leaf@near', [(a * 0.38, b * 0.38, -0.34), (a - b * 0.16, b + a * 0.16, -0.84),
                                     (a * 1.18, b * 1.18, m.random.uniform(-1.13, -0.89)), (a + b * 0.28, b - a * 0.28, -0.73)],
                       (0xbba3d8, 0x8666ab, 0x967fc1)[k % 3], flat=True)
    return m


def portail():
    """The two leaves of an iron farm gate, folded back into the lane."""
    m = Model('portail', seed=141, ao=0.68, reach=1.1)
    for s in (-1, 1):
        with m.at(s * 2.49):
            m.box('rubble@yard', (-0.43, -0.43, -1.08), (0.43, 0.43, 2.32), CALCAIRE, skip='td')
            m.box('stone@yard', (-0.49, -0.49, -0.78), (0.49, 0.49, 0.42), ASHLAR, skip='d')
            m.box('stone@yard', (-0.46, -0.46, 2.03), (0.46, 0.46, 2.19), ASHLAR)
            m.box('stone@yard', (-0.54, -0.54, 2.23), (0.54, 0.54, 2.38), ASHLAR)
            m.hip_roof('stone@yard', -0.46, 0.46, -0.46, 0.46, 2.47, 0.25, 0xf6e5cb, eave=0.03)
            with m.at(x=-s * 0.54, turn=math.pi / 2 + s * 0.06):
                key = 'metal@near:iron'
                for y in (0.25, 0.72, 1.74):
                    m.box(key, (-0.06, -0.042, y - 0.047), (1.93, 0.042, y + 0.047), 0x7d8b81)
                m.box(key, (0.03, -0.035, 0.27), (1.91, 0.035, 0.7), 0x849487)
                for j in range(10):
                    u = j * 0.211
                    h = 2.08 - 0.21 * math.cos(j * math.pi / 9)
                    m.box(key, (u - 0.021, -0.025, 0.15), (u + 0.021, 0.025, h), 0x59645f)
                    with m.at(u, 0, h):
                        m.lathe(key, [(0.019, 0), (0.066, 0.066), (0, 0.185)], 0x64726c, 4)
    return m


def restanque():
    """Four metres of battered limestone retaining wall with flat capstones."""
    m = Model('restanque', seed=758, ao=0.57, reach=0.49)
    rng = m.random
    key = 'rubble'
    m.box(key, (-2.03, -0.19, -0.94), (2.03, 0.47, 1.02), 0xe9dec5, skip='d')
    for j in range(6):
        base, h = -0.26 + 0.25 * j, 0.25 if j < 5 else 0.17
        a = -2.024
        while a < 2:
            b = a + rng.uniform(0.43, 0.95)
            if b > 1.72:
                b = 2.024
            top = base + h + rng.uniform(-0.027, 0.024)
            depth = 0.326 - 0.023 * j + rng.uniform(0.01, 0.09)
            front = [(a, -depth, base), (b, -depth + 0.016, base),
                     (b - 0.02, -depth + 0.042, top), (a + 0.02, -depth + 0.017, top)]
            end = 0.53 if j == 5 else 0.04
            back = [(x, end, z) for x, _, z in front]
            faces = [(0, 1, 2, 3), (0, 3, 7, 4), (1, 5, 6, 2), (3, 2, 6, 7)]
            if j == 5:
                faces.append((7, 6, 5, 4))
            m.mesh(key, front + back, faces, rng.choice((0xe2d6bf, 0xf6ebd6, 0xfff2d8, 0xd4c9b2, 0xe2dac8)))
            a = b
    return m


def fontaine():
    """Square basin and four iron pipes of the 1826 fountain at Gordes."""
    m = Model('fontaine', seed=1826, ao=0.64, reach=1.2)
    key, pale, shadow = 'lime@yard', 0xede2cd, 0xd4c4a8
    # Octagonal apron and stone step beneath a single course of upright slabs.
    m.lathe('stone@yard', [(2.99, -1.12), (2.99, 0.08), (0, 0.08)], pale, 8, start=math.pi / 8)
    m.box('stone@yard', (-2.32, -2.32, -1.62), (2.32, 2.32, 0.24), pale, skip='d')
    for s in (-1, 1):
        m.box(key, (-2.01, s * 1.91 - 0.1, 0.19), (2.01, s * 1.91 + 0.1, 0.94), ASHLAR, bevel=0.026)
        m.box(key, (s * 1.91 - 0.1, -1.84, 0.19), (s * 1.91 + 0.1, 1.84, 0.94), ASHLAR, bevel=0.026)
    m.box('metal@yard', (-1.83, -1.83, 0.45), (1.83, 1.83, 0.838), 0x658e85, skip='lrfbd')
    m.box(key, (-0.52, -0.52, 0.75), (0.52, 0.52, 1.12), shadow)
    m.box(key, (-0.425, -0.425, 1.07), (0.425, 0.425, 2.48), pale, skip='dt')
    # Projecting cornice, recessed neck and a weathered stone ball.
    m.lathe(key, [(0.594, 2.39), (0.782, 2.594), (0.817, 2.622), (0.817, 2.689),
                  (0.576, 2.689), (0.576, 2.862), (0.613, 2.881), (0.613, 2.961),
                  (0.445, 2.986), (0.445, 3.205), (0.298, 3.268), (0.136, 3.383),
                  (0.136, 3.461), (0, 3.461)], shadow, 4, start=math.pi / 4)
    m.lathe(key, [(0.102, 3.444), (0.137, 3.479), (0.19, 3.61), (0.174, 3.677),
                  (0.118, 3.761), (0, 3.8)], pale, 10)
    for i in range(4):
        with m.at(turn=i * math.pi / 2):
            m.box(key, (-0.335, -0.45, 1.23), (0.335, -0.42, 2.36), ASHLAR, skip='b')
            with m.at(0, -0.45, 1.9, tilt=math.pi / 2):
                m.lathe(key, [(0.145, 0), (0.121, 0.096), (0.104, 0.118), (0, 0.118)], shadow, 10)
                m.lathe('metal@near', [(0.052, 0.105), (0.041, 0.57), (0.057, 0.6),
                        (0.057, 0.644), (0.033, 0.644), (0.031, 0.561)], IRON, 8)
            m.tube('metal@near', [(0, -1.07, 1.9), (0, -1.23, 1.84), (0, -1.35, 1.61),
                                  (0, -1.43, 1.23), (0, -1.46, 0.84)], [0.026, 0.024, 0.019, 0.015, 0.013], 0xceecec, 5)
    return m


def applique(m):
    """Wall lantern with a swan-neck bracket beside the entrance."""
    key = 'metal@near'
    m.box(key, (-0.065, -0.035, -0.11), (0.065, 0.01, 0.11), IRON, skip='b')
    m.tube(key, [(0, 0, 0), (0, -0.27, 0.09), (0, -0.482, 0.08), (0, -0.55, -0.07)], 0.022, IRON, 4)
    with m.at(y=-0.55):
        m.lathe(key, [(0.245, -0.22), (0.23, -0.175), (0.04, -0.076), (0.022, -0.02)], IRON, 4, start=math.pi / 4)
        m.lathe('lime@near', [(0.132, -0.532), (0.203, -0.198)], 0xffebbd, 4, start=math.pi / 4)
        m.lathe(key, [(0, -0.62), (0.142, -0.537), (0.136, -0.501)], IRON, 4, start=math.pi / 4)
        for i in range(4):
            with m.at(turn=(2 * i + 1) * math.pi / 4):
                m.tube(key, [(0.134, 0, -0.528), (0.205, 0, -0.205)], 0.012, IRON, 4, caps=False)

def climbing_rose():
    """A bush rose trained over a doorway from the left-hand jamb."""
    m = Model('climbingRose', seed=615, reach=.48, ao=.65)
    rand = m.random.uniform
    leaf, rose = 'leaf@near', 'leaf@near:bloom'
    m.tube('paintedWood@near', [(0, -.13, -.54), (-.074, -.112, .51), (.097, -.186, .89),
                                (-.115, -.091, 1.812), (-.045, -.154, 2.295), (.468, -.176, 2.87),
                                (1.263, -.131, 2.726), (1.982, -.217, 2.91)],
           [.087, .055, .061, .043, .035, .031, .025, .009], 0x69573a, 6)
    for i in range(23):
        if i < 10:
            x, z = rand(-.19, .082), .575 + .2 * i
        else:
            x = -.21 + .196 * (i - 10)
            z = 2.804 + .273 * math.sin(1.7 * x) + rand(-.096, .182)
        y = rand(-.197, -.112)
        with m.at(x, y, z, turn=rand(-.45, .27), tilt=rand(-.42, .61)):
            color = m.random.choice((0x456127, 0x677e37, 0x587535, 0x375837, 0x445d25))
            m.lathe(leaf, [(0, -.34), (.25, -.047), (.19, .148), (0, .298)], color, 5)
            for k in range(5):
                with m.at(turn=(k + .219) * math.tau / 5):
                    m.mesh(leaf, [(.116, 0, -.073), (.259, -.081, .127), (.345, .015, .224), (.241, .088, .158)],
                           [(0, 1, 2), (0, 2, 3)], 0x739547)
            if i % 3 != 1:
                for j in range(3):
                    with m.at(.091 * (j - 1), -.235, .094 if j == 1 else -.046, tilt=1.383,
                              turn=rand(-.63, .526), scale=rand(.64, 1.043)):
                        m.lathe(rose, [(0, -.078), (.103, .023), (.091, .065), (0, .032)],
                                [0xac8297, 0xf6d8d0, 0xfffdfd, 0xcf8058], 5)
    return m


def ruche():
    """Stacked, painted hive boxes with a shallow metal roof and landing board."""
    m = Model('ruche', seed=22, reach=.36, ao=.61)
    key, slats = 'paintedWood@near:enamel', 'paintedWood@near'
    for x in (-.194, .194):
        m.box(slats, (x - .046, -.259, -.225), (x + .046, .213, .179), 0x785936, skip='td')
    m.box(slats, (-.269, -.389, .14), (.269, .27, .188), 0xbc8a50)
    for i in range(3):
        h = .217 + .192 * i
        m.box(key, (-.261, -.254, h), (.261, .254, h + .185), 0xf6efdc)
        m.box(slats, (-.12, -.262, h + .098), (.12, -.252, h + .136), 0x755137, skip='b')
        for s in (-1, 1):
            m.box(slats, (s * .265 - .018, -.094, h + .098), (s * .265 + .018, .094, h + .142), 0xce9b64)
    m.box(slats, (-.24, -.247, .18), (.24, .231, .231), 0x422718, skip='td')
    m.box('metal@near', (-.294, -.294, .756), (.294, .294, .859), 0xbfc4c1)
    return m

def savon():
    """Gift boxes of olive and lavender soap, wrapped and tied with linen."""
    m = Model('savon', seed=65, reach=.16, ao=.51)
    tones = (0xd9b088, 0xb4bd73, 0x9d8abc, 0xffe6aa)
    for j in range(3):
        for i in range(4 - j):
            x = (i - 1.5 + .5 * j) * .163
            with m.at(x, .033 * j, .091 * j, turn=.053 * math.sin(i * 3.37)):
                m.box('leaf@near', (-.076, -.119, .001), (.076, .119, .091),
                      tones[(i + 2 * j) % 4], bevel=.008, skip='d')
                m.box('leaf@near', (-.012, -.122, 0), (.012, .12, .093), 0xffefd7, skip='d')
                m.box('leaf@near', (-.029, -.125, .036), (.029, -.116, .072), 0x8a5e5a if i % 2 else 0x55435a, skip='b')
    return m
