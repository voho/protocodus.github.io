/* The adventure: eight worlds of nine boards and a golden one for each
   puzzle, and the stars earned on them. Stars are kept in the browser, per puzzle. */
import { createRng } from './rng.js';

export const WORLDS = ['jungle', 'ocean', 'arctic', 'industrial', 'volcano', 'moon', 'candy', 'spooky'];
export const LEVELS_PER_WORLD = 9;
/* The board after those, for whoever has solved them all. Its stars are extra. */
export const GOLDEN = LEVELS_PER_WORLD;
/* Boards to solve in a world before the next one opens. */
export const TO_OPEN_NEXT = 6;

/* Stars of a world for each of its buddy's hats. */
export const HAT_EVERY = 9;

/* The board a surprise takes after: any but the first of any world. */
export function mixOf(seed) {
  const rng = createRng(`mix:${seed}`);
  return { world: rng.pick(WORLDS), index: rng.range(2, LEVELS_PER_WORLD - 1) };
}

export function createJourney(game, storage = globalThis.localStorage) {
  const key = `${game}-journey`;
  let earned = {};
  try { earned = JSON.parse(storage.getItem(key)) || {}; } catch { /* private mode, or nothing sensible stored */ }
  const stars = (world, index) => Number(earned[world]?.[index]) || 0;
  const solved = (world) => { let count = 0; for (let i = 0; i < LEVELS_PER_WORLD; i++) if (stars(world, i)) count++; return count; };
  const worldOpen = (world) => { const at = WORLDS.indexOf(world); return at === 0 || solved(WORLDS[at - 1]) >= TO_OPEN_NEXT || solved(world) > 0; };
  // Two unsolved boards are open at a time, so one hard board never blocks the way.
  const isOpen = (world, index) => (index === GOLDEN ? solved(world) === LEVELS_PER_WORLD : worldOpen(world) && (stars(world, index) > 0 || index < solved(world) + 2));
  return {
    stars, solved, worldOpen, isOpen,
    /* The hat a world's buddy has earned: 0 for none, then 1 to 3. */
    hat(world) { return Math.floor(this.worldStars(world) / HAT_EVERY); },
    get golden() { return WORLDS.filter((world) => stars(world, GOLDEN)).length; },
    worldStars: (world) => { let sum = 0; for (let i = 0; i < LEVELS_PER_WORLD; i++) sum += stars(world, i); return sum; },
    /* Keep the best result; says whether it was an improvement. */
    record(world, index, count) {
      if (count <= stars(world, index)) return false;
      const list = Array.from({ length: GOLDEN + 1 }, (_, i) => stars(world, i));
      list[index] = count;
      earned[world] = list;
      try { storage.setItem(key, JSON.stringify(earned)); } catch { /* private mode */ }
      return true;
    },
    /* Where to go after a board: the next unsolved one, in this world first. */
    next(world = WORLDS[0], index = -1) {
      for (let i = index + 1; i <= GOLDEN; i++) if (!stars(world, i) && isOpen(world, i)) return { world, index: i };
      const later = WORLDS.slice(WORLDS.indexOf(world) + 1), earlier = WORLDS.slice(0, WORLDS.indexOf(world) + 1);
      for (const other of [...later, ...earlier]) for (let i = 0; i <= GOLDEN; i++) if (!stars(other, i) && isOpen(other, i)) return { world: other, index: i };
      return index < GOLDEN ? { world, index: index + 1 } : { world: WORLDS[(WORLDS.indexOf(world) + 1) % WORLDS.length], index: 0 };
    },
  };
}
