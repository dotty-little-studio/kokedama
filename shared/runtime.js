// 毎日の作品の共通部分。作品は「時刻 t（0〜loop 秒）を受け取って絵を決める関数」として書く。
// t だけで絵が決まるので、どの瞬間でも撮り直せて、ループ動画も継ぎ目なく書き出せる。
//
// URL で変えられること:
//   ?size=1080x1080  キャンバスの大きさを固定する（撮影用）
//   ?t=2.5           時間を止めてその瞬間を描く
//   ?set={"k":1}     作品の調整値（ctx.set）を上書きする
//   ?seed=7          乱数のシード（ctx.random）
//   ?webgl           WebGPU ではなく WebGL で描く
//   ?dpr=2           ピクセル比
//   ?orbit           マウスでカメラを動かす（構図探し用。C で保存、Shift+C で戻す）
// キー: S = その瞬間を PNG で保存 / R = 1ループを MP4 で保存（ブラウザ内エンコード） / C = 構図を保存
//
// 外から見えるもの（tools/shot.mjs と tools/rec.mjs が使う）: window.__art

import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import { recordLoop } from './record.js';
import { mulberry32 } from './random.js';

const errors = [];
const pushError = (msg) => errors.push(String(msg).slice(0, 2000));
addEventListener('error', (e) => pushError(e.message));
addEventListener('unhandledrejection', (e) => pushError(e.reason?.stack || e.reason));
const origError = console.error.bind(console);
console.error = (...a) => { pushError(a.join(' ')); origError(...a); };

// WebGPU で始め、だめなら WebGL に切り替える（acher249 の shared/engine/Stage.tsx にならったもの）
async function makeRenderer(canvas, forceWebGL) {
  const tryInit = async (webgl) => {
    const r = new THREE.WebGPURenderer({ canvas, antialias: true, forceWebGL: webgl });
    await r.init();
    return r;
  };
  if (forceWebGL) return tryInit(true);
  try { return await tryInit(false); }
  catch (e) { console.warn('WebGPU could not start; falling back to WebGL', e); return tryInit(true); }
}

export async function run(sketch, { loop = 10, fps = 30, background = '#000', seed = 1 } = {}) {
  const params = new URLSearchParams(location.search);
  const size = params.get('size')?.split('x').map(Number);
  const fixedT = params.has('t') ? Number(params.get('t')) : null;
  const set = params.has('set') ? JSON.parse(params.get('set')) : {};

  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  document.body.style.background = background;

  const renderer = await makeRenderer(canvas, params.has('webgl'));
  // 見て触るときはピクセル比を 1.5 までにする（2 だと画素が 1.8 倍になり、スマホで重い）。撮影・録画は ?size で 1
  renderer.setPixelRatio(Number(params.get('dpr') ?? (size ? 1 : Math.min(devicePixelRatio, 1.5))));
  const backend = renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl';
  // GPU が落ちたら、ページの代わりの動画（index.html の art-fallback）に知らせる
  renderer.onDeviceLost = (info) => { pushError(`GPU device lost: ${info?.message ?? ''}`); dispatchEvent(new Event('art-lost')); };

  const uLoop = uniform(0); // ループの位相 0〜1。シェーダーの時計はこれだけを使う
  const random = mulberry32(Number(params.get('seed') ?? set.seed ?? seed));
  const ctx = { THREE, renderer, canvas, loop, fps, set, uLoop, random, width: 1, height: 1 };
  const art = await sketch(ctx);
  // art: { scene, camera, update(t, ctx), resize?(w, h, ctx), state?(), target?: Vector3 }

  const resize = (w, h) => {
    // 隠れたペインや閉じたタブでは大きさが 0 になる。0 のまま描くと WebGPU がエラーを出すので、そのときは何もしない
    if (!(w > 0 && h > 0)) return;
    ctx.width = w; ctx.height = h;
    renderer.setSize(w, h, !size);
    if (size) {
      // 固定サイズでも画面には収まるように見せる
      const s = Math.min(innerWidth / w, innerHeight / h, 1);
      Object.assign(canvas.style, { width: `${w * s}px`, height: `${h * s}px` });
    }
    if (art.camera?.isPerspectiveCamera) { art.camera.aspect = w / h; art.camera.updateProjectionMatrix(); }
    art.resize?.(w, h, ctx);
  };
  const fit = () => (size ? resize(size[0], size[1]) : resize(innerWidth, innerHeight));
  addEventListener('resize', fit);
  fit();

  // 構図探し（akella の 23-magma/src/pixel-helix/index.ts にならったもの）。
  // ?orbit のときだけ動かせる。C で保存してコンソールに出す → その値をコードのカメラに貼って固定する。
  let controls = null;
  const viewKey = `view:${location.pathname}`;
  if (params.has('orbit') && art.camera) {
    const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
    controls = new OrbitControls(art.camera, canvas);
    if (art.target) controls.target.copy(art.target);
    const saved = JSON.parse(localStorage.getItem(viewKey) ?? 'null');
    if (saved) { art.camera.position.fromArray(saved.position); controls.target.fromArray(saved.target); }
    controls.update();
  }

  const state = { ready: false, frame: 0, time: 0, playing: fixedT === null };
  // afterRender は描いた直後、同じタスクの中で呼ぶ。WebGPU のキャンバスはこの間しか中身を読めない。
  // wait: 撮影・録画では GPU が描き終わるまで待つ。画面で動かすときは待たない（待つと CPU と GPU が交互にしか働かず重くなる）
  const renderAt = async (t, afterRender, { wait = true } = {}) => {
    state.time = ((t % loop) + loop) % loop;
    uLoop.value = state.time / loop;
    // ctx.clock: 巻き戻らない経過秒（落葉のように、ループをまたいで進むものに使う）。ループする動きは t を使う
    ctx.clock = t;
    art.update(state.time, ctx);
    controls?.update();
    renderer.render(art.scene, art.camera);
    afterRender?.();
    // 撮影や録画のために、GPU が描き終わるのを待つ
    if (wait) await renderer.backend.device?.queue.onSubmittedWorkDone();
    state.frame++;
  };

  // 見せる前にシェーダーを全部コンパイルしておく（最初のコマで固まらないように）
  try { await renderer.compileAsync(art.scene, art.camera); } catch (e) { console.warn('compileAsync', e); }

  const start = performance.now();
  const tick = async () => {
    if (state.playing && innerWidth > 0 && innerHeight > 0) await renderAt((performance.now() - start) / 1000, null, { wait: false });
    requestAnimationFrame(tick);
  };
  await renderAt(fixedT ?? 0);
  requestAnimationFrame(tick);

  // 録画用: 1コマ描いて、背景を塗った PNG の dataURL を返す（tools/rec.mjs が ffmpeg に渡す）
  const cap = document.createElement('canvas');
  const capG = cap.getContext('2d');
  const frameAt = async (t) => {
    cap.width = canvas.width; cap.height = canvas.height;
    await renderAt(t, () => {
      capG.fillStyle = background;
      capG.fillRect(0, 0, cap.width, cap.height);
      capG.drawImage(canvas, 0, 0);
    });
    return cap.toDataURL('image/png');
  };

  const api = {
    get ready() { return state.ready; },
    get frame() { return state.frame; },
    get time() { return state.time; },
    backend, loop, fps, set, errors, renderer, ctx, art,
    renderAt, frameAt,
    pause() { state.playing = false; },
    play() { state.playing = true; },
    state: () => ({ backend, loop, fps, frame: state.frame, time: state.time, set, errors: [...errors], ...(art.state?.() ?? {}) }),
    // ブラウザの中だけで MP4 にする（ffmpeg がないとき用）
    async record(opts = {}) {
      const was = state.playing; state.playing = false;
      try { return await recordLoop({ canvas, renderAt, loop, fps, background, ...opts }); }
      finally { state.playing = was; }
    },
  };
  window.__art = api;

  const download = (href, name) => { const a = document.createElement('a'); a.href = href; a.download = name; a.click(); };
  addEventListener('keydown', async (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 's') download(canvas.toDataURL('image/png'), `shot-${state.time.toFixed(2)}.png`);
    if (k === 'r') {
      const buf = await api.record();
      download(URL.createObjectURL(new Blob([buf], { type: 'video/mp4' })), `loop-${ctx.width}x${ctx.height}.mp4`);
    }
    if (k === 'c' && controls) {
      if (e.shiftKey) { localStorage.removeItem(viewKey); console.log('View reset (reload to apply)'); return; }
      const r = (v) => v.toArray().map((n) => Math.round(n * 1000) / 1000);
      const view = { position: r(art.camera.position), target: r(controls.target) };
      localStorage.setItem(viewKey, JSON.stringify(view));
      console.log(`const VIEW = ${JSON.stringify(view)};`);
    }
  });

  state.ready = true;
  return api;
}
