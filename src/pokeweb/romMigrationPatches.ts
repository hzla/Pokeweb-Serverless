import { pwtPatchKeys, pwtPatches, pwtPatchStatus, installPwtPatch } from "./pwtExpansion";
import { NintendoDSRom } from "../nds/rom";
import { sha256Hex } from "../nds/sha256";
import { applyAbilityStorageFix, getAbilityStorageFixStatus } from "./abilityStorageFixModel";
import { getAutoHmFieldUsageStatus, installAutoHmFieldUsage } from "./autoHmFieldUsageModel";
import { getAutorunStatus, installAutorun } from "./autorunModel";
import { installCodeInjectionPatch } from "./codeInjectionInstall";
import { applyChallengeModeStatsFix, getChallengeModeStatsStatus } from "./challengeModeStatsModel";
import { applyEarlyChallengeMode, getEarlyChallengeModeStatus } from "./earlyChallengeModeModel";
import { addRomFile, getRomFileBytes } from "./fileSystemModel";
import { getForgettableHmsPmcStatus, installForgettableHmsPmc } from "./forgettableHmsRuntime";
import { getInstalledInfiniteCandyItemId, installInfiniteCandy } from "./infiniteCandyModel";
import { getIntroSkipStatus, installIntroSkip } from "./introSkipModel";
import { getLearnsetViewerStatus, installLearnsetViewer, learnsetViewerPaths } from "./learnsetViewerModel";
import { getLevelCapsStatus, installLevelCaps } from "./levelCapsModel";
import { optionRowsDllPath } from "./optionRowsModel";
import { getPmcInstallStatus, installBundledPmc, PMC_OVERLAY_ID_PATH, PMC_PATCHES_KEEP_PATH, PMC_SYMBOL_PATH } from "./pmcModel";
import type { ProjectState } from "./projectStore";
import { getPwtAbilityStatus, installPwtAbilitySelection } from "./pwtAbilityRuntime";
import { getPwtSixPokemonStatus, installPwtSixPokemon } from "./pwtSixPokemonRuntime";
import { getQuickPokeBallStatus, installQuickPokeBall } from "./quickPokeBallModel";
import { detectForgettableHmPatch, makeHmsForgettable } from "./romPatchModel";
import { getRotationBattleAiStatus, stageRotationBattleAi } from "./rotationBattleAiModel";
import { getSeasonPolicyStatus, setSeasonPolicy } from "./seasonPolicyModel";
import { getShinyOddsStatus, stageShinyOdds } from "./shinyOddsModel";
import { getSummaryStatViewerStatus, installSummaryStatViewer } from "./summaryStatViewerModel";
import { getTagBattleStabilizationStatus, installTagBattleStabilization } from "./tagBattleStabilizationModel";
import {
  getTrainerCustomizationStatus, hydrateTrainerCustomizationSources, installTrainerCustomization,
} from "./trainerCustomizationModel";
import { readFieldRecipes } from "./fieldRecipeModel";
import {
  getTrainerFieldConditionsStatus, installTrainerFieldConditions, TRAINER_FIELD_CONDITIONS_PATH, trainerCustomFieldReferences,
} from "./trainerFieldConditionsModel";
import { TRAINER_MOVE_POOLS_PATH } from "./trainerMovePools";
import { TRAINER_NICKNAMES_PATH } from "./trainerNicknames";
import { TRAINER_POOLS_PATH } from "./trainerPartyPools";
import { TRAINER_ROSTERS_PATH } from "./trainerRosterModel";
import { getTrainerLevelCapsStatus, installTrainerLevelCaps, TRAINER_LEVEL_CAPS_PATH } from "./trainerLevelCapsModel";
import type { MigrationRow } from "./romMigration";

export type MigrationPatch = {
  name: string;
  paths: string[];
  files: Map<string, Uint8Array>;
  install: (project: ProjectState) => unknown | Promise<unknown>;
  beforeFiles?: boolean;
};

export function inspectMigrationPatches(project: ProjectState, rows: MigrationRow[]): MigrationPatch[] {
  const patches: MigrationPatch[] = [];
  const version = project.session.baseVersion;
  if (version !== "B" && version !== "W" && version !== "B2" && version !== "W2") return patches;
  const bytes = project.originalRomBytes;
  if (!bytes) return patches;
  const rom = new NintendoDSRom(bytes, { fileData: "view" });
  const add = (name: string, paths: Array<string | undefined>, install: MigrationPatch["install"], options: { dataPaths?: readonly string[]; beforeFiles?: boolean } = {}) => {
    const files = new Map<string, Uint8Array>();
    for (const path of options.dataPaths ?? []) {
      const id = rom.filenames.idOf(path);
      if (id !== undefined && rom.files[id]?.length) files.set(path, rom.files[id].slice());
    }
    patches.push({ name, paths: [...paths.flatMap((path) => path ? [path.toLowerCase()] : []), ...files.keys()], files, install, beforeFiles: options.beforeFiles });
    rows.push({ path: name, status: "ready", detail: "Reinstall using the destination game's patch." });
  };
  if (getPmcInstallStatus(project).installed) {
    add("PMC", [PMC_OVERLAY_ID_PATH, PMC_PATCHES_KEEP_PATH, PMC_SYMBOL_PATH], async (target) => {
      if (!getPmcInstallStatus(target).installed) await installBundledPmc(target);
    });
  }
  const intro = getIntroSkipStatus(project);
  if (intro.installed) add("Skip Intro", [intro.dllPath], installIntroSkip);
  const autorun = getAutorunStatus(project);
  if (autorun.installed) add("Autorun", [autorun.dllPath, ...(autorun.sharedWithFollowing ? [] : [optionRowsDllPath(version)])], installAutorun);
  const hm = getForgettableHmsPmcStatus(project);
  if (hm === "patched" || hm === "legacy") add("Forgettable HMs", [`patches/ForgettableHMs${version}.dll`], installForgettableHmsPmc);
  else if (detectForgettableHmPatch(project) === "patched") add("Forgettable HMs", [], makeHmsForgettable);
  if (getAutoHmFieldUsageStatus(project).installed) add("Automatic Field Moves", [`patches/AutoHmFieldUsage${version}.dll`], installAutoHmFieldUsage);
  if (getAbilityStorageFixStatus(project).state === "installed") add("Ability Storage Fix", [], applyAbilityStorageFix);
  if (getChallengeModeStatsStatus(project).state === "installed") add("Challenge Mode Stat Fix", [], applyChallengeModeStatsFix);
  if (getEarlyChallengeModeStatus(project).state === "installed") add("Early Challenge Mode", [], applyEarlyChallengeMode);
  const { policy } = getSeasonPolicyStatus(project);
  if (policy && policy !== "original") add("Season Settings", [], (target) => {
    const current = getSeasonPolicyStatus(target).policy;
    if (current && current !== "original" && current !== policy) throw new Error("The destination already uses a different season setting.");
    return setSeasonPolicy(target, policy);
  });
  const ball = getQuickPokeBallStatus(project);
  if (ball.installed) add("Quick Poké Ball", [ball.dllPath, ball.sessionPath], installQuickPokeBall);
  const viewer = getSummaryStatViewerStatus(project);
  if (viewer.installed) add("Summary IV/EV Viewer", [viewer.dllPath], (target) => {
    const current = getSummaryStatViewerStatus(target);
    if (!current.installed) return installSummaryStatViewer(target, viewer.options);
    if (current.options.includeEvs !== viewer.options.includeEvs) throw new Error("The destination uses a different viewer layout.");
  });
  const learnset = getLearnsetViewerStatus(project);
  if (learnset.installed && learnset.compatible) add("Learnset Viewer", learnsetViewerPaths(version), (target) => {
    const current = getLearnsetViewerStatus(target);
    if (!current.installed) return installLearnsetViewer(target, { upperLayout: learnset.upperLayout });
    if (current.upperLayout !== learnset.upperLayout) throw new Error("The destination uses a different Learnset Viewer layout.");
  });
  const { rolls } = getShinyOddsStatus(project);
  if (rolls !== undefined && rolls > 1) add("Shiny Odds", [`patches/ShinyOdds${version}.dll`], (target) => {
    const current = getShinyOddsStatus(target).rolls;
    if (current !== undefined && current > 1 && current !== rolls) throw new Error("The destination already uses different shiny odds.");
    return installCodeInjectionPatch(target, (staged) => stageShinyOdds(staged, rolls));
  });
  const tag = getTagBattleStabilizationStatus(project);
  if (tag.installed && tag.compatible) add("Tag Battle Stabilization", [tag.dllPath], installTagBattleStabilization);
  const rotation = getRotationBattleAiStatus(project);
  if (rotation.installed && rotation.compatible) add("Rotation Battle AI", [rotation.path], (target) => {
    return installCodeInjectionPatch(target, stageRotationBattleAi);
  });
  if (getPwtAbilityStatus(project) === "installed") {
    // The installer checks the destination's reserved bits before we import the edited PWT sets.
    add("PWT Ability Selection", [`patches/PwtAbilitySelection${version}.dll`], installPwtAbilitySelection, { beforeFiles: true });
  }
  for (const key of pwtPatchKeys) {
    if (pwtPatchStatus(project, key) === "installed") {
      add(pwtPatches[key].name, [`patches/${key}${version}.dll`], target => installPwtPatch(target, key, project.codeInjection?.pwtQuotas));
    }
  }
  if (getPwtSixPokemonStatus(project) === "installed") {
    add("Six-Pokémon PWT", [`patches/PwtSixPokemon${version}.dll`], installPwtSixPokemon);
  }

  const candy = getInstalledInfiniteCandyItemId(project);
  if (candy !== undefined) add("Infinite Candy", [`patches/InfiniteCandy${version}.dll`], (target) => {
    const current = getInstalledInfiniteCandyItemId(target);
    if (current === undefined) return installInfiniteCandy(target, candy);
    if (current !== candy) throw new Error("The destination uses a different item ID.");
  });
  const levelCaps = getLevelCapsStatus(project);
  if (levelCaps.installed && levelCaps.compatible) add("Hard Level Caps", [`patches/HardLevelCaps${version}.dll`], (target) => {
    if (levelCaps.candyItemId !== undefined && getInstalledInfiniteCandyItemId(target) !== levelCaps.candyItemId)
      throw new Error("The required Infinite Candy item could not be matched.");
    return installLevelCaps(target);
  });

  hydrateTrainerCustomizationSources(project, rom);
  const customization = getTrainerCustomizationStatus(project);
  if (customization === "installed" || customization === "upgrade") {
    add("Trainer Customization", [`patches/TrainerNature${version}.dll`], installTrainerCustomization, { dataPaths: [
      "battle/trainer-customization.bin", TRAINER_ROSTERS_PATH, "battle/trainer-roster-rules.bin",
      TRAINER_MOVE_POOLS_PATH, TRAINER_NICKNAMES_PATH, TRAINER_POOLS_PATH,
    ] });
  }
  const fields = getTrainerFieldConditionsStatus(project);
  if (fields.installed && fields.compatible) {
    const customIds = [...trainerCustomFieldReferences(project).keys()];
    add("Trainer Field Conditions", [`patches/TrainerFieldConditions${version}.dll`], target => {
      if (customIds.length) {
        const sourceFields = readFieldRecipes(project);
        const targetFields = readFieldRecipes(target);
        for (const id of customIds) {
          const source = sourceFields.find(field => field.id === id);
          const destination = targetFields.find(field => field.id === id);
          if (!source || JSON.stringify(source) !== JSON.stringify(destination))
            throw new Error(`The destination needs the matching custom field ${source?.name ?? `#${id}`} before importing trainer settings.`);
        }
      }
      return installTrainerFieldConditions(target);
    }, { dataPaths: [TRAINER_FIELD_CONDITIONS_PATH] });
  }
  const trainerCaps = getTrainerLevelCapsStatus(project);
  if (trainerCaps.installed && trainerCaps.compatible) {
    add("Trainer Level Caps", [`patches/TrainerLevelCaps${version}.dll`], installTrainerLevelCaps, { dataPaths: [TRAINER_LEVEL_CAPS_PATH] });
  }
  return patches;
}

export async function applyMigrationPatches(project: ProjectState, patches: MigrationPatch[], preview: MigrationRow[]): Promise<MigrationRow[]> {
  const rom = new NintendoDSRom(project.originalRomBytes!, { fileData: "view" });
  const rows = preview.map((row) => ({ ...row }));
  for (const patch of patches) {
    try {
      for (const [path, bytes] of patch.files) {
        const id = rom.filenames.idOf(path);
        if (id !== undefined && sha256Hex(getRomFileBytes(project, rom, id)) !== sha256Hex(bytes)) {
          throw new Error(`The destination has different settings in ${path}.`);
        }
      }
      await patch.install(project);
      for (const [path, bytes] of patch.files) {
        if (rom.filenames.idOf(path) === undefined) addRomFile(project, path, bytes);
      }
    } catch (error) {
      throw new Error(`${patch.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
    const row = rows.find((item) => item.path === patch.name)!;
    row.detail = "Installed for the destination game.";
  }
  return rows;
}
