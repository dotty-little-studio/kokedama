# Dotty Daily 01 / Kokedama（苔玉）

[English](README.md) | 日本語

<img src="media/preview.gif" alt="吊るした苔玉ともみじ。触れると揺れ、葉が散る" width="400">

**[デモを見る →](https://dotty-little-studio.github.io/kokedama/)**（マウス・タッチ操作に対応、WebGPU / WebGL 2）

紐で吊るした苔玉と、そこから伸びるもみじを描いたインタラクティブ作品です。窓から差し込む光の中で、葉に残った雨粒がすべり、下の粒と合わさって苔に落ちます。苔、もみじ、部屋、光はすべてコードで生成しています。

## 操作方法

- **苔玉をドラッグ**：紐ごと揺れます。強く揺らすと葉が落ちます。
- **葉をなでる**：葉がそよぎます。何度もなでるか、葉を押すと、その葉が落ちます。落下中の葉もかき混ぜられます。
- **操作しない場合**：自動で進行します。最初の2分間に、粒の合体と落下が3回（5.8秒、40.4秒、81.7秒）、苔への着地が7回起きます。
- **Regrow leaves ボタン**：指やマウスで葉を落とすと、画面の右下に出ます。押すと、落ちた葉が元の付け根から1.5秒で生え直します。ひとりでに落ちた葉では出ません。
- **S キー**：現在のフレームを PNG で保存します。
- **R キー**：1ループを MP4 で書き出します（ブラウザー内でエンコード）。

### URL パラメーター

| パラメーター | 説明 |
| --- | --- |
| `?set={"demo":1}` | 4.1秒と11.75秒に自動の指が植物を揺らし、16.7〜18.2秒に葉が生え直します。20秒の動画が切れ目なくループします（プレビューの動き）。 |
| `?t=5` | 5秒時点のフレームで停止します。 |
| `?size=1080x1080` | 指定サイズ、ピクセル比1で描画します（静止画・録画用）。 |
| `?webgl` | WebGL バックエンドで描画します。 |
| `?dpr=1` | ピクセル比を指定します（既定値は端末のピクセル比、上限1.5）。 |
| `?orbit` | カメラをドラッグで回転できます。 |
| `?loader=3` | ローディング画面を最低3秒表示します。 |

## 仕様

| 項目 | 内容 |
| --- | --- |
| レンダラー | three.js r187 `WebGPURenderer`、シェーダーは TSL。WebGPU 非対応の環境では WebGL 2 にフォールバックします。 |
| ループ | 揺れ・光・空気は10秒周期。水滴と落ち葉はループしない時間軸で進みますが、どちらも時刻のみで決まります（任意の時刻にシークしても同じフレームになります）。動画は20秒・30fps。 |
| 重力 | 3.96 m/s²。ミニチュアが自然な速さに見えるよう、苔玉の振り子の周期から決めています（フルードの相似則、時間は実物の0.635倍）。 |
| フレーム時間 | 落ち葉9枚の落下中に中央値 6.3ms、90パーセンタイル 8.2ms。操作しない場合は 5.5ms / 7.4ms（1280×800、ピクセル比1、GPU の完了を待って計測）。 |
| 初回描画まで | 1.2〜1.3秒 |
| 転送量 | 非圧縮で約1.5MB（大半は three.js） |

## 技術解説

### 葉の上の水滴

- 垂れ下がる水滴の形状は、表面張力と重力のつり合い（ヤング–ラプラス式）で決めています。計測ツールでの輪郭の誤差は0.5px以内です。
- 水滴は、重力が接触線のピン止め力を下回る間は静止します（Furmidge の式）。葉が傾いて葉に沿った重力成分が上回ると、すべり始めます。接触角はイロハモミジの実測値（Wang ら、葉の表面で82°）を使用しています。
- 水滴は平面ではなく、動く葉の曲面の上に置いています。葉が横向きになっても水滴は葉から浮きません（最大のずれは0.93mm から0.02mm に減りました）。
- 接触した水滴は必ず合体します。操作なしの2分間を1/60秒ごとに検査し、重なったまま残る組がないことを確認しています。
- 仮想シャッターの開角度は180°（30fps で1/60秒）です。落下中の水滴はシャッターが開いている間の軌跡を重ねて描画するため、光の筋として見えます。落下の加速度は実測で0.95g（残りは空気抵抗）です。
- 苔に着地した水滴は吸収され、その部分は濡れて暗くなります。苔に水滴が落ちる様子の観察（Pan ら 2016、Roth-Nebelsick ら 2022）を参考にしています。

### 苔

- 苔の茎はジオメトリで生成し、群落表面からの突出量に応じて日光の当たり方を変えています。mrdoob の 05 Moss を参考にしています。
- 1ピクセルより細かい茎は、下の面に平均化して描画します。泥炭と苔の先端を1枚のタイルにまとめ、スマートフォンで1ピクセルに複数の粒が入る場合はミップマップで平均化します。

### もみじ

- 葉は葉柄を基準にモデリングし、葉身を放射状に広げ、裂片に鋸歯を付けています。透過光と葉の表裏の違いは、イロハモミジの写真と比較して調整しました（写真：Marco Mussita、iNaturalist、CC BY 4.0。比較用のみで、リポジトリには含みません）。
- 揺らしたりなでたりすると葉が枝から離れ、部屋の中を落下します。落葉のタイミングを分散させ、どのシードでも約2分で散りきるようにしています。
- 生え直した葉は元の葉柄に戻ります。生え直しが終わると、同じ時刻の操作しない場合のフレームとピクセル単位で一致します。

### 紐

- 紐の上端は固定し、苔玉はその下で揺れ、紐を軸にねじれます。揺れは減衰振動の解析解で計算しているため、任意の時刻の状態を直接求められます。

### 部屋と光

- 窓の細い隙間から直射日光が植物に当たり、左側の広い開口部が窓まわりの漆喰を照らします。直接光、ベイクした間接光、漆喰からの反射光は、すべて同じ開口部の形状から計算しています。
- 間接光は、ページ読み込み時に Web Worker でベイクします。mrdoob の 19 Erosion の `bake.js` をもとに、部屋の簡易形状で光の反射を計算し、反射のたびに面の色を反映しています。直射日光のみ毎フレーム描画し、シャドウマップで影を付けています。
- 光の筋の中のほこりは、窓からの光をカメラ方向へ散乱させます。mrdoob の 19 Erosion と 16 Spore を参考にしています。

## 開発

```sh
npm install
npm run dev     # http://localhost:5173/
npm run build   # dist/ に出力
```

リポジトリ直下の `index.html`、`loading.js`、`assets/` は `dist/` のコピーで、GitHub Pages で公開しています。

## ディレクトリ構成

```
days/kokedama/    作品本体: main.js（シーン）、moss.js・wet-moss.js・surface-grain.js（苔）、
                  maple.js・leaf-touch.js・leaf-fall.js（もみじ）、hanger.js（紐と揺れ）、
                  dew.js・water-*.js（水滴）、room-*.js・window-*.js（光）、loading.js（ローディング画面）
shared/           Dotty Daily 共通のモジュール: 時間とループのユーティリティ、シード付き乱数、録画、
                  water/（動く面の上の水滴。この作品で作成）
index.html, loading.js, assets/   ビルド済みのファイル
licenses/         サードパーティーのライセンス
media/            プレビュー GIF と、ブラウザで動かせないときにページで流す録画
process/          制作の記録: 27 回の一覧と、そのうち 3 回の指示と報告の全文（英語）
```

## 作者

Dotty（[@dotty_yoso_neko](https://x.com/dotty_yoso_neko)）。コンセプトアートは GPT Image 2 で作成し、それをもとに GPT-6.2 Astra がコードを書きました。ディレクションとレビューは Claude Code で行っています。

制作の記録は [process/](process/) にあります（英語）。27 回の作り直しの一覧と、そのうち 3 回の指示と報告の全文を載せています。

## クレジット

- ライティング、葉と苔のマテリアル：mrdoob「Codevember 2026」（05 Moss、16 Spore、17 Kelp、19 Erosion）をもとにしています。MIT — https://github.com/mrdoob/codevember-2026 ・ [`licenses/Erosion-LICENSE.txt`](licenses/Erosion-LICENSE.txt)
- 水滴のシェーディング：Adam Chernick「Codevember 2026」（14 Tension、20 Cocoon）をもとにしています。MIT — https://github.com/acher249/codevember-2026 ・ [`licenses/Codevember-acher249-LICENSE.txt`](licenses/Codevember-acher249-LICENSE.txt)
- 時刻から絵を決めるループの設計：akella を参考にしています — https://github.com/akella/codevember-2026
- three.js、MIT — https://github.com/mrdoob/three.js ・ [`licenses/three-LICENSE.txt`](licenses/three-LICENSE.txt)
- Mediabunny（ブラウザー内録画、R キー）、MPL-2.0、改変なし — https://github.com/Vanilagy/mediabunny ・ [`licenses/mediabunny-LICENSE.txt`](licenses/mediabunny-LICENSE.txt)

## 参考文献

- 水滴がすべり始める条件：C. G. L. Furmidge, J. Colloid Sci. 17 (1962) — https://doi.org/10.1016/0095-8522(62)90011-9
- イロハモミジの葉の接触角：Wang ら, Water 15 (2023) — https://doi.org/10.3390/w15122152
- 苔による水の収集：Pan ら, "The upside-down water collection system of *Syntrichia caninervis*", Nature Plants 2, 16076 (2016) — https://doi.org/10.1038/nplants.2016.76
- 雨滴が植物（苔を含む）に当たるときの力と葉の反応：Roth-Nebelsick ら, "When rain collides with plants — patterns and forces of drop impact and how leaves respond to them", J. Exp. Bot. 73 (2022) 1155–1175 — https://doi.org/10.1093/jxb/erac004

## ライセンス

MIT（[LICENSE](LICENSE)）。他者のコードをもとにした部分は、上記それぞれのライセンスに従います。
