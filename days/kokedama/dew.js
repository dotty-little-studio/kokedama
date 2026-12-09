import { Matrix4, Quaternion, Vector3 } from 'three/webgpu';
import { fitLeafContacts, sharpContact, address } from './leaf-contact.js';
import { createWater } from '../../shared/water/water.js';
import { toSun } from './window-light.js';
import {plantShakes, physics, capVolume, capRadius, waterTime } from './water-motion.js';
import { makeWetMoss } from './wet-moss.js';
import { waterReceivers } from './water-receivers.js';
import { plantLoad } from './water-load.js';

const point=()=>new Vector3();
// One chart address per contact. The smaller lateral leaves inherit the sampled
// lobe grid of their donor. The water uses the very same vertex as the lamina.
function leafSeat(parts,id,lobe,f,across,hanging=false) {
  const part=parts[id], attrs=part.geometry.attributes;
  const small=id>=6, widths=small?3:5;
  const rows=small?parts[id-6].lobeRows.map(n=>Math.ceil((n-1)/3)+1):part.lobeRows;
  const first=rows.slice(0,lobe).reduce((sum,n)=>sum+n,0), last=first+rows[lobe]-1;
  const row=hanging?last:first+Math.round(f*(rows[lobe]-1));
  const index=row*widths+Math.min(widths-1,across);
  const vertex=i=>point().fromBufferAttribute(attrs.position,i);
  const at=vertex(index),normal=point().fromBufferAttribute(attrs.normal,index).normalize();
  const mid=i=>vertex(i*widths+(widths-1)/2);
  const out=mid(Math.min(last,row+1)).sub(mid(Math.max(first,row-2))).normalize();
  const seat={kind:'leaf',leaf:id,lobe,at,normal,out,flex:attrs.flex.getX(index),hanging};
  if(hanging)return seat;
  // Travel across the actual lobe or along its midrib to the terminal tooth.
  const sample=i=>({at:vertex(i),normal:point().fromBufferAttribute(attrs.normal,i).normalize(),flex:attrs.flex.getX(i)});
  seat.edges=[];
  for(const end of [row*widths,row*widths+widths-1,last*widths+(widths-1)/2]){
    const chain=[sample(index)];
    if(end===index)continue;
    if(Math.floor(end/widths)===row){
      for(let i=index;i!==end;){i+=Math.sign(end-i);chain.push(sample(i));}
    }else{
      for(let j=row+1;j<=last;j++)chain.push(sample(j*widths+(widths-1)/2));
    }
    let length=0;
    for(let i=1;i<chain.length;i++){length+=chain[i-1].at.distanceTo(chain[i].at);chain[i].length=length;}
    if(length>.0001)seat.edges.push({chain,length});
  }
  // Downslope can point back toward the petiole as the plate rolls over.
  // The basal end of the central path is blade tissue, not a drip tip.
  if(row>first){
    const chain=[sample(index)];
    for(let j=row-1;j>=first;j--)chain.push(sample(j*widths+(widths-1)/2));
    let length=0;
    for(let i=1;i<chain.length;i++){length+=chain[i-1].at.distanceTo(chain[i].at);chain[i].length=length;}
    if(length>.0001)seat.edges.push({chain,length,basal:true});
  }
  // The real serrated outline limits the seated footprint. Measure distance
  // in the tangent plane so the width still holds on a steep folded lobe.
  for(const col of [0,widths-1])for(let i=first;i<last;i++){
    const a=vertex(i*widths+col).sub(at),b=vertex((i+1)*widths+col).sub(at);
    a.addScaledVector(normal,-a.dot(normal));b.addScaledVector(normal,-b.dot(normal)).sub(a);
    const t=Math.max(0,Math.min(1,-a.dot(b)/Math.max(1e-12,b.lengthSq())));
    seat.edge=Math.min(seat.edge??Infinity,a.addScaledVector(b,t).length());
  }
  return seat;
}

// Two distinct contact lines on the same wet midrib. The chart follows the
// existing blade vertices; gravity projected on its tangent sets the speed.
function ribContact(parts,leaf,lobe,f,volume,hysteresis) {
  const site=leafSeat(parts,leaf,lobe,f,2);
  const rib=site.edges.find(e=>!e.basal && e.chain.length>3);
  site.edges=[rib];site.rib=true;
  // The garnet collecting ribs are on the underside.
  if(leaf===0){site.normal.negate();for(const sample of rib.chain)sample.normal.negate();}
  site.hysteresis=hysteresis;
  site.mobility=.008;
  site.r=capRadius(volume*1e-9);site.volume=volume*1e-9;
  site.contactRadius=leaf===0&&lobe===5?.000125:.00030;
  return site;
}
// A maple has a palmate junction: rain on a high finger can run back to
// the petiole insertion and leave on a lower finger of the same blade.
function palmateContact(parts) {
  const leaf=0, upstream=1;
  const face=(lobe,f,basal)=>{
    const site=leafSeat(parts,leaf,lobe,f,2);
    const edge=site.edges.find(e=>Boolean(e.basal)===basal && e.chain.length>3);
    site.normal.negate();
    for(const node of edge.chain)node.normal.negate();
    site.edges=[edge];site.rib=true;
    site.hysteresis=basal?.0596:.045;site.contactRadius=.000125;site.mobility=.009;
    return site;
  };
  const site=face(upstream,.86,true);
  site.outlets=parts[leaf].lobeRows.flatMap((_,lobe)=>lobe===upstream?[]:[face(lobe,0,false)]);
  site.volume=3.0e-9;site.r=capRadius(site.volume);
  return site;
}
function lowStalk(parts,fraction) {
  const {position,normal,stalk}=parts[5].geometry.attributes;
  let first=0;while(stalk.getX(first)===0)first++;
  const index=first+9*Math.floor((position.count-first)/9*fraction);
  let low=index;
  for(let i=index+1;i<index+9;i++)if(position.getY(i)<position.getY(low))low=i;
  return {kind:'stalk',leaf:5,at:point().fromBufferAttribute(position,low),normal:point().fromBufferAttribute(normal,low).normalize(),flex:0,hanging:true};
}

function mossSeat(ball,x,z,height) {
  const ny=Math.sqrt(1-x*x-z*z),at=point();let best=-Infinity;
  // Read the packed XYZ once per shoot vertex. The normal, score and
  // selected vertex are the same as the optical/physics contact chart.
  for(const name of ['Cushion shoots','Arching moss']){
    const xyz=ball.getObjectByName(name).geometry.attributes.position.array;
    for(let i=0;i<xyz.length;i+=3){
      const X=xyz[i],Y=xyz[i+1],Z=xyz[i+2],along=X*x+Y*ny+Z*z;
      if(along<.85)continue;
      const score=height===undefined?along-24*(X*X+Y*Y+Z*Z-along*along):-((X-x)**2+(Y-height)**2+(Z-z)**2);
      if(score>best){best=score;at.set(X,Y,Z);}
    }
  }
  return {kind:'moss',at,normal:at.clone().normalize(),host:ball};
}

function twigSeat(tree,target) {
  const at=point(),normal=point(),p=point();
  let best=Infinity;
  for(const m of tree.children.slice(0,2))for(let i=0;i<m.geometry.attributes.position.count;i++){
    const g=m.geometry.attributes;
    if(g.normal.getY(i)>-.35)continue;
    p.fromBufferAttribute(g.position,i);
    const d=p.distanceToSquared(target);
    if(d<best){best=d;at.copy(p);normal.fromBufferAttribute(g.normal,i).normalize();}
  }
  return {kind:'twig',at,normal,host:tree};
}

// Adam Chernick, Tension 14/dew.tsx:47–51 and Cocoon 20/emerge/shell-dew.ts:41–69 (MIT).
// Each group of 24 has its own locations. Increasing the amount retains every previous bead.
// Finite drainage from the wetted underside of a vein or groove. Film flow
// per width is rho*g*sin(incline)*h³/(3*mu), in SI coordinates.
function groove(seat,contactRadius,fraction,microns){
  seat.contactRadius=contactRadius;
  const capacity=2*Math.PI*.072*contactRadius*.77/(998*9.81);
  seat.volume=capacity*fraction;
  seat.feedVolume=capacity*(1-fraction)*1.3;
  seat.flow=998*9.81*.68*.00075*(microns*1e-6)**3/.003;
  seat.r=Math.cbrt(3*seat.volume/(4*Math.PI))/.05;
}
function seats(maple,ball,cord,random,count) {
  const list=[];
  // [blade, lobe, distance along lobe, cross section, radius in scene units].
  const sites=[[2,2,.49,1,.014],[0,2,.53,3,.016],[1,3,.65,1,.012],[5,2,.49,3,.018],
    [3,3,.52,3,.012],[0,3,.72,1,.009],[4,3,.53,1,.010],[2,1,.88,2,.011],
    [6,2,.51,1,.007],[7,1,.56,1,.006],[3,0,.98,2,.029],[2,1,.99,2,.024]];
  // The six mobile and receiving caps start with finite rainwater volumes.
  // Their pinning forces differ between a wet midrib and a distal tooth.
  const wetRibs=new Map([
    [0,[3,3,.50,4,.146]], [7,[3,3,.84,3.3,.23]],
    [3,[1,1,.36,4,.064]], [5,[1,1,.73,3.3,.26]],
    [9,[0,5,.83,3.3,.18]]
  ]);
  const crest=[[-.34,.46],[.29,.47],[-.55,.29],[.55,.20],[.198,.663,.791],[-.18,-.52],[.48,-.41]];
  for(let set=0;list.length<count;set++){
    const add=(seat,oldRadius)=>{
      if(list.length>=count)return;
      const factor=seat.hanging?(seat.kind==='stalk'?.94:seat.leaf===2?.65:.66):seat.kind==='leaf'?1.31:1.04;
      seat.r=Math.min(oldRadius*factor,(seat.edge??Infinity)*.94);
      seat.volume=seat.hanging?4*Math.PI*(seat.r*.05)**3/3:capVolume(seat.r);
      list.push({...seat,id:list.length});
    };
    for(const [i,l,f,col,r] of sites){
      if(list.length>=count)break;
      if(list.length===8){list.push({...palmateContact(maple.parts),id:8});continue;}
      const rib=wetRibs.get(list.length);
      if(rib){
        list.push({...ribContact(maple.parts,...rib),id:list.length});
        continue;
      }
      const id=set && i>=6?6+(i-5)%3:i, donor=id>=6?id-6:id;
      const n=maple.parts[donor].lobeRows.length;
      const hanging=f>.95;
      const seat=leafSeat(maple.parts,id,(l+set)%n,hanging?f:f-set*.17,col,hanging);
      add(seat,r*(set ? .84 : 1));
      if(list.length%24===11 && hanging)groove(list.at(-1),.00014,.37156,42);
      if(!set && list.length===7){
        const margin=leafSeat(maple.parts,0,0,.99,2,true);Object.assign(list.at(-1),margin,{hanging:true});
        groove(list.at(-1),.000125,.50,40);
      }
      if(list.length%24===3 && !set){
        const inner=leafSeat(maple.parts,1,0,.99,2,true);
        Object.assign(list.at(-1),inner);
        groove(list.at(-1),.00013,.448,31);
      }
    }
    add(lowStalk(maple.parts,set ? .28 : .64),set ? .008 : .020);
    for(const [i,[x,z,height]] of crest.entries()){
      const r=.010+.009*random()**2+(i===1?.007:0);
      add(mossSeat(ball,set?-x:x,set?z-.095:z,set?undefined:height),r);
    }
    const twigTargets=[new Vector3(-.248,.73,-.19),new Vector3(-.47,.94,-.50)];
    for(const [j,p] of twigTargets.entries()){
      if(set){p.x-=.18;p.y+=j?.17:.31;p.z-=.22;}
      const seat=twigSeat(maple.tree,p);seat.hanging=true;
      add(seat,.011+.004*random());
      if(list.at(-1)?.host===maple.tree && list.at(-1).at===seat.at)groove(list.at(-1),.000155,j?.485:.83,j?31:26);
    }
    for(const y of [1.66,.79]){
      const angle=set?2.76:0.63,normal=new Vector3(Math.sin(angle),0,Math.cos(angle));
      const at=normal.clone().multiplyScalar(.006);at.y=y-cord.position.y-set*.20;
      add({kind:'cord',at,normal,host:cord},y>1?.014:.009);
    }
  }
  return list;
}

function dewCount(set) {
  const amount=Number(set.dew??1);
  return Math.round(24*Math.max(0,Math.min(2,Number.isFinite(amount)?amount:1)));
}

// Keep the camera shutter seekable across gestures. Only the water solver
// switches to hand time. A new season can then reuse the original GPU passes
// and the seats which have already passed the initial clearance check.
function plantClock() {
  let motor, restart, live=false, end=0, wall=0, elapsed=0, sample=0;
  return {
    physics:{...physics, waterMotion(drops,options) {
      // The seats are shared by successive runs. Avoid relocating a valid
      // seat just because the user happened to reset mid-swing.
      let seeded=false;
      function prepareSeeds(states) {
        if(seeded)return;
        options.prepareSeeds(states);
        seeded=true;
      }
      const start=()=>physics.waterMotion(drops,{...options,prepareSeeds,inputTime:()=>sample});
      motor=start();
      restart=()=>{ motor=start(); live=false; };
      return {
        update(t,pose) {
          if(live)sample=wall-Math.min(elapsed,Math.max(0,end-t));
          return motor.update(t,pose,live);
        },
        shake:()=>motor.shake(),
        reset:()=>motor.reset(),
        changedAt:t=>motor.changedAt(t),
        replay:input=>motor.replay(input)
      };
    }},
    frame(t,interactive) {
      if(!live && !interactive)return;
      const now=performance.now()/1000;
      elapsed=live ? now-wall : 0;
      end=t;wall=now;live=true;
    },
    reset(){ restart(); }
  };
}

export function makeDew(ctx,{maple,ball,cord,suspended,falling,camera,background,opening,optics}) {
  const count=dewCount(ctx.set);
  if(!count)return null;
  const drops=seats(maple,ball,cord,ctx.random,count);
  const rotation=new Quaternion(),turn=new Quaternion(),tipRotation=new Quaternion();
  const pos=point(), normal=point(), at=point(), n=point(), along=point(),axis=point();
  const baseAxis=point(),relative=point(),identity=new Quaternion();
  const poses=maple.poses, unloadedTips=poses.map(p=>p.tip.clone());
  // All contact vertices on a blade share its breathing phase for this pose.
  const phases=poses.map((_,id)=>id*1.21+.87),initialSines=phases.map(Math.sin);
  const breathTimes=new Float64Array(poses.length).fill(NaN),breath=new Float64Array(poses.length);
  function posePoint(id,local,flex,out){
    const {placement,base,tip}=poses[id],u=Math.min(1,flex);
    const time=ctx.uLoop.value;
    if(breathTimes[id]!==time){
      breathTimes[id]=time;
      breath[id]=(Math.sin(time*4*Math.PI+phases[id])-initialSines[id])*.019;
    }
    rotation.set(base.x+(tip.x-base.x)*u,base.y+(tip.y-base.y)*u,
      base.z+(tip.z-base.z)*u,base.w+(tip.w-base.w)*u).normalize();
    const dz=breath[id]*flex**1.6;
    out.copy(local);out.y+=.16*dz;out.z+=dz;out.applyQuaternion(rotation);
    out.x+=placement.x;out.y+=placement.y;out.z+=placement.z;return out.applyMatrix4(suspended.matrixWorld);
  }
  function anchor(d,edge,f,out,surfaceNormal){
    const flex=address(d,edge,f,at,n);
    if(d.leaf!==undefined){
      if(!poses[d.leaf].placement.w)return false;
      posePoint(d.leaf,at,flex,out);surfaceNormal.copy(n).applyQuaternion(rotation).transformDirection(suspended.matrixWorld);
    }else{
      out.copy(at).applyMatrix4(d.host.matrixWorld);surfaceNormal.copy(n).transformDirection(d.host.matrixWorld);
    }
    return true;
  }
  const stemDirections=falling.slots.map(s=>s.center.clone().normalize());
  function applyLoad(loads){
    contact?.newPose();
    for(let id=0;id<loads.length;id++){
      if(!loads[id]||!poses[id].placement.w)continue;
      const p=poses[id],v=p.tip;
      tipRotation.set(v.x,v.y,v.z,v.w);
      relative.copy(stemDirections[id]).applyQuaternion(tipRotation);
      baseAxis.set(0,-1,0).transformDirection(inverseSupport).cross(relative).normalize();
      const slot=falling.slots[id];
      const limit=slot.stage==='flight'?Math.min(.035,Math.max(0,slot.margin-.001)/slot.span):.035;
      turn.setFromAxisAngle(baseAxis,-Math.max(-limit,Math.min(limit,loads[id]*.0028)));
      tipRotation.premultiply(turn);
      if(slot.stage==='attached'){
        const angle=2*Math.acos(Math.min(1,Math.abs(tipRotation.w)));
        if(angle>slot.blade.pivot.userData.maxTurn)tipRotation.rotateTowards(identity,angle-slot.blade.pivot.userData.maxTurn);
      }
      v.copy(tipRotation);
    }
  }
  const inverseSupport=new Matrix4();
  // Build the contact index while WebGPU compiles the first frame. A direct seek can demand it sooner.
  let contact;
  const prepareContacts=()=>contact??=waterReceivers(maple,ball,cord,suspended,posePoint);
  // No released water is present in the opening pose. Index the moss after
  // that first presentation; a seek or a live shake can still demand it now.
  function warmContacts(){
    if(!globalThis.__art?.ready){requestAnimationFrame(warmContacts);return;}
    if(globalThis.requestIdleCallback)requestIdleCallback(prepareContacts,{timeout:800});
    else setTimeout(prepareContacts,0);
  }
  requestAnimationFrame(warmContacts);
  const wetMoss=makeWetMoss(ball,ctx.set.matte==='water');
  const beads=new Map();
  function retainedSeats(h){
    if(h.tipSeats)return h.tipSeats;
    const key=[...h.site.at.toArray(),h.footprint].map(x=>Math.round(x*1e5)).join(',');
    if(beads.has(key))return h.tipSeats=beads.get(key);
    const c=h.site.at,direction=c.clone().normalize(),x=point().set(1,0,0).cross(direction).normalize(),y=direction.clone().cross(x);
    const spots=[];
    for(let j=0;j<3;j++){
      const a=2.39996*j+.63;
      const target=c.clone().addScaledVector(x,h.footprint*.40*Math.cos(a)).addScaledVector(y,h.footprint*.40*Math.sin(a));
      const spacing=capRadius(h.volume*h.retained)*(Math.cbrt([.52,.31,.17][j])+.81)*1.15;
      const at=prepareContacts().nearestShoot(target,spots,spacing);
      spots.push({at,normal:at.clone().normalize(),host:ball,kind:'moss'});
    }
    if(beads.size>128)beads.clear();
    beads.set(key,spots);return h.tipSeats=spots;
  }
  // First-mode effective mass at equal areal density scales with the actual
  // lamina area. A small blade yields more to the same intercepted impulse.
  const areas=maple.parts.map(({geometry:g})=>{
    const {position:p,stalk}=g.attributes,idx=g.index.array;
    let area=0;
    for(let i=0;i<idx.length;i+=3){
      if(stalk.getX(idx[i]))continue;
      at.fromBufferAttribute(p,idx[i]);
      n.fromBufferAttribute(p,idx[i+1]).sub(at);along.fromBufferAttribute(p,idx[i+2]).sub(at);
      area+=n.cross(along).length()*.5;
    }
    return area;
  });
  const referenceArea=[...areas.slice(0,6)].sort((a,b)=>a-b)[3];
  const modalResponse=areas.map(area=>referenceArea/area);
  function relocate(d,original,attempt,v){
    if(d.kind==='leaf'){
      const rows=maple.parts[d.leaf<6?d.leaf:d.leaf-6].lobeRows;
      const l=(attempt+d.id)%rows.length;
      Object.assign(d,leafSeat(maple.parts,d.leaf,l,.32+.11*(attempt%5),d.leaf<6?2:1,d.hanging));
    }else if(d.kind==='twig'){
      const angle=attempt*2.39996;v.copy(original);v.x+=Math.sin(angle)*.045*attempt;
      v.y+=.032*attempt;v.z+=Math.cos(angle)*.032*attempt;Object.assign(d,twigSeat(maple.tree,v));
    }else if(d.kind==='moss'){
      const a=attempt*2.39996+d.id;const x=.57*Math.cos(a),z=.6*Math.sin(a);
      Object.assign(d,mossSeat(ball,x,z));
    }else if(d.kind==='cord')d.at.y=original.y+.05*attempt;
    else Object.assign(d,lowStalk(maple.parts,(attempt%9+1)/11));
    return true;
  }
  let epoch=0;
  function framePose(posePlant){
    let posedTime=NaN;
    return time=>{
      // The wet tip is the only part of the host changed by a water step.
      if(time===posedTime){
        for(let i=0;i<poses.length;i++)poses[i].tip.copy(unloadedTips[i]);
        return;
      }
      posedTime=time;
      ctx.uLoop.value=(((time+epoch)%10)+10)%10/10;posePlant(time);
      suspended.updateWorldMatrix(true,false);
      for(const host of [maple.tree,ball,cord])host.updateWorldMatrix(false,false);
      inverseSupport.copy(suspended.matrixWorld).invert();
      for(let i=0;i<poses.length;i++)unloadedTips[i].copy(poses[i].tip);
    };
  }
  const clock=plantClock();
  const water=createWater(ctx,{
    physics:clock.physics,drops,camera,optics,sharpContact,anchor,retainedSeats,relocate,framePose,
    light:{background,opening,toSun,revealPoint:[-1.90,.65,1.58],sunColor:[1,.838799,.672443],
      revealColor:[1,.82,.60],highlightColor:[1,.85,.63],irradiance:118,nearDistance:.048,farDistance:1.78},
    inputTime:()=>performance.now()/1000,
    applyLoad:plantLoad(applyLoad,modalResponse,waterTime),
    collide:(p,r,ignore)=>prepareContacts()(p,r,ignore?.leaf),
    shakeAt:plantShakes(Number(ctx.set.demo)===1),
    lowest:()=>camera.bottom,end:Math.max(...falling.slots.map(s=>s.start))+18,
    occluder(center){center.setFromMatrixPosition(ball.matrixWorld);return .79*ball.scale.y;},
    afterPose:(states,time)=>wetMoss.update(states,time)
  });
  // Follow the same contact vertex and flex as the blade shader. A cap
  // turns with the folded surface, a pendant keeps pointing down. Both
  // water passes read this same instance buffer before the GPU upload.
  const seat=point(),node=point(),offset=point(),folded=point();
  const world=new Quaternion(),delta=new Quaternion(),inverse=new Quaternion();
  const lensMatrix=new Matrix4(),scale=point();
  function grow(ids,charts) {
    const mesh=water.mesh, centers=mesh.geometry.getAttribute('waterCenter');
    suspended.getWorldQuaternion(world);
    for(const [i,lens] of mesh.userData.liquid.entries()){
      const drop=drops[lens.id],id=drop.leaf;
      if(!ids.includes(id))continue;
      const {origin,side,positive,negative}=charts[id];
      const size=poses[id].placement.w;
      if(size===1)continue;
      node.copy(maple.parts[id].pivot.position).applyMatrix4(suspended.matrixWorld);
      posePoint(id,drop.at,drop.flex,seat);
      offset.subVectors(lens.p,seat);
      delta.identity();
      if(drop.kind==='leaf'){
        folded.subVectors(drop.at,origin);
        const hinge=folded.dot(side)>0?positive:negative;
        posePoint(id,folded.applyQuaternion(hinge).add(origin),drop.flex,seat);
        if(!drop.hanging){
          inverse.copy(world).multiply(rotation);
          delta.copy(inverse).multiply(hinge).multiply(inverse.invert());
          offset.applyQuaternion(delta);
        }
      }
      seat.add(offset).sub(node).multiplyScalar(size).add(node);
      lensMatrix.makeRotationFromQuaternion(delta).multiply(lens.matrix)
        .scale(scale.setScalar(size)).setPosition(seat);
      mesh.setMatrixAt(i,lensMatrix);
      centers.setXYZ(i,seat.x,seat.y,seat.z);
    }
  }
  return {
    ...water,grow,reset:clock.reset,fit:fitLeafContacts(maple,posePoint,water),
    update(time,pose,interactive,offset) {
      epoch=offset;
      clock.frame(time,interactive);
      water.update(time,pose);
    }
  };
}
