// Volumes are m³. Lengths returned to the renderer are scene units.
const rho=998, sigma=.072, mu=.001;
const bound=(x,a,b)=>Math.max(a,Math.min(b,x));
export function impactModel(metre,k,materialFor){
  return function makeImpact(site,time,volume,speed,normalSpeed,wet=0,wick=false,incoming=volume){
    const material=materialFor(site);
    const diameter=Math.cbrt(6*incoming/Math.PI), we=rho*speed**2*diameter/sigma;
    const normalWe=rho*normalSpeed**2*diameter/sigma, re=rho*speed*diameter/mu;
    const capillary=Math.sqrt(rho*(diameter/2)**3/sigma)/k;
    const beta=bound((1+.74*normalWe)**.25,1.05,2.85);
    const peak=bound(diameter/Math.max(.13,normalSpeed)*.85/k,.003,.022);
    // Active surface layer: 0.55 mm depth and 24% connected liquid-filled void.
    const footprint=Math.sqrt(volume*(1+wet)/(Math.PI*material.layerDepth*material.liquidFraction))/metre;
    // Washburn L² = γ (r cosθ) t / (2μ). The effective neck includes
    // tortuosity; 5.8 µm is a design assumption for this shoot network.
    const wickTime=2*mu*(footprint*metre)**2/(sigma*material.poreRadius);
    const uptake=(material.porous?wickTime*(1+.40*wet):material.uptakeSeconds)/k;
    const press=wick?0:bound(rho*incoming*normalSpeed/.0038/metre,0,.037);
    return {site,t:time,volume,incoming,speed,normalSpeed,we,re,wet,wick,diameter,capillary,peak,beta,
      footprint,uptake,press,recovery:Math.max(.035,capillary*6), retained:.065+.105*wet};
  }
}
export function impactAt(h,age){
  age=Math.max(0,age);
  const u=bound(age/h.peak,0,1),since=Math.max(0,age-h.peak);
  const spread=1+(h.beta-1)*Math.sin(u*Math.PI/2)*Math.exp(-since/(h.capillary*3.2));
  const drain=bound(Math.sqrt(since/h.uptake),0,1);
  const liquid=(1-drain)**2;
  const press=h.press*(u<1?Math.sin(u*Math.PI/2):Math.exp(-3*since/h.recovery)*(1+3*since/h.recovery));
  const radius=h.footprint*(.35+.65*Math.sqrt(drain));
  const settled=since>=Math.max(h.uptake,2.2*h.recovery);
  return {spread,liquid,press:settled?0:press,radius,settled};
}
