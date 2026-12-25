// Run against a local static server, e.g. node scripts/rally/bake-crowns.mjs http://localhost:8000 [southern]
// Draws every modelled tree from the side for its distant card. Run pack-canopies.py after it.
import { writeFile, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const origin = process.argv[2];
if (!origin) throw new Error('Pass the address of the local site.');
const southern = process.argv[3] === 'southern';
const root = new URL('../../fun/rally/world/flora/', import.meta.url), flora = southern ? new URL('southern/', root) : root;
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const address = new URL('/fun/rally/crown-bake', origin).href;
  await page.route(address, route => route.fulfill({
    contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"three":"/assets/vendor/three/three.module.min.js"}}</script>',
  }));
  await page.goto(address);
  const { images, normals, dimensions } = await page.evaluate(async (southern) => {
    const T = await import('three');
    const { speciesNames, treePrototype, treeMaterials } = await import('./world/flora/trees.js');
    const trees = [];
    if (southern) {
      const { southern: flora } = await import('./world/flora/southern/index.js');
      for (const species of flora.species) for (const variant of [0, 1]) trees.push({ name: species + '-' + variant, geo: flora.prototype(species, variant), turn: 0.4 });
    } else {
      const turns = { oak: 0.7, beech: -0.8, pine: 0.2, spruce: -0.7, hazel: 0.4, willow: -0.3 };
      for (const species of Object.keys(turns)) for (let variant = 0; variant < (speciesNames.includes(species) ? 3 : 2); variant++)
        trees.push({ name: species + '-' + variant, geo: treePrototype(species, variant), turn: turns[species] });
    }
    const crowns = southern ? trees.map(({ name }) => ['flora/' + name]) : (await import('./world/flora/crown-atlas.js')).crowns;
    const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    const manager = new T.LoadingManager();
    const loaded = new Promise(resolve => { manager.onLoad = resolve; });
    const loader = new T.TextureLoader(manager);
    const materials = treeMaterials((name, clamp) => {
      const texture = loader.load('./world/' + name + '.webp');
      texture.colorSpace = T.SRGBColorSpace;
      if (!clamp) texture.wrapS = texture.wrapT = T.RepeatWrapping;
      return texture;
    }, southern ? 'flora/southern/sprays' : undefined);
    // As in the game: the leaves face out of the crown on both sides.
    materials.foliage.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal *= faceDirection;');
    };
    materials.foliage.alphaToCoverage = false;
    await loaded;
    const scene = new T.Scene();
    scene.add(new T.HemisphereLight(0xfffcf4, 0x858a6f, 1.38));
    const sun = new T.DirectionalLight(0xfff4df, 1.25);
    sun.position.set(-3, 5, 4);
    scene.add(sun);
    // The tiles of the scanned trees stay as they are.
    const sheet = document.createElement('canvas'), tiles = sheet.getContext('2d'), columns = southern ? 4 : 6;
    if (southern) [sheet.width, sheet.height] = [768, 384];
    else {
      const kept = new Image();
      kept.src = './world/flora/crown-normals.webp';
      await kept.decode();
      [sheet.width, sheet.height] = [kept.width, kept.height];
      tiles.drawImage(kept, 0, 0);
    }
    tiles.imageSmoothingQuality = 'high';
    const dimensions = {}, images = {};
    for (const { name, geo, turn } of trees) {
      const tree = new T.Group();
      const wood = new T.Mesh(geo.wood, materials.bark);
      const leaves = new T.Mesh(geo.leaves, materials.foliage);
      tree.add(wood, leaves);
      tree.rotation.y = turn;
      scene.add(tree);
      const box = new T.Box3().setFromObject(tree, true);
      const width = 2.02 * Math.max(-box.min.x, box.max.x);
      const height = box.max.y * 1.01;
      dimensions[name] = [width, height].map(n => Number(n.toFixed(4)));
      // Drawn four times as large, so that the alpha tells how much of a pixel is covered.
      const w = Math.round(640 * Math.min(1, width / height)), h = Math.round(640 * Math.min(1, height / width));
      renderer.setSize(w * 4, h * 4);
      const camera = new T.OrthographicCamera(-width / 2, width / 2, height, 0, 0.01, 40);
      camera.position.z = 20;
      for (const pass of [0, 1]) {
        if (pass === 1) {
          // Encode a volume normal, with the actual visible sprays supplying
          // local detail. Diffuse, normal and alpha share the same projection.
          for (const mesh of tree.children) {
            const mat = new T.MeshBasicMaterial({
              map: mesh === leaves ? materials.foliage.map : null,
              alphaTest: mesh === leaves ? 0.42 : 0,
              side: T.DoubleSide,
            });
            mat.onBeforeCompile = shader => {
              shader.uniforms.crownSize = { value: new T.Vector2(width, height) };
              const varyings = 'varying vec3 crownPoint, sprayNormal;';
              shader.vertexShader = shader.vertexShader
                .replace('#include <common>', '#include <common>\n' + varyings)
                .replace('#include <project_vertex>', `#include <project_vertex>
                  crownPoint = (modelMatrix * vec4(position, 1.)).xyz;
                  sprayNormal = mat3(modelMatrix) * normal;`);
              shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>', '#include <common>\nuniform vec2 crownSize;\n' + varyings)
                .replace('#include <opaque_fragment>', `
                  vec3 volume = normalize(vec3(crownPoint.x * 2. / crownSize.x,
                    (crownPoint.y / crownSize.y - .54) * 2., max(.23, crownPoint.z * 2. / crownSize.x)));
                  gl_FragColor = vec4(.5 + .5 * normalize(volume + .4 * normalize(sprayNormal)), 1.);`);
            };
            mesh.material = mat;
          }
        }
        renderer.outputColorSpace = pass ? T.LinearSRGBColorSpace : T.SRGBColorSpace;
        renderer.setClearColor(pass ? new T.Color(0.5, 0.5, 1) : 0, pass);
        renderer.render(scene, camera);
        if (pass) {
          const index = crowns.findIndex(([key]) => key === 'flora/' + name), x = (index % columns) * 192, y = Math.floor(index / columns) * 192;
          tiles.fillStyle = '#8080ff';
          tiles.fillRect(x, y, 192, 192);
          tiles.drawImage(renderer.domElement, x + 2, y + 2, 188, 188);
        } else {
          const canvas = document.createElement('canvas');
          [canvas.width, canvas.height] = [w, h];
          const ctx = canvas.getContext('2d');
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(renderer.domElement, 0, 0, w, h);
          images[name] = canvas.toDataURL('image/webp', 0.97).split(',')[1];
        }
      }
      for (const mesh of tree.children) {
        mesh.material.dispose();
        mesh.geometry.dispose();
      }
      scene.remove(tree);
    }
    return { dimensions, images, normals: sheet.toDataURL('image/webp', 0.95).split(',')[1] };
  }, southern);
  for (const [name, image] of Object.entries(images)) await writeFile(new URL(name + '.webp', flora), Buffer.from(image, 'base64'));
  await writeFile(new URL('crown-normals.webp', flora), Buffer.from(normals, 'base64'));
  const sizes = new URL('impostors.js', root);
  let source = await readFile(sizes, 'utf8');
  for (const [name, dimensionsForTree] of Object.entries(dimensions)) {
    const line = "  '" + name + "': [" + dimensionsForTree.join(', ') + "],";
    const entry = new RegExp("  '" + name + "': [^\n]+,");
    if (!entry.test(source)) throw new Error('Missing crown dimensions for ' + name);
    source = source.replace(entry, line);
  }
  await writeFile(sizes, source);
} finally {
  await browser.close();
}
