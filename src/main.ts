import { publicAsset } from "./assetUrl";
import { supportsAbilityEditor } from "./pokeweb/abilityRuntimeContext";
import { prepareAbilityRuntimeTemplates } from "./pokeweb/abilityRuntimeTemplates";
import "./styles/flagReference.css";
import { renderFlagReference } from "./ui/flagReference";
import { supportsObedienceCaps } from "./pokeweb/obedienceCapsModel";
import { renderObedienceCapsEditor } from "./ui/obedienceCapsEditor";
import "./styles/cgearButtons.css";
import "./styles/systemShops.css";
import { renderSystemShopsEditor } from "./ui/systemShopsEditor";
import { UnsupportedRomError, assertRomImportAllowed } from "./pokeweb/romImportGuard";
import { ProjectDocumentError } from "./pokeweb/projectDocument";
import { defaults as defaultCGearButtons } from "./cgearButtons/document";
import { renderCGearButtonsEditor, stopCGearButtonsEditor } from "./ui/cgearButtonsEditor";
import "./styles/customUi.css";
import "./styles/uiScreens.css";
import { renderUiScreensEditor, stopUiScreensEditor } from "./ui/uiScreensEditor";
import { renderCustomUiEditor, stopCustomUiEditor } from "./ui/customUiEditor";
import "./styles.css";
import "./styles/legacyLayout.css";
import "./styles/legacyFields.css";
import "./styles/legacyPokemon.css";
import "./styles/legacyTrainers.css";
import "./styles/legacyTrainerSprites.css";
import "./styles/playerBackSprite.css";
import "./styles/legacyEncounters.css";
import "./styles/legacyMovesItems.css";
import "./styles/legacyMartsGrottos.css";
import "./styles/legacyText.css";
import "./styles/legacyOverworlds.css";
import "./styles/legacyDocGenerators.css";
import "./styles/legacyMastersheet.css";
import "./styles/legacyMap3d.css";
import "./styles/mapEditor.css";
import "./styles/nativeCutscene.css";
import "./styles/cutsceneTimeline.css";
import "./styles/matrixEditor.css";
import { renderMatrixEditor, stopMatrixEditor } from "./ui/matrixEditor";
import { canUseMatrixEditor, loadMatrixEditorData } from "./pokeweb/matrixModel";
import type { Map3dMatrixCell } from "./pokeweb/map3dModel";
import { canOpenMapStudio } from "./pokeweb/mapStudioAccess";
import { canUseAiFeatures } from "./pokeweb/aiFeatureAccess";
import "./styles/legacyPokemonSprites.css";
import "./styles/legacyStarters.css";
import "./styles/fileSystem.css";
import "./styles/legacyTypes.css";
import "./styles/codeInjection.css";
import "./styles/bw2Scripts.css";
import "./styles/followingPokemon.css";
import "./styles/legacyPatches.css";
import "./styles/pwanAnimation.css";
import "./styles/moveBackgrounds.css";
import "./styles/battleBackgrounds.css";
import "./styles/headerBattleEnvironments.css";
import "./styles/overworldWeather.css";
import "./styles/flyDestinations.css";
import "./styles/phenomena.css";
import { renderFlyDestinationEditor, stopFlyDestinationEditor } from "./ui/flyDestinationEditor";
import { renderPhenomenaEditor } from "./ui/phenomenaEditor";
import { renderDexAreaEditor, selectDexAreaSpecies } from "./ui/dexAreaEditor";
import { loadFlyDestinationEditorData } from "./pokeweb/flyDestinationModel";
import { attachNavigationDropdowns } from "./ui/navigationDropdowns";
import "./styles/randomizer.css";
import "./styles/trainerMusic.css";
import "./styles/musicEditor.css";
import "./styles/titleScreen.css";
import "./styles/inlineStatus.css";

import { isGen4Project, isGen5Project, type BaseVersion, type NarcName } from "./pokeweb/constants";
import { readAscii } from "./nds/binary";
import { NARC } from "./nds/narc";
import { NintendoDSRom } from "./nds/rom";
import { ensureActionChangelog, renderActionChangelogText, resetActionChangelog } from "./pokeweb/actionChangelog";
import { exportModifiedRom } from "./pokeweb/exportRom";
import { createExportDebugReport } from "./pokeweb/exportDebugReport";
import { showExportFailureDialog } from "./ui/exportFailureDialog";
import { renderLauncherTitleEditor } from "./ui/launcherTitleEditor";
import { readEnglishLauncherTitle } from "./nds/bannerTitle";
import { projectEditSession } from "./pokeweb/editSession";
import { parseHeaders } from "./pokeweb/headerModel";
import { readOptionalNativeData } from "./pokeweb/nativeRomData";
import { installIntegrationConsoleApi } from "./pokeweb/integrationConsole";
import { canUseLocalRomBridge, openDevRomFile, openLocalRomFile, readStoredLocalRomPath, rememberLocalRomPath } from "./pokeweb/localRomBridge";
import { prepareBw2ScriptOverlayContext } from "./pokeweb/bw2ScriptOverlayContext";
import { loadProjectFromRomBytes, loadProjectFromRomFile } from "./pokeweb/loader";
import { moveEffectHandlerOverlayId } from "./pokeweb/moveEffectHandlerModel";
import { prepareBw2FormEvolutionCodeInjection } from "./pokeweb/pmcModel";
import { projectScriptSources } from "./pokeweb/scriptSources";
import { animationLoss, appendExternalRevision, exportWithHistory, finishRevision, importHistory, newRomHistory, prepareRevision, readRevision, stageRevision, type Revision } from "./pokeweb/romHistory";
import { replaceActiveProject, activeRomMatchesProject, clearActiveProject, debounceProjectSave, hasActiveRomBytes, loadActiveProject, loadActiveRomBytes, loadActiveRomMetadata, reconnectActiveRom, saveActiveProject } from "./pokeweb/persistence";
import { createNarcStore, getCachedRecordCount, type ProjectState } from "./pokeweb/projectStore";
import { typeChartOverlayId } from "./pokeweb/typeChartModel";
import { buildPwtTestBattle, type PwtBattleSelection } from "./pokeweb/pwtTestBattle";
import { openTestBattleEmulator, openTitleScreenEmulator } from "./pokeweb/testBattleEmulatorLauncher";
import { type TrainerBattleStart, buildMoveTestBattleDownloads, buildQuickLaunchDownloads, buildTestBattleDownloads } from "./pokeweb/testBattle";
import type { TestLocationOptions } from "./pokeweb/testLocation";
import { buildOverworldTestWarpDownloads, type OverworldTestWarpSelection } from "./pokeweb/testOverworldWarp";
import { renderDebugNarcs } from "./ui/debugNarcs";
import { renderMusicEditor, focusMusicSequence } from "./ui/musicEditor";
import { renderFileSystemEditor } from "./ui/fileSystemEditor";
import { renderHeaderEditor } from "./ui/headerEditor";
import { renderOverworldWeatherEditor, stopOverworldWeatherEditorPreview } from "./ui/overworldWeatherEditor";
import { renderOverworldWeatherGraphicsEditor, stopOverworldWeatherGraphicsEditor } from "./ui/overworldWeatherGraphicsEditor";
import { renderEncounterEditor, selectEncounterArea } from "./ui/encounterEditor";
import { renderMoveEditor } from "./ui/moveItemEditor";
import { listedMegaEvolutionDll } from "./pokeweb/megaEvolutionModel";
import { renderMegaAnimationPage, renderMoveAnimationPage } from "./ui/moveAnimationEditorPage";
import { renderItemEditor } from "./ui/itemEditor";
import { renderMoveEffectHandlerEditor } from "./ui/moveEffectHandlerEditor";
import { renderMoveBackgroundEditor } from "./ui/moveBackgroundEditor";
import { renderBattleBackgroundEditor } from "./ui/battleBackgroundEditor";
import { buildBattleEnvironmentTestDownloads, type BattleEnvironmentTestSelection } from "./pokeweb/battleEnvironmentTest";
import { renderTitleScreenEditor, stopTitleScreenEditor } from "./ui/titleScreenEditor";
import { renderPokemonEditor, stopPokemonIconRendering } from "./ui/pokemonEditor";
import { renderPokemonSpriteWorkspace, stopPokemonSpriteIconRendering } from "./ui/pokemonSpriteEditor";
import { renderPwanAnimationEditor } from "./ui/pwanAnimationEditor";
import { getPwanRuntimeStatus } from "./pokeweb/pwanAnimationModel";
import { renderStarterEditor } from "./ui/starterEditor";
import { renderTmEditor } from "./ui/tmEditor";
import { renderTutorMoveEditor } from "./ui/tutorMoveEditor";
import { renderTypeChartEditor } from "./ui/typeChartEditor";
import { getTrainerTestBattleTeamText, renderTrainerEditor, stopTrainerImageRendering } from "./ui/trainerEditor";
import { renderTrainerSpriteEditor, stopTrainerSpriteEditorPlayback } from "./ui/trainerSpriteEditor";
import { renderPlayerTrainerBackSpritePreview, stopPlayerTrainerBackSpritePlayback } from "./ui/playerTrainerBackSpritePreview";
import { renderTrainerMusicEditor, stopTrainerMusicEditorPlayback } from "./ui/trainerMusicEditor";
import { renderBattleFacilityEditor } from "./ui/battleFacilityEditor";
import { renderSubwayEditor } from "./ui/subwayEditor";
import { renderPwtEditor } from "./ui/pwtEditor";
import { renderGrottoEditor } from "./ui/grottoEditor";
import { renderMartEditor } from "./ui/martGrottoEditor";
import { renderVendorShopEditor, type VendorShopPage } from "./ui/vendorShopEditor";
import { bw1MartsSupported } from "./pokeweb/bw1MartModel";
import { renderTextEditor, selectTextBank } from "./ui/textEditor";
import { renderOverworldEditor } from "./ui/overworldEditor";
import { pokemonOverworldSpritesStatus, preparePokemonOverworldSprites } from "./pokeweb/pokemonOverworldSprites";
import { renderDocGenerators } from "./ui/docGenerators";
import { renderMastersheetEditor } from "./ui/mastersheetEditor";
import { listenForMastersheet } from "./pokeweb/mastersheetSync";
import { setMastersheetMarkdown } from "./pokeweb/mastersheetModel";
import { renderRandomizerEditor } from "./ui/randomizerEditor";
import {
  downloadTextFile as downloadSharedTextFile,
  renderActionChangelogPage,
} from "./ui/changelogView";
import { commitButtonAttributes, downloadRevisionText, isCommitShortcut, promptVersionNotes, requestOriginalExport } from "./ui/romHistoryView";
import { bytesBlob, downloadBlob, escapeHtml } from "./ui/dom";
import { DISCORD_INVITE_URL, NARC_LABELS, renderHome, type UploadSource } from "./ui/homeEditor";
import { showRomLoadProgressOverlay, waitForNextPaint } from "./ui/romLoadProgress";
import { rejectUnsupportedRom, rejectUnsupportedRomFile } from "./ui/romImportGuard";
import { homeTabFromHash, homeTabOrDefault, homeTabUrl, type HomeTab } from "./ui/homeTabs";
// Loaded last so the shared Unova controls win over every legacy stylesheet.
import "./styles/unova.css";
// Experimental Gen 5 theme (gen5-ui branch): re-skins the Unova controls, so it loads after them.
import "./styles/gen5Theme.css";
import { attachGen5UiIcons } from "./ui/gen5UiIcons";

type AppRoute =
  | "upload"
  | "fileSystem"
  | "codeInjection"
  | "academy"
  | "bw2Scripts"
  | "followingPokemon"
  | "music"
  | "patches"
  | "headers"
  | "flyDestinations"
  | "townMap"
  | "weather"
  | "weatherGraphics"
  | "overworlds"
  | "maps3d"
  | "mapStudio"
  | "cutscenes"
  | "field-scenes"
  | "matrixEditor"
  | "buildings"
  | "pokemon"
  | "pokemonSprites"
  | "animatedSprites"
  | "starters"
  | "trainers"
  | "trainerMusic"
  | "trainerSprites"
  | "playerBackSprite"
  | "facilities"
  | "pwt"
  | "wbtFacilities"
  | "encounters"
  | "moves"
  | "moveAnimation"
  | "fieldRecipes"
  | "megaAnimation"
  | "items"
  | "abilities"
  | "tms"
  | "tutorMoves"
  | "types"
  | "moveEffectHandlers"
  | "moveBackgrounds"
  | "launcherTitle"
  | "titleScreen"
  | "cgearButtons"
  | "systemShops"
  | "flagReference"
  | "obedienceCaps"
  | "uiScreens"
  | "customUi"
  | "battleBackgrounds"
  | "randomizer"
  | "marts"
  | "bpShops"
  | "joinAvenueShops"
  | "blackCityMarket"
  | "specialVendors"
  | "grottos"
  | "phenomena"
  | "pokedex"
  | "dexAreas"
  | "grottoOdds"
  | "storyText"
  | "infoText"
  | "docGenerators"
  | "mastersheet"
  | "changelog"
  | "debugNarcs";
type AppHistoryState = {
  route: AppRoute;
  headerRowId?: number;
  homeTab?: HomeTab;
  matrixHeaderId?: number;
  overworldId?: number;
  overworldHeaderId?: number;
  scriptFileId?: number;
  mapZoneId?: number;
  mapId?: number;
  mapMatrixCell?: Map3dMatrixCell;
  cutsceneSequenceId?: number;
  cutsceneSceneId?: string;
  moveAnimationMoveId?: number;
  pokemonSpriteSpeciesId?: number;
  pokemonSpriteFormIndex?: number;
  trainerSpriteClassId?: number;
  pwanAnimationSpeciesId?: number;
  pwtView?: string;
  subwayView?: string;
};
type SaveFileHandleLike = {
  createWritable: () => Promise<{
    write: (data: Blob) => Promise<void>;
    close: () => Promise<void>;
  }>;
};
type SaveFilePickerOptionsLike = {
  suggestedName?: string;
  types?: Array<{
    description: string;
    accept: Record<string, string[]>;
  }>;
};
const ROUTE_KEY = "pokeweb-serverless-route";
const OVERWORLD_ROUTE_KEY = "pokeweb-serverless-overworld-id";
const OVERWORLD_HEADER_ROUTE_KEY = "pokeweb-serverless-overworld-header-id";
const SCRIPT_FILE_ROUTE_KEY = "pokeweb-serverless-script-file-id";
const MOVE_ANIMATION_ROUTE_KEY = "pokeweb-serverless-move-animation-id";
const PWAN_ANIMATION_ROUTE_KEY = "pokeweb-serverless-pwan-animation-species-id";
const TRAINER_SPRITE_ROUTE_KEY = "pokeweb-serverless-trainer-sprite-class-id";
const HIDE_EXPORT_CHANGELOG_PROMPT_KEY = "pokeweb-hide-export-changelog-prompt";
const CODEX_DEV_MODE = import.meta.env.MODE === "codex-dev";

const APP_ROUTES: AppRoute[] = [
  "upload",
  "fileSystem",
  "codeInjection",
  "academy",
  "bw2Scripts",
  "followingPokemon",
  "music",
  "patches",
  "headers",
  "flyDestinations",
  "townMap",
  "weather",
  "weatherGraphics",
  "overworlds",
  "maps3d",
  "mapStudio",
  "cutscenes",
  "field-scenes",
  "matrixEditor",
  "buildings",
  "pokemon",
  "pokemonSprites",
  "animatedSprites",
  "starters",
  "trainers",
  "trainerMusic",
  "trainerSprites",
  "playerBackSprite",
  "facilities",
  "pwt",
  "wbtFacilities",
  "encounters",
  "moves",
  "moveAnimation",
  "fieldRecipes",
  "megaAnimation",
  "items",
  "abilities",
  "tms",
  "tutorMoves",
  "types",
  "moveEffectHandlers",
  "moveBackgrounds",
  "launcherTitle",
  "titleScreen",
  "uiScreens",
  "customUi",
  "cgearButtons",
  "systemShops",
  "flagReference",
  "obedienceCaps",
  "battleBackgrounds",
  "randomizer",
  "marts",
  "bpShops",
  "joinAvenueShops",
  "blackCityMarket",
  "specialVendors",
  "grottos",
  "phenomena",
  "pokedex",
  "dexAreas",
  "grottoOdds",
  "storyText",
  "infoText",
  "docGenerators",
  "mastersheet",
  "changelog",
  "debugNarcs",
];

const EDITOR_REQUIREMENTS: Record<
  Exclude<AppRoute, "upload" | "fileSystem" | "codeInjection" | "followingPokemon" | "patches" | "debugNarcs" | "grottoOdds" | "docGenerators" | "mastersheet" | "maps3d" | "changelog" | "tutorMoves">,
  NarcName[]
> = {
  academy: [],
  bw2Scripts: ["scripts"],
  headers: ["headers", "message_texts"],
  flyDestinations: ["headers", "message_texts"],
  townMap: ["headers", "message_texts"],
  weather: ["headers", "message_texts"],
  weatherGraphics: [],
  buildings: [],
  cutscenes: [],
  "field-scenes": [],
  overworlds: ["headers", "matrix", "maps", "overworlds"],
  matrixEditor: ["headers"],
  mapStudio: [],
  pokemon: ["personal", "learnsets", "evolutions", "moves", "items"],
  pokemonSprites: ["personal", "pokemon_sprites", "pokemon_icons"],
  animatedSprites: ["personal", "pokemon_sprites"],
  starters: ["personal", "pokemon_sprites", "starter_sprites", "scripts", "story_texts"],
  trainers: ["trdata", "trpok", "personal", "items", "moves", "trtext_table", "trtext_offsets"],
  trainerMusic: [],
  music: [],
  trainerSprites: ["trdata"],
  playerBackSprite: [],
  facilities: ["moves", "items"],
  pwt: ["moves", "items"],
  wbtFacilities: ["moves", "items"],
  encounters: ["encounters", "personal"],
  moves: ["moves"],
  fieldRecipes: ["moves", "message_texts"],
  moveAnimation: ["moves"],
  megaAnimation: [],
  items: ["items"],
  abilities: ["personal", "message_texts"],
  tms: ["moves"],
  types: [],
  moveEffectHandlers: ["moves"],
  moveBackgrounds: ["move_animations", "battle_animations"],
  battleBackgrounds: [],
  launcherTitle: [],
  titleScreen: [],
  uiScreens: [],
  customUi: [],
  cgearButtons: [],
  systemShops: [],
  flagReference: [],
  obedienceCaps: [],
  randomizer: [],
  marts: ["marts", "mart_counts"],
  bpShops: [],
  joinAvenueShops: [],
  blackCityMarket: [],
  specialVendors: [],
  grottos: ["grottos"],
  phenomena: ["items", "headers", "message_texts"],
  pokedex: ["personal", "message_texts"],
  dexAreas: ["encounters", "headers", "personal"],
  storyText: ["story_texts"],
  infoText: ["message_texts"],
};

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing app element");
const appRoot = app;
// Reuse the initial HTML so About is available to crawlers without lazy loading.
const aboutPanelMarkup = appRoot.querySelector<HTMLElement>("#home-panel-about")?.outerHTML ?? "";
const defaultDocumentTitle = document.title;

let project: ProjectState | undefined;
// Gen 5 theme: the ROM's type and move category icons in every type plate and category label.
let route: AppRoute = "upload";
let activeHomeTab: HomeTab = "upload";
let homeTabs: ReturnType<typeof renderHome> | undefined;
let activeOverworldId: number | undefined;
let activeOverworldHeaderId: number | undefined;
/** The overworld last open, which the Overworlds tab returns to from the other tabs. */
let lastOverworld: { overworldId: number; overworldHeaderId?: number } | undefined;
let activeHeaderRowId: number | undefined;
let activePwtView: string | undefined;
let activeSubwayView: string | undefined;
let activeMapZoneId: number | undefined;
let activeCutsceneSequenceId: number | undefined;
let activeCutsceneSceneId: string | undefined;
let activeMatrixHeaderId: number | undefined;
let activeMapId: number | undefined;
let activeMapMatrixCell: Map3dMatrixCell | undefined;
let activeMoveAnimationMoveId: number | undefined;
let activePokemonSpriteSpeciesId: number | undefined;
let activePokemonSpriteFormIndex = 0;
let activeTrainerSpriteClassId: number | undefined;
let activePwanAnimationSpeciesId: number | undefined;
let dirty = false;
let hasExportBase = false;
let missingRomReturnRoute: AppRoute | undefined;
let newProjectInFlight = false;
let refreshRomRequestInFlight = false;
let romExportInProgress = false;
let quickLaunchInFlight = false;
let subscribedProject: ProjectState | undefined;
let unsubscribeProjectEdits: (() => void) | undefined;
let autosaveError: string | undefined;
const scheduleSave = debounceProjectSave(350, {
  onError: (error, savedProject) => {
    if (project !== savedProject) return;
    autosaveError = errorMessage(error);
    renderDirtyIndicator();
  },
  onSaved: (savedProject) => {
    if (project !== savedProject || !autosaveError) return;
    autosaveError = undefined;
    renderDirtyIndicator();
  },
});

function syncProjectEditSubscription(): void {
  if (subscribedProject === project) return;
  unsubscribeProjectEdits?.();
  subscribedProject = project;
  autosaveError = undefined;
  const current = project;
  unsubscribeProjectEdits = current ? projectEditSession(current).subscribe(() => {
    if (project !== current) return;
    dirty = true;
    scheduleSave(current);
    renderDirtyIndicator();
  }) : undefined;
}

async function finishActiveProjectSaves(): Promise<void> {
  if (!project) return;
  await scheduleSave.flush(project);
  scheduleSave.cancel(project);
}

let editorStarted = false;

function activateEditor(): void {
  if (editorStarted) return;
  editorStarted = true;
  attachGen5UiIcons(document.body, () => project);
  installIntegrationConsoleApi(
    () => project,
    () => {
      dirty = true;
      if (project) scheduleSave(project);
      renderDirtyIndicator();
    },
  );

  installEditorHotkeys();
  // The Mastersheet Viewer saves sheets edited there; keep this tab's copy current so its next save keeps them.
  listenForMastersheet((markdown) => {
    if (!project) return;
    setMastersheetMarkdown(project, markdown);
    if (route === "mastersheet") renderApp();
  });

  window.addEventListener("popstate", (event) => {
    const nextState = routeStateFromHistory(event.state) ?? routeStateFromUrl() ?? routeStateFromStorage();
    if (route === "upload" && nextState.route === "upload" && homeTabs) {
      activeHomeTab = homeTabOrDefault(nextState.homeTab);
      if (!(project && !hasExportBase && activeHomeTab === "upload")) {
        homeTabs.select(activeHomeTab);
        return;
      }
    }
    applyRouteState(nextState, { fromHistory: true });
  });

  window.addEventListener("focus", checkCurrentSourceRom);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) checkCurrentSourceRom();
  });
}

function installEditorHotkeys(): void {
  document.addEventListener("keydown", (event) => {
    if (isCommitShortcut(event)) {
      if (!project || !hasExportBase || route === "upload" || document.querySelector('dialog[open], [aria-modal="true"]:not([hidden])')) return;
      event.preventDefault();
      if (quickLaunchInFlight || romExportInProgress || appRoot.inert) return;
      // Apply pending change-on-blur fields just like clicking the button.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      void saveRom("commit");
      return;
    }
    if (event.repeat || !event.metaKey || !event.altKey || event.ctrlKey || event.shiftKey || event.code !== "KeyP") return;
    event.preventDefault();
    if (quickLaunchInFlight || romExportInProgress) return;

    quickLaunchInFlight = true;
    void launchQuickLaunch().catch((error) => {
      window.alert(`Quick launch failed.\n\n${errorMessage(error)}`);
    }).finally(() => {
      quickLaunchInFlight = false;
    });
  }, { capture: true });
}

export async function startEditor(): Promise<void> {
  activateEditor();
  if (CODEX_DEV_MODE) {
    try {
      project = await loadCodexDevProject((message) => renderCodexDevBootStatus(message));
      hasExportBase = Boolean(project);
    } catch (error) {
      renderCodexDevBootError(error);
      return;
    }
  } else {
    try {
      project = await loadActiveProject();
      hasExportBase = project ? await activeRomMatchesProject(project) : await hasActiveRomBytes();
      if (!project && hasExportBase) project = await restoreProjectFromCachedRom();
    } catch (error) {
      if (!(error instanceof UnsupportedRomError)) {
        // Never overwrite an unreadable/newer saved document with a clean ROM.
        renderProjectRestoreError(error);
        return;
      }
      rejectUnsupportedRom(error, "restore");
      project = undefined;
      hasExportBase = false;
    }
  }
  if (project && hasExportBase) {
    hydrateProject(project);
  }
  const storedState = routeStateFromStorage();
  const initialState = routeStateFromUrl() ?? storedState;
  activeHomeTab = homeTabOrDefault(initialState.homeTab);
  selectOverworld(initialState.overworldId ?? storedState.overworldId,
    initialState.overworldId === undefined ? storedState.overworldHeaderId : initialState.overworldHeaderId);
  lastOverworld = activeOverworldId === undefined ? undefined : { overworldId: activeOverworldId, overworldHeaderId: activeOverworldHeaderId };
  restoreScriptFile(initialState.scriptFileId);
  activeHeaderRowId = initialState.headerRowId;
  activePwtView = initialState.pwtView;
  activeSubwayView = initialState.subwayView;
  activeMapZoneId = initialState.mapZoneId;
  activeCutsceneSequenceId = initialState.cutsceneSequenceId;
  activeCutsceneSceneId = initialState.cutsceneSceneId;
  activeMatrixHeaderId = initialState.matrixHeaderId;
  activeMapId = initialState.mapId;
  activeMapMatrixCell = initialState.mapMatrixCell;
  activeMoveAnimationMoveId = initialState.moveAnimationMoveId;
  activePokemonSpriteSpeciesId = initialState.pokemonSpriteSpeciesId;
  activePokemonSpriteFormIndex = initialState.pokemonSpriteFormIndex ?? 0;
  activeTrainerSpriteClassId = initialState.trainerSpriteClassId;
  activePwanAnimationSpeciesId = initialState.pwanAnimationSpeciesId;
  route = project && hasExportBase ? initialState.route : "upload";
  if (project && !hasExportBase) missingRomReturnRoute = initialState.route;
  if (project && hasExportBase && route === "upload" && !window.location.hash) route = defaultLoadedRoute();
  route = safeRoute(route);
  syncRouteStorage();
  syncBrowserHistory(true);
  renderApp();
}

async function loadCodexDevProject(onProgress: (message: string) => void): Promise<ProjectState | undefined> {
  const source = await openDevRomFile();
  if (rejectUnsupportedRom(source, "restore")) return undefined;
  onProgress("Reading configured development ROM");
  const localRom = await source.read();
  const loadedProject = await loadProjectFromRomBytes(localRom.bytes, localRom.fileName, {}, onProgress);
  rememberLocalRomPath(localRom.path);
  hydrateProject(loadedProject);
  resetActionChangelog(loadedProject);
  dirty = false;
  onProgress("Saving clean development project");
  await saveActiveProject(loadedProject);
  return loadedProject;
}

function renderCodexDevBootStatus(message: string): void {
  appRoot.innerHTML = `
    <section class="upload-page">
      <div class="upload-panel">
        <h1>Pokeweb Codex Dev</h1>
        <div class="upload-status" role="status">${escapeHtml(message)}</div>
      </div>
    </section>
  `;
}

function renderCodexDevBootError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  appRoot.innerHTML = `
    <section class="upload-page">
      <div class="upload-panel">
        <h1>Codex dev ROM failed to load</h1>
        <div class="upload-status" role="alert">${escapeHtml(message)}</div>
        <p>Expected a readable ROM at <code>../cleanwhite2.nds</code>. Override it with <code>POKEWEB_DEV_ROM=/absolute/path/to/rom.nds npm run dev:codex</code>.</p>
      </div>
    </section>
  `;
}

async function restoreProjectFromCachedRom(): Promise<ProjectState | undefined> {
  try {
    const metadata = await loadActiveRomMetadata();
    if (metadata?.idCode && rejectUnsupportedRom(metadata.idCode)) return undefined;
    const bytes = await loadActiveRomBytes();
    if (!bytes || await rejectUnsupportedRomFile(bytes, "restore")) return undefined;
    const restored = await loadProjectFromRomBytes(bytes, metadata?.fileName ?? "cached-rom.nds", {
      fairy: metadata?.fairy,
      selectedNarcs: metadata?.selectedNarcs as NarcName[] | undefined,
    });
    resetActionChangelog(restored);
    await saveActiveProject(restored);
    hydrateProject(restored);
    return restored;
  } catch {
    return undefined;
  }
}

function renderProjectRestoreError(error: unknown): void {
  const message = error instanceof ProjectDocumentError ? error.message : `Could not restore your saved project: ${errorMessage(error)}`;
  appRoot.innerHTML = `<section class="upload-page"><div class="upload-panel">
    <h1>Saved project could not be opened</h1>
    <p role="alert">${escapeHtml(message)}</p>
    <p>Your stored project has been preserved. Retry after resolving the problem.</p>
    <button class="btn -default" id="retry-project-restore" type="button">Retry</button>
  </div></section>`;
  appRoot.querySelector("#retry-project-restore")?.addEventListener("click", () => { window.location.reload(); });
}

function checkCurrentSourceRom(): void {
  if (!project || !hasExportBase || project.originalRomBytes || route === "upload") return;
  const currentProject = project;
  const showRecovery = () => {
    if (project !== currentProject || !hasExportBase) return;
    missingRomReturnRoute = route;
    hasExportBase = false;
    applyRouteState({ route: "upload" }, { replace: true });
  };
  void activeRomMatchesProject(currentProject).then(matches => {
    if (!matches) showRecovery();
  }).catch(showRecovery);
}

let stopPokedexView: (() => void) | undefined;
let stopMapStudioView: (() => void) | undefined;
let stopTownMapView: (() => void) | undefined;
let stopBw2ScriptView: (() => void) | undefined;
function renderApp(): void {
  homeTabs = undefined;
  stopMapStudioView?.(); stopMapStudioView = undefined;
  stopPokedexView?.(); stopPokedexView = undefined;
  syncProjectEditSubscription();
  const previousContent = document.getElementById("content-container");
  if (previousContent) {
    stopTrainerImageRendering(previousContent);
    stopPokemonIconRendering(previousContent);
    stopPokemonSpriteIconRendering(previousContent);
  }
  stopTitleScreenEditor();
  stopCustomUiEditor();
  stopUiScreensEditor();
  stopCGearButtonsEditor();
  stopBw2ScriptView?.(); stopBw2ScriptView = undefined;
  stopTownMapView?.(); stopTownMapView = undefined;
  stopFlyDestinationEditor();
  stopMatrixEditor();
  stopTrainerSpriteEditorPlayback();
  stopPlayerTrainerBackSpritePlayback();
  stopTrainerMusicEditorPlayback();
  stopOverworldWeatherEditorPreview();
  stopOverworldWeatherGraphicsEditor();
  syncDocumentTitle();
  route = safeRoute(route);
  appRoot.innerHTML = `
    ${renderNav()}
    <div id="content-container"></div>
  `;

  const content = document.querySelector<HTMLDivElement>("#content-container");
  if (!content) throw new Error("Missing content container");

  attachNav();
  content.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const link = target.closest<HTMLAnchorElement>("a[data-route]");
    const nextRoute = link?.dataset.route;
    if (!link || !content.contains(link) || !nextRoute || !isAppRoute(nextRoute)) return;
    event.preventDefault();
    navigate(nextRoute);
  });
  renderDirtyIndicator();
  checkCurrentSourceRom();
  if (route === "mapStudio" && canOpenMapStudio()) {
    const currentProject = project;
    void import("./ui/mapStudioEditor").then(({ renderMapStudio }) => {
      if (route !== "mapStudio" || project !== currentProject || !content.isConnected || !canOpenMapStudio()) return;
      stopMapStudioView = renderMapStudio(content, currentProject, () => {
        if (!currentProject || currentProject !== project) return;
        dirty = true; scheduleSave(currentProject); renderDirtyIndicator();
      });
    }).catch(error => { if (route === "mapStudio" && content.isConnected) content.textContent = `Map Studio could not load: ${errorMessage(error)}`; });
    return;
  }
  if (!project || route === "upload") {
    renderUpload(content);
    return;
  }

  if (route === "headers") {
    const headerProject = project;
    renderHeaderEditor(headerProject, content, {
      onDirty: () => {
        dirty = true;
        scheduleSave(headerProject);
        renderDirtyIndicator();
      },
      selectedRowId: activeHeaderRowId,
      // Selecting a header rewrites the current history entry, so Back from a linked editor lands on it again.
      onSelect: (rowId) => {
        if (activeHeaderRowId === rowId && window.location.hash === `#headers/${rowId - 1}`) return;
        activeHeaderRowId = rowId;
        syncBrowserHistory(true);
      },
      onOpenOverworld: canVisit("overworlds") ? (overworldId, rowId) => applyRouteState({ route: "overworlds", overworldId, overworldHeaderId: rowId - 1 }) : undefined,
      onOpenSeasons: canVisit("matrixEditor") ? (headerId) => applyRouteState({ route: "matrixEditor", matrixHeaderId: headerId }) : undefined,
      onOpenText: canVisit("storyText") ? (bankId) => {
        selectTextBank(headerProject, "story_texts", bankId);
        applyRouteState({ route: "storyText" });
      } : undefined,
      onOpenScript: canVisit("bw2Scripts") ? (scriptFileId) => applyRouteState({ route: "bw2Scripts", scriptFileId }) : undefined,
      onOpenMap: canVisit("maps3d") ? (zoneId) => applyRouteState({ route: "maps3d", mapZoneId: zoneId }) : undefined,
      onOpenEncounters: canVisit("encounters") ? (encounterId) => {
        selectEncounterArea(headerProject, encounterId);
        applyRouteState({ route: "encounters" });
      } : undefined,
    });
    return;
  }

  if (route === "weather") {
    renderOverworldWeatherEditor(project, content, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    });
    return;
  }

  if (route === "flyDestinations") {
    const currentProject = project;
    content.innerHTML = `<div class="fly-editor"><h1>Fly Destinations</h1><p>Loading destinations…</p></div>`;
    void loadFlyDestinationEditorData(currentProject).then(() => {
      if (project !== currentProject || route !== "flyDestinations") return;
      renderFlyDestinationEditor(currentProject, content, () => {
        dirty = true;
        scheduleSave(currentProject);
        renderDirtyIndicator();
      });
    }).catch(error => {
      if (project === currentProject && route === "flyDestinations")
        content.innerHTML = `<div class="fly-editor"><h1>Fly Destinations</h1><p>${escapeHtml(error instanceof Error ? error.message : "Destinations could not be loaded.")}</p></div>`;
    });
    return;
  }

  if (route === "townMap") {
    const currentProject = project;
    const editorRoute = route;
    content.innerHTML = `<div class="town-map-editor"><h1>Town Map</h1><p>Loading editor…</p></div>`;
    void import("./ui/townMapEditor").then(({ renderTownMapEditor }) => {
      if (project !== currentProject || route !== editorRoute) return;
      stopTownMapView = renderTownMapEditor(currentProject, content, () => {
        dirty = true;
        scheduleSave(currentProject);
        renderDirtyIndicator();
      });
    }).catch(error => {
      if (project === currentProject && route === editorRoute)
        content.innerHTML = `<div class="town-map-editor"><h1>Town Map</h1><p>${escapeHtml(error instanceof Error ? error.message : "Areas could not be loaded.")}</p></div>`;
    });
    return;
  }

  if (route === "weatherGraphics") {
    content.innerHTML = `<div class="weather-graphics-loading">Loading weather graphics…</div>`;
    void renderOverworldWeatherGraphicsEditor(
      project,
      content,
      () => {
        dirty = true;
        scheduleSave(project!);
        renderDirtyIndicator();
      },
      () => navigate("weather"),
    ).catch((error) => {
      content.innerHTML = `<div class="weather-graphics-loading -error">${escapeHtml(error instanceof Error ? error.message : String(error))}</div>`;
    });
    return;
  }

  if (route === "fileSystem") {
    content.innerHTML = `<div class="file-system-page"><div class="file-system-empty">Loading file system...</div></div>`;
    void renderFileSystemEditor(project, content, {
      onDirty: () => {
        dirty = true;
        scheduleSave(project!);
        renderDirtyIndicator();
      },
    }).catch((error) => {
      content.innerHTML = `<div class="file-system-page"><div class="file-system-empty">${error instanceof Error ? error.message : String(error)}</div></div>`;
    });
    return;
  }

  if (route === "academy") {
    const active = project;
    content.innerHTML = "";
    void import("./ui/academy").then(({ renderAcademy }) => {
      if (content.isConnected && route === "academy" && project === active) {
        stopBw2ScriptView = renderAcademy(active, content, () => navigate(canVisit("bw2Scripts") ? "bw2Scripts" : "headers"));
      }
    }).catch(error => {
      if (route === "academy") content.textContent = String(error);
    });
    return;
  }
  if (route === "bw2Scripts") {
    const scriptProject = project;
    content.innerHTML = '<section class="bw2-script-empty"><h1>BW2 Scripts</h1><p>Loading script context…</p></section>';
    void Promise.all([
      prepareBw2ScriptOverlayContext(scriptProject),
      import("./ui/bw2ScriptEditor"),
    ]).then(([, { renderBw2ScriptEditor, stopBw2ScriptEditor }]) => {
      if (!content.isConnected || route !== "bw2Scripts" || project !== scriptProject) return;
      stopBw2ScriptView = stopBw2ScriptEditor;
      renderBw2ScriptEditor(scriptProject, content, {
        autoDecompile: true,
        onApply: () => { dirty = true; scheduleSave(scriptProject); renderDirtyIndicator(); },
        onDraftChange: () => { scheduleSave(scriptProject); },
        onFileChange: () => {
          if (route !== "bw2Scripts" || project !== scriptProject) return;
          syncRouteStorage();
          syncBrowserHistory(true);
        },
      });
    }).catch((error) => {
      if (content.isConnected && route === "bw2Scripts" && project === scriptProject) content.innerHTML = `<section class="bw2-script-empty"><h1>BW2 Scripts</h1><p>${escapeHtml(error instanceof Error ? error.message : String(error))}</p></section>`;
    });
    return;
  }

  if (route === "codeInjection" || route === "followingPokemon") {
    const currentProject = project;
    const title = route === "codeInjection" ? "Code Injection" : "Following Pokémon";
    const page = route === "codeInjection"
      ? import("./ui/codeInjectionEditor").then(({ renderCodeInjectionEditor }) => renderCodeInjectionEditor)
      : import("./ui/followingPokemonEditor").then(({ renderFollowingPokemonEditor }) => renderFollowingPokemonEditor);
    content.textContent = `Loading ${title}…`;
    void page.then((render) => {
      if (!content.isConnected || project !== currentProject) return;
      render(currentProject, content, () => {
        dirty = true;
        scheduleSave(currentProject);
        renderDirtyIndicator();
      });
    }).catch((error) => {
      if (content.isConnected) content.textContent = `Could not open ${title}. ${errorMessage(error)}`;
    });
    return;
  }

  if (route === "music") {
    renderMusicEditor(project, content, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    });
    return;
  }

  if (route === "patches") {
    // The Patches page was folded into Code Injection; keep old links working.
    navigate("codeInjection");
    return;
  }

  if (route === "overworlds") {
    if (activeOverworldId === undefined) {
      navigate("headers");
      return;
    }
    const currentProject = project;
    const overworldId = activeOverworldId;
    const headerId = activeOverworldHeaderId;
    const render = () => renderOverworldEditor(
      currentProject,
      content,
      overworldId,
      () => {
        dirty = true;
        scheduleSave(currentProject);
        renderDirtyIndicator();
      },
      () => navigate("headers"),
      launchOverworldTestWarp,
      headerId === undefined ? undefined : headerId + 1,
      (overworldId) => openOverworld(overworldId),
      canVisit("bw2Scripts") ? (target) => {
        const state = (project!.bw2ScriptEditor ??= { drafts: {} });
        state.focusEntry = target.entry;
        applyRouteState({ route: "bw2Scripts", scriptFileId: target.fileId });
      } : undefined,
    );
    if (pokemonOverworldSpritesStatus(currentProject) === "installed") {
      const current = () => route === "overworlds" && project === currentProject &&
        activeOverworldId === overworldId && activeOverworldHeaderId === headerId && content.isConnected;
      void preparePokemonOverworldSprites(currentProject).then(() => { if (current()) render(); }).catch(error => {
        if (current()) content.innerHTML = `<p role="alert">${escapeHtml(error instanceof Error ? error.message : String(error))}</p>`;
      });
    } else render();
    return;
  }

  if (route === "field-scenes") {
    const currentProject = project;
    content.innerHTML = '<p role="status">Loading field tours…</p>';
    void import('./ui/fieldSceneEditor').then(async ({ renderFieldSceneEditor }) => {
      if (route === 'field-scenes' && project === currentProject) await renderFieldSceneEditor(currentProject, content, () => {
        dirty = true; scheduleSave(currentProject); renderDirtyIndicator();
      });
    }).catch(error => {
      if (route === 'field-scenes' && project === currentProject) content.innerHTML = `<p role="alert">${escapeHtml(error instanceof Error ? error.message : String(error))}</p>`;
    });
    return;
  }

  if (route === "cutscenes") {
    const currentProject = project;
    content.innerHTML = `<div class="cutscene-editor"><p role="status">Loading native cutscenes…</p></div>`;
    void import("./ui/cutsceneTimelineEditor").then(async ({ renderCutsceneWorkspace }) => {
      if (route === "cutscenes" && project === currentProject) await renderCutsceneWorkspace(currentProject, content, () => {
        dirty = true;
        scheduleSave(currentProject);
        renderDirtyIndicator();
      }, { sequenceId: activeCutsceneSequenceId, sceneId: activeCutsceneSceneId, onSceneChange: id => {
        activeCutsceneSceneId = id;
        if (id) activeCutsceneSequenceId = undefined;
        syncBrowserHistory(true);
      }, onSequenceChange: id => {
        activeCutsceneSequenceId = id;
        activeCutsceneSceneId = undefined;
        syncBrowserHistory(true);
      } });
    }).catch(error => {
      if (route === "cutscenes" && project === currentProject) content.innerHTML = `<div class="cutscene-editor"><p role="alert">${escapeHtml(error instanceof Error ? error.message : String(error))}</p></div>`;
    });
    return;
  }

  if (route === "buildings") {
    content.innerHTML = `<div class="pokemon-filter map3d-sidebar"><div class="filter-title">Buildings</div><div class="map3d-status">Loading viewer...</div></div>`;
    void import("./ui/buildingEditor").then(({ renderBuildingEditor }) => {
      if (route === "buildings" && project) renderBuildingEditor(project, content, () => {
        dirty = true;
        scheduleSave(project!);
        renderDirtyIndicator();
      });
    }).catch((error) => {
      if (route === "buildings") content.innerHTML = `<div class="map3d-status">${escapeHtml(error instanceof Error ? error.message : String(error))}</div>`;
    });
    return;
  }

  if (route === "matrixEditor") {
    const currentProject = project;
    content.innerHTML = `<div class="matrix-editor"><h1>Matrix Editor</h1><p>Loading matrices…</p></div>`;
    void loadMatrixEditorData(currentProject).then(async () => {
      try { await loadMatrixEditorData(currentProject, { seasons: true }); }
      catch (error) { if (currentProject.narcs.map_replace) currentProject.narcs.map_replace.parseError = error instanceof Error ? error.message : "Reconnect the source ROM for seasonal assignments."; }
      if (project !== currentProject || route !== "matrixEditor") return;
      renderMatrixEditor(currentProject, content, () => {
        dirty = true;
        scheduleSave(currentProject);
        renderDirtyIndicator();
      }, {
        openMap: (mapZoneId, mapId, mapMatrixCell) => applyRouteState({ route: "maps3d", mapZoneId, mapId, mapMatrixCell }),
        openOverworld: async (overworldId, overworldHeaderId) => {
          await loadMatrixEditorData(currentProject, { overworlds: true });
          if (project === currentProject && route === "matrixEditor") applyRouteState({ route: "overworlds", overworldId, overworldHeaderId });
        },
      }, activeMatrixHeaderId === undefined ? {} : { headerId: activeMatrixHeaderId, matrixId: Number(currentProject.headers?.rows[activeMatrixHeaderId + 1]?.matrix_id ?? 0), seasons: true });
    }).catch(error => {
      if (project === currentProject && route === "matrixEditor")
        content.innerHTML = `<div class="matrix-editor"><h1>Matrix Editor</h1><p>${escapeHtml(error instanceof Error ? error.message : "Matrices could not be loaded.")}</p></div>`;
    });
    return;
  }

  if (route === "maps3d") {
    content.innerHTML = `<div class="pokemon-filter map3d-sidebar"><div class="filter-title">Maps 3D</div><div class="map3d-status">Loading viewer...</div></div>`;
    void import("./ui/map3dEditor").then(({ renderMap3dEditor }) => {
      if (route === "maps3d" && project) {
        renderMap3dEditor(project, content, () => {
          dirty = true;
          scheduleSave(project!);
          renderDirtyIndicator();
        }, activeMapZoneId === undefined && !activeMapMatrixCell ? undefined : { zoneId: activeMapZoneId, mapId: activeMapId, matrixCell: activeMapMatrixCell }, {
          openOverworld: canVisit("overworlds") ? (overworldId, headerId) => applyRouteState({ route: "overworlds", overworldId, overworldHeaderId: headerId }) : undefined,
          openText: canVisit("storyText") ? (bankId) => {
            selectTextBank(project!, "story_texts", bankId);
            applyRouteState({ route: "storyText" });
          } : undefined,
          openScript: canVisit("bw2Scripts") ? (scriptFileId) => applyRouteState({ route: "bw2Scripts", scriptFileId }) : undefined,
          openEncounters: canVisit("encounters") ? (encounterId) => {
            selectEncounterArea(project!, encounterId);
            applyRouteState({ route: "encounters" });
          } : undefined,
        });
      }
    }).catch((error) => {
      if (route === "maps3d") renderMap3dEditorLoadError(content, error);
    });
    return;
  }

  if (route === "pokemon") {
    const currentProject = project;
    const render = () => {
      if (project !== currentProject || route !== "pokemon" || !content.isConnected) return;
      renderPokemonEditor(currentProject, content, () => {
        dirty = true;
        scheduleSave(currentProject);
        renderDirtyIndicator();
      }, openPokemonSprites, canOpenPwanFromPokemon() ? openPwanAnimations : undefined, ensurePokemonFormAssets);
    };
    if (isGen5Project(currentProject) && hasExportBase && (!currentProject.narcs.pokemon_sprites || !currentProject.narcs.pokemon_icons || !currentProject.narcs.baby_species)) {
      content.innerHTML = `<div class="file-system-empty" role="status">Loading Pokémon…</div>`;
      void ensurePokemonSpriteNarcs(currentProject, true)
        .catch((error) => console.warn("Could not load Pokémon graphics", error))
        .then(render);
    } else {
      render();
    }
    return;
  }

  if (route === "pokemonSprites") {
    if (activePokemonSpriteSpeciesId === undefined) {
      navigate("pokemon");
      return;
    }
    renderPokemonSpriteWorkspace(project, content, activePokemonSpriteSpeciesId, activePokemonSpriteFormIndex, {
      onDirty: () => {
        dirty = true;
        scheduleSave(project!);
        renderDirtyIndicator();
      },
      onBack: () => navigate("pokemon"),
      onSelect: (speciesId, formIndex) => {
        activePokemonSpriteSpeciesId = speciesId;
        activePokemonSpriteFormIndex = formIndex;
        syncBrowserHistory(true);
      },
    });
    return;
  }

  if (route === "animatedSprites") {
    renderPwanAnimationEditor(project, content, {
      activeSpeciesId: activePwanAnimationSpeciesId,
      onDirty: () => {
        dirty = true;
        scheduleSave(project!);
        renderDirtyIndicator();
      },
      onRefresh: renderApp,
      onNavigateSpecies: openPwanAnimations,
      onBack: () => navigate("pokemon"),
    });
    return;
  }

  if (route === "starters") {
    renderStarterEditor(project, content, {
      onDirty: () => {
        dirty = true;
        scheduleSave(project!);
        renderDirtyIndicator();
      },
    });
    return;
  }

  if (route === "trainers") {
    renderTrainerEditor(
      project,
      content,
      () => {
        dirty = true;
        scheduleSave(project!);
        renderDirtyIndicator();
      },
      (trainerId, showdownText, rosterSource, start) => launchTestBattle(trainerId, showdownText, rosterSource, start),
      openTrainerSprites,
      () => navigate("playerBackSprite"),
    );
    return;
  }

  if (route === "trainerMusic") {
    void renderTrainerMusicEditor(project, content, {
      onDirty: () => {
        dirty = true;
        scheduleSave(project!);
        renderDirtyIndicator();
      },
    });
    return;
  }

  if (route === "trainerSprites") {
    if (activeTrainerSpriteClassId === undefined) {
      navigate("trainers");
      return;
    }
    void renderTrainerSpriteEditor(project, content, activeTrainerSpriteClassId, {
      onDirty: () => {
        dirty = true;
        scheduleSave(project!);
        renderDirtyIndicator();
      },
      onBack: () => navigate("trainers"),
      onNavigateClass: openTrainerSprites,
    });
    return;
  }

  if (route === "playerBackSprite") {
    void renderPlayerTrainerBackSpritePreview(project, content, 0, { onBack: () => navigate("trainers") });
    return;
  }

  if (route === "facilities") {
    renderSubwayEditor(project, content, {
      view: activeSubwayView,
      onDirty: () => {
        dirty = true;
        scheduleSave(project!);
        renderDirtyIndicator();
      },
      // Opening a trainer or pool adds a history entry, so Back returns to the train.
      onNavigate: (view, push) => {
        if (activeSubwayView === view && window.location.hash === `#facilities/${view}`) return;
        activeSubwayView = view;
        syncBrowserHistory(!push);
      },
    });
    return;
  }

  if (route === "pwt") {
    void renderPwtEditor(project, content, {
      view: activePwtView,
      onTestBattle: launchPwtTestBattle,
      onMusic: id => {
        focusMusicSequence(project!, id);
        navigate("music");
      },
      onDirty: () => {
        dirty = true;
        scheduleSave(project!);
        renderDirtyIndicator();
      },
      // Opening a trainer from a tournament adds a history entry, so Back returns to the bracket.
      onNavigate: (view, push) => {
        if (activePwtView === view && window.location.hash === `#pwt/${view}`) return;
        activePwtView = view;
        syncBrowserHistory(!push);
      },
    });
    return;
  }

  if (route === "wbtFacilities") {
    renderBattleFacilityEditor(project, content, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    }, { group: "wbt" });
    return;
  }

  if (route === "encounters") {
    renderEncounterEditor(project, content, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    });
    return;
  }

  if (route === "moves") {
    renderMoveEditor(project, content, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    }, (moveId, scriptText) => launchMoveTestBattle(moveId, scriptText), openMoveAnimation);
    return;
  }

  if (route === "moveAnimation") {
    renderMoveAnimationPage(project, content, activeMoveAnimationMoveId ?? 1, {
      onDirty: () => {
        dirty = true;
        scheduleSave(project!);
        renderDirtyIndicator();
      },
      onTestMove: (moveId, scriptText) => launchMoveTestBattle(moveId, scriptText),
      // Picking a move rewrites the current history entry instead of stacking one per click.
      onSelect: (moveId) => {
        activeMoveAnimationMoveId = moveId;
        syncBrowserHistory(true);
      },
    });
    return;
  }

  if (route === "megaAnimation") {
    void renderMegaAnimationPage(project, content, {
      onDirty: () => {
        dirty = true;
        scheduleSave(project!);
        renderDirtyIndicator();
      },
    });
    return;
  }

  if (route === "fieldRecipes") {
    const current = project;
    void import("./ui/fieldRecipeEditor").then(({renderFieldRecipes}) => {
      if (route === "fieldRecipes" && project === current && content.isConnected)
        renderFieldRecipes(current, content, () => { dirty = true; scheduleSave(current); renderDirtyIndicator(); });
    }).catch(error => { if (content.isConnected) content.textContent = errorMessage(error); });
    return;
  }

  if (route === "abilities") {
    const currentProject = project;
    content.textContent = "Loading Abilities…";
    void Promise.all([prepareAbilityRuntimeTemplates(), import("./ui/abilityEditor")]).then(([, { renderAbilityEditor }]) => {
      if (!content.isConnected || project !== currentProject) return;
      renderAbilityEditor(currentProject, content, () => { dirty = true; scheduleSave(currentProject); renderDirtyIndicator(); });
    }).catch((error) => {
      if (content.isConnected) content.textContent = `Could not open Abilities. ${errorMessage(error)}`;
    });
    return;
  }

  if (route === "items") {
    renderItemEditor(project, content, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    });
    return;
  }

  if (route === "tms") {
    renderTmEditor(project, content, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    });
    return;
  }

  if (route === "tutorMoves") {
    renderTutorMoveEditor(project, content, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    });
    return;
  }

  if (route === "types") {
    renderTypeChartEditor(project, content, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    });
    return;
  }

  if (route === "moveEffectHandlers") {
    renderMoveEffectHandlerEditor(project, content, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    });
    return;
  }

  if (route === "moveBackgrounds") {
    renderMoveBackgroundEditor(project, content);
    return;
  }

  if (route === "cgearButtons") {
    void renderCGearButtonsEditor(project, content, () => { dirty = true; scheduleSave(project!); renderDirtyIndicator(); });
    return;
  }
  if (route === "flagReference") {
    renderFlagReference(project, content);
    return;
  }
  if (route === "obedienceCaps") {
    const activeProject = project;
    void renderObedienceCapsEditor(activeProject, content, () => {
      dirty = true;
      scheduleSave(activeProject);
      renderDirtyIndicator();
    });
    return;
  }
  if (route === "systemShops") {
    void renderSystemShopsEditor(project,content,()=>{dirty=true;scheduleSave(project!);renderDirtyIndicator();});
    return;
  }

  if (route === "uiScreens") {
    void renderUiScreensEditor(project, content, () => { dirty = true; scheduleSave(project!); renderDirtyIndicator(); });
    return;
  }

  if (route === "customUi") {
    void renderCustomUiEditor(project, content, () => { dirty = true; scheduleSave(project!); renderDirtyIndicator(); });
    return;
  }

  if (route === "launcherTitle") {
    const current = project;
    void (async () => {
      const source = current.originalRomBytes ?? await loadActiveRomBytes();
      if (project !== current || !content.isConnected) return;
      const title = source && readEnglishLauncherTitle(source);
      if (title === undefined) throw new Error("This ROM has no supported launcher banner to rename.");
      renderLauncherTitleEditor(content, title, current.session.launcherTitle, (override) => {
        if (project !== current || current.session.launcherTitle === override) return;
        if (override === undefined) delete current.session.launcherTitle;
        else current.session.launcherTitle = override;
        dirty = true;
        scheduleSave(current);
        renderDirtyIndicator();
      });
    })().catch(error => { content.textContent = errorMessage(error); });
    return;
  }

  if (route === "titleScreen") {
    renderTitleScreenEditor(project, content, {
      onDirty: () => { dirty = true; scheduleSave(project!); renderDirtyIndicator(); },
      onPreview: launchTitleScreenPreview,
    });
    return;
  }

  if (route === "battleBackgrounds") {
    renderBattleBackgroundEditor(project, content, {
      onDirty: () => { dirty = true; scheduleSave(project!); renderDirtyIndicator(); },
      onTest: launchBattleEnvironmentTest,
    });
    return;
  }

  if (route === "randomizer") {
    renderRandomizerEditor(project, content, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    });
    return;
  }

  if (route === "bpShops" || route === "joinAvenueShops" || route === "blackCityMarket" || route === "specialVendors") {
    void openVendorShopPage(project, content, route, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    });
    return;
  }

  if (route === "marts") {
    const onDirty = () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    };
    if (project.session.baseRom === "BW") {
      void renderBw1Marts(project, content, onDirty);
      return;
    }
    renderMartEditor(project, content, onDirty);
    return;
  }

  if (route === "pokedex") {
    const dexProject = project;
    void import("./ui/pokedexEditor").then(async ({ renderPokedexEditor }) => {
      if (!content.isConnected || dexProject !== project) return;
      const stop = await renderPokedexEditor(dexProject, content, {
        onDirty: () => {
          if (dexProject !== project) return;
          dirty = true;
          scheduleSave(dexProject);
          renderDirtyIndicator();
        },
        openArea: canVisit("dexAreas") ? (species) => {
          selectDexAreaSpecies(dexProject, species);
          navigate("dexAreas");
        } : undefined,
      });
      if (content.isConnected) stopPokedexView = stop;
      else stop?.();
    }).catch((error) => { if (content.isConnected) content.textContent = errorMessage(error); });
    return;
  }

  if (route === "dexAreas") {
    renderDexAreaEditor(project, content, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    });
    return;
  }

  if (route === "phenomena") {
    renderPhenomenaEditor(project, content, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    });
    return;
  }

  if (route === "grottos" || route === "grottoOdds") {
    // Grotto rates are edited inside each grotto; the old odds route lands here too.
    renderGrottoEditor(project, content, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    });
    return;
  }

  if (route === "storyText") {
    renderTextEditor(project, content, "story_texts", "Story Text", () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    });
    return;
  }

  if (route === "infoText") {
    renderTextEditor(project, content, "message_texts", "Message Text", () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    });
    return;
  }

  if (route === "docGenerators") {
    renderDocGenerators(project, content, {
      onDirty: () => {
        dirty = true;
        scheduleSave(project!);
        renderDirtyIndicator();
      },
    });
    return;
  }

  if (route === "mastersheet") {
    renderMastersheetEditor(project, content, {
      onDirty: () => {
        dirty = true;
        scheduleSave(project!);
        renderDirtyIndicator();
      },
      // The viewer reads the saved project, so write pending edits first.
      beforeOpenViewer: () => scheduleSave.flush(project!),
    });
    return;
  }

  if (route === "changelog") {
    renderActionChangelogPage(project, content, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    }, {
      busy: () => romExportInProgress,
      saveRom,
      openRevision: openRomRevision,
      importExternal: importExternalEdits,
    });
    return;
  }

  renderDebugNarcs(project, content, renderDirtyIndicator);
}

function renderMap3dEditorLoadError(root: HTMLElement, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  root.innerHTML = `
    <div class="pokemon-filter map3d-sidebar">
      <div class="filter-title">Maps 3D</div>
      <div class="map3d-load-error">
        <strong>Map viewer update required</strong>
        <p>Pokeweb was updated while this tab was open. Refresh to load the current map editor files.</p>
        <code>${escapeHtml(message)}</code>
        <button class="btn -default" id="map3d-refresh-app" type="button">Refresh Pokeweb</button>
      </div>
    </div>
  `;
  root.querySelector<HTMLButtonElement>("#map3d-refresh-app")?.addEventListener("click", async () => {
    const button = root.querySelector<HTMLButtonElement>("#map3d-refresh-app");
    if (button) {
      button.disabled = true;
      button.textContent = "Refreshing...";
    }
    if (project) await saveActiveProject(project);
    window.location.reload();
  });
}

function renderNav(): string {
  if (!project) return `<div id="header"></div>`;
  return `
    <div id="header" class="app-chrome">
      <div class="topbar">
        <span class="brand">Pokeweb</span>
        <span class="rom-chip" title="${escapeHtml(project.session.romName ?? "")}">${escapeHtml(romVersionLabel())}</span>
        <nav class="header-left" aria-label="Sections">
          ${renderHeadersMenu()}
          ${renderMapsMenu()}
          ${renderPokemonMenu()}
          ${isGen5Project(project) ? navItem("pokedex", "Pokédex") : ""}
          ${renderTrainersMenu()}
          ${renderEncountersMenu()}
          ${renderMovesMenu()}
          ${renderItemsMenu()}
          ${renderTextsMenu()}
          ${navItem("codeInjection", "Code injection")}
          ${renderMoreMenu()}
        </nav>
        <div class="header-status" id="header-status"></div>
        <div class="header-right">
          <a class="header-item header-discord" href="${DISCORD_INVITE_URL}" target="_blank" rel="noopener noreferrer" aria-label="Discord" title="Join the Discord"><img src="${publicAsset("svgs/discord.svg")}" width="22" height="22" alt=""></a>
          ${renderProjectMenu()}
        </div>
      </div>
      <div class="subnav">
        <nav class="subnav-tabs" id="subnav-tabs" aria-label="Pages in this section"></nav>
        <div class="page-actions" id="page-actions"></div>
      </div>
    </div>
  `;
}

function romVersionLabel(): string {
  const labels: Partial<Record<BaseVersion, string>> = { B: "Black", W: "White", B2: "Black 2", W2: "White 2", D: "Diamond", P: "Pearl", Pt: "Platinum", HG: "HeartGold", SS: "SoulSilver" };
  return (project && labels[project.session.baseVersion]) ?? "ROM";
}

/** Project-level actions live in one menu so the section bar never wraps. */
function renderProjectMenu(): string {
  return `
    <div class="project-menu ${dirty ? "-dirty" : ""}">
      <button class="btn sm project-menu-trigger" type="button" aria-haspopup="true" aria-expanded="false"><span class="dot" aria-hidden="true"></span>Project</button>
      <div class="project-menu-list" role="menu">
        ${navItem("changelog", "View changelog")}
        ${navItem("docGenerators", "Doc generators")}
        ${navItem("mastersheet", "Mastersheet")}
        <hr>
        ${renderRefreshRomButton()}
        <button class="header-item ${hasExportBase ? "" : "disabled"}" type="button" data-project-commit ${commitButtonAttributes()} ${hasExportBase ? "" : "disabled"}>Commit</button>
        <a class="header-item ${hasExportBase ? "" : "disabled"}" href="#" data-export-rom="true"
          title="Manage version history on the Changelog page.">${romExportLabel()}</a>
        <a class="header-item ${hasExportBase ? "" : "disabled"}" href="#" data-export-release-rom="true"
          title="Export the current ROM without version history.">Export for Release</a>
        <a class="header-item ${hasExportBase ? "" : "disabled"}" href="#" data-export-frost-rom="true"
          title="Export Pokeweb's Gen V PMC layout for Frost. Third-party code using hard-coded file IDs is not supported.">Export for Frost</a>
        <hr>
        <a class="header-item" href="#" data-route="upload">New project</a>
      </div>
    </div>
  `;
}

/** Copies the active section's pages into the tab row under the section bar. */
function renderSubnavTabs(): void {
  const tabs = appRoot.querySelector<HTMLElement>("#subnav-tabs");
  const section = appRoot.querySelector<HTMLElement>(".app-chrome .header-left > .header-more.-active");
  if (!tabs || !section) return;
  const items = [...section.querySelectorAll<HTMLElement>(".header-more-menu > .header-item")];
  tabs.innerHTML = items.map((item) => item.outerHTML).join("");
}

function attachProjectMenu(): void {
  const menu = appRoot.querySelector<HTMLElement>(".project-menu");
  const trigger = menu?.querySelector<HTMLButtonElement>(".project-menu-trigger");
  if (!menu || !trigger) return;
  const setOpen = (open: boolean) => {
    menu.classList.toggle("-open", open);
    trigger.setAttribute("aria-expanded", String(open));
  };
  trigger.addEventListener("click", (event) => {
    event.stopPropagation();
    setOpen(!menu.classList.contains("-open"));
  });
  menu.querySelector(".project-menu-list")?.addEventListener("click", () => setOpen(false));
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { setOpen(false); trigger.focus(); }
  });
  document.addEventListener("click", (event) => {
    if (!menu.isConnected) return;
    if (!menu.contains(event.target as Node)) setOpen(false);
  });
}

function renderHeadersMenu(): string {
  // BW2's weather editors live here: weather is assigned per area and zone.
  const weather = project?.session.baseRom === "BW2";
  const scripts = project?.session.baseRom === "BW2";
  const active = route === "headers" || route === "overworlds" || (scripts && (route === "bw2Scripts" || route === "academy")) || route === "flyDestinations" || route === "matrixEditor" || (weather && (route === "weather" || route === "weatherGraphics"));
  return `<div class="header-more ${active ? "-active" : ""}">
    <button class="header-item header-more-trigger ${active ? "-active" : ""}" type="button" aria-haspopup="true" aria-expanded="false">Headers</button>
    <div class="header-more-menu">${navItem("headers", "Headers")}${navItem("overworlds", "Overworlds", lastOverworld ? undefined : 0)}${scripts ? navItem("bw2Scripts", "Scripts") + navItem("academy", "Learn Scripting") : ""}${project?.session.baseRom === "BW2" ? navItem("flyDestinations", "Fly destinations") : ""}${project && isGen5Project(project) ? navItem("matrixEditor", "Matrix editor") : ""}${weather ? navItem("weather", "Weather areas") + navItem("weatherGraphics", "Weather graphics") : ""}</div>
  </div>`;
}

function renderMapsMenu(): string {
  const active = route === "mapStudio" || route === "maps3d" || route === "buildings" || route === "cutscenes" || route === "field-scenes" || route === "battleBackgrounds" || route === "townMap";
  return `<div class="header-more ${active ? "-active" : ""}">
    <button class="header-item header-more-trigger ${active ? "-active" : ""}" type="button" aria-haspopup="true" aria-expanded="false">Maps</button>
    <div class="header-more-menu">${navItem("maps3d", "Map editor")}${project?.session.baseRom === "BW2" ? navItem("townMap", "Town map") : ""}${canOpenMapStudio() ? navItem("mapStudio", "Map studio") : ""}${navItem("buildings", "Buildings")}${navItem("battleBackgrounds", "Battle backgrounds")}${canUseAiFeatures() ? navItem("cutscenes", "Cutscenes") + navItem("field-scenes", "Field tours") : ""}</div>
  </div>`;
}

function renderRefreshRomButton(): string {
  if (!canUseLocalRomBridge() || !readStoredLocalRomPath()) return "";
  return `<button class="header-item" type="button" data-refresh-rom="true" title="Reload this ROM from its local file path">Refresh ROM</button>`;
}

function renderMoreMenu(): string {
  const moreRoutes: Array<[Exclude<AppRoute, "upload" | "debugNarcs" | "grottoOdds" | "pokemonSprites">, string]> = [
    ["randomizer", "Randomizer"],
    ["starters", "Scripted Pokémon"],
    ["followingPokemon", "Following Pokémon"],
    ["types", "Type chart"],
    ["launcherTitle", "Launcher Title"],
    ["music", "Music"],
    ["fileSystem", "File system"],
    ["cgearButtons", "C-Gear buttons"],
    ["flagReference", "Flag reference"],
  ];
  if (project?.session.baseRom === "BW2") {
    moreRoutes.splice(4, 0, ["titleScreen", "Title screen"]);
    if (canUseAiFeatures()) moreRoutes.splice(5, 0, ["uiScreens", "UI screens"]);
  }
  if (project && supportsObedienceCaps(project)) moreRoutes.push(["obedienceCaps", "Obedience caps"]);
  const active = moreRoutes.some(([moreRoute]) => route === moreRoute);
  return `
    <div class="header-more ${active ? "-active" : ""}">
      <button class="header-item header-more-trigger ${active ? "-active" : ""}" type="button" aria-haspopup="true" aria-expanded="false">More</button>
      <div class="header-more-menu">
        ${moreRoutes.map(([moreRoute, label]) => navItem(moreRoute, label)).join("")}
      </div>
    </div>
  `;
}

function renderTrainersMenu(): string {
  const trainerRoutes: Array<[Exclude<AppRoute, "upload" | "debugNarcs" | "grottoOdds" | "pokemonSprites">, string]> = project && !isGen4Project(project)
    ? [
      ["pwt", "World Tournament"],
      ["facilities", "Battle Subway"],
      ["wbtFacilities", "Black Tower / White Treehollow"],
      ["trainerMusic", "Trainer music"],
      ...(project?.session.baseRom === "BW2" ? [["playerBackSprite", "Player back sprite"] as ["playerBackSprite", string]] : []),
    ]
    : [];
  const active = route === "trainers" || trainerRoutes.some(([trainerRoute]) => route === trainerRoute);
  return `
    <div class="header-more ${active ? "-active" : ""}">
      <button class="header-item header-more-trigger ${active ? "-active" : ""}" type="button" aria-haspopup="true" aria-expanded="false">Trainers</button>
      <div class="header-more-menu">
        ${navItem("trainers", "Main trainers")}
        ${trainerRoutes.map(([trainerRoute, label]) => navItem(trainerRoute, label)).join("")}
      </div>
    </div>
  `;
}

function renderEncountersMenu(): string {
  const grottoAvailable = project?.session.baseRom === "BW2";
  const phenomenaAvailable = Boolean(project && ["B", "W", "B2", "W2"].includes(project.session.baseVersion));
  const dexAreasAvailable = Boolean(project && (project.session.baseVersion === "B2" || project.session.baseVersion === "W2"));
  const active = route === "encounters" || (grottoAvailable && route === "grottos") || route === "phenomena" || (dexAreasAvailable && route === "dexAreas");
  return `
    <div class="header-more ${active ? "-active" : ""}">
      <button class="header-item header-more-trigger ${active ? "-active" : ""}" type="button" aria-haspopup="true" aria-expanded="false">Encounters</button>
      <div class="header-more-menu">
        ${navItem("encounters", "Wild encounters")}
        ${grottoAvailable ? navItem("grottos", "Hidden grottos") : ""}
        ${dexAreasAvailable ? navItem("dexAreas", "Pokédex areas") : ""}
        ${phenomenaAvailable ? navItem("phenomena", "Phenomena") : ""}
      </div>
    </div>
  `;
}

function renderPokemonMenu(): string {
  const abilities = Boolean(project && supportsAbilityEditor(project));
  const sprites = Boolean(project && isGen5Project(project) && project.narcs.personal);
  if (!abilities && !sprites) return navItem("pokemon", "Pokémon");
  const active = route === "pokemon" || route === "abilities" || route === "pokemonSprites";
  const spriteLink = sprites
    ? `<a class="header-item ${route === "pokemonSprites" ? "-active" : ""}" href="#pokemonSprites/${activePokemonSpriteSpeciesId ?? 1}/${activePokemonSpriteFormIndex ?? 0}" data-open-pokemon-sprites="true">Sprites</a>`
    : "";
  return `<div class="header-more ${active ? "-active" : ""}">
    <button class="header-item header-more-trigger ${active ? "-active" : ""}" type="button" aria-haspopup="true" aria-expanded="false">Pokémon</button>
    <div class="header-more-menu">${navItem("pokemon", "Pokémon data")}${spriteLink}${abilities ? navItem("abilities", "Abilities") : ""}</div>
  </div>`;
}

function renderItemsMenu(): string {
  const martsAvailable = project?.session.baseRom === "BW2";
  const bw1Marts = project?.session.baseRom === "BW";
  const active = ["items", "marts", "systemShops", "bpShops", "joinAvenueShops", "blackCityMarket", "specialVendors"].includes(route);
  return `
    <div class="header-more ${active ? "-active" : ""}">
      <button class="header-item header-more-trigger ${active ? "-active" : ""}" type="button" aria-haspopup="true" aria-expanded="false">Items</button>
      <div class="header-more-menu">
        ${navItem("items", "Item data")}
        ${martsAvailable || bw1Marts ? navItem("marts", "Marts") : ""}
        ${martsAvailable || bw1Marts ? navItem("bpShops", "Battle Point Shops") : ""}
        ${martsAvailable || bw1Marts ? navItem("specialVendors", "Special Vendors") : ""}
        ${martsAvailable ? navItem("joinAvenueShops", "Join Avenue") : ""}
        ${project?.session.baseVersion === "B" ? navItem("blackCityMarket", "Black City Market") : ""}
        ${martsAvailable ? navItem("systemShops", "C-Gear shops") : ""}
      </div>
    </div>
  `;
}

function renderMovesMenu(): string {
  const active = route === "fieldRecipes" || route === "moves" || route === "moveAnimation" || route === "megaAnimation" || route === "tms"
    || route === "tutorMoves" || route === "moveEffectHandlers" || route === "moveBackgrounds";
  return `
    <div class="header-more ${active ? "-active" : ""}">
      <button class="header-item header-more-trigger ${active ? "-active" : ""}" type="button" aria-haspopup="true" aria-expanded="false">Moves</button>
      <div class="header-more-menu">
        ${navItem("moves", "Move data")}
        ${(project?.session.baseRom === "BW" || project?.session.baseRom === "BW2") ? navItem("fieldRecipes", "Field conditions") : ""}
        ${navItem("moveAnimation", "Animations")}
        ${project && canUseAiFeatures() && listedMegaEvolutionDll(project) ? navItem("megaAnimation", "Mega Animation") : ""}
        ${navItem("tms", "TMs")}
        ${navItem("tutorMoves", "Tutors")}
        ${navItem("moveEffectHandlers", "Effect handlers")}
        ${navItem("moveBackgrounds", "Backgrounds")}
      </div>
    </div>
  `;
}

function renderTextsMenu(): string {
  const storyAvailable = project ? !isGen4Project(project) : false;
  const active = (storyAvailable && route === "storyText") || route === "infoText";
  return `
    <div class="header-more ${active ? "-active" : ""}">
      <button class="header-item header-more-trigger ${active ? "-active" : ""}" type="button" aria-haspopup="true" aria-expanded="false">Texts</button>
      <div class="header-more-menu">
        ${storyAvailable ? navItem("storyText", "Story text") : ""}
        ${navItem("infoText", "Message text")}
      </div>
    </div>
  `;
}

function attachNav(): void {
  renderSubnavTabs();
  attachProjectMenu();
  appRoot.querySelectorAll<HTMLAnchorElement>("[data-open-pokemon-sprites]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      if (route === "pokemonSprites") return;
      openPokemonSprites(activePokemonSpriteSpeciesId ?? 1, activePokemonSpriteFormIndex ?? 0);
    });
  });
  appRoot.querySelectorAll<HTMLAnchorElement>("[data-route]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      const nextRoute = link.dataset.route as AppRoute;
      if (nextRoute === "upload") {
        void handleNewProjectClick();
        return;
      }
      if (nextRoute === "overworlds" && link.dataset.overworldId !== undefined) {
        openOverworld(Number(link.dataset.overworldId));
        return;
      }
      navigate(nextRoute);
    });
  });

  attachNavigationDropdowns(appRoot);

  appRoot.querySelector<HTMLDivElement>("#header")?.addEventListener("click", () => {
    if (window.screen.width <= 1180) {
      appRoot.querySelectorAll<HTMLElement>(".header-item").forEach((item) => {
        if (!item.classList.contains("-active")) item.style.display = item.style.display === "block" ? "" : "block";
      });
    }
  });

  appRoot.querySelector<HTMLAnchorElement>("[data-export-rom]")?.addEventListener("click", async (event) => {
    event.preventDefault();
    if (!project || !hasExportBase) {
      window.alert("This saved project does not include the original ROM bytes. Please load the ROM again before exporting.");
      return;
    }
    await saveRom();
  });
  for (const mode of ["release", "frost"] as const) {
    appRoot.querySelector<HTMLAnchorElement>(`[data-export-${mode}-rom]`)?.addEventListener("click", async (event) => {
      event.preventDefault();
      if (!project || !hasExportBase) return;
      await saveRom(mode);
    });
  }

  appRoot.querySelector<HTMLButtonElement>("[data-project-commit]")?.addEventListener("click", () => {
    if (project && hasExportBase) void saveRom("commit");
  });

  appRoot.querySelector<HTMLButtonElement>("[data-refresh-rom]")?.addEventListener("click", async (event) => {
    event.preventDefault();
    const button = event.currentTarget as HTMLButtonElement;
    if (refreshRomRequestInFlight) return;
    refreshRomRequestInFlight = true;
    button.disabled = true;
    try {
      await refreshRomFromLocalPath(button);
    } finally {
      // Keep the guard through the next paints so click events queued behind a
      // native confirm dialog cannot immediately start another refresh request.
      await waitForNextPaint();
      refreshRomRequestInFlight = false;
      button.disabled = false;
    }
  });
}

async function handleNewProjectClick(): Promise<void> {
  if (newProjectInFlight) return;
  if (!project) {
    navigate("upload");
    return;
  }
  if (hasAnyRomChanges(project)) {
    const confirmed = window.confirm(
      "Start a new ROM project?\n\nThis will wipe all saved Pokeweb data for the current ROM from this browser. Export the edited ROM first if you have not already saved your changes.",
    );
    if (!confirmed) return;
  }
  newProjectInFlight = true;
  try {
    await finishActiveProjectSaves();
    await clearActiveProject();
    project = undefined;
    syncProjectEditSubscription();
    dirty = false;
    hasExportBase = false;
    missingRomReturnRoute = undefined;
    applyRouteState({ route: "upload" });
  } catch (error) {
    window.alert(`Could not clear the saved project: ${errorMessage(error)}`);
  } finally {
    newProjectInFlight = false;
  }
}

async function refreshRomFromLocalPath(button: HTMLButtonElement): Promise<void> {
  const previousProject = project;
  if (!previousProject) return;
  const romPath = readStoredLocalRomPath();
  if (!romPath) {
    window.alert("No local ROM path is saved yet.\n\nUse Open Local ROM from the upload screen once, then Refresh ROM can reload that file after rebuilds.");
    return;
  }
  let source;
  try {
    source = await openLocalRomFile(romPath);
  } catch (error) {
    showRomLoadProgressOverlay(romPath.split(/[\\/]/u).pop() ?? "local ROM").setError(errorMessage(error));
    return;
  }
  if (rejectUnsupportedRom(source)) return;
  if (project !== previousProject) {
    source.cancel();
    return;
  }
  if (hasAnyRomChanges(previousProject)) {
    const confirmed = window.confirm(
      "Refresh ROM from disk?\n\nThis reloads the current ROM file and discards unsynced browser edits. Sync or export anything you need before continuing.",
    );
    if (!confirmed) {
      source.cancel();
      return;
    }
  }

  const previousState = currentHistoryState();
  const previousText = button.textContent ?? "Refresh ROM";
  const selectedNarcs = loadedNarcNames(previousProject);
  const fairy = previousProject.session.fairy;
  button.disabled = true;
  button.textContent = "Refreshing...";
  const progressOverlay = showRomLoadProgressOverlay(source.fileName);
  const updateProgress = (message: string) => progressOverlay.setStage(message);
  try {
    await finishActiveProjectSaves();
    updateProgress("Reading ROM file");
    const localRom = await source.read();
    await waitForNextPaint();
    const next = await loadProjectFromRomBytes(localRom.bytes, localRom.fileName, { fairy, selectedNarcs, resolveExternal }, updateProgress);
    resetActionChangelog(next);
    updateProgress("Saving project in browser storage");
    await waitForNextPaint();
    if (next.romHistory) await replaceActiveProject(next);
    else await saveActiveProject(next);
    project = next;
    rememberLocalRomPath(localRom.path);
    hydrateProject(project);
    dirty = false;
    hasExportBase = true;
    progressOverlay.finish("ROM refreshed");
    const nextRoute = previousState.route === "upload" ? defaultLoadedRoute() : safeRoute(previousState.route);
    applyRouteState({ ...previousState, route: nextRoute }, { replace: true });
    progressOverlay.close();
  } catch (error) {
    source.cancel();
    progressOverlay.setError(errorMessage(error));
  } finally {
    button.disabled = false;
    button.textContent = previousText;
  }
}

function romExportLabel(): string {
  return project?.romHistory?.enabled === false ? "Export ROM" : "Export ROM + history";
}

function showRomStatus(message: string): HTMLElement {
  const status = document.createElement("div");
  status.className = "rom-history-status";
  status.setAttribute("role", "status");
  status.textContent = message;
  document.body.append(status);
  return status;
}

async function resolveExternal(head: Revision, recovered?: Uint8Array): Promise<Uint8Array | "fresh" | "changelog"> {
  const history = project?.romHistory;
  const local = history?.revisions.find(r => !r.changelogOnly && r.hash === head.hash);
  if (!recovered && history && local) {
    const source = project?.originalRomBytes ?? await loadActiveRomBytes();
    if (source) recovered = await readRevision(source, history, local.id).catch(() => undefined);
  }
  if (recovered) {
    if (!window.confirm(`This ROM differs from version #${head.id}. Import the differences as a new version named “External edits”?`))
      throw new Error("Import cancelled.");
    return recovered;
  }
  const original = await requestOriginalExport(head.id);
  if (typeof original === "string") return original;
  const bytes = new Uint8Array(await original.arrayBuffer());
  await assertRomImportAllowed(bytes);
  return (await importHistory(new NintendoDSRom(bytes, { fileData: "view" })))?.bytes ?? bytes;
}

// Explicitly join a history-free external edit to the open project. Never
// infer this relationship just from a matching game code or filename.
async function importExternalEdits(file: File): Promise<void> {
  const current = project;
  if (!current || romExportInProgress) return;
  romExportInProgress = true;
  appRoot.inert = true;
  const status = showRomStatus("Comparing external edits…");
  try {
    if (await rejectUnsupportedRomFile(file)) return;
    await finishActiveProjectSaves();
    const source = current.originalRomBytes ?? await loadActiveRomBytes();
    if (!source) throw new Error("Reconnect the source ROM first.");
    const history = current.romHistory ?? newRomHistory();
    const head = history.revisions.at(-1);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (readAscii(bytes, 12, 4) !== current.romInfo.idCode) throw new Error("Choose a ROM from the same game.");
    const incoming = await importHistory(new NintendoDSRom(bytes, { fileData: "view" }), async (expected, recovered) => {
      if (!head || head.hash !== expected.hash) throw new Error("This file is based on a different version. Open it as its own project.");
      return recovered ?? readRevision(source, history, head.id);
    }, history);
    if (incoming && !incoming.external) throw new Error("This file already has its own intact history. Open it as a project.");
    if (incoming && head && incoming.history.revisions.at(-1)?.hash === head.hash) throw new Error("No external edits found.");
    const clean = incoming?.bytes ?? bytes;
    const next = await loadProjectFromRomBytes(clean, file.name, {
      fairy: current.session.fairy, selectedNarcs: loadedNarcNames(current),
    });
    const result = incoming ?? await appendExternalRevision(source, history, clean);
    const latest = result.history.revisions.at(-1);
    if (!result.external || !latest) throw new Error("No external edits found.");
    next.romHistory = { ...result.history, enabled: history.enabled };
    next.romInfo.sourceSha256 = latest.hash;
    resetActionChangelog(next);
    if (project !== current) throw new Error("The active project changed. Import cancelled.");
    await replaceActiveProject(next);
    project = next;
    hydrateProject(next);
    rememberLocalRomPath("");
    dirty = false;
    hasExportBase = true;
    renderApp();
  } finally {
    status.remove();
    appRoot.inert = false;
    romExportInProgress = false;
  }
}

async function openRomRevision(id: number, restore: boolean): Promise<void> {
  const current = project, history = current?.romHistory;
  if (!current || !history || romExportInProgress) return;
  romExportInProgress = true;
  appRoot.inert = true;
  const status = showRomStatus(`Verifying version #${id}…`);
  try {
    await finishActiveProjectSaves();
    const source = current.originalRomBytes ?? await loadActiveRomBytes();
    if (!source) throw new Error("Reconnect the source ROM to open this version.");
    const bytes = await readRevision(source, history, id);
    if (!restore) {
      downloadBlob(bytesBlob(bytes, "application/octet-stream"), `${current.session.romName}-v${id}.nds`);
      return;
    }
    status.textContent = `Restoring version #${id}…`;
    const next = await loadProjectFromRomBytes(bytes, current.romInfo.fileName, {
      fairy: current.session.fairy, selectedNarcs: loadedNarcNames(current),
    });
    const restoredSources = history.revisions.find(r => r.id === id)?.scriptSources ?? {};
    const staged = await stageRevision(source, history, bytes, `Restored #${id}`, true, restoredSources);
    next.romHistory = staged.history;
    next.romInfo.sourceSha256 = staged.history.revisions.at(-1)!.hash;
    resetActionChangelog(next);
    if (project !== current) throw new Error("The active project changed. Restore cancelled.");
    await replaceActiveProject(next);
    project = next;
    hydrateProject(next);
    rememberLocalRomPath("");
    dirty = false;
    hasExportBase = true;
    renderApp();
  } finally {
    status.remove();
    appRoot.inert = false;
    romExportInProgress = false;
  }
}

async function saveRom(mode: "default" | "frost" | "history" | "release" | "commit" = "default"): Promise<void> {
  if (!project || romExportInProgress) return;
  romExportInProgress = true;
  const frostCompatibility = mode === "frost";
  const commit = mode === "commit";
  const selector = mode === "release" || mode === "frost" ? `[data-export-${mode}-rom]` : "[data-export-rom]";
  const link = commit ? null : appRoot.querySelector<HTMLAnchorElement>(selector);
  const exportLinks = appRoot.querySelectorAll<HTMLAnchorElement>("[data-export-rom], [data-export-release-rom], [data-export-frost-rom]");
  const previousText = link?.textContent ?? "Export";
  const current = project;
  const history = current.romHistory ?? newRomHistory();
  const includeHistory = commit || mode === "history" || (mode === "default" && history.enabled);
  const suffix = frostCompatibility ? "frost-compatible" : includeHistory ? "development" : mode === "release" ? "release" : "modified";
  const baseName = current.session.romName?.replace(/-development$/iu, "") || "pokeweb";
  const filename = `${baseName}-${suffix}.nds`;
  const status = showRomStatus("Building ROM…");
  appRoot.inert = true;
  let saveStarted = false;
  let stage = "save-project";
  try {
    if (link) {
      link.textContent = "Building...";
    }
    exportLinks.forEach((item) => item.classList.add("disabled"));
    await scheduleSave.flush(project);
    stage = "build-rom";
    const warnings: string[] = [];
    const mapWarnings: string[] = [];
    const bytes = await exportModifiedRom(project, { frostCompatibility, onMapWarning: message => mapWarnings.push(message), onWarning: (warning) => warnings.push(warning.message), onFrostWarning: (warning) => warnings.push(warning.message) });
    if (mapWarnings.length && !window.confirm(`${mapWarnings.join("\n\n")}\n\nContinue anyway?`)) return;
    if (bytes.length === 0) throw new Error("Export produced an empty ROM. No file was written.");
    const source = current.originalRomBytes ?? await loadActiveRomBytes();
    if (!source || project !== current) throw new Error("The export source changed. Please retry.");
    stage = "version-history";
    let staged: Awaited<ReturnType<typeof finishRevision>> | undefined;
    let downloadReport: (() => void) | undefined;
    if (includeHistory) {
      status.textContent = "Comparing versions…";
      const draft = await prepareRevision(source, history, bytes, "editor", projectScriptSources(current));
      if (draft.warning && !window.confirm(draft.warning)) return;
      status.hidden = true;
      const notes = await promptVersionNotes(draft.next.id, draft.entries, commit);
      if (!notes) return;
      if (project !== current || (current.romHistory && history !== current.romHistory))
        throw new Error("The project changed while preparing this version. Please retry.");
      status.hidden = false;
      status.textContent = "Saving version history…";
      staged = await finishRevision(source, history, bytes, draft, notes.name, notes.description);
      if (notes.download) {
        const version = staged.history.revisions.at(-1)!, entries = draft.entries;
        downloadReport = () => downloadRevisionText(baseName, version, entries);
      }
      if (commit) {
        if (warnings.length && !window.confirm(`${[...new Set(warnings)].join("\n\n")}\n\nCommit this version?`)) return;
        const previous = current.romHistory;
        current.romHistory = staged.history;
        try {
          await scheduleSave.flush(current);
        } catch (error) {
          current.romHistory = previous;
          throw error;
        }
        // Leave the editor, session undo and unexported-changes indicator intact.
        const notice = showRomStatus(`Committed version #${draft.next.id} in this browser.`);
        window.setTimeout(() => notice.remove(), 2800);
        try { downloadReport?.(); }
        catch (error) { window.alert(`Version saved. TXT download failed.\n\n${errorMessage(error)}`); }
        return;
      }
    } else {
      const loss = animationLoss(source, bytes);
      if (loss && !window.confirm(loss)) return;
    }
    const output = staged ? await exportWithHistory(bytes, staged.history) : bytes;
    const blob = new Blob([output as Uint8Array<ArrayBuffer>], { type: "application/octet-stream" });
    stage = "save-project-after-build";
    await saveActiveProject(project);
    if (warnings.length) window.alert(`Export warning\n\n${[...new Set(warnings)].join("\n\n")}`);
    status.remove();
    stage = "choose-save-target";
    const saveHandle = await chooseRomSaveTargetForPreparedDownload(filename);
    if (saveHandle === null) return;
    saveStarted = true;
    stage = "save-rom";
    if (saveHandle) {
      await writeBlobToSaveHandle(saveHandle, blob);
    } else {
      downloadBlob(blob, filename);
    }
    if (staged) {
      current.romHistory = staged.history;
      try { await scheduleSave.flush(current); }
      catch (error) {
        window.alert(`The development ROM contains the new version, but browser storage failed. Keep the download.\n\n${errorMessage(error)}`);
      }
    }
    stage = "changelog";
    if (staged) downloadReport?.();
    else await maybeOfferChangelogExport(filename);
    dirty = false;
    renderDirtyIndicator();
  } catch (error) {
    appRoot.inert = false;
    if (commit) {
      window.alert(`Commit failed.\n\n${errorMessage(error)}`);
      return;
    }
    const message = saveStarted ? "Saving the exported ROM failed." : "Export failed. No ROM file was saved.";
    const failedProject = project;
    const failure = { message: errorMessage(error), stage, frostCompatibility };
    await showExportFailureDialog(`${message}\n\n${failure.message}`, async () => {
      const sourceBytes = failedProject.originalRomBytes ?? await loadActiveRomBytes().catch(() => undefined);
      const report = createExportDebugReport(failedProject, failure, sourceBytes);
      downloadSharedTextFile("pokeweb-export-report.json", JSON.stringify(report, null, 2));
    });
  } finally {
    status.remove();
    appRoot.inert = false;
    romExportInProgress = false;
    if (current.romHistory !== history && current.romHistory && project === current && route === "changelog") renderApp();
    exportLinks.forEach((item) => item.classList.toggle("disabled", !hasExportBase));
    if (link) {
      link.textContent = previousText;
    }
  }
}

async function maybeOfferChangelogExport(romFilename: string): Promise<void> {
  if (!project) return;
  if (window.localStorage.getItem(HIDE_EXPORT_CHANGELOG_PROMPT_KEY) === "true") return;
  const state = ensureActionChangelog(project);
  if (state.entries.length === 0) return;
  const shouldExport = await showExportChangelogPrompt();
  if (!shouldExport) return;
  const baseName = romFilename.replace(/\.[^.]+$/u, "");
  downloadSharedTextFile(`${baseName}-changelog.txt`, renderActionChangelogText(project));
}

function showExportChangelogPrompt(): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = document.createElement("div");
    dialog.className = "export-changelog-dialog";
    dialog.innerHTML = `
      <div class="export-changelog-dialog__panel" role="dialog" aria-modal="true" aria-labelledby="export-changelog-title">
        <h2 id="export-changelog-title">Export changelog?</h2>
        <p>Your edited ROM export is ready. You can also download a text changelog for this editing session.</p>
        <label class="export-changelog-dialog__option">
          <input id="hide-export-changelog-prompt" type="checkbox">
          <span>Do not ask on future ROM exports</span>
        </label>
        <div class="export-changelog-dialog__actions">
          <button class="btn -default" id="skip-changelog-export" type="button">Skip</button>
          <button class="btn -default" id="confirm-changelog-export" type="button">Export Changelog</button>
        </div>
      </div>
    `;

    const finish = (exportChangelog: boolean) => {
      const hide = dialog.querySelector<HTMLInputElement>("#hide-export-changelog-prompt")?.checked ?? false;
      if (hide) window.localStorage.setItem(HIDE_EXPORT_CHANGELOG_PROMPT_KEY, "true");
      dialog.remove();
      resolve(exportChangelog);
    };

    dialog.querySelector<HTMLButtonElement>("#confirm-changelog-export")?.addEventListener("click", () => finish(true));
    dialog.querySelector<HTMLButtonElement>("#skip-changelog-export")?.addEventListener("click", () => finish(false));
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Escape") finish(false);
    });
    document.body.append(dialog);
    dialog.querySelector<HTMLButtonElement>("#confirm-changelog-export")?.focus();
  });
}

async function launchTitleScreenPreview(): Promise<void> {
  if (!project || project.session.baseRom !== "BW2" || !hasExportBase) throw new Error("Load a Black 2 or White 2 ROM to preview the title.");
  const activeProject = project;
  const emulator = openTitleScreenEmulator();
  try {
    await scheduleSave.flush(activeProject);
    const romBytes = await exportModifiedRom(activeProject, { preserveOriginalLength: true });
    await emulator.launch({ romName: `${activeProject.session.romName.replace(/\.nds$/i, "")}-title-preview.nds`, romBytes });
  } catch (error) { emulator.close(); throw error; }
}

async function launchBattleEnvironmentTest(selection: BattleEnvironmentTestSelection): Promise<void> {
  if (!project) return;
  if (!hasExportBase) throw new Error("Reload the ROM before testing a battle environment.");
  const activeProject = project;
  const emulator = openTestBattleEmulator();
  try {
    await scheduleSave.flush(activeProject);
    const { romBytes, saveBytes } = await buildBattleEnvironmentTestDownloads(activeProject, selection);
    const name = `${activeProject.session.romName.replace(/\.nds$/i, "")}-battle-bg-${selection.backgroundIndex}`;
    await emulator.launch({ romName: `${name}.nds`, saveName: `${name}.dsv`,
      trainerId: selection.trainerId, opponentTrainerId: selection.trainerId,
      pokemonNames: activeProject.texts.banks.pokedex?.slice() ?? [],
      testLabel: `Background ${selection.backgroundIndex} · ${selection.platformIndex === undefined ? "Automatic platform" : `Platform ${selection.platformIndex}`} · Trainer ${selection.trainerId}`,
      romBytes, saveBytes });
  } catch (error) { emulator.close(); throw error; }
}

async function launchPwtTestBattle(selection: PwtBattleSelection): Promise<void> {
  if (!project || !hasExportBase) throw Error("Reconnect the source ROM to test this trainer.");
  const active = project;
  const emulator = openTestBattleEmulator({ mode: "pwt" });
  const name = `${active.session.romName || "pokeweb"}-pwt-${selection.tournamentId}-trainer-${selection.trainerId}`;
  try {
    await scheduleSave.flush(active);
    const download = await buildPwtTestBattle(active, selection);
    await emulator.launch({
      ...download, romName: `${name}.nds`, saveName: `${name}.dsv`,
      trainerId: selection.trainerId, testLabel: `PWT trainer #${selection.trainerId} · Round 1`,
      pokemonNames: active.texts.banks.pokedex?.slice() ?? [],
    });
  } catch (error) {
    emulator.close();
    throw error;
  }
}

async function launchTestBattle(trainerId: number, showdownText = "", rosterSource?: number, start?: TrainerBattleStart): Promise<void> {
  if (!project) return;
  if (!hasExportBase) throw new Error("This saved project does not include the original ROM bytes. Please load the ROM again before exporting.");

  const emulator = openTestBattleEmulator();
  const baseName = project.session.romName || "pokeweb";
  try {
    await scheduleSave.flush(project);
    const { romBytes, saveBytes } = await buildTestBattleDownloads(project, trainerId, { playerTeamText: showdownText, rosterSource, start, skipBwMenu: true });
    await emulator.launch({
      romName: `${baseName}-test-battle-trainer-${trainerId}.nds`,
      saveName: `${baseName}-test-battle-trainer-${trainerId}.sav`,
      trainerId,
      opponentTrainerId: trainerId,
      pokemonNames: project.texts.banks.pokedex?.slice() ?? [],
      testLabel: `trainer ${trainerId} test battle`,
      romBytes,
      saveBytes,
    });
  } catch (error) {
    emulator.close();
    throw error;
  }
}

async function launchQuickLaunch(): Promise<void> {
  if (!project) return;
  if (!hasExportBase) throw new Error("This saved project does not include the original ROM bytes. Please load the ROM again before exporting.");

  const activeProject = project;
  const playerTeamText = getTrainerTestBattleTeamText(activeProject, document);
  const emulator = openTestBattleEmulator();
  const baseName = activeProject.session.romName || "pokeweb";
  try {
    await scheduleSave.flush(activeProject);
    const { romBytes, saveBytes } = await buildQuickLaunchDownloads(activeProject, { playerTeamText, skipBwMenu: true });
    await emulator.launch({
      romName: `${baseName}-quick-launch.nds`,
      saveName: `${baseName}-quick-launch.dsv`,
      trainerId: 0,
      pokemonNames: activeProject.texts.banks.pokedex?.slice() ?? [],
      testLabel: "quick launch",
      romBytes,
      saveBytes,
    });
  } catch (error) {
    emulator.close();
    throw error;
  }
}

async function launchOverworldTestWarp(selection: OverworldTestWarpSelection, options: TestLocationOptions): Promise<string> {
  if (!project) throw new Error("Load a project before testing.");
  if (!hasExportBase) throw new Error("This saved project does not include the original ROM bytes. Please load the ROM again before exporting.");
  const activeProject = project;
  const emulator = openTestBattleEmulator({ mode: "field" });
  const name = `${activeProject.session.romName || "pokeweb"}-test-location-${selection.overworldId}-${selection.x}-${selection.y}`;
  try {
    await scheduleSave.flush(activeProject);
    const { romBytes, saveBytes, useWarp } = await buildOverworldTestWarpDownloads(activeProject, selection, options);
    const status = `Tile ${selection.x}, ${selection.y} · ${useWarp ? "Press Down to warp" : "Direct start"}`;
    await emulator.launch({
      romName: `${name}.nds`,
      saveName: `${name}.dsv`,
      trainerId: 0,
      pokemonNames: activeProject.texts.banks.pokedex?.slice() ?? [],
      testLabel: `Overworld ${selection.overworldId} · ${status}`,
      romBytes,
      saveBytes,
    });
    return status;
  } catch (error) {
    emulator.close();
    throw error;
  }
}

async function launchMoveTestBattle(moveId: number, scriptText: string): Promise<void> {
  if (!project) return;
  if (!hasExportBase) throw new Error("This saved project does not include the original ROM bytes. Please load the ROM again before exporting.");

  const emulator = openTestBattleEmulator();
  const baseName = project.session.romName || "pokeweb";
  try {
    await scheduleSave.flush(project);
    const { romBytes, saveBytes } = await buildMoveTestBattleDownloads(project, moveId, { moveAnimationScriptText: scriptText, skipBwMenu: true });
    await emulator.launch({
      romName: `${baseName}-test-move-${moveId}.nds`,
      saveName: `${baseName}-test-move-${moveId}.dsv`,
      trainerId: moveId,
      pokemonNames: project.texts.banks.pokedex?.slice() ?? [],
      testLabel: `move ${moveId} test battle`,
      romBytes,
      saveBytes,
    });
  } catch (error) {
    emulator.close();
    throw error;
  }
}

async function chooseRomSaveTarget(filename: string): Promise<SaveFileHandleLike | undefined | null> {
  const picker = (window as Window & { showSaveFilePicker?: (options: SaveFilePickerOptionsLike) => Promise<SaveFileHandleLike> }).showSaveFilePicker;
  if (!picker) return undefined;
  try {
    return await picker({
      suggestedName: filename,
      types: [
        {
          description: "Nintendo DS ROM",
          accept: { "application/octet-stream": [".nds"] },
        },
      ],
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  }
}

async function chooseRomSaveTargetForPreparedDownload(filename: string): Promise<SaveFileHandleLike | undefined | null> {
  try {
    return await chooseRomSaveTarget(filename);
  } catch (error) {
    console.warn("Save file picker failed after building the ROM; falling back to browser download.", error);
    window.alert(`The system save dialog failed, so Pokeweb will use the browser download flow instead.\n\n${errorMessage(error)}`);
    return undefined;
  }
}

async function writeBlobToSaveHandle(handle: SaveFileHandleLike, blob: Blob): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(blob);
  await writable.close();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function navigate(nextRoute: AppRoute): void {
  // The Overworlds tab goes back to the overworld last open (and the header it was opened from).
  if (nextRoute === "overworlds" && lastOverworld) {
    applyRouteState({ route: nextRoute, ...lastOverworld });
    return;
  }
  applyRouteState({ route: nextRoute, overworldId: activeOverworldId, overworldHeaderId: activeOverworldHeaderId });
}

function openOverworld(overworldId: number): void {
  if (!canVisit("overworlds")) return;
  applyRouteState({ route: "overworlds", overworldId });
}

function openMoveAnimation(moveId: number): void {
  if (!canVisit("moveAnimation")) return;
  applyRouteState({ route: "moveAnimation", moveAnimationMoveId: moveId });
}

function openPokemonSprites(speciesId: number, formIndex = 0): void {
  void openPokemonSpritesAsync(speciesId, formIndex);
}

function openTrainerSprites(trainerClassId: number): void {
  if (!canVisit("trainerSprites")) return;
  applyRouteState({ route: "trainerSprites", trainerSpriteClassId: trainerClassId });
}

function openPwanAnimations(speciesId: number): void {
  void openPwanAnimationsAsync(speciesId);
}

function canOpenPwanFromPokemon(): boolean {
  if (!project || !project.narcs.personal) return false;
  const status = getPwanRuntimeStatus(project);
  return status.supported && status.installed;
}

async function openPwanAnimationsAsync(speciesId: number): Promise<void> {
  const currentProject = project;
  if (!currentProject || !canOpenPwanFromPokemon()) return;
  try {
    await ensurePokemonSpriteNarcs(currentProject);
    if (project !== currentProject) return;
    applyRouteState({ route: "animatedSprites", pwanAnimationSpeciesId: speciesId });
  } catch (error) {
    window.alert(error instanceof Error ? error.message : String(error));
  }
}

async function openPokemonSpritesAsync(speciesId: number, formIndex = 0): Promise<void> {
  const currentProject = project;
  if (!currentProject) return;
  try {
    await ensurePokemonSpriteNarcs(currentProject);
    if (project !== currentProject) return;
    applyRouteState({ route: "pokemonSprites", pokemonSpriteSpeciesId: speciesId, pokemonSpriteFormIndex: formIndex });
  } catch (error) {
    window.alert(error instanceof Error ? error.message : String(error));
  }
}

/** BW1 marts live in overlay 21: attach the stored ROM bytes before rendering. */
async function renderBw1Marts(current: ProjectState, content: HTMLElement, onDirty: () => void): Promise<void> {
  const message = (text: string) => { content.innerHTML = `<div class="file-system-page"><div class="file-system-empty">${escapeHtml(text)}</div></div>`; };
  if (!current.originalRomBytes) {
    message("Loading marts...");
    try {
      const bytes = await loadActiveRomBytes();
      if (!bytes) throw new Error("Reload the ROM to edit Black / White marts.");
      current.originalRomBytes ??= bytes;
    } catch (error) {
      message(error instanceof Error ? error.message : String(error));
      return;
    }
    if (project !== current || route !== "marts" || !content.isConnected) return;
  }
  if (!bw1MartsSupported(current)) {
    message("This ROM's overlay 21 does not contain the Black / White shop tables.");
    return;
  }
  renderMartEditor(current, content, onDirty);
}

async function openVendorShopPage(current: ProjectState, content: HTMLElement, page: VendorShopPage, onDirty: () => void): Promise<void> {
  const message = (text: string) => { content.innerHTML = `<div class="file-system-page"><div class="file-system-empty">${escapeHtml(text)}</div></div>`; };
  try {
    if (!current.originalRomBytes) message("Loading shop data…");
    const bytes = current.originalRomBytes ?? (await activeRomMatchesProject(current) ? await loadActiveRomBytes() : undefined);
    if (project !== current || route !== page || !content.isConnected) return;
    if (!bytes) throw new Error("Reconnect the source ROM to edit shops.");
    if (page === "bpShops" && current.session.baseRom === "BW") current.originalRomBytes ??= bytes;
    renderVendorShopEditor(current, new NintendoDSRom(bytes, { fileData: "view" }), content, page, onDirty);
  } catch (error) {
    if (project === current && route === page && content.isConnected) message(error instanceof Error ? error.message : String(error));
  }
}

async function ensurePokemonSpriteNarcs(currentProject: ProjectState, includeBabySpecies = false): Promise<void> {
  if (currentProject.narcs.pokemon_sprites && currentProject.narcs.pokemon_icons && (!includeBabySpecies || currentProject.narcs.baby_species)) return;

  const bytes = currentProject.originalRomBytes ?? (await activeRomMatchesProject(currentProject) ? await loadActiveRomBytes() : undefined);
  if (project !== currentProject) return;
  if (!bytes) throw new Error("Reconnect the source ROM to load Pokémon graphics.");

  const rom = new NintendoDSRom(bytes, { fileData: "view" });
  let loaded = false;
  const errors: unknown[] = [];
  for (const definition of [
    { path: "a/0/0/4", name: "pokemon_sprites" as const },
    { path: "a/0/0/7", name: "pokemon_icons" as const },
    ...(includeBabySpecies ? [{ path: "a/0/2/0", name: "baby_species" as const }] : []),
  ]) {
    const { name, path } = definition;
    if (currentProject.narcs[name]) continue;
    try {
      const fileId = rom.fileId(path);
      const narc = new NARC(currentProject.fileSystem?.replacements?.[fileId] ?? rom.files[fileId]);
      currentProject.narcs[name] = createNarcStore(name, path, fileId, narc);
      currentProject.session.fileIds[name] = fileId;
      currentProject.session.blacklist = currentProject.session.blacklist.filter((excluded) => excluded !== name);
      loaded = true;
    } catch (error) {
      errors.push(error);
    }
  }
  if (loaded) await saveActiveProject(currentProject);
  if (errors.length) throw errors[0];
}

async function ensurePokemonFormAssets(): Promise<void> {
  const currentProject = project;
  if (!currentProject) return;
  await ensurePokemonSpriteNarcs(currentProject);
  if (project === currentProject && currentProject.session.baseRom === "BW2") await prepareBw2FormEvolutionCodeInjection(currentProject);
}

function renderUpload(root: HTMLElement): void {
  if (project && !hasExportBase && activeHomeTab === "upload") {
    renderSourceRomRecovery(root, project);
    return;
  }
  homeTabs = renderHome(root, {
    aboutPanelMarkup,
    initialTab: activeHomeTab,
    onSelect: (tab) => {
      activeHomeTab = tab;
      syncBrowserHistory(false);
      if (project && !hasExportBase && tab === "upload") renderApp();
    },
    openRom: openRomInEditor,
    beforeCompare: async () => {
      await finishActiveProjectSaves();
      project = undefined;
      syncProjectEditSubscription();
      dirty = false;
      hasExportBase = false;
      await clearActiveProject();
      renderDirtyIndicator();
    },
  });
}

export async function openRomInEditor(source: UploadSource, selectedNarcs: NarcName[], progress: (message: string) => void): Promise<void> {
  await finishActiveProjectSaves();
  const options = { selectedNarcs, resolveExternal };
  const next = source instanceof File
    ? await loadProjectFromRomFile(source, options, progress)
    : await loadProjectFromRomBytes(source.bytes, source.fileName, options, progress);
  resetActionChangelog(next);
  progress("Saving project in browser storage");
  await waitForNextPaint();
  if (next.romHistory) await replaceActiveProject(next);
  else await saveActiveProject(next);
  project = next;
  hydrateProject(next);
  dirty = false;
  rememberLocalRomPath(source instanceof File ? "" : source.path);
  hasExportBase = true;
  progress("Opening editor");
  activateEditor();
  applyRouteState({ route: defaultLoadedRoute() });
}

function renderSourceRomRecovery(root: HTMLElement, currentProject: ProjectState): void {
  root.innerHTML = `<section class="upload-page"><div class="upload-panel">
    <h1>Reconnect source ROM</h1>
    <p>The saved project is still here, but its source ROM is missing from this browser's storage. Select the same ROM to restore installation and export without discarding your edits.</p>
    <label class="upload-dropzone"><span>Select ${escapeHtml(currentProject.romInfo.fileName)}</span>
      <input id="reconnect-rom-input" type="file" accept=".nds" /></label>
    <div class="upload-status" id="reconnect-rom-status" role="alert"></div>
  </div></section>`;
  const input = root.querySelector<HTMLInputElement>("#reconnect-rom-input")!;
  const status = root.querySelector<HTMLElement>("#reconnect-rom-status")!;
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    input.disabled = true;
    try {
      if (await rejectUnsupportedRomFile(file)) return;
      status.textContent = "Checking source ROM…";
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (project !== currentProject) throw new Error("The active project changed; select the ROM again.");
      await reconnectActiveRom(currentProject, bytes, file.name);
      if (!await activeRomMatchesProject(currentProject)) throw new Error("The browser could not retain the source ROM. Check available browser storage.");
      hydrateProject(currentProject);
      hasExportBase = true;
      status.textContent = "Source ROM reconnected. Opening editor…";
      const returnRoute = missingRomReturnRoute ?? defaultLoadedRoute();
      missingRomReturnRoute = undefined;
      applyRouteState({ route: returnRoute }, { replace: true });
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      input.disabled = false;
      input.value = "";
    }
  });
}

function hydrateProject(nextProject: ProjectState | undefined): void {
  syncProjectEditSubscription();
  if (!nextProject) return;
  ensureActionChangelog(nextProject);
  nextProject.fileSystem ??= { replacements: {} };
  nextProject.fileSystem.replacements ??= {};
  nextProject.fileSystem.additions ??= {};
  nextProject.pwanAnimations ??= { overrides: [] };
  nextProject.pwanAnimations.dirty ??= false;
  nextProject.pwanAnimations.overrides ??= [];
  nextProject.pwanAnimations.nativeCarrierBackups ??= {};
  nextProject.trainerPwanAnimations ??= { overrides: [] };
  nextProject.trainerPwanAnimations.dirty ??= false;
  nextProject.trainerPwanAnimations.overrides ??= [];
  nextProject.patches ??= { dirtyOverlayIds: [], applied: {} };
  nextProject.patches.dirtyOverlayIds ??= [];
  nextProject.patches.applied ??= {};
  if (nextProject.narcs.headers && !nextProject.headers) {
    nextProject.headers = isGen4Project(nextProject)
      ? readOptionalNativeData(() => parseHeaders(nextProject)) ?? { count: 0, rows: {} }
      : parseHeaders(nextProject);
  }
  nextProject.docs ??= {
    romTitle: nextProject.session.romName,
    mastersheetMarkdown: `# ${nextProject.session.romName}\n\n`,
    trainerLocations: {},
    trainerDiffs: {},
    itemLocations: {},
    groundItemScriptMap: {},
  };
  nextProject.docs.romTitle ||= nextProject.session.romName;
  nextProject.docs.mastersheetMarkdown ??= `# ${nextProject.docs.romTitle || nextProject.session.romName}\n\n`;
  nextProject.docs.trainerLocations ??= {};
  nextProject.docs.trainerDiffs ??= {};
  nextProject.docs.itemLocations ??= {};
  nextProject.docs.groundItemScriptMap ??= {};
}

function syncDocumentTitle(currentProject: ProjectState | undefined = project): void {
  document.title = currentProject?.session.romName ? `Pokeweb - ${currentProject.session.romName}` : defaultDocumentTitle;
}

function loadedNarcNames(currentProject: ProjectState): NarcName[] {
  return Object.keys(currentProject.narcs).filter((name) => Boolean(currentProject.narcs[name as NarcName])) as NarcName[];
}

function hasAnyRomChanges(currentProject: ProjectState): boolean {
  if (currentProject.uiScreens && JSON.stringify(currentProject.uiScreens.draft) !== JSON.stringify(currentProject.uiScreens.applied)) return true;
  if(currentProject.systemShops&&JSON.stringify(currentProject.systemShops.document)!==JSON.stringify(currentProject.systemShops.applied))return true;
  if (currentProject.cgearButtons && JSON.stringify(currentProject.cgearButtons.document) !== JSON.stringify(currentProject.cgearButtons.applied ?? defaultCGearButtons(currentProject.session.baseRom === "BW" ? "BW" : "BW2"))) return true;
  if (dirty || currentProject.arm9Dirty || currentProject.tms?.dirty) return true;
  if ((currentProject.actionChangelog?.entries.length ?? 0) > 0) return true;
  if (Object.values(currentProject.narcs).some((store) => (store?.dirty.size ?? 0) > 0)) return true;
  if (currentProject.fileSystem && (Object.keys(currentProject.fileSystem.replacements).length > 0 || Object.keys(currentProject.fileSystem.additions ?? {}).length > 0)) return true;
  if (currentProject.pwanAnimations?.dirty || currentProject.pwanAnimations?.runtimeInstalled) return true;
  if (currentProject.trainerPwanAnimations?.dirty || currentProject.trainerPwanAnimations?.runtimeInstalled) return true;
  if ((currentProject.starters?.dirtyOverlayIds.length ?? 0) > 0) return true;
  if ((currentProject.patches?.dirtyOverlayIds.length ?? 0) > 0) return true;
  return false;
}

function canVisit(nextRoute: Exclude<AppRoute, "upload" | "debugNarcs" | "grottoOdds">): boolean {
  if (nextRoute === "mapStudio") return canOpenMapStudio();
  if (!project) return false;
  if (nextRoute === "academy") return hasExportBase && project.session.baseRom === "BW2";
  if (nextRoute === "bw2Scripts") return hasExportBase && project.session.baseRom === "BW2" && !isGen4Project(project) && Boolean(project.narcs.scripts);
  if (nextRoute === "changelog") return true;
  if (nextRoute === "megaAnimation") return canUseAiFeatures() && listedMegaEvolutionDll(project);
  if (nextRoute === "cgearButtons") return (project.session.baseRom === "BW" || project.session.baseRom === "BW2") && hasExportBase;
  if (nextRoute === "flagReference") return project.session.baseRom === "BW" || project.session.baseRom === "BW2";
  if (nextRoute === "obedienceCaps") return hasExportBase && supportsObedienceCaps(project);
  if (nextRoute === "systemShops") return project.session.baseRom === "BW2" && hasExportBase;
  if (nextRoute === "bpShops" || nextRoute === "specialVendors") return hasExportBase && isGen5Project(project);
  if (nextRoute === "joinAvenueShops") return hasExportBase && project.session.baseRom === "BW2";
  if (nextRoute === "blackCityMarket") return hasExportBase && project.session.baseVersion === "B";
  if (nextRoute === "uiScreens") return canUseAiFeatures() && project.session.baseRom === "BW2" && hasExportBase;
  if (nextRoute === "customUi") return false;
  if (nextRoute === "titleScreen") return project.session.baseRom === "BW2" && hasExportBase;
  if (nextRoute === "trainerMusic") return isGen5Project(project);
  if (nextRoute === "docGenerators") return true;
  if (nextRoute === "mastersheet") {
    return (project.session.baseRom === "BW" || project.session.baseRom === "BW2") && mastersheetRequirements().every((name) => project?.narcs[name]);
  }
  if (nextRoute === "fileSystem" || nextRoute === "launcherTitle") return hasExportBase;
  if (nextRoute === "codeInjection") return hasExportBase && (project.session.baseRom === "BW" || project.session.baseRom === "BW2");
  if (nextRoute === "followingPokemon") return hasExportBase && project.session.baseRom === "BW2" && (project.session.baseVersion === "B2" || project.session.baseVersion === "W2");
  if (nextRoute === "music") return hasExportBase && (
    (project.session.baseRom === "BW" && (project.session.baseVersion === "B" || project.session.baseVersion === "W"))
    || (project.session.baseRom === "BW2" && (project.session.baseVersion === "B2" || project.session.baseVersion === "W2"))
  );
  if (nextRoute === "patches") return hasExportBase && (project.session.baseRom === "BW" || project.session.baseRom === "BW2");
  if (nextRoute === "maps3d") return Boolean(project.headers && hasExportBase);
  if (nextRoute === "matrixEditor") return canUseMatrixEditor(project, hasExportBase);
  if (nextRoute === "buildings") return isGen5Project(project) && hasExportBase;
  if (nextRoute === "cutscenes" || nextRoute === "field-scenes") return canUseAiFeatures() && project.session.baseVersion === "W2" && project.romInfo.idCode === "IRDO" && hasExportBase;
  if (nextRoute === "weather") return project.session.baseRom === "BW2" && EDITOR_REQUIREMENTS.weather.every((name) => project?.narcs[name]);
  if (nextRoute === "flyDestinations") return project.session.baseRom === "BW2" && hasExportBase && Boolean(project.narcs.headers);
  if (nextRoute === "townMap") return project.session.baseRom === "BW2" && hasExportBase && Boolean(project.narcs.headers);
  if (nextRoute === "weatherGraphics") return project.session.baseRom === "BW2" && hasExportBase;
  if (nextRoute === "trainerSprites") return (project.session.baseRom === "BW" || project.session.baseRom === "BW2") && Boolean(project.narcs.trdata);
  if (nextRoute === "playerBackSprite") return project.session.baseRom === "BW2" && hasExportBase;
  if (nextRoute === "animatedSprites") {
    const status = getPwanRuntimeStatus(project);
    return Boolean(project.narcs.personal) && status.supported && status.installed;
  }
  if (nextRoute === "fieldRecipes") return (project.session.baseRom === "BW" || project.session.baseRom === "BW2") && Boolean(project.narcs.moves && project.narcs.message_texts);
  if (nextRoute === "abilities") return supportsAbilityEditor(project) && Boolean(project.narcs.personal && project.narcs.message_texts);
  if (nextRoute === "types") {
    return (project.session.baseRom === "BW" || project.session.baseRom === "BW2") && Boolean(project.narcs.type_chart || project.overlays[typeChartOverlayId(project)]);
  }
  if (nextRoute === "tutorMoves") return project.session.baseRom === "BW2" && Boolean(project.narcs.tutor_moves || project.overlays[36]);
  if (nextRoute === "moveEffectHandlers") {
    return (
      (project.session.baseRom === "BW" || project.session.baseRom === "BW2") &&
      Boolean(project.narcs.moves) &&
      Boolean(project.narcs.move_effects_table || project.overlays[moveEffectHandlerOverlayId(project)])
    );
  }
  if (nextRoute === "facilities" && project.session.baseRom !== "BW2") return false;
  if (nextRoute === "facilities") {
    const hasFacilityData = Boolean(project.narcs.subway_sets || project.narcs.pwt_sets_0 || project.narcs.pwt_sets_3 || project.narcs.pwt_sets_6 || project.narcs.pwt_sets_7);
    return (
      Boolean(project.narcs.regulations) ||
      (EDITOR_REQUIREMENTS.facilities.every((name) => project?.narcs[name]) && hasFacilityData)
    );
  }
  if (nextRoute === "pwt") return project.session.baseRom === "BW2" && EDITOR_REQUIREMENTS.pwt.every((name) => project?.narcs[name]) && Boolean(project.narcs.message_texts);
  if (nextRoute === "wbtFacilities" && project.session.baseRom !== "BW2") return false;
  if (nextRoute === "wbtFacilities") {
    return EDITOR_REQUIREMENTS.wbtFacilities.every((name) => project?.narcs[name]) && Boolean(project.narcs.wbt_sets || project.narcs.wbt_trainers || project.narcs.wbt_area_pools);
  }
  // The ROM bytes are loaded when the page opens (browser projects keep them in storage).
  if (nextRoute === "marts" && project.session.baseRom === "BW") return hasExportBase && (project.session.baseVersion === "B" || project.session.baseVersion === "W") && Boolean(project.texts.banks.items?.length);
  if ((nextRoute === "marts" || nextRoute === "grottos") && project.session.baseRom !== "BW2") return false;
  if (nextRoute === "pokedex" && !isGen5Project(project)) return false;
  if (nextRoute === "dexAreas" && !(hasExportBase && (project.session.baseVersion === "B2" || project.session.baseVersion === "W2"))) return false;
  if (nextRoute === "phenomena" && !(hasExportBase && ["B", "W", "B2", "W2"].includes(project.session.baseVersion))) return false;
  const editorRoute = nextRoute as Exclude<AppRoute, "upload" | "fileSystem" | "codeInjection" | "followingPokemon" | "patches" | "debugNarcs" | "grottoOdds" | "docGenerators" | "mastersheet" | "maps3d" | "changelog" | "tutorMoves">;
  return EDITOR_REQUIREMENTS[editorRoute].every((name) => project?.narcs[name]);
}

function mastersheetRequirements(): NarcName[] {
  return ["personal", "learnsets", "moves", "items", "trdata", "trpok", "encounters"];
}

function navItem(nextRoute: Exclude<AppRoute, "upload" | "debugNarcs" | "grottoOdds" | "pokemonSprites">, label: string, overworldId?: number): string {
  const enabled = canVisit(nextRoute);
  const requirements =
    nextRoute === "docGenerators"
      ? []
      : nextRoute === "mastersheet"
        ? mastersheetRequirements()
      : nextRoute === "fileSystem"
        ? ([] as NarcName[])
      : nextRoute === "codeInjection" || nextRoute === "followingPokemon"
        ? ([] as NarcName[])
      : nextRoute === "music"
        ? ([] as NarcName[])
      : nextRoute === "patches"
        ? ([] as NarcName[])
      : nextRoute === "maps3d"
        ? ([] as NarcName[])
      : nextRoute === "changelog"
        ? ([] as NarcName[])
      : nextRoute === "tutorMoves"
        ? ([] as NarcName[])
      : EDITOR_REQUIREMENTS[nextRoute as Exclude<AppRoute, "upload" | "fileSystem" | "codeInjection" | "followingPokemon" | "patches" | "debugNarcs" | "grottoOdds" | "docGenerators" | "mastersheet" | "maps3d" | "changelog" | "tutorMoves">];
  const missing = enabled
    ? ""
    : nextRoute === "launcherTitle"
      ? ` title="Reload the ROM before opening Launcher Title"`
    : nextRoute === "fileSystem"
      ? ` title="Reload the ROM before opening File System"`
    : nextRoute === "codeInjection"
      ? ` title="${project?.session.baseRom === "BW" || project?.session.baseRom === "BW2" ? "Reload the ROM before opening Code Injection" : "Code Injection is currently Gen V only"}"`
    : nextRoute === "followingPokemon"
      ? ` title="${project?.session.baseRom === "BW2" ? "Reload the ROM before opening Following Pokémon" : "Following Pokémon supports Black 2 and White 2 projects"}"`
    : nextRoute === "music"
      ? ` title="${project?.session.baseRom === "BW" || project?.session.baseRom === "BW2" ? "Reload the ROM before opening Music" : "Music replacement supports US Black, White, Black 2 and White 2"}"`
    : nextRoute === "patches"
      ? ` title="Reload the ROM before opening Patches"`
    : nextRoute === "marts" && project?.session.baseRom === "BW"
      ? ` title="Reload the ROM before opening Marts"`
    : nextRoute === "obedienceCaps"
      ? ` title="Reconnect the source ROM to edit obedience caps"`
    : nextRoute === "cutscenes" || nextRoute === "field-scenes"
      ? ` title="Native cutscenes currently require a US White 2 source ROM"`
      : nextRoute === "maps3d"
        ? ` title="${project?.headers ? "Reload the ROM before opening Maps 3D" : "Missing parsed headers"}"`
      : nextRoute === "buildings"
        ? ` title="${project && isGen5Project(project) ? "Reload the ROM before opening Buildings" : "The building library currently supports BW and BW2"}"`
      : nextRoute === "mastersheet"
        ? ` title="${project?.session.baseRom === "BW" || project?.session.baseRom === "BW2" ? `Missing: ${requirements.filter((name) => !project?.narcs[name]).join(", ")}` : "Mastersheet generation is currently Gen 5-only"}"`
      : nextRoute === "animatedSprites"
        ? ` title="${project && ["B", "W", "B2", "W2"].includes(project.session.baseVersion) ? "Load Personal Data and install PWAN GIF Support from Code Injection" : "Animated Sprites supports stock US Black, White, Black 2 and White 2"}"`
        : nextRoute === "types"
          ? ` title="${project?.session.baseRom === "BW" || project?.session.baseRom === "BW2" ? "Load the Moves NARC to extract the type chart overlay" : "Type chart editing is currently Gen V-only"}"`
        : nextRoute === "tutorMoves"
          ? ` title="${project?.session.baseRom === "BW2" ? "Load Tutor Moves, Moves, or Grottos to extract overlay 36" : "Tutor move editing is currently BW2-only"}"`
        : nextRoute === "moveEffectHandlers"
          ? ` title="${project?.session.baseRom === "BW" || project?.session.baseRom === "BW2" ? "Load the Moves NARC to extract the effect handler table" : "Move effect handlers are currently Gen 5-only"}"`
        : nextRoute === "facilities"
          ? ` title="${project?.session.baseRom === "BW2" ? "Load Moves, Items, and at least one facility set NARC" : "Battle facility editing is currently BW2-only"}"`
        : nextRoute === "pwt"
          ? ` title="${project?.session.baseRom === "BW2" ? "Load Moves and Items" : "The World Tournament is in Black 2 and White 2 only"}"`
        : nextRoute === "wbtFacilities"
          ? ` title="${project?.session.baseRom === "BW2" ? "Load Moves, Items, and Black Tower / White Treehollow facility NARCs" : "Battle facility editing is currently BW2-only"}"`
          : ` title="Missing: ${requirements.filter((name) => !project?.narcs[name]).join(", ")}"`;
  const active =
    route === nextRoute ||
    (nextRoute === "trainers" && (route === "trainerSprites" || route === "playerBackSprite"));
  return `<a class="header-item ${active ? "-active" : ""} ${enabled ? "" : "disabled"}" href="${routeUrl(nextRoute, overworldId ?? activeOverworldId)}" ${enabled ? `data-route="${nextRoute}"${overworldId !== undefined ? ` data-overworld-id="${overworldId}"` : ""}` : ""}${missing}>${label}</a>`;
}

function safeRoute(nextRoute: AppRoute): AppRoute {
  if (nextRoute === "mapStudio") return canOpenMapStudio() ? nextRoute : "upload";
  if (!project || nextRoute === "upload" || nextRoute === "debugNarcs") return nextRoute;
  if (nextRoute === "grottoOdds") return canVisit("grottos") ? nextRoute : safeRoute("grottos");
  if (nextRoute === "overworlds" && activeOverworldId === undefined) return safeRoute("headers");
  if (nextRoute === "pokemonSprites" && activePokemonSpriteSpeciesId === undefined) return safeRoute("pokemon");
  if (nextRoute === "trainerSprites" && activeTrainerSpriteClassId === undefined) return safeRoute("trainers");
  if (canVisit(nextRoute)) return nextRoute;
  return canVisit("headers") ? "headers" : "debugNarcs";
}

function defaultLoadedRoute(): AppRoute {
  if (project?.narcs.personal && canVisit("pokemon")) return "pokemon";
  return canVisit("headers") ? "headers" : "debugNarcs";
}

function scriptFileRouteKey(project: ProjectState): string {
  return `${SCRIPT_FILE_ROUTE_KEY}:${project.romInfo.idCode}:${project.romInfo.fileName}`;
}

function restoreScriptFile(requested?: number): void {
  const files = project?.narcs.scripts?.rawFiles;
  if (!project || project.session.baseRom !== "BW2" || !files?.length) return;
  const current = project.bw2ScriptEditor?.selectedFileId;
  const stored = storedRouteId(scriptFileRouteKey(project));
  const selected = [requested, current, stored].find(id => id !== undefined && Number.isSafeInteger(id) && id >= 0 && id < files.length);
  if (selected !== undefined) (project.bw2ScriptEditor ??= { drafts: {} }).selectedFileId = selected;
}

function selectOverworld(overworldId?: number, headerId?: number): void {
  const files = project?.narcs.overworlds?.rawFiles;
  activeOverworldId = overworldId !== undefined && Number.isSafeInteger(overworldId) && overworldId >= 0 &&
    (!files || overworldId < files.length) ? overworldId : undefined;
  const headers = project?.headers?.rows;
  const header = headerId === undefined ? undefined : headers?.[headerId + 1];
  activeOverworldHeaderId = activeOverworldId !== undefined && (!headers || (header && Number(header.overworlds_id ?? header.map_id) === activeOverworldId)) ? headerId : undefined;
}

function applyRouteState(nextState: AppHistoryState, options: { replace?: boolean; fromHistory?: boolean } = {}): void {
  const requestedRoute = nextState.route;
  if (
    requestedRoute !== "upload" &&
    requestedRoute !== "debugNarcs" &&
    requestedRoute !== "grottoOdds" &&
    !canVisit(requestedRoute)
  )
    return;
  if (requestedRoute === "grottoOdds" && !canVisit("grottos")) return;

  activeHomeTab = homeTabOrDefault(nextState.homeTab);
  const returningToOverworld = requestedRoute === "overworlds" && nextState.overworldId === undefined;
  selectOverworld(returningToOverworld ? lastOverworld?.overworldId : nextState.overworldId,
    returningToOverworld ? lastOverworld?.overworldHeaderId : nextState.overworldHeaderId);
  if (requestedRoute === "bw2Scripts") restoreScriptFile(nextState.scriptFileId);
  if (nextState.headerRowId !== undefined) activeHeaderRowId = nextState.headerRowId;
  if (nextState.pwtView !== undefined) activePwtView = nextState.pwtView;
  if (nextState.subwayView !== undefined) activeSubwayView = nextState.subwayView;
  activeMapZoneId = nextState.mapZoneId;
  activeCutsceneSequenceId = nextState.cutsceneSequenceId;
  activeCutsceneSceneId = nextState.cutsceneSceneId;
  activeMatrixHeaderId = nextState.matrixHeaderId;
  activeMapId = nextState.mapId;
  activeMapMatrixCell = nextState.mapMatrixCell;
  activeMoveAnimationMoveId = nextState.moveAnimationMoveId;
  activePokemonSpriteSpeciesId = nextState.pokemonSpriteSpeciesId;
  activePokemonSpriteFormIndex = nextState.pokemonSpriteFormIndex ?? 0;
  activeTrainerSpriteClassId = nextState.trainerSpriteClassId;
  activePwanAnimationSpeciesId = nextState.pwanAnimationSpeciesId;
  route = safeRoute(project ? requestedRoute : "upload");
  if (route === "overworlds" && activeOverworldId !== undefined) lastOverworld = { overworldId: activeOverworldId, overworldHeaderId: activeOverworldHeaderId };
  syncRouteStorage();
  if (!options.fromHistory) syncBrowserHistory(options.replace ?? false);
  renderApp();
}

function syncRouteStorage(): void {
  window.localStorage.setItem(ROUTE_KEY, route);
  const overworldId = activeOverworldId ?? lastOverworld?.overworldId;
  if (overworldId !== undefined) window.localStorage.setItem(OVERWORLD_ROUTE_KEY, String(overworldId));
  else window.localStorage.removeItem(OVERWORLD_ROUTE_KEY);
  const headerId = activeOverworldId === undefined ? lastOverworld?.overworldHeaderId : activeOverworldHeaderId;
  if (headerId !== undefined) window.localStorage.setItem(OVERWORLD_HEADER_ROUTE_KEY, String(headerId));
  else window.localStorage.removeItem(OVERWORLD_HEADER_ROUTE_KEY);
  const scriptFileId = project?.bw2ScriptEditor?.selectedFileId;
  if (project && scriptFileId !== undefined) window.localStorage.setItem(scriptFileRouteKey(project), String(scriptFileId));
  if (activeMoveAnimationMoveId !== undefined) window.localStorage.setItem(MOVE_ANIMATION_ROUTE_KEY, String(activeMoveAnimationMoveId));
  else window.localStorage.removeItem(MOVE_ANIMATION_ROUTE_KEY);
  if (activeTrainerSpriteClassId !== undefined) window.localStorage.setItem(TRAINER_SPRITE_ROUTE_KEY, String(activeTrainerSpriteClassId));
  else window.localStorage.removeItem(TRAINER_SPRITE_ROUTE_KEY);
  if (activePwanAnimationSpeciesId !== undefined) window.localStorage.setItem(PWAN_ANIMATION_ROUTE_KEY, String(activePwanAnimationSpeciesId));
  else window.localStorage.removeItem(PWAN_ANIMATION_ROUTE_KEY);
}

function syncBrowserHistory(replace: boolean): void {
  const state = currentHistoryState();
  const url = routeUrl(
    state.route,
    state.overworldId,
    state.moveAnimationMoveId,
    state.pokemonSpriteSpeciesId,
    state.pokemonSpriteFormIndex,
    state.trainerSpriteClassId,
    state.pwanAnimationSpeciesId,
    state.mapZoneId,
    state.mapId,
    state.overworldHeaderId,
    state.mapMatrixCell,
    state.cutsceneSequenceId,
    state.cutsceneSceneId,
  );
  if (replace) window.history.replaceState(state, "", url);
  else window.history.pushState(state, "", url);
}

function currentHistoryState(): AppHistoryState {
  if (route === "upload") return { route, homeTab: activeHomeTab };
  if (route === "matrixEditor") return { route, matrixHeaderId: activeMatrixHeaderId };
  if (route === "headers") return { route, headerRowId: activeHeaderRowId };
  if (route === "pwt") return { route, pwtView: activePwtView };
  if (route === "facilities") return { route, subwayView: activeSubwayView };
  if (route === "overworlds") return { route, overworldId: activeOverworldId, overworldHeaderId: activeOverworldHeaderId };
  if (route === "bw2Scripts") return { route, scriptFileId: project?.bw2ScriptEditor?.selectedFileId };
  if (route === "maps3d") return { route, mapZoneId: activeMapZoneId, mapId: activeMapId, mapMatrixCell: activeMapMatrixCell };
  if (route === "cutscenes") return { route, cutsceneSequenceId: activeCutsceneSequenceId, cutsceneSceneId: activeCutsceneSceneId };
  if (route === "moveAnimation") return { route, moveAnimationMoveId: activeMoveAnimationMoveId };
  if (route === "pokemonSprites") return { route, pokemonSpriteSpeciesId: activePokemonSpriteSpeciesId, pokemonSpriteFormIndex: activePokemonSpriteFormIndex };
  if (route === "trainerSprites") return { route, trainerSpriteClassId: activeTrainerSpriteClassId };
  if (route === "animatedSprites" && activePwanAnimationSpeciesId !== undefined) return { route, pwanAnimationSpeciesId: activePwanAnimationSpeciesId };
  return { route };
}

function routeUrl(
  nextRoute: AppRoute,
  overworldId = activeOverworldId,
  moveAnimationMoveId = activeMoveAnimationMoveId,
  pokemonSpriteSpeciesId = activePokemonSpriteSpeciesId,
  pokemonSpriteFormIndex = activePokemonSpriteFormIndex,
  trainerSpriteClassId = activeTrainerSpriteClassId,
  pwanAnimationSpeciesId = activePwanAnimationSpeciesId,
  mapZoneId?: number,
  mapId?: number,
  overworldHeaderId?: number,
  mapMatrixCell?: Map3dMatrixCell,
  cutsceneSequenceId?: number,
  cutsceneSceneId?: string,
): string {
  if (nextRoute === "upload") return homeTabUrl(activeHomeTab);
  if (nextRoute === "matrixEditor" && activeMatrixHeaderId !== undefined) return `#matrixEditor/header/${activeMatrixHeaderId}`;
  // The URL shows the header ID users see (row - 1).
  if (nextRoute === "headers" && activeHeaderRowId !== undefined) return `#headers/${activeHeaderRowId - 1}`;
  if (nextRoute === "pwt" && activePwtView) return `#pwt/${activePwtView}`;
  if (nextRoute === "facilities" && activeSubwayView) return `#facilities/${activeSubwayView}`;
  if (nextRoute === "cutscenes" && cutsceneSceneId) return `#cutscenes/scene/${encodeURIComponent(cutsceneSceneId)}`;
  if (nextRoute === "cutscenes" && cutsceneSequenceId !== undefined) return `#cutscenes/${cutsceneSequenceId}`;
  if (nextRoute === "overworlds" && overworldId !== undefined) return `#overworlds/${overworldId}${overworldHeaderId === undefined ? "" : `/${overworldHeaderId}`}`;
  if (nextRoute === "bw2Scripts" && project?.bw2ScriptEditor?.selectedFileId !== undefined) return `#bw2Scripts/${project.bw2ScriptEditor.selectedFileId}`;
  if (nextRoute === "maps3d" && mapMatrixCell) return `#maps3d/matrix/${mapMatrixCell.matrixId}/${mapMatrixCell.x}/${mapMatrixCell.y}`;
  if (nextRoute === "maps3d" && mapZoneId !== undefined) return `#maps3d/${mapZoneId}${mapId === undefined ? "" : `/${mapId}`}`;
  if (nextRoute === "moveAnimation" && moveAnimationMoveId !== undefined) return `#moveAnimation/${moveAnimationMoveId}`;
  if (nextRoute === "pokemonSprites" && pokemonSpriteSpeciesId !== undefined) {
    return `#pokemonSprites/${pokemonSpriteSpeciesId}/${pokemonSpriteFormIndex}`;
  }
  if (nextRoute === "trainerSprites" && trainerSpriteClassId !== undefined) return `#trainerSprites/${trainerSpriteClassId}`;
  if (nextRoute === "animatedSprites" && pwanAnimationSpeciesId !== undefined) return `#animatedSprites/${pwanAnimationSpeciesId}`;
  if (nextRoute === "starters") return "#scriptedpkmn";
  return `#${nextRoute}`;
}

function routeStateFromUrl(): AppHistoryState | undefined {
  const hash = window.location.hash.replace(/^#/u, "");
  if (!hash) return undefined;
  const [rawRouteName, idText, extraText, xText, yText] = hash.split("/");
  const routeName = rawRouteName === "scriptedpkmn" ? "starters" : rawRouteName;
  if (!isAppRoute(routeName)) return undefined;
  const id = idText === undefined ? undefined : Number(idText);
  const formIndex = extraText === undefined ? undefined : Number(extraText);
  return {
    route: routeName,
    homeTab: homeTabFromHash(window.location.hash),
    cutsceneSequenceId: routeName === "cutscenes" && Number.isSafeInteger(id) && id! > 0 ? id : undefined,
    cutsceneSceneId: routeName === "cutscenes" && idText === "scene" && extraText && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(extraText) ? extraText : undefined,
    matrixHeaderId: routeName === "matrixEditor" && idText === "header" && Number.isSafeInteger(formIndex) && formIndex! >= 0 ? formIndex : undefined,
    headerRowId: routeName === "headers" && Number.isSafeInteger(id) && id! >= 0 ? id! + 1 : undefined,
    pwtView: routeName === "pwt" && idText && /^[a-z0-9-]{1,12}$/u.test(idText) ? idText : undefined,
    subwayView: routeName === "facilities" && idText && /^[a-z0-9-]{1,12}$/u.test(idText) ? idText : undefined,
    overworldId: routeName === "overworlds" && Number.isSafeInteger(id) ? id : undefined,
    overworldHeaderId: routeName === "overworlds" && Number.isSafeInteger(formIndex) && formIndex! >= 0 ? formIndex : undefined,
    scriptFileId: routeName === "bw2Scripts" && idText && /^\d+$/u.test(idText) && Number.isSafeInteger(id) ? id : undefined,
    mapZoneId: routeName === "maps3d" && Number.isSafeInteger(id) && id! >= 0 ? id : undefined,
    mapId: routeName === "maps3d" && idText !== "matrix" && Number.isSafeInteger(formIndex) && formIndex! >= 0 ? formIndex : undefined,
    mapMatrixCell: routeName === "maps3d" && idText === "matrix" ? validMapMatrixCell({ matrixId: Number(extraText), x: Number(xText), y: Number(yText) }) : undefined,
    moveAnimationMoveId: routeName === "moveAnimation" && Number.isSafeInteger(id) ? id : undefined,
    pokemonSpriteSpeciesId: routeName === "pokemonSprites" && Number.isSafeInteger(id) ? id : undefined,
    pokemonSpriteFormIndex: routeName === "pokemonSprites" && Number.isSafeInteger(formIndex) ? formIndex : undefined,
    trainerSpriteClassId: routeName === "trainerSprites" && Number.isSafeInteger(id) ? id : undefined,
    pwanAnimationSpeciesId: routeName === "animatedSprites" && Number.isSafeInteger(id) ? id : undefined,
  };
}

function storedRouteId(key: string): number | undefined {
  const value = window.localStorage.getItem(key);
  if (value === null || !/^\d+$/u.test(value)) return undefined;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : undefined;
}

function routeStateFromStorage(): AppHistoryState {
  const savedRoute = window.localStorage.getItem(ROUTE_KEY);
  const routeName = isAppRoute(savedRoute) ? savedRoute : project ? "headers" : "upload";
  const savedOverworldId = storedRouteId(OVERWORLD_ROUTE_KEY);
  const savedMoveAnimationMoveIdText = window.localStorage.getItem(MOVE_ANIMATION_ROUTE_KEY);
  const savedMoveAnimationMoveId = savedMoveAnimationMoveIdText === null ? undefined : Number(savedMoveAnimationMoveIdText);
  const savedTrainerSpriteClassIdText = window.localStorage.getItem(TRAINER_SPRITE_ROUTE_KEY);
  const savedTrainerSpriteClassId = savedTrainerSpriteClassIdText === null ? undefined : Number(savedTrainerSpriteClassIdText);
  const savedPwanAnimationSpeciesIdText = window.localStorage.getItem(PWAN_ANIMATION_ROUTE_KEY);
  const savedPwanAnimationSpeciesId = savedPwanAnimationSpeciesIdText === null ? undefined : Number(savedPwanAnimationSpeciesIdText);
  return {
    route: routeName,
    overworldId: savedOverworldId,
    overworldHeaderId: savedOverworldId === undefined ? undefined : storedRouteId(OVERWORLD_HEADER_ROUTE_KEY),
    scriptFileId: project ? storedRouteId(scriptFileRouteKey(project)) : undefined,
    moveAnimationMoveId: Number.isSafeInteger(savedMoveAnimationMoveId) ? savedMoveAnimationMoveId : undefined,
    trainerSpriteClassId: Number.isSafeInteger(savedTrainerSpriteClassId) ? savedTrainerSpriteClassId : undefined,
    pwanAnimationSpeciesId: Number.isSafeInteger(savedPwanAnimationSpeciesId) ? savedPwanAnimationSpeciesId : undefined,
  };
}

function routeStateFromHistory(value: unknown): AppHistoryState | undefined {
  if (!value || typeof value !== "object") return undefined;
  const maybe = value as Partial<AppHistoryState>;
  if (!isAppRoute(maybe.route)) return undefined;
  return {
    route: maybe.route,
    homeTab: maybe.route === "upload" ? homeTabOrDefault(maybe.homeTab) : undefined,
    cutsceneSequenceId: Number.isSafeInteger(maybe.cutsceneSequenceId) && maybe.cutsceneSequenceId! > 0 ? maybe.cutsceneSequenceId : undefined,
    cutsceneSceneId: typeof maybe.cutsceneSceneId === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(maybe.cutsceneSceneId) ? maybe.cutsceneSceneId : undefined,
    matrixHeaderId: Number.isSafeInteger(maybe.matrixHeaderId) && maybe.matrixHeaderId! >= 0 ? maybe.matrixHeaderId : undefined,
    overworldId: Number.isSafeInteger(maybe.overworldId) ? maybe.overworldId : undefined,
    overworldHeaderId: Number.isSafeInteger(maybe.overworldHeaderId) && maybe.overworldHeaderId! >= 0 ? maybe.overworldHeaderId : undefined,
    scriptFileId: Number.isSafeInteger(maybe.scriptFileId) && maybe.scriptFileId! >= 0 ? maybe.scriptFileId : undefined,
    mapZoneId: Number.isSafeInteger(maybe.mapZoneId) && maybe.mapZoneId! >= 0 ? maybe.mapZoneId : undefined,
    mapId: Number.isSafeInteger(maybe.mapId) && maybe.mapId! >= 0 ? maybe.mapId : undefined,
    mapMatrixCell: validMapMatrixCell(maybe.mapMatrixCell),
    moveAnimationMoveId: Number.isSafeInteger(maybe.moveAnimationMoveId) ? maybe.moveAnimationMoveId : undefined,
    pokemonSpriteSpeciesId: Number.isSafeInteger(maybe.pokemonSpriteSpeciesId) ? maybe.pokemonSpriteSpeciesId : undefined,
    pokemonSpriteFormIndex: Number.isSafeInteger(maybe.pokemonSpriteFormIndex) ? maybe.pokemonSpriteFormIndex : undefined,
    trainerSpriteClassId: Number.isSafeInteger(maybe.trainerSpriteClassId) ? maybe.trainerSpriteClassId : undefined,
    pwanAnimationSpeciesId: Number.isSafeInteger(maybe.pwanAnimationSpeciesId) ? maybe.pwanAnimationSpeciesId : undefined,
    pwtView: maybe.route === "pwt" && typeof maybe.pwtView === "string" && /^[a-z0-9-]{1,12}$/u.test(maybe.pwtView) ? maybe.pwtView : undefined,
    subwayView: maybe.route === "facilities" && typeof maybe.subwayView === "string" && /^[a-z0-9-]{1,12}$/u.test(maybe.subwayView) ? maybe.subwayView : undefined,
  };
}

function validMapMatrixCell(value: unknown): Map3dMatrixCell | undefined {
  if (!value || typeof value !== "object") return undefined;
  const cell = value as Map3dMatrixCell;
  return [cell.matrixId, cell.x, cell.y].every(id => Number.isSafeInteger(id) && id >= 0)
    ? { matrixId: cell.matrixId, x: cell.x, y: cell.y } : undefined;
}

function isAppRoute(value: unknown): value is AppRoute {
  return typeof value === "string" && APP_ROUTES.includes(value as AppRoute);
}

function renderDirtyIndicator(): void {
  const headerStatus = appRoot.querySelector<HTMLElement>("#header-status");
  if (headerStatus) {
    headerStatus.innerHTML = (autosaveError
      ? `<span role="alert">Autosave failed: ${escapeHtml(autosaveError)} <button type="button" data-retry-autosave>Retry</button></span>` : "");
    headerStatus.querySelector<HTMLButtonElement>("[data-retry-autosave]")?.addEventListener("click", () => {
      if (!project) return;
      const current = project;
      void scheduleSave.flush(current).catch(error => { if (project === current) { autosaveError = errorMessage(error); renderDirtyIndicator(); } });
    });
  }

  appRoot.querySelector(".project-menu")?.classList.toggle("-dirty", dirty);
  const exportLink = appRoot.querySelector<HTMLElement>("[data-export-rom]");
  if (exportLink && !romExportInProgress) exportLink.textContent = romExportLabel();

  const debugLink = appRoot.querySelector<HTMLAnchorElement>("[data-route='debugNarcs']");
  if (debugLink && project) debugLink.textContent = `Debug (${getCachedRecordCount(project)})`;
}

