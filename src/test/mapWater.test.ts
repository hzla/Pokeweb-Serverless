import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { gen5HeightAt } from "../pokeweb/gen5MapHeightGeneration";
import { readGen5MapBin } from "../pokeweb/gen5MapImportFormats";
import { decodeTexture, invalidateMap3dAssets, loadMap3dZone, readNitroResources, type Map3dTile } from "../pokeweb/map3dModel";
import { nativeFaces } from "../pokeweb/mapBrushGeometry";
import { permission } from "../pokeweb/mapBrushStroke";
import { eraseNativeArt } from "../pokeweb/mapNativeErase";
import { coverRects, cutGround, fillWaterOutline, readPlacedWater, redoMapWater, shoreGround, strokeMapWater, undoMapWater, waterRole, waterShapes, type WaterAt, type WaterStyle, type WaterTile } from "../pokeweb/mapWater";
import { SHORE_TEXTURES, bankName, bareShore, isGrassTone, shoreBank } from "../pokeweb/mapWaterShores";
import { strokeOutline } from "../ui/map3dTileTool";
import { WATER_KINDS_FOR, usableWaterStyle } from "../pokeweb/mapWaterCatalog";
import { loadMatrixEditorData } from "../pokeweb/matrixModel";
import { romFixtureExists } from "./romFixtures";

/** Water drawn as text: `W` is water; roles come back the same way. */
const waterAt = (rows: string[], style: Omit<WaterTile, "ground">): WaterAt => (x, z) => rows[z]?.[x] === "W" ? { ...style, ground: 0 } : undefined;
const ROLE_LETTERS = { shallow: "p", marsh: "m", surf: "S", edge: "e", corner: "k" } as const;
const roles = (rows: string[], style: Omit<WaterTile, "ground">) => rows.map((row, z) => [...row].map((_, x) => {
  const role = waterRole(waterAt(rows, style), x, z);
  return role ? ROLE_LETTERS[role] : ".";
}).join(""));

describe("water brush", () => {
  it("only offers the waters each edge has, and always digs a pond", () => {
    expect(usableWaterStyle({ border: "puddle", kind: "deep", sky: false })).toEqual({ border: "puddle", kind: "shallow", sky: false });
    expect(usableWaterStyle({ border: "cliff", kind: "shallow", sky: false })).toEqual({ border: "cliff", kind: "deep", sky: true });
    for (const [border, kinds] of Object.entries(WATER_KINDS_FOR)) for (const kind of kinds) expect(usableWaterStyle({ border, kind, sky: true } as WaterStyle).kind).toBe(kind);
  });

  it("rings a pond with tiles you get on and off, blocking its corners and points of land", () => {
    expect(roles(["WWWW..", "WWWW..", "WWWWWW", "WWWWWW", "WWWWWW"], { border: "cliff", kind: "deep", sky: true })).toEqual([
      "keek..",
      "eSSe..",
      "eSSkek",
      "eSSSSe",
      "keeeek",
    ]);
    // Too narrow to surf on: the whole pond just blocks.
    expect(roles(["WW", "WW"], { border: "cliff", kind: "deep", sky: true })).toEqual(["kk", "kk"]);
  });

  it("keeps a wadeable rim around deep water at a grass edge", () => {
    expect(roles(Array(5).fill("WWWWW") as string[], { border: "grass", kind: "deep", sky: true })).toEqual(["mmmmm", "mkekm", "meSem", "mkekm", "mmmmm"]);
    expect(roles(Array(4).fill("WWWW") as string[], { border: "grass", kind: "deep", sky: true })).toEqual(Array(4).fill("mmmm"));
    expect(roles(["WW"], { border: "grass", kind: "shallow", sky: true })).toEqual(["pp"]);
  });

  it("follows the outline with edges, outer corners and points of land", () => {
    const water = (land: [number, number][]) => (dx: number, dz: number) => !land.some(([x, z]) => x === dx && z === dz);
    const kinds = (land: [number, number][]) => waterShapes(water(land)).map(({ shape }) => `${shape.kind}:${shape.x},${shape.z}`);
    expect(kinds([])).toEqual(["fill:0,0"]);
    expect(kinds([[0, -1], [-1, -1], [1, -1]])).toEqual(["edge:0,-1"]);
    expect(kinds([[0, -1], [-1, 0], [-1, -1], [1, -1], [-1, 1]])).toEqual(["outer:-1,-1"]);
    expect(kinds([[-1, -1]])).toEqual(["inner:-1,-1"]);
    // A tile one wide has an edge on each side, half a tile each.
    expect(kinds([[-1, 0], [1, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]])).toEqual(["edge:-1,0", "edge:1,0"]);
    // Alone, four corners.
    expect(kinds([[-1, 0], [1, 0], [0, -1], [0, 1]])).toEqual(["outer:-1,-1", "outer:1,-1", "outer:-1,1", "outer:1,1"]);
  });

  it("leaves ground under the shore, and under a pond only up to a bare lip", () => {
    const land = (open: [number, number][]) => (dx: number, dz: number) => !open.some(([x, z]) => x === dx && z === dz);
    const area = (polygon: [number, number][]) => Math.abs(polygon.reduce((sum, [x, z], i) => { const [nx, nz] = polygon[(i + 1) % polygon.length]; return sum + x * nz - nx * z; }, 0)) / 2;
    const total = (tile: WaterTile, open: [number, number][]) => shoreGround(tile, land(open), 16, 16).reduce((sum, polygon) => sum + area(polygon), 0);
    const puddle: WaterTile = { border: "puddle", kind: "shallow", sky: true, ground: 0 }, pond: WaterTile = { border: "cliff", kind: "deep", sky: true, ground: 0 };
    const north: [number, number][] = [[0, -1], [-1, -1], [1, -1]], corner: [number, number][] = [...north, [-1, 0], [-1, 1]];
    expect(total(puddle, [])).toBe(0);
    expect(total(puddle, north)).toBeCloseTo(5.3125 * 16);
    expect(total(puddle, corner)).toBeCloseTo(16 * 16 - 10.6875 * 10.6875);
    expect(total({ ...puddle, border: "grass" }, corner)).toBeCloseTo(16 * 16 - 11 * 11 / 2);
    expect(total(puddle, [[-1, -1]])).toBeCloseTo(5.3125 * 5.3125);
    expect(total(pond, north)).toBe(0);
    expect(total({ ...pond, bank: "road|road_pl" }, north)).toBeCloseTo(3 * 16);
  });

  it("tells grass from bare ground", () => {
    expect(isGrassTone([155, 226, 136])).toBe(true);
    for (const tone of [[200, 120, 95], [130, 125, 115], [225, 200, 140], [235, 243, 247]] as [number, number, number][]) expect(isGrassTone(tone)).toBe(false);
    expect(`p1_${bankName("out57_michi2|out57_michi2_pl")}`.length).toBeLessThanOrEqual(16);
  });

  it("outlines a stroke around its tiles, not between them", () => {
    const tile = (x: number, z: number) => ({ x, z, width: 1, depth: 1 });
    const bars = (cells: Parameters<typeof strokeOutline>[0]) => strokeOutline(cells, 2).outline.length / 18;
    expect(bars([tile(0, 0)])).toBe(4);
    expect(bars([tile(0, 0), tile(1, 0)])).toBe(6);
    expect(bars([{ x: 0, z: 0, width: 2, depth: 2 }, { x: 2, z: 0, width: 2, depth: 2 }])).toBe(8);
  });

  it("covers an area with few rectangles", () => {
    const cells: [number, number][] = [];
    for (let z = 0; z < 6; z++) for (let x = 0; x < (z < 3 ? 4 : 8); x++) cells.push([x, z]);
    expect(coverRects(cells)).toEqual([{ x0: 0, x1: 4, z0: 0, z1: 3 }, { x0: 0, x1: 8, z0: 3, z1: 6 }]);
  });

  it("fills a drawn outline, across chunks and with a small gap, but not an open line", () => {
    const tile = (x: number, z: number): Map3dTile => ({ matrixX: Math.floor(x / 32), matrixY: Math.floor(z / 32), tileX: x & 31, tileY: z & 31 });
    const loop: [number, number][] = [];
    for (let x = 29; x < 35; x++) loop.push([x, 4]);
    for (let z = 5; z < 9; z++) loop.push([34, z]);
    for (let x = 33; x >= 29; x--) loop.push([x, 8]);
    for (let z = 7; z > 4; z--) loop.push([29, z]);
    const keys = (tiles: Map3dTile[]) => new Set(tiles.map(t => `${t.matrixX * 32 + t.tileX},${t.matrixY * 32 + t.tileY}`));
    expect(keys(fillWaterOutline(loop.map(([x, z]) => tile(x, z)))).size).toBe(6 * 5);
    expect(keys(fillWaterOutline(loop.slice(0, -1).map(([x, z]) => tile(x, z)))).size).toBe(6 * 5);
    expect(fillWaterOutline(loop.slice(0, 10).map(([x, z]) => tile(x, z)))).toHaveLength(10);
  });
});

const romPath = resolve(process.cwd(), "../cleanwhite2.nds");

describe.skipIf(!romFixtureExists(romPath))("water brush on White 2", () => {
  // Lentimas Town's runway: level, open, and drawn by one chunk for every season.
  const ZONE = 458, X = 19, Z = 9;
  const load = async () => {
    const bytes = new Uint8Array(readFileSync(romPath));
    const project = await loadProjectFromRomBytes(bytes, "white2.nds", { selectedNarcs: ["headers", "maps", "matrix", "overworlds", "encounters"] });
    project.originalRomBytes = bytes;
    await loadMatrixEditorData(project, { seasons: true });
    const scene = () => { invalidateMap3dAssets(); return loadMap3dZone(project, ZONE, { season: "spring" }); };
    return { project, scene, id: (await scene()).chunks.find(c => c.matrixX === X && c.matrixY === Z)!.chunkId };
  };
  const rect = (x0: number, z0: number, x1: number, z1: number): Map3dTile[] =>
    Array.from({ length: (x1 - x0 + 1) * (z1 - z0 + 1) }, (_, i) => ({ matrixX: X, matrixY: Z, tileX: x0 + i % (x1 - x0 + 1), tileY: z0 + Math.floor(i / (x1 - x0 + 1)) }));
  const center = (index: number) => [(index % 32 - 15.5) * 16, (Math.floor(index / 32) - 15.5) * 16];

  it("reopens the walking surface and allows repainting when a pond has no saved originals", async () => {
    const { project, scene, id } = await load();
    const files = () => readGen5MapBin(project.narcs.maps!.rawFiles[id]).files;
    const tiles = rect(3, 19, 8, 24), center = 21 * 32 + 5;
    const height = () => gen5HeightAt(files()[1], center, 0.5, 0.5, "BW2");
    const before = height();
    const paint = async () => strokeMapWater(project, await scene(), tiles, { border: "cliff", kind: "deep", sky: true });
    expect((await paint()).count).toBe(36);
    project.mapWaterOriginals = undefined;
    const erase = await strokeMapWater(project, await scene(), tiles, undefined);
    expect(erase.count).toBe(36);
    expect(permission(files()[1], center)).toEqual({ tileClass: 0, flags: 0 });
    expect(height()).toBeCloseTo(before, 2);
    undoMapWater(project, erase);
    expect(readPlacedWater(files()[0]).size).toBe(36);
    redoMapWater(project, erase);
    expect(readPlacedWater(files()[0]).size).toBe(0);
    expect((await paint()).count).toBe(36);
  });

  it("digs a pond, sinks its tiles, and puts the ground back exactly when erased", async () => {
    const { project, scene, id } = await load();
    const original = project.narcs.maps!.rawFiles[id].slice(), before = readGen5MapBin(original).files;
    const stroke = await strokeMapWater(project, await scene(), rect(3, 19, 8, 24), { border: "cliff", kind: "deep", sky: true });
    expect(stroke).toMatchObject({ count: 36, skipped: 0, surf: 16, noEncounters: true });
    const files = readGen5MapBin(project.narcs.maps!.rawFiles[id]).files;
    expect(permission(files[1], 21 * 32 + 5)).toEqual({ tileClass: 61, flags: 0x56 });
    expect(permission(files[1], 19 * 32 + 5)).toEqual({ tileClass: 65, flags: 0xc3 });
    expect(permission(files[1], 19 * 32 + 3)).toEqual({ tileClass: 18, flags: 0xc1 });
    const height = (per: Uint8Array) => gen5HeightAt(per, 21 * 32 + 5, 0.5, 0.5, "BW2") * 16;
    expect(height(files[1])).toBeCloseTo(height(before[1]) - 8, 1);
    // Dug in the runway, so the bank is the bare one in the runway's colour, with one palette for the whole pond.
    const banks = new Set(Object.values(project.mapWaterOriginals![id].tiles).map(tile => tile.bank));
    expect(banks.size).toBe(1);
    const bank = `p1_${bankName([...banks][0]!)}`, names = ["ike01", "gake1_1", "p1_gake1_1", bank, "shore01", "mizu_sita2"];
    expect(new Set(nativeFaces(files[0], names, "test").map(part => part.record.name))).toEqual(new Set(["ike01", bank, "shore01", "mizu_sita2"]));
    // Redo and undo go through the same bytes.
    const painted = project.narcs.maps!.rawFiles[id].slice();
    undoMapWater(project, stroke);
    expect(project.narcs.maps!.rawFiles[id]).toEqual(original);
    expect(project.mapWaterOriginals?.[id]).toBeUndefined();
    redoMapWater(project, stroke);
    expect(project.narcs.maps!.rawFiles[id]).toEqual(painted);
    // Erasing half keeps the rest; erasing the rest restores the collision and every native display list.
    await strokeMapWater(project, await scene(), rect(3, 19, 5, 24), undefined);
    expect(readPlacedWater(readGen5MapBin(project.narcs.maps!.rawFiles[id]).files[0]).size).toBe(18);
    const erased = await strokeMapWater(project, await scene(), rect(0, 0, 31, 31), undefined);
    expect(erased.count).toBe(18);
    const after = readGen5MapBin(project.narcs.maps!.rawFiles[id]).files;
    expect(after[1]).toEqual(before[1]);
    const all = [...new Set(nativeFaces(before[0], names.concat("michi01a", "michi01b", "grass01ax", "_soil"), "test").map(part => part.record.name))];
    expect(nativeFaces(after[0], all, "test").map(part => part.faces.length)).toEqual(nativeFaces(before[0], all, "test").map(part => part.faces.length));
    expect(project.mapWaterOriginals?.[id]).toBeUndefined();
  }, 60_000);

  it("keeps a wadeable marsh around deep water, and lays water on the ground without a hole", async () => {
    const { project, scene, id } = await load();
    const deep = await strokeMapWater(project, await scene(), rect(3, 19, 11, 27), { border: "grass", kind: "deep", sky: true });
    expect(deep).toMatchObject({ count: 81, surf: 25 });
    const per = readGen5MapBin(project.narcs.maps!.rawFiles[id]).files[1];
    expect([19, 20, 21, 23].map(z => permission(per, z * 32 + 7).tileClass)).toEqual([28, 65, 61, 61]);
    const flat = await load();
    const ground = readGen5MapBin(flat.project.narcs.maps!.rawFiles[flat.id].slice()).files[0];
    await strokeMapWater(flat.project, await flat.scene(), rect(4, 20, 6, 22), { border: "puddle", kind: "shallow", sky: false });
    const painted = readGen5MapBin(flat.project.narcs.maps!.rawFiles[flat.id]).files;
    expect(flat.project.mapWaterOriginals?.[flat.id].ground).toEqual({});
    expect(permission(painted[1], 21 * 32 + 5)).toEqual({ tileClass: 20, flags: 0x40 });
    expect(cutGround(ground, [], []).file).toBe(ground);
  }, 60_000);

  it("puts the right ground back after another tool changed the terrain", () => {
    const maps = new NARC(new NintendoDSRom(new Uint8Array(readFileSync(romPath)), { fileData: "view" }).getFileByName("a/0/0/8")).files;
    // Mistralton's runway has a fence beside level ground.
    const model = readGen5MapBin(maps[57]).files[0], hole = [{ x: 10, z: 12, ground: 0 }, { x: 11, z: 12, ground: 0 }];
    const cut = cutGround(model, [], hole);
    const covered = (file: Uint8Array, index: number) => {
      const [x, z] = center(index);
      return nativeFaces(file, ["michi01a", "michi02a", "michi02b", "michi01b", "_soil", "grass01ax"], "test").flatMap(part => part.faces).some(face => {
        const xs = face.map(v => v.position[0]), zs = face.map(v => v.position[2]);
        return face.every(v => Math.abs(v.position[1]) < 1) && Math.min(...xs) < x && Math.max(...xs) > x && Math.min(...zs) < z && Math.max(...zs) > z;
      });
    };
    expect(covered(model, 12 * 32 + 10)).toBe(true);
    expect(covered(cut.file, 12 * 32 + 10)).toBe(false);
    const fenceless = eraseNativeArt(cut.file, new Set(Array.from({ length: 1024 }, (_, i) => i))).file;
    expect(fenceless).not.toBe(cut.file);
    const restored = cutGround(fenceless, hole, [], cut.shapes);
    expect(covered(restored.file, 12 * 32 + 10)).toBe(true);
    expect(nativeFaces(restored.file, ["fence_01"], "test").flatMap(part => part.faces)).toEqual(nativeFaces(fenceless, ["fence_01"], "test").flatMap(part => part.faces));
  });
});

describe.skipIf(!romFixtureExists(romPath))("water shore textures on White 2", () => {
  const packs = () => new NARC(new NintendoDSRom(new Uint8Array(readFileSync(romPath)), { fileData: "view" }).getFileByName("a/0/1/4")).files;
  const sky: [number, number, number] = [170, 215, 250];
  const pixels = (bank: ReturnType<typeof readNitroResources>, name: string) =>
    decodeTexture(bank.textures.find(entry => entry.name === name)!, bank.palettes.find(entry => entry.name === `${name}_pl`))!.rgba;

  it("keeps the game's border on grass and clears only the plain grass around it", () => {
    const files = packs();
    for (const [pack, source, shades] of [[10, "mizutama01", [[123, 214, 123], [123, 198, 123]]], [42, "sp_o11m", [[107, 198, 107], [82, 173, 115]]], [42, "sp_o11m2", [[107, 198, 107], [82, 173, 115]]]] as const) {
      const bank = readNitroResources(files[pack]!), before = pixels(bank, source), after = pixels(shoreBank(bank, source, sky), SHORE_TEXTURES[source]);
      let kept = 0, cleared = 0;
      for (let i = 0; i < before.length; i += 4) {
        const [r, g, b, alpha] = before.subarray(i, i + 4), near = (c: number, d: number) => Math.abs(c - d) <= 9;
        if (alpha < 255) continue;
        if (shades.some(shade => near(shade[0], r) && near(shade[1], g) && near(shade[2], b))) {
          kept++;
          expect([after[i + 3], near(after[i], r), near(after[i + 1], g), near(after[i + 2], b)], source).toEqual([255, true, true, true]);
        } else if (g > r && g - b > 40) { cleared++; expect(after[i + 3], source).toBe(0); }
        else expect(after[i + 3], source).toBe(255);
      }
      expect(kept).toBeGreaterThan(5);
      expect(cleared).toBeGreaterThan(20);
    }
  });

  it("leaves no green on bare ground", () => {
    const files = packs();
    for (const [pack, source] of [[10, "mizutama01"], [42, "sp_o11m"], [42, "sp_o11m2"]] as const) {
      const after = pixels(shoreBank(readNitroResources(files[pack]!), source, sky, { bare: true }), bareShore(SHORE_TEXTURES[source]));
      for (let i = 0; i < after.length; i += 4) if (after[i + 3]) expect(after[i + 1] - after[i + 2], source).toBeLessThanOrEqual(9);
    }
  });
});
