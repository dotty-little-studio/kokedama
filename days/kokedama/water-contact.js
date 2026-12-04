import {Quaternion,Triangle,Vector3} from 'three/webgpu';

const triangle=new Triangle(),nearest=new Vector3();
const rotation=new Quaternion();

// Freeze only the topology of the nearby lamina. Folding and flutter still
// act on its vertices at the requested time, exactly as in the leaf shader.
export function waterPatch(geometry,anchor,radius) {
  const {position,flex,stalk}=geometry.attributes,idx=geometry.index.array;
  const points=[],faces=[],indices=new Map();
  function add(id){
    if(!indices.has(id)){
      indices.set(id,points.length);
      const f=flex.getX(id);
      points.push({at:new Vector3().fromBufferAttribute(position,id),mix:Math.min(1,f),sway:f**1.6,p:new Vector3()});
    }
    return indices.get(id);
  }
  for(let i=0;i<idx.length;i+=3){
    const a=idx[i],b=idx[i+1],c=idx[i+2];
    if(stalk.getX(a)>0)continue;
    triangle.a.fromBufferAttribute(position,a);triangle.b.fromBufferAttribute(position,b);triangle.c.fromBufferAttribute(position,c);
    triangle.closestPointToPoint(anchor,nearest);
    if(nearest.distanceToSquared(anchor)>(radius*2.4+.045)**2)continue;
    faces.push([add(a),add(b),add(c)]);
  }
  return {points,faces};
}

export function posePatch(patch,leaf,pose,phase,center,inverseFrame){
  const {placement,base,tip}=pose,offset=leaf*1.21+.87;
  const wave=(Math.sin(phase*4*Math.PI+offset)-Math.sin(offset))*.019;
  for(const v of patch.points){
    const f=v.mix,z=wave*v.sway,p=v.p;
    rotation.set(base.x+(tip.x-base.x)*f,base.y+(tip.y-base.y)*f,base.z+(tip.z-base.z)*f,base.w+(tip.w-base.w)*f).normalize();
    p.copy(v.at);p.y+=.16*z;p.z+=z;p.applyQuaternion(rotation);
    p.x+=placement.x;p.y+=placement.y;p.z+=placement.z;
    p.sub(center).applyQuaternion(inverseFrame);
  }
}

// Maximum triangle height inside the circular footprint. Its maximum is
// either a vertex, an edge/circle crossing, or the uphill point on the rim.
function edgeHeight(a,b,r2,h){
  const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z;
  const a2=dx*dx+dy*dy;if(!a2)return h;
  const dot=a.x*dx+a.y*dy,w=a.x*a.x+a.y*a.y-r2,disc=dot*dot-a2*w;
  if(disc<0)return h;
  const root=Math.sqrt(disc),t=(-dot+(dz>=0?root:-root))/a2;
  if(t>=0&&t<=1)h=Math.max(h,a.z+t*dz);
  return h;
}
export function capHeight({points,faces},r){
  let high=0;const r2=r*r;
  for(const {p} of points)if(p.x*p.x+p.y*p.y<=r2)high=Math.max(high,p.z);
  for(const [ia,ib,ic] of faces){
    const a=points[ia].p,b=points[ib].p,c=points[ic].p;
    if(Math.max(a.z,b.z,c.z)<=high||Math.min(a.x,b.x,c.x)>r||Math.max(a.x,b.x,c.x)<-r||
        Math.min(a.y,b.y,c.y)>r||Math.max(a.y,b.y,c.y)<-r)continue;
    high=edgeHeight(a,b,r2,high);high=edgeHeight(b,c,r2,high);high=edgeHeight(c,a,r2,high);
    const ux=b.x-a.x,uy=b.y-a.y,uz=b.z-a.z,vx=c.x-a.x,vy=c.y-a.y,vz=c.z-a.z;
    const det=ux*vy-uy*vx;if(Math.abs(det)<1e-14)continue;
    const gx=(uz*vy-vz*uy)/det,gy=(ux*vz-vx*uz)/det,len=Math.hypot(gx,gy);
    if(len===0)continue;
    const x=r*gx/len-a.x,y=r*gy/len-a.y;
    const v=(x*vy-y*vx)/det,w=(ux*y-uy*x)/det;
    if(v>=0&&w>=0&&v+w<=1)high=Math.max(high,a.z+v*uz+w*vz);
  }
  return high;
}

// While the base and tip share a rotation, the only deformation left in
// leaf space is a small linear displacement along this one wind direction.
// Both endpoints bound the entire time bin: enlarge the test disk by the
// possible horizontal travel and add the maximum vertical travel. Blending
// their two bounds stays conservative and keeps the contact continuous.
const bins=12;
export function restingFootprint(seat){
  const basis=new Quaternion().setFromUnitVectors(new Vector3(0,0,1),seat.normal).invert();
  const wind=new Vector3(0,.16,1).applyQuaternion(basis);
  const sway=seat.flex**1.6,offset=Math.sin(seat.leaf*1.21+.87);
  const span=.038/bins,heights=new Float64Array(bins+1);
  let travel=0;
  for(const v of seat.patch.points)travel=Math.max(travel,Math.abs(v.sway-sway)*span);
  const radius=seat.r*1.04+travel*Math.hypot(wind.x,wind.y);
  for(let i=0;i<=bins;i++){
    const amplitude=.019*(-1-offset)+span*i;
    for(const v of seat.patch.points)
      v.p.copy(v.at).sub(seat.at).applyQuaternion(basis).addScaledVector(wind,(v.sway-sway)*amplitude);
    heights[i]=capHeight(seat.patch,radius)+travel*Math.abs(wind.z);
  }
  return sine=>{
    const at=(sine+1)*.5*bins,i=Math.min(bins-1,Math.floor(at)),f=at-i;
    return heights[i]+(heights[i+1]-heights[i])*f;
  };
}

// At the tip choose an outward separating plane of the posed lobe. A pear
// lies inside a 40-degree cone about its hanging axis, including its neck.
export function outwardAtTip(patch,out){
  for(let pass=0;pass<5;pass++){
    let violation=0;
    for(const {p} of patch.points){
      const d=p.dot(out),l=p.lengthSq();
      if(d>1e-7&&l>1e-12){out.addScaledVector(p,-d/l);violation=Math.max(violation,d);}
    }
    out.normalize();if(violation<1e-5)break;
  }
  return out;
}

