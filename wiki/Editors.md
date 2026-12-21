# Editors

This page gives a high-level map of the Pokeweb editors. Each linked page contains field meanings, example values, and caveats.

## Loading Data

Pokeweb unlocks editors based on the ROM data groups loaded at project creation. If an editor is disabled, reload the ROM and select the missing data group shown in the navigation tooltip.

| Editor | Main required data |
| --- | --- |
| Headers | `headers`, `message_texts` |
| Overworlds | `headers`, `matrix`, `maps`, `overworlds` |
| Maps | headers plus original ROM bytes and 3D map resources |
| Pokemon | `personal`, `learnsets`, `evolutions`, `moves`, `items`; optional `egg_moves`, tutors, sprites |
| Pokemon Sprites | `personal`, `pokemon_sprites`, `pokemon_icons` |
| Animated Sprites | `personal`, `pokemon_sprites`, plus the Black 2 or White 2 PWAN runtime |
| Starters | `personal`, `pokemon_sprites`, `starter_sprites`, `scripts`, `story_texts`, starter overlay |
| Trainers | `trdata`, `trpok`, `personal`, `items`, `moves`, trainer text tables |
| Encounters | `encounters`; BW2 habitat sync also needs `habitats`; Pokédex areas need `headers` and read `town_map` and `town_map_species_habitats` from the ROM |
| Moves | `moves`; animation tools also use `move_animations`, `battle_animations`, `move_spas` |
| Items | `items` |
| TMs | `moves` and ARM9 table data |
| Type Chart | BW2 overlay/type chart data |
| Marts | BW2 `marts`, `mart_counts` |
| Grottos | BW2 `grottos`, `grotto_odds` |
| Texts | `story_texts` or `message_texts` |
| More → Launcher Title | original ROM with a supported launcher banner |
| Code Injection, File System | original ROM bytes must be available |

## Common Controls

| Control | What it does |
| --- | --- |
| Search Text/Search | Filters rows by matching visible row data. Many search boxes accept comma-separated terms. |
| Editable cells | Click into a field, type the new value, then press Enter or click away. |
| Autocomplete fields | Start typing a Pokemon, move, item, ability, type, class, or location name. The editor stores the matching ID. |
| Right click apply-to-all | Some Pokemon and trainer fields support right click to apply a value or flag across all records. |
| Expand icons | Open detailed fields for that row. |
| Add/Insert/Delete | Adds rows or subrecords where the data format supports resizing. |
| Export | Builds a modified ROM from the current project state. |
| Changelog | Shows tracked edits and manages ROM version history. |

## Version history

**Project → Commit** or **Changelog → Commit** saves a snapshot in the current browser and keeps the editor open. The shortcut is **⌘⌥C** on macOS or **Ctrl+Alt+C** on Windows. If the browser intercepts the shortcut, use the button. The first commit or development export saves both the original ROM and the edited version.

**Export with history** saves a development ROM with the current edits and retained versions. Export before switching projects, clearing browser storage or moving to another computer. Anyone with that file can recover its earlier versions.

Each commit or development export offers an optional name, description, change preview and TXT download. **Changelog → Version history → View changes** shows the differences from the preceding version. Supported data edits include before and after values. Recognized patches show installation, update, removal or status changes. Other resources can appear as file changes. Clearing the session changelog leaves saved reports intact.

**Restore** replaces the current project and adds a new version. Commit first to keep current ROM changes. The restored version includes its applied BW2 script source and comments, even if only comments changed between commits. Browser-only drafts are excluded. **Download ROM only** and **Export for Release** omit the history file and all saved script source. Anyone with a development ROM can read its saved source.

When editing in another tool such as CTRMap, keep an untouched development export and edit a copy. Use **Import external edits** in the original project's history to bring the copy back, even if the tool removed its history. Choose only a copy of the same project. Pokeweb records one version named **External edits**. Later exports compare against that imported version. Export with history again before moving to another browser.

**View changes → Scripts** and **Download TXT** list added, removed and changed script files. For Black 2 and White 2, Pokeweb can also show entry numbers, command names and argument changes when both versions decode reliably. File IDs start at 0. Entry and command numbers start at 1. Private helpers are identified by byte offset. Large or ambiguous edits may show only a file or entry. The binary rollback covers all ROM changes, including edits made outside the script archive.

For Black, White, Black 2 and White 2, **Headers** shows zone IDs and changed fields such as weather, camera, script assignments and movement flags. **Maps** covers terrain tiles, buildings, models, area settings, texture files and matrix cells. **Overworld Files** shows changes to NPCs, warps, furniture and triggers. NPCs are matched by unique object ID when available. Coordinates refer to the ROM data. Large edits and unsupported layouts may show a count or file-level summary.

Opening an externally edited development ROM can recover the preceding version from embedded recovery data or a matching browser copy. If recovery fails, supply the untouched export to keep history, or start a new history. A ROM with no history opens as a new project when loaded through the ordinary upload screen.

The default 64 MiB limit can be changed to 128 or 256 MiB. It covers rollbacks, compressed reports, notes and recovery data. ROM tables and alignment can add extra space. The oldest unpinned versions expire first. Each retained version keeps its original report. **Pin** protects a version from pruning when saving new versions. The latest version and its immediate predecessor are always protected. If the protected versions cannot fit, increase the budget or unpin a version.

**Project → Export for Release** and **Changelog → Export release ROM** build the current edits without history and leave your saved versions intact. **Download** on an individual version gives its exact ROM without history. Frost exports and test builds also omit history.

## Main Editors

| Editor | Purpose |
| --- | --- |
| [Headers](Headers) | Connect locations to maps, scripts, text, encounters, overworlds, music, weather, and behavior flags. |
| [Overworlds](Overworlds) | Edit NPCs, furniture, warps, triggers, and 2D map permission tiles for a selected header. |
| [BW2 Script Editor](Script-Editor) | Edit field scripts and dialogue with Ruby-like syntax, macros, and map context. |
| [Maps](Maps) | Inspect and edit 3D map metadata, area resources, collision/permission tiles, and map overlays. |
| [Pokemon Personal](Pokemon-Personal) | Edit species stats, typing, abilities, held item slots, egg groups, growth, EV yield, form metadata, height, and weight. |
| [Pokemon Learnsets](Pokemon-Learnsets) | Edit level-up moves and their learned levels. |
| [Pokemon Evolutions](Pokemon-Evolutions) | Edit evolution method, parameter, and target species slots. |
| [Pokemon Sprites and Animations](Pokemon-Sprites-and-Animations) | Edit Pokemon sprites, palettes, icons, rig/animation files, GIF imports, and Black 2/White 2 PWAN GIF overrides. |
| [Trainers](Trainers) | Edit trainer metadata, AI flags, held items, rewards, trainer text, and party Pokemon. |
| [Battle Facilities](Battle-Facilities) | Edit BW2 Subway/PWT/WBT set libraries, trainer choices, regulations, and area pools. |
| [Encounters](Encounters) | Edit seasonal wild encounter slots and rates. |
| [Moves](Moves) | Edit move battle data, effect references, stat effects, hit behavior, flags, and animation IDs. |
| [Move Animation Editor](Move-Animation-Editor) | Edit Gen 5 move animation scripts and referenced SPA particle archives. |
| [TMs](TMs) | Assign moves to TM/HM items and sync BW2 item icons. |
| [Move Effect Handlers](Move-Effect-Handlers) | Edit the move-to-battle-code handler table for advanced behavior hacks. |
| [Items](Items) | Edit item price, use routing, packed status/recovery/stat flags, EV gains, and friendship effects. |
| [Marts](Marts) | Edit BW2 shop inventories. |
| [Grottos](Grottos) | Edit BW2 Hidden Grotto Pokemon, item pools, levels, forms, genders, and odds. |
| [Texts](Texts) | Search and edit message/story text banks. |
| [Starters](Starters) | Replace starter species, related script references, type text, and starter sprites. |
| [Type Chart](Type-Chart) | Edit type effectiveness values. |
| [Code Injection and Patches](Code-Injection-and-Patches) | Apply built-in ROM patches and expansions, install PMC/PWAN support, and stage patch/library DLLs. |
| [File System](File-System) | Browse, export, import, replace, insert, append, and hex-edit raw ROM/NARC files and decompressed ARM9 overlays. |

## Documentation Generators

| Generator | Purpose |
| --- | --- |
| [Calc Generation](Calc-Generation) | Export or sync data for a Dynamic Calc setup. |
| [Dex Generation](Dex-Generation) | Export dex override/search index files. |
| Text Docs | Export plain text summaries for Pokemon, moves, and trainers. |
| Location Data | Enrich trainer and item locations from headers, overworlds, and scripts. |
