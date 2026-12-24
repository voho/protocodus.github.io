// Prints the garage's pictures of the cars, on a transparent ground.
// Run against a local static server, e.g. node scripts/rally/shoot-cars.mjs http://localhost:8000
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.goto(new URL('/fun/rally/', process.argv[2]).href);
const pictures = await page.evaluate(async () => {
  const [THREE, { buildCarAsync, studioLight }, { CARS }] = await Promise.all(
    ['three', new URL('./cars.js', location.href).href, new URL('./garage.js', location.href).href].map((module) => import(module)),
  );
  const width = 864, height = 470;
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setSize(width * 2, height * 2);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(14.5, width / height, 0.5, 40);
  scene.environment = studioLight();
  camera.position.set(0, 2.9, 10.6);
  camera.lookAt(0, 0.6, 0);
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(4, 7).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    transparent: true,
    vertexShader: 'varying vec2 at; void main() { at = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec2 at; void main() {
      vec2 beside = abs(at) - vec2(.62, 1.75);
      gl_FragColor = vec4(.02, .03, .04, .8 * smoothstep(.65, -.45, length(max(beside, 0.)) + min(max(beside.x, beside.y), 0.)));
    }`,
  }));
  const paper = Object.assign(document.createElement('canvas'), { width, height }), ctx = paper.getContext('2d'), out = {};
  ctx.imageSmoothingQuality = 'high';
  for (const car of CARS) {
    const model = await buildCarAsync(car, { studio: true });
    model.group.add(shade);
    model.group.rotation.y = Math.PI + 0.76;
    scene.add(model.group);
    renderer.render(scene, camera);
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(renderer.domElement, 0, 0, width, height);
    out[car.id] = paper.toDataURL('image/webp', 0.86).split(',')[1];
    model.group.remove(shade);
    model.dispose();
  }
  return out;
});
for (const [id, data] of Object.entries(pictures))
  await writeFile(new URL(`../../fun/rally/cars/${id}.webp`, import.meta.url), Buffer.from(data, 'base64'));
await browser.close();
