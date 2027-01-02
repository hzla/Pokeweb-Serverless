import { BAG_POOL_SLOTS, encodeSave, recoverSave, saveLayout, validateExpandedBag } from "./itemSaveFormat";
import { prepareBwTestMenuSkip } from "./bwTestMenuSkip";
import { adaptSaveForProject, itemSaveRules } from "./itemExpansionModel";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { BW2_NARCS, BW_NARCS, HEADER_NARCS, type BaseRom, type NarcDefinition, type NarcName } from "./constants";
import { exportModifiedRom } from "./exportRom";
import { getNarcFormats } from "./formats";
import { compileMoveAnimation, getMoveAnimationTargetInfo } from "./moveAnimationModel";
import { listCodeInjectionDlls, prepareBw2TestBattleCodeInjection, setEffectsGameHeap, stageCodeInjectionDll } from "./pmcModel";
import { EFFECT_HEAP_PATHS } from "./pmcEffectsHeap";
import { getPmcMemoryEstimate } from "./pmcMemoryModel";
import { detectBw2Upgrade } from "./black2UpgradeModel";
import { configureHarnessRuntime, patchHarnessExpandedPartyGuard, patchHarnessSave, patchHarnessTrainer, validateHarnessRom } from "./battleHarness";
import { decodeTrainerPools, TRAINER_POOLS_PATH } from "./trainerPartyPools";
import { setTrainerRosterChoices, setTrainerRosterRules, shareTrainerRosterSources } from "./trainerRosterModel";
import { loadActiveRomBytes } from "./persistence";
import { decodeRecord, type ProjectState } from "./projectStore";
import { loadTrainerClassBattleMusic, trainerClassBattleTrack } from "./trainerClassBattleMusic";
import { normalizeTestBattleSavePartyNicknames, patchTestBattleSavePlayerFirstMove, patchTestBattleSavePlayerParty } from "./testBattleTeam";
import { decodeGen5TextBank, encodeGen5TextBank, type Gen5TextEntry } from "./text";

const TEST_BATTLE_SAVE_URL = new URL("../assets/testbattle/test.sav", import.meta.url);
const BATTLE_HARNESS_URL = new URL("../assets/testbattle/BattleHarnessW2.dll", import.meta.url);
const harnessFilename = (project: ProjectState) => `BattleHarness${project.session.baseVersion}.dll`;
const BW_TEST_BATTLE_SAVE_URL = new URL("../assets/testbattle/white.dsv", import.meta.url);
const WHITE2_UPGRADE_TEST_BATTLE_SAVE_URL = new URL("../assets/testbattle/White2Upgrade.dsv", import.meta.url);
const BLACK2_UPGRADE_TEST_BATTLE_SAVE_URL = new URL("../assets/testbattle/Black2Upgrade.dsv", import.meta.url);
const HG_ENGINE_TEST_BATTLE_SAVE_URL = new URL("../assets/testbattle/testani.dsv", import.meta.url);
const HG_VANILLA_TEST_BATTLE_SAVE_URL = new URL("../assets/testbattle/vanillagold.dsv", import.meta.url);
const TEST_BATTLE_BASE_TRAINER_ID = 2;
const TEST_BATTLE_TRAINER_TEXT_BANK_ID = 381;
const BW_TEST_BATTLE_FALLBACK_OVERWORLD_ID = 66;
const TEST_BATTLE_TRAINER_SCRIPT_OFFSET = 3000;
const TEST_BATTLE_NPC_SIZE = 36;
const TEST_BATTLE_HEADER_SIZE = 8;
const TEST_BATTLE_MMDL_BLOCK_OFFSET = 0x1e200;
const TEST_BATTLE_MMDL_BLOCK_LENGTH = 0x1400;
const TEST_BATTLE_MMDL_CHECKSUM_OFFSET = 0x1f602;
const TEST_BATTLE_MMDL_CHECKSUM_INDEX = 41;
const TEST_BATTLE_EVENTWORK_CHECKSUM_INDEX = 45;
const TEST_BATTLE_BW_CHECKSUM_BLOCK_OFFSET = 0x23f00;
const TEST_BATTLE_BW_CHECKSUM_BLOCK_LENGTH = 0x8c;
const TEST_BATTLE_BW_CHECKSUM_BLOCK_CHECKSUM_OFFSET = 0x23f9a;
const TEST_BATTLE_BW_EVENTWORK_BLOCK_OFFSET = 0x20100;
const TEST_BATTLE_BW_EVENTWORK_BLOCK_LENGTH = 0x3ec;
const TEST_BATTLE_BW_EVENTWORK_CHECKSUM_OFFSET = 0x204ee;
const TEST_BATTLE_BW_SAVE_HALF_OFFSET = 0x24000;
const TEST_BATTLE_BW2_CHECKSUM_BLOCK_OFFSET = 0x25f00;
const TEST_BATTLE_BW2_CHECKSUM_BLOCK_LENGTH = 0x94;
const TEST_BATTLE_BW2_CHECKSUM_BLOCK_CHECKSUM_OFFSET = 0x25fa2;
const TEST_BATTLE_BW2_EVENTWORK_BLOCK_OFFSET = 0x1ff00;
const TEST_BATTLE_BW2_EVENTWORK_BLOCK_LENGTH = 0x4e0;
const TEST_BATTLE_BW2_EVENTWORK_CHECKSUM_OFFSET = 0x203e2;
const TEST_BATTLE_BW2_SAVE_HALF_OFFSET = 0x26000;
const TEST_BATTLE_MMDL_SAVEWORK_SIZE = 80;
const TEST_BATTLE_MMDL_SAVEWORK_COUNT = 64;
const TEST_BATTLE_EYE_RANGE = 10;
const TEST_BATTLE_DIRECTION_UP = 0;
const TEST_BATTLE_EV_TYPE_TRAINER = 1;
const TEST_BATTLE_TRAINER_FLAG_START = 1420;
const TEST_BATTLE_EVENTWORK_WORK_BYTES = 318 * 2;
const TEST_BATTLE_SAVE_POSITION_BLOCK = 0x19500;
const TEST_BATTLE_PLAYER_DATA_BLOCK_OFFSET = 0x19400;
const TEST_BATTLE_PLAYER_DATA_CHECKSUM_INDEX = 27;
const TEST_BATTLE_BW_PLAYER_DATA_BLOCK_LENGTH = 0x68;
const TEST_BATTLE_BW_PLAYER_DATA_CHECKSUM_OFFSET = 0x1946a;
const TEST_BATTLE_BW2_PLAYER_DATA_BLOCK_LENGTH = 0xb0;
const TEST_BATTLE_BW2_PLAYER_DATA_CHECKSUM_OFFSET = 0x194b2;
const TEST_BATTLE_MOVE_ANIMATIONS_OFF_MASK = 0x80;
const TEST_BATTLE_ALL_BADGES_MASK = 0x000000ff;
const TEST_BATTLE_MISC_CHECKSUM_INDEX = 52;
const TEST_BATTLE_BW_MISC_BLOCK_OFFSET = 0x21200;
const TEST_BATTLE_BW_MISC_BLOCK_LENGTH = 0xec;
const TEST_BATTLE_BW_MISC_CHECKSUM_OFFSET = 0x212ee;
const TEST_BATTLE_BW2_MISC_BLOCK_OFFSET = 0x21100;
const TEST_BATTLE_BW2_MISC_BLOCK_LENGTH = 0xf0;
const TEST_BATTLE_BW2_MISC_CHECKSUM_OFFSET = 0x211f2;
const DESMUME_DSV_TEXT_FOOTER = "|<--Snip above here to create a raw sav by excluding this DeSmuME savedata footer:";
const DESMUME_DSV_COOKIE = "|-DESMUME SAVE-|";
const DESMUME_DSV_VERSION = 0;
const DESMUME_DSV_FLASH_ADDR_SIZE = 3;
const DESMUME_SAVE_TYPES = [
  0x000200, // EEPROM 4kbit
  0x002000, // EEPROM 64kbit
  0x010000, // EEPROM 512kbit
  0x008000, // FRAM 256kbit
  0x040000, // FLASH 2Mbit
  0x080000, // FLASH 4Mbit
  0x100000, // FLASH 8Mbit
  0x200000, // FLASH 16Mbit
  0x400000, // FLASH 32Mbit
  0x800000, // FLASH 64Mbit
  0x1000000, // FLASH 128Mbit
  0x2000000, // FLASH 256Mbit
  0x4000000, // FLASH 512Mbit
];

export type TestBattleDownload = {
  romBytes: Uint8Array;
  saveBytes: Uint8Array;
  saveName?: string;
};

export type HgTestBattleSaveKind = "hg-engine" | "vanilla";
export type TestBattleSaveKind = "bw" | "bw2" | "white2-upgrade" | "black2-upgrade";

type TestBattleBootOptions = {
  /** Prepare a one-off field sequence on the disposable BW2 project before export. */
  prepareBw2Preview?: (temporary: ProjectState) => Promise<void>;
  /** Emulator buttons opt in. Native BW playback tools still send title and menu inputs at fixed frames. */
  skipBwMenu?: boolean;
};

export type TrainerBattleStart = "overworld" | "battle";
export type TestBattleBuildOptions = TestBattleBootOptions & {
  start?: TrainerBattleStart;
  playerTeamText?: string;
  /** Fight this roster (Trainer Customization: a trainer ID, or a party or pool ID with bit 15 set) instead of the game's own pick. */
  rosterSource?: number;
};

export type MoveTestBattleBuildOptions = TestBattleBootOptions & {
  moveAnimationScriptText?: string;
};

type TestBattleSave = {
  rawSaveBytes: Uint8Array;
  zoneId: number;
  gridX: number;
  gridY: number;
  gridZ: number;
};

type OverworldLayout = {
  furnitureCount: number;
  npcCount: number;
  warpCount: number;
  triggerCount: number;
  npcOffset: number;
  npcEnd: number;
  payloadEnd: number;
};

type TestBattleOverworldPatch = {
  romBytes: Uint8Array;
  npc: Uint8Array;
};

type TestBattleSaveLayout = {
  saveHalfOffset: number;
  checksumBlockOffset: number;
  checksumBlockLength: number;
  checksumBlockChecksumOffset?: number;
  eventworkBlockOffset: number;
  eventworkBlockLength: number;
  eventworkChecksumOffset?: number;
  miscBlockOffset: number;
  miscBlockLength: number;
  miscChecksumOffset?: number;
};

type TestBattleTextRow = {
  trainerId: number;
  typeId: number;
};

export type TestBattleTrainerTextProxyPatch = {
  lineTableBytes: Uint8Array;
  offsetBytes: Uint8Array;
  textBankBytes: Uint8Array;
  copiedTypes: number[];
  insertedTypes: number[];
  blankedTypes: number[];
};

export type TestBattleConfig = {
  baseRom: BaseRom;
  saveKind: TestBattleSaveKind;
  saveUrl: URL;
  fallbackOverworldId?: number;
  saveLayout: TestBattleSaveLayout;
  paths: Record<"headers" | "message_texts" | "trtext_table" | "trtext_offsets" | "trdata" | "trpok" | "overworlds" | "move_animations" | "battle_animations", string>;
};

export function getTestBattleConfig(baseRom: BaseRom, options: { white2Upgrade?: boolean; black2Upgrade?: boolean } = {}): TestBattleConfig {
  const narcs = baseRom === "BW" ? BW_NARCS : BW2_NARCS;
  const saveKind: TestBattleSaveKind = baseRom === "BW" ? "bw" : options.black2Upgrade ? "black2-upgrade" : options.white2Upgrade ? "white2-upgrade" : "bw2";
  return {
    baseRom,
    saveKind,
    saveUrl: saveUrlForTestBattleSaveKind(saveKind),
    fallbackOverworldId: baseRom === "BW" ? BW_TEST_BATTLE_FALLBACK_OVERWORLD_ID : undefined,
    saveLayout: getTestBattleSaveLayout(baseRom),
    paths: {
      headers: pathForNarc(HEADER_NARCS, "headers"),
      message_texts: pathForNarc(HEADER_NARCS, "message_texts"),
      trtext_table: pathForNarc(narcs, "trtext_table"),
      trtext_offsets: pathForNarc(narcs, "trtext_offsets"),
      trdata: pathForNarc(narcs, "trdata"),
      trpok: pathForNarc(narcs, "trpok"),
      overworlds: pathForNarc(narcs, "overworlds"),
      move_animations: pathForNarc(narcs, "move_animations"),
      battle_animations: pathForNarc(narcs, "battle_animations"),
    },
  };
}

export function getTestBattleConfigForProject(project: ProjectState): TestBattleConfig {
  const variant = detectBw2Upgrade(project);
  return getTestBattleConfig(project.session.baseRom, { white2Upgrade: variant === "white2-upgrade", black2Upgrade: variant === "black2-upgrade" });
}

// Only synthetic launch saves get an Orb and shards. Insert after conversion
// because the bundled retail save already has a full Medicine pocket.
function prepareTestSave(project: ProjectState, bytes: Uint8Array): Uint8Array {
  const save = adaptSaveForProject(project, bytes);
  const tera = project.codeInjection?.megaEvolution?.tera;
  if (!tera) return save;
  const layout = saveLayout("BW2", "expanded");
  const data = recoverSave(save, layout);
  const bag = data.payloads[25];
  const rules = itemSaveRules(project);
  const items = new Map<number, number>([[tera.orb, 1]]);
  for (const id of tera.shards) items.set(id, 2);
  for (let i = 4; i <= 4 * BAG_POOL_SLOTS && readLe16(bag, i); i += 4) {
    items.set(readLe16(bag, i), readLe16(bag, i + 2));
  }
  if (items.size > BAG_POOL_SLOTS) throw Error("The test save has no room for Tera items.");
  const sorted = [...items].sort(([a], [b]) => (rules.pocketOf(a) ?? 5) - (rules.pocketOf(b) ?? 5));
  sorted.forEach(([item, count], i) => {
    writeLe16(bag, 4 + 4 * i, item);
    writeLe16(bag, 6 + 4 * i, count);
  });
  const problem = validateExpandedBag(bag, rules);
  if (problem) throw Error(problem);
  return encodeSave(save, layout, data.payloads, data.counts, data.generation);
}

export async function buildTestBattleDownloads(project: ProjectState, trainerId: number, options: TestBattleBuildOptions = {}): Promise<TestBattleDownload> {
  const config = getTestBattleConfigForProject(project);

  const direct = options.start === "battle" || (options.start === undefined && supportsAutomaticTestBattle(project));
  if (direct) {
    if (!supportsTrainerBattleStart(project)) throw new Error("Direct battle start requires US Black 2 or White 2.");
    const [romBytes, save] = await Promise.all([exportAutomaticTestBattleRom(project, trainerId, options.rosterSource), loadTestBattleSave(config)]);
    const badges = patchTestBattleSaveBadges(save.rawSaveBytes, config);
    const animations = patchTestBattleSaveMoveAnimations(badges, config);
    const party = patchTestBattleSavePlayerParty(animations, project, options.playerTeamText ?? "", config.baseRom);
    return { romBytes, saveBytes: toDesmumeDsv(prepareTestSave(project, patchHarnessSave(party, project, { trainerId }))) };
  }

  const opponent = { trainerId, rosterSource: options.rosterSource };
  const [baseRomBytes, loadedSave] = await Promise.all([exportTestBattleBaseRom(project, options, opponent), loadTestBattleSave(config)]);
  const save = normalizeLoadedTestBattleSave(project, config, loadedSave);
  const trainerPatchedRom = patchTestBattleTrainerSlot(baseRomBytes, project, config, trainerId);
  const { romBytes, npc } = patchTestBattleOverworldNpc(trainerPatchedRom, project, config, save, trainerId);
  const patchedMapSaveBytes = patchTestBattleSaveMmdl(save.rawSaveBytes, config, save, npc);
  const patchedFlagSaveBytes = patchTestBattleSaveTrainerFlags(patchedMapSaveBytes, config, [TEST_BATTLE_BASE_TRAINER_ID, trainerId]);
  const patchedBadgeSaveBytes = patchTestBattleSaveBadges(patchedFlagSaveBytes, config);
  const patchedAnimationSaveBytes = patchTestBattleSaveMoveAnimations(patchedBadgeSaveBytes, config);
  const patchedSaveBytes = patchTestBattleSavePlayerParty(patchedAnimationSaveBytes, project, options.playerTeamText ?? "", config.baseRom);
  return { romBytes, saveBytes: toDesmumeDsv(prepareTestSave(project, patchedSaveBytes)) };
}

/**
 * Builds a normal overworld launch from the matching bundled test-battle save.
 * The temporary ROM gets the same startup preparation as Test Battle. A supplied
 * Showdown team replaces the launch save's party before it is wrapped as a DSV.
 */
export async function buildQuickLaunchDownloads(project: ProjectState, options: TestBattleBuildOptions = {}): Promise<TestBattleDownload> {
  const config = getTestBattleConfigForProject(project);
  const [romBytes, loadedSave] = await Promise.all([exportTestBattleBaseRom(project, options), loadTestBattleSave(config)]);
  const playerTeamText = options.playerTeamText?.trim() ?? "";
  const saveBytes = playerTeamText
    ? patchTestBattleSavePlayerParty(loadedSave.rawSaveBytes, project, playerTeamText, config.baseRom)
    : loadedSave.rawSaveBytes;
  return { romBytes, saveBytes: bundleTestBattleSaveForQuickLaunch(prepareTestSave(project, saveBytes)) };
}

/** Wrap the launch save in the format consumed by the emulator. */
export function bundleTestBattleSaveForQuickLaunch(rawSaveBytes: Uint8Array): Uint8Array {
  return toDesmumeDsv(rawSaveBytes);
}

export async function buildMoveTestBattleDownloads(project: ProjectState, moveId: number, options: MoveTestBattleBuildOptions = {}): Promise<TestBattleDownload> {
  const config = getTestBattleConfigForProject(project);

  if (supportsAutomaticTestBattle(project)) {
    const [baseRomBytes, save] = await Promise.all([exportAutomaticTestBattleRom(project, TEST_BATTLE_BASE_TRAINER_ID), loadTestBattleSave(config)]);
    const romBytes = options.moveAnimationScriptText === undefined ? baseRomBytes : patchMoveAnimationScript(baseRomBytes, project, config, moveId, options.moveAnimationScriptText);
    const badges = patchTestBattleSaveBadges(save.rawSaveBytes, config);
    const animations = patchTestBattleSaveMoveAnimations(badges, config);
    const party = patchTestBattleSavePlayerFirstMove(animations, project, moveId, config.baseRom);
    return { romBytes, saveBytes: toDesmumeDsv(prepareTestSave(project, patchHarnessSave(party, project, { trainerId: TEST_BATTLE_BASE_TRAINER_ID }))) };
  }

  const [baseRomBytes, loadedSave] = await Promise.all([exportTestBattleBaseRom(project, options), loadTestBattleSave(config)]);
  const save = normalizeLoadedTestBattleSave(project, config, loadedSave);
  const movePatchedRom = options.moveAnimationScriptText === undefined ? baseRomBytes : patchMoveAnimationScript(baseRomBytes, project, config, moveId, options.moveAnimationScriptText);
  const { romBytes, npc } = patchTestBattleOverworldNpc(movePatchedRom, project, config, save, TEST_BATTLE_BASE_TRAINER_ID);
  const patchedMapSaveBytes = patchTestBattleSaveMmdl(save.rawSaveBytes, config, save, npc);
  const patchedFlagSaveBytes = patchTestBattleSaveTrainerFlag(patchedMapSaveBytes, config, TEST_BATTLE_BASE_TRAINER_ID);
  const patchedBadgeSaveBytes = patchTestBattleSaveBadges(patchedFlagSaveBytes, config);
  const patchedAnimationSaveBytes = patchTestBattleSaveMoveAnimations(patchedBadgeSaveBytes, config);
  const patchedSaveBytes = patchTestBattleSavePlayerFirstMove(patchedAnimationSaveBytes, project, moveId, config.baseRom);
  return { romBytes, saveBytes: toDesmumeDsv(prepareTestSave(project, patchedSaveBytes)) };
}

export async function exportTestBattleBaseRom(project: ProjectState, { skipBwMenu, prepareBw2Preview }: TestBattleBootOptions = {}, opponent?: { trainerId: number; rosterSource?: number }): Promise<Uint8Array> {
  if (project.session.baseRom === "BW" && skipBwMenu) {
    const source = project.originalRomBytes ?? await loadActiveRomBytes();
    if (!source) throw new Error("Reconnect the source ROM before testing.");
    const temporary = structuredClone({ ...project, originalRomBytes: undefined }) as ProjectState;
    temporary.originalRomBytes = source;
    prepareBwTestMenuSkip(temporary, source);
    return exportModifiedRom(temporary, { preserveOriginalLength: true });
  }
  if (project.session.baseRom !== "BW2") return exportModifiedRom(project, { preserveOriginalLength: true });
  const temporaryProject = structuredClone(project) as ProjectState;
  if (prepareBw2Preview) await prepareBw2Preview(temporaryProject);
  if (opponent?.rosterSource !== undefined) forceTestBattleRoster(project, temporaryProject, opponent.trainerId, opponent.rosterSource);
  if (supportsAutomaticTestBattle(temporaryProject) && detectBw2Upgrade(temporaryProject) === "white2-upgrade") {
    const bytes = project.originalRomBytes ?? await loadActiveRomBytes();
    if (!bytes) throw new Error("Reload the ROM before preparing White2Upgrade startup.");
    temporaryProject.originalRomBytes = bytes;
    patchHarnessExpandedPartyGuard(temporaryProject, new NintendoDSRom(bytes, { fileData: "view" }).loadArm9Overlays([36]).get(36)!);
  }
  await prepareBw2TestBattleCodeInjection(temporaryProject);
  if (supportsTrainerBattleStart(temporaryProject) && listCodeInjectionDlls(temporaryProject).some(module => module.fileName === harnessFilename(temporaryProject))) {
    await stageBattleHarness(temporaryProject, 0, 0);
  }
  if (opponent) await prepareTestBattleEffectsHeap(temporaryProject);
  return exportModifiedRom(temporaryProject, { preserveOriginalLength: true });
}

export function supportsAutomaticTestBattle(project: ProjectState): boolean {
  return project.session.baseRom === "BW2" && project.session.baseVersion === "W2" && project.romInfo?.idCode === "IRDO";
}

// Keep W2-only automatic defaults for moves, battle environments and existing callers.
export function supportsTrainerBattleStart(project: ProjectState): boolean {
  return supportsAutomaticTestBattle(project) || (project.session.baseRom === "BW2" && project.session.baseVersion === "B2" && project.romInfo?.idCode === "IREO");
}

async function stageBattleHarness(project: ProjectState, trainerId: number, rule: number, music?: number): Promise<void> {
  const response = await fetch(BATTLE_HARNESS_URL);
  if (!response.ok) throw new Error(`Could not load bundled automatic battle runtime (${response.status})`);
  const version = project.session.baseVersion === "B2" ? "B2" : "W2";
  stageCodeInjectionDll(project, harnessFilename(project), configureHarnessRuntime(new Uint8Array(await response.arrayBuffer()), trainerId, rule, music, version));
}

async function prepareTestBattleEffectsHeap(project: ProjectState): Promise<void> {
  const pmc = project.codeInjection?.pmc;
  if (pmc?.overlayId !== 344 || pmc.effectsGameHeap) return;
  project.originalRomBytes ??= await loadActiveRomBytes();
  const { capBytes, battle, modules } = getPmcMemoryEstimate(project);
  if (battle.loadingPeakBytes <= capBytes || !modules.some(module => EFFECT_HEAP_PATHS.has(module.path))) return;
  // The test ROM is disposable. Preserve installed effects and make room for
  // the battle overlay and its patches using the verified BW2 heap profile.
  try {
    await setEffectsGameHeap(project, true);
  } catch (error) {
    // Estimates are conservative. Let other PMC profiles use their existing boot path.
    console.warn("Could not move battle effects to the game heap for Test Battle.", error);
  }
}

async function exportAutomaticTestBattleRom(project: ProjectState, trainerId: number, rosterSource?: number): Promise<Uint8Array> {
  const temporaryProject = structuredClone(project) as ProjectState;
  if (rosterSource !== undefined) forceTestBattleRoster(project, temporaryProject, trainerId, rosterSource);
  const bytes = project.originalRomBytes ?? await loadActiveRomBytes();
  if (!bytes) throw new Error("Reload the ROM before preparing an automatic Test Battle.");
  temporaryProject.originalRomBytes = bytes;
  const rom = new NintendoDSRom(bytes, { fileData: "view" });
  validateHarnessRom(rom, temporaryProject, project.session.baseVersion === "B2" ? "B2" : "W2");
  const rule = patchHarnessTrainer(temporaryProject, { trainerId });
  const classMusic = loadTrainerClassBattleMusic(temporaryProject, rom);
  const trainerClass = classMusic ? decodeRecord(temporaryProject, "trdata", trainerId).raw?.class : undefined;
  const music = classMusic && trainerClass !== undefined ? trainerClassBattleTrack(classMusic, trainerClass) : undefined;
  if (detectBw2Upgrade(temporaryProject) === "white2-upgrade") patchHarnessExpandedPartyGuard(temporaryProject, rom.loadArm9Overlays([36]).get(36)!);
  await prepareBw2TestBattleCodeInjection(temporaryProject);
  await stageBattleHarness(temporaryProject, trainerId, rule, music);
  await prepareTestBattleEffectsHeap(temporaryProject);
  return exportModifiedRom(temporaryProject, { preserveOriginalLength: true });
}

/** Make the test battle field one roster: the original party with no variations, or that roster as the only choice. */
function forceTestBattleRoster(project: ProjectState, temporaryProject: ProjectState, trainerId: number, rosterSource: number): void {
  shareTrainerRosterSources(project, temporaryProject);
  setTrainerRosterRules(temporaryProject, trainerId, []);
  setTrainerRosterChoices(temporaryProject, trainerId, rosterSource === trainerId ? [] : [{ rosterId: rosterSource, weight: 1 }]);
}

export async function loadHgAnimationTestBattleSave(kind: HgTestBattleSaveKind): Promise<Uint8Array> {
  const response = await fetch(kind === "vanilla" ? HG_VANILLA_TEST_BATTLE_SAVE_URL : HG_ENGINE_TEST_BATTLE_SAVE_URL);
  if (!response.ok) throw new Error(`Failed to load bundled HeartGold animation test save: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

export async function loadTestBattleSave(config: TestBattleConfig): Promise<TestBattleSave> {
  const response = await fetch(config.saveUrl);
  if (!response.ok) throw new Error(`Failed to load bundled test battle save: ${response.status}`);
  const rawSaveBytes = rawSaveBytesFromDesmumeDsv(new Uint8Array(await response.arrayBuffer()));
  return {
    rawSaveBytes,
    ...readTestBattleSavePosition(rawSaveBytes),
  };
}

function normalizeLoadedTestBattleSave(project: ProjectState, config: TestBattleConfig, save: TestBattleSave): TestBattleSave {
  const rawSaveBytes = normalizeTestBattleSavePartyNicknames(save.rawSaveBytes, project, config.baseRom);
  return rawSaveBytes === save.rawSaveBytes ? save : { ...save, rawSaveBytes };
}

function patchMoveAnimationScript(romBytes: Uint8Array, project: ProjectState, config: TestBattleConfig, moveId: number, scriptText: string): Uint8Array {
  const target = resolveTestBattleMoveAnimationTarget(project, moveId);
  const rom = new NintendoDSRom(romBytes);
  const fileId =
    target.storeName === "move_animations"
      ? rom.filenames.idOf(config.paths.move_animations) ?? project.narcs.move_animations?.fileId ?? project.session.fileIds.move_animations ?? rom.fileId(config.paths.move_animations)
      : rom.filenames.idOf(config.paths.battle_animations) ?? project.narcs.battle_animations?.fileId ?? project.session.fileIds.battle_animations ?? rom.fileId(config.paths.battle_animations);
  const narc = new NARC(rom.files[fileId]);
  if (!narc.files[target.index]) throw new Error(`${target.storeName} entry ${target.index} does not exist.`);
  narc.files[target.index] = compileMoveAnimation(project, moveId, scriptText);
  return rom.save({
    files: new Map([[fileId, narc.save()]]),
    preserveOriginalLength: true,
  });
}

export function resolveTestBattleMoveAnimationTarget(project: ProjectState, moveId: number): { storeName: "move_animations" | "battle_animations"; index: number } {
  const target = getMoveAnimationTargetInfo(project, moveId);
  if (!target) throw new Error(`Move animation NARCs are not loaded for move ${moveId}`);
  return { storeName: target.storeName, index: target.index };
}

function patchTestBattleTrainerSlot(romBytes: Uint8Array, project: ProjectState, config: TestBattleConfig, trainerId: number): Uint8Array {
  if (trainerId === TEST_BATTLE_BASE_TRAINER_ID) return romBytes;

  const rom = new NintendoDSRom(romBytes);
  // The test NPC already uses the selected trainer's own script. Preserve the
  // legacy proxy slot when a saved party pool needs it as a Pokémon source.
  const poolsFile = rom.filenames.idOf(TRAINER_POOLS_PATH);
  if (poolsFile !== undefined && [...decodeTrainerPools(rom.files[poolsFile]).values()]
    .some(pool => pool.members.some(member => "trainerId" in member && member.trainerId === TEST_BATTLE_BASE_TRAINER_ID))) return romBytes;

  const trdataFileId = project.narcs.trdata?.fileId ?? project.session.fileIds.trdata ?? rom.fileId(config.paths.trdata);
  const trpokFileId = project.narcs.trpok?.fileId ?? project.session.fileIds.trpok ?? rom.fileId(config.paths.trpok);
  const trdata = copyTrainerNarcEntry(rom.files[trdataFileId], trainerId, "trainer data");
  const trpok = copyTrainerNarcEntry(rom.files[trpokFileId], trainerId, "trainer Pokemon");
  const files = new Map<number, Uint8Array>([
    [trdataFileId, trdata],
    [trpokFileId, trpok],
  ]);
  for (const [fileId, bytes] of patchTestBattleTrainerTextFiles(rom, project, config, trainerId)) {
    files.set(fileId, bytes);
  }
  return rom.save({
    files,
    preserveOriginalLength: true,
  });
}

function copyTrainerNarcEntry(narcBytes: Uint8Array, trainerId: number, label: string): Uint8Array {
  const narc = new NARC(narcBytes);
  const source = narc.files[trainerId];
  if (!source) throw new Error(`Trainer ${trainerId} does not exist in ${label}.`);
  if (!narc.files[TEST_BATTLE_BASE_TRAINER_ID]) throw new Error(`Test Battle base trainer ${TEST_BATTLE_BASE_TRAINER_ID} does not exist in ${label}.`);
  narc.files[TEST_BATTLE_BASE_TRAINER_ID] = source.slice();
  return narc.save();
}

function patchTestBattleTrainerTextFiles(rom: NintendoDSRom, project: ProjectState, config: TestBattleConfig, trainerId: number): Map<number, Uint8Array> {
  if (config.baseRom !== "BW2" || trainerId === TEST_BATTLE_BASE_TRAINER_ID) return new Map();

  const messageFileId = project.narcs.message_texts?.fileId ?? project.session.fileIds.message_texts ?? rom.fileId(config.paths.message_texts);
  const lineTableFileId = project.narcs.trtext_table?.fileId ?? project.session.fileIds.trtext_table ?? rom.fileId(config.paths.trtext_table);
  const offsetFileId = project.narcs.trtext_offsets?.fileId ?? project.session.fileIds.trtext_offsets ?? rom.fileId(config.paths.trtext_offsets);
  const messageNarc = new NARC(rom.files[messageFileId]);
  const lineTableNarc = new NARC(rom.files[lineTableFileId]);
  const offsetNarc = new NARC(rom.files[offsetFileId]);
  const textBankBytes = messageNarc.files[TEST_BATTLE_TRAINER_TEXT_BANK_ID];
  const lineTableBytes = lineTableNarc.files[0];
  const offsetBytes = offsetNarc.files[0];
  if (!textBankBytes || !lineTableBytes || !offsetBytes) return new Map();

  const patched = patchTestBattleTrainerTextProxy(lineTableBytes, offsetBytes, textBankBytes, trainerId, TEST_BATTLE_BASE_TRAINER_ID);
  lineTableNarc.files[0] = patched.lineTableBytes;
  offsetNarc.files[0] = patched.offsetBytes;
  messageNarc.files[TEST_BATTLE_TRAINER_TEXT_BANK_ID] = patched.textBankBytes;

  return new Map([
    [messageFileId, messageNarc.save()],
    [lineTableFileId, lineTableNarc.save()],
    [offsetFileId, offsetNarc.save()],
  ]);
}

export function patchTestBattleTrainerTextProxy(
  lineTableBytes: Uint8Array,
  offsetBytes: Uint8Array,
  textBankBytes: Uint8Array,
  sourceTrainerId: number,
  targetTrainerId = TEST_BATTLE_BASE_TRAINER_ID,
): TestBattleTrainerTextProxyPatch {
  if (sourceTrainerId === targetTrainerId) {
    return {
      lineTableBytes: lineTableBytes.slice(),
      offsetBytes: offsetBytes.slice(),
      textBankBytes: textBankBytes.slice(),
      copiedTypes: [],
      insertedTypes: [],
      blankedTypes: [],
    };
  }

  const rows = parseTestBattleTrainerTextRows(lineTableBytes);
  const offsets = parseTestBattleTrainerTextOffsets(offsetBytes);
  const bank = decodeGen5TextBank(textBankBytes).map((entry) => [...entry] as Gen5TextEntry);
  const sourceByType = new Map<number, Gen5TextEntry>();
  rows.forEach((row, entryIndex) => {
    if (row.trainerId !== sourceTrainerId || sourceByType.has(row.typeId)) return;
    const text = bank[entryIndex];
    if (text) sourceByType.set(row.typeId, text);
  });

  const targetRows = collectTestBattleTrainerTextIndexes(rows, targetTrainerId);
  const copiedTypes: number[] = [];
  const insertedTypes: number[] = [];
  const blankedTypes: number[] = [];

  for (const { row, entryIndex } of targetRows) {
    if (sourceByType.has(row.typeId)) continue;
    writeTestBattleTextEntry(bank, entryIndex, "", bank[entryIndex]?.[2] ?? 0);
    blankedTypes.push(row.typeId);
  }

  for (const [typeId, sourceText] of sourceByType) {
    const targetIndex = targetRows.find((entry) => entry.row.typeId === typeId)?.entryIndex;
    if (targetIndex !== undefined) {
      writeTestBattleTextEntry(bank, targetIndex, sourceText[1], sourceText[2] ?? 0);
      copiedTypes.push(typeId);
      continue;
    }

    const insertIndex = testBattleTrainerTextInsertIndex(rows, offsets, targetTrainerId);
    rows.splice(insertIndex, 0, { trainerId: targetTrainerId, typeId });
    bank.splice(insertIndex, 0, [`0_${insertIndex}`, sourceText[1], sourceText[2] ?? 0]);
    while (offsets.length <= targetTrainerId) offsets.push(insertIndex * 4);
    if (testBattleTrainerTextStartIndex(rows, offsets, targetTrainerId) === insertIndex) offsets[targetTrainerId] = insertIndex * 4;
    bumpTestBattleTrainerTextOffsets(offsets, insertIndex * 4, 4, targetTrainerId);
    insertedTypes.push(typeId);
  }

  renumberTestBattleTextBank(bank);
  return {
    lineTableBytes: serializeTestBattleTrainerTextRows(rows),
    offsetBytes: serializeTestBattleTrainerTextOffsets(offsets),
    textBankBytes: encodeGen5TextBank(bank),
    copiedTypes,
    insertedTypes,
    blankedTypes,
  };
}

function parseTestBattleTrainerTextRows(bytes: Uint8Array): TestBattleTextRow[] {
  const rows: TestBattleTextRow[] = [];
  for (let offset = 0; offset + 4 <= bytes.length; offset += 4) {
    rows.push({ trainerId: readLe16(bytes, offset), typeId: readLe16(bytes, offset + 2) });
  }
  return rows;
}

function serializeTestBattleTrainerTextRows(rows: TestBattleTextRow[]): Uint8Array {
  const out = new Uint8Array(rows.length * 4);
  rows.forEach((row, index) => {
    writeLe16(out, index * 4, row.trainerId);
    writeLe16(out, index * 4 + 2, row.typeId);
  });
  return out;
}

function parseTestBattleTrainerTextOffsets(bytes: Uint8Array): number[] {
  const offsets: number[] = [];
  for (let offset = 0; offset + 2 <= bytes.length; offset += 2) offsets.push(readLe16(bytes, offset));
  return offsets;
}

function serializeTestBattleTrainerTextOffsets(offsets: number[]): Uint8Array {
  const out = new Uint8Array(offsets.length * 2);
  offsets.forEach((offset, index) => writeLe16(out, index * 2, offset));
  return out;
}

function collectTestBattleTrainerTextIndexes(rows: TestBattleTextRow[], trainerId: number): Array<{ row: TestBattleTextRow; entryIndex: number }> {
  return rows
    .map((row, entryIndex) => ({ row, entryIndex }))
    .filter((entry) => entry.row.trainerId === trainerId);
}

function writeTestBattleTextEntry(bank: Gen5TextEntry[], entryIndex: number, text: string, key: number): void {
  while (bank.length <= entryIndex) bank.push([`0_${bank.length}`, "", 0]);
  bank[entryIndex] = [`0_${entryIndex}`, text, key];
}

function testBattleTrainerTextStartIndex(rows: TestBattleTextRow[], offsets: number[], trainerId: number): number {
  const offset = offsets[trainerId];
  const offsetIndex = offset === undefined ? -1 : Math.floor(offset / 4);
  if (offsetIndex >= 0 && rows[offsetIndex]?.trainerId === trainerId) return offsetIndex;
  return rows.findIndex((row) => row.trainerId === trainerId);
}

function testBattleTrainerTextInsertIndex(rows: TestBattleTextRow[], offsets: number[], trainerId: number): number {
  const startIndex = testBattleTrainerTextStartIndex(rows, offsets, trainerId);
  if (startIndex >= 0) {
    let insertIndex = startIndex;
    while (insertIndex < rows.length && rows[insertIndex]?.trainerId === trainerId) insertIndex += 1;
    return insertIndex;
  }

  for (let nextTrainerId = trainerId + 1; nextTrainerId < offsets.length; nextTrainerId += 1) {
    const offset = offsets[nextTrainerId];
    const index = Math.floor(offset / 4);
    if (index >= 0 && index <= rows.length) return index;
  }
  return rows.length;
}

function bumpTestBattleTrainerTextOffsets(offsets: number[], insertionOffset: number, delta: number, insertedTrainerId: number): void {
  offsets.forEach((offset, index) => {
    if (index !== insertedTrainerId && offset >= insertionOffset) offsets[index] = Math.max(0, offset + delta);
  });
}

function renumberTestBattleTextBank(bank: Gen5TextEntry[]): void {
  bank.forEach((entry, index) => {
    entry[0] = `0_${index}`;
  });
}

function patchTestBattleOverworldNpc(romBytes: Uint8Array, project: ProjectState, config: TestBattleConfig, save: TestBattleSave, trainerId: number): TestBattleOverworldPatch {
  const rom = new NintendoDSRom(romBytes);
  const overworldsFileId = project.narcs.overworlds?.fileId ?? project.session.fileIds.overworlds ?? rom.fileId(config.paths.overworlds);
  const overworlds = new NARC(rom.files[overworldsFileId]);
  const overworldId = resolveOverworldIdForSaveZone(rom, project, config, save.zoneId);
  const target = overworlds.files[overworldId];
  if (!target) throw new Error(`Test Battle save zone ${save.zoneId} resolves to overworld ${overworldId}, but that overworld file does not exist.`);

  const template = findTrainerNpcTemplate(overworlds.files);
  const patched = appendTestBattleNpc(target, save, overworldId, template, trainerId);
  overworlds.files[overworldId] = patched.bytes;
  if (overworldId !== save.zoneId && overworlds.files[save.zoneId]) {
    overworlds.files[save.zoneId] = appendTestBattleNpc(overworlds.files[save.zoneId], save, save.zoneId, template, trainerId).bytes;
  }
  return {
    npc: patched.npc,
    romBytes: rom.save({
      files: new Map([[overworldsFileId, overworlds.save()]]),
      preserveOriginalLength: true,
    }),
  };
}

function appendTestBattleNpc(bytes: Uint8Array, save: TestBattleSave, overworldId: number, template: Uint8Array | undefined, trainerId: number): { bytes: Uint8Array; npc: Uint8Array } {
  const layout = readOverworldLayout(bytes);
  if (!layout) throw new Error(`Could not parse overworld ${overworldId} for Test Battle NPC insertion.`);
  if (layout.npcCount >= 0xff) throw new Error(`Overworld ${overworldId} already has the maximum supported NPC count.`);

  const npc = buildTestBattleNpc(bytes, layout, save, template, trainerId);
  const out = new Uint8Array(bytes.length + TEST_BATTLE_NPC_SIZE);
  out.set(bytes.subarray(0, layout.npcEnd), 0);
  out.set(npc, layout.npcEnd);
  out.set(bytes.subarray(layout.npcEnd), layout.npcEnd + TEST_BATTLE_NPC_SIZE);
  writeLe32(out, 0, readLe32(bytes, 0) + TEST_BATTLE_NPC_SIZE);
  out[5] = layout.npcCount + 1;
  return { bytes: out, npc };
}

export function resolveTestBattleOverworldIdForSaveZone(rom: NintendoDSRom | undefined, project: ProjectState, config: TestBattleConfig, zoneId: number): number {
  const fallback = config.fallbackOverworldId ?? zoneId;
  if (!rom && !project.narcs.headers) return fallback;

  const headersFileId = project.narcs.headers?.fileId ?? project.session.fileIds.headers ?? rom?.fileId(config.paths.headers);
  if (headersFileId === undefined) return fallback;
  const headerBytes = project.narcs.headers?.rawFiles[0] ?? (rom ? new NARC(rom.files[headersFileId]).files[0] : undefined);
  const format = project.formats.headers ?? getNarcFormats(config.baseRom).headers;
  if (!headerBytes || !format) return fallback;

  const rowLength = format.reduce((sum, [size]) => sum + size, 0);
  const mapIdOffset = fieldOffset(format, "map_id");
  if (mapIdOffset === undefined) return fallback;
  const offset = zoneId * rowLength + mapIdOffset;
  if (offset + 2 > headerBytes.length) return fallback;
  return readLe16(headerBytes, offset);
}

function resolveOverworldIdForSaveZone(rom: NintendoDSRom, project: ProjectState, config: TestBattleConfig, zoneId: number): number {
  return resolveTestBattleOverworldIdForSaveZone(rom, project, config, zoneId);
}

export function rawSaveBytesFromDesmumeDsv(saveBytes: Uint8Array): Uint8Array {
  if (!hasDesmumeDsvCookie(saveBytes)) return saveBytes;
  const footerOffset = indexOfBytes(saveBytes, asciiBytes(DESMUME_DSV_TEXT_FOOTER));
  return footerOffset >= 0 ? saveBytes.slice(0, footerOffset) : saveBytes;
}

export function testBattleOverworldYFromSaveGridY(gridY: number): number {
  return gridY * 0x10000;
}

function getTestBattleSaveLayout(baseRom: BaseRom): TestBattleSaveLayout {
  if (baseRom === "BW") {
    return {
      saveHalfOffset: TEST_BATTLE_BW_SAVE_HALF_OFFSET,
      checksumBlockOffset: TEST_BATTLE_BW_CHECKSUM_BLOCK_OFFSET,
      checksumBlockLength: TEST_BATTLE_BW_CHECKSUM_BLOCK_LENGTH,
      checksumBlockChecksumOffset: TEST_BATTLE_BW_CHECKSUM_BLOCK_CHECKSUM_OFFSET,
      eventworkBlockOffset: TEST_BATTLE_BW_EVENTWORK_BLOCK_OFFSET,
      eventworkBlockLength: TEST_BATTLE_BW_EVENTWORK_BLOCK_LENGTH,
      eventworkChecksumOffset: TEST_BATTLE_BW_EVENTWORK_CHECKSUM_OFFSET,
      miscBlockOffset: TEST_BATTLE_BW_MISC_BLOCK_OFFSET,
      miscBlockLength: TEST_BATTLE_BW_MISC_BLOCK_LENGTH,
      miscChecksumOffset: TEST_BATTLE_BW_MISC_CHECKSUM_OFFSET,
    };
  }
  return {
    saveHalfOffset: TEST_BATTLE_BW2_SAVE_HALF_OFFSET,
    checksumBlockOffset: TEST_BATTLE_BW2_CHECKSUM_BLOCK_OFFSET,
    checksumBlockLength: TEST_BATTLE_BW2_CHECKSUM_BLOCK_LENGTH,
    checksumBlockChecksumOffset: TEST_BATTLE_BW2_CHECKSUM_BLOCK_CHECKSUM_OFFSET,
    eventworkBlockOffset: TEST_BATTLE_BW2_EVENTWORK_BLOCK_OFFSET,
    eventworkBlockLength: TEST_BATTLE_BW2_EVENTWORK_BLOCK_LENGTH,
    eventworkChecksumOffset: TEST_BATTLE_BW2_EVENTWORK_CHECKSUM_OFFSET,
    miscBlockOffset: TEST_BATTLE_BW2_MISC_BLOCK_OFFSET,
    miscBlockLength: TEST_BATTLE_BW2_MISC_BLOCK_LENGTH,
    miscChecksumOffset: TEST_BATTLE_BW2_MISC_CHECKSUM_OFFSET,
  };
}

function saveUrlForTestBattleSaveKind(kind: TestBattleSaveKind): URL {
  if (kind === "bw") return BW_TEST_BATTLE_SAVE_URL;
  if (kind === "white2-upgrade") return WHITE2_UPGRADE_TEST_BATTLE_SAVE_URL;
  if (kind === "black2-upgrade") return BLACK2_UPGRADE_TEST_BATTLE_SAVE_URL;
  return TEST_BATTLE_SAVE_URL;
}

function pathForNarc(definitions: readonly NarcDefinition[], name: NarcName): string {
  const path = definitions.find((definition) => definition.name === name)?.path;
  if (!path) throw new Error(`Missing ${name} NARC path for test battles.`);
  return path;
}

function indexOfBytes(bytes: Uint8Array, pattern: Uint8Array): number {
  if (pattern.length === 0 || pattern.length > bytes.length) return -1;
  for (let offset = 0; offset <= bytes.length - pattern.length; offset += 1) {
    let found = true;
    for (let index = 0; index < pattern.length; index += 1) {
      if (bytes[offset + index] !== pattern[index]) {
        found = false;
        break;
      }
    }
    if (found) return offset;
  }
  return -1;
}

export function patchTestBattleSaveMmdl(saveBytes: Uint8Array, config: TestBattleConfig, save: TestBattleSave, npc: Uint8Array): Uint8Array {
  const out = saveBytes.slice();
  patchTestBattleSaveMmdlHalf(out, config.saveLayout, 0, save, npc);
  if (hasSaveHalf(out, config.saveLayout)) {
    patchTestBattleSaveMmdlHalf(out, config.saveLayout, config.saveLayout.saveHalfOffset, save, npc);
  }
  return out;
}

function patchTestBattleSaveMmdlHalf(out: Uint8Array, layout: TestBattleSaveLayout, halfOffset: number, save: TestBattleSave, npc: Uint8Array): void {
  const blockOffset = halfOffset + TEST_BATTLE_MMDL_BLOCK_OFFSET;
  const slotOffset = findMmdlSaveSlot(out, blockOffset, save.zoneId, npc[0], readLe16(npc, 10));
  if (slotOffset === undefined) throw new Error("The bundled test battle save has no reusable overworld actor save slot.");

  writeMmdlSavework(out, slotOffset, save, npc);
  refreshTestBattleSaveBlockChecksum(
    out,
    layout,
    halfOffset,
    TEST_BATTLE_MMDL_BLOCK_OFFSET,
    TEST_BATTLE_MMDL_BLOCK_LENGTH,
    TEST_BATTLE_MMDL_CHECKSUM_OFFSET,
    TEST_BATTLE_MMDL_CHECKSUM_INDEX,
  );
}

export function patchTestBattleSaveTrainerFlag(saveBytes: Uint8Array, config: TestBattleConfig, trainerId = TEST_BATTLE_BASE_TRAINER_ID): Uint8Array {
  return patchTestBattleSaveTrainerFlags(saveBytes, config, [trainerId]);
}

export function patchTestBattleSaveTrainerFlags(saveBytes: Uint8Array, config: TestBattleConfig, trainerIds: number[]): Uint8Array {
  const out = saveBytes.slice();
  const uniqueTrainerIds = [...new Set(trainerIds)];
  patchTestBattleSaveTrainerFlagsHalf(out, config.saveLayout, 0, uniqueTrainerIds);
  if (hasSaveHalf(out, config.saveLayout)) {
    patchTestBattleSaveTrainerFlagsHalf(out, config.saveLayout, config.saveLayout.saveHalfOffset, uniqueTrainerIds);
  }
  return out;
}

export function isTestBattleTrainerFlagSet(saveBytes: Uint8Array, config: TestBattleConfig, halfOffset = 0, trainerId = TEST_BATTLE_BASE_TRAINER_ID): boolean {
  const flag = testBattleTrainerFlagLocation(trainerId);
  return (saveBytes[halfOffset + config.saveLayout.eventworkBlockOffset + flag.byteOffset] & flag.mask) !== 0;
}

function patchTestBattleSaveTrainerFlagsHalf(out: Uint8Array, layout: TestBattleSaveLayout, halfOffset: number, trainerIds: number[]): void {
  for (const trainerId of trainerIds) {
    const flag = testBattleTrainerFlagLocation(trainerId);
    const flagOffset = halfOffset + layout.eventworkBlockOffset + flag.byteOffset;
    if (flagOffset >= out.length) throw new Error("The bundled test battle save is too small to contain trainer event flags.");
    out[flagOffset] &= ~flag.mask;
  }
  refreshTestBattleSaveBlockChecksum(
    out,
    layout,
    halfOffset,
    layout.eventworkBlockOffset,
    layout.eventworkBlockLength,
    layout.eventworkChecksumOffset,
    TEST_BATTLE_EVENTWORK_CHECKSUM_INDEX,
  );
}

export function patchTestBattleSaveBadges(saveBytes: Uint8Array, config: TestBattleConfig): Uint8Array {
  const out = saveBytes.slice();
  patchTestBattleSaveBadgesHalf(out, config.saveLayout, 0);
  if (hasSaveHalf(out, config.saveLayout)) {
    patchTestBattleSaveBadgesHalf(out, config.saveLayout, config.saveLayout.saveHalfOffset);
  }
  return out;
}

export function isTestBattleSaveAllBadgesSet(saveBytes: Uint8Array, config: TestBattleConfig, halfOffset = 0): boolean {
  return (readLe32(saveBytes, halfOffset + config.saveLayout.miscBlockOffset + 4) & TEST_BATTLE_ALL_BADGES_MASK) === TEST_BATTLE_ALL_BADGES_MASK;
}

/** Preserve other player options; browser tests enable animations by default. */
export function patchTestBattleSaveMoveAnimations(saveBytes: Uint8Array, config: TestBattleConfig, enabled = true): Uint8Array {
  const out = saveBytes.slice();
  patchTestBattleSaveMoveAnimationsHalf(out, config, 0, enabled);
  if (hasSaveHalf(out, config.saveLayout)) {
    patchTestBattleSaveMoveAnimationsHalf(out, config, config.saveLayout.saveHalfOffset, enabled);
  }
  return out;
}

export function isTestBattleSaveMoveAnimationsEnabled(saveBytes: Uint8Array, config: TestBattleConfig, halfOffset = 0): boolean {
  return (saveBytes[halfOffset + TEST_BATTLE_PLAYER_DATA_BLOCK_OFFSET] & TEST_BATTLE_MOVE_ANIMATIONS_OFF_MASK) === 0;
}

function patchTestBattleSaveMoveAnimationsHalf(out: Uint8Array, config: TestBattleConfig, halfOffset: number, enabled: boolean): void {
  const settingOffset = halfOffset + TEST_BATTLE_PLAYER_DATA_BLOCK_OFFSET;
  if (settingOffset >= out.length) throw new Error("The bundled test battle save is too small to contain player settings.");
  out[settingOffset] = (out[settingOffset] & ~TEST_BATTLE_MOVE_ANIMATIONS_OFF_MASK) | (enabled ? 0 : TEST_BATTLE_MOVE_ANIMATIONS_OFF_MASK);
  const isBw = config.baseRom === "BW";
  refreshTestBattleSaveBlockChecksum(
    out,
    config.saveLayout,
    halfOffset,
    TEST_BATTLE_PLAYER_DATA_BLOCK_OFFSET,
    isBw ? TEST_BATTLE_BW_PLAYER_DATA_BLOCK_LENGTH : TEST_BATTLE_BW2_PLAYER_DATA_BLOCK_LENGTH,
    isBw ? TEST_BATTLE_BW_PLAYER_DATA_CHECKSUM_OFFSET : TEST_BATTLE_BW2_PLAYER_DATA_CHECKSUM_OFFSET,
    TEST_BATTLE_PLAYER_DATA_CHECKSUM_INDEX,
  );
}

function patchTestBattleSaveBadgesHalf(out: Uint8Array, layout: TestBattleSaveLayout, halfOffset: number): void {
  const badgeOffset = halfOffset + layout.miscBlockOffset + 4;
  if (badgeOffset + 4 > out.length) throw new Error("The bundled test battle save is too small to contain badge flags.");
  writeLe32(out, badgeOffset, readLe32(out, badgeOffset) | TEST_BATTLE_ALL_BADGES_MASK);
  refreshTestBattleSaveBlockChecksum(
    out,
    layout,
    halfOffset,
    layout.miscBlockOffset,
    layout.miscBlockLength,
    layout.miscChecksumOffset,
    TEST_BATTLE_MISC_CHECKSUM_INDEX,
  );
}

function testBattleTrainerFlagLocation(trainerId: number): { byteOffset: number; mask: number } {
  const flag = TEST_BATTLE_TRAINER_FLAG_START + trainerId;
  return {
    byteOffset: TEST_BATTLE_EVENTWORK_WORK_BYTES + Math.floor(flag / 8),
    mask: 1 << (flag % 8),
  };
}

function findMmdlSaveSlot(bytes: Uint8Array, blockOffset: number, zoneId: number, npcUid: number, scriptId: number): number | undefined {
  let firstFree: number | undefined;
  let firstReusableInZone: number | undefined;
  for (let index = 0; index < TEST_BATTLE_MMDL_SAVEWORK_COUNT; index += 1) {
    const offset = blockOffset + index * TEST_BATTLE_MMDL_SAVEWORK_SIZE;
    const status = readLe32(bytes, offset);
    if ((status & 1) === 0) {
      firstFree ??= offset;
      continue;
    }
    const objId = bytes[offset + 8] ?? 0;
    if (objId === npcUid || readLe16(bytes, offset + 24) === scriptId) return offset;
    if (firstReusableInZone === undefined && objId !== 0xff && readLe16(bytes, offset + 16) === zoneId) firstReusableInZone = offset;
  }
  return firstReusableInZone ?? firstFree;
}

function writeMmdlSavework(out: Uint8Array, offset: number, save: TestBattleSave, npc: Uint8Array): void {
  out.fill(0, offset, offset + TEST_BATTLE_MMDL_SAVEWORK_SIZE);
  writeLe32(out, offset, 0x00000003);
  out[offset + 4] = 1;
  out[offset + 5] = 1;
  out[offset + 8] = npc[0];
  out[offset + 9] = readLe16(npc, 4) & 0xff;
  out[offset + 10] = readLe16(npc, 20) & 0xff;
  out[offset + 11] = readLe16(npc, 22) & 0xff;
  out[offset + 12] = TEST_BATTLE_DIRECTION_UP;
  out[offset + 13] = TEST_BATTLE_DIRECTION_UP;
  out[offset + 14] = TEST_BATTLE_DIRECTION_UP;
  writeLe16(out, offset + 16, save.zoneId);
  writeLe16(out, offset + 18, readLe16(npc, 2));
  writeLe16(out, offset + 20, readLe16(npc, 6));
  writeLe16(out, offset + 22, readLe16(npc, 8));
  writeLe16(out, offset + 24, readLe16(npc, 10));
  writeLe16(out, offset + 26, readLe16(npc, 14));
  writeLe16(out, offset + 28, readLe16(npc, 16));
  writeLe16(out, offset + 30, readLe16(npc, 18));
  writeLe16(out, offset + 32, save.gridX);
  writeLe16(out, offset + 34, save.gridY);
  writeLe16(out, offset + 36, clampU16(save.gridZ + 1));
  writeLe16(out, offset + 38, save.gridX);
  writeLe16(out, offset + 40, save.gridY);
  writeLe16(out, offset + 42, clampU16(save.gridZ + 1));
  writeLe32(out, offset + 44, save.gridY * 0x10000 + 0x0f);
}

function hasSaveHalf(saveBytes: Uint8Array, layout: TestBattleSaveLayout): boolean {
  return saveBytes.length >= layout.saveHalfOffset + layout.checksumBlockOffset + layout.checksumBlockLength;
}

export function refreshTestBattleSaveBlockChecksum(
  out: Uint8Array,
  layout: TestBattleSaveLayout,
  halfOffset: number,
  blockOffset: number,
  blockLength: number,
  checksumOffset: number | undefined,
  checksumIndex: number,
): void {
  const checksum = crc16Ccitt(out.subarray(halfOffset + blockOffset, halfOffset + blockOffset + blockLength));
  if (checksumOffset !== undefined) writeLe16(out, halfOffset + checksumOffset, checksum);
  writeLe16(out, halfOffset + layout.checksumBlockOffset + checksumIndex * 2, checksum);
  refreshTestBattleChecksumBlock(out, layout, halfOffset);
}

function refreshTestBattleChecksumBlock(out: Uint8Array, layout: TestBattleSaveLayout, halfOffset: number): void {
  if (layout.checksumBlockChecksumOffset === undefined) return;
  refreshBlockChecksum(out, halfOffset + layout.checksumBlockOffset, layout.checksumBlockLength, halfOffset + layout.checksumBlockChecksumOffset);
}

function refreshBlockChecksum(out: Uint8Array, blockOffset: number, blockLength: number, checksumOffset: number): void {
  const checksum = crc16Ccitt(out.subarray(blockOffset, blockOffset + blockLength));
  writeLe16(out, checksumOffset, checksum);
}

function buildTestBattleNpc(bytes: Uint8Array, layout: OverworldLayout, save: TestBattleSave, template: Uint8Array | undefined, trainerId: number): Uint8Array {
  const npc = template?.slice(0, TEST_BATTLE_NPC_SIZE) ?? new Uint8Array(TEST_BATTLE_NPC_SIZE);
  const fallbackSprite = readFirstNpcSprite(bytes, layout) ?? 1;
  writeLe16(npc, 0, nextOverworldNpcUid(bytes, layout));
  if (readLe16(npc, 2) === 0) writeLe16(npc, 2, fallbackSprite);
  writeLe16(npc, 4, 0);
  writeLe16(npc, 6, TEST_BATTLE_EV_TYPE_TRAINER);
  writeLe16(npc, 8, 0);
  writeLe16(npc, 10, testBattleScriptIdForTrainer(trainerId));
  writeLe16(npc, 12, TEST_BATTLE_DIRECTION_UP);
  writeLe16(npc, 14, TEST_BATTLE_EYE_RANGE);
  writeLe16(npc, 20, 0);
  writeLe16(npc, 22, 0);
  writeLe16(npc, 24, 0);
  writeLe16(npc, 26, 0);
  writeLe16(npc, 28, save.gridX);
  writeLe16(npc, 30, clampU16(save.gridZ + 1));
  writeLe32(npc, 32, testBattleOverworldYFromSaveGridY(save.gridY));
  return npc;
}

export function testBattleScriptIdForTrainer(trainerId: number): number {
  return TEST_BATTLE_TRAINER_SCRIPT_OFFSET + trainerId;
}

function findTrainerNpcTemplate(files: Uint8Array[]): Uint8Array | undefined {
  for (const bytes of files) {
    const layout = readOverworldLayout(bytes);
    if (!layout) continue;
    for (let index = 0; index < layout.npcCount; index += 1) {
      const offset = layout.npcOffset + index * TEST_BATTLE_NPC_SIZE;
      const eventType = readLe16(bytes, offset + 6);
      const scriptId = readLe16(bytes, offset + 10);
      const sight = readLe16(bytes, offset + 14);
      if (scriptId >= 3000 && scriptId < 4000 && sight > 0 && eventType > 0) {
        return bytes.slice(offset, offset + TEST_BATTLE_NPC_SIZE);
      }
    }
  }
  return undefined;
}

function readOverworldLayout(bytes: Uint8Array): OverworldLayout | undefined {
  if (bytes.length < TEST_BATTLE_HEADER_SIZE) return undefined;
  const furnitureCount = bytes[4] ?? 0;
  const npcCount = bytes[5] ?? 0;
  const warpCount = bytes[6] ?? 0;
  const triggerCount = bytes[7] ?? 0;
  const furnitureSize = 20;
  const warpSize = 20;
  const triggerSize = 22;
  const npcOffset = TEST_BATTLE_HEADER_SIZE + furnitureCount * furnitureSize;
  const npcEnd = npcOffset + npcCount * TEST_BATTLE_NPC_SIZE;
  const payloadEnd = npcEnd + warpCount * warpSize + triggerCount * triggerSize;
  if (payloadEnd > bytes.length) return undefined;
  return { furnitureCount, npcCount, warpCount, triggerCount, npcOffset, npcEnd, payloadEnd };
}

function nextOverworldNpcUid(bytes: Uint8Array, layout: OverworldLayout): number {
  let max = 0;
  for (let index = 0; index < layout.npcCount; index += 1) {
    max = Math.max(max, readLe16(bytes, layout.npcOffset + index * TEST_BATTLE_NPC_SIZE));
  }
  return Math.min(max + 1, 0xffff);
}

function readFirstNpcSprite(bytes: Uint8Array, layout: OverworldLayout): number | undefined {
  if (layout.npcCount === 0) return undefined;
  const sprite = readLe16(bytes, layout.npcOffset + 2);
  return sprite > 0 ? sprite : undefined;
}

function readTestBattleSavePosition(saveBytes: Uint8Array): Omit<TestBattleSave, "rawSaveBytes"> {
  if (saveBytes.length < TEST_BATTLE_SAVE_POSITION_BLOCK + 0x90) {
    throw new Error("Bundled test battle save is too small to contain a BW/BW2 trainer position block.");
  }
  return {
    zoneId: readLe32(saveBytes, TEST_BATTLE_SAVE_POSITION_BLOCK + 0x80),
    gridX: readLe16(saveBytes, TEST_BATTLE_SAVE_POSITION_BLOCK + 0x86),
    gridY: readLe16(saveBytes, TEST_BATTLE_SAVE_POSITION_BLOCK + 0x8a),
    gridZ: readLe16(saveBytes, TEST_BATTLE_SAVE_POSITION_BLOCK + 0x8e),
  };
}

function fieldOffset(format: Array<[number, string]>, field: string): number | undefined {
  let offset = 0;
  for (const [size, name] of format) {
    if (name === field) return offset;
    offset += size;
  }
  return undefined;
}

export function toDesmumeDsv(saveBytes: Uint8Array): Uint8Array {
  if (hasDesmumeDsvCookie(saveBytes)) return saveBytes;

  const paddedSize = desmumePaddedSaveSize(saveBytes.length);
  const backupType = desmumeBackupType(paddedSize);
  const textFooter = asciiBytes(DESMUME_DSV_TEXT_FOOTER);
  const cookie = asciiBytes(DESMUME_DSV_COOKIE);
  const out = new Uint8Array(paddedSize + textFooter.length + 40);
  out.fill(0xff, saveBytes.length, paddedSize);
  out.set(saveBytes);
  let offset = paddedSize;
  out.set(textFooter, offset);
  offset += textFooter.length;
  writeLe32(out, offset, saveBytes.length);
  writeLe32(out, offset + 4, paddedSize);
  writeLe32(out, offset + 8, backupType);
  writeLe32(out, offset + 12, DESMUME_DSV_FLASH_ADDR_SIZE);
  writeLe32(out, offset + 16, paddedSize);
  writeLe32(out, offset + 20, DESMUME_DSV_VERSION);
  out.set(cookie, offset + 24);
  return out;
}

function hasDesmumeDsvCookie(bytes: Uint8Array): boolean {
  const cookie = asciiBytes(DESMUME_DSV_COOKIE);
  if (bytes.length < cookie.length) return false;
  const offset = bytes.length - cookie.length;
  for (let index = 0; index < cookie.length; index += 1) {
    if (bytes[offset + index] !== cookie[index]) return false;
  }
  return true;
}

function desmumePaddedSaveSize(size: number): number {
  return DESMUME_SAVE_TYPES.find((candidate) => size <= candidate) ?? size;
}

function desmumeBackupType(size: number): number {
  const index = DESMUME_SAVE_TYPES.findIndex((candidate) => candidate === size);
  return index >= 0 ? index + 1 : 0;
}

function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) out[index] = text.charCodeAt(index) & 0xff;
  return out;
}

function writeLe32(out: Uint8Array, offset: number, value: number): void {
  out[offset] = value & 0xff;
  out[offset + 1] = (value >>> 8) & 0xff;
  out[offset + 2] = (value >>> 16) & 0xff;
  out[offset + 3] = (value >>> 24) & 0xff;
}

function readLe16(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function writeLe16(out: Uint8Array, offset: number, value: number): void {
  out[offset] = value & 0xff;
  out[offset + 1] = (value >>> 8) & 0xff;
}

function readLe32(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

function clampU16(value: number): number {
  return Math.max(0, Math.min(0xffff, value));
}

function crc16Ccitt(data: Uint8Array): number {
  let crc = 0xffff;
  for (const byte of data) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0 ? (crc << 1) ^ 0x1021 : crc << 1;
      crc &= 0xffff;
    }
  }
  return crc;
}
