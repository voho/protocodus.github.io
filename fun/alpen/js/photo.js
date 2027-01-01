/* Photo mode: the paused run, seen from wherever you like, without the menu.

   The world stays frozen, so nothing here runs per frame: a drag or a scroll
   moves the lens and asks for one new picture. */

const NEAR = 2.2;
const FAR = 16;
const LOW = -0.12;      // radians below the rider's own level
const HIGH = 1.25;
const CLEAR = 0.35;     // metres the lens keeps over the snow
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function createPhotoMode({ camera, stage, curtain, bar, rider, heightAt, onToggle, redraw }) {
  let on = false;
  let yaw = 0;
  let pitch = 0;
  let distance = 6;
  let saving = false;
  const before = { position: camera.position.clone(), quaternion: camera.quaternion.clone(), fov: 0 };
  const fingers = new Map();

  function aim() {
    const { x, z } = rider.pos;
    const y = rider.pos.y + 1;
    const across = Math.cos(pitch) * distance;
    const px = x + Math.sin(yaw) * across;
    const pz = z + Math.cos(yaw) * across;
    camera.position.set(px, Math.max(y + Math.sin(pitch) * distance, heightAt(px, pz) + CLEAR), pz);
    camera.lookAt(x, y, z);
    camera.updateMatrixWorld();
    redraw();
  }

  function open() {
    if (on) return;
    on = true;
    before.position.copy(camera.position);
    before.quaternion.copy(camera.quaternion);
    before.fov = camera.fov;
    const dx = camera.position.x - rider.pos.x;
    const dz = camera.position.z - rider.pos.z;
    yaw = Math.atan2(dx, dz) + 0.7;
    pitch = 0.16;
    distance = 5.5;
    camera.fov = 50;
    camera.updateProjectionMatrix();
    curtain.classList.add('photo');
    bar.hidden = false;
    onToggle(true);
    aim();
    bar.querySelector('button').focus({ preventScroll: true });
  }

  function close() {
    if (!on) return;
    on = false;
    fingers.clear();
    camera.position.copy(before.position);
    camera.quaternion.copy(before.quaternion);
    camera.fov = before.fov;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    curtain.classList.remove('photo');
    bar.hidden = true;
    onToggle(false);
    redraw();
  }

  /* Called straight after the picture is drawn: the drawing buffer is not
     kept, so by the next task there would be nothing in it to save. */
  function drawn() {
    if (!saving) return;
    saving = false;
    stage.toBlob((blob) => {
      if (!blob) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'alpen.jpg';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    }, 'image/jpeg', 0.94);
  }

  const zoom = (by) => { distance = clamp(distance * by, NEAR, FAR); };

  curtain.addEventListener('pointerdown', (e) => {
    if (!on) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      curtain.setPointerCapture?.(e.pointerId);
    } catch {
      if (e.isTrusted) fingers.delete(e.pointerId);
    }
  });
  curtain.addEventListener('pointermove', (e) => {
    const last = fingers.get(e.pointerId);
    if (!on || !last) return;
    if (fingers.size === 1) {
      yaw -= (e.clientX - last.x) * 0.006;
      pitch = clamp(pitch + (e.clientY - last.y) * 0.005, LOW, HIGH);
    } else {
      let other;
      for (const [id, pt] of fingers) if (id !== e.pointerId) { other = pt; break; }
      if (other) {
        const was = Math.hypot(last.x - other.x, last.y - other.y);
        const is = Math.hypot(e.clientX - other.x, e.clientY - other.y);
        if (was > 0 && is > 0) zoom(was / is);
      }
    }
    last.x = e.clientX;
    last.y = e.clientY;
    aim();
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    curtain.addEventListener(type, (e) => fingers.delete(e.pointerId));
  }
  curtain.addEventListener('wheel', (e) => {
    if (!on) return;
    e.preventDefault();
    zoom(Math.exp(e.deltaY * 0.0012));
    aim();
  }, { passive: false });

  /* Everything the menu does with a click or a key is held back while the
     lens is out; Tab, Enter and Space still work the two buttons. */
  curtain.addEventListener('click', (e) => { if (on) e.stopImmediatePropagation(); }, true);
  window.addEventListener('keydown', (e) => {
    if (!on || e.altKey || e.ctrlKey || e.metaKey) return;
    const turn = { ArrowLeft: 1, ArrowRight: -1, KeyA: 1, KeyD: -1 }[e.code];
    const tilt = { ArrowUp: 1, ArrowDown: -1 }[e.code];
    const near = { KeyW: 0.92, KeyS: 1 / 0.92 }[e.code];
    if (turn) yaw += turn * 0.09;
    if (tilt) pitch = clamp(pitch + tilt * 0.06, LOW, HIGH);
    if (near) zoom(near);
    if (turn || tilt || near) { e.preventDefault(); aim(); }
    if (e.code === 'Escape') close();
    if (!['Tab', 'Enter', 'Space'].includes(e.code)) e.stopImmediatePropagation();
    else e.stopPropagation();
  }, true);
  bar.querySelector('[data-photo-save]').addEventListener('click', () => {
    saving = true;
    redraw();
  });
  bar.querySelector('[data-photo-done]').addEventListener('click', close);

  return { get on() { return on; }, open, close, drawn };
}
