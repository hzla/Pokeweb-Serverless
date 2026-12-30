import { prepareGen5MapExport } from "./gen5MapExport";
import { materializeTrainerRosters } from "./trainerRosterModel";
import { validateHiddenItemExport } from "./hiddenItemDowsing";
import { loadTrainerClassBattleMusic } from "./trainerClassBattleMusic";
import { materializeCGearButtonSource } from "./cgearButtonsModel";
import { materializeSystemShopSource } from "./systemShopsModel";
import { materializeCustomUiSource } from "./customUiModel";
import { readU32, writeU32 } from "../nds/binary";
import { setArm9CompressedStaticEnd } from "../nds/arm9ModuleParams";
import { compressCode, isCodeCompressed } from "../nds/codeCompression";
import { recompressOverlayFiles } from "../nds/code";
import { addFilePath, cloneFolder, reserveFilePath, type Folder, shiftFileIdsAtOrAfter } from "../nds/fnt";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import type { DsiExportWarning } from "../nds/dsiWarning";
import type { NarcName } from "./constants";
import { loadActiveRomBytes } from "./persistence";
import { materializeMap3dAreaEdits } from "./map3dModel";
import { repairLegacyMoveAnimationArchives } from "./moveAnimationModel";
import { repairMoveExpansionOverlayLoadSize } from "./moveExpansionPatch";
import { materializeProjectEdits } from "./projectMaterialize";
import { MAP_HEADER_SIZE, reservedMapHeaderIndex } from "./mapHeaderLayout";
import { planMapHeaderRuntime } from "./mapHeaderRuntime";
import { fileSystemAddedFiles, fileSystemReplacementMap } from "./fileSystemModel";
import {
  buildCodeInjectionOverlayTable,
  codeInjectionInsertedFiles,
  PMC_OVERLAY_ID_PATH,
  PMC_PATCHES_KEEP_PATH,
  PMC_SYMBOL_PATH,
  pruneRedundantPatchesKeepAddition,
  repairLegacyPmcRootFnt,
  repairLegacyBw1PmcBootCalls,
  validateFiveBoxPmcExport,
} from "./pmcModel";
import { FIVE_BOX_PC_OVERLAY, fiveBoxPmcEnabled } from "./pmcFiveBoxRuntime";
import { materializeMastersheetRomFile } from "./mastersheetRomFile";
import { materializePwanAnimations } from "./pwanAnimationModel";
import { getDirtyStarterOverlayIds } from "./starterModel";
import { getDirtyPatchOverlayIds } from "./romPatchModel";
import { getBw2ApFixStatus, planBw2ApFix } from "./bw2ApFixModel";
import { moveEffectHandlerOverlayId, moveEffectHandlerTableOffset, moveEffectHandlerTableLayout } from "./moveEffectHandlerModel";
import { moveHandlerOverlay } from "./nativeMoveRegistry";
import { BW2_TUTOR_MOVE_OVERLAY_ID, tutorMoveTableOffset } from "./tutorMoveModel";
import { grottoOddsTableOffset } from "./martGrottoModel";
import { isReferenceTypeChartStore, isRomFsTypeChartStore, typeChartOverlayId, typeChartTableOffset } from "./typeChartModel";
import { overlayRamAddress } from "./nativeRomData";
import { repairNarcBytes } from "./romRepairModel";
import { repairPokemonIconPaletteAssignmentPlacement } from "./pokemonSpriteModel";
import { repairAppendedPokemonFormNames } from "./pokemonFormModel";
import type { ProjectState } from "./projectStore";
import { assertFrostPmcRuntimeCopiesAgree, exportFrostCompatibleRom, type FrostCompatibilityWarning } from "./frostCompatibility";
import { hydrateKoMoveLearnsetFromRom, syncKoMoveLearnsetWithPersonal } from "./koMoveLearnsetModel";
import { hasBattleCountersRuntime, protectExpandedItemSaveOnExport } from "./battleLogModel";
// Load export steps with the editor. A deployment can replace hashed JS files
// while a project is open, leaving the old tab unable to import them on demand.
import { trainingItemsCounterConflict } from "./trainingItemsModel";
import { validatePwtExport } from "./pwtModel";
import { materializeDriftveilLevels } from "./pwtDriftveilLevels";
import { assertCGearRepelConfigCompatible } from "./cgearQuickActionsModel";
import { materializeDexSearch, materializeExpandedBoxNameSearch } from "./pokedexSearch";
import { materializeItemExpansionTables } from "./itemExpansionModel";
import { materializeMegaEvolutionTable } from "./megaEvolutionModel";
import { refreshExpandedAbilityMoveFlags } from "./abilityEffectsModel";

export { materializeProjectEdits } from "./projectMaterialize";

export type ExportModifiedRomOptions = {
  /** DSi integrity rebuild is automatic; false explicitly requests a DS-only export. */
  forDsi?: boolean;
  /** Ordinary exports permit DS mode when the source's DSi metadata is damaged. */
  allowDamagedDsi?: boolean;
  onMapWarning?: (message: string) => void;
  onWarning?: (warning: DsiExportWarning) => void;
  minimumRomLength?: number;
  preserveOriginalLength?: boolean;
  /** Opt-in overlay-first layout for editing Pokeweb Gen V ROMs in Frost. */
  frostCompatibility?: boolean;
  onFrostWarning?: (warning: FrostCompatibilityWarning) => void;
};

type PlannedRomAdditions = {
  insertedFiles: Array<{ fileId: number; path: string; bytes: Uint8Array }>;
  addedFiles: Array<{ path: string; bytes: Uint8Array }>;
  pathFileIds: Map<string, number>;
};

export async function exportModifiedRom(project: ProjectState, options: ExportModifiedRomOptions = {}): Promise<Uint8Array> {
  const originalRomBytes = project.originalRomBytes ?? (await loadActiveRomBytes());
  if (!originalRomBytes) throw new Error("This saved project does not include the original ROM bytes. Please load the ROM again before exporting.");

  const rom = new NintendoDSRom(originalRomBytes, { fileData: "view" });
  if (hasBattleCountersRuntime(project, rom)) {
    const conflict = trainingItemsCounterConflict(project, rom);
    if (conflict) throw new Error(conflict);
  }
  if (project.session.baseRom === "BW2") {
    await validatePwtExport(project);
    materializeDriftveilLevels(project, rom);
    assertCGearRepelConfigCompatible(project, rom);
  }
  protectExpandedItemSaveOnExport(project, rom);
  const fiveBox = fiveBoxPmcEnabled(project);
  if (fiveBox && options.forDsi === true) throw Error("Five-Box Mode requires a DS-mode export.");
  const forDsi = fiveBox ? false : options.forDsi;
  if (options.frostCompatibility) assertFrostPmcRuntimeCopiesAgree(rom);
  loadTrainerClassBattleMusic(project, rom);
  hydrateKoMoveLearnsetFromRom(project, rom);
  const repairedLegacyPmcRootFnt = repairLegacyPmcRootFnt(project, rom);
  materializeProjectEdits(project);
  materializeDexSearch(project, rom, originalRomBytes);
  materializeExpandedBoxNameSearch(project, rom, originalRomBytes);
  // Forms and species added after the KO moves: one past the KO learnset archive's end crashes after a KO.
  syncKoMoveLearnsetWithPersonal(project, rom);
  materializeTrainerRosters(project, rom);
  materializeCustomUiSource(project, rom);
  materializeCGearButtonSource(project, rom);
  materializeSystemShopSource(project, rom);
  materializeItemExpansionTables(project, rom);
  materializeMegaEvolutionTable(project, rom);
  repairLegacyMoveAnimationArchives(project);
  repairMoveExpansionOverlayLoadSize(project, rom);
  await refreshExpandedAbilityMoveFlags(project, true);
  repairLegacyBw1PmcBootCalls(project, rom);
  await materializePwanAnimations(project, rom);
  materializeMastersheetRomFile(project, rom);
  pruneRedundantPatchesKeepAddition(project, rom);
  repairPokemonIconPaletteAssignmentPlacement(project);
  repairAppendedPokemonFormNames(project);
  validateFiveBoxPmcExport(project, rom);

  const fileReplacements = new Map<number, Uint8Array>();

  for (const store of Object.values(project.narcs)) {
    if (!store || store.fileId < 0 || (!store.structureDirty && store.dirty.size === 0)) continue;
    if (isRomFsTypeChartStore(store)) {
      fileReplacements.set(store.fileId, store.rawFiles[0] ?? new Uint8Array());
      continue;
    }
    if (store.container === "file") {
      fileReplacements.set(store.fileId, store.rawFiles[0] ?? new Uint8Array());
      continue;
    }
    const source = new NARC(rom.files[store.fileId]);
    source.files = store.rawFiles;
    if (store.filenames) source.filenames = store.filenames;
    fileReplacements.set(store.fileId, source.save());
  }
  const storeFileIds = new Set(Object.values(project.narcs).map((store) => store?.fileId).filter((fileId): fileId is number => fileId !== undefined && fileId >= 0));
  for (const [fileId, bytes] of fileSystemReplacementMap(project)) {
    if (!storeFileIds.has(fileId)) fileReplacements.set(fileId, bytes);
  }
  let reservedNames = rom.filenames;
  const tombstones = Object.entries(project.fileSystem?.tombstones ?? {}).map(([id, path]) => [Number(id), path] as const);
  for (const [fileId, path] of tombstones) {
    if (rom.filenames.idOf(path) !== fileId || fileReplacements.get(fileId)?.length !== 0)
      throw new Error(`Cannot strip changed ROM file: ${path}`);
    reservedNames = reserveFilePath(reservedNames, path, fileId);
  }
  // Legacy staging helpers could classify an existing path as an addition
  // after autosave released the source bytes. Resolve paths against the real
  // export base before planning new FAT/FNT entries. Explicit replacements
  // and dirty editor stores are authoritative when both forms are present.
  const newFiles: Array<{ path: string; bytes: Uint8Array }> = [];
  for (const file of fileSystemAddedFiles(project)) {
    const fileId = rom.filenames.idOf(file.path);
    if (fileId === undefined) newFiles.push(file);
    else if (!fileReplacements.has(fileId)) fileReplacements.set(fileId, file.bytes);
  }
  materializeMap3dAreaEdits(project, rom, fileReplacements);
  normalizeMalformedNarcs(rom, fileReplacements);
  const codeInjectionInsertions = codeInjectionInsertedFiles(project, rom).map((file) => ({ ...file, bytes: normalizeMalformedNarcBytes(file.bytes) }));
  const plannedAdditions = planRomAdditions(
    rom,
    newFiles
      .filter((file) => !codeInjectionInsertions.some((inserted) => inserted.path === file.path))
      .map((file) => ({ ...file, bytes: normalizeMalformedNarcBytes(file.bytes) }))
      .sort(compareRomAdditionPaths),
  );
  const insertedFiles = [...codeInjectionInsertions, ...plannedAdditions.insertedFiles].sort((a, b) => a.fileId - b.fileId);

  const baseOverlayTable = project.patches?.arm9OverlayTable ?? rom.arm9OverlayTable;
  const headerBytes = project.narcs.headers?.rawFiles[0];
  const expandedHeaders = headerBytes && (project.firstAddedHeaderId !== undefined ||
    reservedMapHeaderIndex(headerBytes, rom.idCode) !== undefined);
  const headerRuntime = expandedHeaders ? planMapHeaderRuntime(project, rom, headerBytes.length / MAP_HEADER_SIZE) : undefined;
  const patchedOverlayTable = patchOverlayFiles(project, rom, fileReplacements, baseOverlayTable, headerRuntime?.overlayCounts);
  if (project.session.baseRom === "BW2" || project.session.baseRom === "BW") {
    prepareGen5MapExport(project.session.baseRom, rom, fileReplacements, patchedOverlayTable ?? baseOverlayTable, options.onMapWarning);
  }
  const shiftedOverlayTable = shiftOverlayTableFileIds(patchedOverlayTable ?? baseOverlayTable, insertedFiles);
  const arm9OverlayTable =
    buildCodeInjectionOverlayTable(project, rom, shiftedOverlayTable, (path) => resolvePlannedRomPathFileId(rom, plannedAdditions, insertedFiles, path)) ??
    (patchedOverlayTable || insertedFiles.length > 0 || project.patches?.arm9OverlayTable ? shiftedOverlayTable : undefined);
  validateHiddenItemExport(project, rom, {
    nativeOverlayTable: patchedOverlayTable ?? baseOverlayTable,
    finalOverlayTable: arm9OverlayTable ?? baseOverlayTable,
    fileBytes: (id) => fileReplacements.get(id) ?? rom.files[id],
  });
  const arm9Project = headerRuntime?.arm9 ? { ...project, arm9: headerRuntime.arm9 } : project;
  const arm9 = headerRuntime?.arm9 || project.tms?.dirty || project.arm9Dirty ? prepareArm9ForExport(arm9Project, rom) : undefined;
  const priorityFileIds = codeInjectionPriorityPaths(project)
    .map((path) => resolvePlannedRomPathFileId(rom, plannedAdditions, insertedFiles, path))
    .filter((fileId): fileId is number => fileId !== undefined);
  const out = rom.save({
    forDsi,
    launcherTitle: project.session.launcherTitle,
    stripDsi: fiveBox,
    preserveDataLayout: true,
    preserveBw2PmcLayout: true,
    allowDamagedDsi: options.allowDamagedDsi ?? true,
    onWarning: options.onWarning,
    arm9,
    arm9OverlayTable,
    filenames: tombstones.length ? reservedNames : repairedLegacyPmcRootFnt ? rom.filenames : undefined,
    files: fileReplacements,
    insertedFiles,
    addedFiles: plannedAdditions.addedFiles,
    priorityFileIds,
    minimumLength: options.minimumRomLength,
    preserveOriginalLength: options.preserveOriginalLength,
  });
  return options.frostCompatibility ? exportFrostCompatibleRom(out, { forDsi, onWarning: options.onFrostWarning }) : out;
}

function codeInjectionPriorityPaths(project: ProjectState): string[] {
  const pmc = project.codeInjection?.pmc;
  if (!pmc) return [];
  return [
    pmc.overlayPath,
    PMC_SYMBOL_PATH,
    PMC_OVERLAY_ID_PATH,
    ...(project.codeInjection?.modules ?? []).map((module) => module.path),
    PMC_PATCHES_KEEP_PATH,
  ];
}

function compareRomAdditionPaths(a: { path: string }, b: { path: string }): number {
  // PMC enumerates the terminal /patches file-ID range at boot. Keep that
  // directory last when new NitroFS files are allocated so unrelated assets
  // (notably the large PWAN archive) can never be mistaken for RPM modules.
  const aIsPatch = a.path.startsWith("patches/");
  const bIsPatch = b.path.startsWith("patches/");
  if (aIsPatch !== bIsPatch) return aIsPatch ? 1 : -1;
  return a.path.localeCompare(b.path);
}

function prepareArm9ForExport(project: ProjectState, rom: NintendoDSRom): Uint8Array {
  const shouldCompress = project.arm9Compressed ?? isCodeCompressed(rom.arm9);
  return prepareArm9Download(project, rom, shouldCompress);
}

export function prepareArm9Download(project: ProjectState, rom: NintendoDSRom, shouldCompress: boolean): Uint8Array {
  const arm9 = project.arm9.slice();
  if (!shouldCompress) {
    setArm9CompressedStaticEnd(arm9, 0);
    return arm9;
  }

  const compressed = compressCode(arm9, { isArm9: true });
  if (!isCodeCompressed(compressed)) {
    setArm9CompressedStaticEnd(arm9, 0);
    return arm9;
  }
  setArm9CompressedStaticEnd(compressed, rom.arm9RamAddress + compressed.length);
  return compressed;
}

function normalizeMalformedNarcs(rom: NintendoDSRom, fileReplacements: Map<number, Uint8Array>): void {
  for (let fileId = 0; fileId < rom.files.length; fileId += 1) {
    if (!fileReplacements.has(fileId)) normalizeMalformedNarc(fileReplacements, fileId, rom.files[fileId]);
  }
  for (const [fileId, bytes] of [...fileReplacements]) {
    normalizeMalformedNarc(fileReplacements, fileId, bytes);
  }
}

function normalizeMalformedNarc(fileReplacements: Map<number, Uint8Array>, fileId: number, bytes: Uint8Array): void {
  const repair = repairNarcBytes(bytes);
  if (repair.changed) fileReplacements.set(fileId, repair.bytes);
}

function normalizeMalformedNarcBytes(bytes: Uint8Array): Uint8Array {
  return repairNarcBytes(bytes).bytes;
}

export function planRomAdditions(rom: NintendoDSRom, additions: Array<{ path: string; bytes: Uint8Array }>): PlannedRomAdditions {
  let filenames = cloneFolder(rom.filenames);
  let fileCount = rom.files.length;
  const insertedFiles: PlannedRomAdditions["insertedFiles"] = [];
  const addedFiles: PlannedRomAdditions["addedFiles"] = [];
  const pathFileIds = new Map<string, number>();

  // save() applies insertions in ascending numeric order, before appends.
  // Plan in that same order so a later insertion cannot invalidate an earlier
  // position. Group direct siblings as well: sorting full paths can interleave
  // a subdirectory with the files of its parent and split a new FNT range.
  const folderTail = (path: string): number => {
    const folder = findRomFolder(rom.filenames, parentRomPath(path));
    return folder?.files.length ? folder.firstId + folder.files.length : Infinity;
  };
  const ordered = [...additions].sort((a, b) => {
    const aTail = folderTail(a.path), bTail = folderTail(b.path);
    if (aTail !== bTail) return aTail < bTail ? -1 : 1;
    const aParent = parentRomPath(a.path), bParent = parentRomPath(b.path);
    return compareRomAdditionPaths({ path: `${aParent}/` }, { path: `${bParent}/` }) || a.path.localeCompare(b.path);
  });
  for (const file of ordered) {
    const insertionId = insertionIdForExistingFolder(filenames, file.path, fileCount);
    if (insertionId !== undefined) {
      const fileId = insertionId;
      filenames = shiftFileIdsAtOrAfter(filenames, fileId, 1);
      filenames = addFilePath(filenames, file.path, fileId);
      shiftPlannedPathFileIdsAtOrAfter(pathFileIds, fileId);
      insertedFiles.push({ ...file, fileId });
      pathFileIds.set(file.path, fileId);
      fileCount += 1;
      continue;
    }

    const fileId = fileCount;
    filenames = addFilePath(filenames, file.path, fileId);
    addedFiles.push(file);
    pathFileIds.set(file.path, fileId);
    fileCount += 1;
  }

  return { insertedFiles, addedFiles, pathFileIds };
}

function shiftPlannedPathFileIdsAtOrAfter(pathFileIds: Map<string, number>, fileId: number): void {
  for (const [path, existingId] of pathFileIds) {
    if (existingId >= fileId) pathFileIds.set(path, existingId + 1);
  }
}

function insertionIdForExistingFolder(filenames: Folder, path: string, fileCount: number): number | undefined {
  if (filenames.idOf(path) !== undefined) return undefined;
  const folder = findRomFolder(filenames, parentRomPath(path));
  if (!folder || folder.files.length === 0) return undefined;
  const tail = folder.firstId + folder.files.length;
  return tail < fileCount ? tail : undefined;
}

function resolvePlannedRomPathFileId(
  rom: NintendoDSRom,
  additions: PlannedRomAdditions,
  insertedFiles: Array<{ fileId: number }>,
  path: string,
): number | undefined {
  const addedId = additions.pathFileIds.get(path);
  if (addedId !== undefined) return addedId;
  const existingId = rom.filenames.idOf(path);
  return existingId === undefined ? undefined : shiftFileIdForInsertions(existingId, insertedFiles);
}

function shiftFileIdForInsertions(fileId: number, insertedFiles: Array<{ fileId: number }>): number {
  let shifted = fileId;
  for (const inserted of [...insertedFiles].sort((a, b) => a.fileId - b.fileId)) {
    if (shifted >= inserted.fileId) shifted += 1;
  }
  return shifted;
}

function shiftOverlayTableFileIds(table: Uint8Array, insertedFiles: Array<{ fileId: number }>): Uint8Array {
  if (insertedFiles.length === 0) return table;
  const out = table.slice();
  for (let offset = 0; offset + 32 <= out.length; offset += 32) {
    writeU32(out, offset + 24, shiftFileIdForInsertions(readU32(out, offset + 24), insertedFiles));
  }
  return out;
}

function findRomFolder(root: Folder, path: string): Folder | undefined {
  let folder: Folder | undefined = root;
  for (const part of path.split("/").filter(Boolean)) {
    folder = folder?.folders.find(([name]) => name === part)?.[1];
    if (!folder) return undefined;
  }
  return folder;
}

function parentRomPath(path: string): string {
  return path.split("/").filter(Boolean).slice(0, -1).join("/");
}

function patchOverlayFiles(project: ProjectState, rom: NintendoDSRom, fileReplacements: Map<number, Uint8Array>, baseTable: Uint8Array, headerCounts?: ReadonlyMap<number, { data: Uint8Array; offset: number; count: number }>): Uint8Array | undefined {
  const overlayReplacements = new Map<number, Uint8Array>();
  patchOverlayBackedStore(project, "grotto_odds", 36, overlayReplacements);
  patchOverlayBackedStore(project, "tutor_moves", BW2_TUTOR_MOVE_OVERLAY_ID, overlayReplacements);
  patchOverlayBackedStore(project, "move_effects_table", moveEffectHandlerOverlayId(project), overlayReplacements);
  const chartOverlayId = typeChartOverlayId(project);
  patchOverlayBackedStore(project, "type_chart", chartOverlayId, overlayReplacements, overlayRamAddress(baseTable, chartOverlayId));
  for (const overlayId of getDirtyStarterOverlayIds(project)) {
    const overlay = project.overlays[overlayId];
    if (overlay) overlayReplacements.set(overlayId, overlay);
  }
  for (const overlayId of getDirtyPatchOverlayIds(project)) {
    const overlay = project.overlays[overlayId];
    if (overlay) overlayReplacements.set(overlayId, overlay);
  }
  for (const [overlayId, edit] of headerCounts ?? []) {
    const data = (overlayReplacements.get(overlayId) ?? edit.data).slice();
    writeU32(data, edit.offset, edit.count);
    overlayReplacements.set(overlayId, data);
  }
  const table = baseTable.slice();
  for (let offset = 0; offset + 32 <= table.length; offset += 32) {
    const overlayId = readU32(table, offset);
    const data = overlayReplacements.get(overlayId);
    if (!data) continue;
    const fileId = readU32(table, offset + 24);
    const compressedSizeFlags = readU32(table, offset + 28);
    const flags = compressedSizeFlags >>> 24;
    fileReplacements.set(fileId, data);
    writeU32(table, offset + 8, data.length);
    writeU32(table, offset + 28, (flags & ~1) << 24);
  }
  const apFix = getBw2ApFixStatus(project) === "enabled"
    ? planBw2ApFix(rom.idCode, table, (id) => fileReplacements.get(id) ?? rom.files[id])
    : undefined;
  for (const [id, bytes] of apFix?.files ?? []) fileReplacements.set(id, bytes);
  const pmcId = project.codeInjection?.pmc?.overlayId;
  const excluded = new Set(pmcId === undefined ? [] : [pmcId]);
  if (fiveBoxPmcEnabled(project)) excluded.add(FIVE_BOX_PC_OVERLAY);
  const packed = recompressOverlayFiles(apFix?.table ?? table, (_, id) => fileReplacements.get(id) ?? rom.files[id],
    excluded);
  for (const [id, bytes] of packed.files) fileReplacements.set(id, bytes);
  return overlayReplacements.size || apFix || packed.files.size ? packed.table : undefined;
}

function patchOverlayBackedStore(project: ProjectState, name: NarcName, overlayId: number, overlayReplacements: Map<number, Uint8Array>, ramAddress?: number): void {
  const store = project.narcs[name];
  const overlay = project.overlays[overlayId];
  if (!store?.dirty.size) return;
  if (isReferenceTypeChartStore(store)) throw new Error("A reference type chart cannot be written to the ROM.");
  if (isRomFsTypeChartStore(store)) return;
  if (!overlay) throw new Error(`Reconnect the source ROM to export edits from overlay ${overlayId}.`);
  const match = /^overlay\d+:(.+)$/u.exec(store.sourcePath);
  if (!match) return;
  if (name === "move_effects_table") {
    const out = moveHandlerOverlay(project, overlay, moveEffectHandlerTableLayout(project));
    project.overlays[overlayId] = out;
    overlayReplacements.set(overlayId, out);
    return;
  }
  const offset = overlayTableOffset(project, name, overlay, ramAddress);
  if (offset === undefined) return;
  const out = overlay.slice();
  out.set(store.rawFiles[0] ?? new Uint8Array(), offset);
  project.overlays[overlayId] = out;
  overlayReplacements.set(overlayId, out);
}

function overlayTableOffset(project: ProjectState, name: NarcName, overlay: Uint8Array, ramAddress?: number): number | undefined {
  if (name === "grotto_odds") return grottoOddsTableOffset(project.session.baseVersion);
  if (name === "tutor_moves") return tutorMoveTableOffset(project.session.baseVersion);
  if (name === "move_effects_table") return moveEffectHandlerTableOffset(project);
  if (name === "type_chart") return typeChartTableOffset(project, overlay, ramAddress);
  return undefined;
}
