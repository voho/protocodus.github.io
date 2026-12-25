"""Madison County: a red covered bridge, farmsteads with gambrel barns and
silos, a country church, wind pumps and the turbines on the horizon."""
from kit import *

RED, WHITE, WOOD, SHINGLE = 0x9c2f26, 0xf4f1e8, 0xa98a6c, 0x8b8781
STEEL = 0xc3c9cc


def boarding(m, key, a, b, z0, z1, color, pitch=0.28, gable=None, proud=0.025, skip=()):
    """Battens over the joints of a boarded wall. Skip lists (u0, u1, z0, z1) openings."""
    length = math.dist(a, b)
    with m.along(a, b):
        n = int(length / pitch)
        for i in range(1, n):
            u = length * i / n
            top = z1
            if gable:
                pts = [(length, z1), *gable, (0, z1)]
                for (ua, za), (ub, zb) in zip(pts, pts[1:]):
                    if ub <= u <= ua and ua > ub:
                        top = za + (zb - za) * (ua - u) / (ua - ub)
            spans = [(z0, top)]
            for u0, u1, w0, w1 in skip:
                if u0 - 0.05 < u < u1 + 0.05:
                    spans = [s for lo, hi in spans for s in ((lo, min(hi, w0)), (max(lo, w1), hi)) if s[1] - s[0] > 0.05]
            tone = shade(rgb(color) if isinstance(color, int) else color, m.random.uniform(0.82, 1.08))
            for lo, hi in spans:
                m.box(key, (u - 0.025, -proud, lo), (u + 0.025, 0.0, hi), tone, turned=True, skip='bd')


def framed(u, z, w, h, panes=(2, 2), frame=WHITE, **more):
    return window(u, z, w, h, frame=frame, panes=panes, trim=WHITE, trim_key='paintedWood@near:trim', trim_width=0.11, reveal=0.08, **more)


def bridge():
    """The Cedar Covered Bridge. The road runs through it along y, and z = 0 is its deck."""
    m = Model('bridge', seed=1883, reach=3.2, ao=0.9, ground=False)
    half, w, eave = 12.5, 3.95, 4.55
    m.cuts = [('y', [-9, -6, -3, 0, 3, 6, 9]), ('z', [0.4, 1.5, 3.0])]
    side = rgb(RED)
    for s in (-1, 1):
        a, b = ((s * w, -half), (s * w, half)) if s > 0 else ((s * w, half), (s * w, -half))
        # A gap under the eave lets light in along the whole side.
        m.mesh('paintedWood@far:wall', [(a[0], a[1], -1.5), (b[0], b[1], -1.5), (b[0], b[1], 3.55), (a[0], a[1], 3.55)], [(0, 1, 2, 3)], side, turned=True)
        boarding(m, 'paintedWood@yard:wall', a, b, -1.5, 3.55, side)
        inner = s * (w - 0.06)
        m.mesh('boards', [(inner, b[1], -0.2), (inner, a[1], -0.2), (inner, a[1], 3.55), (inner, b[1], 3.55)], [(0, 1, 2, 3)], shade(rgb(WOOD), 0.85), turned=True)
        # The Town lattice: planks crossing at a steep angle, pinned between chords.
        x = s * (w - 0.3)
        for k in range(-3, 17):
            y = -half + k * 1.56
            for d, off in ((1, 0.0), (-1, 0.07)):
                p, q = (y, 0.1), (y + 4.6, 4.3)
                if d < 0:
                    p, q = (y + 4.6, 0.1), (y, 4.3)
                clip = []
                for (ya, za), (yb, zb) in ((p, q),):
                    t0 = max(0, min(1, ((-half + 0.1) - ya) / (yb - ya))) if yb > ya else max(0, min(1, ((half - 0.1) - ya) / (yb - ya)))
                    t1 = max(0, min(1, ((half - 0.1) - ya) / (yb - ya))) if yb > ya else max(0, min(1, ((-half + 0.1) - ya) / (yb - ya)))
                    clip = [(ya + (yb - ya) * t, za + (zb - za) * t) for t in (t0, t1)]
                if abs(clip[1][0] - clip[0][0]) > 0.4:
                    m.beam('boards', (x - s * off, *clip[0]), (x - s * off, *clip[1]), 0.06, 0.26, shade(rgb(WOOD), m.random.uniform(0.75, 1.05)))
        for z, h in ((0.12, 0.3), (1.0, 0.22), (3.35, 0.26), (4.3, 0.3)):
            m.box('boards', (min(x - s * 0.16, x + s * 0.06), -half + 0.05, z - h / 2), (max(x - s * 0.16, x + s * 0.06), half - 0.05, z + h / 2), shade(rgb(WOOD), 0.9))
        for i in range(9):  # knee braces up to the tie beams
            y = -half + 0.4 + i * (2 * half - 0.8) / 8
            m.beam('boards', (x - s * 0.1, y, 3.4), (x - s * 1.15, y, 4.45), 0.14, 0.16, shade(rgb(WOOD), 0.85))
    for i in range(9):
        y = -half + 0.4 + i * (2 * half - 0.8) / 8
        m.box('boards', (-w, y - 0.12, 4.4), (w, y + 0.12, 4.66), shade(rgb(WOOD), 0.9))
        if i < 8:
            y2 = y + (2 * half - 0.8) / 8
            m.beam('boards', (-w + 0.2, y, 4.56), (w - 0.2, y2, 4.56), 0.13, 0.1, shade(rgb(WOOD), 0.8))
            m.beam('boards', (w - 0.2, y, 4.53), (-w + 0.2, y2, 4.53), 0.13, 0.1, shade(rgb(WOOD), 0.8))
    # The low arched roof on closely spaced rafters.
    arc = [(-(w + 0.35) + (2 * w + 0.7) * i / 14, eave + 0.95 * math.sin(math.pi * i / 14) ** 0.85) for i in range(15)]
    long_ = half + 0.55
    for i in range(14):
        (xa, za), (xb, zb) = arc[i], arc[i + 1]
        m.mesh('slate@far:roof', [(xa, -long_, za), (xb, -long_, zb), (xb, long_, zb), (xa, long_, za)], [(0, 1, 2, 3)], 0xa7a39c)
        m.mesh('boards', [(xa, -long_, za - 0.09), (xb, -long_, zb - 0.09), (xb, long_, zb - 0.09), (xa, long_, za - 0.09)], [(3, 2, 1, 0)], shade(rgb(WOOD), 0.6), turned=True)
        for y, s in ((-long_, -1), (long_, 1)):
            q = [(xa, y, za - 0.09), (xb, y, zb - 0.09), (xb, y, zb), (xa, y, za)]
            m.poly('paintedWood@far:trim', q if s < 0 else q[::-1], WHITE)
    # Portals: a boarded gable with slanting jambs, trimmed in white.
    opening = [(-3.3, -0.2), (3.3, -0.2), (3.3, 3.35), (2.35, 4.25), (-2.35, 4.25), (-3.3, 3.35)]
    front = [(-w - 0.05, -1.5), (w + 0.05, -1.5), *[(x, z - 0.06) for x, z in reversed(arc) if abs(x) <= w + 0.06]]
    front = [front[0], front[1], (w + 0.05, eave - 0.05), *front[2:], (-w - 0.05, eave - 0.05)]
    for turn in (0, math.pi):
        with m.at(0, 0, 0, turn=turn):
            with m.at(0, -half - 0.12, 0):
                m.fill('paintedWood@far:wall', [[(x, 0, z) for x, z in front], [(x, 0, z) for x, z in opening]], side, turned=True)
                m.fill('boards', [[(x, 0.12, z) for x, z in reversed(front)], [(x, 0.12, z) for x, z in reversed(opening)]], shade(rgb(WOOD), 0.85), turned=True)
                for i, (x, z) in enumerate(opening):
                    x2, z2 = opening[(i + 1) % 6]
                    if i:
                        m.poly('paintedWood:trim', [(x, 0, z), (x, 0.12, z), (x2, 0.12, z2), (x2, 0, z2)], WHITE)
                band(m, 'paintedWood@far:trim', opening, 0.24, 0.05, WHITE)
                for s in (-1, 1):
                    a, b = sorted((s * (w - 0.12), s * (w + 0.08)))
                    m.box('paintedWood@far:trim', (a, -0.05, -1.5), (b, 0.3, eave - 0.05), WHITE)
                    x = s * (w - 0.33)
                    for i in range(2):
                        m.box('paintedWood@yard:wall', (x - 0.02, -0.02, -1.5), (x + 0.02, 0, 4.4), shade(side, 0.8), skip='bd')
                for i in range(13):  # battens above the opening
                    x = -3.0 + i * 0.5
                    lo = 4.5 if abs(x) < 2.4 else 4.5 - (abs(x) - 2.4) * 0.95
                    hi = min(z for z in [eave + 0.95 * math.sin(math.pi * (x + w + 0.35) / (2 * w + 0.7)) ** 0.85]) - 0.12
                    if hi - lo > 0.1:
                        m.box('paintedWood@yard:wall', (x - 0.025, -0.025, lo), (x + 0.025, 0, hi), shade(side, m.random.uniform(0.85, 1.1)), skip='bd')
            # White board railings guide the road onto the deck.
            for s in (-1, 1):
                for i in range(5):
                    x, y = s * (3.75 + 0.1 * i), -half - 0.5 - i * 2.0
                    m.box('paintedWood:trim', (x - 0.07, y - 0.07, -1.4), (x + 0.07, y + 0.07, 1.12), WHITE)
                    if i < 4:
                        x2, y2 = s * (3.75 + 0.1 * (i + 1)), y - 2.0
                        for z in (0.42, 0.92):
                            m.beam('paintedWood:trim', (x - s * 0.09, y, z), (x2 - s * 0.09, y2, z), 0.04, 0.2, WHITE)
    # Deck planks and the stone abutments.
    for i in range(82):
        y = -half + (i + 0.5) * 2 * half / 82
        m.box('boards', (-w + 0.1, y - 0.142, -0.08), (w - 0.1, y + 0.142, 0.045 + m.random.uniform(-0.006, 0.006)), shade(rgb(0xc2ab92), m.random.uniform(0.72, 1.05)), skip='dlr')
    for s in (-1, 1):  # tracks worn by the wheels
        m.box('boards', (s * 1.0 - 0.36, -half, 0.03), (s * 1.0 + 0.36, half, 0.07), shade(rgb(0xc2ab92), 0.95), turned=True, skip='d')
        a, b = sorted((s * half, s * (half - 3.4)))
        m.box('rubble@far:base', (-w - 0.25, a, -7), (w + 0.25, b, -0.85), 0xf0e6d4)
    for x in (-3.2, -1.1, 1.1, 3.2):
        m.box('boards', (x - 0.16, -half + 0.3, -0.75), (x + 0.16, half - 0.3, -0.09), shade(rgb(WOOD), 0.6), skip='t')
    m.box('metal@far', (-w + 0.3, -half + 3.4, -7), (w - 0.3, half - 3.4, -1.45), 0x120f0c, skip='td')
    return m


def gambrel(half, z, low=0.42, high=0.78, rise=5.0):
    """The profile of a barn roof from the right eave over the ridge to the left one."""
    return [(half, z), (half * (1 - low * 0.62), z + rise * 0.56), (0, z + rise), (-half * (1 - low * 0.62), z + rise * 0.56), (-half, z)]


def barn():
    """A red gambrel barn, thirty by forty feet, with its hay hood to the road."""
    m = Model('barn', seed=30, reach=3)
    m.cuts = [('z', [0.5, 1.8, 3.6]), ('y', [-6, -2, 2, 6])]
    half, deep, z, rise = 5.4, 9.0, 4.3, 5.2
    roof = gambrel(half, z, rise=rise)
    ends = [(p + half, h) for p, h in roof]
    side = rgb(RED)
    for turn, big in ((0, True), (math.pi, False)):
        with m.at(0, 0, 0, turn=turn):
            a, b = (-half, -deep), (half, -deep)
            doors = [(half - 1.9, half + 1.9, 0.0, 3.3)]
            loft = (half - 0.9, half + 0.9, 5.4, 7.3)
            m.wall('paintedWood@far:wall', a, b, 0.5, z, side, [framed(1.6, 1.5, 0.7, 0.8), framed(2 * half - 1.6, 1.5, 0.7, 0.8)], gable=ends[1:-1])
            boarding(m, 'paintedWood@yard:wall', a, b, 0.5, z, side, gable=ends[1:-1], skip=[*doors, loft, (1.1, 2.1, 1.3, 2.5), (2 * half - 2.1, 2 * half - 1.1, 1.3, 2.5)])
            with m.at(0, -deep, 0):
                for s in (-1, 1):  # a pair of sliding doors with white crosses
                    x0, x1 = sorted((s * 0.03, s * 1.9))
                    m.box('paintedWood:door', (x0, -0.12, 0.1), (x1, -0.04, 3.3), shade(side, 0.9), turned=True, skip='b')
                    for p, q in (((x0, 0.18), (x1, 0.18)), ((x0, 3.22), (x1, 3.22)), ((x0, 1.7), (x1, 1.7)), ((x0 + 0.07, 0.1), (x0 + 0.07, 3.3)), ((x1 - 0.07, 0.1), (x1 - 0.07, 3.3)), ((x0, 0.2), (x1, 1.7)), ((x0, 1.7), (x1, 0.2))):
                        m.beam('paintedWood:trim', (p[0], -0.14, p[1]), (q[0], -0.14, q[1]), 0.04, 0.15, WHITE)
                m.box('metal@near', (-3.9, -0.16, 3.36), (3.9, -0.08, 3.46), 0x55585a)
                m.box('paintedWood:trim', (-0.95, -0.07, 5.35), (0.95, 0, 7.35), WHITE, skip='b')
                m.box('paintedWood:door', (-0.8, -0.1, 5.5), (0.8, -0.02, 7.2), shade(side, 0.75), turned=True, skip='b')
                for s in (-1, 1):
                    m.box('paintedWood:trim', (s * half - 0.09, -0.06, 0.5), (s * half + 0.09, 0.09, z), WHITE)
    for turn in (0, math.pi):
        with m.at(0, 0, 0, turn=turn):
            a, b = (half, -deep), (half, deep)
            us = [2.4 + i * 3.3 for i in range(5)]
            m.wall('paintedWood@far:wall', a, b, 0.5, z, side, [framed(u, 1.5, 0.7, 0.8) for u in us])
            boarding(m, 'paintedWood@yard:wall', a, b, 0.5, z, side, skip=[(u - 0.5, u + 0.5, 1.3, 2.5) for u in us])
    m.box('rubble:base', (-half - 0.12, -deep - 0.12, -1.5), (half + 0.12, deep + 0.12, 0.52), 0xf0e6d4, skip='d')
    # Roof: two pitches a side, flared over the eaves, with the hood in front.
    out = [(half + 0.55, z - 0.42), *roof[1:-1], (-half - 0.55, z - 0.42)]
    y0, y1 = -deep - 0.45, deep + 0.45
    for i, ((xa, za), (xb, zb)) in enumerate(zip(out, out[1:])):
        hood = -1.5 if i in (1, 2) else 0
        ring = [(xa, y0, za), (xa, y1, za), (xb, y1, zb), (xb, y0 + hood, zb)]
        m.slab('slate@far:roof', ring, 0.1, SHINGLE, under=shade(rgb(WOOD), 0.5))
        for y, h in ((y0, hood), (y1, 0)):
            m.beam('paintedWood@yard:trim', (xa, y, za - 0.12), (xb, y + h, zb - 0.12), 0.05, 0.22, WHITE)
    for y in (-4, 4):  # louvred cupolas
        with m.at(0, y, z + rise - 0.35):
            m.box('paintedWood:trim', (-0.62, -0.62, 0), (0.62, 0.62, 1.35), WHITE, skip='d')
            for t in range(4):
                with m.at(0, 0, 0, turn=t * math.pi / 2):
                    for k in range(5):
                        m.box('paintedWood@near:trim', (-0.42, -0.67, 0.5 + k * 0.15), (0.42, -0.62, 0.59 + k * 0.15), 0xb9b6ac, skip='b')
            m.hip_roof('slate:roof', -0.62, 0.62, -0.62, 0.62, 1.35, 0.75, SHINGLE, eave=0.16, thick=0.05)
            m.tube('metal@near', [(0, 0, 2.0), (0, 0, 3.0)], 0.02, 0x3a3a38, sides=5)
            m.beam('metal@near', (-0.35, 0, 2.7), (0.4, 0, 2.7), 0.02, 0.1, 0x3a3a38)
    return m


def silo():
    """A concrete stave silo with steel hoops and a ribbed dome, and a blue one beside it."""
    m = Model('silo', seed=12, reach=3)
    for x, y, r, high, wall, dome in ((0, 0, 2.5, 14.5, 0xcfcac0, 0xd5dade), (6.1, 1.5, 3.0, 18.5, 0x24477c, 0x24477c)):
        with m.at(x, y, 0):
            rows = [i * high / 6 for i in range(7)]
            m.lathe('lime@far:base' if x == 0 else 'metal@far', [(r + 0.15, -1.5), (r + 0.15, 0.4), (r, 0.4), *[(r, z) for z in rows[1:]]], [0xb9b3a6, 0xb9b3a6] + [wall] * 7, sides=26)
            for i in range(int(high / 0.75)):
                z = 0.8 + i * 0.75
                m.lathe('metal@yard', [(r + 0.012, z - 0.025), (r + 0.035, z), (r + 0.012, z + 0.025)], 0x8f9290 if x == 0 else 0x1d3b69, sides=26)
            m.lathe('metal@far', [(r + 0.1, high), (r * 0.94, high + r * 0.34), (r * 0.72, high + r * 0.66), (r * 0.38, high + r * 0.86), (0, high + r * 0.93)], dome, sides=26)
            if x:
                m.lathe('metal@far', [(r + 0.02, high - 3.2), (r + 0.02, high - 2.4)], 0xf0efe8, sides=26)
            # The covered ladder.
            m.box('metal:chute', (-0.4, -r - 0.55, 0.6), (0.4, -r + 0.2, high + 0.3), STEEL if x == 0 else 0x1d3b69)
            m.lathe('metal@near', [(0.14, high + r * 0.9), (0.14, high + r * 0.9 + 0.4), (0.24, high + r * 0.9 + 0.45), (0, high + r * 0.9 + 0.6)], STEEL, sides=10)
    return m


def bins():
    """Corrugated grain bins on their pads."""
    m = Model('bins', seed=7, reach=2.4)
    for x, r, high in ((0, 3.4, 5.6), (8.2, 3.4, 5.6), (17.4, 4.6, 7.0)):
        with m.at(x, 0, 0):
            m.lathe('lime', [(r + 0.3, -1), (r + 0.3, 0.18), (r, 0.18)], 0xc6c1b6, sides=28)
            rings = []
            n = int(high / 0.28)
            for i in range(n + 1):
                z = 0.18 + i * high / n
                rings.append((r + (0.03 if i % 2 else -0.02), z))
            m.lathe('metal', rings, [shade(rgb(STEEL), 0.98 if i % 2 else 0.8) for i in range(len(rings))], sides=28)
            m.lathe('metal@far', [(r + 0.14, high + 0.12), (0.55, high + 0.18 + r * 0.52), (0.5, high + 0.5 + r * 0.52), (0, high + 0.55 + r * 0.52)], 0xb7bdc0, sides=28)
            for k in range(28):
                a = k / 28 * math.tau
                m.beam('metal@near', (math.cos(a) * (r + 0.12), math.sin(a) * (r + 0.12), high + 0.17), (math.cos(a) * 0.6, math.sin(a) * 0.6, high + 0.22 + r * 0.52), 0.05, 0.05, 0xa5abae)
            m.box('metal', (-0.55, -r - 0.1, 0.5), (0.55, -r + 0.2, 1.7), 0x9aa0a3)
            for k in range(12):
                m.beam('metal@near', (r * 0.7 - 0.22, -r * 0.76, 0.6 + k * high / 13), (r * 0.7 + 0.22, -r * 0.72, 0.6 + k * high / 13), 0.03, 0.03, 0x8a9093)
    m.tube('metal', [(-4.5, -4.2, 0.4), (3.0, -1.2, 8.3), (17.4, 0.4, 10.4)], 0.13, 0xc9502c, sides=8)
    return m


def farmhouse():
    """A white clapboard house with a wrapped porch and a second gable."""
    m = Model('farmhouse', seed=44, reach=2)
    m.cuts = [('z', [0.8, 1.8, 3.4, 4.8]), ('x', [-3, 0, 3])]
    white, top = rgb(WHITE), 6.2
    w = lambda u, z, h=1.45, ww=0.85: framed(u, z, ww, h, panes=(1, 2), shutter=0x2f4a3c)
    key = 'paintedWood@far:wall'
    walls = [((-5, -3.6), (5, -3.6), [door(5.0, 0.5, 1.0, 2.1, color=0x2f4a3c, trim=WHITE, trim_key='paintedWood@near:trim', glass=0.9), w(2.2, 1.2), w(7.8, 1.2), w(2.2, 4.1), w(5.0, 4.1), w(7.8, 4.1)], None),
             ((5, -3.6), (5, 3.6), [w(2.0, 1.2), w(5.2, 1.2), w(2.0, 4.1), w(5.2, 4.1), framed(3.6, 6.7, 0.6, 0.9, panes=(1, 2))], [(3.6, 9.3)]),
             ((5, 3.6), (-5, 3.6), [w(3, 1.2), w(7, 1.2), w(3, 4.1), w(7, 4.1)], None),
             ((-5, 3.6), (-5, -3.6), [w(2.0, 1.2), w(5.2, 1.2), w(2.0, 4.1), w(5.2, 4.1), framed(3.6, 6.7, 0.6, 0.9, panes=(1, 2))], [(3.6, 9.3)])]
    for a, b, openings, gable in walls:
        m.wall(key, a, b, 0.5, top, white, openings, gable=gable, reveal=0.08)
        length = math.dist(a, b)
        with m.along(a, b):  # clapboards throw a line of shade every hand's breadth
            rows = int((top - 0.5) / 0.19)
            for i in range(rows):
                z = 0.5 + i * 0.19
                spans = [(0, length)]
                for o in openings:
                    if o['z'] - 0.14 < z < o['z'] + o['h'] + 0.12:
                        u0, u1 = o['u'] - o['w'] / 2 - 0.12, o['u'] + o['w'] / 2 + 0.12
                        spans = [s for lo, hi in spans for s in ((lo, min(hi, u0)), (max(lo, u1), hi)) if s[1] - s[0] > 0.05]
                for lo, hi in spans:
                    m.mesh('paintedWood@near:wall', [(lo, -0.026, z), (hi, -0.026, z), (hi, -0.004, z + 0.19), (lo, -0.004, z + 0.19), (lo, 0, z), (hi, 0, z)], [(0, 1, 2, 3), (5, 1, 0, 4)], white)
            for u in (0.0, length):
                m.box('paintedWood:trim', (u - 0.08, -0.045, 0.5), (u + 0.08, 0.02, top), WHITE, skip='b')
    m.box('rubble:base', (-5.06, -3.66, -1.5), (5.06, 3.66, 0.52), 0xe6ded0, skip='d')
    m.gable_roof('slate@far:roof', -5, 5, -3.6, 3.6, top, 3.1, SHINGLE, eave=0.45, verge=0.4, thick=0.12, under=WHITE)
    # A cross gable over the door.
    with m.at(0, -3.6, top):
        m.wall(key, (-1.7, 0), (1.7, 0), 0, 0.3, white, [framed(1.7, 0.35, 0.6, 0.85, panes=(1, 2))], gable=[(1.7, 2.15)])
        with m.at(0, 0, 0, turn=-math.pi / 2):
            m.gable_roof('slate@far:roof', -3.2, 0, -1.7, 1.7, 0.3, 1.85, SHINGLE, eave=0.35, verge=0.35, thick=0.1, under=WHITE)
    # Porch across the front and round the corner.
    m.box('boards', (-5.6, -6.0, 0.25), (6.9, -3.6, 0.42), 0xb9b4a8)
    m.box('boards', (5.0, -3.6, 0.25), (6.9, 1.6, 0.42), 0xb9b4a8)
    m.box('rubble:base', (-5.5, -5.9, -1.2), (6.8, -3.6, 0.25), 0xe6ded0, skip='d')
    m.box('boards', (-1.0, -6.7, -0.3), (1.0, -6.0, 0.18), 0xb9b4a8)
    m.slab('slate@far:roof', [(-5.9, -6.3, 2.95), (7.2, -6.3, 2.95), (5.0, -3.6, 3.75), (-5.9, -3.6, 3.75)], 0.12, SHINGLE, under=WHITE)
    m.slab('slate@far:roof', [(7.2, -6.3, 2.95), (7.2, 1.9, 2.95), (5.0, 1.9, 3.75), (5.0, -3.6, 3.75)], 0.12, SHINGLE, under=WHITE)
    posts = [(-5.5, -5.9), (-3.0, -5.9), (-1.1, -5.9), (1.1, -5.9), (3.9, -5.9), (6.8, -5.9), (6.8, -2.4), (6.8, 1.5)]
    for x, y in posts:
        m.box('paintedWood:trim', (x - 0.07, y - 0.07, 0.42), (x + 0.07, y + 0.07, 2.9), WHITE, skip='td')
        for s in (-1, 1):
            m.beam('paintedWood@near:trim', (x, y, 2.45), (x + s * 0.38 * (y < -5), y + s * 0.38 * (y > -5), 2.86), 0.05, 0.09, WHITE)
    for i, (p, q) in enumerate(zip(posts, posts[1:])):
        if i == 2:
            continue
        for z in (0.6, 1.25):
            m.beam('paintedWood@near:trim', (*p, z), (*q, z), 0.05, 0.07, WHITE)
        n = int(math.dist(p, q) / 0.17)
        for k in range(1, n):
            x, y = p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n
            m.box('paintedWood@near:trim', (x - 0.016, y - 0.016, 0.6), (x + 0.016, y + 0.016, 1.25), WHITE, skip='td')
    chimney(m, 1.6, 0.2, 8.2, 2.1, 0.75, 0.6, key='stone:chimney', color=0xb5735a, cap='pots')
    for x in (-4.2, 2.5):
        pot_rows(m, x, -5.7)
    return m


def pot_rows(m, x, y):
    for i in range(40):
        p = Vector((x + m.random.uniform(-0.35, 0.35), y + m.random.uniform(-0.2, 0.2), 0.62 + m.random.uniform(-0.1, 0.25)))
        q = [p + Vector((m.random.uniform(-0.08, 0.08), m.random.uniform(-0.08, 0.08), m.random.uniform(-0.08, 0.08))) for _ in range(3)]
        m.poly('metal@near', q, 0xd23a4a if i % 3 == 0 else 0x4a6a34, flat=True)


def church():
    """A white country church with its steeple."""
    m = Model('church', seed=71, reach=2.6)
    m.cuts = [('z', [0.8, 2.2, 3.8]), ('y', [-3, 1, 5])]
    white, top, key = rgb(WHITE), 4.6, 'paintedWood@far:wall'
    tall = lambda u: window(u, 1.3, 0.95, 2.6, frame=WHITE, panes=(2, 5), arch=0.75, trim=WHITE, trim_key='paintedWood@near:trim', reveal=0.08)
    with m.at(0, 0, 0, turn=math.pi / 2):
        m.wall(key, (-6, -3.8), (7, -3.8), 0.4, top, white, [tall(u) for u in (2.2, 5.2, 8.2, 11.0)])
        m.wall(key, (7, 3.8), (-6, 3.8), 0.4, top, white, [tall(u) for u in (2.0, 4.8, 7.8, 10.8)])
        m.wall(key, (7, -3.8), (7, 3.8), 0.4, top, white, gable=[(3.8, 8.6)])
        m.wall(key, (-6, 3.8), (-6, -3.8), 0.4, top, white, [tall(1.3), tall(6.3)], gable=[(3.8, 8.6)])
        m.gable_roof('slate@far:roof', -6, 7, -3.8, 3.8, top, 4.0, SHINGLE, eave=0.4, verge=0.3, thick=0.1, under=WHITE)
    m.box('rubble:base', (-3.86, -6.06, -1.5), (3.86, 7.06, 0.42), 0xe6ded0, skip='d')
    with m.at(0, -6.9, 0):  # the tower stands in front of the gable
        for a, b, o in (((-1.5, -1.4), (1.5, -1.4), [door(1.5, 0.4, 1.5, 2.5, color=0x6a2a22, trim=WHITE, trim_key='paintedWood@near:trim', glass=0.6), tall(1.5) | {'outline': arched(1.5, 5.2, 0.8, 1.5, 0.6), 'z': 5.2, 'h': 1.5, 'w': 0.8}]),
                        ((1.5, -1.4), (1.5, 1.6), []), ((1.5, 1.6), (-1.5, 1.6), []), ((-1.5, 1.6), (-1.5, -1.4), [])):
            m.wall(key, a, b, 0.4, 8.6, white, o)
        m.box('rubble:base', (-1.56, -1.46, -1.5), (1.56, 1.6, 0.42), 0xe6ded0, skip='d')
        m.box('paintedWood@far:trim', (-1.75, -1.65, 8.5), (1.75, 1.85, 8.75), WHITE)
        for a, b in (((-1.2, -1.1), (1.2, -1.1)), ((1.2, -1.1), (1.2, 1.3)), ((1.2, 1.3), (-1.2, 1.3)), ((-1.2, 1.3), (-1.2, -1.1))):
            m.wall(key, a, b, 8.75, 11.0, white, [window(1.2, 9.1, 0.9, 1.5, frame=0x8f8c84, panes=(1, 8), arch=0.45, trim=WHITE, trim_key='paintedWood@near:trim', reveal=0.1)])
        m.box('paintedWood@far:trim', (-1.4, -1.3, 10.95), (1.4, 1.5, 11.15), WHITE)
        with m.at(0, 0.1, 11.15):
            m.lathe('slate@far:roof', [(1.55, 0), (0.06, 6.2)], SHINGLE, sides=8, start=math.pi / 8)
            m.beam('metal@yard', (0, 0, 6.1), (0, 0, 7.4), 0.07, 0.07, WHITE, up=Vector((0, 1, 0)))
            m.beam('metal@yard', (-0.35, 0, 6.95), (0.35, 0, 6.95), 0.07, 0.07, WHITE)
        for i in range(3):
            m.box('lime', (-1.3, -1.5 - 0.35 * (3 - i), -0.6), (1.3, -1.4, 0.13 * (i + 1)), 0xc6c1b6, skip='bd')
    return m


def shed():
    """A steel machine shed with its door open on a green tractor."""
    m = Model('shed', seed=8, reach=2.4)
    grey, top = 0xb9beb8, 4.6
    m.cuts = [('z', [1, 2.6])]
    for a, b, o, g in (((-7.5, -5), (7.5, -5), [hole(4.2, 0, 5.0, 4.0, reveal=0.25)], None), ((7.5, -5), (7.5, 5), [], [(5, 6.6)]), ((7.5, 5), (-7.5, 5), [], None), ((-7.5, 5), (-7.5, -5), [], [(5, 6.6)])):
        m.wall('metal@far:wall', a, b, 0, top, grey, o, gable=g)
        length = math.dist(a, b)
        with m.along(a, b):
            for i in range(int(length / 0.45)):
                u = (i + 0.5) * 0.45
                if o and 1.6 < u < 6.8:
                    m.box('metal@near:wall', (u - 0.03, -0.03, 4.02), (u + 0.03, 0, top), 0xc6cbc5, skip='bd')
                else:
                    m.box('metal@near:wall', (u - 0.03, -0.03, 0), (u + 0.03, 0, top + (2 * min(u, length - u) / length * 2.0 if g else 0)), 0xc6cbc5, skip='bd')
            m.box('metal:trim', (0, -0.05, -0.8), (length, 0.02, 0.9), 0x7a2a22, skip='bd') if not o else None
    m.gable_roof('metal@far:roof', -7.5, 7.5, -5, 5, top, 2.0, 0xd2d6d4, eave=0.3, verge=0.25, thick=0.08)
    m.box('metal', (-7.3, -4.8, 0), (7.3, 4.8, 0.03), 0x5a5248, skip='d')
    m.box('metal:wall', (-0.7, -5.14, 0.05), (4.4, -5.04, 4.1), 0xa9aea8)
    with m.at(-3.3, -2.0, 0, turn=0.12):
        tractor_parts(m)
    return m


def tractor_parts(m):
    green, yellow, dark = 0x2d6a2f, 0xe8c21f, 0x1b1c1e
    m.box('metal', (-0.42, -2.0, 0.95), (0.42, 0.3, 1.65), green, bevel=0.05)
    m.box('metal', (-0.44, -1.9, 1.22), (0.44, 0.2, 1.32), yellow)
    m.box('metal', (-0.4, -2.06, 1.0), (0.4, -1.98, 1.55), dark)
    m.box('metal', (-0.62, 0.3, 0.9), (0.62, 1.6, 1.35), green, bevel=0.04)
    m.box('metal', (-0.72, 0.25, 1.35), (0.72, 1.55, 2.65), 0x26333a)
    m.box('metal', (-0.8, 0.15, 2.65), (0.8, 1.65, 2.78), green, bevel=0.03)
    m.tube('metal', [(0.3, -1.1, 1.6), (0.3, -1.1, 2.5)], 0.05, dark, sides=8)
    for s in (-1, 1):
        for y, r, w, x in ((1.05, 0.88, 0.46, 1.0), (-1.55, 0.5, 0.28, 0.78)):
            m.tube('metal', [(s * (x - w / 2), y, r), (s * (x + w / 2), y, r)], r, dark, sides=20)
            m.tube('metal', [(s * (x + w / 2), y, r), (s * (x + w / 2 + 0.02), y, r)], r * 0.55, yellow, sides=14)
        a, b = sorted((s * 0.75, s * 1.25))
        m.box('metal', (a, 0.3, 1.72), (b, 1.7, 1.8), green, bevel=0.02)


def tractor():
    m = Model('tractor', seed=4, reach=1.0)
    tractor_parts(m)
    return m


def wind_pump():
    """The multi-bladed wind pump of a stock well."""
    m = Model('windPump', seed=4, reach=0.8)
    high, foot, neck = 10.5, 1.25, 0.16
    legs = [(sx, sy) for sx in (-1, 1) for sy in (-1, 1)]
    at = lambda s, z: Vector((s[0] * (foot + (neck - foot) * z / high), s[1] * (foot + (neck - foot) * z / high), z))
    for s in legs:
        m.beam('metal', at(s, -0.4), at(s, high), 0.06, 0.06, 0x9ba0a0)
    order = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    levels = [0.3, 2.6, 4.7, 6.6, 8.2, 9.5]
    for za, zb in zip(levels, levels[1:]):
        for i in range(4):
            a, b = order[i], order[(i + 1) % 4]
            m.beam('metal', at(a, zb), at(b, zb), 0.035, 0.035, 0x9ba0a0)
            m.beam('metal@yard', at(a, za), at(b, zb), 0.018, 0.018, 0x9ba0a0)
            m.beam('metal@yard', at(b, za), at(a, zb), 0.018, 0.018, 0x9ba0a0)
    m.tube('metal@yard', [(0, 0, 0), (0, 0, high)], 0.02, 0x8a8f8f, sides=5)
    with m.at(0, 0, high + 0.35, turn=0.5):
        m.tube('metal', [(0, -0.45, 0), (0, 0.3, 0)], 0.13, 0x8a8f8f, sides=10)
        for i in range(18):
            with m.at(0, -0.5, 0):
                a = i / 18 * math.tau
                d, t = Vector((math.cos(a), 0, math.sin(a))), Vector((-math.sin(a), 0, math.cos(a)))
                y = Vector((0, 1, 0))
                inner, outer = 0.42, 1.38
                q = [d * inner - t * 0.07 - y * 0.05, d * outer - t * 0.17 - y * 0.1, d * outer + t * 0.17 + y * 0.1, d * inner + t * 0.07 + y * 0.05]
                m.poly('metal', q, 0xc9cdcc)
        for r in (0.6, 1.2):
            ring = [(math.cos(i / 24 * math.tau) * r, -0.5, math.sin(i / 24 * math.tau) * r) for i in range(25)]
            for p, q in zip(ring, ring[1:]):
                m.beam('metal@yard', p, q, 0.02, 0.02, 0x9ba0a0)
        m.beam('metal', (0, 0.2, 0), (0, 1.9, 0), 0.04, 0.04, 0x9ba0a0)
        m.fill('metal', [[(0, 1.3, -0.12), (0, 2.6, -0.45), (0, 2.6, 0.45), (0, 1.3, 0.12)]], 0xb5402f)
    with m.at(3.2, 0.6, 0):
        m.lathe('metal', [(1.3, -0.3), (1.3, 0.6), (1.22, 0.6), (1.22, 0.46), (0, 0.46)], [0x8f9494, 0x8f9494, 0x8f9494, 0x34474c, 0x34474c], sides=20)
    return m


def turbine():
    """A modern wind turbine. The rotor is a model of its own."""
    m = Model('turbine', seed=1, ground=False, ao=0)
    m.lathe('metal@far', [(2.2, -2), (2.1, 0), (1.9, 30), (1.6, 60), (1.3, 78)], 0xe9ecec, sides=16)
    m.box('metal@far', (-1.7, -2.6, 77.6), (1.7, 7.4, 81.2), 0xe4e8e8, bevel=0.5)
    return m


def rotor():
    m = Model('rotor', seed=1, ground=False, ao=0, crease=60)
    m.tube('metal@far', [(0, 1.2, 0), (0, -0.6, 0), (0, -1.7, 0)], [1.6, 1.5, 0.35], 0xe4e8e8, sides=14)
    for k in range(3):
        a = k / 3 * math.tau + 0.5
        d, t, y = Vector((math.cos(a), 0, math.sin(a))), Vector((-math.sin(a), 0, math.cos(a))), Vector((0, 1, 0))
        rows = [(1.2, 0.9, 0.9), (5, 1.5, 0.75), (10, 1.7, 0.45), (24, 1.05, 0.24), (40, 0.35, 0.1)]
        verts = []
        for r, c, thick in rows:
            twist = 0.5 * (1 - r / 40)
            u = (t * math.cos(twist) + y * math.sin(twist))
            v = d.cross(u)
            verts += [d * r - u * c * 0.35, d * r + v * thick / 2, d * r + u * c, d * r - v * thick / 2]
        faces = [(j * 4 + i, j * 4 + (i + 1) % 4, j * 4 + 4 + (i + 1) % 4, j * 4 + 4 + i) for j in range(4) for i in range(4)] + [(16, 17, 18, 19)]
        m.mesh('metal@far', verts, faces, 0xeef0f0)
    return m


def water_tower():
    """The town's water tower on its legs, over the horizon at Winterset."""
    m = Model('waterTower', seed=1, reach=4)
    pale = 0xdfe7ea
    m.lathe('metal@far', [(0, 27.6), (3.2, 28.4), (5.2, 30.4), (5.7, 33.0), (5.2, 35.6), (3.2, 37.6), (0, 38.4)], pale, sides=26)
    m.lathe('metal@far', [(5.8, 32.6), (6.5, 32.6), (6.5, 32.8), (5.8, 32.8)], 0xb9c2c6, sides=26)
    m.lathe('metal@far', [(0.9, -1), (0.8, 27.8)], pale, sides=14)
    for i in range(6):
        a, b = i / 6 * math.tau, (i + 1) / 6 * math.tau
        p = lambda t, z: Vector((math.cos(t) * (7.2 - 1.8 * z / 32), math.sin(t) * (7.2 - 1.8 * z / 32), z))
        m.tube('metal@far', [p(a, -1), p(a, 32)], 0.3, pale, sides=8)
        for z in (10, 21):
            m.beam('metal@far', p(a, z), p(b, z), 0.2, 0.2, pale)
        for za, zb in ((0, 10), (10, 21), (21, 31)):
            m.beam('metal', p(a, za), p(b, zb), 0.06, 0.06, 0xb9c2c6)
            m.beam('metal', p(b, za), p(a, zb), 0.06, 0.06, 0xb9c2c6)
        for k in range(4):
            t = a + (b - a) * k / 4
            m.beam('metal@yard', (math.cos(t) * 6.45, math.sin(t) * 6.45, 32.8), (math.cos(t) * 6.45, math.sin(t) * 6.45, 33.9), 0.05, 0.05, 0xb9c2c6, up=Vector((0, 1, 0)) if abs(math.sin(t)) < 0.9 else Vector((1, 0, 0)))
    return m


def mailbox():
    m = Model('mailbox', seed=1, reach=0.5)
    m.box('boards', (-0.05, -0.05, -0.5), (0.05, 0.05, 1.02), 0xb9a48c, skip='d')
    m.box('boards', (-0.06, -0.3, 1.0), (0.06, 0.25, 1.06), 0xb9a48c)
    with m.at(0, -0.28, 1.06):
        m.extrude('metal', arched(0, 0, 0.17, 0.22), 0.5, 0xb4babd)
    m.box('metal', (0.088, -0.08, 1.18), (0.096, -0.05, 1.38), 0xc22a26)
    m.box('metal', (0.088, -0.08, 1.31), (0.096, 0.04, 1.38), 0xc22a26)
    return m


def stop_sign():
    m = Model('stopSign', seed=1, reach=0.5)
    m.box('metal', (-0.03, 0.0, -0.5), (0.03, 0.04, 2.9), 0x8f9494, skip='d')
    ring = [(0.38 * math.cos(math.radians(22.5 + 45 * i)), 0.38 * math.sin(math.radians(22.5 + 45 * i))) for i in range(8)]
    for r, y, c in ((1.0, -0.012, WHITE), (0.93, -0.016, 0xb5202a)):
        m.poly('metal', [(x * r, y, 2.5 + z * r) for x, z in ring], c, flat=True)
    m.poly('metal', [(x, 0.0, 2.5 + z) for x, z in reversed(ring)], 0x9a9f9f)
    strokes = {'S': [((0.9, 1), (0, 1)), ((0, 1), (0, 0.5)), ((0, 0.5), (0.9, 0.5)), ((0.9, 0.5), (0.9, 0)), ((0.9, 0), (0, 0))], 'T': [((0, 1), (1, 1)), ((0.5, 1), (0.5, 0))],
               'O': [((0, 0), (0, 1)), ((0, 1), (0.9, 1)), ((0.9, 1), (0.9, 0)), ((0.9, 0), (0, 0))], 'P': [((0, 0), (0, 1)), ((0, 1), (0.9, 1)), ((0.9, 1), (0.9, 0.5)), ((0.9, 0.5), (0, 0.5))]}
    for i, ch in enumerate('STOP'):
        for (x0, z0), (x1, z1) in strokes[ch]:
            p = lambda x, z: (-0.27 + i * 0.145 + x * 0.105, 2.39 + z * 0.22)
            (a, b), (c, d) = p(x0, z0), p(x1, z1)
            m.box('metal', (min(a, c) - 0.013, -0.02, min(b, d) - 0.013), (max(a, c) + 0.013, -0.015, max(b, d) + 0.013), WHITE, skip='b')
    return m


MODELS = [bridge, barn, silo, bins, farmhouse, church, shed, tractor, wind_pump, turbine, rotor, water_tower, mailbox, stop_sign]
