/* Slider — the workshop, where players build a board of their own: a stroke
   over two or three cells lays a piece, a tap makes something round, a rock
   or room again. After every stroke the way out is looked for, so a board
   that can be played always has one. */
import { emptyOwn, encodeOwn, drawOwn, route } from './puzzle.js';

/* The bar is full at this many moves. */
const TRICKY = 16;
/* The search after a stroke looks at this many positions, a tenth of a second at worst. */
const LIMIT = 20000;

export function createWorkshop(game) {
  const { canvas, stage, sound } = game;
  let before = [], from = -1, cursor = -1;

  const cellAt = (event, clamp) => { const point = stage.pick(event.clientX, event.clientY, 0.1); return point ? game.board.cellAt(point, clamp) : -1; };
  /* The cells of a stroke: along its longer side, three at the most. */
  function stroke(a, b) {
    const n = game.puzzle.size, dx = b % n - a % n, dz = Math.floor(b / n) - Math.floor(a / n), across = Math.abs(dx) >= Math.abs(dz), by = across ? dx : dz;
    return Array.from({ length: Math.min(3, Math.abs(by) + 1) }, (_, i) => a + i * Math.sign(by) * (across ? 1 : n));
  }

  function judge() {
    const { shell, puzzle } = game, best = route(puzzle, puzzle.start, LIMIT)?.length || 0;
    shell.keepOwn(encodeOwn(puzzle));
    shell.setReady(best > 0);
    shell.setUndoAvailable(before.length > 0);
    shell.setProgress(Math.min(best, TRICKY), TRICKY, best ? `Can be done in ${best} move${best === 1 ? '' : 's'}` : 'No way out yet', '');
    document.querySelector('[data-status]').textContent = best ? `Can be done in ${best} moves.` : 'No way out yet.';
  }
  function change(next) {
    before.push(game.puzzle);
    game.show(next);
    judge();
  }
  function draw(a, b) {
    const { puzzle, board } = game, next = drawOwn(puzzle, a, b);
    board.mark([]);
    if (!next) { sound.buzz(); return; }
    change(next);
    if (next.pieces.length > puzzle.pieces.length) { game.board.drop(next.pieces.length - 1); sound.place(1); } else sound.lift();
  }
  let activePointer = null;
  const letGo = () => { activePointer = null; from = -1; game.board?.mark([]); };

  canvas.addEventListener('pointerdown', (event) => {
    if (!game.shell?.building || from >= 0 || event.isPrimary === false || event.button > 0) return;
    from = cellAt(event);
    if (from < 0) return;
    sound.unlock();
    cursor = from;
    activePointer = event.pointerId;
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      if (event.isTrusted) { letGo(); return; }
    }
    game.board.mark([from]);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!game.shell?.building || from < 0 || (event.pointerId !== undefined && event.pointerId !== activePointer) || !event.buttons) return;
    const cell = cellAt(event, true);
    if (cell < 0 || cell === cursor) return;
    cursor = cell;
    game.board.mark(stroke(from, cell));
  });
  canvas.addEventListener('pointerup', (event) => {
    if (!game.shell?.building || from < 0 || (event?.pointerId !== undefined && event.pointerId !== activePointer)) return;
    const start = from;
    letGo();
    draw(start, cursor);
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, (event) => {
      if (event?.pointerId === undefined || event.pointerId === activePointer) letGo();
    });
  }

  canvas.addEventListener('keydown', (event) => {
    if (!game.shell?.building || event.altKey || event.ctrlKey || event.metaKey) return;
    const n = game.puzzle.size, by = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
    if (by) {
      const c = Math.max(0, Math.min(n - 1, cursor % n + by[0])), r = Math.max(0, Math.min(n - 1, Math.floor(cursor / n) + by[1]));
      cursor = r * n + c;
    } else if (event.key === 'Enter' || event.key === ' ') {
      sound.unlock();
      // The first press starts a stroke, the second one ends it.
      if (from < 0) from = cursor;
      else { const start = from; from = -1; draw(start, cursor); }
    } else if (event.key === 'Escape') from = -1;
    else return;
    event.preventDefault();
    game.board.mark(from < 0 ? [cursor] : stroke(from, cursor));
  });

  return {
    open() {
      before = [];
      from = -1;
      cursor = game.puzzle.start[0] + 2;
      judge();
      game.shell.setSize(game.puzzle.size);
      // A stroke down across the cart's road, to begin with.
      if (game.puzzle.pieces.length === 1) game.shell.guide(() => [9, 15, 21].map((cell) => stage.project(game.board.centre(cell))));
    },
    undo() { if (before.length) { sound.back(); game.show(before.pop()); judge(); } },
    clear() { sound.lift(); change(emptyOwn(game.puzzle.world)); },
  };
}
