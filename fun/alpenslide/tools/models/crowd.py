"""The spectators: data/crowd.glb.

    python -I tools/models/crowd.py <mpfb2 checkout> [--preview DIR]

Each is a MakeHuman body (human.py) of some build, bent into a pose and then
dressed for a winter's day: a padded jacket and trousers grown out of the
body's own clothing shell, boots, gloves, a knitted hat fitted to the head,
and a scarf, sunglasses, long hair and a bobble that js/village.js leaves off
some of them. Every piece is thinned to what a crowd can afford, and carries
what it is (_PART) and how shut in it is (_AO). Each person is written twice:
as seen from close by, and ("-far") with a fifth of the triangles for across
the run.
"""
import math, sys
from pathlib import Path
import numpy as np
sys.path.insert(0, str(Path(__file__).parent))   # for python -I, which leaves it out
import kit
from human import Human, rot, BODY
from slider import aim, shoe, MIRROR, FINGERS

V = np.array
JACKET, TROUSERS, BOOTS, SKIN, HAT, GLOVES, SCARF, HAIR, GLASSES, BOBBLE, BRASS, BLACK, WHITE = range(13)

BUILDS = {
    'man': {'caucasian-male-young': 1, 'universal-male-young-averagemuscle-averageweight': 1},
    'big': {'caucasian-male-old': 1, 'universal-male-old-averagemuscle-maxweight': 0.55, 'universal-male-old-averagemuscle-averageweight': 0.45},
    'woman': {'caucasian-female-young': 1, 'universal-female-young-averagemuscle-averageweight': 1},
    'slim': {'caucasian-female-young': 0.5, 'asian-female-young': 0.5, 'universal-female-young-averagemuscle-minweight': 0.4,
             'universal-female-young-averagemuscle-averageweight': 0.6},
}
# Which way the upper arm and the forearm point, for a left arm: x out from the body, y up, z ahead.
ARMS = {
    'down': ((0.10, -1, 0.02), (0.06, -1, 0.18)),
    'pocket': ((0.24, -1, -0.26), (-0.30, -0.86, 0.42)),
    'up': ((0.42, 0.9, 0.12), (0.10, 1, 0.12)),
    'wave': ((0.55, 0.70, 0.10), (0.38, 0.92, 0.12)),
    'bell': ((0.15, -0.55, 0.80), (-0.05, 0.75, 0.65)),
    'film': ((0.06, -0.50, 0.85), (-0.40, 0.70, 0.52)),
    'clap': ((0.10, -0.86, 0.42), (-0.60, 0.32, 0.72)),
    'point': ((0.25, -0.08, 0.95), (0.20, 0.0, 0.98)),
}
#        build     pose       left      right     fists head yaw, pitch  extras
PEOPLE = [
    ('man', 'pockets', 'pocket', 'pocket', 0.4, (0.25, 0.0), ('pocket-l', 'pocket-r')),
    ('man', 'cheer', 'up', 'up', 1.0, (0.0, -0.12), ()),
    ('man', 'bell', 'pocket', 'bell', 1.0, (-0.2, 0.0), ('bell', 'pocket-l')),
    ('man', 'film', 'film', 'film', 0.5, (0.0, 0.05), ('phone',)),
    ('woman', 'stand', 'down', 'down', 0.3, (-0.3, 0.0), ('hair',)),
    ('woman', 'wave', 'wave', 'down', 0.2, (0.15, -0.08), ('hair',)),
    ('woman', 'clap', 'clap', 'clap', 0.1, (0.0, 0.0), ()),
    ('woman', 'film', 'film', 'film', 0.5, (0.0, 0.05), ('phone', 'hair')),
    ('big', 'pockets', 'pocket', 'pocket', 0.4, (-0.2, 0.0), ('pocket-l', 'pocket-r')),
    ('big', 'clap', 'clap', 'clap', 0.1, (0.1, 0.0), ()),
    ('slim', 'cheer', 'up', 'up', 1.0, (0.0, -0.15), ('hair',)),
    ('slim', 'point', 'down', 'point', 0.5, (-0.35, 0.0), ('hair',)),
]


def posed(h, left, right, fists, look):
    turns = {'head': [('y', look[0] * 0.6), ('x', look[1])], 'neck_01': ('y', look[0] * 0.4)}
    for side, lean in (('_l', -0.075), ('_r', 0.075)):          # the base stands with its feet wide apart
        turns['thigh' + side], turns['foot' + side] = ('z', lean), ('z', -lean)
    across = h.bones['pinky_01_l'][1] - h.bones['index_01_l'][1]
    palm = np.cross(h.bones['middle_01_l'][2] - h.bones['middle_01_l'][1], across)
    for side, m, name in (('_l', np.eye(3), left), ('_r', MIRROR, right)):
        upper, lower = ARMS[name]
        _, head, tail = h.bones['upperarm_l']
        first = aim(tail - head, upper)
        _, head, tail = h.bones['lowerarm_l']
        turns['upperarm' + side] = m @ first @ m
        turns['lowerarm' + side] = m @ aim(tail - head, first.T @ V(lower)) @ m
        for finger in FINGERS[:4]:
            for joint, angle in (('01', 0.3 + fists), ('02', 0.4 + fists), ('03', 0.25 + 0.6 * fists)):
                _, head, tail = h.bones[f'{finger}_{joint}_l']
                turns[f'{finger}_{joint}{side}'] = m @ rot(np.cross(palm, tail - head), -angle) @ m
    return h.posed(turns)


def tris(faces):
    return V([t for f in faces for t in ([f[0], f[1], f[2]], [f[0], f[2], f[3]])[:len(f) - 2]])


def cut(v, faces, keep, whole=all):
    """The faces whose corners are all (or, with whole=any, partly) kept, as triangles on their own points."""
    f = tris([f for f in faces if whole(keep[i] for i in f)])
    used, f = np.unique(f, return_inverse=True)
    return v[used], f.reshape(-1, 3), used


def shell(v, normal, f, keep, out, edge, rounds=2, hem=None):
    """Cloth over part of a mesh: its points moved out along the normals, less at the open edges, and evened.
    With a hem (a height), the faces that cross it are kept and pulled up to it, so the cloth ends in a level line."""
    pv, pf, used = cut(v, f, keep, all if hem is None else any)
    if hem is not None:
        pv[:, 1] = np.maximum(pv[:, 1], hem)
    sides = np.sort(np.concatenate([pf[:, [0, 1]], pf[:, [1, 2]], pf[:, [2, 0]]]), 1)
    pairs, count = np.unique(sides, axis=0, return_counts=True)
    rim = np.zeros(len(pv), bool)
    rim[pairs[count == 1].ravel()] = True
    near = rim.copy()                       # the row next to the edge swells half way, so a hem turns in roundly
    near[pairs[rim[pairs].any(1)].ravel()] = True
    pv = pv + normal[used] * np.where(rim, edge, np.where(near, (edge + 2 * out) / 3, out))[:, None]
    ob = kit.add('shell', pv, pf.tolist())
    kit.smooth(ob, rounds, keep=rim.astype(float))
    pv = kit.verts_of(ob)
    kit.bpy.data.objects.remove(ob)
    return pv, pf


def frame_of(v, h, heads, tails):
    """The head's middle and which way is up, ahead and to its left."""
    skull = v[:BODY][h.w[:BODY, h.names.index('head')] > 0.9]
    eyes = np.stack([v[np.unique(np.concatenate(h.part(g)))].mean(0) for g in ('helper-l-eye', 'helper-r-eye')])
    up = tails['head'] - heads['head']
    up /= np.linalg.norm(up)
    mid = eyes.mean(0)
    centre = mid + up * 0.035
    centre = centre - (centre - skull.mean(0)) * [1, 0, 1] * 0.0
    ahead = mid - skull.mean(0)
    ahead -= up * (ahead @ up)
    ahead /= np.linalg.norm(ahead)
    centre = skull.mean(0) + up * ((mid - skull.mean(0)) @ up + 0.03)
    return centre, up, ahead, np.cross(up, ahead), eyes


def dress(h, v, heads, tails, extras, fine=True):
    names = h.names
    share = lambda *bones: h.w[:, [names.index(b) for b in bones]].sum(1)
    hand = share('hand_l', 'hand_r') + sum(share(b) for b in names if b.startswith(FINGERS))
    foot = {'l': share('foot_l', 'ball_l'), 'r': share('foot_r', 'ball_r')}
    head = share('head', 'neck_01')
    parts = []
    add = lambda part, piece: parts.append((part, *piece))
    few = lambda near, far: near if fine else far

    # jacket and trousers from the clothing shell the body comes with
    tights = h.part('helper-tights')
    normal = kit.shade(v, tris(tights))
    hem = h.bones['thigh_l'][1][1] - 0.075
    rest_y = h.v[:, 1]
    add(JACKET, kit.thin(*shell(v, normal, tights, rest_y > hem, 0.040, 0.012, 3, hem=hem), few(540, 150)))
    add(TROUSERS, kit.thin(*shell(v, normal, tights, (rest_y < hem + 0.10) & (foot['l'] + foot['r'] < 0.5), 0.010, 0.006), few(340, 100)))

    body = h.part('body')
    skin = kit.shade(v, tris(body))
    hv, hf, _ = cut(v, body, head > 0.5)
    add(SKIN, kit.thin(hv, hf, few(480, 90)))
    for side, x in (('l', 1), ('r', -1)):          # a hand in a pocket is not there to see
        if 'pocket-' + side not in extras:
            add(GLOVES, kit.thin(*shell(v, skin, body, (hand > 0.5) & (h.v[:, 0] * x > 0), 0.004, 0.004, 1), few(96, 20)))
    for side in 'lr':
        upper, sole = shoe(v[:BODY][foot[side][:BODY] > 0.5], collar=0.10, pad=0.009, sole=0.010, shaft=0.055)
        add(BOOTS, kit.thin(upper[0], upper[2], few(84, 24)))
        if fine:
            add(BLACK, kit.thin(sole[0], sole[2], 28))

    centre, up, ahead, left, eyes = frame_of(v, h, heads, tails)
    cast = kit.caster(hv, hf)
    way = lambda polar, around: math.cos(polar) * up + math.sin(polar) * (math.cos(around) * ahead + math.sin(around) * left)
    skull = lambda polar, around: cast(centre, way(polar, around)) or 0.09

    # the hat: the head's own shape a finger's width out, with a turned-up band; low over the ears and the nape
    cols, rows = few(22, 9), few(6, 3)
    rings = []
    for row in range(-1, rows + 1):
        ring = []
        for col in range(cols):
            around = col * math.tau / cols
            rim = math.radians(90 - 24 * math.cos(around) + 6 * math.cos(2 * around))
            polar = rim + (0.16 - rim) * max(0, row) / rows
            far = skull(polar, around) + (0.001 if row < 0 else 0.022 if row < few(2, 1) else 0.014 + 0.012 * (row / rows) ** 2)
            ring.append(centre + way(polar + (0.03 if row < 0 else 0), around) * far)
        rings.append(ring)
    hv2, _, hf2 = kit.loft(V(rings), caps=False)
    crown = centre + up * (skull(0, 0) + 0.030)
    top = (len(rings) - 1) * cols
    j = np.arange(cols)
    fan = np.stack([top + j, top + (j + 1) % cols, np.full(cols, len(hv2))], 1)
    hv2 = np.r_[hv2, [crown]]
    if np.cross(hv2[fan[0, 1]] - hv2[fan[0, 0]], hv2[fan[0, 2]] - hv2[fan[0, 0]]) @ up < 0:
        fan = fan[:, ::-1]
    add(HAT, kit.solid(hv2, np.r_[hf2, fan]))
    add(BOBBLE, kit.tube([crown + up * 0.018, crown + up * 0.030], 0.040, sides=few(7, 4)))

    # eyes: a white and a dark disc behind each pair of lids
    for eye in eyes if fine else ():
        for part, size, out in ((WHITE, 0.0115, 0.0085), (BLACK, 0.0060, 0.0092)):
            at = eye + ahead * out
            ring = V([at + size * (math.cos(a) * left + math.sin(a) * up) for a in np.arange(8) * math.tau / 8])
            add(part, kit.solid(np.r_[ring, [at]], V([[k, (k + 1) % 8, 8] for k in range(8)])))

    # sunglasses: one dark band across the eyes, bent round the face
    band, mid = [], eyes.mean(0) + ahead * 0.027
    for x in np.linspace(-0.070, 0.070, few(9, 3)):
        at = mid + left * x - ahead * (x / 0.070) ** 2 * 0.034
        tall = 0.020 - 0.006 * (x / 0.070) ** 2
        band.append([at + up * tall - ahead * 0.003, at + up * tall + ahead * 0.003, at - up * tall + ahead * 0.003, at - up * tall - ahead * 0.003])
    add(GLASSES, kit.loft(V(band)))

    # the scarf, wound once round the neck
    neck = heads['neck_01'] + up * 0.045
    ring = [neck + 0.080 * math.sin(a) * left + (0.012 + 0.088 * math.cos(a)) * ahead - up * 0.020 * math.cos(a) for a in np.linspace(0, math.tau, few(13, 7))]
    add(SCARF, kit.tube(ring, 0.033, sides=few(6, 4), round_ends=False))
    end = neck + 0.05 * left + 0.105 * ahead          # and one end hanging down the front
    add(SCARF, kit.loft(V([[end - up * d + left * a + ahead * (b + 0.02 * d) for a, b in ((-0.035, 0), (0.035, 0), (0.035, 0.014), (-0.035, 0.014))] for d in few((0, 0.13, 0.26), (0, 0.26))])))

    if 'hair' in extras:          # to the shoulders, out from under the hat
        rings = []
        for drop in np.linspace(0, 1, few(5, 3)):
            outer, inner = [], []
            for around in np.linspace(math.radians(82), math.radians(278), few(11, 6)):
                rim = math.radians(90 - 24 * math.cos(around) + 6 * math.cos(2 * around))
                base = centre + way(rim - 0.12, around) * (skull(rim - 0.12, around) + 0.012)
                flat = (base - centre) - up * ((base - centre) @ up)
                hang = base - up * 0.23 * drop + flat / np.linalg.norm(flat) * 0.030 * drop ** 2
                outer.append(hang)
                inner.append(hang - flat / np.linalg.norm(flat) * (0.024 - 0.010 * drop))
            rings.append(outer + inner[::-1])
        add(HAIR, kit.loft(V(rings)))

    palms = {s: sum(heads[f'{b}_{s}'] for b in ('hand', 'index_01', 'pinky_01')) / 3 for s in 'lr'}
    if 'bell' in extras:          # a cow bell on its strap, in the right fist
        at = palms['r'] + V([0, -0.035, 0.01])
        wide = [0.014, 0.030, 0.044, 0.052, 0.056]
        a = np.arange(few(8, 5)) * math.tau / few(8, 5)
        add(BRASS, kit.loft(V([np.stack([at[0] + r * np.cos(a), np.full(len(a), at[1] - 0.022 * k), at[2] + r * 0.8 * np.sin(a)], 1) for k, r in enumerate(wide)])))
        add(BLACK, kit.tube([at + [0, 0.045, 0], at], 0.012, sides=5, round_ends=False))
    if 'phone' in extras:         # held up between both hands
        at = (palms['l'] + palms['r']) / 2 + up * 0.03 + ahead * 0.02
        w, t, tall = left * 0.037, ahead * 0.0045, up * 0.075
        add(BLACK, kit.loft(V([[at + sw * w + st * t + sy * tall for sw, st in ((-1, -1), (1, -1), (1, 1), (-1, 1))] for sy in (-1, 1)])))
    return parts


def build(mpfb, out, preview=None):
    kit.fresh()
    nodes, shown = {}, []
    humans = {name: Human(mpfb, shape) for name, shape in BUILDS.items()}
    for n, (who, pose, left, right, fists, look, extras) in enumerate(PEOPLE):
        h = humans[who]
        v, heads, tails = posed(h, left, right, fists, look)
        for name, fine in ((f'{who}-{pose}', True), (f'{who}-{pose}-far', False)):
            parts = dress(h, v, heads, tails, extras, fine)
            ao = kit.occlusion([p[1:] for p in parts], reach=0.30, rays=32)
            ao = [np.ones_like(a) if p[0] in (WHITE, GLASSES) or len(a) == 9 else a for a, p in zip(ao, parts)]      # eyes are not shaded by their lids
            pv, pn, pf = kit.merge(*[p[1:] for p in parts])
            nodes[name] = {'POSITION': pv, 'NORMAL': pn, 'index': pf, '_AO': np.concatenate(ao),
                           '_PART': np.concatenate([np.full(len(p[1]), p[0], 'f4') for p in parts])}
        if preview:
            tone = V([[0.65, 0.08, 0.1], [0.05, 0.06, 0.1], [0.12, 0.07, 0.04], [0.75, 0.5, 0.4], [0.1, 0.25, 0.5], [0.02, 0.02, 0.02], [0.8, 0.7, 0.2],
                      [0.35, 0.2, 0.08], [0.01, 0.01, 0.01], [0.8, 0.8, 0.8], [0.7, 0.5, 0.15], [0.01, 0.01, 0.01], [0.9, 0.9, 0.9]])
            colour = tone[nodes[name]['_PART'].astype(int)] * nodes[name]['_AO'][:, None]
            shown.append((pv + [(n % 6 - 2.5) * 0.95, 0, -(n // 6) * 1.6], pn, pf, colour))
    kit.write_glb(out, nodes)
    if preview:
        kit.preview(f'{preview}/crowd.png', shown, eye=(0.3, 1.9, 6.2), look=(0, 0.95, -0.6), size=(1500, 900), lens=40)
        kit.preview(f'{preview}/crowd-near.png', shown[:3], eye=(-1.6, 1.65, 2.0), look=(-1.45, 1.3, 0), size=(1100, 800), lens=50)


if __name__ == '__main__':
    args = sys.argv[1:]
    show = args[args.index('--preview') + 1] if '--preview' in args else None
    build(args[0], Path(__file__).resolve().parent.parent.parent / 'data/crowd.glb', show)
