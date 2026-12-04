import { Vector3 } from 'three/webgpu';

import {contactGeometry} from './contact.js';
import {impactModel,impactAt} from './impact.js';

export function waterPhysics({metres,gravity=9.81,gravityDirection=[0,-1,0],sceneGravity=gravity/metres,waterTime=Math.sqrt(sceneGravity*metres/gravity),material,materialFor=()=>material}){
  if(!(metres>0 && gravity>0 && sceneGravity>0 && waterTime>0))throw RangeError('Positive water scale and time required');
  const segments=material.segments??16;
  const makeImpact=impactModel(metres,waterTime,materialFor);
  // Froude conversion at the existing model length. Physical water retains its
  // measured Bond and Ohnesorge numbers, including the accepted contact shapes.
  const rho=998, gamma=.072;

  const k=waterTime, ticksPerSecond=240, dt=1/ticksPerSecond;
  const down=new Vector3(...gravityDirection).normalize();
  const {envelope,setEnvelope,touching}=contactGeometry(material.contactAngle,segments,down);
  if(!down.lengthSq())throw RangeError('Water gravity needs a direction');
  const V=()=>new Vector3(), clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
  const radius=v=>Math.cbrt(3*v/(4*Math.PI))/metres;
  const hydTime=r=>Math.sqrt(rho*(r*metres)**3/gamma);
  const gScreen=sceneGravity;
  const capRatio=Math.tan(material.contactAngle*Math.PI/360);
  const capVolume=r=>Math.PI*(r*metres)**3*capRatio*(3+capRatio**2)/6;
  const capRadius=v=>Math.cbrt(6*v/(Math.PI*capRatio*(3+capRatio**2)))/metres;
  const realAcceleration=metres/k**2;

  function initialState(d){
    return {seat:d,main:d.volume,feed:d.feedVolume??0,flow:d.flow??0,marks:[],events:[],hit:null,stage:d.promoteVolume?'nucleus':d.hanging?'pendant':'pinned',age:0,slide:0,edge:null,
      prev:V(),vel:V(),acc:V(),axis:down.clone(),axisRate:V(),from:V(),speed:V(),residue:0,
      receiver:null,contact:null,deposits:[],impact:0,unload:-Infinity,primed:0,slideStart:null,looseAt:null,peak:0};
  }
  function copyState(s){
    return {...s,prev:s.prev.clone(),vel:s.vel.clone(),acc:s.acc.clone(),axis:s.axis.clone(),
      axisRate:s.axisRate.clone(),from:s.from.clone(),speed:s.speed.clone()};
  }

  // All solver coordinates are scene units. The material and constitutive laws
  // use SI units. Only this boundary converts presentation time to physical time.
  function waterMotion(drops,{surfaces,prepareSeeds,anchor,collide,applyLoad=()=>{},lowest,end,shakeAt=()=>false,shutter=false,inputTime,surfaceStep,collectFilm,joinSite}){
    const foot=V(),support=V(),n=V(),move=V(),accel=V(),eff=V(),tangent=V(),worldEdge=V(),dir=V(),trial=V();
    const snapshots=new Map(), recent=[];
    let states=drops.map(initialState),tick=0,live=false,lastReal=0,now=0;
    let pendingShake=false, inputRevision, inputLog;
    let replayShakes=new Set();
    const clone=()=>states.map(copyState);
    const before=V();
    const loadSupports=time=>applyLoad(states,time);
    function drift(s,delta){
      const r=radius(s.main)*metres,air=1.20,realV=s.speed.length()*metres/k;
      const re=2*r*realV/1.51e-5;
      const cd=re<1000?24/Math.max(.01,re)*(1+.15*re**.687):.44;
      s.speed.multiplyScalar(1/(1+3*air*cd*realV*k*delta/(8*r*rho)));
      s.from.addScaledVector(s.speed,delta).addScaledVector(down,.5*gScreen*delta*delta);
      s.speed.addScaledVector(down,gScreen*delta);
    }
    const hitNormal=V(),impactFoot=V(),lastFoot=V(),relative=V(),direction=V();
    function land(s,site,time,velocity,normalSpeed,wick=false,incoming=s.main){
      let wet=0;
      if(materialFor(site).porous){
        for(const other of states){
          for(const h of other.marks)if(materialFor(h.site).porous){
            const d=site.at.distanceTo(h.site.at);
            wet=Math.min(1,wet+Math.max(0,1-d/(h.footprint*1.5)));
          }

        }
      }
      s.events=[...s.events,{t:time,type:wick?'wick':'landing',receiver:site.kind,leaf:site.leaf,volume:s.main*1e9}];
      const hit=makeImpact(site,time,s.main,velocity,normalSpeed,wet,wick,incoming);
      s.hit=hit;s.marks=[...s.marks,hit];
      s.receiver=site;s.contact=site;s.age=0;s.stage='landed';
      s.edge=null;s.slide=0;s.primed=0;s.acc.set(0,0,0);s.unload=-Infinity;
      s.impact=materialFor(site).mobile?Infinity:hit.uptake;
    }
    const bodies=[],targetPos=V();
    function supply(s,key,time){
      const h=s.hit;if(key<1000||!h)return 0;
      const fraction=1-impactAt(h,time-h.t).liquid;
      return s.main*fraction*(key===1004?.1:h.retained*[.52,.31,.17][key-1000]);
    }
    function drainLinks(time){
      // A contacted moss meniscus has one mouth for the remaining wetting
      // front, even if the discrete shoot positions coincide exactly.
      for(const s of states)if(s.sent)for(const [index,link] of Object.entries(s.sent)){
        const key=Number(index);if(key<1000||link.hit!==s.hit)continue;
        const amount=supply(s,key,time),delta=amount-link.last;
        if(delta<=0)continue;
        let target=states[link.id],part=link.part,hops=0;
        while(target.sent?.[part]&&hops++<states.length){
          const next=target.sent[part];target=states[next.id];part=next.part;
        }
        if(part===0)target.main+=delta;
        else target.adjustments={...target.adjustments,[part]:(target.adjustments?.[part]??0)+delta};
        s.sent={...s.sent,[key]:{...link,last:amount}};
      }
    }
    function retire(b,target,time){
      const s=b.owner;
      if(b.part===0){s.main=0;s.stage='merged';s.unload=-Infinity;s.feed=0;}
      else {
        const key=b.part;
        const binding={id:target.owner.seat.id,part:target.part,hit:s.hit,last:supply(s,key,time)};
        s.sent={...s.sent,[key]:binding};
      }
    }
    function unite(a,b,time){
      // Keep the pinned contact. For two attached drops the larger footprint
      // wins the receding-contact competition; air/air conserves momentum.
      const free=b=>b.part===0&&b.owner.stage==='falling';
      if(free(a)&&!free(b) || free(a)===free(b)&&a.volume<b.volume)[a,b]=[b,a];
      const host=a.owner,other=b.owner,va=a.volume,vb=b.volume,total=va+vb;
      const r=radius(total),tau=hydTime(r)/k;
      const join={time,donorAxis:b.axis.clone(),donorVolume:vb,donorWide:b.wide,donorLong:b.long,donorShape:b.shape,from:other.seat.id,volumes:[va*1e9,vb*1e9],fraction:vb/total,
        offset:V().subVectors(b.p,a.p),bridge:tau,period:2*Math.PI*tau/Math.sqrt(8),
        settle:12*tau,exponent:a.shape<=0&&b.shape<=0?2/3:.5};
      const contactSpeed=materialFor(a.site).contactLineSpeed;
      if(joinSite && contactSpeed && a.part===0 && b.part===0 &&
          [host,other].every(s=>s.stage==='pinned'||s.stage==='slide')){
        const from=a.p.clone().addScaledVector(a.axis,-a.long);
        const to=b.p.clone().addScaledVector(b.axis,-b.long);
        const offset=to.clone().sub(from),distance=offset.length();
        const centroid=from.clone().lerp(to,vb/total);
        const site=joinSite(centroid,host.contact??host.seat);
        const normal=V();anchor(site,null,0,foot,normal);
        const dir=offset.addScaledVector(normal,-normal.dot(offset)).normalize();
        // Support of each old footprint along the centre-to-centre direction.
        const reach=body=>body.shape<0?Math.hypot(body.u.dot(dir)*body.wide,body.v.dot(dir)*body.ry):body.wide;
        if(host.stage==='slide' && vb/va<=materialFor(a.site).pickupVolumeRatio){
          // Ito et al., ICMF 2025: an offset, smaller bead perturbs the
          // advancing edge. The inertial core takes time to follow its new mass centre.
          const speed=Math.max(host.flowSpeed??0,contactSpeed);
          const previous=host.join?.pickup?host.join.pickup.previous:host.join;
          const tauEdge=.42*b.wide*metres/(speed*k);
          const ux=dir.dot(a.u)/a.wide,uy=dir.dot(a.v)/a.ry,invR=Math.hypot(ux,uy);
          join.pickup={dx:ux/invR,dy:uy/invR,amplitude:Math.max(0,(distance+reach(b))*invR-1),
            width:clamp(.10+1.90*b.wide*invR,.27,.93),shape:a.shape,
            base:a.footprint?.slice(0,4),tauEdge,previous,
            historyDistance:(host.join?.pickup?.historyDistance??0)+(host.joinDistance??0),
            recoil:from.clone().sub(site.at)};
          join.bridge=hydTime(radius(vb))/k;
          join.settle=Math.log(100)*tauEdge;
        }
        join.footprint={dir, ahead:distance*va/total+reach(b), behind:Math.max(reach(a)+distance*vb/total,reach(b)-distance*va/total),
          donorRadius:b.wide, recede:contactSpeed/(capRadius(total)*metres), anchor:site.at,
          hostFoot:from, donorFoot:to, hostExtent:[a.wide,a.ry,a.long,a.shape], donorExtent:[b.wide,b.ry,b.long,b.shape]};
        // An advecting contact renews a donor radius of wall in R/U. Integrate
        // actual slide distance below; no prescribed timer starts a slide.
        host.joinDistance=0;
        host.contact=site;host.edge=host.stage==='slide'?site.edges[0]:null;
        host.slide=0;host.primed=0;host.vel.set(0,0,0);host.acc.set(0,0,0);
        const slope=Math.sqrt(1-normal.dot(down)**2);
        const retention=gamma*2*capRadius(total)*metres*materialFor(site).hysteresis/(rho*total);
        const speed=gravity*slope>retention || host.stage==='slide'
          ? (site.mobility??materialFor(site).mobility)*Math.max(0,gravity*slope-.68*retention):0;
        if(!join.pickup)join.settle=Math.log(100)/(k*(join.footprint.recede+speed/(metres*b.wide)));
      }
      // An incoming free surface can meet a perched bead before its centre
      // reaches the solid. Deposit its momentum and all liquid at that seat.
      if(free(b)&&a.shape<=0&&(a.part!==0||['landed','pinned','slide','wicked'].includes(host.stage))&&materialFor(a.site).catches){
        const speed=other.speed.length()*metres/k;
        anchor(a.site,null,0,impactFoot,hitNormal);
        const normalSpeed=Math.abs(other.speed.dot(hitNormal))*metres/k;
        retire(a,b,time);other.main=total;land(other,a.site,time,speed,normalSpeed,false,vb);
        other.join={...join,from:host.seat.id};
        other.events=[...other.events,{t:time,type:'union',from:host.seat.id,receiver:a.site.kind,parts:[a.part,b.part],volumes:join.volumes,bridge:join.bridge,settle:join.settle}];return;
      }
      if(free(a)&&free(b)){
        host.speed.multiplyScalar(va/total).addScaledVector(other.speed,vb/total);
        host.from.multiplyScalar(va/total).addScaledVector(other.from,vb/total);
      }
      if(a.part===0){
        host.main+=vb;
        // A nonzero wet film reservoir is independent of the visible body.
        if(b.part===0 && other.feed>0){host.feed+=other.feed;host.flow+=other.flow;}
        if(host.stage==='landed'&&!materialFor(host.hit.site).mobile){
          const h=host.hit;land(host,h.site,time,h.speed,h.normalSpeed,h.wick);
        }
      }else host.adjustments={...host.adjustments,[a.part]:(host.adjustments?.[a.part]??0)+vb};
      host.join={...join,part:a.part};
      host.events=[...host.events,{t:time,type:'union',from:other.seat.id,receiver:free(a)?'air':a.site.kind,parts:[a.part,b.part],volumes:join.volumes,bridge:join.bridge,settle:join.settle}];
      retire(b,a,time);
    }
    function connected(a,b){
      return a.owner===b.owner&&a.part===b.part;
    }
    // Keep the last canonical pose outside the snapshots. Rebuild it when
    // seeking backwards. Test relative motion: both supporting leaves can
    // cross in one fixed tick without touching at either endpoint.
    const prior=new Map(),wa=envelope(),wb=envelope(),gap=V(),change=V();
    let priorTime=-Infinity;
    const keyOf=b=>(b.piece+8)*drops.length+b.owner.seat.id;
    function remember(time){
      for(const b of bodies){
        const key=keyOf(b);let p=prior.get(key);
        if(!p){p=envelope();prior.set(key,p);}
        // The swept test interpolates the old centre, axis and sizes only.
        // Its radial bound was already computed for this exact optical pose.
        p.p.copy(b.p);p.axis.copy(b.axis);p.time=time;p.bound=b.bound;
        p.shape=b.shape;p.wide=b.wide;p.ry=b.ry;p.long=b.long;
      }
      priorTime=time;
    }
    function between(out,old,current,u){
      out.p.lerpVectors(old.p,current.p,u);out.axis.lerpVectors(old.axis,current.axis,u).normalize();
      out.wide=old.wide+(current.wide-old.wide)*u;out.long=old.long+(current.long-old.long)*u;
      const ry=old.ry+(current.ry-old.ry)*u;
      return setEnvelope(out,out.p,out.axis,out.wide,out.long,current.shape,ry,current.footprint);
    }
    function crossed(a,b){
      const x=a.previous,y=b.previous;
      if(!x||!y||a.shape!==x.shape||b.shape!==y.shape)return false;
      gap.subVectors(x.p,y.p);change.subVectors(a.p,b.p).sub(gap);
      const speed2=change.lengthSq();if(speed2<1e-10)return false;
      const reach=Math.max(x.bound,a.bound)+Math.max(y.bound,b.bound);
      if(Math.abs(gap.x)>reach+Math.abs(change.x)||Math.abs(gap.y)>reach+Math.abs(change.y)||Math.abs(gap.z)>reach+Math.abs(change.z))return false;
      const u=-gap.dot(change)/speed2;
      if(u<=0||u>=1)return false;
      const radius=Math.max(x.bound,a.bound)+Math.max(y.bound,b.bound);
      if(gap.addScaledVector(change,u).lengthSq()>radius*radius)return false;
      const extent=Math.min(1,radius/Math.sqrt(speed2)),lo=Math.max(0,u-extent),hi=Math.min(1,u+extent);
      const steps=Math.min(32,Math.max(2,Math.ceil((hi-lo)*Math.sqrt(speed2)/Math.max(.001,Math.min(a.bound,b.bound)*.4))));
      for(let k=0;k<=steps;k++){
        const f=lo+(hi-lo)*k/steps;
        if(touching(between(wa,x,a,f),between(wb,y,b,f)))return true;
      }
      return touching(between(wa,x,a,u),between(wb,y,b,u));
    }
    function resolve(time){
      // Rebuild after each union: the new volume may touch a third body.
      for(let pass=0;pass<drops.length*3;pass++){
        surfaces(states,time,0,bodies);let merged=false;
        for(const b of bodies){
          const prev=prior.get(keyOf(b));b.previous=pass===0&&prev?.time===priorTime?prev:null;
          const old=b.previous??b,range=Math.max(old.bound,b.bound);
          b.left=Math.min(old.p.x,b.p.x)-range;b.right=Math.max(old.p.x,b.p.x)+range;
          b.bottom=Math.min(old.p.y,b.p.y)-range;b.top=Math.max(old.p.y,b.p.y)+range;
        }
        outer:for(let i=0;i<bodies.length;i++)for(let j=i+1;j<bodies.length;j++){
          const a=bodies[i],b=bodies[j];
          if(a.right<b.left||b.right<a.left||a.top<b.bottom||b.top<a.bottom)continue;
          if(connected(a,b)||(!touching(a,b)&&!crossed(a,b)))continue;
          unite(a,b,time);merged=true;break outer;
        }
        if(!merged){remember(time);return;}
      }
      throw Error('Water contacts did not converge');
    }
    function step(time,delta,shake,poseAt){
      const physical=delta*k;now=time;
      surfaceStep?.(states,time,delta);
      loadSupports(time);
      for(const s of states){
        const d=s.contact??s.seat;
        if(s.stage==='gone'||s.stage==='absorbed'||s.stage==='wicked'||s.stage==='merged')continue;
        s.age+=delta;
        if(s.feed>0 && (s.stage==='nucleus'||s.stage==='pendant'||s.stage==='pinned'||s.stage==='slide')){
          const fed=Math.min(s.feed,s.flow*physical);s.main+=fed;s.feed-=fed;
        }
        if(s.stage==='nucleus'){
          if(s.main<d.promoteVolume)continue;
          s.stage='pinned';s.events=[...s.events,{t:time,type:'promotion',receiver:d.kind,volume:s.main*1e9}];
        }
        if(s.stage==='landed'){
          if(!materialFor(s.receiver).mobile){
            if(impactAt(s.hit,s.age).settled)s.stage=materialFor(s.receiver).retainsFilm?'wicked':'absorbed';
            continue;
          }
          // A blade intercepts the liquid on its actual struck face. Keep it
          // there until a new overload overcomes the fresh contact line.
          if(materialFor(d).resumeAfterImpact && s.age>=s.hit.capillary*3){
            s.stage='pinned';s.primed=0;
          }
          if(!anchor(d,null,0,foot,n)){s.stage='gone';continue;}
        }
        if(s.stage==='falling'){
          before.copy(s.from);
          drift(s,delta);
          const length=before.distanceTo(s.from);
          // Radius-spaced swept tests prevent a fast normal component skipping bark.
          const steps=Math.max(1,Math.ceil(length/Math.max(.0004/metres,radius(s.main))));
          for(let j=1;j<=steps;j++){
            trial.lerpVectors(before,s.from,j/steps);
            if(j===1)surfaces(states,time,0,bodies);
            const self=bodies.find(b=>b.owner===s&&b.part===0);
            if(self){
              targetPos.copy(self.p);self.p.copy(trial);
              const other=bodies.find(b=>b.owner!==s&&touching(self,b));
              if(other){s.from.copy(trial);unite(self,other,time);break;}
              self.p.copy(targetPos);
            }
            const receiver=collide(trial,radius(s.main),s.age*k<.011?d:undefined);
            if(!receiver)continue;
            relative.copy(s.speed);anchor(receiver,null,0,impactFoot,hitNormal);
            if(!live && delta>0 && poseAt){
              poseAt(time-delta);loadSupports(time-delta);anchor(receiver,null,0,lastFoot,direction);
              poseAt(time);loadSupports(time);anchor(receiver,null,0,impactFoot,hitNormal);
              relative.sub(direction.subVectors(impactFoot,lastFoot).divideScalar(delta));
            }
            const speed=relative.length()*metres/k,normalSpeed=Math.abs(relative.dot(hitNormal))*metres/k;
            land(s,receiver,time,speed,normalSpeed);
            break;
          }
          if(s.from.y<lowest()-.4)s.stage='gone';
          continue;
        }
        if(!anchor(d,null,0,support,n)){s.stage='gone';continue;}
        // Track acceleration of the support, independently of contact-line slip.
        if(s.edge)anchor(d,s.edge,s.slide,foot,n);else foot.copy(support);
        if(s.primed){
          move.subVectors(support,s.prev).divideScalar(delta);
          // Subtract support acceleration. Ignore the initial choice of velocity
          // and filter over 3 physical milliseconds (finite contact compliance).
          if(s.primed>1)s.acc.lerp(accel.subVectors(move,s.vel).divideScalar(delta),1-Math.exp(-physical/.003));
          s.vel.copy(move);
        }
        s.primed++;s.prev.copy(support);
        eff.copy(down).multiplyScalar(gravity).addScaledVector(s.acc,-realAcceleration);
        const m=rho*s.main,r=radius(s.main),inertia=eff.length();
        if(s.stage==='neck'){
          const period=2.25*hydTime(r);
          if(s.age*k>=period){
            s.stage='falling';s.residue=s.main*.048;s.main-=s.residue;
            s.deposits=[...s.deposits,{site:d,edge:s.edge,f:s.slide,volume:s.residue}];
            s.from.copy(foot).addScaledVector(s.axis,r*1.74);
            s.speed.copy(s.vel).addScaledVector(s.axis,.34*Math.sqrt(gamma/(rho*r*metres))*k/metres);
            s.age=0;s.unload=time;s.looseAt=time;s.receiver=null;
            s.events=[...s.events,{t:time,type:'release',receiver:d.kind,leaf:d.leaf,volume:s.main*1e9}];
          }
          continue;
        }
        if(s.stage==='pendant'){
          // Small-angle pendulum with capillary restoring torque at the contact.
          const omega=Math.sqrt(gravity/(r*metres*1.2))*k;
          dir.copy(eff).normalize();
          // Exact response to this step's held acceleration. Stable even when
          // a frame spans several capillary swing periods.
          const decay=.625*omega, wd=Math.sqrt(omega*omega-decay*decay);
          const c=Math.cos(wd*delta), sn=Math.sin(wd*delta)/wd, envelope=Math.exp(-decay*delta);
          move.subVectors(s.axis,dir);
          s.axis.copy(dir).addScaledVector(move,envelope*(c+decay*sn)).addScaledVector(s.axisRate,envelope*sn).normalize();
          s.axisRate.multiplyScalar(envelope*(c-decay*sn)).addScaledVector(move,-omega*omega*envelope*sn);
          const force=2*Math.PI*gamma*(d.contactRadius??materialFor(d).contactRadius)*.77;
          s.peak=Math.max(s.peak,m*inertia/force);
          // A sharp lamina has an open contact line. A load that pulls away
          // from its wetted face peels the line across the last tooth. The
          // circumferential Tate limit still applies at a closed stalk.
          if(d.out&&!d.contactRadius){
            const span=.00040;
            const opening=m*Math.max(0,eff.dot(n));
            const retention=gamma*span*.27;
            const recedingSpeed=Math.max(0,(opening-retention)/m)*.016;
            s.peel=(s.peel??0)+recedingSpeed*physical/(span*.5);
          }
          if(m*inertia>force || s.peel>=1 || (shake&&s.main>3e-9)){
            s.stage='neck';s.age=0;
          }
          continue;
        }
        if(s.stage==='landed'){
          if(s.primed>2 && m*inertia>gamma*(2*capRadius(s.main)*metres)*.8){
            s.stage='neck';s.axis.copy(n);s.age=0;
          }
          continue;
        }
        if(materialFor(d).porous && shake && s.main>1.2e-9){
          // A perched cap loses contact into the porous cushion under inward
          // loading; an outward normal load can strip it from the shoot.
          if(eff.dot(n)<0){land(s,d,time,0,0,true);continue;}
          s.stage='neck';s.axis.copy(eff).normalize();s.age=0;continue;
        }
        if(!materialFor(d).mobile){
          const adhesion=gamma*(2*capRadius(s.main)*metres)*materialFor(d).adhesion;
          if(m*inertia>adhesion && (eff.dot(n)>0 || shake)){
            s.stage='neck';s.axis.copy(n);s.age=0;
          }
          continue;
        }
        // A receding tooth pins over a fraction of the footprint. A dorsal
        // bead can peel from its contact when the blade turns underside-up.
        const peelWidth=2*capRadius(s.main)*metres*(s.edge?.basal?.85:.56);
        if(s.primed>2 && m*Math.max(0,eff.dot(n))>gamma*peelWidth*(d.rib ? .90 : .23)){
          s.stage='neck';s.axis.copy(eff).normalize();s.age=0;continue;
        }
        tangent.copy(eff).addScaledVector(n,-eff.dot(n));
        const tangential=tangent.length();
        const friction=gamma*(2*capRadius(s.main)*metres)*(d.hysteresis??materialFor(d).hysteresis);
        let ribDrive=0;
        if(d.rib && s.stage==='pinned'){
          anchor(d,d.edges[0],.02,worldEdge,dir);
          ribDrive=move.subVectors(worldEdge,foot).normalize().dot(tangent);
          s.staticRatio=m*ribDrive/friction;
        }
        if(d.edges && (s.stage==='pinned'||(s.stage==='slide'&&s.slide===0)) &&
          (m*(d.rib?ribDrive:tangential)>friction || (shake&&s.main>3e-9))){
          let best=0,edge=null;
          for(const e of d.edges){
            anchor(d,e,1,worldEdge,dir);
            move.subVectors(worldEdge,foot).normalize();
            const score=move.dot(tangent);
            if(score>best){best=score;edge=e;}
          }
          if(edge){s.edge=edge;if(s.stage!=='slide'){s.stage='slide';s.slideStart=time;s.age=0;
            s.events=[...s.events,{t:time,type:'slide',receiver:d.kind,leaf:d.leaf,volume:s.main*1e9,ratio:s.staticRatio}];}}
        }
        if(s.stage==='slide'){
          // Overdamped contact-line mobility. Excess body force drives slip;
          // hysteresis retains the new position if the incline goes away.
          // A reversing tilt can send the bead back across the same patch.
          // Use the local path tangent including at a terminal basal vertex.
          const priorFraction=s.slide;
          const ahead=s.slide<.999?Math.min(1,s.slide+.01):Math.max(0,s.slide-.01);
          anchor(d,s.edge,ahead,worldEdge,dir);
          dir.subVectors(worldEdge,foot).normalize().multiplyScalar(ahead>s.slide?1:-1);
          const force=tangent.dot(dir), drive=Math.sign(force)*Math.max(0,Math.abs(force)-.68*friction/m);
          s.slide=clamp(s.slide+drive*(d.mobility??materialFor(d).mobility)*physical/(metres*s.edge.length),0,1);
          if(s.join?.footprint)s.joinDistance+=Math.abs(s.slide-priorFraction)*s.edge.length;
          if(materialFor(d).flowCaps && physical>0){
            s.flowSpeed=Math.abs(s.slide-priorFraction)*s.edge.length*metres/physical;
            const ca=.001*s.flowSpeed/.072;
            // Cox–Voinov, angles in radians. The onset of sliding exposes the
            // advancing/receding hysteresis even in the low-Ca oval regime.
            const mat=materialFor(d),rad=Math.PI/180;
            const adv=Math.cbrt((mat.advancing*rad)**3+ca/.009);
            const rec=Math.cbrt(Math.max(.006,(mat.receding*rad)**3-ca/.009));
            const contrast=(Math.tan(adv/2)-Math.tan(rec/2))/(Math.tan(adv/2)+Math.tan(rec/2));
            const load=1-Math.exp(-s.age*k/.16);
            // Tangential Bond number loads the nose. In the smooth-oval
            // regime the advancing end stays blunt as the sides draw in.
            const bond=rho*tangential*(capRadius(s.main)*metres)**2/gamma;
            s.flowShape=Math.min(.29,.29*bond+.49*contrast)*load;
            s.flowStretch=1+Math.min(.24,.34*bond+.21*contrast)*load;
          }
          if(collectFilm && priorFraction!==s.slide){
            const gain=collectFilm(s,states,priorFraction,s.slide,time);
            s.main+=gain;s.filmVolume=(s.filmVolume??0)+gain;
          }
          if(d.trace && priorFraction!==s.slide){
            const tracks=s.trails??[], last=tracks.at(-1);
            const width=capRadius(s.main);
            if(last?.edge===s.edge && Math.abs(width-last.radius)<=.025*last.radius){
              s.trails=[...tracks.slice(0,-1),{...last,lo:Math.min(last.lo,s.slide),hi:Math.max(last.hi,s.slide)}];
            }else{
              s.trails=[...tracks,{site:d,edge:s.edge,lo:Math.min(priorFraction,s.slide),hi:Math.max(priorFraction,s.slide),radius:width}];
              if(last?.edge!==s.edge)s.events=[...s.events,{t:time,type:'trail',receiver:d.kind,volume:s.main*1e9}];
            }
          }
          if(s.slide>=1 && s.edge.basal && d.outlets){
            // Continue through the real shared vertex on the steepest wet rib.
            let best=0,exit=null;
            for(const outlet of d.outlets){
              const edge=outlet.edges[0];
              anchor(outlet,null,0,support,n);
              anchor(outlet,edge,.02,worldEdge,dir);
              const slope=dir.subVectors(worldEdge,support).normalize().dot(eff);
              if(slope>best){best=slope;exit=outlet;}
            }
            if(exit){
              s.contact=exit;s.edge=exit.edges[0];s.slide=0;s.primed=0;s.acc.set(0,0,0);
              s.events=[...s.events,{t:time,type:'fork',receiver:d.kind,leaf:d.leaf,volume:s.main*1e9}];
            }
          }else if(s.slide>=1&&!s.edge.basal){
            s.stage='pendant';s.axis.copy(down);s.age=0;s.primed=0;
            if(d.rib||d.trace)s.events=[...s.events,{t:time,type:'perch',receiver:d.kind,leaf:d.leaf,volume:s.main*1e9}];
          } else if(eff.dot(n)*m>gamma*(2*capRadius(s.main)*metres)*1.55){
            // Normal pull can peel the entire contact before the moving line reaches a tooth.
            s.stage='neck';s.axis.copy(n);s.age=0;
          }
        }
      }
      drainLinks(time);resolve(time);
    }
    function seek(clock,poseAt){
      const goal=Math.floor(clamp(clock,0,end)*ticksPerSecond+1e-7);
      if(goal<tick || (goal-tick>ticksPerSecond && snapshots.has(Math.floor(goal/ticksPerSecond)))){
        const key=Math.floor(goal/ticksPerSecond);
        tick=key*ticksPerSecond;
        let saved=snapshots.get(key);
        // Overlapping shutters at high refresh rates can rewind a few solver
        // ticks. Restore a nearby physical checkpoint before replaying them.
        for(const entry of recent)if(entry&&entry.tick<=goal&&entry.tick>tick){tick=entry.tick;saved=entry.states;}
        states=saved.map(copyState);
        poseAt(tick*dt);loadSupports(tick*dt);surfaces(states,tick*dt,0,bodies);remember(tick*dt);
      }
      while(tick<goal){
        const time=++tick*dt;
        // The virtual hand crosses the live shake threshold near each pull's crest.
        const shake=shakeAt(tick,ticksPerSecond)||replayShakes.has(tick);
        poseAt(time);step(time,dt,shake,poseAt);
        if(tick%ticksPerSecond===0)snapshots.set(tick/ticksPerSecond,clone());
        else if(shutter&&tick%8===0&&goal-tick<24)recent[(tick/8)%4]={tick,states:clone()};
      }
      now=clamp(clock,0,end);
    }
    function update(clock,poseAt,interactive){
      if(!snapshots.size){poseAt(0);prepareSeeds(states);step(0,0,false);snapshots.set(0,clone());}
      if(!live && !interactive && !pendingShake)seek(clock,poseAt);
      else {
        const real=inputTime ? inputTime() : clock;
        if(!live){live=true;lastReal=real-dt;}
        const delta=clamp(real-lastReal,.0001,16);lastReal=real;
        const count=Math.max(1,Math.ceil(delta/.034)), interval=delta/count;
        for(let i=0;i<count;i++){
          poseAt(clock);step(now+interval,interval,pendingShake,poseAt);pendingShake=false;
        }
      }
      poseAt(clock);loadSupports(now);
      const residual=live?0:clamp(clock,0,end)-tick*dt;
      // Optical subframes may straddle the first contact between canonical
      // ticks. Resolve those on an isolated partial step. A later seek still
      // begins at the canonical checkpoint, independent of shutter sampling.
      if(residual>1e-8){
        surfaces(states,now,residual,bodies);
        let contact=false;
        outer:for(let i=0;i<bodies.length;i++)for(let j=i+1;j<bodies.length;j++){
          if(!connected(bodies[i],bodies[j])&&touching(bodies[i],bodies[j])){contact=true;break outer;}
        }
        if(contact){
          const canonical=states;states=clone();
          step(now,residual,false,poseAt);const preview=states;states=canonical;
          poseAt(tick*dt);loadSupports(tick*dt);surfaces(states,tick*dt,0,bodies);remember(tick*dt);
          poseAt(clock);const saved=states;states=preview;loadSupports(now);states=saved;
          return {states:preview,time:now,residual:0};
        }
      }
      return {states,time:now,residual};
    }
    function reset(){if(live)return;states=drops.map(initialState);tick=0;snapshots.clear();prior.clear();priorTime=-Infinity;recent.length=0;}
    function replay(pointer){
      const revision=pointer?.revision??pointer;
      if(pointer===inputLog && revision===inputRevision)return;
      if(live)throw Error('Start a fresh water instance to replay a live-only host');
      inputLog=pointer;inputRevision=revision;
      replayShakes=new Set((pointer?.shakes??[]).map(t=>Math.max(1,Math.round(t*ticksPerSecond))));
      reset();
    }
    function changedAt(time){
      if(live || !snapshots.size)return;
      const keep=Math.ceil(time*ticksPerSecond)-1;
      if(keep<=0){reset();return;}
      for(const key of snapshots.keys())if(key*ticksPerSecond>keep)snapshots.delete(key);
      for(let i=0;i<recent.length;i++)if(recent[i]?.tick>keep)recent[i]=null;
      if(tick>keep){
        const key=Math.max(...snapshots.keys());states=snapshots.get(key).map(copyState);tick=key*ticksPerSecond;
        recent.length=0;prior.clear();priorTime=-Infinity;
      }
    }
    return {update,reset,replay,changedAt,shake(){pendingShake=true;return 1;}};
  }

  function waterProfile(s,extra=0){
    const r=radius(s.main),physical=(s.age+extra)*k;
    if(s.stage==='falling'){
      const omega=Math.sqrt(8*gamma/(rho*(r*metres)**3));
      const damping=5e-6/(r*metres)**2;
      const we=1.20*(s.speed.length()*metres/k)**2*(2*r*metres)/gamma;
      const z=1+.156*Math.exp(-damping*physical)*Math.cos(omega*physical+.7)-Math.min(.09,.026*we);
      return {r,wide:r/Math.sqrt(z),long:r*z,neck:0};
    }
    const f=s.stage==='neck'?clamp(physical/(2.25*hydTime(r)),0,1):0;
    const bond=rho*gravity*(r*metres)**2/gamma;
    const elong=1+.28*bond+.075*f;
    // Move liquid into the contact remnant and ligament before pinch-off.
    // The short bridge uses approximately 0.5% of the initial volume.
    const remnant=f>0 ? .048*Math.min(1,.2+4*f)**3 : 0;
    const body=r*Math.cbrt(1-remnant-.005*f);
    return {r,wide:body/Math.sqrt(elong),long:body*elong,neck:f};
  }

  return {metres,segments,down,sceneGravity,waterTime,contactAngle:material.contactAngle,capRatio,capVolume,capRadius,waterProfile,waterMotion,materialFor,envelope,setEnvelope,touching};
}
