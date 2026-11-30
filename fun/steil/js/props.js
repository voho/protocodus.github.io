/* WAVE 0 STUB — replaced by its owner.

   The start hut, finish arch, tape, fences and chalets (DESIGN §4.4) are an
   empty group for now. */

export function createProps(THREE, ctx, { build }) {
  const group = new THREE.Group();
  group.name = 'props';
  ctx.scene.add(group);
  return { ready: Promise.resolve(), update() {}, group };
}
