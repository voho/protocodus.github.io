"""The Crete Senesi: farmhouses on their hilltops, a chapel and the tower hamlet."""
from vineyard_market import breadbasket, espalier, handcart, orchard, pitchers
from mediterranean import *
from crete import biancana, colonica, damigiana, legna, macina, orcio, pieve, portale, pozzo, salumi

BRICK, STONE, OCHRE = 0xd79a78, 0xffeedb, 0xe2bd85
GREEN, BROWN = 0x4d5c44, 0x6b4a33


def opening(u, z, w=0.95, h=1.35, shutter=0x909584, **more):
    return window(u, z, w, h, frame=0xd8cdb8, panes=(2, 2), trim=BRICK, sill=0xcbb594, shutter=shutter, **more)


def casale():
    """A stone farmhouse with an outside stair, a loggia and a dovecote."""
    m = Model('casale', seed=4)
    m.cuts = [('z', [0.4, 1.3, 2.9, 4.4, 5.6]), ('x', [-6, -3, 0, 3, 6]), ('y', [-2, 1])]
    key = 'rubble:wall'
    top = 6.1
    sides(m, key, -7.5, 7.5, -4.5, 4.5, -1.6, top, STONE, gable=1.75,
          front=[door(3.2, 0, 1.7, 2.6, color=BROWN, trim=BRICK, arch=True), door(8.4, 0, 1.5, 2.4, color=BROWN, trim=BRICK, arch=True),
                 window(12.6, 0.9, 0.8, 0.9, frame=0xd8cdb8, panes=(2, 1), trim=BRICK),
                 opening(2.6, 3.7), opening(6.0, 3.7), opening(9.4, 3.7), opening(12.7, 3.7)],
          right=[opening(2.6, 3.7), opening(6.4, 3.7), window(4.5, 0.8, 0.9, 1.0, frame=0xd8cdb8, panes=(2, 1), trim=BRICK)],
          back=[opening(3, 3.7), opening(7.5, 3.7), opening(12, 3.7), door(7.5, 0, 1.2, 2.2, color=BROWN, trim=BRICK)],
          left=[opening(6.6, 3.7)])
    tiled_gable(m, -7.5, 7.5, -4.5, 4.5, top, 1.75)
    # The dovecote rises through the ridge.
    sides(m, key, -1.9, 1.9, -1.9, 1.9, top + 0.6, 9.7, STONE,
          **{s: [window(1.9, 8.2, 0.75, 0.95, frame=0xd8cdb8, panes=(1, 1), trim=BRICK, arch=True)] for s in ('front', 'right', 'back', 'left')})
    tiled_hip(m, -1.9, 1.9, -1.9, 1.9, 9.7, 0.95, eave=0.3)
    # The stair climbs the left gable to a loggia under its own roof.
    with m.at(-7.5, 0, 0):
        for i in range(15):
            m.box('rubble:wall', (-1.5, -4.4 + i * 0.29, -1.6), (0, -4.11 + i * 0.29, 0.2 * (i + 1)), STONE, skip='rd')
        sides(m, key, -3.0, 0, -0.05, 3.7, -1.6, 5.4, STONE, skip='r',
              front=[hole(1.5, 3.1, 1.4, 2.0, True, jamb='rubble')], left=[hole(1.9, 3.6, 2.2, 1.6, True, jamb='rubble')])
        m.box('paving', (-2.9, 0, 2.95), (0, 3.6, 3.05), 0xb79c83, skip='rdfbl')
        m.shed_roof('barrel:roof', -3.0, 0, -0.05, 3.7, 5.4, 5.4, TILE, thick=0.1)
        m.beam('metal@near', (-1.45, -4.3, 1.15), (-1.45, -0.2, 3.95), 0.04, 0.04, 0x37322c)
        for i in range(8):
            m.beam('metal@near', (-1.45, -4.2 + i * 0.56, 0.2 + i * 0.385), (-1.45, -4.2 + i * 0.56, 1.2 + i * 0.385), 0.025, 0.025, 0x37322c)
    # A lower wing with the bread oven.
    sides(m, key, 7.5, 13, -3.4, 3.2, -1.6, 3.4, STONE, gable=1.25, skip='l',
          front=[door(2.6, 0, 2.3, 2.5, color=BROWN, trim=BRICK, arch=0.6)], right=[window(3.3, 1.2, 0.9, 0.9, frame=0xd8cdb8, panes=(2, 1), trim=BRICK)],
          back=[window(2.6, 1.2, 0.9, 0.9, frame=0xd8cdb8, panes=(2, 1), trim=BRICK)])
    tiled_gable(m, 7.5, 13, -3.4, 3.2, 3.4, 1.25)
    chimney(m, 4.6, 1.2, top + 0.6, 2.0, key='rubble:wall', color=STONE)
    chimney(m, 11.5, 1.4, 3.9, 1.5, key='rubble:wall', color=STONE)
    for x in (-5.4, -0.293, 5.0):
        with m.at(x, -4.9):
            pot(m, 0, 0, 0, size=1.5)
    return m


def podere():
    """A plastered farm under a hipped roof, with cart arches below."""
    m = Model('podere', seed=9)
    m.cuts = [('z', [0.4, 1.3, 3.2, 4.8, 6.2]), ('x', [-6, -3, 0, 3, 6]), ('y', [-3, 0, 3])]
    key, top = 'lime:wall', 6.7
    row = [opening(u, 4.0, shutter=GREEN) for u in (2.2, 5.9, 10.1, 13.8)]
    sides(m, key, -8, 8, -5, 5, -1.4, top, OCHRE,
          front=[door(8, 0, 1.5, 2.5, color=BROWN, trim=BRICK, arch=True), door(3.4, 0, 2.6, 2.7, color=BROWN, trim=BRICK, arch=True, planks=8),
                 door(12.6, 0, 2.6, 2.7, color=BROWN, trim=BRICK, arch=True, planks=8), *row],
          right=[opening(2.6, 4.0, shutter=GREEN), opening(7.4, 4.0, shutter=GREEN), opening(5, 1.0, shutter=GREEN)],
          back=[*row, opening(4, 1.0, shutter=GREEN), opening(12, 1.0, shutter=GREEN)],
          left=[opening(2.6, 4.0, shutter=GREEN), opening(7.4, 4.0, shutter=GREEN), opening(5, 1.0, shutter=GREEN)])
    for z, d in ((3.25, 0.05), (top - 0.22, 0.12)):  # string courses of brick
        for x0, x1, y0, y1 in ((-8 - d, 8 + d, -5 - d, -5), (-8 - d, 8 + d, 5, 5 + d), (-8 - d, -8, -5, 5), (8, 8 + d, -5, 5)):
            m.box('stone:trim', (x0, y0, z), (x1, y1, z + 0.18), BRICK)
    for x in (-8, 8):  # brick quoins
        for y in (-5, 5):
            for i in range(11):
                s = 0.32 if i % 2 else 0.5
                m.box('stone@yard', (min(x, x - math.copysign(s, x)) - 0.025, min(y, y - math.copysign(0.82 - s, y)) - 0.025, i * 0.6),
                      (max(x, x - math.copysign(s, x)) + 0.025, max(y, y - math.copysign(0.82 - s, y)) + 0.025, i * 0.6 + 0.56), BRICK, skip='td')
    tiled_hip(m, -8, 8, -5, 5, top, 1.7, eave=0.55)
    chimney(m, -3.4, 0.9, top + 0.7, 1.7, color=OCHRE)
    chimney(m, 4.4, -1.0, top + 0.7, 1.7, color=OCHRE)
    for x in (-1.5, 1.5):
        with m.at(x, -5.5):
            pot(m, 0, 0, 0, size=1.8, bloom=0xd8c13f, leaf=0x3f5a2c)
    return m


def fienile():
    """A hay barn whose brick lattice lets the air through."""
    m = Model('fienile', seed=3)
    m.cuts = [('z', [0.4, 1.4, 3.4, 4.6]), ('x', [-2.5, 0, 2.5])]
    top = 5.4
    def lattice(m, o):
        w, h = o['w'], o['h']
        m.poly('metal', [(-w / 2, 0.25, 0), (w / 2, 0.25, 0), (w / 2, 0.25, h), (-w / 2, 0.25, h)], 0x0c0a08, flat=True)
        n = int(h / 0.2)
        for i in range(n):
            for k in range(int(w / 0.34)):
                x = -w / 2 + 0.17 * (i % 2) + k * 0.34
                m.box('stone@yard', (x, 0, i * h / n), (min(w / 2, x + 0.17), 0.12, (i + 0.94) * h / n), shade(rgb(BRICK), 0.9 + 0.2 * m.random.random()), skip='b')
    def screen(u, z, w=1.7, h=1.5):
        return hole(u, z, w, h, reveal=0.12, build=lattice, front=lambda m, o: band(m, 'stone@near', o['outline'], 0.14, 0.03, BRICK, True, (o['u'], o['z'])))
    sides(m, 'rubble:wall', -5.5, 5.5, -3.6, 3.6, -1.2, top, STONE, gable=1.35,
          front=[door(2.9, 0, 2.8, 3.0, color=BROWN, trim=BRICK, arch=True, planks=8), door(8.1, 0, 2.8, 3.0, color=BROWN, trim=BRICK, arch=True, planks=8),
                 screen(2.9, 3.5), screen(8.1, 3.5)],
          right=[screen(2.2, 3.3), screen(5.0, 3.3), window(3.6, 1.0, 0.9, 0.9, frame=0x6b4a33, panes=(2, 1), trim=BRICK)],
          back=[screen(2.9, 3.5), screen(8.1, 3.5)], left=[screen(3.6, 3.3)])
    tiled_gable(m, -5.5, 5.5, -3.6, 3.6, top, 1.35)
    return m


def tower():
    """Torre a Castello: the tall house that gave the hamlet its name."""
    m = Model('tower', seed=12, reach=3)
    m.cuts = [('z', [0.5, 2, 4, 7, 10, 13]), ('x', [0]), ('y', [0])]
    top = 14.2
    slit = lambda u, z: window(u, z, 0.55, 1.1, frame=0x6b5a48, panes=(1, 2), trim=BRICK)
    sides(m, 'rubble@far:wall', -3.1, 3.1, -3.1, 3.1, -2, top, STONE,
          front=[door(3.1, 0, 1.3, 2.5, color=BROWN, trim=BRICK, arch=True), slit(3.1, 5.2), slit(3.1, 9.0), slit(1.7, 12), slit(4.5, 12)],
          right=[slit(3.1, 3.4), slit(3.1, 7.4), slit(1.7, 12), slit(4.5, 12)],
          back=[slit(3.1, 6.2), slit(1.7, 12), slit(4.5, 12)], left=[slit(3.1, 4.2), slit(3.1, 8.4), slit(1.7, 12), slit(4.5, 12)])
    for side in range(4):  # corbels carry the top storey
        with m.at(0, 0, 0, turn=side * math.pi / 2):
            m.box('stone@far:trim', (-3.35, -3.35, top - 2.75), (3.35, -3.1, top - 2.55), 0xe6d6be)
            for i in range(9):
                m.box('stone@yard', (-3.1 + i * 0.72, -3.32, top - 3.1), (-2.82 + i * 0.72, -3.1, top - 2.75), 0xe6d6be, skip='bt')
    m.hip_roof('barrel@far:roof', -3.1, 3.1, -3.1, 3.1, top, 1.25, TILE, eave=0.45, thick=0.12, under=0x9a7a5e, ridge=0.12)
    # The house that leans against it.
    sides(m, 'rubble:wall', 3.1, 12.5, -2.6, 4.4, -2, 6.2, STONE, gable=1.4, skip='l',
          front=[door(2.6, 0, 1.4, 2.4, color=GREEN, trim=BRICK, arch=True), opening(6.6, 0.9, shutter=GREEN), opening(2.6, 3.6, shutter=GREEN), opening(6.6, 3.6, shutter=GREEN)],
          right=[opening(3.5, 3.6, shutter=GREEN), opening(3.5, 0.9, shutter=GREEN)], back=[opening(3, 3.6, shutter=GREEN), opening(7, 3.6, shutter=GREEN)])
    tiled_gable(m, 3.3, 12.5, -2.6, 4.4, 6.2, 1.4)
    chimney(m, 9.8, 2.2, 6.7, 1.9, key='rubble:wall', color=STONE)
    return m


def house():
    """A hamlet house, tall and narrow."""
    m = Model('house', seed=21)
    m.cuts = [('z', [0.4, 1.4, 3.2, 5, 7]), ('x', [-2, 2])]
    top = 7.6
    sides(m, 'lime:wall', -4.2, 4.2, -4.4, 4.4, -1.6, top, 0xffffff, gable=1.5,
          front=[door(2.3, 0, 1.3, 2.35, color=BROWN, trim=0xd3c5ad, arch=True), opening(5.9, 1.0), opening(2.3, 3.5), opening(5.9, 3.5),
                 opening(2.3, 5.9, h=1.0), opening(5.9, 5.9, h=1.0)],
          right=[opening(4.4, 1.15, w=0.82, h=1.07, shutter=GREEN), opening(2.7, 3.5), opening(6.1, 3.5), opening(4.4, 5.9, h=1.0)],
          back=[opening(2.3, 3.5), opening(5.9, 3.5), opening(4.2, 0.9)], left=[opening(2.8, 1.11, w=0.8, h=1.09, shutter=GREEN), opening(4.4, 3.5), opening(4.4, 5.9, h=1.0)])
    # The stone plinth returns into the entrance, clear of the threshold.
    m.box('rubble:base', (-4.26, -4.46, -1.6), (4.26, 4.46, -0.12), STONE, skip='d')
    for a, b in ((-4.26, -2.72), (-1.08, 4.26)):
        m.box('rubble:base', (a, -4.46, -0.12), (b, 4.46, 0.75), STONE, skip='d')
    m.box('rubble:base', (-2.72, 4.28, -0.12), (-1.08, 4.46, 0.75), STONE, skip='dblr')
    # Wrought bracket for a small wall lantern.
    with m.at(-0.74, -4.41, 2.67):
        m.tube('metal@near', [(0, 0, -0.39), (0, -0.43, -0.04), (0, -0.48, 0), (0, 0, 0)], 0.026, 0x3c3933, 5)
        with m.at(y=-0.42):
            m.lathe('metal@near', [(0, -0.25), (0.238, -0.215), (0.05, -0.085), (0.035, 0)], 0x393734, 6)
            m.lathe('lime@near', [(0.086, -0.52), (0.156, -0.216)], 0xf6e6b2, 6)
            m.lathe('metal@near', [(0, -0.6), (0.106, -0.536), (0.106, -0.495)], 0x383731, 6)
    tiled_gable(m, -4.2, 4.2, -4.4, 4.4, top, 1.5)
    chimney(m, 2.0, 1.2, top + 0.7, 1.8, color=0xffffff)
    with m.at(-3.13, -4.78):
        pot(m, 0, 0, 0, size=1.5)
    return m


def chapel():
    """A travertine chapel like the one of Vitaleta."""
    m = Model('chapel', seed=6)
    m.cuts = [('z', [0.5, 1.6, 3.4, 5]), ('y', [-3, 0, 3])]
    pale, key, top = 0xfff3e0, 'stone:wall', 5.3
    # The gable faces the road, so the ridge runs along y.
    for a, b, gable, openings in (((-3.2, -5), (3.2, -5), 1.45, [door(3.2, 0.3, 1.5, 2.9, color=BROWN, trim=pale, trim_key='stone:trim', trim_width=0.24),
                                                                  hole(3.2, 4.3, 0.95, 0.95, True, build=lambda m, o: sash(m, o, 0x6b5a48, (2, 2)))]),
                                  ((3.2, -5), (3.2, 5.5), None, [window(3.4, 2.6, 0.6, 1.5, frame=0x6b5a48, panes=(1, 3), arch=True), window(7.4, 2.6, 0.6, 1.5, frame=0x6b5a48, panes=(1, 3), arch=True)]),
                                  ((3.2, 5.5), (-3.2, 5.5), 1.45, []),
                                  ((-3.2, 5.5), (-3.2, -5), None, [window(3.4, 2.6, 0.6, 1.5, frame=0x6b5a48, panes=(1, 3), arch=True), window(7.4, 2.6, 0.6, 1.5, frame=0x6b5a48, panes=(1, 3), arch=True)])):
        m.wall(key, a, b, -1.2, top, pale, openings, gable=[(3.2, top + gable)] if gable else None)
    with m.at(0, 0, 0, turn=math.pi / 2):
        tiled_gable(m, -5, 5.5, -3.2, 3.2, top, 1.45, eave=0.25, verge=0.1)
    for x in (-3.0, 3.0):  # pilasters and the cornice of the front
        m.box('stone:trim', (x - 0.36, -5.24, -1.2), (x + 0.36, -5, top - 0.1), pale)
        m.box('stone:trim', (x - 0.46, -5.34, top - 0.45), (x + 0.46, -5, top - 0.2), pale)
    m.box('stone:trim', (-3.6, -5.4, top - 0.2), (3.6, -4.9, top + 0.1), pale)
    for s in (-1, 1):
        m.beam('stone:trim', (s * 3.62, -5.16, top + 0.02), (0, -5.16, top + 1.62), 0.4, 0.3, pale)
    m.box('stone:trim', (-2, -6.2, -1), (2, -5, 0.28), pale)
    # Bell-cote over the back gable.
    with m.at(0, 4.9, top + 1.2):
        m.fill('stone', [[(-0.9, -0.25, 0), (0.9, -0.25, 0), (0.9, -0.25, 1.9), (0, -0.25, 2.5), (-0.9, -0.25, 1.9)], [(u, -0.25, z) for u, z in arched(0, 0.55, 0.8, 1.2)]], pale)
        m.fill('stone', [[(0.9, 0.25, 0), (-0.9, 0.25, 0), (-0.9, 0.25, 1.9), (0, 0.25, 2.5), (0.9, 0.25, 1.9)], [(-u, 0.25, z) for u, z in arched(0, 0.55, 0.8, 1.2)]], pale)
        for a, b in (((-0.9, 0), (-0.9, 1.9)), ((0.9, 1.9), (0.9, 0)), ((-0.9, 1.9), (0, 2.5)), ((0, 2.5), (0.9, 1.9))):
            m.poly('stone', [(a[0], -0.25, a[1]), (b[0], -0.25, b[1]), (b[0], 0.25, b[1]), (a[0], 0.25, a[1])], pale)
        m.lathe('metal@yard', [(0.24, 0.85), (0.2, 1.0), (0.13, 1.2), (0, 1.28)], 0x5b5a3c, sides=10)
    return m


def pillar():
    """A brick gate pillar with a terracotta ball."""
    m = Model('pillar', seed=2)
    m.box('stone', (-0.28, -0.28, -0.6), (0.28, 0.28, 1.9), BRICK, bevel=0.02)
    m.box('stone', (-0.36, -0.36, 1.9), (0.36, 0.36, 2.03), 0xd8c4a6, bevel=0.02)
    m.lathe('metal', [(0, 2.03), (0.1, 2.03), (0.08, 2.1), (0.19, 2.22), (0.21, 2.33), (0.15, 2.46), (0, 2.52)], 0xb8704a, sides=10)
    return m


MODELS = [breadbasket, espalier, handcart, orchard, pitchers, casale, podere, fienile, tower, house, chapel, pillar, biancana, orcio, pieve, portale, pozzo, colonica, damigiana, legna, macina, salumi]
