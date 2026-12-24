"""Spread colour under the transparent parts of a picture, so that the small
versions of a cut-out texture keep no dark or pale fringe."""
import numpy as np


def bleed(rgba):
    """Takes straight-alpha RGBA in 0..1 with sides that a power of two covers."""
    height, width = rgba.shape[:2]
    size = 1
    while size < max(height, width):
        size *= 2
    alpha = np.zeros((size, size, 1), np.float32)
    alpha[:height, :width] = rgba[..., 3:]
    colour = np.zeros((size, size, 3), np.float32)
    colour[:height, :width] = rgba[..., :3] * rgba[..., 3:]
    out = np.where(alpha > 0.02, colour / np.maximum(alpha, 0.02), 0)
    filled = alpha > 0.02
    step = 1
    while step < size:
        step *= 2
        cells = size // step
        c = colour.reshape(cells, step, cells, step, 3).sum((1, 3))
        w = alpha.reshape(cells, step, cells, step, 1).sum((1, 3))
        near = np.repeat(np.repeat(w > 0.05 * step, step, 0), step, 1)
        mean = np.repeat(np.repeat(c / np.maximum(w, 1e-4), step, 0), step, 1)
        out = np.where(~filled & near, mean, out)
        filled |= near
    return np.concatenate([out[:height, :width], rgba[..., 3:]], -1)
