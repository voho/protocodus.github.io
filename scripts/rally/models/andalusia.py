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


def reflejo(m, w, low, high, y, tile):
    u = tile / 4
    m.mesh('panes@near', [(-w, y, low), (w, y, low), (w, y, high), (-w, y, high)], [(0, 1, 2, 3)], WHITE,
           uvs=[(u + 0.001, 0.002), (u + 0.249, 0.002), (u + 0.249, 0.998), (u + 0.001, 0.998)], flat=True)


def entrada():
    """A pair of glazed timber doors with a fanlight and brass pull handles."""
    m = Model('entrada', seed=841, reach=0.85, ground=False, ao=0.7)
    trim, gold, white = 'paintedWood@near:trim', 0xbd9052, 0xfaf2d7
    m.box('stone@near', (-0.853, -0.22, -0.105), (0.853, 0.04, 0.039), 0xf4debc)
    m.box(trim, (-0.776, -0.064, 0.032), (0.776, 0.022, 2.162), white)
    for s in (-1, 1):
        m.box('stone@near', (s * 0.815 - 0.071, -0.12, 0), (s * 0.815 + 0.071, 0.02, 2.167), 0xf0dcbd)
        m.box('stone@near', (s * 0.815 - 0.115, -0.168, 2.06), (s * 0.815 + 0.115, 0.048, 2.177), 0xf4e5cf)
        with m.at(s * 0.345):
            for h in (0.25, 0.533):
                m.box(trim, (-0.259, -0.093, h - 0.11), (0.259, -0.059, h + 0.11), 0xe9e0ca, bevel=0.015)
            reflejo(m, 0.268, 0.737, 2.03, -0.072, 2)
            for h in (0.737, 1.176, 1.608, 2.027):
                m.box(trim, (-0.279, -0.089, h - 0.016), (0.279, -0.064, h + 0.016), white)
            m.box(trim, (-0.016, -0.089, 0.722), (0.016, -0.064, 2.046), white)
        x = s * 0.062
        m.tube('metal@near', [(x, -0.064, 0.91), (x, -0.143, 0.951), (x, -0.143, 1.156),
                               (x, -0.064, 1.197)], 0.015, gold, sides=6)
    m.box(trim, (-0.023, -0.096, 0.04), (0.023, -0.064, 2.118), 0xe4dcc8)
    base = 2.148
    def rim(i, r, depth):
        a = i * math.pi / 18
        return (r * math.cos(a), depth, base + r * math.sin(a))
    for j in range(18):
        m.poly('metal@near', [(0, -0.06, base), rim(j, 0.752, -0.06), rim(j + 1, 0.752, -0.06)], 0x687579)
        for key, r0, r1, depth, colour in [('stone@near', 0.744, 0.886, -0.126, 0xf1dfc2), (trim, 0.692, 0.745, -0.106, white)]:
            m.poly(key, [rim(j, r0, depth), rim(j, r1, depth), rim(j + 1, r1, depth), rim(j + 1, r0, depth)], colour)
            m.poly(key, [rim(j, r1, depth), rim(j, r1, 0.01), rim(j + 1, r1, 0.01), rim(j + 1, r1, depth)], colour)
        if j and j % 3 == 0:
            m.beam(trim, (0, -0.084, base), rim(j, 0.713, -0.084), 0.024, 0.03, white, up=Vector((0, -1, 0)))
    m.box(trim, (-0.756, -0.11, 2.103), (0.756, -0.052, 2.168), 0xece6dc)
    return m


def vitrina():
    """A deep timber shop window. The lower shelf can hold different wares."""
    m = Model('vitrina', seed=842, reach=0.6, ground=False, ao=0.61)
    frame, wood = 'paintedWood@near:trim', 0xfdf6e7
    m.box('cloth@near', (-0.609, -0.044, 0.034), (0.609, 0.066, 1.53), 0x392c20)
    reflejo(m, 0.586, 0.09, 1.421, -0.052, 1)
    for x in (-0.604, 0.604):
        m.box(frame, (x - 0.061, -0.13, 0), (x + 0.061, 0.186, 1.553), wood)
    for z, h in ((0.027, 0.108), (0.808, 0.05), (1.176, 0.044), (1.463, 0.093)):
        m.box(frame, (-0.635, -0.12, z), (0.635, -0.044, z + h), wood)
    for x in (-0.274, 0, 0.274):
        m.box(frame, (x - 0.018, -0.102, 0.849), (x + 0.018, -0.048, 1.47), wood)
    m.box('stone@near', (-0.733, -0.284, -0.036), (0.733, 0.183, 0.05), 0xdeba8f, bevel=0.016)
    return m


def tinaja():
    """A turned oil jar with slip-painted bands and two side handles."""
    m = Model('tinaja', seed=843, reach=0.47, ao=0.6)
    key, clay = 'cloth@near:clay', 0xf7eedf
    m.lathe(key, [(0, 0), (0.132, 0.006), (0.205, 0.159), (0.255, 0.363), (0.237, 0.531),
                  (0.129, 0.624), (0.123, 0.696), (0.149, 0.713), (0.151, 0.743), (0.116, 0.746),
                  (0.102, 0.644), (0, 0.522)],
            [0x726857, 0xd9c8b3, 0xe7d8c8, clay, clay, 0xe9e3d6, 0xd7c9b3, 0xe9e4dc, clay, clay, 0x57483c, 0x2d231f], sides=13)
    for side in (-1, 1):
        m.tube(key, [(x * side, 0, z) for x, z in ((0.121, 0.658), (0.235, 0.649), (0.291, 0.601),
                     (0.288, 0.528), (0.238, 0.45))], 0.028, clay, sides=6)
    for z, r in ((0.359, 0.258), (0.434, 0.253)):
        m.lathe('cloth@near', [(r, z), (r - 0.002, z + 0.019)], 0xf3cb87, sides=13)
    return m


def maceta():
    """Geraniums in a glazed wall pot with a trailing stem."""
    m = Model('maceta', seed=844, reach=0.36, ground=False, ao=0.52)
    m.lathe('cloth@near:clay', [(0, 0), (0.11, 0), (0.168, 0.192), (0.177, 0.198), (0.178, 0.241),
                             (0.143, 0.242), (0, 0.212)], [0x9a8d7e, WHITE, WHITE, WHITE, WHITE, WHITE, 0x3e291a], sides=9)
    m.lathe('cloth@near', [(0.171, 0.182), (0.172, 0.196)], 0xffdfa0, sides=9)
    spray(m, (0, -0.045, 0.346), 0.217, 25, WHITE, flowers=0.59, slot=':bloom')
    m.tube('cloth@near', [(0, 0, 0.256), (0.083, -0.174, 0.337), (0.077, -0.193, 0.074), (0, -0.216, -0.116)],
           [0.012, 0.008, 0.009, 0.003], 0x33401a, sides=4)
    for i in range(3):
        spray(m, (0.083 - i * 0.032, -0.197, 0.197 - i * 0.119), 0.121 - 0.022 * i, 7, WHITE, slot=':bloom')
    return m


def naranjo():
    """A potted bitter orange tree with glossy folded leaves and hanging fruit."""
    m = Model('naranjo', seed=845, reach=0.91, ao=0.7)
    m.lathe('cloth@near:clay', [(0, 0), (0.192, 0), (0.272, 0.33), (0.309, 0.344), (0.31, 0.426),
                             (0.27, 0.43), (0, 0.398)], [0xa4907b, 0xe8dbc4, WHITE, 0xcac0b1, WHITE, WHITE, 0x362319], sides=10)
    m.lathe('cloth@near', [(0.312, 0.374), (0.312, 0.397)], 0xf3cf99, sides=10)
    m.tube('cloth@near', [(0, 0, 0.402), (-0.062, 0.038, 0.866), (0, -0.024, 1.056), (-0.029, 0.045, 1.59)],
           [0.047, 0.03, 0.023, 0.016], 0x786040, sides=6)
    rng = m.random
    for i in range(11):
        a = i * 2.406
        r = 0.357 if i < 7 else 0.182
        centre = Vector((r * math.cos(a), r * math.sin(a), 1.12 + 0.055 * i))
        m.tube('cloth@near', [(0, -0.024, 0.97 + 0.043 * i), centre], [0.015, 0.005], 0x6d5734, sides=4)
        for j in range(21):
            angle = j * 2.4
            outward = Vector((math.cos(angle), math.sin(angle), rng.uniform(-0.74, 1))).normalized()
            across = Vector((-math.sin(angle), math.cos(angle), 0)) * rng.uniform(0.047, 0.073)
            centre_leaf = centre + outward * rng.uniform(0.051, 0.216)
            end = centre_leaf + outward * 0.103 + UP * 0.05
            a0 = centre_leaf - outward * 0.135
            m.mesh('cloth@near', [a0, centre_leaf - across, end, centre_leaf + across, centre_leaf + UP * 0.019],
                   [(0, 1, 4), (1, 2, 4), (2, 3, 4), (3, 0, 4)],
                   rng.choice([0x4c6329, 0x6c8038, 0x587227, 0x436231, 0x2d4d24]))
        if i < 9:
            with m.at(centre.x * 1.42, centre.y * 1.42, centre.z - 0.078):
                m.lathe('cloth@near', [(0, -0.067), (0.062, -0.034), (0.07, 0.017), (0.041, 0.063), (0, 0.067)],
                        0xf69820 if i % 2 else 0xf7b72b, sides=6)
    return m


def pan_cesto():
    """Round loaves and flour-dusted barras in a willow basket."""
    m = Model('panCesto', seed=846, reach=0.51, ao=0.65)
    key = 'cloth@near'
    m.lathe(key, [(0.16, 0), (0.217, 0.194), (0.234, 0.203), (0.234, 0.234), (0.191, 0.233), (0, 0.153)],
            [0x865330, 0xcb9056, 0x8c5729, 0xb18148, 0x996733, 0x5c3a21], sides=10)
    for i in range(5):
        a = math.tau * i / 5
        with m.at(0.116 * math.cos(a), 0.116 * math.sin(a), 0.136, turn=a, roll=0.341):
            h = m.random.uniform(0.34, 0.47)
            m.lathe(key, [(0.044, 0), (0.055, 0.21), (0.048, h - 0.042), (0.031, h - 0.009), (0, h)],
                    [0xbc7735, 0xe4a24e, 0xeeb15a, 0xe29b43, 0xce8739], sides=6)
            for j in range(2):
                z = h - 0.094 - j * 0.076
                m.beam(key, (0.043, -0.022, z), (0.044, 0.022, z + 0.022), 0.017, 0.015, 0xffdc96)
    with m.at(0, 0, 0.244):
        m.lathe(key, [(0.069, 0), (0.083, 0.069), (0.071, 0.144), (0, 0.169)], 0xefaf50, sides=8)
    return m


def fruta():
    """A shallow wooden tray of fresh citrus, complete with a few leaves."""
    m = Model('fruta', seed=847, reach=0.46, ao=0.59)
    for x in (-0.338, 0.338):
        m.box('boards@near', (x - 0.016, -0.24, 0), (x + 0.016, 0.24, 0.211), 0xd69c61)
    m.box('boards@near', (-0.33, -0.23, 0.021), (0.33, 0.23, 0.052), 0x9c5e33)
    for y in (-0.211, 0.211):
        for z in (0.016, 0.102):
            m.box('boards@near', (-0.33, y - 0.014, z), (0.33, y + 0.014, z + 0.067), 0xe2ba7f)
    for i in range(15):
        p = Vector(((i % 5 - 2) * 0.124, (i // 5 - 1) * 0.119, m.random.uniform(0.13, 0.197)))
        with m.at(*p):
            m.lathe('cloth@near:fruit', [(0.041, -0.042), (0.069, -0.007), (0.054, 0.039), (0, 0.064)],
                    [0xb69b77, 0xebe4ce, WHITE, WHITE], sides=6)
            if i % 3 == 1:
                m.poly('cloth@near', [(0, 0, 0.062), (0.034, -0.013, 0.097), (0.107, -0.031, 0.114),
                                     (0.04, 0.018, 0.096)], 0x4c721c)
    return m


def banco():
    """Slatted town bench on wrought-iron scroll supports."""
    m = Model('banco', seed=848, reach=0.73, ao=0.6)
    key = 'metal@near'
    for s in (-1, 1):
        with m.at(s * 0.782):
            m.tube(key, [(0, -0.273, 0.012), (0, -0.126, 0.10), (0, -0.211, 0.387),
                         (0, 0.16, 0.403), (0, 0.246, 0.03)], 0.029, IRON, sides=6)
            m.tube(key, [(0, -0.204, 0.408), (0, -0.254, 0.591), (0, -0.183, 0.682),
                         (0, 0.229, 0.663), (0, 0.301, 0.98)], 0.026, IRON, sides=6)
            m.tube(key, [(0, 0.184, 0.392), (0, 0.247, 0.711)], 0.024, IRON, sides=5)
    for i in range(5):
        y = -0.243 + 0.094 * i
        m.box('paintedWood@near:slat', (-0.92, y, 0.407), (0.92, y + 0.085, 0.451), WHITE)
    for i in range(3):
        z = 0.668 + 0.104 * i
        m.beam('paintedWood@near:slat', (-0.913, 0.222 + 0.024 * i, z), (0.913, 0.222 + 0.024 * i, z), 0.037, 0.091, WHITE)
    return m


def rulos():
    """A pair of conical granite rollers preserved outside an olive mill."""
    m = Model('rulos', seed=849, reach=1.3, ao=0.76)
    stone, bronze, iron = 0xbba68c, 0x826433, 0x38392f
    m.lathe('stone@yard', [(1.31, -0.02), (1.31, 0.091), (1.264, 0.131), (1.264, 0.441),
                          (1.33, 0.457), (1.33, 0.579), (1.19, 0.579), (1.19, 0.504), (0, 0.504)],
            [stone, stone, stone, stone, 0xb3a893, 0xe9dabd, 0xd7c8b0, 0xbca685, 0x8e7255], sides=24)
    m.lathe('metal@near', [(1.268, 0.324), (1.268, 0.386)], iron, sides=24)
    # Incline the axis until the lower generator lies flat on the solera.
    angle = math.atan((0.477 - 0.16) / 0.795)
    for turn in (0, math.pi):
        with m.at(turn=turn):
            with m.at(0.182, 0, 0.504 + 0.16 * math.cos(angle), roll=math.pi / 2 - angle):
                m.lathe('stone@yard', [(0.064, 0), (0.138, 0), (0.169, 0.023), (0.464, 0.762),
                                       (0.475, 0.786), (0.446, 0.795), (0.064, 0.795)],
                        [0x62584f, stone, stone, stone, 0xcbbda7, stone, 0x95887c], sides=18)
                m.lathe('metal@yard', [(0.062, -0.179), (0.062, 0.795), (0.117, 0.796), (0.117, 0.818),
                                       (0.078, 0.818), (0.078, 0.894), (0, 0.894)],
                        [iron, iron, bronze, bronze, iron, iron, bronze], sides=10)
            # A hardwood scraper returns the mash to the roller track.
            m.beam('boards@near', (0.021, 0.049, 1.382), (0.635, 0.512, 0.594), 0.063, 0.093, 0x775333)
            m.beam('metal@near', (0.38, 0.391, 0.568), (0.92, 0.591, 0.568), 0.046, 0.121, iron)
    m.lathe('metal@yard', [(0.159, 0.497), (0.159, 0.764), (0.091, 0.771),
                           (0.091, 1.393), (0.148, 1.409), (0.148, 1.509), (0.085, 1.524),
                           (0.085, 1.635), (0, 1.642)], iron, sides=10)
    m.lathe('metal@near', [(0.101, 1.222), (0.101, 1.32)], bronze, sides=10)
    return m


def cajon():
    """Stacking olive crates with ventilated sides and reinforced hand holes."""
    m = Model('cajon', seed=850, reach=0.48, ao=0.64)
    key, light, dark = 'metal@near:crate', 0xf6f1e7, 0xa39e91
    m.box(key, (-0.314, -0.211, 0.002), (0.314, 0.211, 0.045), dark)
    for s in (-1, 1):
        for t in (-1, 1):
            with m.at(s * 0.299, t * 0.193):
                m.box(key, (-0.024, -0.024, 0.027), (0.024, 0.024, 0.332), light)
        with m.at(turn=0 if s > 0 else math.pi):
            for y in (0.066, 0.127, 0.188, 0.249, 0.303):
                m.box(key, (-0.323, -0.221, y), (0.323, -0.202, y + 0.034), WHITE)
            for x in (-0.183, 0.183):
                m.box(key, (x - 0.011, -0.223, 0.038), (x + 0.011, -0.201, 0.304), light)
            m.box(key, (0.291, -0.195, 0.04), (0.315, 0.195, 0.229), 0xe5e2d9)
            m.box(key, (0.29, -0.195, 0.299), (0.324, 0.195, 0.337), WHITE)
            for y in (-0.171, 0.171):
                m.box(key, (0.294, y - 0.051, 0.218), (0.323, y + 0.051, 0.31), light)
    return m


def parra():
    """A vine tied to a timber pergola over an Andalusian doorstep."""
    m = Model('parra', seed=851, reach=1.4, ao=0.68)
    key, white, wood = 'paintedWood@yard', 0xf3ebd5, 0x815e3d
    for x in (-1.566, 1.566):
        with m.at(x, -1.68):
            m.box('stone@yard', (-0.139, -0.139, 0), (0.139, 0.139, 0.313), 0xd79767, bevel=0.02)
            m.box(key, (-0.069, -0.069, 0.297), (0.069, 0.069, 2.339), white)
            m.beam(key, (0, 0, 1.903), (0, 0.436, 2.362), 0.083, 0.087, white)
    for y in (-1.68, -0.07):
        m.box(key, (-1.814, y - 0.073, 2.26), (1.814, y + 0.073, 2.393), white)
    for i in range(-4, 5):
        with m.at(0.411 * i):
            m.box('boards@near', (-0.049, -1.94, 2.382), (0.049, 0.021, 2.489), wood)
    for i in range(5):
        with m.at(0, -0.271 - 0.364 * i):
            m.box('boards@near', (-1.853, -0.027, 2.486), (1.853, 0.027, 2.519), 0xa67449)
    stem = [(1.478, -1.622, 0), (1.562, -1.553, 0.907), (1.674, -1.732, 1.517),
            (1.541, -1.807, 2.289), (1.269, -1.912, 2.417), (0.966, -1.727, 2.571)]
    m.tube('boards@near', stem, [0.063, 0.041, 0.038, 0.034, 0.029, 0.019], 0x65432b, sides=5)
    for i in range(3):
        last = Vector(stem[-1])
        for j in range(7):
            p = (1.149 - 0.447 * j, -1.792 + i * min(j, 2) * 0.285, 2.552 + m.random.uniform(-0.02, 0.031))
            m.tube('boards@near', [last, p], 0.017, 0x795b33, sides=4, caps=False)
            last = Vector(p)
            with m.at(*p, scale=1.411):
                spray(m, (0, 0, 0), m.random.uniform(0.177, 0.294), 14, 0x94a636, flowers=0.14)
                if i == 0 and j % 2:
                    m.tube('boards@near', [(0, 0, 0), (0, -0.187, -0.156)], 0.014, 0x694826, sides=4)
                    spray(m, (0, -0.175, -0.185), 0.18, 12, 0x8e934a, flowers=0.18)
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
    for _ in range(110):
        x, y = rng.uniform(-25, 55), rng.uniform(-22, 23)
        # Leave space for the courtyard and the winding flight of steps.
        if (abs(x) < 19 and abs(y) < 8) or (x > 14 and abs(y - max(-6, (x - 46) * .72)) < 3.7):
            continue
        p, normal, _, _ = cliff.ray_cast(Vector((x, y, 16)), -UP)
        if p is None or p.z < -39 or normal.z < .21:
            continue
        # Wild olives grow out of the fissures in low, spreading fans.
        # Use the same leaf sprays as the groves on the hillside below.
        scale = rng.uniform(.72, 1.4)
        start = rng.uniform(0, math.tau)
        axis = (normal + UP * .72).normalized()
        east = axis.cross(Vector((0, 1, 0))).normalized()
        north = axis.cross(east)
        tone = rgb(rng.choice((0xffeda3, 0xe7edbf, 0xffe6ba, 0xf4efa8)))
        root = p - axis * .16
        for j in range(rng.randint(9, 15)):
            a = start + 2.4 * j
            out = east * math.cos(a) + north * math.sin(a)
            width = axis.cross(out) * rng.uniform(.56, .96) * scale
            tilt = rng.uniform(.1, 1.24)
            r = rng.uniform(1.05, 2.) * scale
            bend = p + (out * (.62 - .34 * tilt) + axis * .48) * r
            top = p + (out * (1.21 - .76 * tilt) + axis * (.12 + .77 * tilt)) * r
            verts = [point + width * s for point in (root, bend, top) for s in (-1, 1)]
            colors = [shade(tone, .29)] * 2 + [shade(tone, .84)] * 2 + [tone] * 2
            m.mesh('wildOlive@far', verts, [(0, 1, 3, 2), (2, 3, 5, 4)], colors,
                   uvs=[(u, v) for v in (.502, .75, .998) for u in (.002, .498)], flat=True)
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


MODELS = [entrada, vitrina, tinaja, maceta, naranjo, pan_cesto, fruta, banco, rulos, cajon, parra,
          limestone, lambda: casa('casaA', 1, 6.4, 2, balconies=[(1, 0)]), lambda: casa('casaB', 4, 8.6, 2, wood=1, arch=True, balconies=[(1, 1)], plinth=0xd9a45c),
          lambda: casa('casaC', 7, 5.8, 3, wood=2, balconies=[(1, 0), (1, 1)]), lambda: casa('casaD', 10, 7.0, 2, roof='flat', wood=0),
          lambda: casa('casaE', 13, 9.4, 1, roof='gable', wood=1, plinth=0xc9d3da), church, plaza, keep, cortijo, kerb, agave, prickly_pear, palmito]
