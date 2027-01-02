/* Keyboard, touch and gamepad, as one slider: how far each way, and the toes. */
export function createInput(act) {
  const keys = new Set(), touch = new Set();
  const input = { steer: 0, toes: 0, device: 'keyboard' };
  const NAMES = {
    ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
    ArrowDown: 'toes', KeyS: 'toes',
  };
  const TAPS = { Space: 'go', Enter: 'go', KeyR: 'restart', KeyC: 'camera', KeyM: 'mute', Escape: 'pause', KeyP: 'pause', Digit1: 'easy', Digit2: 'medium', Digit3: 'hard' };
  // The page shows the help for whatever was last used, and the touch buttons once a finger has been.
  const use = (device) => {
    if (device === 'touch') document.body.classList.add('touch');
    if (input.device !== device) { input.device = device; document.body.dataset.inputDevice = device; }
  };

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
      if (!e.repeat) { keys.add(NAMES[e.code]); act(NAMES[e.code]); }
    }
  });
  window.addEventListener('keyup', (e) => keys.delete(NAMES[e.code]));
  window.addEventListener('blur', () => { keys.clear(); touch.clear(); });

  for (const pad of document.querySelectorAll('[data-hold]')) {
    const name = pad.dataset.hold;
    pad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      pad.setPointerCapture(e.pointerId);
      use('touch');
      touch.add(pad);
      pad.classList.add('on');
      act(name);
    });
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      pad.addEventListener(end, () => { touch.delete(pad); pad.classList.remove('on'); });
    }
    pad.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') use('touch'); });

  // A page framed without the gamepad permission throws here instead of finding none.
  let padless = false;
  const gamepads = () => {
    if (padless) return [];
    try { return [...(navigator.getGamepads?.() || [])]; } catch { padless = true; return []; }
  };
  const standard = () => gamepads().find((g) => g?.connected && g.mapping === 'standard');

  const was = {};
  const press = (pad, i, name) => {
    const down = !!pad.buttons[i]?.pressed;
    if (down && !was[i]) { use('gamepad'); act(name); }
    was[i] = down;
  };
  /* The gamepad's buttons, asked on every screen: they start a run, pause it and resume it as well. */
  input.poll = () => {
    const pad = standard();
    if (!pad) return;
    press(pad, 0, 'go'); press(pad, 9, 'pause'); press(pad, 3, 'camera'); press(pad, 8, 'restart');
    press(pad, 14, 'left'); press(pad, 15, 'right'); press(pad, 4, 'left'); press(pad, 5, 'right');
  };

  /* What the ice does to the sled, in the hands: heavy for the big motor (0..1), fine for the small one. */
  let shaken = 0;
  input.rumble = (heavy, fine) => {
    const now = performance.now(), motor = standard()?.vibrationActuator;
    if (!motor?.playEffect || input.device !== 'gamepad' || (now - shaken < 90 && heavy < 0.6) || heavy + fine < 0.02) return;
    shaken = now;
    motor.playEffect('dual-rumble', { duration: heavy > 0.6 ? 220 : 120, strongMagnitude: Math.min(1, heavy), weakMagnitude: Math.min(1, fine) }).catch(() => {});
  };

  input.read = (dt) => {
    // Each thumb has its own Toes button, so it is buttons that are held, not names.
    const held = (name) => keys.has(name) || [...touch].some((button) => button.dataset.hold === name);
    let steer = held('right') - held('left');
    let toes = held('toes') ? 1 : 0;
    // A thumb or a finger is on or off; a shoulder is not.
    let rate = steer ? 7.5 : 11;
    const pad = standard();
    if (pad) {
      const x = Math.abs(pad.axes[0]) > 0.12 ? pad.axes[0] : 0;
      if (x || pad.buttons[14]?.pressed || pad.buttons[15]?.pressed) {
        use('gamepad');
        steer = x ? Math.sign(x) * ((Math.abs(x) - 0.12) / 0.88) ** 1.3 : pad.buttons[15].pressed - pad.buttons[14].pressed;
        rate = 20;
      }
      toes = Math.max(toes, pad.buttons[6]?.value || 0);
    }
    input.steer += Math.max(-rate * dt, Math.min(rate * dt, steer - input.steer));
    input.toes += (toes - input.toes) * Math.min(1, dt * 12);
    return input;
  };
  input.calm = () => { keys.clear(); for (const pad of touch) pad.classList.remove('on'); touch.clear(); input.steer = 0; input.toes = 0; };
  return input;
}
