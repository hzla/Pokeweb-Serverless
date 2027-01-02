import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { readGen5MapBin } from "../pokeweb/gen5MapImportFormats";
import { invalidateMap3dAssets, loadMap3dZone, type Map3dTile } from "../pokeweb/map3dModel";
import type { BrushVertex } from "../pokeweb/mapBrushGeometry";
import { clearMapChunks } from "../pokeweb/mapBlank";
import { permission } from "../pokeweb/mapBrushStroke";
import { lowerGround, raiseGround, readRaisedTiles, writeWalkingHeight, type ElevationChoice } from "../pokeweb/mapElevation";
import { ELEVATION_STYLES } from "../pokeweb/mapElevationCatalog";
import { drawElevation, elevationReader, type GroundAt, type RaisedTile } from "../pokeweb/mapElevationShape";
import { terrainModelLayout } from "../pokeweb/mapGrassGeometry";
import { readPlacedPaths, strokeMapPaths } from "../pokeweb/mapPaths";
import { cornerHeights } from "../pokeweb/mapTrees";
import type { ProjectState } from "../pokeweb/projectStore";
import { romFixtureExists } from "./romFixtures";

const romPath = resolve(process.cwd(), "../cleanwhite2.nds");

describe("elevation shapes", () => {
  const draw = (rows: string[], tile: RaisedTile, ground = 0, sea = false) => {
    const at: GroundAt = (x, z) => ({ height: ground, sea, raised: rows[z - 8]?.[x - 8] === "#" ? tile : undefined });
    const tiles = new Map(Array.from({ length: 1024 }, (_, i) => i).filter(i => at(i % 32, i >> 5)!.raised).map(i => [i, tile])), faces: { material: string; face: BrushVertex[] }[] = [];
    drawElevation(tiles, elevationReader(at), (material, _, face) => faces.push({ material, face }));
    return faces;
  };
  const points = (faces: ReturnType<typeof draw>, material: string) => new Set(faces.filter(entry => entry.material === material).flatMap(({ face }) => face.map(v => v.position.join())));

  it("builds the game's own cliff: a rim 8 units wide and 4 deep, and a face down to the ground", () => {
    const faces = draw(["####", "####", "####", "####"], { level: 16, style: "rock", top: "lawn", sea: false });
    // Tiles 8 to 11 span -128 to -64; along the south edge the ground is at -64.
    expect(points(faces, "rimGrass")).toContain("-112,16,-80");
    expect(points(faces, "rimGrass")).toContain("-112,12,-72");
    expect(points(faces, "face")).toContain("-112,0,-64");
    // Outer corners are cut off as on the game's cliffs.
    expect(points(faces, "face")).toContain("-124,0,-68");
    expect(points(faces, "face")).not.toContain("-128,0,-64");
    expect(new Set(faces.filter(entry => entry.material === "ground").flatMap(({ face }) => face.map(v => v.position[1])))).toEqual(new Set([16]));
  });

  it("puts a wall between rim and foot where the cliff is tall, and foam at the sea", () => {
    const tall = draw(["####", "####", "####", "####"], { level: 80, style: "rock", top: "lawn", sea: false });
    const wall = tall.filter(entry => entry.material === "wall").flatMap(({ face }) => face.map(v => v.position[1]));
    expect([Math.min(...wall), Math.max(...wall)]).toEqual([16, 76]);
    const island = draw(["######", "######", "######", "######", "######", "######"], { level: 0, style: "rock", top: "lawn", sea: true }, -24, true);
    expect(island.some(entry => entry.material === "foam")).toBe(true);
    // The outermost tile is the foam's, so the cliff starts one tile in.
    expect(Math.min(...island.filter(entry => entry.material === "face").flatMap(({ face }) => face.map(v => v.position[0])))).toBe(-112);
  });
});

describe("shading of grass slopes", () => {
  it("lights shared points the same from every side, as the game does", () => {
    const tile: RaisedTile = { level: 16, style: "slope", top: "lawn", sea: false }, tiles = new Map<number, RaisedTile>();
    // An L, for both kinds of corner.
    for (let z = 5; z < 15; z++) for (let x = 5; x < 15; x++) if (x < 10 || z < 10) tiles.set(z * 32 + x, tile);
    let faces = 0;
    const lit = new Map<string, Set<number>>(), n = (value: number) => ((value & 1023) << 22 >> 22) / 511;
    drawElevation(tiles, elevationReader((x, z) => ({ raised: tiles.get(z * 32 + x), height: 0, sea: false })), (material, _, face) => {
      if (material !== "slope") return;
      faces++;
      for (const { position: [x, y, z], normal } of face) { const key = `${x},${Math.round(y)},${z}`; lit.set(key, (lit.get(key) ?? new Set()).add(normal!)); }
    });
    // Six straight stretches of one face each, joined at six corners: long faces have no points along the way.
    expect(faces).toBeLessThanOrEqual(6 + 5 * 2 + 2);
    expect([...lit.values()].every(normals => normals.size === 1)).toBe(true);
    // Corners lean to both sides alike.
    const at = (x: number, y: number, z: number) => { const [normal] = lit.get(`${(x - 16) * 16},${y},${(z - 16) * 16}`)!; return [n(normal), n(normal >> 10), n(normal >> 20)]; };
    expect(at(5, 0, 6)[0]).toBeLessThan(-0.1);
    expect(at(5, 0, 6)[1]).toBeGreaterThan(0.9);
    const corner = at(6, 16, 6);
    expect(corner[0]).toBeLessThan(-0.05);
    expect(corner[0]).toBeCloseTo(corner[2], 2);
  });
});

describe.skipIf(!romFixtureExists(romPath))("elevation brush on White 2", { timeout: 180_000 }, () => {
  let rom: Uint8Array | undefined, project: ProjectState;
  beforeEach(async () => { project = await loadProjectFromRomBytes(rom ??= new Uint8Array(readFileSync(romPath)), "white2.nds"); });
  const LAWN = 385, SEA = 463;
  const scene = async (zone = LAWN) => { invalidateMap3dAssets(); return loadMap3dZone(project, zone, { season: "spring" }); };
  const rect = (x0: number, z0: number, x1: number, z1: number, [matrixX, matrixY] = [0, 0]) => Array.from({ length: (x1 - x0 + 1) * (z1 - z0 + 1) }, (_, i): Map3dTile => ({ matrixX, matrixY, tileX: x0 + i % (x1 - x0 + 1), tileY: z0 + Math.floor(i / (x1 - x0 + 1)) }));
  const files = () => project.narcs.maps!.rawFiles.map(file => file.slice());
  const differs = (expected: Uint8Array[]) => project.narcs.maps!.rawFiles.flatMap((file, id) => Buffer.compare(file, expected[id]) ? [id] : []);
  const chunk = (id = 554) => readGen5MapBin(project.narcs.maps!.rawFiles[id]).files;
  const heights = (x: number, z: number, id = 554) => cornerHeights(chunk(id)[1], z * 32 + x, "BW2").map(Math.round);
  const blank = async () => clearMapChunks(project, await scene(), rect(0, 0, 0, 0), "lawn", { height: 0 });
  const raise = async (tiles: Map3dTile[], choice: ElevationChoice, zone = LAWN) => raiseGround(project, await scene(zone), tiles, choice);

  it("raises ground in every style, and puts everything back", async () => {
    await blank();
    const before = files(), natives = terrainModelLayout(chunk()[0]).shapes.map(({ list }) => list), collision = chunk()[1];
    for (const style of ELEVATION_STYLES) for (const rise of [1, 3]) {
      const edit = await raise(rect(8, 8, 20, 20), { style, rise });
      expect(edit.stroke.count, style).toBe(169);
      expect(heights(14, 14), style).toEqual(Array(4).fill(rise * 16));
      expect(permission(chunk()[1], 14 * 32 + 14).flags & 1).toBe(0);
      // Cliffs block the way; slopes don't.
      expect(permission(chunk()[1], 8 * 32 + 14).flags & 1, style).toBe(style === "slope" ? 0 : 1);
      const after = files();
      edit.undo();
      expect(differs(before), style).toEqual([]);
      edit.redo();
      expect(differs(after), style).toEqual([]);
      expect((await lowerGround(project, await scene(), rect(0, 0, 31, 31))).stroke.count).toBe(169);
      expect(terrainModelLayout(chunk()[0]).shapes.slice(0, natives.length).map(({ list }) => list)).toEqual(natives);
      expect(chunk()[1].slice(0, collision.length)).toEqual(collision);
      expect(project.mapElevationOriginals).toBeUndefined();
      project.narcs.maps!.rawFiles[554] = before[554].slice();
    }
  });

  it("makes slopes the player can walk, corners included", async () => {
    await blank();
    await raise(rect(8, 8, 15, 15), { style: "slope", rise: 2 });
    expect(heights(11, 8)).toEqual([0, 0, 16, 16]);
    expect(heights(11, 9)).toEqual([16, 16, 32, 32]);
    expect(heights(8, 8)).toEqual([0, 0, 0, 16]);
    expect(heights(15, 15)).toEqual([16, 0, 0, 0]);
    // Every fold the game can store reads back as it was written.
    for (const corners of [[0, 16, 16, 16], [16, 0, 16, 16], [16, 16, 0, 16], [16, 16, 16, 0], [16, 0, 0, 0], [0, 16, 0, 0], [0, 0, 16, 0], [0, 0, 0, 16]]) {
      const file = writeWalkingHeight(chunk()[1].slice(), 200, corners);
      expect(cornerHeights(file, 200, "BW2").map(height => Math.round(height) + 0)).toEqual(corners);
    }
  });

  it("stacks levels, leaves higher ground alone and refuses what is too narrow", async () => {
    await blank();
    await raise(rect(4, 4, 20, 20), { style: "rock", rise: 1 });
    await raise(rect(8, 8, 14, 14), { style: "rock", rise: 2 });
    expect([heights(6, 6)[0], heights(11, 11)[0]]).toEqual([16, 48]);
    const over = await raise(rect(2, 2, 22, 22), { style: "rock", rise: 1 });
    expect(over.stroke.skipReasons).toContainEqual({ reason: "already-high", count: 49 });
    expect(heights(11, 11)[0]).toBe(48);
    const thin = await raise(rect(25, 4, 25, 12), { style: "rock", rise: 1 });
    expect(thin.stroke.count).toBe(0);
    expect(thin.stroke.skipReasons).toEqual([{ reason: "too-narrow", count: 9 }]);
    const steps = await raise(rect(4, 24, 14, 30), { style: "rock", rise: 3, stepped: true });
    expect(steps.stroke.count).toBe(77);
    expect([24, 25, 26, 27].map(z => readRaisedTiles(chunk()[0]).get(z * 32 + 9)!.level)).toEqual([16, 32, 48, 48]);
  });

  it("stands islands in the sea with foam around them, and gives the sea back", async () => {
    const before = files(), island = await raise(rect(6, 6, 14, 12, [25, 6]), { style: "rock", rise: 1 }, SEA);
    expect(island.stroke.count).toBe(63);
    // The sea lies at -88 and the first level is 24 above it.
    expect(heights(10, 9, 351)[0]).toBe(-64);
    expect(heights(6, 9, 351)[0]).toBe(-88);
    expect(terrainModelLayout(chunk(351)[0]).shapes.map(({ name }) => name)).toContain("e1_sea_gake02");
    island.undo();
    expect(differs(before)).toEqual([]);
  });

  it("takes painted paths up and down with the ground", async () => {
    await blank();
    const path = rect(10, 10, 12, 16), before = await strokeMapPaths(project, await scene(), path, { material: "dirt", border: "wavy", details: false });
    expect(before.count).toBe(21);
    const flat = files(), edit = await raise(rect(6, 6, 18, 20), { style: "rock", rise: 2 });
    expect(readPlacedPaths(chunk()[0]).size).toBe(21);
    expect(heights(11, 12)[0]).toBe(32);
    const down = await lowerGround(project, await scene(), rect(6, 6, 18, 20));
    expect(readPlacedPaths(chunk()[0]).size).toBe(21);
    expect(heights(11, 12)[0]).toBe(0);
    down.undo(); edit.undo();
    expect(differs(flat)).toEqual([]);
  });
});
