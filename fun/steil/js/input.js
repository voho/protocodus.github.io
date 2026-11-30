/* Input, adapted from Alpen's.

   Five commands the bike can be given, and the game never asks about keys.
   `state` is handed to `bike.step` as it is, so its names and signs are the
   bike's:

     steer   -1 … 1, +1 is full LEFT, like every signed quantity in the game.
             It ramps rather than switching, so a tap is a nudge.
     pedal   0 … 1
     brake   0 … 1, both brakes; a trigger's travel is passed through
     hop     held to preload, released to bunny-hop
     shift   -1 … 1, +1 is weight forward (Q back, E forward)

   Keys, pads and the touch pad all feed the same commands at once; `device`
   only records which of them was last used on purpose, for the hints. */

import { INPUT } from './config.js';

const BINDINGS = {
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  pedal: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  hop: ['Space'],
  back: ['KeyQ'],
  forward: ['KeyE'],
};

/* The latched tap is measured in physics steps, not in rendered frames.

   `hopPulse` is 0 when there is none, 1 while the sampled press is being
   shown and 2 while the sampled release is. It only advances once a physics
   step has looked at it, which `stepped()` reports. The bike reads `state`
   inside the fixed 240 Hz loop, and a frame can run zero steps (a fast panel,
   or a paced frame): a pulse retired on frame boundaries could live and die
   inside such a frame, seen by nothing, and the hop silently never happened. */
const PULSE_NONE = 0;
const PULSE_PRESS = 1;
const PULSE_RELEASE = 2;

// Standard-mapping buttons whose fresh press switches the hints to the pad:
// A, Back, Start and the d-pad.
const GP_HINT_BUTTONS = [0, 8, 9, 12, 13, 14, 15];
// Buttons that mean something else in a menu (select, move). A press that
// began there must not leak into riding when the menu closes under it.
const MENU_OWNED = (1 << 0) | (1 << 12) | (1 << 13);
const MENU_CODES = new Set(['Enter', 'NumpadEnter', 'Escape', 'KeyM', 'KeyR']);

function analogHint(record, key, value) {
  const previous = record[key];
  const magnitude = Math.abs(value);
  const before = Math.abs(previous);
  const active = magnitude >= INPUT.hintStart;
  const fresh = active && (before < INPUT.hintStart || value * previous < 0
    || magnitude - before >= INPUT.hintDelta);
  // Keep an anchor through small changes, so a slow deliberate squeeze is
  // recognised eventually. A released control keeps its anchor at least at
  // the start threshold until it reaches neutral or crosses through it, which
  // also covers a large release into threshold jitter.
  if (fresh || magnitude <= INPUT.deadzone) record[key] = value;
  else if (!active && value * previous < 0) record[key] = 0;
  else if (before - magnitude >= INPUT.hintDelta) {
    record[key] = Math.sign(value) * Math.max(INPUT.hintStart, magnitude);
  }
  return fresh;
}

/* Triggers are analogue: the Gamepad API reports each as a 0..1 `value`
   beside a boolean `pressed` whose threshold is the browser's choice. The
   travel is passed through, rescaled from a small rest zone, so half a
   squeeze of the left trigger is half the brakes. */
const triggerAmount = (button) => {
  if (!button) return 0;
  const raw = typeof button.value === 'number' ? button.value : (button.pressed ? 1 : 0);
  const v = Math.max(raw, button.pressed ? INPUT.triggerPressed : 0);
  return v <= INPUT.triggerRest ? 0 : Math.min(1, (v - INPUT.triggerRest) / (1 - INPUT.triggerRest));
};

// A stick axis past its dead zone, rescaled to start from zero at the edge.
const stickAmount = (raw) => {
  const mag = Math.abs(raw);
  if (mag <= INPUT.deadzone) return 0;
  const linear = Math.min(1, (mag - INPUT.deadzone) / (1 - INPUT.deadzone));
  return Math.sign(raw) * linear * (0.7 + 0.3 * linear * linear);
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
  let hopStepSeen = false;
  const touchButtons = [];
  const touchListeners = [];
  let hopTapPending = false;
  let hopPulse = PULSE_NONE;
  // Gamepad edge state — see the pad block in `update`.
  let gamepadSuppressed = false;
  let gpHopHeld = false;
  let gpMenuHeld = false;
  let gpBackHeld = false;
  let activePad = -1;
  let cancelledPadHop = false;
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
    steer: 0, pedal: 0, brake: 0, hop: false, shift: 0,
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
  // a laptop with a touchscreen can use either without a mode switch.
  const touch = {
    left: false, right: false, pedal: false, brake: false, hop: false, back: false, forward: false,
  };

  const held = (name) => BINDINGS[name].some((c) => down.has(c)) || touch[name];
  const hopHeld = () => held('hop') || gpHopHeld;
  // A preload belongs to the combined command, not to the device that began it.
  function hopChanged(wasHeld, cancelled = false) {
    const isHeld = hopHeld();
    if (isHeld && !wasHeld) hopStepSeen = false;
    if (wasHeld && !isHeld) {
      if (cancelled) hooks.cancelHop?.();
      else if (!hopStepSeen) hopTapPending = true;
    }
  }

  const CODES = new Set(Object.values(BINDINGS).flat());

  function onKey(e, isDown) {
    // Browser/OS chords never acquire game controls or consume their default
    // action. A key we already own must release even if a command modifier
    // was pressed in the meantime.
    if (isDown && (e.altKey || e.ctrlKey || e.metaKey
      || (e.repeat && shortcutActivations.has(e.code)))) return;
    if (!isDown && !down.has(e.code)) return;
    const bound = CODES.has(e.code);
    const hopKey = BINDINGS.hop.includes(e.code);
    const wasHopHeld = hopKey && hopHeld();
    // Space and the arrows scroll the page otherwise, repeats included: the
    // key is still down, so the page would still scroll.
    if (bound) e.preventDefault();

    // Auto-repeat is the browser saying the key is still held, which we
    // already know. Forwarding it turned "hold M" into a mute toggle running
    // at the repeat rate, and "hold Escape" into pause flapping.
    if (isDown && e.repeat) return;

    const actionable = bound || MENU_CODES.has(e.code) || e.key?.length === 1;
    if (isDown && actionable && (!bound || !down.has(e.code))) setDevice('keyboard');

    if (bound) {
      if (isDown) {
        if (!down.has(e.code)) state.anyPressed = true;
        down.add(e.code);
      } else {
        down.delete(e.code);
      }
    }
    if (hopKey) hopChanged(wasHopHeld);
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
      if (previous.hop) cancelledPadHop = true;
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
      // Controller prompts are no help after the last pad leaves. Return to
      // the previous vocabulary, which keeps touch if touch was in use.
      if (state.device === 'gamepad') setDevice(nonPadDevice);
    }
  }
  // Reconciliation also runs in `update`, for hosts that miss the event.
  const disconnected = () => reconcilePads(navigator.getGamepads?.() || []);
  window.addEventListener('gamepadconnected', connected);
  window.addEventListener('gamepaddisconnected', disconnected);

  function update(dt, menu = false) {
    /* The pad, folded in beside the keys rather than over them. Reading it is
       a poll (the Gamepad API has no stick events). Axes pass a real dead
       zone, several pads OR together, and each command takes whichever of pad
       and keys is asking harder: a drifting stick on a pad left plugged in
       must not kill A and D with nothing on screen to say why. */
    let gpSteer = 0, gpShift = 0, gpHop = false;
    let gpMenu = false, gpBack = false;
    let acceptPressed = false, cancelPressed = false;
    let menuConsumedHop = false;
    let navAxis = 0, navUp = false, navDown = false;
    let verticalActive = false, cancelHeld = false, rawHopHeld = false;
    let gpPedal = 0, gpBrake = 0;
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
          // A known returning pad can reconnect with buttons already held. A
          // new pad may first appear because of its A press (browser
          // privacy), so that first discovery stays usable without a release.
          const returning = returnedPads[i]?.id === gp.id && !!returnedPads[i];
          hints = padHints[i] = {
            id: gp.id, buttons: 0, steer: 0, pedal: 0, brake: 0, vertical: 0, shift: 0,
            owned: 0, hop: false, suppressed: recoveringPad || returning,
          };
          returnedPads[i] = null;
        }
        const rawSteer = gp.axes[0] || 0;   // left stick X, positive right
        const vertical = gp.axes[1] || 0;   // left stick Y, menus only
        const rawShift = gp.axes[3] || 0;   // right stick Y, positive down
        const rawHop = !!gp.buttons[0]?.pressed;
        rawHopHeld ||= rawHop;
        const rawCancel = !!gp.buttons[1]?.pressed;
        const rawUp = !!gp.buttons[12]?.pressed;
        const rawDown = !!gp.buttons[13]?.pressed;
        let buttons = rawCancel ? 1 << 1 : 0;
        for (const index of GP_HINT_BUTTONS) if (gp.buttons[index]?.pressed) buttons |= 1 << index;
        const pressed = buttons & ~hints.buttons;
        hints.buttons = buttons;
        hints.owned &= buttons;
        if (menu) hints.owned |= buttons & MENU_OWNED;
        if (hints.hop && (hints.owned & 1)) menuConsumedHop = true;

        const steer = stickAmount(rawSteer);
        const shift = stickAmount(rawShift);
        const pedalAmount = triggerAmount(gp.buttons[7]);
        const brakeAmount = triggerAmount(gp.buttons[6]);
        const controlsNeutral = buttons === 0 && steer === 0 && shift === 0
          && Math.abs(vertical) <= INPUT.deadzone && pedalAmount === 0 && brakeAmount === 0;
        if (hints.suppressed && controlsNeutral) hints.suppressed = false;
        let activity = !!(pressed & (menu ? -1 : ~(1 << 1)));
        if (analogHint(hints, 'steer', steer === 0 ? 0 : rawSteer)) activity = true;
        if (analogHint(hints, 'shift', shift === 0 ? 0 : rawShift)) activity = true;
        if (analogHint(hints, 'pedal', pedalAmount)) activity = true;
        if (analogHint(hints, 'brake', brakeAmount)) activity = true;
        const verticalHint = analogHint(hints, 'vertical', vertical);
        if (menu && verticalHint) activity = true;
        if (hints.suppressed) { hints.hop = false; continue; }
        if (!gamepadSuppressed && activity) {
          activePad = i;
          if (!pendingDisconnect) recoveringPad = false;
          padActivity = true;
        }
        if (menu) {
          acceptPressed ||= !!(pressed & 1);
          cancelPressed ||= !!(pressed & (1 << 1));
        }
        verticalActive ||= Math.abs(vertical) > INPUT.deadzone;
        cancelHeld ||= rawCancel;
        if (Math.abs(vertical) > Math.abs(navAxis)) navAxis = vertical;
        navUp ||= rawUp;
        navDown ||= rawDown;
        // The Gamepad API's X axis is positive right and its Y axes positive
        // down; the bike's steer is positive left and its shift positive
        // forward (stick up), so both are negated here and nowhere else.
        if (Math.abs(steer) > Math.abs(gpSteer)) gpSteer = -steer;
        if (Math.abs(shift) > Math.abs(gpShift)) gpShift = -shift;
        // The d-pad is a pair, not two overrides: left and right together
        // cancel, and a full press beats a half-deflected stick.
        const dpad = (gp.buttons[14]?.pressed ? 1 : 0) - (gp.buttons[15]?.pressed ? 1 : 0);
        if (Math.abs(dpad) > Math.abs(gpSteer)) gpSteer = dpad;
        // RT and d-up pedal, LT and d-down brake: the triggers by how far
        // they travel, the d-pad (a button) as a full press.
        gpPedal = Math.max(gpPedal, pedalAmount, rawUp && !(hints.owned & (1 << 12)) ? 1 : 0);
        gpBrake = Math.max(gpBrake, brakeAmount, rawDown && !(hints.owned & (1 << 13)) ? 1 : 0);
        hints.hop = rawHop && !(hints.owned & 1);
        gpHop = gpHop || hints.hop;                    // A, unless the menu owns this press
        gpMenu = gpMenu || !!gp.buttons[9]?.pressed;   // Start / Menu
        gpBack = gpBack || !!gp.buttons[8]?.pressed;   // Back / View / Select
      }

      /* `clear()` cannot reach inside a controller the way it empties the key
         set: the poll would re-assert every held button on the next frame,
         exactly the failure `clear` exists to prevent. So a cleared pad is
         ignored until every one of its controls has passed through neutral. */
      if (gamepadSuppressed) {
        padActivity = false;
        acceptPressed = cancelPressed = false;
        if (gpSteer === 0 && gpShift === 0 && gpPedal === 0 && gpBrake === 0 && !gpHop
          && !gpMenu && !gpBack && !verticalActive && !cancelHeld && !navUp && !navDown
          && !rawHopHeld) {
          gamepadSuppressed = false;
        } else {
          gpSteer = gpShift = gpPedal = gpBrake = 0;
          gpHop = gpMenu = gpBack = false;
        }
        navAxis = 0;
        navUp = navDown = false;
      }
    }
    // Before A/Start/Back reaches its hook, so the first visible riding or
    // pause frame already uses the controller's vocabulary.
    if (padActivity) setDevice('gamepad');
    /* A pad tap has no key events to latch, so its edges are found here at
       poll time. A press may have straddled only frames that ran zero physics
       steps, so a release whose press no step consumed replays it through the
       same pulse machine as the keyboard's. */
    const wasHopHeld = hopHeld();
    if (gpHop && !gpHopHeld) state.anyPressed = true;
    gpHopHeld = gpHop;
    hopChanged(wasHopHeld, cancelledPadHop || menuConsumedHop || !hasGamepads);
    cancelledPadHop = false;

    const keySteer = (held('left') ? 1 : 0) - (held('right') ? 1 : 0);
    const want = Math.abs(gpSteer) > Math.abs(keySteer) ? gpSteer : keySteer;
    const rate = want === 0 || want * state.steer < 0 ? INPUT.steerRelease : INPUT.steerRamp;
    state.steer += (want - state.steer) * (1 - Math.exp(-rate * dt));
    if (Math.abs(state.steer) < 0.004) state.steer = 0;

    const keyShift = (held('forward') ? 1 : 0) - (held('back') ? 1 : 0);
    state.shift = Math.abs(gpShift) > Math.abs(keyShift) ? gpShift : keyShift;
    state.pedal = held('pedal') ? 1 : gpPedal;
    state.brake = held('brake') ? 1 : gpBrake;
    /* A complete tap can happen between two animation frames. Latch that edge
       into one sampled press and one sampled release, and hold each half
       until a step has been run on it. See `hopPulse`. */
    if (hopPulse !== PULSE_NONE) {
      state.hop = hopPulse === PULSE_PRESS;
    } else if (hopTapPending) {
      state.hop = true;
      hopTapPending = false;
      hopPulse = PULSE_PRESS;
    } else {
      state.hop = held('hop') || gpHop;
    }
    const menuPressed = gpMenu && !gpMenuHeld;
    gpMenuHeld = gpMenu;
    const backPressed = gpBack && !gpBackHeld;
    gpBackHeld = gpBack;

    // Navigation owns only the vertical stick and d-pad. A held direction
    // must pass neutral before a pause can turn a riding input into a menu
    // repeat, and repeat timing follows seconds rather than display frames.
    const direction = navUp || navDown ? Number(navDown) - Number(navUp)
      : Math.abs(navAxis) >= INPUT.menuNavStart ? Math.sign(navAxis)
      : Math.abs(navAxis) <= INPUT.menuNavRelease || navAxis * physicalNav <= 0 ? 0 : physicalNav;
    let navigation = null;
    if (!menu || direction === 0) {
      navArmed = direction === 0;
      menuNav = 0;
      navRepeat = 0;
    } else if (navArmed && state.device === 'gamepad') {
      if (direction !== menuNav) {
        menuNav = direction;
        navRepeat = INPUT.menuRepeatDelay;
        navigation = direction > 0 ? 'next' : 'previous';
      } else {
        navRepeat -= dt;
        if (navRepeat <= 1e-8) {
          navRepeat += INPUT.menuRepeatInterval;
          navigation = direction > 0 ? 'next' : 'previous';
        }
      }
    }
    physicalNav = direction;

    // A callback can pause, resume, restart or clear input. All edge and
    // state writes are complete before dispatch, and exactly one action wins.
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
    // Back / View is the pad's R. An edge, like Start, so holding it acts
    // once; and never "any key", or a respawn would also resume a pause.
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
    if (hopHeld() && state.hop) hopStepSeen = true;
    if (hopPulse === PULSE_PRESS) {
      hopPulse = PULSE_RELEASE;
      state.hop = false;
    } else if (hopPulse === PULSE_RELEASE) {
      hopPulse = PULSE_NONE;
      state.hop = held('hop') || gpHopHeld;
    }
  }

  /* Capturing each thumb keeps a held control down even if the finger drifts
     off its button. Only a real release counts as a hop: the browser taking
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
        const wasHopHeld = name === 'hop' && hopHeld();
        const v = touchButtons.some((b) => b.name === name && (b.pointers.size || b.keyboardHeld));
        if (v && !touch[name]) state.anyPressed = true;
        touch[name] = v;
        if (name === 'hop') hopChanged(wasHopHeld, cancelled);
        el.classList.toggle('on', !!(pointers.size || button.keyboardHeld));
      };
      button.sync = sync;
      listen('pointerdown', (e) => {
        if (e.button != null && e.button !== 0) return;
        setDevice('touch');
        pointers.add(e.pointerId);
        el.setPointerCapture?.(e.pointerId);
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
        // thumb between arrows, so changing direction needs no second tap.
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
      // click without a pointer sequence. Give those a short fixed pulse so
      // every native button remains a working game control.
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
        }, INPUT.clickPulseMs);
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
     actually doing. This is what a pause wants. A pause does not take the
     player's hands off the keyboard: they are still holding W, and the keyup
     will still be delivered when they let go, so `down` stays true for the
     whole pause. Emptying it left a dead key on resume, because a key that
     is already held is never announced again. */
  function calm() {
    stopHaptics();
    // Unlike a physical key, a captured pointer can outlive the button: the
    // pause curtain hides it and receives the next touch. Retire those
    // gestures (and accessibility pulses) before the pad can reappear.
    clearTouch();
    state.steer = 0;
    state.hop = false;
    state.anyPressed = false;
    // Held buttons belong to the paused gesture, not a fresh tap to replay
    // when physics resumes. The next new press resets these flags normally.
    hopStepSeen = hopHeld();
    hopTapPending = false;
    hopPulse = PULSE_NONE;
  }

  /* And the hard version, for when the key states can no longer be trusted:
     losing focus is exactly the case where the keyup goes to somebody else
     and never arrives here. */
  function clear() {
    clearShortcutActivations();
    // Clear every physical source before issuing one cancellation, including
    // a release that arrived between physics steps.
    clearTouch(false);
    down.clear();
    // The pad cannot be emptied, only distrusted — see the poll in `update`.
    gamepadSuppressed = true;
    gpHopHeld = false;
    gpMenuHeld = false;
    gpBackHeld = false;
    calm();
    hooks.cancelHop?.();
  }

  function clearTouch(notify = true) {
    const wasHopHeld = hopHeld();
    for (const k of Object.keys(touch)) touch[k] = false;
    if (notify) hopChanged(wasHopHeld, true);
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

  /* Gamepad dual-rumble. Each actuator keeps a chain of the effects still
     owed to it, so a pause can stop exactly what is playing and a stop that
     resolves late cannot silence an effect issued after it. */
  function liveEffect(effect, time) {
    while (effect?.done) effect = effect.previous;
    // A shorter replacement can finish before the old request's deadline.
    // Its expiry must not resurrect an effect it already preempted.
    if (!effect || effect.until <= time) return null;
    // Hosts returning no completion promise still shed old history as the
    // authored deadlines pass.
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
          // Browsers may replace the actuator wrapper on reconnect while its
          // methods still address the same pad slot. An old reset's rejected
          // promise must not fall back against the replacement.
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
            effect.previous = null; // A completed effect replaced its predecessors.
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
     `navigator.vibrate` has no magnitude, only duration, so strength is spent
     as length, and the faintest requests are dropped: a buzz for every small
     bump is a phone complaining. Only once the touch pad is bound (a laptop's
     mouse should never make anything buzz) and only after a user gesture,
     because Chrome refuses the call before one and says so in the console. */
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
