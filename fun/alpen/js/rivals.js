/* Rivals: somebody waiting beside the piste who sets off as you come past and
   races you to an arch further down.

   A rival is a second rider and nothing less: the same `Rider` on the same
   snow, wearing the same rig, with a driver of twenty lines where the player's
   hands would be. So they carve, catch air and wash out by the rules the
   player rides by, and none of that had to be written again. What is not by
   the rules is their pace, which is held near a speed that goes up with every
   race they lose, and eased a little either way to keep the two in sight of
   each other. */

import { Rider } from './rider.js';
import { createTrail } from './trail.js';
import { createRiderModel } from './riderModel.js';
import { archGeometry, bannerTexture, builtIn } from './bigair.js';
import { tunnelNear } from './iceTunnel.js';
import { corridorHalfAt, guideAt, heightAt } from './terrain.js';
import { hash2 } from './noise.js';

export const RIVAL = {
  first: 1000,           // metres down the hill the first one waits
  every: 2300,
  jitter: 500,
  course: 800,           // from where they wait to the arch
  setOff: 14,            // metres before the player is level with them
  // A board pointed straight down the piste and left alone does about 35
  pace: 31,              // m/s, the first one's
  harder: 1.6,           // m/s more for every race they have lost
  paceMost: 43,
  givenUp: 260,          // metres apart at which it is no longer a race
};

export const PEOPLE = [
  { name: 'Mira', shell: '#7a2fb8', shellDark: '#4d1a78', trim: '#ffe14d', trouser: '#1d2030' },
  { name: 'Jonas', shell: '#1569c4', shellDark: '#0d4488', trim: '#f2f6ff', trouser: '#2a2622' },
  { name: 'Edda', shell: '#b3122d', shellDark: '#7c0a1d', trim: '#ffe7c2', trouser: '#16181d' },
  { name: 'Lupo', shell: '#23262c', shellDark: '#15171b', trim: '#9dff5c', trouser: '#3a3f46' },
];

/* Where the k-th one waits and where their arch stands, clear of anything a
   kicker throws over the piste, and of the halfpipes and the ice. */
export function rivalAt(k) {
  const clear = (z) => {
    while (builtIn(z - 40, z + 90) || tunnelNear(z - 30, z + 30)) z -= 20;
    return z;
  };
  const from = clear(-(RIVAL.first + k * RIVAL.every + hash2(k, 4111, 3) * RIVAL.jitter));
  return { k, from, to: clear(from - RIVAL.course), side: hash2(k, 4111, 5) < 0.5 ? -1 : 1,
    who: PEOPLE[(k + Math.floor(hash2(0, 4111, 7) * PEOPLE.length)) % PEOPLE.length] };
}

/* The race itself, with nothing drawn. `lead` is how far the player is in
   front, in metres down the hill. */
export function createRivalRun() {
  const run = { phase: 'waiting', slot: null, lead: 0, togo: 0, wins: 0 };

  function reset(z) {
    let k = 0;
    while (rivalAt(k).from > z - 30) k++;
    run.slot = rivalAt(k);
    run.phase = 'waiting';
  }
  function next() {
    run.slot = rivalAt(run.slot.k + 1);
    run.phase = 'waiting';
  }

  /* Returns what just happened: nothing, 'start', 'win', 'lose' or 'off'. */
  function update(z, rivalZ, ready = true) {
    const { from, to } = run.slot;
    if (run.phase === 'waiting') {
      if (z > from + RIVAL.setOff) return null;
      // Ridden past flat on your back, or with an avalanche behind you
      if (z < from - 40) next();
      if (!ready || run.slot.from !== from) return null;
      run.phase = 'racing';
      run.lead = 0;
      run.togo = z - to;
      return 'start';
    }
    if (run.phase !== 'racing') return null;
    run.lead = rivalZ - z;
    run.togo = Math.max(0, z - to);
    if (z <= to || rivalZ <= to) {
      run.phase = 'over';
      const won = z <= rivalZ;
      if (won) run.wins++;
      return won ? 'win' : 'lose';
    }
    if (Math.abs(run.lead) > RIVAL.givenUp) {
      run.phase = 'over';
      return 'off';
    }
    return null;
  }

  // The speed they are after, given how the race stands
  function pace() {
    const own = Math.min(RIVAL.paceMost, RIVAL.pace + run.wins * RIVAL.harder);
    if (run.phase !== 'racing') return own * 0.8;
    // Waiting for a player who has fallen, but not all the way to the line
    if (run.lead < -25 && run.togo > RIVAL.course * 0.3) {
      return own - Math.min(8, (-25 - run.lead) * 0.16);
    }
    if (run.lead > 20) return own + Math.min(7, (run.lead - 20) * 0.2);
    return own;
  }

  return Object.assign(run, { reset, next, update, pace });
}

export function createRivals(THREE, shading, world, spray, on) {
  const group = new THREE.Group();
  group.name = 'rivals';
  const run = createRivalRun();
  // The rails are the player's: a rival who strayed onto one would be stuck to it
  const rider = new Rider(THREE, Object.assign(Object.create(world), { rails: () => [] }));
  const model = createRiderModel(THREE, shading);
  // The line they cut is there to be followed
  const trail = createTrail(THREE, shading);
  model.root.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
  group.add(model.root, model.shadow, trail.mesh);

  const inflated = shading.apply(new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.55, emissive: '#ff7a3c', emissiveIntensity: 0,
  }));
  const map = bannerTexture(THREE, 'FIRST ONE THROUGH');
  const printed = shading.apply(new THREE.MeshLambertMaterial({
    map, side: THREE.DoubleSide, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0,
  }));
  const arch = new THREE.Mesh(archGeometry(THREE), inflated);
  arch.name = 'rival-arch';
  arch.castShadow = arch.receiveShadow = true;
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(10.4, 1.3), printed);
  banner.position.set(0, 6.3, 0.72);
  arch.add(banner);
  group.add(arch);

  // Their name over their head: who that is, and which one of them it is
  const card = document.createElement('canvas');
  card.width = 256;
  card.height = 64;
  const ink = card.getContext('2d');
  const label = new THREE.CanvasTexture(card);
  label.colorSpace = THREE.SRGBColorSpace;
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: label, transparent: true, fog: false, depthWrite: false }));
  tag.name = 'rival-name';
  tag.renderOrder = 3;
  group.add(tag);

  const input = { turn: 0, turnIntent: 0, tuck: false, tuckAmount: 0, brake: false, brakeAmount: 0,
    jump: false, trickGrab: false, trickFlip: false };
  let time = 0;
  let side = 0;
  let dressed = -1;

  // Everything that changes with who is waiting, and where
  function dress() {
    const { from, to, who } = run.slot;
    side = run.slot.side;
    dressed = run.slot.k;
    const x = guideAt(from) + side * corridorHalfAt(from) * 0.42;
    rider.reset(from, x);
    rider.vel.set(0, 0, 0);
    model.wear(who);
    model.reset();
    ink.clearRect(0, 0, 256, 64);
    ink.font = '700 40px "Avenir Next", "Segoe UI", system-ui, sans-serif';
    ink.textAlign = 'center';
    ink.textBaseline = 'middle';
    ink.lineWidth = 7;
    ink.strokeStyle = 'rgba(10, 20, 32, 0.75)';
    ink.strokeText(who.name, 128, 32);
    ink.fillStyle = '#fff3e2';
    ink.fillText(who.name, 128, 32);
    label.needsUpdate = true;
    const ax = guideAt(to);
    arch.position.set(ax, heightAt(ax, to), to);
  }

  function reset(z) {
    run.reset(z);
    trail.clear();
    dress();
  }

  function drive(dt, player) {
    time += dt;
    const p = rider.pos;
    // Their own side of the line, in long lazy turns, and round the player
    const look = 9 + rider.speed * 0.9;
    let lane = side * 2.4 + Math.sin(time * 1.15) * 2.1;
    const dz = p.z - player.pos.z;
    const dx = p.x - player.pos.x;
    if (Math.abs(dz) < 9 && Math.abs(dx) < 3) lane += (dx < 0 ? -1 : 1) * 3;
    if (tunnelNear(p.z - look, p.z)) lane = Math.max(-4, Math.min(4, lane));
    const wanted = Math.atan2(guideAt(p.z - look) + lane - p.x, look);
    const going = Math.atan2(rider.vel.x, -rider.vel.z);
    input.turn = input.turnIntent = rider.grounded
      ? Math.max(-1, Math.min(1, (wanted - going) * 3)) : 0;
    const pace = run.pace();
    input.tuck = rider.speed < pace - 2;
    input.tuckAmount = input.tuck ? 1 : 0;

    const steps = Math.max(1, Math.ceil(dt * 120));
    for (let i = 0; i < steps; i++) rider.step(dt / steps, input);
    if (rider.state === 'ride' && rider.grounded && rider.speed > 1) {
      const ease = Math.max(-5, Math.min(4, (pace - rider.speed) * 0.7)) * dt;
      rider.vel.multiplyScalar(1 + ease / rider.speed);
    }
  }

  function update(dt, player, weather, camera, ready) {
    const event = run.update(player.pos.z, rider.pos.z, ready);
    if (event === 'start') {
      rider.vel.copy(player.heading).setLength(Math.max(9, player.speed * 0.95));
      time = 0;
    }
    if (event) on[event](run, rider);
    if (run.phase !== 'waiting' && dt > 0) drive(dt, player);

    const away = rider.pos.z - player.pos.z;    // metres behind the player
    if (run.phase === 'over' && (away > 45 || away < -RIVAL.givenUp)) run.next();
    // The slot moves on by itself when the player rides past one unready
    if (run.slot.k !== dressed) dress();

    const d = Math.hypot(rider.pos.x - player.pos.x, rider.pos.z - player.pos.z);
    const near = d < 420;
    // Their spray comes out of the player's pool, so only where it can be seen
    if (dt > 0) trail.update(rider, dt, d < 70 && rider.state === 'ride' ? spray.edgeSample : null);
    model.root.visible = model.shadow.visible = near;
    if (near) model.update(rider, dt, weather, null);
    tag.visible = near && d > 4 && d < 240;
    if (tag.visible) {
      const size = 0.5 + d * 0.034;
      tag.scale.set(size * 4, size, 1);
      tag.position.set(rider.pos.x, rider.pos.y + 2.1 + size * 0.5, rider.pos.z);
      tag.material.opacity = Math.min(1, (d - 4) / 6, (240 - d) / 40);
    }
    const toArch = player.pos.z - run.slot.to;
    arch.visible = toArch < 900 && toArch > -160;
    inflated.emissiveIntensity = 0.55 * weather.night;
    printed.emissiveIntensity = 0.7 * weather.night;
  }


  reset(0);
  return { group, run, rider, reset, update, adopt: model.adopt };
}
