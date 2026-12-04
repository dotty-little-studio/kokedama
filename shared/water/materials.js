// Angles in degrees, lengths in metres, time in physical seconds. Provenance in README.
const nonporous={
  porous:false, mobile:true, catches:true, retainsFilm:true,
  uptakeSeconds:Infinity, mobility:.016, contactRadius:.00020,
  // Only used by porous transport. The finite scale also defines the
  // mechanical neighbourhood of an impact on a flexible surface.
  layerDepth:.00055, liquidFraction:.24, poreRadius:5.8e-6
};
export const maple=Object.freeze({...nonporous,contactAngle:82,hysteresis:.27,uptakeSeconds:.15});
const radians=Math.PI/180;
export const glass=Object.freeze({...nonporous,resumeAfterImpact:true,contactAngle:38,advancing:40,receding:28,
  hysteresis:Math.cos(28*radians)-Math.cos(40*radians)});
export const moss=Object.freeze({...maple,mobile:false,porous:true,adhesion:1.35,uptakeSeconds:0});
export const bark=Object.freeze({...maple,mobile:false,adhesion:1.35,uptakeSeconds:.40});
export const fibre=Object.freeze({...bark,uptakeSeconds:.15,filmAspect:2.4});
export const stalk=Object.freeze({...fibre,catches:false,contactRadius:.00030});

