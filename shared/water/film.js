import { batchPresentation } from './present-frame.js';
import { mix, positionGeometry, renderOutput, screenSize, screenUV, texture, vec2, vec3, vec4 } from 'three/tsl';

// Erosion 19/display-transform.js and Spore 16/post-processing.js:19–24
// (mrdoob, MIT). Maple transport is evaluated inside the lamina. Resolve
// one scene-linear plate, preserving its silhouette, then expose it once.
export function filmResolve({ THREE, renderer, set }, scene, displayTransform, samples = 0) {
  // Every output pixel has alpha one. The separate HDR plate keeps all its
  // water coverage bits; the browser can present the finished canvas opaque.
  if (renderer.backend.isWebGPUBackend) {
    const surface = renderer.getContext(), config = surface.getConfiguration?.();
    if (config && config.alphaMode !== 'opaque') surface.configure({...config,alphaMode:'opaque'});
  }
  const plate = new THREE.RenderTarget(1, 1, {
    type: THREE.HalfFloatType, samples: set.matte==='water' ? renderer.samples : samples,
    resolveDepthBuffer: false, storeMultisampledDepthBuffer: false, storeMultisampledColorBuffer: false,
  });
  const beauty = texture(plate.texture);
  const outputSpace = renderer.outputColorSpace;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  const footprint = vec2(0.23, 0.20).div(screenSize);
  const sample = beauty.sample(screenUV.add(footprint)).add(beauty.sample(screenUV.sub(footprint))).mul(0.5);
  function expose(rgb,alpha){
    if(displayTransform)return displayTransform(rgb,alpha,outputSpace);
    const density=rgb.max(0).mul(1.04).add(0.0008).div(0.1808).pow(1.08).mul(0.18);
    const shoulder=signal=>signal.pow(1.6).add(1).pow(1/1.6);
    const channels=shoulder(density);
    const peak=channels.r.max(channels.g).max(channels.b);
    const display=density.div(mix(channels,peak,alpha.oneMinus().clamp()));
    return renderOutput(vec4(display,1),THREE.NoToneMapping,outputSpace);
  }
  const mat = new THREE.MeshBasicNodeMaterial({ depthTest: false, depthWrite: false, toneMapped: false });
  mat.fragmentNode = expose(sample.rgb,sample.a);
  // The water depth pass sets alpha to 64 per covered sample in matte mode.
  // Opaque plant and background contribute at most one. Decode the resolved
  // count before film exposure or filtering so the gauge gets linear coverage.
  const waterMatte=set.matte==='water';
  if(waterMatte){
    const n=Math.max(1,plate.samples);
    const coverage=beauty.sample(screenUV).a.mul(n/64).round().div(n);
    mat.fragmentNode=vec4(vec3(coverage),1);
  }
  const finish = new THREE.QuadMesh(mat);
  function finishOpaque(){
    // r187 delays opaque bundles until finishRender. Flush immediately
    // before the first transparent draw, after the wall has been drawn.
    // The dust, water depth test and shutter copy now see the moss.
    const backend=renderer.backend,context=renderer._currentRenderContext;
    if(!backend.isWebGPUBackend||!context)return;
    const data=backend.get(context);
    if(!data.renderBundles?.length||!data.currentPass?.executeBundles)return;
    data.currentPass.executeBundles(data.renderBundles);data.renderBundles.length=0;
    backend._resetRenderContextData(data);
  }
  function addWater(mesh) {
    // Depth belongs to the HDR plant target. The final canvas draws only
    // the exposed image and lenses already tested against the plant.
    renderer.depth=false;
    if(waterMatte)return;
    batchPresentation(renderer,scene,plate);
    // r187 submits each disjoint dirty uniform range separately. Our small
    // pose and lighting blocks are only a few hundred bytes. Sending their
    // current CPU mirror once avoids several queue writes for a single draw.
    const backend=renderer.backend;
    if(backend.isWebGPUBackend){
      const updateBinding=backend.updateBinding.bind(backend);
      backend.updateBinding=binding=>{
        if(binding.isNodeUniformsGroup && binding.updateRanges.length>1 && binding.buffer.byteLength<=512)
          binding.clearUpdateRanges();
        updateBinding(binding);
      };
    }
    // Opaque geometry has already depth-tested each water sample. Resolve the
    // tiny lenses alongside the fullscreen triangle, reading the original RGB.
    // This avoids copying/reloading the multisampled scene for one small draw.
    // Only the wet footprint exceeds one. Its transparent edge blends its
    // own exposure with the resolved plate. Dry pixels retain their alpha.
    mat.fragmentNode=expose(sample.rgb,sample.a.min(1));
    mat.vertexNode=vec4(positionGeometry.xy,0,1);
    finish.renderOrder=-1;
    finish.add(mesh);
  }
  scene.onAfterRender = (_renderer, _scene, _camera, target) => {
    if (target !== plate) return;
    renderer.setRenderTarget(null);
    if(finish.children.length)renderer.render(finish,_camera);
    else finish.render(renderer);
  };
  function resize(w,h) {
    plate.setSize(w,h);
  }
  return {finishOpaque,plate,beauty,expose,addWater,resize};
}

