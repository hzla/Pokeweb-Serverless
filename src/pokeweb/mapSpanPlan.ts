import { SPANS, isStairs, type SpanStyle, type SpanTurn } from "./mapSpanCatalog";
import { isTurned, spanHeight, spanPlace, spanTiles, type SpanPlan } from "./mapSpanShape";
import { ensure } from "./nitroResourceWriter";

export type SpanChoice = {
  style: SpanStyle; width: number;
  /** Stairs: tiles up, or 0 for as high as the ground at the end. Bridges: how far the middle rises above the ends. */
  rise: number;
  /** Units along for each unit up; 0 goes from point to point. */
  slope: number;
  turn: SpanTurn;
};
/** What the planner knows of a tile of the matrix. */
export type SpanGround = { height: number; level: boolean; blocked: boolean; water: boolean; cliff: boolean; grass: boolean; taken: boolean };
type At = (x: number, z: number) => SpanGround | undefined;
type Spot = readonly [x: number, z: number];

const TILE = 16;
/** A deck this far above the ground leaves room to walk or surf below. */
export const SPAN_CLEARANCE = 32;
const middle = ([x, z]: Spot) => [x * TILE + 8, z * TILE + 8] as const;
const tileOf = (px: number, pz: number): Spot => [Math.floor(px / TILE), Math.floor(pz / TILE)];
const open = (ground: SpanGround | undefined): ground is SpanGround => Boolean(ground && ground.level && !ground.blocked && !ground.water);

/** Work out where a staircase or bridge between two tiles goes: which way, how far, and how it climbs. */
export function planSpan(at: At, start: Spot, end: Spot, { style, width, rise, slope, turn }: SpanChoice, allowBlocked = false): SpanPlan {
  ensure(start[0] !== end[0] || start[1] !== end[1], "Drag from where it starts to where it ends.");
  const what = isStairs(style) ? "stairs" : "bridge", snap = turn === "straight" ? Math.PI / 2 : turn === "eighth" ? Math.PI / 4 : 0;
  /** The way from one tile to another, turned to the nearest allowed angle. */
  const heading = (from: Spot, to: Spot): Spot => {
    const angle = Math.atan2(to[1] - from[1], to[0] - from[0]), set = snap ? Math.round(angle / snap) * snap : angle, tidy = (value: number) => Math.abs(value) < 1e-9 ? 0 : Math.abs(value) > 1 - 1e-9 ? Math.sign(value) : value;
    return [tidy(Math.cos(set)), tidy(Math.sin(set))];
  };
  /** Clicks on a cliff's edge mean the ground behind it. */
  const settle = (tile: Spot, away: Spot): Spot => {
    for (const step of [0, 1, 2]) { const next: Spot = [tile[0] + Math.round(away[0] * step), tile[1] + Math.round(away[1] * step)]; if (open(at(...next))) return next; }
    return tile;
  };
  const onward = heading(start, end), from = settle(start, [-onward[0], -onward[1]]), to = settle(end, onward), low = at(...from), high = at(...to);
  ensure(low && high, "Both ends have to lie on the map.");
  ensure(open(low) && (open(high) || (rise && what === "stairs")), `The ${what} ${what === "stairs" ? "have" : "has"} to start and end on level ground the player can stand on.`);

  /** The middle line runs through the start tile; an even width goes half a tile to the side, so it fills whole tiles. */
  const line = (origin: Spot, [dx, dz]: Spot) => {
    const [px, pz] = middle(origin), aside = width % 2 || (dx && dz) ? 0 : 8;
    return { x: px + (dz ? aside : 0), z: pz + (dx ? aside : 0), dx, dz };
  };
  type Line = ReturnType<typeof line>;
  const rows = ({ dx, dz }: Line) => dx && dz ? Array.from({ length: width * 2 + 1 }, (_, i) => (i - width) * 7.9) : Array.from({ length: width }, (_, i) => (i - (width - 1) / 2) * TILE);
  /** How far each row stays on level ground of one height, from a place on the line. Rows that never leave it are left out. */
  const edges = (axis: Line, height: number, limit: number) => rows(axis).flatMap(across => {
    const on = (along: number) => { const ground = at(...tileOf(axis.x + axis.dx * along - axis.dz * across, axis.z + axis.dz * along + axis.dx * across)); return open(ground) && Math.abs(ground.height - height) < 2; };
    if (!on(0)) return [];
    let along = 0;
    while (along <= limit && on(along + 1)) along++;
    if (along > limit) return [];
    let near = along, far = along + 1;
    for (let i = 0; i < 12; i++) { const half = (near + far) / 2; if (on(half)) near = half; else far = half; }
    return [axis.dx && axis.dz ? far : Math.round(far)];
  });
  const reach = (axis: Line, [x, z]: Spot) => { const [px, pz] = middle([x, z]); return (px - axis.x) * axis.dx + (pz - axis.z) * axis.dz; };

  let plan: SpanPlan;
  if (what === "stairs") {
    ensure(rise || Math.abs(low.height - high.height) > 2, "Both ends lie at the same height. Choose a height, or end on higher ground.");
    const climbs = rise ? true : high.height > low.height, [bottom, top] = climbs ? [from, to] : [to, from], foot = at(...bottom)!.height, peak = rise ? foot + rise * TILE : at(...top)!.height, climb = peak - foot;
    const down = heading(top, bottom), turned = Boolean(down[0] && down[1]), ratio = slope === 1 && turned ? 2 : slope;
    const base = line(start, down), whole = Math.abs(reach(base, bottom) - reach(base, top));
    if (rise) {
      const length = Math.max(climb, ratio ? climb * ratio : whole - 8), begin = reach(base, bottom) - 8 - length;
      plan = { style, width, dx: base.dx, dz: base.dz, x: base.x + base.dx * begin, z: base.z + base.dz * begin, heights: [[0, peak], [length, foot]], landing: 8, lift: 0 };
    } else {
      // The top step starts where the last row leaves the upper level; the landing reaches back to where the first one does.
      const begin = reach(base, top), axis = { ...base, x: base.x + base.dx * begin, z: base.z + base.dz * begin }, found = edges(axis, peak, whole);
      ensure(found.length, "The upper level doesn't end between the two points.");
      const edge = Math.max(...found), length = Math.max(climb, ratio ? climb * ratio : whole - edge - 8);
      plan = { style, width, dx: base.dx, dz: base.dz, x: axis.x + axis.dx * edge, z: axis.z + axis.dz * edge, heights: [[0, peak], [length, foot]], landing: 8 + edge - Math.min(...found), lift: 0 };
    }
    const length = plan.heights[1][0];
    plan.lift = turned ? 2.5 : climb / length > 0.55 ? 0.4 : 1;
    const after = at(...tileOf(plan.x + plan.dx * (length + 8), plan.z + plan.dz * (length + 8)));
    ensure(after && Math.abs(after.height - foot) < 3 && (!after.blocked || allowBlocked), "There is no level ground where the stairs would come down. Start further away, or choose a gentler or steeper slope.");
  } else {
    const axis = line(from, heading(from, to)), whole = reach(axis, to);
    ensure(whole > TILE, "A bridge has to be longer than one tile.");
    let [near, far] = [8, whole - 8];
    if (!rise) {
      const there = edges(axis, low.height, whole), back = edges({ x: axis.x + axis.dx * whole, z: axis.z + axis.dz * whole, dx: -axis.dx, dz: -axis.dz }, high.height, whole);
      ensure(there.length && back.length, "There is nothing to cross here. Choose a height to build a bridge on open ground.");
      [near, far] = [Math.min(...there), whole - Math.min(...back)];
    }
    const length = far - near, heights: [number, number][] = [[0, low.height]];
    if (rise) {
      const peak = Math.max(low.height, high.height) + rise * TILE, up = peak - low.height, off = peak - high.height, ratio = Math.min(2, length / (up + off));
      ensure(ratio >= 1, `This bridge is too short to rise ${rise} ${rise === 1 ? "tile" : "tiles"}. Move the ends further apart.`);
      heights.push([up * ratio, peak]);
      if (length - off * ratio > up * ratio + 0.01) heights.push([length - off * ratio, peak]);
    } else ensure(Math.abs(high.height - low.height) <= length, "The ends of this bridge are too far apart in height. Use stairs instead.");
    heights.push([length, high.height]);
    plan = { style, width, dx: axis.dx, dz: axis.dz, x: axis.x + axis.dx * near, z: axis.z + axis.dz * near, heights, landing: 0, lift: 0.3 };
    const art = SPANS[style];
    if (art.kind === "bridge" && art.posts) {
      const count = Math.max(1, Math.round(length / 64)), posts: [number, number, number, boolean][] = [];
      for (let i = 0; i <= count; i++) for (const side of [-1, 1]) {
        const along = Math.min(length - 8, Math.max(8, length * i / count)), across = side * (width * TILE / 2 - 5), below = at(...tileOf(plan.x + plan.dx * along - plan.dz * across, plan.z + plan.dz * along + plan.dx * across));
        if (below && spanHeight(plan, along) - below.height > 6) posts.push([along, across, below.height, below.water]);
      }
      plan.posts = posts;
    }
  }

  // Nothing may stand in the way.
  for (const [x, z] of spanTiles(plan)) {
    const ground = at(x, z), height = spanHeight(plan, spanPlace(plan, x * TILE + 8, z * TILE + 8).along);
    ensure(ground, `The ${what} would leave the map.`);
    ensure(!ground.taken, `The ${what} would run into another staircase or bridge. Erase that one first.`);
    ensure(ground.cliff || ground.blocked || ground.height < height + 6, `The ground in between is higher than the ${what}.`);
    if (height - ground.height >= SPAN_CLEARANCE && what === "bridge") continue;
    ensure(allowBlocked || ground.cliff || ground.water || !ground.blocked, `Something stands in the way of the ${what}. Erase it first, or turn on "Paint on blocked scenery".`);
    ensure(!ground.grass, `Tall grass grows where the ${what} would go. Erase it first.`);
  }
  return isTurned(plan) ? plan : { ...plan, x: Math.round(plan.x), z: Math.round(plan.z) };
}
