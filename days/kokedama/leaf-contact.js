import { DataTexture, FloatType, Matrix4, RGBAFormat, Triangle, Vector3 } from 'three/webgpu';
import { Fn, If, float, instanceIndex, int, ivec2, normalLocal, positionLocal,
  textureLoad, vertexIndex } from 'three/tsl';
import { physics } from './water-motion.js';

// Use the identical material coordinate for the physical anchor and for a
// wet footprint left on the blade at the end of a slide.
export function address(d,edge,f,at,n) {
  at.copy(d.at);n.copy(d.normal);let flex=d.flex;
  if(edge&&f>0){
    const len=edge.length*f,chain=edge.chain;
    let i=1;while(i+1<chain.length && chain[i].length<len)i++;
    const a=chain[i-1],b=chain[i],u=(len-(a.length??0))/(b.length-(a.length??0));
    at.lerpVectors(a.at,b.at,u);n.lerpVectors(a.normal,b.normal,u).normalize();flex=a.flex+(b.flex-a.flex)*u;
  }
  return flex;
}
const films=new WeakMap();
function filmSite(film) {
  if(!film)return null;
  const {site,edge,f}=film;
  if(site.kind!=='leaf'||!edge||!(f>0))return site;
  const previous=films.get(edge);
  if(previous?.f===f && previous.site===site)return previous.point;
  const point={...site,at:V(),normal:V()};
  point.flex=address(site,edge,f,point.at,point.normal);
  films.set(edge,{site,f,point});
  return point;
}

// Kokedama renders the blade at the end of the exposure. Keep a contact
// sharp for as long as it is carried by that same blade (including a fall).
export function sharpContact(s,part,shape) {
  if(shape===2 || part>=1000)return null;
  const site=part>=2?filmSite(s.deposits[part-2]):
    (s.stage==='landed'||s.stage==='wicked'?s.receiver:s.contact??s.seat);
  return site?.leaf===undefined ? null : site;
}

const V=()=>new Vector3();
const angle=physics.contactAngle*Math.PI/180;
const cos=Math.cos(angle),sin=Math.sin(angle);

// Each meridian supplies its wet edge, displacement and corrections to
// the tangent and normal. The fifth-degree interpolation has zero
// displacement and derivative at the pole, so the crown stays spherical.
// At the rim its tangent meets the individual leaf facet at the maple angle.
function contactNode(table,stride) {
  return Fn(()=>{
    const row=int(instanceIndex),ring=int(vertexIndex).div(int(stride));
    const start=int(vertexIndex).mod(int(stride)).mul(4);
    const rim=textureLoad(table,ivec2(start,row));
    const p=positionLocal.toVar();
    If(rim.w.greaterThan(0),()=>{
      const u=float(ring).div(9).min(1);
      const weight=u.pow(4).mul(u.mul(-4).add(5));
      const tangent=textureLoad(table,ivec2(start.add(1),row)).xyz;
      const delta=textureLoad(table,ivec2(start.add(2),row)).xyz;
      // The leaf closes the volume. A fan to the old planar centre
      // would render a second, air-facing disc across every folded rib.
      const edge=textureLoad(table,ivec2(start.add(3),row)).xyz;
      const shift=rim.xyz.mul(weight).add(tangent.mul(u.pow(4).mul(u.sub(1))));
      p.assign(ring.equal(int(10)).select(edge,p.add(shift)));
      normalLocal.assign(normalLocal.normalize().add(delta.mul(u.pow(5))).normalize());
    });
    return p;
  })();
}

// A lobe is a narrow indexed strip. Reconstruct only its deformed vertices
// using the *same* interpolated quaternion and breathing term as Maple.
// A secondary blade has three vertices across each row instead of five.
function patches(maple,posePoint) {
  const cache=maple.parts.map((part,id)=>{
    const {position,stalk,flex}=part.geometry.attributes;
    const rows=id<6?part.lobeRows:maple.parts[id-6].lobeRows.map(n=>Math.ceil((n-1)/3)+1);
    const width=id<6?5:3, points=[],triangles=rows.map(()=>[]);
    let last=0;
    const limits=rows.map(n=>last+=n*width);
    const idx=part.geometry.index.array;
    for(let k=0;k<idx.length;k+=3){
      const a=idx[k],b=idx[k+1],c=idx[k+2];
      if(stalk.getX(a))continue;
      const lobe=limits.findIndex(end=>a<end);
      const vertex=i=>points[i]??={at:V().fromBufferAttribute(position,i),flex:flex.getX(i),p:V(),frame:-1};
      const va=vertex(a),vb=vertex(b),vc=vertex(c);
      const rest=new Triangle(va.at,vb.at,vc.at);
      rest.posed=new Triangle(va.p,vb.p,vc.p);
      rest.vertices=[va,vb,vc];
      triangles[lobe].push(rest);
    }
    return {triangles};
  });
  const local=V(),arm=V(),hinge=V();
  function vertex(v,id,frame) {
    if(v.frame===frame)return;
    v.frame=frame;
    const fold=maple.folds[id],scale=maple.poses[id].placement.w;
    local.copy(v.at);
    if(fold.origin.w>0){
      arm.copy(local).sub(fold.origin);
      const sign=Math.sign(arm.dot(fold.side));
      hinge.copy(fold.turn).multiplyScalar(sign);
      local.copy(arm).applyQuaternion({x:hinge.x,y:hinge.y,z:hinge.z,w:fold.turn.w}).add(fold.origin);
    }
    posePoint(id,local,v.flex,v.p);
    if(scale!==1){
      const root=maple.parts[id].pivot.getWorldPosition(arm);
      v.p.sub(root).multiplyScalar(scale).add(root);
    }
  }
  const nearby=[],nearest=V(),landingLobes=new WeakMap();
  function lobeOf(patch,site) {
    if(site.lobe!==undefined)return site.lobe;
    if(landingLobes.has(site))return landingLobes.get(site);
    // A secondary impact may arrive without a chart address. Reconstruct
    // it on the rest mesh to avoid jumping onto a neighbouring finger.
    let best=Infinity,which=0;
    patch.triangles.forEach((group,index)=>{
      for(const t of group){
        const d=t.closestPointToPoint(site.at,nearest).distanceToSquared(site.at);
        if(d<best){best=d;which=index;}
      }
    });
    landingLobes.set(site,which);
    return which;
  }
  function pose(tri,id,frame) {
    for(const v of tri.vertices)vertex(v,id,frame);
    return tri.posed;
  }
  function near(site,foot,radius,frame){
    nearby.length=0;
    const id=site.leaf,patch=cache[id],r2=(radius*2+.001)**2;
    for(const rest of patch.triangles[lobeOf(patch,site)]){
      const tri=frame?pose(rest,id,frame):rest;
      if(tri.closestPointToPoint(foot,nearest).distanceToSquared(foot)>=r2)continue;
      const {a,b,c}=tri;
      tri.loX=Math.min(a.x,b.x,c.x);tri.hiX=Math.max(a.x,b.x,c.x);
      tri.loY=Math.min(a.y,b.y,c.y);tri.hiY=Math.max(a.y,b.y,c.y);
      tri.loZ=Math.min(a.z,b.z,c.z);tri.hiZ=Math.max(a.z,b.z,c.z);
      nearby.push(tri);
    }
    return nearby;
  }
  return {near,pose};
}

export function fitLeafContacts(maple,posePoint,{mesh,lenses}) {
  const stride=mesh.geometry.userData.radialSegments+1,cols=4*stride;
  const data=new Float32Array(mesh.instanceMatrix.count*cols*4);
  const table=new DataTexture(data,cols,mesh.instanceMatrix.count,RGBAFormat,FloatType);
  table.generateMipmaps=false;
  mesh.material.positionNode=lenses.material.positionNode=contactNode(table,stride);
  const patch=patches(maple,posePoint),cap=mesh.geometry.attributes.cap;
  const origin=V(),up=V(),foot=V(),point=V(),projected=V(),axis=V(),radial=V();
  const nearest=V(),normal=V(),dir=V(),tangent=V(),diff=V(),delta=V();
  const M=new Matrix4();
  let frame=0,previous=0;
  function closest(faces,p) {
    let best=Infinity,face;
    for(const tri of faces){
      const x=Math.max(0,p.x-tri.hiX,tri.loX-p.x);
      const y=Math.max(0,p.y-tri.hiY,tri.loY-p.y);
      const z=Math.max(0,p.z-tri.hiZ,tri.loZ-p.z);
      if(x*x+y*y+z*z>=best)continue;
      tri.closestPointToPoint(p,projected);
      const d=projected.distanceToSquared(p);
      if(d<best){best=d;nearest.copy(projected);face=tri;}
    }
    if(!face)return null;
    face.getNormal(normal);
    if(normal.dot(up)<0)normal.negate();
    return face;
  }
  // A straight edge between two seated vertices can still bridge a ridge.
  // Put a sample on each such bend, reclaiming vertices from flat portions
  // of the contact line. Keep the same mesh size in the two render passes.
  const count=stride-1,curve=Array.from({length:count},V);
  const mid=V(),candidate=V(),segment=V(),from=V();
  function trace(faces,radius,pinned=false) {
    for(let j=0;j<count;j++){
      point.fromBufferAttribute(cap,9*stride+j).applyMatrix4(M);
      closest(faces,point);
      // Preserve the wet radius along a steep face instead of squeezing
      // the part of the footprint which bends away from the midrib.
      point.subVectors(nearest,foot).setLength(radius).add(foot);
      closest(faces,point);
      curve[j].copy(nearest);
    }
    // The fixed footprint is solved once per blade. Moving contacts
    // use fewer iterations so they can be retraced every frame.
    const samples=pinned?4:3;
    for(let k=0;k<(pinned?18:8);k++){
      let high=.00028**2,cut=-1;
      for(let j=0;j<count;j++)for(let n=1;n<samples;n++){
        mid.lerpVectors(curve[j],curve[(j+1)%count],n/samples);
        closest(faces,mid);
        const error=nearest.distanceToSquared(mid);
        if(error>high){high=error;cut=j;candidate.copy(nearest);}
      }
      if(cut<0)break;
      let cost=Infinity,spare=-1;
      for(let j=0;j<count;j++){
        if(j===cut||j===(cut+1)%count)continue;
        const a=curve[(j+count-1)%count],b=curve[(j+1)%count];
        segment.subVectors(b,a);from.subVectors(curve[j],a);
        const u=Math.min(1,Math.max(0,from.dot(segment)/(segment.lengthSq()||1)));
        const deviation=from.addScaledVector(segment,-u).lengthSq();
        // Penalise a long chord and displacement far around the ring.
        const walk=Math.abs(j-cut-.5);
        const distance=Math.min(walk,count-walk);
        // Keep a corner if deleting it would cross air. A shallow turn
        // within a single facet costs much less than the same turn on a rib.
        mid.lerpVectors(a,b,.5);
        closest(faces,mid);
        const loss=mid.distanceToSquared(nearest);
        const score=loss+deviation*.018+.00005*segment.lengthSq()+distance*distance*1e-9;
        if(score<cost){cost=score;spare=j;}
      }
      if(cost>=high)break;
      const next=curve[spare].copy(candidate);
      if(spare<=cut)curve.copyWithin(spare,spare+1,cut+1);
      else curve.copyWithin(cut+2,cut+1,spare);
      curve[spare<=cut?cut:cut+1]=next;
    }
    // A serration can still lie between adjacent contact vertices. Project
    // the chord error back onto its endpoints, then constrain both to the
    // blade. Stop once the discrepancy is below 0.02 mm.
    for(let pass=0;pass<(pinned?9:4);pass++){
      let settled=true;
      for(let j=0;j<count;j++){
        const a=curve[j],b=curve[(j+1)%count];
        mid.lerpVectors(a,b,.5);
        closest(faces,mid);
        if(nearest.distanceToSquared(mid)<.0004**2)continue;
        settled=false;
        segment.subVectors(nearest,mid).multiplyScalar(1.4);
        point.addVectors(a,segment);closest(faces,point);a.copy(nearest);
        point.addVectors(b,segment);closest(faces,point);b.copy(nearest);
      }
      if(settled)break;
    }
  }
  // Material coordinates are invariant under the blade's turn and flutter.
  // Solve a pinned contact once on the rest mesh. Each rim point then needs
  // only the three barycentric weights of its own moving facet.
  const charts=new WeakMap(),right=V(),across=V(),at=V(),ref=V(),originAt=V();
  function chartFor(site,r) {
    const found=charts.get(site);
    if(found?.r===r)return found;
    foot.copy(site.at);up.copy(site.normal);
    if(site.out)right.copy(site.out);
    else if(Math.abs(up.x)<.9)right.set(1,0,0);
    else right.set(0,1,0);
    right.addScaledVector(up,-right.dot(up)).normalize();
    across.crossVectors(up,right);
    M.makeBasis(right,across,up).scale(at.set(r,r,r)).setPosition(at.copy(foot).addScaledVector(up,r));
    const faces=patch.near(site,foot,r,0);
    if(!faces.length)return null;
    trace(faces,r,true);
    const contacts=curve.map(p=>{
      const tri=closest(faces,p);
      const weights=tri.getBarycoord(nearest,V());
      return {tri,weights};
    });
    if(contacts.some(c=>!c.weights))return null;
    const chart={r,ref:right.clone().add(site.at),contacts};
    charts.set(site,chart);
    return chart;
  }
  function fixed(site,radius,i) {
    // A film left behind after release has its own smaller wet radius.
    const lens=mesh.userData.liquid[i];
    const r=lens.part>=2?lens.scale.x:site.r??lens.scale.x;
    if(!r||Math.abs(radius-r)>1e-6||maple.poses[site.leaf].placement.w!==1)return null;
    posePoint(site.leaf,site.at,site.flex,originAt);
    if(originAt.distanceToSquared(foot)>1e-12)return null;
    const chart=chartFor(site,r);
    mesh.getMatrixAt(i,M);
    up.copy(axis).normalize();foot.subVectors(origin,axis);
    if(!chart)return null;
    posePoint(site.leaf,chart.ref,site.flex,ref);
    right.subVectors(ref,originAt);
    right.addScaledVector(up,-right.dot(up)).normalize();
    across.crossVectors(up,right).multiplyScalar(radius);
    M.makeBasis(right.multiplyScalar(radius),across,axis).setPosition(origin);
    mesh.setMatrixAt(i,M);
    return chart.contacts;
  }
  return function fit() {
    ++frame;
    const list=mesh.userData.liquid;
    data.fill(0,0,previous*cols*4);
    previous=list.length;
    for(let i=0;i<list.length;i++){
      const lens=list[i],site=lens.site;
      if(!site||lens.shape!==0||site.kind!=='leaf'||!maple.poses[site.leaf].placement.w)continue;
      // Regrowing blades have a smaller matrix than the stored full-size lens.
      mesh.getMatrixAt(i,M);
      origin.setFromMatrixPosition(M);
      axis.setFromMatrixColumn(M,2);
      foot.subVectors(origin,axis);
      const height=axis.length(),radius=radial.setFromMatrixColumn(M,0).length();
      if(radius<1e-6||height<1e-6)continue;
      up.copy(axis).normalize();
      const contacts=fixed(site,radius,i),row=i*cols*4;
      let faces;
      if(!contacts){
        faces=patch.near(site,foot,radius,frame);
        if(!closest(faces,foot))continue;
        trace(faces,radius);
      }
      for(let j=0;j<stride;j++){
        point.fromBufferAttribute(cap,9*stride+j).applyMatrix4(M);
        if(contacts){
          const {tri,weights:w}=contacts[j%count];
          const surface=patch.pose(tri,site.leaf,frame);
          nearest.copy(surface.a).multiplyScalar(w.x).addScaledVector(surface.b,w.y).addScaledVector(surface.c,w.z);
          surface.getNormal(normal);
          if(normal.dot(up)<0)normal.negate();
        }else if(!closest(faces,curve[j%count]))continue;
        const o=row+j*16;
        nearest.toArray(data,o+12);
        diff.subVectors(nearest,point).toArray(data,o);data[o+3]=1;
        radial.subVectors(point,foot).normalize();
        dir.subVectors(nearest,foot);
        dir.addScaledVector(normal,-dir.dot(normal)).normalize();
        // The radial derivative of the undeformed 82 degree cap at the
        // contact line is R*(cot(theta)*radial - up) per radian.
        tangent.subVectors(dir,radial).multiplyScalar(cos/sin)
          .add(up).sub(normal).multiplyScalar(angle*radius).toArray(data,o+4);
        delta.subVectors(dir,radial).multiplyScalar(sin)
          .addScaledVector(normal,cos).addScaledVector(up,-cos).toArray(data,o+8);
      }
    }
    table.needsUpdate=true;
  };
}
