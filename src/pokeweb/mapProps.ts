import { underSpan } from "./mapSpanRecord";
import { concatBytes, readAscii, readU16, readU32, writeU16, writeU32 } from "../nds/binary";
import { NARC } from "../nds/narc";
import type { NintendoDSRom } from "../nds/rom";
import { invalidateBuildingLibrary } from "./buildingLibraryModel";
import { getRomFileBytes } from "./fileSystemModel";
import { equalMapBytes, readGen5MapBin } from "./gen5MapImportFormats";
import { extractGameFreakContainer, mapBuildingMember, packGameFreakContainer, parseAreaHeader, readNitroModelNames, readNitroResources, type Map3dSceneData, type Map3dTile } from "./map3dModel";
import { areasFor, mapBrushContext } from "./mapGrass";
import { readNitroTexturePatterns } from "./mapTextureAnimation";
import type { MapStampCategory, StampRotation } from "./mapStampCatalog";
import { stampSize, stampBlocked } from "./mapStampCatalog";
import { addNativeTextures, brushDestinations, PALETTE_BYTES, TREE_TILE, treeSite, type NativeTextureBinding, type MapTreeOriginalTile, type TreeSkipReason } from "./mapTrees";
import { ensure, materialRecords } from "./nitroResourceWriter";
import type { NarcName } from "./constants";
import { createNarcStore, type ProjectState } from "./projectStore";
import type { MatrixSeason } from "./seasonalMatrixModel";
import { countedAs, permission, redoBrushStroke, startBrushStroke, undoBrushStroke, writeBrushStroke, writePermission, type BrushStrokeKind, type BrushStoreChange, type BrushStroke } from "./mapBrushStroke";

/**
 * Props: building models placed like objects, from the few in the palette to any building in the game
 * (mapBuildingCatalog.ts). The model, its metadata (which carries its own animations), its door and its textures are
 * copied from the donor area's building bundle in the source ROM into each destination area's bundle, then a building placement is added to every seasonal
 * variant of the chunk and the footprint's blocked tiles are set. Placements the brush added are remembered by their
 * exact 16 bytes, so Erase removes only those.
 */
export type MapPropType = {
  id: string; label: string; category: MapStampCategory; rotatable: boolean;
  donor: { area: number; uid: number; name: string; interior?: true };
  /** The footprint (one string per row from the top, "#" blocks) and where the model's origin sits in it, in units from its top-left corner. */
  blocked: readonly string[]; origin: readonly [number, number];
};

/** Black 2 / White 2 props. Order matters: placed props store their catalog index. */
export const MAP_PROP_TYPES: readonly MapPropType[] = [
  { id: "topiary", label: "Topiary", category: "Vegetation", rotatable: true, donor: { area: 6, uid: 107, name: "c01thicket_02" }, blocked: ["#"], origin: [8, 8] },
  { id: "topiary-wide", label: "Wide topiary", category: "Vegetation", rotatable: true, donor: { area: 6, uid: 106, name: "c01thicket_01" }, blocked: ["#"], origin: [8, 8] },
  { id: "fountain", label: "Fountain", category: "Misc", rotatable: false, donor: { area: 26, uid: 24, name: "fountain_01" }, blocked: ["###", "###", "###"], origin: [24, 24] },
  { id: "arched-gateway", label: "Arched gateway", category: "Misc", rotatable: true, donor: { area: 26, uid: 147, name: "c4_gate_01" }, blocked: ["#.....#"], origin: [64, 8] },
];

export function mapPropTypes(game: string | undefined) {
  return game === "BW2" ? MAP_PROP_TYPES : [];
}

/** Outdoor and indoor areas read their buildings from different archives. */
const ARCHIVES = {
  exterior: { models: { name: "exterior_building_models", path: "a/2/2/5" }, textures: { name: "exterior_building_textures", path: "a/1/7/4" } },
  interior: { models: { name: "interior_building_models", path: "a/2/2/6" }, textures: { name: "interior_building_textures", path: "a/1/7/5" } },
} as const;
/** The game maps UIDs to models with a 512-entry table, whose 0x80 entries mean "none": higher UIDs and later models draw the wrong building. */
const UID_LIMIT = 0x200;
const MODEL_LIMIT = 0x80;
/** Metadata offset of the UID of the building's door, a model of its own that the game adds to every placement. */
const DOOR_UID = 4;
const NO_DOOR = 0xffff;
/** The largest vanilla area: map and building texture packs together, and building models. Past these the game may run out of memory. */
const VANILLA_TEXTURE_BYTES = 200884;
const VANILLA_MODEL_BYTES = { exterior: 223356, interior: 330376 } as const;
const AREA_PATH = "a/0/1/3";
const MAP_TEXTURES_PATH = "a/0/1/4";
const TILE = 16;

type Resource = { meta: Uint8Array; model: Uint8Array };

function bundleResources(bytes: Uint8Array) {
  const files = extractGameFreakContainer(bytes).files;
  ensure(files.length % 2 === 0, "A building bundle has unpaired metadata and models.");
  const count = files.length / 2;
  return Array.from({ length: count }, (_, i): Resource => ({ meta: files[i], model: files[count + i] }));
}

/** A bundle's bytes, metadata and models each kept in order. */
function packBundle(signature: string, resources: readonly Resource[]) {
  return packGameFreakContainer(signature, [...resources.map(entry => entry.meta), ...resources.map(entry => entry.model)]);
}

/** The model's origin in a footprint turned `rotation` quarter turns clockwise, and the game's matching rotation. */
export function propPlacement(type: MapPropType, rotation: StampRotation) {
  let [width, depth] = stampSize(type);
  let [x, z] = type.origin;
  for (let turn = 0; turn < rotation; turn++) {
    [x, z] = [depth * TILE - z, x];
    [width, depth] = [depth, width];
  }
  // The game turns a model anticlockwise (seen from above) for a positive angle.
  return { origin: [x, z] as const, angle: rotation ? 65536 - rotation * 16384 : 0 };
}

function placementRecord(x: number, y: number, z: number, angle: number, uid: number) {
  const record = new Uint8Array(16);
  writeU32(record, 0, Math.round(x * 4096) >>> 0);
  writeU32(record, 4, Math.round(y * 4096) >>> 0);
  writeU32(record, 8, Math.round(z * 4096) >>> 0);
  writeU16(record, 12, angle & 0xffff);
  record[14] = uid >>> 8;
  record[15] = uid & 255;
  return record;
}

/** A chunk's building placements with a record added or removed. Members before the table keep their offsets. */
function editPlacements(files: Uint8Array[], change: { add?: Uint8Array; remove?: number }) {
  const member = mapBuildingMember(files), table = files[member];
  ensure(table && table.length >= 4, "This chunk has no building placement table.");
  const count = readU32(table, 0);
  ensure(4 + count * 16 <= table.length, "This chunk's building placement table is truncated.");
  const records = Array.from({ length: count }, (_, i) => table.subarray(4 + i * 16, 20 + i * 16));
  const next = change.add ? [...records, change.add] : records.filter((_, i) => i !== change.remove);
  const head = new Uint8Array(4);
  writeU32(head, 0, next.length);
  const out = files.slice();
  out[member] = concatBytes([head, ...next, table.subarray(4 + count * 16)]);
  return out;
}

export function placementRecords(files: Uint8Array[]) {
  const table = files[mapBuildingMember(files)];
  if (!table || table.length < 4) return [];
  const count = readU32(table, 0);
  return Array.from({ length: Math.min(count, Math.floor((table.length - 4) / 16)) }, (_, i) => table.slice(4 + i * 16, 20 + i * 16));
}

// ---------- Strokes ----------

export type MapPropOriginal = { type: string; rotation: StampRotation; record: string; tiles: MapTreeOriginalTile[] };
type ChunkPropOriginals = Record<number, MapPropOriginal>;
export type MapPropOriginals = Record<number, ChunkPropOriginals>;
export type PropSkipReason = TreeSkipReason | "changed-prop";
/** Models change the area's building archives (`archives`), not the map texture packs. */
export type PropStroke = Omit<BrushStroke<"place" | "remove", PropSkipReason, ChunkPropOriginals>, "textures"> & { archives: BrushStoreChange[];
  /** Set when an area now holds more building data than any in the original game. */
  heavy?: true };

/** Catalog buildings are numbered after room for more palette props. */
const CATALOG_KEYS = 1000;
/** A palette prop or a catalog building by id, with its number for `propKey`. The catalog is large, so it loads when first needed. */
async function propType(id: string): Promise<{ type: MapPropType; number: number } | undefined> {
  const index = MAP_PROP_TYPES.findIndex(entry => entry.id === id);
  if (index >= 0) return { type: MAP_PROP_TYPES[index], number: index + 1 };
  const { mapBuildingIndex, mapBuildingType } = await import("./mapBuildingCatalog");
  const type = mapBuildingType(id);
  return type && { type, number: CATALOG_KEYS + mapBuildingIndex(id) };
}

const propKey = (tileIndex: number, rotation: StampRotation, number: number) => tileIndex | (rotation << 10) | (number << 12);
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");

type Binding = { textureName?: string; paletteName?: string };
type DonorModel = { resource: Resource; bindings: Binding[]; bank: ReturnType<typeof readNitroResources> };

/** The offsets of a building's texture pattern animations (BTP0) in its metadata. */
function patternClips(meta: Uint8Array) {
  if (meta.length < 36) return [];
  return [20, 24, 28, 32].flatMap(field => {
    const start = 16 + readU32(meta, field);
    return start >= 36 && start + 16 <= meta.length && readAscii(meta, start, 4) === "BTP0" ? [start] : [];
  });
}

/** Textures the model's materials use, then the ones its texture animation switches to. */
function textureBindings(resource: Resource, bank: DonorModel["bank"]) {
  const bindings: Binding[] = materialRecords(resource.model).map(({ textureName, paletteName }) => ({ textureName, paletteName }));
  const materials = new Map(materialRecords(resource.model).map(record => [record.name, record]));
  for (const start of patternClips(resource.meta)) for (const clip of readNitroTexturePatterns(resource.meta.slice(start, start + readU32(resource.meta, start + 8)))) for (const { name, keys } of clip.tracks) {
    const own = materials.get(name);
    for (const key of keys) bindings.push({ textureName: key.textureName ?? own?.textureName, paletteName: key.paletteName ?? own?.paletteName });
  }
  const seen = new Set<string>();
  // A few models name a texture their own area lacks; the game draws those without one.
  return bindings.filter(({ textureName, paletteName }) => {
    const key = `${textureName}/${paletteName}`;
    if (seen.has(key) || !bank.textures.some(texture => texture.name === textureName)) return false;
    seen.add(key);
    return true;
  });
}

/** The donor's model and its door, if it has one, each with the textures they use, from the source ROM. */
function donorProp(rom: NintendoDSRom, type: MapPropType): { building: DonorModel; door?: DonorModel } {
  const area = parseAreaHeader(rom.getFileByName(AREA_PATH), type.donor.area), kind = type.donor.interior ? "interior" : "exterior", name = type.label.toLowerCase();
  const bundle = new NARC(rom.getFileByName(ARCHIVES[kind].models.path)).files[area.buildingsId];
  ensure(bundle?.length, `The source ROM is missing the ${name}'s building bundle.`);
  const textures = new NARC(rom.getFileByName(ARCHIVES[kind].textures.path)).files[area.buildingsId];
  ensure(textures?.length, `The source ROM is missing the ${name}'s textures.`);
  const resources = bundleResources(bundle), bank = readNitroResources(textures);
  const find = (uid: number) => resources.find(entry => readU16(entry.meta, 0) === uid && readAscii(entry.model, 0, 4) === "BMD0");
  const donor = (resource: Resource): DonorModel => ({ resource, bindings: textureBindings(resource, bank), bank });
  const resource = find(type.donor.uid);
  ensure(resource && readNitroModelNames(resource.model).includes(type.donor.name), `The source ROM's ${name} is not the vanilla model.`);
  const doorUid = readU16(resource!.meta, DOOR_UID), door = doorUid === NO_DOOR ? undefined : find(doorUid);
  return { building: donor(resource!), ...(door ? { door: donor(door) } : {}) };
}

const same = (a: Resource, b: Resource) => equalMapBytes(a.model, b.model);

/** The bindings whose names a pack already uses for different art. */
function textureClashes(pack: DonorModel["bank"], donor: DonorModel["bank"], bindings: readonly NativeTextureBinding[]) {
  return bindings.filter(({ textureName, paletteName, sourceTextureName, sourcePaletteName }) => {
    const ours = pack.textures.find(t => t.name === textureName), theirs = donor.textures.find(t => t.name === (sourceTextureName ?? textureName));
    if (ours && theirs && (ours.params.width() !== theirs.params.width() || ours.params.height() !== theirs.params.height() || ours.params.format() !== theirs.params.format() || !equalMapBytes(ours.data1, theirs.data1))) return true;
    const length = PALETTE_BYTES[theirs?.params.format() ?? 0];
    const mine = pack.palettes.find(p => p.name === paletteName), source = donor.palettes.find(p => p.name === (sourcePaletteName ?? paletteName));
    if (!mine || !source || !length) return false;
    // A pack's last palette can end early, so compare the colours both have.
    const [a, b] = [mine, source].map(({ block, offset }) => block.slice(offset, offset + length)), shared = Math.min(a.length, b.length);
    return !equalMapBytes(a.slice(0, shared), b.slice(0, shared));
  });
}

/** Write new names over 16-byte name entries. The game reads these tables in order and looks each name up in the texture pack. */
function renameEntries(bytes: Uint8Array, at: number, count: number, renames: ReadonlyMap<string, string>) {
  for (let i = 0; i < count; i++) {
    const next = renames.get(readAscii(bytes, at + i * 16, 16).split("\0")[0]);
    if (next) bytes.set(Uint8Array.from({ length: 16 }, (_, k) => next.charCodeAt(k) || 0), at + i * 16);
  }
}

/** The model and its texture animation bound to renamed textures and palettes. */
function renameTextures({ meta, model }: Resource, textures: ReadonlyMap<string, string>, palettes: ReadonlyMap<string, string>): Resource {
  const next = { meta: meta.slice(), model: model.slice() };
  const blocks = readU16(model, 14), mdl = Array.from({ length: blocks }, (_, i) => readU32(model, 16 + i * 4)).find(at => readAscii(model, at, 4) === "MDL0");
  ensure(mdl !== undefined, "Missing model block.");
  const names = (dictionary: number) => { const entries = dictionary + readU16(model, dictionary + 6); return entries + readU16(model, entries + 2); };
  const first = mdl! + 8, start = mdl! + readU32(model, first + readU16(model, first + 6) + 4), materials = start + readU32(model, start + 8);
  for (const [field, renames] of [[0, textures], [2, palettes]] as const) {
    const dictionary = materials + readU16(model, materials + field);
    renameEntries(next.model, names(dictionary), model[dictionary + 1], renames);
  }
  for (const clip of patternClips(meta)) {
    const pattern = Array.from({ length: readU16(meta, clip + 14) }, (_, i) => clip + readU32(meta, clip + 16 + i * 4)).find(at => readAscii(meta, at, 4) === "PAT0");
    if (pattern === undefined) continue;
    const list = pattern + 8, entries = list + readU16(meta, list + 6);
    for (let i = 0; i < meta[list + 1]; i++) {
      const base = pattern + readU32(meta, entries + 4 + i * readU16(meta, entries));
      renameEntries(next.meta, base + readU16(meta, base + 8), meta[base + 6], textures);
      renameEntries(next.meta, base + readU16(meta, base + 10), meta[base + 7], palettes);
    }
  }
  return next;
}

type Destination = { id: number; before: Uint8Array; resources: Resource[]; packBefore: Uint8Array; pack: Uint8Array };

/** Put a model and its textures in every destination bundle, under one UID. Textures whose names are taken by other art are copied under new names. */
function installModel(bundles: Destination[], donor: DonorModel, wantedUid: number, label: string): number {
  const banks = bundles.map(({ pack }) => readNitroResources(pack));
  const textures = new Map<string, string>(), palettes = new Map<string, string>();
  let renamed = 0;
  const fresh = (name: string) => `${name.slice(0, 11)}_p${(renamed++).toString(36)}`;
  const bound = (): NativeTextureBinding[] => donor.bindings.map(({ textureName, paletteName }) => ({ textureName: textureName && (textures.get(textureName) ?? textureName), paletteName: paletteName && (palettes.get(paletteName) ?? paletteName), sourceTextureName: textureName, sourcePaletteName: paletteName }));
  for (let attempt = 0; ; attempt++) {
    const clashes = banks.flatMap(bank => textureClashes(bank, donor.bank, bound()));
    if (!clashes.length) break;
    ensure(attempt < 100, `This area has no free texture names left for the ${label}.`);
    for (const { sourceTextureName: texture, sourcePaletteName: palette } of clashes) {
      if (texture) textures.set(texture, fresh(texture));
      if (palette) palettes.set(palette, fresh(palette));
    }
  }
  const resource = textures.size || palettes.size ? renameTextures(donor.resource, textures, palettes) : donor.resource;
  const usable = (uid: number) => bundles.every(({ resources }) => resources.every(entry => readU16(entry.meta, 0) !== uid || same(entry, resource)));
  const existing = bundles[0].resources.find(entry => same(entry, resource) && readU16(entry.meta, 0) < UID_LIMIT && usable(readU16(entry.meta, 0)));
  let uid = existing ? readU16(existing.meta, 0) : usable(wantedUid) ? wantedUid : -1;
  for (let candidate = UID_LIMIT - 1; uid < 0 && candidate > 0; candidate--) if (usable(candidate)) uid = candidate;
  ensure(uid >= 0, "No free building UID is left in this area's bundle.");
  for (const bundle of bundles) {
    if (!bundle.resources.some(entry => readU16(entry.meta, 0) === uid)) {
      ensure(bundle.resources.length < MODEL_LIMIT - 1, `This area already loads ${MODEL_LIMIT - 1} different building models, the most the game can hold.`);
      const meta = resource.meta.slice();
      writeU16(meta, 0, uid);
      bundle.resources.push({ meta, model: resource.model.slice() });
    }
    bundle.pack = addNativeTextures(bundle.pack, donor.bank, bound());
  }
  return uid;
}

function archiveStore(project: ProjectState, rom: NintendoDSRom, name: NarcName, path: string) {
  const fileId = rom.fileId(path);
  const store = project.narcs[name] ?? createNarcStore(name, path, fileId, new NARC(getRomFileBytes(project, rom, fileId)));
  ensure(store.fileId === fileId && store.sourcePath === path, "Conflicting building archive store.");
  project.narcs[name] = store;
  return store;
}

/** Place a prop with its turned footprint's top-left tile at each anchor, in every seasonal variant of the chunk. */
export async function placeMapProps(project: ProjectState, scene: Map3dSceneData, anchors: readonly Map3dTile[], typeId: string, rotation: StampRotation, { isCurrent = () => true, allowBlocked = false }: { isCurrent?: () => boolean; allowBlocked?: boolean } = {}): Promise<PropStroke> {
  const chosen = project.session.baseRom === "BW2" ? await propType(typeId) : undefined;
  ensure(chosen, "Choose a model for this game.");
  const { type, number } = chosen!;
  const turn = (type.rotatable ? rotation : 0) as StampRotation;
  const { result, skip } = startBrushStroke<PropStroke>({ action: "place", maps: [], archives: [], count: 0, skipped: 0, skipReasons: [] });
  if (!anchors.length) return result;
  const context = await mapBrushContext(project, scene, isCurrent, "model");
  ensure(isCurrent(), "The map changed while placing models. Try again.");
  const { game, rom, maps } = context;
  const donor = donorProp(rom, type);
  const pending = new Map<number, { tileIndex: number; tiles: ReturnType<typeof footprint>; ground: number; mirrored: boolean }[]>();
  const contents = new Map<number, ReturnType<typeof readGen5MapBin>>();
  const footprint = (tileIndex: number) => {
    const [width, depth] = stampSize(type, turn), x = tileIndex % 32, y = Math.floor(tileIndex / 32);
    if (x + width > 32 || y + depth > 32) return undefined;
    return Array.from({ length: width * depth }, (_, i) => ({ index: (y + Math.floor(i / width)) * 32 + x + i % width, blocked: stampBlocked(type, turn, i % width, Math.floor(i / width)) }));
  };
  const occupied = new Map<number, Set<number>>();
  for (const { tileIndex, variants } of brushDestinations(scene, anchors, context, skip)) {
    const tiles = footprint(tileIndex);
    if (!tiles) { skip("outside-map"); continue; }
    const stroke: { id: number; ground: number; mirrored: boolean }[] = [];
    let failure: { reason: PropSkipReason; season?: MatrixSeason } | undefined;
    for (const { id, season } of variants) {
      const bytes = maps.rawFiles[id];
      if (!bytes?.length) { failure = { reason: "missing-map", season }; break; }
      let map = contents.get(id);
      if (!map) { map = readGen5MapBin(bytes); contents.set(id, map); }
      if (tiles.some(tile => occupied.get(id)?.has(tile.index))) { failure = { reason: "occupied", season }; break; }
      const site = underSpan(project, id, tiles.map(tile => tile.index)) ?? treeSite(map, tiles.map(tile => tile.index), game, { allowBlocked });
      if (typeof site === "string") { failure = { reason: site, season }; break; }
      stroke.push({ id, ...site });
    }
    if (failure) { skip(failure.reason, failure.season); continue; }
    for (const { id, ground, mirrored } of stroke) {
      pending.set(id, [...(pending.get(id) ?? []), { tileIndex, tiles, ground, mirrored }]);
      const used = occupied.get(id) ?? new Set<number>();
      tiles.forEach(tile => used.add(tile.index));
      occupied.set(id, used);
    }
    result.count++;
  }
  if (!pending.size) return result;

  // Every bundle that can draw these chunks gets the model, under one UID that is free (or already this model) in all of them.
  const areas = areasFor(project, context, new Set(pending.keys())).map(({ area, season }) => context.areaHeader(area, season));
  const kind = areas[0].isExterior ? "exterior" : "interior";
  ensure(areas.every(area => area.isExterior === areas[0].isExterior), "This map is shared by an indoor and an outdoor area, which load different buildings.");
  const { models, textures } = ARCHIVES[kind];
  const bundleStore = archiveStore(project, rom, models.name, models.path), textureStore = archiveStore(project, rom, textures.name, textures.path);
  const bundles = [...new Set(areas.map(area => area.buildingsId))].map((id): Destination => {
    const before = bundleStore.rawFiles[id], pack = textureStore.rawFiles[id];
    ensure(before?.length, `Building bundle ${id} is missing.`);
    ensure(pack?.length, `Building texture pack ${id} is missing.`);
    return { id, before, resources: bundleResources(before), packBefore: pack, pack };
  });
  const label = type.label.toLowerCase();
  if (donor.door) {
    // The door gets its UID first, since the building's metadata names it.
    const doorUid = installModel(bundles, donor.door, readU16(donor.door.resource.meta, 0), label), meta = donor.building.resource.meta.slice();
    writeU16(meta, DOOR_UID, doorUid);
    donor.building.resource = { ...donor.building.resource, meta };
  }
  const uid = installModel(bundles, donor.building, type.donor.uid, label);
  for (const { id, before, resources, packBefore, pack } of bundles) {
    if (resources.length === bundleResources(before).length && equalMapBytes(pack, packBefore)) continue;
    const after = packBundle(String.fromCharCode(before[0], before[1]), resources);
    if (!equalMapBytes(after, before)) result.archives.push({ store: models.name, id, before: before.slice(), after });
    if (!equalMapBytes(pack, packBefore)) result.archives.push({ store: textures.name, id, before: packBefore.slice(), after: pack });
    const mapPack = Math.max(...areas.filter(area => area.buildingsId === id).map(area => project.narcs.map_textures?.rawFiles[area.texturesId]?.length ?? new NARC(rom.getFileByName(MAP_TEXTURES_PATH)).files[area.texturesId]?.length ?? 0));
    if (after.length > VANILLA_MODEL_BYTES[kind] || mapPack + pack.length > VANILLA_TEXTURE_BYTES) result.heavy = true;
  }

  const { origin, angle } = propPlacement(type, turn);
  for (const [id, props] of pending) {
    const { signature } = contents.get(id)!;
    let files = contents.get(id)!.files.slice();
    files[1] = files[1].slice();
    if (props.some(prop => prop.mirrored)) files[2] = files[2].slice();
    const originalsBefore = project.mapPropOriginals?.[id];
    const originalsAfter: ChunkPropOriginals = { ...originalsBefore };
    for (const { tileIndex, tiles, ground, mirrored } of props) {
      const x = (tileIndex % 32 - 16) * TILE + origin[0], z = (Math.floor(tileIndex / 32) - 16) * TILE + origin[1];
      // Placements store z flipped: the game draws a building at the chunk's centre minus z.
      const record = placementRecord(x, ground, -z, angle, uid);
      const original: MapPropOriginal = { type: type.id, rotation: turn, record: hex(record), tiles: [] };
      for (const { index, blocked } of tiles!) {
        if (!blocked) continue;
        const tile: MapTreeOriginalTile = { index, ...permission(files[1], index) };
        writePermission(files[1], index, TREE_TILE);
        if (mirrored) { tile.secondary = permission(files[2], index); writePermission(files[2], index, TREE_TILE); }
        original.tiles.push(tile);
      }
      files = editPlacements(files, { add: record });
      originalsAfter[propKey(tileIndex, turn, number)] = original;
    }
    result.maps.push({ id, before: maps.rawFiles[id].slice(), after: packGameFreakContainer(signature, files), originalsBefore, originalsAfter });
  }
  writeBrushStroke(project, PROPS, result, false);
  return result;
}

/** Remove brush-placed props whose footprint covers any of the tiles, restoring the tiles they blocked. */
export async function removeMapProps(project: ProjectState, scene: Map3dSceneData, tiles: readonly Map3dTile[], { isCurrent = () => true }: { isCurrent?: () => boolean } = {}): Promise<PropStroke> {
  const { result, skip } = startBrushStroke<PropStroke>({ action: "remove", maps: [], archives: [], count: 0, skipped: 0, skipReasons: [] });
  if (!tiles.length || !project.mapPropOriginals) return result;
  const context = await mapBrushContext(project, scene, isCurrent, "model");
  ensure(isCurrent(), "The map changed while removing models. Try again.");
  const { maps } = context;
  const pending = new Map<number, Set<number>>();
  const done = new Set<string>();
  const types = new Map<string, MapPropType>();
  for (const id of new Set(Object.values(project.mapPropOriginals).flatMap(chunk => Object.values(chunk).map(prop => prop.type)))) {
    const found = await propType(id);
    if (found) types.set(id, found.type);
  }
  for (const { tileIndex, variants } of brushDestinations(scene, tiles, context, skip)) {
    const saved: ChunkPropOriginals = project.mapPropOriginals?.[variants[0].id] ?? {};
    const found: [string, MapPropOriginal] | undefined = Object.entries(saved).find(([key, prop]) => {
      const type = types.get(prop.type);
      const anchor = Number(key) & 1023;
      if (!type) return false;
      const [width, depth] = stampSize(type, prop.rotation);
      const x = tileIndex % 32 - anchor % 32, y = Math.floor(tileIndex / 32) - Math.floor(anchor / 32);
      return x >= 0 && y >= 0 && x < width && y < depth;
    });
    if (!found) continue;
    const key = Number(found[0]);
    const doneKey = `${variants.map(v => v.id).join(",")}:${key}`;
    if (done.has(doneKey)) continue;
    done.add(doneKey);
    let failure: { reason: PropSkipReason; season?: MatrixSeason } | undefined;
    for (const { id, season } of variants) {
      const prop = project.mapPropOriginals?.[id]?.[key];
      if (!prop) continue;
      if (!maps.rawFiles[id]?.length) { failure = { reason: "missing-map", season }; break; }
      if (!placementRecords(readGen5MapBin(maps.rawFiles[id]).files).some(record => hex(record) === prop.record)) { failure = { reason: "changed-prop", season }; break; }
    }
    if (failure) { skip(failure.reason, failure.season); continue; }
    for (const { id } of variants) if (project.mapPropOriginals?.[id]?.[key]) pending.set(id, (pending.get(id) ?? new Set()).add(key));
    result.count++;
  }
  for (const [id, keys] of pending) {
    const bin = readGen5MapBin(maps.rawFiles[id]);
    let files = bin.files.slice();
    files[1] = files[1].slice();
    if (bin.placements === 3) files[2] = files[2].slice();
    const originalsBefore = project.mapPropOriginals?.[id];
    const originals = { ...originalsBefore };
    for (const key of keys) {
      const prop = originals[key];
      for (const tile of prop.tiles) {
        writePermission(files[1], tile.index, tile);
        if (tile.secondary) writePermission(files[2], tile.index, tile.secondary);
      }
      const index = placementRecords(files).findIndex(record => hex(record) === prop.record);
      if (index >= 0) files = editPlacements(files, { remove: index });
      delete originals[key];
    }
    result.maps.push({ id, before: maps.rawFiles[id].slice(), after: packGameFreakContainer(bin.signature, files), originalsBefore, originalsAfter: Object.keys(originals).length ? originals : undefined });
  }
  if (result.count) writeBrushStroke(project, PROPS, result, false);
  return result;
}

const PROPS: BrushStrokeKind<PropStroke> = {
  originals: "mapPropOriginals",
  thing: "model",
  counted: countedAs("model"),
  actions: { place: { done: "Placed", label: "Place Models" }, remove: { done: "Removed", label: "Remove Models" } },
  changesAssets: () => true,
  afterWrite(project, stroke) {
    if (stroke.archives.length) invalidateBuildingLibrary(project);
  },
};

export const undoMapProps = (project: ProjectState, stroke: PropStroke) => undoBrushStroke(project, PROPS, stroke);
export const redoMapProps = (project: ProjectState, stroke: PropStroke) => redoBrushStroke(project, PROPS, stroke);

