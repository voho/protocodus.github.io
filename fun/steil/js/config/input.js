/* Input: how keys, sticks and triggers become the five control values the
   bike reads. Read by input.js only. */
export const INPUT = {
  /* Rise and fall rates (1/s) of `steer` toward a held key. A digital key
     against an analogue steering model is a switch unless something gives it
     a rise time; the bike's own lean controller then adds its dynamics on
     top, so this is quicker than a handlebar really moves (full lock in about
     a quarter of a second). Letting go, or reversing, is faster than turning
     in: straightening up is the one thing a rider does at once. */
  steerRamp: 9,
  steerRelease: 14,
  /* Thumbsticks rest off centre (a worn one sits at 0.15 all day), so the
     zone is generous and what leaves it is rescaled to start from zero. */
  deadzone: 0.18,
  /* A trigger's rest zone, and the floor a browser's boolean `pressed` is
     given when the pad reports no analogue travel at all. */
  triggerRest: 0.06,
  triggerPressed: 0.35,
  /* Control hints follow the last device used on purpose. A stick needs this
     much deflection, or this much more than it already had, to count as
     purpose: resting drift must not steal the keyboard's prompts. */
  hintStart: 0.28,
  hintDelta: 0.18,
  /* Menu navigation with the stick: where a push starts, where it ends, and
     the key-repeat timing in seconds. */
  menuNavStart: 0.55,
  menuNavRelease: 0.25,
  menuRepeatDelay: 0.4,
  menuRepeatInterval: 0.13,
  /* How long a click without a pointer (switch control, voice control) holds
     a touch-pad button down, in milliseconds. */
  clickPulseMs: 160,
};
