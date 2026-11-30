/* WAVE 0 STUB — replaced by its owner.

   Grass, flowers and trees (DESIGN §4.4) are an empty group for now. */

export function createVegetation(THREE, ctx, { build }) {
  const group = new THREE.Group();
  group.name = 'vegetation';
  ctx.scene.add(group);
  return { ready: Promise.resolve(), update() {}, group };
}
