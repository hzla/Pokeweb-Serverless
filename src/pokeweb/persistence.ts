import { hydrateMoveEffectsSource } from "./moveEffectsModel";
import { hydrateItemExpansionFromRom } from "./itemExpansionModel";
import { hasInstalledAbilityRuntime, hydrateAbilityEffectsSource } from "./abilityRuntimeContext";
import { prepareAbilityRuntimeTemplates } from "./abilityRuntimeTemplates";
import { hydrateTrainerRosters } from "./trainerRosterModel";
import { hydrateTrainerCustomizationSources } from "./trainerCustomizationModel";
import { hydrateTrainerFieldConditionsSources } from "./trainerFieldConditionsModel";
import { hydrateTrainerLevelCapsSources } from "./trainerLevelCapsModel";
import { hydrateAddedTrainerSource } from "./trainerAppendMetadata";
import { hydrateNaturePalettes } from "./naturePaletteModel";
import { hydrateNaturePaletteRuntime } from "./naturePaletteRuntime";
import { hydrateItemEffectsSource } from "./itemEffectsModel";
import type { ProjectState } from "./projectStore";
import { ProjectSaveQueue, createProjectSaveScheduler, type ProjectSaveScheduler } from "./projectSaveScheduler";
import { createProjectDocument, readProjectDocument, type ProjectDocument } from "./projectDocument";
import { openProjectSession, refreshProjectSessionIndexes } from "./projectSession";
import { cacheBw2ScriptRuntimeContext } from "./bw2ScriptOverlayContext";
import { assertRomImportAllowed } from "./romImportGuard";
import { hydrateReadableOverlays, overlayRamAddress, readOptionalNativeData } from "./nativeRomData";
import { parseTms } from "./tmModel";
import { decompressCode } from "../nds/codeCompression";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { ensureMoveEffectHandlerStore, moveEffectHandlerOverlayId } from "./moveEffectHandlerModel";
import { BW2_TUTOR_MOVE_OVERLAY_ID, createTutorMoveStore } from "./tutorMoveModel";
import { createGrottoOddsStore } from "./martGrottoModel";
import { PLEDGE_TUTOR_PICKER_OVERLAY_ID } from "./pledgeTutorPatch";
import { hydrateMastersheetFromRom } from "./mastersheetRomFile";
import { hydratePwanAnimationsFromRom } from "./pwanAnimationModel";
import { hydrateW2AnimFromRom } from "./w2animAnimationModel";
import { hydrateAnimStreamsFromRom } from "./animStreamsModel";
import { hydrateKoMoveLearnsetFromRom } from "./koMoveLearnsetModel";
import { hydrateTrainerLocationTables } from "./trainerLocationModel";
import { hydrateCascadePersonalSources } from "./cascadeWhitePersonalModel";
import { hydrateBattleLogInstallMetadata } from "./battleLogModel";
import { createTypeChartStore, isRomFsTypeChartStore, typeChartOverlayId } from "./typeChartModel";

import { ACTIVE_PROJECT_KEY, ACTIVE_ROM_KEY, ACTIVE_ROM_METADATA_KEY, openDb, PROJECT_STORE_NAME, requestToPromise, ROM_STORE_NAME, transactionToPromise } from "./romDatabase";
import { importHistory } from "./romHistory";
import { writeRomTransaction, deleteRomChunks, readStoredRom, writeStoredRom, type ActiveRomMetadata } from "./romStorage";

export type { ActiveRomMetadata } from "./romStorage";

const projectSaveQueue = new ProjectSaveQueue<ProjectState>(persistActiveProject);

export function saveActiveProject(project: ProjectState): Promise<void> {
  return projectSaveQueue.save(project);
}

async function persistActiveProject(project: ProjectState): Promise<void> {
  const source = project.originalRomBytes;
  if (source) {
    // Editors often borrow the stored ROM into originalRomBytes; writing that
    // same buffer back would re-store hundreds of MB on every save.
    if (source !== cachedRomBytes) await saveActiveRomBytes(source, activeRomMetadataFromProject(project));
    if (project.originalRomBytes === source) delete project.originalRomBytes;
  }
  const compact = await activeRomMatchesProject(project);
  const db = await openDb();
  try {
    // No await between snapshot construction and put: IndexedDB serializes now.
    const snapshot = persistableProject(project, compact);
    const transaction = db.transaction(PROJECT_STORE_NAME, "readwrite");
    const complete = transactionToPromise(transaction);
    await Promise.all([
      requestToPromise(transaction.objectStore(PROJECT_STORE_NAME).put(snapshot, ACTIVE_PROJECT_KEY)), complete,
    ]);
  } finally { db.close(); }
}

/** Commit a verified restore and its new export base in one transaction. */
export async function replaceActiveProject(project: ProjectState): Promise<void> {
  const source = project.originalRomBytes;
  if (!source) throw new Error("Missing ROM for project restore.");
  const metadata = activeRomMetadataFromProject(project);
  const db = await openDb();
  try {
    await writeRomTransaction(db, source, metadata, true, persistableProject(project, true));
    releaseActiveRomBytes();
    keepRomBytes(source, JSON.stringify(metadata));
    delete project.originalRomBytes;
  } finally { db.close(); }
}

export async function loadActiveProject(): Promise<ProjectState | undefined> {
  const db = await openDb();
  let stored: unknown;
  try {
    stored = await requestToPromise<unknown>(
      db.transaction(PROJECT_STORE_NAME, "readonly").objectStore(PROJECT_STORE_NAME).get(ACTIVE_PROJECT_KEY),
    );
  } finally { db.close(); }
  if (stored === undefined) return undefined;
  const { document, originalRomBytes } = readProjectDocument(stored);
  const project = openProjectSession(document);
  await assertRomImportAllowed(project.romInfo.idCode);
  if (originalRomBytes) {
    await assertRomImportAllowed(originalRomBytes);
    await saveActiveRomBytes(originalRomBytes, activeRomMetadataFromProject(project));
  }
  await hydratePersistedProject(project, originalRomBytes);
  refreshProjectSessionIndexes(project);
  if (originalRomBytes) await saveActiveProject(project);
  return project;
}

/**
 * Saves a new mastersheet into the stored project without touching the rest of it. The Mastersheet Viewer edits
 * the sheet while the editor tab may hold newer edits to everything else; writing its whole copy would undo them.
 */
export async function saveActiveProjectMastersheet(markdown: string): Promise<void> {
  const db = await openDb();
  try {
    const transaction = db.transaction(PROJECT_STORE_NAME, "readwrite");
    const store = transaction.objectStore(PROJECT_STORE_NAME);
    const complete = transactionToPromise(transaction);
    const stored = await requestToPromise<unknown>(store.get(ACTIVE_PROJECT_KEY));
    if (!stored || typeof stored !== "object") throw new Error("There's no project saved in this browser.");
    const value = stored as { docs?: Record<string, unknown> };
    value.docs = { romTitle: "", ...(value.docs ?? {}), mastersheetMarkdown: markdown };
    await Promise.all([requestToPromise(store.put(value, ACTIVE_PROJECT_KEY)), complete]);
  } finally { db.close(); }
}

export async function clearActiveProject(): Promise<void> {
  releaseActiveRomBytes();
  const db = await openDb();
  try {
    const transaction = db.transaction([PROJECT_STORE_NAME, ROM_STORE_NAME], "readwrite");
    const complete = transactionToPromise(transaction);
    const roms = transaction.objectStore(ROM_STORE_NAME);
    await Promise.all([
      requestToPromise(transaction.objectStore(PROJECT_STORE_NAME).delete(ACTIVE_PROJECT_KEY)),
      requestToPromise(roms.delete(ACTIVE_ROM_KEY)),
      requestToPromise(roms.delete(ACTIVE_ROM_METADATA_KEY)),
      requestToPromise(deleteRomChunks(roms)), complete,
    ]);
  } finally { db.close(); }
}

export async function saveActiveRomBytes(bytes: Uint8Array, metadata?: ActiveRomMetadata): Promise<void> {
  releaseActiveRomBytes();
  await writeStoredRom(bytes, metadata);
  // The bytes just written are the stored ROM; reuse them instead of reading them back.
  keepRomBytes(bytes, JSON.stringify(metadata ?? (await storedRomMetadataOrNull())));
}

/** Reattach a missing export base without discarding the saved project's edits. */
export async function reconnectActiveRom(project: ProjectState, bytes: Uint8Array, fileName: string): Promise<void> {
  await assertRomImportAllowed(bytes);
  const rom = new NintendoDSRom(bytes, { fileData: "view" });
  const development = await importHistory(rom);
  if (development) {
    bytes = development.bytes;
    await assertRomImportAllowed(bytes);
  }
  if (rom.idCode !== project.romInfo.idCode || rom.name !== project.romInfo.title ||
      bytes.length !== project.romInfo.size || fileName !== project.romInfo.fileName)
    throw new Error(`Choose the same source ROM, ${project.romInfo.fileName}, to keep this project's edits.`);
  if (project.romInfo.sourceSha256) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>));
    const hash = Array.from(digest, value => value.toString(16).padStart(2, "0")).join("");
    if (hash !== project.romInfo.sourceSha256) throw new Error("The selected ROM differs from this project's source ROM.");
  }
  await saveActiveRomBytes(bytes, activeRomMetadataFromProject(project));
  await hydratePersistedProject(project, bytes);
  refreshProjectSessionIndexes(project);
}

export function compactRomBytes(bytes: Uint8Array): Uint8Array {
  return new NintendoDSRom(bytes).save();
}

/*
 * Every IndexedDB read of the source ROM materialises a fresh copy of the whole
 * file (hundreds of MB). Editors often ask for it several times in a burst
 * (three loaders at once, again on every list selection), so share one copy:
 * concurrent callers await the same read, and the copy is kept until the ROM
 * has gone unused for a while, then released for the garbage collector.
 * Callers treat these bytes as read-only, as they already must for
 * project.originalRomBytes.
 */
const ROM_CACHE_IDLE_MS = 30_000;
let cachedRomBytes: Uint8Array | undefined;
let cachedRomStamp: string | undefined;
let pendingRomBytes: Promise<Uint8Array | undefined> | undefined;
let romCacheTimer: ReturnType<typeof setTimeout> | undefined;
let romCacheGeneration = 0;

function keepRomBytes(bytes: Uint8Array | undefined, stamp?: string): void {
  cachedRomBytes = bytes;
  cachedRomStamp = bytes ? stamp : undefined;
  if (romCacheTimer !== undefined) clearTimeout(romCacheTimer);
  romCacheTimer = bytes ? setTimeout(() => releaseActiveRomBytes(), ROM_CACHE_IDLE_MS) : undefined;
}

async function storedRomMetadataOrNull(): Promise<ActiveRomMetadata | null> {
  return (await loadActiveRomMetadata()) ?? null;
}

/** Drops the shared in-memory copy (the IndexedDB copy is untouched). */
export function releaseActiveRomBytes(): void {
  romCacheGeneration += 1;
  pendingRomBytes = undefined;
  keepRomBytes(undefined);
}

/** A cheap fingerprint of the stored ROM (metadata only), to notice another tab replacing it. */
async function storedRomStamp(): Promise<string | undefined> {
  const db = await openDb();
  try {
    const store = db.transaction(ROM_STORE_NAME, "readonly").objectStore(ROM_STORE_NAME);
    const [metadata, count] = await Promise.all([
      requestToPromise<ActiveRomMetadata | undefined>(store.get(ACTIVE_ROM_METADATA_KEY)),
      requestToPromise<number>(store.count(ACTIVE_ROM_KEY)),
    ]);
    return count > 0 ? JSON.stringify(metadata ?? null) : undefined;
  } finally {
    db.close();
  }
}

export async function loadActiveRomBytes(): Promise<Uint8Array | undefined> {
  if (cachedRomBytes) {
    const bytes = cachedRomBytes;
    const stamp = await storedRomStamp();
    if (stamp !== undefined && stamp === cachedRomStamp && cachedRomBytes === bytes) {
      keepRomBytes(bytes, stamp);
      return bytes;
    }
    if (cachedRomBytes === bytes) releaseActiveRomBytes();
  }
  if (!pendingRomBytes) {
    const generation = romCacheGeneration;
    let stamp: string | undefined;
    const read = (async () => {
      stamp = await storedRomStamp();
      const db = await openDb();
      try {
        return await readStoredRom(db.transaction(ROM_STORE_NAME, "readonly").objectStore(ROM_STORE_NAME));
      } finally {
        db.close();
      }
    })();
    pendingRomBytes = read;
    void read.then(
      (bytes) => {
        if (generation !== romCacheGeneration) return;
        pendingRomBytes = undefined;
        keepRomBytes(bytes, stamp);
      },
      () => {
        if (generation === romCacheGeneration) pendingRomBytes = undefined;
      },
    );
  }
  return pendingRomBytes;
}

export async function loadActiveRomMetadata(): Promise<ActiveRomMetadata | undefined> {
  const db = await openDb();
  const metadata = await requestToPromise<ActiveRomMetadata | undefined>(db.transaction(ROM_STORE_NAME, "readonly").objectStore(ROM_STORE_NAME).get(ACTIVE_ROM_METADATA_KEY));
  db.close();
  return metadata;
}

export async function hasActiveRomBytes(): Promise<boolean> {
  const db = await openDb();
  const count = await requestToPromise<number>(db.transaction(ROM_STORE_NAME, "readonly").objectStore(ROM_STORE_NAME).count(ACTIVE_ROM_KEY));
  db.close();
  return count > 0;
}

/** A second tab may replace the origin-wide ROM cache while this project stays open. */
export async function activeRomMatchesProject(project: ProjectState): Promise<boolean> {
  const db = await openDb();
  try {
    const store = db.transaction(ROM_STORE_NAME, "readonly").objectStore(ROM_STORE_NAME);
    const [metadata, count] = await Promise.all([
      requestToPromise<ActiveRomMetadata | undefined>(store.get(ACTIVE_ROM_METADATA_KEY)),
      requestToPromise<number>(store.count(ACTIVE_ROM_KEY)),
    ]);
    const matches = count > 0 && (!metadata || (
      metadata.fileName === project.romInfo.fileName &&
      (metadata.idCode === undefined || metadata.idCode === project.romInfo.idCode) &&
      (metadata.sourceSize === undefined || metadata.sourceSize === project.romInfo.size) &&
      (metadata.sourceSha256 === undefined || metadata.sourceSha256 === project.romInfo.sourceSha256)
    ));
    // Another tab replaced the stored ROM: never serve the old in-memory copy.
    if (!matches) releaseActiveRomBytes();
    return matches;
  } finally {
    db.close();
  }
}

export function debounceProjectSave(
  delayMs = 350,
  callbacks: { onError?: (error: unknown, project: ProjectState) => void; onSaved?: (project: ProjectState) => void } = {},
): ProjectSaveScheduler<ProjectState> {
  return createProjectSaveScheduler(saveActiveProject, { delayMs, ...callbacks });
}

/** Build only the persisted shape; the storage boundary owns serialization. */
export function persistableProject(project: ProjectState, compactRawFiles: boolean): ProjectDocument {
  return createProjectDocument(project, compactRawFiles);
}

async function hydratePersistedProject(project: ProjectState, availableSource?: Uint8Array): Promise<void> {
  if (!await activeRomMatchesProject(project)) return;
  const romBytes = availableSource ?? await loadActiveRomBytes();
  if (!romBytes) return;
  if (!availableSource) await assertRomImportAllowed(romBytes);
  const rom = new NintendoDSRom(romBytes, { fileData: "view" });
  // Recovery context belongs to an unavailable source. Rebuild it from the
  // verified source now, including for legacy saves that serialized caches.
  delete project.bw2ScriptRuntimeContext;
  if (project.arm9.length === 0) {
    project.arm9 = readOptionalNativeData(() => decompressCode(rom.arm9)) ?? project.arm9;
  }
  const w2anim = readOptionalNativeData(() => hydrateW2AnimFromRom(project, rom));
  for (const hydrate of [
    hydrateCascadePersonalSources, hydrateKoMoveLearnsetFromRom, hydrateTrainerLocationTables,
    hydrateTrainerFieldConditionsSources, hydrateTrainerCustomizationSources, hydrateTrainerRosters,
    hydrateTrainerLevelCapsSources, hydrateItemEffectsSource, hydrateItemExpansionFromRom, hydrateAbilityEffectsSource,
    hydrateMoveEffectsSource, hydrateMastersheetFromRom, hydrateNaturePalettes, hydrateNaturePaletteRuntime,
    hydrateBattleLogInstallMetadata,
  ]) {
    readOptionalNativeData(() => hydrate(project, rom));
  }
  if (hasInstalledAbilityRuntime(project)) await prepareAbilityRuntimeTemplates().catch(() => undefined);

  for (const store of Object.values(project.narcs)) {
    if (!store || store.fileId < 0) continue;
    const hasMissingFiles = store.rawFiles.length === 0 || store.rawFiles.some((file) => file.length === 0);
    if (store.container === "file") {
      if (hasMissingFiles) store.rawFiles = [rom.files[store.fileId].slice()];
      store.fileCount = 1;
      continue;
    }
    if (isRomFsTypeChartStore(store)) {
      if (hasMissingFiles) store.rawFiles = [rom.files[store.fileId].slice()];
      store.fileCount = 1;
      continue;
    }
    if (!hasMissingFiles && store.filenames) continue;
    const narc = new NARC(rom.files[store.fileId]);
    if (hasMissingFiles) store.rawFiles = hydrateNarcRawFiles(store.rawFiles, store.dirty, store.fileCount, narc.files, store.structureDirty);
    store.filenames ??= narc.filenames;
    store.fileCount = store.rawFiles.length;
  }

  // Streams without embedded palettes need the native sprite files restored
  // above. Reading compact save placeholders would silently drop those sides.
  if (!w2anim && !project.pwanAnimations?.dirty && !project.trainerPwanAnimations?.dirty &&
      (((project.pwanAnimations?.overrides.length ?? 0) === 0 || !project.pwanAnimations?.detectedArchive) ||
       ((project.trainerPwanAnimations?.overrides.length ?? 0) === 0 || !project.trainerPwanAnimations?.detectedArchive))) {
    if (!readOptionalNativeData(() => hydrateAnimStreamsFromRom(project, rom))) {
      readOptionalNativeData(() => hydratePwanAnimationsFromRom(project, rom));
    }
  }
  hydrateAddedTrainerSource(project, rom);

  if (!project.tms?.dirty) project.tms = parseTms(project, rom.arm9RamAddress);

  const overlayIds: number[] = [];
  if (project.session.baseRom === "BW2" && (project.narcs.items || project.narcs.personal)) overlayIds.push(167);
  const moveEffectOverlayId = moveEffectHandlerOverlayId(project);
  const chartOverlayId = typeChartOverlayId(project);
  if (project.narcs.grotto_odds || project.overlays[36]?.length === 0) overlayIds.push(36);
  if (project.session.baseRom === "BW2" && (project.narcs.personal || project.narcs.tutor_moves || project.narcs.grotto_odds || project.overlays[BW2_TUTOR_MOVE_OVERLAY_ID])) {
    overlayIds.push(BW2_TUTOR_MOVE_OVERLAY_ID, PLEDGE_TUTOR_PICKER_OVERLAY_ID);
  }
  if (project.narcs.move_effects_table || project.overlays[moveEffectOverlayId]?.length === 0) overlayIds.push(moveEffectOverlayId);
  const chart = project.narcs.type_chart;
  if ((chart && !isRomFsTypeChartStore(chart)) ||
      project.overlays[chartOverlayId]?.length === 0) overlayIds.push(chartOverlayId);
  for (const overlayId of project.patches?.dirtyOverlayIds ?? []) {
    if (!project.overlays[overlayId] || project.overlays[overlayId]?.length === 0) overlayIds.push(overlayId);
  }
  hydrateMissingOverlays(project, rom, overlayIds);

  if (project.narcs.grotto_odds && !project.narcs.grotto_odds.dirty.size) {
    const store = createGrottoOddsStore(project.overlays[36], project.session.baseVersion);
    if (store) project.narcs.grotto_odds = store;
    else delete project.narcs.grotto_odds;
  }
  if (project.narcs.tutor_moves && !project.narcs.tutor_moves.dirty.size) {
    const overlay = project.overlays[BW2_TUTOR_MOVE_OVERLAY_ID];
    const store = overlay && readOptionalNativeData(() => createTutorMoveStore(overlay, project.session.baseVersion));
    if (store) project.narcs.tutor_moves = store;
    else delete project.narcs.tutor_moves;
  }
  if (project.narcs.move_effects_table) {
    try { ensureMoveEffectHandlerStore(project); }
    catch { /* Preserve saved edits; the editors report incompatible legacy table locations. */ }
  }
  if (chart && !chart.dirty.size && !isRomFsTypeChartStore(chart)) {
    const ramAddress = overlayRamAddress(project.patches?.arm9OverlayTable ?? rom.arm9OverlayTable, chartOverlayId);
    project.narcs.type_chart = createTypeChartStore(project, project.overlays[chartOverlayId], ramAddress);
  }
  if (project.narcs.scripts) cacheBw2ScriptRuntimeContext(project, rom);
}

export function hydrateMissingOverlays(project: ProjectState, rom: NintendoDSRom, overlayIds: number[]): void {
  hydrateReadableOverlays(project, rom, overlayIds);
}

export function hydrateNarcRawFiles(
  persistedFiles: Uint8Array[],
  dirtyFileIds: ReadonlySet<number>,
  persistedFileCount: number,
  originalFiles: Uint8Array[],
  structureDirty = false,
): Uint8Array[] {
  const fileCount = structureDirty ? persistedFileCount : Math.max(persistedFileCount, persistedFiles.length, originalFiles.length);
  return Array.from({ length: fileCount }, (_unused, index) => {
    const persisted = persistedFiles[index];
    // The caller transfers ownership of deserialized and freshly parsed bytes.
    // NARC already owns each member; copying again doubles restore allocations.
    if (dirtyFileIds.has(index)) return persisted ?? new Uint8Array();
    if (persisted?.length) return persisted;
    return originalFiles[index] ?? new Uint8Array();
  });
}

function activeRomMetadataFromProject(project: ProjectState): ActiveRomMetadata {
  return {
    fileName: project.romInfo.fileName || `${project.session.romName || "cached-rom"}.nds`,
    fairy: project.session.fairy,
    selectedNarcs: Object.keys(project.narcs).filter((name) => Boolean(project.narcs[name as keyof ProjectState["narcs"]])),
    idCode: project.romInfo.idCode,
    sourceSize: project.romInfo.size,
    sourceSha256: project.romInfo.sourceSha256,
  };
}
