import { Matrix4, Triangle, Vector3 } from 'three/webgpu';

// A radial sample of the actual cushion and a local triangle index for bark.
// Moving blades use pairs of triangles along each serrated lobe.
export function waterReceivers(maple, ball, cord, suspended, posePoint) {
  const rows=48, cols=96, radii=new Float32Array(rows*cols);
  const p=new Vector3(), a=new Vector3(), b=new Vector3(), c=new Vector3(), nearest=new Vector3();
  const tri=new Triangle();
  function cell(v,length=v.length()){
    const j=Math.min(rows-1,Math.floor((v.y/length+1)*.5*rows));
    const i=Math.floor((Math.atan2(v.z,v.x)/(2*Math.PI)+.5)*cols)%cols;
    return Math.max(0,j)*cols+i;
  }
  for(const name of ['Peat','Cushion shoots','Arching moss']){
    const pos=ball.getObjectByName(name).geometry.attributes.position;
    for(let i=0;i<pos.count;i++){p.fromBufferAttribute(pos,i);const length=p.length(),k=cell(p,length);radii[k]=Math.max(radii[k],length);}
  }
  // The old radial maximum could seat a lens in the air above a neighbouring
  // shoot. Use it only for broad phase; the swept sphere must touch a triangle.
  const mossMeshes=['Peat','Moss cushions','Cushion shoots','Fine moss tips','Arching moss'].map(name=>ball.getObjectByName(name)).filter(Boolean);
  const mossCells=new Map(),pitch=.16;
  // Build a conservative triangle grid once. Searching a fresh voxel during
  // impact no longer walks all the shoots or allocates thousands of Triangles.
  const cellKey=(x,y,z)=>x+24+64*(y+24+64*(z+24));
  const mossPositions=mossMeshes.map(m=>m.geometry.attributes.position.array);
  const mossIndices=mossMeshes.map(m=>m.geometry.index.array);
  const faceStride=2**22,halo=.055;
  for(let m=0;m<mossMeshes.length;m++){
    const pa=mossPositions[m],idx=mossIndices[m];
    for(let i=0;i<idx.length;i+=3){
      const j=idx[i]*3,q=idx[i+1]*3,r=idx[i+2]*3;
      const xmin=Math.floor((Math.min(pa[j],pa[q],pa[r])-halo)/pitch),xmax=Math.floor((Math.max(pa[j],pa[q],pa[r])+halo)/pitch);
      const ymin=Math.floor((Math.min(pa[j+1],pa[q+1],pa[r+1])-halo)/pitch),ymax=Math.floor((Math.max(pa[j+1],pa[q+1],pa[r+1])+halo)/pitch);
      const zmin=Math.floor((Math.min(pa[j+2],pa[q+2],pa[r+2])-halo)/pitch),zmax=Math.floor((Math.max(pa[j+2],pa[q+2],pa[r+2])+halo)/pitch);
      for(let z=zmin;z<=zmax;z++)for(let y=ymin;y<=ymax;y++)for(let x=xmin;x<=xmax;x++){
        const k=cellKey(x,y,z);let bucket=mossCells.get(k);
        if(!bucket){bucket=[];mossCells.set(k,bucket);}bucket.push(m*faceStride+i);
      }
    }
  }
  const noFaces=[];
  function nearbyMoss(p){
    return mossCells.get(cellKey(Math.floor(p.x/pitch),Math.floor(p.y/pitch),Math.floor(p.z/pitch)))??noFaces;
  }
  const mossPoint=new Vector3(),mossNormal=new Vector3();
  const wood=new Map(), bin=v=>Math.floor(v/.105);
  const key=(i,j,k)=>((i+40)*100+j+40)*100+k+40;
  for(const mesh of maple.tree.children.slice(0,2)){
    const {position}=mesh.geometry.attributes,idx=mesh.geometry.index.array;
    for(let i=0;i<idx.length;i+=3){
      a.fromBufferAttribute(position,idx[i]);b.fromBufferAttribute(position,idx[i+1]);c.fromBufferAttribute(position,idx[i+2]);
      // Fine bark grain sits on the structural tubes.
      if(a.distanceToSquared(b)+a.distanceToSquared(c)<.00003)continue;
      const face=new Triangle(a.clone(),b.clone(),c.clone());
      for(let x=bin(Math.min(a.x,b.x,c.x)-.04);x<=bin(Math.max(a.x,b.x,c.x)+.04);x++)
        for(let y=bin(Math.min(a.y,b.y,c.y)-.04);y<=bin(Math.max(a.y,b.y,c.y)+.04);y++)
          for(let z=bin(Math.min(a.z,b.z,c.z)-.04);z<=bin(Math.max(a.z,b.z,c.z)+.04);z++){
            const k=key(x,y,z);if(!wood.has(k))wood.set(k,[]);wood.get(k).push(face);
          }
    }
  }
  const surfaces=maple.parts.map((part,id)=>{
    const small=id>=6, width=small?3:5;
    const lengths=small?maple.parts[id-6].lobeRows.map(n=>Math.ceil((n-1)/3)+1):part.lobeRows;
    const attr=part.geometry.attributes, tiles=[], vertices=new Map();let first=0;
    const vertex=i=>{
      if(!vertices.has(i))vertices.set(i,{at:new Vector3().fromBufferAttribute(attr.position,i),
        flex:attr.flex.getX(i),world:new Vector3(),stamp:-1});
      return vertices.get(i);
    };
    for(const length of lengths){
      for(let j=0;j<length-1;){
        const next=Math.min(length-1,j+Math.max(1,Math.round(length/5)));
        for(let col=0;col<width-1;col+=(width-1)/2){
          const e=col+(width-1)/2;
          const A=vertex((first+j)*width+col),B=vertex((first+j)*width+e);
          const C=vertex((first+next)*width+col),D=vertex((first+next)*width+e);
          tiles.push([A,B,C],[B,D,C]);
        }
        j=next;
      }
      first+=length;
    }
    return tiles;
  });
  const centers=surfaces.map(()=>new Vector3()), centerStamps=surfaces.map(()=>-1), tmp=new Vector3();
  const toBall=new Matrix4(), toCord=new Matrix4(), toTree=new Matrix4();
  let matrixStamp=-1;
  function seat(kind,at,normal,host,leaf,flex=0){
    return {kind,at:at.clone(),normal:normal.clone().normalize(),host,leaf,flex};
  }
  let poseStamp=0;
  function posed(id,v){
    if(v.stamp!==poseStamp){posePoint(id,v.at,v.flex,v.world);v.stamp=poseStamp;}
    return v.world;
  }
  function contact(world,r,ignore){
    // Many swept samples share one plant pose. dew.update has already
    // propagated all three world matrices before entering the solver.
    if(matrixStamp!==poseStamp){
      toBall.copy(ball.matrixWorld).invert();toCord.copy(cord.matrixWorld).invert();
      toTree.copy(suspended.matrixWorld).invert();matrixStamp=poseStamp;
    }
    p.copy(world).applyMatrix4(toBall);
    const l=p.length(), surface=radii[cell(p,l)]||1;
    if(l<=surface+r/ball.scale.y+.09){
      let best=(r/ball.scale.y)**2,found=false;
      for(const code of nearbyMoss(p)){
        const m=Math.floor(code/faceStride),i=code-m*faceStride,pa=mossPositions[m],idx=mossIndices[m];
        tri.a.fromArray(pa,idx[i]*3);tri.b.fromArray(pa,idx[i+1]*3);tri.c.fromArray(pa,idx[i+2]*3);
        tri.closestPointToPoint(p,nearest);const d=nearest.distanceToSquared(p);
        if(d>best)continue;
        best=d;found=true;mossPoint.copy(nearest);mossNormal.subVectors(p,nearest).normalize();
      }
      if(found)return seat('moss',mossPoint,mossNormal,ball);
    }
    p.copy(world).applyMatrix4(toCord);
    if(p.y>=0 && Math.hypot(p.x,p.z)<.008+r){
      const normal=nearest.set(p.x,0,p.z).normalize();
      p.x=normal.x*.008;p.z=normal.z*.008;return seat('cord',p,normal,cord);
    }
    p.copy(world).applyMatrix4(toTree);
    for(const f of wood.get(key(bin(p.x),bin(p.y),bin(p.z)))??[]){
      f.closestPointToPoint(p,nearest);
      if(nearest.distanceToSquared(p)<r*r)return seat('bark',nearest,tmp.subVectors(p,nearest),maple.tree);
    }
    for(let id=0;id<surfaces.length;id++){
      const pose=maple.poses[id];
      if(id===ignore||!pose.placement.w)continue;
      const g=maple.parts[id].geometry.boundingSphere;
      if(centerStamps[id]!==poseStamp){
        posePoint(id,g.center,.55,centers[id]);centerStamps[id]=poseStamp;
      }
      if(centers[id].distanceToSquared(world)>(g.radius+.16+r)**2)continue;
      for(const [v,w,u] of surfaces[id]){
        const aWorld=posed(id,v), bWorld=posed(id,w), cWorld=posed(id,u);
        // The expanded triangle box is a conservative sphere rejection.
        if(world.y+r<Math.min(aWorld.y,bWorld.y,cWorld.y)||world.y-r>Math.max(aWorld.y,bWorld.y,cWorld.y)||
           world.x+r<Math.min(aWorld.x,bWorld.x,cWorld.x)||world.x-r>Math.max(aWorld.x,bWorld.x,cWorld.x)||
           world.z+r<Math.min(aWorld.z,bWorld.z,cWorld.z)||world.z-r>Math.max(aWorld.z,bWorld.z,cWorld.z))continue;
        tri.a.copy(aWorld);tri.b.copy(bWorld);tri.c.copy(cWorld);
        tri.closestPointToPoint(world,nearest);
        if(nearest.distanceToSquared(world)>r*r)continue;
        tri.getBarycoord(nearest,tmp);
        const at=a.copy(v.at).multiplyScalar(tmp.x).addScaledVector(w.at,tmp.y).addScaledVector(u.at,tmp.z);
        const normal=b.subVectors(w.at,v.at).cross(c.subVectors(u.at,v.at)).normalize();
        tri.getNormal(c);if(c.dot(nearest.subVectors(world,tri.a))<0)normal.negate();
        return seat('leaf',at,normal,null,id,tmp.x*v.flex+tmp.y*w.flex+tmp.z*u.flex);
      }
    }
    return null;
  }
  // Query the existing triangle grid for actual shoot vertices. The halo
  // guarantees completeness in the current cell up to its nearest boundary
  // plus halo. Expand if a neighbouring retained meniscus excludes that set.
  const shootGroups=new Set(mossMeshes.map((m,i)=>['Cushion shoots','Arching moss'].includes(m.name)?i:-1).filter(i=>i>=0));
  contact.nearestShoot=(target,occupied,clearance)=>{
    const ix=Math.floor(target.x/pitch),iy=Math.floor(target.y/pitch),iz=Math.floor(target.z/pitch);
    let best=Infinity;const found=new Vector3(),guard=clearance*clearance;
    for(let ring=0;ring<32;ring++){
      for(let z=-ring;z<=ring;z++)for(let y=-ring;y<=ring;y++)for(let x=-ring;x<=ring;x++){
        if(Math.max(Math.abs(x),Math.abs(y),Math.abs(z))!==ring)continue;
        for(const code of mossCells.get(cellKey(ix+x,iy+y,iz+z))??noFaces){
          const m=Math.floor(code/faceStride);if(!shootGroups.has(m))continue;
          const first=code-m*faceStride,idx=mossIndices[m],xyz=mossPositions[m];
          for(let k=0;k<3;k++){
            p.fromArray(xyz,3*idx[first+k]);const dist=p.distanceToSquared(target);
            if(dist>=best||occupied.some(s=>s.at.distanceToSquared(p)<guard))continue;
            best=dist;found.copy(p);
          }
        }
      }
      if(best<=(ring*pitch+halo)**2)return found;
    }
    throw Error('No exposed moss shoot at wetting front');
  };
  contact.newPose=()=>{poseStamp++;};
  return contact;
}
