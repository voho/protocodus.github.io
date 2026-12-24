// Prints every pace note of the stage, one per line, for build-codriver.py.
import { driveRoute, noteWords, readNotes } from '../../fun/rally/run.js';
import { createRoute, STAGES } from '../../fun/rally/stages.js';

const calls = new Set();
for (const reverse of [false, true])
  for (const note of readNotes(driveRoute(createRoute(STAGES[0]), reverse))) calls.add(noteWords(note));
console.log([...calls].sort().join('\n'));
