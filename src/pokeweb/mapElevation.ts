import { NARC } from "../nds/narc";
import type { NintendoDSRom } from "../nds/rom";
import { readU16, writeU16 } from "../nds/binary";
import { getRomFileBytes, setRomFileReplacement } from "./fileSystemModel";
import { equalMapBytes, readGen5MapBin } from "./gen5MapImportFormats";
import { encodeGen5Plane } from "./gen5MapHeightGeneration";
import { extractGameFreakContainer, packGameFreakContainer, readNitroResources, type Map3dSceneData, type Map3dTile } from "./map3dModel";
import { MERGED_PIECE_PAYLOAD, nativeFaces, readBrushPieces, rootIsIdentity, writeTileBrush, type BrushKind, type BrushPart, type BrushVertex } from "./mapBrushGeometry";
import { WALKABLE, countedAs, emptyBrushStroke, redoBrushStroke, startBrushStroke, undoBrushStroke, writeBrushStroke, writePermission, type BrushFileChange, type BrushStroke, type BrushStrokeKind } from "./mapBrushStroke";
import { eraseCopiedGround, readCopiedTiles } from "./mapCopy";
import { CLIFF_ART, ELEVATIONS, ELEVATION_STYLES, ELEVATION_TOPS, type CliffMaterial, type ElevationStyle, type ElevationTop } from "./mapElevationCatalog";
import { SEA_FOOT, drawElevation, elevationReader, slopeCorners, type GroundAt, type RaisedTile } from "./mapElevationShape";
import { areasFor, mapBrushContext, texturePacksFor } from "./mapGrass";
import { PATH_MATERIALS, PATHS, isGround, type PathMaterial, type PathStyle } from "./mapPathCatalog";
import { OVERHANG, floorReader, litterCutter, nearestDonor, pathGroundArt, readPlacedPaths, redoMapPaths, strokeMapPaths, undoMapPaths, walkOf, type PathStroke } from "./mapPaths";
import { donorSeasonBanks, stampBindings } from "./mapStamps";
import { appendSrtTracks } from "./mapTextureSrt";
import { addNativeTextures, samePlane, brushDestinations, cornerHeights, snapGround, treeSite, type TreeSkipReason } from "./mapTrees";
import { stairsThrough } from "./mapSpanRecord";
import { cutGround, type GroundShapes, type HoleTile } from "./mapWater";
import { ensure } from "./nitroResourceWriter";
import { createNarcStore, type ProjectState } from "./projectStore";
import type { MatrixSeason } from "./seasonalMatrixModel";

/**
 * Raising ground: painted tiles are lifted to a level, with cliffs or grass slopes along the edge of the outline and
 * foam where it stands in the sea. The game's own terrain stays below, so erasing brings it back. Tops count as the
 * map's own ground for the other brushes.
 */
export const ELEVATION_BRUSH: BrushKind = { prefixes: { 1: "e1_", 2: "e2_" }, magic: 0x79, tool: "elevation brush" };
const SPAN_ABOVE = "This would change the ground under a staircase or bridge. Erase that first.";
const MAPS_PATH = "a/0/0/8", MAP_TEXTURES_PATH = "a/0/1/4", SRT_PATH = "a/0/6/8";
const TILE = 16, BLOCKED = { tileClass: 1, flags: 0x81 }, PLAIN = { tileClass: 0, flags: 0x80 }, LAWN = { tileClass: 31, flags: 0x80 };
/** Levels are kept in half tiles from here up. */
const LOWEST = -192, HIGHEST = LOWEST + 62 * 8;
/** The first level above the sea. */
const SEA_STEP = SEA_FOOT + TILE;
/** How far a change reaches into the shape of the tiles around it. */
const REACH = 3;

type Raw = readonly [plane: number, distance: number, tileClass: number, flags: number];
/** What a tile was before, and what it was last turned into. */
type SavedTile = { ground: number; primary: Raw; secondary?: Raw; state: string };
export type ChunkElevation = { tiles: Record<number, SavedTile>; ground?: GroundShapes };
export type MapElevationOriginals = Record<number, ChunkElevation>;
export type ElevationSkipReason = TreeSkipReason | "no-ground" | "already-high" | "too-narrow" | "has-span";
export type ElevationStroke = BrushStroke<"raise" | "lower" | "redraw", ElevationSkipReason, ChunkElevation> & {
  animations?: BrushFileChange; stillAreas?: number;
  /** Tiles whose painted paths or copied ground no longer fit, and those that ended up as level tops. */
  paved: Map3dTile[]; tops: Map3dTile[];
};
export type ElevationChoice = { style: ElevationStyle; /** Whatever lies there now when absent. */ top?: ElevationTop; /** In tiles, above where the stroke starts. */ rise: number; /** Climb a tile at a time instead of in one sheer cliff. */ stepped?: boolean };
export type ElevationOptions = { isCurrent?: () => boolean; allowBlocked?: boolean };

// ---------- Tags and collision ----------

const tagOf = (index: number, { level, style, top, sea }: RaisedTile) => index | (level - LOWEST) / 8 << 10 | ELEVATION_STYLES.indexOf(style) << 16 | ELEVATION_TOPS.indexOf(top) << 18 | (sea ? 1 << 23 : 0);
export function readRaisedTiles(file: Uint8Array) {
  const tiles = new Map<number, RaisedTile>();
  for (const { payload, member } of readBrushPieces(file, ELEVATION_BRUSH).pieces.values()) if (member === 1 && payload !== MERGED_PIECE_PAYLOAD)
    tiles.set(payload & 1023, { level: LOWEST + (payload >>> 10 & 63) * 8, style: ELEVATION_STYLES[payload >>> 16 & 3], top: ELEVATION_TOPS[payload >>> 18 & 31] ?? "rocks", sea: Boolean(payload >>> 23 & 1) });
  return tiles;
}

const readRaw = (bytes: Uint8Array, index: number): Raw => [0, 2, 4, 6].map(at => readU16(bytes, 4 + index * 8 + at)) as unknown as Raw;
const writeRaw = (bytes: Uint8Array, index: number, raw: Raw) => raw.forEach((value, i) => writeU16(bytes, 4 + index * 8 + i * 2, value));
/** The plane through a height at the tile's corner and its rise along x and z, all in units. */
const plane = (index: number, height: number, dx: number, dz: number) => {
  const x = index % 32 - 16, z = Math.floor(index / 32) - 16, a = dx / TILE, b = dz / TILE;
  return encodeGen5Plane({ a, b, c: height / TILE - a * x - b * z } as Parameters<typeof encodeGen5Plane>[0], index, "BW2");
};
/** Set a tile's walking height from its corners (north-west, north-east, south-west, south-east). Uneven ones take a record of two planes at the file's end. */
export function writeWalkingHeight(bytes: Uint8Array, index: number, [nw, ne, sw, se]: readonly number[]): Uint8Array {
  const at = 4 + index * 8;
  if (Math.abs(nw + se - ne - sw) < 0.01) {
    const { slope, distance } = plane(index, nw, ne - nw, sw - nw);
    writeU16(bytes, at, slope * 4);
    writeU16(bytes, at + 2, distance);
    return bytes;
  }
  // The game folds the tile along the diagonal whose ends differ more.
  const falling = Math.abs(nw - se) > Math.abs(ne - sw);
  const first = falling ? plane(index, nw, ne - nw, se - ne) : plane(index, nw, ne - nw, sw - nw), second = falling ? plane(index, nw, se - sw, sw - nw) : plane(index, ne + sw - se, se - sw, se - ne);
  const out = new Uint8Array(bytes.length + 8), record = (bytes.length - 8196) / 8;
  out.set(bytes);
  [first.slope * 4 + 1, second.slope, first.distance, second.distance].forEach((value, i) => writeU16(out, bytes.length + i * 2, value));
  writeU16(out, at, 2);
  writeU16(out, at + 2, record);
  return out;
}

// ---------- Donor art ----------

type Bank = ReturnType<typeof readNitroResources>;
type Assets = { parts: Record<CliffMaterial, BrushPart>; banks: Record<CliffMaterial, Record<MatrixSeason, Bank>>; foam: Uint8Array };
const stock = new WeakMap<Uint8Array, Assets>();
const MOVING = "sea_gake02";
function cliffAssets(source: Uint8Array, rom: NintendoDSRom): Assets {
  let assets = stock.get(source);
  if (assets) return assets;
  const maps = new NARC(rom.getFileByName(MAPS_PATH)).files, parts: Partial<Assets["parts"]> = {}, banks: Partial<Assets["banks"]> = {};
  const byArea = new Map<number, Record<MatrixSeason, Bank>>(), entries = Object.entries(CLIFF_ART) as [CliffMaterial, typeof CLIFF_ART[CliffMaterial]][];
  for (const [key, { texture, map, area }] of entries) {
    ensure(maps[map]?.length, "The source ROM is missing a cliff donor map.");
    const [part] = nativeFaces(extractGameFreakContainer(maps[map]).files[0], [], ELEVATION_BRUSH.tool, texture);
    ensure(part?.record.textureName === texture && part.record.paletteName, `The source ROM's cliffs (map ${map}) are not the vanilla ones.`);
    parts[key] = { record: { ...part.record, name: texture }, shapeHeader: part.shapeHeader, faces: [], ...(texture === MOVING ? { nativeName: true } : {}) };
    if (!byArea.has(area)) byArea.set(area, donorSeasonBanks(rom, "BW2", area, entries.filter(([, art]) => art.area === area).map(([, art]) => art.texture), "cliff"));
    banks[key] = byArea.get(area)!;
  }
  // The first animation file scrolls the foam, as at most of the game's coasts.
  stock.set(source, assets = { parts: parts as Assets["parts"], banks: banks as Assets["banks"], foam: new NARC(rom.getFileByName(SRT_PATH)).files[0] });
  return assets;
}

// ---------- Strokes ----------

type Chunk = { bin: ReturnType<typeof readGen5MapBin>; tiles: Map<number, RaisedTile>; before: Map<number, RaisedTile>; saved: Record<number, SavedTile>; look: ReturnType<typeof floorReader>; paved: Set<number>; /** The collision as it was before stairs and bridges. */ ground: Uint8Array; spans: Set<number> };
const keyOf = (x: number, z: number) => `${x},${z}`;

/** Raise the tiles (`choice`), or put the map's own ground back (none), in every seasonal variant of their chunks. Paths and copied ground there are left to `raiseGround` and `lowerGround`. `redraw` only draws the hills near the tiles again. */
async function strokeElevation(project: ProjectState, scene: Map3dSceneData, tiles: readonly Map3dTile[], choice: ElevationChoice | undefined, { isCurrent = () => true, allowBlocked = false }: ElevationOptions, redrawing = false): Promise<ElevationStroke> {
  const { result, skip } = startBrushStroke<ElevationStroke>({ ...emptyBrushStroke(redrawing ? "redraw" : choice ? "raise" : "lower"), paved: [], tops: [] });
  if (!tiles.length || project.session.baseRom !== "BW2") return result;
  const context = await mapBrushContext(project, scene, isCurrent, "elevation");
  ensure(isCurrent(), "The map changed during the elevation stroke. Try again.");
  const { game, source, rom, maps, textureId } = context, chunks = new Map<number, Chunk>();
  const chunk = (id: number) => {
    let entry = chunks.get(id);
    if (!entry) {
      const bin = readGen5MapBin(maps.rawFiles[id]), placed = readRaisedTiles(bin.files[0]);
      const saved: Record<number, SavedTile> = Object.fromEntries(Object.entries(project.mapElevationOriginals?.[id]?.tiles ?? {}).filter(([index]) => placed.has(Number(index))));
      let look: ReturnType<typeof floorReader> | undefined, paved: Set<number> | undefined, flat = bin.files[1];
      const under = Object.entries(project.mapSpanOriginals?.[id]?.tiles ?? {});
      if (under.some(([, { primary }]) => primary)) {
        flat = flat.slice();
        for (const [index, { primary }] of under) if (primary) writeRaw(flat, Number(index), primary);
      }
      chunks.set(id, entry = { bin, tiles: placed, before: new Map(placed), saved, ground: flat, spans: new Set(under.map(([index]) => Number(index))), get look() { return look ??= floorReader(bin.files[0]); }, get paved() { return paved ??= new Set([...readPlacedPaths(bin.files[0]).keys(), ...readCopiedTiles(bin.files[0])]); } });
    }
    return entry;
  };
  const cells = new Map<string, { id: number; season?: MatrixSeason }[] | undefined>();
  const cellIds = (matrixX: number, matrixY: number) => {
    const key = keyOf(matrixX, matrixY);
    if (!cells.has(key)) {
      const present = scene.chunks.some(entry => entry.matrixX === matrixX && entry.matrixY === matrixY);
      const variants = present ? [...brushDestinations(scene, [{ matrixX, matrixY, tileX: 0, tileY: 0 }], context, () => undefined)][0]?.variants : undefined;
      cells.set(key, variants?.every(({ id }) => maps.rawFiles[id]?.length) ? variants : undefined);
    }
    return cells.get(key);
  };
  const place = (x: number, z: number, slot = 0) => {
    const variants = cellIds(Math.floor(x / 32), Math.floor(z / 32)), id = variants && (variants[slot] ?? variants[0]).id;
    return id === undefined ? undefined : { entry: chunk(id), index: (z & 31) * 32 + (x & 31) };
  };
  const own = new Map<string, { height: number; sea: boolean } | undefined>();
  /** The map's own ground at a tile, in tiles of the whole matrix. */
  const nativeAt = (x: number, z: number, slot = 0) => {
    const key = `${x},${z},${slot}`;
    if (!own.has(key)) own.set(key, (() => {
      const spot = place(x, z, slot);
      if (!spot) return undefined;
      const { entry, index } = spot, saved = entry.saved[index], raised = entry.before.get(index);
      if (saved) return { height: saved.ground, sea: Boolean(raised?.sea) };
      if (raised) return { height: raised.sea ? raised.level - SEA_STEP : raised.level - TILE, sea: raised.sea };
      let height = walkOf(entry.ground, index, game);
      try { height ??= Math.min(...cornerHeights(entry.ground, index, game)); } catch { return undefined; }
      return { height, sea: Boolean(entry.look(index, height)?.textures.some(name => name.startsWith("sea_mizu"))) };
    })());
    return own.get(key);
  };
  /** The ground with the stroke's changes, counted from a tile. */
  const ground = (ox = 0, oz = 0, slot = 0): GroundAt => (x, z) => {
    const native = nativeAt(x + ox, z + oz, slot), spot = place(x + ox, z + oz, slot);
    return native && { ...native, raised: spot!.entry.tiles.get(spot!.index), stairs: stairsAt(x + ox, z + oz, slot) };
  };
  const through = new Map<string, ReturnType<typeof stairsThrough>>();
  const stairsAt = (x: number, z: number, slot: number) => {
    const matrixX = Math.floor(x / 32), matrixY = Math.floor(z / 32), key = `${matrixX},${matrixY},${slot}`, variants = cellIds(matrixX, matrixY);
    if (!project.mapSpanOriginals || !variants) return undefined;
    if (!through.has(key)) through.set(key, stairsThrough(project, (variants[slot] ?? variants[0]).id, matrixX, matrixY));
    return through.get(key)!.get((z & 31) * 32 + (x & 31));
  };
  const at = ground(), edited = new Set<string>();
  const set = (x: number, z: number, tile: RaisedTile | undefined) => {
    for (const { id } of cellIds(Math.floor(x / 32), Math.floor(z / 32)) ?? []) {
      const { tiles: placed } = chunk(id), index = (z & 31) * 32 + (x & 31);
      if (tile) placed.set(index, tile);
      else placed.delete(index);
    }
    edited.add(keyOf(x, z));
  };

  // What the stroke asks for.
  const spots = tiles.map(({ matrixX, matrixY, tileX, tileY }) => [matrixX * 32 + tileX, matrixY * 32 + tileY] as const), fresh = new Map<string, readonly [x: number, z: number]>();
  if (redrawing) for (const [x, z] of spots) edited.add(keyOf(x, z));
  else if (choice) {
    const start = spots.map(([x, z]) => at(x, z)).find(Boolean);
    if (!start) { skip("outside-map"); return result; }
    const from = start.raised?.level ?? start.height + (start.sea ? SEA_FOOT : 0), level = Math.round((from + choice.rise * TILE) / 8) * 8;
    ensure(level <= HIGHEST && level >= LOWEST, "That is higher than the elevation brush can go.");
    ensure(Math.abs(level - from - choice.rise * TILE) < 0.5, "The ground here lies between two of the game's height steps, so it can't be raised.");
    const { style } = choice, stepped = choice.stepped || !ELEVATIONS[style].wall;
    for (const [i, [x, z]] of spots.entries()) {
      const [target] = brushDestinations(scene, [tiles[i]], context, skip);
      if (!target || fresh.has(keyOf(x, z))) continue;
      const here = at(x, z);
      if (!here) { skip("missing-map"); continue; }
      if (target.variants.some(({ id }) => chunk(id).spans.has(target.tileIndex))) { skip("has-span"); continue; }
      let top = choice.top;
      if (!here.raised) {
        let problem: ElevationSkipReason | undefined;
        for (const [slot, { id }] of target.variants.entries()) {
          if (nativeAt(x, z, slot)?.sea) continue;
          const site = treeSite(chunk(id).bin, [target.tileIndex], game, { allowBlocked, allowSnow: true });
          if (typeof site === "string") { problem = site; break; }
        }
        if (problem) { skip(problem); continue; }
        top ??= topBelow(chunk(target.variants[0].id).look(target.tileIndex, here.height)?.textures ?? []);
      }
      if ((here.raised?.level ?? here.height) > level - (here.raised ? 0 : 2)) { skip("already-high"); continue; }
      set(x, z, { level, style, top: top ?? here.raised!.top, sea: here.raised?.sea ?? here.sea });
      fresh.set(keyOf(x, z), [x, z]);
    }
    if (stepped) climb([...fresh.values()], at, set);
  } else for (const [x, z] of spots) if (at(x, z)?.raised) {
    const spot = place(x, z)!;
    if (spot.entry.spans.has(spot.index)) { skip("has-span"); continue; }
    set(x, z, undefined); fresh.set(keyOf(x, z), [x, z]);
  }
  if (!fresh.size && !redrawing) return result;
  const asked = [...fresh.values()], near = new Map<string, readonly [number, number]>();
  for (const [x, z] of asked) for (let dz = -REACH; dz <= REACH; dz++) for (let dx = -REACH; dx <= REACH; dx++) near.set(keyOf(x + dx, z + dz), [x + dx, z + dz]);
  settle([...near.values()], at, set);
  if (choice) for (const [x, z] of asked) if (!at(x, z)?.raised) skip("too-narrow");
  result.count = asked.filter(([x, z]) => Boolean(at(x, z)?.raised) === Boolean(choice)).length;
  if (!result.count && !redrawing) return result;

  // Every chunk near a change is drawn again.
  const redraw = new Map<string, { matrixX: number; matrixY: number }>();
  for (const key of edited) {
    const [x, z] = key.split(",").map(Number);
    for (const dz of [-REACH, 0, REACH]) for (const dx of [-REACH, 0, REACH]) {
      const matrixX = Math.floor((x + dx) / 32), matrixY = Math.floor((z + dz) / 32);
      if (cellIds(matrixX, matrixY)) redraw.set(keyOf(matrixX, matrixY), { matrixX, matrixY });
    }
  }
  type Material = CliffMaterial | `${PathMaterial}:${"fill" | "glow"}`;
  const assets = cliffAssets(source, rom), drawn = new Map<number, { entry: Chunk; matrixX: number; matrixY: number; slot: number; faces: Map<Material, BrushVertex[][]>; read: ReturnType<typeof elevationReader> }>(), used = new Set<Material>();
  for (const { matrixX, matrixY } of redraw.values()) for (const [slot, { id }] of cellIds(matrixX, matrixY)!.entries()) {
    if (drawn.has(id)) continue;
    const entry = chunk(id), here = ground(matrixX * 32, matrixY * 32, slot), read = elevationReader(here), faces = new Map<Material, BrushVertex[][]>();
    const add = (material: Material, face: BrushVertex[]) => { used.add(material); const list = faces.get(material); if (list) list.push(face); else faces.set(material, [face]); };
    drawElevation(entry.tiles, read, (material, tile, face) => {
      if (material !== "ground") { add(material, face); return; }
      for (const part of ["glow", "fill"] as const) { const laid = pathGroundArt.lay(tile.top as PathMaterial, part, face); if (laid) add(`${tile.top as PathMaterial}:${part}`, laid); }
    });
    drawn.set(id, { entry, matrixX, matrixY, slot, faces, read });
  }
  const store = project.narcs.map_textures ?? createNarcStore("map_textures", MAP_TEXTURES_PATH, textureId, new NARC(getRomFileBytes(project, rom, textureId)));
  const filled = new Set([...drawn].filter(([, { entry }]) => entry.tiles.size).map(([id]) => id));
  const packs = [...texturePacksFor(project, context, filled)].map(([id, season]) => {
    ensure(store.rawFiles[id], `Map texture pack ${id} is missing.`);
    return { id, season, bytes: store.rawFiles[id], bank: readNitroResources(store.rawFiles[id]) };
  });
  const isCliff = (key: Material): key is CliffMaterial => key in CLIFF_ART;
  const bound = new Map([...used].map(key => {
    const part = isCliff(key) ? assets.parts[key] : pathGroundArt.part(source, rom, key);
    const donors = packs.map(pack => isCliff(key) ? nearestDonor(part.record, [assets.banks[key][pack.season]], pack.bank) : pathGroundArt.donor(source, rom, key, pack));
    const [{ record, binding }] = stampBindings([part.record], packs.map((pack, i) => ({ bank: pack.bank, donor: donors[i] })));
    return [key, { part: { ...part, record }, binding, donors }] as const;
  }));

  const topTiles = new Set<string>(), pavedTiles = new Set<string>();
  for (const [id, { entry, matrixX, matrixY, slot, faces, read }] of drawn) {
    const { bin, tiles: raised, before, saved } = entry;
    if (!raised.size && !before.size) continue;
    const files = bin.files.slice(), layers = bin.placements === 3 ? [1, 2] : [1];
    ensure(rootIsIdentity(files[0]), "This chunk has a transformed root node the elevation brush cannot extend.");
    for (const layer of layers) files[layer] = files[layer].slice();
    for (const index of new Set([...before.keys(), ...raised.keys()])) {
      const x = index % 32, z = Math.floor(index / 32), tile = raised.get(index), known = saved[index], name = keyOf(matrixX * 32 + x, matrixY * 32 + z);
      if (!tile) {
        ensure(!entry.spans.has(index), SPAN_ABOVE);
        if (known) for (const layer of layers) writeRaw(files[layer], index, layer === 1 ? known.primary : known.secondary ?? known.primary);
        else {
          const height = nativeAt(matrixX * 32 + x, matrixY * 32 + z, slot)!.height;
          const mirrored = bin.placements === 3 && samePlane(files[1], files[2], index, game);
          for (const layer of mirrored ? [1, 2] : [1]) {
            files[layer] = writeWalkingHeight(files[layer], index, [height, height, height, height]);
            writePermission(files[layer], index, WALKABLE);
          }
        }
        delete saved[index];
        if (entry.paved.has(index)) pavedTiles.add(name);
        continue;
      }
      const role = read.role(x, z), corners = role === "cliff" && tile.style === "slope" ? slopeCorners(x, z, read) : undefined;
      const state = `${role}:${role === "foam" ? "" : corners ?? tile.level}:${tile.top}`;
      if (role === "top") topTiles.add(name);
      if (known?.state === state) continue;
      ensure(!entry.spans.has(index), SPAN_ABOVE);
      if (entry.paved.has(index)) pavedTiles.add(name);
      saved[index] = known ? { ...known, state } : { ground: nativeAt(matrixX * 32 + x, matrixY * 32 + z, slot)!.height, primary: readRaw(files[1], index), ...(layers.length > 1 ? { secondary: readRaw(files[2], index) } : {}), state };
      for (const layer of layers) {
        if (role === "foam") writeRaw(files[layer], index, layer === 1 ? saved[index].primary : saved[index].secondary ?? saved[index].primary);
        else files[layer] = writeWalkingHeight(files[layer], index, corners ?? [tile.level, tile.level, tile.level, tile.level]);
        const steep = corners && Math.max(...corners) - Math.min(...corners) > TILE + 1;
        writePermission(files[layer], index, role === "top" ? tile.top === "rocks" ? BLOCKED : tile.top === "lawn" ? LAWN : PLAIN : corners && !steep ? LAWN : BLOCKED);
      }
    }
    const holes = (side: "tiles" | "before") => {
      const list: HoleTile[] = [];
      for (let z = -OVERHANG; z < 32 + OVERHANG; z++) for (let x = -OVERHANG; x < 32 + OVERHANG; x++) {
        const spot = place(matrixX * 32 + x, matrixY * 32 + z, slot);
        if (spot?.entry[side].has(spot.index)) list.push({ x, z, ground: nativeAt(matrixX * 32 + x, matrixY * 32 + z, slot)!.height });
      }
      return list;
    };
    const originalsBefore = project.mapElevationOriginals?.[id];
    const cleared = cutGround(files[0], holes("before"), holes("tiles"), originalsBefore?.ground, litterCutter(files[0], ELEVATION_BRUSH.tool, "Clearing the ground for this elevation"));
    const parts = [...faces].map(([key, list]): BrushPart => ({ ...bound.get(key)!.part, faces: list }));
    // Tiles whose own art lies elsewhere (foam) still need a part to carry their tag.
    const carrier = parts[0];
    files[0] = writeTileBrush(cleared.file, ELEVATION_BRUSH, carrier ? [...raised].sort(([a], [b]) => a - b).map(([index, tile], i) => ({ payload: tagOf(index, tile), parts: i ? [{ ...carrier, faces: [] }] : parts })) : []);
    const after = packGameFreakContainer(bin.signature, files);
    if (equalMapBytes(after, maps.rawFiles[id])) continue;
    result.maps.push({ id, before: maps.rawFiles[id].slice(), after, originalsBefore, originalsAfter: Object.keys(saved).length || Object.keys(cleared.shapes).length ? { tiles: saved, ground: cleared.shapes } : undefined });
  }
  const tileAt = (key: string): Map3dTile => { const [x, z] = key.split(",").map(Number); return { matrixX: Math.floor(x / 32), matrixY: Math.floor(z / 32), tileX: x & 31, tileY: z & 31 }; };
  result.paved = [...pavedTiles].map(tileAt);
  result.tops = [...topTiles].map(tileAt);

  packs.forEach(({ id, bytes }, i) => {
    let after = bytes;
    for (const { binding, donors } of bound.values()) if (binding.textureName) after = addNativeTextures(after, donors[i], [binding]);
    if (!equalMapBytes(after, bytes)) result.textures.push({ id, before: bytes.slice(), after });
  });
  if (result.textures.length) {
    project.narcs.map_textures = store;
    project.session.fileIds.map_textures = textureId;
  }
  if (used.has("foam")) {
    const id = rom.fileId(SRT_PATH), before = getRomFileBytes(project, rom, id), archive = new NARC(before), wet = new Set([...drawn].filter(([, { faces }]) => faces.has("foam")).map(([chunkId]) => chunkId));
    let changed = false;
    for (const index of new Set(areasFor(project, context, wet).map(({ area, season }) => context.areaHeader(area, season).srtAnimeIdx))) {
      if (index === 255 || !archive.files[index]?.length) { result.stillAreas = (result.stillAreas ?? 0) + 1; continue; }
      const next = appendSrtTracks(archive.files[index], assets.foam, [MOVING]);
      if (next !== archive.files[index]) { archive.files[index] = next; changed = true; }
    }
    if (changed) result.animations = { id, before: before.slice(), after: archive.save() };
  }
  if (redrawing) {
    result.count = result.maps.length;
    if (!result.count) return result;
  }
  writeBrushStroke(project, ELEVATION, result, false);
  return result;
}
/** Draw the raised ground near some tiles again, after stairs were cut into it or taken away. */
export const redrawElevation = (project: ProjectState, scene: Map3dSceneData, tiles: readonly Map3dTile[], options: ElevationOptions = {}) => strokeElevation(project, scene, tiles, undefined, options, true);

/** The ground a raised tile takes along from the floor it stands on: the same one, or grass or dirt where the brush doesn't know it. */
function topBelow(textures: readonly string[]): ElevationTop {
  const names = textures.map(key => key.split("|")[0]);
  for (const name of names) {
    const found = PATH_MATERIALS.find(material => isGround(material) && (PATHS[material].fill.texture === name || PATHS[material].fill.kin?.includes(name)));
    if (found && (ELEVATION_TOPS as readonly string[]).includes(found)) return found as ElevationTop;
  }
  return names.some(name => /^sea_mizu|grass/.test(name)) || !names.length ? "lawn" : names.some(name => /futa/.test(name)) ? "rocks" : "rock";
}

type SetTile = (x: number, z: number, tile: RaisedTile | undefined) => void;
const BESIDE = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;

/** Lower the stroke's tiles towards its edge, so it climbs one tile per tile. */
function climb(tiles: readonly (readonly [number, number])[], at: GroundAt, set: SetTile) {
  const mine = new Set(tiles.map(([x, z]) => keyOf(x, z))), levels = new Map(tiles.map(([x, z]) => [keyOf(x, z), at(x, z)!.raised!.level]));
  const beside = (x: number, z: number) => {
    const here = at(x, z);
    // Ground outside the stroke counts as it lies; the sea's edge takes the foam first.
    return !here ? Infinity : here.raised ? here.raised.level : here.height + (here.sea ? SEA_FOOT : 0);
  };
  for (let moved = true; moved;) {
    moved = false;
    for (const [x, z] of tiles) {
      const key = keyOf(x, z), level = levels.get(key)!, tile = at(x, z)!.raised!, shore = tile.sea && BESIDE.some(([dx, dz]) => { const next = at(x + dx, z + dz); return next?.sea && !next.raised; });
      const next = shore ? Math.min(level, at(x, z)!.height + SEA_FOOT) : Math.min(level, ...BESIDE.map(([dx, dz]) => (mine.has(keyOf(x + dx, z + dz)) ? levels.get(keyOf(x + dx, z + dz))! : beside(x + dx, z + dz)) + TILE));
      if (next < level) { levels.set(key, next); moved = true; }
    }
  }
  for (const [x, z] of tiles) { const { raised, height, sea } = at(x, z)!; set(x, z, { ...raised!, level: Math.max(levels.get(keyOf(x, z))!, height + (sea ? SEA_STEP : TILE)) }); }
}

/** A cliff needs ground behind it: raised tiles that aren't part of any two-by-two block of their height come down, and foam goes with the last cliff beside it. */
function settle(tiles: readonly (readonly [number, number])[], at: GroundAt, set: SetTile) {
  for (let moved = true; moved;) {
    moved = false;
    const read = elevationReader(at), drops: [number, number, RaisedTile | undefined][] = [];
    for (const [x, z] of tiles) {
      const here = at(x, z), raised = here?.raised;
      if (!raised) continue;
      if (read.role(x, z) === "foam") {
        if (!BESIDE.some(([dx, dz]) => { const role = read.role(x + dx, z + dz); return role === "cliff" || role === "top"; })) drops.push([x, z, undefined]);
        continue;
      }
      const held = (dx: number, dz: number) => { const next = at(x + dx, z + dz); return !next || (read.role(x + dx, z + dz) !== "foam" && (read.height(x + dx, z + dz) ?? raised.level) >= raised.level - 2); };
      if ([[-1, -1], [1, -1], [-1, 1], [1, 1]].some(([dx, dz]) => held(dx, 0) && held(0, dz) && held(dx, dz))) continue;
      // Down to the next step beside it, if that is still above the ground.
      const steps = BESIDE.map(([dx, dz]) => read.height(x + dx, z + dz) ?? -Infinity).filter(height => height < raised.level - 2 && height > here.height + (raised.sea ? SEA_FOOT : 0) + 2);
      drops.push([x, z, steps.length ? { ...raised, level: Math.max(...steps) } : undefined]);
    }
    for (const [x, z, tile] of drops) { set(x, z, tile); moved = true; }
  }
}

const ELEVATION: BrushStrokeKind<ElevationStroke> = {
  originals: "mapElevationOriginals",
  thing: "elevation",
  counted: countedAs("tile"),
  actions: { raise: { done: "Raised", label: "Raise Ground" }, lower: { done: "Lowered", label: "Lower Ground" }, redraw: { done: "Redrew", label: "Redraw Raised Ground" } },
  changesAssets: stroke => !!(stroke.textures.length || stroke.animations),
  extra: {
    what: "Map texture animations",
    matches(project, stroke, side) {
      if (!stroke.animations) return true;
      const current = project.fileSystem?.replacements?.[stroke.animations.id];
      return current ? equalMapBytes(current, stroke.animations[side]) : side === "before";
    },
    write(project, stroke, undo) {
      if (stroke.animations) setRomFileReplacement(project, stroke.animations.id, (undo ? stroke.animations.before : stroke.animations.after).slice());
    },
  },
};

export const undoElevation = (project: ProjectState, stroke: ElevationStroke) => undoBrushStroke(project, ELEVATION, stroke);
export const redoElevation = (project: ProjectState, stroke: ElevationStroke) => redoBrushStroke(project, ELEVATION, stroke);

type Edit = { stroke: ElevationStroke; undo: () => void; redo: () => void };
/** An elevation stroke with what lies on the ground: copied ground comes off where the shape changes, and painted paths move along with it. */
async function moveGround(project: ProjectState, scene: Map3dSceneData, tiles: readonly Map3dTile[], choice: ElevationChoice | undefined, options: ElevationOptions): Promise<Edit> {
  const { isCurrent } = options, steps: { undo: () => void; redo: () => void }[] = [];
  const undo = () => { for (const step of [...steps].reverse()) step.undo(); }, redo = () => { for (const step of steps) step.redo(); };
  const paths = (stroke: PathStroke) => { if (stroke.count) steps.push({ undo: () => undoMapPaths(project, stroke), redo: () => redoMapPaths(project, stroke) }); return stroke.count; };
  let stroke = await strokeElevation(project, scene, tiles, choice, options);
  if (!stroke.count) return { stroke, undo, redo };
  try {
    const { paved } = stroke, styles = new Map<string, { style: PathStyle; tiles: Map3dTile[]; under: boolean }>();
    if (paved.length) {
      undoBrushStroke(project, ELEVATION, stroke);
      for (const tile of paved) {
        const id = scene.chunks.find(chunk => chunk.matrixX === tile.matrixX && chunk.matrixY === tile.matrixY)!.chunkId, index = tile.tileY * 32 + tile.tileX;
        const path = readPlacedPaths(readGen5MapBin(project.narcs.maps!.rawFiles[id]).files[0]).get(index), base = project.mapPathOriginals?.[id]?.tiles[index]?.base;
        if (!path) continue;
        const layers: [PathStyle, boolean][] = [...(base ? [[{ ...base, details: false }, true] as [PathStyle, boolean]] : []), [path, false]];
        for (const [layer, under] of layers) {
          const style = { material: layer.material, border: layer.border, details: layer.details }, key = `${under}${JSON.stringify(style)}`, group = styles.get(key) ?? { style, tiles: [] as Map3dTile[], under };
          group.tiles.push(tile);
          styles.set(key, group);
        }
      }
      while (paths(await strokeMapPaths(project, scene, paved, undefined, { isCurrent })));
      const copies = await eraseCopiedGround(project, scene, paved, { isCurrent });
      if (copies.stroke.count) steps.push(copies);
      stroke = await strokeElevation(project, scene, tiles, choice, options);
    }
    const done = stroke;
    if (done.count) steps.push({ undo: () => undoBrushStroke(project, ELEVATION, done), redo: () => redoBrushStroke(project, ELEVATION, done) });
    // Back onto level ground: the new tops, or the map's own ground where the hill went.
    const level = new Set(done.tops.map(({ matrixX, matrixY, tileX, tileY }) => keyOf(matrixX * 32 + tileX, matrixY * 32 + tileY)));
    const raised = (tile: Map3dTile) => readRaisedTiles(readGen5MapBin(project.narcs.maps!.rawFiles[scene.chunks.find(chunk => chunk.matrixX === tile.matrixX && chunk.matrixY === tile.matrixY)!.chunkId]).files[0]).has(tile.tileY * 32 + tile.tileX);
    for (const { style, tiles: list } of [...styles.values()].sort((a, b) => Number(b.under) - Number(a.under))) {
      const left = list.filter(tile => level.has(keyOf(tile.matrixX * 32 + tile.tileX, tile.matrixY * 32 + tile.tileY)) || !raised(tile));
      if (left.length) paths(await strokeMapPaths(project, scene, left, style, { isCurrent, allowBlocked: true }));
    }
    paths(await strokeMapPaths(project, scene, tiles, undefined, { isCurrent, redraw: true }));
  } catch (error) { undo(); throw error; }
  return { stroke, undo, redo };
}
/** Raise the tiles above where the stroke starts, with cliffs or slopes inside its edge. */
export const raiseGround = (project: ProjectState, scene: Map3dSceneData, tiles: readonly Map3dTile[], choice: ElevationChoice, options: ElevationOptions = {}) => moveGround(project, scene, tiles, choice, options);
/** Take raised ground away again. */
export const lowerGround = (project: ProjectState, scene: Map3dSceneData, tiles: readonly Map3dTile[], options: ElevationOptions = {}) => moveGround(project, scene, tiles, undefined, options);
