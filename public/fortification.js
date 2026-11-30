/* Continuous fortification placement, shared by offline and authoritative online simulation. */
((root)=>{'use strict';const K=typeof module!=='undefined'&&module.exports?require('./siege.js'):root.KingdomSim,Base=K.Sim,D=K.defs;
D.gatevertical={...D.gate,name:'石城门 · 纵向',vertical:true,description:'纵向城门，衔接纵向城墙；己方和盟友可穿行'};
/* A tapped gate (no drag) turns to match the team's wall at or next to the snapped cell, so the single merged gate button
   can close both horizontal and vertical walls. `walls` is optional (same team's buildings); without it the old rule holds. */
function gateTurn(a,walls){const x=Math.round(a.x/96)*96,y=Math.round(a.y/96)*96;let h=0,v=0;for(const w of walls||[]){const d=D[w.kind];if(!d?.wall||d.gate||w.hp<=0)continue;const dx=w.x-x,dy=w.y-y;if(Math.hypot(dx,dy)<20)return !!d.vertical;if(Math.abs(dx)<5&&Math.abs(Math.abs(dy)-96)<5)v++;if(Math.abs(dy)<5&&Math.abs(Math.abs(dx)-96)<5)h++}return v>h?true:h>v?false:null}
function wallPlan(kind,a,b=a,walls=null){if(!D[kind]?.wall)return[];const dx=b.x-a.x,dy=b.y-a.y,turn=D[kind].gate&&Math.hypot(dx,dy)<=48&&walls?gateTurn(a,walls):null,vertical=turn!==null?turn:Math.hypot(dx,dy)>48?Math.abs(dy)>Math.abs(dx):!!D[kind].vertical,gate=!!D[kind].gate,k=gate?(vertical?'gatevertical':'gate'):(vertical?'wallvertical':'wall'),x=Math.round(a.x/96)*96,y=Math.round(a.y/96)*96,length=vertical?dy:dx,n=gate?1:Math.min(24,Math.max(1,Math.round(Math.abs(length)/96)+1)),sign=length<0?-1:1;return Array.from({length:n},(_,i)=>({kind:k,x:x+(vertical?0:i*96*sign),y:y+(vertical?i*96*sign:0)}))}
function wallRects(b,walls){const d=D[b.kind],v=!!d.vertical,parts=[{x:b.x,y:b.y,rx:v?12:48,ry:v?48:12}];if(d.gate)return parts;for(const n of walls){if(n===b||n.hp<=0||n.team!==b.team)continue;const dx=n.x-b.x,dy=n.y-b.y;if(v&&Math.abs(dy)<5&&Math.abs(Math.abs(dx)-96)<5&&(!D[n.kind].gate||!D[n.kind].vertical))parts.push({x:b.x+Math.sign(dx)*24,y:b.y,rx:24,ry:12});if(!v&&Math.abs(dx)<5&&Math.abs(Math.abs(dy)-96)<5&&(!D[n.kind].gate||D[n.kind].vertical))parts.push({x:b.x,y:b.y+Math.sign(dy)*24,rx:12,ry:24})}return parts}
function wallCrosses(a,b,r,pad=15){const minX=r.x-r.rx-pad,maxX=r.x+r.rx+pad,minY=r.y-r.ry-pad,maxY=r.y+r.ry+pad,inside=p=>p.x>minX&&p.x<maxX&&p.y>minY&&p.y<maxY;if(inside(a))return false;let lo=0,hi=1;for(const [start,delta,min,max]of [[a.x,b.x-a.x,minX,maxX],[a.y,b.y-a.y,minY,maxY]]){if(Math.abs(delta)<1e-9){if(start<=min||start>=max)return false;continue}let t0=(min-start)/delta,t1=(max-start)/delta;if(t0>t1)[t0,t1]=[t1,t0];lo=Math.max(lo,t0);hi=Math.min(hi,t1);if(lo>=hi)return false}return hi>0&&lo<1}
class Fortification extends Base{
 add(...args){const e=super.add(...args);if(D[e.kind]?.wall){this._wallParts=null;this.grid=this.seaGrid=null;this._gateGrids=null}return e}
 /* v44: the wall buildings of the current buildings array (rebuilt when the array is replaced or grows; kinds never change), so per-step blocked/walk tests skip non-wall buildings without scanning them */
 wallList(){const B=this.s.buildings,c=this._wallList;if(c&&c.b===B&&c.n===B.length)return c.list;const list=B.filter(b=>D[b.kind]?.wall);this._wallList={b:B,n:B.length,list};return list}
 refreshWalls(){if(this._wallCheckedAt===this.s.time&&this._wallParts)return;this._wallCheckedAt=this.s.time;const walls=this.s.buildings.filter(b=>b.hp>0&&D[b.kind]?.wall),sig=walls.map(b=>[b.id,b.kind,b.x,b.y,b.team].join(',')).join(';');if(this._wallSignature!==sig||!this._wallParts){const changed=this._wallSignature!==undefined&&this._wallSignature!==sig;this._wallSignature=sig;this._wallParts=new Map(walls.map(b=>[b.id,wallRects(b,walls)]));if(changed){this.grid=this.seaGrid=null;this._gateGrids=null}}}
 blocked(x,y,u=null){if(super.blocked(x,y,u))return true;if(this.air?.(u))return false;if(!this._wallParts)this.refreshWalls();for(const b of this.wallList()){if(b.hp<=0||!D[b.kind]?.wall||D[b.kind].gate&&u&&this.allied(b.team,u.team))continue;for(const r of this._wallParts.get(b.id)||[])if(Math.abs(x-r.x)<r.rx+15&&Math.abs(y-r.y)<r.ry+15)return true}return false}
 walk(u,p,stop,dt){const wl=this.wallList();if(!wl.length){
   /* P5-2: flat interior-free walk fast-path — bypasses the 5-layer walk inheritance chain (fortification -> workWalk ->
      siege.walk -> siege.navigate -> engine.walk) for open-field land units stepping along an active path with no repath,
      no walls, no stall, and interior-free start/end cells. Preserves bit-identical IEEE-754 stepping and drift updates. */
   const path=u.path,pb=this._pathBudget;
   if(path&&path.length>0&&(u.repath>dt||(pb&&pb.time===this.s.time&&pb.n>=18))){
    const d=D[u.kind],pk=p.kind,pd=pk?D[pk]:null;
    if(d&&d.domain!=='air'&&d.domain!=='sea'&&u.kind!=='ant'&&u.kind!=='carrier'&&(!pd||(!pd.building&&!pd.monster&&pd.domain!=='sea'&&!d.minRange))&&(!this.pathFailures||!this.pathFailures.size||!this.pathFailures.has(u.id))&&(!this.walkStall||!this.walkStall.size||!this.walkStall.has(u.id))){
     const tdx=u.x-p.x,tdy=u.y-p.y;
     if(tdx*tdx+tdy*tdy>stop*stop){
      const fc=this.terrainClassReady?.(false);
      if(fc){
       const ox=u.x,oy=u.y,cx0=Math.floor(ox/48),cy0=Math.floor(oy/48),cols=fc.cols,rows=fc.rows;
       if(cx0>=0&&cy0>=0&&cx0<cols&&cy0<rows&&fc.cells[cy0*cols+cx0]===0){
        const bg=this.buildingGrid();
        if(!bg.at(ox,oy)){
         const wp=path[0],wdx=wp.x-ox,wdy=wp.y-oy,wd=Math.hypot(wdx,wdy),step=this.stat(u,'speed')*dt;
         let nx,ny,shifted=false;
         if(wd<=step+1){nx=wp.x;ny=wp.y;shifted=true}else{nx=ox+wdx/wd*step;ny=oy+wdy/wd*step}
         const cx1=Math.floor(nx/48),cy1=Math.floor(ny/48);
         let clear=(cx1===cx0&&cy1===cy0);
         if(!clear&&cx1>=0&&cy1>=0&&cx1<cols&&cy1<rows){
          const x0=cx0<cx1?cx0:cx1,x1=cx0<cx1?cx1:cx0,y0=cy0<cy1?cy0:cy1,y1=cy0<cy1?cy1:cy0;
          clear=true;for(let cy=y0;cy<=y1&&clear;cy++){const off=cy*cols;for(let cx=x0;cx<=x1;cx++)if(fc.cells[off+cx]!==0){clear=false;break}}
          if(clear){let bx0=Math.floor(ox/192),by0=Math.floor(oy/192),bx1=Math.floor(nx/192),by1=Math.floor(ny/192);if(bx0!==bx1||by0!==by1){if(bx1<bx0){const t=bx0;bx0=bx1;bx1=t}if(by1<by0){const t=by0;by0=by1;by1=t}for(let by=by0;by<=by1&&clear;by++)for(let bx=bx0;bx<=bx1;bx++)if(bg.at(bx*192+96,by*192+96)){clear=false;break}}}
         }
         if(clear){
          const mdx=nx-ox,mdy=ny-oy,minM=Math.max(.15,step*.08),drift=u.drift,now=this.s.time;
          const pinned=!!(drift&&now-drift[2]<=2&&(ox-drift[0])*(ox-drift[0])+(oy-drift[1])*(oy-drift[1])<144&&now-drift[2]>=1.5-1e-6);
          if(!pinned&&mdx*mdx+mdy*mdy>=minM*minM){
           u.repath=(u.repath||0)-dt;u.x=nx;u.y=ny;
           if(shifted){path.shift();const ot=u.order?.type;if(!path.length&&(ot==='move'||ot==='advance'))return true}else u.facing=wdx>0?1:-1;
           if(!drift||now-drift[2]>2||(ox-drift[0])*(ox-drift[0])+(oy-drift[1])*(oy-drift[1])>=144){const rx=Math.round(ox),ry=Math.round(oy),rt=Math.round(now*100)/100;if(drift){drift[0]=rx;drift[1]=ry;drift[2]=rt}else u.drift=[rx,ry,rt]}
           return false;
          }
         }
        }
       }
      }
     }
    }
   }
   return this.workWalk(u,p,stop,dt)}
  this.refreshWalls();const bx=u.x,by=u.y,result=this.workWalk(u,p,stop,dt);if(this.air?.(u)||u.x===bx&&u.y===by)return result;const before={x:bx,y:by};for(const b of wl){if(b.hp<=0||!D[b.kind]?.wall||D[b.kind].gate&&this.allied(b.team,u.team))continue;for(const r of this._wallParts.get(b.id)||[])if(wallCrosses(before,u,r,Math.max(15,Math.min(26,D[u.kind].r||15)))){u.x=bx;u.y=by;u.path=[];u.repath=0;return false}}return result}

 workWalk(u,p,stop,dt){if(u.order?.type!=='build'||!D[p.kind]?.wall)return super.walk(u,p,stop,dt);if(Math.hypot(u.x-p.x,u.y-p.y)<=stop){u.path=[];return true}let a=u._buildApproach;if(a?.id!==p.id||this.blocked(a.x,a.y,u)){const choices=[];for(let y=-2;y<=2;y++)for(let x=-2;x<=2;x++){const q={x:Math.floor(p.x/48)*48+24+x*48,y:Math.floor(p.y/48)*48+24+y*48};if(Math.hypot(q.x-p.x,q.y-p.y)<=stop-2&&!this.blocked(q.x,q.y,u))choices.push(q)}choices.sort((a,b)=>Math.hypot(a.x-u.x,a.y-u.y)-Math.hypot(b.x-u.x,b.y-u.y));a=choices.find(q=>this.findPath(u,q.x,q.y).length);if(!a)return false;u._buildApproach={...a,id:p.id};u.path=[]}return super.walk(u,a,3,dt)&&Math.hypot(u.x-p.x,u.y-p.y)<=stop}
 replacement(kind,x,y,team){if(!D[kind]?.gate)return null;return this.s.buildings.find(b=>b.team===team&&D[b.kind]?.wall&&!D[b.kind].gate&&!!D[b.kind].vertical===!!D[kind].vertical&&Math.hypot(b.x-x,b.y-y)<20)}
 placementError(kind,x,y,team=0){const old=this.replacement(kind,x,y,team);if(!old)return super.placementError(kind,x,y,team);const buildings=this.s.buildings;this.s.buildings=buildings.filter(b=>b!==old);try{return super.placementError(kind,x,y,team)}finally{this.s.buildings=buildings}}
 construct(kind,x,y,workers,team=0){if(!D[kind]?.wall)return super.construct(kind,x,y,workers,team);const error=this.placementError(kind,x,y,team);if(error)return{error};const old=this.replacement(kind,x,y,team),prior=workers.map(u=>({u,order:u.order,path:u.path,queue:[...(u.buildQueue||[])]}));if(old)this.s.buildings=this.s.buildings.filter(b=>b!==old);this._wallConstructing=true;let r;try{r=super.construct(kind,x,y,workers,team)}finally{this._wallConstructing=false}if(r.error&&old)this.s.buildings.push(old);if(r.building){for(const {u,order,path,queue}of prior){const site=this.byId(order?.id);if(order?.type==='build'&&site&&!site.complete&&site.id!==r.building.id){u.order=order;u.path=path;u.buildQueue=[...new Set([...queue,r.building.id])]}else u.buildQueue=queue.filter(id=>this.byId(id)&&!this.byId(id).complete)}this.grid=this.seaGrid=null;this._gateGrids=null}return r}
 constructLine(kind,a,b,workers,team=0){const plan=wallPlan(kind,a,b,this.s.buildings.filter(e=>e.team===team));let count=0,error='';for(const p of plan){const existing=this.s.buildings.find(e=>e.team===team&&D[e.kind]?.wall&&Math.hypot(e.x-p.x,e.y-p.y)<20);if(existing&&!D[p.kind].gate)continue;const result=this.construct(p.kind,p.x,p.y,workers,team);if(result.error){error=result.error;break}count++}return{count,error,planned:plan.length}}
 order(units,cmd){if(!this._wallConstructing&&cmd.type!=='build')for(const u of units)delete u.buildQueue;return super.order(units,cmd)}
 /* P4 4b: this layer's per-step work runs as named systems of the simulation pipeline (engine.js addSimLayer), not a tick override. */
 sysWalls(dt,c){this.refreshWalls();}
 sysGates(dt,c){if(this.s.ended)return;for(const b of this.s.buildings){if(!D[b.kind]?.gate||!b.complete)continue;const target=this.s.units.some(u=>u.hp>0&&!u.embarkedOn&&!this.air(u)&&this.allied(b.team,u.team)&&Math.hypot(u.x-b.x,u.y-b.y)<115)?1:0,was=b.gateOpen||0;b.gateOpen=Math.max(0,Math.min(1,was+(target?1:-1)*dt*1.5));if((was===0&&b.gateOpen>0)||(was===1&&b.gateOpen<1))this.emit('sound',{kind:'gateMove',x:b.x,y:b.y})}for(const u of this.s.units){if(!this.builder(u)||!u.buildQueue?.length||u.embarkedOn)continue;if(u.order?.type==='build'){const site=this.byId(u.order.id);if(site&&!site.complete)continue}if(u.order&&u.order.type!=='build'){delete u.buildQueue;continue}let site;while(u.buildQueue.length&&!site){const candidate=this.byId(u.buildQueue.shift());if(candidate&&candidate.team===u.team&&!candidate.complete)site=candidate}if(site)this.order([u],{type:'build',id:site.id})}}
}
K.addSimLayer(Fortification,'fortification',{pre:[['walls',Fortification.prototype.sysWalls]],post:[['gates+buildQueue',Fortification.prototype.sysGates]]});
const api={...K,Sim:Fortification,wallPlan,wallRects,wallCrosses};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.KingdomSim=api;
})(typeof window==='undefined'?globalThis:window);
