/* The creatures at the table. Each world has a crawler, whose body is the
   line drawn in Zipper, and a buddy who sits behind the board and follows
   the game. Both look up at the player, so their faces sit high on the head. */
import * as THREE from 'three';
import { createKit, clayMaterial, leaf } from './kit.js';

const flat = { shade: false };
const pair = (put) => { put(-1); put(1); };

/* Two eyes in one mesh, so a blink is one scale. They face +z and up. */
const LOOK = [0, 0.75, 0.66];
function eyes(gap, size, kit = createKit()) {
  pair((s) => {
    kit.put('orb', '#ffffff', [s * gap, 0, 0], [size, size, size], [0, 0, 0], { shade: false, glow: 0.18 });
    kit.put('orb', '#1b2233', [s * gap, LOOK[1] * size * 0.52, LOOK[2] * size * 0.52], size * 0.62, [0, 0, 0], flat);
    kit.put('bead', '#ffffff', [s * gap - size * 0.18, LOOK[1] * size * 1.04, LOOK[2] * size * 0.72], size * 0.2, [0, 0, 0], { shade: false, glow: 0.8 });
  });
  return kit.geometry();
}

/* Heads of the crawlers: about 0.3 across, facing +z. */
const HEADS = {
  jungle(k) {
    k.put('orb', '#8fdc3c', [0, 0, 0], [0.27, 0.22, 0.27], [0, 0, 0], flat);
    pair((s) => {
      k.put('tube', '#4c8f24', [s * 0.1, 0.14, -0.06], [0.018, 0.2, 0.018], [-0.5, 0, -s * 0.6], flat);
      k.put('bead', '#ffd23f', [s * 0.21, 0.3, -0.15], 0.052, [0, 0, 0], flat);
      k.put('bead', '#ff8fa8', [s * 0.19, 0.07, 0.17], [0.045, 0.035, 0.035], [0, 0, 0], flat);
    });
  },
  ocean(k) {
    k.put('orb', '#35c9ea', [0, 0, 0], [0.26, 0.21, 0.28], [0, 0, 0], flat);
    k.put(leaf(0.2, 0, 0.3), '#ff9a6b', [0, 0.17, 0.0], [0.42, 0.4, 0.3], [0, Math.PI, 0], { shade: false, sway: 0.1 });
    pair((s) => {
      k.put(leaf(0.3, 0.2, 0.1), '#ff9a6b', [s * 0.2, 0, -0.03], [0.34, 0.34, 0.22], [0, s * 2.0, 0], { shade: false, sway: 0.2 });
      k.put('bead', '#ff9db5', [s * 0.17, 0.08, 0.18], [0.042, 0.03, 0.035], [0, 0, 0], flat);
    });
  },
  arctic(k) {
    k.put('orb', '#a9dcff', [0, 0, 0], [0.26, 0.21, 0.27], [0, 0, 0], flat);
    k.put('orb', '#ff5a72', [0, 0.1, -0.1], [0.22, 0.17, 0.19], [0, 0, 0], flat);
    k.put('ring', '#ffffff', [0, 0.1, -0.05], [0.2, 0.24, 0.19], [-0.5, 0, 0], flat);
    k.put('bead', '#ffffff', [0, 0.29, -0.16], 0.075, [0, 0, 0], flat);
    pair((s) => k.put('bead', '#ff9db5', [s * 0.18, 0.05, 0.18], [0.045, 0.035, 0.035], [0, 0, 0], flat));
  },
  industrial(k) {
    k.put('tube', '#ff5a4a', [0, 0, -0.24], [0.21, 0.44, 0.21], [Math.PI / 2, 0, 0], flat);
    k.put('tube', '#ffc93c', [0, 0, 0.16], [0.225, 0.07, 0.225], [Math.PI / 2, 0, 0], flat);
    k.put('box', '#3d7be0', [0, 0.02, -0.26], [0.4, 0.27, 0.17], [0, 0, 0], flat);
    k.put('box', '#ffc93c', [0, 0.29, -0.26], [0.46, 0.05, 0.24], [0, 0, 0], flat);
    k.put('taper', '#3b4354', [0, 0.17, -0.04], [0.07, 0.17, 0.07], [Math.PI, 0, 0], flat);
    k.put('tube', '#3b4354', [0, 0.14, -0.04], [0.055, 0.18, 0.055], [0, 0, 0], flat);
  },
  volcano(k) {
    k.put('orb', '#ff6a3a', [0, 0, -0.02], [0.26, 0.21, 0.25], [0, 0, 0], flat);
    k.put('orb', '#ff9450', [0, -0.02, 0.2], [0.17, 0.12, 0.14], [0, 0, 0], flat);
    pair((s) => {
      k.put('cone', '#ffe3a0', [s * 0.14, 0.13, -0.12], [0.05, 0.2, 0.05], [-0.7, 0, -s * 0.35], flat);
      k.put('bead', '#8c2a1c', [s * 0.06, 0.075, 0.27], 0.022, [0, 0, 0], flat);
    });
    for (let i = 0; i < 3; i++) k.put('cone', '#ffd05c', [0, 0.17 - i * 0.03, -0.06 - i * 0.09], [0.035, 0.1, 0.05], [-0.5, 0, 0], { shade: false, glow: 0.4 });
  },
  moon(k) {
    k.put('orb', '#7df0a6', [0, 0, 0], [0.25, 0.21, 0.26], [0, 0, 0], flat);
    pair((s) => {
      k.put('tube', '#4fbf83', [s * 0.09, 0.15, -0.08], [0.016, 0.19, 0.016], [-0.3, 0, -s * 0.5], flat);
      k.put('bead', '#ff8be0', [s * 0.18, 0.33, -0.13], 0.055, [0, 0, 0], { shade: false, glow: 0.9 });
      k.put('bead', '#c58bff', [s * 0.18, 0.05, 0.17], [0.045, 0.035, 0.035], [0, 0, 0], flat);
    });
    k.put('hoop', '#e8ecff', [0, -0.04, 0], [0.28, 0.6, 0.28], [0, 0, 0], flat);
  },
  candy(k) {
    k.put('orb', '#fff4fb', [0, 0, 0], [0.24, 0.21, 0.26], [0, 0, 0], flat);
    k.put('orb', '#ffb3d6', [0, -0.03, 0.2], [0.14, 0.1, 0.11], [0, 0, 0], flat);
    k.put('cone', '#ffd23f', [0, 0.17, 0.02], [0.05, 0.24, 0.05], [0.25, 0, 0], { shade: false, glow: 0.4 });
    ['#ff7ab8', '#ffd23f', '#7ae5c8', '#7ab8ff'].forEach((colour, i) => k.put('bead', colour, [0, 0.19 - i * 0.045, -0.1 - i * 0.055], [0.1, 0.075, 0.08], [0, 0, 0], flat));
    pair((s) => k.put('cone', '#fff4fb', [s * 0.16, 0.12, -0.08], [0.055, 0.15, 0.04], [-0.2, 0, -s * 0.45], flat));
  },
  spooky(k) {
    k.put('orb', '#6a55a0', [0, 0, 0], [0.26, 0.21, 0.25], [0, 0, 0], flat);
    pair((s) => {
      k.put('cone', '#6a55a0', [s * 0.16, 0.1, -0.05], [0.085, 0.2, 0.05], [-0.15, 0, -s * 0.35], flat);
      k.put('cone', '#ff9ec4', [s * 0.158, 0.11, -0.03], [0.045, 0.13, 0.035], [-0.15, 0, -s * 0.35], flat);
      k.put('bead', '#f0eaff', [s * 0.05, -0.02, 0.23], [0.06, 0.045, 0.045], [0, 0, 0], flat);
    });
    k.put('bead', '#ff8fb0', [0, 0.025, 0.265], [0.03, 0.022, 0.022], [0, 0, 0], flat);
  },
};

export function createHead(world) {
  const time = { value: 0 };
  const material = clayMaterial(time, { roughness: 0.4 });
  const kit = createKit();
  HEADS[world](kit);
  const group = new THREE.Group();
  const face = new THREE.Mesh(eyes(0.1, 0.088), material);
  face.position.set(0, world === 'industrial' ? 0.17 : 0.15, world === 'industrial' ? 0.14 : 0.1);
  group.add(new THREE.Mesh(kit.geometry(), material), face);
  for (const mesh of group.children) mesh.castShadow = true;
  return {
    group,
    update(now) {
      time.value = now;
      face.scale.y = blink(now, 1.3);
    },
    dispose() { for (const mesh of group.children) mesh.geometry?.dispose(); material.dispose(); },
  };
}

/* Mostly 1; dips towards 0 for a moment every few seconds. */
function blink(now, offset) {
  const beat = (now + offset) % 3.7;
  return beat < 0.16 ? Math.max(0.08, Math.abs(beat - 0.08) / 0.08) : 1;
}

/* ---------- buddies ---------- */

/* `body` stays put, `head` turns to the last move, `arms` wave. About 1.2
   tall, facing +z, feet at y = 0. `face` is where the eyes go on the head,
   relative to `neck`: gap, size, x, y, z. */
const BUDDIES = {
  jungle: { // a tree frog
    neck: [0, 0.42, 0.05], face: [0.21, 0.15, 0.3, 0.06],
    body(k) {
      k.put('orb', '#4fc256', [0, 0.27, -0.06], [0.38, 0.3, 0.36]);
      k.put('orb', '#f2ffd0', [0, 0.23, 0.08], [0.29, 0.24, 0.27], [0, 0, 0], flat);
      pair((s) => {
        k.put('orb', '#3aa948', [s * 0.36, 0.14, -0.08], [0.16, 0.15, 0.25]);
        k.put('ball', '#ffa43c', [s * 0.38, 0.035, 0.2], [0.13, 0.04, 0.13], [0, 0, 0], flat);
      });
    },
    head(k) {
      k.put('orb', '#5ed45f', [0, 0.1, 0], [0.42, 0.28, 0.35], [0, 0, 0], flat);
      pair((s) => {
        k.put('orb', '#5ed45f', [s * 0.21, 0.29, 0.02], 0.17, [0, 0, 0], flat);
        k.put('bead', '#ff9db5', [s * 0.31, 0.12, 0.2], [0.07, 0.045, 0.05], [0, 0, 0], flat);
      });
      smile(k, 0.17, 0.15, 0.33);
    },
    arm(k) { k.put('orb', '#4fc256', [0, -0.13, 0.04], [0.075, 0.18, 0.08], [0, 0, 0], flat); k.put('ball', '#ffa43c', [0, -0.28, 0.07], [0.09, 0.05, 0.09], [0, 0, 0], flat); },
    shoulder: [0.32, 0.38, 0.1],
  },
  ocean: { // an octopus
    neck: [0, 0.26, 0], face: [0.17, 0.13, 0.3, 0.3],
    body(k) {
      for (let i = 0; i < 8; i++) {
        const angle = (i + 0.5) / 8 * Math.PI * 2, x = Math.cos(angle), z = Math.sin(angle);
        k.put('ball', '#ff7d9c', [x * 0.28, 0.13, z * 0.28], [0.13, 0.13, 0.13]);
        k.put('ball', '#ff93ac', [x * 0.46, 0.08, z * 0.46], [0.11, 0.09, 0.11]);
        k.put('ball', '#ffb0c2', [x * 0.6, 0.07, z * 0.6], [0.08, 0.075, 0.08], [0, 0, 0], flat);
      }
    },
    head(k) {
      k.put('orb', '#ff7d9c', [0, 0.27, -0.02], [0.41, 0.42, 0.38], [0, 0, 0], flat);
      pair((s) => k.put('bead', '#ff4f7a', [s * 0.3, 0.2, 0.25], [0.07, 0.045, 0.05], [0, 0, 0], flat));
      for (const [x, z] of [[0.15, -0.16], [-0.1, -0.23], [-0.22, -0.06]]) k.put('ball', '#ffb0c2', [x, 0.58, z], [0.07, 0.04, 0.07], [0, 0, 0], flat);
      smile(k, 0.1, 0.2, 0.34);
    },
    arm(k) { k.put('orb', '#ff7d9c', [0, -0.1, 0], [0.09, 0.16, 0.09], [0, 0, 0], flat); k.put('ball', '#ffb0c2', [0, -0.27, 0.05], [0.075, 0.1, 0.075], [0, 0, 0], flat); },
    shoulder: [0.38, 0.4, 0.08],
  },
  arctic: { // a penguin
    neck: [0, 0.6, 0], face: [0.12, 0.1, 0.22, 0.21],
    body(k) {
      k.put('orb', '#2b3a5c', [0, 0.38, 0], [0.36, 0.4, 0.33]);
      k.put('orb', '#ffffff', [0, 0.35, 0.09], [0.28, 0.33, 0.27], [0, 0, 0], flat);
      k.put('ring', '#ff5a72', [0, 0.68, 0], [0.23, 0.3, 0.22], [0.1, 0, 0], flat);
      k.put('box', '#ff5a72', [0.16, 0.42, 0.27], [0.1, 0.24, 0.05], [-0.2, 0, -0.2], flat);
      pair((s) => k.put('orb', '#ff9a2b', [s * 0.16, 0.04, 0.18], [0.13, 0.045, 0.17], [0, 0, 0], flat));
    },
    head(k) {
      k.put('orb', '#2b3a5c', [0, 0.22, 0], [0.31, 0.29, 0.29], [0, 0, 0], flat);
      pair((s) => {
        k.put('orb', '#ffffff', [s * 0.11, 0.25, 0.13], [0.135, 0.19, 0.17], [0, 0, 0], flat);
        k.put('bead', '#ffb3c4', [s * 0.21, 0.13, 0.2], [0.055, 0.035, 0.04], [0, 0, 0], flat);
      });
      k.put('cone', '#ff9a2b', [0, 0.16, 0.24], [0.08, 0.2, 0.06], [Math.PI / 2, 0, 0], flat);
    },
    arm(k) { k.put('orb', '#2b3a5c', [0, -0.18, 0], [0.06, 0.22, 0.13], [0, 0, 0], flat); },
    shoulder: [0.33, 0.56, 0],
  },
  industrial: { // a tin robot
    neck: [0, 0.6, 0], face: [0.13, 0.115, 0.23, 0.24],
    body(k) {
      k.put('box', '#ff6a4d', [0, 0.14, 0], [0.54, 0.44, 0.42]);
      k.put('box', '#fff3d6', [0, 0.22, 0.2], [0.36, 0.26, 0.05], [0, 0, 0], flat);
      for (const [i, colour] of ['#59c3ff', '#ffc93c', '#7be06a'].entries()) k.put('bead', colour, [-0.1 + i * 0.1, 0.36, 0.23], 0.04, [0, 0, 0], { shade: false, glow: 0.6 });
      pair((s) => k.put('box', '#4a5468', [s * 0.15, 0, 0.04], [0.18, 0.15, 0.32]));
      k.put('tube', '#4a5468', [0, 0.56, 0], [0.1, 0.1, 0.1]);
    },
    head(k) {
      k.put('box', '#59b8f0', [0, 0.04, 0], [0.58, 0.38, 0.44], [0, 0, 0], flat);
      k.put('box', '#2c4f7c', [0, 0.1, 0.2], [0.48, 0.26, 0.05], [0, 0, 0], flat);
      k.put('tube', '#4a5468', [0, 0.42, 0], [0.025, 0.16, 0.025], [0, 0, 0], flat);
      k.put('bead', '#ffc93c', [0, 0.62, 0], 0.075, [0, 0, 0], { shade: false, glow: 1.2 });
      pair((s) => k.put('tube', '#ffc93c', [s * 0.27, 0.23, 0], [0.1, 0.08, 0.1], [0, 0, -s * Math.PI / 2], flat));
      k.put('box', '#ffffff', [0, 0.115, 0.215], [0.18, 0.035, 0.03], [0, 0, 0], { shade: false, glow: 0.5 });
    },
    arm(k) { k.put('tube', '#4a5468', [0, -0.26, 0], [0.05, 0.26, 0.05], [0, 0, 0], flat); k.put('ball', '#ffc93c', [0, -0.3, 0], 0.1, [0, 0, 0], flat); },
    shoulder: [0.33, 0.52, 0],
  },
  volcano: { // a baby dragon
    neck: [0, 0.56, 0.02], face: [0.14, 0.115, 0.29, 0.17],
    body(k) {
      k.put('orb', '#e2453f', [0, 0.33, -0.02], [0.34, 0.35, 0.32]);
      k.put('orb', '#ffd98a', [0, 0.3, 0.08], [0.25, 0.28, 0.25], [0, 0, 0], flat);
      pair((s) => {
        k.put('orb', '#c93535', [s * 0.21, 0.07, 0.14], [0.14, 0.08, 0.19]);
        k.put(leaf(0.55, 0.3, 0.5), '#ffa04d', [s * 0.18, 0.46, -0.18], [0.62, 0.6, 0.6], [0, s * 2.1, 0], { shade: false, sway: 0.25 });
      });
      k.put('cone', '#e2453f', [0, 0.14, -0.24], [0.14, 0.55, 0.12], [-1.9, 0, 0]);
    },
    head(k) {
      k.put('orb', '#f0524a', [0, 0.2, 0], [0.34, 0.28, 0.31], [0, 0, 0], flat);
      k.put('orb', '#ff7a66', [0, 0.12, 0.24], [0.22, 0.15, 0.18], [0, 0, 0], flat);
      pair((s) => {
        k.put('cone', '#ffe3a0', [s * 0.2, 0.38, -0.1], [0.065, 0.24, 0.065], [-0.4, 0, -s * 0.3], flat);
        k.put('bead', '#8c2420', [s * 0.08, 0.21, 0.38], 0.026, [0, 0, 0], flat);
        k.put('bead', '#ffb08f', [s * 0.27, 0.15, 0.18], [0.06, 0.04, 0.05], [0, 0, 0], flat);
      });
    },
    arm(k) { k.put('orb', '#e2453f', [0, -0.12, 0.05], [0.07, 0.15, 0.08], [0, 0, 0], flat); },
    shoulder: [0.3, 0.46, 0.1],
  },
  moon: { // an astronaut from somewhere else
    neck: [0, 0.54, 0], face: [0.14, 0.125, 0.3, 0.2],
    body(k) {
      k.put('orb', '#f1f3ff', [0, 0.33, 0], [0.32, 0.33, 0.28]);
      k.put('box', '#8f9be0', [0, 0.26, 0.24], [0.22, 0.16, 0.06], [0, 0, 0], flat);
      k.put('bead', '#ff7ab8', [-0.05, 0.35, 0.28], 0.033, [0, 0, 0], { shade: false, glow: 0.8 });
      k.put('bead', '#7dffb0', [0.05, 0.35, 0.28], 0.033, [0, 0, 0], { shade: false, glow: 0.8 });
      pair((s) => k.put('orb', '#8f9be0', [s * 0.16, 0.06, 0.05], [0.14, 0.09, 0.18]));
      k.put('box', '#c9cff2', [0, 0.2, -0.3], [0.36, 0.38, 0.16]);
    },
    head(k) {
      k.put('orb', '#86f0a8', [0, 0.25, 0], [0.33, 0.29, 0.3], [0, 0, 0], flat);
      k.put('ring', '#f1f3ff', [0, 0.05, 0], [0.27, 0.36, 0.26], [0, 0, 0], flat);
      pair((s) => {
        k.put('tube', '#4fbf83', [s * 0.12, 0.46, -0.05], [0.022, 0.2, 0.022], [-0.1, 0, -s * 0.4], flat);
        k.put('bead', '#ff8be0', [s * 0.2, 0.68, -0.07], 0.065, [0, 0, 0], { shade: false, glow: 1 });
        k.put('bead', '#c58bff', [s * 0.26, 0.19, 0.18], [0.06, 0.04, 0.05], [0, 0, 0], flat);
      });
      smile(k, 0.17, 0.12, 0.29);
    },
    arm(k) { k.put('orb', '#f1f3ff', [0, -0.13, 0], [0.09, 0.17, 0.09], [0, 0, 0], flat); k.put('ball', '#8f9be0', [0, -0.28, 0], 0.09, [0, 0, 0], flat); },
    shoulder: [0.32, 0.5, 0],
  },
  candy: { // a unicorn
    neck: [0, 0.52, 0.04], face: [0.15, 0.115, 0.27, 0.19],
    body(k) {
      k.put('orb', '#fff4fb', [0, 0.32, -0.02], [0.31, 0.32, 0.29]);
      k.put('orb', '#ffd3e8', [0, 0.28, 0.08], [0.22, 0.24, 0.22], [0, 0, 0], flat);
      pair((s) => { k.put('orb', '#fff4fb', [s * 0.17, 0.09, 0.14], [0.12, 0.09, 0.16], [0, 0, 0], flat); k.put('ball', '#ff9ed2', [s * 0.17, 0.075, 0.27], [0.1, 0.075, 0.06], [0, 0, 0], flat); });
      ['#ff7ab8', '#ffd23f', '#7ae5c8', '#7ab8ff', '#b48bff'].forEach((colour, i) => k.put('ball', colour, [0.26 + i * 0.06, 0.2 + i * 0.075, -0.26 - i * 0.02], 0.1 - i * 0.008, [0, 0, 0], flat));
    },
    head(k) {
      k.put('orb', '#fff4fb', [0, 0.24, 0], [0.31, 0.29, 0.29], [0, 0, 0], flat);
      k.put('orb', '#ffc4e0', [0, 0.11, 0.21], [0.2, 0.14, 0.16], [0, 0, 0], flat);
      k.put('cone', '#ffd23f', [0, 0.46, 0.12], [0.065, 0.34, 0.065], [0.35, 0, 0], { shade: false, glow: 0.35 });
      for (let i = 0; i < 2; i++) k.put('hoop', '#ff9a4d', [0, 0.54 + i * 0.09, 0.15 + i * 0.033], [0.052 - i * 0.017, 0.12, 0.052 - i * 0.017], [0.35, 0, 0], flat);
      ['#ff7ab8', '#ffd23f', '#7ae5c8', '#7ab8ff', '#b48bff'].forEach((colour, i) => {
        const angle = i * 0.5 - 0.1;
        k.put('ball', colour, [0, 0.27 + Math.cos(angle) * 0.27, -0.06 - Math.sin(angle) * 0.27], [0.13, 0.1, 0.1], [0, 0, 0], flat);
        if (i < 3) k.put('ball', colour, [-0.12 - i * 0.075, 0.49 - i * 0.06, 0.13 - i * 0.02], [0.085, 0.07, 0.07], [0, 0, 0], flat);
      });
      pair((s) => {
        k.put('cone', '#fff4fb', [s * 0.21, 0.43, -0.04], [0.075, 0.2, 0.05], [-0.1, 0, -s * 0.4], flat);
        k.put('cone', '#ff9ed2', [s * 0.212, 0.44, -0.015], [0.04, 0.13, 0.04], [-0.1, 0, -s * 0.4], flat);
        k.put('bead', '#ff8fc4', [s * 0.24, 0.18, 0.17], [0.06, 0.04, 0.05], [0, 0, 0], flat);
        k.put('bead', '#e0709f', [s * 0.07, 0.15, 0.36], 0.02, [0, 0, 0], flat);
      });
      smile(k, 0.06, 0.12, 0.375);
    },
    arm(k) { k.put('orb', '#fff4fb', [0, -0.13, 0.02], [0.085, 0.17, 0.09], [0, 0, 0], flat); k.put('ball', '#ff9ed2', [0, -0.27, 0.03], [0.085, 0.06, 0.09], [0, 0, 0], flat); },
    shoulder: [0.29, 0.47, 0.03],
  },
  spooky: { // a black cat, more or less
    neck: [0, 0.5, 0.04], face: [0.15, 0.125, 0.25, 0.21],
    body(k) {
      k.put('orb', '#5f4c94', [0, 0.31, -0.03], [0.3, 0.32, 0.28]);
      k.put('orb', '#efe8ff', [0, 0.31, 0.09], [0.19, 0.24, 0.2], [0, 0, 0], flat);
      k.put('ring', '#ff9a3c', [0, 0.54, 0.02], [0.2, 0.32, 0.2], [0.1, 0, 0], flat);
      k.put('ball', '#ffd23f', [0, 0.47, 0.26], 0.06, [0, 0, 0], { shade: false, glow: 0.5 });
      pair((s) => k.put('orb', '#efe8ff', [s * 0.16, 0.055, 0.17], [0.12, 0.06, 0.15], [0, 0, 0], flat));
      for (let i = 0; i < 6; i++) k.put('ball', i > 4 ? '#efe8ff' : '#5f4c94', [0.26 + Math.sin(i * 0.55) * 0.2, 0.1 + i * 0.115, -0.24], 0.075, [0, 0, 0], flat);
    },
    head(k) {
      k.put('orb', '#6a55a0', [0, 0.22, 0], [0.35, 0.28, 0.3], [0, 0, 0], flat);
      k.put('bead', '#ff8fb0', [0, 0.16, 0.335], [0.04, 0.028, 0.03], [0, 0, 0], flat);
      pair((s) => {
        k.put('orb', '#efe8ff', [s * 0.07, 0.11, 0.25], [0.1, 0.075, 0.08], [0, 0, 0], flat);
        k.put('cone', '#6a55a0', [s * 0.22, 0.38, -0.04], [0.13, 0.27, 0.07], [-0.1, 0, -s * 0.3], flat);
        k.put('cone', '#ff9ec4', [s * 0.218, 0.39, -0.012], [0.07, 0.18, 0.05], [-0.1, 0, -s * 0.3], flat);
        k.put('bead', '#ff9ec4', [s * 0.26, 0.14, 0.18], [0.055, 0.035, 0.045], [0, 0, 0], flat);
        for (const t of [-1, 1]) k.put('tube', '#efe8ff', [s * 0.16, 0.11 + t * 0.015, 0.29], [0.008, 0.2, 0.008], [0, -s * 0.5, -s * (Math.PI / 2 - t * 0.14)], flat);
      });
    },
    arm(k) { k.put('orb', '#5f4c94', [0, -0.13, 0.03], [0.08, 0.17, 0.085], [0, 0, 0], flat); k.put('ball', '#efe8ff', [0, -0.27, 0.05], [0.08, 0.06, 0.085], [0, 0, 0], flat); },
    shoulder: [0.28, 0.46, 0.04],
  },
};

/* What a buddy may wear on its head, for 9, 18 and all 27 stars of its world. */
const HATS = [
  (k) => { // a party hat
    k.put('cone', '#ff4f8b', [0, 0, 0], [0.17, 0.36, 0.17], [0, 0, 0], flat);
    k.put('hoop', '#ffe14d', [0, 0.02, 0], [0.17, 0.3, 0.17], [0, 0, 0], flat);
    k.put('hoop', '#5fe0ff', [0, 0.14, 0], [0.11, 0.3, 0.11], [0, 0, 0], flat);
    k.put('ball', '#ffe14d', [0, 0.37, 0], 0.065, [0, 0, 0], flat);
  },
  (k) => { // a top hat
    k.put('tube', '#2a2548', [0, 0, 0], [0.27, 0.03, 0.27], [0, 0, 0], flat);
    k.put('tube', '#3a3363', [0, 0.02, 0], [0.17, 0.28, 0.17], [0, 0, 0], flat);
    k.put('tube', '#ff5a72', [0, 0.03, 0], [0.176, 0.07, 0.176], [0, 0, 0], flat);
  },
  (k) => { // a crown
    const gold = { shade: false, glow: 0.35 };
    k.put('ring', '#ffc928', [0, 0.04, 0], [0.19, 0.3, 0.19], [0, 0, 0], gold);
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2, x = Math.sin(a) * 0.19, z = Math.cos(a) * 0.19;
      k.put('cone', '#ffc928', [x, 0.03, z], [0.08, 0.2, 0.05], [0, a, 0], gold);
      k.put('bead', ['#ff4f6d', '#5fe0ff'][i % 2], [x, 0.24, z], 0.035, [0, 0, 0], { shade: false, glow: 0.8 });
    }
  },
];

/* A smile: a row of dark beads that dips in the middle. */
function smile(k, y, width, z) {
  for (let i = -3; i <= 3; i++) k.put('bead', '#7a2438', [i / 3 * width, y + (i / 3) ** 2 * 0.045, z - (i / 3) ** 2 * 0.05], 0.02, [0, 0, 0], flat);
}

/* The same creature as one still piece, for boards with many of them. Its
   material needs a `time` of its own; see clayMaterial. */
export function buddyPiece(world) {
  const spec = BUDDIES[world], kit = createKit();
  const add = (parts, x = 0, y = 0, z = 0, turn = 0) => kit.shift(x, y, z, turn, () => parts(kit));
  const [gap, size, y, z] = spec.face;
  add(spec.body);
  add(spec.head, ...spec.neck);
  add((k) => eyes(gap, size, k), spec.neck[0], spec.neck[1] + y, spec.neck[2] + z);
  pair((s) => add(spec.arm, spec.shoulder[0] * s, spec.shoulder[1], spec.shoulder[2], s * 0.35));
  return kit.geometry();
}

export const LEAN = -0.42;

/* The buddy of a world. It watches: `look` turns its head towards a point
   on the table, `cheer` makes it jump, `frown` shakes its head. */
export function createBuddy(world, { reduced = false } = {}) {
  const spec = BUDDIES[world];
  const time = { value: 0 };
  const material = clayMaterial(time, { roughness: 0.5 });
  const build = (parts) => { const kit = createKit(); parts(kit); const mesh = new THREE.Mesh(kit.geometry(), material); mesh.castShadow = true; return mesh; };
  const group = new THREE.Group(), figure = new THREE.Group(), head = new THREE.Group();
  const [gap, size, y, z] = spec.face;
  const face = new THREE.Mesh(eyes(gap, size), material);
  face.position.set(0, y, z);
  head.position.set(...spec.neck);
  const skull = build(spec.head);
  head.add(skull, face);
  // A hat sits where the head is highest over its middle.
  const at = skull.geometry.attributes.position;
  let crown = 0, hat = null, worn = 0;
  for (let i = 0; i < at.count; i++) if (Math.hypot(at.getX(i), at.getZ(i)) < 0.09) crown = Math.max(crown, at.getY(i));
  const arms = [-1, 1].map((s) => {
    const arm = build(spec.arm);
    arm.position.set(spec.shoulder[0] * s, spec.shoulder[1], spec.shoulder[2]);
    return arm;
  });
  figure.add(build(spec.body), head, ...arms);
  // The table is seen from high up, so it leans back to show its face.
  figure.rotation.x = LEAN;
  const rest = -0.05 - new THREE.Box3().setFromObject(figure, true).min.y;
  figure.position.y = rest;
  group.add(figure);

  let now = 0, turn = 0, nod = 0, wantTurn = 0, wantNod = 0, lookedAt = -9;
  let jumps = 0, jumpAt = -9, frownAt = -9, busy = false, trick = 0, trickAt = -9;
  let asleep = 0;
  const JUMP = 0.42, TRICK = 0.75, DOZES_AFTER = 40;
  return {
    group,
    get busy() { return busy; },
    look(x, z) {
      const dx = x - group.position.x, dz = z - group.position.z;
      wantTurn = Math.max(-0.9, Math.min(0.9, Math.atan2(dx, Math.max(0.6, dz))));
      wantNod = 0.12;
      lookedAt = now;
      // Woken up, it starts.
      if (asleep > 0.5) { asleep = 0.4; this.cheer(); }
    },
    /* Put on hat 1, 2 or 3, or none; false when it is already on. */
    wear(which) {
      if (which === worn) return false;
      worn = which;
      if (hat) { head.remove(hat); hat.geometry.dispose(); }
      hat = which ? build(HATS[which - 1]) : null;
      if (hat) { hat.position.set(0, crown - 0.03, -0.03); hat.rotation.set(-0.12, 0, 0.14); head.add(hat); }
      return true;
    },
    cheer(times = 1) { if (now - jumpAt > jumps * JUMP) { jumpAt = now; jumps = times; } },
    frown() { frownAt = now; },
    /* A poke: it spins, flips over backwards or giggles, one after another. */
    poke() { if (now - trickAt > TRICK) { trick = (trick + 1) % 3; trickAt = now; } },
    update(dt, clock) {
      now = clock;
      time.value = reduced ? 0 : clock;
      if (reduced) return;
      // Left alone, it glances about.
      if (clock - lookedAt > 6) { wantTurn = Math.sin(clock * 0.35) * 0.55; wantNod = Math.sin(clock * 0.23) * 0.06; }
      // After a while it nods off.
      const dozing = clock - Math.max(lookedAt, jumpAt, trickAt, frownAt) > DOZES_AFTER;
      asleep += ((dozing ? 1 : 0) - asleep) * (1 - Math.exp(-dt * (dozing ? 0.8 : 9)));
      if (dozing) { wantTurn = 0.25; wantNod = 0.42 + Math.sin(clock * 1.1) * 0.05; }
      const pull = 1 - Math.exp(-dt * 7);
      turn += (wantTurn - turn) * pull;
      nod += (wantNod - nod) * pull;
      const upset = Math.max(0, 1 - (clock - frownAt) / 0.7);
      head.rotation.set(nod - 0.22 + upset * 0.15, turn + Math.sin(clock * 24) * 0.32 * upset, Math.sin(clock * 0.8) * 0.04);
      face.scale.y = upset > 0.2 ? 0.45 : Math.min(blink(clock, 0), 1 - 0.9 * asleep);
      const leap = (clock - jumpAt) / JUMP, jumping = leap < jumps;
      const arc = jumping ? Math.sin((leap % 1) * Math.PI) : 0;
      const act = (clock - trickAt) / TRICK, playing = act < 1;
      const air = playing ? Math.sin(act * Math.PI) : 0, turnover = playing ? act * act * (3 - 2 * act) * Math.PI * 2 : 0;
      const giggle = playing && trick === 0 ? Math.sin(act * Math.PI * 10) * air : 0;
      busy = jumping || playing || upset > 0;
      figure.position.y = rest + arc * 0.55 + (trick ? air * 0.9 : 0);
      figure.rotation.x = LEAN - (trick === 2 ? turnover : 0);
      figure.rotation.z = giggle * 0.22;
      // It squashes as it lands and breathes when it stands.
      const squash = jumping ? 1 + arc * 0.1 - Math.max(0, 0.18 - (leap % 1)) * 0.9 : 1 + Math.sin(clock * 2) * (0.018 + 0.02 * asleep);
      figure.scale.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
      figure.rotation.y = jumping && jumps > 2 ? Math.floor(leap) % 2 ? (leap % 1) * Math.PI * 2 : 0 : trick === 1 ? turnover : 0;
      arms.forEach((arm, i) => {
        const s = i ? 1 : -1;
        arm.rotation.z = s * (0.35 + (arc + air) * 2.1 + Math.sin(clock * 1.7 + i) * 0.06);
      });
    },
    dispose() { group.traverse((object) => object.geometry?.dispose()); material.dispose(); },
  };
}
