"""treekit — the parts of the forest build that are not about trees.

`trees.py` decides what a spruce bough or a larch crown looks like; this file
holds what it builds them with: triangle soups of needles and twigs made in
numpy (a bough is half a million triangles, far too many for a Python loop),
the Cycles camera that photographs them, image plumbing (EXR in, WebP out,
gutter filling), tileable bark, and the GLB writer.

Sprig space is Blender's: a sprig lies in the XY plane, growing along +Y, and
is photographed from +Z. Tree space is the game's: +Y up.
"""

import json
import math
import os
import struct

import bpy
import numpy as np

TAU = math.tau


# ---------------------------------------------------------------------------
# Colour
# ---------------------------------------------------------------------------

def lin(h):
    """'#rrggbb' as linear RGB."""
    h = h.lstrip('#')
    c = np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(x):
    x = np.clip(x, 0.0, 1.0)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * x ** (1 / 2.4) - 0.055)


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------------------
# Needles and twigs
# ---------------------------------------------------------------------------

class Soup:
    """Triangles with a colour per vertex, gathered as numpy blocks."""

    def __init__(self):
        self.v, self.f, self.c = [], [], []
        self.n = 0

    def add(self, verts, faces, colour):
        verts = np.asarray(verts, dtype=np.float32).reshape(-1, 3)
        self.v.append(verts)
        self.f.append(np.asarray(faces, dtype=np.int64).reshape(-1, 3) + self.n)
        self.c.append(np.broadcast_to(np.asarray(colour, dtype=np.float32), verts.shape).copy())
        self.n += len(verts)

    def arrays(self):
        return np.concatenate(self.v), np.concatenate(self.f), np.concatenate(self.c)

    def fit(self, anchor, lo, hi):
        """Shrink about `anchor` (x, y) until everything lies inside the
        rectangle lo..hi; returns the scale used (1 when it already fits)."""
        v = np.concatenate(self.v)
        ax, ay = anchor
        s = 1.0
        for axis, a, l, h in ((0, ax, lo[0], hi[0]), (1, ay, lo[1], hi[1])):
            mx, mn = v[:, axis].max() - a, v[:, axis].min() - a
            # a bound that passes through the anchor cannot be met by scaling
            if mx > h - a > 1e-6:
                s = min(s, (h - a) / mx)
            if mn < l - a < -1e-6:
                s = min(s, (l - a) / mn)
        if s < 1.0:
            origin = np.array([ax, ay, 0.0], dtype=np.float32)
            self.v = [(b - origin) * s + origin for b in self.v]
        return s

    def object(self, name):
        v, f, c = self.arrays()
        me = bpy.data.meshes.new(name)
        me.vertices.add(len(v))
        me.vertices.foreach_set('co', v.ravel())
        me.loops.add(len(f) * 3)
        me.loops.foreach_set('vertex_index', f.ravel())
        me.polygons.add(len(f))
        me.polygons.foreach_set('loop_start', np.arange(len(f), dtype=np.int32) * 3)
        me.polygons.foreach_set('loop_total', np.full(len(f), 3, dtype=np.int32))
        me.polygons.foreach_set('use_smooth', np.ones(len(f), dtype=bool))
        me.update()
        col = me.attributes.new('col', 'FLOAT_COLOR', 'POINT')
        col.data.foreach_set('color', np.concatenate([c, np.ones((len(c), 1), np.float32)], axis=1).ravel())
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        return ob


def frames(d):
    """Two unit vectors square to each direction in `d` (n, 3)."""
    ref = np.where(np.abs(d[:, 2:3]) < 0.9, np.array([0.0, 0.0, 1.0]), np.array([1.0, 0.0, 0.0]))
    s = unit(np.cross(d, ref))
    return s, np.cross(s, d)


def grow(p0, d0, length, rng, steps=8, pull=(0.0, 0.0, 0.0), wander=0.0):
    """A shoot as a polyline: leaves `p0` along `d0` and is bent over its
    length towards `pull` (gravity, the light, the parent shoot's direction),
    wandering a little at every step."""
    pts = [np.asarray(p0, dtype=float)]
    d = unit(np.asarray(d0, dtype=float))
    pull = np.asarray(pull, dtype=float) / steps
    for _ in range(steps):
        d = d + pull
        if wander:
            d = d + rng.normal(size=3) * wander
        d = unit(d)
        pts.append(pts[-1] + d * (length / steps))
    return np.array(pts)


def along(pts, t):
    """Positions and directions at fractions `t` of a polyline's length."""
    seg = pts[1:] - pts[:-1]
    ln = np.linalg.norm(seg, axis=1)
    cum = np.concatenate([[0.0], np.cumsum(ln)])
    at = np.clip(np.asarray(t, dtype=float), 0.0, 1.0) * cum[-1]
    i = np.clip(np.searchsorted(cum, at, side='right') - 1, 0, len(seg) - 1)
    f = (at - cum[i]) / np.maximum(ln[i], 1e-9)
    return pts[i] + seg[i] * f[:, None], unit(seg[i])


def length_of(pts):
    return float(np.linalg.norm(pts[1:] - pts[:-1], axis=1).sum())


def needles(soup, base, d, length, half, colour):
    """One needle per row: a three-sided spindle from `base` along `d`, widest
    a third of the way out. Five vertices and six triangles each."""
    n = len(base)
    if n == 0:
        return
    s, u = frames(d)
    length = np.broadcast_to(np.asarray(length, dtype=float), (n,))[:, None]
    half = np.broadcast_to(np.asarray(half, dtype=float), (n,))[:, None]
    mid = base + d * length * 0.35
    v = np.empty((n, 5, 3))
    v[:, 0] = base
    v[:, 1] = mid + s * half
    v[:, 2] = mid + (-0.5 * s + 0.866 * u) * half
    v[:, 3] = mid + (-0.5 * s - 0.866 * u) * half
    v[:, 4] = base + d * length
    tri = np.array([(0, 2, 1), (0, 3, 2), (0, 1, 3), (4, 1, 2), (4, 2, 3), (4, 3, 1)])
    f = tri[None] + (np.arange(n) * 5)[:, None, None]
    c = np.repeat(np.broadcast_to(np.asarray(colour, dtype=float), (n, 3)), 5, axis=0)
    soup.add(v.reshape(-1, 3), f.reshape(-1, 3), c)


def twig(soup, pts, r0, r1, colour, sides=5):
    """A tapered twig along a polyline, closed at its tip."""
    n = len(pts)
    d = unit(np.gradient(pts, axis=0))
    s, u = frames(d)
    r = np.linspace(r0, r1, n)[:, None, None]
    a = np.arange(sides) / sides * TAU
    ring = pts[:, None] + (s[:, None] * np.cos(a)[None, :, None] + u[:, None] * np.sin(a)[None, :, None]) * r
    v = np.concatenate([ring.reshape(-1, 3), pts[-1:] + d[-1:] * r1])
    f = []
    for i in range(n - 1):
        for j in range(sides):
            a0, a1 = i * sides + j, i * sides + (j + 1) % sides
            b0, b1 = a0 + sides, a1 + sides
            f += [(a0, a1, b1), (a0, b1, b0)]
    tip = n * sides
    for j in range(sides):
        f.append(((n - 1) * sides + j, (n - 1) * sides + (j + 1) % sides, tip))
    soup.add(v, f, colour)


# ---------------------------------------------------------------------------
# Images
# ---------------------------------------------------------------------------

def downsample(a, k=2):
    h, w = a.shape[0] // k, a.shape[1] // k
    return a[:h * k, :w * k].reshape(h, k, w, k, -1).mean(axis=(1, 3))


def fill(rgb, mask):
    """Push-pull: every texel outside `mask` takes the colour of the nearest
    texels inside it, so no mip level or bilinear tap ever reads a colour
    that was never painted."""
    h, w = mask.shape
    if h == 1 and w == 1 or mask.all():
        return rgb
    hp, wp = h + (h & 1), w + (w & 1)
    c = np.zeros((hp, wp, rgb.shape[2]), dtype=rgb.dtype)
    m = np.zeros((hp, wp), dtype=np.float32)
    c[:h, :w] = rgb * mask[..., None]
    m[:h, :w] = mask
    cs = c.reshape(hp // 2, 2, wp // 2, 2, -1).sum(axis=(1, 3))
    ms = m.reshape(hp // 2, 2, wp // 2, 2).sum(axis=(1, 3))
    coarse = fill(cs / np.maximum(ms, 1e-6)[..., None], ms > 0)
    up = np.repeat(np.repeat(coarse, 2, axis=0), 2, axis=1)[:h, :w]
    return np.where(mask[..., None], rgb, up)


def blur(a, sigma):
    """Separable Gaussian with clamped edges."""
    if sigma <= 0:
        return a
    r = max(1, int(math.ceil(sigma * 2.5)))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    for axis in (0, 1):
        pad = [(0, 0)] * a.ndim
        pad[axis] = (r, r)
        p = np.pad(a, pad, mode='edge')
        out = np.zeros_like(a)
        for i, wgt in enumerate(k):
            sl = [slice(None)] * a.ndim
            sl[axis] = slice(i, i + a.shape[axis])
            out += p[tuple(sl)] * wgt
        a = out
    return a


def normal_from_height(height, metres_per_px, strength=1.0, wrap=False, max_slope=None):
    """Tangent-space normals (x right, y up the image, z out) of a height map
    whose row 0 is the image's bottom. `max_slope` caps the tilt, so a
    cliff in the height (the edge of a shoot) does not become a normal
    lying flat in the card."""
    if wrap:
        dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5
        dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5
    else:
        dy, dx = np.gradient(height)
    k = strength / metres_per_px
    dx, dy = dx * k, dy * k
    if max_slope:
        slope = np.hypot(dx, dy)
        scale = np.minimum(1.0, max_slope / np.maximum(slope, 1e-9))
        dx, dy = dx * scale, dy * scale
    return unit(np.stack([-dx, -dy, np.ones_like(height)], axis=-1))


def load_exr(path):
    """Rows bottom-up, straight (un-premultiplied) colour."""
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return px.reshape(h, w, 4)


def save_image(path, px, quality=90, data=False):
    """Write rows-bottom-up float pixels (h, w, 3 or 4) as bytes: WebP or PNG
    by extension. `data` marks a map that is numbers, not colour."""
    h, w, ch = px.shape
    if ch == 3:
        px = np.concatenate([px, np.ones((h, w, 1), dtype=px.dtype)], axis=2)
    img = bpy.data.images.new('treekit_out', w, h, alpha=ch == 4)
    if data:
        img.colorspace_settings.name = 'Non-Color'
    img.pixels.foreach_set(np.clip(px, 0.0, 1.0).astype(np.float32).ravel())
    img.file_format = 'WEBP' if path.endswith('.webp') else 'PNG'
    img.save(filepath=path, quality=quality)
    bpy.data.images.remove(img)
    return os.path.getsize(path)


def over(px, bg):
    """Straight-alpha pixels flattened onto a colour, for previews."""
    a = px[..., 3:4]
    return px[..., :3] * a + np.asarray(bg, dtype=np.float32) * (1 - a)


# ---------------------------------------------------------------------------
# Cycles
# ---------------------------------------------------------------------------

def studio(samples):
    """Cycles on the CPU with nothing in it but what the materials emit: the
    atlases store albedo, occlusion and coverage, and the game does the
    lighting."""
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    c = scene.cycles
    c.device = 'CPU'
    c.samples = samples
    c.use_adaptive_sampling = False
    c.use_denoising = False
    c.max_bounces = 0
    c.transparent_max_bounces = 96
    scene.render.film_transparent = True
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'OPEN_EXR'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.render.image_settings.color_depth = '32'
    world = scene.world or bpy.data.worlds.new('void')
    scene.world = world
    bg = world.node_tree.nodes.get('Background') if world.node_tree else None
    if bg:
        bg.inputs[1].default_value = 0.0
    cam = bpy.data.objects.get('treekit_cam')
    if cam is None:
        data = bpy.data.cameras.new('treekit_cam')
        data.type = 'ORTHO'
        data.clip_start, data.clip_end = 0.1, 400.0
        cam = bpy.data.objects.new('treekit_cam', data)
        scene.collection.objects.link(cam)
    scene.camera = cam
    return scene, cam


def shoot(scene, path, px, samples=None):
    """Render at `px` and return straight-alpha float pixels, rows bottom-up."""
    scene.render.resolution_x, scene.render.resolution_y = px
    if samples:
        scene.cycles.samples = samples
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    a = load_exr(path + '.exr')
    os.remove(path + '.exr')
    return a


def unpremultiply(a):
    out = a.copy()
    out[..., :3] = a[..., :3] / np.maximum(a[..., 3:4], 1e-4)
    return out


def emission_material(name, build):
    """A material that only emits. `build(nodes, links)` returns the socket
    carrying the colour and, optionally, one carrying coverage."""
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    if hasattr(m, 'use_nodes'):
        m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    emit = nt.nodes.new('ShaderNodeEmission')
    colour, cover = build(nt.nodes, nt.links)
    nt.links.new(colour, emit.inputs['Color'])
    if cover is None:
        nt.links.new(emit.outputs[0], out.inputs[0])
    else:
        clear = nt.nodes.new('ShaderNodeBsdfTransparent')
        mix = nt.nodes.new('ShaderNodeMixShader')
        nt.links.new(cover, mix.inputs[0])
        nt.links.new(clear.outputs[0], mix.inputs[1])
        nt.links.new(emit.outputs[0], mix.inputs[2])
        nt.links.new(mix.outputs[0], out.inputs[0])
    return m


# ---------------------------------------------------------------------------
# Bark
# ---------------------------------------------------------------------------

def _cells(w, h, cw, ch, rng, jitter=0.9):
    """Worley distances on a grid that wraps both ways: F1, F2 (in cells) and
    the id of the nearest feature point, for a w x h pixel tile whose cells
    are about cw x ch pixels."""
    nx, ny = max(2, round(w / cw)), max(2, round(h / ch))
    px = (np.arange(nx)[None, :] + 0.5 + (rng.random((ny, nx)) - 0.5) * jitter) / nx
    py = (np.arange(ny)[:, None] + 0.5 + (rng.random((ny, nx)) - 0.5) * jitter) / ny
    y, x = np.mgrid[0:h, 0:w]
    x = (x + 0.5) / w
    y = (y + 0.5) / h
    cx, cy = np.floor(x * nx).astype(int), np.floor(y * ny).astype(int)
    f1 = np.full((h, w), 9.0)
    f2 = np.full((h, w), 9.0)
    ident = np.zeros((h, w), dtype=int)
    for oy in (-1, 0, 1):
        for ox in (-1, 0, 1):
            ix, iy = (cx + ox) % nx, (cy + oy) % ny
            dx = (px[iy, ix] - x + 0.5) % 1.0 - 0.5
            dy = (py[iy, ix] - y + 0.5) % 1.0 - 0.5
            dist = np.hypot(dx * nx, dy * ny)
            closer = dist < f1
            f2 = np.where(closer, f1, np.minimum(f2, dist))
            ident = np.where(closer, iy * nx + ix, ident)
            f1 = np.where(closer, dist, f1)
    return f1, f2, ident


def _noise(w, h, cw, ch, rng):
    """Smooth value noise that wraps both ways."""
    nx, ny = max(2, round(w / cw)), max(2, round(h / ch))
    g = rng.random((ny, nx))
    y, x = np.mgrid[0:h, 0:w]
    fx, fy = x / w * nx, y / h * ny
    x0, y0 = np.floor(fx).astype(int), np.floor(fy).astype(int)
    tx, ty = fx - x0, fy - y0
    tx, ty = tx * tx * (3 - 2 * tx), ty * ty * (3 - 2 * ty)
    a, b = g[y0 % ny, x0 % nx], g[y0 % ny, (x0 + 1) % nx]
    c, d = g[(y0 + 1) % ny, x0 % nx], g[(y0 + 1) % ny, (x0 + 1) % nx]
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty


def bark(kind, w, h, rng):
    """A tileable bark plate: linear albedo (h, w, 3) and height in metres.

    Norway spruce bark is thin: small roundish scales, red-brown where one
    has just flaked off and grey where it has weathered. Larch bark is
    thick: long plates split by deep furrows that show the red inner bark."""
    px_m = w / 0.5                       # the strip is half a metre across
    grain = 0.75 * _noise(w, h, 3, 6, rng) + 0.25 * _noise(w, h, 1.5, 2.5, rng)
    if kind == 'spruce':
        f1, f2, ident = _cells(w, h, 0.03 * px_m, 0.062 * px_m, rng)
        g1, g2, _ = _cells(w, h, 0.014 * px_m, 0.02 * px_m, rng)
        tone = np.random.default_rng(5).random(ident.max() + 1)[ident]
        plate = smoothstep(0.0, 0.16, f2 - f1)
        flake = smoothstep(0.0, 0.3, g2 - g1)
        height = 0.004 * plate + 0.003 * tone * plate + 0.0012 * flake
        grey, red, dark = lin('#70675e'), lin('#6b574c'), lin('#352c26')
        weather = smoothstep(0.3, 0.75, 0.55 * tone + 0.45 * _noise(w, h, 30, 70, rng))
        albedo = red[None, None] * (1 - weather[..., None]) + grey[None, None] * weather[..., None]
        albedo = albedo * ((0.74 + 0.5 * grain) * (0.86 + 0.14 * flake))[..., None]
        albedo = dark[None, None] * (1 - plate[..., None]) + albedo * plate[..., None]
        lichen = smoothstep(0.45, 0.95, _noise(w, h, 25, 70, rng)) * 0.3
        albedo = albedo * (1 - lichen[..., None]) + lin('#878b78')[None, None] * lichen[..., None]
    else:
        f1, f2, ident = _cells(w, h, 0.045 * px_m, 0.2 * px_m, rng, jitter=1.0)
        g1, g2, _ = _cells(w, h, 0.02 * px_m, 0.05 * px_m, rng)
        edge = f2 - f1 + (_noise(w, h, 7, 18, rng) - 0.5) * 0.35
        tone = np.random.default_rng(9).random(ident.max() + 1)[ident]
        plate = smoothstep(0.02, 0.3, edge)
        scales = smoothstep(0.0, 0.25, g2 - g1)
        height = 0.015 * plate + 0.003 * scales * plate + 0.003 * tone * plate
        grey, brown, furrow = lin('#84786d'), lin('#775f50'), lin('#56342a')
        weather = smoothstep(0.25, 0.7, 0.5 * tone + 0.5 * _noise(w, h, 24, 80, rng))
        albedo = brown[None, None] * (1 - weather[..., None]) + grey[None, None] * weather[..., None]
        albedo = albedo * ((0.78 + 0.22 * scales) * (0.76 + 0.48 * grain))[..., None]
        deep = smoothstep(0.0, 0.6, plate)
        albedo = furrow[None, None] * (1 - plate[..., None]) * (0.5 + 0.5 * deep[..., None]) + albedo * plate[..., None]
    return albedo.astype(np.float32), height.astype(np.float32)


# ---------------------------------------------------------------------------
# GLB
# ---------------------------------------------------------------------------

def write_glb(path, nodes):
    """Plain glTF 2.0 as `js/glb.js` reads it: one mesh per node, no node
    transforms, float attributes, 16-bit indices, a material name per
    primitive and nothing else.

    nodes = [{ name, extras, prims: [{ role, attributes: {NAME: float32 (n, k)}, index: (m, 3) }] }]"""
    blob = bytearray()
    views, accessors, materials = [], [], []
    types = {1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4'}

    def view(data, target):
        while len(blob) % 4:
            blob.append(0)
        views.append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': len(data), 'target': target})
        blob.extend(data)
        return len(views) - 1

    def material(role):
        if role not in materials:
            materials.append(role)
        return materials.index(role)

    out_nodes, meshes = [], []
    for node in nodes:
        prims = []
        for prim in node['prims']:
            attrs = {}
            for name, arr in prim['attributes'].items():
                arr = np.ascontiguousarray(arr, dtype='<f4')
                arr = arr.reshape(len(arr), -1)
                acc = {'bufferView': view(arr.tobytes(), 34962), 'componentType': 5126,
                       'count': len(arr), 'type': types[arr.shape[1]]}
                if name == 'POSITION':
                    acc['min'] = [float(x) for x in arr.min(axis=0)]
                    acc['max'] = [float(x) for x in arr.max(axis=0)]
                accessors.append(acc)
                attrs[name] = len(accessors) - 1
            idx = np.ascontiguousarray(prim['index'], dtype='<u2').ravel()
            accessors.append({'bufferView': view(idx.tobytes(), 34963), 'componentType': 5123,
                              'count': len(idx), 'type': 'SCALAR'})
            prims.append({'attributes': attrs, 'indices': len(accessors) - 1,
                          'material': material(prim['role']), 'mode': 4})
        meshes.append({'name': node['name'], 'primitives': prims})
        out_nodes.append({'name': node['name'], 'mesh': len(meshes) - 1, 'extras': node['extras']})
    while len(blob) % 4:
        blob.append(0)
    doc = {
        'asset': {'version': '2.0', 'generator': 'steil tools/blender/trees.py'},
        'scene': 0,
        'scenes': [{'nodes': list(range(len(out_nodes)))}],
        'nodes': out_nodes,
        'meshes': meshes,
        'materials': [{'name': m} for m in materials],
        'accessors': accessors,
        'bufferViews': views,
        'buffers': [{'byteLength': len(blob)}],
    }
    text = json.dumps(doc, separators=(',', ':')).encode()
    text += b' ' * (-len(text) % 4)
    with open(path, 'wb') as fh:
        fh.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(text) + 8 + len(blob)))
        fh.write(struct.pack('<II', len(text), 0x4E4F534A))
        fh.write(text)
        fh.write(struct.pack('<II', len(blob), 0x004E4942))
        fh.write(blob)
    return os.path.getsize(path)
