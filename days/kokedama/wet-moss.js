import {BufferAttribute} from 'three/webgpu';
import {attribute, materialRoughness, mix, positionGeometry, vec3, vec4} from 'three/tsl';
import {impactAt} from './water-impact.js';

// Sparse material coordinates on the existing shoots. Only a newly hit
// neighbourhood needs a spatial search. Settled wet vertices stay on the GPU.
export function makeWetMoss(ball,matte){
  const surfaces=[],materials=new Set(),cache=new Map();
  for(const mesh of ball.children){
    const spring={'Cushion shoots':1,'Fine moss tips':1,'Arching moss':.95,'Moss cushions':.38,'Peat':0}[mesh.name];
    if(spring===undefined)continue;
    const g=mesh.geometry,p=g.attributes.position;
    // In r187 DynamicDrawUsage uploads the entire array on every draw,
    // even after a wet patch has settled. Explicit version/range updates
    // below cover both impact and rewind without touching the dry vertices.
    // Two normalized 16-bit lanes occupy a single four-byte vertex fetch.
    // One displacement step is 0.00076 mm at the scale of the ball.
    const water=new BufferAttribute(new Uint16Array(p.count*2),2,true);
    g.setAttribute('surfaceWater',water);
    surfaces.push({p,water,spring,previous:new Set(),next:new Set()});
    if(materials.has(mesh.material))continue;
    materials.add(mesh.material);
    const mat=mesh.material,field=attribute('surfaceWater','vec2');
    mat.positionNode=positionGeometry.sub(positionGeometry.normalize().mul(field.y));
    const wet=field.x.clamp();
    // The same window, shadow and microfacet BRDF now illuminate dry and
    // wet shoots. Wet tissue scatters less diffuse light and has a smoother
    // reflective surface. Existing room transport reads this pigment too.
    mat.colorNode=mat.colorNode.mul(vec3(.39,.31,.40).mul(wet).oneMinus());
    mat.roughnessNode=mix(materialRoughness,.27,wet);
    if(matte){
      const base=mat.outputNode;
      mat.outputNode=vec4(base.rgb,wet.greaterThan(.075).select(64,base.a));
    }
  }
  let last='';
  function neighbourhood(h){
    const c=h.site.at,R=h.footprint/ball.scale.y;
    const key=[c.x,c.y,c.z,R].map(x=>Math.round(x*1e5)).join(',');
    let entry=cache.get(key);
    if(entry)return entry;
    const normal=c.clone().normalize();
    entry=surfaces.map(({p,spring})=>{
      const ids=[],dist=[],heights=[],film=[];
      for(let i=0;i<p.count;i++){
        const x=p.getX(i)-c.x,y=p.getY(i)-c.y,z=p.getZ(i)-c.z;
        if(Math.abs(x)>R+.15||Math.abs(y)>R+.15||Math.abs(z)>R+.15)continue;
        const height=x*normal.x+y*normal.y+z*normal.z;
        if(height<-.15||height>.09)continue;
        const d=Math.sqrt(Math.max(0,x*x+y*y+z*z-height*height));
        if(d>R*1.18)continue;
        ids.push(i);dist.push(d);
        // The capillary front wets the exposed shoot layer. Deeper stems
        // can flex without acquiring a visible surface film.
        film.push(Math.max(0,Math.min(1,(height+.055)/.037,(.04-height)/.026)));
        heights.push(Math.min(1,Math.max(.12,1+height*7))*spring);
      }
      return {ids,dist,heights,film};
    });
    if(cache.size>100)cache.clear();cache.set(key,entry);return entry;
  }
  function update(states,clock){
    const hits=[];
    let signature='';
    for(const s of states)for(const h of s.marks)if(h.site.kind==='moss'){
      const age=Math.max(0,clock-h.t),a=impactAt(h,age);
      signature+=s.seat.id+'/'+h.t+'/'+h.site.at.x+'/'+h.site.at.z+'/'+(a.settled?'s':age)+';';
      hits.push({h,a});
    }
    if(signature===last)return;last=signature;
    for(const s of surfaces){
      s.next.clear();
      for(const i of s.previous){s.water.array[i*2]=0;s.water.array[i*2+1]=0;}
    }
    for(const {h,a} of hits){
      const entries=neighbourhood(h),R=a.radius/ball.scale.y;
      for(let k=0;k<surfaces.length;k++){
        const s=surfaces[k],e=entries[k],values=s.water.array;
        for(let j=0;j<e.ids.length;j++){
          const f=Math.max(0,1-(e.dist[j]/R)**2);
          if(!f)continue;
          const id=e.ids[j],i=id*2;
          s.next.add(id);
          values[i]=Math.min(65535,values[i]+Math.round(65535*f*.96*e.film[j]));
          values[i+1]=Math.min(65535,values[i+1]+Math.round(65535*a.press*e.heights[j]*f*f/ball.scale.y));
        }
      }
    }
    for(const s of surfaces){
      let first=-1,prev=-1;
      // Vertices of a single shoot are contiguous in the original mesh.
      for(const id of Array.from(new Set([...s.previous,...s.next])).sort((a,b)=>a-b)){
        if(first<0)first=id;
        if(prev>=0 && id-prev>120){s.water.addUpdateRange(first*2,(prev-first+1)*2);first=id;}
        prev=id;
      }
      if(first>=0){s.water.addUpdateRange(first*2,(prev-first+1)*2);s.water.needsUpdate=true;}
      [s.previous,s.next]=[s.next,s.previous];
    }
  }
  return {update};
}
