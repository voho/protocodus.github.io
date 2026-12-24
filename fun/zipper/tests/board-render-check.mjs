// Run with: node fun/zipper/tests/board-render-check.mjs
// Exercise the real board against Three's scene graph without a GPU. The line
// must reuse its geometry throughout drawing and dispose delayed solve effects.
import assert from 'node:assert/strict';
import { generate, generateLevel } from '../js/puzzle.js';
import { THEMES } from '../../shared/themes.js';
import { boardHarness } from '../../shared/tests/board-harness.mjs';

const { THREE, createBoard, stage, scene, fx, counts, listeners, timers, advance } = await boardHarness('zipper');
const puzzle = generate('hard', 'render-check'), theme = THEMES.ocean;
const board = createBoard(stage, puzzle, { accent: theme.accent, theme, fx });
const group = scene.children[0];
const tiles = group.getObjectByName('tiles');
assert.equal(tiles.count, puzzle.size ** 2, 'every tile is batched into one draw call');
const [segments, joints] = group.children.filter((mesh) => mesh.isInstancedMesh && mesh !== tiles);
const segmentGeometry = segments.geometry;
const jointGeometry = joints.geometry;
const segmentBuffer = segments.instanceMatrix.array;
const jointBuffer = joints.instanceMatrix.array;
board.setPath(puzzle.solution);
advance(3);
assert.equal(segments.count, puzzle.solution.length - 1, 'all solution edges reach the displayed line');
assert.equal(joints.count, puzzle.solution.length, 'every turn gets a rounded join');
assert.ok([...segments.instanceMatrix.array].every(Number.isFinite), 'all segment transforms stay finite');
board.setPath(puzzle.solution.slice(0, 2));
advance(3);
assert.equal(segments.count, 1, 'retracing removes the displayed edges');
assert.equal(joints.count, 2);
assert.equal(segments.geometry, segmentGeometry, 'drawing reuses segment geometry');
assert.equal(joints.geometry, jointGeometry, 'drawing reuses join geometry');
assert.equal(segments.instanceMatrix.array, segmentBuffer, 'drawing reuses the segment buffer');
assert.equal(joints.instanceMatrix.array, jointBuffer, 'drawing reuses the join buffer');
// A settled board must not upload tile buffers or redraw shadows while
// the inexpensive head/ring lighting continues to breathe.
advance(3);
const versions = [tiles.instanceMatrix.version, tiles.instanceColor.version, tiles.geometry.attributes.tileEmission.version];
const restingShadows = counts.shadows;
advance(1);
assert.deepEqual([tiles.instanceMatrix.version, tiles.instanceColor.version, tiles.geometry.attributes.tileEmission.version], versions, 'idle tiles do not upload unchanged GPU buffers');
assert.equal(group.position.y, 0, 'the board holds still in the tilted view');
assert.equal(counts.shadows, restingShadows, 'resting tiles, pucks and head keep the cached shadows');

// A path arriving while the previous step is still animating must still
// draw the new suffix correctly after retracing.
board.setPath(puzzle.solution.slice(0, 15));
advance(0.05);
board.setPath(puzzle.solution.slice(0, 4));
advance(0.05);
board.setPath(puzzle.solution.slice(0, 10));
advance(3);
assert.equal(segments.count, 9, 'interrupted growth/retracing reaches the latest path');
const endMatrix = new THREE.Matrix4();
joints.getMatrixAt(joints.count - 1, endMatrix);
const endPosition = new THREE.Vector3().setFromMatrixPosition(endMatrix);
const centre = board.centre(puzzle.solution[9]);
assert.equal(endPosition.x, centre.x);
assert.equal(endPosition.z, centre.z);
stage.reduced = true;
board.showHint([puzzle.solution[0]]);
advance(1);
const lamp = group.getObjectsByProperty('isPointLight', true)[0];
const reducedLight = lamp.intensity;
const reducedHint = [...tiles.geometry.attributes.tileEmission.array];
advance(0.5);
assert.equal(lamp.intensity, reducedLight, 'reduced-motion head lighting stays still');
assert.deepEqual([...tiles.geometry.attributes.tileEmission.array], reducedHint, 'reduced-motion hints hold a steady glow');
stage.reduced = false;
board.celebrate();
assert.ok(timers.size > 0, 'solve sparks are scheduled');
board.dispose();
assert.equal(timers.size, 0, 'changing boards cancels delayed solve effects');
assert.equal(listeners.size, 0, 'the disposed board stops updating');
assert.equal(scene.children.length, 0, 'the disposed board leaves the scene');

// An adventure board: the line jumps from one end of the portal to the other.
const twisted = generateLevel('moon', 8);
const second = createBoard(stage, twisted, { accent: THEMES.moon.accent, theme: THEMES.moon, fx });
const parts = scene.children[0];
assert.ok(parts.getObjectByName('obstacles'), 'something stands on every hole');
second.setPath(twisted.solution);
advance(4);
const jump = twisted.solution.findIndex((cell, i) => twisted.portal.includes(cell) && twisted.portal.includes(twisted.solution[i + 1]));
const [line] = parts.children.filter((mesh) => mesh.isInstancedMesh && mesh.name !== 'tiles');
line.getMatrixAt(jump, endMatrix);
assert.equal(new THREE.Vector3().setFromMatrixScale(endMatrix).x, 0, 'no line is drawn across the board between portals');
for (const cell of twisted.holes) assert.equal(second.cellAt(second.centre(cell)), -1, 'a hole cannot be picked');
second.dispose();
assert.equal(listeners.size, 0);
assert.equal(scene.children.length, 0);
console.log('Zipper render checks passed: instanced tiles, idle GPU buffers, interrupted drawing/retracing, fixed line geometry, portals, holes and effect cleanup.');
