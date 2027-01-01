/* Meteora — flying with two thumbs, on a phone or a tablet.

   The left thumb steers: wherever it lands on the left of the screen is the
   middle of a stick, and the stick puts the aim cursor where it points, as
   a gamepad's does. A slider down the left edge is the throttle. The right
   thumb has the buttons it needs in a fight; everything else is one tap
   further, under "···". Holding, pressing and the aim all go into the
   state in controls.js, so the game cannot tell a button from a key.

   It appears with the first touch and goes when a mouse moves. The HUD
   lays itself out round it (hud.js, `setTouch`), in the same units, which
   it leaves in --u. */

import { ACTIONS, HELD, setCursor } from './controls.js';
import { TOUCH_NAMES } from './keys.js';
import { LANTERN } from './pilot-systems.js';

const REACH = 62;      // px from the middle of the stick to its rim
const MAIN = ['guns', 'ordnance', 'boost', 'drift', 'flares', 'cycleTarget'];
const APART = new Set([...MAIN, 'lantern', 'faster', 'slower', 'aimLeft', 'aimRight', 'aimUp', 'aimDown']);
export const TRAY = ACTIONS.map(([a]) => a).filter(a => !APART.has(a));

/* A thumb `dx`, `dy` pixels from the middle of the stick, as a cursor: fine
   near the middle, all of it at the rim. */
export function stickCursor(dx, dy) {
  const d = Math.hypot(dx, dy), r = Math.min(1, d / REACH);
  if (r < 0.06) return [0, 0];
  const k = (0.3 * r + 0.7 * r * r) / d;
  return [dx * k, dy * k];
}

export function createTouch(doc, state, { isFlying, onPause, onChange }) {
  const win = doc.defaultView;
  const root = doc.createElement('div');
  root.className = 'touch';
  const labels = Object.fromEntries(ACTIONS);
  const make = (cls, text, parent = root, name = text) => {
    const b = doc.createElement('button');
    b.type = 'button'; b.className = cls; b.textContent = text; b.tabIndex = -1;
    b.setAttribute('aria-label', name);
    parent.append(b);
    return b;
  };
  const part = (cls, parent = root) => { const e = doc.createElement('div'); e.className = cls; parent.append(e); return e; };

  // Under everything else: the ground the stick rises from.
  const ground = part('touch-ground');
  const stick = part('touch-stick'), knob = part('touch-knob', stick);
  const slider = part('touch-throttle'), level = part('touch-level', slider), speed = part('touch-speed', slider);

  /* A button for an action: held like a key, or pressed once. */
  const bind = (b, action) => {
    b.addEventListener('pointerdown', e => {
      e.preventDefault();
      if (!isFlying()) return;
      state.anyPress = true;
      b.classList.add('down');
      if (HELD.has(action)) state.held.add(action);
      else state.pressed.add(action === 'ordnance' ? 'missile' : action);
    });
    const up = () => {
      b.classList.remove('down');
      state.held.delete(action);
      if (action === 'rollLeft' || action === 'rollRight') state.rollHeld = 0;
    };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(type, up);
    return b;
  };
  const main = Object.fromEntries(MAIN.map(a => [a, bind(make(`touch-button at-${a}`, TOUCH_NAMES[a], root, labels[a]), a)]));
  const lamp = bind(make('touch-lamp', 'Light the Lantern'), 'lantern');
  const more = make('touch-corner at-more', '···', root, 'More controls');
  const tray = part('touch-tray');
  for (const a of TRAY) bind(make('touch-small', TOUCH_NAMES[a].replace('··· ', ''), tray, labels[a]), a);
  const openTray = on => { tray.classList.toggle('on', on); more.classList.toggle('down', on); };
  more.addEventListener('pointerdown', e => { e.preventDefault(); openTray(!tray.classList.contains('on')); });
  const pause = make('touch-corner at-pause', '❚❚', root, 'Pause');
  pause.addEventListener('pointerdown', e => { e.preventDefault(); if (isFlying()) onPause('touch'); });

  let thumb = null, base = [0, 0];
  const centre = () => { thumb = null; stick.classList.remove('on'); knob.style.transform = ''; };
  ground.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (thumb !== null || !isFlying() || e.clientX > win.innerWidth * 0.5) return;
    thumb = e.pointerId; base = [e.clientX, e.clientY];
    try {
      ground.setPointerCapture(e.pointerId);
    } catch {
      if (e.isTrusted) { centre(); return; }
    }
    state.anyPress = true;
    stick.style.left = `${base[0]}px`; stick.style.top = `${base[1]}px`;
    stick.classList.add('on');
  });
  ground.addEventListener('pointermove', e => {
    if (e.pointerId !== thumb || !isFlying()) return;
    const dx = e.clientX - base[0], dy = e.clientY - base[1], over = Math.max(1, Math.hypot(dx, dy) / REACH);
    setCursor(state, ...stickCursor(dx, dy));
    knob.style.transform = `translate(${dx / over}px, ${dy / over}px)`;
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) ground.addEventListener(type, e => {
    if (e.pointerId !== thumb) return;
    centre();
    setCursor(state, 0, 0);
  });

  let throttlePointer = null, sliderBox = null;
  const setThrottle = e => {
    const r = sliderBox || (sliderBox = slider.getBoundingClientRect());
    const span = r.height - 16;
    if (!(span > 0)) return;
    state.throttleSet = Math.max(0, Math.min(1, (r.bottom - 8 - e.clientY) / span));
  };
  slider.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (!isFlying() || throttlePointer !== null) return;
    throttlePointer = e.pointerId;
    sliderBox = slider.getBoundingClientRect();
    try {
      slider.setPointerCapture(e.pointerId);
    } catch {
      if (e.isTrusted) { throttlePointer = null; sliderBox = null; return; }
    }
    setThrottle(e);
  });
  slider.addEventListener('pointermove', e => { if (isFlying() && throttlePointer === e.pointerId) setThrottle(e); });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    slider.addEventListener(type, e => {
      if (throttlePointer !== e.pointerId) return;
      throttlePointer = null;
      sliderBox = null;
    });
  }
  win.addEventListener('resize', () => { sliderBox = null; });
  doc.body.append(root);

  const use = on => {
    if (state.usingTouch === on) return;
    state.usingTouch = on;
    doc.body.classList.toggle('touch-on', on);
    onChange(on);
  };
  win.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') use(true); }, true);
  win.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') use(false); }, true);

  const upright = win.matchMedia('(orientation: portrait)');
  let shown = null;
  return {
    /* The whole screen, on its side, where the browser allows it. Asked for
       from a tap on a button that starts a flight. */
    fill() {
      if (!state.usingTouch || doc.fullscreenElement) return;
      doc.documentElement.requestFullscreen?.({ navigationUI: 'hide' })
        ?.then(() => win.screen.orientation?.lock?.('landscape'))?.catch?.(() => {});
    },
    /* The HUD has no room upright, so nobody flies that way. */
    get upright() { return state.usingTouch && upright.matches; },
    update(world, flying) {
      if (!state.usingTouch) return;
      if (!flying) {
        if (shown) { centre(); openTray(false); for (const b of root.querySelectorAll('.down')) b.classList.remove('down'); }
        shown = null;
        return;
      }
      root.classList.toggle('racing', !!world.race);
      const p = world.player, ship = p.ship, bank = p.banks[p.bank];
      const now = [
        Math.round(Math.hypot(...ship.vel)), Math.round(Math.max(0, Math.min(1, world.speedLock ? ship.cruise / ship.stats.fa.forwardSpeed : ship.throttle)) * 100),
        world.speedLock, Math.round(100 * ship.boost / Math.max(1, ship.stats.boost.capacity)), bank?.count ?? 0, p.flares.count,
        world.lock.locked && world.lock.valid, p.lantern.charge >= LANTERN.full && !(p.lantern.left > 0), ship.boostLocked,
      ];
      if (shown && now.every((v, i) => v === shown[i])) return;
      shown = now;
      const [v, throttle, matching, fuel, ordnance, flares, locked, lit, spent] = now;
      speed.textContent = String(v);
      level.style.height = `${throttle}%`;
      slider.classList.toggle('matching', matching);
      main.boost.style.setProperty('--fuel', `${fuel}%`);
      main.boost.classList.toggle('empty', spent);
      main.ordnance.dataset.count = ordnance; main.flares.dataset.count = flares;
      main.ordnance.classList.toggle('empty', !ordnance); main.flares.classList.toggle('empty', !flares);
      main.ordnance.classList.toggle('locked', locked);
      lamp.classList.toggle('on', lit);
    },
  };
}
