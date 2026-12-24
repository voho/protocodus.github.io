// The debrief replay: samples the whole match, never leaks it early, thins long matches without losing losses.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame,updateGame,addEntity} from '../sim.js';
import {createReplay} from '../replay.js';

function scene(){const s=createGame('REPLAY','normal',{width:72,height:56,races:['organics','aiUnity']});s.aiTeams=[];return s;}

test('a finished match is handed out whole, a running one never',()=>{
  const s=scene(),replay=createReplay(),lone=addEntity(s,1,'unit','unityRifle',60,10),before=JSON.stringify(s);
  replay.tick(s);assert.equal(JSON.stringify(s),before,'Recording changes nothing');
  for(let i=0;i<600;i++){if(i===200)lone.hp=0;updateGame(s,.05);replay.tick(s);}
  assert.equal(replay.of(s),null,'Hidden positions stay hidden while the match runs');
  s.status='victory';replay.tick(s);const {frames}=replay.of(s);
  assert.equal(frames.length,16);assert.equal(frames.at(-1).time,s.time);
  const losses=frames.flatMap(frame=>[...frame.losses]);assert.deepEqual(losses,[60,10,0,1],'The one loss is marked once, where it stood');
  assert.equal(replay.of(scene()),null,'Another match has no film');
});

test('a very long match thins to a bounded film that keeps every loss',()=>{
  const s=scene(),replay=createReplay();s.entities=s.entities.filter(e=>e.kind==='building');
  for(let i=0;i<1500;i++){s.time=i*2;const u=addEntity(s,0,'unit','rifle',20+i%30,20);replay.tick(s);u.hp=0;}
  s.time+=100;s.status='defeat';replay.tick(s);const {frames}=replay.of(s);
  assert(frames.length>=300&&frames.length<=601);assert(frames.every((f,i)=>!i||f.time>frames[i-1].time));
  const seen=frames.reduce((n,f)=>n+f.losses.length/4,0);assert(seen>300,`${seen} losses`);
});
