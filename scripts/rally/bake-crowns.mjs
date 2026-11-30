// Run against a local static server, e.g. node scripts/rally/bake-crowns.mjs http://localhost:8000
// The third canopy page contains the asymmetric growth form of each tall tree.
import { writeFile, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const origin = process.argv[2];
if (!origin) throw new Error('Pass the address of the local site.');
const flora = new URL('../../fun/rally/world/flora/', import.meta.url);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const address = new URL('/fun/rally/crown-bake', origin).href;
  await page.route(address, route => route.fulfill({
    contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"three":"/assets/vendor/three/three.module.min.js"}}</script>',
  }));
  await page.goto(address);
  const { images, dimensions } = await page.evaluate(async () => {
    const T = await import('three');
    const { speciesNames, treePrototype, treeMaterials } = await import('./world/flora/trees.js');
    const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(500, 500);
    const manager = new T.LoadingManager();
    const loaded = new Promise(resolve => { manager.onLoad = resolve; });
    const loader = new T.TextureLoader(manager);
    const materials = treeMaterials((name, clamp) => {
      const texture = loader.load('./world/' + name + '.webp');
      texture.colorSpace = T.SRGBColorSpace;
      if (!clamp) texture.wrapS = texture.wrapT = T.RepeatWrapping;
      return texture;
    });
    await loaded;
    const scene = new T.Scene();
    scene.add(new T.HemisphereLight(0xfffcf4, 0x858a6f, 1.38));
    const sun = new T.DirectionalLight(0xfff4df, 1.25);
    sun.position.set(-3, 5, 4);
    scene.add(sun);
    const pages = [1024, 512].map(size => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      return canvas;
    });
    const dimensions = {};
    for (const [index, species] of speciesNames.entries()) {
      const geo = treePrototype(species, 2);
      const tree = new T.Group();
      const wood = new T.Mesh(geo.wood, materials.bark);
      const leaves = new T.Mesh(geo.leaves, materials.foliage);
      tree.add(wood, leaves);
      tree.rotation.y = [0.7, -0.8, 0.2, -0.7][index];
      scene.add(tree);
      const box = new T.Box3().setFromObject(tree, true);
      const width = 2.02 * Math.max(-box.min.x, box.max.x);
      const height = box.max.y * 1.01;
      dimensions[species + '-2'] = [width, height].map(n => Number(n.toFixed(4)));
      const camera = new T.OrthographicCamera(-width / 2, width / 2, height, 0, 0.01, 12);
      camera.position.z = 4;
      for (const [pass, atlas] of pages.entries()) {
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
                  vec3 leaf = normalize(sprayNormal);
                  if (leaf.z < 0.) leaf = -leaf;
                  gl_FragColor = vec4(.5 + .5 * normalize(volume + .23 * leaf), 1.);`);
            };
            mesh.material = mat;
          }
        }
        renderer.outputColorSpace = pass ? T.LinearSRGBColorSpace : T.SRGBColorSpace;
        renderer.setClearColor(pass ? new T.Color(0.5, 0.5, 1) : 0, pass);
        renderer.render(scene, camera);
        const scale = atlas.width / 1024;
        const x = ((index % 2) * 512 + 6) * scale;
        const y = (Math.floor(index / 2) * 512 + 6) * scale;
        const ctx = atlas.getContext('2d');
        if (pass && index === 0) {
          ctx.fillStyle = '#8080ff';
          ctx.fillRect(0, 0, atlas.width, atlas.height);
        }
        ctx.drawImage(renderer.domElement, x, y, 500 * scale, 500 * scale);
      }
      for (const mesh of tree.children) {
        mesh.material.dispose();
        mesh.geometry.dispose();
      }
      scene.remove(tree);
    }
    return { dimensions, images: pages.map(canvas => canvas.toDataURL('image/webp', 0.97).split(',')[1]) };
  });
  for (const [i, name] of ['crowns-2.webp', 'crown-growth-normals.webp'].entries()) {
    await writeFile(new URL(name, flora), Buffer.from(images[i], 'base64'));
  }
  const sizes = new URL('impostors.js', flora);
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
