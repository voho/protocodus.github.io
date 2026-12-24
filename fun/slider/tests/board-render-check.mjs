// Run with: node fun/slider/tests/board-render-check.mjs
import assert from 'node:assert/strict';
import { generateLevel, route, isSolved } from '../js/puzzle.js';
import { THEMES } from '../../shared/themes.js';
import { boardHarness } from '../../shared/tests/board-harness.mjs';

const { createBoard, stage, scene, fx, counts, listeners, advance } = await boardHarness('slider');
const report = [];
for (const [world, theme] of Object.entries(THEMES)) {
  const puzzle = generateLevel(world, 8), board = createBoard(stage, puzzle, { theme, fx });
  const group = scene.children[0], tiles = group.getObjectByName('tiles');
  const pieces = group.children.filter((mesh) => mesh.name === 'piece');
  assert.equal(pieces.length, puzzle.pieces.length);
  let triangles = 0;
  for (const { geometry } of pieces) triangles += (geometry.index || geometry.attributes.position).count / 3;
  assert.ok(triangles < 40000, `${world}: ${triangles} triangles of pieces`);
  report.push(`${world} ${Math.round(triangles)}`);

  board.show(puzzle.start, true);
  advance(1);
  const at = () => pieces.map(({ position }) => [position.x, position.z].map((value) => Math.round(value * 100) / 100));
  const before = at(), versions = [tiles.instanceMatrix.version, tiles.instanceColor.version], shadows = counts.shadows;
  advance(1);
  assert.deepEqual([tiles.instanceMatrix.version, tiles.instanceColor.version], versions, `${world}: a still board uploads nothing`);
  assert.equal(counts.shadows, shadows, `${world}: a still board keeps its shadows`);

  const way = route(puzzle, puzzle.start), [first] = way;
  board.drag([first.piece], puzzle.start, 0.4, 0);
  advance(0.2);
  assert.notDeepEqual(at(), before, 'a held piece follows the finger');
  board.show(puzzle.start);
  advance(2);
  assert.deepEqual(at(), before, 'and goes back when it is let go');
  board.refuse(first.piece);
  board.showHint(first.piece, first.position[first.piece]);
  advance(1);
  board.show(first.position);
  advance(2);
  assert.notDeepEqual(at(), before);
  const { position } = way.at(-1);
  assert.ok(isSolved(puzzle, position));
  board.show(position);
  board.celebrate();
  advance(3);
  assert.ok(pieces[0].position.x > puzzle.size, 'the cart drives off the board');
  board.dispose();
  assert.equal(scene.children.length, 0);
}
assert.equal(listeners.size, 0, 'a disposed board stops updating');
console.log(`Slider render checks passed: pieces, dragging, still buffers and shadows, the way out and disposal (${report.join(', ')} triangles).`);
