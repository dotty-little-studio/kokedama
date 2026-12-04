# Water on moving surfaces

This directory contains the three.js r187 water simulation, optical renderer and headless gauges used by the kokedama and the condensation pane. Import from `/shared/water/index.js`. Both pieces run the same contact, flight, impact and exposure code.

## Host contract

1. Make a physics instance with `waterPhysics({metres, gravity, sceneGravity, waterTime, material, materialFor})`. `metres` is metres per scene unit. The default laboratory gravity is 9.81 m/s², scene gravity is laboratory gravity divided by scale, and physical seconds per clock second are `sqrt(sceneGravity * metres / gravity)`. World Y points up. Supply `materialFor(site)` when receivers or seats have different retention or uptake. A batch shares its optical contact angle. The kokedama uses 0.05 m/unit and 79.1183 units/s². The pane uses 0.05 m/unit and normal Earth gravity.
2. Seed once with `ctx.random`. Pass consecutive zero-based `id`, `kind`, local `at` and unit `normal` vectors and a positive `volume` in cubic metres for each seat. `hanging` starts a pendant. Optional `edges` describe allowable drainage paths, each with arc `length` in scene units. At a basal junction, `outlets` can continue on another path. A site may override `hysteresis`, `mobility` and effective wetted `contactRadius` (metres). Optional `feedVolume` and `flow` are a finite local reservoir in m³ and delivery in m³/physical second. `trace:true` retains swept contact intervals and widths for the host to draw. Keep seats and paths alive throughout the instance.
3. Create `optics=filmResolve(ctx,scene[,displayTransform])`. Supply `createWater(ctx,{physics,drops,camera,optics,light,anchor,collide,lowest,end,...})`. Add the returned `mesh` and optional `exposureMesh` to the scene. An empty seat array returns null. The optical adapter supports an orthographic camera facing down world −Z, with world Y up. Occlusion and the solver operate in 3D. Resize the optics to the drawing buffer, set the renderer target back to `optics.plate` before each update and expose `water.state()` as `__art.state().dew`. The pane is a working example. [Pane adapter](../../days/2026-12-04-ketsuro/try-water/main.js)
4. Call `water.update(ctx.clock,poseAt,pointer)` with unwrapped seconds. `poseAt(t)` must restore the unladen world transform for that time, even on a reverse seek. Register `water.shake(t)` for an input at a known scene time, or supply a replayable `{revision,shakes:[seconds]}` and use the same pointer trajectory to pose the host. Increase the revision when replacing history in place. Scripted forces use `shakeAt(tick,hz)`. The 240 Hz solver restores checkpoints and evaluates residual time and shutter samples independently. `end` is the finite simulation horizon in seconds. `invalidate()` rebuilds checkpoints after geometry or projection changes. The published plant also provides a legacy `inputTime()` for its existing irreversible live-mouse behaviour. Use timestamped input for seekable pieces.

| Adapter | Values supplied by the host |
| --- | --- |
| `anchor(site,edge,f,outPosition,outNormal)` | Pose the contact at the requested fraction of its path. With no edge, use the seed point. Write a world-space position and outward unit normal, and return whether the support exists. The solver derives local slopes, velocity and acceleration from these posed samples. |
| `collide(position,radius,ignoreSite)`, `lowest()` | Return a receiver site in its own local coordinates, or null. Respect a just-released contact when requested. The lowest visible Y bounds the free fall. |
| `relocate(seat,original,attempt,scratch)` | Optional deterministic alternative contact for an overlapping seed. Without a valid placement initialization fails and identifies the seat. |
| `applyLoad(states,clock)`, `framePose(poseAt)`, `afterPose(states,clock)` | Optional mechanical reaction, per-update transform cache and closing-pose presentation of impacts or cleared trails. At a given clock the host must rebuild from the supplied state. The pane rasterizes trail intervals in surface coordinates. |
| `retainedSeats(hit)`, `occluder(outCentre)` | On absorbing material, supply three local sites for retained surface water. The optional conservative solid sphere returns its radius for culling covered exposure samples. |
| `light` | Supply a background texture, scalar TSL `opening`, world-space unit `toSun`, a world-space `revealPoint`, linear RGB triples `sunColor`, `revealColor`, `highlightColor`, source `irradiance` and near/far refracted sampling distances in scene units. The depth-tested HDR plate supplies the view through each lens. |

## Wetting data

Angles are in degrees. Cosine hysteresis is `cos(receding) − cos(advancing)`. Retention uses water density 998 kg/m³ and surface tension 0.072 N/m. The transported volume is conserved at union. Optical bridge lobes share one owner. The contact-line friction reference is [Furmidge's tilted-drop experiments](https://doi.org/10.1016/0095-8522(62)90011-9).

| Material | Data and provenance | Retention and uptake |
| --- | --- | --- |
| Maple | **Measured and cited** Japanese maple upper 82 ± 6°, lower 93 ± 4°. The published effective cap uses 82° on both surfaces. [Wang et al., Table 1](https://doi.org/10.3390/w15122152) | **Fitted** Δcos 0.27, default mobility 0.016 s, individual rib overrides in the plant adapter. Selected round-23 ribs use 0.0596, 0.146 and 0.064. The 0.77 correction to pendant capacity and effective contact radii are fitted. Maple retains surface water. Its 0.15 s impact parameter does not represent bulk absorption. [Original measurements and fits](../../days/2026-12-02-kokedama/history/b-take/WATER-PHYSICS.md) |
| Glass | **Cited, read approximately from Figs. 6–7** unmodified soda-lime A-glass in water, static 38°, advancing 40°, receding 28°, giving Δcos ≈ 0.117. Long-chain ester treatment in the same study raises the static angle to about 105°. [Sygusch & Rudolph](https://doi.org/10.1016/j.apsusc.2021.150725) | Nonabsorbing. A separate hydrophilic-glass series measured 26.4 ± 6.9° before silanization. [Capillary rise experiments](https://www.sciencedirect.com/science/article/abs/pii/S0032591018300391) Kyowa measured static angles of 2.9 ± 0.4° on newly unpacked slides and 23.0 ± 0.8° after 72 h of air exposure, five measurements per condition. These describe contamination and preparation dependence. The pane's 0.004 s mobility and finite condensate supply are **fitted**. [Kyowa measured series](https://www.face-kyowa.co.jp/english/literature_knowledge/TN-002.html) |
| Moss | **Cited mechanism** a living cushion captures water and its shoots deform. **Fitted** effective optical angle 82°, active depth 0.55 mm, connected liquid fraction 0.24, effective hydraulic radius 5.8 µm. [Moss cushion studies](https://doi.org/10.1093/jxb/erac004) | Uptake time varies as squared wetting distance. Prewetting increases the wet footprint. The retained tip fraction varies from 6.5% to 17%. The effective impedance 0.0038 N·s/m and these fractions are **fits**. [Porous-film transport](https://doi.org/10.1103/PhysRevE.89.013015) |
| Bark, fibre, stalk | Published **fitted** effective parameters for immobilized contacts. The plant selects separate twig adhesion. | Surface films use a 0.40 s transport scale on bark and 0.15 s on fibre/stalk. Basal and stalk contacts can override the 0.20 mm default wet radius. |

At the pane's default seed, 38 drops start on 100 × 96 mm of glass. Two consume finite local condensate reservoirs of 0.85 and 0.70 µL at 0.0944 and 0.0778 µL/s. The merged cap depins under its own weight, collects smaller beads and perches at the lower rim. The test prescribes condensation supply and illustrates surface transport. It does not solve glass temperature, humidity or drop nucleation. A cleared trail represents swept condensate on the pane.

## Rendering and checks

`set.shutter` scales a fixed exposure from zero to 1/60 second. The moving lens samples the closing host image in scene-linear light. The default beauty plate uses a single sample per pixel for reproducible HDR shutter blending. A fourth argument to `filmResolve` selects native MSAA for an existing optical pipeline. The instantaneous matte uses the renderer’s native antialiasing. `set.matte="water"` instead returns instantaneous water coverage including visible remnant films and beads. `set.dew` density is a host seeding policy. Simulation volumes use m³; the public state and event ledger use µL. Public centres and radii use scene units.

| Files | Role |
| --- | --- |
| `index.js`, `materials.js` | Public exports and surface presets |
| `motion.js`, `contact.js`, `impact.js` | Clock, wetting and motion, convex contacts, impacts and uptake |
| `water.js`, `shutter.js` | Cap, pendant, ligament, optical passes, exposure integration and state readback |
| `film.js`, `present-frame.js` | HDR presentation, water matte and WebGPU submission |
| `checks/` | General overlap and ledger tools, published identity and benchmark fixtures, and their results |

Run from the repository root. The two general tools accept any piece exposing `__art.state().dew` with stable ids, stages and receivers. The minimum overlap representation is `center` and `r`. A library host additionally exposes on-demand posed primitives for mesh-based separation tests. The event logger uses physical event timestamps where available and otherwise reports observed stage transitions at 60 Hz.

```sh
node shared/water/checks/check-overlap.mjs days/2026-12-02-kokedama --output shared/water/checks/kokedama-overlap.txt --ledger shared/water/checks/kokedama-events.txt
node shared/water/checks/events.mjs days/2026-12-04-ketsuro/try-water --seconds 20 --demo 0 --dew 1
node shared/water/checks/kokedama-identity.mjs
node shared/water/checks/kokedama-performance.mjs
```

## Verified examples

The [kokedama identity record](checks/kokedama-identity.txt) compares decoded 1080² images with the published archive at 49 combinations of clock and settings. The 169 physical events in the [ledger](checks/kokedama-events.txt) reproduce the archived text byte for byte. [Paired frame timings](checks/kokedama-timing.txt) use 648 GPU-fenced frames per build at 1280 × 800 DPR1, with nine leaves airborne. [Four overlap scans](checks/kokedama-overlap.txt) cover 18,004 frames.

In the [pane recording](../../days/2026-12-04-ketsuro/try-water/out/loop-1080x1080.mp4), the initial union occurs at 1.4625 s. The run begins at 1.4667 s and collects seven beads before reaching the lower rim at 5.825 s. The cleared path is 84.5 mm. The opening pair has a subpixel gap in projection at 1080, so a connected-component gauge may measure both together until the merge. The overlap test uses their individual posed contact surfaces. [Tracking sheet](../../days/2026-12-04-ketsuro/try-water/shots/run.jpg) · [Run measurements](../../days/2026-12-04-ketsuro/try-water/shots/run-track.json) · [Pane events](../../days/2026-12-04-ketsuro/try-water/shots/events.txt)

Adam Chernick's Tension and Cocoon optics retain their [MIT notice](Codevember-acher249-LICENSE.txt). The display transform adapted from mrdoob's Erosion and Spore retains its [MIT notice](Erosion-LICENSE.txt).


## Curved condensation surfaces

A host may pass a unit `gravityDirection` to `waterPhysics` in the same coordinate system as its anchors. The default is downward along Y. For a close-up, set the material's `flowCaps` flag and select a polygon count with `segments`. A moving footprint responds to the mobility law, contact angles and speed. Set the matching optical `light.flowCaps` flag. A finite-area lamp can implement `light.roomRadiance(direction, position)` in scene-linear radiance and `light.contactOptics` for its illumination of a drop’s foot.

A site with `promoteVolume` (m³) uses its existing finite feed while below the threshold. The host draws this nucleus in its surface shader until the library emits a `promotion` and takes over rendering the volume. Its physical surface can coalesce before the handover. `world.seedClearanceMetres` is a nonnegative minimum gap between initial bodies, in addition to the convex-contact test.

`world.surfaceStep(states,clock,dt)` applies time-stamped host contacts before each canonical step. `world.collectFilm(state,states,from,to,clock)` returns the cubic metres picked up between two fractions of the runner's route. The host stores its depleted surface cells on the solver state using copy-on-write, then uploads their visible coverage in `world.afterPose`. Call `water.changedAt(firstEditedClock)` after appending or editing a pointer stroke. This replays affected checkpoints during the next seek. The [cold tumbler](../../days/2026-12-04-ketsuro/b/) implements these interfaces.

A stationary host may opt into `world.staticSurface` when identical sites and path fractions always return the same pose. Replace a site object when a stroke moves its contact. `world.shutterIntervals` controls how many physical path segments supply the adaptive optical integration over the exposure. The plant uses eight. The stationary glass uses four, one per canonical 240 Hz step at full shutter.

### Sessile contact on a moving wet footprint

A host with a smooth wall can supply `joinSite(worldPoint, previousSite)` and set its surface material’s `contactLineSpeed` in metres per physical second. The callback projects the volume-weighted contact onto the wall and returns a site with a new downhill path. It must be deterministic and retain the site's mobility and wetting properties. The bridge occupies the two old footprints. Their merged cap relaxes at the material rate and as its perimeter advances over a donor radius of wall. A uniform contact-line speed is a fitted constitutive parameter. Leave this pair of options unset for the original contact model. The extra instanced attribute is allocated only by hosts using the new callback.

For unequal pickups, a glass host can also set the material's `pickupVolumeRatio` to a positive donor-to-runner volume ratio. A sliding receiver collecting a donor below that ratio develops a rounded shoulder toward the old donor foot. Its inertia delays the optical centre's shift to the new mass centre. The shoulder relaxes as the contact advances, with a damped capillary ripple. The same shape supplies the matte, optics and contact queries. Ketsuro uses 3.7/21, the pair tested by Ito, Hiramatsu and Tsuji on a vertical PMMA plate. It is a host calibration. [Experiment](https://www.conftool.net/icmf2025/index.php?page=downloadPaper&form_id=402&filename=Ito-On_the_Coalescence_of_Two_Droplets_Sliding_on_a_Vertical_Solid_Surface-402.pdf)
