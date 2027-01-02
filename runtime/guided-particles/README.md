# Guided move particles

Guided particles require US Black 2 or White 2 revision 0 and Pokeweb’s experimental features. Use `?okWithAI=true` on the hosted editor.

## Build a move

A layer is one editable effect produced by one SPA emitter. A single **Formation** layer can draw seven orbs. A **Linked beams** layer can fire from all seven. Each layer has a timeline row, and related layers share settings such as firing time and source positions.

1. Open an existing move in **Move Animations → More → New guided animation**. This stages a new SPA with twelve brushes, no emitters and a short native script. **Revert** discards the staged animation. **Apply** replaces the animation for the selected move and keeps its battle mechanics.
2. Choose the first behavior. Use **+ Layer** to add others, including multiple copies of a behavior. Select layers using the timeline or the emitter list. The timeline shows attacker layers in teal and defender layers in violet. Use **Start**, **Middle**, **Fire**, **Contact** or **End** to pause at a cue.
3. Use **On attacker** or **On defender** to switch a layer’s script target. One layer supplies the clock and destination for the whole SPA. Use **Set as destination** to change it. Add **Anchor** on the defender for an invisible destination. Without a separate destination, beams point back toward their own emitter.
4. Adjust **Sites**, layout, radius and phase to position the sources. A sweep of zero gives a full circle. Phase and sweep use 256 units per turn. **Segments** controls the number of pieces per beam. **Inner hit** and **Outer hit** alternate the endpoint radii. **Travel** is the time to reach the target. **Stagger** delays every other shot. **Filaments** and **Gather** can reuse their particles for trails or sparks on firing.
5. Set start, end, fades and the behavior’s two control points in display ticks (60 per second). Shared firing and travel edits retime linked particles. Edit camera moves, sound, shake, sprite tint, background and waits independently in **Script**. **Textures** supports image import and export.

For **Spinning disc**, choose **Foreground** to keep a screen-filling vortex clear of the battle floor during a camera tilt. This moves the disc closer to the camera while preserving its projected center and outer radius. The smaller inner swirl leaves more of the adjacent battlers visible. Use **Opacity** to control how much shows through. **Battlefield** keeps the disc at its normal depth.

The layer editor manages one group of consecutive, ordinary `Emit` commands per bank and puts its clock last. **Earlier** and **Later** change the command order. SPL draws that order in reverse. Custom Emit arguments, comments on Emit lines, interleaved waits and multiple loads require manual script editing. When editing existing banks, keep in mind that several moves can reference one SPA.

Use one active guided group at a time. The game uses a single clock and destination for all guided layers in the particle manager. Wait until the first group finishes before starting a second guided bank. Native emitters and Orbit can overlap a guided group within the shared particle budget.

## Origin Pulse

To build it from an empty emitter list, choose **Add Origin Pulse camera, sound & impact cues** before adding any layers. This copies only the native choreography. Add the following behaviors in order with their default settings.

| Phase | Layers |
| --- | --- |
| Charge | Spinning disc, Expanding ring, Twin flare, Formation |
| Streams | Filaments, Linked beams, Gather |
| Impact | Pulsing sphere, Sphere surface, Fountain, Ripples, Flash sequence, Contact rings |

The sphere supplies the destination. Seven stationary sources fire beams that reach their contact points in six ticks. The animation emits 183 particles, with up to 141 live. A spread move still uses one destination. The formation lasts about 6.1 seconds and the camera returns by about 6.7 seconds.

## Shell effects

**Mega Animation** opens the installed BW2 animation in **Particles** with **Pressure shell** selected when available. The editor recognizes the original five-bank layout and keeps the project's SPA numbers. Opening the tab makes no changes. **Apply** saves your edits.

In **Move Animations** or **Mega Animation**, choose **More → Preview Mega Evolution** to stage the complete example. Select an effect or a whole phase and use **+ Add** for further layers. Select any layer on the timeline, switch sides with **On attacker** or **On defender**, and use the buttons under the viewport to seek. Each timeline row shows its SPA delay and duration. **Textures** edits the indexed brushes. For sliced plates, surface paint and the pressure shell, use the four brush selectors to change the slice or stage textures.

To reconstruct Mega Evolution from an empty composition, choose **Add Mega cues** if needed, then add each phase once with its defaults.

| Phase | Effects |
| --- | --- |
| Charge | Rising and converging sparks, ignition, light pool, star, core and aura |
| Assembly | Six bands of projected plates and a partially occluded ground orbit |
| Seal | Closing and darkening shell, surface paint, rim, stars, open and closed strokes and two fine streaks |
| Fracture | Pressure shell and rim, lightning, reflections, sparks, splinters, fissures, light leaks, joint glow and hot core |
| Burst | Tumbling flakes, peeling ribbons, expanding flash, screen wash and floating glitter |
| Reveal | Afterglow, climbing trails, comet heads and the animated crest |

The 42 layers use five native managers. The editor allocates a bank only when a layer needs it. The budget shown for each bank counts its entire parent emission train. The shared controller drives 31 bursts. SPL handles the other eleven layers directly, including the emblem. Each layer uses its own emitter clock. These effects use the wide camera basis. Other camera angles can change their apparent shape.

**Linked pressure** sets two hit times, a smaller final push, the burst and the pulse period in particle ticks. Hit times are relative to the fracture emitters’ start. **Linked force** sets pulse amplitude, kick and the three growth multipliers. Moving the burst shifts the release layers across banks. The generated Mega cues follow it while their script is unchanged. Retiming a manually edited script remains the author's responsibility. Move camera, visibility, sound, cry, palette and wait commands are in **Script**. Only the actual Mega battle event changes the battler's form. An ordinary move keeps the same form throughout the effect.

**Apply** saves the five-bank reconstruction together and replaces the selected animation. Existing Mega installations retain their original wait hook for older banks. The first shell save installs the shell-capable Guided Particles DLL in the same project slot as the base controller. Subsequent Orbit and formation edits keep it. The base DLL remains sufficient for projects without shell layers.

### Shell format

A shell emitter stores `0x53480000 | defender << 15 | slot << 8 | kind` at header offset 0x54. The slot selects a brush in `SHELL_STYLES`. Kind 255 leaves motion to SPL and keeps all native fields. Other kinds are single point-billboard batches. The controller uses the following fields, leaving the particle structure unchanged.

| Header offset | Contents |
| --- | --- |
| 0x14–0x1F | Six little-endian halfwords for first hit, second hit, push, burst, ground lead and age offset |
| 0x20–0x21 | Pulse period and amplitude |
| 0x34–0x3B | Kick, spread, size, speed, opacity, phase, tilt and first growth |
| 0x49–0x4A | Second and final growth |

Multiplier bytes use 64 for unity. Opacity runs from 0 to 31, and phase and tilt use 256 units per turn. The controller samples the original texture animation table for four-part brushes. Fracture joints, brush profiles and trail trajectories are shared geometry in the controller. New motion algorithms require rebuilding the shared runtime.

## Installation and limits

**Apply** checks the ARM9 draw call and installs or upgrades the shared PMC loader and Guided Particles DLL as needed. The SPA holds the textures and layer settings. Its destination ROM also needs this runtime. The editor uses the WebAssembly build of the same fixed-point controller. Camera simulation and compositing remain separate. Original untagged SPA effects use native motion.

For an existing project, open **Particles → Upgrade guided particles**, then **Apply** and export. Updating the DLL also converts earlier formation tags in other move banks. Guided emitters set SPL’s `selfMaintaining` bit so they retire after the last particle. The original all-at-once preset receives staggered allocation. Already customized schedules retain their timing during upgrade.

Each layer is a point billboard burst of up to 48 particles. Beams use sites × segments. Filaments and trails use five particles per site. The editor estimates simultaneous guided particles and checks the 24-emitter, 200-particle and 0x4800-byte manager limits. The counter assumes consecutive dispatch and excludes other effects such as native or Orbit emitters. Check the full move in game when mixing effects. **Textures** can remove unused brushes.

## Layer format

A native 88-byte point emitter stores the following descriptor in its inactive shape, rotation and directional billboard fields. The format leaves the SPL particle structure unchanged. Numeric fields are little-endian. The tag mask is `0xfff00000` and the tag value is `0x4f600000`. The behavior IDs follow `LAYER_NAMES` in `src/pokeweb/particleLayers.ts`.

| Header offset | Contents |
| --- | --- |
| 0x14–0x1F | Six 16-bit values for start, end, fire, shutoff and two behavior parameters |
| 0x20–0x21 | Fade-in and fade-out durations |
| 0x34–0x3B | Sites, segments, travel, stagger, inner and outer hit radii, radius, brush scale (64 = 1×) |
| 0x49–0x4A | Sweep, then emission priority (bits 0–4), second behavior (bits 5–6) and foreground disc placement (bit 7) |
| 0x4D–0x4F | Signed beam bend in pixels, signed quarter turns per 180 ticks, phase |
| 0x54–0x57 | Behavior (bits 0–3), clock (4), layout (5–6), defender (7), polygon ID offset (8–13) and stride (14–19) |

## Orbit

Open a move with a referenced SPA in **Move Animations → Particles**. Select the archive, choose **+ Orbit**, then **On defender** or **On attacker**. The editor appends an emitter and reuses an identical brush when possible. It inserts an ordinary `Emit` after the selected file's `LoadSPA`. For multiple loads or custom timing, place the command in Script.

**Preview** switches between the selected emitter on either battler, Solo and the full move. Preview target changes leave the script untouched. **Edit path** pauses the effect. Drag Start or End to set its radius and the shared tilt. Arrow keys also adjust the handles. Negative turns reverse the rotation. Pixel values use 16 sprite pixels per world unit, so the camera changes the apparent size.

## Orbit format and limits

The preset emits one batch of 48 SPL billboards. The native script still schedules emission and chooses the target. SPL owns allocation, lifetime, texture, tint, and rendering. Before SPL draws, the shared C controller sets each tagged particle's emitter-relative position, angle, scale, stretch and opacity from its age and the current view rotation. Pokeweb uses the WebAssembly build of that controller. The preview simulates battle cameras, sprites and compositing separately.

| Resource header offset | Orbit v1 |
| --- | --- |
| 0x3A, 0x3B | Start and end radii, 1–96 |
| 0x4D | Signed tilt in degrees, −90 to 90 |
| 0x4E | Signed quarter turns, −32 to 32 |
| 0x4F | Width 1–24 in bits 0–4, linear, smooth or halfway step in bits 5–7 |
| 0x54 | Little-endian tag 0x4F475001 |

Use separate native emitters for gravity, random motion, magnet, spin, collision or convergence. The stock manager has 24 emitter slots and 200 particle slots. The editor checks the 0x4800-byte manager workspace. Overlapping bursts can still exhaust the particle pool. Check timing, occlusion and simultaneous effects in the target game.

## Rebuild

Use the configured BW2 inputs and ARM toolchain from the item expansion build, plus Clang with a wasm32 backend and wasm-ld. Run `python3 runtime/guided-particles/build.py` from the repository root. Set `WASM_CC` to select a different Clang executable. The script emits the base DLLs, the shell-capable variants under `shell/`, the verification manifest and the WebAssembly controller in `src/assets/codeinjection`. The shell library uses the packaged BW2 animation textures and native curves. Rebuild the guided runtime after changing shared geometry or lookup tables in `runtime/mega-evolution`. The brush preset is stored separately in `orbit.spa`.

Run `node_modules/.bin/vite-node runtime/guided-particles/build-origin-pulse.ts` to regenerate `guidedBrushes.spa` and compose `originPulse.spa` through the same layer builder as the editor.
