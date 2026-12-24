/** Tyran: deterministic tile maps and reusable terrain/scenery sprites. */
import { MAP_TILE_SIZE, hashLevel, tileAt, terrainLight } from './tile-map.js';
import { TerrainSprites } from './terrain-sprites.js';
import { spritesReady, spriteRevision, spriteCell } from './sprite-assets.js';
import { StructureEffects } from './structure-effects.js';
import { BONUS_PALETTE, bonusBadge } from './bonus-sprites.js';

export const WORLDS = [
  { id: 'jungle', name: 'Emerald Frontier', subtitle: '01 / The Living Canopy', description: 'Ancient temples disappear beneath a vast emerald rainforest.', color: '#67f0b1', accent: '#b7ffcc', enemyColor: '#f05245', bossName: 'Canopy Devourer' },
  { id: 'snow', name: 'Polar Silence', subtitle: '02 / Frozen Signal', description: 'Glacial rivers cut through snowbound forests and abandoned outposts.', color: '#8bddff', accent: '#e3f8ff', enemyColor: '#ff3f9e', bossName: 'Frost Colossus' },
  { id: 'desert', name: 'Sunken Empire', subtitle: '03 / Sands of the Ancients', description: 'Cross golden dunes, ruined monuments and a forgotten empire.', color: '#ffc578', accent: '#ffe0a4', enemyColor: '#39e8ff', bossName: 'Dune Leviathan' },
  { id: 'paradise', name: 'Azure Archipelago', subtitle: '04 / Trouble in Paradise', description: 'Turquoise shallows, coral gardens and islands beneath drifting clouds.', color: '#51e5ed', accent: '#c1fff2', enemyColor: '#ff6338', bossName: 'Coral Dreadnought' },
  { id: 'asteroid', name: 'Shattered Orbit', subtitle: '05 / The Mining Belt', description: 'Navigate glittering debris fields and the wreckage of orbital industry.', color: '#b1a5ff', accent: '#e5ddff', enemyColor: '#74ed63', bossName: 'Orbital Crusher' },
  { id: 'mars', name: 'Red Horizon', subtitle: '06 / The Lost Colony', description: 'Dust storms sweep ochre canyons and silent colony domes.', color: '#ff957a', accent: '#ffd0a1', enemyColor: '#45f0cf', bossName: 'Martian Siegebreaker' },
  { id: 'volcanic', name: 'Inferno Foundry', subtitle: '07 / Into the Caldera', description: 'Rivers of molten rock feed a war machine buried in black basalt.', color: '#ff8055', accent: '#ffd28a', enemyColor: '#69cfff', bossName: 'Magma Titan' },
  { id: 'neon', name: 'Neon Afterlife', subtitle: '08 / City of Machines', description: 'Rain-slick avenues and holographic towers pulse beneath your wings.', color: '#f080ff', accent: '#8ff4ff', enemyColor: '#f4ff52', bossName: 'Metropolis Prime' },
  { id: 'alien', name: 'Luminous Garden', subtitle: '09 / A World That Dreams', description: 'Bioluminescent forests grow around crystals and impossible ruins.', color: '#c895ff', accent: '#6fffe0', enemyColor: '#c7ff57', bossName: 'The Bloom Sovereign' },
  { id: 'void', name: 'Obsidian Citadel', subtitle: '10 / The Last Light', description: 'The final fortress hangs over an abyss of shattered stars.', color: '#ffa6c8', accent: '#ffe0ee', enemyColor: '#ffc94f', bossName: 'Tyran, World Ender' },
];


const TILE = 800; // Eight rows of 100px map cells per cached strip.
const WIDTH = 1200; // Stable seeded districts; viewport coverage is independent.
const MARGIN = MAP_TILE_SIZE; // Actual offscreen cells cover lateral drift.
const PAD = 140;
const HIT_CELL = 160;
const PAINTED = .5;
const MAX_DAMAGE_SPRITES = 80; // 20.7 MiB: every damage appearance in the active sector, never all ten sectors.
const STRIP_POOL = 1; // Spare strips per plane: the row leaving the screen becomes the next row ahead.
const GROUND_STEPS = 8; // four ground slices, three neighbouring bands, publish
const SCENERY_STEPS = 6; // terrain blit, three neighbouring bands, publish, GPU upload
// The light shaft is a slanted band inside a mostly transparent sprite. Each
// horizontal slice submits only the band's own columns (plus a filter guard).
const SHAFT_SLICES = Array.from({length:8},(_,k)=>{
  const y0=k*64,y1=y0+64,left=Math.max(0,Math.floor(120*y0/512)-2),right=Math.min(256,Math.ceil(32+224*y1/512)+2);
  return {sx:left,sy:y0,sw:right-left,sh:64};
});
const TAU = Math.PI * 2;
export const PARALLAX_LAYERS = Object.freeze([
  { id:'ground', label:'Terrain and scenery', speed:1, x:1 },
  { id:'atmosphere', label:'Clouds and their ground shadows', speed:1.32, x:1.8 },
  { id:'foreground', label:'High cloud wisps and weather', speed:1.85, x:3.1 },
].map(Object.freeze));
const PALETTES = [
  { base:'#102e2c', low:'#09201f', mid:'#214c3d', high:'#406e44', water:'#0b4b53', shore:'#387f6e', fog:'#aecdc5', props:['tree','palm','temple','fern','bunker','tree'] },
  { base:'#7899a6', low:'#536e82', mid:'#a7c3ca', high:'#dce9e6', water:'#366b86', shore:'#b4e4e5', fog:'#d8f3ff', props:['pine','pine','ice','station','rock','radar'] },
  { base:'#987047', low:'#694c38', mid:'#bb9059', high:'#dfb879', water:'#565c59', shore:'#d7af72', fog:'#f2c687', props:['cactus','ruin','rock','temple','cactus','bunker'] },
  { base:'#086171', low:'#064656', mid:'#087f8b', high:'#27a8ad', water:'#128ca2', shore:'#61ded5', fog:'#e1ffff', props:['palm','palm','coral','hut','rock','station'] },
  { base:'#111626', low:'#080d1b', mid:'#27283e', high:'#696175', water:'#141a30', shore:'#3b4664', fog:'#aa9fc6', props:['asteroid','asteroid','crystal','satellite','station','asteroid'] },
  { base:'#854d3c', low:'#52332f', mid:'#a66348', high:'#c78559', water:'#603e37', shore:'#c78458', fog:'#f4af81', props:['rock','dome','rock','solar','radar','station'] },
  { base:'#29252b', low:'#151920', mid:'#3d3035', high:'#61504b', water:'#d54723', shore:'#ed7436', fog:'#b96753', props:['basalt','vent','refinery','basalt','crystal','radar'] },
  { base:'#192138', low:'#101a2c', mid:'#27304a', high:'#46526a', water:'#111a2e', shore:'#4c507e', fog:'#8195bb', props:['building','building','tower','building','solar','station'] },
  { base:'#252243', low:'#141c32', mid:'#43304e', high:'#69516c', water:'#24545b', shore:'#449879', fog:'#b4b6ef', props:['mushroom','crystal','alienTree','mushroom','temple','pod'] },
  { base:'#171823', low:'#090f1a', mid:'#292633', high:'#4b4656', water:'#171b2d', shore:'#6b4b64', fog:'#b291bb', props:['pylon','fortress','crystal','pylon','station','ruin'] },
];

function random(seed) {
  let a = seed >>> 0;
  return () => { a += 0x6D2B79F5; let t = a; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const clamp = (n,a,b) => Math.max(a,Math.min(b,n));
function canvas(w,h) { const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w,h) : document.createElement('canvas'); c.width=w; c.height=h; return c; }
// Clouds retain full-resolution pixels; cached guarded bounds exclude only
// transparent margins from repeated large sprite draws. Two source pixels keep
// GPU bilinear filtering inside the original image on every cropped edge.
// Native Canvas keeps its existing image-filtering and draw commands unchanged.
function cloudBounds(left,top,right,bottom,width,height,padding=2) {
  left=Math.max(0,Math.floor(left)-padding);top=Math.max(0,Math.floor(top)-padding);
  right=Math.min(width,Math.ceil(right)+padding);bottom=Math.min(height,Math.ceil(bottom)+padding);
  return right>left&&bottom>top?{x:left,y:top,width:right-left,height:bottom-top}:null;
}
function cloudPixelBounds(data,width,height) {
  let left=width,top=height,right=-1,bottom=-1;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(data[(y*width+x)*4+3]){
    left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x+1);bottom=Math.max(bottom,y+1);
  }
  return cloudBounds(left,top,right,bottom,width,height);
}
function drawCloudImage(c,source,x,y,width,height) {
  const b=source._tyranAlphaBounds;
  if(!b||typeof c.prewarm!=='function'){c.drawImage(source,x,y,width,height);return;}
  c.drawImage(source,b.x,b.y,b.width,b.height,
    x+b.x*width/source.width,y+b.y*height/source.height,
    b.width*width/source.width,b.height*height/source.height);
}
function circle(c,x,y,r,color) { c.fillStyle=color; c.beginPath(); c.arc(x,y,r,0,TAU); c.fill(); }
function ellipse(c,x,y,rx,ry,color) { c.fillStyle=color; c.beginPath(); c.ellipse(x,y,rx,ry,0,0,TAU); c.fill(); }
function polygon(c,points,fill,stroke=null,width=1) { c.beginPath(); points.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y)); c.closePath(); if(fill){c.fillStyle=fill;c.fill();} if(stroke){c.strokeStyle=stroke;c.lineWidth=width;c.stroke();} }
function line(c,pts,color,width=1) { c.beginPath();pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.strokeStyle=color;c.lineWidth=width;c.stroke(); }
function glow(c,x,y,r,color,alpha=0.3) { const g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,color);g.addColorStop(1,'transparent');c.globalAlpha=alpha;circle(c,x,y,r,g);c.globalAlpha=1; }
function blob(c,x,y,rx,ry,fill,rng,detail=16) { const p=[]; for(let i=0;i<detail;i++){const a=i/detail*TAU;const d=.77+rng()*.23;p.push([x+Math.cos(a)*rx*d,y+Math.sin(a)*ry*d]);} polygon(c,p,fill);return p; }
const STRUCTURES = new Set(['temple','bunker','station','radar','dome','solar','refinery','building','tower','pylon','fortress','hut','satellite']);
const EMISSIVE = new Set(['crystal','pylon','mushroom','radar','tower','vent']);
const NATURE_SPRITES = Object.freeze(['tree','alienTree','palm','pine','fern','cactus','mushroom','pod','ice','crystal','rock','asteroid','basalt','vent','coral','cloud']);
const STRUCTURE_SPRITES = Object.freeze(['temple','ruin','bunker','station','radar','dome','solar','refinery','building','tower','pylon','fortress','hut','satellite','crawler','hauler']);
const STRUCTURE_SPRITE_SET = new Set(STRUCTURE_SPRITES);
const EMISSIVE_STAGE_POWER = Object.freeze([1, .52, .19, 0]);
const STRUCTURE_ATLASES = Object.freeze(['structures','structureLight','structureHeavy']);
const STRUCTURE_STRENGTH = Object.freeze({temple:1.5,ruin:.7,bunker:1.8,station:1.35,radar:.9,dome:1.05,solar:.7,refinery:1.55,building:1.4,tower:1.15,pylon:.85,fortress:2.2,hut:.65,satellite:.9,crawler:1.55,hauler:1.15});
export const BUILDING_DURABILITY_MULTIPLIER = 2.5;
const BUILDINGS = new Set(STRUCTURE_SPRITES.filter(type=>type!=='crawler'&&type!=='hauler'));
export function structureDurability(type,size) {
  const armor=size*size*.085*(STRUCTURE_STRENGTH[type]||1);
  return Math.round(armor*(BUILDINGS.has(type)?BUILDING_DURABILITY_MULTIPLIER:1));
}
export function structureStage({hp,maxHp}) {
  const health=hp/maxHp;
  return health<=0?3:health<=.35?2:health<=.7?1:0;
}
const FOLIAGE = new Set(['tree','alienTree','palm','pine','fern','cactus','mushroom','pod','coral']);
const rgb = hex => [1,3,5].map(offset=>parseInt(hex.slice(offset,offset+2),16));
const mixColor = (a,b,t) => a.map((channel,i)=>channel+(b[i]-channel)*t);
// Each biome alternates between open country, natural formations and inhabited sites.
const DISTRICTS = [
  [['tree','fern','tree','palm'],['temple','ruin','fern','tree'],['bunker','radar','tree','fern'],['palm','fern','rock']],
  [['pine','pine','rock'],['ice','ice','rock'],['station','radar','solar','pine'],['pine','ice']],
  [['cactus','rock','cactus'],['temple','ruin','rock'],['bunker','solar','radar'],['rock','ruin','cactus']],
  [['palm','hut','palm'],['coral','coral','rock'],['station','solar','hut','palm'],['palm','coral']],
  [['asteroid','asteroid','crystal'],['satellite','station','asteroid'],['crystal','asteroid'],['asteroid','satellite']],
  [['rock','rock'],['dome','solar','station','radar'],['rock','crystal'],['station','solar','dome']],
  [['basalt','vent','basalt'],['refinery','radar','basalt'],['crystal','vent'],['basalt','refinery']],
  [['building','tower','building'],['solar','station','building'],['tower','tower','building'],['building','radar','station']],
  [['mushroom','alienTree','pod'],['crystal','crystal','mushroom'],['temple','pod','alienTree'],['alienTree','mushroom']],
  [['pylon','fortress','pylon'],['ruin','crystal','station'],['fortress','pylon'],['crystal','pylon','ruin']],
];
// Low ground cover uses its own random stream. It never enters the damage ledger.
const GROUND_DETAILS = [
  ['fern','fern','rock','tree'], ['rock','ice','pine'], ['rock','rock','cactus'],
  ['coral','rock','palm'], ['asteroid','rock','crystal'], ['rock','rock','crystal'],
  ['basalt','basalt','vent'], ['rock','basalt','rock'], ['pod','mushroom','crystal','fern'],
  ['basalt','rock','crystal'],
];
const ACTIVE_STRUCTURES = new Set(['bunker','station','radar','dome','solar','refinery','building','tower','pylon','fortress','satellite','crawler','hauler']);
const VENTED_STRUCTURES = new Set(['station','refinery','building','fortress']);
const SITE_BONUSES = Object.freeze(['rapid','invulnerable','repair','credit']);
function siteHash(id) {
  let hash=2166136261;
  for(let i=0;i<id.length;i++)hash=Math.imul(hash^id.charCodeAt(i),16777619);
  return hash>>>0;
}

/** Seeded terrain and scenery share one ground plane; only atmosphere drifts. */
export class WorldRenderer {
  constructor() {
    this.detailScale=1;this.preferredDetailScale=1;this.viewportWidth=WIDTH;this.mapWidth=WIDTH;
    this.tiles=new Map();this.pendingTiles=new Map();this.bands=new Map();this.sprites=new Map();this.damageSpriteKeys=new Set();
    this.sceneryLayers=[new Map()];this.sceneryDirty=new Map();this.pendingScenery=new Map();
    // Evicted strips are repainted for the next row instead of allocating new
    // surfaces (and new GPU textures) during flight.
    this.tilePool=[];this.stripPool=[];this.gpu=null;this.ground=null;this.draining=false;
    // Resident rows whose artwork changed: they keep drawing until a staged repaint replaces them.
    this.staleTiles=new Set();this.staleStrips=new Set();
    // Menus and the shop preview the world while it is still being prepared:
    // a missing strip is queued and skipped for a frame, never built inside one.
    this.deferStrips=false;
    // Strips a frame had to finish or build on demand: zero means streaming kept ahead of the viewport.
    this.syncStrips=0;
    this.layerViews=[{zoom:1,x:0,y:0,first:0,last:0}];
    this.hitBuckets=new Map();this.visibleProps=[];this.damage=new Map();this.destroyed=new Set();this.turretActivity=new Map();
    // Legacy callers may still ask for a terminal damage sprite. Share one
    // transparent pixel instead of allocating or rendering destroyed-site art.
    this.emptyScenerySprite=canvas(1,1);
    this.setWorld(0);
  }
  setWorld(index, seed='tyran-v2') {
    const nextIndex=((Math.floor(Number(index)||0)%WORLDS.length)+WORLDS.length)%WORLDS.length;
    const nextHash=hashLevel(WORLDS[nextIndex].id,seed),reuse=this.index===nextIndex&&this.levelHash===nextHash;
    this.index=nextIndex;
    this.world=WORLDS[this.index];this.palette=PALETTES[this.index];
    this.seed=seed;this.levelHash=nextHash;
    if(!reuse||this.damage.size||this.destroyed.size){
      this.bands.clear();this.hitBuckets.clear();
      this.resetSceneryLayers();
    }
    this.damage.clear();this.destroyed.clear();this.visibleProps.length=0;this.turretActivity.clear();this.sceneryDirty.clear();
    this.scale=1;this.scroll=0;this.parallaxX=0;
    // A preview or retry reuses immutable artwork while resetting destruction.
    if(reuse)return;
    this.releaseGpuSources();
    this.warmEpoch=(this.warmEpoch||0)+1;this.warmJobs=[];this.warmKeys=new Set();this.warmPending=false;this.flightAssetsQueued=false;this.resetTiles();
    this.terrain=new TerrainSprites(this.index,this.palette);this.ground?.setBiome(this.index,this.palette,this.terrain.colors,this.levelHash);this.sprites.clear();this.damageSpriteKeys.clear();this.activitySprites=new Map();this.fixtureDone=new Set();this.clouds=[];
    this.extendClouds();
    this.cloudSprite=this.makeCloud();this.cloudShadowSprite=this.makeCloudShadow();this.lightSprite=this.makeLight();this.radarSweepSprite=this.makeRadarSweep();
    this.structureEffects=new StructureEffects(this.index,this.palette,this.world.accent);
    this.siteSprites=this.makeGroundSiteSprites();
    this.shaftSprite=this.makeShaft();this.vignetteSprite=this.makeVignette();this.substrateSprite=this.makeSubstrate();
    this.assetRevision=spriteRevision;
    this.ready=spritesReady.then(()=>{
      if(this.index===nextIndex&&this.levelHash===nextHash)this.refreshSpriteAssets();
    });
    // The first frames draw these at once, so they go ahead of the terrain materials.
    this.queueGpuUpload();this.warmScenery();
    if(!this.ground)for(let material=0;material<4;material++)for(let variant=0;variant<6;variant++)this.queueWarm(`material:${material}:${variant}`,()=>this.terrain.getMaterial(material,variant),false,true);
  }
  /** Upload the sector's atmosphere sprites before its first preview frame draws them; the renderer is known after the first sweep. */
  queueGpuUpload() {this.queueWarm('gpu:sector',()=>{if(this.gpu)this.warmGpuSources(this.gpu);},false,true);}
  /** Free the renderer's copies of this sector's artwork before the next sector replaces it. */
  releaseGpuSources() {
    const gpu=this.gpu;if(!gpu)return;
    for(const source of [this.cloudSprite,this.cloudShadowSprite,this.lightSprite,this.radarSweepSprite,this.shaftSprite,this.vignetteSprite,this.siteSprites.supplyHalo,
      ...this.activitySprites.values(),...this.structureEffects.sources(),...this.sprites.values()])gpu.release(source);
  }
  warmGpuSources(gpu) {
    this.gpu = gpu;
    this.updateDetailScale();
    if(gpu.usable)this.useGround(gpu.ground||null);
    gpu.prewarm([...(this.ground?[]:this.sceneryLayers[0].values()), this.cloudSprite, this.cloudShadowSprite,
      this.lightSprite, this.radarSweepSprite, this.shaftSprite, this.vignetteSprite,
      this.structureEffects.light, this.structureEffects.heat, this.structureEffects.fire,
      this.structureEffects.smoke, ...this.structureEffects.fixtures.values(), ...this.structureEffects.fixtureGlows.values(),
      ...this.activitySprites.values(), this.siteSprites.supplyHalo, ...Object.values(this.siteSprites.badges)]);
  }
  warmScenery(damage=false) {
    const types=new Set([...this.palette.props,...DISTRICTS[this.index].flat(),...GROUND_DETAILS[this.index],'crawler','hauler']);
    for(const type of types)for(let variant=0;variant<5;variant++){
      this.queueWarm(`sprite:${type}:${variant}:0`,()=>this.getSprite(type,variant));
      this.queueWarm(`foundation:${type}:${variant}`,()=>this.structureEffects.getFoundation(type,variant));
      if(variant===0)this.queueWarm(`fixture:${type}`,()=>{
        const effects=this.structureEffects,made=[effects.getFixtures(type),effects.getFixtureGlow(type),this.getActivitySprite(type,false),this.getActivitySprite(type,true)];
        this.gpu?.prewarm(made);this.fixtureDone.add(type);
      },false,true);
      if(damage&&BUILDINGS.has(type))for(let stage=1;stage<=2;stage++){
        this.queueWarm(`sprite:${type}:${variant}:${stage}`,()=>this.getSprite(type,variant,stage));
      }
    }
  }
  warmFlightAssets() {
    if(this.flightAssetsQueued)return;
    this.flightAssetsQueued=true;
    if(!this.ground)for(let material=0;material<4;material++)for(let variant=0;variant<6;variant++){
      this.queueWarm(`material:${material}:${variant}`,()=>this.terrain.getMaterial(material,variant),false,true);
      if(material)for(let mask=1;mask<15;mask++)this.queueWarm(`edge:${material}:${variant}:${mask}`,()=>this.terrain.get(material,variant,mask),false,true);
    }
    this.warmScenery(true);
  }
  refreshSpriteAssets() {
    if(this.assetRevision===spriteRevision)return;
    this.assetRevision=spriteRevision;
    for(const source of [this.cloudSprite,this.cloudShadowSprite,...this.sprites.values()])this.gpu?.release(source);
    this.sprites.clear();this.damageSpriteKeys.clear();
    this.warmEpoch++;this.warmJobs=[];this.warmKeys.clear();this.warmPending=false;this.flightAssetsQueued=false;
    this.terrain.materials.clear();this.terrain.edges.clear();
    this.ground?.setBiome(this.index,this.palette,this.terrain.colors,this.levelHash);
    // Sprite atlases finish one sheet at a time, sometimes in flight. Resident
    // strips keep drawing with the previous artwork while staged repaints
    // replace them row by row; nothing is rebuilt inside a frame.
    for(const row of this.tiles.keys())this.staleTiles.add(row);
    for(const row of this.sceneryLayers[0].keys())this.staleStrips.add(row);
    this.dropPendingStrips();
    this.cloudSprite=this.makeCloud();this.cloudShadowSprite=this.makeCloudShadow();this.queueGpuUpload();this.warmScenery();
  }
  /** Abandon staged builds whose jobs were dropped; the next frame queues them again. */
  dropPendingStrips() {
    for(const state of this.pendingTiles.values())this.recycleStrip(this.tilePool,state.out);
    for(const state of this.pendingScenery.values())this.recycleStrip(this.stripPool,state.out);
    this.pendingTiles.clear();this.pendingScenery.clear();
  }
  clearStripCaches(geometry=false) {
    this.resetTiles();
    this.warmJobs=this.warmJobs.filter(job=>!job.key.startsWith('terrain:')&&!job.key.startsWith('scenery:'));
    this.warmKeys=new Set(this.warmJobs.map(job=>job.key));
    this.resetSceneryLayers();this.sceneryScratch=null;
    // Pooled surfaces only fit the dimensions they were made for.
    for(const pool of [this.tilePool,this.stripPool]){for(const surface of pool)this.discardStrip(surface);pool.length=0;}
    if(geometry){this.bands.clear();this.hitBuckets.clear();this.visibleProps.length=0;}
    this.staleTiles.clear();this.staleStrips.clear();
  }
  stripWidth() {return (this.mapWidth+MARGIN*2)*this.detailScale;}
  /** A strip surface for the current dimensions, reusing an evicted one when possible. */
  takeStrip(pool) {
    const width=this.stripWidth(),height=TILE*this.detailScale;
    while(pool.length){const surface=pool.pop();if(surface.width===width&&surface.height===height&&(!surface.ground||surface.generation===this.gpu.generation))return surface;this.discardStrip(surface);}
    return this.ground?this.ground.createStrip(width,height):canvas(width,height);
  }
  discardStrip(surface) {if(surface.ground)surface.release();else this.gpu?.release(surface);}
  /** Shader terrain when the renderer offers it. Strips belong to one renderer, so a change drops them all. */
  useGround(ground) {
    const current=!ground||this.groundGeneration===this.gpu.generation;
    if(ground===this.ground&&current)return;
    // Strips lost with their context cannot be pooled; the others are deleted.
    this.clearStripCaches();this.ground=ground;this.groundGeneration=ground?this.gpu.generation:0;
    if(ground)ground.setBiome(this.index,this.palette,this.terrain.colors,this.levelHash);
  }
  recycleStrip(pool,surface) {
    if(!surface)return;
    if(surface.width===this.stripWidth()&&surface.height===TILE*this.detailScale&&pool.length<STRIP_POOL)pool.push(surface);
    else this.discardStrip(surface);
  }
  resetTiles() {
    for(const surface of this.tiles.values())this.recycleStrip(this.tilePool,surface);
    for(const state of this.pendingTiles.values())this.recycleStrip(this.tilePool,state.out);
    this.tiles.clear();this.pendingTiles.clear();this.staleTiles.clear();
  }
  resetSceneryLayers() {
    for(const layer of this.sceneryLayers){for(const surface of layer.values())this.recycleStrip(this.stripPool,surface);layer.clear();}
    for(const state of this.pendingScenery.values())this.recycleStrip(this.stripPool,state.out);
    this.pendingScenery.clear();this.sceneryDirty.clear();this.staleStrips.clear();
  }
  /** True while the row ahead is within half a strip of entering the viewport. */
  rowImminent(row) {return -this.scroll-(row+1)*TILE<TILE*.45;}
  updateDetailScale() {
    // Preserve the GPU renderer on devices below the general 8192-pixel cap.
    // Both dimensions must fit before selecting higher-density terrain.
    const deviceLimit=this.gpu?.maxTextureSize;
    const limit=Number.isFinite(deviceLimit)&&deviceLimit>0?Math.min(8192,deviceLimit):8192;
    const scale=(this.mapWidth+MARGIN*2)*this.preferredDetailScale<=limit
      &&TILE*this.preferredDetailScale<=limit?this.preferredDetailScale:1;
    if(scale===this.detailScale)return;
    this.detailScale=scale;this.clearStripCaches();
  }
  setDetailScale(pixelWidth,quality='high') {
    this.preferredDetailScale=quality==='high'&&pixelWidth>1600?2:1;
    this.updateDetailScale();
  }
  setViewport(width) {
    this.viewportWidth=Number.isFinite(width)&&width>0?width:WIDTH;
    const mapWidth=Math.ceil(this.viewportWidth/MAP_TILE_SIZE)*MAP_TILE_SIZE;
    if(mapWidth===this.mapWidth)return;
    this.mapWidth=mapWidth;this.clearStripCaches(true);this.updateDetailScale();this.extendClouds();
  }
  extendClouds() {
    const groups=Math.ceil(this.mapWidth/WIDTH);
    this.clouds=[];
    for(let group=0;group<groups;group++){
      const rng=random(this.levelHash^Math.imul(group,0x731d5a39));
      for(let i=0;i<7;i++)this.clouds.push({x:group*WIDTH+rng()*WIDTH,y:rng()*1500,r:150+rng()*160,phase:rng()*TAU});
    }
  }
  queueWarm(key,work,urgent=false,first=false) {
    if(this.warmKeys.has(key))return;
    this.warmKeys.add(key);
    // Strip steps go first so streaming never waits behind sprite warm-ups. Jobs that strips and the first frames
    // depend on (terrain materials and masks, a sector's fixtures) lead even those: a strip that met a missing
    // material would paint every one of them inside a single step.
    const job={key,work,first};
    if(first||urgent){let at=0;while(at<this.warmJobs.length&&this.warmJobs[at].first)at++;this.warmJobs.splice(at,0,job);}
    else this.warmJobs.push(job);
    this.runWarmQueue();
  }
  takeJob() {
    const job=this.warmJobs.shift();this.warmKeys.delete(job.key);
    return job;
  }
  /** Take and run the next job. The renderer checks its uploads at the next frame instead of waiting for the driver here. */
  runNext() {
    const job=this.takeJob(),gpu=this.gpu;
    if(!gpu){job.work();return;}
    gpu.deferChecks=true;
    try{job.work();}finally{gpu.deferChecks=false;}
  }
  restoreDamage(damage=[], destroyed=[], sceneryVersion=3) {
    // A prop owns either remaining HP or a destroyed marker, never both. Normalize
    // older saves that wrote destroyed IDs to both collections (including zero HP).
    this.damage=new Map();this.destroyed=new Set(destroyed);
    for(const [id,hp] of damage){
      if(hp<=0)this.destroyed.add(id);
      else if(!this.destroyed.has(id))this.damage.set(id,hp);
    }
    this.turretActivity.clear();
    this.bands.clear();this.hitBuckets.clear();this.visibleProps.length=0;
    this.resetSceneryLayers();
    if(sceneryVersion<3){
      // Versions 1 and 2 used linear health and the previous size-based armor.
      // Preserve remaining-health percentages when upgrading to tougher buildings.
      // Visit only damaged rows, then discard their transient geometry immediately.
      const rows=new Set([...this.damage.keys()].map(id=>Number(id.split(':')[1])).filter(Number.isFinite));
      for(const row of rows){
        for(const prop of this.getBand(row))if(this.damage.has(prop.id)&&STRUCTURE_SPRITES.includes(prop.type)){
          if(sceneryVersion===2&&!BUILDINGS.has(prop.type))continue;
          const oldMaxHp=sceneryVersion<2
            ?STRUCTURES.has(prop.type)?45+prop.size*.45:12+prop.size*.22
            :Math.round(prop.size*prop.size*.085*(STRUCTURE_STRENGTH[prop.type]||1));
          const health=clamp(this.damage.get(prop.id)/oldMaxHp,0,1);
          let hp=health*prop.maxHp;
          const before=structureStage({hp:health,maxHp:1}),after=structureStage({hp,maxHp:prop.maxHp});
          // Multiplication can move an exact 35%/70% boundary by one floating
          // point unit; preserve its original appearance through that rounding.
          if(before!==after)hp+=(after>before?1:-1)*Number.EPSILON*prop.maxHp;
          this.damage.set(prop.id,hp);
        }
        this.bands.clear();this.hitBuckets.clear();
      }
    }
  }
  prepare(width,height,scroll=0) {
    if(this.gpu?.usable)this.useGround(this.gpu.ground||null);
    this.setViewport(width);this.warmFlightAssets();
    const h=height,first=Math.floor(-scroll/TILE),last=Math.floor((h-scroll)/TILE);
    this.warmFirst=first-1;this.warmLast=last+1;
    // One complete strip leads the viewport, giving several seconds to
    // prepare the next strip even at late-mission speed. Geometry stays bounded.
    for(let row=Math.floor(-scroll/TILE)-1;row<=Math.floor((h-scroll)/TILE);row++)this.queueTerrain(row);
    for(let row=first-1;row<=last;row++){
      if(!this.sceneryLayers[0].has(row)||this.sceneryDirty.has(row))this.queueScenery(row);
    }
    // Damage copies into this shared buffer, never allocating it on a first hit.
    this.queueWarm('scenery:scratch',()=>{
      if(!this.sceneryScratch&&!this.ground)this.sceneryScratch=canvas((this.mapWidth+MARGIN*2)*this.detailScale,TILE*this.detailScale);
    });
  }
  /** Complete preparation before entering play; menu/shop idle work usually did it already. */
  prepareFlight(width,height,scroll=0) {
    this.refreshSpriteAssets();this.prepare(width,height,scroll);
    this.draining=true;
    try{while(this.warmJobs.length)this.runNext();}
    finally{this.draining=false;}
  }
  /** Yield between small batches while loading, independent of browser idle support. */
  async prepareReady(width,height,scroll=0) {
    await this.ready;
    // Begin in a task of its own: the caller's click or frame has already used part of its budget.
    await new Promise(resolve=>setTimeout(resolve,0));
    const epoch=this.warmEpoch;this.prepare(width,height,scroll);
    while(epoch===this.warmEpoch&&this.warmJobs.length){
      const start=performance.now();
      this.draining=true;
      try{
        do this.runNext();
        while(this.warmJobs.length&&performance.now()-start<6);
      }finally{this.draining=false;}
      if(this.warmJobs.length)await new Promise(resolve=>setTimeout(resolve,0));
    }
  }
  /** Spend a frame's spare time on queued preparation; each job runs at most once per slice. */
  runWarmSlice(budgetMs=1.5) {
    let remaining=this.warmJobs.length;
    if(!remaining)return 0;
    const start=performance.now();let ran=0;
    do{this.runNext();ran++;}
    while(--remaining>0&&this.warmJobs.length&&performance.now()-start<budgetMs);
    return ran;
  }
  queueTerrain(row,replace=false) {
    // Shader strips bake their own ground.
    if(this.ground){this.staleTiles.delete(row);return;}
    if(this.pendingTiles.has(row)||(this.tiles.has(row)&&!replace))return;
    const state={out:null,next:0,waits:0};this.pendingTiles.set(row,state);
    const key=`terrain:${row}`;
    const work=()=>{
      if(this.pendingTiles.get(row)!==state)return;
      // In flight, wait briefly for the strip leaving the screen instead of
      // allocating (and later uploading into) a brand new surface.
      if(!state.out&&!this.tilePool.length&&!this.draining&&!replace&&state.waits++<90&&!this.rowImminent(row)){this.queueWarm(key,work);return;}
      if(!state.out)state.out=this.takeStrip(this.tilePool);
      this.paintTerrainRow(state.out,row,state.next++);
      if(state.next===TILE/MAP_TILE_SIZE){
        const previous=this.tiles.get(row);
        if(previous&&previous!==state.out)this.recycleStrip(this.tilePool,previous);
        this.tiles.set(row,state.out);this.pendingTiles.delete(row);this.staleTiles.delete(row);
      }
      else this.queueWarm(key,work,true);
    };
    this.queueWarm(key,work,true);
  }
  queueScenery(row,replace=false) {
    const key=`scenery:0:${row}`;
    if(this.pendingScenery.has(row))return;
    const state={out:null,step:0,waits:0,replace};
    if(replace||!this.sceneryLayers[0].has(row))this.pendingScenery.set(row,state);
    const work=()=>{
      const staged=this.pendingScenery.get(row)===state;
      if(row<this.warmFirst||row>this.warmLast){
        if(staged){this.pendingScenery.delete(row);this.recycleStrip(this.stripPool,state.out);}
        return;
      }
      if(!staged){
        // A damage refresh of a resident strip, or a build superseded by a reset.
        if(this.sceneryDirty.has(row)&&this.sceneryLayers[0].has(row))this.getSceneryLayer(row,this.getBand(row));
        return;
      }
      if(state.step<=4){
        // A fused strip needs finished terrain. Let the existing row jobs finish
        // instead of synchronously baking the remaining terrain during flight.
        if(!this.ground&&(!this.tiles.has(row)||(replace&&this.staleTiles.has(row)))){this.queueTerrain(row,replace);this.queueWarm(key,work);return;}
        if(!state.out&&!this.stripPool.length&&!this.draining&&!replace&&state.waits++<90&&!this.rowImminent(row)){this.queueWarm(key,work);return;}
      }
      this.advanceScenery(row,state);
      if(state.step<(this.ground?GROUND_STEPS:SCENERY_STEPS))this.queueWarm(key,work,true);
      else this.pendingScenery.delete(row);
    };
    this.queueWarm(key,work,true);
  }
  /** Repaint rows whose artwork changed: visible rows first, then the row ahead, one row at a time. */
  queueStaleStrips(first,last) {
    for(const rows of [this.staleTiles,this.staleStrips])for(const row of rows)if(row<first-1||row>last)rows.delete(row);
    for(let i=0;i<=last-first+1;i++){
      const row=i<=last-first?first+i:first-1;
      if(!this.staleTiles.has(row)&&!this.staleStrips.has(row))continue;
      if(this.staleTiles.has(row))this.queueTerrain(row,true);
      if(this.staleStrips.has(row))this.queueScenery(row,true);
      return;
    }
  }
  /** One small step of a fused strip: blit, three neighbouring bands, publish, upload. */
  advanceScenery(row,state) {
    if(this.ground){this.advanceGround(row,state);return;}
    const d=this.detailScale,width=this.mapWidth+MARGIN*2,step=state.step++;
    if(step===0){
      const out=state.out=this.takeStrip(this.stripPool),c=out.getContext('2d',{alpha:false});
      c.setTransform(d,0,0,d,0,0);
      if(c.getContextAttributes?.().alpha===false)out._tyranOpaque=true;
      c.drawImage(this.getTile(row),0,0,width,TILE);
      return;
    }
    if(step<=3){
      const c=state.out.getContext('2d',{alpha:false});c.setTransform(d,0,0,d,0,0);
      this.paintSceneryBand(c,row,row-2+step,null);
      return;
    }
    if(step===4){
      const out=state.out,previous=this.sceneryLayers[0].get(row);
      // A replacement keeps any damage rectangle marked since its bands were
      // painted; the next draw repaints that rectangle on the new strip.
      if(!state.replace)this.sceneryDirty.delete(row);
      if(previous&&previous!==out)this.recycleStrip(this.stripPool,previous);
      this.sceneryLayers[0].set(row,out);this.staleStrips.delete(row);
      out._tyranTextureVersion=(out._tyranTextureVersion||0)+1;out._tyranTextureDirty=null;
      return;
    }
    if(this.gpu)this.gpu.prewarm(state.out);
  }
  /** The same staged build for a shader strip: ground in slices, three bands of scenery, then publish. */
  advanceGround(row,state) {
    const step=state.step++,rows=MAP_TILE_SIZE*2,ground=GROUND_STEPS-4;
    state.out||=this.takeStrip(this.stripPool);
    if(step<ground)this.ground.bake(state.out,-MARGIN,row*TILE,this.detailScale,0,step*rows,this.mapWidth+MARGIN*2,rows);
    else if(step<ground+3)this.paintGroundScenery(state.out,row,row-1+step-ground);
    else{
      const previous=this.sceneryLayers[0].get(row);
      if(!state.replace)this.sceneryDirty.delete(row);
      if(previous&&previous!==state.out)this.recycleStrip(this.stripPool,previous);
      this.sceneryLayers[0].set(row,state.out);this.staleStrips.delete(row);
    }
  }
  paintGroundScenery(strip,row,sourceRow,bounds=null) {
    const d=this.detailScale,clip=bounds&&{x:Math.floor(bounds.x*d),y:Math.floor(bounds.y*d),width:Math.ceil(bounds.width*d),height:Math.ceil(bounds.height*d)};
    this.gpu.drawInto(strip,c=>{
      c.setTransform(d,0,0,d,0,0);
      this.paintSceneryBand(c,row,sourceRow,bounds&&{left:bounds.x-MARGIN,right:bounds.x+bounds.width-MARGIN,top:bounds.y+row*TILE,bottom:bounds.y+bounds.height+row*TILE});
    },clip);
  }
  runWarmQueue() {
    if(this.warmPending||!this.warmJobs.length)return;
    this.warmPending=true;const epoch=this.warmEpoch;
    const run=deadline=>{
      if(epoch!==this.warmEpoch)return;
      this.warmPending=false;const start=performance.now();let remaining=this.warmJobs.length;
      // A forced (timed-out) callback runs one job, so a saturated frame loop
      // still progresses without inheriting a long task. Jobs that wait for
      // a pooled surface re-queue themselves and run at most once per pass.
      while(remaining-->0&&this.warmJobs.length){
        this.runNext();
        if(deadline.didTimeout||deadline.timeRemaining()<=3||performance.now()-start>=3)break;
      }
      this.runWarmQueue();
    };
    if(typeof requestIdleCallback==='function')requestIdleCallback(run,{timeout:250});
    else setTimeout(()=>run({didTimeout:true,timeRemaining:()=>6}),0);
  }
  tileAt(col,row) {return tileAt(this.levelHash,this.index,col,row);}
  makeSubstrate() {
    const out=canvas(600,600),c=out.getContext('2d'),p=this.palette,rng=random(this.levelHash^5371);
    c.fillStyle=p.low;c.fillRect(0,0,600,600);
    const space=this.index===4||this.index===9;
    for(let i=0;i<(space?180:40);i++) {
      const x=rng()*600,y=rng()*600;c.globalAlpha=space?.15+rng()*.3:.04+rng()*.05;
      if(space){c.fillStyle='#9aa6bd';c.fillRect(x,y,.5+rng(),.5+rng());}
      else ellipse(c,x,y,8+rng()*65,2+rng()*9,p.shore);
    }
    return out;
  }
  drawSubstrate(c,h,scroll) {
    c.fillStyle=this.palette.low;c.fillRect(-MARGIN,0,this.mapWidth+MARGIN*2,h);
    const shift=scroll*PARALLAX_LAYERS[0].speed,first=Math.floor(-shift/600);
    for(let row=first;row*600+shift<h;row++)for(let col=-1;col<=Math.ceil(this.mapWidth/600);col++)c.drawImage(this.substrateSprite,col*600,row*600+shift);
  }
  paintTerrainRow(out,row,y) {
    const c=out.getContext('2d',{alpha:false});c.setTransform(this.detailScale,0,0,this.detailScale,0,0);
    if(y===0){
      // Ground and substrate share one scroll plane. Bake their composition
      // once, retaining the 600px substrate phase across 800px terrain strips.
      c.save();c.translate(MARGIN,0);this.drawSubstrate(c,TILE,-row*TILE);c.restore();
    }
    for(let col=-1;col<=this.mapWidth/MAP_TILE_SIZE;col++) {
      const tile=this.tileAt(col,row*(TILE/MAP_TILE_SIZE)+y),x=col*MAP_TILE_SIZE+MARGIN,py=y*MAP_TILE_SIZE;
      // A full material cell is opaque and pixel-aligned (detail is 1x or 2x),
      // so every layer beneath the highest full one is invisible: skip it.
      let top=0;
      for(let material=3;material>0;material--)if(tile.cornerMasks[material]===15){top=material;break;}
      if(top){c.drawImage(this.terrain.getMaterial(top,tile.variant),x,py,MAP_TILE_SIZE,MAP_TILE_SIZE);}
      else{c.globalAlpha=.86;c.drawImage(this.terrain.getMaterial(0,tile.variant),x,py,MAP_TILE_SIZE,MAP_TILE_SIZE);c.globalAlpha=1;}
      for(let material=top+1;material<4;material++)if(tile.cornerMasks[material])c.drawImage(this.terrain.get(material,tile.variant,tile.cornerMasks[material]),x,py,MAP_TILE_SIZE,MAP_TILE_SIZE);
    }
    this.shadeTerrainRow(c,row,y);
  }
  // Broad baked light over one row of cells: hillshade from the continuous
  // height field, deeper water and slow variation, so repeated cells stop
  // reading as a grid. A tiny image holds the light at every cell corner and
  // is stretched with bilinear filtering so its pixel centres land on those
  // corners; neighbouring rows and strips sample the same global corners and
  // meet exactly. Soft light leaves mid-grey (.5) untouched.
  shadeTerrainRow(c,row,y) {
    const corners=this.mapWidth/MAP_TILE_SIZE+3,tileRow=row*(TILE/MAP_TILE_SIZE)+y;
    // Grown only for wider maps; the first row is painted before flight.
    if(!this.shadeScratch||this.shadeScratch.width<corners)this.shadeScratch=canvas(corners,2);
    if(this.shadeImage?.width!==corners)this.shadeImage=this.shadeScratch.getContext('2d').createImageData(corners,2);
    const data=this.shadeImage.data;
    for(let r=0;r<2;r++)for(let i=0;i<corners;i++){
      const k=(r*corners+i)*4,value=Math.round(terrainLight(this.levelHash,this.index,i-1,tileRow+r)*255);
      data[k]=data[k+1]=data[k+2]=value;data[k+3]=255;
    }
    this.shadeScratch.getContext('2d').putImageData(this.shadeImage,0,0);
    c.save();c.beginPath();c.rect(0,y*MAP_TILE_SIZE,(corners-1)*MAP_TILE_SIZE,MAP_TILE_SIZE);c.clip();
    c.globalCompositeOperation='soft-light';c.imageSmoothingEnabled=true;c.imageSmoothingQuality='low';
    c.drawImage(this.shadeScratch,0,0,corners,2,-MAP_TILE_SIZE*.5,(y-.5)*MAP_TILE_SIZE,corners*MAP_TILE_SIZE,2*MAP_TILE_SIZE);
    c.restore();
  }
  getTile(row) {
    if(this.tiles.has(row))return this.tiles.get(row);
    const state=this.pendingTiles.get(row);
    const out=state?.out||this.takeStrip(this.tilePool);
    for(let y=state?.next||0;y<TILE/MAP_TILE_SIZE;y++)this.paintTerrainRow(out,row,y);
    this.pendingTiles.delete(row);this.tiles.set(row,out);return out;
  }
  getBand(row) {
    if(this.bands.has(row))return this.bands.get(row);
    const props=[],rng=random(this.levelHash^Math.imul(row,33479));
    const district=Math.floor(rng()*DISTRICTS[this.index].length),types=DISTRICTS[this.index][district];
    const groups=Math.max(1,Math.ceil(this.mapWidth/WIDTH));
    // Complete each seeded district even if the viewport cuts through it. A
    // wider view can therefore never choose a different supply in an old cell.
    for(let y=0;y<TILE/MAP_TILE_SIZE;y++)for(let col=-1;col<=groups*WIDTH/MAP_TILE_SIZE;col++) {
      const tileRow=row*(TILE/MAP_TILE_SIZE)+y,tile=this.tileAt(col,tileRow);
      const r=random(this.levelHash^Math.imul(tileRow,90149)^Math.imul(col,19433));
      const space=this.index===4||this.index===9;
      if(tile.material===0&&!(this.index===3&&r()<.09))continue;
      const vegetation=[0,1,3,8].includes(this.index);
      const density=vegetation?(tile.material>=2?.7:.18):space?.4:.27;
      if(r()>density)continue;
      let type=types[Math.floor(r()*types.length)];
      if(this.index===3&&tile.material<=1)type='coral';
      if(STRUCTURES.has(type)&&tile.material<2)type=this.palette.props[0];
      if(!vegetation&&tile.material>=2&&r()<.18)type=r()<.55?'crawler':'hauler';
      const cluster=vegetation&&['tree','pine','palm','fern','alienTree','mushroom','pod'].includes(type)?2+Math.floor(r()*3):1;
      for(let n=0;n<cluster;n++){
        const x=(col+.18+r()*.64)*MAP_TILE_SIZE,py=(tileRow+.16+r()*.68)*MAP_TILE_SIZE;
        const structure=STRUCTURES.has(type),vehicle=type==='crawler'||type==='hauler';
        const size=vehicle?34+r()*12:structure?52+r()*35:30+r()*33;
        const maxHp=STRUCTURE_SPRITE_SET.has(type)?structureDurability(type,size):12+size*.22,id=`${this.levelHash}:${row}:${col}:${y}:${n}`;
        const prop={id,row,x,y:py,type,size,variant:Math.floor(r()*5),hp:this.destroyed.has(id)?0:this.damage.get(id)??maxHp,maxHp,value:structure?12:4,color:this.world.color,emissive:EMISSIVE.has(type),structural:STRUCTURE_SPRITE_SET.has(type),active:ACTIVE_STRUCTURES.has(type),depth:0};
        props.push(prop);
        const key=`${Math.floor(py/HIT_CELL)}:${Math.floor(x/HIT_CELL)}`;
        let bucket=this.hitBuckets.get(key);if(!bucket){bucket=[];this.hitBuckets.set(key,bucket);}bucket.push(prop);
      }
    }
    // Assign a few active sites after geometry generation. An independent hash
    // keeps existing props, damage IDs and durability stable in saved campaigns.
    for(let group=0;group<groups;group++){
      const sites=props.filter(prop=>STRUCTURE_SPRITES.includes(prop.type)&&prop.x>group*WIDTH+130&&prop.x<(group+1)*WIDTH-130)
        .sort((a,b)=>siteHash(a.id)-siteHash(b.id));
      // Group zero reproduces the original 1200-unit supply selection exactly.
      // Extra districts own independent choices that cannot shift on resize.
      const supply=sites[sites.length>1?1:((this.levelHash^row^group)&1)?-1:0];
      if(supply&&BUILDINGS.has(supply.type)){
        const hash=siteHash(`${supply.id}:site`);
        supply.groundRole='cache';supply.phase=hash/4294967296*TAU;
        supply.bonus=SITE_BONUSES[(hash>>>8)%SITE_BONUSES.length];
      }
    }
    props.sort((a,b)=>a.y-b.y);
    this.bands.set(row,props);return props;
  }
  /** Refresh ground collision geometry independently of the last rendered frame. */
  prepareGround(width,height,scroll,focusX=width*.5) {
    this.setViewport(width);
    this.scale=1;this.scroll=scroll;this.parallaxX=(.5-clamp(focusX/width,0,1))*WIDTH*.02;
    const h=height,first=Math.floor((-scroll-PAD)/TILE),last=Math.floor((h-scroll+PAD)/TILE);
    for(let row=first;row<=last;row++)this.getBand(row);
    return [];
  }
  // Legacy QA/callers can still query this API; ground guns have been retired.
  getGroundTargets(...args) {return this.prepareGround(...args);}
  setTurretActivity() {this.turretActivity.clear();}
  getSceneryLayer(row,band,depth=0) {
    const cache=this.sceneryLayers[depth],existing=cache.get(row),dirty=this.sceneryDirty.get(row);
    if(existing&&!dirty)return existing;
    if(!existing)this.syncStrips++;
    if(!existing&&depth===0){
      // A strip needed now finishes its remaining staged steps in place; the
      // queued job later uploads it or finds it published.
      const pending=this.pendingScenery.get(row);
      if(pending){while(pending.step<=(this.ground?GROUND_STEPS-1:4))this.advanceScenery(row,pending);return pending.out;}
    }
    if(this.ground)return this.refreshGround(row,existing,dirty);
    const d=this.detailScale,width=this.mapWidth+MARGIN*2;
    const out=existing||this.takeStrip(this.stripPool),bounds=existing?dirty:null;
    const target=bounds?(this.sceneryScratch||(this.sceneryScratch=canvas(out.width,out.height))):out;
    const c=target.getContext('2d',{alpha:false});c.setTransform(d,0,0,d,0,0);
    // Only fused opaque strips opt into the GPU's no-blend image command.
    // Check the actual context contract; unsupported attribute queries keep
    // the ordinary source-over path. Partial updates retain this same context.
    if(target===out&&c.getContextAttributes?.().alpha===false)out._tyranOpaque=true;
    const terrain=this.getTile(row);
    let x=0,y=0,w=width,h=TILE;
    if(bounds){
      x=Math.max(0,bounds.left+MARGIN);y=Math.max(0,bounds.top-row*TILE);
      w=Math.min(width,bounds.right+MARGIN)-x;h=Math.min(TILE,bounds.bottom-row*TILE)-y;
      c.drawImage(terrain,x*d,y*d,w*d,h*d,x,y,w,h);
    }else c.drawImage(terrain,0,0,width,TILE);
    // Each opaque strip owns only its central 800 world units. Neighboring
    // foliage, buildings and ground cover still spill across that boundary in
    // their original band order; opaque padding must never erase them.
    for(let sourceRow=row-1;sourceRow<=row+1;sourceRow++)this.paintSceneryBand(c,row,sourceRow,bounds,sourceRow===row?band:null);
    if(bounds){
      // Paint neighbors normally on the shared scratch, then copy whole pixels;
      // clipping individual transparent sprites changes their edge sampling.
      const destination=out.getContext('2d');destination.setTransform(1,0,0,1,0,0);
      destination.drawImage(target,x*d,y*d,w*d,h*d,x*d,y*d,w*d,h*d);
    }
    this.sceneryDirty.delete(row);cache.set(row,out);
    out._tyranTextureVersion = (out._tyranTextureVersion || 0) + 1;
    out._tyranTextureDirty = bounds ? { x: x*d, y: y*d, width: w*d, height: h*d } : null;
    if (this.gpu) this.gpu.prewarm(out);
    return out;
  }
  /** Ground cover and props of one band, painted into a strip in band order. */
  paintSceneryBand(c,row,sourceRow,bounds=null,band=null) {
    const paintBounds=bounds||{left:-MARGIN,right:this.mapWidth+MARGIN,top:row*TILE,bottom:(row+1)*TILE};
    const sourceBand=band||this.getBand(sourceRow);
    c.save();c.translate(0,(sourceRow-row)*TILE-PAD);this.drawGroundDetails(c,sourceRow,paintBounds);c.restore();
    for(const prop of sourceBand) {
      // Destruction records survive saves and strip eviction, but a destroyed
      // site leaves the original terrain visible without rubble or a crater.
      if(this.destroyed.has(prop.id)||prop.hp<=0)continue;
      const reach=prop.size*1.3+2;
      if(prop.x+reach<paintBounds.left||prop.x-reach>paintBounds.right||prop.y+reach<paintBounds.top||prop.y-reach>paintBounds.bottom)continue;
      const py=prop.y-row*TILE,px=prop.x+MARGIN,scale=prop.size/100;
      const structural=STRUCTURE_SPRITES.includes(prop.type),stage=structural?structureStage(prop):0;
      this.structureEffects.drawFoundation(c,prop,px,py);
      c.drawImage(this.getSprite(prop.type,prop.variant,stage),px-130*scale,py-130*scale,260*scale,260*scale);
      if(!structural&&prop.hp<prop.maxHp)ellipse(c,px+4,py+5,prop.size*.22,prop.size*.16,'rgba(36,28,37,.36)');
    }
  }
  dirtyScenery(prop) {
    const reach=prop.size*1.3+2;
    const bounds={left:Math.floor(prop.x-reach),right:Math.ceil(prop.x+reach),top:Math.floor(prop.y-reach),bottom:Math.ceil(prop.y+reach)};
    if(bounds.right<=-MARGIN||bounds.left>=this.mapWidth+MARGIN)return;
    for(let row=Math.floor(bounds.top/TILE);row<=Math.floor(bounds.bottom/TILE);row++){
      if(!this.sceneryLayers[0].has(row)||bounds.bottom<=row*TILE||bounds.top>=(row+1)*TILE)continue;
      const old=this.sceneryDirty.get(row);
      if(old){
        old.left=Math.min(old.left,bounds.left);old.right=Math.max(old.right,bounds.right);
        old.top=Math.min(old.top,bounds.top);old.bottom=Math.max(old.bottom,bounds.bottom);
      }else this.sceneryDirty.set(row,{...bounds});
    }
  }
  /** Build a missing shader strip now, or repair only the rectangle that damage changed. */
  refreshGround(row,existing,dirty) {
    const width=this.mapWidth+MARGIN*2;let bounds=null;
    if(existing){
      const x=Math.max(0,dirty.left+MARGIN),y=Math.max(0,dirty.top-row*TILE);
      bounds={x,y,width:Math.min(width,dirty.right+MARGIN)-x,height:Math.min(TILE,dirty.bottom-row*TILE)-y};
    }
    const out=existing||this.takeStrip(this.stripPool),area=bounds||{x:0,y:0,width,height:TILE};
    this.ground.bake(out,-MARGIN,row*TILE,this.detailScale,area.x,area.y,area.width,area.height);
    // Strips are built ahead of the view, so a sprite's first upload can wait for the frame loop's check.
    const deferred=this.gpu.deferChecks;this.gpu.deferChecks=true;
    try{for(let sourceRow=row-1;sourceRow<=row+1;sourceRow++)this.paintGroundScenery(out,row,sourceRow,bounds);}
    finally{this.gpu.deferChecks=deferred;}
    this.sceneryDirty.delete(row);this.sceneryLayers[0].set(row,out);return out;
  }
  getGroundDetails(row) {
    const band=this.getBand(row);if(band.details)return band.details;
    const details=[],types=GROUND_DETAILS[this.index];
    // Seed ground cover by fixed districts, including the next district's edge
    // so a resize cannot introduce overlapping decoration into an existing view.
    for(let group=0;group<=Math.ceil(this.mapWidth/WIDTH);group++){
      const rng=random(this.levelHash^Math.imul(row,71867)^0x57a3c12d^Math.imul(group,0x419d6b17));
      for(let cluster=0;cluster<34;cluster++){
        const x=group*WIDTH-MARGIN+rng()*(WIDTH+MARGIN*2),y=(row+rng())*TILE;
        const tile=this.tileAt(Math.floor(x/MAP_TILE_SIZE),Math.floor(y/MAP_TILE_SIZE));
        // Shallows grow coral; empty water and orbital gaps remain open.
        if(tile.material===0&&(this.index!==3||rng()>.16))continue;
        const radius=20+rng()*43,count=3+Math.floor(rng()*5),items=[];
        for(let n=0;n<count;n++){
          const a=rng()*TAU,d=Math.sqrt(rng())*radius;
          const type=this.index===3&&tile.material<2?'coral':types[Math.floor(rng()*types.length)];
          items.push({type,x:x+Math.cos(a)*d,y:y+Math.sin(a)*d*.62,size:9+rng()*(n===0?27:15),variant:Math.floor(rng()*5),flip:rng()<.5?-1:1});
        }
        const bounds={left:x-radius*1.3-8,right:x+radius*1.3+8,top:y-radius*1.3-8,bottom:y+radius*1.3+8};
        for(const item of items){
          const reach=item.size*1.3+2;
          bounds.left=Math.min(bounds.left,item.x-reach);bounds.right=Math.max(bounds.right,item.x+reach);
          bounds.top=Math.min(bounds.top,item.y-reach);bounds.bottom=Math.max(bounds.bottom,item.y+reach);
        }
        const seed=Math.floor(rng()*0xffffffff);
        if(bounds.right>=-MARGIN&&bounds.left<=this.mapWidth+MARGIN)details.push({x,y,radius,seed,items,bounds});
      }
    }
    band.details=details;return details;
  }
  drawGroundDetails(c,row,bounds=null) {
    const p=this.palette;
    for(const cluster of this.getGroundDetails(row)){
      const b=cluster.bounds;
      if(b.right<-MARGIN||b.left>this.mapWidth+MARGIN)continue;
      if(bounds&&(b.right<bounds.left||b.left>bounds.right||b.bottom<bounds.top||b.top>bounds.bottom))continue;
      const x=cluster.x+MARGIN,y=cluster.y-row*TILE+PAD,rng=random(cluster.seed);
      // Uneven silt, leaf litter and rubble beds ground the scattered objects.
      c.globalAlpha=.19;blob(c,x+3,y+5,cluster.radius*1.22,cluster.radius*.64,p.low,rng,13);
      c.globalAlpha=.1;blob(c,x-1,y-2,cluster.radius,cluster.radius*.48,p.high,rng,13);
      for(let n=0;n<14;n++){
        const a=rng()*TAU,d=Math.sqrt(rng())*cluster.radius*1.15;
        const px=x+Math.cos(a)*d,py=y+Math.sin(a)*d*.6;
        c.globalAlpha=.24;c.fillStyle=n%3?p.low:p.high;c.fillRect(px,py,1+rng()*3,.6+rng()*1.4);
      }
      c.globalAlpha=.74;
      for(const item of cluster.items){
        const size=item.size*2.6;c.save();c.translate(item.x+MARGIN,item.y-row*TILE+PAD);c.scale(item.flip,1);
        c.drawImage(this.getSprite(item.type,item.variant),-size*.5,-size*.5,size,size);c.restore();
      }
    }
    c.globalAlpha=1;
  }
  /** Service light, its lit core and any tower halo, baked once per type in
   * the 100-unit footprint space that structure fixtures already use. The
   * composite is drawn at the core's alpha; each part keeps its original ratio. */
  getActivitySprite(type,low=false) {
    const key=low?`${type}:low`:type;
    if(this.activitySprites.has(key))return this.activitySprites.get(key);
    const out=canvas(240,240),c=out.getContext('2d');
    let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
    const include=(x,y,w,h)=>{left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x+w);bottom=Math.max(bottom,y+h);};
    if(!low&&(type==='pylon'||type==='tower'||type==='dome')){
      c.globalAlpha=.13/.65;c.drawImage(this.lightSprite,120-23,120-29,46,46);include(120-23,120-29,46,46);
    }
    c.globalAlpha=.2/.65;c.drawImage(this.lightSprite,120+22-13,120-16-13,26,26);include(120+22-13,120-16-13,26,26);
    c.globalAlpha=1;c.fillStyle=this.palette.fog;c.fillRect(120+22,120-16,2.2,1.5);
    const x=Math.max(0,Math.floor(left)-2),y=Math.max(0,Math.floor(top)-2);
    out._tyranBounds={x,y,width:Math.min(240,Math.ceil(right)+2)-x,height:Math.min(240,Math.ceil(bottom)+2)-y};
    this.activitySprites.set(key,out);return out;
  }
  drawStructureActivity(c,prop,time,quality,motion=true) {
    if(!ACTIVE_STRUCTURES.has(prop.type)||prop.hp<=0||this.destroyed.has(prop.id))return;
    const stage=structureStage(prop),power=stage===0?1:stage===1?.52:.19;
    const phase=prop.variant*1.79+prop.x*.009,clock=motion?time:0;
    const pulse=.76+Math.sin(clock*1.6+phase)*.24,s=prop.size,x=prop.x,y=prop.y;
    const alpha=c.globalAlpha,low=quality==='low';
    // One cached composite per type replaces the halo, core and tower light draws.
    const sprite=this.getActivitySprite(prop.type,low),b=sprite._tyranBounds,k=s*.01;
    c.globalAlpha=power*pulse*.65;
    c.drawImage(sprite,b.x,b.y,b.width,b.height,x+(b.x-120)*k,y+(b.y-120)*k,b.width*k,b.height*k);
    if(!low){
      if(prop.type==='radar'||prop.type==='satellite'){
        const angle=clock*.72+phase,reach=s*.19;
        c.save();c.translate(x,y-s*.07);c.rotate(angle);c.globalAlpha=power*.24;
        c.drawImage(this.radarSweepSprite,-reach,-reach,reach*2,reach*2);c.restore();
      }
      if(motion&&VENTED_STRUCTURES.has(prop.type)){
        // Puffs stay attached to rooftop exhausts and fade before obscuring combat.
        for(let n=0;n<2;n++){
          const age=((clock*.22+phase+n*.5)%1+1)%1,radius=s*(.12+age*.17);
          c.globalAlpha=power*Math.sin(age*Math.PI)*.095;
          drawCloudImage(c,this.cloudSprite,x-s*.22+age*s*.17-radius,y-s*.22-age*s*.3-radius*.66,radius*2,radius*1.32);
        }
      }
    }
    c.globalAlpha=alpha;
  }
  makeGroundSiteSprites() {
    const halo=color=>{
      const out=canvas(96,96),c=out.getContext('2d');glow(c,48,48,48,color,1);return out;
    };
    const badges=Object.fromEntries(SITE_BONUSES.map(kind=>[kind,bonusBadge(kind)]));
    return {badges,supplyHalo:halo(BONUS_PALETTE.glow)};
  }
  drawGroundSite(c,prop,time,motion=true) {
    if(prop.groundRole!=='cache'||prop.hp<=0||this.destroyed.has(prop.id))return;
    const stage=structureStage(prop),power=[1,.8,.6,0][stage],s=prop.size;
    const alpha=c.globalAlpha;
    if(prop.groundRole==='cache'){
      const pulse=.88+Math.sin((motion?time:0)*2+prop.phase)*.12,r=s*.59;
      c.globalAlpha=.35*power*pulse;c.drawImage(this.siteSprites.supplyHalo,prop.x-r,prop.y-r,r*2,r*2);
      const size=clamp(s*.56,27,44);
      c.globalAlpha=power;c.drawImage(this.siteSprites.badges[prop.bonus],prop.x-size*.5,prop.y-size*.5,size,size);
    }
    c.globalAlpha=alpha;
  }
  drawGroundScenery(c,h,scroll,time,quality,motion=true) {
    const view=this.layerViews[0];view.x=this.parallaxX;view.y=scroll;
    const first=view.first=Math.floor((-scroll-PAD)/TILE);
    const last=view.last=Math.floor((h-scroll+PAD)/TILE),cache=this.sceneryLayers[0];
    const drawnFirst=Math.floor(-scroll/TILE),drawnLast=Math.floor((h-scroll)/TILE);
    if(this.sceneryDirty.size){
      for(let row=drawnFirst;row<=drawnLast;row++)if(this.sceneryDirty.has(row)&&(!this.deferStrips||cache.has(row)))this.getSceneryLayer(row,this.getBand(row));
    }
    const strips=[];
    c.save();c.translate(view.x,view.y);c.globalAlpha=1;
    for(let row=drawnFirst;row<=drawnLast;row++){
      if(this.deferStrips&&!cache.has(row)){this.queueTerrain(row);this.queueScenery(row);continue;}
      if(this.ground){strips.push({strip:this.getSceneryLayer(row,this.getBand(row)),row,y:row*TILE+view.y});continue;}
      c.drawImage(this.getSceneryLayer(row,this.getBand(row)),-MARGIN,row*TILE,this.mapWidth+MARGIN*2,TILE+.5);
    }
    c.restore();
    if(this.ground){
      const m=c.getTransform(),unit=m.a||1;
      this.ground.draw(strips,{x:view.x-MARGIN,left:-MARGIN,width:this.mapWidth+MARGIN*2,stripHeight:TILE,viewWidth:c.canvas.width/unit,viewHeight:c.canvas.height/unit,
        shiftX:m.e/unit,shiftY:m.f/unit,time:motion?time:0,scroll,accent:this.world.accent,scale:this.detailScale});
    }
    // Altitude shadows now shade the complete ground, including tree canopies
    // and roofs. Animated lights and flames remain above the moving shadows.
    if(quality!=='low')this.drawCloudShadows(c,h,scroll,motion?time:0,motion);
    c.save();c.translate(view.x,view.y);
    for(let row=first;row<=last;row++) {
      const band=this.getBand(row);c.globalAlpha=1;
      for(const prop of band){
        const y=prop.y+scroll;if(y<-PAD||y>h+PAD||prop.x<-PAD||prop.x>this.viewportWidth+PAD)continue;
        if(prop.hp<=0||(this.destroyed.size&&this.destroyed.has(prop.id)))continue;
        prop.screenX=prop.x+view.x;prop.screenY=y;this.visibleProps.push(prop);
        // A preview that is still preparing leaves a structure's lights out until its art exists, rather than painting it inside the frame.
        if(prop.structural&&(!this.deferStrips||this.fixtureDone.has(prop.type))){
          if(prop.active)this.drawStructureActivity(c,prop,time,quality,motion);
          this.structureEffects.draw(c,prop,time,quality,motion);
        }
        if(prop.emissive&&quality!=='low'){
          const power=prop.structural?EMISSIVE_STAGE_POWER[structureStage(prop)]:1;
          const radius=prop.size*.65;c.globalAlpha=(.1+Math.sin((motion?time:0)*1.7+prop.variant*2)*.03)*power;
          c.drawImage(this.lightSprite,prop.x-radius,prop.y-radius,radius*2,radius*2);
        }
        if(prop.groundRole==='cache')this.drawGroundSite(c,prop,time,motion);
      }
    }
    c.restore();
    for(const row of cache.keys())if(row<drawnFirst-1||row>drawnLast){this.recycleStrip(this.stripPool,cache.get(row));cache.delete(row);this.sceneryDirty.delete(row);}
  }
  draw(ctx,W,H,scroll,time,quality='high',focusX=W*.5,motion=true) {
    this.useGround(ctx===this.gpu&&ctx.usable?ctx.ground||null:null);
    this.setViewport(W);this.refreshSpriteAssets();
    const h=H;
    this.scale=1;this.scroll=scroll;this.parallaxX=(.5-clamp(focusX/W,0,1))*WIDTH*.02;this.visibleProps.length=0;
    ctx.save();
    // Fractional strip edges may cover only part of a pixel. The seams take the
    // substrate color from the frame clear when the renderer cleared to it, or
    // from a cheap opaque fill on native Canvas.
    if(ctx.clearColorValue!==this.palette.low){ctx.save();ctx.translate(this.parallaxX,0);ctx.fillStyle=this.palette.low;ctx.fillRect(-MARGIN,0,this.mapWidth+MARGIN*2,h);ctx.restore();}
    const first=Math.floor(-scroll/TILE),last=Math.floor((h-scroll)/TILE);
    this.drawGroundScenery(ctx,h,scroll,time,quality,motion);
    ctx.globalAlpha=1;this.drawAtmosphere(ctx,h,scroll,motion?time:0,quality,motion);
    // The middle 55% is transparent. Keep guarded edge slices with the same
    // source-to-screen mapping rather than blending another full-screen quad.
    ctx.drawImage(this.vignetteSprite,0,0,58,1,0,0,W*58/256,h);
    ctx.drawImage(this.vignetteSprite,198,0,58,1,W*198/256,0,W*58/256,h);ctx.restore();
    for(const row of this.tiles.keys())if(row<first-1||row>last){this.recycleStrip(this.tilePool,this.tiles.get(row));this.tiles.delete(row);}
    // Keep only nearby pixel caches and regenerated bands. Damage is a compact ledger.
    for(const [row,band] of this.bands)if(!this.layerViews.some(view=>row>=view.first-1&&row<=view.last+1)){
      for(const prop of band){const key=`${Math.floor(prop.y/HIT_CELL)}:${Math.floor(prop.x/HIT_CELL)}`,bucket=this.hitBuckets.get(key);if(bucket){const i=bucket.indexOf(prop);if(i>=0)bucket.splice(i,1);if(!bucket.length)this.hitBuckets.delete(key);}}
      this.bands.delete(row);
    }
    this.warmFirst=first-1;this.warmLast=last+1;
    const next=first-1;
    this.queueTerrain(next);
    if(!this.sceneryLayers[0].has(next))this.queueScenery(next);
    if(this.staleTiles.size||this.staleStrips.size)this.queueStaleStrips(first,last);
    for(const row of this.pendingTiles.keys())if(row<first-1||row>last+1){this.recycleStrip(this.tilePool,this.pendingTiles.get(row).out);this.pendingTiles.delete(row);}
    for(const row of this.pendingScenery.keys())if(row<first-1||row>last+1){this.recycleStrip(this.stripPool,this.pendingScenery.get(row).out);this.pendingScenery.delete(row);}
  }
  get backgroundColor() {return this.palette.low;}
  /** All ground sprites and hits use exactly the terrain's translation. */
  hit(x,y,radius,damage,scroll=this.scroll) {
    const s=this.scale||1,px=x/s-this.parallaxX,py=y/s-scroll,r=radius/s,reach=r+40,result=[];
    for(let by=Math.floor((py-reach)/HIT_CELL);by<=Math.floor((py+reach)/HIT_CELL);by++)for(let bx=Math.floor((px-reach)/HIT_CELL);bx<=Math.floor((px+reach)/HIT_CELL);bx++){
      const bucket=this.hitBuckets.get(`${by}:${bx}`);if(!bucket)continue;
      for(const prop of bucket){
        if(!BUILDINGS.has(prop.type)||this.destroyed.has(prop.id)||(px-prop.x)**2+(py-prop.y)**2>(r+prop.size*.32)**2)continue;
        const structural=STRUCTURE_SPRITES.includes(prop.type),before=structural?structureStage(prop):prop.hp<prop.maxHp?1:0;
        prop.hp=Math.max(0,prop.hp-damage);
        if(prop.hp>0)this.damage.set(prop.id,prop.hp);else this.damage.delete(prop.id);
        const after=structural?structureStage(prop):prop.hp<=0?3:prop.hp<prop.maxHp?1:0;
        // Prepared flights already retain every building appearance. Keep the
        // next stage warm for lightweight preview/debug callers as well.
        if(structural&&after<2){
          const next=after+1,key=`${prop.type}:${prop.variant}:${next}`;
          if(!this.sprites.has(key))this.queueWarm(`sprite:${key}`,()=>this.getSprite(prop.type,prop.variant,next));
        }
        if(after!==before)this.dirtyScenery(prop);
        if(prop.hp<=0){
          this.destroyed.add(prop.id);
          this.turretActivity.delete(prop.id);
          result.push({id:prop.id,x:(prop.x+this.parallaxX)*s,y:(prop.y+scroll)*s,size:prop.size*s,footprint:prop.size,structural,blastRadius:clamp(prop.size*2.8,120,250)*s,color:prop.color,value:prop.value,groundRole:prop.groundRole,bonus:prop.bonus});
        }
      }
    }
    return result;
  }
  spriteVehicle(c,rng,type) {
    const p=this.palette,hauler=type==='hauler',w=hauler?25:30,h=hauler?47:34;
    c.fillStyle=p.low;c.fillRect(-w-7,-h,w*2+14,h*2);
    for(const x of [-w-7,w]){c.fillStyle='#252e30';c.fillRect(x,-h,7,h*2);for(let y=-h+2;y<h;y+=6){c.fillStyle='#61706a';c.fillRect(x+1,y,5,2);}}
    c.fillStyle=p.mid;c.fillRect(-w,-h+2,w*2,h*2-4);c.strokeStyle=p.high;c.lineWidth=2;c.strokeRect(-w+2,-h+4,w*2-4,h*2-8);
    if(hauler){c.fillStyle=p.low;c.fillRect(-w+4,-h+7,w*2-8,20);for(let y=-8;y<h-5;y+=9){c.fillStyle=p.high;c.fillRect(-w+4,y,w*2-8,2);}}
    else{ellipse(c,0,0,18,21,p.low);ellipse(c,-2,-3,16,18,p.high);line(c,[[0,-10],[0,-57]],'#667875',7);line(c,[[-2,-12],[-2,-56]],'#9aab95',2);}
    c.fillStyle='#bdc4a2';c.fillRect(-w+4,-h+3,5,2);c.fillRect(w-9,-h+3,5,2);
  }
  getSprite(type,variant,stage=0) {
    if(stage>=3)return this.emptyScenerySprite;
    const key=`${type}:${variant}:${stage}`;
    if(this.sprites.has(key)){
      if(stage){this.damageSpriteKeys.delete(key);this.damageSpriteKeys.add(key);}
      return this.sprites.get(key);
    }
    const realistic=this.makeAtlasSprite(type,variant,stage);
    if(realistic){return this.cacheSprite(key,realistic,stage);}
    if(stage>0){const damaged=this.makeDamagedFallback(type,variant,stage);return this.cacheSprite(key,damaged,stage);}
    const out=canvas(260,260),c=out.getContext('2d'),rng=random(variant*5811+this.index*741+1636);
    c.translate(130,130);c.lineJoin='round';c.lineCap='round';
    // Consistent sunlight from the upper left grounds all scenery.
    ellipse(c,13,20,52,31,'rgba(2,8,18,.35)');
    if(type==='tree'||type==='alienTree')this.spriteTree(c,rng,type==='alienTree');
    else if(type==='palm')this.spritePalm(c,rng);
    else if(type==='pine')this.spritePine(c,rng);
    else if(type==='fern')this.spriteFern(c,rng);
    else if(type==='cactus')this.spriteCactus(c,rng);
    else if(type==='mushroom'||type==='pod')this.spriteMushroom(c,rng,type==='pod');
    else if(type==='ice'||type==='crystal')this.spriteCrystal(c,rng,type==='ice');
    else if(type==='rock'||type==='asteroid'||type==='basalt'||type==='vent')this.spriteRock(c,rng,type);
    else if(type==='coral')this.spriteCoral(c,rng);
    else if(type==='crawler'||type==='hauler')this.spriteVehicle(c,rng,type);
    else this.spriteStructure(c,rng,type,variant);
    // Cached weathering and directional light tie scenery to the terrain palette.
    c.globalCompositeOperation='source-atop';
    const light=c.createLinearGradient(-80,-80,65,90);light.addColorStop(0,'rgba(236,237,212,.22)');light.addColorStop(.44,'transparent');light.addColorStop(1,'rgba(4,12,25,.32)');c.fillStyle=light;c.fillRect(-130,-130,260,260);
    for(let i=0;i<1100;i++){const x=(rng()-.5)*180,y=(rng()-.5)*190;c.fillStyle=i%3?'rgba(10,19,27,.18)':'rgba(224,230,205,.18)';const size=.4+rng()*1.5;c.fillRect(x,y,size,size);}
    c.globalCompositeOperation='source-over';
    return this.cacheSprite(key,out,stage);
  }
  cacheSprite(key,sprite,stage) {
    this.sprites.set(key,sprite);
    if(stage){
      this.damageSpriteKeys.add(key);
      if(this.damageSpriteKeys.size>MAX_DAMAGE_SPRITES){
        const oldest=this.damageSpriteKeys.values().next().value;
        const evicted=this.sprites.get(oldest);
        this.damageSpriteKeys.delete(oldest);this.sprites.delete(oldest);
        if(evicted)this.gpu?.release(evicted);
      }
    }
    return sprite;
  }
  memoryStats() {
    const bytes=values=>Array.from(values).reduce((sum,sprite)=>sum+sprite.width*sprite.height*4,0);
    return {spriteCount:this.sprites.size,spriteBytes:bytes(this.sprites.values()),
      damageSpriteCount:this.damageSpriteKeys.size,damageSpriteLimit:MAX_DAMAGE_SPRITES,
      stripBytes:bytes(this.tiles.values())+bytes(this.sceneryLayers[0].values())+bytes([...this.pendingTiles.values(),...this.pendingScenery.values()].map(state=>state.out).filter(Boolean))+bytes(this.tilePool)+bytes(this.stripPool),
      terrainBytes:bytes(this.terrain.materials.values())+bytes(this.terrain.edges.values()),
      scratchBytes:bytes([this.spriteScratch,this.shadowScratch,this.sceneryScratch].filter(Boolean)),activityBytes:bytes(this.activitySprites.values()),
      detailScale:this.detailScale,viewportWidth:this.viewportWidth,mapWidth:this.mapWidth,structureEffectBytes:this.structureEffects.memoryStats().spriteBytes,
      damagedProps:this.damage.size,destroyedProps:this.destroyed.size,syncStrips:this.syncStrips,staleStrips:this.staleTiles.size+this.staleStrips.size,pendingStrips:this.pendingTiles.size+this.pendingScenery.size,pooledStrips:this.tilePool.length+this.stripPool.length};
  }
  makeDamagedFallback(type,variant,stage) {
    if(stage>=3)return this.emptyScenerySprite;
    const out=canvas(260,260),c=out.getContext('2d'),rng=random(variant*531+STRUCTURE_SPRITES.indexOf(type)*731);
    c.drawImage(this.getSprite(type,variant),0,0);c.globalCompositeOperation='source-atop';
    for(let i=0;i<(stage===1?4:9);i++){
      const x=88+rng()*84,y=83+rng()*88,r=stage===1?8+rng()*8:12+rng()*14;
      ellipse(c,x,y,r,r*.72,'rgba(6,11,15,.8)');line(c,[[x-r,y-r],[x,y],[x+r*.8,y-r*.4]],this.palette.low,stage+1);
    }
    c.globalCompositeOperation='source-over';
    return out;
  }
  sceneryRamp(type) {
    const p=this.palette;
    // Ground materials keep their biome hues; the fleet owns the complementary colors.
    if(['tree','palm','fern'].includes(type))return ['#162c25','#29533a','#527a4a','#91a575'].map(rgb);
    if(type==='pine')return ['#2d4b50','#56797d','#a7c2c3','#e0eae0'].map(rgb);
    if(type==='cactus')return ['#39463a','#607253','#91956b','#b8b18a'].map(rgb);
    if(type==='alienTree'||type==='pod')return ['#1b3046','#2c6468','#5a9c86','#bfe0a8'].map(rgb);
    if(type==='mushroom')return ['#2a2350','#643f86','#a86cb4','#ecc4e0'].map(rgb);
    if(type==='coral')return ['#46345e','#865892','#c48cb6','#eccbdc'].map(rgb);
    if(type==='ice')return ['#436575','#739ba9','#b3ced2','#e0eae4'].map(rgb);
    if(type==='crystal'&&this.index!==6)return [rgb(p.low),mixColor(rgb(p.mid),rgb('#738097'),.3),mixColor(rgb(p.high),rgb('#99a5b6'),.3),mixColor(rgb(p.high),rgb('#d1d7dc'),.5)];
    if(this.index===3&&type==='rock')return ['#2f3034','#605f5b','#98938a','#d2ccbe'].map(rgb);
    // The island huts are thatched.
    if(this.index===3&&BUILDINGS.has(type))return ['#33251a','#7b5a35','#bd9455','#efd596'].map(rgb);
    const structure=STRUCTURE_SPRITES.includes(type),neutral=structure?.3:0;
    return [
      mixColor(rgb(p.low),rgb('#101922'),.2),
      mixColor(rgb(p.mid),rgb('#616968'),neutral),
      mixColor(rgb(p.high),rgb('#a3aaa4'),neutral),
      mixColor(rgb(p.high),rgb(p.fog),structure?.5:.38),
    ];
  }
  makeAtlasSprite(type,variant,stage=0) {
    if(stage>=3)return this.emptyScenerySprite;
    const naturalIndex=NATURE_SPRITES.indexOf(type),structureIndex=STRUCTURE_SPRITES.indexOf(type);
    const source=naturalIndex>=0?spriteCell('nature',naturalIndex):structureIndex>=0?spriteCell(STRUCTURE_ATLASES[stage],structureIndex):null;
    if(!source)return null;
    const out=canvas(260,260),body=this.spriteScratch||(this.spriteScratch=canvas(260,260));
    // This shared scratch surface is read and tinted for every new appearance.
    // Keep its pixels on the CPU; only the finished sprite is uploaded to draw.
    const c=out.getContext('2d'),b=body.getContext('2d',{willReadFrequently:true});b.clearRect(0,0,260,260);
    const rng=random(variant*5811+this.index*741+1636),foliage=FOLIAGE.has(type),vehicle=type==='crawler'||type==='hauler';
    const extent=(vehicle?126:foliage?164:STRUCTURE_SPRITES.includes(type)?176:145)*(.96+variant*.02);
    const scale=extent/Math.max(source.width,source.height),w=source.width*scale,h=source.height*scale;
    b.save();b.translate(130,130);
    if(foliage&&variant%2)b.scale(-1,1);
    b.drawImage(source,-w*.5,-h*.5,w,h);b.restore();
    const pixels=b.getImageData(0,0,260,260),data=pixels.data,ramp=this.sceneryRamp(type);
    const exposure=.96+variant*.018,ember=type==='vent'&&this.index===6?rgb(this.palette.shore):null;
    for(let i=0;i<data.length;i+=4){
      if(!data[i+3])continue;
      // Pull every sprite toward its material ramp, but keep half of its painted color.
      const x=(i/4)%260,y=Math.floor(i/4/260),light=1+(260-x-y)/260*.08;
      const luminance=clamp((data[i]*.2126+data[i+1]*.7152+data[i+2]*.0722)/255*exposure*light,0,.9999);
      const position=luminance*3,step=Math.floor(position),fraction=position-step;
      const incandescent=ember&&data[i]>100&&data[i]>data[i+1]*1.45;
      for(let channel=0;channel<3;channel++)data[i+channel]=incandescent?ember[channel]*(.64+luminance*.36):(ramp[step][channel]+(ramp[step+1][channel]-ramp[step][channel])*fraction)*(1-PAINTED)+data[i+channel]*exposure*light*PAINTED;
    }
    b.putImageData(pixels,0,0);
    // Shadows use the actual silhouette, including fronds, antennae and tracks.
    c.drawImage(body,0,0);c.globalCompositeOperation='source-in';c.fillStyle=foliage?'rgba(3,12,15,.42)':'rgba(3,10,16,.48)';c.fillRect(0,0,260,260);
    c.globalCompositeOperation='source-over';
    const shadow=this.shadowScratch||(this.shadowScratch=canvas(260,260)),shadowContext=shadow.getContext('2d');
    shadowContext.clearRect(0,0,260,260);shadowContext.drawImage(out,0,0);c.clearRect(0,0,260,260);
    c.filter=foliage?'blur(3px)':'blur(2px)';c.drawImage(shadow,10,foliage?19:13);c.filter='none';
    c.drawImage(body,0,0);
    // Small, stable weathering variations avoid five identical silhouettes at flight speed.
    if(structureIndex>=0){
      c.globalCompositeOperation='source-atop';c.globalAlpha=.055;
      for(let i=0;i<32;i++){c.fillStyle=i%2?this.palette.high:this.palette.low;c.fillRect(70+rng()*120,70+rng()*120,1+rng()*5,1+rng()*3);}
      c.globalAlpha=1;c.globalCompositeOperation='source-over';
    }
    return out;
  }
  spriteTree(c,rng,alien=false) {
    const dark=alien?'#203947':'#143d30',mid=alien?'#416b69':'#2e6342',light=alien?'#709885':'#65945a';
    line(c,[[0,30],[-3,-13],[12,-38]],alien?'#665066':'#645243',12);
    for(let i=0;i<12;i++) {const a=i/12*TAU+rng()*.3,r=20+rng()*34,x=Math.cos(a)*r,y=Math.sin(a)*r*.8-10;line(c,[[0,0],[x,y]],'#394c3b',4);blob(c,x+5,y+10,29,24,dark,rng,13);blob(c,x,y,28,22,mid,rng,13);blob(c,x-6,y-6,19,14,light,rng,13);for(let k=0;k<7;k++){ellipse(c,x+(rng()-.5)*35,y+(rng()-.5)*25,3+rng()*4,2,'rgba(197,223,153,.14)');}}
    for(let i=0;i<5;i++) {const x=(rng()-.5)*60,y=(rng()-.5)*50;line(c,[[x,y],[x+5,y+18],[x-3,y+26]],alien?'#83ceb0':'#73955a',1.3);}
    if(alien){for(let i=0;i<11;i++){const a=rng()*TAU,r=rng()*50,x=Math.cos(a)*r,y=Math.sin(a)*r;circle(c,x,y,2,'#a6f3c3');}}
  }
  spritePalm(c,rng) {
    line(c,[[8,45],[4,15],[-6,-10]],'#494f3a',12);line(c,[[5,41],[0,14],[-9,-10]],'#a38e59',6);
    for(let k=0;k<6;k++)line(c,[[0,k*7+2],[7,k*7+3]],'#5f6540',2);
    for(let i=0;i<9;i++) {
      const a=i/9*TAU+rng()*.3,len=48+rng()*27;const dx=Math.cos(a),dy=Math.sin(a)*.72;
      const tip=[-6+dx*len,-10+dy*len+8];
      polygon(c,[[-6,-10],[-6+dx*len*.45-dy*14,-10+dy*len*.45+dx*14],tip,[-6+dx*len*.45+dy*12,-10+dy*len*.45-dx*12]],i%2?'#4d8150':'#356b42');
      line(c,[[-6,-10],[-6+dx*len*.5,-10+dy*len*.5],tip],'#8caf67',1.8);
      for(let k=1;k<7;k++){const f=k/8,bx=-6+dx*len*f,by=-10+dy*len*f;const w=Math.sin(f*Math.PI)*12;line(c,[[bx-dy*w,by+dx*w],[bx,by],[bx+dy*w,by-dx*w]],'rgba(12,58,35,.38)',1.2);}
    }
    circle(c,-5,-10,8,'#62784c');circle(c,-4,-8,3,'#b3ad65');
  }
  spritePine(c,rng) {
    line(c,[[0,38],[0,-40]],'#4b606a',9);
    for(let tier=0;tier<4;tier++) {
      const r=55-tier*11,y=18-tier*14;
      const pts=[];for(let i=0;i<12;i++){const a=i/12*TAU;pts.push([Math.cos(a)*r*(i%2?.64:1),y+Math.sin(a)*r*.55]);}
      polygon(c,pts,'#476b74');polygon(c,pts.map(([x,py])=>[x*.91,py-7]),tier%2?'#bed7d7':'#d4e5df');
      line(c,[[-r*.66,y-8],[0,y-r*.35],[r*.6,y-9]],'#eff6e8',2.5);
    }
    circle(c,-3,-37,5,'#edf5ed');
  }
  spriteFern(c,rng) {
    for(let i=0;i<12;i++){const a=i/12*TAU,len=30+rng()*32;const dx=Math.cos(a),dy=Math.sin(a)*.75;line(c,[[0,0],[dx*len,dy*len]],'#86a360',1.8);for(let n=1;n<7;n++){const f=n/7,x=dx*len*f,y=dy*len*f,w=(1-f)*17+2;polygon(c,[[x,y],[x-dy*w-dx*6,y+dx*w-dy*6],[x+dx*5,y+dy*5]],'#477349');polygon(c,[[x,y],[x+dy*w-dx*6,y-dx*w-dy*6],[x+dx*5,y+dy*5]],'#649355');}}
    circle(c,0,0,6,'#729c52');
  }
  spriteCactus(c,rng) {
    ellipse(c,8,14,34,17,'rgba(58,55,36,.28)');
    const g=c.createLinearGradient(-17,0,16,0);g.addColorStop(0,'#69805b');g.addColorStop(.4,'#8d9961');g.addColorStop(1,'#46614a');
    c.strokeStyle='#46674f';c.lineWidth=18;c.beginPath();c.moveTo(-4,2);c.lineTo(-31,-8);c.lineTo(-32,-31);c.stroke();
    c.strokeStyle='#879967';c.lineWidth=10;c.beginPath();c.moveTo(-6,-2);c.lineTo(-32,-12);c.lineTo(-33,-32);c.stroke();
    c.strokeStyle='#45644c';c.lineWidth=17;c.beginPath();c.moveTo(4,-13);c.lineTo(29,-23);c.lineTo(29,-45);c.stroke();
    c.strokeStyle='#799160';c.lineWidth=9;c.beginPath();c.moveTo(4,-17);c.lineTo(26,-26);c.lineTo(26,-45);c.stroke();
    c.fillStyle=g;c.beginPath();c.roundRect(-14,-63,29,82,14);c.fill();
    line(c,[[-5,-57],[-6,12]],'#b0b27a',2);line(c,[[5,-57],[5,12]],'#4b6d4d',2);
    for(let i=0;i<12;i++){const x=(rng()-.5)*21,y=-48+rng()*57;line(c,[[x-2,y-2],[x+1,y+1]],'#d8c999',.8);}
    circle(c,-2,-63,5,'#d49889');circle(c,-4,-65,2,'#f2caa3');
  }
  spriteMushroom(c,rng,pod=false) {
    for(let n=0;n<(pod?3:4);n++) {
      const x=(rng()-.5)*65,y=(rng()-.5)*55,r=pod?19+rng()*12:17+rng()*27;
      line(c,[[x,y+23],[x-5,y-2]],'#776f8c',10);line(c,[[x-3,y+23],[x-8,y]],'#afa0ba',3);
      const g=c.createRadialGradient(x-r*.3,y-r*.3,1,x,y,r);g.addColorStop(0,pod?'#9bd8be':'#b391c7');g.addColorStop(.55,pod?'#568e88':'#795b9f');g.addColorStop(1,pod?'#325766':'#3f3f70');
      ellipse(c,x,y+6,r,r*.7,'#20364c');ellipse(c,x,y,r,r*.7,g);line(c,[[x-r*.7,y+4],[x,y+r*.55],[x+r*.7,y+4]],'#7bd9bf',2);
      for(let k=0;k<6;k++){const a=rng()*TAU,d=rng()*r*.7;circle(c,x+Math.cos(a)*d,y+Math.sin(a)*d*.6,1+rng()*2.5,pod?'#b5f7d6':'#dab6e1');}
    }
  }
  spriteCrystal(c,rng,ice=false) {
    const colors=ice?['#b3dfe6','#e4f4eb','#689fb8']:this.index===6?['#bf654e','#ffb17c','#653c44']:['#82a8c5','#c6c0f3','#514d88'];
    for(let i=0;i<7;i++) {
      const x=(rng()-.5)*66,y=(rng()-.5)*52,h=30+rng()*45,w=10+rng()*17;
      polygon(c,[[x-w,y],[x-w*.8,y-h*.7],[x,y-h],[x+w,y-h*.62],[x+w*.85,y],[x,y+10]],colors[0],colors[2],1);
      polygon(c,[[x-w*.8,y-h*.7],[x,y-h],[x,y+7],[x-w,y]],colors[1]);
      polygon(c,[[x,y-h],[x+w,y-h*.62],[x+w*.85,y],[x,y+7]],colors[2]);
      line(c,[[x-w*.8,y-h*.7],[x,y-h],[x+w,y-h*.62]],ice?'#f0fffa':'#c9e7ff',1.5);
      line(c,[[x,y-h+4],[x,y+2]],'rgba(226,255,254,.6)',1);
    }
    glow(c,0,-10,65,ice?'#a4edff':this.world.color,.14);
  }
  spriteRock(c,rng,type) {
    const p=this.palette;const space=type==='asteroid';
    const low=space?'#242435':p.low,mid=space?'#58505d':p.mid,high=space?'#84767c':p.high;
    const pts=[];for(let i=0;i<11;i++){const a=i/11*TAU,r=40+rng()*18;pts.push([Math.cos(a)*r,Math.sin(a)*r*.75]);}
    polygon(c,pts.map(([x,y])=>[x+8,y+12]),low);polygon(c,pts,mid);
    for(let i=0;i<pts.length;i++){const next=(i+1)%pts.length;polygon(c,[pts[i],pts[next],[-9,-12]],i<5?low:high);}
    c.globalAlpha=.36;polygon(c,pts,mid);c.globalAlpha=1;
    line(c,pts.slice(6,11),high,2.5);
    for(let i=0;i<5;i++){const x=(rng()-.5)*60,y=(rng()-.5)*40,r=4+rng()*9;ellipse(c,x,y,r,r*.68,low);line(c,[[x-r*.6,y+2],[x,y+r*.65],[x+r*.7,y+1]],high,1.1);}
    if(type==='basalt'||type==='vent') {line(c,[[-27,-15],[-8,-4],[-14,13],[7,23]],'#bd6345',1.5);if(type==='vent'){ellipse(c,0,-7,17,11,'#211c28');ellipse(c,0,-7,12,7,'#d86534');ellipse(c,0,-8,7,4,'#ffbd68');glow(c,0,-7,60,'#ff773c',.35);}}
    if(space){for(let i=0;i<5;i++){const x=(rng()-.5)*60,y=(rng()-.5)*40;line(c,[[x-2,y],[x+2,y-3],[x+5,y]],'#a393b8',1);}}
  }
  spriteCoral(c,rng) {
    for(let n=0;n<6;n++) {const x=(rng()-.5)*65,y=(rng()-.5)*45,color=['#b68e9e','#719eaa','#c1aa95'][n%3];for(let k=0;k<4;k++){const a=-Math.PI+.5+k*.7;const px=x+Math.cos(a)*22,py=y+Math.sin(a)*27;line(c,[[x,y+11],[x,y],[px,py]],color,4);line(c,[[px,py],[px-6,py-7]],color,2.5);line(c,[[px,py],[px+4,py-8]],color,2.5);circle(c,px,py,2,'#d8c5b7');}}
  }
  spriteStructure(c,rng,type,variant) {
    const p=this.palette,neon=this.index===7,alien=this.index===8,voidWorld=this.index===9;
    const panel=neon?'#42445f':this.index===1?'#b2c5c9':this.index===2?'#a99068':this.index===5?'#ab9790':voidWorld?'#514554':alien?'#737183':'#74817d';
    const dark=neon?'#20283c':voidWorld?'#292431':'#384c53';
    const accent=this.palette.shore;
    if(type==='temple'||type==='ruin') {
      const sand=this.index===2;
      for(let i=0;i<4;i++){const r=59-i*10,y=16-i*5;polygon(c,[[-r,-r*.55+y],[r,-r*.55+y],[r,r*.55+y],[-r,r*.55+y]],sand?['#79654c','#ad956c','#c8ac7d','#dbbf8b'][i]:['#34494a','#506966','#77867a','#94a08b'][i],sand?'#564b3c':'#263e3e',2);for(let j=0;j<4;j++)line(c,[[-r+j*r*.5,y+r*.55],[-r+j*r*.5,y-r*.55]],'rgba(25,42,42,.3)',1);}
      polygon(c,[[-20,-23],[20,-23],[20,13],[-20,13]],'#2b4043','#b2b395',2);
      polygon(c,[[-11,-19],[11,-19],[11,5],[-11,5]],'#172d33');
      for(let i=0;i<5;i++){c.fillStyle=sand?'#c5ad7e':'#698871';c.fillRect(-8,15+i*5,16+i*5,3);}
      for(let i=0;i<7;i++){const x=(rng()-.5)*105,y=(rng()-.5)*65;blob(c,x,y,5+rng()*8,4+rng()*6,sand?'#bba270':'#577359',rng,6);}
      if(alien||voidWorld){line(c,[[-28,-10],[-28,-23],[0,-37],[28,-23],[28,-10]],accent,2);glow(c,0,-12,40,this.world.color,.17);}
      return;
    }
    if(type==='solar'||type==='satellite') {
      line(c,[[-65,0],[65,0]],'#9caaa7',5);
      for(const side of [-1,1]){const x=side<0?-71:27;polygon(c,[[x,-36],[x+45,-36],[x+45,33],[x,33]],'#274e68','#9bafa8',2);for(let col=0;col<3;col++)for(let row=0;row<5;row++){c.fillStyle=(col+row)%3===0?'#376789':'#244a6a';c.fillRect(x+3+col*14,-33+row*13,11,10);line(c,[[x+3+col*14,-32+row*13],[x+12+col*14,-32+row*13]],'#578ba0',.8);}}
      polygon(c,[[-19,-38],[17,-38],[22,33],[-20,33]],panel,dark,3);line(c,[[-12,-29],[10,-29]],'#d1d8cf',3);circle(c,0,4,12,dark);circle(c,-2,2,8,'#83b2b5');line(c,[[0,-40],[0,-70]],'#8aa5a7',2);circle(c,0,-71,3,accent);return;
    }
    if(type==='dome') {
      ellipse(c,0,15,60,40,dark);ellipse(c,-3,6,57,39,panel);
      const g=c.createRadialGradient(-22,-19,1,0,0,52);g.addColorStop(0,'#d4e3db');g.addColorStop(.35,'#86b5bb');g.addColorStop(1,'#355e76');
      ellipse(c,0,-3,49,37,g);c.save();c.beginPath();c.ellipse(0,-3,49,37,0,0,TAU);c.clip();for(let i=-2;i<3;i++){c.strokeStyle='rgba(219,232,211,.45)';c.lineWidth=2;c.beginPath();c.ellipse(i*20,-3,26,38,0,0,TAU);c.stroke();}line(c,[[-55,-10],[55,-10]],'rgba(219,232,211,.4)',2);line(c,[[-55,10],[55,10]],'rgba(219,232,211,.4)',2);c.restore();c.fillStyle=panel;c.fillRect(-12,25,24,23);c.fillStyle=dark;c.fillRect(-8,31,16,15);line(c,[[-8,31],[8,31]],accent,2);return;
    }
    if(type==='hut') {
      for(const x of [-35,35])line(c,[[x,-15],[x,52]],'#526b64',7);
      polygon(c,[[-51,-27],[10,-51],[52,-24],[51,32],[-52,32]],'#495c50');
      polygon(c,[[-57,-25],[0,-58],[57,-25],[0,5]],'#a39c70');polygon(c,[[-57,-25],[0,5],[0,36],[-57,6]],'#847f5d');polygon(c,[[0,5],[57,-25],[57,6],[0,36]],'#555f4c');
      for(let i=0;i<10;i++)line(c,[[-51+i*5,-23-i*2.5],[-i*.6,6-i*5]],'#b3ad7c',1);return;
    }
    const tall=['tower','pylon','fortress','building','refinery'].includes(type);
    const w=type==='tower'?27:type==='pylon'?28:type==='fortress'?67:48;
    const h=tall?50:33, lift=tall?30:12;
    polygon(c,[[-w,-h],[w,-h],[w+8,h+12],[-w+8,h+12]],dark,'#233741',3);
    polygon(c,[[w,-h-lift],[w+8,-h+12],[w+8,h+12],[w,h-lift]],neon?'#222b43':'#405359');
    polygon(c,[[-w,h-lift],[w,h-lift],[w+8,h+12],[-w+8,h+12]],neon?'#303249':'#4f6060');
    polygon(c,[[-w,-h-lift],[w,-h-lift],[w,h-lift],[-w,h-lift]],panel,dark,3);
    line(c,[[-w,-h-lift],[w,-h-lift]],neon?'#8b759e':'#c2c9b7',2);
    line(c,[[-w,-h-lift],[-w,h-lift]],neon?'#796d99':'#a0b3a5',2);
    if(type==='building'||type==='tower'||type==='fortress'||type==='pylon') {
      const rim=voidWorld?'#b282a2':neon?(variant%2?'#b972c6':'#64b7c4'):'#88a19d';
      c.fillStyle=dark;c.fillRect(-w+9,-h-lift+10,w*2-18,h*2-20);c.strokeStyle=rim;c.lineWidth=1;c.strokeRect(-w+8,-h-lift+9,w*2-16,h*2-18);
      for(let j=0;j<3;j++){const y=h-lift+7+j*5;line(c,[[-w+10,y],[w-6,y]],j===1?rim:'rgba(5,15,25,.5)',1.5);}
      for(let k=0;k<3;k++){c.fillStyle='#4e5267';c.fillRect(-w+15,-h-lift+17+k*19,Math.max(12,w*2-30),12);line(c,[[-w+18,-h-lift+21+k*19],[w-16,-h-lift+21+k*19]],'#7f7c91',1);}
      if(type==='pylon'||type==='tower'){polygon(c,[[0,-h-lift-24],[16,-h-lift+14],[0,-h-lift+38],[-16,-h-lift+14]],voidWorld?'#db9eaf':'#9cd5e0',rim,2);glow(c,0,-h-lift+10,56,this.world.color,.22);}
      if(neon){c.save();c.translate(w+2,-20);c.rotate(Math.PI/2);c.fillStyle='#713775';c.fillRect(-18,-5,38,13);c.fillStyle='#d8a0ed';for(let j=0;j<4;j++)c.fillRect(-13+j*8,-2,4,7);c.restore();}
    } else {
      c.fillStyle=dark;c.fillRect(-w+9,-h-lift+8,w*2-18,13);for(let i=0;i<8;i++)line(c,[[-w+13+i*8,-h-lift+10],[-w+13+i*8,-h-lift+19]],'#7c908d',1);
      c.fillStyle='#435c60';c.fillRect(-28,-5-lift,53,26);line(c,[[-26,-5-lift],[23,-5-lift]],'#9aad9e',2);
      for(let i=0;i<3;i++){c.fillStyle='#90aaa8';c.fillRect(-19+i*15,3-lift,8,7);}
    }
    for(const x of [-w+5,w-5])for(const y of [-h-lift+5,h-lift-5]){circle(c,x,y,2,'#c1c4b0');circle(c,x+.6,y+.6,.8,dark);}
    if(type==='radar') {
      line(c,[[3,11],[3,-35]],'#637d7f',6);c.save();c.translate(0,-29);c.rotate(-.43);const g=c.createLinearGradient(-27,0,27,0);g.addColorStop(0,'#d5e1d5');g.addColorStop(1,'#728f93');ellipse(c,0,0,28,17,g);c.strokeStyle='#486570';c.lineWidth=1;for(let k=-1;k<2;k++){c.beginPath();c.ellipse(k*9,0,10,16,0,0,TAU);c.stroke();}line(c,[[-26,0],[26,0]],'#486570',1);line(c,[[0,0],[0,-23]],'#bacabc',2);circle(c,0,-23,3,accent);c.restore();
    }
    if(type==='refinery'){for(let i=0;i<2;i++){const x=-25+i*44;ellipse(c,x,-26,15,14,'#5c6869');c.fillStyle='#424b51';c.fillRect(x-14,-50,28,23);ellipse(c,x,-50,14,9,'#7e8580');ellipse(c,x,-51,10,6,'#26323c');circle(c,x,-51,5,'#b46c50');}line(c,[[-34,18],[34,18]],'#c6a569',3);}
    // Lit warning strips and access panels make scenery readable at flight speed.
    for(let i=0;i<5;i++)line(c,[[-17+i*7,h-lift-3],[-13+i*7,h-lift-7]],i%2?'#d0b478':'#3a464a',2);
    circle(c,w-10,-h-lift+12,2.5,accent);circle(c,w-10,-h-lift+20,1.5,'#cc937f');
  }
  makeLight() {
    const out=canvas(128,128),c=out.getContext('2d');glow(c,64,64,64,this.world.accent,1);return out;
  }
  makeRadarSweep() {
    const out=canvas(96,96),c=out.getContext('2d');
    c.strokeStyle=this.palette.fog;c.lineWidth=2.5;c.beginPath();c.arc(48,48,43,-.5,0);c.stroke();
    line(c,[[48,48],[91,48]],this.palette.fog,2.5);return out;
  }
  makeShaft() {
    const out=canvas(256,512),c=out.getContext('2d'),g=c.createLinearGradient(0,0,160,512);
    g.addColorStop(0,this.world.accent);g.addColorStop(1,'transparent');polygon(c,[[0,0],[32,0],[256,512],[120,512]],g);return out;
  }
  makeVignette() {
    const out=canvas(256,1),c=out.getContext('2d'),g=c.createLinearGradient(0,0,256,0);
    g.addColorStop(0,'rgba(3,9,22,.34)');g.addColorStop(.22,'transparent');g.addColorStop(.78,'transparent');g.addColorStop(1,'rgba(3,9,22,.34)');c.fillStyle=g;c.fillRect(0,0,256,1);return out;
  }
  makeCloud() {
    const out=canvas(480,320),c=out.getContext('2d'),rng=random(777+this.index);
    const source=spriteCell('nature',15);
    if(source){
      // Grade on a temporary CPU canvas; the drawn cloud stays on the GPU.
      const grade=canvas(480,320),g=grade.getContext('2d',{willReadFrequently:true});
      const scale=Math.min(450/source.width,290/source.height),w=source.width*scale,h=source.height*scale;
      g.drawImage(source,(480-w)*.5,(320-h)*.5,w,h);
      const pixels=g.getImageData(0,0,480,320),data=pixels.data,fog=rgb(this.palette.fog);
      for(let i=0;i<data.length;i+=4){
        if(!data[i+3])continue;
        const light=.38+(data[i]*.2126+data[i+1]*.7152+data[i+2]*.0722)/255*.62;
        for(let channel=0;channel<3;channel++)data[i+channel]=fog[channel]*light;
      }
      c.putImageData(pixels,0,0);out._tyranAlphaBounds=cloudPixelBounds(data,480,320);grade.width=grade.height=1;
      return out;
    }
    let left=480,top=320,right=0,bottom=0;
    for(let i=0;i<16;i++){const x=100+rng()*280,y=95+rng()*130,r=55+rng()*65;const g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,this.palette.fog);g.addColorStop(.45,this.palette.fog+'88');g.addColorStop(1,'transparent');c.globalAlpha=.2;circle(c,x,y,r,g);left=Math.min(left,x-r);top=Math.min(top,y-r);right=Math.max(right,x+r);bottom=Math.max(bottom,y+r);}
    out._tyranAlphaBounds=cloudBounds(left,top,right,bottom,480,320);return out;
  }
  makeCloudShadow() {
    const out=canvas(240,160),c=out.getContext('2d');
    c.drawImage(this.cloudSprite,0,0,240,160);
    c.globalCompositeOperation='source-in';c.fillStyle='#030c18';c.fillRect(0,0,240,160);
    const b=this.cloudSprite._tyranAlphaBounds;
    if(b)out._tyranAlphaBounds=cloudBounds(b.x*.5,b.y*.5,(b.x+b.width)*.5,(b.y+b.height)*.5,240,160);
    return out;
  }
  cloudPosition(cloud,h,scroll,time,layer=1,motion=true) {
    const depth=PARALLAX_LAYERS[layer],period=h+1000;
    return {
      x:cloud.x+this.parallaxX*(motion?depth.x:1)+Math.sin((motion?time:0)*.045+cloud.phase)*72,
      y:((cloud.y+scroll*(motion?depth.speed:1))%period+period)%period-500,
    };
  }
  drawCloudShadows(c,h,scroll,time,motion) {
    if(this.index===4||this.index===9)return;
    this.drawSoftCloudGroup(c,h,scroll,time,motion,true);
  }
  drawSoftCloudGroup(c,h,scroll,time,motion,shadows=false) {
    // Cloud sprites are already soft; drawing them directly costs less than a
    // half-resolution layer's clear, framebuffer switch and full-screen composite.
    if(shadows)this.drawCloudShadowSprites(c,h,scroll,time,motion);else this.drawCloudSprites(c,h,scroll,time,motion);
  }
  drawCloudShadowSprites(c,h,scroll,time,motion) {
    c.save();c.globalAlpha=this.index===7?.12:.19;
    for(const cloud of this.clouds){
      const {x,y}=this.cloudPosition(cloud,h,scroll,time,1,motion),r=cloud.r;
      // The same cloud at altitude casts a broad shadow to the lower right.
      drawCloudImage(c,this.cloudShadowSprite,x-r+42,y-r*.67+64,r*2,r*1.34);
    }
    c.restore();
  }
  drawCloudSprites(c,h,scroll,time,motion) {
    const space=this.index===4||this.index===9,moonlit=1-.75*(this.ground?.night[2]||0);
    for(let i=0;i<this.clouds.length;i++){
      const cloud=this.clouds[i],{x,y}=this.cloudPosition(cloud,h,scroll,time,1,motion);
      c.globalAlpha=moonlit*(space?.085:this.index===1?.2:this.index===3?.22:this.index===6?.15:.16);
      drawCloudImage(c,this.cloudSprite,x-cloud.r,y-cloud.r*.67,cloud.r*2,cloud.r*1.34);
    }
    // Larger wisps pass faster at the sides; keep the firing lane readable.
    for(let i=0;i<3;i++){
      const cloud=this.clouds[i+2],position=this.cloudPosition(cloud,h,scroll,time,2,motion);
      const x=(i%2?this.viewportWidth+70:-70)+(position.x-cloud.x)*1.3,r=cloud.r*1.35;
      c.globalAlpha=moonlit*(space?.065:this.index===1?.18:.14);
      drawCloudImage(c,this.cloudSprite,x-r,position.y-r*.67,r*2,r*1.34);
    }
  }
  drawGale(c,h,time) {
    const force=Math.abs(this.gale),across=Math.sign(this.gale);
    c.beginPath();c.strokeStyle=this.index===2||this.index===5?'#eec291':'#dcecf6';c.lineWidth=1.1;c.globalAlpha=.5*force;
    for(let i=0;i<90;i++){
      const speed=900+i%7*130,x=((i*191.7+across*time*speed)%(this.viewportWidth+160)+this.viewportWidth+160)%(this.viewportWidth+160)-80,y=(i*149.31+time*speed*.4)%(h+40)-20;
      c.moveTo(x,y);c.lineTo(x-across*46,y-18);
    }
    c.stroke();c.globalAlpha=1;
  }
  drawAtmosphere(c,h,scroll,time,quality,motion=true) {
    const space=this.index===4||this.index===9;
    c.save();
    if(quality!=='low') {
      this.drawSoftCloudGroup(c,h,scroll,time,motion);
      c.globalAlpha=1;
    }
    const weather=this.ground&&this.gpu.weather;
    if(weather)weather.draw(this.index,this.viewportWidth,h,scroll,time,this.gale);
    else if(this.gale)this.drawGale(c,h,time);
    const count=weather?0:quality==='low'?13:this.index===1?75:this.index===7?70:38;
    const streaks=this.index===7||this.index===2||this.index===5;
    if(streaks){
      c.beginPath();c.strokeStyle=this.index===7?'rgba(162,189,220,.17)':'rgba(238,194,145,.2)';c.lineWidth=this.index===7?.8:.7;
    }else{
      const color=this.index===1?'#e4f6f2':this.index===6?'#ffa26e':this.index===8?'#a9ffd3':space?'#c6c1e6':'#acdabb';
      c.fillStyle=color;if(this.index===6){c.strokeStyle=color;c.lineWidth=.7;}
    }
    for(let group=0;group<Math.ceil(this.viewportWidth/WIDTH);group++)for(let i=0;i<count;i++) {
      const depth=.3+(i%7)*.13;
      const layer=PARALLAX_LAYERS[i%3===0?2:1];
      const x=group*WIDTH+((i*191.7+this.parallaxX*(motion?layer.x:1)+Math.sin(time*.2+i)*18+(this.index===2||this.index===5?time*55:0))%WIDTH+WIDTH)%WIDTH;
      const y=((i*149.31+scroll*(motion?layer.speed:1)+time*(this.index===1?18:4))%(h+40)+h+40)%(h+40)-20;
      if(streaks){c.moveTo(x,y);c.lineTo(this.index===7?x-4:x+6+depth*8,this.index===7?y+17:y+1);continue;}
      if(x>this.viewportWidth+4)continue;
      c.globalAlpha=this.index===1?.25+depth*.28:this.index===6?.15+Math.sin(time+i)*.12:.16+Math.sin(time*.8+i)*.1;
      c.beginPath();c.arc(x,y,(space?.6:1)*depth,0,TAU);c.fill();
      if(this.index===6&&i%4===0){c.beginPath();c.moveTo(x,y);c.lineTo(x-1,y+5);c.stroke();}
    }
    if(streaks)c.stroke();
    c.globalAlpha=1;
    if((this.index===0||this.index===3||this.index===8)&&quality!=='low') {
      // Slow, soft sun shafts sit above the canopy and behind combat effects.
      // Each shaft submits eight slices hugging its slanted band rather than
      // one mostly transparent full-height quad.
      c.save();c.globalCompositeOperation='screen';c.globalAlpha=.038;
      const sx=384/256,sy=h/512;
      for(let i=0;i<Math.ceil(this.viewportWidth/390);i++){
        const x=100+i*390+Math.sin(time*.03+i)*60-24;
        for(const slice of SHAFT_SLICES)c.drawImage(this.shaftSprite,slice.sx,slice.sy,slice.sw,slice.sh,x+slice.sx*sx,slice.sy*sy,slice.sw*sx,slice.sh*sy);
      }
      c.restore();
    }
    c.restore();
  }
}
