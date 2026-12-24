"""Water, ice and falling rock, on a height field.

The range in `backdrop.py` is laid out by formula: where the valleys run,
where the peaks stand and how high. A formula cannot say what a slope looks
like once water has run down it for a few million years, though, and every
valley wall in it was a ruled sheet. This is that part, after Cordonnier et
al. (2016), "Large Scale Terrain Generation from Tectonic Uplift and Fluvial
Erosion": the ground drains, each stream cuts as fast as the land above it
gives it water, what stands too steep for its rock falls down, and the whole
is lifted back towards the plan it was drawn to. Ridges, spurs, couloirs and
fans come out of it already joined up, which is the thing noise never does.

Needs numba (`pip install numba scipy`); it is plain numpy otherwise.
"""

import heapq
import math

import numpy as np
from numba import njit
from scipy import ndimage

DI = np.array([-1, -1, -1, 0, 0, 1, 1, 1])
DJ = np.array([-1, 0, 1, -1, 1, -1, 0, 1])
FAR = np.array([math.sqrt(2), 1, math.sqrt(2), 1, 1, math.sqrt(2), 1, math.sqrt(2)])


@njit(cache=True)
def drain(h, out, luck):
    """Which cell each cell drains to and the order they do it in, lowest
    first, by flooding the land from the cells it leaves by, `out` (Barnes et
    al. 2014): a hollow fills to its lip and spills there, so every drop
    reaches one. Eight directions to run in would comb the slopes along them,
    so how steep each looks is a little uncertain, `luck`, cell by cell.
    Returns (order, receiver, distance to it in cells, the flooded level)."""
    n, m = h.shape
    level = h.copy()
    seen = np.zeros((n, m), dtype=np.uint8)
    order = np.empty(n * m, dtype=np.int64)
    heap = [(0.0, 0)]
    heap.pop()
    for i in range(n):
        for j in range(m):
            if out[i, j]:
                heap.append((float(h[i, j]), i * m + j))
                seen[i, j] = 1
    heapq.heapify(heap)
    k = 0
    while heap:
        z, c = heapq.heappop(heap)
        order[k] = c
        k += 1
        i = c // m
        j = c - i * m
        for q in range(8):
            a = i + DI[q]
            b = j + DJ[q]
            if a < 0 or b < 0 or a >= n or b >= m or seen[a, b]:
                continue
            seen[a, b] = 1
            up = z + 1e-3 * FAR[q]
            if h[a, b] < up:
                level[a, b] = up
            heapq.heappush(heap, (float(level[a, b]), a * m + b))
    to = np.empty(n * m, dtype=np.int64)
    dist = np.ones(n * m, dtype=np.float32)
    for i in range(n):
        for j in range(m):
            c = i * m + j
            to[c] = c
            if out[i, j]:
                continue
            best = 0.0
            for q in range(8):
                a = i + DI[q]
                b = j + DJ[q]
                if a < 0 or b < 0 or a >= n or b >= m:
                    continue
                s = (level[i, j] - level[a, b]) / FAR[q] * luck[(i * 73 + j * 151 + q * 37) % luck.size]
                if s > best:
                    best = s
                    to[c] = a * m + b
                    dist[c] = FAR[q]
    return order, to, dist, level


@njit(cache=True)
def cut(h, order, to, dist, level, cell, bite, talus, bed):
    """One step of erosion, in place. The stream power law with the
    receiver's new height (implicit, so any step is stable); then the rock
    that stands steeper than `talus` over the cell below it comes down.
    Nothing is cut below `bed`. Returns each cell's drainage area, km²."""
    flat = h.ravel()
    lev = level.ravel()
    tal = talus.ravel()
    soft = bite.ravel()
    low = bed.ravel()
    area = np.full(flat.size, cell * cell * 1e-6, dtype=np.float32)
    for k in range(order.size - 1, -1, -1):
        c = order[k]
        if to[c] != c:
            area[to[c]] += area[c]
    for k in range(order.size):
        c = order[k]
        r = to[c]
        if r == c:
            continue
        run = dist[c] * cell
        if lev[c] > flat[c]:
            # a hollow silts up, while the stream over its lip cuts that down
            flat[c] += (lev[c] - flat[c]) * 0.05
        elif flat[c] > flat[r]:
            f = soft[c] * math.sqrt(area[c]) / run
            z = (flat[c] + f * flat[r]) / (1.0 + f)
            flat[c] = max(z, min(flat[c], low[c]))
        top = flat[r] + tal[c] * run
        if flat[c] > top:
            flat[c] = top
    return area.reshape(h.shape)


def blur(h, sigma):
    """A wide blur, done small."""
    k = max(1, int(sigma // 4))
    if k == 1:
        return ndimage.gaussian_filter(h, sigma, mode='nearest')
    n, m = h.shape
    small = ndimage.zoom(ndimage.uniform_filter(h, k, mode='nearest'), (round(n / k) / n, round(m / k) / m),
                         order=1, grid_mode=True, mode='nearest')
    small = ndimage.gaussian_filter(small, sigma / k, mode='nearest')
    return ndimage.zoom(small, (n / small.shape[0], m / small.shape[1]), order=3, grid_mode=True, mode='nearest')


def erode(h, plan, out, cell, steps, bite, talus, bed, hold, keep=5000.0, lift=0.08, creep=0.02):
    """`steps` of it. `keep` is the scale in metres over which the land holds
    to its `plan`: anything broader is lifted back to it each step, anything
    finer is the water's to decide — except where `hold` (0..1) says the plan
    has a shape of its own to defend. `bite` (how fast a stream cuts) and
    `talus` (how steep the rock can stand) are maps. The cells marked `out`,
    where the water leaves, do not move."""
    h = h.astype(np.float64).copy()
    start = h[out]
    rng = np.random.default_rng(3)
    for _ in range(steps):
        order, to, dist, level = drain(h, out, rng.uniform(0.6, 1.4, 100003))
        area = cut(h, order, to, dist, level, cell, bite, talus, bed)
        gap = plan - h
        h += blur(gap, keep / cell) * lift * (1 - hold) + gap * hold
        # frost and soil: hillsides under the talus angle round over a little
        h += ndimage.laplace(h, mode='nearest') * creep
        h[out] = start
    return h, area
