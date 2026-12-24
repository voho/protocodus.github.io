/* Liveries for the pilot's ship, opened by the number of medals earned. `plates`
 * tints the ivory armor; `primary` colors the fittings, shield and trail. */
const paint = (id, name, medals, primary, plates = null) =>
  Object.freeze({ id: `player-${id}`, name, medals, primary, plates, rim: '#f2ffff', core: '#ffffff', engine: '#ff9a4b', glow: primary });
export const PAINTS = Object.freeze([
  paint('ivory', 'Fleet ivory', 0, '#a4ffee'),
  paint('ember', 'Ember', 1, '#ff9a5c', '#e9ded2'),
  paint('graphite', 'Night watch', 3, '#7fd0ff', '#5d6a7c'),
  paint('crimson', 'Crimson', 5, '#ffe3a1', '#d4574d'),
  paint('jade', 'Jade', 8, '#f7ffb0', '#4fae8c'),
  paint('gold', 'Ace gold', 11, '#fff0b8', '#e3b14c'),
]);
/** The chosen paint, or the first one when it is unknown or not earned yet. */
export const paintInfo = (id, medals) => PAINTS.find(item => item.id === id && item.medals <= medals) || PAINTS[0];
