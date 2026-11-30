/* HUD: how long things stay on screen and how often the numbers are
   rewritten. Read by hud.js only. Seconds unless noted. */
export const HUD = {
  // A split against the best stays beside the clock this long after a checkpoint.
  splitHold: 2.5,
  // A banner (respawn, sound on or off), and the name of a section on entering it.
  bannerHold: 2.2,
  sectionHold: 2.5,
  /* The speed and the targets are rewritten twelve times a second: a
     two-digit number that changes every frame is a flicker, not a reading.
     The clock is the exception and runs with the frame. */
  numbersEvery: 1 / 12,
  // The spoken summary for screen readers.
  speakEvery: 1,
  /* The control hints go once the player has shown they can ride: this many
     seconds above this speed (m/s). */
  hintSpeed: 3,
  hintFor: 1.5,
};
