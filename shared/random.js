// 乱数は必ずシード付き（acher249/codevember-2026/shared/engine/random.ts にならったもの）。
// 読み込むたびに同じ絵になり、撮り直しても録り直しても同じになる。

// mulberry32（Tommy Ettinger）。0〜1 を返す関数を作る。
export function mulberry32(seed) {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 同じ点には同じ 0〜1 を返す（状態なし）。
export function pointHash(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
