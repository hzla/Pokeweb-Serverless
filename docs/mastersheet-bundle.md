# Mastersheet bundle format (version 1)

A mastersheet bundle is everything the mastersheet viewer shows, resolved from the ROM into one JSON object. With the bundle and a folder of images, the renderer can draw the whole sheet without the ROM: in Pokeweb, in Dynamic Calc's Mastersheet tab, or as a standalone site.

- **Builder:** `buildMastersheetBundle(project, { document?, markdown?, vanilla? })` in `src/pokeweb/mastersheetBundle.ts`. The types for every field below are the renderer's, in `packages/mastersheet/src/bundle.ts`.
- **While editing:** `createMastersheetBundleBuilder(project)` reads the game's data once (0.4 s on Radiant Chrome). Its `build(document)` then makes the bundle for each version of the sheet in 1–6 ms, reading only Pokémon, moves and items the sheet newly points at. `setVanilla(vanilla)` adds vanilla White 2's numbers when they arrive. The viewer's editing session keeps one (`MastersheetSession.bundle()`).
- **Renderer:** `packages/mastersheet` draws a bundle and reads nothing else. Its README covers putting a sheet on a page and changing how it looks.
- **Images:** `mastersheetBundleAssetKeys(bundle)` (`packages/mastersheet/src/assetKeys.ts`) lists every image and font the renderer can ask for.
- **Reading:** `readMastersheetBundle(json)` refuses an unknown format or a newer version.
- **Tests:** `src/test/mastersheetBundle.test.ts`.

Pokeweb only builds bundles for Black, White, Black 2 and White 2 today. The format also leaves room for Gen 3–8. The "Other games" notes say what a builder for those games puts in each field.

## Files

The same object is written 2 ways:

| File | Contents | For |
| --- | --- | --- |
| `mastersheet.json` | the bundle (`mastersheetBundleJson`) | hosts that `fetch` it |
| `mastersheet.data.js` | `window.mastersheetData = {…};` (`mastersheetBundleScript`) | pages that load data with a `<script>` tag (the calc), and an exported site opened from disk, where `fetch` can't read files |
| `img/<asset key>` | the images, named by asset key | both |

## Sizes

All three ROMs are BW2, and the build time doesn't include the document the viewer already builds.

| ROM | Bundle | Gzipped | Built in | Images |
| --- | --- | --- | --- | --- |
| nk5 (Radiant Chrome) | 1.9 MB | 242 KB | 0.36 s | 2,698 |
| casc23ms (Cascade White) | 1.7 MB | 237 KB | 0.38 s | 2,324 |
| cleanblack2-mastersheet | 1.7 MB | 199 KB | 0.26 s | 2,454 |

Encounters, moves and Pokémon are the biggest parts. On nk5 they're 475 KB, 532 KB and 384 KB.

## Top level

| Field | What |
| --- | --- |
| `format` | Always `"mastersheet"`. |
| `version` | `1`. A renderer refuses a bundle with a higher version. |
| `game` | Which game, and the rules that change how things are shown. |
| `sheet` | What the author wrote: the title, splits and pages. |
| `trainers` | The trainers the sheet shows, keyed by trainer ID (`tr_id`). |
| `encounters` | Every wild table a zone uses, plus any other table the sheet shows, keyed by table ID. |
| `pokemon` | Every Pokémon something in the bundle points at, keyed by personal ID. |
| `moves` | Moves keyed by move ID. |
| `abilities` | Abilities keyed by ability ID. |
| `items` | Items keyed by item ID, with where to find them. |
| `types` | The ROM's types in order. |
| `megaEvolutions` | Mega Evolution routes. |
| `dex` | What the dex lists, in order. |
| `highlights` | The names the author marked CHANGED! or NEW!. |
| `assets` | Optional. An export writes `{ keys: [...] }` with the images it made. |

Keys of keyed objects are numbers written as strings, as JSON does.

## `game`

```json
{ "base": "BW2", "generation": 5, "rules": { "categoryBy": "move", "abilitySlots": [1, 2, "hidden"] } }
```

- **`base`:** Pokeweb's base ROM: `BW`, `BW2`, `HGSS`, `Pt` or `DP`. Other games: `Emerald`, `FRLG`, `XY` and so on.
- **`generation`:** a number.
- **`rules.categoryBy`:**
  - `"move"`: each move has its own physical or special category (Gen 4 and later).
  - `"type"`: the category comes from the move's type (Gen 3 and earlier). Each move's `category` is still filled in, from its type, so the renderer only uses this rule to explain where the category came from.
- **`rules.abilitySlots`:** `[1, 2, "hidden"]` from Gen 5, `[1, 2]` before.

## `sheet`

- **`title`:** the sheet's title, from its first `#` line.
- **`splits`:** the splits shown in the outline, in order. Each split has:
  - `id`, `title`
  - `detail`: what was in the heading's parentheses, like "Level Cap 15"
  - `pageIds`
  - `leader`: optional. The badge case portrait to show (`ui/leader-<n>.png`). The BW2 builder sets it on the first 8 splits, since BW2 splits are the Gym Leaders in order.
- **`pages`:** the introduction and one page per area (`##`). Each page has:
  - `id`, `kind` (`"intro"` or `"area"`), `title`
  - `splitId`
  - `blocks`
- **`src` and the like:** `src`, `headingLine`, `zones`, `zonesLine`, `skips` and `skipLine` point back at the source lines for Pokeweb's editor. Other hosts ignore them.

Blocks, by `kind`:

| `kind` | Fields |
| --- | --- |
| `heading` | `id` (anchor), `level` (3 or 4), `text` |
| `text` | `parts`: inline parts |
| `list` | `items`: one array of inline parts per item |
| `trainer` | `trainerId`, `role` (`mandatory`, `optional`, `rematch`, `other`), `notes` (inline parts) |
| `encounter` | `tableId` |
| `items` | `title`, `description`, `entries`: `{ name, itemId?, tmType?, note? }`. `itemId` only picks the icon; `tmType` ("Fire") means a TM disc in that type's colour. |
| `gifts` | `title`, `description`, `entries`: `{ name, personalId?, form?, note? }`. When present, `form` selects the sprite for that gift, including forms that share a personal record with the base species. |
| `notice` | `title`, `text`, `color?` (`#469e62`), `frame` (`"sign"` or `"system"`) |

An inline part is either `{ "type": "text", "text": "…" }` or `{ "type": "link", "text": "…", "href": "…" }`.

## `trainers`

```json
{ "id": 13, "name": "Cassie", "className": "Cosplayer", "classId": 222, "battleType": "Singles",
  "placements": [{ "zoneId": 490, "zoneName": "Join Avenue", "npcIndex": 16, "tileX": 12, "tileZ": 61, "height": 0, "direction": 3, "objCode": 16 }],
  "party": [] }
```

- **`placements`:** where the trainer stands on a map. The first one gets a scene image (`scenes/trainer-<id>.webp`). A trainer without placements shows its class sprite (`trainers/<classId>.png`).
- **`direction`:** 0 up, 1 down, 2 left, 3 right.
- **`party`:** one entry per Pokémon:

```json
{ "slot": 0, "personalId": 572, "species": 572, "form": 0, "name": "Minccino", "level": 24, "gender": "Default", "ivs": 0,
  "nature": "Hasty", "ability": "CUTE CHARM", "abilityId": 56, "item": { "id": 234, "name": "Leftovers" }, "moves": [47, 129, 227, 3] }
```

- **`moves`:** move IDs. When a trainer doesn't set moves, these are the moves the game gives it from its level-up moves.
- **`ability`:** the name as the trainer data gives it. `abilityId` is set when that name is in the ROM's ability bank.
- **`mega`:** set when the Pokémon Mega Evolves in battle: the personal ID of the Mega form it changes into. Its sprite is shown as that form. Everything else in the entry stays the Pokémon's own.
- **Other games:** `ivs`, `nature`, `ability`, `abilityId` and `item` can be left out. Gen 3 trainers don't set natures, for example. The renderer leaves out what's missing.

## `encounters`

A table is a list of groups. A group is one method under one set of conditions, with its own encounter rate:

```json
{ "id": 9, "name": "Pinwheel Forest", "zones": [{ "zoneId": 155, "name": "Pinwheel Forest" }],
  "groups": [
    { "enc_type": "grass", "label": "Grass", "rate": 1, "conditions": [{ "kind": "season", "label": "Spring" }],
      "slots": [{ "personalId": 168, "species": 168, "form": 0, "name": "Ariados", "minLevel": 100, "maxLevel": 100, "chance": 20 }] }
  ] }
```

- **`zones`:** the zones whose headers use this table. The first zone's map is the table's map (`maps/zone-<id>.webp`). On a sheet page, the zone named like the page is used instead.
- **`enc_type`:** the method. Gen 5 uses:
  - `grass`, `grass_doubles` (dark grass), `grass_special` (shaking grass)
  - `surf`, `surf_special` (rippling water)
  - `super_rod`, `super_rod_special`
- **`label`:** how the method is shown.
- **`conditions`:** what else the group depends on.
  - Gen 5 tables that change by season have a `season` condition on every group.
  - A table that's the same all year has `"conditions": []`.
- **`slots`:** each slot's `chance` is a percentage.

Other games use their own `enc_type` and condition kinds, for example:

| Game | `enc_type` | Condition kinds |
| --- | --- | --- |
| Gen 3 | `grass`, `surf`, `rock_smash`, `old_rod`, `good_rod`, `super_rod` | none |
| DPPt | `grass`, `surf`, rods | `time` (Morning, Day, Night), `swarm`, `radar`, `gba` (the cartridge in slot 2) |
| HGSS | `grass`, `surf`, `rock_smash`, rods, `headbutt` | `time`, `radio` (Hoenn Sound, Sinnoh Sound), `swarm` |
| XY / ORAS | `grass`, `horde`, … | none, or `dexnav` |
| SwSh | `symbol`, `random` | `weather` |

The renderer makes a tab row for the methods, then one for each kind of condition a table uses.

## `pokemon`

Keyed by personal ID: a species' record, or a form's own record.

```json
{ "personalId": 843, "species": 3, "form": 1, "name": "Venusaur-Mega", "types": ["Grass", "Poison"],
  "stats": { "hp": 95, "atk": 90, "def": 120, "spa": 135, "spd": 135, "spe": 65 },
  "abilities": [{ "id": 47, "slot": 1 }], "height": 2, "weight": 100, "catchRate": 45, "genderRatio": 31,
  "eggGroups": ["Monster", "Grass"], "evolutions": [], "learnset": [[1, 1], [1, 22]],
  "vanilla": { "stats": { "hp": 80, "atk": 82, "def": 83, "spa": 100, "spd": 100, "spe": 80 } } }
```

- **`species` and `form`:** what the sprites are named by (`pokemon/<species>-<form>.png`, `icons/<species>-<form>.png`). A form's personal ID isn't a sprite number.
- **`name`:** a form without a name of its own in the ROM is named from its Mega route ("Venusaur-Mega") or Pokeweb's form labels ("Rotom-Heat").
- **`abilities`:** ability IDs with their slot (`1`, `2`, `"hidden"`). A slot that repeats the one before is left out.
- **`height` and `weight`:** metres and kilograms.
- **`genderRatio`:** the game's value: 0 all male, 254 all female, 255 genderless.
- **`evolutions`:** `{ targetId, method }`, where `method` is how it's shown ("Level 32", "Item Use: Fire Stone"). Pre-evolutions aren't stored; the renderer finds them by reading `evolutions` backwards.
- **`learnset`:** `[level, move ID]` pairs.
- **`vanilla`:** the base game's stats, only when the hack changed them. The BW2 builder compares with vanilla White 2 by species name and form, since hacks move Pokémon to other IDs. Other games leave it out, or fill it from their own base game.

The bundle includes:
- every Pokémon the dex lists
- every Pokémon in a party, wild slot or gift
- every wild Pokémon that holds an item (the item drawer links to them)
- whatever those evolve or Mega Evolve into

Their moves and abilities are in `moves` and `abilities` too, named or not.

## `moves`

Keyed by move ID: every move the ROM names, plus any unnamed move a learnset or party uses.
`abilities` and `items` work the same way: everything the ROM names, plus an unnamed ability a Pokémon has or an unnamed item a trainer's Pokémon holds.

```json
{ "id": 1, "name": "Pound", "type": "Normal", "category": "Physical", "power": 50, "accuracy": 100, "pp": 35, "priority": 0,
  "description": "…", "effect": "Standard damage (no special AI effect)", "effectCategory": "No Special Effect", "target": "Any adjacent",
  "secondary": "", "effectChance": 0, "statChanges": [], "flinch": 0, "critStage": 0, "recoil": 0, "drain": 0, "healing": 0,
  "flags": ["Makes contact", "Blocked by Protect", "Copied by Mirror Move"], "vanilla": { "power": 40, "accuracy": 100, "pp": 35 } }
```

- **`category`:** `Physical`, `Special` or `Status`, as the game uses it (see `game.rules.categoryBy`).
- **`accuracy`:** 0 or above 100 is shown as "—"; the move doesn't roll for accuracy.
- **`statChanges`:** `{ stat, stages, chance }`.
- **`vanilla`:** power, accuracy and PP from the base game, only when the hack changed one of them.

## `abilities` and `items`

```json
"abilities": { "65": { "name": "Overgrow", "description": "Boosts Grass-type moves. Doubled in a pinch." } }
"items": { "1": { "name": "Master Ball", "description": "…", "sources": [{ "kind": "ground", "place": "Route 20", "zoneName": "Route 20", "count": 1 }] } }
```

An item source's `kind` is one of:
- `ground`: lying on a map
- `wild`: held by wild Pokémon (`personalId`)
- `reward`: a trainer gives it (`trainerId`)
- `mart`: sold in a Poké Mart

`zoneName` and `trainerId` let the renderer link to the sheet's page for that area or trainer. `count` is how many of that source there are, like 2 item balls on one route.

## `types`, `megaEvolutions`, `dex`, `highlights`

- **`types`:** `[{ "id": 0, "name": "Normal" }, …]` in the ROM's type order. A type's `id` names its icon (`types/<id>.png`).
  - A type the renderer's CSS has no colour for (no `--msv-type-<name>` in `tokens.css`) can add `"color": "#rrggbb"`.
- **`megaEvolutions`:** `[{ "from": 3, "to": 843, "trigger": "Holds Megatite" }]`, both ends as personal IDs.
  - `trigger` is shown as is: "Holds Charizardite X or Megite X", "Knows Dragon Ascent".
- **`dex`:** `{ "pokemon": [...], "moves": [...], "items": [...], "abilities": [...] }`, the IDs each dex list shows, in order.
  - Retail's Egg and Pokéstar Studios records, form records no species points at, and records named only by their number ("#912") aren't listed.
- **`highlights`:** `{ "changed": { "<name>": 1 }, "minor": {…}, "new": {…} }`, with names written without spaces or punctuation, in lowercase ("razzberry").
  - Moves, abilities and items with those names get the CHANGED! or NEW! mark.

## Images

Every image has a fixed key, which is also its path under `img/`. `mastersheetBundleAssetKeys` follows what the viewer shows:

| Key | Image |
| --- | --- |
| `pokemon/<species>-<form>.png` | front sprite |
| `icons/<species>-<form>.png` | party icon |
| `items/<id>.png`, `items/tm-<type>.png` | bag icon; TM disc in a type's colour |
| `trainers/<classId>.png` | trainer battle sprite |
| `scenes/trainer-<id>.webp` | the trainer standing on its map |
| `maps/zone-<id>.webp` | top-down map |
| `types/<id>.png`, `categories/<0-2>.png` | the game's type and move category icons |
| `ui/…` | dex and settings tab icons, NEW! / CHANGED! marks, leader portraits |
| `ui/move-<type id or none>-<l, m or r>.png` | a move button's frame: left end, a 3 px tile of the middle, right end (BW2) |
| `fonts/gen5-text.ttf`, `fonts/gen5-text-bold.ttf`, `fonts/gen5-small.ttf`, `fonts/gen5-small-bold.ttf` | the game's two fonts, regular and bold |

All of these are optional to the renderer:
- An image that doesn't load is left out.
- Without move frames, moves keep the plain frame.
- Without all 4 fonts, the "Game font" setting shows Barlow.

The live viewer draws these from the ROM as they're needed (`RomAssetProvider`). An export draws them all once and writes the ones it made to `assets.keys`, so the page never asks for the others.

## Exporting a website

"Export website" on Pokeweb's Mastersheet page (`src/mastersheetViewer/exportSite.ts`) writes a zip with the renderer, the bundle and `img/`. It opens from any web host, or straight from disk.

| ROM | Zip | Images | Maps' share |
| --- | --- | --- | --- |
| casc23ms | 14.9 MB | 2,386 | 11.1 MB |
| nk5 | 17.3 MB | 2,759 | about 13 MB |

- **Images load as they come on screen,** so opening a page doesn't fetch the whole folder.
- **The game's fonts are cut down** to Latin letters and whatever else the sheet uses: 91 KB for all four instead of 4.3 MB, since most of each font is Japanese.
- **`custom.css`** starts with a comment for the author's own styles.

### Updating a website

Choose **Export update** and select the latest website ZIP. If you edited `custom.css` after unzipping, zip the site again with those edits first. The download is a complete replacement site. It preserves the ZIP's `custom.css` and includes the current renderer, both data files, fonts and required images. Other custom files and edits to generated files aren't carried over.

Keep `mastersheet.assets.json` in the ZIP for the next update. It records fingerprints of each image and its inputs so unchanged images can be reused. Missing or changed images are drawn from the current project. A trainer's party can change without a new snapshot. Moving the trainer also affects the zone map.

Older ZIPs without the manifest reuse images by filename and refresh changed trainer placements and their maps. They can't detect artwork or scenery changes under existing filenames. If those changed, use **Export website** once and copy your custom styles into the new site.

## Changing the format

- **Adding a field** that older renderers can ignore doesn't change `version`.
- **Renaming or removing a field, or changing what one means,** raises `version`. Add a step to `readMastersheetBundle` that upgrades the older version, so bundles already exported keep working.
