import {filmResolve as resolveWater} from '../../shared/water/film.js';

// Keep the original four-sample HDR plant plate and the published exposure.
export function filmResolve(ctx,scene,displayTransform){
  return resolveWater(ctx,scene,displayTransform,ctx.renderer.samples);
}
