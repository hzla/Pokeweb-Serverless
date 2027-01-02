# Trainers

The Trainer editor edits trainer metadata, AI flags, battle type, rewards, text, and party Pokemon.

## Required Data

| Data | Why it is needed |
| --- | --- |
| `trdata` | Trainer metadata, AI flags, items, battle type, and reward fields. |
| `trpok` | Trainer party Pokemon. |
| `personal`, `items`, `moves`, `message_texts` | Names and autocomplete data. |
| `trtext_table`, `trtext_offsets` | Trainer dialogue rows where supported. |

## Main Controls

| Control | Meaning |
| --- | --- |
| Search | Filters trainers. |
| Add Trainer | Clones the selected trainer, party, name slot, and dialogue rows. |
| Delete Trainer | Removes the newest added trainer. Exports retain this eligibility on reimport. Remove any NPC, script, or roster references first. |
| Natures patch panel | Applies or reports the trainer-nature ARM9 patch for BW2. |
| Test Team | Paste a Showdown import to use when launching a trainer test battle. |
| Test | Builds/downloads a test-battle state for the selected trainer. |

## Trainer Row Fields

| Field | Meaning | Example |
| --- | --- | --- |
| ID | Trainer ID. Many scripts refer to this ID. | `2` |
| Name | Trainer name from text data. | `Cheren` |
| Class | Trainer class name and ID. | `Youngster (2)` |
| Battle Type | Singles, Doubles, Triples, or Rotation. | `Doubles` |
| Moves checkbox | Whether party Pokemon store explicit moves. If off, the game derives moves from learnsets. | checked |
| Items checkbox | Whether party Pokemon store held items. | checked |
| Pokemon preview | Party sprites for this trainer. | 3 Pokemon |

## Expanded Trainer Fields

| Field | Meaning | Example |
| --- | --- | --- |
| Item 1-4 | Trainer bag items usable during battle. | `Potion`, `Full Restore` |
| Money | Money/reward multiplier byte. Range `0-255`. | `30` |
| Reward | Item rewarded after battle, when the game/script uses this field. | `None`, `TM27` |
| Heal? | Whether the trainer heals after battle in supported contexts. Range `0-1`. | `0`, `1` |
| Texts | Trainer dialogue rows when loaded. | Before battle, lose text |

## Party Pokemon Fields

| Field | Meaning | Example |
| --- | --- | --- |
| Species | Pokemon species. | `Lucario` |
| Level | Pokemon level. Range `0-100`. | `42` |
| Ability Slot | Ability selector. `1` and `2` use normal abilities, `3` uses hidden ability. `0` can inherit/carry behavior from previous slots in the format. | `1` |
| Gender | Default, Male, or Female. | `Default` |
| IVs | Packed IV difficulty value. Higher values generally mean stronger IVs; the exact nature display derives from the stored value unless the nature patch is active. Range `0-255`. | `255` |
| Nature | Explicit nature setting when the BW2 trainer-nature patch is applied. `Auto` preserves vanilla behavior. | `Jolly` |
| Form | Form ID. Range `0-255`. | `0`, `1` |
| Held Item | Held item. Enabling this turns on the trainer's item template flag. | `Sitrus Berry` |
| Move 1-4 | Explicit moves. Editing these turns on the trainer's moves template flag. | `Aura Sphere` |
| Autofill Moves | Fills moves from the species learnset at the current level. Requires `learnsets`. |
| Copy | Copies the Pokemon as Showdown-style text. |
| Delete | Removes the party slot. |

## Trainer AI Flags

In Black, White, Black 2, and White 2, each AI flag enables a move selection script. The editor uses the names in [Enemy AI in Gen V Pokémon](https://docs.google.com/document/d/1AziiMPsY1TcABKIwl92677A4nYGtByvjFOR7p6PAXY0/edit?tab=t.0#heading=h.w7t8609y79wi).

| Bit | Flag | What it does |
| --- | --- | --- |
| 0 | No Effect | Penalizes moves that would fail or have no effect. |
| 1 | Evaluate | Scores damaging moves based on projected damage and whether they can knock out the target. |
| 2 | Expert | Applies more detailed move-specific scoring rules. |
| 3 | Status | Can favor certain status and setup moves on the first turn. |
| 4 | Vs Rivals First Battles | Favors Tackle on turn one, then reduces the chance of attacking as the player's HP drops. |
| 5 | Vs N Final Battle | Favors Fusion Flare or Fusion Bolt on the opening turn. |
| 6 | Baton Pass | Favors certain setup moves and passing Attack or Special Attack boosts. |
| 7 | Double/Triple Battle | Accounts for ally targeting, spread moves, and beneficial ally abilities. |
| 8 | HP-Based | Adjusts move scores according to the user’s and target’s remaining HP. |
| 9 | Weather | Scores weather-setting moves on the first turn. Gen V can also apply the Sunny Day bonus to other moves. |
| 10 | Disruption | Can favor moves that inflict status or otherwise disrupt the opponent. |
| 11 | Roaming | Attempts to flee unless prevented from escaping. |
| 12 | Safari | Retained Safari battle script. |
| 13 | Tutorial | Contains a flee rule for the capture tutorial. |

### Suggested AI Presets

| Trainer type | Suggested flags |
| --- | --- |
| Early route trainer | No Effect |
| Gym leader | No Effect, Evaluate, Expert |
| Defensive boss | No Effect, Evaluate, Expert, Status, Disruption |
| Double battle trainer | No Effect, Evaluate, Expert, Double/Triple Battle |

## Common Workflows

| Goal | Steps |
| --- | --- |
| Make a trainer a Double Battle | Set Battle Type to `Doubles`, make sure the trainer has at least two Pokemon, and consider installing the Single-NPC Double Battle Fix for common-script BW2 trainers. |
| Give custom moves | Enable Moves, edit Move 1-4, or click Autofill Moves. |
| Give held items | Enable Items and edit Held Item on each Pokemon. |
| Set explicit natures | Install Specify Trainer Pokémon Natures (Code Injection > Infrastructure and Dependencies), then set Nature per party member. |
| Add a trainer | Select a similar trainer, click Add Trainer, then edit class, text, party, and scripts that reference it. |

## Caveats

Changing a trainer's battle type does not automatically change every script that calls that trainer. In BW2, the bundled double battle fix is intended for common single-NPC trainer scripts changed from Singles to Doubles.

## Related Pages

- [Encounters](Encounters)
- [Moves](Moves)
- [Battle Facilities](Battle-Facilities)
- [Code Injection and Patches](Code-Injection-and-Patches)
