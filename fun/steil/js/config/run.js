/* Time-trial rules (run.js) and main's crash sequence. */
export const RUN = {
  /* A crash plays out as a simulated fall: slowed for the first crashHold
     seconds so the moment of impact can be read, then at full speed until the
     rider lies still, but never longer than crashMax. */
  crashHold: 0.6,
  crashSlow: 0.35,
  crashMax: 3.5,

  /* The gate: the bottom bracket this far behind the start line puts the
     front tyre against the gate (front axle ~0.63 m ahead of the BB), so the
     clock starts on the first pedal stroke, not on the respawn. */
  gateBack: 1,

  /* Safe points. Respawning on a lip, a landing or a drop's edge would hand
     the player a crash they did not ride, so features and the 20 m run-up
     to them are excluded. */
  safeSpacing: 40,
  safeGrounded: 1,
  safeFeatureLead: 20,

  offCourseMargin: 10,
  offCourseTime: 1.5,
  stuckSpeed: 1,
  stuckTime: 3,
  // Standing in the gate or pushing off is not being stuck.
  stuckAfter: 20,
  /* A bike balancing at a standstill wobbles a few cm/s either way; only a
     real roll backwards counts as riding the wrong way. */
  wrongWaySpeed: 0.5,
  wrongWayWarn: 1.5,
  wrongWayTime: 4,
  /* Riding at 30 m/s moves s by 0.125 m per step. A larger jump means
     locate() switched to another leg of the trail: the bike cut across a
     switchback, which would also skip the line crossings in between. */
  shortcutJump: 4,
};
