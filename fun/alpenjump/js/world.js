/* Loads the few files there are and stands the whole place up, once for each
   size of hill that is asked for. */
import * as THREE from 'three';
import { parseGlb } from '../../alpen/js/glb.js';
import { prepareShaders, makeNoise, noiseMap, createSky } from './light.js';
import { createTerrain, buildVillage } from './terrain.js';
import { buildHill } from './hill.js';
import { buildForest } from './forest.js';
import { HILL } from './model.js';

const here = (path) => new URL(path, import.meta.url).href;
const get = (path, as) => fetch(here(path)).then((r) => {
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r[as]();
});

// Behind the jumper's right shoulder, so that their own shadow runs down the
// hill ahead of them on the left and closes in as the snow comes up.
const SUN = [-0.40, 0.66, 0.64];

export async function loadWorld(renderer, scene, progress) {
  let done = 0;
  const textures = new THREE.TextureLoader();
  const jobs = [
    get('../../alpen/assets/models/nature/alpine-trees.glb', 'arrayBuffer'),
    // The people are Alpenslide's: one athlete, twelve spectators.
    get('../../alpenslide/data/rider.glb', 'arrayBuffer'), get('../../alpenslide/data/crowd.glb', 'arrayBuffer'), get('../../alpenslide/data/jumper.glb', 'arrayBuffer'),
    ...['../../alpen/assets/textures/tree/alpine-sprigs.webp', '../../alpen/assets/textures/tree/alpine-impostors.webp']
      .map((path) => textures.loadAsync(here(path))),
  ];
  jobs.forEach((job) => job.then(() => progress(++done / jobs.length * 0.5), () => {}));
  const [treeModels, riderModel, people, jumperModel, sprigs, photos] = await Promise.all(jobs);
  const pause = () => new Promise(requestAnimationFrame);

  prepareShaders();
  noiseMap.value = makeNoise();
  const sky = createSky(renderer, scene, SUN, [230, -70, 0]);
  const trees = parseGlb(treeModels), crowd = parseGlb(people);
  const world = { sky, // the helmet is the slider's, the body a ski jumper's build of the same athlete
    rider: { ...parseGlb(riderModel), ...parseGlb(jumperModel) }, hill: null, forest: null, land: [] };
  let built = [];

  /* Stands up the ground, the hill and the forest for the size the model is
     set to, in place of the ones before. */
  world.build = async (step = () => {}) => {
    for (const group of built) {
      scene.remove(group);
      group.traverse((o) => {
        if (!o.isMesh && !o.isPoints) return;
        o.geometry.dispose();
        for (const m of [o.material, o.customDepthMaterial].flat()) {
          if (m?.map?.isCanvasTexture) m.map.dispose();   // signs and boards; the tree pictures are kept
          m?.dispose();
        }
      });
    }
    const s = HILL.scale, k = Math.max(1, s), middle = [230 * s, -70 * s, 0];
    Object.assign(sky.wide.shadow.camera, { left: -440 * k, right: 440 * k, top: 330 * k, bottom: -330 * k, far: 1700 * k });
    sky.wide.shadow.camera.updateProjectionMatrix();
    sky.wide.position.fromArray(middle).addScaledVector(new THREE.Vector3(...SUN).normalize(), 850 * k);
    sky.wide.target.position.fromArray(middle);

    const terrain = createTerrain();
    scene.add(terrain.group);
    await step(0.65);
    world.hill = buildHill(crowd);
    const village = buildVillage();
    scene.add(world.hill.group, village);
    await step(0.8);
    world.forest = buildForest(terrain.trees, trees, sprigs, photos);
    scene.add(world.forest.group);
    await step(0.9);
    built = [terrain.group, world.hill.group, village, world.forest.group];
    // The land throws shadows only in the standing map: see main.js.
    world.land = [];
    terrain.group.traverse((o) => { if (o.isMesh) world.land.push(o); });
    world.land.push(...world.forest.cards);
  };
  await world.build((part) => { progress(part); return pause(); });
  return world;
}
