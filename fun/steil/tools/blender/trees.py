"""Steil's forest — Norway spruce and European larch in summer.

    blender --background --factory-startup \
        --python fun/steil/tools/blender/trees.py -- --out fun/steil/assets/models

Run from the repository root. Writes `trees.glb` into `--out` and four atlases
into `<out>/../textures/tree/`:

    sprigs-a.webp      bark strips and twelve photographed boughs (colour + coverage)
    sprigs-n.webp      their tangent-space normals
    impostors-a.webp   every tree from eight bearings (colour + coverage)
    impostors-n.webp   the same views as normals in the tree's own frame

Flags: `--stage sprigs,trees,impostors` runs part of the build (the trees'
UVs point into the sprig atlas by a fixed table, so the stages are
independent), `--draft` renders small and noisy for a quick look, and
`--preview DIR` also writes the atlases flattened onto grey. Rendering is
Cycles on the CPU; nothing here needs a GPU.

Three things are built, in this order:

  1. Boughs. Each species' foliage is modelled needle by needle — a spruce
     bough from above, its hanging branchlets from the side, the leader; a
     larch's sprays of needle tufts — and photographed straight down with
     nothing but its own colour and a little ambient occlusion in the
     picture, because the game does the lighting.
  2. Trees. A trunk with a root flare, limbs, and cards carrying those
     photographs laid where the real boughs are: along each limb as a ridge
     with drooping sides, and hanging under it as curtains. Then a second,
     three-hundred-triangle version of the same skeleton.
  3. Impostors. The finished tree photographed from eight bearings.

Tree space is the game's: +Y up, the trunk standing on the origin.
"""

import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from treekit import (  # noqa: E402
    TAU, Soup, along, bark, blur, downsample, emission_material, fill, frames, grow, length_of, lin,
    needles, normal_from_height, over, save_image, shoot, smoothstep, studio, to_srgb, twig, unit,
    write_glb,
)

UP = np.array([0.0, 1.0, 0.0])


# ---------------------------------------------------------------------------
# The sprig atlas
# ---------------------------------------------------------------------------

ATLAS = (2048, 1024)
PAD = 10           # clear texels inside every cell, so mips do not mix neighbours
BARK_W = 128
GUT = 4            # wrapped texels round each bark strip, so it tiles under bilinear taps
# Metres of trunk one turn of a bark strip covers: the strip is half a metre
# across its 120 painted texels and as long as the atlas is tall.
TILE_M = (ATLAS[1] - 2 * GUT) * 0.5 / (BARK_W - 2 * GUT)

# name: (x, y from the top, width, height in texels, width in metres)
CELLS = {}
for _row, _sp in enumerate(('spruce', 'larch')):
    _y = _row * 512
    CELLS[_sp + '_plate_a'] = (256, _y, 384, 512, 1.0)
    CELLS[_sp + '_plate_b'] = (640, _y, 384, 512, 1.0)
    CELLS[_sp + '_curtain_a'] = (1024, _y, 512, 256, 1.6)
    CELLS[_sp + '_curtain_b'] = (1024, _y + 256, 512, 256, 1.6)
    CELLS[_sp + '_tip'] = (1536, _y, 256, 512, 0.9)
    CELLS[_sp + '_small'] = (1792, _y, 256, 512, 0.8)
BARK_X = {'spruce': 0, 'larch': BARK_W}


def cell_size(name):
    x, y, w, h, mw = CELLS[name]
    return mw, mw * h / w


def cell_uv(name):
    """(u0, v0, u1, v1), v up, three texels inside the cell: the sprig stops
    PAD short of the cell's edge, and a card whose own edge sits on the
    boundary shows the next cell there as a hairline once mips blend them."""
    x, y, w, h, _ = CELLS[name]
    W, H = ATLAS
    return ((x + 3) / W, 1 - (y + h - 3) / H, (x + w - 3) / W, 1 - (y + 3) / H)


def bark_uv(species):
    x = BARK_X[species]
    W, H = ATLAS
    return ((x + GUT) / W, GUT / H, (x + BARK_W - GUT) / W, 1 - GUT / H)


def rot2(d, a):
    c, s = math.cos(a), math.sin(a)
    return np.array([d[0] * c - d[1] * s, d[0] * s + d[1] * c, d[2]])


def spruce_needles(soup, pts, rng, pal, start=0.0):
    """Short stiff needles all round the shoot, leaning towards its tip; the
    last few centimetres are this year's growth, still a lighter green in
    July."""
    whole = length_of(pts)
    n = int(whole * (1 - start) * 1700)
    if n < 1:
        return
    t = start + (1 - start) * (np.arange(n) + rng.random(n)) / n
    p, d = along(pts, t)
    s, u = frames(d)
    a = np.arange(n) * 2.39996 + rng.random(n) * 0.6
    radial = s * np.cos(a)[:, None] + u * np.sin(a)[:, None]
    lean = (1.0 - 0.4 * t) * (0.8 + 0.4 * rng.random(n))
    nd = unit(d * np.cos(lean)[:, None] + radial * np.sin(lean)[:, None])
    ln = (0.012 + 0.009 * rng.random(n)) * (0.6 + 0.4 * np.minimum(1.0, (t - start) * 6 + 0.3))
    mix = rng.random(n)[:, None]
    col = pal['needle'][0] * (1 - mix) + pal['needle'][1] * mix
    fresh = ((1 - t) * whole < 0.05)[:, None]
    col = np.where(fresh, col * 0.45 + pal['fresh'] * 0.55, col) * (0.82 + 0.36 * rng.random(n))[:, None]
    needles(soup, p + radial * 0.001, nd, ln, 0.00075, col)


def larch_needles(soup, pts, rng, pal, start=0.0):
    """Soft needles in rosettes of thirty on short spurs along the twig — the
    whole look of a larch in summer."""
    per = 34
    n = int(length_of(pts) * (1 - start) / 0.014)
    if n < 1:
        return
    t = start + (1 - start) * (np.arange(n) + rng.random(n)) / n
    p, d = along(pts, t)
    s, u = frames(d)
    a = np.arange(n) * 2.39996 + rng.random(n)
    radial = unit(s * np.cos(a)[:, None] + u * np.sin(a)[:, None] + np.array([0.0, 0.0, 0.25]))
    base = np.repeat(p + radial * 0.003, per, axis=0)
    axis = np.repeat(radial, per, axis=0)
    s2, u2 = frames(axis)
    b = rng.random(n * per) * TAU
    phi = 0.3 + 1.0 * rng.random(n * per)
    nd = unit(axis * np.cos(phi)[:, None]
              + (s2 * np.cos(b)[:, None] + u2 * np.sin(b)[:, None]) * np.sin(phi)[:, None])
    ln = 0.018 + 0.016 * rng.random(n * per)
    mix = np.repeat(rng.random(n), per)[:, None]
    col = (pal['needle'][0] * (1 - mix) + pal['needle'][1] * mix) * (0.85 + 0.3 * rng.random(n * per))[:, None]
    needles(soup, base, nd, ln, 0.0008, col)


SPECIES = {
    'spruce': dict(
        needles=spruce_needles,
        pal=dict(needle=(lin('#27412f'), lin('#375538')), fresh=lin('#4e7043'),
                 twig=lin('#6a4b33'), wood=lin('#54463b')),
        angle=(1.20, 0.80), sec_gap=(0.04, 0.065), sec_len=(0.80, 1.06), gap=(0.03, 0.05),
        ratio=0.36, orders=3, droop=(0.10, 0.30), strand_gap=(0.03, 0.055),
        side_len=(0.07, 0.20), tip_bare=0.28, tip_grow=0.30, tip_gap=(0.22, 0.32),
        tip_elev=(0.55, 0.9), thick=1.0, gain=1.15, strand=0.5,
    ),
    'larch': dict(
        needles=larch_needles,
        pal=dict(needle=(lin('#5e9438'), lin('#7fae48')), fresh=lin('#9aba5e'),
                 twig=lin('#a38d5f'), wood=lin('#6b5c4c')),
        angle=(1.25, 0.85), sec_gap=(0.035, 0.065), sec_len=(0.55, 1.12), gap=(0.04, 0.07),
        ratio=0.42, orders=2, droop=(0.30, 0.60), strand_gap=(0.05, 0.09),
        side_len=(0.06, 0.16), tip_bare=0.40, tip_grow=0.34, tip_gap=(0.28, 0.40),
        tip_elev=(0.45, 0.85), thick=0.7, gain=1.3, strand=0.35,
    ),
}


def spray(soup, k, rng, p, d, ln, order, pull, side=1, start=0.1, radius=None):
    """A shoot and everything that grows on it: side shoots alternating left
    and right in the sprig's plane, each a shorter spray of its own, down to
    `orders` deep."""
    pal = k['pal']
    pts = grow(p, d, ln, rng, steps=8 if ln > 0.2 else 4, pull=pull, wander=0.025)
    twig(soup, pts, radius or (0.0009 + 0.004 * ln) * k['thick'], 0.0007, pal['twig'], sides=5 if ln > 0.2 else 4)
    k['needles'](soup, pts, rng, pal, start=start)
    if order >= k['orders'] or ln < 0.06:
        return pts
    q = 0.05
    while q < 0.93:
        c, e = along(pts, [q])
        child = (k['ratio'] * ln * (1 - 0.6 * q) + 0.02) * rng.uniform(0.7, 1.25)
        spray(soup, k, rng, c[0], rot2(e[0], side * rng.uniform(0.65, 1.0)) + np.array([0, 0, rng.normal() * 0.12]),
              child, order + 1, e[0] * 0.3 + np.array([0, 0, -rng.uniform(*k['droop'])]), side=side, start=0.0)
        q += rng.uniform(*k['gap']) / ln
        side = -side
    return pts


def plate(sp, rng, L, W):
    """A bough from above: a woody axis, side branches alternating off it and
    shortening towards the tip, and the shoots on those."""
    k = SPECIES[sp]
    pal = k['pal']
    soup = Soup()
    main = grow((0, 0, 0), (rng.normal() * 0.04, 1, 0), L, rng, steps=14,
                pull=(rng.normal() * 0.15, 0, 0), wander=0.012)
    twig(soup, main, 0.006 * L * k['thick'], 0.0015, pal['wood'], sides=6)
    t = 0.08
    side = 1 if rng.random() < 0.5 else -1
    while t < 0.97:
        p, d = along(main, [t])
        p, d = p[0], d[0]
        ang = (k['angle'][0] + (k['angle'][1] - k['angle'][0]) * t) * rng.uniform(0.88, 1.12)
        shape = 0.7 + 0.3 * t / 0.3 if t < 0.3 else 1 - 0.62 * ((t - 0.3) / 0.7) ** 1.6
        ln = max(0.05, W / 2 / math.sin(ang) * shape * rng.uniform(*k['sec_len']))
        spray(soup, k, rng, p, rot2(d, side * ang) + np.array([0, 0, rng.normal() * 0.08]), ln, 1,
              d * 0.35 + np.array([0, 0, -rng.uniform(*k['droop'])]), side=side)
        # and the short shoots that sit on the axis itself between them
        if t > 0.25:
            spray(soup, k, rng, p, rot2(d, -side * rng.uniform(0.3, 0.8)) + np.array([0, 0, 0.3]),
                  rng.uniform(0.08, 0.2), 2, d * 0.3, side=-side, start=0.0)
        t += rng.uniform(*k['sec_gap']) / L
        side = -side
    k['needles'](soup, main, rng, pal, start=0.3)
    return soup


def curtain(sp, rng, W, Hh):
    """The branchlets that hang under a bough, from the side: strands of
    uneven length falling from the top edge, each with short side shoots."""
    k = SPECIES[sp]
    soup = Soup()
    x = -W / 2 + 0.03
    while x < W / 2 - 0.03:
        ln = Hh * (k['strand'] + (0.98 - k['strand']) * rng.random() ** 0.8)
        pal = k['pal']
        strand = grow((x, -rng.uniform(0.0, 0.07), rng.normal() * 0.04),
                      (rng.normal() * 0.15, -1, rng.normal() * 0.1), ln, rng,
                      steps=8, pull=(rng.normal() * 0.2, -0.4, 0), wander=0.03)
        twig(soup, strand, (0.002 + 0.002 * ln) * k['thick'], 0.0009, pal['twig'])
        k['needles'](soup, strand, rng, pal)
        q, s2 = 0.02, 1 if rng.random() < 0.5 else -1
        while q < 0.93:
            c, e = along(strand, [q])
            spray(soup, k, rng, c[0], rot2(e[0], s2 * rng.uniform(0.4, 0.8)) + np.array([0, 0, rng.normal() * 0.25]),
                  rng.uniform(*k['side_len']) * (1 - 0.5 * q), 2, (0, -0.35, 0), side=s2, start=0.0)
            q += rng.uniform(*k['gap']) * 1.2 / ln
            s2 = -s2
        x += rng.uniform(*k['strand_gap'])
    return soup


def tip(sp, rng, W, Hh):
    """The top of the tree: the leader and the last few whorls under it,
    their branches climbing, the longest at the bottom."""
    k = SPECIES[sp]
    pal = k['pal']
    soup = Soup()
    leader = grow((0, 0, 0), (0, 1, 0), Hh * 0.985, rng, steps=10, pull=(rng.normal() * 0.05, 0, 0), wander=0.008)
    twig(soup, leader, 0.014 * k['thick'], 0.003, pal['wood'], sides=6)
    k['needles'](soup, leader, rng, pal, start=0.5)
    y = Hh - k['tip_bare']
    while y > 0.06:
        p, _ = along(leader, [y / Hh])
        ln = min(W * 0.55, 0.16 + k['tip_grow'] * (Hh - y))
        count = 5 if sp == 'spruce' else 4
        phase = rng.random() * TAU
        for j in range(count):
            a = phase + j * TAU / count + rng.normal() * 0.2
            el = rng.uniform(*k['tip_elev'])
            d0 = np.array([math.cos(a) * math.cos(el), math.sin(el), math.sin(a) * math.cos(el)])
            spray(soup, k, rng, p[0], d0, ln * rng.uniform(0.8, 1.1), 1, (0, 0.25, 0))
        y -= rng.uniform(*k['tip_gap'])
    return soup


def sprig_materials():
    def albedo(nodes, links):
        col = nodes.new('ShaderNodeAttribute')
        col.attribute_name = 'col'
        ao = nodes.new('ShaderNodeAmbientOcclusion')
        ao.samples = 4
        ao.inputs['Distance'].default_value = 0.06
        # Only part of the occlusion goes into the picture: the tree's own
        # per-vertex occlusion and the game's lighting darken it again.
        lift = nodes.new('ShaderNodeMapRange')
        lift.inputs['To Min'].default_value = 0.3
        links.new(ao.outputs['AO'], lift.inputs['Value'])
        mul = nodes.new('ShaderNodeVectorMath')
        mul.operation = 'SCALE'
        links.new(col.outputs['Color'], mul.inputs[0])
        links.new(lift.outputs['Result'], mul.inputs['Scale'])
        return mul.outputs['Vector'], None

    def height(nodes, links):
        geo = nodes.new('ShaderNodeNewGeometry')
        sep = nodes.new('ShaderNodeSeparateXYZ')
        links.new(geo.outputs['Position'], sep.inputs[0])
        # an emission cannot be negative, and a sprig sags below its plane
        add = nodes.new('ShaderNodeMath')
        add.inputs[1].default_value = 1.0
        links.new(sep.outputs['Z'], add.inputs[0])
        return add.outputs[0], None

    return emission_material('sprigAlbedo', albedo), emission_material('sprigHeight', height)


SEEDS = {name: 11 + 7 * i for i, name in enumerate(CELLS)}


def build_sprigs(tex_dir, tmp, draft, preview):
    W, H = ATLAS
    scene, cam = studio(6 if draft else 14)
    mat_a, mat_h = sprig_materials()
    colour = np.zeros((H, W, 3), dtype=np.float32)
    alpha = np.zeros((H, W), dtype=np.float32)
    normal = np.zeros((H, W, 3), dtype=np.float32)
    normal[..., 2] = 1.0
    ss = 1 if draft else 2
    for name, (x, y, w, h, mw) in CELLS.items():
        sp, kind = name.split('_')[0], name.split('_')[1]
        mh = mw * h / w
        pad = PAD * mw / w
        rng = np.random.default_rng(SEEDS[name])
        if kind == 'curtain':
            soup = curtain(sp, rng, mw - 2 * pad, mh - 2 * pad)
            lo, hi, centre = (-mw / 2 + pad, -(mh - 2 * pad)), (mw / 2 - pad, 0.0), (0.0, -mh / 2 + pad)
        else:
            soup = (tip(sp, rng, mw - 2 * pad, mh - 2 * pad) if kind == 'tip'
                    else plate(sp, rng, mh - 2 * pad, mw - 2 * pad))
            lo, hi, centre = (-mw / 2 + pad, 0.0), (mw / 2 - pad, mh - 2 * pad), (0.0, mh / 2 - pad)
        fitted = soup.fit((0.0, 0.0), lo, hi)
        ob = soup.object(name)
        print('%-18s %7d triangles, fitted x%.2f' % (name, sum(len(f) for f in soup.f), fitted), flush=True)
        cam.location = (centre[0], centre[1], 20.0)
        cam.rotation_euler = (0, 0, 0)
        cam.data.ortho_scale = max(mw, mh)
        ob.data.materials.append(mat_a)
        a = downsample(shoot(scene, os.path.join(tmp, name + '_a'), (w * ss, h * ss)), ss)
        ob.data.materials[0] = mat_h
        z = downsample(shoot(scene, os.path.join(tmp, name + '_h'), (w * ss, h * ss), samples=4), ss)
        scene.cycles.samples = 6 if draft else 14
        me = ob.data
        bpy.data.objects.remove(ob)
        bpy.data.meshes.remove(me)
        cover = a[..., 3]
        rgb = a[..., :3] / np.maximum(cover, 1e-4)[..., None]
        hgt = z[..., 0] / np.maximum(z[..., 3], 1e-4) - 1.0
        hgt = blur(fill(hgt[..., None], z[..., 3] > 0.3)[..., 0], 1.0)
        nrm = normal_from_height(hgt, mw / w, strength=0.8, max_slope=1.6)
        solid = smoothstep(0.1, 0.6, cover)[..., None]
        nrm = unit(nrm * solid + np.array([0.0, 0.0, 1.0]) * (1 - solid))
        r0 = H - y - h
        colour[r0:r0 + h, x:x + w] = rgb
        alpha[r0:r0 + h, x:x + w] = np.clip(cover * SPECIES[sp]['gain'], 0.0, 1.0)
        normal[r0:r0 + h, x:x + w] = nrm
    # A needle a millimetre wide on a four-millimetre texel is never quite
    # opaque; the gain above and this floor keep thin shoots from thinning
    # to nothing under an alpha test.
    mask = alpha > 0.08
    colour = fill(colour, mask)
    for sp, x in BARK_X.items():
        alb, hgt = bark(sp, BARK_W - 2 * GUT, H - 2 * GUT, np.random.default_rng(3))
        nrm = normal_from_height(hgt, 0.5 / (BARK_W - 2 * GUT), strength=1.0, wrap=True)
        wrap = ((GUT, GUT), (GUT, GUT), (0, 0))
        colour[:, x:x + BARK_W] = np.pad(alb, wrap, mode='wrap')
        normal[:, x:x + BARK_W] = np.pad(nrm, wrap, mode='wrap')
        alpha[:, x:x + BARK_W] = 1.0
    # Coverage in 32 steps compresses to a third of what 256 do, and no
    # alpha test can tell. It never reaches zero: the WebP encoder throws
    # away the colour of fully transparent texels, and the colour under
    # them is what the mip chain blends towards.
    a_out = np.maximum(np.round(alpha * 31) / 31, 1 / 255)
    rgba = np.concatenate([to_srgb(colour), a_out[..., None]], axis=2)
    size_a = save_image(os.path.join(tex_dir, 'sprigs-a.webp'), rgba, quality=90)
    size_n = save_image(os.path.join(tex_dir, 'sprigs-n.webp'), normal * 0.5 + 0.5, quality=90, data=True)
    print('sprigs-a.webp %d bytes, sprigs-n.webp %d bytes' % (size_a, size_n))
    if preview:
        save_image(os.path.join(preview, 'trees-sprigs-a.png'), over(rgba, (0.55, 0.6, 0.68)))
        save_image(os.path.join(preview, 'trees-sprigs-alpha.png'), np.repeat(a_out[..., None], 3, axis=2))
        save_image(os.path.join(preview, 'trees-sprigs-n.png'), normal * 0.5 + 0.5, data=True)


# ---------------------------------------------------------------------------
# A tree as triangles
# ---------------------------------------------------------------------------

BARK, BOUGH = 0, 1


class Mesh:
    def __init__(self):
        self.P, self.UV, self.UV1, self.SW, self.ROLE, self.FACE, self.T = [], [], [], [], [], [], []

    def vert(self, p, uv, sway, role, face, uv1=(0.0, 0.0)):
        self.P.append(np.asarray(p, dtype=float))
        self.UV.append(uv)
        self.UV1.append(uv1)
        self.SW.append(float(min(1.0, max(0.0, sway))))
        self.ROLE.append(role)
        self.FACE.append(np.asarray(face, dtype=float))
        return len(self.P) - 1

    def quad(self, a, b, c, d):
        self.T += [(a, b, c), (a, c, d)]


def yaw(v, a):
    c, s = math.cos(a), math.sin(a)
    return np.array([v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c])


class Branch:
    """A limb's centre line: it leaves the trunk at elevation `e0`, sags by
    `sag` over its first half and lifts by `rise` towards its tip (radians),
    curling sideways by `curl`."""
    STEPS = 10

    def __init__(self, root, out, L, e0, sag, rise, curl, f, y):
        pts = [np.asarray(root, dtype=float)]
        for i in range(self.STEPS):
            t = (i + 0.5) / self.STEPS
            e = e0 - sag * float(smoothstep(0.0, 0.55, t)) + rise * float(smoothstep(0.45, 1.0, t))
            o = yaw(out, curl * t)
            pts.append(pts[-1] + (o * math.cos(e) + UP * math.sin(e)) * (L / self.STEPS))
        self.pts = np.array(pts)
        self.out, self.L, self.f, self.y = out, L, f, y

    def at(self, t):
        x = t * self.STEPS
        if x >= self.STEPS:
            d = unit(self.pts[-1] - self.pts[-2])
            return self.pts[-1] + d * ((t - 1) * self.L), d
        i = int(max(0.0, x))
        fr = max(0.0, x) - i
        return self.pts[i] * (1 - fr) + self.pts[i + 1] * fr, unit(self.pts[i + 1] - self.pts[i])


class Tree:
    def __init__(self, name, species, H, r_bh, seed, lean=0.01):
        self.name, self.species, self.H, self.r_bh = name, species, H, r_bh
        self.rng = rng = np.random.default_rng(seed)
        self.m = Mesh()
        self.branches = []
        self.Lmax = 1.0
        a, b = rng.random() * TAU, rng.random() * TAU
        off = np.array([math.cos(a), 0, math.sin(a)]) * H * lean
        wob = np.array([math.cos(b), 0, math.sin(b)]) * H * 0.004
        phase = rng.random() * TAU
        self.flare = (rng.random(4) * TAU, np.array([0.5, 0.35, 0.3, 0.2]))

        def at(y):
            # the squares keep the foot of the trunk plumb over the origin
            f = max(0.0, y / H)
            bend = off * f * f + wob * math.sin(f * 3 * math.pi + phase) * min(1.0, f * 4) ** 2
            return np.array([bend[0], y, bend[2]])
        self.at = at

    def radius(self, y, a=None):
        """The trunk's radius: tapering above breast height, swelling into
        the root flare below it, and lobed by the buttress roots at the
        ground."""
        yy = max(y, 0.0)
        r = max(0.012, self.r_bh * max(0.0, (self.H - yy) / (self.H - 1.3)) ** 0.9)
        r *= 1 + 0.7 * math.exp(-yy / 0.30) + (0.25 * -y if y < 0 else 0.0)
        if a is not None:
            ph, amp = self.flare
            lobes = sum(w * math.cos((k + 2) * a + p) for k, (p, w) in enumerate(zip(ph, amp)))
            r *= 1 + 0.2 * math.exp(-yy / 0.25) * lobes
        return r

    def trunk_sway(self, y):
        return 0.22 * (max(0.0, y) / self.H) ** 2

    def sway(self, br, t, extra=0.0):
        base = self.trunk_sway(br.y)
        bend = min(1.0, max(0.0, t)) ** 1.3 * (0.45 + 0.55 * br.L / self.Lmax)
        return min(1.0, base + (1 - base) * bend + extra)


def trunk(tree, plan):
    """The trunk as stacked bands. `plan` is [(height, sides)]: where the
    side count halves, the band below it is stitched 2:1. The bark strip
    wraps four times round the trunk and once every TILE_M up it, so every
    band carries its own vertices and the texture never runs backwards
    across a seam."""
    m = tree.m
    u0, v0, u1, v1 = bark_uv(tree.species)
    panel_m = TAU * tree.r_bh / 4

    def ring(y, sides, v):
        centre = tree.at(y)
        per = sides // 4
        out = []
        for p in range(4):
            row = []
            for j in range(per + 1):
                a = (p * per + j) / sides * TAU
                radial = np.array([math.cos(a), 0.0, math.sin(a)])
                row.append(m.vert(centre + radial * tree.radius(y, a),
                                  (u0 + (u1 - u0) * j / per, v0 + (v1 - v0) * v),
                                  tree.trunk_sway(y), BARK, radial,
                                  uv1=(p + j / per, (y + 0.6) / panel_m)))
            out.append(row)
        return out

    for (ya, sa), (yb, sb) in zip(plan, plan[1:]):
        base = math.floor((ya + 0.6) / TILE_M + 1e-6) * TILE_M - 0.6
        lo = ring(ya, sa, (ya - base) / TILE_M)
        hi = ring(yb, sb, min(1.0, (yb - base) / TILE_M))
        for p in range(4):
            if sa == sb:
                for j in range(sa // 4):
                    m.quad(lo[p][j], lo[p][j + 1], hi[p][j + 1], hi[p][j])
            else:
                for j in range(sb // 4):
                    m.T += [(lo[p][2 * j], lo[p][2 * j + 1], hi[p][j]),
                            (lo[p][2 * j + 1], lo[p][2 * j + 2], hi[p][j + 1]),
                            (lo[p][2 * j + 1], hi[p][j + 1], hi[p][j])]


def trunk_plan(H, keep8):
    """Sixteen sides where a rider passes at arm's length, eight to
    `keep8` metres, four above, with a ring at every turn of the bark."""
    plan = [(-0.6, 16), (0.0, 16), (0.12, 16), (0.33, 16), (0.75, 16), (1.5, 16), (2.6, 16)]
    y = -0.6 + TILE_M
    while y < H - 0.5:
        plan.append((y, 8 if y < keep8 else 4))
        y += TILE_M
    plan.append((H - 0.05, 4))
    return plan


def limb(tree, br, ts, radii, sides=3):
    """Bark along a branch: a ring at every `ts` with a positive radius, a
    point where the radius is zero."""
    m = tree.m
    u0, v0, u1, v1 = bark_uv(tree.species)
    rings, dist, prev = [], 0.0, None
    for t, r in zip(ts, radii):
        p, d = br.at(t)
        if prev is not None:
            dist += float(np.linalg.norm(p - prev))
        prev = p
        v = v0 + min(0.999, dist / TILE_M) * (v1 - v0)
        sw = tree.sway(br, t)
        if r <= 0:
            rings.append([m.vert(p, ((u0 + u1) / 2, v), sw, BARK, d)])
            continue
        s = unit(np.cross(d, UP))
        u = np.cross(s, d)
        ring = []
        for j in range(sides + 1):
            a = j / sides * TAU
            radial = s * math.cos(a) + u * math.sin(a)
            ring.append(m.vert(p + radial * r, (u0 + (u1 - u0) * j / sides, v), sw, BARK, radial,
                               uv1=(j / sides, dist / (TAU * tree.r_bh / 4))))
        rings.append(ring)
    for A, B in zip(rings, rings[1:]):
        for j in range(sides):
            if len(B) == 1:
                m.T.append((A[j], A[j + 1], B[0]))
            else:
                m.quad(A[j], A[j + 1], B[j + 1], B[j])


def ridge(tree, br, t0, t1, rows, cell, width, fold, lift=0.0, flip=False):
    """A bough along a limb: a strip from `t0` to `t1` creased down the limb
    with both sides falling away by `fold` radians, which is how a spruce
    or larch bough hangs — and what makes it more than a line from the
    side."""
    m = tree.m
    u0, v0, u1, v1 = cell_uv(cell)
    if flip:
        u0, u1 = u1, u0
    prev = None
    hw = width / 2
    cf, sf = math.cos(fold), math.sin(fold)
    for r in range(rows + 1):
        t = t0 + (t1 - t0) * r / rows
        c, d = br.at(t)
        s = np.cross(d, UP)
        s = unit(s) if np.linalg.norm(s) > 1e-3 else unit(np.cross(br.out, UP))
        nu = np.cross(s, d)
        c = c + nu * lift
        sw = tree.sway(br, t)
        v = v0 + (v1 - v0) * r / rows
        row = [m.vert(c - s * hw * cf - nu * hw * sf, (u0, v), sw + 0.06, BOUGH, nu * cf - s * sf),
               m.vert(c, ((u0 + u1) / 2, v), sw, BOUGH, nu),
               m.vert(c + s * hw * cf - nu * hw * sf, (u1, v), sw + 0.06, BOUGH, nu * cf + s * sf)]
        if prev:
            m.quad(prev[0], prev[1], row[1], row[0])
            m.quad(prev[1], prev[2], row[2], row[1])
        prev = row


def fronds(tree, br, rng, cells, droop, t0=0.2, spacing=0.45):
    """A limb's side boughs, one card each: they leave the limb alternately
    left and right, pointing forward, longest a third of the way out, every
    one sagging and rolled a little differently. A whole bough on one big
    card is a flat sheet from anywhere near it; a dozen small ones at their
    own angles are a bough."""
    m = tree.m
    L = br.L
    mw, mh = cell_size(cells[0])
    widest = 0.42 * L + 0.35
    n = max(2, int(round(L * (0.95 - t0) / spacing)))
    side = 1 if rng.random() < 0.5 else -1
    for i in range(n):
        t = t0 + (0.95 - t0) * (i + rng.uniform(0.2, 0.8)) / n
        c, d = br.at(t)
        s = unit(np.cross(d, UP))
        shape = 0.55 + 0.45 * t / 0.3 if t < 0.3 else 1 - 0.75 * ((t - 0.3) / 0.7) ** 1.2
        phi = lerp(1.05, 0.65, t) * rng.uniform(0.85, 1.15)
        ln = max(0.45, widest / 2 / math.sin(phi) * shape) * rng.uniform(0.85, 1.15)
        g = unit(d * math.cos(phi) + s * side * math.sin(phi) - UP * rng.uniform(*droop))
        across = unit(np.cross(UP, g))
        nu = np.cross(g, across)
        # rolled so that the edge away from the limb hangs lower
        roll = rng.normal() * 0.3 + 0.25 * side * (1 if float(across @ s) > 0 else -1)
        across = across * math.cos(roll) - nu * math.sin(roll)
        w = ln * mw / mh * rng.uniform(1.0, 1.25)
        root = c - g * 0.04 * ln + UP * rng.uniform(0.0, 0.05)
        end = root + g * ln - UP * ln * rng.uniform(0.03, 0.14)
        face = np.cross(across, end - root)
        u0, v0, u1, v1 = cell_uv(cells[int(rng.random() < 0.5)])
        if rng.random() < 0.5:
            u0, u1 = u1, u0
        sw = tree.sway(br, t)
        m.quad(m.vert(root - across * w / 2, (u0, v0), sw, BOUGH, face), m.vert(root + across * w / 2, (u1, v0), sw, BOUGH, face),
               m.vert(end + across * w / 2, (u1, v1), sw + 0.14, BOUGH, face),
               m.vert(end - across * w / 2, (u0, v1), sw + 0.14, BOUGH, face))
        side = -side


def hang(tree, a, b, drop, cell, sway_a, sway_b, flip=False):
    """A curtain: its top edge from `a` to `b`, falling by `drop`."""
    m = tree.m
    u0, v0, u1, v1 = cell_uv(cell)
    if flip:
        u0, u1 = u1, u0
    face = unit(np.cross(b - a, drop))
    m.quad(m.vert(a, (u0, v1), sway_a, BOUGH, face), m.vert(b, (u1, v1), sway_b, BOUGH, face),
           m.vert(b + drop, (u1, v0), sway_b + 0.1, BOUGH, face),
           m.vert(a + drop, (u0, v0), sway_a + 0.1, BOUGH, face))


def cross_hang(tree, br, t, width, rng, cell, lift=0.04):
    """A curtain across the limb, facing out of the crown: from outside the
    tree these are its surface."""
    c, d = br.at(t)
    s = unit(np.cross(d, UP))
    dh = unit(np.array([d[0], 0.0, d[2]]))
    a = rng.uniform(-0.35, 0.35)
    wdir = unit(s * math.cos(a) + dh * math.sin(a))
    mw, mh = cell_size(cell)
    h = mh * width / mw * rng.uniform(0.85, 1.15)
    sw = tree.sway(br, t)
    top = c + UP * lift
    hang(tree, top - wdir * width / 2, top + wdir * width / 2, -UP * h + dh * h * rng.uniform(0.05, 0.3),
         cell, sw, sw, flip=rng.random() < 0.5)


def along_hang(tree, br, t0, t1, rng, cell, roll=0.3):
    """A curtain under the limb, along it: what the limb looks like from
    the side."""
    a, _ = br.at(t0)
    b, d = br.at(t1)
    s = unit(np.cross(d, UP))
    mw, mh = cell_size(cell)
    h = min(1.2, mh * float(np.linalg.norm(b - a)) / mw * rng.uniform(0.8, 1.05))
    r = rng.uniform(-roll, roll)
    hang(tree, a - UP * 0.03, b - UP * 0.03, -UP * h * math.cos(r) + s * h * math.sin(r), cell,
         tree.sway(br, t0), tree.sway(br, t1), flip=rng.random() < 0.5)


def crown_tip(tree, scale=1.0, cards=3):
    """The leader: cards standing through the top of the stem."""
    sp = tree.species
    mw, mh = cell_size(sp + '_tip')
    w, h = mw * scale, mh * scale
    u0, v0, u1, v1 = cell_uv(sp + '_tip')
    m = tree.m
    phase = tree.rng.random() * TAU
    for k in range(cards):
        a = phase + k * math.pi / cards
        s = np.array([math.cos(a), 0.0, math.sin(a)])
        face = np.array([-math.sin(a), 0.0, math.cos(a)])
        lo, hi = tree.at(tree.H - h), tree.at(tree.H)
        sw0, sw1 = tree.trunk_sway(tree.H - h) + 0.15, 0.6
        m.quad(m.vert(lo - s * w / 2, (u0, v0), sw0, BOUGH, face), m.vert(lo + s * w / 2, (u1, v0), sw0, BOUGH, face),
               m.vert(hi + s * w / 2, (u1, v1), sw1, BOUGH, face), m.vert(hi - s * w / 2, (u0, v1), sw1, BOUGH, face))


def stubs(tree, y0, y1, gap, rng):
    """Dead branches on a forest-grown stem: the stand's shade killed them,
    their needles and twigs are long gone, and the stubs stay for decades."""
    y = y0
    while y < y1:
        for _ in range(1 + int(rng.random() < 0.5)):
            a = rng.random() * TAU
            out = np.array([math.cos(a), 0.0, math.sin(a)])
            L = rng.uniform(0.35, 1.5)
            root = tree.at(y) + out * tree.radius(y) * 0.6
            br = Branch(root, out, L, rng.uniform(-0.5, 0.05), rng.uniform(0.0, 0.3), 0.0, rng.normal() * 0.3, 0.0, y)
            r0 = 0.011 + 0.008 * L
            if L > 0.9:
                limb(tree, br, [0.0, 0.55, 1.0], [r0, r0 * 0.6, 0.0])
            else:
                limb(tree, br, [0.0, 1.0], [r0, 0.0])
        y += gap * rng.uniform(0.6, 1.5)


# ---------------------------------------------------------------------------
# The two species
# ---------------------------------------------------------------------------

def lerp(a, b, t):
    return a + (b - a) * min(1.0, max(0.0, t))


def spruce(name, seed, H, forest):
    """Norway spruce, Picea abies. A straight stem and a cone: limbs in
    whorls, the low ones leaving the stem sagging and turning up again at
    the tip, the top ones climbing; every limb a bough whose branchlets
    hang. Open-grown it is green nearly to the ground; in the stand the
    lower half of the stem is bare but for dead stubs."""
    tree = Tree(name, 'spruce', H, 0.20 if forest else 0.215, seed)
    rng = tree.rng
    trunk(tree, trunk_plan(H, 12.5))
    tree.trunk_verts = len(tree.m.P)
    base = 9.4 if forest else 1.5
    reach = 2.7 if forest else 3.6
    a = rng.random() * TAU
    light = np.array([math.cos(a), 0.0, math.sin(a)])
    asym = rng.uniform(0.12, 0.25)
    top = H - 1.3
    y = base
    while y < top:
        f = (y - base) / (top - base)
        if forest:
            prof = lerp(0.45, 1.0, f / 0.22) * (1 - f) ** 0.75
        else:
            prof = lerp(0.84, 1.0, f / 0.1) * (1 - f) ** 0.78
        R = reach * prof + 0.25
        count = 5 if f < 0.55 else 4
        phase = rng.random() * TAU
        for b in range(count):
            az = phase + b * TAU / count + rng.normal() * 0.22
            out = np.array([math.cos(az), 0.0, math.sin(az)])
            if rng.random() < (0.13 if forest else 0.08) * (1.4 - f):
                continue
            L = R * rng.uniform(0.82, 1.12) * (1 + asym * float(out @ light))
            yy = y + rng.uniform(-0.25, 0.25)
            tree.branches.append(Branch(
                tree.at(yy) + out * tree.radius(yy) * 0.6, out, L,
                lerp(-0.30, 0.75, f ** 1.3) + rng.normal() * 0.11,
                lerp(0.40, 0.0, f * 1.25), lerp(0.75, 0.15, f), rng.normal() * 0.15, f, yy))
        y += lerp(0.88, 0.62, f) * rng.uniform(0.85, 1.15)
    tree.Lmax = max(br.L for br in tree.branches)
    if forest:
        stubs(tree, 2.2, base + 0.6, 0.55, rng)
    for br in tree.branches:
        L = br.L
        r0 = 0.008 + 0.006 * L
        if L > 2.2:
            limb(tree, br, [0.0, 0.4, 0.85], [r0, r0 * 0.6, 0.0])
        else:
            limb(tree, br, [0.0, 0.8], [r0, 0.0])
        ab = ('a', 'b') if rng.random() < 0.5 else ('b', 'a')
        fold = rng.uniform(0.35, 0.65) * lerp(1.0, 0.7, br.f)
        cells = ('spruce_plate_a', 'spruce_plate_b')
        mw, mh = cell_size(cells[0])
        wide = 0.42 * L + 0.35
        if L > 0.9:
            fronds(tree, br, rng, cells, (lerp(0.35, 0.12, br.f), lerp(0.8, 0.4, br.f)), spacing=0.5)
        # the end of the bough: one more, along the limb, creased
        end = min(L * 0.95, 0.34 * L + 0.3)
        ridge(tree, br, 1.06 - end / L, 1.06, 1, cells[int(rng.random() < 0.5)], end * mw / mh * rng.uniform(1.0, 1.2), fold)
        # what hangs under it: along the limb from the stem out, and across it
        along_hang(tree, br, 0.04, 0.6 if L > 2.0 else 0.97, rng, 'spruce_curtain_' + ab[1])
        if L > 2.0:
            along_hang(tree, br, 0.5, 0.99, rng, 'spruce_curtain_' + ab[0])
        cross_hang(tree, br, 0.82, min(1.7, wide * rng.uniform(0.85, 1.05)), rng, 'spruce_curtain_' + ab[0])
        if L > 2.4:
            cross_hang(tree, br, 0.5, min(1.7, wide * rng.uniform(0.85, 1.05)), rng, 'spruce_curtain_' + ab[1])
    crown_tip(tree)
    return tree


def larch(name, seed, H, forest):
    """European larch, Larix decidua. Lighter in every way: fewer limbs,
    unevenly long, level or a little dropped and swept up at the tip, with
    thin branchlets hanging from them in strings — so the stem, the limbs
    and the sky all show through the crown."""
    tree = Tree(name, 'larch', H, 0.21 if forest else 0.23, seed, lean=0.014)
    rng = tree.rng
    trunk(tree, trunk_plan(H, 17.0))
    tree.trunk_verts = len(tree.m.P)
    base = 10.5 if forest else 4.6
    reach = 3.1 if forest else 4.1
    a = rng.random() * TAU
    light = np.array([math.cos(a), 0.0, math.sin(a)])
    asym = rng.uniform(0.15, 0.3)
    top = H - 1.5
    y = base
    while y < top:
        f = (y - base) / (top - base)
        prof = lerp(0.7, 1.0, f / 0.15) * (1 - f) ** 0.72
        R = reach * prof + 0.3
        count = 4 if f < 0.6 else 3
        phase = rng.random() * TAU
        for b in range(count):
            az = phase + b * TAU / count + rng.normal() * 0.35
            out = np.array([math.cos(az), 0.0, math.sin(az)])
            if rng.random() < 0.16:
                continue
            L = R * rng.uniform(0.6, 1.25) * (1 + asym * float(out @ light))
            yy = y + rng.normal() * 0.12
            tree.branches.append(Branch(
                tree.at(yy) + out * tree.radius(yy) * 0.6, out, L,
                lerp(-0.14, 0.7, f ** 1.2) + rng.normal() * 0.1,
                lerp(0.30, 0.05, f), lerp(0.95, 0.35, f), rng.normal() * 0.3, f, yy))
        y += lerp(0.95, 0.60, f) * rng.uniform(0.8, 1.2)
    tree.Lmax = max(br.L for br in tree.branches)
    stubs(tree, 3.0 if forest else 2.6, base + 0.4, 0.8 if forest else 1.1, rng)
    for br in tree.branches:
        L = br.L
        r0 = 0.009 + 0.007 * L
        if L > 2.0:
            limb(tree, br, [0.0, 0.45, 0.8, 1.0], [r0, r0 * 0.62, r0 * 0.32, 0.0])
        else:
            limb(tree, br, [0.0, 0.55, 1.0], [r0, r0 * 0.5, 0.0])
        ab = ('a', 'b') if rng.random() < 0.5 else ('b', 'a')
        fold = rng.uniform(0.35, 0.7)
        if L < 1.3 or br.f > 0.85:
            mw, mh = cell_size('larch_small')
            ridge(tree, br, 0.08, 1.06, 1, 'larch_small', mw / mh * L * rng.uniform(1.0, 1.3), fold)
            if br.f < 0.95:
                cross_hang(tree, br, 0.65, min(1.3, L * 1.1), rng, 'larch_curtain_' + ab[0])
            continue
        cells = ('larch_plate_a', 'larch_plate_b')
        mw, mh = cell_size(cells[0])
        fronds(tree, br, rng, cells, (0.3, 0.7), t0=0.25, spacing=0.55)
        end = 0.34 * L + 0.25
        ridge(tree, br, 1.06 - end / L, 1.06, 1, cells[int(rng.random() < 0.5)], end * mw / mh * rng.uniform(1.0, 1.2), fold)
        along_hang(tree, br, 0.22, 0.95, rng, 'larch_curtain_' + ab[1])
        cross_hang(tree, br, 0.62, min(1.7, (0.42 * L + 0.35) * rng.uniform(0.8, 1.05)), rng, 'larch_curtain_' + ab[0])
        if L > 2.0:
            along_hang(tree, br, 0.5, 1.0, rng, 'larch_curtain_' + ab[0], roll=0.6)
    crown_tip(tree, scale=1.1, cards=2)
    return tree


def simplify(tree):
    """The same tree in under three hundred triangles, for forty metres and
    beyond: a five-sided stem and one curtain per limb. From that far a
    bough is its hanging branchlets, a dark band with a ragged lower edge,
    so the cards are the curtains and the flat fronds are dropped. A
    curtain along a limb is a line when the limb points at the eye, so
    every other limb hangs its curtain across instead, facing out of the
    crown."""
    lod = Tree(tree.name, tree.species, tree.H, tree.r_bh, 0)
    lod.at, lod.flare, lod.Lmax = tree.at, tree.flare, tree.Lmax
    m = lod.m
    sp = tree.species
    u0, v0, u1, v1 = bark_uv(sp)
    H = tree.H
    base = min(br.y for br in tree.branches)
    heights = [-0.6, 0.5, max(2.5, base), base + (H - base) * 0.5, H - 0.05]
    rings = []
    for y in heights:
        centre = tree.at(y)
        r = tree.radius(y) * (1.25 if y < 0 else 1.0)
        ring = []
        for j in range(6):
            a = j / 5 * TAU
            radial = np.array([math.cos(a), 0.0, math.sin(a)])
            # the whole stem in one turn of the bark: at this distance it is a few pixels wide
            ring.append(m.vert(centre + radial * r, (u0 + (u1 - u0) * j / 5, v0 + (v1 - v0) * (y + 0.6) / (H + 0.6)),
                               tree.trunk_sway(y), BARK, radial, uv1=(j / 5 * 4, (y + 0.6) / (TAU * tree.r_bh / 4))))
        rings.append(ring)
    for A, B in zip(rings, rings[1:]):
        for j in range(5):
            m.quad(A[j], A[j + 1], B[j + 1], B[j])
    rng = np.random.default_rng(17)
    quota = (300 - len(m.T) - 4) // 2
    brs = tree.branches
    first = [brs[int(i * len(brs) / quota)] for i in range(quota)] if len(brs) > quota else brs
    jobs = [(br, i % 2) for i, br in enumerate(first)]
    # what is left of the budget gives limbs their other curtain, spread up the crown
    spare = min(quota - len(jobs), len(first))
    jobs += [(first[int(i * len(first) / spare)], 1 - int(i * len(first) / spare) % 2) for i in range(spare)]
    # fewer cards than curtains: each is bigger; where cards overlap (two a
    # limb) they hide one another less than area says, hence the steeper power
    share = 1.5 * len(brs) / len(jobs)
    grow_ = share ** (0.5 if share > 1 else 0.8) * LOD1_GAIN[sp]
    for br, across in jobs:
        L = br.L
        cell = sp + ('_curtain_a' if rng.random() < 0.5 else '_curtain_b')
        mw, mh = cell_size(cell)
        if not across:
            a, _ = br.at(0.03)
            b, d = br.at(1.0)
            s = unit(np.cross(d, UP))
            h = min(1.5, (0.24 * L + 0.42) * grow_)
            r = rng.uniform(-0.45, 0.45)
            top = UP * 0.12 * h
            drop = (-UP * math.cos(r) + s * math.sin(r)) * h
            sa, sb = lod.sway(br, 0.03), lod.sway(br, 1.0)
        else:
            c, d = br.at(0.66)
            dh = unit(np.array([d[0], 0.0, d[2]]))
            yw = rng.normal() * 0.3
            wdir = unit(np.cross(dh, UP) * math.cos(yw) + dh * math.sin(yw))
            w = min(2.9, (0.66 * L + 0.5) * grow_)
            h = min(1.5, w * mh / mw * 1.15)
            # never level: a row of level top edges is a stack of planks
            tilt = UP * rng.normal() * 0.1 * w
            a, b = c - wdir * w / 2 + tilt, c + wdir * w / 2 - tilt
            top = UP * 0.2 * h
            drop = (-UP + dh * rng.uniform(0.05, 0.3)) * h
            sa = sb = lod.sway(br, 0.66)
        hang(lod, a + top, b + top, drop, cell, sa, sb, flip=rng.random() < 0.5)
    lod.rng = np.random.default_rng(23)
    crown_tip(lod, scale=1.1 if sp == 'larch' else 1.0, cards=2)
    return lod


# How much bigger a LOD1 curtain is than the ones it stands for. One card
# replaces a dozen; these are set by comparing the two stages' coverage at
# sixty metres in tests/pages/trees.html.
LOD1_GAIN = {'spruce': 1.0, 'larch': 0.93}


# ---------------------------------------------------------------------------
# Normals, occlusion, and the arrays that go into the file
# ---------------------------------------------------------------------------

def _hemisphere(n=20):
    golden = math.pi * (3 - math.sqrt(5))
    out = []
    for i in range(n):
        y = 1 - (i + 0.5) / n
        r = math.sqrt(max(0.0, 1 - y * y))
        out.append(Vector((math.cos(i * golden) * r, math.sqrt(y), math.sin(i * golden) * r)).normalized())
    return out


def finish(tree, crown_base, shade_from=None):
    """Turn a tree's mesh into arrays: windings, normals, occlusion.

    Bark gets its true smooth normals. A bough card gets the direction out
    of the crown, bent a little towards the way the card itself faces: lit
    by that, a crown shades as one rounded mass with boughs on it, where
    true normals would light every card as the flat sheet it is.

    Occlusion is how much of the sky each corner sees through the rest of
    the tree, by casting rays through it (a card stops a little over half
    of what reaches it); only so much of it is kept that the shaded side of
    a crown is dark green under a blue sky, not black. `shade_from` gives the reduced tree the full
    tree's occlusion instead, so the two stages are the same brightness."""
    m = tree.m
    P = np.array(m.P)
    T = np.array(m.T)
    role = np.array(m.ROLE)
    F = np.array(m.FACE)
    H = tree.H
    fn = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    tri_bark = role[T[:, 0]] == BARK
    flip = tri_bark & ((fn * F[T].sum(axis=1)).sum(axis=1) < 0)
    T[flip] = T[flip][:, [0, 2, 1]]
    fn[flip] *= -1
    N = np.zeros_like(P)
    _, inv = np.unique(np.round(P * 2000).astype(np.int64), axis=0, return_inverse=True)
    inv = inv.ravel()
    acc = np.zeros((inv.max() + 1, 3))
    for k in range(3):
        np.add.at(acc, inv[T[tri_bark, k]], fn[tri_bark])
    is_bark = role == BARK
    welded = acc[inv]
    N[is_bark] = unit(np.where(np.linalg.norm(welded[is_bark], axis=1, keepdims=True) > 1e-9, welded[is_bark], F[is_bark]))
    axis = np.array([tree.at(y) for y in P[:, 1]])
    radial = P - axis
    radial[:, 1] = 0.0
    rlen = np.linalg.norm(radial, axis=1)
    rdir = radial / np.maximum(rlen, 1e-6)[:, None]
    f = np.clip((P[:, 1] - crown_base) / (H - crown_base), 0.0, 1.0)
    out = unit(rdir * smoothstep(0.05, 0.6, rlen)[:, None] + UP[None] * (0.3 + 0.9 * f ** 2)[:, None])
    face = unit(F)
    face = np.where(((face * out).sum(axis=1) < 0)[:, None], -face, face)
    N[~is_bark] = unit(out * 0.72 + face * 0.42)[~is_bark]

    if shade_from is None:
        bvh = BVHTree.FromPolygons([tuple(p) for p in P], [tuple(int(i) for i in t) for t in T])
        stop = np.where(tri_bark, 1.0, 0.55)
        dirs = _hemisphere()
        up = Vector((0, 1, 0))
        reach = 0.3 * H
        ao = np.empty(len(P))
        for i in range(len(P)):
            a = Vector(N[i] if is_bark[i] else out[i]) + up * 0.5
            rot = up.rotation_difference(a.normalized())
            p = Vector(P[i])
            dark = 0.0
            for d in dirs:
                d = rot @ d
                o, through, left = p + d * 0.06, 1.0, reach
                for _ in range(3):
                    hit = bvh.ray_cast(o, d, left)
                    if hit[0] is None:
                        break
                    through *= 1 - stop[hit[2]]
                    left -= hit[3] + 0.03
                    if left <= 0 or through < 0.05:
                        break
                    o = hit[0] + d * 0.03
                dark += 1 - through
            ao[i] = dark / len(dirs)
        ao = np.clip(1.0 - np.where(is_bark, 0.5, 0.62) * ao, 0.4, 1.0) * (0.86 + 0.14 * np.clip(P[:, 1] / H, 0.0, 1.0))
        # The stem takes one value per ring: whichever limb happens to leave
        # it beside a vertex would otherwise paint a dark stripe down a
        # sixteen-sided trunk.
        stem = np.arange(len(P)) < tree.trunk_verts
        for y in np.unique(np.round(P[stem, 1], 3)):
            ring = stem & (np.abs(P[:, 1] - y) < 2e-3)
            ao[ring] = ao[ring].mean()
    else:
        src = shade_from
        pick = np.nonzero(src['role'] == BOUGH)[0]
        kd = KDTree(len(pick))
        for j, i in enumerate(pick):
            kd.insert(Vector(src['P'][i]), j)
        kd.balance()
        ao = np.empty(len(P))
        for i in range(len(P)):
            near = kd.find_range(Vector(P[i]), 1.6) or [kd.find(Vector(P[i]))]
            got = [src['ao'][pick[j]] for _, j, _ in near]
            # one curtain stands for the lit outside of a bough as well as its inside
            ao[i] = 0.5 * float(np.mean(got)) + 0.5 * float(np.max(got))
        stem = np.arange(len(src['P'])) < src['trunk_verts']
        ao[is_bark] = np.interp(P[is_bark, 1], *np.array(sorted(zip(src['P'][stem, 1], src['ao'][stem]))).T)
    return dict(P=P, N=N, UV=np.array(m.UV), UV1=np.array(m.UV1), sway=np.array(m.SW), ao=ao, role=role, T=T,
                trunk_verts=getattr(tree, 'trunk_verts', 0))


def primitives(mesh):
    prims = []
    for r, name in ((BARK, 'bark'), (BOUGH, 'boughs')):
        tris = mesh['T'][mesh['role'][mesh['T'][:, 0]] == r]
        used = np.unique(tris)
        remap = np.zeros(len(mesh['P']), dtype=np.int64)
        remap[used] = np.arange(len(used))
        attrs = {'POSITION': mesh['P'][used], 'NORMAL': mesh['N'][used], 'TEXCOORD_0': flip_v(mesh['UV'][used])}
        if r == BARK:
            attrs['TEXCOORD_1'] = mesh['UV1'][used]
        attrs['_SWAY'] = mesh['sway'][used]
        attrs['_AO'] = mesh['ao'][used]
        prims.append({'role': name, 'attributes': attrs, 'index': remap[tris]})
    return prims


def flip_v(uv):
    """glTF's v runs down the image; the tables above run up it."""
    out = uv.copy()
    out[:, 1] = 1.0 - out[:, 1]
    return out


# ---------------------------------------------------------------------------
# Impostors
# ---------------------------------------------------------------------------

IMPOSTOR = dict(
    cols=8, rows=4, cell=[256, 512],
    # A cell is 12.8 m across at 5 cm a texel. Seen from 10 degrees up, 25.6 m
    # of picture holds 25.6 / cos(10 deg) of standing tree, so that is how
    # tall the upright card showing it has to be.
    metres=[12.8, round(25.6 / math.cos(math.radians(10.0)), 4)],
    origin=[0.5, 0.05],          # where the foot of the trunk is in a cell, from its bottom left
    elevation=10.0,
    # Column c is the tree seen from bearing c * 45 degrees: the camera
    # stands at (sin b, cos b) in the tree's (x, z), so column 0 looks north
    # from the south, column 2 looks west from the east; image-right is
    # (cos b, -sin b).
    azimuthStep=45.0,
)


def B(p):
    """Game space to Blender's."""
    return Vector((p[0], -p[2], p[1]))


def tree_object(name, mesh):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(B(p)) for p in mesh['P']], [], [tuple(int(i) for i in t) for t in mesh['T']])
    uv = me.uv_layers.new(name='UVMap')
    loops = np.empty(len(me.loops), dtype=np.int32)
    me.loops.foreach_get('vertex_index', loops)
    uv.data.foreach_set('uv', mesh['UV'][loops].astype(np.float32).ravel())
    me.attributes.new('_AO', 'FLOAT', 'POINT').data.foreach_set('value', mesh['ao'].astype(np.float32))
    me.attributes.new('bent', 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', mesh['N'].astype(np.float32).ravel())
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def impostor_materials(atlas_path):
    img = bpy.data.images.load(atlas_path, check_existing=False)
    img.alpha_mode = 'STRAIGHT'

    def cover(nodes, links, tex):
        # the atlas's alpha floor (see build_sprigs) is not foliage
        cut = nodes.new('ShaderNodeMapRange')
        cut.inputs['From Min'].default_value = 0.12
        cut.inputs['From Max'].default_value = 0.45
        links.new(tex.outputs['Alpha'], cut.inputs['Value'])
        return cut.outputs['Result']

    def texture(nodes):
        tex = nodes.new('ShaderNodeTexImage')
        tex.image = img
        tex.interpolation = 'Linear'
        return tex

    def albedo(nodes, links):
        tex = texture(nodes)
        ao = nodes.new('ShaderNodeAttribute')
        ao.attribute_name = '_AO'
        mul = nodes.new('ShaderNodeVectorMath')
        mul.operation = 'SCALE'
        links.new(tex.outputs['Color'], mul.inputs[0])
        links.new(ao.outputs['Fac'], mul.inputs['Scale'])
        return mul.outputs['Vector'], cover(nodes, links, tex)

    def bent(nodes, links):
        tex = texture(nodes)
        n = nodes.new('ShaderNodeAttribute')
        n.attribute_name = 'bent'
        enc = nodes.new('ShaderNodeVectorMath')
        enc.operation = 'MULTIPLY_ADD'
        enc.inputs[1].default_value = (0.5, 0.5, 0.5)
        enc.inputs[2].default_value = (0.5, 0.5, 0.5)
        links.new(n.outputs['Vector'], enc.inputs[0])
        return enc.outputs['Vector'], cover(nodes, links, tex)

    return emission_material('impostorAlbedo', albedo), emission_material('impostorBent', bent)


def bake_impostors(meshes, tex_dir, tmp, draft, preview):
    """Every tree from eight bearings. Each render holds the tree twice,
    side by side: once emitting its colour times its occlusion, once its
    shading normals — two atlases from one pass over the scene."""
    cols, rows = IMPOSTOR['cols'], IMPOSTOR['rows']
    cw, ch = IMPOSTOR['cell']
    wm = IMPOSTOR['metres'][0]
    hm = wm * ch / cw                       # camera-space height of a cell
    el = math.radians(IMPOSTOR['elevation'])
    scene, cam = studio(6 if draft else 20)
    ss = 1 if draft else 2
    mat_a, mat_n = impostor_materials(os.path.join(tex_dir, 'sprigs-a.webp'))
    W, H = cols * cw, rows * ch
    colour = np.zeros((H, W, 3), dtype=np.float32)
    alpha = np.zeros((H, W), dtype=np.float32)
    normal = np.zeros((H, W, 3), dtype=np.float32)
    aim = np.array([0.0, (0.5 - IMPOSTOR['origin'][1]) * hm / math.cos(el), 0.0])
    for row, (name, mesh) in enumerate(meshes.items()):
        ob_a = tree_object(name + '_a', mesh)
        ob_a.data.materials.append(mat_a)
        ob_n = tree_object(name + '_n', mesh)
        ob_n.data.materials.append(mat_n)
        for col in range(cols):
            b = math.radians(col * IMPOSTOR['azimuthStep'])
            d = np.array([math.sin(b) * math.cos(el), math.sin(el), math.cos(b) * math.cos(el)])
            right = np.array([math.cos(b), 0.0, -math.sin(b)])
            ob_n.location = B(right * wm)
            cam.location = B(aim + d * 150.0 + right * wm / 2)
            cam.rotation_euler = B(-d).to_track_quat('-Z', 'Y').to_euler()
            cam.data.ortho_scale = max(2 * wm, hm)
            bpy.context.view_layer.update()
            assert Vector(cam.matrix_world.col[0][:3]).dot(B(right)) > 0.999, 'image-right is not the card'
            px = shoot(scene, os.path.join(tmp, '%s_%d' % (name, col)), (2 * cw * ss, ch * ss))
            px = downsample(px, ss)
            a, n = px[:, :cw], px[:, cw:]
            cover = a[..., 3]
            r0, x = H - (row + 1) * ch, col * cw
            colour[r0:r0 + ch, x:x + cw] = a[..., :3] / np.maximum(cover, 1e-4)[..., None]
            alpha[r0:r0 + ch, x:x + cw] = cover
            vec = n[..., :3] / np.maximum(n[..., 3:4], 1e-4) * 2 - 1
            normal[r0:r0 + ch, x:x + cw] = np.where(n[..., 3:4] > 0.05, unit(vec), 0.0)
            print('impostor %s %d/8' % (name, col + 1), flush=True)
        for ob in (ob_a, ob_n):
            me = ob.data
            bpy.data.objects.remove(ob)
            bpy.data.meshes.remove(me)
    mask = alpha > 0.1
    colour = fill(colour, mask)
    normal = unit(fill(normal, mask) + np.array([0.0, 1e-3, 0.0]))
    a_out = np.maximum(np.round(np.clip(alpha, 0, 1) * 31) / 31, 1 / 255)
    rgba = np.concatenate([to_srgb(colour), a_out[..., None]], axis=2)
    for quality in (88, 82, 76, 70):
        size_a = save_image(os.path.join(tex_dir, 'impostors-a.webp'), rgba, quality=quality)
        if size_a <= 1_150_000:
            break
    size_n = save_image(os.path.join(tex_dir, 'impostors-n.webp'), normal * 0.5 + 0.5, quality=88, data=True)
    print('impostors-a.webp %d bytes (q%d), impostors-n.webp %d bytes' % (size_a, quality, size_n))
    if preview:
        save_image(os.path.join(preview, 'trees-impostors-a.png'), over(rgba, (0.55, 0.6, 0.68)))
        save_image(os.path.join(preview, 'trees-impostors-n.png'), normal * 0.5 + 0.5, data=True)


# ---------------------------------------------------------------------------
# The four trees
# ---------------------------------------------------------------------------

TREES = [
    ('spruce_a', lambda: spruce('spruce_a', 5, 22.0, False)),
    ('spruce_b', lambda: spruce('spruce_b', 9, 22.0, True)),
    ('larch_a', lambda: larch('larch_a', 14, 24.0, False)),
    ('larch_b', lambda: larch('larch_b', 21, 24.0, True)),
]


def build_trees():
    """→ (glb nodes, {name: finished LOD0 arrays})."""
    nodes, full = [], {}
    for row, (name, make) in enumerate(TREES):
        tree = make()
        boughs = np.array(tree.m.P)[np.array(tree.m.ROLE) == BOUGH]
        crown_base = float(np.percentile(boughs[:, 1], 2))
        m0 = finish(tree, crown_base)
        m1 = finish(simplify(tree), crown_base, shade_from=m0)
        full[name] = m0
        reach = np.linalg.norm(boughs[:, [0, 2]], axis=1)
        extras = {
            'species': tree.species,
            'height': round(float(m0['P'][:, 1].max()), 3),
            'crownRadius': round(float(np.percentile(reach, 98)), 3),
            'crownBase': round(crown_base, 3),
            'trunkRadius': round(tree.radius(1.3), 4),
            'impostor': row,
            'impostorLayout': IMPOSTOR,
            'barkTile': [0.5, round(TILE_M, 4)],
        }
        for lod, mesh in (('lod0', m0), ('lod1', m1)):
            nodes.append({'name': 'tree_%s_%s' % (name, lod), 'extras': extras, 'prims': primitives(mesh)})
            print('tree_%s_%s  %5d triangles  %5d vertices' % (name, lod, len(mesh['T']), len(mesh['P'])))
        print('   ', {k: v for k, v in extras.items() if k != 'impostorLayout'}, '%d limbs' % len(tree.branches))
    return nodes, full


if __name__ == '__main__' and '--' in sys.argv:
    args = sys.argv[sys.argv.index('--') + 1:]
    out = args[args.index('--out') + 1]
    preview = args[args.index('--preview') + 1] if '--preview' in args else None
    stages = args[args.index('--stage') + 1].split(',') if '--stage' in args else ['sprigs', 'trees', 'impostors']
    draft = '--draft' in args
    tex = os.path.normpath(os.path.join(out, '..', 'textures', 'tree'))
    for d in (out, tex, preview):
        if d:
            os.makedirs(d, exist_ok=True)
    # A factory-startup session opens on a cube, a camera and a lamp.
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob)
    tmp = bpy.app.tempdir
    if 'sprigs' in stages:
        build_sprigs(tex, tmp, draft, preview)
    nodes, full = build_trees()
    if 'trees' in stages:
        print('trees.glb %d bytes' % write_glb(os.path.join(out, 'trees.glb'), nodes))
    if 'impostors' in stages:
        bake_impostors(full, tex, tmp, draft, preview)
