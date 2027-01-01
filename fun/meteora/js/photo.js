/* Meteora — photo mode: the fight held still, and a camera to walk round it.

   Drag to look round the fighter, scroll to come closer, Shift and scroll
   for a longer or a wider lens. Nothing moves until the pilot goes back. */

import * as THREE from 'three';

export function createPhoto(camera, stage) {
  const view = { az: 0, el: 0, dist: 40 }, off = new THREE.Vector3();
  let on = false, lens = 60, saving = false, drag = null;
  stage.addEventListener('pointerdown', e => {
    if (e.target !== stage || drag) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    try {
      stage.setPointerCapture(e.pointerId);
    } catch {
      if (e.isTrusted) drag = null;
    }
  });
  stage.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX;
    drag.y = e.clientY;
    view.az -= dx * 0.006;
    view.el = THREE.MathUtils.clamp(view.el + dy * 0.005, -1.45, 1.45);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    stage.addEventListener(type, e => { if (drag?.id === e.pointerId) drag = null; });
  }
  stage.addEventListener('wheel', e => {
    e.preventDefault();
    // Browsers turn a wheel with Shift held into a sideways one.
    const turn = e.deltaY || e.deltaX;
    if (e.shiftKey) lens = THREE.MathUtils.clamp(lens * Math.exp(turn * 0.0008), 12, 100);
    else view.dist = THREE.MathUtils.clamp(view.dist * Math.exp(turn * 0.0012), 9, 900);
  }, { passive: false });
  return {
    get on() { return on; },
    /* From wherever the camera is now, round `centre`. */
    open(centre) {
      off.subVectors(camera.position, centre);
      view.dist = Math.max(9, off.length());
      view.az = Math.atan2(off.x, off.z); view.el = Math.asin(THREE.MathUtils.clamp(off.y / view.dist, -1, 1));
      lens = camera.fov; on = true;
    },
    close() { on = false; saving = false; },
    save() { saving = true; },
    place(centre) {
      const flat = Math.cos(view.el);
      camera.position.set(Math.sin(view.az) * flat, Math.sin(view.el), Math.cos(view.az) * flat).multiplyScalar(view.dist).add(centre);
      camera.up.set(0, 1, 0);
      camera.lookAt(centre);
      if (camera.fov !== lens) { camera.fov = lens; camera.updateProjectionMatrix(); }
      camera.updateMatrixWorld();
    },
    /* Right after a frame is drawn: a canvas forgets its picture later on. */
    drawn(canvas) {
      if (!saving) return;
      saving = false;
      canvas.toBlob(blob => {
        if (!blob) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `meteora-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      }, 'image/png');
    },
  };
}
