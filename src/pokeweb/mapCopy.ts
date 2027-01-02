import { underSpan } from "./mapSpanRecord";
import { NARC } from "../nds/narc";
import { readU16, readU32 } from "../nds/binary";
import { getRomFileBytes } from "./fileSystemModel";
import { equalMapBytes, readGen5MapBin } from "./gen5MapImportFormats";
import { decodeTexture, packGameFreakContainer, readNitroResources, type Map3dSceneData, type Map3dTile } from "./map3dModel";
import { MERGED_PIECE_PAYLOAD, decodeFaces, evaluate, mapping, type Affine, isBrushShape, isCopiedGround, isRaisedGround, readBrushPieces, rootIsIdentity, shapeMaterials, writeTileBrush, type BrushKind, type BrushPart, type BrushVertex } from "./mapBrushGeometry";
import { WALKABLE, countedAs, emptyBrushStroke, permission, redoBrushStroke, startBrushStroke, undoBrushStroke, writeBrushStroke, writePermission, type BrushSkip, type BrushStroke, type BrushStrokeKind } from "./mapBrushStroke";
import { mapBrushContext, texturePacksFor } from "./mapGrass";
import { terrainModelLayout } from "./mapGrassGeometry";
import { clipBetween, clipInside, cutRect } from "./mapNativeErase";
import { OVERHANG, floorReader, litterCutter, readPlacedPaths, redoMapPaths, strokeMapPaths, undoMapPaths, walkOf, type PathStroke } from "./mapPaths";
import { stampBindings } from "./mapStamps";
import { addNativeTextures, samePlane, brushDestinations, treeSite, type NativeTextureBinding, type TreeSkipReason } from "./mapTrees";
import { cutGround, type GroundCutter, type GroundShapes, type HoleTile } from "./mapWater";
import { ensure, materialRecords, type NativeMaterialRecord } from "./nitroResourceWriter";
import { createNarcStore, type ProjectState } from "./projectStore";
import { MATRIX_SEASONS, type MatrixSeason } from "./seasonalMatrixModel";

/**
 * Copying level ground: the drawn floor of some tiles, with whatever lies flat on it, is picked up and laid down
 * elsewhere. Copies lie a hair above the ground they cover, which stays as it is, so erasing one brings it back. The
 * path brush treats them as the map's own ground: paths go over them, and a copied street joins a painted one.
 *
 * The geometry itself is the record of what is copied: every stroke cuts its tiles out of the copied faces, adds the
 * new ones and merges them again.
 */
export const COPY_BRUSH: BrushKind = { prefixes: { 1: "c1_", 2: "c2_" }, magic: 0x76, tool: "copy tool" };
const TILE = 16, SPAN = 512;
const MAP_TEXTURES_PATH = "a/0/1/4";
/** Copies above the ground below them, and ground with gaps above the copied ground that shows through it. Painted paths start half a unit up. */
export const COPY_LIFT = 0.25, COPY_LIFT_OPEN = 0.375;
/** From the walking height, what counts as the floor (painted paths are up to 1.25 above it), and how far up things still lie flat on it. */
const FLOOR_ABOVE = 1.4, FLOOR_BELOW = 4, FLAT_ABOVE = 8;
/** How high the game lays rocks and stains above the floor, at least. */
const DETAIL = 1.5;
const SHADOW = /kage|hikari/;

type Bank = ReturnType<typeof readNitroResources>;
type Point = readonly [x: number, z: number];
/** Part of a copied tile's floor. `runs` says along which axes the game carries the same texture on into the next tile. */
type CopiedFace = { material: string; corners: Point[]; u: Affine; v: Affine; height: number; look: Pick<BrushVertex, "color" | "normal" | "normalLast">; runs: readonly [x: boolean, z: boolean] };
type CopiedMaterial = { record: NativeMaterialRecord; shapeHeader: Uint8Array };
type Gen5Tile = ReturnType<typeof permission>;
type CopiedVariant = { season?: MatrixSeason; faces: CopiedFace[]; collision: Gen5Tile };
/** One copied tile: where it is in the copied shape, where it came from, and its floor in each seasonal variant of the chunk. */
export type CopiedTile = { dx: number; dz: number; from: Map3dTile; variants: CopiedVariant[] };
export type GroundCopy = {
  /** The copied shape's bounds, in tiles. */
  width: number;
  depth: number;
  tiles: CopiedTile[];
  materials: Map<string, CopiedMaterial>;
  /** The source area's texture packs, by season. */
  packs: Partial<Record<MatrixSeason, { id: number; bytes: Uint8Array }>>;
};
export type CopySkipReason = TreeSkipReason | "no-ground";

const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
const materialKey = ({ textureName, paletteName, bytes }: NativeMaterialRecord) => `${textureName}|${paletteName}|${hex(bytes)}`;
/** How far a material's texture can shift without looking different, per axis; nothing where the game doesn't repeat it. */
function periodOf({ bytes }: NativeMaterialRecord): [number | undefined, number | undefined] {
  const flags = readU16(bytes, 22);
  return [flags & 1 ? readU16(bytes, 32) * (flags & 4 ? 2 : 1) || undefined : undefined, flags & 2 ? readU16(bytes, 34) * (flags & 8 ? 2 : 1) || undefined : undefined];
}
const apart = (a: number, b: number, period: number | undefined) => { const d = a - b; return Math.abs(period ? d - Math.round(d / period) * period : d); };

const corners = (face: readonly BrushVertex[]): Point[] => face.map(({ position: [x, , z] }) => [x, z]);
const areaOf = (points: readonly Point[]) => Math.abs(points.reduce((sum, [x, z], i) => { const [nx, nz] = points[(i + 1) % points.length]; return sum + x * nz - nx * z; }, 0)) / 2;
function covers(points: readonly Point[], x: number, z: number) {
  let side = 0;
  return points.every(([ax, az], i) => {
    const [bx, bz] = points[(i + 1) % points.length], turn = (bx - ax) * (z - az) - (bz - az) * (x - ax);
    if (Math.abs(turn) < 1e-3) return true;
    side ||= Math.sign(turn);
    return Math.sign(turn) === side;
  });
}
/** What is left of a flat face outside a convex one. */
function without(face: BrushVertex[], hole: readonly Point[]): BrushVertex[][] {
  if (!clipInside(face, hole).length) return [face];
  const turn = hole.reduce((sum, [x, z], i) => { const [nx, nz] = hole[(i + 1) % hole.length]; return sum + x * nz - nx * z; }, 0) < 0 ? -1 : 1, far = 4 * SPAN;
  const out: BrushVertex[][] = [];
  let rest = [face];
  hole.forEach(([x0, z0], i) => {
    const [x1, z1] = hole[(i + 1) % hole.length], length = Math.hypot(x1 - x0, z1 - z0);
    if (length < 1e-3) return;
    // The half-planes on either side of this edge, as very large squares.
    const [dx, dz] = [(x1 - x0) / length * far, (z1 - z0) / length * far], [nx, nz] = [-dz * turn, dx * turn];
    const half = (sign: 1 | -1): Point[] => [[x0 - dx, z0 - dz], [x0 + dx, z0 + dz], [x0 + dx + nx * sign, z0 + dz + nz * sign], [x0 - dx + nx * sign, z0 - dz + nz * sign]];
    out.push(...rest.flatMap(piece => clipInside(piece, half(-1))));
    rest = rest.flatMap(piece => clipInside(piece, half(1)));
  });
  return out.filter(piece => areaOf(corners(piece)) > 0.05);
}

// ---------- Copying ----------

const spot = ({ position }: BrushVertex) => position.map(value => Math.round(value * 16)).join();
/** Where the sloped faces of a chunk have their corners: a level face touching one is the top of an object, not something flat on the ground. */
function solidSpots({ shapes, scale }: ReturnType<typeof terrainModelLayout>) {
  return new Set(shapes.flatMap(({ name, list }) => isBrushShape(name) ? [] : decodeFaces(list, scale).filter(face => !isLevel(face)).flatMap(face => face.map(spot))));
}
const isLevel = (face: readonly BrushVertex[]) => { const heights = face.map(v => v.position[1]); return Math.max(...heights) - Math.min(...heights) <= 0.5; };
const isShade = (record: NativeMaterialRecord | undefined) => !record || SHADOW.test(record.textureName ?? "") || (readU32(record.bytes, 12) >>> 16 & 31) < 31;

type FlatFace = { face: BrushVertex[]; material: string; y: number; open: boolean; solid: boolean; u: Affine; v: Affine; shape: Point[] };
/** The flat faces of a chunk's ground: its own, painted paths and earlier copies, but not trees, fences, water or shadows. */
function groundFaces(modelFile: Uint8Array, bank: Bank, materials: Map<string, CopiedMaterial>) {
  const layout = terrainModelLayout(modelFile, COPY_BRUSH.tool), records = materialRecords(modelFile), { draws } = shapeMaterials(modelFile);
  const looks = new Map<string, "solid" | "open" | "shadow">();
  /** Whether a texture is solid, has gaps, or is a see-through shade. */
  const lookOf = (record: NativeMaterialRecord) => {
    if (isShade(record)) return "shadow";
    const key = `${record.textureName}|${record.paletteName}`;
    let look = looks.get(key);
    if (!look) {
      const texture = bank.textures.find(entry => entry.name === record.textureName), image = texture && decodeTexture(texture, bank.palettes.find(entry => entry.name === record.paletteName));
      let clear = 0, dim = 0;
      if (image) for (let i = 3; i < image.rgba.length; i += 4) { if (!image.rgba[i]) clear++; else if (image.rgba[i] < 250) dim++; }
      looks.set(key, look = dim > (image?.rgba.length ?? 0) / 40 ? "shadow" : clear ? "open" : "solid");
    }
    return look;
  };
  const faces: FlatFace[] = [], solid = solidSpots(layout);
  layout.shapes.forEach(({ name, header, list }, shape) => {
    const painted = isBrushShape(name);
    if (painted && !isCopiedGround(name) && !isRaisedGround(name) && !/^r[12]_/.test(name)) return;
    const native = records[draws.find(draw => draw.shape === shape)?.material ?? -1];
    if (!native?.textureName) return;
    const look = lookOf(native);
    if (look === "shadow") return;
    const record = painted ? { ...native, name: native.name.slice(3) } : native, material = materialKey(record);
    for (const face of decodeFaces(list, layout.scale)) {
      if (!isLevel(face)) continue;
      const y = Math.max(...face.map(v => v.position[1]));
      // A stretched face is drawn as two triangles, each evenly mapped.
      const even = mapping(face), parts = even ? [{ face, ...even }] : face.slice(2).flatMap((_, i) => { const triangle = [face[0], face[i + 1], face[i + 2]], map = mapping(triangle); return map ? [{ face: triangle, ...map }] : []; });
      for (const part of parts) faces.push({ ...part, material, y, open: look === "open", solid: face.some(v => solid.has(spot(v))), shape: corners(part.face) });
      if (parts.length && !materials.has(material)) materials.set(material, { record: { ...record, bytes: record.bytes.slice() }, shapeHeader: header.slice() });
    }
  });
  return faces;
}

const reachesOut = (points: readonly Point[]) => points.some(([x, z]) => Math.max(Math.abs(x), Math.abs(z)) > SPAN / 2 + 1);
/** Another chunk's floor hanging over this one, `ox` and `oz` units away, in this chunk's coordinates. */
function overhanging(faces: readonly FlatFace[], ox: number, oz: number): FlatFace[] {
  const move = ([a, b, c]: Affine): Affine => [a, b, c - a * ox - b * oz];
  return faces.filter(({ shape }) => reachesOut(shape)).map(entry => ({
    ...entry, u: move(entry.u), v: move(entry.v), shape: entry.shape.map(([x, z]): Point => [x + ox, z + oz]),
    face: entry.face.map(vertex => ({ ...vertex, position: [vertex.position[0] + ox, vertex.position[1], vertex.position[2] + oz] as BrushVertex["position"] })),
  })).filter(({ shape }) => [0, 1].every(axis => Math.max(...shape.map(p => p[axis])) > -SPAN / 2 && Math.min(...shape.map(p => p[axis])) < SPAN / 2));
}
/** The chunks around a matrix cell in the same season, with how far away they are. */
function around(scene: Map3dSceneData, context: Awaited<ReturnType<typeof mapBrushContext>>, matrixX: number, matrixY: number, season: MatrixSeason | undefined) {
  return [-1, 0, 1].flatMap(dz => [-1, 0, 1].flatMap(dx => {
    const cell = { matrixX: matrixX + dx, matrixY: matrixY + dz, tileX: 0, tileY: 0 };
    if ((!dx && !dz) || !scene.chunks.some(chunk => chunk.matrixX === cell.matrixX && chunk.matrixY === cell.matrixY)) return [];
    const variants = [...brushDestinations(scene, [cell], context, () => undefined)][0]?.variants ?? [], id = (variants.find(variant => variant.season === season) ?? variants[0])?.id;
    return id !== undefined && context.maps.rawFiles[id]?.length ? [{ id, ox: dx * SPAN, oz: dz * SPAN }] : [];
  }));
}

/** One tile's floor as it is seen from above, flattened, with what lies on it. */
function copyTile(faces: readonly FlatFace[], index: number, walk: number, materials: ReadonlyMap<string, CopiedMaterial>): CopiedFace[] {
  const x0 = (index % 32 - 16) * TILE, z0 = (Math.floor(index / 32) - 16) * TILE;
  const here = faces.filter(({ y }) => y > walk - FLOOR_BELOW && y < walk + FLAT_ABOVE)
    .flatMap(entry => clipBetween(entry.face, 0, x0, x0 + TILE).flatMap(piece => clipBetween(piece, 2, z0, z0 + TILE)).filter(piece => areaOf(corners(piece)) > 0.05).map(piece => ({ ...entry, piece })));
  const floor = here.filter(({ y }) => y <= walk + FLOOR_ABOVE).sort((a, b) => b.y - a.y), top = floor[0]?.y;
  if (top === undefined) return [];
  const out: CopiedFace[] = [];
  const add = (entry: FlatFace, piece: BrushVertex[], height: number) => {
    const shape = corners(piece), [mx, mz] = [0, 1].map(axis => shape.reduce((sum, p) => sum + p[axis], 0) / shape.length), [pu, pv] = periodOf(materials.get(entry.material)!.record);
    const goesOn = (dx: number, dz: number) => faces.some(other => other.material === entry.material && Math.abs(other.y - entry.y) < 0.6 && covers(other.shape, mx + dx, mz + dz)
      && apart(evaluate(other.u, mx + dx, mz + dz), evaluate(entry.u, mx + dx, mz + dz), pu) < 0.8 && apart(evaluate(other.v, mx + dx, mz + dz), evaluate(entry.v, mx + dx, mz + dz), pv) < 0.8);
    const { color, normal, normalLast } = piece[0];
    out.push({
      material: entry.material, corners: shape, u: entry.u, v: entry.v, height,
      look: { ...(color === undefined ? {} : { color }), ...(normal === undefined ? {} : { normal }), ...(normalLast ? { normalLast } : {}) },
      runs: [goesOn(TILE, 0) || goesOn(-TILE, 0), goesOn(0, TILE) || goesOn(0, -TILE)],
    });
  };
  // From the top down, so that nothing hidden is copied.
  const solid: Point[][] = [];
  for (const entry of floor) {
    for (const piece of solid.reduce<BrushVertex[][]>((pieces, hole) => pieces.flatMap(part => without(part, hole)), [entry.piece])) add(entry, piece, entry.open ? COPY_LIFT_OPEN : COPY_LIFT);
    if (!entry.open) solid.push(corners(entry.piece));
  }
  for (const entry of here) if (entry.y > walk + FLOOR_ABOVE && !entry.solid) add(entry, entry.piece, Math.max(DETAIL, entry.y - top));
  return out;
}

/** Pick up the level ground of the tiles. Tiles that can't be copied are left out of the shape. */
export async function copyMapGround(project: ProjectState, scene: Map3dSceneData, tiles: readonly Map3dTile[], { isCurrent = () => true }: { isCurrent?: () => boolean } = {}): Promise<{ copy?: GroundCopy; skipped: number; skipReasons: BrushSkip<CopySkipReason>[] }> {
  const { result, skip } = startBrushStroke<CopyStroke>({ ...emptyBrushStroke("paint"), tiles: [], paved: [] });
  ensure(project.session.baseRom === "BW2", "Copying ground is available in Black 2 and White 2.");
  const context = await mapBrushContext(project, scene, isCurrent, "copy");
  const { game, rom, maps, textureId, sourceArea, packFor } = context;
  const store = project.narcs.map_textures?.rawFiles ?? new NARC(getRomFileBytes(project, rom, textureId)).files;
  const packs: GroundCopy["packs"] = Object.fromEntries(MATRIX_SEASONS.flatMap(season => { const id = packFor(sourceArea, season); return store[id]?.length ? [[season, { id, bytes: store[id] }]] : []; }));
  const banks = new Map<number, Bank>(), bankOf = (season: MatrixSeason) => {
    const pack = packs[season] ?? Object.values(packs)[0];
    ensure(pack, "This map's textures are missing.");
    let bank = banks.get(pack.id);
    if (!bank) banks.set(pack.id, bank = readNitroResources(pack.bytes));
    return bank;
  };
  const materials = new Map<string, CopiedMaterial>(), chunks = new Map<number, { bin: ReturnType<typeof readGen5MapBin>; faces: FlatFace[] }>();
  const own = new Map<string, FlatFace[]>(), facesOf = (id: number, season: MatrixSeason) => {
    const key = `${id}:${season}`;
    let faces = own.get(key);
    if (!faces) own.set(key, faces = groundFaces(readGen5MapBin(maps.rawFiles[id]).files[0], bankOf(season), materials));
    return faces;
  };
  const found: { x: number; z: number; tile: Map3dTile; variants: CopiedVariant[] }[] = [];
  for (const tile of tiles) {
    const [target] = brushDestinations(scene, [tile], context, skip);
    if (!target) continue;
    const variants: CopiedVariant[] = [];
    let problem: [CopySkipReason, MatrixSeason?] | undefined;
    for (const { id, season } of target.variants) {
      let chunk = chunks.get(id);
      if (!chunk) {
        const look = season ?? "spring";
        chunks.set(id, chunk = { bin: readGen5MapBin(maps.rawFiles[id]), faces: [...facesOf(id, look), ...around(scene, context, tile.matrixX, tile.matrixY, season).flatMap(({ id: next, ox, oz }) => overhanging(facesOf(next, look), ox, oz))] });
      }
      const site = underSpan(project, id, [target.tileIndex]) ?? treeSite(chunk.bin, [target.tileIndex], game, { allowBlocked: true, allowSnow: true });
      if (typeof site === "string") { problem = [site, season]; break; }
      const faces = copyTile(chunk.faces, target.tileIndex, site.ground, materials);
      if (!faces.length) { problem = ["no-ground", season]; break; }
      variants.push({ ...(season ? { season } : {}), faces, collision: permission(chunk.bin.files[1], target.tileIndex) });
    }
    if (problem) skip(...problem);
    else found.push({ x: tile.matrixX * 32 + tile.tileX, z: tile.matrixY * 32 + tile.tileY, tile, variants });
  }
  if (!found.length) return { skipped: result.skipped, skipReasons: result.skipReasons };
  const x0 = Math.min(...found.map(entry => entry.x)), z0 = Math.min(...found.map(entry => entry.z));
  const used = new Set(found.flatMap(entry => entry.variants.flatMap(variant => variant.faces.map(face => face.material))));
  return {
    skipped: result.skipped, skipReasons: result.skipReasons,
    copy: {
      width: Math.max(...found.map(entry => entry.x)) - x0 + 1, depth: Math.max(...found.map(entry => entry.z)) - z0 + 1,
      tiles: found.map(({ x, z, tile, variants }) => ({ dx: x - x0, dz: z - z0, from: tile, variants })),
      materials: new Map([...materials].filter(([key]) => used.has(key))), packs,
    },
  };
}

// ---------- Pasting ----------

/** A copied face laid on a tile of a chunk. With `carryOn`, patterns run on from where they were copied, along the axes the game runs them. */
export function pasteFace({ corners: shape, u, v, height, look, runs }: CopiedFace, from: Map3dTile, to: Map3dTile, ground: number, period: ReturnType<typeof periodOf>, carryOn: boolean): BrushVertex[] {
  const dx = (to.tileX - from.tileX) * TILE, dz = (to.tileY - from.tileY) * TILE;
  // Rewritten for the new chunk's coordinates. Without a shift the texture moves along with the tile.
  const place = ([a, b, c]: Affine, repeat: number | undefined): Affine => {
    const keepX = carryOn && runs[0] && repeat !== undefined, keepZ = carryOn && runs[1] && repeat !== undefined;
    const next = c + a * (keepX ? (to.matrixX - from.matrixX) * SPAN : -dx) + b * (keepZ ? (to.matrixY - from.matrixY) * SPAN : -dz);
    // The same repeat everywhere, so that faces side by side can merge.
    return [a, b, repeat ? next - Math.floor((next + 0.5) / repeat) * repeat : next];
  };
  const [pu, pv] = [place(u, period[0]), place(v, period[1])], uv = shape.map(([x, z]): Point => [evaluate(pu, x + dx, z + dz), evaluate(pv, x + dx, z + dz)]);
  /** Bring a coordinate that grew past what the DS can hold back by whole repeats. */
  const fit = (axis: 0 | 1) => {
    const most = Math.max(...uv.map(p => p[axis])), least = Math.min(...uv.map(p => p[axis])), repeat = period[axis];
    return repeat && (most > 2040 || least < -2040) ? -Math.round((most + least) / 2 / repeat) * repeat : 0;
  };
  const [su, sv] = [fit(0), fit(1)];
  return shape.map(([x, z], i): BrushVertex => ({
    position: [x + dx, ground + height, z + dz], ...look,
    texcoord: ((Math.round((uv[i][0] + su) * 16) & 0xffff) | ((Math.round((uv[i][1] + sv) * 16) & 0xffff) << 16)) >>> 0,
  }));
}

type SavedTile = { ground: number; primary: Gen5Tile; secondary?: Gen5Tile; copied: Gen5Tile };
export type ChunkCopies = { tiles: Record<number, SavedTile>; ground?: GroundShapes };
export type MapCopyOriginals = Record<number, ChunkCopies>;
export type CopyStroke = BrushStroke<"paint" | "erase", CopySkipReason, ChunkCopies> & {
  /** The tiles it changed, and those of them with a painted path on them. */
  tiles: Map3dTile[];
  paved: Map3dTile[];
};
/** A tile to paste on, and which of the copy's tiles goes there. */
export type CopyPlacement = { tile: Map3dTile; source: CopiedTile };

/** The tiles of a chunk that hold copied ground. */
export function readCopiedTiles(file: Uint8Array) {
  const tiles = new Set<number>();
  for (const { payload, member } of readBrushPieces(file, COPY_BRUSH).pieces.values()) if (member === 1 && payload !== MERGED_PIECE_PAYLOAD) tiles.add(payload & 1023);
  return tiles;
}

/** The level faces of a chunk that hang over its edges. */
function overhangs(modelFile: Uint8Array) {
  const layout = terrainModelLayout(modelFile, COPY_BRUSH.tool), records = materialRecords(modelFile), { draws } = shapeMaterials(modelFile);
  return layout.shapes.flatMap(({ name, list }, shape) => {
    const record = records[draws.find(draw => draw.shape === shape)?.material ?? -1];
    return isBrushShape(name) || isShade(record) ? [] : decodeFaces(list, layout.scale).filter(face => isLevel(face) && reachesOut(corners(face)));
  });
}

/** What a paste clears: the litter a path clears, and any other marking lying flat on the ground. That is also what copying picks up. */
function flatCutter(modelFile: Uint8Array, cutBefore: GroundShapes = {}): GroundCutter {
  const layout = terrainModelLayout(modelFile, COPY_BRUSH.tool), records = materialRecords(modelFile), { draws } = shapeMaterials(modelFile);
  const litter = litterCutter(modelFile, COPY_BRUSH.tool, "Clearing the ground for this copy"), solid = solidSpots(layout);
  const lies = (face: readonly BrushVertex[]) => isLevel(face) && !face.some(v => solid.has(spot(v)));
  const flat = new Set(layout.shapes.flatMap(({ name, list }, shape) => isBrushShape(name) || litter.touches!(shape) || isShade(records[draws.find(draw => draw.shape === shape)?.material ?? -1])
    || !(cutBefore[name] || decodeFaces(list, layout.scale).some(lies)) ? [] : [shape]));
  return {
    ...litter, touches: shape => litter.touches!(shape) || flat.has(shape),
    reach(face, ground, hole, shape) {
      if (!flat.has(shape)) return litter.reach(face, ground, hole, shape);
      const y = face[0].position[1];
      return y > ground + COPY_LIFT && y < ground + FLAT_ABOVE && lies(face) ? hole : undefined;
    },
  };
}

/** The copied faces already in a chunk, by material. */
function copiedParts(modelFile: Uint8Array) {
  const layout = terrainModelLayout(modelFile, COPY_BRUSH.tool), records = materialRecords(modelFile), { draws } = shapeMaterials(modelFile), parts = new Map<string, BrushPart>();
  layout.shapes.forEach(({ name, header, list }, shape) => {
    if (!isCopiedGround(name)) return;
    const faces = decodeFaces(list, layout.scale), native = records[draws.find(draw => draw.shape === shape)?.material ?? -1];
    if (!faces.length || !native) return;
    const record = { ...native, name: native.name.slice(3) }, key = materialKey(record), known = parts.get(key);
    if (known) known.faces.push(...faces);
    else parts.set(key, { record, shapeHeader: header.slice(), faces });
  });
  return parts;
}

/** The material names in one chunk: the texture's, with a number where the same texture is drawn in more than one way. */
function nameParts(parts: ReadonlyMap<string, BrushPart>) {
  const taken = new Set<string>();
  return [...parts.values()].map(part => {
    const base = (part.record.textureName ?? part.record.name).slice(0, 13);
    let name = base;
    for (let n = 1; taken.has(name); n++) name = `${base.slice(0, 13 - `_${n}`.length)}_${n}`;
    taken.add(name);
    return { ...part, record: { ...part.record, name } };
  });
}

/** Paste copied ground (`placements`) on the map, in every seasonal variant of its chunks. Paths painted there would hide it; `pasteCopiedGround` takes them off. */
export const pasteMapGround = (project: ProjectState, scene: Map3dSceneData, copy: GroundCopy, placements: readonly CopyPlacement[], options: CopyOptions = {}) =>
  strokeCopies(project, scene, placements.map(({ tile }) => tile), { copy, sources: placements.map(({ source }) => source) }, options);
/** Take copied ground off the tiles, except where a painted path lies on it. */
export const removeMapCopies = (project: ProjectState, scene: Map3dSceneData, tiles: readonly Map3dTile[], options: CopyOptions = {}) => strokeCopies(project, scene, tiles, undefined, options);

export type CopyOptions = { isCurrent?: () => boolean; allowBlocked?: boolean; carryOn?: boolean };
async function strokeCopies(project: ProjectState, scene: Map3dSceneData, tiles: readonly Map3dTile[], given: { copy: GroundCopy; sources: readonly CopiedTile[] } | undefined, { isCurrent = () => true, allowBlocked = false, carryOn = false }: CopyOptions): Promise<CopyStroke> {
  const { result, skip } = startBrushStroke<CopyStroke>({ ...emptyBrushStroke(given ? "paint" : "erase"), tiles: [], paved: [] });
  if (!tiles.length || project.session.baseRom !== "BW2") return result;
  const context = await mapBrushContext(project, scene, isCurrent, "copy");
  ensure(isCurrent(), "The map changed during the copy stroke. Try again.");
  const { game, rom, maps, textureId } = context;
  type Chunk = { bin: ReturnType<typeof readGen5MapBin>; tiles: Set<number>; before: Map<number, number>; saved: Record<number, SavedTile>; paths: Set<number>; look: ReturnType<typeof floorReader>; changed: Map<number, { source?: CopiedTile; variant?: CopiedVariant; tile: Map3dTile }> };
  const chunks = new Map<number, Chunk>();
  const chunk = (id: number) => {
    let entry = chunks.get(id);
    if (!entry) {
      const bin = readGen5MapBin(maps.rawFiles[id]), placed = readCopiedTiles(bin.files[0]);
      const saved: Record<number, SavedTile> = Object.fromEntries(Object.entries(project.mapCopyOriginals?.[id]?.tiles ?? {}).filter(([index]) => placed.has(Number(index))));
      let look: ReturnType<typeof floorReader> | undefined;
      const before = new Map([...placed].map(index => [index, saved[index]?.ground ?? walkOf(bin.files[1], index, game) ?? 0]));
      chunks.set(id, entry = { bin, tiles: placed, before, saved, paths: new Set(readPlacedPaths(bin.files[0]).keys()), get look() { return look ??= floorReader(bin.files[0]); }, changed: new Map() });
    }
    return entry;
  };
  const hanging = new Map<number, BrushVertex[][]>();
  /** The floor other chunks draw over a tile. */
  const floorFromAround = (tile: Map3dTile, season: MatrixSeason | undefined, walk: number) => {
    const heights = around(scene, context, tile.matrixX, tile.matrixY, season).flatMap(({ id, ox, oz }) => {
      if (!hanging.has(id)) hanging.set(id, overhangs(readGen5MapBin(maps.rawFiles[id]).files[0]));
      const x0 = (tile.tileX - 16) * TILE - ox, z0 = (tile.tileY - 16) * TILE - oz;
      return hanging.get(id)!.filter(face => clipBetween(face, 0, x0, x0 + TILE).flatMap(piece => clipBetween(piece, 2, z0, z0 + TILE)).reduce((sum, piece) => sum + areaOf(corners(piece)), 0) > 4)
        .map(face => Math.max(...face.map(v => v.position[1]))).filter(y => y > walk - FLOOR_BELOW && y < walk + FLOOR_ABOVE);
    });
    return heights.length ? Math.max(...heights) : undefined;
  };
  const cells = new Map<string, { matrixX: number; matrixY: number; variants: { id: number; season?: MatrixSeason }[] }>();
  tiles.forEach((tile, i) => {
    const [target] = brushDestinations(scene, [tile], context, given ? skip : () => undefined);
    if (!target) return;
    const { tileIndex, variants } = target, source = given?.sources[i];
    if (source) {
      const grounds = new Map<number, number>();
      for (const { id, season } of variants) {
        const entry = chunk(id), known = entry.saved[tileIndex];
        if (underSpan(project, id, [tileIndex])) { skip("occupied", season); return; }
        if (known) { grounds.set(id, known.ground); continue; }
        const site = treeSite(entry.bin, [tileIndex], game, { allowBlocked, allowSnow: true });
        if (typeof site === "string") { skip(site, season); return; }
        const floor = Math.max(entry.look(tileIndex, site.ground)?.ground ?? -Infinity, floorFromAround(tile, season, site.ground) ?? -Infinity);
        if (floor === -Infinity) { skip("no-ground", season); return; }
        grounds.set(id, floor);
      }
      for (const { id, season } of variants) {
        const entry = chunk(id), { files, placements } = entry.bin, variant = source.variants.find(candidate => candidate.season === season) ?? source.variants[0];
        entry.saved[tileIndex] = { ground: grounds.get(id)!, primary: entry.saved[tileIndex]?.primary ?? permission(files[1], tileIndex), copied: variant.collision,
          ...(placements === 3 ? { secondary: entry.saved[tileIndex]?.secondary ?? permission(files[2], tileIndex) } : {}) };
        entry.tiles.add(tileIndex);
        entry.changed.set(tileIndex, { source, variant, tile });
      }
    } else {
      if (!variants.some(({ id }) => chunk(id).tiles.has(tileIndex) && !chunk(id).paths.has(tileIndex))) return;
      for (const { id } of variants) if (chunk(id).tiles.delete(tileIndex)) chunk(id).changed.set(tileIndex, { tile });
    }
    cells.set(`${tile.matrixX},${tile.matrixY}`, { matrixX: tile.matrixX, matrixY: tile.matrixY, variants });
    result.count++;
    result.tiles.push(tile);
    if (variants.some(({ id }) => chunk(id).paths.has(tileIndex))) result.paved.push(tile);
  });
  if (!cells.size) return result;

  const textureStore = project.narcs.map_textures ?? createNarcStore("map_textures", MAP_TEXTURES_PATH, textureId, new NARC(getRomFileBytes(project, rom, textureId)));
  const bindings: NativeTextureBinding[] = [], records = new Map([...given?.copy.materials ?? []].map(([key, { record }]) => [key, record]));
  const foreign: { id: number; bytes: Uint8Array; bank: Bank; donor: Bank }[] = [];
  if (given) {
    // Other areas get the copied ground's textures. In its own area they are all there already.
    const { copy } = given, own = new Set(Object.values(copy.packs).map(pack => pack.id));
    const packs = [...texturePacksFor(project, context, new Set([...chunks.keys()]))];
    if (packs.some(([id]) => !own.has(id))) for (const [id, season] of packs) {
      const bytes = textureStore.rawFiles[id], pack = copy.packs[season] ?? Object.values(copy.packs)[0];
      ensure(bytes && pack, `Map texture pack ${id} is missing.`);
      foreign.push({ id, bytes, bank: readNitroResources(bytes), donor: readNitroResources(pack.bytes) });
    }
    if (foreign.length) for (const [key, record] of records) {
      // Chunks shared between areas can hold art that is drawn in only one of them.
      if (!foreign.every(({ donor }) => donor.textures.some(texture => texture.name === record.textureName))) continue;
      const [bound] = stampBindings([record], foreign);
      records.set(key, bound.record);
      bindings.push(bound.binding);
    }
  }

  for (const { matrixX, matrixY, variants } of cells.values()) for (const { id } of variants) {
    const entry = chunk(id), { bin, saved, changed } = entry;
    if (!changed.size || result.maps.some(change => change.id === id)) continue;
    const files = bin.files.slice();
    ensure(rootIsIdentity(files[0]), "This chunk has a transformed root node the copy tool cannot extend.");
    for (const layer of bin.placements === 3 ? [1, 2] : [1]) {
      files[layer] = files[layer].slice();
      for (const [index, { variant }] of changed) {
        const kept = project.mapCopyOriginals?.[id]?.tiles[index], known = saved[index];
        if (!known) {
          if (!variant && (layer === 1 || samePlane(files[1], files[2], index, game))) writePermission(files[layer], index, WALKABLE);
          continue;
        }
        const original = layer === 1 ? known.primary : known.secondary ?? known.primary, now = permission(files[layer], index);
        const same = (a: Gen5Tile | undefined, b: Gen5Tile) => a?.tileClass === b.tileClass && a.flags === b.flags;
        // A tile whose behaviour the user has since set by hand keeps it, and blocked tiles stay blocked.
        if (!same(original, now) && !same(kept?.copied, now)) continue;
        writePermission(files[layer], index, variant && !(original.flags & 1) && !(variant.collision.flags & 1) ? variant.collision : original);
      }
    }
    const parts = copiedParts(files[0]);
    for (const index of changed.keys()) {
      const x0 = (index % 32 - 16) * TILE, z0 = (Math.floor(index / 32) - 16) * TILE;
      for (const part of parts.values()) part.faces = part.faces.flatMap(face => cutRect(face, { x0, x1: x0 + TILE, z0, z1: z0 + TILE }));
    }
    for (const [index, { source, variant, tile }] of changed) for (const face of variant?.faces ?? []) {
      const { shapeHeader } = given!.copy.materials.get(face.material)!, record = records.get(face.material)!, key = materialKey(record);
      const laid = pasteFace(face, source!.from, tile, saved[index].ground, periodOf(record), carryOn), part = parts.get(key);
      if (part) part.faces.push(laid);
      else parts.set(key, { record, shapeHeader, faces: [laid] });
    }
    for (const index of changed.keys()) if (!entry.tiles.has(index)) delete saved[index];

    // Tufts, flowers and stones that would show through go, with those of the chunks around that reach over.
    const holes = (side: "tiles" | "before") => {
      const list: HoleTile[] = [];
      const collect = (from: Chunk, ox: number, oz: number) => {
        const placed = side === "before" ? from.before : new Map([...from.tiles].map(index => [index, from.saved[index]?.ground ?? from.before.get(index) ?? 0]));
        for (const [index, ground] of placed) {
          const x = index % 32 + ox, z = Math.floor(index / 32) + oz;
          if (x >= -OVERHANG && x < 32 + OVERHANG && z >= -OVERHANG && z < 32 + OVERHANG) list.push({ x, z, ground });
        }
      };
      collect(entry, 0, 0);
      for (const other of cells.values()) if (other.matrixX !== matrixX || other.matrixY !== matrixY) {
        if (Math.abs(other.matrixX - matrixX) <= 1 && Math.abs(other.matrixY - matrixY) <= 1) collect(chunk(other.variants[0].id), (other.matrixX - matrixX) * 32, (other.matrixY - matrixY) * 32);
      }
      return list;
    };
    const originalsBefore = project.mapCopyOriginals?.[id];
    const cleared = cutGround(files[0], holes("before"), holes("tiles"), originalsBefore?.ground, flatCutter(files[0], originalsBefore?.ground));
    const drawn = nameParts(new Map([...parts].filter(([, part]) => part.faces.length)));
    files[0] = writeTileBrush(cleared.file, COPY_BRUSH, [...entry.tiles].sort((a, b) => a - b).map((index, i) => ({ payload: index, parts: i ? [{ ...drawn[0], faces: [] }] : drawn })));
    const after = packGameFreakContainer(bin.signature, files);
    if (equalMapBytes(after, maps.rawFiles[id])) continue;
    result.maps.push({ id, before: maps.rawFiles[id].slice(), after, originalsBefore, originalsAfter: Object.keys(saved).length || Object.keys(cleared.shapes).length ? { tiles: saved, ground: cleared.shapes } : undefined });
  }
  for (const { id, bytes, donor } of foreign) {
    const after = addNativeTextures(bytes, donor, bindings.filter(binding => binding.textureName));
    if (!equalMapBytes(after, bytes)) result.textures.push({ id, before: bytes.slice(), after });
  }
  if (result.textures.length) {
    project.narcs.map_textures = textureStore;
    project.session.fileIds.map_textures = textureId;
  }
  writeBrushStroke(project, COPIES_STROKE, result, false);
  return result;
}

/** Several strokes as one edit. */
type Edit = { stroke: CopyStroke; undo: () => void; redo: () => void };
function chain(project: ProjectState) {
  const steps: { undo: () => void; redo: () => void }[] = [];
  const undo = () => { for (const step of [...steps].reverse()) step.undo(); };
  return {
    undo, redo: () => { for (const step of steps) step.redo(); },
    paths(stroke: PathStroke) { if (stroke.count) steps.push({ undo: () => undoMapPaths(project, stroke), redo: () => redoMapPaths(project, stroke) }); return stroke.count; },
    copies(stroke: CopyStroke) { if (stroke.count) steps.push({ undo: () => undoMapCopies(project, stroke), redo: () => redoMapCopies(project, stroke) }); return stroke; },
  };
}
/** Paste copied ground as the map's own: painted paths under it go, and those beside it join it. */
export async function pasteCopiedGround(project: ProjectState, scene: Map3dSceneData, copy: GroundCopy, placements: readonly CopyPlacement[], options: CopyOptions = {}): Promise<Edit> {
  const edit = chain(project), { isCurrent } = options;
  let stroke = await pasteMapGround(project, scene, copy, placements, options);
  if (!stroke.count) return { stroke, ...edit };
  try {
    const { skipped, skipReasons } = stroke, pasted = new Set(stroke.tiles), kept = placements.filter(({ tile }) => pasted.has(tile));
    const under = stroke.paved;
    if (under.length) {
      // The paths go first, so that erasing the paste later brings back the ground from before them.
      undoMapCopies(project, stroke);
      stroke = { ...stroke, count: 0 };
      while (edit.paths(await strokeMapPaths(project, scene, under, undefined, { isCurrent })));
      stroke = { ...await pasteMapGround(project, scene, copy, kept, options), skipped, skipReasons };
    }
    edit.copies(stroke);
    edit.paths(await strokeMapPaths(project, scene, stroke.tiles, undefined, { isCurrent, redraw: true }));
  } catch (error) { edit.undo(); throw error; }
  return { stroke, ...edit };
}
/** Erase copied ground; painted paths beside it follow. */
export async function eraseCopiedGround(project: ProjectState, scene: Map3dSceneData, tiles: readonly Map3dTile[], options: CopyOptions = {}): Promise<Edit> {
  const edit = chain(project), stroke = edit.copies(await removeMapCopies(project, scene, tiles, options));
  if (stroke.count) try {
    edit.paths(await strokeMapPaths(project, scene, stroke.tiles, undefined, { isCurrent: options.isCurrent, redraw: true }));
  } catch (error) { edit.undo(); throw error; }
  return { stroke, ...edit };
}

/** The copied piece seen from above, 16 pixels a tile, for a season. */
export function drawCopy(copy: GroundCopy, season: MatrixSeason): { width: number; height: number; rgba: Uint8ClampedArray<ArrayBuffer> } {
  const width = copy.width * TILE, height = copy.depth * TILE, rgba = new Uint8ClampedArray(width * height * 4);
  const pack = copy.packs[season] ?? Object.values(copy.packs)[0], bank = pack && readNitroResources(pack.bytes), images = new Map<string, ReturnType<typeof decodeTexture>>();
  const imageOf = (key: string) => {
    if (!images.has(key)) {
      const { record } = copy.materials.get(key)!, texture = bank?.textures.find(entry => entry.name === record.textureName);
      images.set(key, texture && decodeTexture(texture, bank?.palettes.find(entry => entry.name === record.paletteName)));
    }
    return images.get(key);
  };
  const wrap = (value: number, size: number, repeats: boolean, flips: boolean) => {
    const at = Math.floor(value + 0.01);
    if (!repeats) return Math.max(0, Math.min(size - 1, at));
    const turn = Math.floor(at / size), inside = at - turn * size;
    return flips && turn & 1 ? size - 1 - inside : inside;
  };
  for (const { dx, dz, from, variants } of copy.tiles) {
    const faces = [...(variants.find(variant => variant.season === season) ?? variants[0]).faces].sort((a, b) => b.height - a.height), x0 = (from.tileX - 16) * TILE, z0 = (from.tileY - 16) * TILE;
    for (let pz = 0; pz < TILE; pz++) for (let px = 0; px < TILE; px++) for (const face of faces) {
      const x = x0 + px + 0.5, z = z0 + pz + 0.5, image = covers(face.corners, x, z) ? imageOf(face.material) : undefined;
      if (!image) continue;
      const flags = readU16(copy.materials.get(face.material)!.record.bytes, 22);
      const at = (wrap(evaluate(face.v, x, z), image.height, Boolean(flags & 2), Boolean(flags & 8)) * image.width + wrap(evaluate(face.u, x, z), image.width, Boolean(flags & 1), Boolean(flags & 4))) * 4;
      if (image.rgba[at + 3] < 128) continue;
      rgba.set(image.rgba.subarray(at, at + 4), ((dz * TILE + pz) * width + dx * TILE + px) * 4);
      break;
    }
  }
  return { width, height, rgba };
}

const COPIES_STROKE: BrushStrokeKind<CopyStroke> = {
  originals: "mapCopyOriginals",
  thing: "copied ground",
  counted: countedAs("copied tile"),
  actions: { paint: { done: "Pasted", label: "Paste Ground" }, erase: { done: "Erased", label: "Erase Copied Ground" } },
};
export const undoMapCopies = (project: ProjectState, stroke: CopyStroke) => undoBrushStroke(project, COPIES_STROKE, stroke);
export const redoMapCopies = (project: ProjectState, stroke: CopyStroke) => redoBrushStroke(project, COPIES_STROKE, stroke);
