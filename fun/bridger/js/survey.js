import { randomSeed } from '../../shared/rng.js';
import { LEVELS, levelMission } from './journey.js';
import { isWild, wildMission } from './wild.js';
import { isWorkshop, parseWorkshop, prepareWorkshop, workshopMission, workshopSeed } from './workshop.js';
import { choosePreparedSolution, createMission, missionFromRiver, prepareRiver, preloadRiverCatalog, restoreRiver, riverSlot } from './mission.js';

preloadRiverCatalog();

const previous = new Map();
const recentSlots = [];
export function newRiverSeed(wild = false) {
  if (wild) return `v4-${randomSeed()}`;
  let seed;
  do { seed = `v3-${randomSeed()}`; } while (recentSlots.includes(riverSlot(seed)));
  recentSlots.push(riverSlot(seed));
  if (recentSlots.length > 16) recentSlots.shift();
  return seed;
}

/* The same choices with other banks. */
export const reshape = (seed) => workshopSeed(parseWorkshop(seed), randomSeed().slice(0, 3));

export const levelOf = seed => LEVELS.find(level => level.seed === seed) ?? null;
export const hasSurvey = seed => seed.startsWith('v3-') || isWild(seed) || isWorkshop(seed) || !!levelOf(seed) || previous.has(seed);
/* Everyone gets the same river on the same date. */
export const dailySeed = (now = new Date()) =>
  `v3-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;

// Only a workshop river or an original procedural link needs work at startup. Its worker exits
// before play starts. Keep the complete proof pool for every budget.
function prepare(seed) {
  let worker, finish, cancelled = false;
  const result = new Promise((resolve, reject) => {
    finish = resolve;
    const local = () => {
      worker?.terminate();
      if (cancelled) return;
      try { resolve(isWorkshop(seed) ? prepareWorkshop(seed) : restoreRiver(prepareRiver(seed))); } catch (error) { reject(error); }
    };
    try {
      worker = new Worker(new URL('./survey-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        worker.terminate();
        if (data.error) reject(new Error(data.error));
        else resolve(isWorkshop(seed) ? data : restoreRiver(data));
      };
      worker.onerror = event => { event.preventDefault(); local(); };
      worker.onmessageerror = local;
      worker.postMessage(seed);
    } catch { local(); }
  });
  return { result, cancel() { cancelled = true; worker?.terminate(); finish(null); } };
}

export function openSurvey(difficulty, seed) {
  let current, pending, closed = false;
  return {
    difficulty, seed,
    async mission() {
      if (closed) return null;
      if (levelOf(seed)) current = levelMission(levelOf(seed).index);
      else if (isWild(seed)) current = wildMission(difficulty, seed);
      else if (seed.startsWith('v3-')) current = createMission(difficulty, seed);
      else {
        if (!previous.has(seed)) {
          pending ??= prepare(seed);
          const prepared = await pending.result;
          if (closed || !prepared) return null;
          previous.set(seed, prepared);
        }
        current = isWorkshop(seed) ? workshopMission(previous.get(seed), difficulty) : missionFromRiver(previous.get(seed), difficulty, seed);
      }
      return current;
    },
    solution(recent) { return closed || !current ? null : choosePreparedSolution(current, recent); },
    close() { closed = true; pending?.cancel(); },
  };
}
