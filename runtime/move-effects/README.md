# Move effects

The Moves page has an **Effects** editor for recognized US revision-0 Black,
White, Black 2 and White 2 ROMs, including the reviewed Frost Black Fairy and
vw2qol layouts. The full upgrade battle engine is not supported. Unrecognized
native dispatcher code, services, installed move modules or overlapping hooks stop
installation before move data is changed.
Signature checks and a successful export do not establish gameplay behavior
for every template, combination or ROM modification.

Move Expansion's packaged animations fit the retail 18 KiB particle workspace.
Texture deduplication, timed reuse of emitter definitions and small reductions to
secondary glow/flash layers keep the native pools and workspace unchanged.
Terrain Pulse loads only the particle bank for its selected terrain variant;
its five variants never load together. Packaged sprite shakes finish before
another position task starts on the same Pokémon. Earlier shakes use fewer
cycles, or a conflicting secondary shake becomes a one-tick VM wait;
particle, sound, hit and camera commands retain their explicit timing.
Bundles that exceed the retail workspace
are rejected. Reinstall with bundled animations enabled to replace older assets;
this also rolls back the recognized earlier paired 24 KiB workspace edit.
Restart the emulator with the new ROM: a savestate retains old code and assets
and may already contain overwritten memory.

To audit every packaged animation's particle dependencies and native workspace
requirements without emulator execution, run `npx vite-node
scripts/audit-move-expansion-particles.ts --out
/path/outside/the/repository/animation-audit.json`. The report includes every
move and SPA, references from all script variants, retail overflow sizes and
remaining workspace. This checks allocation bounds; it does not verify visuals,
audio, timing or other engine limits.

To check every packaged script body for sprite-shake cancellation conflicts,
run `npx vite-node scripts/audit-move-expansion-shakes.ts --out
/path/outside/the/repository/shake-audit.json`. The static report includes
shake/shake and shake/circular-movement conflicts. It uses native position-step
durations and conservative command scheduling; a finding across another task's
completion wait needs native confirmation. Bundle generation applies reviewed
shake repairs and regression checks cover every packaged body.

For a native decomp checkout, `scripts/export-native-move-animation-fixes.ts` exports the bundled particle-budget
and shake repairs into its existing presentation-repair format. Run it with `--source`, `--catalog`,
`--prior-repairs` and a new external `--out` directory, then regenerate the native animation catalog with that
repair root. It remaps split Terrain Pulse banks around native-owned IDs and preserves prior repairs. Native
Pyro Ball retains its faster timing, two extra impact layers and existing 24 KiB allowance; ordinary Pokeweb
bundle generation still enforces 18 KiB. The exporter never modifies the source artwork or ROM.

The active native handler table is discovered from its checked dispatcher, including
relocated or expanded tables with up to 4,096 rows. Move IDs and handler addresses
may be reassigned, reordered, added to vacant slots or disabled. Both the address
editor and recipe installer use this table, including pending address edits.
Setting either the move ID or address to zero clears both fields, disabling the row safely.
Duplicate move IDs, invalid IDs, out-of-bounds tables and nonzero pointers outside
the loaded battle overlay or ARM9 code are rejected by recipe validation. Native
operations reused by a recipe are identified independently by their checked code
and event lists; moving their assignments does not change the operation imported
by a template. Unedited moves continue through the ROM's native dispatcher.

### Native durations

On the Moves page, open **Data → Secondary effect** for a supported native
effect. Enter the same minimum and maximum for a fixed duration. Different
values give an inclusive random range. The controls use the effect's native
unit, such as damage ticks for binding or move attempts for sleep and
confusion. Native cures, switching, and target-action timing still apply.

The four weather moves, Gravity and the three Rooms, Reflect, Light Screen,
Safeguard, Mist, Lucky Chant, Tailwind, the Pledge combos, Taunt, Encore,
Disable, Magnet Rise, Mind Reader and Lock-On use checked native setup
callbacks. Pledge moves share one combo duration and Mind Reader and Lock-On
share one accuracy window. These edits install one `MoveDurations.dll`.
Returning all of its durations to their stock values removes that module.
The patch adds no subscriptions or per-turn processing.

Binding, sleep, confusion, Embargo, Heal Block, Telekinesis, Yawn and Perish
Song use their existing move data. Light Clay, weather rocks, and Grip Claw
retain their native extension rules. Screen inputs go up to seven base turns
because the native Light Clay extension applies below eight. Binding inputs
go up to seven damage ticks, the native Grip Claw total.

Enable **Permanent** to skip the countdown for weather, Gravity, rooms,
screens, Mist, Safeguard, Tailwind, Lucky Chant, Pledge combos, Taunt, Encore,
Disable, Magnet Rise, Mind Reader, Lock-On, Embargo, Heal Block, or Telekinesis.
Another weather can replace permanent weather. Native removal still
applies, including room toggles, screen removal, Pokémon switching, and
other effect-specific cures. Held items extend finite durations as usual.

### Recipes

Import an effect template into the draft, adjust its cards and conditions, then
apply it. Importing does not immediately change the ROM. Effects retain their
list order within each native timing boundary; arrow buttons reorder cards.
Activation conditions control effects. Use prerequisites make the move fail.
Empty condition groups mean always active.

Applying a recipe replaces the move's original effect. To remove the original
effect with no replacement, leave the effects list empty, check **Remove
original effect**, and apply. **Restore native behavior** restores the original
effect and associated move data.

**Set a field condition** starts a built-in field (Trick Room, Gravity, Water
Sport, Mud Sport, Wonder Room, or Magic Room) or a custom field saved in this ROM.
The built-in choices use their native setup and duration rules. Setting an
already active field leaves it active with its current duration. A damaging move
sets the field after a successful hit, and a status move sets it during its
status effect. Weather and side conditions are separate from this picker.

**Update Move Runtime** in the Move Data sidebar rebuilds a recognized older
shared DLL with current code and packaging optimizations. It preserves all saved
recipes, original move snapshots and pending move-data edits. The button is
disabled when no move runtime is installed, the package is current, or its code
cannot be verified. Export the ROM after updating. The timestamp beneath the
button shows the latest committed move-runtime code change in your local time.
New custom drafts start empty. Imports append effect cards and combine activation
conditions and use prerequisites with AND, preserving nested OR groups and
existing edits. Imports that exceed editor bounds or require a different
existing native operation leave the draft unchanged.

**Field effect** checks whole-field effects such as Trick Room. **Side
condition** checks the move user’s side or the opposing side for Tailwind,
screens, hazards or Pledge effects, with layer thresholds for Spikes and Toxic
Spikes. Both can be used as activation conditions, effect conditions or use
prerequisites. They read live battle state, including opening conditions from
Trainer Field Conditions on BW2.

The move text panel's **In-game preview** loads the ROM's font and static Summary
panel on demand. It updates while typing, preserves explicit line breaks and
warns about text outside the three-line description box. Text is not automatically
wrapped. Preview resources are shared across descriptions in the same project.

Power, accuracy, PP, targeting, hit counts, flags, animation and AI behavior use
the existing move controls. Importing effects preserves these fields. For
example, Scale Shot's template supplies the stat changes after the sequence;
set its ordinary minimum/maximum hits to 2 and 5 separately. The AI behavior
selection remains a native AI profile; arbitrary recipes do not generate new
AI decision logic.

Expanded move data also has a separate **Expanded Flags** row for the supplemental
ability classifications. Changing these flags saves immediately and installs the
shared ability runtime and its code-injection dependency when needed. The Moves
sidebar's **Update Ability Runtime** button updates recognized older ability
runtimes while preserving their recipes. These controls are independent of the
move-effects DLL. Recipe power multipliers use the native base-power stage;
final damage multipliers use the separate native final-damage stage.

Applying a recipe saves and replaces the move's generic effect fields and
native handler assignment together. Those generic fields are edited through
the recipe while it is applied. **Restore native behavior** restores their
saved values and original dispatch, including after exporting and reopening
the ROM. Names and other ordinary data remain editable.

## Available effects and templates

Effects include conditional power and final damage multipliers, accuracy-roll
bypass, HP-based power, stat changes, stage inversion/reset, healing fractions,
condition infliction/cures, flinching, and native Reflect/Light Screen/Heal Bell
operations. Additional effects cover HP costs and recoil, damage drain, Berry
use, held-item checks and removal, PP reduction, hazards, trapping, type changes,
stat swapping and stealing, and ability suppression, copying or bypass. Psychic
Fangs and Hyperspace Hole include reviewed native effects for removing screens
and breaking protection. Other native aliases are not exposed until their generic
data and sequencing are supported together.

Other effects can heal allies instead of damaging them, override a matchup
against one defending type, use a different native weather damage modifier,
thaw hit targets without changing move type, ignore redirection, select an
attacking stat, resolve the user's type after type-changing effects, bypass
Substitute, or drain each recipient's damage.

Damage drain uses the game's native drain behavior and is always active when
the move deals damage. It does not accept activation or effect conditions;
use prerequisites can still make the move fail. Native drain interactions such
as Liquid Ooze and Big Root continue to apply.

Per-recipient damage drain can have conditions and uses native recovery
interactions, including Liquid Ooze and Big Root. It is limited to single-hit
moves and cannot be combined with effects that need the same sequence state;
the editor rejects incompatible combinations and hit counts.

The current template library contains Rototiller, Fell Stinger, Topsy-Turvy,
Flower Shield, Venom Drench, Magnetic Flux, Shore Up, First Impression, Darkest
Lariat, Sparkling Aria, Gear Up, Psychic Fangs, Glitzy Glow, Baddy Bad, Freezy
Frost, Sparkly Swirl, Bolt Beak, Fishious Rend, Decorate, Grav Apple, Scale Shot,
Coaching, Barb Barrage, Bleakwind Storm, Wildbolt Storm, Sandsear Storm, Take
Heart, Collision Course, Electro Drift, Hard Press, Upper Hand, Hyperspace Hole,
Thousand Waves, Spirit Shackle, Strength Sap, Anchor Shot, Burn Up, Speed Swap,
Purify, Core Enforcer, Spectral Thief, Sunsteel Strike, Moongeist Beam, Mind
Blown, Sappy Seed, Stuff Cheeks, Magic Powder, Teatime, Clangorous Soul, Life
Dew, Steel Beam, Poltergeist, Corrosive Gas, Jungle Healing, Eerie Spell, Dire
Claw, Stone Axe, Chloroblast, Ceaseless Edge, Lunar Blessing, Mortal Spin,
Doodle, Fillet Away, Tidy Up, Double Shock, Freeze-Dry, Pollen Puff, Revelation
Dance, Snipe Shot, Body Press, Overdrive, Torch Song, Scorching Sands, Matcha
Gotcha, Hydro Steam, Belch, Stomping Tantrum, Burning Jealousy, Lash Out, Last
Respects, Rage Fist, Gigaton Hammer, Blood Moon, Alluring Voice, Temper Flare,
Sticky Web, Ion Deluge, Electrify, Fairy Lock, Spotlight, Laser Focus, Throat
Chop, Plasma Fists, Jaw Lock, No Retreat, Octolock, Court Change, Glaive Rush,
Salt Cure, Syrup Bomb and Dragon Cheer.

Templates preserve their inspected numeric defaults without changing global
Generation 5 battle rules. Only implemented effects appear in the library.
The reference table lists primitives and the templates that use them.

History conditions can check Berry consumption, failed moves, hits received,
party faints, stat rises or falls this turn, and a move selected on the previous
turn. Event-count power adds an adjustable amount per hit or faint. Selection
restrictions can inspect only the user’s history; other conditions can be used
on the move’s remaining effects. Hit and Berry history belongs to the Pokémon
for the battle, including after switching; Transform copies the target’s hit
history. Per-turn flags and move selection reset at turn boundaries, and all
history resets at battle initialization.

Persistent effects can change incoming damage until the user next acts, apply
recurring HP damage or stat changes, redirect attacks, restrict moves or switching,
temporarily guarantee critical hits, raise critical-hit stages, and convert move types for the remainder
of a turn. Field-wide switch restrictions allow Ghost types and usable Shed Shells
to escape. Recurring effects have a shared limit of 48 active applications;
further applications do not take effect until space is available. A linked
stat effect ends when its source leaves; recurring effects end when their
recipient leaves. A duration of zero means until the effect is cleared by those
rules.

An entry stat hazard applies a configurable stat change when a grounded Pokémon
enters the chosen side. Rapid Spin clears it from the user's side, and native
Defog clears it from its target's side. Tidy Up can also clear it. Court Change
exchanges these hazards and the native screens, hazards, Tailwind, Lucky Chant,
Safeguard, Mist and Pledge side effects, preserving native layers and duration.
It does not exchange Wide Guard or Quick Guard and fails safely if unreviewed
custom side effects are present.

For a Sticky Web move, select the opposing side as its target in the ordinary
move controls. Enable “Reflected by Magic Coat” there if it should be reflected
by Magic Bounce. Only one entry stat hazard can be active on each side at a time.

Some operations need battle-message text. Applying a recipe reuses matching
entries or adds new entries without replacing existing text. Added entries are
retained if the recipe is removed.

## Dispatch and bounds

Recipes are keyed by actual ROM move IDs, not the source IDs used to label
import templates. Expanded moves can receive recipes at their actual IDs.
One `patches/MoveEffects.dll` stores all installed recipes. Its checked dispatch
delegates moves without recipes to native behavior. The module also supplies
narrow Sheer Force eligibility and flinch adapters; unrelated moves delegate to
their native implementations. It does not change loader limits, heap sizes,
Pokémon structures or the action scheduler.

Current packages share immutable recipe bodies and event tables, omit empty
always-active condition records, and generate callbacks only for events used by
installed recipes. Recurring effects retain each actual move's identity even
when their recipe bodies are shared.

Packaging version 3 resolves calls within the DLL during export and removes
unused private symbols. PMC still links addresses that depend on where the DLL
loads. Modern Knock Off keeps 96 bytes of per-user tracking. The editor includes
battle history or persistent effects only when a recipe needs them. It checks
conditions, prerequisites and individual effects across all moves. Adding or
removing a recipe automatically selects the appropriate build. An update stops
if another installed DLL imports a symbol the smaller build would remove.

Packaging versions 2 and 3 store the compressed editor recipe book and original move
fields in `pokeweb/move-recipes.dat`, outside PMC's loaded DLL. The DLL's
`MoveRecipeBookHash` binds that file to the installed package; a missing or
mismatched file prevents editing. Keep it when transferring files between ROMs.
This sidecar does not need a runtime file reader: battle execution uses the binary
configuration inside the DLL. Applying a recipe updates both files in one staged
transaction. Older packages keep their original verification layout and migrate
on the next edit or runtime update. Removing the final recipe retires the DLL and clears
the saved recipe book.

Each move subscribes only to its required native events. The runtime checks
the owning battler and checks the move ID wherever the native frame provides
it. Accuracy and defense-stage frames use the selected native move item for
move identity. Accuracy bypass conditions can inspect the user, weather or
field; that native frame has no recipient. A move recipe
never subscribes to the weather-query event. Weather is queried at most once
per recipe callback, and grounded state at most once per recipient in that
callback. Short-circuited branches perform no queries. These snapshots expire
when the callback returns, so a subsequent action sees new weather or state.
All-recipient effects share one active-battler scan. Stat changes batch their
eligible recipients into native work records. No installed-catalog scan runs
on a battle event: move lookup uses a sorted binary index.

Each recipe allows 16 effects. Each condition tree allows 32 nodes, eight
children per group and three nested levels. Configuration is bounded to
65,535 bytes; code plus state to 48 KiB; and expanded DLL allocation, including
allocator alignment and its block header, to 96 KiB. Code already present in
the serialized module is counted once. Installation rejects oversized configurations. The
history runtime allocates 228 bytes of private battle state. The persistent
runtime allocates 1,468 bytes in total, including history state and the bounded
recurring-effect slots. Both use a field observer for only the required events;
neither observes weather queries.

Applying move recipes migrates a recognized older shared ability DLL through
the ability editor's verified runtime update in the same transaction. Existing
ability recipes, names and assignments are preserved. This prevents new move
weather checks from re-entering the older ability runtime's broad subscriptions.
Unknown shared ability DLLs must pass their owner's verification first.
Low-level module builders require that update before generating a move module.
When shared ability and item recipes both need the native move-parameter
service, their verified DLLs use a shared call path. Removing either restores
the remaining editor's standalone path. Conflicting or unrecognized modules
are rejected before changes are applied.

Effect timings must match the move's ordinary category. Type effectiveness
conditions use the final damage stage; they do not issue an extra effectiveness
query during power calculation or prerequisites. Calculation effects are
deterministic and do not accept an effect-chance roll.

## Runtime artifact

`python3 runtime/move-effects/build.py` rebuilds the bundled relocatable runtime
using ARM GNU tools and RPMTool. Set `ARM_TOOLCHAIN_BIN` and `RPM_TOOL_JAR` when
they are not in the workspace's configured tool directories. No ROM is needed
for this build. The default builds six compact runtime artifacts. To build one
with side conditions, pass `--side-conditions` with `--base`, `--history`,
`--persistent` or `--modern-knock`. The smaller `--knock-only` and
`--knock-history` builds include side conditions and custom field setters.
Retained verification bundles are not overwritten. Add `--test-only` to compile
an object with all named event wrappers for the Thumb interpreter tests without
changing any bundled artifact.

`generate_bindings.ts CLEAN_WHITE2.nds SDK_IRDO.yml OUTPUT.json` generates the
BW2 native contracts from explicit local inputs. For BW1, generate the ability
bindings for the same clean game, then run `inspect_bw1_bindings.ts ROM.nds
REFERENCE_DIRECTORY INSPECTION.json ABILITY_BINDINGS.json` and
`generate_bw1_profile.ts INSPECTION.json ABILITY_BINDINGS.json OUTPUT.json`.
`verify_rom.ts ROM.nds
EXTERNAL_OUTPUT_DIRECTORY` exercises installation and export/reopen behavior
against an explicitly selected ROM. `test_runtime.py` executes the compiled
Thumb interpreter with counted native-service stubs; it does not substitute
for native gameplay testing.

For a disposable BW1 battle fixture, run `npx vite-node
runtime/move-effects/build_bw1_battle_cases.ts ROM.nds NEW_OUTPUT_DIRECTORY
TEMPLATE`, followed by `python3 runtime/move-effects/test_bw1_battle.py
NEW_OUTPUT_DIRECTORY` with the local melonDS bindings configured. The battle
oracle supports Freeze-Dry, Torch Song, Revelation Dance, Steel Beam, Eerie
Spell, Core Enforcer, Doodle and Speed Swap. Freeze-Dry also accepts `inactive`,
`neutral`, `capacity`, `weather` or `weather-baseline` as a fourth argument.
The `weather-doubles` and `weather-baseline-doubles` modes exercise the same
comparison with four active Pokémon. The weather, Core Enforcer and Doodle
fixtures use the Black ability editor.

Named custom tags can be created under **Expanded Flags → Manage flags** and assigned
to moves. Their filters are used by adjustable ability recipes; assigning a tag
alone does not change a move’s battle behavior. See the [ability runtime README](../ability-effects/README.md)
for storage, limits and runtime update behavior.

**Knock Off (modern)** imports the **Knock Off with power bonus** primitive.
Its multiplier defaults to 1.5× and can be adjusted from 1× to 8×. The native
item-removal eligibility check runs during base-power calculation; actual
removal uses native Knock Off after a successful hit. Empty or protected item
slots do not receive the bonus. The calculation checks the item before damage,
so an item consumed during that hit can still have qualified for the bonus.
Ordinary power, type, targeting and other move data remain separate controls.
Activation conditions are checked during power calculation and remembered
through that hit sequence, even if HP or weather changes during the hit. Bonus
eligibility is determined before damage, including attacks that cause a knockout;
native hit-completion and item-removal rules still apply.
This primary primitive cannot be combined with another item-removal card or a
native base behavior. Its per-move callbacks cover action boundaries, power and
hit completion, with no weather-query subscription or battle-history observer.
Its activation cache uses 96 bytes regardless of the number of installed moves.
Build its side-condition bundle with `python3 runtime/move-effects/build.py --modern-knock --side-conditions`;
retained bundles remain unchanged for verification of older ROM exports.
