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
      [0, 0.885, 0.705, 0.727],
      [0.035, 0.9, 0.735, 0.775],
      [0.115, 0.92, 0.768, 0.818],
      [0.25, 0.93, 0.808, 0.857],
      [0.34, 0.93, 0.843, 0.878],
      [0.52, 0.93, 0.85, 0.88],
      [0.72, 0.93, 0.858, 0.888],
      [0.83, 0.93, 0.848, 0.892],
      [0.95, 0.91, 0.822, 0.872],
      [1, 0.885, 0.756, 0.8],
    ],
    // Base of windscreen, front roof, rear roof and base of rear window: z, y, half-width
    cabin: [
      [-0.93, 0.886, 0.69],
      [-0.25, 1.302, 0.565],
      [0.56, 1.312, 0.572],
      [1.33, 0.875, 0.68],
    ],
  },
  lancia: {
    stations: [
      [0, 0.9, 0.757, 0.774],
      [0.045, 0.92, 0.768, 0.79],
      [0.12, 0.93, 0.776, 0.806],
      [0.225, 0.93, 0.794, 0.826],
      [0.305, 0.93, 0.814, 0.838],
      [0.4, 0.93, 0.822, 0.844],
      [0.62, 0.93, 0.826, 0.848],
      [0.72, 0.93, 0.827, 0.85],
      [0.8, 0.93, 0.83, 0.858],
      [0.91, 0.93, 0.866, 0.895],
      [1, 0.905, 0.85, 0.88],
    ],
    cabin: [
      [-0.84, 0.846, 0.678],
      [-0.36, 1.297, 0.575],
      [1.1, 1.303, 0.592],
      [1.79, 0.892, 0.668],
    ],
  },
  audi: {
    stations: [
      [0, 0.895, 0.654, 0.674],
      [0.04, 0.91, 0.684, 0.718],
      [0.15, 0.93, 0.732, 0.79],
      [0.245, 0.93, 0.762, 0.806],
      [0.31, 0.93, 0.78, 0.818],
      [0.38, 0.93, 0.795, 0.824],
      [0.58, 0.93, 0.802, 0.836],
      [0.68, 0.93, 0.81, 0.846],
      [0.755, 0.93, 0.818, 0.86],
      [0.89, 0.93, 0.82, 0.866],
      [1, 0.905, 0.8, 0.842],
    ],
    cabin: [
      [-0.82, 0.824, 0.69],
      [-0.27, 1.268, 0.578],
      [0.62, 1.262, 0.588],
      [1.69, 0.846, 0.69],
    ],
  },
  peugeot: {
    stations: [
      [0, 0.9, 0.7, 0.716],
      [0.045, 0.92, 0.716, 0.74],
      [0.12, 0.93, 0.735, 0.77],
      [0.22, 0.93, 0.765, 0.8],
      [0.3, 0.93, 0.795, 0.82],
      [0.4, 0.93, 0.808, 0.83],
      [0.62, 0.93, 0.814, 0.836],
      [0.74, 0.93, 0.82, 0.842],
      [0.84, 0.93, 0.83, 0.855],
      [0.93, 0.93, 0.85, 0.876],
      [1, 0.905, 0.835, 0.862],
    ],
    cabin: [
      [-0.8, 0.832, 0.665],
      [-0.27, 1.286, 0.562],
      [1.1, 1.29, 0.578],
      [1.78, 0.89, 0.652],
    ],
  },
  mitsubishi: {
    stations: [
      [0, 0.89, 0.7, 0.722],
      [0.035, 0.905, 0.73, 0.77],
      [0.115, 0.92, 0.765, 0.815],
      [0.25, 0.93, 0.81, 0.86],
      [0.34, 0.93, 0.848, 0.884],
      [0.52, 0.93, 0.856, 0.888],
      [0.72, 0.93, 0.866, 0.898],
      [0.83, 0.93, 0.868, 0.905],
      [0.95, 0.915, 0.85, 0.895],
      [1, 0.89, 0.79, 0.83],
    ],
    cabin: [
      [-0.9, 0.89, 0.69],
      [-0.24, 1.325, 0.57],
      [0.86, 1.335, 0.578],
      [1.56, 0.89, 0.68],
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
