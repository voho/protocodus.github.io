// The match timeline: sampled by the simulation, bounded, saved, and shown only once the operation is over.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame,updateGame,addEntity,TIMELINE_LIMIT} from '../sim.js';
import {matchTimeline,dailySeed,dailyMode,recordDaily,readDaily} from '../debrief.js';
import {encodeGame,decodeGame} from '../save.js';

const quiet=()=>{const s=createGame('TIMELINE','normal',{width:72,height:56});s.aiTeams=[];return s;};
const run=(s,seconds)=>{for(let t=0;t<seconds-1e-9;t+=.25)updateGame(s,.25);};

test('samples are even from the start and stay bounded by doubling their step',()=>{
  const s=quiet();run(s,30);
  assert.equal(s.timeline.step,5);assert.equal(s.timeline.samples.length,7,'One sample every five seconds, the opening included');
  s.timeline.samples=Array.from({length:TIMELINE_LIMIT},(_,i)=>[i,0,0,0]);s.time=TIMELINE_LIMIT*5;run(s,1);
  assert.equal(s.timeline.step,10);assert(s.timeline.samples.length<=TIMELINE_LIMIT/2+1);
  assert.deepEqual(s.timeline.samples.slice(0,3).map(row=>row[0]),[0,2,4],'Halving keeps the samples that match the new step');
});

test('the debrief reads both sides only after the operation ends',()=>{
  const s=quiet();run(s,62);const before=s.timeline.samples.at(-1)[0];
  addEntity(s,0,'unit','tank',20,20);s.teams[0].stats.mined=600;run(s,20);
  assert.equal(matchTimeline(s),null,'A running operation shows nothing of the rival');
  s.status='victory';const {times,charts}=matchTimeline(s);
  assert.deepEqual(charts.map(c=>c.label),['Army strength','Income']);
  assert(charts[0].you.at(-1)>before,'A new tank raises the army line');assert(charts[1].you.at(-1)>0,'Deliveries show as income');
  assert(charts.every(c=>c.you.length===times.length&&c.rival.length===times.length));
  delete s.timeline;assert.equal(matchTimeline(s),null,'Older saves have no timeline');
});

test('saves keep the timeline and refuse a malformed one',()=>{
  const s=quiet();run(s,20);
  assert.deepEqual(decodeGame(encodeGame(s)).game.timeline,s.timeline);
  for(const samples of [[[1,2,3]],[[1,2,3,-1]],'no',Array(TIMELINE_LIMIT+1).fill([0,0,0,0])])assert.throws(()=>encodeGame({...s,timeline:{step:5,samples}}));
});

test('the sector of the day keeps its best score and counts days won in a row',()=>{
  const game=(day,change={})=>({seed:dailySeed(day),difficulty:'normal',...change}),win=(score,grade)=>({status:'victory',score,grade}),loss={status:'defeat',score:3000,grade:'D'};
  assert.equal(dailySeed(20811),'DAILY-2026-12-24');assert.deepEqual([20811,20812,20813].map(dailyMode),['spearhead','annihilation','annihilation']);
  let daily=recordDaily(readDaily(null),game(100),win(8000,'A'));assert.deepEqual(daily,{day:100,score:8000,grade:'A',streak:1,won:100});
  daily=recordDaily(daily,game(100),win(7000,'B'));assert.equal(daily.score,8000);assert.equal(daily.streak,1,'A second win on the same day is not another day');
  daily=recordDaily(daily,game(101),loss);assert.deepEqual([daily.score,daily.streak],[3000,1]);
  daily=recordDaily(daily,game(101),win(9000,'S'));assert.deepEqual([daily.grade,daily.streak],['S',2]);
  assert.equal(recordDaily(daily,game(103),win(6000,'B')).streak,1,'A missed day starts again');
  for(const other of [game(99),game(102,{difficulty:'easy'}),{seed:'DAILY-soon',difficulty:'normal'},{seed:'ASH-1',difficulty:'normal'}])assert.equal(recordDaily(daily,other,win(9900,'S')),daily);
  assert.deepEqual(readDaily(JSON.parse(JSON.stringify(daily))),daily);assert.deepEqual(readDaily({day:-1,grade:'Z',streak:'x'}),readDaily(null));
});
