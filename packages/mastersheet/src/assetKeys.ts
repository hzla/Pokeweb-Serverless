import type { MastersheetBundle } from "./bundle";
import { normalizeName } from "./names";

/**
 * Every image the viewer shows has a fixed key, which doubles as its file name in a static export:
 *   pokemon/<species>-<form>.png   front sprite
 *   icons/<species>-<form>.png     party icon
 *   items/<id>.png                 bag icon
 *   items/tm-<type>.png            TM disc in a type's colour
 *   trainers/<class>.png           battle sprite
 *   maps/zone-<id>.webp            top-down map
 *   scenes/trainer-<id>.webp       trainer standing on the map
 *   types/<type>.png               the game's type icon (32 × 16), by type index
 *   categories/<n>.png             the game's move category icon: 0 Status, 1 Physical, 2 Special
 *   ui/dex-tab.png                 the field menu's Pokédex icon, mirrored, for the dex tab
 *   ui/settings-tab.png            a cog in the field menu's style, for the settings tab (settingsCog.ts)
 *   ui/edit-tab.png                a pencil in the same style, for the editor's tab (editPencil.ts)
 *   ui/mark-new.png, mark-changed.png  the red NEW! and CHANGED! for what a hack added or changed (hackMarks.ts)
 *   ui/leader-<n>.png              Gym Leader n's portrait from the badge case (BW2), for the split headers
 *   ui/move-<type>-<l|m|r>.png     a move button's frame by type index ("none" for an empty slot): left end, a 3 px
 *                                  tile of the middle, right end (moveFrames.ts, BW2)
 *   fonts/gen5-<text|small>[-bold].ttf  the game's two fonts, regular and bold (gameFonts.ts)
 *
 * The live provider draws them from the ROM. Map and scene renders are kept in IndexedDB between visits when the
 * viewer opened a ROM file (keyed by the ROM's SHA-256); sprites are quick and stay in memory. An image a provider
 * can't make is left out: the viewer shows what it shows without it (a plain move frame, its own font).
 */
export type AssetKey = string;

/** What a hack did to a move, ability or item, for its red mark. */
export type HackMark = "new" | "changed";

/** Where the viewer gets its images: the ROM in Pokeweb (assets.ts), files next to the bundle elsewhere. */
export interface AssetProvider {
  url(key: AssetKey): Promise<string>;
  /** The URL when it is ready already, so a redrawn page shows images it had without waiting a frame. */
  peek?(key: AssetKey): string | undefined;
}

export type MoveFramePart = "l" | "m" | "r";

export const assetKeys = {
  pokemon: (species: number, form: number) => `pokemon/${species}-${form}.png`,
  icon: (species: number, form: number) => `icons/${species}-${form}.png`,
  item: (id: number) => `items/${id}.png`,
  tm: (type: string) => `items/tm-${type.toLowerCase()}.png`,
  trainer: (classId: number) => `trainers/${classId}.png`,
  map: (zoneId: number) => `maps/zone-${zoneId}.webp`,
  scene: (trainerId: number) => `scenes/trainer-${trainerId}.webp`,
  type: (typeIndex: number) => `types/${typeIndex}.png`,
  category: (index: number) => `categories/${index}.png`,
  dexTab: "ui/dex-tab.png",
  settingsTab: "ui/settings-tab.png",
  editTab: "ui/edit-tab.png",
  mark: (mark: HackMark) => `ui/mark-${mark}.png`,
  leader: (index: number) => `ui/leader-${index}.png`,
  moveFrame: (type: number | "none", part: MoveFramePart) => `ui/move-${type}-${part}.png`,
};

export const MOVE_FRAME_PARTS: MoveFramePart[] = ["l", "m", "r"];

/**
 * The game's fonts as the viewer installs them. One glyph pixel is one CSS pixel at 16px. Each font has a bold made
 * the way pixel fonts usually are, by thickening every stroke a pixel to the right; weights up to 650 use the regular.
 */
export const GAME_FONTS = [
  { key: "fonts/gen5-text.ttf", file: 0, bold: false, family: "Gen5 Text", weight: "100 650" },
  { key: "fonts/gen5-text-bold.ttf", file: 0, bold: true, family: "Gen5 Text", weight: "651 1000" },
  { key: "fonts/gen5-small.ttf", file: 1, bold: false, family: "Gen5 Small", weight: "100 650" },
  { key: "fonts/gen5-small-bold.ttf", file: 1, bold: true, family: "Gen5 Small", weight: "651 1000" },
] as const;

/** The map beside a wild Pokémon table, showing where it applies: the table's zone named like the page, else its first zone. */
export function encounterMapZone<Zone extends { zoneId: number; name: string }>(zones: Zone[], pageTitle: string): Zone | undefined {
  const title = normalizeName(pageTitle);
  return zones.find((zone) => normalizeName(zone.name) === title) ?? zones[0];
}

/**
 * Every image the viewer can ask for with this bundle, by asset key: what an export has to draw. Follows what the
 * viewer shows: front sprites and icons for every Pokémon, item icons, a trainer's scene when it stands on a map and
 * its class sprite otherwise, each wild table's map (the zone named like its page on the sheet), and the UI images.
 */
export function mastersheetBundleAssetKeys(bundle: MastersheetBundle): string[] {
  const keys = new Set<string>();

  for (const mon of Object.values(bundle.pokemon)) {
    keys.add(assetKeys.pokemon(mon.species, mon.form));
    keys.add(assetKeys.icon(mon.species, mon.form));
  }
  for (const id of Object.keys(bundle.items)) keys.add(assetKeys.item(Number(id)));
  // A form without a record of its own is only named where it's used: in parties, wild slots, and gifts.
  for (const trainer of Object.values(bundle.trainers)) {
    for (const mon of trainer.party) keys.add(assetKeys.pokemon(mon.species, mon.form));
    keys.add(trainer.placements.length ? assetKeys.scene(trainer.id) : assetKeys.trainer(trainer.classId));
  }
  for (const table of Object.values(bundle.encounters)) {
    if (table.zones[0]) keys.add(assetKeys.map(table.zones[0].zoneId));
    for (const group of table.groups) for (const slot of group.slots) keys.add(assetKeys.icon(slot.species, slot.form));
  }
  for (const page of bundle.sheet.pages) {
    for (const block of page.blocks) {
      if (block.kind === "encounter") {
        const zone = encounterMapZone(bundle.encounters[block.tableId]?.zones ?? [], page.title);
        if (zone) keys.add(assetKeys.map(zone.zoneId));
      }
      if (block.kind === "gifts") {
        for (const entry of block.entries) {
          const mon = entry.personalId === undefined ? undefined : bundle.pokemon[entry.personalId];
          if (mon && entry.form !== undefined) keys.add(assetKeys.pokemon(mon.species, entry.form));
        }
      }
      if (block.kind === "items") {
        for (const entry of block.entries) {
          if (entry.tmType) keys.add(assetKeys.tm(entry.tmType));
          else if (entry.itemId !== undefined) keys.add(assetKeys.item(entry.itemId));
        }
      }
    }
  }
  for (const type of bundle.types) keys.add(assetKeys.type(type.id));
  for (const category of [0, 1, 2]) keys.add(assetKeys.category(category));
  for (const split of bundle.sheet.splits) if (split.leader !== undefined) keys.add(assetKeys.leader(split.leader));
  keys.add(assetKeys.dexTab);
  keys.add(assetKeys.settingsTab);
  keys.add(assetKeys.mark("new"));
  keys.add(assetKeys.mark("changed"));
  for (const type of ["none" as const, ...bundle.types.map((entry) => entry.id)]) {
    for (const part of MOVE_FRAME_PARTS) keys.add(assetKeys.moveFrame(type, part));
  }
  for (const font of GAME_FONTS) keys.add(font.key);
  return [...keys];
}
