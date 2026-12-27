// Run against a local static server, e.g. node scripts/rally/bake-crops.mjs http://localhost:8000 /tmp/crops
// Draws the modelled lengths of row from the side and from above for world/rows.js.
// Run `python scripts/rally/pack-crops.py /tmp/crops` after it.
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const [origin, out] = process.argv.slice(2);
if (!origin || !out) throw new Error('Pass the address of the local site and a folder for the pictures.');
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const address = new URL('/fun/rally/crop-bake', origin).href;
  await page.route(address, route => route.fulfill({
    contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"three":"/assets/vendor/three/three.module.min.js"}}</script>',
  }));
  await page.goto(address);
  const pictures = await page.evaluate(async () => {
    const T = await import('three');
    const { LENGTH, paintings } = await import('./world/rows.js');
    const { models } = await import('./world/regions/crops.js');
    const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    const map = await new T.TextureLoader().loadAsync('./world/regions/crops.webp');
    map.colorSpace = T.SRGBColorSpace;
    const material = new T.MeshLambertMaterial({ map, vertexColors: true, alphaTest: 0.42, side: T.DoubleSide });
    const mask = new T.MeshBasicMaterial({ map, alphaTest: 0.42, side: T.DoubleSide });
    mask.onBeforeCompile = shader => { shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', 'gl_FragColor=vec4(1.);'); };
    const sheets = ['colour', 'cover'].map(() => Object.assign(document.createElement('canvas'), { width: paintings.width, height: paintings.height }));
    const scene = new T.Scene();
    scene.add(new T.HemisphereLight(0xfffcf4, 0x858a6f, 2.2));
    const sun = new T.DirectionalLight(0xfff4df, 1.1);
    sun.position.set(-2, 6, 4);
    scene.add(sun);
    for (const [name, [{ geometry }]] of Object.entries(models)) {
      if (!paintings[name]) continue;
      const { high, wide, side, top } = paintings[name];
      const row = new T.Group();
      for (const at of [-LENGTH / 2, LENGTH / 2]) {
        const plant = at > 0 && name === 'sunflower' ? models.sunflowerB[0].geometry : geometry;
        const piece = new T.Mesh(plant, material);
        piece.position.x = at;
        if (at > 0 && name !== 'sunflower') piece.rotation.y = Math.PI;
        row.add(piece);
        // The neighbours fill in what reaches past the ends.
        const next = piece.clone();
        next.position.x = at < 0 ? at + 4 * LENGTH - 2 * LENGTH : at - 2 * LENGTH;
        row.add(next);
      }
      scene.add(row);
      const views = [[0, side[0], paintings.width, side[1]], [...top, ...paintings.topSize]];
      views.forEach(([x, y, w, h], i) => {
        const camera = i
          ? new T.OrthographicCamera(-LENGTH, LENGTH, wide / 2, -wide / 2, 0.01, 20)
          : new T.OrthographicCamera(-LENGTH, LENGTH, high, 0, 0.01, 20);
        if (i) { camera.position.y = 9; camera.up.set(0, 0, -1); } else camera.position.set(0, high * 0.2, 9);
        if (i) camera.lookAt(0, 0, 0);
        else camera.position.y = 0;
        sheets.forEach((sheet, pass) => {
          row.children.forEach(piece => { piece.material = pass ? mask : material; });
          renderer.setClearColor(0, pass ? 1 : 0);
          renderer.setSize(w * 3, h * 3);
          renderer.render(scene, camera);
          const to = sheet.getContext('2d');
          to.imageSmoothingQuality = 'high';
          to.drawImage(renderer.domElement, x, y, w, h);
        });
      });
      scene.remove(row);
    }
    return sheets.map(sheet => sheet.toDataURL('image/png').split(',')[1]);
  });
  await mkdir(out, { recursive: true });
  for (const [i, name] of ['colour', 'cover'].entries()) await writeFile(`${out}/${name}.png`, Buffer.from(pictures[i], 'base64'));
} finally {
  await browser.close();
}
