# Chrysalis Vault 0.3d — Lab Performance

An experimental wide-cavity / reference-rupture build over the genuine-emergence **0.2 Bare Projective Float** core, now with a lab-performance viewer path for high-resolution aperture/rim inspection.

By default the core starts from the same 0.2/0.2a projective-float dynamics. The new 0.3a rupture key is intentionally invasive and should be treated as an experiment, not a passive viewer mode:

- no FAC
- no Living Word alphabet or symbols
- no particles
- no exposed physics sliders
- no zero / nothing semantics
- no macro-action verbs
- no threefold spatial seed
- no radial ring seed
- no fixed square-grid neighbor update
- no active graph-vault re-entry
- no passive cavity physics; `Y` inside the well deliberately applies a local rupture event

## What 0.2b adds

0.2b fixes the 0.2a problem where the cavity probe looked too much like a source overlay. The probe now opens as an **isolated cavity chart** that covers the field view with a separate read-only diagnostic projection.

This lets you inspect the source candidate as a relation-depth chart instead of staring at the same top-down source glow.

The probe remains a microscope, not a force. It does not modify the field, edges, memory, crystal, vault, or update rules.

## Controls

Visible controls:

- **Pause / Resume** — freezes updates, render stays alive
- **Ref / Res Quality** — changes the committable substrate/raster ceiling; press **Apply Hi-Res** to rebuild at the new ceiling
- **Time** — controls update speed, including 0 for frozen time
- **GPU Render** — moves top-down bead/rim rasterization onto WebGL where available
- **Perf** — switches between Balanced, Lab CPU, and Max Train scheduling
- **Save / Load** — carry field state and passive vault memory between runs

Cinematic controls:

- drag pan
- wheel zoom
- `O/P` zoom
- `H` hide UI
- `F` fullscreen
- `C` cinematic pan

Diagnostic/probe controls:

- `T` topography overlay
- `G` passive graph overlay
- `V` isolated source cavity probe on/off
- `L` lock current source candidate
- `[` decreases cavity depth; `I` increases cavity depth
- `R` raw ridge mode when cavity is on; reset camera when cavity is off
- `X` cycle cavity mode: raw ridge / polar / memory
- `M` memory cavity mode when cavity is on

## Cavity chart modes

- **raw ridge**: isolated chart. x = inward relation-depth toward the source limit; y = phase offset from source. A faint envelope shows the phase spread at each depth so cone/plume shapes can be checked without polar distortion.
- **polar**: relation-depth folded around the source candidate; useful for swirl inspection, but more likely to produce cone-like projection artifacts.
- **memory**: isolated chart. x = inward relation-depth; y = memory offset from source.

## Recommended source-cavity test

1. Run field-only until coherence is at or above about `0.99`.
2. Press `L` to lock the source candidate.
3. Press `V` to enter the isolated cavity probe.
4. Press `R` to force raw ridge mode.
5. Use `[` and `I` to move depth.
6. Only after checking raw ridge, use `X` to compare polar and memory views.

If a cone appears in **raw ridge**, it is more interesting. If it appears only in **polar**, treat it as a projection artifact until proven otherwise.

## Local run

```bash
./run-viewer.sh
```

## Test

```bash
npm test
```


## 0.2f — Void Camera / Render-Only Quality

This is still an instrumentation/viewer update. The projective-float update loop, passive vault rules, and graph re-entry policy remain unchanged.

Main changes:

- **Quality is render-only after boot/load.** Moving the Quality control no longer reallocates samples or edges mid-run. This prevents observation from changing the substrate.
- **Direct RAM-backed viewport.** Press `D` after a void packet to center the camera on the last captured void. Press `B` to toggle the direct viewport manually. This draws samples straight from the RAM-backed field to the screen instead of scaling the low-res raster.
- **Deep zoom.** Wheel / `O` can zoom far past the old limit. The rendered pixel count stays roughly screen-sized; the camera aperture changes instead of requiring a huge framebuffer.
- **Culling by view.** Direct viewport only draws samples that project into the current screen region, with toroidal wrapping preserved.

Recommended void-dive workflow:

1. Run at Quality 100% or higher.
2. Press `W` to arm void verification.
3. When a void packet freezes, press `E` and `K` if desired.
4. Press `D` to dive the camera directly into the last captured void coordinate.
5. Use wheel / `O` / `P` to inspect. Drag to pan locally.
6. Press `R` to exit the void camera back to normal top-down view.

Caution: the direct viewport gives better inspection of the field chart, but it does not invent new information between samples. If a void is a true local support gap, zooming in should reveal absence/edge structure; if it is an interpolation artifact, alternate render settings will change it.

## 0.2c — Void Event Capture

This is an instrumentation-only update. The projective float dynamics, passive vault, source-cavity probe, and graph re-entry rules are unchanged.

New controls:

- `W` or **Void Watch**: arm/disarm dark-splotch detection.
- `Y`: toggle freeze-on-void. Enabled by default when Void Watch is armed.
- `E` or **Export Events**: download a JSON log of detected void/splotch events.
- `K` or **Frame PNG**: download the current rendered frame.

Void events are classified as:

- `paint-void`: screen is dark but nearby field samples still have support; likely a raster/projection underpaint event.
- `possible-field-void`: screen is dark and nearby field support is weak; this is the class worth investigating.

The detector never modifies field state, edges, memory, crystal, vault graphs, source lock, or simulation dynamics. It only watches rendered pixels and estimates local field support.


## 0.2e — Void Verification Packet

This is an instrumentation-only update over 0.2c. The simulation dynamics are unchanged.

Why this patch exists: 0.2c scanned the low-resolution internal raster and ignored tiny components. The visible black splotches you saw are often only 1–3 internal pixels but become clearly visible after canvas scaling. 0.2d scans the final visible field rectangle instead.

New behavior:

- Detects visible black microvoids on the final canvas.
- Keeps 1–3 pixel bodies instead of filtering them out.
- Tracks persistence, drift, split/merge-like movement, and active trails.
- Exports microvoid events plus track summaries.
- Adds `U` / **Void Trail** to show or hide microvoid trails.

Controls added/updated:

- `W`: arm/disarm microvoid watch.
- `Y`: freeze-on-microvoid toggle.
- `U`: microvoid trail overlay.
- `E`: export event JSON.
- `K`: export current frame PNG.

Classifications:

- `paint-microvoid`: visible black body with nearby field support. This is likely projection/underpaint unless it persists.
- `possible-field-microvoid`: visible black body with weak nearby field support. This is the higher-value class.

Recommended test: quality 100%, cavity off, press `W`, leave freeze-on enabled, and export events/frames whenever it catches the recurring black body.

## 0.2e — Void Verification Packet

This is an instrumentation-only update over 0.2d. The simulation dynamics are unchanged.

Purpose: verify whether a black microvoid is a display artifact, a raster/projection underfill, or a stronger field-support microvoid candidate.

Fixes over 0.2d:

- **Overlay isolation while armed**: pressing `W` now forces off cavity view, graph overlay, topography, and microvoid trails. While armed, those overlays are blocked so they cannot contaminate a void capture.
- **Freeze-safe tracking**: the detector now scans only while the sim is actively running. Once freeze-on-void pauses the sim, persistence is no longer inflated by repeatedly scanning the same frozen frame.
- **Verification packets**: each event exports three evidence layers:
  1. final visible canvas patch,
  2. raw internal simulation raster patch before scaling,
  3. nearby sample/edge field-support packet.

Packet conclusions:

- `field-support-microvoid-candidate`: visible dark patch, raw raster dark patch, and weak local field support.
- `raster-projection-microvoid-candidate`: visible and raw raster dark, but field support is not weak.
- `visible-overlay-or-scaling-artifact-candidate`: visible dark patch, but raw raster does not support it.

Recommended verification test:

1. Set **Quality** to 100%.
2. Keep cavity/topography/graph overlays off.
3. Press `W` to arm void verification. This will also force overlay isolation.
4. Leave freeze-on enabled with `Y`.
5. When a void freezes the sim, press `E` to export the packet log and `K` to export the current frame.
6. Press Space to continue.



## 0.3 — Ontological Focus Punch

This patch keeps the bare projective-float dynamics untouched, but changes the observer/camera protocol. The goal is to use the discovered behavior that **reference quality / aperture changes affect apparent stability** without adding new physics or cavity forces.

Main additions:

- **Local reference focus.** When the camera dives or punches into a point, local render/support quality automatically rises with zoom depth. This is not a global sample/edge reallocation; it is an aperture-local support request.
- **Hard reference punch.** Press `J` to punch hard into the last void, or into the current emergent source candidate if no void is selected. The camera jumps to a deep aperture and increases local focus so the field has to be inspected from a high-resolution reference frame.
- **Turnaround view.** Press `Q` to flip between looking into the aperture and looking outward from the punched reference point. This is still a projective 2.5D view, not a new 3D simulation.
- **Support-deficit / fill-rate HUD.** The HUD now reports local focus quality, support deficit, and fill rate. If the aperture is under-supported, deficit rises; if the field/view fills the demand, deficit falls and fill rate goes positive.
- **High base quality.** The public Quality slider now reaches 800%. Base quality affects rendering/support density. Global samples/edges remain preserved during a live run.

New controls:

- `J` — hard reference punch into last void or current source candidate.
- `Q` — toggle turnaround view; if not already in the aperture camera, it first punches in.
- `D` — dive into the last captured void coordinate.
- `B` — toggle RAM-backed aperture camera.
- `R` — return to normal top-down view.

Recommended test:

1. Run normally until the source-body stabilizes.
2. Set Quality high enough to suppress ordinary microvoid noise, e.g. 300% or higher.
3. Press `J` to punch into the current source/reference point, or capture a void with `W` and press `D`.
4. Press `Q` to turn around and watch outward from inside the aperture.
5. Watch local support deficit and fill rate. The target behavior is not a forced cavity; it is a reference gap being resolved by the existing field.


## 0.3 — Cavity Well 3D / Bigger-On-The-Inside Viewer

0.3 keeps the 2D Bare Projective Float as the source of truth and adds a derived 3D interior chart. This is not a native 3D simulation and it does not add particles, forces, graph re-entry, or cavity physics. It treats a void/source/reference point as a small mouth into a larger relation-space and renders that relation-space with a perspective camera.

Core rules preserved:

```text
- no new field dynamics
- no graph-vault re-entry
- no particle system
- no seeded cavity structure
- global samples/edges remain fixed after boot/load
```

New controls:

```text
Z or 3  enter Cavity Well 3D at last void, or source candidate if no void exists
J       punch deeper when inside the well; hard reference punch outside it
Q       flip turnaround inside the well; turnaround punch outside it
O/P     increase/decrease well depth when inside; zoom outside
Drag    rotate the well view when inside; pan outside
R/Esc   guaranteed exit from well/deep camera/cavity overlays
```

New 0.3 HUD terms:

```text
depth       how far the derived reference chart has folded inward
aperture    the small surface mouth used as the entry chart
localQ      derived local reference/render focus; does not reallocate global samples
deficit     how unsupported the current aperture is
fill         change in support deficit; positive means the well is filling
RESOLVED / FILLING / UNSUPPORTED
```

Recommended test:

```text
1. Run low quality to expose voids, or high quality to stabilize the source-body.
2. If a void is captured, press Z. If not, press Z to enter the current source candidate.
3. Use J to punch deeper in stages.
4. Use Q to turn around inside the well.
5. Watch deficit/fill before going deeper again.
6. Press R or Esc to return cleanly.
```

The goal is to test the “bigger on the inside” hypothesis without corrupting the emergent field.


## 0.3a — Wide Rupture Well

0.3a changes the 0.3 cavity experiment from a narrow, mostly passive derived well into a deliberately widened **reference rupture** test.

Important distinction:

```text
0.3  = derived cavity viewer, no field surgery
0.3a = optional experimental rupture operator, intentionally opens a large local support gap
```

This is the first intentionally invasive build in the Chrysalis Vault line. The normal projective-float rules still run the field after the rupture, but pressing `Y` inside the well performs a controlled local reference-surgery event: samples near the target are pushed away from the mouth, rim pressure is raised, crystal is softened in the core, and phase/relation are sheared around the rim. The goal is to create a much wider cavity mouth and then watch whether the existing float fuses, fills, migrates, or stabilizes around it.

New controls:

```text
Z or 3  enter Cavity Well
Y       wide rupture / widen and tear the well
Shift+Y stronger rupture pulse
[       narrow mouth width while inside the well
I       widen mouth width while inside the well
J       punch deeper; if rupture is active, also applies a smaller rupture pulse
Q       flip/turn around inside the well
R/Esc   guaranteed exit
```

New HUD terms:

```text
mouth       visual/operational opening width of the cavity
WIDE RUPTURE invasive rupture mode is active
RUPTURED    support deficit remains very high after rupture
FUSING      support deficit is falling but not sealed
SEALED      rupture has locally re-supported
```

Recommended rupture test:

```text
1. Load or run into a mature source-body state.
2. Press Z / 3 to enter the Cavity Well.
3. Press Y once to open a wide rupture.
4. Wait 5–15 seconds before touching anything else.
5. Watch deficit/fill. If fill stays ~0 and deficit stays ~1, the rupture is unresolved.
6. Press J only after watching the first response.
7. Use [ / I to tune mouth width, not the global Quality slider.
8. Export a save and frame after any interesting fusion/turnover.
```

This build is intentionally more aggressive. Treat any result after pressing `Y` as a **rupture experiment**, not pure spontaneous emergence.

## 0.3b Render-Truth Quality Patch

The Ref Quality slider no longer expands the top-down paint kernel into a giant blur brush. High Ref Quality remains a support/detail intent, but visual softness is capped so rupture mouths and support deficits stay visible. Top-down rendering now defaults to **Smooth Field: Off**; use the new Smooth Field button only for aesthetic captures, not diagnostics.

---

## 0.3c — Hi-Res Rim Detail

0.3b proved that many black mouths persist after the blur/splotch bug was removed. 0.3c raises the actual inspection ceiling so those mouths can be examined as rim structures instead of low-resolution blocks.

- Quality slider max increased from 800% to 1600%.
- Live slider movement remains render-only so observation does not silently mutate the substrate.
- New **Apply Hi-Res** button commits the selected quality into real raster/sample/edge resolution.
- High-res commit preserves the current field by inheriting old samples with tiny toroidal jitter; this reveals rim texture without intentionally filling aperture cores.
- HUD now shows the actual raster dimensions beside sample/edge counts.

Suggested diagnostic path: load the epoch save, set Ref / Res Quality to 800%, press **Apply Hi-Res**, keep **Smooth Field: Off**, then compare whether the same mouths persist and whether neighboring rims link or fuse.
