/* Meteora — paint for your own fighter, earned.

   The Watch's hulls are white with orange markings, baked into one colour
   map each. A livery is that map gone over (repaint.js): white becomes the
   body colour, orange the accent. Colours are sRGB, 0 to 1. */

export const LIVERIES = {
  watch: { name: 'Belt Watch', body: [0.93, 0.92, 0.9], accent: [0.9, 0.42, 0.13] },
  night: { name: 'Night shift', body: [0.27, 0.29, 0.32], accent: [1, 0.55, 0.12], earned: 'first' },
  ice: { name: 'Varlaam ice', body: [0.6, 0.8, 0.88], accent: [0.05, 0.3, 0.55], earned: 'ace' },
  crimson: { name: 'Red shift', body: [0.66, 0.1, 0.09], accent: [0.95, 0.9, 0.78], earned: 'streak' },
  olive: { name: 'Old Earth', body: [0.42, 0.46, 0.3], accent: [0.95, 0.78, 0.2], earned: 'tenth' },
  storm: { name: 'Stormbringer', body: [0.35, 0.3, 0.6], accent: [0.5, 0.92, 1], earned: 'storm' },
  turncoat: { name: 'Turncoat', body: [0.15, 0.15, 0.17], accent: [0.92, 0.08, 0.05], earned: 'ninth' },
  tour: { name: 'Grand tour', body: [0.12, 0.42, 0.3], accent: [0.96, 0.94, 0.86], earned: 'racer' },
  gold: { name: 'Gold wing', body: [0.9, 0.66, 0.24], accent: [0.14, 0.12, 0.11], earned: 'gold' },
};
export const hasEarned = (progress, key) => !!LIVERIES[key] && (!LIVERIES[key].earned || !!progress.commendations[LIVERIES[key].earned]);
