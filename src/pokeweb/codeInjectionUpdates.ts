import { NintendoDSRom } from "../nds/rom";
import { ABILITY_EFFECTS_DLL_PATH, CURRENT_ABILITY_RUNTIME_VERSION, inspectAbilityEffects, upgradeAbilityRuntime } from "./abilityEffectsModel";
import { detectAnimStreamsCompatibility } from "./animStreamsModel";
import { getAutoHmFieldUsageStatus, installAutoHmFieldUsage } from "./autoHmFieldUsageModel";
import { AUTORUN_REPEL_CONFLICT, getAutorunStatus, hasLegacyAutorunConfig, installAutorun } from "./autorunModel";
import { getBattleLogInstallStatus, hasBattleCountersRuntime, installBattleLog, itemExpansionBattleLogConflict } from "./battleLogModel";
import { getBattleTypeHudStatus, getMoveEffectivenessStatus, installBattleTypeHud, installMoveEffectiveness } from "./battleTypeHudModel";
import { materializeCGearButtonSource } from "./cgearButtonsModel";
import { disableCGearQuickActions, inspectCGearMartUpdate, getCGearQuickActionsStatus, installCGearQuickActions } from "./cgearQuickActionsModel";
import { loadCodeInjectionNarcs, stageCodeInjectionBatch } from "./codeInjectionInstall";
import { frostbiteSnowStatus, installFrostbiteSnowPatch } from "./frostbiteSnowModel";
import { getInfiniteCandyStatus, installInfiniteCandy } from "./infiniteCandyModel";
import { getIntroSkipStatus, installIntroSkip } from "./introSkipModel";
import { getItemExpansionStatus, stageItemExpansion } from "./itemExpansionModel";
import { getLearnsetViewerStatus, installLearnsetViewer } from "./learnsetViewerModel";
import { getLevelCapsStatus, installLevelCaps } from "./levelCapsModel";
import { canUseMegaEvolutionInstaller, getMegaEvolutionStatus, stageMegaEvolution } from "./megaEvolutionModel";
import { getMenuEvolutionInstallStatus, installMenuEvolution } from "./menuEvolutionModel";
import { inspectMoveEffects, MOVE_EFFECTS_DLL_PATH, upgradeMoveRuntime } from "./moveEffectsModel";
import { disableNuzlockeEncounters, getNuzlockeEncountersStatus, installNuzlockeEncounters } from "./nuzlockeEncountersModel";
import { disablePartyQuickActions, getPartyQuickActionsStatus, installPartyQuickActions } from "./partyQuickActionsModel";
import { PMC_WORK_HEAP_KIB } from "./pmcHeapRuntime";
import { getBundledBgmUpdateStatus, getFiveBoxPmcStatus, getPmcInstallStatus, getPmcUpdateConfirmationMessage, installBundledBgmToggleDll, installBundledPmc, listCodeInjectionDlls } from "./pmcModel";
import { disablePokenav, getPokenavStatus, stagePokenavRuntime } from "./pokenavModel";
import { getPortaPcStatus, installPortaPc } from "./portaPcModel";
import type { ProjectState } from "./projectStore";
import { getPwanRuntimeStatus, installPwanRuntime } from "./pwanAnimationModel";
import { pwanCompatibilityFailureSummary } from "./pwanCompatibilityModel";
import { getQuickPokeBallStatus, installQuickPokeBall } from "./quickPokeBallModel";
import { getSummaryStatViewerStatus, installSummaryStatViewer } from "./summaryStatViewerModel";
import { getTrainerCustomizationStatus, hydrateTrainerCustomizationSources, installTrainerCustomization } from "./trainerCustomizationModel";
import { getTrainerFieldConditionsStatus, installTrainerFieldConditions } from "./trainerFieldConditionsModel";
import { getTrainingItemsStatus, stageTrainingItems, trainingItemsCounterConflict } from "./trainingItemsModel";

type Inspection = { blocker?: string; requires?: readonly string[]; detail?: string };
type Update = {
  id: string;
  title: string;
  inspect: (project: ProjectState) => Inspection | undefined;
  apply: (project: ProjectState) => unknown | Promise<unknown>;
};
export type CodeInjectionUpdate = Inspection & { id: string; title: string };

function patchUpdate<S extends { installed: boolean; updateAvailable?: boolean; compatible?: boolean; message?: string }>(
  id: string,
  title: string,
  status: (project: ProjectState) => S,
  apply: (project: ProjectState, status: S) => unknown | Promise<unknown>,
  inspect?: (project: ProjectState, status: S, blocker?: string) => Inspection,
): Update {
  return {
    id, title,
    inspect(project) {
      const state = status(project);
      if (!state.installed || !state.updateAvailable) return;
      const blocker = state.compatible === false ? state.message || "This ROM is incompatible with the bundled update." : undefined;
      return inspect?.(project, state, blocker) ?? { blocker };
    },
    apply: project => apply(project, status(project)),
  };
}

const BUNDLED_PMC_VERSION = /^13\.2\.4(?:-bw1|-w2i|-heap200(?:-bw1)?|-w2i-heap200|-heap220(?:-bw1)?)?$/u;

/** Whether the installed PMC is the one Pokeweb ships, so installing it again changes nothing. */
export function isPmcCurrent(project: ProjectState): boolean {
  const status = getPmcInstallStatus(project);
  return status.installed && BUNDLED_PMC_VERSION.test(status.version ?? "") && !pmcUpdate(project);
}

function pmcUpdate(project: ProjectState): Inspection | undefined {
  const status = getPmcInstallStatus(project);
  if (!status.installed || !status.version) return;
  const version = /^13\.(\d+)\.(\d+)(?:-|$)/u.exec(status.version);
  const bundled = BUNDLED_PMC_VERSION.test(status.version);
  const legacyFiveBox = getFiveBoxPmcStatus(project).legacy;
  const older = version && (+version[1] < 2 || (+version[1] === 2 && +version[2] < 4));
  const workHeap = project.codeInjection?.pmc?.workHeapKiB ?? 4;
  if (!legacyFiveBox && !older && !(bundled && workHeap < PMC_WORK_HEAP_KIB)) return;
  if (getPmcUpdateConfirmationMessage(project, project.originalRomBytes!)) {
    return { blocker: "Review the external PMC layout and replacement details on the PMC patch card." };
  }
  return { detail: `Bundled loader with ${PMC_WORK_HEAP_KIB} KiB of bookkeeping space` };
}

async function updateCGearSettings(project: ProjectState, apply: () => Promise<unknown>): Promise<void> {
  const status = getCGearQuickActionsStatus(project);
  const disabled = status.installed && !status.enabled;
  const pokenav = project.session.baseRom === "BW2" ? getPokenavStatus(project) : undefined;
  const state = project.cgearButtons;
  const draft = state?.document;
  if (state?.applied) state.document = structuredClone(state.applied);
  await apply();
  if (disabled && getCGearQuickActionsStatus(project).enabled) disableCGearQuickActions(project);
  if (pokenav?.installed && !pokenav.enabled && getPokenavStatus(project).enabled) await disablePokenav(project);
  const updated = project.cgearButtons;
  if (draft && updated) {
    updated.document = draft;
    materializeCGearButtonSource(project, new NintendoDSRom(project.originalRomBytes!, { fileData: "view" }));
  }
}

function cgearMartUpdate(project: ProjectState): Inspection {
  const { blocker, compactedMarts } = inspectCGearMartUpdate(project);
  return { blocker, detail: compactedMarts
    ? `Packs stocked items in ${compactedMarts} Pokémart ${compactedMarts === 1 ? "inventory" : "inventories"}`
    : undefined };
}

function battleCountersDependency(project: ProjectState): Inspection {
  const rom = new NintendoDSRom(project.originalRomBytes!, { fileData: "view" });
  const conflict = !hasBattleCountersRuntime(project, rom) && trainingItemsCounterConflict(project, rom);
  return conflict ? { blocker: conflict, requires: ["training-items"] } : {};
}

// This is also the displayed order. Training Items v2 must release the counter
// byte before Battle Log can install Battle Counters. Item Expansion in turn
// needs the current logger and shop handlers. Update shared viewers before use.
const updates: readonly Update[] = [
  { id: "pmc", title: "PMC", inspect: pmcUpdate, apply: installBundledPmc },
  patchUpdate("autorun", "Autorun", getAutorunStatus, project => installAutorun(project)),
  { id: "training-items", title: "Training Items",
    inspect: project => getTrainingItemsStatus(project) === "update" ? {} : undefined,
    apply: stageTrainingItems },
  patchUpdate("battle-log", "Trainer Battle Log", getBattleLogInstallStatus, async project => {
    const refreshMenu = getMenuEvolutionInstallStatus(project).installed;
    await installBattleLog(project);
    if (refreshMenu) await installMenuEvolution(project);
  }, (project, status, blocker) => {
    const menu = getMenuEvolutionInstallStatus(project);
    const compatibilityBlocker = blocker ?? (menu.installed && !menu.compatible ? menu.message : undefined);
    return {
      ...(compatibilityBlocker ? { blocker: compatibilityBlocker } : battleCountersDependency(project)),
      detail: [status.runtimeVersion && `v${status.runtimeVersion} → v${status.bundledRuntimeVersion}`,
        menu.installed && "Refreshes the installed Enhanced Party Menu"].filter(Boolean).join(" · "),
    };
  }),
  patchUpdate("menu-evolution", "Enhanced Party Menu", getMenuEvolutionInstallStatus, installMenuEvolution,
    (project, _status, blocker) => {
      const log = getBattleLogInstallStatus(project);
      if (blocker || !log.compatible) return { blocker: blocker ?? log.message };
      if (log.updateAvailable) return { blocker: "Update Trainer Battle Log before updating the Enhanced Party Menu.", requires: ["battle-log"] };
      if (log.upToDate) return {};
      return { ...battleCountersDependency(project), detail: "Installs the required Trainer Battle Log" };
    }),
  { id: "bgm", title: "Background Music Toggle",
    inspect(project) {
      const status = getBundledBgmUpdateStatus(project);
      if (status) return { blocker: status.blocker, detail: `v${status.version} → v${status.targetVersion}` };
    },
    apply: project => installBundledBgmToggleDll(project, { preserveShortcut: true }) },
  patchUpdate("cgear", "C-Gear Quick Actions", getCGearQuickActionsStatus,
    project => updateCGearSettings(project, () => installCGearQuickActions(project)),
    (project, status, blocker) => {
      const mart = blocker ? { blocker } : cgearMartUpdate(project);
      const version = status.runtimeVersion ? `Update to v${status.runtimeVersion}` : undefined;
      const detail = [version, mart.detail].filter(Boolean).join(" · ");
      if (mart.blocker) return { blocker: mart.blocker, detail };
      const requires: string[] = [];
      const legacyAutorun = status.romProfile === "retail"
        && hasLegacyAutorunConfig(project, new NintendoDSRom(project.originalRomBytes!, { fileData: "view" }));
      if (legacyAutorun) requires.push("autorun");
      const bgm = project.session.baseRom === "BW2" ? getBundledBgmUpdateStatus(project) : undefined;
      if (bgm) requires.push("bgm");
      return { blocker: legacyAutorun ? AUTORUN_REPEL_CONFLICT : bgm?.blocker, requires, detail };
    }),
  patchUpdate("item-expansion", "Item Expansion", getItemExpansionStatus, stageItemExpansion,
    (project, _status, blocker) => {
      if (!blocker?.startsWith("Update ")) return { blocker };
      const requires = [];
      if (blocker.startsWith("Update C-Gear Quick Actions")) requires.push("cgear");
      if (itemExpansionBattleLogConflict(project)) requires.push("battle-log");
      return { blocker, requires };
    }),
  patchUpdate("learnset", "Party Menu Learnset/Dex Viewer", getLearnsetViewerStatus, project => installLearnsetViewer(project)),
  patchUpdate("pokenav", "Pokenav", getPokenavStatus, async (project, status) => {
    await stagePokenavRuntime(project);
    if (!status.enabled) await disablePokenav(project);
  }, (project, _status, blocker) => {
    const quick = getCGearQuickActionsStatus(project);
    if (!quick.compatible || blocker) return { blocker: quick.compatible ? blocker : quick.message };
    const detail = "Refreshes the shared viewer runtime";
    return quick.updateAvailable
      ? { blocker: "Update C-Gear Quick Actions before updating Pokenav.", requires: ["cgear"], detail }
      : { detail };
  }),
  patchUpdate("nuzlocke", "Nuzlocke Style Encounters", getNuzlockeEncountersStatus, async (project, status) => {
    await updateCGearSettings(project, () => installNuzlockeEncounters(project, { allowExhausted: status.allowExhausted }));
    if (!status.enabled) await disableNuzlockeEncounters(project);
  }, (project, _status, blocker) => {
    if (blocker || !getPokenavStatus(project).installed) return { blocker };
    const quick = getCGearQuickActionsStatus(project);
    const mart = cgearMartUpdate(project);
    if (!quick.compatible || mart.blocker) return { blocker: mart.blocker ?? quick.message };
    return quick.updateAvailable
      ? { blocker: "Update C-Gear Quick Actions before refreshing the installed Pokenav.", requires: ["cgear"] }
      : mart;
  }),
  patchUpdate("level-caps", "Hard Level Caps", getLevelCapsStatus, installLevelCaps),
  patchUpdate("infinite-candy", "Infinite Rare Candy",
    project => {
      const status = getInfiniteCandyStatus(project);
      return { ...status, updateAvailable: !!status.giftCutinUpdateAvailable };
    },
    (project, status) => installInfiniteCandy(project, status.itemId)),
  patchUpdate("party-toolbar", "Party Toolbar", getPartyQuickActionsStatus, async (project, status) => {
    await installPartyQuickActions(project);
    if (!status.enabled) disablePartyQuickActions(project);
  }, (_project, status, blocker) => ({ blocker: blocker ?? (!status.candyCompatible ? status.message : undefined) })),
  patchUpdate("summary", "Summary IV/EV Viewer", getSummaryStatViewerStatus,
    (project, status) => installSummaryStatViewer(project, status.options)),
  patchUpdate("type-icons", "Type Icons", getBattleTypeHudStatus,
    (project, status) => installBattleTypeHud(project, status.iconVariant, status.borderColor),
    (_project, status, blocker) => ({
      blocker: status.legacyCombined ? "Replace the legacy combined HUD from its patch card to choose which features to keep." : blocker,
    })),
  patchUpdate("move-effectiveness", "Move Effectiveness Preview", getMoveEffectivenessStatus,
    (project, status) => installMoveEffectiveness(project, status.colors),
    (_project, status, blocker) => ({
      blocker: status.legacyCombined ? "Replace the legacy combined HUD from its patch card to choose which features to keep." : blocker,
    })),
  { id: "pwan", title: "PWAN GIF Support",
    inspect(project) {
      const state = getPwanRuntimeStatus(project);
      if (!state.supported || !(state.updateAvailable || state.legacyInstalled)) return;
      const report = detectAnimStreamsCompatibility(project);
      return { blocker: report.compatible ? undefined : pwanCompatibilityFailureSummary(report) };
    },
    apply: installPwanRuntime },
  { id: "trainer-customization", title: "Trainer Customization",
    inspect: project => getTrainerCustomizationStatus(project) === "upgrade" ? {} : undefined,
    apply: installTrainerCustomization },
  { id: "ability-recipes", title: "Ability Effects",
    inspect(project) {
      if (!listCodeInjectionDlls(project).some(module => module.path === ABILITY_EFFECTS_DLL_PATH)) return;
      const state = inspectAbilityEffects(project);
      if (state.editable && state.runtimeVersion !== undefined && state.runtimeVersion < CURRENT_ABILITY_RUNTIME_VERSION) return {};
    },
    apply: project => upgradeAbilityRuntime(project) },
  { id: "move-recipes", title: "Move Effects",
    inspect(project) {
      if (!listCodeInjectionDlls(project).some(module => module.path === MOVE_EFFECTS_DLL_PATH)) return;
      if (!project.narcs.moves) {
        const rom = new NintendoDSRom(project.originalRomBytes!, { fileData: "view" });
        loadCodeInjectionNarcs(project, rom, ["moves"]);
      }
      const state = inspectMoveEffects(project);
      if (state.editable && state.updateAvailable) return {};
    },
    apply: upgradeMoveRuntime },
  patchUpdate("trainer-field", "Trainer Field Conditions", getTrainerFieldConditionsStatus, installTrainerFieldConditions),
  patchUpdate("auto-hm", "Auto HM Field Usage", getAutoHmFieldUsageStatus, installAutoHmFieldUsage),
  patchUpdate("quick-ball", "Quick Poké Ball", getQuickPokeBallStatus, installQuickPokeBall),
  patchUpdate("porta-pc", "Porta PC", getPortaPcStatus, installPortaPc),
  patchUpdate("intro-skip", "Skip Intro", getIntroSkipStatus, project => installIntroSkip(project)),
  patchUpdate("frostbite", "Frostbite", project => frostbiteSnowStatus(project, "frostbite"),
    project => installFrostbiteSnowPatch(project, "frostbite")),
  patchUpdate("mega", "Mega Evolution Runtime", getMegaEvolutionStatus, async project => {
    await stageMegaEvolution(project);
    // Full content installs get the same effects as Update Mega Evolution. A runtime-only install stays lean.
    if (project.codeInjection?.megaEvolution?.content && project.codeInjection.megaEvolution.animationMove) {
      const { getMegaContentStatus, stagePrimalAnimations } = await import("./megaContentModel");
      if (getMegaContentStatus(project).primalMissing) await stagePrimalAnimations(project);
    }
  },
    (_project, _status, blocker) => ({ blocker: blocker ?? (!canUseMegaEvolutionInstaller() ? "Open this project with the Mega Evolution installer available." : undefined) })),
];

export function getCodeInjectionUpdates(project: ProjectState): CodeInjectionUpdate[] {
  if (!project.originalRomBytes) return [];
  // C-Gear's status may hydrate its editable design. Keep that discovery out of the live session.
  const moves = project.narcs.moves;
  const inspection: ProjectState = { ...project, cgearButtons: structuredClone(project.cgearButtons),
    narcs: { ...project.narcs, ...(moves && { moves: { ...moves, records: new Map(moves.records) } }) } };
  const rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
  hydrateTrainerCustomizationSources(inspection, rom);
  const current: CodeInjectionUpdate[] = [];
  for (const update of updates) {
    const state = update.inspect(inspection);
    if (!state) continue;
    const dependenciesReady = state.requires?.length && state.requires.every(id => current.some(row => row.id === id && !row.blocker));
    current.push({ ...state, id: update.id, title: update.title,
      blocker: dependenciesReady ? undefined : state.blocker });
  }
  // Raising PMC's work heap shrinks the allocation available to the BW2 v1
  // Battle Bag. Keep the smaller, deduplicated Bag update in the same batch.
  const pmc = current.find(row => row.id === "pmc");
  if (pmc && !pmc.blocker && inspection.session.baseRom === "BW2" && inspection.codeInjection?.itemExpansion?.version === 1) {
    if (current.some(row => row.id === "item-expansion" && !row.blocker)) pmc.requires = ["item-expansion"];
    else pmc.blocker = "Requires the Item Expansion update in the same batch to make room for the Battle Bag.";
  }
  return current;
}

/** Resolve the selected update and its prerequisites in the installer's staging order. */
export function selectCodeInjectionUpdates(updates: readonly CodeInjectionUpdate[], requestedId?: string): CodeInjectionUpdate[] {
  const ready = updates.filter(update => !update.blocker);
  if (requestedId === undefined) return ready;
  const selected = new Set<string>();
  const pending = [requestedId];
  while (pending.length) {
    const id = pending.pop()!;
    if (selected.has(id)) continue;
    const update = ready.find(row => row.id === id);
    if (!update) return [];
    selected.add(id);
    pending.push(...(update.requires ?? []));
  }
  return ready.filter(update => selected.has(update.id));
}

export function applyCodeInjectionUpdates(
  project: ProjectState,
  confirmedIds: readonly string[],
  onProgress: (completed: number, total: number, title: string) => void,
  requestedId?: string,
): Promise<number> {
  return stageCodeInjectionBatch(project, async staged => {
    const plan = selectCodeInjectionUpdates(getCodeInjectionUpdates(project), requestedId);
    if ((requestedId !== undefined && !plan.length) || plan.length !== confirmedIds.length
      || plan.some((update, index) => update.id !== confirmedIds[index])) {
      throw new Error("The available updates changed. Review the list and confirm again.");
    }
    if (!plan.length) return 0;
    hydrateTrainerCustomizationSources(staged, new NintendoDSRom(staged.originalRomBytes!, { fileData: "view" }));
    for (const [index, row] of plan.entries()) {
      const update = updates.find(candidate => candidate.id === row.id)!;
      onProgress(index, plan.length, update.title);
      try {
        const state = update.inspect(staged);
        if (!state) continue; // An earlier update refreshed a shared runtime.
        if (state.blocker) throw new Error(state.blocker);
        await update.apply(staged);
      } catch (error) {
        throw new Error(`${update.title} — ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
    }
    if (confirmedIds.includes("pmc") && staged.codeInjection?.pmc?.workHeapKiB !== PMC_WORK_HEAP_KIB) {
      throw new Error(`PMC did not retain the ${PMC_WORK_HEAP_KIB} KiB bookkeeping update.`);
    }
    return plan.length;
  });
}
