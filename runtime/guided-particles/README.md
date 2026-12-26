# Guided move particles

Orbit works with US Black 2 and White 2 revision 0. Open a move with a referenced SPA in **Move Animations → Particles**. Select the archive, choose **+ Orbit**, then **On defender** or **On attacker**. The editor appends an emitter and reuses an identical brush when possible. It inserts an ordinary `Emit` after the selected file's `LoadSPA`. For multiple loads or custom timing, place the command in Script.

**Preview** switches between the selected emitter on either battler, Solo and the full move. Preview target changes leave the script untouched. **Edit path** pauses the effect. Drag Start or End to set its radius and the shared tilt. Arrow keys also adjust the handles. Negative turns reverse the rotation. Pixel values use 16 sprite pixels per world unit, so the camera changes the apparent size.

**Apply** installs the shared PMC loader when needed, checks the draw call and stages the version-specific Guided Particles DLL with the edited SPA. A standalone SPA carries the recipe and textures. Its destination game also needs the runtime. Untagged emitters use the existing engine without a guided install. A move may share its particle archive with other moves.

For an existing project, open each affected archive in **Particles**, choose **Upgrade guided particles**, then **Apply** and export the ROM. The button appears on older guided banks. Saving sets SPL's `selfMaintaining` flag on Orbit and Origin Pulse emitters so the turn can advance after the last particle expires. A complete legacy Origin Pulse preset with the original simultaneous start and 366-tick lifetime receives the staggered schedule. Custom schedules are retained.

## Origin Pulse

On US Black 2 or White 2 revision 0, select an existing move and choose **More → Preview Origin Pulse**. Use **Particles** to adjust the launch radius, beam width and arc, rotation and impact radius in the full move. Each layer has its own brush, tint and opacity. **Revert** discards the staged bank and script. **Apply** appends a new SPA, installs or upgrades Guided Particles and replaces the selected animation. The move's name, targeting and battle mechanics stay unchanged.

The preset targets one defender. Its script controls camera moves, sprite tint and shake, sound cues and background fades. Keep the thirteen emitters in one bank and emit the dome last. Its first particle supplies the shared clock and its emitter supplies the live destination. Seven orbs form at fixed points around the attacker. Water spins inside them while the jets extend to separate contact points on the defender. Each beam reaches the defender in six ticks. Under **Jets**, set **Beam arc** to zero for a straight shot. **Beam width** changes the thickness while the endpoints stay fixed. The charge filaments become spray along the edges of the jets. **Impact bubbles** controls the bursts at those points independently of **Orbs**. Rotating foam, spray, ripples and a dispersing water shell follow.

The default formation emits 183 particles over its lifetime, with up to 141 live at once, and uses twelve indexed A5I3 textures. Native start delays and lifetimes free the beam slots before the foam appears. Keep the preset's emission order and timing to preserve the overlaps. A spread move still draws one formation with one impact point.

The header tag at 0x54 is `0x4F475100 + layer`, with layers 0 through 12 in preset order. Offsets 0x3A and 0x3B hold radius in sprite pixels and brush size in units of 1/64. Offsets 0x4D through 0x4F hold signed arc in pixels, signed quarter turns per 180 ticks, and initial phase in units of 1/256 turn. The formation lasts about 6.1 seconds at 60 ticks per second. The camera finishes returning at about 6.7 seconds.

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

Use the configured BW2 inputs and ARM toolchain from the item expansion build, plus Clang with a wasm32 backend and wasm-ld. Run `python3 runtime/guided-particles/build.py` from the repository root. Set `WASM_CC` to select a different Clang executable. The script emits both DLLs, the verification manifest and the WebAssembly controller in `src/assets/codeinjection`. The brush preset is stored separately in `orbit.spa`.

Run `node_modules/.bin/vite-node runtime/guided-particles/build-origin-pulse.ts` to regenerate `originPulse.spa` from the indexed brush definitions.
