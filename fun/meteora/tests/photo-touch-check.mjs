// Run with node fun/meteora/tests/photo-touch-check.mjs.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const threeUrl = new URL('../../../assets/vendor/three/three.module.min.js', import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'three') return { url: threeUrl, shortCircuit: true };
    return next(specifier, context);
  },
});

const THREE = await import('three');
const { createPhoto } = await import('../js/photo.js');

function makeStage() {
  const listeners = new Map();
  const stage = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    setPointerCapture(id) {
      if (stage.failCapture) throw new Error('InvalidStateError');
      stage.captured = id;
    },
    emit(type, ev) {
      for (const fn of listeners.get(type) || []) fn({ target: stage, ...ev });
    },
  };
  return stage;
}

const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
cam.position.set(0, 0, 40);
const centre = new THREE.Vector3(0, 0, 0);
const stage = makeStage();
const photo = createPhoto(cam, stage);
photo.open(centre);

// 1. Touch drag works via clientX/clientY even when movementX/movementY are undefined (iOS Safari)
stage.emit('pointerdown', { pointerId: 1, clientX: 100, clientY: 100, isTrusted: true });
stage.emit('pointermove', { pointerId: 1, clientX: 150, clientY: 120, movementX: undefined, movementY: undefined });
photo.place(centre);
assert.ok(Number.isFinite(cam.position.x) && Number.isFinite(cam.position.y), 'camera stays finite without movementX/Y');
const xAfterDrag1 = cam.position.x;
assert.ok(Math.abs(xAfterDrag1) > 0.1, 'clientX delta orbits camera');

// 2. Second finger cannot clobber first finger's drag (even if capture fails)
stage.failCapture = true;
stage.emit('pointerdown', { pointerId: 2, clientX: 300, clientY: 300, isTrusted: true });
stage.emit('pointermove', { pointerId: 2, clientX: 400, clientY: 400 });
photo.place(centre);
assert.equal(cam.position.x, xAfterDrag1, 'second finger ignored while first drag active');
stage.emit('pointermove', { pointerId: 1, clientX: 200, clientY: 120 });
photo.place(centre);
assert.notEqual(cam.position.x, xAfterDrag1, 'first finger continues dragging');

// 3. lostpointercapture releases active drag
stage.emit('lostpointercapture', { pointerId: 1 });
const xAfterRelease = cam.position.x;
stage.emit('pointermove', { pointerId: 1, clientX: 500, clientY: 120 });
photo.place(centre);
assert.equal(cam.position.x, xAfterRelease, 'lostpointercapture releases drag');

console.log('Meteora photo touch checks passed: clientX/Y deltas, multi-touch guard, lostpointercapture.');
