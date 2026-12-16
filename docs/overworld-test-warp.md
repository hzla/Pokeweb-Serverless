# Test a Gen 5 overworld location

In the Overworld editor, choose **Play from here** and click a tile. Or select
a Permissions tile and choose **Test from here**. The game opens at that tile
with the current project edits. Pick a walkable location free of NPCs.

Black, White, Black 2 and White 2 use a temporary ROM and a copy of the matching
bundled save. The game loads the destination's terrain, buildings and events.
Direct start uses the preview season, which is spring in the Overworld editor.
The game's season rules apply on later transitions. Story progress and time of
day still determine which NPCs and events appear. Testing a location does not
advance the story.

The test buttons skip the title and main menu on supported US revision-0 games.
Black and White keep the normal boot sequence if their startup code or Continue
callbacks differ from the supported layout. Choose **Continue** if the menu appears.

## Fallback

For a map that needs a normal transition, select **Use step warp** before
launching. Press **Down** once the player appears at the bundled save location.
The 3D map and snapped camera share this option in the menu beside **Play from here**.

## Test files

Direct start writes the zone, direction and centered tile coordinates to the
special location in save block 28. The game consumes a one-time flag in block 45
(`0x966` in Black and White, `0x965` in the sequels) and rebuilds the field
objects on Continue. Both copies and their checksums are updated before any
item expansion conversion. Direct location tests leave the origin map's events
and scripts alone.

The Overworld fallback uses an Aspertia step warp with special exit `0x100`
for BW2 destinations on matrix 0. Other matrices, Black and White, and the 3D
map editor use a temporary step script. These changes stay in the test files.
