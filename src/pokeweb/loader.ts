import { hydratePwtQuotas } from "./pwtMatchmaking";
import { hydrateSpeciesExpansion } from "./speciesExpansionIds";
import { hydrateMegaEvolutionFromRom } from "./megaEvolutionModel";
import { hydrateItemExpansionFromRom } from "./itemExpansionModel";
import { hydrateMoveEffectsSource } from "./moveEffectsModel";
import { hasInstalledAbilityRuntime, hydrateAbilityEffectsSource } from "./abilityRuntimeContext";
import { prepareAbilityRuntimeTemplates } from "./abilityRuntimeTemplates";
import { hydrateTrainerRosters } from "./trainerRosterModel";
import { loadTrainerClassBattleMusic } from "./trainerClassBattleMusic";
import { hydrateTrainerCustomizationSources } from "./trainerCustomizationModel";
import { hydrateTrainerFieldConditionsSources } from "./trainerFieldConditionsModel";
import { hydrateTrainerLevelCapsSources } from "./trainerLevelCapsModel";
import { hydrateAddedTrainerSource } from "./trainerAppendMetadata";
import { hydrateNaturePalettes } from "./naturePaletteModel";
import { hydrateNaturePaletteRuntime } from "./naturePaletteRuntime";
import { hydrateItemEffectsSource } from "./itemEffectsModel";
import { hydrateCGearButtons } from "./cgearButtonsModel";
import { hydrateSystemShops } from "./systemShopsModel";
import { hydrateFlyDestinationsFromRom } from "./flyDestinationModel";
import { cacheBw2ScriptRuntimeContext } from "./bw2ScriptOverlayContext";
import { hydrateCustomUi } from "./customUiModel";
import { readU16 } from "../nds/binary";
import { assertRomImportAllowed } from "./romImportGuard";
import { repairDecompressedArm9CompressionMetadata } from "../nds/arm9ModuleParams";
import { decompressCode, isCodeCompressed } from "../nds/codeCompression";
import { hydrateReadableOverlays, overlayRamAddress, readOptionalNativeData } from "./nativeRomData";
import { NARC } from "../nds/narc";
import { importHistory, type ExternalEditResolver } from "./romHistory";
import { NintendoDSRom } from "../nds/rom";
import { openNitroFsRom } from "../nds/romFileReader";
import {
  BW2_MESSAGE_BANKS,
  BW2_NARCS,
  BW_MESSAGE_BANKS,
  BW_NARCS,
  GEN4_MESSAGE_BANKS,
  HEADER_NARCS,
  headerDefinitionsFor,
  VERSION_BY_ID_CODE_EXACT,
  VERSION_BY_ID_CODE_PREFIX,
  detectVersionInfo,
  gen4NarcDefinitions,
  isGen4BaseRom,
  isGen4Project,
  isGen5BaseRom,
  type BaseRom,
  type BaseVersion,
  type Gen4Version,
  type NarcDefinition,
  type NarcName,
  type TextBankSource,
} from "./constants";
import { getNarcFormats } from "./formats";
import { normalizeEncounterFormReferences } from "./encounterModel";
import { createGrottoOddsStore } from "./martGrottoModel";
import { parseHeaders } from "./headerModel";
import { ensureMoveEffectHandlerStore, moveEffectHandlerOverlayId } from "./moveEffectHandlerModel";
import { detectPmcInstallFromRom } from "./pmcModel";
import { decodeStandaloneStreamManifest, STANDALONE_STREAM_MANIFEST_PATH } from "./standaloneStreamManifest";
import { hydrateMastersheetFromRom } from "./mastersheetRomFile";
import { hydratePwanAnimationsFromRom } from "./pwanAnimationModel";
import { hydrateW2AnimFromRom } from "./w2animAnimationModel";
import { hydrateAnimStreamsFromRom } from "./animStreamsModel";
import { hydrateKoMoveLearnsetFromRom } from "./koMoveLearnsetModel";
import { hydrateTrainerLocationTables } from "./trainerLocationModel";
import { hydrateCascadePersonalSources } from "./cascadeWhitePersonalModel";
import { hydrateBattleLogInstallMetadata } from "./battleLogModel";
import { detectWhite2ExpandedRigAtlasPatchState } from "./expandedRigAtlasPatch";
import { createFileStore, createNarcStore, type ProjectState, type TextState } from "./projectStore";
import { refreshProjectSessionIndexes } from "./projectSession";
import { getStarterOverlayIds } from "./starterModel";
import { PROFESSOR_INTRO_OVERLAY_IDS } from "./professorIntroModel";
import { cleanDisplayText, decodeGen4TextBank, decodeGen5TextBank, type TextEntry } from "./text";
import {
  BLACK2UPGRADE_TYPE_CHART_ROMFS_PATH,
  TYPE_CHART_ROMFS_PATH,
  TYPE_CHART_FAIRY_TYPE_COUNT,
  createRomFsTypeChartStore,
  createTypeChartStore,
  typeChartOverlayId,
} from "./typeChartModel";
import { isTmTableEditable, parseTms } from "./tmModel";
import { BW2_TUTOR_MOVE_OVERLAY_ID, createTutorMoveStore } from "./tutorMoveModel";
import { PLEDGE_TUTOR_PICKER_OVERLAY_ID } from "./pledgeTutorPatch";

export type LoadOptions = {
  fairy?: boolean;
  expandSprites?: boolean;
  selectedNarcs?: NarcName[];
  resolveExternal?: ExternalEditResolver;
};

export type LoadProgress = (message: string) => void;

export async function loadProjectFromRomFile(file: File, options: LoadOptions = {}, onProgress?: LoadProgress): Promise<ProjectState> {
  if (!file.name.toLowerCase().endsWith(".nds")) throw new Error("Please upload a .nds ROM file");

  await reportLoadProgress(onProgress, "Reading ROM file");
  const bytes = new Uint8Array(await file.arrayBuffer());
  return loadProjectFromRomBytes(bytes, file.name, options, onProgress);
}

export async function loadProjectFromRomBytes(bytes: Uint8Array, fileName = "cached-rom.nds", options: LoadOptions = {}, onProgress?: LoadProgress): Promise<ProjectState> {
  await assertRomImportAllowed(bytes);
  let rom = new NintendoDSRom(bytes, { fileData: "view" });
  const development = await importHistory(rom, options.resolveExternal ?? (async (_head, recovered) => {
    if (recovered) return recovered;
    throw new Error("This ROM changed outside Pokeweb. Import it with a matching copy of the previous export.");
  }));
  if (development) {
    bytes = development.bytes;
    await assertRomImportAllowed(bytes);
    rom = new NintendoDSRom(bytes, { fileData: "view" });
  }
  // Only the Black 2 Upgrade installer needs an exact clean US base-ROM hash.
  const sourceSha256 = development?.history.revisions.at(-1)?.hash ?? (rom.idCode === "IREO" ? await sha256Hex(bytes) : undefined);

  await reportLoadProgress(onProgress, "Decompressing ARM9");
  const { project, version, arm9 } = createRomProject(rom, fileName, options.fairy, sourceSha256);
  project.romHistory = development?.history;
  if (development?.detachedSources) project.scriptSources = development.detachedSources;
  project.rigAtlas = detectRigAtlasSettings(rom, arm9);
  if (isGen5BaseRom(version.baseRom)) {
    project.codeInjection = readOptionalNativeData(() => detectPmcInstallFromRom(rom));
    readOptionalNativeData(() => hydratePwtQuotas(project, rom));
    for (const hydrate of [hydrateMegaEvolutionFromRom, hydrateItemExpansionFromRom, hydrateSpeciesExpansion]) {
      readOptionalNativeData(() => hydrate(project, rom));
    }
    const standaloneManifestId = rom.filenames.idOf(STANDALONE_STREAM_MANIFEST_PATH);
    if (standaloneManifestId !== undefined) {
      const manifest = readOptionalNativeData(() => decodeStandaloneStreamManifest(rom.files[standaloneManifestId]));
      if (manifest) (project.codeInjection ??= {}).standaloneStreams = manifest;
    }
    for (const hydrate of [hydrateCustomUi, hydrateCGearButtons, hydrateSystemShops, hydrateCascadePersonalSources, hydrateBattleLogInstallMetadata]) {
      readOptionalNativeData(() => hydrate(project, rom));
    }
    if (!readOptionalNativeData(() => hydrateAnimStreamsFromRom(project, rom)) &&
        !readOptionalNativeData(() => hydrateW2AnimFromRom(project, rom))) {
      readOptionalNativeData(() => hydratePwanAnimationsFromRom(project, rom));
    }
    for (const hydrate of [
      hydrateKoMoveLearnsetFromRom, hydrateTrainerLocationTables, hydrateTrainerFieldConditionsSources,
      hydrateTrainerCustomizationSources, hydrateTrainerRosters, hydrateTrainerLevelCapsSources,
      hydrateNaturePalettes, hydrateNaturePaletteRuntime, hydrateItemEffectsSource, hydrateAbilityEffectsSource,
      hydrateMoveEffectsSource, hydrateFlyDestinationsFromRom,
    ]) {
      readOptionalNativeData(() => hydrate(project, rom));
    }
    if (hasInstalledAbilityRuntime(project)) await prepareAbilityRuntimeTemplates().catch(() => undefined);
  }
  readOptionalNativeData(() => hydrateMastersheetFromRom(project, rom));

  const selectedNarcs = new Set<NarcName>(options.selectedNarcs ?? []);
  const shouldExtract = (definition: NarcDefinition) => definition.required || selectedNarcs.size === 0 || selectedNarcs.has(definition.name) || (definition.name === "baby_species" && selectedNarcs.has("personal"));

  if (isGen4BaseRom(version.baseRom)) {
    await reportLoadProgress(onProgress, "Extracting Gen 4 NARCs");
    extractNarcSet(rom, project, gen4NarcDefinitions(version).filter(shouldExtract));

    await reportLoadProgress(onProgress, "Decoding Gen 4 message banks");
    decodeTextNarcs(project);

    await reportLoadProgress(onProgress, "Indexing trainer metadata");
    indexTrpokInfo(project);
    hydrateAddedTrainerSource(project, rom);

    await reportLoadProgress(onProgress, "Parsing Gen 4 headers");
    project.headers = readOptionalNativeData(() => parseHeaders(project)) ?? { count: 0, rows: {} };

    await reportLoadProgress(onProgress, "Parsing TM table");
    loadArm9Tables(project, rom.arm9RamAddress);
    return project;
  }

  await reportLoadProgress(onProgress, "Extracting header NARCs");
  const headerNarcs = headerDefinitionsFor(version.baseRom).filter(def => shouldExtract(def) || (def.name === "scripts" && selectedNarcs.has("overworlds")));
  extractNarcSet(rom, project, headerNarcs);

  await reportLoadProgress(onProgress, "Decoding message banks");
  decodeTextNarcs(project);

  await reportLoadProgress(onProgress, "Extracting editor NARCs");
  const editNarcs = [...(version.baseRom === "BW" ? BW_NARCS : BW2_NARCS)].filter(shouldExtract);
  if (options.expandSprites) {
    editNarcs.push({ path: "a/0/0/4", name: "pokemon_sprites" }, { path: "a/0/0/7", name: "pokemon_icons" });
  }
  extractNarcSet(rom, project, editNarcs);
  normalizeEncounterFormReferences(project);

  if (selectedNarcs.size === 0 || selectedNarcs.has("grottos") || selectedNarcs.has("moves") || selectedNarcs.has("items") || selectedNarcs.has("personal") || selectedNarcs.has("starter_sprites") || (project.session.baseRom === "BW2" && (selectedNarcs.has("scripts") || selectedNarcs.has("tutor_moves")))) {
    await reportLoadProgress(onProgress, "Extracting overlays");
    extractOverlays(rom, project, selectedNarcs);
  }
  readOptionalNativeData(() => loadTrainerClassBattleMusic(project, rom));

  await reportLoadProgress(onProgress, "Indexing trainer metadata");
  indexTrpokInfo(project);
  hydrateAddedTrainerSource(project, rom);

  await reportLoadProgress(onProgress, "Parsing headers");
  project.headers = parseHeaders(project);

  await reportLoadProgress(onProgress, "Parsing TM table");
  loadArm9Tables(project, rom.arm9RamAddress);

  if (project.narcs.scripts) cacheBw2ScriptRuntimeContext(project, rom);
  if (project.codeInjection?.megaEvolution?.routes.length) {
    const { hydrateMegaContentFromRoutes } = await import("./megaContentModel");
    readOptionalNativeData(() => hydrateMegaContentFromRoutes(project));
  }
  return project;
}

function createRomProject(rom: NintendoDSRom, fileName: string, fairy = false, sourceSha256?: string) {
  const bytes = rom.data;
  const arm9Compressed = isCodeCompressed(rom.arm9);
  const arm9 = readOptionalNativeData(() => decompressCode(rom.arm9)) ?? new Uint8Array();
  const idCode = rom.idCode.toUpperCase();
  const version = VERSION_BY_ID_CODE_EXACT[idCode] ?? VERSION_BY_ID_CODE_PREFIX[idCode.slice(0, 3)]
    ?? detectVersionInfo(readU16(arm9, 14), idCode);
  const formats = getNarcFormats(version.baseRom);
  const project: ProjectState = {
    // Keep the input as the export base; rebuilding here duplicates the entire ROM.
    originalRomBytes: bytes,
    session: {
      romName: fileName.replace(/\.nds$/iu, ""),
      generation: version.generation,
      baseVersion: version.baseVersion,
      baseRom: version.baseRom,
      fairy,
      fileIds: {},
      blacklist: [],
    },
    romInfo: {
      title: rom.name,
      idCode: rom.idCode,
      fileName,
      size: bytes.length,
      sourceSha256,
    },
    arm9,
    arm9Compressed,
    overlays: {},
    narcs: {},
    texts: { banks: {} },
    formats,
    trpokInfo: [],
    docs: {
      romTitle: fileName.replace(/\.nds$/iu, ""),
      trainerLocations: {},
      trainerDiffs: {},
      itemLocations: {},
      groundItemScriptMap: {},
    },
  };
  return { project, version, arm9 };
}

// Two transient, read-only comparison inputs. Avoid opening the full editor,
// rehashing ROMs, loading runtime templates or hydrating sprite archives.
export function readComparisonProject(rom: NintendoDSRom, selected: Set<NarcName>) {
  const { project, version } = createRomProject(rom, "comparison.nds");
  const definitions = isGen4BaseRom(version.baseRom) ? gen4NarcDefinitions(version)
    : [...headerDefinitionsFor(version.baseRom), ...(version.baseRom === "BW" ? BW_NARCS : BW2_NARCS)];
  for (const definition of definitions) {
    if (selected.has(definition.name) || definition.name === "message_texts") {
      readOptionalNativeData(() => extractNarcSet(rom, project, [definition]));
    }
  }
  const messages = project.narcs.message_texts?.rawFiles;
  if (messages) {
    const decode = isGen4Project(project) ? decodeGen4TextBank : decodeGen5TextBank;
    const banks: TextEntry[][] = [];
    for (const [source, name] of messageBankMappings(version.baseRom, version.baseVersion)) {
      for (const id of typeof source === "number" ? [source] : source) {
        if (messages[id] && !banks[id]) banks[id] = readOptionalNativeData(() => decode(messages[id])) ?? [];
      }
      const labels = messageBankLabels(banks, source, name);
      if (labels.length && !project.texts.banks[name]?.length) project.texts.banks[name] = labels;
    }
    project.texts.messageTexts = banks;
  }
  if (isGen5BaseRom(version.baseRom)) {
    project.codeInjection = readOptionalNativeData(() => detectPmcInstallFromRom(rom));
    readOptionalNativeData(() => hydratePwtQuotas(project, rom));
    hydrateReadableOverlays(project, rom, [version.baseRom === "BW2" ? 36 : 21]);
    readOptionalNativeData(() => extractOverlays(rom, project, selected));
    readOptionalNativeData(() => hydrateCascadePersonalSources(project, rom));
    readOptionalNativeData(() => hydrateTrainerCustomizationSources(project, rom));
    readOptionalNativeData(() => hydrateBattleLogInstallMetadata(project, rom));
    readOptionalNativeData(() => hydrateCustomUi(project, rom));
  }
  indexTrpokInfo(project);
  project.headers = readOptionalNativeData(() => parseHeaders(project));
  readOptionalNativeData(() => loadArm9Tables(project, rom.arm9RamAddress));
  return { project, definitions };
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  // Web Crypto accepts an ArrayBuffer-backed view, including its offset/length.
  // Borrow normal ROM input; only shared buffers need an owned copy.
  const source = bytes.buffer instanceof ArrayBuffer
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new Uint8Array(bytes);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", source);
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
}

async function reportLoadProgress(onProgress: LoadProgress | undefined, message: string): Promise<void> {
  onProgress?.(message);
  if (!onProgress) return;
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function detectRigAtlasSettings(rom: NintendoDSRom, arm9: Uint8Array): ProjectState["rigAtlas"] {
  const expanded = rom.idCode === "IRDO" && detectWhite2ExpandedRigAtlasPatchState(arm9, rom.arm9RamAddress) === "patched";
  return { width: 256, height: expanded ? 256 : 128, expanded };
}

function extractNarcSet(rom: NintendoDSRom, project: ProjectState, definitions: NarcDefinition[]): void {
  for (const definition of definitions) {
    try {
      const fileId = rom.fileId(definition.path);
      project.session.fileIds[definition.name] = fileId;
      if (definition.container === "file") {
        project.narcs[definition.name] = createFileStore(definition.name, definition.path, fileId, rom.files[fileId].slice());
        continue;
      }
      const narc = new NARC(rom.files[fileId]);
      project.narcs[definition.name] = createNarcStore(definition.name, definition.path, fileId, narc);
    } catch (error) {
      if (definition.required) throw error;
      project.session.blacklist.push(definition.name);
    }
  }
}

function tryCreateRomFsTypeChartStore(rom: NintendoDSRom) {
  for (const path of [TYPE_CHART_ROMFS_PATH, BLACK2UPGRADE_TYPE_CHART_ROMFS_PATH]) {
    try {
      const fileId = rom.fileId(path);
      return createRomFsTypeChartStore(fileId, rom.files[fileId], path);
    } catch {
      // Try the other supported expansion layout.
    }
  }
  return undefined;
}

export function refreshDecodedTextState(project: ProjectState): void {
  project.texts = { banks: {} };
  decodeTextNarcs(project);
}

export async function readCalcReferenceBanks(file: Blob, baseVersion: BaseVersion): Promise<TextState["banks"]> {
  const rom = await openNitroFsRom(file);
  const version = VERSION_BY_ID_CODE_PREFIX[rom.gameCode.slice(0, 3)];
  if (!version || version.baseVersion !== baseVersion || !rom.gameCode.endsWith(version.generation === "gen4" ? "E" : "O")) {
    throw new Error("Choose a US ROM for the same Pokémon game.");
  }

  const definitions = isGen4BaseRom(version.baseRom) ? gen4NarcDefinitions(version) : HEADER_NARCS;
  const path = definitions.find(({ name }) => name === "message_texts")!.path;
  const messageFiles = new NARC(await rom.readFile(path)).files;
  const decodeBank = version.generation === "gen4" ? decodeGen4TextBank : decodeGen5TextBank;
  const messageTexts: TextEntry[][] = [];
  const banks: TextState["banks"] = {};
  for (const [source, bankName] of messageBankMappings(version.baseRom, version.baseVersion)) {
    for (const index of typeof source === "number" ? [source] : source) {
      if (messageFiles[index]?.length && !messageTexts[index]) messageTexts[index] = decodeBank(messageFiles[index]);
    }
    const labels = messageBankLabels(messageTexts, source, bankName);
    if (labels.length === 0) throw new Error(`The US ROM is missing its ${bankName} text bank.`);
    banks[bankName] = labels;
  }
  return banks;
}

function decodeTextNarcs(project: ProjectState): void {
  const messageStore = project.narcs.message_texts;
  const storyStore = project.narcs.story_texts;
  const decodeBank = isGen4Project(project) ? decodeGen4TextBank : decodeGen5TextBank;
  if (messageStore) {
    project.texts.messageTexts = messageStore.rawFiles.map((data) => {
      try {
        return decodeBank(data);
      } catch {
        return [];
      }
    });
  }
  if (storyStore) {
    project.texts.storyTexts = storyStore.rawFiles.map((data) => {
      try {
        return decodeBank(data);
      } catch {
        return [];
      }
    });
  }

  const messageTexts = project.texts.messageTexts as TextEntry[][] | undefined;
  if (!messageTexts) return;

  for (const [source, bankName] of messageBankMappings(project.session.baseRom, project.session.baseVersion)) {
    if ((project.texts.banks[bankName]?.length ?? 0) > 0) continue;
    const labels = messageBankLabels(messageTexts, source, bankName);
    if (labels.length > 0) project.texts.banks[bankName] = labels;
  }
}

function messageBankMappings(baseRom: BaseRom, baseVersion: BaseVersion): ReadonlyArray<readonly [TextBankSource, string]> {
  if (isGen4BaseRom(baseRom)) return GEN4_MESSAGE_BANKS[baseVersion as Gen4Version];
  return baseRom === "BW" ? BW_MESSAGE_BANKS : BW2_MESSAGE_BANKS;
}

function messageBankLabels(messageTexts: TextEntry[][], source: TextBankSource, bankName: string): string[] {
  const nameCase = bankName === "pokedex" || bankName === "moves";
  return labelsFromTextBankSource(messageTexts, source).map((entry, index) =>
    cleanDisplayText(entry?.[1] ?? `Entry ${index}`, nameCase),
  );
}

function labelsFromTextBankSource(messageTexts: TextEntry[][], source: TextBankSource): TextEntry[] {
  if (typeof source === "number") return messageTexts[source] ?? [];
  const merged: TextEntry[] = [];
  for (const bankIndex of source) {
    const bank = messageTexts[bankIndex] ?? [];
    bank.forEach((entry, index) => {
      if (!entry) return;
      const existing = merged[index];
      if (!existing || !existing[1]) merged[index] = entry;
    });
    for (const entry of bank.slice(merged.length)) merged.push(entry);
  }
  return merged;
}

function loadArm9Tables(project: ProjectState, ramAddress: number): void {
  project.tms = parseTms(project, ramAddress);
  if (!project.arm9Compressed && isTmTableEditable(project) && repairDecompressedArm9CompressionMetadata(project.arm9)) {
    project.arm9Dirty = true;
  }
}

function extractOverlays(rom: NintendoDSRom, project: ProjectState, selectedNarcs = new Set<NarcName>()): void {
  const includeAll = selectedNarcs.size === 0;
  const includeGrottos = includeAll || selectedNarcs.has("grottos");
  const includeMoves = includeAll || selectedNarcs.has("moves");
  const includeItemEffects = ["BW","BW2"].includes(project.session.baseRom) && (includeAll || selectedNarcs.has("items") || selectedNarcs.has("personal"));
  const includeTutorMoves = includeAll || selectedNarcs.has("moves") || selectedNarcs.has("tutor_moves");
  const includeStarters = includeAll || selectedNarcs.has("starter_sprites");
  const moveEffectOverlayId = moveEffectHandlerOverlayId(project);
  const ids = [
    ...(project.session.baseRom === "BW2" && (includeGrottos || includeTutorMoves || selectedNarcs.has("personal"))
      ? [BW2_TUTOR_MOVE_OVERLAY_ID, PLEDGE_TUTOR_PICKER_OVERLAY_ID] : []),
    includeMoves ? moveEffectOverlayId : undefined,
    includeItemEffects ? project.session.baseRom==="BW"?93:167 : undefined,
    project.session.baseRom === "BW" && (includeAll || selectedNarcs.has("personal")) ? 93 : undefined,
    ...(includeStarters ? getStarterOverlayIds(project.session.baseRom) : []),
    ...(project.session.baseRom === "BW2" && (includeStarters || selectedNarcs.has("scripts")) ? PROFESSOR_INTRO_OVERLAY_IDS : []),
  ].filter((id): id is number => id !== undefined);
  if (ids.length === 0) return;
  hydrateReadableOverlays(project, rom, ids);

  if (includeMoves || selectedNarcs.has("personal")) {
    const romFsTypeChart = tryCreateRomFsTypeChartStore(rom);
    const id = typeChartOverlayId(project);
    const nativeChart = romFsTypeChart ?? createTypeChartStore(project, project.overlays[id], overlayRamAddress(rom.arm9OverlayTable, id));
    if (includeMoves) project.narcs.type_chart = nativeChart;
    if (romFsTypeChart) {
      project.session.fairy = romFsTypeChart.rawFiles[0].length >= TYPE_CHART_FAIRY_TYPE_COUNT ** 2;
    }
  }

  const moveEffectOverlay = project.overlays[moveEffectOverlayId];
  if (includeMoves && moveEffectOverlay) {
    try { ensureMoveEffectHandlerStore(project); }
    catch { /* The handler editor reports unsupported dispatch code without blocking ROM loading. */ }
  }

  if (project.session.baseRom === "BW2") {
    const overlay36 = project.overlays[36];
    if (includeGrottos) {
      const store = createGrottoOddsStore(overlay36, project.session.baseVersion);
      if (store) project.narcs.grotto_odds = store;
    }
    if (includeTutorMoves && overlay36) {
      const store = readOptionalNativeData(() => createTutorMoveStore(overlay36, project.session.baseVersion));
      if (store) project.narcs.tutor_moves = store;
    }
  }
}

function indexTrpokInfo(project: ProjectState): void {
  refreshProjectSessionIndexes(project);
}
