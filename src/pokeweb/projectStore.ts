import { storedSpeciesId } from "./speciesExpansionIds";
import { unpackBoundlessBlackPersonal, unpackBoundlessBlackTrainer, type BoundlessBlackPatch } from "./boundlessBlack";
import { readU32 } from "../nds/binary";
import { moveHandlerTableFormat } from "./formats";
import type { Folder } from "../nds/fnt";
import { NARC } from "../nds/narc";
import { domainTitle, recordGenericChange } from "./actionChangelog";
import type { BaseRom, BaseVersion, NarcName } from "./constants";
import {
  BATTLE_TYPES,
  EGG_GROUPS,
  ENCOUNTER_GRASS_FIELDS,
  ENCOUNTER_SEASONS,
  ENCOUNTER_WATER_FIELDS,
  GROWTHS,
  PROPERTIES,
  TRAINER_AIS,
  TRAINER_GENDERS,
  TRAINER_TEMPLATE_FLAGS,
  isGen4Project,
  moveCategoryNamesForProject,
  typeNamesForProject,
} from "./constants";
import type { FieldSpec } from "./formats";
import type { TextEntry } from "./text";
import { parseGen4EventFile } from "./gen4EventModel";
import { parseGen4MapFile } from "./gen4MapModel";
import { parseGen4MatrixFile } from "./gen4MatrixModel";
import { parseGen5MatrixFile } from "./gen5MatrixModel";
import { parseMapReplacementFile } from "./seasonalMatrixModel";
import { unpackExpandedPersonalAbilities } from "./personalAbilityPacking";
import { enrichCascadePersonalRecord } from "./cascadeWhitePersonalModel";

export type RawRecord = Record<string, number>;
export type ReadableRecord = Record<string, number | string>;

export type NarcRecord = {
  id: number;
  bytes: Uint8Array;
  raw?: RawRecord;
  readable?: ReadableRecord;
};

export type NarcStore = {
  name: NarcName;
  fileId: number;
  sourcePath: string;
  container?: "narc" | "file";
  fileCount: number;
  rawFiles: Uint8Array[];
  filenames?: Folder;
  records: Map<number, NarcRecord>;
  dirty: Set<number>;
  structureDirty?: boolean;
  revision?: number;
  parseError?: string;
};

/** ROM identity and project choices; these are durable, despite the old name. */
export type ProjectSettings = {
  romName: string;
  romProfile?: "boundlessBlack";
  pendingBoundlessBlackPatches?: BoundlessBlackPatch[];
  generation?: "gen4" | "gen5";
  baseVersion: BaseVersion;
  baseRom: BaseRom;
  fairy: boolean;
  fileIds: Partial<Record<NarcName, number>>;
  blacklist: NarcName[];
};
export type SessionSettings = ProjectSettings;

export type TextState = {
  banks: Partial<Record<string, string[]>>;
  messageTexts?: TextEntry[][];
  storyTexts?: TextEntry[][];
};

export type MastersheetHighlightMap = {
  changed?: Record<string, number>;
  minor?: Record<string, number>;
  new?: Record<string, number>;
};

export type DocGeneratorState = {
  romTitle: string;
  mastersheetMarkdown?: string;
  mastersheetHighlights?: MastersheetHighlightMap;
  /** Export saves the mastersheet in the ROM (zz_pokeweb/mastersheet.bin). Unset means on. */
  mastersheetInRom?: boolean;
  /** The source ROM's saved mastersheet this project has already taken or declined, so it isn't offered again. */
  mastersheetRomSourceHash?: string;
  /** Session only: the source ROM's saved mastersheet when it differs from the project's, for the editor to offer. */
  mastersheetRomPending?: { romTitle?: string; markdown: string; highlights?: MastersheetHighlightMap; hash: string };
  /** Session only: why the source ROM's saved mastersheet couldn't be read. */
  mastersheetRomError?: string;
  trainerLocations: Record<string, string[]>;
  trainerLocationSources?: Record<string, Array<{ location: string; overworldId: number }>>;
  trainerDiffs: Record<string, number>;
  itemLocations: Record<string, string[]>;
  groundItemScriptMap: Record<string, number>;
};

export type Map3dAreaEditState = Record<
  string,
  {
    buildingsId: number;
    texturesId: number;
    srtAnimeIdx: number;
    patAnimeIdx: number;
    isExterior: boolean;
  }
>;

export type FileSystemEditState = {
  replacements: Record<number, Uint8Array>;
  additions?: Record<string, Uint8Array>;
  /** Original paths whose payloads are replaced by empty reserved file IDs. */
  tombstones?: Record<number, string>;
};

export type StreamedBgmConfig = {
  runtimeVersion: number;
  targetSequenceId: number;
  targetSequenceSymbol?: string;
  sourceName: string;
  encoding?: "pcm16" | "adpcm";
  sampleRate: 32728;
  channels: 2;
  sampleCount: number;
  loopStartSample: number;
  loopEndSample: number;
  encodedBytes: number;
  audioSha256: string;
  streamId: number;
  standaloneStreamId?: number;
  streamFileId: number;
  shadowFileId: number;
  originalSequenceFileId: number;
  toggleEnabled: boolean;
  /** Source-file crop retained for editor display; runtime playback uses the encoded sample range. */
  sourceTrimStartSeconds?: number;
  sourceTrimEndSeconds?: number;
};

export type NativeStreamReplacementConfig = {
  streamId: number;
  streamFileId: number;
  streamSymbol?: string;
  sourceName: string;
  encoding: "pcm16" | "adpcm";
  sampleRate: 32728;
  channels: 2;
  sampleCount: number;
  loop: boolean;
  loopStartSample: number;
  loopEndSample: number;
  encodedBytes: number;
  audioSha256: string;
  originalAudioSha256: string;
  /** Source-file crop retained for editor display; runtime playback uses the encoded sample range. */
  sourceTrimStartSeconds?: number;
  sourceTrimEndSeconds?: number;
};

export type StandaloneStreamConfig = {
  streamId: number;
  streamFileId: number;
  trainerSequenceId?: number;
  name: string;
  sourceName: string;
  encoding: "pcm16" | "adpcm";
  loop: boolean;
  sampleRate: 32728;
  sampleCount: number;
  loopStartSample: number;
  loopEndSample: number;
  encodedBytes: number;
  audioSha256: string;
};

/** Read old saved projects without mutating them until a transaction commits. */
export function getStreamedBgmConfigs(project: Pick<ProjectState, "codeInjection">): StreamedBgmConfig[] {
  return project.codeInjection?.streamedBgms ?? (project.codeInjection?.streamedBgm ? [project.codeInjection.streamedBgm] : []);
}

export function getNativeStreamReplacementConfigs(project: Pick<ProjectState, "codeInjection">): NativeStreamReplacementConfig[] {
  return project.codeInjection?.nativeStreamReplacements ?? [];
}

export function getStandaloneStreamConfigs(project: Pick<ProjectState, "codeInjection">): StandaloneStreamConfig[] {
  return project.codeInjection?.standaloneStreams ?? [];
}

export type CodeInjectionState = {
  pmc?: {
    overlayId: number;
    overlayBaseAddress?: number;
    overlayPath: string;
    version?: string;
    gameId?: string;
    symbolPath?: string;
  };
  modules?: Array<{
    path: string;
    target: "patches" | "lib";
    fileName: string;
    version?: string;
    gameId?: string;
  }>;
  /** Legacy single-track state; migrated on the next successful music edit. */
  streamedBgm?: StreamedBgmConfig;
  streamedBgms?: StreamedBgmConfig[];
  nativeStreamReplacements?: NativeStreamReplacementConfig[];
  standaloneStreams?: StandaloneStreamConfig[];
  battleLog?: {
    ancestryPath: string;
    ancestryFileId?: number;
    /** Browser-side runtime format marker. Version 2 stores the PK5 KO count in split safe bytes. */
    runtimeVersion?: number;
    /** Verified resident retail-Wi-Fi isolation guard, retained across hydration. */
    saveGuardVersion?: number;
  };
  /** 1,024-item expansion with the shared bag and its save format (runtime/item-expansion). */
  itemExpansion?: {
    version: number;
    /** Icon archive members (character, palette) of items 639-1023 that have their own icon. */
    icons?: Record<number, [number, number]>;
  };
  /** Species expansion (speciesExpansionModel): species 687 onwards (national + 37). Index = species - 687. */
  speciesExpansion?: {
    version: number;
    count: number;
    /** The personal file of the regional Pokédex table (retail 709). */
    regionalDexFile: number;
    /** Form records (retail 685 onwards) moved this far to make room. */
    formShift: number;
    sprites: number[];
    cries: number[];
    /** Legendary and mythical species: banned where battle rules ban retail's legendaries. */
    restricted?: number[];
    /** Mythical species: left out of the national Pokédex's completion. */
    mythical?: number[];
  };
  /** Regional forms (regionalFormsModel): the forms the package added, by its keys. */
  regionalForms?: {
    version: number;
    forms: Array<{ key: string; name: string; species: number; form: number; personalId: number }>;
  };
  /** Mega Evolution (runtime/mega-evolution): routes and settings written into the DLL's PWMG table. */
  megaEvolution?: {
    version: number;
    routes: Array<{ species: number; trigger: number; sourceForm: number; targetForm: number; moveTrigger?: boolean; megaClass?: number }>;
    messages: { reacting: number; evolved: number; wish: number };
    animationMove: number;
    revealFrame: number;
    autoFoes: boolean;
    /** The key item the player needs to Mega Evolve (the Mega Ring); 0 or absent: none. */
    ringItem?: number;
    universalStones?: number;
    /** The Mega content package (megaContentModel): the forms and stones it added. */
    content?: {
      version: number;
      forms: Array<{ key: string; name: string; species: number; form: number; credits?: { front: string; back: string } }>;
      stones: number[];
    };
  };
  menuEvolution?: {
    messageBankId: number;
    messageEntryId: number;
    relearnMessageEntryId?: number;
    koLearnsetPath?: string;
    runtimeVersion?: number;
  };
  learnsetViewer?: {
    runtimeVersion: string;
    menuBankId: number;
    viewerBankId: number;
    messageIds: { menu: number; empty: number; error: number };
    infoMessageIds?: number[];
  };
};

export type PwanPaletteSource = "front" | "back";

export type PwanOverrideSide = {
  sourceFileName: string;
  sourceGifBytes: Uint8Array;
  pwanBytes: Uint8Array;
  scaleBasePwanBytes?: Uint8Array;
  offsetBasePwanBytes?: Uint8Array;
  visibleHeight?: number;
  frameCount: number;
  uniqueFrameCount: number;
  timelineCount: number;
  totalTicks: number;
  paletteBgr555: Uint16Array;
  /**
   * Shiny colours for a 96x96 side under the streaming runtime, numbered like `paletteBgr555` (index 0 unused); none
   * means shiny Pokémon show the normal colours. A full-size side keeps its shiny colours in `fullSizeMani`, and this
   * then only colours its 96x96 preview (pwanSidePalettes.ts).
   */
  shinyPaletteBgr555?: Uint16Array;
  speedScale?: number;
  framesPerSecond?: number;
  scale?: number;
  scaleMode?: "nearest" | "outlineFill";
  outlineThreshold?: number;
  offsetX?: number;
  offsetY?: number;
  notes?: string[];
  /**
   * Streaming runtime only: the side at full size (up to 128x128) as an A3I5 MANI. A hydrated side can have empty
   * `pwanBytes` until ensurePwanSidePreview fits the animation into 96x96 for the editor.
   */
  fullSizeMani?: Uint8Array;
};

export type PwanAnimationOverride = {
  speciesId: number;
  formIndex?: number;
  assetIndex?: number;
  front?: PwanOverrideSide;
  back?: PwanOverrideSide;
  nativePaletteSource: PwanPaletteSource;
  carrierTemplate: "w2u-gen6-placeholder";
  backNcecY?: 43 | 48;
  notes?: string[];
};

export type PwanAnimationState = {
  dirty?: boolean;
  runtimeInstalled?: boolean;
  detectedArchive?: {
    path: string;
    version: number;
    count: number;
  };
  loadError?: string;
  overrides: PwanAnimationOverride[];
  nativeCarrierBackups?: Record<string, Uint8Array[]>;
};

/** w2anim owns export/runtime state; PWAN bytes below are editor-only bridges. */
export type W2AnimAnimationState = {
  fileId: number;
  sourceBytes: Uint8Array;
  editorOriginals: Record<string, Uint8Array>;
  editorTargets: Record<string, { assetIndex?: number; graphicIndex?: number; side: "front" | "back" }>;
};

export type TrainerPwanAnimationOverride = {
  graphicIndex: number;
  assetIndex?: number;
  animation: PwanOverrideSide;
};

export type TrainerPwanAnimationState = {
  dirty?: boolean;
  runtimeInstalled?: boolean;
  detectedArchive?: {
    path: string;
    version: number;
    count: number;
    carrierGraphicIndex: number;
  };
  loadError?: string;
  carrierGraphicIndex?: number;
  overrides: TrainerPwanAnimationOverride[];
};

export type StarterState = {
  speciesIds: number[];
  dirtyOverlayIds: number[];
};

export type OverworldWeatherPreviewState = {
  imageBytes?: Uint8Array;
  imageMime?: string;
  behavior?: string;
  tint?: string;
  particle?: {
    characterBytes: Uint8Array;
    paletteBytes: Uint8Array;
    cellBytes: Uint8Array;
    animationBytes: Uint8Array;
  };
};

export type OverworldWeatherCustomEffect = {
  id: number;
  name: string;
  description?: string;
  sourceFileName: string;
  importedAt: string;
  runtimeModulePaths: string[];
  clone?: {
    donorId: number;
    behavior: string;
    channels: string[];
    tint?: string;
    runtimeReady: boolean;
    particleResource?: { animation: number; cell: number; character: number; palette: number };
    auxiliaryResourceIds: number[];
    lightingResourceId?: number;
    lightingMode: "custom" | "area";
    fogMode: "weather" | "map";
    runtime: {
      particleDensity: number;
      movementSpeed: number;
      fogOffset: number;
      fogSlope: number;
      fogTable: number[];
      fogFadeInFrames: number;
      fogFadeOutFrames: number;
      fogColor: string;
      screenScrollSpeed: number;
    };
  };
  preview?: OverworldWeatherPreviewState;
};

export type OverworldWeatherState = {
  customEffects: OverworldWeatherCustomEffect[];
};

export type PatchState = {
  dirtyOverlayIds: number[];
  arm9OverlayTable?: Uint8Array;
  applied?: {
    black2ApFix?: boolean;
    white2ApFix?: boolean;
    removeDustCloudGems?: boolean;
    removeDustCloudItems?: boolean;
    forgettableHms?: boolean;
    fairyType?: boolean;
    fairyModernTypings?: boolean;
    specifyTrainerNatures?: boolean;
    itemStandardization?: boolean;
    moveExpansion?: boolean;
    moveExpansionBundledAnimations?: boolean;
    moveExpansionGen6Animations?: boolean;
    cascadePersonalData?: boolean;
  };
};

/** Compatibility name for the live editing session; persisted data uses ProjectDocument. */
export type ProjectState = import("./projectSession").ProjectSession;
export type { ProjectSession } from "./projectSession";

export function createNarcStore(name: NarcName, sourcePath: string, fileId: number, narc: NARC): NarcStore {
  return {
    name,
    sourcePath,
    container: "narc",
    fileId,
    fileCount: narc.files.length,
    rawFiles: narc.files,
    filenames: narc.filenames,
    records: new Map(),
    dirty: new Set(),
  };
}

export function createFileStore(name: NarcName, sourcePath: string, fileId: number, bytes: Uint8Array): NarcStore {
  return {
    name,
    sourcePath,
    container: "file",
    fileId,
    fileCount: 1,
    rawFiles: [bytes],
    records: new Map(),
    dirty: new Set(),
  };
}

export function decodeRecord(project: ProjectState, name: NarcName, id: number): NarcRecord {
  const store = project.narcs[name];
  if (!store) throw new Error(`NARC is not loaded: ${name}`);
  const bytes = store.rawFiles[id];
  if (!bytes) throw new Error(`Record ${id} does not exist in ${name}`);

  const cached = store.records.get(id);
  if (cached?.raw && !(name === "trpok" && "difficulty_0" in cached.raw)) {
    if (name === "personal") enrichCascadePersonalRecord(project, cached);
    return cached;
  }

  const record = cached ?? { id, bytes };
  record.raw = parseRawRecord(name, bytes, project, id);
  record.readable = toReadable(name, record.raw, project, id);
  store.records.set(id, record);
  if (name === "personal") enrichCascadePersonalRecord(project, record);
  return record;
}

/** Re-derives a cached record's readable view after its raw fields were written directly (installers). */
export function refreshRecordReadable(project: ProjectState, name: NarcName, id: number): NarcRecord {
  const record = decodeRecord(project, name, id);
  if (!record.raw) throw new Error(`Record ${id} of ${name} could not be read`);
  record.readable = toReadable(name, record.raw, project, id);
  if (name === "personal") enrichCascadePersonalRecord(project, record);
  return record;
}

export function markDirty(project: ProjectState, name: NarcName, id: number): void {
  const store = project.narcs[name];
  if (store) {
    store.dirty.add(id);
    store.revision = (store.revision ?? 0) + 1;
  }
  if (GENERIC_DIRTY_DOMAINS.has(name)) {
    const title = domainTitle(name);
    recordGenericChange(project, name, `${title} file ${id} changed.`, undefined, { key: `generic-dirty:${name}:${id}` });
  }
}

const GENERIC_DIRTY_DOMAINS = new Set<NarcName>([
  "matrix",
  "move_spas",
  "habitats",
  "starter_sprites",
  "move_effects_table",
]);

export function getCachedRecordCount(project: ProjectState): number {
  return Object.values(project.narcs).reduce((sum, store) => sum + (store?.records.size ?? 0), 0);
}

function parseRawRecord(name: NarcName, bytes: Uint8Array, project: ProjectState, id: number): RawRecord {
  if (name === "trpok") return parseTrpok(bytes, project, id);
  if (name === "learnsets" && isGen4Project(project)) return parseGen4Learnset(bytes);
  if (name === "encounters" && isGen4Project(project)) return parseGen4Encounter(bytes, project);
  if (name === "maps" && isGen4Project(project)) return parseGen4MapFile(bytes, project.session.baseRom);
  if (name === "maps") return parseMap(bytes);
  if (name === "matrix" && isGen4Project(project)) return parseGen4MatrixFile(bytes);
  if (name === "matrix") return parseGen5MatrixFile(bytes);
  if (name === "map_replace") return parseMapReplacementFile(bytes);
  if (name === "overworlds" && isGen4Project(project)) return parseGen4EventFile(bytes);
  if (name === "overworlds") return parseOverworlds(bytes);
  if (name === "trtext_table") return parseSingleFileTable(bytes, 4, ["trainer_id", "text_type"]);
  if (name === "trtext_offsets") return parseOffsetFile(bytes);
  if (name === "move_effects_table") return readFormat(bytes, moveHandlerTableFormat(bytes.length / 8), name);

  const format = project.formats[name];
  if (!format) return { byteLength: bytes.length };
  const raw = readFormat(bytes, format, name);
  if (name === "personal" && isGen4Project(project)) enrichGen4PersonalRaw(raw);
  if (name === "personal" && !isGen4Project(project)) {
    if (project.session.romProfile === "boundlessBlack") unpackBoundlessBlackPersonal(raw);
    else unpackExpandedPersonalAbilities(raw);
  }
  if (name === "trdata" && project.session.romProfile === "boundlessBlack") unpackBoundlessBlackTrainer(raw);
  return raw;
}

function readFormat(bytes: Uint8Array, format: FieldSpec[], name: NarcName): RawRecord {
  let offset = 0;
  const raw: RawRecord = {};
  for (const [size, field] of format) {
    if (offset + size > bytes.length) {
      // A compact Gen 5 encounter file has one 232-byte table shared by all
      // seasons. Zeroes inside a present seasonal table are real values.
      if (name === "encounters" && !field.startsWith("spring_")) {
        raw[field] = raw[`spring_${field.split("_").slice(1).join("_")}`] ?? 0;
        continue;
      }
      break;
    }
    const value = readInt(bytes, offset, size);
    offset += size;
    if (name === "learnsets" && value === 65535) break;
    raw[field] = value;
  }
  return raw;
}

function parseGen4Learnset(bytes: Uint8Array): RawRecord {
  const raw: RawRecord = {};
  let offset = 0;
  let index = 0;
  while (offset + 2 <= bytes.length) {
    const packed = readInt(bytes, offset, 2);
    offset += 2;
    if (packed === 0xffff) break;
    raw[`move_id_${index}`] = packed & 0x01ff;
    raw[`lvl_learned_${index}`] = (packed >>> 9) & 0x7f;
    index += 1;
  }
  raw.entry_count = index;
  if (index > 20) raw.vanilla_limit_exceeded = 1;
  return raw;
}

function parseGen4Encounter(bytes: Uint8Array, project: ProjectState): RawRecord {
  return project.session.baseRom === "HGSS" ? parseHgssEncounter(bytes) : parseDpptEncounter(bytes);
}

function parseDpptEncounter(bytes: Uint8Array): RawRecord {
  const raw: RawRecord = { byteLength: bytes.length };
  setAllSeason(raw, "grass_rate", readInt(bytes, 0, 4) & 0xff);
  for (let slot = 0; slot < 12; slot += 1) {
    const offset = 4 + slot * 8;
    setGen4SlotAllSeasons(raw, "grass", slot, readInt(bytes, offset + 4, 4), readInt(bytes, offset, 4) & 0xff, readInt(bytes, offset, 4) & 0xff);
  }

  parseGen4SpeciesOnlyGroup(raw, bytes, "swarm", 0x64, 2, 4);
  parseGen4SpeciesOnlyGroup(raw, bytes, "day", 0x6c, 2, 4);
  parseGen4SpeciesOnlyGroup(raw, bytes, "night", 0x74, 2, 4);
  parseGen4SpeciesOnlyGroup(raw, bytes, "poke_radar", 0x7c, 4, 4);
  for (let slot = 0; slot < 5; slot += 1) raw[`regional_form_${slot}`] = readInt(bytes, 0x8c + slot * 4, 4);
  raw.unknown_table = readInt(bytes, 0xa0, 4);
  parseGen4SpeciesOnlyGroup(raw, bytes, "ruby", 0xa4, 2, 4);
  parseGen4SpeciesOnlyGroup(raw, bytes, "sapphire", 0xac, 2, 4);
  parseGen4SpeciesOnlyGroup(raw, bytes, "emerald", 0xb4, 2, 4);
  parseGen4SpeciesOnlyGroup(raw, bytes, "fire_red", 0xbc, 2, 4);
  parseGen4SpeciesOnlyGroup(raw, bytes, "leaf_green", 0xc4, 2, 4);
  parseDpptFishingGroup(raw, bytes, "surf", 0xcc, 0xd0);
  parseDpptFishingGroup(raw, bytes, "old_rod", 0x124, 0x128);
  parseDpptFishingGroup(raw, bytes, "good_rod", 0x150, 0x154);
  parseDpptFishingGroup(raw, bytes, "super_rod", 0x17c, 0x180);
  return raw;
}

function parseDpptFishingGroup(raw: RawRecord, bytes: Uint8Array, kind: string, rateOffset: number, slotsOffset: number): void {
  setAllSeason(raw, `${kind}_rate`, readInt(bytes, rateOffset, 4) & 0xff);
  for (let slot = 0; slot < 5; slot += 1) {
    const offset = slotsOffset + slot * 8;
    setGen4SlotAllSeasons(raw, kind, slot, readInt(bytes, offset + 4, 4), readInt(bytes, offset + 1, 1), readInt(bytes, offset, 1));
  }
}

function parseHgssEncounter(bytes: Uint8Array): RawRecord {
  const raw: RawRecord = { byteLength: bytes.length };
  const walkingRate = readInt(bytes, 0, 1);
  setAllSeason(raw, "grass_rate", walkingRate);
  setAllSeason(raw, "grass_doubles_rate", walkingRate);
  setAllSeason(raw, "grass_special_rate", walkingRate);

  for (let slot = 0; slot < 12; slot += 1) {
    const level = readInt(bytes, 8 + slot, 1);
    setGen4SlotAllSeasons(raw, "grass", slot, readInt(bytes, 20 + slot * 2, 2), level, level);
    setGen4SlotAllSeasons(raw, "grass_doubles", slot, readInt(bytes, 44 + slot * 2, 2), level, level);
    setGen4SlotAllSeasons(raw, "grass_special", slot, readInt(bytes, 68 + slot * 2, 2), level, level);
  }

  parseGen4SpeciesOnlyGroup(raw, bytes, "hoenn_radio", 92, 2, 2);
  parseGen4SpeciesOnlyGroup(raw, bytes, "sinnoh_radio", 96, 2, 2);
  parseHgssWaterGroup(raw, bytes, "surf", 1, 100, 5);
  parseHgssWaterGroup(raw, bytes, "rock_smash", 2, 120, 2);
  parseHgssWaterGroup(raw, bytes, "old_rod", 3, 128, 5);
  parseHgssWaterGroup(raw, bytes, "good_rod", 4, 148, 5);
  parseHgssWaterGroup(raw, bytes, "super_rod", 5, 168, 5);
  parseGen4SpeciesOnlyGroup(raw, bytes, "swarm", 188, 4, 2);
  return raw;
}

function parseHgssWaterGroup(raw: RawRecord, bytes: Uint8Array, kind: string, rateOffset: number, slotsOffset: number, slotCount: number): void {
  setAllSeason(raw, `${kind}_rate`, readInt(bytes, rateOffset, 1));
  for (let slot = 0; slot < slotCount; slot += 1) {
    const offset = slotsOffset + slot * 4;
    setGen4SlotAllSeasons(raw, kind, slot, readInt(bytes, offset + 2, 2), readInt(bytes, offset, 1), readInt(bytes, offset + 1, 1));
  }
}

function setAllSeason(raw: RawRecord, suffix: string, value: number): void {
  for (const season of ENCOUNTER_SEASONS) raw[`${season}_${suffix}`] = value;
}

function setGen4SlotAllSeasons(raw: RawRecord, kind: string, slot: number, species: number, minLevel: number, maxLevel: number): void {
  setAllSeason(raw, `${kind}_slot_${slot}`, species);
  setAllSeason(raw, `${kind}_slot_${slot}_min_level`, minLevel);
  setAllSeason(raw, `${kind}_slot_${slot}_max_level`, maxLevel);
}

function parseGen4SpeciesOnlyGroup(raw: RawRecord, bytes: Uint8Array, kind: string, offset: number, slotCount: number, size: 2 | 4): void {
  for (let slot = 0; slot < slotCount; slot += 1) setAllSeason(raw, `${kind}_slot_${slot}`, readInt(bytes, offset + slot * size, size));
}

function enrichGen4PersonalRaw(raw: RawRecord): void {
  raw.item_3 ??= 0;
  raw.ability_3 ??= 0;
  raw.num_forms ??= 1;
  raw.height ??= 0;
  raw.weight ??= 0;
  raw.tutors ??= 0;
  raw.color = raw.color_flip & 0x7f;
  raw.flip = (raw.color_flip >>> 7) & 1;
}

function parseTrpok(bytes: Uint8Array, project: ProjectState, id: number): RawRecord {
  if (isGen4Project(project)) return parseGen4Trpok(bytes, project, id);
  const info = project.trpokInfo[id];
  const template = info?.template ?? 0;
  const numPokemon = info?.numPokemon ?? 0;
  const formats: FieldSpec[][] = [
    [
      [1, "ivs"],
      [1, "ability"],
      [1, "level"],
      [1, "padding"],
      [2, "species_id"],
      [2, "form"],
    ],
    [
      [1, "ivs"],
      [1, "ability"],
      [1, "level"],
      [1, "padding"],
      [2, "species_id"],
      [2, "form"],
      [2, "move_1"],
      [2, "move_2"],
      [2, "move_3"],
      [2, "move_4"],
    ],
    [
      [1, "ivs"],
      [1, "ability"],
      [1, "level"],
      [1, "padding"],
      [2, "species_id"],
      [2, "form"],
      [2, "item_id"],
    ],
    [
      [1, "ivs"],
      [1, "ability"],
      [1, "level"],
      [1, "padding"],
      [2, "species_id"],
      [2, "form"],
      [2, "item_id"],
      [2, "move_1"],
      [2, "move_2"],
      [2, "move_3"],
      [2, "move_4"],
    ],
  ];
  const format = formats[template] ?? formats[0];
  const raw: RawRecord = {};
  let offset = 0;
  for (let n = 0; n < numPokemon; n += 1) {
    for (const [size, field] of format) {
      raw[`${field}_${n}`] = readInt(bytes, offset, size);
      offset += size;
    }
  }
  return raw;
}

function parseGen4Trpok(bytes: Uint8Array, project: ProjectState, id: number): RawRecord {
  const info = project.trpokInfo[id];
  const template = info?.template ?? 0;
  const count = info?.numPokemon ?? 0;
  const hasMoves = (template & 1) !== 0;
  const hasItems = (template & 2) !== 0;
  const hasBallSeals = project.session.baseRom !== "DP";
  const raw: RawRecord = {};
  let offset = 0;

  for (let slot = 0; slot < count && offset + 6 <= bytes.length; slot += 1) {
    raw[`ivs_${slot}`] = readInt(bytes, offset, 1);
    raw[`ability_${slot}`] = readInt(bytes, offset + 1, 1);
    raw[`level_${slot}`] = readInt(bytes, offset + 2, 2);
    const mon = readInt(bytes, offset + 4, 2);
    raw[`species_id_${slot}`] = mon & 0x03ff;
    raw[`form_${slot}`] = mon >>> 10;
    offset += 6;

    if (hasItems && offset + 2 <= bytes.length) {
      raw[`item_id_${slot}`] = readInt(bytes, offset, 2);
      offset += 2;
    }
    if (hasMoves) {
      for (let move = 1; move <= 4 && offset + 2 <= bytes.length; move += 1) {
        raw[`move_${move}_${slot}`] = readInt(bytes, offset, 2);
        offset += 2;
      }
    }
    if (hasBallSeals && offset + 2 <= bytes.length) {
      raw[`ball_seals_${slot}`] = readInt(bytes, offset, 2);
      offset += 2;
    }
  }
  return raw;
}

function parseMap(bytes: Uint8Array): RawRecord {
  const raw: RawRecord = {};
  const perOffset = readInt(bytes, 8, 4);
  raw.per_offset = perOffset;
  raw.width = readInt(bytes, perOffset, 2);
  raw.height = readInt(bytes, perOffset + 2, 2);

  let offset = perOffset + 4;
  const tileCount = raw.width * raw.height;
  for (let n = 0; n < tileCount; n += 1) {
    for (let layer = 0; layer < 4; layer += 1) {
      const tile = readInt(bytes, offset, 2);
      offset += 2;
      if (layer === 2 || layer === 3) raw[`layer_${layer}_${n}`] = tile;
    }
  }
  return raw;
}

function parseOverworlds(bytes: Uint8Array): RawRecord {
  const raw: RawRecord = {};
  const header: FieldSpec[] = [
    [4, "file_length"],
    [1, "furniture_count"],
    [1, "npc_count"],
    [1, "warp_count"],
    [1, "trigger_count"],
  ];
  const formats: Record<string, FieldSpec[]> = {
    furniture: [
      [2, "script_id"],
      [2, "unknown_1"],
      [2, "unknown_2"],
      [2, "unknown_3"],
      [2, "x_cord"],
      [2, "x_cord_padding"],
      [2, "y_cord"],
      [2, "y_cord_padding"],
      [4, "z_cord"],
    ],
    npc: [
      [2, "overworld_id"],
      [2, "overworld_sprite"],
      [2, "movement_permissions"],
      [2, "movement_permissions_2"],
      [2, "overworld_flag"],
      [2, "script_id"],
      [2, "direction"],
      [2, "sight"],
      [2, "unknown_1"],
      [2, "unknown_2"],
      [2, "horizontal_leash"],
      [2, "vertical_leash"],
      [2, "unknown_3"],
      [2, "unknown_4"],
      [2, "x_cord"],
      [2, "y_cord"],
      [2, "unknown_5"],
      [2, "z_cord"],
    ],
    warp: [
      [2, "map_id"],
      [2, "use_warp_cords"],
      [1, "contact_direction"],
      [1, "transition_type"],
      [4, "exit_x"],
      [4, "exit_y"],
      [2, "x_extension"],
      [2, "y_extension"],
      [2, "directionality"],
    ],
    trigger: [
      [2, "entity_id"],
      [2, "to_trigger_value"],
      [2, "to_check_value"],
      [2, "unknown_1"],
      [2, "unknown_2"],
      [2, "x_cord"],
      [2, "y_cord"],
      [2, "z_cord"],
      [2, "unknown_3"],
      [2, "unknown_4"],
      [2, "unknown_5"],
    ],
  };

  let offset = 0;
  for (const [size, field] of header) {
    raw[field] = readInt(bytes, offset, size);
    offset += size;
  }
  for (const group of ["furniture", "npc", "warp", "trigger"]) {
    const count = raw[`${group}_count`] ?? 0;
    for (let n = 0; n < count; n += 1) {
      for (const [size, field] of formats[group]) {
        raw[`${group}_${n}_${field}`] = readInt(bytes, offset, size);
        offset += size;
      }
    }
  }
  raw.footer_length = Math.max(0, bytes.length - offset);
  return raw;
}

function parseSingleFileTable(bytes: Uint8Array, stride: number, names: string[]): RawRecord {
  const raw: RawRecord = { count: Math.floor(bytes.length / stride) };
  for (let offset = 0, index = 0; offset + stride <= bytes.length; offset += stride, index += 1) {
    for (let field = 0; field < names.length; field += 1) {
      raw[`${names[field]}_${index}`] = readInt(bytes, offset + field * 2, 2);
    }
  }
  return raw;
}

function parseOffsetFile(bytes: Uint8Array): RawRecord {
  const raw: RawRecord = { count: Math.floor(bytes.length / 2) };
  for (let offset = 0, index = 0; offset + 2 <= bytes.length; offset += 2, index += 1) {
    raw[`offset_${index}`] = readInt(bytes, offset, 2);
  }
  return raw;
}

function readInt(bytes: Uint8Array, offset: number, size: number): number {
  if (size === 1) return bytes[offset] ?? 0;
  if (size === 2) return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
  if (size === 4) return readU32(bytes, offset);
  let value = 0;
  for (let i = 0; i < size; i += 1) value |= (bytes[offset + i] ?? 0) << (8 * i);
  return value >>> 0;
}

function toReadable(name: NarcName, raw: RawRecord, project: ProjectState, id: number): ReadableRecord {
  const readable: ReadableRecord = { ...raw, index: id };
  const texts = project.texts.banks;
  const pick = (bank: string, index: number, fallback = "") => texts[bank]?.[index] ?? fallback;

  if (name === "personal") {
    readable.name = pick("pokedex", id, id <= 649 ? `Pokemon ${id}` : "Alt Form");
    const typeNames = typeNamesForProject(project);
    readable.type_1 = typeNames[raw.type_1] ?? raw.type_1;
    readable.type_2 = typeNames[raw.type_2] ?? raw.type_2;
    readable.item_1 = pick("items", raw.item_1, String(raw.item_1 ?? 0));
    readable.item_2 = pick("items", raw.item_2, String(raw.item_2 ?? 0));
    readable.item_3 = pick("items", raw.item_3 ?? 0, String(raw.item_3 ?? 0));
    readable.ability_1 = pick("abilities", raw.ability_1, String(raw.ability_1 ?? 0));
    readable.ability_2 = pick("abilities", raw.ability_2, String(raw.ability_2 ?? 0));
    readable.ability_3 = pick("abilities", raw.ability_3 ?? 0, String(raw.ability_3 ?? 0));
    readable.exp_rate = GROWTHS[raw.exp_rate] ?? raw.exp_rate;
    readable.egg_group_1 = EGG_GROUPS[raw.egg_group_1] ?? raw.egg_group_1;
    readable.egg_group_2 = EGG_GROUPS[raw.egg_group_2] ?? raw.egg_group_2;
  }

  if (name === "moves") {
    readable.name = pick("moves", id, `Move ${id}`);
    readable.type = typeNamesForProject(project)[raw.type] ?? raw.type;
    readable.category = moveCategoryNamesForProject(project)[raw.category] ?? raw.category;
    let index = 14;
    const flags = raw.properties?.toString(2).padStart(index, "0") ?? "";
    for (const prop of PROPERTIES) {
      readable[prop] = Number(flags[index - 1] ?? 0);
      index -= 1;
    }
  }

  if (name === "items") readable.name = pick("items", id, `Item ${id}`);
  if (name === "headers") readable.location_name = pick("locations", raw.location_name_id, "Unknown Location");
  if (name === "learnsets") {
    for (const key of Object.keys(raw)) {
      if (key.startsWith("move_id_")) readable[key] = pick("moves", raw[key], String(raw[key]));
    }
  }
  if (name === "move_effects_table") {
    for (const key of Object.keys(raw)) {
      if (key.startsWith("move_id_")) readable[key] = pick("moves", raw[key], String(raw[key]));
    }
  }
  if (name === "trdata") {
    readable.name = pick("tr_names", id, `Trainer ${id}`);
    readable.class = pick("tr_classes", raw.class, String(raw.class));
    readable.class_id = raw.class;
    readable.battle_type_1 = BATTLE_TYPES[raw.battle_type_1] ?? raw.battle_type_1;
    for (let n = 1; n <= 4; n += 1) readable[`item_${n}`] = pick("items", raw[`item_${n}`], String(raw[`item_${n}`]));
    readable.reward_item = pick("items", raw.reward_item, String(raw.reward_item));
    let templateBit = 2;
    const templateFlags = raw.template?.toString(2).padStart(templateBit, "0") ?? "";
    for (const flag of TRAINER_TEMPLATE_FLAGS) {
      readable[flag] = Number(templateFlags[templateBit - 1] ?? 0);
      templateBit -= 1;
    }
    let aiBit = 14;
    const aiFlags = raw.ai?.toString(2).padStart(aiBit, "0") ?? "";
    for (const ai of TRAINER_AIS) {
      readable[ai] = Number(aiFlags[aiBit - 1] ?? 0);
      aiBit -= 1;
    }
  }
  if (name === "trpok") {
    for (const key of Object.keys(raw)) {
      if (key.startsWith("species_id_")) readable[key] = pick("pokedex", storedSpeciesId(project, raw[key]), String(raw[key]));
      if (key.startsWith("item_id_")) readable[key] = pick("items", raw[key], String(raw[key]));
      if (key.startsWith("move_")) readable[key] = pick("moves", raw[key], String(raw[key]));
      if (key.startsWith("ability_")) {
        const value = raw[key] === 255 ? 0 : raw[key];
        raw[key] = value;
        readable[key] = Math.floor(value / 16);
        readable[`gender_${key.split("_")[1]}`] = TRAINER_GENDERS[Math.min(value % 16, 2)] ?? "Default";
      }
    }
    readable.count = project.trpokInfo[id]?.numPokemon ?? 0;
    readable.template = project.trpokInfo[id]?.template ?? 0;
  }
  if (name === "encounters") {
    const pokedex = texts.pokedex ?? [];
    for (const season of ENCOUNTER_SEASONS) {
      for (const kind of ENCOUNTER_GRASS_FIELDS) {
        for (let n = 0; n < 12; n += 1) decodeEncounterSpecies(readable, raw, pokedex, `${season}_${kind}_slot_${n}`);
      }
      for (const kind of ENCOUNTER_WATER_FIELDS) {
        for (let n = 0; n < 5; n += 1) decodeEncounterSpecies(readable, raw, pokedex, `${season}_${kind}_slot_${n}`);
      }
    }
  }

  return readable;
}

function decodeEncounterSpecies(readable: ReadableRecord, raw: RawRecord, pokedex: string[], field: string): void {
  const value = raw[field] ?? 0;
  const speciesId = value % 2048;
  readable[field] = speciesId === 0 ? "" : (pokedex[speciesId] ?? String(speciesId));
  readable[`${field}_form`] = Math.floor(value / 2048);
}
