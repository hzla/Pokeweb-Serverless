# Mega Evolution (Black 2 / White 2, Black / White)

A standalone PMC runtime for Mega Evolution, installed from **Code Injection → Major Features/Expansions → Mega Evolution**
(`src/pokeweb/megaEvolutionModel.ts`). The card is available locally and with `?okWithAI=true`.
Projects that already have it keep working and exporting elsewhere. One DLL per game,
`PokewebMega{W2,B2}.dll` scoped to battle overlay 167 and `PokewebMega{B,W}.dll` scoped to Black / White's battle
overlay 93: PMC loads it with the battle and drops it afterwards, so its state starts clean in every battle.

## Terastallization in Black 2 and White 2

In US revision 0 projects, open **Code Injection → Major Features/Expansions → Terastallization** with
`?okWithAI=true` and select **Install Terastallization**. This installs PMC, Item Expansion, the expanded
animation engine, the Tera Orb and one shard item and animation for each supported type. It shares the
Mega battle hooks and the Training Items party menu hook. Mega forms and training items are optional.
The 17 original types are included. Fairy Type Support adds an 18th type. If you enable it later,
choose **Update Terastallization** to add the Fairy Shard and its animation. The same button restores
missing animation or shard menu support without reassigning existing items.

Use a new game or convert the save for the exported ROM. Keep an unmodified backup. Test Battle and
Quick Launch saves include the Tera Orb and two of each shard. For a normal playthrough, distribute
the items through game events using the IDs under **Shards and item IDs**.

- Select **Fight**, then tap the transformation button or press **START** before choosing a move.
  A Pokémon eligible for both starts with a gray **MEGA** button. Press once for red **MEGA**,
  twice for cyan **TERA** and a third time to cancel. A single available option toggles on and off.
- Each trainer can use Mega Evolution and Terastallization once each on different Pokémon.
  In doubles and triples, teammates can use both on the same turn in either selection order.
- In **Trainers**, check **Tera Orb** for the trainer, then **Can Terastallize** on each eligible party
  member. Both start off. Turning off the Orb preserves the individual permissions and types.
  **Tera Type** and Showdown `Tera Type: Water` lines set the type independently of permission.
  The Terastallization card also offers a **Team default** and six **Allowed Pokémon** positions.
  Settings follow the trainer's original party when reordered. Alternate rosters use the battle slot.
- Before moves, the AI checks usable attacks against opponents in range using BW2's minimum damage
  estimate. If no attack predicts a KO and Tera opens one, the AI Terastallizes and selects that move
  and target. Otherwise, each eligible Pokémon above half HP checks one random active opponent.
  It qualifies for defensive Tera if at least one of that opponent's STAB types goes from neutral or
  super effective against its current typing to resisted or ineffective against its Tera Type.
  The trainer then has one 50% chance per turn to use defensive Tera, regardless of how many teammates
  qualify. The chosen Pokémon keeps its original move.
  With neither trigger the AI saves the Orb. The estimate is the game's prediction, so accuracy,
  damage changes and other actions can still affect the outcome.
- A new KO takes priority over a defensive choice. A trainer with several equally eligible Pokémon
  picks one at random. Tera takes priority on that Pokémon, and other teammates can still Mega Evolve.
- A Pokémon defaults to its primary type. The card supports up to 128 species defaults and 128 trainers,
  each with a team default and six individual slot settings.
  A single shard from Medicine sets an individual override. Logical PK5 byte `0x85`, bits 0–4, stores type ID
  plus one. Zero selects the default. The upper three bits, ability choice at `0x86`, and fame at `0x87` are separate.
  Other patches or imported Pokémon that use these five bits can conflict.
- The effect replaces defensive typing, retains original attack bonuses and boosts matching attacks until
  fainting or battle end. It survives switching. The runtime applies the matching low-power move floor with
  exclusions for positive priority, multiple hits and variable power. It recognizes an existing move named
  Tera Blast at installation. The patch includes the 17 BW2 types and detects an already installed Fairy type.
  Stellar and generation-specific forms are outside this patch.
- The battle announces which Pokémon is storing energy, then names its new type after the animation.
  Player messages use the Pokémon's nickname when present. Trainer messages use “The opposing”.
- Each type uses a native battle animation script and five SPA banks. The camera pulls back for the
  crystals, pans to the active battler in doubles and triples, and returns to the normal battle view
  before the HUD reappears. A faceted 4bpp character
  sheet and moving palette highlight follow the animated parts. The game controls the sprite’s opacity
  so it can hide particles passing behind it. The script uses BW2 sound effects for the charge, crystals,
  shatter and burst. The active Pokémon cries once at normal pitch just after the final burst. With Battle Scene off,
  the sprite gains facets immediately. The effect has no crown. The patch targets local singles,
  doubles and triples with standard 16-color sprites.

To build the optional DLL variants with the same toolchain, run
`python3 runtime/mega-evolution/build.py --tera` and `python3 runtime/item-expansion/training/build.py --shards`.
The battle module builds the two button states from `content/tera-button/tera.4bpp` (two 80×48 images
in 8×8 tile order, inactive first) and `tera.pal` (16 little-endian RGB555 colors). Selecting a state
swaps the tile map. The graphics are uploaded on entry or after the game replaces them.

The variants install at the normal battle and party module paths so each hook has a single owner.

## Credits

- **Dararo**: the original Mega Evolution implementation (White2Upgrade).
- **Hibiki**: the battle UI (the move-screen MEGA button and its graphics, `src/button_assets.h`) and the
  original transformation animation.

This runtime ports their work from White2Upgrade's `w2u_mega.cpp` onto the native hook points that pokebw2's decomp
identifies, without White2Upgrade's other systems.

## Behaviour

- A route is `{species, trigger, sourceForm, targetForm, moveTrigger}`: the Pokémon in `sourceForm` holding the
  trigger item (or knowing the trigger move) can change into `targetForm`. The Mega form must exist in the personal
  data (Add Form in the Pokémon editor), or the runtime ignores the route.
- In BW2 runtime 10 and later, [Primal Reversion](#primal-reversion) with a matching Orb activates on entry.
  It is independent of the Mega Ring and the trainer's Mega Evolution.
- The player needs the Mega Ring (the key item `ringItem`, 124; the Mega content install adds it) in the bag: without
  it the MEGA option is unavailable. The bag is checked once per battle (`GetBagSave` /
  `BagSave_CheckAmount`; Black / White: `BattleSetupParam.myItem`, `MYITEM_SAVEDATA_HasItem`). The trainers the game
  controls don't need it. `ringItem` 0 turns the check off.
- One Mega Evolution per trainer per battle (in a Multi Battle each trainer has their own). The player arms it on the
  move screen with START or the MEGA button on the touch screen (shown only when the Pokémon can Mega Evolve, red
  while armed). MEGA and TERA rise with the blue Back button. Touch and START become active once the button
  reaches its resting position. Selecting a move or going back slides it down during the button flash.
  Every trainer the game controls (opponents and partners, `IsClientNPCTrainer`) Mega Evolves the
  first Pokémon that can, on its first turn of fighting (option `autoFoes`, on by default); wild Pokémon never do.
- The Mega form's ability comes from the same slot (first, second or hidden) as the Pokémon's own ability in its
  base form; a Mega with one ability has it in every slot.
- Generation 7 order: all chosen Megas happen just before the turn's first move (after switches, items and running),
  in the current order. The remaining actions are then ordered again (`ActionOrder_RecalcAndSort`), so the Megas'
  speed and abilities (Prankster, Gale Wings...) count for the turn they Mega Evolve.
- The sequence: "reacting" message, ability-change events, the form change (`ChangeForm`, then the client's form
  change command, which plays the animation), the Mega form announcement, the new ability, its entry effect.
- The form lasts until the battle ends: the Mega's form and ability become the Pokémon's base ones, so the native
  resets on switching or fainting keep it. When the battle hands the party back (`BattleMon_WriteToSrc` with
  `keepBaseForm`), the Pokémon gets its own form and ability back. The original ability comes from the runtime's
  record, or, failing that, from the base form's personal data and the Pokémon's ability slot.
- Mega Stones can't be removed, swapped, stolen or knocked off the species they are for.
- The transformation plays `animationMove` through `BtlvScu_StartMoveEffect` (with battle animations on) and swaps
  in the Mega sprite at `revealFrame` (198 for the hybrid BW2 sequence, 244 for the original). With `animationMove` 0, or animations off, the
  sprite changes at once.

## Hooks (overlay 167)

| Hook | Kind | Purpose |
|---|---|---|
| `ServerControl_AfterSwitchIn` → `ServerEvent_MemberIn` | call | resolve Primal Orbs before the incoming Pokémon's entry ability runs |
| Switch-out, rotation, fainting, ability loss, gain, suppression and reactivation | call | track the active holders of each Primal weather ability |
| `ServerControl_ChangeWeather` and `BattleHandler_ChangeWeather` → `ServerControl_ChangeWeatherCheck` | call | block ordinary weather changes during Primal weather |
| `ServerControl_Fight` → `ServerControl_CheckMoveFailLate` | call | check the resolved move type after PP use and type changes |
| `BtlServerFlow_RunTurn` → `ActionOrder_Build` | call | a new turn is pending |
| `ActionOrder_Run` → `ActionOrder_Proc` | call | before the first move: Megas, then re-order |
| `ChangeForm` | replace | retail, then the Mega's ability, base form and weight (server and client copies) |
| `BattleMon_WriteToSrc` | replace | retail, after restoring the party's own form and ability |
| `GiratinaArceusGenesectItemCheck` | replace | retail, plus Mega Stones |
| `BattleClient_ActionSelectFight` → `BtlvCore_WaitMoveSelect` | call | START / touch button, the form travels in the fight action's spare bits 27–31 |
| `BattleClient_ActionSelectFight` → `BtlvCore_WaitTargetSelect` | call | doubles / triples: the target screen rebuilds the fight action (`BattleAction_SetFightParam` clears it), so the armed form is written again once a target is chosen |
| `BtlvCore_StartFormChange`, `BtlvCore_WaitFormChange` | replace | the transformation animation |

Retail calls and data are absolute symbols (see the item expansion's `build.py`), so the DLL's only extern module is
overlay 167. The Move Effectiveness preview's `BTLV_INPUT_CheckKey` hook is untouched: the MEGA button is polled
separately, which is how this runtime coexists with it. White 2 Upgrade / Black 2 Upgrade carry their own Mega
Evolution; the installer refuses to run beside them, and beside any DLL that patches the same code.

## Black / White (overlay 93)

The same `src/mega.c`, built with `PW_BW1`: `src/mega_bw1.h` maps every retail call to its Black / White function
(aletheia's names; each checked against aletheia's source) and two structure offsets differ (`BtlvCore`'s scene unit
at 0x17c, the hand-ex scope word at 0x1d74). The hook points are the same; Black / White's
`BTLV_CORE_StartMonSpriteChange` / `WaitMonSpriteChange` are 28- and 16-byte thunks, so the form change is redirected
at their one call site in `BTL_CLIENT_CmdChangeForm` instead of at their entries:

| Hook | Kind |
|---|---|
| `BTL_SERVER_FLOW_StartTurn` → `BTL_SERVER_FLOW_BuildActionOrder` | call |
| `BTL_SERVER_FLOW_RunActionOrder` → `BTL_SERVER_FLOW_ProcAction` | call |
| `BTL_POKEPARAM_ChangeForm`, `BTL_POKEPARAM_WriteBackToParam`, `HAND_COMMON_IsItemBoundToSpecies` | replace |
| `BTL_CLIENT_StepSelectMove` → `BTLV_CORE_PollMoveMenu`, → `BTLV_CORE_PollTargetMenu` | call |
| `BTL_CLIENT_CmdChangeForm` → `BTLV_CORE_StartMonSpriteChange`, → `BTLV_CORE_WaitMonSpriteChange` | call |

Server commands (0x4f form change, 29 ability, 0x5b "set" message), ability/item IDs, Pokémon and personal parameter
IDs, sound effects, the touch-rectangle format, `BattleMon` / `BtlServerFlow` / action-word layouts are the same as
Black 2 / White 2's. Overlay 95 (`BTL_ID_IsArceusPlate`, `BTL_ID_IsGenesectDrive`) loads out of BL range, so those two are
`long_call`s. The Black 2 / White 2 DLLs build byte-identical with the shared source.

## Table (`PWMG`, versions 1–4)

Patched by Pokeweb on install, on every route edit and before export:
`magic, version u16, count u16, msgReacting, msgEvolved, msgWish, animationMove, seArm, seDisarm, revealFrame,
options, ringItem, universalItem` (u16 each), then 192 routes of `species u16, trigger u16, sourceForm u8, targetForm u8, flags u8 (1: move
trigger), megaClass u8`. Version 1 (no `ringItem`, routes at +24) is still written for a project whose staged DLL
predates version 2, until its Update button stages the new DLL.

BW2 runtimes 9–11 use table version 3. The route offset remains +28. Bits 1–2 of the flags encode
automatic (0), Mega (1), Alpha (2) or Omega (3). Bit 0 still selects a move trigger. Four little-endian
u16 fields follow the 192 fixed slots at +1564, in order `alphaMove`, `omegaMove`, `primalRevealFrame`
and a reserved word. The battle retains the matched route so different triggers can share a target form.
BW2 runtime 12 uses table version 4. The reserved word at +1570 now holds the Primordial Sea
and Desolate Land ability IDs as two bytes. Two u16 values follow at +1572 and +1574 for the
post-reveal message triplet and the first standard message. Zero leaves the feature inactive.
The original Black and White runtimes use table version 2.

## Universal stones (DLL version 3)

`universalItem` is the first of five consecutive item IDs: Megite, Megite X, Megite Y, Megite Z and Megite G. A route
whose `megaClass` is n (1-5) is also triggered by item `universalItem + n - 1`, whatever its own trigger (a stone or
Mega Rayquaza's move). Such a stone is protected from Knock Off and Trick like the route's own stone. When a
move-triggered route is taken with a universal stone, the "reacting" message is shown.

When you open a ROM with the Pokeweb Mega runtime installed, the editor reads each route’s stone class from the DLL.
For a new route, the target form’s name determines its class.

- "-Mega" → 1, "-Mega-X" → 2, "-Mega-Y" → 3, "-Mega-Z" → 4 and "-Mega-G" → 5;
- or the package's "Mega Charizard X" form.

So Megas added in the Pokémon editor work with the Megites when they are named that way. A version 2 DLL ignores both fields. Setting `universalItem` to 0 turns them off.

## Double battles (DLL version 4)

Up to version 3 the armed Mega was dropped in double and triple battles: the target screen comes after the move
screen and rebuilds the whole fight action word (`BattleAction_SetFightParam` / Black / White's `BTL_ACTION_SetFight`
start from 0), which cleared the form the move screen had written. The turn ran without the Mega Evolution and the
game did not report anything. Version 4 hooks the target screen too. Pokeweb shows Update on a project with an older
Mega DLL; the update keeps its routes and settings.

## Build and check

    POKEBW2_CONFIG=... POKEBW2_EXTRACT=... ARM_TOOLCHAIN_BIN=... RPM_TOOL_JAR=... python3 runtime/mega-evolution/build.py
    python3 runtime/mega-evolution/build.py --test-routes   # a DLL with built-in test routes, build/ only
    ALETHEIA=... BW1_ROM_B=... BW1_ROM_W=... python3 runtime/mega-evolution/build.py --game B --game W
    npx vite-node runtime/mega-evolution/emulator_battle.ts /path/clean.nds [--giratina] [--touch] [--dll path] [--doubles]
    npx vite-node runtime/mega-evolution/emulator_doubles.ts /path/rom-with-mega.nds [--keep-dll] [--trainer ID] [--team TEXT --species N]   # doubles / triples
    npx vite-node runtime/mega-evolution/emulator_content.ts /path/clean.nds [--foe] [--no-animation] [--native] [--no-move-expansion] [--gmax] [--team TEXT --species N]

The emulator check installs through the model with two test routes that need no content: Rotom holding Leftovers
changes into Heat Rotom (types, stats), Giratina holding Leftovers into Origin Forme (ability Pressure → Levitate,
weight). It arms the Mega with START (or the button with `--touch`), finishes the battle, saves in the field and
reads the party back.

Verified in desmond (White 2 and Black 2): the button appears and arms, the Pokémon changes form on both the server's
and the client's copy (types, stats, ability, weight, sprite), and after the battle and an in-game save the party has
its own form and ability back. The same on Black (START) and White (touch button; Giratina's Pressure → Levitate).
Double battles (version 4, desmond): `emulator_battle.ts --doubles` on clean White 2 (Rotom → Heat Rotom with a
Pikachu partner, target picked after the move), and `emulator_doubles.ts` on a user's Black 2 ROM with the content
package (Scizor @ Scizorite beside Pikachu against a doubles trainer): with the ROM's version 3 DLL (`--keep-dll`) the
turn runs without the Mega Evolution; with version 4 "Scizor has Mega Evolved!" then Bullet Punch. The same in a
triple battle (`--trainer 171` on that ROM, Scizor on the left beside Pikachu and Lucario).
`emulator_doubles.ts` swaps the bundled DLL in with the ROM's own table. Black / White get the same hook (the same
source, aletheia's `BTL_CLIENT_StepSelectMove` → `BTLV_CORE_PollTargetMenu` call); their test battle (a field NPC)
does not start a double battle trainer, so only their singles are checked in desmond. Not yet verified: rotation
battles (a rotation on the same turn moves the fight into a new action word), hardware.

## Installing the runtime

Opening a ROM that already contains the Pokeweb Mega runtime restores its settings and routes.
To edit a mapping, open the source Pokémon’s **Evolutions → Mega Evolution** tab. Export saves the edits to the existing DLL.

**Install Runtime Only** installs the Mega Evolution DLL and PMC when needed. It starts with an empty route table
and uses the game's native form-change animation. It adds battle dialogue for play without a Mega Ring. In the
Pokémon editor, open **Evolutions → Mega Evolution** on the source Pokémon and select a held item and a target form.
You can use an existing item or install Item Expansion separately to create a new Mega Stone.

On the Mega Evolution card, **Battle messages** edits the player, wild and foe variants in Message Text bank
14 (Black / White) or 18 (Black 2 / White 2). **Add Default Messages** fills unassigned message groups in existing
installs. The Mega result uses `VAR(258, 0)` for the displayed name and `VAR(257, 1)` for the species,
with a line break before “into Mega”. Both arguments identify the same battler. With both names present,
the game selects offsets 0, 4 and 6 of a seven-entry group. The editor keeps the three visible variants
in sync with those entries. Updating the runtime replaces only the original unedited result group.

## Mega Pokémon (content package)

**Install Mega Pokémon** adds the preset forms, items and routes through `src/pokeweb/megaContentModel.ts`. It
installs Fairy Type Support, Move Expansion, Item Expansion, the PWAN runtime and the Mega runtime when needed. From `src/assets/data/megaContent.json` + `src/assets/mega/megaContent.zip`
(built by `content/build_content.py` from pokebw2's `res/w2u` data and White2Upgrade's item
icons and animation):

- 71 Mega forms of species 1-649 (`addPokemonForm`, then stats, types, abilities, height, weight from pokebw2's
  `mega_roster.json`). Abilities above 164 are matched by name or created from Pokeweb's ability library (Tough
  Claws, Mega Launcher, Parental Bond, Aerilate, Pixilate, Strong Jaw, Refrigerate); Delta Stream has no template
  (Mega Rayquaza keeps its base ability). Fairy needs Fairy Type Support, which the install adds first; without it the base type stays.
- Mega Stones at their pokebw2 IDs (657-780, Item Expansion): White2Upgrade's item data (no price, no effect),
  names, plurals, articles, a description, White2Upgrade's icons (the Legends Z-A stones use the Mega Ring icon).
- New forms copy the base Pokémon's sprites and icon. Import replacement GIFs in Animated Sprites.
- Player, wild and foe battle messages in bank 18 cover the Mega Ring reaction, the Mega form announcement
  and the fervent wish.
- In Black 2 / White 2, choose **Original** (Hibiki) or **Enhanced** (the pink shell) in the Mega Evolution
  installer. Enhanced is the default for new projects. Select the other preview and apply the change to
  switch later. Existing projects keep their current animation unless you choose a different one.
  Black / White use the original animation only.
- **Moves → Mega Animation** edits the selected script and its particles. **Install Transformation Animation**
  adds them to a runtime-only project. **Use Original Animation** and **Use Enhanced Animation** switch
  the standard effect and its reveal timing together. The Primal effects stay assigned. **Update Mega Animation**
  installs the latest enhanced version for an older project. **Restore Previous Animation** returns to a
  saved custom effect when available. Only the project retains selection history. An exported ROM stores
  the active selection.
- Mega Rayquaza (Dragon Ascent from Move Expansion, which the install adds first when the ROM doesn't have it;
  skipped if Move Expansion can't be installed).
- One route per Mega.
- The universal stones (Megite, Megite X, Y, Z and G; `UNIVERSAL_STONES`), always: five consecutive free item IDs
  from 740 (the package's range above its own stones), else from 781. They use the generic stone icon. Projects whose
  Mega Pokémon predate them get them with Update Mega Evolution.
- With the card's **Include G-Max Megas** checkbox (unchecked by default), 13 G-Max Megas (`GMAX_MEGAS`).
  - **Stats:** the base form's stats, types and abilities (White2Upgrade's policy; `addPokemonForm` copies the base
    record).
  - **Names and stones:** a species that already has a Mega gets "-Mega-G" and "<its stone> G" with that stone's
    icon. These are Venusaurite G, Charizardite G (Charizardite X's icon), Blastoisinite G and Gengarite G. The
    others get "-Mega" and an "-ite" stone with the generic icon: Butterfreeite, Pikachuite, Meowthite,
    Machampite, Kinglerite, Laprasite, Eeveeite, Snorlaxite and Garbodorite.
  - **Item IDs:** from the same free slots, after the universal stones.
  - **Adding them later:** on an installed project, checking the box turns the button into Update Mega Evolution,
    which adds the missing ones (`stageMegaExtras`).

The BW2 installer adds 70 forms and 70 stones without Move Expansion and 71 forms with it.
Mega Rayquaza requires Dragon Ascent.

On Black / White, the battle messages go to the
"set" message bank 14 (bank 18's counterpart, same entries and codes); item text uses Black / White's item banks
(`itemFamily`); the animation script is remapped for Black / White (the Black 2 / White 2-only background commands are
dropped) and always goes to the battle-effect archive `a/0/6/7` (effect ID 0x231 + member): Black / White's Move
Expansion routes expanded moves through the move command (a global set per move) rather than by ID + 115, so a
direct effect call past member 1,000 of the move animations would read a missing battle-effect member. The Mega
sprites stream through the animated sprite streaming runtime (Black / White have no split PWAN runtime).

The install adds Fairy Type Support first when the ROM lacks it (all four games; Black / White's is Frost's patch,
see `runtime/fairy-bw1/`), with the modern typings, so the Fairy Megas get their type; then Move Expansion. Verified on
White: Gardevoir holding Gardevoirite becomes Mega Gardevoir, Psychic/Fairy with Pixilate.

Verified in desmond (`emulator_content.ts`, Black and White): the install (with Move Expansion) adds 71 forms and 70
stones; Charizard holding Charizardite X arms with START, "Charizard's Charizardite X is reacting to Hilbert's Mega
Ring!", Hibiki's animation, the streamed Mega Charizard X sprite at the reveal frame, "has Mega Evolved!", Fire/Dragon,
Tough Claws, stats; `--no-animation` (the native form change); `--native` (the form given a native sprite package,
Garchomp's, instead of its stream: the native sprite and its native animation appear at the reveal); `--foe` (the
trainer's Charizard holding Charizardite Y Mega Evolves on its own: Drought, sun).

Custom Megas: the Pokémon editor's Evolutions tab (`src/ui/pokemonMegaPanel.ts`, `src/pokeweb/megaEditorModel.ts`)
edits the routes of one form, adds Mega forms (named `<Pokémon>-Mega` at their personal index in the name bank, which
the game doesn't read past species 649) and creates Mega Stones at items 781-1023 (`stageCustomMegaStone`). The content
install names its forms the same way (`Charizard-Mega-X`). Verified in desmond: a new Pikachu form with a new
Pikachuite (item 781) Mega Evolves with the animation and the "Pikachuite is reacting" message, and changes type,
ability and stats.

### Primal Reversion

On US Black 2 and White 2 revision 0, **Install Mega Pokémon** includes both Primal effects.
Existing projects can use **Update Mega Evolution** or **Install Primal Animations** in the
Pokémon editor or **Moves → Mega Animation**. The latter keeps the current Mega script and reveal
timing. For projects using the native form change, **Install Mega & Primal Animations** adds all three.

In **Pokémon → Evolutions → Mega Evolution**, Kyogre defaults to Primal Alpha and Groudon to
Primal Omega. Other species default to Mega Evolution. Change **Animation** on a new or existing
route to override it. For a first route, the editor suggests Blue Orb or Red Orb if present. Select
the target form or choose **New form…**, then **Add**. New forms copy the base data and sprites.

BW2 runtime 10 and later automatically transform Pokémon with these held-item routes. For a project with
the effects already installed, choose **Update Mega Evolution** in Code Injection. In the
Pokémon editor use **Update Primal Abilities & Text** or, on older builds, **Enable Switch-in
Reversion**. Existing routes and animation IDs are retained.

| Animation | Species default | Held item |
|---|---|---|
| Primal Alpha | Kyogre | Blue Orb (535) |
| Primal Omega | Groudon | Red Orb (534) |

The editor marks matching routes **On switch-in**. This works for explicitly selected Alpha or
Omega on other species too. The Orb must match the route. Universal stones cannot substitute.
Move triggers and other held items keep normal Mega activation, even with a Primal animation.

The game checks both sides on the opening send-out, switches and replacements. The new form's
ability runs through the normal entry event. No Mega Ring, MEGA button or automatic trainer
Mega setting is required. Multiple Pokémon can revert in the same battle, before or after
their trainer's one Mega Evolution. Each keeps its form on return until battle end.

BW2 runtime 12 shows the battler's nickname after the reveal, with “The opposing” on the
other side. The announcement plays before the weather ability. The installer adds two
ability names and descriptions at available IDs after the last named ability, up to 255.
It reuses matching custom names. On the corresponding Primal target form, empty slots
and copied Drizzle or Drought slots receive the new ability. Other assignments and the
original forms stay intact. The battle behavior is provided by the Mega runtime.

| Ability | Weather | Damaging moves that fail |
|---|---|---|
| Primordial Sea | Heavy rain | Fire |
| Desolate Land | Extremely harsh sunlight | Water |

The battle uses the native rain and sun effects and display. Ordinary weather moves and
abilities cannot replace either weather. The other Primal ability can replace it. Cloud Nine
and Air Lock suspend its effects while keeping the weather locked. When the last active
holder switches out, faints or loses the ability, its weather ends. Returning holders can
start it again without replaying Primal Reversion.

Use the selector in **Moves → Mega Animation** to edit each installed effect. The two scripts in
`src/assets/mega/primalAnimationsBW2.zip` each reference local SPA IDs 744–748. The installer remaps
each set separately, reuses identical resources and stages the shell-capable Guided Particles DLL.
Only the chosen script runs. Both Primal effects refresh the sprite at tick 198. Without a Primal
effect the runtime falls back to the standard Mega animation. Setting its effect ID to 0 disables all three.

Alpha and Omega use BW2 sound effects for the charge, elemental surge, cracks and shatter.
Each plays the transforming Pokémon's normal cry once during the reveal. For an existing silent
stock script, select **Primal Alpha** or **Primal Omega**, choose **Add Primal Audio**, then
**Apply**. Repeat for the other effect. This keeps the current SPA banks and their edits.
Custom scripts retain their own timing and audio.

### Transformation assets

The BW2 move script loads five native SPA archives. Perspective particles follow the transforming battler.
A screen-aligned particle supplies the flash. The script briefly hides the HP gauges and controls the field
and sprite palettes. The runtime refreshes the sprite under the shell. The crest uses an indexed texture
animation.

The hybrid BW2 effect requires Mega DLL version 8 or later. During the move the form-change wait hook adjusts
live SPL billboards. The word at offset `0x54` of each guided SPA resource header is `0x4D47A100 + kind`.
Kinds 0–5 use four texture slices per plate. Kind 13 projects 16 groups of eight brush marks on the
rotating shell. Emit it before both pearl layers so SPL draws the fading marks over the shell. Kind 15
joins 48 segments around the descending orbit. Kind 26 clips the rear of the ground ring against the
shell and follows its pulse. Kind 14 remains available for restored animations.

Kinds 16–25 share a clock from shell closure through rupture. Emit them together so the shell, fissures,
light shafts and fragments stay aligned. The radius jumps on each of two cracks and a smaller final push.
The pulse continues between impacts. The first impact covers the sprite refresh. The generator and the
BW2 DLLs share the timing and crack geometry in `content/fractures.json`. Rebuild both the animation
archive and the DLLs after changing that file.

At rupture the script shows the refreshed sprite in white, then restores its original palette.
Kinds 27–31 supply the flare, peeling arcs, sparks, shell flakes and halo. Kind 33 starts one tick
earlier and covers both platforms with a pink-white flash. The runtime assigns separate polygon IDs
to the large translucent layers so they can overlap. Kinds 32 and 34 share the same rising curves for
the two trails and their bright tips.

SPL owns emission, drawing and cleanup. The game uses the stock particle pools and does not play recorded frames.

The **Mega Animation** editor previews the tagged BW2 effect at 256 × 192 and 60 ticks per second.
It runs the particle controller from `src/mega_particles.h` as WebAssembly for the effect's single-burst
emitters. The move simulator supplies the script, SPA resources and ordinary particles, including
pending editor changes. The preview prefers a base-form route matching the selected animation. If there is
no matching route, the preview keeps the base sprite. Swap sides to check the front view.

The preview models the singles camera, VM delays and sprite refresh. Battle lighting, sprite poses,
translucent polygon ordering and untagged random particles can differ from the game. Check the result
in a test battle. BW1 effects use the existing simulator.

Open **Mega Animation** to edit the installed BW2 layers. **More → Preview Mega Evolution** stages the complete example.
The [guided particle editor](../guided-particles/README.md#shell-effects) also supports these effects in ordinary moves.
It runs the shared geometry in `src/shell_motion.h` through the Guided Particles draw hook.
Only the Mega battle event swaps the sprite and pauses particle ages for the refresh.

After changing the controller or its tables, run `python3 runtime/mega-evolution/build_preview.py`
to rebuild `src/assets/mega/megaParticles.wasm`. Use Clang with a WebAssembly target and `wasm-ld`.
Set `WASM_CC` to the compiler path if needed. Rebuild the BW2 DLLs separately for in-game changes.

Singles and rotation use the wide shot. Doubles and triples pan for 18 ticks as particles load.
The opening script uses the battle rule and the evolving battler's live view position to select
the shot. It translates the eye and aim together, then returns to the battle camera after the crest.
The positions assume stock BW2 platform layouts. Check unusual sprite bounds in a test battle.

The script plays one native `PlayPokemonCry` cue as color returns after the burst. The bundled
forms use the species' original cry at about one semitone below normal pitch. With audio enabled,
the editor plays the attacker's base cry from the project's SDAT. The HP-bar icon and summary
behavior are unchanged.

On BW2 without Move Expansion, the installer appends the script to the battle-effect archive `a/0/6/6`
and selects `0x231 + member`. With Move Expansion it uses a member at or above 1,000 in `a/0/6/5`
and selects `member + 115`. Identical assets are reused. The installer remaps script references to the
allocated particle IDs and leaves existing scripts and particle data intact.

Run `npx vite-node runtime/mega-evolution/content/build_animation.ts` from the repository root to rebuild
`src/assets/mega/megaAnimationBW2.zip` and `src/assets/data/megaAnimationBW2.json`. The generator uses
the indexed crest from `content/megasymbol.spa`, the original package's emitter template and sound cues,
and the texture definitions in the generator. The asset timings use 30 fps storyboard frames and convert to
60 Hz simulation ticks. The move script waits and runtime reveal cue use native ticks directly.

For a direct-start BW2 singles test with distinct Lucario and Mega Lucario sprites, supply a clean ROM,
an unused output directory, a side (`near` or `far`) and two Mega Lucario GIFs. Add `--expanded` for
Move Expansion. The fixture reopens the generated ROM and checks the selected archive and particle IDs.

    npx vite-node runtime/mega-evolution/animation_fixture.ts clean.nds output near front.gif back.gif [--expanded]

### Mega Ring and stones

The Mega Ring uses White2Upgrade's key item at ID 124 (an unused retail slot in all four games, so a retail save holds
it), its data (Key Items, important, sort index 23), text and icon (the package's generic stone icon is its icon). On
Black 2 / White 2 the ARM9 pocket table (`sItemPockets`, B2 0x0208f4d0 / W2 0x0208f4fc) also gets Key Items for it,
since the game and the item expansion's bag validator read native pockets from there. A project with Mega Pokémon
from before the ring gets it with Update Mega Evolution. The bundled test saves (`src/assets/testbattle/test.sav`,
`white.dsv`) hold it in Key Items (`add_mega_ring_to_saves.ts`); the White 2 Upgrade / Black 2 Upgrade saves already
did. Verified in desmond: with the ring, Charizard Mega Evolves on White 2 and Black; with `--ring-item 125` (an
item the save lacks) the MEGA button is gone and START does nothing (White); `--bag` shows the Mega Ring with its
icon and description in Key Items (White, Black 2).

Universal stones and G-Max Megas (`emulator_content.ts --gmax --team "<Pokémon> @ <stone>"`):
- White 2: Megite → Mega Venusaur; Megite X → Mega Charizard X; Megite G → Gengar's G-Max Mega; Butterfreeite → Butterfree's
  G-Max Mega. The stone's "reacting" message is shown, then the G-Max sprite.
- Black 2: Megite Z → Mega Garchomp Z.
- White: Megite X → Mega Charizard X.
- Black: Megite G → Gengar's G-Max Mega.
