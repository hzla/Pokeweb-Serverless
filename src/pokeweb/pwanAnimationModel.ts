import { isAddedSpecies } from "./speciesExpansionIds";
import { recordGenericChange } from "./actionChangelog";
import { installCodeInjectionPatch } from "./codeInjectionInstall";
import { countNaturePaletteSource, protectPwanNaturePalettes, resetNaturePaletteSource } from "./naturePaletteModel";
import { getNaturePaletteRuntimeStatus, isNaturePaletteRuntimeInstalled, removePwanPreservingNature, stageNaturePaletteRuntime } from "./naturePaletteRuntime";
import { readAscii, writeU16, writeU32, readU16, readU32 } from "../nds/binary";
import { addRomFile, setRomFileReplacement } from "./fileSystemModel";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import {
  canRemoveStagedCodeInjectionDll,
  getPmcInstallStatus,
  installBundledPmc,
  listCodeInjectionDlls,
  removeStagedCodeInjectionDll,
  stageCodeInjectionDll,
} from "./pmcModel";
import { findPokemonPersonalFormOwner, isRemovedPokemonForm } from "./pokemonLabels";
import { resolvePokemonSpriteId } from "./pokemonSpriteModel";
import type { ProjectState, PwanAnimationOverride, PwanAnimationState, PwanOverrideSide, PwanPaletteSource, TrainerPwanAnimationOverride } from "./projectStore";
import { markDirty } from "./projectStore";
import { loadActiveRomBytes } from "./persistence";
import { applyPwanCarrierPatch, deriveBackNcecY, loadBundledPwanCarrierTemplate } from "./pwanCarrierPatch";
import { compileGifToPwan, parsePwanHeader, PWAN_MAX_TIMELINE, pwanFramesPerSecond, pwanPalette, scalePwanTimelineSpeed, shiftPwanFrames, pwanVisibleHeight, validatePwan, type PwanCompileOptions, type PwanCompileResult } from "./pwanCompiler";
import { compileGifToPwanAsync } from "./pwanCompilerClient";
import { detectPwanRuntimeCompatibility, pwanCompatibilityFailureSummary } from "./pwanCompatibilityModel";
import { hydrateW2AnimPokemonTarget, isW2AnimProject, materializeW2AnimAnimations } from "./w2animAnimationModel";
import { animStreamsRuntimePath, animStreamsRuntimeUpdateAvailable, applyFullSizeBlockFiles, detectAnimStreamsCompatibility, hasAnimStreamsRuntime, legacyPwanRuntimePaths, stageAnimStreamsRuntime, unstageAnimStreamsRuntime, writeAnimStreams } from "./animStreamsModel";
import { ensurePwanSidePreview } from "./animStreamsFullSize";
import {
  buildTrainerPwanConfig,
  getTrainerPwanRuntimeStatus,
  hydrateTrainerPwanAnimationsFromRom,
  materializeTrainerPwanCarrier,
  TRAINER_PWAN_CONFIG_MEMBER_ID,
  trainerPwanAssetMemberId,
} from "./trainerPwanAnimationModel";

export type PwanSide = "front" | "back";
export type PwanFrameScaleMode = "nearest" | "outlineFill";

export const PWAN_ARCHIVE_PATH = "zz_pokeweb_pwan/pwan.narc";
export const PWAN_CONFIG_PATH = `${PWAN_ARCHIVE_PATH}:0000.bin`;
export const PWAN_W2_RUNTIME_FILENAMES = ["PokewebPwanSummaryW2.dll", "PokewebPwanBattleW2.dll", "PokewebPwanMiscW2.dll"] as const;
export const PWAN_B2_RUNTIME_FILENAMES = ["PokewebPwanSummaryB2.dll", "PokewebPwanBattleB2.dll", "PokewebPwanMiscB2.dll"] as const;
export const PWAN_LEGACY_W2_RUNTIME_FILENAME = "PokewebPwanW2.dll";
export const PWAN_LEGACY_W2_RUNTIME_PATH = `patches/${PWAN_LEGACY_W2_RUNTIME_FILENAME}`;
export const PWAN_W2_RUNTIME_PATHS = PWAN_W2_RUNTIME_FILENAMES.map((fileName) => `patches/${fileName}`);
export const PWAN_B2_RUNTIME_PATHS = PWAN_B2_RUNTIME_FILENAMES.map((fileName) => `patches/${fileName}`);
export const PWAN_CONFIG_VERSION = 3;
export const PWAN_CONFIG_FRONT_FLAG = 1;
export const PWAN_CONFIG_BACK_FLAG = 2;
export const PWAN_MIN_SPEED_SCALE = 0.1;
export const PWAN_MAX_SPEED_SCALE = 4;
export const PWAN_MIN_FRAME_SCALE = 0.5;
export const PWAN_MAX_FRAME_SCALE = 2;
export const PWAN_FRAME_SCALE_STEP = 0.05;
export const PWAN_DEFAULT_FRAME_SCALE_MODE: PwanFrameScaleMode = "nearest";
export const PWAN_DEFAULT_OUTLINE_THRESHOLD = 48;
export const PWAN_MIN_OUTLINE_THRESHOLD = 0;
export const PWAN_MAX_OUTLINE_THRESHOLD = 128;
export const PWAN_MIN_OFFSET = -48;
export const PWAN_MAX_OFFSET = 48;

const PWAN_RUNTIME_URLS = {
  W2: PWAN_W2_RUNTIME_FILENAMES.map((fileName) => ({ fileName, url: new URL(`../assets/codeinjection/${fileName}`, import.meta.url) })),
  B2: PWAN_B2_RUNTIME_FILENAMES.map((fileName) => ({ fileName, url: new URL(`../assets/codeinjection/${fileName}`, import.meta.url) })),
} as const;

export async function loadBundledPwanRuntimeArtifacts(version: "W2" | "B2"): Promise<Array<{ fileName: string; bytes: Uint8Array }>> {
  return Promise.all(
    PWAN_RUNTIME_URLS[version].map(async ({ fileName, url }) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Could not load bundled PWAN runtime ${fileName} (${response.status})`);
      return { fileName, bytes: new Uint8Array(await response.arrayBuffer()) };
    }),
  );
}
const PWAN_LEGACY_RETIREMENT_URL = new URL("../assets/codeinjection/PokewebPwanLegacyRetiredW2.dll", import.meta.url);
const PWAN_LEGACY_W2_SHA256 = "b5eb73819af80655fd4b56ac84daa4cd25cef06e72fb7fa9ef7d6a7f58b65602";
const PWAN_LEGACY_RETIREMENT_SHA256 = "65d88246013f7ac3a7d87168a8f5058091a2d8f7561d364a5a051c3e632447cb";
const CONFIG_MAGIC = "PWNC";
const CONFIG_HEADER_BYTES = 16;
const CONFIG_ENTRY_BYTES = 5;
const PWAN_CONFIG_FORM_MASK = 0x1f;
const PWAN_MAX_ASSET_INDEX = 1600;
const FILES_PER_SPRITE = 20;
const MAX_PWAN_OVERRIDES = 500;

export type PwanRuntimeStatus =
  | { supported: false; installed: false; message: string }
  | { supported: true; installed: boolean; pmcInstalled: boolean; legacyInstalled: boolean; message: string;
      /** The split PWAN runtimes are installed: installing replaces them with the streaming runtime. */
      updateAvailable?: boolean; streaming?: boolean };

export type PwanOverrideInput = {
  speciesId: number;
  formIndex?: number;
  assetIndex?: number;
  frontFileName: string;
  frontGifBytes: Uint8Array;
  backFileName: string;
  backGifBytes: Uint8Array;
  nativePaletteSource?: PwanPaletteSource;
  compileOptions?: PwanCompileOptions;
};

export type PwanOverrideSideInput = {
  fileName: string;
  gifBytes: Uint8Array;
  compileOptions?: PwanCompileOptions;
};

export type PwanOverrideSideUpsert = {
  resetNaturePalettes?: boolean;
  speciesId: number;
  formIndex?: number;
  assetIndex?: number;
  side: PwanSide;
  sideData: PwanOverrideSide;
  nativePaletteSource?: PwanPaletteSource;
};

export type PwanOverrideSideSpeedOptions = {
  formIndex?: number;
  recordChange?: boolean;
};

export type PwanOverrideSideOffsetOptions = {
  formIndex?: number;
  recordChange?: boolean;
};

export type PwanSpeciesTarget = {
  requestedSpeciesId: number;
  speciesId: number;
  formIndex: number;
  assetIndex: number;
};

export function ensurePwanAnimationState(project: ProjectState): PwanAnimationState {
  project.pwanAnimations ??= { overrides: [] };
  project.pwanAnimations.dirty ??= false;
  project.pwanAnimations.overrides ??= [];
  project.pwanAnimations.nativeCarrierBackups ??= {};
  return project.pwanAnimations;
}

export function hydratePwanAnimationsFromRom(project: ProjectState, rom: NintendoDSRom): void {
  const fileId = rom.filenames.idOf(PWAN_ARCHIVE_PATH);
  if (fileId === undefined) return;
  const state = ensurePwanAnimationState(project);
  if (state.dirty) return;
  try {
    const archive = new NARC(rom.files[fileId]);
    const config = archive.files[0] ?? new Uint8Array();
    state.overrides = parsePwanArchiveBytes(rom.files[fileId]);
    state.detectedArchive = {
      path: PWAN_ARCHIVE_PATH,
      version: readU16(config, 4),
      count: state.overrides.length,
    };
    state.loadError = undefined;
    state.dirty = false;
    hydrateTrainerPwanAnimationsFromRom(project, rom, PWAN_ARCHIVE_PATH);
  } catch (error) {
    state.loadError = error instanceof Error ? error.message : String(error);
    state.detectedArchive = undefined;
    state.overrides = [];
    state.dirty = false;
  }
}

export function getPwanRuntimeStatus(project: ProjectState): PwanRuntimeStatus {
  if (isW2AnimProject(project)) return { supported: true, installed: true, pmcInstalled: true, legacyInstalled: false,
    message: "w2anim is resident in this ROM. Animation edits use W2AS streams; no PWAN runtime is installed." };
  if (!["B", "W", "W2", "B2"].includes(project.session.baseVersion)) {
    return { supported: false, installed: false, message: "Animated sprites support stock US Black, White, Black 2 and White 2 projects." };
  }
  const pmc = getPmcInstallStatus(project);
  if (hasAnimStreamsRuntime(project)) {
    const updateAvailable = animStreamsRuntimeUpdateAvailable(project);
    return { supported: true, installed: true, pmcInstalled: pmc.installed, legacyInstalled: false, streaming: true,
      updateAvailable, message: updateAvailable ? "Update to keep sleeping Pokémon animated." : "Animated sprites stream from w2anim/streams.bin (Pokémon and trainers)." };
  }
  const installed = hasPwanRuntimeDll(project);
  const legacyInstalled = hasLegacyPwanRuntimeDll(project);
  if (installed || legacyPwanRuntimePaths(project).length) {
    return { supported: true, installed, pmcInstalled: pmc.installed, legacyInstalled, updateAvailable: true,
      message: "The PWAN runtime is installed. Update to the streaming runtime: sprites up to 128x128, frames on the battle heap instead of PMC's, deduplicated and compressed. Existing animations are converted at export." };
  }
  if (!pmc.installed) {
    return {
      supported: true,
      installed: false,
      pmcInstalled: false,
      legacyInstalled,
      message: legacyInstalled
        ? "Legacy White 2 PWAN support was detected. Install the streaming runtime to upgrade it."
        : "Installing animated sprite support will also install PMC.",
    };
  }
  return {
    supported: true,
    installed: false,
    pmcInstalled: true,
    legacyInstalled,
    message: legacyInstalled
      ? "Legacy White 2 PWAN support was detected. Install the streaming runtime to upgrade it."
      : "PMC is installed; install the animated sprite streaming runtime next.",
  };
}

/** An animated sprite runtime (the streaming one, or the split PWAN DLLs it replaces) is staged or in the ROM. */
export function hasPwanRuntimeDll(project: ProjectState): boolean {
  if (hasAnimStreamsRuntime(project)) return true;
  const paths = new Set(listCodeInjectionDlls(project).map((module) => module.path.toLowerCase()));
  if (project.session.baseVersion === "B2") return PWAN_B2_RUNTIME_PATHS.every((path) => paths.has(path.toLowerCase()));
  if (project.session.baseVersion === "W2") return PWAN_W2_RUNTIME_PATHS.every((path) => paths.has(path.toLowerCase()));
  return false;
}

export function hasLegacyPwanRuntimeDll(project: ProjectState): boolean {
  if (project.session.baseVersion !== "W2") return false;
  return listCodeInjectionDlls(project).some((module) => module.path.toLowerCase() === PWAN_LEGACY_W2_RUNTIME_PATH.toLowerCase());
}

export async function installPwanRuntime(project: ProjectState): Promise<void> {
  if (isNaturePaletteRuntimeInstalled(project)) return installCodeInjectionPatch(project, stagePwanRuntime);
  return stagePwanRuntime(project);
}
/**
 * Installs the streaming runtime (animStreamsModel). A ROM with the split PWAN runtimes is upgraded: their DLLs are
 * removed, its PWAN overrides (read from pwan.narc at load) are written as streams at export and pwan.narc is
 * removed. Nature palettes switch to their native renderer, which the streams keep (they use the native palette).
 */
async function stagePwanRuntime(project: ProjectState): Promise<void> {
  const natureEnabled = isNaturePaletteRuntimeInstalled(project);
  if (isW2AnimProject(project)) throw new Error("This ROM uses w2anim; installing PWAN would overwrite its renderer hooks");
  if (!["B", "W", "W2", "B2"].includes(project.session.baseVersion)) {
    throw new Error("Animated sprites support stock US Black, White, Black 2 and White 2 projects.");
  }
  if (project.originalRomBytes) {
    const compatibility = detectAnimStreamsCompatibility(project);
    if (!compatibility.compatible) throw new Error(pwanCompatibilityFailureSummary(compatibility));
  }
  const alreadyStreaming = hasAnimStreamsRuntime(project);
  const { removed } = await stageAnimStreamsRuntime(project);
  if (natureEnabled && (!alreadyStreaming || removed.length > 0) && (project.session.baseVersion === "W2" || project.session.baseVersion === "B2")) {
    await stageNaturePaletteRuntime(project, false);
  }
  recordGenericChange(project, "code_injection",
    removed.length ? `Animated sprite streaming runtime installed; replaced ${removed.map((path) => path.replace(/^patches\//u, "")).join(", ")}.`
      : alreadyStreaming ? "Animated sprite streaming runtime updated." : "Animated sprite streaming runtime installed.",
    "PWAN Runtime", { key: "pwan-runtime" });
}

/** The split PWAN runtimes (kept for ROMs built before the streaming runtime). */
export async function stageSplitPwanRuntime(project: ProjectState): Promise<void> {
  const natureEnabled = isNaturePaletteRuntimeInstalled(project);
  if (project.session.baseVersion !== "W2" && project.session.baseVersion !== "B2") {
    throw new Error("PWAN animation injection supports stock US Black 2 and White 2 projects.");
  }
  if (project.originalRomBytes) {
    const compatibility = detectPwanRuntimeCompatibility(project);
    if (!compatibility.compatible) throw new Error(pwanCompatibilityFailureSummary(compatibility));
  }
  const version = project.session.baseVersion;
  const artifacts = await loadBundledPwanRuntimeArtifacts(version);
  const retirementBytes = version === "W2" ? await loadLegacyRetirementRuntime() : undefined;
  const pmc = getPmcInstallStatus(project);
  if (!pmc.installed) await installBundledPmc(project);
  if (retirementBytes) await migrateLegacyW2Runtime(project, retirementBytes);
  for (const artifact of artifacts) stageCodeInjectionDll(project, artifact.fileName, artifact.bytes, "patches");
  if (natureEnabled) await stageNaturePaletteRuntime(project, true);
  const state = ensurePwanAnimationState(project);
  state.runtimeInstalled = true;
  state.dirty = true;
  recordGenericChange(
    project,
    "code_injection",
    version === "B2" ? "Black 2 split PWAN runtimes staged." : "White 2 split PWAN runtimes staged.",
    "PWAN Runtime",
    { key: "pwan-runtime" },
  );
}

export function canUninstallPwanRuntime(project: ProjectState): boolean {
  if (isW2AnimProject(project)) return false;
  if (hasAnimStreamsRuntime(project)) return true;
  if (isNaturePaletteRuntimeInstalled(project)) return getNaturePaletteRuntimeStatus(project).compatible;
  const paths = project.session.baseVersion === "B2" ? PWAN_B2_RUNTIME_PATHS : PWAN_W2_RUNTIME_PATHS;
  return paths.every((path) => canRemoveStagedCodeInjectionDll(project, path));
}

export function uninstallPwanRuntime(project: ProjectState): void | Promise<void> {
  if (hasAnimStreamsRuntime(project)) {
    unstageAnimStreamsRuntime(project);
    recordGenericChange(project, "code_injection", "Animated sprite streaming runtime removed; imported animations were preserved in the project.", "PWAN Runtime", { key: "pwan-runtime" });
    return;
  }
  if (isNaturePaletteRuntimeInstalled(project)) return removePwanPreservingNature(project);
  if (isW2AnimProject(project)) throw new Error("The resident w2anim renderer cannot be uninstalled as a PWAN DLL");
  if (project.session.baseVersion !== "W2" && project.session.baseVersion !== "B2") {
    throw new Error("PWAN animation injection supports stock US Black 2 and White 2 projects.");
  }
  const paths = project.session.baseVersion === "B2" ? PWAN_B2_RUNTIME_PATHS : PWAN_W2_RUNTIME_PATHS;
  if (!paths.every((path) => canRemoveStagedCodeInjectionDll(project, path))) {
    throw new Error("PWAN DLLs already built into the loaded ROM cannot be removed by this editor yet.");
  }
  for (const path of paths) removeStagedCodeInjectionDll(project, path);
  const state = ensurePwanAnimationState(project);
  state.runtimeInstalled = false;
  recordGenericChange(
    project,
    "code_injection",
    "Split PWAN runtime DLLs removed; imported PWAN assets were preserved.",
    "PWAN Runtime",
    { key: "pwan-runtime" },
  );
}

async function loadLegacyRetirementRuntime(): Promise<Uint8Array> {
  const response = await fetch(PWAN_LEGACY_RETIREMENT_URL);
  if (!response.ok) throw new Error(`Could not load the bundled legacy PWAN retirement runtime (${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if ((await sha256Hex(bytes)) !== PWAN_LEGACY_RETIREMENT_SHA256) {
    throw new Error("The bundled legacy PWAN retirement runtime failed its integrity check.");
  }
  return bytes;
}

async function migrateLegacyW2Runtime(project: ProjectState, retirementBytes: Uint8Array): Promise<void> {
  const stagedLegacy = project.fileSystem?.additions?.[PWAN_LEGACY_W2_RUNTIME_PATH];
  if (stagedLegacy) {
    await assertKnownLegacyRuntime(stagedLegacy);
    delete project.fileSystem?.additions?.[PWAN_LEGACY_W2_RUNTIME_PATH];
    if (project.codeInjection?.modules) {
      project.codeInjection.modules = project.codeInjection.modules.filter(
        (module) => module.path.toLowerCase() !== PWAN_LEGACY_W2_RUNTIME_PATH.toLowerCase(),
      );
    }
  }

  if (!hasLegacyPwanRuntimeDll(project)) return;

  const romBytes = project.originalRomBytes ?? (await loadActiveRomBytes());
  if (!romBytes) {
    if (hasLegacyPwanRuntimeDll(project)) throw new Error("Reload the ROM before upgrading the legacy White 2 PWAN runtime.");
    return;
  }
  const rom = new NintendoDSRom(romBytes, { fileData: "view" });
  const fileId = rom.filenames.idOf(PWAN_LEGACY_W2_RUNTIME_PATH);
  if (fileId === undefined) return;
  const activeBytes = project.fileSystem?.replacements?.[fileId] ?? rom.files[fileId] ?? new Uint8Array();
  const hash = await sha256Hex(activeBytes);
  if (hash === PWAN_LEGACY_RETIREMENT_SHA256) return;
  if (hash !== PWAN_LEGACY_W2_SHA256) {
    throw new Error(
      `A custom or unknown DLL already uses ${PWAN_LEGACY_W2_RUNTIME_PATH}. Remove or rename it before installing the split PWAN runtime.`,
    );
  }
  setRomFileReplacement(project, fileId, retirementBytes);
}

async function assertKnownLegacyRuntime(bytes: Uint8Array): Promise<void> {
  const hash = await sha256Hex(bytes);
  if (hash !== PWAN_LEGACY_W2_SHA256 && hash !== PWAN_LEGACY_RETIREMENT_SHA256) {
    throw new Error(
      `A custom or unknown DLL already uses ${PWAN_LEGACY_W2_RUNTIME_PATH}. Remove or rename it before installing the split PWAN runtime.`,
    );
  }
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const input = new Uint8Array(bytes.length);
  input.set(bytes);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", input);
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

export function buildPwanOverride(input: PwanOverrideInput): PwanAnimationOverride {
  validatePwanSpeciesId(input.speciesId);
  const front = buildPwanOverrideSide({ fileName: input.frontFileName, gifBytes: input.frontGifBytes, compileOptions: input.compileOptions });
  const back = buildPwanOverrideSide({ fileName: input.backFileName, gifBytes: input.backGifBytes, compileOptions: input.compileOptions });
  return normalizePwanOverride({
    speciesId: input.speciesId,
    formIndex: input.formIndex,
    assetIndex: input.assetIndex,
    front,
    back,
    nativePaletteSource: input.nativePaletteSource ?? "back",
    carrierTemplate: "w2u-gen6-placeholder",
  });
}

export async function buildPwanOverrideAsync(input: PwanOverrideInput): Promise<PwanAnimationOverride> {
  validatePwanSpeciesId(input.speciesId);
  const [front, back] = await Promise.all([
    buildPwanOverrideSideAsync({ fileName: input.frontFileName, gifBytes: input.frontGifBytes, compileOptions: input.compileOptions }),
    buildPwanOverrideSideAsync({ fileName: input.backFileName, gifBytes: input.backGifBytes, compileOptions: input.compileOptions }),
  ]);
  return normalizePwanOverride({
    speciesId: input.speciesId,
    formIndex: input.formIndex,
    assetIndex: input.assetIndex,
    front,
    back,
    nativePaletteSource: input.nativePaletteSource ?? "back",
    carrierTemplate: "w2u-gen6-placeholder",
  });
}

export function buildPwanOverrideSide(input: PwanOverrideSideInput): PwanOverrideSide {
  return pwanOverrideSideFromCompileResult(input, compileGifToPwan(input.gifBytes, input.compileOptions));
}

export async function buildPwanOverrideSideAsync(input: PwanOverrideSideInput): Promise<PwanOverrideSide> {
  return pwanOverrideSideFromCompileResult(input, await compileGifToPwanAsync(input.gifBytes, input.compileOptions));
}

/** Apply the exact compiled bytes reviewed in the import preview, without recompiling. */
export function pwanOverrideSideFromCompileResult(input: PwanOverrideSideInput, result: PwanCompileResult): PwanOverrideSide {
  return {
    sourceFileName: input.fileName,
    sourceGifBytes: input.gifBytes.slice(),
    pwanBytes: result.pwanBytes.slice(),
    visibleHeight: result.visibleHeight,
    frameCount: result.frameCount,
    uniqueFrameCount: result.uniqueFrameCount,
    timelineCount: result.timelineCount,
    totalTicks: result.totalTicks,
    paletteBgr555: result.paletteBgr555.slice(),
    speedScale: 1,
    framesPerSecond: pwanFramesPerSecond(result.pwanBytes),
    scale: 1,
    scaleMode: PWAN_DEFAULT_FRAME_SCALE_MODE,
    outlineThreshold: PWAN_DEFAULT_OUTLINE_THRESHOLD,
    offsetX: 0,
    offsetY: 0,
    notes: [...result.warnings],
  };
}

export function buildPwanOverrideSideFromPwanBytes(
  pwanBytes: Uint8Array,
  sourceFileName: string,
  options: { deferVisibleHeight?: boolean } = {},
): PwanOverrideSide {
  const header = parsePwanHeader(pwanBytes);
  validatePwan(pwanBytes);
  const result: PwanOverrideSide = {
    sourceFileName,
    sourceGifBytes: new Uint8Array(),
    pwanBytes: pwanBytes.slice(),
    frameCount: header.timelineCount,
    uniqueFrameCount: header.frameCount,
    timelineCount: header.timelineCount,
    totalTicks: header.totalTicks,
    paletteBgr555: pwanPalette(pwanBytes),
    speedScale: 1,
    framesPerSecond: pwanFramesPerSecond(pwanBytes),
    scale: 1,
    scaleMode: PWAN_DEFAULT_FRAME_SCALE_MODE,
    outlineThreshold: PWAN_DEFAULT_OUTLINE_THRESHOLD,
    offsetX: 0,
    offsetY: 0,
  };
  if (!options.deferVisibleHeight) result.visibleHeight = pwanVisibleHeight(pwanBytes);
  return result;
}

export function ensurePwanOverrideSideVisibleHeight(side: PwanOverrideSide): number {
  side.visibleHeight ??= pwanVisibleHeight(ensurePwanSidePreview(side));
  return side.visibleHeight;
}

export function ensurePwanOverrideBackNcecY(override: PwanAnimationOverride): 43 | 48 | undefined {
  if (!override.back) {
    override.backNcecY = undefined;
    return undefined;
  }
  override.backNcecY ??= deriveBackNcecY(ensurePwanSidePreview(override.back), ensurePwanOverrideSideVisibleHeight(override.back));
  return override.backNcecY;
}

export function upsertPwanOverride(project: ProjectState, override: PwanAnimationOverride, options: { resetNaturePalettes?: boolean } = {}): void {
  const state = ensurePwanAnimationState(project);
  const normalized = normalizePwanOverride(override);
  captureOriginalSpriteBeforeFirstOverride(project, pwanAssetIndex(normalized));
  const index = findPwanOverrideIndex(state, normalized.speciesId, normalized.formIndex);
  protectPwanNaturePalettes(project, index < 0 ? undefined : state.overrides[index], normalized, options.resetNaturePalettes);
  if (index === -1) state.overrides.push(normalized);
  else state.overrides[index] = normalized;
  state.dirty = true;
  state.overrides.sort((a, b) => a.speciesId - b.speciesId || (a.formIndex ?? 0) - (b.formIndex ?? 0));
  recordGenericChange(project, "pokemon_sprites", `PWAN override saved for species ${normalized.speciesId}.`, `Species ${normalized.speciesId}`, {
    key: `pwan-override:${normalized.speciesId}:${normalized.formIndex ?? 0}`,
  });
}

export function upsertPwanOverrideSide(project: ProjectState, input: PwanOverrideSideUpsert): PwanAnimationOverride {
  validatePwanSpeciesId(input.speciesId);
  const state = ensurePwanAnimationState(project);
  const index = findPwanOverrideIndex(state, input.speciesId, input.formIndex);
  const previous = index === -1 ? undefined : state.overrides[index];
  const override = normalizePwanOverride({
    speciesId: input.speciesId,
    formIndex: input.formIndex ?? previous?.formIndex,
    assetIndex: input.assetIndex ?? previous?.assetIndex,
    front: input.side === "front" ? input.sideData : previous?.front,
    back: input.side === "back" ? input.sideData : previous?.back,
    nativePaletteSource: input.nativePaletteSource ?? previous?.nativePaletteSource ?? input.side,
    carrierTemplate: "w2u-gen6-placeholder",
  });
  captureOriginalSpriteBeforeFirstOverride(project, pwanAssetIndex(override));
  protectPwanNaturePalettes(project, previous, override, input.resetNaturePalettes);
  if (index === -1) state.overrides.push(override);
  else state.overrides[index] = override;
  state.dirty = true;
  state.overrides.sort((a, b) => a.speciesId - b.speciesId || (a.formIndex ?? 0) - (b.formIndex ?? 0));
  recordGenericChange(project, "pokemon_sprites", `PWAN ${input.side} override saved for species ${override.speciesId}.`, `Species ${override.speciesId}`, {
    key: `pwan-override:${override.speciesId}:${override.formIndex ?? 0}:${input.side}`,
  });
  return override;
}

export function removePwanOverride(project: ProjectState, speciesId: number): void {
  const state = ensurePwanAnimationState(project);
  const removed = state.overrides.filter((override) => override.speciesId === speciesId);
  state.overrides = state.overrides.filter((override) => override.speciesId !== speciesId);
  removed.forEach((override) => restoreNativeCarrierBackup(project, pwanAssetIndex(override)));
  if (removed.length > 0) state.dirty = true;
  recordGenericChange(project, "pokemon_sprites", `PWAN override removed for species ${speciesId}.`, `Species ${speciesId}`, {
    key: `pwan-override-remove:${speciesId}`,
  });
}

export type OriginalPokemonSprite = {
  override: PwanAnimationOverride;
  /** Native sprite id that nature palette records are keyed by. */
  spriteId: number;
  /** Nature palettes made for the imported animation; restoring clears them. */
  animatedNaturePalettes: number;
};

/**
 * The species form's own sprite files, saved by this project before its first
 * animated import, if they can still be put back.
 */
export function findOriginalPokemonSprite(project: ProjectState, speciesId: number, formIndex = 0): OriginalPokemonSprite | undefined {
  let override: PwanAnimationOverride | undefined;
  try {
    override = findPwanOverrideForSpecies(project, speciesId, formIndex);
  } catch {
    return undefined;
  }
  if (!override || !project.pwanAnimations?.nativeCarrierBackups?.[String(pwanAssetIndex(override))]) return undefined;
  const spriteId = resolvePokemonSpriteId(project, override.speciesId, override.formIndex ?? 0);
  return { override, spriteId, animatedNaturePalettes: countAnimatedNaturePalettes(project, spriteId) };
}

/** Nature palettes recorded against a sprite's animated sides rather than its native frames. */
export function countAnimatedNaturePalettes(project: ProjectState, spriteId: number): number {
  return countNaturePaletteSource(project, spriteId, "pwan-front") + countNaturePaletteSource(project, spriteId, "pwan-back");
}

function clearAnimatedNaturePalettes(project: ProjectState, spriteId: number): void {
  if (countAnimatedNaturePalettes(project, spriteId) === 0) return;
  resetNaturePaletteSource(project, spriteId, "pwan-front");
  resetNaturePaletteSource(project, spriteId, "pwan-back");
}

/**
 * Undoes GIF imports for one species form: drops its animated override and puts
 * back the sprite files saved before the first import. Returns false when this
 * project holds no saved original for it.
 */
export function restoreOriginalPokemonSprite(project: ProjectState, speciesId: number, formIndex = 0): boolean {
  const original = findOriginalPokemonSprite(project, speciesId, formIndex);
  if (!original) return false;
  const state = ensurePwanAnimationState(project);
  const assetIndex = pwanAssetIndex(original.override);
  state.overrides = state.overrides.filter((entry) => pwanAssetIndex(entry) !== assetIndex);
  restoreNativeCarrierBackup(project, assetIndex);
  clearAnimatedNaturePalettes(project, original.spriteId);
  state.dirty = true;
  recordGenericChange(project, "pokemon_sprites", `Restored the original sprite for species ${original.override.speciesId}.`, `Species ${original.override.speciesId}`, {
    key: `pwan-override-restore:${original.override.speciesId}:${original.override.formIndex ?? 0}`,
  });
  return true;
}

/**
 * Puts a species form's sprite files back from another source (the same files in an unedited ROM), for
 * projects with no saved original. Any animated override on the slot goes with them, so an export no
 * longer streams it or patches the files again.
 */
export function restorePokemonSpriteFiles(project: ProjectState, speciesId: number, formIndex: number, files: readonly Uint8Array[]): void {
  const store = project.narcs.pokemon_sprites;
  if (!store) throw new Error("Pokemon sprite NARC is not loaded");
  if (files.length !== FILES_PER_SPRITE) throw new Error(`A sprite needs ${FILES_PER_SPRITE} files, not ${files.length}.`);
  const spriteId = resolvePokemonSpriteId(project, speciesId, formIndex);
  const base = spriteId * FILES_PER_SPRITE;
  if (base + FILES_PER_SPRITE > store.rawFiles.length) throw new Error(`Sprite ${spriteId} is missing data`);
  let override: PwanAnimationOverride | undefined;
  try {
    override = findPwanOverrideForSpecies(project, speciesId, formIndex);
  } catch {
    override = undefined;
  }
  const assets = new Set([spriteId, ...(override ? [pwanAssetIndex(override)] : [])]);
  const state = project.pwanAnimations;
  if (state) {
    const kept = state.overrides.filter((entry) => !assets.has(pwanAssetIndex(entry)));
    if (kept.length !== state.overrides.length) {
      state.overrides = kept;
      state.dirty = true;
    }
    // Copied before an import, these files are now older than what is in the slot.
    for (const asset of assets) delete state.nativeCarrierBackups?.[String(asset)];
  }
  files.forEach((file, offset) => {
    store.rawFiles[base + offset] = file.slice();
    markDirty(project, "pokemon_sprites", base + offset);
  });
  clearAnimatedNaturePalettes(project, spriteId);
  recordGenericChange(project, "pokemon_sprites", `Restored the original sprite for species ${speciesId} from an unedited ROM.`, `Species ${speciesId}`, {
    key: `pokemon-sprite-original:${spriteId}`,
  });
}

export function discardPwanFormOverride(project: ProjectState, speciesId: number, formIndex: number): void {
  discardPwanOverrides(project, (override) => override.speciesId === speciesId && (override.formIndex ?? 0) === formIndex);
}

function discardPwanOverrides(project: ProjectState, matches: (override: PwanAnimationOverride) => boolean): void {
  const state = project.pwanAnimations;
  if (!state?.overrides.length) return;
  const kept = state.overrides.filter((override) => !matches(override));
  if (kept.length === state.overrides.length) return;
  const keptAssets = new Set(kept.map(pwanAssetIndex));
  for (const override of state.overrides) {
    if (!keptAssets.has(pwanAssetIndex(override))) delete state.nativeCarrierBackups?.[pwanAssetIndex(override)];
  }
  // The form's native graphics are being deleted or were already deleted.
  // Restoring a carrier backup here could repopulate a deleted sprite slot.
  state.overrides = kept;
  state.dirty = true;
}

export function removePwanOverrideSide(project: ProjectState, speciesId: number, side: PwanSide, formIndex = 0): void {
  const state = ensurePwanAnimationState(project);
  const index = findPwanOverrideIndex(state, speciesId, formIndex);
  if (index === -1) return;
  const override = state.overrides[index]!;
  restoreNativeCarrierBackup(project, pwanAssetIndex(override));
  delete override[side];
  if (!override.front && !override.back) {
    state.overrides.splice(index, 1);
  } else {
    state.overrides[index] = normalizePwanOverride(override);
    captureNativeCarrierBackup(project, pwanAssetIndex(state.overrides[index]!));
  }
  state.dirty = true;
  recordGenericChange(project, "pokemon_sprites", `PWAN ${side} override removed for species ${speciesId}.`, `Species ${speciesId}`, {
    key: `pwan-override-remove:${speciesId}:${formIndex}:${side}`,
  });
}

export function setPwanOverrideSideSpeed(
  project: ProjectState,
  speciesId: number,
  side: PwanSide,
  speedScale: number,
  options: PwanOverrideSideSpeedOptions = {},
): PwanOverrideSide | undefined {
  const state = ensurePwanAnimationState(project);
  const index = findPwanOverrideIndex(state, speciesId, options.formIndex);
  const override = index === -1 ? undefined : state.overrides[index];
  const sideData = override?.[side];
  if (!override || !sideData) return undefined;
  const previousSpeed = normalizePwanSpeedScale(sideData.speedScale ?? 1);
  const nextSpeed = normalizePwanSpeedScale(speedScale);
  if (Math.abs(previousSpeed - nextSpeed) < 0.001) {
    sideData.speedScale = nextSpeed;
    return sideData;
  }
  const scaled = scalePwanTimelineSpeed(ensurePwanSidePreview(sideData), previousSpeed / nextSpeed);
  sideData.pwanBytes = scaled.pwanBytes;
  if (sideData.offsetBasePwanBytes) sideData.offsetBasePwanBytes = scalePwanTimelineSpeed(sideData.offsetBasePwanBytes, previousSpeed / nextSpeed).pwanBytes;
  sideData.totalTicks = scaled.totalTicks;
  sideData.speedScale = nextSpeed;
  sideData.framesPerSecond = pwanFramesPerSecond(sideData.pwanBytes);
  state.overrides[index] = normalizePwanOverride(override);
  state.dirty = true;
  if (options.recordChange ?? true) {
    recordGenericChange(project, "pokemon_sprites", `PWAN ${side} speed set to ${formatPwanSpeedScale(nextSpeed)}x for species ${speciesId}.`, `Species ${speciesId}`, {
      key: `pwan-override-speed:${speciesId}:${options.formIndex ?? 0}:${side}`,
    });
  }
  return state.overrides[index]?.[side];
}

export function setPwanOverrideSideOffset(
  project: ProjectState,
  speciesId: number,
  side: PwanSide,
  offsetX: number,
  offsetY: number,
  options: PwanOverrideSideOffsetOptions = {},
): PwanOverrideSide | undefined {
  const state = ensurePwanAnimationState(project);
  const index = findPwanOverrideIndex(state, speciesId, options.formIndex);
  const override = index === -1 ? undefined : state.overrides[index];
  const sideData = override?.[side];
  if (!override || !sideData) return undefined;
  const nextX = normalizePwanOffset(offsetX);
  const nextY = normalizePwanOffset(offsetY);
  if ((sideData.offsetX ?? 0) === nextX && (sideData.offsetY ?? 0) === nextY) return sideData;
  sideData.offsetBasePwanBytes ??= ensurePwanSidePreview(sideData).slice();
  const shifted = shiftPwanFrames(sideData.offsetBasePwanBytes, nextX, nextY);
  sideData.pwanBytes = shifted.pwanBytes;
  sideData.visibleHeight = shifted.visibleHeight;
  sideData.offsetX = nextX;
  sideData.offsetY = nextY;
  state.overrides[index] = normalizePwanOverride(override);
  state.dirty = true;
  if (options.recordChange ?? true) {
    recordGenericChange(project, "pokemon_sprites", `PWAN ${side} offset set to ${nextX}, ${nextY} for species ${speciesId}.`, `Species ${speciesId}`, {
      key: `pwan-override-offset:${speciesId}:${options.formIndex ?? 0}:${side}`,
    });
  }
  return state.overrides[index]?.[side];
}

export async function materializePwanAnimations(project: ProjectState, rom?: NintendoDSRom): Promise<void> {
  // Recover projects saved by versions that removed the form without removing its animation.
  discardPwanOverrides(project, (override) => isRemovedPokemonForm(project, override.speciesId, override.formIndex ?? 0));
  if (isW2AnimProject(project)) {
    rom ??= project.originalRomBytes ? new NintendoDSRom(project.originalRomBytes, { fileData: "view" }) : undefined;
    if (!rom) throw new Error("Reload the w2anim ROM before exporting animations");
    await materializeW2AnimAnimations(project, rom);
    return;
  }
  const state = project.pwanAnimations;
  const trainerState = project.trainerPwanAnimations;
  const speciesDirty = Boolean(state?.dirty);
  const trainerDirty = Boolean(trainerState?.dirty);
  if (!speciesDirty && !trainerDirty) return;
  rom ??= project.originalRomBytes ? new NintendoDSRom(project.originalRomBytes, { fileData: "view" }) : undefined;
  if (hasAnimStreamsRuntime(project)) {
    await materializeAnimStreams(project, rom);
    return;
  }
  const archiveFileId = rom?.filenames.idOf(PWAN_ARCHIVE_PATH);
  const archiveBytes = (archiveFileId === undefined ? undefined : project.fileSystem?.replacements?.[archiveFileId])
    ?? project.fileSystem?.additions?.[PWAN_ARCHIVE_PATH]
    ?? (archiveFileId === undefined ? undefined : rom?.files[archiveFileId]);
  const sourceArchive = archiveBytes ? new NARC(archiveBytes) : undefined;
  const overrides = activePwanOverrides(project.pwanAnimations?.overrides ?? []);
  const trainerOverrides = project.trainerPwanAnimations?.overrides ?? [];
  if (speciesDirty) {
    const status = getPwanRuntimeStatus(project);
    if (!status.supported) throw new Error(status.message);
    if (overrides.length > 0 && !status.installed) throw new Error("Install the PWAN animation runtime before exporting animated Pokémon sprite overrides.");
  }
  if (trainerDirty) {
    const status = getTrainerPwanRuntimeStatus(project);
    if (!status.supported) throw new Error(status.message);
    if (trainerOverrides.length > 0 && !status.installed) throw new Error("Install the trainer PWAN runtime before exporting animated trainer sprite overrides.");
  }
  const sorted = [...overrides].sort((a, b) => a.speciesId - b.speciesId || (a.formIndex ?? 0) - (b.formIndex ?? 0));
  // Both PWAN domains share one archive, but their native carrier stores are
  // independent. Rebuilding one domain must not touch the other's carriers.
  if (speciesDirty && sorted.length > 0) {
    if (!project.narcs.pokemon_sprites) throw new Error("Pokemon Sprites must be loaded before exporting PWAN animation overrides.");
    const carrier = await loadBundledPwanCarrierTemplate(project.session.baseVersion === "B2" ? "B2" : "W2");
    sorted.forEach((override) => {
      validatePwanOverrideTarget(project, override);
      applyPwanCarrierPatch(project, override, carrier);
    });
  }
  const trainerCarrier = trainerDirty
    ? await materializeTrainerPwanCarrier(project)
    : trainerState?.carrierGraphicIndex ?? 0xffff;
  const bytes = mergePwanArchive(sourceArchive, {
    species: speciesDirty || !sourceArchive ? sorted : undefined,
    trainer: trainerDirty || !sourceArchive ? { overrides: trainerOverrides, carrierGraphicIndex: trainerCarrier } : undefined,
  });
  // Keep the last staged archive available until the replacement is complete.
  clearMaterializedPwanFiles(project, speciesDirty);
  writePwanArchiveFile(project, rom, bytes);
}

/** Streaming runtime export: every Pokémon and trainer override is rewritten (carriers, streams.bin, its index). */
async function materializeAnimStreams(project: ProjectState, rom: NintendoDSRom | undefined): Promise<void> {
  const overrides = sortedPwanOverrides(project.pwanAnimations?.overrides ?? []);
  const trainers = project.trainerPwanAnimations?.overrides ?? [];
  if (overrides.length) {
    if (!project.narcs.pokemon_sprites) throw new Error("Pokemon Sprites must be loaded before exporting animated Pokémon sprites.");
    const carrier = await loadBundledPwanCarrierTemplate(project.session.baseVersion === "B2" ? "B2" : "W2");
    for (const override of overrides) {
      validatePwanOverrideTarget(project, override);
      applyPwanCarrierPatch(project, override, carrier);
    }
    applyFullSizeBlockFiles(project, overrides);
  }
  const trainerCarrier = trainers.length || project.trainerPwanAnimations?.carrierGraphicIndex !== undefined
    ? await materializeTrainerPwanCarrier(project) : undefined;
  clearMaterializedPwanFiles(project, true);
  writeAnimStreams(project, rom, { pokemon: overrides, trainers, trainerCarrierGraphicIndex: trainerCarrier });
  if (project.pwanAnimations) project.pwanAnimations.detectedArchive = { path: animStreamsRuntimePath(project) ?? "", version: 1, count: overrides.length };
}

export function buildPwanConfig(overrides: PwanAnimationOverride[]): Uint8Array {
  const active = sortedPwanOverrides(overrides);
  if (active.length > MAX_PWAN_OVERRIDES) throw new Error(`PWAN runtime supports up to ${MAX_PWAN_OVERRIDES} species overrides.`);
  const out = new Uint8Array(CONFIG_HEADER_BYTES + active.length * CONFIG_ENTRY_BYTES);
  const view = new DataView(out.buffer);
  out.set(new TextEncoder().encode(CONFIG_MAGIC), 0);
  view.setUint16(4, PWAN_CONFIG_VERSION, true);
  view.setUint16(6, active.length, true);
  view.setUint32(8, PWAN_MAX_TIMELINE, true);
  view.setUint32(12, CONFIG_HEADER_BYTES, true);
  active.forEach((override, index) => {
    const offset = CONFIG_HEADER_BYTES + index * CONFIG_ENTRY_BYTES;
    const assetIndex = pwanAssetIndex(override);
    if (assetIndex > PWAN_MAX_ASSET_INDEX) throw new Error(`PWAN asset index ${assetIndex} is above the runtime cap ${PWAN_MAX_ASSET_INDEX}.`);
    const flags = pwanOverrideFlags(override);
    view.setUint16(offset, override.speciesId, true);
    out[offset + 2] = ((override.formIndex ?? 0) & PWAN_CONFIG_FORM_MASK) | ((flags & 0x03) << 5);
    view.setUint16(offset + 3, assetIndex, true);
  });
  return out;
}

export function buildPwanArchive(
  overrides: PwanAnimationOverride[],
  trainerOverrides: TrainerPwanAnimationOverride[] = [],
  trainerCarrierGraphicIndex = 0xffff,
): Uint8Array {
  return mergePwanArchive(undefined, {
    species: overrides,
    trainer: { overrides: trainerOverrides, carrierGraphicIndex: trainerCarrierGraphicIndex },
  });
}

/** Omitted domains retain their exact config and asset member bytes. */
export function mergePwanArchive(
  source: NARC | undefined,
  updates: {
    species?: PwanAnimationOverride[];
    trainer?: { overrides: TrainerPwanAnimationOverride[]; carrierGraphicIndex: number };
  },
): Uint8Array {
  let files = source?.files.slice(0, TRAINER_PWAN_CONFIG_MEMBER_ID) ?? [buildPwanConfig([])];
  if (updates.species !== undefined) {
    const active = sortedPwanOverrides(updates.species);
    files = [buildPwanConfig(active)];
    for (const override of active) {
      const assetIndex = pwanAssetIndex(override);
      if (override.front) files[pwanArchiveMemberId(assetIndex, "front")] = ensurePwanSidePreview(override.front);
      if (override.back) files[pwanArchiveMemberId(assetIndex, "back")] = ensurePwanSidePreview(override.back);
    }
  }
  const trainer = updates.trainer;
  if (trainer === undefined) {
    source?.files.slice(TRAINER_PWAN_CONFIG_MEMBER_ID).forEach((file, index) => {
      files[TRAINER_PWAN_CONFIG_MEMBER_ID + index] = file;
    });
  } else if (trainer.overrides.length > 0 || trainer.carrierGraphicIndex !== 0xffff) {
    files[TRAINER_PWAN_CONFIG_MEMBER_ID] = buildTrainerPwanConfig(trainer.overrides, trainer.carrierGraphicIndex);
    for (const override of trainer.overrides) {
      files[trainerPwanAssetMemberId(override.assetIndex ?? override.graphicIndex)] = override.animation.pwanBytes;
    }
  }
  const maxMember = Math.max(0, files.length - 1);
  for (let memberId = 0; memberId <= maxMember; memberId += 1) files[memberId] ??= new Uint8Array();
  return buildKnarcStylePwanNarc(files);
}

export function parsePwanArchiveBytes(bytes: Uint8Array): PwanAnimationOverride[] {
  const archive = new NARC(bytes);
  return parsePwanArchive(archive);
}

export function parsePwanArchive(archive: NARC): PwanAnimationOverride[] {
  const config = archive.files[0] ?? new Uint8Array();
  if (readAscii(config, 0, 4) !== CONFIG_MAGIC) throw new Error("PWAN archive config is missing PWNC magic.");
  const version = readU16(config, 4);
  if (version !== PWAN_CONFIG_VERSION) throw new Error(`Unsupported PWAN config version ${version}; expected ${PWAN_CONFIG_VERSION}.`);
  const count = readU16(config, 6);
  const entryOffset = readU32(config, 12) || CONFIG_HEADER_BYTES;
  if (entryOffset + count * CONFIG_ENTRY_BYTES > config.length) throw new Error("PWAN archive config is truncated.");
  const overrides: PwanAnimationOverride[] = [];
  for (let index = 0; index < count; index += 1) {
    const offset = entryOffset + index * CONFIG_ENTRY_BYTES;
    const speciesId = readU16(config, offset);
    const packedFormFlags = config[offset + 2] ?? 0;
    const formIndex = packedFormFlags & PWAN_CONFIG_FORM_MASK;
    const flags = (packedFormFlags >>> 5) & 0x03;
    const assetIndex = readU16(config, offset + 3);
    const front = flags & PWAN_CONFIG_FRONT_FLAG ? pwanArchiveSide(archive, assetIndex, "front") : undefined;
    const back = flags & PWAN_CONFIG_BACK_FLAG ? pwanArchiveSide(archive, assetIndex, "back") : undefined;
    if (!front && !back) continue;
    overrides.push(
      normalizePwanOverride(
        {
          speciesId,
          formIndex,
          assetIndex: assetIndex === speciesId ? undefined : assetIndex,
          front,
          back,
          nativePaletteSource: back ? "back" : "front",
          carrierTemplate: "w2u-gen6-placeholder",
        },
        { deferBackNcecY: true },
      ),
    );
  }
  return overrides.sort((a, b) => a.speciesId - b.speciesId || (a.formIndex ?? 0) - (b.formIndex ?? 0));
}

export function pwanAssetPath(speciesId: number, side: "front" | "back"): string {
  return `${PWAN_ARCHIVE_PATH}:${String(pwanArchiveMemberId(speciesId, side)).padStart(4, "0")}.bin`;
}

export function pwanAssetIndex(override: Pick<PwanAnimationOverride, "speciesId" | "assetIndex">): number {
  return override.assetIndex ?? override.speciesId;
}

export function pwanArchiveMemberId(assetIndex: number, side: PwanSide): number {
  return assetIndex * 2 + (side === "back" ? 1 : 0) + 1;
}

export function pwanOverrideHasSide(override: PwanAnimationOverride, side: PwanSide): boolean {
  return Boolean(override[side]);
}

export function resolvePwanSpeciesTarget(project: ProjectState, speciesId: number, formIndex = 0): PwanSpeciesTarget {
  const formOwner = formIndex <= 0 ? findPokemonPersonalFormOwner(project, speciesId) : undefined;
  const resolvedSpeciesId = formOwner?.speciesId ?? speciesId;
  const resolvedFormIndex = formOwner?.formIndex ?? formIndex;
  const target = {
    requestedSpeciesId: speciesId,
    speciesId: resolvedSpeciesId,
    formIndex: resolvedFormIndex,
    assetIndex: resolvePwanAssetIndex(project, resolvedSpeciesId, resolvedFormIndex, speciesId),
  };
  validatePwanSpeciesTarget(project, target);
  return target;
}

export function listPwanSpeciesTargets(project: ProjectState): PwanSpeciesTarget[] {
  const count = project.narcs.personal?.fileCount ?? project.texts.banks.pokedex?.length ?? 650;
  const targets: PwanSpeciesTarget[] = [];
  for (let requestedSpeciesId = 1; requestedSpeciesId < count; requestedSpeciesId += 1) {
    try {
      targets.push(resolvePwanSpeciesTarget(project, requestedSpeciesId));
    } catch {
      // Expanded personal records that do not belong to a vanilla B2 species
      // are intentionally omitted without preventing valid imports.
    }
  }
  return targets;
}

export function findPwanOverrideForSpecies(project: ProjectState, speciesId: number, formIndex = 0): PwanAnimationOverride | undefined {
  const target = resolvePwanSpeciesTarget(project, speciesId, formIndex);
  hydrateW2AnimPokemonTarget(project, target.speciesId, target.formIndex);
  const overrides = project.pwanAnimations?.overrides ?? [];
  return (
    overrides.find((entry) => entry.speciesId === target.speciesId && (entry.formIndex ?? 0) === target.formIndex) ??
    overrides.find((entry) => pwanAssetIndex(entry) === target.assetIndex) ??
    overrides.find((entry) => entry.speciesId === speciesId && (entry.formIndex ?? 0) === formIndex)
  );
}

export function normalizePwanSpeedScale(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(PWAN_MIN_SPEED_SCALE, Math.min(PWAN_MAX_SPEED_SCALE, Math.round(value * 10) / 10));
}

export function formatPwanSpeedScale(value: number): string {
  return normalizePwanSpeedScale(value).toFixed(1).replace(/\.0$/u, "");
}

export function normalizePwanOffset(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(PWAN_MIN_OFFSET, Math.min(PWAN_MAX_OFFSET, Math.round(value)));
}

export function normalizePwanFrameScale(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(PWAN_MIN_FRAME_SCALE, Math.min(PWAN_MAX_FRAME_SCALE, Math.round(value / PWAN_FRAME_SCALE_STEP) * PWAN_FRAME_SCALE_STEP));
}

export function formatPwanFrameScale(value: number): string {
  return `${normalizePwanFrameScale(value).toFixed(2).replace(/0$/u, "").replace(/\.0$/u, "")}x`;
}

export function normalizePwanFrameScaleMode(value: unknown): PwanFrameScaleMode {
  return value === "outlineFill" ? "outlineFill" : "nearest";
}

export function normalizePwanOutlineThreshold(value: number): number {
  if (!Number.isFinite(value)) return PWAN_DEFAULT_OUTLINE_THRESHOLD;
  return Math.max(PWAN_MIN_OUTLINE_THRESHOLD, Math.min(PWAN_MAX_OUTLINE_THRESHOLD, Math.round(value)));
}

function validatePwanSpeciesId(speciesId: number): void {
  if (!Number.isInteger(speciesId) || speciesId <= 0) throw new Error("Choose a valid vanilla species id.");
}

function validatePwanSpeciesTarget(project: ProjectState, target: PwanSpeciesTarget): void {
  validatePwanSpeciesId(target.speciesId);
  if (["B", "W", "B2"].includes(project.session?.baseVersion ?? "") && target.speciesId > 649 && !isAddedSpecies(project, target.speciesId)) {
    throw new Error("Black, White and Black 2 PWAN imports support vanilla Gen 5 species only (1-649).");
  }
  validatePwanAssetIndex(project, target.assetIndex);
}

function validatePwanOverrideTarget(project: ProjectState, override: PwanAnimationOverride): void {
  validatePwanSpeciesTarget(project, {
    requestedSpeciesId: override.speciesId,
    speciesId: override.speciesId,
    formIndex: override.formIndex ?? 0,
    assetIndex: pwanAssetIndex(override),
  });
}

function validatePwanAssetIndex(project: ProjectState, assetIndex: number): void {
  if (!Number.isInteger(assetIndex) || assetIndex < 0 || assetIndex > PWAN_MAX_ASSET_INDEX) {
    throw new Error(`PWAN sprite asset ${assetIndex} is outside the supported runtime range.`);
  }
  const store = project.narcs.pokemon_sprites;
  if (store && (assetIndex + 1) * FILES_PER_SPRITE > store.rawFiles.length) {
    throw new Error(`Sprite asset ${assetIndex} is outside the loaded Pokemon sprite archive.`);
  }
}

function findPwanOverrideIndex(state: PwanAnimationState, speciesId: number, formIndex = 0): number {
  return state.overrides.findIndex((entry) => entry.speciesId === speciesId && (entry.formIndex ?? 0) === formIndex);
}

function normalizePwanOverride(override: PwanAnimationOverride, options: { deferBackNcecY?: boolean } = {}): PwanAnimationOverride {
  if (!override.front && !override.back) throw new Error("A PWAN override must include at least one side.");
  const nativePaletteSource = override.nativePaletteSource === "front" && override.front ? "front" : override.nativePaletteSource === "back" && override.back ? "back" : override.front ? "front" : "back";
  return {
    ...override,
    nativePaletteSource,
    carrierTemplate: "w2u-gen6-placeholder",
    backNcecY: override.back ? override.backNcecY ?? (options.deferBackNcecY ? undefined : deriveBackNcecY(ensurePwanSidePreview(override.back))) : undefined,
    notes: pwanOverrideNotes(override),
  };
}

function pwanOverrideNotes(override: PwanAnimationOverride): string[] {
  return [
    ...(override.front?.notes ?? []).map((warning) => `Front: ${warning}`),
    ...(override.back?.notes ?? []).map((warning) => `Back: ${warning}`),
  ];
}

function activePwanOverrides(overrides: PwanAnimationOverride[]): PwanAnimationOverride[] {
  return overrides.filter((override) => override.front || override.back);
}

function sortedPwanOverrides(overrides: PwanAnimationOverride[]): PwanAnimationOverride[] {
  return activePwanOverrides(overrides).sort((a, b) => a.speciesId - b.speciesId || (a.formIndex ?? 0) - (b.formIndex ?? 0));
}

function pwanOverrideFlags(override: PwanAnimationOverride): number {
  return (override.front ? PWAN_CONFIG_FRONT_FLAG : 0) | (override.back ? PWAN_CONFIG_BACK_FLAG : 0);
}

function resolvePwanAssetIndex(project: ProjectState, speciesId: number, formIndex: number, fallbackSpeciesId: number): number {
  try {
    return resolvePokemonSpriteId(project, speciesId, formIndex);
  } catch {
    return fallbackSpeciesId;
  }
}

function buildKnarcStylePwanNarc(files: Uint8Array[]): Uint8Array {
  if (files.length > 0xffff) throw new Error(`PWAN archive has too many members: ${files.length}`);

  const fatEntries: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  for (const file of files) {
    const start = align4(cursor);
    const end = start + file.length;
    fatEntries.push({ start, end });
    cursor = end;
  }

  const fatbSize = 0x0c + fatEntries.length * 8;
  const fntbSize = 0x10;
  const fimgDataSize = align4(cursor);
  const fimgSize = 0x08 + fimgDataSize;
  const fileSize = 0x10 + fatbSize + fntbSize + fimgSize;
  const out = new Uint8Array(fileSize);
  out.fill(0xff);

  out.set([0x4e, 0x41, 0x52, 0x43], 0);
  writeU16(out, 0x04, 0xfffe);
  writeU16(out, 0x06, 0x0100);
  writeU32(out, 0x08, fileSize);
  writeU16(out, 0x0c, 0x10);
  writeU16(out, 0x0e, 3);

  out.set([0x42, 0x54, 0x41, 0x46], 0x10);
  writeU32(out, 0x14, fatbSize);
  writeU16(out, 0x18, fatEntries.length);
  writeU16(out, 0x1a, 0);
  fatEntries.forEach((entry, index) => {
    const offset = 0x1c + index * 8;
    writeU32(out, offset, entry.start);
    writeU32(out, offset + 4, entry.end);
  });

  const fntbOffset = 0x10 + fatbSize;
  out.set([0x42, 0x54, 0x4e, 0x46], fntbOffset);
  writeU32(out, fntbOffset + 4, fntbSize);
  writeU32(out, fntbOffset + 8, 4);
  writeU16(out, fntbOffset + 12, 0);
  writeU16(out, fntbOffset + 14, 1);

  const fimgOffset = fntbOffset + fntbSize;
  out.set([0x47, 0x4d, 0x49, 0x46], fimgOffset);
  writeU32(out, fimgOffset + 4, fimgSize);

  const dataOffset = fimgOffset + 8;
  files.forEach((file, index) => {
    out.set(file, dataOffset + fatEntries[index]!.start);
  });
  return out;
}

function align4(value: number): number {
  return (value + 3) & ~3;
}

function clearMaterializedPwanFiles(project: ProjectState, clearLegacySpeciesFiles: boolean): void {
  const additions = project.fileSystem?.additions;
  if (!additions) return;
  delete additions[PWAN_ARCHIVE_PATH];
  if (clearLegacySpeciesFiles) {
    for (const path of Object.keys(additions)) {
      if (/^pokeweb_pwan\//u.test(path)) delete additions[path];
    }
  }
}

function pwanArchiveSide(archive: NARC, assetIndex: number, side: PwanSide): PwanOverrideSide | undefined {
  const memberId = pwanArchiveMemberId(assetIndex, side);
  const bytes = archive.files[memberId];
  if (!bytes || bytes.length === 0) return undefined;
  return buildPwanOverrideSideFromPwanBytes(bytes, `${PWAN_ARCHIVE_PATH}:${String(memberId).padStart(4, "0")}.pwan`, { deferVisibleHeight: true });
}

function writePwanArchiveFile(project: ProjectState, rom: NintendoDSRom | undefined, bytes: Uint8Array): void {
  const fileId = rom?.filenames.idOf(PWAN_ARCHIVE_PATH);
  if (fileId !== undefined) {
    setRomFileReplacement(project, fileId, bytes);
    return;
  }
  addRomFile(project, PWAN_ARCHIVE_PATH, bytes);
}

function captureNativeCarrierBackup(project: ProjectState, speciesId: number): void {
  const state = ensurePwanAnimationState(project);
  if (state.nativeCarrierBackups?.[String(speciesId)]) return;
  const store = project.narcs.pokemon_sprites;
  if (!store) return;
  const base = speciesId * FILES_PER_SPRITE;
  if (base + FILES_PER_SPRITE > store.rawFiles.length) return;
  state.nativeCarrierBackups![String(speciesId)] = store.rawFiles.slice(base, base + FILES_PER_SPRITE).map((file) => file.slice());
}

/**
 * Saves a sprite slot's files before its first animated override. A slot that
 * already has one, such as an animation loaded from the ROM, may already hold
 * carrier files, which are not an original to go back to.
 */
function captureOriginalSpriteBeforeFirstOverride(project: ProjectState, assetIndex: number): void {
  const state = ensurePwanAnimationState(project);
  if (state.overrides.some((entry) => pwanAssetIndex(entry) === assetIndex)) return;
  captureNativeCarrierBackup(project, assetIndex);
}

function restoreNativeCarrierBackup(project: ProjectState, speciesId: number): void {
  const state = ensurePwanAnimationState(project);
  const backup = state.nativeCarrierBackups?.[String(speciesId)];
  const store = project.narcs.pokemon_sprites;
  if (!backup || !store) return;
  const base = speciesId * FILES_PER_SPRITE;
  if (base + FILES_PER_SPRITE > store.rawFiles.length) return;
  backup.forEach((file, offset) => {
    store.rawFiles[base + offset] = file.slice();
    markDirty(project, "pokemon_sprites", base + offset);
  });
  delete state.nativeCarrierBackups![String(speciesId)];
}
