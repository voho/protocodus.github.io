/* Loads the files and stands the whole place up. */
import * as THREE from 'three';
import { parseGlb } from '../../alpen/js/glb.js';
import { createTrack, lipOf } from './track.js';
import { prepareShaders, makeNoise, noiseMap, snowpack, sun, createSky } from './light.js';
import { buildUndergrowth } from './undergrowth.js';
import { createGround } from './ground.js';
import { buildRun } from './ice.js';
import { buildForest } from './forest.js';
import { buildVillage } from './village.js';
import { venue as place } from './weather.js';

const here = (path) => new URL(path, import.meta.url).href;
const get = (path, as) => fetch(here(path)).then((r) => {
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r[as]();
});

export async function loadWorld(renderer, scene, progress) {
  let done = 0;
  const textures = new THREE.TextureLoader();
  const jobs = [
    get(`${place.data}track.json`, 'json'), get(`${place.data}line.json`, 'json'), get(`${place.data}world.json`, 'json'),
    get(`${place.data}near.bin`, 'arrayBuffer'), get(`${place.data}far.bin`, 'arrayBuffer'), get(`${place.data}trees.bin`, 'arrayBuffer'),
    get('../../alpen/assets/models/nature/alpine-trees.glb', 'arrayBuffer'),
    get('../data/rider.glb', 'arrayBuffer'), get('../data/crowd.glb', 'arrayBuffer'), get('../data/venue.glb', 'arrayBuffer'),
    get('../../alpen/assets/models/nature/alpine-shrubs.glb', 'arrayBuffer'), get('../../alpen/assets/models/nature/alpine-boulders.glb', 'arrayBuffer'),
    get('../../alpen/assets/models/nature/alpine-flora.glb', 'arrayBuffer'),
    ...[`${place.data}near.webp`, `${place.data}far.webp`, '../../alpen/assets/textures/tree/alpine-sprigs.webp', '../../alpen/assets/textures/tree/alpine-impostors.webp']
      .map((path) => textures.loadAsync(here(path))),
    snowpack.ready,
  ];
  jobs.forEach((job) => job.then(() => progress(++done / jobs.length * 0.7), () => {}));
  const [run, line, data, near, far, trees, treeModels, riderModel, people, venue, shrubs, rocks, flora, nearMap, farMap, sprigs, photos] = await Promise.all(jobs);

  prepareShaders();
  noiseMap.value = makeNoise();
  const track = createTrack(run);
  const sky = createSky(renderer, scene, data.sun);
  // The sun stands still over this run, so the snow is lit for it once.
  snowpack.relight(renderer, sun.value);
  const ground = createGround(data, new Int16Array(near), new Int16Array(far), nearMap, farMap);

  // How close any spot on the ground is to the run, on the ground's own grid.
  const close = new Map();
  for (let s = 0; s <= track.length; s += 2) {
    const mid = track.centre(s);
    for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) {
      const x = Math.round(mid.x / 4 + dx) * 4, z = Math.round(mid.z / 4 + dz) * 4, key = x * 10000 + z;
      const d = Math.hypot(x - mid.x, z - mid.z);
      if (!(close.get(key) < d)) close.set(key, d);
    }
  }
  ground.build((x, z) => {
    const d = close.get(x * 10000 + z);
    return d < 8.6 ? 3 : 0;
  });
  scene.add(ground.group);
  const channel = buildRun(track, line, ground.height);
  scene.add(channel);
  const land = [];
  for (const part of [ground.group, channel]) part.traverse((o) => { if (o.castShadow) land.push(o); });
  await new Promise(requestAnimationFrame);
  const village = buildVillage(data, track, ground.height, parseGlb(people), parseGlb(venue));
  scene.add(village.group, buildUndergrowth(track, ground.height, lipOf, parseGlb(shrubs), parseGlb(rocks), parseGlb(flora), village.lines));
  progress(0.8);
  await new Promise(requestAnimationFrame);
  const forest = buildForest(new Int16Array(trees), parseGlb(treeModels), sprigs, photos);
  scene.add(forest.group);
  progress(0.9);
  return { land, track, line, sky, ground, forest, village, rider: parseGlb(riderModel), lipOf };
}
