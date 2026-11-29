import { hydrateSpeciesExpansion } from "./speciesExpansionIds";
import { boundlessBlackTypeChart, readBoundlessBlackArm9 } from "./boundlessBlack";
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
import { repairDecompressedArm9CompressionMetadata } from "../nds/arm9ModuleParams";
import { decompressCode, decompressCodeWithKnownSize, isCodeCompressed } from "../nds/codeCompression";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { openNitroFsRom } from "../nds/romFileReader";
import {
  BW2_MESSAGE_BANKS,
  BW2_NARCS,
  BW_MESSAGE_BANKS,
  BW_NARCS,
  GEN4_MESSAGE_BANKS,
  HEADER_NARCS,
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
  createRomFsTypeChartStore,
  createTypeChartStore,
  detectKnownFairyTypeChartOffset,
  typeChartOverlayId,
} from "./typeChartModel";
import { parseTms } from "./tmModel";
import { BW2_TUTOR_MOVE_OVERLAY_ID, createTutorMoveStore } from "./tutorMoveModel";
import { PLEDGE_TUTOR_PICKER_OVERLAY_ID } from "./pledgeTutorPatch";

export type LoadOptions = {
  fairy?: boolean;
  expandSprites?: boolean;
  selectedNarcs?: NarcName[];
};

export type LoadProgress = (message: string) => void;

export async function loadProjectFromRomFile(file: File, options: LoadOptions = {}, onProgress?: LoadProgress): Promise<ProjectState> {
  if (!file.name.toLowerCase().endsWith(".nds")) throw new Error("Please upload a .nds ROM file");

  await reportLoadProgress(onProgress, "Reading ROM file");
  const bytes = new Uint8Array(await file.arrayBuffer());
  return loadProjectFromRomBytes(bytes, file.name, options, onProgress);
}

export async function loadProjectFromRomBytes(bytes: Uint8Array, fileName = "cached-rom.nds", options: LoadOptions = {}, onProgress?: LoadProgress): Promise<ProjectState> {
  const rom = new NintendoDSRom(bytes, { fileData: "view" });
  // Only the Black 2 Upgrade installer needs an exact clean US base-ROM hash.
  const sourceSha256 = rom.idCode === "IREO" ? await sha256Hex(bytes) : undefined;

  await reportLoadProgress(onProgress, "Decompressing ARM9");
  const boundlessArm9 = readBoundlessBlackArm9(rom);
  const arm9Compressed = Boolean(boundlessArm9) || isCodeCompressed(rom.arm9);
  const arm9 = boundlessArm9 ?? decompressCode(rom.arm9);
  const repairedArm9CompressionMetadata = !arm9Compressed && repairDecompressedArm9CompressionMetadata(arm9);
  const sample = readU16(arm9, 14);
  const version = detectVersionInfo(sample, rom.idCode);
  const formats = getNarcFormats(version.baseRom);
  const project: ProjectState = {
    // Keep the input as the export base; rebuilding here duplicates the entire ROM.
    originalRomBytes: bytes,
    session: {
      romName: fileName.replace(/\.nds$/iu, ""),
      ...(boundlessArm9 ? { romProfile: "boundlessBlack" as const } : {}),
      generation: version.generation,
      baseVersion: version.baseVersion,
      baseRom: version.baseRom,
      fairy: Boolean(boundlessArm9) || (options.fairy ?? false),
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
    arm9Dirty: repairedArm9CompressionMetadata || undefined,
    rigAtlas: detectRigAtlasSettings(rom, arm9),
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
  if (isGen5BaseRom(version.baseRom) && !boundlessArm9) {
    project.codeInjection = detectPmcInstallFromRom(rom);
    hydrateItemExpansionFromRom(project, rom);
    hydrateSpeciesExpansion(project, rom);
    const standaloneManifestId = rom.filenames.idOf(STANDALONE_STREAM_MANIFEST_PATH);
    if (standaloneManifestId !== undefined) {
      try { project.codeInjection!.standaloneStreams = decodeStandaloneStreamManifest(rom.files[standaloneManifestId]); }
      catch { /* The Music editor validates and reports an incompatible manifest before writing. */ }
    }
    hydrateCustomUi(project, rom);
    hydrateCGearButtons(project, rom);
    try { hydrateSystemShops(project, rom); }
    catch { /* Installation status reports a damaged owned shop archive. */ }
    hydrateCascadePersonalSources(project, rom);
    hydrateBattleLogInstallMetadata(project, rom);
    if (!hydrateAnimStreamsFromRom(project, rom) && !hydrateW2AnimFromRom(project, rom)) hydratePwanAnimationsFromRom(project, rom);
    hydrateKoMoveLearnsetFromRom(project, rom);
    hydrateTrainerLocationTables(project, rom);
    hydrateTrainerFieldConditionsSources(project, rom);
    hydrateTrainerCustomizationSources(project, rom);
    hydrateTrainerRosters(project, rom);
    hydrateTrainerLevelCapsSources(project, rom);
    hydrateNaturePalettes(project, rom);
    hydrateNaturePaletteRuntime(project, rom);
    hydrateItemEffectsSource(project, rom);
    hydrateAbilityEffectsSource(project, rom);
    if (hasInstalledAbilityRuntime(project)) await prepareAbilityRuntimeTemplates();
    hydrateMoveEffectsSource(project, rom);
    hydrateFlyDestinationsFromRom(project, rom);
  }
  // A ROM exported with its mastersheet brings it back.
  hydrateMastersheetFromRom(project, rom);

  const selectedNarcs = new Set<NarcName>(options.selectedNarcs ?? []);
  const shouldExtract = (definition: NarcDefinition) => definition.required || selectedNarcs.size === 0 || selectedNarcs.has(definition.name);

  if (isGen4BaseRom(version.baseRom)) {
    await reportLoadProgress(onProgress, "Extracting Gen 4 NARCs");
    extractNarcSet(rom, project, gen4NarcDefinitions(version).filter(shouldExtract));

    await reportLoadProgress(onProgress, "Decoding Gen 4 message banks");
    decodeTextNarcs(project);

    await reportLoadProgress(onProgress, "Indexing trainer metadata");
    indexTrpokInfo(project);
    hydrateAddedTrainerSource(project, rom);

    await reportLoadProgress(onProgress, "Parsing Gen 4 headers");
    project.headers = parseHeaders(project);

    await reportLoadProgress(onProgress, "Parsing TM table");
    project.tms = parseTms(project);
    return project;
  }

  await reportLoadProgress(onProgress, "Extracting header NARCs");
  const headerNarcs = headerDefinitionsFor(version.baseRom).filter(shouldExtract);
  extractNarcSet(rom, project, headerNarcs);

  await reportLoadProgress(onProgress, "Decoding message banks");
  decodeTextNarcs(project);

  await reportLoadProgress(onProgress, "Extracting editor NARCs");
  const editNarcs = [...(version.baseRom === "BW" ? BW_NARCS : BW2_NARCS)].filter(shouldExtract);
  if (options.expandSprites) {
    editNarcs.push({ path: "a/0/0/4", name: "pokemon_sprites" }, { path: "a/0/0/7", name: "pokemon_icons" });
  }
  extractNarcSet(rom, project, editNarcs);
  if (boundlessArm9) project.narcs.type_chart = boundlessBlackTypeChart(arm9);
  else normalizeEncounterFormReferences(project);

  if (selectedNarcs.size === 0 || selectedNarcs.has("grottos") || selectedNarcs.has("moves") || selectedNarcs.has("items") || selectedNarcs.has("personal") || selectedNarcs.has("starter_sprites") || (project.session.baseRom === "BW2" && (selectedNarcs.has("scripts") || selectedNarcs.has("tutor_moves")))) {
    await reportLoadProgress(onProgress, "Extracting overlays");
    extractOverlays(rom, project, selectedNarcs);
  }
  loadTrainerClassBattleMusic(project, rom);

  await reportLoadProgress(onProgress, "Indexing trainer metadata");
  indexTrpokInfo(project);
  hydrateAddedTrainerSource(project, rom);

  await reportLoadProgress(onProgress, "Parsing headers");
  project.headers = parseHeaders(project);

  await reportLoadProgress(onProgress, "Parsing TM table");
  project.tms = parseTms(project);

  if (project.narcs.scripts && !boundlessArm9) cacheBw2ScriptRuntimeContext(project, rom);
  return project;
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

function headerDefinitionsFor(baseRom: BaseRom): NarcDefinition[] {
  if (baseRom === "BW2") return HEADER_NARCS;
  return HEADER_NARCS.map((definition) => (definition.name === "scripts" ? { ...definition, path: "a/0/5/7" } : definition));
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

function extractOverlays(rom: NintendoDSRom, project: ProjectState, selectedNarcs = new Set<NarcName>()): void {
  const includeAll = selectedNarcs.size === 0;
  const includeGrottos = includeAll || selectedNarcs.has("grottos");
  const includeMoves = includeAll || selectedNarcs.has("moves");
  const includeItemEffects = ["BW","BW2"].includes(project.session.baseRom) && (includeAll || selectedNarcs.has("items") || selectedNarcs.has("personal"));
  const includeTutorMoves = includeAll || selectedNarcs.has("moves") || selectedNarcs.has("tutor_moves");
  const includeStarters = includeAll || selectedNarcs.has("starter_sprites");
  const moveEffectOverlayId = moveEffectHandlerOverlayId(project);
  const ids = [
    ...(project.session.baseRom === "BW2" && (includeGrottos || includeTutorMoves)
      ? [BW2_TUTOR_MOVE_OVERLAY_ID, PLEDGE_TUTOR_PICKER_OVERLAY_ID] : []),
    includeMoves ? moveEffectOverlayId : undefined,
    includeItemEffects ? project.session.baseRom==="BW"?93:167 : undefined,
    project.session.baseRom === "BW" && (includeAll || selectedNarcs.has("personal")) ? 93 : undefined,
    ...(includeStarters ? getStarterOverlayIds(project.session.baseRom) : []),
    ...(project.session.baseRom === "BW2" && (includeStarters || selectedNarcs.has("scripts")) ? PROFESSOR_INTRO_OVERLAY_IDS : []),
  ].filter((id): id is number => id !== undefined);
  if (ids.length === 0) return;
  const overlays = rom.loadArm9Overlays(ids);
  const boundless = project.session.romProfile === "boundlessBlack";
  for (const [id, overlay] of overlays) {
    project.overlays[id] = boundless && overlay.compressed && overlay.data.length !== overlay.ramSize
      ? decompressCodeWithKnownSize(rom.files[overlay.fileId], overlay.ramSize)
      : overlay.data;
  }
  if (boundless) return;

  if (includeMoves || selectedNarcs.has("personal")) {
    const romFsTypeChart = tryCreateRomFsTypeChartStore(rom);
    const typeChartOverlay = project.overlays[typeChartOverlayId(project)];
    if (romFsTypeChart) {
      project.session.fairy = true;
      if (includeMoves) project.narcs.type_chart = romFsTypeChart;
    } else if (typeChartOverlay && includeMoves) {
      project.narcs.type_chart = createTypeChartStore(project, typeChartOverlay);
    } else if (typeChartOverlay && detectKnownFairyTypeChartOffset(typeChartOverlay, project.session.baseRom) !== undefined) {
      // Ability selectors also need Fairy detection when Moves was not loaded.
      project.session.fairy = true;
    }
  }

  const moveEffectOverlay = project.overlays[moveEffectOverlayId];
  if (includeMoves && moveEffectOverlay) {
    try { ensureMoveEffectHandlerStore(project); }
    catch { /* The handler editor reports unsupported dispatch code without blocking ROM loading. */ }
  }

  if (project.session.baseRom === "BW2") {
    const overlay36 = project.overlays[36];
    if (includeGrottos && overlay36) {
      const grottoOffset = project.session.baseVersion === "B2" ? 0x00055218 : 0x00055218 - 12;
      project.narcs.grotto_odds = {
        name: "grotto_odds",
        fileId: -1,
        sourcePath: "overlay36:grotto_odds",
        fileCount: 1,
        rawFiles: [overlay36.slice(grottoOffset, grottoOffset + 200)],
        records: new Map(),
        dirty: new Set(),
      };
    }
    if (includeTutorMoves && overlay36) {
      project.narcs.tutor_moves = createTutorMoveStore(overlay36, project.session.baseVersion);
    }
  }
}

function indexTrpokInfo(project: ProjectState): void {
  refreshProjectSessionIndexes(project);
}
