"""Steil's photo textures: Poly Haven scans (CC0) packed into WebP pairs.

    blender --background --factory-startup \
        --python fun/steil/tools/textures/fetch_polyhaven.py

(`-- --out DIR` writes the textures somewhere other than
fun/steil/assets/textures.) Needs Blender's Python only for its image codecs
and numpy; any interpreter that can `import bpy` will do.

Each set becomes two files:

    <name>-a.webp   RGB  albedo, sRGB        A  height, 3/255 (low) .. 1 (high)
    <name>-n.webp   RG   tangent normal x, y (OpenGL: +y is up the picture)
                    B    roughness           A  ambient occlusion, 3/255 .. 1

The 1k source maps are kept in work/polyhaven/ (git-ignored) and are not
downloaded twice. The script also writes ground/ground.json and
surface/surface.json (repeat size and mean linear albedo, which the terrain
and grass shaders tint with) and tests/pages/texture-array.json (the channel
means tests/texture-check.mjs expects to read back from the GPU).
"""
import json
import os
import re
import sys
import urllib.request

import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
GAME = os.path.normpath(os.path.join(HERE, '..', '..'))
WORK = os.path.normpath(os.path.join(GAME, '..', '..', 'work', 'polyhaven'))

# Layer order is the array order terrain.js indexes by; never reorder.
# gain and sat act on linear albedo: the scans were shot under different skies
# and exposures, and without this the trail reads darker than the turf beside
# it and the granite warmer than its own scree. The meadow scan is of dry
# lowland turf; its gain is what makes it a summer pasture.
GROUND = [
    dict(name='meadow', asset='grass_ground', gain=(0.70, 1.10, 0.70)),
    dict(name='hardpack', asset='dirt', gain=(1.8, 1.8, 1.8)),
    dict(name='loose', asset='rocky_trail'),
    dict(name='duff', asset='forrest_ground_03', gain=(0.7, 0.7, 0.7)),
    dict(name='granite', asset='rock_boulder_dry', gain=(0.9, 0.9, 0.9), sat=0.6),
    dict(name='scree', asset='gray_rocks', gain=(1.35, 1.35, 1.35), sat=0.8),
]
SURFACE = [
    dict(name='bark', asset='pine_bark'),
    dict(name='planks', asset='old_planks_02'),
    dict(name='roof', asset='roof_slates_02'),
]

# Normals and height are data, and as JPEG they would arrive with chroma
# subsampling and 8-bit steps already in them, to be compressed a second
# time here. Those two come as PNG (the displacement is 16-bit).
MAPS = {'Diffuse': 'jpg', 'nor_gl': 'png', 'Rough': 'jpg', 'Displacement': 'png', 'AO': 'jpg'}

API = 'https://api.polyhaven.com'
LUMA = np.array([0.2126, 0.7152, 0.0722])


def get(url, path):
    if os.path.exists(path):
        return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    # The API refuses the default urllib agent.
    request = urllib.request.Request(url, headers={'User-Agent': 'texture-fetch/1.0'})
    with urllib.request.urlopen(request, timeout=120) as response:
        data = response.read()
    # Written under another name first, so an interrupted run never leaves a
    # truncated file that the next run would take for a finished download.
    with open(path + '.part', 'wb') as f:
        f.write(data)
    os.replace(path + '.part', path)
    print(f'  fetched {os.path.basename(path)} ({len(data) / 1e6:.1f} MB)')


def fetch(asset):
    """Download one asset's metadata and 1k maps; return (info, {map: path})."""
    folder = os.path.join(WORK, asset)
    get(f'{API}/info/{asset}', os.path.join(folder, 'info.json'))
    get(f'{API}/files/{asset}', os.path.join(folder, 'files.json'))
    with open(os.path.join(folder, 'info.json')) as f:
        info = json.load(f)
    with open(os.path.join(folder, 'files.json')) as f:
        files = json.load(f)
    paths = {}
    for key, ext in MAPS.items():
        if key not in files:
            assert key == 'AO', f'{asset} has no {key} map'
            continue
        url = files[key]['1k'][ext]['url']
        paths[key] = os.path.join(folder, url.rsplit('/', 1)[1])
        get(url, paths[key])
    return info, paths


def load(path):
    """An image file as float H×W×C in its stored encoding, row 0 at the
    bottom (Blender's order, kept all the way through to the WebP)."""
    img = bpy.data.images.load(path, check_existing=False)
    # Without this Blender linearises 16-bit files as if they were colour.
    img.colorspace_settings.name = 'Non-Color'
    (w, h), channels = img.size, img.channels
    px = np.empty(w * h * channels, dtype=np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return px.reshape(h, w, channels).astype(np.float64)


def shrink(a, size):
    """Box filter to size×size; the sources are whole multiples of it."""
    factor = a.shape[0] // size
    assert a.shape[0] == a.shape[1] == size * factor, a.shape
    return a.reshape(size, factor, size, factor, -1).mean((1, 3))


def srgb_to_linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(c):
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def to_bytes(a):
    return np.rint(np.clip(a, 0.0, 1.0) * 255.0)


def soften(a, sigma=1.5):
    """Gaussian blur that wraps, so the result still tiles."""
    radius = int(np.ceil(3 * sigma))
    taps = np.arange(-radius, radius + 1)
    kernel = np.exp(-0.5 * (taps / sigma) ** 2)
    kernel /= kernel.sum()
    for axis in (0, 1):
        a = sum(k * np.roll(a, int(t), axis) for k, t in zip(kernel, taps))
    return a


def to_alpha(a):
    """0..1 → one of 64 byte levels, 3..255.

    WebP stores alpha losslessly whatever the quality, and at full detail the
    two alpha planes were over half the bytes (of 13.7 MB for the nine sets). A
    height blend and an occlusion term need neither 2 mm detail nor 256
    levels, so both are softened and stepped before they are stored.
    The lowest level is 3, not 0: a lossy WebP encoder is free to throw away
    the colour under a fully transparent pixel, and it does."""
    return 3.0 + 4.0 * np.rint(np.clip(a, 0.0, 1.0) * 63.0)


def pack(spec, size):
    """Returns (info, albedo+height bytes, normal+rough+ao bytes, mean linear albedo)."""
    info, paths = fetch(spec['asset'])

    albedo = shrink(srgb_to_linear(load(paths['Diffuse'])[..., :3]), size)
    albedo = albedo * np.array(spec.get('gain', (1.0, 1.0, 1.0)))
    luma = (albedo @ LUMA)[..., None]
    albedo = np.clip(luma + (albedo - luma) * spec.get('sat', 1.0), 0.0, 1.0)

    height = soften(shrink(load(paths['Displacement'])[..., :1], size))
    # Percentiles, not min and max: one deep crack or bright pebble would
    # otherwise squeeze the whole layer into a few grey levels, and the
    # height blend between layers needs the range.
    low, high = np.percentile(height, (0.5, 99.5))
    height = (height - low) / (high - low)

    normal = shrink(load(paths['nor_gl'])[..., :3] * 2.0 - 1.0, size)
    # No scan is dead level, and a mean tilt left in (5° on the duff) would
    # light the whole layer from a different side than its neighbours.
    normal[..., :2] -= normal[..., :2].mean((0, 1))
    normal /= np.linalg.norm(normal, axis=-1, keepdims=True)

    rough = shrink(load(paths['Rough'])[..., :1], size)
    ao = soften(shrink(load(paths['AO'])[..., :1], size)) if 'AO' in paths else np.ones_like(rough)

    a = np.concatenate([to_bytes(linear_to_srgb(albedo)), to_alpha(height)], axis=-1)
    n = np.concatenate([to_bytes(normal[..., :2] * 0.5 + 0.5), to_bytes(rough), to_alpha(ao)], axis=-1)
    return info, a, n, albedo.reshape(-1, 3).mean(0)


def save_webp(path, rgba_bytes, quality):
    h, w, _ = rgba_bytes.shape
    img = bpy.data.images.new(os.path.basename(path), w, h, alpha=True, is_data=True)
    img.pixels.foreach_set((rgba_bytes / 255.0).astype(np.float32).ravel())
    img.file_format = 'WEBP'
    img.save(filepath=path, quality=quality)
    bpy.data.images.remove(img)

    # Read the file back: the packing only works if alpha came through
    # untouched and was not multiplied into the colour on the way, which
    # would show as darker colour where alpha is lowest.
    back = np.rint(load(path) * 255.0)
    assert back.shape == rgba_bytes.shape, f'{path}: {back.shape}'
    assert np.array_equal(back[..., 3], rgba_bytes[..., 3]), f'{path}: alpha changed'
    alpha = rgba_bytes[..., 3]
    low = alpha <= np.percentile(alpha, 10)
    straight = rgba_bytes[low][:, :3].mean(0)
    premultiplied = (rgba_bytes[low][:, :3] * alpha[low][:, None] / 255.0).mean(0)
    drift = np.abs(back[low][:, :3].mean(0) - straight)
    assert np.all(drift < 0.25 * (straight - premultiplied) + 3.0), f'{path}: colour under low alpha drifted {drift}'
    error = np.abs(back - rgba_bytes)[..., :3]
    return os.path.getsize(path), error.mean()


def expected(rgba_bytes):
    """What the GPU should hold, as 0..1: channel means of the whole picture,
    of its upper half (a flipped upload fails this one) and of the colour
    under the lowest tenth of alpha (a premultiplied upload fails this one)."""
    h = rgba_bytes.shape[0]
    alpha = rgba_bytes[..., 3]
    cut = np.percentile(alpha, 10)
    mean = lambda a: (a.reshape(-1, a.shape[-1]).mean(0) / 255.0).round(5).tolist()
    return {
        'mean': mean(rgba_bytes),
        'top': mean(rgba_bytes[h // 2:]),
        'lowAlpha': round(cut / 255.0, 5),
        'low': mean(rgba_bytes[alpha <= cut][:, :3]),
    }


def build(specs, folder, size, out):
    os.makedirs(os.path.join(out, folder), exist_ok=True)
    entries, checks, total = [], [], 0
    for spec in specs:
        name = spec['name']
        print(f"{folder}/{name} <- {spec['asset']}")
        info, a, n, albedo = pack(spec, size)
        for suffix, rgba, quality in (('a', a, 88), ('n', n, 92)):
            path = os.path.join(out, folder, f'{name}-{suffix}.webp')
            nbytes, error = save_webp(path, rgba, quality)
            total += nbytes
            print(f'  {name}-{suffix}.webp {nbytes / 1024:.0f} KB, mean rgb error {error:.2f}/255')
        entries.append({
            'name': name,
            'source': spec['asset'],
            'metres': round(info['dimensions'][0] / 1000.0, 2),
            'albedo': albedo.round(4).tolist(),
        })
        checks.append({'name': name, 'a': expected(a), 'n': expected(n)})
    return entries, checks, total


def write_json(path, data):
    text = json.dumps(data, indent=2)
    # Number lists on one line, so a layer reads as a record.
    text = re.sub(r'\[[^\[\]{}]+\]', lambda m: ' '.join(m.group(0).split()).replace('[ ', '[').replace(' ]', ']'), text)
    with open(path, 'w') as f:
        f.write(text + '\n')


def main(out):
    ground, ground_checks, ground_bytes = build(GROUND, 'ground', 1024, out)
    surface, surface_checks, surface_bytes = build(SURFACE, 'surface', 512, out)
    write_json(os.path.join(out, 'ground', 'ground.json'), {'layers': ground})
    write_json(os.path.join(out, 'surface', 'surface.json'), {'sets': surface})
    write_json(os.path.join(GAME, 'tests', 'pages', 'texture-array.json'),
               {'ground': ground_checks, 'surface': surface_checks})
    print(f'ground {ground_bytes / 1e6:.2f} MB, surface {surface_bytes / 1e6:.2f} MB, '
          f'total {(ground_bytes + surface_bytes) / 1e6:.2f} MB')


if __name__ == '__main__':
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    main(os.path.abspath(args[args.index('--out') + 1]) if '--out' in args else os.path.join(GAME, 'assets', 'textures'))
