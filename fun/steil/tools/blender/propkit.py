"""The carpenter's kit `props.py` builds with: boxes, squared members, tubes,
flat polygons, lettering — and the bake that turns a heap of them into one
game-ready mesh. Nothing here knows what a chalet or a fence is.

It follows Alpen's `hut.py`, which is where the method comes from: a thing
that is made of boards, beams and stones is modelled as boards, beams and
stones, each a `Piece` built in whatever frame suits it and carried into
place by a matrix. Everything is written in the game's coordinates (+Y up,
+Z forward, metres) and turned into Blender's only as the mesh is realised.

Every face carries a material named by its ROLE (the game owns the looks)
and a UV the game's tiling photographs are sampled with. The UVs here are the
exported TEXCOORD_0, **in metres**: one unit is one metre of surface, so the
game divides by the size of the ground its photograph covers.

  * wood (`grain`): u across the grain, v along it — the plank photograph's
    boards run up the picture. Every piece gets its own random offset, so no
    two members show the same knots.
  * stone and plaster (`metres`): planar by the face's dominant axis, v up;
    a field stone's faces each in their own plane (`facing`).
  * roofs: u along the eave, v up the slope (the shingle photograph's ridge
    side is its top edge; three's default image flip makes v = 0 the bottom).

Two things are baked per vertex, as float attributes the exporter writes
because their names start with an underscore:

  * `_AO`   sky occlusion, 0.4 (buried in a corner) .. 1 (open), by casting
            rays through the finished object and against the ground it stands
            on;
  * `_TONE` the piece's own brightness, about 0.86 .. 1.10: no two boards on
            a wall weather to the same grey.
"""

import math
import random
from itertools import product

import bmesh
import bpy
from mathutils import Matrix, Vector, geometry
from mathutils.bvhtree import BVHTree

TAU = math.tau
rnd = random.Random(2050)


def B(p):
    """Game space (+Y up, +Z forward) to Blender's (+Z up); the exporter's
    `export_yup` turns it back."""
    return (p[0], -p[2], p[1])


# ---------------------------------------------------------------------------
# Texture coordinates: f(p, n) -> (u, v), asked in the piece's own frame
# ---------------------------------------------------------------------------

def dom(n):
    a = (abs(n.x), abs(n.y), abs(n.z))
    return a.index(max(a))


def grain(axis=0, ou=None, ov=None):
    """Wood whose grain runs along `axis` of the piece's own frame."""
    ou = rnd.uniform(0, 4) if ou is None else ou
    ov = rnd.uniform(0, 4) if ov is None else ov

    def f(p, n):
        a = dom(n)
        if a == axis:
            b, c = [i for i in range(3) if i != axis]
            return (p[b] + ou, p[c] + ov)
        return (p[3 - a - axis] + ou, p[axis] + ov)
    return f


def metres(p, n):
    a = dom(n)
    if a == 1:
        return (p.x, p.z)
    if a == 0:
        return (p.z, p.y)
    return (p.x, p.y)


def facing(p, n):
    """Stone on a face that lies along no axis — a field stone's — in the
    face's own plane: `metres` would stretch it by the face's tilt."""
    a = Vector((0, 1, 0)).cross(n)
    if a.length < 1e-3:
        a = Vector((1, 0, 0))
    a.normalize()
    return (p.dot(a), p.dot(n.cross(a)))


def plain(p, n):
    return (0.0, 0.0)


# ---------------------------------------------------------------------------
# Pieces
# ---------------------------------------------------------------------------

def newell(pts):
    n = Vector((0.0, 0.0, 0.0))
    for i, a in enumerate(pts):
        b = pts[(i + 1) % len(pts)]
        n.x += (a.y - b.y) * (a.z + b.z)
        n.y += (a.z - b.z) * (a.x + b.x)
        n.z += (a.x - b.x) * (a.y + b.y)
    return n.normalized() if n.length > 1e-12 else Vector((0, 1, 0))


BOX_FACES = {
    'x-': [(0, 0, 0), (0, 0, 1), (0, 1, 1), (0, 1, 0)],
    'x+': [(1, 0, 0), (1, 1, 0), (1, 1, 1), (1, 0, 1)],
    'y-': [(0, 0, 0), (1, 0, 0), (1, 0, 1), (0, 0, 1)],
    'y+': [(0, 1, 0), (0, 1, 1), (1, 1, 1), (1, 1, 0)],
    'z-': [(0, 0, 0), (0, 1, 0), (1, 1, 0), (1, 0, 0)],
    'z+': [(0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)],
}


class Piece:
    """Vertices, faces, a role and a UV per face corner, a tone, and the
    angle over which its edges are creased (a round post is smooth round its
    girth and still sharp at its cap). `cast` is cleared on trim — a sill, a
    shutter, a flower — which takes the baked shade but throws none: a wall
    has too few vertices to carry the shadow of something that small, and
    would smear it over a metre."""

    def __init__(self, tone=1.0, crease=35.0):
        self.v, self.f, self.uv, self.r = [], [], [], []
        self.tone = tone
        self.crease = crease
        self.cast = True

    def vert(self, p):
        self.v.append(Vector(p))
        return len(self.v) - 1

    def face(self, idx, role, tex, out=None):
        pts = [self.v[i] for i in idx]
        n = newell(pts)
        if out is not None and n.dot(Vector(out)) < 0:
            idx = list(reversed(idx))
            pts = list(reversed(pts))
            n = -n
        self.f.append(tuple(idx))
        self.r.append(role)
        self.uv.append([tuple(tex(p, n)) for p in pts])

    def poly(self, pts, role, tex, out=None):
        self.face([self.vert(p) for p in pts], role, tex, out)

    def box(self, lo, hi, role, tex, skip=(), roles=None):
        idx = {}
        for bits in product((0, 1), repeat=3):
            idx[bits] = self.vert([hi[i] if bits[i] else lo[i] for i in range(3)])
        for name, corners in BOX_FACES.items():
            if name in skip:
                continue
            self.face([idx[c] for c in corners], (roles or {}).get(name, role), tex)
        return idx

    def slab(self, outline, z0, z1, role, tex, holes=(), rim=True, back=True):
        """A board sawn to `outline` in the x–y plane, its faces at z0 and z1."""
        loops = [[Vector((x, y, 0)) for (x, y) in loop] for loop in [outline, *holes]]
        flat = [p for loop in loops for p in loop]
        cut = geometry.tessellate_polygon(loops)
        front = [self.vert((p.x, p.y, z1)) for p in flat]
        rear = [self.vert((p.x, p.y, z0)) for p in flat]
        for t in cut:
            self.face([front[i] for i in t], role, tex, out=(0, 0, 1))
            if back:
                self.face([rear[i] for i in t], role, tex, out=(0, 0, -1))
        k = 0
        for li, loop in enumerate(loops):
            n = len(loop)
            ctr = sum(loop, Vector()) / n
            for i in range(n if (rim or li) else 0):
                a, b = k + i, k + (i + 1) % n
                mid = (flat[a] + flat[b]) / 2
                # Outward for the rim, into the hole for a hole's wall.
                o = (mid - ctr) if li == 0 else (ctr - mid)
                self.face([rear[a], rear[b], front[b], front[a]], role, tex, out=(o.x, o.y, 0))
            k += n

    def xf(self, m):
        self.v = [m @ p for p in self.v]
        if m.to_3x3().determinant() < 0:
            self.f = [tuple(reversed(f)) for f in self.f]
            self.uv = [list(reversed(u)) for u in self.uv]
        return self


PIECES = []


def put(pc, m=None):
    if m is not None:
        pc.xf(m)
    PIECES.append(pc)
    return pc


def tone():
    return rnd.uniform(0.86, 1.10)


def frame(origin, xdir, ydir=(0, 1, 0)):
    """A frame at `origin` whose +x runs along `xdir`, +y as near `ydir` as
    it can be, +z = x × y."""
    x = Vector(xdir).normalized()
    y = Vector(ydir)
    if abs(x.dot(y.normalized())) > 0.999:
        y = Vector((0, 0, 1))
    y = (y - x * y.dot(x)).normalized()
    z = x.cross(y)
    return Matrix(((x.x, y.x, z.x, origin[0]), (x.y, y.y, z.y, origin[1]),
                   (x.z, y.z, z.z, origin[2]), (0, 0, 0, 1)))


def box(lo, hi, role, axis=None, skip=(), tex=None, t=None):
    """An axis-aligned timber (or stone, with `tex=metres`) from corner to
    corner, its grain along its longest side unless `axis` says otherwise."""
    lo, hi = [min(a, b) for a, b in zip(lo, hi)], [max(a, b) for a, b in zip(lo, hi)]
    if axis is None:
        d = [hi[i] - lo[i] for i in range(3)]
        axis = d.index(max(d))
    pc = Piece(tone() if t is None else t)
    pc.box(lo, hi, role, tex or grain(axis), skip=skip)
    return put(pc)


def member(p0, p1, w, h, role, up=(0, 1, 0), skip=('x-', 'x+'), t=None, tex=None):
    """A squared timber from p0 to p1, `w` across and `h` in the `up`
    direction, drawn without its end grain unless `skip` is emptied."""
    p0, p1 = Vector(p0), Vector(p1)
    pc = Piece(tone() if t is None else t)
    pc.box((0, -h / 2, -w / 2), ((p1 - p0).length, h / 2, w / 2), role, tex or grain(0), skip=skip)
    return put(pc, frame(p0, p1 - p0, up))


def tube(p0, p1, r, role, n=6, r1=None, caps=(False, True), t=None, tex=None):
    """A round bar from p0 to p1: an n-gon prism, smooth round its girth.
    `r1` tapers it; `caps` closes its start and its end."""
    p0, p1 = Vector(p0), Vector(p1)
    L = (p1 - p0).length
    r1 = r if r1 is None else r1
    pc = Piece(tone() if t is None else t, crease=70.0)
    ou, ov = rnd.uniform(0, 4), rnd.uniform(0, 4)

    def wrap(p, nrm):
        return (math.atan2(p.z, p.y) * r + ou, p.x + ov)
    tex = tex or wrap
    rings = []
    for x, rr in ((0.0, r), (L, r1)):
        rings.append([pc.vert((x, rr * math.cos(TAU * i / n), rr * math.sin(TAU * i / n))) for i in range(n)])
    for i in range(n):
        j = (i + 1) % n
        q = [rings[0][i], rings[0][j], rings[1][j], rings[1][i]]
        c = sum((pc.v[k] for k in q), Vector()) / 4
        pc.face(q, role, tex, out=(0, c.y, c.z))
    if caps[0]:
        pc.face(rings[0], role, tex, out=(-1, 0, 0))
    if caps[1]:
        pc.face(rings[1], role, tex, out=(1, 0, 0))
    return put(pc, frame(p0, p1 - p0))


def stone(c, size, role='stone', squash=0.72, jitter=0.14, t=None):
    """A field stone: a block whose top is smaller than its bed, every corner
    knocked a little out of true, its edges soft."""
    sx, sy, sz = (s / 2 for s in size)
    pc = Piece(rnd.uniform(0.8, 1.1) if t is None else t, crease=58.0)
    ids = {}
    for bx, by, bz in product((0, 1), repeat=3):
        k = squash if by else 1.0
        p = Vector(((bx * 2 - 1) * sx * k, (by * 2 - 1) * sy, (bz * 2 - 1) * sz * k))
        p += Vector([rnd.uniform(-jitter, jitter) * s for s in (sx, sy * 0.6, sz)])
        ids[(bx, by, bz)] = pc.vert(p + Vector(c))
    for corners in BOX_FACES.values():
        q = [ids[k] for k in corners]
        ctr = sum((pc.v[k] for k in q), Vector()) / 4
        pc.face(q, role, facing, out=ctr - Vector(c))
    return put(pc)


def pebble(size, role='stone', n=5, t=None):
    """A field stone lying on the origin: an uneven ring for its bed, a
    smaller one for its shoulder, a crown. Smooth all over."""
    sx, sy, sz = size[0] / 2, size[1], size[2] / 2
    pc = Piece(rnd.uniform(0.8, 1.12) if t is None else t, crease=80.0)
    turn = rnd.uniform(0, TAU)
    rings = []
    for y, k in ((0.0, 1.0), (sy * 0.62, 0.74)):
        rings.append([pc.vert((sx * k * rnd.uniform(0.78, 1.12) * math.cos(turn + TAU * i / n), y * rnd.uniform(0.8, 1.15),
                               sz * k * rnd.uniform(0.78, 1.12) * math.sin(turn + TAU * i / n))) for i in range(n)])
    crown = pc.vert((rnd.uniform(-0.15, 0.15) * sx, sy, rnd.uniform(-0.15, 0.15) * sz))
    for i in range(n):
        j = (i + 1) % n
        mid = (pc.v[rings[0][i]] + pc.v[rings[0][j]]) / 2
        pc.face([rings[0][i], rings[0][j], rings[1][j], rings[1][i]], role, facing, out=(mid.x, 0.3, mid.z))
        pc.face([rings[1][i], rings[1][j], crown], role, facing, out=(0, 1, 0))
    return put(pc)


def quad(pts, role, tex=plain, out=None, t=1.0, both=False):
    """One flat face (a sheet of paint, a pane); `both` draws its back too."""
    pc = Piece(t)
    pc.poly(pts, role, tex, out)
    if both:
        pc.poly(list(reversed(pts)), role, tex)
    return put(pc)


def lettering(body, height, role, weight=0.012):
    """`body` set in Blender's built-in face as flat glyphs in the x–y plane,
    centred on the origin, facing +z, `height` tall. `weight` fattens the
    strokes: a banner is read from thirty metres."""
    cu = bpy.data.curves.new('lettering', 'FONT')
    cu.body = body
    cu.resolution_u = 2
    cu.fill_mode = 'FRONT'
    cu.offset = weight
    ob = bpy.data.objects.new('lettering', cu)
    bpy.context.scene.collection.objects.link(ob)
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(ob)
    bpy.data.curves.remove(cu)
    xs = [v.co.x for v in me.vertices]
    ys = [v.co.y for v in me.vertices]
    s = height / (max(ys) - min(ys))
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    pc = Piece()
    pc.cast = False
    ids = [pc.vert(((v.co.x - cx) * s, (v.co.y - cy) * s, 0.0)) for v in me.vertices]
    for p in me.polygons:
        pc.face([ids[i] for i in p.vertices], role, plain, out=(0, 0, 1))
    bpy.data.meshes.remove(me)
    return pc


# ---------------------------------------------------------------------------
# Realising, baking, exporting
# ---------------------------------------------------------------------------

def material(role):
    return bpy.data.materials.get(role) or bpy.data.materials.new(role)


def occlusion(bm, bvh, ground, rays=32, reach=2.6):
    """How much of the sky over each vertex the casting pieces (`bvh`) and
    the ground hide (cosine-weighted). `ground` is the height of the ground
    plane in game y, or None for a thing that hangs in the air. A vertex
    below the ground — a buried foot, shown only where the slope falls away —
    is judged from the ground line, or every foot would bake black."""
    dirs = []
    for i in range(rays):
        t = (i + 0.5) / rays
        r = math.sqrt(t)
        a = i * 2.39996323
        dirs.append(Vector((r * math.cos(a), r * math.sin(a), math.sqrt(max(0.0, 1 - t)))))
    out = []
    z = Vector((0, 0, 1))
    for v in bm.verts:
        n = v.normal
        if n.length < 1e-6:
            out.append(1.0)
            continue
        q = z.rotation_difference(n)
        o = v.co + n * 0.012
        if ground is not None and o.z < ground + 0.02:
            o.z = ground + 0.02
        hit = 0
        for d in dirs:
            d = q @ d
            if bvh.ray_cast(o, d, reach)[0] is not None:
                hit += 1
            elif ground is not None and d.z < -1e-4 and (o.z - ground) / -d.z < reach:
                hit += 1
        out.append(max(0.4, 1.0 - 0.72 * hit / rays))
    return out


def realise(name, col, ground=0.0):
    """Every piece put since the last call into one object named `name`:
    roles as material slots, hard edges physically split, `_AO` and `_TONE`
    baked. The piece list is emptied."""
    roles = sorted({r for pc in PIECES for r in pc.r})
    cast_v, cast_f = [], []
    for pc in PIECES:
        if pc.cast:
            cast_f += [[len(cast_v) + i for i in f] for f in pc.f]
            cast_v += [Vector(B(p)) for p in pc.v]
    bvh = BVHTree.FromPolygons(cast_v, cast_f)
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    tone_l = bm.verts.layers.float.new('tone')
    crease_l = bm.faces.layers.float.new('crease')
    for pc in PIECES:
        vs = []
        for p in pc.v:
            v = bm.verts.new(B(p))
            v[tone_l] = pc.tone
            vs.append(v)
        for f, uv, r in zip(pc.f, pc.uv, pc.r):
            try:
                face = bm.faces.new([vs[i] for i in f])
            except ValueError:
                continue
            face.material_index = roles.index(r)
            face[crease_l] = pc.crease
            for loop, t in zip(face.loops, uv):
                # The exporter writes 1 − v; undone here so the file holds
                # the UV the texture functions returned.
                loop[uvl].uv = (t[0], 1.0 - t[1])
    PIECES.clear()
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.calc_area() < 1e-9], context='FACES')
    bm.normal_update()
    sharp = [e for e in bm.edges if len(e.link_faces) == 2
             and e.link_faces[0].normal.angle(e.link_faces[1].normal, 0.0)
             > math.radians(e.link_faces[0][crease_l])]
    bmesh.ops.split_edges(bm, edges=sharp)
    bm.normal_update()
    ao = occlusion(bm, bvh, ground)
    tones = [v[tone_l] for v in bm.verts]
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for r in roles:
        me.materials.append(material(r))
    me.attributes.new('_AO', 'FLOAT', 'POINT').data.foreach_set('value', ao)
    me.attributes.new('_TONE', 'FLOAT', 'POINT').data.foreach_set('value', tones)
    me.shade_smooth()
    ob = bpy.data.objects.new(name, me)
    col.objects.link(ob)
    return ob


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def export(objects, path):
    # Objects linked since the last depsgraph evaluation are not in the view
    # layer yet, and the exporter only writes what is selected in it.
    bpy.context.view_layer.update()
    for o in bpy.context.view_layer.objects:
        o.select_set(o in objects)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True, export_apply=True,
        export_yup=True, export_normals=True, export_texcoords=True,
        export_materials='EXPORT', export_attributes=True, export_extras=True,
        export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False,
    )
