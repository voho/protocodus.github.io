"""Alpine boughs — the foliage the trees are dressed in, modelled needle by
needle and photographed into an atlas.

A card tree is only as good as the picture on its cards. A tree carries a
hundred-odd boughs and has a thousand triangles to draw them with, so each
picture is a whole metre of branch — an axis, its side shoots and theirs,
some twenty thousand needles — not one twig blown up to the size of a branch.
The Alps grow four conifers a rider passes, and each reads differently at a
glance precisely because its foliage does, so each has two pictures, drawn
for the two ways `trees.py` hangs them:

  * Norway spruce (Picea abies) — short stiff needles all round the shoot.
    `lying`: the bough from above. `hanging`: the comb of shoots that hangs
    from it, which is what a spruce shows from the side.
  * Silver fir (Abies alba) — flat sprays, needles parted into two ranks
    either side of the shoot, dark and glossy above. Both pictures lie.
  * Swiss stone pine (Pinus cembra) — long needles in bundles of five,
    massed into brushes. `lying`: a branch of them. `upright`: the turned-up
    end of one.
  * European larch (Larix decidua) — bare in winter: pale twigs knotted
    with the stubs of short shoots, a few small cones.

Each is built here from shoots and needles (thousands of small bipyramids,
nothing a game could draw) and rendered straight down into one cell of
`assets/textures/tree/alpine-sprigs.webp`, with a snow-loaded twin half an
atlas below — the convention `spruce.js` established, and the layout
`trees.py` (which builds the cards they go on) writes down.

The light is a plain white sky and nothing else, so a texel is the needle's
own colour times how much sky reaches it: the depth inside a bough is in the
picture, a direction of light is not — the game has a sun of its own. What
is not a bough is transparent, and its colour is bled outwards from the
bough, so a mipmap never mixes in a black there never was.

Coordinates here are Blender's: a bough lies in the XY plane, its stem at
the origin, growing up +Y; +Z is the side the camera sees.
"""

import bpy
import math
import os
import random
import numpy as np
from mathutils import Vector, Matrix
from scipy.ndimage import distance_transform_edt, gaussian_filter, maximum_filter


def _mat(name, rgb):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    if hasattr(m, 'use_nodes'):
        m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (*rgb, 1)
    b.inputs['Roughness'].default_value = 1.0
    b.inputs['Specular IOR Level'].default_value = 0.0
    return m


def srgb(h):
    h = h.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)


class Mesh:
    """An accumulating triangle soup with a material slot per face."""

    def __init__(self):
        self.v = []
        self.f = []
        self.m = []
        self.slots = []

    def slot(self, name):
        if name not in self.slots:
            self.slots.append(name)
        return self.slots.index(name)

    def add(self, verts, faces, mat):
        base = len(self.v)
        self.v.extend(verts)
        k = self.slot(mat)
        for f in faces:
            self.f.append(tuple(base + i for i in f))
            self.m.append(k)

    def build(self, name, collection, materials):
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.v, [], self.f)
        for s in self.slots:
            me.materials.append(materials[s])
        me.polygons.foreach_set('material_index', self.m)
        me.shade_smooth()
        ob = bpy.data.objects.new(name, me)
        collection.objects.link(ob)
        return ob


def frame(d):
    d = d.normalized()
    a = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))
    s = d.cross(a).normalized()
    u = s.cross(d).normalized()
    return s, u


def needle(mesh, base, d, length, w, h, mat, twist=0.0):
    """A needle as a bipyramid: base, a four-point waist a third of the way
    out, tip. Eight triangles."""
    s, u = frame(d)
    if twist:
        c, sn = math.cos(twist), math.sin(twist)
        s, u = s * c + u * sn, u * c - s * sn
    mid = base + d * (length * 0.35)
    tip = base + d * length
    verts = [tuple(base), tuple(mid + s * w), tuple(mid + u * h), tuple(mid - s * w),
             tuple(mid - u * h), tuple(tip)]
    faces = [(0, 2, 1), (0, 3, 2), (0, 4, 3), (0, 1, 4), (5, 1, 2), (5, 2, 3), (5, 3, 4), (5, 4, 1)]
    mesh.add(verts, faces, mat)


def tube(mesh, pts, r0, r1, mat, sides=6):
    """A tapered twig along a polyline."""
    pts = [Vector(p) for p in pts]
    n = len(pts)
    rings = []
    for i, p in enumerate(pts):
        d = (pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]).normalized()
        s, u = frame(d)
        r = r0 + (r1 - r0) * i / (n - 1)
        rings.append([tuple(p + (s * math.cos(a) + u * math.sin(a)) * r)
                      for a in (k / sides * math.tau for k in range(sides))])
    verts = [q for ring in rings for q in ring]
    faces = []
    for i in range(n - 1):
        for j in range(sides):
            jn = (j + 1) % sides
            faces.append((i * sides + j, i * sides + jn, (i + 1) * sides + jn, (i + 1) * sides + j))
    faces.append(tuple((n - 1) * sides + j for j in range(sides)))
    mesh.add(verts, faces, mat)


def curve(p0, d0, length, bend, steps=8, droop=0.0):
    """Points along a shoot that bends in the sprig's plane by `bend`
    radians over its length and sags out of it by `droop`."""
    pts = [Vector(p0)]
    d = Vector(d0).normalized()
    seg = length / steps
    axis = Vector((0, 0, 1))
    for i in range(steps):
        d = (Matrix.Rotation(bend / steps, 3, axis) @ d)
        d.z -= droop / steps
        d.normalize()
        pts.append(pts[-1] + d * seg)
    return pts


def along(pts, t):
    """Point and direction a fraction t of the way along a polyline."""
    seg = [(pts[i + 1] - pts[i]).length for i in range(len(pts) - 1)]
    total = sum(seg)
    at = t * total
    for i, L in enumerate(seg):
        if at <= L or i == len(seg) - 1:
            f = 0 if L == 0 else min(1.0, at / L)
            return pts[i].lerp(pts[i + 1], f), (pts[i + 1] - pts[i]).normalized()
        at -= L
    return pts[-1], (pts[-1] - pts[-2]).normalized()


def shoot_length(pts):
    return sum((pts[i + 1] - pts[i]).length for i in range(len(pts) - 1))


# ---------------------------------------------------------------------------
# The four species
# ---------------------------------------------------------------------------

def spruce_shoot(mesh, pts, rnd, density=1500, length=(0.016, 0.025), angle=0.85):
    """Needles all the way round, spiralled, leaning towards the tip."""
    L = shoot_length(pts)
    n = int(L * density)
    for k in range(n):
        t = (k + rnd.random() * 0.5) / n
        p, d = along(pts, t)
        s, u = frame(d)
        a = k * 2.39996 + rnd.random() * 0.3            # golden-angle phyllotaxis
        radial = s * math.cos(a) + u * math.sin(a)
        lean = angle * (0.85 + 0.3 * rnd.random()) * (1.0 - 0.35 * t)
        nd = (d * math.cos(lean) + radial * math.sin(lean)).normalized()
        ln = (length[0] + (length[1] - length[0]) * rnd.random()) * (0.65 + 0.35 * min(1, t * 4))
        needle(mesh, p + radial * 0.0015, nd, ln, 0.0014, 0.0014,
               'needleSpruce' if rnd.random() > 0.3 else 'needleSpruceLight')


def fir_shoot(mesh, pts, rnd, density=700, length=(0.022, 0.032)):
    """Flat needles parted into two ranks, laid nearly in the spray's plane."""
    L = shoot_length(pts)
    n = int(L * density)
    for k in range(n):
        t = (k + rnd.random() * 0.5) / n
        p, d = along(pts, t)
        side = Vector((0, 0, 1)).cross(d).normalized()
        sgn = 1 if k % 2 else -1
        spread = 1.05 + 0.25 * rnd.random()
        nd = (d * math.cos(spread) + side * sgn * math.sin(spread))
        nd.z += 0.08 + 0.1 * rnd.random()
        nd.normalize()
        ln = (length[0] + (length[1] - length[0]) * rnd.random()) * (0.6 + 0.4 * min(1, t * 3)) * (1 - 0.35 * t)
        needle(mesh, p, nd, ln, 0.0019, 0.0008,
               'needleFir' if rnd.random() > 0.25 else 'needleFirLight')


def pine_brush(mesh, pts, rnd, start=0.35, bundles=70, length=(0.055, 0.085)):
    """Bundles of five long needles, crowded towards the end of the shoot,
    radiating forward into a brush."""
    for k in range(bundles):
        t = start + (1 - start) * (k + rnd.random()) / bundles
        p, d = along(pts, t)
        s, u = frame(d)
        a = k * 2.39996
        radial = s * math.cos(a) + u * math.sin(a)
        lean = 0.75 - 0.45 * (t - start) / (1 - start) + 0.2 * rnd.random()
        base_dir = (d * math.cos(lean) + radial * math.sin(lean)).normalized()
        for j in range(5):
            jitter = Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-1, 1))) * 0.12
            nd = (base_dir + jitter).normalized()
            ln = length[0] + (length[1] - length[0]) * rnd.random()
            needle(mesh, p, nd, ln, 0.0011, 0.0011,
                   'needlePine' if rnd.random() > 0.25 else 'needlePineLight')


def larch_spurs(mesh, pts, rnd, every=0.022, size=0.004):
    """The stubs a larch's needle bunches grew from: small knobs along the twig."""
    L = shoot_length(pts)
    n = int(L / every)
    for k in range(n):
        t = (k + 0.5 + rnd.uniform(-0.3, 0.3)) / n
        p, d = along(pts, t)
        s, u = frame(d)
        a = k * 2.39996
        radial = s * math.cos(a) + u * math.sin(a)
        stub = [p, p + radial * size * 1.6 + d * size * 0.6]
        tube(mesh, stub, size * 0.75, size * 0.55, 'twigLarch', sides=5)


# ---------------------------------------------------------------------------
# Snow
# ---------------------------------------------------------------------------

GRID = 0.0025      # metres a grid step, a little finer than a texel


def _grid_of(pts_list, margin=0.09):
    """Where the shoots run, as density on a grid over the bough, and the
    height of their tops."""
    P, W = [], []
    for pts in pts_list:
        L = shoot_length(pts)
        n = max(2, int(L / 0.004))
        P += [along(pts, (k + 0.5) / n)[0][:] for k in range(n)]
        # the axis carries more than its own needles' worth
        W += [3.0 if L > 0.8 else 1.0] * n
    P = np.array(P)
    lo = P[:, :2].min(axis=0) - margin
    hi = P[:, :2].max(axis=0) + margin
    shape = np.ceil((hi - lo) / GRID).astype(int) + 1
    ij = ((P[:, :2] - lo) / GRID).astype(int)
    count = np.zeros(shape, dtype=np.float32)
    np.add.at(count, (ij[:, 0], ij[:, 1]), W)
    top = np.full(shape, -1.0, dtype=np.float32)
    np.maximum.at(top, (ij[:, 0], ij[:, 1]), P[:, 2])
    near = maximum_filter(top, size=int(0.05 / GRID))
    near[near < -0.9] = float(P[:, 2].min())
    return count, gaussian_filter(near, 0.012 / GRID), lo


def _noise(shape, metres, seed):
    n = gaussian_filter(np.random.default_rng(seed).standard_normal(shape), metres / GRID, mode='wrap')
    return (n / n.std()).astype(np.float32)


def snow_on(pts_list, collection, materials, name, seed, up=None, load=0.5):
    """Snow lying on a bough, as one pillowy surface: thick where the shoots
    are close enough together to carry it, open between them, and always
    short of the tips, which shed it. `up` is None for a bough seen from
    above. Given a direction in the picture it is a bough seen from the side,
    and the snow is only on what faces that way."""
    count, top, lo = _grid_of(pts_list)
    def spread(metres):
        d = gaussian_filter(count, metres / GRID)
        return d / np.percentile(d[d > d.max() * 0.05], 85)
    lumps = _noise(count.shape, 0.030, seed) * 0.17 + _noise(count.shape, 0.008, seed + 1) * 0.06
    if up is None:
        field = spread(0.012) * 0.55 + spread(0.045) * 0.6 + lumps - (1.18 - load)
    else:
        d = spread(0.011)
        step = np.round(np.array(up) * 0.030 / GRID).astype(int)
        above = np.roll(d, (-step[0], -step[1]), axis=(0, 1))
        rim = np.clip(d, 0, 1.2) - np.clip(above, 0, 1.2) * 0.9
        # it stands up off the shoot it lies on
        rim = np.roll(rim, tuple(np.round(np.array(up) * 0.010 / GRID).astype(int)), axis=(0, 1))
        field = gaussian_filter(rim, 0.006 / GRID) + lumps - (0.95 - load) - (spread(0.02) < 0.25)
    field = gaussian_filter(field, 0.004 / GRID)
    mask = field > 0
    d = distance_transform_edt(mask) * GRID
    r = 0.015
    h = np.where(d < r, np.sqrt(np.maximum(0.0, r * r - (r - np.minimum(d, r)) ** 2)), r)
    # a crest over every shoot under it, a dip between two, and the lumps it
    # fell off the bough above in
    crest = np.clip(spread(0.009), 0, 1.6) * 0.020 + _noise(count.shape, 0.016, seed + 2) * 0.007
    h = np.maximum(0.002, h + np.clip(d / (2 * r), 0, 1) * crest)
    ids = np.full(mask.shape, -1, dtype=np.int64)
    ids[mask] = np.arange(int(mask.sum()))
    ix, iy = np.nonzero(mask)
    verts = np.stack([lo[0] + ix * GRID, lo[1] + iy * GRID, top[mask] + 0.004 + h[mask]], axis=1)
    a, b, c, e = ids[:-1, :-1], ids[1:, :-1], ids[1:, 1:], ids[:-1, 1:]
    ok = (a >= 0) & (b >= 0) & (c >= 0) & (e >= 0)
    faces = np.stack([a[ok], b[ok], c[ok], e[ok]], axis=1)
    me = bpy.data.meshes.new(name + '_snow')
    me.from_pydata(verts.tolist(), [], faces.tolist())
    me.materials.append(materials['snow'])
    me.shade_smooth()
    ob = bpy.data.objects.new(name + '_snow', me)
    collection.objects.link(ob)
    return ob


# ---------------------------------------------------------------------------
# The boughs
# ---------------------------------------------------------------------------

UP = Vector((0, 0, 1))


def turn(d, a):
    return Matrix.Rotation(a, 3, UP) @ d


def leaf_shape(t, widest=0.32):
    """A bough's outline: how far it reaches to the side, 0..1, `t` of the
    way along it. Broadest a third of the way out, drawn to a point."""
    return (t / widest) ** 0.55 if t < widest else max(0.0, (1 - t) / (1 - widest)) ** 0.95


def fan(mesh, shoots, rnd, base, length, half, twig, n=26, lift=0.0, angle=0.95, opposite=False,
        spacing=0.05, sub=0.11, bend=0.0, sag=0.10, ragged=0.16):
    """A flat, three-times-branched spray: an axis, side shoots filling the
    leaf outline, and their own side shoots filling the gaps between them."""
    main = curve(base, (0, 1, 0), length, bend=bend, droop=sag, steps=12)
    shoots.append(main)
    tube(mesh, main, 0.0065, 0.0018, twig)
    for i in range(n):
        t = 0.05 + 0.92 * (i + 0.5 * rnd.random()) / n
        p, d = along(main, t)
        p = p + Vector((0, 0, lift))
        for sgn in ((-1, 1) if opposite else ((1 if i % 2 else -1),)):
            ang = angle * (1.05 - 0.35 * t) * rnd.uniform(0.9, 1.1)
            reach = half * leaf_shape(t) / math.sin(angle) * rnd.uniform(1 - ragged, 1.06) + 0.03
            side = curve(p, turn(d, -sgn * ang), reach, bend=sgn * 0.30, droop=0.16, steps=8)
            shoots.append(side)
            tube(mesh, side, 0.0028, 0.0010, twig, sides=5)
            m = int(reach / spacing)
            for j in range(m):
                s = 0.16 + 0.78 * (j + 0.4 * rnd.random()) / max(1, m)
                q, e = along(side, s)
                for s2 in ((-1, 1) if opposite else ((1 if j % 2 else -1),)):
                    ln = min(sub, reach * 0.42) * (1.05 - 0.75 * s) * rnd.uniform(0.75, 1.15) + 0.012
                    tw = curve(q, turn(e, s2 * angle * rnd.uniform(0.75, 1.0)), ln, bend=-s2 * 0.2, droop=0.1, steps=4)
                    shoots.append(tw)
                    tube(mesh, tw, 0.0014, 0.0007, twig, sides=4)
    return main


def spruce_lying(rnd):
    mesh, shoots = Mesh(), []
    fan(mesh, shoots, rnd, (0, 0, 0), 1.04, 0.44, 'twigSpruce', n=28, bend=0.05)
    # the year's shoots under them, which close the gaps with shade
    fan(mesh, shoots, rnd, (0.01, 0.02, -0.035), 0.94, 0.40, 'twigSpruce', n=18, bend=-0.06, sag=0.2)
    for s in shoots:
        spruce_shoot(mesh, s, rnd, density=1250)
    return mesh, shoots


def spruce_hanging(rnd):
    """The comb: a length of branch across the top, its shoots hanging down
    in front of one another, each with short shoots of its own."""
    mesh, shoots = Mesh(), []
    beam = [Vector((x, 0.075 + 0.04 * (x / 0.44) ** 2 + 0.01 * math.sin(x * 9), 0)) for x in np.linspace(-0.43, 0.43, 14)]
    tube(mesh, beam, 0.007, 0.004, 'twigSpruce')
    tube(mesh, [(0, 0, 0), (0, 0.075, 0)], 0.006, 0.006, 'twigSpruce')
    shoots.append(beam)
    n = 21
    for i in range(n):
        u = (i + 0.5) / n * 2 - 1
        p, _ = along(beam, 0.5 + 0.5 * u)
        reach = (0.62 + 0.36 * (1 - abs(u) ** 1.7)) * rnd.uniform(0.62, 1.02)
        d = Vector((0.16 * u + rnd.uniform(-0.10, 0.10), 1, 0))
        z = rnd.uniform(-0.05, 0.03)
        main = curve(p + Vector((0, 0, z)), d, reach, bend=0.12 * u + rnd.uniform(-0.1, 0.1), droop=0.0, steps=10)
        shoots.append(main)
        tube(mesh, main, 0.0030, 0.0010, 'twigSpruce', sides=5)
        m = int(reach / 0.045)
        for j in range(m):
            s = 0.05 + 0.88 * (j + 0.5 * rnd.random()) / m
            q, e = along(main, s)
            sgn = 1 if j % 2 else -1
            ln = (0.095 * (1 - 0.65 * s) + 0.015) * rnd.uniform(0.7, 1.2)
            tw = curve(q, turn(e, sgn * rnd.uniform(0.45, 0.75)), ln, bend=-sgn * 0.35, steps=4)
            shoots.append(tw)
            tube(mesh, tw, 0.0014, 0.0007, 'twigSpruce', sides=4)
    for s in shoots:
        spruce_shoot(mesh, s, rnd, density=1250, angle=0.7)
    return mesh, shoots


def fir_lying(rnd, half=0.46, n=11):
    """Flat and regular, side shoots opposite each other like a fishbone,
    every needle parted to the sides."""
    mesh, shoots = Mesh(), []
    fan(mesh, shoots, rnd, (0, 0, 0), 1.0, half, 'twigFir', n=n, opposite=True, spacing=0.085, sub=0.13, bend=0.04, sag=0.06, ragged=0.4)
    fan(mesh, shoots, rnd, (-0.01, 0.03, -0.04), 0.9, half * 0.86, 'twigFir', n=5, opposite=True, spacing=0.12, sub=0.10, sag=0.12, ragged=0.4)
    for s in shoots:
        fir_shoot(mesh, s, rnd, density=880, length=(0.017, 0.024))
    return mesh, shoots


def brush(mesh, shoots, rnd, p, d, length, start=0.15):
    pts = curve(p, d, length, bend=rnd.uniform(-0.25, 0.25), steps=5)
    shoots.append(pts)
    tube(mesh, pts, 0.0052, 0.0038, 'twigPine')
    pine_brush(mesh, pts, rnd, start=start, bundles=int(420 * length) + 26, length=(0.055, 0.082))


def pine_lying(rnd):
    """A stone-pine branch: stout, forking, every fork ending in a brush of
    long five-needle bundles, more of them crowding the axis between."""
    mesh, shoots = Mesh(), []
    main = curve((0, 0, 0), (0, 1, 0), 0.66, bend=0.10, steps=10)
    tube(mesh, main, 0.013, 0.006, 'twigPine')
    p, d = along(main, 1.0)
    brush(mesh, shoots, rnd, p, d, 0.15)
    for i in range(14):
        t = 0.08 + 0.88 * (i + 0.6 * rnd.random()) / 14
        p, d = along(main, t)
        sgn = 1 if i % 2 else -1
        reach = (0.33 * leaf_shape(t, 0.42) + 0.04) * rnd.uniform(0.75, 1.1)
        side = curve(p, turn(d, sgn * rnd.uniform(0.7, 1.15)), reach, bend=-sgn * rnd.uniform(0.2, 0.7), steps=5)
        side = [q + Vector((0, 0, 0.02 * k / 5)) for k, q in enumerate(side)]
        tube(mesh, side, 0.0070, 0.005, 'twigPine')
        q, e = along(side, 1.0)
        brush(mesh, shoots, rnd, q, e, 0.12 * rnd.uniform(0.8, 1.2))
        for s in (0.30, 0.62):
            q, e = along(side, s * rnd.uniform(0.8, 1.2))
            brush(mesh, shoots, rnd, q + Vector((0, 0, rnd.uniform(-0.03, 0.02))),
                  turn(e, (1 if s < 0.5 else -1) * sgn * rnd.uniform(0.4, 0.9)), 0.10 * rnd.uniform(0.7, 1.2))
        brush(mesh, shoots, rnd, p + Vector((0, 0, 0.02)), turn(d, -sgn * rnd.uniform(0.2, 0.7)), 0.10)
    return mesh, shoots


def pine_upright(rnd):
    """The turned-up end of one: brushes crowding each other to the light."""
    mesh, shoots = Mesh(), []
    main = curve((0, 0, 0), (0, 1, 0), 0.44, bend=0.06, steps=8)
    tube(mesh, main, 0.011, 0.006, 'twigPine')
    p, d = along(main, 1.0)
    brush(mesh, shoots, rnd, p, d, 0.16)
    for i in range(9):
        t = 0.22 + 0.74 * i / 8
        p, d = along(main, t)
        sgn = 1 if i % 2 else -1
        reach = 0.36 * (1 - 0.5 * t) * rnd.uniform(0.8, 1.1)
        side = curve(p + Vector((0, 0, rnd.uniform(-0.05, 0.03))), turn(d, sgn * rnd.uniform(0.75, 1.05)), reach,
                     bend=-sgn * 0.75, steps=5)
        tube(mesh, side, 0.0075, 0.005, 'twigPine')
        q, e = along(side, 1.0)
        brush(mesh, shoots, rnd, q, e, 0.15 * rnd.uniform(0.85, 1.15), start=0.0)
        for s in (0.25, 0.6):
            q, e = along(side, s)
            brush(mesh, shoots, rnd, q + Vector((0, 0, rnd.uniform(-0.04, 0.03))),
                  turn(e, rnd.choice((-1, 1)) * rnd.uniform(0.3, 0.7)), 0.12 * rnd.uniform(0.8, 1.2), start=0.0)
    return mesh, shoots


def larch_bough(rnd, hanging=False):
    """A larch branch in winter: a long limb drooping at its end, twigs off
    it and off them, every one knotted with spur stubs, and a few cones."""
    mesh, shoots = Mesh(), []
    main = curve((0, 0, 0), (0.05, 1, 0), 1.0, bend=-0.22, droop=0.1, steps=12)
    tube(mesh, main, 0.0085, 0.0026, 'twigLarch')
    shoots.append(main)
    n = 17
    for i in range(n):
        t = 0.06 + 0.9 * (i + 0.6 * rnd.random()) / n
        p, d = along(main, t)
        sgn = 1 if i % 2 else -1
        ang = rnd.uniform(0.45, 0.65) if hanging else rnd.uniform(0.7, 1.0)
        reach = 0.42 * leaf_shape(t) * rnd.uniform(0.7, 1.15) + 0.05
        side = curve(p, turn(d, sgn * ang), reach, bend=-sgn * rnd.uniform(0.2, 0.6), droop=0.06, steps=7)
        tube(mesh, side, 0.0040, 0.0019, 'twigLarch', sides=5)
        shoots.append(side)
        for j in range(int(reach / 0.075)):
            q, e = along(side, 0.2 + 0.75 * (j + rnd.random()) / max(1, int(reach / 0.075)))
            s2 = 1 if j % 2 else -1
            tw = curve(q, turn(e, s2 * rnd.uniform(0.5, 0.9)), rnd.uniform(0.05, 0.13), bend=-s2 * 0.4, steps=4)
            tube(mesh, tw, 0.0025, 0.0016, 'twigLarch', sides=4)
            shoots.append(tw)
    for s in shoots:
        larch_spurs(mesh, s, rnd, every=0.026, size=0.0042)
    for k in range(5):
        p, _ = along(shoots[1 + k * 3], rnd.uniform(0.3, 0.7))
        verts, faces = [], []
        for r in range(7):
            y = r / 6
            rad = 0.011 * math.sin(math.pi * min(1, y * 1.1)) + 0.002
            for j in range(8):
                a = j / 8 * math.tau
                verts.append((p.x + math.cos(a) * rad, p.y + math.sin(a) * rad, p.z + 0.004 + y * 0.026))
        for r in range(6):
            for j in range(8):
                jn = (j + 1) % 8
                faces.append((r * 8 + j, r * 8 + jn, (r + 1) * 8 + jn, (r + 1) * 8 + j))
        mesh.add(verts, faces, 'cone')
    return mesh, shoots


# Per species, its two pictures (`trees.py` calls them LYING and SIDE): the
# builder, and how its snow lies — None for none (larch wears rime instead),
# else (the picture's up, how much).
SPECIES = {
    'spruce': ((spruce_lying, (None, 0.42)), (spruce_hanging, ((0, -1), 0.62))),
    'fir': ((fir_lying, (None, 0.42)), (lambda rnd: fir_lying(rnd, half=0.40, n=10), (None, 0.30))),
    'pine': ((pine_lying, (None, 0.40)), (pine_upright, ((0, 1), 0.62))),
    'larch': ((larch_bough, None), (lambda rnd: larch_bough(rnd, True), None)),
}


def materials():
    # Every needle is redder than it is blue in linear light: the foliage
    # material turns texels whose blue exceeds their red by 6–16% into snow
    # (that is how the snow-loaded twins get the game's snow colour), and a
    # true blue-green stone pine would go white with them.
    return {
        'needleSpruce': _mat('needleSpruce', srgb('#3b4c2c')),
        'needleSpruceLight': _mat('needleSpruceLight', srgb('#58683b')),
        'needleFir': _mat('needleFir', srgb('#34472a')),
        'needleFirLight': _mat('needleFirLight', srgb('#4c6036')),
        'needlePine': _mat('needlePine', srgb('#4b5b3a')),
        'needlePineLight': _mat('needlePineLight', srgb('#6c7a50')),
        'twigSpruce': _mat('twigSpruce', srgb('#54402f')),
        'twigFir': _mat('twigFir', srgb('#55493c')),
        'twigPine': _mat('twigPine', srgb('#4d4033')),
        'twigLarch': _mat('twigLarch', srgb('#6d6153')),
        'cone': _mat('cone', srgb('#6b4e36')),
        # a touch blue, so the foliage material's frost test finds it (b/r 1.06–1.16)
        'snow': _mat('snow', (0.84, 0.88, 0.95)),
    }


# ---------------------------------------------------------------------------
# Photographing them
# ---------------------------------------------------------------------------

def build(collection, name, row, seed):
    """One bough and its snow-loaded twin: (green objects, snowy objects)."""
    fn, lie = SPECIES[name][row]
    rnd = random.Random(seed)
    mats = materials()
    mesh, shoots = fn(rnd)
    bare = mesh.build('%s_%d' % (name, row), collection, mats)
    if lie:
        return [bare], [bare, snow_on(shoots, collection, mats, bare.name, seed, up=lie[0], load=lie[1])]
    rime = bare.data.copy()
    rime.materials.clear()
    rime.materials.append(_mat('rime', (0.78, 0.80, 0.86)))
    rime.polygons.foreach_set('material_index', [0] * len(rime.polygons))
    twin = bpy.data.objects.new(bare.name + '_rime', rime)
    collection.objects.link(twin)
    return [bare], [twin]


def render_cell(objects, collection, path, px, frame_of, margin=0.015):
    """One bough, straight down, filling a cell of `px` pixels with its stem
    at the bottom centre. `frame_of` is what the frame is fitted to: the
    green bough, for its snowy twin too, or the two would not coincide."""
    scene = bpy.context.scene
    for ob in collection.objects:
        ob.hide_render = ob not in objects
    pts = [ob.matrix_world @ Vector(c) for ob in frame_of for c in ob.bound_box]
    half = max(abs(p.x) for p in pts)
    lo, hi = min(p.y for p in pts), max(p.y for p in pts)
    aspect = px[0] / px[1]
    h = max(hi - lo, 2 * half / aspect) * (1 + 2 * margin)
    cam = scene.camera
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = max(h, h * aspect)
    cam.location = (0, lo - h * margin + h / 2, 5)
    cam.rotation_euler = (0, 0, 0)
    scene.render.resolution_x, scene.render.resolution_y = px
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print(os.path.basename(path), 'fills %.2f m of its %.2f m' % (2 * half, h * aspect))


# ---------------------------------------------------------------------------
# The atlas
# ---------------------------------------------------------------------------

def _load_pixels(path):
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)
    bpy.data.images.remove(img)
    return px


def _strip(src, cols, px_h, out_w):
    """A vertical bark strip out of a photograph: `cols` of its width,
    resampled to `out_w` × `px_h`, nearest-neighbour (it is a tiling
    texture, so the resample only has to be stable, not pretty)."""
    h, w = src.shape[:2]
    c0, c1 = int(cols[0] * w), int(cols[1] * w)
    ys = (np.arange(px_h) * h / px_h).astype(int)
    xs = (c0 + np.arange(out_w) * (c1 - c0) / out_w).astype(int)
    return src[ys][:, xs]


def bleed(px, steps=16):
    """Colour into the transparent gutter, so a mipmapped card does not grow
    a dark rim: each step fills empty texels with the mean of their filled
    neighbours, alpha untouched. What is left over gets the overall mean."""
    rgb = px[..., :3].copy()
    filled = px[..., 3] > 0.5
    mean = rgb[filled].mean(axis=0)
    for _ in range(steps):
        acc = np.zeros_like(rgb)
        cnt = np.zeros(filled.shape, dtype=np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            m = np.roll(filled, (dy, dx), axis=(0, 1))
            acc += np.roll(rgb, (dy, dx), axis=(0, 1)) * m[..., None]
            cnt += m
        grow = (~filled) & (cnt > 0)
        rgb[grow] = acc[grow] / cnt[grow][:, None]
        filled = filled | grow
    rgb[~filled] = mean
    return np.dstack([rgb, px[..., 3]])


def build_atlas(collection, out_path, cell_dir, tex_dir, size=2048, only=None):
    """Photograph every bough into its cell and compose the atlas in the
    layout `trees.py` (and `spruce.js`) read: bark strips down the left
    eighth, the four species in columns, two boughs each in the top half
    and their snow-loaded twins exactly half an atlas below. A cell already
    in `cell_dir` is used again; `only` names the species to redo."""
    os.makedirs(cell_dir, exist_ok=True)
    atlas = np.zeros((size, size, 4), dtype=np.float32)
    bark_col = int(size * 0.125)
    cell_w = (size - bark_col) // 4
    cell_h = size // 4
    for col, name in enumerate(('spruce', 'fir', 'pine', 'larch')):
        for row in (0, 1):
            paths = [os.path.join(cell_dir, '%s%s_%d.png' % (name, twin, row)) for twin in ('', '_snow')]
            if (only and name in only) or not all(os.path.exists(p) for p in paths):
                for ob in list(collection.objects):
                    bpy.data.objects.remove(ob)
                green, snowy = build(collection, name, row, 7 + 22 * row + col)
                render_cell(green, collection, paths[0], (cell_w, cell_h), green)
                render_cell(snowy, collection, paths[1], (cell_w, cell_h), green)
            for frost, path in enumerate(paths):
                # Blender's pixel rows run bottom-up, as the atlas's v does
                y0 = (0 if frost else size // 2) + (1 - row) * cell_h
                x0 = bark_col + col * cell_w
                atlas[y0:y0 + cell_h, x0:x0 + cell_w] = bleed(_load_pixels(path))
    # bark strips: spruce/fir from the photographed bough atlas's own strip,
    # stone pine and larch from the two bark photographs, each a little
    # darkened and cooled towards the reddish grey their bark actually is
    strip_w = int(size * 0.032)
    sources = [
        (os.path.join(tex_dir, 'spruce-boughs-v2.png'), (0.006, 0.116), (1.0, 1.0, 1.0), 0.003),
        (os.path.join(tex_dir, 'weathered-tree-bark.jpg'), (0.30, 0.62), (0.62, 0.55, 0.52), 0.041),
        (os.path.join(tex_dir, 'tree-bark.jpg'), (0.20, 0.52), (0.80, 0.74, 0.71), 0.079),
    ]
    for path, cols, tint, u0 in sources:
        src = _load_pixels(path)
        strip = _strip(src, cols, size, strip_w)[..., :3] * np.array(tint, dtype=np.float32)
        x0 = int(u0 * size)
        # its edge columns run on into the gutters either side
        atlas[:, x0 - 5:x0 + strip_w + 6, :3] = np.clip(np.pad(strip, ((0, 0), (5, 6), (0, 0)), 'edge'), 0, 1)
        atlas[:, x0 - 5:x0 + strip_w + 6, 3] = 1.0
    # A byte image stores what it is given; the cells are already sRGB as
    # rendered, so nothing may convert them again on the way out.
    img = bpy.data.images.new('alpine-sprigs', size, size, alpha=True)
    img.alpha_mode = 'CHANNEL_PACKED'
    img.pixels.foreach_set(atlas.ravel())
    img.file_format = 'WEBP'
    img.save(filepath=out_path, quality=88)
    bpy.data.images.remove(img)


def cycles(samples):
    """The renderer: on the CPU, so nothing here needs a GPU. The addon has
    to be asked for when Blender is the `bpy` module rather than the app."""
    import addon_utils
    addon_utils.enable('cycles')
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = samples
    scene.cycles.use_denoising = False
    scene.cycles.transparent_max_bounces = 64
    scene.view_settings.view_transform = 'Standard'
    return scene


def stage():
    """The studio: a white sky overhead, and a camera looking down."""
    scene = cycles(96)
    scene.cycles.max_bounces = 3
    world = scene.world or bpy.data.worlds.new('sprigs')
    scene.world = world
    if hasattr(world, 'use_nodes'):
        world.use_nodes = True
    bg = world.node_tree.nodes['Background']
    bg.inputs[0].default_value = (1, 1, 1, 1)
    # Twice as bright overhead and black at the horizon — the square of the
    # height, scaled so that flat ground still gives back its own albedo. An
    # even sky left the snow with no shape: a slope of thirty degrees loses
    # seven per cent under it, and a quarter under this.
    nt = world.node_tree
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(nt.nodes.new('ShaderNodeTexCoord').outputs['Generated'], sep.inputs[0])
    square = nt.nodes.new('ShaderNodeMath')
    square.operation = 'POWER'
    square.use_clamp = True
    square.inputs[1].default_value = 2.0
    nt.links.new(sep.outputs['Z'], square.inputs[0])
    twice = nt.nodes.new('ShaderNodeMath')
    twice.operation = 'MULTIPLY'
    twice.inputs[1].default_value = 2.0
    nt.links.new(square.outputs[0], twice.inputs[0])
    nt.links.new(twice.outputs[0], bg.inputs[1])
    col = bpy.data.collections.get('sprig_stage') or bpy.data.collections.new('sprig_stage')
    if col.name not in scene.collection.children:
        scene.collection.children.link(col)
    for ob in list(col.objects):
        bpy.data.objects.remove(ob)
    cam = bpy.data.objects.new('sprig_cam', bpy.data.cameras.new('sprig_cam'))
    col.objects.link(cam)
    scene.camera = cam
    return scene
