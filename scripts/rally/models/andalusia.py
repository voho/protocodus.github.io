"""Zahara de la Sierra: the white village, its church, the Nasrid keep on the
crag, a farm between the olives and the dry-country plants of the verge."""
from mediterranean import *

WHITE, IRON = 0xfffdf6, 0x2a2725
WOODS = (0x6a452b, 0x4b3324, 0x3f5a49)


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
            pot(m, x - 0.6 + k * 0.6, -d / 2 - 0.52, 2.9 * f + 0.12, bloom=(0xc4202c, 0xd84a78, 0xe8e2dc)[k], size=0.9)
    for i, u in enumerate(bays[1:], 1):  # window grilles on the street
        grille(m, -w / 2 + u, 0.95, 1.05, 1.35, IRON, -d / 2)
        if (i + seed) % 2:
            pot(m, -w / 2 + u + 0.85, -d / 2 - 0.12, 1.5, bloom=0xc4202c, clay=0x3f63a8, size=0.8)
            pot(m, -w / 2 + u + 0.85, -d / 2 - 0.12, 2.05, bloom=0xd84a78, clay=0x3f63a8, size=0.8)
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


MODELS = [lambda: casa('casaA', 1, 6.4, 2, balconies=[(1, 0)]), lambda: casa('casaB', 4, 8.6, 2, wood=1, arch=True, balconies=[(1, 1)], plinth=0xd9a45c),
          lambda: casa('casaC', 7, 5.8, 3, wood=2, balconies=[(1, 0), (1, 1)]), lambda: casa('casaD', 10, 7.0, 2, roof='flat', wood=0),
          lambda: casa('casaE', 13, 9.4, 1, roof='gable', wood=1, plinth=0xc9d3da), church, keep, cortijo, kerb, agave, prickly_pear, palmito]
