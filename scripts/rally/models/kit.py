"""Blender kit for the buildings, plants and props of the rally stages.

A Model is a set of bmesh parts, one per finish. Z is up and the front of a
model faces -Y. Sizes are in metres. Texture coordinates follow the surface:
u runs level and v climbs, so tiles lie along the slope of a roof and courses
along a wall. Ambient occlusion is cast against the whole model and the ground
and goes into the vertex colours.
"""
import base64
import math
import random
import struct
from contextlib import contextmanager

import bpy  # first, because it brings bmesh and mathutils
import bmesh
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import tessellate_polygon

# Metres covered by one repeat of each texture (world/architecture/masonry.js).
SPAN = {
    'lime': 3.6, 'stone': 2.6, 'rubble': 2.8, 'tiles': 2.0, 'barrel': 4.8, 'slate': 2.6, 'boards': 1.9,
    'paintedWood': 1.9, 'paving': 2.0, 'rock': 5.0, 'panes': 1.0, 'signage': 1.0, 'metal': 1.0,
    'bark': 0.8, 'leaf': 1.0, 'wildOlive': 1.0, 'cloth': 1.0,
}
UP = Vector((0, 0, 1))


def rgb(value):
    """A hex colour as the linear triple that the vertex colours hold."""
    channels = [(value >> shift & 255) / 255 for shift in (16, 8, 0)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels)


def shade(color, k):
    return tuple(c * k for c in color)


def mix(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def as_color(color):
    return rgb(color) if isinstance(color, int) else color


class Model:
    """Part names read finish[@reach][:slot], such as 'paintedWood@near:shutter'.
    The reach sets how far a part is drawn, and a slot can be painted per house."""

    def __init__(self, name, seed=1, ground=True, ao=0.85, reach=2.4, crease=38):
        self.name, self.ground, self.ao, self.reach, self.crease = name, ground, ao, reach, crease
        self.random = random.Random(seed)
        self.parts, self.matrix, self.cuts = {}, Matrix.Identity(4), []

    @contextmanager
    def at(self, x=0.0, y=0.0, z=0.0, turn=0.0, tilt=0.0, roll=0.0, scale=1.0):
        kept = self.matrix
        self.matrix = (kept @ Matrix.Translation((x, y, z)) @ Matrix.Rotation(turn, 4, 'Z')
                       @ Matrix.Rotation(tilt, 4, 'X') @ Matrix.Rotation(roll, 4, 'Y') @ Matrix.Scale(scale, 4))
        yield self
        self.matrix = kept

    @contextmanager
    def frame(self, matrix):
        kept = self.matrix
        self.matrix = kept @ matrix
        yield self
        self.matrix = kept

    def part(self, key):
        if key not in self.parts:
            bm = bmesh.new()
            bm.loops.layers.float_color.new('tone')
            bm.loops.layers.uv.new('map')
            bm.faces.layers.int.new('fixed')
            bm.faces.layers.int.new('turned')
            bm.faces.layers.int.new('flat')
            self.parts[key] = bm
        return self.parts[key]

    def mesh(self, key, verts, faces, color, uvs=None, turned=False, flat=False):
        bm = self.part(key)
        tone, uv = bm.loops.layers.float_color['tone'], bm.loops.layers.uv['map']
        fixed, turn, unlit = (bm.faces.layers.int[n] for n in ('fixed', 'turned', 'flat'))
        placed = [bm.verts.new(self.matrix @ Vector(v)) for v in verts]
        colors = color if isinstance(color, list) else None
        plain = None if colors else as_color(color)
        for n, face in enumerate(faces):
            f = bm.faces.new([placed[i] for i in face])
            f[fixed], f[turn], f[unlit] = int(uvs is not None), int(turned), int(flat)
            for k, loop in enumerate(f.loops):
                loop[tone] = (*(as_color(colors[face[k]]) if colors else plain), 1)
                if uvs is not None:
                    loop[uv].uv = uvs[face[k]]

    def poly(self, key, points, color, uvs=None, turned=False, flat=False):
        self.mesh(key, points, [range(len(points))], color, uvs, turned, flat)

    # --- solids ------------------------------------------------------------
    def box(self, key, low, high, color, bevel=0.0, turned=False, skip=''):
        """Skip leaves out sides that nobody sees: any of 'l r f b t d'."""
        (x0, y0, z0), (x1, y1, z1) = low, high
        if bevel:
            bm = bmesh.new()
            made = bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Translation(((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2))
                                         @ Matrix.Diagonal((x1 - x0, y1 - y0, z1 - z0, 1)))
            bmesh.ops.bevel(bm, geom=list({e for v in made['verts'] for e in v.link_edges}), offset=bevel, segments=1,
                            affect='EDGES', clamp_overlap=True)
            self.absorb(key, bm, color, turned)
            return
        v = [(x, y, z) for z in (z0, z1) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
        sides = {'d': (3, 2, 1, 0), 't': (4, 5, 6, 7), 'f': (0, 1, 5, 4), 'r': (1, 2, 6, 5), 'b': (2, 3, 7, 6), 'l': (3, 0, 4, 7)}
        self.mesh(key, v, [f for side, f in sides.items() if side not in skip], color, turned=turned)

    def absorb(self, key, bm, color, turned=False):
        bm.verts.ensure_lookup_table()
        bm.verts.index_update()
        self.mesh(key, [v.co.copy() for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces], color, turned=turned)
        bm.free()

    def beam(self, key, a, b, width, depth, color, up=UP, turned=False):
        """A squared timber between two points. Its width lies across `up`."""
        a, b = Vector(a), Vector(b)
        along = (b - a).normalized()
        side = along.cross(up)
        side = side.normalized() if side.length > 1e-4 else Vector((1, 0, 0))
        top = side.cross(along)
        corners = [side * sx * width / 2 + top * sz * depth / 2 for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        v = [a + c for c in corners] + [b + c for c in corners]
        self.mesh(key, v, [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], color, turned=turned)

    def tube(self, key, points, radii, color, sides=8, caps=True):
        points = [Vector(p) for p in points]
        if not isinstance(radii, (list, tuple)):
            radii = [radii] * len(points)
        verts, faces, colors = [], [], []
        shades = color if isinstance(color, list) else [color] * len(points)
        for j, p in enumerate(points):
            along = (points[min(j + 1, len(points) - 1)] - points[max(0, j - 1)]).normalized()
            a = along.cross(Vector((1, 0, 0)) if abs(along.x) < 0.85 else UP).normalized()
            b = along.cross(a)
            for i in range(sides):
                t = i / sides * math.tau
                verts.append(p + a * math.cos(t) * radii[j] + b * math.sin(t) * radii[j])
                colors.append(shades[j])
            if j:
                n = (j - 1) * sides
                faces += [(n + i, n + (i + 1) % sides, n + sides + (i + 1) % sides, n + sides + i) for i in range(sides)]
        if caps:
            faces += [tuple(reversed(range(sides))), tuple(range(len(verts) - sides, len(verts)))]
        self.mesh(key, verts, faces, colors)

    def lathe(self, key, profile, color, sides=16, arc=math.tau, start=0.0):
        """Turns (radius, height) pairs, listed from the bottom up, around the z axis."""
        full = abs(arc - math.tau) < 1e-6
        around = sides if full else sides + 1
        verts = [(r * math.cos(start + i / sides * arc), r * math.sin(start + i / sides * arc), z)
                 for r, z in profile for i in range(around)]
        colors = [c for c in (color if isinstance(color, list) else [color] * len(profile)) for _ in range(around)]
        faces = []
        for j in range(len(profile) - 1):
            for i in range(sides):
                k = (i + 1) % around if full else i + 1
                quad = [j * around + i, j * around + k, (j + 1) * around + k, (j + 1) * around + i]
                if profile[j][0] < 1e-6:
                    quad.pop(1)
                elif profile[j + 1][0] < 1e-6:
                    quad.pop(2)
                faces.append(quad)
        self.mesh(key, verts, faces, colors)

    def slab(self, key, outline, thick, color, under=None, turned=False):
        """A plate below a planar outline that runs anticlockwise seen from outside."""
        top = [Vector(p) for p in outline]
        n = (top[1] - top[0]).cross(top[2] - top[0]).normalized()
        low = [p - n * thick for p in top]
        count = len(top)
        self.poly(key, top, color, turned=turned)
        edge = under or color
        self.mesh(key, top + low, [(i, count + i, count + (i + 1) % count, (i + 1) % count) for i in range(count)], edge, turned=turned)
        self.poly(key, list(reversed(low)), edge, turned=turned)

    def extrude(self, key, outline, depth, color, turned=False):
        """Pushes an outline in the xz plane, anticlockwise from the front, back along +y."""
        count = len(outline)
        front, back = [(x, 0, z) for x, z in outline], [(x, depth, z) for x, z in outline]
        self.fill(key, [front], color, turned)
        self.fill(key, [list(reversed(back))], color, turned)
        self.mesh(key, front + back, [(i, i + count, (i + 1) % count + count, (i + 1) % count) for i in range(count)], color, turned=turned)

    def fill(self, key, loops, color, turned=False):
        """A flat face with holes. The first loop is the outline, anticlockwise from outside."""
        loops = [[Vector(p) for p in loop] for loop in loops]
        flat = [p for loop in loops for p in loop]
        outer = loops[0]
        want = sum(((outer[i] - outer[0]).cross(outer[i + 1] - outer[0]) for i in range(1, len(outer) - 1)), Vector())
        faces = []
        for a, b, c in tessellate_polygon(loops):
            n = (flat[b] - flat[a]).cross(flat[c] - flat[a])
            if n.length > 1e-7:
                faces.append((a, b, c) if n.dot(want) > 0 else (a, c, b))
        self.mesh(key, flat, faces, color, turned=turned)

    # --- buildings ---------------------------------------------------------
    def along(self, a, b):
        """Local axes of a wall whose outside is on the right of a line from a to b:
        x runs along it from a, and -y points outwards."""
        d = (Vector((*b, 0)) - Vector((*a, 0))).normalized()
        return self.frame(Matrix(((d.x, -d.y, 0, a[0]), (d.y, d.x, 0, a[1]), (0, 0, 1, 0), (0, 0, 0, 1))))

    def wall(self, key, a, b, z0, z1, color, openings=(), gable=None, reveal=0.2, trim=None):
        """A wall whose outside is on the right of a line from a to b.

        `gable` lists extra (u, z) points of the top edge from b back to a.
        Every opening is a dict made by `window`, `door` or `hole`."""
        length = math.dist(a, b)
        with self.along(a, b):
            outline = [(0, z0), (length, z0), (length, z1), *(gable or []), (0, z1)]
            holes = [o['outline'] for o in openings]
            self.fill(key, [[(u, 0, z) for u, z in outline]] + [[(u, 0, z) for u, z in h] for h in holes], color)
            for o in openings:
                hole, deep = o['outline'], o.get('reveal', reveal)
                n = len(hole)
                self.mesh(o.get('jamb') or key, [(u, 0, z) for u, z in hole] + [(u, deep, z) for u, z in hole],
                          [(i, (i + 1) % n, (i + 1) % n + n, i + n) for i in range(n)], o.get('jamb_color', shade(as_color(color), 0.94)))
                if o.get('build'):
                    with self.at(o['u'], deep, o['z']):
                        o['build'](self, o)
                if o.get('front'):
                    with self.at(o['u'], 0, o['z']):
                        o['front'](self, o)

    def gable_roof(self, key, x0, x1, y0, y1, z, rise, color, eave=0.4, verge=0.3, thick=0.12, under=None, ridge=None, clip=0.0):
        """Ridge along x. `clip` cuts both gable tops into half hips."""
        half = (y1 - y0) / 2
        mid, pitch = (y0 + y1) / 2, rise / half
        lx, hx, drop = x0 - verge, x1 + verge, eave * pitch
        top, low = z + rise, z - drop
        fy, by = y0 - eave, y1 + eave
        if clip:
            c, cz = clip, top - clip * pitch
            run = clip * 0.7
            self.slab(key, [(lx, fy, low), (hx, fy, low), (hx, mid - c, cz), (hx - run, mid, top), (lx + run, mid, top), (lx, mid - c, cz)], thick, color, under)
            self.slab(key, [(hx, by, low), (lx, by, low), (lx, mid + c, cz), (lx + run, mid, top), (hx - run, mid, top), (hx, mid + c, cz)], thick, color, under)
            self.slab(key, [(hx, mid - c, cz), (hx, mid + c, cz), (hx - run, mid, top)], thick, color, under)
            self.slab(key, [(lx, mid + c, cz), (lx, mid - c, cz), (lx + run, mid, top)], thick, color, under)
            lx, hx = lx + run, hx - run
        else:
            self.slab(key, [(lx, fy, low), (hx, fy, low), (hx, mid, top), (lx, mid, top)], thick, color, under)
            self.slab(key, [(hx, by, low), (lx, by, low), (lx, mid, top), (hx, mid, top)], thick, color, under)
        if ridge:
            self.tube(key, [(lx - 0.02, mid, top - 0.02), (hx + 0.02, mid, top - 0.02)], ridge, shade(as_color(color), 0.92), sides=8)

    def hip_roof(self, key, x0, x1, y0, y1, z, rise, color, eave=0.4, thick=0.12, under=None, ridge=None):
        half = min(x1 - x0, y1 - y0) / 2
        drop = eave * rise / half
        x0, x1, y0, y1, low, top = x0 - eave, x1 + eave, y0 - eave, y1 + eave, z - drop, z + rise
        run = half + eave
        if x1 - x0 >= y1 - y0:
            a, b = (x0 + run, (y0 + y1) / 2, top), (x1 - run, (y0 + y1) / 2, top)
            sides = [[(x0, y0, low), (x1, y0, low), b, a], [(x1, y1, low), (x0, y1, low), a, b],
                     [(x1, y0, low), (x1, y1, low), b], [(x0, y1, low), (x0, y0, low), a]]
        else:
            a, b = ((x0 + x1) / 2, y0 + run, top), ((x0 + x1) / 2, y1 - run, top)
            sides = [[(x1, y0, low), (x1, y1, low), b, a], [(x0, y1, low), (x0, y0, low), a, b],
                     [(x0, y0, low), (x1, y0, low), a], [(x1, y1, low), (x0, y1, low), b]]
        square = (Vector(a) - Vector(b)).length < 0.02
        for s in sides:
            if square and len(s) == 4:
                s = s[:3]
            self.slab(key, s, thick, color, under)
        if ridge:
            tone = shade(as_color(color), 0.92)
            for p, q in ((a, b), (a, (x0, y0, low)), (b, (x1, y1, low)), *((((a, (x0, y1, low)), (b, (x1, y0, low)))) if x1 - x0 >= y1 - y0 else ((a, (x1, y0, low)), (b, (x0, y1, low))))):
                if (Vector(p) - Vector(q)).length > 0.05:
                    self.tube(key, [p, q], ridge, tone, sides=6)

    def shed_roof(self, key, x0, x1, y0, y1, z_front, z_back, color, eave=0.3, verge=0.25, thick=0.12, under=None):
        slope = (z_back - z_front) / (y1 - y0)
        self.slab(key, [(x0 - verge, y0 - eave, z_front - eave * slope), (x1 + verge, y0 - eave, z_front - eave * slope),
                        (x1 + verge, y1, z_back), (x0 - verge, y1, z_back)], thick, color, under)

    def eave_tiles(self, key, a, b, pitch, color, step=0.24, radius=0.1, length=0.34):
        """The open ends of barrel tiles along an eave that runs from a to b, seen from below on the right."""
        a, b = Vector(a), Vector(b)
        along = (b - a).normalized()
        back = Vector((-along.y, along.x, 0))
        down = (back * -1 + Vector((0, 0, -pitch))).normalized()
        up = along.cross(down) * -1
        for i in range(int((b - a).length / step)):
            p = a + along * (i + 0.5) * step
            ring = [p + along * math.cos(t) * radius + up * math.sin(t) * radius for t in (0, 0.79, 1.57, 2.36, math.pi)]
            end = [q + down * 0.05 for q in ring]
            start = [q - down * (length - 0.05) for q in ring]
            tone = shade(as_color(color), 0.8 + 0.4 * self.random.random())
            self.mesh(key, end + start, [(j + 1, j, j + 5, j + 6) for j in range(4)] + [(0, 1, 2, 3, 4)], tone)

    # --- output ------------------------------------------------------------
    def bake(self):
        tree_verts, tree_faces = [], []
        for key, bm in self.parts.items():
            # Long faces get extra corners to hold the shade, the joinery does not need them.
            for levels in self.cuts if '@near' not in key and not key.startswith('panes') else ():
                axis, places = levels
                normal = Vector((axis == 'x', axis == 'y', axis == 'z'))
                for place in places:
                    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=normal * place, plane_no=normal)
            bmesh.ops.triangulate(bm, faces=bm.faces[:])
            bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=2e-4)
            bmesh.ops.dissolve_degenerate(bm, edges=bm.edges[:], dist=1e-4)
            bmesh.ops.triangulate(bm, faces=bm.faces[:])
            bm.normal_update()
            bm.verts.index_update()
            base = len(tree_verts)
            tree_verts += [v.co.copy() for v in bm.verts]
            tree_faces += [[base + v.index for v in f.verts] for f in bm.faces]
        if self.ground:
            n, z = len(tree_verts), -0.02
            tree_verts += [Vector(p) for p in ((-200, -200, z), (200, -200, z), (200, 200, z), (-200, 200, z))]
            tree_faces.append([n, n + 1, n + 2, n + 3])
        tree = BVHTree.FromPolygons(tree_verts, tree_faces)
        golden = math.pi * (3 - math.sqrt(5))
        rays = [(math.sqrt((i + 0.5) / 28) * math.cos(i * golden), math.sqrt((i + 0.5) / 28) * math.sin(i * golden),
                 math.sqrt(1 - (i + 0.5) / 28)) for i in range(28)]

        def openness(p, n):
            side = n.cross(UP if abs(n.z) < 0.9 else Vector((1, 0, 0))).normalized()
            other = n.cross(side)
            shut = 0
            for x, y, z in rays:
                d = side * x + other * y + n * z
                hit, facing, _, far = tree.ray_cast(p + n * 0.012, d, self.reach)
                # A ray that leaves through a back face started inside another solid.
                if hit and facing.dot(d) < 0:
                    shut += 1 - (far / self.reach) ** 1.5
            return 1 - self.ao * shut / 28

        out = []
        cos_crease = math.cos(math.radians(self.crease))
        for key in sorted(self.parts):
            bm = self.parts[key]
            finish, _, slot = key.partition(':')
            finish, _, reach = finish.partition('@')
            tone, uvmap = bm.loops.layers.float_color['tone'], bm.loops.layers.uv['map']
            fixed, turned, flat = (bm.faces.layers.int[n] for n in ('fixed', 'turned', 'flat'))
            span, cache, records = SPAN[finish], {}, []
            area = {f: max(1e-7, f.calc_area()) for f in bm.faces}
            for f in bm.faces:
                n = f.normal
                level = UP.cross(n)
                if level.length < 0.05:
                    level, climb = Vector((1, 0, 0)), Vector((0, 1, 0))
                else:
                    level.normalize()
                    climb = n.cross(level)
                if f[turned]:
                    level, climb = climb, -level
                for loop in f.loops:
                    v = loop.vert
                    split = sum((g.normal * area[g] for g in v.link_faces if g.normal.dot(n) >= cos_crease), Vector())
                    split = split.normalized() if split.length > 1e-9 else n
                    spot = (v.index, round(split.x, 2), round(split.y, 2), round(split.z, 2))
                    if spot not in cache:
                        # What is buried shows where the ground falls away, so it takes the shade of the foot.
                        seat = Vector((v.co.x, v.co.y, max(v.co.z, 0))) if self.ground else v.co
                        cache[spot] = 1 if f[flat] or not self.ao else openness(seat, split)
                    uv = loop[uvmap].uv.copy() if f[fixed] else (v.co.dot(level) / span, v.co.dot(climb) / span)
                    records.append((v.co.copy(), split, [min(1, c * cache[spot]) for c in loop[tone][:3]], uv))
            if records:
                out.append((finish, reach, slot, records))
            bm.free()
        self.parts = {}
        return [pack(*entry) for entry in out]


def pack(finish, reach, slot, records):
    extent = max(max(abs(c) for c in co) for co, *_ in records)
    low = [math.floor(min(uv[k] for *_, uv in records)) for k in (0, 1)]
    spread = max(1, max(uv[k] - low[k] for *_, uv in records for k in (0, 1)))
    seen, verts, index = {}, bytearray(), []
    for co, n, color, uv in records:
        row = struct.pack(
            '<hhhbbbBBBHH',
            *(round(c / extent * 32767) for c in (co.x, co.z, -co.y)),
            *(round(c * 127) for c in (n.x, n.z, -n.y)),
            # Square roots keep the dark tones apart in eight bits.
            *(round(math.sqrt(max(0, c)) * 255) for c in color),
            *(round((uv[k] - low[k]) / spread * 65535) for k in (0, 1)))
        if row not in seen:
            seen[row] = len(seen)
            verts += row
        index.append(seen[row])
    assert len(seen) < 65536, f'{finish} has {len(seen)} vertices'
    part = {'finish': finish, 'extent': round(extent, 5), 'uvScale': round(spread, 5),
            'v': base64.b64encode(bytes(verts)).decode(), 'i': base64.b64encode(struct.pack(f'<{len(index)}H', *index)).decode()}
    if reach:
        part['reach'] = reach
    if slot:
        part['slot'] = slot
    return part


# --- openings ---------------------------------------------------------------
def rect(u, z, w, h):
    return [(u - w / 2, z), (u + w / 2, z), (u + w / 2, z + h), (u - w / 2, z + h)]


def arched(u, z, w, h, rise=None, steps=8):
    """An opening whose head is an arc of the given rise. A half circle by default."""
    rise = w / 2 if rise is None else rise
    r = (w * w / 4 + rise * rise) / (2 * rise)
    base = z + h - rise
    half = math.asin(min(1, w / 2 / r))
    arc = [(u + r * math.sin(half - 2 * half * i / steps), base - (r - rise) + r * math.cos(half - 2 * half * i / steps)) for i in range(steps + 1)]
    return [(u - w / 2, z), (u + w / 2, z), *arc]


def hole(u, z, w, h, arch=None, **more):
    return {'u': u, 'z': z, 'w': w, 'h': h, 'outline': arched(u, z, w, h, *([] if arch is True else [arch])) if arch else rect(u, z, w, h), **more}


def band(m, key, outline, width, proud, color, closed=False, origin=(0, 0)):
    """A flat surround that follows an opening. Open at the bottom unless closed."""
    pts = [Vector((u - origin[0], z - origin[1])) for u, z in outline]
    if not closed:
        pts = pts[1:] + pts[:1]  # start at the bottom right corner and end at the bottom left
    n, outer = len(pts), []
    for i, p in enumerate(pts):
        before = pts[i - 1] if closed or i else None
        after = pts[(i + 1) % n] if closed or i < n - 1 else None
        d1 = (p - before).normalized() if before is not None else (after - p).normalized()
        d2 = (after - p).normalized() if after is not None else d1
        n1, n2 = Vector((d1.y, -d1.x)), Vector((d2.y, -d2.x))
        bis = (n1 + n2).normalized()
        outer.append(p + bis * width / max(0.4, bis.dot(n1)))
    count = n if closed else n - 1
    verts = [(p.x, -proud, p.y) for p in pts] + [(p.x, -proud, p.y) for p in outer] + [(p.x, 0, p.y) for p in outer] + [(p.x, 0.02, p.y) for p in pts]
    faces = []
    for i in range(count):
        j = (i + 1) % n
        faces += [(i, n + i, n + j, j), (n + i, 2 * n + i, 2 * n + j, n + j), (3 * n + i, i, j, 3 * n + j)]
    m.mesh(key, verts, faces, color)


def sash(m, o, frame, panes=(2, 3), bar=0.035, edge=0.07, key='paintedWood@near:frame', tile=None):
    """Glazing bars in front of one pane of glass, which shows a room behind it."""
    w, h, z = o['w'], o['h'], -0.05
    tile = m.random.randrange(4) if tile is None else tile
    m.mesh('panes', [(-w / 2, -0.01, 0), (w / 2, -0.01, 0), (w / 2, -0.01, h), (-w / 2, -0.01, h)], [(0, 1, 2, 3)], 0xffffff,
           uvs=[((tile + 0.004) / 4, 0.002), ((tile + 0.996) / 4, 0.002), ((tile + 0.996) / 4, 0.998), ((tile + 0.004) / 4, 0.998)], flat=True)
    for x0, x1, z0, z1 in ((-w / 2, -w / 2 + edge, 0, h), (w / 2 - edge, w / 2, 0, h), (-w / 2, w / 2, 0, edge), (-w / 2, w / 2, h - edge, h)):
        m.box(key, (x0, z, z0), (x1, 0, z1), frame, skip='b')
    cols, rows = panes
    for i in range(1, cols):
        x, half = -w / 2 + w * i / cols, bar * (1.3 if cols == 2 else 0.5)
        m.box(key, (x - half, z + 0.005, edge), (x + half, 0, h - edge), frame, skip='btd')
    for i in range(1, rows):
        y = h * i / rows
        m.box(key, (-w / 2 + edge, z + 0.012, y - bar / 2), (w / 2 - edge, 0, y + bar / 2), frame, skip='blr')


def shutters(m, o, color, open_=1.0, slats=True, key='paintedWood@near:shutter', both=True):
    w, h = o['w'] / 2, o['h']
    for side in ((-1, 1) if both else (1,)):
        x0 = side * o['w'] / 2
        a, b = sorted((x0 + side * 0.02, x0 + side * (0.02 + w)))
        m.box(key, (a, -0.075, 0), (b, -0.035, h), color, skip='b')
        if slats:
            for i in range(3):
                z0 = 0.06 + i * (h - 0.04) / 3
                z1 = z0 + (h - 0.04) / 3 - 0.07
                m.box(key, (a + 0.06, -0.09, z0), (b - 0.06, -0.074, z1), shade(as_color(color), 0.86), skip='b')


def window(u, z, w, h, frame=0xe8e4da, panes=(2, 3), trim=None, sill=None, shutter=None, arch=None, slats=True, trim_key='lime@near:trim',
           trim_width=0.13, both=True, **more):
    """`trim` and `sill` are colours. Shutters stand open against the wall."""
    def front(m, o):
        if trim is not None:
            band(m, trim_key, o['outline'], trim_width, 0.035, trim, closed=sill is None, origin=(o['u'], o['z']))
        if sill is not None:
            m.box(trim_key, (-w / 2 - 0.12, -0.11, -0.09), (w / 2 + 0.12, 0.05, 0.0), sill, skip='b')
        if shutter is not None:
            with m.at(0, -0.03 if trim is None else -0.045, 0):
                shutters(m, o, shutter, slats=slats, both=both)
    return hole(u, z, w, h, arch, build=lambda m, o: sash(m, o, frame, panes), front=front, **more)


def door(u, z, w, h, color=0x5d4a37, trim=None, trim_key='lime@near:trim', trim_width=0.16, arch=None, planks=5, glass=0.0, key='paintedWood:door', **more):
    def build(m, o):
        top = h if not arch else h
        m.fill(key, [[(x - u, -0.02, y - z) for x, y in o['outline']]], color, turned=True)
        for i in range(1, planks):
            x = -w / 2 + w * i / planks
            m.box('paintedWood@near:door', (x - 0.012, -0.032, 0.05), (x + 0.012, -0.02, top - (0.1 if not arch else w * 0.32)), shade(as_color(color), 0.55), skip='b')
        if glass:
            m.box('panes', (-w * 0.32, -0.03, h - glass - 0.15), (w * 0.32, -0.02, h - 0.15), 0xffffff, skip='bltrd')
    def front(m, o):
        if trim is not None:
            band(m, trim_key, o['outline'], trim_width, 0.045, trim, origin=(o['u'], o['z']))
        m.box('stone@near', (-w / 2 - 0.2, -0.45, -0.2), (w / 2 + 0.2, 0.05, 0.0), 0xb9b2a2, skip='bd')
    return hole(u, z, w, h, arch, build=build, front=front, **more)


def chimney(m, x, y, z, height, w=0.7, d=0.55, key='lime:wall', color=0xffffff, cap='tile'):
    m.box(key, (x - w / 2, y - d / 2, z), (x + w / 2, y + d / 2, z + height), color, skip='d')
    m.box(key, (x - w / 2 - 0.06, y - d / 2 - 0.06, z + height - 0.16), (x + w / 2 + 0.06, y + d / 2 + 0.06, z + height), shade(as_color(color), 0.9))
    if cap == 'tile':
        for s in (-1, 1):
            m.beam('barrel@near', (x + s * w * 0.32, y, z + height), (x, y, z + height + 0.3), d + 0.05, 0.05, 0xd8b196, up=Vector((0, 0, 1)))
    elif cap == 'pots':
        for i in range(2):
            m.tube('metal@near', [(x + (i - 0.5) * w * 0.45, y, z + height), (x + (i - 0.5) * w * 0.45, y, z + height + 0.45)], [0.11, 0.09], 0x9a5a3f, sides=8)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
