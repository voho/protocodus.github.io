"""Build the surveyed land of a stage abroad. Run with Python, NumPy, SciPy, Pillow, Rasterio and Shapely:

    python scripts/rally/build-region.py <stage> [output folder]

It writes world/regions/<stage>/survey.js and ortho.webp from open data, whose
sources and licences are in world/regions/credits.txt. The road comes from
sites.js, and the land near it is lifted or lowered to meet it. The origin, the
frame of the photograph and the parcels (`fields`) are read from the present
survey.js and kept: edit those by hand.
"""
import base64
import io
import json
import math
import subprocess
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.warp import transform
from rasterio.windows import Window
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.spatial import cKDTree
from shapely.geometry import LineString, Polygon
from shapely.ops import substring

ROOT = Path(__file__).resolve().parents[2]
SENTINEL = "/vsicurl/https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/"
COPERNICUS = "/vsicurl/https://copernicus-dem-30m.s3.amazonaws.com/{0}/{0}.tif"
WORLDCOVER = "/vsicurl/https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_{}_Map.tif"
TERRAIN = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{}/{}/{}.png"

# A cloudless Sentinel-2 scene and the gain of its print, for all colours or each, how far the hills are
# drawn, and how many nodes of 16 m blur away the houses and trees that the
# radar saw. `glades` thin the woods beside the road: from and to in metres,
# side, inner and outer edge in metres, and the share that is left.
REGIONS = {
    "iowa": dict(scene="15/T/VF/2022/7/S2B_15TVF_20220715_0_L2A", gain=1.5, reach=2600, smooth=0.5, tiles=14,
                 glades=[(860, 960, 1, 3, 16, 0), (860, 960, -1, 3, 16, 0)]),
    "furka": dict(scene="32/T/MS/2022/7/S2B_32TMS_20220718_0_L2A", gain=1.15, reach=5800, smooth=1, glades=[]),
    "alsace": dict(scene="32/U/LU/2022/6/S2B_32ULU_20220618_0_L2A", gain=1.6, reach=3400, smooth=2.4,
                   glades=[(470, 770, 1, 4, 75, 0), (960, 1450, 1, 4, 40, 0.1), (960, 1450, -1, 4, 30, 0.2), (4400, 4580, -1, 5, 60, 0.2), (4400, 4580, 1, 5, 60, 0.1)]),
    "andalusia": dict(scene="30/S/TF/2023/4/S2B_30STF_20230426_0_L2A", gain=1.35, reach=4200, smooth=1.4, glades=[]),
    "provence": dict(scene="31/T/FJ/2023/7/S2A_31TFJ_20230708_0_L2A", gain=1.5, reach=3200, smooth=2,
                     glades=[(0, 900, 1, 4, 34, 0.2), (0, 900, -1, 4, 26, 0.3), (1560, 2420, -1, 3, 46, 0.05), (1980, 2260, -1, 40, 110, 0.35), (3420, 3900, 1, 4, 30, 0.3)]),
    "tuscany": dict(scene="32/T/PN/2022/6/S2B_32TPN_20220602_0_L2A", gain=1.6, reach=3400, smooth=1.2,
                    glades=[(0, 560, -1, 4, 40, 0.15), (0, 300, 1, 4, 30, 0.15)]),
    "ireland": dict(scene="29/U/LT/2023/8/S2B_29ULT_20230816_0_L2A", gain=1.7, reach=6800, smooth=0.8, glades=[]),
    "nevada": dict(scene="11/S/QA/2022/4/S2A_11SQA_20220425_0_L2A", gain=(1.15, 1, 0.9), reach=4200, smooth=0.6, tiles=14, glades=[]),
    "bretagne": dict(scene="30/U/WU/2021/8/S2B_30UWU_20210814_1_L2A", gain=1.6, reach=3600, smooth=1.6, glades=[]),
    "vietnam": dict(scene="48/Q/VK/2020/10/S2B_48QVK_20201023_1_L2A", gain=(1.75, 1.6, 1.1), reach=4600, smooth=1.4, glades=[]),
}

READ = """
import { registerHooks } from 'node:module';
const [root, id] = process.argv.slice(1), three = new URL('assets/vendor/three/three.module.min.js', root).href;
registerHooks({ resolve: (name, context, next) => (name === 'three' ? { url: three, shortCircuit: true } : next(name, context)) });
const { STAGES, createRouteLayout } = await import(new URL('fun/rally/route.js', root));
const { survey } = await import(new URL(`fun/rally/world/regions/${id}/survey.js`, root));
const route = createRouteLayout(STAGES.find((stage) => stage.id === id)), road = [];
for (let d = 0; d <= route.length; d += 4) { const p = route.sample(d); road.push([p.x, -p.z, p.y]); }
const { datum, location, photo, fields } = survey;
console.log(JSON.stringify({ datum, location, photo, fields, road }));
"""


def raster(path, lat, lon, band=1, order=1, **options):
    """Samples of a remote raster at the given places."""
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"), rasterio.open(path) as image:
        x, y = lon, lat
        if not image.crs.is_geographic:
            x, y = (np.array(v).reshape(lat.shape) for v in transform("EPSG:4326", image.crs, lon.ravel().tolist(), lat.ravel().tolist()))
        to = ~image.transform
        col, row = to.a * x + to.c, to.e * y + to.f
        left, top = int(col.min()) - 3, int(row.min()) - 3
        window = Window(left, top, int(col.max()) + 4 - left, int(row.max()) + 4 - top)
        cells = image.read(band, window=window, boundless=True, fill_value=0)
        return map_coordinates(cells, [row - top - 0.5, col - left - 0.5], order=order, mode="nearest", output=np.float32)


def degree_tiles(lat, lon, size, name, order):
    """A mosaic of rasters that each cover `size` degrees, named after their south-west corner."""
    out = np.zeros(lat.shape, np.float32)
    south, west = np.floor(lat / size) * size, np.floor(lon / size) * size
    for a, o in sorted(set(zip(south.ravel().astype(int).tolist(), west.ravel().astype(int).tolist()))):
        here = (south == a) & (west == o)
        out[here] = raster(name("N" if a >= 0 else "S", abs(a), "E" if o >= 0 else "W", abs(o)), lat[here], lon[here], order=order)
    return out


def terrain_tiles(lat, lon, zoom):
    """Bare ground heights from the USGS survey, which the Terrain Tiles carry."""
    size = 2**zoom * 256
    x = (lon + 180) / 360 * size - 0.5
    y = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * size - 0.5
    x0, x1, y0, y1 = (int(v // 256) for v in (x.min(), x.max() + 1, y.min(), y.max() + 1))

    def load(tile):
        data = urllib.request.urlopen(TERRAIN.format(zoom, *tile), timeout=60).read()
        r, g, b = np.asarray(Image.open(io.BytesIO(data)).convert("RGB"), np.float32).transpose(2, 0, 1)
        return r * 256 + g + b / 256 - 32768

    with ThreadPoolExecutor(8) as pool:
        rows = [np.hstack(list(pool.map(load, [(i, j) for i in range(x0, x1 + 1)]))) for j in range(y0, y1 + 1)]
    return map_coordinates(np.vstack(rows), [y - y0 * 256, x - x0 * 256], order=1)


def pack(rows):
    """Differences along each row, as zigzag variable-length bytes (`sample` in relief.js reads them)."""
    out = bytearray()
    for row in rows:
        previous = 0
        for value in row.tolist():
            step, previous = value - previous, value
            n = 2 * step if step >= 0 else -2 * step - 1
            while n > 127:
                out.append(n & 127 | 128)
                n >>= 7
            out.append(n)
    return base64.b64encode(bytes(out)).decode()


def nodes(low, high, step):
    width, height = (np.round((high - low) / step) + 1).astype(int)
    return np.meshgrid(low[0] + np.arange(width) * step, high[1] - np.arange(height) * step)


def meet_road(road, x, y, ground):
    """How much to lift the land so that it meets the road, fading out over half a kilometre."""
    lift = road[:, 2] - ground
    tree, places = cKDTree(road[:, :2]), np.c_[x.ravel(), y.ravel()]
    out = np.zeros(len(places))
    near = np.isfinite(tree.query(places, distance_upper_bound=700)[0])
    r, i = tree.query(places[near], k=120)
    weight = np.exp(-((r / np.maximum(30, 0.55 * r[:, :1] + 18)) ** 2) / 2)
    fade = np.clip((r[:, 0] - 60) / 480, 0, 1)
    out[near] = (weight * lift[i]).sum(1) / weight.sum(1) * (1 - fade * fade * (3 - 2 * fade))
    return out.reshape(x.shape)


def ashore(ground):
    """The sea keeps its level where a road on the cliffs lifts the land."""
    return np.clip(ground / 12, 0, 1)


def build(name, out):
    region = REGIONS[name]
    old = json.loads(subprocess.run(["node", "--input-type=module", "-e", READ, "--", ROOT.as_uri() + "/", name], check=True, capture_output=True, text=True).stdout)
    road, datum, photo = np.array(old["road"]), old["datum"], old["photo"]
    road[:, 2] += datum
    latitude, longitude, per_latitude, per_longitude = old["location"]
    place = lambda x, y: (latitude + y / per_latitude, longitude + x / per_longitude)

    def heights(x, y):
        if "tiles" in region:
            return terrain_tiles(*place(x, y), region["tiles"])
        return degree_tiles(*place(x, y), 1, lambda ns, a, ew, o: COPERNICUS.format(f"Copernicus_DSM_COG_10_{ns}{a:02d}_00_{ew}{o:03d}_00_DEM"), 1)

    # 16 m nodes in the corridor of the road, and 64 m nodes as far as the hills go.
    line = road[:, :2]
    low, high = np.floor((line.min(0) - 368) / 16) * 16, np.ceil((line.max(0) + 368) / 16) * 16
    margin = 12
    x, y = nodes(low - margin * 16, high + margin * 16, 16)
    near = gaussian_filter(heights(x, y), region["smooth"])
    under = map_coordinates(near, [(high[1] - line[:, 1]) / 16 + margin, (line[:, 0] - low[0]) / 16 + margin], order=1)
    near = (near + meet_road(road, x, y, under) * ashore(near))[margin:-margin, margin:-margin]
    x, y = x[margin:-margin, margin:-margin], y[margin:-margin, margin:-margin]
    reach = region["reach"] + 400
    far_low, far_high = np.floor((line.min(0) - reach) / 64) * 64, np.ceil((line.max(0) + reach) / 64) * 64
    far_x, far_y = nodes(far_low, far_high, 64)
    far = heights(far_x, far_y)
    far += meet_road(road, far_x, far_y, heights(line[:, 0], line[:, 1])) * ashore(far)

    # Trees in the high half of a byte, bare ground in the low half.
    centre, half, size = (photo["x"], photo["north"]), photo["half"], 1024
    across = ((np.arange(size) + 0.5) / size * 2 - 1) * half
    lat, lon = place(*np.meshgrid(centre[0] + across, centre[1] - across))
    kinds = degree_tiles(lat, lon, 3, lambda ns, a, ew, o: WORLDCOVER.format(f"{ns}{a:02d}{ew}{o:03d}"), 0).round()
    pixel = 2 * half / size
    share = lambda mask: map_coordinates(gaussian_filter(mask.astype(np.float32), 0.7), [(centre[1] + half - y) / pixel - 0.5, (x - centre[0] + half) / pixel - 0.5], order=1, mode="nearest")
    trees, bare = share(kinds == 10), share(np.isin(kinds, [60, 70]))
    if name != "furka":  # above the tree line the shrubs are only alpenrose
        bare = np.maximum(bare, share(kinds == 20) * 0.4)

    def covered(shapes):
        fine = rasterize([(shape, 1) for shape in shapes], (near.shape[0] * 4, near.shape[1] * 4), transform=from_origin(low[0] - 8, high[1] + 8, 4, 4))
        return fine.reshape(near.shape[0], 4, near.shape[1], 4).mean((1, 3))

    if old["fields"]:
        trees = trees * (1 - np.clip(covered([Polygon(np.reshape(field[3:], (-1, 2))) for field in old["fields"]]) * 1.6, 0, 1))
    path = LineString(line)
    for start, end, side, inner, outer, left in region["glades"]:
        glade = substring(path, start, end).buffer(-side * outer, single_sided=True).buffer(0).difference(path.buffer(inner))
        trees = trees * (1 - np.clip(covered([glade]) * 1.5, 0, 1) * (1 - left))
    nibble = lambda v: np.clip(np.round(v * 15), 0, 15).astype(int)

    def grid(name, origin, step, cells):
        return f"  {name}: {{ x: {int(origin[0])}, north: {int(origin[1])}, step: {step}, width: {cells.shape[1]}, height: {cells.shape[0]},\n    packed: '{pack(cells)}' }},\n"

    quarter = lambda v: np.round((v - datum) * 4).astype(int)
    out.mkdir(parents=True, exist_ok=True)
    (out / "survey.js").write_text(
        "// Surveyed land around the stage. Sources and licences: ../credits.txt.\n// Made by scripts/rally/build-region.py.\nexport const survey = {\n"
        + "".join(f"  {key}: {json.dumps(old[key])},\n" for key in ("datum", "location", "photo"))
        + grid("near", (low[0], high[1]), 16, quarter(near))
        + grid("far", (far_low[0], far_high[1]), 64, quarter(far))
        + grid("cover", (low[0], high[1]), 16, nibble(trees) * 16 + nibble(bare))
        + "  // Kind, direction of the rows in degrees, tone, then the corners (x, north) in metres.\n  fields: [\n"
        + "".join(f"    {json.dumps(field, separators=(',', ':'))},\n" for field in old["fields"]) + "  ],\n};\n")

    with ThreadPoolExecutor(3) as pool:
        bands = pool.map(lambda band: raster(f"{SENTINEL}{region['scene']}/{band}.tif", lat, lon), ("B04", "B03", "B02"))
    light = np.clip(np.stack(list(bands), -1) / 1e4 * region["gain"], 0, 1)
    colour = np.where(light < 0.0031308, light * 12.92, 1.055 * light ** (1 / 2.4) - 0.055)
    Image.fromarray((colour * 255 + 0.5).astype(np.uint8)).save(out / "ortho.webp", quality=82, method=6)


if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] not in REGIONS:
        sys.exit(f"Name a stage: {', '.join(REGIONS)}.")
    build(sys.argv[1], Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "fun/rally/world/regions" / sys.argv[1])
