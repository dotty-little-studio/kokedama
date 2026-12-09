import {
  AddEquation, CustomBlending, FramebufferTexture, HalfFloatType, InstancedInterleavedBuffer,
  InstancedMesh, InterleavedBuffer, InterleavedBufferAttribute, LinearFilter, Matrix4, OneFactor, Quaternion, Vector3
} from 'three/webgpu';
import { texture } from 'three/tsl';

export function shutterSeconds(value){
  const v=Number(value??1);
  return Math.max(0,Math.min(1,Number.isFinite(v)?v:1))/60;
}

function poseMap(){
  const values=new Map(), keys=new Set();
  return {values,keys,time:0};
}
function capture(frame,visible,time){
  frame.time=time;frame.keys.clear();
  for(const lens of visible){
    frame.keys.add(lens.key);
    let pose=frame.values.get(lens.key);
    if(!pose){pose={matrix:new Matrix4(),position:new Vector3(),rotation:new Quaternion(),scale:new Vector3()};frame.values.set(lens.key,pose);}
    pose.matrix.copy(lens.matrix);pose.shape=lens.shape;pose.footprint=lens.footprint;
    pose.sharp=lens.sharp;
    pose.position.copy(lens.p);pose.rotation.copy(lens.rotation);pose.scale.copy(lens.scale);
  }
}
function read(frame,key){return frame.keys.has(key)?frame.values.get(key):null;}

// Physical poses are sampled on the camera clock. Each GPU instance is an
// ordinary round-18 lens at one time, with its quadrature weight in waterTag.
export function waterShutter(ctx,camera,occluder,optics,geometry,capacity,materialForPlate,intervals=8){
  if(!Number.isInteger(intervals)||intervals<1)throw RangeError('Positive integer shutter interval count required');
  const exposure=shutterSeconds(ctx.set.shutter);
  const snapshot=new FramebufferTexture(1,1);
  snapshot.type=HalfFloatType;
  snapshot.minFilter=snapshot.magFilter=LinearFilter;
  const material=materialForPlate(texture(snapshot));
  Object.assign(material,{depthTest:true,depthWrite:false,blending:CustomBlending,
    blendEquation:AddEquation,blendSrc:OneFactor,blendDst:OneFactor,
    blendEquationAlpha:AddEquation,blendSrcAlpha:OneFactor,blendDstAlpha:OneFactor});
  const geo=geometry.clone(),max=capacity*16;
  // Every temporal copy uses the same latitude rings. Cache the two neck
  // profile powers once per vertex instead of evaluating them per copy.
  const attributes=['position','normal','cap','capN','pear','pearN'];
  const vertices=geo.getAttribute('position').count,stride=3*attributes.length+2;
  const packed=new InterleavedBuffer(new Float32Array(vertices*stride),stride);
  for(const [j,name] of attributes.entries()){
    const a=geo.getAttribute(name);
    for(let i=0;i<vertices;i++){
      const off=i*stride+j*3;
      packed.array[off]=a.getX(i);packed.array[off+1]=a.getY(i);packed.array[off+2]=a.getZ(i);
    }
    geo.setAttribute(name,new InterleavedBufferAttribute(packed,3,j*3));
  }
  for(let i=0;i<vertices;i++){
    const z=packed.array[i*stride+2],off=(i+1)*stride-2;
    packed.array[off]=Math.abs(z)**1.7*1.3;
    packed.array[off+1]=Math.abs(z)**.7*Math.sign(z)*2.21;
  }
  geo.setAttribute('ligamentCurve',new InterleavedBufferAttribute(packed,2,stride-2));
  // Exposed lenses subtend only a few pixels. Reuse the physical profile,
  // retaining the contact latitude and its base; an octant chord at a
  // four-pixel radius departs from the arc by 0.30 px.
  const rings=[0,2,4,5,6,8,9,10],indices=[];
  for(let j=1;j<rings.length;j++)for(let i=0;i<16;i+=2){
    const a=17*rings[j-1]+i,b=a+2,c=17*rings[j]+i,d=c+2;
    if(j>1)indices.push(b,a,d);
    if(j<rings.length-1)indices.push(a,c,d);
  }
  if((geometry.userData.radialSegments??16)===16)geo.setIndex(indices);
  const info=new InstancedInterleavedBuffer(new Float32Array(max*5),5);
  geo.setAttribute('waterCenter',new InterleavedBufferAttribute(info,3,0));
  geo.setAttribute('pendant',new InterleavedBufferAttribute(info,1,3));
  geo.setAttribute('waterTag',new InterleavedBufferAttribute(info,1,4));
  const footStride=geometry.hasAttribute('waterPickup')?8:4;
  const fp=geometry.hasAttribute('waterFootprint')?new InstancedInterleavedBuffer(new Float32Array(max*footStride),footStride):null;
  if(footStride===8)geo.setAttribute('waterPickup',new InterleavedBufferAttribute(fp,4,4));
  if(fp)geo.setAttribute('waterFootprint',new InterleavedBufferAttribute(fp,4,0));
  const mesh=new InstancedMesh(geo,material,max);
  mesh.name='Water during exposure';mesh.frustumCulled=false;mesh.renderOrder=13;mesh.count=0;
  optics.plate.storeMultisampledColorBuffer=true;
  optics.plate.storeMultisampledDepthBuffer=true;
  const plate=optics.plate,backend=ctx.renderer.backend;
  let resolvedContext=null,plateGPU=null,colour=null,photoView=null;
  function fitPhoto(){
    if(snapshot.image.width===plate.width&&snapshot.image.height===plate.height)return;
    snapshot.dispose();snapshot.image.width=plate.width;snapshot.image.height=plate.height;snapshot.needsUpdate=true;
  }
  // In r187 the opaque pass already resolves the four colour samples. Send
  // that first resolve straight to the lens photograph, then resolve the
  // exposure pass to the usual plate. This saves a full HDR framebuffer copy.
  if(backend.isWebGPUBackend && plate.samples>1){
    const beginRender=backend.beginRender;
    backend.beginRender=function(context){
      if(context.renderTarget!==plate||!mesh.visible||!mesh.count)return beginRender.call(this,context);
      const gpu=this.get(context.textures[0]).texture;
      if(gpu!==plateGPU){
        colour=this._getRenderPassDescriptor(context).colorAttachments[0];
        if(!colour.resolveTarget)return beginRender.call(this,context);
        fitPhoto();snapshot.internalFormat=gpu.format;
        ctx.renderer.initTexture(snapshot);
        photoView=this.get(snapshot).texture.createView();
        plateGPU=gpu;
      }
      const target=colour.resolveTarget;
      colour.resolveTarget=photoView;
      try{beginRender.call(this,context);resolvedContext=context;}
      finally{colour.resolveTarget=target;}
    };
  }
  mesh.onBeforeRender=renderer=>{
    if(!mesh.count)return;
    const context=renderer._currentRenderContext;
    if(resolvedContext && context===resolvedContext){
      const data=backend.get(context),descriptor=data.descriptor;
      data.currentPass.end();
      const colour=descriptor.colorAttachments[0],depth=descriptor.depthStencilAttachment;
      colour.loadOp='load';colour.storeOp='discard';
      if(depth){depth.depthLoadOp='load';depth.depthStoreOp='discard';}
      data.currentPass=data.encoder.beginRenderPass(descriptor);
      backend._resetRenderContextData(data);
      if(context.viewport)backend.updateViewport(context);
      if(context.scissor)backend.updateScissor(context);
      resolvedContext=null;
      return;
    }
    fitPhoto();
    // The exposure instances are the final draw in the HDR target. r187
    // resumes the MSAA pass after taking the plant photograph. Its resolve
    // is the finished image; no subsequent draw reads the individual samples.
    const descriptor=backend.isWebGPUBackend && backend.get(renderer._currentRenderContext).descriptor;
    const color=descriptor?.colorAttachments?.[0], depth=descriptor?.depthStencilAttachment;
    if(!color?.resolveTarget){renderer.copyFramebufferToTexture(snapshot);return;}
    const colorStore=color.storeOp,depthStore=depth?.depthStoreOp;
    color.storeOp='discard';
    if(depth)depth.depthStoreOp='discard';
    try {renderer.copyFramebufferToTexture(snapshot);}
    finally {color.storeOp=colorStore;if(depth)depth.depthStoreOp=depthStore;}
  };

  const frames=Array.from({length:intervals+1},poseMap),history=[];
  const keys=new Set(),moving=new Set(),matrix=new Matrix4();
  const pos=new Vector3(),scale=new Vector3(),rotation=new Quaternion();
  function put(a,b,f,weight){
    if(!a&&!b)return;
    if(!a||!b||Math.floor(a.shape)!==Math.floor(b.shape)){
      const one=f<.5?a:b;
      if(!one)return;
      a=one;b=one;
    }
    if(a===b)matrix.copy(a.matrix);
    else {
      pos.lerpVectors(a.position,b.position,f);
      rotation.slerpQuaternions(a.rotation,b.rotation,f);
      scale.lerpVectors(a.scale,b.scale,f);
      matrix.compose(pos,rotation,scale);
    }
    const e=matrix.elements;
    const j=mesh.count++;
    mesh.setMatrixAt(j,matrix);
    if(fp){
      const x=a.footprint,y=b.footprint;
      for(let k=0;k<footStride;k++)fp.array[j*footStride+k]=(x?.[k]??0)*(1-f)+(y?.[k]??0)*f;
      for(let k=0;k<footStride;k+=4){
        const o=j*footStride+k,len=Math.hypot(fp.array[o],fp.array[o+1]);
        if(len){fp.array[o]/=len;fp.array[o+1]/=len;}
      }
      if(footStride===8 && (!x?.[7]||!y?.[7]))fp.array[j*footStride+7]=x?.[7]||y?.[7]||0;
    }
    const off=j*5;info.array[off]=e[12];info.array[off+1]=e[13];info.array[off+2]=e[14];
    info.array[off+3]=a.shape+(b.shape-a.shape)*f;info.array[off+4]=weight;
  }
  function distance(a,b){
    if(!a||!b)return a===b?0:Infinity;
    const e=a.matrix.elements,f=b.matrix.elements;
    // The Frobenius bound on the projected 2 × 3 deformation covers the
    // whole lens. A change in depth alone has no orthographic shutter trace.
    let squared=0;
    for(const j of [0,4,8])squared+=(e[j]-f[j])**2+(e[j+1]-f[j+1])**2;
    if(a.footprint||b.footprint){
      if(footStride===8)squared+=((a.footprint?.[6]??0)-(b.footprint?.[6]??0))**2*Math.max(a.scale.x,a.scale.y)**2;
      for(let i=2;i<4;i++)squared+=((a.footprint?.[i]??0)-(b.footprint?.[i]??0))**2*Math.max(a.scale.x,a.scale.y)**2;
    }
    return Math.hypot(e[12]-f[12],e[13]-f[13])+Math.sqrt(squared)+
      Math.min(1,Math.abs(a.shape-b.shape))*Math.hypot(e[0],e[1],e[2]);
  }
  const core=new Vector3(),towardsCamera=new Vector3(),relative=new Vector3();
  let coreRadius=0;
  function behindSolid(sequence,key){
    // Orthographic shadow of a solid sphere is convex. If the whole lens
    // fits inside it at both exposure samples, interpolation stays hidden.
    let radius=0;
    for(const frame of sequence){
      const p=read(frame,key);if(!p)continue;
      const s=p.scale;
      radius=Math.max(radius,Math.hypot(Math.max(s.x,s.y)*1.06,s.z)*(p.shape>2.5?2:1));
    }
    for(const frame of sequence){
      const p=read(frame,key);if(!p)continue;
      relative.subVectors(p.position,core);
      const z=relative.dot(towardsCamera),front=z+radius;
      if(front>=coreRadius)return false;
      const lateral=Math.sqrt(Math.max(0,relative.lengthSq()-z*z))+radius;
      if(lateral*lateral+Math.max(0,front)**2>=coreRadius*coreRadius)return false;
    }
    return true;
  }
  const jobs=[];
  function integrate(sequence,begin,end){
    const px=ctx.canvas.height/(camera.top-camera.bottom);
    // Peat's radial formula and its 120 × 76 facets enclose this sphere
    // even at the deepest hollow. The exposure uses the closing plant depth.
    coreRadius=occluder ? occluder(core) : 0;
    towardsCamera.setFromMatrixColumn(camera.matrixWorld,2).normalize();
    keys.clear();moving.clear();mesh.count=0;
    for(const frame of sequence)for(const key of frame.keys)keys.add(key);
    let used=0,requested=0;
    for(const key of keys){
      // A sharp host only exists at shutter close in the depth buffer.
      // Earlier copies of its attached water would float beside that host.
      if(read(sequence[sequence.length-1],key)?.sharp)continue;
      let distancePx=0,peak=0,transition=false;
      for(let i=1;i<sequence.length;i++){
        const a=sequence[i-1],b=sequence[i],span=b.time-a.time;
        const overlap=Math.min(end,b.time)-Math.max(begin,a.time);
        if(overlap<=0||span<=0)continue;
        const travel=distance(read(a,key),read(b,key))*px;
        if(!Number.isFinite(travel)){transition=true;continue;}
        distancePx+=travel*overlap/span;
        peak=Math.max(peak,travel*(end-begin)/span);
      }
      if(!transition&&distancePx<.40)continue;
      moving.add(key);
      const n=Math.min(192,Math.max(transition?32:1,Math.ceil(peak/.78)));
      const job=jobs[used]??(jobs[used]={});job.key=key;job.n=n;
      job.hidden=coreRadius>0 && behindSolid(sequence,key);
      requested+=n;used++;
    }
    // Each lens has unit total time weight, including when many wet leaves
    // are flung together. Budget the temporal resolution before submitting.
    const budget=requested>max?(max-used)/(requested-used):1;
    for(let j=0;j<used;j++){
      if(jobs[j].hidden)continue;
      const {key,n}=jobs[j],count=Math.max(1,1+Math.floor((n-1)*budget));
      let i=1;
      for(let k=0;k<count;k++){
        const time=begin+(k+.5)*(end-begin)/count;
        while(i<sequence.length-1&&sequence[i].time<time)i++;
        const a=sequence[i-1],b=sequence[i];
        const f=Math.min(1,Math.max(0,(time-a.time)/(b.time-a.time)));
        put(read(a,key),read(b,key),f,1/count);
      }
    }
    mesh.visible=mesh.count>0;
    if(mesh.count){
      mesh.instanceMatrix.addUpdateRange(0,mesh.count*16);mesh.instanceMatrix.needsUpdate=true;
      if(fp){fp.addUpdateRange(0,mesh.count*footStride);fp.needsUpdate=true;}
      info.addUpdateRange(0,mesh.count*5);info.needsUpdate=true;
    }
    return moving;
  }
  let manual=false,havePreGesturePose=false;
  const spare=[];
  function update(clock,interactive,sample){
    if(interactive && !manual && havePreGesturePose && frames[intervals].time<clock){
      // The shutter may already be open when the first pointer event arrives.
      // The last deterministic closing pose provides the older endpoint.
      history.push(frames[intervals]);
    }
    manual||=interactive;
    const begin=clock-exposure;
    if(!manual&&clock===0){
      capture(frames[intervals],sample(0),0);havePreGesturePose=true;mesh.count=0;mesh.visible=false;moving.clear();return moving;
    }
    if(!manual){
      for(let i=0;i<=intervals;i++){
        const at=i===intervals?clock:begin+exposure*i/intervals;
        capture(frames[i],sample(Math.max(0,at)),at);
      }
      havePreGesturePose=true;
      return integrate(frames,begin,clock);
    }
    // Pointer changes are irreversible. Retain the observed poses bracketing
    // this fixed shutter interval; the input layer advances exactly once.
    const poses=sample(clock);
    if(history.length&&clock<=history.at(-1).time)spare.push(...history.splice(0));
    while(history.length>1&&history[1].time<=begin)spare.push(history.shift());
    if(!history.length){const first=spare.pop()??poseMap();capture(first,poses,begin);history.push(first);}
    const current=spare.pop()??poseMap();capture(current,poses,clock);history.push(current);
    return integrate(history,begin,clock);
  }
  return {mesh,update};
}
