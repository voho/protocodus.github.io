/* Loads the few files there are and stands the whole place up, once for each
   size of hill that is asked for. */
import * as THREE from 'three';
import { parseGlb } from '../../alpen/js/glb.js';
import { prepareShaders, makeNoise, noiseMap, createSky, air } from './light.js';
import { createTerrain, buildVillage } from './terrain.js';
import { buildHill } from './hill.js';
import { buildForest } from './forest.js';
import { buildProps } from './props.js';
import { HILL, INRUN, inrunAt, hillHalf } from './model.js';

const here = (path) => new URL(path, import.meta.url).href;
const get = (path, as) => fetch(here(path)).then((r) => {
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r[as]();
});

/* The picture a GLB carries inside it: Alpen's reader leaves textures alone. */
async function glbPicture(buffer) {
  const length = new DataView(buffer).getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, length)));
  const image = json.images[0], { byteOffset = 0, byteLength } = json.bufferViews[image.bufferView];
  const bytes = new Uint8Array(buffer, 20 + length + 8 + byteOffset, byteLength);
  const map = new THREE.Texture(await createImageBitmap(new Blob([bytes], { type: image.mimeType })));
  map.flipY = false;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

export async function loadWorld(renderer, scene, progress, hour) {
  let done = 0;
  const textures = new THREE.TextureLoader();
  const jobs = [
    get('../../alpen/assets/models/nature/alpine-trees.glb', 'arrayBuffer'),
    // The people are Alpenslide's: one athlete, twelve spectators.
    get('../../alpenslide/data/rider.glb', 'arrayBuffer'), get('../../alpenslide/data/crowd.glb', 'arrayBuffer'), get('../../alpenslide/data/jumper.glb', 'arrayBuffer'),
    // What stands round the hill: Alpenslide's venue, Alpen's hut and snow gun.
    get('../../alpenslide/data/venue.glb', 'arrayBuffer'), get('../../alpen/assets/models/huts/mountain-hut.glb', 'arrayBuffer'), get('../../alpen/assets/models/resort/lift.glb', 'arrayBuffer'),
    get('../../alpen/assets/models/nature/alpine-boulders.glb', 'arrayBuffer'),
    ...['../../alpen/assets/textures/tree/alpine-sprigs.webp', '../../alpen/assets/textures/tree/alpine-impostors.webp']
      .map((path) => textures.loadAsync(here(path))),
  ];
  jobs.forEach((job) => job.then(() => progress(++done / jobs.length * 0.5), () => {}));
  const [treeModels, riderModel, people, jumperModel, venue, hut, lift, boulders, sprigs, photos] = await Promise.all(jobs);
  const props = { venue: parseGlb(venue), hut: parseGlb(hut), lift: parseGlb(lift), rocks: parseGlb(boulders), rockMap: await glbPicture(boulders) };
  const pause = () => new Promise(requestAnimationFrame);

  prepareShaders();
  noiseMap.value = makeNoise();
  const sky = createSky(renderer, scene);
  const trees = parseGlb(treeModels), crowd = parseGlb(people);
  const world = { sky, // the helmet is the slider's, the body a ski jumper's build of the same athlete
    rider: { ...parseGlb(riderModel), ...parseGlb(jumperModel) }, hill: null, forest: null, land: [], hour: sky.set(hour) };
  let built = [];

  /* Another hour of the day: the sky and the light, then whatever is lit by hand. */
  world.light = (name) => {
    world.hour = sky.set(name);
    world.stand();
    world.hill.light(world.hour);
    world.village.userData.light(world.hour);
    world.props.light(world.hour);
  };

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
    const s = HILL.scale;
    world.stand = () => sky.stand([230 * s, -70 * s, 0], Math.max(1, s));
    world.stand();
    air.uVenue.value.set(inrunAt(INRUN.top).x - 10, HILL.end + 30, hillHalf(HILL.end) + 24, air.uVenue.value.w);

    const terrain = createTerrain();
    scene.add(terrain.group);
    await step(0.65);
    world.hill = buildHill(crowd);
    world.hill.light(world.hour);
    const village = world.village = buildVillage();
    village.userData.light(world.hour);
    world.props = buildProps(props);
    world.props.light(world.hour);
    scene.add(world.props.group);
    scene.add(world.hill.group, village);
    await step(0.8);
    world.forest = buildForest(terrain.trees, trees, sprigs, photos);
    scene.add(world.forest.group);
    await step(0.9);
    built = [terrain.group, world.hill.group, village, world.forest.group, world.props.group];
    // The land throws shadows only in the standing map: see main.js.
    world.land = [];
    terrain.group.traverse((o) => { if (o.isMesh) world.land.push(o); });
    world.land.push(...world.forest.cards);
  };
  await world.build((part) => { progress(part); return pause(); });
  return world;
}
