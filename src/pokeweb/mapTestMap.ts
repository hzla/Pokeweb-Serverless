import { zipSync } from "fflate";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { updateHeaderField } from "./headerModel";
import { extractGameFreakContainer, loadMap3dZone, readNitroResources, type Map3dSceneData } from "./map3dModel";
import { clearMapChunks } from "./mapBlank";
import { emptyTextures } from "./mapStudioNative";
import { addNativeTextures } from "./mapTrees";
import { applyMatrixCellEdit, createMatrix, linkHeaderToMatrix, loadMatrixEditorData } from "./matrixModel";
import { ensure, materialRecords } from "./nitroResourceWriter";
import { loadActiveRomBytes } from "./persistence";
import { decodeRecord, markDirty, type ProjectState } from "./projectStore";

/**
 * One empty 32×32 lawn to try the paint tools on. It lives in a copy of the project, so nothing painted there reaches
 * the ROM: not the map, and not the texture packs that the game's own maps share.
 */
const MAPS_PATH = "a/0/0/8", SKELETON = 103;
/** The copy borrows Lostlorn Forest's header, a zone of its own with quiet scripts, and gives it the look of a common route. */
export const TEST_MAP_ZONE = 385;
const ROUTE_AREA = 38, ZONE_ROW = TEST_MAP_ZONE + 1;

/** A copy of the project whose test zone is a blank lawn, without people, warps or signs. */
export async function createTestMap(project: ProjectState): Promise<ProjectState> {
  ensure(project.session.baseRom === "BW2", "Test maps are available in Black 2 and White 2.");
  const source = project.originalRomBytes ?? await loadActiveRomBytes();
  ensure(source, "Reconnect the project's source ROM before making a test map.");
  const copy = structuredClone({ ...project, originalRomBytes: undefined, actionChangelog: undefined }) as ProjectState;
  copy.originalRomBytes = source;
  await loadMatrixEditorData(copy, { overworlds: true, seasons: true });
  ensure(copy.headers?.rows[ZONE_ROW]?.index === TEST_MAP_ZONE, `The project has no zone ${TEST_MAP_ZONE} to put a test map in.`);
  const quiet = copy.narcs.overworlds!.rawFiles.findIndex((_, id) => {
    const { raw } = decodeRecord(copy, "overworlds", id);
    return raw && ["furniture", "npc", "warp", "trigger"].every(kind => !raw[`${kind}_count`]);
  });
  ensure(quiet >= 0, "The project has no overworld without people and warps to use for a test map.");

  const maps = copy.narcs.maps!, map = maps.rawFiles.length;
  maps.rawFiles.push(new NARC(new NintendoDSRom(source, { fileData: "view" }).getFileByName(MAPS_PATH)).files[SKELETON].slice());
  maps.fileCount = maps.rawFiles.length;
  // The copy is never saved, so its new file needs no name.
  maps.filenames = undefined;
  markDirty(copy, "maps", map);
  const matrix = createMatrix(copy, 1, 1, true);
  applyMatrixCellEdit(copy, matrix, [0], { mapId: map, headerId: TEST_MAP_ZONE });
  linkHeaderToMatrix(copy, matrix, TEST_MAP_ZONE);
  for (const [field, value] of [["texture_id", ROUTE_AREA], ["overworlds_id", quiet]] as const) updateHeaderField(copy, ZONE_ROW, field, String(value));
  markDirty(copy, "headers", 0);

  const scene = await loadMap3dZone(copy, TEST_MAP_ZONE, { season: "spring" });
  const { count } = await clearMapChunks(copy, scene, [{ matrixX: 0, matrixY: 0, tileX: 0, tileY: 0 }], "lawn", { height: 0 });
  ensure(count === 1, "The test map could not be made.");
  return copy;
}

/** The loaded map as the game's own files: a map BIN with terrain, collision and buildings, and just the textures it draws with. */
export function exportMapFiles(project: ProjectState, scene: Map3dSceneData, name: string) {
  const files: Record<string, Uint8Array> = {}, pack = project.narcs.map_textures?.rawFiles[scene.textureId];
  ensure(pack, `Map texture pack ${scene.textureId} is missing.`);
  const bank = readNitroResources(pack);
  for (const [i, { chunkId }] of scene.chunks.entries()) {
    const bin = project.narcs.maps?.rawFiles[chunkId], stem = `${name}${scene.chunks.length > 1 ? `-${i + 1}` : ""}`;
    ensure(bin?.length, `Map ${chunkId} is missing.`);
    files[`${name}/${stem}.bin`] = bin.slice();
    files[`${name}/${stem}.nsbtx`] = addNativeTextures(emptyTextures(), bank, materialRecords(extractGameFreakContainer(bin).files[0]));
  }
  return { filename: `${name}.zip`, bytes: zipSync(files), files };
}
