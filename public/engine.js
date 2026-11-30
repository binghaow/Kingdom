/* Pure simulation shared by the browser and regression checks. */
((root)=>{
'use strict';
const MAP={width:3600,height:2400,cell:48,bridges:[520,1250,2020]};
const D={
 town:{name:'城镇中心',icon:'♜',building:true,hp:2200,r:58,wood:275,stone:100,time:50,age:2,range:200,damage:16,cooldown:1.4,description:'训练村民，推进时代；驻守民兵用火枪齐射附近敌军',trains:['villager']},
 house:{name:'房屋',icon:'⌂',building:true,hp:480,r:34,wood:70,time:12,age:1,description:'增加 10 人口'},
 barracks:{name:'步兵营',icon:'⚑',building:true,hp:950,r:43,wood:150,time:18,age:1,description:'训练步兵与掷弹兵',trains:['infantry','grenadier']},
 range:{name:'射击场',icon:'➶',building:true,hp:800,r:40,wood:140,time:18,age:1,description:'训练弓箭手与火枪兵',trains:['archer','musketeer']},
 farm:{name:'农田',icon:'♣',building:true,hp:420,r:43,wood:90,time:12,age:1,description:'派村民耕作，持续提供食物'},
 stable:{name:'马厩',icon:'♞',building:true,hp:1000,r:43,wood:180,time:22,age:2,description:'训练快速骑兵',trains:['cavalry']},
 tower:{name:'箭塔',icon:'♖',building:true,hp:900,r:25,wood:120,gold:60,time:18,age:1,range:220,damage:23,cooldown:1.2,description:'自动射击附近敌军；对弓箭手伤害有30%抗性'},
 blacksmith:{name:'铁匠铺',icon:'⚒',building:true,hp:800,r:36,wood:150,gold:60,time:20,age:2,description:'研究武器与护甲科技'},
 market:{name:'市场',icon:'◆',building:true,hp:800,r:40,wood:180,time:22,age:1,description:'每秒产生 1 黄金，研究采集效率'},
 church:{name:'教堂',icon:'✦',building:true,hp:1000,r:37,wood:170,gold:80,time:24,age:2,description:'训练医师治疗友军',trains:['healer']},
 workshop:{name:'炮兵工坊',icon:'✹',building:true,hp:1100,r:46,wood:240,gold:140,time:32,age:3,description:'训练攻城火炮',trains:['cannon']},
 fort:{name:'要塞',icon:'♜',building:true,hp:2600,r:62,wood:320,gold:260,time:40,age:3,range:310,damage:52,splash:45,cooldown:2.4,description:'重型区域防御，压制成群敌军'},
 villager:{name:'村民',icon:'♟',hp:85,r:11,speed:72,food:50,time:7,age:1,damage:5,range:25,cooldown:1,description:'采集、耕作与施工'},
 infantry:{name:'长枪步兵',icon:'⚔',hp:175,r:11,speed:68,food:60,gold:15,time:9,age:1,damage:20,range:29,cooldown:.95,description:'近战，克制骑兵'},
 archer:{name:'弓箭手',icon:'➶',hp:95,r:10,speed:73,wood:45,gold:25,time:10,age:1,damage:14,range:185,cooldown:1.15,description:'远程，克制步兵'},
 cavalry:{name:'骑兵',icon:'♞',hp:270,r:15,speed:123,food:100,gold:60,time:15,age:2,damage:30,range:34,cooldown:1.05,description:'高速冲锋，克制远程与火炮'},
 musketeer:{name:'火枪兵',icon:'⌁',hp:145,r:11,speed:64,food:75,gold:55,time:14,age:2,damage:30,range:215,cooldown:1.8,description:'高伤害火枪，克制骑兵'},
 grenadier:{name:'掷弹兵',icon:'✺',hp:185,r:12,speed:61,food:95,gold:75,time:17,age:3,damage:38,range:155,splash:55,cooldown:2.2,description:'爆炸范围伤害，擅长拆建筑'},
 cannon:{name:'攻城火炮',icon:'◉',hp:280,r:18,speed:38,wood:130,gold:180,food:50,time:25,age:3,damage:100,range:330,splash:70,cooldown:4,pop:3,description:'远程范围轰击，对建筑三倍伤害'},
 healer:{name:'战地医师',icon:'✦',hp:100,r:10,speed:72,food:60,gold:90,time:16,age:2,damage:0,heal:22,range:145,cooldown:1.5,description:'自动治疗附近受伤友军，不攻击'}
};
const TECH={weapons:{name:'精炼武器',icon:'⚒',max:2,building:'blacksmith',wood:100,gold:100,time:25,description:'全军攻击力每级 +20%'},armor:{name:'强化护甲',icon:'⬡',max:2,building:'blacksmith',food:100,gold:100,time:25,description:'全军每级减伤 3、生命 +10%'},gather:{name:'高效采集',icon:'♣',max:2,building:'market',wood:120,gold:80,time:22,description:'村民采集效率每级 +25%'}};
const ageNames=['','I · 开拓时代','II · 殖民时代','III · 要塞时代'];
const TOWN_RULES={max:3,gap:700};
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const center=y=>MAP.width/2+Math.sin(y/360)*150;
const river=(x,y)=>Math.abs(x-center(y))<57&&!MAP.bridges.some(b=>Math.abs(y-b)<53);
class Heap{constructor(cap=512){this.ids=new Int32Array(cap);this.fs=new Float64Array(cap);this.len=0}clear(){this.len=0}_grow(){const n=this.ids.length<<1,ni=new Int32Array(n),nf=new Float64Array(n);ni.set(this.ids);nf.set(this.fs);this.ids=ni;this.fs=nf}push(id,f){if(this.len>=this.ids.length)this._grow();const ids=this.ids,fs=this.fs;let i=this.len++;while(i){const p=(i-1)>>1;if(fs[p]<=f)break;ids[i]=ids[p];fs[i]=fs[p];i=p}ids[i]=id;fs[i]=f}pop(){const ids=this.ids,fs=this.fs,id=ids[0],len=--this.len;if(len){const lastId=ids[len],lastF=fs[len];let i=0;while(true){let child=(i<<1)+1;if(child>=len)break;if(child+1<len&&fs[child+1]<fs[child])child++;if(fs[child]>=lastF)break;ids[i]=ids[child];fs[i]=fs[child];i=child}ids[i]=lastId;fs[i]=lastF}return id}get size(){return this.len}}
const PATH_DX=[1,-1,0,0,1,-1,1,-1],PATH_DY=[0,0,1,-1,1,1,-1,-1],PATH_DIAGONAL=1.4142135623730951,PATH_HEURISTIC_DIAGONAL=PATH_DIAGONAL-1,WALK_DRIFT_PX=12,WALK_DRIFT_SEC=1.5,WALK_OFFSETS=[Math.PI/2,-Math.PI/2,Math.PI*.75,-Math.PI*.75,Math.PI,0],WALK_SIDESTEP=[Math.PI/2,Math.PI*.75,-Math.PI/2,-Math.PI*.75];
/* Connected regions of a static navigation grid (built once per grid array; grids are replaced, never edited in place).
   A* forbids diagonal corner cutting, so 4-neighbour regions are exactly the cells A* can connect: a goal in another
   region is unreachable and findPath can return [] without expanding the whole start region. */
const PATH_REGIONS=new WeakMap(),PATH_BUDGET=36,PATH_REFRESH=18,AUTO_SCAN_BUDGET=96,AUTO_SCAN_SLACK=64;
function pathRegions(g,cols,rows){let lab=PATH_REGIONS.get(g);if(lab)return lab;lab=new Int32Array(g.length);const queue=new Int32Array(g.length);let next=0;
 for(let i=0;i<g.length;i++){if(g[i]||lab[i])continue;next++;let head=0,tail=0;queue[tail++]=i;lab[i]=next;while(head<tail){const n=queue[head++],x=n%cols;
  if(x>0&&!g[n-1]&&!lab[n-1]){lab[n-1]=next;queue[tail++]=n-1}if(x<cols-1&&!g[n+1]&&!lab[n+1]){lab[n+1]=next;queue[tail++]=n+1}
  if(n>=cols&&!g[n-cols]&&!lab[n-cols]){lab[n-cols]=next;queue[tail++]=n-cols}if(n+cols<g.length&&!g[n+cols]&&!lab[n+cols]){lab[n+cols]=next;queue[tail++]=n+cols}}}
 PATH_REGIONS.set(g,lab);return lab}
class Sim{
 constructor(difficulty='easy',saved=null){this._aiPhase=0;this.commandStats={queued:0,applied:0,rejected:0};gateCommands(new.target||Sim);this.grid=null;this.events=[];this.pathFailures=new Map();this.pathGoals=new Map();this.autoTargets=new WeakMap();this.autoTargetRoster=[];this.autoTargetRosterAt=-1;this.walkStall=new Map();this._collisionBuckets=new Map();this._collisionBucketPool=[];this._collisionCandidates=[];this.s=saved||{version:3,id:1,rng:18717,time:0,difficulty,resources:[{food:400,wood:520,gold:280},{food:650,wood:750,gold:400}],ages:[1,1],tech:[{weapons:0,armor:0,gather:0},{weapons:0,armor:0,gather:0}],units:[],buildings:[],nodes:[],effects:[],aiTimer:0,raidTimer:0,ended:false,result:null};this.s.effects=[];if(!saved)this.seed();else{for(const u of this.s.units){u.path=[];this.freeSpawn(u)}}}
 get state(){return this.s}rand(a=0,b=1){this.s.rng=this.s.rng*16807%2147483647;return a+(this.s.rng-1)/2147483646*(b-a)}
 emit(type,data={}){this.events.push({type,...data});if(this.events.length>100)this.events.shift()}
 fx(type,data,life=.6){this.s.effects.push({type,...data,life,max:life});if(this.s.effects.length>400)this.s.effects.shift()}
 /* id -> entity index (v44 late-game perf). Same answer as units.find || buildings.find || nodes.find: the first entity with that id in
    units, then buildings, then nodes, including dead entities still in the arrays. The arrays are only ever replaced (filter/assign) or
    appended to (push), so the index is rebuilt whenever an array's identity or length differs from the last build. */
 byId(id){const s=this.s,U=s.units,B=s.buildings,N=s.nodes;let x=this._idIndex;if(!x||x.u!==U||x.b!==B||x.n!==N||x.ul!==U.length||x.bl!==B.length||x.nl!==N.length){const m=x?.map||new Map();m.clear();for(const list of [U,B,N])for(let i=0;i<list.length;i++){const e=list[i];if(!m.has(e.id))m.set(e.id,e)}x=this._idIndex={map:m,u:U,b:B,n:N,ul:U.length,bl:B.length,nl:N.length}}return x.map.get(id)}
 afterBuild(b,last){/* player builders do not stand idle after finishing: next unfinished site nearby, else work the building they made (AI seats keep their own planner) */const s=this.s;if(b.team!==0&&!s.humanTeams?.includes(b.team))return;const crew=s.units.filter(w=>w.team===b.team&&w.hp>0&&w.kind==='villager'&&(w===last||w.order?.type==='build'&&w.order.id===b.id));const res=k=>s.nodes.filter(n=>n.amount>0&&n.subtype!=='fish'&&(Array.isArray(k)?k.includes(n.kind):n.kind===k));const farmBusy=f=>s.units.some(w=>w.team===b.team&&w.order?.type==='gather'&&w.order.id===f.id);for(const w of crew){w.order=null;const site=this.nearest(w,s.buildings.filter(x=>x.team===b.team&&!x.complete&&x.hp>0&&distance(x,w)<520));if(site){w.order={type:'build',id:site.id};continue}let n=null;if(b.kind==='farm'&&!farmBusy(b))n=b;else if(b.kind==='farm'||b.kind==='mill'){n=this.nearest(w,s.buildings.filter(f=>f.team===b.team&&f.kind==='farm'&&f.complete&&f.hp>0&&distance(f,w)<420&&!farmBusy(f)))||this.nearest(w,res('food'))}else if(b.kind==='lumbercamp')n=this.nearest(w,res('wood'));else if(b.kind==='miningcamp'||b.kind==='quarry')n=this.nearest(w,res(['gold','stone']));if(n&&distance(n,w)<560)w.order={type:'gather',id:n.id,resource:n.resource||n.kind}}}
 nearest(p,list){return list.reduce((a,e)=>!a||distance(p,e)<distance(p,a)?e:a,null)}
 building(e){return !!D[e?.kind]?.building}
 stat(e,key){const d=D[e.kind],tech=this.s.tech[e.team]||{},rank=e.rank||0;if(key==='damage')return d.damage*(1+(tech.weapons||0)*.2+rank*.12);if(key==='hp')return Math.round(d.hp*(1+(this.building(e)?0:(tech.armor||0)*.1+rank*.12)));if(key==='armor')return this.building(e)?0:(tech.armor||0)*3;return d[key]||0}
 add(kind,team,x,y,extra={}){const d=D[kind],e={id:this.s.id++,kind,team,x,y,hp:d.hp,maxhp:d.hp,complete:true,queue:[],cool:0,attackPulse:0,flash:0,order:null,path:[],kills:0,rank:0,...extra};e.maxhp=this.stat(e,'hp');if(extra.hp===undefined)e.hp=e.maxhp;if(kind==='farm'){e.amount=9000;e.resource='food'}(d.building?this.s.buildings:this.s.units).push(e);if(d.building)this.grid=null;else this._unitGridDirty=true;return e}
 seed(){for(let team=0;team<2;team++){const bx=team?3020:520,by=team?450:1910;this.add('town',team,bx,by);this.add('house',team,bx-145,by+90);this.add('barracks',team,bx+180,by+65);if(team){this.add('range',team,bx-190,by-50);this.add('tower',team,bx-180,by+180)}for(let i=0;i<6;i++)this.add('villager',team,bx-75+i*25,by+100);for(let i=0;i<3;i++)this.add('infantry',team,bx+115+i*27,by-75)}
 const clusters=[['wood',330,1670,26],['food',800,1720,10],['gold',1030,2070,9],['wood',2770,240,26],['food',3260,720,10],['gold',2620,800,10],['wood',560,600,32],['wood',1180,1050,28],['wood',2340,1700,32],['wood',3020,2000,30],['food',900,400,12],['food',1420,1860,12],['food',2240,900,12],['food',3180,1570,10],['gold',1250,500,12],['gold',2070,1540,12],['gold',620,1150,10],['gold',3260,1200,12],['wood',240,300,32],['wood',3350,2260,30],['wood',1430,2200,24],['wood',2250,310,26]];
 for(const [kind,x,y,n]of clusters)for(let i=0;i<n;i++){const nx=clamp(x+this.rand(-150,150),50,MAP.width-50),ny=clamp(y+this.rand(-120,120),60,MAP.height-50);if(!river(nx,ny)&&!this.s.buildings.some(b=>distance(b,{x:nx,y:ny})<D[b.kind].r+45))this.s.nodes.push({id:this.s.id++,kind,resource:kind,x:nx,y:ny,amount:kind==='wood'?420:kind==='gold'?2200:1100,maxAmount:kind==='wood'?420:kind==='gold'?2200:1100,variant:this.rand(),subtype:kind==='wood'?'forest':kind==='food'?'berries':'ore'})}
 for(const y of [300,850,1550,2230])for(const side of [-1,1])for(let i=0;i<3;i++){const ny=y+i*26;this.s.nodes.push({id:this.s.id++,kind:'food',resource:'food',subtype:'fish',x:center(ny)+side*88,y:ny,amount:4500,maxAmount:4500,variant:this.rand()})}
 for(const u of this.s.units){this.freeSpawn(u);if(u.kind==='villager'){const k=['wood','food','gold'][u.id%3],n=this.nearest(u,this.s.nodes.filter(n=>n.kind===k));u.order={type:'gather',id:n.id,resource:k}}}}
 population(team){return this.s.units.filter(u=>u.team===team).reduce((n,u)=>n+(D[u.kind].pop||1),0)+this.s.buildings.filter(b=>b.team===team).reduce((n,b)=>n+b.queue.reduce((p,q)=>p+(q.type==='unit'?(D[q.kind].pop||1):0),0),0)}
 capacity(team){return Math.min(140,this.s.buildings.filter(b=>b.team===team&&b.complete).reduce((n,b)=>n+(b.kind==='town'?20:b.kind==='house'?10:0),0))}
 canPay(cost,team){return ['food','wood','gold'].every(k=>this.s.resources[team][k]>=(cost[k]||0))}
 pay(cost,team){for(const k of ['food','wood','gold'])this.s.resources[team][k]-=cost[k]||0}
 unitError(b,kind){const d=D[kind];if(!b?.complete||b.hp<=0)return '建筑尚未完工';if(!D[b.kind].trains?.includes(kind))return '这座建筑不能训练该兵种';if(d.age>this.s.ages[b.team])return '需要 '+ageNames[d.age];if(this.population(b.team)+(d.pop||1)>this.capacity(b.team))return '人口不足，请建造房屋';if(b.queue.length>=5)return '训练队列已满';if(!this.canPay(d,b.team))return '资源不足';return ''}
 train(b,kind){const error=this.unitError(b,kind);if(error||this.s.ended)return error||'战役结束';this.pay(D[kind],b.team);b.queue.push({type:'unit',kind,left:D[kind].time,total:D[kind].time});return ''}
 researchCost(key,team){if(key==='age'){const age=this.s.ages[team];return age===1?{food:450,gold:220,time:40}:{food:850,gold:550,time:55}}const tech=TECH[key],level=this.s.tech[team][key];return {...tech,food:(tech.food||0)*(level+1),wood:(tech.wood||0)*(level+1),gold:(tech.gold||0)*(level+1)}}
 researchError(b,key){if(!b?.complete)return '建筑尚未完工';if(key==='age'){if(b.kind!=='town')return '在城镇中心推进时代';if(this.s.ages[b.team]>=(this.maxAge?this.maxAge():3))return '已达最高时代'}else{if(TECH[key]?.building!==b.kind)return '研究建筑不匹配';if(this.s.tech[b.team][key]>=Math.min(TECH[key].max,this.s.ages[b.team]))return '本时代已达最高等级'}if(this.s.buildings.some(x=>x.team===b.team&&x.queue.some(q=>q.type==='research'&&q.kind===key)))return '研究已在进行中';if(b.queue.length>=5)return '队列已满';if(!this.canPay(this.researchCost(key,b.team),b.team))return '资源不足';return ''}
 research(b,key){const error=this.researchError(b,key);if(error||this.s.ended)return error||'战役结束';const cost=this.researchCost(key,b.team);this.pay(cost,b.team);b.queue.push({type:'research',kind:key,left:cost.time,total:cost.time});return ''}
 applyResearch(team,key){if(key==='age')this.s.ages[team]++;else this.s.tech[team][key]++;for(const u of this.s.units.filter(u=>u.team===team)){const ratio=u.hp/u.maxhp;u.maxhp=this.stat(u,'hp');u.hp=Math.max(1,ratio*u.maxhp)}this.emit('research',{team,key,name:key==='age'?ageNames[this.s.ages[team]]:TECH[key].name});this.fx('upgrade',{x:this.townOf(team)?.x||0,y:this.townOf(team)?.y||0},2)}
 blocked(x,y){return x<20||y<20||x>MAP.width-20||y>MAP.height-20||river(x,y)||this.s.buildings.some(b=>b.hp>0&&distance(b,{x,y})<D[b.kind].r+9)}
 separateCrowd(){const g=this._unitGrid||(this._unitGrid=new Commands.UnitSpatialGrid(128));this._unitGridDirty=false;return g.separateCrowd(this,this.s.units,D,MAP.width,MAP.height)}
 invalidateUnitGrid(){this._unitGridDirty=true;this._rosterGridDirty=true}
 unitGrid(force=false){let g=this._unitGrid;if(!g)g=this._unitGrid=new Commands.UnitSpatialGrid(128);
  const dirty=force||!!this._unitGridDirty;this._unitGridDirty=false;return g.ensure(this.s.units,D,MAP.width,MAP.height,dirty)}
 /* Role membership is stable across movement, boarding and damage. The pipeline changes the roster
    by appending or replacing its array. Outside the pipeline, a caller can replace a slot in place. */
 unitBuckets(){const us=this.s.units;let b=this._unitBuckets;if(this._inTick&&b&&b.u===us&&b.n===us.length)return b;
  const heroes=[],wildlife=[],monsters=[],air=[],transports=[],engineers=[],siegeWagons=[],carriers=[];
  for(let i=0;i<us.length;i++){const u=us[i],k=u.kind,d=D[k];if(!d)continue;
   if(d.hero)heroes.push(u);if(d.wildlife)wildlife.push(u);if(d.monster)monsters.push(u);
   if(k==='carrier'){carriers.push(u);air.push(u)}else if(k==='airwing'||k==='gunship'||k==='bomber'||k==='scoutballoon')air.push(u);
   if(k==='transport')transports.push(u);if(k==='engineer')engineers.push(u);if(k==='siegewagon')siegeWagons.push(u)}
  return this._unitBuckets={u:us,n:us.length,heroes,wildlife,monsters,air,transports,engineers,siegeWagons,carriers}}
 buildingClear(x,y,pad){const bs=this.s.buildings;for(let i=0;i<bs.length;i++){const b=bs[i];if(b.hp<=0)continue;const dx=b.x-x,dy=b.y-y,lim=D[b.kind].r+pad;if(dx*dx+dy*dy<lim*lim)return false}return true}
 getGrid(){if(this.grid)return this.grid;const cols=MAP.width/MAP.cell,rows=MAP.height/MAP.cell;this.grid=new Uint8Array(cols*rows);for(let y=0;y<rows;y++)for(let x=0;x<cols;x++)this.grid[y*cols+x]=this.blocked(x*MAP.cell+24,y*MAP.cell+24)?1:0;return this.grid}
 freeSpawn(u){if(!this.blocked(u.x,u.y))return;const g=this.getGrid(),cols=MAP.width/MAP.cell;let best=null,bd=Infinity;for(let i=0;i<g.length;i++)if(!g[i]){const p={x:(i%cols)*48+24,y:Math.floor(i/cols)*48+24},d=distance(u,p);if(d<bd){bd=d;best=p}}if(best){u.x=best.x;u.y=best.y;u.path=[];this._unitGridDirty=true}}
 /* P5 cache-pure path memo + explicitly versioned deterministic flow-field (s.pathAlgo === 2):
    - Legacy (pathAlgo !== 2): pure per-grid A* result cache (100% bit-identical to all P1/P4 recordings).
    - Versioned (pathAlgo === 2): when >= 8 alive units in serialized s.units share the same open goal cell, ALL of them
      use canonical integer-weight FlowFieldCache.getOrBuild() — pure function of serialized state, zero dependence on
      cache warmth or query history (cold/warm & snapshot-restored peers produce bit-identical paths). */
 _sharesPathGoal(goalCell,cols,rows){const s=this.s,cell=MAP.cell;
  const matches=p=>clamp(Math.floor(p.y/cell),0,rows-1)*cols+clamp(Math.floor(p.x/cell),0,cols-1)===goalCell;
  let count=0,targets;
  for(const u of s.units){if(u.hp<=0||u.embarkedOn||!u.order)continue;
   const o=u.order;
   if(o.x!==undefined&&o.y!==undefined){if(!matches(o))continue}
   else{if(!o.id)continue;
    if(!targets){targets=new Set();for(const list of [s.units,s.buildings,s.nodes])for(const entity of list)if(matches(entity))targets.add(entity.id)}
    if(!targets.has(o.id))continue}
   if(++count===8)return true}
  return false}
 findPath(u,tx,ty){const g=this.getGrid(u),cell=MAP.cell,cols=MAP.width/cell,rows=MAP.height/cell,sx=clamp(Math.floor(u.x/cell),0,cols-1),sy=clamp(Math.floor(u.y/cell),0,rows-1),ex=clamp(Math.floor(tx/cell),0,cols-1),ey=clamp(Math.floor(ty/cell),0,rows-1);if(!this.s)return Sim.prototype.findPathAStar.call(this,u,tx,ty);const start=sy*cols+sx,end=ey*cols+ex,total=cols*rows;
  if(this.s.pathAlgo===2&&!g[end]&&start!==end&&!g[start]&&this._sharesPathGoal(end,cols,rows)){const regions=pathRegions(g,cols,rows);if(regions[start]!==regions[end]){if(getPerfSink())this._perfPathExpanded=0;return []}const ff=this._flowFields||(this._flowFields=new Commands.FlowFieldCache({maxFields:24}));const field=ff.getOrBuild(g,cols,rows,end);if(getPerfSink())this._perfPathExpanded=0;return ff.trace(field,cols,start,cell)}
  const byGrid=this._pathMemoByGrid||(this._pathMemoByGrid=new WeakMap());let memo=byGrid.get(g);if(!memo||memo.cols!==cols||memo.rows!==rows){memo={cols,rows,map:new Map()};byGrid.set(g,memo)}const key=g[end]?start+':'+tx+','+ty:start*total+end,hit=memo.map.get(key);if(hit){if(getPerfSink())this._perfPathExpanded=0;return hit.map(p=>({x:p.x,y:p.y}))}
  if(!g[end]&&start!==end&&!g[start]){const regions=pathRegions(g,cols,rows);if(regions[start]!==regions[end]){if(getPerfSink())this._perfPathExpanded=0;memo.map.set(key,[]);return []}}
  const path=(this.findPathAStar||Sim.prototype.findPathAStar).call(this,u,tx,ty);if(memo.map.size>=4096)memo.map.delete(memo.map.keys().next().value);memo.map.set(key,path.map(p=>({x:p.x,y:p.y})));return path}
 findPathAStar(u,tx,ty){const perf=getPerfSink();if(perf)this._perfPathExpanded=0;const g=this.getGrid(u),cell=MAP.cell,cols=MAP.width/cell,rows=MAP.height/cell,sx=clamp(Math.floor(u.x/cell),0,cols-1),sy=clamp(Math.floor(u.y/cell),0,rows-1);let ex=clamp(Math.floor(tx/cell),0,cols-1),ey=clamp(Math.floor(ty/cell),0,rows-1),end=ey*cols+ex;
 if(g[end]){let best=-1,bd=Infinity;for(let y=Math.max(0,ey-5);y<=Math.min(rows-1,ey+5);y++)for(let x=Math.max(0,ex-5);x<=Math.min(cols-1,ex+5);x++){const d=Math.hypot(x*cell+24-tx,y*cell+24-ty);if(!g[y*cols+x]&&d<bd){bd=d;best=y*cols+x}}if(best<0)return [];end=best;ex=end%cols;ey=Math.floor(end/cols)}
 const start=sy*cols+sx;if(start===end)return [{x:ex*cell+24,y:ey*cell+24}];if(!g[start]){const regions=pathRegions(g,cols,rows);if(regions[start]!==regions[end])return []}let q=this._pathScratch;if(!q||q.seen.length!==g.length){q=this._pathScratch={seen:new Uint32Array(g.length),closed:new Uint32Array(g.length),came:new Int32Array(g.length),score:new Float32Array(g.length),epoch:0,heap:new Heap()}}q.epoch=q.epoch>=0xfffffffe?1:q.epoch+1;if(q.epoch===1){q.seen.fill(0);q.closed.fill(0)}const epoch=q.epoch,heap=q.heap,seen=q.seen,closed=q.closed,came=q.came,score=q.score;heap.clear();seen[start]=epoch;score[start]=0;let hx=Math.abs(sx-ex),hy=Math.abs(sy-ey);heap.push(start,Math.max(hx,hy)+PATH_HEURISTIC_DIAGONAL*Math.min(hx,hy));while(heap.size){const n=heap.pop();if(closed[n]===epoch)continue;if(perf)this._perfPathExpanded++;if(n===end){const path=[];for(let cur=n;cur!==start&&cur>=0;cur=came[cur])path.push({x:(cur%cols)*cell+24,y:Math.floor(cur/cols)*cell+24});path.reverse();return path}closed[n]=epoch;const x=n%cols,y=Math.floor(n/cols),base=score[n];for(let i=0;i<8;i++){const dx=PATH_DX[i],dy=PATH_DY[i],nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=cols||ny>=rows)continue;const nn=ny*cols+nx;if(g[nn]||closed[nn]===epoch||(dx&&dy&&(g[y*cols+nx]||g[ny*cols+x])))continue;const ns=base+(dx&&dy?PATH_DIAGONAL:1);if(seen[nn]===epoch&&ns>=score[nn])continue;seen[nn]=epoch;score[nn]=ns;came[nn]=n;hx=Math.abs(nx-ex);hy=Math.abs(ny-ey);heap.push(nn,ns+Math.max(hx,hy)+PATH_HEURISTIC_DIAGONAL*Math.min(hx,hy))}}return []}
 /* P0: spread periodic work over simulation steps. slotDelay(id,period) is the delay until this id's own slot in a cycle of
    period/dt steps (period minus how many steps the id is past its slot); re-arming with it puts every unit on a fixed per-id step after
    one cycle, so units ordered together stop auto-target scanning in the same step. Depends only on s.time, the step size and ids.
    (Repaths are spread by pathBudget instead: units deferred to later steps keep their own 1.8 s clocks from then on.) */
 slotDelay(id,period){const dt=this._stepDt||.05,n=Math.max(1,Math.round(period/dt));return period-(((Math.round(this.s.time/dt)+(id|0))%n+n)%n)*dt}
 /* P0: walk() path queries share a per-step budget, charged 1 + waypoints/20 per query (long paths expand more A* nodes): fresh paths may
    start while less than PATH_BUDGET is spent, periodic repaths of units that still have a path only below PATH_REFRESH (they keep following
    the old path and retry next step). Units are served in units-array order, so the result depends only on the simulation state. */
 canFollowWalkPath(u,target,dt){const goal=this._goalTuple?.get(u.id),budget=this._pathBudget;
  return !!(goal&&this.pathGoals?.get(u.id)===goal.k&&goal.id===(target.id??'')&&
    goal.cx===Math.floor(target.x/MAP.cell)&&goal.cy===Math.floor(target.y/MAP.cell)&&
    (u.repath>dt||budget?.time===this.s.time&&budget.n>=PATH_REFRESH))}
 pathBudget(u){const b=this._pathBudget,t=this.s?.time;if(!b||b.time!==t){this._pathBudget={time:t,n:0};return true}return b.n<(u.path?.length?PATH_REFRESH:PATH_BUDGET)}
 walk(u,target,stop,dt){const failures=this.pathFailures??(this.pathFailures=new Map()),goals=this.pathGoals??(this.pathGoals=new Map());const tdx=u.x-target.x,tdy=u.y-target.y;if(tdx*tdx+tdy*tdy<=stop*stop){u.path=[];if(failures.size)failures.delete(u.id);if(goals.size)goals.delete(u.id);this.walkStall?.delete(u.id);if(u.drift)u.drift=undefined;return true}const cell=MAP.cell,tid=target.id??'',tcx=Math.floor(target.x/cell),tcy=Math.floor(target.y/cell),gt=this._goalTuple||(this._goalTuple=new Map());let rec=gt.get(u.id),key,goalChanged=false;if(rec&&rec.id===tid&&rec.cx===tcx&&rec.cy===tcy)key=rec.k;else{key=tid+':'+tcx+':'+tcy;goalChanged=true;if(rec){rec.id=tid;rec.cx=tcx;rec.cy=tcy;rec.k=key}else gt.set(u.id,{id:tid,cx:tcx,cy:tcy,k:key})}let failed=failures.size?failures.get(u.id):undefined;if(goalChanged||!goals.has(u.id))goals.set(u.id,key);if(failed&&failed.key!==key){failures.delete(u.id);failed=undefined;u.repath=0}u.repath=(u.repath||0)-dt;if(!u.path.length&&failed&&u.repath>0)return false;if((!u.path.length||u.repath<=0)&&this.pathBudget(u)){u.path=this.findPath(u,target.x,target.y);this._pathBudget.n+=1+u.path.length/20;u.repath=1.8;if(u.path.length){if(failed)failures.delete(u.id)}else failures.set(u.id,{key})}if(!u.path.length)return false;const p=u.path[0],dx=p.x-u.x,dy=p.y-u.y,d=Math.hypot(dx,dy),step=this.stat(u,'speed')*dt,oldX=u.x,oldY=u.y;if(d<=step+1){u.x=p.x;u.y=p.y;u.path.shift();const ot=u.order?.type;if(!u.path.length&&(ot==='move'||ot==='advance')){this.walkStall?.delete(u.id);return true}}else{u.x+=dx/d*step;u.y+=dy/d*step;u.facing=dx>0?1:-1}
 // Unit separation can pin a mover against a crowded exit. After a short stall,
 // prepend one safe lateral waypoint so the existing route can continue.
 // A step can succeed and still be undone by collision separation afterwards (two units meeting head-on push each
 // other straight back), so also watch the net displacement across walk calls: under WALK_DRIFT_PX for WALK_DRIFT_SEC
 // counts as a stall and takes the lateral-waypoint recovery with a fixed right-hand preference (opposite headings pick
 // opposite sides). The anchor u.drift=[x,y,time] lives on the unit, not in a transient map, because the multiplayer
 // server re-hydrates the simulation for every poll; rounded so it stays small in saves and snapshots.
 let drift=u.drift,pinned=false;const now=this.s.time;if(!drift||now-drift[2]>WALK_DRIFT_SEC+.5||(oldX-drift[0])*(oldX-drift[0])+(oldY-drift[1])*(oldY-drift[1])>=WALK_DRIFT_PX*WALK_DRIFT_PX){const rx=Math.round(oldX),ry=Math.round(oldY),rt=Math.round(now*100)/100;if(drift){drift[0]=rx;drift[1]=ry;drift[2]=rt}else u.drift=[rx,ry,rt]}else if(now-drift[2]>=WALK_DRIFT_SEC-1e-6){pinned=true;drift[0]=Math.round(u.x);drift[1]=Math.round(u.y);drift[2]=Math.round(now*100)/100}
 const stall=this.walkStall??(this.walkStall=new Map());let state=stall.size?stall.get(u.id):undefined;const mdx=u.x-oldX,mdy=u.y-oldY,minM=Math.max(.15,step*.08);if(pinned||mdx*mdx+mdy*mdy<minM*minM){if(!state){state={x:oldX,y:oldY,time:0,tries:0};stall.set(u.id,state)}state.time+=dt;if(pinned)state.time=Math.max(state.time,state.tries>=3?1.8:.9);if(state.time>=.9&&state.tries<3){const angle=Math.atan2(dy,dx),offsets=pinned?WALK_SIDESTEP:WALK_OFFSETS,grid=this.getGrid(u),cols=MAP.width/cell,ug=this.unitGrid(),ur=D[u.kind].r;let best=null,bestScore=Infinity;for(const a of offsets){const r=cell*(1+Math.floor(state.tries/2)),x=Math.round((u.x+Math.cos(angle+a)*r-cell/2)/cell)*cell+cell/2,y=Math.round((u.y+Math.sin(angle+a)*r-cell/2)/cell)*cell+cell/2,gx=Math.floor(x/cell),gy=Math.floor(y/cell);if(gx<0||gy<0||gx>=cols||gy>=MAP.height/cell||grid[gy*cols+gx]||this.blocked(x,y,u)||!this.buildingClear(x,y,ur+4))continue;if(ug.isCrowded(this.s.units,D,u.id,ur,x,y))continue;if(pinned){best={x,y};break}const score=distance({x,y},p)+distance({x,y},target)*.02;if(score<bestScore){best={x,y};bestScore=score}}state.time=0;state.tries++;if(best){u.path.unshift(best);u.repath=Math.max(u.repath||0,.35)}}if(state.tries>=3&&state.time>=1.8){state.tries=0;state.time=0;u.path=[];u.repath=0}}else if(state){state.x=u.x;state.y=u.y;state.time=0;if(!u.path.length)stall.delete(u.id)}return false}
 order(units,cmd){const failures=this.pathFailures??(this.pathFailures=new Map()),goals=this.pathGoals??(this.pathGoals=new Map()),target=cmd.type==='attack'?this.byId(cmd.id):null;for(const u of units){if(this.building(u)||u.hp<=0)continue;failures.delete(u.id);goals.delete(u.id);u.order=cmd.type==='stop'?null:{...cmd,...(target?{lastX:target.x,lastY:target.y}:{})};u.engagementBlocked=false;u.path=[];u.repath=0;u.working=false;u.combatTarget=null;this.autoTargets.delete(u);if(cmd.type==='move')u.disengageUntil=cmd.retreat?this.s.time+8:this.s.time}}
 autoAcquireRadius(u){const configured=D[u.kind]?.acquisitionRadius;if(Number.isFinite(configured))return clamp(configured,80,700);return clamp(this.stat(u,'range')+115,220,420)}
 autoTargetPriority(e){const d=D[e.kind]||{};if(d.building)return d.damage>0?1:3;if(d.damage>0&&!['villager','engineer'].includes(e.kind))return 0;return 3}
 autoTargetReachable(u,e){const failed=this.pathFailures?.get(u.id);if(failed?.key?.startsWith(`${e.id}:`)&&(u.repath||0)>0)return false;if(u.engagement?.id===e.id&&u.engagement.point===null&&u.engagement.until>this.s.time)return false;return true}
 refreshAutoTargetRoster(){const s=this.s,roster=this.autoTargetRoster;roster.length=0;this._rosterGen=(this._rosterGen||0)+1;for(const u of s.units)if(u.hp>0&&!u.embarkedOn)roster.push(u);for(const b of s.buildings)if(b.hp>0)roster.push(b);this.autoTargetRosterAt=s.time}
 /* P0: roster entries near u, in roster order (so the scan picks exactly what a full pass would). Entries are bucketed into 256 px cells once
    per step and roster refresh; the query covers radius + AUTO_SCAN_SLACK, which absorbs what targets move later in the same step.
    The scan still tests live positions, so a bucket can only hide a target that jumped more than the slack within one step (it is
    picked up by the next scan). */
 rosterGrid(){const s=this.s,R=this.autoTargetRoster;let G=this._rosterGrid;if(!G)G=this._rosterGrid=new Commands.RosterSpatialGrid(256);const dirty=!!this._rosterGridDirty;this._rosterGridDirty=false;return G.ensure(R,MAP.width,MAP.height,s.time,this._rosterGen,dirty)}
 autoTargetNear(u,radius){return this.rosterGrid().querySorted(this.autoTargetRoster,u.x,u.y,radius+AUTO_SCAN_SLACK)}
 acquireAutoTarget(u){const s=this.s;let state=this.autoTargets.get(u);if(!state){state={targetId:null,scanAt:0,anchor:null,ignoredId:null,ignoredAnchor:null};this.autoTargets.set(u,state)}
  if(!state.targetId&&s.time<state.scanAt)return null;
  /* P0: the (pure) radius is only computed when a target is held or a scan is due */let radius,radius2;const need=()=>{if(radius===undefined){radius=this.autoAcquireRadius(u);radius2=radius*radius}};
  let target=state.targetId?this.byId(state.targetId):null;if(state.targetId&&(!target||target.hp<=0||target.embarkedOn||this.canTarget?.(u,target)===false))state.scanAt=0;
  if(target&&target.hp>0&&!target.embarkedOn&&this.canTarget?.(u,target)!==false&&this.autoTargetReachable(u,target)){
   need();const anchor=state.anchor||{x:u.x,y:u.y},leash=radius*1.55,dx=target.x-anchor.x,dy=target.y-anchor.y;
   if(dx*dx+dy*dy<=leash*leash)return target;
   state.ignoredId=target.id;state.ignoredAnchor=anchor;
  }
  state.targetId=null;state.anchor=null;
  if(state.scanAt>s.time)return null;
  /* P0: at most AUTO_SCAN_BUDGET scans per step (a loaded save or a big order resets every unit's scan clock); the rest scan next step.
     The next scan is due on the unit's own step of the 0.35 s cycle, so scans no longer bunch every seventh step. */
  const sb=this._scanBudget;if(!sb||sb.time!==s.time)this._scanBudget={time:s.time,n:1};else if(sb.n>=AUTO_SCAN_BUDGET)return null;else sb.n++;
  state.scanAt=s.time+this.slotDelay(u.id,.35)-1e-6;need();
  if(s.time-this.autoTargetRosterAt>=.3)this.refreshAutoTargetRoster();
  const best=this.rosterGrid().findBestTarget(this.autoTargetRoster,this,u,state,radius,radius2,AUTO_SCAN_SLACK);
  if(best){state.targetId=best.id;state.anchor={x:u.x,y:u.y}}
  return best;
 }
 /* Multi-town (v43): extra town centres from age II, at most TOWN_RULES.max per team (start town included), at least TOWN_RULES.gap apart.
    townOf(team) is the team's working town: the first standing complete one (the start town while it lives), else any standing one. */
 townOf(team){let any=null;for(const b of this.s.buildings){if(b.team!==team||b.kind!=='town'||b.hp<=0)continue;if(b.complete)return b;any??=b}return any}
 towns(team){return this.s.buildings.filter(b=>b.team===team&&b.kind==='town'&&b.hp>0)}
 townRuleError(x,y,team){const own=this.towns(team);if(own.length>=TOWN_RULES.max)return '每方最多 '+TOWN_RULES.max+' 座城镇中心';if(own.some(b=>distance(b,{x,y})<TOWN_RULES.gap))return '离己方城镇中心太近';return ''}
 /* Clear distance from a resource node's centre to a building's footprint edge. Gold/stone rocks (drawn ~132 px wide) and berry
    bushes are much larger than a tree, so a building may not sit on them and a ring of free nav cells stays for the villagers
    working the node (ore 50, berries 34; trees, fish and other nodes keep the old base distance). */
 nodeClearance(n,base=20){const r=n.resource||n.kind;return n.subtype==='fish'||n.subtype==='seaFish'?base:r==='gold'||r==='stone'?Math.max(base,50):n.subtype==='berries'?Math.max(base,34):base}
 placementError(kind,x,y,team=0){const d=D[kind];if(!d?.building)return '不能建造此建筑';if(d.age>this.s.ages[team])return '需要 '+ageNames[d.age];if(kind==='town'){const e=this.townRuleError(x,y,team);if(e)return e}if(!this.canPay(d,team))return '资源不足';if(x<d.r+30||x>MAP.width-d.r-30||y<d.r+30||y>MAP.height-d.r-30)return '超出地图';if([[-d.r,-d.r],[d.r,-d.r],[-d.r,d.r],[d.r,d.r],[0,0]].some(([dx,dy])=>river(x+dx,y+dy)))return '不能在河流上建造';if(this.s.buildings.some(b=>distance(b,{x,y})<D[b.kind].r+d.r+30)||this.s.nodes.some(n=>distance(n,{x,y})<d.r+this.nodeClearance(n,22)))return '需要远离建筑与资源';if(!this.s.buildings.some(b=>b.team===team&&b.complete&&distance(b,{x,y})<600))return '请在己方建筑附近建造';return ''}
 construct(kind,x,y,workers,team=0){if(!workers.some(u=>(this.builder?this.builder(u):u.kind==='villager')&&u.team===team))return {error:'先选择村民'};const error=this.placementError(kind,x,y,team);if(error)return {error};this.pay(D[kind],team);const b=this.add(kind,team,x,y,{complete:false,progress:0,hp:10});this.order(workers.filter(u=>(this.builder?this.builder(u):u.kind==='villager')&&u.team===team),{type:'build',id:b.id});return {building:b}}
 resources(){return [...this.s.nodes,...this.s.buildings.filter(b=>b.kind==='farm'&&b.complete&&b.hp>0)]}
 damage(target,amount,source){if(target.hp<=0)return;if(target.kind==='tower'&&D[source?.kind]?.role==='archer')amount*=.7;const damage=Math.max(1,amount-this.stat(target,'armor'));target.hp-=damage;target.flash=.18;this.fx('damage',{x:target.x,y:target.y-45,text:'−'+Math.round(damage),team:target.team},.9);if(target.hp<=0&&!this.building(target))this._unitGridDirty=true;if(target.hp<=0&&source&&!this.building(source)){source.kills=(source.kills||0)+1;const rank=source.kills>=8?2:source.kills>=3?1:0;if(rank>source.rank){source.rank=rank;const max=this.stat(source,'hp');source.hp+=max-source.maxhp;source.maxhp=max;this.fx('upgrade',{x:source.x,y:source.y},1.5);this.emit('veteran',{team:source.team})}}}
 strike(u,target){const d=D[u.kind];u.cool=d.cooldown||1;u.attackPulse=.3;u.facing=target.x>=u.x?1:-1;let damage=this.stat(u,'damage');if((u.kind==='infantry'&&target.kind==='cavalry')||(u.kind==='cavalry'&&['archer','musketeer','cannon'].includes(target.kind))||(u.kind==='archer'&&target.kind==='infantry')||(u.kind==='musketeer'&&target.kind==='cavalry'))damage*=1.65;if(this.building(target)){if(u.kind==='cannon')damage*=3;if(u.kind==='grenadier')damage*=2}
 const weapon=['cannon','fort'].includes(u.kind)?'cannon':u.kind==='musketeer'?'musket':u.kind==='grenadier'?'grenade':d.range>80?'arrow':'melee';this.fx('attack',{x:u.x,y:u.y-30,tx:target.x,ty:target.y-25,weapon,team:u.team},weapon==='melee'?.3:.5);this.emit('sound',{kind:weapon,x:u.x,y:u.y});this.damage(target,damage,u);if(d.splash){this.fx('explosion',{x:target.x,y:target.y-8,size:d.splash},.7);for(const other of [...this.s.units,...this.s.buildings])if(other.id!==target.id&&other.team!==u.team&&other.hp>0&&distance(other,target)<d.splash)this.damage(other,damage*.55,u)}else this.fx('impact',{x:target.x,y:target.y-20,weapon},.35)}
 /* P4 4b: one step = the system pipeline (addSimLayer below): commands, then every layer's 'pre' systems from the outermost
    class inwards, the core systems, then the 'post' systems from the innermost class outwards - the order the old chain of tick
    overrides ran in. Each system has a name and can be timed (profileSystems). */
 tick(dt){runPipeline(this,dt)}
 sysEnded(){if(this.s.ended)return SKIP}
 sysClock(dt,c){const s=this.s;this._stepDt=dt;this._ticks=(this._ticks||0)+1;s.time+=dt;s.aiTimer+=dt;s.raidTimer+=dt;}
 sysBuildings(dt,c){const s=this.s;for(const b of s.buildings){if(b.hp<=0)continue;b.cool=Math.max(0,b.cool-dt);b.flash=Math.max(0,b.flash-dt);b.attackPulse=Math.max(0,b.attackPulse-dt);if(!b.complete)continue;if(b.kind==='farm')b.amount=Math.min(9000,b.amount+dt*2);if(b.kind==='market'&&!D.market.noPassiveGold)s.resources[b.team].gold+=dt;
 if(b.queue.length){const q=b.queue[0];q.left-=dt;if(q.left<=0){b.queue.shift();if(q.type==='research')this.applyResearch(b.team,q.kind);else{const angle=this.rand(0,Math.PI*2),u=this.add(q.kind,b.team,b.x+Math.cos(angle)*(D[b.kind].r+64),b.y+Math.sin(angle)*(D[b.kind].r+64));this.freeSpawn(u);this.emit('trained',{team:b.team,kind:q.kind});if(this.rallySpawn)this.rallySpawn(u,b);else if(b.team&&u.kind!=='villager')this.order([u],{type:'move',x:2810+this.rand(-100,100),y:850+this.rand(-90,90)})}}}
 if(D[b.kind].damage&&!b.cool){/* P5-1: spatial grid query instead of O(N) scan of all units per tower */const range=this.stat(b,'range'),enemy=this.unitGrid().nearestUnit(s.units,b.x,b.y,range,u=>u.team!==b.team&&(!this.canTarget||this.canTarget(b,u)),0);if(enemy&&distance(b,enemy)<range)this.strike(b,enemy)}}}
 sysUnits(dt,c){const s=this.s,us=s.units;for(let ui=0;ui<us.length;ui++){const u=us[ui];if(u.hp<=0||u.embarkedOn)continue;const d=D[u.kind];if(u.cool>0)u.cool=u.cool>dt?u.cool-dt:0;if(u.flash>0)u.flash=u.flash>dt?u.flash-dt:0;if(u.attackPulse>0)u.attackPulse=u.attackPulse>dt?u.attackPulse-dt:0;u.combatTarget=null;u.working=false;let o=u.order,target=o?.id?this.byId(o.id):null;
 // Workers retain gathering/build orders. v40: a move (or retreat) order is the player's highest-priority command: it
 // breaks off combat at once and walks to the destination without auto-targeting; automatic retaliation resumes only on
 // arrival (retreats keep 8 s of disengagement after arrival). Attack-move ('advance') still fights along the way.
 const mobileCombatant=d.damage>0&&!d.building&&u.kind!=='villager'&&u.kind!=='engineer';if(o?.type==='move'){u.combatTarget=null;if(this.walk(u,o,38,dt)){u.order=null;u.disengageUntil=o.retreat?s.time+8:s.time}continue}
 if((u.kind==='villager'||u.kind==='ant')&&this.gatherTick?.(u,target,dt))continue;
 if(o?.type==='gather'){if(!target||target.amount<=0){target=this.nearest(u,this.resources().filter(n=>n.amount>0&&(n.resource||n.kind)===o.resource&&(!D[n.kind]?.building||n.team===u.team)&&(!this.canGather||this.canGather(u,n))));u.order=target?{type:'gather',id:target.id,resource:o.resource}:null;continue}if(this.hunt&&this.hunt(u,target,dt))continue;if(this.walk(u,target,this.building(target)?D[target.kind].r+48:38,dt)){u.working=true;u.workResource=target.resource||target.kind;u.workTimer=(u.workTimer||0)+dt;const amount=Math.min(target.amount,dt*(this.gatherRate?this.gatherRate(u,target):3.6*(1+s.tech[u.team].gather*.25)));target.amount-=amount;s.resources[u.team][u.workResource]+=amount;if(u.workTimer>=1.3){u.workTimer=0;this.fx('gather',{x:u.x,y:u.y-15,tx:target.x,ty:target.y,resource:u.workResource,text:'+'+Math.round(1.3*(this.gatherRate?this.gatherRate(u,target):3.6*(1+s.tech[u.team].gather*.25)))},1.1);this.emit('sound',{kind:u.workResource==='wood'?'chop':['gold','stone'].includes(u.workResource)?'mine':'harvest',x:u.x,y:u.y})}}continue}
 if(o?.type==='repair'&&this.repairTick?.(u,target,dt))continue;
 if(o?.type==='build'){if(!target||target.hp<=0||target.complete){u.order=null;continue}if(this.walk(u,target,D[target.kind].r+48,dt)){u.working=true;u.workResource='build';u.hammerTime=(u.hammerTime||0)+dt;if(u.hammerTime>.85){u.hammerTime=0;this.emit('sound',{kind:'hammer',x:u.x,y:u.y});this.fx('gather',{x:u.x,y:u.y-25,tx:target.x,ty:target.y,resource:'build',text:'⚒'},.7)}target.progress+=dt/D[target.kind].time;target.hp=Math.max(target.hp,target.maxhp*Math.min(1,target.progress));if(target.progress>=1){target.complete=true;target.hp=target.maxhp;u.order=null;this.emit('built',{team:u.team,kind:target.kind,x:target.x,y:target.y});this.afterBuild(target,u)}}continue}
 if(u.kind==='healer'){const ally=this.nearest(u,s.units.filter(v=>v.id!==u.id&&(this.allied?this.allied(v.team,u.team):v.team===u.team)&&v.hp>0&&v.hp<v.maxhp));if(ally&&distance(u,ally)<220){if(distance(u,ally)<=d.range){if(!u.cool){ally.hp=Math.min(ally.maxhp,ally.hp+d.heal);u.healActionAt=s.time;u.lookAngle=Math.atan2(ally.y-u.y,ally.x-u.x);u.cool=d.cooldown;this.fx('heal',{x:ally.x,y:ally.y-35,text:'+'+d.heal},1);this.emit('sound',{kind:'heal',x:u.x,y:u.y})}}else this.walk(u,ally,d.range-10,dt)}else if(o?.type==='advance'&&this.walk(u,o,38,dt))u.order=null;continue}
 if(o?.type==='attack'&&(!target||target.hp<=0)){if(o.resume)u.order={...o.resume};else{const x=target?.x??o.lastX??u.x,y=target?.y??o.lastY??u.y;u.order=o={type:'advance',x,y,afterAttack:true};}
target=null}
 if(o?.type==='attack'&&target){o.lastX=target.x;o.lastY=target.y}
 let enemy=null;
 if(target&&o?.type==='attack'&&target.team!==u.team&&(!this.canTarget||this.canTarget(u,target))){this.autoTargets.delete(u);enemy=target;}
 else if((!o||o.type==='advance'||o.type==='move'||o.type==='hold')&&mobileCombatant&&(u.disengageUntil||0)<s.time){enemy=this.acquireAutoTarget(u)}
 else this.autoTargets.delete(u);
 if(enemy){u.combatTarget=enemy.id;const reach=this.attackReach?this.attackReach(u,enemy):this.stat(u,'range')+(this.building(enemy)?D[enemy.kind].r:D[enemy.kind].r*.5);if(distance(u,enemy)<=reach&&distance(u,enemy)>=(d.minRange||0)&&(!this.meleeClear||this.meleeClear(u,enemy))){u.engagementBlocked=false;u.path=[];if(!u.cool)this.strike(u,enemy)}else this.walk(u,enemy,reach,dt)}else if(o?.type==='advance'||o?.type==='move'){if(this.walk(u,o,38,dt)){u.order=null;u.disengageUntil=o.retreat?s.time+8:s.time}}}}
 sysCollision(dt,c){const s=this.s;// Separate nearby bodies without allowing a push through walls or water.
 const perf=getPerfSink(),collisionStart=perf?performance.now():0,collisionPairs=this.separateCrowd();if(perf)perf.collision?.(performance.now()-collisionStart,collisionPairs,s.units.length*(s.units.length-1)/2);}
 sysDeaths(dt,c){const s=this.s,us=s.units,bs=s.buildings;for(let i=0;i<us.length;i++){const u=us[i];if(u.hp>0)continue;this.pathFailures?.delete(u.id);this.pathGoals?.delete(u.id);this._goalTuple?.delete(u.id);this.fx('death',{x:u.x,y:u.y,kind:u.kind,team:u.team,facing:u.facing||1,viewDirection:u.viewDirection,lookAngle:u.lookAngle},6);this.emit('sound',{kind:u.kind==='cannon'?'cannon':'death',x:u.x,y:u.y})}
 let anyDeadB=false;for(let i=0;i<bs.length;i++){const b=bs[i];if(b.hp>0)continue;if(!anyDeadB){anyDeadB=true;this.grid=null}this.fx('collapse',{x:b.x,y:b.y,kind:b.kind,team:b.team},12);this.emit('sound',{kind:'collapse',x:b.x,y:b.y});if(b.kind==='town'&&!bs.some(o=>o!==b&&o.team===b.team&&o.kind==='town'&&o.complete&&o.hp>0)){if(this.townDestroyed)this.townDestroyed(b);else{s.ended=true;s.result=b.team===1;this.emit('end',{win:s.result})}}}}
 sysCleanup(dt,c){const s=this.s,us=s.units,bs=s.buildings,ns=s.nodes,fx=s.effects;let du=false,db=false,dn=false,df=false;for(let i=0;i<us.length;i++)if(us[i].hp<=0){du=true;break}if(du)s.units=us.filter(u=>u.hp>0);for(let i=0;i<bs.length;i++)if(bs[i].hp<=0){db=true;break}if(db)s.buildings=bs.filter(b=>b.hp>0);for(let i=0;i<ns.length;i++)if(ns[i].amount<=0){dn=true;break}if(dn)s.nodes=ns.filter(n=>n.amount>0);for(let i=0;i<fx.length;i++){fx[i].life-=dt;if(fx[i].life<=0)df=true}if(df)s.effects=fx.filter(f=>f.life>0);}
 sysAITurns(dt,c){const s=this.s;this.aiScope(()=>{if(this._ticks%600===0)this.aiPruneUnits();this.aiTurns(dt);if(s.raidTimer>(s.difficulty==='easy'?210:115)){s.raidTimer=0;if(this.raids)this.raids();else{const army=s.units.filter(u=>u.team===1&&u.kind!=='villager'&&D[u.kind].damage>0&&D[u.kind].domain!=='sea'&&!u.embarkedOn&&u.order?.type!=='attack').slice(0,s.difficulty==='easy'?8:14),town=this.townOf(0);if(town&&army.length>=4){this.order(army,{type:'advance',x:town.x,y:town.y});this.emit('raid')}}}});}
 /* Computer turns: every 7 s. Dynasties (all real games) overrides this to give every computer seat its own phase. */
 aiTurns(){const s=this.s;if(s.aiTimer>7){s.aiTimer=0;this.ai()}}
 ai(){const s=this.s,team=1,town=this.townOf(team),workers=s.units.filter(u=>u.team===team&&u.kind==='villager');if(!town)return;for(const u of workers.filter(u=>!u.order)){const resource=['food','wood','gold'][u.id%3],n=this.nearest(u,this.resources().filter(n=>(n.resource||n.kind)===resource&&n.amount>0&&(!D[n.kind]?.building||n.team===team)));if(n)this.order([u],{type:'gather',id:n.id,resource})}if(workers.length<11&&town.queue.length<1)this.train(town,'villager');if(s.time>(s.difficulty==='easy'?280:180)&&!this.researchError(town,'age'))this.research(town,'age');const age=s.ages[team];let desired=this.population(team)>=this.capacity(team)-3?'house':!s.buildings.some(b=>b.team===team&&b.kind==='market')?'market':age>=2&&!s.buildings.some(b=>b.team===team&&b.kind==='stable')?'stable':age>=3&&!s.buildings.some(b=>b.team===team&&b.kind==='workshop')?'workshop':null;
 if(desired&&workers.length&&!s.buildings.some(b=>b.team===team&&!b.complete)){for(let i=0;i<24;i++){const x=town.x+this.rand(-430,360),y=town.y+this.rand(-260,430);if(!this.placementError(desired,x,y,team)){this.construct(desired,x,y,[workers[0]],team);break}}}if(s.units.filter(u=>u.team===team&&u.kind!=='villager').length<42)for(const b of s.buildings.filter(b=>b.team===team&&b.complete&&D[b.kind].trains&&b.kind!=='town'&&b.queue.length<1)){const options=D[b.kind].trains.filter(k=>D[k].age<=age);if(options.length)this.train(b,options[Math.floor(this.rand(0,options.length))])}}
 serialize(){return JSON.stringify({...this.s,effects:[]})}
}
/* ---- P4 4b: the simulation system pipeline ----
   addSimLayer(Class, layer, {pre:[[name, fn]...], post:[[name, fn]...]}) - called once per simulation layer at load time; fn runs with
   this = the sim, (dt, c), c = a per-step scratch object shared by the systems of one step (values a 'pre' system hands to its 'post').
   The pipeline of a class = 'commands', the pre systems of its layers from the most derived class inwards, then the post systems from
   the innermost outwards (exactly the old super.tick() nesting). A pre system that returns SKIP stops the inner part of the step: the
   remaining pre systems, and the post systems of its own and inner layers, are skipped; outer post systems still run (as the old
   "if(ended)return" before super.tick did).
   registerSystem({name, before|after: <system name>, run(dt, c)}) - THE registration point for new per-step behaviour (no more tick
   overrides; check-pipeline.cjs fails on one). Diagnostics: sim.profileSystems(true) times every system (ms per system, opt-in). */
const SKIP=typeof Symbol==='function'?Symbol('skipInner'):'__skipInner',LAYERS=[],EXTRA=[];let pipeGen=0;
function addSimLayer(Ctor,layer,{pre=[],post=[]}={}){LAYERS.push({Ctor,layer,pre:pre.map(([name,fn])=>({name,fn})),post:post.map(([name,fn])=>({name,fn}))});pipeGen++}
function registerSystem({name,before,after,run}){if(!name||typeof run!=='function'||!(before||after))throw Error('registerSystem: name, run and before/after are required');EXTRA.push({name,before,after,fn:run});pipeGen++}
const drainSystem={name:'commands',kind:'pre',depth:-1,fn(){if(this.s.commandQueue?.length&&!this.s.ended&&!this._aiPhase){this.drainCommands();this._unitGridDirty=true;this._rosterGridDirty=true}}};
function pipelineFor(Ctor){const own=Object.prototype.hasOwnProperty.call(Ctor,'__pipeline')?Ctor.__pipeline:null;if(own&&own.gen===pipeGen)return own.list;
 const chain=[];for(let p=Ctor.prototype;p&&p!==Object.prototype;p=Object.getPrototypeOf(p))chain.push(p);
 const layers=LAYERS.map(L=>({...L,depth:chain.indexOf(L.Ctor.prototype)})).filter(L=>L.depth>=0).sort((x,y)=>x.depth-y.depth);
 const list=[drainSystem];for(const L of layers)for(const sys of L.pre)list.push({...sys,kind:'pre',depth:L.depth,layer:L.layer});
 for(const L of layers.slice().reverse())for(const sys of L.post)list.push({...sys,kind:'post',depth:L.depth,layer:L.layer});
 for(const x of EXTRA){const at=list.findIndex(y=>y.name===(x.before||x.after));if(at<0)continue;const anchor=list[at];list.splice(x.before?at:at+1,0,{name:x.name,fn:x.fn,kind:anchor.kind,depth:anchor.depth,layer:'registered'})}
 Object.defineProperty(Ctor,'__pipeline',{value:{gen:pipeGen,list},configurable:true,writable:true});return list}
const perfNow=typeof performance!=='undefined'&&performance.now?()=>performance.now():null;
function runPipeline(sim,dt){const list=pipelineFor(sim.constructor),c={},prof=sim._sysProfile||globalProf;let skipFrom=null;
 sim._inTick=true;sim._unitGridDirty=true;sim._unitBuckets=null;
 try{for(let i=0;i<list.length;i++){const x=list[i];if(skipFrom!==null&&(x.kind==='pre'||x.depth>=skipFrom))continue;
  let r;if(prof&&perfNow){const t0=perfNow();r=x.fn.call(sim,dt,c);const ms=perfNow()-t0,e=prof[x.name]||(prof[x.name]={ms:0,n:0,max:0});e.ms+=ms;e.n++;if(ms>e.max)e.max=ms}else r=x.fn.call(sim,dt,c);
  if(x.name==='units')sim._unitGridDirty=true;
  if(r===SKIP&&x.kind==='pre')skipFrom=x.depth}}finally{sim._inTick=false}}
/* ?perf=1 (performance-audit.js / worker host) turns on the opt-in system profile and perf sink. */
let globalProf=null,perfSink=null;function profileSystems(on=true){globalProf=on?(globalProf||{}):null;return globalProf}function takeSystemProfile(){const p=globalProf;if(p)globalProf={};return p}
function setPerfSink(s){perfSink=s||null}function getPerfSink(){return perfSink||(typeof window!=='undefined'?window.PerformanceAudit:null)}
Sim.prototype.profileSystems=function(on=true){this._sysProfile=on?(this._sysProfile||{}):null;return this._sysProfile};
Sim.prototype.systemNames=function(){return pipelineFor(this.constructor).map(x=>x.name)};
addSimLayer(Sim,'engine',{pre:[['engine.ended',Sim.prototype.sysEnded],['engine.clock',Sim.prototype.sysClock],['buildings',Sim.prototype.sysBuildings],['units',Sim.prototype.sysUnits],['collision',Sim.prototype.sysCollision],['deaths',Sim.prototype.sysDeaths],['cleanup',Sim.prototype.sysCleanup],['ai.turns',Sim.prototype.sysAITurns]]});
/* P4 4a - one command interface (src/commands/index.js, loaded as public/kingdom-commands.js). Computer players run in an AI phase
   (aiScope); there every player entry point (Commands.TYPES: order, construct, train, research, ...) is turned into a command
   {type, team, args} appended to s.commandQueue instead of running, and the AI gets the entry point's dry-run answer. The queue
   is applied at the start of the next step (drainCommands, before anything else in tick) with the same applyCommand the
   replay runner and the simulation worker use. The gate is installed lazily on the prototype of every class that is
   instantiated (new.target), because upper layers override the entry points and call super: only the outermost call may decide. */
const Commands=typeof module!=='undefined'&&module.exports?require('./kingdom-commands.js'):root.KingdomCommands;
const GATED=typeof Symbol==='function'?Symbol('commandGate'):'__commandGate';
function gateCommands(Ctor){const P=Ctor&&Ctor.prototype;if(!P||Object.prototype.hasOwnProperty.call(P,GATED))return;if(!Commands)throw Error('kingdom-commands.js must be loaded before engine.js');Object.defineProperty(P,GATED,{value:true});
 for(const name of Commands.TYPES){const inner=P[name];if(typeof inner!=='function')continue;Object.defineProperty(P,name,{configurable:true,writable:true,value:function(...args){return this._aiPhase>0?this.aiCommand(name,args):inner.apply(this,args)}})}
}
Sim.prototype.aiScope=function(fn){this._aiPhase++;try{return fn.call(this)}finally{this._aiPhase--}};
Sim.prototype.aiCommand=function(name,args){if(!Commands.AI_TYPES.includes(name))throw Error('AI phase: '+name+' is not a computer command');if(name==='train'&&this.aiTrainKind&&args[0])args=[args[0],this.aiTrainKind(args[0],args[1])];
 if(name==='order'&&this.aiPrepareOrder&&Array.isArray(args[0])){args=[this.aiPrepareOrder(args[0],args[1]||{}),...args.slice(1)];if(!args[0].length)return undefined}
 const team=Commands.teamOf(name,args),r=Commands.dryRun(this,name,team,args);if(r.ok&&name==='construct'&&this.aiPlacementSplits?.(args[0],args[1],args[2],team))return {error:'会堵住通道'};if(r.ok){(this.s.commandQueue??=[]).push(Commands.make(this,name,team,args));this.commandStats.queued++}return r.result};
/* Per-unit memory of the computer players (tactic tags, raid home, island crew, retask timers...): kept in s.aiUnits[id], never on
   the unit itself, so the AI phase changes nothing but AI memory and the command queue. Entries of dead units are pruned. */
Sim.prototype.aiUnit=function(u){const m=this.s.aiUnits??={};return m[u.id]??={}};
Sim.prototype.aiUnitOf=function(u){return this.s.aiUnits?.[u.id]};
Sim.prototype.aiPrepareOrder=function(units){return units};
Sim.prototype.aiPruneUnits=function(){const m=this.s.aiUnits;if(!m)return;for(const id of Object.keys(m))if(!this.byId(+id))delete m[id]};
Sim.prototype.drainCommands=function(){this._applyingAI=true;try{return Commands.drainCommands(this)}finally{this._applyingAI=false}};
const api={addSimLayer,registerSystem,SKIP,profileSystems,takeSystemProfile,setPerfSink,getPerfSink,Sim,defs:D,tech:TECH,map:MAP,ageNames,river,riverCenter:center,distance,townRules:TOWN_RULES};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.KingdomSim=api;
})(typeof window!=='undefined'?window:globalThis);
