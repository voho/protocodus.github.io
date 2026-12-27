"""The exposed clay, farms and ruined parish church of the Crete Senesi."""
import math

from kit import Model, arched, band, hole, rect

IRON, BRONZE = 0x383b37, 0x887953
STONE, TRAVERTINE, BRICK = 0xf6e1bf, 0xfff0d8, 0xce8761


def biancana():
    """Rounded clay hummock, incised into runnels on its exposed southern face."""
    m = Model('biancana', seed=401, crease=76, ao=0.37, reach=1.1, ground=False)
    levels = [(1.26, -0.61), (1.09, -0.06), (0.8, 0.21), (0.62, 0.51), (0.47, 0.75), (0.32, 0.94), (0.17, 1.0)]
    vertices, faces, colors = [], [], []
    count = 54
    for ring, (radius, z) in enumerate(levels):
        for i in range(count):
            angle = i * math.tau / count
            flank = (1 - math.sin(angle)) * 0.5
            channel = (0.5 + 0.5 * math.cos(angle * 11 + 2.2 * math.cos(angle * 4 + 0.42 * z))) ** 2
            erosion = channel * (0.3 + 0.7 * flank) * (1 - max(0, z) ** 3)
            contour = 1.0 + 0.09 * math.cos(angle * 5 + z) + 0.11 * math.cos(angle * 3) + m.random.uniform(-0.027, 0.027)
            r = radius * contour - 0.108 * erosion
            x = 6.7 * r * math.cos(angle) - 0.7 * z
            y = 4.7 * r * math.sin(angle) + 0.8 * z
            height = 4.12 * z - 0.42 * erosion + 0.17 * math.cos(angle * 4) + m.random.uniform(-0.08, 0.08)
            vertices.append((x, y, height))
            # The efflorescence is pale on bare clay. A remnant of tawny turf
            # remains on the crown and on the gentler reverse slope.
            dry = max(0, min(1, flank * 1.5 + 0.28 - 3.6 * max(0, z - 0.75)))
            shade = (0.91 - 0.37 * erosion) * m.random.uniform(0.90, 1.04)
            colors.append(tuple((a + dry * (1.0 - a)) * shade for a in (0.62, 0.53, 0.33)))
            if ring:
                a = (ring - 1) * count + i
                b = (ring - 1) * count + (i + 1) % count
                faces.append((a, b, b + count, a + count))
    vertices.append((-0.63, 0.8, 4.25))
    colors.append((0.55, 0.46, 0.24))
    last = (len(levels) - 1) * count
    for i in range(count):
        faces.append((last + i, last + (i + 1) % count, len(vertices) - 1))
    m.mesh('lime', vertices, faces, colors)
    return m


def pozzo():
    """Travertine wellhead, forged iron arch and a bucket below its pulley."""
    m = Model('pozzo', seed=97, ao=0.72, reach=1.42)
    m.lathe('paving@yard', [(1.63, -0.78), (1.63, 0.1), (1.38, 0.1), (1.38, 0.22), (0, 0.22)], STONE, 12)
    m.lathe('stone@yard', [(1.13, 0.2), (1.13, 0.36), (1.0, 0.42), (1.0, 1.06), (1.11, 1.1),
                           (1.11, 1.27), (1.07, 1.31), (0.76, 1.31), (0.73, 1.26), (0.73, 0.3)], TRAVERTINE, 10, start=math.pi / 10)
    m.lathe('metal@yard', [(0.75, 0.32), (0, 0.32)], 0x272b27, 10)
    metal = 'metal@yard'
    for s in (-1, 1):
        with m.at(s * 0.884, 0):
            m.lathe(metal, [(0.132, 1.27), (0.132, 1.47), (0.076, 1.57), (0.064, 3.04), (0.117, 3.12),
                             (0.074, 3.26), (0, 3.49)], IRON, 7)
            for tilt in (-1, 1):
                m.tube('metal@near', [(0, 0, 2.12), (-s * 0.24, 0, 2.22), (-s * 0.43, 0, 2.55),
                                      (-s * 0.46, tilt * 0.044, 2.86)], 0.021, IRON, 4)
    arch = [(1.22 * math.cos(i * math.pi / 12), 0, 2.58 + math.sin(i * math.pi / 12) * 0.84) for i in range(13)]
    m.tube(metal, arch, 0.046, IRON, 6)
    m.tube(metal, [(-1.1, 0, 2.9), (1.1, 0, 2.9)], 0.055, IRON, 6)
    m.tube(metal, [(0, -0.083, 2.86), (0, 0.083, 2.86)], 0.18, BRONZE, 12)
    m.tube('metal@near', [(-0.135, 0, 0.4), (-0.135, 0, 2.91), (0, 0, 3.01), (0.135, 0, 2.91),
                          (0.135, 0, 1.86), (0.02, 0, 1.7)], 0.016, IRON, 4)
    with m.at(0.02, 0, 1.01):
        m.lathe('boards@near', [(0.17, 0), (0.245, 0.43), (0.2, 0.43), (0.16, 0.12), (0, 0.12)], 0x96623c, 8)
        m.tube('metal@near', [(-0.21, 0, 0.4), (-0.21, 0, 0.58), (0, 0, 0.7), (0.21, 0, 0.58), (0.21, 0, 0.4)], 0.018, IRON, 5)
    return m


def portale():
    """Deep brick entrance, terracotta coping and a timber gate folded back."""
    m = Model('portale', seed=121, reach=1.6)
    m.cuts = [('z', [0.6, 2.7])]
    w, d = 2.68, 0.54
    for sign in (-1, 1):
        front = hole(w, -0.69, 3.68, 4.95, True, reveal=d)
        m.wall('rubble', (-sign * w, -sign * d), (sign * w, -sign * d), -1.32, 4.91, STONE, [front], gable=[(w, 5.54)])
        m.wall('rubble', (w * sign, -d * sign), (w * sign, d * sign), -1.32, 4.91, STONE)
        with m.at(-sign * w, -sign * d, 0, turn=0 if sign > 0 else math.pi):
            band(m, 'stone', front['outline'], 0.227, 0.06, BRICK)
            m.box('stone@yard', (w - 0.17, -0.102, 4.03), (w + 0.17, 0.01, 4.63), TRAVERTINE, skip='b')
        for z in (0.24, 2.3):
            m.box('stone', (w * sign - 0.36 - 0.4 * sign, -0.62, z), (w * sign + 0.36 - 0.4 * sign, 0.62, z + 0.15), BRICK)
        # Recessed timber leaves at the back edge of the opening.
        with m.at(1.81 * sign, d, 0, turn=-sign * 0.12):
            m.box('boards@yard', (-0.062, 0, -0.36), (0.062, 1.8, 2.57), 0x815339)
            for h in (0.39, 2.09):
                m.box('metal@near', (-0.082, 0, h), (0.082, 1.63, h + 0.08), IRON)
    with m.at(turn=math.pi / 2):
        m.gable_roof('barrel', -d, d, -w, w, 4.91, 0.63, 0xe9b999, eave=0.25, verge=0.21, thick=0.15, ridge=0.12)
    return m


def remnant(m, key, color, profile, openings=(), low=-2.2, depth=0.7):
    """Freestanding wall with broken upper edge and open reveals on both sides."""
    outline = [(profile[0][0], low), (profile[-1][0], low), *reversed(profile)]
    loops = [outline, *openings]
    m.fill(key, [[(x, 0, z) for x, z in edge] for edge in loops], color)
    m.fill(key, [[(x, depth, z) for x, z in reversed(edge)] for edge in loops], color)
    for edge in loops:
        n = len(edge)
        vertices = [(x, y, z) for y in (0, depth) for x, z in edge]
        faces = [(i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n)]
        m.mesh(key, vertices, faces if edge is outline else [f[::-1] for f in faces], color)
    for (x0, h0), (x1, h1) in zip(profile, profile[1:]):
        if abs(h1 - h0) > 0.6 or x1 - x0 < 0.45 or low > 0:
            continue
        for i in range(round((x1 - x0) * 1.6)):
            t = m.random.uniform(0.06, 0.94)
            with m.at(x0 + t * (x1 - x0), m.random.uniform(0.09, depth - 0.09), h0 + t * (h1 - h0),
                      turn=m.random.uniform(-0.2, 0.2), roll=m.random.uniform(-0.26, 0.26)):
                m.box('rubble@yard', (-0.23, -0.19, -0.2), (0.23, 0.19, m.random.uniform(0.08, 0.31)),
                      m.random.choice((STONE, 0xcaab8b, 0xd1ae96, 0xe7d2ab)), skip='d')


def pieve():
    """Roofless San Martino in Grania. Freestanding gable, chancel arch and twin bell openings."""
    m = Model('pieve', seed=1023, ao=0.76, reach=2.2)
    brick, mortar = 0xc98b6f, 0xe1c7a6
    m.cuts = [('z', [0.74, 3.8, 6])]
    with m.at(y=-9.85):
        remnant(m, 'rubble', STONE,
                 [(-4.75, 8.53), (-4.35, 8.71), (-0.15, 10.1), (0.21, 10.06),
                  (2.12, 9.28), (3.4, 8.62), (4.75, 8.47)],
                 [rect(0, -0.54, 1.77, 3.8), rect(0, 5.85, 1.21, 1.45)])
        for w, z in ((1.24, 3.26), (0.88, 7.3)):
            m.box('stone', (-w, -0.092, z), (w, 0.72, z + 0.22), 0xdbcab7)
        for side in (-1, 1):
            for i in range(13):
                if m.random.random() < 0.32:
                    continue
                with m.at(side * 4.5, 0, i * 0.63, turn=0.083 * side):
                    m.box('stone@yard', (-0.31, -0.087, 0), (0.32, 0.46, 0.53),
                          m.random.choice((brick, STONE, 0xcdb89d)), skip='bd')
        # A lower brick annex beside the old nave.
        remnant(m, 'stone', brick, [(-8.6, 3.05), (-8.07, 3.91), (-7.23, 4.35), (-6.22, 4.91),
                 (-5.74, 4.76), (-4.41, 4.83)], [rect(-6.48, 1.55, 0.74, 1.49)], depth=0.51)
    with m.at(-8.61, -2.95, turn=-math.pi / 2):
        remnant(m, 'stone', brick, [(0, 0.81), (0.34, 1.64), (2.8, 1.83), (3.7, 2.67),
                 (4.72, 2.36), (5.18, 3.69), (6.75, 3.01)], depth=0.51)
    # The west flank has collapsed to the springing of the chancel.
    with m.at(-4.75, 9.38, turn=-math.pi / 2):
        remnant(m, 'rubble', mortar, [(0, 4.57), (3.75, 4.83), (4.47, 6.68), (5.71, 6.56), (6.5, 4.37),
                 (7.5, 4.09), (8.3, 2.83), (9.1, 1.16), (12.52, 1.36), (13.7, 2.87),
                 (16.6, 2.15), (18.4, 4.12), (18.94, 4.21)], [rect(1.59, 2.8, 1.04, 1.26)])
    with m.at(4.75, -9.27, turn=math.pi / 2):
        remnant(m, 'rubble', STONE, [(0, 8.21), (3.75, 7.67), (5.32, 6.44), (6.85, 6.82), (8.54, 6.03),
                 (10.13, 6.23), (12, 6.62), (14.83, 6.87), (15.8, 5.17), (18.5, 5.04)],
                 [rect(2.57, 4.86, 0.78, 1.35), rect(10.47, 4.62, 0.85, 1.04)])
    for y in (-7.76, -4.1, 0.08, 3.21):
        m.box('lime@yard', (3.74, y - 0.29, -1.32), (4.13, y + 0.29, 5.43), 0xf6e8d8, skip='dr')
        m.box('lime@yard', (3.65, y - 0.37, 5.36), (4.18, y + 0.37, 5.64), TRAVERTINE, skip='r')
    with m.at(y=3.96):
        opening = arched(0, -0.58, 5.04, 6.99, 1.7, 14)
        remnant(m, 'stone', brick, [(-4.73, 7.12), (-1.84, 7.12), (-0.07, 7.31), (1.39, 7.08),
                 (3.65, 6.57), (4.71, 6.83)], [opening], depth=1.02)
        band(m, 'lime', opening, 0.51, 0.15, TRAVERTINE)
        band(m, 'lime@yard', opening, 0.19, 0.24, 0xebddc6)
        for side in (-1, 1):
            with m.at(side * 2.77):
                m.box('lime@yard', (-0.33, -0.33, 4.56), (0.33, 0.08, 4.83), TRAVERTINE, skip='b')
        with m.at(x=-3.27):
            remnant(m, 'stone', brick, [(-1.48, 9.9), (1.48, 9.9)],
                     [arched(x, 7.41, 0.76, 1.93) for x in (-0.54, 0.54)], low=7.06)
            for z in (7.13, 9.82):
                m.box('stone', (-1.54, -0.12, z), (1.54, 0.82, z + 0.22), mortar)
    with m.at(y=8.67):
        remnant(m, 'rubble', mortar, [(-4.66, 4.48), (-2.32, 4.17), (1.48, 4.6), (4.32, 4.48)])
    return m


def orcio():
    """A ribbed terracotta oil jar with two ear handles."""
    m = Model('orcio', seed=488, ao=0.56, reach=0.38, crease=46)
    key, clay = 'lime', 0xd78054
    m.lathe(key, [(0.245, -0.13), (0.25, 0.065), (0.334, 0.16), (0.424, 0.43),
                  (0.479, 0.77), (0.452, 0.91), (0.397, 1.01), (0.244, 1.12),
                  (0.232, 1.175), (0.282, 1.205), (0.283, 1.26), (0.202, 1.28),
                  (0.188, 1.17), (0.257, 1.08), (0, 0.82)], clay, 12)
    for z, r in ((0.41, 0.427), (0.74, 0.484), (0.89, 0.465)):
        m.lathe(key, [(r - 0.02, z - 0.028), (r + 0.015, z), (r - 0.02, z + 0.027)], 0xe59a71, 12)
    for s in (-1, 1):
        m.tube(key, [(s * 0.405, 0, 0.89), (s * 0.551, 0, 0.937), (s * 0.58, 0, 1.046),
                     (s * 0.481, 0, 1.13), (s * 0.304, 0, 1.047)], [0.061, 0.045, 0.04, 0.042, 0.065], clay, 6)
    return m


def colonica():
    """Compact silhouette of a farm and hay barn on a neighbouring ridge."""
    m = Model('colonica', seed=487, reach=2.6)
    key, clay, wall, dark = 'lime:wall', 'barrel:roof', 0xffe6c6, 0x4d4438
    # Deep masonry below the ground line accommodates the coarse hill mesh.
    m.box(key, (-11, -6.5, -6), (11, 6.5, 6.85), wall, skip='td')
    m.hip_roof(clay, -11, 11, -6.5, 6.5, 6.87, 2.45, 0xcd8a67, eave=0.56, thick=0.23)
    m.box(key, (-3.15, -3.1, 8.04), (3.15, 3.1, 11.63), 0xf3d0a8, skip='td')
    m.hip_roof(clay, -3.15, 3.15, -3.1, 3.1, 11.61, 1.33, 0xc98d72, eave=0.44, thick=0.19)
    for x, y in ((-8.5, 2.6), (7.2, -2.35)):
        m.box(key, (x, y, 7.3), (x + 0.9, y + 0.84, 9.84), wall, skip='d')
        m.box(clay, (x - 0.11, y - 0.12, 9.82), (x + 1.04, y + 0.98, 10.1), BRICK, skip='d')
    for s in (-1, 1):
        for x in (-8.8, -5.3, -1.86, 1.86, 5.3, 8.8):
            for h in (1, 4.12):
                if h == 1 and abs(x) < 3:
                    continue
                m.poly(key, [(u * s + x, -6.56 * s, z) for u, z in rect(0, h, 1.23, 1.84)], dark)
        m.poly(key, [(x * s, -6.56 * s, z) for x, z in arched(0, -0.5, 3.32, 3.72, steps=5)], dark)
        for y in (-4.2, -0.12, 4.2):
            m.poly(key, [(s * 11.06, y + u * s, z) for u, z in rect(0, 4.12, 1.21, 1.84)], dark)
    for n in range(4):
        with m.at(turn=math.pi * n / 2):
            for x in (-1.02, 1.02):
                m.poly(key, [(u, -3.2, z) for u, z in rect(x, 9.84, 0.81, 1.06)], dark)
    with m.at(15.6, 10, -1.24, turn=math.pi / 2 + 0.07):
        m.box(key, (-8.8, -4, -6), (8.8, 4, 5.46), 0xd19270, skip='td')
        m.hip_roof(clay, -8.8, 8.8, -4, 4, 5.46, 1.68, 0xb07d63, eave=0.56, thick=0.2)
        for x in (-6.6, -2.2, 2.2, 6.6):
            m.poly(key, [(u, -4.06, z) for u, z in rect(x, -0.72, 3.71, 5.48)], dark)
    return m
