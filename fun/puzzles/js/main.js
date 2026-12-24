/* Puzzle Box — picks Zipper, Patcher, Nester or Slider, strips the other games' words from
   the shared chrome and starts the picked one. Switching reloads the page
   (?game=…): each game wires the same HUD for the life of the page. */
const GAMES = {
  zipper: { label: 'Zipper board. Arrow keys draw the line, Backspace takes it back.' },
  patcher: { label: 'Patcher board. Arrow keys move, Enter starts and places a patch, X lifts one.' },
  nester: { label: 'Nester board. Arrow keys move, Enter moves an animal in or out, X lays a pebble.' },
  slider: { label: 'Slider board. Arrow keys pick a piece, Enter takes hold of it, arrow keys slide it.' },
};
const read = () => { try { return localStorage.getItem('puzzles-game'); } catch { return null; } };
const store = (value) => { try { localStorage.setItem('puzzles-game', value); } catch { /* private mode */ } };

const url = new URL(location.href);
const asked = url.searchParams.get('game');
const saved = read();
const game = Object.hasOwn(GAMES, asked) ? asked : Object.hasOwn(GAMES, saved) ? saved : 'zipper';
// A shared board must open the same game even if its recipient last played the other one.
if (game !== asked) {
  url.searchParams.set('game', game);
  history.replaceState(null, '', url);
}
store(game);

document.documentElement.dataset.game = game;
// The loading screen shows the world of the board that is about to open.
const last = () => { try { return localStorage.getItem(`${game}-last`); } catch { return null; } };
document.body.dataset.world = /^#([a-z]+)-[1-9]$/.exec(location.hash || last() || '#jungle-1')?.[1];
for (const node of document.querySelectorAll('[data-only]')) if (node.dataset.only !== game) node.remove();
for (const dialog of document.querySelectorAll('dialog')) dialog.setAttribute('aria-labelledby', dialog.querySelector('h2').id);
document.getElementById('stage').setAttribute('aria-label', GAMES[game].label);
for (const link of document.querySelectorAll('[data-game-link]')) {
  if (link.dataset.gameLink !== game) continue;
  link.setAttribute('aria-current', 'page');
  // A tap on the game already open must not throw away the board.
  link.addEventListener('click', (event) => event.preventDefault());
}

await import(`../../${game}/js/main.js`);
