// A beaten orc is knocked clean out of the castle. It has already left the
// physics world, so this is only its painted figure cartwheeling away.
import { drawFigure, drawOrcPart, drawOrcBoot, orcUnit } from './orc-art.js';

const LIFE = 1.5;
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));

export function createTumblers() {
  const figures = [];

  function update(events, dt, surfaceAt) {
    for (const e of events) {
      if (e.type !== 'faint') continue;
      const away = Math.abs(e.vx) > 25 ? Math.sign(e.vx) : e.id % 2 ? 1 : -1;
      if (figures.length === 24) figures.shift();
      figures.push({
        ogre: e.role === 'ogre',
        x: e.x, y: e.y, age: 0, angle: e.angle, facing: Math.cos(e.gunAngle ?? 0) < 0 ? -1 : 1,
        vx: clamp(e.vx * 0.7, -230, 230) + away * (50 + e.id % 40), vy: clamp(e.vy * 0.5, -160, 60) - 185 - e.id % 60,
        spin: away * (5 + e.id % 5),
      });
    }
    for (let i = figures.length - 1; i >= 0; i--) {
      const f = figures[i];
      f.age += dt;
      if (f.age >= LIFE) { figures.splice(i, 1); continue; }
      f.vy += 560 * dt;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.angle += f.spin * dt;
      const floor = surfaceAt(f.x) - 11;
      if (f.y > floor && f.vy > 0) {
        f.y = floor;
        f.vy *= -0.34;
        f.vx *= 0.6;
        f.spin *= 0.45;
      }
    }
  }

  function draw(ctx, screenScale) {
    for (const f of figures) {
      const unit = orcUnit(f.ogre ? 63 : 30, screenScale);
      ctx.save();
      ctx.globalAlpha = clamp((LIFE - f.age) / 0.45, 0, 1);
      ctx.translate(f.x, f.y);
      ctx.rotate(f.angle);
      ctx.scale(f.facing, 1);
      ctx.translate(0, f.ogre ? 34 : 19.5);
      drawOrcBoot(ctx, 0, unit, screenScale);
      drawOrcBoot(ctx, 1, unit, screenScale);
      if (f.ogre) drawFigure(ctx, 'ogre-throw', unit, screenScale);
      else drawOrcPart(ctx, 2, unit, screenScale);
      ctx.restore();
    }
  }

  return { update, draw, reset() { figures.length = 0; } };
}
