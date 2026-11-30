"""The mountain under Gratweg: assets/terrain/dem.bin, dem.json and far-cover.webp.

From the repository root, after `node fun/steil/tools/terrain/export-track.mjs`
whenever course.js has changed (the mountain is fitted to track.json):

    blender --background --factory-startup \
        --python fun/steil/tools/terrain/build_dem.py -- [--out DIR] [--preview DIR]

Any Python with numpy that can `import bpy` runs it too (Blender is only
here for its WebP writer). About two minutes on four cores; deterministic.
`--preview DIR` also writes dem-map.png, the shaded relief under the cover.

The place is the north side of a Valais trough, the Rhone below
Riederalp: the course comes down a sunny alp under the ridge it is named
after, onto the terrace where the village sits, above the forested wall of
a deep east-west valley. Across it, side valleys run south into a
glaciated range whose summits stand 8 to 12 km from the start line.

How it is made:
  1. Base levels and uplift: the trough, the side valleys and two valleys
     behind the ridges are given as polylines with floor heights; how high
     the ground stands over its rivers is a profile from north to south.
  2. Uplift against stream-power erosion with a talus limit, at 40 m and
     then 20 m, solved level by level of the drainage tree (no Python loop
     over cells or droplets). This draws the dendritic network and the
     sharp crests.
  3. What a drainage grid cannot draw: four horns, couloirs and ribs down
     the faces, towers along the crests, the trough's flat floor, glaciers
     filling the high hollows.
  4. The fit: near the course the ground becomes the slope the course is
     on, and the B-spline surface dem.js draws is pulled onto the centre
     line by a regularised least-squares correction.
  5. The far cover, with its sunlight marched across the DEM toward the
     one fixed sun.
"""

import json
import math
import os
import sys
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
STEIL = os.path.dirname(os.path.dirname(HERE))

# A copy of SKY.sunDir in js/config/sky.js (unit, ground to sun); dem-check
# and terrain-build-check assert the two agree.
SUN_DIR = (-0.6134, 0.6157, 0.4947)

SIZE = 1024
CELL = 20.0
# The course runs from (0, -20) to about (520, 1660); this puts it a little
# west of the middle and leaves 13 km to the south for the range.
ORIGIN_X = -10000.0
ORIGIN_Z = -7000.0
# dem.bin stores base + scale·u16: 825 m to 4101.75 m.
BASE = 825.0
SCALE = 0.05
TOP = BASE + SCALE * 65535
COVER = 2048
TAU = math.tau


# --------------------------------------------------------------------------
# Noise: gradient noise with a quintic fade (Alpen's backdrop.py), vectorised.

def _hash(ix, iz, seed):
    h = (ix * 374761393 + iz * 668265263 + seed * 1442695041) & 0xffffffff
    h = ((h ^ (h >> 13)) * 1274126177) & 0xffffffff
    return h ^ (h >> 16)


def noise(x, z, seed):
    """Roughly -1..1."""
    xi = np.floor(x)
    zi = np.floor(z)
    fx = x - xi
    fz = z - zi
    ix = xi.astype(np.int64)
    iz = zi.astype(np.int64)

    def dot(dx, dz):
        a = _hash(ix + dx, iz + dz, seed).astype(np.float64) * (TAU / 4294967296.0)
        return np.cos(a) * (fx - dx) + np.sin(a) * (fz - dz)

    a, b, c, d = dot(0, 0), dot(1, 0), dot(0, 1), dot(1, 1)
    u = fx * fx * fx * (fx * (fx * 6 - 15) + 10)
    v = fz * fz * fz * (fz * (fz * 6 - 15) + 10)
    return 1.41 * (a + u * (b - a) + v * (c - a) + u * v * (a - b - c + d))


# Each octave turned against the last, so no lattice axis survives the sum.
ROT = ((0.8, -0.6), (0.6, 0.8))


def fbm(x, z, octaves, seed, gain=0.5):
    total = np.zeros_like(x)
    amp, norm = 1.0, 0.0
    for i in range(octaves):
        total += amp * noise(x, z, seed + i)
        norm += amp
        amp *= gain
        x, z = (ROT[0][0] * x + ROT[0][1] * z) * 2.03, (ROT[1][0] * x + ROT[1][1] * z) * 2.03
    return total / norm


def ridged(x, z, octaves, seed, sharp=2.0, gain=0.5):
    """Musgrave's ridged multifractal, roughly 0..1: each octave weighted by
    the last, so the knife edges stand on the crests of the coarser ridges
    and not in the valleys between them."""
    total = np.zeros_like(x)
    weight = np.ones_like(x)
    amp, norm = 1.0, 0.0
    for i in range(octaves):
        s = np.clip(1.0 - np.abs(noise(x, z, seed + i)), 0.0, 1.0) ** sharp * weight
        weight = np.clip(s * 1.6, 0.0, 1.0)
        total += s * amp
        norm += amp
        amp *= gain
        x, z = (ROT[0][0] * x + ROT[0][1] * z) * 2.03, (ROT[1][0] * x + ROT[1][1] * z) * 2.03
    return total / norm


def smoothstep(a, b, v):
    t = np.clip((v - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0.0, 1.0)
    return b + (a - b) * h - k * h * (1.0 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def blur(a, radius, passes=3):
    """Three box passes, about a Gaussian of sigma = radius · 0.8, edges held."""
    r = max(1, int(round(radius)))
    out = a
    for _ in range(passes):
        for axis in (0, 1):
            pad = [(0, 0), (0, 0)]
            pad[axis] = (r + 1, r)
            c = np.cumsum(np.pad(out, pad, mode='edge'), axis=axis)
            hi = np.take(c, np.arange(2 * r + 1, c.shape[axis]), axis=axis)
            lo = np.take(c, np.arange(0, c.shape[axis] - 2 * r - 1), axis=axis)
            out = (hi - lo) / (2 * r + 1)
    return out


# --------------------------------------------------------------------------
# The course.

def load_track():
    with open(os.path.join(HERE, 'track.json')) as f:
        t = json.load(f)
    return {k: np.asarray(t[k], dtype=np.float64) for k in ('s', 'x', 'z', 'y')}


def distance_to_line(x, z, lx, lz):
    """Plan distance from every (x, z) to the polyline, in tiles so the
    pairwise table stays small."""
    out = np.empty(x.shape)
    ax, az = lx[:-1], lz[:-1]
    ex, ez = lx[1:] - ax, lz[1:] - az
    ll = np.maximum(ex * ex + ez * ez, 1e-9)
    fx, fz = x.ravel(), z.ravel()
    flat = out.ravel()
    for i in range(0, fx.size, 8192):
        px = fx[i:i + 8192, None]
        pz = fz[i:i + 8192, None]
        t = np.clip(((px - ax) * ex + (pz - az) * ez) / ll, 0, 1)
        flat[i:i + 8192] = np.sqrt(((px - ax - t * ex) ** 2 + (pz - az - t * ez) ** 2).min(1))
    return flat.reshape(x.shape)


def shoulder_plane(track):
    """The plane that fits the centre line: the slope the course is on."""
    a = np.stack([np.ones_like(track['x']), track['x'], track['z']], 1)
    c, *_ = np.linalg.lstsq(a, track['y'], rcond=None)
    return c


# --------------------------------------------------------------------------
# The designed landform: only where the water goes and how fast the ground
# rises. Everything between is left to the erosion.

# The trough, running west as the Rhone does: (x, z, floor altitude).
TROUGH = [(-10500, 3350, 880), (-6000, 3050, 905), (-2000, 3300, 930), (1500, 3200, 950),
          (5000, 3450, 975), (10500, 3150, 1010)]
# Behind the ridge the course is named after, a higher valley; and one
# behind the range, so its crest stands where the base levels put it.
NORTH_VALLEY = [(-10500, -5000, 1450), (-4000, -5500, 1560), (3000, -5300, 1640), (10500, -5900, 1760)]
SOUTH_VALLEY = [(-10500, 12900, 1900), (-3000, 12500, 2000), (4000, 12800, 2050), (10500, 12400, 2150)]
# The side valleys, as base levels too: the erosion cannot be trusted to
# grow a hierarchy (left alone it combs a slope into equal parallel
# gullies), so the big valleys are given and it fills in the tributaries.
# One opens into the range straight across from the course, one on either
# side of it; two tributaries come down off the ridge behind the course.
SIDE_VALLEYS = [
    [(-6200, 3200, 905), (-6500, 5600, 1260), (-7100, 7700, 1820), (-7400, 9000, 2350)],
    [(-150, 3300, 935), (300, 5500, 1290), (-300, 7500, 1800), (300, 8800, 2400)],
    [(6000, 3350, 980), (6500, 5600, 1350), (5900, 7600, 1880), (6600, 8900, 2420)],
    [(-3900, 3150, 920), (-3700, 900, 1260), (-3300, -1500, 1760), (-2900, -3200, 2250)],
    [(4400, 3400, 970), (4600, 700, 1330), (5100, -1800, 1800), (5600, -3300, 2250)],
]
# Altitude across the map from north to south, for the border and the seed.
PROFILE = [(-7000, 2050), (-5400, 1560), (-2600, 2750), (0, 2050), (1700, 1650), (3300, 920),
           (5000, 1900), (8000, 2900), (10300, 3300), (13500, 2700)]
# How high the ground stands over its rivers (U/K, metres): channels settle
# at a slope of this over the square root of their catchment. Low on the
# sunny side, high in the range.
RATIO = [(-7000, 300), (-5400, 180), (-2600, 650), (0, 480), (1800, 330), (3300, 100),
         (4600, 260), (6500, 330), (8000, 680), (9500, 830), (10800, 800), (13500, 480)]


def polyline(x, z, nodes):
    """Distance to a polyline and the interpolated third value of its
    nearest point (or None for plain (x, z) nodes)."""
    dist = np.full(np.shape(x), 1e18)
    value = np.zeros(np.shape(x))
    for a, b in zip(nodes[:-1], nodes[1:]):
        ex, ez = b[0] - a[0], b[1] - a[1]
        t = np.clip(((x - a[0]) * ex + (z - a[1]) * ez) / (ex * ex + ez * ez), 0.0, 1.0)
        dd = (x - a[0] - ex * t) ** 2 + (z - a[1] - ez * t) ** 2
        closer = dd < dist
        dist = np.where(closer, dd, dist)
        if len(a) > 2:
            value = np.where(closer, a[2] + (b[2] - a[2]) * t, value)
    return np.sqrt(dist), value


def profile(table, z):
    return np.interp(z, [p[0] for p in table], [p[1] for p in table])


def shoulder(x, z, track):
    """The slope the course is on: the plane through the centre line, bent
    toward each stretch of it by a broad weighted mean of how far the line
    sits off the plane, so the fit later has metres to do, not tens."""
    c = shoulder_plane(track)
    tx, tz, ty = track['x'], track['z'], track['y']
    miss = ty - (c[0] + c[1] * tx + c[2] * tz)
    num = np.zeros(np.shape(x))
    den = np.zeros(np.shape(x))
    for i in range(len(tx)):
        w = np.exp(-((x - tx[i]) ** 2 + (z - tz[i]) ** 2) / (2 * 220.0 ** 2))
        num += w * miss[i]
        den += w
    return c[0] + c[1] * x + c[2] * z + num / (den + 0.5)


def landform(x, z, cell):
    """The starting ground, what holds still, and the uplift."""
    trough_d, trough_floor = polyline(x, z, TROUGH)
    # Ridged relief, warped so no crest runs straight, for the first
    # drainage to find its way through: the erosion keeps the network it
    # starts with, so this is what makes it branch.
    wx = x + 1200 * fbm(x / 6000, z / 6000, 3, 3)
    wz = z + 1200 * fbm(x / 6000, z / 6000, 3, 5)
    relief = 250 + 450 * smoothstep(4000, 9000, z) + 200 * smoothstep(-500, -2500, z)
    # The regional slope is left mostly to the uplift: on a steep seed every
    # river would run straight down it, side by side like a comb.
    seed = 1000 + 0.2 * (profile(PROFILE, z) - 1000) + relief * (ridged(wx / 3200, wz / 3200, 6, 7, sharp=1.6) - 0.45) * 2
    seed = np.minimum(seed, trough_floor + 0.5 * trough_d)

    fixed = np.zeros(x.shape, bool)
    fixed[0, :] = fixed[-1, :] = fixed[:, 0] = fixed[:, -1] = True
    for nodes in [TROUGH, NORTH_VALLEY, SOUTH_VALLEY] + SIDE_VALLEYS:
        # Side valleys meander with the warp; the long valleys run true.
        d, floor = polyline(wx, wz, nodes) if nodes in SIDE_VALLEYS else polyline(x, z, nodes)
        seed = np.minimum(seed, floor + 0.35 * d)
        on = d < 0.75 * cell
        seed = np.where(on, floor, seed)
        fixed |= on

    # Massifs and cols: the uplift swells and sags along the ranges.
    swell = 0.75 + 0.5 * smoothstep(-0.5, 0.5, fbm(x / 5000, z / 5000, 3, 13))
    ratio = profile(RATIO, z) * swell * (1 + 0.15 * fbm(x / 900, z / 900, 3, 17))
    return seed, fixed, ratio


# --------------------------------------------------------------------------
# What a drainage grid cannot draw, and the course's own slope.

def carve_trough(h, x, z):
    """The trough's flat floor: glaciers, not the river, widened it."""
    d, floor = polyline(x, z, TROUGH)
    d = d + 60 * fbm(x / 2500, z / 2500, 2, 19)
    out = np.maximum(0.0, d - 330)
    return smin(h, floor + 8 * fbm(x / 700, z / 700, 2, 23) + 4 + 0.7 * out, 60)


def fit_shoulder(h, x, z, track, dist):
    """Under the course the ground is the shoulder; the eroded relief fades
    in from a couple of hundred metres off the line, and over a kilometre and
    a half the eroded ground's own mean takes back over from the shoulder's,
    so the shoulder is a spur of the mountain rather than a shelf on it."""
    relief = h - blur(h, 16)
    home = shoulder(x, z, track)
    held = 1 - smoothstep(700, 1700, dist)
    texture = smoothstep(150, 700, dist)
    return h + held * (home + texture * relief - h)


def pyramid(x, z, cx, cz, peak, turn, reach, faces=4, power=0.86, seed=600):
    """A horn (after Alpen's backdrop.py): glacier-cut faces meeting at
    arêtes, concave the whole way down, each face its own steepness."""
    dx, dz = x - cx, z - cz
    r = np.sqrt(dx * dx + dz * dz) + 1e-6
    a = np.arctan2(dz, dx) + turn
    sector = TAU / faces
    which = np.floor(np.mod(a, TAU) / sector)
    local = np.mod(a, sector) - sector / 2
    face = r * np.cos(local) / math.cos(sector / 2)
    arete = 1 - np.abs(local) / (sector / 2)
    norm = face * (1 - 0.18 * arete ** 6)
    steep = 1 + 0.22 * np.sin(which * 2.39 + seed)
    drop = reach ** (1 - power) * norm ** power * steep
    # Shoulders on the arêtes, a third and two thirds of the way down, where
    # the ridge eases and then steepens again.
    step = sum(smoothstep(f * reach - 140, f * reach + 140, norm) for f in (0.3, 0.62))
    return peak - drop - 120 * step * arete ** 2


def glaciers(h, x, z):
    """Ice: above about 2700 m the hollows fill to a smooth surface a few
    tens of metres under the broad mean of the ground round them, so the ice
    lies in the cirques and the upper valleys and the arêtes and summits
    stand out of it; below, the surface sinks under the ground and the
    tongues end on their own. Returns the ground with its ice and the ice
    thickness."""
    gz, gx = np.gradient(blur(h, 8), CELL)
    north = np.clip(-gz / (np.hypot(gx, gz) + 1e-6), -1, 1)
    line = 2850 - 120 * north + 80 * fbm(x / 2500, z / 2500, 2, 29)
    mean = blur(h, 22)
    surface = mean - 30 - 0.35 * np.maximum(0, line - mean)
    ice = np.maximum(0, surface - h) * smoothstep(line - 400, line, mean)
    ice = blur(ice, 2)
    return h + ice, ice


def horns(h, x, z):
    """The summits a range is known by: four horns of four or three
    glacier-cut faces, highest across the valley that opens opposite the
    course. Faces and couloirs are added after, with the rest."""
    for cx, cz, peak, turn, reach, faces, seed in [
            (-3400, 9400, 4120, 0.4, 2300, 4, 610),
            (3100, 9900, 4080, 1.1, 2400, 3, 620),
            (8600, 10500, 4000, 0.8, 2100, 3, 630),
            (-8800, 10300, 3960, 0.2, 2000, 4, 640)]:
        h = smax(h, pyramid(x, z, cx, cz, peak, turn, reach, faces=faces, seed=seed), 120)
    return h


def faces(h, x, z):
    """What a 40 m drainage grid cannot draw on a mountain face: couloirs
    and the ribs between them running down the fall line, a broken crest of
    towers and notches, and rock bands across the steep ground. Noise read
    fast across the slope and slowly down it draws stripes that run
    downhill (Alpen's backdrop.py)."""
    gz, gx = np.gradient(blur(h, 6), CELL)
    g = np.hypot(gx, gz) + 1e-6
    ux, uz = gx / g, gz / g
    across = x * uz - z * ux
    down = x * ux + z * uz
    n1 = noise(across / 170.0, down / 800.0, 81)
    n2 = noise(across / 65.0 + 7.1, down / 330.0, 82)
    couloirs = (1 - np.abs(n1)) ** 3 * 0.7 + (1 - np.abs(n2)) ** 3 * 0.3
    steep = smoothstep(0.35, 0.9, g)
    high = smoothstep(1500, 3000, h)
    h = h - couloirs * steep * (25 + 70 * high)
    crest = ridged(x / 700, z / 700, 5, 83, sharp=1.7) - 0.5
    h = h + crest * (20 + 90 * high) * smoothstep(0.25, 0.7, g)
    # Towers and notches along the crests, where the ground stands proud of
    # its surroundings, so no ridge rises to the divide as a smooth ramp.
    proud = smoothstep(5, 40, h - blur(h, 8))
    h = h + proud * (ridged(x / 450, z / 450, 4, 85, sharp=2.0) - 0.45) * (50 + 130 * high)
    bands = np.sin(h / 55.0 + 2.5 * fbm(x / 600, z / 600, 2, 84))
    return h + 9 * bands * smoothstep(0.6, 1.0, g) * high


def cap(h):
    """Summits above 3900 m are pressed down so none passes 4100 m: the
    stored range ends at 4101.75 m."""
    over = np.maximum(0, h - 3900)
    return h - over + 200 * np.tanh(over / 200)


# --------------------------------------------------------------------------
# Erosion on the grid. Index arithmetic is over flat arrays.

OFFSETS = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]


def receivers(h, cell, rng):
    """Steepest-descent neighbour of every node (itself at pits and at the
    border, where water leaves the map) and the distance to it. Each drop
    is jittered before the comparison: with only eight directions to choose
    from, strict steepest descent draws every slope as facets at multiples
    of 45 degrees; a different random choice each round averages them out."""
    n = h.shape[0]
    padded = np.pad(h, 1, mode='edge')
    index = np.arange(h.size).reshape(h.shape)
    best = np.zeros_like(h)
    rcv = index.copy()
    length = np.full_like(h, cell)
    for dz, dx in OFFSETS:
        d = cell * math.hypot(dx, dz)
        drop = (h - padded[1 + dz:1 + dz + n, 1 + dx:1 + dx + n]) / d
        drop = np.where(drop > 0, drop * (1 + 0.6 * rng.random(h.shape)), drop)
        better = drop > best
        best = np.where(better, drop, best)
        rcv = np.where(better, index + dz * n + dx, rcv)
        length = np.where(better, d, length)
    edge = np.zeros(h.shape, bool)
    edge[0, :] = edge[-1, :] = edge[:, 0] = edge[:, -1] = True
    rcv[edge] = index[edge]
    return rcv.ravel(), length.ravel()


def levels(rcv):
    """Nodes grouped by how many steps they lie from their outlet, found by
    pointer doubling; returns the order and where each level starts."""
    jump = rcv.copy()
    depth = (rcv != np.arange(rcv.size)).astype(np.int32)
    while True:
        nxt = jump[jump]
        if np.array_equal(nxt, jump):
            break
        depth = depth + depth[jump]
        jump = nxt
    order = np.argsort(depth, kind='stable')
    starts = np.searchsorted(depth[order], np.arange(depth.max() + 2))
    return order, starts


def drainage(rcv, order, starts, cell):
    area = np.full(rcv.size, cell * cell)
    for d in range(len(starts) - 2, 0, -1):
        ids = order[starts[d]:starts[d + 1]]
        np.add.at(area, rcv[ids], area[ids])
    return area


def erode(h, uplift, k, fixed, iterations, cell, talus):
    """Uplift against stream-power erosion, dh/dt = U - K·A^0.5·S, solved
    implicitly from the outlets upward (Braun and Willett 2013), so any step
    is stable; then hillslopes slump to the angle of repose. Run long enough,
    channels settle at S = (U/K)/sqrt(A) and the ridges between them at the
    talus angle: a dendritic network with sharp crests, which is what a
    range shaped by water looks like. `fixed` nodes (the map's border and
    the valley floors the rivers drain to) hold their starting height."""
    shape = h.shape
    held = h[fixed].copy()
    h = h.copy()
    rng = np.random.default_rng(1291)
    for _ in range(iterations):
        h += uplift
        h[fixed] = held
        rcv, length = receivers(h, cell, rng)
        order, starts = levels(rcv)
        area = drainage(rcv, order, starts, cell)
        f = (k * np.sqrt(area) / length).reshape(shape)
        f[fixed] = 0
        f = f.ravel()
        # A slope steeper than the angle of repose fails into the channel
        # below it, which is what carries the uplift away from the ridges.
        rise = np.where(fixed, np.inf, talus * (0.75 + 0.25 * rng.random(shape))).ravel() * length
        flat = h.ravel()
        for d in range(1, len(starts) - 1):
            ids = order[starts[d]:starts[d + 1]]
            below = flat[rcv[ids]]
            here = flat[ids]
            fi = f[ids]
            flat[ids] = np.minimum(np.where(here > below, (here + fi * below) / (1 + fi), here), below + rise[ids])
        # Single-node pits fill to their lowest neighbour, so a hollow drains
        # into the network instead of ending it.
        padded = np.pad(h, 1, mode='edge')
        low = np.min([padded[1 + dz:1 + dz + shape[0], 1 + dx:1 + dx + shape[1]] for dz, dx in OFFSETS], 0)
        pit = (h < low) & ~fixed
        h[pit] = low[pit] + 0.01
        h = thermal(h, talus, 2, cell)
        h[fixed] = held
    return h


def thermal(h, talus, iterations, cell, rate=0.4):
    """Material above the angle of repose slides to the neighbour below,
    along both axes and both diagonals."""
    h = h.copy()
    for _ in range(iterations):
        for (sa, sb, d) in (((slice(None), slice(0, -1)), (slice(None), slice(1, None)), cell),
                            ((slice(0, -1), slice(None)), (slice(1, None), slice(None)), cell),
                            ((slice(0, -1), slice(0, -1)), (slice(1, None), slice(1, None)), cell * 1.4142),
                            ((slice(0, -1), slice(1, None)), (slice(1, None), slice(0, -1)), cell * 1.4142)):
            diff = h[sa] - h[sb]
            limit = 0.5 * (talus[sa] + talus[sb]) * d
            move = rate * 0.5 * np.sign(diff) * np.maximum(np.abs(diff) - limit, 0)
            h[sa] -= move
            h[sb] += move
    return h


# --------------------------------------------------------------------------
# The surface dem.js draws: a uniform cubic B-spline through the nodes.

def bspline_weights(u):
    u2 = u * u
    u3 = u2 * u
    return ((1 - 3 * u + 3 * u2 - u3) / 6, (4 - 6 * u2 + 3 * u3) / 6,
            (1 + 3 * u + 3 * u2 - 3 * u3) / 6, u3 / 6)


def dem_at(heights, x, z):
    """dem.js's at(), the border row repeated beyond the grid."""
    gx = (np.asarray(x) - ORIGIN_X) / CELL
    gz = (np.asarray(z) - ORIGIN_Z) / CELL
    ix = np.floor(gx).astype(np.int64)
    iz = np.floor(gz).astype(np.int64)
    wx = bspline_weights(gx - ix)
    wz = bspline_weights(gz - iz)
    last = heights.shape[0] - 1
    out = np.zeros(np.shape(gx))
    for j in range(4):
        row = np.clip(iz - 1 + j, 0, last)
        acc = np.zeros(np.shape(gx))
        for i in range(4):
            acc += wx[i] * heights[row, np.clip(ix - 1 + i, 0, last)]
        out += wz[j] * acc
    return out


# The fit's stiffness (thin-plate weight against a metre of miss) round the
# bends, and the curvature (1/m) at which a sample of the line counts half.
# Found by trial against course-check's sight lines and dem-check's 10 m:
# below about 160 the hairpins at 1000 and 1100 m hide their exits, above
# about 260 the misses pass 10 m.
SMOOTH = 180.0
BEND = 0.01


def densify(track, step=2.0):
    """The centre line every `step` metres, Catmull-Rom through the 10 m
    samples of track.json: closer to the arcs than the chords are, though in
    a 5.5 m hairpin still not on them (hence `trust` in the fit)."""
    x, z, y = track['x'], track['z'], track['y']
    n = len(x)
    out = [[], [], []]
    per = int(round(10.0 / step))
    for i in range(n - 1):
        idx = [max(i - 1, 0), i, i + 1, min(i + 2, n - 1)]
        for j in range(per):
            u = j / per
            w = (-0.5 * u ** 3 + u * u - 0.5 * u, 1.5 * u ** 3 - 2.5 * u * u + 1,
                 -1.5 * u ** 3 + 2 * u * u + 0.5 * u, 0.5 * u ** 3 - 0.5 * u * u)
            for k, a in enumerate((x, z, y)):
                out[k].append(sum(w[m] * a[idx[m]] for m in range(4)))
    for k, a in enumerate((x, z, y)):
        out[k].append(a[-1])
    return [np.asarray(a) for a in out]


def fit_to_track(h, track, dist):
    """Bend the B-spline surface dem.js draws onto the centre line, by the
    smoothest correction that does it: least squares on the densified line
    plus a thin-plate penalty on the correction, over the nodes within
    400 m of the course and zero beyond, solved by conjugate gradients.
    Exact interpolation would buy nothing: ground.js bends the mountain the
    last metres itself, spreading the miss sideways, and a miss that changes
    fast along the line becomes a bump between the legs of a switchback that
    hides the trail beyond it. So the miss is kept small and slow instead."""
    tx, tz, ty = densify(track)
    # Curvature from the turn of the densified line. Hairpins are where 10 m
    # samples say least and where the bump would hide most, so the surface
    # there is mostly carried over from the legs either side.
    heading = np.unwrap(np.arctan2(np.diff(tx), np.diff(tz)))
    turn = np.abs(np.gradient(heading)) / 2.0
    trust = 1 / (1 + (np.concatenate([turn, turn[-1:]]) / BEND) ** 2)
    gx = (tx - ORIGIN_X) / CELL
    gz = (tz - ORIGIN_Z) / CELL
    ix = np.floor(gx).astype(np.int64)
    iz = np.floor(gz).astype(np.int64)
    wx = bspline_weights(gx - ix)
    wz = bspline_weights(gz - iz)
    index = np.stack([(iz - 1 + j) * SIZE + ix - 1 + i for j in range(4) for i in range(4)], 1)
    weight = np.stack([wz[j] * wx[i] for j in range(4) for i in range(4)], 1)
    free = (dist < 400).ravel()

    def laplace(d):
        g = d.reshape(SIZE, SIZE)
        p = np.pad(g, 1)
        return (p[:-2, 1:-1] + p[2:, 1:-1] + p[1:-1, :-2] + p[1:-1, 2:] - 4 * g).ravel()

    # Stiff round the hairpins, compliant elsewhere, so the line's ends and
    # the long straights still sit within a metre or two.
    bends = turn > 2 * BEND
    nodes_x = ORIGIN_X + CELL * (np.arange(SIZE * SIZE) % SIZE)
    nodes_z = ORIGIN_Z + CELL * (np.arange(SIZE * SIZE) // SIZE)
    near = np.full(SIZE * SIZE, 1e9)
    ids = np.flatnonzero(free)
    for bx, bz in zip(tx[:-1][bends], tz[:-1][bends]):
        near[ids] = np.minimum(near[ids], np.hypot(nodes_x[ids] - bx, nodes_z[ids] - bz))
    stiffness = SMOOTH * (0.02 + np.exp(-(near / 120.0) ** 2))

    def apply(d):
        at = trust * (weight * d[index]).sum(1)
        out = np.zeros_like(d)
        np.add.at(out, index.ravel(), (weight * at[:, None]).ravel())
        out += laplace(stiffness * laplace(d) * free)
        return out * free

    flat = h.ravel().copy()
    miss = ty - (weight * flat[index]).sum(1)
    rhs = np.zeros_like(flat)
    np.add.at(rhs, index.ravel(), (weight * (trust * miss)[:, None]).ravel())
    rhs *= free
    d = np.zeros_like(flat)
    r = rhs.copy()
    p = r.copy()
    rr = r @ r
    for _ in range(600):
        ap = apply(p)
        alpha = rr / (p @ ap)
        d += alpha * p
        r -= alpha * ap
        new = r @ r
        if new < 1e-10 * (rhs @ rhs):
            break
        p = r + new / rr * p
        rr = new
    h = (flat + d).reshape(SIZE, SIZE)
    return h, ty - (weight * h.ravel()[index]).sum(1)


# --------------------------------------------------------------------------
# The far cover: 2048² texels of 10 m over the DEM, row 0 at the north edge
# (z = ORIGIN_Z), column 0 at the west (x = ORIGIN_X).

def sample(a, x, z, origin_x, origin_z, cell):
    """Bilinear, border held."""
    gx = np.clip((x - origin_x) / cell, 0, a.shape[1] - 1.0001)
    gz = np.clip((z - origin_z) / cell, 0, a.shape[0] - 1.0001)
    ix = gx.astype(np.int64)
    iz = gz.astype(np.int64)
    u = gx - ix
    v = gz - iz
    return ((a[iz, ix] * (1 - u) + a[iz, ix + 1] * u) * (1 - v)
            + (a[iz + 1, ix] * (1 - u) + a[iz + 1, ix + 1] * u) * v)


def sunlight(hc, cell):
    """Sun visibility at every node: the steepest rise of the ground toward
    the sun along its bearing, against the sun's own elevation, the edge
    softened over ±1.7 degrees. The march stops at 9 km, past any shadow the
    range can throw."""
    flat = math.hypot(SUN_DIR[0], SUN_DIR[2])
    ux, uz = SUN_DIR[0] / flat, SUN_DIR[2] / flat
    elevation = math.atan2(SUN_DIR[1], flat)
    n = hc.shape[0]
    jz, jx = np.mgrid[0:n, 0:n].astype(np.float64)
    worst = np.full(hc.shape, -1e9)
    t = cell
    while t < 9000:
        rise = (sample(hc, jx + t * ux / cell, jz + t * uz / cell, 0, 0, 1) - hc) / t
        np.maximum(worst, rise, out=worst)
        t = t * 1.1 + cell
    return 1 - smoothstep(-0.03, 0.03, np.arctan(worst) - elevation)


def far_cover(heights, ice):
    """RGBA bytes: R snow and ice, G bare ground (0 soil, 0.5 scree, 1 rock),
    B forest density, A sun visibility × ambient occlusion."""
    cell = SIZE * CELL / COVER
    t = (np.arange(COVER) + 0.5) * cell
    x, z = np.meshgrid(ORIGIN_X + t, ORIGIN_Z + t)
    h = dem_at(heights, x, z)
    # Classified on the ground smoothed over about 30 m: what a texel holds
    # is seen from a kilometre off, and speckle from the couloirs would only
    # cost bytes.
    gz, gx = np.gradient(blur(h, 2), cell)
    slope = np.hypot(gx, gz)
    # +1 facing north (the ground falls toward -z), -1 facing south.
    north = np.clip(-gz / (slope + 1e-6), -1, 1) * smoothstep(0.05, 0.25, slope)
    wob = fbm(x / 900, z / 900, 3, 91)

    # Rock where it is too steep for soil to stay, more of it the higher.
    rock = smoothstep(0.72 + 0.08 * wob, 0.95 + 0.08 * wob, slope)
    rock = np.maximum(rock, smoothstep(0.5, 0.75, slope) * smoothstep(2600, 3100, h + 150 * wob))
    # Scree: the fans under the cliffs (rock a few tens of metres up the
    # fall line) and the rubble of the high ground above the pastures.
    up = blur(rock, 3)
    above = sample(up, x - 50 * gx / (slope + 1e-6), z - 50 * gz / (slope + 1e-6), ORIGIN_X + 0.5 * cell, ORIGIN_Z + 0.5 * cell, cell)
    fans = smoothstep(0.2, 0.6, above) * smoothstep(0.2, 0.4, slope)
    rubble = smoothstep(2350, 2750, h + 200 * wob) * smoothstep(0.15, 0.4, slope)
    scree = np.maximum(fans, rubble) * (1 - rock)
    bare = np.clip(rock + 0.5 * scree, 0, 1)

    # Snow: summer leaves it above about 2900 m on north faces and 3200 m on
    # south faces, never on rock too steep to hold it; and the glaciers.
    line = 3050 - 150 * north + 70 * fbm(x / 1500, z / 1500, 3, 92)
    snow = smoothstep(line - 60, line + 120, h) * (1 - smoothstep(0.85, 1.25, slope))
    # A few late patches in the hollows of the north faces below the line.
    hollow = smoothstep(2, 12, blur(h, 6) - h)
    snow = np.maximum(snow, hollow * smoothstep(line - 350, line - 100, h) * np.clip(north, 0, 1) * (1 - rock))
    glacier = smoothstep(1.0, 6.0, sample(ice, x, z, ORIGIN_X, ORIGIN_Z, CELL))
    snow = np.maximum(snow, glacier)

    # Forest: larch and spruce up to a treeline near 1950 m, higher on the
    # sunny faces, ragged with tongues up the ribs; open on the valley floor
    # (meadows and villages), on rock and scree, and down the avalanche
    # chutes of the steep slopes.
    treeline = 1950 + 70 * -north + 90 * fbm(x / 1700, z / 1700, 3, 93) + 50 * fbm(x / 400, z / 400, 3, 94)
    belt = smoothstep(treeline + 40, treeline - 120, h)
    stands = smoothstep(-0.55, -0.05, fbm(x / 300, z / 300, 3, 95) + 0.35 * (1 - belt))
    trough_d, trough_floor = polyline(x, z, TROUGH)
    fields = (1 - smoothstep(0.08, 0.2, slope)) * (1 - smoothstep(60, 160, h - trough_floor))
    across = (x * -gz + z * gx) / (slope + 1e-6)
    downhill = (x * gx + z * gz) / (slope + 1e-6)
    chute = smoothstep(0.62, 0.78, 1 - np.abs(fbm(across / 140, downhill / 2200, 2, 96)))
    chute *= smoothstep(0.5, 0.7, slope) * smoothstep(-0.2, 0.3, fbm(x / 2500, z / 2500, 2, 97))
    forest = belt * stands * (1 - fields) * (1 - chute) * (1 - smoothstep(0.75, 0.95, slope))
    forest *= (1 - bare) * (1 - snow)

    # Sunlight times occlusion: the open sky a point sees, from how far it
    # lies below the mean of the ground around it at three widths.
    occluded = sum(np.clip((blur(h, r) - h) / (r * cell), 0, 0.5) for r in (4, 15, 50))
    ao = np.clip(1 - 0.9 * occluded, 0.35, 1)
    sun = sample(sunlight(heights, CELL), x, z, ORIGIN_X, ORIGIN_Z, CELL)
    light = sun * ao

    # 32 levels a channel (64 for the light) on a texel-wide blur: sampled
    # with filtering nobody sees the steps, and the file is half the size.
    layers = []
    for value, levels in ((snow, 32), (blur(bare, 1, 1), 32), (blur(forest, 1, 1), 32), (light, 64)):
        layers.append(np.rint(np.rint(np.clip(value, 0, 1) * (levels - 1)) * 255 / (levels - 1)))
    rgba = np.stack(layers, -1).astype(np.uint8)
    # The WebP coder throws away the colour of a texel whose alpha is 0, and
    # here alpha is light, not coverage: the deepest shadow keeps 1/255.
    rgba[..., 3] = np.maximum(rgba[..., 3], 1)
    return rgba


def save_webp(path, rgba):
    """Through Blender's image writer (no PIL here). Quality 100 is
    lossless, which these are: four unrelated numbers per texel, which a
    lossy coder's colour transform and chroma subsampling would bleed into
    each other. Read back and compared, so a premultiplied or flipped write
    cannot pass."""
    import bpy
    n = rgba.shape[0]
    img = bpy.data.images.new(os.path.basename(path), n, n, alpha=True, is_data=True)
    img.alpha_mode = 'STRAIGHT'
    # Blender stores rows bottom-up.
    img.pixels.foreach_set((np.flipud(rgba) / 255.0).astype(np.float32).ravel())
    img.file_format = 'WEBP'
    img.save(filepath=path, quality=100)
    bpy.data.images.remove(img)
    back = bpy.data.images.load(path)
    back.colorspace_settings.is_data = True
    back.alpha_mode = 'STRAIGHT'
    pixels = np.empty(n * n * 4, np.float32)
    back.pixels.foreach_get(pixels)
    bpy.data.images.remove(back)
    got = np.flipud(np.rint(pixels.reshape(n, n, 4) * 255).astype(np.int16))
    error = np.abs(got - rgba).max(axis=(0, 1))
    assert error.max() <= 1, f'{path}: channels changed on the way through the file by {error}'
    return os.path.getsize(path)


# --------------------------------------------------------------------------
# Main.

def upsample(a):
    """Twice the resolution, Catmull-Rom along each axis."""
    def axis(a, ax):
        p = np.pad(a, [(1, 2) if i == ax else (0, 0) for i in range(2)], mode='edge')
        n = a.shape[ax]
        take = lambda o: np.take(p, np.arange(o, o + n), axis=ax)
        p0, p1, p2, p3 = take(0), take(1), take(2), take(3)
        half = (-p0 + 9 * p1 + 9 * p2 - p3) / 16
        out = np.stack([p1, half], axis=ax + 1)
        shape = list(a.shape)
        shape[ax] *= 2
        return out.reshape(shape)
    return axis(axis(a, 0), 1)


def build(out_dir, preview_dir):
    started = time.time()
    clock = lambda what: print(f'{what}: {time.time() - started:.1f} s', flush=True)
    track = load_track()

    # Shaped at 40 m, where a few hundred rounds of erosion are cheap, then
    # finished at the full 20 m.
    coarse = SIZE // 2
    cx, cz = np.meshgrid(ORIGIN_X + 2 * CELL * np.arange(coarse), ORIGIN_Z + 2 * CELL * np.arange(coarse))
    h, fixed, ratio = landform(cx, cz, 2 * CELL)
    clock('landform')
    k = 0.03
    # Gentle low down, steep high up: the concave profile of a glaciated face.
    talus = 0.62 + 0.7 * smoothstep(1500, 3300, profile(PROFILE, cz))
    h = erode(h, k * ratio, k, fixed, 200, 2 * CELL, talus)
    clock(f'erosion at 40 m, {h.min():.0f}..{h.max():.0f} m')

    nodes_x, nodes_z = np.meshgrid(ORIGIN_X + CELL * np.arange(SIZE), ORIGIN_Z + CELL * np.arange(SIZE))
    _, fixed, ratio = landform(nodes_x, nodes_z, CELL)
    h = upsample(h)
    talus = 0.62 + 0.7 * smoothstep(1500, 3300, h)
    h = erode(h, k * ratio, k, fixed, 30, CELL, talus)
    clock(f'erosion at 20 m, {h.min():.0f}..{h.max():.0f} m')

    # Drawn on a grid, every long river runs along a row, a column or a
    # diagonal; read back through a gentle warp, they wander.
    wx = nodes_x + 160 * fbm(nodes_x / 3000, nodes_z / 3000, 2, 25)
    wz = nodes_z + 160 * fbm(nodes_x / 3000, nodes_z / 3000, 2, 27)
    h = sample(h, wx, wz, ORIGIN_X, ORIGIN_Z, CELL)
    # Rugged here, subdued there: the relief over the broad form swells and
    # sags, which is what puts summits and cols along a crest.
    broad = blur(h, 60)
    h = broad + (h - broad) * (1 + 0.3 * fbm(nodes_x / 3500, nodes_z / 3500, 3, 33))
    h = horns(h, nodes_x, nodes_z)
    h = faces(h, nodes_x, nodes_z)
    h = thermal(h, 0.8 + 0.7 * smoothstep(1500, 3300, h), 6, CELL)
    h = carve_trough(h, nodes_x, nodes_z)
    h, ice = glaciers(h, nodes_x, nodes_z)
    h = cap(h)
    dist = distance_to_line(nodes_x, nodes_z, track['x'], track['z'])
    h = fit_shoulder(h, nodes_x, nodes_z, track, dist)
    clock('trough, glaciers, shoulder')
    h, miss = fit_to_track(h, track, dist)
    clock(f'fit: the centre line within {np.abs(miss).max():.2f} m')

    words = np.rint((np.clip(h, BASE, TOP) - BASE) / SCALE).astype('<u2')
    os.makedirs(out_dir, exist_ok=True)
    words.tofile(os.path.join(out_dir, 'dem.bin'))
    meta = {'size': SIZE, 'cell': int(CELL), 'originX': int(ORIGIN_X), 'originZ': int(ORIGIN_Z),
            'base': int(BASE), 'scale': SCALE, 'sunDir': list(SUN_DIR)}
    with open(os.path.join(out_dir, 'dem.json'), 'w') as f:
        f.write(json.dumps(meta) + '\n')
    # The cover is made from what the game will read, not from h.
    stored = BASE + SCALE * words.astype(np.float64)
    clock(f'dem.bin, {stored.min():.0f}..{stored.max():.0f} m')

    rgba = far_cover(stored, ice)
    size = save_webp(os.path.join(out_dir, 'far-cover.webp'), rgba)
    clock(f'far-cover.webp, {size / 1e6:.2f} MB')
    if preview_dir:
        save_preview(os.path.join(preview_dir, 'dem-map.png'), stored, rgba)


def save_preview(path, heights, rgba):
    """The relief lit by the game's sun under a plain reading of the cover,
    one pixel a DEM node, north up."""
    import bpy
    gz, gx = np.gradient(heights, CELL)
    lit = np.clip((-gx * SUN_DIR[0] + SUN_DIR[1] - gz * SUN_DIR[2]) / np.sqrt(gx * gx + 1 + gz * gz), 0, 1)
    c = rgba[::2, ::2] / 255.0
    snow, bare, forest, light = (c[..., i:i + 1] for i in range(4))
    ground = np.array([0.22, 0.30, 0.10]) * (1 - bare) + np.array([0.45, 0.43, 0.40]) * bare
    ground = ground * (1 - forest) + np.array([0.06, 0.12, 0.05]) * forest
    ground = ground * (1 - snow) + np.array([0.95, 0.97, 1.0]) * snow
    color = np.clip(ground * (0.3 + 0.9 * lit[..., None] * light), 0, 1)
    img = bpy.data.images.new(os.path.basename(path), SIZE, SIZE, alpha=True)
    img.pixels.foreach_set(np.concatenate([np.flipud(color), np.ones((SIZE, SIZE, 1))], -1).astype(np.float32).ravel())
    img.file_format = 'PNG'
    img.save(filepath=path)
    bpy.data.images.remove(img)


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
    out_dir = os.path.join(STEIL, 'assets', 'terrain')
    preview_dir = None
    for flag, value in zip(argv[::2], argv[1::2]):
        if flag == '--out':
            out_dir = value
        elif flag == '--preview':
            preview_dir = value
    build(out_dir, preview_dir)


if __name__ == '__main__':
    main()
