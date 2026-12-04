export function plantLoad(applyLoad,modalResponse,k){
  const loads=new Float64Array(modalResponse.length);
  function loadArm(site,edge,slide){
    if(!site.rib||!edge||slide<=0)return site.flex;
    const chain=edge.chain,at=slide*edge.length;
    let i=1;while(i+1<chain.length && chain[i].length<at)i++;
    const a=chain[i-1],b=chain[i],lo=a.length??0;
    return a.flex+(b.flex-a.flex)*(at-lo)/(b.length-lo);
  }
  return function loadLeaves(states,time){
    loads.fill(0);
    for(const s of states){
      for(const film of s.deposits)
        if(film.site.leaf!==undefined)loads[film.site.leaf]+=film.volume*1e9*loadArm(film.site,film.edge,film.f);
      if(s.hit?.site.kind==='leaf'){
        const h=s.hit,t=Math.max(0,time-h.t);
        // First cantilever mode excited by the normal momentum of the drop.
        const equivalent=h.volume*1e9*h.normalSpeed/9.81*48*modalResponse[h.site.leaf];
        loads[h.site.leaf]+=equivalent*h.site.flex*Math.sin(48*t*k)*Math.exp(-18*t*k);
      }
      const site=s.contact??s.seat;
      if(site.leaf===undefined)continue;
      const held=['pendant','neck','pinned','slide','feeding'].includes(s.stage);
      const age=(time-s.unload)*k;
      const ring=age<.25 ? Math.exp(-age*30)*(Math.cos(120*age)+.25*Math.sin(120*age)) : 0;
      loads[site.leaf]+=(held||s.stage==='landed'&&site.kind==='leaf'?s.main:s.main*ring)*1e9*loadArm(site,s.edge,s.slide);
    }
    applyLoad(loads);
  }
}
