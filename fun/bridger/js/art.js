// One decoded drawable per painting. Keeping ImageBitmaps alive lets every
// world reuse its pixels without relying on the browser's decoded-image cache.
const images = new Map();
const loading = new Map();
const people = ['foreman', 'engineer', 'boy', 'girl', 'neighbour', 'teacher', 'grandpa', 'driver'].map(name => `person-${name}`);
const vehicleLayers = ['car', 'car-blue', 'car-yellow', 'bus', 'rocket', 'truck', 'loco', 'wagon', 'wheel-road', 'wheel-rail', 'cyclist'];

export const image = name => images.get(name);
export const ready = img => Boolean(img?.width);

async function decode(blob) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(blob); } catch { /* Try the browser's image decoder. */ }
  }
  const img = new Image();
  const url = URL.createObjectURL(blob);
  try {
    img.src = url;
    await img.decode();
    return img;
  } finally { URL.revokeObjectURL(url); }
}

async function load(name) {
  const url = new URL(`../assets/${name}.webp`, import.meta.url);
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Could not load ${name} (${response.status})`);
      const bitmap = await decode(await response.blob());
      images.set(name, bitmap);
      return;
    } catch (error) {
      if (attempt || !navigator.onLine) throw error;
      await new Promise(resolve => setTimeout(resolve, 300));
    }
  }
}

/* `progress` hears the share of finished files, from 0 to 1. */
export function preloadArt(themes, progress) {
  const names = new Set([...vehicleLayers, ...people, ...themes.flatMap(theme => [theme.sky, theme.rock])]);
  let done = 0;
  return Promise.all([...names].map(async name => {
    if (!images.has(name)) {
      if (!loading.has(name)) loading.set(name, load(name).finally(() => loading.delete(name)));
      await loading.get(name);
    }
    progress?.(++done / names.size);
  }));
}
