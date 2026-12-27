// Run against a local static server:
// node scripts/rally/bake-tree-views.mjs http://localhost:8000 /tmp/tree-views
// python scripts/rally/pack-tree-views.py /tmp/tree-views
// The sun-facing shadow cards and photographed woodland keep their own atlas.
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const [origin, out] = process.argv.slice(2);
if (!origin || !out) throw new Error('Pass the address of the local site and a folder for the pictures.');
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const address = new URL('/fun/rally/tree-views', origin).href;
  await page.route(address, route => route.fulfill({
    contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"three":"/assets/vendor/three/three.module.min.js"}}</script>',
  }));
  await page.goto(address);
  for (const south of [false, true]) {
    const { images, layout } = await page.evaluate(async south => {
      const T = await import('three');
      const { treePrototype } = await import('./world/flora/trees.js');
      const { southern } = await import('./world/flora/southern/index.js');
      const { crownDimensions } = await import('./world/flora/impostors.js');
      const { crowns } = south ? southern.atlas : await import('./world/flora/crown-atlas.js');
      const renderer = new T.WebGLRenderer({ alpha: true, preserveDrawingBuffer: true });
      const loader = new T.TextureLoader();
      const bark = await loader.loadAsync('./world/flora/furrowed-bark.webp');
      const sprays = await loader.loadAsync('./world/' + (south ? southern.sprays : 'flora/branch-sprays') + '.webp');
      bark.wrapS = bark.wrapT = T.RepeatWrapping;
      sprays.colorSpace = bark.colorSpace = T.SRGBColorSpace;

      // A texel records unlit bark or leaf colour. Its surface normal and
      // distance from the trunk plane are much smoother, so need less space.
      const diameter = { value: 1 };
      function material(map, pass) {
        const mat = new T.MeshBasicMaterial({
          map, vertexColors: true, alphaTest: map === sprays ? .42 : 0, side: T.DoubleSide,
        });
        mat.customProgramCacheKey = () => 'tree-view-' + pass;
        mat.onBeforeCompile = shader => {
          shader.uniforms.diameter = diameter;
          const vary = 'varying vec3 treeNormal; varying float treeDepth;';
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nuniform float diameter; ' + vary)
            .replace('#include <project_vertex>', `#include <project_vertex>
              treeNormal=mat3(modelMatrix)*normal;
              treeDepth=.5+(modelMatrix*vec4(position,1.)).z/diameter;`);
          const value = ['diffuseColor.rgb', '.5+.5*normalize(treeNormal)', 'vec3(treeDepth)'][pass];
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\n' + vary)
            .replace('#include <opaque_fragment>', 'gl_FragColor=vec4(' + value + ',1.);');
        };
        return mat;
      }
      const passes = [0, 1, 2].map(pass => [material(bark, pass), material(sprays, pass)]);
      const names = crowns.map(([key]) => key).filter(key => key.startsWith('flora/'));
      const views = 8, tile = 168, border = 8;
      const columns = south ? 8 : 12, rows = Math.ceil(names.length * views / columns);
      const surfaces = passes.map((_, pass) => {
        const canvas = document.createElement('canvas'), size = pass ? tile / 2 : tile;
        canvas.width = columns * size;
        canvas.height = rows * size;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        return ctx;
      });
      const scene = new T.Scene();
      const spans = {};
      renderer.setSize(4 * (tile - 2 * border), 4 * (tile - 2 * border));
      for (const [index, key] of names.entries()) {
        const name = key.slice(6), [species, variant] = name.split('-');
        const geo = (south ? southern.prototype : treePrototype)(species, Number(variant));
        const [width, height] = crownDimensions[name];
        const tree = new T.Group();
        let radius = 0;
        for (const g of [geo.wood, geo.leaves]) {
          const p = g.attributes.position;
          for (let i = 0; i < p.count; i++) radius = Math.max(radius, Math.hypot(p.getX(i), p.getZ(i)));
          tree.add(new T.Mesh(g, passes[0][tree.children.length]));
        }
        // Every view has the same metre scale and the same root. Rotating
        // an asymmetric oak must never change the projection of its trunk.
        radius *= 1.01;
        diameter.value = radius * 2;
        spans[key] = Number((diameter.value / width).toFixed(5));
        const camera = new T.OrthographicCamera(-radius, radius, height, 0, .01, 50);
        camera.position.z = 25;
        scene.add(tree);
        for (let turn = 0; turn < views; turn++) {
          tree.rotation.y = -2 * Math.PI * turn / views;
          const tileIndex = index * views + turn;
          passes.forEach((materials, pass) => {
            tree.children.forEach((mesh, i) => { mesh.material = materials[i]; });
            renderer.outputColorSpace = pass ? T.LinearSRGBColorSpace : T.SRGBColorSpace;
            renderer.render(scene, camera);
            const size = pass ? tile / 2 : tile, edge = pass ? border / 2 : border;
            surfaces[pass].drawImage(renderer.domElement,
              tileIndex % columns * size + edge, Math.floor(tileIndex / columns) * size + edge,
              size - 2 * edge, size - 2 * edge);
          });
        }
        scene.remove(tree);
        geo.wood.dispose();
        geo.leaves.dispose();
      }
      renderer.dispose();
      return {
        images: surfaces.map(ctx => ctx.canvas.toDataURL('image/png').split(',')[1]),
        layout: { views, tile, border, columns, rows, spans },
      };
    }, south);
    const folder = out + (south ? '/southern' : '/northern');
    await mkdir(folder, { recursive: true });
    for (const [i, name] of ['colour', 'normal', 'depth'].entries())
      await writeFile(folder + '/' + name + '.png', Buffer.from(images[i], 'base64'));
    await writeFile(folder + '/layout.json', JSON.stringify(layout, null, 2));
  }
} finally {
  await browser.close();
}
