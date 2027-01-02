import { underSpan } from "./mapSpanRecord";
import { NARC } from "../nds/narc";
import type { NintendoDSRom } from "../nds/rom";
import { readU16, writeU16 } from "../nds/binary";
import { getRomFileBytes, setRomFileReplacement } from "./fileSystemModel";
import { getHeaderEncounterId } from "./headerModel";
import { encodeGen5Plane, gen5HeightAt } from "./gen5MapHeightGeneration";
import { equalMapBytes, readGen5MapBin } from "./gen5MapImportFormats";
import type { Gen5PermissionTileLike } from "./gen5PermissionModel";
import { extractGameFreakContainer, packGameFreakContainer, parseAreaHeader, readNitroResources, type Map3dSceneData, type Map3dTile } from "./map3dModel";
import { MERGED_PIECE_PAYLOAD, countDisplayList, decodeFaces, encodeFaceCommands, evaluate, mapping, isBrushShape, mergeBrushFaces, nativeFaces, shapeMaterials, readBrushPieces, rootIsIdentity, writeTileBrush, type BrushKind, type BrushPart, type BrushPiece, type BrushVertex } from "./mapBrushGeometry";
import { WALKABLE, countedAs, emptyBrushStroke, permission, redoBrushStroke, startBrushStroke, undoBrushStroke, writeBrushStroke, writePermission, type BrushFileChange, type BrushStroke, type BrushStrokeKind } from "./mapBrushStroke";
import { areasFor, mapBrushContext, texturePacksFor } from "./mapGrass";
import { packGrassCommands, terrainModelLayout, writeTerrainModel, type GpuCommand } from "./mapGrassGeometry";
import { clipBetween, clipInside, cutRect } from "./mapNativeErase";
import { donorSeasonBanks, stampBindings } from "./mapStamps";
import { appendSrtTracks, srtTrackNames } from "./mapTextureSrt";
import { addNativeTextures, samePlane, brushDestinations, cornerHeights, snapGround, treeSite, type TreeSkipReason } from "./mapTrees";
import { bareBank, bankName, bareShore, floorKey, floorTone, isGrassTone, isOldShore, isShoreTexture, shoreBank, SHORE_TEXTURES } from "./mapWaterShores";
import { ensure, materialRecords } from "./nitroResourceWriter";
import { PINWHEEL, ROUTE_3, ROUTE_8, WATER_BORDERS, WATER_KINDS, usableWaterStyle, type WaterBorder, type WaterDonor, type WaterKind, type WaterStyle } from "./mapWaterCatalog";
export { usableWaterStyle, type WaterBorder, type WaterKind, type WaterStyle } from "./mapWaterCatalog";
import { createNarcStore, type ProjectState } from "./projectStore";
import { seasonalAreaId, type MatrixSeason } from "./seasonalMatrixModel";

/**
 * Still water, built the way the game builds it: a hole cut in the ground, a translucent pane over the hole, and an
 * opaque sky texture lying under it that the area's texture animation scrolls, so the water seems to reflect the
 * clouds. The brush keeps a set of water tiles per chunk and redraws the whole chunk's water after every stroke, so
 * edges and corners always follow the painted outline, also across chunk borders.
 *
 * The game bakes grass into its shores. The brush makes those texels see-through and leaves a strip of the map's own
 * ground under them, so water sits in whatever it is painted on, in every season (`mapWaterShores.ts`).
 *
 * - Puddle edge: Pinwheel Forest's puddles (map 21), one texture with its rim baked in, level with the ground.
 * - Grass edge: the marsh of Icirrus City and Route 8 (map 68), level with the ground. Its deep water lies inside
 *   the marsh, ringed by a tile of shelving art.
 * - Cliff edge: Route 3's pond (map 16), half a tile below the ground with a bank and a foam line. Off grass, the
 *   ground runs to the lip and the bank takes the ground's colour.
 */
export const WATER_BRUSH: BrushKind = { prefixes: { 1: "p1_", 2: "p2_" }, magic: 0x78, tool: "water brush" };
const TILE = 16;
const MAPS_PATH = "a/0/0/8", MAP_TEXTURES_PATH = "a/0/1/4", AREA_PATH = "a/0/1/3", SRT_PATH = "a/0/6/8";

/** Collision: splashing puddles, wild-encounter marsh, surfable water, the edge you get on and off it, and corners. */
const SHALLOW = { tileClass: 20, flags: 0x40 }, MARSH = { tileClass: 28, flags: 0x44 };
const SURF = { tileClass: 61, flags: 0x56 }, SURF_EDGE = { tileClass: 65, flags: 0xc3 }, SURF_CORNER = { tileClass: 18, flags: 0xc1 };
const OWN_TILES = [SHALLOW, MARSH, SURF, SURF_EDGE, SURF_CORNER];
const sameTile = (a: Gen5PermissionTileLike, b: Gen5PermissionTileLike) => a.tileClass === b.tileClass && a.flags === b.flags;

/** How far a pond's surface lies below its banks, and the sky below the ground. */
const POND_DROP = 8;
const SKY_DEPTH: Readonly<Record<WaterBorder, number>> = { puddle: 24, grass: 32, cliff: 32 };
/** The pane lies just above the ground that runs under its shore. */
const PANE_LIFT = 0.5;
/** How far the ground reaches into the water: under a level shore to just past its waterline (4 in the art, so no sky shows at a slant), and to the lip of a bare bank. */
const SHORE: Readonly<Record<WaterBorder, number>> = { puddle: 5.3125, grass: 5, cliff: 0 }, LIP = 3;
/** How many tiles the sky reaches past the hole: the camera looks north, so mostly that way. */
const SKY_REACH = { north: 3, south: 1, side: 1 };

type Material = "puddle" | "marsh" | "marshEdge" | "marshCorner" | "deep" | "deepEdge" | "deepCorner" | "pond" | "bank" | "foam" | "sky" | `bank:${string}` | `${ShoreMaterial}:bare`;
type ShoreMaterial = "puddle" | "marshEdge" | "marshCorner";
const MATERIALS: Readonly<Record<Exclude<Material, `${string}:${string}`>, { name: string; donor: WaterDonor }>> = {
  puddle: { name: "mizutama01", donor: PINWHEEL },
  marsh: { name: "sp_marsh", donor: ROUTE_8 }, marshEdge: { name: "sp_o11m", donor: ROUTE_8 }, marshCorner: { name: "sp_o11m2", donor: ROUTE_8 },
  deep: { name: "sp_marsh2", donor: ROUTE_8 }, deepEdge: { name: "sp_o11m4", donor: ROUTE_8 }, deepCorner: { name: "sp_o11m5", donor: ROUTE_8 },
  pond: { name: "ike01", donor: ROUTE_3 }, bank: { name: "gake1_1", donor: ROUTE_3 }, foam: { name: "shore01", donor: ROUTE_3 }, sky: { name: "mizu_sita2", donor: ROUTE_3 },
};
/** What each style draws, for its textures and animations. */
const bankOf = (tile: WaterTile): Material => tile.bank ? `bank:${tile.bank}` : "bank";
/** Off grass, a level shore is drawn with shadows for its border. */
const shoreOf = (tile: WaterTile, material: ShoreMaterial): Material => tile.bank ? `${material}:bare` : material;
const materialsOf = (tile: WaterTile): Material[] => { const { border, kind, sky } = tile; return [
  ...(border === "puddle" ? [shoreOf(tile, "puddle")] : border === "grass" ? ["marsh", shoreOf(tile, "marshEdge"), shoreOf(tile, "marshCorner"), ...(kind === "deep" ? ["deep", "deepEdge", "deepCorner"] : [])] : ["pond", bankOf(tile), "foam"]) as Material[],
  ...(sky ? ["sky"] as const : []),
]; };
export type WaterTemplate = Readonly<Partial<Record<Material, BrushPart>>>;
type Face = BrushVertex[];

// ---------- Outlines ----------

type InWater = (dx: number, dz: number) => boolean;
type Sides = { n: boolean; s: boolean; w: boolean; e: boolean };
/**
 * How a quarter of a tile is drawn, by the closest land: nothing near (`fill`), a straight edge, the corner between
 * two open sides (`outer`), or around a point of land that only touches the tile's corner (`inner`). `x` and `z` say
 * which side the land is on: -1 is west/north, 1 is east/south, 0 is neither.
 */
type Shape = { kind: "fill" | "edge" | "outer" | "inner"; x: number; z: number };

function quarterShape(inWater: InWater, open: Sides, qx: -1 | 1, qz: -1 | 1): Shape {
  const side = (axis: "x" | "z", sign: number) => axis === "x" ? (sign < 0 ? open.w : open.e) : (sign < 0 ? open.n : open.s);
  // The quarter's own side counts first, then the far one: edge art reaches across the whole tile.
  const x = side("x", qx) ? qx : side("x", -qx) ? -qx : 0, z = side("z", qz) ? qz : side("z", -qz) ? -qz : 0;
  if (x && z) return { kind: "outer", x, z };
  const point = (px: number, pz: number) => !side("x", px) && !side("z", pz) && !inWater(px, pz);
  if (point(qx, qz)) return { kind: "inner", x: qx, z: qz };
  if (x || z) return { kind: "edge", x, z };
  for (const [px, pz] of [[qx, -qz], [-qx, qz], [-qx, -qz]]) if (point(px, pz)) return { kind: "inner", x: px, z: pz };
  return { kind: "fill", x: 0, z: 0 };
}

/** A tile's shapes with the part of the tile each covers, joined where neighbouring quarters agree. */
export function waterShapes(inWater: InWater): { shape: Shape; x0: number; x1: number; z0: number; z1: number }[] {
  const open: Sides = { n: !inWater(0, -1), s: !inWater(0, 1), w: !inWater(-1, 0), e: !inWater(1, 0) };
  const at = (qx: -1 | 1, qz: -1 | 1) => quarterShape(inWater, open, qx, qz);
  const same = (a: Shape, b: Shape) => a.kind === b.kind && a.x === b.x && a.z === b.z;
  const [nw, ne, sw, se] = [at(-1, -1), at(1, -1), at(-1, 1), at(1, 1)], half = TILE / 2;
  if (same(nw, ne) && same(nw, sw) && same(nw, se)) return [{ shape: nw, x0: 0, x1: TILE, z0: 0, z1: TILE }];
  if (same(nw, ne) && same(sw, se)) return [{ shape: nw, x0: 0, x1: TILE, z0: 0, z1: half }, { shape: sw, x0: 0, x1: TILE, z0: half, z1: TILE }];
  if (same(nw, sw) && same(ne, se)) return [{ shape: nw, x0: 0, x1: half, z0: 0, z1: TILE }, { shape: ne, x0: half, x1: TILE, z0: 0, z1: TILE }];
  return [[nw, 0, 0], [ne, half, 0], [sw, 0, half], [se, half, half]].map(([shape, x0, z0]) =>
    ({ shape: shape as Shape, x0: x0 as number, x1: x0 as number + half, z0: z0 as number, z1: z0 as number + half }));
}

const RING = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;
/** Whether land touches a water tile, by a side or a corner. */
const touchesLand = (inWater: InWater) => RING.some(([dx, dz]) => !inWater(dx, dz));

// ---------- Drawing ----------

const UP = 511 << 10;
const texcoord = (s: number, t: number) => ((Math.round(s * 16) & 0xffff) | ((Math.round(t * 16) & 0xffff) << 16)) >>> 0;
const vertex = (x: number, y: number, z: number, s: number, t: number): BrushVertex => ({ position: [x, y, z], normal: UP, normalLast: true, texcoord: texcoord(s, t) });

/** The game draws these materials from one side: turn a face so that side is up. */
function faceUp(face: Face): Face {
  const [a, b, c] = face.map(v => v.position);
  const up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
  return up < 0 ? [...face].reverse() : face;
}

type Pen = (material: Material, face: Face) => void;
/** Texture coordinates for edge art: `d` units into the water from the land, `along` units along the edge. */
type EdgeTexture = { material: Material; at: (d: number, along: number) => [number, number] };
/** A strip of edge art running from the land inwards, with the height it has there. */
type Band = EdgeTexture & { d0: number; d1: number; y0: number; y1: number };
type CornerTexture = { material: Material; at: (dx: number, dz: number) => [number, number] };

/** Draws edge art around one tile whose north-west corner is at (ox, oz). */
function drawBand(pen: Pen, band: Band, shape: Shape, ox: number, oz: number, part: { x0: number; x1: number; z0: number; z1: number }) {
  const { d0, d1, y0, y1, material, at } = band;
  // Distances run from the land's side; world-aligned runs keep neighbouring tiles' art continuous.
  const px = (d: number) => shape.x < 0 ? ox + d : ox + TILE - d, pz = (d: number) => shape.z < 0 ? oz + d : oz + TILE - d;
  const y = (d: number) => d === d0 ? y0 : y1;
  const alongX = (dx: number, dz: number) => { const x = px(dx); return vertex(x, y(dz), pz(dz), ...at(dz, x + 256)); };
  const alongZ = (dx: number, dz: number) => { const z = pz(dz); return vertex(px(dx), y(dx), z, ...at(dx, z + 256)); };
  const faces: Face[] = [];
  if (shape.kind === "edge") {
    if (shape.z) faces.push([d0, d1].flatMap((d, i) => (i ? [ox + TILE, ox] : [ox, ox + TILE]).map(x => vertex(x, y(d), pz(d), ...at(d, x + 256)))));
    else faces.push([d0, d1].flatMap((d, i) => (i ? [oz + TILE, oz] : [oz, oz + TILE]).map(z => vertex(px(d), y(d), z, ...at(d, z + 256)))));
  } else if (shape.kind === "outer") {
    // Two edges meet on the diagonal, each nearest its own side.
    faces.push([alongX(d0, d0), alongX(TILE, d0), alongX(TILE, d1), alongX(d1, d1)], [alongZ(d0, d0), alongZ(d0, TILE), alongZ(d1, TILE), alongZ(d1, d1)]);
  } else if (shape.kind === "inner") {
    // Around a point of land: the edge that comes in from the north or south runs along z, the other along x.
    faces.push([alongZ(d0, 0), alongZ(d1, 0), alongZ(d1, d1), alongZ(d0, d0)], [alongX(0, d0), alongX(0, d1), alongX(d1, d1), alongX(d0, d0)]);
  }
  for (const face of faces) clipTo(face, ox, oz, part).forEach(piece => pen(material, faceUp(piece)));
}

const clipTo = (face: Face, ox: number, oz: number, part: { x0: number; x1: number; z0: number; z1: number }) =>
  clipBetween(face, 0, ox + part.x0, ox + part.x1).flatMap(piece => clipBetween(piece, 2, oz + part.z0, oz + part.z1));

/** A pond's bank and foam cut across a point of land with one slanted face, as the game's do. */
function drawPondPoint(pen: Pen, bands: readonly Band[], shape: Shape, ox: number, oz: number, part: { x0: number; x1: number; z0: number; z1: number }) {
  const px = (d: number) => shape.x < 0 ? ox + d : ox + TILE - d, pz = (d: number) => shape.z < 0 ? oz + d : oz + TILE - d;
  for (const { material, at, d0, d1, y0, y1 } of bands) {
    const u = px(0) + 256;
    const face = [vertex(px(d1), y1, pz(0), ...at(d1, u)), vertex(px(0), y1, pz(d1), ...at(d1, u + d1 * 1.5)),
      ...(d0 ? [vertex(px(0), y0, pz(d0), ...at(d0, u + d1 * 1.5)), vertex(px(d0), y0, pz(0), ...at(d0, u))] : [vertex(px(0), y0, pz(0), ...at(0, u + d1 * 0.75))])];
    clipTo(face, ox, oz, part).forEach(piece => pen(material, faceUp(piece)));
  }
}

const PUDDLE_EDGE: EdgeTexture = { material: "puddle", at: (d, along) => [32 - d * 15 / 16, along] };
const PUDDLE_CORNER: CornerTexture = { material: "puddle", at: (dx, dz) => [dx * 15 / 16, dz * 15 / 16] };
const MARSH_EDGE: EdgeTexture = { material: "marshEdge", at: (d, along) => [along, d] };
const MARSH_CORNER: CornerTexture = { material: "marshCorner", at: (dx, dz) => [dx, dz] };
const DEEP_EDGE: EdgeTexture = { material: "deepEdge", at: (d, along) => [along * 2, 6 + d * 26 / 16] };
const DEEP_CORNER: CornerTexture = { material: "deepCorner", at: (dx, dz) => [6 + dx * 26 / 16, 6 + dz * 26 / 16] };

/** Level edge art: straight runs, corner art, and mitred runs around points of land. */
function drawLevelEdge(pen: Pen, inWater: InWater, index: number, y: number, edge: EdgeTexture, corner: CornerTexture, fill: (rect: Rect) => void) {
  const ox = (index % 32 - 16) * TILE, oz = (Math.floor(index / 32) - 16) * TILE;
  for (const { shape, ...part } of waterShapes(inWater)) {
    if (shape.kind === "fill") fill({ x0: ox + part.x0, x1: ox + part.x1, z0: oz + part.z0, z1: oz + part.z1 });
    else if (shape.kind === "outer") {
      const at = (x: number, z: number) => vertex(ox + x, y, oz + z, ...corner.at(shape.x < 0 ? x : TILE - x, shape.z < 0 ? z : TILE - z));
      pen(corner.material, faceUp([at(part.x0, part.z0), at(part.x0, part.z1), at(part.x1, part.z1), at(part.x1, part.z0)]));
    } else drawBand(pen, { ...edge, d0: 0, d1: TILE, y0: y, y1: y }, shape, ox, oz, part);
  }
}

type Rect = { x0: number; x1: number; z0: number; z1: number };
/** Cover a set of grid cells with few rectangles: runs along x, then equal runs joined along z. */
export function coverRects(cells: Iterable<readonly [number, number]>): Rect[] {
  const rows = new Map<number, number[]>();
  for (const [x, z] of cells) rows.set(z, [...rows.get(z) ?? [], x]);
  const rects: Rect[] = [];
  let open: Rect[] = [];
  for (const z of [...rows.keys()].sort((a, b) => a - b)) {
    const xs = [...new Set(rows.get(z)!)].sort((a, b) => a - b), next: Rect[] = [];
    for (let i = 0; i < xs.length; i++) {
      let end = i;
      while (xs[end + 1] === xs[end] + 1) end++;
      const above = open.find(rect => rect.z1 === z && rect.x0 === xs[i] && rect.x1 === xs[end] + 1);
      if (above) { above.z1 = z + 1; next.push(above); }
      else { const rect = { x0: xs[i], x1: xs[end] + 1, z0: z, z1: z + 1 }; rects.push(rect); next.push(rect); }
      i = end;
    }
    open = next;
  }
  return rects;
}
const HALF = TILE / 2;
/** Rectangles in chunk units for areas made of quarter tiles. */
const coverQuarters = (areas: readonly Rect[]) => coverRects(areas.flatMap(rect => {
  const cells: [number, number][] = [];
  for (let z = rect.z0 / HALF; z < rect.z1 / HALF; z++) for (let x = rect.x0 / HALF; x < rect.x1 / HALF; x++) cells.push([x, z]);
  return cells;
})).map(rect => ({ x0: rect.x0 * HALF, x1: rect.x1 * HALF, z0: rect.z0 * HALF, z1: rect.z1 * HALF }));

/** A level sheet of repeating texture, aligned to the world so tiles and chunks continue each other. */
const sheet = ({ x0, x1, z0, z1 }: Rect, y: number, at: (x: number, z: number) => [number, number]): Face =>
  faceUp([[x0, z0], [x0, z1], [x1, z1], [x1, z0]].map(([x, z]) => vertex(x, y, z, ...at(x + 256, z + 256))));

/** `bank` names the ground the water lies in when it isn't grass: shores and banks take after it. On grass they are the game's own. */
export type WaterTile = WaterStyle & { ground: number; bank?: string };
export type WaterTiles = ReadonlyMap<number, WaterTile>;
/** Reads a water tile by its position in the chunk; positions outside 0–31 are in the neighbouring chunks. */
export type WaterAt = (x: number, z: number) => WaterTile | undefined;
type Role = "shallow" | "marsh" | "surf" | "edge" | "corner";

const joins = (a: WaterTile, b: WaterTile | undefined) => Boolean(b && b.border === a.border && Math.abs(b.ground - a.ground) < 0.1);

/** Where the surfable water and the ring around it lie: `ring` is every tile of either, `deep` the open water. */
function deepWater(at: WaterAt) {
  const body = (x: number, z: number): InWater => { const own = at(x, z); return (dx, dz) => Boolean(own && joins(own, at(x + dx, z + dz))); };
  // Deep water needs marsh between it and a grass edge; a pond's own bank is its ring.
  const candidate = (x: number, z: number) => { const tile = at(x, z); return Boolean(tile?.kind === "deep" && (tile.border === "cliff" || !touchesLand(body(x, z)))); };
  const near = (x: number, z: number, test: (x: number, z: number) => boolean): InWater => (dx, dz) => body(x, z)(dx, dz) && test(x + dx, z + dz);
  const deep = (x: number, z: number) => candidate(x, z) && !touchesLand(near(x, z, candidate));
  const ring = (x: number, z: number) => deep(x, z) || (candidate(x, z) && RING.some(([dx, dz]) => near(x, z, deep)(dx, dz)));
  return { body, deep, ring, inRing: (x: number, z: number) => near(x, z, ring), inDeep: (x: number, z: number) => near(x, z, deep) };
}

/** How a water tile behaves. You get on and off surfable water across a straight edge; corners only block. */
export function waterRole(at: WaterAt, x: number, z: number): Role | undefined {
  const tile = at(x, z);
  if (!tile) return undefined;
  if (tile.kind !== "deep") return tile.kind;
  const water = deepWater(at);
  if (water.deep(x, z)) return "surf";
  if (!water.ring(x, z)) return tile.border === "cliff" ? "corner" : "marsh";
  const inRing = water.inRing(x, z), inDeep = water.inDeep(x, z);
  const open = ([[0, -1], [0, 1], [-1, 0], [1, 0]] as const).filter(([dx, dz]) => !inRing(dx, dz));
  return open.length === 1 && inDeep(-open[0][0], -open[0][1]) ? "edge" : "corner";
}
const ROLE_TILES: Readonly<Record<Role, Gen5PermissionTileLike>> = { shallow: SHALLOW, marsh: MARSH, surf: SURF, edge: SURF_EDGE, corner: SURF_CORNER };

const waterPayload = (index: number, { border, kind, sky }: WaterStyle) =>
  index | (WATER_BORDERS.indexOf(border) << 10) | (WATER_KINDS.indexOf(kind) << 12) | (Number(sky) << 14);

/** The water tiles painted in a chunk, from their tags. */
export function readPlacedWater(file: Uint8Array) {
  const tiles = new Map<number, WaterStyle>();
  for (const { payload, member } of readBrushPieces(file, WATER_BRUSH).pieces.values()) {
    if (member !== 1 || payload === MERGED_PIECE_PAYLOAD) continue;
    const border = WATER_BORDERS[(payload >>> 10) & 3], kind = WATER_KINDS[(payload >>> 12) & 3];
    if (border && kind) tiles.set(payload & 1023, { border, kind, sky: Boolean(payload & (1 << 14)) });
  }
  return tiles;
}

/**
 * One chunk's water as brush pieces. `floor` is the walking height of any tile of the chunk: the sky reaches past the
 * hole under the ground around it, but not where that ground is low enough to show it.
 */
export function waterPieces(tiles: WaterTiles, at: WaterAt, template: WaterTemplate, floor: (index: number) => number | undefined = () => undefined): BrushPiece[] {
  const faces = new Map<Material, Face[]>();
  const pen: Pen = (material, face) => { const list = faces.get(material); if (list) list.push(face); else faces.set(material, [face]); };
  const fills = new Map<string, { material: Material; y: number; at: (x: number, z: number) => [number, number]; areas: Rect[] }>();
  const fill = (material: Material, y: number, texture: (x: number, z: number) => [number, number]) => (rect: Rect) => {
    const key = `${material}:${y}`, entry = fills.get(key);
    if (entry) entry.areas.push(rect);
    else fills.set(key, { material, y, at: texture, areas: [rect] });
  };
  const sky = new Map<string, { y: number; ground: number; cells: Set<string> }>();
  const water = deepWater(at);
  for (const [index, tile] of tiles) {
    const x = index % 32, z = Math.floor(index / 32), inWater = water.body(x, z);
    const ox = (x - 16) * TILE, oz = (z - 16) * TILE, whole = { x0: ox, x1: ox + TILE, z0: oz, z1: oz + TILE };
    const y = tile.ground + (tile.border === "cliff" ? 0 : PANE_LIFT);
    if (tile.border === "puddle") drawLevelEdge(pen, inWater, index, y, { ...PUDDLE_EDGE, material: shoreOf(tile, "puddle") }, { ...PUDDLE_CORNER, material: shoreOf(tile, "puddle") }, fill(shoreOf(tile, "puddle"), y, () => [15.5, 15.5]));
    else if (tile.border === "grass") {
      if (water.deep(x, z)) fill("deep", y, (px, pz) => [px * 2, pz * 2])(whole);
      else if (water.ring(x, z)) drawLevelEdge(pen, water.inRing(x, z), index, y, DEEP_EDGE, DEEP_CORNER, fill("deep", y, (px, pz) => [px * 2, pz * 2]));
      else drawLevelEdge(pen, inWater, index, y, { ...MARSH_EDGE, material: shoreOf(tile, "marshEdge") }, { ...MARSH_CORNER, material: shoreOf(tile, "marshCorner") }, fill("marsh", y, (px, pz) => [px, pz]));
    } else {
      // The surface runs under the bank, which hides it, so it stays one large sheet.
      const surface = y - POND_DROP;
      fill("pond", surface, (px, pz) => [px, pz])(whole);
      const bands: Band[] = [
        { material: bankOf(tile), d0: tile.bank ? LIP : 0, d1: 8, y0: y, y1: surface, at: (d, along) => [along, d] },
        { material: "foam", d0: 8, d1: 12, y0: surface, y1: surface - 4, at: (d, along) => [along, (d - 8) * 4] },
      ];
      for (const { shape, ...part } of waterShapes(inWater)) {
        if (shape.kind === "inner") drawPondPoint(pen, bands, shape, ox, oz, part);
        else if (shape.kind !== "fill") for (const band of bands) drawBand(pen, band, shape, ox, oz, part);
      }
    }
    if (!tile.sky) continue;
    const depth = tile.ground - SKY_DEPTH[tile.border], key = depth.toFixed(3);
    const bed = sky.get(key) ?? { y: depth, ground: tile.ground, cells: new Set<string>() };
    sky.set(key, bed);
    for (let dz = -SKY_REACH.north; dz <= SKY_REACH.south; dz++) for (let dx = -SKY_REACH.side; dx <= SKY_REACH.side; dx++) {
      const cx = x + dx, cz = z + dz, inside = cx >= 0 && cz >= 0 && cx < 32 && cz < 32;
      const low = inside && !tiles.has(cz * 32 + cx) ? floor(cz * 32 + cx) : undefined;
      if (low === undefined || low > tile.ground - 4) bed.cells.add(`${cx},${cz}`);
    }
  }
  for (const { material, y, at: texture, areas } of fills.values()) for (const rect of coverQuarters(areas)) pen(material, sheet(rect, y, texture));
  for (const { y, cells } of sky.values()) {
    for (const rect of coverRects([...cells].map(cell => cell.split(",").map(Number) as [number, number]))) {
      const units = { x0: (rect.x0 - 16) * TILE, x1: (rect.x1 - 16) * TILE, z0: (rect.z0 - 16) * TILE, z1: (rect.z1 - 16) * TILE };
      pen("sky", sheet(units, y, (px, pz) => [px / 2, pz / 2]));
    }
  }
  const parts = [...faces].map(([material, list]): BrushPart => {
    const part = template[material];
    ensure(part, "Missing water art.");
    return { ...part, faces: list };
  });
  // The first tile carries the chunk's faces; every tile carries its own tag (`writeTileBrush` splits them).
  return [...tiles].sort(([a], [b]) => a - b).map(([index, tile], i) => ({ payload: waterPayload(index, tile), parts: i ? [{ ...parts[0], faces: [] }] : parts }));
}

// ---------- The hole in the ground ----------

type Polygon = [number, number][];
/** Where a water tile keeps its ground, as convex polygons in chunk units: up to the waterline its shore is drawn with. */
export function shoreGround(tile: WaterTile, inWater: InWater, x: number, z: number): Polygon[] {
  const reach = tile.border !== "cliff" ? SHORE[tile.border] : tile.bank ? LIP : 0;
  if (!reach) return [];
  const ox = (x - 16) * TILE, oz = (z - 16) * TILE;
  return waterShapes(inWater).flatMap(({ shape, ...part }) => {
    // Corners measured from the land, then turned to the side it is on.
    const place = (points: Polygon) => points.map(([dx, dz]): [number, number] => [shape.x > 0 ? TILE - dx : dx, shape.z > 0 ? TILE - dz : dz]);
    const strips: Polygon[] = shape.kind === "edge" ? [shape.x ? [[0, 0], [reach, 0], [reach, TILE], [0, TILE]] : [[0, 0], [TILE, 0], [TILE, reach], [0, reach]]]
      : shape.kind === "inner" ? [tile.border === "cliff" ? [[0, 0], [reach, 0], [0, reach]] : [[0, 0], [reach, 0], [reach, reach], [0, reach]]]
      // The marsh's corner art cuts the corner off; the others follow both sides.
      : shape.kind === "outer" && tile.border === "grass" ? [[[0, 0], [TILE, 0], [TILE, reach], [reach, TILE]], [[0, 0], [reach, TILE], [0, TILE]]]
      : shape.kind === "outer" ? [[[0, 0], [TILE, 0], [TILE, reach], [0, reach]], [[0, reach], [reach, reach], [reach, TILE], [0, TILE]]]
      : [];
    return strips.map(place).flatMap(polygon => clipPolygon(polygon, part)).map(polygon => polygon.map(([px, pz]): [number, number] => [ox + px, oz + pz]));
  });
}

/** A polygon's part inside a rectangle. */
function clipPolygon(polygon: Polygon, { x0, x1, z0, z1 }: Rect): Polygon[] {
  const flat = polygon.map(([x, z]): BrushVertex => ({ position: [x, 0, z] }));
  return clipInside(flat, [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]).map(face => face.map(({ position }): [number, number] => [position[0], position[2]]));
}

/**
 * The ground's own display lists before the brush cut them, by shape name. While `cut` is still what the chunk holds,
 * the hole is always cut afresh from `original`, so erasing water brings the ground back byte for byte.
 */
export type GroundShapes = Record<string, { original: Uint8Array; cut: Uint8Array }>;
const tileUnits = (rect: Rect): Rect => ({ x0: (rect.x0 - 16) * TILE, x1: (rect.x1 - 16) * TILE, z0: (rect.z0 - 16) * TILE, z1: (rect.z1 - 16) * TILE });
/** A tile to cut the ground from. Positions outside 0–31 are in the neighbouring chunks, whose tiles this chunk's ground can reach over. */
/** `keep` is the ground left along the shore. */
export type HoleTile = { x: number; z: number; ground: number; keep?: Polygon[] };
/** Terrain between the sky and a tile above the ground goes with the ground: paths, grass tufts, flowers. */
const GROUND_BELOW = 2, GROUND_ABOVE = 16, STANDING = 40;

/** How many tiles a chunk's own ground can reach over its border. */
const OVERHANG = 2;

type Hole = { ground: number; rects: Rect[]; keep: Polygon[] };
function holesOf(tiles: readonly HoleTile[]): Hole[] {
  const byGround = new Map<number, [number, number][]>();
  const keep = new Map<number, Polygon[]>();
  for (const tile of tiles) {
    byGround.set(tile.ground, [...byGround.get(tile.ground) ?? [], [tile.x, tile.z]]);
    if (tile.keep?.length) keep.set(tile.ground, [...keep.get(tile.ground) ?? [], ...tile.keep]);
  }
  return [...byGround].map(([ground, cells]) => ({ ground, rects: coverRects(cells).map(tileUnits), keep: keep.get(ground) ?? [] }));
}
const LEVEL = { x0: -Infinity, x1: Infinity, z0: -Infinity, z1: Infinity };
/**
 * The part of a hole that takes a face with it, or nothing. What lies on the ground is cut at the hole's edge. A taller
 * card standing in the hole (a row of lavender) leans over other tiles, so it goes by its foot: cut only along its run.
 */
function reachOf(face: Face, ground: number, hole: Rect): Rect | undefined {
  const heights = face.map(v => v.position[1]), low = Math.min(...heights), high = Math.max(...heights);
  if (low < ground - SKY_DEPTH.cliff - 1) return undefined;
  // Some maps keep a second, hidden floor a little lower. It goes too, and a bit further north, or it would show under the rim.
  if (high < ground - GROUND_BELOW) return { ...hole, z0: hole.z0 - (ground - low) * 1.3 };
  if (high <= ground + GROUND_ABOVE) return hole;
  if (low > ground + GROUND_BELOW * 2 || high > ground + STANDING) return undefined;
  const foot = face.filter(v => v.position[1] < low + 1), xs = foot.map(v => v.position[0]), zs = foot.map(v => v.position[2]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)], middleX = (x0 + x1) / 2, middleZ = (z0 + z1) / 2;
  if (x1 - x0 >= z1 - z0) return middleZ > hole.z0 && middleZ < hole.z1 && x1 > hole.x0 && x0 < hole.x1 ? { ...LEVEL, x0: hole.x0, x1: hole.x1 } : undefined;
  return middleX > hole.x0 && middleX < hole.x1 && z1 > hole.z0 && z0 < hole.z1 ? { ...LEVEL, z0: hole.z0, z1: hole.z1 } : undefined;
}
const overlaps = (face: Face, r: Rect) => {
  const xs = face.map(v => v.position[0]), zs = face.map(v => v.position[2]);
  return Math.min(...xs) < r.x1 - 0.01 && Math.max(...xs) > r.x0 + 0.01 && Math.min(...zs) < r.z1 - 0.01 && Math.max(...zs) > r.z0 + 0.01;
};

/** What a brush cuts from the ground: which shapes, and how a hole takes a face. */
export type GroundCutter = { tool: string; what: string; touches?: (shape: number) => boolean; reach: (face: Face, ground: number, hole: Rect, shape: number) => Rect | undefined };
const WATER_CUTTER: GroundCutter = { tool: WATER_BRUSH.tool, what: "Cutting the ground for this water", reach: reachOf };

type ShapeReach = (face: Face, ground: number, hole: Rect) => Rect | undefined;
function cutHoles(faces: readonly Face[], holes: readonly Hole[], reachOf: ShapeReach) {
  let changed = false;
  const kept: Face[] = [], pieces: Face[] = [];
  for (const face of faces) {
    let parts: Face[] = [face], touched = false;
    for (const { ground, rects } of holes) for (const hole of rects) {
      const rect = reachOf(face, ground, hole);
      if (rect && parts.some(part => overlaps(part, rect))) { parts = parts.flatMap(part => cutRect(part, rect)); touched = true; }
    }
    if (touched) {
      changed = true;
      pieces.push(...parts);
      // The floor itself, with the paths and shadows lying on it, stays along the shore.
      for (const { ground, keep } of holes) if (face.every(v => Math.abs(v.position[1] - ground) <= GROUND_BELOW)) for (const polygon of keep) pieces.push(...clipInside(face, polygon));
    }
    else kept.push(face);
  }
  return { changed, faces: [...kept, ...mergeBrushFaces(pieces)] };
}
const insideHoles = (faces: readonly Face[], holes: readonly Hole[], reachOf: ShapeReach) => faces.flatMap(face => holes.flatMap(({ ground, rects }) => rects.flatMap(hole => {
  const r = reachOf(face, ground, hole);
  return r ? clipBetween(face, 0, r.x0, r.x1).flatMap(piece => clipBetween(piece, 2, r.z0, r.z1)) : [];
})));

/** Leave out lighting and texture commands that only repeat what the GPU already holds: a whole floor is written again for one hole. */
function dropRepeats(commands: readonly GpuCommand[]) {
  const out: GpuCommand[] = [];
  let held = "", texture: number | undefined, lighting: GpuCommand[] = [];
  for (const command of commands) {
    if (command.op === 0x20 || command.op === 0x21) { lighting.push(command); continue; }
    if (command.op === 0x22) {
      if (command.params[0] === texture) continue;
      texture = command.params[0];
    }
    if (command.op === 0x23 && lighting.length) {
      const next = lighting.map(({ op, params }) => `${op}:${params[0]}`).join();
      // Lighting has to come before the vertex; the texture coordinate already written may stay ahead of it.
      if (next !== held) out.push(...lighting);
      held = next;
      lighting = [];
    }
    out.push(command);
  }
  return out;
}

/** A reloaded pond has no copy of the faces it cut away. Extend the nearest
 * level terrain across the gap using its own material, lighting and UVs. */
function fillPondFloor(layout: ReturnType<typeof terrainModelLayout>, tiles: HoleTile[]) {
  const fills = new Map<string, { faces: Face[]; holes: Hole[] }>();
  if (!tiles.length) return fills;
  const floors = layout.shapes.flatMap(({ name, list }) => isBrushShape(name) ? [] :
    decodeFaces(list, layout.scale).flatMap(face => {
      const y = face[0].position[1];
      if (!face.every(v => Math.abs(v.position[1] - y) < 0.5 && v.texcoord !== undefined)) return [];
      const xs = face.map(v => v.position[0]), zs = face.map(v => v.position[2]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
      if (x1 - x0 < TILE / 2 || z1 - z0 < TILE / 2) return [];
      const uv = mapping(face);
      return uv ? [{ name, y, x0, x1, z0, z1, uv, light: face[0] }] : [];
    }));
  for (const { ground, rects } of holesOf(tiles)) for (const rect of rects) {
    const x = (rect.x0 + rect.x1) / 2, z = (rect.z0 + rect.z1) / 2;
    const distance = (f: typeof floors[number]) => Math.hypot(Math.max(0, f.x0 - x, x - f.x1), Math.max(0, f.z0 - z, z - f.z1)) + Math.abs(f.y - ground) * TILE;
    let near: typeof floors[number] | undefined;
    for (const floor of floors) if (Math.abs(floor.y - ground) <= FLOOR_SLACK && (!near || distance(floor) < distance(near))) near = floor;
    if (!near) continue;
    const { name, y, light, uv } = near;
    const face = sheet(rect, y, (s, t) => [evaluate(uv.u, s - 256, t - 256), evaluate(uv.v, s - 256, t - 256)]);
    const entry = fills.get(name) ?? { faces: [], holes: [] };
    entry.faces.push(face.map(({ position, texcoord }) => ({ ...light, position, texcoord })));
    entry.holes.push({ ground: y, rects: [rect], keep: [] });
    fills.set(name, entry);
  }
  return fills;
}

/** Cut the ground under `after`, putting back what `before` had cut and `after` no longer needs. */
export function cutGround(modelFile: Uint8Array, before: readonly HoleTile[], after: readonly HoleTile[], saved: GroundShapes = {}, { tool, what, touches, reach: reachIn }: GroundCutter = WATER_CUTTER, fill: HoleTile[] = []): { file: Uint8Array; shapes: GroundShapes } {
  const layout = terrainModelLayout(modelFile, tool);
  const encode = (faces: Face[]) => faces.length ? packGrassCommands(dropRepeats(encodeFaceCommands(faces, layout.scale, tool))) : new Uint8Array(4);
  const fills = fillPondFloor(layout, fill);
  const holes = holesOf(after), old = holesOf(before), shapes: GroundShapes = {}, lists = new Map<string, Uint8Array>();
  const delta = { vertices: 0, polygons: 0, quads: 0 };
  for (const [index, { name, list }] of layout.shapes.entries()) {
    if (isBrushShape(name) || shapes[name] || (touches && !touches(index))) continue;
    const base = saved[name], reach: ShapeReach = (face, ground, hole) => reachIn(face, ground, hole, index);
    let original = base?.original ?? list;
    // Another tool changed this shape since: its version, with the ground under the old water put back, is the new original.
    if (base && !equalMapBytes(base.cut, list)) original = encode([...cutHoles(decodeFaces(list, layout.scale), old.map(hole => ({ ...hole, keep: [] })), reach).faces, ...insideHoles(decodeFaces(base.original, layout.scale), old, reach)]);
    const patches = fills.get(name);
    if (patches) {
      // Remove remaining strips of the same floor around the former shore to avoid z-fighting.
      const kept = cutHoles(decodeFaces(original, layout.scale), patches.holes, (face, ground, rect) =>
        face.every(v => Math.abs(v.position[1] - ground) <= FLOOR_SLACK) ? rect : undefined);
      original = encode([...kept.faces, ...patches.faces]);
    }
    const cut = holes.length ? cutHoles(decodeFaces(original, layout.scale), holes, reach) : { changed: false, faces: [] };
    const next = cut.changed ? encode(cut.faces) : original;
    if (cut.changed) shapes[name] = { original: original.slice(), cut: next.slice() };
    if (equalMapBytes(next, list)) continue;
    const was = countDisplayList(list), now = countDisplayList(next);
    delta.vertices += now.vertices - was.vertices;
    delta.polygons += now.polygons - was.polygons;
    delta.quads += now.quads - was.quads;
    lists.set(name, next);
  }
  if (!lists.size) return { file: modelFile, shapes };
  ensure(readU16(layout.original, 38) + delta.polygons <= 2048 && readU16(layout.original, 36) + delta.vertices <= 6144,
    `${what} would pass the DS geometry limit for the chunk. Try a simpler outline or a smaller area.`);
  const next = { ...layout, shapes: layout.shapes.map(shape => ({ ...shape, list: lists.get(shape.name) ?? shape.list })) };
  return { file: writeTerrainModel(modelFile, next, layout.sbc, delta), shapes };
}

/** How far the drawn floor may lie from the walking height: caves draw theirs two units under it. */
const FLOOR_SLACK = 4;
type Floor = { ground: number; textures: string[] };
/** What lies on each tile of a chunk: its level drawn floor, with the textures drawn there from the top down, or why there is none to cut. */
function groundReader(modelFile: Uint8Array, uncut: GroundShapes = {}) {
  const layout = terrainModelLayout(modelFile, WATER_BRUSH.tool), records = materialRecords(modelFile), { draws } = shapeMaterials(modelFile);
  const native: { face: Face; texture: string }[] = [], painted: Face[] = [];
  layout.shapes.forEach(({ name, list }, shape) => {
    if (name.startsWith(WATER_BRUSH.prefixes[1])) return;
    if (isBrushShape(name)) { painted.push(...decodeFaces(list, layout.scale)); return; }
    const saved = uncut[name], record = records[draws.find(draw => draw.shape === shape)?.material ?? -1];
    const texture = floorKey(record?.textureName, record?.paletteName);
    for (const face of decodeFaces(saved && equalMapBytes(saved.cut, list) ? saved.original : list, layout.scale)) native.push({ face, texture });
  });
  return (index: number, walk: number): Floor | "no-ground" | "occupied" => {
    const [rect] = coverRects([[index % 32, Math.floor(index / 32)]]).map(tileUnits), inner = { x0: rect.x0 + 1, x1: rect.x1 - 1, z0: rect.z0 + 1, z1: rect.z1 - 1 };
    if (painted.some(face => overlaps(face, inner) && face.some(v => v.position[1] < walk + TILE))) return "occupied";
    const middle = { x0: rect.x0 + 7, x1: rect.x0 + 9, z0: rect.z0 + 7, z1: rect.z0 + 9 };
    const floors = native.flatMap(({ face, texture }) => {
      const heights = face.map(v => v.position[1]), y = Math.max(...heights);
      return y - Math.min(...heights) < 0.5 && Math.abs(y - walk) <= FLOOR_SLACK && overlaps(face, middle)
        && clipBetween(face, 0, middle.x0, middle.x1).some(piece => clipBetween(piece, 2, middle.z0, middle.z1).length) ? [{ y, texture }] : [];
    });
    if (!floors.length) return "no-ground";
    return { ground: snapGround(Math.min(...floors.map(floor => floor.y))), textures: [...new Set(floors.sort((a, b) => b.y - a.y).map(floor => floor.texture))] };
  };
}

// ---------- Donor art ----------

type Bank = ReturnType<typeof readNitroResources>;
type Assets = { template: WaterTemplate; banks: Map<Material, Record<MatrixSeason, Bank>>; srt: Map<Material, Uint8Array> };
const stock = new WeakMap<Uint8Array, Assets>();

function waterAssets(source: Uint8Array, rom: NintendoDSRom): Assets {
  let assets = stock.get(source);
  if (assets) return assets;
  const maps = new NARC(rom.getFileByName(MAPS_PATH)).files, tracks = new NARC(rom.getFileByName(SRT_PATH)).files, areas = rom.getFileByName(AREA_PATH);
  const template: Partial<Record<Material, BrushPart>> = {}, banks: Assets["banks"] = new Map(), srt: Assets["srt"] = new Map();
  for (const donor of [PINWHEEL, ROUTE_8, ROUTE_3]) {
    const materials = (Object.keys(MATERIALS) as (keyof typeof MATERIALS)[]).filter(key => MATERIALS[key].donor === donor);
    ensure(maps[donor.map]?.length, "The source ROM is missing a water donor map.");
    const parts = nativeFaces(extractGameFreakContainer(maps[donor.map]).files[0], materials.map(key => MATERIALS[key].name), WATER_BRUSH.tool);
    const index = parseAreaHeader(areas, seasonalAreaId("BW2", donor.area, "spring")).srtAnimeIdx, track = tracks[index];
    const animated = new Set(index !== 255 && track?.length ? srtTrackNames(track) : []);
    const textures = materials.map(key => {
      const part = parts.find(entry => entry.record.name === MATERIALS[key].name);
      ensure(part?.record.textureName, `The source ROM's water donor (map ${donor.map}) is not the vanilla map.`);
      template[key] = { record: part.record, shapeHeader: part.shapeHeader, faces: [], nativeName: animated.has(part.record.name) };
      if (animated.has(part.record.name)) srt.set(key, track);
      return part.record.textureName;
    });
    const own = donorSeasonBanks(rom, "BW2", donor.area, textures, "water"), packs = new NARC(rom.getFileByName(MAP_TEXTURES_PATH)).files;
    // Icirrus's marsh freezes over, so winter has no art of its own and uses spring's.
    const winter = readNitroResources(packs[parseAreaHeader(areas, seasonalAreaId("BW2", donor.area, "winter")).texturesId]);
    const bank = textures.every(name => winter.textures.some(texture => texture.name === name)) ? own : { ...own, winter: own.spring };
    for (const key of materials) banks.set(key, bank);
  }
  stock.set(source, assets = { template, banks, srt });
  return assets;
}

// ---------- Strokes ----------

/** `ground` is the height the floor was drawn at, `walk` the one it was walked on, and `bank` the bare ground a pond was dug in (empty on grass). */
type SavedTile = { style: WaterStyle; ground: number; walk: number; bank?: string; primary: Uint8Array; secondary?: Uint8Array };
export type ChunkWater = { tiles: Record<number, SavedTile>; ground?: GroundShapes };
export type MapWaterOriginals = Record<number, ChunkWater>;
export type WaterSkipReason = TreeSkipReason | "no-ground" | "missing-original-permissions";
/** `surf` counts the painted tiles that ended up open, surfable water; `stillAreas` as for the
 * object brush. `noEncounters` marks surfable water on a map with no encounter file, where the game never offers Surf. */
export type WaterStroke = BrushStroke<"paint" | "erase", WaterSkipReason, ChunkWater> & { animations?: BrushFileChange; stillAreas?: number; surf?: number; noEncounters?: boolean };

const RECORD = 8;
const tileRecord = (per: Uint8Array, index: number) => per.slice(4 + index * RECORD, 4 + index * RECORD + RECORD);

/** A tile's collision record with its behaviour replaced and, for a pond, its floor lowered to the water. */
function waterRecord(original: Uint8Array, index: number, walk: number, border: WaterBorder, role: Role) {
  const record = original.slice(), { tileClass, flags } = ROLE_TILES[role];
  if (border === "cliff") {
    const { slope, distance, error } = encodeGen5Plane({ x0: 0, y0: 0, x1: 0, y1: 0, a: 0, b: 0, c: (walk - POND_DROP) / TILE }, index, "BW2");
    ensure(error * TILE < 0.75, "This ground's height can't hold a pond below it.");
    writeU16(record, 0, slope * 4);
    writeU16(record, 2, distance);
  }
  writeU16(record, 4, tileClass);
  writeU16(record, 6, flags);
  return record;
}

/** The tiles of a stroke, plus everything the drag went around: drawing an outline paints the whole body of water. */
export function fillWaterOutline(tiles: readonly Map3dTile[]): Map3dTile[] {
  if (tiles.length < 4) return [...tiles];
  const points = tiles.map(tile => [tile.matrixX * 32 + tile.tileX, tile.matrixY * 32 + tile.tileY] as const);
  const key = (x: number, z: number) => `${x},${z}`;
  const enclosed = (walls: ReadonlySet<string>) => {
    const xs = points.map(p => p[0]), zs = points.map(p => p[1]);
    const x0 = Math.min(...xs) - 1, x1 = Math.max(...xs) + 1, z0 = Math.min(...zs) - 1, z1 = Math.max(...zs) + 1;
    const outside = new Set([key(x0, z0)]), queue: [number, number][] = [[x0, z0]];
    for (let next = queue.pop(); next; next = queue.pop()) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = next[0] + dx, z = next[1] + dz;
      if (x < x0 || x > x1 || z < z0 || z > z1 || outside.has(key(x, z)) || walls.has(key(x, z))) continue;
      outside.add(key(x, z));
      queue.push([x, z]);
    }
    const inside: [number, number][] = [];
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) if (!outside.has(key(x, z)) && !walls.has(key(x, z))) inside.push([x, z]);
    return inside;
  };
  const drawn = new Set(points.map(([x, z]) => key(x, z)));
  let inside = enclosed(drawn);
  const [first, last] = [points[0], points[points.length - 1]], gap = Math.max(Math.abs(first[0] - last[0]), Math.abs(first[1] - last[1]));
  if (gap > 1 && gap <= 3) {
    // A hand-drawn loop that stops just short of its start.
    const bridge = Array.from({ length: gap - 1 }, (_, i) => [Math.round(last[0] + (first[0] - last[0]) * (i + 1) / gap), Math.round(last[1] + (first[1] - last[1]) * (i + 1) / gap)] as [number, number]);
    const closed = enclosed(new Set([...drawn, ...bridge.map(([x, z]) => key(x, z))]));
    if (closed.length > inside.length + gap) inside = [...bridge.filter(([x, z]) => !drawn.has(key(x, z))), ...closed];
  }
  return [...tiles, ...inside.map(([x, z]) => ({ matrixX: Math.floor(x / 32), matrixY: Math.floor(z / 32), tileX: x & 31, tileY: z & 31 }))];
}

/**
 * Bind the water's textures in every pack that draws the chunks. An area that already has a texture of this name and
 * size has its own version of the same water, which the brush uses; other clashes get a renamed copy.
 */
function bindWater(materials: readonly Material[], assets: Assets, packs: readonly Pack[]) {
  return materials.map(key => {
    const { record } = waterArt(assets, key);
    const own = packs.every(pack => {
      const { bank } = pack, donors = waterDonor(assets, key, pack);
      const texture = bank.textures.find(entry => entry.name === record.textureName), donor = donors.textures.find(entry => entry.name === record.textureName);
      return texture && donor && texture.params.width() === donor.params.width() && texture.params.height() === donor.params.height()
        && texture.params.format() === donor.params.format() && bank.palettes.some(entry => entry.name === record.paletteName);
    });
    return { key, own, ...(own ? { record, binding: undefined } : stampBindings([record], packs.map(pack => ({ bank: pack.bank, donor: waterDonor(assets, key, pack) })))[0]) };
  });
}

type Pack = { bank: Bank; season: MatrixSeason };
const bankGround = (key: Material) => key.startsWith("bank:") ? key.slice(5) : undefined;
/** The native texture a shore material is made from, and whether it is the version for bare ground. */
function shoreSource(key: Material) {
  const bare = key.endsWith(":bare"), base = (bare ? key.slice(0, -5) : key) as keyof typeof MATERIALS, source = MATERIALS[base]?.name;
  return source && isShoreTexture(source) ? { base, source, bare } : undefined;
}
/** A material's donor part; shores and coloured banks go by names of their own. */
function waterArt(assets: Assets, key: Material): BrushPart {
  const renamed = (part: BrushPart, name: string, textureName: string, paletteName: string) => ({ ...part, record: { ...part.record, name, textureName, paletteName } });
  const ground = bankGround(key), shore = shoreSource(key);
  if (ground !== undefined) return renamed(assets.template.bank!, bankName(ground), SHORE_TEXTURES.gake1_1, bankName(ground));
  if (!shore) return assets.template[key]!;
  const name = shore.bare ? bareShore(SHORE_TEXTURES[shore.source]) : SHORE_TEXTURES[shore.source];
  return renamed(assets.template[shore.base]!, name, name, `${name}_pl`);
}
const GRASS_FLOORS = ["ue_grass00|ue_grass00_pl", "grass01ax|grass01ax_pl"], SKY = `${MATERIALS.sky.name}|${MATERIALS.sky.name}_pl`;
/** The pack a material's textures come from, made to suit the pack it goes to. */
function waterDonor(assets: Assets, key: Material, { bank, season }: Pack): Bank {
  const ground = bankGround(key), shore = shoreSource(key);
  if (ground !== undefined) return bareBank(assets.banks.get("bank")!.spring, bankName(ground), floorTone(bank, ground));
  if (!shore) return assets.banks.get(key)![season];
  // An area's own copy of the art has the colours its grass goes with; art from elsewhere is matched to the grass here.
  const donor = assets.banks.get(shore.base)![season], layout = donor.textures.find(entry => entry.name === shore.source)!;
  const own = bank.textures.find(entry => entry.name === shore.source && equalMapBytes(entry.data1, layout.data1)) && bank.palettes.some(entry => entry.name === `${shore.source}_pl`);
  const grass = GRASS_FLOORS.map(floor => floorTone(bank, floor)).find(Boolean), sky = floorTone(bank, SKY) ?? floorTone(assets.banks.get("sky")![season], SKY)!;
  return shoreBank(own ? bank : donor, shore.source, sky, { bare: shore.bare, local: own && grass && isGrassTone(grass) ? undefined : grass });
}

type Chunk = { bin: ReturnType<typeof readGen5MapBin>; tiles: Map<number, WaterTile>; before: Map<number, WaterTile>; saved: Record<number, SavedTile>; look?: ReturnType<typeof groundReader>; changed: Set<number>; outdated: boolean };

/** Paint (`style`) or erase (no style) still water on the tiles, in every seasonal variant of their chunks. */
export async function strokeMapWater(project: ProjectState, scene: Map3dSceneData, tiles: readonly Map3dTile[], given: WaterStyle | undefined, { isCurrent = () => true }: { isCurrent?: () => boolean } = {}): Promise<WaterStroke> {
  const { result, skip } = startBrushStroke<WaterStroke>(emptyBrushStroke(given ? "paint" : "erase"));
  const style = given && usableWaterStyle(given);
  if (!tiles.length) return result;
  ensure(project.session.baseRom === "BW2", "Water is available in Black 2 and White 2.");
  const context = await mapBrushContext(project, scene, isCurrent, "water");
  ensure(isCurrent(), "The map changed during the water stroke. Try again.");
  const { game, source, rom, maps, textureId } = context;
  const textureStore = project.narcs.map_textures
    ?? createNarcStore("map_textures", MAP_TEXTURES_PATH, textureId, new NARC(getRomFileBytes(project, rom, textureId)));
  const chunks = new Map<number, Chunk>();
  const chunk = (id: number) => {
    let entry = chunks.get(id);
    if (!entry) {
      const bin = readGen5MapBin(maps.rawFiles[id]), found = readPlacedWater(bin.files[0]);
      // Saved tiles whose water is gone (the terrain was imported again, say) no longer describe the map.
      const saved: Record<number, SavedTile> = Object.fromEntries(Object.entries(project.mapWaterOriginals?.[id]?.tiles ?? {}).filter(([index]) => found.has(Number(index))));
      const placed = new Map([...found].map(([index, style]): [number, WaterTile] => [index, { ...style,
        ground: saved[index]?.ground ?? snapGround(cornerHeights(bin.files[1], index, game)[0]) + (style.border === "cliff" ? POND_DROP : 0), ...(saved[index]?.bank ? { bank: saved[index].bank } : {}) }]));
      const outdated = terrainModelLayout(bin.files[0], WATER_BRUSH.tool).shapes.some(({ name, list }) => list.length > 4 && name.startsWith(WATER_BRUSH.prefixes[1]) && isOldShore(name.slice(3)));
      chunks.set(id, entry = { bin, tiles: placed, before: new Map(placed), saved, changed: new Set(), outdated });
    }
    return entry;
  };
  // Every seasonal variant of a matrix cell holds the same water; one list of map IDs per cell the stroke needs.
  const cells = new Map<string, { id: number; season?: MatrixSeason }[] | undefined>();
  const cellIds = (matrixX: number, matrixY: number) => {
    const key = `${matrixX},${matrixY}`;
    if (!cells.has(key)) {
      const present = scene.chunks.some(entry => entry.matrixX === matrixX && entry.matrixY === matrixY);
      const variants = present ? [...brushDestinations(scene, [{ matrixX, matrixY, tileX: 0, tileY: 0 }], context, () => undefined)][0]?.variants : undefined;
      cells.set(key, variants?.every(({ id }) => maps.rawFiles[id]?.length) ? variants : undefined);
    }
    return cells.get(key);
  };
  /** The ground a tile's bank takes its colour from: the topmost solid floor, or nothing on grass. */
  let springBank: Bank | undefined;
  const bareGround = (textures: readonly string[]) => {
    springBank ??= readNitroResources(textureStore.rawFiles[context.packFor(context.sourceArea, "spring")]);
    const solid = textures.map(key => ({ key, tone: floorTone(springBank!, key) })).find(({ tone }) => tone);
    return solid && !isGrassTone(solid.tone!) ? solid.key : "";
  };
  const edited = new Map<string, { matrixX: number; matrixY: number; tiles: Set<number> }>();
  for (const tile of tiles) {
    const [target] = brushDestinations(scene, [tile], context, skip);
    if (!target) continue;
    const { tileIndex, variants } = target;
    if (!cellIds(tile.matrixX, tile.matrixY)) { skip("missing-map"); continue; }
    const current = chunk(variants[0].id);
    if (style) {
      const now = current.tiles.get(tileIndex);
      if (now && now.border === style.border && now.kind === style.kind && now.sky === style.sky && variants.every(({ id }) => chunk(id).saved[tileIndex]?.bank !== undefined && !chunk(id).outdated)) continue;
      let failure: { reason: WaterSkipReason; season?: MatrixSeason } | undefined;
      const grounds = new Map<number, { ground: number; walk: number; bank: string }>();
      for (const { id, season } of variants) {
        const entry = chunk(id), water = entry.tiles.get(tileIndex);
        if (underSpan(project, id, [tileIndex])) { failure = { reason: "occupied", season }; break; }
        entry.look ??= groundReader(entry.bin.files[0], project.mapWaterOriginals?.[id]?.ground);
        if (water) {
          const known = entry.saved[tileIndex];
          if (!known) { failure = { reason: "missing-original-permissions", season }; break; }
          const under = known.bank === undefined ? entry.look(tileIndex, known.walk) : undefined;
          grounds.set(id, { ground: known.ground, walk: known.walk, bank: known.bank ?? (typeof under === "object" ? bareGround(under.textures) : "") });
          continue;
        }
        const site = treeSite(entry.bin, [tileIndex], game, { allowSnow: true });
        if (typeof site === "string") { failure = { reason: site, season }; break; }
        const look = entry.look(tileIndex, site.ground);
        if (typeof look === "string") { failure = { reason: look, season }; break; }
        grounds.set(id, { ground: look.ground, walk: site.ground, bank: bareGround(look.textures) });
      }
      if (failure) { skip(failure.reason, failure.season); continue; }
      for (const { id } of variants) {
        const entry = chunk(id), files = entry.bin.files, { ground, walk, bank } = grounds.get(id)!;
        entry.saved[tileIndex] = { ...(entry.saved[tileIndex] ?? { primary: tileRecord(files[1], tileIndex), ...(entry.bin.placements === 3 ? { secondary: tileRecord(files[2], tileIndex) } : {}) }), style, ground, walk, bank };
        entry.tiles.set(tileIndex, { ...style, ground, ...(bank ? { bank } : {}) });
        entry.changed.add(tileIndex);
      }
    } else {
      if (!current.tiles.has(tileIndex)) continue; // A drag crosses plenty of tiles with no water.
      for (const { id } of variants) if (chunk(id).tiles.delete(tileIndex)) chunk(id).changed.add(tileIndex);
    }
    const key = `${tile.matrixX},${tile.matrixY}`, cell = edited.get(key) ?? { matrixX: tile.matrixX, matrixY: tile.matrixY, tiles: new Set<number>() };
    cell.tiles.add(tileIndex);
    edited.set(key, cell);
    result.count++;
  }
  if (!edited.size) return result;

  if (style?.border === "cliff") {
    // One bank colour for the pond, so its bank stays a few long faces with one palette: that of the pond it joins, or of most of its ground.
    const votes = new Map<string, number>();
    for (const { tiles: water, changed } of chunks.values()) for (const index of changed) {
      const tile = water.get(index);
      if (!tile?.bank) continue;
      votes.set(tile.bank, (votes.get(tile.bank) ?? 0) + 1);
      const x = index % 32;
      for (const near of [x > 0 ? index - 1 : -1, x < 31 ? index + 1 : -1, index - 32, index + 32]) {
        const beside = changed.has(near) ? undefined : water.get(near);
        if (beside?.bank && joins(tile, beside)) votes.set(beside.bank, (votes.get(beside.bank) ?? 0) + 1024);
      }
    }
    const [bank] = [...votes].sort((a, b) => b[1] - a[1])[0] ?? [];
    if (bank) for (const { tiles: water, changed, saved } of chunks.values()) for (const index of changed) {
      const tile = water.get(index);
      if (tile?.bank) { water.set(index, { ...tile, bank }); saved[index] = { ...saved[index], bank }; }
    }
  }

  // Outlines reach across chunk borders, and deep water looks three tiles out: redraw neighbours with water that close.
  // Neighbours without water are redrawn too, as their ground can reach a little over the border into the hole.
  const redraw = new Map<string, { matrixX: number; matrixY: number }>();
  const reach = 4;
  for (const { matrixX, matrixY, tiles: changed } of edited.values()) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const near = !dx && !dy || [...changed].some(index => {
      const x = index % 32, z = Math.floor(index / 32);
      return (dx < 0 ? x < reach : dx > 0 ? x >= 32 - reach : true) && (dy < 0 ? z < reach : dy > 0 ? z >= 32 - reach : true);
    });
    const variants = near ? cellIds(matrixX + dx, matrixY + dy) : undefined;
    if (variants) redraw.set(`${matrixX + dx},${matrixY + dy}`, { matrixX: matrixX + dx, matrixY: matrixY + dy });
  }

  const drawn = new Map<number, { entry: Chunk; at: WaterAt; holes: (side: "tiles" | "before") => HoleTile[] }>();
  for (const { matrixX, matrixY } of redraw.values()) for (const [slot, { id }] of cellIds(matrixX, matrixY)!.entries()) {
    if (drawn.has(id)) continue;
    const read = (x: number, z: number, side: "tiles" | "before") => {
      if (x >= 0 && z >= 0 && x < 32 && z < 32) return chunk(id)[side].get(z * 32 + x);
      const variants = cellIds(matrixX + Math.floor(x / 32), matrixY + Math.floor(z / 32));
      return variants && chunk((variants[slot] ?? variants[0]).id)[side].get((z & 31) * 32 + (x & 31));
    };
    const holes = (side: "tiles" | "before") => {
      const found: HoleTile[] = [];
      for (let z = -OVERHANG; z < 32 + OVERHANG; z++) for (let x = -OVERHANG; x < 32 + OVERHANG; x++) {
        const tile = read(x, z, side);
        if (tile?.sky) found.push({ x, z, ground: tile.ground, keep: shoreGround(tile, (dx, dz) => joins(tile, read(x + dx, z + dz, side)), x, z) });
      }
      return found;
    };
    drawn.set(id, { entry: chunk(id), at: (x, z) => read(x, z, "tiles"), holes });
  }

  const watered = new Set([...drawn].filter(([, { entry }]) => entry.tiles.size || entry.before.size).map(([id]) => id));
  const assets = waterAssets(source, rom), used = new Set<Material>();
  for (const { entry } of drawn.values()) for (const tile of entry.tiles.values()) for (const material of materialsOf(tile)) used.add(material);
  const packs = [...texturePacksFor(project, context, watered)].map(([id, season]) => {
    const bytes = textureStore.rawFiles[id];
    ensure(bytes, `Map texture pack ${id} is missing.`);
    const bank = readNitroResources(bytes);
    return { id, season, bytes, bank };
  });
  const bound = bindWater([...used], assets, packs);
  const template: Partial<Record<Material, BrushPart>> = {};
  for (const { key, record } of bound) {
    const part = waterArt(assets, key);
    // Animated art keeps its native material name so the area's track for that name moves it.
    template[key] = { ...part, record, nativeName: part.nativeName && record.name === part.record.name };
  }

  for (const [id, { entry, at, holes }] of drawn) {
    const { bin, tiles: water, saved } = entry, files = bin.files.slice();
    if (!watered.has(id) && !holes("tiles").length && !holes("before").length) continue;
    ensure(rootIsIdentity(files[0]), "This chunk has a transformed root node the water brush cannot extend.");
    const layers = bin.placements === 3 ? [1, 2] : [1];
    for (const layer of layers) files[layer] = files[layer].slice();
    const fill: HoleTile[] = [];
    for (const index of new Set([...entry.changed, ...water.keys()])) {
      const tile = water.get(index), original = saved[index];
      if (!original) {
        const prior = entry.before.get(index);
        if (!tile && prior) {
          if (prior.sky) fill.push({ x: index % 32, z: Math.floor(index / 32), ground: prior.ground });
          const mirrored = bin.placements === 3 && samePlane(files[1], files[2], index, game);
          for (const layer of mirrored ? [1, 2] : [1]) {
            if (prior.border === "cliff") {
              const { slope, distance } = encodeGen5Plane({ x0: 0, y0: 0, x1: 0, y1: 0, a: 0, b: 0, c: prior.ground / TILE }, index, game);
              writeU16(files[layer], 4 + index * RECORD, slope * 4);
              writeU16(files[layer], 6 + index * RECORD, distance);
            }
            writePermission(files[layer], index, WALKABLE);
          }
        }
        continue;
      }
      const role = tile && waterRole(at, index % 32, Math.floor(index / 32));
      for (const layer of layers) {
        const from = layer === 1 ? original.primary : original.secondary ?? original.primary;
        // A tile whose behaviour the user has since set by hand keeps it.
        if (role && !entry.changed.has(index) && !OWN_TILES.some(own => sameTile(own, permission(files[layer], index)))) continue;
        files[layer].set(role ? waterRecord(from, index, original.walk, tile.border, role) : from, 4 + index * RECORD);
      }
      if (!tile) delete saved[index];
      else if (role === "surf" && entry.changed.has(index)) result.surf = (result.surf ?? 0) + 1;
    }
    const originalsBefore = project.mapWaterOriginals?.[id];
    const ground = cutGround(files[0], holes("before"), holes("tiles"), originalsBefore?.ground, WATER_CUTTER, fill);
    if (!watered.has(id) && ground.file === files[0]) continue;
    const floor = (index: number) => { try { return Math.min(...[0, 1].flatMap(x => [0, 1].map(z => gen5HeightAt(files[1], index, x, z, game) * TILE))); } catch { return undefined; } };
    files[0] = writeTileBrush(ground.file, WATER_BRUSH, waterPieces(water, at, template, floor));
    const after = packGameFreakContainer(bin.signature, files);
    if (equalMapBytes(after, maps.rawFiles[id])) continue;
    result.maps.push({ id, before: maps.rawFiles[id].slice(), after, originalsBefore, originalsAfter: Object.keys(saved).length || Object.keys(ground.shapes).length ? { tiles: saved, ground: ground.shapes } : undefined });
  }
  if (used.size) {
    for (const { id, season, bytes, bank } of packs) {
      let after = bytes;
      for (const { key, binding } of bound) if (binding) after = addNativeTextures(after, waterDonor(assets, key, { bank, season }), [binding]);
      if (!equalMapBytes(after, bytes)) result.textures.push({ id, before: bytes.slice(), after });
    }
    if (result.textures.length) {
      project.narcs.map_textures = textureStore;
      project.session.fileIds.map_textures = textureId;
    }
    const moving = bound.filter(({ key }) => template[key]!.nativeName);
    const srtId = rom.fileId(SRT_PATH), before = getRomFileBytes(project, rom, srtId), archive = new NARC(before);
    let changed = false;
    for (const index of new Set(areasFor(project, context, watered).map(({ area, season }) => context.areaHeader(area, season).srtAnimeIdx))) {
      if (index === 255 || !archive.files[index]?.length) { if (moving.length) result.stillAreas = (result.stillAreas ?? 0) + 1; continue; }
      for (const { key } of moving) {
        const next = appendSrtTracks(archive.files[index], assets.srt.get(key)!, [assets.template[key]!.record.name]);
        if (next !== archive.files[index]) { archive.files[index] = next; changed = true; }
      }
    }
    if (changed) result.animations = { id: srtId, before: before.slice(), after: archive.save() };
  }
  if (result.surf) result.noEncounters = Object.values(project.headers?.rows ?? {}).some(row => row.index === scene.zoneId && getHeaderEncounterId(project, row) === undefined);
  writeBrushStroke(project, WATER, result, false);
  return result;
}

const WATER: BrushStrokeKind<WaterStroke> = {
  originals: "mapWaterOriginals",
  thing: "water",
  counted: countedAs("water tile"),
  actions: { paint: { done: "Painted", label: "Paint Water" }, erase: { done: "Erased", label: "Erase Water" } },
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

export const undoMapWater = (project: ProjectState, stroke: WaterStroke) => undoBrushStroke(project, WATER, stroke);
export const redoMapWater = (project: ProjectState, stroke: WaterStroke) => redoBrushStroke(project, WATER, stroke);

