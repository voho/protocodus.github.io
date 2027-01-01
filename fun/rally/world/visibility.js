import * as THREE from 'three';

// The stage never changes, so what can be seen from each stretch of road is
// rendered once by scripts/rally/bake-visibility.mjs and stored as one bit per
// scenery cell. Driving then skips everything hidden behind hills, rocks and
// woods without testing it every frame.
const signature = 0x31535652; // "RVS1"
const header = 16;

// The bits refer to cells by position in the list. Any change to the scenery
// changes this key, and a stale table is ignored until the bake is run again.
function sceneryKey(cells) {
  let key = cells.length;
  for (const { cx, cz, r } of cells)
    for (const v of [cx, cz, r]) key = Math.imul(key ^ Math.round(v * 8), 16777619);
  return key >>> 0;
}

export async function loadVisibility(url, cells, signal) {
  const response = await fetch(url, { signal }).catch(() => null);
  if (!response?.ok) return null;
  const data = await response.arrayBuffer();
  const [mark, step, reach, key] = new Uint32Array(data, 0, header / 4);
  const width = Math.ceil(cells.length / 8);
  if (mark !== signature || key !== sceneryKey(cells) || (data.byteLength - header) % width) {
    console.warn('Rally visibility table does not match this scenery. Run scripts/rally/bake-visibility.mjs.');
    return null;
  }
  const baked = new Uint8Array(data, header),
    rows = baked.length / width,
    bits = baked.slice();
  // The chase camera trails the car and swings wide in a slide, so each
  // stretch of road also shows what the stretches before and after it see.
  for (let i = 0; i < baked.length; i++) bits[i] |= baked[i - width] | baked[i + width];
  // From some viewpoints a far house or tree covers less than a pixel of the
  // bake and drops out, then returns a little further on. On the road that
  // is a hillside that blinks, so keep whatever is seen again within 300 m.
  const gap = Math.round(300 / step);
  for (let i = 0; i < cells.length; i++) {
    const byte = i >> 3, bit = 1 << (i & 7);
    for (let row = 0, last = -1; row < rows; row++) {
      if (!(bits[row * width + byte] & bit)) continue;
      if (last >= 0 && row - last - 1 <= gap) for (let r = last + 1; r < row; r++) bits[r * width + byte] |= bit;
      last = row;
    }
  }
  return { step, reach, width, rows, bits };
}

export function packVisibility(cells, step, reach, bits) {
  const data = new Uint8Array(header + bits.length);
  new Uint32Array(data.buffer, 0, header / 4).set([signature, step, reach, sceneryKey(cells)]);
  data.set(bits, header);
  return data;
}

// Bake only. Draws the scenery in four directions from viewpoints along the
// road and asks the GPU which cells put at least one pixel on screen. Each row
// also keeps what its neighbours saw, which covers the camera positions
// between and beside the viewpoints. Returns the rows from..to; rows are ORed
// together when several pages share the work.
export async function bakeVisibility(renderer, scene, world, route, { step, size = 512, from = 0, to = Infinity }) {
  const gl = renderer.getContext(),
    cells = world.cells,
    width = Math.ceil(cells.length / 8);
  const rows = Math.floor(route.length / step) + 1;
  const bits = new Uint8Array(rows * width);
  const target = new THREE.WebGLRenderTarget(size, size);
  const camera = new THREE.PerspectiveCamera(90, 1, 0.12, 5500);
  let asked = [];
  // Leaves and grass hide things from one spot and reveal them a step to the
  // side. Only solid ground, rock and walls may count as cover.
  const foliage = new Set();
  for (const { node } of cells)
    for (const material of [node.material].flat())
      if (material.depthWrite && (material.alphaTest > 0 || material.userData.understory || node.userData.grass)) foliage.add(material);
  for (const material of foliage) material.depthWrite = false;
  cells.forEach(({ node }, i) => {
    node.onBeforeRender = () => {
      const query = gl.createQuery();
      gl.beginQuery(gl.ANY_SAMPLES_PASSED, query);
      asked.push(i, query);
    };
    node.onAfterRender = () => gl.endQuery(gl.ANY_SAMPLES_PASSED);
  });
  try {
    renderer.setRenderTarget(target);
    for (let row = Math.max(0, from); row < Math.min(rows, to); row++) {
      const p = route.sample(row * step);
      for (let turn = 0; turn < 4; turn++) {
        camera.position.set(p.x, p.y + 2.2, p.z);
        camera.rotation.set(0, p.heading + (turn * Math.PI) / 2, 0);
        camera.updateMatrixWorld();
        world.update(camera, 0, 1, true);
        renderer.render(scene, camera);
      }
      const answers = asked;
      asked = [];
      // Query results only arrive between browser tasks.
      while (!gl.getQueryParameter(answers.at(-1), gl.QUERY_RESULT_AVAILABLE))
        await new Promise((resolve) => setTimeout(resolve));
      for (let k = 0; k < answers.length; k += 2) {
        const i = answers[k];
        if (gl.getQueryParameter(answers[k + 1], gl.QUERY_RESULT))
          for (let near = Math.max(0, row - 1); near <= Math.min(rows - 1, row + 1); near++)
            bits[near * width + (i >> 3)] |= 1 << (i & 7);
        gl.deleteQuery(answers[k + 1]);
      }
    }
  } finally {
    for (const material of foliage) material.depthWrite = true;
    for (const { node } of cells) {
      delete node.onBeforeRender;
      delete node.onAfterRender;
    }
    renderer.setRenderTarget(null);
    target.dispose();
  }
  return bits;
}
