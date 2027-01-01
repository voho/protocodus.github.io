"""Animals out of soft, overlapping solids: muscles and bones are laid down as
tapered rods and balls, which melt into one skin that Blender then thins out."""
import math

import bpy  # first, it brings the others
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

bpy.utils.expose_bundled_modules()
import openvdb  # noqa: E402


class Creature:
    """Left and right are the same, so solids are given for x >= 0 only."""

    def __init__(self, melt=0.05, rough=None):
        """`rough` gives the height of tufts on the skin at every point."""
        self.solids, self.melt, self.rough = [], melt, rough

    def rod(self, a, b, ra, rb, flat=1.0, melt=None, cut=False):
        """From a to b with a radius at each end. `flat` is its thickness in x against its height."""
        self.solids.append((np.array(a, float), np.array(b, float), ra, rb, flat, self.melt if melt is None else melt, cut))
        return self

    def chain(self, points, radii, flat=1.0, melt=None):
        for a, b, ra, rb in zip(points, points[1:], radii, radii[1:]):
            self.rod(a, b, ra, rb, flat, melt)
        return self

    def ball(self, at, size, melt=None, cut=False):
        """An ellipsoid with the half axes `size`."""
        self.solids.append((np.array(at, float), None, np.array(size, float), None, 1, self.melt if melt is None else melt, cut))
        return self

    def distance(self, p):
        p = np.concatenate([abs(p[..., :1]), p[..., 1:]], -1)
        out = np.full(p.shape[:-1], 10.0)
        for a, b, ra, rb, flat, melt, cut in self.solids:
            if b is None:
                k = np.linalg.norm((p - a) / ra, axis=-1)
                d = (k - 1) * np.min(ra) * (1 + 0.35 * np.clip(k - 1, 0, 1))
            else:
                squash = np.array([1 / flat, 1, 1])
                q, line = (p - a) * squash, (b - a) * squash
                t = np.clip(q @ line / max(1e-9, line @ line), 0, 1)
                d = (np.linalg.norm(q - t[..., None] * line, axis=-1) - (ra + (rb - ra) * t)) * min(1, flat)
            if cut:
                h = np.clip(0.5 - 0.5 * (out + d) / melt, 0, 1)
                out = out * (1 - h) - d * h + melt * h * (1 - h)
            else:
                h = np.clip(0.5 + 0.5 * (out - d) / melt, 0, 1)
                out = out * (1 - h) + d * h - melt * h * (1 - h)
        return out - self.rough(p) if self.rough else out

    def skin(self, low, high, cell, faces, keep=None):
        """Points, normals and triangles. `keep` may raise the detail of some places over others."""
        shape = [int((h - l) / cell) + 1 for l, h in zip(low, high)]
        axes = [l + cell * np.arange(n) for l, n in zip(low, shape)]
        field = np.stack([self.distance(np.stack(np.meshgrid([x], axes[1], axes[2], indexing='ij'), -1))[0] for x in axes[0]])
        grid = openvdb.FloatGrid(10.0)
        grid.copyFromArray(field.astype(np.float32))
        points, quads = grid.convertToQuads()
        points = np.array(points) * cell + np.array(low)
        bpy.ops.wm.read_factory_settings(use_empty=True)
        mesh = bpy.data.meshes.new('skin')
        mesh.from_pydata(points.tolist(), [], [tuple(int(i) for i in q[::-1]) for q in quads])
        thing = bpy.data.objects.new('skin', mesh)
        bpy.context.collection.objects.link(thing)
        thin = thing.modifiers.new('thin', 'DECIMATE')
        thin.ratio, thin.use_symmetry, thin.symmetry_axis = min(1, faces / (2 * len(quads))), True, 'X'
        if keep:
            group = thing.vertex_groups.new(name='keep')
            for i, w in enumerate(keep(points)):
                group.add([i], float(w), 'REPLACE')
            thin.vertex_group, thin.vertex_group_factor = 'keep', 1.0
        done = thing.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
        bm = bmesh.new()
        bm.from_mesh(done)
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        bm.verts.index_update()
        p = np.array([v.co for v in bm.verts])
        f = [tuple(v.index for v in face.verts) for face in bm.faces]
        bm.free()
        return p, self.facing(p), f

    def facing(self, p, step=0.004):
        n = np.stack([self.distance(p + step * e) - self.distance(p - step * e) for e in np.eye(3)], -1)
        return n / np.maximum(1e-9, np.linalg.norm(n, axis=1, keepdims=True))


def openness(points, normals, solids, reach=0.5, rays=40):
    """How much of the sky each point sees past the animal itself and the ground, from 0 to 1."""
    verts, faces = [], []
    for p, f in solids:
        faces += [[i + len(verts) for i in t] for t in f]
        verts += p.tolist()
    tree = BVHTree.FromPolygons(verts, faces)
    golden, out = math.pi * (3 - math.sqrt(5)), np.ones(len(points))
    for k, (p, n) in enumerate(zip(points, normals)):
        n = Vector(n)
        side = n.cross(Vector((0, 1, 0)) if abs(n.y) < 0.9 else Vector((1, 0, 0))).normalized()
        other, shut = n.cross(side), 0
        for i in range(rays):
            r, a = math.sqrt((i + 0.5) / rays), i * golden
            hit = tree.ray_cast(Vector(p) + n * 0.012, side * r * math.cos(a) + other * r * math.sin(a) + n * math.sqrt(1 - r * r), reach)
            if hit[0]:
                shut += 1 - (hit[3] / reach) ** 1.5
        out[k] = 1 - shut / rays
    return out
