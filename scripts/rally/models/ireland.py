"""The Dingle peninsula: thatched cottages, farmhouses, beehive huts and field walls."""
from atlantic import hedge, trawler, wall
from mediterranean import sides
from provence import dry_wall
from wild import *

import numpy as np
from creature import Creature

THATCH, WHITE = 0xc4aa74, 0xffffff


def pane(u, z, w=0.85, h=1.15, **more):
    return window(u, z, w, h, frame=0xf2efe6, panes=(2, 2), sill=0xd9d6cc, **more)


def half_door(u, color=0xffffff):
    return door(u, 0, 1.0, 2.0, color=color, trim=0xeeeae0, trim_width=0.1, glass=0.55)


def cottage():
    """One room deep, whitewashed, under thatch that is roped down against the wind."""
    m = Model('cottage', seed=5)
    m.cuts = [('z', [0.35, 1.2, 2.2]), ('x', [-4, -1.5, 1.5, 4])]
    top = 2.55
    sides(m, 'lime:wall', -5.6, 5.6, -2.6, 2.6, -1.4, top, WHITE, gable=2.15,
          front=[pane(1.8, 0.85), pane(3.9, 0.85), half_door(6.0), pane(8.3, 0.85)],
          back=[pane(3, 0.95, 0.7, 0.8), pane(8, 0.95, 0.7, 0.8)], right=[pane(2.6, 2.6, 0.6, 0.7)])
    # The dark plinth returns to the jambs of the half-door.
    for a, b in ((-5.64, -0.105), (0.905, 5.64)):
        m.box('lime:base', (a, -2.64, -1.4), (b, -2.54, 0.32), 0x8f8f8a, skip='db')
    for a, b in ((-5.64, -5.55), (5.55, 5.64)):
        m.box('lime:base', (a, -2.54, -1.4), (b, 2.64, 0.32), 0x8f8f8a, skip='df')
    m.box('lime:base', (-5.55, 2.54, -1.4), (5.55, 2.64, 0.32), 0x8f8f8a, skip='df')
    m.box('lime:base', (-0.11, -2.64, -1.4), (0.91, -2.55, -0.03), 0x8f8f8a, skip='db')
    with m.at(0.4, -2.38, 0):
        m.box('paintedWood@near:door', (-0.48, -0.067, 0.965), (0.48, -0.02, 1.031), WHITE, skip='b')
        for z in (0.13, 0.858, 1.162, 1.912):
            m.box('metal@near', (-0.501, -0.054, z), (-0.235, -0.023, z + 0.044), 0x434037, skip='b')
        m.box('metal@near', (0.261, -0.071, 0.843), (0.503, -0.03, 0.899), 0xb59258, skip='b')
        m.box('paintedWood@near:frame', (-0.017, -0.053, 1.282), (0.017, -0.028, 1.862), 0xeee7d6, skip='b')
        m.box('paintedWood@near:frame', (-0.335, -0.055, 1.555), (0.335, -0.031, 1.588), 0xeee7d6, skip='b')
    # Thatch is thick, soft at the eaves and rounded over the ridge.
    m.gable_roof('lime@yard:thatch', -5.6, 5.6, -2.6, 2.6, top + 0.12, 2.15, THATCH, eave=0.42, verge=0.12, thick=0.34, under=0x8d7748)
    m.tube('lime@yard:thatch', [(-5.72, 0, top + 2.2), (5.72, 0, top + 2.2)], 0.24, shade(rgb(THATCH), 0.9), sides=10)
    for i in range(15):  # the ropes
        x = -5.4 + i * 0.77
        for s in (-1, 1):
            m.beam('metal@near', (x, s * 3.04, top - 0.22), (x, 0, top + 2.44), 0.035, 0.035, 0x7d6a42)
    # Súgan binders crossing the ropes just below the ridge and above the eave.
    for y in (0.48, 2.64):
        z = top + 2.454 - 2.66 * y / 3.04
        for sign in (-1, 1):
            m.tube('metal@near', [(-5.46, y * sign, z), (5.46, y * sign, z)], 0.022, 0x8a6d3e, sides=6)
    for x in (-5.15, 1.9):
        chimney(m, x, 0, top + 1.7, 1.15, w=0.62, d=0.75)
    # Extend below the downhill edge on cottages without a full patio.
    m.box('stone@near', (-3.9, -3.25, -0.79), (-2.3, -2.85, 0.42), 0xb5b2aa, bevel=0.04)
    return m


def farmhouse():
    """A plain two-storey house of the west, with a chimney on each gable."""
    m = Model('farmhouse', seed=8)
    m.cuts = [('z', [0.4, 1.5, 3, 4.6]), ('x', [-3, 0, 3])]
    top = 5.3
    up = [pane(u, 3.35, 0.95, 1.3) for u in (2.0, 5.0, 8.0)]
    sides(m, 'lime:wall', -5, 5, -3.2, 3.2, -1.4, top, WHITE, gable=2.4,
          front=[pane(2.0, 0.85, 1.05, 1.45), pane(8.0, 0.85, 1.05, 1.45), *up], back=[*up, pane(3, 0.9)], right=[pane(3.2, 3.5, 0.7, 1.0)], left=[pane(3.2, 3.5, 0.7, 1.0)])
    for x in (-5, 5):  # quoins picked out in the colour of the door
        m.box('lime:trim', (x - 0.28, -3.24, -1.4), (x + 0.28, -2.9, top), 0xd8d5cb, skip='td')
    m.gable_roof('slate:roof', -5, 5, -3.2, 3.2, top, 2.4, 0xa8adb4, eave=0.28, verge=0.1, thick=0.1, ridge=0.09)
    for x in (-4.6, 4.6):
        chimney(m, x, 0, top + 1.9, 1.35, w=0.65, d=1.1)
    # Round gutters, shoe bends and iron pipe straps either side of the porch.
    m.tube('metal@near', [(-5.064, -3.49, 5.045), (5.064, -3.49, 5.045)], 0.074, 0x484740)
    for x in (-4.835, 4.835):
        m.tube('metal@near', [(x, -3.49, 5.05), (x, -3.49, 4.897), (x, -3.31, 4.73),
                              (x, -3.31, 0.29), (x, -3.454, 0.17)], 0.052, 0x484740, sides=6)
        for z in (0.74, 2.76, 4.589):
            m.box('metal@near', (x - 0.069, -3.374, z), (x + 0.069, -3.202, z + 0.046), 0x68665e)
    # A porch keeps the wind out of the hall.
    sides(m, 'lime:wall', -1.1, 1.1, -4.7, -3.2, -1.0, 2.35, WHITE, skip='b', front=[door(1.1, 0, 0.95, 2.05, color=WHITE, trim=0xeeeae0, trim_width=0.1, glass=0.5)],
          right=[pane(0.75, 0.9, 0.7, 1.0)], left=[pane(0.75, 0.9, 0.7, 1.0)])
    with m.at(0, -3.95, 0, turn=math.pi / 2):
        m.gable_roof('slate:roof', -0.8, 0.8, -1.1, 1.1, 2.35, 0.8, 0xa8adb4, eave=0.15, verge=0.12, thick=0.08)
    return m


def byre():
    """A stone cowhouse under corrugated iron, with a pair of braced cart doors."""
    m = Model('byre', seed=11)
    m.cuts = [('z', [0.4, 1.3]), ('x', [-2, 2])]
    sides(m, 'rubble:wall', -4.5, 4.5, -2.3, 2.3, -1.3, 2.4, 0xc9c5ba, gable=1.35,
          front=[door(2.2, 0, 1.2, 1.95, color=WHITE), door(6.4, 0, 1.9, 2.1, color=WHITE, planks=8)], back=[hole(3, 1.1, 0.5, 0.7), hole(6, 1.1, 0.5, 0.7)])
    for x, w, z in ((-2.3, 1.2, 1.95), (1.9, 1.9, 2.1)):
        m.box('stone@near', (x - w / 2 - 0.203, -2.347, z), (x + w / 2 + 0.193, -2.255, z + 0.174), 0xb3ada0)
    m.box('paintedWood@near:door', (-2.891, -2.167, 0.894), (-1.71, -2.099, 0.989), WHITE, skip='b')
    for s in (-1, 1):
        a, b = 1.9 + s * 0.066, 1.9 + s * 0.882
        m.beam('paintedWood@near:door', (a, -2.139, 1.804), (b, -2.139, 0.252), 0.046, 0.107, 0xdfddce)
        for z in (0.164, 1.846):
            m.box('metal@near', (b - 0.112, -2.166, z), (b + 0.112, -2.103, z + 0.085), 0x48403a, skip='b')
        m.box('metal@near', (a - 0.028, -2.178, 0.921), (a + 0.028, -2.104, 1.114), 0x4f4539)
        # The gable vents stand clear of the pointed roof.
        with m.at(s * 4.502, 0, 2.39, turn=s * math.pi / 2):
            for x in (-0.373, 0, 0.373):
                m.box('stone@near', (x - 0.066, -0.017, 0), (x + 0.066, 0.01, 0.392), 0x312f28, skip='b')
                m.box('stone@near', (x - 0.129, -0.051, 0.382), (x + 0.129, 0.015, 0.469), 0xafa99c)
    pitch = 1.35 / 2.3
    for s in (-1, 1):  # corrugated sheets
        n, flat, folds = 74, [], []
        for i in range(n + 1):
            x, up = -4.65 + 9.3 * i / n, 0.03 * (i % 2)
            flat += [(x, s * 2.52, 2.4 - 0.22 * pitch + 0.06 + up), (x, 0, 3.75 + 0.06 + up)]
            if i:
                q = (2 * i - 2, 2 * i, 2 * i + 1, 2 * i - 1)
                folds.append(q if s < 0 else q[::-1])
        m.mesh('metal@yard:tin', flat, folds, [shade(rgb(WHITE), m.random.uniform(0.75, 1)) for _ in flat])
    m.tube('metal@yard:tin', [(-4.65, 0, 3.837), (4.65, 0, 3.837)], 0.094, 0xe9e3df, sides=8)
    return m


def clochan(roof=True):
    """Corbelled, with each projecting stone overlapping the course below.
    A roofless hut retains part of the curved passage wall and its lintel."""
    m = Model('clochan' if roof else 'cashel', seed=579 if roof else 691, reach=1.5, crease=18)
    rng = m.random
    floor, step = -0.48, 0.21
    for j in range(22 if roof else 14):
        low = floor + j * step
        r = 2.88 - max(0, low) * 0.122 - 0.28 * max(0, low - 1.24) ** 2
        if r < 0.31:
            break
        gap = math.asin(0.52 / r) if low < 1.58 else 0
        count = round((math.tau - 2*gap) * r / rng.uniform(0.67, 0.89))
        spacing = (math.tau - 2*gap) / max(5, count)
        turn = gap or rng.uniform(0, spacing)
        edges = [turn + spacing * (i + (rng.uniform(-0.2, 0.2) if 0 < i < count else 0)) for i in range(max(5, count) + 1)]
        for a, b in zip(edges, edges[1:]):
            angle = (a+b)/2
            if not roof and low > 1.63 + 0.51 * math.cos(angle * 2.2) + 0.25 * math.sin(angle * 5) + rng.uniform(-0.18, 0.18):
                continue
            outer, inner = r + rng.uniform(-0.046, 0.055), max(0.02, r - (0.53 if roof else 0.87))
            high = low + step + rng.uniform(-0.009, 0.01)
            slab = [(math.sin(t) * d, -math.cos(t) * d, z) for z in (low, high)
                    for d, t in ((outer, a), (outer, b), (inner, b), (inner, a))]
            faces = [(0, 1, 5, 4), (4, 5, 6, 7)]
            if not roof:
                faces.append((2, 3, 7, 6))
            if not roof or gap and (a == edges[0] or b == edges[-1]):
                faces.extend(((1, 2, 6, 5), (3, 0, 4, 7)))
            color = rng.choice((0xcac3b6, 0xbfb8ab, 0xb9b5b1, 0xb1b598, 0xc3b3a5))
            m.mesh('stone', slab, faces, shade(rgb(color), rng.uniform(0.67, 1.04)))
    if roof:
        m.box('stone', (-0.52, -0.46, 3.87), (0.47, 0.52, 4.07), 0xb2b295, bevel=0.05)
        m.poly('stone', [(-0.63, -2.13, -0.4), (0.63, -2.13, -0.4), (0.63, -2.13, 1.63), (-0.63, -2.13, 1.63)], 0x141519)
    m.box('stone', (-0.9, -3.05, 1.49), (0.88, -2.07, 1.75), 0xb4aa97, bevel=0.027)
    m.box('stone', (-0.8, -3.26, -0.24), (0.81, -2.48, 0.06), 0xaea896, bevel=0.025)
    return m


def cross():
    """The white Calvary at Slea Head."""
    m = Model('cross', seed=3)
    white = 0xf4f2ec
    m.box('rubble', (-1.9, -1.0, -1.2), (1.9, 1.0, 0.75), 0xc9c5ba, bevel=0.08)
    m.box('lime', (-0.75, -0.55, 0.75), (0.75, 0.55, 1.35), white, bevel=0.05)
    m.box('lime', (-0.14, -0.12, 1.35), (0.14, 0.12, 5.4), white, bevel=0.02)
    m.box('lime', (-1.15, -0.12, 4.15), (1.15, 0.12, 4.43), white, bevel=0.02)
    m.box('lime', (-1.92, -1.02, 0.67), (1.92, 1.02, 0.81), 0xdddacf, bevel=0.036)
    m.box('lime', (-0.81, -0.61, 1.28), (0.81, 0.61, 1.4), white, bevel=0.024)
    m.box('metal@yard', (-0.32, -0.574, 0.89), (0.32, -0.551, 1.19), 0x827965)
    # The carved figure leans away from the stem of the cross.
    ivory = 0xfffcf4
    m.tube('lime', [(0.01, -0.31, 3.17), (-0.03, -0.3, 3.52), (0, -0.3, 3.85), (0, -0.26, 4), (0, -0.26, 4.12)],
           [0.138, 0.13, 0.18, 0.17, 0.075], ivory)
    m.tube('lime', [(0.035, -0.42, 4.01), (0, -0.395, 4.12), (-0.042, -0.365, 4.25), (-0.06, -0.32, 4.29)],
           [0.064, 0.12, 0.117, 0.055], ivory)
    m.tube('lime', [(0.035, -0.36, 3.04), (0, -0.329, 3.26), (-0.015, -0.31, 3.4)], [0.21, 0.185, 0.16], white, sides=12)
    for s in (-1, 1):
        m.tube('lime', [(s * 0.12, -0.26, 3.95), (s * 0.5, -0.245, 4.1), (s * 0.87, -0.182, 4.28), (s * 0.98, -0.174, 4.32)],
               [0.096, 0.065, 0.04, 0.058], ivory, sides=6)
        m.tube('lime', [(0.08*s, -0.32, 3.22), (0.099*s+0.07, -0.48, 2.92), (0.058*s+0.01, -0.33, 2.61),
                        (0.035*s-0.032, -0.25, 2.34), (0.01*s-0.045, -0.31, 2.22)], [0.111, 0.081, 0.076, 0.043, 0.065], ivory, sides=6)
    # Drape the two mourners in fluted cloaks, hands gathered at the chest.
    for s in (-1, 1):
        with m.at(s * 1.29, -0.27, 0.8, turn=-s * 0.45):
            m.lathe('lime', [(0.43, 0), (0.43, 0.08), (0.39, 0.13), (0, 0.13)], white, sides=10)
            folds, faces = [], []
            for j, (z, r) in enumerate([(0.12, 0.34), (0.29, 0.328), (0.86, 0.235), (1.1, 0.255), (1.42, 0.27), (1.55, 0.102)]):
                for i in range(16):
                    angle = i * math.tau / 16 + z * 0.16 * s
                    w = r * (0.85 if i % 2 else 1.11)
                    folds.append((w * math.cos(angle) - s*z*0.04, 0.8*w*math.sin(angle), z))
                    if j:
                        a, b = 16*(j-1)+i, 16*(j-1)+(i+1)%16
                        faces.append((a, b, b+16, a+16))
            m.mesh('lime', folds, faces, white)
            for k in (-1, 1):
                m.tube('lime', [(0.15*k, 0, 1.37), (0.21*k, -0.12, 1.02), (0.034*k, -0.28, 1.27 - 0.08*s)],
                       [0.105, 0.103, 0.057], white, sides=7)
            m.tube('lime', [(-s*0.06, 0, 1.46), (-s*0.082, -0.072, 1.64), (-s*0.085, -0.033, 1.77), (-s*0.093, 0, 1.81)],
                   [0.085, 0.13, 0.115, 0.038], ivory)
            if s < 0:
                m.tube('lime', [(0.06, 0.075, 1.29), (0.08, 0.07, 1.58), (0.083, 0.018, 1.76), (0.086, -0.017, 1.827)],
                       [0.209, 0.173, 0.145, 0.07], white)
    return m


def currach():
    """A Kerry naomhóg, tarred canvas over a light frame, upside down to dry.
    The stern is broad and flat. The narrow, upturned bow curves downwards."""
    m = Model('currach', seed=2)
    ribs, around = 13, 9
    verts, faces, shades = [], [], []
    for i in range(ribs):
        t = i / (ribs - 1) * 2 - 1
        half = 0.665 - (0.32 if t < 0 else 0.636) * abs(t) ** 3.2
        for j in range(around):
            a = j / (around - 1) * math.pi
            verts.append((t * 3.3, -math.cos(a) * half, 0.75 + math.sin(a) * 0.55 * (1 - abs(t) ** 4 * 0.5) - 0.25 * max(0, t) ** 3))
            shades.append(shade(rgb(0x22262b), (1.04, 0.94, 1, 0.82)[(i + j) % 4]))
            if i and j:
                n = i * around + j
                faces.append((n - around - 1, n - 1, n, n - around))
    m.mesh('cloth', verts, faces, shades)
    for end in (verts[:around], verts[-around:][::-1]):
        m.poly('cloth', end, 0x1e2224)
    for j in (0, around - 1):
        m.tube('paintedWood@yard', verts[j::around], 0.039, 0x8e613b, sides=6)
    for i in (2, 4, 6, 8, 10):
        row = verts[i * around:(i + 1) * around]
        m.beam('paintedWood@near', row[0], row[-1], 0.133, 0.052, 0x7d5637)
    for i in (3, 9):
        x = verts[i * around][0]
        m.box('stone', (x - 0.25, -0.7, -0.886), (x + 0.25, 0.7, 0.73), 0xa9a69c, bevel=0.05)
        # One rope from each anchor over the hull.
        tie = [(x, -0.698, 0.357)]
        tie += [(u, v * 1.034, z + 0.012) for u, v, z in verts[i * around:(i + 1) * around]]
        tie.append((x, 0.698, 0.357))
        m.tube('cloth@near', tie, 0.023, 0xa48960, sides=5)
    return m


def gate():
    """A farm gate of red iron tubes between two whitewashed piers."""
    m = Model('gate', seed=4)
    for s in (-1, 1):
        with m.at(s * 1.95, 0, 0):
            m.box('lime', (-0.32, -0.32, -0.62), (0.32, 0.32, 1.46), 0xe9e5d9, bevel=0.028)
            m.box('stone', (-0.37, -0.37, 1.45), (0.37, 0.37, 1.59), 0xa39e92, bevel=0.02)
            for z in (0.28, 1.14):
                m.box('metal', (-0.36*s - 0.1, -0.06, z), (-0.36*s + 0.1, 0.06, z + 0.095), 0x484847)
    for z in (0.2, 0.48, 0.76, 1.04, 1.3):
        m.tube('metal', [(-1.55, 0, z), (1.55, 0, z)], 0.025, 0x9c2f2a, sides=6)
    for x in (-1.5, 0, 1.5):
        m.tube('metal', [(x, 0, 0.18), (x, 0, 1.32)], 0.025, 0x9c2f2a, sides=6)
    m.tube('metal@near', [(-1.5, 0, 0.2), (1.5, 0, 1.3)], 0.02, 0x9c2f2a, sides=6)
    return m


def fuchsia():
    return shrub('fuchsia', 6, [(0, 0, 0.1, 0.9, 1.6), (0.75, 0.1, 0, 0.8, 1.3), (-0.75, -0.1, 0, 0.8, 1.35)], 760, 0.2,
                 [0x4c7034, 0x587d3a, 0x3f6230], [0xb81f45, 0xc92f52, 0x8f2a6a], 0.22, up=-0.1, slim=0.45)


def ewe(grazing=False):
    """Hill sheep with coarse uneven fleeces, dark faces and a paint daub."""
    m = Model('grazer' if grazing else 'ewe', seed=41 if grazing else 53, ao=0.65, reach=0.42, crease=180)
    turn = 0.12 if grazing else -0.23
    # The head hangs to the grass or looks round. Its own axes: forward and up from the poll.
    poll, pitch = ((0.655, 0.3), -0.85) if grazing else ((0.53, 0.93), -0.3)

    def head(x, up, ahead):
        y, z = math.sin(pitch) * ahead + math.cos(pitch) * up, math.cos(pitch) * ahead - math.sin(pitch) * up
        return x, poll[1] + y, poll[0] + z

    tuft = lambda p: sum(np.sin(p @ np.array(w) + o) for w, o in (((37, 31, 53), 0), ((-29, 61, 41), 2), ((57, -43, 47), 4), ((-61, 53, 37), 1))) / 4
    wool = Creature(0.06, rough=lambda p: 0.022 * tuft(p))
    wool.rod((0, 0.66, -0.3), (0, 0.65, 0.22), 0.25, 0.235, 0.98, 0.1).ball((0, 0.56, -0.06), (0.25, 0.25, 0.36), 0.1)
    wool.ball((0.1, 0.66, -0.4), (0.15, 0.2, 0.15), 0.08).ball((0.1, 0.62, 0.34), (0.13, 0.18, 0.13), 0.08)
    wool.rod((0, 0.68, 0.34), head(0, 0.0, -0.04), 0.19, 0.105, 0.85, 0.1)
    wool.ball(head(0, 0.045, 0.03), (0.065, 0.045, 0.06), 0.05)
    wool.rod((0.14, 0.5, -0.38), (0.15, 0.37, -0.37), 0.1, 0.055, 0.8, 0.06).rod((0.13, 0.5, 0.33), (0.14, 0.38, 0.33), 0.09, 0.052, 0.8, 0.06)
    wool.chain([(0, 0.72, -0.53), (0, 0.55, -0.585), (0, 0.42, -0.58)], [0.045, 0.045, 0.03], 1, 0.04)
    bare = Creature(0.03)
    for z, hock in ((-0.37, -0.05), (0.33, 0.01)):
        bare.chain([(0.15, 0.42, z), (0.15, 0.27, z + hock), (0.148, 0.07, z + 0.01), (0.148, -0.01, z + 0.03)], [0.055, 0.032, 0.024, 0.036], 1, 0.02)
    bare.rod(head(0, 0, 0.0), head(0, -0.045, 0.17), 0.082, 0.05, 0.85, 0.03).ball(head(0, -0.05, 0.19), (0.043, 0.042, 0.04), 0.03)
    bare.ball(head(0.058, 0.006, 0.062), (0.018, 0.018, 0.022), 0.012)
    bare.chain([head(0.07, 0.025, -0.01), head(0.13, 0.012, -0.012), head(0.185, -0.012, 0.0)], [0.018, 0.03, 0.009], 1, 0.015)

    for solid, count in ((wool, 1050), (bare, 620)):
        p, _, faces = solid.skin((-0.34, -0.05, -0.68), (0.34, 1.12, 1.0), 0.0125, count)
        if solid is wool:
            clump = tuft(p)
            daub = (abs(p[:, 2] + 0.27) < 0.1) & (p[:, 1] > 0.79)
            tones = [shade(rgb((0xcd5146 if grazing else 0x50898a) if d else 0xfff6df), (0.86 + 0.16 * k) * (0.86 + 0.14 * min(1, y / 0.7))) for d, k, y in zip(daub, clump, p[:, 1])]
        else:
            eye = np.minimum.reduce([np.linalg.norm(p - head(x, 0.006, 0.066), axis=1) for x in (-0.07, 0.07)]) < 0.024
            tones = [rgb(0x0b0c0d if e else 0x39322f) for e in eye]
        # The neck turns after the head.
        swing = turn * np.clip((p[:, 2] - 0.3) / 0.25, 0, 1)
        x, z = p[:, 0], p[:, 2] - 0.3
        placed = np.stack([x * np.cos(swing) + z * np.sin(swing), -(0.3 + z * np.cos(swing) - x * np.sin(swing)), p[:, 1]], 1)
        m.mesh('leaf', placed.tolist(), faces, tones)
    return m


MODELS = [lambda: hedge(True), wall, trawler, ewe, lambda: ewe(True), cottage, farmhouse, byre, clochan, lambda: clochan(False), cross, currach, gate, dry_wall, gorse, fuchsia]
