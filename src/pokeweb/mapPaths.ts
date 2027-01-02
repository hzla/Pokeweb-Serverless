import { underSpan } from "./mapSpanRecord";
import { NARC } from "../nds/narc";
import type { NintendoDSRom } from "../nds/rom";
import { readU16, writeU16 } from "../nds/binary";
import { getRomFileBytes } from "./fileSystemModel";
import { equalMapBytes, readGen5MapBin } from "./gen5MapImportFormats";
import { decodeTexture, extractGameFreakContainer, packGameFreakContainer, parseAreaHeader, readNitroResources, type Map3dSceneData, type Map3dTile } from "./map3dModel";
import { MERGED_PIECE_PAYLOAD, decodeFaces, isBrushShape, isCopiedGround, isRaisedGround, nativeFaces, readBrushPieces, rootIsIdentity, shapeMaterials, writeTileBrush, type BrushKind, type BrushPart, type BrushPiece, type BrushVertex } from "./mapBrushGeometry";
import { WALKABLE, countedAs, emptyBrushStroke, permission, redoBrushStroke, startBrushStroke, undoBrushStroke, writeBrushStroke, writePermission, type BrushStroke, type BrushStrokeKind } from "./mapBrushStroke";
import { mapBrushContext, texturePacksFor } from "./mapGrass";
import { terrainModelLayout } from "./mapGrassGeometry";
import { clipBetween } from "./mapNativeErase";
import { PATH_BORDERS, PATH_DETAILS, PATH_MATERIALS, PATHS, isGround, usablePathStyle, type PathMaterial, type PathStyle } from "./mapPathCatalog";
import { PATH_REACH, drawPaths, surfaceTexel, type PathAt, type PathGround, type PathBase, type PathPart, type PathTile } from "./mapPathShape";
import { donorSeasonBanks, stampBindings } from "./mapStamps";
import { addNativeTextures, samePlane, brushDestinations, cornerHeights, snapGround, treeSite, type NativeTextureBinding, type TreeSkipReason } from "./mapTrees";
import { cutGround, type GroundCutter, type GroundShapes, type HoleTile } from "./mapWater";
import { floorKey, floorTone, isGrassTone } from "./mapWaterShores";
import { ensure, materialRecords } from "./nitroResourceWriter";
import { createNarcStore, type ProjectState } from "./projectStore";
import type { MatrixSeason } from "./seasonalMatrixModel";

/**
 * Ground paths, city streets and grounds, drawn with the game's own border strips and surfaces
 * (`mapPathCatalog.ts` lists them, `mapPathShape.ts` has the shapes). The brush keeps a set of path tiles per chunk and redraws the chunk's paths after
 * every stroke. Paths lie just above the ground, which stays as it is; only
 * the flowers, tufts and patches on it are cleared, and come back when the path is erased.
 *
 * On grass the strips are the game's, blades and all, in the shades of the area's own grass. On other ground the
 * dirt path's blades are cleared, so its ragged rim meets whatever lies there.
 *
 * A path painted over a painted ground keeps that ground below it. Erasing takes the path first, then the ground.
 */
export const PATH_BRUSH: BrushKind = { prefixes: { 1: "r1_", 2: "r2_" }, magic: 0x77, tool: "path brush" };
const TILE = 16;
const MAPS_PATH = "a/0/0/8", MAP_TEXTURES_PATH = "a/0/1/4", AREA_PATH = "a/0/1/3";

type Bank = ReturnType<typeof readNitroResources>;
type Material = `${PathMaterial}:${"edge" | "bare" | "fill" | "glow"}` | "rocks" | "worn";
export type PathTemplate = Readonly<Partial<Record<Material, BrushPart>>>;
/** The bare version of the dirt path's strip. */
const BARE_DIRT = "r_michi01a";
const materialOf = (part: PathPart, { material, bare }: PathTile): Material =>
  part === "fill" || part === "glow" ? `${material}:${part}` : part === "edge" ? (bare && material === "dirt" ? "dirt:bare" : `${material}:edge`) : part;

// ---------- Tags ----------

/** Bits 0–9 tile, 10–12 and 17–19 material, 13–14 and 20 border, 15 details, 16 bare. */
const payloadOf = (index: number, { material, border, details, bare }: PathTile) => {
  const m = PATH_MATERIALS.indexOf(material), b = PATH_BORDERS.indexOf(border);
  return index | ((m & 7) << 10) | ((b & 3) << 13) | (Number(details) << 15) | (Number(bare) << 16) | ((m >> 3) << 17) | ((b >> 2) << 20);
};
/** The path tiles painted in a chunk, from their tags. */
export function readPlacedPaths(file: Uint8Array) {
  const tiles = new Map<number, PathStyle & { bare: boolean }>();
  for (const { payload, member } of readBrushPieces(file, PATH_BRUSH).pieces.values()) {
    if (member !== 1 || payload === MERGED_PIECE_PAYLOAD) continue;
    const material = PATH_MATERIALS[((payload >>> 10) & 7) | (((payload >>> 17) & 7) << 3)], border = PATH_BORDERS[((payload >>> 13) & 3) | (((payload >>> 20) & 1) << 2)];
    if (material && border) tiles.set(payload & 1023, { material, border, details: Boolean(payload & (1 << 15)), bare: Boolean(payload & (1 << 16)) });
  }
  return tiles;
}

/** One chunk's paths as brush pieces: the first tile carries the faces, and every tile its own tag. */
export function pathPieces(tiles: ReadonlyMap<number, PathTile>, at: PathAt, ground: PathGround, template: PathTemplate): BrushPiece[] {
  const faces = new Map<Material, BrushVertex[][]>();
  drawPaths(tiles, at, ground, (part, tile, face) => {
    const material = materialOf(part, tile), list = faces.get(material);
    if (list) list.push(face);
    else faces.set(material, [face]);
  });
  const parts = [...faces].map(([material, list]): BrushPart => {
    const part = template[material];
    ensure(part, "Missing path art.");
    return { ...part, faces: list };
  });
  return [...tiles].sort(([a], [b]) => a - b).map(([index, tile], i) => ({ payload: payloadOf(index, tile), parts: i ? [{ ...parts[0], faces: [] }] : parts }));
}

// ---------- The ground below ----------

/** How many tiles a chunk's own decorations can reach over its border. */
export const OVERHANG = 2;
/** Terrain this far above the walking height still counts as the floor; the game's rocks and stains lie 2 or 3 units up. */
const FLOOR_ABOVE = 1, FLOOR_BELOW = 4;
type Floor = { ground: number; textures: string[] };
/** The level drawn floor of a chunk's tiles, with the textures there from the top down. Copied ground counts, at the height of the ground below it. */
export function floorReader(modelFile: Uint8Array) {
  const layout = terrainModelLayout(modelFile, PATH_BRUSH.tool), records = materialRecords(modelFile), { draws } = shapeMaterials(modelFile);
  const buckets = new Map<number, { face: BrushVertex[]; texture: string; y: number; copied: boolean }[]>();
  layout.shapes.forEach(({ name, list }, shape) => {
    const copied = isCopiedGround(name);
    if (isBrushShape(name) && !copied && !isRaisedGround(name)) return;
    const record = records[draws.find(draw => draw.shape === shape)?.material ?? -1], texture = floorKey(record?.textureName, record?.paletteName);
    for (const face of decodeFaces(list, layout.scale)) {
      const heights = face.map(v => v.position[1]), y = Math.max(...heights);
      if (y - Math.min(...heights) > 0.5) continue;
      const span = (axis: 0 | 2) => { const at = face.map(v => v.position[axis]); return [Math.max(0, Math.floor((Math.min(...at) + 256) / TILE)), Math.min(31, Math.floor((Math.max(...at) + 256) / TILE))]; };
      const [[x0, x1], [z0, z1]] = [span(0), span(2)];
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
        const list = buckets.get(z * 32 + x), entry = { face, texture, y, copied };
        // Copied ground hides what lies below it.
        if (list && copied) list.unshift(entry);
        else if (list) list.push(entry);
        else buckets.set(z * 32 + x, [entry]);
      }
    }
  });
  const known = new Map<string, Floor | undefined>();
  /** How deep into a strip a point lies, from its texture: 0 at the land, 16 at the surface. */
  const depth = (px: number, pz: number, height: number, material: PathMaterial) => {
    const { edge } = PATHS[material];
    if (!edge) return undefined;
    const { texture, across: [outer, inner] = [0, 16], repeat = 16, down } = edge;
    const index = Math.floor((pz + 256) / TILE) * 32 + Math.floor((px + 256) / TILE);
    for (const { face, texture: key, y } of buckets.get(index) ?? []) {
      if (Math.abs(y - height) > 1 || key.split("|")[0] !== texture) continue;
      for (let i = 1; i + 1 < face.length; i++) {
        const [a, b, c] = [face[0], face[i], face[i + 1]].map(({ position, texcoord = 0 }) => ({ x: position[0], z: position[2], t: (down ? (texcoord << 16) >> 20 : texcoord >> 20) + ((down ? texcoord : texcoord >>> 16) & 15) / 16 }));
        const area = (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z);
        const wb = ((px - a.x) * (c.z - a.z) - (c.x - a.x) * (pz - a.z)) / area, wc = ((b.x - a.x) * (pz - a.z) - (px - a.x) * (b.z - a.z)) / area;
        if (wb < -0.001 || wc < -0.001 || wb + wc > 1.001) continue;
        const raw = a.t + (b.t - a.t) * wb + (c.t - a.t) * wc - outer, step = inner - outer;
        // The strip may use any repeat of the texture; take the one closest to the strip itself.
        const [share] = [0, -1, 1].map(n => (((raw % repeat) + repeat) % repeat + n * repeat) / step).sort((p, q) => Math.abs(p - 0.5) - Math.abs(q - 0.5));
        return Math.max(0, Math.min(1, share)) * 16;
      }
    }
    return undefined;
  };
  return Object.assign((index: number, walk: number): Floor | undefined => {
    const key = `${index}:${walk}`;
    if (known.has(key)) return known.get(key);
    const x = (index % 32 - 16) * TILE + 7, z = (Math.floor(index / 32) - 16) * TILE + 7;
    const floors = (buckets.get(index) ?? []).filter(({ face, y }) => y <= walk + FLOOR_ABOVE && y >= walk - FLOOR_BELOW
      && clipBetween(face, 0, x, x + 2).some(piece => clipBetween(piece, 2, z, z + 2).length)).sort((a, b) => Number(b.copied) - Number(a.copied) || b.y - a.y), own = floors.find(entry => !entry.copied);
    const floor = own ? { ground: snapGround(own.y), textures: [...new Set(floors.map(entry => entry.texture))] } : undefined;
    known.set(key, floor);
    return floor;
  }, { depth });
}

/** Tufts, flowers, dirt patches, leaves and stones lying on the ground, which would show through a path. Shadows stay. */
const LITTER = /^(ue_grass0|hana0|kisetu_|michi_(hage|isi|hibi)|54(ochiba|jimen|hibi)|out26kusa|gake_ishi|t02(kusa|hibi)|18_michi_hibi|c13_yogore|c8_michi_naji|out09_saka01|out57_(ishi1|michi3|yuka03|kusa03))/;
const EVERYWHERE = { x0: -Infinity, x1: Infinity, z0: -Infinity, z1: Infinity };
/** How large a single patch can be to go as a whole. */
const PATCH = 40;
export function litterCutter(modelFile: Uint8Array, tool = PATH_BRUSH.tool, what = "Clearing the ground for this path"): GroundCutter {
  const records = materialRecords(modelFile), { draws } = shapeMaterials(modelFile);
  const litter = new Set(draws.filter(({ material }) => LITTER.test(records[material]?.textureName ?? "")).map(({ shape }) => shape));
  return {
    tool, what, touches: shape => litter.has(shape),
    reach(face, ground, hole) {
      const span = (axis: 0 | 1 | 2) => { const at = face.map(v => v.position[axis]); return [Math.min(...at), Math.max(...at)]; };
      const [[x0, x1], [low, high], [z0, z1]] = [span(0), span(1), span(2)];
      if (low < ground + 0.5 || high > ground + 8) return undefined;
      if (x1 - x0 > PATCH || z1 - z0 > PATCH) return hole;
      const x = (x0 + x1) / 2, z = (z0 + z1) / 2;
      return x > hole.x0 && x < hole.x1 && z > hole.z0 && z < hole.z1 ? EVERYWHERE : hole;
    },
  };
}

// ---------- Donor art ----------

type Assets = { template: Record<Material, BrushPart>; banks: Record<PathMaterial, Record<MatrixSeason, Bank>[]>; bare: Bank };
const stock = new WeakMap<Uint8Array, Assets>();
function pathAssets(source: Uint8Array, rom: NintendoDSRom): Assets {
  let assets = stock.get(source);
  if (assets) return assets;
  const maps = new NARC(rom.getFileByName(MAPS_PATH)).files, template: Partial<Record<Material, BrushPart>> = {}, banks: Partial<Assets["banks"]> = {};
  for (const material of PATH_MATERIALS) {
    const { map, areas, edge, fill, glow, label } = PATHS[material];
    ensure(maps[map]?.length, "The source ROM is missing a path donor map.");
    const wanted: [Material, string][] = [[`${material}:fill`, fill.texture], ...(edge ? [[`${material}:edge`, edge.texture]] : []) as [Material, string][], ...(glow ? [[`${material}:glow`, glow]] : []) as [Material, string][],
      ...(material === "dirt" ? [["rocks", PATH_DETAILS.rocks], ["worn", PATH_DETAILS.worn]] as [Material, string][] : [])];
    const model = extractGameFreakContainer(maps[map]).files[0], names = materialRecords(model).filter(record => wanted.some(([, texture]) => texture === record.textureName)).map(record => record.name);
    const parts = nativeFaces(model, names, PATH_BRUSH.tool);
    const textures = wanted.map(([key, name]) => {
      const part = parts.find(entry => entry.record.textureName === name);
      ensure(part?.record.textureName && part.record.paletteName, `The source ROM's ${label.toLowerCase()} (map ${map}) is not the vanilla one.`);
      // Some native material names are too long to take the brush's prefix; texture names never are.
      template[key] = { record: { ...part.record, name: part.record.textureName }, shapeHeader: part.shapeHeader, faces: [] };
      return part.record.textureName;
    });
    banks[material] = areas.map(area => donorSeasonBanks(rom, "BW2", area, textures, label));
  }
  const strip = template["dirt:edge"]!;
  template["dirt:bare"] = { ...strip, record: { ...strip.record, name: BARE_DIRT, textureName: BARE_DIRT, paletteName: `${BARE_DIRT}_pl` } };
  stock.set(source, assets = { template: template as Assets["template"], banks: banks as Assets["banks"], bare: bareStrip(banks.dirt![0].spring) });
  return assets;
}

/** The dirt strip with its grass blades cleared, in the fourth of the game's formats (256 colours), where colour 0 is see-through. */
export function bareStrip(donor: Bank): Bank {
  const texture = donor.textures.find(entry => entry.name === "michi01a")!, palette = donor.palettes.find(entry => entry.name === "michi01a_pl")!;
  const { rgba } = decodeTexture(texture, palette)!, data = new Uint8Array(rgba.length / 4), colors = [0];
  for (let i = 0; i < data.length; i++) {
    const [r, g, b] = rgba.subarray(i * 4, i * 4 + 3);
    if (g > r && g > b) continue;
    const value = [r, g, b].reduce((out, channel, c) => out | (Math.round(channel * 31 / 255) << (c * 5)), 0);
    let index = colors.indexOf(value, 1);
    if (index < 0) index = colors.push(value) - 1;
    data[i] = index;
  }
  const block = new Uint8Array(512), { params } = texture;
  colors.forEach((color, i) => writeU16(block, i * 2, color));
  const own = { width: () => params.width(), height: () => params.height(), format: () => 4, byteLength: () => data.length, color0Transparent: () => true } as unknown as typeof params;
  return { ...donor, textures: [{ ...texture, params: own, name: BARE_DIRT, data1: data }], palettes: [{ ...palette, name: `${BARE_DIRT}_pl`, block, offset: 0 }] };
}

const GRASS_FLOORS = ["ue_grass00|ue_grass00_pl", "grass01ax|grass01ax_pl"];
/** The usual lawn in spring. */
const LAWN_TONE = [169, 235, 129] as const;
const toneGap = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
const grassTone = (bank: Bank) => GRASS_FLOORS.map(floor => floorTone(bank, floor)).find(Boolean);
type Pack = { bank: Bank; season: MatrixSeason };
/** The pack a material comes from: the area's own version of it, or that of the donor area whose grass looks most like the area's this season. */
function pathDonor(assets: Assets, key: Material, { bank, season }: Pack): Bank {
  if (key === "dirt:bare") return assets.bare;
  const { record } = assets.template[key], material = key === "rocks" || key === "worn" ? "dirt" : key.split(":")[0] as PathMaterial;
  return nearestDonor(record, assets.banks[material].map(seasons => seasons[season]), bank);
}
/** The area's own version of a texture, or that of the donor whose grass looks most like the area's. */
export function nearestDonor(record: BrushPart["record"], donors: readonly Bank[], bank: Bank): Bank {
  const here = grassTone(bank);
  const [nearest] = donors.map(donor => {
    const tone = grassTone(donor);
    return { donor, distance: here && tone ? toneGap(here, tone) : 0 };
  }).sort((a, b) => a.distance - b.distance);
  const own = bank.textures.find(entry => entry.name === record.textureName), theirs = nearest.donor.textures.find(entry => entry.name === record.textureName)!;
  const fits = own && own.params.width() === theirs.params.width() && own.params.height() === theirs.params.height() && own.params.format() === theirs.params.format();
  return fits && bank.palettes.some(entry => entry.name === record.paletteName) ? bank : nearest.donor;
}

/** The surfaces of the plain grounds, for brushes that build level ground of their own. */
export const pathGroundArt = {
  /** A level face with the ground's pattern on it; the glow below a surface lies just under it. */
  lay(material: PathMaterial, part: "fill" | "glow", face: readonly BrushVertex[]): BrushVertex[] | undefined {
    const { fill, glow } = PATHS[material];
    if (part === "glow" && !glow) return undefined;
    return face.map(({ position: [x, y, z], ...light }) => {
      const [s, t] = part === "glow" ? [x / 8, z / 8] : surfaceTexel(fill, x, z);
      return { ...light, position: [x, part === "glow" ? y - 0.25 : y, z], texcoord: ((Math.round(s * 16) & 0xffff) | ((Math.round(t * 16) & 0xffff) << 16)) >>> 0 };
    });
  },
  part: (source: Uint8Array, rom: NintendoDSRom, key: `${PathMaterial}:${"fill" | "glow"}`): BrushPart => pathAssets(source, rom).template[key],
  donor: (source: Uint8Array, rom: NintendoDSRom, key: `${PathMaterial}:${"fill" | "glow"}`, pack: Pack): Bank => pathDonor(pathAssets(source, rom), key, pack),
};

/** A ground's surface over one whole chunk at a height, as the map's own floor would draw it, with the textures it needs for each pack. */
export function wholeGround(source: Uint8Array, rom: NintendoDSRom, material: PathMaterial, height: number, packs: readonly (Pack & { id: number })[]) {
  const assets = pathAssets(source, rom), tile: PathTile = { material, border: "none", details: false, ground: height, bare: false };
  const inside: PathAt = (x, z) => x >= 0 && x < 32 && z >= 0 && z < 32 ? tile : undefined;
  const faces = { glow: [] as BrushVertex[][], fill: [] as BrushVertex[][] };
  drawPaths(new Map(Array.from({ length: 1024 }, (_, i) => [i, tile])), inside, { native: () => false, open: () => true, rim: () => undefined }, (part, _, face) => { if (part === "glow" || part === "fill") faces[part].push(face); });
  const parts: BrushPart[] = [], textures: { id: number; donor: Bank; binding: NativeTextureBinding }[] = [];
  for (const part of ["glow", "fill"] as const) {
    if (!faces[part].length) continue;
    const key = materialOf(part, tile), given = packs.map(pack => ({ bank: pack.bank, donor: pathDonor(assets, key, pack) }));
    const [{ record, binding }] = stampBindings([assets.template[key].record], given);
    // The surface is the floor itself, a glow shines through from just below it.
    const lift = Math.max(...faces[part].flatMap(face => face.map(v => v.position[1]))) - height + (part === "glow" ? 0.25 : 0);
    parts.push({ ...assets.template[key], record, faces: faces[part].map(face => face.map(v => ({ ...v, position: [v.position[0], v.position[1] - lift, v.position[2]] as const }))) });
    if (binding.textureName) packs.forEach(({ id }, i) => textures.push({ id, donor: given[i].donor, binding }));
  }
  return { parts, textures };
}

// ---------- Strokes ----------

type SavedTile = { ground: number; walk: number; primary: Gen5Tile; secondary?: Gen5Tile; base?: PathBase };
type Gen5Tile = ReturnType<typeof permission>;
export type ChunkPaths = { tiles: Record<number, SavedTile>; ground?: GroundShapes };
export type MapPathOriginals = Record<number, ChunkPaths>;
export type PathSkipReason = TreeSkipReason | "no-ground";
export type PathStroke = BrushStroke<"paint" | "erase" | "redraw", PathSkipReason, ChunkPaths>;

/** The game's collision for a path is plain ground. Lawns lose their grassy step; blocked tiles and everything else stay as they are. */
const PLAIN = 0, LAWN = 31, SNOW = 14, WALK = 0x80;
const pathTile = (tile: Gen5Tile, material: PathMaterial): Gen5Tile =>
  (tile.tileClass === LAWN && material !== "grass" && material !== "lawn" && !(tile.flags & 0x25)) || tile.tileClass === SNOW ? { tileClass: PLAIN, flags: WALK } : tile;
const sameTile = (a: Gen5Tile, b: Gen5Tile) => a.tileClass === b.tileClass && a.flags === b.flags;

type Chunk = { bin: ReturnType<typeof readGen5MapBin>; tiles: Map<number, PathTile>; before: Map<number, PathTile>; saved: Record<number, SavedTile>; look: ReturnType<typeof floorReader>; changed: Set<number> };
const sameStyle = (a: PathStyle, b: PathStyle) => a.material === b.material && a.border === b.border && a.details === b.details;

/** Paint (`given`) or erase (no style) paths on the tiles, in every seasonal variant of their chunks. `below` lays a ground under the paths already painted there; `redraw` only fits the painted paths near the tiles to ground that changed. */
export async function strokeMapPaths(project: ProjectState, scene: Map3dSceneData, tiles: readonly Map3dTile[], given: PathStyle | undefined, { isCurrent = () => true, allowBlocked = false, below = false, redraw: redrawing = false }: { isCurrent?: () => boolean; allowBlocked?: boolean; below?: boolean; redraw?: boolean } = {}): Promise<PathStroke> {
  const { result, skip } = startBrushStroke<PathStroke>(emptyBrushStroke(redrawing ? "redraw" : given ? "paint" : "erase"));
  const style = given && usablePathStyle(given);
  if (!tiles.length) return result;
  ensure(project.session.baseRom === "BW2", "Paths are available in Black 2 and White 2.");
  const context = await mapBrushContext(project, scene, isCurrent, "path");
  ensure(isCurrent(), "The map changed during the path stroke. Try again.");
  const { game, source, rom, maps, textureId } = context;
  const textureStore = project.narcs.map_textures ?? createNarcStore("map_textures", MAP_TEXTURES_PATH, textureId, new NARC(getRomFileBytes(project, rom, textureId)));
  const chunks = new Map<number, Chunk>();
  const chunk = (id: number) => {
    let entry = chunks.get(id);
    if (!entry) {
      const bin = readGen5MapBin(maps.rawFiles[id]), found = readPlacedPaths(bin.files[0]);
      // Saved tiles whose path is gone (the terrain was imported again, say) no longer describe the map.
      const saved: Record<number, SavedTile> = Object.fromEntries(Object.entries(project.mapPathOriginals?.[id]?.tiles ?? {}).filter(([index]) => found.has(Number(index))));
      const placed = new Map([...found].map(([index, tile]): [number, PathTile] => [index, { ...tile, ground: saved[index]?.ground ?? walkOf(bin.files[1], index, game) ?? 0, ...(saved[index]?.base ? { base: saved[index].base } : {}) }]));
      let look: ReturnType<typeof floorReader> | undefined;
      chunks.set(id, entry = { bin, tiles: placed, before: new Map(placed), saved, get look() { return look ??= floorReader(bin.files[0]); }, changed: new Set() });
    }
    return entry;
  };
  // Every seasonal variant of a matrix cell holds the same paths; one list of map IDs per cell the stroke needs.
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
  let springBank: Bank | undefined;
  const spring = () => springBank ??= readNitroResources(textureStore.rawFiles[context.packFor(context.sourceArea, "spring")]);
  /** Whether the ground isn't the grass the strips are drawn with. The map's own paths have grass around them wherever the area has any. */
  const isBare = (textures: readonly string[]) => {
    if (ROUTE_PATHS.some(material => isPathTexture(textures[0], material))) return !isGrassTone(grassTone(spring()) ?? [0, 0, 0]);
    const tone = textures.map(key => floorTone(spring(), key)).find(Boolean);
    return !tone || !isGrassTone(tone) || toneGap(tone, LAWN_TONE) > 45;
  };
  const edited = new Map<string, { matrixX: number; matrixY: number; tiles: Set<number> }>();
  const paint = (tile: Map3dTile, report: typeof skip) => {
    const [target] = brushDestinations(scene, [tile], context, report);
    if (!target) return;
    const { tileIndex, variants } = target;
    if (!cellIds(tile.matrixX, tile.matrixY)) { report("missing-map"); return; }
    if (redrawing) {
      // Nothing changes on the tile itself.
    } else if (style) {
      const now = chunk(variants[0].id).tiles.get(tileIndex);
      const under = Boolean(now && below && isGround(style.material) && !isGround(now.material));
      if (now && (under ? now.base && sameStyle(now.base, style) : sameStyle(now, style))) return;
      const grounds = new Map<number, { ground: number; walk: number; bare: boolean }>();
      for (const { id, season } of variants) {
        const entry = chunk(id), path = entry.tiles.get(tileIndex), known = entry.saved[tileIndex];
        if (underSpan(project, id, [tileIndex])) { report("occupied", season); return; }
        if (path) { grounds.set(id, { ground: path.ground, walk: known?.walk ?? path.ground, bare: path.bare }); continue; }
        const site = treeSite(entry.bin, [tileIndex], game, { allowBlocked, allowSnow: true });
        if (typeof site === "string") { report(site, season); return; }
        const floor = entry.look(tileIndex, site.ground);
        if (!floor) { report("no-ground", season); return; }
        grounds.set(id, { ground: floor.ground, walk: site.ground, bare: isBare(floor.textures) });
      }
      for (const { id } of variants) {
        const entry = chunk(id), { files } = entry.bin, { ground, walk, bare } = grounds.get(id)!;
        entry.saved[tileIndex] ??= { ground, walk, primary: permission(files[1], tileIndex), ...(entry.bin.placements === 3 ? { secondary: permission(files[2], tileIndex) } : {}) };
        const old = entry.tiles.get(tileIndex), lawn = (base?: PathStyle) => base?.material === "lawn";
        // A ground replaces what is there or goes below it; a path keeps the ground it is painted on.
        const base = under ? { ...style, bare } : isGround(style.material) || !old ? undefined : isGround(old.material) ? { material: old.material, border: old.border, details: false, bare: old.bare } : old.base;
        const next: PathTile = { ...(under ? old! : style), ground, bare: base ? !lawn(base) : bare };
        if (base) next.base = base;
        else delete next.base;
        entry.tiles.set(tileIndex, next);
        const { base: _, ...rest } = entry.saved[tileIndex];
        entry.saved[tileIndex] = base ? { ...rest, base } : rest;
        entry.changed.add(tileIndex);
      }
    } else {
      if (!variants.some(({ id }) => chunk(id).tiles.has(tileIndex))) return; // A drag crosses plenty of tiles with no path.
      for (const { id } of variants) {
        const { tiles: placed, saved, changed } = chunk(id), tile = placed.get(tileIndex);
        if (!tile) continue;
        changed.add(tileIndex);
        if (!tile.base) { placed.delete(tileIndex); continue; }
        placed.set(tileIndex, { ...tile.base, ground: tile.ground });
        const { base: _, ...rest } = saved[tileIndex];
        saved[tileIndex] = rest;
      }
    }
    const key = `${tile.matrixX},${tile.matrixY}`, cell = edited.get(key) ?? { matrixX: tile.matrixX, matrixY: tile.matrixY, tiles: new Set<number>() };
    cell.tiles.add(tileIndex);
    edited.set(key, cell);
    result.count++;
  };
  /** The map's own ground around a cell, by tiles counted from its corner; `slot` picks the seasonal variant. */
  const reader = (matrixX: number, matrixY: number, slot: number) => {
    const place = (x: number, z: number) => {
      const variants = cellIds(matrixX + Math.floor(x / 32), matrixY + Math.floor(z / 32)), id = variants && (variants[slot] ?? variants[0]).id;
      return id === undefined ? undefined : { entry: chunk(id), index: (z & 31) * 32 + (x & 31) };
    };
    const heights = new Map<string, number | undefined>();
    const walk = (x: number, z: number) => {
      const key = `${x},${z}`;
      if (!heights.has(key)) { const spot = place(x, z); heights.set(key, spot && walkOf(spot.entry.bin.files[1], spot.index, game)); }
      return heights.get(key);
    };
    const texture = (x: number, z: number) => { const spot = place(x, z), height = walk(x, z); return spot && height !== undefined ? spot.entry.look(spot.index, height) : undefined; };
    const at: PathAt = (x, z) => { const spot = place(x, z); return spot?.entry.tiles.get(spot.index); };
    /** The tiles whose litter goes, with those of neighbouring chunks that this chunk's can reach over. */
    const holes = (side: "tiles" | "before") => {
      const found: HoleTile[] = [];
      for (let z = -OVERHANG; z < 32 + OVERHANG; z++) for (let x = -OVERHANG; x < 32 + OVERHANG; x++) {
        const spot = place(x, z), path = spot?.entry[side].get(spot.index);
        if (path) found.push({ x, z, ground: path.ground });
      }
      return found;
    };
    /** Which part of the map's own path a tile is. One with little more than the path's rim on it counts as land. */
    const native = (x: number, z: number, material: PathMaterial) => {
      const floor = texture(x, z), spot = place(x, z), key = floor?.textures[0];
      if (!floor || !spot || !isPathTexture(key, material)) return undefined;
      if (!isEdgeTexture(key, material)) return { part: "fill", ground: floor.ground };
      const depth = spot.entry.look.depth(((x & 31) - 15.5) * TILE, ((z & 31) - 15.5) * TILE, floor.ground, material);
      return depth !== undefined && depth < 6 ? undefined : { part: "edge", ground: floor.ground };
    };
    const ground: PathGround = {
      native: (x, z, tile) => { const path = native(x, z, tile.material); return Boolean(path && Math.abs(path.ground - tile.ground) < 1); },
      rim: ([px, pz], [ix, iz], tile) => {
        const width = PATHS[tile.material].edge?.width ?? 0;
        for (const step of [4, 0, 8, -4]) {
          const x = px + ix * step, z = pz + iz * step, tx = Math.floor(x / TILE) + 16, tz = Math.floor(z / TILE) + 16, spot = place(tx, tz);
          const cx = Math.floor(tx / 32) * 512, cz = Math.floor(tz / 32) * 512, depth = spot?.entry.look.depth(x - cx, z - cz, tile.ground, tile.material);
          if (depth !== undefined && depth < 15.5) return step - depth * width / 16;
        }
        return undefined;
      },
      open: (x, z, tile) => { const height = walk(x, z); return height !== undefined && Math.abs(height - tile.ground) < 4; },
    };
    const rimmed = (x: number, z: number, material: PathMaterial) => isEdgeTexture(texture(x, z)?.textures[0], material);
    /** Whether some of a native path tile is its rim. */
    const grassy = (x: number, z: number, material: PathMaterial) => {
      const spot = place(x, z), floor = texture(x, z);
      return Boolean(spot && floor && [1, 4, 8, 12, 15].some(pz => [1, 4, 8, 12, 15].some(px => (spot.entry.look.depth(((x & 31) - 16) * TILE + px, ((z & 31) - 16) * TILE + pz, floor.ground, material) ?? 16) < 6)));
    };
    return { at, ground, native, rimmed, grassy, holes };
  };
  for (const tile of tiles) paint(tile, skip);
  if (!edited.size) return result;

  if (style) {
    // Between the stroke and the map's own path lies that path's border: those tiles are painted too, so the two open up to each other.
    const beside: Map3dTile[] = [];
    for (const { matrixX, matrixY, tiles: changed } of edited.values()) {
      const { at, native, rimmed } = reader(matrixX, matrixY, 0);
      for (const index of changed) {
        const x = index % 32, z = Math.floor(index / 32);
        for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) if (!at(x + dx, z + dz) && rimmed(x + dx, z + dz, style.material) && native(x + 2 * dx, z + 2 * dz, style.material))
          beside.push({ matrixX: matrixX + Math.floor((x + dx) / 32), matrixY: matrixY + Math.floor((z + dz) / 32), tileX: (x + dx) & 31, tileY: (z + dz) & 31 });
      }
    }
    for (const tile of beside) paint(tile, () => undefined);
    // What is left of its rim inside the joined path goes as well.
    const inside: Map3dTile[] = [];
    for (const { matrixX, matrixY, tiles: changed } of edited.values()) {
      const { at, native, rimmed, grassy } = reader(matrixX, matrixY, 0), seen = new Set<string>();
      const member = (x: number, z: number) => Boolean(at(x, z)?.material === style.material || native(x, z, style.material));
      for (const index of changed) for (const [dx, dz] of AROUND) {
        const x = index % 32 + dx, z = Math.floor(index / 32) + dz, key = `${x},${z}`;
        if (seen.has(key) || at(x, z)) continue;
        seen.add(key);
        if (native(x, z, style.material) && AROUND.every(([ax, az]) => member(x + ax, z + az)) && grassy(x, z, style.material))
          inside.push({ matrixX: matrixX + Math.floor(x / 32), matrixY: matrixY + Math.floor(z / 32), tileX: x & 31, tileY: z & 31 });
      }
    }
    for (const tile of inside) paint(tile, () => undefined);
  }

  const redraw = new Map<string, { matrixX: number; matrixY: number }>();
  for (const { matrixX, matrixY, tiles: changed } of edited.values()) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const near = !dx && !dy || [...changed].some(index => {
      const x = index % 32, z = Math.floor(index / 32);
      return (dx < 0 ? x < PATH_REACH : dx > 0 ? x >= 32 - PATH_REACH : true) && (dy < 0 ? z < PATH_REACH : dy > 0 ? z >= 32 - PATH_REACH : true);
    });
    if (near && cellIds(matrixX + dx, matrixY + dy)) redraw.set(`${matrixX + dx},${matrixY + dy}`, { matrixX: matrixX + dx, matrixY: matrixY + dy });
  }
  const drawn = new Map<number, { entry: Chunk; at: PathAt; ground: PathGround; holes: (side: "tiles" | "before") => HoleTile[] }>();
  for (const { matrixX, matrixY } of redraw.values()) for (const [slot, { id }] of cellIds(matrixX, matrixY)!.entries()) {
    if (drawn.has(id)) continue;
    drawn.set(id, { entry: chunk(id), ...reader(matrixX, matrixY, slot) });
  }

  const assets = pathAssets(source, rom), used = new Set<Material>();
  for (const { entry } of drawn.values()) for (const tile of entry.tiles.values()) {
    for (const layer of [tile, ...(tile.base ? [{ ...tile.base, ground: tile.ground }] : [])]) {
      used.add(materialOf("fill", layer));
      if (layer.border !== "none" && PATHS[layer.material].edge) used.add(materialOf("edge", layer));
      if (PATHS[layer.material].glow) used.add(materialOf("glow", layer));
    }
    if (tile.details) { used.add("rocks"); used.add("worn"); }
  }
  const packs = [...texturePacksFor(project, context, new Set([...drawn].filter(([, { entry }]) => entry.tiles.size || entry.before.size).map(([id]) => id)))].map(([id, season]) => {
    const bytes = textureStore.rawFiles[id];
    ensure(bytes, `Map texture pack ${id} is missing.`);
    return { id, season, bytes, bank: readNitroResources(bytes) };
  });
  const bound = [...used].map(key => ({ key, ...stampBindings([assets.template[key].record], packs.map(pack => ({ bank: pack.bank, donor: pathDonor(assets, key, pack) })))[0] }));
  const template: Partial<Record<Material, BrushPart>> = Object.fromEntries(bound.map(({ key, record }) => [key, { ...assets.template[key], record }]));

  for (const [id, { entry, at, ground, holes }] of drawn) {
    if (redrawing && !entry.tiles.size) continue;
    const { bin, tiles: paths, saved, changed } = entry, files = bin.files.slice();
    ensure(rootIsIdentity(files[0]), "This chunk has a transformed root node the path brush cannot extend.");
    for (const layer of bin.placements === 3 ? [1, 2] : [1]) {
      files[layer] = files[layer].slice();
      for (const index of changed) {
        const original = saved[index] && (layer === 1 ? saved[index].primary : saved[index].secondary ?? saved[index].primary), path = paths.get(index);
        if (!original) {
          if (!path && (layer === 1 || samePlane(files[1], files[2], index, game))) writePermission(files[layer], index, WALKABLE);
          continue;
        }
        // A tile whose behaviour the user has since set by hand keeps it.
        const now = permission(files[layer], index), ours = PATH_MATERIALS.map(material => pathTile(original, material));
        if (sameTile(now, original) || ours.some(tile => sameTile(tile, now))) writePermission(files[layer], index, path ? pathTile(original, path.material) : original);
      }
    }
    for (const index of changed) if (!paths.has(index)) delete saved[index];
    const originalsBefore = project.mapPathOriginals?.[id];
    const cleared = cutGround(files[0], holes("before"), holes("tiles"), originalsBefore?.ground, litterCutter(files[0]));
    if (!paths.size && !entry.before.size && cleared.file === files[0]) continue;
    files[0] = writeTileBrush(cleared.file, PATH_BRUSH, paths.size ? pathPieces(paths, at, ground, template) : []);
    const after = packGameFreakContainer(bin.signature, files);
    if (equalMapBytes(after, maps.rawFiles[id])) continue;
    result.maps.push({ id, before: maps.rawFiles[id].slice(), after, originalsBefore, originalsAfter: Object.keys(saved).length || Object.keys(cleared.shapes).length ? { tiles: saved, ground: cleared.shapes } : undefined });
  }
  if (used.size) {
    for (const pack of packs) {
      let after = pack.bytes;
      for (const { key, binding } of bound) if (binding.textureName) after = addNativeTextures(after, pathDonor(assets, key, pack), [binding]);
      if (!equalMapBytes(after, pack.bytes)) result.textures.push({ id: pack.id, before: pack.bytes.slice(), after });
    }
    if (result.textures.length) {
      project.narcs.map_textures = textureStore;
      project.session.fileIds.map_textures = textureId;
    }
  }
  if (redrawing) {
    result.count = result.maps.length;
    if (!result.count) return result;
  }
  writeBrushStroke(project, PATHS_STROKE, result, false);
  return result;
}

const AROUND = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;
/** A tile's walking height, or nothing where it isn't level. */
export function walkOf(per: Uint8Array, index: number, game: "BW" | "BW2") {
  if ((readU16(per, 4 + index * 8) & 3) === 2) return undefined;
  try {
    const heights = cornerHeights(per, index, game);
    return heights.every(height => Math.abs(height - heights[0]) < 0.5) ? snapGround(heights[0]) : undefined;
  } catch { return undefined; }
}
const textureName = (key: string | undefined) => key?.split("|")[0];
const isEdgeTexture = (key: string | undefined, material: PathMaterial) => Boolean(key) && textureName(key) === PATHS[material].edge?.texture;
const isPathTexture = (key: string | undefined, material: PathMaterial) => {
  const { fill } = PATHS[material], name = textureName(key);
  return isEdgeTexture(key, material) || name === fill.texture || Boolean(name && fill.kin?.includes(name));
};
/** The paths whose native borders have the area's grass around them. */
const ROUTE_PATHS = PATH_MATERIALS.filter(material => PATHS[material].group === "Paths");

const PATHS_STROKE: BrushStrokeKind<PathStroke> = {
  originals: "mapPathOriginals",
  thing: "path",
  counted: countedAs("path tile"),
  actions: { paint: { done: "Painted", label: "Paint Path" }, erase: { done: "Erased", label: "Erase Path" }, redraw: { done: "Redrew", label: "Redraw Paths" } },
};
export const undoMapPaths = (project: ProjectState, stroke: PathStroke) => undoBrushStroke(project, PATHS_STROKE, stroke);
export const redoMapPaths = (project: ProjectState, stroke: PathStroke) => redoBrushStroke(project, PATHS_STROKE, stroke);
