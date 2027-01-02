import { savedMapOriginals, wholeMapField, wholeMapOriginals, type WholeMapStroke } from "./mapBin";
import { NARC } from "../nds/narc";
import { readU16, writeU16 } from "../nds/binary";
import { getRomFileBytes } from "./fileSystemModel";
import { readGen5MapBin } from "./gen5MapImportFormats";
import { encodeGen5Plane } from "./gen5MapHeightGeneration";
import { packGameFreakContainer, readNitroResources, type Map3dSceneData, type Map3dTile } from "./map3dModel";
import { encodeFaceCommands, mergeBrushFaces, type BrushPart } from "./mapBrushGeometry";
import { countedAs, emptyBrushStroke, redoBrushStroke, startBrushStroke, undoBrushStroke, writeBrushStroke, writePermission, type BrushStrokeKind } from "./mapBrushStroke";
import { mapBrushContext, texturePacksFor } from "./mapGrass";
import { packGrassCommands, terrainModelLayout, writeTerrainModel, extendGrassDraws } from "./mapGrassGeometry";
import { PATHS, isGround, type PathMaterial } from "./mapPathCatalog";
import { walkOf, wholeGround } from "./mapPaths";
import { addNativeTextures, brushDestinations } from "./mapTrees";
import { ensure, materialRecords, replaceMaterialRecords } from "./nitroResourceWriter";
import { createNarcStore, type ProjectState } from "./projectStore";
import type { MatrixSeason } from "./seasonalMatrixModel";

/**
 * A blank map to paint on: one flat ground over a whole chunk, drawn as the map's own floor, walkable everywhere. The
 * terrain, water, buildings and collision that were there go; people, warps and signs belong to the zone and stay.
 */
const TOOL = "blank map", MAPS_PATH = "a/0/0/8", MAP_TEXTURES_PATH = "a/0/1/4";
/** The game's plainest outdoor chunk: a single flat shape, no buildings. Every blank map is written into it. */
const SKELETON = 103;
/** Blank maps can lie this high or low, in the game's half-tile steps. */
export const BLANK_HEIGHTS = { min: -160, max: 240, step: 8 } as const;
export type BlankStroke = WholeMapStroke<"clear">;

/** The height most of a chunk's open tiles lie at. */
export function usualHeight(collision: Uint8Array) {
  const counts = new Map<number, number>();
  for (let index = 0; index < 1024; index++) {
    const height = walkOf(collision, index, "BW2");
    if (height !== undefined && !(readU16(collision, 10 + index * 8) & 1)) counts.set(height, (counts.get(height) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

function blankModel(skeleton: Uint8Array, parts: readonly BrushPart[]) {
  // The surface takes the skeleton's own slot, anything below it a new one.
  const ordered = [...parts].reverse();
  const file = replaceMaterialRecords(skeleton, ordered.map(({ record }) => record)), layout = terrainModelLayout(file, TOOL);
  const faces = ordered.map(part => mergeBrushFaces(part.faces)), all = faces.flat(), native = layout.original;
  layout.shapes = ordered.map(({ record, shapeHeader }, i) => ({ ...layout.shapes[0], name: `base${i || ""}_${record.name}`.slice(0, 16), data: new Uint8Array(4), header: shapeHeader.slice(), list: packGrassCommands(encodeFaceCommands(faces[i], layout.scale, TOOL)) }));
  const sbc = extendGrassDraws(layout.sbc, ordered.slice(1).flatMap((_, i) => [4, i + 1, 5, i + 1]), true, TOOL);
  const total = { vertices: all.reduce((sum, face) => sum + face.length, 0), polygons: all.length, quads: all.filter(face => face.length === 4).length };
  const points = all.flat().map(v => v.position), side = (pick: (...values: number[]) => number) => [0, 1, 2].map(axis => pick(...points.map(point => point[axis])));
  return writeTerrainModel(file, layout, sbc, { vertices: total.vertices - readU16(native, 36), polygons: total.polygons - readU16(native, 38), quads: total.quads - readU16(native, 42) }, [{ min: side(Math.min), max: side(Math.max) }]);
}

/** Flat collision at one height, plain ground everywhere (grass steps on a lawn). */
function blankCollision(height: number, material: PathMaterial) {
  const out = new Uint8Array(4 + 1024 * 8);
  writeU16(out, 0, 32);
  writeU16(out, 2, 32);
  for (let index = 0; index < 1024; index++) {
    const { slope, distance, error } = encodeGen5Plane({ a: 0, b: 0, c: height / 16 } as Parameters<typeof encodeGen5Plane>[0], index, "BW2");
    ensure(error < 1 / 16, "The game has no walking height for this level.");
    writeU16(out, 4 + index * 8, slope * 4);
    writeU16(out, 6 + index * 8, distance);
    writePermission(out, index, { tileClass: material === "lawn" ? 31 : 0, flags: 0x80 });
  }
  return out;
}

/** Turn the chunks under `tiles` into blank maps of one ground, in every season. Without a height each keeps the one most of it lies at. */
export async function clearMapChunks(project: ProjectState, scene: Map3dSceneData, tiles: readonly Map3dTile[], material: PathMaterial, { height, isCurrent = () => true }: { height?: number; isCurrent?: () => boolean } = {}): Promise<BlankStroke> {
  const { result, skip } = startBrushStroke<BlankStroke>({ ...emptyBrushStroke("clear"), saved: [] });
  ensure(project.session.baseRom === "BW2", "Blank maps are available in Black 2 and White 2.");
  ensure(isGround(material), `${PATHS[material].label} is not a ground.`);
  const context = await mapBrushContext(project, scene, isCurrent, "blank map");
  ensure(isCurrent(), "The map changed. Try again.");
  const { source, rom, maps, textureId } = context, chunks = new Map<number, { season?: MatrixSeason; height: number }>();
  for (const { matrixX, matrixY } of new Map(tiles.map(tile => [`${tile.matrixX},${tile.matrixY}`, tile])).values()) {
    const [target] = brushDestinations(scene, [{ matrixX, matrixY, tileX: 0, tileY: 0 }], context, reason => skip(reason as BlankStroke["skipReasons"][number]["reason"]));
    if (!target) continue;
    // Every season of a cell lies at the same height.
    const level = height ?? usualHeight(readGen5MapBin(maps.rawFiles[target.variants[0].id]).files[1]);
    for (const { id, season } of target.variants) chunks.set(id, { season, height: level });
    result.count++;
  }
  if (!chunks.size) return result;
  const vanilla = new NARC(rom.getFileByName(MAPS_PATH)).files[SKELETON], skeleton = readGen5MapBin(vanilla);
  ensure(materialRecords(skeleton.files[0]).length === 1, "The source ROM's map 103 is not the vanilla one.");
  const store = project.narcs.map_textures ?? createNarcStore("map_textures", MAP_TEXTURES_PATH, textureId, new NARC(getRomFileBytes(project, rom, textureId)));
  const packs = [...texturePacksFor(project, context, new Set(chunks.keys()))].map(([id, season]) => {
    ensure(store.rawFiles[id], `Map texture pack ${id} is missing.`);
    return { id, season, bank: readNitroResources(store.rawFiles[id]) };
  });
  const after = new Map<number, Uint8Array>();
  for (const [id, chunk] of chunks) {
    const { parts, textures } = wholeGround(source, rom, material, chunk.height, packs);
    const bytes = packGameFreakContainer(skeleton.signature, [blankModel(skeleton.files[0], parts), blankCollision(chunk.height, material), new Uint8Array(4)]);
    result.maps.push({ id, before: maps.rawFiles[id].slice(), after: bytes, originalsBefore: project[wholeMapField]?.[id], originalsAfter: undefined });
    result.saved.push(savedMapOriginals(project, id));
    if (id === chunks.keys().next().value) for (const { id: pack, donor, binding } of textures) after.set(pack, addNativeTextures(after.get(pack) ?? store.rawFiles[pack], donor, [binding]));
  }
  for (const [id, bytes] of after) if (bytes !== store.rawFiles[id]) result.textures.push({ id, before: store.rawFiles[id].slice(), after: bytes });
  if (result.textures.length) {
    project.narcs.map_textures = store;
    project.session.fileIds.map_textures = textureId;
  }
  writeBrushStroke(project, BLANKS, result, false);
  return result;
}

const BLANKS: BrushStrokeKind<BlankStroke> = {
  originals: wholeMapField,
  thing: "blank map",
  counted: countedAs("map"),
  actions: { clear: { done: "Cleared", label: "New Blank Map" } },
  extra: wholeMapOriginals,
};
export const undoMapClear = (project: ProjectState, stroke: BlankStroke) => undoBrushStroke(project, BLANKS, stroke);
export const redoMapClear = (project: ProjectState, stroke: BlankStroke) => redoBrushStroke(project, BLANKS, stroke);
