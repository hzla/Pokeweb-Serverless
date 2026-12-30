import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { writeU16 } from "../nds/binary";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { readGen5MapBin } from "../pokeweb/gen5MapImportFormats";
import { nativeFaces, type BrushVertex } from "../pokeweb/mapBrushGeometry";
import { permission } from "../pokeweb/mapBrushStroke";
import { MAP_FENCE_TYPES } from "../pokeweb/mapFences";
import { cutBarrierFaces, cutFenceFaces, cutFenceShadows, cutRect, eraseNativeArt, isNativeFenceMaterial, nativeLedgesAt, nativeTreeAt, restoreNativeTiles } from "../pokeweb/mapNativeErase";
import { romFixtureExists } from "./romFixtures";

const texcoord = (u: number, v: number) => (((u * 16) & 0xffff) | (((v * 16) & 0xffff) << 16)) >>> 0;
/** A flat quad in the ground plane, its texture repeating once per 16 units. */
const quad = (x0: number, z0: number, x1: number, z1: number, y = 2): BrushVertex[] =>
  [[x0, z0], [x1, z0], [x1, z1], [x0, z1]].map(([x, z]) => ({ position: [x, y, z] as const, texcoord: texcoord(x, z), normal: 0x1ff << 10 }));
const u = (vertex: BrushVertex) => ((vertex.texcoord! << 16) >> 16) / 16;

describe("native art erasing", () => {
  it("cuts a tile out of a long face and keeps the rest with interpolated texture coordinates", () => {
    const pieces = cutRect(quad(0, 0, 64, 16), { x0: 16, x1: 32, z0: 0, z1: 16 });
    expect(pieces).toHaveLength(2);
    const spans = pieces.map(face => [Math.min(...face.map(v => v.position[0])), Math.max(...face.map(v => v.position[0]))]).sort((a, b) => a[0] - b[0]);
    expect(spans).toEqual([[0, 16], [32, 64]]);
    for (const face of pieces) for (const vertex of face) {
      expect(u(vertex)).toBe(vertex.position[0]);
      expect(vertex.normal).toBe(0x1ff << 10);
    }
  });

  it("cuts a hole from the middle of a rectangle and removes faces inside it", () => {
    const pieces = cutRect(quad(0, 0, 48, 48), { x0: 16, x1: 32, z0: 16, z1: 32 });
    const area = pieces.reduce((total, face) => {
      const b = [Math.min(...face.map(v => v.position[0])), Math.max(...face.map(v => v.position[0])), Math.min(...face.map(v => v.position[2])), Math.max(...face.map(v => v.position[2]))];
      return total + (b[1] - b[0]) * (b[3] - b[2]);
    }, 0);
    expect(area).toBe(48 * 48 - 16 * 16);
    expect(cutRect(quad(16, 16, 32, 32), { x0: 0, x1: 48, z0: 0, z1: 48 })).toEqual([]);
    const outside = quad(64, 0, 80, 16);
    expect(cutRect(outside, { x0: 0, x1: 48, z0: 0, z1: 48 })[0]).toBe(outside);
  });

  it("cuts vertical tree cards along their length", () => {
    const card = [[0, 3], [96, 3], [96, 56], [0, 56]].map(([x, y]) => ({ position: [x, y, 16] as const, texcoord: texcoord(x, 0) }));
    const pieces = cutRect(card, { x0: 32, x1: 64, z0: 0, z1: 32 });
    expect(pieces.map(face => Math.min(...face.map(v => v.position[0]))).sort((a, b) => a - b)).toEqual([0, 64]);
    expect(pieces.every(face => face.some(v => v.position[1] === 56))).toBe(true);
  });

  it("finds a forest tree as a cell of the strip that covers it", () => {
    const strip = { face: quad(-32, -256, 0, -128, 3), size: 32 };
    expect(nativeTreeAt([strip], { x0: -16, x1: 0, z0: -176, z1: -160 })).toEqual({ x0: -32, x1: 0, z0: -192, z1: -160 });
    expect(nativeTreeAt([strip], { x0: 16, x1: 32, z0: -176, z1: -160 })).toBeUndefined();
    const large = { face: quad(0, 0, 144, 48, 3), size: 48 };
    expect(nativeTreeAt([large], { x0: 112, x1: 128, z0: 16, z1: 32 })).toEqual({ x0: 96, x1: 144, z0: 0, z1: 48 });
  });

  it("clears the erased footprint without copying nearby permissions", () => {
    const per = new Uint8Array(8 + 1024 * 8);
    const set = (x: number, z: number, tileClass: number, flags: number) => { writeU16(per, 8 + (z * 32 + x) * 8, tileClass); writeU16(per, 10 + (z * 32 + x) * 8, flags); };
    for (let z = 4; z <= 7; z++) for (let x = 4; x <= 7; x++) set(x, z, 3, 0x80);
    set(4, 4, 31, 0x80);
    for (const [x, z] of [[5, 5], [6, 5], [5, 6], [6, 6]]) set(x, z, 1, 0x81);
    const treeTiles = new Set([5 * 32 + 5, 5 * 32 + 6, 6 * 32 + 5, 6 * 32 + 6]);
    const expected = per.slice();
    for (const index of treeTiles) expected.fill(0, 8 + index * 8, 12 + index * 8);
    expect(restoreNativeTiles(per, { treeTiles, grassTiles: new Set(), ledgeTiles: new Set(), fenceTiles: new Map() }, "BW2")).toBe(4);
    expect(per).toEqual(expected);
  });

  it("finds whole native ledges and reaches half a tile across them, but not into another ledge", () => {
    const per = new Uint8Array(8 + 1024 * 8);
    const set = (x: number, z: number, tileClass: number) => writeU16(per, 8 + (z * 32 + x) * 8, tileClass);
    for (let x = 4; x <= 7; x++) set(x, 10, 117); // a down ledge along x
    for (let x = 4; x <= 7; x++) set(x, 11, 117); // a second row right below it
    for (let z = 20; z <= 22; z++) set(9, z, 114); // a right ledge along z
    const down = nativeLedgesAt(per, new Set([10 * 32 + 6]));
    expect(down.ledges).toBe(1);
    expect([...down.tiles].sort((a, b) => a - b)).toEqual([4, 5, 6, 7].map(x => 10 * 32 + x));
    // Up into plain ground by half a tile, not down into the next ledge row.
    expect(down.rects[0]).toEqual({ x0: -192, x1: -176, z0: -104, z1: -80 });
    const right = nativeLedgesAt(per, new Set([22 * 32 + 9, 0]));
    expect(right.ledges).toBe(1);
    expect(right.tiles.size).toBe(3);
    expect(right.rects[0]).toEqual({ x0: -120, x1: -88, z0: 64, z1: 80 });
    expect(nativeLedgesAt(per, new Set([0])).ledges).toBe(0);
  });

  /** An upright fence panel along x, standing on the line at `z`. */
  const panel = (x0: number, x1: number, z: number, y0 = 2, y1 = y0): BrushVertex[] =>
    [[x0, y0], [x1, y1], [x1, y1 + 18], [x0, y0 + 18]].map(([x, y]) => ({ position: [x, y, z] as const, texcoord: texcoord(x, 0) }));
  const tile = (x: number, z: number) => (Math.floor(z / 16) + 16) * 32 + Math.floor(x / 16) + 16;
  const along = (faces: BrushVertex[][]) => faces.map(face => [Math.min(...face.map(v => v.position[0])), Math.max(...face.map(v => v.position[0]))]).sort((a, b) => a[0] - b[0]);

  it("knows every fence the fence brush draws", () => {
    for (const { materials } of MAP_FENCE_TYPES) for (const name of materials) expect(isNativeFenceMaterial(name), name).toBe(true);
    expect(isNativeFenceMaterial("saku_001")).toBe(true);
    expect(isNativeFenceMaterial("kusa_ec1")).toBe(false);
  });

  it("cuts a fence only along its run, with its top and its shadow", () => {
    const faces = [panel(0, 80, 8), quad(0, 3, 80, 13, 20)];
    const cut = cutFenceFaces(faces, new Set([tile(40, 8)]));
    expect(cut.kept.map(along)).toEqual([[[0, 32], [48, 80]], [[0, 32], [48, 80]]]);
    expect([...cut.tiles]).toEqual([[tile(40, 8), 2]]);
    const building = quad(0, -40, 80, 14, 2);
    expect(cutFenceShadows([quad(0, 5, 80, 11, 2), building], cut).map(along)).toEqual([[[0, 32], [48, 80]], [[0, 80]]]);
    // The row beside the fence holds none of it.
    expect(cutFenceFaces(faces, new Set([tile(40, 24)])).tiles.size).toBe(0);
  });

  it("cuts sloping fences, giving the fence's foot at each tile", () => {
    const cut = cutFenceFaces([panel(0, 64, 8, 0, 64)], new Set([tile(40, 8)]));
    expect(along(cut.kept[0])).toEqual([[0, 32], [48, 64]]);
    expect([...cut.tiles.values()]).toEqual([32]);
  });

  it("keeps a post between two tiles until the fence on both sides is gone", () => {
    const post = panel(14, 18, 8), faces = [panel(0, 16, 8), panel(16, 32, 8), post];
    expect(cutFenceFaces(faces, new Set([tile(8, 8)])).kept).toEqual([[], [faces[1]], [post]]);
    expect(cutFenceFaces(faces, new Set([tile(8, 8), tile(24, 8)])).kept).toEqual([[], [], []]);
  });

  it("removes a caution barrier whole from either of its tiles, and not its neighbour", () => {
    const barrier = (x: number) => [panel(x + 5, x + 27, 8), quad(x + 5, 6, x + 27, 10, 11)];
    const cut = cutBarrierFaces([...barrier(0), ...barrier(48)], new Set([tile(20, 8)]));
    expect(cut.kept.map(pieces => pieces.length)).toEqual([0, 0, 1, 1]);
    expect([...cut.tiles.keys()]).toEqual([tile(8, 8), tile(20, 8)]);
  });
});

const romPath = resolve(process.cwd(), "../cleanwhite2.nds");

describe.skipIf(!romFixtureExists(romPath))("native ledge erasing on White 2", () => {
  const chunk = (id: number) => {
    const rom = new NintendoDSRom(new Uint8Array(readFileSync(romPath)), { fileData: "view" });
    return readGen5MapBin(new NARC(rom.getFileByName("a/0/0/8")).files[id]!);
  };
  const isLedge = (per: Uint8Array, index: number) => { const c = permission(per, index).tileClass; return c >= 114 && c <= 117; };
  const ledgeVertices = (model: Uint8Array) => nativeFaces(model, ["dansa01a"], "test").flatMap(part => part.faces).flat();

  it.each([
    ["a down ledge on map 8", 8, 6, 16],
    ["an up ledge on map 65, whose lip leans into the next row", 65, 11, 21],
  ])("erases %s whole and leaves the map's other ledge", (_, id, x, z) => {
    const map = chunk(id), per = map.files[1]!;
    const before = ledgeVertices(map.files[0]!);
    const art = eraseNativeArt(map.files[0]!, new Set([z * 32 + x + 1]), per);
    expect(art.ledges).toBe(1);
    expect([...art.ledgeTiles].every(index => Math.floor(index / 32) === z)).toBe(true);
    const row = { z0: (z - 16) * 16 - 8, z1: (z - 15) * 16 + 8 };
    const inRow = (v: BrushVertex) => v.position[2] > row.z0 && v.position[2] < row.z1 && v.position[0] >= (x - 16) * 16 - 1 && v.position[0] <= (x - 16 + art.ledgeTiles.size) * 16 + 1;
    expect(before.some(inRow)).toBe(true);
    const after = ledgeVertices(art.file);
    expect(after.some(inRow)).toBe(false);
    // The map's other ledge keeps its art.
    expect(after.length).toBeGreaterThan(0);
    expect([...Array(1024).keys()].filter(index => isLedge(per, index) && !art.ledgeTiles.has(index)).length).toBeGreaterThan(0);
  });
});

describe.skipIf(!romFixtureExists(romPath))("native fence erasing on White 2", () => {
  it("erases every fence kind from the maps that use it, and one tile without touching the rest of the run", () => {
    const rom = new NintendoDSRom(new Uint8Array(readFileSync(romPath)), { fileData: "view" }), maps = new NARC(rom.getFileByName("a/0/0/8")).files;
    for (const { label, materials, donors: [donor] } of MAP_FENCE_TYPES) {
      const model = readGen5MapBin(maps[donor.map]!).files[0]!;
      const vertices = (file: Uint8Array) => nativeFaces(file, materials, "test").flatMap(part => part.faces).flat().filter(v => Math.abs(v.position[0]) < 256 && Math.abs(v.position[2]) < 256);
      expect(vertices(eraseNativeArt(model, new Set(Array(1024).keys())).file), label).toEqual([]);
      const middle = donor.start + Math.floor(donor.length / 2), index = donor.axis === "x" ? donor.across * 32 + middle : middle * 32 + donor.across;
      const one = eraseNativeArt(model, new Set([index]));
      expect([...one.fenceTiles.keys()], label).toEqual([index]);
      const run = donor.axis === "x" ? 0 : 2, lo = (middle - 16) * 16, [x0, x1, z0, z1] = donor.box;
      const inRun = vertices(one.file).filter(({ position: [x, , z] }) => x >= x0 - 1 && x <= x1 + 1 && z >= z0 - 1 && z <= z1 + 1).map(v => v.position[run]);
      expect(inRun.some(at => at > lo + 0.1 && at < lo + 15.9), label).toBe(false);
      expect(inRun.some(at => at <= lo) && inRun.some(at => at >= lo + 16), label).toBe(true);
    }
  });
});
