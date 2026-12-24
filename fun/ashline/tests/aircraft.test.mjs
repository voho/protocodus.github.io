// Gunships: flight over blocked ground, the weapons that can and cannot reach them, splash by height, relays,
// placement under a hovering aircraft, wrecks over rock, and saves taken in the air.
import test from 'node:test';
import assert from 'node:assert/strict';
import {UNITS,createGame,updateGame,addEntity,issueOrder,airborne,canEngage,canPlace,trainUnit,entityRole,getEntity,hurt} from '../sim.js';
import {encodeGame,decodeGame} from '../save.js';
import {ABILITIES,useAbility} from '../abilities.js';
import {RELAY_RADIUS} from '../field.js';

// Open, fully lit ground without a commander or starting forces.
function scene(options={}){
  const s=createGame('aircraft','normal',{width:72,height:56,races:['organics','aiUnity'],aiTeams:[],...options});
  s.entities=[];s.fogClock=Infinity;s.terrain.fill(0);s.minerals.fill(0);s.navVersion++;
  s.visible.forEach(v=>v.fill(1));s.explored.forEach(v=>v.fill(1));s.teams.forEach(t=>{t.credits=9000;});
  return s;
}
const unit=(s,team,type,x,y,extra={})=>Object.assign(addEntity(s,team,'unit',type,x,y),extra);
const run=(s,seconds)=>{for(let i=0;i<Math.round(seconds*20);i++)updateGame(s,.05);};
// A solid ridge from top to bottom between x 30 and 34.
const ridge=s=>{for(let y=0;y<s.height;y++)for(let x=30;x<=34;x++)s.terrain[y*s.width+x]=1;s.navVersion++;};

test('a gunship flies straight over a sealed ridge that stops a tank, and may park on it',()=>{
  const s=scene();ridge(s);
  const gunship=unit(s,0,'gunship',20.5,20.5),tank=unit(s,0,'tank',20.5,24.5);
  issueOrder(s,[gunship.id,tank.id],{type:'move',x:46.5,y:20.5});run(s,12);
  assert(Math.hypot(gunship.x-46.5,gunship.y-20.5)<1.2,'The gunship arrives');assert(tank.x<30,'The tank stays on its side');
  issueOrder(s,[gunship.id],{type:'move',x:32.5,y:20.5});run(s,8);
  assert(s.blocked[Math.floor(gunship.y)*s.width+Math.floor(gunship.x)]&&Math.hypot(gunship.x-32.5,gunship.y-20.5)<.1);assert.equal(gunship.order.type,'idle');
});
test('a wing spreads over its rally point and keeps its spacing',()=>{
  const s=scene(),wing=Array.from({length:8},()=>unit(s,0,'gunship',20.5,20.5));
  issueOrder(s,wing.map(u=>u.id),{type:'move',x:45,y:30});run(s,16);
  for(const a of wing){assert(Math.hypot(a.x-45,a.y-30)<4);for(const b of wing)assert(a===b||Math.hypot(a.x-b.x,a.y-b.y)>.6,'No two aircraft share a place');}
});
test('tanks and siege guns cannot answer a gunship; launchers, strikers, sentries and towers can',()=>{
  for(const race of ['organics','aiUnity']){
    const name=role=>race==='organics'?role:`unity${role[0].toUpperCase()}${role.slice(1)}`,target={kind:'unit',type:'gunship'};
    for(const role of ['tank','artillery'])assert(!canEngage({type:name(role)},target),role);
    for(const role of ['rifle','rocket','scout','striker','gunship','turret','rocketTower'])assert(canEngage({type:name(role)},target),role);
  }
  const s=scene(),gunship=unit(s,0,'gunship',30.5,20.5),tank=unit(s,1,'unityTank',34.5,20.5);run(s,4);
  assert.equal(gunship.hp,gunship.maxHp);assert(tank.hp<tank.maxHp,'The tank is hit without a reply');
  const rocket=unit(s,1,'unityRocket',36.5,20.5);run(s,6);assert(rocket.hp<=0||gunship.hp<gunship.maxHp);assert(gunship.hp<gunship.maxHp);
});
test('an attack order on an aircraft becomes an advance for guns that cannot hit it',()=>{
  const s=scene(),tank=unit(s,0,'tank',20.5,20.5),rifle=unit(s,0,'rifle',20.5,22.5),gunship=unit(s,1,'unityGunship',44.5,20.5);
  issueOrder(s,[tank.id,rifle.id],{type:'attack',targetId:gunship.id});
  assert.equal(tank.order.type,'attackMove');assert.deepEqual([rifle.order.type,rifle.order.targetId],['attack',gunship.id]);
});
test('splash stays at its target height',()=>{
  const s=scene(),launcher=unit(s,0,'rocket',20.5,20.5),above=unit(s,1,'unityGunship',25.5,20.5,{cooldown:99}),below=unit(s,1,'unityHarvester',25.5,20.6);
  issueOrder(s,[launcher.id],{type:'attack',targetId:above.id});run(s,2);
  assert(above.hp<above.maxHp);assert.equal(below.hp,below.maxHp,'The hauler below is untouched');
  above.hp=above.maxHp;issueOrder(s,[launcher.id],{type:'attack',targetId:below.id});run(s,3);
  assert(below.hp<below.maxHp);assert.equal(above.hp,above.maxHp,'The aircraft above is untouched');
});
test('a hovering gunship neither captures a relay nor blocks construction, and never blocks traffic below',()=>{
  const s=createGame('aircraft-relay','normal',{races:['organics','aiUnity'],aiTeams:[],field:true}),relay=s.field.relays[0];
  s.entities=s.entities.filter(e=>Math.hypot(e.x-relay.x,e.y-relay.y)>RELAY_RADIUS+2);
  unit(s,0,'gunship',relay.x,relay.y);run(s,15);assert.equal(relay.owner,null);
  unit(s,0,'rifle',relay.x,relay.y);run(s,15);assert.equal(relay.owner,0);
  const core=s.entities.find(e=>e.team===0&&entityRole(e)==='core');s.teams[0].credits=5000;
  let spot;for(let y=core.y-8;y<core.y+10&&!spot;y++)for(let x=core.x-8;x<core.x+10&&!spot;x++)if(canPlace(s,0,'reactor',x,y).ok)spot={x,y};
  const hover=unit(s,0,'gunship',spot.x+1,spot.y+1);assert(canPlace(s,0,'reactor',spot.x,spot.y).ok);
  hover.type='tank';assert(!canPlace(s,0,'reactor',spot.x,spot.y).ok);
  const lane=scene(),mover=unit(lane,0,'tank',20.5,20.5);for(let x=22;x<30;x++)unit(lane,0,'gunship',x+.5,20.5);
  issueOrder(lane,[mover.id],{type:'move',x:32.5,y:20.5});run(lane,8);assert(Math.hypot(mover.x-32.5,mover.y-20.5)<.1&&Math.abs(mover.y-20.5)<.1);
});
test('a gunship lost over rock leaves nothing to salvage; one lost over open ground does',()=>{
  const s=createGame('aircraft-wreck','normal',{races:['organics','aiUnity'],aiTeams:[],field:true}),killer=unit(s,0,'rocket',5.5,5.5);
  s.terrain.fill(0);s.minerals.fill(0);for(let x=30;x<34;x++)s.terrain[20*s.width+x]=1;s.navVersion++;run(s,.05);
  hurt(s,unit(s,1,'unityGunship',31.5,20.5),1e4,killer);assert(!s.field.wrecks);
  hurt(s,unit(s,1,'unityGunship',31.5,26.5),1e4,killer);assert.equal(s.field.wrecks.length,1);
});
test('a foundry trains gunships only once a laboratory stands',()=>{
  const s=scene();for(const [type,x] of [['core',10],['reactor',15],['barracks',18],['refinery',21],['factory',26]])Object.assign(getEntity(s,addEntity(s,0,'building',type,x,10).id),{progress:1});
  assert(!trainUnit(s,0,'gunship').ok);Object.assign(addEntity(s,0,'building','lab',30,10),{progress:1});assert(trainUnit(s,0,'gunship').ok);
});
test('a strafing run hits harder, and a flight resumes exactly from a save',()=>{
  const damage=boost=>{const s=scene(),g=unit(s,0,'gunship',20.5,20.5),t=unit(s,1,'unityHarvester',24.5,20.5);if(boost)useAbility(s,0,[g.id]);run(s,1.2);return t.maxHp-t.hp;};
  assert(Math.abs(damage(true)/damage(false)-ABILITIES.gunship.damage)<1e-9);
  const s=scene();ridge(s);const wing=[0,1,2].map(i=>unit(s,0,'gunship',20.5+i,20.5));unit(s,1,'unityRocket',50.5,20.5);
  issueOrder(s,wing.map(u=>u.id),{type:'attackMove',x:50,y:21});run(s,3.5);assert(wing.some(airborne));
  s.fogClock=0;run(s,.05);const copy=decodeGame(encodeGame(s)).game;run(s,6);run(copy,6);assert.deepEqual(copy.entities,s.entities);
  assert(UNITS.gunship.role==='gunship'&&UNITS.unityGunship.role==='gunship');
});
