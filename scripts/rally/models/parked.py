"""Parked village cars. Wheel positions also drive the four-point fit in parked.js."""
import math
from functools import partial
from kit import Model, Vector

BODY = 'metal:paint'
GLASS = 'metal:glass'
TRIM = 'metal'
SMALL = 'metal@near'
RUBBER, DARK, BRIGHT = 0x222326, 0x282e30, 0xb4b5ac


def panel(m, key, vertices, normal, tint):
    a, b, c = map(Vector, vertices[:3])
    if (b - a).cross(c - a).dot(Vector(normal)) < 0:
        vertices = vertices[::-1]
    m.poly(key, vertices, tint)


def wheels(m, half_track, axle, radius, pickup):
    for side in (-1, 1):
        for end in (-1, 1):
            with m.at(side * half_track, axle * end, radius, roll=side * math.pi / 2):
                tread = .123 if pickup else .098
                rim = radius * (.55 if pickup else .63)
                m.tube(TRIM, [(0, 0, t * tread) for t in (-1, -.77, .77, 1)],
                       [radius * .89, radius, radius, radius * .89], RUBBER, 16)
                m.tube(TRIM, [(0, 0, tread), (0, 0, tread + .009), (0, 0, tread + .012)],
                       [rim, rim, rim * .86], [0x6c7071, BRIGHT, 0x505150], 14)
                m.tube(SMALL, [(0, 0, tread + .01), (0, 0, tread + .04)], .066, 0xaca89e, 10)
                for i in range(5 if not pickup else 6):
                    angle = i * math.tau / (5 if not pickup else 6)
                    with m.at(turn=angle):
                        m.box(SMALL, (.039, -.023, tread + .01), (rim * .93, .023, tread + .028), 0xc3c3b9)


def vehicle(name, w, length, track, axle, radius, waist, top, front, screen, back, rear):
    """The cabin has a sloping windscreen and a tailgate or cab back.
    Longitudinal stations run from the front bumper (-length) to +length.
    """
    pickup = name == 'pickup'
    estate = name == 'estate'
    m = Model(name, seed=271, reach=1.1, ao=.75, crease=33)
    wheel_arch = radius + .053
    bottom = .275 if pickup else .184
    corner = length - (.24 if pickup else .32)
    sill = waist - .071
    stations = [(-length + .05, bottom + .127), (-corner, bottom)]
    for end in (-1, 1):
        mid = end * axle
        stations.append((mid - wheel_arch, bottom))
        for i in range(11):
            a = math.pi * i / 10
            stations.append((mid - wheel_arch * math.cos(a), radius + wheel_arch * math.sin(a)))
        stations.append((mid + wheel_arch, bottom))
    stations.extend([(corner, bottom), (length - .05, bottom + .1)])
    half = lambda y: w - max(0, abs(y) - corner) * .34
    shoulder = lambda y: waist - max(0, front - y) * (.055 if pickup else .137)
    for s in (-1, 1):
        previous = None
        for y, base in stations:
            edge = half(y)
            line = shoulder(y)
            points = [(s * (edge - .048), y, base), (s * edge, y, base + .048),
                      (s * edge, y, line - .058), (s * (edge - .066), y, line)]
            if previous:
                for i in range(3):
                    panel(m, BODY, [previous[i], points[i], points[i+1], previous[i+1]], (s, 0, .4), 0xf6f5f3)
            previous = points
        for end in (-1, 1):
            arch = [(s * (w - .032), y, z + .021) for y, z in stations if abs(y - end * axle) < wheel_arch + .001]
            m.tube(TRIM, arch, .028, 0x343638 if pickup else 0x282828, 5)
        m.beam(TRIM, (s * (w - .093), -axle + wheel_arch, bottom), (s * (w - .093), axle - wheel_arch, bottom),
               .092, .066, 0x464745)
        m.beam(TRIM, (s * (w + .008), -axle + wheel_arch, sill - .126), (s * (w + .008), axle - wheel_arch, sill - .126),
               .018, .042, 0x454442 if not estate else 0x969387)
    m.box(TRIM, (-track + .123, -length + .07, bottom), (track - .123, length - .07, waist - .298), DARK)
    # Bonnet rolls down over the radiator. The lip sits over both wings.
    def hood(y):
        return [(x * (half(y) - .066), y, shoulder(y) + .043 * (1 - abs(x))) for x in (-1, -.63, .63, 1)]
    for a, b in zip([-length + .05, -corner], [-corner, front]):
        p, q = hood(a), hood(b)
        for k in range(3):
            panel(m, BODY, [p[k], p[k+1], q[k+1], q[k]], (0, 0, 1), 0xffffff)

    # A raked screen, taper towards the roof and the dark pillars between doors.
    for y, edge, s in [(front, screen, -1), (rear, back, 1)]:
        corners = [(a * (w - .07), y, waist - .02) for a in (-1, 1)] + [(a * (w - .21), edge, top - .052) for a in (1, -1)]
        panel(m, GLASS, corners, (0, s, .4), 0x42545b)
        m.beam(TRIM, corners[0], corners[1], .045, .045, DARK)
        if s < 0:
            for x in [-.47, .24]:
                m.beam(SMALL, (x, y - .021, waist + .009), (x + .42, y + .048, waist + .094), .015, .014, DARK)
    m.box(BODY, (-w + .177, screen - .062, top - .09), (w - .177, back + .06, top), 0xffffff, .043)
    split = (back + screen) * .5 - (.14 if not pickup else -.17)
    for s in (-1, 1):
        lo = lambda y: (s * (w - .062), y, waist - .012)
        hi = lambda y: (s * (w - .204), y, top - .053)
        panel(m, GLASS, [lo(front), lo(rear), hi(back), hi(screen)], (s, 0, .4), 0x37484e)
        for a, b in [(lo(front), hi(screen)), (lo(rear), hi(back)), (hi(screen), hi(back))]:
            m.beam(BODY, a, b, .077, .081, 0xf1f0ee)
        m.beam(TRIM, lo(front), lo(rear), .044, .044, 0x383937)
        m.beam(TRIM, lo(split), hi(split), .065, .116, DARK)
        if not pickup:
            m.beam(BODY, lo(rear - .14), hi(back - .075), .071, .164, 0xe9e9e9)
            if estate:
                m.beam(TRIM, lo(back - .36), hi(back - .47), .055, .074, DARK)
                m.tube(TRIM, [(s * (w - .29), y, top + h) for y, h in
                              [(screen, -.025), (screen + .24, .061), (back - .18, .061), (back, -.023)]], .026, 0x494b4a, 6)
        for y in [front + .13, split, rear - .15]:
            if abs(y) < axle - wheel_arch:
                m.beam(SMALL, (s * (w + .002), y, bottom + .072), (s * (w + .002), y, waist - .053), .009, .011, 0x252629)
        for y in [split - .139] + ([] if pickup else [min(axle - .095, rear - .37)]):
            m.beam(SMALL, (s * w, y - .089, sill - .005), (s * w, y + .085, sill - .005), .043, .032, 0x666766)
        mirror = front + .32
        m.beam(TRIM, lo(mirror), (s * (w + .044), mirror, waist + .113), .049, .045, DARK)
        with m.at(s * (w + .049), mirror, waist + .11):
            m.box(BODY, (-.095, -.076, -.05), (.095, .037, .057), 0xe9e6df, .026)
            m.box(SMALL, (-.077, .037, -.036), (.077, .043, .043), 0x879697)
    if pickup:
        # Open corrugated bed and the black protective rail caps.
        m.box(TRIM, (-w + .104, rear, waist - .39), (w - .104, length - .05, waist - .33), 0x3c4143)
        m.box(BODY, (-w + .036, rear - .045, waist - .41), (w - .036, rear + .026, waist), 0xf9f8f6)
        for s in (-1, 1):
            m.beam(BODY, (s * (w - .109), rear, waist - .17), (s * (w - .109), length - .09, waist - .17), .155, .351, 0xf3f1ef)
            m.beam(TRIM, (s * (w - .109), rear, waist + .013), (s * (w - .109), length - .09, waist + .013), .166, .025, 0x383a39)
        for i in range(-5, 6):
            m.beam(SMALL, (i * .133, rear, waist - .33), (i * .133, length - .115, waist - .33), .041, .023, 0x535553)
    else:
        m.box(BODY, (-w + .091, rear - .02, waist - .17), (w - .091, length - .056, waist + .008), 0xf6f6f5, .033)
    for s in (-1, 1):
        y = s * (length - .05)
        h = shoulder(y)
        with m.at(0, y, turn=0 if s < 0 else math.pi):
            m.box(BODY, (-w + .108, -.004, bottom + .1), (w - .108, .17, h + .006), 0xefeeef, .048)
            m.box(TRIM, (-w + .074, -.055, bottom + .049), (w - .074, .111, bottom + .218), BRIGHT if pickup else 0x333739, .036)
            for x in (-1, 1):
                with m.at(x * (w - .315), -.018, h - .127):
                    m.box(TRIM, (-.176, -.018, -.081), (.176, .026, .067), 0xc4c9bd if s < 0 else 0x9f1518, .026)
                    m.box(SMALL, (-.124, -.022, -.052), (.103, -.012, -.006), 0xfff4db if s < 0 else 0xe9432e)
                    m.box(SMALL, (x * .124 - .025, -.023, -.059), (x * .124 + .025, -.007, .045), 0xd88720)
            if s < 0:
                m.box(TRIM, (-.434, -.028, h - .224), (.434, .0, h - .047), DARK, .01)
                for i in range(3):
                    m.box(SMALL, (-.418, -.032, h - .194 + i * .058), (.418, -.028, h - .181 + i * .058), 0x888d90)
            else:
                m.box(TRIM, (-.112, -.02, h - .117), (.112, .016, h - .077), 0x474948)
            tag = bottom + .227 if s < 0 else h - .279
            span = .162 if pickup else .227
            m.box(TRIM, (-span, -.062, tag - .055), (span, -.037, tag + .055), 0xd9d8c8)
            for i in range(7):
                x = (i - 3) * span * .228
                m.box(SMALL, (x - .011, -.065, tag - .036), (x + .011, -.061, tag + .028 - .009 * (i % 3)), DARK)
    wheels(m, track, axle, radius, pickup)
    return m


MODELS = [
    partial(vehicle, 'hatch', .91, 2.025, .764, 1.275, .304, .94, 1.446, -1.02, -.36, 1.32, 1.839),
    partial(vehicle, 'estate', .94, 2.325, .788, 1.397, .324, .986, 1.541, -1.196, -.476, 1.814, 2.158),
    partial(vehicle, 'pickup', 1.025, 2.625, .855, 1.591, .396, 1.197, 1.853, -1.207, -.721, .654, .816),
]
