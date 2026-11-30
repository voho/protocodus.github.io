"""Steil's bicycle — a 20-inch race BMX, built in Blender.

This script is the source of `assets/models/bike.glb`. Every tube, plate and
tread block is placed from the numbers below, so a change to the bike is a
change to a number here and a rebuild:

    blender --background --factory-startup \
        --python fun/steil/tools/blender/bike.py -- --out fun/steil/assets/models

Run from the repository root. `--preview DIR` also renders the assembled
bike with Cycles (CPU) into DIR.

THE GEOMETRY IS NOT THIS SCRIPT'S TO CHOOSE. `GEOM` is a literal copy of
`BIKE.geom` in `js/config/bike.js` — the numbers the physics rolls and the
rider's inverse kinematics reach for — and is written into `bike_frame`'s
extras so `tests/models-check.mjs` can hold the two together.

ONE NODE PER RIGID PART, each in its own space with no transform:

  bike_frame     origin at the bottom bracket; +x left, +y up, +z forward.
                 Carries the seat, the chain and the rear brake.
  bike_fork      FORK space: origin at the lower headset point, +y up the
                 steering axis, +z ahead. Carries stem, bars, grips, brake
                 lever and number plate. Extras `gripAxis`: the unit
                 direction of the left grip, outboard (the bars are swept
                 back 11° and up 3°, so it is not quite +x).
  bike_wheel_f   origin at the axle, the axle along x
  bike_wheel_r   the same, with the cog on the drive side (−x)
  bike_crank     origin on the bottom-bracket axle; drawn level with the
                 LEFT arm forward (+z). Pedalling forwards is a positive
                 turn about +x, as it is for the wheels.
  bike_pedal     origin on the pedal axle at the middle of the platform; the
                 same in ±x, so one mesh serves both feet. Extras `top`:
                 how far above the axle a sole stands on the pins.

Colour is not baked: each face carries a material whose NAME is its role
(`framePaint`, `tyre`, `grip`…) and the game gives the roles their looks.
"""

import bpy
import math
import os
import sys
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kit  # noqa: E402
from kit import (TAU, Part, Rx, Ry, Rz, T, basis, both, box, lathe, loft, merge, pipe, prism,  # noqa: E402
                 realise, spline, sweep, tube)

# A copy of BIKE.geom (js/config/bike.js). The two must move together.
GEOM = {
    'wheelRadius': 0.255,
    'bbHeight': 0.295,
    'rearAxle': [-0.040, -0.373],
    'headset': [0.274, 0.491],
    'headAngle': 0.2793,
    'forkAxle': [-0.335, 0.030],
    'grip': [0.33, 0.355, 0.02],
    'crankL': 0.175,
    'pedalQ': 0.13,
    'seat': [0.36, -0.20],
}

kit.LOOKS.update({
    'framePaint': ('#d8321f', 0.32, 0.0),
    'forkPaint': ('#16181c', 0.30, 0.0),
    'steel': ('#c9ccd0', 0.22, 1.0),
    'alloy': ('#23262b', 0.38, 0.85),
    'rubber': ('#0d0d0e', 0.75, 0.0),
    'tyre': ('#151516', 0.88, 0.0),
    'rim': ('#1b1d21', 0.35, 0.8),
    'spoke': ('#b9bcc2', 0.3, 1.0),
    'grip': ('#101113', 0.9, 0.0),
    'seat': ('#141416', 0.6, 0.0),
    'plate': ('#f1efe8', 0.5, 0.0),
    'plateNumber': ('#111214', 0.5, 0.0),
    'chain': ('#8d8f94', 0.35, 1.0),
    'pedal': ('#1d1f23', 0.45, 0.6),
})

WHEEL_R = GEOM['wheelRadius']
HEAD = GEOM['headAngle']
HEADSET = Vector((0.0, GEOM['headset'][0], GEOM['headset'][1]))
AXIS = Vector((0.0, math.cos(HEAD), -math.sin(HEAD)))    # FORK +y in frame space
AHEAD = Vector((0.0, math.sin(HEAD), math.cos(HEAD)))    # FORK +z in frame space
FORK = T(*HEADSET) @ Rx(-HEAD)                           # FORK space → frame space
REAR = Vector((0.0, GEOM['rearAxle'][0], GEOM['rearAxle'][1]))
FRONT = Vector((0.0, GEOM['forkAxle'][0], GEOM['forkAxle'][1]))   # in FORK space
GRIP = Vector(GEOM['grip'])                                       # in FORK space
SEAT = Vector((0.0, GEOM['seat'][0], GEOM['seat'][1]))

# What BIKE.geom leaves open, as a current race frame has it.
SEAT_ANGLE = math.radians(71)
SEAT_UP = Vector((0.0, math.sin(SEAT_ANGLE), -math.cos(SEAT_ANGLE)))
HEAD_TUBE = 0.116            # length, from the lower headset point
CHAINLINE = 0.049
PITCH = 0.0127               # half-inch chain
RING_T, COG_T = 44, 16
RING_R = RING_T * PITCH / TAU
COG_R = COG_T * PITCH / TAU
REAR_DROPOUT = 0.055         # inner face: a 110 mm hub
FRONT_DROPOUT = 0.050        # a 100 mm hub
BAR_R = 0.0111               # 22.2 mm bars
BAR_END_X = 0.372            # 740 mm bars with a plug in each end
PEDAL_TOP = 0.011            # axle to the tips of the pins


def steer_pt(t, ahead=0.0, x=0.0):
    """A frame-space point given along and ahead of the steering axis."""
    return HEADSET + AXIS * t + AHEAD * ahead + Vector((x, 0.0, 0.0))


def up_of(d):
    """The upward normal of a direction lying in the bike's centre plane."""
    n = Vector((0.0, -d.z, d.y))
    return n if n.y > 0 else -n


# ---------------------------------------------------------------------------
# Frame
# ---------------------------------------------------------------------------

def chain_path():
    """The chain's run round the ring and the cog, as (y, z) points."""
    c1, c2 = Vector((0.0, 0.0)), Vector((REAR.y, REAR.z))
    d = (c2 - c1).length
    e = (c2 - c1) / d
    n = Vector((-e.y, e.x))
    k = (RING_R - COG_R) / d
    # The two straight runs touch both circles where their radii point
    # along these.
    top = e * k + n * math.sqrt(1 - k * k)
    bottom = e * k - n * math.sqrt(1 - k * k)
    a_top, a_bottom = math.atan2(top.y, top.x), math.atan2(bottom.y, bottom.x)
    ahead = math.atan2(-e.y, -e.x)

    def arc(c, r, a0, a1, via, steps):
        span = (a1 - a0) % TAU
        if (via - a0) % TAU > span:
            span -= TAU
        return [c + Vector((math.cos(a0 + span * i / steps), math.sin(a0 + span * i / steps))) * r
                for i in range(steps + 1)]
    pts = arc(c1, RING_R, a_top, a_bottom, ahead, 12) + arc(c2, COG_R, a_bottom, a_top, ahead + math.pi, 6)
    return [(p.x, p.y) for p in pts]


def cable_meet():
    """Where the brake housing passes from the bars to the frame: on top of
    the top tube, 40 mm behind the steering axis."""
    head_top = steer_pt(0.086)
    along = (head_top - SEAT_UP * 0.238).normalized()
    return head_top - along * 0.050 + up_of(along) * 0.021


def seat_parts():
    """A slim race saddle, its widest point at GEOM.seat, nose tipped up."""
    def st(length, w, th, top):
        # The loft runs along y and is laid over onto z below, which sends
        # the ring's +z down: `z` is how far the section's centre sits under
        # the saddle's datum.
        return {'y': length, 'rx': w, 'rz': th / 2, 'z': th / 2 - top, 'rnd': 0.6}
    saddle = loft([
        st(-0.066, 0.036, 0.020, 0.008), st(-0.045, 0.060, 0.027, 0.004), st(0.000, 0.066, 0.030, 0.0),
        st(0.050, 0.052, 0.028, -0.003), st(0.110, 0.031, 0.024, -0.003), st(0.160, 0.023, 0.022, -0.001),
        st(0.176, 0.014, 0.017, -0.002),
    ], 'seat', n=8, sub=0, sharp=62)
    saddle.apply(T(*SEAT) @ Rx(math.radians(-9)) @ Rx(math.pi / 2))
    post_top = SEAT_UP * 0.362
    return [
        saddle,
        tube(SEAT_UP * 0.250, post_top, 0.0127, 'alloy', caps=(False, False)),
        # the pivotal head the saddle bolts down onto
        tube(post_top - SEAT_UP * 0.012, post_top + Vector((0, 0.010, -0.004)), 0.017, 'alloy', rb=0.015, n=6),
        tube(SEAT_UP * 0.258, SEAT_UP * 0.274, 0.0195, 'alloy', n=10),
    ]


def brake_parts():
    """The rear V-brake on the seat stays, and its cable home to the head
    tube. Bosses sit 27 mm inside the rim's braking track, as the standard
    has them."""
    parts = []
    out = Vector((0.0, 0.669, 0.743))        # from the axle along the stay
    back = Vector((0.0, 0.743, -0.669))      # square to it, up and behind
    boss_r, track_r, top_r = 0.176, 0.203, 0.280

    def at(r, off, x):
        return REAR + out * r + back * off + Vector((x, 0.0, 0.0))
    for s in (1, -1):
        parts.append(tube(at(boss_r, 0.002, s * 0.050), at(boss_r, 0.024, s * 0.050), 0.0075, 'steel', n=6))
        parts.append(pipe([at(boss_r - 0.012, 0.017, s * 0.050), at(track_r + 0.01, 0.017, s * 0.052),
                           at(top_r, 0.017, s * 0.058)], [0.008, 0.0065, 0.005], 'alloy', n=6, oval=0.7))
        pad = box((0.009, 0.012, 0.052), 'rubber')
        parts.append(pad.apply(basis(at(track_r, 0.017, s * 0.0195), (1, 0, 0), out)))
        parts.append(tube(at(track_r, 0.017, s * 0.022), at(track_r, 0.017, s * 0.054), 0.0035, 'steel', n=5))
    # the bare cable across the top of the arms, over the tyre
    parts.append(tube(at(top_r, 0.017, 0.058), at(top_r, 0.017, -0.058), 0.0018, 'steel', n=4, sharp=120,
                      caps=(False, False)))
    # the noodle and the housing: up past the seat tube, along the top tube
    head_top = steer_pt(0.086)
    seat_join = SEAT_UP * 0.238
    along = (head_top - seat_join).normalized()
    over = up_of(along) * 0.021
    run = spline([
        at(top_r, 0.017, -0.058), at(top_r + 0.020, 0.010, -0.072), Vector((-0.050, 0.215, -0.125)),
        seat_join + Vector((-0.019, 0.022, -0.030)), seat_join + along * 0.05 + over + Vector((-0.006, 0, 0)),
        seat_join + along * 0.30 + over + Vector((-0.006, 0, 0)), cable_meet(),
    ], 3)
    parts.append(pipe(run, 0.0027, 'rubber', n=4, sharp=120))
    return parts


def frame_parts():
    P = 'framePaint'
    head_top = steer_pt(0.086)
    head_low = steer_pt(0.034)
    seat_join = SEAT_UP * 0.238
    tt = (seat_join - head_top).normalized()
    dt = (-head_low).normalized()
    parts = [
        # flared at both ends for an integrated headset
        lathe([(0.003, 0.0235), (0.014, 0.0235), (0.018, 0.0215), (HEAD_TUBE - 0.016, 0.0215),
               (HEAD_TUBE - 0.012, 0.0235), (HEAD_TUBE, 0.0235)], P, n=12, axis='y',
              caps=(False, False)).apply(FORK),
        tube(head_top, seat_join, 0.0175, P, rb=0.0155, caps=(False, False)),
        tube(head_low, (0, 0, 0), 0.0195, P, rb=0.019, caps=(False, False)),
        tube(SEAT_UP * 0.010, SEAT_UP * 0.270, 0.0159, P, caps=(False, False)),
        lathe([(-0.0375, 0.0235), (0.0375, 0.0235)], P, n=12),
    ]

    def yz(*pts):
        return [(p.y, p.z) for p in pts]
    # The gusset that boxes in the head tube joint, and the one under it.
    parts.append(prism(yz(head_low + dt * 0.025, head_low + dt * 0.140 + up_of(dt) * 0.016,
                          head_top + tt * 0.110 - up_of(tt) * 0.014, head_top + tt * 0.025), -0.0025, 0.0025, P))
    parts.append(prism(yz(steer_pt(0.006, -0.012), head_low + dt * 0.105 - up_of(dt) * 0.016,
                          head_low + dt * 0.030), -0.0025, 0.0025, P))

    stay_end = REAR_DROPOUT + 0.0025
    for part in (
        # Taller than wide: the drive-side stay has 2 mm to spare inside the
        # 44-tooth ring.
        pipe([(0.030, 0.0, -0.012), (stay_end, REAR.y + 0.004, REAR.z + 0.038)], [0.0105, 0.0085], P,
             oval=1.25, caps=(False, True)),
        # Bowed out round the tyre from a wishbone at the seat tube.
        pipe([(0.017, seat_join.y + 0.003, seat_join.z - 0.002), (0.046, 0.128, -0.185),
              (stay_end, REAR.y + 0.014, REAR.z + 0.017)], [0.0082, 0.008, 0.007], P, n=6,
             caps=(False, True)),
        prism([(REAR.y + 0.020, REAR.z + 0.046), (REAR.y + 0.028, REAR.z + 0.018), (REAR.y + 0.017, REAR.z - 0.014),
               (REAR.y - 0.002, REAR.z - 0.025), (REAR.y - 0.016, REAR.z - 0.015), (REAR.y - 0.014, REAR.z + 0.046)],
              REAR_DROPOUT, REAR_DROPOUT + 0.005, P),
    ):
        parts += both(part)
    parts.append(tube((-0.0405, 0.148, -0.1636), (0.0405, 0.148, -0.1636), 0.006, P, n=6, caps=(False, False)))

    parts += seat_parts()
    path = [(-CHAINLINE, y, z) for y, z in chain_path()]
    link = [(-0.0038, -0.0042), (0.0038, -0.0042), (0.0038, 0.0042), (-0.0038, 0.0042)]
    parts.append(sweep(path, link, 'chain', up=(1, 0, 0), closed=True, sub=0, sharp=30))
    parts += brake_parts()
    return parts


# ---------------------------------------------------------------------------
# Fork, stem and bars — FORK space
# ---------------------------------------------------------------------------

# The left half of a four-piece-style race bar, 8 inches of rise: clamp, the
# V of the uprights, then the grip section swept back 11° and up 3°. The
# last point is the bar's end; the grip's centre lies on the last span.
GRIP_DIR = Vector((1.0, math.tan(math.radians(3)), -math.tan(math.radians(11)))).normalized()
BAR_END = GRIP + GRIP_DIR * ((BAR_END_X - GRIP.x) / GRIP_DIR.x)
BAR_BEND = GRIP + GRIP_DIR * ((0.218 - GRIP.x) / GRIP_DIR.x)
CLAMP = Vector((0.0, GRIP.y - 0.200, 0.050))     # the stem's bar clamp
BAR_HALF = [
    CLAMP, CLAMP + Vector((0.040, 0, 0)), CLAMP + Vector((0.062, 0.007, 0)),
    CLAMP + Vector((0.080, 0.027, -0.0005)), Vector((0.180, BAR_BEND.y - 0.031, 0.046)),
    Vector((0.197, BAR_BEND.y - 0.011, BAR_BEND.z + 0.0027)), BAR_BEND, BAR_END,
]
CROSSBAR = 0.76              # how far up the upright it is welded


def mirrored(v):
    return Vector((-v.x, v.y, v.z))


def plate_z(x):
    """The number plate's face: bowed back round the bars."""
    return CLAMP.z + 0.034 - 1.9 * x * x


def plate_parts():
    lo, hi, half = CLAMP.y - 0.012, CLAMP.y + 0.190, 0.104
    cols = [-1.0, -0.74, -0.4, 0.0, 0.4, 0.74, 1.0]
    verts, faces = [], []
    for c in cols:
        x = c * half
        clip = max(0.0, abs(c) - 0.74) / 0.26        # the corners are cut off
        for y in (lo + clip * 0.030, hi - clip * 0.022):
            verts.append((x, y, plate_z(x)))
            verts.append((x, y, plate_z(x) - 0.004))
    for k in range(len(cols) - 1):
        a, b = k * 4, k * 4 + 4
        faces += [(a, b, b + 2, a + 2), (a + 1, a + 3, b + 3, b + 1),
                  (a, a + 1, b + 1, b), (a + 2, b + 2, b + 3, a + 3)]
    last = (len(cols) - 1) * 4
    faces += [(0, 2, 3, 1), (last, last + 1, last + 3, last + 2)]
    parts = [Part(verts, faces, 'plate', 0, 40)]

    # "27" in seven-segment strokes, laid 1.5 mm proud of the bowed face.
    # Seen from ahead of the bike +x is on the right, so the digits read
    # along +x as written.
    def stroke(x0, y0, x1, y1):
        vs = [(x, y, plate_z(x) + 0.0015) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
        return Part(vs, [(0, 1, 2, 3)], 'plateNumber', 0, 30, wound=True)
    w, h, t = 0.052, 0.070, 0.014
    mid = (lo + hi) / 2
    segs = {
        'a': (0, h - t, w, h), 'g': (0, -t / 2, w, t / 2), 'd': (0, -h, w, -h + t),
        'f': (0, 0, t, h), 'e': (0, -h, t, 0), 'b': (w - t, 0, w, h), 'c': (w - t, -h, w, 0),
    }
    for digit, left in (('abged', -0.064), ('abc', 0.012)):
        for seg in digit:
            x0, y0, x1, y1 = segs[seg]
            parts.append(stroke(left + x0, mid + y0, left + x1, mid + y1))
    return parts


def fork_parts():
    P = 'forkPaint'
    parts = [
        lathe([(-0.008, 0.0235), (0.003, 0.0235)], 'alloy', n=12, axis='y'),
        lathe([(HEAD_TUBE, 0.0235), (HEAD_TUBE + 0.008, 0.0235), (HEAD_TUBE + 0.012, 0.0175),
               (HEAD_TUBE + 0.016, 0.0175)], 'alloy', n=12, axis='y'),
        lathe([(-0.036, 0.0165), (-0.031, 0.0190), (-0.008, 0.0190)], P, n=12, axis='y'),
    ]
    # Legs welded to the steerer and tapered to the dropouts; the 30 mm of
    # offset is in their lean.
    leg = pipe([(0.010, -0.021, 0.0), (0.040, -0.023, 0.0005), (0.0555, -0.041, 0.002),
                (0.0585, -0.085, 0.006), (FRONT_DROPOUT + 0.0045, FRONT.y + 0.030, FRONT.z - 0.003)],
               [0.0155, 0.0155, 0.0155, 0.015, 0.0095], P, caps=(False, True))
    y, z = FRONT.y, FRONT.z
    tab = prism([(y + 0.042, z - 0.015), (y + 0.042, z + 0.007), (y + 0.010, z + 0.017), (y - 0.012, z + 0.011),
                 (y - 0.015, z - 0.008), (y, z - 0.018)], FRONT_DROPOUT, FRONT_DROPOUT + 0.005, P)
    parts += both(leg) + both(tab)

    # A front-load stem, 50 mm of reach.
    top = HEAD_TUBE + 0.016
    parts += [
        lathe([(top, 0.0215), (top + 0.048, 0.0215)], 'alloy', n=12, axis='y'),
        lathe([(top + 0.048, 0.0135), (top + 0.052, 0.0120)], 'steel', n=8, axis='y'),
        box((0.044, 0.040, 0.034), 'alloy', pos=(0, CLAMP.y, 0.030)),
        lathe([(-0.027, 0.0215), (0.027, 0.0215)], 'alloy', n=12).xf(pos=CLAMP),
    ]
    for sx in (-1, 1):
        for sy in (-1, 1):
            parts.append(tube((sx * 0.018, CLAMP.y + sy * 0.0135, CLAMP.z + 0.014),
                              (sx * 0.018, CLAMP.y + sy * 0.0135, CLAMP.z + 0.0245), 0.0042, 'steel', n=5))

    bar = [mirrored(p) for p in reversed(BAR_HALF[1:])] + BAR_HALF[1:]
    parts.append(pipe(bar, BAR_R, 'steel', n=6))
    a, b = BAR_HALF[3], BAR_HALF[4]
    cross = a + (b - a) * CROSSBAR
    parts.append(tube(mirrored(cross), cross, 0.0095, 'steel', n=6, caps=(False, False)))

    # Flanged grips, 130 mm, run to the bar ends: the hands sit at the ends.
    grip = lathe([(0.0, 0.0215), (0.004, 0.0215), (0.004, 0.0155), (0.130, 0.0155), (0.134, 0.0135)],
                 'grip', n=8)
    parts += both(grip.apply(basis(BAR_END - GRIP_DIR * 0.130, GRIP_DIR, (0, 1, 0))))

    # The one brake lever, on the right: perch, blade, and the housing's
    # loop round to the back of the head tube, where the frame's half of
    # the cable takes over. That meeting point is 40 mm behind the steering
    # axis, so the two halves part by a centimetre at 15° of lock.
    along = mirrored(GRIP_DIR)
    down = Vector((0.0, -0.5, 0.866))
    perch = mirrored(BAR_END) - along * 0.152
    parts.append(lathe([(-0.008, 0.0155), (0.008, 0.0155)], 'alloy', n=8).apply(basis(perch, along, (0, 1, 0))))
    parts.append(box((0.016, 0.014, 0.030), 'alloy').apply(basis(perch + down * 0.018, along, down.cross(along))))
    pivot = perch + down * 0.028
    parts.append(pipe([pivot, pivot + along * 0.020 + down * 0.020, pivot + along * 0.062 + down * 0.026,
                       pivot + along * 0.108 + down * 0.022], [0.0062, 0.006, 0.0055, 0.005], 'alloy',
                      n=6, oval=0.6, up=(0, 1, 0)))
    run = spline([pivot - along * 0.006, pivot - along * 0.060 + Vector((0, -0.020, 0.030)),
                  Vector((-0.105, CLAMP.y + 0.070, 0.058)), Vector((-0.052, CLAMP.y - 0.020, 0.036)),
                  Vector((-0.037, HEAD_TUBE - 0.012, -0.004)), FORK.inverted() @ cable_meet()], 3)
    parts.append(pipe(run, 0.0027, 'rubber', n=4, sharp=120))

    parts += plate_parts()
    return parts


# ---------------------------------------------------------------------------
# Wheels — origin at the axle, the axle along x
# ---------------------------------------------------------------------------

def knobs():
    """48 rows of tread, alternately a pair on the crown and a pair on the
    shoulders, their tops on the radius the physics rolls."""
    blocks = []
    for k in range(48):
        turn = Rx(k * TAU / 48)
        for s in (-1, 1):
            # Each block is sunk into the casing far enough that no edge of
            # it floats.
            if k % 2 == 0:
                b = box((0.0085, 0.0075, 0.013), 'tyre', taper=0.78)
                m = T(s * 0.0068, WHEEL_R - 0.00375, 0)
            else:
                b = box((0.009, 0.007, 0.016), 'tyre', taper=0.78)
                m = T(s * 0.0192, 0.2463, 0) @ Rz(-s * math.radians(41))
            # The face against the casing is never seen.
            b.faces = b.faces[1:]
            b.mats = b.mats[1:]
            blocks.append(b.apply(turn @ m))
    return merge(blocks)


def sprocket(teeth, x0, x1, root, tip, bore, mat, wall=False):
    """A toothed ring: two faces and the rim between them."""
    d = TAU / teeth
    verts = []
    for x in (x0, x1):
        for i in range(teeth):
            a = i * d
            verts.append((x, bore * math.cos(a), bore * math.sin(a)))
            verts.append((x, root * math.cos(a), root * math.sin(a)))
            verts.append((x, tip * math.cos(a + d / 2), tip * math.sin(a + d / 2)))

    def v(side, i, k):
        return side * 3 * teeth + (i % teeth) * 3 + k
    faces = []
    for i in range(teeth):
        faces += [(v(0, i, 0), v(0, i, 1), v(0, i + 1, 1), v(0, i + 1, 0)), (v(0, i, 1), v(0, i, 2), v(0, i + 1, 1)),
                  (v(1, i + 1, 0), v(1, i + 1, 1), v(1, i, 1), v(1, i, 0)), (v(1, i + 1, 1), v(1, i, 2), v(1, i, 1)),
                  (v(0, i, 1), v(1, i, 1), v(1, i, 2), v(0, i, 2)), (v(0, i, 2), v(1, i, 2), v(1, i + 1, 1), v(0, i + 1, 1))]
        if wall:
            faces.append((v(0, i, 0), v(0, i + 1, 0), v(1, i + 1, 0), v(1, i, 0)))
    return Part(verts, faces, mat, 0, 30)


def wheel_parts(rear):
    parts = [
        # A 20 × 1.95 casing on a 406 mm rim; the bead is tucked inside the
        # rim's flanges, so neither needs an inner wall.
        lathe([(-0.0125, 0.2070), (-0.0235, 0.2170), (-0.0255, 0.2310), (-0.0185, 0.2455), (0.0, 0.2515),
               (0.0185, 0.2455), (0.0255, 0.2310), (0.0235, 0.2170), (0.0125, 0.2070)], 'tyre', n=36,
              caps=(False, False)),
        knobs(),
        lathe([(-0.0140, 0.2095), (-0.0140, 0.1970), (-0.0095, 0.1885), (0.0, 0.1860), (0.0095, 0.1885),
               (0.0140, 0.1970), (0.0140, 0.2095)], 'rim', n=36, caps=(False, False)),
    ]
    lock = REAR_DROPOUT if rear else FRONT_DROPOUT
    shell = [(0.034, 0.0080), (0.032, 0.0265), (0.028, 0.0265), (0.025, 0.0135)]
    left = [(lock, 0.0080)] + shell
    if rear:
        # the driver the cog sits on
        right = [(-lock, 0.0100), (-lock + 0.002, 0.0170), (-0.036, 0.0170), (-0.034, 0.0265), (-0.028, 0.0265),
                 (-0.025, 0.0135)]
        parts.append(sprocket(COG_T, -CHAINLINE - 0.0015, -CHAINLINE + 0.0015, COG_R - 0.0033, COG_R + 0.0038,
                              0.0165, 'steel'))
    else:
        right = [(-t, r) for t, r in left]
    parts.append(lathe(right + list(reversed(left)), 'alloy', n=10))
    for s in (-1, 1):
        x = s * (lock + 0.005)
        parts.append(lathe([(x, 0.0105), (x + s * 0.009, 0.0105)], 'steel', n=6, sharp=30))
        parts.append(lathe([(x + s * 0.009, 0.005), (x + s * 0.014, 0.005)], 'steel', n=5))

    # 36 spokes laced three-cross: each flange's 18 holes send every other
    # spoke 60° ahead and the rest 60° behind, onto alternate rim holes.
    spokes = []
    for s, phase in ((1, 0.0), (-1, 10.0)):
        for i in range(18):
            hub = math.radians(i * 20.0 + phase)
            rim = hub + math.radians(60.0 if i % 2 == 0 else -60.0)
            spokes.append(tube((s * 0.030, 0.0240 * math.cos(hub), 0.0240 * math.sin(hub)),
                               (s * 0.004, 0.1875 * math.cos(rim), 0.1875 * math.sin(rim)),
                               0.0013, 'spoke', n=3, caps=(False, False), sharp=180))
    parts.append(merge(spokes))
    valve = Rx(math.radians(5))
    parts.append(tube((0, 0.189, 0), (0, 0.166, 0), 0.0030, 'steel', n=5, caps=(False, False)).apply(valve))
    parts.append(tube((0, 0.166, 0), (0, 0.156, 0), 0.0036, 'rubber', n=5).apply(valve))
    return parts


# ---------------------------------------------------------------------------
# Cranks and pedals
# ---------------------------------------------------------------------------

def crank_parts():
    L = GEOM['crankL']
    arm_x = 0.0665
    arm = [
        lathe([(0.054, 0.0185), (0.079, 0.0185)], 'steel', n=10),
        pipe([(arm_x, 0, 0.012), (arm_x, 0, L - 0.008)], [0.0125, 0.0100], 'steel', oval=1.2,
             caps=(False, False)),
        lathe([(0.056, 0.0135), (0.079, 0.0135)], 'steel', n=8).xf(pos=(0, 0, L)),
    ]
    parts = list(arm)
    # The drive-side arm is the same forging turned half a rev.
    parts += [p.copy().mirror_x().apply(Rx(math.pi)) for p in arm]
    parts.append(lathe([(-0.0815, 0.0095), (0.0815, 0.0095)], 'steel', n=8))

    x0, x1 = -CHAINLINE - 0.0015, -CHAINLINE + 0.0015
    parts.append(sprocket(RING_T, x0, x1, RING_R - 0.0034, RING_R + 0.0036, 0.070, 'alloy'))
    for k in range(4):
        spoke = box((x1 - x0, 0.058, 0.017), 'alloy', pos=((x0 + x1) / 2, 0.045, 0))
        parts.append(spoke.apply(Rx(k * TAU / 4 + TAU / 8)))
    parts.append(lathe([(x0 - 0.001, 0.0240), (x1 + 0.001, 0.0240)], 'alloy', n=10))
    return parts


def pedal_parts():
    """A flat platform, 94 × 100 mm, pinned on both faces."""
    parts = [lathe([(-0.052, 0.0080), (0.052, 0.0080)], 'steel', n=6)]
    hx, hz, t = 0.047, 0.050, 0.014
    for s in (-1, 1):
        parts.append(box((2 * hx, t, 0.011), 'pedal', pos=(0, 0, s * (hz - 0.0055))))
        parts.append(box((0.010, t, 2 * hz - 0.020), 'pedal', pos=(s * (hx - 0.005), 0, 0)))
        parts.append(box((0.012, t * 0.8, 0.036), 'pedal', pos=(s * 0.016, 0, 0.026)))
        parts.append(box((0.012, t * 0.8, 0.036), 'pedal', pos=(s * 0.016, 0, -0.026)))
    pins = []
    for face in (1, -1):
        for x, z in ((-0.036, 0.0445), (0.0, 0.0445), (0.036, 0.0445), (-0.036, -0.0445), (0.0, -0.0445),
                     (0.036, -0.0445), (-0.042, 0.0), (0.042, 0.0)):
            pin = box((0.005, PEDAL_TOP - t / 2 + 0.001, 0.005), 'steel', taper=0.6,
                      pos=(x, (t / 2 + PEDAL_TOP) / 2 - 0.0005, z))
            pin.faces, pin.mats = pin.faces[1:], pin.mats[1:]
            pins.append(pin.apply(Rx(0 if face > 0 else math.pi)))
    parts.append(merge(pins))
    return parts


# ---------------------------------------------------------------------------
# Build, export, preview
# ---------------------------------------------------------------------------

BUDGET = 9000


def build():
    col = kit.collection('bike')
    kit.clear_collection(col)
    nodes = {}
    for name, parts in (
        ('bike_frame', frame_parts()), ('bike_fork', fork_parts()),
        ('bike_wheel_f', wheel_parts(False)), ('bike_wheel_r', wheel_parts(True)),
        ('bike_crank', crank_parts()), ('bike_pedal', pedal_parts()),
    ):
        nodes[name] = realise(name, parts, col)
    nodes['bike_frame']['geom'] = GEOM
    nodes['bike_fork']['gripAxis'] = [round(c, 5) for c in GRIP_DIR]
    nodes['bike_pedal']['top'] = PEDAL_TOP
    count = {name: kit.tris(ob) for name, ob in nodes.items()}
    total = sum(count.values())
    print('bike triangles', count, 'total', total)
    assert total <= BUDGET, 'bike.glb is over its %d-triangle budget: %d' % (BUDGET, total)
    return nodes


def assemble(nodes, steer=0.0, crank=0.0):
    """(object, frame-space matrix) for every drawn piece — how the game
    puts the nodes together."""
    fork = FORK @ Ry(steer)
    turn = Rx(crank)
    L, q = GEOM['crankL'], GEOM['pedalQ']
    return [
        (nodes['bike_frame'], T(0, 0, 0)), (nodes['bike_fork'], fork),
        (nodes['bike_wheel_f'], fork @ T(*FRONT)), (nodes['bike_wheel_r'], T(*REAR)),
        (nodes['bike_crank'], turn),
        (nodes['bike_pedal'], T(*(turn @ Vector((q, 0, L))))),
        (nodes['bike_pedal'], T(*(turn @ Vector((-q, 0, -L))))),
    ]


def preview(nodes, out_dir, views=None):
    os.makedirs(out_dir, exist_ok=True)
    kit.clear_preview()
    for ob, m in assemble(nodes, steer=0.12):
        kit.show(ob, m)
    kit.stage(floor_y=-GEOM['bbHeight'])
    shots = {
        'bike-side': ((-2.3, 0.35, 0.12), (0, 0.12, 0.12), 50),
        'bike-chase': ((0.55, 1.55, -3.9), (0, 0.25, 0.15), 50),
        'bike-front': ((-1.5, 0.75, 2.4), (0, 0.15, 0.1), 50),
        'bike-drive': ((-0.75, 0.25, -0.95), (-0.02, -0.02, -0.16), 50),
        'bike-bars': ((0.55, 1.15, -0.35), (0, 0.55, 0.42), 50),
    }
    for name, (eye, target, lens) in shots.items():
        if views and name not in views:
            continue
        kit.render(os.path.join(out_dir, name + '.png'), eye, target, lens)


if __name__ == '__main__' and '--' in sys.argv:
    args = sys.argv[sys.argv.index('--') + 1:]
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob)
    built = build()
    if '--out' in args:
        path = os.path.join(args[args.index('--out') + 1], 'bike.glb')
        print(path, kit.export(kit.collection('bike'), path), 'bytes')
    if '--preview' in args:
        only = args[args.index('--views') + 1].split(',') if '--views' in args else None
        preview(built, args[args.index('--preview') + 1], only)
