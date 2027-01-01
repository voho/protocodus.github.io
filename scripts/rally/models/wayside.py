"""Small plants for the verge, built at their adult height in metres.

The crown of each spray leans out from the root. Keep the bent leaves,
seed spikes and flower heads in one mesh so a whole patch takes one draw.
"""
import math
from functools import partial

from kit import Model, UP, Vector, rgb, shade
from wild import leaf


def radial(a):
    return Vector((math.cos(a), math.sin(a), 0))


def ribbon(m, points, widths, side, color):
    # Shade the root and lighten the pointed end.
    verts, tones, faces = [], [], []
    for i, (p, width) in enumerate(zip(points, widths)):
        verts.extend([p - side * width, p + side * width])
        tones.extend([shade(rgb(color), 0.53 + 0.57 * i / (len(points) - 1))] * 2)
        if i:
            a = i * 2
            faces.append((a - 2, a - 1, a + 1, a))
    m.mesh('leaf', verts, faces, tones, uvs=[(0, 0)] * len(verts))


def tuft(name, height, spread, palette, grain=None):
    m = Model(name, seed=177, crease=120, ao=0.56, reach=0.4)
    r = m.random
    for i in range(28):
        d = radial(i * 2.4 + r.random() * 0.3)
        f = r.uniform(0.1, 1)
        root = d * (0.1 * f) - UP * 0.07
        top = root + UP * height * (1.1 - 0.46 * f) * r.uniform(0.8, 1.2)
        side = d.cross(UP)
        ribbon(m, [root, root.lerp(top, 0.63) + d * spread * f * 0.32, top + d * spread * f - UP * f ** 2 * 0.16],
               [0.014, 0.018, 0.001], side, r.choice(palette))
        if i >= 8 or not grain:
            continue
        ear = root + UP * height * r.uniform(0.91, 1.23) + d * 0.15
        ribbon(m, [root, ear], [0.009, 0.005], side, palette[1])
        bend = -0.13 if name == 'rice' else 0.16
        ribbon(m, [ear, ear + d * 0.08 + UP * 0.05, ear + d * 0.17 + UP * bend],
               [0.012, 0.025, 0.004], side, grain)
    return m


def fern():
    m = Model('bracken', seed=811, crease=115, ao=0.63, reach=0.55)
    for i in range(7):
        d = radial(i * 2.4)
        width = m.random.uniform(0.34, 0.62)
        height = 0.84 - 0.56 * width
        def at(t):
            return d * width * t ** 1.4 + UP * (height * (2.6 * t - 1.74 * t * t) - 0.04)
        side = d.cross(UP)
        ribbon(m, [at(t) for t in (0, 0.4, 0.75, 1)], [0.009, 0.009, 0.006, 0.002], side, 0x9ca558)
        for j in range(6):
            t = 0.26 + j * 0.126
            for sign in (-1, 1):
                leaf(m, at(t), side * sign + d * 0.48 + UP * (0.6 - t), 0.19 - t * 0.116, 0.078 - 0.036 * t,
                     m.random.choice([0x648434, 0x8caa4c, 0x728c32]))
    return m


def flowers(name, height, petal, heart, petals):
    m = Model(name, seed=59, crease=112, ao=0.45, reach=0.32)
    for i in range(9):
        d = radial(i * 2.4)
        root = d * 0.12 - UP * 0.05
        head = root + d * m.random.uniform(0.05, 0.32) + UP * height * m.random.uniform(0.73, 1.1)
        ribbon(m, [root, head], [0.009, 0.004], d.cross(UP), 0x7d9238)
        for j in range(3):
            leaf(m, root.lerp(head, 0.15 + j * 0.16), radial(j * 2.4) + UP * 0.6, 0.15, 0.036, 0x66833c)
        # Tilt the corolla towards the light, with a dark raised centre.
        with m.at(*head, turn=i * 2.4, tilt=0.4 + m.random.random() * 0.68):
            for j in range(petals):
                leaf(m, (0, 0, 0), radial(j * math.tau / petals) + UP * (0.44 if petals < 6 else -0.22),
                     0.055, 0.075 if petals < 6 else 0.032, petal)
            m.mesh('leaf', [radial(k * math.pi / 2) * 0.017 for k in range(4)] + [UP * 0.016],
                   [(k, (k + 1) % 4, 4) for k in range(4)], heart)
    return m


def spray(name, height, width, greens, bloom, frequency):
    m = Model(name, seed=round(height * 100), crease=108, ao=0.7, reach=0.48)
    r = m.random
    for i in range(17):
        d = radial(i * 2.4)
        f = math.sqrt((i + 0.4) / 17)
        root = d * width * 0.3 * f - UP * 0.09
        tip = root + d * width * f * 0.7 + UP * height * (1.18 - f ** 2 * 0.46) * r.uniform(0.87, 1.1)
        ribbon(m, [root, tip], [0.022, 0.008], d.cross(UP), greens[0])
        for j in range(11):
            direction = radial(i + j * 2.4) + UP * r.uniform(0.4, 1.6)
            leaf(m, root.lerp(tip, 0.25 + j * 0.073), direction, width * (0.36 - 0.014 * j), width * 0.1, r.choice(greens))
        if r.random() < frequency:
            for j in range(8):
                leaf(m, root.lerp(tip, 1.05 - j * 0.04) + radial(j * 2.4) * 0.022, radial(j * 2.4) + UP * 0.9, 0.06, 0.05, bloom)
    return m


MODELS = [
    fern,
    partial(tuft, 'marram', 0.76, 0.46, [0x899850, 0xb7b86c, 0xd4c784], 0xe9d296),
    partial(tuft, 'rice', 0.86, 0.22, [0xaba436, 0xcaba47, 0x8b9327], 0xffcd55),
    partial(tuft, 'needlegrass', 0.52, 0.4, [0xb69b64, 0xd7b971, 0x948454]),
    partial(flowers, 'oxeyes', 0.72, 0xfffce4, 0xf0af32, 8),
    partial(flowers, 'rudbeckia', 0.94, 0xffb716, 0x553119, 8),
    partial(flowers, 'poppies', 0.66, 0xf1371e, 0x411f2d, 5),
    partial(spray, 'alpenrose', 0.56, 0.59, [0x475e31, 0x627331, 0x7e923f], 0xe45978, 0.52),
    partial(spray, 'heath', 0.53, 0.54, [0x5c6231, 0x7b763b, 0x78623f], 0xc076ae, 0.91),
    partial(spray, 'rockrose', 0.73, 0.63, [0x676829, 0x939345, 0x8a904f], 0xfff0cc, 0.4),
    partial(spray, 'broom', 0.98, 0.71, [0x75753a, 0x999740, 0x78803f], 0xfbc326, 0.65),
    partial(spray, 'sage', 0.61, 0.51, [0x717653, 0xa2ab8c, 0x91936a], 0xe5bd59, 0.16),
]
