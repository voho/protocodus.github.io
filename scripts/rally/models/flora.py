"""The trees of the southern stages, grown in Blender: olive, holm oak, stone
pine and cypress. Branches reach for points scattered through the crown (space
colonisation), and their thickness follows from the twigs that they carry.

Leaves are cards from world/flora/southern/sprays.webp. The game lights each
crown as one volume when it loads the tree.
"""
from kit import *

import numpy as np
from scipy.spatial import cKDTree

SPRAYS = {'olive': (0, 0.5), 'holm': (0.5, 0.5), 'stonePine': (0, 0), 'cypress': (0.5, 0)}


def blobs(rng, lobes, count, hollow=0.45):
    """Points inside a union of ellipsoids (centre, radii), most of them near the surface."""
    out = []
    while len(out) < count:
        (cx, cy, cz), (rx, ry, rz) = lobes[rng.randrange(len(lobes))]
        d = Vector((rng.gauss(0, 1), rng.gauss(0, 1), rng.gauss(0, 1))).normalized()
        r = hollow + (1 - hollow) * rng.random() ** 0.6
        out.append((cx + d.x * r * rx, cy + d.y * r * ry, cz + d.z * r * rz))
    return np.array(out)


def grow(rng, stems, goals, step, reach, kill, lift=0.0):
    """Extends the stems, each a list of points, until no goal is in reach. Returns points and parents."""
    points, parents = [], []
    for stem, parent in stems:
        for p in stem:
            points.append(np.array(p, float))
            parents.append(parent)
            parent = len(points) - 1
    goals = goals.copy()
    for _ in range(160):
        if not len(goals):
            break
        far, near = cKDTree(np.array(points)).query(goals)
        pull = {}
        for g, d, i in zip(goals, far, near):
            if d < reach:
                pull[i] = pull.get(i, 0) + (g - points[i]) / max(d, 1e-6)
        if not pull:
            break
        fresh = 0
        for i, v in pull.items():
            v = v / (np.linalg.norm(v) + 1e-9) + np.array([rng.gauss(0, 0.16), rng.gauss(0, 0.16), rng.gauss(0, 0.1) + lift])
            p = points[i] + v / np.linalg.norm(v) * step
            if fresh and min(np.linalg.norm(p - q) for q in points[-fresh:]) < step * 0.3:
                continue
            points.append(p)
            parents.append(i)
            fresh += 1
        goals = goals[cKDTree(np.array(points)).query(goals)[0] > kill]
    return points, parents


def thicken(parents, tip, power):
    children = [[] for _ in parents]
    for i, p in enumerate(parents):
        if p is not None:
            children[p].append(i)
    radius = [0.0] * len(parents)
    for i in reversed(range(len(parents))):  # parents come first in the list
        radius[i] = tip if not children[i] else sum(radius[c] ** power for c in children[i]) ** (1 / power)
    return radius, children


def bark(m, path, radii, tone, sides, twist=0.0, lobe=0.0):
    verts, faces, uvs, colors = [], [], [], []
    run = 0.0
    phase = m.random.random() * 6.28
    frame = None
    for j, p in enumerate(path):
        p = Vector(p)
        d = (Vector(path[min(j + 1, len(path) - 1)]) - Vector(path[max(0, j - 1)])).normalized()
        frame = d.cross(Vector((1, 0, 0)) if abs(d.x) < 0.85 else UP).normalized() if frame is None else (frame - d * frame.dot(d)).normalized()
        other = d.cross(frame)
        if j:
            run += (p - Vector(path[j - 1])).length
        for i in range(sides + 1):
            a = i / sides * math.tau
            r = radii[j] * (1 + lobe * (math.cos(a * 3 + phase + run * twist) + 0.6 * math.sin(a * 5 - phase + run * twist * 1.4)))
            verts.append(p + frame * math.cos(a) * r + other * math.sin(a) * r)
            uvs.append((i / sides * 2, run * 0.9 + phase))
            colors.append(shade(tone, 0.86 + 0.14 * min(1, p.z / 1.5)))
            if j and i:
                q = j * (sides + 1) + i
                faces.append((q - sides - 2, q - sides - 1, q, q - 1))
    m.mesh('bark', verts, faces, colors, uvs)


def branches(m, points, parents, radius, children, tone, least, trunk=1.0, twist=0.0, lobe=0.0):
    """One tube from every fork to the next, along the thickest child."""
    starts = [(None, i) for i, p in enumerate(parents) if p is None]
    while starts:
        root, i = starts.pop()
        path = [i] if root is None else [root, i]
        while children[path[-1]]:
            order = sorted(children[path[-1]], key=lambda c: -radius[c])
            starts += [(path[-1], c) for c in order[1:]]
            path.append(order[0])
        thick = [min(radius[path[1]] * 1.15, radius[root]) if root is not None and k == 0 else radius[n] for k, n in enumerate(path)]
        if max(thick) < least:
            continue
        # Every other point is enough for a twig.
        keep = [k for k in range(len(path)) if k in (0, len(path) - 1) or thick[k] > 0.05 or k % 2 == 0]
        big = max(thick)
        bark(m, [points[path[k]] for k in keep], [thick[k] * (trunk if root is None else 1) for k in keep], tone,
             11 if big > 0.12 else 6 if big > 0.04 else 4 if big > 0.018 else 3, twist if big > 0.12 else 0, lobe if big > 0.12 else 0)


def spray(m, kind, base, heading, length, width, roll, tone, sag=0.12, span=0.496):
    """A bent card from the cut end of a spray to its tip."""
    d = Vector(heading).normalized()
    side = d.cross(UP) if abs(d.z) < 0.97 else Vector((1, 0, 0))
    side = Matrix.Rotation(roll, 3, d) @ side.normalized()
    n = side.cross(d)
    x0, y0 = SPRAYS[kind]
    verts, uvs, colors = [], [], []
    for j in range(3):
        t = j / 2
        for u in (0, 1):
            p = Vector(base) + d * length * t + side * (u - 0.5) * width + UP * math.sin(t * math.pi) * length * sag * (1 - abs(d.z))
            p += n * (u - 0.5) * math.sin(math.pi * t) * width * 0.2
            verts.append(p)
            uvs.append((x0 + 0.25 + (u - 0.5) * span, y0 + 0.002 + t * 0.496))
            colors.append((min(1, tone * (0.76 + 0.24 * t)),) * 3)
    m.mesh('leaf', verts, [(0, 1, 3, 2), (2, 3, 5, 4)], colors, uvs)


def leafy(m, kind, points, parents, radius, limit, count, length, width, rise, open_, floor=0.0):
    """Sprays on the thin wood, more at the ends, leaving it outwards."""
    rng = m.random
    thin = [i for i, r in enumerate(radius) if r <= limit and parents[i] is not None]
    middle = sum((Vector(points[i]) for i in thin), Vector()) / len(thin)
    for n in range(count):
        i = thin[int(n / count * len(thin))] if n < count * 0.7 else rng.choice(thin)
        p, q = Vector(points[i]), Vector(points[parents[i]])
        along = (p - q).normalized()
        out = (p - middle)
        out.z *= 0.6
        d = along * 0.6 + out.normalized() * 0.5 + Vector((rng.gauss(0, open_), rng.gauss(0, open_), rise + rng.gauss(0, open_ * 0.7)))
        d.normalize()
        size = rng.uniform(0.72, 1.2)
        base = p.lerp(q, rng.random() * 0.8)
        if base.z + d.z * length * size < floor:
            d.z = abs(d.z) * 0.3
        spray(m, kind, base, d, length * size, width * size * rng.uniform(0.85, 1.15), rng.uniform(-1.4, 1.4), rng.uniform(0.6, 0.92))


def olive(v):
    """An old grove tree: a twisted bole, three or four limbs and a loose, silvery head."""
    m = Model(f'olive-{v}', seed=310 + v, ground=False, ao=0)
    rng = m.random
    fork = 1.05 if v == 0 else 0.75
    lean = 0.22 if v == 0 else -0.3
    bole = [(lean * t * t, 0.12 * math.sin(t * 3), fork * t - 0.12 * (t == 0)) for t in (0, 0.12, 0.26, 0.42, 0.58, 0.74, 0.88, 1.0)]
    top = Vector(bole[-1])
    lobes, stems = [], [(bole, None)]
    count = 4 if v == 0 else 5
    for i in range(count):
        a = i / count * math.tau + rng.uniform(-0.35, 0.35)
        r = rng.uniform(1.15, 1.5)
        lobes.append(((math.cos(a) * r, math.sin(a) * r, rng.uniform(2.5, 3.5)), (rng.uniform(0.95, 1.25), rng.uniform(0.95, 1.25), rng.uniform(0.85, 1.15))))
        stems.append(([(top.x + math.cos(a) * r * k * 0.62, top.y + math.sin(a) * r * k * 0.62, top.z + 0.95 * k ** 0.8) for k in (0.3, 0.62, 1.0)], len(bole) - 1))
    lobes.append(((0.1, 0, 3.75), (1.05, 1.0, 0.95)))
    points, parents = grow(rng, stems, blobs(rng, lobes, 420), 0.2, 1.5, 0.34, 0.05)
    radius, children = thicken(parents, 0.0075, 2.05)
    swell = 0.27 / radius[0]
    radius = [r * (1 + (swell - 1) * min(1, r / radius[0]) ** 0.7) for r in radius]
    for k, more in enumerate((1.6, 1.34, 1.12, 1.0, 0.97, 0.98, 1.0, 1.0)):
        radius[k] *= more
    branches(m, points, parents, radius, children, rgb(0xb7ae9c), 0.012, twist=1.9, lobe=0.11)
    for i in range(6):
        a = i / 6 * math.tau + rng.uniform(-0.3, 0.3)
        bark(m, [(math.cos(a) * 0.62, math.sin(a) * 0.62, -0.08), (math.cos(a) * 0.38, math.sin(a) * 0.38, 0.07), (math.cos(a) * 0.12, math.sin(a) * 0.12, 0.3)], [0.05, 0.13, 0.02], rgb(0xb7ae9c), 6)
    leafy(m, 'olive', points, parents, radius, 0.022, 430, 0.86, 0.8, 0.12, 0.42, floor=1.3)
    return m


def holm(v):
    """A holm oak, dark and dense, whose skirt comes down to the height of the sheep."""
    m = Model(f'holm-{v}', seed=520 + v, ground=False, ao=0)
    rng = m.random
    fork, wide = (1.9, 3.3) if v == 0 else (1.4, 2.8)
    bole = [(0.1 * math.sin(t * 2.4), 0.14 * t, fork * t - 0.15 * (t == 0)) for t in (0, 0.25, 0.6, 1.0)]
    lobes, stems = [], [(bole, None)]
    count = 6
    for i in range(count):
        a = i / count * math.tau + rng.uniform(-0.3, 0.3)
        r = wide * rng.uniform(0.62, 0.8)
        z = rng.uniform(3.9, 5.2)
        lobes.append(((math.cos(a) * r, math.sin(a) * r, z), (wide * 0.5, wide * 0.5, 1.75)))
        stems.append(([(math.cos(a) * r * k * 0.6, 0.14 + math.sin(a) * r * k * 0.6, fork + 1.9 * k ** 0.85) for k in (0.25, 0.55, 1.0)], len(bole) - 1))
    lobes += [((0, 0, 6.6), (wide * 0.66, wide * 0.66, 1.9)), ((0.3, -0.2, 7.4), (wide * 0.4, wide * 0.4, 1.3))]
    points, parents = grow(rng, stems, blobs(rng, lobes, 560, 0.55), 0.38, 2.6, 0.62, 0.04)
    radius, children = thicken(parents, 0.012, 2.1)
    swell = 0.3 / radius[0]
    radius = [r * (1 + (swell - 1) * min(1, r / radius[0]) ** 0.7) for r in radius]
    radius[0] *= 1.4
    branches(m, points, parents, radius, children, rgb(0x9d968a), 0.02, twist=0.7, lobe=0.05)
    leafy(m, 'holm', points, parents, radius, 0.035, 640, 1.42, 1.32, 0.1, 0.5, floor=1.5)
    return m


def stone_pine(v):
    """An umbrella pine: a bare red trunk, limbs like spokes and a flat dome on top."""
    m = Model(f'stonePine-{v}', seed=733 + v, ground=False, ao=0)
    rng = m.random
    high, wide = (7.6, 5.0) if v == 0 else (6.4, 4.1)
    lean = 0.5 if v == 0 else -0.8
    bole = [(lean * t ** 1.6, 0.25 * math.sin(t * 2.6), high * t - 0.2 * (t == 0)) for t in (0, 0.08, 0.25, 0.45, 0.65, 0.84, 1.0)]
    top = Vector(bole[-1])
    lobes, stems = [], [(bole, None)]
    count = 7 if v == 0 else 6
    for i in range(count):
        a = i / count * math.tau + rng.uniform(-0.25, 0.25)
        r = wide * rng.uniform(0.62, 0.74)
        lobes.append(((top.x + math.cos(a) * r, top.y + math.sin(a) * r, high + 2.5 + rng.uniform(-0.25, 0.25)), (wide * 0.4, wide * 0.4, 0.95)))
        stems.append(([(top.x + math.cos(a) * r * k * 0.7, top.y + math.sin(a) * r * k * 0.7, high + 1.55 * k ** 0.75 - 0.3) for k in (0.22, 0.5, 0.78, 1.0)], len(bole) - 1 - (i % 3 == 0)))
    lobes += [((top.x, top.y, high + 3.1), (wide * 0.6, wide * 0.6, 1.15))] * 2
    points, parents = grow(rng, stems, blobs(rng, lobes, 520, 0.4), 0.42, 2.8, 0.66, 0.1)
    radius, children = thicken(parents, 0.013, 2.1)
    swell = 0.3 / radius[0]
    radius = [r * (1 + (swell - 1) * min(1, r / radius[0]) ** 0.7) for r in radius]
    radius[0] *= 1.35
    branches(m, points, parents, radius, children, rgb(0xe0b08e), 0.02, lobe=0.03)
    leafy(m, 'stonePine', points, parents, radius, 0.04, 560, 1.5, 1.35, 0.42, 0.42, floor=high + 0.5)
    return m


def cypress(v):
    """A column of upright fans round a trunk that hardly shows."""
    m = Model(f'cypress-{v}', seed=905 + v, ground=False, ao=0, crease=60)
    rng = m.random
    high, wide = (13.0, 1.02) if v == 0 else (12.0, 1.32)
    bark(m, [(0, 0, -0.1), (0.02, 0, 0.4), (0, 0.03, 3), (0, 0, high * 0.8)], [0.24, 0.17, 0.14, 0.03], rgb(0xa79c8c), 8)
    phase = [rng.random() * 6.28 for _ in range(4)]

    def girth(t, a):
        body = min(1, (t / 0.2 + 0.18)) ** 0.7 * (1 - max(0, (t - 0.3) / 0.7) ** 1.9) if v == 0 else min(1, (t / 0.26 + 0.22)) ** 0.7 * (1 - max(0, (t - 0.32) / 0.68) ** 1.55)
        ribs = 1 + 0.13 * math.sin(a * 3 + phase[0] + t * 5) + 0.10 * math.sin(a * 5 - phase[1] - t * 9) + 0.08 * math.sin(t * 34 + phase[2] + a)
        return wide * body * ribs
    for i in range(760):
        t = 0.012 + 0.93 * ((i + rng.random()) / 760) ** 0.86
        a = i * 2.39996 + rng.gauss(0, 0.2)
        inner = i % 5 == 0
        r = girth(t, a) * (0.4 if inner else rng.uniform(0.7, 0.93))
        size = rng.uniform(0.8, 1.2) * (1 - 0.35 * t)
        lean = rng.uniform(0.02, 0.22) if t < 0.9 else 0.02
        d = (math.cos(a + rng.gauss(0, 0.5)) * lean, math.sin(a + rng.gauss(0, 0.5)) * lean, 1)
        spray(m, 'cypress', (math.cos(a) * r, math.sin(a) * r, t * high - 0.15), d, 1.55 * size, 1.05 * size * (1.4 if inner else 1), a + math.pi / 2 + rng.gauss(0, 0.6),
              0.42 if inner else rng.uniform(0.62, 0.95), sag=0, span=0.3)
    return m


MODELS = [lambda make=make, v=v: make(v) for make in (olive, holm, stone_pine, cypress) for v in range(2)]
