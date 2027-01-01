"""The Emerald Coast: pink granite houses, the lighthouse of Cap Fréhel and Fort La Latte."""
from atlantic import hedge, cutter, wall
from alsace import calvary
from mediterranean import sides
from provence import dry_wall
from wild import *

GRANITE, DRESSED, SLATE, PAINT = 0xcbc8d2, 0xe6dcd8, 0x9aa3b0, 0xffffff


def pane(u, z, w=0.9, h=1.3, shutter=PAINT, **more):
    return window(u, z, w, h, frame=0xf2f0ea, panes=(2, 3), trim=DRESSED, trim_key='stone@near:trim', trim_width=0.17, sill=DRESSED, shutter=shutter, **more)


def dormer(m, x, y, z, w=1.15, h=1.35):
    """A granite dormer that stands on the front wall and breaks the eave."""
    with m.at(x, y, z):
        sides(m, 'rubble:wall', -w / 2 - 0.2, w / 2 + 0.2, 0, 2.2, -0.5, h, GRANITE, skip='b', front=[pane(w / 2 + 0.2, 0.05, w - 0.25, h - 0.15, shutter=None)])
        with m.at(0, 1.1, 0, turn=math.pi / 2):
            m.gable_roof('slate:roof', -1.15, 1.6, -w / 2 - 0.2, w / 2 + 0.2, h, 0.85, SLATE, eave=0.12, verge=0.06, thick=0.07)
        m.mesh('rubble:wall', [(-w / 2 - 0.2, 0, h), (w / 2 + 0.2, 0, h), (0, 0, h + 0.85)], [(0, 1, 2)], GRANITE)


def ends(m, x, z, rise):
    """The gables carry the chimneys, with their granite caps."""
    for s in (-1, 1):
        chimney(m, s * (x - 0.42), 0, z + rise - 0.7, 1.65, w=0.75, d=1.15, key='rubble:wall', color=GRANITE)


def entrance(m, x, y, height, width=1.05, rise=0.3):
    """Darker dressed jambs and individually cut stones around the arched
    head. A fanlight lets daylight in above a solid boarded door."""
    spring = height - rise
    radius = width ** 2 / (8 * rise) + rise * 0.5
    half = math.asin(width / (2 * radius))
    def point(theta, r, depth):
        return r * math.sin(theta), depth, height - radius + r * math.cos(theta)
    def edge(turn, r):
        return point(turn, r, -0.052)
    colours = (0xa5a29b, 0xaaa79f, 0xc3b9a2, 0xb5b0a7)
    with m.at(x, y, 0):
        for s in (-1, 1):
            for i in range(5):
                left = s * (width / 2 + 0.082)
                m.box('stone@near:trim', (left - 0.078, -0.053, spring * i / 5 + 0.008),
                      (left + 0.078, -0.04, spring * (i + 1) / 5 - 0.007), colours[(i + s) % 4], skip='b')
        for i in range(9):
            a = half * (i * 2 / 9 - 1) + 0.008
            b = half * ((i + 1) * 2 / 9 - 1) - 0.008
            top = radius + (0.214 if i == 4 else 0.156)
            m.poly('stone@near:trim', [edge(a, radius + 0.007), edge(b, radius + 0.007), edge(b, top), edge(a, top)], colours[i % 4])
        glass = [point(i * half / 5, radius - 0.057, 0.152) for i in range(-5, 6)]
        m.poly('panes', glass[::-1], 0xffffff, uvs=[(0.123 + u * 0.21, 0.57 + (z - spring) * 0.58) for u, _, z in glass[::-1]])
        for i in (2, 5, 8):
            m.beam('paintedWood@near:frame', (0, 0.139, glass[0][2]), glass[i], 0.027, 0.034, 0xdedbcf)
        for z in (glass[0][2], 0.228):
            m.box('paintedWood@near:door', (-width * 0.49, 0.122, z - 0.032), (width * 0.49, 0.212, z + 0.037), PAINT, skip='b')
        m.box('metal@near', (-0.174, 0.133, 0.802), (0.174, 0.204, 0.882), 0xac8950, skip='b')
        m.box('metal@near', (-0.14, 0.126, 0.825), (0.14, 0.156, 0.851), 0x443832, skip='b')
        m.box('metal@near', (0.338, 0.142, 0.947), (0.409, 0.195, 1.143), 0x655541)
        m.box('metal@near', (0.246, 0.091, 1.063), (0.382, 0.149, 1.102), 0xc5a864)


def longere():
    """A long low farmhouse with one room after another."""
    m = Model('longere', seed=4)
    m.cuts = [('z', [0.4, 1.4]), ('x', [-6, -3, 0, 3, 6])]
    top, rise = 2.9, 3.0
    sides(m, 'rubble:wall', -8, 8, -3, 3, -1.4, top, GRANITE, gable=rise,
          front=[pane(1.9, 0.8), door(4.4, 0, 1.05, 2.15, color=PAINT, trim=DRESSED, trim_key='stone@near:trim', arch=0.3), pane(6.9, 0.8), door(10.3, 0, 1.05, 2.15, color=PAINT, trim=DRESSED, trim_key='stone@near:trim', arch=0.3), pane(12.6, 0.8), pane(14.7, 0.9, 0.6, 0.9, shutter=None)],
          back=[pane(3, 0.9, 0.7, 0.9), pane(8, 0.9, 0.7, 0.9), pane(13, 0.9, 0.7, 0.9)], right=[pane(3, 3.3, 0.6, 0.8, shutter=None)])
    for x in (-3.6, 2.3):
        entrance(m, x, -3, 2.15)
    m.gable_roof('slate:roof', -8, 8, -3, 3, top, rise, SLATE, eave=0.22, verge=0.04, thick=0.09, ridge=0.08)
    for x in (-4.4, 1.0, 5.4):
        dormer(m, x, -3.0, top + 0.1)
    ends(m, 8, top, rise)
    return m


def maison():
    """A two-storey village house."""
    m = Model('maison', seed=9)
    m.cuts = [('z', [0.4, 1.4, 3, 4.6]), ('x', [-2, 2])]
    top, rise = 5.5, 3.2
    row = [pane(u, 3.45) for u in (1.7, 4.5, 7.3)]
    sides(m, 'rubble:wall', -4.5, 4.5, -3.3, 3.3, -1.4, top, GRANITE, gable=rise,
          front=[pane(1.7, 0.85, h=1.45), door(4.5, 0, 1.05, 2.25, color=PAINT, trim=DRESSED, trim_key='stone@near:trim', arch=0.3), pane(7.3, 0.85, h=1.45), *row], back=row, right=[pane(3.3, 3.5, 0.7, 1.0)])
    entrance(m, 0, -3.3, 2.25)
    m.gable_roof('slate:roof', -4.5, 4.5, -3.3, 3.3, top, rise, SLATE, eave=0.25, verge=0.04, thick=0.09, ridge=0.08)
    for x in (-2.1, 2.1):
        dormer(m, x, -3.3, top + 0.1)
    ends(m, 4.5, top, rise)
    return m


def neobretonne():
    """The white rendered house with granite trims of the last century."""
    m = Model('neobretonne', seed=13)
    m.cuts = [('z', [0.4, 1.4, 2.6]), ('x', [-3, 0, 3])]
    top, rise = 3.0, 3.7
    sides(m, 'lime:wall', -5.6, 5.6, -3.7, 3.7, -1.4, top, 0xffffff, gable=rise,
          front=[pane(2.0, 0.8, 1.3, 1.35), door(5.0, 0, 1.1, 2.2, color=PAINT, trim=DRESSED, trim_key='stone@near:trim', arch=True), pane(8.4, 0.8, 1.3, 1.35)],
          back=[pane(3, 0.8), pane(8, 0.8)], right=[pane(2.4, 0.9), pane(3.7, 3.5, 0.8, 1.1)], left=[pane(3.7, 3.5, 0.8, 1.1)])
    entrance(m, -0.6, -3.7, 2.2, 1.1, 0.55)
    for x in (-5.6, 5.6):
        m.box('stone:trim', (x - 0.42, -3.75, -1.4), (x + 0.42, -3.4, top), DRESSED, skip='td')
    m.gable_roof('slate:roof', -5.6, 5.6, -3.7, 3.7, top, rise, SLATE, eave=0.3, verge=0.08, thick=0.09, ridge=0.08)
    for x in (-2.9, 0, 2.9):
        dormer(m, x, -3.7, top + 0.1, 1.2, 1.3)
    for s in (-1, 1):
        chimney(m, s * 5.15, 0, top + rise - 0.7, 1.7, w=0.8, d=1.2, key='stone:trim', color=DRESSED)
    return m


def lighthouse():
    """The lighthouse of 1950: a square granite tower on a horseshoe of low rooms."""
    m = Model('lighthouse', seed=7, reach=4)
    m.cuts = [('z', [0.5, 2, 4, 8, 13, 18, 23]), ('x', [-8, -4, 4, 8]), ('y', [-2, 2])]
    pale = 0xf0dccb
    slit = lambda z: window(2.9, z, 0.7, 1.6, frame=0x3a3f42, panes=(1, 3), trim=DRESSED, trim_key='stone@near:trim')
    # The tower tapers a little, in dressed stone.
    top, a, b = 25.5, 3.1, 2.55
    ring = lambda z, r: [(-r, -r, z), (r, -r, z), (r, r, z), (-r, r, z)]
    m.mesh('stone@far:wall', ring(-1.5, a) + ring(8, a - 0.18) + ring(17, a - 0.37) + ring(top, b), [(j * 4 + i, j * 4 + (i + 1) % 4, j * 4 + 4 + (i + 1) % 4, j * 4 + 4 + i) for j in range(3) for i in range(4)], pale)
    for side in range(4):
        with m.at(turn=side * math.pi / 2):
            for z in (6.5, 11.5, 16.5, 21.5):
                r = a - (a - b) * z / top
                m.box('panes@far', (-0.32, -r - 0.03, z), (0.32, -r, z + 1.6), 0x9fb0bc, skip='b')
                m.box('stone@yard', (-0.46, -r - 0.08, z - 0.14), (0.46, -r, z), DRESSED, skip='b')
            m.box('stone@far', (-b - 0.55, -b - 0.55, top - 0.1), (b + 0.55, -b, top + 0.35), DRESSED)
            for i in range(7):
                m.box('stone@yard', (-b + i * 0.8, -b - 0.42, top - 0.55), (-b + 0.28 + i * 0.8, -b, top - 0.1), DRESSED, skip='b')
            m.box('stone@far', (-b - 0.5, -b - 0.5, top + 0.35), (b + 0.5, -b - 0.25, top + 1.35), pale)
    m.box('stone@far', (-b, -b, top - 0.1), (b, b, top + 0.36), DRESSED)
    # The lantern under its green dome.
    m.lathe('stone@far', [(1.75, top + 0.3), (1.75, top + 2.2), (1.95, top + 2.3), (1.95, top + 2.5)], pale, sides=16)
    m.lathe('panes@far', [(1.55, top + 2.5), (1.55, top + 5.2)], 0xbfd3dc, sides=12)
    for i in range(12):
        t = i / 12 * math.tau
        m.beam('metal@far', (1.58 * math.cos(t), 1.58 * math.sin(t), top + 2.5), (1.58 * math.cos(t), 1.58 * math.sin(t), top + 5.2), 0.09, 0.09, 0x4c6b5e)
    m.lathe('metal@far', [(1.85, top + 5.15), (1.8, top + 5.4), (1.45, top + 6.2), (0.7, top + 6.9), (0.25, top + 7.05), (0.25, top + 7.5), (0, top + 7.7)], 0x5f8272, sides=16)
    # Lantern gallery and lightning conductor.
    m.lathe('metal@far', [(2.24, 27.84), (2.24, 27.99), (1.66, 27.99)], 0x466759, sides=18)
    for i in range(18):
        t = i*math.tau/18
        def rail(k, h):
            return (2.18*math.cos(k), 2.18*math.sin(k), h)
        m.beam('metal@yard', rail(t,27.96), rail(t,28.96), 0.053, 0.053, 0x42594e)
        for h in (28.41,28.94):
            m.beam('metal@yard', rail(t,h), rail(t+math.tau/18,h), 0.047, 0.047, 0x42594e)
    m.tube('metal@far', [(0,0,33.15),(0,0,35.04)], [0.079,0.034], 0x393d3c, sides=6)
    m.box('paintedWood@far', (-1.05,-3.19,-0.3), (1.05,-3.08,3.54), 0x4c6a5a)
    m.box('stone@far', (-1.47,-3.34,3.54), (1.47,-2.95,3.82), DRESSED)
    m.box('paving@far', (-7.7,-8.22,-0.45), (7.7,3.1,-0.013), 0xddc4b7)
    for x in (-7.51, 7.51):
        m.box('stone@far', (x-0.38,-8.64,-0.8), (x+0.38,-7.97,2.33), DRESSED)
        m.box('stone@far', (x-0.45,-8.74,2.3), (x+0.45,-7.86,2.56), pale)
    # Wings around the forecourt.
    for x0, x1, y0, y1 in ((-13, 13, 3.0, 9.0), (-13, -7.5, -8, 3.0), (7.5, 13, -8, 3.0)):
        wide = x1 - x0 > 10
        openings = [pane(u, 0.8, 1.1, 1.5, shutter=None) for u in ((2.5, 6, 20, 23.5) if wide else (2.75,))]
        sides(m, 'rubble@far:wall', x0, x1, y0, y1, -1.5, 3.6, GRANITE, front=openings, back=openings,
              left=[] if wide else [pane(3, 0.8, 1.1, 1.5, shutter=None), pane(7.5, 0.8, 1.1, 1.5, shutter=None)], right=[] if wide else [pane(3, 0.8, 1.1, 1.5, shutter=None), pane(7.5, 0.8, 1.1, 1.5, shutter=None)])
        m.box('stone@far', (x0 - 0.25, y0 - 0.25, 3.6), (x1 + 0.25, y1 + 0.25, 4.0), DRESSED)
        m.hip_roof('slate@far:roof', x0, x1, y0, y1, 4.0, 1.5, SLATE, eave=0.1, thick=0.08)
    return m


def vauban():
    """The old round tower of 1701, which carried a coal fire."""
    m = Model('vauban', seed=3, reach=3)
    m.cuts = [('z', [0.5, 3, 7])]
    m.lathe('rubble@far', [(3.6, -1.5), (3.35, 3), (3.1, 9.0)], GRANITE, sides=20)
    m.lathe('stone@far', [(3.4, 9.0), (3.45, 9.5), (3.3, 9.5), (3.3, 10.4), (3.0, 10.4), (3.0, 9.4), (0, 9.4)], DRESSED, sides=20)
    with m.at(3.4, 1.2, 0):
        m.lathe('rubble@far', [(1.4, -1.5), (1.3, 12.0)], GRANITE, sides=14)
        m.lathe('slate@far', [(1.55, 12.0), (0, 14.4)], SLATE, sides=14)
    for z in (2.6, 6.2):
        m.box('panes', (-0.4, -3.42, z), (0.4, -3.1, z + 1.2), 0x90a0aa, skip='b')
    m.box('paintedWood', (-0.6, -3.62, -0.2), (0.6, -3.3, 2.0), 0x3f6f95, skip='b')
    return m


def chapel():
    """A chapel with a bell-cote on its west gable."""
    m = Model('chapel', seed=6)
    m.cuts = [('z', [0.5, 1.6, 3]), ('y', [-3, 0, 3])]
    top, rise = 3.6, 3.3
    side = [window(u, 1.5, 0.65, 1.6, frame=0x4a5257, panes=(2, 4), trim=DRESSED, trim_key='stone@near:trim', arch=True) for u in (3, 7.4)]
    for a, b, gable, openings in (((-3, -5.5), (3, -5.5), rise, [door(3, 0, 1.4, 2.5, color=0x5a3f2c, trim=DRESSED, trim_key='stone:trim', trim_width=0.28, arch=True), window(3, 3.6, 0.9, 0.9, frame=0x4a5257, panes=(2, 2), trim=DRESSED, trim_key='stone@near:trim', arch=True)]),
                                  ((3, -5.5), (3, 5.5), None, side), ((3, 5.5), (-3, 5.5), rise, []), ((-3, 5.5), (-3, -5.5), None, side)):
        m.wall('rubble:wall', a, b, -1.3, top, GRANITE, openings, gable=[(3, top + gable)] if gable else None)
    with m.at(turn=math.pi / 2):
        m.gable_roof('slate:roof', -5.2, 5.5, -3, 3, top, rise, SLATE, eave=0.2, verge=0.0, thick=0.09, ridge=0.08)
    with m.at(0, -5.3, top + rise - 0.5):  # the cote, with its little spire
        for x in (-0.75, 0.5):
            m.box('stone', (x, -0.3, 0), (x + 0.25, 0.3, 2.2), DRESSED)
        m.box('stone', (-0.9, -0.38, 0), (0.9, 0.38, 0.45), DRESSED)
        m.box('stone', (-0.9, -0.38, 2.2), (0.9, 0.38, 2.45), DRESSED)
        m.mesh('stone', [(-0.7, -0.32, 2.45), (0.7, -0.32, 2.45), (0.7, 0.32, 2.45), (-0.7, 0.32, 2.45), (0, 0, 4.4)], [(0, 1, 4), (1, 2, 4), (2, 3, 4), (3, 0, 4)], DRESSED)
        m.lathe('metal@yard', [(0.3, 0.95), (0.25, 1.15), (0.16, 1.45), (0, 1.55)], 0x5b5a3c, sides=10)
    return m


def menhir():
    return boulder('menhir', 27, (0.75, 0.5), 3.4, [0xe0d2c6, 0xeee0d4, 0xdccec4, 0xeaded4], fissures=0.05, ledge=0.03, columns=18, rows=14, power=2.8)


def granite():
    return boulder('granite', 33, (2.2, 1.6), 1.7, [0xe0c0b4, 0xf0d2c4, 0xe4c8bc, 0xf4dacc], fissures=0.2, ledge=0.05, columns=22, rows=12, power=3.2)


def hydrangea():
    """Each head is a loose dome of little four-sepal flowers. Start among
    the leaves so that lower clusters still meet the body of the bush."""
    lobes = [(0, 0, 0.05, 0.75, 0.95), (0.6, 0, 0, 0.6, 0.8), (-0.6, 0.05, 0, 0.6, 0.85)]
    m = shrub('hydrangea', 8, lobes, 261, 0.24, [0x407138, 0x598343, 0x375733], slim=0.62)
    rng = m.random
    heads = []
    for i in range(90):
        x, y, z, r, h = lobes[i % 3]
        a, c = rng.random() * math.tau, rng.uniform(0.35, 1)
        slope = math.sqrt(1 - c * c)
        normal = Vector((math.cos(a) * slope, math.sin(a) * slope, c))
        p = Vector((x + normal.x * r, y + normal.y * r, z + c * h)) + normal * 0.086
        if any((p - q).length < 0.217 for q in heads):
            continue
        heads.append(p)
        tone = rgb(rng.choice((0x7495d1, 0x7599de, 0x7d86cf, 0xab89c6, 0xcc88af)))
        side = normal.cross(UP).normalized()
        up = side.cross(normal)
        radius = rng.uniform(0.078, 0.097)
        root = Vector((x, y, -0.162))
        cross = side * 0.016
        m.mesh('leaf', [root - cross, root + cross, p + cross * 0.36, p - cross * 0.36], [(0, 1, 2, 3)], 0x46562f)
        for sign in (-1, 1):
            leaf(m, root.lerp(p, 0.34), side * sign + normal * 0.68, 0.328, 0.156, 0x396335)
            leaf(m, p - normal * 0.139, side * sign + normal * 0.52, 0.206, 0.113, 0x416536)
        for j in range(15):
            phase, k = j * 2.4 + a, 1 - 1.36 * (j + 0.5) / 15
            tangent = math.cos(phase) * side + math.sin(phase) * up
            d = k * normal + math.sqrt(1 - k * k) * tangent
            flower = p + radius * d
            u = tangent.cross(normal) * 0.054
            v = d.cross(u)
            light = shade(tone, (0.73 + 0.43 * k) * rng.uniform(0.79, 1.24))
            m.mesh('leaf', [flower + u, flower + v, flower - u, flower - v + d * 0.018],
                   [(0, 1, 2), (0, 2, 3)], [light, shade(light, 1.24), shade(light, 0.64), light])
        if len(heads) == 25:
            break
    return m


def heather():
    return shrub('heather', 10, [(0, 0, 0, 0.6, 0.38), (0.5, 0.2, 0, 0.45, 0.32), (-0.45, 0.25, 0, 0.5, 0.35), (0.05, -0.45, 0, 0.45, 0.3)], 760, 0.085,
                 [0x5a5a34, 0x4e5430], [0x8a5578, 0x99648a, 0x7a4a6a, 0xa87a9a], 0.62, up=0.9)


def marram():
    """Wind bent oyats. Most of the blades turn yellow at the tip."""
    m = Model('marram', seed=73, ao=0, ground=False, crease=66)
    rng = m.random
    for i in range(25):
        a = rng.uniform(0, math.tau)
        out = Vector((math.cos(a), math.sin(a), 0))
        side = Vector((-out.y, out.x, 0)) * rng.uniform(0.018, 0.029)
        root = out * rng.uniform(0.015, 0.29)
        lead = rng.uniform(0.1, 0.5)
        height = rng.uniform(0.82, 1.15) - lead
        bend = root + 0.26 * lead * out + Vector((0.05, 0, height * 0.7))
        tip = root + lead * out + Vector((0.21, 0, height))
        root.z = -0.22
        amber = rng.choice((0xc5c071, 0xd4b869, 0xd6c18c, 0x94a356))
        stem = rng.choice((0x8c9a4f, 0x7d8b42, 0xaca85f, 0x818b47))
        m.mesh('leaf', [root - side, root + side, bend + side * 0.87, bend - side * 0.87, tip],
               [(0, 1, 2, 3), (3, 2, 4)], [0x55482a, 0x55482a, stem, stem, amber])
        if i < 4:
            top = tip + Vector((0.1, 0, 0.23))
            m.mesh('leaf', [tip - side * 0.91, tip + side * 0.91, top], [(0, 1, 2)], [amber, amber, 0xf1dfac])
    return m


def walkway():
    """A three metre length of timber duckboard."""
    m = Model('walkway', seed=214, ground=False)
    for i in range(18):
        x = i / 6 - 1.5
        m.box('paintedWood', (x, -0.9, -0.073), (x + 0.159, 0.9, 0.0), shade(rgb(0xb7a586), m.random.uniform(0.81, 1.09)), skip='d')
    for s in (-1, 1):
        m.box('boards', (-1.51, 0.72*s-0.09, -0.3), (1.51, 0.72*s+0.09, -0.07), 0x807361)
    return m


def shore_post():
    """The way to the beach. A carved arrow, a sun and three waves."""
    m = Model('shorePost', seed=27, ground=False)
    m.box('paintedWood', (-0.11, -0.09, -0.46), (0.11, 0.09, 1.97), 0x8d775c, bevel=0.016)
    m.box('paintedWood', (-0.36, -0.18, 1.18), (0.36, -0.09, 1.9), 0xd1bb93, bevel=0.023)
    m.box('metal', (-0.318, -0.193, 1.22), (0.318, -0.18, 1.86), 0x205d70)
    for z, color in [(0.95, 0xfbfcf9), (0.88, 0xab2521)]:
        m.box('metal', (-0.102, -0.097, z), (0.102, -0.09, z + 0.067), color)
    for z in (1.304, 1.379, 1.454):
        for i in range(-6, 6):
            def point(n, height):
                return (n*0.041, -0.204, z + 0.017*math.sin(1.26*n) + height)
            m.poly('metal', [point(i,-0.01), point(i+1,-0.01), point(i+1,0.01), point(i,0.01)], 0xfdfefb)
    m.tube('metal', [(0.127, -0.197, 1.67), (0.127, -0.21, 1.67)], 0.092, 0xffc33c, sides=16)
    m.poly('metal', [(-0.27, -0.21, 1.67), (-0.137, -0.21, 1.56), (-0.137, -0.21, 1.78)], 0xfbfcf9)
    m.box('metal', (-0.141, -0.21, 1.635), (0.005, -0.201, 1.705), 0xfbfcf9)
    return m


def fence():
    """Chestnut paling that holds the sand of the dunes."""
    m = Model('fence', seed=5, ground=False)
    rng = m.random
    for i in range(24):
        x = -1.44 + i * 0.125
        m.beam('paintedWood', (x, 0, -0.35), (x + rng.uniform(-0.04, 0.04), rng.uniform(-0.03, 0.03), rng.uniform(0.95, 1.12)), 0.045, 0.025, shade(rgb(0xb9a78c), rng.uniform(0.75, 1.1)))
    for z in (0.3, 0.8):
        m.beam('metal@near', (-1.5, -0.03, z), (1.5, -0.03, z), 0.012, 0.012, 0x55534c)
    m.tube('boards', [(-1.5, 0.03, -0.5), (-1.5, 0.03, 1.25)], 0.05, 0x8c7a60, sides=6)
    return m


def trail_stake():
    """Split chestnut and a low rope on a protected stretch of path."""
    m = Model('stake', seed=184, ground=False, ao=0.35)
    m.tube('paintedWood', [(-1.59, 0, -0.5), (-1.6, 0, 0.84)], [0.062, 0.048], 0x8e8266, sides=6)
    m.tube('paintedWood', [(x, 0, 0.481 + x*x*0.058) for x in (-1.63, -0.7, 0, 0.7, 1.63)], 0.016, 0xb7af8d, sides=4)
    return m


def waymark():
    """A red and white trail blaze and a carved walking figure."""
    m = Model('waymark', seed=700, ground=False)
    m.box('paintedWood', (-0.115, -0.108, -0.56), (0.115, 0.108, 1.28), 0x927c5d, bevel=0.018)
    for z, color in [(0.92, 0xf1eee2), (0.84, 0xb82521)]:
        m.box('metal', (-0.115, -0.115, z), (0.115, 0.115, z + 0.066), color, skip='td')
    m.box('paintedWood', (-0.213, -0.154, 1.02), (0.213, 0.154, 1.48), 0x405a4f, bevel=0.013)
    for face in (-1, 1):
        m.tube('metal', [(0.047, face*0.157, 1.37), (0.047, face*0.163, 1.37)], 0.038, 0xf0e7ce, sides=8)
        def limb(a, b, w=0.027):
            m.beam('metal', (a[0], face*0.16, a[1]), (b[0], face*0.16, b[1]), w, w, 0xf0e7ce)
        limb((0.028, 1.319), (-0.019, 1.20), 0.061)
        limb((-0.013, 1.20), (-0.114, 1.074))
        limb((-0.024, 1.22), (0.06, 1.18))
        limb((0.06, 1.18), (0.08, 1.074))
        limb((0.022, 1.307), (0.104, 1.26))
        limb((-0.014, 1.325), (-0.082, 1.231), 0.041)
        limb((0.123, 1.309), (0.087, 1.074), 0.014)
    return m


def watch_house():
    """A roofless pink sandstone shelter in the heath."""
    m = Model('watchHouse', seed=41)
    wall = 'rubble'
    m.box(wall, (-3.82, -2.54, -2.2), (-1.13, -2.16, 1.88), GRANITE)
    m.box(wall, (0.24, -2.54, -2.2), (3.82, -2.16, 1.16), GRANITE)
    m.box(wall, (-3.82, 2.16, -2.2), (3.82, 2.54, 2.11), 0xcbbab2)
    for side in (-1, 1):
        high = 2.15 if side < 0 else 1.62
        with m.at(side*3.65, 0, 0, turn=math.pi/2):
            m.box(wall, (-2.15,-0.18,-2.2), (2.15,0.18,high), 0xd7c3ba)
            for x in range(-4, 5):
                m.box('stone', (x*0.47-0.218,-0.19,high-0.04), (x*0.47+0.22,0.19,high+m.random.uniform(0.06,0.33)), 0xc7b19e)
    for x in (-1.148, 0.24):
        m.box('stone', (x-0.12,-2.56,-1.7), (x+0.12,-2.1,2.1), 0xccb59f)
    m.box('stone', (-1.58,-2.58,2.03), (0.6,-2.10,2.28), 0xcfc0ac)
    return m


def footing():
    """Overgrown hexagonal concrete footing, all that remains of an aerial."""
    m = Model('footing', seed=920)
    for j in range(6):
        with m.at(turn=j*math.tau/6):
            with m.at(0, -1.32, 0):
                m.box('lime', (-0.83, -0.27, -1.64), (0.83, 0.27, 1.12), 0x88857b, bevel=0.022)
                for x in (-0.46, 0.46):
                    m.tube('metal', [(x, 0, 1.09), (x, 0, 1.21)], 0.058, 0x623d27, sides=6)
    return m


def letterbox():
    """An enamel village mailbox and split granite gate pier."""
    m = Model('letterbox', seed=426, reach=0.64)
    m.box('rubble', (-0.28,-0.26,-0.76), (0.28,0.26,1.31), 0xd9c4b5)
    m.box('stone', (-0.31,-0.29,1.29), (0.31,0.29,1.43), 0xc4b7aa, bevel=0.026)
    m.box('metal', (-0.184,-0.364,0.81), (0.184,-0.25,1.19), 0x415866, bevel=0.018)
    m.box('metal', (-0.146,-0.383,1.083), (0.146,-0.36,1.124), 0x19262c)
    m.box('lime', (-0.078,-0.379,0.969), (0.078,-0.36,1.014), 0xe6e1d5)
    return m


MODELS = [trail_stake, waymark, watch_house, footing, letterbox, hedge, wall, cutter, longere, maison, neobretonne, lighthouse, vauban, chapel, calvary, menhir, granite, dry_wall, fence, walkway, shore_post, marram, hydrangea, heather, gorse]
