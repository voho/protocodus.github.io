/* Letters: A, L, P, E and N hanging over the mountain, one word after another.

   A freeride has no finish, so this gives every kilometre one: five letters,
   each somewhere a rider has to mean to go. The first is on the racing line.
   The rest are out at the edge of the corduroy, in the powder past it, on the
   crest of a side hit, or over the line too high to reach without a jump.
   Each pays a little; the whole word pays a lot. A letter ridden past is gone
   and the word with it, though what is left of it still pays.

   The places are a pure function of the seed (`wordAt`), the rules hold no
   picture (`createLetterRun`), and `createLetters` draws them. */

import { kickersIn } from './bigair.js';
import { onHutGround } from './huts.js';
import {
  bandWidthsAt, outsideAt, corridorHalfAt, guideAt, heightAt, nearestCenter, pipeAt, sideHitsIn,
} from './terrain.js';
import { hash2 } from './noise.js';

export const LETTERS = {
  word: 'ALPEN',
  // One after another down the hill and round again, all as long as the first
  words: ['ALPEN', 'PISTE', 'CARVE', 'FROST', 'RIDGE', 'SLOPE', 'GLIDE'],
  first: 420,            // metres down the hill to the first word's first letter
  every: 1500,           // from one word's first letter to the next word's
  gap: 190,              // between the letters of a word
  jitter: 40,
  hitAbove: 40,          // how far up or down the hill a letter moves to
  hitBelow: 90,          // stand on a side hit
  edgeIn: 2.5,           // a 'wide' one, inside the groomed edge
  powderOut: 7,          // a 'powder' one, past it
  up: 1.1,               // over the snow: the middle of a standing rider
  hopUp: 2.5,            // over the snow for a 'hop': out of reach from the ground
  reach: 2.2,            // metres to either side of the rider's middle
  reachUp: 1.1,          // and above or below it
  gone: 12,              // metres past a letter at which it has been missed
  ahead: 640,            // metres down the hill a letter is drawn from
  cueWithin: 320,        // and from which the HUD says where it is
};

const HASH = 5171;
const hits = [];
const kickers = [];
const bands = [0, 0];

const firstZ = (k) => -(LETTERS.first + k * LETTERS.every);

// Clear of a halfpipe, and of the run-in and the flight of a built kicker
function clearOfBuilt(z) {
  for (let tries = 0; tries < 12; tries++) {
    if (!pipeAt(guideAt(z), z) && !kickersIn(z - 25, z + 110, kickers).length) break;
    z -= 25;
  }
  return z;
}

/* The k-th word: what each letter is, where it hangs and how it has to be
   taken, one after another down the hill. `up` is a letter's height over the
   snow at (x, z). */
export function wordAt(k) {
  const swap = hash2(k, HASH, 2) < 0.5;
  const text = LETTERS.words[k % LETTERS.words.length];
  const word = [];
  let z = firstZ(k);
  for (let i = 0; i < LETTERS.word.length; i++) {
    if (i > 0) z -= LETTERS.gap;
    z = clearOfBuilt(z - hash2(k * 8 + i, HASH, 1) * LETTERS.jitter);
    let kind = i === 0 ? 'line' : i % 2 === 0 ? 'hop' : (i === 1) === swap ? 'powder' : 'wide';
    let x = guideAt(z);
    // A middle way of three or four has no edge to hang a letter off
    if (kind !== 'hop' && outsideAt(x, z) === null) kind = 'line';
    if (kind === 'hop') {
      // On a side hit if one is near: ridden over its crest, no jump needed
      const hit = sideHitsIn(z - LETTERS.hitBelow, z + LETTERS.hitAbove, hits)
        .find((h) => h.shape !== 'kicker');
      if (hit) {
        kind = 'hit';
        x = hit.x;
        z = hit.z;
      }
    } else if (kind !== 'line') {
      const centre = nearestCenter(x, z);
      const half = corridorHalfAt(z);
      // The roomier side of the line, or either by hash when it runs down the middle
      const lean = x - centre;
      let side = Math.abs(lean) > 2 ? -Math.sign(lean) : hash2(k * 8 + i, HASH, 3) < 0.5 ? -1 : 1;
      // Where the run has forked, the outside: the island between is the other piste's
      const outside = outsideAt(x, z);
      if (outside) side = outside;
      // A couloir has hardly any powder beside it
      if (kind === 'powder' && bandWidthsAt(z, bands)[0] < LETTERS.powderOut + 4) kind = 'wide';
      const out = kind === 'wide' ? half - LETTERS.edgeIn : half + LETTERS.powderOut;
      x = centre + side * out;
      if (onHutGround(x, z)) x = centre - side * out;
      if (onHutGround(x, z)) {
        kind = 'line';
        x = guideAt(z);
      }
    }
    word.push({ k, i, ch: text[i], kind, x, z, up: kind === 'hop' ? LETTERS.hopUp : LETTERS.up });
  }
  return word;
}

/* Where the next one is, in a few words for the HUD: "P · jump for it · 120 m".
   Left and right are the rider's, looking down the hill. */
export function letterCue(letter, z) {
  const side = letter.x < guideAt(letter.z) ? 'left' : 'right';
  const where = letter.kind === 'line' ? 'on the line'
    : letter.kind === 'hop' ? 'jump for it'
      : letter.kind === 'wide' ? `${side} edge`
        : letter.kind === 'powder' ? `powder, ${side}`
          : `side hit, ${side}`;
  return `${letter.ch} · ${where} · ${Math.max(10, Math.round((z - letter.z) / 10) * 10)} m`;
}

/* The rules, with nothing drawn. `got` and `missed` are bits, one a letter. */
export function createLetterRun() {
  // `row` is how many whole words have been taken one after another
  const run = { k: 0, letters: [], got: 0, missed: 0, words: 0, row: 0 };
  const all = (1 << LETTERS.word.length) - 1;

  function open(k) {
    run.k = k;
    run.letters = wordAt(k);
    run.got = 0;
    run.missed = 0;
  }

  // The first word that is still whole below `z`
  function reset(z) {
    let k = Math.max(0, Math.floor((-z - LETTERS.first) / LETTERS.every));
    while (wordAt(k)[0].z > z - 20) k++;
    open(k);
    run.words = 0;
    run.row = 0;
  }

  /* One step of riding from (x0, z0) to (x1, z1), with the rider's middle
     `h0` and then `h1` over the snow under it. Returns what happened, in order: { letter, got } for each letter taken or
     lost, then { word: 'ALPEN' } when the fifth of five is taken. The next word
     opens once the last letter of this one is behind. */
  function update(x0, h0, z0, x1, h1, z1, collecting = true) {
    let events = null;
    for (const letter of run.letters) {
      const bit = 1 << letter.i;
      if ((run.got | run.missed) & bit) continue;
      if (collecting && touches(letter, x0, h0, z0, x1, h1, z1)) {
        run.got |= bit;
        (events ||= []).push({ letter, got: true });
        if (run.got === all) {
          run.words++;
          run.row++;
          events.push({ word: run.letters.map((l) => l.ch).join('') });
        }
      } else if (z1 < letter.z - LETTERS.gone) {
        run.missed |= bit;
        run.row = 0;
        (events ||= []).push({ letter, got: false });
      }
    }
    if ((run.got | run.missed) === all) open(run.k + 1);
    return events;
  }

  reset(0);
  return Object.assign(run, { reset, update });
}

/* The nearest the segment comes to the letter, judged across and up apart.
   Both heights are over the snow: on a steep pitch a rider two metres up the
   hill is most of a metre higher than the foot of the letter. */
function touches(letter, x0, h0, z0, x1, h1, z1) {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((letter.x - x0) * dx + (letter.z - z0) * dz) / len2)) : 1;
  const ax = x0 + dx * t - letter.x;
  const az = z0 + dz * t - letter.z;
  if (ax * ax + az * az > LETTERS.reach * LETTERS.reach) return false;
  return Math.abs(h0 + (h1 - h0) * t - letter.up) <= LETTERS.reachUp;
}

/* ==========================================================================
   The letters themselves
   ========================================================================== */

const TILE = 2.0;          // metres across
const TILE_NEAR = 34;      // metres off at which a tile starts being drawn larger
const TILE_FAR = 3.2;
const BEAM = { width: 2.4, height: 30 };
const POP = 0.32;          // seconds a taken letter takes to burst
const MIDDLE = 0.9;        // of a standing rider, over the board

// Every letter any of the words needs, each once: a tile's place on the sheet
const GLYPHS = [...new Set(LETTERS.words.join(''))];

function tileTexture(THREE) {
  const n = GLYPHS.length;
  // Fifteen tiles in a row, drawn at three quarters so that the sheet stays
  // inside the 4096 a phone is sure to take
  const canvas = document.createElement('canvas');
  canvas.width = 192 * n;
  canvas.height = 192;
  const c = canvas.getContext('2d');
  c.scale(0.75, 0.75);
  for (let i = 0; i < n; i++) {
    const x = i * 256;
    c.fillStyle = '#fff3e2';
    c.beginPath();
    c.roundRect(x + 14, 14, 228, 228, 52);
    c.fill();
    c.fillStyle = '#ff5a2b';
    c.beginPath();
    c.roundRect(x + 30, 30, 196, 196, 38);
    c.fill();
    c.fillStyle = '#fff3e2';
    c.font = '800 168px "Avenir Next", "Segoe UI", system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(GLYPHS[i], x + 128, 138);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/* `blocked(x, z, r)` says whether a tree, a rock or a hut stands there, and
   `on` is told what the rider took: `letter(letter, run, y)` and `word(run)`. */
export function createLetters(THREE, shading, blocked, on) {
  const group = new THREE.Group();
  group.name = 'letters';
  const run = createLetterRun();
  const n = LETTERS.word.length;

  // Lit by itself, by day and by night, like the print on the big-air arch
  const map = tileTexture(THREE);
  const tileMat = shading.apply(new THREE.MeshLambertMaterial({
    map, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.8,
    alphaTest: 0.5, side: THREE.DoubleSide,
  }));
  const tiles = Array.from({ length: n }, (_, i) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(TILE, TILE), tileMat);
    mesh.visible = false;
    group.add(mesh);
    return mesh;
  });

  /* A column of light over each, so one can be picked out from three hundred
     metres up the hill: bright at the foot and in the middle, nothing at the
     top or the sides. Light, so it is added to what is behind it. */
  const beamGeo = new THREE.PlaneGeometry(BEAM.width, BEAM.height, 2, 6);
  beamGeo.translate(0, BEAM.height / 2, 0);
  {
    const p = beamGeo.attributes.position;
    const colour = new Float32Array(p.count * 3);
    for (let v = 0; v < p.count; v++) {
      const across = 1 - Math.abs(p.getX(v)) / (BEAM.width / 2);
      const up = 1 - p.getY(v) / BEAM.height;
      const glow = across * up * up;
      colour.set([glow * 1.6, glow * 0.7, glow * 0.28], v * 3);
    }
    beamGeo.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  }
  const beamMat = shading.apply(new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  }), { fog: false });
  const beams = new THREE.InstancedMesh(beamGeo, beamMat, n);
  beams.frustumCulled = false;
  beams.renderOrder = 3;
  group.add(beams);

  const slots = Array.from({ length: n }, () => ({ letter: null, y: 0, pop: 0, settled: false }));

  // A plane's corners run left, right, left, right: the tile's part of the sheet
  function print(tile, ch) {
    const uv = tile.geometry.attributes.uv;
    const cell = GLYPHS.indexOf(ch);
    for (let v = 0; v < uv.count; v++) uv.setX(v, (cell + v % 2) / GLYPHS.length);
    uv.needsUpdate = true;
  }
  const m = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const upAxis = new THREE.Vector3(0, 1, 0);
  const tint = new THREE.Color();
  let clock = 0;
  let hadPos = false;
  let px = 0;
  let ph = 0;
  let pz = 0;

  /* Off the racing line there may be a tree where the letter wants to hang.
     Brought in towards the line until there is not, once the forest there
     has been planted. */
  function settle(slot) {
    const { letter } = slot;
    slot.settled = true;
    if (letter.kind !== 'powder' && letter.kind !== 'wide') return;
    const line = guideAt(letter.z);
    for (let tries = 0; tries < 8 && blocked(letter.x, letter.z, 3.5); tries++) {
      letter.x += Math.sign(line - letter.x) * 2;
    }
    slot.y = heightAt(letter.x, letter.z) + letter.up;
  }

  function reset(z) {
    run.reset(z);
    for (const slot of slots) slot.pop = 0;
    hadPos = false;
  }

  function update(dt, rider, camera, w, playing) {
    clock = (clock + dt) % 1000;
    const x = rider.pos.x;
    const z = rider.pos.z;
    const h = rider.pos.y - heightAt(x, z) + MIDDLE;
    const events = hadPos
      ? run.update(px, ph, pz, x, h, z, playing && rider.state !== 'fall') : null;
    hadPos = true;
    px = x;
    ph = h;
    pz = z;
    if (events) {
      for (const e of events) {
        if (e.word) on.word(run, e.word);
        else if (e.got) {
          slots[e.letter.i].pop = POP;
          on.letter(e.letter, run, slots[e.letter.i].y);
        }
      }
    }

    // Seen through the weather as far as the weather lets anything be seen
    const far = Math.min(LETTERS.ahead, w.fogFar);
    for (let i = 0; i < n; i++) {
      const slot = slots[i];
      const tile = tiles[i];
      // A letter still bursting is the last word's; it finishes where it was
      if (slot.pop <= 0 && slot.letter !== run.letters[i]) {
        slot.letter = run.letters[i];
        print(tile, slot.letter.ch);
        slot.settled = false;
        slot.y = heightAt(slot.letter.x, slot.letter.z) + slot.letter.up;
      }
      const { letter } = slot;
      const ahead = z - letter.z;
      const bit = 1 << i;
      const live = slot.pop > 0 || (!((run.got | run.missed) & bit) && ahead < far);
      tile.visible = live;
      if (!live) {
        beams.setMatrixAt(i, m.makeScale(0, 0, 0));
        continue;
      }
      if (!slot.settled && ahead < 380) settle(slot);
      const bob = Math.sin(clock * 2.1 + i * 1.7) * 0.12;
      const face = Math.atan2(camera.position.x - letter.x, camera.position.z - letter.z);
      /* Drawn larger the further off it is, up to `farScale` times, so it
         is the same few dozen pixels from a hundred and fifty metres as from
         forty: at speed that is the three seconds a rider needs to go for it. */
      let size = Math.max(1, Math.min(TILE_FAR, Math.hypot(ahead, x - letter.x) / TILE_NEAR));
      let glow = Math.min(1, (far - ahead) / 120);
      if (slot.pop > 0) {
        slot.pop = Math.max(0, slot.pop - dt);
        const t = 1 - slot.pop / POP;
        size = t < 0.4 ? 1 + t * 1.5 : 1.6 * (1 - (t - 0.4) / 0.6);
        glow = 1 - t;
      }
      // Never far enough round to be read from behind
      tile.rotation.y = face + Math.sin(clock * 1.3 + i) * 0.25;
      tile.position.set(letter.x, slot.y + bob, letter.z);
      tile.scale.setScalar(size * Math.min(1, glow * 3));
      // The far tile grows about its foot, not into the snow
      tile.position.y += (size - 1) * TILE * 0.5;
      at.set(letter.x, slot.y - letter.up, letter.z);
      q.setFromAxisAngle(upAxis, face);
      beams.setMatrixAt(i, m.compose(at, q, scale.set(1, 1, 1)));
      // Fainter in full daylight on the snow's own glare, and gone by the fog
      beams.setColorAt(i, tint.setScalar(glow * (0.55 + 0.45 * w.night)));
    }
    beams.instanceMatrix.needsUpdate = true;
    if (beams.instanceColor) beams.instanceColor.needsUpdate = true;
  }

  for (let i = 0; i < n; i++) {
    beams.setMatrixAt(i, m.makeScale(0, 0, 0));
    beams.setColorAt(i, tint.setScalar(0));
  }
  return { group, run, reset, update };
}
