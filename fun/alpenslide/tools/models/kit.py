"""Blender, as a workshop for the game's models.

Meshes go in and come out as numpy arrays in the game's space (metres, +y up);
Blender does what it is good at in between: hulls, remeshing, smoothing,
bevels, decimation. Ambient occlusion is baked to the vertices here, and the
result is written as plain glTF that fun/alpen/js/glb.js reads.
"""
import json, math, struct
import bpy
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def fresh():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def to_blender(v):
    v = np.asarray(v, float)
    return np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)


def to_game(v):
    return np.stack([v[:, 0], v[:, 2], -v[:, 1]], 1)


def add(name, verts, faces, smooth=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata(to_blender(verts).tolist(), [], [list(f) for f in faces])
    me.update()
    if smooth:
        me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def apply(ob, kind, **props):
    """Add a modifier, set it up and bake it into the mesh."""
    m = ob.modifiers.new(kind, kind)
    for k, val in props.items():
        setattr(m, k, val)
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    ob.modifiers.clear()
    old = ob.data
    ob.data = me
    bpy.data.meshes.remove(old)
    return ob


def edit(ob, work):
    """Run work(bm) on the object's mesh."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    work(bm)
    bm.normal_update()
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
    return ob


def verts_of(ob):
    out = np.empty(len(ob.data.vertices) * 3)
    ob.data.vertices.foreach_get('co', out)
    return to_game(out.reshape(-1, 3))


def put_verts(ob, v):
    ob.data.vertices.foreach_set('co', to_blender(v).ravel())
    ob.data.update()


def hull(points, name='hull'):
    ob = add(name, points, [])
    edit(ob, lambda bm: (bmesh.ops.convex_hull(bm, input=bm.verts),
                         bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')))
    return ob


def smooth(ob, rounds, keep=None, factor=0.5):
    """Umbrella smoothing; vertices where keep is 1 stay where they are."""
    me = ob.data
    v = verts_of(ob)
    edges = np.empty(len(me.edges) * 2, int)
    me.edges.foreach_get('vertices', edges)
    a, b = edges.reshape(-1, 2).T
    count = np.bincount(np.r_[a, b], minlength=len(v))[:, None]
    move = factor if keep is None else factor * (1 - np.asarray(keep))[:, None]
    for _ in range(rounds):
        total = np.zeros_like(v)
        np.add.at(total, a, v[b])
        np.add.at(total, b, v[a])
        v = v + (total / np.maximum(count, 1) - v) * move
    put_verts(ob, v)
    return ob


def normals_of(ob):
    out = np.empty(len(ob.data.vertices) * 3)
    ob.data.vertices.foreach_get('normal', out)
    return to_game(out.reshape(-1, 3))


def arrays(ob, sharp=None):
    """Triangles of the object: positions, normals, indices. With sharp (degrees),
    edges that turn more than that are split and shade hard."""
    me = ob.data
    if sharp is not None:
        me.set_sharp_from_angle(angle=math.radians(sharp))
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    me.update()
    n = len(me.loops)
    co = verts_of(ob)
    corner = np.empty(n, int)
    me.loops.foreach_get('vertex_index', corner)
    normal = np.empty(n * 3)
    me.corner_normals.foreach_get('vector', normal)
    normal = to_game(normal.reshape(-1, 3))
    key = np.concatenate([corner[:, None], np.round(normal * 512)], 1)
    _, first, index = np.unique(key, axis=0, return_index=True, return_inverse=True)
    tris = np.empty(len(me.polygons) * 3, int)
    me.polygons.foreach_get('vertices', tris)          # loop order equals corner order for triangles
    return co[corner[first]].astype('f4'), normal[first].astype('f4'), index.reshape(-1, 3).astype('u4'), corner[first]


def shade(v, f):
    """Smooth normals for triangles f over points v."""
    n = np.zeros_like(v, dtype=float)
    face = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    for k in range(3):
        np.add.at(n, f[:, k], face)
    return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-12)


def solid(v, f):
    return v.astype('f4'), shade(v, f).astype('f4'), f.astype('u4')


def merge(*parts):
    """Several (v, n, f) as one."""
    offset, out = 0, ([], [], [])
    for v, n, f in parts:
        out[0].append(v), out[1].append(n), out[2].append(f + offset)
        offset += len(v)
    return tuple(np.concatenate(x) for x in out)


def loft(rings, caps=True, closed=True):
    """Skin over rings of points: an array (rings, points, 3). Flat caps get
    their own corners, so their edge stays hard."""
    rings = np.asarray(rings, float)
    m, k, _ = rings.shape
    i, j = np.meshgrid(np.arange(m - 1), np.arange(k if closed else k - 1), indexing='ij')
    a, b = i * k + j, i * k + (j + 1) % k
    f = [np.stack([a, b, b + k], -1).reshape(-1, 3), np.stack([a, b + k, a + k], -1).reshape(-1, 3)]
    v = [rings.reshape(-1, 3)]
    n = m * k
    if caps:
        for ring, turn in ((rings[0], -1), (rings[-1], 1)):
            v.append(np.r_[ring, [ring.mean(0)]])
            j = np.arange(k)
            f.append(np.stack([n + j, n + (j + 1) % k, np.full(k, n + k)], -1)[:, ::turn])
            n += k + 1
    v, f = np.concatenate(v), np.concatenate(f)
    if caps:      # closed: the faces look outwards when the volume they enclose comes out positive
        inside_out = np.einsum('ij,ij->', v[f[:, 0]], np.cross(v[f[:, 1]], v[f[:, 2]])) < 0
    else:         # open: they look away from the middle of the first ring pair
        face = np.cross(v[f[0, 1]] - v[f[0, 0]], v[f[0, 2]] - v[f[0, 0]])
        inside_out = face @ (v[f[0]].mean(0) - rings[:2].reshape(-1, 3).mean(0)) < 0
    return solid(v, f[:, ::-1] if inside_out else f)


def tube(path, radius, sides=10, round_ends=True):
    """A round bar along a path of points; radius is one number or one per point."""
    path = np.asarray(path, float)
    radius = np.broadcast_to(np.asarray(radius, float), len(path)).copy()
    along = np.gradient(path, axis=0)
    along /= np.linalg.norm(along, axis=1, keepdims=True)
    side = np.cross(along[0], (0, 1, 0) if abs(along[0][1]) < 0.9 else (1, 0, 0))
    rings, angles = [], np.arange(sides) * math.tau / sides
    frames = []
    for t in along:                       # carry the first side vector along, so the bar does not twist
        side = side - t * (side @ t)
        side /= np.linalg.norm(side)
        frames.append((side, np.cross(t, side)))
    ring = lambda p, r, frame: p + r * (np.outer(np.cos(angles), frame[0]) + np.outer(np.sin(angles), frame[1]))
    if round_ends:
        for a in (0.2, 0.5, 0.8):
            rings.append(ring(path[0] - along[0] * radius[0] * math.cos(a * math.pi / 2), radius[0] * math.sin(a * math.pi / 2), frames[0]))
    rings += [ring(p, r, frame) for p, r, frame in zip(path, radius, frames)]
    if round_ends:
        for a in (0.8, 0.5, 0.2):
            rings.append(ring(path[-1] + along[-1] * radius[-1] * math.cos(a * math.pi / 2), radius[-1] * math.sin(a * math.pi / 2), frames[-1]))
    return loft(rings)


def curve(points, steps=8):
    """A smooth line through points (Catmull-Rom), steps pieces per span."""
    p = np.asarray(points, float)
    p = np.r_[[2 * p[0] - p[1]], p, [2 * p[-1] - p[-2]]]
    t = np.linspace(0, 1, steps, endpoint=False)[:, None]
    out = [0.5 * (2 * p[i + 1] + (p[i + 2] - p[i]) * t + (2 * p[i] - 5 * p[i + 1] + 4 * p[i + 2] - p[i + 3]) * t * t
                  + (3 * p[i + 1] - p[i] - 3 * p[i + 2] + p[i + 3]) * t ** 3) for i in range(len(p) - 3)]
    return np.r_[np.concatenate(out), [p[-2]]]


def reach(field, centre, dirs, far=1.0, rounds=28):
    """How far from centre, along each direction, a field (negative inside) is crossed."""
    lo, hi = np.zeros(len(dirs)), np.full(len(dirs), far)
    for _ in range(rounds):
        mid = (lo + hi) / 2
        inside = field(centre + dirs * mid[:, None]) < 0
        lo, hi = np.where(inside, mid, lo), np.where(inside, hi, mid)
    return (lo + hi) / 2


def slope(field, p, e=1e-3):
    n = np.stack([field(p + e * np.eye(3)[k]) - field(p - e * np.eye(3)[k]) for k in range(3)], 1)
    return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-12)


def thin(v, f, faces):
    """The mesh with about that many triangles left: (v, n, f)."""
    ob = add('thin', v, np.asarray(f).tolist())
    decimate(ob, faces)
    out = arrays(ob)[:3]
    bpy.data.objects.remove(ob)
    return out


def caster(v, f):
    """cast(origin, direction) -> distance to the triangles, or None."""
    tree = BVHTree.FromPolygons([Vector(p) for p in np.asarray(v, float).tolist()], np.asarray(f).tolist())
    return lambda origin, way: tree.ray_cast(Vector(origin), Vector(way))[3]


def occlusion(parts, reach=0.45, rays=40, seed=3):
    """How much sky each vertex of each (v, n, f) part sees past all the parts: 0 shut in, 1 open."""
    offset, verts, polys = 0, [], []
    for v, n, f in parts:
        verts += [Vector(p) for p in v.tolist()]
        polys += (f + offset).tolist()
        offset += len(v)
    tree = BVHTree.FromPolygons(verts, polys)
    rng = np.random.default_rng(seed)
    out = []
    for v, n, f in parts:
        ao = np.ones(len(v), 'f4')
        for i, (p, nn) in enumerate(zip(v.astype(float), n.astype(float))):
            t = np.cross(nn, (0, 1, 0) if abs(nn[1]) < 0.9 else (1, 0, 0))
            t /= np.linalg.norm(t)
            b = np.cross(nn, t)
            u, w = rng.random(rays), rng.random(rays) * math.tau
            r = np.sqrt(u)
            dirs = np.outer(r * np.cos(w), t) + np.outer(r * np.sin(w), b) + np.outer(np.sqrt(1 - u), nn)
            start = Vector(p + nn * 0.003)
            shut = 0.0
            for d in dirs:
                hit = tree.ray_cast(start, Vector(d), reach)
                if hit[0] is not None:
                    shut += 1 - hit[3] / reach
            ao[i] = 1 - shut / rays
        out.append(ao)
    return out


def decimate(ob, faces):
    have = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if have > faces:
        apply(ob, 'DECIMATE', ratio=faces / have, use_collapse_triangulate=True)
    return ob


def write_glb(path, nodes):
    """nodes: {name: {'POSITION': v, 'NORMAL': n, 'index': f, '_ANY': array, 'extras': {...}}}"""
    blob, views, accessors, meshes, out = b'', [], [], [], []
    kinds = {1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4'}
    types = {'f4': 5126, 'u2': 5123, 'u4': 5125, 'u1': 5121}

    def put(a):
        nonlocal blob
        a = np.ascontiguousarray(a)
        blob += b'\0' * (-len(blob) % 4)
        views.append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': a.nbytes})
        acc = {'bufferView': len(views) - 1, 'componentType': types[a.dtype.str[1:]], 'count': len(a), 'type': kinds[1 if a.ndim == 1 else a.shape[1]]}
        if a.ndim == 2 and a.shape[1] == 3 and a.dtype.kind == 'f':
            acc.update(min=a.min(0).tolist(), max=a.max(0).tolist())
        accessors.append(acc)
        blob += a.tobytes()
        return len(accessors) - 1

    for name, node in nodes.items():
        index = node['index'].ravel()
        index = index.astype('u2' if len(node['POSITION']) < 65536 else 'u4')
        att = {k: put(v) for k, v in node.items() if k not in ('index', 'extras')}
        meshes.append({'name': name, 'primitives': [{'attributes': att, 'indices': put(index)}]})
        entry = {'name': name, 'mesh': len(meshes) - 1}
        if node.get('extras'):
            entry['extras'] = node['extras']
        out.append(entry)
    blob += b'\0' * (-len(blob) % 4)
    doc = json.dumps({'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': list(range(len(out)))}], 'nodes': out, 'meshes': meshes,
                      'accessors': accessors, 'bufferViews': views, 'buffers': [{'byteLength': len(blob)}]}).encode()
    doc += b' ' * (-len(doc) % 4)
    path.write_bytes(struct.pack('<4sII', b'glTF', 2, 28 + len(doc) + len(blob)) + struct.pack('<II', len(doc), 0x4E4F534A) + doc
                     + struct.pack('<II', len(blob), 0x004E4942) + blob)
    print(path.name, path.stat().st_size, {name: (len(n['POSITION']), len(n['index'])) for name, n in nodes.items()})


def preview(path, parts, eye=(1.6, 1.3, 2.6), look=(0, 0.95, 0), size=(700, 900), lens=55, colours=None):
    """A quick Cycles picture of (v, n, f[, colour per vertex]) parts, to look at while building."""
    fresh()
    scene = bpy.context.scene
    for i, part in enumerate(parts):
        v, n, f = part[:3]
        ob = add(f'p{i}', v, f)
        mat = bpy.data.materials.new(f'm{i}')
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes['Principled BSDF']
        bsdf.inputs['Roughness'].default_value = 0.6
        if len(part) > 3:
            col = ob.data.color_attributes.new('c', 'FLOAT_COLOR', 'POINT')
            col.data.foreach_set('color', np.c_[part[3], np.ones(len(v))].ravel())
            node = mat.node_tree.nodes.new('ShaderNodeVertexColor')
            node.layer_name = 'c'
            mat.node_tree.links.new(node.outputs['Color'], bsdf.inputs['Base Color'])
        else:
            bsdf.inputs['Base Color'].default_value = (*(colours[i] if colours else (0.7, 0.7, 0.72)), 1)
        ob.data.materials.append(mat)
    ground = add('ground', [(-9, 0, -9), (9, 0, -9), (9, 0, 9), (-9, 0, 9)], [(0, 3, 2, 1)])
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 3.5
    sun.data.angle = 0.03
    sun.rotation_euler = (math.radians(50), 0, math.radians(35))
    scene.collection.objects.link(sun)
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.68, 0.9, 1)
    scene.world = world
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.lens = lens
    e, l = Vector(to_blender([eye])[0]), Vector(to_blender([look])[0])
    cam.location = e
    cam.rotation_euler = (l - e).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(cam)
    scene.camera = cam
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 24
    scene.cycles.use_denoising = False
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.filepath = str(path)
    scene.view_settings.view_transform = 'Standard'
    bpy.ops.render.render(write_still=True)
