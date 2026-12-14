# C-Gear Buttons and Quick Actions

Open **More → C-Gear Buttons** or **Code Injection → Graphical/UI Enhancements →
C-Gear Quick Actions**. Supports checked US revision-0 Black/White and Black
2/White 2; the recognized White 2 Redux layout uses its own adapter. PMC and
required shared music support are installed automatically.

Design up to eight buttons with labels, colors, positions and read-only save-flag
visibility. Apply the design and export. The runtime is available after C-Gear
is obtained, including with wireless off. The wrench rearranges buttons. BW2's
outer rim cycles skins every 12 degrees; BW1 uses its upper-right selector and
native backgrounds. Native power/save controls retain their game-specific flow.

The catalog includes Repel, PC, Bicycle, map/Fly, Party, Bag and supported native
key-item applications. Item ownership, location/progression restrictions and
confirmation rules remain native. HM02-gated Fly uses the first non-Egg without
teaching Fly or consuming the HM. BW2-only actions include Pokenav and C-Gear
Shops; the editor filters actions for the loaded game. Designs and settings
survive project save/reopen and ROM export/reload. Configuration and runtime
installation are committed together; unknown hooks/resources are rejected.

Retail BW2 Repel stores its preference in CONFIG bit 12. Update older Autorun
installations to use CONFIG bit 13 before combining them with Repel. BW1
stores Repel in the Quick Actions layout record, and White 2 Redux uses its
existing Repel flag.

For BW2 shops, use **Items → C-Gear Shops**, apply stock, then add a SHOP button.
Uncheck **Include Pokémart** for a picker containing only custom shops. The option
is enabled by default, including in older projects. If no shop has available
stock, the picker offers Cancel.
Each shop uses Poké Dollars or one stackable bag-item currency (not Key Items or
TMs/HMs). Limits: 16 shops, 45 unique rows each, 24-character names, costs 1–999
items or 1–9,999,999 Poké Dollars. Native item IDs 1–638 are supported. Stock may
include TMs; custom prices do not alter ordinary item data. Draft stock is not
active until applied. Canonical formats are in `src/cgearButtons/document.ts`
and `src/systemShops/document.ts`.

C-Gear supports the bundled Item Expansion runtimes. In BW2, update C-Gear
Quick Actions before adding Item Expansion to an existing installation. Shop
purchases use the active Bag layout for rollback.

The Pokémart option reads the ROM's ordinary shop inventories. Applying BW2
C-Gear changes packs stocked items to the front of each ordinary mart inventory,
preserves their order, and synchronizes item counts. This includes pending edits
and newly added shop records. Items after gaps become available for sale. Invalid
item IDs and malformed records are rejected. Inventory changes commit only when
the complete installation succeeds.

Build/check with `npm run cgear:build`, `npm run cgear:verify` and
`npm run cgear:verify-rom -- /path/input.nds`; use `cgear:build-bw1` and
`cgear:verify-bw1` for BW1. Redux uses `build_redux.py`. The local
[button authoring guide](../../docs/cgear-buttons/index.html) covers native
graphics/input integration. Other revisions and arbitrary native application edits need separate bindings and gameplay checks.

Stock US BW2 uses separate UI and field-callback DLLs. The UI loads with field/C-Gear
overlays 36/79 and unloads during battle. The smaller overlay-12 companion owns
shared state and application-return callbacks so native menus can finish safely.
Update the feature to upgrade older combined installations; both DLLs install
and validate together.
