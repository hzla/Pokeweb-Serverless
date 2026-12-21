import { adaptSaveForProject } from "./itemExpansionModel";
import { readU16 } from "../nds/binary";
import { NintendoDSRom } from "../nds/rom";
import { NARC } from "../nds/narc";
import { directTestSave, type TestLocationOptions } from "./testLocation";
import { prepareBwTestMenuSkip } from "./bwTestMenuSkip";
import { installMapTestStepWarp, validatePosition, type MapCameraTestPosition } from "./mapCameraTest";
import { getTestBattleConfigForProject, loadTestBattleSave, toDesmumeDsv } from "./testBattle";
import { exportModifiedRom } from "./exportRom";
import { loadActiveRomBytes } from "./persistence";
import { installMapTestWalkRuntime, mapTestProfile, validateMapTestNativeCode } from "./mapTestRuntime";
import { prepareBw2TestBattleCodeInjection } from "./pmcModel";
import { isWaterLikePermission } from "./gen5PermissionModel";
import { gen5HeightAt } from "./gen5MapHeightGeneration";
import { readGen5MapBin } from "./gen5MapImportFormats";
import type { Map3dSceneData } from "./map3dModel";
import type { ProjectState } from "./projectStore";

export function bottomLeftMapTestTile(project: ProjectState, data: Map3dSceneData): MapCameraTestPosition {
  if (data.matrixCell) throw new Error("Assign this matrix cell to a map header before testing in game.");
  const candidates: MapCameraTestPosition[] = [];
  for (const chunk of data.chunks) {
    const per = readGen5MapBin(project.narcs.maps!.rawFiles[chunk.chunkId]).files[1];
    for (let index = 0; index < (chunk.permissions?.tiles.length ?? 0); index++) {
      const tile = chunk.permissions!.tiles[index];
      if (tile.flags & 1 || [1,18].includes(tile.tileClass) || isWaterLikePermission(tile)) continue;
      const height = gen5HeightAt(per,index,.5,.5,project.session.baseRom as "BW"|"BW2") * 16;
      candidates.push({ zoneId: data.zoneId, tileX: chunk.matrixX * 32 + index % 32, tileZ: chunk.matrixY * 32 + Math.floor(index / 32), height, facing: "up" });
    }
  }
  const position = candidates.sort((p,q) => q.tileZ-p.tileZ || p.tileX-q.tileX)[0];
  if (!position) throw new Error("This map has no dry walkable tile for the player to land on.");
  return position;
}
export type MapExploreTestOptions = TestLocationOptions & {
  /** Always-on collision bypass in the test ROM (default on). Off keeps the game's collisions, including any toggle patch the project has. */
  walkThroughWalls?: boolean;
  /** Adjust a disposable retail save before placing the player and adapting the Bag. */
  prepareSave?: (raw: Uint8Array) => Uint8Array;
};

/** Keep menu skipping, collisions and any fallback trigger confined to the test export. */
export async function buildMapExploreTestDownloads(project: ProjectState, destination: MapCameraTestPosition, { walkThroughWalls = true, prepareSave, ...options }: MapExploreTestOptions = {}) {
  mapTestProfile(project);
  validatePosition(destination);
  const source = project.originalRomBytes ?? await loadActiveRomBytes(); if (!source) throw new Error("Reconnect the source ROM before testing.");
  const temporary = structuredClone({ ...project, originalRomBytes: undefined }) as ProjectState; temporary.originalRomBytes = source;
  const baseRom = project.session.baseRom === "BW" ? "BW" : "BW2";
  const config = getTestBattleConfigForProject(temporary);
  const save = await loadTestBattleSave(config);
  if (prepareSave) save.rawSaveBytes = prepareSave(save.rawSaveBytes);
  const direct = directTestSave(save.rawSaveBytes, baseRom, destination, options);
  if (walkThroughWalls) await installMapTestWalkRuntime(temporary, source, { warp: !direct });
  else if (!direct) validateMapTestNativeCode(temporary, source, { collisions: false });
  const menuSkip = baseRom === "BW" ? prepareBwTestMenuSkip(temporary, source) : Boolean(await prepareBw2TestBattleCodeInjection(temporary));
  const romBytes = await exportModifiedRom(temporary, { preserveOriginalLength: true });
  const rom = new NintendoDSRom(romBytes,{fileData:"view"}), headers = new NARC(rom.getFileByName(config.paths.headers)).files[0];
  const format = project.formats.headers; if (!format) throw new Error("Unsupported map header layout."); let size = 0; const offsets: Record<string,number> = {};
  for (const [bytes,name] of format) { offsets[name] = size; size += bytes; }
  if (!headers || !size || (destination.zoneId + 1) * size > headers.length) throw new Error("The test destination header is missing.");
  if (direct) return { romBytes, saveBytes: toDesmumeDsv(adaptSaveForProject(project, direct)), destination, trigger: undefined, walkThroughWalls, menuSkip };
  if ((save.zoneId + 1) * size > headers.length) throw new Error("The test origin header is missing.");
  if (offsets.script_id === undefined || offsets.map_id === undefined) throw new Error("Unsupported map header layout.");
  const scriptId = readU16(headers,save.zoneId*size+offsets.script_id), eventId = readU16(headers,save.zoneId*size+offsets.map_id);
  const warp = installMapTestStepWarp(rom, config, scriptId, eventId, save, destination);
  return { ...warp, saveBytes: toDesmumeDsv(adaptSaveForProject(project, save.rawSaveBytes)), destination, walkThroughWalls, menuSkip };
}
