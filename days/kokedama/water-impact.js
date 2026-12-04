import {impactModel} from '../../shared/water/impact.js';
import {physics} from './water-motion.js';
export {impactAt} from '../../shared/water/impact.js';
export const makeImpact=impactModel(physics.metres,physics.waterTime,physics.materialFor);
