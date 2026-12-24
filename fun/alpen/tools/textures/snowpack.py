"""The snow itself, as relief: four kinds of it close up, and two surfaces it
makes at the size of a room.

    python3 fun/alpen/tools/textures/snowpack.py [preview.png]

Run from the repository root (needs numpy, numba, scipy and Pillow); writes
`assets/textures/snow/snowpack.webp`, about two minutes. Nothing here is a
picture of snow and nothing has light in it. Each cell is a height field that
tiles, grown the way the real one is, and `js/snowpack.js` shines the sun on
them while the game runs.

The atlas is grey, 2048 x 1536. On top, 20 m tiles of 1024:
  drift    open snow the wind has worked: drifts, sastrugi, old tracks
  piste    what a day's skiers leave on a groomed run
and under them, 1.5 m tiles of 512:
  powder   flakes that stuck where they fell
  crust    wind slab: rippled, and flaking off in plates
  ice      melted and frozen again, and scratched by steel edges
  chop     crumbs and lumps, thrown up and left
Each is stretched to the full range of the byte; SCALE is that range in
metres, and snowpack.js has the same numbers.
"""

import os
import sys

import numpy as np
from numba import njit
from PIL import Image
from scipy import ndimage

OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'assets', 'textures', 'snow', 'snowpack.webp')
SCALE = {'drift': 0.42, 'piste': 0.10, 'powder': 0.024, 'crust': 0.016, 'ice': 0.010, 'chop': 0.055}
FINE, FINE_M = 512, 1.5
WIDE, WIDE_M = 1024, 20.0


def smoothstep(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def blur(h, s):
    return ndimage.gaussian_filter(h, s, mode='wrap')


def noise(n, cells, seed, octaves=1, gain=0.5):
    """Tiling noise, about -1..1, `cells` (across, down) to the tile."""
    cx, cy = (cells, cells) if np.isscalar(cells) else cells
    out = np.zeros((n, n))
    amp, norm = 1.0, 0.0
    for o in range(octaves):
        rng = np.random.default_rng(seed + 31 * o)
        g = rng.uniform(0, 2 * np.pi, (cy << o, cx << o))
        x = np.arange(n) * (cx << o) / n
        y = np.arange(n) * (cy << o) / n
        xi, yi = x.astype(int), y.astype(int)
        fx, fy = np.meshgrid(x - xi, y - yi)
        X, Y = np.meshgrid(xi, yi)
        w = lambda f: f * f * f * (f * (f * 6 - 15) + 10)

        def corner(dx, dy):
            a = g[(Y + dy) % (cy << o), (X + dx) % (cx << o)]
            return np.cos(a) * (fx - dx) + np.sin(a) * (fy - dy)
        top = corner(0, 0) + (corner(1, 0) - corner(0, 0)) * w(fx)
        low = corner(0, 1) + (corner(1, 1) - corner(0, 1)) * w(fx)
        out += amp * 1.5 * (top + (low - top) * w(fy))
        norm += amp
        amp *= gain
    return out / norm


def warp(h, dx, dy):
    n = h.shape[0]
    y, x = np.mgrid[0:n, 0:n].astype(float)
    return ndimage.map_coordinates(h, [y + dy, x + dx], order=1, mode='grid-wrap')


# --------------------------------------------------------------------------
# Close up

@njit(cache=True)
def _settle(h, xs, ys, rs, tall, stick):
    """Round grains falling one after another. Each rests part way between
    the mean and the top of what it lands on (`stick`: 1 hangs on the first
    thing it touches, which is how fresh snow comes to be mostly air)."""
    n = h.shape[0]
    for k in range(xs.size):
        r = rs[k]
        c = int(np.ceil(r))
        cx, cy = int(xs[k]), int(ys[k])
        top, mean, cnt = -1e9, 0.0, 0
        for j in range(-c, c + 1):
            for i in range(-c, c + 1):
                if i * i + j * j <= r * r:
                    v = h[(cy + j) % n, (cx + i) % n]
                    mean += v
                    cnt += 1
                    if v > top:
                        top = v
        base = mean / cnt + (top - mean / cnt) * stick
        for j in range(-c, c + 1):
            for i in range(-c, c + 1):
                q = 1 - (i * i + j * j) / (r * r)
                if q > 0:
                    v = base + r * tall[k] * np.sqrt(q)
                    a = (cy + j) % n
                    b = (cx + i) % n
                    if v > h[a, b]:
                        h[a, b] = v


def grains(h, count, radius, tall, stick, seed, where=None):
    n = h.shape[0]
    rng = np.random.default_rng(seed)
    xs, ys = rng.integers(0, n, count), rng.integers(0, n, count)
    # few big ones, many small
    rs = radius[0] * (radius[1] / radius[0]) ** (rng.random(count) ** 2.2)
    if where is not None:
        keep = where[ys, xs] > rng.random(count)
        xs, ys, rs = xs[keep], ys[keep], rs[keep]
    _settle(h, xs, ys, rs, tall * rng.uniform(0.5, 1.3, xs.size), stick)


def powder():
    px = FINE_M / FINE
    h = np.zeros((FINE, FINE))
    # Snow falls in clumps, and each clump shelters the ground beside it
    for k in range(6):
        grains(h, 22000, (1.4, 7.5), 0.26, 0.42, 100 + k)
        h = h - 0.75 * (blur(h, 26) - h.mean())
    # It has sintered since: the finest of it gone round, the clumps still there
    h = 0.45 * blur(h, 0.9) + 0.40 * blur(h, 3.0)
    # settled a little unevenly, and dimpled where lumps came off the trees
    h += 2.4 * noise(FINE, 5, 120, 3) + 1.3 * noise(FINE, 14, 121, 3)
    dimple = np.zeros_like(h)
    grains(dimple, 26, (5, 13), 0.55, 0.0, 122)
    h -= blur(dimple, 2.2) * 0.8
    grains(h, 34, (2.5, 6), 0.8, 0.2, 123)
    return blur(h, 0.5) * px


def crust():
    px = FINE_M / FINE
    n = FINE
    bend = 26 * noise(n, 4, 201, 2)
    # Ripples a hand apart, steep to the lee
    y, x = np.mgrid[0:n, 0:n].astype(float)
    phase = (x * 9 + y * 3) / n + bend / 26 * 0.55
    saw = phase - np.floor(phase)
    ripple = np.where(saw < 0.78, saw / 0.78, (1 - saw) / 0.22)
    ripple = blur(ripple, 2.0) * smoothstep(-0.25, 0.45, noise(n, 5, 203, 2))
    # The slab breaks away in plates: each level a skin a few millimetres
    # thick, with a clean edge the wind keeps undercutting
    m = warp(noise(n, 5, 211, 5, 0.55), bend * 1.5, bend)
    plates = sum(smoothstep(t, t + 0.03, m) for t in (-0.30, 0.06, 0.40))
    # An edge the sun has had a day on is hardly an edge
    worn = smoothstep(-0.15, 0.45, noise(n, 4, 214, 2))
    plates = blur(plates, 9) * (1 - worn) + (plates + 0.12 * blur(plates, 9)) * worn
    h = 0.95 * plates + 0.75 * ripple + 1.2 * noise(n, 6, 221, 3)
    h += 0.10 * noise(n, 128, 223, 2)
    # a few grains rolling over it
    grains(h, 700, (1.0, 2.2), 0.55, 0.0, 225, smoothstep(0.0, 0.5, noise(n, 4, 226, 2)))
    return blur(h, 0.55) * px


def ice():
    px = FINE_M / FINE
    n = FINE
    h = 1.5 * noise(n, 5, 301, 2) + 0.55 * noise(n, 13, 302, 2)
    # Meltwater froze round grains, in some places, and ran smooth in others
    beads = np.zeros_like(h)
    grains(beads, 16000, (1.6, 3.6), 0.42, 0.1, 303, smoothstep(0.05, 0.42, noise(n, 6, 304, 3)))
    h += blur(beads, 0.9) * 0.55
    # Edges: long, straight, in sets, each a hair of a groove with a burr
    rng = np.random.default_rng(311)
    y, x = np.mgrid[0:n, 0:n].astype(float)
    for _ in range(7):
        # a whole number of turns across the tile keeps every line closed
        a, b = [(1, 3), (0, 1), (-1, 4), (1, 5), (-1, 3), (1, 2)][rng.integers(6)]
        norm = np.hypot(a, b)
        d0 = rng.random()
        bow = 0.05 * norm * noise(n, 2, 320 + _)
        for k in range(rng.integers(2, 6)):
            u = (x * b - y * a) / n + bow + d0 + k * rng.uniform(0.008, 0.02) * norm
            d = (u - np.round(u)) * n / norm
            along = (x * a + y * b) / n / norm + rng.random()
            live = smoothstep(0.35, 0.8, np.sin(2 * np.pi * along * norm / max(1, a * a + b * b)) + rng.uniform(0, 0.5))
            h += live * (-0.55 * np.exp(-(d / 0.8) ** 2) + 0.28 * np.exp(-((d - 1.8) / 0.9) ** 2))
    return h * px


def chop():
    px = FINE_M / FINE
    n = FINE
    heap = smoothstep(-0.35, 0.55, noise(n, 4, 401, 3))
    h = 3.0 * noise(n, 4, 401, 3) + 1.2 * noise(n, 11, 402, 2)
    grains(h, 24000, (1.1, 2.8), 0.5, 0.2, 405)
    h = blur(h, 0.8)
    # Lumps lying on the crumbs, in heaps and not in rows. They are broken
    # snow, not marbles: each is knocked out of round, then crumbled.
    lumps = np.zeros((n, n))
    grains(lumps, 1500, (2.0, 7.0), 0.75, 0.1, 404, 0.02 + 0.98 * heap ** 3)
    grains(lumps, 60, (6, 15), 0.62, 0.05, 403, heap ** 2)
    lumps = warp(lumps, 5 * noise(n, 22, 408, 3, 0.6), 5 * noise(n, 22, 409, 3, 0.6))
    lumps *= 1 + 0.55 * noise(n, 40, 407, 3, 0.7)
    return blur(np.maximum(h, h * 0.5 + lumps), 0.8) * px


# --------------------------------------------------------------------------
# At the size of a room

@njit(cache=True)
def _dunes(h, loose, steps, hop, seed):
    """Snow blown along +x a pinch at a time (after Werner, 1995): picked up
    where the wind reaches, dropped where it does not, and sliding down any
    face it leaves too steep. `loose` is how easily each cell lets go."""
    n = h.shape[0]
    np.random.seed(seed)
    for _ in range(steps * n * n):
        x = np.random.randint(n)
        y = np.random.randint(n)
        if np.random.random() > loose[y, x]:
            continue
        lee = False
        for d in range(1, 26):
            if h[y, (x - d) % n] - h[y, x] > 0.30 * d:
                lee = True
                break
        if lee:
            continue
        h[y, x] -= 1.0
        a, b = y, x
        while True:
            b = (b + hop) % n
            if np.random.random() < 0.35:
                a = (a + np.random.randint(-1, 2)) % n
            hid = False
            for d in range(1, 26):
                if h[a, (b - d) % n] - h[a, b] > 0.30 * d:
                    hid = True
                    break
            if hid or np.random.random() < 0.45:
                break
        h[a, b] += 1.0
        for _k in range(8):
            best, p, q = 2.0, -1, -1
            for i, j in ((0, 1), (1, 0), (0, -1), (-1, 0)):
                s = h[a, b] - h[(a + i) % n, (b + j) % n]
                if s > best:
                    best, p, q = s, (a + i) % n, (b + j) % n
            if p < 0:
                break
            h[a, b] -= 1.0
            h[p, q] += 1.0
            a, b = p, q


def drift():
    px = WIDE_M / WIDE
    n = WIDE
    # blown on a coarse grid, then finished on the fine one
    c = 256
    rng = np.random.default_rng(501)
    d = 10.0 + rng.integers(-1, 2, (c, c)).astype(float) + np.round(2.5 * noise(c, 4, 502, 2))
    loose = 0.25 + 0.75 * smoothstep(-0.2, 0.3, noise(c, 3, 503, 2))
    _dunes(d, loose, 60, 4, 504)
    d = ndimage.zoom(np.pad(d, 8, mode='wrap'), 4, order=3)[32:-32, 32:-32]
    d = blur(d - d.mean(), 3.0)
    bend = 40 * noise(n, 3, 511, 2)
    d = warp(d, bend * 0.4, bend)
    # Sastrugi: the hard old surface cut into tongues that point upwind,
    # undercut on that side and running out smooth behind
    m = warp(noise(n, (7, 26), 521, 5, 0.55), 0.6 * bend, bend * 1.2)
    old = smoothstep(-0.10, 0.45, noise(n, 3, 523, 2))
    tongue = np.zeros_like(m)
    for t in (-0.20, 0.02, 0.24):
        s = smoothstep(t, t + 0.05, m)
        tongue += s
    slope = np.roll(tongue, 6, 1)
    tongue = 0.55 * blur(tongue, 0.9) + 0.45 * blur(slope, 5)
    h = 0.032 * d / max(d.std(), 1e-6) + 0.030 * tongue * old + 0.05 * noise(n, 3, 531, 2)
    h += 0.004 * noise(n, (24, 60), 533, 3) + 0.0016 * noise(n, 170, 534, 2)
    # two old lines, half filled, and what fell off a branch
    y, x = np.mgrid[0:n, 0:n].astype(float)
    for k, (c0, sw, ph, deep) in enumerate(((0.22, 0.09, 0.3, 0.035), (0.71, 0.13, 2.1, 0.022))):
        line = (c0 + sw * np.sin(2 * np.pi * y / n + ph)) * n
        d0 = (x - line + n / 2) % n - n / 2
        w = 0.15 / px
        fill = smoothstep(-0.5, 0.3, noise(n, 6, 541 + k, 2))
        h += deep * fill * (-np.exp(-(d0 / w) ** 2) + 0.45 * np.exp(-((np.abs(d0) - 1.9 * w) / (0.7 * w)) ** 2))
    pits = np.zeros_like(h)
    grains(pits, 60, (3, 9), 0.5, 0.0, 551, smoothstep(0.2, 0.6, noise(n, 4, 552, 2)))
    return h - blur(pits, 1.5) * px * 0.8


def piste():
    px = WIDE_M / WIDE
    n = WIDE
    rng = np.random.default_rng(601)
    y, x = np.mgrid[0:n, 0:n].astype(float)
    h = 0.004 * noise(n, 5, 602, 3)
    for k in range(26):
        # One turn: an edge set at its top, let go at its foot. Tiles down
        # the hill because the line closes on itself.
        top = rng.uniform(0, n)
        long = rng.uniform(0.35, 0.95) * n
        t = ((y - top) % n) / long
        on = smoothstep(0.0, 0.12, t) * (1 - smoothstep(0.72, 1.0, t))
        bow = rng.uniform(0.8, 3.4) / px * rng.choice([-1, 1])
        line = rng.uniform(0, n) + bow * (4 * t * (1 - t)) + rng.uniform(-1.2, 1.2) / px * t
        d = ((x - line + n / 2) % n - n / 2) * px * np.sign(bow)
        skid = rng.random() < 0.6
        wide = rng.uniform(0.30, 1.1) if skid else rng.uniform(0.05, 0.11)
        deep = rng.uniform(0.008, 0.016) if skid else rng.uniform(0.008, 0.018)
        body = smoothstep(-wide, -wide * 0.75, d) * (1 - smoothstep(-0.02, 0.015, d))
        chatter = 0.0
        if skid:
            # a skidding edge skips: washboard across the swept fan
            chatter = 0.0022 * np.sin(2 * np.pi * (np.round(long * px / 0.22) * t + d * 1.3 + 0.7 * noise(n, 8, 680 + k))) * body
        berm = np.exp(-((d - 0.05) / 0.045) ** 2) * deep * (1.1 if skid else 0.7)
        berm *= 0.55 + 0.45 * noise(n, 60, 700 + k, 2)
        h = h * (1 - 0.75 * body * on) + on * (-deep * body + berm + chatter)
    loose = np.zeros_like(h)
    pile = smoothstep(0.002, 0.014, blur(h, 1.5))
    grains(loose, 26000, (0.8, 2.4), 0.6, 0.2, 641, 0.03 + 0.8 * pile)
    grains(loose, 500, (1.6, 4.2), 0.7, 0.0, 642, 0.06 + 0.9 * pile)
    return blur(h, 0.8) + blur(loose, 0.5) * px * 0.8


def cell(name, h):
    """Zero mean, the byte's middle at the mean, SCALE metres from end to end."""
    v = 0.5 + (h - h.mean()) / SCALE[name]
    lost = ((v < 0) | (v > 1)).mean()
    print(f'{name:7s} rms {h.std() * 1000:5.1f} mm, {lost * 100:.2f}% past the ends', flush=True)
    return np.clip(v, 0, 1)


def light(h, metres, elev, az, spread):
    """What snowpack.js does, near enough, for a look."""
    n = h.shape[0]
    px = metres / n
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * px)
    gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / (2 * px)
    e, a = np.radians(elev), np.radians(az)
    lx, ly, lz = np.cos(e) * np.cos(a), np.cos(e) * np.sin(a), np.sin(e)
    direct = np.maximum(0, (lz - gx * lx - gy * ly) / np.sqrt(1 + gx * gx + gy * gy))
    y, x = np.mgrid[0:n, 0:n].astype(float)
    shade = np.ones_like(h)
    far = min(120, h.ptp() / np.tan(e) / px) if hasattr(h, 'ptp') else min(120, np.ptp(h) / np.tan(e) / px)
    for k in range(1, 33):
        s = far * (k / 32) ** 1.6 + 1
        q = ndimage.map_coordinates(h, [y + s * np.sin(a), x + s * np.cos(a)], order=1, mode='grid-wrap')
        shade = np.minimum(shade, 1 - np.clip((q - h - s * px * np.tan(e)) / (0.10 * s * px + 0.0006), 0, 1))
    E = direct * shade / lz
    return sum(w * blur(E, s) if s else w * E for w, s in spread)


if __name__ == '__main__':
    fields = {k: cell(k, f()) for k, f in
              (('drift', drift), ('piste', piste), ('powder', powder), ('crust', crust), ('ice', ice), ('chop', chop))}
    atlas = np.zeros((1536, 2048))
    atlas[:1024, :1024] = fields['drift']
    atlas[:1024, 1024:] = fields['piste']
    for i, k in enumerate(('powder', 'crust', 'ice', 'chop')):
        atlas[1024:, i * 512:(i + 1) * 512] = fields[k]
    Image.fromarray((atlas * 255 + 0.5).astype(np.uint8)).convert('RGB').save(OUT, quality=88, method=6)
    print(os.path.getsize(OUT) // 1024, 'KB')
    if len(sys.argv) > 1:
        soft = ((0.35, 0), (0.30, 2.5), (0.20, 7), (0.15, 18))
        rows = []
        for elev in (14, 35):
            wide = [light(fields[k] * SCALE[k], WIDE_M, elev, 35, ((0.75, 0), (0.25, 2))) for k in ('drift', 'piste')]
            fine = [light(fields[k] * SCALE[k], FINE_M, elev, 35, soft) for k in ('powder', 'crust', 'ice', 'chop')]
            rows += [np.concatenate(wide, 1), np.concatenate(fine, 1)]
        img = np.concatenate(rows, 0) * 0.42
        Image.fromarray((np.clip(img, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)).save(sys.argv[1])
