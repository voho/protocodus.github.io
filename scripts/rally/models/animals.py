"""Models the cattle and the birds in Blender and packs them for the game.

    python scripts/rally/models/animals.py

Needs the bpy module of Blender 5 (pip install bpy). Writes fun/rally/world/animals.js.
The cattle stand along z with the nose at 1.9 m, as the hide in world/cattle.js expects.
"""
import json
import math
import sys
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from creature import Creature, openness  # noqa: E402
from people import pack, smooth  # noqa: E402

BODY, NECK, TAIL = 0, 1, 2
COAT, HORN, HOOF, SKIN, TAG = 0, 1, 2, 3, 4


def cattle(kind):
    """`dairy` cows are bony with a large udder, `beef` is thick and polled with a tag
    in each ear, a `buffalo` carries swept horns and a low head."""
    beef, buffalo = kind == 'beef', kind == 'buffalo'
    fat = 1.1 if beef else 1.05 if buffalo else 0.97
    c = Creature(0.07)
    # The barrel, slung between the shoulders and the hips.
    c.rod((0, 1.06, -0.62), (0, 1.03, 0.42), 0.33, 0.33, 0.86 * fat, 0.14)
    c.ball((0, 0.95, -0.14), (0.37 * fat, 0.335, 0.6), 0.12)
    c.chain([(0, 1.36, -0.98), (0, 1.385, -0.6), (0, 1.355, -0.05), (0, 1.38, 0.42), (0, 1.36, 0.72)], [0.05, 0.05, 0.045, 0.05, 0.05], 1, 0.12)
    # Hips, pins and the hollow in front of them.
    bone = 0.05 if beef else 0.065
    c.ball((0.235 * fat, 1.31, -0.6), (bone, bone, 0.075), 0.1)
    c.ball((0.11, 1.25, -1.05), (0.055, 0.06, 0.05), 0.1)
    c.rod((0.1, 1.17, -0.92), (0.1, 1.08, -0.6), 0.2, 0.24, 0.9 * fat, 0.12)
    c.ball((0.36 * fat, 1.16, -0.42), (0.05, 0.1, 0.1), 0.1, cut=True)
    # Hind leg: thigh, gaskin, the hock that points back, cannon and fetlock.
    c.rod((0.17 * fat, 1.05, -0.84), (0.2, 0.74, -0.8), 0.22 * fat, 0.13, 0.62, 0.1)
    c.chain([(0.2, 0.74, -0.83), (0.2, 0.53, -0.985), (0.19, 0.46, -0.98), (0.19, 0.16, -0.9)], [0.1, 0.056, 0.05, 0.036], 0.78, 0.05)
    c.ball((0.2, 0.55, -1.02), (0.034, 0.05, 0.035), 0.04)
    c.ball((0.19, 0.15, -0.895), (0.044, 0.048, 0.05), 0.04)
    c.rod((0.19, 0.13, -0.88), (0.19, 0.035, -0.84), 0.042, 0.06, 1, 0.03)
    # Shoulder, forearm, the flat knee and the cannon below it.
    c.rod((0.15, 1.24, 0.5), (0.22 * fat, 0.94, 0.66), 0.17, 0.15 * fat, 0.62, 0.1)
    c.chain([(0.2, 0.92, 0.6), (0.19, 0.52, 0.62)], [0.12 * fat, 0.055], 0.8, 0.07)
    c.chain([(0.19, 0.5, 0.625), (0.185, 0.16, 0.61)], [0.055, 0.035], 1, 0.03)
    c.ball((0.19, 0.49, 0.635), (0.053, 0.06, 0.05), 0.03)
    c.ball((0.185, 0.15, 0.61), (0.044, 0.048, 0.048), 0.04)
    c.rod((0.185, 0.13, 0.62), (0.185, 0.035, 0.66), 0.042, 0.06, 1, 0.03)
    # Brisket, neck and dewlap.
    c.rod((0, 0.88, 0.56), (0, 1.1, 0.72), 0.23 * fat, 0.24, 0.85, 0.12)
    c.ball((0, 0.79, 0.74), (0.1 * fat, 0.12, 0.13), 0.1)
    c.rod((0, 1.17, 0.66), (0, 1.37, 1.3), 0.27 if not beef else 0.29, 0.125 if not beef else 0.15, 0.6 if not beef else 0.72, 0.1)
    if not buffalo:
        c.chain([(0, 0.8, 0.8), (0, 0.95, 1.0), (0, 1.13, 1.22), (0, 1.25, 1.42)], [0.07, 0.065, 0.05, 0.03], 0.42, 0.07)
    # The head: brow, the long face, jaw, muzzle and eye sockets.
    c.rod((0, 1.44, 1.42), (0, 1.325, 1.72), 0.112, 0.073, 0.98, 0.05)
    c.rod((0, 1.35, 1.44), (0, 1.235, 1.76), 0.095, 0.05, 0.72, 0.06)
    c.ball((0.055, 1.33, 1.47), (0.045, 0.09, 0.1), 0.05)
    c.ball((0, 1.27, 1.84), (0.082, 0.072, 0.062), 0.05)
    c.ball((0, 1.215, 1.81), (0.058, 0.035, 0.07), 0.03)
    c.ball((0, 1.525, 1.385), (0.07, 0.05, 0.05), 0.06)
    c.ball((0.088, 1.478, 1.515), (0.027, 0.022, 0.045), 0.03)
    c.ball((0.097, 1.447, 1.53), (0.021, 0.02, 0.026), 0.012)
    c.ball((0.046, 1.283, 1.902), (0.013, 0.011, 0.014), 0.014, cut=True)
    # Ears like leaves, hollow in front.
    droop = -0.05 if beef else -0.03
    c.chain([(0.11, 1.475, 1.375), (0.19, 1.475 + droop * 0.3, 1.37), (0.27, 1.47 + droop, 1.385), (0.325, 1.465 + droop * 1.6, 1.4)], [0.026, 0.047, 0.042, 0.014], 1, 0.02)
    c.rod((0.17, 1.485, 1.425), (0.3, 1.47 + droop, 1.44), 0.034, 0.03, 1, 0.015, cut=True)
    if beef or buffalo:
        c.ball((0, 0.68, -0.52), (0.09, 0.07, 0.13), 0.08)

    low, high = (-0.5, -0.04, -1.2), (0.5, 1.64, 1.98)
    face = lambda p: np.clip(0.3 + 0.7 * smooth(p[:, 2], 1.1, 1.35) + 0.25 * smooth(p[:, 1], 0.7, 0.5), 0, 1)
    pieces = [(c, low, high, 0.0125, 2600, None, COAT)]

    tail = Creature(0.03)
    tail.chain([(0, 1.34, -1.03), (0, 1.3, -1.11), (0, 1.15, -1.14), (0, 0.8, -1.15), (0, 0.72, -1.15)], [0.04, 0.032, 0.022, 0.017, 0.022])
    tail.chain([(0, 0.72, -1.15), (0, 0.6, -1.155), (0, 0.44, -1.16)], [0.026, 0.04, 0.006], 1, 0.03)
    pieces.append((tail, (-0.08, 0.38, -1.24), (0.08, 1.42, -0.96), 0.01, 190, TAIL, COAT))

    if kind == 'dairy':
        udder = Creature(0.05)
        udder.ball((0.07, 0.7, -0.44), (0.1, 0.125, 0.16)).ball((0.075, 0.69, -0.64), (0.1, 0.14, 0.12))
        for z in (-0.4, -0.62):
            udder.rod((0.075, 0.6, z), (0.085, 0.51, z), 0.019, 0.014, 1, 0.02)
        pieces.append((udder, (-0.24, 0.46, -0.84), (0.24, 0.88, -0.22), 0.01, 300, BODY, SKIN))
    if not beef:
        horn = Creature(0.02)
        if buffalo:
            horn.chain([(0.07, 1.53, 1.4), (0.2, 1.54, 1.33), (0.33, 1.56, 1.2), (0.38, 1.62, 1.06), (0.33, 1.7, 0.98)], [0.045, 0.042, 0.034, 0.022, 0.006], 1, 0.02)
            box = (-0.46, 1.44, 0.92), (0.46, 1.78, 1.48)
        else:
            horn.chain([(0.08, 1.52, 1.39), (0.15, 1.545, 1.4), (0.205, 1.585, 1.45), (0.2, 1.64, 1.5)], [0.03, 0.026, 0.019, 0.005])
            box = (-0.26, 1.46, 1.32), (0.26, 1.68, 1.54)
        pieces.append((horn, *box, 0.008 if not buffalo else 0.0125, 260, NECK, HORN))
    else:
        tag = Creature(0.004)
        tag.ball((0.235, 1.4, 1.42), (0.03, 0.036, 0.007))
        pieces.append((tag, (-0.3, 1.34, 1.39), (0.3, 1.46, 1.45), 0.0045, 60, NECK, TAG))

    levels = {}
    for level, share in (('near', 1), ('far', 0.2)):
        made = [(*solid.skin(lo, hi, cell, max(24, count * share)), part, tint) for solid, lo, hi, cell, count, part, tint in pieces]
        everything = [(p, f) for p, _, f, _, _ in made]
        meshes = []
        for p, n, f, part, tint in made:
            # The neck starts in front of the shoulder blade; the legs and the brisket stay where they are.
            bend = smooth(p[:, 2], 0.72, 1.24) * np.maximum(smooth(p[:, 1], 0.72, 0.96), smooth(p[:, 2], 0.9, 1.0))
            if part == TAIL:
                bend = np.clip((1.33 - p[:, 1]) / 0.83, 0, 1)
            meshes.append({'p': p, 'n': n, 'f': f, 'uv': np.zeros((len(p), 2)), 'shade': openness(p, n, everything),
                           'part': np.where(bend > 0, NECK, BODY) if part is None else part, 'tint': tint, 'bend': bend})
        levels[level] = meshes
    return levels


def rook():
    """A standing crow with a strong bill, 0.47 m long with the nose along -z. The wings
    are spread; the shader folds them. `bend` is how far out along the wing a point lies."""
    c = Creature(0.03)
    c.rod((0, 0.085, 0.06), (0, 0.11, -0.08), 0.05, 0.056, 0.92, 0.04)
    c.rod((0, 0.14, -0.13), (0, 0.16, -0.17), 0.034, 0.036, 1, 0.05)
    c.chain([(0, 0.16, -0.2), (0, 0.15, -0.235), (0, 0.135, -0.26)], [0.017, 0.012, 0.003], 0.8, 0.012)
    c.rod((0, 0.08, 0.1), (0, 0.07, 0.24), 0.03, 0.012, 2.4, 0.03)
    c.chain([(0.03, 0.06, 0.01), (0.032, -0.0, -0.005), (0.034, -0.055, -0.01)], [0.018, 0.006, 0.005], 1, 0.015)
    c.chain([(0.034, -0.055, 0.02), (0.034, -0.055, -0.045)], [0.004, 0.004], 1, 0.008)
    levels = {}
    for level, count in (('near', 420), ('far', 110)):
        p, n, f = c.skin((-0.1, -0.07, -0.28), (0.1, 0.22, 0.27), 0.005, count)
        meshes = [{'p': p, 'n': n, 'f': f, 'uv': np.zeros((len(p), 2)), 'shade': openness(p, n, [(p, f)], 0.15), 'part': 0, 'tint': 0, 'bend': 0.0}]
        # A wing from the shoulder to five fingers, arched from front to back.
        fine = 15 if level == 'near' else 6
        for side in (1, -1):
            rows, points = 4, []
            for i in range(fine + 1):
                t = i / fine
                lead = -0.115 - 0.05 * math.sin(min(1, t * 1.9) * math.pi / 2) + 0.13 * max(0, t - 0.45) ** 1.5
                chord = 0.155 * (1 - 0.15 * t) * (1 - max(0, t - 0.72) ** 1.2 * 1.9)
                finger = 0.045 * max(0, t - 0.62) * (1 if i % 2 else -1) * 3 if level == 'near' else 0
                for j in range(rows):
                    s = j / (rows - 1)
                    points.append((side * (0.035 + 0.43 * t + 0.03 * s * t), 0.115 + 0.018 * math.sin(s * 2.6) - 0.02 * t * t, lead + (chord + finger) * s))
            faces = [(a, a + 1, a + rows) if k else (a + 1, a + rows + 1, a + rows) for i in range(fine) for j in range(rows - 1) for a in [i * rows + j] for k in (0, 1)]
            if side > 0:
                faces = [(a, c_, b) for a, b, c_ in faces]
            q = np.array(points)
            meshes.append({'p': q, 'n': np.tile([0.0, 1.0, 0.0], (len(q), 1)) + np.stack([0 * q[:, 0], 0 * q[:, 0], np.tile([-0.5, -0.2, 0.15, 0.4], fine + 1)], 1),
                           'f': faces, 'uv': np.zeros((len(q), 2)), 'shade': 0.9, 'part': 1, 'tint': 0, 'bend': np.repeat(np.arange(fine + 1) / fine, rows)})
        levels[level] = meshes
    return levels


def build(name):
    return rook() if name == 'rook' else cattle(name)


def main():
    names, out = ['dairy', 'beef', 'buffalo', 'rook'], {}
    with ProcessPoolExecutor(mp_context=get_context('fork')) as workers:
        for name, levels in zip(names, workers.map(build, names)):
            out[name] = {}
            for level, meshes in levels.items():
                out[name][level], vertices, faces = pack(meshes, name)
                print(name, level, vertices, 'vertices', faces, 'triangles')
    path = Path(__file__).resolve().parents[3] / 'fun/rally/world/animals.js'
    path.write_text('// Generated by scripts/rally/models/animals.py: modelled in Blender.\n'
                    f"export const animals = {json.dumps(out, separators=(',', ':'))};\n")
    print(f'{path.stat().st_size / 1024:.0f} KB')


if __name__ == '__main__':
    main()
