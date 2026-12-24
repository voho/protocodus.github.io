// Run with: node fun/nester/tests/board-render-check.mjs
import assert from 'node:assert/strict';
import { generate, generateLevel, blockers } from '../js/puzzle.js';
import { THEMES } from '../../shared/themes.js';
import { boardHarness } from '../../shared/tests/board-harness.mjs';

const { createBoard, stage, scene, fx, counts, listeners, advance } = await boardHarness('nester');
const puzzle = generate('hard', 'render-check');
const board = createBoard(stage, puzzle, { theme: THEMES.arctic, fx });
const group = scene.children[0], tiles = group.getObjectByName('tiles');
const versions = () => [tiles.instanceMatrix.version, tiles.instanceColor.version, tiles.geometry.attributes.tileEmission.version];
const ruledOut = (animals) => puzzle.nest.flatMap((_, cell) => (!animals.includes(cell) && blockers(puzzle, animals, cell).length ? [cell] : []));
const standing = () => group.children.filter((mesh) => mesh.name === 'animal').length;

const first = puzzle.solution.slice(0, 1);
board.show(first, ruledOut(first), [puzzle.solution[4]]);
advance(2);
assert.equal(standing(), 1);
assert.equal(counts.materials, 2, 'the tray and all tiles need only two physical materials');
let before = versions(), shadows = counts.shadows;
advance(1);
assert.deepEqual(versions(), before, 'settled tiles upload no unchanged buffers');
assert.equal(counts.shadows, shadows, 'animals at rest keep the cached shadows');

board.refuse(ruledOut(first)[0], first);
advance(2);
before = versions();
advance(1);
assert.deepEqual(versions(), before, 'a refused cell settles again');

board.show([], [], []);
advance(1);
assert.equal(standing(), 0, 'an animal that left is gone from the scene');
board.show(puzzle.solution, [], [], true);
board.celebrate();
advance(5);
assert.equal(standing(), puzzle.size);
stage.reduced = true;
board.showHint([puzzle.solution[0]]);
advance(1);
board.dispose();

const wide = generateLevel('moon', 8), second = createBoard(stage, wide, { theme: THEMES.moon, fx });
for (const cell of wide.holes) assert.equal(second.cellAt(second.centre(cell)), -1, 'a hole cannot be picked');
second.dispose();
assert.equal(listeners.size, 0, 'a disposed board stops updating');
assert.equal(scene.children.length, 0, 'a disposed board leaves the scene');
console.log('Nester render checks passed: animals moving in and out, settled buffers and shadows, refusals, holes and disposal.');
