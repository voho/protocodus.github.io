// Pick the 80 adventure boards of Slider and the crowds of its free play, and
// print the lines of js/levels.js:
//   node fun/slider/tools/make-levels.mjs > /tmp/levels.js
// Each board is the one, of a handful that fit, whose way out moves the most
// pieces. Takes some minutes; pass `moon`, `moon:9` or `hard` to make only those.
import { createRng } from '../../shared/rng.js';
import { attempt, cellsOf, route } from '../js/puzzle.js';

// Enough choice, or enough of a wait for a rare board.
const FITS = 5, WAIT_MS = 40000;
const adventure = (rows) => rows.map(([size, bars, moves, twists]) => ({ size, bars, moves, ...twists }));
const SPECS = {
  jungle: adventure([[4, 3, [2, 2]], [4, 4, [3, 3]], [4, 4, [4, 5]], [5, 5, [4, 5]], [5, 6, [6, 7]], [5, 6, [8, 9]], [6, 8, [6, 7]], [6, 9, [8, 10]], [6, 10, [11, 13]], [6, 12, [18, 32]]]),
  ocean: adventure([[4, 3, [3, 4], { holes: 1 }], [5, 5, [4, 5], { holes: 1 }], [5, 5, [6, 8], { holes: 2 }], [5, 6, [8, 10], { holes: 1 }], [6, 7, [7, 9], { holes: 2 }], [6, 8, [10, 12], { holes: 2 }], [6, 8, [12, 14], { holes: 3 }], [6, 9, [14, 17], { holes: 2 }], [6, 10, [17, 22], { holes: 1 }], [6, 11, [22, 36], { holes: 1 }]]),
  arctic: adventure([[5, 4, [3, 4], { ice: true }], [5, 5, [5, 6], { ice: true }], [5, 6, [7, 9], { ice: true }], [6, 7, [6, 8], { ice: true }], [6, 8, [9, 11], { ice: true }], [6, 8, [11, 14], { ice: true, holes: 1 }], [6, 9, [13, 16], { ice: true }], [6, 9, [15, 19], { ice: true, holes: 1 }], [6, 10, [18, 26], { ice: true }], [6, 11, [22, 36], { ice: true }]]),
  industrial: adventure([[5, 4, [4, 5], { crates: 1 }], [5, 4, [5, 7], { crates: 2 }], [5, 5, [7, 9], { crates: 2 }], [6, 7, [7, 9], { crates: 2 }], [6, 8, [9, 12], { crates: 2 }], [6, 8, [11, 14], { crates: 3 }], [6, 9, [13, 17], { crates: 2 }], [6, 9, [15, 20], { crates: 3 }], [6, 10, [18, 26], { crates: 2 }], [6, 11, [26, 42], { crates: 1 }]]),
  volcano: adventure([[5, 5, [7, 9], { holes: 1, crates: 1 }], [6, 7, [9, 11], { holes: 2, crates: 1 }], [6, 8, [11, 14], { holes: 2, crates: 1 }], [6, 7, [12, 15], { holes: 3, crates: 2 }], [6, 8, [14, 18], { holes: 2, crates: 2 }], [6, 9, [16, 20], { holes: 2, crates: 1 }], [6, 9, [18, 23], { holes: 1, crates: 2 }], [6, 8, [20, 26], { holes: 3, crates: 1 }], [6, 9, [23, 34], { holes: 2, crates: 1 }], [6, 10, [26, 42], { holes: 1, crates: 1 }]]),
  moon: adventure([[6, 9, [14, 18], { ice: true, crates: 1 }], [6, 10, [17, 21]], [7, 10, [12, 16], { holes: 4 }], [7, 11, [14, 18], { holes: 4, ice: true }], [6, 9, [18, 24], { ice: true, holes: 2 }], [7, 11, [16, 21], { holes: 5 }], [6, 11, [22, 30]], [7, 12, [18, 25], { holes: 4 }], [7, 12, [22, 34], { holes: 5 }], [6, 12, [29, 48]]]),
  candy: adventure([[5, 5, [4, 6], { tied: 1 }], [5, 6, [6, 9], { tied: 1 }], [6, 8, [8, 11], { tied: 1 }], [6, 8, [10, 13], { tied: 2 }], [6, 9, [12, 16], { tied: 1 }], [6, 9, [14, 18], { tied: 2 }], [6, 10, [15, 20], { tied: 2 }], [6, 9, [17, 23], { tied: 1, crates: 1 }], [6, 10, [20, 30], { tied: 2 }], [6, 11, [23, 40], { tied: 2 }]]),
  spooky: adventure([[6, 8, [12, 16], { tied: 1, holes: 2 }], [6, 8, [13, 17], { tied: 1, ice: true }], [6, 8, [15, 20], { tied: 1, crates: 2 }], [7, 10, [14, 19], { tied: 1, holes: 5 }], [6, 9, [18, 24], { tied: 2, crates: 1 }], [6, 9, [18, 25], { tied: 1, ice: true, holes: 1 }], [7, 11, [18, 25], { tied: 2, holes: 5 }], [6, 9, [22, 32], { tied: 1, holes: 1, crates: 1 }], [7, 11, [24, 40], { tied: 1, holes: 6, crates: 1 }], [6, 11, [25, 44], { tied: 1 }]]),
};


// The crowds that free play begins with.
const CROWDS = { medium: { size: 6, bars: 10, moves: [11, 14] }, hard: { size: 6, bars: 12, moves: [18, 40] } }, CROWD_COUNT = 60;

const mapOf = (puzzle) => {
  const n = puzzle.size, marks = new Array(n * n).fill('.');
  for (const cell of puzzle.holes) marks[cell] = '#';
  puzzle.pieces.forEach((piece, i) => { for (const cell of cellsOf(puzzle, piece, puzzle.start[i])) marks[cell] = String.fromCharCode(65 + i); });
  return Array.from({ length: n }, (_, row) => marks.slice(row * n, row * n + n).join('')).join('/');
};
const drawn = (puzzle) => {
  const extra = `${puzzle.ice ? ', ice: true' : ''}${puzzle.tied ? `, tied: [${puzzle.tied.map((pair) => `'${pair.map((i) => String.fromCharCode(65 + i)).join('')}'`).join(', ')}]` : ''}`;
  return `    { map: '${mapOf(puzzle)}', best: ${puzzle.best}${extra} },`;
};

const asked = process.argv.slice(2);
for (const [world, specs] of Object.entries(SPECS)) {
  if (asked.length && !asked.some((name) => name.split(':')[0] === world)) continue;
  console.log(`  ${world}: [`);
  specs.forEach((spec, index) => {
    if (asked.length && !asked.includes(world) && !asked.includes(`${world}:${index + 1}`)) return;
    const rng = createRng(`slider:adventure:${world}:${index}`);
    const [least, most] = spec.moves, started = performance.now(), waited = () => Math.floor((performance.now() - started) / WAIT_MS);
    let chosen = null, score = -1, fits = 0;
    while (fits < FITS && !(fits && waited())) {
      const puzzle = attempt(world, String(index + 1), { ...spec, moves: [least - waited(), most] }, rng);
      if (!puzzle) continue;
      fits++;
      const used = new Set(route(puzzle, puzzle.start).map(({ piece }) => piece)).size / puzzle.pieces.length;
      if (used > score) { score = used; chosen = puzzle; }
    }
    console.log(drawn(chosen));
    console.error(world, index + 1, 'best', chosen.best, 'used', score.toFixed(2), 'of', fits);
  });
  console.log('  ],');
}
for (const [difficulty, spec] of Object.entries(CROWDS)) {
  if (asked.length && !asked.includes(difficulty)) continue;
  const rng = createRng(`slider:crowds:${difficulty}`), maps = new Set();
  while (maps.size < CROWD_COUNT) { const puzzle = attempt(difficulty, '', spec, rng); if (puzzle) maps.add(mapOf(puzzle)); }
  console.log(`  ${difficulty}: [\n${[...maps].map((map) => `    '${map}',`).join('\n')}\n  ],`);
}
