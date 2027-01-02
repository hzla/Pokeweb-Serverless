import type { BrushVertex } from "./mapBrushGeometry";
import type { GroundShapes } from "./mapWater";
import { isStairs } from "./mapSpanCatalog";
import { isTurned, spanHeight, spanLength, spanPlace, type SpanPlan } from "./mapSpanShape";
import type { ProjectState } from "./projectStore";

export type RawTile = readonly [plane: number, distance: number, tileClass: number, flags: number];
/** What a tile under a span was before, in each collision layer the span took over. */
export type SpanTile = { span: string; primary?: RawTile; secondary?: RawTile };
export type ChunkSpans = {
  spans: Record<string, SpanPlan>;
  tiles: Record<number, SpanTile>;
  /** The game's cliffs before the stairs were cut into them. */
  ground?: GroundShapes;
  /** The second walking surface was added for a bridge. */
  layered?: true;
};
export type MapSpanOriginals = Record<number, ChunkSpans>;
export type Face = BrushVertex[];

/** Straight stairs as steep as the game's go through a cliff; anything flatter, or at an angle, passes over it. */
export const cutsCliffs = (plan: SpanPlan) => isStairs(plan.style) && !isTurned(plan) && (plan.heights[0][1] - plan.heights[plan.heights.length - 1][1]) / spanLength(plan) > 0.55;
/** How high a span is at a tile's corners: north-west, north-east, south-west, south-east. */
export const spanCorners = (plan: SpanPlan, x: number, z: number) => ([[0, 0], [1, 0], [0, 1], [1, 1]] as const).map(([cx, cz]) => spanHeight(plan, spanPlace(plan, (x + cx) * 16, (z + cz) * 16).along));
/** Other brushes leave the tiles of stairs and bridges alone. */
export const underSpan = (project: ProjectState, id: number, tiles: readonly number[]) => tiles.some(index => project.mapSpanOriginals?.[id]?.tiles[index]) ? "occupied" as const : undefined;
/** The corner heights of the stairs cut into one chunk's cliffs, by tile. */
export function stairsThrough(project: ProjectState, id: number, matrixX: number, matrixY: number) {
  const found = new Map<number, number[]>(), saved = project.mapSpanOriginals?.[id];
  for (const [index, { span }] of Object.entries(saved?.tiles ?? {})) {
    const plan = saved!.spans[span];
    if (plan && cutsCliffs(plan)) found.set(Number(index), spanCorners(plan, matrixX * 32 + Number(index) % 32, matrixY * 32 + Math.floor(Number(index) / 32)));
  }
  return found;
}
