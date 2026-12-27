"""Joinery, sculpture and masonry in Riquewihr and Hunawihr."""
import math

from kit import Model, band, door, window

IRON, BRASS = 0x423e37, 0xf0be61
STONE, TRIM = 0xe7b195, 0xffc7a6
RED, YELLOW = 0xa92e26, 0xf8c54a


def star(m, x, z, radius, color):
    ring = []
    for i in range(12):
        t = i * math.pi / 6
        r = radius * (0.54 if i % 2 else 1)
        ring.append((x + r * math.cos(t), -0.003, z + r * math.sin(t)))
    m.poly('metal@near', ring, color)


def shield(m, side):
    # To the lion's left the arms of Riquewihr, to its right Horbourg.
    outline = [(-0.2, 0.21), (-0.19, -0.03), (-0.12, -0.17), (0, -0.24), (0.12, -0.17), (0.19, -0.03), (0.2, 0.21)]
    m.extrude('metal@near', outline, 0.07, BRASS)
    field = [(0.88 * x, -0.003, 0.88 * z) for x, z in outline]
    m.poly('metal@near', field, YELLOW if side == 1 else RED)
    with m.at(0, -0.005):
        if side == 1:
            star(m, 0, 0.115, 0.057, 0x212633)
            for i in range(3):
                w, z = 0.135 - i * 0.022, 0.015 - i * 0.067
                m.poly('metal@near', [(-w, 0, z), (-w, 0, z - 0.02), (w, 0, z - 0.02), (w, 0, z),
                                     (w, 0, z + 0.03), (w * 0.6, 0, z), (0, 0, z), (0, 0, z + 0.03), (-w * 0.35, 0, z)], 0x212633)
        else:
            star(m, -0.09, 0.113, 0.05, 0xfff2d5)
            m.poly('metal@near', [(-0.164, 0, 0.032), (-0.156, 0, -0.044), (0.156, 0, -0.044), (0.164, 0, 0.032)], 0xfff2d5)


def lion(m):
    key, clay = 'stone@yard', 0xffcf9a
    # Haunches, chest and ruff of the sandstone lion.
    m.lathe(key, [(0.2, 0), (0.27, 0.16), (0.21, 0.31), (0.26, 0.57), (0.18, 0.7)], clay, 9)
    with m.at(0, -0.066):
        m.lathe(key, [(0.2, 0.54), (0.315, 0.69), (0.31, 0.86), (0.19, 0.98), (0, 1.01)], STONE, 10)
    with m.at(0, -0.3):
        m.lathe(key, [(0.085, 0.64), (0.138, 0.72), (0.17, 0.81), (0.12, 0.92), (0, 0.96)], clay, 8)
    with m.at(0, -0.412):
        m.lathe(key, [(0.082, 0.67), (0.108, 0.75), (0.064, 0.803), (0, 0.828)], TRIM, 7)
    for s in (-1, 1):
        m.tube(key, [(0.12 * s, -0.22, 0.8), (0.185 * s, -0.18, 0.94), (0.185 * s, -0.16, 1.015)], [0.09, 0.074, 0.026], clay, 6)
        m.tube('metal@near', [(0.082 * s, -0.427, 0.821), (0.082 * s, -0.449, 0.82)], 0.022, IRON, 6)
        m.tube(key, [(0.18 * s, 0.03, 0.52), (0.31 * s, -0.1, 0.53), (0.29 * s, -0.285, 0.56)], [0.09, 0.082, 0.073], clay, 6)
        with m.at(s * 0.224, -0.328, 0.3, turn=s * 0.32):
            shield(m, s)
    m.tube(key, [(0, 0.18, 0.075), (0.24, 0.32, 0.155), (0.32, 0.22, 0.38), (0.27, 0.095, 0.495)], [0.053, 0.035, 0.04, 0.068], clay, 6)


def fontaine():
    """Fontaine de la Sinne. Circular basin and two shields, Palissy IM68007286."""
    m = Model('fontaine', seed=1560, reach=1.1, ao=0.61)
    stone = 'stone@yard'
    m.lathe('paving@yard', [(1.86, -0.65), (1.86, 0.08), (1.66, 0.08), (1.66, 0.17), (0, 0.17)], 0xd8b4a1, 20)
    m.lathe(stone, [(1.47, 0.155), (1.47, 0.29), (1.39, 0.34), (1.38, 0.85), (1.47, 0.91),
                    (1.47, 1.01), (1.43, 1.055), (1.2, 1.055), (1.172, 1.01), (1.172, 0.73)], STONE, 20)
    m.lathe('metal@yard', [(1.182, 0.909), (0, 0.909)], 0x689897, 20)
    m.lathe(stone, [(0.44, 0.83), (0.44, 1.13), (0.33, 1.2), (0.33, 1.96), (0.386, 2.0), (0.386, 2.08),
                    (0.24, 2.14), (0.193, 3.04), (0.27, 3.115), (0.273, 3.2), (0.39, 3.27), (0.39, 3.38), (0, 3.38)], TRIM, 8, start=math.pi / 8)
    with m.at(0, 0, 3.38):
        lion(m)
    for i in range(4):
        with m.at(turn=math.pi * i / 2):
            m.tube('metal@yard', [(0, -0.265, 1.7), (0, -0.63, 1.74), (0, -0.875, 1.695), (0, -0.93, 1.57)],
                   [0.086, 0.052, 0.057, 0.068], 0x59645b, 7)
            m.tube('metal@near', [(0, -0.3, 1.32), (0, -0.55, 1.54), (0, -0.58, 1.716)], 0.024, IRON, 5)
            m.tube('metal@near', [(0, -0.93, 1.57), (0, -0.96, 1.34), (0, -0.975, 0.914)], [0.024, 0.02, 0.016], 0xc3e6e5, 5)
    return m


def trade_sign(m, bakery):
    key = 'metal@near:trade'
    m.box(key, (-0.072, -0.08, 2.28), (0.072, 0.015, 2.83), IRON, skip='b')
    m.tube(key, [(0, 0, 2.76), (0, -1.32, 2.76), (0, -1.46, 2.86)], [0.038, 0.032, 0.015], IRON, 5)
    m.tube(key, [(0, -0.03, 2.35), (0, -0.34, 2.42), (0, -0.64, 2.7), (0, -0.92, 2.76)], 0.024, IRON, 5)
    for d in (0.78, 1.22):
        m.tube(key, [(0, -d, 2.76), (0, -d, 2.43)], 0.016, IRON, 4)
    outline = [(0.422 * math.cos(i * math.pi / 7), 0.34 * math.sin(i * math.pi / 7)) for i in range(14)]
    with m.at(0.034, -1, 2.16, turn=math.pi / 2):
        m.extrude(key, outline, 0.068, BRASS)
    for side in (-1, 1):
        with m.at(0.037 * side, -1, 2.16, turn=math.pi / 2 * side):
            m.poly(key, [(x * 0.91, 0, z * 0.91) for x, z in outline], 0x913823 if bakery else 0x224b37)
            if bakery:
                # The baker's gilded pretzel.
                knots = [(-0.124, -0.145), (0.2, 0.121), (0.28, 0.09), (0.255, -0.045),
                         (0.13, -0.138), (0, -0.172), (-0.13, -0.138), (-0.255, -0.045), (-0.28, 0.09), (-0.2, 0.121), (0.124, -0.145)]
                m.tube(key, [(x, -0.025, z) for x, z in knots], 0.033, BRASS, 5)
            else:
                for i in range(3):
                    for j in range(3 - i):
                        x, z = 0.135 * (j - 1 + i * 0.5), 0.07 - i * 0.116
                        m.poly(key, [(x + 0.061 * math.cos(k * math.pi / 3), -0.004, z + 0.061 * math.sin(k * math.pi / 3)) for k in range(6)], BRASS)
                m.tube(key, [(0, -0.02, 0.105), (0.035, -0.02, 0.18), (0.15, -0.02, 0.205)], 0.017, BRASS, 4)


def awning(m, width):
    # Stripes follow the slope over the folding arms and the scalloped valance.
    count = 11
    for i in range(count):
        color, key = (0xffffff, 'lime@near:awning') if i % 2 == 0 else (0xfff2d5, 'lime@near:awningTrim')
        a, b = width * (i / count - 0.5), width * ((i + 1) / count - 0.5)
        m.poly(key, [(a, -1.35, 2.36), (b, -1.35, 2.36), (b, 0, 2.77), (a, 0, 2.77)], color)
        m.poly(key, [(a, -1.35, 2.36), (a, -1.35, 2.19), ((a + b) / 2, -1.35, 2.14), (b, -1.35, 2.19), (b, -1.35, 2.36)], color)
    for s in (-1, 1):
        x = s * (width / 2 - 0.14)
        m.tube('metal@near:awningIron', [(x, 0, 2.06), (x, -1.32, 2.34), (x, 0, 2.73)], 0.024, IRON, 4)
    m.tube('metal@near:awningIron', [(-width / 2, -1.32, 2.32), (width / 2, -1.32, 2.32)], 0.026, IRON, 4)


def shopfront(m, name, width, front):
    with m.at(0, front):
        if name in ('houseA', 'houseC'):
            with m.at(x=-width * 0.04):
                trade_sign(m, name == 'houseC')
        if name in ('houseB', 'houseC'):
            with m.at(x=width * 0.2):
                awning(m, 2.55 if name == 'houseB' else 3.25)
        if name in ('houseA', 'houseD'):
            with m.at(width * 0.11, -0.55, 0.58):
                # Plain oak bench with two cheek supports.
                for side in (-0.7, 0.7):
                    m.box('boards@near:bench', (side - 0.08, -0.2, -0.98), (side + 0.08, 0.22, -0.06), 0x815438, skip='dt')
                m.box('boards@near:bench', (-1, -0.27, -0.11), (1, 0.26, 0), 0xbb8254)
        # A shallow sandstone threshold covers the varying fall of the street.
        with m.at(x=-width * 0.23):
            m.box('stone@near', (-1.02, -0.43, -0.55), (1.02, 0.11, 0.032), TRIM, skip='bd')


def cellier():
    """Wine cellar cut into the slope above the square. Stone arch and barred air vents."""
    m = Model('cellier', seed=1752, reach=1.2)
    a, r = 8.86, 1.53
    door_head = 3.14
    openings = [door(a, 0.12, r * 2, door_head, 0x664332, arch=True, planks=12)]
    for s in (-1, 1):
        x = s * 4.65
        openings.append(window(a + x, 1.97, 1.38, 0.73, trim=TRIM, trim_key='stone@near', panes=(2, 1), frame=0x5d4637))
        for j in range(-2, 3):
            u = x + j * 0.237
            m.box('metal@near', (u - 0.021, 0.03, 1.95), (u + 0.021, 0.07, 2.71), IRON, skip='td')
        m.box('metal@near', (x - 0.71, 0.012, 2.35), (x + 0.71, 0.045, 2.39), IRON, skip='lr')
    m.wall('rubble@yard', (-a, 0), (a, 0), -1.32, 4, 0xf7e4c9, openings, reveal=0.28)
    m.box('rubble@yard', (-a, 0, -1.32), (a, 5.4, 4), 0xf7e4c9, skip='fd')
    m.box('stone@yard', (-a - 0.06, -0.17, 3.94), (a + 0.06, 0.51, 4.13), TRIM, skip='b')
    base = door_head + 0.12 - r
    for s in (-1, 1):
        with m.at(s * (r + 0.165), 0):
            m.box('stone@yard', (-0.17, -0.09, -0.24), (0.17, 0.12, base), STONE, skip='bd')
            m.box('stone@near', (-0.215, -0.14, base - 0.21), (0.215, 0.12, base), TRIM, skip='b')
        for z in (0.48, 1.42):
            m.tube('metal@near', [(r * s, 0.222, z), (s * 0.79, 0.222, z), (s * 0.48, 0.222, z)],
                   [0.062, 0.049, 0.017], IRON, 4)
    for i in range(13):
        start, end = math.pi * i / 13 + 0.004, math.pi * (i + 1) / 13 - 0.004
        keystone = i == 6
        outer = r + (0.48 if keystone else 0.335)
        arc = [(radius * math.cos(angle), base + radius * math.sin(angle))
               for radius, angle in ((r, start), (outer, start), (outer, end), (r, end))]
        with m.at(y=-0.16 if keystone else -0.087):
            m.extrude('stone@yard', arc, 0.24, TRIM if keystone or i % 3 == 2 else STONE)
    return m


def reposoir():
    """Banc-reposoir: lower bench and upper lintel for head-borne loads."""
    m = Model('reposoir', seed=1854, ao=0.66, reach=0.8)
    for s in (-1, 1):
        with m.at(s * 1.21, 0):
            m.box('stone', (-0.17, -0.22, -0.54), (0.17, 0.22, 1.76), STONE, bevel=0.026)
            m.box('stone', (-0.207, -0.235, 1.59), (0.207, 0.235, 1.662), TRIM)
        with m.at(s * 2.15, 0):
            m.lathe('stone', [(0.245, -0.75), (0.218, 0.6), (0.172, 0.69), (0, 0.71)], STONE, 7)
    m.box('stone', (-1.52, -0.264, 1.74), (1.52, 0.264, 1.986), TRIM, bevel=0.032)
    m.box('stone', (-1.078, -0.254, 0.308), (1.078, 0.254, 0.499), STONE, bevel=0.028)
    return m


def terrace():
    """Four metres of battered vineyard wall, pink Vosges sandstone."""
    m = Model('terrace', seed=19, ao=0.66, reach=0.65)
    rng = m.random
    key = 'rubble'
    m.box(key, (-2.02, -0.211, -0.68), (2.02, 0.279, 0.91), 0xcf9e80, skip='d')
    for j in range(5):
        h = j * 0.241 - 0.24
        x = -2
        while x < 1.98:
            w = rng.uniform(0.35, 0.83)
            if x + w > 1.78:
                w = 2 - x
            top = h + rng.uniform(0.219, 0.241)
            face = -0.38 + h * 0.12 + rng.uniform(-0.02, 0.02)
            verts = [(x, face, h), (x + w - 0.015, face, h), (x + w - 0.012, face + 0.03, top), (x + 0.012, face + 0.03, top),
                     (x, -0.19, h), (x + w - 0.015, -0.19, h), (x + w - 0.01, -0.19, top), (x + 0.012, -0.19, top)]
            m.mesh(key, verts, [(0, 1, 2, 3), (3, 2, 6, 7), (0, 3, 7, 4), (1, 5, 6, 2)], rng.choice((0xffdcbe, 0xe9afa4, 0xf3c3a6, 0xdda58a, 0xecbe9a)))
            x += w
    for i in range(7):
        x = -2 + i * 4 / 7
        m.box(key, (x, -0.338, 0.92), (x + 0.562, 0.315, rng.uniform(1.054, 1.119)), TRIM, skip='d')
    return m


def terrace_far():
    m = Model('terraceFar', seed=19, ao=0.52, reach=0.5)
    m.box('rubble', (-2.02, -0.25, -0.65), (2.02, 0.26, 0.94), 0xeab49a, skip='d')
    m.box('rubble', (-2.02, -0.31, 0.94), (2.02, 0.31, 1.054), 0xebbf9f, skip='d')
    return m


def blossoms(m, name, size, colors):
    """Leaves paired along the tips of a few stems, with open and closed buds."""
    rng = m.random
    for k in range(10):
        a = k * 2.4
        w, h = rng.uniform(0.14, 0.34) * size, rng.uniform(0.35, 0.76) * size
        x, y = math.cos(a) * w, math.sin(a) * w
        m.tube(name, [(0, 0, 0), (x, y, h)], [0.026, 0.009], 0x48583a, 3, caps=False)
        for t in (0.45, 0.74, 0.93):
            with m.at(x * t, y * t, h * t, turn=a + t * 7, scale=size):
                for s in (-1, 1):
                    m.poly(name, [(0, 0, 0), (s * 0.09, -0.067, 0.042), (s * 0.215, 0.01, -0.018),
                                  (s * 0.12, 0.077, 0.084)], rng.choice((0x456331, 0x66833c, 0x3f683b)), flat=True)
        with m.at(x, y, h, turn=a, scale=size * rng.uniform(0.71, 1.2)):
            m.lathe(name, [(0.032, -0.05), (0.082, 0.012), (0.06, 0.064), (0, 0.035)], rng.choice(colors), 4)


def rosier():
    m = Model('rosier', seed=13, ao=0.59, reach=0.35)
    with m.at(0, 0, 0.24):
        blossoms(m, 'leaf', 1.05, (0xe8293d, 0xe8616d, 0xff9187))
    m.tube('leaf', [(0, 0, -0.32), (0, 0, 0.43)], [0.045, 0.032], 0x736144, 5)
    return m


def tonneau():
    """Retired oak half-cask with iron hoops and a spill of geraniums."""
    m = Model('tonneau', seed=82, ao=0.7, reach=0.48)
    m.lathe('boards', [(0.312, -0.31), (0.33, 0.03), (0.394, 0.39), (0.391, 0.56), (0.343, 0.56), (0.341, 0.51), (0, 0.51)], 0xc98e5d, 12)
    for z, r in ((0.065, 0.355), (0.408, 0.407)):
        m.lathe('metal', [(r, z), (r, z + 0.069)], IRON, 12)
    with m.at(z=0.51):
        blossoms(m, 'leaf', 0.96, (0xfe4145, 0xe52031, 0xffb2b0))
    return m


def pressoir():
    """An old oak screw press after the 1716 Kientzheim example, inventory 9961."""
    m = Model('pressoir', seed=1716, ao=0.71, reach=1.21)
    oak, post, rim = 0xad7247, 0x855536, 0xc89262
    wood, metal = 'boards@yard', 'metal@near'
    m.box('paving@yard', (-2.52, -1.79, -0.91), (2.52, 1.79, 0.153), 0xd8bfaa, skip='d')
    for s in (-1, 1):
        m.box(wood, (s * 0.86 - 0.21, -1.31, 0.14), (s * 0.86 + 0.21, 1.28, 0.4), post)
        m.box(wood, (-1.84, 0.92 * s - 0.16, 0.37), (1.84, 0.92 * s + 0.16, 0.66), oak)
        # The uprights lean together to lock the lintel under load.
        with m.at(s * 1.48, 0, 0.27, roll=-s * 0.049):
            m.box(wood, (-0.21, -0.284, 0), (0.21, 0.284, 3.13), post, turned=True)
            for z in (0.59, 2.19, 2.36):
                m.box(wood, (-0.24, -0.31, z), (0.24, 0.31, z + 0.073), oak, skip='td')
            for z in (0.46, 2.71):
                m.tube(wood, [(0, -0.49, z), (0, 0.49, z)], 0.068, rim, 6)
        for t in (-1, 1):
            m.beam(wood, (s * 1.43, 0.16 * t, 1.51), (s * 1.42, 1.17 * t, 0.54), 0.14, 0.14, oak)
        m.box(wood, (-1.83, s * 0.34 - 0.074, 2.91), (1.83, s * 0.34 + 0.074, 3.09), oak)
    m.box(wood, (-1.56, -0.262, 2.52), (1.56, 0.262, 2.99), oak)
    m.box(wood, (-1.73, -1.11, 0.56), (1.73, 1.11, 0.77), rim)
    # Slatted maie and the oak followers that distribute the load.
    m.box(wood, (-1.11, -0.78, 0.72), (1.11, 0.78, 1.36), post)
    for s in (-1, 1):
        for i in range(-7, 8):
            x = i * 0.147
            m.box('boards@near', (x - 0.064, 0.82 * s - 0.065, 0.75), (x + 0.064, 0.82 * s + 0.065, 1.43),
                  m.random.choice((oak, post, rim)), skip='d')
        for z in (0.86, 1.32):
            m.box(wood, (-1.27, s * 0.92 - 0.053, z), (1.27, s * 0.92 + 0.053, z + 0.089), post)
        m.box(wood, (-0.99, 0.54 * s - 0.12, 1.39), (0.99, 0.54 * s + 0.12, 1.53), oak)
    for i in range(-2, 3):
        m.box(wood, (i * 0.36 - 0.093, -0.93, 1.53), (i * 0.36 + 0.093, 0.93, 1.68), post, turned=True)
    m.box(wood, (-0.91, -0.18, 1.67), (0.91, 0.18, 1.87), rim)
    m.lathe(wood, [(0.245, 1.87), (0.201, 2.35), (0.14, 2.35), (0.14, 3.49), (0, 3.49)], oak, 10)
    # A continuous wooden thread is visible above and below the beam.
    for z, turns in ((2.34, 1.7), (3.02, 4.1)):
        thread = [(0.141 * math.cos(i * math.pi / 4), 0.141 * math.sin(i * math.pi / 4),
                   z + 0.104 * i / 8) for i in range(1 + round(turns * 8))]
        m.tube('boards@near', thread, 0.037, rim, 4)
    for z in (1.91, 2.21):
        m.lathe(metal, [(0.25, z), (0.25, z + 0.057)], IRON, 10)
    m.tube(wood, [(-0.49, 0.09, 2.091), (2.41, -0.52, 2.091)], [0.087, 0.067], rim, 8)
    with m.at(0, -1.32, 0.12):
        m.lathe(wood, [(0.252, 0), (0.294, 0.49), (0.248, 0.49), (0.197, 0.094), (0, 0.094)], oak, 12)
        for z, r in ((0.09, 0.265), (0.39, 0.291)):
            m.lathe(metal, [(r, z), (r + 0.004, z + 0.041)], IRON, 12)
    m.box(wood, (-0.128, -1.44, 0.58), (0.128, -1.04, 0.67), post)
    return m


def horloge(m, gate=False):
    """The hands of the Hunawihr church clock end in bunches of grapes."""
    key, gilt = 'metal@yard', 0xe7a941 if gate else 0xebb95a
    if gate:
        m.box(key, (-1.271, -1.271, -.035), (1.271, 1.271, .041), 0x86b9c9)
    m.lathe(key, [(1.24, 0), (1.24, 0.075), (1.21, 0.102), (0, 0.102)], 0xfff9d9 if gate else 0x726e61, 24)
    m.lathe(key, [(0.846, 0.103), (0.826, 0.12), (0, 0.12)], 0x87bfca if gate else 0x807e71, 20)
    m.lathe(key, [(0.84, 0.111), (0.805, 0.14), (0.77, 0.141)], gilt, 20)
    # Paint the Roman numerals on the outer ring.
    for i, marks in enumerate(('XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI')):
        with m.at(turn=-i * math.pi / 6):
            def stroke(x0, x1):
                m.poly(key, [(x0 - 0.022, 0.88, 0.112), (x0 + 0.022, 0.88, 0.112),
                             (x1 + 0.022, 1.14, 0.112), (x1 - 0.022, 1.14, 0.112)], 0x342f31 if gate else 0xfff6d8)
            x = -sum(0.081 if c == 'I' else 0.184 for c in marks) / 2
            for c in marks:
                w = 0.081 if c == 'I' else 0.184
                if c == 'I':
                    stroke(x + w / 2, x + w / 2)
                else:
                    stroke(x + (w / 2 if c == 'V' else 0.027), x + w - 0.027)
                    stroke(x + (w / 2 if c == 'V' else w - 0.027), x + 0.027)
                x += w
    hands = ((1.128, .82), (-.956, 1.12)) if gate else ((1.12, .89), (-.23, 1.04))
    for angle, scale in hands:
        with m.at(turn=angle, scale=scale):
            m.beam(key, (0, -0.16, 0.173), (0, 0.87, 0.173), 0.045, 0.031, gilt)
            if gate:
                m.poly(key, [(-.089, .659, .215), (0, .508, .215), (.089, .659, .215), (0, .913, .215)], gilt)
                continue
            for x, y in ((-0.1, 0.43), (0, 0.43), (0.1, 0.43), (-0.05, 0.535), (0.05, 0.535), (0, 0.63)):
                with m.at(x, y, 0.19):
                    m.lathe(key, [(0.062, 0), (0.057, 0.034), (0, 0.058)], gilt, 5)
    m.lathe(key, [(0.094, 0.125), (0.1, 0.216), (0, 0.25)], gilt, 8)


def parvis(m, opening):
    """A flight of sandstone steps leads to the single gate in the curtain wall."""
    stone, rubble, metal = 'stone@yard', 'rubble@yard', 'metal@near'
    band(m, stone, opening['outline'], 0.28, 0.114, STONE, origin=(opening['u'], opening['z']))
    m.box(stone, (-1.53, -0.94, -4.1), (1.53, 1.1, 0.012), TRIM, skip='bd')
    for s in (-1, 1):
        m.box(stone, (1.46 * s - 0.22, -0.25, -0.01), (1.46 * s + 0.22, 0.1, 0.42), TRIM, skip='bd')
        m.box(stone, (1.46 * s - 0.21, -0.205, 1.75), (1.46 * s + 0.21, 0.08, 1.91), TRIM)
    rise, going = 0.171, 0.31
    for i in range(14):
        y, z = -0.924 - i * going, -(i + 1) * rise
        m.box(stone, (-1.46, y - going - 0.03, -3.49), (1.46, y, z), TRIM if i % 3 else STONE, skip='bdlr')
    for s in (-1, 1):
        x = s * 1.6
        m.box(rubble, (x - 0.213, -1.03, -4.1), (x + 0.213, 0, 0.27), TRIM, skip='bd')
        m.box(stone, (x - 0.254, -1.05, 0.27), (x + 0.254, 0, 0.41), STONE)
        edges = [(x + side, y, z) for y, top in ((-5.22, -2.13), (-0.89, 0.25))
                 for side, z in ((-0.21, -4.1), (0.21, -4.1), (0.21, top), (-0.21, top))]
        m.mesh(rubble, edges, [(0, 1, 2, 3), (0, 3, 7, 4), (1, 5, 6, 2), (3, 2, 6, 7)], TRIM)
        m.beam(stone, (x, -5.28, -2.08), (x, -0.88, 0.33), 0.5, 0.14, STONE)
        m.beam(metal, (x, -5.19, -1.52), (x, -0.94, 0.81), 0.046, 0.062, IRON)
        for k in range(8):
            y, z = -1.04 - k * 0.56, 0.75 - k * 0.307
            m.tube(metal, [(x, y, z - 0.49), (x, y, z)], 0.026, IRON, 4, caps=False)
        # Chamfered piers and projecting crown at the foot of the stairs.
        with m.at(x, -5.16, -2.44):
            m.box(stone, (-0.41, -0.41, -0.9), (0.41, 0.41, 0.31), STONE, skip='d')
            m.box(stone, (-0.311, -0.311, 0.29), (0.311, 0.311, 2.45), STONE, bevel=0.052)
            m.lathe(stone, [(0.441, 2.38), (0.52, 2.455), (0.59, 2.52), (0.59, 2.62), (0, 2.69)],
                    TRIM, 4, start=math.pi / 4)


def lavoir():
    """Hunawihr's square, open timber washhouse and the Sainte-Hune spring."""
    m = Model('lavoir', seed=108, ao=0.76, reach=1.6)
    wood, stone, metal = 'boards@yard', 'stone@yard', 'metal@yard'
    oak, post, pale = 0x997252, 0x78604c, 0xe9c5b0
    m.box(stone, (-4.04, -4.04, -1.32), (4.04, 4.04, 0.13), pale, skip='d')
    for s in (-1, 1):
        m.box(stone, (-1.9, s * 1.89 - 0.125, 0.11), (1.9, s * 1.89 + 0.125, 0.92), 0xbc967b, skip='d')
        m.box(stone, (s * 1.91 - 0.147, -2.02, 0.11), (s * 1.91 + 0.147, 2.02, 0.94), 0xcaa88b, skip='d')
        # The outer edge of the washboard stands higher than the inner lip.
        with m.at(0, -s * 1.92, 0.93, tilt=-s * 0.29):
            m.box(stone, (-2.05, -0.23, -0.104), (2.05, 0.23, 0.051), pale)
        for t in (-1, 1):
            m.beam(wood, (s * 3.74, t * 3.74, 2.91), (0, 0, 5.29), 0.165, 0.192, post)
    m.box(metal, (-1.83, -1.79, 0.54), (1.83, 1.79, 0.855), 0x547e75, skip='lrfbd')
    m.box(stone, (-0.09, -1.88, 0.64), (0.09, 1.88, 0.93), pale, skip='d')
    for k in range(4):
        with m.at(turn=k * math.pi / 2):
            for x in (-3.47, 0):
                m.box(stone, (x - 0.22, -3.69, 0.116), (x + 0.22, -3.25, 0.73), pale, skip='d')
                m.box(wood, (x - 0.138, -3.609, 0.72), (x + 0.138, -3.331, 3.16), post, turned=True, skip='td')
            m.box(wood, (-3.63, -3.61, 2.978), (3.63, -3.32, 3.185), oak)
            for s in (-1, 1):
                m.beam(wood, (s * 3.47, -3.47, 2.01), (s * 2.41, -3.47, 3.14), 0.148, 0.167, oak)
                m.beam(wood, (0, -3.47, 2.25), (s * 0.86, -3.47, 3.12), 0.144, 0.145, oak)
                for j in range(3):
                    a = s * (0.52 + j * 1.03)
                    m.beam('boards@near', (a, -4.08, 2.74), (a, -abs(a), 5.308 - abs(a) * 0.628), 0.114, 0.135, oak)
            if k != 2:
                m.box(wood, (-3.44, -3.82, 1.13), (-0.13, -3.53, 1.39), 0x7d4a39, skip='b')
                m.box(wood, (-3.51, -3.86, 1.34), (-0.085, -3.5, 1.42), oak)
    m.hip_roof('tiles', -3.47, 3.47, -3.47, 3.47, 3.35, 2.18, 0x948981, eave=0.76, thick=0.13, ridge=0.076)
    # A separate octagonal basin, fed through three curved iron spouts.
    with m.at(5.93, -0.42, 0.23):
        m.lathe(stone, [(2.14, -1.23), (2.14, 0.125), (1.96, 0.125), (1.95, 1.0), (1.79, 1.0),
                        (1.793, 0.845)], 0xc6aa96, 8, start=math.pi / 8)
        m.lathe(metal, [(1.81, 0.897), (0, 0.897)], 0x59867d, 8, start=math.pi / 8)
        with m.at(1.69, 0, 0):
            m.lathe(stone, [(0.357, 0.73), (0.357, 1.24), (0.301, 1.29), (0.28, 2.96),
                            (0.366, 3.04), (0.365, 3.15), (0.292, 3.18), (0.278, 3.51),
                            (0.232, 3.61), (0.132, 3.68), (0, 3.69)], 0xe5ac93, 8)
            for i in (-1, 0, 1):
                with m.at(turn=i * 0.78):
                    m.tube('metal@near', [(-0.2, 0, 1.73), (-0.53, 0, 1.83), (-0.69, 0, 1.79)], 0.046, IRON, 6)
                    m.tube('metal@near', [(-0.68, 0, 1.79), (-0.8, 0, 1.66), (-0.91, 0, 1.36), (-0.98, 0, 0.892)],
                           [0.029, 0.022, 0.017, 0.013], 0xcde6ef, 5)
    return m

def kougelhopf():
    """Ribbed Alsatian cakes with a sugar-dusted crown and almonds."""
    m = Model('kougelhopf', seed=152, ao=.48, reach=.23)
    key = 'leaf@near'
    for x, scale, turn in ((-.173, .99, -.348), (.158, .88, .352)):
        with m.at(x, -.011, turn=turn, scale=scale):
            profile = [(.152, .002, 0xab5a24), (.168, .083, 0xd3863b), (.117, .192, 0xc36a2d),
                       (.096, .211, 0xffdca8), (.042, .199, 0xfff0ce), (.045, .031, 0x9d461e)]
            points, faces, shades = [], [], []
            for j, (r, h, tone) in enumerate(profile):
                for i in range(20):
                    phi = i * math.pi / 10 + h * 1.86
                    k = .89 if i % 2 and j < 4 else 1
                    points.append((r * k * math.cos(phi), r * k * math.sin(phi), h))
                    shades.append(tone if not i % 2 or j > 1 else 0x9b491d)
                    if j:
                        a, b = 20 * (j - 1) + i, 20 * (j - 1) + (i + 1) % 20
                        faces.append((a, b, b + 20, a + 20))
            m.mesh(key, points, faces, shades)
            for i in range(8):
                with m.at(turn=i * math.pi / 4):
                    m.tube(key, [(.06, 0, .204), (.096, 0, .211)], [.015, .009], 0xe7b071, 4)
    return m


def wash_basket():
    """A low oval wicker hamper, a folded cloth and two small handles."""
    m = Model('washBasket', seed=35, ao=.57, reach=.36)
    around, key, cane = 14, 'paintedWood@near', 0xbb8153
    for j in range(5):
        h, r = .061 * j, .294 + .024 * j
        m.mesh(key, [(r1 * math.cos(i * math.tau / around), r1 * .677 * math.sin(i * math.tau / around), z)
                     for r1, z in ((r, h), (r + .036, h + .061)) for i in range(around)],
               [(i, (i + 1) % around, around + (i + 1) % around, around + i) for i in range(around)],
               cane if j % 2 else 0xd49d62)
    for s in (-1, 1):
        m.tube(key, [(.369 * s, -.121, .214), (.431 * s, -.074, .402), (.427 * s, .072, .402), (.37 * s, .135, .23)],
               .023, cane, 5)
    for j in range(3):
        m.box('leaf@near', (-.294, -.207, .115 + .076 * j), (.294, .18, .209 + .076 * j),
              (0x748c9a, 0xcc5946, 0xfff7df)[j], bevel=.017, skip='d')
    return m
