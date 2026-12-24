/* THE SNOW: SNOW LIT BY LIGHT THAT GOES THROUGH IT.

   A bump map says which way a surface leans, and leaning is most of what
   makes stone look like stone. It is almost none of what makes snow look like
   snow. Sunlight that lands on snow goes in: it wanders a few centimetres
   between the grains and comes out somewhere else, so a clump glows on its
   dark side, a pit is lit from its walls, and only a low sun drags a shadow
   the light inside cannot fill. No formula at one pixel has that in it,
   because the answer is always somewhere else on the surface.

   So the surface is lit as a whole, off to one side. Six height fields
   (tools/textures/snowpack.py) are four kinds of snow a metre and a half
   across and two surfaces twenty metres across. Whenever the sun has moved a
   third of a degree they are lit again: `expose` finds what each point gets
   straight from the sun, marching towards it through the relief for whatever
   stands in the way, and `scatter` lets that light spread, each kind of snow
   by its own distance. What is left is a tile of how bright every point of
   the snow is under this sun, against flat snow under the same one, with the
   shadows and the glow already in it, and its mip levels fall to exactly one.

   All four kinds share one texture, a channel each, so the mountain reads
   any mixture of them with one fetch, and the mixing is only arithmetic. */

export const SNOWPACK_URL = new URL('../assets/textures/snow/snowpack.webp', import.meta.url).href;

/* Metres across a tile and from the bottom of its byte to the top: SCALE and
   the sizes in snowpack.py. */
export const SNOW_TILES = {
  fine: { size: 512, metres: 1.5, rise: [0.024, 0.016, 0.010, 0.055] },
  wide: { size: 1024, metres: 20, rise: [0.42, 0.10, 0, 0] },
  // What a lit texel is multiplied by: the brightest snow it can hold
  range: 2.5,
};

/* How the run lies under the tiles, which are flat: tipped down the hill by
   about the pitch it keeps. */
const LEAN = 0.28;
/* The sun crosses this sky in a minute and a half. What shows of that is the
   shadows' tips moving, so the snow is lit again when those have gone this
   share of their own length: often at sundown, seldom at noon. */
const MOVED = 0.04;

const VERT = `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const UNPACK = `
  uniform sampler2D uFrom; uniform float uWide;
  varying vec2 vUv;
  float cell(vec2 at, vec2 size) {
    return textureLod(uFrom, (at + clamp(vUv * size, 0.5, size.x - 0.5)) / vec2(2048.0, 1536.0), 0.0).r;
  }
  void main() {
    gl_FragColor = uWide > 0.5
      ? vec4(cell(vec2(0.0), vec2(1024.0)), cell(vec2(1024.0, 0.0), vec2(1024.0)), 0.5, 0.5)
      : vec4(cell(vec2(0.0, 1024.0), vec2(512.0)), cell(vec2(512.0, 1024.0), vec2(512.0)),
        cell(vec2(1024.0), vec2(512.0)), cell(vec2(1536.0, 1024.0), vec2(512.0)));
  }`;

/* Heights are in texels here, so a slope is a difference and a distance is a
   count. uSun is the sun over the tile: x across, y up, z down it. */
const EXPOSE = `
  uniform sampler2D uFrom; uniform vec4 uRise; uniform vec3 uSun; uniform float uTexel; uniform float uReach;
  varying vec2 vUv;
  void main() {
    vec4 h = textureLod(uFrom, vUv, 0.0) * uRise;
    vec4 gx = (textureLod(uFrom, vUv + vec2(uTexel, 0.0), 0.0) - textureLod(uFrom, vUv - vec2(uTexel, 0.0), 0.0)) * uRise * 0.5;
    vec4 gz = (textureLod(uFrom, vUv + vec2(0.0, uTexel), 0.0) - textureLod(uFrom, vUv - vec2(0.0, uTexel), 0.0)) * uRise * 0.5;
    vec4 facing = max(vec4(0.0), (uSun.y - gx * uSun.x - gz * uSun.z) / sqrt(1.0 + gx * gx + gz * gz));
    float level = length(uSun.xz);
    vec2 toSun = uSun.xz / level;
    float climb = uSun.y / level;
    vec4 open = vec4(1.0);
    for (int i = 1; i <= 20; i++) {
      float s = 1.0 + uReach * pow(float(i) / 20.0, 1.7);
      vec4 over = textureLod(uFrom, vUv + toSun * (s * uTexel), log2(1.0 + s * 0.06)) * uRise - h - s * climb;
      open = min(open, 1.0 - clamp(over / (0.12 * s + 0.35), 0.0, 1.0));
    }
    gl_FragColor = facing * open / (uSun.y * ${SNOW_TILES.range.toFixed(1)});
  }`;

/* The light that went in comes out nearby. A mip level is a blur that has
   been paid for; read at four corners it stops being square. uNear is what is
   left where it landed, the rest is shared over centimetres. */
const SCATTER = `
  uniform sampler2D uFrom; uniform sampler2D uRelief; uniform vec4 uNear; uniform float uTexel; uniform float uWide;
  varying vec2 vUv;
  vec4 spread(float lod) {
    float d = uTexel * exp2(lod) * 0.5;
    return 0.25 * (textureLod(uFrom, vUv + vec2(d, d), lod) + textureLod(uFrom, vUv + vec2(-d, d), lod)
      + textureLod(uFrom, vUv + vec2(d, -d), lod) + textureLod(uFrom, vUv - vec2(d, d), lod));
  }
  void main() {
    vec4 wide = 0.40 * spread(1.0) + 0.35 * spread(2.4) + 0.25 * spread(3.8);
    vec4 c = mix(wide, textureLod(uFrom, vUv, 0.0), uNear);
    c *= ${(1 / SNOW_TILES.range).toFixed(4)} / max(textureLod(uFrom, vec2(0.5), 12.0), vec4(0.05));
    if (uWide > 0.5) {
      // The wide pair leave two channels free for their own relief
      vec2 h = textureLod(uRelief, vUv, 0.0).rg;
      c.ba = 0.5 + (h - 0.5) * 0.7 + (h - textureLod(uRelief, vUv, 4.5).rg) * 1.3;
    }
    gl_FragColor = c;
  }`;

/* How a point stands to what is round it, half for level: what the sky and
   the mixing of one snow into another go by. */
const STAND = `
  uniform sampler2D uFrom;
  varying vec2 vUv;
  void main() {
    vec4 h = textureLod(uFrom, vUv, 0.0);
    gl_FragColor = 0.5 + (h - 0.5) * 0.6 + (h - textureLod(uFrom, vUv, 4.0)) * 1.2;
  }`;

export function createSnowpack(THREE, anisotropy = 1) {
  const flat = (v) => {
    const t = new THREE.DataTexture(new Uint8Array([v, v, v, v]), 1, 1, THREE.RGBAFormat);
    t.needsUpdate = true;
    return t;
  };
  const level = flat(Math.round(255 / SNOW_TILES.range));
  const half = flat(128);
  const uniforms = {
    uPackLit: { value: level },
    uPackStand: { value: half },
    uPackWide: { value: new THREE.DataTexture(new Uint8Array([102, 102, 128, 128]), 1, 1, THREE.RGBAFormat) },
  };
  uniforms.uPackWide.value.needsUpdate = true;

  const target = (size) => new THREE.WebGLRenderTarget(size, size, {
    depthBuffer: false,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    minFilter: THREE.LinearMipmapLinearFilter,
    generateMipmaps: true,
    anisotropy,
  });
  const pass = (fragmentShader, u) => new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader, uniforms: u, depthTest: false, depthWrite: false, toneMapped: false,
  });

  let atlas = null;
  let made = null;
  const sun = new THREE.Vector3();
  const litBy = new THREE.Vector3();
  let step = -1;

  const ready = new Promise((settle) => {
    new THREE.TextureLoader().load(SNOWPACK_URL, (t) => {
      t.flipY = false;
      t.colorSpace = THREE.NoColorSpace;
      t.generateMipmaps = false;
      t.minFilter = THREE.LinearFilter;
      atlas = t;
      settle();
    }, undefined, settle);
  });

  /* Everything that is made once, on the first frame that has the picture. */
  function make(draw) {
    const unpack = pass(UNPACK, { uFrom: { value: atlas }, uWide: { value: 0 } });
    const kind = (spec, near) => {
      const texel = spec.metres / spec.size;
      return {
        size: spec.size,
        raw: target(spec.size),
        bare: target(spec.size),
        lit: target(spec.size),
        rise: new THREE.Vector4().fromArray(spec.rise.map((m) => m / texel)),
        near: new THREE.Vector4().fromArray(near),
      };
    };
    // Powder is the most air and lets light the furthest; ice hardly at all
    const fine = kind(SNOW_TILES.fine, [0.30, 0.55, 0.75, 0.42]);
    const wide = kind(SNOW_TILES.wide, [0.72, 0.66, 1, 1]);
    const stand = target(fine.size);
    draw(unpack, fine.raw);
    unpack.uniforms.uWide.value = 1;
    draw(unpack, wide.raw);
    const standing = pass(STAND, { uFrom: { value: fine.raw.texture } });
    draw(standing, stand);
    unpack.dispose();
    standing.dispose();
    atlas.dispose();
    const expose = pass(EXPOSE, {
      uFrom: { value: null }, uRise: { value: null }, uSun: { value: litBy }, uTexel: { value: 0 }, uReach: { value: 0 },
    });
    const scatter = pass(SCATTER, {
      uFrom: { value: null }, uRelief: { value: null }, uNear: { value: null }, uTexel: { value: 0 }, uWide: { value: 0 },
    });
    /* One relighting, in pieces of about the same size, a piece a frame. The
       mips are the last strip's work, as they are of the whole. */
    const exposed = (k, strip, strips) => {
      const u = expose.uniforms;
      u.uFrom.value = k.raw.texture;
      u.uRise.value = k.rise;
      u.uTexel.value = 1 / k.size;
      // as far as the tallest thing on it throws a shadow, within reason
      u.uReach.value = Math.min(k.size / 5, 0.7 * Math.max(k.rise.x, k.rise.w) * Math.hypot(litBy.x, litBy.z) / litBy.y);
      draw(expose, k.bare, strip, strips);
    };
    const scattered = (k, strip, strips) => {
      const u = scatter.uniforms;
      u.uFrom.value = k.bare.texture;
      u.uRelief.value = k.raw.texture;
      u.uNear.value = k.near;
      u.uTexel.value = 1 / k.size;
      u.uWide.value = k === wide ? 1 : 0;
      draw(scatter, k.lit, strip, strips);
    };
    const strips = (work, k, n) => Array.from({ length: n }, (_, i) => () => work(k, i, n));
    made = [
      ...strips(exposed, fine, 2), ...strips(scattered, fine, 2),
      ...strips(exposed, wide, 8), ...strips(scattered, wide, 4),
    ];
    for (const work of made) work();
    uniforms.uPackLit.value = fine.lit.texture;
    uniforms.uPackStand.value = stand.texture;
    uniforms.uPackWide.value = wide.lit.texture;
  }

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const camera = new THREE.Camera();

  /* Once a frame, with the sun's direction in the world. */
  function relight(renderer, sunDir) {
    if (!atlas) return;
    if (step < 0) {
      const c = Math.cos(LEAN);
      const s = Math.sin(LEAN);
      // Under six degrees over the snow the shadows are longer than the tile
      sun.set(sunDir.x, Math.max(0.1, sunDir.y * c - sunDir.z * s), sunDir.z * c + sunDir.y * s).normalize();
      const x = sun.x / sun.y;
      const z = sun.z / sun.y;
      if (made && Math.hypot(x - litBy.x / litBy.y, z - litBy.z / litBy.y) < MOVED * (1 + Math.hypot(x, z))) return;
      litBy.copy(sun);
      step = 0;
    }
    const previous = renderer.getRenderTarget();
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    const draw = (material, to, strip = 0, strips = 1) => {
      quad.material = material;
      to.scissorTest = strips > 1;
      to.texture.generateMipmaps = strip === strips - 1;
      to.scissor.set(0, strip * to.height / strips, to.width, to.height / strips);
      renderer.setRenderTarget(to);
      renderer.render(scene, camera);
    };
    if (made) made[step++](draw);
    else {
      make(draw);
      step = made.length;
    }
    if (step === made.length) step = -1;
    renderer.setRenderTarget(previous);
    renderer.autoClear = clear;
  }

  return { uniforms, ready, relight };
}
