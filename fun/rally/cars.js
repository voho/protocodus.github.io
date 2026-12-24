// Original rally liveries on road-homologation models. All chassis dimensions are in meters.
import * as THREE from 'three';
import { Coachwork, studioLight } from './cars/mesh.js';
import { makeLiverySteps } from './cars/livery.js';
import { makeBodySteps } from './cars/body.js';
import { makeWheelSteps } from './cars/wheels.js';
import { carFinishes } from './cars/finishes.js';
import { makeLampPod } from './cars/lamp-pod.js';
import { makeDriversView, makeWipers } from './cars/cockpit.js';
import { makeSuspension } from './cars/suspension.js';
import { finishSteps, runSteps } from './world/construction.js';

import { CARS as garage } from './garage.js';

const bodyProfiles = {
  subaru: {
    // longitudinal fraction, half-width relative to the fenders, shoulder height, hood crown height
    stations: [
      [0, 0.9, 0.712, 0.73],
      [0.035, 0.945, 0.742, 0.768],
      [0.115, 0.982, 0.765, 0.815],
      [0.25, 0.995, 0.8, 0.86],
      [0.34, 0.97, 0.848, 0.89],
      [0.52, 0.958, 0.846, 0.866],
      [0.72, 0.975, 0.852, 0.88],
      [0.83, 1, 0.839, 0.872],
      [0.95, 0.98, 0.817, 0.848],
      [1, 0.899, 0.752, 0.779],
    ],
    // Base of windscreen, front roof, rear roof and base of rear window: z, y, half-width
    cabin: [
      [-0.89, 0.866, 0.737],
      [-0.31, 1.326, 0.619],
      [0.59, 1.343, 0.628],
      [1.285, 0.861, 0.737],
    ],
  },
  lancia: {
    stations: [
      [0, 0.9, 0.762, 0.776],
      [0.045, 0.932, 0.77, 0.787],
      [0.12, 0.988, 0.775, 0.798],
      [0.225, 1, 0.795, 0.828],
      [0.305, 0.958, 0.819, 0.843],
      [0.4, 0.93, 0.824, 0.852],
      [0.62, 0.929, 0.825, 0.842],
      [0.72, 0.959, 0.824, 0.843],
      [0.8, 1, 0.824, 0.85],
      [0.91, 0.985, 0.873, 0.894],
      [1, 0.92, 0.856, 0.879],
    ],
    cabin: [
      [-0.82, 0.838, 0.706],
      [-0.39, 1.303, 0.613],
      [1.12, 1.312, 0.633],
      [1.79, 0.892, 0.703],
    ],
  },
  audi: {
    stations: [
      [0, 0.9, 0.66, 0.676],
      [0.04, 0.949, 0.686, 0.712],
      [0.15, 0.992, 0.736, 0.78],
      [0.245, 1, 0.765, 0.808],
      [0.31, 0.962, 0.782, 0.835],
      [0.38, 0.934, 0.797, 0.833],
      [0.58, 0.938, 0.8, 0.83],
      [0.68, 0.964, 0.81, 0.842],
      [0.755, 1, 0.824, 0.854],
      [0.89, 0.986, 0.824, 0.857],
      [1, 0.926, 0.804, 0.838],
    ],
    cabin: [
      [-0.797, 0.811, 0.717],
      [-0.31, 1.283, 0.625],
      [0.65, 1.279, 0.635],
      [1.69, 0.846, 0.745],
    ],
  },
};

export { studioLight };
export const CARS = garage.map((car) => ({ ...car, ...bodyProfiles[car.id] }));

export function buildCar(car, options) {
  return finishSteps(buildCarSteps(car, options));
}

export async function buildCarAsync(car, { studio = false, signal, stageReflections } = {}) {
  const model = await runSteps(buildCarSteps(car, { studio, stageReflections }), signal);
  if (signal?.aborted) {
    model.dispose();
    signal.throwIfAborted();
  }
  return model;
}

function* buildCarSteps(car, { studio = false, stageReflections } = {}) {
  car = { ...bodyProfiles[car.id], ...car };
  const group = new THREE.Group();
  group.name = car.name;
  const body = new THREE.Group();
  group.add(body);
  const atlas = yield* makeLiverySteps(car);
  const env = studio ? studioLight() : null;
  const { materials, probes, dirt, dents, skylight } = carFinishes(car, atlas, env, stageReflections);
  const ready = probes?.ready ?? Promise.resolve();
  // Observe early fetch failures while the caller is still awaiting the mesh.
  // The original promise still rejects for callers awaiting model.ready.
  ready.catch(() => {});
  let suspension, lamps, driver, cockpit, wipers, complete = false;
  function update({
    steer = 0,
    wheelSpin = 0,
    rearWheelSpin = wheelSpin,
    wheelSpinAngles,
    roll = 0,
    pitch = 0,
    brake = 0,
    reverse = false,
    brakeHeat = 0,
    dirt: grime = 0,
    crumple = [0, 0, 0, 0],
    sky = 1,
    sunlight = 1,
    heave = 0,
    wheelTravel,
    groundAt,
    distance,
    lampPod = false,
    headlights = false,
    // Seconds since the wipers started, or null while they rest.
    wiping = null,
    // What the instruments show, when the camera sits in the driver's seat.
    inside = null,
  } = {}) {
    probes?.update(group.position);
    lamps.pod.visible = lampPod;
    materials.headlamp.emissiveIntensity = headlights ? 5 : 0;
    wipers.update(wiping);
    if (cockpit) {
      cockpit.group.visible = Boolean(inside);
      driver.visible = !inside;
      if (inside) cockpit.update(inside);
    }
    skylight.value.set(sky, sunlight);
    suspension.update(steer, wheelSpin, pitch, roll, heave, wheelTravel, groundAt, distance, rearWheelSpin, wheelSpinAngles);
    const brakeLevel = THREE.MathUtils.clamp(Number(brake) || 0, 0, 1);
    materials.brake.emissiveIntensity = 0.9 + brakeLevel * 4.2;
    materials.reverse.emissiveIntensity = reverse ? 2.4 : 0;
    materials.rotor.emissiveIntensity = Math.pow(THREE.MathUtils.clamp(brakeHeat, 0, 1), 1.6) * 3.2;
    dents.value.fromArray(crumple);
    dirt.value = THREE.MathUtils.clamp(grime, 0, 1);
  }
  function dispose() {
    suspension?.dispose();
    lamps?.glass.dispose();
    cockpit?.dispose();
    const geometries = new Set();
    group.traverse((object) => {
      if (object.geometry) geometries.add(object.geometry);
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of Object.values(materials)) material.dispose();
    probes?.dispose();
    atlas.dispose();
    env?.dispose();
    group.removeFromParent();
  }
  try {
    yield;
    const crew = new Coachwork(materials, 'cabin');
    yield* makeBodySteps(car, new Coachwork(materials), body, crew);
    driver = crew.finish(new THREE.Group());
    driver.name = 'Driver';
    wipers = makeWipers(car, materials);
    body.add(driver, wipers.group);
    if (!studio) {
      yield;
      cockpit = makeDriversView(car, materials);
      body.add(cockpit.group);
    }
    lamps = makeLampPod(car, materials);
    body.add(lamps.pod);
    const wheels = yield* makeWheelSteps(car, materials, group);
    yield;
    suspension = makeSuspension(car, wheels, materials, body, group);
    update();
    complete = true;
    return {
      group,
      body,
      update,
      dispose,
      ready,
      // makeSuspension has moved every part of the body to its centre of mass.
      eye: cockpit?.eye.clone().add(cockpit.group.position),
      screen: { ...wipers.screen, origin: wipers.screen.origin.clone().add(wipers.group.position) },
      get roadsideOpenness() {
        return probes?.mix.value.w ?? 1;
      },
      get textures() {
        return [atlas, env, probes?.sampler.value, ...(cockpit?.textures ?? [])].filter(Boolean);
      },
    };
  } finally {
    if (!complete) dispose();
  }
}
