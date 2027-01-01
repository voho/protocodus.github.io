"""The Valley of Fire: red and striped sandstone, a stone cabin and desert plants."""
from mediterranean import sides
from wild import *

RED = [0xc96a48, 0xe08058, 0xd4744e, 0xeb9068, 0xda7a54, 0xf2a27c, 0xe0845c]
STRIPED = [0xd4744e, 0xf0b48c, 0xdc8058, 0xffd8b4, 0xe49470, 0xffe8d0, 0xe08860, 0xfff0dc, 0xf0bc98, 0xffe0c4]
PALE = [0xf0c4a4, 0xffe6cc, 0xf8d2b4, 0xfff4e2, 0xffe2c6, 0xfff8ea]


def sandstone(name, half, high, palette, skyline, cracks, *, dip, bend=0.0, lean=0.0, hollows=()):
    """A rib of Aztec sandstone. Trace a series of sections across the ridge,
    from buried foot to crown to foot. Beds cut across the joints in the rock;
    softer beds recede, and wind has picked out pockets in their exposed face.
    """
    m = Model(name, seed=51, reach=high * 0.39, ao=0.8, crease=58)
    length, depth = half
    striped = palette is STRIPED
    steps, crown = 36, 16
    verts, faces, colors, uv = [], [], [], []
    phase = length * 3.17 + depth
    off = Vector((phase, high, 1.8))

    for i in range(steps + 1):
        u = 2 * i / steps - 1
        q = i / steps * (len(skyline) - 1)
        n = min(len(skyline) - 2, int(q))
        profile = skyline[n] + (skyline[n + 1] - skyline[n]) * (q - n)
        section, arc = [], [0]
        for j in range(2 * crown + 1):
            t = max(0, 1 - abs(j - crown) / (crown - 1))
            s = (1 if j > crown else -1) * math.cos(t * math.pi / 2)
            v = math.sin(t * math.pi / 2)
            # Tilted fractures narrow towards the base and open onto the sky.
            joint = max((max(0, 1 - abs(u + lean * 0.31 * v - slot) * 11) ** 1.35 for slot in cracks), default=0)
            x = length * (u * (1 - 0.11 * v ** 2) + lean * v ** 2)
            h = profile * (1 - 0.21 * joint * v)
            y = depth * s * (1 - abs(u) ** 3.3) ** 0.48
            z = high * h * v
            rough = noise.noise(Vector((x, y, z)) * 0.37 + off)
            broad = noise.noise(Vector((x, y, z)) * 0.145 - off)
            # Iron-rich and leached laminae bend through the wave in a single
            # sweep, continuous from one face over the top and down the other.
            bed = z / high + dip * u + bend * (0.61 * math.sin(u * 3.5 + 0.9 * v) + 0.39 * s)
            bed += 0.06 * broad + 0.026 * rough
            shelf = 0.6 * math.sin(35 * bed + 0.24 * x) + 0.4 * math.sin(57 * bed)
            pit = 0.0
            for px, ph, w, height, side in hollows:
                if s * side > 0:
                    radius = ((u - px) / w) ** 2 + ((z / high - ph + 0.06 * broad) / height) ** 2
                    pit = max(pit, max(0, 1 - radius) ** 0.53)
            bulge = 0.94 + 0.11 * broad + 0.07 * rough + (0.04 if striped else 0.095) * shelf
            y *= min(1.09, bulge - joint * (0.18 + 0.26 * v) - pit * 0.41)
            z += high * (0.067 * broad + 0.034 * rough) * v
            # A deeper skirt keys each mass into even the rockiest slope.
            p = Vector((x, y, -0.75 * high if j in (0, 2 * crown) else z))
            section.append(p)
            if j:
                arc.append(arc[-1] + (p - section[-2]).length)
            f = max(0, min(len(palette) - 1.001, (bed * 0.92 + 0.08) * (len(palette) - 1)))
            k = f - int(f)
            color = mix(rgb(palette[int(f)]), rgb(palette[int(f) + 1]), k * k * (3 - 2 * k))
            colors.append(shade(color, max(0.18, 0.99 + 0.14 * shelf + 0.19 * rough - 0.34 * joint - 0.58 * pit)))
            if i and j:
                a = i * (2 * crown + 1) + j
                b = a - (2 * crown + 1)
                faces.append((b - 1, a - 1, a, b))
        verts.extend(section)
        # One unbroken skin follows the cross-section, including the crown.
        uv.extend((p.x / 4.3, (v - arc[crown]) / 4.3) for p, v in zip(section, arc))
    m.mesh('rock@far', verts, faces, colors, uvs=uv)
    return m


def fluted_wall():
    return sandstone('domeA', (9, 6.5), 9.5, RED,
                     [0.23, 0.47, 0.66, 0.9, 0.98, 0.84, 0.78, 0.84, 0.62, 0.56, 0.34], [-0.52, -0.12, 0.31, 0.57],
                     dip=-0.18, lean=0.11, hollows=[(-0.2, 0.39, 0.24, 0.14, 1), (0.42, 0.28, 0.11, 0.12, -1)])


def alcove():
    return sandstone('domeB', (12, 7.5), 7.5, RED,
                     [0.42, 0.57, 0.93, 0.99, 0.94, 0.87, 0.86, 0.73, 0.55, 0.33, 0.17], [-0.71, 0.34],
                     dip=0.27, bend=0.12, lean=-0.05,
                     hollows=[(-0.25, 0.43, 0.29, 0.18, -1), (0.15, 0.32, 0.1, 0.1, -1), (-0.55, 0.25, 0.09, 0.09, -1),
                              (-0.51, 0.37, 0.22, 0.22, 1), (0.29, 0.28, 0.16, 0.17, 1)])


def blade():
    return sandstone('fin', (11, 3.6), 12, RED,
                     [0.37, 0.64, 0.7, 0.59, 0.64, 0.83, 1, 0.96, 0.52, 0.42, 0.28], [-0.29, 0.05, 0.61],
                     dip=0.34, lean=-0.18, hollows=[(0.09, 0.31, 0.18, 0.16, -1)])


def fire_wave():
    return sandstone('stripedA', (10, 7.5), 7, STRIPED,
                     [0.19, 0.32, 0.46, 0.55, 0.62, 0.76, 0.93, 1, 0.88, 0.6, 0.29], [],
                     dip=-0.38, bend=0.32, lean=-0.08)


def ribbon():
    return sandstone('stripedB', (8.5, 5), 5, STRIPED,
                     [0.18, 0.7, 1, 0.88, 0.71, 0.54, 0.43, 0.53, 0.49, 0.4, 0.24], [0.18],
                     dip=0.16, bend=-0.29, lean=0.13)


def chalk_dome():
    return sandstone('whiteDome', (13, 10), 12, PALE,
                     [0.27, 0.65, 0.84, 0.95, 1, 0.96, 0.73, 0.77, 0.71, 0.5, 0.28], [-0.6, 0.12, 0.46],
                     dip=-0.21, bend=-0.12, lean=0.12, hollows=[(-0.17, 0.29, 0.3, 0.2, -1), (0.29, 0.18, 0.14, 0.11, 1)])


def silica():
    """Sun-bleached yellow crown at the far side of the Rainbow Vista basin."""
    cream = [0xda8154, 0xd9895a, 0xe7ab69, 0xf0c685, 0xffe6b2, 0xfff0cf, 0xffe6b0]
    return sandstone('silica', (16, 8.3), 14, cream,
                     [0.09, 0.21, 0.36, 0.57, 0.83, 0.97, 0.99, 0.94, 0.92, 0.66, 0.28], [-0.74, -0.56, 0.82],
                     dip=-0.08, bend=0.16, lean=-0.12, hollows=[(0.42, 0.28, 0.4, 0.18, 1)])


def kaolin():
    """A broken white sandstone spine with a deep, shaded slot between the teeth."""
    chalk = [0xc98e69, 0xe7ac82, 0xfbdbc2, 0xe6bfaa, 0xffe8d2, 0xfff2d8, 0xfff6e5]
    return sandstone('kaolin', (13, 9.6), 15, chalk,
                     [0.22, 0.32, 0.52, 0.89, 0.98, 0.87, 0.42, 0.61, 0.64, 0.59, 0.27, 0.18, 0.15],
                     [-0.64, -0.27, 0.02, 0.48], dip=0.21, bend=-0.17, lean=-0.09,
                     hollows=[(-0.39, 0.23, 0.21, 0.21, 1), (-0.29, 0.5, 0.12, 0.1, 1),
                              (0.28, 0.36, 0.26, 0.23, -1), (-0.24, 0.25, 0.18, 0.31, -1)])


def slot_fin():
    """A narrow, steep fin in cross-bedded sandstone above Kaolin Wash."""
    rose = [0xc4724b, 0xe3885b, 0xd19c7d, 0xefbd96, 0xffd5bf, 0xe8a389, 0xf7dfc3, 0xffebce]
    return sandstone('slotFin', (12, 4), 16, rose,
                     [0.12, 0.41, 0.52, 0.64, 0.64, 0.73, 0.94, 0.95, 0.93, 0.91, 0.87, 0.31, 0.2],
                     [-0.55, -0.19, 0.59, 0.68], dip=-0.43, bend=0.2, lean=0.1,
                     hollows=[(-0.06, 0.34, 0.24, 0.24, 1), (0.36, 0.36, 0.31, 0.22, -1)])


def arch():
    """A window that the wind has worn through a fin of sandstone."""
    m = Model('arch', seed=9, ao=0.7, reach=3, crease=58)
    off, n, ring = Vector((3, 8, 1)), 40, 16
    verts, faces, colors = [], [], []
    for i in range(n + 1):
        t = i / n * math.pi
        r = 5.0 + 0.9 * math.sin(t * 2.1 + 0.6)
        mid = Vector((-math.cos(t) * r * 1.12, 0, math.sin(t) * r * 1.28 - 1.02))
        out = Vector((-math.cos(t), 0, math.sin(t)))
        thick = 1.35 + 1.5 * abs(math.cos(t)) ** 2.4
        for j in range(ring):
            a = j / ring * math.tau
            p = mid + out * math.cos(a) * thick + Vector((0, 1, 0)) * math.sin(a) * thick * 1.15
            p += (p - mid) * (noise.noise(p * 0.42 + off) * 0.55 + noise.noise(Vector((0, 0, p.z * 1.9)) + off) * 0.16)
            verts.append(p)
            f = (p.z + 1.5 + noise.noise(p * 0.3) * 1.2) / 8 * (len(RED) - 1)
            f = max(0, min(len(RED) - 1.001, f))
            colors.append(shade(mix(rgb(RED[int(f)]), rgb(RED[int(f) + 1]), f - int(f)), 0.9 + 0.35 * noise.noise(p * 0.9 + off)))
            if i:
                k, b = i * ring + j, i * ring + (j + 1) % ring
                faces.append((k, b, b - ring, k - ring))
    m.mesh('rock@far', verts, faces, colors)
    return m


def cabin():
    """The CCC cabins have open doorways, deep window slits and exposed masonry."""
    m = Model('cabin', seed=6, reach=1.35)
    wall, rng = 0xc37950, m.random
    openings = [(1.74, 0, 1.06, 2.12), (4.72, 0.96, 0.68, 0.94),
                (6.70, 0, 1.04, 2.06), (8.53, 1.03, 0.72, 0.96),
                (11.52, 0, 1.08, 2.13), (13.73, 1.02, 0.7, 0.95)]
    sides(m, 'rubble:wall', -7.5, 7.5, -2.6, 2.6, -1.2, 2.9, wall,
          front=[hole(*o) for o in openings], reveal=0.44)
    # Deep shade inside each room, and a worn step under the timber lintel.
    m.box('rubble', (-7.45, -1.38, -1.15), (7.45, 2.42, 2.61), 0x37231a, skip='td')
    m.box('paving', (-7.45, -2.49, -1.11), (7.45, 2.45, 0), 0x956342, skip='d')
    for u, z, width, h in openings:
        x = u - 7.5
        a, b = x - width / 2 - 0.21, x + width / 2 + 0.21
        m.box('boards@near', (a, -2.76, z + h), (b, -2.1, z + h + 0.14), 0x744129)
        if z == 0:
            m.box('stone@near', (a, -3.27, -0.75), (b, -2.43, 0.02), 0xe7a078, bevel=0.04)
    # Roughly coursed local blocks. Clip each course to the surviving openings.
    for row in range(13):
        bottom = -0.34 + 0.25 * row
        spans = [(0.01, 14.99)]
        for u, z, width, h in openings:
            if z + h < bottom or z > bottom + 0.25:
                continue
            left, right = u - width / 2 - 0.02, u + width / 2 + 0.02
            spans = [(a, b) for lo, hi in spans for a, b in ((lo, min(hi, left)), (max(lo, right), hi)) if b - a > 0.12]
        for lo, hi in spans:
            left = lo
            while hi - left > 0.14:
                right = min(hi, left + rng.uniform(0.39, 0.86))
                if hi - right < 0.22:
                    right = hi
                top = bottom + rng.uniform(0.19, 0.25)
                depth = rng.uniform(0.045, 0.112)
                a, b = left - 7.5, right - 7.52
                front = [(a + 0.03, bottom), (b - 0.02, bottom), (b, bottom + 0.07),
                         (b - 0.04, top), (a + 0.03, top - 0.014), (a, top - 0.077)]
                verts = [(x, -2.6 - depth, z) for x, z in front] + [(x, -2.58, z) for x, z in front]
                faces = [list(range(6))] + [(i, i + 6, (i + 1) % 6 + 6, (i + 1) % 6) for i in range(6)]
                m.mesh('rubble@near', verts, faces, shade(rgb(0xd38c60), rng.uniform(0.67, 1.32)))
                left = right
    m.box('paving', (-7.3, -2.4, 2.55), (7.3, 2.4, 2.62), 0xc79a78, skip='d')
    for i in range(16):
        m.tube('boards@yard', [(-7 + i * 0.93, -3.0, 2.42), (-7 + i * 0.93, -2.5, 2.42)], 0.085, 0x7a5a42, sides=6)
    for x in (-5, 0, 5):
        chimney(m, x, 1.6, 2.6, 0.92, w=0.9, d=0.8, key='rubble:wall', color=wall)
    return m


def trail_marker():
    """A walking-trail pictogram on a weathered brown plaque on a shade pier."""
    m = Model('trailMarker', seed=47, ground=False, reach=0.38, ao=0.62)
    ivory, key = 0xfff1d2, 'metal@near'
    m.box(key, (-0.38, -0.048, -0.38), (0.38, 0, 0.38), 0x59311b)
    m.box(key, (-0.355, -0.054, -0.355), (0.355, -0.048, 0.355), ivory)
    m.box(key, (-0.332, -0.061, -0.332), (0.332, -0.054, 0.332), 0x633920)
    with m.at(0.03, -0.068, 0.23, tilt=math.pi / 2):
        m.lathe(key, [(0.057, 0), (0, 0)], ivory, sides=9)
    for x, z, a, b, w in [(-0.02, 0.14, -0.08, -0.05, 0.083), (-0.105, 0.15, -0.151, 0.015, 0.05),
                          (-0.08, -0.028, -0.20, -0.27, 0.048), (-0.08, -0.028, 0.04, -0.13, 0.054),
                          (0.04, -0.116, 0.07, -0.27, 0.05), (-0.02, 0.11, 0.1, 0.028, 0.045),
                          (0.086, 0.024, 0.181, 0.12, 0.04), (0.18, 0.17, 0.17, -0.27, 0.021)]:
        m.beam(key, (x, -0.068, z), (a, -0.068, b), w, 0.009, ivory, up=Vector((0, -1, 0)))
    return m


def shelter():
    """A picnic shade: a slatted roof on stone piers, with its table."""
    m = Model('shelter', seed=2)
    for x in (-2.7, 2.7):
        for y in (-1.8, 1.8):
            m.box('rubble', (x - 0.35, y - 0.35, -0.8), (x + 0.35, y + 0.35, 2.3), 0xd98a62, bevel=0.04)
    for y in (-1.8, 1.8):
        m.beam('boards', (-3.5, y, 2.42), (3.5, y, 2.42), 0.2, 0.24, 0x7a5238)
    for i in range(18):
        m.box('boards', (-3.5 + i * 0.4, -2.5, 2.55), (-3.27 + i * 0.4, 2.5, 2.64), 0x8a6044)
    m.box('boards', (-1.2, -0.42, 0.72), (1.2, 0.42, 0.79), 0x9a7050)
    for y in (-0.85, 0.85):
        m.box('boards', (-1.2, y - 0.15, 0.42), (1.2, y + 0.15, 0.48), 0x9a7050)
    for x in (-0.8, 0.8):
        m.box('metal', (x - 0.05, -0.9, -0.2), (x + 0.05, 0.9, 0.42), 0x4a3a30)
        m.box('metal', (x - 0.05, -0.05, 0.42), (x + 0.05, 0.05, 0.72), 0x4a3a30)
    return m


def day_pack():
    """A canvas hiking pack, its bedroll lashed above the front pocket."""
    m = Model('dayPack', seed=306, reach=0.46, ao=0.62, crease=46)
    key, tape, dark = 'cloth@near:pack', 'cloth@near', 0x383531
    m.box(key, (-0.183, -0.126, 0.008), (0.183, 0.114, 0.551), 0xf2eee6, bevel=0.058)
    m.box(key, (-0.134, -0.201, 0.052), (0.134, -0.086, 0.36), 0xe7dcd0, bevel=0.036)
    m.box(tape, (-0.13, -0.201, 0.266), (0.13, -0.19, 0.282), 0x49443b)
    m.box(tape, (-0.039, -0.204, 0.181), (0.039, -0.2, 0.223), 0xeedcb6)
    m.tube(tape, [(-0.066, 0.033, 0.542), (-0.046, 0.02, 0.602), (0.046, 0.02, 0.602), (0.066, 0.033, 0.542)],
           0.013, dark, sides=5)
    for s in (-1, 1):
        m.tube(tape, [(s * 0.147, 0.09, 0.087), (s * 0.124, 0.185, 0.242), (s * 0.086, 0.164, 0.449),
                      (s * 0.061, 0.083, 0.51)], [0.018, 0.025, 0.03, 0.027], dark, sides=5)
        m.box(tape, (s * 0.1 - 0.012, -0.203, 0.065), (s * 0.1 + 0.012, -0.197, 0.404), 0x574839)
        m.box('metal@near', (s * 0.1 - 0.019, -0.208, 0.305), (s * 0.1 + 0.019, -0.202, 0.36), dark)
    with m.at(0, -0.16, 0.469, roll=math.pi / 2):
        m.lathe(tape, [(0, -0.245), (0.076, -0.245), (0.084, -0.235), (0.084, 0.235), (0.076, 0.245), (0, 0.245)],
                [0x625e46, 0xbba068, 0xd4b685, 0xcbb27e, 0xab9259, 0x6a5942], sides=10)
        for pos in (-0.1, 0.1):
            m.lathe(tape, [(0.088, pos - 0.015), (0.088, pos + 0.015)], dark, sides=10)
    with m.at(0.191, 0, 0.057):
        m.lathe('metal@near', [(0.056, 0.074), (0.055, 0.252), (0.037, 0.274), (0.037, 0.312), (0, 0.312)],
                [0xa1b6b9, 0xd2d8d6, 0x8c9b9d, dark, dark], sides=8)
        m.lathe(key, [(0.05, 0), (0.066, 0.024), (0.068, 0.181)], 0xcdc6bd, sides=8)
    return m


def long_lens():
    """A field tripod with telescopic legs, ball head and long white lens."""
    m = Model('longLens', seed=307, reach=0.64, crease=44)
    key, black, steel = 'metal@near', 0x26282a, 0x8b8b85
    for i in range(3):
        angle = math.tau * i / 3 - math.pi / 2
        with m.at(turn=angle):
            m.tube(key, [(x, 0, z) for x, z in ((0.57, -0.17), (0.51, 0), (0.325, 0.51), (0.301, 0.56),
                                                (0.166, 0.92), (0.15, 0.974), (0.038, 1.271))],
                   [0.015, 0.012, 0.017, 0.018, 0.019, 0.02, 0.021],
                   [black, steel, steel, black, 0x3e4148, 0x252326, black], sides=6)
            m.tube(key, [(0.196, 0, 0.847), (0, 0, 0.953)], 0.009, steel, sides=4)
    m.lathe(key, [(0.019, 0.887), (0.022, 1.236), (0.062, 1.239), (0.063, 1.292),
                  (0.031, 1.309), (0.03, 1.402), (0.06, 1.413)], [steel, steel, black, black, 0xd78738, black, black], sides=9)
    m.box(key, (-0.084, -0.066, 1.413), (0.084, 0.047, 1.523), black, bevel=0.012)
    m.box(key, (-0.064, 0.047, 1.431), (0.027, 0.051, 1.494), 0x557178)
    m.box(key, (-0.028, -0.053, 1.513), (0.026, 0.06, 1.546), 0x252529, bevel=0.005)
    with m.at(0, -0.032, 1.483, tilt=math.pi / 2):
        cream = 0xe9e9d8
        m.lathe(key, [(0.044, 0.01), (0.056, 0.056), (0.056, 0.082), (0.054, 0.085), (0.054, 0.161),
                      (0.062, 0.172), (0.062, 0.206), (0.073, 0.247), (0.076, 0.286), (0.066, 0.286),
                      (0.063, 0.258), (0, 0.256)],
                [black, cream, cream, black, black, cream, cream, cream, 0xa53b2b, black, 0x213035, 0x457588], sides=10)
    m.tube(key, [(0, 0, 1.385), (0.164, 0.207, 1.249), (0.228, 0.292, 1.192)], [0.008, 0.012, 0.017], black, sides=6)
    return m


def ice_chest():
    """A hard insulated chest with a two-piece lid and folding handles."""
    m = Model('iceChest', seed=308, reach=0.55, ao=0.68)
    key, cream = 'metal@near', 0xeaeae0
    m.box(key + ':body', (-0.354, -0.204, 0.006), (0.354, 0.204, 0.351), 0xf8f8f6, bevel=0.036)
    m.box(key, (-0.36, -0.215, 0.335), (0.36, 0.215, 0.402), cream, bevel=0.019)
    m.box(key, (-0.339, -0.19, 0.394), (0.339, 0.19, 0.413), 0xf8f7ed, bevel=0.008)
    for s in (-1, 1):
        m.box(key, (s * 0.223 - 0.028, -0.217, 0.268), (s * 0.223 + 0.028, -0.203, 0.376), 0x343737)
        m.tube(key, [(x * s, y, z) for x, y, z in ((0.346, -0.091, 0.287), (0.371, -0.091, 0.291),
                (0.382, -0.076, 0.195), (0.382, 0.076, 0.195), (0.371, 0.091, 0.291), (0.346, 0.091, 0.287))],
               [0.018, 0.012, 0.015, 0.015, 0.012, 0.018], cream, sides=5)
    return m


def sun_hat():
    """Creased straw crown, rolled brim, dark ribbon."""
    m = Model('sunHat', seed=309, reach=0.236)
    key = 'cloth@near'
    m.lathe(key, [(0.081, 0.016), (0.109, 0.006), (0.204, 0.013), (0.211, 0.025), (0.194, 0.023),
                  (0.108, 0.016), (0.1, 0.069), (0.09, 0.137), (0.074, 0.15), (0.036, 0.138), (0, 0.131)],
            [0x946930, 0xdaaf6b, 0xe8c584, 0xf5d894, 0xeacf93, 0x9b6b40, 0xe1b76e, 0xdcbc84, 0xf7d990, 0xebbf75, 0xc09456], sides=14)
    m.lathe(key, [(0.11, 0.026), (0.104, 0.06)], 0x67452b, sides=14)
    return m


def trail_panel():
    """Small shaded map board on heavy timber posts, with a folded steel cap."""
    m = Model('trailPanel', seed=310, reach=0.93, ao=0.61)
    frame, wood = 0x744526, 'boards@yard'
    for s in (-1, 1):
        with m.at(s * 1.183, 0, 0):
            m.box(wood, (-0.097, -0.122, -0.71), (0.097, 0.122, 2.369), frame, bevel=0.018)
            m.box('metal@near', (-0.102, -0.126, -0.51), (0.102, 0.126, 0.271), 0x49362c)
            m.beam('boards@near', (0, 0, 1.977), (0, -0.445, 2.306), 0.086, 0.087, 0x784a2b)
            for h in (0.206, 0.826, 1.63):
                m.tube('metal@near', [(0, -0.131, h), (0, -0.148, h)], 0.024, 0x857867, sides=6)
    m.box(wood, (-1.132, -0.088, 0.71), (1.132, 0.118, 2.154), 0x603a22)
    m.box('metal@near', (-1.052, -0.126, 0.786), (1.052, -0.076, 2.105), 0xe4ddbb)
    m.box(wood, (-1.376, -0.115, 2.128), (1.376, 0.121, 2.35), frame)
    m.box(wood, (-1.154, -0.153, 0.667), (1.154, 0.15, 0.779), 0x8f5b39)
    with m.at(0, 0, 2.358, tilt=0.127):
        m.box('metal@yard', (-1.427, -0.523, -0.018), (1.427, 0.393, 0.056), 0x50352a)
        for i in range(11):
            x = i * 0.267 - 1.335
            m.box('metal@near', (x, -0.514, 0.054), (x + 0.023, 0.387, 0.083), 0x775444)
    return m


def ledge():
    """A low shelf breaking into angular clasts on the flank of a wash."""
    m = Model('ledge', seed=97, reach=1.3, crease=38)
    rng = m.random
    for i in range(12):
        t = i / 12
        h = 1.78 - 1.48 * t
        with m.at(rng.uniform(-2.2, 2.2), (t - 0.5) * 2.6, 0, turn=rng.uniform(-0.4, 0.4)):
            verts, colors = [], []
            tone = rgb(rng.choice([0xc5764c, 0xbc603c, 0xdd9362, 0xc16847]))
            for k, z in enumerate((-1.7, h * 0.72, h)):
                for j in range(6):
                    a = j * math.tau / 6
                    radius = rng.uniform(0.76, 1) * (1.45 - t) * (0.71 if k == 2 else 1)
                    x, y = radius * 1.37 * math.cos(a), radius * 0.93 * math.sin(a)
                    verts.append((x, y, z + 0.19 * x + 0.15 * y + rng.uniform(-0.1, 0.1)))
                    colors.append(shade(tone, (0.48, 0.88, 1.12)[k]))
            faces = [(j + k, (j + 1) % 6 + k, (j + 1) % 6 + k + 6, j + k + 6) for k in (0, 6) for j in range(6)]
            m.mesh('rock', verts, faces + [list(range(12, 18))], colors)
    return m


def talus():
    """A small fan of broken sandstone at the foot of a fin."""
    m = Model('talus', seed=32, ao=0.76, reach=0.44, crease=39)
    rng = m.random
    for i in range(18):
        x, y = rng.uniform(-1.3, 1.3), rng.uniform(-0.74, 0.74)
        r, sides = 0.056 + 0.31 * rng.random() ** 2, rng.choice([5, 6, 7])
        height = rng.uniform(0.35, 0.85)
        with m.at(x, y, -0.02, turn=rng.uniform(-1, 1), tilt=rng.uniform(-0.35, 0.35)):
            tone = rgb(rng.choice([0xce7451, 0xdb855e, 0xe9a477, 0xb86a4e, 0xeeb38d]))
            verts, faces, colors = [], [], []
            for j in range(sides):
                a = math.tau * (j + rng.uniform(-0.18, 0.18)) / sides
                u, v = math.cos(a) * r, math.sin(a) * r * 0.72
                k = rng.uniform(0.49, 1.0)
                verts += [(u, v, -r * 0.33), (u * k, v * k, r * height * rng.uniform(0.62, 1.06))]
                colors += [shade(tone, 0.55), tone]
                n, b = 2 * j, 2 * ((j + 1) % sides)
                faces.append((n, b, b + 1, n + 1))
            faces.append(tuple(range(1, sides * 2, 2)))
            m.mesh('rock', verts, faces, colors, uvs=[(u, v) for u, v, _ in verts])
    return m


def creosote():
    """Open sprays of small olive leaves carried by dark, leaning stems."""
    m = Model('creosote', seed=4, reach=0.7, ao=0.71, crease=170)
    rng = m.random
    for i in range(14):
        a = i * 2.4
        d = Vector((math.cos(a), math.sin(a), 0))
        w = Vector((-d.y, d.x, 0))
        radius = rng.uniform(0.43, 1.14)
        tip = d * radius + UP * (1.51 - radius * 0.66 + rng.uniform(-0.14, 0.14))
        joint = d * radius * 0.54 + UP * 0.43
        m.tube('leaf', [d * 0.22 - UP * 0.15, joint, tip], [0.03, 0.019, 0.009], 0x705038, sides=4, caps=False)
        # Shorter sprays fork lower down the stems, leaving the centre open.
        if i % 2:
            spur = joint + 0.28 * w + 0.25 * UP + 0.25 * d
            m.tube('leaf', [joint, spur], [0.016, 0.008], 0x78563a, sides=3, caps=False)
            for k in range(7):
                start = joint.lerp(spur, 0.41 + 0.10 * k)
                leaf(m, start, d + UP * rng.uniform(0.2, 0.9) + w * rng.uniform(-0.4, 1.1),
                     rng.uniform(0.16, 0.24), 0.114, rng.choice([0x65713c, 0x737d46, 0x8c8a47]))
        for j in range(17):
            t = rng.uniform(0.19, 1.07)
            p = joint.lerp(tip, t) + w * rng.uniform(-0.19, 0.19)
            axis = d + UP * rng.uniform(0.3, 1.23) + w * rng.uniform(-1.2, 1.2)
            tone = rng.choice([0x596330, 0x7d803f, 0x545e2e, 0x777b44])
            leaf(m, p, axis, rng.uniform(0.12, 0.23), 0.124, tone)
            if t > 0.93 and rng.random() < 0.29:
                leaf(m, p + 0.1 * axis, axis + w, 0.095, 0.098, 0xf3c638)
    return m


def scrub():
    """A few low-poly sprays on a common root, for the far side of each wash."""
    m = Model('scrub', seed=11, ao=0.54, reach=0.7, crease=160)
    for i in range(6):
        a = i * 2.4
        d = Vector((math.cos(a), math.sin(a), 0))
        w = Vector((-d.y, d.x, 0))
        radius = m.random.uniform(0.3, 1.12)
        top = d * radius + UP * (1.22 - 0.4 * radius + m.random.uniform(-0.22, 0.14))
        joint = top * 0.63
        points = [d * 0.13 - UP * 0.19, joint - w * 0.41, joint + d * 0.29 + w * 0.045,
                  joint + w * 0.36, top - w * 0.08, top + w * 0.34 - UP * 0.14]
        m.mesh('leaf', points, [(0, 2, 1), (0, 3, 2), (1, 2, 4), (2, 3, 5), (1, 4, 3)],
               [0x534633, 0x7d7e59, 0x797646, 0x737542, 0xa5ad71, 0x9ca86b], uvs=[(0, 0)] * 6)
    return m


def yucca_spike():
    """A cream cluster of pendant bells emerging above a Mojave yucca's rosette."""
    m = Model('spike', seed=28, reach=0.5, ao=0.61, ground=False, crease=160)
    base = Vector((0.12, 0, 1.69))
    top = base + Vector((0.1, 0.06, 1.25))
    m.tube('leaf', [base, top], [0.034, 0.019], 0x9f9e54, sides=5)
    for i in range(19):
        t = i / 19
        axis = Vector((math.cos(i * 2.4), math.sin(i * 2.4), 0))
        p = base.lerp(top, 0.52 + 0.48 * t)
        end = p + axis * (0.21 - 0.17 * t) + UP * 0.045
        m.tube('leaf', [p, end], [0.018, 0.01], 0xc3b879, sides=3, caps=False)
        for j in range(3):
            q = end + Vector((-axis.y, axis.x, 0)) * (j - 1) * 0.046
            m.tube('leaf', [q, q + axis * 0.038 - UP * 0.112], [0.014, 0.038],
                   m.random.choice([0xffefcf, 0xfff9df, 0xeaddaa]), sides=5)
    return m


def brittlebush():
    """Silver foliage, with little yellow heads held above the crown."""
    m = shrub('brittlebush', 5, [(0, 0, 0, 0.57, 0.61), (0.36, 0.1, 0, 0.41, 0.51), (-0.22, -0.14, 0, 0.36, 0.45)],
              224, 0.18, [0x9b9e83, 0xb6b79c, 0x888f74], slim=0.62)
    for i in range(12):
        a = i * 2.4
        d = Vector((math.cos(a), math.sin(a), 0))
        tip = UP * m.random.uniform(0.63, 0.9) + d * m.random.uniform(0.14, 0.48)
        m.tube('leaf', [tip * 0.38, tip], [0.012, 0.006], 0x908455, sides=3, caps=False)
        for j in range(4):
            leaf(m, tip, (math.cos(j * 1.57), math.sin(j * 1.57), 0.58), 0.059, 0.059, 0xf5c73c)
    return m


def yucca():
    """Mojave yucca: a shaggy trunk or two under rosettes of stiff blades."""
    m = Model('yucca', seed=7, ao=0.7, reach=1.0, crease=180)
    rng = m.random
    for x, y, height, lean in ((0, 0, 1.7, 0.12), (0.4, 0.25, 0.85, -0.2), (-0.35, 0.2, 0.45, 0.3)):
        top = Vector((x + lean, y, height))
        m.tube('leaf', [(x, y, -0.2), (x + lean * 0.4, y, height * 0.5), top], [0.13, 0.15, 0.14], 0x7d6446, sides=7)
        for i in range(60):  # last years' blades hang down
            t = rng.random()
            a = rng.random() * math.tau
            leaf(m, (x + lean * t, y, height * t), (math.cos(a) * 0.5, math.sin(a) * 0.5, -1), 0.42, 0.05, shade(rgb(0xa58a62), rng.uniform(0.7, 1.1)))
        for i in range(95):
            a, up = rng.random() * math.tau, rng.uniform(-0.15, 1.6)
            leaf(m, top, (math.cos(a), math.sin(a), up), rng.uniform(0.62, 0.85), 0.055, shade(rgb(rng.choice([0x7d8a4a, 0x8c9654, 0x6d7c40])), rng.uniform(0.8, 1.15)))
    return m


def cactus():
    """A cluster of beavertail and barrel cactus."""
    m = Model('cactus', seed=12, ao=0.7, reach=0.6, crease=60)
    rng = m.random
    for x, y, r, h in ((0, 0, 0.24, 0.75), (0.45, 0.15, 0.2, 0.5)):
        with m.at(x, y, 0, tilt=0.12):
            verts, faces, tone = [], [], []
            for j in range(9):
                t = j / 8
                for i in range(26):
                    a, k = i / 26 * math.tau, 1 if i % 2 else 0.84
                    q = r * math.sqrt(max(0, 1 - max(0, (t - 0.35) / 0.65) ** 2.4)) * k
                    verts.append((math.cos(a) * q, math.sin(a) * q, t * h))
                    tone.append(rgb(0xc2664a) if i % 2 else rgb(0x5c6b3c))
                    if j:
                        n = (j - 1) * 26
                        faces.append((n + i, n + (i + 1) % 26, n + 26 + (i + 1) % 26, n + 26 + i))
            m.mesh('leaf', verts, faces, tone)
    for i in range(16):
        a = rng.random() * math.tau
        x, y, z = -0.5 + rng.uniform(-0.3, 0.3), rng.uniform(-0.3, 0.3), rng.uniform(0.05, 0.4)
        side, ring = Vector((math.cos(a), math.sin(a), 0)), []
        for k in range(8):
            b = k / 8 * math.tau
            ring.append(Vector((x, y, z)) + side * math.cos(b) * 0.1 + UP * math.sin(b) * 0.14)
        m.poly('leaf', ring, shade(rgb(rng.choice([0x8b9a72, 0x7a8a66])), rng.uniform(0.8, 1.1)))
        if z > 0.24 and i % 2:
            for j in range(6):
                leaf(m, ring[2], (math.cos(j * math.pi / 3), math.sin(j * math.pi / 3), 0.8), 0.11, 0.076,
                     0xf0669c if j % 2 else 0xc53066)
    return m


def basking_rock():
    """Sandstone slab split along two weak beds. The central cap is level."""
    m = Model('baskingRock', seed=32, ao=0.62, crease=46)
    n = 15
    corners = [(math.cos(a), math.sin(a), m.random.uniform(.8, 1.16))
               for a in (i * math.tau / n for i in range(n))]
    verts, faces, tone = [], [], []
    for j, (h, width, colour) in enumerate((
        (-.41, 1., 0x9d503a), (.12, 1.04, 0xcb7350), (.23, 1., 0xe58b58),
        (.265, .89, 0x984f3c), (.32, .94, 0xe69167), (.51, .84, 0xeb9a65),
        (.56, .76, 0xd7815e), (.59, .83, 0xe5986e), (.658, .7, 0xf9bd93), (.68, .55, 0xf3b381),
    )):
        for i, (dx, dy, r) in enumerate(corners):
            w = width * r * m.random.uniform(.95, 1.055)
            verts.append((.83 * dx * w - .07 * (1 - h), .62 * dy * w, h + (0 if j == 9 else dx*.056 - .045*dy)))
            tone.append(shade(rgb(colour), m.random.uniform(.76, 1.17)))
            if j:
                a, b = (j-1)*n+i, (j-1)*n+(i+1)%n
                faces.append((a, b, b+n, a+n))
    faces.append(tuple(range(len(verts)-n, len(verts))))
    m.mesh('rock', verts, faces, tone)
    return m


def chuckwalla():
    """A broad desert lizard with a low belly, raised chin and heavy tapering tail."""
    m = Model('chuckwalla', seed=8, ao=.62, reach=.09, crease=64)
    dark, ochre, rust = 0x3e3737, 0xc48146, 0xa96040
    # From the snout along +Y. The head and shoulders are charcoal,
    # with a broken ochre saddle above the light flank folds.
    rings = [
        (-.118, .068, .010, .007, dark), (-.102, .070, .024, .015, 0x53463f),
        (-.085, .064, .032, .022, 0x302d2e), (-.070, .060, .035, .023, dark),
        (-.059, .054, .029, .021, 0x28252b), (-.051, .049, .034, .024, dark),
        (-.038, .046, .044, .031, 0x474142), (-.019, .040, .050, .034, 0x785044),
        (.001, .037, .055, .036, rust), (.023, .034, .058, .034, ochre),
        (.047, .033, .054, .033, 0xe19549), (.069, .030, .047, .029, 0x864939),
        (.083, .029, .041, .026, 0x443738), (.099, .027, .032, .024, dark),
    ]
    n, verts, faces, tone = 14, [], [], []
    for j, (y, z, w, h, pigment) in enumerate(rings):
        for i in range(n):
            angle = i * math.tau / n
            flank = 1.06 if i in (0, 7) and 5 <= j <= 11 else 1.
            verts.append((w*math.cos(angle)*flank, y, z+h*math.sin(angle)))
            c = pigment if i <= 7 else 0xc8a882 if j >= 6 else 0x8c7664
            tone.append(shade(rgb(c), m.random.uniform(.66, 1.27)))
            if j:
                a, b = (j-1)*n+i, (j-1)*n+(i+1)%n
                faces.append((a, a+n, b+n, b))
    faces.extend((tuple(range(n)), tuple(reversed(range(len(verts)-n, len(verts))))))
    m.mesh('cloth', verts, faces, tone)
    m.tube('cloth', [(0,.089,.027), (0,.12,.026), (.003,.155,.023), (.017,.184,.020),
                     (.039,.217,.015), (.069,.246,.013), (.087,.273,.010), (.091,.302,.008), (.084,.329,.006)],
           [.026,.027,.023,.021,.015,.013,.010,.008,.0045],
           [dark,rust,ochre,0x985e43,0xc58249,0x85513a,0xc29969,0xb19061,0xaf794a], sides=10)
    for side in (-1, 1):
        # Brow, iris and pupil.
        with m.at(side*.024, -.097, .076, roll=side*1.14):
            m.lathe('cloth', [(.008, -.003), (.007, .001), (.005, .004), (.003, .005), (0, .0056)],
                    [0x65574c, 0x8a6c45, 0xd79641, 0x171314, 0x171314], sides=9)
        for hind in (False, True):
            root, elbow, ankle = ((.077,.050,.100) if hind else (-.040,-.017,-.052))
            x = .079 if hind else .068
            m.tube('cloth', [(side*.026, root, .038), (side*(x-.006), elbow, .033),
                             (side*x, elbow, .027), (side*(x+.002), ankle, .007), (side*(x+.010), ankle, .004)],
                   [.017,.015,.013,.008,.005], [dark, dark, 0x615142, dark, 0x775541], sides=7)
            for toe in range(-2,3):
                size = .021 - .003*abs(toe+1)
                m.tube('cloth', [(side*(x+.009), ankle, .004),
                                 (side*(x+.017), ankle+.005*toe, .003),
                                 (side*(x+.01+size), ankle+.009*toe-.003, .001)],
                       [.0027,.0019,.0008], 0x49352c, sides=4, caps=False)
    return m


def cholla():
    """Low, branching cholla with silver spine clusters on the newest joints."""
    m = Model('cholla', seed=84, ao=.71, reach=.45, crease=60)
    rng = m.random
    for i in range(6):
        a, h = i*2.39, rng.uniform(.26,.65)
        top = Vector((.24*math.cos(a), .24*math.sin(a), h))
        m.tube('leaf', [(0,0,-.17),top*.48,top], [.052,.039,.025], [0x806044,0x926c4e,0x72804b], sides=6)
        for k in range(4):
            q, base = a + k*1.78, top*(1.-.12*k)
            tip = base + Vector((.13*math.cos(q), .13*math.sin(q), rng.uniform(.118,.27)))
            m.tube('leaf', [base,base.lerp(tip,.46),tip], [.017,.038,.024], [0x737748,0x99a055,0xd1c578], sides=6)
            for j in range(7):
                t = q+j*2.4
                p = base.lerp(tip, .22+j*.124)
                leaf(m, p, (math.cos(t),math.sin(t),.27), .066,.022,0xded7a7)
            if k == 0:
                m.tube('leaf', [tip,tip+UP*.04,tip+UP*.06], [.018,.03,.008], 0xba5751, sides=6)
    return m


def hoodoo():
    """A block of harder stone balanced on its waist."""
    return boulder('hoodoo', 23, (2.0, 1.7), 6.4, RED, fissures=0.06, ledge=0.24, columns=26, rows=26, power=2.2)


MODELS = [
    day_pack, long_lens, ice_chest, sun_hat, trail_panel,
    fluted_wall, alcove, blade, fire_wave, ribbon, chalk_dome, silica, kaolin, slot_fin,
    lambda: boulder('cobble', 30, (1.6, 1.2), 1.2, RED[:4], fissures=0.08, columns=16, rows=9, foot=0.4), hoodoo, arch, cabin, shelter, trail_marker, ledge, creosote, scrub, brittlebush, yucca, yucca_spike, cactus, talus, cholla, basking_rock, chuckwalla,
]
