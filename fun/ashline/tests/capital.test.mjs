// Capital ships: one per side, a splash salvo with a broadside, half damage behind their shutters, and saves.
import test from 'node:test';
import assert from 'node:assert/strict';
import {UNITS,createGame,updateGame,addEntity,trainUnit,cancelTraining,issueOrder,raceBuilding,serving} from '../sim.js';
import {useAbility} from '../abilities.js';
import {encodeGame,decodeGame} from '../save.js';

function scene(races=['organics','aiUnity']){
  const s=createGame('CAPITAL','normal',{width:72,height:56,races});s.aiTeams=[];
  s.terrain.fill(0);s.minerals.fill(0);s.navVersion++;s.visible[0].fill(1);s.explored[0].fill(1);
  s.entities=s.entities.filter(e=>e.kind==='building');return s;
}
const run=(s,seconds)=>{for(let t=0;t<seconds-1e-9;t+=.05)updateGame(s,.05);};
const add=(s,team,type,x,y)=>addEntity(s,team,'unit',type,x,y);

for(const [race,type] of [['organics','capital'],['aiUnity','unityCapital']])test(`a ${UNITS[type].name} needs its technology and serves alone`,()=>{
  const s=scene([race,'organics']),at=(role,x)=>addEntity(s,0,'building',raceBuilding(s,0,role),x,40);s.teams[0].credits=20000;
  at('reactor',30);const yard=at('factory',34),second=at('factory',44);
  assert.match(trainUnit(s,0,type).reason,/Technology/);at('lab',40);
  assert.match(trainUnit(s,0,type).reason,/Requires Advanced ballistics/);s.teams[0].research={advancedBallistics:true};
  assert(trainUnit(s,0,type,yard.id).ok);assert.equal(serving(s,0,type),1);
  assert.match(trainUnit(s,0,type,second.id).reason,/Only one/,'A second foundry does not get round the limit');
  cancelTraining(s,0,yard.id,0);const ship=add(s,0,type,36,30);
  assert.match(trainUnit(s,0,type).reason,/Only one/,'One in the field counts too');
  ship.hp=0;run(s,.1);assert(trainUnit(s,0,type).ok,'A lost ship can be replaced');
});

test('its salvo splashes and its broadside finds four more targets, never the same ones twice',()=>{
  const s=scene(),ship=add(s,0,'capital',30,20),lead=add(s,1,'unityTank',35,20),near=add(s,1,'unityTank',36.2,20);
  const flank=Array.from({length:6},(_,i)=>add(s,1,'unityArtillery',28+i*1.2,25));
  for(const e of [lead,near,...flank]){e.cooldown=99;e.maxHp=e.hp=5000;}
  issueOrder(s,[ship.id],{type:'attack',targetId:lead.id});run(s,.3);
  assert.equal([near,...flank].filter(e=>e.hp<5000).length,4,'Four deck guns, four further targets');
  const before=near.hp;run(s,.7);
  assert(lead.hp<=5000-UNITS.capital.damage+1&&near.hp<before-50,'The heavy rocket bursts across the target and its neighbour');
});

test('tanks cannot reach it, rocket teams can, and shutters halve what lands',()=>{
  const s=scene(['organics','organics']),ship=add(s,0,'capital',30,20);ship.cooldown=1e6;
  const tank=add(s,1,'tank',34,20);run(s,3);assert.equal(ship.hp,ship.maxHp,'A tank has no answer');tank.hp=0;
  add(s,1,'rocket',34,20).cooldown=0;const hit=()=>{const before=ship.hp;for(let i=0;i<100&&ship.hp===before;i++)run(s,.05);return before-ship.hp;};
  const open=hit();assert(open>0);assert(useAbility(s,0,[ship.id]).ok);
  assert(Math.abs(hit()-open/2)<1e-6,'Half damage behind the shutters');
});

test('a save taken mid-salvo continues identically',()=>{
  const s=scene(),ship=add(s,0,'capital',30,20);add(s,1,'unityTank',36,20);ship.cooldown=0;s.fogClock=0;
  for(let i=0;i<40&&!s.effects.some(e=>e.weapon==='capital');i++)run(s,.05);
  assert(s.effects.some(e=>e.type==='rocket'&&e.weapon==='capital'));
  const copy=decodeGame(encodeGame(s)).game;run(s,5);run(copy,5);assert.deepEqual(copy.entities,s.entities);
});
