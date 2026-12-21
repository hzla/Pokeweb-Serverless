# Pokemon Personal

The Pokemon Personal section edits species-level data: stats, typing, abilities, held items, growth, breeding groups, EV yield, and form metadata.

## Required Data

| Data | Why it is needed |
| --- | --- |
| `personal` | Base species records. |
| `moves`, `items`, `message_texts` | Names and autocomplete data for related fields. |
| `learnsets`, `evolutions` | Loaded by the combined Pokemon editor for adjacent tabs. |
| `baby_species` | Base offspring lookup (BW and BW2). |

## Main Card Fields

| Field | Meaning | Example |
| --- | --- | --- |
| Type 1 | Primary type. | `Fire` |
| Type 2 | Secondary type. Use the same type as Type 1 for single-type Pokemon if the project stores it that way. | `Flying` |
| Ability 1 | First normal ability slot. | `Blaze` |
| Ability 2 | Second normal ability slot. | `Solar Power` |
| Ability 3 | Hidden ability slot. | `Speed Boost` |
| HP | Base HP stat. Range `0-255`. | `78` |
| Att | Base Attack. Range `0-255`. | `84` |
| Def | Base Defense. Range `0-255`. | `78` |
| Sp Att | Base Special Attack. Range `0-255`. | `109` |
| Sp Def | Base Special Defense. Range `0-255`. | `85` |
| Speed | Base Speed. Range `0-255`. | `100` |

## Cascade AI Abilities

For a detected Cascade White variant, **Code Injection → Infrastructure and Dependencies → Editable Cascade AI Abilities → Migrate AI Abilities & Chances** copies the three AI-only ability IDs and hidden ability chance values from the ROM's injected tables into personal data. The existing read-only AI slots become editable Ability 4, 5, and 6 fields. Names come from the ROM's ability bank; numeric IDs `0–255` are also accepted.

| Cascade field | Personal byte offset | Range |
| --- | --- | --- |
| Ability 4 | `0x39` | `0–255` |
| Ability 5 | `0x3A` | `0–255` |
| Ability 6 | `0x3B` | `0–255` |
| Hidden Ability Chance (reserved) | `0x3E` | `0–255` |

Hidden Ability Chance imports the raw `u8` values from the separate `WhiteListedPokemon[651]` array declared in `D_NonBattleItemChanges/newitems_support_structs.h` and compiled into `D2_FieldOverlays.dll`. These are chance multipliers, not percentages: a stored `4` remains `4`. This operation only migrates data and enables the editor; the Cascade runtime must be updated separately to consume these personal fields.

The personal record stays `0x4C` bytes. Existing special- and shard-tutor compatibility bits are preserved. Alternate forms inherit their base species' AI abilities and chance values where the personal form mapping identifies an owner; records without a source row or owner start with zero values. Regional Pokédex lookup records are skipped.

For a detected Cascade ROM, any nonzero value at `0x39`, `0x3A`, `0x3B`, or `0x3E` in a personal entry enables the expanded fields. This includes alternate forms. Copying an edited `a/0/1/6` archive alone is sufficient; the values do not need to match the destination ROM's injected tables. Tutor compatibility bits and regional Pokédex lookup records do not trigger detection.

Export also preserves versioned `codeinjection/cascade-personal-v1.bin` and `codeinjection/cascade-hidden-ability-chances-v1.bin` markers. These retain detection when all custom values have been cleared to zero and record whether the chance import was performed. Existing AI ability edits are preserved when the expanded fields are already detected.

For ROMs migrated with the earlier button, **Import Hidden Ability Chances** fills zero-valued chance fields while preserving edited AI abilities and nonzero chances. Once imported, the chance marker prevents repeated imports from overwriting further edits, including chances deliberately set to zero.

## Expanded Personal Fields

| Field | Meaning | Example |
| --- | --- | --- |
| Catch Rate | How easy the species is to catch. Higher is easier. Range `0-255`. | `45` for many starters |
| Exp Yield | Base experience yield when defeated. Range `0-65535`. | `240` |
| Gender | Gender ratio byte. Common values are listed below. | `127` for 50/50 |
| Hatch Rate | Egg hatch cycles. Higher means more steps. Range `0-255`. | `20` |
| Happiness | Base friendship/happiness. Range `0-255`. | `70` |
| # of Forms | Number of form records associated with this species. | `1`, `2` |
| Height | Pokedex height value, usually in decimeters. | `17` means 1.7 m in vanilla-style data |
| Weight | Pokedex weight value, usually in hectograms. | `905` means 90.5 kg in vanilla-style data |
| 50% Held Item | Item slot with the highest wild held-item chance. | `Oran Berry` |
| 5% Held Item | Low-chance wild held item. | `Sitrus Berry` |
| 1% Held Item | Very rare wild held item. | `Lucky Egg` |
| Egg Group 1 | First breeding group. | `Monster` |
| Egg Group 2 | Second breeding group. | `Dragon` |
| Baby species | Base offspring species from `a/0/2/0` (BW and BW2). Accepts a base species name or ID. | `Pichu #172` |
| Growth Rate | EXP growth curve. | `Medium Slow` |

The Baby species field is independent of evolutions. When replacing a family, update every member's baby species entry. This edits the base lookup only: incense checks, species-specific exceptions (including Manaphy, Nidoran and Volbeat/Illumise), form inheritance, and breeding eligibility remain unchanged. Alternate-form personal records and reserved species slots are not editable through this field.

## Gender Values

| Value | Meaning |
| --- | --- |
| `0` | Male only |
| `31` | 87.5% male, 12.5% female |
| `63` | 75% male, 25% female |
| `127` | 50% male, 50% female |
| `191` | 25% male, 75% female |
| `225` | 12.5% male, 87.5% female |
| `254` | Female only |
| `255` | Genderless |

## EV Yield Fields

Each EV field accepts `0-3`. The game packs these into one internal EV-yield value.

| Field | Meaning | Example |
| --- | --- | --- |
| HP EVs | HP EVs awarded when defeated. | `0` |
| Attack EVs | Attack EVs awarded. | `2` |
| Defense EVs | Defense EVs awarded. | `0` |
| Sp Attack EVs | Special Attack EVs awarded. | `0` |
| Sp Defense EVs | Special Defense EVs awarded. | `0` |
| Speed EVs | Speed EVs awarded. | `1` |

## Common Workflows

| Goal | Steps |
| --- | --- |
| Make a Pokemon stronger | Raise base stats and review EV yield so battles and training stay intentional. |
| Add a hidden ability | Edit Ability 3 to the ability name. Trainer Pokemon can choose ability slots in [Trainers](Trainers). |
| Make a Fairy-type Pokemon | Use Type 1/Type 2. For actual Fairy battle behavior in BW2, apply Fairy Type Support and edit the [Type Chart](Type-Chart). |
| Change wild held items | Edit the 50%, 5%, and 1% item slots. |

## Caveats

Changing `# of Forms` alone does not create new sprite/form assets. Form work usually requires personal data, labels, sprites, and sometimes code or script support.

**Add Form** generates personal, learnset, evolution, sprite, icon, and name data for BW/BW2. **Delete Form** removes a species' last appended form, even when other species have newer forms. Delete multiple forms of the same species in reverse order. Original ROM forms and shared graphics are protected. Deleting an interior form leaves empty archive slots to preserve other Pokémon IDs; evolution slots targeting its personal ID are cleared.

## Related Pages

- [Pokemon Learnsets](Pokemon-Learnsets)
- [Pokemon Evolutions](Pokemon-Evolutions)
- [Pokemon Sprites and Animations](Pokemon-Sprites-and-Animations)
- [Type Chart](Type-Chart)
