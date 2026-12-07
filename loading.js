// 読み込み中の表示。糸の先でもみじの葉が1枚ゆれ、準備ができると葉が落ちて作品が現れる。
// three.js より先に出したいので、import のないふつうのスクリプトにして body の先頭で読む。
//   ?loader=3  最低3秒は見せる（確かめる用）
// 撮影・録画（?size や ?t が付く）では出さない。
(() => {
  const q = new URLSearchParams(location.search);
  if ((q.has('size') || q.has('t')) && !q.has('loader')) return;
  const hold = (Number(q.get('loader')) || 0) * 1000;

  // もみじの葉。葉先を下、柄を上にして、糸からぶら下がる向きに描く
  const lobes = [[-122, 0.40], [-80, 0.68], [-39, 0.90], [0, 1], [39, 0.90], [80, 0.68], [122, 0.40]];
  const at = (deg, r) => {
    const a = deg * Math.PI / 180;
    return `${(Math.sin(a) * r).toFixed(3)} ${(Math.cos(a) * r).toFixed(3)}`;
  };
  let outline = `M${at(-165, 0.10)}`;
  lobes.forEach(([a, len], i) => {
    const next = lobes[i + 1];
    const notch = next ? at((a + next[0]) / 2, 0.19 + 0.09 * Math.min(len, next[1])) : at(165, 0.10);
    outline += ` Q${at(a - 17, len * 0.5)} ${at(a, len)} Q${at(a + 17, len * 0.5)} ${notch}`;
  });
  const veins = lobes.map(([a, len]) => `M0 0L${at(a, len * 0.86)}`).join('');

  const style = document.createElement('style');
  style.textContent = `
    .kl { position: fixed; inset: 0; z-index: 10; overflow: hidden; --kl: clamp(64px, 12vmin, 132px); }
    .kl-bg { position: absolute; inset: 0; background: radial-gradient(circle at 38% 30%, #2b1d11 0, #130f0a 62%); transition: opacity 1s ease .1s; }
    .kl-swing { position: absolute; left: 50%; top: 0; width: 0; height: 40vh; transform-origin: 50% 0; animation: kl-swing 3.6s ease-in-out infinite alternate; }
    .kl-thread { position: absolute; left: -0.5px; top: 0; width: 1px; height: calc(100% - var(--kl) * .41); background: linear-gradient(to bottom, rgba(226,205,170,0), rgba(226,205,170,.55)); transition: opacity .5s ease; }
    .kl-drop { position: absolute; left: calc(var(--kl) / -2); top: calc(100% - var(--kl) * .45); width: var(--kl); height: var(--kl); }
    .kl-leaf { width: 100%; height: 100%; overflow: visible; transform-origin: 50% 3%; animation: kl-flutter 1.9s ease-in-out infinite alternate; filter: drop-shadow(0 0 calc(var(--kl) * .18) rgba(255,140,60,.3)); }
    .kl-text { position: absolute; left: 0; right: 0; top: calc(40vh + var(--kl) * 1.05); text-align: center; font: clamp(11px, 1.5vmin, 15px)/1 ui-sans-serif, system-ui, sans-serif; letter-spacing: .42em; text-indent: .42em; color: rgba(226,205,170,.62); animation: kl-breathe 2.6s ease-in-out infinite alternate; transition: opacity .5s ease; }
    .kl-done { pointer-events: none; }
    .kl-done .kl-bg, .kl-done .kl-thread, .kl-done .kl-text { opacity: 0; }
    .kl-done .kl-text { animation: none; }
    .kl-done .kl-drop { animation: kl-fall 1.7s cubic-bezier(.45,.05,.75,.6) forwards; }
    @keyframes kl-swing { from { transform: rotate(-2.4deg); } to { transform: rotate(2.4deg); } }
    @keyframes kl-flutter { from { transform: perspective(300px) rotate(-10deg) rotateY(-38deg); } to { transform: perspective(300px) rotate(8deg) rotateY(32deg); } }
    @keyframes kl-breathe { from { opacity: .45; } to { opacity: 1; } }
    @keyframes kl-fall {
      0% { transform: translate(0, 0) rotate(0); opacity: 1; }
      30% { transform: translate(calc(var(--kl) * -.6), 14vh) rotate(-38deg); opacity: 1; }
      58% { transform: translate(calc(var(--kl) * .45), 31vh) rotate(42deg); opacity: .95; }
      82% { transform: translate(calc(var(--kl) * -.35), 49vh) rotate(-30deg); opacity: .6; }
      100% { transform: translate(calc(var(--kl) * .15), 64vh) rotate(24deg); opacity: 0; }
    }
    @media (prefers-reduced-motion: reduce) { .kl-swing, .kl-leaf, .kl-text { animation: none; } }
  `;
  const el = document.createElement('div');
  el.className = 'kl';
  el.setAttribute('role', 'status');
  el.innerHTML = `
    <div class="kl-bg"></div>
    <div class="kl-swing">
      <div class="kl-thread"></div>
      <div class="kl-drop">
        <svg class="kl-leaf" viewBox="-1.1 -0.42 2.2 2.2" aria-hidden="true">
          <defs><linearGradient id="kl-g" x1="0" y1="0" x2="0.35" y2="1">
            <stop offset="0" stop-color="#e2772f"/><stop offset="1" stop-color="#b3361d"/>
          </linearGradient></defs>
          <path d="M0 0.05L0 -0.36" stroke="#8a4a2a" stroke-width="0.035" stroke-linecap="round" fill="none"/>
          <path d="${outline}Z" fill="url(#kl-g)"/>
          <path d="${veins}" stroke="#7c2413" stroke-width="0.018" stroke-linecap="round" fill="none" opacity=".7"/>
        </svg>
      </div>
    </div>
    <div class="kl-text">now loading</div>`;
  document.head.appendChild(style);
  document.body.appendChild(el);

  const text = el.querySelector('.kl-text');
  const began = performance.now();
  let failed = false;
  const fail = () => {
    if (failed || window.__art?.ready) return;
    failed = true;
    text.textContent = 'Could not load';
    for (const a of el.getAnimations({ subtree: true })) a.pause();
  };
  addEventListener('error', fail);
  addEventListener('unhandledrejection', fail);

  const watch = () => {
    if (failed) return;
    if (window.__art?.ready && window.__art.frame > 0 && performance.now() - began >= hold) {
      el.classList.add('kl-done');
      setTimeout(() => { el.remove(); style.remove(); }, 1800);
      return;
    }
    requestAnimationFrame(watch);
  };
  requestAnimationFrame(watch);
})();
