/* People who stand and watch: the dressed spectators Alpenslide built
   (`fun/alpenslide/data/crowd.glb`; its CREDITS.md: MakeHuman bodies, CC0).
   One file for both games rather than a megabyte copied. The crowd at a
   kicker (bigair.js) and the guests on a hut's terrace (huts.js) are these.

   The file says what each vertex is (`_PART`: jacket, trousers, boots, skin,
   hat, gloves, scarf, hair, glasses, bobble, brass, black, white) and how
   open to the sky it is (`_AO`). Each figure gets its own coat, hat and scarf
   here, baked into vertex colours with the occlusion, so it draws with the
   plain vertex-coloured cloth everything else on the hill uses. */

import { parseGlb } from './glb.js';
import { track } from './loading.js';

const CROWD_GLB = new URL('../../alpenslide/data/crowd.glb', import.meta.url).href;

let poses = null;

/* Resolves to { name: node } for the near-detail figures, or to null when
   the file does not come: whoever asked keeps what they were drawing. */
export function spectators() {
  poses ??= track((typeof fetch === 'function'
    ? fetch(CROWD_GLB).then((res) => (res.ok ? res.arrayBuffer()
      : Promise.reject(new Error(`${CROWD_GLB} ${res.status}`))))
    : Promise.reject(new Error('no fetch')))
    .then((buffer) => {
      const near = Object.entries(parseGlb(buffer)).filter(([name]) => !name.endsWith('-far'));
      if (!near.length) throw new Error('no spectators in the file');
      return Object.fromEntries(near);
    })
    .catch((err) => {
      console.warn('Alpen: no modelled spectators —', err?.message ?? err);
      return null;
    }));
  return poses;
}

// Coat, hat, scarf
const COATS = [
  ['#c92f49', '#f2b632', '#23303f'], ['#1f7fb5', '#f4efe6', '#d9542c'], ['#e8962a', '#2f3d49', '#7e1c33'],
  ['#3a8f66', '#f07b3a', '#e8e2d4'], ['#6d4aa3', '#3fb6b0', '#d9b8e8'], ['#2c3442', '#e0c23c', '#b3152b'],
  ['#ece7dd', '#b3152b', '#1d3f73'], ['#7c8fa6', '#22262b', '#e0a021'], ['#5a2a5c', '#e8e4da', '#2c6e5a'],
  ['#b3152b', '#22262b', '#ece7dd'], ['#1d3f73', '#e0a021', '#c9542c'], ['#2c6e5a', '#ece7dd', '#e8962a'],
];
const SKIN = ['#d9a282', '#e2ae8d', '#c68a66', '#8a5a40'];
const HAIR = ['#7a5a2a', '#2a1a10', '#0e0d0c'];

/* One figure, 1.7 to 1.9 m, feet on y = 0, facing +z; `k` picks its colours. */
export function spectatorGeometry(THREE, node, k) {
  const { attributes: from, index } = node.prims[0];
  const [coat, hat, scarf] = COATS[k % COATS.length];
  const inks = [coat, k % 3 === 1 ? '#1d2b45' : '#23262c', '#3a2a20', SKIN[k % SKIN.length], hat, '#15181d',
    scarf, HAIR[k % HAIR.length], '#0b0c0e', k % 2 ? '#f4efe6' : hat, '#b08a3a', '#0e1013', '#e8e4da']
    .map((hex) => new THREE.Color(hex));
  const count = from._PART.length;
  const color = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const ink = inks[Math.min(inks.length - 1, Math.round(from._PART[i]))];
    const open = 0.45 + 0.55 * from._AO[i];
    color.set([ink.r * open, ink.g * open, ink.b * open], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(from.POSITION, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(from.NORMAL, 3));
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}
