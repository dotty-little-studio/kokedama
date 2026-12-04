// ループの時計まわりの道具（akella の codevember-2026/23-magma/src/pixel-helix/scene/shared.ts にならったもの）。
// 決まり: シーンは実時間を読まない。動きはすべて「1ループに整数回」にする。そうすればループ前後のコマが同一になる。
import { cos, sin, vec3, mx_noise_float, floor } from 'three/tsl';

// 1ループで n 回まわる角度（TSL）。uLoop は ctx.uLoop（0〜1）。
export const cycles = (uLoop, n) => uLoop.mul(Math.round(n) * Math.PI * 2);

// 1秒あたり hz 回にいちばん近い「1ループの整数回」。
export const perLoop = (hz, loopSeconds) => Math.max(1, Math.round(hz * loopSeconds));

// 流れるのに、ループするノイズ（TSL）。流れる軸を半径 r の円に曲げ、theta で回す。
// theta が整数周まわれば元の値に戻る。across は流れと直交する座標（vec2 か float）。
export const ringNoise = (theta, r, across, seed = 0) =>
  mx_noise_float(vec3(cos(theta).mul(r).add(seed * 3.1), sin(theta).mul(r).add(seed * 1.7), across));

// コマ数を落とした位相（JS）。手描きのように fps コマ/秒で止まって進む。0〜1 の phase を受け取り 0〜1 を返す。
// 例: 草木だけ 8fps で動かす → held(phase, 8 * loopSeconds)
export const held = (phase, ticksPerLoop) => (Math.floor(phase * ticksPerLoop) / ticksPerLoop) % 1;

// 同じことを TSL で（uniform の位相を刻む）。
export const heldNode = (uLoop, ticksPerLoop) => floor(uLoop.mul(ticksPerLoop)).div(ticksPerLoop);

// 位相を 0〜1 に折り返す。最後のコマの次が最初のコマと「同一の値」になるように。
export const fold = (p) => ((p % 1) + 1) % 1;
