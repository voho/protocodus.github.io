export const RUN = {
  /* A crash plays out as a simulated fall: slowed for the first crashHold
     seconds so the moment of impact can be read, then at full speed until the
     rider lies still, but never longer than crashMax. */
  crashHold: 0.6,
  crashSlow: 0.35,
  crashMax: 3.5,
};
