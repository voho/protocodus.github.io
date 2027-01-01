/* Input.

   Six commands the rider can be given, and the game never asks about keys:

     turn        -1 … 1, and it ramps rather than switching, so a tap is a
                 nudge and a hold is a full-lock carve
     tuck        powered tuck; accelerate up to the current flow speed cap
     brake       heel-side speed check; pivot across travel and sideslip
     jump        held to charge, released to pop
     trickGrab   Q — reach down and hold the board
     trickFlip   E — rotate

   The ramp on `turn` is the only clever part, and it is worth it: a digital
   key held against an analogue steering model feels like a switch unless
   something in between gives it a rise time. */

const BINDINGS = {
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  tuck: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  jump: ['Space'],
  grab: ['KeyQ'],
  flip: ['KeyE'],
};

/* How fast `turn` reaches the key that is held, and how fast it comes back.

   These are the rise time of the steering, and the rise time is most of what
   "sensitive" means to a player. At 9 the axis went from nothing to full lock
   in about a fifth of a second, which on a model where the board's edge angle
   *is* the input meant a tap put the board most of the way over — and since
   the grip a given edge angle asks for goes as the square of the speed, a tap
   at speed was an instant demand for grip that did not exist. Rolling a board
   onto its edge is a deliberate movement of the whole body and it takes about
   twice this long in life. Slower in than out, because letting an edge go is
   the one thing a rider does quickly. */
const RAMP = 7.5;
const RELEASE = 12;

/* The latched tap is measured in physics steps, not in rendered frames.

   `jumpPulse` is 0 when there is none, 1 while the sampled press is being
   shown, and 2 while the sampled release is. It only advances once a physics
   step has actually looked at it, which `stepped()` reports — and that is the
   whole of the fix for an ollie that silently never happened.

   The rider reads `state` from inside the fixed 120 Hz loop, and a display
   faster than 120 Hz runs frames that step the physics zero times. A pulse
   retired on frame boundaries therefore had a chance of living and dying
   entirely inside one of those frames, having been seen by nothing. Measured
   against the real loop with ten tapped ollies: one lost at 144 Hz, three at
   165 Hz, and at 240 Hz the tap never worked at all. */
const PULSE_NONE = 0;
const PULSE_PRESS = 1;
const PULSE_RELEASE = 2;

/* Where a stick starts being a steering input. Real thumbsticks rest off
   centre — a worn one sits at 0.15 all day — so the zone is generous, and
   what leaves it is rescaled to start from zero rather than stepping
   straight to the zone's edge. */
const GP_DEADZONE = 0.18;
// Prompts need firmer evidence than the physics dead zone. A resting stick
// near that boundary must not steal the keyboard's hints; nor should an
// already held stick do so on every poll. These govern presentation only.
const GP_HINT_START = 0.28;
const GP_HINT_DELTA = 0.18;
const GP_HINT_BUTTONS = [0, 2, 3, 8, 9, 12, 13, 14, 15];
const MENU_OWNED = (1 << 0) | (1 << 12) | (1 << 13);
const MENU_NAV_START = 0.55;
const MENU_NAV_RELEASE = 0.25;
const MENU_REPEAT_DELAY = 0.4;
const MENU_REPEAT_INTERVAL = 0.13;
const MENU_CODES = new Set(['Enter', 'NumpadEnter', 'Escape', 'KeyM', 'KeyN', 'KeyR', 'KeyT', 'KeyB']);

function analogHint(record, key, value) {
  const previous = record[key];
  const magnitude = Math.abs(value);
  const before = Math.abs(previous);
  const active = magnitude >= GP_HINT_START;
  const fresh = active && (before < GP_HINT_START || value * previous < 0
    || magnitude - before >= GP_HINT_DELTA);
  // Keep an anchor through small changes, so a slow deliberate squeeze is
  // recognized eventually. A released active control keeps its anchor at
  // least at START until it genuinely reaches neutral (or crosses through
  // it). That hysteresis also covers a large release into threshold jitter.
  if (fresh || magnitude <= GP_DEADZONE) record[key] = value;
  else if (!active && value * previous < 0) record[key] = 0;
  else if (before - magnitude >= GP_HINT_DELTA) {
    record[key] = Math.sign(value) * Math.max(GP_HINT_START, magnitude);
  }
  return fresh;
}

/* And where a trigger starts being a press. Triggers are analogue — the
   Gamepad API reports each as a 0..1 `value` beside its boolean `pressed`,
   whose threshold is the browser's choice — and the rider already treats
   the brake as pressure: `rider.brake` is a 0..1 approach towards whatever
   it is asked for. So the trigger's own travel is passed through as
   `brakeAmount` / `tuckAmount`, rescaled from this small rest zone, and a
   half-squeezed left trigger is a speed check rather than a full stop. */
const GP_TRIGGER_REST = 0.06;
const triggerAmount = (button) => {
  if (!button) return 0;
  const raw = typeof button.value === 'number' ? button.value : (button.pressed ? 1 : 0);
  const v = Math.max(raw, button.pressed ? 0.35 : 0);
  return v <= GP_TRIGGER_REST ? 0 : Math.min(1, (v - GP_TRIGGER_REST) / (1 - GP_TRIGGER_REST));
};

export function createInput(target, hooks = {}) {
  const down = new Set();
  const hapticEffects = new Map();
  let buzzUntil = 0;
  // A native Space click arrives after keyup, when its command modifier may
  // already have been released. Remember only activation-key provenance;
  // this never owns a riding command or cancels a browser key default.
  const shortcutActivations = new Map();
  let shortcutClickTarget = null;
  let shortcutClickTimer = 0;
  function clearShortcutClick() {
    if (shortcutClickTimer) window.clearTimeout(shortcutClickTimer);
    shortcutClickTimer = 0;
    shortcutClickTarget = null;
  }
  function clearShortcutActivations() {
    shortcutActivations.clear();
    clearShortcutClick();
  }
  function trackActivation(e) {
    if (e.code !== 'Space' && e.code !== 'Enter' && e.code !== 'NumpadEnter') return;
    clearShortcutClick();
    if (e.type === 'keydown') {
      // A repeat after releasing Ctrl/Alt/Meta still belongs to the original
      // shortcut. Only a fresh press can give the key back to the game.
      if (!e.repeat) {
        if (e.altKey || e.ctrlKey || e.metaKey) shortcutActivations.set(e.code, e.target);
        else shortcutActivations.delete(e.code);
      }
      shortcutClickTarget = shortcutActivations.get(e.code) || null;
    } else {
      shortcutClickTarget = shortcutActivations.get(e.code) || null;
      shortcutActivations.delete(e.code);
      // Native activation follows the keyup dispatch in this task. A task
      // boundary also clears shortcuts that produced no click at all.
      if (shortcutClickTarget) shortcutClickTimer = window.setTimeout(clearShortcutClick, 0);
    }
  }
  function isShortcutClick(e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return true;
    // Controller .click() and accessibility activations have no rejected
    // native key gesture. Do not consume them while a shortcut key is held.
    if (e.detail !== 0 || !e.isTrusted || e.target !== shortcutClickTarget) return false;
    clearShortcutClick();
    return true;
  }
  let jumpStepSeen = false;
  const touchButtons = [];
  const touchListeners = [];
  let jumpTapPending = false;
  let jumpPulse = PULSE_NONE;
  // Gamepad edge state — see the pad block in `update`.
  let gamepadSuppressed = false;
  let gpJumpHeld = false;
  let gpMenuHeld = false;
  let gpBackHeld = false;
  let activePad = -1;
  let cancelledPadJump = false;
  let pendingDisconnect = false;
  let recoveringPad = false;
  let physicalNav = 0;
  let menuNav = 0;
  let navArmed = true;
  let navRepeat = 0;
  let nonPadDevice = 'keyboard';
  const padHints = [];
  const returnedPads = [];
  const state = {
    turn: 0, turnIntent: 0, tuck: false, brake: false, jump: false,
    // How hard, 0..1, while `tuck`/`brake` are true: 1 from a key or a
    // button, the trigger's travel from a pad. See `triggerAmount`.
    tuckAmount: 0, brakeAmount: 0,
    trickGrab: false, trickFlip: false,
    anyPressed: false, touch: false, device: 'keyboard',
  };

  // Device is just the last deliberate way the player acted. `touch` still
  // means the virtual controls are available, and every input source keeps
  // contributing to the same commands regardless of which hints are shown.
  function setDevice(device) {
    if (device !== 'keyboard' && device !== 'touch' && device !== 'gamepad') return;
    if (device !== 'gamepad') nonPadDevice = device;
    if (state.device === device) return;
    state.device = device;
    hooks.device?.(device);
  }

  // Touch overrides live alongside the keys rather than replacing them, so
  // a laptop with a touchscreen can use either without a mode switch
  const touch = { left: false, right: false, tuck: false, brake: false, jump: false, grab: false, flip: false };

  const held = (name) => BINDINGS[name].some((c) => down.has(c)) || touch[name];
  const jumpHeld = () => held('jump') || gpJumpHeld;
  // A charge belongs to the combined command, not to the device that began it.
  function jumpChanged(wasHeld, cancelled = false) {
    const isHeld = jumpHeld();
    if (isHeld && !wasHeld) jumpStepSeen = false;
    if (wasHeld && !isHeld) {
      if (cancelled) hooks.cancelJump?.();
      else if (!jumpStepSeen) jumpTapPending = true;
    }
  }

  const CODES = new Set(Object.values(BINDINGS).flat());

  function onKey(e, isDown) {
    // Browser/OS chords never acquire game controls or consume their default
    // action. Shift is still available while riding. A key we already own
    // must release even if a command modifier was pressed in the meantime.
    if (isDown && (e.altKey || e.ctrlKey || e.metaKey
      || (e.repeat && shortcutActivations.has(e.code)))) return;
    if (!isDown && !down.has(e.code)) return;
    const bound = CODES.has(e.code);
    const jumpKey = BINDINGS.jump.includes(e.code);
    const wasJumpHeld = jumpKey && jumpHeld();
    // Space and the arrows scroll the page otherwise, which on a game that
    // fills the viewport is a bug rather than a preference. Repeats included:
    // the key is still down, so the page would still scroll.
    if (bound) e.preventDefault();

    // Auto-repeat is the browser saying the key is still held, which we
    // already know. Forwarding it turned "hold M" into a mute toggle running
    // at the repeat rate, and "hold Escape" into pause flapping whose final
    // state depended on exactly when you let go.
    if (isDown && e.repeat) return;

    const actionable = bound || MENU_CODES.has(e.code) || e.key?.length === 1;
    if (isDown && actionable && (!bound || !down.has(e.code))) setDevice('keyboard');

    if (bound) {
      if (isDown) {
        if (!down.has(e.code)) {
          state.anyPressed = true;
        }
        down.add(e.code);
      } else {
        down.delete(e.code);
      }
    }
    if (jumpKey) jumpChanged(wasJumpHeld);
    if (isDown && hooks.key) hooks.key(e);
  }

  const keydown = (e) => onKey(e, true);
  const keyup = (e) => onKey(e, false);
  const blur = () => clear();
  const rotate = () => calm();

  target.addEventListener('keydown', trackActivation, true);
  target.addEventListener('keyup', trackActivation, true);
  target.addEventListener('pointerdown', clearShortcutActivations, true);
  target.addEventListener('keydown', keydown);
  target.addEventListener('keyup', keyup);
  window.addEventListener('blur', blur);
  window.addEventListener('orientationchange', rotate);
  // A controller may already be connected when a resumed page creates input.
  let hasGamepads = (navigator.getGamepads?.() || []).some(Boolean);
  const connected = () => { hasGamepads = true; };
  function reconcilePads(gamepads) {
    for (let i = 0; i < padHints.length; i++) {
      const previous = padHints[i];
      if (!previous || (gamepads[i] && gamepads[i].id === previous.id)) continue;
      if (previous.jump) cancelledPadJump = true;
      returnedPads[i] = { id: previous.id };
      padHints[i] = null;
      if (activePad === i) {
        activePad = -1;
        if (state.device === 'gamepad') {
          pendingDisconnect = true;
          recoveringPad = true;
        }
      }
    }
    hasGamepads = gamepads.some(Boolean);
    if (!hasGamepads) {
      padHints.length = 0;
      // Last-used controller prompts are no help after its final pad leaves.
      // Return to the previous available input vocabulary, preserving touch
      // capability and the combined command's normal disconnect handling.
      if (state.device === 'gamepad') setDevice(nonPadDevice);
    }
  }
  // Defer action callbacks to the end of update, after ownership is settled.
  // A pause callback may clear pending taps; nothing may resurrect one later
  // in that same poll. Reconciliation also runs in update for missed events.
  const disconnected = () => reconcilePads(navigator.getGamepads?.() || []);
  window.addEventListener('gamepadconnected', connected);
  window.addEventListener('gamepaddisconnected', disconnected);

  function update(dt, menu = false) {
    /* The pad, folded in beside the keys rather than over them.

       Reading it is necessarily a poll — the Gamepad API has no stick
       events — and the fold used to be a straight override: any non-zero
       stick beat the keyboard, so a controller with ordinary rest drift
       plugged in anywhere on the machine permanently killed A and D with
       nothing on screen to say why. Axes now pass a real dead zone and are
       rescaled from its edge, several pads OR together instead of the last
       in the array silencing the rest, and steering takes whichever of pad
       and keys is asking harder. */
    let gpTurn = 0, gpTuck = false, gpBrake = false, gpJump = false, gpGrab = false, gpFlip = false;
    let gpMenu = false, gpBack = false;
    let acceptPressed = false, cancelPressed = false;
    let menuConsumedJump = false;
    let navAxis = 0, navUp = false, navDown = false;
    let verticalActive = false, cancelHeld = false, rawJumpHeld = false;
    let gpTuckAmount = 0, gpBrakeAmount = 0;
    let padActivity = false;
    if (hasGamepads) {
      const gamepads = navigator.getGamepads ? navigator.getGamepads() : [];
      reconcilePads(gamepads);
      padHints.length = gamepads.length;
      for (let i = 0; i < gamepads.length; i++) {
        const gp = gamepads[i];
        if (!gp) { padHints[i] = null; continue; }
        let hints = padHints[i];
        if (!hints || hints.id !== gp.id) {
          // A known returning pad can reconnect with buttons already held,
          // even after the player switched to keyboard. A genuinely new pad
          // may first appear because of its A press (browser privacy), so
          // keep that initial discovery usable without an extra release.
          const returning = returnedPads[i]?.id === gp.id && !!returnedPads[i];
          hints = padHints[i] = {
            id: gp.id, buttons: 0, turn: 0, tuck: 0, brake: 0, vertical: 0,
            owned: 0, jump: false, suppressed: recoveringPad || returning,
          };
          returnedPads[i] = null;
        }
        const raw = gp.axes[0] || 0;   // left stick X
        const mag = Math.abs(raw);
        const vertical = gp.axes[1] || 0;
        const rawJump = !!gp.buttons[0]?.pressed;
        rawJumpHeld ||= rawJump;
        const rawCancel = !!gp.buttons[1]?.pressed;
        const rawUp = !!gp.buttons[12]?.pressed;
        const rawDown = !!gp.buttons[13]?.pressed;
        let buttons = rawCancel ? 1 << 1 : 0;
        for (const index of GP_HINT_BUTTONS) if (gp.buttons[index]?.pressed) buttons |= 1 << index;
        const pressed = buttons & ~hints.buttons;
        hints.buttons = buttons;
        hints.owned &= buttons;
        if (menu) hints.owned |= buttons & MENU_OWNED;
        if (hints.jump && (hints.owned & 1)) menuConsumedJump = true;

        const tuckAmount = triggerAmount(gp.buttons[7]);
        const brakeAmount = triggerAmount(gp.buttons[6]);
        const controlsNeutral = buttons === 0 && mag <= GP_DEADZONE
          && Math.abs(vertical) <= GP_DEADZONE && tuckAmount === 0 && brakeAmount === 0;
        if (hints.suppressed && controlsNeutral) hints.suppressed = false;
        let activity = !!(pressed & (menu ? -1 : ~(1 << 1)));
        if (analogHint(hints, 'turn', mag > GP_DEADZONE ? raw : 0)) activity = true;
        if (analogHint(hints, 'tuck', tuckAmount)) activity = true;
        if (analogHint(hints, 'brake', brakeAmount)) activity = true;
        const verticalHint = analogHint(hints, 'vertical', vertical);
        if (menu && verticalHint) activity = true;
        if (hints.suppressed) { hints.jump = false; continue; }
        if (!gamepadSuppressed && activity) {
          activePad = i;
          if (!pendingDisconnect) recoveringPad = false;
          padActivity = true;
        }
        if (menu) {
          acceptPressed ||= !!(pressed & 1);
          cancelPressed ||= !!(pressed & (1 << 1));
        }
        verticalActive ||= Math.abs(vertical) > GP_DEADZONE;
        cancelHeld ||= rawCancel;
        if (Math.abs(vertical) > Math.abs(navAxis)) navAxis = vertical;
        navUp ||= rawUp;
        navDown ||= rawDown;
        if (mag > GP_DEADZONE) {
          const linear = Math.min(1, (mag - GP_DEADZONE) / (1 - GP_DEADZONE));
          const scaled = Math.sign(raw) * linear * (0.7 + 0.3 * linear * linear);
          if (Math.abs(scaled) > Math.abs(gpTurn)) gpTurn = scaled;
        }
        // The d-pad is a pair, not two overrides: right used to silently win
        // over a held left, and either over a stick deflected the other way.
        const dpad = (gp.buttons[15]?.pressed ? 1 : 0) - (gp.buttons[14]?.pressed ? 1 : 0);
        if (Math.abs(dpad) > Math.abs(gpTurn)) gpTurn = dpad;
        // RT · d-up, and LT · d-down: the triggers by how far they travel,
        // the d-pad (a button) as a full press.
        gpTuckAmount = Math.max(gpTuckAmount, tuckAmount,
          rawUp && !(hints.owned & (1 << 12)) ? 1 : 0);
        gpBrakeAmount = Math.max(gpBrakeAmount, brakeAmount,
          rawDown && !(hints.owned & (1 << 13)) ? 1 : 0);
        hints.jump = rawJump && !(hints.owned & 1);
        gpJump = gpJump || hints.jump;   // A, unless the menu owns this press
        gpGrab = gpGrab || !!gp.buttons[2]?.pressed;   // X
        gpFlip = gpFlip || !!gp.buttons[3]?.pressed;   // Y
        gpMenu = gpMenu || !!gp.buttons[9]?.pressed;   // Start / Menu
        gpBack = gpBack || !!gp.buttons[8]?.pressed;   // Back / View / Select
      }
      gpTuck = gpTuckAmount > 0;
      gpBrake = gpBrakeAmount > 0;

      /* `clear()` cannot reach inside a controller the way it empties the
         key set — the poll would simply re-assert every held button on the
         next frame, exactly the failure `clear` exists to prevent. So a
         cleared pad is ignored until every one of its controls has passed
         through neutral once. */
      if (gamepadSuppressed) {
        padActivity = false;
        acceptPressed = cancelPressed = false;
        if (gpTurn === 0 && !gpTuck && !gpBrake && !gpJump && !gpGrab && !gpFlip
          && !gpMenu && !gpBack && !verticalActive && !cancelHeld && !navUp && !navDown
          && !rawJumpHeld) {
          gamepadSuppressed = false;
        } else {
          gpTurn = 0;
          gpTuck = gpBrake = gpJump = gpGrab = gpFlip = gpMenu = gpBack = false;
          gpTuckAmount = gpBrakeAmount = 0;
        }
        navAxis = 0;
        navUp = navDown = false;
      }

      /* A pad tap has no key events to latch, so its edges are found here at
         poll time. A press may have straddled only frames that ran zero
         physics steps — the same lost-ollie failure the keyboard latch
         fixes — so a release whose press *no step consumed* replays it
         through the same pulse machine. Consumption is the test, not frame
         counting: `stepped()` reports the actual read, so a press the rider
         already charged from is never replayed as extra charge on top. */
    }
    // Before A/Start/Back reaches its hook, so the first visible riding or
    // pause frame already uses the controller's vocabulary.
    if (padActivity) setDevice('gamepad');
    const wasJumpHeld = jumpHeld();
    if (gpJump && !gpJumpHeld) state.anyPressed = true;
    gpJumpHeld = gpJump;
    jumpChanged(wasJumpHeld, cancelledPadJump || menuConsumedJump || !hasGamepads);
    cancelledPadJump = false;

    const keyTurn = (held('right') ? 1 : 0) - (held('left') ? 1 : 0);
    const want = Math.abs(gpTurn) > Math.abs(keyTurn) ? gpTurn : keyTurn;
    // Air rotation has its own inertia. Keep the player's actual release
    // available without waiting for the ground steering ramp to settle.
    state.turnIntent = want;
    // Changing edges should release the old edge as promptly as letting go.
    const rate = want === 0 || want * state.turn < 0 ? RELEASE : RAMP;
    state.turn += (want - state.turn) * (1 - Math.exp(-rate * dt));
    if (Math.abs(state.turn) < 0.004) state.turn = 0;

    state.tuck = held('tuck') || gpTuck;
    state.brake = held('brake') || gpBrake;
    state.tuckAmount = held('tuck') ? 1 : gpTuckAmount;
    state.brakeAmount = held('brake') ? 1 : gpBrakeAmount;
    /* A complete tap can happen between two animation frames. Latch that
       edge into one sampled press and one sampled release so the 120 Hz rider
       always gets an ollie, however the browser scheduled the key events —
       and hold each half until a step has been run on it. See `jumpPulse`. */
    if (jumpPulse !== PULSE_NONE) {
      state.jump = jumpPulse === PULSE_PRESS;
    } else if (jumpTapPending) {
      state.jump = true;
      jumpTapPending = false;
      jumpPulse = PULSE_PRESS;
    } else {
      state.jump = held('jump') || gpJump;
    }
    state.trickGrab = held('grab') || gpGrab;
    state.trickFlip = held('flip') || gpFlip;
    const menuPressed = gpMenu && !gpMenuHeld;
    gpMenuHeld = gpMenu;
    const backPressed = gpBack && !gpBackHeld;
    gpBackHeld = gpBack;

    // Navigation owns only the vertical stick and D-pad. The held direction
    // must pass neutral before a pause can turn a riding input into a menu
    // repeat, and repeat timing follows seconds rather than display frames.
    const direction = navUp || navDown ? Number(navDown) - Number(navUp)
      : Math.abs(navAxis) >= MENU_NAV_START ? Math.sign(navAxis)
      : Math.abs(navAxis) <= MENU_NAV_RELEASE || navAxis * physicalNav <= 0 ? 0 : physicalNav;
    let navigation = null;
    if (!menu || direction === 0) {
      navArmed = direction === 0;
      menuNav = 0;
      navRepeat = 0;
    } else if (navArmed && state.device === 'gamepad') {
      if (direction !== menuNav) {
        menuNav = direction;
        navRepeat = MENU_REPEAT_DELAY;
        navigation = direction > 0 ? 'next' : 'previous';
      } else {
        navRepeat -= dt;
        if (navRepeat <= 1e-8) {
          navRepeat += MENU_REPEAT_INTERVAL;
          navigation = direction > 0 ? 'next' : 'previous';
        }
      }
    }
    physicalNav = direction;

    // A callback can pause, resume, restart or clear input. All edge/state
    // writes are complete before dispatch, and exactly one action wins.
    if (pendingDisconnect) {
      pendingDisconnect = false;
      state.anyPressed = false;
      hooks.disconnect?.();
      return;
    }
    if (menuPressed) {
      // One menu edge wins over a simultaneous A press. Otherwise pausing
      // here would be immediately undone by the main loop's resume edge.
      state.anyPressed = false;
      hooks.key?.({ code: 'Escape' });
      return;
    }
    /* Back / View is the pad's R: restart from the last gate. An edge, like
       Start, so holding it restarts once; and it is not "any key" — a
       restart must never also count as the press that resumes a pause. */
    if (backPressed) {
      state.anyPressed = false;
      hooks.key?.({ code: 'KeyR' });
      return;
    }
    if (menu && (cancelPressed || acceptPressed || navigation)) {
      state.anyPressed = false;
      hooks.menu?.(cancelPressed ? 'back' : acceptPressed ? 'activate' : navigation);
    }
  }

  /* Called once per physics step, by whoever owns the fixed-step loop. It is
     the only thing that lets a latched tap move on, so a frame that runs no
     steps at all cannot consume one. */
  function stepped() {
    if (jumpHeld() && state.jump) jumpStepSeen = true;
    // Retire each pulse half on this clock, including several physics ticks
    // in one render frame. A tap gets the same charge at 30 Hz and 240 Hz.
    if (jumpPulse === PULSE_PRESS) {
      jumpPulse = PULSE_RELEASE;
      state.jump = false;
    } else if (jumpPulse === PULSE_RELEASE) {
      jumpPulse = PULSE_NONE;
      state.jump = held('jump') || gpJumpHeld;
    }
  }

  /* Capturing each thumb keeps a held control down even if the finger drifts
     off its button. Only a real release counts as a jump: the browser taking
     over a gesture or removing the pad must never manufacture a quick tap. */
  function bindTouch(root) {
    state.touch = true;
    root.querySelectorAll('[data-key]').forEach((el) => {
      const name = el.dataset.key;
      if (!BINDINGS[name] || touchButtons.some((button) => button.el === el)) return;
      const pointers = new Set();
      const button = { el, name, pointers, keyboardHeld: false, timer: 0 };
      touchButtons.push(button);
      const listen = (type, listener) => {
        el.addEventListener(type, listener);
        touchListeners.push(() => el.removeEventListener(type, listener));
      };
      const sync = (e, cancelled = false) => {
        e.preventDefault();
        const wasJumpHeld = name === 'jump' && jumpHeld();
        const v = touchButtons.some((b) => b.name === name && (b.pointers.size || b.keyboardHeld));
        if (v && !touch[name]) state.anyPressed = true;
        touch[name] = v;
        if (name === 'jump') jumpChanged(wasJumpHeld, cancelled);
        el.classList.toggle('on', !!(pointers.size || button.keyboardHeld));
      };
      button.sync = sync;
      listen('pointerdown', (e) => {
        if (e.button != null && e.button !== 0) return;
        setDevice('touch');
        pointers.add(e.pointerId);
        try {
          el.setPointerCapture?.(e.pointerId);
        } catch {
          if (e.isTrusted) { pointers.delete(e.pointerId); return; }
        }
        sync(e);
      });
      listen('pointermove', (e) => {
        const current = touchButtons.find((b) => b.pointers.has(e.pointerId));
        if (!current || !['left', 'right'].includes(current.name)) return;
        const hit = el.ownerDocument?.elementFromPoint(e.clientX, e.clientY);
        const next = touchButtons.find((b) => ['left', 'right'].includes(b.name)
          && (b.el === hit || b.el.contains?.(hit)));
        if (!next || next === current) return;
        setDevice('touch');
        // The original button retains capture; the held action follows the
        // thumb between arrows, so changing edges needs no second tap.
        current.pointers.delete(e.pointerId);
        next.pointers.add(e.pointerId);
        current.sync(e);
        next.sync(e);
      });
      const releasePointer = (e, cancelled = false) => {
        // An implicit lostpointercapture after pointerup, or a late release
        // after pause cleared the pad, does not belong to a new gesture.
        const current = touchButtons.find((b) => b.pointers.has(e.pointerId));
        if (!current) return;
        current.pointers.delete(e.pointerId);
        current.sync(e, cancelled);
      };
      listen('pointerup', (e) => {
        releasePointer(e);
        if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId);
      });
      listen('pointercancel', (e) => releasePointer(e, true));
      listen('lostpointercapture', (e) => releasePointer(e, true));

      // Switch control, voice control and keyboard activation dispatch a
      // click without a pointer sequence. Give those activations a short,
      // fixed pulse so every native button remains a working game control.
      listen('click', (e) => {
        if (e.detail !== 0 || isShortcutClick(e)) return;
        setDevice('touch');
        button.keyboardHeld = true;
        sync(e);
        if (button.timer) window.clearTimeout(button.timer);
        button.timer = window.setTimeout(() => {
          button.timer = 0;
          button.keyboardHeld = false;
          sync(e);
        }, 160);
      });
    });
  }

  function dispose() {
    clear();
    for (const remove of touchListeners) remove();
    touchListeners.length = touchButtons.length = 0;
    target.removeEventListener('keydown', trackActivation, true);
    target.removeEventListener('keyup', trackActivation, true);
    target.removeEventListener('pointerdown', clearShortcutActivations, true);
    target.removeEventListener('keydown', keydown);
    target.removeEventListener('keyup', keyup);
    window.removeEventListener('blur', blur);
    window.removeEventListener('orientationchange', rotate);
    window.removeEventListener('gamepadconnected', connected);
    window.removeEventListener('gamepaddisconnected', disconnected);
  }

  /* Everything the game inferred, dropped — but not what the hands are
     actually doing.

     This is what a pause wants, and the distinction is the whole point of
     having two of these. A pause does not take the player's hands off the
     keyboard: they are still holding W, the window still has focus, and the
     keyup will still be delivered whenever they let go, so `down` remains a
     true statement about the keyboard for the entire pause. Emptying it
     anyway left the game unable to ever learn that W was down — a key that is
     already held is never announced again, and auto-repeat is deliberately
     dropped a few lines above — so resuming gave the player a dead key until
     they released and pressed it a second time. */
  function calm() {
    stopHaptics();
    // Unlike a physical key, a captured pointer can outlive the button: the
    // pause curtain hides it and receives the next touch. Retire those
    // gestures (and accessibility pulses) before the pad can reappear.
    clearTouch();
    state.turn = 0;
    state.turnIntent = 0;
    state.jump = false;
    state.anyPressed = false;
    // Held buttons belong to the paused gesture, not a fresh tap to replay
    // when physics resumes. The next new press resets these flags normally.
    jumpStepSeen = jumpHeld();
    jumpTapPending = false;
    jumpPulse = PULSE_NONE;
  }

  /* And the hard version, for when the key states genuinely can no longer be
     trusted: losing focus is exactly the case where the keyup goes to somebody
     else and never arrives here. */
  function clear() {
    clearShortcutActivations();
    // Clear every physical source before issuing one cancellation, including
    // a release that arrived between physics steps.
    clearTouch(false);
    down.clear();
    // The pad cannot be emptied, only distrusted — see the poll in `update`.
    gamepadSuppressed = true;
    gpJumpHeld = false;
    gpMenuHeld = false;
    gpBackHeld = false;
    calm();
    hooks.cancelJump?.();
  }

  function clearTouch(notify = true) {
    const wasJumpHeld = jumpHeld();
    for (const k of Object.keys(touch)) touch[k] = false;
    if (notify) jumpChanged(wasJumpHeld, true);
    const captured = touchButtons.flatMap((button) => [...button.pointers]);
    for (const button of touchButtons) {
      const { el, pointers } = button;
      el.classList.remove('on');
      pointers.clear();
      button.keyboardHeld = false;
      if (button.timer) window.clearTimeout(button.timer);
      button.timer = 0;
    }
    // A steering thumb may now be held by the opposite arrow while its
    // original element still owns capture.
    for (const { el } of touchButtons) {
      for (const id of captured) if (el.hasPointerCapture?.(id)) el.releasePointerCapture(id);
    }
  }

  /* Gamepad dual-rumble haptic feedback.
     Safely triggers vibration actuators on connected gamepads. */
  function liveEffect(effect, time) {
    while (effect?.done) effect = effect.previous;
    // A shorter replacement can finish before the old request's deadline.
    // Its expiry must not resurrect an effect it already preempted.
    if (!effect || effect.until <= time) return null;
    // Hosts returning no completion promise still shed old history as the
    // authored deadlines pass; chatter cannot retain a whole run of effects.
    for (let prior = effect; prior.previous;) {
      let previous = prior.previous;
      while (previous?.done) previous = previous.previous;
      prior.previous = previous && previous.until > time ? previous : null;
      if (!prior.previous) break;
      prior = prior.previous;
    }
    return effect;
  }

  function finishHapticStop(actuator, stop) {
    stop.pending = false;
    for (let effect = stop.effect; effect; effect = effect.previous) {
      if (effect.stop === stop) effect.done = true;
    }
    if (hapticEffects.get(actuator)?.stop === stop) hapticEffects.delete(actuator);
  }

  function fallbackHapticStop(actuator, stop) {
    // A reset can reject after the player resumes. Only the still-owned
    // interrupted gesture may be replaced with a zero-strength effect.
    const current = liveEffect(hapticEffects.get(actuator), performance.now());
    if (stop.pending || current?.stop !== stop) return;
    stop.pending = true;
    try {
      const result = actuator.playEffect('dual-rumble', {
        startDelay: 0, duration: 0, weakMagnitude: 0, strongMagnitude: 0,
      });
      if (typeof result?.then === 'function') {
        result.then(() => finishHapticStop(actuator, stop), () => { stop.pending = false; });
      } else finishHapticStop(actuator, stop);
    } catch { stop.pending = false; }
  }

  function stopHaptics() {
    const time = performance.now();
    for (const [actuator, issued] of hapticEffects) {
      const effect = liveEffect(issued, time);
      if (!effect) { hapticEffects.delete(actuator); continue; }
      hapticEffects.set(actuator, effect);
      if (effect.stop) {
        if (effect.stop.failed) fallbackHapticStop(actuator, effect.stop);
        continue;
      }
      const stop = { effect, pending: true, failed: false };
      for (let prior = effect; prior; prior = prior.previous) {
        if (!prior.done && prior.until > time) prior.stop = stop;
      }
      const failed = () => {
        stop.pending = false; stop.failed = true;
        fallbackHapticStop(actuator, stop);
      };
      try {
        if (typeof actuator.reset !== 'function') { failed(); continue; }
        const result = actuator.reset();
        if (typeof result?.then === 'function') result.then(() => finishHapticStop(actuator, stop), failed);
        else finishHapticStop(actuator, stop);
      } catch { failed(); }
    }
    if (buzzUntil > time) {
      try { if (navigator.vibrate?.(0)) buzzUntil = 0; } catch { /* optional or blocked */ }
    } else buzzUntil = 0;
  }

  function rumble(weakMagnitude = 0.3, strongMagnitude = 0.3, durationMs = 150) {
    if (!hasGamepads || !navigator.getGamepads) {
      buzz(Math.max(weakMagnitude, strongMagnitude), durationMs);
      return;
    }
    try {
      const gamepads = navigator.getGamepads();
      for (let i = 0; i < gamepads.length; i++) {
        const gp = gamepads[i];
        if (!gp) continue;
        if (gp.vibrationActuator && typeof gp.vibrationActuator.playEffect === 'function') {
          const actuator = gp.vibrationActuator, time = performance.now();
          // Browsers may replace the actuator wrapper on reconnect while
          // its methods still address the same pad slot. An old reset's
          // rejected promise must not fall back against the replacement.
          for (const [owned, effect] of hapticEffects) {
            if (owned !== actuator && effect.slot === i) hapticEffects.delete(owned);
          }
          const duration = Math.max(10, Math.min(1000, durationMs));
          const result = actuator.playEffect('dual-rumble', {
            startDelay: 0,
            duration,
            weakMagnitude: Math.max(0, Math.min(1, weakMagnitude)),
            strongMagnitude: Math.max(0, Math.min(1, strongMagnitude)),
          });
          const effect = { slot: i, until: time + duration, done: false,
            previous: liveEffect(hapticEffects.get(actuator), time), stop: null };
          hapticEffects.set(actuator, effect);
          if (typeof result?.then === 'function') result.then(() => {
            effect.done = true;
            effect.previous = null; // A completed/preempted effect replaced its predecessors.
            if (hapticEffects.get(actuator) === effect) hapticEffects.delete(actuator);
          }, () => {
            effect.done = true;
            if (hapticEffects.get(actuator) !== effect) return;
            const previous = liveEffect(effect.previous, performance.now());
            if (!previous) hapticEffects.delete(actuator);
            else {
              hapticEffects.set(actuator, previous);
              if (previous.stop?.failed) fallbackHapticStop(actuator, previous.stop);
            }
          });
        }
      }
    } catch { /* platform or security restriction */ }
  }

  /* …and the phone in the hand, when there is no pad to shake.

     `navigator.vibrate` has no magnitude, only duration, so strength is
     spent as length: a light tick for a pulse, most of the requested time
     for a hard landing, nothing at all for the faintest requests — a buzz
     for every chatter pulse on a phone is a phone complaining. Only once
     the touch pad is bound (a laptop's mouse should never make anything
     buzz) and only after the page has had a user gesture, because Chrome
     refuses the call before one and says so in the console. Everything is
     guarded: most desktop and all iOS browsers simply have no `vibrate`. */
  function buzz(magnitude, durationMs) {
    if (!state.touch || magnitude < 0.3) return;
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    if (!nav || typeof nav.vibrate !== 'function') return;
    if (nav.userActivation && !nav.userActivation.hasBeenActive) return;
    const ms = Math.round(Math.min(durationMs, 20 + 180 * Math.min(1, magnitude)));
    try {
      if (nav.vibrate(ms)) buzzUntil = performance.now() + ms;
    } catch { /* blocked by policy or an embedding frame */ }
  }

  return { state, update, stepped, bindTouch, dispose, clear, calm, rumble, setDevice, isShortcutClick };
}
