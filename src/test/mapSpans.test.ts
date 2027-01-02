import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { readGen5MapBin } from "../pokeweb/gen5MapImportFormats";
import { invalidateMap3dAssets, loadMap3dZone, type Map3dTile } from "../pokeweb/map3dModel";
import { clearMapChunks } from "../pokeweb/mapBlank";
import { permission } from "../pokeweb/mapBrushStroke";
import { lowerGround, raiseGround } from "../pokeweb/mapElevation";
import { paintMapGrass } from "../pokeweb/mapGrass";
import { terrainModelLayout } from "../pokeweb/mapGrassGeometry";
import { strokeMapPaths } from "../pokeweb/mapPaths";
import { SPAN_STYLES, isStairs, type SpanStyle } from "../pokeweb/mapSpanCatalog";
import { planSpan, type SpanChoice, type SpanGround } from "../pokeweb/mapSpanPlan";
import { buildSpan, eraseSpans } from "../pokeweb/mapSpans";
import { drawSpan, spanLength, spanTiles } from "../pokeweb/mapSpanShape";
import { cornerHeights } from "../pokeweb/mapTrees";
import type { ProjectState } from "../pokeweb/projectStore";
import { stripOutline } from "../ui/map3dTileTool";
import { romFixtureExists } from "./romFixtures";

const romPath = resolve(process.cwd(), "../cleanwhite2.nds");
const choice = (style: SpanStyle, extra: Partial<SpanChoice> = {}): SpanChoice => ({ style, width: 2, rise: 0, slope: 1, turn: "straight", ...extra });

describe("planning stairs and bridges", () => {
  /** Open ground, with plateaus 48 up whose outermost tile is the cliff. */
  const land = (...hills: [number, number, number, number][]) => (x: number, z: number): SpanGround => {
    const hill = hills.find(([x0, z0, x1, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1), rim = hill && (x === hill[0] || x === hill[2] || z === hill[1] || z === hill[3]);
    return { height: hill ? 48 : 0, level: true, blocked: Boolean(rim), cliff: Boolean(rim), water: false, grass: false, taken: false };
  };
  const hill = land([0, 0, 10, 10]);

  it("starts stairs at the plateau's edge, whichever end comes first", () => {
    const up = planSpan(hill, [5, 16], [5, 4], choice("wood-stairs", { width: 3 })), down = planSpan(hill, [5, 4], [5, 16], choice("wood-stairs", { width: 3 }));
    expect(up).toEqual(down);
    // The last open row is z 9, so the steps begin at z 160 and come down one tile for each tile of height.
    expect(up).toMatchObject({ x: 88, z: 160, dx: 0, dz: 1, heights: [[0, 48], [48, 0]] });
    expect(spanTiles(up)).toHaveLength(9);
    expect(spanLength(planSpan(hill, [5, 16], [5, 4], choice("wood-stairs", { slope: 2 })))).toBe(96);
    expect(spanLength(planSpan(hill, [5, 16], [5, 4], choice("wood-stairs", { slope: 0 })))).toBe(96);
  });

  it("fills whole tiles at any straight width, and turns only as far as it is asked to", () => {
    for (const width of [1, 2, 3, 4]) expect(new Set(spanTiles(planSpan(hill, [5, 16], [5, 4], choice("wood-stairs", { width }))).map(([x]) => x)).size).toBe(width);
    expect(planSpan(hill, [6, 20], [4, 4], choice("wood-stairs")).dx).toBe(0);
    const eighth = planSpan(hill, [17, 18], [7, 7], choice("wood-stairs", { turn: "eighth" }));
    expect(eighth.dx).toBeCloseTo(Math.SQRT1_2);
    // Turned stairs are never the steepest: their heights would be stored too coarsely.
    expect(spanLength(eighth)).toBe(96);
  });

  it("builds stairs of a set height on open ground", () => {
    expect(planSpan(land(), [5, 16], [5, 4], choice("stone-stairs", { rise: 2 }))).toMatchObject({ z: 224, dz: 1, heights: [[0, 32], [32, 0]] });
  });

  it("runs bridges from edge to edge, level or raised in the middle", () => {
    const gap = land([0, 0, 10, 10], [20, 0, 30, 10]);
    expect(planSpan(gap, [7, 5], [23, 5], choice("plank-bridge"))).toMatchObject({ x: 160, dx: 1, dz: 0, heights: [[0, 48], [176, 48]] });
    expect(planSpan(land(), [2, 5], [13, 5], choice("road-bridge", { rise: 2 })).heights).toEqual([[0, 0], [64, 32], [96, 32], [160, 0]]);
    // Posts reach the ground, never the plateaus.
    expect(planSpan(gap, [7, 5], [23, 5], choice("boardwalk")).posts!.every(([, , y, wet]) => y === 0 && !wet)).toBe(true);
  });

  it("says what is in the way", () => {
    const at = (extra: Partial<SpanGround>) => (x: number, z: number) => x === 5 && z === 11 ? { ...hill(x, z), ...extra } : hill(x, z);
    const plan = (ground: typeof hill, blocked = false) => () => planSpan(ground, [5, 16], [5, 4], choice("wood-stairs", { width: 1 }), blocked);
    expect(plan(at({ blocked: true }))).toThrow("Something stands in the way");
    expect(plan(at({ blocked: true }), true)).not.toThrow();
    expect(plan(at({ taken: true }))).toThrow("another staircase or bridge");
    expect(plan(at({ grass: true }))).toThrow("Tall grass");
    expect(() => planSpan(land(), [5, 16], [5, 4], choice("wood-stairs"))).toThrow("same height");
    expect(() => planSpan(land(), [5, 16], [5, 4], choice("plank-bridge"))).toThrow("nothing to cross");
    expect(() => planSpan(land(), [5, 7], [5, 4], choice("plank-bridge", { rise: 5 }))).toThrow("too short");
  });

  it("draws every style with texture coordinates the DS can hold", () => {
    for (const style of SPAN_STYLES) for (const width of [1, 3, 8]) {
      let faces = 0;
      drawSpan({ style, width, x: 0, z: 0, dx: 0, dz: 1, heights: isStairs(style) ? [[0, 160], [320, 0]] : [[0, 0], [2000, 0]], landing: 8, lift: 0 }, 0, isStairs(style) ? 320 : 512, 0, 0, (_, face) => {
        faces++;
        for (const { texcoord = 0 } of face) for (const value of [(texcoord << 16) >> 16, texcoord >> 16]) expect(Math.abs(value)).toBeLessThan(32768);
      });
      expect(faces, `${style} ${width}`).toBeGreaterThan(2);
      expect(faces, `${style} ${width}`).toBeLessThan(80);
    }
  });

  it("outlines the strip it will cover", () => {
    const { fill } = stripOutline({ x: 2, z: 5 }, { x: 9, z: 6 }, { width: 2, snap: Math.PI / 2 }, 1), at = (axis: number) => fill.filter((_, i) => i % 3 === axis);
    expect([Math.min(...at(0)), Math.max(...at(0)), Math.min(...at(2)), Math.max(...at(2))]).toEqual([32, 160, 80, 112]);
  });
});

describe.skipIf(!romFixtureExists(romPath))("stairs and bridges on White 2", { timeout: 180_000 }, () => {
  let rom: Uint8Array | undefined, project: ProjectState;
  beforeEach(async () => { project = await loadProjectFromRomBytes(rom ??= new Uint8Array(readFileSync(romPath)), "white2.nds"); });
  const LAWN = 385, ICIRRUS = 113;
  const scene = async (zone = LAWN) => { invalidateMap3dAssets(); return loadMap3dZone(project, zone, { season: "spring" }); };
  const tile = (x: number, z: number, [mx, my] = [0, 0]): Map3dTile => ({ matrixX: mx + Math.floor(x / 32), matrixY: my + Math.floor(z / 32), tileX: x & 31, tileY: z & 31 });
  const rect = (x0: number, z0: number, x1: number, z1: number) => Array.from({ length: (x1 - x0 + 1) * (z1 - z0 + 1) }, (_, i) => tile(x0 + i % (x1 - x0 + 1), z0 + Math.floor(i / (x1 - x0 + 1))));
  const files = () => project.narcs.maps!.rawFiles.map(file => file.slice());
  const differs = (expected: Uint8Array[]) => project.narcs.maps!.rawFiles.flatMap((file, id) => Buffer.compare(file, expected[id]) ? [id] : []);
  const chunk = (id = 554) => readGen5MapBin(project.narcs.maps!.rawFiles[id]);
  const heights = (x: number, z: number, layer = 1, id = 554) => cornerHeights(chunk(id).files[layer], z * 32 + x, "BW2").map(height => Math.round(height) + 0);
  const blocked = (x: number, z: number, layer = 1) => permission(chunk().files[layer], z * 32 + x).flags & 1;
  const build = async (from: [number, number], to: [number, number], what: SpanChoice, zone = LAWN, origin: [number, number] = [0, 0]) => buildSpan(project, await scene(zone), tile(...from, origin), tile(...to, origin), what);
  const hills = async (...rects: [number, number, number, number][]) => {
    await clearMapChunks(project, await scene(), [tile(0, 0)], "lawn", { height: 0 });
    for (const area of rects) await raiseGround(project, await scene(), rect(...area), { style: "rock", rise: 3 });
  };

  it("opens the cliff for stairs, and closes it again", async () => {
    await hills([3, 3, 12, 10]);
    const before = files(), edit = await build([7, 16], [7, 6], choice("wood-stairs", { width: 3 }));
    expect(heights(7, 10)).toEqual([48, 48, 32, 32]);
    expect(heights(7, 12)).toEqual([16, 16, 0, 0]);
    expect([blocked(6, 10), blocked(8, 10), blocked(5, 10), blocked(9, 10)]).toEqual([0, 0, 1, 1]);
    const built = files();
    edit.undo();
    expect(differs(before)).toEqual([]);
    expect(project.mapSpanOriginals).toBeUndefined();
    edit.redo();
    expect(differs(built)).toEqual([]);
    await expect(lowerGround(project, await scene(), rect(3, 3, 12, 10))).rejects.toThrow("under a staircase");
    const gone = await eraseSpans(project, await scene(), [tile(7, 11)]);
    expect(gone.stroke.count).toBe(1);
    expect(heights(7, 12)).toEqual([0, 0, 0, 0]);
    expect(blocked(7, 10)).toBe(1);
    // The painted hill still comes off whole.
    await lowerGround(project, await scene(), rect(0, 0, 31, 31));
    expect(project.mapElevationOriginals).toBeUndefined();
  });

  it("gives a high bridge a surface of its own and leaves the ground below as it was", async () => {
    await hills([3, 3, 12, 10], [19, 3, 28, 10]);
    expect(chunk().placements).toBe(2);
    const ground = (z: number) => chunk().files[1].slice(4 + (z * 32 + 13) * 8, 4 + (z * 32 + 19) * 8), below = ground(5);
    const edit = await build([9, 5], [22, 5], choice("plank-bridge"));
    expect(chunk()).toMatchObject({ signature: "GC", placements: 3 });
    expect(ground(5)).toEqual(below);
    expect([heights(15, 5, 1), heights(15, 5, 2)]).toEqual([Array(4).fill(0), Array(4).fill(48)]);
    expect([blocked(15, 5, 1), blocked(15, 5, 2), heights(15, 8, 2)[0]]).toEqual([0, 0, 0]);
    // A second bridge shares the surface; it goes with the last of them.
    await build([9, 8], [22, 8], choice("boardwalk", { width: 1 }));
    await eraseSpans(project, await scene(), [tile(15, 5)]);
    expect([chunk().placements, heights(15, 5, 2)[0], heights(15, 8, 2)[0]]).toEqual([3, 0, 48]);
    await eraseSpans(project, await scene(), [tile(15, 8)]);
    expect(chunk()).toMatchObject({ signature: "WB", placements: 2 });
    expect(edit.stroke.count).toBe(1);
  });

  it("puts low bridges in the ground's place, and keeps other brushes off them", async () => {
    await hills();
    await build([6, 12], [16, 12], choice("road-bridge", { rise: 1, width: 3 }));
    expect(chunk().placements).toBe(2);
    expect(heights(11, 12)).toEqual(Array(4).fill(16));
    const built = files();
    expect((await strokeMapPaths(project, await scene(), rect(10, 11, 12, 13), { material: "dirt", border: "wavy", details: false })).count).toBe(0);
    expect((await paintMapGrass(project, await scene(), rect(10, 11, 12, 13), "regular")).count).toBe(0);
    expect((await raiseGround(project, await scene(), rect(9, 11, 12, 13), { style: "rock", rise: 1 })).stroke.count).toBe(0);
    await expect(build([11, 5], [11, 20], choice("plank-bridge", { rise: 1 }))).rejects.toThrow("another staircase or bridge");
    expect(differs(built)).toEqual([]);
  });

  it("updates every season's map, and never runs into the game's own bridges", async () => {
    const before = files(), maps = [64, 65, 194, 195], shapes = maps.map(id => terrainModelLayout(chunk(id).files[0]).shapes.map(({ list }) => list));
    await expect(build([27, 5], [43, 5], choice("road-bridge"), ICIRRUS, [5, 6])).rejects.toThrow("another staircase or bridge");
    expect(differs(before)).toEqual([]);
    // A pond and its banks lie below this one; Surf still works there.
    const edit = await build([26, 8], [26, 22], choice("plank-bridge"), ICIRRUS, [5, 6]);
    expect(edit.stroke.maps.map(({ id }) => id).sort((a, b) => a - b)).toEqual([maps[0], maps[2]]);
    expect(edit.stroke.maps.every(({ before, after }) => Buffer.compare(readGen5MapBin(before).files[1].slice(4 + 15 * 256, 4 + 17 * 256), readGen5MapBin(after).files[1].slice(4 + 15 * 256, 4 + 17 * 256)) === 0)).toBe(true);
    await eraseSpans(project, await scene(ICIRRUS), [tile(26, 15, [5, 6])]);
    expect(project.mapSpanOriginals).toBeUndefined();
    maps.forEach((id, i) => expect(shapes[i].every((list, k) => Buffer.compare(list, terrainModelLayout(chunk(id).files[0]).shapes[k].list) === 0)).toBe(true));
  });

  it("splits a bridge where one map ends and the next begins", async () => {
    await hills();
    await clearMapChunks(project, await scene(), [tile(0, 32)], "lawn", { height: 0 });
    const before = files(), edit = await build([10, 26], [10, 38], choice("rail-bridge", { rise: 2 }));
    const drawn = edit.stroke.maps.map(({ after }) => terrainModelLayout(readGen5MapBin(after).files[0]).shapes.filter(({ name }) => name.startsWith("b1_")).length);
    expect(drawn).toHaveLength(2);
    expect(drawn.every(Boolean)).toBe(true);
    edit.undo();
    expect(differs(before)).toEqual([]);
  });
});
