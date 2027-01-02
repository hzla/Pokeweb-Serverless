import type { BrushVertex } from "./mapBrushGeometry";
import { mergeBrushFaces } from "./mapFaceMerge";
import { ELEVATIONS, type CliffMaterial, type ElevationStyle, type ElevationTop } from "./mapElevationCatalog";

/**
 * The shape of raised ground. A cliff takes the outermost tile inside the painted outline: a face over the outer half
 * and a rim over the inner half, with an upright wall between them where it is tall, as the game builds its own. The
 * tiles further in are level. On the sea the outermost tile holds the foam at the cliff's foot instead.
 */
const TILE = 16;
export type RaisedTile = {
  /** The height of its top. */
  level: number;
  style: ElevationStyle;
  top: ElevationTop;
  /** Painted on the sea. */
  sea: boolean;
};
/** What is at a tile, counted from the chunk's corner: raised ground, or the height the map has there. Nothing is known off the map. */
export type GroundAt = (x: number, z: number) => { raised?: RaisedTile; height: number; sea: boolean; /** Corner heights of the stairs that lead through the cliff here, if any: the cliff is left out. */ stairs?: readonly number[] } | undefined;
export type TileRole = "top" | "cliff" | "foam";
export type ElevationPen = (material: CliffMaterial | "ground", tile: RaisedTile, face: BrushVertex[]) => void;

const AROUND = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;
const SIDES = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
/** The cliff's foot stands this far above the sea, on the strip the waves wash. */
export const SEA_FOOT = 8;
const RIM = 4, FOOT = 16;
/** Grass laid on the map's own ground lies this far above it. */
const LAID = 0.25;
/** The tallest single stretch of wall the game draws. */
const WALL = 60;

/** Which part of the raised ground each tile is, and how high the ground is around it. */
export function elevationReader(at: GroundAt) {
  const roles = new Map<string, TileRole | undefined>();
  const height = (x: number, z: number): number | undefined => {
    const spot = at(x, z);
    if (!spot?.raised) return spot?.height;
    return foam(x, z) ? spot.height + SEA_FOOT : spot.raised.level;
  };
  const foam = (x: number, z: number) => Boolean(at(x, z)?.raised?.sea && AROUND.some(([dx, dz]) => { const next = at(x + dx, z + dz); return next && next.sea && !next.raised; }));
  const lower = (x: number, z: number, dx: number, dz: number) => { const own = height(x, z), other = height(x + dx, z + dz); return own !== undefined && other !== undefined && other < own - 2; };
  const role = (x: number, z: number): TileRole | undefined => {
    const key = `${x},${z}`;
    if (!roles.has(key)) roles.set(key, !at(x, z)?.raised ? undefined : foam(x, z) ? "foam" : AROUND.some(([dx, dz]) => lower(x, z, dx, dz)) ? "cliff" : "top");
    return roles.get(key);
  };
  /** How far down the ground beside a tile opens up: to its own height, or to the foot of the cliff that runs up to the tile there. */
  const bottom = (x: number, z: number, dx: number, dz: number): number => {
    const nx = x + dx, nz = z + dz, own = height(nx, nz)!;
    if (role(nx, nz) !== "cliff") return own;
    return Math.min(own, ...[[dz, dx], [-dz, -dx]].flatMap(([px, pz]) => lower(nx, nz, px, pz) ? [height(nx + px, nz + pz)!] : []));
  };
  /** Both sides of an outer corner, or nothing on a straight edge. */
  const turn = (x: number, z: number) => {
    const open = SIDES.filter(([dx, dz]) => lower(x, z, dx, dz));
    return open.length === 2 && open[0][0] + open[1][0] !== 0 ? { x: (open[0][0] + open[1][0]) as 1 | -1, z: (open[0][1] + open[1][1]) as 1 | -1 } : undefined;
  };
  /** An outer corner on even ground, which the game cuts off at a slant. Where another cliff runs up to it, a slant would open a gap. */
  const corner = (x: number, z: number) => {
    const both = turn(x, z);
    if (!both) return undefined;
    const base = height(x + both.x, z)!, even = (value: number | undefined) => value !== undefined && Math.abs(value - base) < 2;
    return even(height(x, z + both.z)) && even(height(x + both.x, z + both.z) ?? base) && even(bottom(x, z, both.x, 0)) && even(bottom(x, z, 0, both.z)) ? both : undefined;
  };
  /** The foot of the cliff a tile draws on a side; an outer corner has one for both. */
  const drawnFoot = (x: number, z: number, dx: number, dz: number) => {
    const both = turn(x, z);
    return both ? Math.min(height(x + both.x, z)!, height(x, z + both.z)!) : height(x + dx, z + dz)!;
  };
  return { height, lower, role, corner, turn, bottom, foot: drawnFoot, raised: (x: number, z: number) => at(x, z)?.raised, stairs: (x: number, z: number) => at(x, z)?.stairs, base: (x: number, z: number) => at(x, z)!.height };
}
export type ElevationReader = ReturnType<typeof elevationReader>;

const packNormal = (x: number, y: number, z: number) => { const n = (v: number) => Math.round(v * 511) & 1023; return n(x) | n(y) << 10 | n(z) << 20; };
export type FacePoint = { x: number; y: number; z: number; s: number; t: number };
type Point = FacePoint;
/** A face the game sees from the side `toward` points to, lit as if it looked towards `light`. */
export function facing(points: readonly Point[], toward: readonly [x: number, y: number, z: number], light = toward): BrushVertex[] {
  const [a, b, c] = points, u = [b.x - a.x, b.y - a.y, b.z - a.z], v = [c.x - a.x, c.y - a.y, c.z - a.z];
  const side = (u[1] * v[2] - u[2] * v[1]) * toward[0] + (u[2] * v[0] - u[0] * v[2]) * toward[1] + (u[0] * v[1] - u[1] * v[0]) * toward[2];
  const size = Math.hypot(...light), normal = packNormal(light[0] / size, light[1] / size, light[2] / size);
  const face = points.map(({ x, y, z, s, t }): BrushVertex => ({ position: [x, y, z], normal, normalLast: true, texcoord: ((Math.round(s * 16) & 0xffff) | ((Math.round(t * 16) & 0xffff) << 16)) >>> 0 }));
  return side < 0 ? face.reverse() : face;
}

/** Which way a face points, upwards. */
function across(face: readonly BrushVertex[]) {
  const [a, b, c] = face.map(({ position }) => position), u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], size = Math.hypot(...normal) * (normal[1] < 0 ? -1 : 1);
  return normal.map(value => value / size);
}
/** How much of a slope's shade is left at an edge it shares with level ground. */
const EDGE_SHADE = 0.5;

/** Draw one chunk's raised tiles. */
export function drawElevation(tiles: ReadonlyMap<number, RaisedTile>, read: ElevationReader, pen: ElevationPen) {
  type Piece = Parameters<ElevationPen>;
  const shapes = new Map<string, Piece[]>();
  /** A tile's own faces, also for the tiles just over the chunk's edge. */
  const shapeOf = (x: number, z: number) => {
    const key = `${x},${z}`, known = shapes.get(key);
    if (known) return known;
    const tile = read.raised(x, z), role = read.role(x, z), out: Piece[] = [], add: ElevationPen = (...piece) => { out.push(piece); };
    shapes.set(key, out);
    if (tile && role === "top") flat(tile.top === "rocks" ? ELEVATIONS[tile.style].top : "ground", tile, (x - 16) * TILE, (z - 16) * TILE, (x - 15) * TILE, (z - 15) * TILE, tile.level, add);
    else if (tile && role === "cliff" && !read.stairs(x, z)) (tile.style === "slope" ? drawSlope : drawCliff)(x, z, tile, read, add);
    return out;
  };
  /** How high a tile's surface meets one of its sides, for each half of the side: at its start and its end. */
  const rimAt = (x: number, z: number, dx: number, dz: number): [number, number][] => {
    const steps = read.role(x, z) === "cliff" ? read.stairs(x, z) : undefined;
    if (steps) {
      const [nw, ne, sw, se] = steps, [a, b] = dx ? dx > 0 ? [ne, se] : [nw, sw] : dz > 0 ? [sw, se] : [nw, ne];
      return [[a, (a + b) / 2], [(a + b) / 2, b]];
    }
    const level = read.height(x, z)!, axis = dx ? 0 : 2, run = dx ? 2 : 0, edge = ((dx ? x : z) - 16) * TILE + (dx + dz > 0 ? TILE : 0), start = ((dx ? z : x) - 16) * TILE;
    const lines = read.raised(x, z) && read.role(x, z) !== "foam" ? shapeOf(x, z).flatMap(([, , face]) => face.flatMap(({ position: a }, i) => {
      const { position: b } = face[(i + 1) % face.length];
      return Math.abs(a[axis] - edge) < 0.01 && Math.abs(b[axis] - edge) < 0.01 && Math.abs(a[run] - b[run]) > 1 ? [a[run] < b[run] ? [a[run] - start, a[1], b[run] - start, b[1]] : [b[run] - start, b[1], a[run] - start, a[1]]] : [];
    })) : [];
    return [0, 8].map(from => {
      const own = lines.filter(([t0, , t1]) => t0 < from + 0.1 && t1 > from + 7.9).map(([t0, y0, t1, y1]): [number, number] => [y0 + (y1 - y0) * (from - t0) / (t1 - t0), y0 + (y1 - y0) * (from + 8 - t0) / (t1 - t0)]);
      return own.sort((a, b) => b[0] + b[1] - a[0] - a[1])[0] ?? (lines.length || read.role(x, z) === "cliff" ? [read.base(x, z), read.base(x, z)] : [level, level]);
    });
  };
  /** Slopes are lit as the game's are: at a point that several pieces share, all of them get the average of their directions, so bends shade softly. */
  const soften = (face: BrushVertex[]): BrushVertex[] => face.map(vertex => {
    const [px, py, pz] = vertex.position, gx = Math.round(px / TILE) + 16, gz = Math.round(pz / TILE) + 16, sum = [0, 0, 0];
    let level = false;
    for (const [x, z] of [[gx - 1, gz - 1], [gx, gz - 1], [gx - 1, gz], [gx, gz]]) {
      const own = shapeOf(x, z).filter(([material, , other]) => material === "slope" && other.some(({ position: [ox, oy, oz] }) => Math.hypot(ox - px, oy - py, oz - pz) < 0.5)).map(([, , other]) => across(other));
      if (own.length) for (const normal of own) normal.forEach((value, i) => { sum[i] += value / own.length; });
      else if (Math.abs((read.height(x, z) ?? Infinity) - py) < 1 && read.role(x, z) !== "cliff") { sum[1]++; level = true; }
    }
    // Next to level ground, which is lit from straight above, only a little of the slope's own shade is left.
    const lean = level ? EDGE_SHADE : 1, size = Math.hypot(sum[0] * lean, sum[1], sum[2] * lean);
    return size ? { ...vertex, normal: packNormal(sum[0] * lean / size, sum[1] / size, sum[2] * lean / size) } : vertex;
  });
  const slopes: [RaisedTile, BrushVertex[]][] = [];
  for (const [index, tile] of tiles) {
    const x = index % 32, z = Math.floor(index / 32);
    for (const [material, own, face] of shapeOf(x, z)) if (material === "slope") slopes.push([own, face]); else pen(material, own, face);
    const role = read.role(x, z);
    if (role === "cliff") drawFoam(x, z, tile, read, pen);
    // Stairs close their own sides.
    if (role === "foam" || (role === "cliff" && read.stairs(x, z))) continue;
    // Where the neighbour's surface meets this one lower down, the ground between them is walled up.
    for (const [dx, dz] of SIDES) {
      if (read.height(x + dx, z + dz) === undefined) continue;
      const own = rimAt(x, z, dx, dz), other = rimAt(x + dx, z + dz, -dx, -dz), { foot, wall } = ELEVATIONS[tile.style === "slope" ? "rock" : tile.style];
      for (const [half, from] of [0, 8].entries()) {
        const low = other[half], high = own[half].map((y, i) => Math.max(y, low[i]));
        if (high[0] - low[0] < 0.5 && high[1] - low[1] < 0.5) continue;
        const edge = 8 + (dx + dz) * 8, base = Math.min(...low), tall = Math.max(...high) - base, at = (i: number, y: number): Point => {
          const run = from + i * 8;
          return { x: (x - 16) * TILE + (dx ? edge : run), y, z: (z - 16) * TILE + (dx ? run : edge), s: run, t: tall > 24 && wall ? (Math.max(...high) - y) / tall * 32 : Math.min(1, (Math.max(...high) - y) / Math.max(tall, FOOT)) * 15 };
        };
        const corners = [at(0, low[0]), at(1, low[1]), at(1, high[1]), at(0, high[0])].filter((point, i, all) => { const before = all[(i + 3) % 4]; return Math.hypot(point.x - before.x, point.y - before.y, point.z - before.z) > 0.01; });
        if (corners.length > 2) pen(tall > 24 && wall ? wall : foot, tile, facing(corners, [dx, 0, dz], [dx * 0.9, 0.4, dz * 0.9]));
      }
    }
  }
  // A straight stretch is one long face with its light set at the ends, which is also how the game draws it.
  if (slopes.length) for (const face of mergeBrushFaces(slopes.map(([, face]) => face))) pen("slope", slopes[0][0], soften(face));
}

/** A level rectangle. The caller lays a ground's own pattern on it; bare rock is drawn at one texel per unit. */
function flat(material: CliffMaterial | "ground", tile: RaisedTile, x0: number, z0: number, x1: number, z1: number, y: number, pen: ElevationPen) {
  pen(material, tile, facing([[x0, z0], [x0, z1], [x1, z1], [x1, z0]].map(([px, pz]) => ({ x: px, y, z: pz, s: px, t: pz })), [0, 1, 0]));
}

/** What the inner edge of a cliff tile leads to, away from its low side: the ground on top, or the foot of the next step up. */
function rimOf(x: number, z: number, [dx, dz]: readonly [number, number], tile: RaisedTile, read: ElevationReader): CliffMaterial {
  const { rim, rims } = ELEVATIONS[tile.style], climbs = (read.height(x - dx, z - dz) ?? tile.level) > tile.level + 2;
  return climbs || tile.top === "rocks" ? rim : rims?.[tile.top] ?? rim;
}

/** A tile's cliff between its foot and its top: the height where face and wall meet, and the stretches of wall. */
function profile(tile: RaisedTile, foot: number) {
  const drop = tile.level - foot, brow = tile.level - Math.min(RIM, drop / 2);
  if (drop <= FOOT + RIM) return { brow, knee: brow, walls: [] };
  const knee = foot + FOOT, count = Math.ceil((brow - knee) / WALL);
  return { brow, knee, walls: Array.from({ length: count }, (_, i) => [knee + (brow - knee) * i / count, knee + (brow - knee) * (i + 1) / count] as const) };
}

function drawCliff(x: number, z: number, tile: RaisedTile, read: ElevationReader, pen: ElevationPen) {
  const { face, wall } = ELEVATIONS[tile.style], x0 = (x - 16) * TILE, z0 = (z - 16) * TILE;
  /** The foot has gaps between its stones. The map's own ground shows through them, raised ground has to be carried on below. */
  const footing = (dx: number, dz: number, foot: number, ax: number, az: number, bx: number, bz: number) => {
    const below = read.raised(x + dx, z + dz), role = read.role(x + dx, z + dz);
    if (!below || role === "foam" || below.level !== foot) return;
    const bare = role === "cliff" && below.style !== "slope";
    flat(bare ? ELEVATIONS[below.style].top : below.top === "rocks" ? ELEVATIONS[below.style].top : "ground", below, x0 + ax, z0 + az, x0 + bx, z0 + bz, foot, pen);
  };
  const upright = (a: { x: number; z: number; s: number }, b: typeof a, walls: ReturnType<typeof profile>["walls"], toward: readonly [number, number, number]) => {
    for (const [y0, y1] of walls) pen(wall ?? face, tile, facing([{ ...a, y: y0, t: wall ? 32 : 15 }, { ...b, y: y0, t: wall ? 32 : 15 }, { ...b, y: y1, t: 0 }, { ...a, y: y1, t: 0 }], toward, [toward[0] * 0.97, 0.25, toward[2] * 0.97]));
  };
  const both = read.corner(x, z);
  if (both) {
    // An outer corner is cut off at a slant.
    const cx = both.x > 0 ? x0 + TILE : x0, cz = both.z > 0 ? z0 + TILE : z0, foot = read.foot(x, z, both.x, 0), { brow, knee, walls } = profile(tile, foot);
    const spot = (u: number, v: number, y: number, s: number, t: number): Point => ({ x: cx - both.x * u, y, z: cz - both.z * v, s, t });
    const out: [number, number, number] = [both.x, 1, both.z], [low, high] = [16, 0];
    footing(both.x, both.z, foot, 0, 0, TILE, TILE);
    const f0 = spot(0, 16, foot, 0, low), f1 = spot(4, 4, foot, 8, low), f2 = spot(16, 0, foot, 16, low), k0 = spot(8, 16, knee, 0, high), k1 = spot(16, 8, knee, 16, high);
    pen(face, tile, facing([f0, k0, f1], [both.x, 0.6, 0], [both.x * 0.86, 0.51, both.z * 0.2]));
    pen(face, tile, facing([f1, k0, k1], out, [both.x * 0.6, 0.51, both.z * 0.6]));
    pen(face, tile, facing([f1, k1, f2], [0, 0.6, both.z], [both.x * 0.2, 0.51, both.z * 0.86]));
    upright(k0, k1, walls, [both.x * 0.71, 0, both.z * 0.71]);
    pen(rimOf(x, z, [both.x, both.z], tile, read), tile, facing([spot(8, 16, brow, 0, 8), spot(16, 8, brow, 16, 8), spot(16, 16, tile.level, 8, 0)], out, [both.x * 0.32, 0.9, both.z * 0.32]));
    return;
  }
  // Everywhere else the tile is four quarters, each as high as its distance from the lower ground around it says.
  const open = AROUND.filter(([dx, dz]) => read.lower(x, z, dx, dz));
  const near = (px: number, pz: number, [dx, dz]: readonly [number, number]) => Math.max(dx < 0 ? px : dx > 0 ? TILE - px : 0, dz < 0 ? pz : dz > 0 ? TILE - pz : 0);
  for (const qz of [0, 8]) for (const qx of [0, 8]) {
    const corners = [[qx, qz], [qx + 8, qz], [qx + 8, qz + 8], [qx, qz + 8]] as const, far = corners.map(([px, pz]) => Math.min(TILE, ...open.map(side => near(px, pz, side))));
    const least = Math.min(...far), inner = least >= 8;
    // The lower tile this quarter falls to: a side before a corner.
    const [side] = open.filter(entry => corners.some(([px, pz]) => near(px, pz, entry) === least)).sort((a, b) => Math.abs(a[0]) + Math.abs(a[1]) - Math.abs(b[0]) - Math.abs(b[1]));
    if (!side) continue;
    const foot = read.foot(x, z, side[0], side[1]), { brow, knee, walls } = profile(tile, foot), material = inner ? rimOf(x, z, side, tile, read) : face;
    if (!inner) footing(side[0], side[1], foot, qx, qz, qx + 8, qz + 8);
    const y = (distance: number) => inner ? (distance >= 16 ? tile.level : brow) : distance ? knee : foot, t = (distance: number) => inner ? 16 - distance : (8 - distance) * 2;
    const slope = inner ? [0.45, 0.9] : [0.86, 0.51];
    /** A piece running along x or z, falling the other way. */
    const piece = (picks: readonly number[], along: "x" | "z", dx: number, dz: number) => pen(material, tile, facing(picks.map(i => {
      const [px, pz] = corners[i];
      return { x: x0 + px, y: y(far[i]), z: z0 + pz, s: along === "x" ? x0 + px : z0 + pz, t: t(far[i]) };
    }), [dx, 0.6, dz], [dx * slope[0], slope[1], dz * slope[0]]));
    const lows = far.flatMap((distance, i) => distance === least ? [i] : []);
    if (lows.length === 2 && (lows[1] - lows[0]) % 2) {
      const [a, b] = lows.map(i => corners[i]), along = a[1] === b[1] ? "x" : "z";
      piece([0, 1, 2, 3], along, along === "z" ? (a[0] === qx ? -1 : 1) : 0, along === "x" ? (a[1] === qz ? -1 : 1) : 0);
    } else if (lows.length === 1) {
      // An inner corner folds along its diagonal.
      const [low] = lows, dx = corners[low][0] === qx ? -1 : 1, dz = corners[low][1] === qz ? -1 : 1;
      for (const next of [(low + 1) % 4, (low + 3) % 4]) {
        const alongX = corners[next][1] !== corners[low][1];
        piece([low, next, (low + 2) % 4], alongX ? "x" : "z", alongX ? 0 : dx, alongX ? dz : 0);
      }
    } else if (lows.length === 3) {
      // A square outer corner folds the other way.
      const high = [0, 1, 2, 3].find(i => !lows.includes(i))!, out = (high + 2) % 4, dx = corners[out][0] === qx ? -1 : 1, dz = corners[out][1] === qz ? -1 : 1;
      for (const next of [(high + 1) % 4, (high + 3) % 4]) {
        const alongX = corners[next][1] === corners[out][1];
        piece([out, next, high], alongX ? "x" : "z", alongX ? 0 : dx, alongX ? dz : 0);
      }
    } else piece([0, 1, 2, 3], "x", side[0], side[1]);
    if (!inner && walls.length) for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      if (far[i] !== 8 || far[j] !== 8) continue;
      const [[ax, az], [bx, bz]] = [corners[i], corners[j]], alongX = az === bz, dx = alongX ? 0 : ax === qx ? 1 : -1, dz = alongX ? (az === qz ? 1 : -1) : 0;
      upright({ x: x0 + ax, z: z0 + az, s: alongX ? x0 + ax : z0 + az }, { x: x0 + bx, z: z0 + bz, s: alongX ? x0 + bx : z0 + bz }, walls, [dx, 0, dz]);
    }
  }
  // The higher ground on one side of a corner goes on to the wall as a ledge.
  if (read.turn(x, z)) for (const [dx, dz] of SIDES) if (read.lower(x, z, dx, dz)) {
    const beside = read.height(x + dx, z + dz)!, below = read.raised(x + dx, z + dz);
    if (beside <= read.foot(x, z, dx, dz) + 2) continue;
    flat(below && (below.top === "rocks" || (below.style !== "slope" && read.role(x + dx, z + dz) === "cliff")) ? ELEVATIONS[below.style].top : below ? "ground" : ELEVATIONS[tile.style].top, below ?? tile,
      x0 + (dx > 0 ? 8 : 0), z0 + (dz > 0 ? 8 : 0), x0 + (dx < 0 ? 8 : TILE), z0 + (dz < 0 ? 8 : TILE), beside, pen);
    // Its inner side shows beside the lower foot.
    const both = read.turn(x, z)!, foot = read.foot(x, z, dx, dz), near = 8 + 8 * (dx ? both.z : both.x);
    const spot = (run: number, y: number, s: number, t: number): Point => ({ x: x0 + (dx ? 8 : run), y, z: z0 + (dx ? run : 8), s, t });
    pen(ELEVATIONS[tile.style].foot, tile, facing([spot(near, foot, 0, 15), spot(8, foot, 8, 15), spot(8, beside, 8, 0), spot(near, beside, 0, 0)], [-dx, 0, -dz], [-dx * 0.9, 0.4, -dz * 0.9]));
  }
}

/** How high each corner of a grass slope's tile lies: north-west, north-east, south-west, south-east. */
export function slopeCorners(x: number, z: number, read: ElevationReader) {
  const top = read.height(x, z)!, open = AROUND.filter(([dx, dz]) => read.lower(x, z, dx, dz));
  return ([[0, 0], [1, 0], [0, 1], [1, 1]] as const).map(([cx, cz]) => {
    const near = open.filter(([dx, dz]) => (!dx || dx === (cx ? 1 : -1)) && (!dz || dz === (cz ? 1 : -1)));
    return near.length ? Math.min(...near.map(([dx, dz]) => read.foot(x, z, dx, dz))) : top;
  });
}

function drawSlope(x: number, z: number, tile: RaisedTile, read: ElevationReader, pen: ElevationPen) {
  const x0 = (x - 16) * TILE, z0 = (z - 16) * TILE, heights = slopeCorners(x, z, read), high = Math.max(...heights), both = read.corner(x, z);
  const spots = [[0, 0], [1, 0], [0, 1], [1, 1]] as const;
  const draw = (picks: readonly number[], along: "x" | "z", dx: number, dz: number) => pen("slope", tile, facing(picks.map(i => {
    const [cx, cz] = spots[i], px = x0 + cx * TILE, pz = z0 + cz * TILE;
    return { x: px, y: heights[i], z: pz, s: along === "x" ? px : pz, t: heights[i] === high ? 0 : 16 };
  }), [dx, 1, dz], [dx * 0.36, 0.92, dz * 0.36]));
  if (both) {
    // As the game does: one slanted face between the two low corners, and the lower end of the slope's grass laid flat beside it.
    const top = (both.x > 0 ? 0 : 1) + (both.z > 0 ? 0 : 2), low = [top ^ 1, top ^ 2], native = !read.raised(x + both.x, z + both.z);
    for (const [end, t] of [[top, 0], [top ^ 3, 12]]) pen("slope", tile, facing([...low, end].map((i, k) => ({
      x: x0 + spots[i][0] * TILE, y: heights[i] + (native && end !== top ? LAID : 0), z: z0 + spots[i][1] * TILE, s: [0, 16, 8][k], t: k === 2 ? t : 16,
    })), [both.x, 1, both.z]));
    return;
  }
  const lows = heights.flatMap((height, i) => height < high - 2 ? [i] : []);
  if (lows.length === 2 && (lows[0] ^ lows[1]) !== 3) {
    const along = (lows[0] ^ lows[1]) === 1 ? "x" : "z", first = spots[lows[0]];
    draw([0, 2, 3, 1], along, along === "z" ? (first[0] ? 1 : -1) : 0, along === "x" ? (first[1] ? 1 : -1) : 0);
  } else if (lows.length === 1) {
    const [low] = lows, dx = spots[low][0] ? 1 : -1, dz = spots[low][1] ? 1 : -1;
    draw([low, low ^ 1, low ^ 3], "z", dx, 0);
    draw([low, low ^ 2, low ^ 3], "x", 0, dz);
  } else if (lows.length === 3) {
    const top = [0, 1, 2, 3].find(i => !lows.includes(i))!, out = top ^ 3, dx = spots[out][0] ? 1 : -1, dz = spots[out][1] ? 1 : -1;
    draw([out, out ^ 1, top], "x", 0, dz);
    draw([out, out ^ 2, top], "z", dx, 0);
  } else draw([0, 2, 3, 1], "x", 0, 1);
}

/** The strips of the foam: how far they lie out from the cliff's foot, their height above it, and where they lie at an outer corner. */
type Strip = { material: CliffMaterial; from: Rail; to: Rail };
type Rail = { out: number; y: number; t: number; corner: number };
const FOAM: readonly Strip[] = [
  { material: "foamFoot", from: { out: -4, y: 1, t: 0, corner: 6.9 }, to: { out: 1, y: 2, t: 5, corner: 3.1 } },
  { material: "foamFoot", from: { out: 1, y: 2, t: 5, corner: 3.1 }, to: { out: 7, y: -8, t: 16, corner: -0.1 } },
  { material: "foam", from: { out: 7, y: -8, t: 9, corner: -0.1 }, to: { out: 8, y: -5, t: 6, corner: -0.8 } },
  { material: "foam", from: { out: 4, y: 0, t: 0, corner: 2 }, to: { out: 8, y: -5, t: 6, corner: -0.8 } },
  { material: "foam", from: { out: 8, y: -5, t: 6, corner: -0.8 }, to: { out: 16, y: -5, t: 14, corner: -5.6 } },
];

/** The waves around a cliff that stands in the sea. */
function drawFoam(x: number, z: number, tile: RaisedTile, read: ElevationReader, pen: ElevationPen) {
  const x0 = (x - 16) * TILE, z0 = (z - 16) * TILE, both = read.corner(x, z), wet = (dx: number, dz: number) => read.role(x + dx, z + dz) === "foam";
  if (both && wet(both.x, 0) && wet(0, both.z)) {
    const foot = read.height(x + both.x, z)!, cx = both.x > 0 ? x0 + TILE : x0, cz = both.z > 0 ? z0 + TILE : z0;
    for (const { material, from, to } of FOAM) {
      const scale = material === "foam" ? 24 : 16;
      const points = ({ out, y, t, corner }: Rail) => ([[-out, 16, 0], [corner, corner, 1], [16, -out, 2]] as const).map(([u, v, s]): Point => ({ x: cx - both.x * u, y: foot + y, z: cz - both.z * v, s: s * scale, t }));
      const [a, b] = [points(from), points(to)];
      for (const i of [0, 1]) pen(material, tile, facing([a[i], a[i + 1], b[i + 1], b[i]], [both.x * (i ? 0.2 : 1), 1, both.z * (i ? 1 : 0.2)], [0, 1, 0]));
    }
    return;
  }
  for (const [dx, dz] of SIDES) {
    if (!read.lower(x, z, dx, dz) || !wet(dx, dz)) continue;
    const foot = read.height(x + dx, z + dz)!, ex = x0 + 8 + dx * 8, ez = z0 + 8 + dz * 8, [rx, rz] = [Math.abs(dz), Math.abs(dx)];
    // In a hollow the strips of both sides meet at a slant.
    const met = (sign: 1 | -1) => { const role = read.role(x + dx + rx * sign, z + dz + rz * sign); return role === "cliff" || role === "top"; };
    for (const { material, from, to } of FOAM) {
      const spot = ({ out, y, t }: Rail, sign: 1 | -1): Point => {
        const run = sign * (8 - (met(sign) ? out : 0)), px = ex + dx * out + rx * run, pz = ez + dz * out + rz * run;
        return { x: px, y: foot + y, z: pz, s: rx ? px : pz, t };
      };
      pen(material, tile, facing([spot(from, -1), spot(from, 1), spot(to, 1), spot(to, -1)], [dx, 1, dz], [0, 1, 0]));
    }
  }
}
