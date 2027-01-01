/* Sticker pictures: a scene of every world to put the earned stickers on.
   Where they were left is kept in the browser. */
import { WORLDS } from './journey.js';
import { THEMES } from './themes.js';
import { STICKERS, picture } from './album.js';

const KEY = 'puzzle-pictures', MOST = 40, SMALL = 0.5, BIG = 2.5;
// The side of a sticker as a share of the scene's width, as in puzzles.css.
const SIDE = 0.15;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/* The pictures that make sense, by world: lists of { id, x, y, size, turn,
   flip }, with x and y as shares of the scene. */
export function readPictures(storage = globalThis.localStorage) {
  let kept = {};
  try { kept = JSON.parse(storage.getItem(KEY)) || {}; } catch { /* nothing sensible stored */ }
  const sensible = (item) => STICKERS.some(({ id }) => id === item?.id) && ['x', 'y', 'size', 'turn'].every((name) => Number.isFinite(item[name]));
  return Object.fromEntries(WORLDS.map((world) => [world, (Array.isArray(kept[world]) ? kept[world] : []).filter(sensible).slice(0, MOST)]));
}

const load = async (src) => { const image = new Image(); image.src = src; await image.decode(); return image; };
/* Hand the picture over as an image: shared from a phone, a file elsewhere. */
async function save(items, world) {
  const [scene, sheet] = await Promise.all([load(`/fun/puzzles/scenes/${world}.webp`), load('/fun/puzzles/stickers.webp')]);
  const canvas = document.createElement('canvas'), pen = canvas.getContext('2d'), cell = sheet.width / 6;
  const width = canvas.width = scene.width, height = canvas.height = scene.height, side = width * SIDE;
  pen.drawImage(scene, 0, 0);
  Object.assign(pen, { shadowColor: 'rgba(0, 0, 0, 0.35)', shadowBlur: 8, shadowOffsetY: 7 });
  for (const { id, x, y, size, turn, flip } of items) {
    const at = STICKERS.findIndex((sticker) => sticker.id === id);
    pen.setTransform(1, 0, 0, 1, x * width, y * height);
    pen.rotate(turn * Math.PI / 180);
    pen.scale(flip ? -size : size, size);
    pen.drawImage(sheet, at % 6 * cell, Math.floor(at / 6) * cell, cell, cell, -side / 2, -side / 2, side, side);
  }
  const blob = await new Promise((done) => { canvas.toBlob(done, 'image/png'); });
  const file = new File([blob], `puzzle-box-${world}.png`, { type: blob.type });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return; }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

export function createPictures({ dialog, sound, storage = globalThis.localStorage }) {
  const $ = (selector) => dialog.querySelector(selector);
  const scene = $('[data-scene]'), tray = $('[data-tray]'), tools = $('[data-tools]');
  let pictures = readPictures(storage), world = WORLDS[0], chosen = null;

  const store = () => { try { storage.setItem(KEY, JSON.stringify(pictures)); } catch { /* private mode */ } };
  const nodeOf = (item) => scene.children[pictures[world].indexOf(item)];
  function place(node, { x, y, size, turn, flip }) {
    node.style.left = `${x * 100}%`;
    node.style.top = `${y * 100}%`;
    node.style.transform = `translate(-50%, -50%) rotate(${turn}deg) scale(${flip ? -size : size}, ${size})`;
  }
  function choose(item) {
    chosen = item;
    [...scene.children].forEach((node, i) => node.classList.toggle('chosen', pictures[world][i] === item));
    for (const button of tools.children) button.disabled = !item;
  }
  function add(item, fresh) {
    const node = document.createElement('button'), sticker = STICKERS.find(({ id }) => id === item.id);
    node.type = 'button';
    node.className = fresh ? 'placed fresh' : 'placed';
    node.setAttribute('aria-label', sticker.name);
    node.innerHTML = `<i class="sticker" style="${picture(sticker)}"></i>`;
    place(node, item);
    scene.append(node);
  }
  function draw() {
    $('h2').textContent = THEMES[world].label;
    scene.style.backgroundImage = `url(/fun/puzzles/scenes/${world}.webp)`;
    scene.replaceChildren();
    for (const item of pictures[world]) add(item);
    choose(null);
  }

  tray.addEventListener('click', (event) => {
    const id = event.target.closest('button')?.dataset.sticker;
    if (!id || pictures[world].length >= MOST) return;
    const item = { id, x: 0.35 + Math.random() * 0.3, y: 0.35 + Math.random() * 0.3, size: 1, turn: Math.round(Math.random() * 16 - 8), flip: false };
    pictures[world].push(item);
    add(item, true);
    choose(item);
    sound.pebble();
    store();
  });

  /* A tap makes a sticker hop: buddies call out and creatures chirp. */
  function speak({ id, x }, node) {
    const [home, kind] = id.split('-');
    sound.poke({ what: { 27: 'buddy', creature: 'creature' }[kind] || 'ground', place: x * 14 - 7, home });
    node.classList.remove('fresh', 'hop');
    node.getBoundingClientRect(); // starts the hop anew
    node.classList.add('hop');
  }

  let held = null;
  const dropBox = () => { if (held) held.box = null; };
  window.addEventListener('resize', dropBox);
  window.addEventListener('scroll', dropBox, { passive: true, capture: true });
  scene.addEventListener('pointerdown', (event) => {
    const node = event.target.closest('.placed');
    if (!node) { choose(null); return; }
    let index = -1;
    for (let i = 0; i < scene.children.length; i++) if (scene.children[i] === node) { index = i; break; }
    if (index < 0) return;
    const item = pictures[world][index], box = scene.getBoundingClientRect();
    if (!box.width || !box.height) return;
    // The one that is touched comes to the front.
    pictures[world].push(...pictures[world].splice(pictures[world].indexOf(item), 1));
    scene.append(node);
    choose(item);
    held = { id: event.pointerId, item, node, box, from: [event.clientX, event.clientY], moved: false, dx: item.x - (event.clientX - box.left) / box.width, dy: item.y - (event.clientY - box.top) / box.height };
    try {
      scene.setPointerCapture(event.pointerId);
    } catch {
      if (event.isTrusted) { held = null; return; }
    }
    event.preventDefault();
    node.focus({ preventScroll: true });
    sound.lift();
  });
  scene.addEventListener('pointermove', (event) => {
    if (held?.id !== event.pointerId) return;
    held.moved ||= Math.hypot(event.clientX - held.from[0], event.clientY - held.from[1]) > 5;
    if (!held.moved) return;
    const box = held.box || scene.getBoundingClientRect();
    if (!box.width || !box.height) return;
    held.box = box;
    const { item, node, dx, dy } = held;
    item.x = clamp((event.clientX - box.left) / box.width + dx, 0, 1);
    item.y = clamp((event.clientY - box.top) / box.height + dy, 0, 1);
    place(node, item);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) scene.addEventListener(type, (event) => {
    if (type === 'lostpointercapture' && event.target !== scene) return;
    if (held?.id !== event.pointerId) return;
    const { moved, item, node } = held;
    held = null;
    if (moved) sound.pebble(); else speak(item, node);
    store();
  });

  const CHANGES = {
    bigger: (item) => { item.size = Math.min(BIG, item.size * 1.2); },
    smaller: (item) => { item.size = Math.max(SMALL, item.size / 1.2); },
    turn: (item) => { item.turn = (item.turn + 15) % 360; },
    flip: (item) => { item.flip = !item.flip; },
  };
  function change(name) {
    if (!chosen || !name) return;
    if (name === 'remove') {
      nodeOf(chosen).remove();
      pictures[world].splice(pictures[world].indexOf(chosen), 1);
      choose(null);
      sound.lift();
    } else {
      CHANGES[name](chosen);
      place(nodeOf(chosen), chosen);
      sound.pebble();
    }
    store();
  }
  tools.addEventListener('click', (event) => change(event.target.closest('[data-change]')?.dataset.change));
  $('[data-save]').addEventListener('click', () => save(pictures[world], world).catch(() => {}));
  // Enter and Space do what a tap does.
  scene.addEventListener('click', (event) => { if (!event.detail && chosen) speak(chosen, nodeOf(chosen)); });
  scene.addEventListener('focusin', (event) => { if (!held) choose(pictures[world][[...scene.children].indexOf(event.target)] || null); });
  scene.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.03], ArrowDown: [0, 0.03] }[event.key];
    const name = { '+': 'bigger', '=': 'bigger', '-': 'smaller', r: 'turn', f: 'flip', Delete: 'remove', Backspace: 'remove' }[event.key];
    if (!chosen || (!step && !name)) return;
    event.preventDefault();
    if (name) { change(name); return; }
    chosen.x = clamp(chosen.x + step[0], 0, 1);
    chosen.y = clamp(chosen.y + step[1], 0, 1);
    place(nodeOf(chosen), chosen);
    store();
  });
  for (const button of dialog.querySelectorAll('[data-world-step]')) button.addEventListener('click', () => {
    world = WORLDS[(WORLDS.indexOf(world) + Number(button.dataset.worldStep) + WORLDS.length) % WORLDS.length];
    draw();
  });

  return {
    /* `earned` tells which stickers the player has. */
    open(at, earned) {
      if (WORLDS.includes(at)) world = at;
      const own = STICKERS.filter(({ id }) => earned(id));
      tray.innerHTML = own.length
        ? own.map((sticker) => `<button type="button" data-sticker="${sticker.id}" aria-label="Add: ${sticker.name}"><i class="sticker" style="${picture(sticker)}"></i></button>`).join('')
        : '<p>Solve a few boards to earn your first stickers.</p>';
      draw();
      dialog.showModal();
    },
  };
}
