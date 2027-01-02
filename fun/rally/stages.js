import { MathUtils } from '../../assets/vendor/three/three.core.min.js';
import { createRouteLayout } from './route.js';
import { pavementDistance, pavementOffset, runoutLength } from './road-surface.js';
import { noise, roadsideRelief } from './world/geology/surface.js';
import { landOf } from './world/land.js';
import { createWaterways } from './world/brook.js';
import { populateWorld, populateWorldAsync } from './world/scenery.js';

export { STAGES } from './route.js';
export { loadLand } from './world/land.js';

const { clamp, lerp: mix } = MathUtils;
function smooth(lo, hi, x) {
  const t = clamp((x - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
}

export function createRoute(stage) {
  return prepareDrivingRoute(createRouteLayout(stage));
}

// The hub already sampled the road for the route map. Keep those exact
// samples when attaching the surveyed ground and the simulated driving world.
// A stage abroad needs its land loaded first (loadLand).
export function prepareDrivingRoute(layout) {
  const { length, sample, project, site } = layout;
  const land = landOf(site);
  const brook = createWaterways(site, length, sample);
  function heightAt(x, z, hint) {
    return heightAtProjection(x, z, project(x, z, hint));
  }
  function heightAtProjection(x, z, p) {
    const atGate = p.distance <= 0.001 || p.distance >= length - 0.001;
    // Projection clamps at the timing lines. Continue the grade for the
    // run-out, including points directly between the two road edges.
    const along = atGate ? (x - p.x) * Math.sin(p.heading) - (z - p.z) * Math.cos(p.heading) : 0;
    const offset = pavementDistance(x, z, p, length);
    const outside = Math.max(0, offset - p.width * 0.5);
    const extension = clamp(along, -runoutLength, runoutLength) * p.grade;
    const room = p.lateral > 0 ? p.roomRight : p.roomLeft;
    if (outside >= room) return brook.carve(x, z, p, land.height(x, z));
    const edge = outside < 8 ? pavementOffset(p, p.lateral) : 0;
    if (outside === 0) return p.y + edge + extension;
    const rolling =
      Math.sin(x * 0.011 + z * 0.003) * 5 + Math.sin(z * 0.014) * 3 + Math.sin(x * 0.037 - z * 0.019) * 1.8;
    const side = Math.sign(p.lateral);
    // Feather the earthworks into the measured DMR 5G terrain. Keep the
    // meadow approach open and gently introduce cut/fill beyond the verge.
    const meadow = 1 - smooth(180, 550, p.distance);
    const grade = (0.12 * Math.cos(p.distance / 178 - 0.24) + 0.05) * side * (1 - 0.8 * meadow);
    const shoulder = roadsideRelief(x, z, p.distance, p.lateral, outside, layout, land);
    const roadGrade = p.y + edge * (1 - smooth(1, 8, outside)) + extension + shoulder
      + (outside * grade + rolling * 0.6 * smooth(4, 36, outside)) * land.wild;
    // The earthworks end sooner in some places than in others.
    const reach = room * (0.6 + 0.4 * noise(x / 33, z / 29, 1523));
    const wild = land.height(x, z), away = smooth(Math.min(12, room * 0.3), reach, outside);
    // A high cutting or embankment breaks into buttresses with gullies between.
    const ridges = Math.abs(2 * noise(x / 13, z / 12, 2909) - 1) + 0.45 * Math.abs(2 * noise(x / 5.3, z / 5.7, 3221) - 1);
    const broken = Math.min(2.4, 0.2 * Math.abs(wild - roadGrade)) * 4 * away * (1 - away) * (0.6 - ridges);
    return brook.carve(x, z, p, mix(roadGrade, wild, away) + broken);
  }
  function fieldAt(x, z, hint) {
    const p = project(x, z, hint);
    return land.crop(x, z, p.offset - p.width * 0.5, land.habitat(layout.character(p.distance), p.lateral, x, z).cover);
  }
  return { ...layout, land, heightAt, heightAtProjection, fieldAt, obstacles: [], brook };
}

export function buildWorld(scene, stage, route, caps) {
  return populateWorld(scene, stage, route, caps);
}

export function buildWorldAsync(scene, stage, route, options) {
  return populateWorldAsync(scene, stage, route, options);
}
