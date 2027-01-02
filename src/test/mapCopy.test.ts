import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Vector3 } from "three";
import { beforeEach, describe, expect, it } from "vitest";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { readGen5MapBin } from "../pokeweb/gen5MapImportFormats";
import { invalidateMap3dAssets, loadMap3dZone, type Map3dTile } from "../pokeweb/map3dModel";
import { decodeFaces, isBrushShape, type BrushVertex } from "../pokeweb/mapBrushGeometry";
import { permission } from "../pokeweb/mapBrushStroke";
import { copyMapGround, drawCopy, eraseCopiedGround, pasteCopiedGround, readCopiedTiles, type GroundCopy } from "../pokeweb/mapCopy";
import { terrainModelLayout } from "../pokeweb/mapGrassGeometry";
import { readPlacedPaths, strokeMapPaths } from "../pokeweb/mapPaths";
import type { ProjectState } from "../pokeweb/projectStore";
import { romFixtureExists } from "./romFixtures";

const romPath = resolve(process.cwd(), "../cleanwhite2.nds");

describe.skipIf(!romFixtureExists(romPath))("copying ground", { timeout: 120_000 }, () => {
  let rom: Uint8Array | undefined, project: ProjectState;
  beforeEach(async () => { project = await loadProjectFromRomBytes(rom ??= new Uint8Array(readFileSync(romPath)), "white2.nds"); });
  /** Nacrene City: a road across two chunks, 18 at (19, 18) and 17 at (20, 18). */
  const TOWN = 16, LAWN = 385;
  const scene = async (zone: number) => { invalidateMap3dAssets(); return loadMap3dZone(project, zone, { season: "spring" }); };
  const tile = (x: number, z: number, [mx, mz] = [19, 18]): Map3dTile => ({ matrixX: mx + Math.floor(x / 32), matrixY: mz + Math.floor(z / 32), tileX: x & 31, tileY: z & 31 });
  const rect = (x0: number, z0: number, x1: number, z1: number, cell?: [number, number]) => Array.from({ length: (x1 - x0 + 1) * (z1 - z0 + 1) }, (_, i) => tile(x0 + i % (x1 - x0 + 1), z0 + Math.floor(i / (x1 - x0 + 1)), cell));
  const files = () => project.narcs.maps!.rawFiles.map(file => file.slice());
  const copyOf = async (zone: number, tiles: Map3dTile[]) => { const { copy } = await copyMapGround(project, await scene(zone), tiles); expect(copy?.tiles.length).toBe(tiles.length); return copy!; };
  const paste = async (zone: number, copy: GroundCopy, x: number, z: number, cell?: [number, number]) =>
    pasteCopiedGround(project, await scene(zone), copy, copy.tiles.map(source => ({ tile: tile(x + source.dx, z + source.dz, cell), source })), { allowBlocked: true });
  /** The two pieces look alike, up to a texel's rounding. */
  const alike = (a: GroundCopy, b: GroundCopy) => {
    const [one, two] = [a, b].map(copy => drawCopy(copy, "spring"));
    expect([two.width, two.height]).toEqual([one.width, one.height]);
    expect(one.rgba.filter((value, i) => Math.abs(value - two.rgba[i]) > 24).length / one.rgba.length).toBeLessThan(0.002);
  };
  /** Compared as buffers: Vitest takes minutes over a whole archive. */
  const same = (expected: Uint8Array[]) => expect(project.narcs.maps!.rawFiles.flatMap((file, id) => Buffer.compare(file, expected[id]) ? [id] : [])).toEqual([]);
  const natives = (file: Uint8Array) => { const { files: [model, collision] } = readGen5MapBin(file); return { shapes: terrainModelLayout(model, "test").shapes.filter(({ name }) => !/^[cr][12]_/.test(name)).map(({ name, list }) => ({ name, list })), collision }; };

  it("widens a road by copying its border and its middle down a tile", async () => {
    const before = files(), border = await copyOf(TOWN, rect(12, 14, 44, 14)), middle = await copyOf(TOWN, rect(12, 13, 44, 13));
    const first = await paste(TOWN, border, 12, 15), second = await paste(TOWN, middle, 12, 14);
    expect([first.stroke.count, second.stroke.count]).toEqual([33, 33]);
    // What was pasted looks exactly like what was copied, also over the chunk border.
    alike(await copyOf(TOWN, rect(12, 15, 44, 15)), border);
    alike(await copyOf(TOWN, rect(12, 14, 44, 14)), middle);
    expect([...first.stroke.textures, ...second.stroke.textures]).toEqual([]);
    const after = files();
    second.undo(); first.undo();
    same(before);
    expect(project.mapCopyOriginals).toBeUndefined();
    first.redo(); second.redo();
    same(after);

    const erased = await eraseCopiedGround(project, await scene(TOWN), rect(0, 0, 63, 31));
    expect(erased.stroke.count).toBe(66);
    for (const id of [17, 18]) expect(natives(project.narcs.maps!.rawFiles[id]), `map ${id}`).toEqual(natives(before[id]));
    expect(project.mapCopyOriginals).toBeUndefined();
  });

  it("copies any shape and leaves the tiles outside it alone", async () => {
    const shape = [tile(14, 13), tile(15, 13), tile(15, 14), tile(16, 14)], copy = await copyOf(TOWN, shape);
    expect([copy.width, copy.depth]).toEqual([3, 2]);
    await paste(TOWN, copy, 20, 15);
    expect([...readCopiedTiles(readGen5MapBin(project.narcs.maps!.rawFiles[18]).files[0])].sort((a, b) => a - b)).toEqual([15 * 32 + 20, 15 * 32 + 21, 16 * 32 + 21, 16 * 32 + 22]);
  });

  it("carries a pattern on from a single tile where the game does", async () => {
    // Grass drawn with a texture four tiles wide: painting it over itself changes nothing to see.
    const lawn = rect(12, 15, 16, 16, [0, 0]), was = await copyOf(LAWN, lawn);
    const copy = await copyOf(LAWN, [tile(20, 20, [0, 0])]), placements = lawn.map(entry => ({ tile: entry, source: copy.tiles[0] }));
    const run = await pasteCopiedGround(project, await scene(LAWN), copy, placements, { carryOn: true });
    expect(run.stroke.count).toBe(10);
    alike(await copyOf(LAWN, lawn), was);
    run.undo();
    await pasteCopiedGround(project, await scene(LAWN), copy, placements);
    const repeated = drawCopy(await copyOf(LAWN, lawn), "spring"), one = drawCopy(copy, "spring");
    expect(repeated.rgba.slice(0, 64)).toEqual(one.rgba.slice(0, 64));
    expect(repeated.rgba.slice(64, 128)).toEqual(one.rgba.slice(0, 64));
  });

  it("takes textures and collision along to another area", async () => {
    const before = files(), copy = await copyOf(TOWN, rect(35, 6, 38, 8)), run = await paste(LAWN, copy, 12, 12, [0, 0]);
    expect(run.stroke.count).toBe(12);
    expect(run.stroke.textures.length).toBeGreaterThan(0);
    alike(await copyOf(LAWN, rect(12, 12, 15, 14, [0, 0])), copy);
    const collision = readGen5MapBin(project.narcs.maps!.rawFiles[554]).files[1], was = readGen5MapBin(before[554]).files[1];
    for (const { dx, dz, variants: [{ collision: copied }] } of copy.tiles) {
      const index = (12 + dz) * 32 + 12 + dx, original = permission(was, index);
      expect(permission(collision, index)).toEqual((copied.flags | original.flags) & 1 ? original : copied);
    }
  });

  it("replaces painted paths, and painted paths join it", async () => {
    const before = files(), dirt = rect(10, 10, 20, 14, [0, 0]), all = { allowBlocked: true };
    await strokeMapPaths(project, await scene(LAWN), dirt, { material: "dirt", border: "wavy", details: true }, all);
    const painted = files(), copy = await copyOf(TOWN, rect(10, 12, 12, 14)), run = await paste(LAWN, copy, 14, 11, [0, 0]);
    const paths = () => readPlacedPaths(readGen5MapBin(project.narcs.maps!.rawFiles[554]).files[0]);
    expect(run.stroke.count).toBe(9);
    expect(paths().size).toBe(55 - 9);
    run.undo();
    same(painted);
    run.redo();
    // A path over copied ground keeps it until the path is erased.
    await strokeMapPaths(project, await scene(LAWN), [tile(15, 12, [0, 0])], { material: "road", border: "straight", details: false });
    expect((await eraseCopiedGround(project, await scene(LAWN), rect(0, 0, 31, 31, [0, 0]))).stroke.count).toBe(8);
    await strokeMapPaths(project, await scene(LAWN), rect(0, 0, 31, 31, [0, 0]), undefined);
    expect((await eraseCopiedGround(project, await scene(LAWN), rect(0, 0, 31, 31, [0, 0]))).stroke.count).toBe(1);
    // Flowers cut by both tools are put back in pieces, so compare how much of each shape is drawn.
    const drawn = (file: Uint8Array) => {
      const { files: [model, collision] } = readGen5MapBin(file), layout = terrainModelLayout(model, "test");
      const size = (face: BrushVertex[]) => face.slice(2).reduce((sum, _, i) => { const [a, b, c] = [face[0], face[i + 1], face[i + 2]].map(v => new Vector3(...v.position)); return sum + b.sub(a).cross(c.sub(a)).length() / 2; }, 0);
      return { collision, sizes: layout.shapes.filter(({ name }) => !isBrushShape(name)).map(({ name, list }) => [name, Math.round(decodeFaces(list, layout.scale).reduce((sum, face) => sum + size(face), 0))]) };
    };
    expect(drawn(project.narcs.maps!.rawFiles[554])).toEqual(drawn(before[554]));
  });

  it("copies painted paths", async () => {
    await strokeMapPaths(project, await scene(LAWN), rect(10, 10, 14, 14, [0, 0]), { material: "dirt", border: "wavy", details: true });
    const copy = await copyOf(LAWN, rect(9, 9, 15, 15, [0, 0]));
    await paste(LAWN, copy, 9, 18, [0, 0]);
    alike(await copyOf(LAWN, rect(9, 18, 15, 24, [0, 0])), copy);
  });
});
