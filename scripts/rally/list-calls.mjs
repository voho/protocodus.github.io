// Prints every pace note of the stages, one per line, for build-codriver.py.
import { driveRoute, noteWords, readNotes } from '../../fun/rally/run.js';
import { createRoute, STAGES } from '../../fun/rally/stages.js';

const calls = new Set();
for (const stage of STAGES)
  for (const reverse of [false, true])
    for (const note of readNotes(driveRoute(createRoute(stage), reverse))) calls.add(noteWords(note));
console.log([...calls].sort().join('\n'));
