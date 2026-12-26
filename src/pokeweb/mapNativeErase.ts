import { readU16, toS16 } from "../nds/binary";
import { recordGenericChange } from "./actionChangelog";
import { equalMapBytes, readGen5MapBin } from "./gen5MapImportFormats";
import { gen5HeightAt } from "./gen5MapHeightGeneration";
import type { Gen5PermissionTileLike } from "./gen5PermissionModel";
import { packGameFreakContainer, type Map3dSceneData, type Map3dTile } from "./map3dModel";
import { countDisplayList, decodeFaces, encodeFaceCommands, shapeMaterials, type BrushVertex } from "./mapBrushGeometry";
import { mapBrushContext } from "./mapGrass";
import { GRASS_Z_OFFSET, packGrassCommands, terrainModelLayout, writeTerrainModel } from "./mapGrassGeometry";
import { permission, writePermission } from "./mapBrushStroke";
import { brushDestinations, treeGround } from "./mapTrees";
import { ensure, materialRecords } from "./nitroResourceWriter";
import { markDirty, type ProjectState } from "./projectStore";

/**
 * Erasing the map's own grass, trees, ledges and fences. Native art is part of the terrain's display lists, often one long
 * face across many tiles (a grass rectangle, a row of tree cards, a ledge's lip), so erasing cuts the faces: what lies
 * inside the erased area goes, the rest is kept with its texture coordinates interpolated. The ground under the art is
 * already there (a ledge is a lip on flat ground; its jump tiles do the hopping). The game keeps no record of what a
 * tree, grass or ledge tile replaced, so those tiles take the most common plain ground value around them. Shapes the
 * brushes added are left to their own erasers. Fences are cut tile by tile along their run, whatever its slope.
 */
const TILE = 16;
const TREE_MATERIAL = /^ki\d/;
const GRASS_MATERIALS = new Set(["kusa_ec1", "kusa_ec2", "kusa_ec3", "kusa_ec1s", "kusa_ec2s"]);
const GRASS_CLASSES = new Set([4, 5, 6]);
const LEDGE_MATERIAL = /^dansa/;
/** The materials of every fence the fence brush draws, with the copies some maps draw under a numbered name. */
const FENCE_MATERIAL = /^(c01saku|saku01a|out07saku|out09_tesuri|fence_01|c8_fence_b2?|t2_saku01|c12_tesuri|c12_tesuri02|saku|c13_saku01)(_\d|_lm\d)?$/;
/** Caution barriers stand alone, each across two tiles, so one goes whole. */
const BARRIER_MATERIAL = "saku_001";
export const isNativeFenceMaterial = (name: string) => FENCE_MATERIAL.test(name) || name === BARRIER_MATERIAL;
/** The ground shadow some fences have: strips centred on the fence's line, in materials buildings use too. */
const SHADOW_MATERIAL = /^kage_out(_?\d)?$/;
const FENCE_SHADOW_WIDTH = 13;
/** Fence faces no longer than this are posts and end caps, which go whole; what a cut leaves of a longer face goes too if it is under `FENCE_SLIVER`. */
const FENCE_POST = 6;
const FENCE_SLIVER = 5;
/** How far a tile's walking height may be from the foot of a fence for the fence to be what blocks it. */
const FENCE_FOOT = TILE;
/** Shapes the tree, ledge, fence, stamp and thick grass brushes add (t1_, l2_, …): their own erasers handle them. */
const BRUSH_SHAPE = /^[tlfswk][12]_/;
/** Ledge jump classes: 114 and 115 hop right and left (the ledge runs along z), 116 and 117 hop up and down. */
const isLedgeClass = (tileClass: number) => tileClass >= 114 && tileClass <= 117;
const ledgeRunsAlongZ = (tileClass: number) => tileClass === 114 || tileClass === 115;
/** How far a ledge's lip may lean out of its tiles, across the ledge (up ledges lean about a quarter tile). */
const LEDGE_OVERHANG = TILE / 2;
const EPS = 1e-4;

type Rect = { x0: number; x1: number; z0: number; z1: number };
type Face = BrushVertex[];

const bounds = (face: readonly BrushVertex[]): Rect => ({
  x0: Math.min(...face.map(v => v.position[0])), x1: Math.max(...face.map(v => v.position[0])),
  z0: Math.min(...face.map(v => v.position[2])), z1: Math.max(...face.map(v => v.position[2])),
});
const tileRect = (index: number): Rect => {
  const x = (index % 32 - 16) * TILE, z = (Math.floor(index / 32) - 16) * TILE;
  return { x0: x, x1: x + TILE, z0: z, z1: z + TILE };
};

// ---------- Cutting faces ----------

const s10 = (value: number) => (value << 22) >> 22;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function mixColor(a: number, b: number, t: number) {
  const channel = (value: number, shift: number) => (value >>> shift) & 31;
  return [0, 5, 10].reduce((out, shift) => out | (Math.round(lerp(channel(a, shift), channel(b, shift), t)) << shift), 0);
}

function mixNormal(a: number, b: number, t: number) {
  const unpack = (value: number) => [s10(value), s10(value >>> 10), s10(value >>> 20)].map(n => n / 512);
  const [na, nb] = [unpack(a), unpack(b)], n = na.map((value, i) => lerp(value, nb[i], t));
  const length = Math.hypot(...n) || 1;
  return n.map(value => Math.max(-512, Math.min(511, Math.round(value / length * 512))) & 1023).reduce((out, value, i) => out | (value << (i * 10)), 0) >>> 0;
}

/** The point a fraction t of the way from a to b, with every attribute the face carries. */
function between(a: BrushVertex, b: BrushVertex, t: number): BrushVertex {
  const vertex: BrushVertex = { ...a, position: [0, 1, 2].map(i => lerp(a.position[i], b.position[i], t)) as [number, number, number] };
  if (a.texcoord !== undefined && b.texcoord !== undefined) {
    const u = Math.round(lerp(toS16(a.texcoord), toS16(b.texcoord), t)), v = Math.round(lerp(toS16(a.texcoord >>> 16), toS16(b.texcoord >>> 16), t));
    vertex.texcoord = ((u & 0xffff) | ((v & 0xffff) << 16)) >>> 0;
  }
  if (a.color !== undefined && b.color !== undefined && a.color !== b.color) vertex.color = mixColor(a.color, b.color, t);
  if (a.normal !== undefined && b.normal !== undefined && a.normal !== b.normal) vertex.normal = mixNormal(a.normal, b.normal, t);
  return vertex;
}

/** Keep the part of a polygon on one side of an axis line (x or z) — Sutherland–Hodgman in the ground plane. */
function clip(polygon: Face, axis: 0 | 2, limit: number, keepBelow: boolean): Face {
  const inside = (v: BrushVertex) => keepBelow ? v.position[axis] <= limit + EPS : v.position[axis] >= limit - EPS;
  const out: Face = [];
  polygon.forEach((current, i) => {
    const previous = polygon[(i + polygon.length - 1) % polygon.length];
    const [a, b] = [inside(previous), inside(current)];
    if (a !== b) {
      const span = current.position[axis] - previous.position[axis];
      out.push(between(previous, current, Math.abs(span) < EPS ? 0 : (limit - previous.position[axis]) / span));
    }
    if (b) out.push(current);
  });
  return out;
}

function area(face: Face) {
  let total = 0;
  for (let i = 1; i + 1 < face.length; i++) {
    const [a, b, c] = [face[0], face[i], face[i + 1]].map(v => v.position);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    total += Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
  }
  return total;
}

/** Drop repeated corners left by clipping, then split anything past a quad into a fan of triangles. */
function tidy(face: Face): Face[] {
  const points = face.filter((v, i) => {
    const next = face[(i + 1) % face.length];
    return next === v || Math.hypot(...v.position.map((n, axis) => n - next.position[axis])) > 1e-3;
  });
  if (points.length < 3 || area(points) < 1e-2) return [];
  if (points.length <= 4) return [points];
  return points.slice(1, -1).map((_, i) => [points[0], points[i + 1], points[i + 2]]);
}

/** The part of a face between two lines across one ground axis (x or z), as tidy faces. */
export function clipBetween(face: Face, axis: 0 | 2, lo: number, hi: number): Face[] {
  return tidy(clip(clip(face, axis, lo, false), axis, hi, true));
}

/** A face with a rectangle (in the ground plane) cut out of it. */
export function cutRect(face: Face, rect: Rect): Face[] {
  const box = bounds(face);
  if (box.x1 <= rect.x0 + EPS || box.x0 >= rect.x1 - EPS || box.z1 <= rect.z0 + EPS || box.z0 >= rect.z1 - EPS) return [face];
  const middle = clip(clip(face, 0, rect.x0, false), 0, rect.x1, true);
  return [
    clip(face, 0, rect.x0, true),
    clip(face, 0, rect.x1, false),
    clip(middle, 2, rect.z0, true),
    clip(middle, 2, rect.z1, false),
  ].flatMap(tidy);
}

// ---------- Finding native trees ----------

/**
 * A tree's footprint from the flat faces (shadow and canopy slices) over a tile. A forest draws these as long strips
 * covering a row of trees, one tree every `size` units from the strip's corner, so the tile's tree is the lattice cell
 * of the strip that holds it. Large trees (the "…1" materials) are 3×3 tiles; the rest are 2×2.
 */
export function nativeTreeAt(faces: readonly { face: BrushVertex[]; size: number }[], tile: Rect): Rect | undefined {
  const cx = (tile.x0 + tile.x1) / 2, cz = (tile.z0 + tile.z1) / 2;
  for (const { face, size } of faces) {
    const ys = face.map(v => v.position[1]);
    if (Math.max(...ys) - Math.min(...ys) > 0.1) continue;
    const b = bounds(face);
    if (cx <= b.x0 || cx >= b.x1 || cz <= b.z0 || cz >= b.z1) continue;
    const x0 = b.x0 + Math.floor((cx - b.x0) / size) * size, z0 = b.z0 + Math.floor((cz - b.z0) / size) * size;
    const snap = (value: number) => Math.round(value / TILE) * TILE;
    return { x0: snap(x0), x1: snap(x0) + size, z0: snap(z0), z1: snap(z0) + size };
  }
  return undefined;
}

// ---------- Finding native ledges ----------

/**
 * The native ledges the tiles touch, whole: every tile of each run of same-direction jump tiles along its length,
 * with the rectangle to cut its art from. The rectangle reaches half a tile across the ledge, except toward another
 * ledge tile, so a lip leaning out of its row goes too.
 */
export function nativeLedgesAt(per: Uint8Array, tiles: ReadonlySet<number>): { tiles: Set<number>; rects: Rect[]; ledges: number } {
  const classAt = (x: number, z: number) => x < 0 || z < 0 || x > 31 || z > 31 ? 0 : permission(per, z * 32 + x).tileClass;
  const found = new Set<number>(), rects: Rect[] = [];
  let ledges = 0;
  for (const index of tiles) {
    const tileClass = permission(per, index).tileClass;
    if (!isLedgeClass(tileClass) || found.has(index)) continue;
    ledges++;
    const alongZ = ledgeRunsAlongZ(tileClass), x = index % 32, z = Math.floor(index / 32);
    const step = (n: number) => alongZ ? [x, z + n] as const : [x + n, z] as const;
    let lo = 0, hi = 0;
    while (classAt(...step(lo - 1)) === tileClass) lo--;
    while (classAt(...step(hi + 1)) === tileClass) hi++;
    for (let n = lo; n <= hi; n++) {
      const [tx, tz] = step(n), rect = tileRect(tz * 32 + tx);
      found.add(tz * 32 + tx);
      const reach = (dx: number, dz: number) => isLedgeClass(classAt(tx + dx, tz + dz)) ? 0 : LEDGE_OVERHANG;
      rects.push(alongZ
        ? { ...rect, x0: rect.x0 - reach(-1, 0), x1: rect.x1 + reach(1, 0) }
        : { ...rect, z0: rect.z0 - reach(0, -1), z1: rect.z1 + reach(0, 1) });
    }
  }
  return { tiles: found, rects, ledges };
}

// ---------- Finding native fences ----------

const bottom = (face: Face) => Math.min(...face.map(v => v.position[1]));
const tileAt = (x: number, z: number) => x < 0 || z < 0 || x > 31 || z > 31 ? undefined : z * 32 + x;
/** The tile columns or rows a coordinate lies in: two when it is on the line between them. */
const linesAt = (value: number) => {
  const line = value / TILE + 16, near = Math.round(line);
  return Math.abs(line - near) * TILE < 0.6 ? [near - 1, near] : [Math.floor(line)];
};
const linesBetween = (lo: number, hi: number) => {
  const first = Math.floor((lo + 0.6) / TILE) + 16, last = Math.ceil((hi - 0.6) / TILE) + 15;
  return last < first ? linesAt((lo + hi) / 2) : Array.from({ length: last - first + 1 }, (_, i) => first + i);
};

/** Where a tile lost a stretch of fence: the axis it ran along, its centre line across that axis, and its foot. */
type LostFence = { index: number; axis: 0 | 2; across: number; foot: number };
type FenceCut = { kept: Face[][]; tiles: Map<number, number>; lost: LostFence[]; barriers: Rect[] };
const run = (face: Face) => {
  const b = bounds(face), axis = b.x1 - b.x0 >= b.z1 - b.z0 ? 0 as const : 2 as const;
  return axis === 0 ? { b, axis, lo: b.x0, hi: b.x1, across: (b.z0 + b.z1) / 2, width: b.z1 - b.z0 } : { b, axis, lo: b.z0, hi: b.z1, across: (b.x0 + b.x1) / 2, width: b.x1 - b.x0 };
};
/** A long face without the given tiles of its length, and without slivers the cuts leave. */
function cutAlong(face: Face, axis: 0 | 2, alongs: Iterable<number>): Face[] {
  let pieces: Face[] = [face], cut = false;
  for (const along of alongs) {
    const lo = (along - 16) * TILE;
    pieces = pieces.flatMap(piece => [...clipBetween(piece, axis, -Infinity, lo), ...clipBetween(piece, axis, lo + TILE, Infinity)]);
    cut = true;
  }
  return cut ? pieces.filter(piece => { const { lo, hi } = axisSpan(piece, axis); return hi - lo >= FENCE_SLIVER; }) : pieces;
}
const axisSpan = (face: Face, axis: 0 | 2) => { const b = bounds(face); return axis === 0 ? { lo: b.x0, hi: b.x1 } : { lo: b.z0, hi: b.z1 }; };

/**
 * Cut the erased tiles' stretch out of a chunk's fence faces. A run stands in the row of tiles its centre line is in,
 * so it is cut only along its length and nothing beside it is left behind. A post between two tiles stays while the
 * fence on either side does. `tiles` holds each tile that lost its fence, with the height of the fence's foot there.
 */
export function cutFenceFaces(faces: readonly Face[], erased: ReadonlySet<number>): FenceCut {
  const tiles = new Map<number, number>(), lost: LostFence[] = [];
  const lose = (index: number, pieces: Face[]) => { if (pieces.length) tiles.set(index, Math.min(tiles.get(index) ?? Infinity, ...pieces.map(bottom))); };
  const runs = faces.map(face => {
    const { b, axis, lo, hi, across } = run(face);
    if (hi - lo <= FENCE_POST) return { b, axis, across, post: true, cells: [] };
    const cells = linesBetween(lo, hi).flatMap(along => linesAt(across).flatMap(line => {
      const index = axis === 0 ? tileAt(along, line) : tileAt(line, along);
      return index === undefined ? [] : [{ index, along }];
    }));
    return { b, axis, across, post: false, cells };
  });
  const fenced = new Set(runs.flatMap(run => run.cells.map(cell => cell.index)));
  const kept = faces.map((face, i) => {
    const { b, axis, across, post, cells } = runs[i];
    if (post) {
      const touching = (lo: number, hi: number) => [...new Set([...linesAt(lo), ...linesBetween(lo, hi), ...linesAt(hi)])];
      const around = touching(b.z0, b.z1).flatMap(z => touching(b.x0, b.x1).flatMap(x => tileAt(x, z) ?? []));
      const own = around.filter(index => fenced.has(index));
      const holders = own.length ? own : linesAt((b.z0 + b.z1) / 2).flatMap(z => linesAt((b.x0 + b.x1) / 2).flatMap(x => tileAt(x, z) ?? []));
      if (!holders.length || !holders.every(index => erased.has(index))) return [face];
      if (!own.length) for (const index of holders) lose(index, [face]);
      return [];
    }
    const alongs = new Set(cells.filter(cell => erased.has(cell.index)).map(cell => cell.along));
    for (const along of alongs) {
      const lo = (along - 16) * TILE, gone = clipBetween(face, axis, lo, lo + TILE);
      if (gone.length) for (const { index } of cells.filter(cell => cell.along === along)) {
        lose(index, gone);
        lost.push({ index, axis, across, foot: Math.min(...gone.map(bottom)) });
      }
    }
    return cutAlong(face, axis, alongs);
  });
  return { kept, tiles, lost, barriers: [] };
}

/** Cut the shadows lying under fence that was erased out of a chunk's shadow faces. */
export function cutFenceShadows(faces: readonly Face[], { lost, barriers }: Pick<FenceCut, "lost" | "barriers">): Face[][] {
  return faces.map(face => {
    const { b, axis, lo, hi, across, width } = run(face);
    if (width > FENCE_SHADOW_WIDTH) return [face];
    if (barriers.some(r => b.x0 >= r.x0 - 4 && b.x1 <= r.x1 + 4 && b.z0 >= r.z0 - 4 && b.z1 <= r.z1 + 4)) return [];
    const under = (index: number | undefined, y: number) => lost.some(gone => gone.index === index && gone.axis === axis && Math.abs(gone.across - across) < 3 && y <= gone.foot + 4 && y >= gone.foot - TILE);
    return cutAlong(face, axis, linesBetween(lo, hi).filter(along => {
      const at = (along - 16) * TILE, inside = clipBetween(face, axis, at, at + TILE);
      return inside.length && linesAt(across).some(line => under(axis === 0 ? tileAt(along, line) : tileAt(line, along), Math.min(...inside.map(bottom))));
    }));
  });
}

/** Remove whole caution barriers standing on any of the tiles: faces that touch belong to one barrier. */
export function cutBarrierFaces(faces: readonly Face[], erased: ReadonlySet<number>): FenceCut {
  const boxes = faces.map(bounds), group = faces.map((_, i) => i);
  const root = (i: number): number => group[i] === i ? i : (group[i] = root(group[i]));
  boxes.forEach((a, i) => boxes.slice(0, i).forEach((b, j) => {
    if (a.x0 <= b.x1 + 0.1 && b.x0 <= a.x1 + 0.1 && a.z0 <= b.z1 + 0.1 && b.z0 <= a.z1 + 0.1) group[root(i)] = root(j);
  }));
  const barriers = new Map<number, number[]>();
  faces.forEach((_, i) => barriers.set(root(i), [...barriers.get(root(i)) ?? [], i]));
  const tiles = new Map<number, number>(), gone = new Set<number>(), cut: Rect[] = [];
  for (const members of barriers.values()) {
    const b = members.map(i => boxes[i]).reduce((a, c) => ({ x0: Math.min(a.x0, c.x0), x1: Math.max(a.x1, c.x1), z0: Math.min(a.z0, c.z0), z1: Math.max(a.z1, c.z1) }));
    const cells = linesBetween(b.z0, b.z1).flatMap(z => linesBetween(b.x0, b.x1).flatMap(x => tileAt(x, z) ?? []));
    if (!cells.some(index => erased.has(index))) continue;
    cut.push(b);
    for (const i of members) gone.add(i);
    for (const index of cells) tiles.set(index, Math.min(...members.map(i => bottom(faces[i]))));
  }
  return { kept: faces.map((face, i) => gone.has(i) ? [] : [face]), tiles, lost: [], barriers: cut };
}

// ---------- One terrain model ----------

export type NativeArtErase = { file: Uint8Array; treeTiles: Set<number>; trees: number; grassTiles: Set<number>; ledgeTiles: Set<number>; ledges: number;
  /** Tiles that lost their fence, with the height of the fence's foot. */
  fenceTiles: Map<number, number> };

/**
 * Cut native trees covering any of the tiles, native grass and fences on the tiles, and native ledges touching the tiles out of
 * a terrain model. Ledges are found from the chunk's collision (`per`); without it none are erased.
 */
export function eraseNativeArt(modelFile: Uint8Array, tiles: ReadonlySet<number>, per?: Uint8Array): NativeArtErase {
  const layout = terrainModelLayout(modelFile, "eraser"), records = materialRecords(modelFile);
  const draws = shapeMaterials(modelFile).draws;
  const shapeFaces = new Map<number, { kind: "tree" | "grass" | "ledge" | "fence" | "barrier" | "shadow"; size: number; faces: BrushVertex[][] }>();
  const ledgesHere = per ? nativeLedgesAt(per, tiles) : { tiles: new Set<number>(), rects: [], ledges: 0 };
  for (const { shape, material } of draws) {
    const name = records[material]?.name ?? "";
    const kind = TREE_MATERIAL.test(name) ? "tree" : GRASS_MATERIALS.has(name) ? "grass" : LEDGE_MATERIAL.test(name) && ledgesHere.ledges ? "ledge"
      : name === BARRIER_MATERIAL ? "barrier" : isNativeFenceMaterial(name) ? "fence" : SHADOW_MATERIAL.test(name) ? "shadow" : undefined;
    if (!kind || shapeFaces.has(shape) || BRUSH_SHAPE.test(layout.shapes[shape]?.name ?? "")) continue;
    shapeFaces.set(shape, { kind, size: /^ki\d\d[a-d]x?1$/.test(name) ? 3 * TILE : 2 * TILE, faces: decodeFaces(layout.shapes[shape].list, layout.scale) });
  }
  // Trees: every tree whose footprint holds an erased tile, whole.
  const flat = [...shapeFaces.values()].filter(entry => entry.kind === "tree").flatMap(entry => entry.faces.map(face => ({ face, size: entry.size })));
  const trees: { footprint: Rect }[] = [];
  for (const index of tiles) {
    const footprint = nativeTreeAt(flat, tileRect(index));
    if (footprint && !trees.some(tree => tree.footprint.x0 === footprint.x0 && tree.footprint.z0 === footprint.z0)) trees.push({ footprint });
  }
  /** A face that lies within a tree's footprint (with a little overhang) belongs to that tree alone. */
  const ownedBy = (face: BrushVertex[]) => {
    const b = bounds(face);
    return trees.some(({ footprint: f }) => b.x0 >= f.x0 - 2 && b.x1 <= f.x1 + 2 && b.z0 >= f.z0 - 2 && b.z1 <= f.z1 + 2);
  };
  const treeTiles = new Set<number>();
  for (const { footprint } of trees) {
    for (let z = footprint.z0; z < footprint.z1; z += TILE) for (let x = footprint.x0; x < footprint.x1; x += TILE) treeTiles.add((z / TILE + 16) * 32 + x / TILE + 16);
  }
  // Grass: the erased tiles' squares, which native grass draws two units further along z.
  const grassRects = [...tiles].map(index => { const r = tileRect(index); return { index, rect: { ...r, z0: r.z0 + GRASS_Z_OFFSET, z1: r.z1 + GRASS_Z_OFFSET } }; });
  const grassTiles = new Set<number>();
  // Fences: all of a chunk's fence faces are read together, since a post and its rail can be separate shapes.
  const fenceTiles = new Map<number, number>(), fenceKept = new Map<number, Face[][]>();
  const cutFence = (kind: "fence" | "barrier" | "shadow", cut: (faces: Face[]) => Face[][]) => {
    const parts = [...shapeFaces].filter(([, entry]) => entry.kind === kind);
    const kept = cut(parts.flatMap(([, entry]) => entry.faces));
    let at = 0;
    for (const [shape, { faces }] of parts) fenceKept.set(shape, kept.slice(at, at += faces.length));
  };
  const lost: LostFence[] = [], barriers: Rect[] = [];
  for (const [kind, cut] of [["fence", cutFenceFaces], ["barrier", cutBarrierFaces]] as const) cutFence(kind, faces => {
    const result = cut(faces, tiles);
    for (const [index, foot] of result.tiles) fenceTiles.set(index, Math.min(fenceTiles.get(index) ?? Infinity, foot));
    lost.push(...result.lost);
    barriers.push(...result.barriers);
    return result.kept;
  });
  cutFence("shadow", faces => cutFenceShadows(faces, { lost, barriers }));
  const lists = new Map<string, Uint8Array>();
  let delta = { vertices: 0, polygons: 0, quads: 0 };
  for (const [shape, { kind, faces }] of shapeFaces) {
    let changed = false;
    const kept = faces.flatMap((face, i) => {
      const fence = fenceKept.get(shape)?.[i];
      if (fence) {
        if (fence.length !== 1 || fence[0] !== face) changed = true;
        return fence;
      }
      if (kind === "tree") {
        if (ownedBy(face)) { changed = true; return []; }
        let pieces: Face[] = [face];
        for (const { footprint } of trees) pieces = pieces.flatMap(piece => cutRect(piece, footprint));
        if (pieces.length !== 1 || pieces[0] !== face) changed = true;
        return pieces;
      }
      if (kind === "ledge") {
        let pieces: Face[] = [face];
        for (const rect of ledgesHere.rects) pieces = pieces.flatMap(piece => cutRect(piece, rect));
        if (pieces.length !== 1 || pieces[0] !== face) changed = true;
        return pieces;
      }
      let pieces: Face[] = [face];
      for (const { index, rect } of grassRects) {
        const next = pieces.flatMap(piece => cutRect(piece, rect));
        if (next.length !== pieces.length || next.some((piece, i) => piece !== pieces[i])) { changed = true; grassTiles.add(index); }
        pieces = next;
      }
      return pieces;
    });
    if (!changed) continue;
    const source = layout.shapes[shape];
    const list = kept.length ? packGrassCommands(encodeFaceCommands(kept, layout.scale, "eraser")) : new Uint8Array(4);
    const before = countDisplayList(source.list), after = countDisplayList(list);
    delta = { vertices: delta.vertices + after.vertices - before.vertices, polygons: delta.polygons + after.polygons - before.polygons, quads: delta.quads + after.quads - before.quads };
    lists.set(source.name, list);
  }
  const ledgeResult = { fenceTiles, ledgeTiles: ledgesHere.tiles, ledges: ledgesHere.ledges };
  if (!lists.size) return { file: modelFile, treeTiles, trees: trees.length, grassTiles, ...ledgeResult };
  ensure(readU16(layout.original, 38) + delta.polygons <= 2048 && readU16(layout.original, 36) + delta.vertices <= 6144,
    "Cutting this art would pass the DS geometry limit for the chunk. Erase a whole patch at once, or a smaller area.");
  const next = { ...layout, shapes: layout.shapes.map(shape => ({ ...shape, list: lists.get(shape.name) ?? shape.list })) };
  return { file: writeTerrainModel(modelFile, next, layout.sbc, delta), treeTiles, trees: trees.length, grassTiles, ...ledgeResult };
}

// ---------- Tiles ----------

const isTreeTile = (tile: Gen5PermissionTileLike) => tile.tileClass === 1 || Boolean(tile.flags & 1);
const isGrassTile = (tile: Gen5PermissionTileLike) => GRASS_CLASSES.has(tile.tileClass);

/** The most common plain ground value near the erased tiles, searching outward a ring at a time. */
export function surroundingGround(per: Uint8Array, erased: ReadonlySet<number>): Gen5PermissionTileLike {
  const xs = [...erased].map(i => i % 32), zs = [...erased].map(i => Math.floor(i / 32));
  for (let ring = 1; ring <= 4; ring++) {
    const votes = new Map<string, { tile: Gen5PermissionTileLike; count: number }>();
    for (let z = Math.min(...zs) - ring; z <= Math.max(...zs) + ring; z++) for (let x = Math.min(...xs) - ring; x <= Math.max(...xs) + ring; x++) {
      if (x < 0 || z < 0 || x > 31 || z > 31 || erased.has(z * 32 + x)) continue;
      const tile = permission(per, z * 32 + x);
      if (treeGround(tile) !== true) continue;
      const key = `${tile.tileClass}/${tile.flags}`, vote = votes.get(key) ?? { tile, count: 0 };
      vote.count++;
      votes.set(key, vote);
    }
    const best = [...votes.values()].sort((a, b) => b.count - a.count)[0];
    if (best) return best.tile;
  }
  return { tileClass: 0, flags: 0 };
}

/**
 * Whether a fence is what blocks this tile. A fence blocks its tile as class 1; the layer below a bridge, and the
 * walls and roofs some fences stand on, walk at another height and keep their tiles.
 */
function blockedByFence(per: Uint8Array, index: number, foot: number, game: "BW" | "BW2") {
  const tile = permission(per, index);
  if (tile.tileClass !== 1 || !(tile.flags & 1)) return false;
  try { return Math.abs(gen5HeightAt(per, index, 0.5, 0.5, game) * TILE - foot) <= FENCE_FOOT; } catch { return false; }
}

function restoreTiles(per: Uint8Array, { treeTiles, grassTiles, ledgeTiles, fenceTiles }: NativeArtErase, game: "BW" | "BW2") {
  const erased = new Set([...treeTiles, ...grassTiles, ...ledgeTiles, ...fenceTiles.keys()]);
  const changed = [...erased].filter(index => {
    const tile = permission(per, index);
    return (treeTiles.has(index) && isTreeTile(tile)) || (grassTiles.has(index) && isGrassTile(tile)) || (ledgeTiles.has(index) && isLedgeClass(tile.tileClass))
      || (fenceTiles.has(index) && blockedByFence(per, index, fenceTiles.get(index)!, game));
  });
  if (!changed.length) return 0;
  const ground = surroundingGround(per, erased);
  for (const index of changed) writePermission(per, index, ground);
  return changed.length;
}

// ---------- Strokes ----------

type MapChange = { id: number; before: Uint8Array; after: Uint8Array };
export type NativeEraseStroke = { maps: MapChange[]; trees: number; grassTiles: number; ledges: number; fenceTiles: number };

/** Erase the map's own trees, grass, ledges and fences under the tiles, in every seasonal variant of each chunk. */
export async function eraseNativeMapArt(project: ProjectState, scene: Map3dSceneData, tiles: readonly Map3dTile[], { isCurrent = () => true }: { isCurrent?: () => boolean } = {}): Promise<NativeEraseStroke> {
  const result: NativeEraseStroke = { maps: [], trees: 0, grassTiles: 0, ledges: 0, fenceTiles: 0 };
  if (!tiles.length) return result;
  const context = await mapBrushContext(project, scene, isCurrent, "eraser");
  ensure(isCurrent(), "The map changed while erasing. Try again.");
  const perMap = new Map<number, { tiles: Set<number>; active: boolean }>();
  for (const { tileIndex, variants } of brushDestinations(scene, tiles, context, () => {})) {
    variants.forEach(({ id }, i) => {
      const entry = perMap.get(id) ?? { tiles: new Set<number>(), active: false };
      entry.tiles.add(tileIndex);
      if (i === 0) entry.active = true;
      perMap.set(id, entry);
    });
  }
  for (const [id, { tiles: indices, active }] of perMap) {
    const bytes = context.maps.rawFiles[id];
    if (!bytes?.length) continue;
    const map = readGen5MapBin(bytes);
    const art = eraseNativeArt(map.files[0], indices, map.files[1]);
    // A ledge's jump tiles go even where the chunk draws no lip for them.
    if (art.file === map.files[0] && !art.ledgeTiles.size) continue;
    const files = map.files.slice();
    files[0] = art.file;
    files[1] = files[1].slice();
    restoreTiles(files[1], art, context.game);
    if (map.placements === 3) { files[2] = files[2].slice(); restoreTiles(files[2], art, context.game); }
    const after = packGameFreakContainer(map.signature, files);
    if (equalMapBytes(after, bytes)) continue;
    result.maps.push({ id, before: bytes.slice(), after });
    if (active) { result.trees += art.trees; result.grassTiles += art.grassTiles.size; result.ledges += art.ledges; result.fenceTiles += art.fenceTiles.size; }
  }
  if (result.maps.length) writeNativeErase(project, result, false);
  return result;
}

function writeNativeErase(project: ProjectState, stroke: NativeEraseStroke, undo: boolean) {
  const store = project.narcs.maps!;
  for (const { id, before, after } of stroke.maps) {
    store.rawFiles[id] = (undo ? before : after).slice();
    store.records.delete(id);
    markDirty(project, "maps", id);
  }
  const parts = [
    stroke.trees && `${stroke.trees} tree${stroke.trees === 1 ? "" : "s"}`,
    stroke.grassTiles && `${stroke.grassTiles} grass tile${stroke.grassTiles === 1 ? "" : "s"}`,
    stroke.ledges && `${stroke.ledges} ledge${stroke.ledges === 1 ? "" : "s"}`,
    stroke.fenceTiles && `${stroke.fenceTiles} fence tile${stroke.fenceTiles === 1 ? "" : "s"}`,
  ].filter(Boolean).join(", ") || "native art";
  recordGenericChange(project, "maps3d", undo ? `Restored the map's own ${parts}.` : `Erased the map's own ${parts}.`, "Erase Native Art");
}

export function undoNativeErase(project: ProjectState, stroke: NativeEraseStroke) {
  ensure(stroke.maps.every(({ id, after }) => project.narcs.maps?.rawFiles[id] && equalMapBytes(project.narcs.maps.rawFiles[id], after)), "Map resources changed after this erase.");
  writeNativeErase(project, stroke, true);
}

export function redoNativeErase(project: ProjectState, stroke: NativeEraseStroke) {
  ensure(stroke.maps.every(({ id, before }) => project.narcs.maps?.rawFiles[id] && equalMapBytes(project.narcs.maps.rawFiles[id], before)), "Map resources changed after this erase was undone.");
  writeNativeErase(project, stroke, false);
}
