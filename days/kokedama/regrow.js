import { Quaternion, Vector3 } from 'three/webgpu';
import { clamp } from './geometry.js';

const duration = 1.5;
// The second shake ends at 12.88 s. Its damped swing is at rest by
// 16.68 s, after the last flight has already left the camera.
const demoPeriod = 20, budBreak = 16.7;
const ease = t => { t = clamp(t); return t*t*(3-2*t); };

function makeButton(canvas, start) {
  const style = document.createElement('style');
  style.textContent = `
    .regrow-leaves {
      position: fixed; z-index: 2; display: inline-flex;
      align-items: center; justify-content: center; gap: 7px;
      min-height: 44px; min-width: 44px; padding: 0 15px;
      border: 1px solid #d4b88a35; border-radius: 24px;
      background: #17130edb; color: #d7c7af;
      font: 400 13px/1.2 system-ui,sans-serif;
      touch-action: manipulation; cursor: pointer; user-select: none;
    }
    .regrow-leaves[hidden] { display: none; }
    .regrow-leaves svg { color: #c6ac81; }
    .regrow-leaves:focus-visible { outline: 2px solid #f5d69f; outline-offset: 4px; }
    .regrow-leaves[aria-disabled=true] { color: #aa9b87; cursor: default; }
    @media (hover:hover) {
      .regrow-leaves:hover { border-color: #d4b88a75; background: #261d14; }
    }
    @media (forced-colors:active) {
      .regrow-leaves:focus-visible { outline-color: Highlight; }
    }`;
  document.head.append(style);
  const button = document.createElement('button');
  button.className = 'regrow-leaves';
  button.type = 'button';
  button.hidden = true;
  button.setAttribute('aria-label','Regrow leaves');
  button.innerHTML = `<svg width="17" height="17" viewBox="0 0 20 20" fill="none"
    stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M5.1 14.8C1.3 4 12.2 6.3 17 2.4c.6 10.3-4.2 15.3-11.9 12.4Z"/>
    <path d="M2.4 18c2.5-4.2 5.2-6 9.2-8.9"/>
  </svg>Regrow leaves`;
  const place = () => {
    const rect=canvas.getBoundingClientRect();
    const gap=Math.max(12,Math.min(24,rect.width*.04));
    button.style.right=`calc(${innerWidth-rect.right+gap}px + env(safe-area-inset-right))`;
    button.style.bottom=`calc(${innerHeight-rect.bottom+gap}px + env(safe-area-inset-bottom))`;
  };
  new ResizeObserver(place).observe(canvas);
  window.addEventListener('resize',place);
  button.addEventListener('click',start);
  document.body.append(button);
  return button;
}

// The stalk stays straight. Rotate each half of the lamina up around the
// primary vein. The geometry of each open leaf remains the immutable source.
function foldChart(part,uniforms) {
  const origin=part.samples[0],axis=new Vector3(),p=new Vector3();
  const {position,stalk}=part.geometry.attributes;
  for(let i=0;i<position.count;i++){
    if(stalk.getX(i))continue;
    p.fromBufferAttribute(position,i).sub(origin);
    if(p.lengthSq()>axis.lengthSq())axis.copy(p);
  }
  axis.normalize();
  const side=new Vector3().crossVectors(part.upper,axis).normalize();
  uniforms.origin.set(origin.x,origin.y,origin.z,0);
  uniforms.side.set(side.x,side.y,side.z,0);
  return {origin,axis,side,uniforms,positive:new Quaternion(),negative:new Quaternion()};
}

export function makeRegrowth(ctx,maple,falling,touch,hanger,dew,fade) {
  const demo=Number(ctx.set.demo)===1;
  const {slots}=falling, {folds,parts,poses,fading}=maple;
  const firstFall=Math.min(...slots.map(s=>s.start));
  const button=demo ? null : makeButton(ctx.canvas,start);
  const demoLeaves=demo ? slots.map(s=>s.id) : null;
  const previousSwing=new Quaternion(),still=new Quaternion(),swing=new Quaternion();
  let epoch=0, growth=null, charts, elapsed=0;

  function start() {
    if(growth)return;
    const lost=slots.filter(slot=>slot.stage!=='attached');
    if(!lost.length)return;
    charts??=parts.map((part,id)=>foldChart(part,folds[id]));
    const now=performance.now()/1000;
    previousSwing.copy(hanger.group.quaternion);
    // Preserve wind bend in the blades that remain while the swing decays.
    const bend=touch.leaves.map(({base,tip})=>({
      base:base.clone(), tip:tip.clone()
    }));
    growth={at:now,bend,previousEpoch:epoch,leaves:lost.map(s=>s.id),outgoing:falling.reset(epoch)};
    button.setAttribute('aria-disabled','true');
    touch.pauseForGrowth(true);
    dew?.reset();
  }

  function settleSwing() {
    if(!growth)return;
    hanger.settle(swing.slerpQuaternions(previousSwing,still,ease(elapsed/.75)));
    if(elapsed<.42){
      const weight=1-ease(elapsed/.42);
      touch.leaves.forEach(({base,tip},i)=>{
        base.lerp(growth.bend[i].base,weight).normalize();
        tip.lerp(growth.bend[i].tip,weight).normalize();
      });
    }
  }

  function reshape(id,amount) {
    const {axis,uniforms,positive,negative}=charts[id];
    const angle=1.25*(1-ease((amount-.19)/.81));
    positive.setFromAxisAngle(axis,angle);
    negative.copy(positive).invert();
    uniforms.origin.w=angle;
    uniforms.turn.copy(positive);
    poses[id].placement.w=ease(amount);
  }

  function beginFrame() {
    if(demo){
      // Keep the simulation and the launch angles in the same 20 s
      // interval on repeated play. Discard modulo roundoff on a seek.
      const phase=Number((ctx.clock%demoPeriod).toFixed(12))%demoPeriod;
      elapsed=phase-budBreak;
      // Hold the new autumn at its initial leaf and water state through
      // the tail. The epoch keeps the turn, sway, dust and light advancing.
      // Derive it on every seek, including seeks back out of a folded pose.
      const season=elapsed<0 ? phase : 0;
      epoch=phase-season;
      if(charts && (elapsed<0 || elapsed>=duration)){
        for(const fold of folds)fold.origin.w=0;
      }
      return season;
    }
    if(growth){
      elapsed=performance.now()/1000-growth.at;
      // Shared rotation, light and dust keep their absolute phase. Hold
      // the new season at bud break while the blades open.
      epoch=ctx.clock;
      if(elapsed>=duration){
        for(const id of growth.leaves)reshape(id,1);
        if(ctx.clock-growth.previousEpoch<firstFall)epoch=growth.previousEpoch;
        growth=null;
        fading.visible=false;
        touch.pauseForGrowth(false);
        button.removeAttribute('aria-disabled');
        dew?.reset();
      }
    }
    return ctx.clock-epoch;
  }

  function unfold(ids) {
    const delay=Math.min(.055,.36/Math.max(1,ids.length-1));
    const span=duration-delay*(ids.length-1);
    ids.forEach((id,i)=>reshape(id,clamp((elapsed-i*delay)/span)));
    dew?.grow(ids,charts);
  }

  function opening() {return elapsed>=0 && elapsed<duration;}

  function finishFrame() {
    if(demo){
      if(opening()){
        charts??=parts.map((part,id)=>foldChart(part,folds[id]));
        unfold(demoLeaves);
      }
      return;
    }
    if(growth){
      unfold(growth.leaves);
      fade.value=1-ease(elapsed/.52);
      if(fade.value>0)growth.outgoing(elapsed,growth.at+elapsed);
      else fading.visible=false;
    }
    // Only a pointer release sets born, then spent when the leaf exits.
    // Both clear on reset. Keep the disabled control until the buds open.
    const show=!!growth || slots.some(s=>s.born!==null || s.spent);
    if(button.hidden===show)button.hidden=!show;
  }

  return {beginFrame,finishFrame,settleSwing,get active(){return demo ? opening() : !!growth;},get epoch(){return epoch;}};
}

