import { concatBytes, equalBytes, readU32, writeU16 } from "../nds/binary";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { replaceRomFile } from "./fileSystemModel";
import { updateHeaderField } from "./headerModel";
import { loadProjectFromRomBytes } from "./loader";
import { parseAreaHeader } from "./map3dModel";
import { buildMapExploreTestDownloads } from "./mapExploreTest";
import { validateMapTestNativeCode } from "./mapTestRuntime";
import { applyMatrixCellEdit, createMatrix, linkHeaderToMatrix } from "./matrixModel";
import { kingdomAreas } from "./mushroomKingdom";
import { groundItemEntryForScript } from "./overworldShortcutModel";
import { installBundledPmc, stageCodeInjectionDll } from "./pmcModel";
import { markDirty } from "./projectStore";
import type { SampleMap } from "./sampleMaps";
import { MATRIX_SEASONS } from "./seasonalMatrixModel";

const incompatible = "Mushroom Kingdom needs a compatible US Black 2 revision 0 ROM.";

function animationIndex(entries: Uint8Array[], bytes: Uint8Array) {
  const existing = entries.findIndex(entry => equalBytes(entry, bytes));
  const index = existing < 0 ? entries.push(bytes) - 1 : existing;
  if (index >= 255) throw new Error(incompatible);
  return index;
}

function cameraId(entries: Uint8Array[], preset: Uint8Array) {
  const table = entries[0];
  if (table.length % 44 || preset.length !== 44) throw new Error(incompatible);
  for (let offset = 0; offset < table.length && offset < 128 * 44; offset += 44) {
    if (equalBytes(table.subarray(offset, offset + 44), preset)) return offset / 22;
  }
  if (table.length >= 128 * 44) throw new Error(incompatible);
  entries[0] = concatBytes([table, preset]);
  return table.length / 22;
}

/** No active project, file handle or save is passed to this builder. Even
 * source-backed NARC views and overlay buffers belong to this launch only. */
export async function buildMushroomKingdomTest(source: Uint8Array, files: Record<string, Uint8Array>, start: SampleMap["start"]) {
  if (String.fromCharCode(...source.subarray(12, 16)) !== "IREO" || source[30] !== 0) throw new Error(incompatible);
  if (!("zoneId" in start) || !kingdomAreas.some(a => a.zone === start.zoneId)) throw new Error("Invalid Mushroom Kingdom start.");
  const bytes = new Uint8Array(source);
  const project = await loadProjectFromRomBytes(bytes, "Mushroom Kingdom.nds", {
    selectedNarcs: ["headers", "maps", "matrix", "overworlds", "items", "scripts"],
  });
  const { maps, overworlds } = project.narcs;
  const route = project.headers?.rows[kingdomAreas[0].zone + 1];
  if (project.romHistory || project.session.baseVersion !== "B2" || !maps || !overworlds || !route) throw new Error(incompatible);
  validateMapTestNativeCode(project, bytes, { warp: false });
  const rom = new NintendoDSRom(bytes, { fileData: "view" });
  const field = rom.loadArm9Overlays([36]).get(36);
  // The three Thumb calls intercepted by the module must still be intact.
  for (const [address, word] of [[0x218187c, 0xfe2ef7ff], [0x219a458, 0xfbfef000], [0x2180038, 0xfb9ef7e6]]) {
    if (!field || readU32(field.data, address - field.ramAddress) !== word) throw new Error(incompatible);
  }
  const pickup = groundItemEntryForScript(project, 7004);
  if (pickup?.itemId !== 4 || pickup.quantity !== 1) throw new Error("This ROM has a different Poké Ball pickup script.");

  const archive = (path: string) => new NARC(rom.getFileByName(path), { fileData: "view" });
  const cameras = archive("a/0/5/9");
  // Brickbloom's vertex offsets are keyed to the original nine map IDs.
  // Keep these IDs fixed inside the disposable ROM even on extended sources.
  maps.filenames = undefined;
  for (const area of kingdomAreas) {
    const { zone, cells, name, events } = area;
    const matrix = createMatrix(project, 3, cells.length / 3, true);
    linkHeaderToMatrix(project, matrix, zone);
    cells.forEach((id, index) => {
      if (id > maps.rawFiles.length) throw new Error(incompatible);
      maps.rawFiles[id] = files[id + ".bin"];
      maps.records.delete(id);
      maps.fileCount = maps.rawFiles.length;
      markDirty(project, "maps", id);
      applyMatrixCellEdit(project, matrix, [index], { mapId: id, headerId: zone });
    });
    if (!overworlds.rawFiles[events]) throw new Error(incompatible);
    overworlds.rawFiles[events] = files[name + "/events.bin"];
    overworlds.records.delete(events);
    markDirty(project, "overworlds", events);
    const fields = {
      texture_id: 202, overworlds_id: events, encounter_id: "None", weather_id: 0, unknown_3: 65535,
      camera_id: cameraId(cameras.files, files[name + "/camera.bin"]),
      script_id: route.script_id, level_script_id: route.level_script_id, location_name_id: route.location_name_id,
      flags: route.flags, unknown_2: route.unknown_2,
      music_spring_id: route.music_spring_id, music_summer_id: route.music_summer_id,
      music_fall_id: route.music_fall_id, music_winter_id: route.music_winter_id,
    };
    for (const [field, value] of Object.entries(fields)) updateHeaderField(project, zone + 1, field, String(value));
  }
  markDirty(project, "headers", 0);
  const scroll = archive("a/0/6/8"), patterns = archive("a/0/6/9");
  const srt = animationIndex(scroll.files, files["scroll.bta"]), pat = animationIndex(patterns.files, files["patterns.bin"]);
  const areas = rom.getFileByName("a/0/1/3").slice(), textures = archive("a/0/1/4");
  for (let id = 202; id < 206; id++) {
    const a = parseAreaHeader(areas, id);
    if (a.texturesId !== id || a.buildingsId !== 50) throw new Error(incompatible);
    textures.files[id] = files["textures.btx"];
    writeU16(areas, id * 10 + 4, srt | (pat << 8));
  }
  replaceRomFile(project, rom, rom.fileId("a/0/1/3"), areas);
  for (const [path, narc] of Object.entries({ "a/0/5/9": cameras, "a/0/6/8": scroll, "a/0/6/9": patterns, "a/0/1/4": textures })) {
    replaceRomFile(project, rom, rom.fileId(path), narc.save());
  }
  await installBundledPmc(project);
  stageCodeInjectionDll(project, "Brickbloom.dll", files["Brickbloom.dll"], "patches", bytes);
  const { zoneId, tileX, tileZ, height } = start;
  const test = await buildMapExploreTestDownloads(project, { zoneId, tileX, tileZ, height, facing: "up" },
    { season: MATRIX_SEASONS[new Date().getMonth() % 4], walkThroughWalls: false });
  if (test.trigger) throw new Error("Mushroom Kingdom requires a direct start.");
  return test;
}
