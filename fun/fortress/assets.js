// The first siege waits only for what it shows. The other realms, the music and
// the weather recordings follow while the player aims, then stay in memory for
// the whole session, so later fortresses never wait for the network.
import { THEMES } from './simulation.js';

async function readImage(name) {
  const image = new Image();
  image.alt = '';
  image.decoding = 'async';
  image.src = new URL('./assets/' + name + '.webp', import.meta.url).href;
  await image.decode();
  return image;
}

function createLandscapes(prepareSky) {
  const pixels = Math.max(innerWidth, screen.width) * (devicePixelRatio || 1);
  const fineDesktop = matchMedia('(pointer: fine)').matches && innerWidth >= 1280;
  const highDetail = pixels > 1600 || fineDesktop;
  const pending = [], painted = [];
  function read(index) {
    const { id } = THEMES[index];
    return pending[index] ??= (highDetail ? readImage(id + '-4k').catch(() => readImage(id)) : readImage(id))
      .catch((error) => { pending[index] = undefined; throw error; });
  }
  return {
    get: (index) => painted[index],
    async load(index) {
      if (painted[index]) return;
      const spare = painted.find(Boolean);
      // Offline before this realm arrived: fight under a sky that is here.
      const image = spare ? await read(index).catch(() => null) : await read(index);
      if (image) await prepareSky(image);
      painted[index] = image ?? spare;
    },
    async loadRest() {
      for (const index of THEMES.keys()) await read(index).catch(() => {});
    },
  };
}

export async function prepareAssets(audio, music, camera, firstTheme, prepareArt, onProgress) {
  const landscapes = createLandscapes(camera.prepareSky);
  const tasks = [
    landscapes.load(firstTheme),
    prepareArt(),
    audio.prepare(),
    Promise.all([document.fonts.load('700 1em Cinzel'), document.fonts.load('500 1em Inter')]),
    ...Array.from(document.querySelectorAll('.ammo-art, .crest, img.stat-art'), (image) => image.decode()),
  ];
  let completed = 0;
  await Promise.all(tasks.map((task) => task.then(() => onProgress(++completed, tasks.length))));
  return {
    ...landscapes,
    loadRest: () => Promise.all([landscapes.loadRest(), music.prepare(), audio.prepareWeather()]),
  };
}
