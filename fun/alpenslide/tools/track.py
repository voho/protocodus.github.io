"""The run: its mapped centreline, fitted with smooth splines.

    python -I tools/track.py geo [venue]

Reads the files fetch.py leaves in geo/ (stm-land_use.json and dem15.npz) and
writes track.json to the venue's data directory (see venues.py).
"""
import json, math, sys
from pathlib import Path
import numpy as np
from scipy.interpolate import BSpline
from scipy.optimize import lsq_linear
from scipy.sparse import csr_matrix, diags, vstack
from scipy.sparse.linalg import spsolve
from scipy.ndimage import gaussian_filter1d
sys.path.insert(0, str(Path(__file__).parent))   # for python -I, which leaves it out
from geo import project, near_height, KEY, VENUE, OUT

GEO = Path(sys.argv[1])
STEP = 4.0  # metres between spline control points
TIGHTEST = VENUE.get('tightest', 20.0)  # metres: the smallest radius a bend may have

# ---- centreline
rows = json.load(open(GEO / 'stm-land_use.json'))
named = lambda r: ((r.get('names') or {}).get('primary') or '')
ways = [r['g']['coordinates'] for r in rows if r['class'] == 'track' and r['g']['type'] == 'LineString'
        and (VENUE['way'] in named(r) if VENUE['way'] else not named(r))]
chain = next(w for w in ways if w[0] == VENUE['first'])[:]
rest = [w for w in ways if w[0] != chain[0]]
while True:
    nxt = next((w for w in rest if w[0] == chain[-1]), None)
    if nxt is None:
        break
    chain += nxt[1:]
    rest.remove(nxt)
pts = np.array([project(*c) for c in chain])
if KEY != 'stmoritz' and np.diff(near_height(GEO, pts[[0, -1], 0], pts[[0, -1], 1]))[0] > 0:
    pts = pts[::-1]          # mapped from the bottom up
if VENUE.get('extend'):
    # The map stops at the finish: the run-out goes straight on from it.
    way = pts[-1] - pts[-4]
    pts = np.vstack([pts, pts[-1] + way / np.hypot(*way) * np.arange(20, VENUE['extend'] + 1, 20)[:, None]])


def basis(t, n):
    """Uniform cubic B-spline weights of n control points at parameters t (control units)."""
    i = np.clip(np.floor(t).astype(int), 0, n - 4)
    f = t - i
    w = np.stack([(1 - f) ** 3, 3 * f ** 3 - 6 * f ** 2 + 4, -3 * f ** 3 + 3 * f ** 2 + 3 * f + 1, f ** 3], 1) / 6
    r = np.repeat(np.arange(len(t)), 4)
    return csr_matrix((w.ravel(), (r, (i[:, None] + np.arange(4)).ravel())), (len(t), n))


def along(line, step):
    """Resample a polyline at even steps of its own length."""
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(line, axis=0).T))]
    t = np.arange(0, s[-1], step)
    return t, np.stack([np.interp(t, s, line[:, k]) for k in (0, 1)], 1)


def fit(pts):
    """Gauss-Newton on the curvature itself: follow the map, change curvature
    slowly, and never bend tighter than TIGHTEST, so that a bend eases in,
    holds one radius and eases out, as a built bend does."""
    goal = along(pts, 1.0)[1]
    rough = np.stack([gaussian_filter1d(goal[:, k], 7, mode='nearest') for k in (0, 1)], 1)
    t, line = along(rough, 1.0)
    m = len(t) // 4 + 1
    hat = np.maximum(0, 1 - np.abs(t[:, None] - np.arange(m) * 4) / 4)
    turn = np.cumsum(hat, 0)                       # curvature knots -> heading
    theta = np.unwrap(np.arctan2(*np.gradient(line, axis=0).T[::-1]))
    kappa = np.gradient(theta)[::4][:m]
    kappa = np.r_[kappa, np.zeros(m - len(kappa))]
    head, origin = theta[0], line[0]
    even = np.diff(np.eye(m), 2, axis=0) * 2600
    for _ in range(40):
        theta = head + turn @ kappa
        d = np.stack([np.cos(theta), np.sin(theta)], 1)
        line = origin + np.cumsum(d, 0)
        near = np.array([np.argmin(np.hypot(*(line - p).T)) for p in goal])
        dx = np.cumsum(-d[:, 1:2] * turn, 0)
        dy = np.cumsum(d[:, :1] * turn, 0)
        hx, hy = np.cumsum(-d[:, 1]), np.cumsum(d[:, 0])
        one, nil = np.ones(len(t)), np.zeros(len(t))
        J = np.vstack([np.column_stack([dx, hx, one, nil])[near], np.column_stack([dy, hy, nil, one])[near]])
        miss = np.r_[goal[:, 0] - line[near, 0], goal[:, 1] - line[near, 1]]
        over = np.diag((np.abs(kappa) > 1 / TIGHTEST) * 3e4)
        pad = np.zeros((m, 3))
        J = np.vstack([J, np.column_stack([even, pad[:-2]]), np.column_stack([over, pad])])
        r = np.r_[miss, -even @ kappa, over @ (np.sign(kappa) / TIGHTEST - kappa)]
        step = np.linalg.lstsq(J, r, rcond=1e-10)[0]
        kappa, head, origin = kappa + .6 * step[:m], head + .6 * step[m], origin + .6 * step[m + 1:]
    n = int(math.ceil(t[-1] / STEP)) + 3
    A = basis(t / STEP, n)
    D = diags([1.0, -2.0, 1.0], [0, 1, 2], shape=(n - 2, n))
    c = np.stack([spsolve((A.T @ A + .01 * D.T @ D).tocsc(), A.T @ line[:, k]) for k in (0, 1)], 1)
    return c, n, t, A @ c


c, n, t, line = fit(pts)
length = (n - 3) * STEP

if KEY == 'stmoritz':
    # ---- profile: 1,852 m at the start, 1,722 m at the lowest point, climbing to
    # 1,738 m at the finish; the shape between them comes from the elevation tiles.
    LOW = 1535
    ground = gaussian_filter1d(near_height(GEO, line[:, 0], line[:, 1]), 14)
    lo = ground[1400:1600].min()
    target = np.where(t <= LOW, 1722 + (ground - lo) * 130 / (ground[0] - lo), 1722 + (ground - lo) * 16 / (ground[1722] - lo)) - 1722
    q = np.arange(0, length + 1, 5.0)
    steps = len(q) - 1
    inside = np.maximum(0, np.minimum(t[:, None] - q[:-1], 5.0))
    smooth = np.diff(np.eye(steps), 2, axis=0) * 60
    # The tiles smooth the start away, so it gets at least a 7.5% slope.
    upper = np.where(q[:-1] < 260, -.075, np.where(q[:-1] < LOW - 30, -.03, np.where(q[:-1] < LOW + 20, .02, .135)))
    lower = np.where(q[:-1] < LOW - 15, -.155, np.where(q[:-1] < LOW, -.08, 0.0))
    pin = np.array([np.minimum(np.maximum(LOW - q[:-1], 0), 5), np.minimum(np.maximum(1722 - q[:-1], 0), 5)]) * 300
    sol = lsq_linear(np.vstack([inside, smooth, pin]), np.r_[target - 130, np.zeros(len(smooth)), [-130 * 300, -114 * 300]], (lower, upper))
    height = 130 + inside @ gaussian_filter1d(sol.x, 2.2)
    START, FINISH = 0, 1722
else:
    # ---- profile, for a run whose heights are known only at its ends: the
    # venue's drop from the start to the lowest point, which is the finish, and
    # the climb of the run-out after it. The shape between comes from the tiles.
    CLIMB = VENUE['climb']
    START, FINISH = 0, int(length - VENUE['outrun'])
    LOW = FINISH
    ground = gaussian_filter1d(near_height(GEO, line[:, 0], line[:, 1]), 14)
    lo, fall = ground[LOW], max(ground[0] - ground[LOW], 1.0)
    # The run lies on the surveyed ground, whose tiles smooth a built run's raised start away: where the venue
    # gives its drop, the run takes the middle of the two, and a bank carries the difference.
    DROP = float(fall + VENUE['top'] - VENUE['low']) / 2 if VENUE['top'] else float(fall)
    BASE = float(lo)
    print('drop from the tiles', round(DROP, 1), 'm; the venue gives', VENUE['top'] and VENUE['top'] - VENUE['low'], '; lowest point at', round(BASE), 'm')
    shape = np.clip((ground - lo) / fall, 0, 1.2)
    target = np.where(t <= LOW, DROP * shape, CLIMB * (t - LOW) / (length - LOW))
    q = np.arange(0, length + 1, 5.0)
    steps = len(q) - 1
    inside = np.maximum(0, np.minimum(t[:, None] - q[:-1], 5.0))
    smooth = np.diff(np.eye(steps), 2, axis=0) * 60
    upper = np.where(q[:-1] < 200, -.085, np.where(q[:-1] < LOW - 30, -.028, np.where(q[:-1] < LOW + 15, .02, .14)))
    lower = np.where(q[:-1] < LOW - 15, -.16, np.where(q[:-1] < LOW, -.08, 0.0))
    pin = np.array([np.minimum(np.maximum(LOW - q[:-1], 0), 5), np.minimum(np.maximum(length - q[:-1], 0), 5)]) * 300
    sol = lsq_linear(np.vstack([inside, smooth, pin]), np.r_[target - DROP, np.zeros(len(smooth)), [-DROP * 300, -(DROP - CLIMB) * 300]], (lower, upper))
    height = DROP + inside @ gaussian_filter1d(sol.x, 2.2)
    TOP = DROP


def spline_of(values):
    A = basis(t / STEP, n)
    D = diags([1.0, -2.0, 1.0], [0, 1, 2], shape=(n - 2, n))
    return spsolve((A.T @ A + .02 * D.T @ D).tocsc(), A.T @ values)


# ---- bends: how tall the outer wall stands follows from how hard the sled is
# pressed there, spread so the wall rises before the bend and runs on past it.
A = basis(t / STEP, n)
heading = np.unwrap(np.arctan2(np.gradient(line[:, 1]), np.gradient(line[:, 0])))
k = np.gradient(heading)
pace = np.sqrt(100 + 2 * 9.81 * (height[0] - height) * .62)  # a rough design speed
press = gaussian_filter1d(k, 3) * pace ** 2 / 9.81
def spread(p):
    out = np.zeros_like(p)
    for lag in range(-16, 27):
        out = np.maximum(out, np.roll(p, lag) * (1 - max(0, abs(lag) - 8) / 30))
    return gaussian_filter1d(out, 5)
left = spread(np.maximum(0, press))    # a left-hand bend stands its wall on the right
right = spread(np.maximum(0, -press))
rise = lambda p: np.clip((p - .3) / 1.9, 0, 1) ** .7
both = np.stack([rise(right), rise(left)], 1)
# Where one wall stands for a bend the other stays low, easing over rather than switching.
lead = gaussian_filter1d(both[:, 0] - both[:, 1], 4)
both *= 1 - .4 * np.clip(np.stack([-lead, lead], 1) * 1.4, 0, 1)
both = gaussian_filter1d(both, 4, axis=0)

if KEY == 'stmoritz':
    names = [('Wall', 62, 150), ('Snake', 185, 250), ('Sunny Corner', 255, 418), ('Nash-Dixon', 455, 566),
             ('Horse-Shoe', 735, 815), ('Telephone', 818, 874), ('Shamrock', 876, 930), ("Devil's Dyke", 936, 1050),
             ('Tree', 1108, 1160), ('Bridge', 1166, 1320), ('Leap', 1352, 1400), ('Gunter Sachs', 1460, 1580),
             ('Martineau', 1606, 1700)]
else:
    # A bend is wherever the sled is pressed; they are numbered from the top, as built runs number theirs.
    # One that turns through most of a circle is the run's Kreisel.
    hard = np.abs(press) > .55
    hard[:40] = False; hard[FINISH:] = False
    edges = np.flatnonzero(np.diff(np.r_[0, hard.astype(int), 0]))
    spans = [(a, b) for a, b in zip(edges[::2], edges[1::2]) if b - a >= 14]
    sign = lambda a, b: np.sign(press[a:b].mean())
    joined = []
    for a, b in spans:
        if joined and a - joined[-1][1] < 10 and sign(a, b) == sign(*joined[-1]):
            joined[-1] = (joined[-1][0], b)
        else:
            joined.append((a, b))
    names = []
    for i, (a, b) in enumerate(joined):
        b = min(b, len(heading) - 1)
        swing = abs(math.degrees(heading[b] - heading[a]))
        names.append(('Kreisel' if swing > 240 else VENUE['hairpin'] if swing > 150 and VENUE.get('hairpin') else f'{VENUE["bend"]} {i + 1}', int(a), int(b)))
bends = []
for name, a, b in names:
    turn = math.degrees(heading[b] - heading[a])
    bends.append({'name': name, 'from': a, 'to': b, 'turn': round(turn), 'radius': round(1 / np.abs(k[a:b]).max())})
mm = lambda v: [int(round(x * 1000)) for x in v]
splits = [250, 640, 1050, 1420, 1722] if KEY == 'stmoritz' else [int(round(FINISH * k / 50)) * 10 for k in (1, 2, 3, 4)] + [FINISH]
out = {'step': STEP, 'length': length, 'start': 0, 'finish': FINISH, 'low': LOW, 'splits': splits, 'base': 1722 if KEY == 'stmoritz' else round(BASE, 1),
       'x': mm(c[:, 0]), 'y': mm(spline_of(height)), 'z': mm(-c[:, 1]),
       'wallLeft': mm(np.clip(spline_of(both[:, 0]), 0, 1)), 'wallRight': mm(np.clip(spline_of(both[:, 1]), 0, 1)),
       'bends': bends}
json.dump(out, open(OUT / 'track.json', 'w'), separators=(',', ':'))
g = np.gradient(height)
print('length', length, 'off the map by', round(max(np.min(np.hypot(*(line - p).T)) for p in pts), 2), 'm at most')
print('height', height[0], height[LOW], height[FINISH], height[-1], 'steepest', g.min(), 'mean', (height[0]-height[LOW])/LOW)
for b in bends: print(b, 'wall', both[b['from']:b['to']].max(0).round(2), 'g', np.abs(press[b['from']:b['to']]).max().round(1))
