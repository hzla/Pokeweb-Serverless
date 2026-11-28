import { publicAsset } from "./assetUrl";
import { supportsAbilityEditor } from "./pokeweb/abilityEffectsModel";
import { renderAbilityEditor } from "./ui/abilityEditor";
import "./styles/flagReference.css";
import { renderFlagReference } from "./ui/flagReference";
import { supportsObedienceCaps } from "./pokeweb/obedienceCapsModel";
import { renderObedienceCapsEditor } from "./ui/obedienceCapsEditor";
import "./styles/cgearButtons.css";
import "./styles/systemShops.css";
import { renderSystemShopsEditor } from "./ui/systemShopsEditor";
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
import { applyAiFeaturesParam, canUseAiFeatures } from "./pokeweb/aiFeatureAccess";
import "./styles/legacyPokemonSprites.css";
import "./styles/legacyStarters.css";
import "./styles/fileSystem.css";
import "./styles/legacyTypes.css";
import "./styles/codeInjection.css";
import "./styles/bw2Scripts.css";
import "./styles/followingPokemon.css";
import "./styles/legacyPatches.css";
import { renderBoundlessBlackPatches } from "./ui/boundlessBlackPatches";
import "./styles/pwanAnimation.css";
import "./styles/moveBackgrounds.css";
import "./styles/battleBackgrounds.css";
import "./styles/headerBattleEnvironments.css";
import "./styles/overworldWeather.css";
import "./styles/flyDestinations.css";
import "./styles/phenomena.css";
import { renderFlyDestinationEditor, stopFlyDestinationEditor } from "./ui/flyDestinationEditor";
import { renderPhenomenaEditor } from "./ui/phenomenaEditor";
import { renderDexAreaEditor } from "./ui/dexAreaEditor";
import { loadFlyDestinationEditorData } from "./pokeweb/flyDestinationModel";
import { attachNavigationDropdowns } from "./ui/navigationDropdowns";
import "./styles/randomizer.css";
import "./styles/trainerMusic.css";
import "./styles/musicEditor.css";
import "./styles/titleScreen.css";
import "./styles/inlineStatus.css";

import { MANDATORY_NARCS, SELECTABLE_NARCS, isGen4Project, isGen5Project, type BaseVersion, type NarcName } from "./pokeweb/constants";
import { NARC } from "./nds/narc";
import { NintendoDSRom } from "./nds/rom";
import { generateChangelogFromRomFiles, type ChangelogResult } from "./pokeweb/changelogModel";
import { ensureActionChangelog, renderActionChangelogText, resetActionChangelog } from "./pokeweb/actionChangelog";
import { exportModifiedRom } from "./pokeweb/exportRom";
import { createExportDebugReport } from "./pokeweb/exportDebugReport";
import { showExportFailureDialog } from "./ui/exportFailureDialog";
import { projectEditSession } from "./pokeweb/editSession";
import { parseHeaders } from "./pokeweb/headerModel";
import { installIntegrationConsoleApi } from "./pokeweb/integrationConsole";
import { canUseLocalRomBridge, pickLocalRomFile, readDevRomFile, readLocalRomFile, readStoredLocalRomPath, rememberLocalRomPath, type LocalRomFile } from "./pokeweb/localRomBridge";
import { prepareBw2ScriptOverlayContext } from "./pokeweb/bw2ScriptOverlayContext";
import { loadProjectFromRomBytes, loadProjectFromRomFile } from "./pokeweb/loader";
import { moveEffectHandlerOverlayId } from "./pokeweb/moveEffectHandlerModel";
import { prepareBw2FormEvolutionCodeInjection } from "./pokeweb/pmcModel";
import { activeRomMatchesProject, clearActiveProject, debounceProjectSave, hasActiveRomBytes, loadActiveProject, loadActiveRomBytes, loadActiveRomMetadata, reconnectActiveRom, saveActiveProject } from "./pokeweb/persistence";
import { createNarcStore, getCachedRecordCount, type ProjectState } from "./pokeweb/projectStore";
import { typeChartOverlayId } from "./pokeweb/typeChartModel";
import { openTestBattleEmulator, openTitleScreenEmulator } from "./pokeweb/testBattleEmulatorLauncher";
import { buildMoveTestBattleDownloads, buildQuickLaunchDownloads, buildTestBattleDownloads } from "./pokeweb/testBattle";
import { buildOverworldTestWarpDownloads, type OverworldTestWarpSelection } from "./pokeweb/testOverworldWarp";
import { renderDebugNarcs } from "./ui/debugNarcs";
import { renderCodeInjectionEditor } from "./ui/codeInjectionEditor";
import { renderBw2ScriptEditor, stopBw2ScriptEditor } from "./ui/bw2ScriptEditor";
import { renderFollowingPokemonEditor } from "./ui/followingPokemonEditor";
import { renderMusicEditor } from "./ui/musicEditor";
import { renderFileSystemEditor } from "./ui/fileSystemEditor";
import { renderHeaderEditor } from "./ui/headerEditor";
import { renderOverworldWeatherEditor, stopOverworldWeatherEditorPreview } from "./ui/overworldWeatherEditor";
import { renderOverworldWeatherGraphicsEditor, stopOverworldWeatherGraphicsEditor } from "./ui/overworldWeatherGraphicsEditor";
import { renderEncounterEditor, selectEncounterArea } from "./ui/encounterEditor";
import { renderMoveEditor } from "./ui/moveItemEditor";
import { renderMoveAnimationPage } from "./ui/moveAnimationEditorPage";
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
import { renderDocGenerators } from "./ui/docGenerators";
import { renderMastersheetEditor } from "./ui/mastersheetEditor";
import { listenForMastersheet } from "./pokeweb/mastersheetSync";
import { setMastersheetMarkdown } from "./pokeweb/mastersheetModel";
import { renderRandomizerEditor } from "./ui/randomizerEditor";
import { repairReasonLabel, repairRomNarcs, romHeaderRepairReasonLabel, type RomRepairResult } from "./pokeweb/romRepairModel";
import { attachDsiRomRepairCard, renderDsiRomRepairCard } from "./ui/dsiRomRepair";
import {
  clearChangelogTabs as clearSharedChangelogTabs,
  downloadTextFile as downloadSharedTextFile,
  renderActionChangelogPage,
} from "./ui/changelogView";
import { escapeHtml } from "./ui/dom";
import { attachHomeTabs, homeTabFromHash, homeTabOrDefault, homeTabUrl, type HomeTab } from "./ui/homeTabs";
import { attachTranslationCard, renderTranslationCard } from "./ui/translation";
import { exportChangelogPdf, exportChangelogText, attachChangelogNarcPicker, renderChangelogGenerator, renderGeneratedChangelog, selectedChangelogNarcsFromPicker } from "./ui/changelogGenerator";
// Loaded last so the shared Unova controls win over every legacy stylesheet.
import "./styles/unova.css";
// Experimental Gen 5 theme (gen5-ui branch): re-skins the Unova controls, so it loads after them.
import "./styles/gen5Theme.css";
import { attachGen5UiIcons } from "./ui/gen5UiIcons";
import { attachGen5ButtonRoles } from "./ui/gen5ButtonRoles";

type AppRoute =
  | "upload"
  | "fileSystem"
  | "codeInjection"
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
  | "items"
  | "abilities"
  | "tms"
  | "tutorMoves"
  | "types"
  | "moveEffectHandlers"
  | "moveBackgrounds"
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

const BOUNDLESS_BLACK_ROUTES: ReadonlySet<Exclude<AppRoute, "upload" | "debugNarcs" | "grottoOdds">> = new Set([
  "pokemon", "trainers", "encounters", "moves", "items", "marts", "storyText", "infoText", "changelog", "patches",
]);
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
type RomLoadProgressOverlay = {
  setStage: (message: string) => void;
  setError: (message: string) => void;
  finish: (message?: string) => void;
  close: () => void;
};
const DISCORD_INVITE_URL = "https://discord.gg/HqhxCgzXEu";
const ROUTE_KEY = "pokeweb-serverless-route";
const OVERWORLD_ROUTE_KEY = "pokeweb-serverless-overworld-id";
const MOVE_ANIMATION_ROUTE_KEY = "pokeweb-serverless-move-animation-id";
const PWAN_ANIMATION_ROUTE_KEY = "pokeweb-serverless-pwan-animation-species-id";
const TRAINER_SPRITE_ROUTE_KEY = "pokeweb-serverless-trainer-sprite-class-id";
const HIDE_EXPORT_CHANGELOG_PROMPT_KEY = "pokeweb-hide-export-changelog-prompt";
const CODEX_DEV_MODE = import.meta.env.MODE === "codex-dev";

const ROM_LOAD_STAGE_PROGRESS: Array<[message: string, percent: number]> = [
  ["Starting ROM load", 4],
  ["Reading ROM file", 12],
  ["Decompressing ARM9", 22],
  ["Extracting Gen 4 NARCs", 38],
  ["Extracting header NARCs", 34],
  ["Decoding Gen 4 message banks", 56],
  ["Decoding message banks", 48],
  ["Extracting editor NARCs", 64],
  ["Extracting overlays", 76],
  ["Indexing trainer metadata", 84],
  ["Parsing Gen 4 headers", 90],
  ["Parsing headers", 90],
  ["Parsing TM table", 95],
  ["Saving project in browser storage", 98],
  ["Opening editor", 100],
  ["ROM loaded", 100],
];

const APP_ROUTES: AppRoute[] = [
  "upload",
  "fileSystem",
  "codeInjection",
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
  "items",
  "abilities",
  "tms",
  "tutorMoves",
  "types",
  "moveEffectHandlers",
  "moveBackgrounds",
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
  moveAnimation: ["moves"],
  items: ["items"],
  abilities: ["personal", "message_texts"],
  tms: ["moves"],
  types: [],
  moveEffectHandlers: ["moves"],
  moveBackgrounds: ["move_animations", "battle_animations"],
  battleBackgrounds: [],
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
  grottos: ["grottos", "grotto_odds"],
  phenomena: ["items", "headers", "message_texts"],
  dexAreas: ["encounters", "headers", "personal"],
  storyText: ["story_texts"],
  infoText: ["message_texts"],
};

const NARC_LABELS: Partial<Record<NarcName, string>> = {
  headers: "Headers",
  town_map: "Town Map Areas",
  town_map_graphics: "Town Map Graphics",
  town_map_habitat_graphics: "Town Map Habitat Graphics",
  message_texts: "Message Text",
  story_texts: "Story Text",
  scripts: "Scripts",
  personal: "Personal Data",
  move_spas: "Move SPAs",
  maps: "Map Layouts",
  area_data: "Area Data",
  map_textures: "Map Textures",
  matrix: "Matrices",
  overworlds: "Overworlds",
  ow_sprites: "Overworld Sprites",
  learnsets: "Learnsets",
  evolutions: "Evolutions",
  egg_moves: "Egg Moves",
  moves: "Moves",
  move_animations: "Move Animations",
  battle_animations: "Battle Animations",
  items: "Items",
  trtext_table: "Trainer Text Table",
  trtext_offsets: "Trainer Text Offsets",
  trdata: "Trainer Data",
  trpok: "Trainer Pokemon",
  trainer_sprites: "Trainer Sprites",
  trainer_back_sprites: "Player Back Sprites",
  encounters: "Encounters",
  marts: "Marts",
  mart_counts: "Mart Counts",
  grottos: "Hidden Grottoes",
  habitats: "Dex Habitats",
  tutor_moves: "Tutor Moves",
  type_chart: "Type Chart",
  starter_sprites: "Starter Sprites",
  pokemon_sprites: "Pokemon Sprites",
  pokemon_icons: "Pokemon Icons",
  ingame_trades: "In-game Trades (Scripted Pokemon)",
  subway_sets: "Battle Subway Sets",
  subway_trainers: "Battle Subway Trainers",
  pwt_trainer_table: "PWT Trainers",
  pwt_regular_leads: "PWT Regular Lead Pokemon",
  pwt_regular_rosters: "PWT Regular Rosters",
  pwt_sets_0: "PWT Regular Sets",
  pwt_sets_3: "PWT Leaders Sets",
  pwt_sets_6: "PWT Masters Sets",
  pwt_sets_7: "PWT Rental Pokemon",
  pwt_map_1: "PWT Leaders Lead Pokemon",
  pwt_map_2: "PWT Leaders Rosters",
  pwt_tr1: "PWT Masters Lead Pokemon",
  pwt_tr6: "PWT Masters Rosters",
  regulations: "Battle Regulations",
  wbt_sets: "Black Tower / White Treehollow Sets",
  wbt_trainers: "Black Tower / White Treehollow Trainers",
  wbt_area_pools: "Black Tower / White Treehollow Area Pools",
};

type NarcLoadSection = {
  title: string;
  names: NarcName[];
  toggleable?: boolean;
};

const NARC_LOAD_SECTIONS: NarcLoadSection[] = [
  { title: "Required", names: [...MANDATORY_NARCS] },
  { title: "Sprites", names: ["pokemon_sprites", "pokemon_icons", "starter_sprites", "ow_sprites"], toggleable: true },
  { title: "Moves", names: ["moves", "tutor_moves", "move_animations", "battle_animations", "move_spas"], toggleable: true },
  { title: "Pokemon", names: ["personal", "learnsets", "evolutions", "egg_moves", "habitats", "ingame_trades"], toggleable: true },
  { title: "Trainers", names: ["trdata", "trpok", "trtext_table", "trtext_offsets", "trainer_sprites", "trainer_back_sprites"], toggleable: true },
  {
    title: "Battle Facilities",
    names: [
      "subway_sets",
      "subway_trainers",
      "pwt_trainer_table",
      "pwt_regular_leads",
      "pwt_regular_rosters",
      "pwt_sets_0",
      "pwt_sets_3",
      "pwt_sets_6",
      "pwt_sets_7",
      "pwt_map_1",
      "pwt_map_2",
      "pwt_tr1",
      "pwt_tr6",
      "regulations",
      "wbt_sets",
      "wbt_trainers",
      "wbt_area_pools",
    ],
    toggleable: true,
  },
  { title: "Maps", names: ["maps", "matrix", "area_data", "map_textures"], toggleable: true },
];

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing app element");
const appRoot = app;
// Reuse the initial HTML so About is available to crawlers without lazy loading.
const aboutPanelMarkup = appRoot.querySelector<HTMLElement>("#home-panel-about")?.outerHTML ?? "";
const defaultDocumentTitle = document.title;

let project: ProjectState | undefined;
// Gen 5 theme: the ROM's type and move category icons in every type plate and category label.
attachGen5UiIcons(document.body, () => project);
attachGen5ButtonRoles(document.body);
let route: AppRoute = "upload";
let activeHomeTab: HomeTab = "upload";
let homeTabs: ReturnType<typeof attachHomeTabs> | undefined;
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

installIntegrationConsoleApi(
  () => project,
  () => {
    dirty = true;
    if (project) scheduleSave(project);
    renderDirtyIndicator();
  },
);

applyAiFeaturesParam();
installQuickLaunchHotkey();
void boot();

function installQuickLaunchHotkey(): void {
  document.addEventListener("keydown", (event) => {
    if (event.repeat || !event.metaKey || !event.altKey || event.ctrlKey || event.shiftKey || event.code !== "KeyP") return;
    event.preventDefault();
    if (quickLaunchInFlight) return;

    quickLaunchInFlight = true;
    void launchQuickLaunch().catch((error) => {
      window.alert(`Quick launch failed.\n\n${errorMessage(error)}`);
    }).finally(() => {
      quickLaunchInFlight = false;
    });
  }, { capture: true });
}

async function boot(): Promise<void> {
  if (CODEX_DEV_MODE) {
    renderCodexDevBootStatus("Loading clean development ROM...");
    try {
      project = await loadCodexDevProject((message) => renderCodexDevBootStatus(message));
      hasExportBase = true;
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
      // Never overwrite an unreadable/newer saved document with a clean ROM.
      renderProjectRestoreError(error);
      return;
    }
  }
  if (project && hasExportBase) {
    hydrateProject(project);
  }
  // The Mastersheet Viewer saves sheets edited there; keep this tab's copy current so its next save keeps them.
  listenForMastersheet((markdown) => {
    if (!project) return;
    setMastersheetMarkdown(project, markdown);
    if (route === "mastersheet") renderApp();
  });
  const initialState = routeStateFromUrl() ?? routeStateFromStorage();
  activeHomeTab = homeTabOrDefault(initialState.homeTab);
  activeOverworldId = initialState.overworldId;
  activeOverworldHeaderId = initialState.overworldHeaderId;
  if (activeOverworldId !== undefined) lastOverworld = { overworldId: activeOverworldId, overworldHeaderId: activeOverworldHeaderId };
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

async function loadCodexDevProject(onProgress: (message: string) => void): Promise<ProjectState> {
  onProgress("Reading configured development ROM");
  const localRom = await readDevRomFile();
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
    const bytes = await loadActiveRomBytes();
    if (!bytes) return undefined;
    const metadata = await loadActiveRomMetadata();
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

let stopMapStudioView: (() => void) | undefined;
let stopTownMapView: (() => void) | undefined;
function renderApp(): void {
  homeTabs = undefined;
  stopMapStudioView?.(); stopMapStudioView = undefined;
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
  stopBw2ScriptEditor();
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
      onOpenScript: canVisit("bw2Scripts") ? (scriptId) => {
        (headerProject.bw2ScriptEditor ??= { drafts: {} }).selectedFileId = scriptId;
        applyRouteState({ route: "bw2Scripts" });
      } : undefined,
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

  if (route === "bw2Scripts") {
    const scriptProject = project;
    content.innerHTML = '<section class="bw2-script-empty"><h1>BW2 Scripts</h1><p>Loading script context…</p></section>';
    void prepareBw2ScriptOverlayContext(scriptProject).then(() => {
      if (!content.isConnected || route !== "bw2Scripts" || project !== scriptProject) return;
      renderBw2ScriptEditor(scriptProject, content, {
        autoDecompile: true,
        onApply: () => { dirty = true; scheduleSave(scriptProject); renderDirtyIndicator(); },
        onDraftChange: () => { scheduleSave(scriptProject); },
      });
    }).catch((error) => {
      if (content.isConnected && route === "bw2Scripts" && project === scriptProject) content.innerHTML = `<section class="bw2-script-empty"><h1>BW2 Scripts</h1><p>${escapeHtml(error instanceof Error ? error.message : String(error))}</p></section>`;
    });
    return;
  }

  if (route === "codeInjection") {
    renderCodeInjectionEditor(project, content, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    });
    return;
  }
  if (route === "followingPokemon") {
    renderFollowingPokemonEditor(project, content, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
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
    if (project.session.romProfile === "boundlessBlack") {
      const currentProject = project;
      renderBoundlessBlackPatches(currentProject, content, () => {
        dirty = true;
        scheduleSave(currentProject);
        renderDirtyIndicator();
      });
    } else {
      // Keep legacy links working for projects that use the Code Injection page.
      navigate("codeInjection");
    }
    return;
  }

  if (route === "overworlds") {
    if (activeOverworldId === undefined) {
      navigate("headers");
      return;
    }
    renderOverworldEditor(
      project,
      content,
      activeOverworldId,
      () => {
        dirty = true;
        scheduleSave(project!);
        renderDirtyIndicator();
      },
      () => navigate("headers"),
      launchOverworldTestWarp,
      activeOverworldHeaderId === undefined ? undefined : activeOverworldHeaderId + 1,
      (overworldId) => openOverworld(overworldId),
      canVisit("bw2Scripts") ? (target) => {
        const state = (project!.bw2ScriptEditor ??= { drafts: {} });
        state.selectedFileId = target.fileId;
        state.focusEntry = target.entry;
        applyRouteState({ route: "bw2Scripts" });
      } : undefined,
    );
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
          openScript: canVisit("bw2Scripts") ? (scriptId) => {
            (project!.bw2ScriptEditor ??= { drafts: {} }).selectedFileId = scriptId;
            applyRouteState({ route: "bw2Scripts" });
          } : undefined,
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
    if (isGen5Project(currentProject) && hasExportBase && (!currentProject.narcs.pokemon_sprites || !currentProject.narcs.pokemon_icons)) {
      content.innerHTML = `<div class="file-system-empty" role="status">Loading Pokémon…</div>`;
      void ensurePokemonSpriteNarcs(currentProject)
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
    const boundless = project.session.romProfile === "boundlessBlack";
    renderTrainerEditor(
      project,
      content,
      () => {
        dirty = true;
        scheduleSave(project!);
        renderDirtyIndicator();
      },
      boundless ? undefined : (trainerId, showdownText, rosterSource) => launchTestBattle(trainerId, showdownText, rosterSource),
      boundless ? undefined : openTrainerSprites,
      boundless ? undefined : () => navigate("playerBackSprite"),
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
    const boundless = project.session.romProfile === "boundlessBlack";
    renderMoveEditor(project, content, () => {
      dirty = true;
      scheduleSave(project!);
      renderDirtyIndicator();
    }, boundless ? undefined : (moveId, scriptText) => launchMoveTestBattle(moveId, scriptText), boundless ? undefined : openMoveAnimation);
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

  if (route === "abilities") {
    renderAbilityEditor(project, content, () => { dirty = true; scheduleSave(project!); renderDirtyIndicator(); });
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
  const boundless = project.session.romProfile === "boundlessBlack";
  return `
    <div id="header" class="app-chrome">
      <div class="topbar">
        <span class="brand">Pokeweb</span>
        <span class="rom-chip" title="${escapeHtml(project.session.romName ?? "")}">${escapeHtml(romVersionLabel())}</span>
        <nav class="header-left" aria-label="Sections">
          ${boundless ? "" : renderHeadersMenu() + renderMapsMenu()}
          ${renderPokemonMenu()}
          ${renderTrainersMenu()}
          ${renderEncountersMenu()}
          ${renderMovesMenu()}
          ${renderItemsMenu()}
          ${renderTextsMenu()}
          ${boundless ? navItem("patches", "Patches") : navItem("codeInjection", "Code injection")}
          ${boundless ? "" : renderMoreMenu()}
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
  if (project?.session.romProfile === "boundlessBlack") return "Boundless Black";
  const labels: Partial<Record<BaseVersion, string>> = { B: "Black", W: "White", B2: "Black 2", W2: "White 2", D: "Diamond", P: "Pearl", Pt: "Platinum", HG: "HeartGold", SS: "SoulSilver" };
  return (project && labels[project.session.baseVersion]) ?? "ROM";
}

/** Project-level actions live in one menu so the section bar never wraps. */
function renderProjectMenu(): string {
  const boundless = project?.session.romProfile === "boundlessBlack";
  return `
    <div class="project-menu ${dirty ? "-dirty" : ""}">
      <button class="btn sm project-menu-trigger" type="button" aria-haspopup="true" aria-expanded="false"><span class="dot" aria-hidden="true"></span>Project</button>
      <div class="project-menu-list" role="menu">
        ${navItem("changelog", "View changelog")}
        ${navItem("docGenerators", "Doc generators")}
        ${navItem("mastersheet", "Mastersheet")}
        <hr>
        ${renderRefreshRomButton()}
        <a class="header-item ${hasExportBase ? "" : "disabled"}" href="#" data-export-rom="true"
          title="${boundless ? "Export Boundless Black for DS mode" : "Export the edited ROM, automatically preserving DS and DSi mode support when the source includes DSi data."}">Export ROM</a>
        ${boundless ? "" : `<a class="header-item ${hasExportBase ? "" : "disabled"}" href="#" data-export-frost-rom="true"
          title="Export Pokeweb's Gen V PMC layout for Frost. Third-party code using hard-coded file IDs is not supported.">Export for Frost</a>`}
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
  const scripts = canUseAiFeatures() && project?.session.baseRom === "BW2";
  const active = route === "headers" || route === "overworlds" || (scripts && route === "bw2Scripts") || route === "flyDestinations" || route === "matrixEditor" || (weather && (route === "weather" || route === "weatherGraphics"));
  return `<div class="header-more ${active ? "-active" : ""}">
    <button class="header-item header-more-trigger ${active ? "-active" : ""}" type="button" aria-haspopup="true" aria-expanded="false">Headers</button>
    <div class="header-more-menu">${navItem("headers", "Headers")}${navItem("overworlds", "Overworlds", lastOverworld ? undefined : 0)}${scripts ? navItem("bw2Scripts", "Scripts") : ""}${project?.session.baseRom === "BW2" ? navItem("flyDestinations", "Fly destinations") : ""}${project && isGen5Project(project) ? navItem("matrixEditor", "Matrix editor") : ""}${weather ? navItem("weather", "Weather areas") + navItem("weatherGraphics", "Weather graphics") : ""}</div>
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
  if (!canUseLocalRomBridge()) return "";
  const hasPath = Boolean(readStoredLocalRomPath());
  return `<button class="header-item ${hasPath ? "" : "disabled"}" type="button" data-refresh-rom="true" title="${hasPath ? "Reload this ROM from its local file path" : "Open a ROM with Open Local ROM first"}">Refresh ROM</button>`;
}

function renderMoreMenu(): string {
  const moreRoutes: Array<[Exclude<AppRoute, "upload" | "debugNarcs" | "grottoOdds" | "pokemonSprites">, string]> = [
    ["randomizer", "Randomizer"],
    ["starters", "Scripted Pokémon"],
    ["followingPokemon", "Following Pokémon"],
    ["types", "Type chart"],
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
  if (project?.session.romProfile === "boundlessBlack") return navItem("pokemon", "Pokémon");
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
  const active = route === "moves" || route === "moveAnimation" || route === "tms"
    || route === "tutorMoves" || route === "moveEffectHandlers" || route === "moveBackgrounds";
  return `
    <div class="header-more ${active ? "-active" : ""}">
      <button class="header-item header-more-trigger ${active ? "-active" : ""}" type="button" aria-haspopup="true" aria-expanded="false">Moves</button>
      <div class="header-more-menu">
        ${navItem("moves", "Move data")}
        ${navItem("moveAnimation", "Animations")}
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
    await downloadRom();
  });
  appRoot.querySelector<HTMLAnchorElement>("[data-export-frost-rom]")?.addEventListener("click", async (event) => {
    event.preventDefault();
    if (!project || !hasExportBase) return;
    await downloadRom(true);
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
  if (!project) return;
  const romPath = readStoredLocalRomPath();
  if (!romPath) {
    window.alert("No local ROM path is saved yet.\n\nUse Open Local ROM from the upload screen once, then Refresh ROM can reload that file after rebuilds.");
    return;
  }
  if (hasAnyRomChanges(project)) {
    const confirmed = window.confirm(
      "Refresh ROM from disk?\n\nThis reloads the current ROM file and discards unsynced browser edits. Sync or export anything you need before continuing.",
    );
    if (!confirmed) return;
  }

  const previousState = currentHistoryState();
  const previousText = button.textContent ?? "Refresh ROM";
  const previousProject = project;
  const selectedNarcs = loadedNarcNames(previousProject);
  const fairy = previousProject.session.fairy;
  button.disabled = true;
  button.textContent = "Refreshing...";
  const progressOverlay = showRomLoadProgressOverlay(romPath.split(/[\\/]/u).pop() ?? "local ROM");
  const updateProgress = (message: string) => progressOverlay.setStage(message);
  try {
    await finishActiveProjectSaves();
    updateProgress("Reading ROM file");
    const localRom = await readLocalRomFile(romPath);
    await waitForNextPaint();
    project = await loadProjectFromRomBytes(localRom.bytes, localRom.fileName, { fairy, selectedNarcs }, updateProgress);
    rememberLocalRomPath(localRom.path);
    hydrateProject(project);
    resetActionChangelog(project);
    dirty = false;
    hasExportBase = true;
    updateProgress("Saving project in browser storage");
    await waitForNextPaint();
    await saveActiveProject(project);
    progressOverlay.finish("ROM refreshed");
    const nextRoute = previousState.route === "upload" ? defaultLoadedRoute() : safeRoute(previousState.route);
    applyRouteState({ ...previousState, route: nextRoute }, { replace: true });
    progressOverlay.close();
  } catch (error) {
    progressOverlay.setError(errorMessage(error));
  } finally {
    button.disabled = false;
    button.textContent = previousText;
  }
}

async function downloadRom(frostCompatibility = false): Promise<void> {
  if (!project || romExportInProgress) return;
  romExportInProgress = true;
  const link = appRoot.querySelector<HTMLAnchorElement>(frostCompatibility ? "[data-export-frost-rom]" : "[data-export-rom]");
  const exportLinks = appRoot.querySelectorAll<HTMLAnchorElement>("[data-export-rom], [data-export-frost-rom]");
  const previousText = link?.textContent ?? "Export";
  const filename = `${project.session.romName || "pokeweb"}-${frostCompatibility ? "frost-compatible" : "modified"}.nds`;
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
    const bytes = await exportModifiedRom(project, { frostCompatibility, onWarning: (warning) => warnings.push(warning.message), onFrostWarning: (warning) => warnings.push(warning.message) });
    if (bytes.length === 0) throw new Error("Export produced an empty ROM. No file was written.");
    const blob = bytesBlob(bytes, "application/octet-stream");
    stage = "save-project-after-build";
    await saveActiveProject(project);
    if (warnings.length) window.alert(`Export warning\n\n${[...new Set(warnings)].join("\n\n")}`);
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
    stage = "changelog";
    await maybeOfferChangelogExport(filename);
    dirty = false;
    renderDirtyIndicator();
  } catch (error) {
    const message = saveStarted ? "Saving the exported ROM failed." : "Export failed. No ROM file was saved.";
    const failedProject = project;
    const failure = { message: errorMessage(error), stage, frostCompatibility };
    await showExportFailureDialog(`${message}\n\n${failure.message}`, async () => {
      const sourceBytes = failedProject.originalRomBytes ?? await loadActiveRomBytes().catch(() => undefined);
      const report = createExportDebugReport(failedProject, failure, sourceBytes);
      downloadSharedTextFile("pokeweb-export-report.json", JSON.stringify(report, null, 2));
    });
  } finally {
    romExportInProgress = false;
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

async function launchTestBattle(trainerId: number, showdownText = "", rosterSource?: number): Promise<void> {
  if (!project) return;
  if (!hasExportBase) throw new Error("This saved project does not include the original ROM bytes. Please load the ROM again before exporting.");

  const emulator = openTestBattleEmulator();
  const baseName = project.session.romName || "pokeweb";
  try {
    await scheduleSave.flush(project);
    const { romBytes, saveBytes } = await buildTestBattleDownloads(project, trainerId, { playerTeamText: showdownText, rosterSource });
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
    const { romBytes, saveBytes } = await buildQuickLaunchDownloads(activeProject, { playerTeamText });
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

async function launchOverworldTestWarp(selection: OverworldTestWarpSelection): Promise<void> {
  if (!project) return;
  if (project.session.baseRom !== "BW2") throw new Error("Test Warp to Here is only available for Black 2 and White 2 ROMs.");
  if (!hasExportBase) throw new Error("This saved project does not include the original ROM bytes. Please load the ROM again before exporting.");
  const activeProject = project;
  const emulator = openTestBattleEmulator();
  const name = `${activeProject.session.romName || "pokeweb"}-test-warp-${selection.overworldId}-${selection.x}-${selection.y}`;
  try {
    await scheduleSave.flush(activeProject);
    const { romBytes, saveBytes } = await buildOverworldTestWarpDownloads(activeProject, selection);
    await emulator.launch({
      romName: `${name}.nds`,
      saveName: `${name}.dsv`,
      trainerId: 0,
      pokemonNames: activeProject.texts.banks.pokedex?.slice() ?? [],
      testLabel: `overworld ${selection.overworldId}, tile ${selection.x}, ${selection.y} — press Down in Aspertia City to warp`,
      romBytes,
      saveBytes,
    });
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
    const { romBytes, saveBytes } = await buildMoveTestBattleDownloads(project, moveId, { moveAnimationScriptText: scriptText });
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

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function bytesBlob(bytes: Uint8Array, type: string): Blob {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Blob([buffer], { type });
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

async function ensurePokemonSpriteNarcs(currentProject: ProjectState): Promise<void> {
  if (currentProject.narcs.pokemon_sprites && currentProject.narcs.pokemon_icons) return;

  const bytes = currentProject.originalRomBytes ?? (await activeRomMatchesProject(currentProject) ? await loadActiveRomBytes() : undefined);
  if (project !== currentProject) return;
  if (!bytes) throw new Error("Reconnect the source ROM to load Pokémon graphics.");

  const rom = new NintendoDSRom(bytes, { fileData: "view" });
  let loaded = false;
  const errors: unknown[] = [];
  for (const definition of [
    { path: "a/0/0/4", name: "pokemon_sprites" as const },
    { path: "a/0/0/7", name: "pokemon_icons" as const },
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
  const mandatoryNarcs = new Set<NarcName>(MANDATORY_NARCS);
  const sectionedNarcs = new Set<NarcName>(NARC_LOAD_SECTIONS.flatMap((section) => section.names));
  const otherNarcs = SELECTABLE_NARCS.map((definition) => definition.name).filter((name) => !sectionedNarcs.has(name));
  const narcSections = [...NARC_LOAD_SECTIONS, { title: "Other", names: otherNarcs }];
  root.innerHTML = `
    <section class="upload-page">
      <div class="home-shell">
        <nav class="home-tabs" role="tablist" aria-label="Homepage tools" aria-orientation="vertical">
          <a href="${homeTabUrl("upload")}" id="home-tab-upload" class="home-tab" role="tab" aria-selected="true" aria-controls="home-panel-upload" data-home-tab="upload">ROM Upload</a>
          <a href="${homeTabUrl("repair")}" id="home-tab-repair" class="home-tab" role="tab" aria-selected="false" aria-controls="home-panel-repair" tabindex="-1" data-home-tab="repair">Repair</a>
          <a href="${homeTabUrl("translation")}" id="home-tab-translation" class="home-tab" role="tab" aria-selected="false" aria-controls="home-panel-translation" tabindex="-1" data-home-tab="translation">Translation</a>
          <a href="${homeTabUrl("changelog")}" id="home-tab-changelog" class="home-tab" role="tab" aria-selected="false" aria-controls="home-panel-changelog" tabindex="-1" data-home-tab="changelog">Changelog Generator</a>
          <a href="${homeTabUrl("about")}" id="home-tab-about" class="home-tab" role="tab" aria-selected="false" aria-controls="home-panel-about" tabindex="-1" data-home-tab="about">About</a>
          <a href="${homeTabUrl("ai-use-disclaimer")}" id="home-tab-ai-use-disclaimer" class="home-tab" role="tab" aria-selected="false" aria-controls="home-panel-ai-use-disclaimer" tabindex="-1" data-home-tab="ai-use-disclaimer">AI Use Disclaimer</a>
        </nav>
        <section id="home-panel-upload" class="home-tab-panel" role="tabpanel" aria-labelledby="home-tab-upload" data-home-panel="upload">
        <div class="upload-panel">
          <h1>Pokeweb</h1>
          <label class="upload-dropzone">
            <span>Upload .nds ROM</span>
            <input id="rom-input" type="file" accept=".nds" />
          </label>
          ${canUseLocalRomBridge() ? `<button class="btn -default local-rom-open-btn" id="local-rom-open-btn" type="button">Open Local ROM...</button>` : ""}
          <details class="narc-picker">
            <summary><h2>NARCs to Load</h2></summary>
            <div class="narc-picker__header">
              <button class="btn -default" id="minimal-narcs-btn" type="button">Core Only</button>
            </div>
            <div class="narc-picker__sections">
              ${narcSections.map((section) => renderNarcLoadSection(section, mandatoryNarcs)).join("")}
            </div>
          </details>
          <div class="upload-status" id="status"></div>
        </div>
        </section>
        <section id="home-panel-repair" class="home-tab-panel home-repair-panels" role="tabpanel" aria-labelledby="home-tab-repair" data-home-panel="repair" hidden>
          ${renderDsiRomRepairCard()}
          <div class="upload-panel repair-tool">
            <div class="changelog-generator__header">
              <div>
                <h2>ROM Repair</h2>
              </div>
            </div>
            <label class="changelog-file">
              <span>ROM</span>
              <input id="repair-rom-input" type="file" accept=".nds" />
            </label>
            <div class="changelog-actions repair-actions">
              <button class="btn -default" id="repair-rom-btn" type="button" disabled>Download Repaired ROM</button>
            </div>
            <div class="upload-status" id="repair-status"></div>
          </div>
        </section>
        <section id="home-panel-translation" class="home-tab-panel" role="tabpanel" aria-labelledby="home-tab-translation" data-home-panel="translation" hidden>
          ${renderTranslationCard()}
        </section>
        <section id="home-panel-changelog" class="home-tab-panel" role="tabpanel" aria-labelledby="home-tab-changelog" data-home-panel="changelog" hidden>
          ${renderChangelogGenerator()}
        </section>
        ${aboutPanelMarkup}
        <section id="home-panel-ai-use-disclaimer" class="home-tab-panel" role="tabpanel" aria-labelledby="home-tab-ai-use-disclaimer" data-home-panel="ai-use-disclaimer" hidden>
          <div class="upload-panel ai-use-disclaimer">
            <p><a href="https://github.com/hzla/Pokeweb" target="_blank" rel="noopener noreferrer">Pokeweb</a> was originally written in 2021 by hand by Hzla which included editors for</p>
            <p>Personals, Learnsets, Evos, Moves, Move Animations, Overworlds, Headers, Marts, Grottos, Trainers, Items, Texts, Encounters</p>
            <p>and included the following documentation generation features: Calc Export, Text Documentation export, Dex Export, Mastersheet Creation</p>
            <p>The original repo was written mostly in Ruby/Python/JS/Html/CSS (the only languages I was familiar with) and required running a local server or using a hosted server to access which led to user friction for non technical users to install, and required monthly hosting costs on my end to allow non technical users to access online without installation.</p>
            <p>in 2026 AI assistance was used to port the original repo to a JS only implementation that could be hosted for free on Github and as well as for future maintenance and the research and development of numerous Code Injection Patches (following Pokemon, streamed sprites/music etc.)</p>
            <div class="ai-breakdown-scroll" role="region" aria-label="Pokeweb Serverless AI Breakdown" tabindex="0">
              <table class="ai-breakdown-table">
                <caption>
                  Pokeweb Serverless AI Breakdown
                  <p>To be clear, this version of Pokeweb is near 100% AI generated code, the following table breaks down which parts of the code was ported from the previous handwritten Pokeweb version, and which parts have since been created fully with AI driven development.</p>
                </caption>
                <thead>
                  <tr><th scope="col">Development category</th><th scope="col">Editors and features</th></tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">Ported 1:1 from Pokeweb</th>
                    <td>
                      <ul>
                        <li>Headers</li>
                        <li>Personals</li>
                        <li>Learnsets</li>
                        <li>Evos</li>
                        <li>Trainers</li>
                        <li>Encounters</li>
                        <li>Grottos</li>
                        <li>Move Data</li>
                        <li>Move Effect Handler Addresses</li>
                        <li>TMs</li>
                        <li>Item Data</li>
                        <li>Marts</li>
                      </ul>
                    </td>
                  </tr>
                  <tr>
                    <th scope="row">Ported and refactored/enhanced with AI assistance</th>
                    <td>
                      <ul>
                        <li>Overworlds</li>
                        <li>Texts</li>
                        <li>Tutor/TM Compatibility UI</li>
                      </ul>
                    </td>
                  </tr>
                  <tr>
                    <th scope="row">New editors added with AI assistance</th>
                    <td>
                      <ul>
                        <li>Fly Destinations</li>
                        <li>Matrices</li>
                        <li>Maps and other 3D Assets</li>
                        <li>Town Map Graphics</li>
                        <li>Weather</li>
                        <li>Following Pokémon</li>
                        <li>Facilities</li>
                        <li>Pokémon/Trainer Sprites</li>
                        <li>Move/Ability/Item Effects</li>
                        <li>All Code Injection packages except Infinite Rare Candy, Hard Level Caps, and Single NPC Double Battle Fix</li>
                      </ul>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>
        <footer class="home-footer">
          <a class="home-discord-button" href="${DISCORD_INVITE_URL}" target="_blank" rel="noopener noreferrer">Discord</a>
          <p>For Tech Support/Feature Requests/Updates</p>
        </footer>
      </div>
    </section>
  `;
  homeTabs = attachHomeTabs(root, {
    initialTab: activeHomeTab,
    onSelect: (tab) => {
      activeHomeTab = tab;
      syncBrowserHistory(false);
      if (project && !hasExportBase && tab === "upload") renderApp();
    },
  });
  attachTranslationCard(root, (bytes, filename) => downloadBlob(bytesBlob(bytes, "application/octet-stream"), filename));
  attachChangelogNarcPicker(root);

  const input = root.querySelector<HTMLInputElement>("#rom-input");
  attachDsiRomRepairCard(root, (bytes, filename) => downloadBlob(bytesBlob(bytes, "application/octet-stream"), filename));
  const localRomButton = root.querySelector<HTMLButtonElement>("#local-rom-open-btn");
  const repairInput = root.querySelector<HTMLInputElement>("#repair-rom-input");
  const repairButton = root.querySelector<HTMLButtonElement>("#repair-rom-btn");
  const repairStatus = root.querySelector<HTMLDivElement>("#repair-status");
  const changelogBeforeInput = root.querySelector<HTMLInputElement>("#changelog-before-input");
  const changelogAfterInput = root.querySelector<HTMLInputElement>("#changelog-after-input");
  const generateChangelogButton = root.querySelector<HTMLButtonElement>("#generate-changelog-btn");
  const downloadChangelogButton = root.querySelector<HTMLButtonElement>("#download-changelog-btn");
  const downloadChangelogTextButton = root.querySelector<HTMLButtonElement>("#download-changelog-txt-btn");
  let generatedChangelog: ChangelogResult | undefined;
  const changelogStatus = root.querySelector<HTMLDivElement>("#changelog-status");
  const minimalNarcsButton = root.querySelector<HTMLButtonElement>("#minimal-narcs-btn");
  const status = root.querySelector<HTMLDivElement>("#status");
  const sectionToggles = [...root.querySelectorAll<HTMLInputElement>(".narc-section__toggle")];

  const syncSectionToggles = () => {
    sectionToggles.forEach((toggle) => {
      const section = toggle.closest<HTMLElement>(".narc-section");
      const checkboxes = [...(section?.querySelectorAll<HTMLInputElement>(".narc-input:not(:disabled)") ?? [])];
      const checkedCount = checkboxes.filter((checkbox) => checkbox.checked).length;
      toggle.checked = checkedCount > 0 && checkedCount === checkboxes.length;
      toggle.indeterminate = checkedCount > 0 && checkedCount < checkboxes.length;
    });
  };

  sectionToggles.forEach((toggle) => {
    toggle.addEventListener("change", () => {
      const section = toggle.closest<HTMLElement>(".narc-section");
      section?.querySelectorAll<HTMLInputElement>(".narc-input:not(:disabled)").forEach((checkbox) => {
        checkbox.checked = toggle.checked;
      });
      syncSectionToggles();
    });
  });

  root.querySelectorAll<HTMLInputElement>(".narc-input").forEach((checkbox) => {
    checkbox.addEventListener("change", syncSectionToggles);
  });

  syncSectionToggles();

  minimalNarcsButton?.addEventListener("click", () => {
    root.querySelectorAll<HTMLInputElement>(".narc-input").forEach((checkbox) => {
      if (!checkbox.disabled) checkbox.checked = false;
    });
    syncSectionToggles();
  });

  repairInput?.addEventListener("change", () => {
    if (repairButton) repairButton.disabled = !repairInput.files?.[0];
    statusText(repairStatus, "");
  });

  repairButton?.addEventListener("click", async () => {
    const file = repairInput?.files?.[0];
    if (!file) {
      statusText(repairStatus, "Please choose a ROM file.");
      return;
    }

    try {
      repairButton.disabled = true;
      statusText(repairStatus, "Reading ROM file");
      const bytes = new Uint8Array(await file.arrayBuffer());
      statusText(repairStatus, "Scanning NARCs");
      const result = repairRomNarcs(bytes, (message) => statusText(repairStatus, message));
      const filename = repairedRomFilename(file.name);
      downloadBlob(bytesBlob(result.bytes, "application/octet-stream"), filename);
      statusText(repairStatus, repairSummaryText(result));
    } catch (error) {
      statusText(repairStatus, error instanceof Error ? error.message : String(error));
    } finally {
      if (repairButton) repairButton.disabled = !repairInput?.files?.[0];
    }
  });

  localRomButton?.addEventListener("click", async () => {
    const previousText = localRomButton.textContent ?? "Open Local ROM...";
    try {
      localRomButton.disabled = true;
      localRomButton.textContent = "Opening...";
      statusText(status, "Opening local ROM picker");
      const localRom = await pickLocalRomFile();
      if (!localRom) {
        statusText(status, "Local ROM selection cancelled.");
        return;
      }
      await loadLocalRomIntoEditor(localRom, root, status, input, localRomButton);
    } catch (error) {
      statusText(status, error instanceof Error ? error.message : String(error));
    } finally {
      localRomButton.disabled = false;
      localRomButton.textContent = previousText;
    }
  });

  input?.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    const progressOverlay = showRomLoadProgressOverlay(file.name);
    const updateUploadStatus = (message: string) => {
      statusText(status, message);
      progressOverlay.setStage(message);
    };
    try {
      input.disabled = true;
      updateUploadStatus("Starting ROM load");
      await waitForNextPaint();
      const selectedNarcs = getSelectedNarcs(root);
      await finishActiveProjectSaves();
      // Fairy-patched ROMs are detected while loading (loader.ts).
      project = await loadProjectFromRomFile(file, { selectedNarcs }, updateUploadStatus);
      resetActionChangelog(project);
      dirty = false;
      updateUploadStatus("Saving project in browser storage");
      await waitForNextPaint();
      await saveActiveProject(project);
      rememberLocalRomPath("");
      hasExportBase = true;
      updateUploadStatus("Opening editor");
      progressOverlay.finish("ROM loaded");
      applyRouteState({ route: defaultLoadedRoute() });
      progressOverlay.close();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      statusText(status, message);
      progressOverlay.setError(message);
    } finally {
      input.disabled = false;
      input.value = "";
    }
  });

  generateChangelogButton?.addEventListener("click", async () => {
    const beforeFile = changelogBeforeInput?.files?.[0];
    const afterFile = changelogAfterInput?.files?.[0];
    if (!beforeFile || !afterFile) {
      statusText(changelogStatus, "Please choose both ROM files.");
      return;
    }

    const selectedNarcs = selectedChangelogNarcsFromPicker(root);
    if (selectedNarcs.length === 0) {
      statusText(changelogStatus, "Select at least one NARC to compare.");
      return;
    }

    try {
      await finishActiveProjectSaves();
      project = undefined;
      syncProjectEditSubscription();
      dirty = false;
      hasExportBase = false;
      await clearActiveProject();
      renderDirtyIndicator();
      generatedChangelog = undefined;
      clearSharedChangelogTabs(root);
      setChangelogBusy(root, true);
      statusText(changelogStatus, "Cleared active editor session");
      const result = await generateChangelogFromRomFiles(
        beforeFile,
        afterFile,
        { selectedNarcs },
        (message) => statusText(changelogStatus, message),
      );
      generatedChangelog = result;
      renderGeneratedChangelog(root, result);
      if (downloadChangelogButton) downloadChangelogButton.disabled = result.documents.length === 0;
      statusText(changelogStatus, `Generated ${result.summary.totalChanges} change${result.summary.totalChanges === 1 ? "" : "s"} across ${selectedNarcs.length} selected NARC${selectedNarcs.length === 1 ? "" : "s"} in ${result.documents.length} document${result.documents.length === 1 ? "" : "s"}.`);
    } catch (error) {
      statusText(changelogStatus, error instanceof Error ? error.message : String(error));
    } finally {
      setChangelogBusy(root, false);
    }
  });

  downloadChangelogButton?.addEventListener("click", () => {
    if (generatedChangelog) void exportChangelogPdf(root, generatedChangelog.documents, "pokeweb-changelog.pdf");
  });
  downloadChangelogTextButton?.addEventListener("click", () => {
    if (generatedChangelog) exportChangelogText(root, generatedChangelog.documents, "pokeweb-changelog.txt");
  });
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
    status.textContent = "Checking source ROM…";
    try {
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

async function loadLocalRomIntoEditor(
  localRom: LocalRomFile,
  root: HTMLElement,
  status: HTMLElement | null | undefined,
  fileInput: HTMLInputElement | null,
  localRomButton: HTMLButtonElement,
): Promise<void> {
  const progressOverlay = showRomLoadProgressOverlay(localRom.fileName);
  const updateUploadStatus = (message: string) => {
    statusText(status, message);
    progressOverlay.setStage(message);
  };
  try {
    fileInput?.setAttribute("disabled", "true");
    localRomButton.disabled = true;
    updateUploadStatus("Starting ROM load");
    await waitForNextPaint();
    const selectedNarcs = getSelectedNarcs(root);
    await finishActiveProjectSaves();
    project = await loadProjectFromRomBytes(localRom.bytes, localRom.fileName, { selectedNarcs }, updateUploadStatus);
    rememberLocalRomPath(localRom.path);
    hydrateProject(project);
    resetActionChangelog(project);
    dirty = false;
    updateUploadStatus("Saving project in browser storage");
    await waitForNextPaint();
    await saveActiveProject(project);
    hasExportBase = true;
    updateUploadStatus("Opening editor");
    progressOverlay.finish("ROM loaded");
    applyRouteState({ route: defaultLoadedRoute() });
    progressOverlay.close();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    statusText(status, message);
    progressOverlay.setError(message);
  } finally {
    fileInput?.removeAttribute("disabled");
    localRomButton.disabled = false;
  }
}

function renderNarcLoadSection(section: NarcLoadSection, mandatoryNarcs: Set<NarcName>): string {
  return `
    <section class="narc-section">
      <div class="narc-section__header">
        <h3>${section.title}</h3>
        ${
          section.toggleable
            ? `<label class="narc-section__toggle-label">
                <input class="narc-section__toggle" type="checkbox" checked />
                <span>All</span>
              </label>`
            : ""
        }
      </div>
      <div class="narc-picker__grid">
        ${section.names
          .map((name) => {
            const mandatory = mandatoryNarcs.has(name);
            return `
              <label class="narc-choice ${mandatory ? "-mandatory" : ""}">
                <input class="narc-input" type="checkbox" value="${name}" ${mandatory ? "disabled" : ""} checked />
                <span>${NARC_LABELS[name] ?? name}</span>
                ${mandatory ? `<em>Required</em>` : ""}
              </label>
            `;
          })
          .join("")}
      </div>
    </section>
  `;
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
  if (nextProject.narcs.headers && !nextProject.headers) nextProject.headers = parseHeaders(nextProject);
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

function repairedRomFilename(fileName: string): string {
  const baseName = fileName.replace(/\.nds$/iu, "") || "rom";
  return `${baseName}-repaired.nds`;
}

function repairSummaryText(result: RomRepairResult): string {
  const headerLine = result.headerRepair
    ? `Repaired ROM structure: ${result.headerRepair.reasons.map(romHeaderRepairReasonLabel).join(", ")}.`
    : "";
  if (result.repairedNarcs === 0) {
    return [`Scanned ${result.scannedNarcs} NARCs.`, headerLine || "No repairs were needed."].filter(Boolean).join(" ");
  }

  const shownEntries = result.entries.slice(0, 8).map((entry) => {
    const label = entry.path ?? `file ${entry.fileId}`;
    const reasons = entry.reasons.map(repairReasonLabel).join(", ");
    return `${label}: ${reasons}`;
  });
  const remaining = result.entries.length > shownEntries.length ? `\n...and ${result.entries.length - shownEntries.length} more.` : "";
  return [`Scanned ${result.scannedNarcs} NARCs. Repaired ${result.repairedNarcs}.`, headerLine, shownEntries.join("\n") + remaining].filter(Boolean).join("\n");
}

function getSelectedNarcs(root: HTMLElement): NarcName[] {
  const selected = new Set<NarcName>(MANDATORY_NARCS);
  root.querySelectorAll<HTMLInputElement>(".narc-input:checked").forEach((checkbox) => selected.add(checkbox.value as NarcName));
  if (selected.has("encounters")) selected.add("personal");
  return [...selected];
}

function loadedNarcNames(currentProject: ProjectState): NarcName[] {
  return Object.keys(currentProject.narcs).filter((name) => Boolean(currentProject.narcs[name as NarcName])) as NarcName[];
}

function hasAnyRomChanges(currentProject: ProjectState): boolean {
  if (currentProject.session.pendingBoundlessBlackPatches?.length) return true;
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
  if (project?.session.romProfile === "boundlessBlack" && !BOUNDLESS_BLACK_ROUTES.has(nextRoute)) return false;
  if (nextRoute === "mapStudio") return canOpenMapStudio();
  if (!project) return false;
  if (nextRoute === "bw2Scripts") return canUseAiFeatures() && hasExportBase && project.session.baseRom === "BW2" && !isGen4Project(project) && Boolean(project.narcs.scripts);
  if (nextRoute === "changelog") return true;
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
  if (nextRoute === "fileSystem") return hasExportBase;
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
  if (nextRoute === "cutscenes" || nextRoute === "field-scenes") return project.session.baseVersion === "W2" && project.romInfo.idCode === "IRDO" && hasExportBase;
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
  if (nextRoute === "dexAreas" && !(hasExportBase && (project.session.baseVersion === "B2" || project.session.baseVersion === "W2"))) return false;
  if (nextRoute === "phenomena" && !(hasExportBase && ["B", "W", "B2", "W2"].includes(project.session.baseVersion))) return false;
  const editorRoute = nextRoute as Exclude<AppRoute, "upload" | "fileSystem" | "codeInjection" | "followingPokemon" | "patches" | "debugNarcs" | "grottoOdds" | "docGenerators" | "mastersheet" | "maps3d" | "changelog" | "tutorMoves">;
  return EDITOR_REQUIREMENTS[editorRoute].every((name) => project?.narcs[name]);
}

function mastersheetRequirements(): NarcName[] {
  return ["personal", "learnsets", "moves", "items", "trdata", "trpok", "encounters"];
}

function navItem(nextRoute: Exclude<AppRoute, "upload" | "debugNarcs" | "grottoOdds" | "pokemonSprites">, label: string, overworldId?: number): string {
  if (project?.session.romProfile === "boundlessBlack" && !BOUNDLESS_BLACK_ROUTES.has(nextRoute)) return "";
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
  if (nextRoute === "mapStudio") return canVisit("mapStudio") ? nextRoute : "upload";
  if (!project || nextRoute === "upload" || nextRoute === "debugNarcs") return nextRoute;
  if (nextRoute === "grottoOdds") return canVisit("grottos") ? nextRoute : safeRoute("grottos");
  if (nextRoute === "overworlds" && activeOverworldId === undefined) return safeRoute("headers");
  if (nextRoute === "pokemonSprites" && activePokemonSpriteSpeciesId === undefined) return safeRoute("pokemon");
  if (nextRoute === "trainerSprites" && activeTrainerSpriteClassId === undefined) return safeRoute("trainers");
  if (canVisit(nextRoute)) return nextRoute;
  if (project.session.romProfile === "boundlessBlack") return defaultLoadedRoute();
  return canVisit("headers") ? "headers" : "debugNarcs";
}

function defaultLoadedRoute(): AppRoute {
  if (project?.narcs.personal && canVisit("pokemon")) return "pokemon";
  if (project?.session.romProfile === "boundlessBlack") {
    for (const candidate of BOUNDLESS_BLACK_ROUTES) if (canVisit(candidate)) return candidate;
    return "debugNarcs";
  }
  return canVisit("headers") ? "headers" : "debugNarcs";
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
  activeOverworldId = nextState.overworldId;
  activeOverworldHeaderId = nextState.overworldHeaderId;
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
  if (route !== "overworlds" && nextState.route !== "overworlds") activeOverworldId = nextState.overworldId;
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

function routeStateFromStorage(): AppHistoryState {
  const savedRoute = window.localStorage.getItem(ROUTE_KEY);
  const routeName = isAppRoute(savedRoute) ? savedRoute : project ? "headers" : "upload";
  const savedOverworldId = Number(window.localStorage.getItem(OVERWORLD_ROUTE_KEY));
  const savedMoveAnimationMoveIdText = window.localStorage.getItem(MOVE_ANIMATION_ROUTE_KEY);
  const savedMoveAnimationMoveId = savedMoveAnimationMoveIdText === null ? undefined : Number(savedMoveAnimationMoveIdText);
  const savedTrainerSpriteClassIdText = window.localStorage.getItem(TRAINER_SPRITE_ROUTE_KEY);
  const savedTrainerSpriteClassId = savedTrainerSpriteClassIdText === null ? undefined : Number(savedTrainerSpriteClassIdText);
  const savedPwanAnimationSpeciesIdText = window.localStorage.getItem(PWAN_ANIMATION_ROUTE_KEY);
  const savedPwanAnimationSpeciesId = savedPwanAnimationSpeciesIdText === null ? undefined : Number(savedPwanAnimationSpeciesIdText);
  return {
    route: routeName,
    overworldId: Number.isSafeInteger(savedOverworldId) ? savedOverworldId : undefined,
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

function statusText(status: HTMLElement | null | undefined, message: string): void {
  if (status) status.textContent = message;
}

function showRomLoadProgressOverlay(fileName: string): RomLoadProgressOverlay {
  const overlay = document.createElement("div");
  overlay.className = "rom-load-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-label", "ROM load progress");
  overlay.setAttribute("aria-modal", "true");

  const dialog = document.createElement("div");
  dialog.className = "rom-load-dialog";

  const header = document.createElement("div");
  header.className = "rom-load-dialog__header";

  const titleBlock = document.createElement("div");
  titleBlock.className = "rom-load-dialog__title-block";

  const title = document.createElement("h2");
  title.textContent = "Loading ROM";

  const subtitle = document.createElement("p");
  subtitle.textContent = fileName;

  titleBlock.append(title, subtitle);

  const closeButton = document.createElement("button");
  closeButton.className = "rom-load-dialog__close";
  closeButton.type = "button";
  closeButton.textContent = "Close";
  closeButton.hidden = true;

  header.append(titleBlock, closeButton);

  const stage = document.createElement("div");
  stage.className = "rom-load-stage";
  stage.setAttribute("aria-live", "polite");
  stage.textContent = "Preparing load...";

  const progress = document.createElement("div");
  progress.className = "rom-load-progress -indeterminate";
  progress.setAttribute("role", "progressbar");
  progress.setAttribute("aria-valuemin", "0");
  progress.setAttribute("aria-valuemax", "100");

  const progressBar = document.createElement("div");
  progressBar.className = "rom-load-progress__bar";
  progress.append(progressBar);

  const consoleLog = document.createElement("div");
  consoleLog.className = "rom-load-console";
  consoleLog.setAttribute("aria-live", "polite");

  dialog.append(header, stage, progress, consoleLog);
  overlay.append(dialog);
  document.body.append(overlay);

  let closed = false;

  const close = () => {
    if (closed) return;
    closed = true;
    overlay.remove();
  };

  const appendLine = (message: string, kind: "stage" | "error" = "stage") => {
    const line = document.createElement("div");
    line.className = `rom-load-console__line${kind === "error" ? " -error" : ""}`;

    const time = document.createElement("span");
    time.className = "rom-load-console__time";
    time.textContent = new Date().toLocaleTimeString();

    const text = document.createElement("span");
    text.textContent = message;

    line.append(time, text);
    consoleLog.append(line);
    consoleLog.scrollTop = consoleLog.scrollHeight;
  };

  const setProgress = (percent: number | undefined) => {
    if (percent === undefined) {
      progress.classList.add("-indeterminate");
      progress.removeAttribute("aria-valuenow");
      progressBar.style.width = "";
      return;
    }
    const boundedPercent = Math.max(0, Math.min(100, percent));
    progress.classList.remove("-indeterminate");
    progress.setAttribute("aria-valuenow", String(Math.round(boundedPercent)));
    progressBar.style.width = `${boundedPercent}%`;
  };

  const api: RomLoadProgressOverlay = {
    setStage(message) {
      if (closed) return;
      stage.textContent = message;
      setProgress(estimateRomLoadProgress(message));
      appendLine(message);
    },
    setError(message) {
      if (closed) return;
      dialog.classList.add("-error");
      stage.textContent = "ROM load failed";
      setProgress(100);
      appendLine(message, "error");
      closeButton.hidden = false;
      closeButton.focus();
    },
    finish(message = "ROM loaded") {
      if (closed) return;
      stage.textContent = message;
      setProgress(100);
      appendLine(message);
    },
    close,
  };

  closeButton.addEventListener("click", close);
  appendLine("Opened ROM load console");
  return api;
}

function estimateRomLoadProgress(message: string): number | undefined {
  const stage = ROM_LOAD_STAGE_PROGRESS.find(([stageMessage]) => message.startsWith(stageMessage));
  return stage?.[1];
}

function waitForNextPaint(): Promise<void> {
  return new Promise((resolve) => {
    let resolved = false;
    const finish = () => {
      if (resolved) return;
      resolved = true;
      resolve();
    };
    requestAnimationFrame(() => requestAnimationFrame(finish));
    setTimeout(finish, 80);
  });
}

function setChangelogBusy(root: HTMLElement, busy: boolean): void {
  const hasDocuments = !!root.querySelector(".changelog-document-panel");
  const generateButton = root.querySelector<HTMLButtonElement>("#generate-changelog-btn");
  if (generateButton) generateButton.disabled = busy;
  root.querySelectorAll<HTMLButtonElement>("#download-changelog-btn, #download-changelog-txt-btn").forEach((button) => {
    button.disabled = busy || !hasDocuments;
  });
  root.querySelectorAll<HTMLInputElement>("#changelog-before-input, #changelog-after-input, .changelog-narc-input").forEach((input) => {
    input.disabled = busy;
  });
  root.querySelectorAll<HTMLButtonElement>("[data-changelog-select]").forEach((button) => { button.disabled = busy; });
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

  const debugLink = appRoot.querySelector<HTMLAnchorElement>("[data-route='debugNarcs']");
  if (debugLink && project) debugLink.textContent = `Debug (${getCachedRecordCount(project)})`;
}

