import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { unzipSync } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";
import { applyGen5MapImport, prepareGen5MapImport } from "../pokeweb/gen5MapImport";
import { findMapFolderImports, readMapImportFile, resolveMapFolderImport, type MapImportFile } from "../pokeweb/gen5MapImportFolder";
import { readGen5MapBin } from "../pokeweb/gen5MapImportFormats";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { invalidateMap3dAssets, loadMap3dZone, readNitroResources, type Map3dTile } from "../pokeweb/map3dModel";
import { raiseGround } from "../pokeweb/mapElevation";
import { paintMapGrass } from "../pokeweb/mapGrass";
import { buildSpan } from "../pokeweb/mapSpans";
import { createTestMap, exportMapFiles, TEST_MAP_ZONE } from "../pokeweb/mapTestMap";
import type { ProjectState } from "../pokeweb/projectStore";
import { romFixtureExists } from "./romFixtures";

const romPath = resolve(process.cwd(), "../cleanwhite2.nds");
const tile = (tileX: number, tileY: number): Map3dTile => ({ matrixX: 0, matrixY: 0, tileX, tileY });
const rect = (x0: number, z0: number, x1: number, z1: number) => Array.from({ length: (x1 - x0 + 1) * (z1 - z0 + 1) }, (_, i) => tile(x0 + i % (x1 - x0 + 1), z0 + Math.floor(i / (x1 - x0 + 1))));

describe.skipIf(!romFixtureExists(romPath))("test maps on White 2", { timeout: 180_000 }, () => {
  let project: ProjectState, test: ProjectState;
  const scene = (of: ProjectState, zone: number) => { invalidateMap3dAssets(); return loadMap3dZone(of, zone, { season: "spring" }); };
  const paint = async () => {
    await raiseGround(test, await scene(test, TEST_MAP_ZONE), rect(6, 4, 20, 14), { style: "rock", rise: 2 });
    await buildSpan(test, await scene(test, TEST_MAP_ZONE), tile(12, 20), tile(12, 8), { style: "stone-stairs", width: 2, rise: 0, slope: 1, turn: "straight" });
    await paintMapGrass(test, await scene(test, TEST_MAP_ZONE), rect(22, 20, 26, 24), "regular");
  };
  beforeAll(async () => {
    project = await loadProjectFromRomBytes(new Uint8Array(readFileSync(romPath)), "white2.nds");
    test = await createTestMap(project);
  }, 120_000);

  it("is one empty walkable lawn in every season", async () => {
    for (const season of ["spring", "winter"] as const) {
      invalidateMap3dAssets();
      const data = await loadMap3dZone(test, TEST_MAP_ZONE, { season });
      expect(data).toMatchObject({ chunkCount: 1, buildingCount: 0, entityCount: 0, npcModelCount: 0, warnings: [] });
      expect(data.chunks[0].permissions!.tiles.every(({ tileClass, flags }) => tileClass === 31 && !(flags & 1))).toBe(true);
    }
  });

  it("takes paint without touching the project it came from", async () => {
    const before = await scene(project, TEST_MAP_ZONE), maps = project.narcs.maps!.rawFiles.slice(), dirty = Object.values(project.narcs).flatMap(store => [...store?.dirty ?? []]);
    await paint();
    expect((await scene(test, TEST_MAP_ZONE)).chunks[0].primitives.length).toBeGreaterThan(5);
    expect(project.narcs.maps!.rawFiles.every((file, id) => file === maps[id])).toBe(true);
    expect(Object.values(project.narcs).flatMap(store => [...store?.dirty ?? []])).toEqual(dirty);
    expect([project.mapElevationOriginals, project.mapSpanOriginals, project.narcs.map_textures]).toEqual([undefined, undefined, undefined]);
    expect((await scene(project, TEST_MAP_ZONE)).matrixId).toBe(before.matrixId);
  });

  it("exports files that go into any map of the ROM", async () => {
    const data = await scene(test, TEST_MAP_ZONE), { bytes, filename } = exportMapFiles(test, data, "test-map"), entries = unzipSync(bytes);
    expect(filename).toBe("test-map.zip");
    expect(Object.keys(entries)).toEqual(["test-map/test-map.bin", "test-map/test-map.nsbtx"]);
    // Only the textures the map draws with, not the area's whole pack.
    expect(readNitroResources(entries["test-map/test-map.nsbtx"]).textures.length).toBeLessThan(20);
    const files = Object.entries(entries).map(([path, data]): MapImportFile => ({ name: path.split("/")[1], webkitRelativePath: path, size: data.length, arrayBuffer: async () => data.slice().buffer }));
    const [choice] = await findMapFolderImports(files), found = await resolveMapFolderImport(choice, files);
    expect(found.notes).toEqual([]);
    const target = await scene(project, 309), [chunk] = target.chunks;
    const result = await prepareGen5MapImport(project, { game: "BW2", bin: await readMapImportFile(found.files.bin!), textures: await readMapImportFile(found.files.textures!) },
      { matrixId: target.sourceMatrixId, x: chunk.matrixX, y: chunk.matrixY, headerId: 309, season: "spring" });
    await applyGen5MapImport(project, result);
    const landed = (await scene(project, 309)).chunks.find(({ matrixX, matrixY }) => matrixX === chunk.matrixX && matrixY === chunk.matrixY)!;
    expect(landed.permissions).toEqual(data.chunks[0].permissions);
    expect(landed.primitives.map(({ indices }) => indices.length)).toEqual(data.chunks[0].primitives.map(({ indices }) => indices.length));
    expect(landed.primitives.every(({ material }) => material.texture)).toBe(true);
    expect(readGen5MapBin(project.narcs.maps!.rawFiles[landed.chunkId]).placements).toBe(2);
  });
});
