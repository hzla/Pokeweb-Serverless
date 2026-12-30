import { describe, expect, it } from "vitest";
import { equalBytes, readU16, writeU32 } from "../nds/binary";
import { readGen5MapBin } from "../pokeweb/gen5MapImportFormats";
import { loadMap3dZone, packGameFreakContainer } from "../pokeweb/map3dModel";
import { exportMapBin, prepareMapBinImport } from "../pokeweb/mapBin";
import { updateMapTile } from "../pokeweb/overworldModel";
import { mapFilePath, renderMapBudget } from "../ui/mapBudget";
import { gen5ImportProject, mapBin } from "./fixtures/gen5MapImport";

describe("Map editor BIN files", () => {
  it.each(["BW", "BW2"] as const)("round trips a full %s entry including pending permissions, both layers and extra sections", async game => {
    const project = gen5ImportProject(game), scene = await loadMap3dZone(project, 0);
    const id = scene.chunks[0].chunkId, other = (id + 1) % 8, maps = project.narcs.maps!;
    const otherBytes = maps.rawFiles[other].slice(), tree = {}, grass = {};
    project.mapTreeOriginalPermissions = { [id]: tree, [other]: {} };
    project.mapGrassOriginalPermissions = { [id]: grass };
    updateMapTile(project, id, 2, 2, 114);
    updateMapTile(project, id, 2, 3, 7);
    const before = exportMapBin(project, id), layer = readGen5MapBin(before).files[1];
    expect([readU16(layer, 24), readU16(layer, 26)]).toEqual([114, 7]);
    expect(prepareMapBinImport(project, scene, id, before)).toBeUndefined();
    const input = mapBin(true), edit = prepareMapBinImport(project, scene, id, input)!;
    input.fill(0);
    edit.apply();
    expect(equalBytes(exportMapBin(project, id), mapBin(true))).toBe(true);
    expect(project.mapTreeOriginalPermissions).toEqual({ [other]: {} });
    expect(project.mapGrassOriginalPermissions).toBeUndefined();
    expect(maps.records.has(id)).toBe(false);
    edit.undo();
    expect(equalBytes(exportMapBin(project, id), before)).toBe(true);
    expect(project.mapTreeOriginalPermissions?.[id]).toBe(tree);
    expect(project.mapGrassOriginalPermissions?.[id]).toBe(grass);
    edit.apply();
    expect(equalBytes(exportMapBin(project, id), mapBin(true))).toBe(true);
    expect(equalBytes(maps.rawFiles[other], otherBytes)).toBe(true);
    expect([...maps.dirty]).toEqual([id]);
    updateMapTile(project, id, 5, 3, 1);
    expect(() => edit.undo()).toThrow("changed");
  });

  it("validates the active entry, container and building references before writing", async () => {
    const project = gen5ImportProject(), scene = await loadMap3dZone(project, 0);
    const chunk = scene.chunks[0], id = chunk.chunkId, before = exportMapBin(project, id);
    const prepare = (bytes: Uint8Array) => prepareMapBinImport(project, scene, id, bytes);
    expect(() => prepareMapBinImport(project, scene, 900, before)).toThrow("loaded area");
    expect(() => prepare(before.subarray(0, 32))).toThrow();
    const { files, placements } = readGen5MapBin(before);
    files[placements] = new Uint8Array(20);
    writeU32(files[placements], 0, 1);
    files[placements][19] = 17;
    expect(() => prepare(packGameFreakContainer("WB", files))).toThrow("Building 17");
    chunk.budget = { limit: 64, zone: 0 };
    expect(() => prepare(mapBin(true))).toThrow("limit");
    expect(equalBytes(exportMapBin(project, id), before)).toBe(true);
    expect(project.narcs.maps!.dirty.size).toBe(0);
  });

  it("lists the actual File System names once per entry, including seasonal replacements", () => {
    const files: Uint8Array[] = [];
    files[782] = mapBin(true);
    files[846] = mapBin();
    const html = renderMapBudget([782, 846, 782].map(chunkId => ({ chunkId })), files, "");
    expect(mapFilePath(846)).toBe("a/0/0/8/8_846.bin");
    expect(html).toContain("a/0/0/8/782");
    expect(html.match(/8_782\.bin/g)).toHaveLength(1);
    expect(html).toContain("8_846.bin");
    expect(html).toMatch(/Container .*1 polygon.*3 vertices/s);
    const chosen = renderMapBudget([{ chunkId: 782 }, { chunkId: 846 }], files, "", undefined, 846);
    expect(chosen.split("</summary>")[0]).toContain("a/0/0/8/846");
  });
});
