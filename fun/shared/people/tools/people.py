"""The spectators of every stage: bodies from human.py in simulated clothes.

    pip install bpy pillow && pip install --no-deps anny
    python fun/shared/people/tools/people.py

Writes fun/shared/people/models.js and folds.webp, and the faces of
fun/rally/world/regions/vietnam. Here y is up and a
person faces +z, as in the game. Clothes are grids of points around the body:
Blender's cloth solver hangs them, the full grid is printed as a normal map and
a coarse one goes into the game.
"""
import base64
import json
import math
import sys
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
import human
from human import ELBOW, SHOULDER, WRIST

TAU = math.tau


def smooth(x, a, b):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# --- measuring the body ------------------------------------------------------
def faces_of(points, keep):
    """The faces of the body for which keep(corners) holds, as vertex lists."""
    _, _, faces, groups = human.base()
    return [[i for i, _ in f] for f, g in zip(faces, groups) if g == 'body' and keep([i for i, _ in f])]


def tree(points, faces):
    return BVHTree.FromPolygons([Vector(p) for p in points], faces)


def hull(points):
    """The convex outline of points in a plane, anticlockwise."""
    points = sorted(map(tuple, points))
    halves = []
    for run in (points, points[::-1]):
        half = []
        for p in run:
            while len(half) > 1 and (half[-1][0] - half[-2][0]) * (p[1] - half[-2][1]) <= (half[-1][1] - half[-2][1]) * (p[0] - half[-2][0]):
                half.pop()
            half.append(p)
        halves += half[:-1]
    return np.array(halves)


def reach(bvh, x, z, y, turns):
    """How far out the cloth lies around the axis (x, z) at height y, bridging hollows."""
    found = []
    for a in np.linspace(0, TAU, 72, endpoint=False):
        out = Vector((math.sin(a), 0, math.cos(a)))
        hit = bvh.ray_cast(Vector((x, y, z)) + out, -out, 1)
        if hit[0]:
            found.append((hit[0].x - x, hit[0].z - z))
    if len(found) < 6:
        return None
    ring = hull(found)
    radii = []
    for a in turns:
        d = np.array([math.sin(a), math.cos(a)])
        best = 0
        for p, q in zip(ring, np.roll(ring, -1, 0)):
            e = q - p
            bottom = d[0] * e[1] - d[1] * e[0]
            if abs(bottom) > 1e-12:
                t, s = (p[0] * e[1] - p[1] * e[0]) / bottom, (p[0] * d[1] - p[1] * d[0]) / bottom
                if t > 0 and -1e-6 <= s <= 1 + 1e-6:
                    best = max(best, t)
        radii.append(best)
    return np.array(radii)


def rings(bvh, axis, levels, turns):
    """reach() at every level, filled in where the body has no section."""
    rows = [reach(bvh, *axis(y), y, turns) for y in levels]
    known = [i for i, r in enumerate(rows) if r is not None]
    grid = np.array([rows[i] for i in known])
    full = np.stack([np.interp(range(len(levels)), known, grid[:, k]) for k in range(len(turns))], 1)
    return full


# --- cloth ---------------------------------------------------------------------
def grid_faces(rows, columns, closed=True):
    n = columns if closed else columns - 1
    return [(r * columns + i, (r + 1) * columns + i, (r + 1) * columns + (i + 1) % columns, r * columns + (i + 1) % columns)
            for r in range(rows - 1) for i in range(n)]


def hang(grid, rest, pinned, body, fine, frames=36, bending=0.6, gravity=1.0, seed=3):
    """Lets a closed tube of cloth settle on the body. `grid` is where it starts,
    `rest` the shape in which it would be at ease, `pinned` the hold on each row."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    rows, columns, _ = grid.shape
    noise = np.random.default_rng(seed).normal(0, 0.003, grid.shape)
    lift = lambda p: [(a, -c, b) for a, b, c in np.asarray(p).reshape(-1, 3)]
    points, faces = body
    solid = bpy.data.meshes.new('body')
    solid.from_pydata(lift(points), [], faces)
    solid_object = bpy.data.objects.new('body', solid)
    scene.collection.objects.link(solid_object)
    solid_object.modifiers.new('hit', 'COLLISION')
    solid_object.collision.thickness_outer = 0.004
    solid_object.collision.cloth_friction = 12
    mesh = bpy.data.meshes.new('cloth')
    mesh.from_pydata(lift(grid + noise * (1 - pinned[:, None, None])), [], grid_faces(rows, columns))
    cloth = bpy.data.objects.new('cloth', mesh)
    scene.collection.objects.link(cloth)
    hold = cloth.vertex_groups.new(name='hold')
    for r, w in enumerate(pinned):
        if w > 0:
            hold.add(range(r * columns, (r + 1) * columns), float(w), 'REPLACE')
    cloth.shape_key_add(name='Basis')
    ease = cloth.shape_key_add(name='ease')
    for point, place in zip(ease.data, lift(rest)):
        point.co = place
    ease.value = 0
    modifier = cloth.modifiers.new('cloth', 'CLOTH')
    s = modifier.settings
    s.vertex_group_mass = 'hold'
    s.rest_shape_key = ease
    s.quality, s.mass = 6, 0.25
    s.tension_stiffness = s.compression_stiffness = 22
    s.shear_stiffness, s.bending_stiffness = 8, bending
    s.tension_damping = s.compression_damping = s.shear_damping = 12
    s.air_damping = 3
    s.effector_weights.gravity = gravity
    modifier.collision_settings.distance_min = 0.004
    modifier.collision_settings.collision_quality = 3
    modifier.point_cache.frame_start, modifier.point_cache.frame_end = 1, frames
    scene.frame_end = frames
    for frame in range(1, frames + 1):
        scene.frame_set(frame)
    shape = cloth.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    out = np.array([v.co for v in shape.vertices])
    return clear(finer(np.stack([out[:, 0], out[:, 2], -out[:, 1]], 1).reshape(grid.shape), fine), tree(points, faces), 0.006)


def finer(grid, times):
    """More points along a smooth surface through the same ones."""
    def spline(a, axis, wrap):
        n = a.shape[axis]
        at = np.arange(n * times if wrap else (n - 1) * times + 1) / times
        i, f = np.floor(at).astype(int), (at % 1).reshape([-1 if k == axis else 1 for k in range(a.ndim)])
        pick = lambda d: np.take(a, (i + d) % n if wrap else np.clip(i + d, 0, n - 1), axis)
        p0, p1, p2, p3 = (pick(d) for d in (-1, 0, 1, 2))
        return p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)))
    return spline(spline(grid, 1, True), 0, False)


def clear(grid, bvh, gap):
    """Lifts the cloth off the skin where it has sunk in, together with the cloth around that place."""
    lift = np.zeros(grid.shape)
    for at in np.ndindex(grid.shape[:2]):
        p = Vector(grid[at])
        spot, normal, _, far = bvh.find_nearest(p)
        depth = (p - spot).dot(normal)
        if depth < gap and far < 0.03:
            lift[at] = spot + normal * gap - p
    lift = np.concatenate([lift, lift[:, :1]], 1)
    return grid + soften(soften(lift, 2, 0, False), 2, 1, True)[:, :-1]


def tube(levels, axis, radii, turns):
    centre = np.array([axis(y) for y in levels])
    return np.stack([centre[:, :1] + radii * np.sin(turns), np.repeat(np.asarray(levels)[:, None], len(turns), 1),
                     centre[:, 1:] + radii * np.cos(turns)], 2)


def curve(table):
    at, values = zip(*table)
    return lambda y: np.interp(y, at[::-1], values[::-1]) if at[0] > at[-1] else np.interp(y, at, values)


def turns_of(n):
    """Directions around an axis from the seam at the back: 0 is the front."""
    return (np.arange(n) + 0.5) / n * TAU - math.pi


def blur(radii, across=0.8, along=0.5):
    def pass_(a, s, axis, wrap):
        k = np.exp(-0.5 * (np.arange(-6, 7) / s) ** 2)
        k /= k.sum()
        pad = [(0, 0), (0, 0)]
        pad[axis] = (6, 6)
        big = np.pad(a, pad, mode='wrap' if wrap else 'edge')
        return np.apply_along_axis(lambda v: np.convolve(v, k, 'valid'), axis, big)
    return pass_(pass_(radii, across, 1, True), along, 0, False)


def trunk(points, cut, columns=30, fine=4):
    """A top from the neck to the hem."""
    arms = np.clip(sum(human.weights().values()), 0, 1)
    solid = faces_of(points, lambda f: max(arms[i] for i in f) < 0.55 and 0.5 < points[f][:, 1].mean() < 1.56)
    turns = turns_of(columns)
    levels = np.array(cut['levels'])
    spine = curve([(1.56, -0.005), (1.5, -0.012), (1.42, -0.01), (1.25, 0.018), (1.0, 0.02), (0.85, 0.01), (0.6, 0.0)])
    axis = lambda y: (0.0, float(spine(y)))
    radii = rings(tree(points, solid), axis, levels, turns)
    radii = radii + curve(cut['ease'])(levels)[:, None]
    # Below the chest the cloth falls straight rather than following the waist.
    chest = np.argmin(abs(levels - 1.27))
    fall = curve(cut['fall'])(levels)[:, None]
    radii[chest:] = np.maximum(radii[chest:], radii[chest] * fall[chest:])
    radii = blur(radii)
    grid = tube(levels, axis, radii, turns)
    spare = cut.get('spare', 1.06)
    rest = grid.copy()
    rest[:, :, 1] = levels[chest] + (grid[:, :, 1] - levels[chest]) * np.where(levels < levels[chest], spare, 1)[:, None]
    rest[:, :, [0, 2]] *= cut.get('girth', 1.02)
    pinned = smooth(levels, 1.33, 1.41) + (smooth(levels, levels[-1] + 0.03, levels[-1]) if cut.get('hem') else 0)
    hung = hang(grid, rest, np.clip(pinned, 0, 1), (points, solid), fine, bending=cut.get('bending', 0.6), seed=cut.get('seed', 3))
    if cut.get('scoop'):
        # The neckline lies lower at the front.
        ahead = np.maximum(0, unit(hung * [1, 0, 1])[:, :, 2])
        hung[:, :, 1] -= cut['scoop'] * ahead * smooth(hung[:, :, 1], 1.36, hung[0, 0, 1])
        hung = clear(hung, tree(points, solid), 0.006)
    return soften(hung, cut.get('drape', 1.5), 0, False)


def sleeve(points, cut, columns=14, fine=5):
    """The sleeve of the arm on the +x side, closed by a dome over the shoulder."""
    w = human.weights()
    arm = w['upper', 1] + w['fore', 1]
    solid = faces_of(points, lambda f: min(arm[i] + w['hand', 1][i] for i in f) > 0.4)
    turns = turns_of(columns)
    low, high = cut['cuff'], SHOULDER[1] + 0.045
    levels = np.concatenate([high - np.array([0, 0.004, 0.014, 0.03, 0.05]), np.linspace(high - 0.073, low, cut.get('rows', 18))])
    axis = lambda y: (SHOULDER[0] - 0.02 * float(smooth(y, 1.38, 1.47)), SHOULDER[2])
    body_levels = np.minimum(levels, 1.385)
    radii = rings(tree(points, solid), axis, body_levels, turns) + curve(cut['sleeve'])(levels)[:, None]
    dome = np.clip((levels - 1.385) / (high + 0.0006 - 1.385), 0, 1)
    radii *= np.sqrt(1 - dome ** 2)[:, None]
    radii = np.where(levels[:, None] < 1.38, blur(radii), radii)
    grid = tube(levels, axis, radii, turns)
    rest = grid.copy()
    rest[:, :, 1] = 1.33 + (grid[:, :, 1] - 1.33) * np.where(levels < 1.33, cut.get('long', 1.12), 1)[:, None]
    pinned = smooth(levels, 1.3, 1.36) + (smooth(levels, low + 0.022, low + 0.006) if cut.get('closed', True) else 0)
    return hang(grid, rest, np.clip(pinned, 0, 1), (points, solid), fine, bending=cut.get('bending', 0.6), seed=cut.get('seed', 5))


def trousers(points, cut, side, columns=17, fine=4):
    """One leg from the waist down to the shoe."""
    solid = faces_of(points, lambda f: points[f][:, 0].min() * side > -0.004 and points[f][:, 1].mean() < 1.02 and max(abs(points[f][:, 0])) < 0.3
                     and max(sum(human.weights().values())[i] for i in f) < 0.3)
    turns = turns_of(columns)
    levels = np.concatenate([np.linspace(0.97, 0.8, 5)[:-1], np.linspace(0.8, 0.028, 26)])
    middle = curve([(0.97, 0.0), (0.49, 0.004), (0.085, -0.028), (0, -0.03)])
    axis = lambda y: (side * 0.098, float(middle(y)))
    radii = rings(tree(points, solid), axis, np.maximum(levels, 0.15), turns) + curve(cut['leg'])(levels)[:, None]
    knee = np.argmin(abs(levels - 0.5))
    radii[knee:] = np.maximum(radii[knee:], radii[knee].mean() * curve(cut['calf'])(levels[knee:])[:, None])
    radii = blur(radii)
    grid = tube(levels, axis, radii, turns)
    grid[:, :, 0] = side * np.maximum(grid[:, :, 0] * side, 0.002)
    rest = grid.copy()
    rest[:, :, 1] = 0.8 + (grid[:, :, 1] - 0.8) * np.where(levels < 0.8, cut.get('long', 1.07), 1)[:, None]
    pinned = smooth(levels, 0.78, 0.84) + smooth(levels, 0.05, 0.034)
    return soften(hang(grid, rest, np.clip(pinned, 0, 1), (points, solid), fine, bending=cut['bending'], seed=7 + side), cut['drape'], 0, False)


# --- what goes into the game ----------------------------------------------------
BODY, LEFT, RIGHT, HEAD, WORN = 0, 1, 2, 3, 7
JACKET, TROUSERS, SKIN, HAIR, SHOE, EYE, STRAW = 0, 1, 2, 3, 4, 11, 12
ATLAS = 2048


class Folds:
    """One texture for all clothes: the normal in red and green, the shade in blue."""

    def __init__(self):
        self.image = np.full((ATLAS, ATLAS, 3), (128, 128, 255), np.uint8)
        self.image[:, :, 2] = 250
        self.shelves = []  # [top, height, used width]

    def place(self, width, height):
        room = [s for s in self.shelves if height <= s[1] <= height * 1.45 and s[2] + width <= ATLAS]
        if not room:
            top = sum(s[1] for s in self.shelves)
            assert top + height <= ATLAS, 'the atlas is full'
            self.shelves.append([top, height, 0])
            room = self.shelves[-1:]
        shelf = min(room, key=lambda s: s[1])
        shelf[2] += width
        return shelf[2] - width, shelf[0]


def sample(grid, rows, columns):
    """The grid at fractional rows and columns."""
    r, c = np.clip(np.floor(rows).astype(int), 0, grid.shape[0] - 2), np.clip(np.floor(columns).astype(int), 0, grid.shape[1] - 2)
    f, g = (rows - r)[:, None, None], (columns - c)[None, :, None]
    pick = lambda i, j: grid[np.ix_(r + i, c + j)]
    return (pick(0, 0) * (1 - f) + pick(1, 0) * f) * (1 - g) + (pick(0, 1) * (1 - f) + pick(1, 1) * f) * g


def unit(v):
    return v / np.maximum(1e-12, np.linalg.norm(v, axis=-1, keepdims=True))


def slopes(grid, closed):
    """The normal of a grid whose rows run down and whose columns run anticlockwise seen from above."""
    across = np.gradient(np.concatenate([grid[:, -3:-1], grid, grid[:, 1:3]], 1) if closed else grid, axis=1)
    if closed:
        across = across[:, 2:-2]
    down = np.gradient(grid, axis=0)
    normal = unit(np.cross(down, across))
    for end, inner in ((0, 1), (-1, -2)):
        # A row that has shrunk to a point looks where the ring around it looks.
        if np.ptp(grid[end], 0).max() < 1e-6:
            normal[end] = unit(normal[inner].mean(0))
    return normal


def cavity(grid, normal, bvh, far=0.07):
    """How open each point is to the sky of its own normal."""
    golden = math.pi * (3 - math.sqrt(5))
    rays = [(math.sqrt((i + 0.5) / 16) * math.cos(i * golden), math.sqrt((i + 0.5) / 16) * math.sin(i * golden), math.sqrt(1 - (i + 0.5) / 16)) for i in range(16)]
    out = np.ones(grid.shape[:2])
    for r in range(grid.shape[0]):
        for c in range(grid.shape[1]):
            n = Vector(normal[r, c])
            side = n.cross(Vector((0, 1, 0)) if abs(n.y) < 0.9 else Vector((1, 0, 0))).normalized()
            other, p = n.cross(side), Vector(grid[r, c]) + n * 0.0015
            for x, y, z in rays:
                hit = bvh.ray_cast(p, side * x + other * y + n * z, far)
                if hit[0]:
                    out[r, c] -= (1 - hit[3] / far) / 16
    return out


def sheet(folds, grid, size, near, far, part, tint, bend=lambda p: 0, closed=True, mirror=False, strength=1.0):
    """A cloth grid as two coarse meshes with its folds printed in the atlas."""
    if closed:
        grid = np.concatenate([grid, grid[:, :1]], 1)
    width, height = size
    x0, y0 = folds.place(width, height)
    rows, columns = grid.shape[:2]
    normal = slopes(grid, closed)
    bvh = BVHTree.FromPolygons([Vector(p) for p in grid.reshape(-1, 3)], grid_faces(rows, columns, False))
    step = max(1, rows // 90), max(1, columns // 90)
    shade = cavity(grid[::step[0], ::step[1]], normal[::step[0], ::step[1]], bvh)
    v, u = np.linspace(0, 1, height), np.linspace(0, 1, width)
    place = lambda a: sample(a, v * (a.shape[0] - 1), u * (a.shape[1] - 1))
    fine = unit(place(normal))
    shade = place(shade[:, :, None])[:, :, 0]
    out = {}
    for level, (n, m) in (('near', near), ('far', far)):
        at_rows, at_columns = np.linspace(0, rows - 1, n), np.linspace(0, columns - 1, m + 1)
        # Each corner takes the middle of the cloth around it, so that a fold is not sampled by chance.
        calm = grid.copy()
        for axis, reach_ in ((0, rows / n / 2.6), (1, columns / m / 2.6)):
            calm = soften(calm, reach_, axis, closed and axis == 1)
        calm[0], calm[-1] = grid[0], grid[-1]
        low = sample(calm, at_rows, at_columns)
        low_normal = slopes(low, closed)
        if level == 'near':
            p, g = place(low), unit(place(low_normal))
            # v runs up in the texture and down in the grid.
            du, dv = np.gradient(p, axis=1) * width, -np.gradient(p, axis=0) * height
            handed = np.sign((np.cross(du, dv) * g).sum(-1, keepdims=True))
            tangent, rise = np.cross(dv, g) * handed, np.cross(g, du) * handed
            k = 1 / np.maximum(1e-12, np.maximum(np.linalg.norm(tangent, axis=-1), np.linalg.norm(rise, axis=-1)))[..., None]
            frame = np.stack([tangent * k, rise * k, g], -1)
            frame += np.eye(3) * 1e-6
            local = np.linalg.solve(frame, fine[..., None])[..., 0]
            local[..., :2] *= strength
            local = unit(local)
            self_image = np.stack([local[..., 0] * 0.5 + 0.5, local[..., 1] * 0.5 + 0.5, np.clip(shade, 0, 1)], -1)
            folds.image[y0:y0 + height, x0:x0 + width] = np.round(np.clip(self_image, 0, 1) * 255)
        inset = 1.5
        us = (x0 + inset + np.linspace(0, 1, m + 1) * (width - 2 * inset)) / ATLAS
        vs = 1 - (y0 + inset + np.linspace(0, 1, n) * (height - 2 * inset)) / ATLAS
        flat = low.reshape(-1, 3)
        mesh = {'p': flat, 'n': low_normal.reshape(-1, 3), 'uv': np.array([(a, b) for b in vs for a in us]),
                'f': triangles(grid_faces(n, m + 1, False), flat), 'bend': np.array([bend(p) for p in flat]), 'shade': np.ones(len(flat)), 'part': part, 'tint': tint}
        out[level] = [mesh, flip(mesh)] if mirror else [mesh]
    return out


def soften(a, s, axis, wrap):
    n = max(1, int(s * 2.5))
    k = np.exp(-0.5 * (np.arange(-n, n + 1) / max(0.3, s)) ** 2)
    k /= k.sum()
    if wrap:  # the last column repeats the first
        body = a[:, :-1]
        big = np.take(body, np.arange(-n, body.shape[1] + n) % body.shape[1], 1)
        out = np.apply_along_axis(lambda v: np.convolve(v, k, 'valid'), 1, big)
        return np.concatenate([out, out[:, :1]], 1)
    big = np.pad(a, [(n, n) if i == axis else (0, 0) for i in range(3)], mode='reflect', reflect_type='odd')
    return np.apply_along_axis(lambda v: np.convolve(v, k, 'valid'), axis, big)


def triangles(faces, points):
    out = []
    for f in faces:
        for i in range(1, len(f) - 1):
            t = (f[0], f[i], f[i + 1])
            a, b, c = points[list(t)]
            if np.linalg.norm(np.cross(b - a, c - a)) > 1e-9:
                out.append(t)
    return out


def flip(mesh):
    """The same part on the other side of the body."""
    return {**mesh, 'p': mesh['p'] * [-1, 1, 1], 'n': mesh['n'] * [-1, 1, 1], 'f': [(a, c, b) for a, b, c in mesh['f']],
            'part': {LEFT: RIGHT, RIGHT: LEFT}.get(mesh['part'], mesh['part'])}


def solid(points, faces, ratio, part, tint, extra):
    """A piece of the body itself with fewer faces. `extra` holds (u, v, bend) for every vertex."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    used = sorted({i for f in faces for i in f})
    index = {i: n for n, i in enumerate(used)}
    mesh = bpy.data.meshes.new('part')
    mesh.from_pydata([points[i] for i in used], [], [[index[i] for i in f] for f in faces])
    for name, pick in (('a', lambda e: e[:2]), ('b', lambda e: (e[2], 0))):
        layer = mesh.uv_layers.new(name=name)
        for loop in mesh.loops:
            layer.data[loop.index].uv = pick(extra[used[loop.vertex_index]])
    thing = bpy.data.objects.new('part', mesh)
    bpy.context.scene.collection.objects.link(thing)
    thing.modifiers.new('t', 'TRIANGULATE')
    less = thing.modifiers.new('d', 'DECIMATE')
    less.ratio = ratio
    done = thing.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    p = np.array([v.co for v in done.vertices])
    full = BVHTree.FromPolygons([Vector(points[i]) for i in used], [[index[i] for i in f] for f in faces])
    # The shade comes from the full shape, and so does the normal.
    smooth_normals = np.array([v.normal for v in mesh.vertices])
    lookup = np.array([points[i] for i in used])
    nearest = [int(np.argmin(((lookup - q) ** 2).sum(1))) for q in p]
    normal = unit(np.array([smooth_normals[k] for k in nearest]) + 0.35 * np.array([v.normal for v in done.vertices]))
    shade = cavity(p[None], normal[None], full, 0.06)[0]
    a, b = done.uv_layers['a'].data, done.uv_layers['b'].data
    uv, bend, seen = np.zeros((len(p), 2)), np.zeros(len(p)), np.zeros(len(p))
    for loop in done.loops:
        uv[loop.vertex_index] += a[loop.index].uv
        bend[loop.vertex_index] += b[loop.index].uv[0]
        seen[loop.vertex_index] += 1
    seen = np.maximum(1, seen)
    return {'p': p, 'n': normal, 'uv': uv / seen[:, None], 'f': triangles([tuple(f.vertices) for f in done.polygons], p), 'bend': bend / seen,
            'shade': np.clip(shade, 0, 1), 'part': part, 'tint': tint}


# --- heads -------------------------------------------------------------------------
M = 'macrodetails/'


def shape(sex, race='caucasian', young=1.0, muscle='average', weight='average', **more):
    """The targets of one person. `young` runs from 0 to 1, `more` names details."""
    out = {}
    for age, k in (('young', young), ('old', 1 - young)):
        if k:
            out[f'{M}{race}-{sex}-{age}'] = k
            out[f'{M}universal-{sex}-{age}-{muscle}muscle-{weight}weight'] = k
    for side in ('left', 'right'):
        out[f'expression/units/caucasian/eye-{side}-slit'] = 0.65
    for name, k in more.items():
        folder, _, rest = name.partition('__')
        out[f'{folder}/{rest.replace("_", "-")}'] = k
    return out


smile = {'expression__units/caucasian/mouth_corner_puller': 0.55, 'mouth__mouth_angles_up': 0.5}
PEOPLE = {
    'm0': shape('male', young=0.85, nose__nose_scale_depth_incr=0.25, chin__chin_width_incr=0.3, **smile),
    'm1': shape('male', young=0.45, weight='max', nose__nose_volume_incr=0.5, head__head_fat_incr=0.4, **smile),
    'm2': shape('male', young=0.1, nose__nose_hump_incr=0.5, nose__nose_scale_vert_incr=0.3, head__head_rectangular=0.5),
    'w0': shape('female', young=1, nose__nose_point_up=0.3, **smile),
    'w1': shape('female', young=0.6, head__head_oval=0.5, nose__nose_scale_depth_incr=0.2, **smile),
    'w2': shape('female', young=0.2, head__head_round=0.5, **smile),
    'am0': shape('male', 'asian', young=0.85, **smile),
    'am1': shape('male', 'asian', young=0.4, head__head_square=0.4),
    'am2': shape('male', 'asian', young=0.05, head__head_triangular=0.3, **smile),
    'aw0': shape('female', 'asian', young=1, **smile),
    'aw1': shape('female', 'asian', young=0.55, head__head_round=0.6, **smile),
    'aw2': shape('female', 'asian', young=0.15, **smile),
}
CENTRE = np.array([0, 1.675, 0.03])


def skull(points):
    """The head as a solid to cast rays at, without the ears."""
    faces = faces_of(points, lambda f: points[f][:, 1].mean() > 1.5 and abs(points[f][:, 0]).max() < 0.086)
    return tree(points, faces)


def around(bvh, az, tilt):
    """A point of the head by direction: az from the face, tilt down from the crown."""
    out = Vector((math.sin(az) * math.sin(tilt), math.cos(tilt), math.cos(az) * math.sin(tilt)))
    hit = bvh.ray_cast(Vector(CENTRE) + out * 0.4, -out, 0.4)
    return np.array(hit[0] if hit[0] else Vector(CENTRE) + out * 0.085), np.array(out)


def cap(points, edge, thick, rows=60, columns=96, first=0.05):
    """A shell over the head down to the height edge(az). thick(az, t, tilt) is how
    far it stands off, with t from 0 at the crown to 1 at the edge. Given several
    heads it covers them all."""
    if isinstance(points, list):
        shells = [cap(p, edge, thick, rows, columns, first) for p in points]
        far = [np.linalg.norm(s - CENTRE, axis=2, keepdims=True) for s in shells]
        return CENTRE + unit(np.mean(shells, 0) - CENTRE) * np.max(far, 0)
    bvh, turns = skull(points), turns_of(columns)
    grid = np.zeros((rows, columns, 3))
    for c, az in enumerate(turns):
        tilts = np.linspace(first, 2.5, 90)
        heights = [around(bvh, az, t)[0][1] for t in tilts]
        below = next((t for t, y in zip(tilts, heights) if y < edge(az)), 2.5)
        for r in range(rows):
            t = r / (rows - 1)
            tilt = first + (below - first) * t
            p, out = around(bvh, az, tilt)
            grid[r, c] = p + out * thick(az, t, tilt)
    if first < 0.1:
        grid[0] = grid[0].mean(0)
    return grid


def strands(seed, count=70, wave=0.5):
    """Ridges that run with the hair, in metres of height between -1 and 1."""
    rng = np.random.default_rng(seed)
    layers = [(n, rng.random() * TAU, rng.random() * TAU) for n in (7, 11, 17, 23, count * 0.6, count)]
    def at(az, t):
        bent = az + wave * 0.1 * math.sin(t * 5 + az * 3)
        return sum(math.sin(bent * n + a + 1.3 * math.sin(t * 4 + b)) / (1 + i * 0.35) for i, (n, a, b) in enumerate(layers)) / 3
    return at


def hairline(front, temple, ear, nape):
    def edge(az):
        a = abs(az)
        y = np.interp(a, [0, 0.55, 0.95, 1.2, 1.38, 1.6, 1.8, 2.0, 2.3, math.pi], [front, front - 0.001, (front + temple) / 2, temple - 0.008, ear, ear + 0.03, ear + 0.015, (ear + nape) / 2, nape + 0.004, nape])
        return float(y + 0.0035 * math.sin(az * 23) * math.sin(az * 9 + 1) * (a < 1.3))
    return edge


def short_hair(points, seed, top=0.022, sides=0.009, line=(1.727, 1.69, 1.66, 1.568), parting=0.0, ruffle=0.0035):
    lock = strands(seed)
    def thick(az, t, tilt):
        up = math.cos(min(tilt, 1.5)) ** 0.7
        body = sides + (top - sides) * up * (1 + 0.35 * math.cos(az) + parting * math.sin(az))
        return body * (1 - smooth(t, 0.8, 1.0)) ** 0.8 + ruffle * lock(az, t) * (1 - 0.8 * smooth(t, 0.8, 1)) * min(1, t * 6) - 0.0025 * smooth(t, 0.94, 1)
    return cap(points, hairline(*line), thick)


def curtain(points, seed, low, full=0.025, start=1.08, flare=0.0, rows=56, columns=90):
    """Long hair from the temples round the back, down to the height `low`."""
    if isinstance(points, list):
        return np.mean([curtain(p, seed, low, full, start, flare, rows, columns) for p in points], 0)
    bvh = tree(points, faces_of(points, lambda f: points[f][:, 1].mean() > 1.3 and abs(points[f][:, 0]).max() < (0.088 if points[f][:, 1].mean() > 1.56 else 0.19)))
    lock = strands(seed, 60)
    grid = np.zeros((rows, columns, 3))
    for c in range(columns):
        s = c / (columns - 1)
        az = start + (TAU - 2 * start) * s
        out = np.array([math.sin(az), 0, math.cos(az)])
        side = abs(math.sin(az))
        tip = low + 0.018 * lock(az * 1.7, 0.2) + 0.02 * (1 - abs(2 * s - 1))
        last = None
        for r in range(rows):
            t = r / (rows - 1)
            y = 1.735 + (tip - 1.735) * t
            # Below the jaw it lies behind the shoulders.
            turned = math.pi + (az - math.pi) * (1 - 0.42 * float(smooth(y, 1.56, 1.47)))
            out = np.array([math.sin(turned), 0, math.cos(turned)])
            hit = bvh.ray_cast(Vector((0, y, 0.01)) + Vector(out) * 0.5, -Vector(out), 0.5)
            far = 0.5 - hit[3] if hit[0] else 0.05
            # Hair falls straight from the widest part of the head, onto the shoulders.
            want = far + full * (0.55 + 0.45 * math.sin(min(1, t * 2.4) * math.pi / 2))
            last = want if last is None else max(want, last - 0.0022 - 0.0012 * (1 - side))
            last = min(last, 0.135)
            thin = smooth(t, 0.8, 1)
            grid[r, c] = np.array([0, y, 0.01]) + out * (last + flare * t * t + 0.0045 * lock(az * 1.4, t) * min(1, t * 5) - 0.01 * thin)
    return grid


def tail(heads, path, radius, seed, rows=40, columns=28):
    """A ponytail. The path starts on the back of the head."""
    back = np.mean([skull(p).ray_cast(Vector((0, path[0][1], -0.5)), Vector((0, 0, 1)))[0].z for p in heads])
    lock = strands(seed, 22)
    path, grid = np.array(path) + [0, 0, back], np.zeros((rows, columns, 3))
    at = np.linspace(0, len(path) - 1, rows)
    line = np.stack([np.interp(at, range(len(path)), path[:, k]) for k in range(3)], 1)
    line = soften(line[:, None], 3, 0, False)[:, 0]
    run = unit(np.gradient(line, axis=0))
    for r in range(rows):
        side = unit(np.cross(run[r], [1.0, 0, 0]))
        for c, a in enumerate(turns_of(columns)):
            w = np.interp(r / (rows - 1), *zip(*radius)) * (1 + 0.12 * lock(a, r / rows))
            grid[r, c] = line[r] + w * (math.sin(a) * np.array([1.0, 0, 0]) - math.cos(a) * side)
    return grid[:, ::-1]


def eyes(points, reference):
    """Two balls behind the lids. The texture position is measured from the face of `reference`."""
    _, _, faces, groups = human.base()
    out = []
    for side, k in (('l', 1), ('r', -1)):
        ball = sorted({i for f, g in zip(faces, groups) if g == f'helper-{side}-eye' for i, _ in f})
        q = points[ball]
        centre = (q.min(0) + q.max(0)) / 2
        r = (q[:, 0].max() - q[:, 0].min()) / 2
        home = human.joint(reference, f'{side}-eye')
        p, uv, rows = [], [], 4
        for i in range(rows + 1):
            for j in range(8):
                a, b = j / 8 * TAU, i / rows * 1.15
                d = np.array([math.cos(a) * math.sin(b), math.sin(a) * math.sin(b), math.cos(b)])
                p.append(centre + d * r)
                uv.append((home[0] + d[0] * r, 1.668 + d[1] * r))
        p = np.array(p)
        quads = [(i * 8 + j, (i + 1) * 8 + j, (i + 1) * 8 + (j + 1) % 8, i * 8 + (j + 1) % 8) for i in range(rows) for j in range(8)]
        out.append({'p': p, 'n': unit(p - centre), 'uv': np.array(uv), 'f': triangles(quads, p), 'bend': np.zeros(len(p)), 'shade': np.full(len(p), 0.8), 'part': HEAD, 'tint': EYE})
    return out


def face(points, reference):
    """The head and neck. The texture position is where the same vertex lies on the
    reference face, so that lips and brows are painted in the right place on every face."""
    rows, moves = human.target('expression/units/caucasian/mouth-open')
    jaw = np.zeros(len(points))
    jaw[rows] = -moves[:, 1] / 0.3
    arms = sum(human.weights().values())
    faces = faces_of(points, lambda f: points[f][:, 1].mean() > 1.41 and max(arms[i] for i in f) < 0.1 and abs(points[f][:, 0]).max() < 0.13)
    extra = np.concatenate([reference[:, :2], np.clip(jaw, 0, 1)[:, None]], 1)
    return {level: [solid(points, faces, ratio, HEAD, SKIN, extra)] + (eyes(points, reference) if level == 'near' else [])
            for level, ratio in (('near', 0.2), ('far', 0.05))}


def hands(points):
    w = human.weights()
    points = points.copy()
    # A little smaller, with the fingers together.
    held = w['hand', 1][:, None] > 0.3
    wrist = np.array([SHOULDER[0], WRIST, SHOULDER[2]])
    small = wrist + (points - wrist) * [0.95, 0.92, 0.9]
    small[:, 2] = wrist[2] + 0.012 + (small[:, 2] - wrist[2] - 0.012) * (1 - 0.3 * smooth(small[:, 1], 0.81, 0.72))
    points = np.where(held, small, points)
    faces = faces_of(points, lambda f: min(w['hand', 1][i] for i in f) > 0.3)
    fingers = np.zeros(len(points))
    for bone, rows in json.load(open(human.DATA / 'rigs/standard/weights.default.json'))['weights'].items():
        if bone.startswith('finger') and bone.endswith('.L') and bone[6] != '1':
            for i, value in rows:
                fingers[i] += value
    knuckle = 0.797
    bend = np.clip(1 + fingers * np.clip((knuckle - points[:, 1]) / 0.08, 0, 1.2), 1, 2.3)
    extra = np.stack([np.full(len(points), 0.0), np.full(len(points), 1.5), bend], 1)
    out = {}
    for level, ratio in (('near', 0.17), ('far', 0.035)):
        mesh = solid(points, faces, ratio, RIGHT, SKIN, extra)
        out[level] = [mesh, flip(mesh)]
    return out


def bare_arms(points, top=1.33):
    w = human.weights()
    arm = w['upper', 1] + w['fore', 1] + w['hand', 1]
    faces = faces_of(points, lambda f: min(arm[i] for i in f) > 0.9 and max(w['hand', 1][i] for i in f) < 0.75 and points[f][:, 1].mean() < top)
    extra = np.stack([np.zeros(len(points)), np.full(len(points), 1.5), below(points[:, 1])], 1)
    out = {}
    for level, ratio in (('near', 0.3), ('far', 0.09)):
        mesh = solid(points, faces, ratio, RIGHT, SKIN, extra)
        out[level] = [mesh, flip(mesh)]
    return out


def below(y):
    return 1 - smooth(y, ELBOW - 0.045, ELBOW + 0.045)


# --- shoes and things that are worn -----------------------------------------------------
def shoe(points):
    foot = points[(points[:, 1] < 0.05) & (points[:, 0] > 0)]
    heel, toe = foot[:, 2].min() - 0.008, foot[:, 2].max() + 0.014
    middle = curve([(0, 0.098), (0.35, 0.101), (0.7, 0.104), (1, 0.1)])
    wide = curve([(0, 0.02), (0.03, 0.03), (0.12, 0.038), (0.35, 0.0375), (0.55, 0.045), (0.72, 0.0505), (0.86, 0.045), (0.95, 0.031), (1, 0.012)])
    high = curve([(0, 0.06), (0.03, 0.095), (0.12, 0.112), (0.3, 0.112), (0.4, 0.1), (0.55, 0.076), (0.72, 0.056), (0.86, 0.047), (0.95, 0.036), (1, 0.02)])
    rows, columns = 72, 48
    grid = np.zeros((rows, columns, 3))
    for r in range(rows):
        t = r / (rows - 1)
        for c, a in enumerate(turns_of(columns)):
            s, k = math.sin(a), math.cos(a)
            w, h = wide(t), high(t)
            # Flat underneath, a welt at the edge of the sole and a rounded upper.
            x = math.copysign(abs(s) ** 0.62, s) * w
            y = h * (0.5 + 0.5 * math.copysign(abs(k) ** 0.8, k))
            if y < 0.02:
                x *= 1.06
            elif y < 0.026:
                x *= 0.975
            crease = 0.0015 * math.sin(t * 90) * math.exp(-((t - 0.63) / 0.05) ** 2) * (k > 0.2)
            tongue = 0.004 * math.exp(-((x / 0.014) ** 2)) * smooth(t, 0.35, 0.42) * smooth(t, 0.66, 0.6) * (k > 0)
            grid[r, c] = (middle(t) + x, y + crease + tongue, heel + (toe - heel) * t)
    return grid


def hood():
    lock = strands(4, 30)
    grid = np.zeros((44, 84, 3))
    for c in range(84):
        s = (c / 83 * 2 - 1) * 2.25
        back = (0.5 - 0.5 * math.cos(s)) * 0 + math.cos(s / 2.25 * math.pi / 2)
        az = s + math.pi
        centre = np.array([math.sin(az) * (0.078 + 0.012 * back), 1.462 + 0.02 * (1 - back) - 0.012 * back, -0.012 + math.cos(az) * (0.07 + 0.026 * back)])
        out = np.array([math.sin(az), 0, math.cos(az)])
        for r in range(44):
            a = r / 44 * TAU
            thick, deep = 0.018 + 0.02 * back, 0.024 + 0.05 * back ** 1.5
            fold = 1 + 0.10 * lock(s * 0.5, a / TAU) * back
            grid[r, c] = centre + out * math.cos(a) * thick * fold + np.array([0, 1, 0]) * (math.sin(a) * deep * fold - 0.03 * back ** 2)
    return np.concatenate([grid, grid[:1]], 0)[:, ::-1]


def rucksack(rows=64, columns=72):
    grid = np.zeros((rows, columns, 3))
    for r in range(rows):
        t = r / (rows - 1)
        y = 1.46 - 0.47 * t
        edge = 1 - abs(2 * t - 1) ** 5
        for c, a in enumerate(turns_of(columns)):
            s, k = math.sin(a), math.cos(a)
            x = math.copysign(abs(s) ** 0.55, s) * 0.145 * max(0.02, edge) ** 0.3
            z = -math.copysign(abs(k) ** 0.55, k) * 0.085 * max(0.02, edge) ** 0.35
            if z < 0:
                # A pocket on the back, a lid over the top and a little sag.
                z -= 0.028 * smooth(t, 0.47, 0.51) * smooth(t, 0.94, 0.88) * smooth(0.115 - abs(x), 0, 0.012)
                z -= 0.012 * smooth(t, 0.3, 0.27)
            grid[r, c] = (x, y, -0.205 + z + 0.002 * math.sin(x * 60 + t * 30))
    return grid[:, ::-1]


def cloth_hat(heads, edge, lift, rows=40, columns=90):
    """A hat that fits over every head and its hair."""
    return cap(heads, edge, lift, rows, columns)


def leaf_hat():
    """The conical palm-leaf hat of the Vietnamese hills, open underneath."""
    turns = turns_of(64)
    profile = [(0.004 + 0.206 * t, 1.862 - 0.150 * t - 0.006 * math.sin(t * math.pi), t) for t in np.linspace(0, 1, 40)]
    outside = [[(math.sin(a) * r, y + 0.0011 * math.cos(t * 16 * TAU), 0.03 + math.cos(a) * r) for a in turns] for r, y, t in profile]
    inside = [[(math.sin(a) * r, y - 0.006, 0.03 + math.cos(a) * r) for a in turns] for r, y, _ in profile[::-4]]
    return np.array(outside + inside)


def brim(crown):
    """The peak of a cap, from the front of its rim."""
    rows, columns = 20, 48
    rim = crown[-1]
    turns = turns_of(rim.shape[0])
    grid = np.zeros((2 * rows, columns, 3))
    for c in range(columns):
        az = (c / (columns - 1) * 2 - 1) * 1.05
        foot = np.array([np.interp(az, turns, rim[:, k]) for k in range(3)])
        out = np.array([math.sin(az) * 0.55, 0, 1.0])
        long = 0.072 * max(0, 1 - (abs(az) / 1.05) ** 3) ** 0.6 + 0.001
        for r in range(rows):
            t = r / (rows - 1)
            p = foot + out * long * t + np.array([0, -0.10 * long * t - 1.3 * foot[0] ** 2 * (0.4 + t), 0])
            grid[r, c] = p + [0, 0.002, 0]
            grid[2 * rows - 1 - r, c] = p - [0, 0.002, 0]
    return grid


def collar(top, height, thick, lean=0.94):
    """A band that stands on the top row of a garment: up the outside and down the inside."""
    middle = top.mean(0)
    path = [(0.55, 1.0, -1), (0.8, 1.0, -1), (0.97, 1.0, -0.9), (1.0, 1.0, 0), (0.97, 1.0, 0.9), (0.75, 1.0, 1), (0.5, 1.0, 1), (0.25, 1.0, 1), (-0.03, 1.0, 1), (-0.1, 1.0, 0.2)]
    rows = []
    for up, _, face in path:
        out = unit((top - middle) * [1, 0, 1])
        ring = middle * [1, 0, 1] + (top - middle) * [1, 0, 1] * (1 - (1 - lean) * max(0, up)) + out * thick * (face * 0.5 + 0.5)
        ring[:, 1] = top[:, 1] + height * up
        rows.append(ring)
    return finer(np.array(rows), 2)


def rack(first, last, *steps):
    """Heights from `first` down to `last`, closer together over the shoulders."""
    return [*np.linspace(first, 1.38, 9), *np.linspace(1.38, last, steps[0])[1:]]


jeans = {'leg': [(0.97, 0.008), (0.8, 0.010), (0.6, 0.011), (0.45, 0.014), (0.2, 0.016)], 'calf': [(0.5, 1), (0.2, 0.88), (0.03, 0.86)], 'long': 1.05, 'bending': 6, 'drape': 2}
CUTS = {
    'm_jeans': {'body': 'm0', **jeans},
    'w_jeans': {'body': 'w0', **jeans, 'calf': [(0.5, 1), (0.2, 0.8), (0.03, 0.76)], 'leg': [(0.97, 0.005), (0.8, 0.006), (0.6, 0.006), (0.45, 0.008), (0.2, 0.010)]},
    'm_jacket': {'body': 'm0', 'levels': rack(1.522, 0.83, 20), 'ease': [(1.52, 0.010), (1.47, 0.013), (1.42, 0.013), (1.3, 0.024), (1.0, 0.03), (0.8, 0.018)],
                 'fall': [(1.27, 1), (1.0, 0.94), (0.89, 0.95), (0.83, 0.9)], 'spare': 1.08, 'hem': True, 'bending': 4, 'scoop': 0.03, 'collar': (0.042, 0.005, 0.84),
                 'cuff': 0.885, 'sleeve': [(1.47, 0.013), (1.38, 0.015), (1.2, 0.015), (1.0, 0.013), (0.9, 0.010), (0.885, 0.006)], 'long': 1.1},
    'm_hoodie': {'body': 'm0', 'levels': rack(1.518, 0.87, 18), 'ease': [(1.5, 0.008), (1.42, 0.009), (1.3, 0.016), (1.0, 0.022), (0.85, 0.01)],
                 'fall': [(1.27, 1), (1.0, 0.95), (0.9, 0.95), (0.85, 0.88)], 'spare': 1.09, 'hem': True, 'bending': 2, 'scoop': 0.04, 'collar': (0.012, 0.005, 1),
                 'cuff': 0.887, 'sleeve': [(1.47, 0.008), (1.38, 0.010), (1.2, 0.012), (1.0, 0.012), (0.9, 0.009), (0.885, 0.004)], 'long': 1.12, 'seed': 11},
    'm_tee': {'body': 'm1', 'levels': rack(1.512, 0.86, 18), 'ease': [(1.5, 0.005), (1.42, 0.006), (1.3, 0.008), (1.0, 0.012), (0.83, 0.016)],
              'fall': [(1.27, 1), (1.0, 0.97), (0.83, 0.99)], 'spare': 1.0, 'girth': 1.05, 'drape': 5, 'bending': 1, 'scoop': 0.045, 'collar': (0.008, 0.003, 1),
              'cuff': 1.20, 'sleeve': [(1.47, 0.006), (1.38, 0.008), (1.3, 0.011), (1.2, 0.017)], 'long': 1.0, 'closed': False, 'rows': 6, 'seed': 21},
    'w_jacket': {'body': 'w0', 'levels': rack(1.522, 0.84, 20), 'ease': [(1.52, 0.010), (1.47, 0.012), (1.42, 0.011), (1.3, 0.018), (1.05, 0.022), (0.79, 0.016)],
                 'fall': [(1.27, 1), (1.05, 0.84), (0.9, 0.94), (0.84, 0.95)], 'spare': 1.04, 'hem': True, 'bending': 4, 'scoop': 0.03, 'collar': (0.042, 0.005, 0.84),
                 'cuff': 0.885, 'sleeve': [(1.47, 0.011), (1.38, 0.012), (1.2, 0.013), (1.0, 0.012), (0.885, 0.006)], 'long': 1.1, 'seed': 31},
    'w_sweater': {'body': 'w1', 'levels': rack(1.515, 0.87, 19), 'ease': [(1.5, 0.007), (1.42, 0.008), (1.3, 0.012), (1.0, 0.016), (0.82, 0.01)],
                  'fall': [(1.27, 1), (1.05, 0.88), (0.93, 0.94), (0.87, 0.94)], 'spare': 1.05, 'hem': True, 'bending': 2, 'scoop': 0.045, 'collar': (0.012, 0.005, 1),
                  'cuff': 0.880, 'sleeve': [(1.47, 0.008), (1.38, 0.009), (1.2, 0.012), (1.0, 0.013), (0.9, 0.01), (0.88, 0.004)], 'long': 1.13, 'seed': 41},
    'w_tee': {'body': 'w0', 'levels': rack(1.508, 0.89, 17), 'ease': [(1.5, 0.004), (1.42, 0.005), (1.3, 0.007), (1.0, 0.010), (0.85, 0.01)],
              'fall': [(1.27, 1), (1.05, 0.84), (0.85, 0.95)], 'spare': 1.0, 'girth': 1.04, 'drape': 5, 'bending': 1, 'scoop': 0.05, 'collar': (0.007, 0.003, 1),
              'cuff': 1.25, 'sleeve': [(1.47, 0.005), (1.38, 0.006), (1.3, 0.009), (1.25, 0.013)], 'long': 1.0, 'closed': False, 'rows': 5, 'seed': 51},
}
full = (1.731, 1.685, 1.65, 1.57)
HAIR_CUTS = {
    'm0': lambda p: [short_hair(p, 1, top=0.027, ruffle=0.0045)],
    'm1': lambda p: [short_hair(p, 2, top=0.011, sides=0.005, ruffle=0.002, line=(1.741, 1.695, 1.665, 1.575))],
    'm2': lambda p: [short_hair(p, 3, top=0.016, sides=0.011, parting=0.3, line=(1.735, 1.69, 1.66, 1.57))],
    'w0': lambda p: [short_hair(p, 4, top=0.02, sides=0.014, parting=0.15, line=full), curtain(p, 5, 1.39)],
    'w1': lambda p: [short_hair(p, 6, top=0.013, sides=0.009, ruffle=0.0025, line=(1.734, 1.69, 1.66, 1.58)),
                     tail(p, [(0, 1.712, 0.0), (0, 1.722, -0.032), (0, 1.68, -0.052), (0, 1.59, -0.05), (0, 1.5, -0.052)], [(0, 0.016), (0.2, 0.026), (0.5, 0.03), (0.85, 0.018), (1, 0.003)], 3)],
    'w2': lambda p: [short_hair(p, 8, top=0.026, sides=0.018, parting=0.2, line=full), curtain(p, 9, 1.555, full=0.024, start=1.1)],
}


def pack(meshes, name):
    points = np.concatenate([m['p'] for m in meshes])
    count, index, offset = len(points), [], 0
    for m in meshes:
        index += [i + offset for t in m['f'] for i in t]
        offset += len(m['p'])
    assert abs(points).max() < 2.04 and count < 65536
    row = np.zeros(count, [('p', '<i2', 3), ('uv', '<u2', 2), ('n', 'i1', 3), ('shade', 'u1'), ('role', 'u1', 3), ('spare', 'u1')])
    join = lambda key: np.concatenate([np.broadcast_to(np.asarray(m[key], float), len(m['p'])) if np.ndim(m[key]) == 0 else m[key] for m in meshes])
    row['p'] = np.round(points * 16000)
    row['uv'] = np.round(np.clip(uv_of(meshes), 0, 1) * 65535)
    row['n'] = np.round(unit(join('n')) * 127)
    row['shade'] = np.round(join('shade') * 255)
    row['role'] = np.stack([join('part'), join('tint'), np.round(join('bend') * 50)], 1)
    return {'v': base64.b64encode(row.tobytes()).decode(), 'i': base64.b64encode(np.array(index, '<u2').tobytes()).decode()}, count, len(index) // 3


def uv_of(meshes):
    """Skin and eyes carry metres on the reference face, which fit into 0 to 1 once moved."""
    return np.concatenate([np.stack([m['uv'][:, 0] + 0.5, m['uv'][:, 1] - 1.0], 1) if m['tint'] in (SKIN, EYE) else m['uv'] for m in meshes])


def sew(name):
    cut = CUTS[name]
    body = human.body(PEOPLE[cut['body']])
    return [trousers(body, cut, side) for side in (1, -1)] if 'leg' in cut else [trunk(body, cut), sleeve(body, cut)]


def main():
    shared = Path(__file__).resolve().parents[1]
    world = shared.parents[1] / 'rally/world'
    folds, parts = Folds(), {}
    bodies = {name: human.body(kind) for name, kind in PEOPLE.items()}
    reference = bodies['m0']

    def add(name, *pieces):
        for level in ('near', 'far'):
            parts.setdefault(name, {'near': [], 'far': []})[level] += [m for piece in pieces for m in piece[level]]

    with ProcessPoolExecutor(mp_context=get_context('fork')) as workers:
        sewn = dict(zip(CUTS, workers.map(sew, CUTS)))
    for name, cut in CUTS.items():
        body = bodies[cut['body']]
        if 'leg' in cut:
            add(name, *(sheet(folds, leg, (224, 512), (24, 16), (8, 7), BODY, TROUSERS, strength=0.7) for leg in sewn[name]))
            continue
        top, arm = sewn[name]
        add(name, sheet(folds, top, (512, 448), (24, 32), (10, 12), BODY, JACKET))
        height, thick, lean = cut['collar']
        add(name, sheet(folds, collar(top[0], height, thick, lean), (256, 48), (6, 24) if height > 0.02 else (4, 20), (3, 8), BODY, JACKET, strength=1.0 if height > 0.02 else 0.3))
        short = not cut.get('closed', True)
        add(name, sheet(folds, arm, (176, 112 if short else 320), (9, 14) if short else (22, 14), (4, 6) if short else (8, 6), RIGHT, JACKET, bend=lambda p: below(p[1]), mirror=True))
        add(name, hands(body))
        if short:
            add(name, bare_arms(body))
    for name, body in bodies.items():
        add('face_' + name, face(body, reference))
    for name, cut in HAIR_CUTS.items():
        for n, grid in enumerate(cut([bodies[name], bodies['a' + name]])):
            hangs = name in ('w0', 'w2') and n
            add('hair_' + name, sheet(folds, grid, (256, 224), (14, 28) if not n else (12, 18), (6, 10) if not n else (5, 7), HEAD, HAIR, closed=not hangs))
    add('shoes', sheet(folds, shoe(reference), (192, 192), (13, 14), (5, 6), BODY, SHOE, mirror=True))
    heads = [bodies[n] for n in ('m0', 'm1', 'm2', 'w0', 'w1', 'w2')]
    crown = cloth_hat(heads, lambda az: 1.727 - 0.022 * float(smooth(abs(az), 1, 2.4)), lambda az, t, tilt: 0.017 + 0.006 * (1 - t) - 0.005 * float(smooth(t, 0.9, 1)))
    worn = lambda n: lambda p: n
    add('cap', sheet(folds, crown, (256, 160), (9, 24), (4, 9), WORN, HAIR, bend=worn(1)), sheet(folds, brim(crown), (128, 96), (8, 12), (4, 5), WORN, HAIR, bend=worn(1), closed=False))
    rib = lambda az, t, tilt: 0.019 + 0.012 * (1 - t) ** 2 + 0.008 * float(smooth(t, 0.66, 0.7)) * float(smooth(t, 1.02, 0.93)) + 0.0009 * math.sin(az * 52) - 0.004 * float(smooth(t, 0.95, 1))
    add('beanie', sheet(folds, cloth_hat(heads, lambda az: 1.716 - 0.05 * float(smooth(abs(az), 0.8, 2.2)), rib, 60, 200), (320, 192), (14, 24), (6, 9), WORN, HAIR, bend=worn(5)))
    add('hood', sheet(folds, hood(), (256, 128), (9, 18), (4, 7), WORN, JACKET, bend=worn(3), closed=False))
    add('rucksack', sheet(folds, rucksack(), (256, 256), (16, 20), (6, 8), WORN, TROUSERS, bend=worn(4)))

    add('leafhat', sheet(folds, leaf_hat(), (256, 160), (10, 24), (5, 10), WORN, STRAW, bend=worn(1)))

    packed = {}
    for name, levels in parts.items():
        packed[name] = {}
        for level, meshes in levels.items():
            packed[name][level], vertices, faces = pack(meshes, name)
            print(name, level, vertices, 'vertices', faces, 'triangles')
    eastern = {name: packed.pop(name) for name in list(packed) if name.startswith(('face_a', 'leafhat'))}
    for path, models in ((shared / 'models.js', packed), (world / 'regions/vietnam/faces.js', {name.replace('_a', '_').replace('leafhat', 'cap'): model for name, model in eastern.items()})):
        path.write_text('// Generated by fun/shared/people/tools/people.py: modelled in Blender. See fun/shared/people/CREDITS.txt.\n'
                        f"export const people = {json.dumps(models, separators=(',', ':'))};\n")
        print(path.name, f'{path.stat().st_size / 1024:.0f} KB')
    Image.fromarray(folds.image).save(shared / 'folds.webp', quality=88, method=6)
    print(f"{(shared / 'folds.webp').stat().st_size / 1024:.0f} KB, {sum(s[1] for s in folds.shelves)} rows of the texture used")


if __name__ == '__main__':
    main()
