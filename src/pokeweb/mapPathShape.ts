import { coverRects } from "./mapWater";
import { clipInside } from "./mapNativeErase";
import type { BrushVertex } from "./mapBrushGeometry";
import { PATH_BORDERS, PATHS, isGround, type PathArt, type PathBorder, type PathStyle } from "./mapPathCatalog";

/**
 * The shape of a painted path. The game draws every path from a border strip and a repeating surface, and gets its
 * winding paths by bending the line the strip follows. The brush does the same: it lays the strip along the painted
 * tiles, then moves the tile corners the border runs through. How far a corner moves depends only on its place and on
 * the tiles around it, so a path looks the same however it was painted and continues across chunk borders.
 */
const TILE = 16;
/** A ground painted below a path. */
export type PathBase = PathStyle & { bare: boolean };
export type PathTile = PathStyle & { ground: number; bare: boolean; base?: PathBase };
/** What is painted at a tile, in the chunk's coordinates; positions outside 0–31 are in the neighbouring chunks. */
export type PathAt = (x: number, z: number) => PathTile | undefined;
export type PathGround = {
  /** Whether the map's own path of this material lies there, which the painted one runs into. */
  native: (x: number, z: number, tile: PathTile) => boolean;
  /** Whether the border may lean onto this tile: it is level with the path. */
  open: (x: number, z: number, tile: PathTile) => boolean;
  /**
   * How far inside a tile corner the native path's own rim runs, measured beside it at a point in chunk units and along
   * the direction into the path; undefined where no native strip is found.
   */
  rim: (at: Point, inward: Point, tile: PathTile) => number | undefined;
};
export type PathPart = "edge" | "fill" | "glow" | "rocks" | "worn";
export type PathPen = (part: PathPart, tile: PathTile, face: BrushVertex[]) => void;
type Point = readonly [number, number];

/** Heights above the ground: the surface, the border strip over its rim and what shines through both; paths over painted grounds; and the details, which the game puts 3 units up. */
export const PATH_LIFT = { glow: 0.25, fill: 0.5, edge: 0.75, path: 0.5, detail: 3 } as const;

const UP = 511 << 10;
const texcoord = (s: number, t: number) => ((Math.round(s * 16) & 0xffff) | ((Math.round(t * 16) & 0xffff) << 16)) >>> 0;
const vertex = (x: number, y: number, z: number, s: number, t: number): BrushVertex => ({ position: [x, y, z], normal: UP, normalLast: true, texcoord: texcoord(s, t) });
/** The game draws the ground from one side: turn a face so that side is up. */
function faceUp(face: BrushVertex[]) {
  const [a, b, c] = face.map(v => v.position);
  return (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]) < 0 ? [...face].reverse() : face;
}

/** A steady random number from 0 to 1 for a place. Chunks can be reused all over a matrix, so places repeat every 32 tiles. */
function noise(...values: number[]) {
  let hash = 0x811c9dc5;
  for (const value of values) hash = Math.imul(hash ^ (value & 0xffff), 0x01000193) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 12), 0x297a2d39) >>> 0;
  return ((hash ^ (hash >>> 15)) >>> 0) / 2 ** 32;
}

/** From 0 to 1, how far a wavy border has moved at a place along its line: a bend every two tiles, straight between them. */
function wave(along: number, line: number) {
  const n = Math.floor(along / 2), bend = (at: number) => Math.floor(noise(at & 15, line & 31, 2) * 3) / 2;
  return bend(n) + (bend(n + 1) - bend(n)) * (along / 2 - n);
}

const mean = (points: readonly Point[]): Point => points.length ? [points.reduce((sum, p) => sum + p[0], 0) / points.length, points.reduce((sum, p) => sum + p[1], 0) / points.length] : [0, 0];
const STILL: Point = [0, 0];

/** The path around one tile: which tiles belong to it, and where its tile corners have moved to. */
function outline(at: PathAt, ground: PathGround) {
  const groups = new Map<string, { member: (x: number, z: number) => boolean; moved: (x: number, z: number) => Point }>();
  return (tile: PathTile) => {
    const key = `${tile.material}:${tile.ground.toFixed(2)}`, known = groups.get(key);
    if (known) return known;
    const kinds = new Map<string, "painted" | "native" | undefined>();
    const kind = (x: number, z: number) => {
      const place = `${x},${z}`;
      if (!kinds.has(place)) {
        const other = at(x, z);
        kinds.set(place, other ? (other.material === tile.material && Math.abs(other.ground - tile.ground) < 0.1 ? "painted" : undefined) : ground.native(x, z, tile) ? "native" : undefined);
      }
      return kinds.get(place);
    };
    const member = (x: number, z: number) => kind(x, z) !== undefined;
    /** How far a border may move: half a tile. */
    const reach = TILE / 2;
    const count = (inside: (step: number) => boolean, limit: number) => { let n = 0; while (n < limit && inside(n)) n++; return n; };

    /** Where the border through this tile corner goes, or undefined inside or outside the path. */
    const border = (x: number, z: number): Point | undefined => {
      const around = [[x - 1, z - 1], [x, z - 1], [x - 1, z], [x, z]] as const, inside = around.map(([tx, tz]) => member(tx, tz)), n = inside.filter(Boolean).length;
      if (!n || n === 4) return undefined;
      const beside = around.findIndex(([tx, tz]) => kind(tx, tz) === "native");
      if (beside >= 0 && n !== 2) return STILL;
      const shapes = around.map(([tx, tz], i): PathBorder => inside[i] ? at(tx, tz)?.border ?? "straight" : "straight");
      if (shapes.includes("none")) return STILL;
      const shape = PATH_BORDERS[Math.max(...shapes.map(entry => PATH_BORDERS.indexOf(entry)))];
      if (shape === "straight" && n !== 2) return STILL;
      const [nw, ne, sw, se] = inside;
      if (n === 1 || n === 3) {
        // The odd tile out: corners are cut towards the path's middle, and hollows filled towards the land.
        const odd = inside.indexOf(n === 1), dx = odd % 2 ? 1 : -1, dz = odd > 1 ? 1 : -1, [tx, tz] = around[odd];
        // Two corners cut at both ends of a short side would meet in a point, and on steps of one tile they share the slope.
        const room = Math.min(...[[dx, 0], [0, dz]].map(([sx, sz]) => {
          const length = count(i => member(tx + sx * i, tz + sz * i) === inside[odd] && member(tx + sx * i - (sx ? 0 : dx), tz + sz * i - (sz ? 0 : dz)) !== inside[odd], 3);
          const [ex, ez] = [x + sx * length, z + sz * length], end = [[ex - 1, ez - 1], [ex, ez - 1], [ex - 1, ez], [ex, ez]].filter(([mx, mz]) => member(mx, mz)).length;
          return end === n ? [0, 0.4, 0.6, 1][length] : length === 1 && end === 4 - n ? 0.5 : 1;
        }));
        if (n === 3 && !ground.open(tx, tz, tile)) return STILL;
        const amount = shape === "angled" ? 1 : shape === "wavy" ? 0.6 + 0.4 * noise(x & 31, z & 31, 3) : 0.4 + 0.6 * noise(x & 31, z & 31, 3);
        const move = reach * Math.min(amount, room);
        return [dx * move, dz * move];
      }
      if (nw === se) return STILL; // Two tiles that only touch at this corner.
      const level = nw === ne, inward = (level ? sw : ne) ? 1 : -1, along = level ? x : z, line = level ? z : x;
      if (beside >= 0) {
        // Meet the native border where it is, which is often half a tile off the grid.
        const to = (level ? beside % 2 : beside > 1) ? 1 : -1, px = (x - 16) * TILE, pz = (z - 16) * TILE;
        const rim = Math.max(-reach, Math.min(reach, ground.rim(level ? [px + to, pz] : [px, pz + to], level ? [0, inward] : [inward, 0], tile) ?? 0));
        return level ? [0, inward * rim] : [inward * rim, 0];
      }
      if (shape === "straight" || shape === "angled") return STILL;
      const thick = count(i => {
        const depth = inward > 0 ? line + i : line - 1 - i;
        return level ? member(x - 1, depth) && member(x, depth) : member(depth, z - 1) && member(depth, z);
      }, 4);
      const [rough, drift] = [noise(along & 31, line & 31, level ? 4 : 5), noise(along & 31, line & 31, level ? 6 : 7) - 0.5];
      let move: number;
      if (thick < 4) {
        // Both sides of a narrow path bend together, so it winds instead of closing up.
        const side = inward > 0 ? line : line - thick;
        const bend = shape === "wavy" ? wave(along, side + (level ? 0 : 7)) : noise(along & 31, side & 31, level ? 8 : 9);
        move = (bend * 2 - 1) * reach * [0, 0.4, 0.6, 0.75][thick] + (shape === "rough" ? (rough - 0.5) * reach * 0.4 : 0);
        const outwards = move * inward < 0, land = inward > 0 ? line - 1 : line;
        if (outwards && !(level ? ground.open(x - 1, land, tile) && ground.open(x, land, tile) : ground.open(land, z - 1, tile) && ground.open(land, z, tile))) move = 0;
      } else move = inward * reach * (shape === "wavy" ? wave(along, line + (level ? 0 : 7)) : rough);
      const slide = shape === "rough" ? drift * reach * 0.9 : 0;
      return level ? [slide, move] : [move, slide];
    };
    const points = new Map<string, Point>();
/** How many of the tiles around a tile corner belong to the path: 2 on a straight run, 3 in a hollow. */
    const filled = (x: number, z: number) => [member(x - 1, z - 1), member(x, z - 1), member(x - 1, z), member(x, z)].filter(Boolean).length;
    const moved = (x: number, z: number): Point => {
      const place = `${x},${z}`;
      let point = points.get(place);
      if (!point) {
        const own = border(x, z);
        if (own) point = own;
        else {
          // One tile in, the strip's inner side follows its outer side, along straight runs and around filled hollows.
          const beside = ([[x - 1, z], [x + 1, z], [x, z - 1], [x, z + 1]] as const).filter(([px, pz]) => filled(px, pz) === 2);
          const across = ([[x - 1, z - 1], [x + 1, z - 1], [x - 1, z + 1], [x + 1, z + 1]] as const).filter(([px, pz]) => filled(px, pz) === 3);
          point = mean((beside.length ? beside : across).map(([px, pz]) => border(px, pz) as Point));
        }
        points.set(place, point);
      }
      return point;
    };
    const group = { member, moved };
    groups.set(key, group);
    return group;
  };
}

/** One side or hollow of the land around a tile, as a distance from it: `x * dx + z * dz + c` in units from the tile's corner. */
type Source = { x: number; z: number; c: number; tight: boolean };
type Region = { corners: Point[]; source: Source };
/** Split a tile's square between the borders around it, each part going to the nearest one. */
export function borderRegions(member: (dx: number, dz: number) => boolean): Region[] {
  const [n, s, w, e] = [member(0, -1), member(0, 1), member(-1, 0), member(1, 0)];
  const sides: Source[] = [
    ...(w ? [] : [{ x: 1, z: 0, c: 0, tight: !e }]), ...(e ? [] : [{ x: -1, z: 0, c: TILE, tight: !w }]),
    ...(n ? [] : [{ x: 0, z: 1, c: 0, tight: !s }]), ...(s ? [] : [{ x: 0, z: -1, c: TILE, tight: !n }]),
  ];
  const hollows = ([[-1, -1], [1, -1], [-1, 1], [1, 1]] as const).filter(([dx, dz]) => (dx < 0 ? w : e) && (dz < 0 ? n : s) && !member(dx, dz));
  if (!sides.length && !hollows.length) return [];
  let pieces: { corners: Point[]; sources: Source[] }[] = [{ corners: [[0, 0], [TILE, 0], [TILE, TILE], [0, TILE]], sources: sides }];
  const cut = (corners: readonly Point[], keep: (p: Point) => number): Point[] => corners.flatMap((b, i) => {
    const a = corners[(i + corners.length - 1) % corners.length], da = keep(a), db = keep(b), out: Point[] = [];
    if ((da > 1e-6 && db < -1e-6) || (da < -1e-6 && db > 1e-6)) out.push([a[0] + (b[0] - a[0]) * da / (da - db), a[1] + (b[1] - a[1]) * da / (da - db)]);
    if (db >= -1e-6) out.push(b);
    return out;
  });
  const area = (corners: readonly Point[]) => Math.abs(corners.reduce((sum, [x, z], i) => { const [nx, nz] = corners[(i + 1) % corners.length]; return sum + x * nz - nx * z; }, 0)) / 2;
  for (const [dx, dz] of hollows) {
    const tight = hollows.some(([ox, oz]) => ox === -dx && oz === -dz);
    // Around a hollow the distance is that of the farther axis, so the square splits along its diagonal.
    const byX: Source = { x: -dx, z: 0, c: dx < 0 ? 0 : TILE, tight }, byZ: Source = { x: 0, z: -dz, c: dz < 0 ? 0 : TILE, tight };
    const over = ([x, z]: Point) => byX.x * x + byX.c - (byZ.z * z + byZ.c);
    pieces = pieces.flatMap(({ corners, sources }) => [{ corners: cut(corners, over), sources: [...sources, byX] }, { corners: cut(corners, p => -over(p)), sources: [...sources, byZ] }]).filter(piece => area(piece.corners) > 0.01);
  }
  const at = (source: Source, [x, z]: Point) => source.x * x + source.z * z + source.c;
  return pieces.flatMap(({ corners, sources }) => {
    const unique = sources.filter((source, i) => sources.findIndex(other => other.x === source.x && other.z === source.z && other.c === source.c) === i);
    return unique.flatMap(source => {
      const region = unique.reduce<Point[]>((kept, other) => other === source ? kept : cut(kept, p => at(other, p) - at(source, p)), corners);
      return region.length >= 3 && area(region) > 0.01 ? [{ corners: region, source }] : [];
    });
  });
}

const CELL = 4, CELLS = TILE / CELL;
const inPolygon = (corners: readonly Point[], [x, z]: Point) => {
  let side = 0;
  return corners.every(([ax, az], i) => {
    const [bx, bz] = corners[(i + 1) % corners.length], turn = Math.sign((bx - ax) * (z - az) - (bz - az) * (x - ax));
    if (turn) side ||= turn;
    return !turn || turn === side;
  });
};
/** A surface's texture at a place, laid as the game lays it: by world position, so tiles always continue each other. */
export function surfaceTexel({ scale = 1, shift: [s, t] = [0, 0], turned }: PathArt["fill"], x: number, z: number): Point {
  return turned ? [(x + z) * scale + s, (z - x) * scale + t] : [x * scale + s, z * scale + t];
}
/** Whether a path leaves some of the ground below it showing. */
const showsGround = ({ material, border, bare }: PathTile) => {
  const { edge, fill } = PATHS[material];
  return Boolean(fill.open || (border !== "none" && (edge?.ragged || (bare && material === "dirt"))));
};

/**
 * Draw one chunk's paths, over the grounds painted below them. Border strips are drawn tile by tile for the caller to
 * merge; surfaces are already few.
 */
export function drawPaths(tiles: ReadonlyMap<number, PathTile>, at: PathAt, ground: PathGround, pen: PathPen) {
  const around = outline(at, ground);
  const base = ({ base, ground }: PathTile): PathTile | undefined => base && { ...base, details: false, ground };
  /** What lies lowest at a tile: the ground a path was painted over, or the tile itself. */
  const groundAt: PathAt = (x, z) => { const tile = at(x, z); return tile && (base(tile) ?? tile); };
  const grounds = new Map<number, PathTile>(), paths = new Map<number, PathTile>(), hidden = new Set<number>();
  for (const [index, tile] of tiles) {
    const below = base(tile), x = index % 32, z = Math.floor(index / 32);
    if (isGround(tile.material)) grounds.set(index, tile);
    else paths.set(index, tile);
    if (!below) continue;
    grounds.set(index, below);
    const { moved } = around(tile);
    // Under a path that covers its whole tile the ground is only counted, not drawn.
    if (!showsGround(tile) && [[0, 0], [1, 0], [0, 1], [1, 1]].every(([dx, dz]) => moved(x + dx, z + dz).every(n => !n))) hidden.add(index);
  }
  drawLayer(grounds, groundAt, outline(groundAt, ground), ground, 0, hidden, pen);
  drawLayer(paths, at, around, ground, PATH_LIFT.path, new Set(), pen);
  drawDetails(paths, at, around, pen);
}

function drawLayer(tiles: ReadonlyMap<number, PathTile>, at: PathAt, around: ReturnType<typeof outline>, ground: PathGround, lift: number, hidden: ReadonlySet<number>, pen: PathPen) {
  const surfaces = new Map<string, { tile: PathTile; whole: [number, number][]; cells: [number, number][] }>();
  const surface = (tile: PathTile, height: number, corners: readonly Point[], glow = false): void => {
    const { fill } = PATHS[tile.material];
    pen(glow ? "glow" : "fill", tile, faceUp(corners.map(([x, z]) => {
      const [s, t] = glow ? [x / 8, z / 8] : surfaceTexel(fill, x, z);
      return vertex(x, tile.ground + height, z, s, t);
    })));
  };
  for (const [index, tile] of tiles) {
    if (hidden.has(index)) continue;
    const x = index % 32, z = Math.floor(index / 32), { member, moved } = around(tile), { edge, glow } = PATHS[tile.material];
    const key = `${tile.material}:${tile.ground}`, list = surfaces.get(key) ?? { tile, whole: [], cells: [] };
    surfaces.set(key, list);
    const regions = edge && tile.border !== "none" ? borderRegions((dx, dz) => member(x + dx, z + dz)) : [];
    if (!edge || !regions.length) { list.whole.push([x, z]); continue; }
    const ox = (x - 16) * TILE, oz = (z - 16) * TILE, corners = [moved(x, z), moved(x + 1, z), moved(x, z + 1), moved(x + 1, z + 1)];
    const still = corners.every(([dx, dz]) => !dx && !dz);
    const far = ({ x: sx, z: sz, c }: Source, [px, pz]: Point) => sx * px + sz * pz + c;
    const bend = ([px, pz]: Point): Point => {
      const u = px / TILE, v = pz / TILE;
      const [mx, mz] = [0, 1].map(axis => (corners[0][axis] * (1 - u) + corners[1][axis] * u) * (1 - v) + (corners[2][axis] * (1 - u) + corners[3][axis] * u) * v);
      return [ox + px + mx, oz + pz + mz];
    };
    /** The part of a region from one distance to another from its border. */
    const band = ({ corners: region, source }: Region, from: number, to: number) => {
      const [a, b] = (source.x || source.z) > 0 ? [from, to] : [TILE - to, TILE - from];
      return clipInside(region.map(([px, pz]): BrushVertex => ({ position: [px, 0, pz] })), source.x ? [[a, 0], [b, 0], [b, TILE], [a, TILE]] : [[0, a], [TILE, a], [TILE, b], [0, b]])
        .map(face => face.map(({ position: [px, , pz] }): Point => [px, pz]));
    };
    // The surface goes a little under the strip, but not where that is see-through.
    const start = Math.max(edge.ragged ?? 0, edge.width - 1);
    const [outer, inner] = edge.across ?? [0, 16];
    for (const region of regions) {
      const { source } = region;
      for (const face of band(region, 0, edge.width)) {
        pen("edge", tile, faceUp(face.map(point => {
          const [px, pz] = bend(point);
          // On a path one tile wide a wide strip is squeezed, so its middle still shows the surface.
          const depth = Math.min(1, far(source, point) / edge.width * (source.tight && edge.width === TILE ? 1.6 : 1));
          const across = outer + (inner - outer) * depth, along = edge.along ? (source.x ? oz + point[1] : ox + point[0]) * edge.along : edge.at ?? 0;
          return vertex(px, tile.ground + lift + PATH_LIFT.edge, pz, ...(edge.down ? [across, along] as const : [along, across] as const));
        })));
        if (glow) surface(tile, lift + PATH_LIFT.glow, face.map(bend), true);
      }
      if (!still && edge.width < TILE) for (const face of band(region, start, TILE)) surface(tile, lift + PATH_LIFT.fill, face.map(bend));
    }
    if (!still || edge.width === TILE) continue;
    const from = Math.max(Math.ceil((edge.ragged ?? 0) / CELL), Math.ceil(edge.width / CELL) - 1) * CELL;
    for (let cz = 0; cz < CELLS; cz++) for (let cx = 0; cx < CELLS; cx++) {
      const middle: Point = [(cx + 0.5) * CELL, (cz + 0.5) * CELL];
      if (regions.every(({ corners: region, source }) => !inPolygon(region, middle) || far(source, middle) > from)) list.cells.push([x * CELLS + cx, z * CELLS + cz]);
    }
  }
  for (const { tile, whole, cells } of surfaces.values()) {
    // Whole tiles reach under their neighbours' strips as far as the border bends out there, so no gap opens; but not over a native strip.
    const { member, moved } = around(tile), spread = new Map(cells.map(cell => [cell.join(), cell]));
    const under = (out: number) => out > 3.5 ? 2 : out > -3.5 ? 1 : 0;
    for (const [tx, tz] of whole) {
      /** The farthest either corner of one of the tile's sides has moved outwards. */
      const side = (axis: 0 | 1, end: 0 | 1) => under(Math.max(...[0, 1].map(other => (end ? 1 : -1) * moved(tx + (axis ? other : end), tz + (axis ? end : other))[axis])));
      const [west, east, north, south] = [side(0, 0), side(0, 1), side(1, 0), side(1, 1)];
      for (let z = tz * CELLS - north; z < (tz + 1) * CELLS + south; z++) for (let x = tx * CELLS - west; x < (tx + 1) * CELLS + east; x++) {
        const cx = Math.floor(x / CELLS), cz = Math.floor(z / CELLS);
        if ((cx === tx && cz === tz) || (member(cx, cz) && (at(cx, cz) || !ground.native(cx, cz, tile)))) spread.set(`${x},${z}`, [x, z]);
      }
    }
    for (const rect of coverRects(spread.values())) {
      const [x0, x1, z0, z1] = [rect.x0, rect.x1, rect.z0, rect.z1].map(n => n * CELL - 256);
      const corners = [[x0, z0], [x0, z1], [x1, z1], [x1, z0]] as const;
      surface(tile, lift + PATH_LIFT.fill, corners);
      if (PATHS[tile.material].glow) surface(tile, lift + PATH_LIFT.glow, corners, true);
    }
  }
}

const BLOCK = 4;
/** Rocks and worn spots, about as dense as the game's: at most one in each block of 4×4 tiles, on a tile corner well inside the path. */
function drawDetails(tiles: ReadonlyMap<number, PathTile>, at: PathAt, around: ReturnType<typeof outline>, pen: PathPen) {
  if (![...tiles.values()].some(tile => tile.details)) return;
  for (let bz = 0; bz < 32 / BLOCK; bz++) for (let bx = 0; bx < 32 / BLOCK; bx++) {
    const roll = noise(bx, bz, 10);
    if (roll > 0.8) continue;
    const places = Array.from({ length: BLOCK * BLOCK }, (_, i) => [bx * BLOCK + i % BLOCK, bz * BLOCK + Math.floor(i / BLOCK)] as const)
      .sort((a, b) => noise(a[0], a[1], 11) - noise(b[0], b[1], 11));
    for (const [x, z] of places) {
      const tile = tiles.get(z * 32 + x);
      if (!tile?.details) continue;
      const { member, moved } = around(tile), square = [[x - 1, z - 1], [x, z - 1], [x - 1, z]] as const;
      if (!square.every(([tx, tz]) => member(tx, tz) && at(tx, tz)?.details)) continue;
      const rocks = roll < 0.45, turn = rocks ? 0 : noise(x, z, 12) * Math.PI / 2, cos = Math.cos(turn) * 8, sin = Math.sin(turn) * 8;
      const [mx, mz] = moved(x, z), cx = (x - 16) * TILE + mx + (noise(x, z, 13) - 0.5) * 6, cz = (z - 16) * TILE + mz + (noise(x, z, 14) - 0.5) * 6;
      pen(rocks ? "rocks" : "worn", tile, faceUp(([[-1, -1, 0, 0], [-1, 1, 0, 16], [1, 1, 16, 16], [1, -1, 16, 0]] as const)
        .map(([dx, dz, s, t]) => vertex(cx + dx * cos - dz * sin, tile.ground + PATH_LIFT.detail, cz + dx * sin + dz * cos, s, t))));
      break;
    }
  }
}

/** Which tiles beyond a changed one can look different because of it. */
export const PATH_REACH = 6;
