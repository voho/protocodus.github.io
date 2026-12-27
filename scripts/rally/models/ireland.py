"""The Dingle peninsula: thatched cottages, farmhouses, beehive huts and field walls."""
from mediterranean import sides
from provence import borie, dry_wall, dry_wall_far
from wild import *

THATCH, WHITE = 0xc4aa74, 0xffffff


def pane(u, z, w=0.85, h=1.15, **more):
    return window(u, z, w, h, frame=0xf2efe6, panes=(2, 2), sill=0xd9d6cc, **more)


def half_door(u, color=0xb5342a):
    return door(u, 0, 1.0, 2.0, color=color, trim=0xeeeae0, trim_width=0.1, glass=0.55)


def cottage():
    """One room deep, whitewashed, under thatch that is roped down against the wind."""
    m = Model('cottage', seed=5)
    m.cuts = [('z', [0.35, 1.2, 2.2]), ('x', [-4, -1.5, 1.5, 4])]
    top = 2.55
    sides(m, 'lime:wall', -5.6, 5.6, -2.6, 2.6, -1.4, top, WHITE, gable=2.15,
          front=[pane(1.8, 0.85), pane(3.9, 0.85), half_door(6.0), pane(8.3, 0.85)],
          back=[pane(3, 0.95, 0.7, 0.8), pane(8, 0.95, 0.7, 0.8)], right=[pane(2.6, 2.6, 0.6, 0.7)])
    m.box('lime:base', (-5.64, -2.64, -1.4), (5.64, 2.64, 0.32), 0x8f8f8a, skip='d')
    # Thatch is thick, soft at the eaves and rounded over the ridge.
    m.gable_roof('lime@yard:thatch', -5.6, 5.6, -2.6, 2.6, top + 0.12, 2.15, THATCH, eave=0.42, verge=0.12, thick=0.34, under=0x8d7748)
    m.tube('lime@yard:thatch', [(-5.72, 0, top + 2.2), (5.72, 0, top + 2.2)], 0.24, shade(rgb(THATCH), 0.9), sides=10)
    for i in range(15):  # the ropes
        x = -5.4 + i * 0.77
        for s in (-1, 1):
            m.beam('metal@near', (x, s * 3.04, top - 0.22), (x, 0, top + 2.44), 0.035, 0.035, 0x7d6a42)
    for x in (-5.15, 1.9):
        chimney(m, x, 0, top + 1.7, 1.15, w=0.62, d=0.75)
    m.box('stone@near', (-3.9, -3.25, -0.2), (-2.3, -2.85, 0.42), 0xb5b2aa, bevel=0.04)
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
    # A porch keeps the wind out of the hall.
    sides(m, 'lime:wall', -1.1, 1.1, -4.7, -3.2, -1.0, 2.35, WHITE, skip='b', front=[door(1.1, 0, 0.95, 2.05, color=0x9c2f2a, trim=0xeeeae0, trim_width=0.1, glass=0.5)],
          right=[pane(0.75, 0.9, 0.7, 1.0)], left=[pane(0.75, 0.9, 0.7, 1.0)])
    with m.at(0, -3.95, 0, turn=math.pi / 2):
        m.gable_roof('slate:roof', -0.8, 0.8, -1.1, 1.1, 2.35, 0.8, 0xa8adb4, eave=0.15, verge=0.12, thick=0.08)
    return m


def byre():
    """A stone cowhouse under a red iron roof."""
    m = Model('byre', seed=11)
    m.cuts = [('z', [0.4, 1.3]), ('x', [-2, 2])]
    sides(m, 'rubble:wall', -4.5, 4.5, -2.3, 2.3, -1.3, 2.4, 0xc9c5ba, gable=1.35,
          front=[door(2.2, 0, 1.2, 1.95, color=0x9c2f2a), door(6.4, 0, 1.9, 2.1, color=0x9c2f2a, planks=7)], back=[hole(3, 1.1, 0.5, 0.7), hole(6, 1.1, 0.5, 0.7)])
    pitch = 1.35 / 2.3
    for s in (-1, 1):  # corrugated sheets
        n, flat, folds = 74, [], []
        for i in range(n + 1):
            x, up = -4.65 + 9.3 * i / n, 0.03 * (i % 2)
            flat += [(x, s * 2.52, 2.4 - 0.22 * pitch + 0.06 + up), (x, 0, 3.75 + 0.06 + up)]
            if i:
                q = (2 * i - 2, 2 * i, 2 * i + 1, 2 * i - 1)
                folds.append(q if s < 0 else q[::-1])
        m.mesh('metal@yard:tin', flat, folds, [shade(rgb(0xa8493a), m.random.uniform(0.8, 1.1)) for _ in flat])
    return m


def cross():
    """The white Calvary at Slea Head."""
    m = Model('cross', seed=3)
    white = 0xf4f2ec
    m.box('rubble', (-1.9, -1.0, -1.2), (1.9, 1.0, 0.75), 0xc9c5ba, bevel=0.08)
    m.box('lime', (-0.75, -0.55, 0.75), (0.75, 0.55, 1.35), white, bevel=0.05)
    m.box('lime', (-0.14, -0.12, 1.35), (0.14, 0.12, 5.4), white, bevel=0.02)
    m.box('lime', (-1.15, -0.12, 4.15), (1.15, 0.12, 4.43), white, bevel=0.02)
    # The figure, and the two who mourn below.
    m.tube('lime', [(0, -0.2, 2.35), (0, -0.24, 3.1), (0, -0.22, 3.6), (0, -0.2, 4.1)], [0.08, 0.12, 0.13, 0.17], white, sides=8)
    m.lathe('lime', [(0, 4.18), (0.11, 4.24), (0.12, 4.38), (0, 4.48)], white, sides=8)
    for s in (-1, 1):
        m.tube('lime', [(s * 0.1, -0.2, 4.05), (s * 0.55, -0.18, 4.22), (s * 0.98, -0.16, 4.3)], [0.06, 0.05, 0.04], white, sides=6)
        with m.at(s * 1.3, 0, 0.75):
            m.lathe('lime', [(0.3, 0), (0.27, 0.5), (0.2, 1.0), (0.24, 1.25), (0.1, 1.42), (0.12, 1.55), (0.12, 1.66), (0, 1.76)], white, sides=10)
    return m


def currach():
    """A tarred canvas boat, turned over on its stand."""
    m = Model('currach', seed=2)
    ribs, around = 13, 9
    verts, faces = [], []
    for i in range(ribs):
        t = i / (ribs - 1) * 2 - 1
        half = 0.62 * (1 - abs(t) ** 3.2) + 0.05
        for j in range(around):
            a = j / (around - 1) * math.pi
            verts.append((t * 3.3, -math.cos(a) * half, 0.75 + math.sin(a) * 0.55 * (1 - abs(t) ** 4 * 0.5) - 0.25 * max(0, t) ** 3))
            if i and j:
                n = i * around + j
                faces.append((n - around - 1, n - 1, n, n - around))
    m.mesh('metal', verts, faces, 0x17181a)
    for x in (-1.6, 1.6):
        m.box('stone', (x - 0.25, -0.7, -0.4), (x + 0.25, 0.7, 0.78), 0xa9a69c, bevel=0.05)
    return m


def gate():
    """A farm gate of red iron tubes between two whitewashed piers."""
    m = Model('gate', seed=4)
    for s in (-1, 1):
        with m.at(s * 1.95, 0, 0):
            m.lathe('lime', [(0.4, -0.6), (0.4, 1.4), (0.26, 1.65), (0, 1.82)], 0xf4f2ec, sides=12)
    for z in (0.2, 0.48, 0.76, 1.04, 1.3):
        m.tube('metal', [(-1.55, 0, z), (1.55, 0, z)], 0.025, 0x9c2f2a, sides=6)
    for x in (-1.5, 0, 1.5):
        m.tube('metal', [(x, 0, 0.18), (x, 0, 1.32)], 0.025, 0x9c2f2a, sides=6)
    m.tube('metal@near', [(-1.5, 0, 0.2), (1.5, 0, 1.3)], 0.02, 0x9c2f2a, sides=6)
    return m


def fuchsia():
    return shrub('fuchsia', 6, [(0, 0, 0.1, 0.9, 1.6), (0.75, 0.1, 0, 0.8, 1.3), (-0.75, -0.1, 0, 0.8, 1.35)], 640, 0.19,
                 [0x4c7034, 0x587d3a, 0x3f6230], [0xb81f45, 0xc92f52, 0x8f2a6a], 0.3, up=-0.1)


MODELS = [cottage, farmhouse, byre, borie, cross, currach, gate, dry_wall, dry_wall_far, gorse, fuchsia]
