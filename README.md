# Dotty Daily 01 / Kokedama

English | [日本語](README.ja.md)

<img src="media/preview.gif" alt="A hanging moss ball with a maple sprig, swaying after a touch while leaves fall" width="400">

**[Open it live →](https://dotty-little-studio.github.io/kokedama/)** · mouse or touch · WebGPU, with a WebGL fallback

A *kokedama* (苔玉, "moss ball") hangs on a cord in a dim room, with one maple sprig growing out of it, its leaves turned red. A narrow gap in the window lets one shaft of sun in, and dust drifts through it. Raindrops are still sitting on the leaves. As the sprig sways, a drop slides down a leaf, joins the drop below it, and the pair falls into the moss, which soaks it up and darkens where it landed. Grab the ball and it swings on its cord; brush the leaves and they flutter, and some let go. The moss, the maple, the room and its light are all generated in code.

## How to play

- **Grab the moss ball** (press on it and drag) and it swings on its cord. Shake it hard and leaves fall.
- **Brush across the leaves** and they flutter; brush a leaf enough, or press on it, and it lets go. Falling leaves can be stirred in the air.
- Leave it alone and it plays by itself: in the first two minutes, drops join and fall three times (from 5.8 s, 40.4 s and 81.7 s) and land on the moss seven times.
- After you knock leaves off, a **Regrow leaves** button appears at the bottom right. Press it and the fallen leaves grow back from where they were attached, in 1.5 s. Leaves that fall on their own do not bring up the button.
- **S** saves the current frame as a PNG. **R** records one loop as an MP4, in the browser.

### URL options

| Option | What it does |
| --- | --- |
| `?set={"demo":1}` | A scripted finger shakes the plant at 4.1 s and 11.75 s, and the leaves grow back at 16.7–18.2 s, so the 20 s video loops seamlessly (as in the preview). |
| `?t=5` | Freeze the picture at 5 s. |
| `?size=1080x1080` | Render at a fixed size, at one pixel per CSS pixel (for stills and recordings). |
| `?webgl` | Force the WebGL backend. |
| `?dpr=1` | Set the pixel ratio (default: the screen's, capped at 1.5). |
| `?orbit` | Free camera: drag to orbit. |
| `?loader=3` | Keep the loading screen (a single maple leaf on a thread) up for at least 3 s. |

## At a glance

| | |
| --- | --- |
| Renderer | three.js r187 `WebGPURenderer`, shaders in TSL. Falls back to WebGL 2 when WebGPU is unavailable. |
| Loop | The sway, the light and the air repeat every 10 s. The water and the falling leaves run on a clock that does not wind back, and both are still fixed by time: seek to any time, in any order, and you get the same frame. Videos are 20 s at 30 fps. |
| Gravity | One value, 3.96 m/s², set from how fast the ball swings so that the miniature moves at a believable pace (Froude scaling: time runs 0.635 × real). |
| Frame time | 6.3 ms median, 8.2 ms at the 90th percentile while nine leaves are falling; 5.5 / 7.4 ms untouched (1280 × 800, DPR 1, waiting for the GPU to finish). |
| First frame | 1.2–1.3 s. |
| Download | About 1.5 MB before compression, most of it three.js. |

## How it works

### Water on the leaves

- A hanging drop takes the shape that balances surface tension against its weight (Young–Laplace). Our measuring tool finds its outline within 0.5 px of that shape.
- A drop stays put while its weight is less than the contact line can hold (Furmidge). As the leaf tilts, the share of its weight along the leaf grows, and when it wins, the drop slides. Contact angles for Japanese maple are from Wang et al. (82° on the upper surface).
- Drops sit on the curved, moving surface of the leaf, not on a flat stand-in: when a leaf turns edge-on, its drops stay on it (the worst gap went from 0.93 mm to 0.02 mm).
- Drops that touch always merge. Two minutes of the untouched piece were checked every 1/60 s: no pair ever stays overlapping.
- The virtual shutter is open 180° (1/60 s at 30 fps), so a falling drop is drawn as everything it passed through while the shutter was open: a streak of light. Measured, a falling drop accelerates at 0.95 g, the rest lost to air.
- When a drop lands on the moss, the moss takes it in and the spot stays dark and wet, after observations of drops landing on moss (Pan et al. 2016; Roth-Nebelsick et al. 2022).

### The moss

- Moss shoots are fine geometry; each shoot's sunlight is split by how far it stands out of the cushion, after mrdoob's 05 Moss.
- Where shoots are too fine for a pixel, their light is averaged onto the surface under them. One tile holds both the rough peat and the rounded moss tips, and its mip chain averages them when a phone pixel covers several grains.

### The maple

- Each leaf is modelled from its petiole: the blade fans out around it, with serrated lobes. Light shining through a leaf and the difference between its upper and lower surfaces were compared with photographs of real Japanese maple leaves (by Marco Mussita, iNaturalist, CC BY 4.0, used for reference only; not in this repository).
- Leaves let go when shaken or brushed and fall through the room. The release times are spread so that a season of falling leaves lasts about two minutes for any seed.
- Regrown leaves come back on their own petioles; once regrowth ends, the picture is pixel-identical to the untouched piece at the same time.

### The cord

- The knot at the top of the cord is fixed; the ball swings beneath it, and twists about the cord. The swing is an exact damped oscillator, so it can be sampled at any time, however long after a push.

### The room and its light

- A narrow gap in the window admits direct sun onto the plant; a wider opening further left lights the window's plaster reveal. The same opening is used for the live light, the baked light and the light that leaves the plaster.
- Light bounced around the room is baked when the page loads, in a Web Worker, adapted from mrdoob's 19 Erosion `bake.js`: light leaving a coarse copy of the room, filtered by the colour of each surface it bounces off. The direct sun is always drawn live, with its shadow map.
- Dust in the shaft of sun scatters window light towards the lens, after mrdoob's 19 Erosion and 16 Spore.

## Run it locally

```sh
npm install
npm run dev     # http://localhost:5173/
npm run build   # writes dist/
```

The site at the root of this repository (`index.html`, `loading.js`, `assets/`) is a copy of `dist/`, served by GitHub Pages.

## What is in this repository

```
days/kokedama/    the piece: main.js (scene), moss.js, wet-moss.js, surface-grain.js (moss),
                  maple.js, leaf-touch.js, leaf-fall.js (maple), hanger.js (cord and swing),
                  dew.js and water-*.js (drops on the leaves), room-*.js and window-*.js (light),
                  loading.js (loading screen)
shared/           the runtime shared by Dotty Daily pieces: clock and loop helpers, seeded random,
                  recording, and water/ (drops on moving surfaces, first made for this piece)
index.html, loading.js, assets/   the built site
licenses/         licence texts of third-party code
media/            the preview GIF, and the recording the page plays when the browser cannot run the piece
process/          how it was made: all 27 rounds, and three of them in full
```

## Made by

Dotty ([@dotty_yoso_neko](https://x.com/dotty_yoso_neko)). The concept art was drawn with GPT Image 2; the code was written by GPT-6.2 Astra from that art, directed and reviewed in Claude Code.

How it was made, round by round, with three of the 27 briefs and reports in full: [process/](process/).

## Credits

- Lighting, leaf and moss materials adapted from mrdoob, Codevember 2026 (05 Moss, 16 Spore, 17 Kelp, 19 Erosion), MIT — https://github.com/mrdoob/codevember-2026 · [`licenses/Erosion-LICENSE.txt`](licenses/Erosion-LICENSE.txt)
- Water drop shading adapted from Adam Chernick, Codevember 2026 (14 Tension, 20 Cocoon), MIT — https://github.com/acher249/codevember-2026 · [`licenses/Codevember-acher249-LICENSE.txt`](licenses/Codevember-acher249-LICENSE.txt)
- Clock-driven loop after akella — https://github.com/akella/codevember-2026
- three.js, MIT — https://github.com/mrdoob/three.js · [`licenses/three-LICENSE.txt`](licenses/three-LICENSE.txt)
- Mediabunny (in-browser recording, R key), MPL-2.0, unmodified — https://github.com/Vanilagy/mediabunny · [`licenses/mediabunny-LICENSE.txt`](licenses/mediabunny-LICENSE.txt)

## Sources

- Sliding onset: C. G. L. Furmidge, J. Colloid Sci. 17 (1962) — https://doi.org/10.1016/0095-8522(62)90011-9
- Contact angles of Japanese maple leaves: Wang et al., Water 15 (2023) — https://doi.org/10.3390/w15122152
- Water collection by moss: Pan et al., "The upside-down water collection system of *Syntrichia caninervis*", Nature Plants 2, 16076 (2016) — https://doi.org/10.1038/nplants.2016.76
- Raindrop impact on plants, including moss: Roth-Nebelsick et al., "When rain collides with plants — patterns and forces of drop impact and how leaves respond to them", J. Exp. Bot. 73 (2022) 1155–1175 — https://doi.org/10.1093/jxb/erac004

## License

MIT, see [LICENSE](LICENSE). Code adapted from others keeps its own licence, listed above.
