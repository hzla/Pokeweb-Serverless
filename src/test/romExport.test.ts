import { deepStrictEqual } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { concatBytes, readAscii, readU16, readU32, writeU16, writeU32 } from "../nds/binary";
import { compressCode, decompressCode, isCodeCompressed } from "../nds/codeCompression";
import { Folder, saveFnt } from "../nds/fnt";
import { NARC, hasCtrMapIncompatibleFntb, hasEarlyFimgMagic } from "../nds/narc";
import { crc16, NintendoDSRom, romDeviceCapacityByte } from "../nds/rom";
import { exportModifiedRom, materializeProjectEdits, prepareArm9Download } from "../pokeweb/exportRom";
import { dexWords, readDexWords } from "../pokeweb/pokedexRoster";
import { createExportDebugReport } from "../pokeweb/exportDebugReport";
import { addRomFile, importArm9Bytes } from "../pokeweb/fileSystemModel";
import { getPokemonBabySpecies, updatePokemonBabySpecies } from "../pokeweb/pokemonModel";
import { getNarcFormats, type FieldSpec } from "../pokeweb/formats";
import { addEncounter, copyEncounterData, deleteEncounter, updateEncounterField } from "../pokeweb/encounterModel";
import { getHeaderEncounterId, parseHeaders, updateHeaderField } from "../pokeweb/headerModel";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { compactRomBytes } from "../pokeweb/persistence";
import type { NarcStore, ProjectState } from "../pokeweb/projectStore";
import { createNarcStore } from "../pokeweb/projectStore";
import { addMap3dBuilding, deleteMap3dBuilding, extractGameFreakContainer, packGameFreakContainer, parseChunkBuildings, updateMap3dBuilding, type Map3dSceneData } from "../pokeweb/map3dModel";
import { TYPE_CHART_FAIRY_TYPE_COUNT, TYPE_CHART_ROMFS_PATH, createRomFsTypeChartStore } from "../pokeweb/typeChartModel";
import { addTrainer, canDeleteTrainer, deleteTrainer, getTrainerRecord } from "../pokeweb/trainerModel";
import { romFixtureExists } from "./romFixtures";
import { makeMatrixProject } from "./fixtures/matrixProject";
import { makeTwlRom, verifyAllDigests } from "./fixtures/dsiRom";
import { applyMatrixCellEdit, createMatrix, duplicateMatrix, getMatrixSnapshot, linkHeaderToMatrix, resizeMatrix } from "../pokeweb/matrixModel";
import { createMapHeader, deleteMapHeader } from "../pokeweb/mapHeaderEditing";
import { MAP_HEADER_SIZE, stockMapHeaderCount } from "../pokeweb/mapHeaderLayout";
import { planMapHeaderRuntime } from "../pokeweb/mapHeaderRuntime";
import { createProjectDocument } from "../pokeweb/projectDocument";
import { openProjectSession } from "../pokeweb/projectSession";

describe("retail map header expansion", () => {
  for (const file of ["cleanblack.nds", "cleanwhite.nds", "cleanblack2.nds", "cleanwhite2.nds"]) {
    const source = new URL(`../../../${file}`, import.meta.url);
    it.skipIf(!romFixtureExists(source))(`round-trips a linked added map header in ${file}`, async () => {
      const load = (bytes: Uint8Array) => loadProjectFromRomBytes(bytes, file, { selectedNarcs: ["headers", "maps", "matrix"] });
      const sourceBytes = new Uint8Array(readFileSync(source));
      const project = await load(sourceBytes);
      const original = project.narcs.headers!.rawFiles[0].slice();
      const stock = stockMapHeaderCount(project.romInfo.idCode)!;
      const rowId = await createMapHeader(project, 2);
      const zone = rowId - 1;
      expect(zone).toBe(stock + 1);
      expect(project.headers!.rows[stock + 1]).toBeUndefined();
      expect(project.headers!.rows[rowId]).toEqual({ ...project.headers!.rows[2], index: zone });
      const matrix = duplicateMatrix(project, 0);
      linkHeaderToMatrix(project, matrix, zone);
      const cell = getMatrixSnapshot(project, matrix).cells.find(({ mapId }) => mapId !== 0xffffffff)!;
      applyMatrixCellEdit(project, matrix, [cell.index], { headerId: zone });
      await expect(deleteMapHeader(project, rowId)).rejects.toThrow(/cell assigned/);

      const restored = openProjectSession(structuredClone(createProjectDocument(project, false)));
      restored.originalRomBytes = sourceBytes;
      restored.headers = parseHeaders(restored);
      expect(restored.firstAddedHeaderId).toBe(zone);
      expect(restored.headers.rows[rowId].matrix_id).toBe(matrix);
      const output = await exportModifiedRom(restored, { forDsi: false });
      const reopened = await load(output);
      const exported = reopened.narcs.headers!.rawFiles[0];
      expect(exported.length).toBe((stock + 2) * MAP_HEADER_SIZE);
      deepStrictEqual(exported.subarray(0, original.length), original);
      expect(exported.subarray(original.length, original.length + MAP_HEADER_SIZE).every(byte => byte === 0xff)).toBe(true);
      expect(reopened.headers!.rows[rowId].matrix_id).toBe(matrix);
      expect(getMatrixSnapshot(reopened, matrix).cells[cell.index].headerId).toBe(zone);
      const native = planMapHeaderRuntime(reopened, new NintendoDSRom(output, { fileData: "view" }), stock + 2);
      expect(native.arm9).toBeUndefined();
      expect(native.overlayCounts.size).toBe(0);
      expect(await createMapHeader(reopened, rowId)).toBe(rowId + 1);

      applyMatrixCellEdit(restored, matrix, [cell.index], { headerId: cell.headerId });
      await deleteMapHeader(restored, rowId);
      deepStrictEqual(restored.narcs.headers!.rawFiles[0], original);
      expect(restored.firstAddedHeaderId).toBeUndefined();
    }, 120_000);
  }
});

describe("ROM export", () => {
  it("updates Pokédex height order even if the site's files change after the editor loads", async () => {
    const personal = new NARC(), search = new NARC();
    personal.files = Array.from({ length: 650 }, () => new Uint8Array(76));
    search.files = Array.from({ length: 10 }, () => new Uint8Array());
    search.files[6] = dexWords(Array.from({ length: 649 }, (_, i) => i + 1));
    const source = new NintendoDSRom(makeRom([])).save({ addedFiles: [
      { path: "a/0/1/6", bytes: personal.save() },
      { path: "a/0/9/7", bytes: search.save() },
    ] });
    source.set(new TextEncoder().encode("IRDO"), 12);
    const project = makeProject(source);
    project.romInfo.idCode = "IRDO";
    const store = createNarcStore("personal", "a/0/1/6", 0, personal);
    project.narcs.personal = store;
    writeU16(store.rawFiles[25], 0x24, 40);
    store.dirty.add(25);

    // Only subsequent imports fail, like an open tab whose old chunk is gone.
    vi.doMock("../pokeweb/pokedexSearch", () => { throw new TypeError("Failed to fetch dynamically imported module"); });
    try {
      const exported = new NintendoDSRom(await exportModifiedRom(project));
      const order = new NARC(exported.getFileByName("a/0/9/7")).files[6];
      expect(readDexWords(order).slice(0, 3)).toEqual([25, 1, 2]);
    } finally {
      vi.doUnmock("../pokeweb/pokedexSearch");
    }
  });

  for (const file of ["cleanblack.nds", "cleanwhite.nds", "cleanblack2.nds", "cleanwhite2.nds"]) {
    const source = new URL(`../../../${file}`, import.meta.url);
    it.skipIf(!romFixtureExists(source))(`exports the edited baby-species lookup in ${file}`, async () => {
      const load = (bytes: Uint8Array) => loadProjectFromRomBytes(bytes, file, { selectedNarcs: ["personal"] });
      const project = await load(readFileSync(source));
      const babies = project.narcs.baby_species!;
      expect(babies.sourcePath).toBe("a/0/2/0");
      expect(getPokemonBabySpecies(project, 25)).toBe(172);
      const original = babies.rawFiles.slice();
      updatePokemonBabySpecies(project, 25, "1");
      const reopened = await load(await exportModifiedRom(project, { forDsi: false }));
      expect(getPokemonBabySpecies(reopened, 25)).toBe(1);
      const rows = reopened.narcs.baby_species!.rawFiles;
      expect(rows.length).toBe(original.length);
      expect(rows.every((row, id) => id === 25 || Buffer.compare(row, original[id]) === 0)).toBe(true);
    });
  }

  for (const file of ["cleanblack2.nds", "cleanwhite.nds"]) {
    const source = new URL(`../../../${file}`, import.meta.url);
    it.skipIf(!romFixtureExists(source))(`keeps added trainers removable after reimporting ${file}`, async () => {
      const load = (bytes: Uint8Array) => loadProjectFromRomBytes(bytes, file, {
        selectedNarcs: ["trdata", "trpok", "trtext_table", "trtext_offsets", "message_texts", "overworlds", "headers", "scripts"],
      });
      const project = await load(readFileSync(source));
      const count = project.narcs.trdata!.fileCount;
      const originalDialogue = getTrainerRecord(project, 1).texts;
      const originalRecords = project.narcs.trdata!.rawFiles.slice();
      const first = addTrainer(project, 1).id;
      const last = addTrainer(project, 1).id;

      const reopened = await load(await exportModifiedRom(project, { forDsi: false }));
      expect(canDeleteTrainer(reopened, last)).toBe(true);
      expect(canDeleteTrainer(reopened, first)).toBe(false);
      await deleteTrainer(reopened, last);
      const exportedAgain = await load(await exportModifiedRom(reopened, { forDsi: false }));
      expect(exportedAgain.narcs.trdata!.fileCount).toBe(count + 1);
      expect(exportedAgain.narcs.trpok!.fileCount).toBe(count + 1);
      expect(canDeleteTrainer(exportedAgain, first)).toBe(true);
      await deleteTrainer(exportedAgain, first);
      expect(canDeleteTrainer(exportedAgain, count - 1)).toBe(false);
      expect(exportedAgain.texts.banks.tr_names).toHaveLength(count);
      expect(getTrainerRecord(exportedAgain, 1).texts).toEqual(originalDialogue);
      expect(exportedAgain.narcs.trdata!.rawFiles).toHaveLength(originalRecords.length);
      expect(exportedAgain.narcs.trdata!.rawFiles.every((row, id) => Buffer.compare(row, originalRecords[id]) === 0)).toBe(true);
    });
  }

  it("repairs a compressed VRAM battle overlay on export and preserves it on re-export", async () => {
    const original = new NintendoDSRom(makeTwlRom("IREO"));
    const image = new Uint8Array(0x800).fill(0x5a), encoded = compressCode(image), table = new Uint8Array(32);
    [169, 0x06898020, image.length, 0x80, 0x06898020, 0x06898024, 0, 0x03000000 | encoded.length]
      .forEach((value, i) => writeU32(table, i * 4, value));
    const source = original.save({ arm9OverlayTable: table, insertedFiles: [{ fileId: 0, bytes: encoded }] });
    const before = source.slice(), native = new NintendoDSRom(source);
    for (const input of [source, await exportModifiedRom(makeProject(source))]) {
      const exported = await exportModifiedRom(makeProject(input)), rom = new NintendoDSRom(exported);
      expect(readU32(rom.arm9OverlayTable, 28)).toBe(0x02000000);
      expect(rom.files[0]).toEqual(image);
      expect(rom.arm9OverlayTable.subarray(0, 28)).toEqual(table.subarray(0, 28));
      expect(rom.getFileByName("file.bin")).toEqual(native.getFileByName("file.bin"));
      verifyAllDigests(exported);
    }
    expect(source).toEqual(before);
  });
  it("recompresses normal export overlays while rebuilding DSi integrity and preserving filenames", async () => {
    const original = new NintendoDSRom(makeTwlRom("IREO"));
    const image = new Uint8Array(0x800).fill(0x5a), table = new Uint8Array(32);
    [162, 0x021a0000, image.length, 0x80, 0x021a0020, 0x021a0040, 0, 0x00000000]
      .forEach((value, i) => writeU32(table, i * 4, value));
    const source = original.save({ arm9OverlayTable: table, insertedFiles: [{ fileId: 0, bytes: image }] });
    const before = source.slice(), native = new NintendoDSRom(source);
    const exported = await exportModifiedRom(makeProject(source));
    const rom = new NintendoDSRom(exported);
    expect(readU32(rom.arm9OverlayTable, 28) >>> 24).toBe(1);
    expect(readU32(rom.arm9OverlayTable, 28) & 0xffffff).toBe(rom.files[0].length);
    expect(rom.arm9OverlayTable.subarray(0, 28)).toEqual(table.subarray(0, 28));
    expect(rom.loadArm9Overlays([162]).get(162)?.data).toEqual(image);
    expect(rom.fileId("file.bin")).toBe(native.fileId("file.bin"));
    expect(rom.getFileByName("file.bin")).toEqual(native.getFileByName("file.bin"));
    expect(source).toEqual(before); verifyAllDigests(exported);
  });
  it.each(["BW", "BW2"] as const)("exports %s matrix edits, appended entries, and explicit header links", async baseRom => {
    const project = makeMatrixProject(baseRom);
    const files = ["matrix", "headers", "maps"].map(name => {
      const narc = new NARC(); narc.files = project.narcs[name as "matrix" | "headers" | "maps"]!.rawFiles; return narc.save();
    });
    project.originalRomBytes = makeRom(files);
    project.arm9 = Uint8Array.of(1, 2, 3, 4);
    const untouched = project.narcs.matrix!.rawFiles[1].slice();
    applyMatrixCellEdit(project, 0, [0], { headerId: 2, mapId: 7 });
    resizeMatrix(project, 0, 4, 2);
    const duplicate = duplicateMatrix(project, 0), created = createMatrix(project);
    linkHeaderToMatrix(project, created, 2);
    const exported = new NintendoDSRom(await exportModifiedRom(project));
    const reopened = makeMatrixProject(baseRom);
    for (const name of ["matrix", "headers", "maps"] as const) {
      const fileId = reopened.narcs[name]!.fileId;
      reopened.narcs[name] = createNarcStore(name, name, fileId, new NARC(exported.files[fileId]));
    }
    reopened.headers = parseHeaders(reopened);
    expect(reopened.narcs.matrix!.fileCount).toBe(4);
    expect(getMatrixSnapshot(reopened, 0)).toMatchObject({ width: 4, height: 2 });
    expect(getMatrixSnapshot(reopened, 0).cells[0]).toMatchObject({ headerId: 2, mapId: 7 });
    deepStrictEqual(reopened.narcs.matrix!.rawFiles[duplicate], reopened.narcs.matrix!.rawFiles[0]);
    deepStrictEqual(reopened.narcs.matrix!.rawFiles[1], untouched);
    expect(reopened.headers.rows[3].matrix_id).toBe(created);
  });

  it("exports added/deleted buildings with resized container offsets and a valid empty table", async () => {
    const maps = new NARC();
    maps.files = [packGameFreakContainer("WB", [Uint8Array.of(9), Uint8Array.of(8), new Uint8Array(4), Uint8Array.of(7)])];
    const project = makeProject(makeRom([maps.save()]));
    project.narcs.maps = createNarcStore("maps", "a/0/0/8", 0, maps);
    const data = { buildings: [], chunks: [{ chunkId: 0, sourceChunkId: 0, matrixX: 0, matrixY: 0, worldX: 256, worldZ: 256 }],
      buildingModels: [{ uid: 258, primitives: [{ positions: new Float32Array(9), indices: new Uint16Array([0, 1, 2]), material: { name: "test", diffuse: [1, 1, 1], alpha: 1 } }] }],
    } as unknown as Map3dSceneData;
    addMap3dBuilding(project, data, { chunkIndex: 0, uid: 258, worldX: 240, worldY: 16, worldZ: 280, rotationY: 180 });
    let exported = new NintendoDSRom(await exportModifiedRom(project));
    let files = extractGameFreakContainer(new NARC(exported.files[0]).files[0]).files;
    expect(parseChunkBuildings(files[2], [], 0)).toEqual([{ x: -16, y: 16, z: -24, rotationY: 180, modelUid: 258 }]);
    expect(files[3]).toEqual(Uint8Array.of(7));
    deleteMap3dBuilding(project, data, 0);
    exported = new NintendoDSRom(await exportModifiedRom(project));
    files = extractGameFreakContainer(new NARC(exported.files[0]).files[0]).files;
    expect(files[2]).toEqual(new Uint8Array(4));
    expect(files[3]).toEqual(Uint8Array.of(7));
  });

  it("exports edited BW2 building positions and rotation into the native map NARC", async () => {
    const placements = new Uint8Array(20);
    writeU32(placements, 0, 1);
    placements[19] = 1;
    const maps = new NARC();
    maps.files = [packGameFreakContainer("WB", [Uint8Array.of(9), Uint8Array.of(8), placements])];
    const project = makeProject(makeRom([maps.save()]));
    project.narcs.maps = createNarcStore("maps", "a/0/0/8", 0, maps);
    const data = { buildings: [{ uid: 1, placementIndex: 0, chunkId: 0, sourceChunkId: 0,
      chunkOrigin: { x: 256, y: 0, z: 768, matrixX: 0, matrixY: 1 },
      worldX: 256, worldY: 0, worldZ: 768, rotationY: 0, primitives: [],
    }] } as unknown as Map3dSceneData;
    updateMap3dBuilding(project, data, 0, "worldX", 240.5);
    updateMap3dBuilding(project, data, 0, "worldY", 80);
    updateMap3dBuilding(project, data, 0, "worldZ", 800);
    updateMap3dBuilding(project, data, 0, "rotationY", 270);
    const exported = new NintendoDSRom(await exportModifiedRom(project));
    const chunk = new NARC(exported.files[0]).files[0];
    const files = extractGameFreakContainer(chunk).files;
    expect(parseChunkBuildings(files[2], [], 0)).toEqual([{ x: -15.5, y: 80, z: -32, rotationY: 270, modelUid: 1 }]);
    deepStrictEqual(files.slice(0, 2), [Uint8Array.of(9), Uint8Array.of(8)]);
  });

  it("rebuilds FAT entries with 0x200-aligned replacement files", () => {
    const source = makeRom([Uint8Array.of(1, 2, 3), Uint8Array.of(4)]);
    const rom = new NintendoDSRom(source);

    const saved = rom.save({ files: new Map([[1, Uint8Array.of(9, 8, 7, 6, 5)]]) });
    const parsed = new NintendoDSRom(saved);
    const fatOffset = readU32(saved, 0x48);
    const file0Start = readU32(saved, fatOffset);
    const file1Start = readU32(saved, fatOffset + 8);

    expect(file0Start % 0x200).toBe(0);
    expect(file1Start % 0x200).toBe(0);
    deepStrictEqual([...parsed.files[0]], [1, 2, 3]);
    deepStrictEqual([...parsed.files[1]], [9, 8, 7, 6, 5]);
  });

  it("can prioritize physical file placement without changing logical file IDs", () => {
    const source = makeRom([Uint8Array.of(1), Uint8Array.of(2), Uint8Array.of(3)]);
    const saved = new NintendoDSRom(source).save({ priorityFileIds: [2] });
    const parsed = new NintendoDSRom(saved);
    const fatOffset = readU32(saved, 0x48);

    expect(readU32(saved, fatOffset + 2 * 8)).toBeLessThan(readU32(saved, fatOffset));
    deepStrictEqual(parsed.files.map((file) => [...file]), [[1], [2], [3]]);
  });

  it("appends new named ROM files without shifting existing file IDs", () => {
    const source = makeRom([Uint8Array.of(1), Uint8Array.of(2)]);
    const rom = new NintendoDSRom(source);

    const saved = rom.save({ addedFiles: [{ path: "lib/Patch.dll", bytes: Uint8Array.of(0xaa, 0xbb) }] });
    const parsed = new NintendoDSRom(saved);

    deepStrictEqual([...parsed.files[0]], [1]);
    deepStrictEqual([...parsed.files[1]], [2]);
    expect(parsed.fileId("lib/Patch.dll")).toBe(2);
    deepStrictEqual([...parsed.getFileByName("lib/Patch.dll")], [0xaa, 0xbb]);
  });

  it("keeps an early startup file early through repeated launch-time rebuilds", () => {
    const source = makeRom([Uint8Array.of(1), Uint8Array.of(2), Uint8Array.of(3)]);
    let bytes = new NintendoDSRom(source).save({ priorityFileIds: [2] });
    const original = bytes.slice();
    for (let pass = 0; pass < 3; pass += 1) {
      bytes = new NintendoDSRom(bytes).save({ files: new Map([[1, new Uint8Array(0x300 + pass).fill(9)]]), preserveOriginalLength: true });
      const rom = new NintendoDSRom(bytes);
      expect(physicalFileOrder(bytes)).toEqual([2, 0, 1]);
      expect(rom.fileId("file_2")).toBe(2);
      deepStrictEqual([...rom.files[2]], [3]);
      deepStrictEqual(rom.arm9, new NintendoDSRom(original).arm9);
    }
  });

  it("tracks incoming placement through inserted/appended files and lets explicit priorities override it", () => {
    const source = new NintendoDSRom(makeRom([Uint8Array.of(1), Uint8Array.of(2), Uint8Array.of(3)], []))
      .save({ priorityFileIds: [2] });
    const edited = new NintendoDSRom(source).save({
      insertedFiles: [{ fileId: 1, bytes: Uint8Array.of(4) }],
      addedFiles: [{ path: "extra.bin", bytes: Uint8Array.of(5) }],
    });
    expect(physicalFileOrder(edited)).toEqual([3, 0, 2, 1, 4]);
    const rom = new NintendoDSRom(edited);
    deepStrictEqual(rom.files.map((file) => [...file]), [[1], [4], [2], [3], [5]]);
    expect(rom.fileId("extra.bin")).toBe(4);
    const reprioritized = rom.save({ priorityFileIds: [4, 1, 4] });
    expect(physicalFileOrder(reprioritized)).toEqual([4, 1, 3, 0, 2]);
    expect(physicalFileOrder(new NintendoDSRom(reprioritized).save())).toEqual([4, 1, 3, 0, 2]);
  });

  it("exports a stale addition to an existing path as a replacement without shifting IDs", async () => {
    const source = new NintendoDSRom(makeRom([Uint8Array.of(7)])).save({ addedFiles: [
      { path: "patches/Test.dll", bytes: Uint8Array.of(1) },
    ] });
    const project = makeProject(source);
    addRomFile(project, "patches/Test.dll", Uint8Array.of(2, 3));
    const exported = new NintendoDSRom(await exportModifiedRom(project));
    expect(exported.files).toHaveLength(2);
    expect(exported.fileId("patches/Test.dll")).toBe(1);
    deepStrictEqual([...exported.files[0]], [7]);
    deepStrictEqual([...exported.files[1]], [2, 3]);
    expect(await exportModifiedRom(project)).toEqual(exported.data);

    project.fileSystem!.replacements[1] = Uint8Array.of(4);
    const replaced = new NintendoDSRom(await exportModifiedRom(project));
    deepStrictEqual([...replaced.files[1]], [4]);
  });

  it("inserts into existing folders in file-ID order when their names sort differently", async () => {
    const source = new NintendoDSRom(makeRom(Array.from({ length: 6 }, (_, id) => Uint8Array.of(id)))).save({
      filenames: new Folder({ files: ["root.bin"], folders: [
        ["codeinjection", new Folder({ firstId: 1, files: ["symbols.rpm", "config.bin"] })],
        ["battle", new Folder({ firstId: 3, files: ["trainer-fields.bin", "other.bin"] })],
        ["patches", new Folder({ firstId: 5, files: ["Existing.dll"] })],
      ] }),
    });
    const project = makeProject(source);
    addRomFile(project, "battle/trainer-caps.bin", Uint8Array.of(70));
    addRomFile(project, "codeinjection/new-symbols.rpm", Uint8Array.of(80));
    addRomFile(project, "patches/New.dll", Uint8Array.of(90));
    const bytes = await exportModifiedRom(project), exported = new NintendoDSRom(bytes);
    for (const path of ["root.bin", "codeinjection/symbols.rpm", "codeinjection/config.bin", "battle/trainer-fields.bin", "battle/other.bin", "patches/Existing.dll"]) {
      expect(exported.getFileByName(path)).toEqual(new NintendoDSRom(source).getFileByName(path));
    }
    expect(exported.getFileByName("battle/trainer-caps.bin")).toEqual(Uint8Array.of(70));
    expect(exported.getFileByName("codeinjection/new-symbols.rpm")).toEqual(Uint8Array.of(80));
    expect(exported.getFileByName("patches/New.dll")).toEqual(Uint8Array.of(90));
    expect(await exportModifiedRom(makeProject(bytes))).toEqual(bytes);
  });

  it("keeps files in each new folder together when nested paths sort between them", async () => {
    const project = makeProject(makeRom([Uint8Array.of(1)]));
    const paths = ["battle/a.bin", "battle/nested/data.bin", "battle/trainer-caps.bin", "patches/Test.dll"];
    paths.forEach((path, id) => addRomFile(project, path, Uint8Array.of(10 + id)));
    const exported = new NintendoDSRom(await exportModifiedRom(project));
    paths.forEach((path, id) => expect(exported.getFileByName(path)).toEqual(Uint8Array.of(10 + id)));
    expect(exported.fileId("battle/trainer-caps.bin")).toBe(exported.fileId("battle/a.bin") + 1);
  });

  it("downloads structural export diagnostics without project names or binary payloads", () => {
    const secret = "PRIVATE_PAYLOAD_MUST_NOT_APPEAR";
    const source = makeRom([new TextEncoder().encode(secret)]);
    const project = makeProject(source);
    project.session.romName = "PRIVATE_PROJECT_NAME";
    project.romInfo.fileName = "/private/input.nds";
    project.texts.banks.moves = ["PRIVATE_EDITED_TEXT"];
    addRomFile(project, "battle/trainer-caps.bin", new TextEncoder().encode(secret));
    project.fileSystem!.replacements[0] = new TextEncoder().encode(secret);
    const failure = { message: "Cannot append battle/trainer-caps.bin", stage: "build-rom", frostCompatibility: false };
    const report = createExportDebugReport(project, failure, source);
    const json = JSON.stringify(report);
    for (const excluded of [secret, "PRIVATE_PROJECT_NAME", "/private/input.nds", "PRIVATE_EDITED_TEXT", "originalRomBytes", "rawFiles"]) expect(json).not.toContain(excluded);
    expect(report.source).toMatchObject({ available: true, files: [{ id: 0, size: secret.length }] });
    expect(report).toMatchObject({ plan: { appends: [{ path: "battle/trainer-caps.bin", fileId: 1, size: secret.length }] } });
    expect(project.originalRomBytes).toBe(source);
    expect(createExportDebugReport(project, failure).source).toEqual({ available: false });
    expect(createExportDebugReport(project, failure, Uint8Array.of(1)).source).toMatchObject({ available: false });
  });

  it("preserves existing root FNT names when exporting an appended PMC overlay", async () => {
    const project = makeProject(makeRom([Uint8Array.of(1)], ["legacy-root.bin"]));
    const overlayPath = "overlay/overlay_0000.bin";
    project.fileSystem = { replacements: {}, additions: { [overlayPath]: Uint8Array.of(0xaa, 0xbb) } };
    project.codeInjection = {
      pmc: {
        overlayId: 0,
        overlayBaseAddress: 0x02100000,
        overlayPath,
      },
    };

    const exported = new NintendoDSRom(await exportModifiedRom(project));

    expect(exported.arm9OverlayTable.length / 32).toBe(1);
    expect(exported.filenames.firstId).toBe(0);
    deepStrictEqual(exported.filenames.files, ["legacy-root.bin"]);
    expect(exported.fileId("legacy-root.bin")).toBe(0);
    expect(exported.fileId(overlayPath)).toBe(1);
    deepStrictEqual([...exported.files[0]], [1]);
  });

  it("exports standalone White2Upgrade type chart files as raw bytes", async () => {
    const chart = makeTypeChartBytes(TYPE_CHART_FAIRY_TYPE_COUNT);
    const romBytes = makeRom([chart], [TYPE_CHART_ROMFS_PATH]);
    const project = makeProject(romBytes);
    const store = createRomFsTypeChartStore(0, chart);
    store.rawFiles[0] = store.rawFiles[0].slice();
    store.rawFiles[0][17] = 2;
    store.dirty.add(0);
    project.session.fairy = true;
    project.narcs.type_chart = store;

    const exported = await exportModifiedRom(project);
    const exportedRom = new NintendoDSRom(exported);

    expect(exportedRom.getFileByName(TYPE_CHART_ROMFS_PATH)[17]).toBe(2);
  });

  it("compacts padded ROM bytes while preserving readable files", () => {
    const source = makeRom([Uint8Array.of(1, 2, 3), Uint8Array.of(4)]);
    const padded = new Uint8Array(source.length + 0x2000);
    padded.set(source);

    const compact = compactRomBytes(padded);
    const parsed = new NintendoDSRom(compact);

    expect(compact.length).toBeLessThan(padded.length);
    deepStrictEqual([...parsed.files[0]], [1, 2, 3]);
    deepStrictEqual([...parsed.files[1]], [4]);
  });

  it("can preserve original ROM length for browser emulator launches", () => {
    const source = makeRom([Uint8Array.of(1, 2, 3), Uint8Array.of(4)]);
    const padded = new Uint8Array(source.length + 0x2000);
    padded.set(source);

    const rom = new NintendoDSRom(padded);
    const saved = rom.save({ files: new Map([[1, Uint8Array.of(9, 8, 7, 6, 5)]]), preserveOriginalLength: true });
    const parsed = new NintendoDSRom(saved);

    expect(saved.length).toBe(padded.length);
    expect(readU32(saved, 0x80)).toBe(padded.length);
    deepStrictEqual([...parsed.files[1]], [9, 8, 7, 6, 5]);
  });

  it("can pad compact ROMs back to a requested minimum length", () => {
    const source = makeRom([Uint8Array.of(1, 2, 3), Uint8Array.of(4)]);
    const targetLength = source.length + 0x4000;

    const rom = new NintendoDSRom(source);
    const saved = rom.save({ files: new Map([[1, Uint8Array.of(9, 8, 7, 6, 5)]]), minimumLength: targetLength });
    const parsed = new NintendoDSRom(saved);

    expect(saved.length).toBe(targetLength);
    expect(readU32(saved, 0x80)).toBe(targetLength);
    deepStrictEqual([...parsed.files[1]], [9, 8, 7, 6, 5]);
  });

  it("does not synthesize a TWL extended region for legacy unit-code-2 ROMs", async () => {
    const source = makeRom([Uint8Array.of(1, 2, 3)]);
    source[0x12] = 2;
    writeU32(source, 0x1c0, 1);
    writeU32(source, 0x1cc, 1);
    writeU32(source, 0x1d0, 1);
    writeU32(source, 0x1dc, 0x100);
    writeU32(source, 0x210, 0);

    const exported = await exportModifiedRom(makeProject(source));

    expect(readU32(exported, 0x210)).toBe(0);
    expect(readU32(exported, 0x1c0)).toBe(0);
    expect(readU32(exported, 0x1d0)).toBe(0);
    expect(readU32(exported, 0x80)).toBe(exported.length);
    expect(readU16(exported, 0x90)).toBe(Math.ceil(exported.length / 0x80000));
    expect(readU16(exported, 0x92)).toBe(readU16(exported, 0x90));
    expect(readU16(exported, 0x15e)).toBe(crc16(exported.subarray(0, 0x15e)));
  });

  it("exports DS-only hacks with residual NTR digest fields without copying bogus DSi programs", async () => {
    const source = makeRom([Uint8Array.of(1, 2, 3)]);
    source[0x12] = 2;
    // Header pattern from a DS-only hack: stale program/region fields, but
    // no TWL size, TWL digest region, tables, or hashing dimensions.
    for (const [field, value] of [[0x1c0, 1], [0x1cc, 1], [0x1d0, 1], [0x1dc, 0x1010100],
      [0x1e0, 0x1000000], [0x1e4, 0x101]]) writeU32(source, field, value);
    const before = source.slice();
    let exported = await exportModifiedRom(makeProject(source));
    for (let iteration = 0; iteration < 2; iteration += 1) {
      deepStrictEqual(new NintendoDSRom(exported).files, [Uint8Array.of(1, 2, 3)]);
      expect(readU32(exported, 0x210)).toBe(0);
      expect(readU32(exported, 0x1c0)).toBe(0);
      expect(readU32(exported, 0x1d0)).toBe(0);
      expect(readU32(exported, 0x80)).toBe(exported.length);
      expect(readU16(exported, 0x92)).toBe(readU16(exported, 0x90));
      expect(readU16(exported, 0x15e)).toBe(crc16(exported.subarray(0, 0x15e)));
      exported = new NintendoDSRom(exported).save();
    }
    deepStrictEqual(source, before);
    expect(() => new NintendoDSRom(source).save({ forDsi: true })).toThrow("unsupported sector or block dimensions");
  });

  it.each([
    { label: "absent DSi payloads", twlSize: 0, payloadOffset: 0 },
    { label: "stripped DSi payloads with stale offsets", twlSize: 0, payloadOffset: 0x300000 },
    { label: "out-of-range DSi payloads", twlSize: 0x400000, payloadOffset: 0x300000 },
  ])("refreshes the DS-accessible boundary with $label on every rebuild", ({ twlSize, payloadOffset }) => {
    const source = makeRom([Uint8Array.of(1), Uint8Array.of(2, 3)]);
    source[0x12] = 2;
    writeU16(source, 0x90, 1);
    writeU16(source, 0x92, 1);
    writeU32(source, 0x210, twlSize);
    writeU32(source, 0x1c0, payloadOffset);
    writeU32(source, 0x1cc, payloadOffset ? 4 : 0);
    writeU32(source, 0x1d0, payloadOffset ? payloadOffset + 0x200 : 0);
    writeU32(source, 0x1dc, payloadOffset ? 4 : 0);
    const original = source.slice();

    let bytes: Uint8Array = source;
    for (const length of [0x90000, 0x110000, 4]) {
      // Replacing music can push a later map archive past the old boundary.
      // Padding on Quick Launch/re-export must not determine that boundary.
      bytes = new NintendoDSRom(bytes).save({ files: new Map([[0, new Uint8Array(length)]]), minimumLength: 0x200000 });
      const fat = readU32(bytes, 0x48);
      const applicationEnd = readU32(bytes, fat + 12);
      const boundary = readU16(bytes, 0x92) * 0x80000;
      expect(boundary).toBe(Math.ceil(applicationEnd / 0x80000) * 0x80000);
      expect(readU16(bytes, 0x90)).toBe(readU16(bytes, 0x92));
      for (let id = 0; id < 2; id += 1) {
        expect(readU32(bytes, fat + id * 8)).toBeLessThan(boundary);
        expect(readU32(bytes, fat + id * 8 + 4)).toBeLessThanOrEqual(boundary);
      }
      const parsed = new NintendoDSRom(bytes);
      expect(parsed.files[0].length).toBe(length);
      expect(parsed.files[0].every((byte) => byte === 0)).toBe(true);
      deepStrictEqual(parsed.files[1], Uint8Array.of(2, 3));
      deepStrictEqual(parsed.arm9, Uint8Array.of(1, 2, 3, 4));
      deepStrictEqual(parsed.arm7, Uint8Array.of(5, 6, 7, 8));
      expect(bytes.length).toBe(0x200000);
      expect(readU32(bytes, 0x80)).toBe(bytes.length);
      // Do not synthesize a DSi extension or change stripped payload fields.
      deepStrictEqual(bytes.subarray(0x1c0, 0x1e0), original.subarray(0x1c0, 0x1e0));
      expect(readU32(bytes, 0x210)).toBe(twlSize);
      expect(readU16(bytes, 0x15e)).toBe(crc16(bytes.subarray(0, 0x15e)));
    }
    deepStrictEqual(source, original);
  });

  it("preserves the reserved region fields for DS-only ROMs", () => {
    const source = makeRom([Uint8Array.of(1)]);
    source[0x12] = 0;
    writeU16(source, 0x90, 0x1234);
    writeU16(source, 0x92, 0x5678);
    const saved = new NintendoDSRom(source).save({ files: new Map([[0, new Uint8Array(0x90000)]]) });
    expect(readU16(saved, 0x90)).toBe(0x1234);
    expect(readU16(saved, 0x92)).toBe(0x5678);
    expect(readU16(saved, 0x15e)).toBe(crc16(saved.subarray(0, 0x15e)));
  });

  it("moves the NTR/TWL boundary past grown NitroFS files on every rebuild", () => {
    const original = makeRom([Uint8Array.of(1), Uint8Array.of(2, 3)]);
    const source = new Uint8Array(0x80000 + 0x400);
    source.set(original);
    source[0x12] = 2;
    writeU16(source, 0x90, 1);
    writeU16(source, 0x92, 1);
    writeU32(source, 0x210, source.length);
    writeU32(source, 0x1c0, 0x80000);
    writeU32(source, 0x1cc, 4);
    writeU32(source, 0x1d0, 0x80200);
    writeU32(source, 0x1dc, 4);
    source.set([4, 5, 6, 7], 0x80000);
    source.set([8, 9, 10, 11], 0x80200);

    let bytes: Uint8Array = source;
    for (const length of [0x90000, 0x110000, 4]) {
      // A large sound replacement displaces the following gameplay archive;
      // a second rebuild models Quick Launch/Test Warp, then removal shrinks it.
      bytes = new NintendoDSRom(bytes).save({ files: new Map([[0, new Uint8Array(length)]]), minimumLength: 0x200000 });
      const fat = readU32(bytes, 0x48);
      const end = readU32(bytes, 0x80);
      const boundary = readU16(bytes, 0x92) * 0x80000;
      expect(boundary).toBe(Math.ceil(end / 0x80000) * 0x80000);
      expect(readU16(bytes, 0x90)).toBe(readU16(bytes, 0x92));
      for (let id = 0; id < 2; id += 1) {
        expect(readU32(bytes, fat + id * 8)).toBeLessThan(boundary);
        expect(readU32(bytes, fat + id * 8 + 4)).toBeLessThanOrEqual(boundary);
      }
      expect(readU32(bytes, 0x1c0)).toBe(boundary);
      deepStrictEqual(bytes.slice(boundary, boundary + 4), Uint8Array.of(4, 5, 6, 7));
      const arm7i = readU32(bytes, 0x1d0);
      expect(arm7i).toBeGreaterThanOrEqual(boundary + 4);
      deepStrictEqual(bytes.slice(arm7i, arm7i + 4), Uint8Array.of(8, 9, 10, 11));
      deepStrictEqual(new NintendoDSRom(bytes).files[1], Uint8Array.of(2, 3));
      expect(readU32(bytes, 0x210)).toBe(bytes.length);
      expect(readU16(bytes, 0x15e)).toBe(crc16(bytes.subarray(0, 0x15e)));
    }
  });

  it.each(["IREO", "IRDO"])("relocates both modcrypt ranges with unchanged DSi code through repeated %s exports", (gameCode) => {
    const source = new Uint8Array(0x180400);
    source.set(makeRom([Uint8Array.of(1), Uint8Array.of(2, 3)]));
    source.set(new TextEncoder().encode(gameCode), 0x0c);
    source[0x12] = 2;
    source[0x1c] = 3;
    writeU32(source, 0x210, source.length);
    writeU32(source, 0x1c0, 0x180000);
    writeU32(source, 0x1cc, 0x100);
    writeU32(source, 0x1d0, 0x180200);
    writeU32(source, 0x1dc, 0x100);
    writeU32(source, 0x220, 0x180020);
    writeU32(source, 0x224, 0x40);
    writeU32(source, 0x228, 0x180210);
    writeU32(source, 0x22c, 0x80);
    const arm9i = Uint8Array.from({ length: 0x100 }, (_, i) => i);
    const arm7i = Uint8Array.from({ length: 0x100 }, (_, i) => 255 - i);
    source.set(arm9i, 0x180000);
    source.set(arm7i, 0x180200);
    source.fill(0xa5, 0x300, 0x3b4); // Encryption key and IV material must stay intact.
    const before = source.slice();

    let bytes: Uint8Array = source;
    for (const length of [4, 0x190000, 0x90000, 4]) {
      bytes = new NintendoDSRom(bytes).save({ files: new Map([[0, new Uint8Array(length)]]) });
      const first = readU32(bytes, 0x1c0), second = readU32(bytes, 0x1d0);
      expect(readU32(bytes, 0x220)).toBe(first + 0x20);
      expect(readU32(bytes, 0x228)).toBe(second + 0x10);
      expect(readU32(bytes, 0x224)).toBe(0x40);
      expect(readU32(bytes, 0x22c)).toBe(0x80);
      deepStrictEqual(bytes.slice(first, first + arm9i.length), arm9i);
      deepStrictEqual(bytes.slice(second, second + arm7i.length), arm7i);
      deepStrictEqual(bytes.slice(0x300, 0x3b4), before.slice(0x300, 0x3b4));
      expect(readU16(bytes, 0x15e)).toBe(crc16(bytes.subarray(0, 0x15e)));
    }
    deepStrictEqual(source, before);
  });

  it("rejects an active DSi encryption range with a stale offset before returning an export", () => {
    const source = new Uint8Array(0x80400);
    source.set(makeRom([Uint8Array.of(1)]));
    source[0x12] = 2;
    source[0x1c] = 3;
    writeU32(source, 0x210, source.length);
    writeU32(source, 0x1c0, 0x80000);
    writeU32(source, 0x1cc, 0x100);
    writeU32(source, 0x220, 0x100000);
    writeU32(source, 0x224, 0x40);
    const before = source.slice();
    expect(() => new NintendoDSRom(source).save()).toThrow("DSi modcrypt area 1: its encryption range is outside a preserved code section");
    deepStrictEqual(source, before);

    source[0x1c] = 1; // Disabled encryption metadata is not interpreted.
    expect(readU32(new NintendoDSRom(source).save(), 0x220)).toBe(0x100000);
  });

  it("advertises the tested 2 GiB capacity for exports above 512 MiB", () => {
    expect(romDeviceCapacityByte(0x20000000, 0)).toBe(0x0c);
    expect(romDeviceCapacityByte(600_000_000, 0x0c)).toBe(0x0e);
    expect(romDeviceCapacityByte(0x70000000, 0x0c)).toBe(0x0e);
    expect(romDeviceCapacityByte(600_000_000, 0x0f)).toBe(0x0f);
  });

  it("rejects exports at the signed 2 GiB layout limit before allocation", () => {
    const rom = new NintendoDSRom(makeRom([Uint8Array.of(1)]));
    expect(() => rom.save({ minimumLength: 0x80000000 })).toThrow(/signed 2 GiB limit/u);
  });

  it.each(["BW", "BW2"] as const)("exports an appended %s encounter table and its map header link", async (baseRom) => {
    const formats = getNarcFormats(baseRom);
    const headers = new NARC();
    headers.files = [packRows(formats.headers!, [{ encounter_id: 0, unknown_4: 0xc0 }])];
    const encounters = new NARC();
    encounters.files = Array.from({ length: 256 }, () => new Uint8Array(232));
    encounters.files[0][0] = 15;
    const project = makeHeaderProject(makeRom([headers.save(), encounters.save()]), headers.files[0], formats, formats.headers!);
    project.session.baseRom = baseRom;
    project.session.baseVersion = baseRom === "BW" ? "W" : "W2";
    project.narcs.encounters = createNarcStore("encounters", "encounters", 1, encounters);
    const id = addEncounter(project);
    copyEncounterData(project, id, 0);
    updateEncounterField(project, id, "winter_grass_rate", "30");
    updateHeaderField(project, 1, "encounter_id", String(id));

    const exported = new NintendoDSRom(await exportModifiedRom(project));
    const files = new NARC(exported.files[1]).files;
    expect(files).toHaveLength(257);
    expect(files[0]).toHaveLength(232);
    expect(files[id]).toHaveLength(928);
    expect(files[id][0]).toBe(15);
    expect(files[id][3 * 232]).toBe(30);
    project.narcs.headers = createNarcStore("headers", "headers", 0, new NARC(exported.files[0]));
    const row = parseHeaders(project).rows[1];
    expect(getHeaderEncounterId(project, row)).toBe(256);
    if (baseRom === "BW2") expect(row.unknown_4).toBe(0xc1);

    expect(() => deleteEncounter(project, id)).toThrow(/header #0/u);
    updateHeaderField(project, 1, "encounter_id", "0");
    deleteEncounter(project, id);
    const restored = new NintendoDSRom(await exportModifiedRom(project));
    const originalFiles = new NARC(restored.files[1]).files;
    expect(originalFiles).toHaveLength(256);
    expect(originalFiles[0][0]).toBe(15);
    deepStrictEqual(new NARC(restored.files[0]).files, headers.files);
  });

  it("materializes aggregate header edits before NARC rebuild", async () => {
    const formats = getNarcFormats("BW2");
    const headerFormat = formats.headers;
    if (!headerFormat) throw new Error("Missing header format");

    const headerNarc = new NARC();
    headerNarc.files = [packRows(headerFormat, [{ matrix_id: 12, location_name_id: 1 }])];
    const romBytes = makeRom([headerNarc.save()]);
    const project = makeHeaderProject(romBytes, headerNarc.files[0], formats, headerFormat);
    project.headers = parseHeaders(project);
    updateHeaderField(project, 1, "matrix_id", "99");
    updateHeaderField(project, 1, "location_name", "Striaton City");

    materializeProjectEdits(project);
    const materialized = project.narcs.headers?.rawFiles[0];
    expect(materialized?.[4]).toBe(99);
    expect(materialized?.[26]).toBe(2);

    const exported = await exportModifiedRom(project);
    const exportedRom = new NintendoDSRom(exported);
    const exportedNarc = new NARC(exportedRom.files[0]);
    expect(exportedNarc.files[0][4]).toBe(99);
    expect(exportedNarc.files[0][26]).toBe(2);
  });

  it("normalizes CTRMap-incompatible early-GMIF NARCs even when they were not edited", async () => {
    const narc = new NARC();
    narc.files = [Uint8Array.of(1, 2, 3), Uint8Array.of(4, 5, 6, 7)];
    const malformed = makeEarlyFimgNarc(narc.save());
    expect(hasEarlyFimgMagic(malformed)).toBe(true);

    const romBytes = makeRom([malformed, Uint8Array.of(9)]);
    const project = makeProject(romBytes);
    addRomFile(project, "extra.narc", malformed);

    const exported = await exportModifiedRom(project);
    const exportedRom = new NintendoDSRom(exported);
    const normalized = exportedRom.files[0];
    const fatbSize = readU32(normalized, 0x14);
    const fntbOffset = 0x10 + fatbSize;
    const fntbSize = readU32(normalized, fntbOffset + 4);
    const fimgOffset = fntbOffset + fntbSize;

    expect(hasEarlyFimgMagic(normalized)).toBe(false);
    expect(readAscii(normalized, fimgOffset, 4)).toBe("GMIF");
    deepStrictEqual(new NARC(normalized).files.map((file) => [...file]), [
      [1, 2, 3],
      [4, 5, 6, 7],
    ]);
    deepStrictEqual([...exportedRom.files[1]], [9]);
    expect(hasEarlyFimgMagic(exportedRom.getFileByName("extra.narc"))).toBe(false);
  });

  it("normalizes CTRMap-incompatible FNTB stubs during export", async () => {
    const narc = new NARC();
    narc.files = [Uint8Array.of(1, 2, 3)];
    narc.filenames = new Folder({ files: ["file_0"] });
    const malformed = makeCtrMapIncompatibleFntbNarc(narc.save());
    expect(hasCtrMapIncompatibleFntb(malformed)).toBe(true);

    const romBytes = makeRom([malformed]);
    const exported = await exportModifiedRom(makeProject(romBytes));
    const normalized = new NintendoDSRom(exported).files[0];
    const fatbSize = readU32(normalized, 0x14);
    const fntbOffset = 0x10 + fatbSize;

    expect(hasCtrMapIncompatibleFntb(normalized)).toBe(false);
    expect(readU16(normalized, fntbOffset + 14)).toBe(1);
    expect(new NARC(normalized).filenames.idOf("file_0")).toBe(0);
  });

  it("does not abort export when a suspicious NARC-like file cannot be parsed", async () => {
    const suspicious = makeUnparseableCtrMapIncompatibleNarcLikeFile();
    expect(hasCtrMapIncompatibleFntb(suspicious)).toBe(true);
    expect(() => new NARC(suspicious)).toThrow(/Unsupported NARC version/u);

    const romBytes = makeRom([suspicious, Uint8Array.of(7)]);
    const exported = await exportModifiedRom(makeProject(romBytes));
    const exportedRom = new NintendoDSRom(exported);

    expect(exported.length).toBeGreaterThan(0);
    deepStrictEqual([...exportedRom.files[0]], [...suspicious]);
    deepStrictEqual([...exportedRom.files[1]], [7]);
  });

  it("recompresses dirty ARM9 when the source ROM used ARM9 compression", async () => {
    const arm9 = makeArm9WithModuleParams();
    const compressedArm9 = compressCode(arm9, { isArm9: true });
    writeU32(compressedArm9, 0xfb0 + 0x14, 0x02004000 + compressedArm9.length);
    const romBytes = new NintendoDSRom(makeRom([])).save({ arm9: compressedArm9 });
    const project = makeProject(romBytes);
    project.arm9 = arm9.slice();
    project.arm9[0x5000] = 0x99;
    project.arm9Compressed = true;
    project.arm9Dirty = true;

    const exported = await exportModifiedRom(project);
    const exportedRom = new NintendoDSRom(exported);
    const exportedArm9 = decompressCode(exportedRom.arm9);

    expect(isCodeCompressed(exportedRom.arm9)).toBe(true);
    expect(exportedArm9[0x5000]).toBe(0x99);
    expect(readU32(exportedRom.arm9, 0xfb0 + 0x14)).toBe(exportedRom.arm9RamAddress + exportedRom.arm9.length);
  });

  it("prepares current ARM9 edits as compressed or decompressed downloads", () => {
    const arm9 = makeArm9WithModuleParams();
    const rom = new NintendoDSRom(new NintendoDSRom(makeRom([])).save({ arm9 }));
    const project = makeProject(rom.data);
    project.arm9 = arm9.slice();
    project.arm9[0x5000] = 0x99;
    const originalStaticEnd = readU32(project.arm9, 0xfb0 + 0x14);

    const decompressed = prepareArm9Download(project, rom, false);
    const compressed = prepareArm9Download(project, rom, true);

    expect(isCodeCompressed(decompressed)).toBe(false);
    expect(decompressed[0x5000]).toBe(0x99);
    expect(readU32(decompressed, 0xfb0 + 0x14)).toBe(0);
    expect(isCodeCompressed(compressed)).toBe(true);
    expect(decompressCode(compressed)[0x5000]).toBe(0x99);
    expect(readU32(compressed, 0xfb0 + 0x14)).toBe(rom.arm9RamAddress + compressed.length);
    expect(project.arm9[0x5000]).toBe(0x99);
    expect(readU32(project.arm9, 0xfb0 + 0x14)).toBe(originalStaticEnd);
  });

  it("zeros the compressed static end when exporting dirty decompressed ARM9", async () => {
    const arm9 = makeArm9WithModuleParams();
    const romBytes = new NintendoDSRom(makeRom([])).save({ arm9 });
    const project = makeProject(romBytes);
    project.arm9 = arm9.slice();
    project.arm9Compressed = false;
    project.arm9Dirty = true;

    const exported = await exportModifiedRom(project);
    const exportedRom = new NintendoDSRom(exported);

    expect(isCodeCompressed(exportedRom.arm9)).toBe(false);
    expect(readU32(exportedRom.arm9, 0xfb0 + 0x14)).toBe(0);
  });

  it("imports a compressed ARM9 into the decompressed working model and exports a valid compressed ROM section", async () => {
    const sourceRomBytes = new NintendoDSRom(makeRom([])).save({ arm9: makeArm9WithModuleParams() });
    const sourceRom = new NintendoDSRom(sourceRomBytes);
    const project = makeProject(sourceRomBytes);
    const editedArm9 = makeArm9WithModuleParams();
    editedArm9[0x5000] = 0xa7;
    const importedBytes = compressCode(editedArm9, { isArm9: true });
    writeU32(importedBytes, 0xfb0 + 0x14, sourceRom.arm9RamAddress + importedBytes.length);

    const result = importArm9Bytes(project, sourceRom, importedBytes);

    expect(result).toMatchObject({ compressed: true, importedSize: importedBytes.length, decompressedSize: editedArm9.length });
    expect(project.arm9[0x5000]).toBe(0xa7);
    expect(project.arm9Compressed).toBe(true);
    expect(project.arm9Dirty).toBe(true);

    const exportedRom = new NintendoDSRom(await exportModifiedRom(project));
    expect(isCodeCompressed(exportedRom.arm9)).toBe(true);
    expect(decompressCode(exportedRom.arm9)[0x5000]).toBe(0xa7);
    expect(readU32(exportedRom.arm9, 0xfb0 + 0x14)).toBe(exportedRom.arm9RamAddress + exportedRom.arm9.length);
  });

  it("imports a decompressed ARM9, repairs stale compression metadata, and exports it decompressed", async () => {
    const sourceArm9 = makeArm9WithModuleParams();
    const compressedSource = compressCode(sourceArm9, { isArm9: true });
    const sourceRomBytes = new NintendoDSRom(makeRom([])).save({ arm9: compressedSource });
    const sourceRom = new NintendoDSRom(sourceRomBytes);
    const project = makeProject(sourceRomBytes);
    const importedBytes = makeArm9WithModuleParams();
    importedBytes[0x5000] = 0xb8;
    expect(readU32(importedBytes, 0xfb0 + 0x14)).not.toBe(0);

    const result = importArm9Bytes(project, sourceRom, importedBytes);

    expect(result).toMatchObject({ compressed: false, repairedCompressionMetadata: true });
    expect(project.arm9[0x5000]).toBe(0xb8);
    expect(readU32(project.arm9, 0xfb0 + 0x14)).toBe(0);
    expect(project.arm9Compressed).toBe(false);
    expect(project.arm9Dirty).toBe(true);

    const exportedRom = new NintendoDSRom(await exportModifiedRom(project));
    expect(isCodeCompressed(exportedRom.arm9)).toBe(false);
    expect(exportedRom.arm9[0x5000]).toBe(0xb8);
    expect(readU32(exportedRom.arm9, 0xfb0 + 0x14)).toBe(0);
  });
});

function physicalFileOrder(bytes: Uint8Array): number[] {
  const fat = readU32(bytes, 0x48);
  return Array.from({ length: readU32(bytes, 0x4c) / 8 }, (_, id) => id)
    .sort((a, b) => readU32(bytes, fat + a * 8) - readU32(bytes, fat + b * 8) || a - b);
}

function makeProject(originalRomBytes: Uint8Array): ProjectState {
  return {
    originalRomBytes,
    session: {
      romName: "test",
      baseVersion: "W2",
      baseRom: "BW2",
      fairy: false,
      fileIds: {},
      blacklist: [],
    },
    romInfo: { title: "test", idCode: "TEST", fileName: "test.nds", size: originalRomBytes.length },
    arm9: Uint8Array.of(1, 2, 3, 4),
    overlays: {},
    narcs: {},
    texts: { banks: {} },
    formats: {},
    trpokInfo: [],
  };
}

function makeHeaderProject(originalRomBytes: Uint8Array, headersBytes: Uint8Array, formats: ProjectState["formats"], headerFormat: FieldSpec[]): ProjectState {
  const headersStore: NarcStore = {
    name: "headers",
    fileId: 0,
    sourcePath: "a/0/1/2",
    fileCount: 1,
    rawFiles: [headersBytes],
    records: new Map(),
    dirty: new Set(),
  };
  return {
    originalRomBytes,
    session: {
      romName: "test",
      baseVersion: "W2",
      baseRom: "BW2",
      fairy: false,
      fileIds: { headers: 0 },
      blacklist: [],
    },
    romInfo: { title: "test", idCode: "TEST", fileName: "test.nds", size: originalRomBytes.length },
    arm9: Uint8Array.of(1, 2, 3, 4),
    overlays: {},
    narcs: { headers: headersStore },
    texts: { banks: { locations: ["Nuvema Town", "Accumula Town", "Striaton City"] } },
    formats: { headers: headerFormat, ...formats },
    trpokInfo: [],
  };
}

function makeRom(files: Uint8Array[], fileNames = files.map((_file, index) => `file_${index}`)): Uint8Array {
  const fnt = saveFnt(new Folder({ files: fileNames, firstId: 0 }));
  const out = new Uint8Array(0x6000 + files.reduce((sum, file) => sum + 0x200 + file.length, 0));
  out.set([0x54, 0x45, 0x53, 0x54], 0);
  out.set([0x54, 0x45, 0x53, 0x54], 12);
  writeU32(out, 0x20, 0x4000);
  writeU32(out, 0x2c, 4);
  writeU32(out, 0x30, 0x4800);
  writeU32(out, 0x3c, 4);
  writeU32(out, 0x40, 0x5000);
  writeU32(out, 0x44, fnt.length);
  writeU32(out, 0x48, 0x5200);
  writeU32(out, 0x4c, files.length * 8);
  writeU32(out, 0x50, 0x4a00);
  writeU32(out, 0x54, 0);
  writeU32(out, 0x58, 0x4c00);
  writeU32(out, 0x5c, 0);
  writeU32(out, 0x84, 0x4000);
  out.set([1, 2, 3, 4], 0x4000);
  out.set([5, 6, 7, 8], 0x4800);
  out.set(fnt, 0x5000);
  let cursor = 0x5400;
  files.forEach((file, index) => {
    cursor = align(cursor, 0x200);
    writeU32(out, 0x5200 + index * 8, cursor);
    out.set(file, cursor);
    cursor += file.length;
    writeU32(out, 0x5200 + index * 8 + 4, cursor);
  });
  writeU32(out, 0x80, cursor);
  return out.slice(0, align(cursor, 4));
}

function makeTypeChartBytes(typeCount: number): Uint8Array {
  const chart = new Uint8Array(typeCount * typeCount);
  chart.fill(4);
  chart[5] = 2;
  chart[7] = 0;
  chart[typeCount] = 8;
  return chart;
}

function makeEarlyFimgNarc(bytes: Uint8Array): Uint8Array {
  const fatbSize = readU32(bytes, 0x14);
  const fntbOffset = 0x10 + fatbSize;
  const fntbSize = readU32(bytes, fntbOffset + 4);
  const fimgOffset = fntbOffset + fntbSize;
  const malformed = concatBytes([bytes.subarray(0, fimgOffset + 8), Uint8Array.of(0xaa, 0xbb, 0xcc, 0xdd), bytes.subarray(fimgOffset + 8)]);
  writeU32(malformed, fntbOffset + 4, fntbSize + 4);
  writeU32(malformed, 8, malformed.length);
  return malformed;
}

function makeCtrMapIncompatibleFntbNarc(bytes: Uint8Array): Uint8Array {
  const fatbSize = readU32(bytes, 0x14);
  const fntbOffset = 0x10 + fatbSize;
  const malformed = bytes.slice();
  writeU16(malformed, fntbOffset + 14, 0);
  return malformed;
}

function makeUnparseableCtrMapIncompatibleNarcLikeFile(): Uint8Array {
  const bytes = new Uint8Array(0x40);
  bytes.set([0x4e, 0x41, 0x52, 0x43], 0);
  writeU16(bytes, 4, 0xfeff);
  writeU16(bytes, 6, 2);
  writeU32(bytes, 8, bytes.length);
  writeU16(bytes, 0x0c, 0x10);
  writeU16(bytes, 0x0e, 3);
  bytes.set([0x42, 0x54, 0x41, 0x46], 0x10);
  writeU32(bytes, 0x14, 0x14);
  writeU32(bytes, 0x18, 1);
  bytes.set([0x42, 0x54, 0x4e, 0x46], 0x24);
  writeU32(bytes, 0x28, 0x10);
  writeU32(bytes, 0x2c, 8);
  writeU16(bytes, 0x30, 0);
  writeU16(bytes, 0x32, 0);
  return bytes;
}

function makeArm9WithModuleParams(): Uint8Array {
  const arm9 = new Uint8Array(0x6000);
  for (let offset = 0x4000; offset < arm9.length; offset += 1) arm9[offset] = 0x55;
  const moduleParamsOffset = 0xfb0;
  writeU32(arm9, moduleParamsOffset, 0x02009f00);
  writeU32(arm9, moduleParamsOffset + 4, 0x02009f00);
  writeU32(arm9, moduleParamsOffset + 8, 0x0200a000);
  writeU32(arm9, moduleParamsOffset + 0x0c, 0x0200a000);
  writeU32(arm9, moduleParamsOffset + 0x10, 0x02012000);
  writeU32(arm9, moduleParamsOffset + 0x14, 0x0200a000);
  arm9.set([0x21, 0x06, 0xc0, 0xde, 0xde, 0xc0, 0x06, 0x21], moduleParamsOffset + 0x1c);
  return arm9;
}

function packRows(format: FieldSpec[], rows: Array<Record<string, number>>): Uint8Array {
  const rowLength = format.reduce((sum, [size]) => sum + size, 0);
  const out = new Uint8Array(rowLength * rows.length);
  rows.forEach((row, rowIndex) => {
    let offset = rowIndex * rowLength;
    for (const [size, field] of format) {
      for (let i = 0; i < size; i += 1) out[offset + i] = Math.floor((row[field] ?? 0) / 2 ** (8 * i)) & 0xff;
      offset += size;
    }
  });
  return out;
}

function align(value: number, alignment: number): number {
  return (value + alignment - 1) & ~(alignment - 1);
}
