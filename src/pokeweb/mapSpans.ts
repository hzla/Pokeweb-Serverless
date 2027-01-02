import { NARC } from "../nds/narc";
import type { NintendoDSRom } from "../nds/rom";
import { readU16, writeU16 } from "../nds/binary";
import { getRomFileBytes } from "./fileSystemModel";
import { isGrassLikePermission, isWaterLikePermission } from "./gen5PermissionModel";
import { equalMapBytes, readGen5MapBin } from "./gen5MapImportFormats";
import { extractGameFreakContainer, packGameFreakContainer, readNitroResources, type Map3dSceneData, type Map3dTile } from "./map3dModel";
import { decodeFaces, isBrushShape, nativeFaces, rootIsIdentity, shapeMaterials, writeTileBrush, type BrushKind, type BrushPart, type BrushVertex } from "./mapBrushGeometry";
import { countedAs, emptyBrushStroke, permission, redoBrushStroke, startBrushStroke, undoBrushStroke, writeBrushStroke, writePermission, type BrushStroke, type BrushStrokeKind } from "./mapBrushStroke";
import { readRaisedTiles, redrawElevation, undoElevation, redoElevation, writeWalkingHeight } from "./mapElevation";
import { mapBrushContext, texturePacksFor } from "./mapGrass";
import { terrainModelLayout } from "./mapGrassGeometry";
import { clipBetween } from "./mapNativeErase";
import { nearestDonor, walkOf } from "./mapPaths";
import { SPAN_ART, type SpanMaterial } from "./mapSpanCatalog";
import { SPAN_CLEARANCE, planSpan, type SpanChoice, type SpanGround } from "./mapSpanPlan";
import { cutsCliffs, spanCorners, type ChunkSpans, type RawTile } from "./mapSpanRecord";
import { drawSpan, spanLength, spanTiles, type SpanPlan } from "./mapSpanShape";
import { donorSeasonBanks, stampBindings } from "./mapStamps";
import { addNativeTextures, brushDestinations, cornerHeights } from "./mapTrees";
import { cutGround, type GroundCutter, type HoleTile } from "./mapWater";
import { ensure, materialRecords } from "./nitroResourceWriter";
import { createNarcStore, type ProjectState } from "./projectStore";
import type { MatrixSeason } from "./seasonalMatrixModel";

/**
 * Stairs and bridges between two points. The plan (`mapSpanPlan`) finds the edges they join, the shape is drawn from
 * the game's own artwork, and the collision follows: stairs become a ramp, a low bridge replaces the ground, and a high
 * one goes on the map's second walking surface so the ground below stays usable.
 */
export const SPAN_BRUSH: BrushKind = { prefixes: { 1: "b1_", 2: "b2_" }, magic: 0x75, tool: "stairs and bridges tool" };
const MAPS_PATH = "a/0/0/8", MAP_TEXTURES_PATH = "a/0/1/4", TILE = 16, SPAN = 512;
const DECK = { tileClass: 0, flags: 0x80 };
/** Cliffs and grassy banks, which stairs go through. */
const CLIFF = /gake|yamag|ga_s/;

export type SpanStroke = BrushStroke<"build" | "erase", "outside-map", ChunkSpans> & { /** The tiles whose cliffs were opened or closed. */ cliffs: Map3dTile[] };
export type SpanOptions = { isCurrent?: () => boolean; allowBlocked?: boolean };

type Bank = ReturnType<typeof readNitroResources>;
type Assets = { parts: Record<SpanMaterial, BrushPart>; banks: Record<SpanMaterial, Record<MatrixSeason, Bank>> };
const stock = new WeakMap<Uint8Array, Assets>();
function spanAssets(source: Uint8Array, rom: NintendoDSRom): Assets {
  let assets = stock.get(source);
  if (assets) return assets;
  const maps = new NARC(rom.getFileByName(MAPS_PATH)).files, parts: Partial<Assets["parts"]> = {}, banks: Partial<Assets["banks"]> = {}, byArea = new Map<number, Record<MatrixSeason, Bank>>();
  const entries = Object.entries(SPAN_ART) as [SpanMaterial, typeof SPAN_ART[SpanMaterial]][];
  for (const [key, { texture, map, area }] of entries) {
    ensure(maps[map]?.length, "The source ROM is missing a stairs or bridge donor map.");
    const [part] = nativeFaces(extractGameFreakContainer(maps[map]).files[0], [], SPAN_BRUSH.tool, texture);
    ensure(part?.record.paletteName, `The source ROM's stairs and bridges (map ${map}) are not the vanilla ones.`);
    parts[key] = { record: { ...part.record, name: texture }, shapeHeader: part.shapeHeader, faces: [] };
    if (!byArea.has(area)) byArea.set(area, donorSeasonBanks(rom, "BW2", area, entries.filter(([, art]) => art.area === area).map(([, art]) => art.texture), "stairs and bridges"));
    banks[key] = byArea.get(area)!;
  }
  stock.set(source, assets = { parts: parts as Assets["parts"], banks: banks as Assets["banks"] });
  return assets;
}

const readRaw = (bytes: Uint8Array, index: number): RawTile => [0, 2, 4, 6].map(at => readU16(bytes, 4 + index * 8 + at)) as unknown as RawTile;
const writeRaw = (bytes: Uint8Array, index: number, raw: RawTile) => raw.forEach((value, i) => writeU16(bytes, 4 + index * 8 + i * 2, value));
const keyOf = (x: number, z: number) => `${x},${z}`;

/** The tiles of a chunk where the game's own cliffs or banks are drawn. */
function cliffTiles(modelFile: Uint8Array) {
  const layout = terrainModelLayout(modelFile, SPAN_BRUSH.tool), records = materialRecords(modelFile), { draws } = shapeMaterials(modelFile), tiles = new Set<number>();
  layout.shapes.forEach(({ name, list }, shape) => {
    if (isBrushShape(name) || !CLIFF.test(records[draws.find(draw => draw.shape === shape)?.material ?? -1]?.textureName ?? "")) return;
    for (const face of decodeFaces(list, layout.scale)) {
      const span = (axis: 0 | 1 | 2) => { const at = face.map(v => v.position[axis]); return [Math.min(...at), Math.max(...at)]; }, [[x0, x1], [y0, y1], [z0, z1]] = [span(0), span(1), span(2)];
      if (y1 - y0 < 1) continue;
      for (let z = Math.max(0, Math.floor(z0 / TILE) + 16); z <= Math.min(31, Math.floor((z1 - 0.01) / TILE) + 16); z++) for (let x = Math.max(0, Math.floor(x0 / TILE) + 16); x <= Math.min(31, Math.floor((x1 - 0.01) / TILE) + 16); x++)
        if (!tiles.has(z * 32 + x) && clipBetween(face, 0, (x - 16) * TILE, (x - 15) * TILE).some(piece => clipBetween(piece, 2, (z - 16) * TILE, (z - 15) * TILE).length)) tiles.add(z * 32 + x);
    }
  });
  return tiles;
}

/** Stairs open the cliffs they go through; level ground stays. */
function cliffCutter(modelFile: Uint8Array): GroundCutter {
  const records = materialRecords(modelFile), { draws } = shapeMaterials(modelFile), cliffs = new Set(draws.filter(({ material }) => CLIFF.test(records[material]?.textureName ?? "")).map(({ shape }) => shape));
  return {
    tool: SPAN_BRUSH.tool, what: "Opening the cliff for these stairs", touches: shape => cliffs.has(shape),
    reach(face, ground, hole) { const heights = face.map(v => v.position[1]); return Math.max(...heights) - Math.min(...heights) > 1 && Math.max(...heights) > ground - 2 ? hole : undefined; },
  };
}

type Chunk = { bin: ReturnType<typeof readGen5MapBin>; record: ChunkSpans; before: ChunkSpans; cliffs: Set<number>; raised: ReadonlyMap<number, unknown>; touched: boolean };
type Change = { from: Map3dTile; to: Map3dTile; choice: SpanChoice } | { tiles: readonly Map3dTile[] };
async function strokeSpans(project: ProjectState, scene: Map3dSceneData, change: Change, { isCurrent = () => true, allowBlocked = false }: SpanOptions): Promise<SpanStroke> {
  const { result } = startBrushStroke<SpanStroke>({ ...emptyBrushStroke("tiles" in change ? "erase" : "build"), cliffs: [] });
  if (project.session.baseRom !== "BW2" || ("tiles" in change && !project.mapSpanOriginals)) return result;
  const context = await mapBrushContext(project, scene, isCurrent, "stairs and bridges");
  ensure(isCurrent(), "The map changed. Try again.");
  const { game, source, rom, maps, textureId } = context, chunks = new Map<number, Chunk>();
  const chunk = (id: number) => {
    let entry = chunks.get(id);
    if (!entry) {
      const bin = readGen5MapBin(maps.rawFiles[id]), before = project.mapSpanOriginals?.[id] ?? { spans: {}, tiles: {} };
      let cliffs: Set<number> | undefined;
      chunks.set(id, entry = { bin, before, record: { ...before, spans: { ...before.spans }, tiles: { ...before.tiles } }, get cliffs() { return cliffs ??= cliffTiles(bin.files[0]); }, raised: readRaisedTiles(bin.files[0]), touched: false });
    }
    return entry;
  };
  const cells = new Map<string, { id: number; season?: MatrixSeason }[] | undefined>();
  const cellIds = (matrixX: number, matrixY: number) => {
    const key = keyOf(matrixX, matrixY);
    if (!cells.has(key)) {
      const present = scene.chunks.some(entry => entry.matrixX === matrixX && entry.matrixY === matrixY), variants = present ? [...brushDestinations(scene, [{ matrixX, matrixY, tileX: 0, tileY: 0 }], context, () => undefined)][0]?.variants : undefined;
      cells.set(key, variants?.every(({ id }) => maps.rawFiles[id]?.length) ? variants : undefined);
    }
    return cells.get(key);
  };
  const heightOf = (bytes: Uint8Array, index: number) => { const flat = walkOf(bytes, index, game); if (flat !== undefined) return { height: flat, level: true }; try { return { height: Math.min(...cornerHeights(bytes, index, game)), level: false }; } catch { return undefined; } };
  /** The game's own bridges, and other places with a second surface to walk on. */
  const bridged = (bin: Chunk["bin"], index: number, ground: ReturnType<typeof heightOf>) => {
    const above = bin.placements === 3 && !(permission(bin.files[2], index).flags & 1) ? heightOf(bin.files[2], index) : undefined;
    return Boolean(above && ground && Math.abs(above.height - ground.height) > 8);
  };
  const at = (x: number, z: number): SpanGround | undefined => {
    const id = cellIds(Math.floor(x / 32), Math.floor(z / 32))?.[0].id;
    if (id === undefined) return undefined;
    const entry = chunk(id), index = (z & 31) * 32 + (x & 31), tile = permission(entry.bin.files[1], index), ground = heightOf(entry.bin.files[1], index), blocked = Boolean(tile.flags & 1), raised = entry.raised.has(index);
    return ground && { ...ground, blocked, water: isWaterLikePermission(tile), grass: tile.tileClass !== 31 && isGrassLikePermission(tile), cliff: raised ? blocked || !ground.level : entry.cliffs.has(index), taken: Boolean(entry.record.tiles[index]) || bridged(entry.bin, index, ground) };
  };

  const cliffs = new Map<string, Map3dTile>(), touch = (x: number, z: number) => cliffs.set(keyOf(x, z), { matrixX: Math.floor(x / 32), matrixY: Math.floor(z / 32), tileX: x & 31, tileY: z & 31 });
  const touched = new Map<string, { matrixX: number; matrixY: number }>();
  /** The chunks a span is walked on in, and those its middle runs through, which draw it. */
  const cellsOf = (plan: SpanPlan) => {
    const found = new Map<string, { matrixX: number; matrixY: number }>(), add = (px: number, pz: number) => { const matrixX = Math.floor(px / SPAN), matrixY = Math.floor(pz / SPAN); found.set(keyOf(matrixX, matrixY), { matrixX, matrixY }); };
    for (const [x, z] of spanTiles(plan)) add(x * TILE, z * TILE);
    for (const { cell } of partsOf(plan)) add(cell.matrixX * SPAN, cell.matrixY * SPAN);
    return [...found.values()];
  };
  if ("tiles" in change) {
    const gone = new Map<string, SpanPlan>();
    for (const tile of change.tiles) for (const { id } of cellIds(tile.matrixX, tile.matrixY) ?? []) { const { record } = chunk(id), span = record.tiles[tile.tileY * 32 + tile.tileX]?.span; if (span && record.spans[span]) gone.set(span, record.spans[span]); }
    if (!gone.size) return result;
    for (const [span, plan] of gone) {
      for (const cell of cellsOf(plan)) for (const { id } of cellIds(cell.matrixX, cell.matrixY) ?? []) {
        const entry = chunk(id);
        for (const [index, tile] of Object.entries(entry.record.tiles)) if (tile.span === span) delete entry.record.tiles[Number(index)];
        delete entry.record.spans[span];
        entry.touched = true;
        touched.set(keyOf(cell.matrixX, cell.matrixY), cell);
      }
      if (cutsCliffs(plan)) for (const [x, z] of spanTiles(plan)) touch(x, z);
    }
    result.count = gone.size;
  } else {
    const global = ({ matrixX, matrixY, tileX, tileY }: Map3dTile) => [matrixX * 32 + tileX, matrixY * 32 + tileY] as const;
    const plan = planSpan(at, global(change.from), global(change.to), change.choice, allowBlocked), taken = new Set(Object.values(project.mapSpanOriginals ?? {}).flatMap(record => Object.keys(record.spans)));
    let number = 1;
    while (taken.has(String(number))) number++;
    const span = String(number);
    for (const cell of cellsOf(plan)) {
      const ids = cellIds(cell.matrixX, cell.matrixY);
      ensure(ids, "This would reach into a part of the map that isn't loaded here.");
      for (const { id } of ids) { const entry = chunk(id); entry.record.spans[span] = plan; entry.touched = true; }
      touched.set(keyOf(cell.matrixX, cell.matrixY), cell);
    }
    for (const [x, z] of spanTiles(plan)) {
      for (const { id } of cellIds(Math.floor(x / 32), Math.floor(z / 32))!) chunk(id).record.tiles[(z & 31) * 32 + (x & 31)] = { span };
      if (cutsCliffs(plan)) touch(x, z);
    }
    result.count = 1;
  }
  result.cliffs = [...cliffs.values()];

  // Collision, cliffs and drawing, chunk by chunk.
  const assets = spanAssets(source, rom), work = new Map<number, { entry: Chunk; files: Uint8Array[]; signature: string; faces: Map<SpanMaterial, BrushVertex[][]> }>(), used = new Set<SpanMaterial>();
  for (const { matrixX, matrixY } of touched.values()) for (const { id } of cellIds(matrixX, matrixY)!) {
    const entry = chunk(id), { bin, record, before } = entry;
    if (work.has(id)) continue;
    let files = bin.files.slice(), signature = bin.signature, layered = bin.placements === 3;
    ensure(rootIsIdentity(files[0]), "This chunk has a transformed root node the stairs and bridges tool cannot extend.");
    files[1] = files[1].slice();
    if (layered) files[2] = files[2].slice();
    for (const [key, tile] of Object.entries(before.tiles)) if (!record.tiles[Number(key)]) {
      if (tile.primary) writeRaw(files[1], Number(key), tile.primary);
      if (tile.secondary && layered) writeRaw(files[2], Number(key), tile.secondary);
    }
    const fresh = Object.entries(record.tiles).filter(([key]) => !before.tiles[Number(key)]).map(([key, tile]) => {
      const index = Number(key), corners = spanCorners(record.spans[tile.span], matrixX * 32 + index % 32, matrixY * 32 + Math.floor(index / 32)), ground = heightOf(files[1], index)?.height ?? 0, plan = record.spans[tile.span];
      return { index, corners, plan, span: tile.span, high: !isRamp(plan) && corners.reduce((sum, y) => sum + y, 0) / 4 - ground >= SPAN_CLEARANCE };
    });
    if (fresh.some(({ high }) => high) && !layered) {
      // A second walking surface, the same as the first except on the bridge.
      files = [files[0], files[1], files[1].slice(), ...files.slice(2)];
      signature = "GC";
      layered = true;
      record.layered = true;
    }
    for (const { index, corners, span, high } of fresh) {
      record.tiles[index] = { span, ...(high ? {} : { primary: readRaw(files[1], index) }), ...(layered ? { secondary: readRaw(files[2], index) } : {}) };
      for (const layer of high ? [2] : layered ? [1, 2] : [1]) { files[layer] = writeWalkingHeight(files[layer], index, corners); writePermission(files[layer], index, DECK); }
    }
    if (record.layered && !Object.values(record.tiles).some(({ primary }) => !primary)) {
      files = [files[0], files[1], ...files.slice(3)];
      signature = "WB";
      delete record.layered;
      for (const [key, tile] of Object.entries(record.tiles)) record.tiles[Number(key)] = { span: tile.span, ...(tile.primary ? { primary: tile.primary } : {}) };
    }
    const openings = (side: "before" | "record") => {
      const list: HoleTile[] = [];
      for (const cell of touched.values()) {
        const ox = (cell.matrixX - matrixX) * 32, oz = (cell.matrixY - matrixY) * 32, other = cellIds(cell.matrixX, cell.matrixY)![0].id === id ? entry : chunk(cellIds(cell.matrixX, cell.matrixY)![0].id);
        if (Math.abs(ox) > 32 || Math.abs(oz) > 32) continue;
        for (const [key, tile] of Object.entries(other[side].tiles)) { const plan = other[side].spans[tile.span], index = Number(key); if (plan && cutsCliffs(plan)) list.push({ x: index % 32 + ox, z: Math.floor(index / 32) + oz, ground: plan.heights[plan.heights.length - 1][1] }); }
      }
      return list;
    };
    const cut = cutGround(files[0], openings("before"), openings("record"), before.ground, cliffCutter(files[0]));
    files[0] = cut.file;
    if (Object.keys(cut.shapes).length) record.ground = cut.shapes; else delete record.ground;
    const faces = new Map<SpanMaterial, BrushVertex[][]>();
    for (const plan of Object.values(record.spans)) for (const { cell, from, to } of partsOf(plan)) if (cell.matrixX === matrixX && cell.matrixY === matrixY)
      drawSpan(plan, from, to, matrixX * SPAN + SPAN / 2, matrixY * SPAN + SPAN / 2, (material, face) => { used.add(material); faces.set(material, [...faces.get(material) ?? [], face]); });
    work.set(id, { entry, files, signature, faces });
  }

  const store = project.narcs.map_textures ?? createNarcStore("map_textures", MAP_TEXTURES_PATH, textureId, new NARC(getRomFileBytes(project, rom, textureId)));
  const packs = [...texturePacksFor(project, context, new Set([...work].filter(([, { faces }]) => faces.size).map(([id]) => id)))].map(([id, season]) => {
    ensure(store.rawFiles[id], `Map texture pack ${id} is missing.`);
    return { id, season, bytes: store.rawFiles[id], bank: readNitroResources(store.rawFiles[id]) };
  });
  const bound = new Map([...used].map(key => {
    const part = assets.parts[key], donors = packs.map(pack => nearestDonor(part.record, [assets.banks[key][pack.season]], pack.bank)), [{ record, binding }] = stampBindings([part.record], packs.map((pack, i) => ({ bank: pack.bank, donor: donors[i] })));
    return [key, { part: { ...part, record }, binding, donors }] as const;
  }));
  for (const [id, { entry, files, signature, faces }] of work) {
    const parts = [...faces].map(([key, list]): BrushPart => ({ ...bound.get(key)!.part, faces: list }));
    files[0] = writeTileBrush(files[0], SPAN_BRUSH, parts.length ? [{ payload: 1, parts }] : []);
    const after = packGameFreakContainer(signature, files), { record } = entry;
    if (equalMapBytes(after, maps.rawFiles[id]) && Object.keys(record.spans).length === Object.keys(entry.before.spans).length) continue;
    result.maps.push({ id, before: maps.rawFiles[id].slice(), after, originalsBefore: project.mapSpanOriginals?.[id], originalsAfter: Object.keys(record.spans).length || record.ground ? record : undefined });
  }
  packs.forEach(({ id, bytes }, i) => {
    let after = bytes;
    for (const { binding, donors } of bound.values()) if (binding.textureName) after = addNativeTextures(after, donors[i], [binding]);
    if (!equalMapBytes(after, bytes)) result.textures.push({ id, before: bytes.slice(), after });
  });
  if (result.textures.length) {
    project.narcs.map_textures = store;
    project.session.fileIds.map_textures = textureId;
  }
  writeBrushStroke(project, SPANS_STROKE, result, false);
  return result;
}

/** Stairs always take the ground's place: there is no room under them. */
const isRamp = (plan: SpanPlan) => plan.style.endsWith("stairs");
/** A span cut where its middle passes from one chunk into the next. */
function partsOf(plan: SpanPlan) {
  const length = spanLength(plan), cuts = [0, length];
  for (const [at, way] of [[plan.x, plan.dx], [plan.z, plan.dz]]) if (way) {
    const [a, b] = [at, at + way * length].sort((p, q) => p - q);
    for (let line = Math.ceil(a / SPAN) * SPAN; line <= b; line += SPAN) { const along = (line - at) / way; if (along > 0.01 && along < length - 0.01) cuts.push(along); }
  }
  cuts.sort((a, b) => a - b);
  return cuts.slice(1).flatMap((to, i) => {
    const from = cuts[i], mid = (from + to) / 2;
    return to - from < 0.01 ? [] : [{ from, to, cell: { matrixX: Math.floor((plan.x + plan.dx * mid - Math.abs(plan.dz) * 0.01) / SPAN), matrixY: Math.floor((plan.z + plan.dz * mid - Math.abs(plan.dx) * 0.01) / SPAN) } }];
  });
}

const SPANS_STROKE: BrushStrokeKind<SpanStroke> = {
  originals: "mapSpanOriginals",
  thing: "stairs and bridges",
  counted: countedAs("span"),
  actions: { build: { done: "Built", label: "Build Stairs or Bridge" }, erase: { done: "Erased", label: "Erase Stairs or Bridge" } },
};
type Edit = { stroke: SpanStroke; undo: () => void; redo: () => void };
/** A stroke with the painted cliffs beside it drawn again to fit. */
async function editSpans(project: ProjectState, scene: Map3dSceneData, change: Change, options: SpanOptions): Promise<Edit> {
  const stroke = await strokeSpans(project, scene, change, options);
  const undoOwn = () => undoBrushStroke(project, SPANS_STROKE, stroke);
  if (!stroke.count || !stroke.cliffs.length) return { stroke, undo: undoOwn, redo: () => redoBrushStroke(project, SPANS_STROKE, stroke) };
  try {
    const hill = await redrawElevation(project, scene, stroke.cliffs, options);
    return {
      stroke,
      undo: () => { if (hill.count) undoElevation(project, hill); undoOwn(); },
      redo: () => { redoBrushStroke(project, SPANS_STROKE, stroke); if (hill.count) redoElevation(project, hill); },
    };
  } catch (error) { undoOwn(); throw error; }
}
/** Build stairs or a bridge from one tile to another. */
export const buildSpan = (project: ProjectState, scene: Map3dSceneData, from: Map3dTile, to: Map3dTile, choice: SpanChoice, options: SpanOptions = {}) => editSpans(project, scene, { from, to, choice }, options);
/** Take away every staircase and bridge that touches the tiles. */
export const eraseSpans = (project: ProjectState, scene: Map3dSceneData, tiles: readonly Map3dTile[], options: SpanOptions = {}) => editSpans(project, scene, { tiles }, options);
