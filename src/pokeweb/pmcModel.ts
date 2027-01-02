import { assertEffectsHeapDllCompatible, hasEffectsHeap, patchEffectsHeap, validateEffectsHeapArm9 } from "./pmcEffectsHeap";
import { trimUnusedTrainerNatureHelper } from "./trainerNaturePatch";
import { readAscii, readU16, readU32, writeU16, writeU32 } from "../nds/binary";
import { decompressCode } from "../nds/codeCompression";
import { cloneFolder, reserveFilePath, type Folder } from "../nds/fnt";
import { sha256Hex } from "../nds/sha256";
import { NintendoDSRom } from "../nds/rom";
import { readRelocatedIconPalette, BLACK_2_ICON_PALETTE_POINTER_OFFSET, WHITE_2_ICON_PALETTE_POINTER_OFFSET } from "./pokemonIconPaletteRuntime";
import { HIDDEN_ITEM_ARENA_SIZE, readHiddenItemArenaBlock } from "./hiddenItemArena";
import { planWhite2HiddenItemsOutsidePmc } from "./hiddenItemDowsing";
import { hasNativeArm9Arena, readNativeArm9HelperEnd } from "./nativeArm9HelperArena";
import { recordGenericChange } from "./actionChangelog";
import { assertBlack1DoubleBattleFixCompatible, assertBlack1DoubleBattleFixDll } from "./doubleBattleFixCompatibility";
import { addRomFile, getRomFileBytes, setRomFileReplacement } from "./fileSystemModel";
import { loadActiveRomBytes } from "./persistence";
import { getStandaloneStreamConfigs, getStreamedBgmConfigs, type ProjectState } from "./projectStore";
import {
  OVERWORLD_WEATHER_REGISTRY_PATH,
  serializeProjectOverworldWeatherRegistry,
} from "./overworldWeatherRegistry";
import {
  cloneRpm,
  createCodeOnlyRpm,
  createSymbolOnlyRpm,
  findRpmSymbol,
  parseRpm,
  setRpmBaseAddress,
  updateRpmCodeImageForBase,
  writeRelocationDataByType,
  writeRpm,
  type RpmModule,
} from "./rpm";
import bgmBw1Manifest from "../assets/codeinjection/bgmBw1Manifest.json";
import italianPmcContract from "../../runtime/following-pokemon/italy-pmc-contract.json";
import { adaptExpandedBw1PmcBoot, COMPACT_BW1_PMC_VERSION, COMPACT_PMC_HEAP_KIB, COMPACT_PMC_VERSION, EXPANDED_PMC_HEAP_KIB, expandBundledPmcWorkHeap, readPmcWorkHeapKiB } from "./pmcHeapRuntime";
import {
  addFiveBoxPayload, assertFiveBoxDllCompatible, assertFiveBoxTarget, fiveBoxPmcEnabled,
  FIVE_BOX_PC_OVERLAY, FIVE_BOX_PMC_CAP_KIB, FIVE_BOX_PMC_LOAD_ADDRESS, FIVE_BOX_PMC_OVERLAY_SIZE, FIVE_BOX_PMC_VERSION,
  hasLegacyFiveBoxHooks, isFiveBoxLoaderImage, normalizeLegacyFiveBoxRuntime, planFiveBoxNative,
} from "./pmcFiveBoxRuntime";

export type PmcInstallStatus =
  | { installed: false; supported: boolean; message: string }
  | { installed: true; supported: boolean; overlayId: number; overlayBaseAddress?: number; version?: string; gameId?: string; message: string };

export type PmcInstallResult = {
  overlayId: number;
  overlayBaseAddress: number;
  version?: string;
  gameId?: string;
  symbolPath: string;
};

export type CodeInjectionDllTarget = "patches" | "lib";

type CodeInjectionModule = NonNullable<NonNullable<ProjectState["codeInjection"]>["modules"]>[number];
type OriginalRomDllCacheEntry = {
  originalRomBytes: Uint8Array;
  modules: CodeInjectionModule[];
};

const originalRomDllCache = new WeakMap<ProjectState, OriginalRomDllCacheEntry>();

export type CodeInjectionDllInstallResult = {
  path: string;
  fileName: string;
  target: CodeInjectionDllTarget;
  version?: string;
  gameId?: string;
};

export const PMC_OVERLAY_SIZE = 0x3000;
export const PMC_OVERLAY_RESERVED_SIZE = 0x8000;
export const PMC_OVERLAY_ID_PATH = "codeinjection/pmc_overlay.txt";
export const PMC_RPM_UID = "PMC.rpm";
export const PMC_PATCHES_KEEP_PATH = "patches/.pokeweb_keep";
export const PMC_SYMBOL_PATH = "codeinjection/RPMSYM-PMC.rpm";
export const WHITE2UPGRADE_DLL_FILENAMES = new Set(["white2upgrade.dll"]);

const GEN5_RETAIL_ROOT_FILES: Record<"BW" | "BW2", { firstId: number; names: string[] }> = {
  BW: {
    firstId: 237,
    names: ["gfl_font.dat", "skb.narc", "soundstatus.narc", "titledemo.narc", "wb_sound_data.sdat"],
  },
  BW2: {
    firstId: 344,
    names: ["skb.narc", "soundstatus.narc", "swan_sound_data.sdat"],
  },
};

const PMC_B2_URL = new URL("../assets/codeinjection/PMC_B2.rpm", import.meta.url);
const PMC_W2_URL = new URL("../assets/codeinjection/PMC_W2.rpm", import.meta.url);
const PMC_W2I_URL = new URL("../assets/codeinjection/PMC_W2I.rpm", import.meta.url);
const PMC_B2_200_URL = new URL("../assets/codeinjection/PMC_B2_200.rpm", import.meta.url);
const PMC_W2_200_URL = new URL("../assets/codeinjection/PMC_W2_200.rpm", import.meta.url);
const PMC_B2_220_URL = new URL("../assets/codeinjection/PMC_B2_220.rpm", import.meta.url);
const PMC_W2_220_URL = new URL("../assets/codeinjection/PMC_W2_220.rpm", import.meta.url);
const PMC_W2I_200_URL = new URL("../assets/codeinjection/PMC_W2I_200.rpm", import.meta.url);
const DOUBLE_BATTLE_FIX_B_URL = new URL("../assets/codeinjection/DoubleBattleFixB.dll", import.meta.url);
const DOUBLE_BATTLE_FIX_B2_URL = new URL("../assets/codeinjection/DoubleBattleFixB2.dll", import.meta.url);
const DOUBLE_BATTLE_FIX_W2_URL = new URL("../assets/codeinjection/DoubleBattleFixW2.dll", import.meta.url);
const MAIN_MENU_SKIP_B2_URL = new URL("../assets/codeinjection/MainMenuSkipB2.dll", import.meta.url);
const MAIN_MENU_SKIP_W2_URL = new URL("../assets/codeinjection/MainMenuSkipW2.dll", import.meta.url);
// The form evolution runtime (runtime/form-evolution): FormEvolution<game>.dll (evolution scene) and
// FormEvolutionCore<game>.dll (the evolution check, resident).
const FORM_EVOLUTION_URLS: Record<FormEvolutionVersion, { demo: URL; core: URL }> = {
  B: { demo: new URL("../assets/codeinjection/FormEvolutionB.dll", import.meta.url), core: new URL("../assets/codeinjection/FormEvolutionCoreB.dll", import.meta.url) },
  W: { demo: new URL("../assets/codeinjection/FormEvolutionW.dll", import.meta.url), core: new URL("../assets/codeinjection/FormEvolutionCoreW.dll", import.meta.url) },
  B2: { demo: new URL("../assets/codeinjection/FormEvolutionB2.dll", import.meta.url), core: new URL("../assets/codeinjection/FormEvolutionCoreB2.dll", import.meta.url) },
  W2: { demo: new URL("../assets/codeinjection/FormEvolutionW2.dll", import.meta.url), core: new URL("../assets/codeinjection/FormEvolutionCoreW2.dll", import.meta.url) },
};
const BGM_TOGGLE_B_URL = new URL("../assets/codeinjection/BgmToggleB.dll", import.meta.url);
const BGM_TOGGLE_W_URL = new URL("../assets/codeinjection/BgmToggleW.dll", import.meta.url);
const BGM_TOGGLE_B2_URL = new URL("../assets/codeinjection/BgmToggleB2.dll", import.meta.url);
const BGM_TOGGLE_W2_URL = new URL("../assets/codeinjection/BgmToggleW2.dll", import.meta.url);
const OVERWORLD_WEATHER_RUNTIME_W2_URL = new URL("../assets/codeinjection/PokewebOverworldWeatherW2.dll", import.meta.url);

const DOUBLE_BATTLE_FIX_FILENAMES: Record<"B" | "B2" | "W2", string> = {
  B: "DoubleBattleFixB.dll",
  B2: "DoubleBattleFixB2.dll",
  W2: "DoubleBattleFixW2.dll",
};

const MAIN_MENU_SKIP_FILENAMES: Record<"B2" | "W2", string> = {
  B2: "MainMenuSkipB2.dll",
  W2: "MainMenuSkipW2.dll",
};

type FormEvolutionVersion = "B" | "W" | "B2" | "W2";
const formEvolutionFileNames = (version: FormEvolutionVersion) => ({ demo: `FormEvolution${version}.dll`, core: `FormEvolutionCore${version}.dll` });
function formEvolutionVersion(project: ProjectState): FormEvolutionVersion | undefined {
  const version = project.session.baseVersion;
  return (project.session.baseRom === "BW2" && (version === "B2" || version === "W2")) || (project.session.baseRom === "BW" && (version === "B" || version === "W"))
    ? version : undefined;
}

const BGM_TOGGLE_FILENAMES: Record<BgmMusicVersion, string> = {
  B: "BgmToggleB.dll", W: "BgmToggleW.dll",
  B2: "BgmToggleB2.dll",
  W2: "BgmToggleW2.dll",
};

export type BgmMusicVersion = "B" | "W" | "B2" | "W2";

const BGM_RUNTIME_CONFIG_HASH = 0x59ce771e;
const BGM_RUNTIME_CONFIG_MAGIC = 0x53424750;
const BGM_RUNTIME_CONFIG_MARKER = 0x32474250;
const BGM_RUNTIME_CONFIG_SIZE = 32;
const BGM_RUNTIME_ENTRY_SIZE = 10;
const BGM_RUNTIME_HOOK_BYTES: Record<"B2" | "W2", Array<{ address: number; bytes: number[] }>> = {
  B2: [
    { address: 0x02005336, bytes: [0x00, 0xf0, 0x6f, 0xfc] },
    { address: 0x02005e02, bytes: [0xff, 0xf7, 0xc9, 0xff] },
    { address: 0x02005e62, bytes: [0x65, 0xf0, 0xbb, 0xff] },
    { address: 0x02005eb0, bytes: [0x65, 0xf0, 0xd8, 0xff] },
    { address: 0x02005fa2, bytes: [0x65, 0xf0, 0x8d, 0xff] },
    { address: 0x0206dc58, bytes: [0xff, 0xf7, 0x40, 0xfa] },
  ],
  W2: [
    { address: 0x02005336, bytes: [0x00, 0xf0, 0x6f, 0xfc] },
    { address: 0x02005e02, bytes: [0xff, 0xf7, 0xc9, 0xff] },
    { address: 0x02005e62, bytes: [0x65, 0xf0, 0xd1, 0xff] },
    { address: 0x02005eb0, bytes: [0x65, 0xf0, 0xee, 0xff] },
    { address: 0x02005fa2, bytes: [0x65, 0xf0, 0xa3, 0xff] },
    { address: 0x0206dc84, bytes: [0xff, 0xf7, 0x40, 0xfa] },
  ],
};

export type BgmRuntimeMapping = {
  targetSequenceId: number;
  streamId: number;
  originalSequenceFileId: number;
  shadowFileId: number;
  streamFileId: number;
};

export type BgmRuntimeConfig = BgmRuntimeMapping & {
  shortcutEnabled: boolean;
  streamedBgmEnabled: boolean;
  mappings?: BgmRuntimeMapping[];
  abiVersion?: number;
};

export const OVERWORLD_WEATHER_RUNTIME_W2_FILENAME = "PokewebOverworldWeatherW2.dll";
const OVERWORLD_WEATHER_RUNTIME_W2_SIGNATURE = "PWTH-W2-RUNTIME-ABI5";

type Bw1Version = "B" | "W";

type Bw1PmcLayout = {
  overlayId: number;
  overlayBaseExtra: number;
  bootFsInitAddress: number;
  bytePatchAddress: number;
  hookTargets: {
    heapStart: number;
    overlayMaximum: number;
    overlayLoad: number;
    overlayUnload: number;
  };
  symbols: Record<string, { address: number; type: "FUNCTION_ARM" | "FUNCTION_THM" | "VALUE" }>;
};

const BW1_PMC_LAYOUTS: Record<Bw1Version, Bw1PmcLayout> = {
  W: {
    overlayId: 237,
    overlayBaseExtra: 0x4000,
    bootFsInitAddress: 0x02075cc4,
    bytePatchAddress: 0x02078d8f,
    hookTargets: {
      heapStart: 0x0208675c,
      overlayMaximum: 0x02078ec0,
      overlayLoad: 0x02034b94,
      overlayUnload: 0x02034a68,
    },
    symbols: {
      fs_normalize_path: { address: 0x02078090, type: "FUNCTION_ARM" },
      fs_call_syscmd: { address: 0x02077d98, type: "FUNCTION_ARM" },
      memmove: { address: 0x0209237c, type: "FUNCTION_ARM" },
      memcpy: { address: 0x0209235c, type: "FUNCTION_ARM" },
      strtoul: { address: 0x02095ec4, type: "FUNCTION_ARM" },
      GFLAppInit: { address: 0x0200545d, type: "FUNCTION_THM" },
      os_MemRegionStarts: { address: 0x02fffda0, type: "VALUE" },
      romfs_fseek: { address: 0x02078b5c, type: "FUNCTION_ARM" },
      sys_mount_overlay: { address: 0x02078ec8, type: "FUNCTION_ARM" },
      romfs_fgetsize: { address: 0x02078aac, type: "FUNCTION_ARM" },
      sys_unload_overlay: { address: 0x020792d0, type: "FUNCTION_ARM" },
      sys_uncomp_blz: { address: 0x02004df4, type: "FUNCTION_ARM" },
      memset: { address: 0x020923c8, type: "FUNCTION_ARM" },
      cp15_flushDC: { address: 0x02086308, type: "FUNCTION_ARM" },
      hw_isDSi: { address: 0x02085d54, type: "FUNCTION_ARM" },
      os_MemRegionEnds: { address: 0x02fffdc4, type: "VALUE" },
      fs_call_filecmd: { address: 0x02079c14, type: "FUNCTION_ARM" },
      romfs_fclose: { address: 0x02078a98, type: "FUNCTION_ARM" },
      romfs_fread: { address: 0x02078b88, type: "FUNCTION_ARM" },
      romfs_fopen_id: { address: 0x020789bc, type: "FUNCTION_ARM" },
      sys_load_overlay: { address: 0x0207927c, type: "FUNCTION_ARM" },
      sys_get_overlay_size: { address: 0x02078cc8, type: "FUNCTION_ARM" },
      strlen: { address: 0x02094794, type: "FUNCTION_ARM" },
      sys_read_overlay_header: { address: 0x02078d4c, type: "FUNCTION_ARM" },
      finit: { address: 0x020788c4, type: "FUNCTION_ARM" },
    },
  },
  B: {
    overlayId: 237,
    overlayBaseExtra: 0x4000,
    bootFsInitAddress: 0x02075cac,
    bytePatchAddress: 0x02078d77,
    hookTargets: {
      heapStart: 0x02086744,
      overlayMaximum: 0x02078ea8,
      overlayLoad: 0x02034b7c,
      overlayUnload: 0x02034a50,
    },
    symbols: {
      fs_normalize_path: { address: 0x02078078, type: "FUNCTION_ARM" },
      fs_call_syscmd: { address: 0x02077d80, type: "FUNCTION_ARM" },
      memmove: { address: 0x02092364, type: "FUNCTION_ARM" },
      memcpy: { address: 0x02092344, type: "FUNCTION_ARM" },
      strtoul: { address: 0x02095eac, type: "FUNCTION_ARM" },
      GFLAppInit: { address: 0x0200545d, type: "FUNCTION_THM" },
      os_MemRegionStarts: { address: 0x02fffda0, type: "VALUE" },
      romfs_fseek: { address: 0x02078b44, type: "FUNCTION_ARM" },
      sys_mount_overlay: { address: 0x02078eb0, type: "FUNCTION_ARM" },
      romfs_fgetsize: { address: 0x02078a94, type: "FUNCTION_ARM" },
      sys_unload_overlay: { address: 0x020792b8, type: "FUNCTION_ARM" },
      sys_uncomp_blz: { address: 0x02004df4, type: "FUNCTION_ARM" },
      memset: { address: 0x020923b0, type: "FUNCTION_ARM" },
      cp15_flushDC: { address: 0x020862f0, type: "FUNCTION_ARM" },
      hw_isDSi: { address: 0x02085d3c, type: "FUNCTION_ARM" },
      os_MemRegionEnds: { address: 0x02fffdc4, type: "VALUE" },
      fs_call_filecmd: { address: 0x02079bfc, type: "FUNCTION_ARM" },
      romfs_fclose: { address: 0x02078a80, type: "FUNCTION_ARM" },
      romfs_fread: { address: 0x02078b70, type: "FUNCTION_ARM" },
      romfs_fopen_id: { address: 0x020789a4, type: "FUNCTION_ARM" },
      sys_load_overlay: { address: 0x02079264, type: "FUNCTION_ARM" },
      sys_get_overlay_size: { address: 0x02078cb0, type: "FUNCTION_ARM" },
      strlen: { address: 0x0209477c, type: "FUNCTION_ARM" },
      sys_read_overlay_header: { address: 0x02078d34, type: "FUNCTION_ARM" },
      finit: { address: 0x020788ac, type: "FUNCTION_ARM" },
    },
  },
};

const W2_ARENA_LITERAL = 0x0207b41c;
// Both US BW2 loader images store their ARM9 heap-start patch at this offset.
const BW2_PMC_ARENA_WORD = 0x3c;

const COMPACT_PMC_TARGETS = new Map([
  ["IREO", { gameId: "B2", family: "BW2", sourceGameId: "B2", arenaLiteral: 0x0207b3f0, url: PMC_B2_220_URL }],
  ["IRDO", { gameId: "W2", family: "BW2", sourceGameId: "W2", arenaLiteral: W2_ARENA_LITERAL, url: PMC_W2_220_URL }],
  ["IRBO", { gameId: "B", family: "BW", sourceGameId: "W2", arenaLiteral: BW1_PMC_LAYOUTS.B.hookTargets.heapStart, url: PMC_W2_220_URL }],
  ["IRAO", { gameId: "W", family: "BW", sourceGameId: "W2", arenaLiteral: BW1_PMC_LAYOUTS.W.hookTargets.heapStart, url: PMC_W2_220_URL }],
]);

export async function installBundledPmc(project: ProjectState): Promise<PmcInstallResult> {
  const romBytes = project.originalRomBytes ?? (await loadActiveRomBytes());
  if (!romBytes) throw new Error("Reload the ROM before installing PMC.");
  const idCode = readAscii(romBytes, 12, 4);
  const status = getPmcInstallStatus(project);
  const version = status.installed ? status.version : undefined;
  const expanded = bundledHeapChoice(version);
  return installPmcBytes(project, await loadBundledPmcBytes(project.session.baseVersion, idCode, expanded), romBytes);
}

function bundledHeapChoice(version: string | undefined): boolean | 220 {
  return isCompactPmcVersion(version) || version === FIVE_BOX_PMC_VERSION
    ? COMPACT_PMC_HEAP_KIB : Boolean(version?.includes("-heap200"));
}

export async function loadBundledPmcBytes(version: ProjectState["session"]["baseVersion"], idCode?: string, expanded: boolean | 220 = false): Promise<Uint8Array> {
  return expandBundledPmcWorkHeap(await readBundledPmcBytes(version, idCode, expanded));
}

async function readBundledPmcBytes(version: ProjectState["session"]["baseVersion"], idCode?: string, expanded: boolean | 220 = false): Promise<Uint8Array> {
  let url: URL;
  if (expanded === COMPACT_PMC_HEAP_KIB) {
    const target = COMPACT_PMC_TARGETS.get(idCode ?? "");
    if (!target || target.gameId !== version) throw Error("Compact PMC requires US Black, White, Black 2 or White 2.");
    url = target.url;
  } else if (expanded) {
    url = idCode === "IRDI" ? PMC_W2I_200_URL : version === "B2" ? PMC_B2_200_URL : PMC_W2_200_URL;
  } else {
    url = idCode === "IRDI" ? PMC_W2I_URL : version === "B2" ? PMC_B2_URL : PMC_W2_URL;
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load bundled PMC binary (${response.status})`);
  return new Uint8Array(await response.arrayBuffer());
}

export function getPmcHeapExpansionStatus(project: ProjectState) {
  const status = getPmcInstallStatus(project);
  const code = project.originalRomBytes ? readAscii(project.originalRomBytes, 12, 4) : project.romInfo?.idCode ?? "";
  const revision = project.originalRomBytes?.[30] ?? 0;
  if (fiveBoxPmcEnabled(project)) {
    return { available: false, expanded: true, capKiB: FIVE_BOX_PMC_CAP_KIB, targetCapKiB: FIVE_BOX_PMC_CAP_KIB,
      message: "Five-Box Mode includes the PMC heap expansion." };
  }
  const targetCapKiB = isCompactPmcTarget(code, revision) ? COMPACT_PMC_HEAP_KIB : EXPANDED_PMC_HEAP_KIB;
  const version = status.installed ? status.version : undefined;
  const capKiB = isCompactPmcVersion(version) ? COMPACT_PMC_HEAP_KIB
    : ["13.2.4-heap200", "13.2.4-heap200-bw1", "13.2.4-w2i-heap200"].includes(version ?? "") ? EXPANDED_PMC_HEAP_KIB : 160;
  const expanded = capKiB > 160;
  const result = { available: false, expanded, capKiB, targetCapKiB };
  if (!status.installed) return { ...result, message: "Install PMC first." };
  if (revision !== 0 || !["IRBO", "IRAO", "IREO", "IRDO", "IRDI"].includes(code) || capKiB > targetCapKiB) {
    return { ...result, expanded: false, message: "This PMC expansion requires a supported revision-0 ROM." };
  }
  if (!expanded && !["13.2.4", "13.2.4-bw1", "13.2.4-w2i"].includes(version ?? "")) {
    return { ...result, message: "Update PMC to the current bundled version before expansion." };
  }
  return capKiB === targetCapKiB
    ? { ...result, message: `Expanded allocation installed (up to ${capKiB} KiB).` }
    : { ...result, available: true, message: `Expand PMC to a ${targetCapKiB} KiB cap.` };
}

export function getFiveBoxPmcStatus(project: ProjectState) {
  const game = project.originalRomBytes ? readAscii(project.originalRomBytes, 12, 4) : project.romInfo?.idCode;
  const enabled = fiveBoxPmcEnabled(project);
  const ram = project.originalRomBytes ? readU32(project.originalRomBytes, 0x28) : 0x02004000;
  return { supported: project.session.baseVersion === "W2" && game === "IRDO" && (project.originalRomBytes?.[30] ?? 0) === 0,
    enabled, legacy: enabled && hasLegacyFiveBoxHooks(project.arm9, ram) };
}

export async function setFiveBoxPmcMode(project: ProjectState, enabled: boolean): Promise<PmcInstallResult> {
  if (!getFiveBoxPmcStatus(project).supported) throw Error("Five-Box Mode requires US White 2 revision 0.");
  const { installCodeInjectionPatch } = await import("./codeInjectionInstall");
  return installCodeInjectionPatch(project, async staged => {
    const rom = new NintendoDSRom(staged.originalRomBytes!, { fileData: "view" });
    const installed = getPmcInstallStatus(staged);
    if (!installed.installed) throw Error("Install PMC first.");
    const { oldSymbols } = await verifyBundledPmc(staged, rom, installed);
    const result = installPmcBytes(staged, await loadBundledPmcBytes("W2", rom.idCode, 220), rom.data, enabled);
    assertPmcExportsPreserved(oldSymbols, stagedRomPath(staged, rom, PMC_SYMBOL_PATH)!);
    recordGenericChange(staged, "code_injection", enabled ? "Enabled Five-Box Mode." : "Restored 24 PC boxes.",
      "PMC", { key: "code-injection:pmc-five-box" });
    return result;
  });
}

function stagedRomPath(project: ProjectState, rom: NintendoDSRom, path: string): Uint8Array | undefined {
  const added = project.fileSystem?.additions?.[path];
  if (added) return added;
  const id = rom.filenames.idOf(path);
  return id === undefined ? undefined : getRomFileBytes(project, rom, id);
}

async function verifyBundledPmc(staged: ProjectState, rom: NintendoDSRom, installed: Extract<PmcInstallStatus, { installed: true }>) {
  const overlayPath = overlayPathForId(installed.overlayId);
  const table = staged.patches?.arm9OverlayTable ?? rom.arm9OverlayTable;
  const row = findOverlayEntry(table, installed.overlayId);
  const oldImage = stagedRomPath(staged, rom, overlayPath)
    ?? (row === undefined ? undefined : getRomFileBytes(staged, rom, readU32(table, row + 24)));
  const oldSymbols = stagedRomPath(staged, rom, PMC_SYMBOL_PATH);
  if (!oldImage || !oldSymbols) throw Error("The active PMC overlay or symbols are missing.");
  if (row !== undefined && !staged.fileSystem?.additions?.[overlayPath]) {
    const active = getRomFileBytes(staged, rom, readU32(table, row + 24));
    const sourceId = rom.filenames.idOf(overlayPath);
    // An already-staged update will repoint the row during export.
    if (sourceId !== undefined && !staged.fileSystem?.replacements?.[sourceId] && !bytesEqual(oldImage, active)) {
      throw Error("The active PMC overlay differs from its named copy.");
    }
  }
  const checked: ProjectState = { ...staged, arm9: staged.arm9.slice(), overlays: structuredClone(staged.overlays),
    fileSystem: structuredClone(staged.fileSystem), patches: structuredClone(staged.patches),
    codeInjection: structuredClone(staged.codeInjection), actionChangelog: structuredClone(staged.actionChangelog) };
  const bundle = await readBundledPmcBytes(staged.session.baseVersion, rom.idCode, bundledHeapChoice(installed.version));
  // Verify the bookkeeping heap profile that was exported with the existing ROM.
  const workHeapKiB = readPmcWorkHeapKiB(parseRpm(oldSymbols));
  installPmcBytes(checked, workHeapKiB === undefined ? bundle : expandBundledPmcWorkHeap(bundle, workHeapKiB), rom.data);
  const expectedImage = stagedRomPath(checked, rom, overlayPath), expectedSymbols = stagedRomPath(checked, rom, PMC_SYMBOL_PATH);
  const base = checked.codeInjection!.pmc!.overlayBaseAddress!;
  const legacy = installed.version === FIVE_BOX_PMC_VERSION
    ? normalizeLegacyFiveBoxRuntime(oldImage, staged.arm9, base, rom.arm9RamAddress) : undefined;
  const activeImage = legacy?.image ?? oldImage, activeArm9 = legacy?.arm9 ?? staged.arm9;
  const matchingExecutable = expectedImage && (
    (bytesEqual(activeImage, expectedImage) && bytesEqual(activeArm9, checked.arm9)) ||
    matchesLegacyNativeDataArena(rom, activeArm9, activeImage, checked.arm9, expectedImage,
      base, pmcOverlayReservationForVersion(installed.version)));
  if (!matchingExecutable || !expectedSymbols || !bytesEqual(oldSymbols, expectedSymbols) ||
      Object.entries(staged.overlays).some(([id, data]) => data && checked.overlays[Number(id)] && !bytesEqual(data, checked.overlays[Number(id)]!))) {
    throw Error("The active PMC loader or its hooks have unrecognized changes. Update or reinstall PMC before changing its heap profile.");
  }
  return { oldImage, oldSymbols, checked };
}

function matchesLegacyNativeDataArena(rom: NintendoDSRom, arm9: Uint8Array, image: Uint8Array,
  expectedArm9: Uint8Array, expectedImage: Uint8Array, overlayBase: number, reservation: number): boolean {
  const nativeData = nativeDataAfterPmc(rom, arm9, overlayBase, reservation);
  const target = COMPACT_PMC_TARGETS.get(rom.idCode);
  if (!nativeData || target?.family !== "BW2") return false;
  // Native table relocation advances the heap literal and leaves the RPM's copy at the original boundary.
  const arenaOffset = target.arenaLiteral - rom.arm9RamAddress;
  const oldFloor = align(rom.arm9RamAddress + arm9.length, 4);
  const loaderFloor = readU32(image, BW2_PMC_ARENA_WORD);
  if (readU32(arm9, arenaOffset) !== oldFloor || !nativeData.validLoaderFloor(loaderFloor)) return false;
  const originalArm9 = expectedArm9.slice(), originalImage = expectedImage.slice();
  writeU32(originalArm9, arenaOffset, oldFloor);
  writeU32(originalImage, BW2_PMC_ARENA_WORD, loaderFloor);
  return bytesEqual(arm9, originalArm9) && bytesEqual(image, originalImage);
}

function assertFiveBoxModules(project: ProjectState, rom: NintendoDSRom): void {
  for (const module of listCodeInjectionDlls(project)) {
    const bytes = stagedRomPath(project, rom, module.path);
    if (bytes?.length) assertFiveBoxDllCompatible(bytes, module.path);
  }
}

function assertPmcExportsPreserved(oldSymbols: Uint8Array, newSymbols: Uint8Array): void {
  const before = parseRpm(oldSymbols), after = parseRpm(newSymbols);
  for (const symbol of before.symbols.filter(s => s.attributes & 1)) {
    const next = after.symbols.find(s => s.name === symbol.name && s.attributes & 1);
    if (!next || next.address !== symbol.address || next.type !== symbol.type) throw Error("Changing the PMC heap profile would move an existing patch service.");
  }
}

export function validateFiveBoxPmcExport(project: ProjectState, rom: NintendoDSRom): void {
  if (!fiveBoxPmcEnabled(project)) return;
  assertFiveBoxTarget(rom, project.codeInjection!.pmc!.overlayBaseAddress ?? 0);
  planFiveBoxNative(project, rom, true, true);
  assertFiveBoxModules(project, rom);
}

function validateEffectsHeap(project: ProjectState, rom: NintendoDSRom) {
  const pmc = project.codeInjection?.pmc;
  if (!pmc?.effectsGameHeap) return;
  const base = pmc.overlayBaseAddress;
  const image = stagedRomPath(project, rom, pmc.overlayPath);
  if (!base || !image || !hasEffectsHeap(image, base, rom.idCode))
    throw Error("The game heap effects loader has changed. Update or reinstall PMC before exporting.");
  validateEffectsHeapArm9(rom.idCode, rom.data[30], rom.arm9RamAddress, project.arm9);
  for (const module of listCodeInjectionDlls(project)) {
    const bytes = stagedRomPath(project, rom, module.path);
    if (bytes && readAscii(bytes, 0, 4) === "DLXF")
      assertEffectsHeapDllCompatible(bytes, module.path, base, rom.idCode);
  }
}

/** Explicit opt-in. Verify the active loader and hooks, then publish atomically. */
export async function setEffectsGameHeap(project: ProjectState, enabled: boolean) {
  const { stageCodeInjectionBatch } = await import("./codeInjectionInstall");
  return stageCodeInjectionBatch(project, async staged => {
    const installed = getPmcInstallStatus(staged);
    const pmc = staged.codeInjection?.pmc;
    if (!installed.installed || !pmc || installed.overlayId !== 344 || !pmc.overlayBaseAddress)
      throw Error("Install the bundled BW2 PMC first.");
    const rom = new NintendoDSRom(staged.originalRomBytes!, { fileData: "view" });
    validateEffectsHeapArm9(rom.idCode, rom.data[30], rom.arm9RamAddress, staged.arm9);
    const { oldSymbols } = await verifyBundledPmc(staged, rom, installed);
    if (!!pmc.effectsGameHeap === enabled) return;
    // Older loaders have only 4 KiB for module records and link lists.
    // Refresh that reserve as well, retaining the existing main heap cap.
    pmc.effectsGameHeap = enabled;
    await installBundledPmc(staged);
    assertPmcExportsPreserved(oldSymbols, stagedRomPath(staged, rom, PMC_SYMBOL_PATH)!);
    validateEffectsHeap(staged, rom);
    recordGenericChange(staged, "code_injection", enabled ? "Moved effect DLLs to the game heap." : "Restored effect DLLs to PMC.",
      "PMC", { key: "code-injection:effects-heap" });
  });
}

export async function expandPmcHeapAllocation(project: ProjectState): Promise<PmcInstallResult> {
  const state = getPmcHeapExpansionStatus(project);
  if (fiveBoxPmcEnabled(project)) throw Error(state.message);
  if (!state.available && (!state.expanded || state.capKiB !== state.targetCapKiB)) throw Error(state.message);
  const { installCodeInjectionPatch } = await import("./codeInjectionInstall");
  return installCodeInjectionPatch(project, async staged => {
    const romBytes = staged.originalRomBytes!;
    const rom = new NintendoDSRom(romBytes, { fileData: "view" });
    const installed = getPmcInstallStatus(staged);
    if (!installed.installed) throw Error("Install PMC first.");
    const pathBytes = (path: string) => stagedRomPath(staged, rom, path);
    const { oldImage, oldSymbols, checked } = await verifyBundledPmc(staged, rom, installed);
    if (!state.available) return { overlayId: installed.overlayId, overlayBaseAddress: checked.codeInjection!.pmc!.overlayBaseAddress!, version: installed.version, gameId: installed.gameId, symbolPath: PMC_SYMBOL_PATH };
    const previousArm9 = staged.arm9.slice();
    if (staged.session.baseRom === "BW2" && state.targetCapKiB === COMPACT_PMC_HEAP_KIB) {
      staged.arm9 = trimUnusedTrainerNatureHelper(staged.arm9, staged.session.baseVersion,
        rom.arm9RamAddress, checked.codeInjection!.pmc!.overlayBaseAddress!);
    }
    const result = installPmcBytes(staged, await loadBundledPmcBytes(staged.session.baseVersion, rom.idCode,
      state.targetCapKiB === COMPACT_PMC_HEAP_KIB ? state.targetCapKiB : true), romBytes);
    const nextImage = pathBytes(overlayPathForId(installed.overlayId))!;
    assertPmcExportsPreserved(oldSymbols, pathBytes(PMC_SYMBOL_PATH)!);
    for (const module of listCodeInjectionDlls(staged)) {
      const bytes = pathBytes(module.path);
      if (!bytes || readAscii(bytes, 0, 4) !== "DLXF") continue;
      const dll = parseRpm(bytes, { allowedMagics: ["DLXF"] });
      for (const relocation of dll.relocations.filter(r => [String(installed.overlayId), "ARM9", "0"].includes(r.target.module))) {
        const arm9 = relocation.target.module !== String(installed.overlayId);
        const at = (relocation.target.address & ~1) - (arm9 ? rom.arm9RamAddress : result.overlayBaseAddress);
        const size = relocation.target.type === "FULL_COPY" ? dll.symbols[relocation.sourceSymbolIndex]?.size ?? 0 : relocation.target.type === "OFFSET" ? 4 : 16;
        const previous = arm9 ? previousArm9 : oldImage, next = arm9 ? staged.arm9 : nextImage;
        if (relocation.target.module === "0" && (at < 0 || at + size > previous.length)) continue; // native overlay 0, outside ARM9
        if (at < 0 || at + size > previous.length || !bytesEqual(previous.subarray(at, at + size), next.subarray(at, at + size))) throw Error(`PMC expansion conflicts with ${module.path}.`);
      }
    }
    recordGenericChange(staged, "code_injection", `Expanded PMC allocation to ${state.targetCapKiB} KiB.`, "PMC", { key: "code-injection:pmc-heap" });
    return result;
  });
}

function validateItalianPmcInstallSites(arm9: Uint8Array, rom: NintendoDSRom, romBytes: Uint8Array): void {
  if (rom.idCode !== italianPmcContract.target.gameCode || romBytes[30] !== italianPmcContract.target.revision)
    throw new Error("The Italian PMC loader requires IRDI revision 0.");
  for (const site of [...italianPmcContract.hooks, ...italianPmcContract.imports]) {
    const offset = site.address - rom.arm9RamAddress;
    const expected = site.expectedHex;
    if (offset < 0 || offset + expected.length / 2 > arm9.length ||
        Array.from(arm9.subarray(offset, offset + expected.length / 2), byte => byte.toString(16).padStart(2, "0")).join("") !== expected)
      throw new Error(`Italian PMC binary signature mismatch: ${site.id}`);
  }
}

export function installPmcBytes(project: ProjectState, rpmBytes: Uint8Array, romBytes: Uint8Array,
  fiveBox = fiveBoxPmcEnabled(project)): PmcInstallResult {
  if (project.session.baseRom !== "BW" && project.session.baseRom !== "BW2") {
    throw new Error("Bundled PMC installation is only available for Gen V Black/White ROMs.");
  }
  const rom = new NintendoDSRom(romBytes, { fileData: "view" });
  const rpm = cloneRpm(parseRpm(rpmBytes));
  const compact = rpm.metadata.PMCVersion === COMPACT_PMC_VERSION;
  const wasFiveBox = fiveBoxPmcEnabled(project);
  if (fiveBox && (!compact || rom.idCode !== "IRDO")) throw Error("Five-Box Mode requires the compact US White 2 PMC loader.");
  if (isCompactPmcVersion(rpm.metadata.PMCVersion) || rpm.metadata.PokewebPmcHeapKiB === COMPACT_PMC_HEAP_KIB) {
    const target = COMPACT_PMC_TARGETS.get(rom.idCode);
    if (!compact || !target || rom.data[30] !== 0 || project.session.baseVersion !== target.gameId
      || project.session.baseRom !== target.family || rpm.metadata.PMCGameID !== target.sourceGameId
      || rpm.metadata.PokewebPmcHeapKiB !== COMPACT_PMC_HEAP_KIB) {
      throw Error("Compact PMC requires the matching US revision-0 loader.");
    }
  }
  const activeArm9 = project.arm9.length > 0 ? project.arm9 : decompressCode(rom.arm9);
  const existingOverlayId = readPmcOverlayId(project, rom);
  const bw1Version = project.session.baseRom === "BW" && (project.session.baseVersion === "B" || project.session.baseVersion === "W")
    ? project.session.baseVersion
    : undefined;
  let restoreStartupTable: { literal: number; sourceAddress: number } | undefined;
  if (bw1Version) {
    retargetPmcForBw1(rpm, bw1Version);
    validateBw1PmcInstallSites(activeArm9, rom.arm9RamAddress, bw1Version, existingOverlayId !== undefined);
    if (usesBw1StartupHeapCopy(rpm)) {
      const { specs, literal } = resolveBw1StartupHeapSpecs(project, rom, activeArm9, bw1Version);
      adaptExpandedBw1PmcBoot(rpm, rpm.symbols.findIndex(s => s.name === "GFLAppInit"), specs, literal);
    } else {
      const id = rom.filenames.idOf(PMC_SYMBOL_PATH), previous = project.fileSystem?.additions?.[PMC_SYMBOL_PATH] ?? (id === undefined ? undefined : getRomFileBytes(project, rom, id));
      if (previous && usesBw1StartupHeapCopy(parseRpm(previous))) restoreStartupTable = resolveBw1StartupHeapSpecs(project, rom, activeArm9, bw1Version);
    }
  }
  if (rom.idCode === "IRDI" && existingOverlayId === undefined) validateItalianPmcInstallSites(activeArm9, rom, romBytes);
  const gameId = stringMeta(rpm, "PMCGameID");
  if (fiveBox) {
    rpm.metadata.PMCVersion = FIVE_BOX_PMC_VERSION;
    rpm.metadata.PokewebPmcHeapKiB = FIVE_BOX_PMC_CAP_KIB;
  }
  const version = stringMeta(rpm, "PMCVersion");
  const expectedGameId = rom.idCode === "IRDI" ? "W2I" : project.session.baseVersion;
  if (gameId && gameId !== expectedGameId) throw new Error(`This PMC binary is for ${gameId}, but the loaded ROM is ${expectedGameId}.`);

  const overlayId = existingOverlayId ?? rom.arm9OverlayTable.length / 32;
  if (project.session.baseRom === "BW2" && overlayId !== 344) {
    throw new Error(`BW2 PMC requires overlay 344, but the selected overlay is ${overlayId}. The ROM may already contain an unrecognized PMC installation; refusing to add a second loader.`);
  }
  if (bw1Version && overlayId !== BW1_PMC_LAYOUTS[bw1Version].overlayId) {
    throw new Error(`BW1 PMC requires overlay 237, but the next available overlay is ${overlayId}.`);
  }
  const existingEntry = findOverlayEntry(rom.arm9OverlayTable, overlayId);
  const previousMaxOverlayEnd = maxOverlayEnd(compact ? project.patches?.arm9OverlayTable ?? rom.arm9OverlayTable : rom.arm9OverlayTable,
    compact ? overlayId : undefined);
  const newOverlayFloor = previousMaxOverlayEnd + (bw1Version ? BW1_PMC_LAYOUTS[bw1Version].overlayBaseExtra : 0);
  const stagedPmc = project.codeInjection?.pmc;
  const stagedBase = stagedPmc?.overlayId === overlayId ? stagedPmc.overlayBaseAddress : undefined;
  const existingBase = existingEntry === undefined ? stagedBase : readU32(rom.arm9OverlayTable, existingEntry + 4);
  const reservedSize = pmcOverlayReservationForVersion(version);
  const relocatedHidden = rom.idCode === "IRDO" && previousMaxOverlayEnd <= FIVE_BOX_PMC_LOAD_ADDRESS &&
    (existingBase === undefined || existingBase === FIVE_BOX_PMC_LOAD_ADDRESS)
    ? planWhite2HiddenItemsOutsidePmc(project, rom, reservedSize) : undefined;
  const workingArm9 = relocatedHidden?.arm9 ?? activeArm9;
  const arm9ReservedEnd = align(rom.arm9RamAddress + workingArm9.length, 0x20);
  const keptWhite2Base = rom.idCode === "IRDO" && previousMaxOverlayEnd <= FIVE_BOX_PMC_LOAD_ADDRESS &&
    hasNativeArm9Arena(workingArm9) && nativeDataAfterPmc(rom, workingArm9, FIVE_BOX_PMC_LOAD_ADDRESS, reservedSize)
    ? FIVE_BOX_PMC_LOAD_ADDRESS : undefined;
  const overlayBaseAddress = existingBase ?? keptWhite2Base ?? Math.max(newOverlayFloor, arm9ReservedEnd);
  if (compact && (previousMaxOverlayEnd > overlayBaseAddress ||
      (arm9ReservedEnd > overlayBaseAddress && !nativeDataAfterPmc(rom, workingArm9, overlayBaseAddress, reservedSize)))) {
    throw Error("The current PMC load address overlaps native code. Compact PMC cannot preserve the existing bindings.");
  }
  if (fiveBox || wasFiveBox) assertFiveBoxTarget(rom, overlayBaseAddress);
  if (fiveBox) assertFiveBoxModules(project, rom);
  const nativePlan = fiveBox || wasFiveBox ? planFiveBoxNative(relocatedHidden ? { ...project, arm9: workingArm9 } : project, rom, wasFiveBox, fiveBox) : undefined;
  const heapStart = Math.max(previousMaxOverlayEnd, arm9ReservedEnd, overlayBaseAddress + reservedSize);
  const overlayPath = overlayPathForId(overlayId);

  const heapSymbol =
    findRpmSymbol(rpm, (symbol) => symbol.name === "FULL_COPY_ARM9_0x0207B41C_ResizeMemoryForOvl344") ??
    findRpmSymbol(rpm, (symbol) => Boolean(symbol.name?.endsWith("AdjustHeapStart")));
  if (!heapSymbol) throw new Error("Could not find PMC heap-start patch symbol.");
  writeU32(rpm.code, heapSymbol.address, heapStart);

  setRpmBaseAddress(rpm, overlayBaseAddress);
  updateRpmCodeImageForBase(rpm);
  rpm.metadata.SymbolFile = "RPMSYM-PMC.rpm";
  if (relocatedHidden) {
    project.arm9 = workingArm9;
    project.arm9Dirty = true;
    project.overlays[relocatedHidden.overlayId] = relocatedHidden.overlay;
    const patches = project.patches ??= { dirtyOverlayIds: [], applied: {} };
    if (!patches.dirtyOverlayIds.includes(relocatedHidden.overlayId)) patches.dirtyOverlayIds.push(relocatedHidden.overlayId);
  }
  if (nativePlan) {
    project.arm9 = nativePlan.arm9;
    project.overlays[FIVE_BOX_PC_OVERLAY] = nativePlan.pc;
    const patches = project.patches ??= { dirtyOverlayIds: [], applied: {} };
    const table = (patches.arm9OverlayTable ?? rom.arm9OverlayTable).slice();
    const flagsOffset = FIVE_BOX_PC_OVERLAY * 32 + 28;
    writeU32(table, flagsOffset, readU32(table, flagsOffset) & 0xfe000000);
    patches.arm9OverlayTable = table;
    if (!patches.dirtyOverlayIds.includes(FIVE_BOX_PC_OVERLAY)) patches.dirtyOverlayIds.push(FIVE_BOX_PC_OVERLAY);
  }
  applyExternalRelocations(project, rom, rpm);
  if (restoreStartupTable) writeU32(project.arm9, restoreStartupTable.literal - rom.arm9RamAddress, restoreStartupTable.sourceAddress);
  if (bw1Version) applyBw1PmcBytePatch(project.arm9, rom.arm9RamAddress, bw1Version);

  const symbolRpm = createSymbolOnlyRpm(rpm);
  const codeRpm = createCodeOnlyRpm(rpm);
  const symbolBytes = writeRpm(symbolRpm);
  const codeBytes = writeRpm(codeRpm, { writeBss: true });
  const compactOverlay = buildPmcOverlay(overlayBaseAddress, codeBytes);
  let overlayBytes = fiveBox ? addFiveBoxPayload(compactOverlay) : compactOverlay;
  const effectsGameHeap = project.codeInjection?.pmc?.effectsGameHeap;
  if (effectsGameHeap) {
    validateEffectsHeapArm9(rom.idCode, rom.data[30], rom.arm9RamAddress, project.arm9);
    overlayBytes = patchEffectsHeap(overlayBytes, overlayBaseAddress, rom.idCode);
  }

  stageRomPath(project, rom, PMC_OVERLAY_ID_PATH, asciiBytes(String(overlayId)));
  stageRomPath(project, rom, PMC_SYMBOL_PATH, symbolBytes);
  stageRomPath(project, rom, overlayPath, overlayBytes);
  stagePatchesKeepPath(project, rom);

  project.codeInjection ??= {};
  project.codeInjection.pmc = {
    overlayId,
    overlayBaseAddress,
    overlayPath,
    version,
    gameId,
    workHeapKiB: readPmcWorkHeapKiB(rpm),
    effectsGameHeap,
    symbolPath: PMC_SYMBOL_PATH,
  };

  recordGenericChange(project, "code_injection", `PMC installed into overlay ${overlayId}${version ? ` (${version})` : ""}.`, "PMC", {
    key: "code-injection:pmc",
  });

  return { overlayId, overlayBaseAddress, version, gameId, symbolPath: PMC_SYMBOL_PATH };
}

export async function stageBundledDoubleBattleFixDll(project: ProjectState): Promise<CodeInjectionDllInstallResult> {
  const staged: ProjectState = { ...project, arm9: project.arm9.slice(), overlays: structuredClone(project.overlays),
    fileSystem: structuredClone(project.fileSystem), codeInjection: structuredClone(project.codeInjection),
    patches: structuredClone(project.patches), actionChangelog: structuredClone(project.actionChangelog) };
  const result = await installDoubleBattleFixStaged(staged);
  Object.assign(project, { arm9: staged.arm9, arm9Dirty: staged.arm9Dirty, overlays: staged.overlays,
    fileSystem: staged.fileSystem, codeInjection: staged.codeInjection, patches: staged.patches, actionChangelog: staged.actionChangelog });
  return result;
}

async function installDoubleBattleFixStaged(project: ProjectState): Promise<CodeInjectionDllInstallResult> {
  const version = project.session.baseVersion;
  if (!((project.session.baseRom === "BW" && version === "B")
    || (project.session.baseRom === "BW2" && (version === "B2" || version === "W2")))) {
    throw new Error(`No bundled double battle fix is available for ${project.session.baseVersion}.`);
  }
  const romBytes = project.originalRomBytes ?? (await loadActiveRomBytes());
  if (version === "B") {
    if (!romBytes) throw new Error("Reload the ROM before installing the Black 1 double battle fix.");
    assertBlack1DoubleBattleFixCompatible(project, romBytes);
  }
  const url = version === "B" ? DOUBLE_BATTLE_FIX_B_URL
    : version === "B2" ? DOUBLE_BATTLE_FIX_B2_URL : DOUBLE_BATTLE_FIX_W2_URL;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load bundled double battle fix (${response.status})`);

  const fileName = DOUBLE_BATTLE_FIX_FILENAMES[version];
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (version === "B") {
    assertBlack1DoubleBattleFixDll(bytes);
    const existing = (() => {
      const rom = new NintendoDSRom(romBytes!, { fileData: "view" });
      const path = `patches/${fileName}`;
      const fileId = rom.filenames.idOf(path);
      return project.fileSystem?.additions?.[path]
        ?? (fileId === undefined ? undefined : getRomFileBytes(project, rom, fileId));
    })();
    if (existing && (existing.length !== bytes.length || existing.some((byte, index) => byte !== bytes[index]))) {
      throw new Error("An unrecognized DoubleBattleFixB.dll is already present. Remove it before installing the bundled patch.");
    }
  }
  if (!getPmcInstallStatus(project).installed) {
    if (romBytes) adoptExistingPmcInstall(project, romBytes);
    if (!getPmcInstallStatus(project).installed) await installBundledPmc(project);
  }
  const result = stageCodeInjectionDll(project, fileName, bytes, "patches", romBytes);
  recordGenericChange(project, "code_injection", `${fileName} staged for single-NPC double trainer battles.`, "Double Battle Fix", {
    key: "code-injection:double-battle-fix",
  });
  return result;
}

export async function installBundledOverworldWeatherRuntime(project: ProjectState): Promise<CodeInjectionDllInstallResult> {
  if (project.session.baseRom !== "BW2" || project.session.baseVersion !== "W2") {
    throw new Error("The bundled overworld weather runtime currently requires stock US White 2 (IRDO).");
  }
  const romBytes = project.originalRomBytes ?? (await loadActiveRomBytes());
  if (!romBytes) throw new Error("Reload the ROM before installing the overworld weather runtime.");
  if (!getPmcInstallStatus(project).installed) {
    adoptExistingPmcInstall(project, romBytes);
    if (!getPmcInstallStatus(project).installed) await installBundledPmc(project);
  }

  const response = await fetch(OVERWORLD_WEATHER_RUNTIME_W2_URL);
  if (!response.ok) throw new Error(`Could not load bundled overworld weather runtime (${response.status})`);
  const result = stageCodeInjectionDll(
    project,
    OVERWORLD_WEATHER_RUNTIME_W2_FILENAME,
    new Uint8Array(await response.arrayBuffer()),
    "patches",
    romBytes,
  );
  for (const effect of project.overworldWeather?.customEffects ?? []) {
    if (effect.clone) effect.clone.runtimeReady = true;
  }
  stageRomPath(
    project,
    new NintendoDSRom(romBytes),
    OVERWORLD_WEATHER_REGISTRY_PATH,
    serializeProjectOverworldWeatherRegistry(project),
  );
  recordGenericChange(
    project,
    "code_injection",
    `${OVERWORLD_WEATHER_RUNTIME_W2_FILENAME} and its 49-slot PWTH registry were staged for six-bit overworld weather IDs.`,
    "Overworld Weather Runtime",
    { key: "code-injection:overworld-weather" },
  );
  return result;
}

/**
 * Restore missing serialized PMC state from the loaded ROM before a feature
 * considers installing Pokeweb's bundled runtime. Older CTRMap/PMC installs
 * commonly keep the overlay binary in an anonymous FAT slot referenced only
 * by the overlay table. When the marker is absent, validate the executable's
 * metadata and startup wrapper too; do not replace that installation merely
 * because it lacks Pokeweb's marker or overlay filename.
 */
export function adoptExistingPmcInstall(project: ProjectState, romBytes: Uint8Array): boolean {
  const rom = new NintendoDSRom(romBytes, { fileData: "view" });
  const detected = detectPmcInstallFromRom(rom);
  if (!detected?.pmc) return false;

  // Adoption restores state from the input ROM. A loader already staged in
  // this project has newer metadata than the input and must keep it.
  const current = project.codeInjection?.pmc;
  const isStaged = (path: string): boolean => {
    const id = rom.filenames.idOf(path);
    return Boolean(project.fileSystem?.additions?.[path]?.length
      || (id !== undefined && project.fileSystem?.replacements?.[id]?.length));
  };
  const pmc = current && isStaged(current.overlayPath) && isStaged(current.symbolPath ?? PMC_SYMBOL_PATH)
    ? current : detected.pmc;

  const existingModules = project.codeInjection?.modules ?? [];
  const modules = [...(detected.modules ?? [])];
  for (const module of existingModules) {
    const index = modules.findIndex((candidate) => candidate.path.toLowerCase() === module.path.toLowerCase());
    if (index === -1) modules.push(module);
    else modules[index] = module;
  }

  project.codeInjection = {
    ...project.codeInjection,
    pmc,
    modules: modules.length > 0 ? modules : undefined,
  };
  return true;
}

export async function syncBundledOverworldWeatherRegistry(project: ProjectState): Promise<void> {
  if (detectBundledOverworldWeatherRuntime(project) !== "patched") {
    throw new Error("Install the bundled White 2 overworld weather runtime before writing PWTH registry entries.");
  }
  const romBytes = project.originalRomBytes ?? (await loadActiveRomBytes());
  if (!romBytes) throw new Error("Reload the ROM before updating the overworld weather registry.");
  stageRomPath(
    project,
    new NintendoDSRom(romBytes),
    OVERWORLD_WEATHER_REGISTRY_PATH,
    serializeProjectOverworldWeatherRegistry(project),
  );
}

export async function stageBundledMainMenuSkipDll(project: ProjectState): Promise<CodeInjectionDllInstallResult> {
  if (project.session.baseRom !== "BW2") {
    throw new Error("The bundled main menu skip patch currently requires the BW2 PMC runtime.");
  }
  if (project.session.baseVersion !== "B2" && project.session.baseVersion !== "W2") {
    throw new Error(`No bundled main menu skip patch is available for ${project.session.baseVersion}.`);
  }

  const url = project.session.baseVersion === "B2" ? MAIN_MENU_SKIP_B2_URL : MAIN_MENU_SKIP_W2_URL;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load bundled main menu skip patch (${response.status})`);

  const romBytes = project.originalRomBytes ?? (await loadActiveRomBytes());
  if (!romBytes) throw new Error("Reload the ROM before preparing Test Battle startup skipping.");
  const fileName = MAIN_MENU_SKIP_FILENAMES[project.session.baseVersion];
  const result = stageCodeInjectionDll(project, fileName, new Uint8Array(await response.arrayBuffer()), "patches", romBytes);
  recordGenericChange(project, "code_injection", `${fileName} staged for Test Battle startup skipping.`, "Main Menu Skip", {
    key: "code-injection:main-menu-skip",
  });
  return result;
}

export async function prepareBw2TestBattleCodeInjection(project: ProjectState): Promise<CodeInjectionDllInstallResult | undefined> {
  if (project.session.baseRom !== "BW2") return undefined;
  if (project.session.baseVersion !== "B2" && project.session.baseVersion !== "W2") {
    throw new Error(`No bundled main menu skip patch is available for ${project.session.baseVersion}.`);
  }
  if (detectWhite2UpgradeDlls(project) || detectBlack2UpgradeDlls(project)) return undefined;
  if (!getPmcInstallStatus(project).installed) await installBundledPmc(project);
  return stageBundledMainMenuSkipDll(project);
}

/**
 * Evolution by form, all four games: each form evolves by its own evolution record, and an evolution target can be a
 * form's personal record (the evolved Pokémon is then that species in that form). Replaces the earlier Black 2 /
 * White 2 runtime of the same name, which only resolved such targets.
 */
export async function prepareFormEvolutionCodeInjection(project: ProjectState): Promise<CodeInjectionDllInstallResult> {
  const version = formEvolutionVersion(project);
  if (!version) throw new Error("Evolution by form supports US Black, White, Black 2 and White 2.");
  if (!getPmcInstallStatus(project).installed) await installBundledPmc(project);
  const names = formEvolutionFileNames(version);
  const staged: CodeInjectionDllInstallResult[] = [];
  for (const part of ["core", "demo"] as const) {
    const response = await fetch(FORM_EVOLUTION_URLS[version][part]);
    if (!response.ok) throw new Error(`Could not load bundled ${names[part]} (${response.status})`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const existing = listCodeInjectionDlls(project).find((module) => module.path.toLowerCase() === `patches/${names[part]}`.toLowerCase());
    // The same version is kept; an earlier one (the Black 2 / White 2 runtime) is replaced at its path.
    if (existing && sameBytes(stagedOrRomDll(project, existing.path), bytes)) { staged.push(existing); continue; }
    staged.push(stageCodeInjectionDll(project, names[part], bytes, "patches"));
  }
  recordGenericChange(
    project,
    "code_injection",
    `${names.demo} and ${names.core} staged: each form evolves by its own evolution record, and evolution targets can be form records.`,
    "Form Evolution Runtime",
    { key: "code-injection:form-evolution" },
  );
  return staged[1]!;
}

/** The earlier name (Black 2 / White 2 only). */
export const prepareBw2FormEvolutionCodeInjection = prepareFormEvolutionCodeInjection;

function sameBytes(a: Uint8Array | undefined, b: Uint8Array): boolean {
  return Boolean(a) && a!.length === b.length && a!.every((value, index) => value === b[index]);
}

function stagedOrRomDll(project: ProjectState, path: string): Uint8Array | undefined {
  const added = Object.keys(project.fileSystem?.additions ?? {}).find((candidate) => candidate.toLowerCase() === path.toLowerCase());
  if (added) return project.fileSystem!.additions![added];
  if (!project.originalRomBytes) return undefined;
  const rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
  const id = rom.filenames.idOf(path);
  return id === undefined ? undefined : getRomFileBytes(project, rom, id);
}

export async function installBundledBgmToggleDll(project: ProjectState, options: { preserveShortcut?: boolean } = {}): Promise<CodeInjectionDllInstallResult> {
  if (!["B", "W", "B2", "W2"].includes(project.session.baseVersion)) {
    throw new Error("The bundled background-music toggle requires a US Black, White, Black 2 or White 2 ROM.");
  }

  const romBytes = project.originalRomBytes ?? (await loadActiveRomBytes());
  if (!romBytes) throw new Error("Reload the ROM before installing the background-music toggle.");
  assertBundledBgmRuntimeCompatibility(project, romBytes);
  if (!getPmcInstallStatus(project).installed) {
    adoptExistingPmcInstall(project, romBytes);
    if (!getPmcInstallStatus(project).installed) await installBundledPmc(project);
  }

  const version = project.session.baseVersion as BgmMusicVersion;
  const fileName = BGM_TOGGLE_FILENAMES[version];
  const runtimePath = `patches/${fileName}`;
  const streamed = getStreamedBgmConfigs(project);
  const stagedRuntime = Object.entries(project.fileSystem?.additions ?? {}).find(([path]) => path.toLowerCase() === runtimePath.toLowerCase())?.[1];
  const sourceRom = new NintendoDSRom(romBytes, { fileData: "view" });
  const existingRuntimeFileId = sourceRom.filenames.idOf(runtimePath);
  const existingRuntime = stagedRuntime ?? (existingRuntimeFileId === undefined ? undefined : getRomFileBytes(project, sourceRom, existingRuntimeFileId));
  const importedConfig = existingRuntime ? readBgmRuntimeConfig(existingRuntime) : undefined;
  if (existingRuntime && !importedConfig) throw new Error("The installed music runtime has an unreadable configuration; cannot safely replace it.");
  const mappings = importedConfig?.mappings ?? streamed;
  const shortcutEnabled = options.preserveShortcut ? importedConfig?.shortcutEnabled ?? true : true;
  const bytes = await configureBundledBgmRuntime(version, {
    shortcutEnabled,
    mappings,
  });
  const result = stageCodeInjectionDll(project, fileName, bytes, "patches", romBytes);
  streamed.forEach((mapping) => { mapping.toggleEnabled = shortcutEnabled; });
  recordGenericChange(
    project,
    "code_injection",
    `${fileName} staged for shared background-music controls${shortcutEnabled ? " and L + R + Select" : ""}.`,
    "Background Music Toggle",
    { key: "code-injection:bgm-toggle" },
  );
  return result;
}

export function assertBundledBgmRuntimeCompatibility(project: ProjectState, romBytes: Uint8Array): void {
  const version = project.session.baseVersion;
  if (version !== "B" && version !== "W" && version !== "B2" && version !== "W2") throw new Error("The background-music runtime supports US Black, White, Black 2 and White 2 only.");
  const rom = new NintendoDSRom(romBytes, { fileData: "view" });
  const expectedId = { B: "IRBO", W: "IRAO", B2: "IREO", W2: "IRDO" }[version];
  if ((version === "B" || version === "W") && romBytes[0x1e] !== 0) throw new Error("The BW1 stream player requires the inspected US revision 0.");
  if (rom.idCode !== expectedId) throw new Error(`The loaded ROM is ${rom.idCode}, not the supported ${expectedId} revision.`);
  const arm9 = project.arm9.length > 0 ? project.arm9 : decompressCode(rom.arm9);
  const checks = version === "B" || version === "W"
    ? [...bgmBw1Manifest.games[version].hooks, ...bgmBw1Manifest.games[version].bindings.map((binding) => ({ ...binding, address: binding.address & ~1 }))]
    : BGM_RUNTIME_HOOK_BYTES[version];
  for (const hook of checks) {
    const offset = hook.address - rom.arm9RamAddress;
    const actual = arm9.subarray(offset, offset + hook.bytes.length);
    if (actual.length !== hook.bytes.length || hook.bytes.some((value, index) => actual[index] !== value)) {
      throw new Error(`The ARM9 background-music hook at 0x${hook.address.toString(16)} is incompatible with this ROM.`);
    }
  }
  for (const entry of listCodeInjectionDlls(project)) {
    if (entry.path.toLowerCase() === `patches/${BGM_TOGGLE_FILENAMES[version]}`.toLowerCase()) continue;
    const staged = Object.entries(project.fileSystem?.additions ?? {}).find(([path]) => path.toLowerCase() === entry.path.toLowerCase())?.[1];
    const fileId = rom.filenames.idOf(entry.path);
    const bytes = staged ?? (fileId === undefined ? undefined : getRomFileBytes(project, rom, fileId));
    if (!bytes) continue;
    const module = parseRpm(bytes, { allowedMagics: ["DLXF"] });
    for (const relocation of module.relocations) {
      if (relocation.target.module !== "ARM9") continue;
      const start = relocation.target.address & ~1;
      const length = relocation.target.type === "FULL_COPY" ? module.symbols[relocation.sourceSymbolIndex]?.size ?? 4
        : relocation.target.type === "THUMB_BRANCH_SAFESTACK" ? 16 : relocation.target.type === "THUMB_BRANCH" ? 8 : 4;
      if (checks.some((check) => start < check.address + check.bytes.length && start + length > check.address)) {
        throw new Error(`The background-music runtime conflicts with ${entry.path} at 0x${start.toString(16)}.`);
      }
    }
  }
}

export async function configureBundledBgmRuntime(
  version: BgmMusicVersion,
  config: BgmRuntimeConfig | { shortcutEnabled: boolean; mappings: BgmRuntimeMapping[] },
): Promise<Uint8Array> {
  const response = await fetch({ B: BGM_TOGGLE_B_URL, W: BGM_TOGGLE_W_URL, B2: BGM_TOGGLE_B2_URL, W2: BGM_TOGGLE_W2_URL }[version]);
  if (!response.ok) throw new Error(`Could not load bundled ${version} background-music runtime (${response.status})`);
  const rpm = parseRpm(new Uint8Array(await response.arrayBuffer()), { allowedMagics: ["DLXF"] });
  const symbol = rpm.symbols.find((candidate) => candidate.nameHash === BGM_RUNTIME_CONFIG_HASH);
  if (!symbol || symbol.size !== BGM_RUNTIME_CONFIG_SIZE || symbol.address + symbol.size > rpm.code.length) {
    throw new Error("The bundled background-music runtime has no compatible configuration block.");
  }
  const offset = symbol.address;
  if (readU32(rpm.code, offset) !== BGM_RUNTIME_CONFIG_MAGIC || readU32(rpm.code, offset + 20) !== BGM_RUNTIME_CONFIG_MARKER) {
    throw new Error("The bundled background-music runtime configuration failed its integrity check.");
  }
  const mappings = [...(config.mappings ?? ("streamedBgmEnabled" in config && config.streamedBgmEnabled ? [config] : []))]
    .sort((a, b) => a.targetSequenceId - b.targetSequenceId);
  validateBgmMappings(mappings, version === "B" || version === "W");
  // Materialize BSS in place before appending the variable-length table. All
  // existing symbol addresses and relocation targets remain unchanged.
  const tableOffset = Math.ceil((rpm.code.length + rpm.bssSize) / 4) * 4;
  const code = new Uint8Array(tableOffset + mappings.length * BGM_RUNTIME_ENTRY_SIZE);
  code.set(rpm.code);
  rpm.code = code;
  rpm.bssSize = 0;
  mappings.forEach((mapping, index) => bgmMappingIds(mapping).forEach((id, field) => {
    writeU16(code, tableOffset + index * BGM_RUNTIME_ENTRY_SIZE + field * 2, id);
  }));
  writeU16(rpm.code, offset + 4, 2);
  writeU16(rpm.code, offset + 6, (config.shortcutEnabled ? 1 : 0) | (mappings.length ? 2 : 0));
  writeU32(rpm.code, offset + 8, tableOffset - offset);
  writeU16(rpm.code, offset + 12, mappings.length);
  writeU16(rpm.code, offset + 14, BGM_RUNTIME_ENTRY_SIZE);
  writeU16(rpm.code, offset + 18, BGM_RUNTIME_CONFIG_SIZE);
  writeU32(rpm.code, offset + 24, bgmTableHash(code.subarray(tableOffset)));
  return writeRpm(rpm, { ident: "DLXF" });
}

function bgmMappingIds(mapping: BgmRuntimeMapping): number[] {
  return [mapping.targetSequenceId, mapping.streamId, mapping.originalSequenceFileId, mapping.shadowFileId, mapping.streamFileId];
}

function validateBgmMappings(mappings: BgmRuntimeMapping[], allowStreamZero = false): void {
  if (mappings.length > 0xffff) throw new Error("Too many background-music mappings for the native 16-bit IDs.");
  const targets = new Set<number>();
  const streamFiles = new Map<number, number>();
  const fileStreams = new Map<number, number>();
  const shadows = new Set<number>();
  for (const mapping of mappings) {
    if (bgmMappingIds(mapping).some((id) => !Number.isInteger(id) || id < 0 || id >= 0xffff)) {
      throw new Error("Background-music runtime IDs must fit in 16 bits and cannot use the 0xffff sentinel.");
    }
    const { streamId, streamFileId, shadowFileId } = mapping;
    if (targets.has(mapping.targetSequenceId) || (!allowStreamZero && streamId === 0)
      || (streamFiles.get(streamId) ?? streamFileId) !== streamFileId
      || (fileStreams.get(streamFileId) ?? streamId) !== streamId
      || shadows.has(shadowFileId) || fileStreams.has(shadowFileId) || shadows.has(streamFileId) || shadowFileId === streamFileId) {
      throw new Error("Background-music mappings contain duplicate targets, conflicting streams, or duplicate owned files.");
    }
    targets.add(mapping.targetSequenceId);
    streamFiles.set(streamId, streamFileId);
    fileStreams.set(streamFileId, streamId);
    shadows.add(shadowFileId);
  }
}

function bgmTableHash(bytes: Uint8Array): number {
  let hash = 0x811c9dc5;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619);
  return hash >>> 0;
}

export function readBgmRuntimeConfig(bytes: Uint8Array): BgmRuntimeConfig | undefined {
  try {
    const rpm = parseRpm(bytes, { allowedMagics: ["DLXF"] });
    const symbol = rpm.symbols.find((candidate) => candidate.nameHash === BGM_RUNTIME_CONFIG_HASH);
    if (!symbol || ![24, BGM_RUNTIME_CONFIG_SIZE].includes(symbol.size) || symbol.address + symbol.size > rpm.code.length) return undefined;
    const offset = symbol.address;
    if (readU32(rpm.code, offset) !== BGM_RUNTIME_CONFIG_MAGIC || readU16(rpm.code, offset + 18) !== symbol.size) return undefined;
    const abiVersion = readU16(rpm.code, offset + 4);
    const flags = readU16(rpm.code, offset + 6);
    if (flags & ~3) return undefined;
    const readMapping = (at: number): BgmRuntimeMapping => ({
      targetSequenceId: readU16(rpm.code, at), streamId: readU16(rpm.code, at + 2),
      originalSequenceFileId: readU16(rpm.code, at + 4), shadowFileId: readU16(rpm.code, at + 6),
      streamFileId: readU16(rpm.code, at + 8),
    });
    let mappings: BgmRuntimeMapping[];
    if (abiVersion === 1 && symbol.size === 24 && readU32(rpm.code, offset + 20) === 0x31474250) {
      mappings = flags & 2 ? [readMapping(offset + 8)] : [];
    } else if (abiVersion === 2 && symbol.size === 32 && readU32(rpm.code, offset + 20) === BGM_RUNTIME_CONFIG_MARKER) {
      const count = readU16(rpm.code, offset + 12);
      const start = offset + readU32(rpm.code, offset + 8);
      const end = start + count * BGM_RUNTIME_ENTRY_SIZE;
      if (readU16(rpm.code, offset + 14) !== BGM_RUNTIME_ENTRY_SIZE || start < offset + symbol.size
        || start % 2 || end > rpm.code.length || Boolean(flags & 2) !== Boolean(count)
        || bgmTableHash(rpm.code.subarray(start, end)) !== readU32(rpm.code, offset + 24)) return undefined;
      mappings = Array.from({ length: count }, (_, index) => readMapping(start + index * BGM_RUNTIME_ENTRY_SIZE));
      if (mappings.some((mapping, index) => index > 0 && mapping.targetSequenceId <= mappings[index - 1]!.targetSequenceId)) return undefined;
    } else return undefined;
    validateBgmMappings(mappings, rpm.metadata.PMCGameID === "B" || rpm.metadata.PMCGameID === "W");
    return {
      shortcutEnabled: (flags & 1) !== 0,
      streamedBgmEnabled: (flags & 2) !== 0,
      ...(mappings[0] ?? { targetSequenceId: 0xffff, streamId: 0xffff, originalSequenceFileId: 0xffff, shadowFileId: 0xffff, streamFileId: 0xffff }),
      mappings,
      abiVersion,
    };
  } catch {
    return undefined;
  }
}

/** "patched" when both parts are staged; the earlier Black 2 / White 2 runtime alone (no core) counts as unpatched. */
export function detectBundledFormEvolutionDll(project: ProjectState): "patched" | "unpatched" | "unsupported" {
  const version = formEvolutionVersion(project);
  if (!version) return "unsupported";
  const names = formEvolutionFileNames(version);
  const has = (name: string) => listCodeInjectionDlls(project).some((module) => module.path.toLowerCase() === `patches/${name}`.toLowerCase());
  return has(names.demo) && has(names.core) ? "patched" : "unpatched";
}

export function detectBundledBgmToggleDll(project: ProjectState): "patched" | "unpatched" | "unsupported" {
  if (!["B", "W", "B2", "W2"].includes(project.session.baseVersion)) {
    return "unsupported";
  }
  const path = `patches/${BGM_TOGGLE_FILENAMES[project.session.baseVersion as BgmMusicVersion]}`;
  return listCodeInjectionDlls(project).some((module) => module.path.toLowerCase() === path.toLowerCase()) ? "patched" : "unpatched";
}

/** Known bundled music runtimes can be rebuilt with their existing shortcut and stream mappings. */
export function getBundledBgmUpdateStatus(project: ProjectState): { version: string; targetVersion: string; blocker?: string } | undefined {
  const game = project.session.baseVersion;
  if (game !== "B" && game !== "W" && game !== "B2" && game !== "W2") return;
  const path = `patches/${BGM_TOGGLE_FILENAMES[game]}`;
  const bytes = stagedOrRomDll(project, path);
  if (!bytes || !readBgmRuntimeConfig(bytes)) return;
  const runtime = parseRpm(bytes, { allowedMagics: ["DLXF"] });
  if (runtime.metadata.PMCGameID !== game) return;
  const version = runtime.metadata.PMCVersion;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/u.test(version)) return;
  const targetVersion = game === "B" || game === "W" ? bgmBw1Manifest.version : "3.0.1";
  const installed = version.split(".").map(Number);
  const target = targetVersion.split(".").map(Number);
  const firstDifference = installed.findIndex((part, index) => part !== target[index]);
  if (firstDifference < 0 || installed[firstDifference] > target[firstDifference]) return;
  try {
    assertBundledBgmRuntimeCompatibility(project, project.originalRomBytes!);
    return { version, targetVersion };
  } catch (error) {
    return { version, targetVersion, blocker: error instanceof Error ? error.message : String(error) };
  }
}

export function detectBundledOverworldWeatherRuntime(project: ProjectState): "patched" | "unpatched" | "unsupported" {
  if (project.session.baseRom !== "BW2" || project.session.baseVersion !== "W2") return "unsupported";
  const path = `patches/${OVERWORLD_WEATHER_RUNTIME_W2_FILENAME}`;
  if (!listCodeInjectionDlls(project).some((module) => module.path.toLowerCase() === path.toLowerCase())) return "unpatched";
  const stagedPath = Object.keys(project.fileSystem?.additions ?? {}).find((candidate) => candidate.toLowerCase() === path.toLowerCase());
  let bytes = stagedPath ? project.fileSystem?.additions?.[stagedPath] : undefined;
  if (!bytes && project.originalRomBytes) {
    try {
      const rom = new NintendoDSRom(project.originalRomBytes);
      const fileId = rom.filenames.idOf(path);
      if (fileId !== undefined) bytes = getRomFileBytes(project, rom, fileId);
    } catch {
      // The module listing remains useful for older saved projects without parseable ROM bytes.
    }
  }
  if (!bytes) return "patched";
  try {
    const runtime = parseRpm(bytes, { allowedMagics: ["DLXF"] });
    return new TextDecoder().decode(runtime.code).includes(OVERWORLD_WEATHER_RUNTIME_W2_SIGNATURE)
      ? "patched"
      : "unpatched";
  } catch {
    return "unpatched";
  }
}

export function getPmcInstallStatus(project: ProjectState): PmcInstallStatus {
  if (project.session.baseRom !== "BW" && project.session.baseRom !== "BW2") {
    return { installed: false, supported: false, message: "PMC is only supported for Gen V Black/White projects." };
  }
  const stagedOverlayId = parseOverlayIdBytes(project.fileSystem?.additions?.[PMC_OVERLAY_ID_PATH]);
  const state = project.codeInjection?.pmc;
  const overlayId = state?.overlayId ?? stagedOverlayId;
  if (overlayId === undefined) return { installed: false, supported: true, message: "PMC is not installed in this project." };
  return {
    installed: true,
    supported: true,
    overlayId,
    overlayBaseAddress: state?.overlayBaseAddress,
    version: state?.version,
    gameId: state?.gameId,
    message: `PMC is staged on overlay ${overlayId}.`,
  };
}

/**
 * Explain the destructive parts of replacing an existing PMC installation
 * when its ROM layout was not produced by Pokeweb's current installer. This
 * includes the anonymous overlay FAT slot used by CTRMap/Cascade projects.
 */
export function getPmcUpdateConfirmationMessage(project: ProjectState, romBytes: Uint8Array): string | undefined {
  const rom = new NintendoDSRom(romBytes, { fileData: "view" });
  const overlayId = readPmcOverlayId(project, rom);
  if (overlayId === undefined) return undefined;

  const expectedPath = overlayPathForId(overlayId);
  // A PMC staged by the current project has not reached the source ROM yet,
  // but its eventual layout is already known and does not need this warning.
  if (project.fileSystem?.additions?.[expectedPath]) return undefined;

  const entry = findOverlayEntry(rom.arm9OverlayTable, overlayId);
  const expectedFileId = rom.filenames.idOf(expectedPath);
  const reasons: string[] = [];
  let currentLayout = `Overlay ${overlayId}`;

  if (entry === undefined) {
    reasons.push(`The marker names overlay ${overlayId}, but that overlay has no ARM9 overlay-table row.`);
  } else {
    const fileSize = readU32(rom.arm9OverlayTable, entry + 8);
    const bssSize = readU32(rom.arm9OverlayTable, entry + 12);
    const fileId = readU32(rom.arm9OverlayTable, entry + 24);
    const sourcePath = listNamedRomFiles(rom.filenames).find((file) => file.id === fileId)?.path;
    currentLayout = `Overlay ${overlayId} currently loads from ${sourcePath ? `“${sourcePath}”` : `anonymous NitroFS file ${fileId}`} and declares ${hex(fileSize)} file-backed bytes plus ${hex(bssSize)} BSS bytes.`;
    if (expectedFileId !== fileId) {
      reasons.push(expectedFileId === undefined
        ? `The current PMC executable is not stored at “${expectedPath}”.`
        : `The overlay row uses file ${fileId}, while “${expectedPath}” is file ${expectedFileId}.`);
    }
    const version = detectPmcInstallFromRom(rom)?.pmc?.version;
    const expectedSize = pmcOverlayReservationForVersion(version);
    if (fileSize + bssSize !== expectedSize) {
      reasons.push(`Its declared memory range is ${hex(fileSize + bssSize)}, not Pokeweb’s ${hex(expectedSize)} reserved range.`);
    }
  }

  if (reasons.length === 0) return undefined;
  return [
    "Existing external/legacy PMC layout detected.",
    "",
    currentLayout,
    ...reasons.map((reason) => `• ${reason}`),
    "",
    "Updating PMC in Pokeweb will:",
    `• Replace the PMC executable and ${PMC_SYMBOL_PATH} with Pokeweb’s bundled runtime.`,
    "• Reapply PMC hooks to ARM9 and target overlays and recalculate the heap-start patch.",
    `• Write the PMC executable at “${expectedPath}” with the selected loader’s overlay reservation.`,
    "• Keep existing files under patches/ and lib/, but compatibility with the replaced PMC cannot be guaranteed.",
    "",
    "This is a replacement, not a merge or repair, and is not required to install the Overworld Weather Runtime.",
    "",
    "Continue with Update PMC?",
  ].join("\n");
}

export function stageCodeInjectionDll(
  project: ProjectState,
  fileName: string,
  bytes: Uint8Array,
  target: CodeInjectionDllTarget = "patches",
  romBytes: Uint8Array | undefined = project.originalRomBytes,
  sourceFile?: { id: number | undefined },
): CodeInjectionDllInstallResult {
  const status = getPmcInstallStatus(project);
  if (!status.installed) throw new Error("Install PMC before adding patch DLLs.");
  const safeName = sanitizeDllFilename(fileName);
  validateCodeInjectionDll(bytes);
  if (fiveBoxPmcEnabled(project)) assertFiveBoxDllCompatible(bytes, `${target}/${safeName}`);

  let version: string | undefined;
  let gameId: string | undefined;
  try {
    const rpm = parseRpm(bytes, { allowedMagics: ["DLXF"] });
    version = stringMeta(rpm, "PMCVersion");
    gameId = stringMeta(rpm, "PMCGameID");
    // Persisted browser projects keep their ROM bytes in IndexedDB. Use the
    // loaded ROM identity when the caller has no in-memory byte buffer.
    const romIdCode = romBytes ? readAscii(romBytes, 12, 4) : project.romInfo?.idCode;
    const expectedGameId = romIdCode === "IRDI" ? "W2I" : project.session.baseVersion;
    if (gameId && gameId !== expectedGameId) {
      throw new Error(`This DLL is for ${gameId}, but the loaded ROM is ${expectedGameId}.`);
    }
  } catch (error) {
    if (error instanceof Error && /This DLL is for/u.test(error.message)) throw error;
  }

  const path = `${target}/${safeName}`;
  // A hydrated source table can supply the original slot while ROM bytes are offloaded.
  const existingRomFileId = sourceFile ? sourceFile.id : (() => {
    if (!romBytes) return undefined;
    try {
      return new NintendoDSRom(romBytes, { fileData: "view" }).filenames.idOf(path);
    } catch {
      return undefined;
    }
  })();
  if (existingRomFileId === undefined) addRomFile(project, path, bytes);
  else {
    const duplicateAddition = Object.keys(project.fileSystem?.additions ?? {}).find(
      (candidate) => candidate.toLowerCase() === path.toLowerCase(),
    );
    if (duplicateAddition) delete project.fileSystem?.additions?.[duplicateAddition];
    setRomFileReplacement(project, existingRomFileId, bytes);
    delete project.fileSystem?.tombstones?.[existingRomFileId];
  }
  project.codeInjection ??= {};
  const modules = (project.codeInjection.modules ??= []);
  const index = modules.findIndex((module) => module.path === path);
  const entry = { path, target, fileName: safeName, version, gameId };
  if (index === -1) modules.push(entry);
  else modules[index] = entry;
  return entry;
}

export function canRemoveStagedCodeInjectionDll(project: ProjectState, path: string): boolean {
  const normalized = path.replace(/^\/+|\\/gu, "/");
  return !bgmMuteConsumer(project,normalized) && Object.keys(project.fileSystem?.additions ?? {}).some((candidate) => candidate.toLowerCase() === normalized.toLowerCase());
}

function bgmMuteConsumer(project:ProjectState,path:string):string|undefined {
  if(!/^patches\/BgmToggle[WB]2?\.dll$/iu.test(path))return;
  const tracks = getStandaloneStreamConfigs(project);
  if (tracks.some((track) => track.trainerSequenceId !== undefined)) return "Standalone trainer music";
  if (getStreamedBgmConfigs(project).some((track) => track.standaloneStreamId !== undefined)) return "Music replacements using New songs";
  if (/BgmToggle[WB]\.dll$/iu.test(path) && tracks.length) return "Standalone streamed songs";
  const rom=project.originalRomBytes?new NintendoDSRom(project.originalRomBytes,{fileData:"view"}):undefined;
  for(const entry of listCodeInjectionDlls(project)){
    if(!/^CGearQuickActions[WB]2?\.dll$/iu.test(entry.fileName))continue;
    const added=Object.keys(project.fileSystem?.additions??{}).find(p=>p.toLowerCase()===entry.path.toLowerCase());
    const id=rom?.filenames.idOf(entry.path),bytes=added?project.fileSystem!.additions![added]:id!==undefined?getRomFileBytes(project,rom!,id):undefined;
    if(bytes&&parseRpm(bytes,{allowedMagics:["DLXF"]}).symbols.some(s=>(s.attributes&2)&&s.address===0x55872599))return entry.fileName;
  }
}

export function removeStagedCodeInjectionDll(project: ProjectState, path: string): void {
  const normalized = path.replace(/^\/+|\\/gu, "/");
  const consumer=bgmMuteConsumer(project,normalized);
  if(consumer)throw new Error(`${consumer} requires this shared music runtime. Remove or reconfigure the dependent feature first.`);
  const stagedPath = Object.keys(project.fileSystem?.additions ?? {}).find(
    (candidate) => candidate.toLowerCase() === normalized.toLowerCase(),
  );
  if (!stagedPath) {
    throw new Error(`${normalized} is part of the loaded ROM and cannot be removed until NitroFS file deletion is supported.`);
  }
  delete project.fileSystem?.additions?.[stagedPath];
  if (project.codeInjection?.modules) {
    project.codeInjection.modules = project.codeInjection.modules.filter(
      (module) => module.path.toLowerCase() !== normalized.toLowerCase(),
    );
  }
}

export type RomFileLookup = { filenames: Pick<Folder, "idOf">; files: Uint8Array[] };

/** Read a managed file from the effective project, including an exported installation. */
export function readCodeInjectionFile(project: ProjectState, rom: RomFileLookup | undefined, path: string): Uint8Array | undefined {
  const match = Object.keys(project.fileSystem?.additions ?? {}).find(key => key.toLowerCase() === path.toLowerCase());
  if (match !== undefined) return project.fileSystem?.additions?.[match];
  const id = rom?.filenames.idOf(path);
  return rom && id !== undefined && !project.fileSystem?.tombstones?.[id] ? getRomFileBytes(project, rom, id) : undefined;
}

/** Check the storage and links of files whose contents the calling installer has verified. */
export function codeInjectionRemovalBlocker(project: ProjectState, rom: NintendoDSRom | undefined, paths: readonly string[]): string | undefined {
  if (!paths.length) return "No patch files are available to remove.";
  const removing = new Set(paths.map(path => path.toLowerCase()));
  const exportHashes = new Set<number>();
  const exportNames = new Set<string>();
  for (const path of paths) {
    const bytes = readCodeInjectionFile(project, rom, path);
    if (!bytes) return `Reload the ROM to locate ${path}.`;
    const id = rom?.filenames.idOf(path);
    if (rom && id !== undefined) {
      if (Object.values(project.narcs).some(store => store?.fileId === id)) return `${path} is open in a ROM editor.`;
      if (listNamedRomFiles(rom.filenames).some(file => file.id === id && file.path !== path)) return `${path} shares a ROM file ID.`;
      try { reserveFilePath(rom.filenames, path, id); }
      catch (error) { return (error as Error).message; }
    }
    if (!/\.dll$/iu.test(path)) continue;
    const musicConsumer = bgmMuteConsumer(project, path);
    if (musicConsumer) return `${musicConsumer} requires this shared music runtime.`;
    try {
      for (const symbol of parseRpm(bytes, { allowedMagics: ["DLXF"] }).symbols) {
        if (!(symbol.attributes & 1)) continue;
        if (symbol.nameHash !== undefined) exportHashes.add(symbol.nameHash);
        if (symbol.name) exportNames.add(symbol.name);
      }
    } catch { return `Could not read the module at ${path}.`; }
  }
  if (!exportHashes.size && !exportNames.size) return;
  for (const module of listCodeInjectionDlls(project)) {
    if (removing.has(module.path.toLowerCase())) continue;
    const bytes = readCodeInjectionFile(project, rom, module.path);
    if (!bytes) return `Reload the ROM to check links in ${module.path}.`;
    try {
      const rpm = parseRpm(bytes, { allowedMagics: ["DLXF"] });
      if (rpm.symbols.some(s => (s.attributes & 2) && (exportHashes.has(s.address) || (s.name && exportNames.has(s.name))))) {
        return `${module.path} depends on a module being removed.`;
      }
    } catch { return `Could not check module links in ${module.path}.`; }
  }
}

/** Remove verified files as a group. Empty reserved FAT slots preserve other file IDs. */
export function removeOwnedCodeInjectionFiles(project: ProjectState, paths: readonly string[],
  rom = project.originalRomBytes ? new NintendoDSRom(project.originalRomBytes, { fileData: "view" }) : undefined): void {
  const blocked = codeInjectionRemovalBlocker(project, rom, paths);
  if (blocked) throw new Error(blocked);
  const removing = new Set(paths.map(path => path.toLowerCase()));
  for (const key of Object.keys(project.fileSystem?.additions ?? {})) {
    if (removing.has(key.toLowerCase())) delete project.fileSystem?.additions?.[key];
  }
  for (const path of paths) {
    const id = rom?.filenames.idOf(path);
    if (id === undefined) continue;
    setRomFileReplacement(project, id, new Uint8Array());
    (project.fileSystem!.tombstones ??= {})[id] = path;
  }
  if (project.codeInjection?.modules) {
    project.codeInjection.modules = project.codeInjection.modules.filter(module => !removing.has(module.path.toLowerCase()));
  }
}

export function listCodeInjectionDlls(project: ProjectState): NonNullable<NonNullable<ProjectState["codeInjection"]>["modules"]> {
  const fromState = project.codeInjection?.modules ?? [];
  const seen = new Set<string>();
  const modules: NonNullable<NonNullable<ProjectState["codeInjection"]>["modules"]> = [];
  for (const module of fromState) {
    seen.add(module.path);
    modules.push(module);
  }
  for (const path of Object.keys(project.fileSystem?.additions ?? {}).sort((a, b) => a.localeCompare(b))) {
    addDllModuleFromPath(path, seen, modules);
  }
  for (const module of codeInjectionDllsFromOriginalRom(project)) addDllModule(module, seen, modules);
  const removed = new Set(Object.entries(project.fileSystem?.tombstones ?? {})
    .filter(([id]) => project.fileSystem?.replacements?.[Number(id)]?.length === 0)
    .map(([, path]) => path.toLowerCase()));
  return modules.filter(module => !removed.has(module.path.toLowerCase()));
}

function codeInjectionDllsFromOriginalRom(project: ProjectState): CodeInjectionModule[] {
  const originalRomBytes = project.originalRomBytes;
  if (!originalRomBytes) return [];
  const cached = originalRomDllCache.get(project);
  if (cached?.originalRomBytes === originalRomBytes) return cached.modules;

  let modules: CodeInjectionModule[] = [];
  try {
    modules = detectCodeInjectionDllsFromRom(new NintendoDSRom(originalRomBytes, { fileData: "view" }));
  } catch {
    // Older saved projects may not include parseable ROM bytes; staged DLLs still cover active edits.
  }
  originalRomDllCache.set(project, { originalRomBytes, modules });
  return modules;
}

export function detectWhite2UpgradeDlls(project: ProjectState): boolean {
  if (project.session.baseRom !== "BW2") return false;
  return listCodeInjectionDlls(project).some((module) => isWhite2UpgradeDllPath(module.path));
}

export function detectBlack2UpgradeDlls(project: ProjectState): boolean {
  if (project.session.baseVersion !== "B2") return false;
  return listCodeInjectionDlls(project).some((module) => module.path.toLowerCase() === "patches/black2upgrade.dll");
}

export function detectBundledDoubleBattleFixDll(project: ProjectState): "patched" | "unpatched" | "unsupported" {
  if (!((project.session.baseRom === "BW" && project.session.baseVersion === "B")
    || (project.session.baseRom === "BW2" && (project.session.baseVersion === "B2" || project.session.baseVersion === "W2")))) return "unsupported";
  const fileName = DOUBLE_BATTLE_FIX_FILENAMES[project.session.baseVersion];
  const path = `patches/${fileName}`;
  return listCodeInjectionDlls(project).some((module) => module.path === path) ? "patched" : "unpatched";
}

const DOUBLE_BATTLE_FIX_HASHES = {
  B: "a454f54ae412abef2f6123ca3ae85c67c1bc5cf669ac569100599160f6bda219",
  B2: "0ec0fdefa4437808b0e223691b3d0952bdbd792dfe95830d19a845a0d073b3e1",
  W2: "d8ea7bfd01775ea0d30d235845a31f9a66a6876829747133d4d6661e7a841170",
};

function removableDoubleBattleFix(project: ProjectState): string | undefined {
  const game = project.session.baseVersion;
  if ((game !== "B" && game !== "B2" && game !== "W2") || detectBundledDoubleBattleFixDll(project) !== "patched") return;
  try {
    const rom = project.originalRomBytes ? new NintendoDSRom(project.originalRomBytes, { fileData: "view" }) : undefined;
    const path = `patches/${DOUBLE_BATTLE_FIX_FILENAMES[game]}`;
    const bytes = readCodeInjectionFile(project, rom, path);
    if (bytes && sha256Hex(bytes) === DOUBLE_BATTLE_FIX_HASHES[game] && !codeInjectionRemovalBlocker(project, rom, [path])) return path;
  } catch { return; }
}

export function canUninstallDoubleBattleFix(project: ProjectState): boolean {
  return removableDoubleBattleFix(project) !== undefined;
}

export function uninstallDoubleBattleFix(project: ProjectState): void {
  const path = removableDoubleBattleFix(project);
  if (!path) throw new Error("The installed Double Battle Fix module could not be verified for removal.");
  removeOwnedCodeInjectionFiles(project, [path]);
  recordGenericChange(project, "code_injection", "Single-NPC Double Battle Fix removed.", "Single-NPC Double Battle Fix", { key: "code-injection:double-battle-fix" });
}

export function detectBundledMainMenuSkipDll(project: ProjectState): "patched" | "unpatched" | "unsupported" {
  if (project.session.baseRom !== "BW2") return "unsupported";
  if (project.session.baseVersion !== "B2" && project.session.baseVersion !== "W2") return "unsupported";
  const fileName = MAIN_MENU_SKIP_FILENAMES[project.session.baseVersion];
  const path = `patches/${fileName}`;
  return listCodeInjectionDlls(project).some((module) => module.path === path) ? "patched" : "unpatched";
}

export function validateCodeInjectionDll(bytes: Uint8Array): void {
  const magic = bytes.length >= 4 ? readAscii(bytes, 0, 4) : "";
  if (magic !== "DLXF") {
    if (magic.startsWith("MZ")) throw new Error("This looks like a Windows DLL. Pokeweb needs a Gen V/libRPM DLL built for PMC.");
    if (magic === "RPM0") throw new Error("This is an RPM module, not an installed DLL. Convert it to a DLXF .dll with the RPM tooling first.");
    throw new Error("This file is not a Gen V/libRPM DLL. Expected DLXF magic.");
  }
}

export function detectPmcInstallFromRom(rom: NintendoDSRom): NonNullable<ProjectState["codeInjection"]> | undefined {
  const modules = detectCodeInjectionDllsFromRom(rom);
  const markerId = parseOverlayIdBytes(getRomPathBytes(rom, PMC_OVERLAY_ID_PATH));
  const external = markerId === undefined ? detectMarkerlessBw2Pmc(rom) : undefined;
  const overlayId = markerId ?? external?.overlayId;
  if (overlayId === undefined) return modules.length > 0 ? { modules } : undefined;
  const entry = findOverlayEntry(rom.arm9OverlayTable, overlayId);
  const symbolBytes = getRomPathBytes(rom, PMC_SYMBOL_PATH);
  let version: string | undefined = external?.version;
  let gameId: string | undefined = external?.gameId;
  let workHeapKiB: number | undefined;
  if (symbolBytes) {
    try {
      const rpm = parseRpm(symbolBytes);
      version = stringMeta(rpm, "PMCVersion");
      gameId = stringMeta(rpm, "PMCGameID");
      workHeapKiB = readPmcWorkHeapKiB(rpm);
    } catch {
      // A hand-edited ROM may have a missing or older symbol RPM; the overlay marker is still useful status.
    }
  }
  return {
    pmc: {
      overlayId,
      overlayBaseAddress: entry === undefined ? undefined : readU32(rom.arm9OverlayTable, entry + 4),
      overlayPath: overlayPathForId(overlayId),
      symbolPath: PMC_SYMBOL_PATH,
      version,
      gameId,
      workHeapKiB,
      effectsGameHeap: overlayId === 344 && entry !== undefined &&
        hasEffectsHeap(rom.files[readU32(rom.arm9OverlayTable, entry + 24)] ?? new Uint8Array(),
          readU32(rom.arm9OverlayTable, entry + 4), rom.idCode),
    },
    modules: modules.length > 0 ? modules : undefined,
  };
}

/** Recognize the active CTRMap-style loader, not just a DLL directory or RPM
 * signature. Preserve its anonymous FAT file and original overlay reservation.
 * A markerless ROM must have matching metadata, relocation base, overlay row,
 * and a startup wrapper that both loads and calls that same overlay. */
function detectMarkerlessBw2Pmc(rom: NintendoDSRom): { overlayId: number; version: string; gameId: string } | undefined {
  const gameId = rom.idCode === "IRDO" ? "W2" : rom.idCode === "IREO" ? "B2" : undefined;
  if (!gameId) return undefined;
  const overlayId = 344;
  const row = findOverlayEntry(rom.arm9OverlayTable, overlayId);
  if (row === undefined) return undefined;
  const base = readU32(rom.arm9OverlayTable, row + 4);
  const size = readU32(rom.arm9OverlayTable, row + 8);
  const bytes = rom.files[readU32(rom.arm9OverlayTable, row + 24)];
  if (!bytes || size < 0x20 || size > PMC_OVERLAY_RESERVED_SIZE || bytes.length !== size
    || (readU32(rom.arm9OverlayTable, row + 28) & 0x01000000) !== 0
    || readU32(rom.arm9OverlayTable, row + 16) !== base
    || readU32(rom.arm9OverlayTable, row + 20) !== base) return undefined;
  try {
    const rpm = parseRpm(bytes);
    const version = stringMeta(rpm, "PMCVersion");
    if (!version || stringMeta(rpm, "PMCGameID") !== gameId
      || stringMeta(rpm, "SymbolFile") !== "RPMSYM-PMC.rpm" || rpm.baseAddress !== base) return undefined;
    const arm9 = decompressCode(rom.arm9);
    const offset = 0x0200400c - rom.arm9RamAddress;
    if (offset < 0 || offset + 24 > arm9.length) return undefined;
    if (readU16(arm9, offset) !== 0xb500 || readU16(arm9, offset + 6) !== 0x2000
      || readU16(arm9, offset + 8) !== 0x4902 || readU16(arm9, offset + 18) !== 0xbd00
      || readU32(arm9, offset + 20) !== overlayId) return undefined;
    const branchTarget = (address: number): number | undefined => {
      const at = address - rom.arm9RamAddress;
      if (at < 0 || at + 4 > arm9.length) return undefined;
      const high = readU16(arm9, at), low = readU16(arm9, at + 2);
      if ((high & 0xf800) !== 0xf000 || (low & 0xf800) !== 0xf800) return undefined;
      const displacement = (((high & 0x7ff) << 12 | (low & 0x7ff) << 1) << 9) >> 9;
      return address + 4 + displacement;
    };
    // US W2/B2 main -> wrapper -> GFLAppInit -> sys_load_overlay -> PMC.
    // A dormant wrapper or a load call to another routine is not sufficient.
    if (branchTarget(0x0200512a) !== 0x0200400c || branchTarget(0x0200400e) !== 0x020054b8
      || branchTarget(0x02004016) !== (gameId === "W2" ? 0x020712dc : 0x020712b0)) return undefined;
    const target = branchTarget(0x0200401a);
    if (target === undefined || target < base + 0x20 || target >= base + 0x20 + rpm.code.length) return undefined;
    return { overlayId, version, gameId };
  } catch {
    return undefined;
  }
}

export type LegacyPmcRomStructureRepair = {
  detected: boolean;
  arm9OverlayTable?: Uint8Array;
  repairedOverlayLayout: boolean;
  repairedRootFnt: boolean;
};

function isCompactPmcTarget(idCode: string, revision: number): boolean {
  return revision === 0 && COMPACT_PMC_TARGETS.has(idCode);
}

function isCompactPmcVersion(version: unknown): boolean {
  return version === COMPACT_PMC_VERSION || version === COMPACT_BW1_PMC_VERSION;
}

export function pmcOverlayReservationForVersion(version: unknown): number {
  if (version === FIVE_BOX_PMC_VERSION) return FIVE_BOX_PMC_OVERLAY_SIZE;
  return isCompactPmcVersion(version) ? PMC_OVERLAY_SIZE : PMC_OVERLAY_RESERVED_SIZE;
}

/** Recognize native data appended above an existing PMC reservation. */
function nativeDataAfterPmc(rom: NintendoDSRom, arm9: Uint8Array, base: number, reservation: number) {
  const target = rom.data[30] === 0 ? COMPACT_PMC_TARGETS.get(rom.idCode) : undefined;
  const ram = rom.arm9RamAddress;
  const firstAllowed = base + reservation - ram;
  if (!target || base < ram || firstAllowed >= arm9.length || ram + arm9.length >= 0x02400000) return undefined;

  const blocks: Array<{ start: number; end: number }> = [];
  if (target.family === "BW2") {
    const pointerOffset = rom.idCode === "IREO" ? BLACK_2_ICON_PALETTE_POINTER_OFFSET : WHITE_2_ICON_PALETTE_POINTER_OFFSET;
    const palette = readRelocatedIconPalette(arm9, ram, pointerOffset);
    if (palette && palette.markerOffset >= firstAllowed) {
      const end = palette.offset + palette.capacity;
      if (arm9.subarray(palette.offset, end).some(byte => (byte & 0xf) > 2 || (byte >>> 4) > 2)) return undefined;
      blocks.push({ start: palette.markerOffset, end });
    }
  }
  for (let start = align(firstAllowed, 32); start + 32 <= arm9.length; start += 32) {
    const end = readHiddenItemArenaBlock(arm9, start) ? start + HIDDEN_ITEM_ARENA_SIZE : readNativeArm9HelperEnd(arm9, start);
    if (end === undefined) continue;
    blocks.push({ start, end });
    start = end - 32;
  }
  if (!blocks.length) return undefined;
  blocks.sort((a, b) => a.start - b.start);
  let end = base - ram;
  for (const block of blocks) {
    if (block.start < end || arm9.subarray(end, block.start).some(byte => byte !== 0)) return undefined;
    end = block.end;
  }
  if (arm9.subarray(end).some(byte => byte !== 0)) return undefined;
  // A loader installed between two native allocations can retain the exact
  // end of the earlier allocation. Never accept a floor inside either block.
  return {
    validLoaderFloor(floor: number) {
      return floor % 4 === 0 && floor >= base + reservation &&
        (floor <= blocks[0].start + ram || blocks.some(block => floor === ram + block.end && floor % 32 === 0));
    },
  };
}

/** Resolve the reservation from the actual loader and verify the DS arena boundary before writing its row. */
export function getPmcOverlayReservation(
  rom: NintendoDSRom, image: Uint8Array, base: number, version?: string, activeArm9?: Uint8Array,
): number {
  const target = rom.data[30] === 0 ? COMPACT_PMC_TARGETS.get(rom.idCode) : undefined;
  if (!target && !isCompactPmcVersion(version)) return PMC_OVERLAY_RESERVED_SIZE;
  let metadata: RpmModule["metadata"] | undefined;
  try { metadata = parseRpm(image).metadata; } catch { /* Keep support for older PMC overlay containers. */ }
  if (version === FIVE_BOX_PMC_VERSION || metadata?.PMCVersion === FIVE_BOX_PMC_VERSION) {
    const arm9 = activeArm9?.length ? activeArm9 : decompressCode(rom.arm9);
    const reservationEnd = base + FIVE_BOX_PMC_OVERLAY_SIZE;
    const arm9End = rom.arm9RamAddress + arm9.length;
    const nativeData = nativeDataAfterPmc(rom, arm9, base, FIVE_BOX_PMC_OVERLAY_SIZE);
    const floor = readU32(arm9, W2_ARENA_LITERAL - rom.arm9RamAddress);
    const loaderFloor = readU32(image, BW2_PMC_ARENA_WORD);
    const validFloor = nativeData
      ? (floor === align(arm9End, 32) && loaderFloor === floor) ||
        (floor === align(arm9End, 4) && nativeData.validLoaderFloor(loaderFloor))
      : arm9End <= base && floor === reservationEnd && loaderFloor === reservationEnd;
    if (rom.idCode !== "IRDO" || !target || (version && version !== FIVE_BOX_PMC_VERSION) ||
        metadata?.PMCVersion !== FIVE_BOX_PMC_VERSION || metadata.PMCGameID !== "W2" ||
        metadata.PokewebPmcHeapKiB !== FIVE_BOX_PMC_CAP_KIB || !isFiveBoxLoaderImage(image, base, arm9, rom.arm9RamAddress) || !validFloor) {
      throw Error("The Five-Box Mode loader image and startup reservation do not match.");
    }
    return FIVE_BOX_PMC_OVERLAY_SIZE;
  }
  const compact = isCompactPmcVersion(metadata?.PMCVersion);
  const expectedVersion = target?.family === "BW" ? COMPACT_BW1_PMC_VERSION : COMPACT_PMC_VERSION;
  if ((version && (isCompactPmcVersion(version) !== compact || (compact && version !== expectedVersion)))
    || (compact && (!target || metadata?.PMCVersion !== expectedVersion || metadata.PMCGameID !== target.gameId
      || metadata.PokewebPmcHeapKiB !== COMPACT_PMC_HEAP_KIB || image.length !== PMC_OVERLAY_SIZE))) {
    throw Error("The PMC loader image and its reservation profile do not match.");
  }
  const reservation = pmcOverlayReservationForVersion(metadata?.PMCVersion);
  const arm9 = activeArm9?.length ? activeArm9 : decompressCode(rom.arm9);
  const at = target ? target.arenaLiteral - rom.arm9RamAddress : -1;
  const floor = at >= 0 && at + 4 <= arm9.length ? readU32(arm9, at) : 0;
  const knownFloor = floor >= 0x02000000 && floor < 0x02400000;
  if ((compact && !knownFloor) || (knownFloor && floor < base + reservation)) {
    throw Error("The PMC overlay reservation overlaps the native startup arena. Update or reinstall PMC before exporting or repairing this ROM.");
  }
  return reservation;
}

export function repairLegacyPmcRomStructure(rom: NintendoDSRom): LegacyPmcRomStructureRepair {
  const pmc = detectPmcInstallFromRom(rom)?.pmc;
  if (!pmc) return { detected: false, repairedOverlayLayout: false, repairedRootFnt: false };

  let arm9OverlayTable: Uint8Array | undefined;
  const entry = findOverlayEntry(rom.arm9OverlayTable, pmc.overlayId);
  if (entry !== undefined) {
    const overlayBytes = getRomPathBytes(rom, pmc.overlayPath)
      ?? ((isCompactPmcVersion(pmc.version) || pmc.version === FIVE_BOX_PMC_VERSION)
        ? rom.files[readU32(rom.arm9OverlayTable, entry + 24)] : undefined);
    const reservation = overlayBytes ? getPmcOverlayReservation(rom, overlayBytes, readU32(rom.arm9OverlayTable, entry + 4), pmc.version) : undefined;
    if (reservation !== undefined && overlayBytes && overlayBytes.length <= reservation) {
      const expectedBssSize = reservation - overlayBytes.length;
      if (readU32(rom.arm9OverlayTable, entry + 8) !== overlayBytes.length || readU32(rom.arm9OverlayTable, entry + 12) !== expectedBssSize) {
        arm9OverlayTable = rom.arm9OverlayTable.slice();
        writeU32(arm9OverlayTable, entry + 8, overlayBytes.length);
        writeU32(arm9OverlayTable, entry + 12, expectedBssSize);
      }
    }
  }

  const family = gen5FamilyForIdCode(rom.idCode);
  const expected = family === undefined ? undefined : GEN5_RETAIL_ROOT_FILES[family];
  const repairedRootFnt = expected !== undefined
    && pmc.overlayId === expected.firstId
    && restoreLegacyPmcRootFnt(rom, pmc.overlayId, expected);

  return {
    detected: true,
    arm9OverlayTable,
    repairedOverlayLayout: arm9OverlayTable !== undefined,
    repairedRootFnt,
  };
}

export function buildCodeInjectionOverlayTable(
  project: ProjectState,
  rom: NintendoDSRom,
  baseTable: Uint8Array,
  resolveFileId?: (path: string) => number | undefined,
): Uint8Array | undefined {
  // Fall back to the marker and existing overlay row so every export repairs
  // ROMs made by the legacy Pokeweb installer, including old cached projects
  // whose serialized state predates codeInjection.pmc detection.
  const stagedPmc = project.codeInjection?.pmc;
  const overlayId = stagedPmc?.overlayId ?? readPmcOverlayId(project, rom);
  if (overlayId === undefined) return undefined;
  const overlayPath = stagedPmc?.overlayPath ?? overlayPathForId(overlayId);
  const existingEntry = findOverlayEntry(baseTable, overlayId);
  const overlayBaseAddress = stagedPmc?.overlayBaseAddress
    ?? (existingEntry === undefined ? undefined : readU32(baseTable, existingEntry + 4));
  if (overlayBaseAddress === undefined) return undefined;
  const namedId = rom.filenames.idOf(overlayPath);
  const overlayBytes = project.fileSystem?.additions?.[overlayPath]
    ?? (namedId === undefined ? undefined : getRomFileBytes(project, rom, namedId));
  validateEffectsHeap(project, rom);
  if (!overlayBytes) {
    if (isCompactPmcVersion(stagedPmc?.version) || stagedPmc?.version === FIVE_BOX_PMC_VERSION) {
      if (existingEntry === undefined) throw Error("The compact PMC overlay is missing.");
      const active = rom.files[readU32(baseTable, existingEntry + 24)];
      const expected = stagedPmc?.version === FIVE_BOX_PMC_VERSION ? FIVE_BOX_PMC_OVERLAY_SIZE : PMC_OVERLAY_SIZE;
      if (!active || readU32(baseTable, existingEntry + 8) !== expected || readU32(baseTable, existingEntry + 12) !== 0) {
        throw Error("The compact PMC overlay row needs repair before export.");
      }
      getPmcOverlayReservation(rom, active, overlayBaseAddress, stagedPmc?.version, project.arm9);
    }
    return undefined;
  }
  const reservation = getPmcOverlayReservation(rom, overlayBytes, overlayBaseAddress, stagedPmc?.version, project.arm9);
  if (overlayBytes.length > reservation) {
    throw new Error(`PMC overlay is larger than its reserved memory range (${hex(overlayBytes.length)} > ${hex(reservation)}).`);
  }
  const fileId = resolveFileId?.(overlayPath) ?? fileIdForPathWithAdditions(project, rom, overlayPath);
  const table = existingEntry === undefined ? appendOverlayEntry(baseTable) : baseTable.slice();
  const offset = existingEntry ?? table.length - 32;
  writeU32(table, offset, overlayId);
  writeU32(table, offset + 4, overlayBaseAddress);
  // Overlay RAM size is the amount the retail loader reads from NitroFS. The
  // remainder of PMC's reserved address range must be BSS; declaring the full
  // 0x8000 as file-backed code makes a 0x3000 PMC image fail with a short read.
  writeU32(table, offset + 8, overlayBytes.length);
  writeU32(table, offset + 12, reservation - overlayBytes.length);
  writeU32(table, offset + 16, overlayBaseAddress);
  writeU32(table, offset + 20, overlayBaseAddress);
  writeU32(table, offset + 24, fileId);
  writeU32(table, offset + 28, 0);
  return table;
}

export function repairLegacyPmcRootFnt(project: ProjectState, rom: NintendoDSRom): boolean {
  if (project.session.baseRom !== "BW" && project.session.baseRom !== "BW2") return false;
  const overlayId = readPmcOverlayId(project, rom);
  if (overlayId === undefined) return false;

  const expected = GEN5_RETAIL_ROOT_FILES[project.session.baseRom];
  if (overlayId !== expected.firstId) return false;
  return restoreLegacyPmcRootFnt(rom, overlayId, expected);
}

function restoreLegacyPmcRootFnt(
  rom: NintendoDSRom,
  overlayId: number,
  expected: { firstId: number; names: string[] },
): boolean {
  if (rom.filenames.files.length !== 0 || rom.filenames.firstId !== overlayId + 1) return false;
  if (expected.firstId + expected.names.length > rom.files.length) return false;

  // Pokeweb exports from 2026-08-03 through 2026-08-06 erased these retail
  // root labels while leaving their FAT slots untouched. Restore only this
  // exact marker-backed legacy shape; no file IDs or file bytes move.
  rom.filenames = cloneFolder(rom.filenames);
  rom.filenames.firstId = expected.firstId;
  rom.filenames.files = [...expected.names];
  return true;
}

function gen5FamilyForIdCode(idCode: string): "BW" | "BW2" | undefined {
  const prefix = idCode.toUpperCase().slice(0, 3);
  if (prefix === "IRA" || prefix === "IRB") return "BW";
  if (prefix === "IRD" || prefix === "IRE") return "BW2";
  return undefined;
}

export function codeInjectionInsertedFiles(project: ProjectState, rom: NintendoDSRom): Array<{ fileId: number; path: string; bytes: Uint8Array }> {
  void project;
  void rom;
  // Normal exports keep existing NitroFS file IDs stable. The explicit Frost
  // compatibility export reserves an overlay-first slot as a separate final
  // conversion; do not apply that layout change to every Pokeweb export.
  return [];
}

function applyExternalRelocations(project: ProjectState, rom: NintendoDSRom, rpm: RpmModule): void {
  const arm9 = project.arm9.length > 0 ? project.arm9 : decompressCode(rom.arm9);
  for (const relocation of rpm.relocations) {
    if (relocation.target.module === "base") continue;
    if (relocation.target.module === "ARM9") {
      writeRelocationDataByType(rpm, relocation, arm9, relocation.target.address & 0xfffffffe, rom.arm9RamAddress);
      continue;
    }
    const overlayId = Number(relocation.target.module);
    if (!Number.isInteger(overlayId)) throw new Error(`Unsupported PMC relocation target module: ${relocation.target.module}`);
    const entry = findOverlayEntry(rom.arm9OverlayTable, overlayId);
    const overlay = project.overlays[overlayId];
    if (entry === undefined || !overlay) throw new Error(`PMC relocation target overlay ${overlayId} is not loaded.`);
    writeRelocationDataByType(rpm, relocation, overlay, relocation.target.address & 0xfffffffe, readU32(rom.arm9OverlayTable, entry + 4));
  }
  project.arm9 = arm9;
  project.arm9Dirty = true;
}

/** Correct the two known legacy BW1 PMC boot BLX encodings, preserving targets.
 * Validate the active wrapper and its overlay before touching executable bytes.
 */
export function repairLegacyBw1PmcBootCalls(project: ProjectState, rom: NintendoDSRom): boolean {
  const version = rom.idCode === "IRBO" ? "B" : rom.idCode === "IRAO" ? "W" : undefined;
  if (!version || project.session.baseRom !== "BW") return false;
  const layout = BW1_PMC_LAYOUTS[version];
  const table = project.patches?.arm9OverlayTable ?? rom.arm9OverlayTable;
  const row = findOverlayEntry(table, layout.overlayId);
  if (row === undefined) return false;
  const bytes = project.overlays[layout.overlayId] ?? getRomFileBytes(project, rom, readU32(table, row + 24));
  if (!bytes || readAscii(bytes, 0, 4) !== "RPM0") return false;
  const arm9 = project.arm9.length ? project.arm9 : decompressCode(rom.arm9);
  const base = rom.arm9RamAddress;
  const boot = 0x0200400c;
  const offset = boot - base;
  if (offset < 0 || offset + 24 > arm9.length) return false;
  if (readU16(arm9, offset) !== 0xb500 || readU16(arm9, offset + 6) !== 0x2000 ||
      readU16(arm9, offset + 8) !== 0x4902 || readU16(arm9, offset + 18) !== 0xbd00 ||
      readU32(arm9, offset + 20) !== layout.overlayId) return false;
  const blTarget = (address: number): number | undefined => {
    const at = address - base;
    if (at < 0 || at + 4 > arm9.length) return undefined;
    const high = readU16(arm9, at), low = readU16(arm9, at + 2);
    if ((high & 0xf800) !== 0xf000 || (low & 0xf800) !== 0xf800) return undefined;
    const delta = (((high & 0x7ff) << 12 | (low & 0x7ff) << 1) << 9) >> 9;
    return address + 4 + delta;
  };
  const init = blTarget(boot + 14);
  const overlayBase = readU32(table, row + 4);
  const overlayLength = Math.min(bytes.length, readU32(table, row + 8));
  if (blTarget(0x0200512a) !== boot || init === undefined || init < overlayBase + 0x20 || init >= overlayBase + overlayLength) return false;
  const changes: Array<[number, number]> = [];
  for (const [address, target] of [[boot + 2, layout.bootFsInitAddress], [boot + 10, layout.symbols.sys_load_overlay.address]]) {
    const at = address - base;
    const legacyDelta = target - (address + 4);
    const fixedDelta = target - ((address + 4) & ~3);
    const high = 0xf000 | ((fixedDelta >> 12) & 0x7ff);
    const oldLow = 0xe800 | ((legacyDelta >> 1) & 0x7ff);
    const newLow = 0xe800 | ((fixedDelta >> 1) & 0x7ff);
    if (readU16(arm9, at) !== high || ![oldLow, newLow].includes(readU16(arm9, at + 2))) return false;
    if (readU16(arm9, at + 2) !== newLow) changes.push([at + 2, newLow]);
  }
  if (!changes.length) return false;
  project.arm9 = arm9.slice();
  for (const [at, value] of changes) writeU16(project.arm9, at, value);
  project.arm9Dirty = true;
  return true;
}

function retargetPmcForBw1(rpm: RpmModule, version: Bw1Version): void {
  const layout = BW1_PMC_LAYOUTS[version];
  rpm.metadata.PMCGameID = version;
  rpm.metadata.PMCVersion = `${String(rpm.metadata.PMCVersion ?? "13.2.4")}-bw1`;

  for (const symbol of rpm.symbols) {
    if (!symbol.name) continue;
    const replacement = layout.symbols[symbol.name];
    if (!replacement) continue;
    symbol.address = replacement.address;
    symbol.type = replacement.type;
  }

  // The boot FULL_COPY has to invoke the late FS initializer immediately
  // before loading overlay 237. Keep the public GFLAppInit export accurate
  // for future BW1 QoL DLLs and redirect only this private boot relocation.
  const gflAppInitIndex = rpm.symbols.findIndex((symbol) => symbol.name === "GFLAppInit");
  const bootFsRelocation = rpm.relocations.find(
    (relocation) => relocation.target.module === "base"
      && relocation.target.address === 2
      && relocation.sourceSymbolIndex === gflAppInitIndex,
  );
  if (gflAppInitIndex < 0 || !bootFsRelocation) {
    throw new Error("Bundled PMC boot initializer relocation no longer matches the BW1 retargeter.");
  }
  const bootFsSymbolIndex = rpm.symbols.length;
  rpm.symbols.push({
    name: null,
    size: 0,
    address: layout.bootFsInitAddress,
    type: "FUNCTION_ARM",
    attributes: 1 << 2,
  });
  bootFsRelocation.sourceSymbolIndex = bootFsSymbolIndex;

  // BW1's original main call initializes the game's heap and application
  // globals. Redirecting that call to the late FS initializer is necessary to
  // make the appended PMC overlay visible, but it also skips GFLAppInit and
  // leaves every normal heap slot uninitialized. Run GFLAppInit after the PMC
  // overlay has mounted and before PMC scans/starts patch DLLs.
  appendBw1BootInitializerWrapper(rpm, gflAppInitIndex);

  for (const relocation of rpm.relocations) {
    if (relocation.target.module !== "ARM9") continue;
    const symbolName = rpm.symbols[relocation.sourceSymbolIndex]?.name;
    if (symbolName?.endsWith("AdjustHeapStart")) {
      relocation.target.address = layout.hookTargets.heapStart;
    } else if (symbolName?.endsWith("UncapOverlayMaximum")) {
      relocation.target.address = layout.hookTargets.overlayMaximum;
    } else if (symbolName === "THUMB_BRANCH_LINK_GFL_OvlLoad_0x76") {
      relocation.target.address = layout.hookTargets.overlayLoad;
      relocation.target.type = "ARM_BRANCH_LINK";
    } else if (symbolName === "THUMB_BRANCH_LINK_GFL_OvlEntryUnload_0xA") {
      relocation.target.address = layout.hookTargets.overlayUnload;
      relocation.target.type = "ARM_BRANCH_LINK";
    }
  }

  const overlaySymbol = findRpmSymbol(rpm, (symbol) => symbol.name === "OVL_344");
  if (!overlaySymbol || readU32(rpm.code, overlaySymbol.address) !== 344) {
    throw new Error("Bundled PMC overlay-ID constant no longer matches the BW1 retargeter.");
  }
  writeU32(rpm.code, overlaySymbol.address, layout.overlayId);

  // System::Init encodes 344 as `movs r2, #172; lsls r2, r2, #1`.
  if (readU16(rpm.code, 0x4a8) !== 0x22ac || readU16(rpm.code, 0x4ac) !== 0x0052) {
    throw new Error("Bundled PMC System::Init overlay-ID sequence no longer matches the BW1 retargeter.");
  }
  writeU16(rpm.code, 0x4a8, 0x22ed);
  writeU16(rpm.code, 0x4ac, 0x46c0);
}

function usesBw1StartupHeapCopy(rpm: RpmModule): boolean {
  return rpm.metadata.PokewebPmcHeapKiB === EXPANDED_PMC_HEAP_KIB
    || (rpm.metadata.PokewebPmcHeapKiB === COMPACT_PMC_HEAP_KIB && rpm.metadata.PMCVersion === COMPACT_BW1_PMC_VERSION);
}

function resolveBw1StartupHeapSpecs(project: ProjectState, rom: NintendoDSRom, arm9: Uint8Array, version: Bw1Version): { specs: Uint8Array; literal: number; sourceAddress: number } {
  const base = rom.arm9RamAddress, entry = BW1_PMC_LAYOUTS[version].symbols.GFLAppInit.address & ~1, at = entry - base;
  const twlLoad = readU16(arm9, at + 0x4c), dsLoad = readU16(arm9, at + 0x50);
  if ((twlLoad & 0xff00) !== 0x4800 || (dsLoad & 0xff00) !== 0x4800 || readU16(arm9, at + 0x4e) !== 0xe000 || readU16(arm9, at + 0x52) !== 0x2102 || readU16(arm9, at + 0x54) !== 0x22ad || readU16(arm9, at + 0x56) !== 0x2300) throw Error("Unrecognized BW1 startup heap selection.");
  const high = readU16(arm9, at + 0x58), low = readU16(arm9, at + 0x5a);
  const delta = (((high & 0x7ff) << 12 | (low & 0x7ff) << 1) << 9) >> 9;
  if ((high & 0xf800) !== 0xf000 || (low & 0xf800) !== 0xe800 || ((entry + 0x5c) & ~3) + delta !== 0x02030608 + (version === "W" ? 24 : 0)) throw Error("Unrecognized BW1 startup heap initializer.");
  const twlLiteral = ((entry + 0x50) & ~3) + (twlLoad & 255) * 4, literal = ((entry + 0x54) & ~3) + (dsLoad & 255) * 4;
  const dsAddress = readU32(arm9, twlLiteral - base) + 16, current = readU32(arm9, literal - base), offset = dsAddress - base;
  if (offset < 0 || offset + 16 > arm9.length || dsAddress & 3) throw Error("The BW1 startup heap table is outside ARM9.");
  if (current !== dsAddress) {
    const id = rom.filenames.idOf(PMC_SYMBOL_PATH), bytes = project.fileSystem?.additions?.[PMC_SYMBOL_PATH] ?? (id === undefined ? undefined : getRomFileBytes(project, rom, id));
    const previous = bytes && parseRpm(bytes), copy = previous && previous.symbols.find(s => s.name === "__PokewebBw1HeapSpecs");
    if (!previous || !usesBw1StartupHeapCopy(previous) || !copy || previous.baseAddress + 32 + copy.address !== current) throw Error("The BW1 startup heap table has an unrecognized redirection.");
  }
  const specs = arm9.slice(offset, offset + 16), heap0 = readU32(specs, 0), heap1 = readU32(specs, 8);
  if (heap0 < 0x4000 || heap0 > 0x100000 || heap1 < 0x80000 || heap1 > 0x300000 || heap0 & 31 || heap1 & 31) throw Error("Unrecognized BW1 startup heap budgets.");
  return { specs, literal, sourceAddress: dsAddress };
}

function appendBw1BootInitializerWrapper(rpm: RpmModule, gflAppInitIndex: number): void {
  const pmcSystemInitIndex = rpm.symbols.findIndex((symbol) => symbol.name === "_PMCSystemInit");
  const bootSystemInitRelocation = rpm.relocations.find(
    (relocation) => relocation.target.module === "base"
      && relocation.target.address === 14
      && relocation.sourceSymbolIndex === pmcSystemInitIndex,
  );
  if (gflAppInitIndex < 0 || pmcSystemInitIndex < 0 || !bootSystemInitRelocation) {
    throw new Error("Bundled PMC system initializer relocation no longer matches the BW1 boot wrapper.");
  }

  const wrapperOffset = rpm.code.length;
  const wrapperSize = 12;

  // The serialized RPM places BSS immediately after the code image. Moving
  // that boundary requires moving its local/exported symbols by the same
  // amount; absolute game symbols carry the GLOBAL attribute and stay fixed.
  for (const symbol of rpm.symbols) {
    if ((symbol.attributes & (1 << 2)) === 0 && symbol.address >= wrapperOffset) {
      symbol.address += wrapperSize;
    }
  }

  const code = new Uint8Array(wrapperOffset + wrapperSize);
  code.set(rpm.code);
  writeU16(code, wrapperOffset, 0xb500); // push {lr}
  writeU16(code, wrapperOffset + 10, 0xbd00); // pop {pc}
  rpm.code = code;

  const wrapperSymbolIndex = rpm.symbols.length;
  rpm.symbols.push({
    name: "__PokewebBw1BootInitializerWrapper",
    size: wrapperSize,
    address: wrapperOffset,
    type: "FUNCTION_THM",
    attributes: 0,
  });
  rpm.relocations.push(
    {
      target: { module: "base", address: wrapperOffset + 2, type: "THUMB_BRANCH_LINK" },
      sourceSymbolIndex: gflAppInitIndex,
    },
    {
      target: { module: "base", address: wrapperOffset + 6, type: "THUMB_BRANCH_LINK" },
      sourceSymbolIndex: pmcSystemInitIndex,
    },
  );
  bootSystemInitRelocation.sourceSymbolIndex = wrapperSymbolIndex;
}

function validateBw1PmcInstallSites(arm9: Uint8Array, arm9RamAddress: number, version: Bw1Version, updating: boolean): void {
  if (updating) return;
  const layout = BW1_PMC_LAYOUTS[version];
  const expected = [
    { address: 0x0200512a, bytes: hexBytes("00f097f9"), label: "main boot hook" },
    { address: layout.hookTargets.overlayLoad, bytes: hexBytes("b81101eb"), label: "overlay-load hook" },
    { address: layout.hookTargets.overlayUnload, bytes: hexBytes("181201eb"), label: "overlay-unload hook" },
    { address: layout.hookTargets.overlayMaximum, bytes: hexBytes("ed000000"), label: "overlay maximum" },
  ];
  for (const check of expected) {
    const offset = check.address - arm9RamAddress;
    const actual = offset >= 0 ? arm9.subarray(offset, offset + check.bytes.length) : new Uint8Array();
    if (!bytesEqual(actual, check.bytes)) {
      throw new Error(`The US ${version === "B" ? "Black" : "White"} PMC ${check.label} does not match at ${hex(check.address)}.`);
    }
  }
  const bytePatchOffset = layout.bytePatchAddress - arm9RamAddress;
  if (arm9[bytePatchOffset] !== 0x0a) {
    throw new Error(`The US ${version === "B" ? "Black" : "White"} overlay-header fallback does not match at ${hex(layout.bytePatchAddress)}.`);
  }
}

function applyBw1PmcBytePatch(arm9: Uint8Array, arm9RamAddress: number, version: Bw1Version): void {
  const address = BW1_PMC_LAYOUTS[version].bytePatchAddress;
  const offset = address - arm9RamAddress;
  if (offset < 0 || offset >= arm9.length || (arm9[offset] !== 0x0a && arm9[offset] !== 0xea)) {
    throw new Error(`The BW1 overlay-header fallback changed before patching at ${hex(address)}.`);
  }
  arm9[offset] = 0xea;
}

function buildPmcOverlay(overlayBaseAddress: number, codeRpmBytes: Uint8Array): Uint8Array {
  const codeLength = align(codeRpmBytes.length, 0x10);
  const entrySize = PMC_RPM_UID.length + 1 + 12;
  const patchDataLength = 0x10 + entrySize + 8;
  const patchTableOffset = (PMC_OVERLAY_SIZE - patchDataLength) & ~0xf;
  if (codeLength > patchTableOffset) throw new Error(`Bundled PMC code RPM does not fit in the ${hex(PMC_OVERLAY_SIZE)} overlay.`);

  const overlay = new Uint8Array(PMC_OVERLAY_SIZE);
  overlay.set(codeRpmBytes, 0);
  let offset = patchTableOffset;
  writeU32(overlay, offset, 1);
  offset += 4;
  writeU32(overlay, offset, patchTableOffset + 8);
  offset += 4;
  overlay.set(asciiBytes(PMC_RPM_UID), offset);
  offset += PMC_RPM_UID.length;
  overlay[offset++] = 0;
  writeU32(overlay, offset, 0);
  writeU32(overlay, offset + 4, codeRpmBytes.length);
  writeU32(overlay, offset + 8, 0);

  const headerOffset = PMC_OVERLAY_SIZE - 0x10;
  overlay.set(asciiBytes("OVL0"), headerOffset);
  writeU32(overlay, headerOffset + 4, overlayBaseAddress);
  writeU32(overlay, headerOffset + 8, patchTableOffset);
  return overlay;
}

function stageRomPath(project: ProjectState, rom: NintendoDSRom, path: string, bytes: Uint8Array): void {
  const existingId = rom.filenames.idOf(path);
  if (existingId === undefined) addRomFile(project, path, bytes);
  else setRomFileReplacement(project, existingId, bytes);
}

function stagePatchesKeepPath(project: ProjectState, rom: NintendoDSRom): void {
  const bytes = asciiBytes("pokeweb");
  const existingId = rom.filenames.idOf(PMC_PATCHES_KEEP_PATH);
  if (existingId !== undefined) {
    setRomFileReplacement(project, existingId, bytes);
    return;
  }

  if (romFolderHasFiles(rom.filenames, "patches")) {
    delete project.fileSystem?.additions?.[PMC_PATCHES_KEEP_PATH];
    return;
  }

  addRomFile(project, PMC_PATCHES_KEEP_PATH, bytes);
}

export function pruneRedundantPatchesKeepAddition(project: ProjectState, rom: NintendoDSRom): void {
  const additions = project.fileSystem?.additions;
  if (!additions || !(PMC_PATCHES_KEEP_PATH in additions)) return;
  if (rom.filenames.idOf(PMC_PATCHES_KEEP_PATH) !== undefined || romFolderHasFiles(rom.filenames, "patches")) {
    delete additions[PMC_PATCHES_KEEP_PATH];
  }
}

function findRomFolder(root: Folder, path: string): Folder | undefined {
  let folder: Folder | undefined = root;
  for (const part of path.split("/").filter(Boolean)) {
    folder = folder?.folders.find(([name]) => name === part)?.[1];
    if (!folder) return undefined;
  }
  return folder;
}

function romFolderHasFiles(root: Folder, path: string): boolean {
  return (findRomFolder(root, path)?.files.length ?? 0) > 0;
}

function readPmcOverlayId(project: ProjectState, rom: NintendoDSRom): number | undefined {
  return project.codeInjection?.pmc?.overlayId ?? parseOverlayIdBytes(project.fileSystem?.additions?.[PMC_OVERLAY_ID_PATH]) ?? parseOverlayIdBytes(getRomPathBytes(rom, PMC_OVERLAY_ID_PATH)) ?? detectMarkerlessBw2Pmc(rom)?.overlayId;
}

function parseOverlayIdBytes(bytes: Uint8Array | undefined): number | undefined {
  if (!bytes || bytes.length === 0) return undefined;
  const value = Number.parseInt(new TextDecoder().decode(bytes).trim(), 10);
  return Number.isInteger(value) && value >= 0 ? value : undefined;
}

function getRomPathBytes(rom: NintendoDSRom, path: string): Uint8Array | undefined {
  const fileId = rom.filenames.idOf(path);
  return fileId === undefined ? undefined : rom.files[fileId];
}

function fileIdForPathWithAdditions(project: ProjectState, rom: NintendoDSRom, path: string): number {
  const existingId = rom.filenames.idOf(path);
  if (existingId !== undefined) return existingId;
  const inserted = codeInjectionInsertedFiles(project, rom).find((file) => file.path === path);
  if (inserted) return inserted.fileId;
  const additions = Object.keys(project.fileSystem?.additions ?? {}).sort((a, b) => a.localeCompare(b));
  const index = additions.indexOf(path);
  if (index === -1) throw new Error(`ROM addition is missing: ${path}`);
  return rom.files.length + index;
}

function findOverlayEntry(table: Uint8Array, overlayId: number): number | undefined {
  for (let offset = 0; offset + 32 <= table.length; offset += 32) {
    if (readU32(table, offset) === overlayId) return offset;
  }
  return undefined;
}

function maxOverlayEnd(table: Uint8Array, compactPmcId?: number): number {
  let max = 0;
  for (let offset = 0; offset + 32 <= table.length; offset += 32) {
    const address = readU32(table, offset + 4);
    if ((address & 0xfff00000) > 0x02300000 || readU32(table, offset) === compactPmcId) continue;
    const bss = compactPmcId === undefined ? 0 : readU32(table, offset + 12);
    max = Math.max(max, address + readU32(table, offset + 8) + bss);
  }
  return align(max, 16);
}

function appendOverlayEntry(table: Uint8Array): Uint8Array {
  const out = new Uint8Array(table.length + 32);
  out.set(table);
  return out;
}

function overlayPathForId(overlayId: number): string {
  return `overlay/overlay_${String(overlayId).padStart(4, "0")}.bin`;
}

function addDllModuleFromPath(
  path: string,
  seen: Set<string>,
  modules: NonNullable<NonNullable<ProjectState["codeInjection"]>["modules"]>,
): void {
  const match = /^(patches|lib)\/(.+\.dll)$/iu.exec(path);
  if (!match || seen.has(path)) return;
  seen.add(path);
  modules.push({ path, target: match[1].toLowerCase() as CodeInjectionDllTarget, fileName: basename(match[2]) });
}

function addDllModule(
  module: NonNullable<NonNullable<ProjectState["codeInjection"]>["modules"]>[number],
  seen: Set<string>,
  modules: NonNullable<NonNullable<ProjectState["codeInjection"]>["modules"]>,
): void {
  if (seen.has(module.path)) return;
  seen.add(module.path);
  modules.push(module);
}

function detectCodeInjectionDllsFromRom(rom: NintendoDSRom): NonNullable<NonNullable<ProjectState["codeInjection"]>["modules"]> {
  const seen = new Set<string>();
  const modules: NonNullable<NonNullable<ProjectState["codeInjection"]>["modules"]> = [];
  for (const file of listNamedRomFiles(rom.filenames).sort((a, b) => a.path.localeCompare(b.path))) {
    const bytes = rom.files[file.id];
    if (!bytes || readAscii(bytes, 0, 4) !== "DLXF") continue;
    const previousCount = modules.length;
    addDllModuleFromPath(file.path, seen, modules);
    if (modules.length > previousCount) {
      try {
        const rpm = parseRpm(bytes, { allowedMagics: ["DLXF"] });
        modules[previousCount]!.version = stringMeta(rpm, "PMCVersion");
        modules[previousCount]!.gameId = stringMeta(rpm, "PMCGameID");
      } catch {
        // Still list an opaque legacy DLL, but never guess its version.
      }
    }
  }
  return modules;
}

function isWhite2UpgradeDllPath(path: string): boolean {
  const fileName = basename(path).toLowerCase();
  return WHITE2UPGRADE_DLL_FILENAMES.has(fileName) || /^w2u.*\.dll$/iu.test(fileName);
}

function listNamedRomFiles(root: Folder, parent = ""): Array<{ id: number; path: string }> {
  const files = root.files.map((name, index) => ({ id: root.firstId + index, path: parent ? `${parent}/${name}` : name }));
  for (const [name, folder] of root.folders) files.push(...listNamedRomFiles(folder, parent ? `${parent}/${name}` : name));
  return files;
}

function basename(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? path;
}

function stringMeta(rpm: RpmModule, key: string): string | undefined {
  const value = rpm.metadata[key];
  return value === undefined ? undefined : String(value);
}

function asciiBytes(value: string): Uint8Array {
  const out = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i += 1) out[i] = value.charCodeAt(i) & 0xff;
  return out;
}

function hexBytes(value: string): Uint8Array {
  return Uint8Array.from({ length: value.length / 2 }, (_unused, index) => Number.parseInt(value.slice(index * 2, index * 2 + 2), 16));
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

function sanitizeDllFilename(fileName: string): string {
  const baseName = fileName
    .replace(/\\/gu, "/")
    .split("/")
    .filter(Boolean)
    .pop()
    ?.replace(/[^\w .-]/gu, "_")
    .replace(/^\.+/u, "") ?? "";
  const withName = baseName || "Patch.dll";
  return /\.dll$/iu.test(withName) ? withName : `${withName}.dll`;
}

function align(value: number, alignment: number): number {
  return (value + alignment - 1) & ~(alignment - 1);
}

function hex(value: number): string {
  return `0x${value.toString(16)}`;
}
