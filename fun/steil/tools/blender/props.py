"""Steil course furniture and buildings — the start hut, the finish arch, a
chalet, a hay barn, fence, course stake, signpost, trail blaze, bridge deck
and bench, built in Blender.

    blender --background --factory-startup \\
        --python fun/steil/tools/blender/props.py -- --out fun/steil/assets/models

Run from the repository root; writes `props.glb`, one node per prop. No
rendering is needed to build it. `--preview DIR` adds Cycles (CPU) renders of
every prop under the game's sun; `--only a,b` builds some of them.

WHAT THEY ARE. The things a downhill course in the Bernese Oberland runs
past and through, each built to the size it has:

  * `prop_start_hut`   a timber start hut on a raised plank platform, open to
                       the front, with a doorway behind for the rider to come
                       in by; the platform runs out under a start gate — two
                       posts, a beam, the START board, the timing wand — and
                       drops to the ground down a plank ramp; a second
                       ramp behind is the way up.
  * `prop_finish_arch` a box-truss finish arch with ZIEL banners on both
                       faces, ballast on its base plates, a photocell and the
                       timekeeper's case at one foot, the reflector at the
                       other.
  * `prop_chalet`      a Bernese chalet: whitewashed stone below, a
                       sun-browned Blockbau storey above with its log ends
                       crossing at every corner, a balcony of sawn balusters
                       hung with geraniums, shuttered windows, and a wide
                       25° shingle roof weighed down with stones.
  * `prop_hay_barn`    a Stadel: a small log hay barn standing on stone posts
                       capped with flat stones to keep the mice out.
  * `prop_fence`       one 2.5 m bay of post-and-rail pasture fence.
  * `prop_tape_pole`   a fibreglass course-tape stake.
  * `prop_sign`        a Swiss hiking signpost: yellow blades with
                       white-red-white tips on a galvanised pole.
  * `prop_marker`      a white-red-white trail blaze on a short post.
  * `prop_bridge`      one metre of plank bridge deck on three stringers.
  * `prop_bench`       a timber bench.

THE CONTRACTS. Every node sits at its own origin with no transform, +Y up,
metres. +Z is the direction of travel through the start gate and the finish
arch, and the front of the chalet, the barn and the bench. y = 0 is the
ground line; a prop that is planted on a slope carries its footing on below
it by `below` metres (in its extras), so the downhill side never floats.
Numbers the game needs travel as extras on the node and are listed in
`assets/models/props.md`. Materials are roles; the game paints them.
`propkit.py` says what TEXCOORD_0, `_AO` and `_TONE` hold.
"""

import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import propkit as kit  # noqa: E402
from propkit import (  # noqa: E402
    Piece, put, box, member, tube, stone, pebble, quad, lettering, frame, grain, metres, plain,
    tone, rnd, TAU,
)


# ---------------------------------------------------------------------------
# Shared carpentry
# ---------------------------------------------------------------------------

def trim(first):
    """Everything put since `first = len(kit.PIECES)` is trim: see Piece."""
    for pc in kit.PIECES[first:]:
        pc.cast = False


def wall(m, width, y0, y1, role, tex, openings=(), step=(3.0, 0.6), courses=False):
    """A wall face in its own frame `m` (x along the wall, y up, +z out), cut
    by rectangular `openings` (x0, x1, y0, y1). It is laid out on one grid, so
    every cell meets its neighbours corner to corner — no T-junctions to
    sparkle — and the baked occlusion has rows of vertices to shade the wall
    under its eaves with. `courses` gives every row its own tone: logs."""
    def lines(ends, cuts, s):
        vals = sorted({round(v, 4) for v in [*ends, *cuts]})
        out = [vals[0]]
        for a, b in zip(vals, vals[1:]):
            n = max(1, math.ceil((b - a) / s - 1e-6))
            out += [a + (b - a) * k / n for k in range(1, n + 1)]
        return out
    xs = lines((0.0, width), [v for o in openings for v in o[:2]], step[0])
    ys = lines((y0, y1), [v for o in openings for v in o[2:]], step[1])
    flat = Piece(1.0)
    for ya, yb in zip(ys, ys[1:]):
        pc = Piece(tone()) if courses else flat
        for xa, xb in zip(xs, xs[1:]):
            cx, cy = (xa + xb) / 2, (ya + yb) / 2
            if any(o[0] < cx < o[1] and o[2] < cy < o[3] for o in openings):
                continue
            pc.poly([(xa, ya, 0), (xb, ya, 0), (xb, yb, 0), (xa, yb, 0)], role, tex, out=(0, 0, 1))
        if courses:
            put(pc, m)
    if not courses:
        put(flat, m)


def window(m, x0, x1, y0, y1, depth, wall_role, shutters=True, flowers=False, bars=(1, 1)):
    """A casement set `depth` back in an opening `wall` left: reveals, glass,
    frame and glazing bars, a sill; shutters folded back against the wall and
    a box of geraniums under it if asked."""
    w = x1 - x0
    first = len(kit.PIECES)
    pc = Piece(1.0)
    for pts, out in (([(x0, y0, 0), (x0, y0, -depth), (x0, y1, -depth), (x0, y1, 0)], (1, 0, 0)),
                     ([(x1, y0, 0), (x1, y0, -depth), (x1, y1, -depth), (x1, y1, 0)], (-1, 0, 0)),
                     ([(x0, y0, 0), (x1, y0, 0), (x1, y0, -depth), (x0, y0, -depth)], (0, 1, 0)),
                     ([(x0, y1, 0), (x1, y1, 0), (x1, y1, -depth), (x0, y1, -depth)], (0, -1, 0))):
        pc.poly(pts, wall_role, metres, out=out)
    pc.poly([(x0, y0, -depth), (x1, y0, -depth), (x1, y1, -depth), (x0, y1, -depth)], 'glass', plain,
            out=(0, 0, 1))
    put(pc, m)
    fr = Piece(tone())
    fw, zf = 0.06, -depth + 0.012
    strips = [(x0, x0 + fw, y0, y1), (x1 - fw, x1, y0, y1), (x0 + fw, x1 - fw, y0, y0 + fw),
              (x0 + fw, x1 - fw, y1 - fw, y1)]
    for i in range(bars[0]):
        c = x0 + w * (i + 1) / (bars[0] + 1)
        strips.append((c - 0.02, c + 0.02, y0 + fw, y1 - fw))
    for i in range(bars[1]):
        c = y0 + (y1 - y0) * (i + 1) / (bars[1] + 1)
        strips.append((x0 + fw, x1 - fw, c - 0.02, c + 0.02))
    for k, (a, b, c, d) in enumerate(strips):
        z = zf + (0.004 if k >= 4 else 0.0)
        fr.poly([(a, c, z), (b, c, z), (b, d, z), (a, d, z)], 'timber', grain(1 if b - a < d - c else 0),
                out=(0, 0, 1))
    put(fr, m)
    box((x0 - 0.07, y0 - 0.055, 0.0), (x1 + 0.07, y0, 0.075), 'timber', skip=('z-',)).xf(m)
    if shutters:
        for sx in (-1, 1):
            edge = x0 - 0.03 if sx < 0 else x1 + 0.03
            a, b = sorted((edge, edge + sx * w / 2))
            box((a, y0, 0.01), (b, y1, 0.045), 'timber', axis=1, skip=('z-',)).xf(m)
            for f in (0.2, 0.8):
                yb = y0 + (y1 - y0) * f
                box((a + 0.015, yb - 0.035, 0.045), (b - 0.015, yb + 0.035, 0.062), 'timber', axis=0,
                    skip=('z-', 'x-', 'x+')).xf(m)
    if flowers:
        flower_box(m, x0 - 0.06, x1 + 0.06, y0 - 0.075, 0.06)
    trim(first)


def flower_box(m, x0, x1, top, z0, depth=0.2):
    """A window box of geraniums: the trough, a mound of leaf over it that
    trails down its front, and the red heads standing out of the leaf."""
    first = len(kit.PIECES)
    box((x0, top - 0.2, z0), (x1, top, z0 + depth), 'timberDark', axis=0).xf(m)
    w = x1 - x0
    # the mound's section, (out from the wall, up from the trough's rim)
    sect = [(0.02, 0.0), (depth * 0.25, 0.17), (depth * 0.85, 0.2), (depth + 0.1, 0.06), (depth + 0.07, -0.15)]
    n = max(3, round(w / 0.3))
    pc = Piece(rnd.uniform(0.9, 1.1), crease=125.0)
    rows = []
    for i in range(n + 1):
        x = x0 - 0.04 + (w + 0.08) * i / n
        k = 0.4 if i in (0, n) else rnd.uniform(0.9, 1.1)
        rows.append([pc.vert((x, top + y * k, z0 + z * (0.5 + k / 2))) for z, y in sect])
    axis = Vector((0, top, z0 + depth / 2))
    for a, b in zip(rows, rows[1:]):
        for j in range(len(sect) - 1):
            q = [a[j], b[j], b[j + 1], a[j + 1]]
            c = sum((pc.v[i] for i in q), Vector()) / 4
            pc.face(q, 'leafGreen', plain, out=(0, c.y - axis.y, c.z - axis.z))
    pc.face(rows[0], 'leafGreen', plain, out=(-1, 0, 0))
    pc.face(rows[-1], 'leafGreen', plain, out=(1, 0, 0))
    put(pc, m)
    heads = max(6, round(w / 0.095))
    for i in range(heads):
        x = x0 + w * (i + 0.5 + rnd.uniform(-0.3, 0.3)) / heads
        j = rnd.choice((0, 1, 1, 2, 2, 3))
        f = rnd.uniform(0.15, 0.85)
        (za, ya), (zb, yb) = sect[j], sect[j + 1]
        along = Vector((0, yb - ya, zb - za)).normalized()
        out = Vector((0, along.z, -along.y))
        c = Vector((x, top + ya + (yb - ya) * f, z0 + za + (zb - za) * f))
        r = rnd.uniform(0.085, 0.125)
        head = Piece(rnd.uniform(0.82, 1.15), crease=125.0)
        turn = rnd.uniform(0, TAU)
        rim = [head.vert(c - out * 0.02 + (Vector((1, 0, 0)) * math.cos(turn + TAU * q / 5)
                                            + along * math.sin(turn + TAU * q / 5)) * r) for q in range(5)]
        apex = head.vert(c + out * rnd.uniform(0.045, 0.07))
        for q in range(5):
            head.face([rim[q], rim[(q + 1) % 5], apex], 'flowerRed', plain, out=out)
        put(head, m)
    trim(first)


def teeth(p0, p1, hang, pitch, role):
    """A sawn valance: a row of triangular teeth along p0→p1, hanging by the
    vector `hang`. One flat board, drawn from both sides."""
    p0, p1, hang = Vector(p0), Vector(p1), Vector(hang)
    n = max(1, round((p1 - p0).length / pitch))
    pc = Piece(tone())
    pc.cast = False
    tex = grain(1)
    for i in range(n):
        a = p0.lerp(p1, i / n)
        b = p0.lerp(p1, (i + 1) / n)
        tip = (a + b) / 2 + hang
        pc.poly([a, b, tip], role, tex)
        pc.poly([b, a, tip], role, tex)
    return put(pc)


def gable_roof(xp, yp, pitch, xe, zs, thick, soffit='timberDark'):
    """Two slopes over a ridge along z, their underside through the wall
    plates at (±xp, yp), their eaves at ±xe. `zs` lists the verges and the
    lines of the gable walls between them, so the soffit has vertices where
    the overhang begins. Returns under(x), the underside's height."""
    T, C = math.tan(pitch), math.cos(pitch)
    tv = thick / C

    def under(x):
        return yp + (xp - abs(x)) * T

    def tex(p, n):
        return (p.z, (xe - abs(p.x)) / C)
    xs = [xe, xp, 0.0]
    for sgn in (1, -1):
        pc = Piece(1.0)
        up = (sgn * math.sin(pitch), math.cos(pitch), 0)
        for xa, xb in zip(xs, xs[1:]):
            for za, zb in zip(zs, zs[1:]):
                ring = [(sgn * xa, under(xa), za), (sgn * xa, under(xa), zb), (sgn * xb, under(xb), zb),
                        (sgn * xb, under(xb), za)]
                pc.poly([(x, y + tv, z) for x, y, z in ring], 'roof', tex, out=up)
                pc.poly(ring, soffit, tex, out=[-c for c in up])
        e = sgn * xe
        for za, zb in zip(zs, zs[1:]):
            pc.poly([(e, under(xe), za), (e, under(xe), zb), (e, under(xe) + tv, zb), (e, under(xe) + tv, za)],
                    'timber', grain(2), out=(sgn, 0, 0))
        for z, o in ((zs[0], -1), (zs[-1], 1)):
            for xa, xb in zip(xs, xs[1:]):
                pc.poly([(sgn * xa, under(xa), z), (sgn * xa, under(xa) + tv, z), (sgn * xb, under(xb) + tv, z),
                         (sgn * xb, under(xb), z)], 'timber', grain(0), out=(0, 0, o))
        put(pc)
    return under


def gable_wall(m, half, y0, rise, role, tex, rows=3):
    """The triangle of wall under a gable, in the wall's frame, its foot
    centred on local x = 0."""
    pc = Piece(1.0)
    for k in range(rows):
        a, b = k / rows, (k + 1) / rows
        pts = [(-half * (1 - a), y0 + rise * a, 0), (half * (1 - a), y0 + rise * a, 0),
               (half * (1 - b), y0 + rise * b, 0), (-half * (1 - b), y0 + rise * b, 0)]
        pc.poly(pts[:3] if k == rows - 1 else pts, role, tex, out=(0, 0, 1))
    return put(pc, m)


def roof_stones(under, tv, pitch, rows, zs, per_row, size=(0.68, 0.27, 0.5)):
    """What holds a shingle roof down in a föhn storm: poles laid along the
    slope's contours and field stones on them."""
    for sgn in (1, -1):
        for x in rows:
            y = under(x) + tv
            member((sgn * x, y + 0.04, zs[0]), (sgn * x, y + 0.04, zs[1]), 0.09, 0.08, 'timber',
                   up=(sgn * math.sin(pitch), math.cos(pitch), 0), skip=('y-',))
            normal = Vector((sgn * math.sin(pitch), math.cos(pitch), 0))
            m = frame((0, 0, 0), (0, 0, 1), normal)
            for i in range(per_row):
                z = zs[0] + (zs[1] - zs[0]) * (i + 0.5 + rnd.uniform(-0.3, 0.3)) / per_row
                s = [d * rnd.uniform(0.75, 1.2) for d in size]
                # Uphill of the pole, lying on the shingles and against it.
                at = Vector((sgn * (x - (0.05 + s[2] / 2) * math.cos(pitch)), y + (0.05 + s[2] / 2) * math.sin(pitch), z))
                pebble((s[0], s[1], s[2])).xf(m).xf(Matrix.Translation(at - normal * 0.02)).cast = False


# ---------------------------------------------------------------------------
# prop_start_hut
# ---------------------------------------------------------------------------

DECK = 1.0            # the platform's top over the ground
HALF = 1.5            # half the platform's and the ramps' width
PLATFORM_Z = -4.0     # the platform's back edge; the start line is z = 0
# angle, the radius of the knuckle the platform rolls into the slope over,
# and of the toe the slope rolls into the ground over
RAMP = (math.radians(15), 2.4, 3.0)      # the start ramp, forward of z = 0
ACCESS = (math.radians(18), 2.0, 2.5)    # the way up, behind the platform
SKIRT = 0.5           # the boarding carries on this far under the ground


def descent(angle, crest, toe, steps=5):
    """(run, y) of a ramp's top from the platform's edge down to the ground:
    an arc of `crest`, the slope, an arc of `toe`. Rounded because a bike
    rolls it at speed: a kink at either end would be a kick the height field
    must not have."""
    pts = []
    for k in range(1, steps + 1):
        a = angle * k / steps
        pts.append((crest * math.sin(a), DECK - crest * (1 - math.cos(a))))
    r1, y1 = pts[-1]
    y2 = toe * (1 - math.cos(angle))
    r2 = r1 + (y1 - y2) / math.tan(angle)
    for k in (1, 2, 3):
        pts.append((r1 + (r2 - r1) * k / 3, y1 + (y2 - y1) * k / 3))
    rc = r2 + toe * math.sin(angle)
    for k in range(1, steps + 1):
        a = angle * (1 - k / steps)
        pts.append((rc - toe * math.sin(a), toe * (1 - math.cos(a))))
    return pts


def start_hut():
    flat = [(float(z), DECK) for z in range(int(PLATFORM_Z), 1)]
    ramp = flat + descent(*RAMP)
    access = [(PLATFORM_Z - r, y) for r, y in reversed(descent(*ACCESS))] + flat[:1]
    prof = access[:-1] + ramp
    # The deck: boards across, each its own tone, butted (a gap a tyre could
    # feel would have to be in the height field too).
    cum = [0.0]
    for (za, ya), (zb, yb) in zip(prof, prof[1:]):
        cum.append(cum[-1] + math.hypot(zb - za, yb - ya))

    def at(s):
        for i in range(len(prof) - 1):
            if s <= cum[i + 1] + 1e-9:
                f = (s - cum[i]) / (cum[i + 1] - cum[i])
                return (prof[i][0] + (prof[i + 1][0] - prof[i][0]) * f,
                        prof[i][1] + (prof[i + 1][1] - prof[i][1]) * f)
        return prof[-1]
    n = round(cum[-1] / 0.145)
    for i in range(n):
        (za, ya), (zb, yb) = at(cum[-1] * i / n), at(cum[-1] * (i + 1) / n)
        ou, ov = rnd.uniform(0, 4), rnd.uniform(0, 4)
        pc = Piece(rnd.uniform(0.84, 1.1))
        pc.poly([(-HALF, ya, za), (HALF, ya, za), (HALF, yb, zb), (-HALF, yb, zb)], 'planks',
                lambda p, nn, za=za, ya=ya, ou=ou, ov=ov: (math.hypot(p.z - za, p.y - ya) + ou, p.x + ov),
                out=(0, 1, 0))
        put(pc)
    # Boarded sides, down into the ground: the ramps are also a mound in the
    # height field, and this is what hides the two meeting.
    for sx in (-1, 1):
        pc = Piece(rnd.uniform(0.9, 1.0))
        for (za, ya), (zb, yb) in zip(prof, prof[1:]):
            pc.poly([(sx * HALF, -SKIRT, za), (sx * HALF, -SKIRT, zb), (sx * HALF, yb, zb), (sx * HALF, ya, za)],
                    'planks', lambda p, nn: (p.z, p.y), out=(sx, 0, 0))
        put(pc)
    # Sponsor boards along the platform's flanks.
    for sx in (-1, 1):
        x = sx * (HALF + 0.062)
        for y0, y1, role in ((0.2, 0.26, 'bannerWhite'), (0.26, 0.72, 'bannerRed'), (0.72, 0.78, 'bannerWhite')):
            box((x - 0.008, y0, PLATFORM_Z + 0.1), (x + 0.008, y1, -0.3), role, tex=plain, t=1.0,
                skip=('x-' if sx > 0 else 'x+',))
    # Edge beams under the deck's ends and a kerb down each side of both
    # ramps: the profile's toe, the middle and ends of each arc, the platform.
    line = [prof[i] for i in (0, 2, 5, 8, 10, 13, 17, 20, 22, 25, 28, 30)]
    for sx in (-1, 1):
        x = sx * (HALF + 0.025)
        for (za, ya), (zb, yb) in zip(line, line[1:]):
            member((x, ya - 0.1, za), (x, yb - 0.1, zb), 0.05, 0.2, 'timber', skip=('x-', 'x+', 'y-'))
            if ya < DECK or yb < DECK:
                member((sx * (HALF - 0.04), ya + 0.045, za), (sx * (HALF - 0.04), yb + 0.045, zb), 0.08, 0.09,
                       'timber', skip=('y-',))

    # The hut: four posts, plates, boarded sides, a doorway behind.
    ZB, ZF, XP, EAVE = -3.94, -1.46, 1.44, 3.3
    for sx in (-1, 1):
        for z in (ZB, ZF):
            box((sx * XP - 0.06, DECK, z - 0.06), (sx * XP + 0.06, EAVE, z + 0.06), 'timber', skip=('y-', 'y+'))
        member((sx * XP, EAVE + 0.07, ZB - 0.2), (sx * XP, EAVE + 0.07, ZF + 0.25), 0.12, 0.14, 'timber', skip=())
        box((sx * XP - 0.015, DECK, ZB + 0.06), (sx * XP + 0.015, EAVE, ZF - 0.06), 'planks', axis=1,
            skip=('y-', 'y+', 'z-', 'z+'))
        member((sx * XP - sx * 0.04, 2.15, ZB + 0.06), (sx * XP - sx * 0.04, 2.15, ZF - 0.06), 0.05, 0.1,
               'timber')
        # the jamb panel beside the doorway
        box((sx * 1.0, DECK, ZB - 0.015), (sx * (XP - 0.06), EAVE, ZB + 0.015), 'planks', axis=1,
            skip=('y-', 'y+'))
        box((sx * 1.0 - 0.05, DECK, ZB - 0.05), (sx * 1.0 + 0.05, EAVE - 0.07, ZB + 0.05), 'timber',
            skip=('y-', 'y+'))
    for z in (ZB, ZF):
        member((-XP - 0.06, EAVE - 0.0, z), (XP + 0.06, EAVE - 0.0, z), 0.12, 0.14, 'timber', skip=())
    pitch = math.radians(30)
    under = gable_roof(XP, EAVE + 0.14, pitch, 1.88, [ZB - 0.4, ZB, ZF, ZF + 0.5], 0.09, soffit='planks')
    rise = under(0) - (EAVE + 0.07)
    # boarded behind, and seen from inside through the open front
    for m in (frame((0, 0, ZB - 0.015), (-1, 0, 0)), frame((0, 0, ZB + 0.015), (1, 0, 0))):
        gable_wall(m, XP + 0.06, EAVE + 0.07, rise + 0.03, 'planks', lambda p, nn: (p.x, p.y), rows=2)
    # the open front's truss: rafters and a king post over the tie beam
    for sx in (-1, 1):
        for z in (ZF, ZB + 0.08):
            member((sx * (XP + 0.02), under(XP) - 0.065, z), (0, under(0) - 0.065, z), 0.08, 0.13, 'timber',
                   up=(sx * math.sin(pitch), math.cos(pitch), 0))
    box((-0.05, EAVE + 0.07, ZF - 0.05), (0.05, under(0) - 0.1, ZF + 0.05), 'timber', skip=('y-', 'y+'))
    member((0, under(0) - 0.09, ZB - 0.3), (0, under(0) - 0.09, ZF + 0.4), 0.1, 0.16, 'timber', skip=())

    # The gate at the platform's front edge.
    GX, GZ, BEAM = HALF + 0.09, -0.1, 3.63
    for sx in (-1, 1):
        box((sx * GX - 0.07, -SKIRT, GZ - 0.07), (sx * GX + 0.07, BEAM + 0.08, GZ + 0.07), 'timber',
            skip=('y-',))
        member((sx * (GX - 0.07), BEAM - 0.62, GZ), (sx * (GX - 0.69), BEAM - 0.04, GZ), 0.09, 0.09, 'timber')
        # the platform's side rails, hut to gate
        for y in (1.55, 2.02):
            member((sx * (XP + 0.02), y, ZF), (sx * (GX - 0.06), y, GZ), 0.05, 0.09, 'timber')
    member((-GX - 0.22, BEAM, GZ), (GX + 0.22, BEAM, GZ), 0.14, 0.16, 'timber', skip=())
    box((-HALF + 0.02, BEAM + 0.08, GZ - 0.016), (HALF - 0.02, BEAM + 0.6, GZ + 0.016), 'bannerRed', tex=plain,
        t=1.0)
    for face in (1, -1):
        put(lettering('START', 0.3, 'bannerWhite'),
            frame((0, BEAM + 0.34, GZ + face * 0.024), (face, 0, 0)))
        for y in (BEAM + 0.115, BEAM + 0.565):
            quad([(-HALF + 0.06, y - 0.014, GZ + face * 0.022), (HALF - 0.06, y - 0.014, GZ + face * 0.022),
                  (HALF - 0.06, y + 0.014, GZ + face * 0.022), (-HALF + 0.06, y + 0.014, GZ + face * 0.022)],
                 'bannerWhite', out=(0, 0, face))
    # The timing wand at shin height on the rider's left-hand post.
    box((GX - 0.17, DECK + 0.42, GZ - 0.05), (GX - 0.07, DECK + 0.58, GZ + 0.05), 'steelDark', tex=plain, t=1.0)
    tube((GX - 0.17, DECK + 0.5, GZ), (GX - 0.62, DECK + 0.5, GZ), 0.011, 'markerRed', n=4, t=1.0)
    return {
        'line': [DECK, 0.0],
        'ramp': [[round(z, 4), round(y, 4)] for z, y in ramp],
        'access': [[round(z, 4), round(y, 4)] for z, y in access],
        'rampShape': {'angle': round(RAMP[0], 5), 'crestRadius': RAMP[1], 'toeRadius': RAMP[2]},
        'accessShape': {'angle': round(ACCESS[0], 5), 'crestRadius': ACCESS[1], 'toeRadius': ACCESS[2]},
        'halfWidth': HALF,
        'gate': {'clearWidth': round(2 * (GX - 0.07), 3), 'clearHeight': round(BEAM - 0.08 - DECK, 3)},
        'doorway': {'width': 1.9, 'height': round(EAVE - 0.07 - DECK, 3), 'z': ZB},
        'below': SKIRT,
    }


# ---------------------------------------------------------------------------
# prop_finish_arch
# ---------------------------------------------------------------------------

ARCH_CLEAR = 6.0      # between the legs' inner faces
ARCH_TOP = 4.5        # top of the truss
TRUSS = 0.30          # the box truss's side, outside
BANNER = (3.75, 4.55)  # the ZIEL banner's lower and upper edge
ARCH_BELOW = 0.4      # the legs carry on under a cross slope


def truss(p0, p1, up, bay=0.5):
    """A 30 cm box truss: four chords and a zigzag of lacing on every face."""
    p0, p1 = Vector(p0), Vector(p1)
    m = frame(p0, p1 - p0, up)
    L = (p1 - p0).length
    h = TRUSS / 2 - 0.025
    corners = [(-h, -h), (h, -h), (h, h), (-h, h)]
    for cy, cz in corners:
        tube(m @ Vector((0, cy, cz)), m @ Vector((L, cy, cz)), 0.025, 'metal', n=4, caps=(True, True), t=1.0)
    n = round(L / bay)
    for f in range(4):
        a, b = corners[f], corners[(f + 1) % 4]
        for k in range(n):
            ca, cb = (a, b) if (k + f) % 2 == 0 else (b, a)
            tube(m @ Vector((L * k / n, *ca)), m @ Vector((L * (k + 1) / n, *cb)), 0.011, 'metal', n=3,
                 caps=(False, False), t=1.0)


def tripod(x, z, top, role_head):
    for i in range(3):
        a = TAU * i / 3 + 0.5
        tube((x, top, z), (x + 0.34 * math.cos(a), -0.15, z + 0.34 * math.sin(a)), 0.011, 'steelDark', n=3,
             caps=(False, False), t=1.0)
    box((x - 0.045, top, z - 0.07), (x + 0.045, top + 0.11, z + 0.07), role_head, tex=plain, t=1.0)


def finish_arch():
    lx = ARCH_CLEAR / 2 + TRUSS / 2
    for sx in (-1, 1):
        truss((sx * lx, -ARCH_BELOW, 0), (sx * lx, ARCH_TOP, 0), (0, 0, 1))
        box((sx * ARCH_CLEAR / 2, 0.0, -0.3), (sx * (ARCH_CLEAR / 2 + 0.55), 0.02, 0.3), 'metal', tex=plain, t=1.0)
        for z in (-0.21, 0.21):
            box((sx * (lx + 0.02) - 0.13, 0.02, z - 0.08), (sx * (lx + 0.02) + 0.13, 0.24, z + 0.08),
                'steelDark', tex=plain, t=rnd.uniform(0.9, 1.1), skip=('y-',))
    truss((-ARCH_CLEAR / 2, ARCH_TOP - TRUSS / 2, 0), (ARCH_CLEAR / 2, ARCH_TOP - TRUSS / 2, 0), (0, 1, 0))
    wide = ARCH_CLEAR / 2 + TRUSS
    for face in (-1, 1):
        z = face * (TRUSS / 2 + 0.012)
        for y0, y1, role in ((BANNER[0], BANNER[0] + 0.07, 'bannerWhite'),
                             (BANNER[0] + 0.07, BANNER[1] - 0.07, 'bannerRed'),
                             (BANNER[1] - 0.07, BANNER[1], 'bannerWhite')):
            box((-wide, y0, z - 0.008), (wide, y1, z + 0.008), role, tex=plain, t=1.0,
                skip=('y-', 'y+') if role == 'bannerRed' else ('y+',) if y0 == BANNER[0] else ('y-',))
        put(lettering('ZIEL', 0.46, 'bannerWhite', weight=0.03),
            frame((0, (BANNER[0] + BANNER[1]) / 2, z + face * 0.016), (face, 0, 0)))
        # scrims down the legs
        for sx in (-1, 1):
            box((sx * lx - TRUSS / 2, 0.55, z - 0.005), (sx * lx + TRUSS / 2, 3.45, z + 0.005), 'bannerRed',
                tex=plain, t=1.0)
            for y in (0.55, 3.31):
                box((sx * lx - TRUSS / 2, y, z + face * 0.005), (sx * lx + TRUSS / 2, y + 0.14, z + face * 0.009),
                    'bannerWhite', tex=plain, t=1.0, skip=('z-' if face > 0 else 'z+',))
    # Timing: the photocell and the timekeeper's case at the rider's left
    # foot, its reflector across the track.
    # Both tripods stand outside the opening the extras promise.
    tx = lx + 0.2
    tripod(tx, 0.62, 0.5, 'steelDark')
    quad([(tx - 0.046, 0.52, 0.585), (tx - 0.046, 0.52, 0.655), (tx - 0.046, 0.59, 0.655),
          (tx - 0.046, 0.59, 0.585)], 'glass', out=(-1, 0, 0))
    box((tx + 0.32, -0.2, 0.2), (tx + 0.78, 0.2, 0.56), 'signYellow', tex=plain, t=1.0, skip=('y-',))
    box((tx + 0.36, 0.2, 0.25), (tx + 0.74, 0.214, 0.51), 'steelDark', tex=plain, t=1.0, skip=('y-',))
    box((tx + 0.5, 0.214, 0.35), (tx + 0.6, 0.25, 0.41), 'steelDark', tex=plain, t=1.0, skip=('y-',))
    tripod(-tx, 0.62, 0.5, 'bannerWhite')
    return {'clearWidth': ARCH_CLEAR, 'clearHeight': BANNER[0], 'line': 0.0, 'below': ARCH_BELOW}


# ---------------------------------------------------------------------------
# prop_chalet
# ---------------------------------------------------------------------------

def chalet():
    HX, HZ = 4.5, 3.5
    DEPTH = 1.5          # the stone carries on this far under the ground
    BASE = 0.45          # top of the plinth: the ground floor's sill
    FLOOR = 2.55         # the balcony's floor: the foot of the logs
    COURSE, N = 0.30, 8  # the Blockbau storey's logs
    EAVE = FLOOR + COURSE * N
    E = 0.06             # the logs stand this far proud of the plaster
    PITCH = math.radians(25)
    EAVE_X = HX + E + 1.35
    VERGE = (-HZ - E - 1.0, HZ + E + 1.75)

    box((-HX - 0.06, -DEPTH, -HZ - 0.06), (HX + 0.06, BASE, HZ + 0.06), 'stone', tex=metres, skip=('y-',), t=0.95)

    # (centre along the wall from its middle, width, sill above the storey's
    # foot, height, shutters, flowers) — a door is the entry with sill 0.
    ground = {
        'front': [(-2.7, 1.0, 0.75, 1.1, True, True), (0.0, 1.05, 0.0, 1.95, False, False),
                  (2.7, 1.0, 0.75, 1.1, True, True)],
        'right': [(-1.6, 0.9, 0.75, 1.1, True, False), (1.6, 0.9, 0.75, 1.1, True, False)],
        'back': [(-2.4, 0.8, 0.95, 0.8, False, False), (2.4, 0.8, 0.95, 0.8, False, False)],
        'left': [(-1.6, 0.9, 0.75, 1.1, True, False), (1.6, 0.9, 0.75, 1.1, True, False)],
    }
    upper = {
        'front': [(-2.75, 1.2, 0.9, 1.2, True, False), (0.0, 0.95, 0.0, 2.1, False, False),
                  (2.75, 1.2, 0.9, 1.2, True, False)],
        'right': [(-1.6, 1.0, 0.9, 1.2, True, True), (1.6, 1.0, 0.9, 1.2, True, True)],
        'back': [(-2.4, 1.0, 0.9, 1.2, False, False), (2.4, 1.0, 0.9, 1.2, False, False)],
        'left': [(-1.6, 1.0, 0.9, 1.2, True, True), (1.6, 1.0, 0.9, 1.2, True, True)],
    }

    def frames(e):
        hx, hz = HX + e, HZ + e
        return {'front': (frame((-hx, 0, hz), (1, 0, 0)), 2 * hx), 'right': (frame((hx, 0, hz), (0, 0, -1)), 2 * hz),
                'back': (frame((hx, 0, -hz), (-1, 0, 0)), 2 * hx), 'left': (frame((-hx, 0, -hz), (0, 0, 1)), 2 * hz)}

    for storey, e, y0, y1, role, depth in ((ground, 0.0, BASE, FLOOR, 'plaster', 0.24),
                                           (upper, E, FLOOR, EAVE, 'timberDark', 0.11)):
        logs = role == 'timberDark'
        ou, ov = rnd.uniform(0, 4), rnd.uniform(0, 4)
        for side, (m, width) in frames(e).items():
            cuts = [(width / 2 + c - w / 2, width / 2 + c + w / 2, y0 + sill, y0 + sill + h)
                    for c, w, sill, h, _, _ in storey[side]]
            wall(m, width, y0, y1, role, (lambda p, nn, ou=ou, ov=ov: (p.y + ou, p.x + ov)) if logs else metres,
                 cuts, step=(3.0, COURSE if logs else 0.55), courses=logs)
            for cut, (c, w, sill, h, shut, flowers) in zip(cuts, storey[side]):
                if sill > 0:
                    window(m, *cut, depth, role, shutters=shut, flowers=flowers)
                else:
                    door(m, *cut, depth, role, glazed=logs)

    # Blockbau: every log runs on past the corner it is notched into, the
    # two walls' courses half a log out of step.
    for sx in (-1, 1):
        for sz in (-1, 1):
            cx, cz = sx * (HX + E), sz * (HZ + E)
            for k in range(N):
                y = FLOOR + COURSE * k
                box((cx, y + 0.02, cz - sz * 0.17), (cx + sx * 0.21, y + COURSE - 0.02, cz), 'timberDark', axis=0,
                    skip=('x-' if sx > 0 else 'x+',))
                if k < N - 1:
                    y += COURSE / 2
                    box((cx - sx * 0.17, y + 0.02, cz), (cx, y + COURSE - 0.02, cz + sz * 0.21), 'timberDark',
                        axis=2, skip=('z-' if sz > 0 else 'z+',))

    # The roof, its purlins, the struts under the front overhang, rafter tails.
    under = gable_roof(HX + E, EAVE, PITCH, EAVE_X, [VERGE[0], -HZ - E, HZ + E, VERGE[1]], 0.18)
    tv = 0.18 / math.cos(PITCH)
    ridge = under(0) + tv
    member((0, ridge + 0.02, VERGE[0] - 0.02), (0, ridge + 0.02, VERGE[1] + 0.02), 0.26, 0.07, 'timber', skip=())
    front = HZ + E
    for x in (0.0, -2.4, 2.4, -HX - E + 0.1, HX + E - 0.1):
        y = under(x) - 0.12 - (0.03 if x else 0.0)
        member((x, y, VERGE[0] + 0.12), (x, y, VERGE[1] - 0.12), 0.2, 0.24, 'timberDark', skip=())
        if abs(x) < 3:
            member((x, y - 1.0, front), (x, y - 0.1, front + 0.95), 0.11, 0.13, 'timberDark')
    for sgn in (1, -1):
        for i in range(11):
            z = VERGE[0] + 0.35 + (VERGE[1] - VERGE[0] - 0.7) * i / 10
            xa, xb = HX + E, EAVE_X - 0.06
            member((sgn * xa, under(xa) - 0.075, z), (sgn * xb, under(xb) - 0.075, z), 0.09, 0.15, 'timberDark',
                   up=(sgn * math.sin(PITCH), math.cos(PITCH), 0), skip=('x-', 'y+'))
        # verge boards with a sawn edge on the front gable
        for z, face in ((VERGE[1], 1), (VERGE[0], -1)):
            a = Vector((sgn * (EAVE_X + 0.02), under(EAVE_X) + tv / 2 - 0.03, z + face * 0.02))
            b = Vector((0, under(0) + tv / 2 - 0.03, z + face * 0.02))
            member(a, b, 0.04, 0.3, 'timber', up=(sgn * math.sin(PITCH), math.cos(PITCH), 0))
            if face > 0:
                down = Vector((-sgn * math.sin(PITCH), -math.cos(PITCH), 0))
                teeth(a + down * 0.15, b + down * 0.15, down * 0.09, 0.2, 'timber')
    roof_stones(under, tv, PITCH, (1.3, 3.2, 5.0), (VERGE[0] + 0.25, VERGE[1] - 0.25), 5)

    # Gables: upright boards, a shuttered loft window in the front one.
    rise = under(0) - EAVE
    mf, mb = frame((0, 0, front), (1, 0, 0)), frame((0, 0, -front), (-1, 0, 0))
    ou = rnd.uniform(0, 4)
    for m in (mf, mb):
        gable_wall(m, HX + E, EAVE, rise, 'timberDark', lambda p, nn: (p.x + ou, p.y))
    box((-0.42, EAVE + 0.42, 0.0), (0.42, EAVE + 1.22, 0.04), 'timber', axis=1, skip=('z-',)).xf(mf)
    for a, b, c, d in ((-0.5, 0.5, EAVE + 0.34, EAVE + 0.42), (-0.5, 0.5, EAVE + 1.22, EAVE + 1.3),
                       (-0.5, -0.42, EAVE + 0.42, EAVE + 1.22), (0.42, 0.5, EAVE + 0.42, EAVE + 1.22),
                       (-0.015, 0.015, EAVE + 0.42, EAVE + 1.22)):
        box((a, c, 0.0), (b, d, 0.06), 'timberDark', skip=('z-',)).xf(mf)

    # The Laube: a balcony the width of the front, on the floor beams' ends.
    BZ = front + 1.15
    BX = HX + E + 0.2
    for x in (-4.3, -2.58, -0.86, 0.86, 2.58, 4.3):
        member((x, FLOOR - 0.15, HZ - 0.1), (x, FLOOR - 0.15, BZ + 0.1), 0.14, 0.18, 'timberDark',
               skip=('x-',))
        member((x, FLOOR - 1.0, HZ), (x, FLOOR - 0.22, HZ + 0.8), 0.1, 0.12, 'timberDark')
    box((-BX, FLOOR - 0.06, front), (BX, FLOOR - 0.015, BZ), 'planks', axis=0)
    box((-BX - 0.02, FLOOR - 0.2, BZ), (BX + 0.02, FLOOR, BZ + 0.035), 'timber', axis=0)
    teeth((-BX, FLOOR - 0.2, BZ + 0.018), (BX, FLOOR - 0.2, BZ + 0.018), (0, -0.09, 0), 0.19, 'timber')
    RAIL = FLOOR + 0.98
    runs = [((-BX + 0.045, BZ - 0.045), (BX - 0.045, BZ - 0.045)),
            ((-BX + 0.045, front), (-BX + 0.045, BZ - 0.045)),
            ((BX - 0.045, front), (BX - 0.045, BZ - 0.045))]
    for (xa, za), (xb, zb) in runs:
        a, b = Vector((xa, 0, za)), Vector((xb, 0, zb))
        up = Vector((0, 1, 0))
        member(a + up * RAIL, b + up * RAIL, 0.11, 0.06, 'timber', skip=())
        member(a + up * (FLOOR + 0.12), b + up * (FLOOR + 0.12), 0.06, 0.06, 'timber')
        L = (b - a).length
        posts = max(1, round(L / 2.4))
        for i in range(posts + 1):
            p = a.lerp(b, i / posts)
            if i < posts or za == zb:
                box((p.x - 0.045, FLOOR - 0.015, p.z - 0.045), (p.x + 0.045, RAIL - 0.03, p.z + 0.045),
                    'timber', skip=('y-', 'y+'))
        # sawn balusters: boards cut to a waist, so a diamond opens between
        # each pair
        n = round(L / 0.24)
        m = frame(a, b - a)
        hw, lo, hi = L / n / 2 - 0.012, FLOOR + 0.15, RAIL - 0.03
        mid, d = (lo + hi) / 2, (hi - lo) / 2
        for i in range(n):
            c = L * (i + 0.5) / n
            outline = [(c - hw, lo), (c + hw, lo), (c + hw, mid - d * 0.42), (c + hw * 0.42, mid),
                       (c + hw, mid + d * 0.42), (c + hw, hi), (c - hw, hi), (c - hw, mid + d * 0.42),
                       (c - hw * 0.42, mid), (c - hw, mid - d * 0.42)]
            pc = Piece(tone())
            pc.slab(outline, -0.011, 0.011, 'timber', grain(1), rim=False)
            put(pc, m)
    for c in (-3.5, -1.2, 1.2, 3.5):
        flower_box(mf, c - 0.85, c + 0.85, RAIL - 0.04, 1.15 + 0.02, depth=0.2)

    # The flag, on a staff raked out from the balcony's corner. It hangs
    # plumb from the staff, so it is a sheared square.
    foot = Vector((BX - 0.5, RAIL - 0.05, BZ - 0.02))
    rake = Vector((0.1, 0.78, 0.62)).normalized()
    tube(foot, foot + rake * 2.3, 0.02, 'timber', n=5, caps=(False, True))
    S = 0.95
    hoist = foot + rake * (2.25 - S / rake.z)

    def cloth(u, v, off=0.0):
        return hoist + rake * (u * S / rake.z) - Vector((0, v * S, 0)) + Vector((off, 0, 0))
    flag = Piece(1.0)
    flag.cast = False
    for face in (1, -1):
        o = (face, 0, 0)
        flag.poly([cloth(0, 0), cloth(1, 0), cloth(1, 1), cloth(0, 1)], 'bannerRed', plain, out=o)
        for ua, ub, va, vb in ((0.2, 0.8, 0.4, 0.6), (0.4, 0.6, 0.2, 0.8)):
            e = face * 0.006
            flag.poly([cloth(ua, va, e), cloth(ub, va, e), cloth(ub, vb, e), cloth(ua, vb, e)], 'bannerWhite', plain,
                      out=o)
    put(flag)

    # Chimney: a plastered stack under a stone slab on four stub piers.
    cx, cz = 1.7, -0.9
    box((cx - 0.36, under(cx + 0.36) + tv - 0.1, cz - 0.36), (cx + 0.36, ridge + 0.75, cz + 0.36), 'plaster',
        tex=metres, skip=('y-',), t=0.92)
    top = ridge + 0.75
    for sx in (-1, 1):
        for sz in (-1, 1):
            box((cx + sx * 0.3 - 0.07, top, cz + sz * 0.3 - 0.07), (cx + sx * 0.3 + 0.07, top + 0.18, cz + sz * 0.3 + 0.07),
                'stone', tex=metres, skip=('y-', 'y+'))
    box((cx - 0.5, top + 0.18, cz - 0.5), (cx + 0.5, top + 0.26, cz + 0.5), 'stone', tex=metres, t=0.85)

    # Stone steps to the door and a bench in the sun beside it.
    for k, (half, out) in enumerate(((0.95, 0.95), (0.8, 0.62), (0.65, 0.3))):
        box((-half, -DEPTH / 2, HZ), (half, 0.15 * (k + 1), HZ + 0.06 + out), 'stone', tex=metres, skip=('y-', 'z-'))
    for x in (1.25, 2.55):
        box((x - 0.05, -0.4, HZ + 0.08), (x + 0.05, BASE, HZ + 0.42), 'timber', axis=1, skip=('y-', 'y+'))
    box((1.05, BASE, HZ + 0.07), (2.75, BASE + 0.05, HZ + 0.45), 'timber', axis=0)
    return {'footprint': [HX, HZ], 'height': round(ridge, 3), 'eave': [round(EAVE_X, 3), round(under(EAVE_X), 3)],
            'roof': [round(EAVE_X, 3), round(VERGE[0], 3), round(VERGE[1], 3)], 'chimney': [cx, round(top + 0.26, 3), cz],
            'below': DEPTH}


def door(m, x0, x1, y0, y1, depth, wall_role, glazed=False):
    """A boarded door in its reveal; the balcony's has a light in it."""
    first = len(kit.PIECES)
    pc = Piece(1.0)
    for pts, out in (([(x0, y0, 0), (x0, y0, -depth), (x0, y1, -depth), (x0, y1, 0)], (1, 0, 0)),
                     ([(x1, y0, 0), (x1, y0, -depth), (x1, y1, -depth), (x1, y1, 0)], (-1, 0, 0)),
                     ([(x0, y0, 0), (x1, y0, 0), (x1, y0, -depth), (x0, y0, -depth)], (0, 1, 0)),
                     ([(x0, y1, 0), (x1, y1, 0), (x1, y1, -depth), (x0, y1, -depth)], (0, -1, 0))):
        pc.poly(pts, wall_role, metres, out=out)
    put(pc, m)
    leaf = Piece(tone())
    split = y0 + (y1 - y0) * 0.55 if glazed else y1
    leaf.poly([(x0, y0, -depth), (x1, y0, -depth), (x1, split, -depth), (x0, split, -depth)], 'planks', grain(1),
              out=(0, 0, 1))
    if glazed:
        leaf.poly([(x0, split, -depth), (x1, split, -depth), (x1, y1, -depth), (x0, y1, -depth)], 'glass', plain,
                  out=(0, 0, 1))
    put(leaf, m)
    fw, z = 0.07, -depth + 0.014
    fr = Piece(tone())
    for a, b, c, d in ((x0, x0 + fw, y0, y1), (x1 - fw, x1, y0, y1), (x0 + fw, x1 - fw, y1 - fw, y1),
                       (x0 + fw, x1 - fw, split - 0.03, split + 0.03)):
        fr.poly([(a, c, z), (b, c, z), (b, d, z), (a, d, z)], 'timber', grain(1 if b - a < d - c else 0),
                out=(0, 0, 1))
    put(fr, m)
    box((x1 - 0.2, y0 + 0.98, -depth), (x1 - 0.16, y0 + 1.1, -depth + 0.05), 'steelDark', tex=plain, t=1.0,
        skip=('z-',)).xf(m)
    trim(first)


# ---------------------------------------------------------------------------
# prop_hay_barn
# ---------------------------------------------------------------------------

def hay_barn():
    HX, HZ = 2.0, 2.5
    DEPTH = 1.0
    POST = 0.62          # top of the stone posts
    SILL = POST + 0.09   # top of the mouse stones: foot of the sill beams
    COURSE, N = 0.26, 8
    FOOT = SILL + 0.22   # foot of the logs
    PLATE = FOOT + COURSE * (N + 0.5)
    PITCH = math.radians(27)
    T = 0.16             # a log's thickness through the wall

    for sx in (-1, 1):
        for sz in (-1, 1):
            x, z = sx * (HX - 0.2), sz * (HZ - 0.2)
            stone((x, (POST - DEPTH) / 2, z), (0.5, POST + DEPTH, 0.5), squash=0.86, jitter=0.07)
            pc = Piece(rnd.uniform(0.85, 1.05), crease=50.0)
            ring = [(x + 0.47 * math.cos(TAU * i / 8 + 0.3) * rnd.uniform(0.88, 1.1),
                     z + 0.47 * math.sin(TAU * i / 8 + 0.3) * rnd.uniform(0.88, 1.1)) for i in range(8)]
            lo = [pc.vert((a, POST, b)) for a, b in ring]
            hi = [pc.vert((a, SILL, b)) for a, b in ring]
            pc.face(hi, 'stone', metres, out=(0, 1, 0))
            pc.face(lo, 'stone', metres, out=(0, -1, 0))
            for i in range(8):
                j = (i + 1) % 8
                mid = (pc.v[lo[i]] + pc.v[lo[j]]) / 2
                pc.face([lo[i], lo[j], hi[j], hi[i]], 'stone', metres, out=(mid.x - x, 0, mid.z - z))
            put(pc)
        # the sill beam, deep enough to carry the side wall's first log
        box((sx * (HX - 0.2) - 0.1, SILL, -HZ - 0.25), (sx * (HX - 0.2) + 0.1, FOOT + COURSE / 2, HZ + 0.25),
            'timberDark', axis=2)
    # Logs: the side walls' courses half a log above the end walls', every
    # log running past its corners; a finger of daylight between courses.
    for k in range(N):
        y = FOOT + COURSE * k
        for sz in (-1, 1):
            z = sz * (HZ - T / 2)
            box((-HX - 0.24, y + 0.012, z - T / 2), (HX + 0.24, y + COURSE - 0.012, z + T / 2), 'timberDark', axis=0)
        y += COURSE / 2
        for sx in (-1, 1):
            x = sx * (HX - T / 2)
            box((x - T / 2, y + 0.012, -HZ - 0.24), (x + T / 2, y + COURSE - 0.012, HZ + 0.24), 'timberDark', axis=2)
    # the dark of the hay behind the gaps
    box((-HX + T + 0.01, FOOT, -HZ + T + 0.01), (HX - T - 0.01, PLATE, HZ - T - 0.01), 'timberDark', tex=plain,
        skip=('y+',), t=0.5)
    box((-HX + T, SILL + 0.18, -HZ + T), (HX - T, FOOT + 0.01, HZ - T), 'planks', axis=2, skip=('y+',))
    under = gable_roof(HX, PLATE, PITCH, HX + 0.62, [-HZ - 0.7, -HZ, HZ, HZ + 0.8], 0.1, soffit='planks')
    tv = 0.1 / math.cos(PITCH)
    ou = rnd.uniform(0, 4)
    for m in (frame((0, 0, HZ), (1, 0, 0)), frame((0, 0, -HZ), (-1, 0, 0))):
        # upright boards from the end wall's last log to the roof
        quad([(-HX, PLATE - COURSE / 2, 0), (HX, PLATE - COURSE / 2, 0), (HX, PLATE, 0), (-HX, PLATE, 0)],
             'planks', lambda p, nn: (p.x + ou, p.y), out=(0, 0, 1)).xf(m)
        gable_wall(m, HX, PLATE, under(0) - PLATE, 'planks', lambda p, nn: (p.x + ou, p.y), rows=2)
    for x in (0.0, -1.0, 1.0):
        y = under(x) - 0.09
        member((x, y, -HZ - 0.6), (x, y, HZ + 0.7), 0.15, 0.18, 'timberDark', skip=())
    for sgn in (1, -1):
        for z, face in ((HZ + 0.8, 1), (-HZ - 0.7, -1)):
            member((sgn * (HX + 0.64), under(HX + 0.62) + tv / 2 - 0.02, z + face * 0.015),
                   (0, under(0) + tv / 2 - 0.02, z + face * 0.015), 0.03, 0.2, 'timber',
                   up=(sgn * math.sin(PITCH), math.cos(PITCH), 0))
    roof_stones(under, tv, PITCH, (0.75, 1.95), (-HZ - 0.5, HZ + 0.6), 3, size=(0.55, 0.22, 0.42))
    # The door, hung on the front wall's face, and the hatch the hay goes
    # in by under the gable.
    mf = frame((0, 0, HZ), (1, 0, 0))
    box((-0.5, FOOT + 0.02, 0.0), (0.5, FOOT + 1.72, 0.035), 'planks', axis=1, skip=('z-',)).xf(mf)
    for y in (FOOT + 0.3, FOOT + 1.45):
        box((-0.5, y - 0.05, 0.035), (0.5, y + 0.05, 0.06), 'timber', axis=0, skip=('z-',)).xf(mf)
    for x in (-0.57, 0.57):
        box((x - 0.05, FOOT, 0.0), (x + 0.05, FOOT + 1.8, 0.07), 'timber', axis=1, skip=('z-',)).xf(mf)
    box((-0.62, FOOT + 1.74, 0.0), (0.62, FOOT + 1.86, 0.08), 'timber', axis=0, skip=('z-',)).xf(mf)
    box((0.36, FOOT + 0.82, 0.035), (0.4, FOOT + 0.94, 0.08), 'steelDark', tex=plain, t=1.0, skip=('z-',)).xf(mf)
    box((-0.3, PLATE + 0.12, 0.0), (0.3, PLATE + 0.72, 0.03), 'timberDark', axis=1, skip=('z-',), t=0.8).xf(mf)
    # the stone you step up to the door from
    stone((0, (0.3 - DEPTH) / 2, HZ + 0.75), (1.5, 0.3 + DEPTH, 1.3), squash=0.94, jitter=0.05)
    stone((0.05, 0.45, HZ + 0.42), (1.05, 0.34, 0.6), squash=0.9, jitter=0.07)
    return {'footprint': [HX, HZ], 'height': round(under(0) + tv, 3), 'floor': round(FOOT, 3), 'below': DEPTH}


# ---------------------------------------------------------------------------
# Small furniture
# ---------------------------------------------------------------------------

FENCE_BAY = 2.5


def fence():
    tube((0, -0.45, 0), (0, 1.12, 0), 0.058, 'timber', n=6, caps=(False, False))
    tube((0, 1.12, 0), (0, 1.2, 0), 0.058, 'timber', n=6, r1=0.02, caps=(False, True))
    # Split rails nailed to the post's front. Each tapers and laps onto the
    # next bay's post, so chained bays overlap thin end inside thick end and
    # no two faces lie in one plane.
    for y, r in ((1.0, 0.045), (0.66, 0.05), (0.33, 0.042)):
        pc = Piece(tone(), crease=50.0)
        tex = grain(0)
        sect = [(-r, 0.0), (-r * 0.72, r * 0.8), (0.0, r * 1.15), (r * 0.72, r * 0.8), (r, 0.0)]
        ends = []
        for x, k in ((-0.05, 1.0), (FENCE_BAY + 0.07, 0.8)):
            ends.append([pc.vert((x, y + a * k, 0.058 + b * k)) for a, b in sect])
        for i in range(5):
            j = (i + 1) % 5
            a = (pc.v[ends[0][i]] + pc.v[ends[0][j]]) / 2
            pc.face([ends[0][i], ends[0][j], ends[1][j], ends[1][i]], 'timber', tex, out=(0, a.y - y, a.z - 0.07))
        pc.face(ends[0], 'timber', tex, out=(-1, 0, 0))
        pc.face(ends[1], 'timber', tex, out=(1, 0, 0))
        put(pc)
    return {'bay': FENCE_BAY, 'height': 1.2, 'below': 0.45}


TAPE_CLIP = 0.9


def tape_pole():
    tube((0, -0.3, 0), (0, 1.2, 0), 0.016, 'fibreglass', n=5, caps=(False, True), t=1.0)
    tube((0, TAPE_CLIP - 0.045, 0), (0, TAPE_CLIP + 0.045, 0), 0.022, 'tape', n=5, caps=(True, True), t=1.0)
    box((0.016, TAPE_CLIP - 0.02, -0.012), (0.05, TAPE_CLIP + 0.02, 0.012), 'steelDark', tex=plain, t=1.0,
        skip=('x-',))
    return {'clip': TAPE_CLIP, 'height': 1.2, 'below': 0.3}


def blade(m):
    """A Wanderweg blade in its own frame: x from the pole to the point, y
    up, both faces drawn. Yellow, lettered in black, the point painted
    white-red-white: a mountain trail."""
    h, t = 0.075, 0.006
    fields = [('signYellow', [(-0.05, -h), (0.44, -h), (0.44, h), (-0.05, h)]),
              ('bannerWhite', [(0.44, -h), (0.475, -h), (0.475, h), (0.44, h)]),
              ('markerRed', [(0.475, -h), (0.53, -h), (0.53, h), (0.475, h)]),
              ('bannerWhite', [(0.53, -h), (0.57, -h), (0.66, 0.0), (0.57, h), (0.53, h)])]
    words = [(0.02, 0.33, 0.014, 0.046), (0.02, 0.24, -0.046, -0.014), (0.36, 0.42, 0.014, 0.046)]
    pc = Piece(1.0)
    for face in (1, -1):
        for role, pts in fields:
            pc.poly([(x, y, face * t) for x, y in pts], role, plain, out=(0, 0, face))
        for a, b, c, d in words:
            # Each face is set to be read from its own side: the name
            # starts at the reader's left, which behind is the point's end.
            xa, xb = (a, b) if face > 0 else (0.44 - b, 0.44 - a)
            pc.poly([(xa, c, face * (t + 0.004)), (xb, c, face * (t + 0.004)), (xb, d, face * (t + 0.004)),
                     (xa, d, face * (t + 0.004))], 'signBlack', plain, out=(0, 0, face))
    outline = [(-0.05, -h), (0.57, -h), (0.66, 0.0), (0.57, h), (-0.05, h)]
    for i in range(5):
        (xa, ya), (xb, yb) = outline[i], outline[(i + 1) % 5]
        pc.poly([(xa, ya, -t), (xb, yb, -t), (xb, yb, t), (xa, ya, t)], 'metal', plain,
                out=(yb - ya, xa - xb, 0))
    put(pc, m)


def sign():
    R = 0.03
    tube((0, -0.5, 0), (0, 2.4, 0), R, 'metal', n=8, caps=(False, True), t=1.0)
    for y, yaw in ((2.1, 0.35), (1.93, 0.35 + math.pi), (1.76, 1.75)):
        d = Vector((math.cos(yaw), 0, math.sin(yaw)))
        side = Vector((-d.z, 0, d.x))
        blade(frame(Vector((0, y, 0)) + side * (R + 0.012), d))
        tube((0, y - 0.05, 0), (0, y + 0.05, 0), R + 0.007, 'metal', n=6, caps=(False, False), t=0.8)
    # the white plate that says where you are and how high
    m = frame((0, 2.29, R + 0.01), (1, 0, 0))
    box((-0.19, -0.06, -0.004), (0.19, 0.06, 0.004), 'bannerWhite', tex=plain, t=1.0).xf(m)
    for face in (1, -1):
        for a, b, c, d in ((-0.14, 0.14, 0.008, 0.04), (-0.07, 0.07, -0.04, -0.012)):
            quad([(a, c, face * 0.008), (b, c, face * 0.008), (b, d, face * 0.008), (a, d, face * 0.008)],
                 'signBlack', out=(0, 0, face)).xf(m)
    return {'height': 2.4, 'below': 0.5}


def marker():
    s = 0.05
    bands = [(-0.4, 0.6, 'timber'), (0.6, 0.69, 'bannerWhite'), (0.69, 0.79, 'markerRed'),
             (0.79, 0.88, 'bannerWhite'), (0.88, 0.94, 'timber')]
    tex = grain(1)
    pc = Piece(1.0)
    for y0, y1, role in bands:
        pc.box((-s, y0, -s), (s, y1, s), role, tex if role == 'timber' else plain, skip=('y-', 'y+'))
    apex = pc.vert((0, 1.0, 0))
    top = [pc.vert((x, 0.94, z)) for x, z in ((-s, -s), (s, -s), (s, s), (-s, s))]
    for i in range(4):
        a, b = top[i], top[(i + 1) % 4]
        mid = (pc.v[a] + pc.v[b]) / 2
        pc.face([a, b, apex], 'timber', tex, out=(mid.x, 0.5, mid.z))
    put(pc)
    return {'height': 1.0, 'below': 0.4}


BRIDGE_HALF = 1.2


def bridge():
    # Deck boards across the stringers, a centimetre apart: the same joint
    # the height field has.
    for i in range(5):
        z0 = i * 0.2 + 0.005
        box((-BRIDGE_HALF, -0.05, z0), (BRIDGE_HALF, 0.0, z0 + 0.19), 'planks', axis=0)
    for x in (-0.95, 0.0, 0.95):
        box((x - 0.07, -0.3, 0.0), (x + 0.07, -0.05, 1.0), 'timberDark', axis=2, skip=('y+',))
    for sx in (-1, 1):
        x = sx * (BRIDGE_HALF - 0.09)
        box((x - 0.05, 0.07, 0.0), (x + 0.05, 0.17, 1.0), 'timber', axis=2)
        for z in (0.25, 0.75):
            box((x - 0.045, 0.0, z - 0.09), (x + 0.045, 0.07, z + 0.09), 'timber', axis=2, skip=('y-', 'y+'))
    return {'length': 1.0, 'halfWidth': BRIDGE_HALF, 'deck': 0.0, 'kerb': 0.17, 'below': 0.3}


def bench():
    L = 0.9
    lean = math.radians(12)
    for z in (0.06, 0.25):
        box((-L, 0.42, z - 0.085), (L, 0.465, z + 0.085), 'timber', axis=0)
    back = Vector((0, math.cos(lean), -math.sin(lean)))
    foot = Vector((0, 0.42, -0.07))
    for d in (0.2, 0.39):
        c = foot + back * d
        member((-L, c.y, c.z), (L, c.y, c.z), 0.04, 0.16, 'timber', up=back, skip=())
    for sx in (-1, 1):
        x = sx * (L - 0.22)
        box((x - 0.04, -0.25, 0.26), (x + 0.04, 0.42, 0.34), 'timberDark', axis=1, skip=('y-', 'y+'))
        a = foot - back * 0.7 + Vector((x, 0, -0.055))
        member(a, a + back * 1.2, 0.08, 0.07, 'timberDark', up=(0, 0, 1), skip=('x-',))
        member((x, 0.38, -0.1), (x, 0.38, 0.34), 0.07, 0.08, 'timberDark', skip=())
    return {'seat': 0.465, 'halfLength': L, 'below': 0.27}


# ---------------------------------------------------------------------------
# Building, exporting, previewing
# ---------------------------------------------------------------------------

# name → (builder, triangle budget, ground height the occlusion is cast
# against: None for the bridge, which hangs over a stream)
PROPS = {
    'prop_start_hut': (start_hut, 1600, 0.0),
    'prop_finish_arch': (finish_arch, 1800, 0.0),
    'prop_chalet': (chalet, 6000, 0.0),
    'prop_hay_barn': (hay_barn, 1500, 0.0),
    'prop_fence': (fence, 150, 0.0),
    'prop_tape_pole': (tape_pole, 40, 0.0),
    'prop_sign': (sign, 320, 0.0),
    'prop_marker': (marker, 80, 0.0),
    'prop_bridge': (bridge, 200, None),
    'prop_bench': (bench, 150, 0.0),
}
TOTAL_BUDGET = 14000

# Preview colours only: the game owns the looks.
LOOKS = {
    'timber': '#8a6a48', 'timberDark': '#4b3524', 'planks': '#8d8576', 'roof': '#6e6860',
    'stone': '#8b8a84', 'plaster': '#e9e4d8', 'metal': '#b4b8bc', 'steelDark': '#2b2d31',
    'bannerRed': '#d3222a', 'bannerWhite': '#f3f3ee', 'signYellow': '#f2c200', 'signBlack': '#17171b',
    'markerRed': '#d21f26', 'glass': '#1b2630', 'flowerRed': '#d1202c', 'leafGreen': '#3f6b2a',
    'fibreglass': '#e9e3d0', 'tape': '#e03a2c',
}


def build(only=None):
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    col = bpy.data.collections.new('props')
    bpy.context.scene.collection.children.link(col)
    obs = []
    total = 0
    for name, (fn, budget, ground) in PROPS.items():
        if only and name.removeprefix('prop_') not in only:
            continue
        kit.PIECES.clear()
        extras = fn()
        ob = kit.realise(name, col, ground)
        for k, v in extras.items():
            ob[k] = v
        n = kit.tris(ob)
        total += n
        print('%s: %d triangles (budget %d), %d vertices' % (name, n, budget, len(ob.data.vertices)))
        assert n <= budget, name
        unknown = {m.name for m in ob.data.materials} - set(LOOKS)
        assert not unknown, unknown
        obs.append(ob)
    print('props: %d triangles (budget %d)' % (total, TOTAL_BUDGET))
    assert total <= TOTAL_BUDGET
    return obs


def hex_lin(h):
    def lin(c):
        c /= 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (*(lin(int(h[i:i + 2], 16)) for i in (1, 3, 5)), 1.0)


def preview(obs, out_dir):
    """Each prop on a meadow under the game's sun, Cycles on the CPU: flat
    role colours times the two baked attributes."""
    os.makedirs(out_dir, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 16
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 960, 540
    scene.view_settings.view_transform = 'AgX'
    for mat in bpy.data.materials:
        if mat.name not in LOOKS:
            continue
        mat.use_nodes = True
        nodes, links = mat.node_tree.nodes, mat.node_tree.links
        bsdf = nodes.get('Principled BSDF')
        bsdf.inputs['Roughness'].default_value = 0.35 if mat.name in ('glass', 'metal') else 0.85
        bsdf.inputs['Metallic'].default_value = 1.0 if mat.name == 'metal' else 0.0
        mix = None
        for attr in ('_AO', '_TONE'):
            a = nodes.new('ShaderNodeAttribute')
            a.attribute_name = attr
            mul = nodes.new('ShaderNodeMix')
            mul.data_type = 'RGBA'
            mul.blend_type = 'MULTIPLY'
            mul.inputs['Factor'].default_value = 1.0
            if mix is None:
                mul.inputs[6].default_value = hex_lin(LOOKS[mat.name])
            else:
                links.new(mix.outputs[2], mul.inputs[6])
            links.new(a.outputs['Fac'], mul.inputs[7])
            mix = mul
        links.new(mix.outputs[2], bsdf.inputs['Base Color'])
    me = bpy.data.meshes.new('meadow')
    me.from_pydata([(-200, -200, 0), (200, -200, 0), (200, 200, 0), (-200, 200, 0)], [], [(0, 1, 2, 3)])
    grass = bpy.data.materials.new('pv_meadow')
    grass.use_nodes = True
    grass.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value = (0.13, 0.2, 0.05, 1)
    me.materials.append(grass)
    meadow = bpy.data.objects.new('meadow', me)
    scene.collection.objects.link(meadow)
    light = bpy.data.lights.new('sun', 'SUN')
    light.energy = 4.0
    light.angle = math.radians(1.0)
    sun = bpy.data.objects.new('sun', light)
    scene.collection.objects.link(sun)
    # SKY.sunDir (js/config/sky.js), ground to sun, in Blender's axes.
    sun.rotation_euler = Vector(kit.B((-0.6134, 0.6157, 0.4947))).to_track_quat('Z', 'Y').to_euler()
    world = scene.world or bpy.data.worlds.new('World')
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    bg.inputs[0].default_value = (0.45, 0.62, 0.9, 1)
    bg.inputs[1].default_value = 1.0
    cd = bpy.data.cameras.new('cam')
    cd.lens = 35
    cam = bpy.data.objects.new('cam', cd)
    scene.collection.objects.link(cam)
    scene.camera = cam
    written = []
    for ob in obs:
        for other in obs:
            other.hide_render = other is not ob
        meadow.hide_render = ob.name == 'prop_bridge'
        pts = [Vector(v.co) for v in ob.data.vertices]
        lo = Vector([min(p[i] for p in pts) for i in range(3)])
        hi = Vector([max(p[i] for p in pts) for i in range(3)])
        ctr = (lo + hi) / 2
        ctr.z = max(ctr.z, 0.3)
        reach = max((hi - lo).length, 1.2)
        for tag, d in (('a', (-0.75, -1.0, 0.28)), ('b', (0.9, 0.75, 0.22))):
            cam.location = ctr + Vector(d).normalized() * reach * 1.25
            cam.rotation_euler = (ctr - cam.location).to_track_quat('-Z', 'Y').to_euler()
            scene.render.filepath = os.path.join(out_dir, 'cycles-%s-%s.png' % (ob.name.removeprefix('prop_'), tag))
            bpy.ops.render.render(write_still=True)
            written.append(scene.render.filepath)
    return written


if __name__ == '__main__' and '--' in sys.argv:
    args = sys.argv[sys.argv.index('--') + 1:]
    only = args[args.index('--only') + 1].split(',') if '--only' in args else None
    obs = build(only)
    if '--out' in args:
        out = args[args.index('--out') + 1]
        os.makedirs(out, exist_ok=True)
        path = os.path.join(out, 'props.glb')
        kit.export(obs, path)
        print('props: wrote %s, %d bytes' % (path, os.path.getsize(path)))
    if '--preview' in args:
        print(preview(obs, args[args.index('--preview') + 1]))
