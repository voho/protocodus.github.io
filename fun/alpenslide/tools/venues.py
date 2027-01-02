"""The runs the game has, and where on the map each one lies.

Every bake script takes the venue's key as its second argument and reads its
numbers from here; `stmoritz` is the default, and its files sit in data/ itself.
The others have a directory of their own: data/<key>/.
"""
from pathlib import Path

VENUES = {
    # lat, lon: the game's origin, near the middle of the run.
    # way: what the run's pieces are called on the map; first: where the chain of them starts.
    # top, low: metres above the sea at the start and at the lowest point of the ice.
    'stmoritz': dict(lat=46.5045, lon=9.851, way='Olympia Bobrun', first=[9.84774, 46.5013409],
                     top=1852, low=1722, sun=(148, 23), rail='narrow_gauge'),
    # Igls: the operator gives a drop of about 100 m; the run-out climbs back beside the last bends.
    'igls': dict(lat=47.2215, lon=11.4290, way=None, first=[11.4354454, 47.221155], top=1124, low=1024, climb=16, outrun=190,
                 bend='Kurve', sun=(165, 19), rail=None),
    # Mount Van Hoevenberg's old run, as the map has it: the heights come from the tiles alone.
    'lakeplacid': dict(lat=44.2159, lon=-73.9276, way='Olympic Bobsled Run', first=[-73.923707, 44.2130337], top=None, low=None,
                       climb=18, outrun=225, extend=240, tightest=36.0, hairpin='Shady',
                       bend='Curve', sun=(160, 22), rail=None),
}


def venue(key):
    v = dict(VENUES[key], key=key)
    lat, lon = v['lat'], v['lon']
    v['town'] = (lon - .035, lat - .024, lon + .035, lat + .024)
    v['near'] = (lon - .035, lat - .025, lon + .035, lat + .025)
    v['far'] = (lon - .35, lat - .245, lon + .35, lat + .245)
    return v


def out_dir(key):
    base = Path(__file__).parent / '../data'
    d = base if key == 'stmoritz' else base / key
    d.mkdir(parents=True, exist_ok=True)
    return d
