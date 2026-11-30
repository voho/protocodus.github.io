import base64
import json
import math
import os
import random
import struct
import bpy
import bmesh
from mathutils import Vector, Matrix


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_bmesh():
    return bmesh.new()


def compute_ao(bm):
    """Compute cavity and height ambient occlusion per vertex."""
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.normal_update()

    zs = [v.co.z for v in bm.verts]
    z_min = min(zs) if zs else 0.0
    z_max = max(zs) if zs else 1.0
    z_span = max(1e-4, z_max - z_min)

    ao = {}
    for v in bm.verts:
        concav = 0.0
        n_count = 0
        for e in v.link_edges:
            other = e.other_vert(v)
            d = other.co - v.co
            dl = d.length
            if dl > 1e-5:
                concav += max(-0.22, min(1.0, (d / dl).dot(v.normal)))
                n_count += 1
        avg_concav = concav / max(1, n_count)
        base_ao = 1.0 - max(0.0, avg_concav) * 0.46
        height_ao = 0.76 + 0.24 * min(1.0, max(0.0, (v.co.z - z_min) / (z_span * 0.40)))
        ao[v] = max(0.42, min(1.04, base_ao * height_ao))
    return ao


def add_box(bm, center, size, bevel=0.0, bevel_segs=1, color=(0.8, 0.8, 0.8), layer=None):
    sx, sy, sz = size
    mat = Matrix.Translation(center) @ Matrix.Diagonal((sx, sy, sz, 1.0))
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    verts = ret["verts"]
    faces = list({f for v in verts for f in v.link_faces})
    edges = list({e for v in verts for e in v.link_edges})
    if bevel > 0.0:
        bret = bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=bevel,
            segments=bevel_segs,
            affect='EDGES',
            clamp_overlap=True,
        )
        faces = [f for f in faces if f.is_valid] + list(bret.get("faces", []))
        for v in bret.get("verts", []):
            if v.is_valid:
                for f in v.link_faces:
                    if f.is_valid and f not in faces:
                        faces.append(f)
    if layer is not None:
        for f in faces:
            if not f.is_valid:
                continue
            for loop in f.loops:
                loop[layer] = (*color, 1.0)
    return faces


def add_oriented_box(bm, mat, bevel=0.0, color=(0.8, 0.8, 0.8), layer=None):
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    verts = ret["verts"]
    faces = list({f for v in verts for f in v.link_faces})
    edges = list({e for v in verts for e in v.link_edges})
    if bevel > 0.0:
        bret = bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=bevel,
            segments=1,
            affect='EDGES',
            clamp_overlap=True,
        )
        faces = [f for f in faces if f.is_valid] + list(bret.get("faces", []))
        for v in bret.get("verts", []):
            if v.is_valid:
                for f in v.link_faces:
                    if f.is_valid and f not in faces:
                        faces.append(f)
    if layer is not None:
        for f in faces:
            if not f.is_valid:
                continue
            for loop in f.loops:
                loop[layer] = (*color, 1.0)
    return faces


def add_cylinder(bm, a, b, r0, r1, segs=10, color=(0.6, 0.5, 0.4), end_color=None, layer=None):
    va = Vector(a)
    vb = Vector(b)
    axis = vb - va
    length = axis.length
    if length < 1e-5:
        return []
    mid = (va + vb) * 0.5
    quat = Vector((0, 0, 1)).rotation_difference(axis.normalized())
    mat = Matrix.Translation(mid) @ quat.to_matrix().to_4x4()
    ret = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segs,
        radius1=r0,
        radius2=r1,
        depth=length,
        matrix=mat,
    )
    verts = ret["verts"]
    faces = list({f for v in verts for f in v.link_faces})
    if layer is not None:
        ax_n = axis.normalized()
        for f in faces:
            is_cap = abs(f.normal.dot(ax_n)) > 0.82
            col = end_color if (end_color is not None and is_cap) else color
            for loop in f.loops:
                loop[layer] = (*col, 1.0)
    return faces


def set_face_color(faces, layer, color):
    for f in faces:
        if not f.is_valid:
            continue
        for loop in f.loops:
            loop[layer] = (*color, 1.0)


def build_delineator_post():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    # Concrete soil collar (-0.06 .. +0.05)
    add_box(bm, (0, 0, -0.015), (0.155, 0.125, 0.11), bevel=0.014, color=(0.41, 0.40, 0.37), layer=col_layer)

    # Molded white trapezoidal Czech roadside delineator bollard
    rings_spec = [
        (0.03, 0.062, 0.048, 0.045, (0.76, 0.74, 0.68)),
        (0.18, 0.061, 0.047, 0.044, (0.84, 0.82, 0.76)),
        (0.49, 0.060, 0.046, 0.042, (0.86, 0.84, 0.78)),
        (0.51, 0.060, 0.046, 0.042, (0.14, 0.15, 0.15)),
        (0.69, 0.058, 0.045, 0.040, (0.14, 0.15, 0.15)),
        (0.71, 0.058, 0.045, 0.040, (0.87, 0.85, 0.79)),
        (0.86, 0.056, 0.043, 0.038, (0.85, 0.83, 0.77)),
    ]
    rings = []
    for z, w0, w1, d, _col in rings_spec:
        z_back = z + (0.04 if z > 0.84 else 0.0)
        rings.append([
            bm.verts.new((-w0, -d, z)),
            bm.verts.new((w0, -d, z)),
            bm.verts.new((w1, d, z_back)),
            bm.verts.new((-w1, d, z_back)),
        ])

    for r_idx in range(len(rings) - 1):
        r0 = rings[r_idx]
        r1 = rings[r_idx + 1]
        col = rings_spec[r_idx][4]
        for i in range(4):
            j = (i + 1) % 4
            f = bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
            set_face_color([f], col_layer, col)

    f_cap = bm.faces.new((rings[-1][0], rings[-1][1], rings[-1][2], rings[-1][3]))
    set_face_color([f_cap], col_layer, (0.78, 0.76, 0.70))

    # Molded dark reflector bezel frames + bright reflective prisms
    add_box(bm, (0, -0.041, 0.60), (0.098, 0.010, 0.092), bevel=0.004, color=(0.10, 0.11, 0.11), layer=col_layer)
    add_box(bm, (0, -0.045, 0.60), (0.084, 0.010, 0.076), bevel=0.003, color=(0.98, 0.43, 0.08), layer=col_layer)
    for sx in (-0.021, 0.021):
        add_box(bm, (sx, 0.041, 0.60), (0.032, 0.010, 0.082), bevel=0.003, color=(0.10, 0.11, 0.11), layer=col_layer)
        add_box(bm, (sx, 0.044, 0.60), (0.022, 0.008, 0.068), bevel=0.002, color=(0.95, 0.95, 0.92), layer=col_layer)
    return bm, col_layer


def build_trail_post_roof():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    stone = (0.50, 0.48, 0.42)
    iron = (0.18, 0.19, 0.21)
    oak = (0.40, 0.27, 0.18)
    oak_dark = (0.33, 0.22, 0.14)
    shingle = (0.44, 0.22, 0.15)
    shingle_alt = (0.37, 0.19, 0.13)

    # Chamfered sandstone plinth + galvanized iron post shoe collar + bolts
    add_box(bm, (0, 0, 0.09), (0.32, 0.32, 0.26), bevel=0.025, color=stone, layer=col_layer)
    add_box(bm, (0, 0, 0.25), (0.24, 0.24, 0.12), bevel=0.018, color=(0.56, 0.53, 0.46), layer=col_layer)
    add_box(bm, (0, 0, 0.36), (0.175, 0.175, 0.14), bevel=0.008, color=iron, layer=col_layer)

    # Heavy chamfered oak upright post + mortised collar
    add_box(bm, (0, 0, 1.94), (0.150, 0.150, 3.32), bevel=0.018, color=oak, layer=col_layer)
    add_box(bm, (0, 0, 3.35), (0.13, 0.68, 0.105), bevel=0.012, color=oak_dark, layer=col_layer)
    add_box(bm, (0, 0, 3.04), (0.17, 0.17, 0.065), bevel=0.008, color=iron, layer=col_layer)

    # Diagonal knee braces
    add_cylinder(bm, (0, 0.04, 3.04), (0, 0.31, 3.35), 0.042, 0.040, segs=8, color=oak_dark, layer=col_layer)
    add_cylinder(bm, (0, -0.04, 3.04), (0, -0.31, 3.35), 0.042, 0.040, segs=8, color=oak_dark, layer=col_layer)

    # Exposed gable fascia rafters
    for sx in (-0.49, 0.49):
        for s in (-1, 1):
            mat = (
                Matrix.Translation((sx, s * 0.26, 3.50))
                @ Matrix.Rotation(s * 0.54, 4, 'X')
                @ Matrix.Diagonal((0.055, 0.62, 0.075, 1.0))
            )
            add_oriented_box(bm, mat, bevel=0.008, color=oak_dark, layer=col_layer)

    # Layered overlapping wood/tile shingle courses on both pitched slopes
    for s in (-1, 1):
        slope = s * 0.54
        # Sub-roof deck
        mat_deck = (
            Matrix.Translation((0, s * 0.25, 3.545))
            @ Matrix.Rotation(slope, 4, 'X')
            @ Matrix.Diagonal((1.06, 0.60, 0.045, 1.0))
        )
        add_oriented_box(bm, mat_deck, bevel=0.006, color=oak_dark, layer=col_layer)
        # 2 stepped overlapping shingle courses
        for ci, off_along in enumerate((-0.14, 0.14)):
            dy = s * (0.25 + off_along * math.cos(0.54))
            dz = 3.585 - off_along * math.sin(0.54) + ci * 0.010
            mat_sh = (
                Matrix.Translation((0, dy, dz))
                @ Matrix.Rotation(slope - s * 0.05, 4, 'X')
                @ Matrix.Diagonal((1.10, 0.32, 0.036, 1.0))
            )
            add_oriented_box(bm, mat_sh, bevel=0.006, color=shingle if ci == 0 else shingle_alt, layer=col_layer)

    # Chamfered ridge cap beam
    add_box(bm, (0, 0, 3.73), (1.14, 0.14, 0.09), bevel=0.022, color=(0.30, 0.16, 0.11), layer=col_layer)
    return bm, col_layer


def build_gantry_tower():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    concrete = (0.49, 0.48, 0.44)
    steel = (0.76, 0.78, 0.80)
    dark_steel = (0.26, 0.28, 0.30)

    # Concrete pier pad + 4 anchor bolt bosses + base flange plate
    add_box(bm, (0, 0, 0.09), (0.64, 0.64, 0.28), bevel=0.035, color=concrete, layer=col_layer)
    add_box(bm, (0, 0, 0.25), (0.48, 0.48, 0.042), bevel=0.008, color=dark_steel, layer=col_layer)
    for bx in (-0.19, 0.19):
        for by in (-0.19, 0.19):
            add_cylinder(bm, (bx, by, 0.26), (bx, by, 0.30), 0.024, 0.022, segs=6, color=steel, layer=col_layer)

    # 4 corner tubular galvanized steel chords (8-sided smooth!)
    offs = [(-0.15, -0.15), (0.15, -0.15), (0.15, 0.15), (-0.15, 0.15)]
    for ox, oy in offs:
        add_cylinder(bm, (ox, oy, 0.26), (ox, oy, 4.75), 0.026, 0.026, segs=8, color=steel, layer=col_layer)

    # Mid-height bolted truss splice plates
    for ox, oy in offs:
        add_cylinder(bm, (ox, oy, 2.50), (ox, oy, 2.58), 0.038, 0.038, segs=8, color=dark_steel, layer=col_layer)

    # Horizontal & diagonal tubular truss lacings every 0.65m
    levels = [0.42 + i * 0.62 for i in range(8)]
    for li, z0 in enumerate(levels):
        for i in range(4):
            ax, ay = offs[i]
            bx, by = offs[(i + 1) % 4]
            add_cylinder(bm, (ax, ay, z0), (bx, by, z0), 0.014, 0.014, segs=6, color=dark_steel, layer=col_layer)
            if li + 1 < len(levels):
                z1 = levels[li + 1]
                p0, p1 = ((ax, ay, z0), (bx, by, z1)) if (li % 2 == 0) else ((bx, by, z0), (ax, ay, z1))
                add_cylinder(bm, p0, p1, 0.012, 0.012, segs=6, color=steel, layer=col_layer)

    # Top head saddle & mounting plate
    add_box(bm, (0, 0, 4.76), (0.42, 0.42, 0.065), bevel=0.012, color=dark_steel, layer=col_layer)
    return bm, col_layer


def build_gantry_beam():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    # Unit-span truss beam along X (-0.5..+0.5) scaled horizontally by ~9.4m
    steel = (0.78, 0.80, 0.82)
    dark = (0.24, 0.26, 0.28)
    fascia = (0.14, 0.16, 0.18)
    banner_red = (0.74, 0.14, 0.13)
    visor_col = (0.09, 0.10, 0.11)
    lamp_red = (0.86, 0.14, 0.10)

    chords = [(-0.15, -0.22), (0.15, -0.22), (0.15, 0.22), (-0.15, 0.22)]
    for oy, oz in chords:
        add_cylinder(bm, (-0.5, oy, oz), (0.5, oy, oz), 0.023, 0.023, segs=8, color=steel, layer=col_layer)

    n_bays = 8
    for bi in range(n_bays + 1):
        x0 = -0.5 + bi / n_bays
        for i in range(4):
            y0, z0 = chords[i]
            y1, z1 = chords[(i + 1) % 4]
            add_cylinder(bm, (x0, y0, z0), (x0, y1, z1), 0.012, 0.012, segs=6, color=dark, layer=col_layer)
        if bi < n_bays:
            x1 = -0.5 + (bi + 1) / n_bays
            for i in range(4):
                y0, z0 = chords[i]
                y1, z1 = chords[(i + 1) % 4]
                p0, p1 = ((x0, y0, z0), (x1, y1, z1)) if (bi % 2 == 0) else ((x1, y0, z0), (x0, y1, z1))
                add_cylinder(bm, p0, p1, 0.011, 0.011, segs=6, color=steel, layer=col_layer)

    # End mounting flanges
    for ex in (-0.492, 0.492):
        add_box(bm, (ex, 0.0, 0.0), (0.016, 0.38, 0.50), bevel=0.004, color=dark, layer=col_layer)

    # Front & rear rally timing fascia board with trim rails
    for sy in (-0.185, 0.185):
        add_box(bm, (0, sy, 0.0), (0.80, 0.03, 0.36), bevel=0.005, color=fascia, layer=col_layer)
        add_box(bm, (0, sy + (0.018 if sy > 0 else -0.018), 0.155), (0.78, 0.012, 0.045), bevel=0.002, color=banner_red, layer=col_layer)
        add_box(bm, (0, sy + (0.018 if sy > 0 else -0.018), -0.155), (0.78, 0.012, 0.045), bevel=0.002, color=banner_red, layer=col_layer)

    # 5 FIA-style rally start-light pods along center of fascia (scaled X -> true ~0.22m housings)
    for li in range(5):
        lx = (li - 2) * 0.052
        for side_y in (-1, 1):
            py = side_y * 0.21
            add_box(bm, (lx, py, 0.01), (0.022, 0.045, 0.22), bevel=0.003, color=visor_col, layer=col_layer)
            add_box(bm, (lx, py + side_y * 0.036, 0.105), (0.022, 0.055, 0.032), bevel=0.002, color=visor_col, layer=col_layer)
            add_box(bm, (lx, py + side_y * 0.022, 0.0), (0.015, 0.016, 0.13), bevel=0.002, color=lamp_red, layer=col_layer)
    return bm, col_layer


def build_gantry_flag():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    steel = (0.62, 0.65, 0.68)
    dark_steel = (0.20, 0.22, 0.24)
    white = (0.93, 0.91, 0.85)
    black = (0.12, 0.13, 0.14)

    # Clamped steel bracket collar at tower + horizontal boom arm at z = 3.16m
    add_box(bm, (0.0, 0.0, 3.16), (0.24, 0.22, 0.065), bevel=0.008, color=dark_steel, layer=col_layer)
    add_box(bm, (0.0, 0.0, 2.58), (0.24, 0.22, 0.055), bevel=0.008, color=dark_steel, layer=col_layer)
    add_cylinder(bm, (0.08, 0.0, 3.16), (1.02, 0.0, 3.16), 0.018, 0.014, segs=8, color=steel, layer=col_layer)
    add_cylinder(bm, (1.02, 0.0, 3.16), (1.06, 0.0, 3.16), 0.025, 0.010, segs=8, color=dark_steel, layer=col_layer)

    # Subdivided waving 5x3 checkered cloth grid (double-sided thin volume with ripple)
    nx, nz = 10, 6
    x0, x1 = 0.12, 0.98
    z0, z1 = 2.58, 3.13
    thick = 0.012
    grid_front = []
    grid_back = []
    for iz in range(nz + 1):
        row_f = []
        row_b = []
        vz = iz / nz
        z = z0 + vz * (z1 - z0)
        sag = 0.025 * math.sin(vz * math.pi) * (1.0 - vz * 0.4)
        for ix in range(nx + 1):
            ux = ix / nx
            x = x0 + ux * (x1 - x0)
            wave = (0.052 * math.sin(ux * 5.2 + vz * 1.4) + 0.018 * math.cos(ux * 9.5)) * (ux ** 0.85)
            # Slope normals slightly at wave crest
            dz = -0.015 * ux * (1.0 - vz)
            row_f.append(bm.verts.new((x, wave - thick * 0.5, z + dz - sag * 0.25)))
            row_b.append(bm.verts.new((x, wave + thick * 0.5, z + dz - sag * 0.25)))
        grid_front.append(row_f)
        grid_back.append(row_b)

    for iz in range(nz):
        cell_z = iz // 2
        for ix in range(nx):
            cell_x = ix // 2
            col = black if (cell_x + cell_z) % 2 else white
            f1 = bm.faces.new((grid_front[iz][ix], grid_front[iz][ix + 1], grid_front[iz + 1][ix + 1], grid_front[iz + 1][ix]))
            f2 = bm.faces.new((grid_back[iz][ix + 1], grid_back[iz][ix], grid_back[iz + 1][ix], grid_back[iz + 1][ix + 1]))
            set_face_color([f1, f2], col_layer, col)

    # Close edges of banner
    for ix in range(nx):
        col_top = black if (ix // 2 + 2) % 2 else white
        col_bot = black if (ix // 2) % 2 else white
        fb = bm.faces.new((grid_front[0][ix + 1], grid_front[0][ix], grid_back[0][ix], grid_back[0][ix + 1]))
        ft = bm.faces.new((grid_front[nz][ix], grid_front[nz][ix + 1], grid_back[nz][ix + 1], grid_back[nz][ix]))
        set_face_color([fb], col_layer, col_bot)
        set_face_color([ft], col_layer, col_top)
    for iz in range(nz):
        col_l = black if (iz // 2) % 2 else white
        col_r = black if (4 + iz // 2) % 2 else white
        fl = bm.faces.new((grid_front[iz][0], grid_front[iz + 1][0], grid_back[iz + 1][0], grid_back[iz][0]))
        fr = bm.faces.new((grid_front[iz + 1][nx], grid_front[iz][nx], grid_back[iz][nx], grid_back[iz + 1][nx]))
        set_face_color([fl], col_layer, col_l)
        set_face_color([fr], col_layer, col_r)
    return bm, col_layer


def build_wayside_shrine():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    stone_warm = (0.72, 0.64, 0.51)
    stone_dark = (0.52, 0.47, 0.40)
    moss_tint = (0.43, 0.46, 0.33)
    iron = (0.16, 0.17, 0.19)

    # Stepped Baroque sandstone plinth + recessed panel pedestal
    add_box(bm, (0, 0, 0.08), (0.90, 0.90, 0.28), bevel=0.03, color=moss_tint, layer=col_layer)
    add_box(bm, (0, 0, 0.30), (0.68, 0.68, 0.20), bevel=0.024, color=stone_dark, layer=col_layer)
    add_box(bm, (0, 0, 0.50), (0.54, 0.54, 0.24), bevel=0.020, color=stone_warm, layer=col_layer)
    add_box(bm, (0, 0, 0.64), (0.60, 0.60, 0.08), bevel=0.016, color=stone_dark, layer=col_layer)

    # Tapered 10-sided fluted sandstone shaft + moulded collar ring
    add_cylinder(bm, (0, 0, 0.67), (0, 0, 2.04), 0.205, 0.162, segs=10, color=stone_warm, layer=col_layer)
    add_cylinder(bm, (0, 0, 1.98), (0, 0, 2.06), 0.205, 0.215, segs=10, color=stone_dark, layer=col_layer)

    # Moulded necking & corbeled cornice slab
    add_box(bm, (0, 0, 2.13), (0.54, 0.54, 0.13), bevel=0.022, color=stone_dark, layer=col_layer)

    # Lantern chapel block with recessed arched alcoves on all 4 faces
    add_box(bm, (0, 0, 2.47), (0.46, 0.46, 0.56), bevel=0.024, color=stone_warm, layer=col_layer)
    for (ox, oy, sx, sy) in [
        (0, -0.222, 0.23, 0.035),
        (0, 0.222, 0.23, 0.035),
        (-0.222, 0, 0.035, 0.23),
        (0.222, 0, 0.035, 0.23),
    ]:
        add_box(bm, (ox, oy, 2.46), (sx, sy, 0.34), bevel=0.008, color=(0.24, 0.21, 0.18), layer=col_layer)
        # Small stone sill under each niche
        add_box(bm, (ox * 1.04, oy * 1.04, 2.28), (sx + 0.05, sy + 0.05, 0.04), bevel=0.006, color=stone_dark, layer=col_layer)

    # Eaves cornice + pyramidal tiled cap + stone orb finial
    add_box(bm, (0, 0, 2.80), (0.58, 0.58, 0.11), bevel=0.02, color=stone_dark, layer=col_layer)
    add_cylinder(bm, (0, 0, 2.85), (0, 0, 3.24), 0.34, 0.048, segs=4, color=(0.49, 0.32, 0.22), layer=col_layer)
    add_cylinder(bm, (0, 0, 3.22), (0, 0, 3.30), 0.055, 0.035, segs=8, color=stone_warm, layer=col_layer)

    # Wrought iron Bohemian cross with crosslet bar tips
    add_cylinder(bm, (0, 0, 3.28), (0, 0, 3.74), 0.018, 0.013, segs=6, color=iron, layer=col_layer)
    add_cylinder(bm, (-0.15, 0, 3.58), (0.15, 0, 3.58), 0.014, 0.014, segs=6, color=iron, layer=col_layer)
    add_cylinder(bm, (-0.15, 0, 3.53), (-0.15, 0, 3.63), 0.012, 0.012, segs=6, color=iron, layer=col_layer)
    add_cylinder(bm, (0.15, 0, 3.53), (0.15, 0, 3.63), 0.012, 0.012, segs=6, color=iron, layer=col_layer)
    add_cylinder(bm, (-0.05, 0, 3.71), (0.05, 0, 3.71), 0.011, 0.011, segs=6, color=iron, layer=col_layer)
    return bm, col_layer


def build_wood_stack():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")
    rng = random.Random(4201)

    bark = (0.31, 0.23, 0.17)
    bark_alt = (0.37, 0.28, 0.20)
    cut_end = (0.78, 0.65, 0.46)

    # Bottom sleeper skids resting along X
    for y_skid in (-0.65, 0.65):
        add_cylinder(bm, (-1.25, y_skid, 0.06), (1.25, y_skid, 0.06), 0.078, 0.075, segs=8, color=bark, end_color=cut_end, layer=col_layer)

    def face(verts, tint):
        for loop in bm.faces.new(verts).loops:
            loop[col_layer] = (*tint, 1.0)

    # The bark follows the taper and slight bow of each stem. Cut ends have
    # a dark bark rim and lighter sapwood around an off-centre heart.
    for ri, count in enumerate([7, 6, 5, 3]):
        for i in range(count):
            xc = (i - (count - 1) * 0.5) * 0.28 + (0.14 if ri == 3 else 0)
            zc = 0.25 + ri * 0.234
            radius = rng.uniform(0.125, 0.154)
            y0, y1 = -rng.uniform(0.96, 1.38), rng.uniform(0.98, 1.29)
            bow, phase = rng.uniform(-0.046, 0.046), rng.random() * math.tau
            segments = 11
            rings = []
            for y, dx, taper in [(y0, 0, 1.08), (0, bow, 1), (y1, -bow * 0.3, 0.91)]:
                ring = []
                for j in range(segments):
                    ang = phase + j * math.tau / segments
                    r = radius * taper * (1 + 0.052 * math.cos(ang * 3 + phase))
                    ring.append(bm.verts.new((xc + dx + r * math.cos(ang), y, zc + r * math.sin(ang))))
                rings.append(ring)
            for j in range(segments):
                k = (j + 1) % segments
                bark_light = rng.uniform(0.43, 1.12)
                tint = tuple(c * bark_light for c in bark)
                for a, b in zip(rings, rings[1:]):
                    face([a[j], b[j], b[k], a[k]], tint)
            for ring, dx, y in [(rings[0], 0, y0), (list(reversed(rings[-1])), -bow * 0.3, y1)]:
                center = Vector((xc + dx + bow * 0.41, y, zc + radius * 0.09))
                inner = [bm.verts.new(center.lerp(v.co, 0.87)) for v in ring]
                heart = [bm.verts.new(center.lerp(v.co, 0.58)) for v in ring]
                end_tone = rng.uniform(0.61, 0.96)
                for j in range(segments):
                    k = (j + 1) % segments
                    face([ring[j], ring[k], inner[k], inner[j]], bark_alt)
                    face([inner[j], inner[k], heart[k], heart[j]], tuple(c * end_tone for c in cut_end))
                face(heart, tuple(c * end_tone * 0.67 for c in cut_end))

    # Retaining timber stakes
    for sx in (-1.08, 1.08):
        for sy in (-0.42, 0.42):
            add_cylinder(bm, (sx, sy, -0.05), (sx * 1.03, sy, 1.04), 0.044, 0.034, segs=8, color=(0.35, 0.26, 0.18), end_color=cut_end, layer=col_layer)
    return bm, col_layer


def build_mossy_stump():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    bark_col = (0.29, 0.22, 0.16)
    moss_col = (0.27, 0.39, 0.20)
    heartwood = (0.58, 0.45, 0.30)
    sapwood = (0.72, 0.59, 0.40)

    rings = []
    n_rings = 7
    n_segs = 18
    heights = [-0.10, 0.04, 0.20, 0.40, 0.60, 0.74, 0.78]
    radii = [0.72, 0.51, 0.38, 0.33, 0.31, 0.30, 0.285]
    root_lobes = 5
    for ri, (z, base_r) in enumerate(zip(heights, radii)):
        flare = max(0.0, 1.0 - max(0.0, z) / 0.46) ** 1.45
        ring = []
        for si in range(n_segs):
            ang = (si / n_segs) * math.pi * 2.0
            root_wave = 0.5 + 0.5 * math.cos(ang * root_lobes + 0.4)
            flute = math.cos(ang * 10.0 + ri * 0.25) * 0.026
            r = base_r + flare * root_wave * 0.36 + flute
            z_mod = z + (0.045 * math.cos(ang + 0.6) if ri >= n_rings - 2 else 0.0)
            ring.append(bm.verts.new((math.cos(ang) * r, math.sin(ang) * r, z_mod)))
        rings.append(ring)

    for ri in range(n_rings - 1):
        r0 = rings[ri]
        r1 = rings[ri + 1]
        for si in range(n_segs):
            sj = (si + 1) % n_segs
            f = bm.faces.new((r0[si], r0[sj], r1[sj], r1[si]))
            if ri == n_rings - 2:
                col = sapwood
            else:
                col = moss_col if (ri <= 2 and (si + ri) % 3 == 0) else bark_col
            set_face_color([f], col_layer, col)

    # Multi-ring sawn stump top (sapwood -> heartwood)
    mid_ring = []
    for si in range(n_segs):
        ang = (si / n_segs) * math.pi * 2.0
        r = 0.16
        z_mod = heights[-1] + 0.022 * math.cos(ang + 0.6) - 0.008
        mid_ring.append(bm.verts.new((math.cos(ang) * r, math.sin(ang) * r, z_mod)))
    top_center = bm.verts.new((0.0, 0.0, heights[-1] - 0.015))
    top_ring = rings[-1]
    for si in range(n_segs):
        sj = (si + 1) % n_segs
        f1 = bm.faces.new((top_ring[si], top_ring[sj], mid_ring[sj], mid_ring[si]))
        f2 = bm.faces.new((mid_ring[si], mid_ring[sj], top_center))
        set_face_color([f1], col_layer, sapwood)
        set_face_color([f2], col_layer, heartwood)
    return bm, col_layer


def build_fallen_log():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    bark_col = (0.30, 0.23, 0.17)
    moss_col = (0.27, 0.40, 0.20)
    cut_col = (0.68, 0.54, 0.37)

    n_len = 12
    n_segs = 12
    rings = []
    for li in range(n_len):
        t = li / (n_len - 1)
        x = (t - 0.5) * 3.15
        root_flare = 0.075 * max(0.0, 1.0 - t * 4.0) ** 2
        r_base = 0.24 * (1.0 - 0.30 * t) + root_flare
        y_off = 0.10 * math.sin(t * math.pi * 1.1)
        z_off = 0.16 + 0.045 * math.sin(t * math.pi)
        ring = []
        for si in range(n_segs):
            ang = (si / n_segs) * math.pi * 2.0
            r = r_base * (1.0 + 0.075 * math.cos(ang * 6.0 + t * 4.0))
            ring.append(bm.verts.new((x, y_off + math.cos(ang) * r, z_off + math.sin(ang) * r)))
        rings.append(ring)

    for li in range(n_len - 1):
        r0 = rings[li]
        r1 = rings[li + 1]
        for si in range(n_segs):
            sj = (si + 1) % n_segs
            f = bm.faces.new((r0[si], r0[sj], r1[sj], r1[si]))
            up_facing = math.sin(((si + 0.5) / n_segs) * math.pi * 2.0) > 0.32
            set_face_color([f], col_layer, moss_col if up_facing else bark_col)

    f0 = bm.faces.new(list(reversed(rings[0])))
    f1 = bm.faces.new(rings[-1])
    set_face_color([f0, f1], col_layer, cut_col)

    add_cylinder(bm, (-0.35, 0.14, 0.24), (-0.10, 0.48, 0.46), 0.072, 0.034, segs=8, color=bark_col, end_color=cut_col, layer=col_layer)
    add_cylinder(bm, (0.55, -0.08, 0.22), (0.85, -0.36, 0.42), 0.058, 0.026, segs=8, color=bark_col, end_color=cut_col, layer=col_layer)
    return bm, col_layer


def build_sculpted_boulder(seed=101):
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)

    p1 = seed * 0.73
    for v in bm.verts:
        p = v.co.copy()
        strata = 0.088 * math.sin(p.z * 7.6 + p1) + 0.048 * math.cos(p.z * 14.4 - p1 * 0.5)
        cleave = 0.135 * math.sin(p.x * 3.1 + p.y * 2.4 + p1) * math.cos(p.y * 3.7 - p.z * 1.9)
        notch = -0.105 * max(0.0, math.sin(p.x * 5.2 - p.y * 4.8 + p1))
        scale = 1.0 + strata + cleave + notch
        p *= scale
        if p.z < -0.52:
            p.z = -0.52 + (p.z + 0.52) * 0.25
        v.co = p

    bm.normal_update()
    base_sand = Vector((0.77, 0.73, 0.64))
    warm_ochre = Vector((0.85, 0.71, 0.52))
    cool_crust = Vector((0.46, 0.49, 0.51))
    moss_cap = Vector((0.36, 0.47, 0.27))

    for f in bm.faces:
        for loop in f.loops:
            v = loop.vert
            up = v.normal.z
            strata_band = 0.5 + 0.5 * math.sin(v.co.z * 6.5 + p1)
            col = base_sand.lerp(warm_ochre, strata_band * 0.55)
            if up < 0.05:
                col = col.lerp(cool_crust, 0.45)
            elif up > 0.52:
                col = col.lerp(moss_cap, min(0.72, (up - 0.52) * 1.65))
            loop[col_layer] = (col.x, col.y, col.z, 1.0)
    return bm, col_layer


def build_chevron_sign(direction=1):
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    galv = (0.65, 0.67, 0.70)
    dark_metal = (0.18, 0.20, 0.22)
    white = (0.94, 0.93, 0.89)
    red = (0.88, 0.14, 0.13)

    # Concrete footing collar + 10-sided galvanized post + end cap
    add_box(bm, (0, 0.02, 0.02), (0.17, 0.17, 0.12), bevel=0.014, color=(0.44, 0.43, 0.40), layer=col_layer)
    add_cylinder(bm, (0, 0.02, 0.04), (0, 0.02, 1.64), 0.032, 0.032, segs=10, color=galv, layer=col_layer)
    add_cylinder(bm, (0, 0.02, 1.64), (0, 0.02, 1.665), 0.036, 0.024, segs=10, color=dark_metal, layer=col_layer)

    # Twin U-bolt mounting bracket straps behind sign plate
    for bz in (1.17, 1.47):
        add_box(bm, (0, 0.022, bz), (0.18, 0.058, 0.042), bevel=0.005, color=dark_metal, layer=col_layer)
    # Rolled flanged aluminum sign tray
    add_box(bm, (0, 0.0, 1.32), (0.71, 0.028, 0.53), bevel=0.007, color=galv, layer=col_layer)
    add_box(bm, (0, -0.012, 1.32), (0.68, 0.012, 0.50), bevel=0.004, color=white, layer=col_layer)

    # Red reflective board face + crisp white '>' or '<' chevron bars on -Y (front)
    add_box(bm, (0, -0.018, 1.32), (0.65, 0.010, 0.47), bevel=0.003, color=red, layer=col_layer)
    for sz in (-1, 1):
        mat = (
            Matrix.Translation((-0.03 * direction, -0.025, 1.32 + sz * 0.095))
            @ Matrix.Rotation(sz * direction * 0.785, 4, 'Y')
            @ Matrix.Diagonal((0.27, 0.010, 0.105, 1.0))
        )
        add_oriented_box(bm, mat, color=white, layer=col_layer)

    mat_apex = (
        Matrix.Translation((0.068 * direction, -0.025, 1.32))
        @ Matrix.Rotation(0.785, 4, 'Y')
        @ Matrix.Diagonal((0.095, 0.010, 0.095, 1.0))
    )
    add_oriented_box(bm, mat_apex, color=white, layer=col_layer)
    return bm, col_layer


def build_hay_bale():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    straw_light = (0.87, 0.74, 0.42)
    straw_mid = (0.78, 0.64, 0.35)
    straw_dark = (0.61, 0.49, 0.28)
    twine_col = (0.28, 0.23, 0.17)

    # Organic round cylindrical bale lying along X, 20 radial segs, 11 axial rings
    n_segs = 20
    xs = [-0.63, -0.58, -0.36, -0.32, -0.28, 0.0, 0.28, 0.32, 0.36, 0.58, 0.63]
    rings = []
    for xi, x in enumerate(xs):
        is_twine = xi in (2, 3, 4, 6, 7, 8)
        twine_deep = xi in (3, 7)
        end_taper = 0.92 if xi in (0, len(xs) - 1) else 1.0
        ring = []
        for si in range(n_segs):
            ang = (si / n_segs) * math.pi * 2.0
            straw_bump = 1.0 + 0.032 * math.sin(ang * 7.0 + xi * 1.1) + 0.018 * math.cos(ang * 11.0 - xi * 0.7)
            r = 0.68 * end_taper * (0.945 if twine_deep else (0.972 if is_twine else straw_bump))
            y = math.cos(ang) * r
            z = math.sin(ang) * r + 0.62
            if z < 0.02:
                z = 0.02 - (0.02 - z) * 0.18
            ring.append(bm.verts.new((x, y, z)))
        rings.append(ring)

    for xi in range(len(xs) - 1):
        r0 = rings[xi]
        r1 = rings[xi + 1]
        is_twine_band = xi in (2, 3, 6, 7)
        for si in range(n_segs):
            sj = (si + 1) % n_segs
            f = bm.faces.new((r0[si], r0[sj], r1[sj], r1[si]))
            col = twine_col if is_twine_band else (straw_light if (si + xi) % 3 == 0 else straw_mid)
            set_face_color([f], col_layer, col)

    # Concentric wound end-caps
    for cap_idx, rev in ((0, True), (len(xs) - 1, False)):
        cx = xs[cap_idx] * 1.018
        mid_ring = []
        for si in range(n_segs):
            ang = (si / n_segs) * math.pi * 2.0
            r = 0.34
            mid_ring.append(bm.verts.new((cx * 0.99, math.cos(ang) * r, math.sin(ang) * r + 0.62)))
        center = bm.verts.new((cx, 0.0, 0.62))
        ring = rings[cap_idx]
        for si in range(n_segs):
            sj = (si + 1) % n_segs
            v_outer = (ring[sj], ring[si], mid_ring[si], mid_ring[sj]) if rev else (ring[si], ring[sj], mid_ring[sj], mid_ring[si])
            v_inner = (mid_ring[sj], mid_ring[si], center) if rev else (mid_ring[si], mid_ring[sj], center)
            f1 = bm.faces.new(v_outer)
            f2 = bm.faces.new(v_inner)
            set_face_color([f1], col_layer, straw_dark if si % 2 == 0 else straw_mid)
            set_face_color([f2], col_layer, straw_light if si % 2 == 0 else straw_dark)
    return bm, col_layer


def build_rally_tent():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    frame = (0.76, 0.78, 0.81)
    red_canopy = (0.82, 0.15, 0.14)
    white_canopy = (0.94, 0.92, 0.87)
    wood_table = (0.52, 0.37, 0.22)
    leg_dark = (0.19, 0.21, 0.23)

    # 4 corner telescoping octagonal legs + heavy weighted foot pads
    for sx in (-1.38, 1.38):
        for sy in (-1.38, 1.38):
            add_box(bm, (sx, sy, 0.025), (0.16, 0.16, 0.06), bevel=0.01, color=leg_dark, layer=col_layer)
            add_cylinder(bm, (sx, sy, 0.02), (sx, sy, 1.25), 0.036, 0.036, segs=8, color=frame, layer=col_layer)
            add_cylinder(bm, (sx, sy, 1.22), (sx, sy, 2.22), 0.028, 0.028, segs=8, color=frame, layer=col_layer)

    # Scissor-truss eaves cross-bars (visible under valance on all 4 sides)
    for (p0, p1) in [
        ((-1.38, -1.38, 2.02), (1.38, -1.38, 2.02)),
        ((-1.38, 1.38, 2.02), (1.38, 1.38, 2.02)),
        ((-1.38, -1.38, 2.02), (-1.38, 1.38, 2.02)),
        ((1.38, -1.38, 2.02), (1.38, 1.38, 2.02)),
    ]:
        add_cylinder(bm, p0, p1, 0.014, 0.014, segs=6, color=frame, layer=col_layer)

    # Valance eaves apron with subtle scalloped fabric sag
    for sx, sy, w, d, col in [
        (0, -1.42, 2.88, 0.026, red_canopy),
        (0, 1.42, 2.88, 0.026, red_canopy),
        (-1.42, 0, 0.026, 2.88, white_canopy),
        (1.42, 0, 0.026, 2.88, white_canopy),
    ]:
        add_box(bm, (sx, sy, 2.13), (w, d, 0.28), bevel=0.005, color=col, layer=col_layer)

    # Subdivided catenary-sagged 4-panel pyramid canopy roof
    eaves_corners = [(-1.48, -1.48, 2.24), (1.48, -1.48, 2.24), (1.48, 1.48, 2.24), (-1.48, 1.48, 2.24)]
    peak_v = bm.verts.new((0.0, 0.0, 3.00))
    for i in range(4):
        j = (i + 1) % 4
        c0 = Vector(eaves_corners[i])
        c1 = Vector(eaves_corners[j])
        cm = (c0 + c1) * 0.5 + Vector((0.0, 0.0, -0.035))
        h0 = c0.lerp(peak_v.co, 0.52) + Vector((0.0, 0.0, -0.045))
        h1 = c1.lerp(peak_v.co, 0.52) + Vector((0.0, 0.0, -0.045))
        hm = cm.lerp(peak_v.co, 0.52) + Vector((0.0, 0.0, -0.085))
        v_c0 = bm.verts.new(c0)
        v_cm = bm.verts.new(cm)
        v_c1 = bm.verts.new(c1)
        v_h0 = bm.verts.new(h0)
        v_hm = bm.verts.new(hm)
        v_h1 = bm.verts.new(h1)
        col = white_canopy if i % 2 == 0 else red_canopy
        faces = [
            bm.faces.new((v_c0, v_cm, v_hm, v_h0)),
            bm.faces.new((v_cm, v_c1, v_h1, v_hm)),
            bm.faces.new((v_h0, v_hm, peak_v)),
            bm.faces.new((v_hm, v_h1, peak_v)),
        ]
        set_face_color(faces, col_layer, col)

    # Top finial cap
    add_cylinder(bm, (0, 0, 2.98), (0, 0, 3.06), 0.075, 0.025, segs=8, color=leg_dark, layer=col_layer)

    # Interior folding timing table + timing console & clipboard
    add_box(bm, (0, 0, 0.78), (1.46, 0.68, 0.05), bevel=0.008, color=wood_table, layer=col_layer)
    add_box(bm, (-0.28, 0.04, 0.84), (0.36, 0.24, 0.07), bevel=0.008, color=leg_dark, layer=col_layer)
    add_box(bm, (0.28, -0.05, 0.815), (0.24, 0.30, 0.02), bevel=0.004, color=white_canopy, layer=col_layer)
    for lx in (-0.64, 0.64):
        for ly in (-0.28, 0.28):
            add_cylinder(bm, (lx, ly, 0.0), (lx, ly, 0.77), 0.022, 0.022, segs=6, color=leg_dark, layer=col_layer)
    return bm, col_layer


def build_trail_bench():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    oak = (0.45, 0.31, 0.19)
    oak_dark = (0.31, 0.21, 0.14)
    bolt = (0.22, 0.24, 0.26)

    for sx in (-0.64, 0.64):
        add_cylinder(bm, (sx, -0.22, -0.03), (sx, -0.22, 0.44), 0.070, 0.064, segs=8, color=oak_dark, layer=col_layer)
        add_cylinder(bm, (sx, 0.18, -0.03), (sx, 0.22, 0.85), 0.070, 0.056, segs=8, color=oak_dark, layer=col_layer)
        add_box(bm, (sx, 0.0, 0.41), (0.095, 0.48, 0.06), bevel=0.009, color=oak_dark, layer=col_layer)
    # Stretcher crossbar
    add_cylinder(bm, (-0.64, 0.0, 0.18), (0.64, 0.0, 0.18), 0.034, 0.034, segs=8, color=oak_dark, layer=col_layer)

    # Hewed seat planks & backrest plank with recessed carriage bolts
    add_box(bm, (0, -0.10, 0.46), (1.78, 0.20, 0.056), bevel=0.011, color=oak, layer=col_layer)
    add_box(bm, (0, 0.12, 0.46), (1.78, 0.20, 0.056), bevel=0.011, color=oak, layer=col_layer)
    add_box(bm, (0, 0.23, 0.78), (1.78, 0.056, 0.165), bevel=0.011, color=oak, layer=col_layer)
    for sx in (-0.64, 0.64):
        for sy in (-0.10, 0.12):
            add_cylinder(bm, (sx, sy, 0.486), (sx, sy, 0.494), 0.012, 0.008, segs=6, color=bolt, layer=col_layer)
    return bm, col_layer


def build_km_stone():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    moss_granite = (0.43, 0.44, 0.35)
    charcoal_band = (0.20, 0.21, 0.23)
    white_crown = (0.87, 0.85, 0.80)
    granite_top = (0.74, 0.72, 0.67)

    # Mossy granite root collar, painted black lower band, white body, domed crown
    add_box(bm, (0, 0, 0.05), (0.38, 0.25, 0.18), bevel=0.028, color=moss_granite, layer=col_layer)
    add_box(bm, (0, 0, 0.21), (0.34, 0.22, 0.14), bevel=0.020, color=charcoal_band, layer=col_layer)
    add_box(bm, (0, 0, 0.42), (0.33, 0.21, 0.28), bevel=0.024, color=white_crown, layer=col_layer)
    # Recessed chiseled plaque panel on road-facing side (-Y)
    add_box(bm, (0, -0.102, 0.43), (0.18, 0.012, 0.16), bevel=0.004, color=(0.74, 0.72, 0.66), layer=col_layer)
    add_box(bm, (0, 0, 0.59), (0.29, 0.18, 0.10), bevel=0.032, color=white_crown, layer=col_layer)
    add_box(bm, (0, 0, 0.65), (0.21, 0.13, 0.055), bevel=0.024, color=granite_top, layer=col_layer)
    return bm, col_layer


def build_rally_tape():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    timber = (0.48, 0.36, 0.23)
    timber_tip = (0.34, 0.25, 0.16)
    red_tape = (0.88, 0.14, 0.13)
    white_tape = (0.94, 0.92, 0.88)

    for sx in (-1.18, 1.18):
        add_box(bm, (sx, 0, 0.49), (0.066, 0.066, 1.06), bevel=0.012, color=timber, layer=col_layer)
        add_box(bm, (sx, 0, 1.035), (0.046, 0.046, 0.055), bevel=0.012, color=timber_tip, layer=col_layer)

    # 12-segment smooth waving catenary barrier tape ribbons
    segs = 12
    span = 2.34
    tape_h = 0.076
    thick = 0.008
    for strand_idx, (base_z, sag_amp, phase) in enumerate(((0.87, 0.065, 0.4), (0.48, 0.042, 2.1))):
        ring_verts = []
        for i in range(segs + 1):
            u = i / segs
            x = -span * 0.5 + u * span
            sag = 4.0 * u * (1.0 - u) * sag_amp
            pinch = math.sin(u * math.pi)
            wave_y = 0.038 * math.sin(u * 9.0 + phase) * pinch
            twist = 0.22 * math.sin(u * 6.5 + phase) * pinch
            zc = base_z - sag
            dz = math.cos(twist) * tape_h * 0.5
            dy = math.sin(twist) * tape_h * 0.5
            # 4 corners of thin ribbon cross-section
            v0 = bm.verts.new((x, wave_y - dy - thick * 0.5, zc - dz))
            v1 = bm.verts.new((x, wave_y + dy - thick * 0.5, zc + dz))
            v2 = bm.verts.new((x, wave_y + dy + thick * 0.5, zc + dz))
            v3 = bm.verts.new((x, wave_y - dy + thick * 0.5, zc - dz))
            ring_verts.append((v0, v1, v2, v3))

        for i in range(segs):
            r0 = ring_verts[i]
            r1 = ring_verts[i + 1]
            col = red_tape if i % 2 == 0 else white_tape
            for k in range(4):
                k2 = (k + 1) % 4
                f = bm.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
                set_face_color([f], col_layer, col)
    return bm, col_layer


def build_utility_pole():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    concrete = (0.48, 0.47, 0.43)
    creosote = (0.34, 0.25, 0.17)
    crossarm = (0.38, 0.28, 0.19)
    steel = (0.58, 0.60, 0.62)
    ceramic = (0.36, 0.44, 0.41)

    # Concrete base stub + galvanized clamping bands
    add_cylinder(bm, (0.0, 0.0, -0.30), (0.0, 0.0, 0.72), 0.145, 0.138, segs=10, color=concrete, layer=col_layer)
    for bz in (0.18, 0.58):
        add_cylinder(bm, (0.0, 0.0, bz - 0.03), (0.0, 0.0, bz + 0.03), 0.148, 0.148, segs=10, color=steel, layer=col_layer)

    # Main tapered wooden pole up to 7.8m + conical copper/galv weather cap
    add_cylinder(bm, (0.0, 0.0, -0.10), (0.0, 0.0, 7.78), 0.132, 0.095, segs=10, color=creosote, layer=col_layer)
    add_cylinder(bm, (0.0, 0.0, 7.77), (0.0, 0.0, 7.88), 0.102, 0.018, segs=10, color=steel, layer=col_layer)

    # Timber crossarm along X at z = 7.32m + center clamp bracket
    add_box(bm, (0.0, 0.0, 7.32), (1.88, 0.15, 0.14), bevel=0.012, color=crossarm, layer=col_layer)
    add_box(bm, (0.0, 0.0, 7.32), (0.22, 0.21, 0.16), bevel=0.008, color=steel, layer=col_layer)

    # Twin angled steel diagonal brace struts
    add_cylinder(bm, (0.0, 0.0, 6.72), (-0.54, 0.0, 7.28), 0.020, 0.018, segs=6, color=steel, layer=col_layer)
    add_cylinder(bm, (0.0, 0.0, 6.72), (0.54, 0.0, 7.28), 0.020, 0.018, segs=6, color=steel, layer=col_layer)

    # Twin steel insulator pins & multi-shed ribbed glazed ceramic insulators at x = ±0.70, z = 7.71 wire height
    for sx in (-0.70, 0.70):
        add_cylinder(bm, (sx, 0.0, 7.38), (sx, 0.0, 7.52), 0.020, 0.018, segs=8, color=steel, layer=col_layer)
        add_cylinder(bm, (sx, 0.0, 7.51), (sx, 0.0, 7.59), 0.068, 0.056, segs=10, color=ceramic, layer=col_layer)
        add_cylinder(bm, (sx, 0.0, 7.59), (sx, 0.0, 7.67), 0.058, 0.044, segs=10, color=ceramic, layer=col_layer)
        add_cylinder(bm, (sx, 0.0, 7.67), (sx, 0.0, 7.73), 0.042, 0.030, segs=10, color=ceramic, layer=col_layer)
    return bm, col_layer


def build_stone_wall_seg():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    plinth = (0.58, 0.56, 0.49)
    body = (0.76, 0.72, 0.62)
    band = (0.65, 0.61, 0.52)
    coping = (0.74, 0.71, 0.62)

    # Unit-length along Y (-0.5..+0.5 -> Three.js Z scaled by `len`), resting from z=-0.46..1.00
    add_box(bm, (0.0, 0.0, -0.15), (0.86, 1.0, 0.62), bevel=0.018, color=plinth, layer=col_layer)
    add_box(bm, (0.0, 0.0, 0.49), (0.76, 1.0, 0.74), bevel=0.015, color=body, layer=col_layer)
    # Recessed ashlar course shadow joints + protruding course ledge
    add_box(bm, (0.0, 0.0, 0.22), (0.81, 1.0, 0.12), bevel=0.012, color=band, layer=col_layer)
    add_box(bm, (0.0, 0.0, 0.56), (0.785, 1.0, 0.14), bevel=0.010, color=band, layer=col_layer)

    # 3 distinct chamfered overhanging sandstone coping slabs
    for cy in (-0.333, 0.0, 0.333):
        add_box(bm, (0.0, cy, 0.915), (0.88, 0.322, 0.14), bevel=0.022, color=coping, layer=col_layer)
    return bm, col_layer


def build_coping_stone():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    sandstone = (0.76, 0.73, 0.64)
    drip = (0.62, 0.60, 0.52)

    # Bridge parapet coping slab (0.50 x 0.635 x 0.15m) with chamfered top + under-drip collar
    add_box(bm, (0.0, 0.0, -0.045), (0.45, 0.615, 0.05), bevel=0.008, color=drip, layer=col_layer)
    add_box(bm, (0.0, 0.0, 0.02), (0.51, 0.635, 0.10), bevel=0.022, color=sandstone, layer=col_layer)
    add_box(bm, (0.0, 0.0, 0.072), (0.34, 0.60, 0.032), bevel=0.014, color=(0.80, 0.77, 0.68), layer=col_layer)
    return bm, col_layer


def build_guardrail_post():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    oak = (0.44, 0.32, 0.21)
    oak_base = (0.28, 0.22, 0.16)
    iron = (0.28, 0.30, 0.31)

    # Heavy chamfered oak roadside post (base -0.18..0.14 dark damp zone, saddle notch at z=0.78, cap 0.87..0.94)
    add_box(bm, (0.0, 0.0, -0.02), (0.185, 0.185, 0.34), bevel=0.018, color=oak_base, layer=col_layer)
    add_box(bm, (0.0, 0.0, 0.48), (0.178, 0.178, 0.74), bevel=0.020, color=oak, layer=col_layer)
    # Domed chamfered rain cap
    add_box(bm, (0.0, 0.0, 0.885), (0.145, 0.145, 0.085), bevel=0.024, color=(0.38, 0.27, 0.18), layer=col_layer)
    # Galvanized coach bolt + washer heads front & back
    for sy in (-0.095, 0.095):
        add_box(bm, (0.0, sy, 0.78), (0.055, 0.012, 0.055), bevel=0.003, color=iron, layer=col_layer)
        add_cylinder(bm, (0.0, sy, 0.78), (0.0, sy + (0.014 if sy > 0 else -0.014), 0.78), 0.016, 0.014, segs=6, color=iron, layer=col_layer)
    return bm, col_layer


def build_fence_post():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    oak = (0.48, 0.36, 0.23)
    oak_dark = (0.31, 0.24, 0.17)

    # Split village fence post (base -0.10..0.16, shaft 0.16..1.14, pyramid rain cap 1.14..1.24)
    add_box(bm, (0.0, 0.0, 0.04), (0.146, 0.146, 0.28), bevel=0.014, color=oak_dark, layer=col_layer)
    add_box(bm, (0.0, 0.0, 0.64), (0.138, 0.138, 1.00), bevel=0.016, color=oak, layer=col_layer)
    add_cylinder(bm, (0.0, 0.0, 1.13), (0.0, 0.0, 1.24), 0.092, 0.012, segs=4, color=(0.40, 0.29, 0.19), layer=col_layer)
    return bm, col_layer


def build_ruin_tower():
    bm = make_bmesh()
    col_layer = bm.loops.layers.color.new("Col")

    stone = (0.64, 0.60, 0.52)
    stone_dark = (0.48, 0.45, 0.39)
    moss = (0.44, 0.47, 0.35)
    shadow = (0.18, 0.17, 0.16)

    # Battered stone foundation plinth (extends to z=-1.2 into crag top)
    add_box(bm, (0.0, 0.0, 0.2), (8.4, 8.4, 2.8), bevel=0.22, color=moss, layer=col_layer)
    # Main keep masonry shaft (7.5 x 7.5, height up to z=7.4)
    add_box(bm, (0.0, 0.0, 4.4), (7.5, 7.5, 6.2), bevel=0.14, color=stone, layer=col_layer)

    # 4 corner battered masonry buttresses
    for sx in (-3.55, 3.55):
        for sy in (-3.55, 3.55):
            add_box(bm, (sx, sy, 3.5), (1.35, 1.35, 6.8), bevel=0.10, color=stone_dark, layer=col_layer)

    # Stringcourse cornice band
    add_box(bm, (0.0, 0.0, 7.25), (7.85, 7.85, 0.38), bevel=0.08, color=stone_dark, layer=col_layer)

    # Recessed dark gothic arched embrasure windows on all 4 walls
    for ox, oy, sx, sy in [
        (0.0, -3.72, 1.15, 0.26),
        (0.0, 3.72, 1.15, 0.26),
        (-3.72, 0.0, 0.26, 1.15),
        (3.72, 0.0, 0.26, 1.15),
    ]:
        add_box(bm, (ox, oy, 4.6), (sx, sy, 2.3), bevel=0.04, color=shadow, layer=col_layer)

    # Jagged asymmetric ruined battlements & broken corner turret wall
    merlons = [
        (-2.65, -3.35, 1.45, 0.85, 2.2),
        (0.20, -3.35, 1.65, 0.85, 1.6),
        (2.85, -3.35, 1.55, 0.85, 2.8),
        (3.35, 0.65, 0.85, 1.95, 2.3),
        (2.55, 3.35, 1.75, 0.85, 1.9),
        (-1.45, 3.35, 2.15, 0.85, 1.4),
        (-3.35, 2.35, 0.85, 1.85, 2.5),
        (-3.35, -1.65, 0.85, 1.45, 1.7),
    ]
    for mx, my, mw, md, mh in merlons:
        add_box(bm, (mx, my, 7.42 + mh * 0.5), (mw, md, mh), bevel=0.09, color=stone_dark, layer=col_layer)
    return bm, col_layer


def export_bmesh(name, bm, col_layer, crease_deg=48.0, uv_density=0.75):
    ao = compute_ao(bm)

    verts = bm.verts[:]
    positions_three = [Vector((v.co.x, v.co.z, -v.co.y)) for v in verts]
    max_ext = max(1e-4, max(max(abs(p.x), abs(p.y), abs(p.z)) for p in positions_three))
    if isinstance(uv_density, (tuple, list)):
        ux, uy, uz = uv_density
    else:
        ux = uy = uz = uv_density

    cos_thresh = math.cos(math.radians(crease_deg))
    out_verts = bytearray()
    out_indices = bytearray()
    vert_map = {}

    # Pre-pass: gather continuous per-face-loop UVs & crease-weighted normals
    loop_records = []
    min_u = float('inf')
    min_v = float('inf')
    max_u = float('-inf')
    max_v = float('-inf')

    face_area = {f: f.calc_area() for f in bm.faces}

    for f in bm.faces:
        if len(f.loops) != 3:
            continue
        fn_three = Vector((f.normal.x, f.normal.z, -f.normal.y)).normalized()
        afn = (abs(fn_three.x), abs(fn_three.y), abs(fn_three.z))
        # Choose a single consistent projection plane for all 3 vertices of face f
        if afn[1] >= afn[0] and afn[1] >= afn[2]:
            plane = 0
        elif afn[0] >= afn[2]:
            plane = 1
        else:
            plane = 2

        tri = []
        for loop in f.loops:
            v = loop.vert
            p = positions_three[v.index]

            # Area-weighted + crease-angle split normal
            n_acc = Vector((0.0, 0.0, 0.0))
            for f2 in v.link_faces:
                if f.normal.dot(f2.normal) >= cos_thresh:
                    n_acc += f2.normal * max(1e-6, face_area.get(f2, 1e-6))
            if n_acc.length_squared < 1e-10:
                n_acc = f.normal.copy()
            n = Vector((n_acc.x, n_acc.z, -n_acc.y)).normalized()

            if plane == 0:
                u_raw, v_raw = p.x * ux, p.z * uz
            elif plane == 1:
                u_raw, v_raw = p.z * uz, p.y * uy
            else:
                u_raw, v_raw = p.x * ux, p.y * uy

            if u_raw < min_u:
                min_u = u_raw
            if u_raw > max_u:
                max_u = u_raw
            if v_raw < min_v:
                min_v = v_raw
            if v_raw > max_v:
                max_v = v_raw

            c = loop[col_layer]
            v_ao = ao.get(v, 1.0)
            r = max(0, min(255, int(round(c[0] * v_ao * 255))))
            g = max(0, min(255, int(round(c[1] * v_ao * 255))))
            b = max(0, min(255, int(round(c[2] * v_ao * 255))))

            px = max(-32767, min(32767, int(round((p.x / max_ext) * 32767))))
            py = max(-32767, min(32767, int(round((p.y / max_ext) * 32767))))
            pz = max(-32767, min(32767, int(round((p.z / max_ext) * 32767))))

            nx = max(-127, min(127, int(round(n.x * 127))))
            ny = max(-127, min(127, int(round(n.y * 127))))
            nz = max(-127, min(127, int(round(n.z * 127))))

            tri.append((px, py, pz, nx, ny, nz, r, g, b, u_raw, v_raw))
        loop_records.append(tri)

    if not loop_records:
        raise RuntimeError(f"Empty mesh for {name}")

    uv_scale = round(max(1.0, max_u - min_u, max_v - min_v), 6)

    for tri in loop_records:
        tri_idx = []
        for (px, py, pz, nx, ny, nz, r, g, b, u_raw, v_raw) in tri:
            uq = max(0, min(65535, int(round(((u_raw - min_u) / uv_scale) * 65535))))
            vq = max(0, min(65535, int(round(((v_raw - min_v) / uv_scale) * 65535))))
            key = (px, py, pz, nx, ny, nz, r, g, b, uq, vq)
            idx = vert_map.get(key)
            if idx is None:
                idx = len(vert_map)
                vert_map[key] = idx
                out_verts += struct.pack("<hhhbbbBBBHH", px, py, pz, nx, ny, nz, r, g, b, uq, vq)
            tri_idx.append(idx)
        out_indices += struct.pack("<HHH", tri_idx[0], tri_idx[1], tri_idx[2])

    v_count = len(vert_map)
    t_count = len(loop_records)
    assert v_count < 65535, f"Vertex count {v_count} exceeds uint16 for {name}"
    bm.free()
    return {
        "name": name,
        "extent": round(max_ext, 6),
        "uvScale": uv_scale,
        "verts": v_count,
        "tris": t_count,
        "v": base64.b64encode(out_verts).decode("ascii"),
        "i": base64.b64encode(out_indices).decode("ascii"),
    }


def main():
    clear_scene()
    builders = [
        ("delineatorPost", build_delineator_post, 42.0, 1.4),
        ("trailPostRoof", build_trail_post_roof, 46.0, 0.72),
        ("gantryTower", build_gantry_tower, 54.0, 0.8),
        ("gantryBeam", build_gantry_beam, 54.0, (5.5, 0.8, 0.8)),
        ("gantryFlag", build_gantry_flag, 68.0, 1.2),
        ("waysideShrine", build_wayside_shrine, 46.0, 0.72),
        ("woodStack", build_wood_stack, 58.0, 0.7),
        ("mossyStump", build_mossy_stump, 68.0, 0.85),
        ("fallenLog", build_fallen_log, 68.0, 0.75),
        ("sculptedBoulderA", lambda: build_sculpted_boulder(101), 65.0, 0.55),
        ("sculptedBoulderB", lambda: build_sculpted_boulder(277), 65.0, 0.55),
        ("chevronRight", lambda: build_chevron_sign(1), 46.0, 1.0),
        ("chevronLeft", lambda: build_chevron_sign(-1), 46.0, 1.0),
        ("hayBale", build_hay_bale, 68.0, 0.9),
        ("rallyTent", build_rally_tent, 52.0, 0.75),
        ("trailBench", build_trail_bench, 48.0, 0.72),
        ("kmStone", build_km_stone, 42.0, 1.1),
        ("rallyTape", build_rally_tape, 68.0, 1.1),
        ("utilityPole", build_utility_pole, 52.0, 0.65),
        ("stoneWallSeg", build_stone_wall_seg, 38.0, (0.65, 0.65, 2.2)),
        ("copingStone", build_coping_stone, 40.0, 1.1),
        ("guardrailPost", build_guardrail_post, 46.0, 0.85),
        ("fencePost", build_fence_post, 46.0, 0.85),
        ("ruinTower", build_ruin_tower, 40.0, 0.35),
    ]

    packed = {}
    total_verts = 0
    total_tris = 0
    for name, fn, crease, uv_d in builders:
        bm, col_layer = fn()
        data = export_bmesh(name, bm, col_layer, crease_deg=crease, uv_density=uv_d)
        packed[name] = {
            "extent": data["extent"],
            "uvScale": data["uvScale"],
            "v": data["v"],
            "i": data["i"],
        }
        total_verts += data["verts"]
        total_tris += data["tris"]
        print(f"{name}: {data['verts']} verts, {data['tris']} tris, extent={data['extent']}, uvScale={data['uvScale']}")

    print(f"TOTAL: {len(builders)} props, {total_verts} verts, {total_tris} tris")
    out_path = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "../../fun/rally/world/blender-props.js")
    )
    js_lines = [
        "// Procedural & sculpted 3D roadside/woodland props authored in Blender 5.3.",
        "// Packed 16-byte vertices (int16 pos, int8 normal, uint8 linear-ish rgb, uint16 uv) + uint16 tris.",
        "import * as THREE from 'three';",
        "",
        "function decodeBase64(b64) {",
        "  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(b64);",
        "  const bin = atob(b64);",
        "  const out = new Uint8Array(bin.length);",
        "  for (let i = 0; i < out.length; i++) out[i] = bin.charCodeAt(i);",
        "  return out;",
        "}",
        "",
        "function unpackProp(name, entry) {",
        "  const vBytes = decodeBase64(entry.v);",
        "  const iBytes = decodeBase64(entry.i);",
        "  const dv = new DataView(vBytes.buffer, vBytes.byteOffset, vBytes.byteLength);",
        "  const iv = new DataView(iBytes.buffer, iBytes.byteOffset, iBytes.byteLength);",
        "  const count = vBytes.byteLength / 16;",
        "  const pos = new Float32Array(count * 3);",
        "  const nor = new Float32Array(count * 3);",
        "  const col = new Float32Array(count * 3);",
        "  const uv = new Float32Array(count * 2);",
        "  const scale = entry.extent / 32767;",
        "  const uvScale = entry.uvScale / 65535;",
        "  for (let i = 0; i < count; i++) {",
        "    const o = i * 16;",
        "    pos[i * 3] = dv.getInt16(o, true) * scale;",
        "    pos[i * 3 + 1] = dv.getInt16(o + 2, true) * scale;",
        "    pos[i * 3 + 2] = dv.getInt16(o + 4, true) * scale;",
        "    let nx = dv.getInt8(o + 6), ny = dv.getInt8(o + 7), nz = dv.getInt8(o + 8);",
        "    const nl = Math.hypot(nx, ny, nz) || 1;",
        "    nor[i * 3] = nx / nl;",
        "    nor[i * 3 + 1] = ny / nl;",
        "    nor[i * 3 + 2] = nz / nl;",
        "    col[i * 3] = dv.getUint8(o + 9) / 255;",
        "    col[i * 3 + 1] = dv.getUint8(o + 10) / 255;",
        "    col[i * 3 + 2] = dv.getUint8(o + 11) / 255;",
        "    uv[i * 2] = dv.getUint16(o + 12, true) * uvScale;",
        "    uv[i * 2 + 1] = dv.getUint16(o + 14, true) * uvScale;",
        "  }",
        "  const triCount = iBytes.byteLength / 2;",
        "  const idx = new Uint16Array(triCount);",
        "  for (let i = 0; i < triCount; i++) idx[i] = iv.getUint16(i * 2, true);",
        "  const g = new THREE.BufferGeometry();",
        "  g.name = name;",
        "  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));",
        "  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));",
        "  g.setAttribute('color', new THREE.BufferAttribute(col, 3));",
        "  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));",
        "  g.setIndex(new THREE.BufferAttribute(idx, 1));",
        "  g.computeBoundingSphere();",
        "  return g;",
        "}",
        "",
        f"const PACKED = {json.dumps(packed, separators=(',', ':'))};",
        "",
        "export function unpackBlenderProps() {",
        "  const out = {};",
        "  for (const [name, entry] of Object.entries(PACKED)) {",
        "    out[name] = unpackProp(name, entry);",
        "  }",
        "  return out;",
        "}",
        "",
    ]
    with open(out_path, "w", encoding="utf-8") as f:
        f.write("\n".join(js_lines))
    print(f"Wrote {out_path} ({os.path.getsize(out_path)} bytes)")


if __name__ == "__main__":
    main()
