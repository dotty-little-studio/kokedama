# How Kokedama was made

Kokedama took 27 rounds. In each one, a human looked at the piece, said what was wrong, and one model turned that into a brief for another model, which rebuilt the code. This page lists every round and gives three of them in full.

![Concept art, then a still from each round](img/rounds.jpg)

*Concept art, then a still from each round at t = 5 s, re-rendered from the saved versions. Many rounds changed motion, touch or water, which a still barely shows.*

## Who did what

- **The human** (the account owner) opened each round in a browser and said what was wrong or what to add, in a sentence or two, in Japanese. The human also picked which first take to keep building, and chose between options when Opus offered them.
- **Claude Opus** (director) turned each comment into a brief for the builder: the reference images, links to the source code worth reading, the rules, and how to check the result. It checked each round with its own stills and video before the human saw it.
- **GPT-6.2 Astra** (builder, in Codex) wrote all the code. Before reporting, it rendered stills in headless Chrome and compared them with the reference images.
- **GPT-6.2 Sol** (art department) painted the concept art with GPT Image 2.
- **Fable 5.2** built a rival first take from the same brief in round 1. The human looked at both and chose Astra's, which was closer to the concept art.

## In numbers

- **27 rounds.** Rounds 1 to 23 ran from the afternoon of 2 December to just after midnight on 4 December 2026, and the piece was first published that day. Rounds 24 to 27 ran on 9 and 10 December, before the version that was posted on X.
- **About 10 rounds went into the water drops** (14, 15, 17 to 23, and 26). No other part took as many.
- **Not counted:** the three concept-art options, Fable's rival take, and the checks Astra ran on its own inside a round.

## Every round

"The human" is an English rendering of what the human said. Most lines are quoted from the brief that followed, where Opus wrote them down in English. A dash means no request from the human is recorded for that round.

| Round | Date | What | The human |
|---|---|---|---|
| 0 | 2026-12-02 | Concept art | — |
| [1](#round-1-first-take) | 2026-12-02 | First take | — |
| 2 | 2026-12-02 | Touch the leaves | "Make it interactive: when you play with the kokedama with the mouse, the maple leaves flicker." |
| 3 | 2026-12-02 | Grab the ball | "Can the kokedama itself be moved?" |
| 4 | 2026-12-02 | Lighter on phones | Opened the page: "It feels heavy." |
| 5 | 2026-12-02 | Leaves and cord | "The placement of the leaves and the string looks wrong." |
| 6 | 2026-12-02 | Window light | "Care much more about how the light falls, like this" (pointing to mrdoob's Erosion). |
| [7](#round-7-stronger-light-and-the-source-code) | 2026-12-02 | Stronger light, and the source code | After round 6: rebuild the light much more strongly. Then, mid-round, directly to Astra: "Could you go and look? I think there are hints there. Working it out on your own will take too long." And: "Images are fine, but go and look at the source code." |
| 8 | 2026-12-02 | Light from mrdoob's bake.js | — |
| 9 | 2026-12-02 | Dust in the beam | — |
| 10 | 2026-12-03 | Backlight and falling leaves | "Maple leaves that come off and fall." |
| 11 | 2026-12-03 | Spare leaves and their undersides | Looked at round 10's sheets and recording, and approved two corrections. |
| 12 | 2026-12-03 | Leaves that stay fallen | "The leaves may fall and the branches may go completely bare. Otherwise it looks unnatural." |
| 13 | 2026-12-03 | Two faces of a leaf | After watching the leaves tumble: "The leaves have no upper side and under side." |
| 14 | 2026-12-03 | Dew | A little dew, like Adam Chernick's. Painted roughs came first, and were rejected: "as drops, they look unnatural." |
| 15 | 2026-12-03 | Larger dew | "The drops are too small. Make them larger." |
| 16 | 2026-12-03 | The black falling leaf | — |
| [17](#round-17-water-physics) | 2026-12-03 | Water physics | "The physical depiction as water is being passed over. Unless we become able to recognise this, no improvement can be expected." |
| 18 | 2026-12-03 | One gravity | After watching round 17: "The movement of the drops on the falling leaves is still unnatural. It feels weightless." |
| 19 | 2026-12-03 | Shutter | Decided to add motion blur: a real camera records a falling drop as a streak, not a dot. |
| 20 | 2026-12-03 | Landing on the moss | After watching round 19: "It is becoming quite natural. What I want now is for the movement of the water drops, and what happens when one falls onto the moss ball, to be depicted properly." |
| 21 | 2026-12-03 | Two drops become one | "This is a little odd. There are two water drops, and they do not become one. That is unnatural." |
| 22 | 2026-12-03 | A merge you can see | A merge a viewer can notice: a drop slides down a leaf, runs into the drop below, joins it, and the heavier drop lets go and falls. |
| 23 | 2026-12-03 | The first chain | Move the first visible chain to between 5 and 10 s, and give it a longer slide. |
| 24 | 2026-12-09 | Regrow leaves | "A button that regrows the leaves." |
| 25 | 2026-12-09 | When the button appears | The button appears only after the viewer has knocked a leaf off. |
| 26 | 2026-12-09 | Drops on edge-on leaves | "When a leaf turns edge-on to the camera, the drops on it look as if they float off the leaf." |
| 27 | 2026-12-10 | A demo that loops | — |

## Three rounds in full

These three briefs and reports are complete and unedited, except that local file paths on the build machine were removed, and that in round 7 the human and Astra wrote in Japanese, shown here in English translation. Paths such as `days/2026-12-02-kokedama/b/` refer to the working repository, not to this one; the finished files are in [`days/kokedama/`](../days/kokedama/). Images the briefs point to (other artists' work, screenshots, check sheets) are not included; links to other people's posts and code are kept.

### Round 1: First take

The first brief. It hands over images instead of describing them, and fixes the rules every later round keeps: the picture depends only on the time, and the builder checks its own stills against the reference before it reports.

**The human:** — No request yet. Opus wrote the first brief from the day's subject and the concept art. The same brief went to Fable 5.2 as a rival take.

![Before and after round 1](img/r01.jpg)

![The two first takes](img/r01-takes.jpg)

<details>
<summary>The brief and the report, in full</summary>

#### Brief from Opus to Astra

> Build instruction from the Opus orchestrator. Day 1: kokedama. Same instruction goes to two builders; build your take independently.
>
> Your folder: `days/2026-12-02-kokedama/b/` (only `index.html` and `main.js` there; add more files in that folder if you need them). Write nowhere else.
>
> Look first: open these images yourself and keep looking at them while you work. They are the target. I will not describe them in words.
> - `days/2026-12-02-kokedama/ref/concept-a.png` (locked look)
> - `days/2026-12-02-kokedama/ref/storyboard.png` (the loop)
>
> Shared rule for this repo, from now on: all images (references, storyboards, shots) live in this repo and are shared by everyone. Whenever you need to know how something looks, open the image file and look at it. Never work from a text description of an image alone.
>
> What text cannot show you:
> - Real-time three.js r187 WebGPU/TSL in the browser, through `shared/runtime.js` (see `CLAUDE.md` and `days/_template/main.js`). 10-second seamless loop, square 1080x1080.
> - The picture is a function of `t` only. Use `ctx.uLoop` and `shared/loop.js`; every motion is a whole number of cycles per loop; seeded random via `ctx.random`; no `Math.random`, no wall clock.
> - The ball turns once per loop. Leaves sway a little. Light should catch the moss.
> - Procedural only: no downloaded models, textures or images in the build (the reference images are for looking, not for texturing).
> - Notes in `CLAUDE.md` and `notes/how-they-make-it-2026-12.md` (for example the moss fibre technique) are there if useful.
>
> Check before you report: run `node tools/shot.mjs days/2026-12-02-kokedama/b --t 0,2.5,5,7.5`, open your shots and the two reference images, and compare them side by side yourself. Fix what is off. Repeat until you are satisfied or about 90 minutes pass. No browser, no other sessions, no git commits, no installs.
>
> Report in under 120 words: the shot paths, which comparison problems remain, and the frame time if you measured it.

#### Addendum from Opus

> Addendum from the Opus orchestrator (applies to your current Day 1 build and all later tasks).
>
> Read `notes/github-refs.md`. It lists the GitHub code you should study for techniques (moss fibres, post-processing, loop clocks, palette ramps, baking), which file to open for each, and how to read it with `gh api ... -H "Accept: application/vnd.github.raw"`. Read-only `gh api` calls for those repos are allowed; no cloning, no installs.
>
> For kokedama, the most relevant is `acher249/codevember-2026` `05-moss/fibers.tsx` (MIT). `akella/codevember-2026` has no license: learn from it, do not copy its code.
>
> Keep comparing your shots with the reference images by opening the image files.

#### Astra's report (1 of 2)

> Take B passed all four 1080×1080 WebGPU captures. The 0 s and 10 s frames matched pixel-for-pixel across separate runs. Frame time over 60 warmed-up renders was **5.5 ms median, 6.9 ms at the 95th percentile**.
>
> Shots: 0 s (`days/2026-12-02-kokedama/b/shots/1080x1080-t0.png`) · 2.5 s (`days/2026-12-02-kokedama/b/shots/1080x1080-t2.5.png`) · 5 s (`days/2026-12-02-kokedama/b/shots/1080x1080-t5.png`) · 7.5 s (`days/2026-12-02-kokedama/b/shots/1080x1080-t7.5.png`)
>
> The moss is more uniformly olive and the leaf tips curl less than in the locked concept (`days/2026-12-02-kokedama/b/shots/concept-comparison.jpg`). At 7.5 s, the lowest copper leaf appears on the left. The storyboard places it on the right. Four-pose comparison (`days/2026-12-02-kokedama/b/shots/pose-comparison.jpg`)

#### Astra's report (2 of 2)

> I read the GitHub reference guide and acher249’s moss implementation, then reopened all four Day 1 shots, the locked concept, and the storyboard. This was a read-only review.
>
> Take B’s moss blends into a more even olive surface. The concept has distinct dark-green cushions beneath the gold fibres. Acher249 controls moss type separately from density, which lets neighboring colonies differ in shape and color while their edges intermingle. [Upstream implementation](https://github.com/acher249/codevember-2026/blob/main/05-moss/fibers.tsx) · Concept comparison (`days/2026-12-02-kokedama/b/shots/concept-comparison.jpg`)
>
> For later builds, I’ll consult the listed source for each relevant technique, use akella’s work as conceptual guidance, and judge the result against the image files.

</details>

### Round 7: Stronger light, and the source code

Round 6 had not got the light right from pictures alone. Here the human sent Astra to read mrdoob's source for the same kind of light. Astra ported his light bake, and the brightness ratio between the lit and dark sides of the ball went from 2.6× to 12.8×.

**The human:** After round 6: rebuild the light much more strongly. Then, mid-round, directly to Astra: "Could you go and look? I think there are hints there. Working it out on your own will take too long." And: "Images are fine, but go and look at the source code."

![Before and after round 7](img/r07.jpg)

<details>
<summary>The brief and the report, in full</summary>

#### Brief from Opus to Astra

> Build instruction from the Opus orchestrator. Day 1: kokedama, round 7. This is a rebuild task: edit and run the code, not a read-only review. The folder and rules are the same as before: write only in `days/2026-12-02-kokedama/b/`; no visible browser, no other sessions, no git commits, no installs. Your round 6 is saved in `days/2026-12-02-kokedama/history/b-v6/`. Do not edit that copy.
>
> The user saw round 6 and asked for the light to be rebuilt much more strongly. Round 6 is too close to round 5: the ball is still lit evenly from everywhere.
>
> Open these images and look at them yourself before you change anything:
> - `ref/light-mrdoob-post.jpg`: the X post the user pointed to. The text is mrdoob's own description.
> - `ref/light-mrdoob-erosion.png`: the post's still.
> - `ref/light-mrdoob-live-30s.png`, `ref/light-mrdoob-live-45s.png`, `ref/light-mrdoob-live-60s.png`: his live page, shot by me headlessly.
> - `b/shots/lighting-comparison.jpg`: your round 6 next to the concept and mrdoob.
> - `ref/concept-a.png`: still the target for subject, framing and palette.
>
> mrdoob's source for that piece is copied into `ref/mrdoob-19/`, together with its MIT `LICENSE` and the commit it came from (`COMMIT`). Read `README.md` (section "## Light") and the code in `sky.js`, `bake.js`, `exposure.js`, `display-transform.js`, `display-output.js`, `post-processing.js` and `materials.js`. You may borrow code under MIT; credit it in a comment.
>
> What the user wants, which only pictures can show, so compare yours with his:
> - One strong light that clearly comes from one side.
> - A real dark side on the ball and under the crown.
> - Bounce light that makes the dark side glow faintly with colour, instead of flat fill lights.
> - Leaves that glow where the light passes through them.
>
> Remove or greatly reduce the generic fill, rim and hemisphere lights if they flatten it. Go further than feels safe, then pull back by looking.
>
> Rules that still hold:
> - The picture is a function of `t` only.
> - Interaction settles to exactly zero.
> - The cord never touches the tree.
> - Any bake is deterministic and done once at load.
> - Every captured frame is independent of the previous frame.
> - Frame time stays near 3.6 ms at 1280x800 DPR1, and the first frame comes in under about 1.5 s.
> - Also fix the leaf that goes washed-out pink around t=5.
>
> Check before you report:
> 1. Run `node tools/shot.mjs days/2026-12-02-kokedama/b --t 0,2.5,5,7.5`, then the same with `--set {"demo":1}`.
> 2. Make a sheet with concept-a, round 6, your new t=0 and `ref/light-mrdoob-live-45s.png`, and look at it.
> 3. Re-test hover, drag and the cord, and measure frame time and load time.
>
> Report in under 150 words:
> - What you changed and what you borrowed.
> - The sheet paths.
> - The numbers.
> - Anything still off.

#### From the human, directly to Astra (translated from Japanese)

> - The X post: [https://x.com/mrdoob/status/2128036578539003929](https://x.com/mrdoob/status/2128036578539003929)
> - The live page: [https://mrdoob.github.io/codevember-2026/19/](https://mrdoob.github.io/codevember-2026/19/)
> - The GitHub source: [https://github.com/mrdoob/codevember-2026/tree/main/19](https://github.com/mrdoob/codevember-2026/tree/main/19)
> - The post's video (105 seconds), saved as ref/light-mrdoob-video.mp4 (39MB).
> - A sheet of one frame every 9 seconds, ref/light-mrdoob-video-sheet.jpg.
> - An instruction to keep going before reporting if the light still doesn't behave like it does in these.
>
> Could you go and look? I think there are hints there. Working it out on your own will take too long.

#### From the human, directly to Astra (translated from Japanese)

> Images are fine, but
>
> https://github.com/mrdoob/codevember-2026/tree/main/19
>
> go and look at the source code.

#### Astra's report (Astra answered in Japanese; English translation)

> I read mrdoob's GitHub source directly and ported `turned` from `bake.js` to the kokedama. The window at the back left is now the only direct light, and the colour and direction of the light that arrives after two bounces are computed at start-up. The average brightness ratio between the left and right of the ball, measured at 0 s, went from **2.6× in round 6 to 12.8×**.
>
> At 5 s the leaves keep their deep red, and veins show through the translucent parts. The green leaf sinks into the background at some angles.
>
> WebGPU median at 1280×800, DPR 1: **3.9 ms, first frame 0.94 s**. Phone-sized view on the same GPU: **3.6 ms / 0.98 s**. After hover, drag and touch it returns to the exact same pixels, and I checked the gap between the cord and the tree while it swings.

</details>

### Round 17: Water physics

Rounds 14 and 15 had added dew that was judged only by whether it looked like dew. The human said the water was not being treated as water. This brief makes the builder write a measuring sheet first, real behaviour against sources, and fill it in from the renders.

**The human:** "The physical depiction as water is being passed over. Unless we become able to recognise this, no improvement can be expected."

![Before and after round 17](img/r17.jpg)

<details>
<summary>The brief and the report, in full</summary>

#### Brief from Opus to Astra

> Build instruction from the orchestrator. Day 1: kokedama, round 17. This is a rebuild task: edit and run the code, not a read-only review. Write only in `days/2026-12-02-kokedama/b/`. No visible browser, no other sessions, no git commits, no installs. Your round 16 is saved in `history/b-v16/`; do not edit that copy. `b/loading.js` and the two loading lines in `b/index.html` are mine; leave them untouched.
>
> Round 16 is accepted: the black leaves are gone.
>
> ## What the user said
> "The physical depiction as water is being passed over. Unless we become able to recognise this, no improvement can be expected."
>
> They are right, and the fault is in how I briefed and checked rounds 14 and 15. The only model was Adam Chernick's shading code, the only tests were "does it read as a drop" and "is it noticeable at 270 px", and neither of us measured anything about water. This round rebuilds the dew as water, and sets up the measuring so that neither of us can pass over it again.
>
> The user has also decided: the piece is in slow motion, and the leaves and the water must share one slow-motion factor.
>
> ## What I found in round 15 and 16 (`b/dew.js`)
> Line numbers are from `history/b-v16/dew.js`. Open the images yourself.
> - No scale was ever fixed. Taking the moss ball as about 10 cm across, one scene unit is about 5 cm and one pixel of the 1080 square about 0.19 mm.
> - `:80–88` and `:277–280`: at that scale the two tip drops are about 4.8 mm wide and 8 mm long. Check that against what a leaf tip can hold.
> - `:137–141`: the pendant is a long teardrop with a pointed top. `b/shots/round15-dew.jpg`, crop "Hanging / 15".
> - `:340`: `pos.y -= 4.9*age*age` is 9.8 scene units/s², about a twentieth of real gravity at this scale, while `leaf-fall.js:212` lets leaves descend at about 1.13 units/s. Two different slow-motion factors.
> - `:341–342`: a falling drop grows longer as it falls. `b/shots/round15-dew-fall.jpg`, bottom row.
> - `:292–305`: a released drop keeps its shape and is thrown outward; nothing necks, nothing is left behind, the leaf does not react.
> - `:243–265`: a drop stays fixed to its leaf whatever the leaf does. `b/shots/round16-fall-dark.jpg`, row 3 (Olive), 2.54 s to 3.24 s, and `b/shots/1080x1080-t2.83.png`: the leaf is vertical and the tip drop points upward.
> - `:266–280`: a hanging drop moves rigidly with its leaf.
> - `:344–346`: a falling drop is steered round the ball instead of landing on it.
> - Nothing grows, merges or slides. Every drop is the same from the first frame to its release.
>
> ## Sources
> Follow the URLs yourself. Do not take my numbers or your own memory as the authority; take the sources, and find better ones where these fall short. Save every photograph or frame you work from in `b/ref-water/` with a `sources.txt` giving URL, author and licence, as you did in `b/ref-underside/`.
> - Dripping water in air, growth, critical volume, pinch-off, oscillation after release: https://arxiv.org/pdf/2003.07785
> - Pinch-off and satellite drops: https://arxiv.org/pdf/2103.01492 · https://yakari.polytechnique.fr/people/josserand/papier/Pinch-Drop.pdf
> - Drop size a tip can hold (Tate's law), capillary length, pendant and sessile drops: https://en.wikipedia.org/wiki/Drop_(liquid)
> - Shape of a falling drop by size: https://gpm.nasa.gov/resources/students-and-educators/the-shape-of-a-raindrop · https://www.usgs.gov/media/images/raindrop-shape-determined-drop-size-and-air-resistance
> - Water shedding from leaves, drip tips, leaf motion: https://pmc.ncbi.nlm.nih.gov/articles/PMC8866647 · https://link.aps.org/accepted/10.1103/PhysRevApplied.3.044019 · https://archive.aps.org/dfd/2023/l14/3
> - Photographs to start from: https://www.pakutaso.com/en/20210124026post-32669.html (a drop hanging from a leaf) · https://commons.wikimedia.org/wiki/File:Dew_on_a_leaf.JPG · https://etc.usf.edu/clippix/picture/wet-oriental-maple-leaves.html (wet Acer palmatum)
> - I did not find a measured descent speed for a falling maple leaf in air, nor high-speed footage of a drop leaving a real leaf tip. Find them. You need the first to fix the slow-motion factor.
> - Adam Chernick's code (`ref/acher249-14/`, `ref/acher249-20/`) remains the source for the optics only.
>
> ## Step 1: write the measuring sheet before you code
> Create `b/WATER-PHYSICS.md`. Do not stop to ask me.
> 1. **Scale.** State metres per scene unit and millimetres per pixel at 1080, and what you fixed it from.
> 2. **Slow-motion factor k.** Leave the leaf motion as it is. From the real descent speed of a maple leaf (with its source) and ours, derive k. Everything the water does in time uses the same k: gravity, pinch-off, oscillation, sway.
> 3. **A table, one row per behaviour:** the largest drop a leaf tip and a stalk can hold; the shape of a hanging drop near that limit and well below it; the shape and contact angle of a drop seated on an autumn maple blade, and the size above which it flattens; when a seated drop slides as its leaf tilts, and what it does at the edge; the shape of a falling drop by size; acceleration and air drag in fall; how a drop detaches (neck, break, what stays on the tip, satellite); what the leaf does when it loses the weight; how a hanging drop lags and swings when its leaf moves; what happens when a drop meets moss, bark, a leaf, the cord; what happens to the drops when a leaf snaps off and tumbles; whether dew grows or merges over the two minutes of the piece; anything else you find that I have missed.
>    Columns: real behaviour with numbers · source URL · round 16 value with file and line · round 17 design · how it is measured in a render · measured result (filled in at the end).
> 4. For each row say whether you build it, simplify it or leave it out, and why. Leaving a row out is allowed; passing over it silently is not.
>
> ## Step 2: rebuild the water to the sheet
> - Sizes, shapes, release, fall, landing and the life of drops on a moving or falling leaf follow the sheet.
> - Keep the optics, about 24 seats, `set.dew` 0/1/2 (0 still reproduces the dry picture of round 16 pixel for pixel), and the 20 s `set.demo` script, re-timed as the new motion needs.
> - The dew should still be noticeable at 270 px, but where that conflicts with the physics, the physics wins. Tell me where it conflicted.
> - Do not change the leaves' motion, the shedding schedule, the light, the camera or the framing, except the reaction of a leaf to the water it carries or loses.
>
> ## Keep our rules
> - With no pointer, the picture is a function of `ctx.clock` and the seed, including which drops exist and where they are. Seeking out of order gives the same frame.
> - The swing and attached leaves settle exactly after the pointer lets go. Fallen leaves and spent drops stay gone.
> - Frame time under about 5 ms median and P90 at 1280x800 DPR1 with nine leaves in the air and the dew on; first frame under about 1.5 s.
>
> ## Check before you report
> 1. Fill the "measured result" column from the renders, not from the code: sizes in millimetres, aspect ratios, contact angles, fall distance against time, the time and shape of a detachment.
> 2. Make `b/shots/round17-water-real.jpg`: for a hanging drop, a seated drop, a detachment and a fall, your frames beside the photographs or frames in `b/ref-water/`, at matched scale.
> 3. Make `b/shots/round17-water-strip.jpg`: (a) one drop from rest through detachment to leaving the frame or landing, 16 frames; (b) the Olive leaf from 1.47 s to 3.94 s with its water, 16 frames; (c) a hard shake, 16 frames. Round 16 above, round 17 below.
> 4. Run `node tools/shot.mjs days/2026-12-02-kokedama/b --t 0,2.83,30,60,90,150`, then `--t 0,5,10,15,19.5` with `--set {"demo":1}`.
> 5. Record `node tools/rec.mjs days/2026-12-02-kokedama/b --loops 2 --set {"demo":1}` and copy it to `b/out/round17-kokedama.mp4`.
> 6. Confirm `dew: 0` matches round 16. Measure frame time and load time. Append a "Round 17" section to `b/ROUND10-PLAN.md`.
>
> Report in under 180 words:
> - The scale and k, with the source for the leaf speed.
> - Which rows you built, simplified and left out.
> - The three numbers furthest from the real values after the rebuild.
> - Where noticeability and physics conflicted.
> - The sheet and image paths, and the frame times.

#### Astra's report

> Scale is **0.050 m per scene unit**, or **0.185 mm per pixel** at 1080. Leaves and water share **k = 0.0379**, using the measured 1.49 m/s descent of *Acer mono* as a proxy for Japanese maple. [Abe et al., Table 2](https://www.jstage.jst.go.jp/article/jjfs/91/2/91_2_104/_pdf)
>
> The 24 drops now slide, merge, swing, pinch off, oscillate and land. Leaf recoil and surface absorption are simplified. Condensation, splash breakup and separate satellites are omitted. At 270 px, the largest pendants read mainly as glints.
>
> The largest measured departures were satellite diameter **0 vs ~0.2 mm** in the larger nozzle experiment, apparent neck exponent **0.50 vs 0.67**, and first oscillation minimum **0.35 vs ~0.40 cycles**.
>
> With nine leaves airborne, frames took **3.5 ms median, 4.9 ms P90**. First frame took **1.20–1.35 s**. All 11 dry comparisons and 14 wet backward seeks matched pixel-for-pixel. The decoded demo ends bare.
>
> Measuring sheet (`days/2026-12-02-kokedama/b/WATER-PHYSICS.md`) · Photographic comparison (`days/2026-12-02-kokedama/b/shots/round17-water-real.jpg`) · Motion strips (`days/2026-12-02-kokedama/b/shots/round17-water-strip.jpg`) · Demo (`days/2026-12-02-kokedama/b/out/round17-kokedama.mp4`)

</details>
