# Overworlds

The Overworld editor edits the entity file referenced by a header. This includes NPCs, interactable furniture, warps, triggers, and permission tiles.

## Learn Scripting

Load a Black 2 or White 2 ROM and open **Headers → Learn Scripting**. Choose a lesson from **All lessons**. Click a numbered step to find its controls. Select an NPC on the map to preview its dialogue, or select open floor to place a new interaction.

**Check my work** checks the exercise against its example. **Test in game** starts a fresh test save in a separate emulator tab. Choose a starting condition to try another branch. Each run replaces the previous practice run. Map tests support US revision 0. Custom scripts and event layouts can prevent Pokeweb from finding a suitable room.

Practice uses a copy of the loaded project with applied edits. Lesson drafts and progress stay in this browser. **Reset lesson** clears the current exercise. To use an idea in your project, use **Copy code** and check the entry, message, NPC and flag IDs in your project before applying it.

## NPC interactions

In Black 2 and White 2, select an NPC and look under **Script**. **Says** previews dialogue and **Does** lists recognized actions from the applied script. These summaries can include several possible branches. Check **Also used by** for other events using the same local entry.

- **Open** beside the script ID opens the current entry in the [Script Editor](Script-Editor).
- **New script** starts a new entry from the selected template. Choose dialogue, a yes/no question, an item offer, a Pokémon gift, party healing, a trainer battle or a wild battle. Pokémon gifts require US Black 2 or White 2 revision 0 and the `poke_add` runtime.
- **Make a private copy** creates a local entry with its own dialogue and copies the local helpers and movements it needs. Flags, explicit work slots and game data such as trainer teams remain shared. Pokeweb blocks copies it cannot isolate, including some menus, global calls and messages chosen at runtime.

Review the NPC and entry above the draft. **Compile & Apply** assigns the new entry to that NPC. **Discard draft** drops all unapplied edits in the file and keeps the original assignment. Finish an existing draft before starting another interaction in that file. If multiple map headers use the same event file, Pokeweb disables new assignments. Use the existing trainer and pickup controls for dedicated trainer and item scripts.

## Saved script source

In the Black 2 and White 2 script editor, **Compile & Apply** saves the applied source, including names, formatting and both standalone and inline `#` comments. Quoted dialogue becomes message IDs when applied. **Commit** records this source with the current version. Use **Export with history** to take it to another browser. Unapplied drafts stay in the current browser.

**Decompile from ROM** restores saved source when it recompiles to the same script under the same command overlay and passes the relocation checks. After external changes, Pokeweb reads the current script and tries to place comments on matching commands within the same entry and branch. Review **Unmatched comments** at the end of the file and use **Download saved source** to compare with the previous applied copy before applying again. A release ROM alone has no saved source.

## Required Data

| Data | Why it is needed |
| --- | --- |
| `headers` | Finds which header uses the selected overworld ID. |
| `matrix` | Places the map chunks for the zone. |
| `maps` | Provides tile permission layers. |
| `overworlds` | Stores NPCs, warps, triggers, furniture and the map’s copy of the level scripts. |
| `scripts` | Stores Gen 5 level script tables and the entries they run. |

## Main Controls

| Control | Meaning |
| --- | --- |
| Entity tabs | Switch between NPC, Furniture, Warp, and Trigger records. |
| Selected | Chooses the entity record to edit. |
| Add | Adds a new entity of the active type. New entities are placed near the selected tile/entity when possible. |
| Del Selected | Removes the active selected entity. |
| Back to Headers | Returns to [Headers](Headers). |
| Permissions view | Shows map permission colors and lets you click a tile to edit raw permission layers. |
| Map view | Renders the true map view when the 3D map renderer can load the resources. |
| Flag | Raw map layer 2 value for the selected tile. Commonly used for collision/interaction permissions. |
| Movement | Raw map layer 3 value for the selected tile. Commonly used for movement behavior. |
| Zoom controls | Zoom the editable map canvas. |

## NPC Fields

| Field | Meaning | Example |
| --- | --- | --- |
| `overworld_id` | Local NPC/event ID. This is displayed read-only in the sidebar. | `0`, `5` |
| `overworld_sprite` | Sprite/object graphic ID. The editor uses this to preview the NPC sprite when known. | `1`, `128` |
| Movement | Idle behavior selected from a dropdown. The number in parentheses is the ROM’s movement ID. | Stand still (0), Look around in place (2) |
| `movement_permissions_2` | Secondary movement behavior value. Usually copied with movement permissions. | `0` |
| `overworld_flag` | Event flag controlling whether the NPC appears or disappears. | `0`, `1650` |
| `script_id` | Script run when the NPC is interacted with or used as a trainer. Trainer scripts often use IDs above `3000` or `5000`. | `3002` |
| `direction` | Facing direction at rest. Values depend on the game's direction table. | `0`, `2` |
| `sight` | Sight range for trainer-style NPCs. | `0`, `4` |
| `horizontal_leash` | Horizontal movement leash/range. | `0`, `3` |
| `vertical_leash` | Vertical movement leash/range. | `0`, `3` |
| `x_cord` | Grid X coordinate. Dragging an NPC also updates this. | `12` |
| `y_cord` | Grid Y/Z coordinate on the map plane. Dragging an NPC also updates this. | `8` |
| `z_cord` | Height/altitude coordinate. | `0` |
| `unknown_1` to `unknown_5` | Raw NPC fields not fully labeled. Use donor NPCs from similar maps. | `0` |

## Furniture Fields

Furniture records are interactable or placed objects. Some are grid-positioned, and some are rail-positioned.

In Black, White, Black 2, and White 2, turn on the **Hidden items** map layer to see purple **H** markers. Click a marker or use **Furniture → Pickup → Edit** to change the item and quantity. **+ Hidden Item** places a pickup and registers it with the Dowsing MCHN. When existing slots are full, Pokeweb expands the table automatically on supported US ROMs, up to 255 pickups. A reused slot keeps its original found flag in existing saves.

| Field | Meaning | Example |
| --- | --- | --- |
| script | Script run by the object. | `7001` |
| condition | Inferred condition/control field. Use a donor value. | `0` |
| interactibility | Inferred interaction type field. Use a donor value. | `0`, `1` |
| is rail | `0` for normal grid placement, `1` for rail placement. | `0` |
| grid x | Grid X coordinate when not rail-based. | `15` |
| grid y | Grid Y/Z coordinate when not rail-based. | `10` |
| rail line | Rail line number when rail-based. | `2` |
| rail front | Forward position on a rail. | `128` |
| rail side | Side position on a rail. | `0` |
| rail unused | Extra rail value. Usually copy from donor data. | `0` |
| y | Altitude/height. | `0` |

## Warp Fields

Warp records send the player to another map/zone.

| Field | Meaning | Example |
| --- | --- | --- |
| target zone | Destination header zone ID. The `Open` button tries to open the target overworld. | `324` |
| target warp | Destination warp index inside the target zone. | `0`, `2` |
| contact dir | Direction from which the warp is activated. Copy from matching door/stair/exit warps. | `2` |
| transition | Screen transition style. | `3` |
| is rail | `0` for grid warp, `1` for rail warp. | `0` |
| grid x | Source warp X coordinate. | `5` |
| y | Source warp height. | `0` |
| grid y | Source warp map-plane Y/Z coordinate. | `22` |
| rail line/front/side | Rail placement values for rail warps. | `0` |
| width | Warp trigger width in tiles. | `1`, `2` |
| height | Warp trigger height in tiles. | `1`, `3` |
| unknown | Raw directionality/control field. Use donor warps. | `0` |

## Level Scripts

In Black, White, Black 2 and White 2, open **Overworlds → Level Scripts**. The file number at the top is the level script table. **Script ID** points to an entry in the map's main script file or a global script. In BW2, use **Open** to see the entry in the [Script Editor](Script-Editor).

- For a welcome message, apply the dialogue entry first. Click **Add level script**, choose **1 · On entry if work matches**, enter a saved **Work** ID and set **Fire when** to `0`. Enter the script entry number and click **Add**. Set that same work to `1` at the end of the entry to skip the message on later visits. Choose a work your project isn't using for anything else.
- For an NPC that should disappear after an event, choose **2 · Before NPCs spawn**. Have the entry check your progress and set or clear the NPC's event flag. Keep dialogue and waits out of this entry.
- Types 3 and 4 retain their numeric names. Their timing is unverified.

**Remove** deletes the rule and keeps its target script. Pokeweb updates the level script file and the overworld copy together. If another zone shares either file, the copies disagree, or Pokeweb can't interpret the table, editing is disabled.

To practice, open **Learn Scripting → Level scripts** with a BW2 ROM. The lessons start with an empty table and use the same controls on a practice copy.

## Trigger Fields

In Black 2 and White 2, a trigger can check the player’s movement and a work variable before running its script. Set these fields in **Overworlds → Trigger**.

| Field | Meaning | Example |
| --- | --- | --- |
| script | Script/event ID for the trigger. | `120` |
| Variable | Work slot to check. Use `0` to skip the work check. | `0x4000` as decimal `16384` |
| Value | Number the selected work slot must equal. | `1` |
| Fires when | Movement condition or automatic activation. | `0`, `1` |
| is rail | `0` for grid trigger, `1` for rail trigger. | `0` |
| grid x | Trigger X coordinate. | `8` |
| grid y | Trigger map-plane Y/Z coordinate. | `14` |
| width | Trigger width in tiles. | `2` |
| height | Trigger height in tiles. | `1` |
| y | Trigger altitude when grid-based. | `0` |
| unknown | Extra trigger control value. | `0` |

## Tile Permission Editing

In Permissions view, click a tile to edit two raw layer values:

| Layer | Practical meaning |
| --- | --- |
| Flag | Collision/permission class. This decides whether the player can walk, surf, encounter wild Pokemon, or interact with special surfaces. |
| Movement | Movement behavior layer. This can control direction forcing, slope/stair behavior, and special movement classes. |

For broad 3D collision editing, use [Maps](Maps), which has named permission flags and tile-class help.

## Common Workflows

| Goal | Steps |
| --- | --- |
| Add a trainer NPC | Select NPC, click Add NPC, set sprite, coordinates, direction, sight, and script ID. Then edit that trainer in [Trainers](Trainers). |
| Fix a broken warp | Compare target zone/target warp/contact direction/transition with a nearby vanilla door or route exit. |
| Add an item pickup | Add or edit an NPC/furniture script that uses an item-giving script. Location docs can later be enriched by [Documentation Generators](Documentation-Generators). |
| Copy seasonal or visual map behavior | Prefer editing headers/map metadata, then use overworld entities only for event objects. |

## Caveats

Overworld coordinates are shown in grid-friendly terms, but the original data sometimes packs coordinates differently for rail entities. Do not switch `is rail` unless you are intentionally converting placement style.

## Related Pages

- [Headers](Headers)
- [Maps](Maps)
- [Trainers](Trainers)
- [Documentation Generators](Documentation-Generators)
