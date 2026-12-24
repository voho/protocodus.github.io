// Standard-mapping controllers: read in flight, and turned into the menu's own
// key presses elsewhere so every screen keeps a single navigation path.
const DEAD_ZONE = .18;
const FLIGHT = { fire: [0, 7], secondary: [2, 5], dash: [1, 6], bomb: [3], overdrive: [4] };
const MENU = [[0, 'Enter'], [1, 'Escape'], [12, 'ArrowUp'], [13, 'ArrowDown'], [14, 'ArrowLeft'], [15, 'ArrowRight']];
const PAUSE = 9, FIRST_REPEAT = 380, NEXT_REPEAT = 130, IN_HAND = 6000;

export function createGamepadInput({ isPlaying, onPause, pressKey }) {
  const pad = { x: 0, y: 0, fire: false, secondary: false, dash: false, bomb: false, overdrive: false };
  const repeats = new Map();
  // Buttons and a stick held across a screen change stay inactive until released.
  let held = new Set(), wasPlaying = false, blocked = new Set(), stickBlocked = false, timer = 0, touchedAt = -Infinity;
  const connected = () => [...(navigator.getGamepads?.() || [])].find(item => item?.connected && item.mapping === 'standard');
  function clear() { for (const key in pad) pad[key] = key === 'x' || key === 'y' ? 0 : false; }
  function poll() {
    const source = connected();
    if (!source) { clear(); return; }
    const down = new Set();
    source.buttons.forEach((button, index) => { if (button.pressed || button.value > .4) down.add(index); });
    const playing = isPlaying();
    if (playing !== wasPlaying) { wasPlaying = playing; blocked = new Set(down); stickBlocked = true; repeats.clear(); }
    for (const index of [...blocked]) if (!down.has(index)) blocked.delete(index);
    const x = source.axes[0] || 0, y = source.axes[1] || 0, length = Math.hypot(x, y);
    const strength = length > DEAD_ZONE ? Math.min(1, (length - DEAD_ZONE) / (.95 - DEAD_ZONE)) / length : 0;
    if (!strength) stickBlocked = false;
    if (down.size || strength) touchedAt = performance.now();
    const pressed = down.has(PAUSE) && !held.has(PAUSE);
    held = down;
    if (pressed) { clear(); onPause(); return; }
    if (playing) {
      const on = index => down.has(index) && !blocked.has(index);
      pad.x = x * strength + Number(on(15)) - Number(on(14)); pad.y = y * strength + Number(on(13)) - Number(on(12));
      for (const [action, buttons] of Object.entries(FLIGHT)) pad[action] = buttons.some(on);
      return;
    }
    clear();
    const now = performance.now(), stick = { 12: y * strength < -.6, 13: y * strength > .6, 14: x * strength < -.6, 15: x * strength > .6 };
    for (const [index, code] of MENU) {
      const active = (down.has(index) && !blocked.has(index)) || (stick[index] && !stickBlocked), due = repeats.get(index);
      if (!active) { repeats.delete(index); continue; }
      if (due === undefined) { pressKey(code); repeats.set(index, now + FIRST_REPEAT); }
      else if (index >= 12 && now >= due) { pressKey(code); repeats.set(index, now + NEXT_REPEAT); }
    }
  }
  // Menus idle at a few frames per second, so they poll on their own clock.
  const watch = () => {
    clearInterval(timer);
    if (connected()) timer = setInterval(() => { if (!document.hidden && !isPlaying()) poll(); }, 40);
    else poll();
  };
  addEventListener('gamepadconnected', watch); addEventListener('gamepaddisconnected', () => { if (isPlaying() && !connected()) onPause(); watch(); });

  /** Shakes the controller, unless it lies unused beside a keyboard. */
  function rumble(strength, ms) {
    if (performance.now() - touchedAt > IN_HAND) return;
    connected()?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: strength * .6 })?.catch(() => {});
  }

  return { state: pad, poll, rumble };
}
