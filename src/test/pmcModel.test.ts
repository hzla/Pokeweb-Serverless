import { deepStrictEqual } from "node:assert";
import formEvolutionManifest from "../assets/codeinjection/formEvolutionManifest.json";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readAscii, readU16, readU32, writeU16, writeU32 } from "../nds/binary";
import { compressCode, decompressCode } from "../nds/codeCompression";
import { Folder, saveFnt } from "../nds/fnt";
import { NintendoDSRom } from "../nds/rom";
import { exportModifiedRom } from "../pokeweb/exportRom";
import { expandBundledPmcWorkHeap } from "../pokeweb/pmcHeapRuntime";
import { exportFrostCompatibleRom } from "../pokeweb/frostCompatibility";
import { ICON_PALETTE_RELOCATION_HEADER_SIZE, ICON_PALETTE_RELOCATION_MAGIC,
  BLACK_2_ICON_PALETTE_POINTER_OFFSET, WHITE_2_ICON_PALETTE_POINTER_OFFSET } from "../pokeweb/pokemonIconPaletteRuntime";
import {
  adoptExistingPmcInstall,
  detectBundledFormEvolutionDll,
  detectBundledBgmToggleDll,
  configureBundledBgmRuntime,
  detectBundledMainMenuSkipDll,
  detectBundledOverworldWeatherRuntime,
  detectPmcInstallFromRom,
  detectBundledDoubleBattleFixDll,
  detectWhite2UpgradeDlls,
  getPmcInstallStatus,
  getPmcUpdateConfirmationMessage,
  installBundledOverworldWeatherRuntime,
  installBundledBgmToggleDll,
  readBgmRuntimeConfig,
  installPmcBytes,
  installBundledPmc,
  expandPmcHeapAllocation,
  getPmcHeapExpansionStatus,
  listCodeInjectionDlls,
  PMC_OVERLAY_ID_PATH,
  PMC_OVERLAY_RESERVED_SIZE,
  PMC_OVERLAY_SIZE,
  PMC_PATCHES_KEEP_PATH,
  PMC_SYMBOL_PATH,
  OVERWORLD_WEATHER_RUNTIME_W2_FILENAME,
  prepareBw2FormEvolutionCodeInjection,
  prepareBw2TestBattleCodeInjection,
  stageCodeInjectionDll,
  validateCodeInjectionDll,
} from "../pokeweb/pmcModel";
import { repairRomNarcs } from "../pokeweb/romRepairModel";
import { parseRpm, writeRelocationDataByType, writeRpm } from "../pokeweb/rpm";
import type { ProjectState } from "../pokeweb/projectStore";

const pmcB2 = new Uint8Array(readFileSync(new URL("../assets/codeinjection/PMC_B2.rpm", import.meta.url)));
const pmcB2LegacyExpansion = new Uint8Array(readFileSync(new URL("../assets/codeinjection/PMC_B2_200.rpm", import.meta.url)));
const pmcB2Compact = new Uint8Array(readFileSync(new URL("../assets/codeinjection/PMC_B2_220.rpm", import.meta.url)));
const pmcW2 = new Uint8Array(readFileSync(new URL("../assets/codeinjection/PMC_W2.rpm", import.meta.url)));
const pmcW2LegacyExpansion = new Uint8Array(readFileSync(new URL("../assets/codeinjection/PMC_W2_200.rpm", import.meta.url)));
const pmcW2Compact = new Uint8Array(readFileSync(new URL("../assets/codeinjection/PMC_W2_220.rpm", import.meta.url)));
const doubleBattleFixB2 = new Uint8Array(readFileSync(new URL("../assets/codeinjection/DoubleBattleFixB2.dll", import.meta.url)));
const doubleBattleFixW2 = new Uint8Array(readFileSync(new URL("../assets/codeinjection/DoubleBattleFixW2.dll", import.meta.url)));
const mainMenuSkipB2 = new Uint8Array(readFileSync(new URL("../assets/codeinjection/MainMenuSkipB2.dll", import.meta.url)));
const mainMenuSkipW2 = new Uint8Array(readFileSync(new URL("../assets/codeinjection/MainMenuSkipW2.dll", import.meta.url)));
const formEvolutionB2 = new Uint8Array(readFileSync(new URL("../assets/codeinjection/FormEvolutionB2.dll", import.meta.url)));
const formEvolutionW2 = new Uint8Array(readFileSync(new URL("../assets/codeinjection/FormEvolutionW2.dll", import.meta.url)));
const bgmToggleB2 = new Uint8Array(readFileSync(new URL("../assets/codeinjection/BgmToggleB2.dll", import.meta.url)));
const bgmToggleW2 = new Uint8Array(readFileSync(new URL("../assets/codeinjection/BgmToggleW2.dll", import.meta.url)));
const overworldWeatherRuntimeW2 = new Uint8Array(readFileSync(new URL("../assets/codeinjection/PokewebOverworldWeatherW2.dll", import.meta.url)));

describe("PMC installer", () => {
  it("preserves edited signed intro overlays in normal and Frost exports", async () => {
    const sourceRom = new NintendoDSRom(makeBw2LikeRom());
    const table = sourceRom.arm9OverlayTable.slice();
    const files = new Map<number, Uint8Array>();
    for (const id of [162, 294]) {
      const image = new Uint8Array(0x800).fill(id);
      image[0x100] = 150;
      files.set(id, image);
      writeU32(table, id * 32 + 4, 0x021a0000);
      writeU32(table, id * 32 + 8, image.length);
      writeU32(table, id * 32 + 12, 0x80);
      writeU32(table, id * 32 + 16, 0x021a0020);
      writeU32(table, id * 32 + 20, 0x021a0040);
      writeU32(table, id * 32 + 28, 0x02000000);
    }
    const source = sourceRom.save({ arm9OverlayTable: table, files });
    const before = source.slice(), project = makeProject(source, "W2");
    project.overlays = Object.fromEntries([...files].map(([id, image]) => [id, image.slice()]));
    project.overlays[162]![0x104] = 25;
    project.patches = { dirtyOverlayIds: [162, 294], applied: {} };
    const normal = new NintendoDSRom(await exportModifiedRom(project));
    const exported = await exportModifiedRom(project, { frostCompatibility: true });
    const frost = new NintendoDSRom(exported);
    for (const id of [162, 294]) {
      const metadata = readU32(frost.arm9OverlayTable, id * 32 + 28);
      expect(metadata >>> 24).toBe(2);
      expect(frost.files[id]).toEqual(project.overlays[id]);
      expect(normal.files[id]).toEqual(frost.files[id]);
      expect(readU32(normal.arm9OverlayTable, id * 32 + 28)).toBe(metadata);
      expect(normal.loadArm9Overlays([id]).get(id)?.data).toEqual(project.overlays[id]);
      expect(frost.arm9OverlayTable.subarray(id * 32, id * 32 + 28)).toEqual(normal.arm9OverlayTable.subarray(id * 32, id * 32 + 28));
    }
    expect(frost.arm9).toEqual(normal.arm9);
    expect(frost.getFileByName("base.bin")).toEqual(normal.getFileByName("base.bin"));
    expect(exportFrostCompatibleRom(exported)).toEqual(exported);
    expect(source).toEqual(before);
    expect(project.overlays[162]).toEqual(normal.loadArm9Overlays([162]).get(162)?.data);
  });

  it.each([false, true])("preserves signed retail overlays and keeps PMC raw (Frost: %s)", async frostCompatibility => {
    const rom = new NintendoDSRom(makeBw2LikeRom());
    const table = rom.arm9OverlayTable.slice(), image = new Uint8Array(0x800).fill(0x52);
    writeU32(table, 162 * 32 + 8, image.length);
    writeU32(table, 162 * 32 + 28, 0x02000000);
    const source = rom.save({ arm9OverlayTable: table, files: new Map([[162, image]]) });
    const project = makeProject(source, "W2");
    installPmcBytes(project, pmcW2, source);
    const exported = await exportModifiedRom(project, { frostCompatibility });
    const frost = new NintendoDSRom(exported);
    expect(readU32(frost.arm9OverlayTable, 162 * 32 + 28) >>> 24).toBe(2);
    expect(frost.files[162]).toEqual(image);
    expect(readU32(frost.arm9OverlayTable, 344 * 32 + 28) >>> 24 & 1).toBe(0);
    const pmcFileId = readU32(frost.arm9OverlayTable, 344 * 32 + 24);
    expect(readAscii(frost.files[pmcFileId], 0, 4)).toBe("RPM0");
    expect(frost.files[pmcFileId]).toEqual(frost.getFileByName("overlay/overlay_0344.bin"));
    expect(detectPmcInstallFromRom(frost)?.pmc).toBeDefined();
    if (frostCompatibility) expect(exportFrostCompatibleRom(exported)).toEqual(exported);
  });

  it("preserves existing compressed overlays and incompressible raw images", () => {
    const rom = new NintendoDSRom(makeBw2LikeRom());
    const table = rom.arm9OverlayTable.slice();
    const compressed = compressCode(new Uint8Array(0x800).fill(0x71));
    const raw = Uint8Array.from({ length: 32 }, (_unused, i) => i);
    writeU32(table, 162 * 32 + 8, 0x800);
    writeU32(table, 162 * 32 + 28, compressed.length | 0x03000000);
    writeU32(table, 294 * 32 + 8, raw.length);
    writeU32(table, 294 * 32 + 28, 0x02000000);
    const source = rom.save({ arm9OverlayTable: table, files: new Map([[162, compressed], [294, raw]]) });
    expect(exportFrostCompatibleRom(source)).toBe(source);
  });

  it.each(["B", "W"] as const)("reimports and exports a %s PMC ROM in Frost's layout", async (version) => {
    const source = makeBw2LikeRom(238, new Folder({ files: ["base.bin"], firstId: 237 }), 237);
    source.set(new TextEncoder().encode(version === "B" ? "IRBO" : "IRAO"), 12);
    const retail = new NintendoDSRom(source);
    const table = new Uint8Array(238 * 32);
    table.set(retail.arm9OverlayTable);
    [237, 0x02217d20, PMC_OVERLAY_SIZE, PMC_OVERLAY_RESERVED_SIZE - PMC_OVERLAY_SIZE,
      0x02217d20, 0x02217d20, 238, 0].forEach((value, index) => writeU32(table, 237 * 32 + index * 4, value));
    const image = new Uint8Array(PMC_OVERLAY_SIZE);
    image.set(new TextEncoder().encode("RPM0"));
    const symbols = parseRpm(pmcB2);
    symbols.metadata.PMCGameID = version;
    symbols.metadata.PMCVersion = "13.2.4-bw1";
    const normalBytes = retail.save({ arm9OverlayTable: table, addedFiles: [
      { path: "overlay/overlay_0237.bin", bytes: image },
      { path: PMC_OVERLAY_ID_PATH, bytes: new TextEncoder().encode("237") },
      { path: PMC_SYMBOL_PATH, bytes: writeRpm(symbols) },
    ] });
    const normal = new NintendoDSRom(normalBytes);
    const reloaded = makeProject(normalBytes, "W2");
    reloaded.session.baseRom = "BW";
    reloaded.session.baseVersion = version;
    reloaded.codeInjection = detectPmcInstallFromRom(normal);
    const exported = await exportModifiedRom(reloaded, { frostCompatibility: true });
    const frost = new NintendoDSRom(exported);
    expect(frost.filenames.firstId).toBe(238);
    expect(frost.files.length).toBe(normal.files.length + 1);
    expect(readU32(frost.arm9OverlayTable, 237 * 32 + 24)).toBe(237);
    deepStrictEqual(frost.files[237], image);
    deepStrictEqual(frost.getFileByName("overlay/overlay_0237.bin"), image);
    expect(frost.fileId("base.bin")).toBe(238);
    deepStrictEqual(frost.arm9, normal.arm9);
    deepStrictEqual(frost.arm7, normal.arm7);
    expect(detectPmcInstallFromRom(frost)?.pmc?.gameId).toBe(version);
    expect(exportFrostCompatibleRom(exported)).toEqual(exported);
  });

  it.each(["B2", "W2"] as const)("exports %s in Frost's overlay-first layout without losing filenames or injected modules", async (version) => {
    const source = makeBw2LikeRom();
    if (version === "B2") source[14] = "E".charCodeAt(0);
    const project = makeProject(source, version);
    installPmcBytes(project, version === "B2" ? pmcB2 : pmcW2, source);
    stageCodeInjectionDll(project, `DoubleBattleFix${version}.dll`, version === "B2" ? doubleBattleFixB2 : doubleBattleFixW2);
    const normal = new NintendoDSRom(await exportModifiedRom(project));
    const exported = await exportModifiedRom(project, { frostCompatibility: true });
    const frost = new NintendoDSRom(exported);
    expect(frost.filenames.firstId).toBe(345);
    expect(frost.files.length).toBe(normal.files.length + 1);
    expect(frost.fileId("base.bin")).toBe(345);
    deepStrictEqual(frost.filenames.files, normal.filenames.files);
    deepStrictEqual(frost.arm9, normal.arm9);
    deepStrictEqual(frost.arm7, normal.arm7);
    deepStrictEqual(duplicateFntFileIds(frost.fntData), []);
    for (let row = 0; row < 345; row += 1) {
      expect(readU32(frost.arm9OverlayTable, row * 32 + 24)).toBe(row);
    }
    const checkPaths = (folder: Folder, prefix = "") => {
      for (const name of folder.files) {
        const path = prefix + name;
        deepStrictEqual(frost.getFileByName(path), normal.getFileByName(path));
        expect(frost.fileId(path)).toBe(normal.fileId(path) + 1);
      }
      for (const [name, child] of folder.folders) checkPaths(child, `${prefix}${name}/`);
    };
    checkPaths(normal.filenames);
    deepStrictEqual(frost.files[344], frost.getFileByName("overlay/overlay_0344.bin"));
    expect(detectPmcInstallFromRom(frost)?.modules?.some((module) => module.path === `patches/DoubleBattleFix${version}.dll`)).toBe(true);
    expect(exportFrostCompatibleRom(exported)).toEqual(exported);
    const reloaded = makeProject(exported, version);
    reloaded.codeInjection = detectPmcInstallFromRom(frost);
    const reexported = new NintendoDSRom(await exportModifiedRom(reloaded, { frostCompatibility: true }));
    expect(reexported.files.length).toBe(frost.files.length);
    expect(reexported.fileId("base.bin")).toBe(345);
    expect(readU32(reexported.arm9OverlayTable, 344 * 32 + 24)).toBe(344);
    expect(new NintendoDSRom(source).filenames.firstId).toBe(344);
    const diverged = new NintendoDSRom(exported);
    const changedPmc = diverged.files[344].slice();
    changedPmc[0x100] ^= 1;
    const conflicting = diverged.save({ files: new Map([[344, changedPmc]]) });
    expect(() => exportFrostCompatibleRom(conflicting)).toThrow(/copies differ/u);
    const conflictingProject = makeProject(conflicting, version);
    conflictingProject.codeInjection = detectPmcInstallFromRom(new NintendoDSRom(conflicting));
    await expect(exportModifiedRom(conflictingProject, { frostCompatibility: true })).rejects.toThrow(/copies differ/u);

    // A normal export/reinstallation can leave a stale anonymous copy while
    // the actual overlay already uses the updated named image.
    const namedId = diverged.fileId("overlay/overlay_0344.bin");
    const namedActiveTable = diverged.arm9OverlayTable.slice();
    writeU32(namedActiveTable, 344 * 32 + 24, namedId);
    const stale = diverged.save({ arm9OverlayTable: namedActiveTable, files: new Map([[344, changedPmc]]) });
    const recovered = new NintendoDSRom(exportFrostCompatibleRom(stale));
    expect(readU32(recovered.arm9OverlayTable, 344 * 32 + 24)).toBe(344);
    expect(recovered.files[344]).toEqual(recovered.getFileByName("overlay/overlay_0344.bin"));
    expect(recovered.getFileByName("overlay/overlay_0344.bin")).toEqual(diverged.getFileByName("overlay/overlay_0344.bin"));
    expect(exportFrostCompatibleRom(recovered.data)).toEqual(recovered.data);
    const staleProject = makeProject(stale, version);
    staleProject.codeInjection = detectPmcInstallFromRom(new NintendoDSRom(stale));
    const recoveredViaExport = new NintendoDSRom(await exportModifiedRom(staleProject, { frostCompatibility: true }));
    expect(recoveredViaExport.files[344]).toEqual(recoveredViaExport.getFileByName("overlay/overlay_0344.bin"));
  });

  it("leaves vanilla layout unchanged and rejects unfamiliar overlays or overlapping filenames", async () => {
    const source = makeBw2LikeRom();
    expect(exportFrostCompatibleRom(source)).toBe(source);
    const project = makeProject(source, "W2");
    installPmcBytes(project, pmcW2, source);
    const bytes = await exportModifiedRom(project);
    const bad = new NintendoDSRom(bytes);
    writeU32(bad.arm9OverlayTable, 24, 8);
    expect(() => exportFrostCompatibleRom(bad.save({ arm9OverlayTable: bad.arm9OverlayTable }))).toThrow(/rearranged/u);
    const overlapping = new NintendoDSRom(bytes);
    overlapping.filenames.folders.push(["invalid", new Folder({ firstId: 344, files: ["duplicate.bin"] })]);
    expect(() => exportFrostCompatibleRom(overlapping.save({ filenames: overlapping.filenames }))).toThrow(/overlap/u);
    const unknown = new NintendoDSRom(bytes);
    unknown.filenames.folders = unknown.filenames.folders.filter(([name]) => name !== "codeinjection");
    const invalidStartup = decompressCode(unknown.arm9);
    writeU16(invalidStartup, 0x0200400c - unknown.arm9RamAddress, 0x46c0);
    expect(() => exportFrostCompatibleRom(unknown.save({ arm9: invalidStartup, filenames: unknown.filenames }))).toThrow(/recognized/u);
  });

  it("parses bundled PMC metadata", () => {
    expect(parseRpm(pmcB2).metadata).toMatchObject({ PMCGameID: "B2", PMCVersion: "13.2.4" });
    expect(parseRpm(pmcW2).metadata).toMatchObject({ PMCGameID: "W2", PMCVersion: "13.2.4" });
  });

  it("updates the bookkeeping heap of an exported Black 2 install within its existing 200 KiB profile", async () => {
    await withBundledCodeInjectionFetch(async () => {
      const clean = makeBw2LikeRom();
      clean[14] = 69;
      const project = makeProject(clean, "B2");
      installPmcBytes(project, pmcB2LegacyExpansion, clean);
      stageCodeInjectionDll(project, "BgmToggleB2.dll", bgmToggleB2);
      const oldBytes = await exportModifiedRom(project);
      const old = new NintendoDSRom(oldBytes);
      const reopened = makeProject(oldBytes, "B2");
      reopened.arm9 = decompressCode(old.arm9);
      reopened.codeInjection = detectPmcInstallFromRom(old);
      expect(reopened.codeInjection?.pmc?.workHeapKiB).toBeUndefined();

      await installBundledPmc(reopened);
      expect(adoptExistingPmcInstall(reopened, oldBytes)).toBe(true);
      expect(reopened.codeInjection?.pmc?.workHeapKiB).toBe(6);
      const updated = new NintendoDSRom(await exportModifiedRom(reopened));
      expect(detectPmcInstallFromRom(updated)?.pmc).toMatchObject({ version: "13.2.4-heap200", workHeapKiB: 6 });
      expect(updated.arm9OverlayTable).toEqual(old.arm9OverlayTable);
      expect(updated.getFileByName("patches/BgmToggleB2.dll")).toEqual(bgmToggleB2);

      const oldCode = parseRpm(old.getFileByName("overlay/overlay_0344.bin")).code;
      const newCode = parseRpm(updated.getFileByName("overlay/overlay_0344.bin")).code;
      const initializer = parseRpm(pmcB2).symbols.find(s => s.name?.includes("fwk10Initialize"))!;
      expect(readU16(newCode, initializer.address)).toBe(0x22c0);
      newCode[initializer.address] = 0x80;
      expect(newCode).toEqual(oldCode);
    });
  });

  it.each(["B2", "W2"] as const)("expands %s only on request and preserves installed patch bytes and update preference", async version => {
    await withBundledCodeInjectionFetch(async () => {
      const bytes = makeBw2LikeRom(); if (version === "B2") bytes[14] = 69;
      const project = makeProject(bytes, version); project.romInfo.idCode = version === "B2" ? "IREO" : "IRDO";
      expect(getPmcHeapExpansionStatus(project)).toMatchObject({ available: false, expanded: false });
      await installBundledPmc(project);
      expect(getPmcInstallStatus(project)).toMatchObject({ version: "13.2.4" });
      expect(getPmcHeapExpansionStatus(project)).toMatchObject({ available: true, expanded: false });
      for (const [name, dll] of [[`MainMenuSkip${version}.dll`, version === "B2" ? mainMenuSkipB2 : mainMenuSkipW2], [`BgmToggle${version}.dll`, version === "B2" ? bgmToggleB2 : bgmToggleW2]] as const) stageCodeInjectionDll(project, name, dll);
      const patchBytes = structuredClone(Object.entries(project.fileSystem!.additions!).filter(([path]) => path.startsWith("patches/")));
      await expandPmcHeapAllocation(project);
      expect(getPmcHeapExpansionStatus(project)).toMatchObject({ available: false, expanded: true });
      expect(getPmcInstallStatus(project)).toMatchObject({ version: "13.2.4-heap220" });
      for (const [path, dll] of patchBytes) expect(project.fileSystem!.additions![path]).toEqual(dll);
      const state = structuredClone(project.fileSystem);
      await expandPmcHeapAllocation(project); expect(project.fileSystem).toEqual(state);
      await installBundledPmc(project); expect(getPmcHeapExpansionStatus(project).expanded).toBe(true);
      const rom = new NintendoDSRom(await exportModifiedRom(project));
      const reopened = makeProject(rom.save(), version); reopened.romInfo.idCode = rom.idCode; reopened.arm9 = decompressCode(rom.arm9); reopened.codeInjection = detectPmcInstallFromRom(rom);
      expect(getPmcHeapExpansionStatus(reopened)).toMatchObject({ available: false, expanded: true });
      await expandPmcHeapAllocation(reopened);
      for (const [path, dll] of patchBytes) expect(rom.getFileByName(path)).toEqual(dll);
    });
  });

  it.each(["B2", "W2"] as const)("upgrades an exported 200 KiB %s install and round-trips both reservation layouts", async version => {
    await withBundledCodeInjectionFetch(async () => {
      const clean = makeBw2LikeRom();
      if (version === "B2") clean[14] = 69;
      const project = makeProject(clean, version);
      const legacy = version === "B2" ? expandBundledPmcWorkHeap(pmcB2LegacyExpansion, 5) : pmcW2LegacyExpansion;
      installPmcBytes(project, legacy, clean);
      const dllName = `BgmToggle${version}.dll`;
      const dll = version === "B2" ? bgmToggleB2 : bgmToggleW2;
      stageCodeInjectionDll(project, dllName, dll);
      const oldBytes = await exportModifiedRom(project);
      const oldRom = new NintendoDSRom(oldBytes);
      const row = 344 * 32;
      expect(readU32(oldRom.arm9OverlayTable, row + 12)).toBe(0x5000);
      const reopened = makeProject(oldBytes, version);
      reopened.arm9 = decompressCode(oldRom.arm9);
      reopened.codeInjection = detectPmcInstallFromRom(oldRom);
      expect(getPmcHeapExpansionStatus(reopened)).toMatchObject({ available: true, capKiB: 200, targetCapKiB: 220 });
      await expandPmcHeapAllocation(reopened);
      const compactBytes = await exportModifiedRom(reopened);
      const compact = new NintendoDSRom(compactBytes);
      const base = readU32(oldRom.arm9OverlayTable, row + 4);
      expect(readU32(compact.arm9OverlayTable, row + 4)).toBe(base);
      expect(readU32(compact.arm9OverlayTable, row + 8)).toBe(0x3000);
      expect(readU32(compact.arm9OverlayTable, row + 12)).toBe(0);
      const arenaLiteral = version === "B2" ? 0x0207b3f0 : 0x0207b41c;
      expect(readU32(decompressCode(compact.arm9), arenaLiteral - compact.arm9RamAddress)).toBe(base + 0x3000);
      expect(compact.getFileByName(`patches/${dllName}`)).toEqual(dll);
      const frost = new NintendoDSRom(exportFrostCompatibleRom(compactBytes));
      expect(readU32(frost.arm9OverlayTable, row + 12)).toBe(0);
      expect(getPmcUpdateConfirmationMessage(reopened, compactBytes)).toBeUndefined();

      const damaged = compact.arm9OverlayTable.slice();
      writeU32(damaged, row + 12, 0x5000);
      const repaired = new NintendoDSRom(repairRomNarcs(compact.save({ arm9OverlayTable: damaged })).bytes);
      expect(readU32(repaired.arm9OverlayTable, row + 12)).toBe(0);
      expect(repaired.arm9).toEqual(compact.arm9);
    });
  });

  it("rejects the compact bundle on another game or revision and detects an overlapping startup arena", async () => {
    const clean = makeBw2LikeRom();
    clean[30] = 1;
    expect(() => installPmcBytes(makeProject(clean, "W2"), pmcW2Compact, clean)).toThrow(/revision-0/);
    const white = clean.slice();
    white.set(new TextEncoder().encode("IRAO"), 12);
    const bw1 = makeProject(white, "W2");
    bw1.session.baseRom = "BW";
    bw1.session.baseVersion = "W";
    expect(() => installPmcBytes(bw1, pmcW2Compact, white)).toThrow(/revision-0/);
    white[30] = 0;
    expect(() => installPmcBytes(bw1, pmcB2Compact, white)).toThrow(/matching/);
    expect(() => installPmcBytes(bw1, pmcW2Compact, white)).toThrow(/main boot hook/);
    clean[30] = 0;
    const project = makeProject(clean, "W2");
    expect(() => installPmcBytes(project, pmcB2Compact, clean)).toThrow(/matching/);
    const installed = installPmcBytes(project, pmcW2Compact, clean);
    writeU32(project.arm9, 0x7b41c, installed.overlayBaseAddress + 0x2800);
    await expect(exportModifiedRom(project)).rejects.toThrow(/overlaps the native startup arena/);
  });

  it.each([
    ["B2", pmcB2, BLACK_2_ICON_PALETTE_POINTER_OFFSET, 0x0207b3f0],
    ["W2", pmcW2LegacyExpansion, WHITE_2_ICON_PALETTE_POINTER_OFFSET, 0x0207b41c],
  ] as const)("preserves a relocated %s icon palette when upgrading a legacy PMC reservation", async (version, bundle, pointerOffset, arenaLiteral) => {
    await withBundledCodeInjectionFetch(async () => {
      const clean = makeBw2LikeRom();
      if (version === "B2") clean[14] = 69;
      const project = makeProject(clean, version);
      const { overlayBaseAddress } = installPmcBytes(project, bundle, clean);
      const ram = new NintendoDSRom(clean).arm9RamAddress;
      const marker = overlayBaseAddress + PMC_OVERLAY_RESERVED_SIZE - ram;
      const table = marker + ICON_PALETTE_RELOCATION_HEADER_SIZE;
      const capacity = 20;
      const relocated = new Uint8Array(table + capacity);
      relocated.set(project.arm9);
      relocated.set(ICON_PALETTE_RELOCATION_MAGIC, marker);
      writeU32(relocated, marker + 8, capacity);
      writeU32(relocated, marker + 12, pointerOffset);
      relocated.fill(0x21, table);
      writeU32(relocated, pointerOffset, ram + table);
      const arenaOffset = arenaLiteral - ram;
      writeU32(relocated, arenaOffset, ram + relocated.length);
      project.arm9 = relocated;
      const oldBytes = await exportModifiedRom(project);
      const oldRom = new NintendoDSRom(oldBytes);
      const reopened = makeProject(oldBytes, version);
      reopened.arm9 = decompressCode(oldRom.arm9);
      reopened.codeInjection = detectPmcInstallFromRom(oldRom);

      const overlapping = { ...reopened, arm9: reopened.arm9.slice() };
      overlapping.arm9[overlayBaseAddress - ram + 4] = 1;
      await expect(expandPmcHeapAllocation(overlapping)).rejects.toThrow(/unrecognized changes/);

      await expandPmcHeapAllocation(reopened);
      const compactBytes = await exportModifiedRom(reopened);
      const compact = new NintendoDSRom(compactBytes);
      const arm9 = decompressCode(compact.arm9);
      expect(readU32(arm9, pointerOffset)).toBe(ram + table);
      expect(arm9.subarray(marker)).toEqual(relocated.subarray(marker));
      const heapStart = ram + align(relocated.length, 32);
      expect(readU32(arm9, arenaOffset)).toBe(heapStart);
      expect(readU32(compact.getFileByName("overlay/overlay_0344.bin"), 0x3c)).toBe(heapStart);
      expect(readU32(compact.arm9OverlayTable, 344 * 32 + 4)).toBe(overlayBaseAddress);
      expect(readU32(compact.arm9OverlayTable, 344 * 32 + 8)).toBe(PMC_OVERLAY_SIZE);
      expect(readU32(compact.arm9OverlayTable, 344 * 32 + 12)).toBe(0);
      const frost = new NintendoDSRom(exportFrostCompatibleRom(compactBytes));
      expect(decompressCode(frost.arm9)).toEqual(arm9);
      expect(getPmcHeapExpansionStatus({ ...reopened, originalRomBytes: compactBytes,
        codeInjection: detectPmcInstallFromRom(compact) })).toMatchObject({ available: false, capKiB: 220 });
    });
  });

  it.each(["loader", "hook", "conflicting DLL"])("rejects an unrecognized PMC %s atomically", async damage => {
    await withBundledCodeInjectionFetch(async () => {
      const bytes = makeBw2LikeRom(), project = makeProject(bytes, "W2"); project.romInfo.idCode = "IRDO";
      installPmcBytes(project, pmcW2, bytes);
      if (damage === "loader") project.fileSystem!.additions!["overlay/overlay_0344.bin"][0x100] ^= 1;
      else if (damage === "hook") project.arm9[0x400e] ^= 1;
      else {
        const symbols = parseRpm(project.fileSystem!.additions![PMC_SYMBOL_PATH]);
        const allocator = symbols.symbols.find(s => s.name?.endsWith("CreateSystemAllocatorEv"))!;
        const dll = writeRpm({ code: new Uint8Array(4), bssSize: 0, baseAddress: 0, metadata: {}, symbols: [{ name: "conflict", address: 0, size: 4, type: "FUNCTION_THM", attributes: 1 }], relocations: [{ target: { module: "344", address: symbols.baseAddress + 32 + allocator.address + 32, type: "THUMB_BRANCH" }, sourceSymbolIndex: 0 }] }, { ident: "DLXF" });
        stageCodeInjectionDll(project, "conflict.dll", dll);
      }
      const before = structuredClone({ arm9: project.arm9, fileSystem: project.fileSystem, codeInjection: project.codeInjection, actionChangelog: project.actionChangelog });
      await expect(expandPmcHeapAllocation(project)).rejects.toThrow(/unrecognized|conflict/);
      expect({ arm9: project.arm9, fileSystem: project.fileSystem, codeInjection: project.codeInjection, actionChangelog: project.actionChangelog }).toEqual(before);
    });
  });

  it("does not double-count BSS when writing a packed code RPM", () => {
    const rpm = {
      code: Uint8Array.of(1, 2, 3, 4),
      bssSize: 0x10,
      baseAddress: 0,
      symbols: [],
      relocations: [],
      metadata: {},
    };

    const packed = writeRpm(rpm, { writeBss: true });

    expect(readU32(packed, 4)).toBe(packed.length);
  });

  it("writes Thumb BLX when a Thumb relocation targets ARM code", () => {
    const rpm = makeRelocationRpm("FUNCTION_ARM", 0x02001000);
    const out = new Uint8Array(4);

    writeRelocationDataByType(rpm, rpm.relocations[0]!, out, 0x02100000, 0x02100000);

    expect(readU16(out, 2) & 0xf800).toBe(0xe800);
  });

  it.each([
    [0x0200400e, 0x02075cac], [0x02004016, 0x02079264],
    [0x0200400c, 0x02075cac], [0x02100002, 0x02001000], [0x02100000, 0x02001000],
  ])("encodes an aligned ARM call from %i to %i", (from, target) => {
    const rpm = makeRelocationRpm("FUNCTION_ARM", target);
    const out = new Uint8Array(4);
    writeRelocationDataByType(rpm, rpm.relocations[0]!, out, from, from);
    const high = readU16(out, 0), low = readU16(out, 2);
    expect(low & 0xf801).toBe(0xe800);
    const delta = (((high & 0x7ff) << 12 | (low & 0x7ff) << 1) << 9) >> 9;
    expect(((from + 4) & ~3) + delta).toBe(target);
  });

  it("rejects a halfword-aligned ARM target", () => {
    const rpm = makeRelocationRpm("FUNCTION_ARM", 0x02001002);
    expect(() => writeRelocationDataByType(rpm, rpm.relocations[0]!, new Uint8Array(4), 0x02100000, 0x02100000)).toThrow(/misaligned/);
  });

  it("keeps Thumb BL when a Thumb relocation targets Thumb code", () => {
    const rpm = makeRelocationRpm("FUNCTION_THM", 0x02001000);
    const out = new Uint8Array(4);

    writeRelocationDataByType(rpm, rpm.relocations[0]!, out, 0x02100000, 0x02100000);

    expect(readU16(out, 2) & 0xf800).toBe(0xf800);
  });

  it("rejects a bundled PMC binary for the wrong BW2 version", () => {
    const romBytes = makeBw2LikeRom();
    const project = makeProject(romBytes, "W2");
    expect(() => installPmcBytes(project, pmcB2, romBytes)).toThrow(/for B2/u);
  });

  it("stages a CTRMap-compatible PMC overlay and exports its overlay table entry", async () => {
    const romBytes = makeBw2LikeRom();
    const project = makeProject(romBytes, "W2");

    const result = installPmcBytes(project, pmcW2, romBytes);
    expect(result.overlayId).toBe(344);
    expect(getPmcInstallStatus(project)).toMatchObject({ installed: true, overlayId: 344, version: "13.2.4" });

    const overlayBytes = project.fileSystem?.additions?.["overlay/overlay_0344.bin"];
    expect(overlayBytes).toBeTruthy();
    expect(readAscii(overlayBytes!, overlayBytes!.length - 0x10, 4)).toBe("OVL0");
    expect(new TextDecoder().decode(project.fileSystem?.additions?.[PMC_OVERLAY_ID_PATH])).toBe("344");
    expect(project.fileSystem?.additions?.[PMC_SYMBOL_PATH]?.length).toBeGreaterThan(0);
    expect(readU32(project.arm9, 0x400c)).not.toBe(0);

    const exported = await exportModifiedRom(project);
    const rom = new NintendoDSRom(exported);
    const overlayEntry = 344 * 32;
    const overlayFileId = rom.fileId("overlay/overlay_0344.bin");
    const fatOffset = readU32(exported, 0x48);
    expect(rom.arm9OverlayTable.length).toBe(345 * 32);
    expect(readU16(rom.fntData, 4)).toBe(344);
    deepStrictEqual(rom.filenames.files, ["base.bin"]);
    deepStrictEqual(duplicateFntFileIds(rom.fntData), []);
    expect(readU32(rom.arm9OverlayTable, overlayEntry)).toBe(344);
    expect(readU32(rom.arm9OverlayTable, overlayEntry + 8)).toBe(PMC_OVERLAY_SIZE);
    expect(readU32(rom.arm9OverlayTable, overlayEntry + 12)).toBe(0x5000);
    expect(readU32(rom.arm9OverlayTable, overlayEntry + 24)).toBe(overlayFileId);
    expect(rom.filenames.idOf("base.bin")).toBe(344);
    deepStrictEqual([...rom.files[344]], [344 & 0xff]);
    expect(overlayFileId).toBeGreaterThan(344);
    expect(readU32(exported, fatOffset + overlayFileId * 8)).toBeLessThan(readU32(exported, fatOffset + 344 * 8));
    expect(new TextDecoder().decode(rom.getFileByName(PMC_OVERLAY_ID_PATH))).toBe("344");
    expect(new TextDecoder().decode(rom.getFileByName(PMC_PATCHES_KEEP_PATH))).toBe("pokeweb");
    expect(readAscii(rom.getFileByName("overlay/overlay_0344.bin"), 0x2ff0, 4)).toBe("OVL0");
    expect(readU32(project.arm9, 0x7b41c)).toBe(result.overlayBaseAddress + 0x8000);
  });

  it("repairs a legacy short-read PMC overlay row on every later export", async () => {
    const romBytes = makeBw2LikeRom();
    const installedProject = makeProject(romBytes, "W2");
    installPmcBytes(installedProject, pmcW2, romBytes);
    const installedBytes = await exportModifiedRom(installedProject);
    const installedRom = new NintendoDSRom(installedBytes);
    const overlayId = 344;
    const overlayEntry = overlayId * 32;

    const legacyTable = installedRom.arm9OverlayTable.slice();
    writeU32(legacyTable, overlayEntry + 8, PMC_OVERLAY_RESERVED_SIZE);
    writeU32(legacyTable, overlayEntry + 12, 0);
    const legacyBytes = installedRom.save({ arm9OverlayTable: legacyTable });

    // Simulate an old serialized project that did not retain PMC metadata.
    const reopenedProject = makeProject(legacyBytes, "W2");
    reopenedProject.codeInjection = undefined;
    const repairedRom = new NintendoDSRom(await exportModifiedRom(reopenedProject));

    expect(readU32(repairedRom.arm9OverlayTable, overlayEntry + 8)).toBe(PMC_OVERLAY_SIZE);
    expect(readU32(repairedRom.arm9OverlayTable, overlayEntry + 12)).toBe(0x5000);
    expect(repairedRom.fileId("base.bin")).toBe(344);
  });

  it("restores retail root FNT names erased by legacy PMC exports", async () => {
    const retailNames = ["skb.narc", "soundstatus.narc", "swan_sound_data.sdat"];
    const romBytes = makeBw2LikeRom(347, new Folder({ files: retailNames, firstId: 344 }));
    const installedProject = makeProject(romBytes, "W2");
    installPmcBytes(installedProject, pmcW2, romBytes);
    const installedRom = new NintendoDSRom(await exportModifiedRom(installedProject));

    const legacyBytes = installedRom.save({
      arm9OverlayTable: installedRom.arm9OverlayTable,
      alignFntFirstFileToArm9OverlayCount: true,
    });
    const legacyRom = new NintendoDSRom(legacyBytes);
    deepStrictEqual(legacyRom.filenames.files, []);
    expect(legacyRom.filenames.firstId).toBe(345);

    const reopenedProject = makeProject(legacyBytes, "W2");
    reopenedProject.codeInjection = undefined;
    const repairedRom = new NintendoDSRom(await exportModifiedRom(reopenedProject));

    deepStrictEqual(repairedRom.filenames.files, retailNames);
    expect(retailNames.map((name) => repairedRom.fileId(name))).toEqual([344, 345, 346]);
  });

  it("repairs legacy PMC layout and root names through the standalone Repair ROM tool", async () => {
    const retailNames = ["skb.narc", "soundstatus.narc", "swan_sound_data.sdat"];
    const romBytes = makeBw2LikeRom(347, new Folder({ files: retailNames, firstId: 344 }));
    const installedProject = makeProject(romBytes, "W2");
    installPmcBytes(installedProject, pmcW2, romBytes);
    const installedBytes = await exportModifiedRom(installedProject);
    const installedRom = new NintendoDSRom(installedBytes);
    const overlayEntry = 344 * 32;

    // A valid PMC ROM must not be mistaken for the generic Frost FNT mismatch.
    const unchanged = repairRomNarcs(installedBytes);
    expect(unchanged.headerRepair).toBeUndefined();
    deepStrictEqual(new NintendoDSRom(unchanged.bytes).filenames.files, retailNames);

    const legacyTable = installedRom.arm9OverlayTable.slice();
    writeU32(legacyTable, overlayEntry + 8, PMC_OVERLAY_RESERVED_SIZE);
    writeU32(legacyTable, overlayEntry + 12, 0);
    const legacyBytes = installedRom.save({
      arm9OverlayTable: legacyTable,
      alignFntFirstFileToArm9OverlayCount: true,
    });

    const result = repairRomNarcs(legacyBytes);
    const repairedRom = new NintendoDSRom(result.bytes);
    expect(result.headerRepair?.reasons).toEqual(["legacy_pmc_overlay_layout", "legacy_pmc_root_fnt"]);
    expect(readU32(repairedRom.arm9OverlayTable, overlayEntry + 8)).toBe(PMC_OVERLAY_SIZE);
    expect(readU32(repairedRom.arm9OverlayTable, overlayEntry + 12)).toBe(0x5000);
    deepStrictEqual(repairedRom.filenames.files, retailNames);
    expect(retailNames.map((name) => repairedRom.fileId(name))).toEqual([344, 345, 346]);
    expect(repairRomNarcs(result.bytes).headerRepair).toBeUndefined();
  });

  it("places a new PMC overlay after ARM9 data reserved by an earlier patch", () => {
    const romBytes = makeBw2LikeRom();
    const project = makeProject(romBytes, "W2");
    project.arm9 = new Uint8Array(0x1fb540);

    const result = installPmcBytes(project, pmcW2, romBytes);

    expect(result.overlayBaseAddress).toBe(0x021fb540);
    expect(readU32(project.arm9, 0x7b41c)).toBe(result.overlayBaseAddress + 0x8000);
  });

  it("skips the PMC keep marker when patches already has files before later ROMFS entries", async () => {
    const romBytes = makeBw2LikeRom(
      347,
      new Folder({
        files: ["base.bin"],
        firstId: 344,
        folders: [
          ["patches", new Folder({ files: ["Existing.dll"], firstId: 345 })],
          ["zz_pokeweb_pwan", new Folder({ files: ["pwan.narc"], firstId: 346 })],
        ],
      }),
    );
    const project = makeProject(romBytes, "W2");

    installPmcBytes(project, pmcW2, romBytes);
    expect(project.fileSystem?.additions?.[PMC_PATCHES_KEEP_PATH]).toBeUndefined();

    const exported = await exportModifiedRom(project);
    const rom = new NintendoDSRom(exported);

    expect(rom.fileId("patches/Existing.dll")).toBe(345);
    expect(rom.fileId("zz_pokeweb_pwan/pwan.narc")).toBe(346);
    expect(rom.filenames.idOf(PMC_PATCHES_KEEP_PATH)).toBeUndefined();
  });

  it("prunes stale staged PMC keep markers during export for non-tail patches folders", async () => {
    const romBytes = makeBw2LikeRom(
      347,
      new Folder({
        files: ["base.bin"],
        firstId: 344,
        folders: [
          ["patches", new Folder({ files: ["Existing.dll"], firstId: 345 })],
          ["zz_pokeweb_pwan", new Folder({ files: ["pwan.narc"], firstId: 346 })],
        ],
      }),
    );
    const project = makeProject(romBytes, "W2");
    project.fileSystem = {
      replacements: {},
      additions: { [PMC_PATCHES_KEEP_PATH]: new TextEncoder().encode("pokeweb") },
    };

    const exported = await exportModifiedRom(project);
    const rom = new NintendoDSRom(exported);

    expect(project.fileSystem.additions?.[PMC_PATCHES_KEEP_PATH]).toBeUndefined();
    expect(rom.fileId("patches/Existing.dll")).toBe(345);
    expect(rom.fileId("zz_pokeweb_pwan/pwan.narc")).toBe(346);
    expect(rom.filenames.idOf(PMC_PATCHES_KEEP_PATH)).toBeUndefined();
  });

  it("inserts new patch DLLs into an existing non-tail patches folder", async () => {
    const romBytes = makeBw2LikeRom(
      347,
      new Folder({
        files: ["base.bin"],
        firstId: 344,
        folders: [
          ["patches", new Folder({ files: ["Existing.dll"], firstId: 345 })],
          ["zz_pokeweb_pwan", new Folder({ files: ["pwan.narc"], firstId: 346 })],
        ],
      }),
    );
    const project = makeProject(romBytes, "W2");
    installPmcBytes(project, pmcW2, romBytes);
    stageCodeInjectionDll(project, "NewPatch.dll", makeDllFromRpm(pmcW2), "patches");

    const exported = await exportModifiedRom(project);
    const rom = new NintendoDSRom(exported);
    const overlayEntry = 344 * 32;
    const overlayFileId = rom.fileId("overlay/overlay_0344.bin");

    expect(rom.fileId("patches/Existing.dll")).toBe(345);
    expect(rom.fileId("patches/NewPatch.dll")).toBe(346);
    expect(rom.fileId("zz_pokeweb_pwan/pwan.narc")).toBe(347);
    expect(readAscii(rom.getFileByName("patches/NewPatch.dll"), 0, 4)).toBe("DLXF");
    expect(readU32(rom.arm9OverlayTable, overlayEntry + 24)).toBe(overlayFileId);
  });

  it("stages built DLXF patch and library DLLs after PMC is installed", async () => {
    const romBytes = makeBw2LikeRom();
    const project = makeProject(romBytes, "W2");
    installPmcBytes(project, pmcW2, romBytes);
    const dll = makeDllFromRpm(pmcW2);

    const patch = stageCodeInjectionDll(project, "../My Patch.dll", dll, "patches");
    const library = stageCodeInjectionDll(project, "Helper", dll, "lib");

    expect(patch.path).toBe("patches/My Patch.dll");
    expect(library.path).toBe("lib/Helper.dll");
    expect(listCodeInjectionDlls(project).map((module) => module.path)).toEqual(["patches/My Patch.dll", "lib/Helper.dll"]);

    const exported = await exportModifiedRom(project);
    const rom = new NintendoDSRom(exported);
    expect(readAscii(rom.getFileByName("patches/My Patch.dll"), 0, 4)).toBe("DLXF");
    expect(readAscii(rom.getFileByName("lib/Helper.dll"), 0, 4)).toBe("DLXF");
  });

  it("updates an embedded DLL by file ID when persisted project state no longer holds the ROM bytes", () => {
    const source = new NintendoDSRom(makeBw2LikeRom(
      346,
      new Folder({
        files: ["base.bin"],
        firstId: 344,
        folders: [["patches", new Folder({ files: ["Existing.dll"], firstId: 345 })]],
      }),
    ));
    const oldDll = makeDllFromRpm(pmcW2);
    source.files[345] = oldDll;
    const romBytes = source.save();
    const project = makeProject(romBytes, "W2");
    delete project.originalRomBytes;
    project.codeInjection = {
      pmc: { overlayId: 344, overlayPath: "overlay/overlay_0344.bin" },
    };
    project.fileSystem = {
      replacements: {},
      additions: { "patches/Existing.dll": oldDll },
    };
    const updatedDll = oldDll.slice();
    updatedDll[updatedDll.length - 1] ^= 0x5a;

    stageCodeInjectionDll(project, "Existing.dll", updatedDll, "patches", romBytes);

    deepStrictEqual(project.fileSystem.additions, {});
    deepStrictEqual(project.fileSystem.replacements[345], updatedDll);
    expect(project.codeInjection.modules?.map((module) => module.path)).toEqual(["patches/Existing.dll"]);
  });

  it("lists DLXF DLLs already present in a reimported ROM filesystem", async () => {
    const romBytes = makeBw2LikeRom();
    const project = makeProject(romBytes, "W2");
    installPmcBytes(project, pmcW2, romBytes);
    const dll = makeDllFromRpm(pmcW2);
    stageCodeInjectionDll(project, "My Patch.dll", dll, "patches");
    stageCodeInjectionDll(project, "Helper.dll", dll, "lib");

    const exported = await exportModifiedRom(project);
    const reimportedRom = new NintendoDSRom(exported);
    const reimportedProject = makeProject(exported, "W2");
    reimportedProject.codeInjection = detectPmcInstallFromRom(reimportedRom);

    expect(listCodeInjectionDlls(reimportedProject).map((module) => module.path)).toEqual(["lib/Helper.dll", "patches/My Patch.dll"]);
    expect(reimportedProject.codeInjection?.modules?.map((module) => module.path)).toEqual(["lib/Helper.dll", "patches/My Patch.dll"]);
  });

  it("detects White2Upgrade DLLs from staged or reimported code injection modules", async () => {
    const romBytes = makeBw2LikeRom();
    const project = makeProject(romBytes, "W2");
    installPmcBytes(project, pmcW2, romBytes);
    stageCodeInjectionDll(project, "White2Upgrade.dll", makeDllFromRpm(pmcW2), "patches");

    expect(detectWhite2UpgradeDlls(project)).toBe(true);

    const reimportedRom = new NintendoDSRom(await exportModifiedRom(project));
    const reimportedProject = makeProject(reimportedRom.save(), "W2");
    reimportedProject.codeInjection = detectPmcInstallFromRom(reimportedRom);

    expect(detectWhite2UpgradeDlls(reimportedProject)).toBe(true);
    expect(reimportedProject.codeInjection?.modules?.map((module) => module.path)).toContain("patches/White2Upgrade.dll");
  });

  it("recognizes the bundled single-NPC double battle fix DLL", () => {
    const romBytes = makeBw2LikeRom();
    const project = makeProject(romBytes, "W2");
    installPmcBytes(project, pmcW2, romBytes);

    expect(detectBundledDoubleBattleFixDll(project)).toBe("unpatched");
    stageCodeInjectionDll(project, "DoubleBattleFixW2.dll", doubleBattleFixW2, "patches");

    expect(detectBundledDoubleBattleFixDll(project)).toBe("patched");
    expect(parseRpm(doubleBattleFixW2, { allowedMagics: ["DLXF"] }).metadata).toMatchObject({ PMCModulePriority: 4 });
  });

  it("bundles and recognizes the White 2 overworld weather runtime", () => {
    const romBytes = makeBw2LikeRom();
    const project = makeProject(romBytes, "W2");
    installPmcBytes(project, pmcW2, romBytes);

    expect(readAscii(overworldWeatherRuntimeW2, 0, 4)).toBe("DLXF");
    expect(readU32(overworldWeatherRuntimeW2, 4)).toBeGreaterThanOrEqual(0x2ea0);
    const runtime = parseRpm(overworldWeatherRuntimeW2, { allowedMagics: ["DLXF"] });
    expect(new TextDecoder().decode(runtime.code)).toContain("PWTH-W2-RUNTIME-ABI5");
    expect(new TextDecoder().decode(runtime.code)).toContain("5.0.0");
    expect(runtime.symbols.map((symbol) => symbol.name)).toEqual(expect.arrayContaining([
      "PWW_OverworldWeatherRuntimeAbi",
      "PWW_OverworldWeatherRegistryFormat",
      "PWW_OverworldWeatherRuntimeSignature",
      "PWW_WeatherDispatchTable",
      "PWW_ReloadWeatherRegistry",
    ]));
    expect(runtime.symbols.filter((symbol) => (symbol.attributes & 4) !== 0)).toEqual([]);
    expect([...new Set(runtime.relocations
      .filter((relocation) => relocation.target.module !== "base")
      .map((relocation) => relocation.target.module))]).toEqual(["36"]);
    expect(runtime.relocations.filter((relocation) =>
      relocation.target.type === "FULL_COPY" && relocation.target.module === "36",
    ).map((relocation) => relocation.target.address).sort((left, right) => left - right)).toEqual([
      0x02180e0a, 0x0219923c, 0x02199240, 0x02199364, 0x02199368, 0x021993dc,
    ]);
    const zoneSentinelPatch = runtime.symbols.find((symbol) => symbol.name === "FULL_COPY_36_0x2180E0A");
    const setHook = runtime.symbols.find((symbol) => symbol.name === "THUMB_BRANCH_36_0x21991E0");
    const taskStartHook = runtime.symbols.find((symbol) => symbol.name === "THUMB_BRANCH_36_0x2199658");
    const lightChangeHook = runtime.symbols.find((symbol) => symbol.name === "THUMB_BRANCH_36_0x2199774");
    const lightSetHook = runtime.symbols.find((symbol) => symbol.name === "THUMB_BRANCH_36_0x2199780");
    const dispatchLiteralPatches = runtime.symbols.filter((symbol) =>
      symbol.name?.startsWith("FULL_COPY_36_0x2199") && symbol.size === 4,
    );
    expect(zoneSentinelPatch).toBeDefined();
    expect(setHook).toBeDefined();
    expect(taskStartHook).toBeDefined();
    expect(lightChangeHook).toBeDefined();
    expect(lightSetHook).toBeDefined();
    expect(dispatchLiteralPatches).toHaveLength(5);
    expect(dispatchLiteralPatches.every((symbol) => (symbol.address & 3) === 0)).toBe(true);
    deepStrictEqual([...runtime.code.subarray(zoneSentinelPatch!.address, zoneSentinelPatch!.address + 4)], [0xc0, 0x46, 0xc0, 0x46]);
    expect(readU16(runtime.code, setHook!.address + 18)).toBe(0x0005); // movs r5, r0
    expect(readU16(runtime.code, setHook!.address + 20)).toBe(0x89a8); // ldrh r0, [r5, #12]
    expect(readU16(runtime.code, taskStartHook!.address + 14)).toBe(0x6201); // descriptor is stored before r1 is reused
    expect(readU16(runtime.code, taskStartHook!.address + 18)).toBe(0xbc02); // pop PMC veneer's saved LR
    expect(readU16(runtime.code, taskStartHook!.address + 20)).toBe(0x468e); // return directly to the retail caller
    expect(readU16(runtime.code, taskStartHook!.address + 24)).toBe(0x0001); // movs r1, r0
    expect(readU16(runtime.code, taskStartHook!.address + 26)).toBe(0x3124); // adds r1, #36
    expect(readU16(runtime.code, taskStartHook!.address + 30)).toBe(0x4718); // bx r3 remains outside aligned ABS32 words
    expect(readU16(runtime.code, lightChangeHook!.address + 4)).toBe(0xbc08); // pop PMC veneer's saved LR into r3
    expect(readU16(runtime.code, lightChangeHook!.address + 6)).toBe(0x4718); // return directly to the donor callback
    expect(readU16(runtime.code, lightSetHook!.address + 4)).toBe(0xbc08);
    expect(readU16(runtime.code, lightSetHook!.address + 6)).toBe(0x4718);
    expect(hasU32(runtime.code, 0x021991e9)).toBe(true);
    expect(hasU32(runtime.code, 0x02199661)).toBe(true);
    expect(detectBundledOverworldWeatherRuntime(project)).toBe("unpatched");
    const outdatedRuntime = overworldWeatherRuntimeW2.slice();
    const signatureOffset = findBytes(outdatedRuntime, new TextEncoder().encode("PWTH-W2-RUNTIME-ABI5"));
    expect(signatureOffset).toBeGreaterThanOrEqual(0);
    outdatedRuntime[signatureOffset + "PWTH-W2-RUNTIME-ABI".length] = "4".charCodeAt(0);
    stageCodeInjectionDll(project, OVERWORLD_WEATHER_RUNTIME_W2_FILENAME, outdatedRuntime, "patches");
    expect(detectBundledOverworldWeatherRuntime(project)).toBe("unpatched");
    stageCodeInjectionDll(project, OVERWORLD_WEATHER_RUNTIME_W2_FILENAME, overworldWeatherRuntimeW2, "patches");
    expect(detectBundledOverworldWeatherRuntime(project)).toBe("patched");

    const b2Project = makeProject(romBytes, "B2");
    expect(detectBundledOverworldWeatherRuntime(b2Project)).toBe("unsupported");
  });

  it("preserves an existing anonymous PMC installation when installing overworld weather", async () => {
    const installedProject = makeProject(makeBw2LikeRom(), "W2");
    installPmcBytes(installedProject, pmcW2, installedProject.originalRomBytes!);
    const installedRom = new NintendoDSRom(await exportModifiedRom(installedProject));
    const overlayEntry = 344 * 32;
    const namedOverlayId = installedRom.fileId("overlay/overlay_0344.bin");
    const anonymousOverlay = installedRom.files[namedOverlayId]!.slice();

    // Match the defining CTRMap/Cascade layout characteristic: the PMC image
    // lives in a FAT slot referenced only by the overlay table, with no FNT
    // path named overlay/overlay_0344.bin. The exact FAT ID is tool-dependent.
    installedRom.filenames.folders = installedRom.filenames.folders.filter(([name]) => name !== "overlay");
    writeU32(installedRom.arm9OverlayTable, overlayEntry + 8, PMC_OVERLAY_SIZE);
    writeU32(installedRom.arm9OverlayTable, overlayEntry + 12, 0);
    writeU32(installedRom.arm9OverlayTable, overlayEntry + 24, namedOverlayId);
    const legacyBytes = installedRom.save({
      arm9OverlayTable: installedRom.arm9OverlayTable,
      filenames: installedRom.filenames,
      files: new Map([[namedOverlayId, anonymousOverlay]]),
    });
    const legacyRom = new NintendoDSRom(legacyBytes);
    const project = makeProject(legacyBytes, "W2");
    project.codeInjection = undefined; // Simulate an old/stale saved project.

    const originalArm9 = legacyRom.arm9.slice();
    const originalOverlayTable = legacyRom.arm9OverlayTable.slice();
    const originalPmcOverlay = legacyRom.files[namedOverlayId]!.slice();
    const originalSymbolFile = legacyRom.getFileByName(PMC_SYMBOL_PATH).slice();
    let bundledPmcFetches = 0;

    await withBundledCodeInjectionFetch(async () => {
      const previousFetch = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = input instanceof URL ? input : new URL(input instanceof Request ? input.url : String(input));
        if (url.pathname.endsWith("/PMC_W2.rpm")) bundledPmcFetches += 1;
        return previousFetch(input);
      }) as typeof fetch;
      try {
        await installBundledOverworldWeatherRuntime(project);
      } finally {
        globalThis.fetch = previousFetch;
      }
    });

    expect(bundledPmcFetches).toBe(0);
    expect(getPmcInstallStatus(project)).toMatchObject({ installed: true, overlayId: 344 });
    expect(project.fileSystem?.additions?.["overlay/overlay_0344.bin"]).toBeUndefined();
    expect(project.fileSystem?.replacements?.[legacyRom.fileId(PMC_SYMBOL_PATH)]).toBeUndefined();
    expect(project.arm9Dirty).not.toBe(true);
    deepStrictEqual(project.fileSystem?.additions?.[`patches/${OVERWORLD_WEATHER_RUNTIME_W2_FILENAME}`], overworldWeatherRuntimeW2);

    const exported = new NintendoDSRom(await exportModifiedRom(project));
    deepStrictEqual(exported.arm9, originalArm9);
    deepStrictEqual(exported.arm9OverlayTable, originalOverlayTable);
    deepStrictEqual(exported.files[namedOverlayId], originalPmcOverlay);
    deepStrictEqual(exported.getFileByName(PMC_SYMBOL_PATH), originalSymbolFile);
    expect(exported.filenames.idOf("overlay/overlay_0344.bin")).toBeUndefined();
    expect(readAscii(exported.getFileByName(`patches/${OVERWORLD_WEATHER_RUNTIME_W2_FILENAME}`), 0, 4)).toBe("DLXF");
  });

  it.each(["W2", "B2"] as const)("recognizes and preserves %s markerless PMC on load, adoption and export", async (version) => {
    const source = await makeMarkerlessPmcRom(version);
    const rom = new NintendoDSRom(source);
    const pmcFileId = readU32(rom.arm9OverlayTable, 344 * 32 + 24);
    expect(rom.filenames.idOf(PMC_OVERLAY_ID_PATH)).toBeUndefined();
    expect(rom.filenames.idOf(PMC_SYMBOL_PATH)).toBeUndefined();
    expect(rom.filenames.idOf("overlay/overlay_0344.bin")).toBeUndefined();
    expect(detectPmcInstallFromRom(rom)?.pmc).toMatchObject({ overlayId: 344, version: "13.2.4", gameId: version });

    const project = makeProject(source, version);
    project.arm9 = decompressCode(rom.arm9);
    project.codeInjection = detectPmcInstallFromRom(rom);
    // Old persisted projects may predate markerless detection. Preserve any
    // staged modules while restoring only the missing loader state.
    const filename = `DoubleBattleFix${version}.dll`;
    stageCodeInjectionDll(project, filename, version === "W2" ? doubleBattleFixW2 : doubleBattleFixB2);
    delete project.codeInjection!.pmc;
    expect(getPmcInstallStatus(project).installed).toBe(false);
    expect(adoptExistingPmcInstall(project, source)).toBe(true);
    expect(getPmcInstallStatus(project)).toMatchObject({ installed: true, overlayId: 344 });
    expect(listCodeInjectionDlls(project).some(module => module.fileName === filename)).toBe(true);
    expect(project.arm9Dirty).not.toBe(true);
    expect(project.fileSystem?.additions?.[PMC_OVERLAY_ID_PATH]).toBeUndefined();

    const exported = new NintendoDSRom(await exportModifiedRom(project));
    deepStrictEqual(exported.arm9, rom.arm9);
    deepStrictEqual(exported.arm9OverlayTable, rom.arm9OverlayTable);
    deepStrictEqual(exported.files[pmcFileId], rom.files[pmcFileId]);
    expect(detectPmcInstallFromRom(exported)?.pmc).toEqual(detectPmcInstallFromRom(rom)?.pmc);
    expect(exported.filenames.idOf(PMC_OVERLAY_ID_PATH)).toBeUndefined();

    // An explicit Update PMC still targets the existing overlay, with the
    // external-layout warning; merely installing a feature must not do this.
    const updater = makeProject(source, version);
    updater.arm9 = decompressCode(rom.arm9);
    expect(getPmcUpdateConfirmationMessage(updater, source)).toContain("Existing external/legacy PMC layout detected");
    expect(installPmcBytes(updater, version === "W2" ? pmcW2 : pmcB2, source).overlayId).toBe(344);
  });

  it.each(["wrong game", "wrong base", "wrong overlay literal", "unloaded entry", "bad RPM", "bad wrapper", "inactive wrapper", "wrong overlay load"])(
    "rejects markerless PMC with %s instead of installing a second loader", async (damage) => {
      const rom = new NintendoDSRom(await makeMarkerlessPmcRom("W2"));
      const row = 344 * 32, id = readU32(rom.arm9OverlayTable, row + 24);
      const arm9 = decompressCode(rom.arm9);
      const startup = 0x0200400c - rom.arm9RamAddress;
      if (damage === "wrong game") rom.data[14] = "E".charCodeAt(0);
      if (damage === "wrong base") writeU32(rom.arm9OverlayTable, row + 4, readU32(rom.arm9OverlayTable, row + 4) + 0x1000);
      if (damage === "wrong overlay literal") writeU32(arm9, startup + 20, 345);
      if (damage === "unloaded entry") {
        const rpm = makeRelocationRpm("FUNCTION_THM", readU32(rom.arm9OverlayTable, row + 4) + PMC_OVERLAY_SIZE + 0x100);
        rpm.relocations[0]!.target.address = 0x0200401a;
        writeRelocationDataByType(rpm, rpm.relocations[0]!, arm9, 0x0200401a, rom.arm9RamAddress);
      }
      if (damage === "bad RPM") rom.files[id]![0] ^= 0xff;
      if (damage === "bad wrapper") writeU16(arm9, startup, 0x46c0);
      if (damage === "inactive wrapper") writeU32(arm9, 0x0200512a - rom.arm9RamAddress, 0);
      if (damage === "wrong overlay load") writeU32(arm9, startup + 10, 0);
      const source = rom.save({ arm9, arm9OverlayTable: rom.arm9OverlayTable });
      expect(detectPmcInstallFromRom(new NintendoDSRom(source))?.pmc).toBeUndefined();
      const project = makeProject(source, "W2");
      expect(adoptExistingPmcInstall(project, source)).toBe(false);
      expect(() => installPmcBytes(project, pmcW2, source)).toThrow(/refusing to add a second loader/u);
      expect(project.arm9Dirty).not.toBe(true);
      expect(project.fileSystem).toBeUndefined();
    },
  );

  it("warns before Update PMC replaces an anonymous external installation", async () => {
    const installedProject = makeProject(makeBw2LikeRom(), "W2");
    installPmcBytes(installedProject, pmcW2, installedProject.originalRomBytes!);
    const installedRom = new NintendoDSRom(await exportModifiedRom(installedProject));
    const overlayEntry = 344 * 32;
    const namedOverlayId = installedRom.fileId("overlay/overlay_0344.bin");
    const anonymousOverlay = installedRom.files[namedOverlayId]!.slice();

    installedRom.filenames.folders = installedRom.filenames.folders.filter(([name]) => name !== "overlay");
    writeU32(installedRom.arm9OverlayTable, overlayEntry + 8, PMC_OVERLAY_SIZE);
    writeU32(installedRom.arm9OverlayTable, overlayEntry + 12, 0);
    writeU32(installedRom.arm9OverlayTable, overlayEntry + 24, namedOverlayId);
    const externalBytes = installedRom.save({
      arm9OverlayTable: installedRom.arm9OverlayTable,
      filenames: installedRom.filenames,
      files: new Map([[namedOverlayId, anonymousOverlay]]),
    });
    const externalRom = new NintendoDSRom(externalBytes);
    const project = makeProject(externalBytes, "W2");
    project.codeInjection = detectPmcInstallFromRom(externalRom);

    const warning = getPmcUpdateConfirmationMessage(project, externalBytes);
    expect(warning).toContain("Existing external/legacy PMC layout detected");
    expect(warning).toContain(`anonymous NitroFS file ${namedOverlayId}`);
    expect(warning).toContain("0x3000 file-backed bytes plus 0x0 BSS bytes");
    expect(warning).toContain("Replace the PMC executable");
    expect(warning).toContain("not a merge or repair");
    expect(warning).toContain("not required to install the Overworld Weather Runtime");
  });

  it("does not show the external-layout warning for a current Pokeweb PMC installation", async () => {
    const source = makeBw2LikeRom();
    const installedProject = makeProject(source, "W2");
    installPmcBytes(installedProject, pmcW2, source);
    expect(getPmcUpdateConfirmationMessage(installedProject, source)).toBeUndefined();

    const exported = await exportModifiedRom(installedProject);
    const reloaded = makeProject(exported, "W2");
    reloaded.codeInjection = detectPmcInstallFromRom(new NintendoDSRom(exported));
    expect(getPmcUpdateConfirmationMessage(reloaded, exported)).toBeUndefined();
  });

  it("recognizes bundled BW2 main menu skip DLLs", () => {
    const romBytes = makeBw2LikeRom();
    const project = makeProject(romBytes, "W2");
    installPmcBytes(project, pmcW2, romBytes);

    expect(detectBundledMainMenuSkipDll(project)).toBe("unpatched");
    stageCodeInjectionDll(project, "MainMenuSkipW2.dll", mainMenuSkipW2, "patches");

    expect(detectBundledMainMenuSkipDll(project)).toBe("patched");
    expect(readAscii(mainMenuSkipB2, 0, 4)).toBe("DLXF");
    expect(readAscii(mainMenuSkipW2, 0, 4)).toBe("DLXF");
    expect([...mainMenuSkipB2]).not.toEqual([...mainMenuSkipW2]);
  });

  it("bundles the evolution by form runtime for Black, White, Black 2 and White 2", () => {
    const manifest = formEvolutionManifest.games as Record<string, Record<"core" | "demo", { fileName: string; targets: Array<{ kind: string; segment: string; address: string }> }>>;
    for (const version of ["B", "W", "B2", "W2"] as const) {
      for (const part of ["core", "demo"] as const) {
        const entry = manifest[version]![part];
        const dll = new Uint8Array(readFileSync(new URL(`../assets/codeinjection/${entry.fileName}`, import.meta.url)));
        expect(readAscii(dll, 0, 4)).toBe("DLXF");
        const rpm = parseRpm(dll, { allowedMagics: ["DLXF"] });
        expect(rpm.metadata).toMatchObject({ PMCGameID: version, PMCModulePriority: 4, PMCVersion: "2.0.0" });
        expect(externalHooks(dll)).toEqual(entry.targets.map((target) => `${target.segment}:${target.address.replace(/^0x/u, "")}:${target.kind}`).sort());
        // The core is resident (ARM9): the evolution check; the scene part loads with the evolution overlay.
        expect(new Set(entry.targets.map((target) => target.segment))).toEqual(new Set([part === "core" ? "ARM9" : version.endsWith("2") ? "284" : "195"]));
      }
    }
    // The scene hooks are the earlier Black 2 / White 2 runtime's, which this replaces at the same path.
    expect(externalHooks(formEvolutionB2)).toEqual(["284:21e355c:THUMB_BRANCH_LINK", "284:21e4e22:THUMB_BRANCH_LINK"]);
    expect(externalHooks(formEvolutionW2)).toEqual(["284:21e359c:THUMB_BRANCH_LINK", "284:21e4e62:THUMB_BRANCH_LINK"]);
  });

  it("bundles versioned global background-music toggles for both BW2 revisions", () => {
    for (const [version, dll, heldKeysAddress] of [
      ["B2", bgmToggleB2, 0x0203df21],
      ["W2", bgmToggleW2, 0x0203df4d],
    ] as const) {
      expect(readAscii(dll, 0, 4)).toBe("DLXF");
      const rpm = parseRpm(dll, { allowedMagics: ["DLXF"] });
      expect(rpm.metadata).toMatchObject({ PMCGameID: version, PMCModulePriority: 4, PMCVersion: "3.0.1" });
      expect(rpm.bssSize).toBe(0x24);
      expect(externalHooks(dll)).toEqual([
        "ARM9:2005336:THUMB_BRANCH_LINK",
        "ARM9:2005e02:THUMB_BRANCH_LINK",
        "ARM9:2005e62:THUMB_BRANCH_LINK",
        "ARM9:2005eb0:THUMB_BRANCH_LINK",
        "ARM9:2005fa2:THUMB_BRANCH_LINK",
        version === "W2" ? "ARM9:206dc84:THUMB_BRANCH_LINK" : "ARM9:206dc58:THUMB_BRANCH_LINK",
      ].sort());
      const globals = rpm.symbols.filter((symbol) => (symbol.attributes & 4) !== 0).map((symbol) => symbol.address);
      expect(globals).toContain(0x02005c18);
      expect(globals).toContain(version === "W2" ? 0x0206db6c : 0x0206db40);
      expect(globals).toContain(version === "W2" ? 0x0206d108 : 0x0206d0dc);
      expect(globals).toContain(heldKeysAddress - 1);
      expect(readBgmRuntimeConfig(dll)).toEqual({
        shortcutEnabled: true,
        streamedBgmEnabled: false,
        targetSequenceId: 0xffff,
        streamId: 0xffff,
        originalSequenceFileId: 0xffff,
        shadowFileId: 0xffff,
        streamFileId: 0xffff,
        abiVersion: 2,
        mappings: [],
      });
    }
  });

  it("installs the matching background-music toggle once PMC is available", async () => {
    for (const [version, expectedDll] of [["B2", bgmToggleB2], ["W2", bgmToggleW2]] as const) {
      const romBytes = makeBw2LikeRom();
      if (version === "B2") romBytes[14] = "E".charCodeAt(0);
      const project = makeProject(romBytes, version);
      const hooks = version === "B2"
        ? [[0x5336, "00f06ffc"], [0x5e02, "fff7c9ff"], [0x5e62, "65f0bbff"], [0x5eb0, "65f0d8ff"], [0x5fa2, "65f08dff"], [0x6dc58, "fff740fa"]] as const
        : [[0x5336, "00f06ffc"], [0x5e02, "fff7c9ff"], [0x5e62, "65f0d1ff"], [0x5eb0, "65f0eeff"], [0x5fa2, "65f0a3ff"], [0x6dc84, "fff740fa"]] as const;
      for (const [address, hexBytes] of hooks) project.arm9.set(Uint8Array.from(hexBytes.match(/../gu)!.map((byte) => Number.parseInt(byte, 16))), address);

      await withBundledCodeInjectionFetch(async () => {
        const result = await installBundledBgmToggleDll(project);
        expect(result).toMatchObject({
          path: `patches/BgmToggle${version}.dll`,
          fileName: `BgmToggle${version}.dll`,
          target: "patches",
          gameId: version,
          version: "3.0.1",
        });
        expect(getPmcInstallStatus(project)).toMatchObject({ installed: true, gameId: version });
        expect(detectBundledBgmToggleDll(project)).toBe("patched");
        const staged = project.fileSystem?.additions?.[`patches/BgmToggle${version}.dll`];
        expect(staged).toBeTruthy();
        expect(readBgmRuntimeConfig(staged!)).toMatchObject({ shortcutEnabled: true, streamedBgmEnabled: false });

        const exportedRom = new NintendoDSRom(await exportModifiedRom(project));
        const reimportedProject = makeProject(exportedRom.save(), version);
        reimportedProject.codeInjection = detectPmcInstallFromRom(exportedRom);
        expect(detectBundledBgmToggleDll(reimportedProject)).toBe("patched");
      });
    }
  });

  it("patches and re-reads versioned streamed-BGM runtime configuration for both revisions", async () => {
    await withBundledCodeInjectionFetch(async () => {
      for (const version of ["B2", "W2"] as const) {
        const configured = await configureBundledBgmRuntime(version, {
          shortcutEnabled: true,
          streamedBgmEnabled: true,
          targetSequenceId: 1200,
          streamId: 1,
          originalSequenceFileId: 4500,
          shadowFileId: 5197,
          streamFileId: 5198,
        });
        expect(parseRpm(configured, { allowedMagics: ["DLXF"] }).metadata).toMatchObject({ PMCGameID: version, PMCVersion: "3.0.1" });
        expect(readBgmRuntimeConfig(configured)).toMatchObject({
          shortcutEnabled: true,
          streamedBgmEnabled: true,
          targetSequenceId: 1200,
          streamId: 1,
          originalSequenceFileId: 4500,
          shadowFileId: 5197,
          streamFileId: 5198,
        });
      }
    });
  });

  it("rejects an incompatible ARM9 before staging the background-music runtime", async () => {
    const romBytes = makeBw2LikeRom();
    const project = makeProject(romBytes, "W2");
    await withBundledCodeInjectionFetch(async () => {
      await expect(installBundledBgmToggleDll(project)).rejects.toThrow(/hook at 0x2005336 is incompatible/u);
    });
    expect(project.codeInjection).toBeUndefined();
    expect(project.fileSystem).toBeUndefined();
  });

  it("prepares the matching BW2 form-evolution runtime (both parts) only once", async () => {
    for (const [version, expectedDll] of [
      ["B2", formEvolutionB2],
      ["W2", formEvolutionW2],
    ] as const) {
      const project = makeProject(makeBw2LikeRom(), version);

      await withBundledCodeInjectionFetch(async () => {
        const first = await prepareBw2FormEvolutionCodeInjection(project);
        const second = await prepareBw2FormEvolutionCodeInjection(project);

        expect(first).toMatchObject({
          path: `patches/FormEvolution${version}.dll`,
          fileName: `FormEvolution${version}.dll`,
          target: "patches",
          gameId: version,
          version: "2.0.0",
        });
        expect(second).toEqual(first);
        expect(getPmcInstallStatus(project)).toMatchObject({ installed: true, gameId: version });
        expect(detectBundledFormEvolutionDll(project)).toBe("patched");
        deepStrictEqual(project.fileSystem?.additions?.[`patches/FormEvolution${version}.dll`], expectedDll);
        deepStrictEqual(project.fileSystem?.additions?.[`patches/FormEvolutionCore${version}.dll`],
          new Uint8Array(readFileSync(new URL(`../assets/codeinjection/FormEvolutionCore${version}.dll`, import.meta.url))));
        for (const name of [`FormEvolution${version}.dll`, `FormEvolutionCore${version}.dll`]) {
          expect(listCodeInjectionDlls(project).filter((module) => module.fileName === name)).toHaveLength(1);
        }

        const exportedRom = new NintendoDSRom(await exportModifiedRom(project));
        const reimportedProject = makeProject(exportedRom.save(), version);
        reimportedProject.codeInjection = detectPmcInstallFromRom(exportedRom);
        expect(detectBundledFormEvolutionDll(reimportedProject)).toBe("patched");
      });
    }
  });

  it("prepares BW2 Test Battle code injection with bundled PMC and main menu skip", async () => {
    const romBytes = makeBw2LikeRom();
    const project = makeProject(romBytes, "B2");

    await withBundledCodeInjectionFetch(async () => {
      const result = await prepareBw2TestBattleCodeInjection(project);

      expect(result).toMatchObject({ path: "patches/MainMenuSkipB2.dll", fileName: "MainMenuSkipB2.dll", target: "patches" });
      expect(getPmcInstallStatus(project)).toMatchObject({ installed: true, overlayId: 344, version: "13.2.4", gameId: "B2" });
      expect(detectBundledMainMenuSkipDll(project)).toBe("patched");
      deepStrictEqual(project.fileSystem?.additions?.["patches/MainMenuSkipB2.dll"], mainMenuSkipB2);

      const exported = new NintendoDSRom(await exportModifiedRom(project));
      expect(readAscii(exported.getFileByName("patches/MainMenuSkipB2.dll"), 0, 4)).toBe("DLXF");
      expect(new TextDecoder().decode(exported.getFileByName(PMC_OVERLAY_ID_PATH))).toBe("344");
    });
  });

  it("does not auto-stage the bundled main menu skip for White2Upgrade Test Battle ROMs", async () => {
    const romBytes = makeBw2LikeRom();
    const project = makeProject(romBytes, "W2");
    installPmcBytes(project, pmcW2, romBytes);
    stageCodeInjectionDll(project, "White2Upgrade.dll", makeDllFromRpm(pmcW2), "patches");

    await withBundledCodeInjectionFetch(async () => {
      const result = await prepareBw2TestBattleCodeInjection(project);

      expect(result).toBeUndefined();
      expect(detectWhite2UpgradeDlls(project)).toBe(true);
      expect(detectBundledMainMenuSkipDll(project)).toBe("unpatched");
      expect(project.fileSystem?.additions?.["patches/MainMenuSkipW2.dll"]).toBeUndefined();
    });
  });

  it("rejects Windows DLLs and unconverted RPM modules for user patch upload", () => {
    expect(() => validateCodeInjectionDll(Uint8Array.of(0x4d, 0x5a, 0, 0))).toThrow(/Windows DLL/u);
    expect(() => validateCodeInjectionDll(pmcW2)).toThrow(/RPM module/u);
  });
});

async function makeMarkerlessPmcRom(version: "B2" | "W2"): Promise<Uint8Array> {
  const source = makeBw2LikeRom();
  if (version === "B2") source[14] = "E".charCodeAt(0);
  const project = makeProject(source, version);
  installPmcBytes(project, version === "W2" ? pmcW2 : pmcB2, source);
  const rom = new NintendoDSRom(await exportModifiedRom(project));
  // Keep the active loader and FAT slot, but remove both Pokeweb-specific
  // directories and use the original CTRMap zero-BSS overlay reservation.
  rom.filenames.folders = rom.filenames.folders.filter(([name]) => name !== "overlay" && name !== "codeinjection");
  writeU32(rom.arm9OverlayTable, 344 * 32 + 12, 0);
  return rom.save({ filenames: rom.filenames, arm9OverlayTable: rom.arm9OverlayTable });
}

function makeProject(originalRomBytes: Uint8Array, baseVersion: "B2" | "W2"): ProjectState {
  return {
    originalRomBytes,
    session: {
      romName: "test",
      baseVersion,
      baseRom: "BW2",
      fairy: false,
      fileIds: {},
      blacklist: [],
    },
    romInfo: { title: "test", idCode: "TEST", fileName: "test.nds", size: originalRomBytes.length },
    arm9: new Uint8Array(0x80000),
    overlays: {},
    narcs: {},
    texts: { banks: {} },
    formats: {},
    trpokInfo: [],
  };
}

function makeRelocationRpm(type: "FUNCTION_ARM" | "FUNCTION_THM", address: number) {
  return {
    code: new Uint8Array(),
    bssSize: 0,
    baseAddress: 0,
    symbols: [{ name: "target", size: 4, address, type, attributes: 1 << 2 }],
    relocations: [{ target: { module: "base", address: 0, type: "THUMB_BRANCH_LINK" as const }, sourceSymbolIndex: 0 }],
    metadata: {},
  };
}

function makeBw2LikeRom(fileCount = 345, filenames = new Folder({ files: ["base.bin"], firstId: 344 }), retailCount = 344): Uint8Array {
  const files = Array.from({ length: fileCount }, (_value, index) => Uint8Array.of(index & 0xff));
  const fnt = saveFnt(filenames);
  const overlayTable = new Uint8Array(retailCount * 32);
  for (let row = 0; row < retailCount; row += 1) {
    writeU32(overlayTable, row * 32, row);
    writeU32(overlayTable, row * 32 + 24, row);
  }
  writeU32(overlayTable, 0, 0);
  writeU32(overlayTable, 4, 0x021f8000);
  writeU32(overlayTable, 8, 0x2000);
  writeU32(overlayTable, 24, 0);

  const arm9 = new Uint8Array(0x80000);
  const out = new Uint8Array(0x100000);
  out.set([0x54, 0x45, 0x53, 0x54], 0);
  out.set([0x49, 0x52, 0x44, 0x4f], 12);
  writeU32(out, 0x20, 0x4000);
  writeU32(out, 0x28, 0x02000000);
  writeU32(out, 0x2c, arm9.length);
  writeU32(out, 0x30, 0x84000);
  writeU32(out, 0x3c, 4);
  writeU32(out, 0x40, 0x85000);
  writeU32(out, 0x44, fnt.length);
  writeU32(out, 0x48, 0x85200);
  writeU32(out, 0x4c, files.length * 8);
  writeU32(out, 0x50, 0x86000);
  writeU32(out, 0x54, overlayTable.length);
  writeU32(out, 0x58, 0x88c00);
  writeU32(out, 0x5c, 0);
  writeU32(out, 0x84, 0x4000);
  out.set(arm9, 0x4000);
  out.set([5, 6, 7, 8], 0x84000);
  out.set(fnt, 0x85000);
  out.set(overlayTable, 0x86000);
  let cursor = 0x88e00;
  files.forEach((file, index) => {
    cursor = align(cursor, 0x200);
    writeU32(out, 0x85200 + index * 8, cursor);
    out.set(file, cursor);
    cursor += file.length;
    writeU32(out, 0x85200 + index * 8 + 4, cursor);
  });
  writeU32(out, 0x80, cursor);
  return out.slice(0, align(cursor, 4));
}

function align(value: number, alignment: number): number {
  return (value + alignment - 1) & ~(alignment - 1);
}

function hasU32(bytes: Uint8Array, value: number): boolean {
  for (let offset = 0; offset + 4 <= bytes.length; offset += 2) {
    if (readU32(bytes, offset) === value) return true;
  }
  return false;
}

function findBytes(haystack: Uint8Array, needle: Uint8Array): number {
  outer: for (let offset = 0; offset + needle.length <= haystack.length; offset += 1) {
    for (let index = 0; index < needle.length; index += 1) {
      if (haystack[offset + index] !== needle[index]) continue outer;
    }
    return offset;
  }
  return -1;
}

function duplicateFntFileIds(fnt: Uint8Array): number[] {
  const seen = new Set<number>();
  const duplicates = new Set<number>();
  const stack: number[] = [0];
  while (stack.length > 0) {
    const folderOffset = stack.shift()!;
    let fileId = readU16(fnt, folderOffset + 4);
    let offset = readU32(fnt, folderOffset);
    while (fnt[offset] !== 0) {
      const length = fnt[offset] & 0x7f;
      const isFolder = (fnt[offset] & 0x80) !== 0;
      offset += length + 1;
      if (isFolder) {
        stack.push((readU16(fnt, offset) & 0x0fff) * 8);
        offset += 2;
      } else {
        if (seen.has(fileId)) duplicates.add(fileId);
        seen.add(fileId);
        fileId += 1;
      }
    }
  }
  return [...duplicates].sort((a, b) => a - b);
}

function makeDllFromRpm(rpm: Uint8Array): Uint8Array {
  const dll = rpm.slice();
  dll.set([0x44, 0x4c, 0x58, 0x46], 0);
  return dll;
}

function externalHooks(bytes: Uint8Array): string[] {
  return parseRpm(bytes, { allowedMagics: ["DLXF"] }).relocations
    .filter((relocation) => relocation.target.module !== "base")
    .map((relocation) => `${relocation.target.module}:${relocation.target.address.toString(16)}:${relocation.target.type}`)
    .sort();
}

async function withBundledCodeInjectionFetch(run: () => Promise<void>): Promise<void> {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = input instanceof URL ? input : new URL(input instanceof Request ? input.url : String(input));
    const fileName = url.pathname.split("/").pop();
    if (fileName === "PMC_B2.rpm") return new Response(pmcB2);
    if (fileName === "PMC_W2.rpm") return new Response(pmcW2);
    if (fileName === "PMC_W2_200.rpm") return new Response(pmcW2LegacyExpansion);
    if (fileName === "PMC_W2_220.rpm") return new Response(pmcW2Compact);
    if (fileName === "PMC_B2_200.rpm") return new Response(pmcB2LegacyExpansion);
    if (fileName === "PMC_B2_220.rpm") return new Response(pmcB2Compact);
    if (fileName === "MainMenuSkipB2.dll") return new Response(mainMenuSkipB2);
    if (fileName === "MainMenuSkipW2.dll") return new Response(mainMenuSkipW2);
    if (fileName === "FormEvolutionB2.dll") return new Response(formEvolutionB2);
    if (fileName === "FormEvolutionW2.dll") return new Response(formEvolutionW2);
    if (fileName === "FormEvolutionCoreB2.dll" || fileName === "FormEvolutionCoreW2.dll") return new Response(new Uint8Array(readFileSync(new URL(`../assets/codeinjection/${fileName}`, import.meta.url))));
    if (fileName === "BgmToggleB2.dll") return new Response(bgmToggleB2);
    if (fileName === "BgmToggleW2.dll") return new Response(bgmToggleW2);
    if (fileName === "PokewebOverworldWeatherW2.dll") return new Response(overworldWeatherRuntimeW2);
    return new Response(undefined, { status: 404 });
  }) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = previousFetch;
  }
}
