"""The slider, the helmet and the sled: data/rider.glb. And data/jumper.glb: the
same figure as a ski jumper, which Alpenjump wears.

    python -I tools/models/slider.py <mpfb2 checkout> [--preview DIR]

The slider is the MakeHuman body (human.py) of an athletic man, stood in the
rest pose js/rider.js bends him from, with the head taken off for the helmet,
the fingers curled and the feet put in sprint spikes. The body is the suit:
js/rider.js draws it by where on the body a point is. Joints and skin weights
are the base mesh's, gathered onto the thirteen bones the game moves.

The helmet is one smooth shell found by casting rays out of the head; the
sled is lofted sections and bent bars.

The jumper is leaner, holds the fingers straight and stands in boots to the
shin. It has the slider's bones, joints and attributes, in a file of its own
so that nobody downloads a body their game does not draw.
"""
import math, sys
from pathlib import Path
import numpy as np
sys.path.insert(0, str(Path(__file__).parent))   # for python -I, which leaves it out
import kit
from human import Human, rot, BODY

V = np.array
MIRROR = np.diag([-1.0, 1, 1])
FINGERS = ('index', 'middle', 'ring', 'pinky', 'thumb')
# the game's bones, and the base mesh's bones each one carries
BONES = {
    'pelvis': 'Root pelvis spine_01', 'chest': 'spine_02 spine_03 clavicle_l clavicle_r', 'head': 'neck_01 head',
    'armL': 'upperarm_l', 'foreL': 'lowerarm_l hand_l', 'armR': 'upperarm_r', 'foreR': 'lowerarm_r hand_r',
    'thighL': 'thigh_l', 'shinL': 'calf_l', 'footL': 'foot_l ball_l', 'thighR': 'thigh_r', 'shinR': 'calf_r', 'footR': 'foot_r ball_r',
}
JOINT = {'pelvis': 'pelvis', 'chest': 'spine_02', 'head': 'neck_01', 'armL': 'upperarm_l', 'foreL': 'lowerarm_l', 'armR': 'upperarm_r',
         'foreR': 'lowerarm_r', 'thighL': 'thigh_l', 'shinL': 'calf_l', 'footL': 'foot_l', 'thighR': 'thigh_r', 'shinR': 'calf_r', 'footR': 'foot_r'}
# which way each limb points at rest: the figure stands with its arms a little out and its legs under it
REST = {'upperarm': (0.15, -0.25, 0.0), 'lowerarm': (0.135, -0.24, 0.03), 'thigh': (0.02, -1, 0.02), 'calf': (0.008, -1, -0.045)}
CURL = {'01': 0.38, '02': 0.55, '03': 0.30}          # how far each finger joint is bent, radians


def aim(a, b):
    a, b = V(a, float) / np.linalg.norm(a), V(b, float) / np.linalg.norm(b)
    axis = np.cross(a, b)
    s = np.linalg.norm(axis)
    return np.eye(3) if s < 1e-9 else rot(axis / s, np.arctan2(s, a @ b))


def rest_pose(h, curl=CURL):
    turns = {}
    sides = (('_l', np.eye(3)), ('_r', MIRROR))
    for upper, lower in (('upperarm', 'lowerarm'), ('thigh', 'calf')):
        _, head, tail = h.bones[upper + '_l']
        first = aim(tail - head, REST[upper])
        _, head, tail = h.bones[lower + '_l']
        second = aim(tail - head, first.T @ V(REST[lower]))
        for side, m in sides:
            turns[upper + side] = m @ first @ m
            turns[lower + side] = m @ second @ m
    # feet flat again after the legs were stood up
    _, head, tail = h.bones['foot_l']
    legs = turns['thigh_l'] @ turns['calf_l']
    flat = aim(legs @ (tail - head), (0.06, -0.38, 1))
    # fingers half closed, as a hand hangs: each joint bends about the line across the knuckles
    across = h.bones['pinky_01_l'][1] - h.bones['index_01_l'][1]
    palm = np.cross(h.bones['middle_01_l'][2] - h.bones['middle_01_l'][1], across)
    for side, m in sides:
        turns['foot' + side] = m @ (legs.T @ flat @ legs) @ m
        for finger in FINGERS:
            for joint, angle in curl.items():
                _, head, tail = h.bones[f'{finger}_{joint}_l']
                axis = np.cross(palm, tail - head) if finger != 'thumb' else tail - head
                turns[f'{finger}_{joint}{side}'] = m @ rot(axis, -angle if finger != 'thumb' else 0.0) @ m
    return turns


def squircle(k, e):
    """k points round a square with rounded corners (e 1: a circle, towards 0: a square), evenly spaced along it."""
    a = np.linspace(0, math.tau, 4001)
    c, s = np.cos(a), np.sin(a)
    x, y = np.sign(c) * np.abs(c) ** e, np.sign(s) * np.abs(s) ** e
    run = np.r_[0, np.cumsum(np.hypot(np.diff(x), np.diff(y)))]
    at = (np.arange(k) + 0.5) / k * run[-1]
    return np.interp(at, run, x), np.interp(at, run, y)


def spread(a, b, n):
    """n places from a to b, closer together towards both ends, where outlines turn."""
    return (a + b) / 2 + (b - a) / 2 * np.sin(np.linspace(-math.pi / 2, math.pi / 2, n))


def shoe(points, collar=0.098, pad=0.005, sole=0.0045, shaft=0.0):
    """A shoe round a foot: sections along it, a little wider and higher than the foot, on a sole.
    The defaults are a sprint spike; a shaft (metres above the collar) makes it a boot."""
    z0, z1 = points[:, 2].min() - 0.004, points[:, 2].max() + 0.006
    zs = spread(z0, z1, 30)
    lo, hi, top = [], [], []
    for z in zs:
        near = points[np.abs(points[:, 2] - z) < 0.012]
        near = near if len(near) else points[[np.argmin(np.abs(points[:, 2] - z))]]
        lo.append(near[:, 0].min()), hi.append(near[:, 0].max()), top.append(near[:, 1].max())
    even = lambda a: np.convolve(np.pad(a, 2, mode='edge'), [0.1, 0.25, 0.3, 0.25, 0.1], 'valid')
    lo, hi, top = even(V(lo)), even(V(hi)), np.minimum(even(V(top)), collar)
    t = (zs - z0) / (z1 - z0)
    top = top + shaft * np.clip((0.40 - t) / 0.06, 0, 1)
    round_off = lambda u: np.sqrt(1 - (1 - np.clip(u, 0, 1)) ** 2)
    ends = np.maximum(0.04, np.minimum(round_off(t / 0.14), round_off((1 - t) / 0.20)))      # heel and toe close round
    cx, half = (lo + hi) / 2, (hi - lo) / 2 + pad
    ux, uy = squircle(22, 0.62)
    spring = 0.012 * np.clip((t - 0.72) / 0.28, 0, 1) ** 2            # the toe turns up
    upper = np.stack([np.stack([c + w * e * ux, 0.006 + up + h * (0.5 + 0.5 * uy) * (0.35 + 0.65 * e), np.full(22, z)], 1)
                      for c, w, h, e, z, up in zip(cx, half, top, ends, zs, spring)])
    sx, sy = squircle(22, 0.4)
    under = np.stack([np.stack([c + (w + 0.0025) * e * sx, sole + up + sole * sy, np.full(22, z)], 1) for c, w, e, z, up in zip(cx, half, ends, zs, spring)])
    return kit.loft(upper), kit.loft(under)


def shaft(leg, low, high, pad=0.012):
    """A boot's shaft: rings a little outside a standing lower leg from low to high, turned in at the top
    to meet it, and carried down to the sole so that its back is the boot's heel."""
    a, b = squircle(22, 0.8)

    def ring(y, pad):
        near = leg[np.abs(leg[:, 1] - y) < 0.03]       # wide enough to hold a whole loop of the mesh
        c, half = (near.max(0) + near.min(0)) / 2, (near.max(0) - near.min(0)) / 2 + pad
        return np.stack([c[0] + half[0] * b, np.full(22, y), c[2] + half[2] * a], 1)
    rings = [ring(y, pad) for y in np.linspace(low, high, 8)]
    rings.insert(0, rings[0] * [1, 0, 1] + [0, 0.02, 0])
    rings += [ring(high, pad * 0.5) + [0, 0.004, 0], ring(high - 0.008, 0.001)]
    return kit.loft(V(rings), caps=False)


# ---- the helmet, in the frame of the head joint
def egg(p, c, r):
    return np.linalg.norm((p - V(c)) / V(r), axis=1) - 1


def join(k, a, b):
    t = np.clip(.5 + .5 * (a - b) / k, 0, 1)
    return a + (b - a) * t - k * t * (1 - t)


def helmet(centre, half):
    cx, cy, cz = centre
    c = V([0, cy + 0.006, cz - 0.006])
    skull = (half[0] + 0.034, half[1] + 0.020, half[2] + 0.040)

    def field(p):
        chin = egg(p, (0, cy - 0.082, cz + 0.040), (skull[0] * 0.84, 0.080, skull[2] * 0.72))
        return join(0.35, egg(p, c, skull), chin)

    # rays leave the middle of the head: round the up axis, from the rim to the crown
    cols, rows = 72, 30
    az = np.arange(cols) * math.tau / cols
    ray = lambda polar, az: np.stack([np.sin(polar) * np.sin(az), -np.cos(polar), np.sin(polar) * np.cos(az)], -1)
    rim_at = lambda p: 0.018 - 0.20 * p[:, 2]                  # the rim rises to the back, so the head can tip back
    lo, hi = np.full(cols, 0.05), np.full(cols, math.pi / 2)
    for _ in range(26):                                         # the polar angle at which each column meets the rim
        mid = (lo + hi) / 2
        d = ray(mid, az)
        p = c + d * kit.reach(field, c, d)[:, None]
        below = p[:, 1] < rim_at(p)
        lo, hi = np.where(below, mid, lo), np.where(below, hi, mid)
    t = np.linspace(0, 1, rows)[:, None] ** 0.9
    polar = lo + (math.pi - 0.02 - lo) * t
    d = ray(polar, az[None, :]).reshape(-1, 3)
    p = (c + d * kit.reach(field, c, d)[:, None]).reshape(rows, cols, 3)
    v, _, f = kit.loft(p, caps=False)
    crown = c + V([0, 1, 0]) * kit.reach(field, c, V([[0, 1.0, 0]]))[0]
    j = np.arange(cols)
    top = (rows - 1) * cols
    f = np.r_[f, np.stack([top + j, top + (j + 1) % cols, np.full(cols, len(v))], 1).astype('u4')]
    v = np.r_[v, [crown]].astype('f4')
    f = f if kit.shade(v, f)[-1][1] > 0 else f[:, ::-1]
    shell = (v, kit.slope(field, v.astype(float)).astype('f4'), f)
    if (kit.shade(v, f)[0] * shell[1][0]).sum() < 0:
        shell = (v, shell[1], f[:, ::-1])

    # the roll of rubber round the opening, and the dark inside
    rim = p[0]
    inward = c * [1, 0, 1] + [0, 0, 0] - rim * [1, 0, 1]
    inward /= np.linalg.norm(inward, axis=1, keepdims=True)
    r = 0.010
    roll = [rim + r * math.sin(a) * V([0, -1, 0]) + r * (1 - math.cos(a)) * inward for a in np.linspace(0, math.pi, 7)]
    roll.append(rim + 0.045 * inward + [0, 0.05, 0])
    roll.append(np.tile(c * [1, 0, 1] + [0, rim[:, 1].mean() + 0.075, 0], (cols, 1)) + 0.02 * -inward)
    trim = [kit.loft(V(roll), caps=False)]

    # the visor: a patch of the same shell, a little proud of it
    wide, tall, level = math.radians(80), math.radians(25), math.radians(1.5)
    rings, around = 9, 72
    ux, uy = squircle(around, 0.5)
    grid = []
    for ring in np.r_[np.linspace(0.12, 1, rings), 1.0]:
        a, e = ux * wide * ring, level + uy * tall * ring * (1 - 0.18 * (ux * ring) ** 2)
        d = np.stack([np.cos(e) * np.sin(a), np.sin(e), np.cos(e) * np.cos(a)], -1)
        grid.append(c + d * (kit.reach(field, c, d) + 0.0028)[:, None])
    grid[-1] = grid[-1] - kit.slope(field, grid[-1]) * 0.004          # the edge turns down into the shell
    vv, _, vf = kit.loft(V(grid), caps=False)
    mid = c + V([0, math.sin(level), math.cos(level)]) * (kit.reach(field, c, V([[0, math.sin(level), math.cos(level)]]))[0] + 0.0028)
    j = np.arange(around)
    vf = np.r_[vf, np.stack([j, (j + 1) % around, np.full(around, len(vv))], 1).astype('u4')]
    vv = np.r_[vv, [mid]].astype('f4')
    vn = kit.slope(field, vv.astype(float))
    face = kit.shade(vv, vf)
    fan = slice(len(vf) - around, None)
    if (np.cross(vv[vf[fan, 1]] - vv[vf[fan, 0]], vv[vf[fan, 2]] - vv[vf[fan, 0]]) * vn[vf[fan, 0]]).sum() < 0:
        vf[fan] = vf[fan][:, ::-1]
    if (face[:around] * vn[:around]).sum() < 0:
        vf[:len(vf) - around] = vf[:len(vf) - around][:, ::-1]
    visor = (vv, vn.astype('f4'), vf)

    # the pivots the visor turns on
    for side in (-1, 1):
        d = V([[math.sin(wide * 1.02) * side, math.sin(level), math.cos(wide * 1.02)]])
        at = c + d[0] * kit.reach(field, c, d)[0]
        out = kit.slope(field, at[None])[0]
        trim.append(kit.tube([at - out * 0.004, at + out * 0.0045], 0.011, sides=14, round_ends=False))
    return {'helmet': shell, 'visor': visor, 'trim': kit.merge(*trim)}


# ---- the sled
def sled():
    # the belly pan: a shallow hull under a flat deck, swept up at both ends
    zs = spread(-0.475, 0.505, 48)
    t = (zs - 0.015) / 0.49
    plan = np.clip(1 - np.abs(t) ** 3.4, 0, 1) ** (1 / 2.6)
    width = 0.176 * plan * (1 - 0.06 * np.clip(t, 0, 1) ** 2) + 0.004
    under = 0.034 + 0.050 * np.abs(t) ** 2.6
    deck = 0.100 + 0.012 * np.clip(np.abs(t) - 0.62, 0, 1) ** 2 / 0.14
    ux, uy = squircle(28, 0.5)
    thick = np.maximum(deck - under, 0.01) * (0.3 + 0.7 * plan)
    pan = kit.loft(np.stack([np.stack([w * ux, d - h / 2 + h / 2 * uy, np.full(28, z)], 1) for w, d, h, z in zip(width, deck, thick, zs)]))
    # what the slider lies on
    zs = spread(-0.40, 0.44, 36)
    t = (zs - 0.02) / 0.42
    ux, uy = squircle(20, 0.45)
    pad = kit.loft(np.stack([np.stack([0.128 * np.clip(1 - np.abs(a) ** 4, 0, 1) ** 0.3 * ux + 0.002 * ux, 0.1035 + 0.0065 * uy, np.full(20, z)], 1) for a, z in zip(t, zs)]))

    steel, rubber = [], [pad]
    for side in (-1, 1):
        x = 0.19 * side
        # the runner: a polished rod, bowed a little, turned up into the frame at both ends
        line = kit.curve([(x, 0.075, 0.475), (x, 0.030, 0.452), (x, 0.0095, 0.40), (x, 0.0080, 0.2), (x, 0.0080, -0.2), (x, 0.0095, -0.39), (x, 0.028, -0.44), (x, 0.070, -0.462)], 6)
        steel.append(kit.tube(line, 0.0082, sides=10))
        for z in (0.30, -0.30):
            steel.append(kit.tube([(x, 0.010, z), (x * 0.93, 0.045, z), (x * 0.88, 0.078, z)], [0.008, 0.008, 0.010], sides=8))
            steel.append(kit.tube([(-0.17 * side, 0.082, z), (0.0, 0.082, z)], 0.010, sides=8, round_ends=False))
        # the saddle rail the slider is wedged between and pushes on
        rail = kit.curve([(0.168 * side, 0.092, 0.33), (0.176 * side, 0.100, 0.20), (0.196 * side, 0.128, 0.08), (0.214 * side, 0.156, -0.05),
                          (0.216 * side, 0.158, -0.15), (0.200 * side, 0.130, -0.25), (0.176 * side, 0.098, -0.33), (0.168 * side, 0.090, -0.40)], 6)
        steel.append(kit.tube(rail, 0.0105, sides=10))
        grip = rail[(rail[:, 2] < 0.03) & (rail[:, 2] > -0.21)]
        rubber.append(kit.tube(grip, 0.0135, sides=10))                    # taped where the hands hold it
        # the bumpers that take the walls
        for z, turn in ((0.44, 1), (-0.43, -1)):
            rubber.append(kit.tube(kit.curve([(0.150 * side, 0.090, z - 0.055 * turn), (0.196 * side, 0.090, z - 0.02 * turn),
                                              (0.214 * side, 0.090, z + 0.022 * turn), (0.165 * side, 0.090, z + 0.058 * turn)], 5), 0.024, sides=12))
    return {'pan': pan, 'steel': kit.merge(*steel), 'bumpers': kit.merge(*rubber)}


def figure(mpfb, build, curl=CURL, boot=0.0):
    """A man of some build stood at rest, the head off and shoes on: sprint spikes, or boots whose
    shafts end `boot` metres above the ground. Returns the node, and what the helmet and the previews ask."""
    third = 1 / 3
    h = Human(mpfb, {'caucasian-male-young': third, 'asian-male-young': third, 'african-male-young': third, **build})
    v, heads, tails = h.posed(rest_pose(h, curl))
    lift = -v[:BODY, 1].min()
    v[:, 1] += lift
    names = h.names
    share = lambda *bones: h.w[:, [names.index(b) for b in bones]].sum(1)
    head_w = share('head')
    foot_w = {'L': share('foot_l', 'ball_l'), 'R': share('foot_r', 'ball_r')}
    feet = foot_w['L'] + foot_w['R']

    # the game's thirteen bones; fingers go with the forearm, as the game has no wrist
    order = list(BONES)
    w13 = np.stack([sum(share(b) for b in group.split()) for group in BONES.values()], 1)
    for i, b in enumerate(names):
        if b.startswith(FINGERS):
            w13[:, order.index('foreL' if b.endswith('_l') else 'foreR')] += h.w[:, i]
    top = np.argsort(-w13, 1)[:, :4]
    wt = np.take_along_axis(w13, top, 1)
    wt /= wt.sum(1, keepdims=True)

    faces = [f for f in h.part('body') if not all(head_w[i] > 0.5 for i in f) and not all(feet[i] > 0.6 and v[i, 1] < 0.07 for i in f)]
    body = kit.add('body', v, faces)
    bv, bn, bf, src = kit.arrays(body)
    # how far past the wrist, towards the fingers, each point is: the glove's cuff is drawn from it
    cuff = np.full(len(bv), -1.0)
    for side in ('_l', '_r'):
        wrist, elbow = heads['hand' + side] + [0, lift, 0], heads['lowerarm' + side] + [0, lift, 0]
        along = (wrist - elbow) / np.linalg.norm(wrist - elbow)
        mine = (bv[:, 0] > 0) == (side == '_l')
        cuff[mine] = (bv[mine] - wrist) @ along
    cuff[np.abs(bv[:, 0]) < 0.2] = -1
    part = np.zeros(len(bv))
    bone, weight = top[src], wt[src]
    for side in 'LR':
        foot, shin = order.index('foot' + side), order.index('shin' + side)
        stout = dict(collar=0.10, pad=0.009, sole=0.010) if boot else {}
        worn = list(zip((2.0, 3.0), shoe(v[:BODY][foot_w[side][:BODY] > 0.5], **stout)))
        if boot:
            leg = v[:BODY][(share('calf_' + side.lower()) > 0.5)[:BODY]]
            worn.append((2.0, shaft(leg[leg[:, 1] < boot + 0.06], 0.085, boot)))
        for piece, (sv, sn, sf) in worn:
            bf = np.r_[bf, sf + len(bv)]
            bv, bn = np.r_[bv, sv], np.r_[bn, sn]
            part, cuff = np.r_[part, np.full(len(sv), piece)], np.r_[cuff, np.full(len(sv), -1.0)]
            # a shoe goes with the foot; what stands above the ankle goes over to the shin
            up = np.clip((sv[:, 1] - 0.09) / 0.07, 0, 1) if boot else np.zeros(len(sv))
            bone = np.r_[bone, np.tile([foot, shin, 0, 0], (len(sv), 1)) if boot else np.tile([foot, 0, 0, 0], (len(sv), 1))]
            weight = np.r_[weight, np.stack([1 - up, up, 0 * up, 0 * up], 1)]

    joints = {name: (heads[JOINT[name]] + [0, lift, 0]).round(4).tolist() for name in order}
    for side in 'lr':        # the middle of each palm, which the game brings to the sled's rails
        joints['hand' + side.upper()] = (sum(heads[f'{b}_{side}'] for b in ('hand', 'index_01', 'pinky_01')) / 3 + [0, lift, 0]).round(4).tolist()
    neck = V(joints['head'])
    skull = v[:BODY][head_w[:BODY] > 0.8] - neck
    centre, half = (skull.max(0) + skull.min(0)) / 2, (skull.max(0) - skull.min(0)) / 2
    ao = kit.occlusion([(bv, bn, bf)], reach=0.35)[0]
    node = {'POSITION': bv.astype('f4'), 'NORMAL': bn.astype('f4'), 'index': bf, '_BONE': bone.astype('u2'), '_WEIGHT': weight.astype('f4'),
            '_PART': part.astype('f4'), '_CUFF': cuff.astype('f4'), '_AO': ao,
            'extras': {'joints': joints, 'height': round(float(v[:BODY, 1].max()), 3)}}
    print('joints', joints)
    paint = np.select([part[:, None] == 2, part[:, None] == 3, cuff[:, None] > -0.02], [[0.8, 0.1, 0.1], [0.03, 0.03, 0.03], [0.03, 0.03, 0.03]], [0.1, 0.16, 0.45]) * ao[:, None]
    return node, neck, centre, half, (bv, bn, bf, paint)


def build(mpfb, out, preview=None):
    kit.fresh()
    body, neck, centre, half, dressed = figure(mpfb, {'universal-male-young-maxmuscle-averageweight': 0.5})
    nodes = {'body': body}
    parts = sled()
    for name, shade in zip(parts, kit.occlusion(list(parts.values()), reach=0.2)):
        sv, sn, sf = parts[name]
        nodes[name] = {'POSITION': sv, 'NORMAL': sn, 'index': sf, '_AO': shade}
    hat = helmet(centre, half)
    for name, (sv, sn, sf) in hat.items():
        nodes[name] = {'POSITION': sv, 'NORMAL': sn, 'index': sf}
    kit.write_glb(out, nodes)
    print('head centre', centre.round(3), 'half', half.round(3))
    if preview:
        tint = lambda part, c: (*part, np.tile(c, (len(part[0]), 1)))
        worn = [tint((hat[k][0] + neck, hat[k][1], hat[k][2]), c) for k, c in (('helmet', [0.7, 0.05, 0.05]), ('visor', [0.9, 0.5, 0.1]), ('trim', [0.03, 0.03, 0.03]))]
        scene = [dressed] + worn
        kit.preview(f'{preview}/slider-front.png', scene, eye=(1.3, 1.3, 2.6))
        kit.preview(f'{preview}/slider-head.png', scene, eye=(0.5, 1.72, 0.8), look=(0, 1.62, 0), size=(700, 700))
        kit.preview(f'{preview}/slider-head-back.png', scene, eye=(-0.75, 1.45, -0.55), look=(0, 1.6, 0), size=(700, 700))
        kit.preview(f'{preview}/slider-feet.png', scene, eye=(0.7, 0.45, 0.9), look=(0, 0.08, 0.05), size=(700, 500))
        kit.preview(f'{preview}/slider-hand.png', scene, eye=(0.9, 1.0, 0.7), look=(0.42, 0.92, 0.05), size=(700, 500))
        shown = [(*parts[k], V(c)[None] * nodes[k]['_AO'][:, None]) for k, c in (('pan', [0.05, 0.05, 0.06]), ('steel', [0.7, 0.7, 0.72]), ('bumpers', [0.02, 0.02, 0.02]))]
        kit.preview(f'{preview}/sled.png', shown, eye=(0.9, 0.65, 1.2), look=(0, 0.06, 0), size=(900, 600))
        kit.preview(f'{preview}/sled-under.png', shown, eye=(-0.8, 0.25, -1.2), look=(0, 0.06, 0), size=(900, 600))


def build_jumper(mpfb, out, preview=None):
    kit.fresh()
    body, *_, dressed = figure(mpfb, {'universal-male-young-averagemuscle-minweight': 0.55}, curl={}, boot=0.22)
    kit.write_glb(out, {'jumper': body})
    if preview:
        kit.preview(f'{preview}/jumper-front.png', [dressed], eye=(1.3, 1.3, 2.6))
        kit.preview(f'{preview}/jumper-boots.png', [dressed], eye=(0.75, 0.5, 0.95), look=(0, 0.13, 0.03), size=(700, 500))
        kit.preview(f'{preview}/jumper-boots-back.png', [dressed], eye=(-0.6, 0.55, -0.9), look=(0, 0.13, 0.0), size=(700, 500))
        kit.preview(f'{preview}/jumper-hand.png', [dressed], eye=(0.9, 1.0, 0.7), look=(0.42, 0.92, 0.05), size=(700, 500))


if __name__ == '__main__':
    args = sys.argv[1:]
    show = args[args.index('--preview') + 1] if '--preview' in args else None
    data = Path(__file__).resolve().parent.parent.parent / 'data'
    build(args[0], data / 'rider.glb', show)
    build_jumper(args[0], data / 'jumper.glb', show)
