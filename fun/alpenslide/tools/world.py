"""The country round the run: ground, peaks, forest, houses, railway and roads.

Reads the files fetch.py leaves in geo/ and data/track.json, and writes
../data/near.bin, far.bin, trees.bin, world.json, near.webp and far.webp.
"""
import json, math, sys
from pathlib import Path
import numpy as np
import shapely
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter, gaussian_filter1d, distance_transform_edt, map_coordinates
from scipy.spatial import cKDTree
sys.path.insert(0, str(Path(__file__).parent))   # for python -I, which leaves it out
from geo import project, sample, VENUE, OUT

GEO = Path(sys.argv[1])
HALF, CELL = 640, 4            # the near ground: a square of +-HALF metres
SUN = math.radians(VENUE['sun'][0]), math.radians(VENUE['sun'][1])   # bearing and height: a January morning at eleven
rng = np.random.default_rng(1904)
d15, d13 = np.load(GEO / 'dem15.npz'), np.load(GEO / 'dem13.npz')
load = lambda n: json.load(open(GEO / n))
name = lambda r: ((r.get('names') or {}).get('primary') or '')


def rings(g):
    """Every outline of a geometry in metres east/north, as (points, is_hole)."""
    if g['type'] == 'Polygon':
        return [(np.array([project(*c[:2]) for c in r]), i > 0) for i, r in enumerate(g['coordinates'])]
    if g['type'] == 'MultiPolygon':
        return [(np.array([project(*c[:2]) for c in r]), i > 0) for p in g['coordinates'] for i, r in enumerate(p)]
    return []


def paint(shapes, half, size):
    """Rasterise outlines to a size x size mask covering +-half metres, north at the top."""
    img = Image.new('L', (size, size), 0)
    draw = ImageDraw.Draw(img)
    for pts, hole in shapes:
        q = [((x + half) / (2 * half) * size, (half - y) / (2 * half) * size) for x, y in pts]
        if len(q) > 2:
            draw.polygon(q, fill=0 if hole else 255)
    return np.asarray(img) / 255


def polyline(lines, half, size, width):
    img = Image.new('L', (size, size), 0)
    draw = ImageDraw.Draw(img)
    for pts in lines:
        q = [((x + half) / (2 * half) * size, (half - y) / (2 * half) * size) for x, y in pts]
        draw.line(q, fill=255, width=max(1, round(width / (2 * half) * size)), joint='curve')
    return np.asarray(img) / 255


def look(mask, half, x, y):
    size = mask.shape[0]
    return map_coordinates(mask, [(half - y) / (2 * half) * size - .5, (x + half) / (2 * half) * size - .5], order=1, mode='constant')


# ---- the run, evaluated every metre
tr = json.load(open(OUT / 'track.json'))
BASE = tr.get('base', 1722)      # metres above the sea at the lowest point of the run
ctl = np.array([tr['x'], tr['y'], tr['z'], tr['wallLeft'], tr['wallRight']]).T / 1000
t = np.arange(0, tr['length'], 1.0) / tr['step']
i = t.astype(int); f = t - i
w = np.stack([(1 - f) ** 3, 3 * f ** 3 - 6 * f ** 2 + 4, -3 * f ** 3 + 3 * f ** 2 + 3 * f + 1, f ** 3], 1) / 6
run = sum(w[:, k:k + 1] * ctl[i + k] for k in range(4))
rx, rh, ry = run[:, 0], run[:, 1], -run[:, 2]
tree = cKDTree(np.stack([rx, ry], 1))

# ---- near ground
ax = np.arange(-HALF, HALF + CELL, CELL, dtype=float)
E, N = np.meshgrid(ax, -ax)             # rows run north to south, as z does
land = gaussian_filter(sample(d15, E, N) - BASE, 1)
dist, at = tree.query(np.stack([E.ravel(), N.ravel()], 1))
dist, at = dist.reshape(E.shape), at.reshape(E.shape)
# The run sits in a shelf cut into the hill, which eases back to the surveyed ground.
ease = np.clip((dist - 12) / 42, 0, 1); ease = ease * ease * (3 - 2 * ease)
smooth_h = gaussian_filter1d(rh, 6)
land = (smooth_h[at] + .55) * (1 - ease) + land * ease

# ---- railway: the two lines that run past, raised on a bank, over the run on a bridge
rail_rows = [r for r in load('stm-segment.json') if r['subtype'] == 'rail' and r['class'] == VENUE['rail']]
rails, bridges = [], []
for r in rail_rows:
    pts = np.array([project(*c[:2]) for c in r['g']['coordinates']])
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(pts, axis=0).T))]
    if s[-1] < 700:
        continue
    q = np.arange(0, s[-1], 4.0)
    line = np.stack([np.interp(q, s, pts[:, k]) for k in (0, 1)], 1)
    line = np.stack([gaussian_filter1d(line[:, k], 2, mode='nearest') for k in (0, 1)], 1)
    inside = np.abs(line).max(1) < HALF + 300
    if not inside.any():
        continue
    a, b = np.argmax(inside), len(inside) - np.argmax(inside[::-1])
    line = line[a:b]
    h = gaussian_filter1d(sample(d15, line[:, 0], line[:, 1]) - BASE, 12) + .8
    d, j = tree.query(line)
    for k in np.flatnonzero((d < 3) & (d == np.minimum.reduce([np.roll(d, m) for m in range(-5, 6)]))):
        need = rh[j[k]] + 6.2
        h += np.maximum(0, need - h[k]) * np.exp(-((np.arange(len(h)) - k) * 4 / 130.) ** 2)
        bridges.append([round(float(v), 2) for v in (line[k, 0], h[k], -line[k, 1], j[k])])
    rails.append(np.column_stack([line, h]))
    near, which = cKDTree(line).query(np.stack([E.ravel(), N.ravel()], 1))
    near, which = near.reshape(E.shape), which.reshape(E.shape)
    bank = 1 - np.clip((near - 3.5) / 11, 0, 1)
    bank *= np.clip((dist - 7) / 7, 0, 1)
    land = land * (1 - bank) + (h[which] - .35) * bank
print('rails', [len(r) for r in rails], 'bridges', bridges)

# ---- houses
houses = []
for r in load('stm-building.json'):
    if r.get('is_underground'): continue
    for pts, hole in rings(r['g'])[:1]:
        box = shapely.Polygon(pts).minimum_rotated_rectangle
        if box.geom_type != 'Polygon': continue
        c = np.array(box.exterior.coords)[:4]
        mid = c.mean(0)
        if np.abs(mid).max() > 1000: continue
        u, v = c[1] - c[0], c[2] - c[1]
        lu, lv = np.hypot(*u), np.hypot(*v)
        if lv > lu: u, lu, lv = v, lv, lu
        if lv < 2.5: continue
        fill = shapely.Polygon(pts).area / (lu * lv)
        d, j = tree.query(mid)
        if d < 7 + lv / 2: continue
        height = r.get('height') or (r.get('num_floors') or 0) * 3 or (3.2 if lu * lv < 60 else 7.5 if lu * lv < 260 else 11)
        houses.append([round(float(x), 1) for x in (mid[0], -mid[1], lu, lv * min(1, fill + .1), math.degrees(math.atan2(-u[1], u[0])), min(height, 32))])
print('houses', len(houses))

# ---- forest
woods = [s for r in load('stm-land.json') if r['subtype'] == 'forest' for s in rings(r['g'])]
S = 2048
wood = paint(woods, HALF, S)
segs = [r for r in load('stm-segment.json') if r['subtype'] == 'road']
to_m = lambda r: np.array([project(*c[:2]) for c in r['g']['coordinates']])
big = [to_m(r) for r in segs if r['class'] in ('primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'service', 'living_street')]
small = [to_m(r) for r in segs if r['class'] in ('track', 'path', 'footway', 'pedestrian')]
road = polyline(big, HALF, S, 5.5)
path = polyline(small, HALF, S, 2.6)
railmask = polyline([r[:, :2] for r in rails], HALF, S, 5)
runmask = polyline([np.stack([rx, ry], 1)], HALF, S, 21)
roofs = Image.new('L', (S, S), 0)
draw = ImageDraw.Draw(roofs)
for x, z, lu, lv, deg, h in houses:
    a = math.radians(deg); ca, sa = math.cos(a), math.sin(a)
    q = [(x + ca * p * (lu / 2 + 2) - sa * o * (lv / 2 + 2), z + sa * p * (lu / 2 + 2) + ca * o * (lv / 2 + 2)) for p, o in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    draw.polygon([((px + HALF) / (2 * HALF) * S, (pz + HALF) / (2 * HALF) * S) for px, pz in q], fill=255)
roofs = np.asarray(roofs) / 255
free = np.clip(1 - road - path - railmask - runmask - roofs, 0, 1)
img = np.stack([gaussian_filter(np.maximum(road, path * .7), 1), gaussian_filter(wood, 2), gaussian_filter(railmask, 1)], -1)
Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8)).resize((1024, 1024), Image.LANCZOS).save(OUT / 'near.webp', quality=82, method=6)

cover = [s for r in load('far-land_cover.json') if r['subtype'] == 'forest' for s in rings(r['g'])]
lakes = [s for r in load('far-water.json') for s in rings(r['g'])]
REACH = 24500
wide = paint(cover, REACH, 8192) * (1 - paint(lakes, REACH, 8192))

trees = []
def plant(x, y, h_of, sizes=(0, 1)):
    kind = rng.random(len(x))
    size = rng.uniform(.62, 1.12, len(x)) * np.where(rng.random(len(x)) < .18, .55, 1)
    trees.append(np.column_stack([x, h_of(x, y), -y, kind, size]))

near_h = lambda x, y: map_coordinates(land, [(HALF - y) / CELL, (x + HALF) / CELL], order=1, mode='nearest')
def scatter(half, spacing):
    g = np.arange(-half, half, spacing)
    x, y = np.meshgrid(g, g)
    x = x.ravel() + rng.uniform(-.48, .48, x.size) * spacing; y = y.ravel() + rng.uniform(-.48, .48, y.size) * spacing
    return x, y
x, y = scatter(HALF - 2, 6.2)
ok = (look(wood, HALF, x, y) > .5) & (look(free, HALF, x, y) > .9) & (rng.random(len(x)) < .82)
plant(x[ok], y[ok], near_h)
single = np.array([project(*r['g']['coordinates'][:2]) for r in load('stm-land.json') if r['subtype'] == 'tree' and r['g']['type'] == 'Point']).reshape(-1, 2)
single = single[np.abs(single).max(1) < HALF - 2]
single = single[look(free, HALF, single[:, 0], single[:, 1]) > .9]
plant(single[:, 0], single[:, 1], near_h)
near_count = sum(len(a) for a in trees)
far_h = lambda x, y: sample(d13, x, y) - BASE
x, y = scatter(2300, 13)
r = np.hypot(x, y)
slope = np.hypot(far_h(x + 8, y) - far_h(x - 8, y), far_h(x, y + 8) - far_h(x, y - 8)) / 16
ok = (np.maximum(np.abs(x), np.abs(y)) > HALF + 4) & (r < 2300) & (look(wide, REACH, x, y) > .5) & (slope < 1) & (rng.random(len(x)) < np.clip(1.5 - r / 2100, .3, 1))
ok &= tree.query(np.stack([x, y], 1))[0] > 24      # the run can leave the near tile: keep its corridor clear
plant(x[ok], y[ok], far_h)
T = np.vstack(trees)
T = T[np.argsort(np.hypot(T[:, 0], T[:, 2]))]
buf = np.zeros((len(T), 4), '<i2')
buf[:, :3] = np.round(T[:, :3] * 10)
buf[:, 3] = (T[:, 3] * 127).astype(int) * 256 + np.round(T[:, 4] * 200).astype(int)
buf.tofile(OUT / 'trees.bin')
print('trees', near_count, len(T))

(np.round(land * 50).astype('<i2')).tofile(OUT / 'near.bin')

# ---- the peaks: rings of ground that widen with distance, to 24 km
AZ, RINGS, R0, R1 = 768, 150, 600, 24000
az = np.arange(AZ + 1) / AZ * 2 * math.pi
rad = R0 * (R1 / R0) ** (np.arange(RINGS) / (RINGS - 1))
A, R = np.meshgrid(az, rad)
fx, fy = np.sin(A) * R, np.cos(A) * R
fh = far_h(fx, fy)
inside = np.maximum(np.abs(fx), np.abs(fy)) < HALF
fh[inside] = near_h(fx[inside], fy[inside]) - 2.5
fh[0] -= 25
np.round(fh * 8).astype('<i2').tofile(OUT / 'far.bin')

TW, TH = 4096, 1024
A, R = np.meshgrid((np.arange(TW) + .5) / TW * 2 * math.pi, R0 * (R1 / R0) ** ((np.arange(TH) + .5) / TH))
fx, fy = np.sin(A) * R, np.cos(A) * R
e = np.maximum(8, R * .0016)
gx = (far_h(fx + e, fy) - far_h(fx - e, fy)) / (2 * e)
gy = (far_h(fx, fy + e) - far_h(fx, fy - e)) / (2 * e)
k = 1 / np.sqrt(gx * gx + gy * gy + 1)
nx, nz = -gx * k, gy * k
h = far_h(fx, fy)
lit = np.ones_like(h)
sx, sy, rise = math.sin(SUN[0]), math.cos(SUN[0]), math.tan(SUN[1])
step = 40.0
while step < 14000:
    block = (far_h(fx + sx * step, fy + sy * step) - h) / step
    lit = np.minimum(lit, np.clip((rise + .012 - block) / .024, 0, 1))
    step *= 1.09
wide_h = np.clip(d13['h'], 0, 5000)
px = 11.0
ao_src = dict(z=d13['z'], x0=d13['x0'], y0=d13['y0'], h=wide_h - gaussian_filter(wide_h, 22))
ao = np.clip(.72 + sample(ao_src, fx, fy) / 260, .35, 1)
forest = look(wide, REACH, fx, fy) * (slope_ok := np.clip(1.9 - np.hypot(gx, gy), 0, 1))
code = lambda v: np.clip(v * 127.5 + 127.5, 0, 255).astype(np.uint8)
byte = lambda v: np.clip(v * 255, 0, 255).astype(np.uint8)
top = np.stack([code(nx), byte(lit), code(nz)], -1)
low = np.stack([byte(ao), byte(forest), byte(np.clip(h / 2400, 0, 1))], -1)
Image.fromarray(np.vstack([top, low])).save(OUT / 'far.webp', quality=88, method=6, exact=True)

world = {'half': HALF, 'cell': CELL, 'far': {'around': AZ, 'rings': RINGS, 'from': R0, 'to': R1},
         'sun': [round(sx * math.cos(SUN[1]), 4), round(math.sin(SUN[1]), 4), round(-sy * math.cos(SUN[1]), 4)],
         'houses': houses, 'bridges': bridges,
         'rails': [[[round(float(v), 1) for v in (p[0], p[2], -p[1])] for p in r] for r in rails]}
json.dump(world, open(OUT / 'world.json', 'w'), separators=(',', ':'))
