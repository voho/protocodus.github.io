"""Steil's rider — a downhill racer in summer kit, built in Blender.

This script is the source of `assets/models/rider.glb`. Every surface is
lofted or swept from the tables below and smoothed with one level of
Catmull-Clark, so a change to the kit is a change to a number here and a
rebuild:

    blender --background --factory-startup \
        --python fun/steil/tools/blender/rider.py -- --out fun/steil/assets/models

Run from the repository root. `--preview DIR` also builds the bicycle
(`bike.py`), stands the rider on it in the attack position with a two-bone
solver and renders the pair with Cycles (CPU) into DIR; it prints the elbow
and knee angles the pose needs, which is the check that the skeleton below
and `BIKE.geom` fit each other.

THE RIDER IS ONE NODE PER RIGID SEGMENT OF THE RIG, each in its segment's
own space with no transform. The LEFT side is authored; the game makes the
right by negating x in the node's space and turning the winding back.

  rider_pelvis     origin midway between the hip joints; +x left, +y up the
                   spine, +z ahead
  rider_torso      origin at the waist pivot; the same axes
  rider_head       origin at the neck pivot; +z is where he looks
  rider_upperArm   origin at the shoulder; the bone runs down −y for `len`
  rider_foreArm    origin at the elbow; the wrist is `len` down −y
  rider_thigh      origin at the hip joint; the knee is `len` down −y
  rider_shin       origin at the knee; the ankle is `len` down −y
  rider_hand       origin at the wrist; closed round a 30 mm grip whose
                   axis is +x (towards the little finger) through `palm`;
                   −y runs to the knuckles, +z is the back of the hand
  rider_foot       origin at the ankle; +y up the shin, +z to the toes;
                   `sole` is the point that stands on the pedal

and in the four limb bones +x is the side the joint bends TOWARDS — the
point of the elbow, the kneecap. Because the right-hand twin is the left
with x negated, a right limb's bend faces its −x.

`SKELETON` is a literal copy of `RIDER.skeleton` in `js/config/rider.js`;
the same numbers ride in the nodes' extras.

Colour is not baked: each face carries a material whose NAME is its role
(`jersey`, `pants`, `helmet`…) and the game gives the roles their looks.
"""

import bpy
import math
import os
import sys
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kit  # noqa: E402
from kit import TAU, Part, Rx, T, basis, loft, realise, ring, surface_arc, sweep  # noqa: E402

# A copy of RIDER.skeleton (js/config/rider.js), for a 1.78 m rider. The two
# must move together.
SKELETON = {
    'hip': [0.090, 0.0, 0.0],
    'waist': [0.105, -0.010],
    'shoulder': [0.185, 0.400, 0.010],
    'neck': [0.470, 0.020],
    'upperArm': 0.320,
    'foreArm': 0.260,
    'thigh': 0.435,
    'shin': 0.435,
    'palm': [0.0, -0.068, -0.035],
    'sole': [-0.095, 0.100],
}

kit.LOOKS.update({
    'jersey': ('#1f5fbf', 0.85, 0.0),
    'jerseyTrim': ('#f2c230', 0.85, 0.0),
    'pants': ('#17191d', 0.8, 0.0),
    'glove': ('#1b1c1f', 0.7, 0.0),
    'shoe': ('#25272b', 0.7, 0.0),
    'sole': ('#b08a55', 0.8, 0.0),
    'helmet': ('#f3f3f0', 0.25, 0.0),
    'helmetTrim': ('#16171a', 0.4, 0.0),
    'visor': ('#1f5fbf', 0.3, 0.0),
    'goggleLens': ('#e08a1a', 0.08, 0.6),
    'goggleStrap': ('#111214', 0.7, 0.0),
    'skin': ('#c58e6c', 0.6, 0.0),
    'pad': ('#3a3d43', 0.5, 0.0),
})

HIP = Vector(SKELETON['hip'])
WAIST = Vector((0.0, SKELETON['waist'][0], SKELETON['waist'][1]))
SHOULDER = Vector(SKELETON['shoulder'])
NECK = Vector((0.0, SKELETON['neck'][0], SKELETON['neck'][1]))
UPPER, FORE = SKELETON['upperArm'], SKELETON['foreArm']
THIGH, SHIN = SKELETON['thigh'], SKELETON['shin']
PALM = Vector(SKELETON['palm'])
SOLE = Vector((0.0, SKELETON['sole'][0], SKELETON['sole'][1]))

GRIP_R = 0.0155              # a 30 mm grip and the glove's leather
AHEAD = math.pi / 2          # the angle of +z in a ring


# ---------------------------------------------------------------------------
# Trunk — +x left, +y up, +z ahead
# ---------------------------------------------------------------------------

def pelvis_parts():
    """The seat of the race pants. The top is a dome about the waist pivot,
    which the jersey's hem rides over as the back bends."""
    st = [
        {'y': -0.090, 'rx': 0.125, 'rz': 0.100, 'z': -0.014, 'rnd': 0.9},
        {'y': -0.030, 'rx': 0.184, 'rz': 0.128, 'z': -0.016, 'rnd': 0.85},
        {'y': 0.040, 'rx': 0.186, 'rz': 0.132, 'z': -0.018, 'rnd': 0.85},
        {'y': WAIST.y, 'rx': 0.166, 'rz': 0.122, 'z': -0.014, 'rnd': 0.9},
    ]
    return [loft(st, 'pants', n=14, dome=(0.045, 0.060))]


# The jersey, hem to collar: cut loose like a motocross jersey, hanging
# over the waistband, rolled over into the shoulders.
JERSEY = [
    {'y': -0.135, 'rx': 0.192, 'rz': 0.148, 'z': -0.010, 'rnd': 0.88, 'wob': [(0.035, 6, 0.5)]},
    {'y': -0.070, 'rx': 0.188, 'rz': 0.144, 'z': -0.010, 'rnd': 0.88, 'wob': [(0.040, 5, 1.2)]},
    {'y': 0.030, 'rx': 0.178, 'rz': 0.132, 'z': -0.006, 'rnd': 0.88, 'wob': [(0.025, 5, 2.0)]},
    {'y': 0.130, 'rx': 0.182, 'rz': 0.128, 'z': 0.000, 'rnd': 0.88},
    {'y': 0.230, 'rx': 0.194, 'rz': 0.132, 'z': 0.004, 'rnd': 0.88},
    {'y': 0.320, 'rx': 0.200, 'rz': 0.130, 'z': 0.004, 'rnd': 0.90},
    {'y': 0.385, 'rx': 0.188, 'rz': 0.118, 'z': 0.004, 'rnd': 0.95},
    {'y': 0.432, 'rx': 0.152, 'rz': 0.100, 'z': 0.008},
    {'y': 0.456, 'rx': 0.080, 'rz': 0.078, 'z': 0.014},
]


def torso_parts():
    def face(y, a, i):
        # side panels from above the hem to the armpit, and a band across
        # chest and back
        if abs(math.cos(a)) > 0.90 and -0.10 < y < 0.30:
            return 'jerseyTrim'
        if 0.235 < y < 0.300:
            return 'jerseyTrim'
        return 'jersey'
    parts = [loft(JERSEY, face, n=20)]
    parts.append(loft([
        {'y': 0.444, 'rx': 0.076, 'rz': 0.076, 'z': 0.014},
        {'y': 0.476, 'rx': 0.069, 'rz': 0.071, 'z': 0.016},
        {'y': 0.480, 'rx': 0.060, 'rz': 0.062, 'z': 0.016},
    ], 'jerseyTrim', n=12))
    # The neck, which only shows between collar and helmet when he looks up.
    parts.append(loft([
        {'y': 0.440, 'rx': 0.056, 'rz': 0.058, 'z': 0.014},
        {'y': 0.500, 'rx': 0.053, 'rz': 0.056, 'z': 0.020},
        {'y': 0.560, 'rx': 0.052, 'rz': 0.056, 'z': 0.026},
    ], 'skin', n=10))
    return parts


def port(depth):
    """The eye port: a dent in the shell's front."""
    return [(-depth, 0, math.pi / 2, AHEAD, 1.05)]


def muzzle(reach):
    """The chin bar's blunt point: the front drawn out, the jaw left alone."""
    return [(reach, 0, math.pi / 2, AHEAD, 0.75)]


# A full-face shell in the neck pivot's space: the chin bar stands further
# forward than the brow and comes to a blunt point, and the eye port between
# them is cut back.
HELMET = [
    {'y': -0.030, 'rx': 0.080, 'rz': 0.108, 'z': 0.030},
    {'y': -0.006, 'rx': 0.103, 'rz': 0.140, 'z': 0.030, 'wob': muzzle(0.07)},
    {'y': 0.030, 'rx': 0.114, 'rz': 0.153, 'z': 0.030, 'wob': muzzle(0.11)},
    {'y': 0.064, 'rx': 0.121, 'rz': 0.151, 'z': 0.024, 'wob': muzzle(0.09)},
    {'y': 0.090, 'rx': 0.125, 'rz': 0.143, 'z': 0.012, 'wob': port(0.11)},
    {'y': 0.125, 'rx': 0.127, 'rz': 0.139, 'z': 0.006, 'wob': port(0.13)},
    {'y': 0.160, 'rx': 0.127, 'rz': 0.138, 'z': 0.004, 'wob': port(0.11)},
    {'y': 0.184, 'rx': 0.126, 'rz': 0.139, 'z': 0.002},
    {'y': 0.228, 'rx': 0.118, 'rz': 0.134, 'z': -0.004},
    {'y': 0.264, 'rx': 0.095, 'rz': 0.112, 'z': -0.010},
    {'y': 0.288, 'rx': 0.057, 'rz': 0.070, 'z': -0.016},
]
CROWN = 0.302                # the top of the shell's dome
GOGGLE_Y = 0.125


def on_shell(y, a, out=0.0):
    st = kit.station_at(HELMET, y)
    return Vector(((st['rx'] + out) * math.cos(a), y, st['z'] + (st['rz'] + out) * math.sin(a)))


def band(r0, half_h, depth, half_arc, steps, mat, bulge=0.0, taper=0.25, n=8, sub=1):
    """A strip bent round the front of the face about a vertical axis — the
    goggle's frame, and its lens."""
    rings = []
    for i in range(steps + 1):
        t = i / steps
        a = AHEAD + half_arc * (1 - 2 * t)
        hh = half_h * (1 - taper * abs(2 * t - 1) ** 2)
        rr = r0 + bulge * math.cos(math.pi * (t - 0.5))
        sect = ring({'y': 0, 'rx': depth, 'rz': hh, 'rnd': 0.45}, n)
        rings.append([(math.cos(a) * (rr + px), GOGGLE_Y + pz, 0.008 + math.sin(a) * (rr + px))
                      for (px, _, pz) in sect])
    verts = [p for r in rings for p in r]
    faces = []
    for i in range(steps):
        for j in range(n):
            jn = (j + 1) % n
            faces.append((i * n + j, i * n + jn, (i + 1) * n + jn, (i + 1) * n + j))
    faces.append(tuple(reversed(range(n))))
    faces.append(tuple(steps * n + j for j in range(n)))
    return Part(verts, faces, mat, sub, 62)


def visor_part():
    """The peak: a broad arched blade from temple to temple, its wings
    dropping to the pivots, reaching 13 cm ahead of the brow and tipped up
    12°, nearly as wide at the tip as at the root."""
    cols = 9
    top = []
    for t in (-0.16, 0.0, 0.35, 0.7, 1.0):
        row = []
        for c in range(cols):
            s = 2 * c / (cols - 1) - 1
            root = on_shell(0.240 - 0.058 * s * s, AHEAD - s * 1.12, 0.004)
            tip = Vector((root.x * 0.93, 0.268 - 0.034 * s * s, 0.264 - 0.034 * s * s))
            if t < 0:
                # the first row is sunk into the shell
                p = Vector((root.x * (1 + 0.6 * t), root.y, root.z * (1 + 0.6 * t)))
            else:
                p = root + (tip - root) * t + Vector((0, 0.006 * math.sin(math.pi * t), 0))
            row.append(tuple(p))
        top.append(row)
    rows = len(top)
    verts = [p for row in top for p in row] + [(x, y - 0.010, z) for row in top for (x, y, z) in row]
    n = rows * cols
    faces = []
    for r in range(rows - 1):
        for c in range(cols - 1):
            a, b, d, e = r * cols + c, r * cols + c + 1, (r + 1) * cols + c + 1, (r + 1) * cols + c
            faces += [(a, b, d, e), (n + e, n + d, n + b, n + a)]
    edge = ([(0, c) for c in range(cols)] + [(r, cols - 1) for r in range(1, rows)]
            + [(rows - 1, c) for c in range(cols - 2, -1, -1)] + [(r, 0) for r in range(rows - 2, 0, -1)])
    for k in range(len(edge)):
        (r0, c0), (r1, c1) = edge[k], edge[(k + 1) % len(edge)]
        a, b = r0 * cols + c0, r1 * cols + c1
        faces.append((a, n + a, n + b, b))
    return Part(verts, faces, 'visor', 1)


def vent(y, a, w, h, out=0.0):
    """A dark lozenge let into the shell."""
    p = on_shell(y, a, out)
    stud = loft([{'y': -0.005, 'rx': w, 'rz': h, 'rnd': 0.5}, {'y': 0.004, 'rx': w * 0.88, 'rz': h * 0.8, 'rnd': 0.5}],
                'helmetTrim', n=8, sub=0, sharp=40)
    return stud.apply(basis(p, (math.sin(a), 0, -math.cos(a)), (math.cos(a), 0, math.sin(a))))


def head_parts():
    # The underside of the chin bar and the neck roll are in the second
    # colour, which gives the shell a waterline from every side.
    parts = [loft(HELMET, lambda y, a, i: 'helmetTrim' if i <= 1 else 'helmet', n=20, dome=(0, CROWN - 0.288))]
    parts.append(visor_part())
    # Goggles fill the port: frame, lens, and the strap round the shell.
    parts.append(band(0.117, 0.041, 0.011, 1.12, 10, 'goggleStrap', sub=0))
    parts.append(band(0.1265, 0.031, 0.005, 0.92, 10, 'goggleLens', bulge=0.005, taper=0.3, n=6, sub=0))
    strap = surface_arc(HELMET, GOGGLE_Y + 0.006, AHEAD + 0.98, AHEAD + TAU - 0.98, 18, out=0.001)
    parts.append(sweep(strap, [(-0.019, -0.002), (0.019, -0.002), (0.019, 0.003), (-0.019, 0.003)], 'goggleStrap',
                       up=lambda p, t: (p[0], 0, p[2] - 0.006), sub=0, sharp=40))
    # The moulded ridge over the crown, brow to nape: the line that reads
    # from behind.
    spine = ([on_shell(y, AHEAD, 0.001) for y in (0.196, 0.240, 0.276)] + [Vector((0, CROWN - 0.002, -0.016))]
             + [on_shell(y, -AHEAD, 0.001) for y in (0.276, 0.236, 0.186, 0.120)])
    parts.append(sweep(spine, [(c * 0.017, s * 0.007) for c, _, s in ring({'y': 0, 'rx': 1.0}, 6)], 'helmetTrim',
                       up=lambda p, t: (0, p[1] - 0.13, p[2]), sub=0, sharp=62,
                       scale=lambda t: (0.55 + 0.45 * math.sin(math.pi * t) ** 0.5, 1.0)))
    # The chin bar's mouth vent, out on the muzzle, and the pair beside it.
    # (Nothing of the kind on the back: two dark slots either side of the
    # ridge look like a face to a camera that only ever follows him.)
    parts.append(vent(0.034, AHEAD, 0.024, 0.009, out=0.011))
    for s in (-1, 1):
        parts.append(vent(0.040, AHEAD + s * 0.66, 0.017, 0.010))
    return parts


# ---------------------------------------------------------------------------
# Limbs — the bone down −y, +x towards the bend. Every joint end is a ball
# about the joint, the same size on both sides of it, so the pair stays
# closed however far it folds. A cage's dome is drawn taller than the ball
# it smooths into: Catmull-Clark pulls a dome in by about a fifth.
# ---------------------------------------------------------------------------

ELBOW_R = 0.054
KNEE_R = 0.072
WRIST_R = 0.031
ANKLE_R = 0.044


def cuff(y0, y1, rx, rz, mat):
    """A band of trim round a sleeve, a touch proud of the cloth."""
    return loft([{'y': y0, 'rx': rx, 'rz': rz}, {'y': y1, 'rx': rx - 0.002, 'rz': rz - 0.002}], mat, n=12,
                sub=0, sharp=62)


def upper_arm_parts():
    st = [
        {'y': 0.000, 'rx': 0.065, 'rz': 0.066},
        {'y': -0.090, 'rx': 0.066, 'rz': 0.062, 'wob': [(0.04, 3, 0.8)]},
        {'y': -0.210, 'rx': 0.059, 'rz': 0.056, 'wob': [(0.05, 4, 0.2)]},
        {'y': -UPPER, 'rx': ELBOW_R, 'rz': ELBOW_R - 0.001},
    ]
    # The ball at the top is the deltoid: no taller than the slope of the
    # shoulder it sinks into.
    return [loft(st, 'jersey', n=10, dome=(0.056, ELBOW_R * 1.18)), cuff(-0.105, -0.150, 0.0685, 0.0645, 'jerseyTrim')]


def fore_arm_parts():
    sleeve = loft([
        {'y': 0.000, 'rx': ELBOW_R, 'rz': ELBOW_R - 0.001},
        {'y': -0.080, 'rx': 0.053, 'rz': 0.050, 'wob': [(0.05, 4, 0.3)]},
        {'y': -0.170, 'rx': 0.045, 'rz': 0.042, 'wob': [(0.05, 5, 1.7)]},
        {'y': -0.228, 'rx': 0.039, 'rz': 0.036},
    ], 'jersey', n=10, dome=(ELBOW_R * 1.18, 0))
    glove = loft([
        {'y': -0.224, 'rx': 0.033, 'rz': 0.030},
        {'y': -FORE, 'rx': WRIST_R, 'rz': WRIST_R - 0.003},
    ], 'glove', n=10, dome=(0, WRIST_R * 1.15))
    return [sleeve, cuff(-0.204, -0.233, 0.0435, 0.0405, 'jerseyTrim'), glove]


def hand_parts():
    """A gloved LEFT hand closed on the grip: the thumb is on −x, towards the
    stem. The grip's axis is +x through PALM, and the palm lies on it."""
    cy, cz = PALM.y, PALM.z
    parts = [loft([
        {'y': 0.000, 'rx': WRIST_R, 'rz': WRIST_R - 0.004},
        {'y': -0.030, 'rx': 0.041, 'rz': 0.0200, 'x': -0.002, 'z': -0.001},
        {'y': -0.068, 'rx': 0.047, 'rz': 0.0165, 'x': -0.003, 'z': -0.003},
        {'y': -0.090, 'rx': 0.045, 'rz': 0.0150, 'x': -0.001, 'z': -0.006},
    ], 'glove', n=10, dome=(WRIST_R * 1.15, 0.010))]

    def round_grip(x, r, angles, start=None):
        """Points at distance r from the grip's axis; the angle runs from
        the back of the hand (+z) forwards over the knuckles (−y)."""
        pts = [start] if start else []
        for a in angles:
            a = math.radians(a)
            pts.append((x, cy - r * math.sin(a), cz + r * math.cos(a)))
        return pts

    def outward(p, t):
        return (0.0, p[1] - cy, p[2] - cz)
    hexagon = [(c, s) for c, _, s in ring({'y': 0, 'rx': 1.0}, 6)]
    # index to little finger: each a tube from the knuckle round the front
    # of the grip and back under it
    for x, w, end in ((-0.0335, 0.0102, 235), (-0.0115, 0.0105, 240), (0.0110, 0.0102, 235), (0.0325, 0.0092, 222)):
        r = GRIP_R + w * 0.92
        path = round_grip(x, r, (62, 105, 150, 195, end), start=(x, -0.082, cz + GRIP_R + 0.012))
        parts.append(sweep(path, [(a * w, b * w * 0.92) for a, b in hexagon], 'glove', up=outward, sub=0,
                           sharp=62, scale=lambda t: (1 - 0.18 * t, 1 - 0.18 * t)))
    # the thumb goes the other way round, under the grip beside the index
    r = GRIP_R + 0.0100
    path = [(-0.040, -0.026, -0.012)] + [(x, y, z) for (x, (_, y, z)) in zip(
        (-0.049, -0.053, -0.053, -0.051), round_grip(0, r, (-68, -112, -156, -196)))]
    parts.append(sweep(path, [(a * 0.0108, b * 0.0100) for a, b in hexagon], 'glove', up=outward, sub=0,
                       sharp=62, scale=lambda t: (1 - 0.2 * t, 1 - 0.2 * t)))
    return parts


def thigh_parts():
    st = [
        {'y': 0.000, 'rx': 0.102, 'rz': 0.100},
        {'y': -0.100, 'rx': 0.104, 'rz': 0.098, 'x': 0.004},
        {'y': -0.230, 'rx': 0.094, 'rz': 0.088, 'x': 0.006, 'wob': [(0.04, 4, 0.5)]},
        {'y': -0.350, 'rx': 0.082, 'rz': 0.077, 'x': 0.004, 'wob': [(0.05, 3, 0.0, math.pi, 1.2)]},
        {'y': -THIGH, 'rx': KNEE_R, 'rz': KNEE_R - 0.002},
    ]
    return [loft(st, 'pants', n=12, dome=(0.112, KNEE_R * 1.18))]


def shin_parts():
    # Race pants: room for the guard at the knee, tapering to a snug cuff.
    leg = loft([
        {'y': 0.000, 'rx': KNEE_R, 'rz': KNEE_R - 0.002},
        {'y': -0.100, 'rx': 0.069, 'rz': 0.065, 'x': -0.004, 'wob': [(0.03, 4, 1.0)]},
        {'y': -0.200, 'rx': 0.068, 'rz': 0.062, 'x': -0.010, 'wob': [(0.04, 3, 0.4)]},
        {'y': -0.310, 'rx': 0.058, 'rz': 0.054, 'x': -0.008, 'wob': [(0.05, 5, 0.3)]},
        {'y': -0.395, 'rx': 0.049, 'rz': 0.047, 'x': -0.003},
        {'y': -SHIN, 'rx': ANKLE_R, 'rz': ANKLE_R - 0.001},
    ], 'pants', n=12, dome=(KNEE_R * 1.18, ANKLE_R * 1.15))
    # The knee guard: a shell over the kneecap and down the top of the shin.
    # It belongs to the shin, so it cups the knee as the leg folds.
    pad = loft([
        {'y': 0.060, 'rx': 0.028, 'rz': 0.042, 'x': 0.048},
        {'y': 0.015, 'rx': 0.036, 'rz': 0.056, 'x': 0.052},
        {'y': -0.055, 'rx': 0.035, 'rz': 0.054, 'x': 0.048},
        {'y': -0.125, 'rx': 0.027, 'rz': 0.045, 'x': 0.042},
        {'y': -0.172, 'rx': 0.018, 'rz': 0.033, 'x': 0.037},
    ], 'pad', n=10, dome=(0.016, 0.014))
    return [leg, pad]


def foot_parts():
    """A flat-soled skate shoe. Laid out along its length and turned onto
    +z, which sends a ring's +z down: `z` is how far a section's centre is
    below the ankle."""
    welt = SOLE.y + 0.021                  # where the upper meets the sole

    def upper(length, w, top):
        return {'y': length, 'rx': w, 'rz': (top - welt) / 2 + 0.003, 'z': -(top + welt) / 2 + 0.003, 'rnd': 0.75}

    def tread(length, w):
        return {'y': length, 'rx': w + 0.002, 'rz': 0.0115, 'z': -SOLE.y - 0.0115, 'rnd': 0.36}
    lay = Rx(math.pi / 2)
    shape = ((-0.084, 0.032), (-0.052, 0.042), (0.000, 0.047), (0.055, 0.049), (0.115, 0.054), (0.168, 0.051),
             (0.203, 0.037))
    tops = (-0.014, 0.014, 0.020, -0.002, -0.026, -0.038, -0.047)
    shoe = loft([upper(l, w, top) for (l, w), top in zip(shape, tops)], 'shoe', n=12,
                dome=(0.008, 0.012)).apply(lay)
    sole = loft([tread(l, w) for l, w in shape], 'sole', n=12, dome=(0.006, 0.009)).apply(lay)
    return [shoe, sole]


# ---------------------------------------------------------------------------
# Build and export
# ---------------------------------------------------------------------------

# Unique triangles per node; the six limb nodes are drawn twice.
BUDGET = {
    'rider_pelvis': 400, 'rider_torso': 2200, 'rider_head': 3400, 'rider_upperArm': 620,
    'rider_foreArm': 720, 'rider_hand': 640, 'rider_thigh': 700, 'rider_shin': 1000, 'rider_foot': 700,
}
TOTAL = 12000


def build():
    col = kit.collection('rider')
    kit.clear_collection(col)
    nodes = {}
    for name, parts in (
        ('rider_pelvis', pelvis_parts()), ('rider_torso', torso_parts()), ('rider_head', head_parts()),
        ('rider_upperArm', upper_arm_parts()), ('rider_foreArm', fore_arm_parts()),
        ('rider_hand', hand_parts()), ('rider_thigh', thigh_parts()), ('rider_shin', shin_parts()),
        ('rider_foot', foot_parts()),
    ):
        nodes[name] = realise(name, parts, col, budget=BUDGET[name])
    nodes['rider_pelvis']['hip'] = SKELETON['hip']
    nodes['rider_pelvis']['waist'] = SKELETON['waist']
    nodes['rider_torso']['shoulder'] = SKELETON['shoulder']
    nodes['rider_torso']['neck'] = SKELETON['neck']
    for seg in ('upperArm', 'foreArm', 'thigh', 'shin'):
        nodes['rider_' + seg]['len'] = SKELETON[seg]
    nodes['rider_hand']['palm'] = SKELETON['palm']
    nodes['rider_foot']['sole'] = SKELETON['sole']
    count = {name: kit.tris(ob) for name, ob in nodes.items()}
    total = sum(count.values())
    print('rider triangles', count, 'total', total)
    assert total <= TOTAL, 'rider.glb is over its %d-triangle budget: %d' % (TOTAL, total)
    return nodes


# ---------------------------------------------------------------------------
# Preview only: the pair together. Nothing below is exported, and the game
# does not pose the rider from it — `js/rig.js` does that. It is here to
# prove that the skeleton reaches the bars and the pedals with the joints at
# comfortable angles, and to show the rider as the chase camera will.
# ---------------------------------------------------------------------------

MIRROR = Matrix.Diagonal((-1, 1, 1, 1))


def two_bone(root, target, a, b, pole):
    """Frames for a two-bone chain whose +x faces the bend, and the angle
    the joint is bent through."""
    root, target, pole = Vector(root), Vector(target), Vector(pole)
    d = target - root
    f = d.normalized()
    reach = min(max(d.length, abs(a - b) + 0.02), (a + b) * 0.9995)
    u = (pole - f * pole.dot(f)).normalized()
    c = max(-1.0, min(1.0, (a * a + reach * reach - b * b) / (2 * a * reach)))
    joint = root + f * (a * c) + u * (a * math.sqrt(1 - c * c))
    end = root + f * reach
    out = []
    for p0, p1 in ((root, joint), (joint, end)):
        y = -(p1 - p0).normalized()
        out.append(basis(p0, u - y * u.dot(y), y))
    inner = math.acos(max(-1.0, min(1.0, (a * a + b * b - reach * reach) / (2 * a * b))))
    return out[0], out[1], math.degrees(math.pi - inner), d.length <= a + b


def attack_pose(bike, hips=(0.86, -0.17), pelvis_pitch=34.0, back_pitch=24.0, look=8.0, heel=7.0,
                wrist_cock=-15.0, steer=0.0):
    """Frame-space matrices for every rider segment, standing on level
    pedals, left foot forward: (node, matrix, mirrored)."""
    fork = bike.FORK @ kit.Ry(steer)
    pelvis = T(0, hips[0], hips[1]) @ Rx(math.radians(pelvis_pitch))
    torso = pelvis @ T(*WAIST) @ Rx(math.radians(back_pitch))
    head = torso @ T(*NECK) @ Rx(math.radians(look - pelvis_pitch - back_pitch))
    placed = [('rider_pelvis', pelvis, False), ('rider_torso', torso, False), ('rider_head', head, False)]
    angles = {}
    L, q = bike.GEOM['crankL'], bike.GEOM['pedalQ']
    turn = fork.to_3x3()

    def mx(v):
        return Vector((-v.x, v.y, v.z))
    for side, name in ((1, 'left'), (-1, 'right')):
        # The right side is solved as a left one in the mirror, then
        # reflected: exactly what negating x in each node's space draws.
        if side > 0:
            shoulder, hip = torso @ SHOULDER, pelvis @ HIP
            grip, axis = fork @ bike.GRIP, turn @ bike.GRIP_DIR
        else:
            shoulder, hip = mx(torso @ mx(SHOULDER)), mx(pelvis @ mx(HIP))
            grip, axis = mx(fork @ mx(bike.GRIP)), mx(turn @ mx(bike.GRIP_DIR))

        # The hand lies on the grip with the wrist cocked 15° back from the
        # line of the forearm; three passes settle the forearm it depends on.
        back = shoulder - grip
        for _ in range(3):
            y = (back - axis * back.dot(axis)).normalized()
            hand = Matrix.Rotation(math.radians(wrist_cock), 4, axis) @ basis((0, 0, 0), axis, y)
            wrist = grip - hand.to_3x3() @ PALM
            hand = T(*wrist) @ hand
            upper, fore, elbow, ok = two_bone(shoulder, wrist, UPPER, FORE, (0.75, 0.35, -0.55))
            back = fore.to_translation() - wrist
        angles[name + ' elbow'] = (elbow, ok)

        forward = side > 0
        pedal = Vector((q, bike.PEDAL_TOP, L if forward else -L))
        foot = Rx(math.radians(-heel))
        ankle = pedal - foot.to_3x3() @ SOLE
        foot = T(*ankle) @ foot
        thigh, shin, knee, ok = two_bone(hip, ankle, THIGH, SHIN, (0.22, 0.2, 1.0))
        angles[name + ' knee'] = (knee, ok)

        for node, m in (('rider_upperArm', upper), ('rider_foreArm', fore), ('rider_hand', hand),
                        ('rider_thigh', thigh), ('rider_shin', shin), ('rider_foot', foot)):
            placed.append((node, m if side > 0 else MIRROR @ m @ MIRROR, side < 0))
    return placed, angles


# Each segment's share of the body's mass and where its centre lies in the
# segment's own space (de Leva's adjustments to Zatsiorsky, male; the helmet
# is on the head).
MASS = {
    'rider_pelvis': (0.112, (0, 0.030, -0.010)), 'rider_torso': (0.323, (0, 0.190, 0.0)),
    'rider_head': (0.085, (0, 0.130, 0.010)), 'rider_upperArm': (0.027, (0, -0.58 * UPPER, 0)),
    'rider_foreArm': (0.016, (0, -0.46 * FORE, 0)), 'rider_hand': (0.006, tuple(PALM)),
    'rider_thigh': (0.142, (0, -0.41 * THIGH, 0)), 'rider_shin': (0.043, (0, -0.44 * SHIN, 0)),
    'rider_foot': (0.014, (0, -0.060, 0.060)),
}


def mass_centre(placed):
    """Where the posed rider's centre of mass is — the number to hold
    against `BIKE.rider.neutral`."""
    total, mass = Vector((0, 0, 0)), 0.0
    for node, m, mirror in placed:
        share, at = MASS[node]
        total += (m @ Vector((-at[0] if mirror else at[0], at[1], at[2]))) * share
        mass += share
    return total / mass


def standing_pose():
    """Arms down, legs straight: the figure itself, for its proportions."""
    hip_h = -SOLE.y + SHIN + THIGH
    pelvis = T(0, hip_h, 0)
    torso = pelvis @ T(*WAIST)
    placed = [('rider_pelvis', pelvis, False), ('rider_torso', torso, False),
              ('rider_head', torso @ T(*NECK), False)]
    down = (0, 1, 0)
    shoulder, hip = torso @ SHOULDER, pelvis @ HIP
    out = Vector((0.10, -1, 0)).normalized()       # arms hang a little clear of the hips
    left = [
        ('rider_upperArm', basis(shoulder, (0, 0, -1), -out)),
        ('rider_foreArm', basis(shoulder + out * UPPER, (0, 0, -1), -out)),
        ('rider_hand', basis(shoulder + out * (UPPER + FORE), (0, 0, -1), -out)),
        ('rider_thigh', basis(hip, (0, 0, 1), down)),
        ('rider_shin', basis(hip - Vector((0, THIGH, 0)), (0, 0, 1), down)),
        ('rider_foot', T(*(hip - Vector((0, THIGH + SHIN, 0))))),
    ]
    for node, m in left:
        placed += [(node, m, False), (node, MIRROR @ m @ MIRROR, True)]
    return placed, hip_h + WAIST.y + NECK.y


def preview(nodes, out_dir, views=None):
    import bike
    os.makedirs(out_dir, exist_ok=True)
    bike_nodes = bike.build()
    floor = -bike.GEOM['bbHeight']

    def wanted(name):
        return not views or name in views

    if any(wanted(n) for n in ('pair-chase', 'pair-side', 'pair-front', 'pair-hands', 'pair-feet', 'pair-back', 'pair-head')):
        kit.clear_preview()
        steer = 0.06
        for ob, m in bike.assemble(bike_nodes, steer=steer):
            kit.show(ob, m)
        placed, angles = attack_pose(bike, steer=steer)
        for name, (deg, ok) in angles.items():
            print('pose: %-12s bent %5.1f deg%s' % (name, deg, '' if ok else '  OUT OF REACH'))
        print('pose: centre of mass [y, z] = [%.3f, %.3f]' % tuple(mass_centre(placed).yz))
        for node, m, mirror in placed:
            kit.show(nodes[node], m, mirror)
        kit.stage(floor_y=floor)
        shots = {
            'pair-chase': ((0.9, 2.05, -4.6), (0, 0.55, 0.1), 50, (1100, 800)),
            'pair-side': ((-4.3, 0.85, 0.12), (0, 0.62, 0.12), 50, (1100, 800)),
            'pair-front': ((-2.0, 1.3, 3.4), (0, 0.62, 0.05), 50, (1100, 800)),
            'pair-back': ((0.35, 1.35, -2.4), (0, 0.85, 0.0), 50, (1100, 800)),
            'pair-hands': ((0.9, 0.95, 1.0), (0.3, 0.62, 0.40), 50, (1100, 800)),
            'pair-head': ((-0.75, 1.55, 1.05), (0, 1.32, 0.42), 50, (1100, 800)),
            'pair-feet': ((0.9, 0.18, 0.75), (0.05, 0.05, 0.02), 50, (1100, 800)),
        }
        for name, (eye, target, lens, res) in shots.items():
            if wanted(name):
                kit.render(os.path.join(out_dir, name + '.png'), eye, target, lens, res)

    if wanted('rider-joints'):
        # Knee and elbow straight, at a right angle and folded to 150°: the
        # joint balls must keep both closed.
        kit.clear_preview()
        for k, fold in enumerate((0, 90, 150)):
            for row, (a, b, la) in enumerate((('rider_thigh', 'rider_shin', THIGH), ('rider_upperArm', 'rider_foreArm', UPPER))):
                top = T((k - 1) * 0.75, 1.0, row * 0.9) @ kit.Ry(math.radians(-60))
                kit.show(nodes[a], top)
                kit.show(nodes[b], top @ T(0, -la, 0) @ kit.Rz(math.radians(-fold)))
        kit.stage(floor_y=0.0)
        kit.render(os.path.join(out_dir, 'rider-joints.png'), (-0.4, 1.2, 4.2), (0, 0.72, 0.4), 50, (1300, 800))

    if wanted('rider-stand'):
        kit.clear_preview()
        placed, _ = standing_pose()
        for k, turn in enumerate((0, 90, 180, 225)):
            spot = T((k - 1.5) * 0.95, 0, 0) @ kit.Ry(math.radians(turn))
            for node, m, mirror in placed:
                kit.show(nodes[node], spot @ m, mirror)
        kit.stage(floor_y=0.0)
        kit.render(os.path.join(out_dir, 'rider-stand.png'), (0.0, 1.25, 5.6), (0, 0.92, 0), 50, (1500, 900))


if __name__ == '__main__' and '--' in sys.argv:
    args = sys.argv[sys.argv.index('--') + 1:]
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob)
    built = build()
    if '--out' in args:
        path = os.path.join(args[args.index('--out') + 1], 'rider.glb')
        print(path, kit.export(kit.collection('rider'), path), 'bytes')
    if '--preview' in args:
        only = args[args.index('--views') + 1].split(',') if '--views' in args else None
        preview(built, args[args.index('--preview') + 1], only)
