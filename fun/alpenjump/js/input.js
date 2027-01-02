/* Keyboard, touch and gamepad, as one body: which way it leans, and the one
   button. The view stays where the jumper looks; only a gamepad's right stick
   turns the head. (After Eiskanal's.) */
export function createInput(act) {
  const keys = new Set();
  const input = { x: 0, y: 0, lookX: 0, lookY: 0, device: 'keyboard' };
  const NAMES = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down' };
  const TAPS = { Space: 'go', Enter: 'go', KeyR: 'restart', KeyC: 'camera', KeyM: 'mute', Escape: 'pause', KeyP: 'pause' };
  // body.touch and data-input-device are what fun/shared/alpine-ui.css goes by.
  const use = (device) => { if (input.device !== device) { input.device = device; document.body.dataset.inputDevice = device; document.body.classList.toggle('touch', device === 'touch'); } };
  if (matchMedia('(hover: none) and (pointer: coarse)').matches) use('touch');

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const onButton = e.target.closest?.('button, a, summary');
    if (TAPS[e.code]) {
      if (onButton && (e.code === 'Space' || e.code === 'Enter')) return;
      e.preventDefault();
      use('keyboard');
      if (!e.repeat) act(TAPS[e.code]);
    } else if (NAMES[e.code]) {
      e.preventDefault();
      use('keyboard');
      keys.add(NAMES[e.code]);
    }
  });
  window.addEventListener('keyup', (e) => keys.delete(NAMES[e.code]));
  window.addEventListener('blur', () => keys.clear());

  // A thumb on the left of the glass is the body; the button is on the right.
  const stage = document.getElementById('stage');
  let thumb = null, look = { x: 0, y: 0 };
  stage.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') { act('go'); return; }
    use('touch');
    if (e.clientX < innerWidth * 0.6 && !thumb) thumb = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
    else act('go');
  });
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') {
      if (thumb && e.pointerId === thumb.id) { thumb.dx = Math.max(-1, Math.min(1, (e.clientX - thumb.x) / 70)); thumb.dy = Math.max(-1, Math.min(1, (thumb.y - e.clientY) / 70)); }
    }
  });
  for (const end of ['pointerup', 'pointercancel']) window.addEventListener(end, (e) => { if (thumb && e.pointerId === thumb.id) thumb = null; });
  for (const pad of document.querySelectorAll('[data-tap]')) {
    pad.addEventListener('pointerdown', (e) => { e.preventDefault(); use('touch'); act(pad.dataset.tap); });
    pad.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // A page framed without the gamepad permission throws here instead of finding none.
  let padless = false;
  const gamepads = () => {
    if (padless) return [];
    try { return [...(navigator.getGamepads?.() || [])]; } catch { padless = true; return []; }
  };
  const was = {};
  const press = (pad, i, name) => {
    const down = !!pad.buttons[i]?.pressed;
    if (down && !was[i]) { use('gamepad'); act(name); }
    was[i] = down;
  };

  input.read = (dt) => {
    let x = keys.has('right') - keys.has('left'), y = keys.has('up') - keys.has('down'), rate = 9;
    if (thumb) { x = thumb.dx; y = thumb.dy; rate = 30; }
    const pad = gamepads().find((g) => g?.connected && g.mapping === 'standard');
    if (pad) {
      const dead = (v) => (Math.abs(v) > 0.14 ? Math.sign(v) * (Math.abs(v) - 0.14) / 0.86 : 0);
      const px = dead(pad.axes[0]), py = -dead(pad.axes[1]);
      if (px || py) { use('gamepad'); x = px; y = py; rate = 30; }
      look = { x: dead(pad.axes[2]), y: dead(pad.axes[3]) };
      press(pad, 0, 'go'); press(pad, 9, 'pause'); press(pad, 3, 'camera'); press(pad, 8, 'restart');
    }
    input.x += Math.max(-rate * dt, Math.min(rate * dt, x - input.x));
    input.y += Math.max(-rate * dt, Math.min(rate * dt, y - input.y));
    const k = Math.min(1, dt * 6);
    input.lookX += (look.x - input.lookX) * k; input.lookY += (look.y - input.lookY) * k;
    return input;
  };
  /* Shake the hands that hold it: a gamepad's motors, or the phone itself. weak and strong are 0 to 1. */
  input.rumble = (weak, strong, ms) => {
    if (input.device === 'gamepad') {
      const pad = gamepads().find((g) => g?.connected && g.mapping === 'standard');
      pad?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, weakMagnitude: Math.min(1, weak), strongMagnitude: Math.min(1, strong) })?.catch(() => {});
    } else if (input.device === 'touch' && strong > 0.3) {
      try { navigator.vibrate?.(ms); } catch { /* not allowed here */ }
    }
  };
  input.calm = () => { keys.clear(); thumb = null; input.x = input.y = 0; look = { x: 0, y: 0 }; input.lookX = input.lookY = 0; };
  return input;
}
