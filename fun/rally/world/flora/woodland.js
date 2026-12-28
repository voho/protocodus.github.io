// The local 16 m survey keeps all the roadside clearings. Between that
// strip and the skyline, use a second measure of canopy cover from the
// WorldCover tree pixels. The two grids overlap by at least 140 m.
export function openWoodland({ x, z, width, height, step, packed }) {
  const density = new Uint8Array(width * height), runs = atob(packed);
  let end = 0;
  for (let i = 0; i < runs.length; i++) {
    const run = runs.charCodeAt(i), start = end;
    end += 1 + (run & 15);
    density.fill(run >> 4, start, end);
  }
  if (end !== density.length) throw new Error('Invalid woodland survey');
  return (east, south) => {
    const u = (east - x) / step, v = (south - z) / step;
    if (u < 0 || v < 0 || u >= width - 1 || v >= height - 1) return 0;
    const i = Math.floor(u), j = Math.floor(v), a = i + j * width;
    const top = density[a] + (density[a + 1] - density[a]) * (u - i);
    const bottom = density[a + width] + (density[a + width + 1] - density[a + width]) * (u - i);
    return (top + (bottom - top) * (v - j)) / 15;
  };
}
