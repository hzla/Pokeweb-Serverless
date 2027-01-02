import { concatBytes, equalBytes, readU16, writeU16 } from "../nds/binary";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { replaceRomFile } from "./fileSystemModel";
import { updateHeaderField } from "./headerModel";
import { loadProjectFromRomBytes } from "./loader";
import { extractGameFreakContainer, packGameFreakContainer, parseAreaHeader, readNitroResources } from "./map3dModel";
import { buildMapExploreTestDownloads } from "./mapExploreTest";
import { addNativeTextures } from "./mapTrees";
import { applyMatrixCellEdit, createMatrix, linkHeaderToMatrix } from "./matrixModel";
import { nightCityDistricts } from "./nightCity";
import { materialRecords } from "./nitroResourceWriter";
import { assignWeatherToArea, clearWeatherCalendarSchedule, loadOverworldWeatherCalendar } from "./overworldWeatherModel";
import { markDirty } from "./projectStore";
import type { SampleMap } from "./sampleMaps";
import { MATRIX_SEASONS } from "./seasonalMatrixModel";

const incompatible = "Night City needs a compatible US Black 2 revision 0 ROM.";

// Camera records are addressed by twice their index. The two animation
// indices are bytes, with 255 reserved for an absent animation.
function cameraIndex(entries: Uint8Array[], preset: Uint8Array) {
  const table = entries[0];
  if (table.length % 44 || preset.length !== 44) throw new Error(incompatible);
  for (let i = 0; i < table.length && i < 128 * 44; i += 44) {
    if (equalBytes(table.subarray(i, i + 44), preset)) return i / 44;
  }
  if (table.length >= 128 * 44) throw new Error(incompatible);
  entries[0] = concatBytes([table, preset]);
  return table.length / 44;
}

function animationIndex(entries: Uint8Array[], data: Uint8Array) {
  const existing = entries.findIndex(member => equalBytes(member, data));
  const index = existing < 0 ? entries.push(data) - 1 : existing;
  if (index >= 255) throw new Error(incompatible);
  return index;
}

/** Assemble the two linked districts in a throwaway project. The source
 * supplies the game's scripts, NPC sprites, music and weather effects. */
export async function buildNightCityTest(source: Uint8Array, files: Record<string, Uint8Array>, start: SampleMap["start"]) {
  if (String.fromCharCode(...source.subarray(12, 16)) !== "IREO" || source[30] !== 0) throw new Error(incompatible);
  if (!("zoneId" in start) || !nightCityDistricts.some(d => d.zone === start.zoneId)) throw new Error("Invalid Night City start.");
  const project = await loadProjectFromRomBytes(source, "Night City.nds", {
    selectedNarcs: ["headers", "maps", "matrix", "overworlds", "items"],
  });
  const { maps, overworlds } = project.narcs;
  const quiet = project.headers?.rows[386];
  if (project.romHistory || project.session.baseVersion !== "B2" || !maps || !overworlds || !quiet) throw new Error(incompatible);
  const rom = new NintendoDSRom(source, { fileData: "view" });
  const archives = new Map<string, NARC>();
  function archive(path: string) {
    const existing = archives.get(path);
    if (existing) return existing.files;
    const narc = new NARC(rom.getFileByName(path), { fileData: "view" });
    archives.set(path, narc);
    return narc.files;
  }
  const areas = rom.getFileByName("a/0/1/3").slice();
  const calendar = await loadOverworldWeatherCalendar(project);
  // The models refer to local cell centers. Allocate fresh indices, even
  // when a previously exported game already contains added maps.
  maps.filenames = undefined;
  const matrices = new Map<number, number>();
  for (const { name, zone, area, events } of nightCityDistricts) {
    const rowId = zone + 1, prefix = name + "/";
    const matrix = createMatrix(project, 2, 1, true);
    matrices.set(zone, matrix);
    linkHeaderToMatrix(project, matrix, zone);
    if (!overworlds.rawFiles[events]) throw new Error(incompatible);
    overworlds.rawFiles[events] = files[prefix + "events.bin"];
    overworlds.records.delete(events);
    markDirty(project, "overworlds", events);

    const camera = cameraIndex(archive("a/0/5/9"), files[prefix + "camera.bin"]);
    const fields = {
      script_id: quiet.script_id, level_script_id: quiet.level_script_id, location_name_id: quiet.location_name_id,
      music_spring_id: quiet.music_spring_id, music_summer_id: quiet.music_summer_id,
      music_fall_id: quiet.music_fall_id, music_winter_id: quiet.music_winter_id,
      flags: quiet.flags, unknown_2: quiet.unknown_2, unknown_3: 65535, encounter_id: "None",
      overworlds_id: events, texture_id: area, weather_id: 0, camera_id: camera * 2,
    };
    for (const [field, value] of Object.entries(fields)) updateHeaderField(project, rowId, field, String(value));
    assignWeatherToArea(project, rowId, 2);
    if (calendar.zones.has(zone)) clearWeatherCalendarSchedule(project, calendar, zone);
  }
  markDirty(project, "headers", 0);

  // Allocate cells and their animation resources in north-to-south order.
  for (const { name, zone, area, cells, buildings } of [...nightCityDistricts].reverse()) {
    const prefix = name + "/";
    cells.forEach((id, index) => {
      const mapId = maps.rawFiles.push(files[id + ".bin"]) - 1;
      maps.fileCount = maps.rawFiles.length;
      markDirty(project, "maps", mapId);
      applyMatrixCellEdit(project, matrices.get(zone)!, [index], { mapId, headerId: zone });
    });
    const srt = animationIndex(archive("a/0/6/8"), files[prefix + "scroll.bta"]);
    const patterns = files[prefix + "patterns.bin"];
    const pat = patterns ? animationIndex(archive("a/0/6/9"), patterns) : 255;
    for (let id = area; id < area + 4; id++) {
      const original = parseAreaHeader(areas, id);
      if (original.texturesId !== id || original.buildingsId !== buildings) throw new Error(incompatible);
      archive("a/0/1/4")[id] = files[prefix + "textures.btx"];
      writeU16(areas, id * 10 + 4, srt | (pat << 8));
    }
  }
  replaceRomFile(project, rom, rom.fileId("a/0/1/3"), areas);

  // Add just the moving truck to the market's paired metadata/model bank.
  const bank = nightCityDistricts[0].buildings;
  const objects = archive("a/2/2/5"), textures = archive("a/1/7/4");
  const bundle = extractGameFreakContainer(objects[bank]), half = bundle.files.length / 2;
  if (!Number.isInteger(half)) throw new Error(incompatible);
  const meta = files["truck/object.bin"], model = files["truck/model.nsbmd"];
  const records = bundle.files.slice(0, half), models = bundle.files.slice(half);
  const existing = records.findIndex(record => readU16(record, 0) === readU16(meta, 0));
  if (existing >= 0) {
    records[existing] = meta;
    models[existing] = model;
  } else {
    records.push(meta);
    models.push(model);
  }
  objects[bank] = packGameFreakContainer(bundle.signature, [...records, ...models]);
  textures[bank] = addNativeTextures(textures[bank], readNitroResources(files["truck/textures.btx"]), materialRecords(model));
  if (objects[bank].length > 223356 || textures[bank].length + files["market/textures.btx"].length > 200884) throw new Error(incompatible);
  for (const [path, narc] of archives) replaceRomFile(project, rom, rom.fileId(path), narc.save());

  const { zoneId, tileX, tileZ, height } = start;
  const test = await buildMapExploreTestDownloads(project, { zoneId, tileX, tileZ, height, facing: "up" },
    { season: MATRIX_SEASONS[new Date().getMonth() % 4], walkThroughWalls: false });
  if (test.trigger) throw new Error("Night City requires a direct start.");
  return test;
}
