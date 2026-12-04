import {Vector3} from 'three/src/math/Vector3.js';
import {bakeBounce} from './room-transport.js';

self.onmessage = ({data}) => {
  const {proxy,ballY,floor,length,groups,normal,plaster} = data;
  const daylight = {normal:new Vector3().fromArray(normal), plaster:{toArray:()=>plaster},
    groups:groups.map(p=>({area:p.area,center:new Vector3().fromArray(p.center)}))};
  const color = new Uint8Array(length), lobe = new Uint16Array(length);
  bakeBounce(proxy,ballY,daylight,floor,{color:{image:{data:color}},lobe:{image:{data:lobe}}});
  self.postMessage({color,lobe}, [color.buffer,lobe.buffer]);
};
