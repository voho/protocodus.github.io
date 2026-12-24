// Research masteries: one per side, each with the effect its card promises, and saves cannot hold two.
import test from 'node:test';
import assert from 'node:assert/strict';
import {RESEARCH,createGame,updateGame,addEntity,hurt,shieldDamageTaken,researchStatus,startResearch,cancelResearch} from '../sim.js';
import {encodeGame,decodeGame} from '../save.js';

const BASIC=Object.keys(RESEARCH).filter(id=>!RESEARCH[id].mastery);
function scene(...masteries){
  const s=createGame('MASTERY','normal',{width:72,height:56,races:['organics','aiUnity']});s.aiTeams=[];
  s.terrain.fill(0);s.minerals.fill(0);s.navVersion++;s.entities=s.entities.filter(e=>e.kind==='building');s.teams[0].credits=5000;
  s.teams[0].research=Object.fromEntries([...BASIC,...masteries].map(id=>[id,true]));
  for(const x of [30,34,38])addEntity(s,0,'building','reactor',x,48,true);
  updateGame(s,.05);return s;
}
const run=(s,seconds)=>{for(let t=0;t<seconds-1e-9;t+=.05)updateGame(s,.05);};
const unit=(s,team,type,x,y)=>addEntity(s,team,'unit',type,x,y);

test('a side commits to one mastery, and cancelling it frees the choice',()=>{
  const s=scene(),lab=addEntity(s,0,'building','lab',30,40,true);addEntity(s,0,'building','lab',34,40,true);updateGame(s,.05);
  assert(startResearch(s,0,'reactivePlating',lab.id).ok);
  assert.equal(researchStatus(s,0,'fieldMedicine').reason,'Committed to Reactive plating','A second laboratory does not get round it');
  assert(cancelResearch(s,lab.id,0).ok);assert(researchStatus(s,0,'fieldMedicine').ok);
  assert(startResearch(s,0,'reactivePlating',lab.id).ok);run(s,60);
  assert(s.teams[0].research.reactivePlating);assert.match(researchStatus(s,0,'overchargedGrid').reason,/Committed/);
  s.teams[0].research.overchargedGrid=true;assert.throws(()=>decodeGame(encodeGame(s,{x:20,y:20,zoom:8})),'A save with two masteries is rejected');
});

test('reactive plating softens hits on vehicles and aircraft only',()=>{
  const s=scene('reactivePlating'),foe=unit(s,1,'unityTank',60,10);
  for(const [type,rate] of [['tank',.88],['gunship',.88],['rifle',1]]){const u=unit(s,0,type,20,10),before=u.hp;hurt(s,u,10,foe);assert(Math.abs(before-u.hp-10*rate)<1e-9,type);}
});

test('field medicine heals infantry once the fighting stops',()=>{
  const s=scene('fieldMedicine'),rifle=unit(s,0,'rifle',20,10),tank=unit(s,0,'tank',24,10),foe=unit(s,1,'unityTank',66,50);
  hurt(s,rifle,60,foe);hurt(s,tank,60,foe);const low=rifle.hp;
  run(s,4.5);assert.equal(rifle.hp,low,'Not while the hit is fresh');run(s,2.5);
  assert(rifle.hp>low+rifle.maxHp*.08);run(s,20);assert.equal(rifle.hp,rifle.maxHp);assert.equal(tank.hp,tank.maxHp-60,'Vehicles need an engineer');
});

test('an overcharged grid quickens defenses and deepens shields',()=>{
  const shots=mastery=>{const s=scene(...mastery);addEntity(s,0,'building','turret',30,20,true);const foe=unit(s,1,'unityEngineer',34,20);foe.hp=foe.maxHp=1e6;let n=0,last;const gun=s.entities.find(e=>e.type==='turret');
    for(let i=0;i<600;i++){foe.x=34;foe.y=20;updateGame(s,.05);if(gun.lastShot!==last){n++;last=gun.lastShot;}}return n;};
  const plain=shots([]),fast=shots(['overchargedGrid']);assert(fast/plain>1.18&&fast/plain<1.32,`${plain} → ${fast}`);
  const s=scene('overchargedGrid'),mast=addEntity(s,0,'building','aegis',30,30,true);updateGame(s,.05);assert(Math.abs(shieldDamageTaken(s,mast)-.6)<1e-9);
});
