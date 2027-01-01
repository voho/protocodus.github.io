// Pictures of the game, taken in the game: the loading screen's art and the card on the games page.
//
//   node fun/alpenslide/tools/stills.mjs <page address> <out dir> [name ...]
//
// Serve the repository root first (any static server) and give the game's address there. Each
// picture is the run as the game draws it, from a camera beside the ice that turns with the slider,
// which is what blurs the wall behind. Needs playwright; cwebp turns the PNGs into the WebPs shipped.
import { createRequire } from 'node:module';

// [along the run (m), speed (m/s), camera: metres ahead, to the left and above the slider, look: the same, lens (degrees), width, height]
const SHOTS = {
  // Head on, past the finish line: the gantry, the crowd and Celerina behind. The slider sits right of the menu's words.
  art: [1750, 35, [8, 0.2, 0.8], [0, -0.75, 0.3], 21, 2400, 1350],
  'art-tall': [1750, 35, [9, 0, 0.9], [0, 0, 1.55], 30, 1200, 2000],
  card: [1750, 35, [8, 0.2, 0.8], [0, -0.2, 0.35], 20, 1760, 990],
};
for (const arg of process.argv.slice(4).filter((a) => a.includes('='))) {
  const [name, value] = arg.split('=');
  SHOTS[name] = JSON.parse(value);
}
const [address, out, ...asked] = process.argv.slice(2);
const names = asked.filter((a) => !a.includes('='));
const { chromium } = createRequire(`${process.cwd()}/`)('playwright');
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

for (const name of names.length ? names : Object.keys(SHOTS)) {
  const [s, speed, eye, look, lens, width, height] = SHOTS[name];
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(240000);
  page.on('pageerror', (e) => console.error(name, e.message));
  await page.goto(address);
  await page.waitForFunction('window.alpenslide');
  await page.evaluate(([s, speed, eye, look, lens]) => {
    const game = window.alpenslide, { run, camera, post, scene, line } = game, SHUTTER = 1 / 110;
    game.renderer.setAnimationLoop(null);
    document.querySelector('.curtain').remove();
    document.querySelector('.hud').remove();
    game.act('go');
    run.phase = 'ride'; run.on = 1;
    run.sled.place(s, line.q[Math.round(s / line.step)], speed);
    const draw = post.render, aim = () => {
      const { pos, dir } = run.sled, flat = Math.hypot(dir[0], dir[2]), f = [dir[0] / flat, dir[2] / flat];
      const at = ([ahead, left, up]) => [pos[0] + f[0] * ahead + f[1] * left, pos[1] + up, pos[2] + f[1] * ahead - f[0] * left];
      if (!aim.from) aim.from = at(eye);          // the camera stands still and turns
      camera.position.set(...aim.from);
      camera.up.set(0, 1, 0);
      camera.lookAt(...at(look));
      camera.fov = lens;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    };
    // The game's own frame poses the slider and everything round him; its picture is not wanted.
    const pose = (dt) => { post.render = () => {}; game.frame(dt); post.render = draw; };
    for (let i = 0; i < 3; i++) {
      pose(SHUTTER);
      aim();
      if (!i) post.cut();
      post.render(scene, camera, SHUTTER, 0, 0);
    }
  }, [s, speed, eye, look, lens]);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/alpenslide-${name}.png` });
  await page.close();
  console.log(name);
}
await browser.close();
