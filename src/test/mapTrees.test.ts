import { loadMap3dZone } from "../pokeweb/map3dModel";
import { permission, writePermission } from "../pokeweb/mapBrushStroke";
import { describe, expect, it } from "vitest";
import { readU16, readU32, writeU32 } from "../nds/binary";
import { readGen5MapBin } from "../pokeweb/gen5MapImportFormats";
import { readCommands, packCommands } from "../pokeweb/mapDisplayList";
import { packTreeCommands, readTreeCommands } from "../pokeweb/mapTreeDisplayList";
import { terrainModelLayout, writeTerrainModel } from "../pokeweb/mapGrassGeometry";
import { packGameFreakContainer } from "../pokeweb/map3dModel";
import { optimizeMapChunk } from "../pokeweb/mapOptimization";
import { MAP_TREE_TYPES, mapTreeTypeForMaterials } from "../pokeweb/mapTreeCatalog";
import { appendMapTrees, decodeFaces, readPlacedMapTrees, treeTileKey, type MapTreeTemplate } from "../pokeweb/mapTreeGeometry";
import { snapGround, removeMapTrees, undoMapTrees, redoMapTrees, walkableFootprint } from "../pokeweb/mapTrees";
import { materialRecords, nitroBlocks, readDictionary, writeNitroFile } from "../pokeweb/nitroResourceWriter";
import { gen5ImportProject, mapBin } from "./fixtures/gen5MapImport";

const round = MAP_TREE_TYPES.find(type => type.id === "round")!;

/** The fixture terrain with a native 64x position scale. */
function terrain() {
  const original = readGen5MapBin(mapBin()).files[0], blocks = nitroBlocks(original);
  const model = readU32(readDictionary(blocks[0], 8)[0].data, 0);
  writeU32(blocks[0], model + 28, 64 * 4096);
  writeU32(blocks[0], model + 32, 4096 / 64);
  return writeNitroFile(original, blocks);
}

function template(model: Uint8Array): MapTreeTemplate {
  const native = materialRecords(model)[0];
  const header = terrainModelLayout(model).shapes[0].header.slice();
  const part = (name: string, faces: MapTreeTemplate["parts"][number]["faces"]) => ({ record: { ...native, name, textureName: name, paletteName: `${name}_pl` }, shapeHeader: header, faces });
  const quad = (y: number) => [[0, y, 0], [32, y, 0], [32, y, 32], [0, y, 32]].map(([x, height, z], i) => ({ position: [x, height, z] as const, texcoord: i * 16, normal: 0x1ff << 10 }));
  return {
    type: round,
    parts: [
      part("ki02c", [quad(3)]),
      part("ki02ax", [quad(26).map(v => ({ ...v, color: 0x7fff, normalLast: false })), [{ position: [0, 3, 16], texcoord: 1 }, { position: [32, 3, 16], texcoord: 2 }, { position: [16, 56, 16], texcoord: 3 }]]),
      part("ki02bx", [quad(22)]),
      part("ki02dx", [quad(46.5)]),
    ],
  };
}

describe("map tree geometry", () => {
  it("adds tagged tree shapes, reads them back and removes them without touching the native terrain", () => {
    const model = terrain();
    const before = terrainModelLayout(model);
    const tree = template(model);
    const placed = appendMapTrees(model, [{ tileIndex: 5 * 32 + 7, ground: 32, template: tree }, { tileIndex: 20 * 32 + 3, ground: 0, template: tree }]);
    const layout = terrainModelLayout(placed);
    expect(layout.shapes.slice(0, before.shapes.length).map(shape => shape.list)).toEqual(before.shapes.map(shape => shape.list));
    expect(layout.shapes.slice(before.shapes.length).map(shape => shape.name)).toEqual(["t1_ki02c", "t1_ki02ax", "t1_ki02bx", "t1_ki02dx"]);

    // Positions land on the tile grid at the given ground height, with every attribute preserved.
    const trunk = decodeFaces(layout.shapes.find(shape => shape.name === "t1_ki02ax")!.list, layout.scale);
    // Triangles are written before quads.
    expect(trunk[0].map(vertex => vertex.position)).toEqual([[-144, 35, -160], [-112, 35, -160], [-128, 88, -160]]);
    expect(trunk[1].map(vertex => vertex.position)).toEqual([[-144, 58, -176], [-112, 58, -176], [-112, 58, -144], [-144, 58, -144]]);
    expect(trunk[1][0]).toMatchObject({ color: 0x7fff, normal: 0x1ff << 10, texcoord: 0 });
    expect(readU16(layout.original, 38) - readU16(before.original, 38)).toBe(2 * 5);
    expect(readU16(layout.original, 36) - readU16(before.original, 36)).toBe(2 * 19);

    const read = readPlacedMapTrees(placed);
    expect([...read.trees.values()].map(({ type, tileIndex, size }) => ({ type: type?.id, tileIndex, size })))
      .toEqual([{ type: "round", tileIndex: 167, size: 2 }, { type: "round", tileIndex: 643, size: 2 }]);

    const one = readPlacedMapTrees(read.remove(new Set([treeTileKey(167, 1)])));
    expect([...one.trees.keys()]).toEqual([643]);
    const none = terrainModelLayout(one.remove(new Set([643])));
    expect([36, 38, 42].map(at => readU16(none.original, at))).toEqual([36, 38, 42].map(at => readU16(before.original, at)));
    expect(none.shapes.slice(0, before.shapes.length).map(shape => shape.list)).toEqual(before.shapes.map(shape => shape.list));
  });

  it("shares compatible tree commands while preserving independent edits and mixed primitives", () => {
    const model = terrain(), tree = template(model);
    const batch = [80, 85, 90, 95].map((tileIndex, i) => ({ tileIndex, ground: i * 8, template: tree }));
    const planted = appendMapTrees(appendMapTrees(model, batch.slice(0, 3)), batch.slice(3));
    const layer = (file: Uint8Array, name = "t1_ki02dx") => terrainModelLayout(file).shapes.find(shape => shape.name === name)!.list;
    const compact = layer(planted);
    expect(readCommands(compact, "invalid").filter(c => c.op === 0x40)).toHaveLength(1);
    const runs = readTreeCommands(compact, "invalid");
    expect(runs.filter(c => c.op === 0x40)).toHaveLength(4);
    expect(packCommands(runs).length).toBeGreaterThan(compact.length);
    expect(packTreeCommands(runs)).toEqual(compact);
    expect(decodeFaces(compact, 64)).toEqual(decodeFaces(packCommands(runs), 64));
    expect(layer(planted, "t1_ki02ax")[0]).toBe(0x22); // mixed triangles and quads
    const remaining = readPlacedMapTrees(planted).remove(new Set([80, 90]));
    expect([...readPlacedMapTrees(remaining).trees.keys()]).toEqual([85, 95]);
    expect(decodeFaces(layer(remaining), 64)).toEqual(decodeFaces(compact, 64).filter((_, i) => i % 2));
    const broken = compact.slice();
    broken[3] = 0x21;
    expect(() => readTreeCommands(broken, "invalid")).toThrow("invalid");
  });

  it("batches trees from existing exports even when their vertices are already compact", () => {
    const model = terrain(), tree = template(model);
    const batched = appendMapTrees(model, [80, 85, 90].map(tileIndex => ({ tileIndex, ground: 0, template: tree })));
    const layout = terrainModelLayout(batched);
    for (const shape of layout.shapes) {
      if (shape.name.startsWith("t1_")) shape.list = packCommands(readTreeCommands(shape.list, "invalid"));
    }
    const legacy = writeTerrainModel(batched, layout, layout.sbc, { vertices: 0, polygons: 0, quads: 0 });
    const { signature, files } = readGen5MapBin(mapBin());
    const before = packGameFreakContainer(signature, [legacy, ...files.slice(1)]);
    const next = optimizeMapChunk(before);
    expect(next.length).toBeLessThan(before.length);
    expect(optimizeMapChunk(next)).toBe(next);
    expect(readGen5MapBin(next).files[0]).toEqual(batched);
  });

  it("identifies tree types by their native materials", () => {
    expect(mapTreeTypeForMaterials(new Set(["ki02c", "ki03ax", "ki03bx", "ki03dx"]))?.id).toBe("pine");
    expect(mapTreeTypeForMaterials(new Set(["ki02c", "ki03ax"]))).toBeUndefined();
  });

  it("snaps decoded walking heights to the model's fixed-point grid", () => {
    expect(snapGround(32.007568)).toBe(32);
    expect(snapGround(-48.011232)).toBe(-48);
    expect(snapGround(16.5)).toBe(16.5);
  });
});

describe("erasing trees without browser snapshots", () => {
  it("clears every overlapping footprint after reimport and undoes the entire drag", async () => {
    const project = gen5ImportProject();
    const scene = await loadMap3dZone(project, 0);
    const id = scene.chunks[0].chunkId, store = project.narcs.maps!;
    const { files, signature } = readGen5MapBin(store.rawFiles[id]);
    const model = terrain(), tree = template(model), anchors = [164, 165, 166];
    files[0] = appendMapTrees(model, anchors.map(tileIndex => ({ tileIndex, ground: 0, template: tree })));
    const blocked = { tileClass: 1, flags: 0x81 };
    for (let i = 0; i < 1024; i++) writePermission(files[1], i, blocked);
    const before = store.rawFiles[id] = packGameFreakContainer(signature, files);
    const tiles = anchors.map(index => ({ matrixX: scene.chunks[0].matrixX, matrixY: scene.chunks[0].matrixY, tileX: index % 32, tileY: index >> 5 }));
    const stroke = await removeMapTrees(project, scene, tiles);
    expect(stroke.count).toBe(3);
    const after = readGen5MapBin(store.rawFiles[id]).files;
    expect(readPlacedMapTrees(after[0]).trees.size).toBe(0);
    const expected = files[1].slice();
    for (const i of [164,165,166,167,196,197,198,199]) writePermission(expected, i, { tileClass: 0, flags: 0 });
    expect(after[1]).toEqual(expected);
    undoMapTrees(project, stroke);
    expect(store.rawFiles[id]).toEqual(before);
    redoMapTrees(project, stroke);
    expect(readGen5MapBin(store.rawFiles[id]).files[1]).toEqual(expected);
    expect(project.mapTreeOriginalPermissions).toBeUndefined();
  });

  it("clears mirrored permissions but preserves a separate bridge deck", () => {
    const bin = readGen5MapBin(mapBin(true));
    const ground = { tileClass: 31, flags: 0x80 }, zero = { tileClass: 0, flags: 0 };
    bin.files[2] = bin.files[1].slice();
    writePermission(bin.files[1], 1, ground);
    bin.files[2][6 + 8] = bin.files[1][6 + 8] + 32;
    expect(walkableFootprint(bin, [0, 1], 1, "BW2")).toEqual([{ index: 0, ...zero, secondary: zero }, { index: 1, ...zero }]);
    expect(walkableFootprint(bin, [1], 2, "BW2")).toEqual([{ index: 1, ...ground, secondary: zero }]);
    expect(permission(bin.files[1], 1)).toEqual(ground);
  });
});
