# DS Map Studio files

Open **Maps → Map editor** for map editing and native Gen 5 imports. See [supported import files](../wiki/Maps.md#import-ds-map-studio-maps-gen-5) for the differences between BW and BW2 collision data. The editor cannot open raw PDSMAP projects. Export a native model, texture bank and collision files from DS Map Studio first.

## Tileset conversion

To make a portable pack from a local tileset folder or an archive containing multiple tileset ZIPs, run `npx vite-node scripts/build-map-studio-tileset.ts <source> <external-output.zip> --name "Library name"`. The converter combines PDSTS geometry, remaps material and smart-grid references, keeps source palette metadata and namespaces texture paths. Generated packs must stay outside the application repository; they are never bundled with hosted Pokeweb.

## Compiler support

The PDSMS format and compiler modules support project round trips, smart brushes, terrain compilation and conversion of HGSS sidecars. These are library operations. They are separate from the native Gen 5 import dialog.

Replacing a populated cell isolates the chosen season from other uses of its original map. New cells are added in every season. The importer requires an existing matrix and header; use the matrix editor to resize or create layouts first.

Native models and texture resources are generated in the browser without an external SDK executable. Texture images used for insertion must currently be PNGs with power-of-two dimensions from 8 to 1024. Unsupported generated UV modes, invalid drawn UVs, unrepresentable walking surfaces, and native geometry/texture limits block insertion with a diagnostic. The compiler merges compatible coplanar faces and emits native quad strips, preserving texture periods and atlas boundaries.

HGSS sidecars are converted during insertion. Blocked tiles, grass, water, sand, directional collision and ledges receive Gen 5 classes/flags. BDHC planes use the selected game's native height vocabulary; the review reports quantization above 0.02 tiles and rejects differences above 0.26 tiles. Overlapping walking surfaces become primary and secondary PER files. An import without a lower surface removes a stale destination second PER.

BLD placements retain signed coordinates and scale. Referenced models and textures are extracted from the selected source ROM, previewed in Studio and saved in project bundles; the full ROM is not retained. Native building UIDs are allocated without replacing existing models, and resources are reused on repeated imports. Apply and Undo include the new building models, texture resources and placements.

Buildings use their static source pose. Source building animations, sound and camera sidecars, NPCs, scripts and warp destinations are not converted. Gen 4 behavior IDs without an implemented Gen 5 equivalent appear in the review, including bridge behavior and field moves. Configure those destination events/behaviors separately; importing two height layers alone does not recreate all bridge gameplay.
