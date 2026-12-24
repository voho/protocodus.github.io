/* The camera over the valley. `base` frames the whole river. At rest the
   scenery is painted sharply for the current framing; while the camera moves,
   the nearest finished painting is scaled instead of painting every frame. */
export function makeView(scale, ox, oy, width, height) {
  return {
    scale, ox, oy, width, height,
    sx: (x) => ox + x * scale,
    sy: (y) => oy - y * scale,
    wx: (px) => (px - ox) / scale,
    wy: (py) => (oy - py) / scale,
  };
}

export const MAX_ZOOM = 3.2;

export function createCamera() {
  let base = null, resting = null, target = null, coming = null, live = null, speed = 6, still = true;

  const wide = () => ({ k: 1, x: base.wx(base.width / 2), y: base.wy(base.height / 2) });
  /* Never show anything outside the painted valley. */
  function clamp({ k, x, y }) {
    k = Math.max(1, Math.min(MAX_ZOOM, k));
    const w = base.width / 2 / (base.scale * k), h = base.height / 2 / (base.scale * k);
    const between = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    return {
      k, x: between(x, base.wx(0) + w, base.wx(base.width) - w),
      y: between(y, base.wy(base.height) + h, base.wy(0) - h),
    };
  }
  function viewOf({ k, x, y }) {
    if (k === 1) return base;
    const scale = base.scale * k;
    return makeView(scale, base.width / 2 - x * scale, base.height / 2 + y * scale, base.width, base.height);
  }
  const same = (a, b) => a.k === b.k && a.x === b.x && a.y === b.y;
  function settle() { live = target; resting = coming ?? viewOf(target); coming = null; still = true; }

  return {
    get base() { return base; },
    get zoom() { return target.k; },
    get moving() { return !still; },
    /* The framing that a glide will end in. */
    get coming() { return still || !speed ? null : coming; },
    get frame() { return target; },
    /* A new window or river. The framing is kept when it is the same river. */
    reset(view, keep) {
      base = view; coming = null;
      target = keep && target ? clamp(target) : wide();
      settle();
    },
    /* Ease towards a framing; `rate` 0 jumps there. */
    aim(frame, rate = 6) {
      const next = clamp(frame);
      if (!coming || !same(next, target)) coming = viewOf(next);
      target = next; speed = rate;
      if (!rate) { live = target; still = false; }
      else still = same(live, target);
    },
    wide(rate) { this.aim(wide(), rate); },
    /* Zoom by `factor` keeping the world point under the pointer in place. */
    zoomAt(factor, px, py) {
      const from = viewOf(target), k = Math.max(1, Math.min(MAX_ZOOM, target.k * factor));
      const scale = base.scale * k, x = from.wx(px), y = from.wy(py);
      this.aim({ k, x: x - (px - base.width / 2) / scale, y: y + (py - base.height / 2) / scale }, 0);
    },
    pan(dx, dy) {
      const scale = base.scale * target.k;
      this.aim({ k: target.k, x: target.x - dx / scale, y: target.y + dy / scale }, 0);
    },
    /* Paint the current framing sharply. */
    settle,
    step(dt) {
      if (still || !speed) return;
      const t = 1 - Math.exp(-speed * dt), mix = (a, b) => a + (b - a) * t;
      // Zoom in ratios, so moving in and out look equally fast.
      live = { k: live.k * (target.k / live.k) ** t, x: mix(live.x, target.x), y: mix(live.y, target.y) };
      const pixels = Math.hypot(live.x - target.x, live.y - target.y) * base.scale * target.k;
      if (pixels < 0.2 && Math.abs(live.k / target.k - 1) < 0.0003) settle();
    },
    /* The painting to use now, and how to move it onto the screen. */
    shot() {
      if (still) return { view: resting, live: null, screen: resting };
      const screen = viewOf(live);
      const inside = screen.wx(0) >= resting.wx(0) - 1e-6 && screen.wx(base.width) <= resting.wx(base.width) + 1e-6 &&
        screen.wy(0) <= resting.wy(0) + 1e-6 && screen.wy(base.height) >= resting.wy(base.height) - 1e-6;
      const view = inside ? resting : base, a = screen.scale / view.scale;
      return { view, screen, live: { a, x: screen.ox - a * view.ox, y: screen.oy - a * view.oy } };
    },
  };
}
