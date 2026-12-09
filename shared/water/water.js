import { AddEquation, CustomBlending, Float32BufferAttribute, SphereGeometry, InstancedInterleavedBuffer, InstancedMesh, InterleavedBufferAttribute, Matrix4, MaxEquation, MeshBasicNodeMaterial, OneFactor, Quaternion, Vector3, ZeroFactor } from 'three/webgpu';
import { If, attribute, cameraProjectionMatrix, float, mix, normalGeometry, normalLocal, normalWorld, positionGeometry, positionLocal, positionWorld, reflect, screenUV, texture, vec2, vec3, vec4 } from 'three/tsl';
import {shutterSeconds,waterShutter} from './shutter.js';
import {capOrientation,joinedPoint,toeOffset} from './contact.js';
import {impactAt} from './impact.js';

const point=()=>new Vector3();
const forward=new Vector3(0,0,1),up=new Vector3(0,1,0);
// The two optical passes use the same spherical segment, rounded pendant and ligament.
export function lensGeometry(contactAngle,segments=16){
  const g=new SphereGeometry(1,segments,10).rotateX(Math.PI/2);
  g.userData.radialSegments=segments;
  const p=g.attributes.position,cap=[],capN=[],pear=[],pearN=[];
  const N=point();
  // Share ten latitude bands between all shapes. Put a ring exactly on the
  // contact circle and two around the narrowing neck, where the contour turns.
  const levels=[1,.96,.87,.70,.45,.13,-.22,-.49,-.72,-.91,-1];
  for(let i=0;i<p.count;i++){
    const ring=Math.floor(i/(segments+1)),z=levels[ring],rim=Math.sqrt(1-z*z);
    const scale=rim/Math.max(1e-8,Math.hypot(p.getX(i),p.getY(i)));
    const x=p.getX(i)*scale,y=p.getY(i)*scale;
    p.setXYZ(i,x,y,z);g.attributes.normal.setXYZ(i,x,y,z);
    const theta=contactAngle*Math.PI/180, angle=theta*ring/9, cs=Math.cos(theta);
    const ux=rim>1e-6?x/rim:Math.cos((i%(segments+1))*2*Math.PI/segments);
    const uy=rim>1e-6?y/rim:Math.sin((i%(segments+1))*2*Math.PI/segments);
    const radial=ring===10?0:Math.sin(angle)/Math.sin(theta);
    cap.push(ux*radial,uy*radial,ring===10?-1:2*(Math.cos(angle)-cs)/(1-cs)-1);
    if(ring===10)N.set(0,0,-1);else N.set(ux*Math.sin(angle),uy*Math.sin(angle),
      Math.cos(angle)*Math.tan(theta/2)*.5).normalize();
    capN.push(N.x,N.y,N.z);
    const width=1-.055*z;
    pear.push(x*width,y*width,z);
    N.set(x,y,width*z+.055*(1-z*z)).normalize();pearN.push(N.x,N.y,N.z);
  }
  for(const [name,values] of Object.entries({cap,capN,pear,pearN}))
    g.setAttribute(name,new Float32BufferAttribute(values,3));
  return g;
}
class WaterSurface extends MeshBasicNodeMaterial {
  setupPosition(builder){
    const shape=attribute('pendant','float'),free=shape.greaterThan(1.5),hung=shape.greaterThan(.5);
    const bridge=shape.greaterThan(2.5), waist=shape.sub(3).clamp(.015,1);
    const z=positionGeometry.z,curve=this.sampledExposure?attribute('ligamentCurve','vec2'):null;
    const w=waist.add(curve?curve.x:z.abs().pow(1.7).mul(1.3));
    const ligament=vec3(positionGeometry.xy.mul(w),z);
    const slope=curve?curve.y:z.abs().pow(.7).mul(z.sign()).mul(2.21);
    const ligamentNormal=vec3(normalGeometry.xy,w.mul(z).sub(z.pow2().oneMinus().mul(slope))).normalize();
    let cap=attribute('cap','vec3'), capN=attribute('capN','vec3');
    if(this.flowCaps){
      // The rounded rear narrows upstream (+local Y). The odd-in-Y width term
      // preserves integrated volume. Advect the crown downhill above the foot.
      const q=shape.negate().clamp(0,.30),width=float(1).sub(q.mul(cap.y));
      const nx=capN.x.div(width),ny=capN.y.add(q.mul(cap.x).mul(nx));
      capN=vec3(nx,ny,capN.z.add(q.mul(.48).mul(ny))).normalize();
      cap=vec3(cap.x.mul(width),cap.y.sub(q.mul(.48).mul(cap.z.add(1))),cap.z);
    }
    if(this.sessileJoins){
      // Stretch toward the contacted side in the tangent plane. The even
      // term moves the shoulder, with zero volume-weighted first moment.
      // Compensating height by the planar Jacobian preserves liquid volume.
      const j=attribute('waterFootprint','vec4'),d=j.xy;
      const rimPosition=cap.toVar(),rimNormal=capN.toVar();
      If(j.xy.dot(j.xy).greaterThan(.5),()=>{
        const a=j.z,b=j.w,u=cap.xy.dot(d),c=float(1).div(a.mul(.30).add(1));
        const jp=a.add(1).add(b.mul(2).mul(u)).max(.22),area=jp.mul(c);
        const lateral=cap.xy.sub(d.mul(u));
        const ns=capN.xy.dot(d),nt=capN.xy.sub(d.mul(ns));
        const nAlong=ns.div(jp).add(capN.z.mul(cap.z.add(1)).mul(b).mul(2).div(jp.pow2()));
        rimNormal.assign(vec3(nt.div(c).add(d.mul(nAlong)),capN.z.mul(area)).normalize());
        const extended=u.mul(a.add(1)).add(b.mul(u.pow2().sub(.171)));
        rimPosition.assign(vec3(lateral.mul(c).add(d.mul(extended)),cap.z.add(1).div(area).sub(1)));
      });
      cap=rimPosition;capN=rimNormal;
    }
    if(this.localPickups){
      const j=attribute('waterPickup','vec4'),p=cap.toVar(),N=capN.toVar();
      If(j.z.greaterThan(0),()=>{
        // Only the donor-side sector advances. Transform its normal by
        // the inverse transpose of the same planar map as the optical mesh.
        const d=j.xy,t=vec2(d.y.negate(),d.x);
        const u=cap.xy.dot(d).sub(.18).div(.82).max(0),v=cap.xy.dot(t).div(j.w.max(.001));
        const w=v.pow2().pow2().oneMinus().max(0),A=j.z;
        const shift=A.mul(u.pow2()).mul(w.pow2());
        const J=A.mul(2/.82).mul(u).mul(w.pow2()).add(1);
        const dv=A.mul(-8).mul(u.pow2()).mul(w).mul(v.pow3()).div(j.w);
        const ns=capN.xy.dot(d).div(J),nt=capN.xy.dot(t).sub(ns.mul(dv));
        p.assign(vec3(cap.xy.add(d.mul(shift)),cap.z));
        N.assign(vec3(d.mul(ns).add(t.mul(nt)),capN.z).normalize());
      });
      cap=p;capN=N;
    }
    positionLocal.assign(bridge.select(ligament,free.select(positionGeometry,hung.select(attribute('pear','vec3'),cap))));
    normalLocal.assign(bridge.select(ligamentNormal,free.select(normalGeometry,hung.select(attribute('pearN','vec3'),capN))));
    return super.setupPosition(builder);
  }
}
function waterMaterial(lightSource,optics,exposurePlate=null) {
  const {background,opening,toSun,revealPoint,sunColor,revealColor,highlightColor,irradiance,nearDistance,farDistance}=lightSource;
  const mat=new WaterSurface({transparent:true,depthTest:false,depthWrite:false,toneMapped:false});
  mat.sampledExposure=Boolean(exposurePlate);mat.flowCaps=lightSource.flowCaps;mat.sessileJoins=lightSource.sessileJoins;mat.localPickups=lightSource.localPickups;
  // Adam Chernick, Tension 14/dew.tsx:73–90; Cocoon 20/emerge/drops.ts:149–174 (MIT).
  // Native depth testing seats the lens in its host. Its transmitted image comes
  // from this frame's linear plant plate, including the actual airborne leaves.
  const plate=exposurePlate??optics.beauty, N=normalWorld.normalize(), I=vec3(0,0,-1),L=vec3(toSun);
  const mirrored=reflect(I,N), facing=N.z.clamp(0,1), fresnel=facing.oneMinus().pow(4);
  // Chernick bends the incident ray towards the centre. At our steeper
  // window angle, use both interfaces of a water sphere (IOR 1.333):
  // the emergent ray turns through twice the difference of incidence angles.
  const sinI2=facing.mul(facing).oneMinus(),eta=1/1.333;
  const cosR=sinI2.mul(-eta*eta).add(1).sqrt();
  const turn=cosR.sub(facing.mul(eta)), cosDelta=facing.mul(cosR).add(sinI2.mul(eta));
  const bent=I.mul(sinI2.mul(turn.pow2()).mul(-2).add(1))
    .sub(vec3(N.xy,0).mul(turn.mul(cosDelta).mul(2)));
  const projected=vec2(cameraProjectionMatrix.element(0).x,cameraProjectionMatrix.element(1).y).mul(vec2(.5,-.5));
  const center=attribute('waterCenter','vec3');
  const centerUV=screenUV.add(center.xy.sub(positionWorld.xy).mul(projected));
  const source=(offset)=>plate.sample(centerUV.add(offset.mul(projected)).clamp(.002,.998)).rgb;
  const host=source(bent.xy.mul(nearDistance));
  // Integrate the far image over the little lens's pixel footprint. A twig
  // should reverse in clear water without becoming isolated, blinking texels.
  const ray=bent.xy.mul(farDistance),dx=ray.dFdx().mul(.32),dy=ray.dFdy().mul(.32);
  const room=source(ray).mul(.28).add(source(ray.add(dx).add(dy)).add(source(ray.sub(dx).add(dy)))
    .add(source(ray.add(dx).sub(dy))).add(source(ray.sub(dx).sub(dy))).mul(.18));
  const tagShape=attribute('pendant','float');
  const hanging=lightSource.flowCaps?tagShape.clamp(0,1):tagShape.min(1);
  const through=mix(host,room,hanging.mul(.46).add(.29)).mul(1.18);
  const wall=texture(background,mirrored.xy.mul(.43).add(.5)).rgb;
  const reveal=vec3(...revealPoint).sub(positionWorld).normalize();
  const revealCos=mirrored.dot(reveal);
  const reflected=wall.mul(1.45).add(vec3(...revealColor).mul(revealCos.smoothstep(.45,.99)).mul(1.1));
  const ring=facing.smoothstep(.07,.47).mul(.79).add(.21);
  const water=mix(through,reflected,fresnel.mul(.70).add(.04)).mul(ring);
  const sunlight=vec3(...sunColor).mul(opening);
  const focus=bent.dot(L).max(0).pow(135).mul(3.8);
  // A unit-area spherical cosine lobe matches the round-19 window image.
  // Its integral against the normal is 2π/(m+2); 118 is the existing key's
  // normal irradiance. Filter over the pixel's angular footprint in linear light.
  const rs=facing.sub(cosR.mul(1.333)).div(facing.add(cosR.mul(1.333)));
  const rp=cosR.sub(facing.mul(1.333)).div(cosR.add(facing.mul(1.333)));
  const F=rs.pow2().add(rp.pow2()).mul(.5);
  const mx=mirrored.dFdx(),my=mirrored.dFdy();
  const m=mx.dot(mx).add(my.dot(my)).div(24).add(1/170).reciprocal();
  const glint=mirrored.dot(L).max(0).pow(m).mul(m.add(2)).mul(irradiance/(2*Math.PI)).mul(F);
  // The near reveal is the lit plaster that already returns light to our
  // leaves. Its finite width keeps the glint visible on a two-pixel bead.
  const window=revealCos.smoothstep(.90,.985);
  const wash=revealCos.smoothstep(.30,.94).mul(.18);
  let light=water.add(sunlight.mul(focus.add(glint))).add(vec3(...highlightColor).mul(window.mul(1.45).add(wash)));
  if(lightSource.roomRadiance){
    // An extended lamp is visible in both the refracted and the reflected ray.
    // The host evaluates its angular radiance in the same linear colour space.
    const env=lightSource.roomRadiance;
    const reflectedRoom=env(mirrored,positionWorld).mul(F);
    const transmittedRoom=env(bent,positionWorld).mul(F.oneMinus());
    light=water.add(reflectedRoom).add(transmittedRoom);
    if(lightSource.contactOptics){
      light=lightSource.contactOptics({light,through,room,host,mirrored,bent,F,reflectedRoom,transmittedRoom,
        foot:attribute('cap','vec3'),shape:attribute('pendant','float')});
    }
  }
  if(exposurePlate){
    const base=plate.sample(screenUV),weight=attribute('waterTag','float');
    mat.fragmentNode=vec4(light.sub(base.rgb).mul(weight),base.a.min(1).oneMinus().mul(weight));
    return mat;
  }
  const tag=attribute('waterTag','float'),record=plate.sample(screenUV).a;
  const samples=record.div(tag.mul(2)).round();
  const error=record.sub(samples.mul(tag.mul(2)));
  // Original plate alpha ranges from .14 to 1. The high bits identify the
  // bead and count its covered MSAA samples without changing the plant RGB.
  const belongs=samples.greaterThan(0).and(error.greaterThanEqual(-.2)).and(error.lessThanEqual(1.25));
  mat.fragmentNode=vec4(optics.expose(light,float(1)).rgb,belongs.select(samples.mul(.25).min(1),0));
  return mat;
}

export function createWater(ctx,world){
  const {physics,drops,camera,optics,light,collide,shakeAt,lowest,end,retainedSeats,relocate,occluder,afterPose}=world;
  const {waterMotion,waterProfile,sceneGravity,waterTime,capRatio,capRadius,capVolume,metres,materialFor,envelope,setEnvelope,touching}=physics;
  // A contact is queried by the load, swept collision and optics passes at the
  // same posed instant. A place/load callback is the only writer of host transforms.
  let poseVersion=0;
  const anchorCache=new WeakMap();
  function anchor(site,edge,f,out,n){
    let slots=anchorCache.get(site);
    if(!slots){slots=[];anchorCache.set(site,slots);}
    const index=edge && f>0 ? 1 : 0;
    let sample=slots[index];
    if(!sample)sample=slots[index]={p:point(),n:point(),version:-1};
    if(sample.version!==poseVersion || sample.edge!==edge || sample.f!==f){
      sample.valid=world.anchor(site,edge,f,sample.p,sample.n);
      sample.version=poseVersion;sample.edge=edge;sample.f=f;
    }
    if(sample.valid){out.copy(sample.p);n.copy(sample.n);}
    return sample.valid;
  }
  function applyLoad(states,time){
    if(world.applyLoad){poseVersion++;world.applyLoad(states,time);}
  }
  const count=drops.length;
  if(drops.some((d,i)=>d.id!==i || !(d.volume>0)))throw RangeError('Water seats need consecutive ids and positive cubic metres');
  if(!count)return null;
  const sessileLight=world.joinSite?{...light,sessileJoins:true,localPickups:drops.some(d=>materialFor(d).pickupVolumeRatio>0)}:light;
  const geo=lensGeometry(physics.contactAngle,physics.segments);
  // Values change with the surviving instances and are read at instance frequency.
  const contacts=new InstancedInterleavedBuffer(new Float32Array(count*8*5),5);
  const centers=new InterleavedBufferAttribute(contacts,3,0);
  const pendants=new InterleavedBufferAttribute(contacts,1,3);
  const tags=new InterleavedBufferAttribute(contacts,1,4);
  geo.setAttribute('waterCenter',centers);geo.setAttribute('pendant',pendants);geo.setAttribute('waterTag',tags);
  const stride=sessileLight.localPickups?8:4;
  const footprints=world.joinSite?new InstancedInterleavedBuffer(new Float32Array(count*8*stride),stride):null;
  if(stride===8)geo.setAttribute('waterPickup',new InterleavedBufferAttribute(footprints,4,4));
  if(footprints)geo.setAttribute('waterFootprint',new InterleavedBufferAttribute(footprints,4,0));
  const mask=new WaterSurface({transparent:true,blending:CustomBlending,depthWrite:true,
    blendEquation:AddEquation,blendSrc:ZeroFactor,blendDst:OneFactor,
    blendEquationAlpha:AddEquation,blendSrcAlpha:OneFactor,blendDstAlpha:OneFactor});
  mask.flowCaps=light.flowCaps;mask.sessileJoins=sessileLight.sessileJoins;mask.localPickups=sessileLight.localPickups;
  mask.fragmentNode=vec4(0,0,0,attribute('waterTag','float').mul(8));
  if(ctx.set.matte==='water'){
    mask.blendEquationAlpha=MaxEquation;
    mask.fragmentNode=vec4(0,0,0,64);
  }
  const mesh=new InstancedMesh(geo,mask,count*8);
  const lenses=new InstancedMesh(geo,waterMaterial(sessileLight,optics),count*8);
  // Both passes read exactly the same transforms. A shared storage attribute
  // uploads only the live range once instead of two per-material UBO copies.
  if(ctx.renderer.backend.isWebGPUBackend)
    mesh.instanceMatrix=new ctx.THREE.StorageInstancedBufferAttribute(mesh.instanceMatrix.array,16);
  lenses.instanceMatrix=mesh.instanceMatrix;lenses.frustumCulled=false;lenses.name='Water optics';
  optics.addWater(lenses);
  mesh.name='Morning dew';mesh.frustumCulled=false;mesh.renderOrder=12;
  const pos=point(),normal=point(),along=point(),axis=point(),sender=point(),sn=point();
  const exposureEnabled=ctx.set.matte!=='water'&&shutterSeconds(ctx.set.shutter)>0;
  const motion=waterMotion(drops,{surfaces,prepareSeeds,anchor,collide,applyLoad,shakeAt,lowest,end,shutter:exposureEnabled,inputTime:world.inputTime,surfaceStep:world.surfaceStep,collectFilm:world.collectFilm,joinSite:world.joinSite});
  const pool=Array.from({length:8*count},()=>({matrix:new Matrix4(),p:point(),rotation:new Quaternion(),scale:point()}));
  const visible=[];
  const shutter=exposureEnabled?
    waterShutter(ctx,camera,occluder,optics,geo,count*8,plate=>waterMaterial(sessileLight,optics,plate),world.shutterIntervals):null;
  let current=[],part=0;
  function lens(id,p,orientation,x,y,z,shape,ownerPart,footprint){
    if(p.x<camera.left-.08||p.x>camera.right+.08||p.y<camera.bottom-.08||p.y>camera.top+.08)return;
    const l=pool[visible.length];l.p.copy(p);l.id=id;l.part=part;l.ownerPart=ownerPart;l.key=id+count*part;l.shape=shape;l.footprint=footprint;
    if(shape<0)capOrientation(l.rotation,orientation,physics.down);else l.rotation.setFromUnitVectors(forward,orientation);
    l.matrix.compose(p,l.rotation,l.scale.set(x,y,z));visible.push(l);
  }
  function describe(s,now,residual,draw){
    const lens=(id,p,n,x,y,z,shape)=>{if(!s.sent?.[part]||(part>=1000&&s.sent[part].hit!==s.hit))joinedSurface(s,part,p,n,x,y,z,shape,volume,now,draw);};
    let volume=s.main;
    function cap(id,foot,n,r,flatten=1){
      if(!(r>0))return;
      const h=.5*capRatio*r*flatten;
      pos.copy(foot).addScaledVector(n,h);lens(id,pos,n,r,r,h,0);
    }
    const d=s.seat;
    d.world??=point(); d.foot??=point(); d.world.set(0,-100,0);
    // Retain the wet contact on each previous host after a second impact.
    // Leave room for the current bodies even during repeated live transfers.
    part=2;
    for(const film of s.deposits){
      volume=film.volume+(s.adjustments?.[part]??0);
      if(anchor(film.site,film.edge,film.f,d.foot,normal))cap(d.id,d.foot,normal,capRadius(Math.max(0,volume)));
      part++;
    }
    part=0;volume=s.main;
    const attached=anchor(s.contact??d,s.edge,s.slide,d.foot,normal);
    if(s.stage==='gone'||s.stage==='merged'||s.stage==='absorbed'||(s.stage==='nucleus'&&draw===renderLens))return;
    if(s.stage==='falling'){
      const {wide,long}=waterProfile(s,residual);
      pos.copy(s.from).addScaledVector(s.speed,residual);
      pos.addScaledVector(physics.down,.5*sceneGravity*residual*residual);
      along.copy(s.axis);if(along.y<0)along.negate();
      along.lerp(up,1-Math.exp(-7*(s.age+residual)*waterTime)).normalize();
      d.world.copy(pos);lens(d.id,pos,along,wide,wide,long,2);return;
    }
    if(s.stage==='landed'||s.stage==='wicked'){
      if(!anchor(s.receiver,null,0,d.foot,normal))return;
      const h=s.hit,age=Math.max(0,now-h.t),a=impactAt(h,age),mobile=materialFor(h.site).mobile;
      const remaining=mobile?1:a.liquid;
      let centralReach=0;
      if(!mobile && !materialFor(h.site).porous){
        // One thinning rivulet on wood/fibre, including the surface
        // residue. Its free surface continuously becomes the final film.
        const r0=h.diameter/(2*metres)*a.spread;
        const film=capRadius(s.main*.10),u=1-remaining;
        const ratio=materialFor(h.site).filmAspect??1.6;
        const rx=r0/ratio*remaining+film*.62*u,ry=r0*ratio*remaining+film*1.7*u;
        volume=s.main*(remaining+.10*u);
        const height=.5*capRatio*capRadius(volume)**3/(rx*ry);
        pos.copy(d.foot).addScaledVector(normal,height);
        part=remaining>.0002?0:1004;lens(d.id,pos,normal,rx,ry,height,0);
      }else if(remaining>.0002){
        const disk=mobile?capRadius(s.main):h.diameter/(2*metres);
        const rad=disk*a.spread*(mobile?1:Math.cbrt(remaining)),volRadius=capRadius(s.main*remaining);
        const height=.5*capRatio*volRadius**3/(rad*rad);
        pos.copy(d.foot).addScaledVector(normal,height-(mobile?0:a.press*.55));
        volume=s.main*remaining;
        lens(d.id,pos,normal,rad,rad,height,0);
        // Circumsphere about the actual contact, including ring overshoot.
        centralReach=Math.hypot(rad,2*height)+a.press*.55;
        if(s.join&&now-s.join.time<s.join.settle)centralReach*=1.17;
      }
      if(materialFor(h.site).porous && a.liquid<.99){
        const seats=retainedSeats(h);
        for(let j=0;j<seats.length;j++){
          anchor(seats[j],null,0,sender,sn);part=1000+j;
          sender.addScaledVector(sn,-a.press*.48);
          const supplied=s.main*h.retained*(1-remaining)*[.52,.31,.17][j];
          // A shoot inside the central lens is already wet. Water in
          // its pores emerges as a separate meniscus only as the larger
          // contact line recedes. Bound the whole cap, including its foot.
          const gap=Math.max(0,sender.distanceTo(d.foot)-centralReach);
          const exposed=remaining>.0002?Math.min(supplied,capVolume(gap/1.35)):supplied;
          volume=Math.max(0,exposed+(s.adjustments?.[part]??0));
          cap(d.id,sender,sn,capRadius(volume),.92);
        }
      }
      d.world.copy(d.foot);return;
    }
    if(!attached)return;
    if(s.stage==='pendant'||s.stage==='neck'){
      const {r,neck,wide,long}=waterProfile(s,residual);
      if(neck>.02){
        part=-2;
        cap(d.id,d.foot,normal,capRadius(s.main*.048)*Math.min(1,.2+neck*4));part=0;
      }
      axis.copy(s.axis).normalize();along.copy(axis).negate();
      const bridgeLength=neck*.72*r;
      pos.copy(d.foot).addScaledVector(axis,long*.975+bridgeLength);
      d.world.copy(pos);lens(d.id,pos,along,wide,wide,long,1);
      if(neck>0){
        part=1;
        const h=bridgeLength*.5+r*.12;
        pos.copy(d.foot).addScaledVector(axis,bridgeLength*.5);
        lens(d.id,pos,along,r*.24,r*.24,h,3+(1-neck)**(2/3));
      }
    }else if(s.stage==='slide' && s.flowShape>0){
      const r=capRadius(s.main),h=.5*capRatio*r,stretch=s.flowStretch;
      pos.copy(d.foot).addScaledVector(normal,h);
      lens(d.id,pos,normal,r/stretch,r*stretch,h,-s.flowShape);d.world.copy(pos);
    }else if(s.stage==='pinned' && materialFor(s.contact??d).flowCaps){
      // A pinned perimeter can carry a hydrostatic bulge before depinning.
      // Negligible loads retain the spherical cap used for the fine beads.
      const r=capRadius(s.main),bond=998*physics.sceneGravity*metres*(r*metres)**2/.072;
      const tangent=Math.sqrt(Math.max(0,1-normal.dot(physics.down)**2));
      const q=Math.min(.16,.38*bond*tangent),h=.5*capRatio*r;
      pos.copy(d.foot).addScaledVector(normal,h);
      lens(d.id,pos,normal,r,r,h,q>.018?-q:0);d.world.copy(pos);
    }else{
      cap(d.id,d.foot,normal,capRadius(s.main));d.world.copy(pos);
    }
  }

  function prepareSeeds(states){
    const accepted=[],one=[],v=point();
    const clearance=Math.max(0,world.seedClearanceMetres??.00002)/metres;
    for(const s of states){
      const d=s.seat,original=d.at.clone();let placed=false;
      for(let attempt=0;attempt<96;attempt++){
        if(attempt){
          if(!relocate || !relocate(d,original,attempt,v))break;
          poseVersion++;
        }
        surfaces([s],0,0,one);const body=one[0];
        if(body&&accepted.every(b=>b.p.distanceTo(body.p)>b.wide+body.wide+clearance&&!touching(b,body))){
          accepted.push(setEnvelope(envelope(),body.p,body.axis,body.wide,body.long,body.shape));placed=true;break;
        }
      }
      if(!placed)throw Error('No isolated wet contact on '+d.kind+' '+d.id);
    }
  }
  const contactsPool=[];
  let collecting=null,used=0,latestTime=0,latestExtra=0;
  function collect(s,key,p,n,x,y,z,shape,volume,ownerPart,footprint){
    if(!(volume>0))return;
    if(key===1||key===-2){ownerPart=0;volume=s.main;}
    const body=contactsPool[used]??(contactsPool[used]=envelope());used++;
    setEnvelope(body,p,n,x,z,shape,y,footprint);
    body.owner=s;body.part=ownerPart;body.piece=key;body.volume=volume;key=ownerPart;
    body.site=key>=1000?(key===1004?s.hit.site:retainedSeats(s.hit)[key-1000]):key>=2?s.deposits[key-2].site:s.contact??s.seat;
    collecting.push(body);
  }
  function surfaces(states,time,extra,out){
    collecting=out;out.length=0;used=0;
    for(const s of states)describe(s,time,extra,collect);
    collecting=null;
  }
  const joinRotation=new Quaternion();
  const jAxis=point(),jPos=point(),jOther=point(),pickupPos=point();
  // With displacements parallel to one direction the signed volume of the
  // triangulation is affine in amplitude. Integrate the two endpoints once
  // per union, from the immutable captured contact, independently of seeking.
  const gains=new WeakMap();
  function volumeGain(toe){
    if(gains.has(toe))return gains.get(toe);
    const cap=geo.attributes.cap,index=geo.index.array,rings=[];
    for(let i=0;i<cap.count;i++){
      const z=cap.getZ(i),rawY=cap.getY(i);
      const x=cap.getX(i)*(1+toe.shape*rawY),y=rawY+toe.shape*.48*(z+1);
      const v=point().set(x,y,z);
      if(toe.base)joinedPoint(v,x,y,z,toe.base);
      rings.push([v.x,v.y,v.z+1,toeOffset(v.x,v.y,toe.dx,toe.dy,toe.width)]);
    }
    let normal=0,extra=0;
    for(let i=0;i<index.length;i+=3){
      const a=rings[index[i]],b=rings[index[i+1]],c=rings[index[i+2]];
      const x=b[0]-a[0],y=b[1]-a[1],X=c[0]-a[0],Y=c[1]-a[1];
      const h=a[2]+b[2]+c[2],db=b[3]-a[3],dc=c[3]-a[3];
      normal+=h*(x*Y-y*X);
      extra+=h*(db*(toe.dx*Y-toe.dy*X)+dc*(x*toe.dy-y*toe.dx));
    }
    const gain=normal?extra/normal:0;
    gains.set(toe,gain);
    return gain;
  }
  function joinedSurface(s,key,p,n,x,y,z,shape,vol,time,draw){
    const latest=s.join,local=latest?.pickup;
    let detail=null;
    const j=local?local.previous:latest,age=time-(j?.time??-Infinity);
    if(local && key===0 && shape<0){
      const elapsed=time-latest.time;
      const tail=Math.exp(-elapsed/local.tauEdge);
      if(elapsed>=0 && tail>.005){
        const scale=Math.cbrt(1-latest.donorVolume*tail/vol),oldZ=z;
        const wave=.04*Math.sin(2*Math.PI*elapsed/latest.period)*Math.exp(-elapsed/latest.period);
        const A=local.amplitude*tail*(1+wave);
        // The front receives the liquid first. Compensate the volume added
        // by that exact tessellated toe before redistributing it to the cap.
        x*=scale;y*=scale;z/=scale*scale*(1+A*volumeGain(local));
        p=pickupPos.copy(p).addScaledVector(n,z-oldZ).addScaledVector(local.recoil,tail);
        detail=[local.dx,local.dy,A,local.width];
      }
    }
    if(detail){
      const emit=draw;
      draw=(s,key,p,n,x,y,z,shape,volume,owner,fp)=>emit(s,key,p,n,x,y,z,shape,volume,owner,[...(fp??[0,0,0,0]),...detail]);
    }
    if(j?.footprint && key===0 && shape<=0 && age>=0){
      const f=j.footprint;
      if(age<j.bridge){
        // During inertial connection the two feet have scarcely moved.
        const travel=jPos.copy(p).addScaledVector(n,-z).sub(f.anchor);
        const progress=Math.pow(age/j.bridge,2/3);
        // The advancing neck borrows its liquid from the two reservoirs.
        // Its lateral width and height unfold on the same inertial scale.
        const r=.35*f.donorRadius*progress;
        const neckHeight=.5*capRatio*f.donorRadius*progress;
        const neckVolume=capVolume(r)/.35;
        const remaining=1-neckVolume/vol;
        const oldCap=(piece,foot,extent)=>{
          const [w,l,h,q]=extent;
          jOther.copy(foot).add(travel).addScaledVector(n,h*remaining);
          draw(s,piece,jOther,n,w,l,h*remaining,q,vol,0);
        };
        oldCap(0,f.hostFoot,f.hostExtent);oldCap(-4,f.donorFoot,f.donorExtent);
        if(r>0){
          jOther.copy(f.donorFoot).addScaledVector(f.dir,-f.donorRadius).add(travel);
          jOther.addScaledVector(n,neckHeight);
          draw(s,-3,jOther,n,r,r,neckHeight,0,vol,0);
        }
        return;
      }
      const remaining=Math.exp(-f.recede*waterTime*age-(s.joinDistance+(local?.historyDistance??0))/f.donorRadius);
      if(remaining>.005){
        capOrientation(joinRotation,n,physics.down);
        jAxis.copy(f.dir).applyQuaternion(joinRotation.invert());
        const dx=jAxis.x*x,dy=jAxis.y*y,rad=Math.hypot(dx,dy);
        if(rad>0){
          const a=(.5*(f.ahead+f.behind)/rad-1)*remaining;
          const b=(f.ahead-f.behind)*remaining/(2*rad*(1-.171));
          const footprint=[dx/rad,dy/rad,a,Math.max(-(.77+a)/2,Math.min((.77+a)/2,b))];
          draw(s,key,p,n,x,y,z,Math.min(-1e-8,shape),vol,key,footprint);return;
        }
      }
      draw(s,key,p,n,x,y,z,shape,vol,key);return;
    }
    if(!j||j.footprint||key!==(j.part??0)||age<0||age>=j.settle){draw(s,key,p,n,x,y,z,shape,vol,key);return;}
    const f=Math.min(1,age/j.bridge),v=j.fraction*(1-f)**2;
    // Keep two connected lobes only during the inertial bridge interval.
    // Both optical lobes share one owner; their volumes sum to its liquid.
    const scale=Math.cbrt(1-v),ring=1+.17*Math.sin(2*Math.PI*age/j.period)*Math.exp(-4.6*age/j.settle);
    jPos.copy(p).addScaledVector(n,-z*(1-scale*ring));
    draw(s,key,jPos,n,x*scale/Math.sqrt(ring),y*scale/Math.sqrt(ring),z*scale*ring,shape,vol,key);
    if(v<=.0001)return;
    jOther.copy(j.offset).multiplyScalar(1-f).add(jPos);
    const size=Math.cbrt(3*vol*v/(4*Math.PI))/metres;
    const oldScale=Math.cbrt(vol*v/j.donorVolume);
    draw(s,-4,jOther,j.donorAxis,j.donorWide*oldScale,j.donorWide*oldScale,j.donorLong*oldScale,j.donorShape,vol,key);
    jAxis.subVectors(jOther,jPos);const length=jAxis.length();if(!length)return;
    jAxis.divideScalar(length);jOther.lerp(jPos,.5);
    const width=Math.min(size,x)*Math.max(.025,f**j.exponent);
    draw(s,-3,jOther,jAxis,width,width,length*.5,2,vol,key);
  }
  function renderLens(s,key,p,n,x,y,z,shape,volume,ownerPart,footprint){
    if(key===0){
      const d=s.seat;d.primary??=point();d.primary.copy(p);d.primaryRadius=x;
    }
    const previous=visible.length;
    const saved=part;part=key;lens(s.seat.id,p,n,x,y,z,shape,ownerPart,footprint);part=saved;
    // A host that is rendered at a single instant can opt its attached
    // lenses into that same pose. Never change the integration or contacts.
    if(world.sharpContact && visible.length>previous){
      const item=visible[previous];
      item.site=world.sharpContact(s,key,shape);
      item.sharp=Boolean(item.site);
    }
  }
  let recordedInput;
  function shake(time){
    if(world.inputTime)return motion.shake();
    if(!Number.isFinite(time)||time<0)throw RangeError('Pass the shake time in scene seconds');
    recordedInput={shakes:[...(recordedInput?.shakes??[]),time]};
    return 1;
  }
  function update(clock,pose=()=>{},pointer){
    const interactive=pointer===true;
    if(interactive&&!world.inputTime)throw Error('Use a time-stamped shake or a pointer timeline');
    if(!interactive)motion.replay(pointer||recordedInput);
    const place=world.framePose ? world.framePose(pose) : pose;
    function poseAt(t){if(!world.staticSurface)poseVersion++;place(t);}
    let now=clock;
    function sample(time){
      const {states,residual,time:physicalClock}=motion.update(time,poseAt,interactive);
      now=physicalClock;latestTime=now;latestExtra=residual;visible.length=0;
      current=states;
      for(const s of states){s.seat.primaryRadius=0;describe(s,now,residual,renderLens);}
      return visible;
    }
    if(shutter){
      const blurred=shutter.update(clock,interactive,sample);
      let n=0;for(const item of visible)if(!blurred.has(item.key))visible[n++]=item;
      visible.length=n;
    }else sample(clock);
    afterPose?.(current,now);
    visible.sort((a,b)=>b.p.z-a.p.z);
    mesh.userData.liquid??=[];mesh.userData.liquid.length=visible.length;
    visible.forEach((d,i)=>{
      mesh.userData.liquid[i]=d;
      mesh.setMatrixAt(i,d.matrix);centers.setXYZ(i,d.p.x,d.p.y,d.p.z);
      if(footprints){const o=i*stride;footprints.array.fill(0,o,o+stride);if(d.footprint)footprints.array.set(d.footprint,o);}
      pendants.setX(i,d.shape);tags.setX(i,176+d.id);
    });
    mesh.count=lenses.count=visible.length;mesh.visible=lenses.visible=visible.length>0;
    if(visible.length){
      mesh.instanceMatrix.addUpdateRange(0,visible.length*16);
      contacts.addUpdateRange(0,visible.length*5);
      if(footprints){footprints.addUpdateRange(0,visible.length*stride);footprints.needsUpdate=true;}
      mesh.instanceMatrix.needsUpdate=true;contacts.needsUpdate=true;
    }
  }
  // The gauge can request every unclipped primitive. Ordinary state reads
  // use the primary pose already emitted by the closing shutter sample.
  const probeRotation=new Quaternion();
  mesh.userData.waterSurfaces=()=>current.map(s=>{
    const bodies=[];
    describe(s,latestTime,latestExtra,(s,piece,p,n,x,y,z,shape,volume,component,footprint)=>{
      bodies.push({part:component,piece,footprint,center:p.toArray(),axis:n.toArray(),rotation:shape<0?capOrientation(probeRotation,n,physics.down).toArray():undefined,r:x,ry:y,h:z,shape,volume:volume*1e9});
    });
    return bodies;
  });
  return {mesh,lenses,exposureMesh:shutter?.mesh,update,shake,changedAt:motion.changedAt,invalidate:motion.reset,state:()=>{
    const result=current.map(s=>{
      const d=s.seat;
      return {id:d.id,kind:d.kind,leaf:d.leaf,contactAngle:physics.contactAngle,segments:physics.segments,metres,r:d.primaryRadius??0,
      join:s.join?{time:s.join.time,from:s.join.from,volumes:s.join.volumes,bridge:s.join.bridge,settle:s.join.settle}:null,
      events:s.events,hanging:!!d.hanging,stage:s.stage,age:s.age,hit:s.hit?{time:s.hit.t,kind:s.hit.site.kind,leaf:s.hit.site.leaf,at:s.hit.site.at.toArray(),volume:s.hit.volume*1e9,incoming:s.hit.incoming*1e9,speed:s.hit.speed,normalSpeed:s.hit.normalSpeed,we:s.hit.we,re:s.hit.re,diameter:s.hit.diameter*1000,peak:s.hit.peak,uptake:s.hit.uptake,press:s.hit.press,footprint:s.hit.footprint,wet:s.hit.wet,wick:s.hit.wick}:null,
      flowSpeed:s.stage==='slide'?(s.flowSpeed??0):0,filmVolume:(s.filmVolume??0)*1e9,volume:s.main*1e9,residue:s.residue*1e9,slide:s.slide,slideStart:s.slideStart,staticRatio:s.staticRatio,looseAt:s.looseAt,
      route:s.edge?{length:s.edge.length,from:s.edge.chain?.[0].at.toArray(),to:s.edge.chain?.at(-1).at.toArray()}:null,
      receiver:s.receiver?.kind??null,foot:d.foot.toArray(),center:d.primaryRadius?d.primary.toArray():(d.world.y<-99?null:d.world.toArray())};
    });
    // Optional readback, on demand in the same frame. Numeric entries remain
    // plain objects, cheap to inspect or serialize during normal playback.
    result.bodies=mesh.userData.waterSurfaces;
    return result;
  }};

}

