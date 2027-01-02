import { packTreeCommands, readTreeCommands, TREE_TAG } from "./mapTreeDisplayList";
import { readCommands, position } from "./mapDisplayList";
import { concatBytes, readU16, toS16 } from "../nds/binary";
import { readNitroResources } from "./map3dModel";
import { extendGrassDraws, packGrassCommands, terrainModelLayout, writeTerrainModel, type GpuCommand, type ModelBox, type TerrainModelLayout } from "./mapGrassGeometry";
import { ensure, materialRecords, replaceMaterialRecords, type NativeMaterialRecord } from "./nitroResourceWriter";
import { mergeBrushFaces } from "./mapFaceMerge";
export { mergeBrushFaces } from "./mapFaceMerge";

/**
 * Pieces of native terrain art (trees, ledges) added by a map brush. They live in their own terrain shapes, one per
 * native material, named with the brush's prefix ("t1_ki02ax" for a tree on the primary collision layer, "t2_" for
 * the second). Each piece's run of faces starts with a tag: a texture coordinate that the next command always
 * overrides, holding a magic byte and a 24-bit payload (where the piece is), so pieces can be found and removed later
 * without the source ROM. The original terrain lists stay byte-for-byte.
 */
export type BrushMember = 1 | 2;
export type BrushKind = { prefixes: Readonly<Record<BrushMember, string>>; magic: number; tool: string };

/** One vertex with the attributes the GPU had latched when it was submitted. */
export type BrushVertex = { position: readonly [number, number, number]; color?: number; normal?: number; texcoord?: number; normalLast?: boolean };
/**
 * `nativeName` draws the part with a material under its own native name rather than the brush's prefixed copy, so
 * an area texture animation keyed by that name (Floccesy's swaying flowers) also moves it. The shape keeps the prefix.
 */
export type BrushPart = { record: NativeMaterialRecord; shapeHeader: Uint8Array; faces: BrushVertex[][]; nativeName?: boolean };
/** A piece to add: model-space faces per native material, and its 24-bit tag payload. */
export type BrushPiece = { payload: number; parts: readonly BrushPart[] };

/** A texture coordinate over the ground: x·a + z·b + c in texels, in the coordinates of the chunk it was copied from. */
export type Affine = readonly [a: number, b: number, c: number];
const texel = (v: BrushVertex): [number, number] => [toS16(v.texcoord ?? 0) / 16, toS16((v.texcoord ?? 0) >>> 16) / 16];
export const evaluate = ([a, b, c]: Affine, x: number, z: number) => a * x + b * z + c;
/** The texture's place over a flat face, or nothing where the face stretches it unevenly. */
export function mapping(face: readonly BrushVertex[]): { u: Affine; v: Affine } | undefined {
  let best: [BrushVertex, BrushVertex, BrushVertex] | undefined, most = 1e-3;
  for (let i = 1; i + 1 < face.length; i++) for (let k = i + 1; k < face.length; k++) {
    const [a, b, c] = [face[0], face[i], face[k]].map(v => v.position), area = Math.abs((b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]));
    if (area > most) { most = area; best = [face[0], face[i], face[k]]; }
  }
  if (!best) return undefined;
  const [a, b, c] = best.map(v => ({ x: v.position[0], z: v.position[2], t: texel(v) }));
  const det = (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z);
  const solve = (axis: 0 | 1): Affine => {
    const p = b.t[axis] - a.t[axis], q = c.t[axis] - a.t[axis];
    const gx = (p * (c.z - a.z) - q * (b.z - a.z)) / det, gz = (q * (b.x - a.x) - p * (c.x - a.x)) / det;
    return [gx, gz, a.t[axis] - gx * a.x - gz * a.z];
  };
  const u = solve(0), v = solve(1);
  return face.every(vertex => { const [s, t] = texel(vertex), [x, , z] = vertex.position; return Math.abs(evaluate(u, x, z) - s) < 0.6 && Math.abs(evaluate(v, x, z) - t) < 0.6; }) ? { u, v } : undefined;
}

/** Decode a native display list into faces (3 or 4 vertices each) in model units times `scale`. */
export function decodeFaces(list: Uint8Array, scale: number): BrushVertex[][] {
  const error = "A native shape uses a display list the map brush cannot read.";
  const faces: BrushVertex[][] = [];
  let state: Omit<BrushVertex, "position"> = {};
  let last = [0, 0, 0], prim = -1, run: BrushVertex[] = [];
  const flush = () => {
    if (prim === 0) for (let i = 0; i + 2 < run.length; i += 3) faces.push(run.slice(i, i + 3));
    else if (prim === 1) for (let i = 0; i + 3 < run.length; i += 4) faces.push(run.slice(i, i + 4));
    else if (prim === 2) for (let i = 0, odd = false; i + 2 < run.length; i++, odd = !odd) faces.push(odd ? [run[i], run[i + 2], run[i + 1]] : [run[i], run[i + 1], run[i + 2]]);
    else if (prim === 3) for (let i = 0; i + 3 < run.length; i += 2) faces.push([run[i], run[i + 1], run[i + 3], run[i + 2]]);
    run = [];
  };
  for (const { op, params } of readCommands(list, error)) {
    if (op === 0x40) { flush(); prim = params[0] & 3; }
    else if (op === 0x41) { flush(); prim = -1; }
    else if (op === 0x20) state = { ...state, color: params[0], normalLast: false };
    else if (op === 0x21) state = { ...state, normal: params[0], normalLast: true };
    else if (op === 0x22) state = { ...state, texcoord: params[0] };
    else {
      ensure(prim >= 0, error);
      last = position(op, params, last);
      run.push({ ...state, position: [last[0] * scale, last[1] * scale, last[2] * scale] });
    }
  }
  flush();
  return faces;
}

/** Which material each terrain shape is drawn with, in draw order. */
export function shapeMaterials(file: Uint8Array) {
  const native = readNitroResources(file).models[0];
  ensure(native, "Missing terrain model.");
  const draws: { shape: number; material: number }[] = [];
  let bound = -1;
  for (const op of native.renderOps) {
    if (op.kind === "bindMaterial") bound = op.material;
    if (op.kind === "draw") draws.push({ shape: op.piece, material: bound });
  }
  return { native, draws };
}

export function rootIsIdentity(file: Uint8Array) {
  const root = readNitroResources(file).models[0]?.objects[0]?.matrix;
  return Boolean(root?.every((value, index) => value === (index % 5 === 0 ? 1 : 0)));
}

/** Every native face drawn with one of `materials` (or with `texture`), with its material record and shape header. */
export function nativeFaces(file: Uint8Array, materials: readonly string[], tool: string, texture?: string) {
  const layout = terrainModelLayout(file, tool);
  const records = materialRecords(file);
  const parts: BrushPart[] = [];
  for (const { shape, material } of shapeMaterials(file).draws) {
    const record = records[material];
    if (!record || !(materials.includes(record.name) || (texture && record.textureName === texture))) continue;
    const source = layout.shapes[shape];
    ensure(source, `Missing native terrain shape ${shape}.`);
    const faces = decodeFaces(source.list, layout.scale);
    const existing = parts.find(part => part.record.name === record.name);
    if (existing) existing.faces.push(...faces);
    else parts.push({ record, shapeHeader: source.header.slice(), faces });
  }
  return parts;
}

// ---------- Continuing textures along runs ----------

export type TextureStep = [number, number];
const positionKey = (vertex: BrushVertex) => vertex.position.map(n => n.toFixed(2)).join(",");

/**
 * How far each face's texture moves per tile along a native run: the same face cut from the next tile (positions
 * relative to each tile) is compared vertex by vertex. A face clipped from one long native face gets that face's
 * step; a face the game repeats on every tile gets none, so placing it on any tile matches the game's art.
 */
export function textureSteps(faces: readonly (readonly BrushVertex[])[], next: readonly (readonly BrushVertex[])[]): TextureStep[] {
  return faces.map(face => {
    const shape = face.map(positionKey).sort().join("|");
    const match = next.find(other => other.length === face.length && other.map(positionKey).sort().join("|") === shape);
    if (!match) return [0, 0];
    const later = new Map(match.map(vertex => [positionKey(vertex), vertex.texcoord]));
    const deltas = face.flatMap(vertex => {
      const other = later.get(positionKey(vertex));
      if (vertex.texcoord === undefined || other === undefined) return [];
      return [[toS16(other) - toS16(vertex.texcoord), toS16(other >>> 16) - toS16(vertex.texcoord >>> 16)]];
    });
    return deltas.length === face.length && deltas.every(([s, t]) => Math.abs(s - deltas[0][0]) <= 2 && Math.abs(t - deltas[0][1]) <= 2)
      ? [deltas[0][0], deltas[0][1]] : [0, 0];
  });
}

/** Faces with each one's texture moved `count` tiles along by its step. */
export function stepTextures(faces: readonly (readonly BrushVertex[])[], steps: readonly TextureStep[] | undefined, count: number): BrushVertex[][] {
  return faces.map((face, i) => {
    const step = steps?.[i];
    if (!step || !count || (!step[0] && !step[1])) return [...face];
    return face.map(vertex => vertex.texcoord === undefined ? vertex : {
      ...vertex,
      texcoord: (((toS16(vertex.texcoord) + count * step[0]) & 0xffff) | (((toS16(vertex.texcoord >>> 16) + count * step[1]) & 0xffff) << 16)) >>> 0,
    });
  });
}

/** GPU commands drawing faces as independent triangles and quads, every vertex with its own latched attributes. */
export function encodeFaceCommands(faces: readonly (readonly BrushVertex[])[], scale: number, tool: string): GpuCommand[] {
  const coord = (value: number) => {
    const fixed = Math.round(value * 4096 / scale);
    ensure(fixed >= -32768 && fixed <= 32767, `The ${tool} reaches beyond this terrain model's coordinate range.`);
    return fixed & 65535;
  };
  const commands: GpuCommand[] = [];
  for (const corners of [3, 4]) {
    const group = faces.filter(face => face.length === corners);
    if (!group.length) continue;
    commands.push({ op: 0x40, params: [corners === 3 ? 0 : 1] });
    for (const face of group) for (const vertex of face) {
      const lighting: GpuCommand[] = [];
      if (vertex.color !== undefined) lighting.push({ op: 0x20, params: [vertex.color] });
      if (vertex.normal !== undefined) lighting[vertex.normalLast ? "push" : "unshift"]({ op: 0x21, params: [vertex.normal] });
      commands.push(...lighting);
      if (vertex.texcoord !== undefined) commands.push({ op: 0x22, params: [vertex.texcoord] });
      const [x, y, z] = vertex.position;
      commands.push({ op: 0x23, params: [coord(x) | (coord(y) << 16), coord(z)] });
    }
    commands.push({ op: 0x41, params: [] });
  }
  return commands;
}

function pieceCommands(magic: number, payload: number, part: BrushPart, scale: number, tool: string): GpuCommand[] {
  const tag = { op: 0x22, params: [((magic << 24) | (payload & 0xffffff)) >>> 0] };
  // A piece with no faces is only its tag, in an empty primitive (which draws nothing).
  if (!part.faces.length) return [tag, { op: 0x40, params: [1] }, { op: 0x41, params: [] }];
  return [tag, ...encodeFaceCommands(part.faces, scale, tool)];
}

/** Vertices, polygons and quads a native display list submits, as the model header counts them. */
export function countDisplayList(list: Uint8Array) {
  let vertices = 0, polygons = 0, quads = 0, prim = -1, run = 0;
  const close = () => {
    if (prim === 0) polygons += Math.floor(run / 3);
    else if (prim === 1) { polygons += Math.floor(run / 4); quads += Math.floor(run / 4); }
    else if (prim === 2) polygons += Math.max(0, run - 2);
    else if (prim === 3) { const n = Math.max(0, Math.floor((run - 2) / 2)); polygons += n; quads += n; }
    run = 0;
  };
  for (const { op, params } of readCommands(list, "A native shape uses a display list the map brush cannot read.")) {
    if (op === 0x40) { close(); prim = params[0] & 3; }
    else if (op === 0x41) { close(); prim = -1; }
    else if (op >= 0x23 && op <= 0x28) { vertices++; run++; }
  }
  close();
  return { vertices, polygons, quads };
}

function faceCounts(parts: readonly { faces: readonly (readonly unknown[])[] }[]) {
  let vertices = 0, polygons = 0, quads = 0;
  for (const part of parts) for (const face of part.faces) {
    vertices += face.length;
    polygons++;
    if (face.length === 4) quads++;
  }
  return { vertices, polygons, quads };
}

function pieceBox(piece: BrushPiece): ModelBox {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const part of piece.parts) for (const face of part.faces) for (const { position } of face) {
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], position[axis]);
      max[axis] = Math.max(max[axis], position[axis]);
    }
  }
  return { min, max };
}

function rootStored(file: Uint8Array) {
  const native = readNitroResources(file).models[0];
  return native.renderOps[1]?.kind === "store" && native.renderOps[1].stack === 0 &&
    !native.renderOps.slice(2).some(op => (op.kind === "store" || op.kind === "mix") && op.stack === 0);
}

/** Add brush pieces to a terrain model. The native node data, material records and display lists are kept. */
export function appendBrushPieces(modelFile: Uint8Array, kind: BrushKind, given: readonly BrushPiece[], member: BrushMember = 1) {
  if (!given.length) return modelFile;
  // Each piece draws as few polygons as it can; the tag still marks the whole piece.
  const pieces = given.map(piece => ({ ...piece, parts: piece.parts.map(part => ({ ...part, faces: mergeBrushFaces(part.faces) })) }));
  ensure(rootIsIdentity(modelFile), `This chunk has a transformed root node the ${kind.tool} cannot extend.`);
  const records = materialRecords(modelFile), originalMaterialCount = records.length;
  const prefix = kind.prefixes[member];
  const bound = new Map<string, { record: NativeMaterialRecord; header: Uint8Array }>();
  const same = (record: NativeMaterialRecord, source: NativeMaterialRecord) => record.textureName === source.textureName && record.paletteName === source.paletteName;
  for (const piece of pieces) for (const { record: source, shapeHeader, nativeName } of piece.parts) {
    const name = `${prefix}${source.name}`;
    if (bound.has(name)) continue;
    ensure(name.length <= 16, `The native material ${source.name} has too long a name for the ${kind.tool}.`);
    // A native-named part shares the chunk's own material of that name when it draws the same texture.
    const native = nativeName ? records.find(record => record.name === source.name) : undefined;
    let record = nativeName && (!native || same(native, source)) ? native : records.find(record => record.name === name);
    const materialName = nativeName && (!native || same(native, source)) ? source.name : name;
    if (record) {
      // The brush's own prefixed material keeps the texture it was first bound to (a renamed copy, after a clash).
      ensure(same(record, source) || (!nativeName && record.name === name), `A custom material conflicts with the ${kind.tool}.`);
    } else {
      record = { ...source, name: materialName };
      records.push(record);
    }
    bound.set(name, { record, header: shapeHeader });
  }
  const file = records.length === originalMaterialCount ? modelFile : replaceMaterialRecords(modelFile, records);
  const layout: TerrainModelLayout = terrainModelLayout(file, kind.tool);
  const { scale, shapes, original } = layout;
  const added = faceCounts(pieces.flatMap(piece => piece.parts));
  ensure(readU16(original, 38) + added.polygons <= 2048 && readU16(original, 36) + added.vertices <= 6144,
    `This chunk has reached the DS geometry limit. Try a smaller ${kind.tool} edit.`);
  const draws: number[] = [];
  for (const [name, { record, header }] of bound) {
    const commands = pieces.flatMap(piece => piece.parts.filter(part => `${prefix}${part.record.name}` === name)
      .flatMap(part => pieceCommands(kind.magic, piece.payload, part, scale, kind.tool)));
    const existing = shapes.find(shape => shape.name === name);
    if (existing && kind.magic === TREE_TAG) {
      const prior = readTreeCommands(existing.list, "Cannot safely extend this tree layer.");
      existing.list = packTreeCommands(prior.concat(commands));
      continue;
    }
    const list = kind.magic === TREE_TAG ? packTreeCommands(commands) : packGrassCommands(commands);
    if (existing) {
      existing.list = concatBytes([existing.list, list]);
    } else {
      draws.push(4, records.indexOf(record), 5, shapes.length);
      shapes.push({ name, data: new Uint8Array(4), header: header.slice(), list });
    }
  }
  const sbc = extendGrassDraws(layout.sbc, draws, rootStored(file), kind.tool);
  return writeTerrainModel(file, layout, sbc, added, pieces.map(pieceBox));
}

type PlacedRun = { key: number; commands: GpuCommand[]; vertices: number; polygons: number; quads: number };
/** The key of a placed piece: its tag payload, offset per collision layer. */
export const brushPieceKey = (payload: number, member: BrushMember) => payload + (member - 1) * 0x1000000;

function readRuns(list: Uint8Array, member: BrushMember, kind: BrushKind): PlacedRun[] {
  const error = `A piece placed with the ${kind.tool} was modified and cannot be removed safely.`;
  const commands = kind.magic === TREE_TAG ? readTreeCommands(list, error) : readCommands(list, error);
  const runs: PlacedRun[] = [];
  let run: PlacedRun | undefined, prim = -1, verticesInPrim = 0;
  for (const [i, command] of commands.entries()) {
    if (command.op === 0x22 && command.params[0] >>> 24 === kind.magic && commands[i + 1]?.op === 0x40) {
      ensure(prim < 0, error);
      run = { key: brushPieceKey(command.params[0] & 0xffffff, member), commands: [command], vertices: 0, polygons: 0, quads: 0 };
      runs.push(run);
      continue;
    }
    ensure(run, error);
    run.commands.push(command);
    if (command.op === 0x40) {
      ensure(prim < 0 && [0, 1].includes(command.params[0]), error);
      prim = command.params[0];
      verticesInPrim = 0;
    } else if (command.op === 0x41) {
      ensure(prim >= 0, error);
      const corners = prim === 0 ? 3 : 4;
      ensure(verticesInPrim % corners === 0, error);
      run.polygons += verticesInPrim / corners;
      if (corners === 4) run.quads += verticesInPrim / 4;
      prim = -1;
    } else if (command.op >= 0x23 && command.op <= 0x28) {
      ensure(prim >= 0, error);
      run.vertices++;
      verticesInPrim++;
    }
  }
  ensure(prim < 0, error);
  return runs;
}

export type PlacedBrushPiece = { member: BrushMember; payload: number; materials: Set<string> };

/** Find the pieces a brush placed, keyed by brushPieceKey. */
export function readBrushPieces(file: Uint8Array, kind: BrushKind) {
  const layout = terrainModelLayout(file, kind.tool);
  const { native, draws } = shapeMaterials(file);
  const prefixes = Object.entries(kind.prefixes).map(([member, prefix]) => ({ member: Number(member) as BrushMember, prefix }));
  const pieces = new Map<number, PlacedBrushPiece>();
  const shapes = layout.shapes.flatMap((shape, id) => {
    const owner = prefixes.find(({ prefix }) => shape.name.startsWith(prefix));
    if (!owner) return [];
    const material = draws.filter(draw => draw.shape === id).map(draw => native.materials[draw.material]?.name);
    ensure(material.length === 1 && (material[0] === shape.name || material[0] === shape.name.slice(owner.prefix.length)),
      `A piece placed with the ${kind.tool} has a different draw sequence and cannot be removed safely.`);
    const runs = readRuns(shape.list, owner.member, kind);
    for (const run of runs) {
      const entry = pieces.get(run.key) ?? { member: owner.member, payload: run.commands[0].params[0] & 0xffffff, materials: new Set<string>() };
      entry.materials.add(shape.name.slice(owner.prefix.length));
      pieces.set(run.key, entry);
    }
    return [{ shape, runs }];
  });
  return {
    pieces,
    remove(keys: ReadonlySet<number>) {
      const selected = new Set([...keys].filter(key => pieces.has(key)));
      if (!selected.size) return file;
      const removed = { vertices: 0, polygons: 0, quads: 0 };
      const lists = new Map<string, Uint8Array>();
      for (const { shape, runs } of shapes) {
        const keep = runs.filter(run => !selected.has(run.key));
        if (keep.length === runs.length) continue;
        for (const run of runs) if (selected.has(run.key)) {
          removed.vertices += run.vertices;
          removed.polygons += run.polygons;
          removed.quads += run.quads;
        }
        // Keep shape indices and bindings stable. A NOP list draws nothing and is reused by the brush.
        const pack = kind.magic === TREE_TAG ? packTreeCommands : packGrassCommands;
        lists.set(shape.name, keep.length ? pack(keep.flatMap(run => run.commands)) : new Uint8Array(4));
      }
      const next = { ...layout, shapes: layout.shapes.map(shape => ({ ...shape, list: lists.get(shape.name) ?? shape.list })) };
      return writeTerrainModel(file, next, layout.sbc, { vertices: -removed.vertices, polygons: -removed.polygons, quads: -removed.quads });
    },
  };
}

/** The payload of the piece that holds a tile brush's merged faces; the tiles' own pieces carry only their tags. */
export const MERGED_PIECE_PAYLOAD = 0xffffff;

/**
 * Write a tile brush's pieces for a whole chunk (member 1): each tile keeps its own tag so it can be read back and
 * changed, while all their faces go into one piece and are merged across tiles. A straight fence or a patch of grass
 * then draws as a few long faces, as the game's own maps do, instead of a set of faces per tile.
 */
export function writeTileBrush(modelFile: Uint8Array, kind: BrushKind, tiles: readonly BrushPiece[]) {
  const placed = readBrushPieces(modelFile, kind);
  const keys = new Set([...placed.pieces].flatMap(([key, piece]) => piece.member === 1 ? [key] : []));
  const file = keys.size ? placed.remove(keys) : modelFile;
  if (!tiles.length) return file;
  const parts = new Map<string, BrushPart>();
  for (const piece of tiles) for (const part of piece.parts) {
    const key = `${part.record.name}|${part.nativeName ? 1 : 0}`;
    const existing = parts.get(key);
    if (existing) existing.faces.push(...part.faces);
    else parts.set(key, { ...part, faces: [...part.faces] });
  }
  const tags = tiles.map(piece => ({ payload: piece.payload, parts: [{ ...piece.parts[0]!, faces: [] }] }));
  return appendBrushPieces(file, kind, [...tags, { payload: MERGED_PIECE_PAYLOAD, parts: [...parts.values()].filter(part => part.faces.length) }], 1);
}

/** Shapes added by any map brush, which grass's source-terrain check must ignore. */
export function isBrushShape(name: string) {
  return /^[tlskfwprceb][12]_/.test(name);
}
/** Shapes of ground lifted by the elevation brush. Its level tops are ground like the map's own. */
export const isRaisedGround = (name: string) => /^e[12]_/.test(name);
/** Shapes of ground copied from elsewhere, which counts as the map's own ground for the brushes that paint on it. */
export const isCopiedGround = (name: string) => /^c[12]_/.test(name);
