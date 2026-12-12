# Following Pokémon runtime

The Following Pokémon page supports separate stock US White 2, stock US Black 2,
Italian White 2 and White2Upgrade profiles. Each has a pinned binary contract,
package and save family. Stock species are 1–649; the expansion profile supports
through 1023. Use the manifests in `src/assets/following/` for current versions.
Saves and emulator states are not interchangeable between profiles.

On US Black 2 and White 2 revision 0, **Code Injection → Minor Features/Add-ons
→ Pokémon Overworld Sprites** installs the sprite bank for map NPCs
and Hidden Grottos. Search for a species in the Overworld editor’s Sprite
picker. Grottos use the species, form and gender to look up an appearance
and retain existing field animations and encounter behavior, including the
Foongus and Amoonguss item disguise. Artwork coverage and placeholders match
the installed follower catalog. The sprite bank can be installed on its own
or shared with Following Pokémon.

For a standalone sprite bank, open **Custom overworld sprites** in the same
patch panel, select the species slot and form, and use **Import PNG**.
**Export PNG template** supplies a sheet in the expected layout. Use 32×32 or
64×64 frames in two columns (idle, step) and four rows (up, down, left, right),
with up to 15 opaque DS colors plus transparency. The import sets the ordinary
overworld art for all genders of that form, including existing grotto mappings.
Select the same species and form in the Hidden Grotto encounter slot and export
the ROM. Banks managed by Following Pokémon use its graphics editor.

To create an independent sprite, choose **Add sprite slot from PNG** in the standalone patch panel.
Leave **Hidden Grotto mapping** at **NPC only**, or select a species and form before choosing the PNG.
The Overworld editor’s Sprite picker lists the new slot by filename and numeric ID. Mapping another
slot to the same form updates its grotto appearance for all genders. Existing map NPCs keep their assigned IDs.

New installs use the base package: grounded following, L/R party selection,
dialogue, gifts, ball effects and scene guards. The optional full package adds
A+B land riding and custom Surf. This choice is locked until removal/reinstall.
Base retains retail Surf and contains no mount assets. Cycling does not reorder
the party. Full Surf prefers the selected eligible follower, then the first
non-Egg Surf user; the land selection returns afterward.

The in-game Options row toggles followers through reserved Options bit 11;
existing saves default on. Pokeweb's ROM-wide enable setting is independent.
When Autorun is also installed, this row is drawn by the shared Options rows
module (`runtime/option-rows/`) and the Options module slot holds the removed
stub; Following's install, removal and receipt checks handle both layouts.
Followers are temporary field actors and are never saved. Safe menus/dialogue
retain them; unsafe scenes, doors, battles and genuine actor conflicts recall
them. In eligible local singles, a healthy grounded follower matching party slot
1 can remain out for the native battle opening. Other formats use normal recall.

US White 2 uses the native9 movement and rendering adapters in both packages.
Walking follows recorded world and rail headings, with continuous reversals and
native camera-sector facing. Body and textured ground shadow share their rail
anchor. Shadow size follows the widest opaque artwork frame and is cached per
appearance; unsupported resources retain native sizing. Native9 supports gaps
through 20 world units and suppresses 64-pixel walking followers indoors. Updates
preserve explicitly authored gaps. Black 2, Italian White 2 and White2Upgrade use
their existing profile-specific movement and rendering adapters.

Native9 reads dialogue and gift files into size-checked game-event heap buffers
when a conversation starts. The conversation releases them on completion,
cancellation, startup failure or field teardown.

Artwork uses two columns (idle/step) and four direction rows: 64×128 sheets for
32-pixel poses or 128×256 for 64-pixel poses, transparency and at most 15 opaque
BGR555 colors per pose. Species/form/gender/shiny mapping is explicit. Walking
gaps, rider anchors, conditional dialogue and gifts are authored in the asset
workspace and exported under `following/`. Repair affected artwork through the
editor before exporting. Dialogue/gift coordinate bounds are capability-gated;
they use signed matrix-tile coordinates, inclusive edges and optional zone IDs.

The core handles native event forwarding; field/event, Options and battle-intro
modules follow their overlay lifetimes. Bounded trails, caches and archive readers
reject malformed resources. Scene admission is governed by `event-policy.json`;
retain movement, ownership, collision and native cleanup guards when changing it.
Other languages/revisions need independent contracts. Alpha status and compiled
checks do not establish complete story, visual, DSi or hardware coverage.

Build/check from the repository root:

```sh
npm run following:build -- /path/cleanwhite2.nds --publish
npm run following:build-black2 -- /path/cleanblack2.nds --publish
npm run following:build-upgrade -- /path/compatible-upgrade.nds --publish
npm run following:build-italy -- /path/italian-white2.nds --publish
npm run following:verify-core
npm run following:test
```

Italian builds require their own language/PMC inputs; use `ITALIAN_W2_ROM` and
`ITALIAN_HGSS_ROM` for the port/import tools. Native builds require ARM GNU tools,
Java/RPMTool and Python dependencies. Set `FOLLOWING_DIAGNOSTICS=1` for a local
build with scene, interaction, renderer, mount and native-shadow traces. These
builds use a separate `debug` output directory. Use `--publish` with the default
release build. Asset imports do not require recompiling the runtime. Always
cold boot a new export with its matching ordinary save. Emulator states contain
the previously loaded code. Keep existing saves intact.
