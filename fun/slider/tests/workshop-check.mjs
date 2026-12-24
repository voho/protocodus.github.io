// Run with: node fun/slider/tests/workshop-check.mjs
import assert from 'node:assert/strict';
import { emptyOwn, encodeOwn, decodeOwn, drawOwn, route, cellsOf } from '../js/puzzle.js';
import { createWorkshop } from '../js/workshop.js';
import { createRng } from '../../shared/rng.js';

// Strokes: along the longer side, three cells at the most, on free cells only.
let board = drawOwn(emptyOwn('moon'), 9, 33);
assert.deepEqual([board.pieces.at(-1), board.start.at(-1)], [{ length: 3, way: 'down' }, 9]);
assert.equal(route(board, board.start).length, 2);
assert.equal(drawOwn(board, 14, 17), null, 'a piece needs free cells');
assert.equal(drawOwn(board, 12, 12), null, 'the cart stays');
board = drawOwn(board, 35, 34);
assert.deepEqual([board.pieces.at(-1), board.start.at(-1)], [{ length: 2, way: 'across' }, 34], 'a stroke works backwards too');
// Taps: room, a crate, a rock and room again; a long piece goes away.
const crate = drawOwn(board, 0, 0), rock = drawOwn(crate, 0, 0);
assert.equal(crate.pieces.at(-1).way, 'any');
assert.deepEqual([rock.holes, rock.pieces.length], [[0], board.pieces.length]);
assert.deepEqual(drawOwn(rock, 0, 0), board);
assert.equal(drawOwn(board, 35, 35).pieces.length, 2);

// Whatever is drawn, its code brings it back and nothing overlaps.
for (let seed = 0; seed < 200; seed++) {
  const rng = createRng(`own:${seed}`);
  let drawn = emptyOwn('candy');
  for (let i = 0; i < 40; i++) { const at = rng.int(36); drawn = drawOwn(drawn, at, rng.chance(0.4) ? at : rng.int(36)) || drawn; }
  const taken = [...drawn.holes, ...drawn.pieces.flatMap((piece, i) => cellsOf(drawn, piece, drawn.start[i]))];
  assert.equal(new Set(taken).size, taken.length);
  assert.ok(taken.every((cell) => cell >= 0 && cell < 36));
  assert.deepEqual(decodeOwn(encodeOwn(drawn)), drawn);
}
for (const bad of ['', 'z', '09', '09d9d', '05b', '0zc', '0cz', '0ca']) assert.equal(decodeOwn(bad), null, `"${bad}" is no board`);

// The workshop with a finger, the keys, undo and clear.
const listeners = {}, state = { building: true };
globalThis.document = { querySelector: () => ({}) };
const game = {
  puzzle: emptyOwn('jungle'), sound: new Proxy({}, { get: () => () => {} }),
  canvas: { addEventListener: (name, listener) => { listeners[name] = listener; }, setPointerCapture() {} },
  stage: { pick: (x, y) => ({ x, z: y }), project() {} },
  board: { cellAt: ({ x, z }) => z * 6 + x, mark(cells) { state.marked = cells; }, drop() {}, centre() {} },
  shell: { get building() { return state.building; }, keepOwn(code) { state.code = code; }, setReady(ready) { state.ready = ready; }, setUndoAvailable() {}, setSize() {}, setProgress(done, total, text) { state.text = text; }, setFeedback() {}, guide() {} },
  show(next) { game.puzzle = next; },
};
const workshop = createWorkshop(game);
workshop.open();
assert.deepEqual([state.code, state.ready, state.text], ['0', true, 'Can be done in 1 move']);
const point = (cell) => ({ clientX: cell % 6, clientY: Math.floor(cell / 6), button: 0, buttons: 1, isPrimary: true });
const drag = (from, to) => { listeners.pointerdown(point(from)); listeners.pointermove(point(to)); listeners.pointerup(point(to)); };
listeners.pointerdown(point(9)); listeners.pointermove(point(21));
assert.deepEqual(state.marked, [9, 15, 21]);
listeners.pointercancel();
listeners.pointerup(point(21));
assert.equal(state.code, '0', 'a cancelled stroke draws nothing');
drag(9, 21);
assert.deepEqual([state.code, state.text], ['09d', 'Can be done in 2 moves']);
drag(14, 14); drag(14, 14);
assert.deepEqual([state.ready, state.text], [false, 'No way out yet'], 'a rock in the road');
workshop.undo(); workshop.undo();
assert.equal(state.code, '09d');
const press = (...keys) => { for (const key of keys) listeners.keydown({ key, preventDefault() {} }); };
workshop.open();
press('ArrowDown', 'Enter', 'ArrowDown', 'Enter');
assert.equal(state.code, '09dkc', 'Enter starts and ends a stroke');
workshop.clear();
assert.equal(state.code, '0');
workshop.undo();
assert.equal(state.code, '09dkc');
state.building = false;
drag(0, 1);
assert.equal(state.code, '09dkc', 'outside the workshop a stroke draws nothing');
console.log('Slider workshop checks passed: strokes, taps, codes, the judge, keys, undo and clear.');
