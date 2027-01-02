import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { readGen5MapBin } from "../pokeweb/gen5MapImportFormats";
import { invalidateMap3dAssets, loadMap3dZone } from "../pokeweb/map3dModel";
import { clearMapChunks, redoMapClear, undoMapClear } from "../pokeweb/mapBlank";
import { PATH_MATERIALS, isGround } from "../pokeweb/mapPathCatalog";
import { strokeMapPaths, walkOf } from "../pokeweb/mapPaths";
import { romFixtureExists } from "./romFixtures";

const romPath = resolve(process.cwd(), "../cleanwhite2.nds");

describe.skipIf(!romFixtureExists(romPath))("blank maps", { timeout: 120_000 }, () => {
  it("starts a map over with any ground, and brings everything back", async () => {
    const project = await loadProjectFromRomBytes(new Uint8Array(readFileSync(romPath)), "white2.nds");
    const scene = async () => { invalidateMap3dAssets(); return loadMap3dZone(project, 385, { season: "spring" }); };
    const files = () => project.narcs.maps!.rawFiles.map(file => file.slice());
    const differs = (expected: Uint8Array[]) => project.narcs.maps!.rawFiles.flatMap((file, id) => Buffer.compare(file, expected[id]) ? [id] : []);
    const corner = [{ matrixX: 0, matrixY: 0, tileX: 0, tileY: 0 }], lawn = Array.from({ length: 9 }, (_, i) => ({ matrixX: 0, matrixY: 0, tileX: 12 + i % 3, tileY: 12 + Math.floor(i / 3) }));
    await strokeMapPaths(project, await scene(), lawn, { material: "dirt", border: "wavy", details: false });
    const before = files(), saved = project.mapPathOriginals;
    for (const material of PATH_MATERIALS.filter(isGround)) {
      const stroke = await clearMapChunks(project, await scene(), corner, material, { height: 48 }), { files: [, collision], placements } = readGen5MapBin(project.narcs.maps!.rawFiles[554]);
      expect(stroke.count, material).toBe(1);
      expect(Array.from({ length: 1024 }, (_, i) => walkOf(collision, i, "BW2")).every(height => height === 48)).toBe(true);
      expect(placements).toBe(2);
      expect(project.mapPathOriginals?.[554]).toBeUndefined();
      // Everything can be painted on straight away.
      const path = await strokeMapPaths(project, await scene(), lawn, { material: "road", border: "straight", details: false });
      expect(path.count, material).toBe(9);
      const { undoMapPaths } = await import("../pokeweb/mapPaths");
      undoMapPaths(project, path);
      undoMapClear(project, stroke);
      expect(differs(before), material).toEqual([]);
      expect(project.mapPathOriginals?.[554]).toEqual(saved?.[554]);
      redoMapClear(project, stroke);
      undoMapClear(project, stroke);
    }
  });
});
