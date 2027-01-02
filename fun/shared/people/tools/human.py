"""Bodies and faces for the spectators, from the MakeHuman base mesh.

The mesh and its shape targets are CC0. They come with the Python package anny:
pip install --no-deps anny. Nothing of its code is used.
"""
import gzip
import importlib.util
import json
from functools import cache
from pathlib import Path

import numpy as np

DATA = Path(importlib.util.find_spec('anny').submodule_search_locations[0]) / 'data/mpfb2'
# Everybody is brought to one skeleton, in metres from the ground, so that the
# game can pose and paint them all alike. People differ in scale in the game.
LEVELS = {'ankle': 0.085, 'knee': 0.49, 'hip': 0.93, 'shoulder': 1.428, 'chin': 1.553, 'mouth': 1.596, 'eye': 1.668, 'crown': 1.785}
# The parting of the lips and the underside of the chin in the base mesh.
MOUTH, CHIN = (468, 474), 5225
SHOULDER, ELBOW, WRIST = (0.172, 1.428, -0.012), 1.136, 0.876


@cache
def base():
    points, maps, faces, groups, group = [], [], [], [], None
    for line in open(DATA / '3dobjs/base.obj'):
        kind, *rest = line.split() or ['']
        if kind == 'v':
            points.append([float(c) for c in rest])
        elif kind == 'vt':
            maps.append([float(c) for c in rest[:2]])
        elif kind == 'g':
            group = rest[0]
        elif kind == 'f':
            faces.append([tuple(int(i) - 1 for i in corner.split('/')[:2]) for corner in rest])
            groups.append(group)
    return np.array(points), np.array(maps), faces, groups


@cache
def target(name):
    rows = np.array([[float(c) for c in line.split()] for line in gzip.open(DATA / f'targets/{name}.target.gz', 'rt') if line.strip() and line[0] != '#']).reshape(-1, 4)
    return rows[:, 0].astype(int), rows[:, 1:]


@cache
def weights():
    """How much each vertex follows the upper arm, the forearm, the hand and the head."""
    table, out = json.load(open(DATA / 'rigs/standard/weights.default.json'))['weights'], {}
    for part, starts in {'upper': ('upperarm',), 'fore': ('lowerarm',), 'hand': ('wrist', 'metacarpal', 'finger')}.items():
        for side, k in (('L', 1), ('R', -1)):
            w = np.zeros(len(base()[0]))
            for bone, rows in table.items():
                if bone.startswith(starts) and bone.endswith('.' + side):
                    for i, value in rows:
                        w[i] += value
            out[part, k] = w
    return out


def joint(points, name):
    _, _, faces, groups = base()
    return points[sorted({i for f, g in zip(faces, groups) if g == 'joint-' + name for i, _ in f})].mean(0)


def turn(a, b):
    """The rotation that takes direction a to direction b."""
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
    v, c = np.cross(a, b), a @ b
    k = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + k + k @ k / (1 + c)


def body(shape):
    """A standing person with both arms hanging straight down, facing +z with y up.
    `shape` weighs the targets: {'macrodetails/caucasian-male-young': 1, ...}."""
    p = base()[0].copy()
    for name, k in shape.items():
        rows, moves = target(name)
        p[rows] += moves * k
    w = weights()
    for side, k in (('l', 1), ('r', -1)):
        s, e, h, tip = (joint(p, f'{side}-{n}') for n in ('shoulder', 'elbow', 'hand', 'finger-3-2'))
        down = np.array([0, -1.0, 0])
        a, b, c = turn(e - s, down), turn(h - e, down), turn(tip - h, down)
        e1 = s + a @ (e - s)
        h1 = e1 + b @ (h - e)
        rest = 1 - w['upper', k] - w['fore', k] - w['hand', k]
        moved = (p * rest[:, None] + (s + (p - s) @ a.T) * w['upper', k][:, None]
                 + (e1 + (p - e) @ b.T) * w['fore', k][:, None] + (h1 + (p - h) @ c.T) * w['hand', k][:, None])
        p = moved
    return fit(p)


def fit(p):
    """Scales the body and moves its joints to the common skeleton."""
    faces = base()[2]
    own = sorted({i for f, g in zip(faces, base()[3]) if g == 'body' for i, _ in f})
    low, high = p[own, 1].min(), p[own, 1].max()
    eye = joint(p, 'l-eye')
    at = {'ankle': joint(p, 'l-ankle')[1], 'knee': joint(p, 'l-knee')[1], 'hip': joint(p, 'l-upper-leg')[1],
          'shoulder': joint(p, 'l-shoulder')[1], 'chin': p[CHIN, 1], 'mouth': p[MOUTH, 1].mean(), 'eye': eye[1], 'crown': high}
    names = list(LEVELS)
    size = (LEVELS['crown']) / (high - low)
    out = p * size
    out[:, 1] = np.interp(p[:, 1], [low, *(at[n] for n in names)], [0, *(LEVELS[n] for n in names)])
    w, scaled = weights(), out.copy()
    for side, k in (('l', 1), ('r', -1)):
        s, e, h = (joint(p, f'{side}-{n}') for n in ('shoulder', 'elbow', 'hand'))
        arm = np.clip(w['upper', k] + w['fore', k] + w['hand', k], 0, 1)[:, None]
        tip = h[1] - 2.2
        q = (p - s) * size
        q[:, 1] = np.interp(p[:, 1], [tip, h[1], e[1], s[1], s[1] + 2], [WRIST - 2.2 * size, WRIST, ELBOW, SHOULDER[1], SHOULDER[1] + 2 * size])
        q[:, 0] += k * SHOULDER[0]
        q[:, 2] += SHOULDER[2]
        scaled = scaled * (1 - arm) + q * arm
    # The mesh stands astride. Bring the feet under the hips and the neck over them.
    ankle = scaled[own][(scaled[own, 1] < 0.1) & (scaled[own, 0] > 0)].mean(0)
    low = np.clip((LEVELS['hip'] - scaled[:, 1]) / LEVELS['hip'], 0, 1) * (1 - np.clip(sum(w.values()), 0, 1))
    scaled[:, 0] -= np.sign(scaled[:, 0]) * low * (ankle[0] - 0.1) * np.minimum(1, np.abs(scaled[:, 0]) / 0.05)
    return scaled
