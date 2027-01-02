import { reliefHeight, reliefSpur, reliefLocal, reliefLocation, reliefSurveyUV, reliefUV } from './relief.js';
import { cropAt } from './geology/surface.js';
import { woodlandHabitat } from './flora/habitat.js';
import { openWoodland } from './flora/woodland.js';
import { bohemianMeadow } from './meadow.js';

// The country around a stage: its heights, what grows where and its pigments.
// The terrain, the planting and the hub map all ask here, so that a stage in
// another country only has to bring its own answers (world/regions).
const bohemia = {
  name: 'Hruboskalsko · DMR 5G',
  datum: 350,
  datumName: 'm · Bpv',
  // The aerial photograph of the distant hills, and how far they reach.
  photo: 'relief-ortho',
  reach: 2350,
  height: reliefHeight,
  spur: reliefSpur,
  uv: reliefUV,
  surveyUV: reliefSurveyUV,
  local: reliefLocal,
  location: reliefLocation,
  habitat: woodlandHabitat,
  crop: cropAt,
  meadow: bohemianMeadow,
  // Albedo of dry and of damp earth, and what lights the grain of a cut bank.
  soil: [[0.27, 0.2, 0.13], [0.13, 0.1, 0.075], [2.5, 1.95, 1.45]],
  // GLSL terms of the road surface. The paint keeps to the wooded part of a stage.
  road: {
    centreLine: 'step(.21,vRoadData.y)*(1.-step(.72,vRoadData.y))',
    sideLine: 'step(.18,vRoadData.y)*(1.-step(.69,vRoadData.y))',
    tint: '1.',
    edgeWear: .88,
    dust: 'vec3(.42,.345,.245)',
    shadedDust: 'vec3(.25,.21,.16)',
    stone: 'vec3(1.28,1.15,.97)',
  },
  // Share of the invented hummocks, cuttings and rolls beside the road.
  wild: 1,
  sward: 1,
  clarity: 1,
  // How high above the eye a morning mist reaches, and between which heights
  // the haze of the valley thins out.
  mistTop: 1e5,
  mistLayer: [4, 24],
};

const loaded = new Map();

// Only the stage that is driven, or shown on the map, downloads its region.
export async function loadLand({ site }) {
  const region = site.region || 'czech';
  if (!loaded.has(region)) {
    const [stage, canopy] = await Promise.all([
      site.region ? import(`./regions/${region}/index.js`) : import('./regions/czech/landmarks.js'),
      region === 'nevada' ? null : import(`./regions/${region}/woodland.js`),
    ]);
    const land = stage.land ?? bohemia;
    if (!site.region) {
      land.sandstoneTrail = stage.sandstoneTrail;
      land.village = stage.village;
    }
    if (canopy) land.woodland = openWoodland(canopy.woodland);
    loaded.set(region, land);
  }
  return landOf(site);
}

export function landOf({ region }) {
  if (!region) return bohemia;
  if (!loaded.has(region)) throw new Error('Load the land of ' + region + ' before its stage');
  return loaded.get(region);
}
