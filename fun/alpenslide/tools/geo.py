"""Map projection and elevation lookup shared by the bake scripts."""
import math, sys
from pathlib import Path
import numpy as np
from scipy.ndimage import map_coordinates

sys.path.insert(0, str(Path(__file__).parent))
from venues import venue, out_dir

KEY = sys.argv[2] if len(sys.argv) > 2 else 'stmoritz'
VENUE, OUT = venue(KEY), out_dir(KEY)
LAT, LON = VENUE['lat'], VENUE['lon']  # the game's origin, in the middle of the run
MX, MY = 111320 * math.cos(math.radians(LAT)) * 1.0016, 111170


def project(lon, lat):
    """Degrees to metres east and north of the origin."""
    return (lon - LON) * MX, (lat - LAT) * MY


def sample(tiles, x, y, order=1):
    lon, lat, z = LON + x / MX, LAT + y / MY, int(tiles['z'])
    u = (lon + 180) / 360 * 2 ** z - tiles['x0']
    v = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * 2 ** z - tiles['y0']
    return map_coordinates(tiles['h'], [v * 256 - .5, u * 256 - .5], order=order, mode='nearest')


def near_height(geo, x, y):
    return sample(np.load(geo / 'dem15.npz'), x, y)
