import {BUILDINGS, UNITS, UNIT_CAP, RESEARCH, BUILDING_UPGRADES, RACES, MAP_SIZES, MAP_PROFILES, EVENT_KINDS, TEAM_STATS, TIMELINE_LIMIT, ROUTE_LIMIT, buildingRole, unitRole, teamRace, raceBuilding, raceUnit, unitStats} from './sim.js';
import {DOCTRINES} from './ai.js';
import {ABILITIES, abilityFor} from './abilities.js';
import {MISSIONS} from './campaign.js';
import {CARGO, CARGO_DROP, SUPPORT, SUPPORT_IDS, AUTHORITY_CAP, SALVAGE_LIFE} from './field.js';
import {ENVIRONMENTS} from './environments.js';

export const SAVE_KEY = 'ashline.save.v1';
const VERSION = 1, MAX_BYTES = 16_000_000, MAX_EFFECTS = Math.max(4096, UNIT_CAP * 8);
const FIELDS = ['width', 'height', 'seed', 'mapProfile', 'environment', 'layout', 'difficulty', 'rng', 'nextId', 'time', 'status', 'entities', 'teams', 'effects', 'events', 'navVersion', 'navBuilt', 'fogClock', 'ai', 'aiTeams', 'aiByTeam', 'alertAt', 'sites', 'mission', 'reveals', 'field', 'timeline'];
const GRIDS = {terrain: Uint8Array, minerals: Float32Array, mineralTypes: Uint8Array, blocked: Uint8Array, regions: Uint16Array};
const fail = reason => { throw new Error(reason); };
const valid = condition => { if (!condition) fail('Saved operation is damaged or incompatible.'); };
const number = (value, min = -1e12, max = 1e12) => Number.isFinite(value) && value >= min && value <= max;
const integer = (value, min = 0, max = 1e12) => Number.isInteger(value) && number(value, min, max);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// Compact 72 × 56 operations predate the size table and still load.
const dimensions = value => object(value) && [{width: 72, height: 56}, ...Object.values(MAP_SIZES)].some(size => value.width === size.width && value.height === size.height);
const inBounds = (value, width, height) => object(value) && number(value.x, 0, width) && number(value.y, 0, height);
const label = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;

// Bound the JSON graph before reading fields, including optional order/path data.
function validateTree(value, depth = 0) {
  valid(depth <= 12);
  if (typeof value === 'number') valid(Number.isFinite(value));
  else if (typeof value === 'string') valid(value.length <= 1000);
  else if (value && typeof value === 'object') {
    const entries = Object.entries(value); valid(entries.length <= 100_000);
    for (const [key, child] of entries) {
      valid(!['__proto__', 'constructor', 'prototype'].includes(key));
      validateTree(child, depth + 1);
    }
  }
}

// A stored layout: integer anchors inside the map, the rival's the exact mirror of the home anchor, and a dihedral frame.
function validateLayout(s) {
  const {layout} = s, inside = p => object(p) && integer(p.x, 1, s.width) && integer(p.y, 1, s.height);
  valid(object(layout) && inside(layout.start) && inside(layout.end) && layout.end.x === s.width + 1 - layout.start.x && layout.end.y === s.height + 1 - layout.start.y);
  const f = layout.frame;
  valid(Array.isArray(f) && f.length === 4 && f.every(v => [-1, 0, 1].includes(v)) && Math.abs(f[0] * f[3] - f[1] * f[2]) === 1 && f[0] * f[1] + f[2] * f[3] === 0 && Math.abs(f[0]) + Math.abs(f[1]) === 1);
}

function validateGame(s) {
  valid(dimensions(s));
  const {width, height} = s, cells = width * height, point = value => inBounds(value, width, height);
  valid(typeof s.seed === 'string' && ['easy', 'normal', 'hard'].includes(s.difficulty));
  if(s.mapProfile!==undefined)valid(Object.keys(MAP_PROFILES).includes(s.mapProfile));
  if(s.environment!==undefined)valid(typeof s.environment==='string'&&Object.hasOwn(ENVIRONMENTS,s.environment));
  if(s.layout!==undefined)validateLayout(s);
  if(s.alertAt!==undefined)valid(number(s.alertAt,0,s.time));
  valid(['playing', 'victory', 'defeat'].includes(s.status) && number(s.time, 0));
  valid(integer(s.rng, 1, 0xffffffff) && integer(s.nextId, 1) && integer(s.navVersion) && integer(s.navBuilt, -1) && s.navBuilt <= s.navVersion && number(s.fogClock, -1, 1));
  const grid = (values, max, whole = true) => Array.isArray(values) && values.length === cells && values.every(value => whole ? integer(value, 0, max) : number(value, 0, max));
  valid(grid(s.terrain, 5) && grid(s.minerals, 1e6, false) && grid(s.mineralTypes, 3) && grid(s.blocked, 1) && grid(s.regions, cells));
  for (const key of ['visible', 'explored']) valid(Array.isArray(s[key]) && s[key].length === 2 && s[key].every(values => grid(values, 1)));
  valid(Array.isArray(s.teams) && s.teams.length === 2 && s.teams.every(t => object(t) && number(t.credits, 0) && integer(t.kills)));
  if(s.timeline!==undefined)valid(object(s.timeline)&&integer(s.timeline.step,1,1e6)&&Array.isArray(s.timeline.samples)&&s.timeline.samples.length<=TIMELINE_LIMIT&&s.timeline.samples.every(row=>Array.isArray(row)&&row.length===4&&row.every(value=>number(value,0))));
  for(const team of s.teams){
    if(team.race!==undefined)valid(Object.hasOwn(RACES,team.race));
    if(team.research!==undefined)valid(object(team.research)&&Object.entries(team.research).every(([id,value])=>Object.hasOwn(RESEARCH,id)&&value===true&&RESEARCH[id].requires.every(required=>team.research[required]))&&Object.keys(team.research).filter(id=>RESEARCH[id].mastery).length<=1);
    if(team.powerStatus!==undefined)valid(['stable','reserve','brownout'].includes(team.powerStatus));
    if(team.stats!==undefined)valid(object(team.stats)&&Object.entries(team.stats).every(([key,value])=>TEAM_STATS.includes(key)&&number(value,0))&&(team.stats.unseenUnitKills??0)<=(team.stats.unitKills??0)&&(team.stats.unseenStructureKills??0)<=(team.stats.structureKills??0));
  }
  valid(Array.isArray(s.entities) && s.entities.length <= cells + UNIT_CAP*2);
  const ids = new Set(), unitCounts = [0, 0];
  for (const e of s.entities) {
    valid(object(e) && ['unit', 'building'].includes(e.kind) && [0, 1].includes(e.team));
    const definitions = e.kind === 'building' ? BUILDINGS : UNITS;
    valid(Object.hasOwn(definitions, e.type)); const d = definitions[e.type], role=e.kind==='building'?buildingRole(e):unitRole(e);
    valid(d.race==='both'||d.race===teamRace(s,e.team));
    valid(integer(e.id, 1, s.nextId - 1) && !ids.has(e.id)); ids.add(e.id);
    valid(e.rank === undefined && (e.kills === undefined || e.kind === 'unit' && integer(e.kills)));
    // The part of a unit's kills that its team did not see happen.
    if(e.unseenKills!==undefined)valid(e.kind==='unit'&&integer(e.unseenKills,0,e.kills??0));
    if(e.tech!==undefined)valid(e.kind==='unit'&&Array.isArray(e.tech)&&e.tech.length<=Object.keys(RESEARCH).length&&new Set(e.tech).size===e.tech.length&&e.tech.every(id=>Object.hasOwn(RESEARCH,id)&&RESEARCH[id].requires.every(required=>e.tech.includes(required))));
    const maxHp = e.kind === 'unit' ? unitStats(e).hp : d.hp;
    valid(e.size === d.size && e.maxHp === maxHp && number(e.hp, 0, maxHp) && number(e.progress, 0, 1) && point(e) && number(e.angle) && number(e.cooldown, 0) && number(e.repath));
    valid(object(e.order) && ['idle', 'move', 'attack', 'attackMove', 'harvest', 'explore'].includes(e.order.type));
    if(e.stance!==undefined)valid(e.kind==='unit'&&d.damage>0&&['guard','defend'].includes(e.stance));
    if(e.defendAnchor!==undefined)valid(e.kind==='unit'&&d.damage>0&&e.stance==='defend'&&e.order.type==='idle'&&point(e.defendAnchor));
    if(e.retaliationTargetId!==undefined)valid(e.defendAnchor!==undefined&&integer(e.retaliationTargetId,1,s.nextId-1));
    if(e.defendReturning!==undefined)valid(e.defendAnchor!==undefined&&typeof e.defendReturning==='boolean');
    if(e.order.speedLimit!==undefined)valid(e.kind==='unit'&&['move','attackMove'].includes(e.order.type)&&number(e.order.speedLimit,.1,30));
    if(e.order.turnRateLimit!==undefined)valid(e.kind==='unit'&&['move','attackMove'].includes(e.order.type)&&number(e.order.turnRateLimit,.1,7));
    if(e.order.formation!==undefined){
      const formation=e.order.formation;
      valid(e.kind==='unit'&&['move','attackMove','idle','harvest'].includes(e.order.type)&&point(e.order)&&point(formation)&&number(formation.dx,-width,width)&&number(formation.dy,-height,height));
      if(formation.compact!==undefined)valid(typeof formation.compact==='boolean');
      if(formation.group!==undefined)valid(integer(formation.group,0,0xffffffff));
      if(formation.angle!==undefined)valid(number(formation.angle,-Math.PI,Math.PI));
      if(formation.facing!==undefined)valid(number(formation.facing,-Math.PI,Math.PI));
    }
    if(e.order.facing!==undefined)valid(e.kind==='unit'&&['move','attackMove'].includes(e.order.type)&&number(e.order.facing,-Math.PI,Math.PI));
    if(e.formationReady!==undefined)valid(e.kind==='unit'&&e.order.type==='move'&&e.order.formation!==undefined&&typeof e.formationReady==='boolean');
    if (['move', 'attack', 'attackMove'].includes(e.order.type)) valid(point(e.order));
    for (const key of ['x', 'y']) if (e.order[key] !== undefined) valid(number(e.order[key], 0, key === 'x' ? width : height));
    for (const key of ['targetId', 'attackerId']) if (e[key] != null) valid(integer(e[key], 1, s.nextId - 1));
    if (e.route !== undefined) {
      const route = e.route;
      valid(e.kind === 'unit' && object(route) && Array.isArray(route.legs) && integer(route.legs.length, 1, ROUTE_LIMIT) && (route.loop === undefined || route.loop === true && route.legs.length > 1));
      for (const leg of route.legs) valid(point(leg) && ['move', 'attack', 'attackMove'].includes(leg.type) && (leg.targetId === undefined || integer(leg.targetId, 1, s.nextId - 1)));
    }
    if (e.order.targetId != null) valid(integer(e.order.targetId, 1, s.nextId - 1));
    if (e.order.tile !== undefined) valid(integer(e.order.tile, 0, cells - 1) && point(e.order) && number(e.order.nextPlan, 0) && integer(e.order.navVersion));
    valid(Array.isArray(e.path) && e.path.length <= cells && e.path.every(p=>point(p)&&(p.flock===undefined||typeof p.flock==='boolean')&&(p.trafficId===undefined||integer(p.trafficId,1,s.nextId-1))));
    if (e.pathGoal !== undefined) valid(point(e.pathGoal));
    if (e.rally !== undefined) valid(point(e.rally));
    if (e.trafficWait !== undefined) valid(e.kind === 'unit' && number(e.trafficWait, 0, .8));
    if(e.controlGroup!==undefined)valid(integer(e.controlGroup,1,5));
    if(e.turnVelocity!==undefined)valid(e.kind==='unit'&&number(e.turnVelocity));
    if(e.moveSpeed!==undefined)valid(e.kind==='unit'&&number(e.moveSpeed,0,30));
    if(e.moving!==undefined)valid(e.kind==='unit'&&typeof e.moving==='boolean');
    if(e.steerSide!==undefined)valid(e.kind==='unit'&&[-1,1].includes(e.steerSide));
    if(e.passTargetId!==undefined)valid(e.kind==='unit'&&integer(e.passTargetId,1,s.nextId-1));
    if(e.avoidUntil!==undefined)valid(e.kind==='unit'&&number(e.avoidUntil,0));
    for(const key of ['trafficBlockedAt','crowdPlanAt'])if(e[key]!==undefined)valid(e.kind==='unit'&&number(e[key],0));
    if(e.yieldReturn!==undefined)valid(e.kind==='unit'&&point(e.yieldReturn)&&point(e.yieldPoint)&&integer(e.yieldFor,1,s.nextId-1));
    if(e.yieldWaiting!==undefined)valid(e.kind==='unit'&&typeof e.yieldWaiting==='boolean');
    if(e.steerUntil!==undefined)valid(e.kind==='unit'&&number(e.steerUntil,0));
    if(e.aimAngle!==undefined)valid(number(e.aimAngle));
    if (e.passUntil !== undefined) valid(e.kind === 'unit' && number(e.passUntil, 0, s.time + 1.5));
    if (e.repairing !== undefined) valid(e.kind === 'building' && typeof e.repairing === 'boolean');
    if(e.reserve!==undefined)valid(e.kind==='building'&&role==='capacitor'&&number(e.reserve,0,d.reserveCapacity));
    if(e.research!==undefined)valid(e.kind==='building'&&(e.research===null||role==='lab'&&object(e.research)&&Object.hasOwn(RESEARCH,e.research.id)&&number(e.research.progress,0,1)));
    if(e.upgrades!==undefined)valid(e.kind==='building'&&object(e.upgrades)&&Object.entries(e.upgrades).every(([id,value])=>Object.hasOwn(BUILDING_UPGRADES,id)&&value===true&&BUILDING_UPGRADES[id].types.includes(role)));
    if(e.upgrade!==undefined)valid(e.kind==='building'&&(e.upgrade===null||object(e.upgrade)&&Object.hasOwn(BUILDING_UPGRADES,e.upgrade.id)&&BUILDING_UPGRADES[e.upgrade.id].types.includes(role)&&!e.upgrades?.[e.upgrade.id]&&number(e.upgrade.progress,0,1)));
    if(e.powerRatio!==undefined)valid(e.kind==='building'&&number(e.powerRatio,0,1));
    if(e.powerStatus!==undefined)valid(e.kind==='building'&&['stable','reserve','brownout'].includes(e.powerStatus));
    if(e.wallConnections!==undefined)valid(e.kind==='building'&&role==='wall'&&integer(e.wallConnections,0,15));
    if(e.tag!==undefined)valid(label(e.tag,40));
    const ability=e.kind==='unit'?abilityFor(e):null;
    if(e.abilityReadyAt!==undefined)valid(ability&&number(e.abilityReadyAt,0,s.time+ability.cooldown+1e-6));
    if(e.abilityUntil!==undefined)valid(ability?.target==='self'&&ability.duration>0&&number(e.abilityUntil,0,s.time+ability.duration+1e-6));
    if(e.barrage!==undefined)valid(ability?.id==='barrage'&&point(e.barrage)&&integer(e.barrage.shots,1,ability.shots)&&number(e.barrage.next,0,s.time+ability.interval+1e-6));
    if(e.repairActive!==undefined)valid(e.kind==='unit'&&role==='engineer'&&typeof e.repairActive==='boolean');
    if(e.repairTargetId!==undefined)valid(e.kind==='unit'&&role==='engineer'&&(e.repairTargetId===null||integer(e.repairTargetId,1,s.nextId-1)));
    if (e.processingAmount !== undefined || e.processingTotal !== undefined) valid(e.kind === 'building' && ['refinery', 'core'].includes(role) && number(e.processingAmount, 0) && number(e.processingTotal, e.processingAmount));
    if(e.processingType!==undefined)valid(e.kind==='building'&&['refinery','core'].includes(role)&&integer(e.processingType,0,3));
    if(e.cargoType!==undefined)valid(e.kind==='unit'&&role==='harvester'&&integer(e.cargoType,0,3));
    if (e.unload !== undefined) valid(e.kind === 'unit' && role==='harvester' && number(e.unload, 0, 1.2));
    if (e.unloadDepotId !== undefined) {
      valid(e.kind === 'unit' && role==='harvester' && (e.unloadDepotId === null || integer(e.unloadDepotId, 1, s.nextId - 1)));
      if (e.unloadDepotId !== null) {
        const depot = s.entities.find(depot => depot.id === e.unloadDepotId);
        // Destruction later in a tick can leave this reference stale until the hauler updates.
        valid(!depot || depot.kind === 'building' && ['refinery', 'core'].includes(buildingRole(depot)) && depot.team === e.team && depot.progress === 1);
      }
    }
    if (e.kind === 'building') {
      valid(integer(e.x, 0, width - e.size) && integer(e.y, 0, height - e.size));
      valid(Array.isArray(e.queue) && e.queue.length <= 6 && e.queue.every(q => object(q) && UNITS[q.type]?.producer === e.type && number(q.progress, 0, 1)));
      if (e.haulerPending !== undefined) valid(typeof e.haulerPending === 'boolean' && role==='refinery');
    } else {
      valid(e.queue === undefined && e.haulerPending === undefined);
      valid(++unitCounts[e.team] <= UNIT_CAP && e.x < width && e.y < height && e.progress === 1);
      if (role==='harvester') valid(number(e.cargo, 0, d.capacity + .001) && ['gather', 'return'].includes(e.harvestPhase));
      if (e.mineralTile !== undefined) valid(integer(e.mineralTile, -1, cells - 1));
      if(e.mineralRetryDelay!==undefined)valid(role==='harvester'&&[4,8,12].includes(e.mineralRetryDelay));
    }
    for (const key of ['pathVersion', 'mineralNavVersion']) if (e[key] !== undefined) valid(integer(e[key]));
    for (const key of ['lastHit', 'mineralSearchAt']) if (e[key] !== undefined) valid(number(e[key], 0));
    for (const key of ['harvestTargetX', 'harvestTargetY']) if (e[key] !== undefined) valid(number(e[key], 0, key.endsWith('X') ? width : height));
  }
  if(s.aiTeams!==undefined)valid(Array.isArray(s.aiTeams)&&s.aiTeams.every(team=>[0,1].includes(team))&&new Set(s.aiTeams).size===s.aiTeams.length);
  if(s.aiByTeam!==undefined)valid(object(s.aiByTeam)&&Object.keys(s.aiByTeam).every(key=>key==='0'));
  if(s.aiTeams?.includes(0))valid(object(s.aiByTeam)&&object(s.aiByTeam[0]));
  for(const ai of [s.ai,...Object.values(s.aiByTeam||{})]){
    valid(object(ai)&&object(ai.known)&&number(ai.nextThink,0)&&number(ai.nextRaid,0)&&typeof ai.mode==='string');
    if(ai.doctrine!==undefined)valid(Object.keys(DOCTRINES).includes(ai.doctrine));
    for(const key of ['scoutIndex','buildIndex','raid'])valid(integer(ai[key]));
    for(const key of ['nextExpand','regroupUntil','nextMineralScan','nextHarass','nextWalls','nextRefinery'])if(ai[key]!==undefined)valid(number(ai[key],0));
    // Commander plans: waves, the hauler raid, scouting and the last confirmed fire from concealment.
    const unitIds=(ids,max=UNIT_CAP)=>Array.isArray(ids)&&ids.length<=max&&ids.every(id=>integer(id,1,s.nextId-1))&&new Set(ids).size===ids.length;
    const entityId=id=>id===undefined||integer(id,1,s.nextId-1),moment=value=>number(value,0,s.time);
    if(ai.waveId!==undefined)valid(integer(ai.waveId,1));
    if(ai.wallTried!==undefined)valid(unitIds(ai.wallTried,64));
    if(ai.waves!==undefined)valid(Array.isArray(ai.waves)&&ai.waves.length<=64&&ai.waves.every(w=>object(w)&&integer(w.id,1,ai.waveId??0)&&['raid','response'].includes(w.kind)&&unitIds(w.ids)&&point({x:w.tx,y:w.ty})&&
      ['advance','regroup'].includes(w.state)&&moment(w.since)&&entityId(w.targetId)&&entityId(w.siege)&&(w.tries===undefined||integer(w.tries,0,1e6))&&
      (w.state==='regroup'?point({x:w.rx,y:w.ry})&&number(w.need,0):w.rx===undefined&&w.ry===undefined&&w.need===undefined)));
    if(ai.harass!==undefined){const h=ai.harass;valid(object(h)&&unitIds(h.ids,8)&&point({x:h.tx,y:h.ty})&&['hunt','return'].includes(h.state)&&moment(h.since)&&integer(h.legs,0,1e6)&&[h.preyAt,h.arrived].every(t=>t===undefined||moment(t)));}
    if(ai.relays!==undefined)valid(Array.isArray(ai.relays)&&ai.relays.length<=8&&ai.relays.every(p=>object(p)&&s.field?.relays?.some(r=>r.id===p.id)&&unitIds(p.ids,8)&&moment(p.since)));
    if(ai.relayRest!==undefined)valid(object(ai.relayRest)&&Object.keys(ai.relayRest).length<=16&&Object.values(ai.relayRest).every(at=>number(at,0)));
    if(ai.nextRelay!==undefined)valid(number(ai.nextRelay,0));
    if(ai.intel!==undefined){
      const i=ai.intel;valid(object(i)&&integer(i.index,0,64)&&number(i.next,0)&&entityId(i.scoutId)&&(i.repair===undefined||i.repair===true)&&(i.explore===undefined||number(i.explore,0)));
      if(i.spot!==undefined)valid(point(i.spot)&&number(i.spot.until,0));
      if(i.route!==undefined)valid(Array.isArray(i.route)&&i.route.length<=8&&i.route.every(point)&&i.index<i.route.length);
    }
    if(ai.shelled!==undefined){const f=ai.shelled;valid(point(f)&&moment(f.at)&&integer(f.hits,1,1e6));if(f.answered!==undefined)valid(moment(f.answered)&&number(f.bx,-1.000001,1.000001)&&number(f.by,-1.000001,1.000001));}
    if(ai.miningSites!==undefined)valid(Array.isArray(ai.miningSites)&&ai.miningSites.length<=128&&ai.miningSites.every(site=>point(site)&&number(site.amount,0,1e6)&&number(site.seenAt,0,s.time)));
    if(ai.outpostId!==undefined)valid(integer(ai.outpostId,1,s.nextId-1));
    if(ai.outpostOre!==undefined)valid(point(ai.outpostOre));
    if(ai.expansion!==undefined){
      const plan=ai.expansion;valid(point(plan)&&integer(plan.x,0,width-3)&&integer(plan.y,0,height-3)&&point({x:plan.oreX,y:plan.oreY})&&point({x:plan.lastX,y:plan.lastY})&&number(plan.startedAt,0,s.time)&&number(plan.lastProgressAt,0,s.time));
      if(plan.unitId!==undefined)valid(integer(plan.unitId,1,s.nextId-1));
    }
    for(const [key,memory] of Object.entries(ai.known))valid(object(memory)&&String(memory.id)===key&&integer(memory.id,1,s.nextId-1)&&['unit','building'].includes(memory.kind)&&Object.hasOwn(memory.kind==='building'?BUILDINGS:UNITS,memory.type)&&point(memory)&&number(memory.hp,0)&&number(memory.seenAt,0));
  }
  valid(Array.isArray(s.effects) && s.effects.length <= MAX_EFFECTS && s.effects.every(e => object(e) && ['explosion', 'shot', 'shell', 'rocket'].includes(e.type) && point(e) && number(e.life, 0, 10) && number(e.maxLife, .001, 10) && [0, 1].includes(e.team) && (e.type === 'explosion' ? number(e.size, 0, 10) : point({x: e.tx, y: e.ty}))));
  for (const effect of s.effects) if (effect.type === 'rocket') {
    valid(['rocket', 'rocketTower', 'capital'].includes(effect.weapon) && integer(effect.attackerId, 1, s.nextId - 1) && integer(effect.targetId, 1, s.nextId - 1) && number(effect.maxLife, .2, .65) && effect.life > 0 && effect.life <= effect.maxLife);
    if (effect.damage !== undefined) valid(effect.weapon === 'rocketTower' ? effect.damage === BUILDINGS[raceBuilding(s,effect.team,'rocketTower')].damage : [0, 1, 2, 3].some(rank => [1,1.18].some(weapons=>[1,1.1].some(ballistics=>effect.damage === UNITS[raceUnit(s,effect.team,effect.weapon)].damage * (1 + .2 * rank)*weapons*ballistics))));
  }
  valid(Array.isArray(s.events) && s.events.length <= 100_000 && s.events.every(e => object(e) && typeof e.text === 'string' && [0, 1].includes(e.team) && number(e.time, 0)));
  // Event details are optional; older saves carry only text, team and time.
  const roles=new Set([...Object.values(BUILDINGS),...Object.values(UNITS)].map(d=>d.role));
  for(const e of s.events){
    if(e.kind!==undefined)valid(EVENT_KINDS.includes(e.kind));
    if(e.x!==undefined||e.y!==undefined)valid(point(e));
    if(e.entityId!==undefined)valid(integer(e.entityId,1,s.nextId-1));
    if(e.role!==undefined)valid(roles.has(e.role));
    if(e.rank!==undefined)valid(integer(e.rank,0,3));
    if(e.amount!==undefined)valid(number(e.amount,0));
    if(e.mineralType!==undefined)valid(integer(e.mineralType,0,3));
    if(e.speaker!==undefined)valid(label(e.speaker,40));
    if(e.status!==undefined)valid(label(e.status,40));
    if(e.objective!==undefined)valid(label(e.objective,40));
    if(e.support!==undefined)valid(SUPPORT_IDS.includes(e.support));
    if(e.ability!==undefined)valid(Object.values(ABILITIES).some(a=>a.id===e.ability));
    if(e.count!==undefined)valid(integer(e.count,1,UNIT_CAP*2));
  }
  if(s.sites!==undefined){
    valid(Array.isArray(s.sites)&&s.sites.length<=128);
    const siteIds=new Set();
    for(const site of s.sites){valid(object(site)&&label(site.id,40)&&!siteIds.has(site.id)&&label(site.kind,40)&&label(site.name,60)&&point(site)&&number(site.r,0,Math.max(width,height)));siteIds.add(site.id);}
  }
  // Flares and other temporary reveals belong to one team and expire with simulation time.
  if(s.reveals!==undefined)valid(Array.isArray(s.reveals)&&s.reveals.length<=UNIT_CAP*2&&s.reveals.every(r=>object(r)&&[0,1].includes(r.team)&&point(r)&&number(r.r,.5,20)&&number(r.until,0,s.time+60)));
  if(s.field!==undefined)validateField(s,s.field,point);
  if(s.mission!==undefined)validateMission(s,s.mission,point);
}

// Relays, command authority and support calls still in the air.
function validateField(s,f,point){
  const side=value=>value===null||value===0||value===1;
  valid(object(f)&&Array.isArray(f.relays)&&f.relays.length<=16&&number(f.nextCheck,0,s.time+.25+1e-6));
  const ids=new Set();
  for(const r of f.relays){
    valid(object(r)&&label(r.id,40)&&!ids.has(r.id)&&label(r.name,80)&&point(r)&&r.x<s.width&&r.y<s.height);ids.add(r.id);
    valid(side(r.owner)&&side(r.side)&&(r.owner===null||r.side===r.owner)&&number(r.progress,0,1)&&Array.isArray(r.known)&&r.known.length===2&&r.known.every(side));
  }
  valid(Array.isArray(f.teams)&&f.teams.length===2&&f.teams.every(t=>object(t)&&number(t.authority,0,AUTHORITY_CAP)&&object(t.ready)&&Object.entries(t.ready).every(([id,at])=>SUPPORT_IDS.includes(id)&&number(at,0,s.time+SUPPORT[id].cooldown+1e-6))));
  if(f.drops!==undefined)valid(Number.isInteger(f.drops)&&number(f.drops,0,s.time/CARGO_DROP.every+1e-6));
  if(f.wrecks!==undefined)valid(Array.isArray(f.wrecks)&&f.wrecks.length>0&&f.wrecks.length<=80&&f.wrecks.every(w=>object(w)&&point(w)&&number(w.value,1,1000)&&number(w.left,0,w.value)&&w.left>0&&number(w.until,s.time-.5,s.time+SALVAGE_LIFE+1e-6)));
  if(f.cargo!==undefined)valid(Array.isArray(f.cargo)&&f.cargo.length>0&&f.cargo.length<=16&&f.cargo.every(c=>object(c)&&point(c)&&c.x<s.width&&c.y<s.height&&Object.hasOwn(CARGO,c.kind)&&(c.opened===undefined||c.opened===true)&&(c.lands===undefined||number(c.lands,0,s.time+CARGO_DROP.fall+1e-6))&&Array.isArray(c.known)&&c.known.length===2&&c.known.every(value=>typeof value==='boolean')));
  valid(Array.isArray(f.calls)&&f.calls.length<=64&&f.calls.every(c=>object(c)&&SUPPORT_IDS.includes(c.id)&&c.id!=='sweep'&&[0,1].includes(c.team)&&point(c)&&c.x<s.width&&c.y<s.height&&number(c.from,0,s.time)&&number(c.at,c.from,c.from+(SUPPORT[c.id].delay??SUPPORT[c.id].duration)+1e-6)));
}

// Mission progress is plain data tied to its definition: objectives, triggers and zones must match by id.
function validateMission(s,m,point){
  valid(object(m)&&typeof m.id==='string'&&Object.hasOwn(MISSIONS,m.id));
  const def=MISSIONS[m.id],span=Math.max(s.width,s.height),zones=def.zones||[];
  valid(Array.isArray(m.objectives)&&m.objectives.length===def.objectives.length&&m.objectives.every((o,i)=>object(o)&&o.id===def.objectives[i].id&&['active','done','failed'].includes(o.state)&&number(o.progress,0)&&typeof o.revealed==='boolean'));
  valid(object(m.fired)&&Object.entries(m.fired).every(([id,fired])=>fired===true&&(def.triggers||[]).some(t=>t.id===id)));
  // Objectives, triggers and fail rules look zones up by id, so every zone of the definition is present, in order.
  valid(Array.isArray(m.zones)&&m.zones.length===zones.length&&m.zones.every((z,i)=>object(z)&&z.id===zones[i].id&&point(z)&&number(z.r,.1,span)&&label(z.label,80)));
  valid(object(m.counters)&&Object.keys(m.counters).length<=256&&Object.entries(m.counters).every(([key,value])=>key.length<=80&&number(value,0)));
  // Checks run every step until they reach the clock, so a check far behind it would run timers fast.
  valid(number(m.startedAt,0,s.time)&&number(m.nextCheck,Math.max(m.startedAt,s.time-.25)-1e-6,s.time+.25+1e-6));
  if(m.score!==undefined)valid(number(m.score,0));
  if(m.directives!==undefined)valid(object(m.directives)&&Object.entries(m.directives).every(([team,d])=>['0','1'].includes(team)&&object(d)&&
    (d.attack===null||point(d.attack))&&(d.defend===null||point(d.defend)&&number(d.defend.r,0,span))&&typeof d.noExpand==='boolean'&&(d.waveSize===undefined||integer(d.waveSize,1,UNIT_CAP))));
}

export function encodeGame(game, view = {}) {
  valid(dimensions(game));
  const snapshot = Object.fromEntries(FIELDS.map(key => [key, game[key]]));
  for (const key of Object.keys(GRIDS)) snapshot[key] = Array.from(game[key]??(key==='mineralTypes'?game.minerals.map(amount=>amount>0?1:0):[]));
  for (const key of ['visible', 'explored']) snapshot[key] = game[key].map(values => Array.from(values));
  const camera = inBounds(view, game.width, game.height) && number(view.zoom, 8, 128) ? {x: view.x, y: view.y, zoom: view.zoom} : {};
  // Preserve last-seen fog knowledge, but keep DOM/canvas/input state out of the save.
  const rememberedBuildings = view.rememberedBuildings ?? [];
  const knownOre = Array.from(view.knownOre ?? new Float32Array(game.width * game.height));
  const text = JSON.stringify({version: VERSION, savedAt: new Date().toISOString(), game: snapshot, view: camera, rememberedBuildings, knownOre});
  decodeGame(text); // Validate before replacing the previous save.
  return text;
}

export function decodeGame(text) {
  valid(typeof text === 'string' && text.length <= MAX_BYTES);
  let data;
  try { data = JSON.parse(text); } catch { fail('Saved operation is damaged.'); }
  valid(object(data));
  if (data.version !== VERSION) fail('This save uses an unsupported version.');
  validateTree(data);
  valid(typeof data.savedAt === 'string' && Number.isFinite(Date.parse(data.savedAt)));
  if(object(data.game)&&data.game.mineralTypes===undefined&&Array.isArray(data.game.minerals))data.game.mineralTypes=data.game.minerals.map(amount=>amount>0?1:0);
  validateGame(data.game);
  data.game.environment??='ash';
  const {width, height} = data.game, cells = width * height;
  valid(object(data.view) && (!Object.keys(data.view).length || inBounds(data.view, width, height) && number(data.view.zoom, 8, 128)));
  const rememberedBuildings = data.rememberedBuildings ?? [], knownOre = data.knownOre ?? Array(cells).fill(0);
  valid(Array.isArray(rememberedBuildings) && rememberedBuildings.length <= cells && rememberedBuildings.every(e => object(e) && e.kind === 'building' && e.team === 1 && number(e.rememberedAt, 0) && Array.isArray(e.queue) && e.queue.length <= 6));
  // The same entity schema validates remembered buildings, including ones since destroyed.
  if (rememberedBuildings.length) validateGame({...data.game, entities: rememberedBuildings});
  valid(Array.isArray(knownOre) && knownOre.length === cells && knownOre.every(value => number(value, 0, 1e6)));
  for (const [key, Type] of Object.entries(GRIDS)) data.game[key] = new Type(data.game[key]);
  // Lava is gone from Tephra: a molten pool from an older save cools to raised rock, which blocks movement just as it did.
  data.game.terrain.forEach((type, i, terrain) => { if (type === 3) terrain[i] = 1; });
  for (const key of ['visible', 'explored']) data.game[key] = data.game[key].map(values => new Uint8Array(values));
  return {game: data.game, view: data.view, savedAt: data.savedAt, rememberedBuildings, knownOre: new Float32Array(knownOre)};
}

export function saveGame(game, view = {}, storage) {
  try {
    const text = encodeGame(game, view), store = storage ?? globalThis.localStorage;
    store.setItem(SAVE_KEY, text);
    const savedAt = JSON.parse(text).savedAt;
    writeSaveMeta(store, text, {seed: game.seed, difficulty: game.difficulty, time: game.time, savedAt});
    return {ok: true, reason: '', savedAt};
  } catch (error) {
    return {ok: false, reason: error instanceof TypeError || ['SecurityError', 'QuotaExceededError'].includes(error?.name) ? 'Could not save. Browser storage is unavailable or full.' : error?.message || 'Could not save this operation.'};
  }
}

export function loadGame(storage) {
  try {
    const text = (storage ?? globalThis.localStorage).getItem(SAVE_KEY);
    if (text === null) return {ok: false, reason: 'No saved operation.'};
    return {ok: true, reason: '', ...decodeGame(text)};
  } catch (error) {
    return {ok: false, reason: error instanceof TypeError || error?.name === 'SecurityError' ? 'Could not load. Browser storage is unavailable.' : error?.message || 'Could not load this operation.'};
  }
}

// The menu shows the saved operation every time it opens. A small metadata entry, written after the
// save itself, answers that without parsing and validating megabytes of state. It counts only while
// it still describes the stored save (same length and header timestamp); otherwise, as for saves
// written before it existed, the full decode answers and refreshes the entry.
export const SAVE_META_KEY = `${SAVE_KEY}.meta`;
const saveHeader = savedAt => `{"version":${VERSION},"savedAt":${JSON.stringify(savedAt)},`;
function writeSaveMeta(store, text, {seed, difficulty, time, savedAt}) {
  try { store.setItem(SAVE_META_KEY, JSON.stringify({seed, difficulty, time, savedAt, length: text.length})); }
  catch { try { store.removeItem(SAVE_META_KEY); } catch { /* A stale entry is ignored by its length and header check. */ } }
}
function readSaveMeta(store, text) {
  try {
    const meta = JSON.parse(store.getItem(SAVE_META_KEY) ?? 'null');
    if (!object(meta) || meta.length !== text.length || typeof meta.savedAt !== 'string' || !text.startsWith(saveHeader(meta.savedAt))) return null;
    if (!label(meta.seed, 1000) || !['easy', 'normal', 'hard'].includes(meta.difficulty) || !number(meta.time, 0)) return null;
    return {ok: true, reason: '', seed: meta.seed, difficulty: meta.difficulty, time: meta.time, savedAt: meta.savedAt};
  } catch { return null; }
}

export function getSaveInfo(storage) {
  let store, text;
  try { store = storage ?? globalThis.localStorage; text = store.getItem(SAVE_KEY); } catch { /* loadGame reports the storage failure. */ }
  if (typeof text === 'string') { const meta = readSaveMeta(store, text); if (meta) return meta; }
  const saved = loadGame(storage);
  if (!saved.ok) return saved;
  const {seed, difficulty, time} = saved.game;
  writeSaveMeta(store, text, {seed, difficulty, time, savedAt: saved.savedAt});
  return {ok: true, reason: '', seed, difficulty, time, savedAt: saved.savedAt};
}
