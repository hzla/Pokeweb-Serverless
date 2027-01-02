# BW / BW2 ability effects

Use **Pokemon → Abilities** to edit existing abilities or create abilities through
ID 255. ID 0 is reserved; names are limited to 15 UTF-16 code units. Import a
template, edit its effects and AND/OR conditions, then apply it. Importing a draft
does not change the ROM. Removing custom effects preserves the name and ID.
Imports append effect cards and combine activation conditions with AND while
preserving nested OR groups and existing edits. An import that exceeds editor
bounds leaves the draft unchanged.

The Description field edits the ability's Summary text independently of its
battle effects. New ability descriptions are saved with Apply ability. Open
**In-game preview** to load the ROM's font and static Summary panel; the preview
updates while typing and warns about clipped text. It preserves explicit line
breaks (`\n` or entered newlines) and does not automatically wrap text. Preview
code and resources load on demand and parsed resources are shared per project.
Applying only name or description changes preserves the installed effects DLL
and native assignment without installing or updating the runtime.

Rules support up to 16 effects and bounded conditions for HP, type, weather,
species, status and moves. Templates and their editable controls are defined in
`src/pokeweb/abilityLibrary.ts`, `abilityNativeRuntime.ts` and `abilityRules.ts`.
**Activation conditions** apply to every effect. Each card’s **Effect
conditions** adds a separate AND/OR group evaluated when that effect can run.
**Holder stat stage** compares one of the holder’s seven current battle stages
against a signed threshold from −6 to +6. For example, choose Speed, At least,
and +2. Use it in either condition group and combine it with other predicates
using AND/OR. The check runs when the effect would activate and reads the
engine’s existing stage value.
**Pokémon type** and **Knows move** can check the holder, the opponent involved
in the event, or any active opponent. An event without an identified opponent
cannot satisfy an **Opponent involved** check. A **Same active opponent** group
tests its opponent-scoped conditions against one foe at a time. **Knows move**
reads the current battle moveset, including moves with no PP, by this ROM’s move ID.
Protection bypass accepts holder and active-opponent checks because the native
Protect/Detect bypass event supplies only the attacker.
For **Shadow Tag**, **Opponent involved** checks the Pokémon trying to switch
in both the party menu and the battle engine. To exempt Normal and Ghost types,
use an AND group with **Is not Normal** and **Is not Ghost**. Use **Update Ability
Runtime** on a ROM exported with an older runtime to apply this behavior to its
saved recipes.
Recipes with these conditions use a newer version of the same shared DLL.
Passive multipliers use the engine's fixed-point scale. Native effects preserve
their original triggers and intrinsic restrictions. Ability-ID checks elsewhere
in the game can still limit an imported effect. Imported recipes may implement
only the scope named in the picker. Fairy selectors require a Fairy-enabled ROM.

**Protect against conditions** uses checkboxes for a set of conditions with shared
scope, curing and bypass settings. **Grouped stat changes** exposes a separate
amount for each stat at one trigger; chance rolls and native stat prevention still
apply independently. Move-type filters on power, damage, immunity, priority and hit
reactions accept several checked types. These imports use the same primitives as
manually created effects.

**Convert move type and power** defaults to **Holder**. Select **Everyone on the
field** to apply it to eligible moves used by either side. Only the effect that
changed the move’s type supplies its power multiplier.

The **Zen Mode** template changes the holder between two existing forms of the
same species using the native battle form-change action. Set the species ID,
starting form, target form and HP threshold. At or below the threshold, the
holder changes form at the end of the turn if its activation conditions pass.
It reverts above the threshold, when the conditions stop matching, or when
the ability is suppressed or lost. Both form-change messages use the ability’s
current name.

Import **Field Form** or add **Change form in a field condition** to change
between existing forms of a species. Choose the species ID, starting form,
target form, and a global condition. The list includes weather, native fields
such as Gravity and Trick Room, and fields saved in the Field conditions editor.
Add another card for each mapping. If several cards match, the first takes
priority. The holder returns to its starting form when none match or it loses
the ability. The transition uses the native form change and ability popup.
Build the runtime pack with `python3 runtime/ability-effects/build.py --field-forms`.

**Set a field condition on entry** starts Trick Room, Gravity, Water Sport,
Mud Sport, Wonder Room or Magic Room on entry/ability gain. Choose 1–63 turns
or 0 for permanent; an active condition can be left unchanged or toggled off.
**Set a side condition on entry** places screens, Tailwind, Lucky Chant, hazards
or Pledge effects on the chosen side(s). Hazards are permanent and obey native
layer limits. Native expiration and removal continue to apply; losing or
suppressing the ability does not remove an already created condition.

Under **Activation conditions**, **Field effect** checks whether a whole-field
effect such as Trick Room is active. **Side condition** checks the holder’s side
or the opposing side for Tailwind, screens, hazards or Pledge effects. Spikes
and Toxic Spikes can require a minimum number of layers. The checks use current
battle state, including opening conditions set by the Trainer Field Conditions
patch on BW2 and later changes made during battle.

The **Magic Guard** import uses **Prevent selected indirect damage**, with
checkboxes for burn, poison/bad poison, Curse, binding, Nightmare, hail,
sandstorm, move recoil/crash, Leech Seed, hazards, contact retaliation, other
item damage, other ability damage and other indirect damage. The manual primitive
defaults to burn and poison; the import selects all sources. Statuses and their
stat penalties remain intact. Selected status-damage immunity also takes precedence
over minimum-one modifiers such as an imported Heatproof effect. Confusion damage, direct attacks, forced Struggle
recoil and explicit HP costs that bypass native Magic Guard are unchanged.
Queued native damage is classified by its native message ID, independently of
message text. Unclassified custom queued damage uses Other indirect damage.
Native Solar Power/Dry Skin damage without a message uses its existing sunny
weather event context. These controls do not classify arbitrary rewritten engines.

Entry effects subscribe only to entry/ability gain; damage guards subscribe only
to selected damage boundaries. Burn/poison-only protection adds no native hook.
Queued-damage selections share one checked call-site adapter in the ability DLL;
its source context is restored on return. The primitives add no weather queries,
extra global recipe scans, Pokémon fields or persistent per-recipe allocations.

The additional field/history templates use native operations and private tracking;
they do not replace the scheduler or global ability-eligibility rules. Protean and
Libero expose their activation limit, and Mega Launcher covers pulse damage only.
Heal Pulse healing is unchanged.

**Additional strike** makes eligible single-hit damaging moves strike twice,
with an adjustable multiplier for the second strike's ordinary damage. Fixed
damage uses the native fixed-damage path on each strike. Existing multi-hit,
charging, OHKO, self-destructing, delayed and certain other special moves are
excluded. The effect uses the native target count, so multi-target moves do
not become two-hit moves when multiple targets are selected. Suppression and
ability changes are checked when each move starts. A scoped native adapter
shares the ability DLL and does not change the move's stored hit count.
The special-move exclusions use vanilla move IDs, including when those IDs are
repurposed. Custom handlers and expanded move IDs are not automatically
classified for move-specific sequencing; check their interactions separately.
For damage sequences nested more than eight levels, deeper sequences retain
their native hit counts.

**Hit through protection** lets the holder's matching moves (default: contact
moves) hit targets protected by Protect, Detect, Wide Guard or Quick Guard. The
value is the damage multiplier against a target that is still protected: the
**Unseen Fist** import (Gen 8–9 behavior) uses 1×, and the **Piercing Drill**
import (Legends Z-A group) uses 0.25×. Champions' own Unseen Fist also uses
0.25×; edit the value for that version. The move filter accepts the
same contact, expanded, vanilla-flag and custom choices as other primitives, and
AND/OR activation conditions apply. Unprotected targets take normal damage, and the move's other effects
(secondary effects, drain, recoil, contact reactions) are processed normally.
The protection itself stays in place for other attackers. Protect and Detect use
the native protect-break query, answered after its handlers like Feint's.
Wide Guard and Quick Guard are side-condition items that block in the shared no-effect check; only
while that check runs for an eligible holder are the defender side's two guard
items paused, so move-specific failure checks and other immunities still apply.
The reduction is applied per target and per hit at the final damage stage, after
the native modifiers, using the native fixed-point multiplier. Fixed-damage moves
(Seismic Toss, Night Shade, Super Fang …) skip that stage and deal their normal
amount through protection. Gastro Acid suppresses the effect; Skill Swap and other
ability changes take effect for the next move. Protection moves added by a ROM
hack need their own review; only the four vanilla BW/BW2 protections are handled.
The primitive adds no native hooks: it uses the recipe dispatcher wrapper that
recipe runtimes already install, plus two read-only services (`GetTurnFlag`,
`BattleEvent_SeekItem`) resolved by checked signatures on each game.

**Moves act as if the weather is…** (sun, rain, hail or sandstorm) makes every
weather check made while the holder's own move resolves read as the chosen weather,
like Mega Sol (Legends Z-A). The **Mega Sol** import uses sun; **Mega Rain**,
**Mega Hail** and **Mega Sand** are the same primitive with the other Gen 5
weathers. Weather Ball's type and power, Solar Beam's charge turn and power,
Thunder/Blizzard accuracy, Growth, the weather recovery moves, the damage weather
modifier and weather abilities all follow it during that move, as do the target's
weather checks during that move (for example, sun's freeze immunity or sandstorm's
Rock-type Sp. Def boost), matching Showdown's Mega Sol. Real weather is replaced
for that move, not combined. Cloud Nine and Air Lock do not cancel it. The field
weather, other Pokémon's moves and end-of-turn effects are unchanged.
Eligibility (suppression, AND/OR conditions) is decided when the move starts; called
moves run inside the same move. It adds one checked adapter on the native weather
query: outside the holder's move a relocated copy of the original query runs. The
move and item runtimes accept that verified adapter, so Mega Sol coexists with the
move editor's **Change damage weather** effect and item recipes in either install order.
The simulated weather is silent (no ability popup).

**Triggered stat stages** can select the holder's or each target's highest raw
stat (excluding HP and ignoring stages; ties use Attack, Defense, Sp. Atk, Sp. Def,
then Speed). **After using a move** fires once after an executed move resolves,
including status moves and blocked or ineffective moves, but not a flinched turn.
**Knockout splash damage** targets the defeated opponent's surviving active allies;
its percentage can use the defeated opponent's or each recipient's maximum HP.
Only knockouts caused by the holder's move damage count; bench Pokémon are excluded.

All edited abilities share `patches/AbilityEffects.dll`; the browser does not
compile native code. Applying an edit verifies native signatures, dependencies,
relocations and hook conflicts before committing the change. Recognized BW2 battle
counter and trainer-nature adapters are handled by the installer. Unknown patches
and rewritten native dispatchers are rejected.

The editor compresses recipe metadata and omits private symbol names.
Version 22 reduces PMC heap use by calling verified native handlers in the battle
overlay directly when an effect uses the original code. Effects with explicit
parameter edits use private copies. The linker stores fixed native pointers in
the DLL and shares symbols for repeated calls to the same game function.
Each effect retains its own conditions.
Current execution records deduplicate identical recipes and compatible native event
tables. The compiler consolidates compatible adjacent guards, stat actions and
disjoint type filters while preserving the saved editor recipe, stat order and
independent rolls. Working memory uses an automatically selected 4-, 8- or 16-slot
variant; changing effect requirements rebuilds it. Mutable work remains separate
for each owner and resets through the native ability lifecycle.
Effect changes allow up to 64 KiB of code plus working memory and a
160 KiB expanded DLL allocation including alignment and its allocator header.
Executable code already present in the file is counted once. This editor budget does not
measure the actual free PMC heap or guarantee that all installed modules fit.

Supported profiles are US revision-0 Black, White, Black 2 and White 2 with
compatible native interfaces. BW uses overlay 93 and message banks 182/183/285; BW2 uses
overlay 167 and banks 374/375/487. Black also accepts the reviewed native code
variants in Frost’s bundled `Black1Fairy.Vpatch` (SHA-256
`9fd6d01269bada1d8f2195ca26cc33f347de623e18d15d0b90c3033842507f14`),
including imported Color Change and adjustable Magnet Pull. Fairy is detected from
the native type chart when loading Pokémon without Moves. White uses its own
checked native bindings; the reviewed Frost Fairy variants apply to Black only.
Other regions/revisions are not supported. Compatible moved layouts are resolved
by checked signatures and calls; unrecognized handler bodies or dependencies are
rejected. Hardware and DSi behavior require independent testing; catalog availability is not complete
gameplay coverage of every recipe or combination.

Definitions are indexed by ability ID. Edited abilities subscribe only to the
events needed by their effects and state observers, including AI simulations.
AND/OR conditions short-circuit in their displayed order. Effective weather still
uses the native query, preserving Cloud Nine and other ordinary weather guards.
Rule complexity and the active battlers matter more than stored ability count.

The Moves page has a separate **Expanded Flags** row for biting, pulse, ball/bomb,
slicing, powder, wind and healing classifications. These are separate from native
move flags such as contact and sound. Changes save immediately and install the
shared ability DLL and code-injection dependency when needed. Overrides are keyed
by actual ROM move ID, including expanded IDs; unchecked stock classifications
stay cleared after export/reload. Supported Frost expansion signatures and Pokeweb's
expansion routing are detected automatically. Named Gen 6–9 moves receive their
classification at the actual ROM ID, including Frost projects that leave BW's
uppercase name bank unexpanded. Empty expansion slots receive no flags. Automatic
defaults are saved separately from manual overrides, so renaming an installed move
does not discard its flags. Unknown layouts and unrecognized names need manual
classification. Installing Pokeweb's expansion after ability recipes refreshes the
same DLL. Export also refreshes newly detected classifications in a current runtime,
including after an external expansion or newly named moves. Unedited native moves
retain the shipped defaults.
The lookup reads sorted classification data without dispatching battle events.

Adjustable primitives with a **Move filter** also offer **Vanilla: …** choices
for all 14 native move flags, including **Vanilla: Healing move**. These read the
flags edited under **Moves → Vanilla Flags** directly, independently of Expanded
Flags or custom tags. They work with filtered power/damage, priority, blocking,
hit reactions, ally power, type conversion and triggered stat changes. Existing
activation conditions still apply. The imported Triage template keeps its
**Healing (expanded)** filter; select **Vanilla: Healing move** to change it.
Native handlers retain their original flag checks.

Native flag filters use editor values 256–269; custom filter values 14–255 retain
their existing meaning. Runtime records stay 16 bytes: flag byte bit 0 remains
Mold Breaker eligibility and bit 1 marks a native flag index in the move-filter
byte. Applying edits updates the one shared DLL; verified older versions remain
readable. Native flag reads add no battle-event or weather queries.

**Manage flags** creates named custom tags. Check a tag in a move's Expanded Flags
row, then choose **Custom: name** in an adjustable ability primitive's **Move filter**.
The same tag can drive power/damage modifiers, move blocking, priority, reactions
and type conversion wherever that primitive has a move filter. Existing AND/OR
activation conditions still apply. Native callbacks keep their original flag
checks. Adjustable primitives can use custom tags.

Custom definitions and assignments are stored in versioned metadata in the same
shared DLL and survive ROM export/reload and project saves. Renaming preserves the
ID and all recipe references. A flag used by a saved ability cannot be removed
until those references are changed. Removed IDs are retired to prevent old drafts
from silently referring to a new tag. There are 242 custom IDs (filter values
14–255), names of 1–32 UTF-16 code units, and at most 4,096 move/tag assignments;
the normal shared-DLL memory budget also applies. IDs are independent of the seven
built-in classification bits. The runtime binary-searches sorted (move ID, flag ID)
pairs without additional battle-event or weather queries.

Propeller Tail provides an editable move filter for ignoring target redirection
from moves and abilities. Reflection and the selected target's own immunities
still apply. Corrosion exposes the status and the types whose status immunity
can be bypassed; native status prevention, existing conditions and damaging-move
type immunity remain in effect. Multiple bypass cards combine their selected types.

Poison Puppeteer can follow a successfully inflicted move status with confusion,
with adjustable chance and duration. Hazards, other abilities, failed status
attempts and an existing confusion do not trigger another application. These
recipes are species-independent and use the editor's ordinary suppression and
ability-swapping behavior.

Wind Power exposes the incoming move filter, boosted move type, power multiplier
and Tailwind activation. The incoming move still affects the holder. Its charge
does not stack, persists through nonmatching moves and ability replacement or
suppression, and clears on switching or an attempted matching move. Type conversion
is resolved before consuming the charge. Native Charge and Wind Power do not
multiply together; the selected Wind Power multiplier replaces the native Charge
contribution when both apply. Charging does not grant Charge's Special Defense
stage increase. The primitives share the ability DLL and use only relevant native
battle events and checked status services, without polling or synthetic weather
queries.

Power modifiers, including type-conversion bonuses, apply at the native power
ratio stage. Conversion bonuses apply only to moves whose type is converted.
Custom stat-stage actions check the requested stage change against native limits
before opening an ability popup, without issuing extra battle queries. Capped
changes do not open a popup. Other successful actions in the same activation retain their shared popup.

For a ROM using a verified older shared ability DLL, click **Update Ability Runtime**
in the left sidebar of **Pokémon → Abilities** or **Moves**, then export the ROM.
The button is enabled only for recognized older runtimes. This replaces the shared
DLL while preserving existing recipes, parameters, names and assignments. Applying
an ability edit also updates the runtime automatically. Unknown or altered DLLs
must pass normal compatibility checks before an update is available.
Start the exported ROM from a normal save; an emulator save state restores the
old runtime already loaded in memory.

Blocking recipes show an ability popup and an explanation. Native stat/status
prevention messages are reused where appropriate. Screen Cleaner opens its popup
only when it removes a selected screen. Wind Rider also handles Whirlwind's
forced-switch check. Perish Body applies the native timed Perish Song condition
and its countdown/fainting sequence; it does not refresh an affected attacker's
count on each hit. Entry notices are emitted at entry/ability gain, while passive
stat and damage calculations remain silent. Presentation follows the corresponding
behavior in pokeemerald-expansion while using Gen 5's native messages and queue.
Timed status, stat and recoil actions open their popup after eligibility and the
chance roll pass. Rejected local checks and failed rolls produce no popup.
Aura entry notices use the configured type's display name, including Fairy and
renamed types, without relying on Gen 5's native type-name formatter.

Build from the repository root with `python3 runtime/ability-effects/build.py`
(the default builds the `--stat-stage-conditions-only` bundle,
`src/assets/data/abilityRuleRuntimeStatStageConditions.json`).
Use `python3 runtime/ability-effects/build.py --shadow-tag` to rebuild the
Shadow Tag client variants. Use `python3 runtime/ability-effects/build.py --move-flag-conditions`
to rebuild the move flag condition variants. Use `python3 runtime/ability-effects/build.py --traps`
to rebuild the trapping variants without the recipe engine. Each bundle contains 4-, 8- and 16-slot work
variants. `--effect-conditions-only`, `--zen-mode-messages-only`, `--form-conversion-only`, `--status-extensions-only`, `--weather-moves-only`,
`--protect-only`, `--native-flags-only`, `--compact-only`, `--stat-source-only`,
`--action-results-only`, `--custom-flags-only`, `--messages-only`, `--move-classes-only` and `--optimized-only`
rebuild retained bundles for verification of older exports;
released bundles must remain byte-identical when making a new runtime. Consolidated
execution records use shared immutable data. The
`PokewebAbilityCompact: 1` and `PokewebAbilityWorkSlots` metadata identify the
execution format and selected work capacity. `PokewebAbilitySharedHandlers: 1`
identifies the compact native links. `PokewebAbilityTrapConditions: 1` identifies
support for Shadow Tag conditions. `PokewebAbilityMoveFlagConditions: 1` identifies
support for flag checks under **Move power multiplier → Effect conditions**.
Leave **Move filter** on **Any move** and use an **Any (OR)** group of **Move flag**
checks to apply the multiplier once when one or more of those flags match.
`PokewebAbilityLeanTraps: 1` identifies a DLL that leaves the recipe engine out when it edits Shadow Tag
or uses Magnet Pull's trapping effect and nothing else needs a recipe effect. That's about 14 KB less
code with 4 effect slots. If any ability uses a recipe effect the engine is needed anyway, so the client variants are used.
The editor verifies versions 1–25 using their
original formats. **Update Ability Runtime** rebuilds them from their saved editor recipes.
New modules retain `PokewebAbilityDispatchVersion: 2` and the 16-byte effect stride.
`python3 runtime/ability-effects/test_compact.py --current` checks the consolidated
ARM operations and each work variant with isolated native-service doubles.
`python3 runtime/ability-effects/test_compact.py --stat-stage` exercises the holder
stat-stage comparisons in both groups against the native getter.
`test_conditions.c` checks the compiled evaluator's truth tables and skipped
queries with a host C compiler. `python3 runtime/ability-effects/test_move_classes.py`
checks the compiled classification lookup, stock defaults, clears and expanded IDs.
`python3 runtime/ability-effects/test_status_actions.py` uses local Python Unicorn
to check shipped ARM status dispatch, chance rolls, rejection guards and grouped
popups with isolated native-service doubles. `test_stat_source.py` checks the
shipped ARM callback-source tracking, stat filters and suppression with the same
Python dependency and the configured ARM GNU toolchain. For native gameplay, pass
`--status-popups` to `build_bw1_cases.ts` or `build_scoped_cases.ts` to exercise
status template failures and activations through the normal battle queue; use
`--stat-source` for ability-source prevention and its move/item interactions.
`verify_runtime_upgrade.ts` accepts an old ROM and
a new output directory to check migration and export/reload preservation.
Run `npx vitest run src/test/abilityRules.test.ts src/test/abilityLibrary.test.ts`
for model checks. BW1 binding generation takes an explicit clean ROM, reference
symbol directory and output JSON: `npx vite-node runtime/ability-effects/generate_bw1_bindings.ts INPUT.nds REFERENCE OUTPUT.json`. The generator reads names/addresses from reference metadata and code bytes from the ROM.
`verify_bw1_catalog.ts` checks import/export/reload; `build_bw1_cases.ts` creates
Black or White native battle fixtures using the bundled BW save. Native case
builders accept an input ROM and a separate output directory; `emulator.py`
requires local melonDS bindings and a headless library. Use `--no-roms` with
`verify_bw1_catalog.ts` to run the same round trips without retaining ROM copies.

To prepare a separate Frost Fairy Black base, use
`npx vite-node runtime/ability-effects/prepare_frost_black.ts CLEAN_BLACK.nds Black1Fairy.Vpatch NEW_OUTPUT.nds`.
This requires the reviewed patch and clean US revision-0 Black input, applies its
code/text/graphics sections, and refuses to overwrite the output. The input ROM
and existing saves are preserved. Use `--frost --client --stress` with
`build_bw1_cases.ts` for Fairy battle fixtures and the shared-module stress case.

For controlled performance fixtures, run
`npx vite-node runtime/ability-effects/build_performance_cases.ts INPUT.nds NEW_OUTPUT_DIRECTORY`.
The inputs are US Black or White 2 with compatible native interfaces and no
existing ability edits. `--doubles` uses White 2's direct launcher; it does not
simulate separate Multi Battle trainers. Run `python3 runtime/ability-effects/benchmark.py OUTPUT_DIRECTORY`
with the same melonDS dependencies as `emulator.py`; `--profile` adds read-only
callback counters. Results report emulated turn frames
and the interval from scripted input to the first live target-selection event.
That event is a calculation marker, not the first rendered animation frame.

**Block stat drops from other abilities** prevents the holder’s selected stat (or
all stats) from falling when another Pokémon’s ability causes the change. It
works for entry effects and reactions after a hit, adds no retaliatory boost,
and leaves moves, items and the holder’s own ability effects unchanged. Native
suppression, swapping and the card’s Mold Breaker setting still apply. One
blocking notice is shown per source callback activation; a multi-stat activation
does not repeat either the source ability's popup or the guard's notice. The runtime tracks
source callbacks on the call stack only when this primitive is installed; it
does not scan ability definitions or query weather to identify the source.

**Counter an ability’s entry stat drop** can **Block and boost**, **Block only**,
or **Boost only**. It matches the configured source ability and incoming stat.
Guard Dog uses **Block and boost** by default. **Boost only** queues the holder's
stat increase while leaving the incoming change to the normal stat checks.

The native **Flower Gift** card lets you select the two stats that receive its
1.5× sun boost. The same stats apply to Cherrim and its active allies. The
native form-change callbacks and their announcement continue to run.
Use `python3 runtime/ability-effects/build.py --editable-stat-abilities` to
build the runtime variants for these controls. The editor retains older bundles
for verifying saved DLLs.

The native **Forecast** card lets you set Castform's form number independently
for sun, rain, hail or snow, and sandstorm. Add any new Castform forms in the
Pokémon editor first. Form 0 is normal Castform. The defaults are 1 in sun, 2 in
rain, 3 in hail or snow, and 0 in sandstorm. Forecast still uses the native
form change and announcement. Clear weather and weather suppression return
Castform to form 0.

`python3 runtime/ability-effects/test_environment.py` checks the current ARM
entry actions and source guards with isolated native services. Native case
builders accept `--environment` for condition, immunity, suppression and swap
fixtures; pass a new output directory and explicit ROM input.

Hit-through-protection gameplay fixtures use an emulator-only evidence log. In a
disposable checkout, build the test bundle with
`ABILITY_PROTECT_TEST=1 python3 runtime/ability-effects/build.py --protect-only`
(never commit that bundle: its log uses the last free working-memory bytes), then
create fixtures with `build_scoped_cases.ts CLEAN_W2.nds NEW_OUTPUT --protect` or
`build_bw1_cases.ts CLEAN_B_OR_W.nds NEW_OUTPUT --protect` and run
`npx vite-node runtime/ability-effects/run_protect_cases.ts NEW_OUTPUT --frames=9000`.
The runner uses the bundled desmume-wasm core (no melonDS dependency) and checks
the protect-break result, guard pauses, damage-stage multipliers and damage dealt
for Protect, Detect, Quick Guard, Wide Guard (doubles), non-contact, inactive
condition, fixed damage, unprotected, opponent-holder, Gastro Acid and Skill Swap
cases. Verified on US White 2, Black and White. Black 2 shares White 2's checked
bindings and was link/export-checked only; the repository has no Black 2 battle harness.

Simulated move weather fixtures work the same way: build the test bundle with
`ABILITY_WEATHER_TEST=1 python3 runtime/ability-effects/build.py --weather-moves-only`
in a disposable checkout, create fixtures with `--weather-moves` instead of
`--protect`, and run `run_weather_cases.ts`. It checks Weather Ball's type for each
weather and a control, Mega Sol replacing real rain, Solar Beam without a charge turn,
an unaffected opponent, Cloud Nine, Gastro Acid, an inactive condition and the absence
of end-of-turn weather damage. Both runners share `battle_log_runner.ts`.
