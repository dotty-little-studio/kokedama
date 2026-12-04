import { waterPhysics } from '../../shared/water/motion.js';
import { maple, moss, fibre, bark, stalk } from '../../shared/water/materials.js';

import {plantLoad} from './water-load.js';

const materials={leaf:maple,moss,twig:{...bark,catches:false,adhesion:.58,uptakeSeconds:.15},bark,cord:fibre,stalk};
export const physics=waterPhysics({metres:.05,sceneGravity:79.1183,material:maple,materialFor:site=>materials[site.kind]});
export const {metres,capRadius,capVolume,sceneGravity,waterTime,waterProfile}=physics;

export function plantShakes(demo){
  return (tick,hz)=>demo && (tick===Math.round(4.48*hz)||tick===Math.round(12.15*hz));
}

export function waterMotion(drops,options){
  const {applyLoad,modalResponse,collide,demo}=options;
  return physics.waterMotion(drops,{
    ...options,applyLoad:plantLoad(applyLoad,modalResponse,waterTime),
    collide:(p,r,ignore)=>collide(p,r,ignore?.leaf),
    shakeAt:plantShakes(demo),inputTime:()=>performance.now()/1000
  });
}
