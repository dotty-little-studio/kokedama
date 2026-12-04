import {Matrix4,Quaternion,Vector3} from 'three/webgpu';

// Support of the latitude rings used by the optical mesh, revolved around its
// local Z axis. Circumscribing the 16-sided longitude polygons errs outward
// by at most 1.9% of a radius. The base disk of a sessile cap is included.
const levels=[1,.96,.87,.70,.45,.13,-.22,-.49,-.72,-.91,-1];
const across=new Vector3(),uphill=new Vector3(),basis=new Matrix4(),forward=new Vector3(0,0,1);
export function capOrientation(rotation,axis,down){
  across.crossVectors(axis,down);
  if(across.lengthSq()<1e-12)return rotation.setFromUnitVectors(forward,axis);
  across.normalize();uphill.crossVectors(axis,across);
  return rotation.setFromRotationMatrix(basis.makeBasis(across,uphill,axis));
}
// A rounded toe with a broad centre and a shoulder tangent to the old rim.
export function toeOffset(x,y,dx,dy,width){
  const u=Math.max(0,(x*dx+y*dy-.18)/.82);
  const v=(-x*dy+y*dx)/width;
  return u*u*Math.max(0,1-v**4)**2;
}
// CPU counterpart of WaterSurface's tangent-plane and height transform.
export function joinedPoint(out,x,y,z,j){
  const [dx,dy,a,b]=j,s=x*dx+y*dy,c=1/(1+.30*a);
  const along=s*(1+a)+b*(s*s-.171);
  out.set((x-dx*s)*c+dx*along,(y-dy*s)*c+dy*along,(z+1)/(c*Math.max(.22,1+a+2*b*s))-1);
  if(j[6]>0){
    const ex=j[4],ey=j[5],shift=j[6]*toeOffset(out.x,out.y,ex,ey,j[7]);
    out.x+=ex*shift;out.y+=ey*shift;
  }
  return out;
}
export function contactGeometry(contactAngle,segments=16,down){
  const theta=contactAngle*Math.PI/180;
  const profiles=[0,1,2].map(type=>levels.map((z,i)=>{
    if(type===0){const a=theta*i/9;return i===10?[0,-1]:[Math.sin(a)/Math.sin(theta),2*(Math.cos(a)-Math.cos(theta))/(1-Math.cos(theta))-1];}
    return [Math.sqrt(1-z*z)*(type===1?1-.055*z:1),z];
  }));
  const zAxis=new Vector3(0,0,1),rotation=new Quaternion();
  function envelope(){return {p:new Vector3(),axis:new Vector3(),u:new Vector3(),v:new Vector3(),wide:0,ry:0,long:0,shape:0,bound:0};}
  function setEnvelope(b,p,axis,wide,long,shape,ry=wide,footprint){
    b.footprint=footprint;
    b.p.copy(p);b.axis.copy(axis);b.wide=wide;b.ry=ry;b.long=long;b.shape=shape;
    if(wide!==ry||shape<0){
      if(shape<0 && down)capOrientation(rotation,axis,down);else rotation.setFromUnitVectors(zAxis,axis);
      b.u.set(1,0,0).applyQuaternion(rotation);b.v.set(0,1,0).applyQuaternion(rotation);
    }
    const span=Math.max(wide,ry);
    b.bound=shape<0?Math.hypot(span*(1-shape),long):shape===0?Math.hypot(span,long):Math.max(span*1.055,long)*(shape>2.5?2:1);
    if(footprint)b.bound*=1+Math.abs(footprint[2])+Math.abs(footprint[3])+(footprint[6]??0);
    return b;
  }
  const radial=new Vector3(),tmp=new Vector3(),neg=new Vector3(),direction=new Vector3();
  const directions=Array.from({length:segments},(_,j)=>[Math.cos(j*(2*Math.PI/segments)),Math.sin(j*(2*Math.PI/segments))]);
  const pt=new Vector3();
  function support(b,d,out){
    if(b.shape<0){
      const q=-b.shape,dx=d.dot(b.u)*b.wide,dy=d.dot(b.v)*b.ry,dz=d.dot(b.axis)*b.long;
      let best=-Infinity,bx=0,by=0,bz=0;
      for(const [r,z] of profiles[0])for(const [u,v] of directions){
        let x=r*u*(1-q*r*v),y=r*v-q*.48*(z+1),h=z;
        if(b.footprint){joinedPoint(pt,x,y,z,b.footprint);x=pt.x;y=pt.y;h=pt.z;}
        const projection=dx*x+dy*y+dz*h;
        if(projection>best){best=projection;bx=x;by=y;bz=h;}
      }
      return out.copy(b.p).addScaledVector(b.u,bx*b.wide).addScaledVector(b.v,by*b.ry).addScaledVector(b.axis,bz*b.long);
    }
    const axial=d.dot(b.axis);radial.copy(d).addScaledVector(b.axis,-axial);
    const w=radial.length(),oval=b.wide!==b.ry;
    const dx=oval?d.dot(b.u):0,dy=oval?d.dot(b.v):0;
    const width=oval?Math.hypot(dx*b.wide,dy*b.ry):b.wide*w;let best=-Infinity,r=0,z=0;
    for(const [initial,v] of profiles[Math.min(2,Math.floor(b.shape))]){
      const u=b.shape>2.5?initial*(Math.max(.015,b.shape-3)+1.3*Math.abs(v)**1.7):initial;
      const value=u*width+v*b.long*axial;
      if(value>best){best=value;r=u;z=v;}
    }
    out.copy(b.p).addScaledVector(b.axis,z*b.long);
    if(oval&&width)return out.addScaledVector(b.u,r*dx*b.wide*b.wide/width).addScaledVector(b.v,r*dy*b.ry*b.ry/width);
    return out.addScaledVector(radial,w?r*b.wide/w:0);
  }
  // GJK closest simplex in Minkowski space. A separating support plane
  // proves a gap, including above a flat foot and beside a swinging pendant.
  const pts=Array.from({length:4},()=>new Vector3()),a=new Vector3(),ab=new Vector3(),ac=new Vector3(),ad=new Vector3(),ao=new Vector3(),face=new Vector3(),edge=new Vector3();
  function line(A,B){
    ab.subVectors(B,A);ao.copy(A).negate();
    if(ab.dot(ao)<=0){pts[0].copy(A);direction.copy(ao);return 1;}
    direction.crossVectors(ab,ao).cross(ab);
    pts[0].copy(B);pts[1].copy(A);return 2;
  }
  function triangle(A,B,C){
    ab.subVectors(B,A);ac.subVectors(C,A);ao.copy(A).negate();face.crossVectors(ab,ac);
    if(edge.crossVectors(face,ac).dot(ao)>0){
      if(ac.dot(ao)>0)return line(A,C);
      return line(A,B);
    }
    if(edge.crossVectors(ab,face).dot(ao)>0)return line(A,B);
    if(face.dot(ao)>0){pts[0].copy(C);pts[1].copy(B);direction.copy(face);}
    else {pts[0].copy(B);pts[1].copy(C);direction.copy(face).negate();}
    pts[2].copy(A);return 3;
  }
  const B=new Vector3(),C=new Vector3(),D=new Vector3();
  function touching(x,y){
    if(x.p.distanceToSquared(y.p)>(x.bound+y.bound)**2)return false;
    direction.subVectors(y.p,x.p);if(direction.lengthSq()<1e-18)return true;
    let n=0;
    for(let i=0;i<28;i++){
      if(direction.lengthSq()<1e-22)return true;
      direction.normalize();
      support(x,direction,a);support(y,neg.copy(direction).negate(),tmp);a.sub(tmp);
      if(a.dot(direction)<-1e-8)return false;
      if(!n){pts[0].copy(a);direction.copy(a).negate();n=1;continue;}
      B.copy(pts[n-1]);
      if(n===1){n=line(a,B);continue;}
      C.copy(pts[n-2]);
      if(n===2){n=triangle(a,B,C);continue;}
      D.copy(pts[0]);ao.copy(a).negate();
      let outside=false;
      for(const [u,v,op] of [[B,C,D],[C,D,B],[D,B,C]]){
        face.crossVectors(ab.subVectors(u,a),ac.subVectors(v,a));
        if(face.dot(ad.subVectors(op,a))>0)face.negate();
        if(face.dot(ao)>1e-15){n=triangle(a,u,v);outside=true;break;}
      }
      if(!outside)return true;
    }
    return true;
  }

  return {envelope,setEnvelope,touching};
}
