"""The valley of Cao Phạ: stilt houses of the Thái, plank houses of the H'Mông, bamboo and bananas."""
from mediterranean import sides
from wild import *

WOOD, DARK, PALM, TIN = 0xa8845c, 0x6b4f38, 0xa98d60, 0x8f9ba6


def ribbed(m, x0, x1, y0, y1, z0, z1, color, key='metal:tin', fold=0.034):
    """A slope of corrugated sheet that climbs from (y0, z0) to (y1, z1)."""
    n = max(8, int((x1 - x0) / 0.14))
    flat, faces, tones = [], [], []
    for i in range(n + 1):
        x, up = x0 + (x1 - x0) * i / n, fold * (i % 2)
        flat += [(x, y0, z0 + up), (x, y1, z1 + up)]
        tone = shade(as_color(color), 0.9 + 0.2 * m.random.random())
        tones += [tone, tone]
        if i:
            q = (2 * i - 2, 2 * i, 2 * i + 1, 2 * i - 1)
            faces.append(q if y1 > y0 else q[::-1])
    m.mesh(key, flat, faces, tones)


def stilt():
    """A Thái house: the rooms stand on posts, with a gallery and a stair in front."""
    m = Model('stilt', seed=4)
    m.cuts = [('z', [0.5, 1.6, 3]), ('x', [-4, 0, 4])]
    floor, top = 2.15, 4.48
    for x in (-5, -2.5, 0, 2.5, 5):
        for y in (-3.9, -2.4, 0.4, 3):
            m.box('paintedWood', (x - 0.13, y - 0.13, -.09), (x + 0.13, y + 0.13, floor if y > -3 else top), DARK, skip='t')
            m.box('stone', (x - 0.22, y - 0.22, -3.1), (x + 0.22, y + 0.22, 0.12), 0xa8a196)
    m.box('paintedWood', (-5.5, -4.1, floor), (5.5, 3.3, floor + 0.14), WOOD)
    sides(m, 'paintedWood:wall', -5.2, 5.2, -2.4, 3, floor + 0.1, top, WOOD, gable=2.7,
          front=[door(2.0, floor + 0.14, 1.0, 1.85, color=DARK), window(4.4, floor + 0.75, 1.1, 0.95, frame=DARK, panes=(3, 1)), door(6.6, floor + 0.14, 1.0, 1.85, color=DARK), window(8.8, floor + 0.75, 1.1, 0.95, frame=DARK, panes=(3, 1))],
          back=[window(3, floor + 0.75, 1.0, 0.9, frame=DARK, panes=(3, 1)), window(7.4, floor + 0.75, 1.0, 0.9, frame=DARK, panes=(3, 1))])
    # Leave headroom along the gallery, including above the top step.
    m.gable_roof('lime@far:palm', -5.2, 5.2, -4.1, 3.4, top, 2.57, PALM,
                 eave=.53, verge=.65, thick=.19, under=0x7a623f)
    m.tube('lime@far:palm', [(-5.95, -.35, 7.07), (5.95, -.35, 7.07)],
           .165, shade(rgb(PALM), .8), sides=8)
    for i in range(-8, 9):
        x = i * .693
        m.beam('paintedWood@yard', (x, -4.64, 3.90), (x, -2.37, 5.465), .091, .114, WOOD)
    # Wind-frayed courses of thatch, curled ends casting their own thin shadows.
    for s in (-1, 1):
        for j in range(5):
            points, tones, faces = [], [], []
            for i in range(56):
                x = (i - 27.5)*.212
                y = 4.261 - .738*j + .07*m.random.random()
                z = 7.086 - y*(2.57/3.75)
                points.extend([(x, -.35+s*y, z-m.random.uniform(.03, .14)),
                               (x, -.35+s*(y-.055), z+.058),
                               (x, -.35+s*(y-.73), z+.483)])
                tone = shade(rgb(PALM), m.random.uniform(.73, 1.14))
                tones += [shade(tone,.53), tone, shade(tone,.81)]
                if i:
                    k = i*3
                    faces += [(k-3,k-2,k+1,k), (k-2,k-1,k+2,k+1)]
            m.mesh('cloth@yard:palm', points, faces if s > 0 else [f[::-1] for f in faces], tones)
    for h in (0.4, 0.85):  # the railing of the gallery
        m.beam('paintedWood@yard', (-5.3, -4.0, floor + h), (1.6, -4.0, floor + h), 0.07, 0.07, DARK)
        m.beam('paintedWood@yard', (3.4, -4.0, floor + h), (5.3, -4.0, floor + h), 0.07, 0.07, DARK)
    for i in range(30):
        x = -5.2 + i * 0.36
        if not 1.5 < x < 3.4:
            m.box('paintedWood@near', (x - 0.025, -4.03, floor + 0.14), (x + 0.025, -3.97, floor + 0.85), DARK, skip='td')
    for i in range(9):
        m.box('paintedWood', (1.8, -6.1 + i * 0.24, 0.12 + i * 0.24), (3.2, -5.8 + i * 0.24, 0.18 + i * 0.24), WOOD)
    for x in (1.8, 3.2):
        m.beam('paintedWood', (x, -6.2, -0.1), (x, -4.0, floor + 0.1), 0.08, 0.2, DARK)
    # Stack the firewood above high water between two of the stilts.
    m.box('paintedWood@yard', (-5,-2.61,.28), (-2.5,.57,.36), WOOD)
    for j in range(4):
        for i in range(8-j):
            x, z = -4.637+i*.246+j*.121, .48+j*.21
            m.tube('paintedWood@near', [(x,-.15,z), (x,-2.56+m.random.uniform(-.1,.12),z)],
                   [.116,.107], [DARK, WOOD], sides=6)
    return m


def hmong():
    """An H'Mông house of upright planks, close to the ground, under a cement roof."""
    m = Model('hmong', seed=8)
    m.cuts = [('z', [0.4, 1.3]), ('x', [-3, 0, 3])]
    top, rise = 2.35, 1.75
    sides(m, 'paintedWood:wall', -5, 5, -2.8, 2.8, -0.9, top, WOOD, gable=rise,
          front=[door(5, 0.05, 1.5, 1.95, color=DARK, planks=4), door(1.9, 0.05, 0.9, 1.85, color=DARK), window(8.2, 0.85, 0.9, 0.8, frame=DARK, panes=(3, 1))], back=[window(5, 0.9, 0.8, 0.7, frame=DARK, panes=(3, 1))])
    m.box('rubble', (-5.4, -3.6, -1.2), (5.4, 3.2, 0.05), 0xb5a68f, skip='d')
    slope = rise / 2.8
    ribbed(m, -5.6, 5.6, -3.8, 0, top + 0.1 - slope, top + 0.1 + rise, TIN, 'slate:roof')
    ribbed(m, -5.6, 5.6, 3.6, 0, top + 0.1 - slope * 0.8, top + 0.1 + rise, TIN, 'slate:roof')
    for x in (-4.8, -1.6, 1.6, 4.8):
        m.box('paintedWood', (x - 0.08, -3.45, 0), (x + 0.08, -3.29, top - 0.35), DARK)
    return m


def shop():
    """A roadside stall with fruit, drinks and an awning of blue sheet."""
    m = Model('shop', seed=5)
    m.cuts = [('z', [0.4, 1.3])]
    sides(m, 'lime:wall', -3.2, 3.2, -1.6, 2.6, -0.8, 2.8, 0xe8d9a8, front=[hole(3.2, 0.05, 4.6, 2.3, reveal=0.15, jamb='lime')], back=[window(3.2, 1.2, 0.9, 0.8)])
    m.box('lime', (-3.1, 1.9, 0), (3.1, 2.4, 2.7), 0x6d6048, skip='bd')
    m.box('paving', (-3.2, -4.0, -0.8), (3.2, 2.4, 0.04), 0xb9b1a2, skip='d')
    ribbed(m, -3.6, 3.6, -1.7, 2.9, 3.35, 2.75, 0xb9c6c5)
    ribbed(m, -3.5, 3.5, -4.0, -1.6, 2.25, 2.85, 0xc3cfcc)
    m.box('metal', (-3.46,-3.96,2.18), (3.46,-3.83,2.264), 0x494945)
    m.box('lime:wall', (-3.12,-1.69,2.74), (3.12,-1.58,3.31), 0x9f907c)
    for x in (-3.15, 3.15):
        m.tube('metal', [(x, -3.85, 0), (x, -3.85, 2.25)], 0.035, 0x9aa0a2, sides=6)
    return m


def shelves():
    m = Model('shelves', seed=104, reach=.85)
    for row in range(3):  # crates on a stepped shelf
        m.box('paintedWood@yard', (-2.1, .67 + row*.42, 0), (2.19, 1.12 + row*.42, .5 + row*.42), DARK)
        for i in range(7):
            x, y, z = -2.0 + i * 0.6, 0.7 + row * 0.42, 0.5 + row * 0.42
            m.box('paintedWood@yard', (x, y, z), (x + 0.52, y + 0.38, z + 0.14), WOOD, skip='d')
            tone = m.random.choice([0xe08a1e, 0xd8b52c, 0xb63a2c, 0x7f9c34, 0xd9622a])
            for k in range(6):
                with m.at(x + 0.1 + (k % 3) * 0.16, y + 0.12 + (k // 3) * 0.16, z + 0.15):
                    m.lathe('metal@near', [(0, -0.05), (0.075, 0.02), (0, 0.09)], tone, sides=6)
    return m


def wheel():
    """A bamboo wheel that lifts water from the stream to the fields."""
    m = Model('wheel', seed=3, ground=False)
    r, n, tone = 2.9, 20, 0xb59a63
    hub = 2.4
    for y in (-0.32, 0.32):
        rim = [(math.cos(i / 40 * math.tau) * r, y, hub + math.sin(i / 40 * math.tau) * r) for i in range(41)]
        m.tube('paintedWood', rim, 0.045, tone, sides=5, caps=False)
        inner = [(math.cos(i / 30 * math.tau) * r * 0.62, y, hub + math.sin(i / 30 * math.tau) * r * 0.62) for i in range(31)]
        m.tube('paintedWood', inner, 0.035, tone, sides=5, caps=False)
    for i in range(n):
        a = i / n * math.tau
        c, s = math.cos(a), math.sin(a)
        for y in (-0.32, 0.32):
            m.beam('paintedWood', (c * 0.15, y * 0.4, hub + s * 0.15), (c * r, y, hub + s * r), 0.05, 0.05, shade(rgb(tone), m.random.uniform(0.75, 1.1)))
        m.mesh('paintedWood', [(c * r * 0.86, -0.45, hub + s * r * 0.86), (c * r * 0.86, 0.45, hub + s * r * 0.86), (c * r * 1.04, 0.45, hub + s * r * 1.04), (c * r * 1.04, -0.45, hub + s * r * 1.04)], [(0, 1, 2, 3)], shade(rgb(tone), 0.85))
        with m.frame(Matrix.Translation((c * r, 0.5, hub + s * r)) @ Matrix.Rotation(-a - 0.5, 4, 'Y')):
            m.tube('paintedWood@yard', [(0, 0, -0.24), (0, 0.1, 0.24)], 0.06, 0x9c8a4c, sides=6)
    m.tube('paintedWood', [(0, -0.9, hub), (0, 0.9, hub)], 0.09, DARK, sides=8)
    return m


def irrigation():
    """Tripods and a split bamboo trough carrying water back to the bank."""
    m = Model('trough', seed=41, ground=False)
    for y in (-0.8, 0.8):
        for x in (-1.1, 1.1):
            m.beam('paintedWood', (x, y, -2.6), (0, y, 2.55), 0.12, 0.12, DARK)
        m.beam('paintedWood', (-0.82, y, 1.06), (0.82, y, 1.06), 0.095, 0.10, WOOD)
    # Cups discharge on the bank side of the wheel. The flume falls
    # towards the rice, supported on crossed poles over the edge of the bed.
    for y in (1, 3.8, 6.7):
        z = 4.12 - 0.083 * y
        for sign in (-1, 1):
            m.tube('paintedWood', [(-0.88 - sign * 0.62, y, -1.32), (-0.88 + sign * 0.2, y, z + 0.22)], 0.052, DARK, 6)
        m.tube('paintedWood', [(-1.3, y, z), (-0.46, y, z)], 0.06, WOOD, 6)
    for i in (-1, 0, 1):
        m.tube('paintedWood', [(-0.88 + i * 0.093, 0.63, 4.14 + abs(i) * 0.056),
                               (-0.88 + i * 0.093, 7.24, 3.56 + abs(i) * 0.056)], 0.06, 0xb38b50, 7)
    return m


def gantry():
    """One portal of the Cao Phạ crossing, seen down the road."""
    m = Model('tower', seed=853, ground=False, reach=1.6)
    iron, rust, edge, galvanised = 0x7d3527, 0xaa4931, 0xc36a49, 0x89857a
    for s in (-1, 1):
        x = s * 3.38
        m.box('lime', (x - 0.31, -0.5, -2.4), (x + 0.31, 0.5, 1.04), 0xc5c1ac)
        m.box('lime', (x - 0.315, -0.507, 0.68), (x + 0.315, 0.507, 0.93), 0xb9442f)
        m.box('metal', (x - 0.27, -0.44, 1.04), (x + 0.27, 0.44, 1.16), galvanised)
        for t in (-1, 1):
            # Two channels laced across the short face of each post.
            m.box('metal', (x - 0.145, t * 0.252 - 0.072, 1.12), (x + 0.145, t * 0.252 + 0.072, 6.97), rust)
            m.box('metal', (x - 0.19, t * 0.33 - 0.024, 1.12), (x + 0.19, t * 0.33 + 0.024, 6.97), edge)
            for i in range(7):
                m.beam('metal@yard', (x + 0.12 * t, -0.256 * (-1) ** i, 1.16 + i * 0.81),
                       (x + 0.12 * t, 0.256 * (-1) ** i, 1.97 + i * 0.81), 0.068, 0.078, iron)
            for z in [1.32, 3.6, 5.94, 6.75]:
                m.box('metal@yard', (x - 0.197, t * 0.36 - 0.016, z - 0.123),
                      (x + 0.197, t * 0.36 + 0.016, z + 0.123), iron)
                for u in (-0.106, 0.106):
                    m.tube('metal@near', [(x + u, t * 0.37, z), (x + u, t * 0.40, z)], 0.032, galvanised, 6)
            m.beam('metal', (x, t * 0.25, 4.89), (s * 2.32, t * 0.25, 6.01), 0.136, 0.15, rust)
        # Cable saddle and axle housing at the head of the post.
        m.box('metal', (x - 0.225, -0.41, 6.9), (x + 0.225, 0.41, 7.07), iron)
        m.tube('metal', [(x - 0.173, 0, 7.05), (x + 0.173, 0, 7.05)], 0.198, galvanised, 12)
    for z in (5.95, 6.80):
        m.box('metal', (-3.38, -0.29, z - 0.07), (3.38, 0.29, z + 0.07), rust)
    for i in range(6):
        x = -3.36 + 1.12 * i
        for sign in (-1, 1):
            m.beam('metal', (x, 0.04 * sign, 6.375 + 0.42 * sign),
                   (x + 1.12, 0.04 * sign, 6.375 - 0.42 * sign), 0.076, 0.088, rust)
    return m


def hut():
    """A thatched watch hut among the terraces."""
    m = Model('hut', seed=2)
    for x in (-1.3, 1.3):
        for y in (-1.0, 1.0):
            m.tube('paintedWood', [(x, y, -1.0), (x, y, 2.1)], 0.06, DARK, sides=6)
    m.box('paintedWood', (-1.5, -1.2, 0.7), (1.5, 1.2, 0.8), WOOD)
    m.gable_roof('lime:palm', -1.4, 1.4, -1.1, 1.1, 2.05, 1.0, PALM, eave=0.4, verge=0.35, thick=0.16, under=0x7a623f)
    m.box('paintedWood', (-1.4, 0.98, 0.8), (1.4, 1.04, 1.35), WOOD)
    return m


def parapet():
    """One side of the concrete bridge: kerb, posts and rails, in red and white."""
    m = Model('parapet', seed=6, ground=False)
    m.box('lime', (-7, -0.35, -3.4), (7, 0.3, 0.16), 0xb9b4a8, skip='d')
    for i in range(8):
        x = -6.8 + i * 1.94
        m.box('lime', (x - 0.12, -0.12, 0.16), (x + 0.12, 0.12, 1.05), 0xe9e6dc, skip='d')
        m.box('lime', (x - 0.125, -0.125, 0.75), (x + 0.125, 0.125, 0.95), 0xb23a30, skip='td')
    for z in (0.5, 0.88):
        m.tube('metal', [(-6.8, 0, z), (6.8, 0, z)], 0.045, 0xd9d6cc, sides=6)
    m.box('metal@near', (-3, -0.37, -2.3), (3, -0.34, -0.7), 0x1a1712, skip='b')
    return m


def post():
    """A white guard post with a red head."""
    m = Model('post', seed=7)
    m.box('lime', (-0.09, -0.09, -0.4), (0.09, 0.09, 0.62), 0xeeebe2, skip='d')
    m.box('lime', (-0.092, -0.092, 0.62), (0.092, 0.092, 0.82), 0xb8322a, skip='d')
    return m


def bamboo(name, seed, culms, height):
    m = Model(name, seed=seed, ao=0.6, reach=1.4, crease=180)
    rng = m.random
    for n in range(culms):
        a, r = rng.random() * math.tau, 0.75 * math.sqrt(rng.random())
        base, out = Vector((math.cos(a) * r, math.sin(a) * r, -0.3)), Vector((math.cos(a), math.sin(a), 0))
        tall, arc = height * rng.uniform(0.7, 1.1), rng.uniform(0.1, 0.42)
        at = lambda t: base + UP * tall * (t - 0.16 * t ** 4 * arc / 0.3) + out * tall * arc * t ** 2.6
        tone = shade(rgb(rng.choice([0x7f9a3c, 0x94a248, 0x6c8a36])), rng.uniform(0.8, 1.05))
        m.tube('leaf', [at(k / 7) for k in range(8)], [0.055 * (1 - 0.8 * k / 7) for k in range(8)], tone, sides=4, caps=False)
        for i in range(30):
            t = 0.28 + 0.72 * (i + rng.random()) / 30
            p = at(t)
            b = rng.random() * math.tau
            q = p + Vector((math.cos(b), math.sin(b), 0.25)) * rng.uniform(0.2, 0.85)
            for k in range(3):
                c = b + rng.uniform(-0.9, 0.9)
                leaf(m, q, (math.cos(c), math.sin(c), rng.uniform(-0.75, 0.15)), rng.uniform(0.5, 0.8), 0.15, shade(rgb(rng.choice([0x7a9c3a, 0x8fae48, 0x668a32, 0xa3b450])), rng.uniform(0.75, 1.1)))
    return m


def banana():
    """Overlapping sheaths, steep new leaves and older blades torn beside their midribs."""
    m = Model('banana', seed=11, ao=.55, reach=1.35, crease=45)
    rng = m.random
    for index, (x, y, tall) in enumerate(((0, 0, 2.71), (.88, .43, 1.13), (-.64, .72, 1.84))):
        top = Vector((x + .12, y, tall))
        m.tube('leaf', [(x,y,-.55), (x,y,tall*.24), (x+.06,y,tall*.76), top],
               [.139,.145,.09,.054], [0x67512d,0x948145,0x779643,0x96a352], 7)
        for i in range(10 if not index else 6):
            a = i * 2.4 + index + rng.uniform(-.24,.24)
            out, side = Vector((math.cos(a),math.sin(a),0)), Vector((-math.sin(a),math.cos(a),0))
            age = i/(9 if not index else 5)
            length = rng.uniform(1.63,2.1) * (tall/2.4)**.65
            spread = .19 + .81*math.sin(1.86*age)
            width = (.17+.09*age)*length/1.82
            tone = rng.choice([0x618138,0x7d9940,0x537834,0x688d36]) if age < .96 else 0x918046
            base = top - UP * (.09+age*.42)
            def rib(t):
                return (base + out*length*spread*t*(1-.18*t)
                        + UP*length*((1.24-.57*age)*t - (age*1.04+.069)*t*t))
            m.tube('leaf', [base,rib(.23),rib(.63)], [.024,.017,.007], 0x99a453, 4)
            for s in (-1,1):
                verts, faces, tones = [], [], []
                for j in range(10):
                    t = .19+j*.089
                    w = width * math.sin(math.pi*(t-.167)/.839)**.48
                    # A split runs in from the margin without severing the midrib.
                    tear = j not in (0,9) and rng.random() < age*.39
                    for k in range(2 if tear else 1):
                        edge = rib(t) + side*s*w*rng.uniform(.91,1.04) - UP*w*(.37+.27*age)
                        if tear:
                            edge += out * (.053*(2*k-1)) - UP * (.15*k)
                        if j and not k:
                            n = len(verts)
                            faces.append((n-2,n-1,n+1,n))
                        verts.extend((rib(t),edge))
                        tones += [shade(rgb(tone),1.11), shade(rgb(tone),rng.uniform(.68,1.06))]
                m.mesh('leaf', verts, faces if s > 0 else [f[::-1] for f in faces], tones)
    return m


def sheaf():
    """Cut rice, stood up to dry."""
    m = Model('sheaf', seed=9, ao=0.6, reach=0.6, crease=180)
    rng = m.random
    for i in range(120):
        a, r = rng.random() * math.tau, rng.uniform(0.0, 0.3)
        leaf(m, (math.cos(a) * 0.36 * r / 0.3, math.sin(a) * 0.36 * r / 0.3, 0), (math.cos(a) * -0.25 + rng.gauss(0, 0.12), math.sin(a) * -0.25 + rng.gauss(0, 0.12), 1), rng.uniform(0.8, 1.1), 0.09, shade(rgb(rng.choice([0xd8b45a, 0xc9a048, 0xe2c472])), rng.uniform(0.8, 1.1)))
    return m


def market():
    """Apple baskets, woven scarves and a scalloped skirt on the shop awning."""
    m = Model('market', seed=765, reach=0.85)
    tint = [0x29697b, 0xab2731, 0x254575, 0xd69539, 0x2d5948]
    cream = 0xffe6b2
    for i in range(24):
        x = -3.48 + i * .29
        surface = 'cloth@yard' + (':trim' if i % 2 else '')
        m.poly(surface, [(x, -4.01, 2.26), (x, -4.01, 2.10), (x + .05, -4.01, 2.06), (x + .24, -4.01, 2.06),
                         (x + .29, -4.01, 2.10), (x + .29, -4.01, 2.26)], 0xffddd8 if i % 2 else cream)
    # Indigo cloth on rods under both gables. Fold the fabric so that
    # alternate side panels catch the light as the driver goes past.
    for sign in (-1, 1):
        m.tube('paintedWood@yard', [(sign * 3.36, -1.35, 2.34), (sign * 3.36, 1.92, 2.34)], .039, DARK, 6)
        for y in (-1.12, 1.74):
            m.beam('paintedWood@yard', (sign * 3.06, y, 2.15), (sign * 3.38, y, 2.34), .06, .05, WOOD)
        for i in range(5):
            y0, bottom = i * .62 - 1.23, m.random.uniform(.52, 1)
            y1 = y0 + .57
            def thread(across, up):
                fold = math.sin(4 * math.pi * across + .55 * up)
                return (sign * (3.4 + .045 * fold + .012 * up), y0 + (y1 - y0) * across, up)
            heights = [bottom, bottom + .07, bottom + .125, bottom + .28, bottom + .325, 2.16, 2.26, 2.38]
            dyes = [tint[(i + 2) % 5], cream, tint[(i + 1) % 5], cream, tint[i], tint[(i + 2) % 5], tint[i]]
            for a, b, dye in zip(heights, heights[1:], dyes):
                verts = [thread(j / 7, h) for j in range(8) for h in (a, b)]
                m.mesh('cloth@yard:fabric', verts, [(j, j + 2, j + 3, j + 1) for j in range(0, 14, 2)], dye)
            for j in range(4):
                t = (j + .5) / 4
                m.poly('cloth@near', [(sign * 3.48, y0 + t * .57 + u, bottom + .203 + h)
                                       for u, h in ((-.06, 0), (0, -.063), (.06, 0), (0, .063))], cream)
    # Steps visible where the road has been graded below the kiosk.
    for i in range(2):
        m.box('lime@yard', (-1.18, -4.47 + i * .23, -1.1), (1.18, -3.94, -.24 + .15 * i), 0xafa38c, skip='d')
    return m


def fruit():
    m = Model('fruit', seed=765, reach=.55)
    # Woven baskets stand on the existing concrete platform.
    for x, y, fruit in ((2.73, -3.34, 0xba6230), (2.12, -3.54, 0xb7b549), (2.53, -2.72, 0xda9830)):
        with m.at(x, y, .047):
            m.lathe('cloth@yard', [(.19, .0), (.3, .39), (.315, .405), (.316, .43), (.29, .45), (0, .414)],
                    [0x9a7049, 0xc49961, 0x654e37, 0x634936, 0xd4a164, fruit], 10)
            for j in range(11):
                a, r = j * 2.39996, .07 * math.sqrt(j)
                with m.at(r * math.cos(a), r * math.sin(a), .47 - r * .19):
                    m.lathe('cloth@near', [(0, -.04), (.063, .004), (.04, .046), (0, .052)],
                            shade(rgb(fruit), m.random.uniform(.7, 1.25)), 5)
    return m


def bike():
    """Small step-through motorbike with a basket rack on the back."""
    m = Model('bike', seed=701, reach=.42)
    metal = 'metal@near'
    steel, tyre, black, enamel = 0xb5b7b2, 0x252326, 0x383b3c, 'metal@near:bike'
    for x in (-.6, .6):
        with m.at(x, 0, .293, tilt=math.pi / 2):
            m.lathe(metal, [(.244, -.033), (.291, -.026), (.296, .026), (.244, .033), (.244, -.033)], tyre, 18)
            m.lathe(metal, [(.228, -.024), (.247, -.023), (.247, .023), (.228, .024), (.228, -.024)], steel, 16)
            m.lathe(metal, [(0, -.055), (.063, -.055), (.065, .054), (0, .055)], steel, 9)
            for i in range(10):
                a = math.tau * i / 10
                m.tube(metal, [(0, 0, (-1)**i * .034), (.24 * math.cos(a), .24 * math.sin(a), 0)], .005, steel, 4)
    for s in (-1, 1):
        m.tube(metal, [(.6, s * .065, .29), (.46, s * .065, .77), (.36, s * .04, 1.01)], [.031, .052, .021], steel, 6)
        m.tube(metal, [(-.6, s * .08, .3), (-.37, s * .08, .63)], .028, steel, 7)
        m.tube(metal, [(.37, 0, 1), (.31, s * .22, 1.01), (.26, s * .33, .99)], .022, black, 6)
        m.tube(metal, [(.31, s * .22, 1), (.34, s * .28, 1.19)], .009, black, 5)
        m.tube(metal, [(.33, s * .28, 1.19), (.36, s * .28, 1.19)], .054, black, 7)
    m.tube(metal, [(-.68, -.17, .277), (-.17, -.17, .235), (.042, -.12, .3)], [.056, .064, .026], steel, 7)
    m.tube(metal, [(.08, -.04, .28), (.00, -.21, 0)], .017, black, 5)
    m.tube(metal, [(-.67, 0, .305), (-.11, 0, .268), (.34, 0, .433)], [.04, .115, .052], black, 7)
    m.tube(metal, [(-.09, -.12, .34), (-.09, .12, .34)], .12, 0x565a5c, 8)
    m.tube(enamel, [(-.81, 0, .66), (-.28, 0, .585), (-.028, 0, .456), (.29, 0, .37), (.43, 0, .78)],
           [.087, .154, .105, .06, .103], 0xfbe9de, 8)
    m.tube('cloth@near', [(-.73, 0, .764), (-.47, 0, .778), (-.07, 0, .676)], [.078, .116, .092], tyre, 8)
    m.tube(enamel, [(.31, 0, .997), (.45, 0, 1)], [.079, .091], 0xf6e6db, 8)
    m.tube(metal, [(.45, 0, 1), (.471, 0, 1)], .069, 0xfff0c4, 9)
    m.tube(metal, [(-.86, 0, .658), (-.814, 0, .658)], .052, 0xba2014, 7)
    m.box(metal, (-.91, -.16, .79), (-.67, .16, .82), black)
    return m


def farmstead():
    """A simpler Thái longhouse for the second row behind the roadside stalls."""
    m = Model('farmstead', seed=88, reach=1.6)
    wood = 'paintedWood'
    for x in (-4.2, 0, 4.2):
        for y in (-2.85, 2.85):
            m.box(wood, (x - .14, y - .14, -3.1), (x + .14, y + .14, 2.27), DARK, skip='td')
    m.box(wood, (-4.6, -3.2, 1.95), (4.6, 3.2, 2.14), 0x6e5136)
    m.box(wood, (-4.3, -2.23, 2.1), (4.3, 2.95, 4.3), WOOD)
    for x in (-4.3, 4.3):
        m.poly(wood, [(x, -3.13, 4.12), (x, 3.1, 4.12), (x, 0, 6.62)], 0x906646)
    m.gable_roof('metal:roof', -4.55, 4.55, -3.2, 3.2, 4.27, 2.5, 0xd3c5a5, eave=.62, verge=.6, thick=.19, clip=1.12)
    for x in (-3.2, 0, 3.2):
        m.box(wood, (x - .6, -2.26, 2.83 if x else 2.13), (x + .6, -2.2, 3.94), 0x332d25, skip='td')
        m.box(wood, (x - .08, -3.08, 2.1), (x + .08, -2.92, 4.35), DARK, skip='td')
    m.beam(wood, (-4.5, -3.1, 2.9), (4.5, -3.1, 2.9), .1, .1, 0xc5975f)
    m.beam(wood, (2.2, -5.15, -.41), (2.2, -3.1, 2.06), 1.07, .16, WOOD)
    return m


def rack():
    """Ripe ears hanging over bamboo rails set on two trestles."""
    m = Model('rack', seed=983, reach=1.3)
    for x in (-2.25, 2.25):
        for s in (-1, 1):
            m.tube('paintedWood@yard', [(x, s * .59, -1.15), (x, -s * .12, 1.89)], .058, DARK, 6)
    m.tube('paintedWood@yard', [(-2.56, 0, 1.63), (2.56, 0, 1.63)], .058, WOOD, 6)
    for i in range(15):
        x = (i - 7) * .28
        for sign in (-1, 1):
            colour = shade(rgb(0xd2a743), m.random.uniform(.77, 1.21))
            m.tube('cloth@yard', [(x, 0, 1.76), (x, sign * .15, 1.53), (x + .061, sign * .28, m.random.uniform(.59, .87))],
                   [.13, .107, .184], colour, 5)
    return m


def wing():
    """Inflated ram-air wing over a seated pilot. Forward is +Y."""
    m = Model('wing', seed=421, ground=False, ao=.31, reach=.46)
    key, line = 'cloth', 0x57534f
    profile = [(1.47, 0), (1.36, .27), (.63, .37), (-.75, .2), (-1.36, 0), (0, -.085), (1.32, -.1)]
    def wing_point(s, fore, up):
        chord = 1 - .55 * s ** 4
        return (5.63 * math.sin(1.16 * s), fore * chord - .66 * s * s,
                7.07 + 4.65 * (math.cos(1.16 * s) - 1) + up * chord)
    for i in range(-14, 14):
        s = (i + .5) / 14
        for j in range(len(profile)):
            tone = 'cloth:wing'
            if abs(s) > .81 or j == 2 and .55 < abs(s) < .81:
                tone = key
            points = [wing_point(a / 14, *profile[b % len(profile)]) for a, b in
                      ((i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j))]
            tint = 0xffecd4 if abs(s) < .95 else 0x222f3e
            m.poly(tone, points, shade(rgb(tint), (.91 if i % 2 else 1) * (.93 if j < 5 else .82)))
    for s in (-1, 1):
        for root in (.23, .79):
            point = (s * .56, .11, 1.94)
            m.tube(key, [(s * .2, .15, .41), point], .015, line, 4)
            for x in (root, root + .16):
                m.tube(key, [point, wing_point(s * x, .42, -.055)], .012, line, 4)
        m.tube(key, [(s * .08, .02, -.14), (s * .12, .48, -.21), (s * .15, .77, -.51)], [.13, .12, .075], 0x252535, 6)
        m.tube(key, [(s * .09, 0, .28), (s * .32, .16, .21), (s * .3, .15, .51)], .069, 0x24212c, 6)
    m.lathe(key, [(.12, -.46), (.32, -.19), (.27, .23), (.17, .41)], 0x242535, 8)
    m.lathe(key, [(.12, .39), (.15, .52), (.13, .63), (0, .69)], 0xf0dfb9, 7)
    return m


def carry_basket():
    """A tapered woven back basket with twin shoulder straps and a bound rim."""
    m = Model('basket', reach=.44)
    for i in range(12):
        h = i*.047
        radius = .132+.101*(h/.56)**.72
        m.lathe('cloth@near', [(radius,h),(radius+.005,h+.015),(radius+.008,h+.04),
                               (radius+.006,h+.049)], [0x835530,0xb4844b,0xcaa067,0xab7747],10)
    m.lathe('cloth@near', [(.236,.548),(.25,.562),(.243,.59),(.217,.59),(.158,.191),(0,.187)],
            [0x754f30,0x684425,0x895326,0xbc8b49,0x80552d,0x553621], 12)
    for i in range(9):
        with m.at(turn=i*math.tau/9):
            m.tube('cloth@near', [(.132,0,.002),(.191,0,.211),(.245,0,.553)],.009,0x664a2a,4)
    for x in (-.092,.092):
        m.tube('cloth@near', [(x,-.19,.51),(x,-.301,.452),(x,-.332,.251),(x,-.12,.071)],
               .019,0x593b2a,5)
    return m


def indigo():
    """A length of patterned cloth hung over the porch rail, showing on both sides."""
    m = Model('indigo', reach=.15, ground=False)
    for s, length in [(-1,.846),(1,.473)]:
        def point(t,h):
            x = (t-.5)*.81
            wave = math.sin(17*t + .42*h)
            return (x + .027*h, s*(.064 + h*.044 + wave*.035 + h*h*wave*.042), -h*length+.018*h*wave)
        for h0,h1,tint in [(0,.04,0xb34b3c),(.04,.44,0x354266),(.44,.49,0xf2bd68),(.49,.53,0x9c2d35),
                           (.53,.73,0x213257),(.73,.766,0xebdcbe),(.766,.817,0xa6352a),
                           (.817,.911,0x36587c),(.911,1,0x202238)]:
            surface = 'cloth@near:dye' if tint in (0x354266,0x36587c,0x213257) else 'cloth@near'
            pts = [point(i/12,h) for i in range(13) for h in (h0,h1)]
            m.mesh(surface,pts,[(k,k+2,k+3,k+1) for k in range(0,24,2)], tint)
        for x in range(6):
            middle = (x+.5)/6
            diamonds = [(middle+u,.63+h) for u,h in [(-.061,0),(0,-.077),(.061,0),(0,.077)]]
            m.poly('cloth@near',[(a,b+s*.013,c) for a,b,c in (point(t,h) for t,h in diamonds)], 0xffdd9b)
    m.box('cloth@near',(-.407,-.097,-.022),(.407,.098,.014),0x973b35)
    return m


def string_of_maize():
    m = Model('maize', seed=73, ground=False, reach=.23)
    for i in range(4):
        x = i*.166-.25
        m.tube('cloth@near',[(x,0,.0),(x,0,-.947)],.009,0xb5864e,4)
        for j in range(5 + i%2):
            h = -.109-j*.145
            for sign in (-1,1):
                with m.at(x+.008*sign,.048*sign,h,roll=m.random.uniform(-.35,.35),tilt=.25*sign):
                    corn = shade(rgb(0xf1ad2f),m.random.uniform(.69,1.3))
                    m.lathe('cloth@near',[(.004,-.196),(.037,-.119),(.04,-.029),
                                          (.02,.0),(.009,.051)],[0xc37429,corn,corn,0xe6ca8b,0xd19c45],5)
    m.tube('paintedWood@near',[(-.411,0,0),(.411,0,0)],.017,WOOD,5)
    return m


def stool():
    m = Model('stool', reach=.26)
    key = 'cloth@near:seat'
    m.box(key,(-.172,-.164,.387),(.172,.164,.441),0xffffff,.018)
    for s in (-1,1):
        for t in (-1,1):
            m.beam(key,(s*.133,t*.133,.41),(s*.172,t*.172,.002),.041,.041,0xe2e1da)
        for h in (.114,.351):
            k = .179-h*.105
            m.beam(key,(s*k,-k,h),(s*k,k,h),.025,.043,0xece9db)
            m.beam(key,(-k,s*k,h),(k,s*k,h),.025,.043,0xc6cab9)
    return m


def service():
    """Glass-fronted food cart with pan, bowls, baskets and condiments."""
    m = Model('counter', seed=203, reach=.69)
    steel, panel = 'metal@near', 'cloth@near:trim'
    m.box(panel,(-.89,-.29,.116),(.89,.29,.813),0xe6e1d7)
    for x in (-.86,.86):
        for y in (-.28,.28):
            m.tube(steel,[(x,y,.0),(x,y,1.581)],.02,0xc8c9c4,6)
    for h in (.121,.813,1.55):
        m.box(steel,(-.926,-.324,h),(.926,.324,h+.041),0xbfc4bf)
    m.box(steel,(-.11,-.29,1.151),(.881,.29,1.17),0xbfc4bf)
    with m.at(-.49,.018,.847):
        m.lathe(steel,[(.201,0),(.22,.015),(.22,.347),(.235,.372),(.231,.38),
                       (.172,.38),(.126,.418),(0,.429)],0xcbc6bc,14)
        m.box('cloth@near',(-.04,-.04,.424),(.04,.04,.47),0x313431)
        for k in (-1,1):
            m.tube(steel,[(k*.211,0,.245),(k*.266,0,.241),(k*.263,0,.294),(k*.213,0,.301)],.01,0x9d9787,5)
    for i in range(3):
        with m.at(.078+.219*i,-.126,.85):
            for j in range(i+2):
                with m.at(z=j*.041):
                    m.lathe('cloth@near',[(.056,0),(.09,.064),(.09,.071),(.024,.024)],
                            [0xc6b98d,0xf8f2d5,0xfaf0d2,0xc5c2a8],8)
    for i in range(5):
        with m.at(.076+.157*i,-.099,1.17):
            m.lathe('cloth@near',[(.059,0),(.057,.119),(.022,.151),(.021,.196),(0,.205)],
                    [0x95432f,0xce5327 if i%2 else 0xb89333,0xeaac38,0xc73528,0xead8b4],7)
    return m


MODELS = [carry_basket, indigo, string_of_maize, stool, service,
          stilt, hmong, shop, shelves, wing, market, fruit, bike, farmstead, rack, wheel, irrigation, gantry, hut, parapet, post, lambda: bamboo('bambooA', 1, 15, 9), lambda: bamboo('bambooB', 2, 10, 6.5), banana, sheaf]
