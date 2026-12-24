// Ashline field command: neutral relays held by the forces beside them, and the support calls their
// traffic pays for. A game carries this state only when created with the `field` option, so saves and
// scripted operations without it behave exactly as before.
// Relay sites are public; ownership is not. `known` is what each side has seen for itself.
// The import cycle with sim.js is safe: neither module reads the other's bindings while it evaluates.
import {UNITS,BUILDINGS,unitStats,airborne,alive,cell,center,distance,entityRole,event,hurt,addEntity,own,raceUnit,tally,teamRace,unitCapacity,walkable} from './sim.js';
import {hash,mapLayout} from './terrain.js';

export const RELAY_RADIUS=4.5,RELAY_SIGHT=8,RELAY_INCOME=1.5,AUTHORITY_CAP=100;
const INTERVAL=.25,CAPTURE_SECONDS=9,PASSIVE=.12,RELAY_AUTHORITY=.13,KILL_SHARE=.012,PAD=1.6;
// Wrecks of vehicles and structures hold part of their price for any engineer that reaches them in time.
export const SALVAGE_REACH=4,SALVAGE_LIFE=100;
// Lost cargo from the Compact convoys: whoever walks a ground unit up to a canister first keeps what is inside.
export const CARGO={credits:{amount:400},authority:{amount:30},crew:{}};
const CARGO_REACH=1.3;
// Fresh canisters come down on this clock while the ground is not already littered with them; both sides are told.
export const CARGO_DROP={every:240,fall:12,most:8};
const SALVAGE_SHARE=.25,SALVAGE_RATE=22,SALVAGE_MAX=250,WRECK_LIMIT=80;

export const SUPPORT={
  sweep:{names:{organics:'Sensor sweep',aiUnity:'Deep scan'},cost:20,cooldown:25,radius:10,duration:15,
    description:'Lights a 10-tile radius anywhere in the sector for 15 seconds. Only your forces see it.'},
  repair:{names:{organics:'Field workshop',aiUnity:'Nano-swarm'},cost:30,cooldown:45,radius:5,duration:8,heal:.05,sight:true,
    description:'Restores 5% of maximum HP a second for 8 seconds to your units and structures within 5 tiles. Needs current vision.'},
  drop:{names:{organics:'Reserve drop',aiUnity:'Fabricator pod'},cost:50,cooldown:75,radius:2.5,delay:4,sight:true,
    units:{organics:[['tank',1],['rifle',4],['rocket',1]],aiUnity:[['striker',2],['rifle',3],['rocket',1]]},
    description:'Lands six fresh units on open ground in current vision after 4 seconds.'},
  strike:{names:{organics:'Orbital lance',aiUnity:'Arc verdict'},cost:80,cooldown:120,radius:3.5,delay:4,damage:520,
    description:'Hits explored ground after 4 seconds: 520 damage at the centre, half at 3.5 tiles. Anyone watching the ground sees it coming.'},
};
export const SUPPORT_IDS=Object.keys(SUPPORT);
export const supportName=(s,team,id)=>SUPPORT[id].names[teamRace(s,team)];

const armed=e=>e.kind==='unit'&&UNITS[e.type].damage>0;
const mirror=(s,p)=>({x:s.width-p.x,y:s.height-p.y});

// Open ground closest to a named site that the home base can walk to, clear of shards and rock.
function padNear(s,site,home){
  let best=null,score=Infinity;
  for(let y=Math.max(3,Math.floor(site.y)-7);y<=Math.min(s.height-4,site.y+7);y++)for(let x=Math.max(3,Math.floor(site.x)-7);x<=Math.min(s.width-4,site.x+7);x++){
    const d=Math.hypot(x+.5-site.x,y+.5-site.y);if(d>=score||s.regions[y*s.width+x]!==home)continue;
    let clear=true;
    for(let dy=-1;clear&&dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const i=(y+dy)*s.width+x+dx;if(s.blocked[i]||s.minerals[i]>0){clear=false;break;}}
    if(clear){score=d;best={x:x+.5,y:y+.5};}
  }
  return best;
}
// One relay near the centre and mirrored pairs on contested ground, more of them in larger sectors.
export function createField(s,{centre=true,relays=true}={}){
  s.field={relays:[],calls:[],nextCheck:INTERVAL,teams:[0,1].map(()=>({authority:25,ready:{}}))};
  if(!relays)return;
  const {start,end}=mapLayout(s),scout=s.entities.find(e=>e.kind==='unit'),home=scout?s.regions[cell(s,scout.x,scout.y)]:1;
  const place=(id,name,p)=>s.field.relays.push({id,name,x:p.x,y:p.y,owner:null,side:null,progress:0,known:[null,null]});
  const middle={x:s.width/2,y:s.height/2};
  if(centre){const p=padNear(s,middle,home);if(p)place('relay-centre','Central relay',p);}
  const pairs=s.width>=200?3:s.width>=100?2:1,used=[middle],reach=Math.min(s.width,s.height);
  const spread=p=>Math.min(...used.map(q=>distance(p,q))),rim=p=>Math.min(p.x,p.y,s.width-p.x,s.height-p.y);
  const candidates=(s.sites||[]).filter(site=>['contested','third','outpost'].includes(site.kind)).map(site=>({site,p:padNear(s,site,home)}))
    .filter(({p})=>p&&distance(p,start)>20&&distance(p,end)>20&&rim(p)>reach*.08);
  for(let i=0;i<pairs;i++){
    // Well apart, so the network spans the sector, yet as even a march from both bases as the ground offers.
    const score=({p})=>Math.min(spread(p),reach*.4)-.12*Math.abs(distance(p,start)-distance(p,end));
    const next=candidates.filter(({p})=>spread(p)>14).sort((a,b)=>score(b)-score(a)||(a.site.id<b.site.id?-1:1))[0];
    if(!next)break;
    const p=next.p,q=mirror(s,p),far=mirror(s,next.site),twin=s.sites.find(site=>site!==next.site&&distance(site,far)<3);
    place(`relay-${i+1}a`,`${next.site.name} relay`,p);place(`relay-${i+1}b`,`${twin?.name??`Far ${next.site.name}`} relay`,q);used.push(p,q);
  }
  scatterCargo(s,home);
}

// Mirrored pairs on open ground away from both bases and the relays, each pair holding the same cargo. A stream of
// its own keeps the placement apart from the game's shared random stream.
function cargoStream(s,name){
  let seed=hash(`${s.seed}:${name}`);
  return()=>{seed=Math.imul(seed^seed>>>15,2246822519)+0x9e3779b9>>>0;return((seed^seed>>>13)>>>0)/4294967296;};
}
function cargoPair(s,next,home,cargo){
  const {start,end}=mapLayout(s),open=p=>{for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const i=cell(s,p.x+dx,p.y+dy);if(s.blocked[i]||s.minerals[i]>0||s.regions[i]!==home)return false;}return true;};
  const p={x:3.5+Math.floor(next()*(s.width-6)),y:3.5+Math.floor(next()*(s.height-6))},q=mirror(s,p);
  return[start,end].some(base=>distance(p,base)<20)||s.field.relays.some(r=>distance(p,r)<9)||[...cargo,q].some(c=>distance(p,c)<13)||!open(p)||!open(q)?null:[p,q];
}
function scatterCargo(s,home){
  const next=cargoStream(s,'cargo'),pairs=s.width>=200?5:s.width>=140?4:s.width>=100?3:2,kinds=Object.keys(CARGO),offset=Math.floor(next()*kinds.length),cargo=[];
  for(let tries=0;tries<600&&cargo.length<pairs*2;tries++){
    const pair=cargoPair(s,next,home,cargo);if(!pair)continue;
    const kind=kinds[(offset+cargo.length/2)%kinds.length];
    for(const c of pair)cargo.push({x:c.x,y:c.y,kind,known:[false,false]});
  }
  if(cargo.length)s.field.cargo=cargo;
}
// A mirrored pair on ground no structure stands near. Each side hears of the one closer to its base.
function dropCargo(s,f){
  const next=cargoStream(s,`cargo:${f.drops}`),kinds=Object.keys(CARGO),kind=kinds[Math.floor(next()*kinds.length)],home=s.regions[cell(s,f.relays[0].x,f.relays[0].y)];
  const buildings=s.entities.filter(e=>e.kind==='building'&&alive(e)).map(center);
  for(let tries=0;tries<200;tries++){
    const pair=cargoPair(s,next,home,f.cargo??[]);if(!pair||pair.some(p=>buildings.some(b=>distance(p,b)<12)))continue;
    for(const p of pair)(f.cargo??=[]).push({x:p.x,y:p.y,kind,known:[true,true],lands:s.time+CARGO_DROP.fall});
    const {start,end}=mapLayout(s);
    [start,end].forEach((base,team)=>{const p=distance(pair[0],base)<=distance(pair[1],base)?pair[0]:pair[1];event(s,'Convoy cargo coming down. The rival sees it too.',team,{kind:'cargoDrop',x:p.x,y:p.y});});
    return;
  }
}
// A canister is worth sending for only once somebody saw it; one opened out of sight stays in memory.
function updateCargo(s,f){
  for(const c of f.cargo){
    if(c.lands>s.time)continue;
    if(!c.opened)for(const e of s.entities)if(e.kind==='unit'&&alive(e)&&!airborne(e)&&Math.abs(e.x-c.x)<CARGO_REACH&&distance(e,c)<CARGO_REACH){openCargo(s,f,c,e.team);break;}
    for(let team=0;team<2;team++)if(s.visible[team][cell(s,c.x,c.y)])c.known[team]=!c.opened;
  }
  f.cargo=f.cargo.filter(c=>!c.opened||c.known[0]||c.known[1]);if(!f.cargo.length)delete f.cargo;
}
function openCargo(s,f,c,team){
  c.opened=true;let text;
  if(c.kind==='crew'&&own(s,team).filter(e=>e.kind==='unit').length<unitCapacity(s,team)){
    const type=raceUnit(s,team,'tank'),crew=addEntity(s,team,'unit',type,c.x,c.y);
    crew.kills=5;crew.hp=crew.maxHp=unitStats(crew).hp;text=`a veteran ${UNITS[type].name} joins you`;
  }else if(c.kind==='authority'){f.teams[team].authority=Math.min(AUTHORITY_CAP,f.teams[team].authority+CARGO.authority.amount);text=`+${CARGO.authority.amount} command authority`;}
  else{s.teams[team].credits+=CARGO.credits.amount;text=`+${CARGO.credits.amount} credits`;}
  event(s,`Lost cargo opened: ${text}`,team,{kind:'cargo',x:c.x,y:c.y});
}

// Nothing may be built on a relay's pad, so no side can wall one in at its foot.
export function relayGround(s,x,y){return s.field?.relays.some(r=>Math.hypot(x+.5-r.x,y+.5-r.y)<PAD)??false;}
export const relaySight=(s,team)=>s.field?s.field.relays.filter(r=>r.owner===team):[];
export function relaysHeld(s,team){return s.field?.relays.filter(r=>r.owner===team).length??0;}
export function authorityRate(s,team){return PASSIVE+RELAY_AUTHORITY*relaysHeld(s,team);}
export function creditKill(s,team,target){
  if(!s.field)return;
  const d=target.kind==='unit'?UNITS[target.type]:BUILDINGS[target.type],side=s.field.teams[team];
  side.authority=Math.min(AUTHORITY_CAP,side.authority+d.cost*KILL_SHARE);
}

export function leaveWreck(s,target){
  const building=target.kind==='building',d=building?BUILDINGS[target.type]:UNITS[target.type];
  if(!s.field||!building&&d.armor==='infantry'||entityRole(target)==='wall')return;
  // An aircraft shot down over rock leaves nothing an engineer could reach.
  if(airborne(target)&&s.blocked[cell(s,target.x,target.y)])return;
  const value=Math.round(Math.min(SALVAGE_MAX,d.cost*SALVAGE_SHARE*(building?target.progress:1)));if(value<10)return;
  const {x,y}=center(target),wrecks=s.field.wrecks??=[];
  wrecks.push({x,y,value,left:value,until:s.time+SALVAGE_LIFE});if(wrecks.length>WRECK_LIMIT)wrecks.shift();
}
// The wreck an engineer strips: the closest in reach, once nothing beside it needs repair.
export function salvageTarget(s,u){
  if(!s.field?.wrecks||entityRole(u)!=='engineer'||u.repairActive||!alive(u))return null;
  let best=null,reach=SALVAGE_REACH;
  for(const w of s.field.wrecks){const d=distance(u,w);if(d<reach){reach=d;best=w;}}
  return best;
}
function updateSalvage(s,f){
  for(const u of s.entities){
    const w=salvageTarget(s,u);if(!w||w.left<=0)continue;
    const amount=Math.min(w.left,SALVAGE_RATE*INTERVAL);w.left-=amount;s.teams[u.team].credits+=amount;tally(s,u.team,'salvaged',amount);
    if(w.left<=0)event(s,`Wreck salvaged: +${w.value} credits`,u.team,{kind:'salvage',amount:w.value,x:w.x,y:w.y});
  }
  f.wrecks=f.wrecks.filter(w=>w.left>0&&w.until>s.time);if(!f.wrecks.length)delete f.wrecks;
}

// Called after every step. Capture is settled on a quarter-second clock; calls land on time.
export function updateField(s,dt){
  const f=s.field;if(!f)return;
  for(let team=0;team<2;team++){
    const held=relaysHeld(s,team);
    f.teams[team].authority=Math.min(AUTHORITY_CAP,f.teams[team].authority+authorityRate(s,team)*dt);
    s.teams[team].credits+=held*RELAY_INCOME*dt;
  }
  if(f.calls.length)updateCalls(s,f,dt);
  if(s.time+1e-9<f.nextCheck)return;
  f.nextCheck=s.time+INTERVAL;
  if(f.wrecks)updateSalvage(s,f);
  if(f.cargo)updateCargo(s,f);
  if(!f.relays.length)return;
  const drops=Math.floor(s.time/CARGO_DROP.every);
  if(drops!==(f.drops??0)){f.drops=drops;if((f.cargo?.length??0)<CARGO_DROP.most)dropCargo(s,f);}
  const present=f.relays.map(()=>[0,0]);
  for(const e of s.entities)if(armed(e)&&alive(e)&&!airborne(e))for(let i=0;i<f.relays.length;i++){const r=f.relays[i];if(Math.abs(e.x-r.x)<=RELAY_RADIUS&&Math.abs(e.y-r.y)<=RELAY_RADIUS&&distance(e,r)<=RELAY_RADIUS)present[i][e.team]++;}
  f.relays.forEach((r,i)=>{
    const [home,rival]=present[i];
    if(!(home&&rival)){
      const team=home?0:rival?1:null,speed=INTERVAL/CAPTURE_SECONDS*(team===null?.5:Math.min(2,.8+.2*(home+rival)));
      // An empty relay settles back to whoever holds it; a rival claim must drain the old one first.
      const favoured=team??r.owner;
      if(r.side===favoured&&favoured!==null)r.progress=Math.min(1,r.progress+speed);
      else{
        r.progress=Math.max(0,r.progress-speed);
        if(r.progress===0){if(r.owner!==null)release(s,r);r.side=favoured;}
      }
      if(r.progress===1&&r.owner!==r.side)claim(s,r);
    }
    const at=cell(s,r.x,r.y);
    for(let team=0;team<2;team++)if(s.visible[team][at])r.known[team]=r.owner;
  });
}
function release(s,r){
  const team=r.owner;r.owner=null;
  // The holder always knows: the relay's own signal stops.
  r.known[team]=null;event(s,`${r.name} lost`,team,{kind:'relayLost',x:r.x,y:r.y});
}
function claim(s,r){
  r.owner=r.known[r.side]=r.side;tally(s,r.side,'relays');event(s,`${r.name} secured`,r.side,{kind:'relay',x:r.x,y:r.y});
}

function updateCalls(s,f,dt){
  const due=f.calls;f.calls=[];
  for(const call of due){
    const def=SUPPORT[call.id];
    if(call.id==='repair'){
      for(const e of s.entities)if(e.team===call.team&&alive(e)&&e.progress>=1&&e.hp<e.maxHp&&distance(center(e),call)<=def.radius+(e.kind==='building'?e.size/2:0))e.hp=Math.min(e.maxHp,e.hp+e.maxHp*def.heal*dt);
      if(s.time<call.at)f.calls.push(call);
    }else if(s.time+1e-9<call.at)f.calls.push(call);
    else if(call.id==='drop')land(s,call,def);
    else impact(s,call,def);
  }
}
function land(s,call,def){
  let landed=0,step=0;
  for(const [role,count] of def.units[teamRace(s,call.team)])for(let i=0;i<count;i++){
    if(own(s,call.team).filter(e=>e.kind==='unit').length>=unitCapacity(s,call.team))break;
    const type=raceUnit(s,call.team,role);
    for(;step<60;step++){
      // A sunflower spread fills the zone from the middle outward without stacking anyone.
      const reach=.75*Math.sqrt(step),angle=step*2.39996,x=call.x+Math.cos(angle)*reach,y=call.y+Math.sin(angle)*reach;
      if(!walkable(s,x,y,UNITS[type].size*.45)||s.entities.some(e=>e.kind==='unit'&&alive(e)&&Math.hypot(e.x-x,e.y-y)<(e.size+UNITS[type].size)*.5))continue;
      addEntity(s,call.team,'unit',type,x,y);tally(s,call.team,'trained');landed++;step++;break;
    }
  }
  s.effects.push({type:'explosion',weapon:'drop',x:call.x,y:call.y,life:.6,maxLife:.6,team:call.team,size:1.6});
  event(s,landed?`${supportName(s,call.team,'drop')}: ${landed} units on the ground`:`${supportName(s,call.team,'drop')} turned back: no room to land`,call.team,{kind:'support',support:'drop',status:'landed',x:call.x,y:call.y});
}
function impact(s,call,def){
  s.effects.push({type:'explosion',weapon:'strike',x:call.x,y:call.y,life:.9,maxLife:.9,team:call.team,size:4});
  // The lance has no crew: nobody earns rank and there is no attacker to hunt.
  const source={id:null,type:'artillery',team:call.team};
  for(const e of [...s.entities]){
    if(e.team===call.team||!alive(e))continue;
    const d=Math.max(0,distance(center(e),call)-(e.kind==='building'?e.size*.45:0));
    if(d<=def.radius)hurt(s,e,def.damage*(1-.5*d/def.radius),source);
  }
}

export function supportStatus(s,team,id){
  const def=SUPPORT[id],side=s.field?.teams[team];if(!def||!side)return null;
  const remaining=Math.max(0,(side.ready[id]??0)-s.time);
  const reason=s.status!=='playing'?'Operation has ended':remaining>0?`Recharging, ${Math.ceil(remaining)}s`:side.authority<def.cost?`Needs ${def.cost} command authority`:'';
  return{id,name:supportName(s,team,id),cost:def.cost,remaining,ready:!reason,reason};
}
export function supportTarget(s,team,id,point){
  const def=SUPPORT[id];
  if(!point||!Number.isFinite(point.x)||!Number.isFinite(point.y)||point.x<0||point.y<0||point.x>=s.width||point.y>=s.height)return'Target outside the sector';
  const at=cell(s,point.x,point.y);
  if(def.sight&&!s.visible[team][at])return'Needs current vision';
  if(id==='strike'&&!s.explored[team][at])return'Target unexplored ground';
  if(id==='drop'){
    if(!walkable(s,point.x,point.y))return'Needs open ground';
    if(own(s,team).filter(e=>e.kind==='unit').length>=unitCapacity(s,team))return'Unit limit reached';
  }
  return'';
}
export function callSupport(s,team,id,point){
  const status=[0,1].includes(team)?supportStatus(s,team,id):null;
  if(!status)return{ok:false,reason:'Support is not available in this operation'};
  const reason=status.reason||supportTarget(s,team,id,point);if(reason)return{ok:false,reason};
  const def=SUPPORT[id],side=s.field.teams[team],{x,y}=point;
  side.authority-=def.cost;side.ready[id]=s.time+def.cooldown;
  if(id==='sweep')(s.reveals??=[]).push({team,x,y,r:def.radius,until:s.time+def.duration,source:'sweep'});
  else s.field.calls.push({id,team,x,y,from:s.time,at:s.time+(def.delay??def.duration)});
  event(s,`${status.name} ${id==='drop'||id==='strike'?'inbound':'active'}`,team,{kind:'support',support:id,status:'called',x,y});
  const rival=team===0?1:0;
  if(id==='strike'&&s.visible[rival][cell(s,x,y)])event(s,`Incoming ${status.name.toLowerCase()}! Clear the area`,rival,{kind:'incoming',x,y});
  return{ok:true,reason:''};
}
// Calls a side may know about: its own, and anything marked on ground it is watching.
export function visibleCalls(s,team){return s.field?s.field.calls.filter(c=>c.team===team||s.visible[team][cell(s,c.x,c.y)]):[];}
