// Prints every pace note the co-driver can be asked to read, one per line, for build-codriver.py.
import { noteWords } from '../../fun/rally/run.js';

const calls = [];
for (const link of ['', 'into', 'and']) {
  calls.push(noteWords({ jump: true, link }));
  for (const right of [false, true])
    for (let grade = 0; grade <= 6; grade++)
      for (const shape of ['', 'tightens', 'opens', 'long']) calls.push(noteWords({ grade, right, shape, link }));
}
console.log(calls.join('\n'));
