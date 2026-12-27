import { hash, noise } from '../../geology/surface.js';

// Hawthorn and gorse catch along field boundaries. There are occasional
// taller trees on the sheltered side, with a much lower profile near the sea.
export function hedgebank(c, set) {
  const { route } = c, irish = c.stage.id === 'ireland', thorn = set.repeated('hedge', 630, true);
  const tints = [0xe3e9ba, 0xd5e9d8, 0xf9ecc7, 0xd0d5aa, 0xe7ebdf];
  return (x, z, angle, run, scale, trees) => {
    const p = route.project(x, z);
    if (p.offset < 8 || p.offset > 360 || !c.free(x, z, 0.85) || route.land.trees(x, z) > 0.35) return;
    const dx = Math.cos(angle) * run / 2, dz = -Math.sin(angle) * run / 2;
    const y = route.heightAt(x, z, p.distance), a = route.heightAt(x - dx, z - dz, p.distance), b = route.heightAt(x + dx, z + dz, p.distance);
    if (y < 3 || Math.abs(b - a) > run * 0.58) return;
    const roll = Math.atan2(b - a, run), tint = tints[Math.floor(hash(x, z, 19) * tints.length)];
    const size = scale * (0.75 + 0.25 * hash(x, z, 88));
    thorn(x, y - 0.09, z, angle, { roll, scale: size, stretch: run / (3.1 * size), tint });
    if (p.offset < 90) (c.bankLeaves ??= []).push({ x, y, z, dx, dz, scale, dy: (b - a) * 0.5 });
    if (!trees || p.offset < 15 || hash(x, z, 29) > (irish ? 0.055 : 0.165)) return;
    const kind = irish ? 'willow' : hash(x, z, 24) > 0.5 ? 'oak' : 'hazel';
    const height = (irish ? 2.8 : 4.5) * (0.92 + 0.84 * noise(x / 20, z / 20, 33));
    (c.hedgeTrees ??= []).push({ x, z, kind, height, p });
  };
}

export function* bankTrees(c, plants) {
  // Two loose sprays interrupt the clipped outline along the near banks.
  for (const { x, y, z, dx, dz, dy, scale } of c.bankLeaves ?? []) {
    for (const side of [-0.5, 0.5]) {
      const px = x + dx * side, pz = z + dz * side, h = scale * (1.31 + 0.66 * hash(px, pz, 50));
      plants.card(side < 0 ? 'scrub0' : 'scrub1', px, y + dy * side - 0.12, pz, h, h * 1.39, 0xb5ca83);
    }
  }
  for (const { x, z, kind, height, p } of c.hedgeTrees ?? []) {
    plants.tree(x, z, kind, height, 0.94 + hash(x, z, 8) * 0.3, hash(x, z, 9) > 0.5 ? 0x94ae74 : 0x88a573, p);
    yield;
  }
}
