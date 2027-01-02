import { equalBytes, readU16, readU32, writeU16, writeU32 } from "../nds/binary";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { replaceRomFile } from "./fileSystemModel";
import { updateHeaderField } from "./headerModel";
import { detectSaveFormat, saveLayout } from "./itemSaveFormat";
import { loadProjectFromRomBytes } from "./loader";
import { parseAreaHeader } from "./map3dModel";
import { buildMapExploreTestDownloads } from "./mapExploreTest";
import { validateMapTestNativeCode } from "./mapTestRuntime";
import { installBundledPmc, stageCodeInjectionDll } from "./pmcModel";
import { decodeRecord, markDirty } from "./projectStore";
import type { SampleMap } from "./sampleMaps";
import { getTestBattleConfig, rawSaveBytesFromDesmumeDsv, refreshTestBattleSaveBlockChecksum, toDesmumeDsv } from "./testBattle";

const zone = 214, rail = 15, area = 202;
const incompatible = "Sky Castle needs a compatible US Black 2 revision 0 ROM.";

/** Build from the source, never the active editor state. This rail layout uses the
 * native four-cell matrix and the camera callbacks of Black 2's field overlay. */
export async function buildSkyCastleTest(source: Uint8Array, files: Record<string, Uint8Array>, start: SampleMap["start"]) {
  if (String.fromCharCode(...source.subarray(12, 16)) !== "IREO" || source[30] !== 0) throw new Error(incompatible);
  const project = await loadProjectFromRomBytes(source, "Sky Castle.nds", {
    // The temporary save needs the ROM's item pockets for expanded Bags.
    selectedNarcs: ["headers", "maps", "matrix", "overworlds", "items"],
  });
  if (project.romHistory || project.session.baseVersion !== "B2") throw new Error(incompatible);
  validateMapTestNativeCode(project, source, { warp: false });
  const rom = new NintendoDSRom(source, { fileData: "view" });
  const field = rom.loadArm9Overlays([36]).get(36);
  if (!field || readU16(project.arm9, 0x8c0e8 + 6) !== zone + (rail << 11)
    || readU32(field.data, 0x21d4d98 + 13 * 4 - field.ramAddress) !== 0x21b3591
    || readU32(field.data, 0x21d4d84 - field.ramAddress) !== 0x21b25dd
    || readU32(field.data, 0x21d4d80 - field.ramAddress) !== 0x21b2531
    || readU32(field.data, 0x21d4d98 + 18 * 4 - field.ramAddress) !== 0x21b365d) throw new Error(incompatible);
  const edit = (path: string, modify: (entries: Uint8Array[]) => void) => {
    const archive = new NARC(rom.getFileByName(path));
    modify(archive.files);
    replaceRomFile(project, rom, rom.fileId(path), archive.save());
  };
  // A standalone Sky Castle ROM can itself be the project open in Pokeweb.
  const bridge = rom.filenames.idOf("patches/SkyBridge.dll");
  const installed = bridge !== undefined && equalBytes(rom.files[bridge], files["SkyBridge.dll"]);
  await installBundledPmc(project);
  stageCodeInjectionDll(project, "SkyBridge.dll", files["SkyBridge.dll"], "patches", source);
  edit("a/0/7/8", entries => {
    entries[rail] = files["rail.bin"];
    entries[rail + 25] = files["collision.bin"];
  });
  edit("a/0/8/0", entries => {
    // Remove only this zone's long-distance fog override.
    const fogZone = readU16(entries[29], 92);
    if (readU16(entries[29], 94) !== 3 || (fogZone !== zone && !(installed && fogZone === 65535))) throw new Error(incompatible);
    writeU16(entries[29], 92, 65535);
  });
  let camera = 0;
  edit("a/0/5/9", entries => {
    const presets = entries[0];
    if (presets.length % 44) throw new Error(incompatible);
    for (camera = 0; camera < presets.length / 44; camera++) {
      if (equalBytes(presets.subarray(camera * 44, (camera + 1) * 44), files["camera.bin"])) break;
    }
    if (camera >= 128) throw new Error(incompatible);
    if (camera * 44 < presets.length) return;
    const extended = new Uint8Array(presets.length + 44);
    extended.set(presets);
    extended.set(files["camera.bin"], presets.length);
    entries[0] = extended;
  });
  const maps = project.narcs.maps;
  if (!maps || !maps.rawFiles[1064]) throw new Error(incompatible);
  for (let id = 1061; id <= 1064; id++) {
    maps.rawFiles[id] = files[id + ".bin"];
    maps.records.delete(id);
    markDirty(project, "maps", id);
  }
  const animation = (entries: Uint8Array[], data: Uint8Array) => {
    const index = entries.findIndex(entry => equalBytes(entry, data));
    return index < 0 ? entries.push(data) - 1 : index;
  };
  let srt = 0, pat = 0;
  edit("a/0/6/8", entries => { srt = animation(entries, files["scroll.bta"]); });
  edit("a/0/6/9", entries => { pat = animation(entries, files["patterns.bin"]); });
  const table = rom.getFileByName("a/0/1/3").slice();
  edit("a/0/1/4", entries => {
    for (let i = area; i < area + 4; i++) {
      if (parseAreaHeader(table, i).texturesId !== i || srt >= 255 || pat >= 255) throw new Error(incompatible);
      entries[i] = files["textures.btx"];
      writeU16(table, 10 * i + 4, srt | (pat << 8));
    }
  });
  replaceRomFile(project, rom, rom.fileId("a/0/1/3"), table);
  const quiet = project.headers?.rows[386];
  const empty = project.narcs.overworlds?.rawFiles.findIndex((_, id) => {
    const { raw } = decodeRecord(project, "overworlds", id);
    return raw && ["furniture", "npc", "warp", "trigger"].every(kind => !raw[kind + "_count"]);
  });
  if (!quiet || empty === undefined || empty < 0) throw new Error(incompatible);
  const fields = {
    level_script_id: quiet.level_script_id, script_id: quiet.script_id, overworlds_id: empty,
    texture_id: area, parent_map_id: zone, camera_id: 2 * camera, weather_id: 0,
    unknown_2: 192, unknown_3: 65535, flags: 236, encounter_id: "None",
  };
  for (const [key, value] of Object.entries(fields)) updateHeaderField(project, zone + 1, key, String(value));
  markDirty(project, "headers", 0);

  const test = await buildMapExploreTestDownloads(project, { zoneId: zone, tileX: 32, tileZ: 50, height: 0, facing: "up" },
    { season: "spring", walkThroughWalls: false });
  if (test.trigger) throw new Error("The Sky Castle rail needs a direct start.");
  return { romBytes: test.romBytes, saveBytes: skyCastleStartSave(test.saveBytes, start), menuSkip: test.menuSkip };
}

export function skyCastleStartSave(saveBytes: Uint8Array, start: SampleMap["start"]): Uint8Array {
  if (!("line" in start)) throw new Error("Sky Castle requires a rail start.");
  const raw = rawSaveBytesFromDesmumeDsv(saveBytes);
  // Map Explore has already converted the Bag, which moves the location block.
  const format = detectSaveFormat(raw, "BW2");
  if (format !== "retail" && format !== "expanded") throw new Error("Unrecognized Sky Castle test save format.");
  const layout = getTestBattleConfig("BW2").saveLayout;
  const block = saveLayout("BW2", format).blocks[28];
  // Both save copies face the selected entrance from the outer ring.
  for (const half of [0, layout.saveHalfOffset]) {
    const location = half + block.offset + 0x38;
    if (readU16(raw, location + 4) !== zone) throw new Error("The sample start could not be set.");
    writeU32(raw, location + 12, 1);
    writeU32(raw, location + 16, 0x02010000 | start.line);
    writeU32(raw, location + 20, (start.front << 16) | start.side);
    writeU32(raw, location + 24, 0);
    refreshTestBattleSaveBlockChecksum(raw, layout, half, block.offset, block.size, block.offset + block.size + 2, 28);
  }
  return toDesmumeDsv(raw);
}
