"""Steil modelling kit — what `bike.py` and `rider.py` build their meshes with.

Grown from the kit in Alpen's `riders.py`: everything is a `Part` (vertices
in the GAME's coordinates, faces, a material role per face), parts are made
by lofting rings, sweeping profiles and turning outlines, and `realise`
welds a list of them into one mesh object. Added here for the bicycle are
the hard-surface makers (`tube`, `pipe`, `lathe`, `box`, `prism`), a crease
angle per part, and a Cycles stage for looking at the result.

THE COORDINATES ARE THE GAME'S, NOT BLENDER'S: +x left, +y up, +z forward,
metres. `B` turns a point into Blender's Z-up space as a mesh is written and
the glTF exporter's +Y-up conversion turns it straight back, so an exported
node carries exactly the numbers in the tables.
"""

import bpy
import bmesh
import math
import os
from mathutils import Matrix, Vector

TAU = math.tau

# role → (hex colour, roughness, metallic). Preview only: the game assigns
# its own looks by role name. Each script adds the roles it uses.
LOOKS = {
    'previewFloor': ('#6f6657', 0.9, 0.0),
}


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(h):
    h = h.lstrip('#')
    return tuple(srgb_to_linear(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4)) + (1.0,)


def material(role):
    mat = bpy.data.materials.get(role)
    if mat:
        return mat
    mat = bpy.data.materials.new(role)
    if hasattr(mat, 'use_nodes'):
        mat.use_nodes = True
    colour, rough, metal = LOOKS.get(role, ('#ff00ff', 0.6, 0.0))
    rgba = hex_rgba(colour)
    mat.diffuse_color = rgba
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    if bsdf:
        bsdf.inputs['Base Color'].default_value = rgba
        bsdf.inputs['Roughness'].default_value = rough
        bsdf.inputs['Metallic'].default_value = metal
    return mat


def B(p):
    """Game (x left, y up, z forward) → Blender (z up)."""
    return (p[0], -p[2], p[1])


# A game-space matrix as Blender sees it.
C_GAME = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))


def to_blender(m):
    return C_GAME @ m @ C_GAME.inverted()


def T(x, y, z):
    return Matrix.Translation((x, y, z))


def Rx(a):
    return Matrix.Rotation(a, 4, 'X')


def Ry(a):
    return Matrix.Rotation(a, 4, 'Y')


def Rz(a):
    return Matrix.Rotation(a, 4, 'Z')


def basis(origin, x, y):
    """A frame at `origin` with +X along x and +Y as near y as that allows."""
    x = Vector(x).normalized()
    y = Vector(y)
    y = (y - x * y.dot(x)).normalized()
    z = x.cross(y)
    return Matrix(((x.x, y.x, z.x, origin[0]), (x.y, y.y, z.y, origin[1]),
                   (x.z, y.z, z.z, origin[2]), (0, 0, 0, 1)))


# ---------------------------------------------------------------------------
# Parts
# ---------------------------------------------------------------------------

class Part:
    """`sub` is the number of Catmull-Clark levels; `sharp` the crease angle
    in degrees above which an edge is drawn hard (None takes `realise`'s);
    `trim` keeps the part out of the budget collapse; `wound` says the faces
    already face outwards, for an open sheet whose outside cannot be
    worked out from its shape."""

    def __init__(self, verts, faces, mats, sub=0, sharp=None, trim=False, wound=False):
        self.verts = [tuple(v) for v in verts]
        self.faces = faces
        self.mats = mats if isinstance(mats, list) else [mats] * len(faces)
        self.sub = sub
        self.sharp = sharp
        self.trim = trim
        self.wound = wound

    def apply(self, m):
        self.verts = [tuple(m @ Vector(v)) for v in self.verts]
        if m.to_3x3().determinant() < 0:
            self.faces = [tuple(reversed(f)) for f in self.faces]
        return self

    def xf(self, pos=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
        """T · Rx · Ry · Rz · S, the order three's default Euler composes in."""
        return self.apply(Matrix.Translation(pos) @ Rx(rot[0]) @ Ry(rot[1]) @ Rz(rot[2])
                          @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1)))

    def mirror_x(self):
        return self.apply(Matrix.Diagonal((-1, 1, 1, 1)))

    def copy(self):
        return Part(list(self.verts), list(self.faces), list(self.mats), self.sub, self.sharp,
                    self.trim, self.wound)


def both(part):
    """A part and its mirror image across the bike's centre plane."""
    return [part, part.copy().mirror_x()]


def merge(parts):
    """Several like parts as one, so a tyre's hundred tread blocks are
    smoothed and welded in one go."""
    verts, faces, mats = [], [], []
    for p in parts:
        base = len(verts)
        verts += p.verts
        faces += [tuple(base + i for i in f) for f in p.faces]
        mats += p.mats
    return Part(verts, faces, mats, parts[0].sub, parts[0].sharp, parts[0].trim)


def spline(points, steps=4):
    """A Catmull-Rom curve through `points`, `steps` spans between each
    pair — a cable's lazy loop from four or five pins."""
    pts = [Vector(p) for p in points]
    ext = [pts[0] * 2 - pts[1]] + pts + [pts[-1] * 2 - pts[-2]]
    out = []
    for i in range(1, len(ext) - 2):
        p0, p1, p2, p3 = ext[i - 1], ext[i], ext[i + 1], ext[i + 2]
        for k in range(steps):
            t = k / steps
            out.append(tuple(0.5 * ((2 * p1) + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t
                                    + (3 * p1 - p0 - 3 * p2 + p3) * t ** 3)))
    out.append(tuple(pts[-1]))
    return out


def _wrap(a):
    return math.atan2(math.sin(a), math.cos(a))


def ring(st, n):
    """One closed section of a loft, at height st['y'].

    rx/rz are the half-extents along X and Z; `rnd` is the superellipse
    exponent (1 an ellipse, lower creeping towards a rounded rectangle);
    x/z offset the centre; sx/sz tilt the ring's plane; `wob` is a list of
    radial ripples (amp, k, phase[, centre angle, half-width]) that become
    cloth folds once the cage is smoothed — with k = 0 and phase π/2 a
    windowed ripple is a plain dent or bulge. Angle a runs from +X towards
    +Z."""
    rx = st['rx']
    rz = st.get('rz', rx)
    rnd = st.get('rnd', 1.0)
    a0 = st.get('a0', 0.0)
    pts = []
    for i in range(n):
        a = a0 + i / n * TAU
        c, s = math.cos(a), math.sin(a)
        px = rx * math.copysign(abs(c) ** rnd, c)
        pz = rz * math.copysign(abs(s) ** rnd, s)
        f = 1.0
        for w in st.get('wob', ()):
            win = 1.0
            if len(w) > 3:
                d = abs(_wrap(a - w[3])) / w[4]
                win = 0.0 if d >= 1 else math.cos(d * math.pi / 2) ** 2
            f += w[0] * math.sin(w[1] * a + w[2]) * win
        px *= f
        pz *= f
        y = st['y'] + st.get('sx', 0.0) * px + st.get('sz', 0.0) * pz
        pts.append((st.get('x', 0.0) + px, y, st.get('z', 0.0) + pz))
    return pts


def domed(stations, dome, steps=2):
    """Grow quarter-round shoulders past either end of a station list, so a
    limb ends in a ball instead of a lid."""
    if not dome:
        return stations

    def grow(end, nxt, h):
        if not h:
            return []
        sign = 1 if end['y'] >= nxt['y'] else -1
        out = []
        for k in range(1, steps + 1):
            a = k / (steps + 1) * math.pi / 2
            s = dict(end)
            s['y'] = end['y'] + sign * h * math.sin(a)
            s['rx'] = end['rx'] * math.cos(a)
            s['rz'] = end.get('rz', end['rx']) * math.cos(a)
            s.pop('wob', None)
            out.append(s)
        return out

    head = list(reversed(grow(stations[0], stations[1], dome[0])))
    tail = grow(stations[-1], stations[-2], dome[1])
    return head + list(stations) + tail


def loft(stations, mat, n=12, dome=None, caps=(True, True), sub=1, sharp=None):
    """Stack rings into a closed solid. `mat` is a role or a function
    (y, angle, station index) → role, evaluated per face of the cage."""
    sts = domed(stations, dome)
    rings = [ring(s, n) for s in sts]
    verts = [p for r in rings for p in r]
    faces, mats = [], []
    pick = mat if callable(mat) else (lambda y, a, i: mat)
    for i in range(len(rings) - 1):
        for j in range(n):
            jn = (j + 1) % n
            faces.append((i * n + j, i * n + jn, (i + 1) * n + jn, (i + 1) * n + j))
            y = 0.5 * (sts[i]['y'] + sts[i + 1]['y'])
            ang = (j + 0.5) / n * TAU + sts[i].get('a0', 0.0)
            mats.append(pick(y, ang, i))
    if caps[0]:
        faces.append(tuple(reversed(range(n))))
        mats.append(pick(sts[0]['y'], 0.0, 0))
    if caps[1]:
        last = len(rings) - 1
        faces.append(tuple(last * n + j for j in range(n)))
        mats.append(pick(sts[-1]['y'], 0.0, last))
    return Part(verts, faces, mats, sub, sharp)


def sweep(path, profile, mat, up=(0, 1, 0), scale=None, caps=True, sub=1, closed=False,
          sharp=None):
    """A profile carried along a polyline: straps, ridges, piping, fingers.

    `profile` is a closed list of (w, h): w across the path, h along the
    `up` hint (a vector, or a function of the point and t returning one).
    `scale` is an optional function of t ∈ [0, 1] → (sw, sh)."""
    pts = [Vector(p) for p in path]
    count = len(pts)
    rings = []
    for i, p in enumerate(pts):
        t = i / (count - 1) if count > 1 else 0
        if closed:
            tan = pts[(i + 1) % count] - pts[i - 1]
        else:
            tan = pts[min(i + 1, count - 1)] - pts[max(i - 1, 0)]
        tan.normalize()
        u = Vector(up(p, t) if callable(up) else up)
        u = (u - tan * u.dot(tan))
        if u.length < 1e-6:
            u = Vector((0, 1, 0)) if abs(tan.y) < 0.9 else Vector((1, 0, 0))
            u = (u - tan * u.dot(tan))
        u.normalize()
        side = tan.cross(u).normalized()
        sw, sh = scale(t) if scale else (1.0, 1.0)
        rings.append([tuple(p + side * (w * sw) + u * (h * sh)) for (w, h) in profile])
    verts = [q for r in rings for q in r]
    m = len(profile)
    faces = []
    span = count if closed else count - 1
    for i in range(span):
        i2 = (i + 1) % count
        for j in range(m):
            jn = (j + 1) % m
            faces.append((i * m + j, i * m + jn, i2 * m + jn, i2 * m + j))
    if caps and not closed:
        faces.append(tuple(reversed(range(m))))
        faces.append(tuple((count - 1) * m + j for j in range(m)))
    return Part(verts, faces, mat, sub, sharp)


def rrect(w, h, r=0.35, n=12):
    """A rounded-rectangle profile, half-extents w × h."""
    return [(p[0], p[2]) for p in ring({'y': 0, 'rx': w, 'rz': h, 'rnd': r}, n)]


def ellipse_pts(cx, cz, rx, rz, y, a0, a1, steps, rnd=1.0, out=0.0, ydrop=None):
    """Points along an elliptical arc in a horizontal plane — a goggle band
    round a helmet. `out` pushes the path off the surface along the
    ellipse's own normal."""
    pts = []
    for i in range(steps + 1):
        a = a0 + (a1 - a0) * i / steps
        c, s = math.cos(a), math.sin(a)
        px = rx * math.copysign(abs(c) ** rnd, c)
        pz = rz * math.copysign(abs(s) ** rnd, s)
        nx, nz = c / max(rx, 1e-6), s / max(rz, 1e-6)
        nl = math.hypot(nx, nz) or 1
        yy = y + (ydrop(a) if ydrop else 0.0)
        pts.append((cx + px + out * nx / nl, yy, cz + pz + out * nz / nl))
    return pts


def station_at(stations, y):
    """Interpolate a loft's table at height y — for laying trim on it."""
    for i in range(1, len(stations)):
        s0, s1 = stations[i - 1], stations[i]
        if (s0['y'] - y) * (s1['y'] - y) <= 0 and s0['y'] != s1['y']:
            t = (y - s0['y']) / (s1['y'] - s0['y'])
            out = {'y': y}
            for k in ('rx', 'rz', 'x', 'z', 'rnd'):
                v0 = s0.get(k, s0['rx'] if k == 'rz' else (1.0 if k == 'rnd' else 0.0))
                v1 = s1.get(k, s1['rx'] if k == 'rz' else (1.0 if k == 'rnd' else 0.0))
                out[k] = v0 + (v1 - v0) * t
            return out
    return dict(stations[-1] if y > stations[-1]['y'] else stations[0])


def surface_arc(stations, y, a0=0.0, a1=TAU, steps=24, out=0.0):
    """A path lying on a loft at height y, between two angles."""
    s = station_at(stations, y)
    return ellipse_pts(s.get('x', 0.0), s.get('z', 0.0), s['rx'], s.get('rz', s['rx']), y,
                       a0, a1, steps, s.get('rnd', 1.0), out)


# ---------------------------------------------------------------------------
# Hard surfaces. None of these is subdivided: a tube is drawn with as many
# sides as it is given and shaded round, so a triangle budget is spent by
# choosing `n`.
# ---------------------------------------------------------------------------

def _circle(centre, u, w, ru, rw, n, a0=0.0):
    return [tuple(centre + u * (ru * math.cos(a0 + k / n * TAU)) + w * (rw * math.sin(a0 + k / n * TAU)))
            for k in range(n)]


def _skin(rings, mat, caps, closed=False, sharp=65):
    n = len(rings[0])
    verts = [p for r in rings for p in r]
    faces = []
    count = len(rings)
    for i in range(count if closed else count - 1):
        i2 = (i + 1) % count
        for j in range(n):
            jn = (j + 1) % n
            faces.append((i * n + j, i * n + jn, i2 * n + jn, i2 * n + j))
    if not closed:
        if caps[0]:
            faces.append(tuple(reversed(range(n))))
        if caps[1]:
            faces.append(tuple((count - 1) * n + j for j in range(n)))
    return Part(verts, faces, mat, 0, sharp)


def _perp(t, hint=None):
    """A unit vector across t, as near `hint` (default the x axis, so an
    oval tube's first radius lies across the bike) as t allows."""
    for ref in (hint, (1, 0, 0), (0, 1, 0)):
        if ref is None:
            continue
        u = Vector(ref) - t * Vector(ref).dot(t)
        if u.length > 1e-4:
            return u.normalized()
    return Vector((0, 0, 1))


def pipe(path, r, mat, n=8, caps=(True, True), closed=False, up=None, oval=1.0, sharp=65):
    """A round (or oval) tube along a polyline. `r` is one radius or one per
    point; `oval` scales the radius across `up`'s perpendicular, so a fork
    blade can be deeper than it is wide."""
    pts = [Vector(p) for p in path]
    count = len(pts)
    radii = r if isinstance(r, (list, tuple)) else [r] * count
    rings = []
    u = None
    for i, p in enumerate(pts):
        if closed:
            t = pts[(i + 1) % count] - pts[i - 1]
        else:
            t = pts[min(i + 1, count - 1)] - pts[max(i - 1, 0)]
        t.normalize()
        # Carried from ring to ring, so the tube does not twist at a bend.
        u = _perp(t, up if u is None or up is not None else u)
        w = t.cross(u)
        # A mitre: the ring at a bend is stretched along the bisector so the
        # tube keeps its bore round the corner.
        k = 1.0
        if 0 < i < count - 1 or closed:
            a = (pts[i] - pts[i - 1]).normalized()
            b = (pts[(i + 1) % count] - pts[i]).normalized()
            k = 1.0 / max(0.5, math.sqrt(max(0.0, (1 + a.dot(b)) / 2)))
            bis = b - a
            if bis.length > 1e-6:
                bis.normalize()
                ring_pts = []
                for q in _circle(p, u, w, radii[i], radii[i] * oval, n):
                    d = Vector(q) - p
                    ring_pts.append(tuple(p + d + bis * (d.dot(bis) * (k - 1))))
                rings.append(ring_pts)
                continue
        rings.append(_circle(p, u, w, radii[i], radii[i] * oval, n))
    return _skin(rings, mat, caps, closed, sharp)


def tube(a, b, ra, mat, rb=None, n=8, caps=(True, True), oval=1.0, sharp=65):
    return pipe([a, b], [ra, ra if rb is None else rb], mat, n=n, caps=caps, oval=oval, sharp=sharp)


def lathe(profile, mat, n=12, axis='x', caps=(True, True), sharp=50, a0=0.0):
    """Turn a list of (t, r) about an axis through the origin."""
    ax = {'x': Vector((1, 0, 0)), 'y': Vector((0, 1, 0)), 'z': Vector((0, 0, 1))}[axis]
    u = _perp(ax, (0, 1, 0) if axis != 'y' else (0, 0, 1))
    w = ax.cross(u)
    rings = [_circle(ax * t, u, w, r, r, n, a0) for t, r in profile]
    return _skin(rings, mat, caps, False, sharp)


def box(size, mat, pos=(0, 0, 0), rot=(0, 0, 0), taper=1.0, sharp=30):
    """`taper` narrows the +y face in x and z — a tread block, a bolt head."""
    hx, hy, hz = size[0] / 2, size[1] / 2, size[2] / 2
    tx, tz = hx * taper, hz * taper
    verts = [(-hx, -hy, -hz), (hx, -hy, -hz), (hx, -hy, hz), (-hx, -hy, hz),
             (-tx, hy, -tz), (tx, hy, -tz), (tx, hy, tz), (-tx, hy, tz)]
    faces = [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]
    return Part(verts, faces, mat, 0, sharp).xf(pos, rot)


def prism(outline, x0, x1, mat, sharp=30):
    """A plate: a polygon of (y, z) points pulled along x from x0 to x1."""
    n = len(outline)
    verts = [(x0, y, z) for y, z in outline] + [(x1, y, z) for y, z in outline]
    faces = [tuple(range(n)), tuple(reversed(range(n, 2 * n)))]
    faces += [(j, n + j, n + (j + 1) % n, (j + 1) % n) for j in range(n)]
    return Part(verts, faces, mat, 0, sharp)


# ---------------------------------------------------------------------------
# Realising parts in Blender
# ---------------------------------------------------------------------------

def collection(name):
    col = bpy.data.collections.get(name)
    if not col:
        col = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(col)
    return col


def clear_collection(col):
    for ob in list(col.objects):
        me = ob.data
        bpy.data.objects.remove(ob)
        if isinstance(me, bpy.types.Mesh) and me.users == 0:
            bpy.data.meshes.remove(me)


def _evaluate(ob):
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    return bpy.data.meshes.new_from_object(ob.evaluated_get(dg))


def _tris(me):
    return sum(len(p.vertices) - 2 for p in me.polygons)


def tris(ob):
    return _tris(ob.data)


def realise(name, parts, col, budget=None, sharp=50):
    """Smooth every part, weld the lot into one mesh object named `name`
    with one material slot per role used.

    Past `budget` triangles every subdivided part is collapsed by the same
    share — not the welded whole, where a decimator spends its cuts on the
    large, gently curved surfaces and leaves every buckle untouched. Hard
    parts and anything marked `trim` are left alone: they were built with
    the triangles they need."""
    scratch = collection('_scratch')
    made = []
    for part in parts:
        roles = sorted(set(part.mats))
        me = bpy.data.meshes.new('_part')
        me.from_pydata([B(v) for v in part.verts], [], part.faces)
        for r in roles:
            me.materials.append(material(r))
        for poly, r in zip(me.polygons, part.mats):
            poly.material_index = roles.index(r)
        if not part.wound:
            bm = bmesh.new()
            bm.from_mesh(me)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(me)
            bm.free()
        ob = bpy.data.objects.new('_part', me)
        scratch.objects.link(ob)
        if part.sub:
            mod = ob.modifiers.new('sub', 'SUBSURF')
            mod.levels = part.sub
            mod.render_levels = part.sub
            mod.quality = 3
            ev = _evaluate(ob)
            ob.modifiers.remove(mod)
            ob.data = ev
            bpy.data.meshes.remove(me)
        made.append((ob, roles, _tris(ob.data), part))

    def soft(part, n):
        return part.sub and not part.trim and n > 64

    total = sum(n for _, _, n, _ in made)
    ratio = 1.0
    if budget and total > budget:
        fixed = sum(n for _, _, n, p in made if not soft(p, n))
        ratio = max(0.04, (budget - fixed) / max(total - fixed, 1))

    whole = bmesh.new()
    slots = []
    for ob, roles, n, part in made:
        src = ob.data
        angle = part.sharp if part.sharp is not None else sharp
        ev = None
        if ratio < 1 and soft(part, n):
            mod = ob.modifiers.new('budget', 'DECIMATE')
            mod.decimate_type = 'COLLAPSE'
            mod.ratio = ratio
            mod.use_collapse_triangulate = True
            ev = _evaluate(ob)
            src = ev
            # A collapsed surface has wider angles between its faces than
            # the smoothed cage it came from, so the crease test loosens as
            # the cut deepens or a sleeve goes to facets.
            angle = max(angle, 50 + 40 * (1 - ratio))
        first = len(whole.faces)
        whole.from_mesh(src)
        whole.faces.ensure_lookup_table()
        limit = math.radians(angle)
        fresh = whole.faces[first:]
        edges = {e for f in fresh for e in f.edges}
        for e in edges:
            e.smooth = len(e.link_faces) != 2 or e.calc_face_angle(0.0) < limit
        for f in fresh:
            f.smooth = True
            role = roles[f.material_index]
            if role not in slots:
                slots.append(role)
            f.material_index = slots.index(role)
        me = ob.data
        bpy.data.objects.remove(ob)
        bpy.data.meshes.remove(me)
        if ev:
            bpy.data.meshes.remove(ev)

    me = bpy.data.meshes.new(name)
    whole.to_mesh(me)
    whole.free()
    for r in slots:
        me.materials.append(material(r))
    old = bpy.data.objects.get(name)
    if old:
        bpy.data.objects.remove(old)
    ob = bpy.data.objects.new(name, me)
    col.objects.link(ob)
    # The originals are only ever shown through `show`, moved into place.
    ob.hide_render = True
    return ob


def export(col, path):
    """Write a collection's objects as one GLB: role-named materials,
    positions and normals, extras, every node at its own origin."""
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    # The layer still lists the scratch objects `realise` has deleted.
    bpy.context.view_layer.update()
    for ob in bpy.context.scene.objects:
        ob.select_set(False)
    for ob in col.objects:
        ob.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True,
        export_apply=True, export_yup=True, export_normals=True,
        export_texcoords=False, export_materials='EXPORT',
        export_animations=False, export_skins=False, export_morph=False,
        export_extras=True, export_cameras=False, export_lights=False,
    )
    for ob in col.objects:
        ob.select_set(False)
    return os.path.getsize(path)


# ---------------------------------------------------------------------------
# Looking at it. Cycles on the CPU: EEVEE needs a GPU a headless build
# cannot reach.
# ---------------------------------------------------------------------------

def show(ob, m=None, mirror=False):
    """Stand a linked copy of `ob` in the preview at game-space matrix m.
    `mirror` shows the right-hand twin the game makes at load: x negated in
    the node's own space and the winding turned back."""
    col = collection('_preview')
    me = ob.data
    if mirror:
        me = me.copy()
        for v in me.vertices:
            v.co.x = -v.co.x
        me.flip_normals()
    dup = bpy.data.objects.new(ob.name + '.pv', me)
    col.objects.link(dup)
    dup.matrix_basis = to_blender(m if m is not None else Matrix.Identity(4))
    return dup


def clear_preview():
    clear_collection(collection('_preview'))


def stage(floor_y=0.0, sun=(38.0, 231.0)):
    """A dirt floor at height floor_y and the game's fixed sun: `sun` is
    (elevation, azimuth from north, clockwise) with +z south."""
    scene = bpy.context.scene
    col = collection('_stage')
    clear_collection(col)
    me = bpy.data.meshes.new('floor')
    s = 40
    me.from_pydata([B(p) for p in ((-s, floor_y, -s), (s, floor_y, -s), (s, floor_y, s), (-s, floor_y, s))],
                   [], [(0, 3, 2, 1)])
    me.materials.append(material('previewFloor'))
    col.objects.link(bpy.data.objects.new('floor', me))

    el, az = math.radians(sun[0]), math.radians(sun[1])
    # ground → sun in game space (+x east, +z south)
    to_sun = Vector((math.sin(az) * math.cos(el), math.sin(el), -math.cos(az) * math.cos(el)))
    ld = bpy.data.lights.new('sun', 'SUN')
    ld.energy = 4.0
    ld.angle = math.radians(1.5)
    lo = bpy.data.objects.new('sun', ld)
    col.objects.link(lo)
    lo.rotation_euler = Vector(B(to_sun)).to_track_quat('Z', 'Y').to_euler()

    world = scene.world or bpy.data.worlds.new('World')
    scene.world = world
    if hasattr(world, 'use_nodes'):
        world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    bg.inputs[0].default_value = (0.50, 0.63, 0.86, 1.0)
    bg.inputs[1].default_value = 1.1

    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 4
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGB'
    try:
        scene.view_settings.view_transform = 'AgX'
        scene.view_settings.look = 'AgX - Medium High Contrast'
    except Exception:
        pass


def render(path, eye, target, lens=50, res=(1100, 800), samples=32):
    """One picture from game-space `eye` towards `target`."""
    scene = bpy.context.scene
    col = collection('_stage')
    cd = bpy.data.cameras.get('preview') or bpy.data.cameras.new('preview')
    cd.lens = lens
    cd.clip_start = 0.05
    cam = bpy.data.objects.get('preview') or bpy.data.objects.new('preview', cd)
    if cam.name not in col.objects:
        col.objects.link(cam)
    cam.location = B(eye)
    d = Vector(B(target)) - Vector(B(eye))
    cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    scene.cycles.samples = samples
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    return path
