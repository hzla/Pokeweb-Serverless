import type { BrushVertex } from "./mapBrushGeometry";
import { facing, type FacePoint } from "./mapElevationShape";
import { SPANS, type SpanMaterial, type SpanStyle } from "./mapSpanCatalog";

/** Where a staircase or bridge lies and how it climbs, in units of the whole matrix. Everything about it can be drawn again from this. */
export type SpanPlan = {
  style: SpanStyle;
  /** In tiles. */
  width: number;
  /** The middle of its near end: the top of the stairs, or where the bridge starts. */
  x: number; z: number;
  /** The way it runs from there: down the stairs, or over the bridge. */
  dx: number; dz: number;
  /** How far it runs, and its height at each bend on the way. */
  heights: readonly (readonly [along: number, y: number])[];
  /** How far stairs reach back over the level ground at their top. */
  landing: number;
  /** How far it is drawn above where it is walked on, to clear what lies there. */
  lift: number;
  /** The ground under the feet of a boardwalk. */
  posts?: readonly (readonly [along: number, across: number, y: number, wet?: boolean])[];
};
const TILE = 16;
export const spanLength = ({ heights }: SpanPlan) => heights[heights.length - 1][0];
/** Its height some way along; level beyond its ends. */
export function spanHeight({ heights }: SpanPlan, along: number) {
  if (along <= heights[0][0]) return heights[0][1];
  for (let i = 1; i < heights.length; i++) if (along <= heights[i][0]) {
    const [a, y0] = heights[i - 1], [b, y1] = heights[i];
    return y0 + (y1 - y0) * (along - a) / (b - a);
  }
  return heights[heights.length - 1][1];
}
/** A place on the ground as distance along and across. */
export const spanPlace = ({ x, z, dx, dz }: SpanPlan, px: number, pz: number) => ({ along: (px - x) * dx + (pz - z) * dz, across: -(px - x) * dz + (pz - z) * dx });
export const isTurned = ({ dx, dz }: Pick<SpanPlan, "dx" | "dz">) => Math.abs(dx * dz) > 1e-6;

/** The tiles it is walked on, as tiles of the whole matrix: those whose middle it covers. */
export function spanTiles(plan: SpanPlan) {
  const length = spanLength(plan), half = Math.max(plan.width * TILE / 2, isTurned(plan) ? TILE * 0.71 : 0) + 0.01, back = Math.max(0, plan.landing - TILE / 2), tiles: [x: number, z: number][] = [];
  const reach = Math.hypot(half, length + back) + TILE, cx = plan.x + plan.dx * length / 2, cz = plan.z + plan.dz * length / 2;
  for (let z = Math.floor((cz - reach) / TILE); z <= (cz + reach) / TILE; z++) for (let x = Math.floor((cx - reach) / TILE); x <= (cx + reach) / TILE; x++) {
    const { along, across } = spanPlace(plan, x * TILE + 8, z * TILE + 8);
    if (along > -back && along < length && Math.abs(across) < half) tiles.push([x, z]);
  }
  return tiles;
}

/** Draw the part of a span between two distances along, for the chunk whose middle is at `ox`, `oz`. */
export function drawSpan(plan: SpanPlan, from: number, to: number, ox: number, oz: number, pen: (material: SpanMaterial, face: BrushVertex[]) => void) {
  const art = SPANS[plan.style], half = plan.width * TILE / 2, { dx, dz } = plan;
  const spot = (along: number, across: number, y: number, s: number, t: number): FacePoint => ({ x: plan.x + dx * along - dz * across - ox, y: y + plan.lift, z: plan.z + dz * along + dx * across - oz, s, t });
  /** A direction given along, up and across. */
  const way = (along: number, up: number, across: number): [number, number, number] => [dx * along - dz * across, up, dz * along + dx * across];
  const face = (material: SpanMaterial, points: FacePoint[], toward: [number, number, number], light = toward) => pen(material, facing(points, toward, light));
  const bends = [...new Set([from, ...plan.heights.map(([along]) => along).filter(along => along > from && along < to), to])], up = way(0, 1, 0);
  /** Keep a coordinate that runs along inside what the DS can hold: textures repeat, so whole repeats can go. */
  const wrap = (value: number) => value - Math.floor(value / 128) * 128;

  if (art.kind === "bridge") {
    for (let i = 1; i < bends.length; i++) for (let a = bends[i - 1]; a < bends[i] - 0.01;) {
      const b = Math.min(bends[i], a + 384), [ya, yb] = [spanHeight(plan, a), spanHeight(plan, b)], [ta, tb] = [wrap(a), wrap(a) + b - a];
      for (const side of [-1, 1]) {
        // The planks' ends lie at the edges; a narrow bridge shows less of their middle, a wide one stretches it.
        const scale = Math.min(1, 20 / half), middle = art.mirrored ? -21 + half * scale : 16, edge = art.mirrored ? -21 : side < 0 ? 1 : 31;
        face(art.deck, [spot(a, 0, ya, middle, ta), spot(b, 0, yb, middle, tb), spot(b, half * side, yb, edge, tb), spot(a, half * side, ya, edge, ta)], up);
        face(art.deck, [spot(a, half * side, ya, edge, ta), spot(b, half * side, yb, edge, tb), spot(b, half * side, yb - 8, art.mirrored ? -25 : edge, tb), spot(a, half * side, ya - 8, art.mirrored ? -25 : edge, ta)], way(0, 0, side));
        if (art.rail) {
          const v = (half - 3) * side, [ra, rb] = [wrap(a) * 1.19, (wrap(a) + b - a) * 1.19];
          const board = (y: number, wide: number, s0: number, s1: number) => face(art.rail!, [spot(a, v - wide, ya + y, s0, ra), spot(b, v - wide, yb + y, s0, rb), spot(b, v + wide, yb + y, s1, rb), spot(a, v + wide, ya + y, s1, ra)], up);
          board(18, 2.5, 29, 25);
          board(3, 3, 24, 16);
          for (const look of [-1, 1]) face(art.rail, [spot(a, v, ya + 2, 0, ra), spot(b, v, yb + 2, 0, rb), spot(b, v, yb + 18, 12, rb), spot(a, v, ya + 18, 12, ra)], way(0, 0, look));
        }
      }
      a = b;
    }
    if (art.posts) for (const [along, across, ground, wet] of plan.posts ?? []) {
      if (along < from || along >= to) continue;
      const top = spanHeight(plan, along) - 4 - plan.lift, foot = ground - 12 - plan.lift, corners = [[-4, -4], [4, -4], [4, 4], [-4, 4]] as const, end = wet ? 32 : 18; // below that the artwork is under water
      corners.forEach(([a, c], i) => {
        const [a1, c1] = corners[(i + 1) % 4];
        face(art.posts!, [spot(along + a, across + c, foot, 0, end), spot(along + a1, across + c1, foot, 16, end), spot(along + a1, across + c1, top, 16, 0), spot(along + a, across + c, top, 0, 0)], way(a + a1, 0, c + c1));
      });
    }
    return;
  }

  // Stairs: a landing reaching back over the top, the steps, a railing on each side and a wall below.
  const length = spanLength(plan), top = plan.heights[0][1], foot = plan.heights[plan.heights.length - 1][1], rise = top - foot, slope = rise / length, inner = art.rail ? half - 2 : half;
  const at = (along: number) => top - slope * along, texel = (along: number) => art.along[1] + along * art.along[2] * Math.max(slope, 0.5), back = 8 + Math.max(0, plan.landing - 8);
  const starts = from <= 0, ends = to >= length - 0.01, down = way(slope, 1, 0);
  const scale = art.across ? Math.min(1, Math.abs(art.across[1] - art.across[0]) / inner) : 1;
  for (const side of [-1, 1]) {
    const middle = art.across ? art.across[0] : 0, edge = art.across ? art.across[0] - inner * scale : inner * side;
    // A narrow flight keeps the texture's edge at its own.
    const shift = art.across ? art.across[1] - edge : 0;
    if (starts) face(art.steps, [spot(-back, 0, top, middle + shift, art.along[0]), spot(0, 0, top, middle + shift, art.along[1]), spot(0, inner * side, top, edge + shift, art.along[1]), spot(-back, inner * side, top, edge + shift, art.along[0])], up);
    face(art.steps, [spot(from, 0, at(from), middle + shift, texel(from)), spot(to, 0, at(to), middle + shift, texel(to)), spot(to, inner * side, at(to), edge + shift, texel(to)), spot(from, inner * side, at(from), edge + shift, texel(from))], down);
    if (art.rail) {
      // The railing leans over the steps' edge: along its top 4.5 above their line, along its foot 8 below.
      const lean = Math.hypot(1, slope) / Math.SQRT2, over = (along: number) => at(along) + 4.5 * lean, under = (along: number) => at(along) - 8 * lean, { plain, end, edge: rim } = art.rail;
      const [v0, v1] = [inner * side, half * side], solid = (points: [number, number][], v: number, look: number) => face(art.steps, points.map(([along, y]) => spot(along, v, y, -62, plain)), way(0, 0, look));
      const near: [number, number] = starts ? [2.5, over(2.5)] : [from, over(from)], far: [number, number] = ends ? [length + 3.5, over(length + 3.5)] : [to, over(to)], low: [number, number] = ends ? [length - 7, under(length - 7)] : [to, under(to)], first: [number, number] = starts ? [-back, top] : [from, under(from)];
      if (starts) face(art.steps, [spot(first[0], v0, first[1], -61, end[0]), spot(near[0], v0, near[1], -61, end[1]), spot(near[0], v1, near[1], -63, end[1]), spot(first[0], v1, first[1], -63, end[0])], up);
      face(art.steps, [spot(near[0], v0, near[1], -61, rim[1]), spot(far[0], v0, far[1], -61, rim[0]), spot(far[0], v1, far[1], -64, rim[0]), spot(near[0], v1, near[1], -64, rim[1])], down);
      for (const [v, look] of [[v0, -side], [v1, side]] as const) solid([first, near, far, low], v, look);
    }
    wall((half - (art.rail ? 1 : 0)) * side, side);
  }
  /** What is under the steps, closed to the side in bands the texture can cover. */
  function wall(v: number, side: number) {
    const bands = art.kind === "stairs" && art.sidePlain ? 1 : Math.max(1, Math.ceil(rise / 60)), material = (art as { side: SpanMaterial }).side, plain = (art as { sidePlain?: readonly [number, number] }).sidePlain;
    for (let i = 0; i < bands; i++) {
      const y0 = foot + rise * i / bands, y1 = foot + rise * (i + 1) / bands, [a0, a1] = [(top - y0) / slope, (top - y1) / slope].map(along => Math.min(to, along));
      if (a0 <= from) continue;
      // The band's sloping end follows the steps, cut off where the chunk ends.
      const cut = Math.min(y1, at(a0)), points: [number, number][] = [[from, y0], [a0, y0], ...(cut > y0 + 0.01 ? [[a0, cut] as [number, number]] : []), ...(a1 > from + 0.01 && a1 < a0 - 0.01 ? [[a1, y1] as [number, number]] : []), [from, Math.min(y1, at(from))]];
      if (points[points.length - 1][1] <= y0 + 0.01) points.pop();
      if (points.length < 3) continue;
      const laid = points.map(([along, y]) => spot(along, v, y, plain ? plain[0] : along, plain ? plain[1] : (y1 - y) / (y1 - y0) * (SPANS[plan.style].kind === "stairs" && material === "claySide" ? 15 : 32)));
      for (let k = 2; k < laid.length; k += 2) {
        const part = laid[k + 1] ? [laid[0], laid[k - 1], laid[k], laid[k + 1]] : [laid[0], laid[k - 1], laid[k]];
        face(material, part, way(0, 0, side), way(0, 0.2, side));
      }
    }
  }
}
