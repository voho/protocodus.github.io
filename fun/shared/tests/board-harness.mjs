// Build a real board with real geometry; only the renderer, the canvas that
// labels are drawn on and the clock are stand-ins.
import { registerHooks } from 'node:module';
import * as THREE from '../../../assets/vendor/three/three.module.min.js';

// The page resolves `three` with an import map; do the same here.
const three = new URL('../../../assets/vendor/three/three.module.min.js', import.meta.url).href;
registerHooks({ resolve: (name, context, next) => (name === 'three' ? { url: three, format: 'module', shortCircuit: true } : next(name, context)) });

const drawing = new Proxy({}, {
  get: (target, name) => (name in target ? target[name] : name === 'measureText' ? () => ({ width: 20, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 20 }) : () => drawing),
  set: (target, name, value) => { target[name] = value; return true; },
});
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => drawing }) };
// Delayed effects are only counted; nothing here waits for real time.
const timers = new Set();
globalThis.setTimeout = () => { const timer = {}; timers.add(timer); return timer; };
globalThis.clearTimeout = (timer) => timers.delete(timer);

export async function boardHarness(game) {
  const { createBoard } = await import(`../../${game}/js/board.js`);
  const listeners = new Set(), scene = new THREE.Scene();
  const counts = { shadows: 0, wakes: 0, materials: 0 };
  const stage = {
    scene, time: 0, reduced: false,
    material(options) { counts.materials++; return new THREE.MeshPhysicalMaterial(options); },
    frame() {}, wake() { counts.wakes++; }, pulse() {}, kick() {}, flash() {}, afterRender(job) { job(); },
    invalidateShadows() { counts.shadows++; },
    onFrame(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
  const fx = Object.fromEntries(['confetti', 'sparks', 'dust'].map((name) => [name, { alive: false, update() {}, burst() {} }]));
  const advance = (seconds) => {
    for (let i = 0; i < seconds * 60; i++) {
      stage.time += 1 / 60;
      for (const listener of [...listeners]) listener(1 / 60, stage.time);
    }
  };
  return { THREE, createBoard, stage, scene, fx, counts, listeners, timers, advance };
}
