"""Shared shapes of the southern houses: walls, barrel tile roofs and their trims."""
from kit import *

TILE = 0xf0d9c4


def sides(m, key, x0, x1, y0, y1, z0, z1, color, front=(), right=(), back=(), left=(), gable=None, reveal=0.22, skip='', **more):
    """Four walls. `gable` is the rise of the ridge, which runs along x."""
    peak = [((y1 - y0) / 2, z1 + gable)] if gable else None
    walls = {'f': ((x0, y0), (x1, y0), front, None), 'r': ((x1, y0), (x1, y1), right, peak),
             'b': ((x1, y1), (x0, y1), back, None), 'l': ((x0, y1), (x0, y0), left, peak)}
    for side, (a, b, openings, top) in walls.items():
        if side not in skip:
            m.wall(key, a, b, z0, z1, color, openings, gable=top, reveal=reveal, **more)


def tiled_gable(m, x0, x1, y0, y1, z, rise, eave=0.38, verge=0.22, color=TILE, ends=True, genoise=None):
    m.gable_roof('barrel:roof', x0, x1, y0, y1, z, rise, color, eave=eave, verge=verge, thick=0.1, under=0x9a7a5e, ridge=0.12)
    pitch = rise / ((y1 - y0) / 2)
    low = z - eave * pitch
    if ends:
        m.eave_tiles('barrel@near:roof', (x0 - verge, y0 - eave, low + 0.02), (x1 + verge, y0 - eave, low + 0.02), pitch, 0xe9c3a4)
        m.eave_tiles('barrel@near:roof', (x1 + verge, y1 + eave, low + 0.02), (x0 - verge, y1 + eave, low + 0.02), pitch, 0xe9c3a4)
    if genoise is not None:
        for y, s in ((y0, -1), (y1, 1)):
            for i in range(2):
                a, b = sorted((y, y + s * (0.12 + 0.12 * i)))
                m.box('lime:trim', (x0, a, z - 0.3 + i * 0.13), (x1, b, z - 0.17 + i * 0.13), genoise)


def tiled_hip(m, x0, x1, y0, y1, z, rise, eave=0.4, color=TILE, ends=True):
    m.hip_roof('barrel:roof', x0, x1, y0, y1, z, rise, color, eave=eave, thick=0.1, under=0x9a7a5e, ridge=0.12)
    if ends:
        pitch = rise / (min(x1 - x0, y1 - y0) / 2)
        low = z - eave * pitch + 0.02
        ring = [(x0 - eave, y0 - eave, low), (x1 + eave, y0 - eave, low), (x1 + eave, y1 + eave, low), (x0 - eave, y1 + eave, low)]
        for i in range(4):
            m.eave_tiles('barrel@near:roof', ring[i], ring[(i + 1) % 4], pitch, 0xe9c3a4)


def balcony(m, u, z, w, color=0x2c2a28, depth=0.7, y=0.0, base=0xe9e4d8):
    """An iron balcony on a front wall that stands at y."""
    m.box('lime:trim', (u - w / 2, y - depth, z - 0.1), (u + w / 2, y, z), base, skip='b')
    for a, b in (((u - w / 2 + 0.03, y), (u - w / 2 + 0.03, y - depth + 0.03)), ((u - w / 2 + 0.03, y - depth + 0.03), (u + w / 2 - 0.03, y - depth + 0.03)),
                 ((u + w / 2 - 0.03, y - depth + 0.03), (u + w / 2 - 0.03, y))):
        for h in (0.08, 0.98):
            m.beam('metal@near', (*a, z + h), (*b, z + h), 0.03, 0.03, color)
        length = math.dist(a, b)
        for i in range(int(length / 0.13)):
            t = (i + 0.5) / int(length / 0.13)
            x, yy = a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
            m.beam('metal@near', (x, yy, z + 0.08), (x, yy, z + 0.98), 0.014, 0.014, color, up=Vector((0, 1, 0)))


def grille(m, u, z, w, h, color=0x2c2a28, y=0.0, proud=0.14):
    for i in range(int(w / 0.13) + 1):
        x = u - w / 2 + i * w / int(w / 0.13)
        m.beam('metal@near', (x, y - proud, z), (x, y - proud, z + h), 0.016, 0.016, color, up=Vector((0, 1, 0)))
    for k in range(4):
        zz = z + h * k / 3
        m.beam('metal@near', (u - w / 2, y - proud, zz), (u + w / 2, y - proud, zz), 0.03, 0.012, color)
        for s in (-1, 1):
            m.beam('metal@near', (u + s * w / 2, y - proud, zz), (u + s * w / 2, y, zz), 0.02, 0.012, color)


def pot(m, x, y, z, bloom=0xb5202f, clay=0xb8653f, size=1.0, leaf=0x4c6a33):
    m.lathe('metal@near', [(0.0, z), (0.09 * size, z), (0.14 * size, z + 0.22 * size), (0.12 * size, z + 0.23 * size), (0, z + 0.21 * size)], clay, sides=8)
    for i in range(9):
        a, r, up = m.random.random() * math.tau, m.random.random() * 0.15 * size, m.random.random()
        p = Vector((x, y, z + (0.24 + 0.2 * up) * size)) + Vector((math.cos(a) * r, math.sin(a) * r, 0))
        s = 0.07 * size
        q = [p + Vector((m.random.uniform(-s, s), m.random.uniform(-s, s), m.random.uniform(-s, s))) for _ in range(3)]
        m.poly('metal@near', q, bloom if i % 2 else leaf, flat=True)
