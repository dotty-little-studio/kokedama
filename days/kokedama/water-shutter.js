import {waterShutter as makeShutter} from '../../shared/water/shutter.js';
export {shutterSeconds} from '../../shared/water/shutter.js';

export function waterShutter(ctx,camera,ball,optics,geometry,capacity,materialForPlate){
  const occluder=center=>{center.setFromMatrixPosition(ball.matrixWorld);return .79*ball.scale.y;};
  return makeShutter(ctx,camera,occluder,optics,geometry,capacity,materialForPlate);
}
