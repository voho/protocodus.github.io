"""Measure tree cover out to the skyline, independently of the 16 m road survey.

Run with the same dependencies as build-region.py. WorldCover is a categorical
raster. Integrate its 10 m tree cells before resampling, including narrow belts
of trees across agricultural land. This pass never alters the driving surface.
"""
import base64
import json
from pathlib import Path
import runpy
import subprocess
import sys

import numpy as np
from scipy.ndimage import gaussian_filter

region = runpy.run_path(str(Path(__file__).with_name('build-region.py')))
ROOT = region['ROOT']
READ = """
import { createRouteLayout, STAGES } from './fun/rally/route.js';
import { reliefLocation } from './fun/rally/world/relief.js';
const stage = STAGES.find(s => s.id === process.argv[1]);
const { bounds: { minX, maxX, minZ, maxZ } } = createRouteLayout(stage);
let location = reliefLocation;
if (stage.id !== 'czech') {
  const { survey } = await import('./fun/rally/world/regions/' + stage.id + '/survey.js');
  const [lat, lon, dy, dx] = survey.location;
  location = (x, z) => ({latitude: lat - z / dy, longitude: lon + x / dx});
}
console.log(JSON.stringify({ bounds: [minX, minZ, maxX, maxZ],
  points: [location(0, 0), location(1000, 0), location(0, 1000)] }));
"""


def build(name):
    data = json.loads(subprocess.run(['node', '--no-warnings', '--input-type=module', '-e', READ, name],
                                     cwd=ROOT, check=True, capture_output=True, text=True).stdout)
    frame, (origin, east, south) = np.array(data['bounds']), data['points']
    margin, step = 2240, 24
    low = np.floor((frame[:2] - margin) / step).astype(int) * step
    high = np.ceil((frame[2:] + margin) / step).astype(int) * step
    # A border one step wide keeps the filter supported on all four sides.
    x, z = np.meshgrid(*(np.arange(a - step, b + step + 1, step / 3) for a, b in zip(low, high)))

    def coordinate(key):
        return origin[key] + (x * (east[key] - origin[key]) + z * (south[key] - origin[key])) / 1000

    def path(ns, lat, ew, lon):
        return region['WORLDCOVER'].format(f'{ns}{lat:02d}{ew}{lon:03d}')

    kinds = region['degree_tiles'](coordinate('latitude'), coordinate('longitude'), 3, path, 0)
    if np.count_nonzero(kinds) < kinds.size * .5:
        raise ValueError(f'Incomplete WorldCover tile at {name}')
    cover = gaussian_filter((kinds == 10).astype(np.float32), 1.18)[3:-3:3, 3:-3:3]
    # The upper four bits are density, the lower four bits a run length.
    # Large fields and bodies of water generally cost just a handful of bytes.
    quantized = np.rint(15 * cover).astype(np.uint8)
    result = bytearray()
    for value in quantized.flat:
        tone = int(value) << 4
        if result and result[-1] >> 4 == value and result[-1] < tone + 15:
            result[-1] += 1
        else:
            result.append(tone)
    path = ROOT / 'fun' / 'rally' / 'world' / 'regions' / name / 'woodland.js'
    path.write_text('// ESA WorldCover 2021 v200. See ../credits.txt and scripts/rally/build-woodland.py.\n'
                    f'export const woodland = {{ x: {low[0]}, z: {low[1]}, step: {step}, '
                    f'width: {cover.shape[1]}, height: {cover.shape[0]},\n'
                    f"  packed: '{base64.b64encode(result).decode()}' }};\n")
    print(f'{name:>10}   {cover.shape[1]} × {cover.shape[0]}   {cover.mean():.1%} trees   '
          f'{path.stat().st_size / 1024:.1f} KiB', flush=True)


if __name__ == '__main__':
    stages = ['czech'] + [name for name in region['REGIONS'] if name != 'nevada']
    for stage in sys.argv[1:] or stages:
        if stage not in stages:
            sys.exit(f"Name a wooded stage from {', '.join(stages)}")
        build(stage)
