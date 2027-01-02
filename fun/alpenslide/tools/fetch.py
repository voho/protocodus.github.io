"""Fetches what the bake scripts read: the map, and the heights of the ground.

    python -I tools/fetch.py geo [venue]

leaves in geo/ the map round the run (stm-land_use.json, stm-segment.json,
stm-building.json, stm-land.json), forest and lakes as far as the peaks are
drawn (far-land_cover.json, far-water.json), and heights near and far
(dem15.npz, dem13.npz). The map is OpenStreetMap as Overture Maps publishes it
and the heights are Terrain Tiles, both on Amazon's open data and both read
without an account. See ../CREDITS.md for their licences.
"""
import json, math, os, sys
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from urllib.request import urlopen
import numpy as np
import pyarrow.compute as pc
import pyarrow.dataset as ds
import pyarrow.fs as fs
import shapely
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))   # for python -I, which leaves it out
from venues import venue

GEO = Path(sys.argv[1])
V = venue(sys.argv[2] if len(sys.argv) > 2 else 'stmoritz')
RELEASE = 'overturemaps-us-west-2/release/2026-12-16.0/'
TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{}/{}/{}.png'
# west, south, east, north
TOWN = V['town']          # the run and the village round it
ENGADIN = V['far']        # as far as the peaks are drawn
# A proxy and its certificates where a machine has them; both are None elsewhere.
s3 = fs.S3FileSystem(anonymous=True, region='us-west-2', proxy_options=os.environ.get('HTTPS_PROXY'),
                     tls_ca_file_path=os.environ.get('SSL_CERT_FILE'))


def rows(kind, box, columns=None, subtypes=None):
    """One of Overture's tables, as the rows that touch a box."""
    west, south, east, north = box
    table = ds.dataset(f'{RELEASE}{kind}/', filesystem=s3, format='parquet')
    touching = ((pc.field('bbox', 'xmin') < east) & (pc.field('bbox', 'xmax') > west)
                & (pc.field('bbox', 'ymin') < north) & (pc.field('bbox', 'ymax') > south))
    if subtypes:
        touching &= pc.field('subtype').isin(subtypes)
    columns = columns or [c for c in table.schema.names if c not in ('bbox', 'sources')]
    return table.to_table(columns=columns, filter=touching).to_pylist()


def heights(zoom, box):
    """The Terrain Tiles under a box, as one array of metres above the sea."""
    if (GEO / f'dem{zoom}.npz').exists():
        return
    west, south, east, north = box
    column = lambda lon: int((lon + 180) / 360 * 2 ** zoom)
    row = lambda lat: int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2 ** zoom)
    x0, x1, y0, y1 = column(west), column(east), row(north), row(south)

    def tile(at):
        with urlopen(TILES.format(zoom, *at)) as reply:
            rgb = np.array(Image.open(BytesIO(reply.read())).convert('RGB')).astype(float)
        return rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768

    with ThreadPoolExecutor(8) as pool:
        tiles = list(pool.map(tile, [(x, y) for y in range(y0, y1 + 1) for x in range(x0, x1 + 1)]))
    wide = x1 - x0 + 1
    h = np.block([tiles[i:i + wide] for i in range(0, len(tiles), wide)])
    np.savez(GEO / f'dem{zoom}.npz', h=h, z=zoom, x0=x0, y0=y0)
    print(f'dem{zoom}', h.shape)


GEO.mkdir(parents=True, exist_ok=True)
heights(15, V['near'])
heights(13, V['far'])

for kind in ('base/land_use', 'transportation/segment', 'buildings/building', 'base/land'):
    found = rows(f'theme={kind.split("/")[0]}/type={kind.split("/")[1]}', TOWN)
    for r in found:
        r['g'] = json.loads(shapely.to_geojson(shapely.from_wkb(r.pop('geometry'))))
    name = f'stm-{kind.split("/")[1]}.json'
    json.dump(found, open(GEO / name, 'w'), default=str)
    print(name, len(found))

edge = shapely.box(*ENGADIN)
for kind, subtypes in (('land_cover', ['forest', 'shrub']), ('water', ['lake', 'reservoir'])):
    found = []
    for r in rows(f'theme=base/type={kind}', ENGADIN, ['subtype', 'geometry'], subtypes):
        g = shapely.intersection(shapely.make_valid(shapely.from_wkb(r['geometry'])), edge)
        if not g.is_empty:
            found.append(dict(subtype=r['subtype'], g=json.loads(shapely.to_geojson(g))))
    json.dump(found, open(GEO / f'far-{kind}.json', 'w'))
    print(f'far-{kind}.json', len(found))
