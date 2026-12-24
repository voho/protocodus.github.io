// Shield projectors: a powered field softens every hit on its own side, once, and saves keep it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {BUILDINGS,createGame,updateGame,addEntity,hurt,shieldDamageTaken,raceBuilding,placementCheck} from '../sim.js';
import {encodeGame,decodeGame} from '../save.js';

function scene(races=['organics','aiUnity']){
  const s=createGame('AEGIS','normal',{width:72,height:56,races});s.aiTeams=[];
  s.terrain.fill(0);s.minerals.fill(0);s.navVersion++;s.entities=s.entities.filter(e=>e.kind==='building');return s;
}
const run=(s,seconds)=>{for(let t=0;t<seconds-1e-9;t+=.05)updateGame(s,.05);};
const at=(s,role,x,y=40)=>addEntity(s,0,'building',raceBuilding(s,0,role),x,y,true);

for(const race of ['organics','aiUnity'])test(`${race}: a powered projector takes 30% off hits within its radius`,()=>{
  const s=scene([race,'organics']),mast=at(s,'aegis',30),{radius,taken}=BUILDINGS[mast.type].shield;at(s,'reactor',40);at(s,'reactor',44);
  const inside=addEntity(s,0,'unit','tank',31+radius-.1,41),outside=addEntity(s,0,'unit','tank',31+radius+.1,41),foe=addEntity(s,1,'unit','tank',31,43);
  run(s,.05);
  for(const [u,rate] of [[inside,taken],[outside,1],[foe,1],[mast,taken]]){const before=u.hp;hurt(s,u,40,{team:1-u.team,type:'tank',id:0});assert(Math.abs(before-u.hp-40*rate)<1e-6,`${u.type} takes ${rate}`);}
  at(s,'aegis',34);assert.equal(shieldDamageTaken(s,inside),taken,'Two fields do not stack');
  s.entities.filter(e=>e.type===raceBuilding(s,0,'reactor')).forEach(e=>e.hp=0);run(s,.1);
  assert.equal(s.teams[0].powerStatus,'brownout');assert.equal(shieldDamageTaken(s,inside),1,'A brownout drops the field');
});

test('a projector shields nothing until it is finished, and needs a laboratory',()=>{
  const s=scene();at(s,'reactor',40);at(s,'reactor',44);s.teams[0].credits=5000;
  const site=addEntity(s,0,'building','aegis',30,40,false);assert(site.progress<1);assert.equal(shieldDamageTaken(s,site),1);
  assert.equal(placementCheck(s,0,'aegis')(36,40).ok,false);at(s,'lab',36,44);run(s,.05);assert.equal(placementCheck(s,0,'aegis')(36,40).ok,true);
});

test('saves keep the projector and its field',()=>{
  const s=scene(),mast=at(s,'aegis',30);at(s,'reactor',40);at(s,'reactor',44);run(s,.05);
  const clone=decodeGame(encodeGame(s,{x:20,y:20,zoom:8})).game,copy=clone.entities.find(e=>e.id===mast.id);
  assert.equal(copy.type,'aegis');assert.equal(shieldDamageTaken(clone,copy),BUILDINGS.aegis.shield.taken);
});
