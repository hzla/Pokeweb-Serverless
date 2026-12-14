import { readU16 } from "../nds/binary";
import { decompressCode } from "../nds/codeCompression";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import itemExpansionManifest from "../assets/codeinjection/itemExpansionManifest.json";
import { recordGenericChange } from "./actionChangelog";
import { addRomFile, clearRomFileReplacement, setRomFileReplacement } from "./fileSystemModel";
import { loadActiveRomBytes } from "./persistence";
import {
  canRemoveStagedCodeInjectionDll,
  codeInjectionRemovalBlocker,
  getPmcInstallStatus,
  installBundledPmc,
  listCodeInjectionDlls,
  readCodeInjectionFile,
  removeOwnedCodeInjectionFiles,
  removeStagedCodeInjectionDll,
  stageCodeInjectionDll,
} from "./pmcModel";
import type { ProjectState } from "./projectStore";
import { battleLogSaveGuard, patchBattleLogGeonet, type BattleLogGuardVersion } from "./battleLogSaveGuard";
import { parseRpm } from "./rpm";

export const BATTLE_LOG_DLL_FILENAME = "White2UpgradeBattleLog.dll";
export const BATTLE_LOG_DLL_PATH = `patches/${BATTLE_LOG_DLL_FILENAME}`;
export const BATTLE_LOG_COUNTER_DLL_FILENAME = "White2UpgradeBattleCounters.dll";
export const BATTLE_LOG_COUNTER_DLL_PATH = `patches/${BATTLE_LOG_COUNTER_DLL_FILENAME}`;
export const BATTLE_LOG_SUMMARY_DLL_FILENAME = "White2UpgradeBattleLogSummary.dll";
export const BATTLE_LOG_SUMMARY_DLL_PATH = `patches/${BATTLE_LOG_SUMMARY_DLL_FILENAME}`;
export const BLACK2_BATTLE_LOG_DLL_FILENAME = "Black2UpgradeBattleLog.dll";
export const BLACK2_BATTLE_LOG_DLL_PATH = `patches/${BLACK2_BATTLE_LOG_DLL_FILENAME}`;
export const BLACK2_BATTLE_LOG_COUNTER_DLL_FILENAME = "Black2UpgradeBattleCounters.dll";
export const BLACK2_BATTLE_LOG_COUNTER_DLL_PATH = `patches/${BLACK2_BATTLE_LOG_COUNTER_DLL_FILENAME}`;
export const BLACK2_BATTLE_LOG_SUMMARY_DLL_FILENAME = "Black2UpgradeBattleLogSummary.dll";
export const BLACK2_BATTLE_LOG_SUMMARY_DLL_PATH = `patches/${BLACK2_BATTLE_LOG_SUMMARY_DLL_FILENAME}`;
export const BLACK1_BATTLE_LOG_DLL_FILENAME = "Black1BattleLog.dll";
export const BLACK1_BATTLE_LOG_DLL_PATH = `patches/${BLACK1_BATTLE_LOG_DLL_FILENAME}`;
export const BLACK1_BATTLE_LOG_COUNTER_DLL_FILENAME = "Black1BattleCounters.dll";
export const BLACK1_BATTLE_LOG_COUNTER_DLL_PATH = `patches/${BLACK1_BATTLE_LOG_COUNTER_DLL_FILENAME}`;
export const BLACK1_BATTLE_LOG_SUMMARY_DLL_FILENAME = "Black1BattleLogSummary.dll";
export const BLACK1_BATTLE_LOG_SUMMARY_DLL_PATH = `patches/${BLACK1_BATTLE_LOG_SUMMARY_DLL_FILENAME}`;
export const WHITE1_BATTLE_LOG_DLL_FILENAME = "White1BattleLog.dll";
export const WHITE1_BATTLE_LOG_DLL_PATH = `patches/${WHITE1_BATTLE_LOG_DLL_FILENAME}`;
export const WHITE1_BATTLE_LOG_COUNTER_DLL_FILENAME = "White1BattleCounters.dll";
export const WHITE1_BATTLE_LOG_COUNTER_DLL_PATH = `patches/${WHITE1_BATTLE_LOG_COUNTER_DLL_FILENAME}`;
export const WHITE1_BATTLE_LOG_SUMMARY_DLL_FILENAME = "White1BattleLogSummary.dll";
export const WHITE1_BATTLE_LOG_SUMMARY_DLL_PATH = `patches/${WHITE1_BATTLE_LOG_SUMMARY_DLL_FILENAME}`;
export const BATTLE_LOG_ANCESTRY_PATH = "battlelog/ancestry.narc";
export const BATTLE_LOG_EVOLUTION_PATH = "a/0/1/9";
export const BATTLE_LOG_CAPACITY = 600;
/** Clears only the log's payload, including on Item Expansion saves. */
export const BATTLE_LOG_RUNTIME_VERSION = 12;

const SPECIES_COUNT = 1024;
const EVOLUTION_SLOT_SIZE = 6;
const EVOLUTION_MEMBER_SIZES = new Set([42, 48]);
const ANCESTRY_VERSION = 1;
const MAX_ANCESTORS = 32;
const LEGACY_BATTLE_LOG_ANCESTRY_PATH = "battle_log_ancestry.narc";
const GEN5_ARM9_RAM_ADDRESS = 0x02004000;

export type SupportedBattleLogVersion = "B" | "W" | "B2" | "W2";

type HookSignature = {
  label: string;
  overlayId: number;
  address: number;
  expectedHex: string;
  disabledHex?: string;
};

type RuntimeFingerprint = {
  length: number;
  fnv1a: number;
};

const BATTLE_LOG_LAYOUTS: Record<SupportedBattleLogVersion, {
  displayName: string;
  idCode: string;
  dllFilename: string;
  dllPath: string;
  dllUrl: URL;
  counterDllFilename: string;
  counterDllPath: string;
  counterDllUrl: URL;
  summaryDllFilename: string;
  summaryDllPath: string;
  summaryDllUrl: URL;
  runtimeVersion: number;
  runtimeFingerprints: {
    battle: RuntimeFingerprint;
    counters: RuntimeFingerprint;
    summary: RuntimeFingerprint;
  };
  hooks: HookSignature[];
}> = {
  W2: {
    displayName: "White 2",
    idCode: "IRDO",
    dllFilename: BATTLE_LOG_DLL_FILENAME,
    dllPath: BATTLE_LOG_DLL_PATH,
    dllUrl: new URL("../assets/codeinjection/White2UpgradeBattleLog.dll", import.meta.url),
    counterDllFilename: BATTLE_LOG_COUNTER_DLL_FILENAME,
    counterDllPath: BATTLE_LOG_COUNTER_DLL_PATH,
    counterDllUrl: new URL("../assets/codeinjection/White2UpgradeBattleCounters.dll", import.meta.url),
    summaryDllFilename: BATTLE_LOG_SUMMARY_DLL_FILENAME,
    summaryDllPath: BATTLE_LOG_SUMMARY_DLL_PATH,
    summaryDllUrl: new URL("../assets/codeinjection/White2UpgradeBattleLogSummary.dll", import.meta.url),
    runtimeVersion: BATTLE_LOG_RUNTIME_VERSION,
    runtimeFingerprints: {
      battle: { length: 2384, fnv1a: 0x0278b0b5 },
      counters: { length: 1648, fnv1a: 0xf7e99c0e },
      summary: { length: 896, fnv1a: 0x45f45047 },
    },
    hooks: [
      { label: "Battle result finalization", overlayId: 167, address: 0x0219ca88, expectedHex: "024a8358072b00d18150704744040000" },
      { label: "Faint detection", overlayId: 167, address: 0x021a8a64, expectedHex: "f8b582b00f1c041c381c12f007f9061c3c482518a85d0028" },
      { label: "Resolved move targets", overlayId: 167, address: 0x021ae36c, expectedHex: "f0b585b0041c039260681f1c02910a9dedf720fd04903869" },
      { label: "Individual PK5 counter RPC", overlayId: 167, address: 0x021bb3a8, expectedHex: "08b50d21fff722ff002801d1012008bd002008bd38b5051c" },
      { label: "Zero-EXP KO move-learning transition", overlayId: 167, address: 0x021b7ed4, expectedHex: "00281ad0" },
      { label: "Shared EXP state assignment", overlayId: 167, address: 0x021b7f0e, expectedHex: "0d202060" },
      { label: "KO move lookup", overlayId: 167, address: 0x021b8144, expectedHex: "65f61ef9" },
      { label: "KO move caller BattleMon stack slot", overlayId: 167, address: 0x021b80ec, expectedHex: "f0b5afb0041c0d1c101cc14e0092" },
      { label: "KO learnset optional archive lookup", overlayId: 0, address: 0x02070cf4, expectedHex: "f0b5ddb017af051c0024081c00a93a1c" },
      { label: "Summary frag value", overlayId: 207, address: 0x021b6f32, expectedHex: "0721002265f63dff0004020c0220009001200190381c0021" },
      { label: "Summary frag formatting", overlayId: 207, address: 0x021b6f48, expectedHex: "002105236df6fcfa4120009001200190112080010290e169" },
    ],
  },
  B2: {
    displayName: "Black 2",
    idCode: "IREO",
    dllFilename: BLACK2_BATTLE_LOG_DLL_FILENAME,
    dllPath: BLACK2_BATTLE_LOG_DLL_PATH,
    dllUrl: new URL("../assets/codeinjection/Black2UpgradeBattleLog.dll", import.meta.url),
    counterDllFilename: BLACK2_BATTLE_LOG_COUNTER_DLL_FILENAME,
    counterDllPath: BLACK2_BATTLE_LOG_COUNTER_DLL_PATH,
    counterDllUrl: new URL("../assets/codeinjection/Black2UpgradeBattleCounters.dll", import.meta.url),
    summaryDllFilename: BLACK2_BATTLE_LOG_SUMMARY_DLL_FILENAME,
    summaryDllPath: BLACK2_BATTLE_LOG_SUMMARY_DLL_PATH,
    summaryDllUrl: new URL("../assets/codeinjection/Black2UpgradeBattleLogSummary.dll", import.meta.url),
    runtimeVersion: BATTLE_LOG_RUNTIME_VERSION,
    runtimeFingerprints: {
      battle: { length: 2496, fnv1a: 0x74de09c6 },
      counters: { length: 1760, fnv1a: 0x398d8ef9 },
      summary: { length: 1008, fnv1a: 0x6d26cc5f },
    },
    hooks: [
      { label: "Battle result finalization", overlayId: 167, address: 0x0219ca48, expectedHex: "024a8358072b00d18150704744040000" },
      { label: "Faint detection", overlayId: 167, address: 0x021a8a24, expectedHex: "f8b582b00f1c041c381c12f007f9061c3c482518a85d0028" },
      { label: "Resolved move targets", overlayId: 167, address: 0x021ae32c, expectedHex: "f0b585b0041c039260681f1c02910a9dedf720fd04903869" },
      { label: "Individual PK5 counter RPC", overlayId: 167, address: 0x021bb368, expectedHex: "08b50d21fff722ff002801d1012008bd002008bd38b5051c" },
      { label: "Zero-EXP KO move-learning transition", overlayId: 167, address: 0x021b7e94, expectedHex: "00281ad0" },
      { label: "Shared EXP state assignment", overlayId: 167, address: 0x021b7ece, expectedHex: "0d202060" },
      { label: "KO move lookup", overlayId: 167, address: 0x021b8104, expectedHex: "65f628f9" },
      { label: "KO move caller BattleMon stack slot", overlayId: 167, address: 0x021b80ac, expectedHex: "f0b5afb0041c0d1c101cc14e0092" },
      { label: "KO learnset optional archive lookup", overlayId: 0, address: 0x02070cc8, expectedHex: "f0b5ddb017af051c0024081c00a93a1c" },
      { label: "Summary frag value", overlayId: 207, address: 0x021b6ef2, expectedHex: "0721002265f647ff0004020c0220009001200190381c0021" },
      { label: "Summary frag formatting", overlayId: 207, address: 0x021b6f08, expectedHex: "002105236df606fb4120009001200190112080010290e169" },
    ],
  },
  W: {
    displayName: "White",
    idCode: "IRAO",
    dllFilename: WHITE1_BATTLE_LOG_DLL_FILENAME,
    dllPath: WHITE1_BATTLE_LOG_DLL_PATH,
    dllUrl: new URL("../assets/codeinjection/White1BattleLog.dll", import.meta.url),
    counterDllFilename: WHITE1_BATTLE_LOG_COUNTER_DLL_FILENAME,
    counterDllPath: WHITE1_BATTLE_LOG_COUNTER_DLL_PATH,
    counterDllUrl: new URL("../assets/codeinjection/White1BattleCounters.dll", import.meta.url),
    summaryDllFilename: WHITE1_BATTLE_LOG_SUMMARY_DLL_FILENAME,
    summaryDllPath: WHITE1_BATTLE_LOG_SUMMARY_DLL_PATH,
    summaryDllUrl: new URL("../assets/codeinjection/White1BattleLogSummary.dll", import.meta.url),
    runtimeVersion: 9,
    runtimeFingerprints: {
      battle: { length: 2448, fnv1a: 0x432e2021 },
      counters: { length: 1856, fnv1a: 0xeae971a0 },
      summary: { length: 912, fnv1a: 0xfbf182f8 },
    },
    hooks: [
      { label: "Battle result finalization", overlayId: 93, address: 0x021b918c, expectedHex: "024a8358072b00d18150704744040000" },
      { label: "Faint detection", overlayId: 93, address: 0x021c4f84, expectedHex: "f8b582b00f1c041c381c10f067fa061c3c482518a85d0028" },
      { label: "Resolved move targets", overlayId: 93, address: 0x021ca814, expectedHex: "f0b585b0041c039260681f1c02910a9dedf7c0fe04903869" },
      { label: "Individual PK5 counter RPC", overlayId: 93, address: 0x021d5b88, expectedHex: "08b50d21fff722ff002801d1012008bd002008bd38b5051c" },
      { label: "Zero-EXP KO learning", overlayId: 93, address: 0x021d2abc, expectedHex: "002819d0714a0390301c03a903f086ff" },
      { label: "Native KO move learning", overlayId: 93, address: 0x021d2d20, expectedHex: "45f610fb30803288002a02d12bb00120" },
      { label: "Summary frag value", overlayId: 131, address: 0x021d80ea, expectedHex: "072100223ff6d9fe0004020c0220009001200190" },
      { label: "Summary frag formatting", overlayId: 131, address: 0x021d8100, expectedHex: "0021052346f65cff412000900120019011208001" },
    ],
  },
  B: {
    displayName: "Black",
    idCode: "IRBO",
    dllFilename: BLACK1_BATTLE_LOG_DLL_FILENAME,
    dllPath: BLACK1_BATTLE_LOG_DLL_PATH,
    dllUrl: new URL("../assets/codeinjection/Black1BattleLog.dll", import.meta.url),
    counterDllFilename: BLACK1_BATTLE_LOG_COUNTER_DLL_FILENAME,
    counterDllPath: BLACK1_BATTLE_LOG_COUNTER_DLL_PATH,
    counterDllUrl: new URL("../assets/codeinjection/Black1BattleCounters.dll", import.meta.url),
    summaryDllFilename: BLACK1_BATTLE_LOG_SUMMARY_DLL_FILENAME,
    summaryDllPath: BLACK1_BATTLE_LOG_SUMMARY_DLL_PATH,
    summaryDllUrl: new URL("../assets/codeinjection/Black1BattleLogSummary.dll", import.meta.url),
    runtimeVersion: 9,
    runtimeFingerprints: {
      battle: { length: 2448, fnv1a: 0x7772c544 },
      counters: { length: 1856, fnv1a: 0xe4220e12 },
      summary: { length: 912, fnv1a: 0xaf538970 },
    },
    hooks: [
      { label: "Battle result finalization", overlayId: 93, address: 0x021b916c, expectedHex: "024a8358072b00d18150704744040000" },
      { label: "Faint detection", overlayId: 93, address: 0x021c4f64, expectedHex: "f8b582b00f1c041c381c10f067fa061c3c482518a85d0028" },
      { label: "Resolved move targets", overlayId: 93, address: 0x021ca7f4, expectedHex: "f0b585b0041c039260681f1c02910a9dedf7c0fe" },
      { label: "Individual PK5 counter RPC", overlayId: 93, address: 0x021d5b68, expectedHex: "08b50d21fff722ff002801d1012008bd002008bd38b5051c" },
      { label: "Zero-EXP KO learning", overlayId: 93, address: 0x021d2a9c, expectedHex: "002819d0714a0390301c03a903f086ff" },
      { label: "Native KO move learning", overlayId: 93, address: 0x021d2d00, expectedHex: "45f612fb30803288002a02d12bb00120" },
      { label: "Summary frag value", overlayId: 131, address: 0x021d80ca, expectedHex: "072100223ff6dbfe0004020c0220009001200190" },
      { label: "Summary frag formatting", overlayId: 131, address: 0x021d80e0, expectedHex: "0021052346f65eff412000900120019011208001" },
    ],
  },
};

function battleLogLayout(version: string) {
  return version === "B" || version === "W" || version === "B2" || version === "W2" ? BATTLE_LOG_LAYOUTS[version] : undefined;
}

export function battleLogDisplayName(version: string): string | undefined {
  return battleLogLayout(version)?.displayName;
}

export type BattleLogCompatibilityCheck = {
  label: string;
  overlayId: number;
  address: number;
  matched: boolean;
  message: string;
};

export type BattleLogCompatibilityReport = {
  supported: boolean;
  compatible: boolean;
  checked: boolean;
  passed: number;
  checks: BattleLogCompatibilityCheck[];
  message: string;
};

export type BattleLogInstallStatus = BattleLogCompatibilityReport & {
  installed: boolean;
  upToDate: boolean;
  updateAvailable: boolean;
  runtimeVersion?: number;
  bundledRuntimeVersion: number;
  pmcInstalled: boolean;
  dllInstalled: boolean;
  counterDllInstalled: boolean;
  summaryDllInstalled: boolean;
  ancestryInstalled: boolean;
  saveGuardInstalled: boolean;
};

export type BattleLogInstallResult = {
  dllPath: string;
  counterDllPath: string;
  summaryDllPath: string;
  ancestryPath: string;
  ancestryBytes: number;
  evolutionMembers: number;
};

export function canUninstallBattleLog(project: ProjectState): boolean {
  const layout = battleLogLayout(project.session.baseVersion);
  return Boolean(layout
    && !hasMenuEvolutionCompanion(project)
    && canRemoveStagedCodeInjectionDll(project, layout.dllPath)
    && canRemoveStagedCodeInjectionDll(project, layout.counterDllPath)
    && canRemoveStagedCodeInjectionDll(project, layout.summaryDllPath)
    && (hasItemExpansionSaveRuntime(project) || canReleaseBattleLogSaveGuard(project)));
}

export function hasTrainerBattleLogRuntime(project: ProjectState): boolean {
  const layout = battleLogLayout(project.session.baseVersion);
  return Boolean(layout && hasRuntime(project, layout.dllPath));
}

export function hasBattleCountersRuntime(project: ProjectState, rom: NintendoDSRom): boolean {
  const layout = battleLogLayout(project.session.baseVersion);
  return Boolean(layout && readCodeInjectionFile(project, rom, layout.counterDllPath)?.length);
}

function hasItemExpansionSaveRuntime(project: ProjectState): boolean {
  const version = project.session.baseVersion;
  if (version !== "B" && version !== "W" && version !== "B2" && version !== "W2") return false;
  return hasRuntime(project, `patches/${itemExpansionManifest.games[version].dlls.core.fileName}`);
}

function hasRuntime(project: ProjectState, path: string): boolean {
  const bytes = effectiveRomPathBytes(project, path);
  return bytes ? bytes.length > 0 : !project.originalRomBytes
    && listCodeInjectionDlls(project).some(module => module.path.toLowerCase() === path.toLowerCase());
}

export function itemExpansionBattleLogConflict(project: ProjectState, rom?: NintendoDSRom): string | undefined {
  const layout = battleLogLayout(project.session.baseVersion);
  if (!layout) return;
  const bytes = effectiveRomPathBytes(project, layout.dllPath, rom);
  if (bytes?.length && !matchesRuntimeFingerprint(bytes, layout.runtimeFingerprints.battle)) {
    return "Update Trainer Battle Log before using it with Item Expansion.";
  }
}

/** Verify the effective binaries, including older combinations imported from a ROM. */
export function protectExpandedItemSaveOnExport(project: ProjectState, rom: NintendoDSRom): void {
  const version = project.session.baseVersion as SupportedBattleLogVersion;
  if (!battleLogLayout(version)) return;
  const core = readCodeInjectionFile(project, rom, `patches/${itemExpansionManifest.games[version].dlls.core.fileName}`);
  if (!core?.length) return;
  const conflict = itemExpansionBattleLogConflict(project, rom);
  if (conflict) throw new Error(conflict);
  const guard = readCodeInjectionFile(project, rom, battleLogSaveGuard(version).path);
  if (!guard || !matchesRuntimeFingerprint(guard, guardFingerprint(version))) {
    throw new Error("Update Item Expansion to restore its save guard before exporting.");
  }
  disableRetailWifiSaveWrites(project, rom, version);
}

export function getBattleLogInstallStatus(project: ProjectState): BattleLogInstallStatus {
  const compatibility = detectBattleLogCompatibility(project);
  const modules = listCodeInjectionDlls(project);
  const layout = battleLogLayout(project.session.baseVersion);
  const dllInstalled = Boolean(layout && modules.some((module) => module.path.toLowerCase() === layout.dllPath.toLowerCase()));
  const counterDllInstalled = Boolean(layout && modules.some((module) => module.path.toLowerCase() === layout.counterDllPath.toLowerCase()));
  const summaryDllInstalled = Boolean(layout && modules.some((module) => module.path.toLowerCase() === layout.summaryDllPath.toLowerCase()));
  const ancestryInstalled = project.codeInjection?.battleLog?.ancestryPath === BATTLE_LOG_ANCESTRY_PATH
    || hasRomPath(project, BATTLE_LOG_ANCESTRY_PATH);
  const saveGuardInstalled = Boolean(layout && isWifiListSyncDisabled(project, project.session.baseVersion as SupportedBattleLogVersion)
    && isGeonetDisabled(project) && isCurrentSaveGuard(project));
  // Legacy installs must offer Update even when they lack one or all guards.
  const installed = dllInstalled && counterDllInstalled && summaryDllInstalled && ancestryInstalled;
  const runtimeVersion = project.codeInjection?.battleLog?.runtimeVersion;
  const upToDate = Boolean(installed && saveGuardInstalled && layout && isCurrentBattleLogRuntime(project, layout));
  const updateAvailable = (dllInstalled || counterDllInstalled || summaryDllInstalled) && !upToDate;
  return {
    ...compatibility,
    message: updateAvailable
      ? `${compatibility.message} An older, incomplete, or unrecognized battle-log installation can be updated in place.`
      : compatibility.message,
    installed,
    upToDate,
    updateAvailable,
    runtimeVersion: upToDate && layout ? Math.max(runtimeVersion ?? 0, layout.runtimeVersion) : runtimeVersion,
    bundledRuntimeVersion: layout?.runtimeVersion ?? BATTLE_LOG_RUNTIME_VERSION,
    pmcInstalled: getPmcInstallStatus(project).installed,
    dllInstalled,
    counterDllInstalled,
    summaryDllInstalled,
    ancestryInstalled,
    saveGuardInstalled,
  };
}

/** Retain verified import metadata when autosave releases the source ROM. */
export function hydrateBattleLogInstallMetadata(project: ProjectState, rom: NintendoDSRom): void {
  const layout = battleLogLayout(project.session.baseVersion);
  if (!layout) return;
  const paths = [layout.dllPath, layout.counterDllPath, layout.summaryDllPath, BATTLE_LOG_ANCESTRY_PATH];
  if (!paths.every((path) => rom.filenames.idOf(path) !== undefined)) return;
  const sourceProject = { ...project, originalRomBytes: rom.data };
  const current = isCurrentBattleLogRuntime(sourceProject, layout);
  project.codeInjection ??= {};
  project.codeInjection.battleLog = {
    ...project.codeInjection.battleLog,
    ancestryPath: BATTLE_LOG_ANCESTRY_PATH,
    runtimeVersion: current ? Math.max(project.codeInjection.battleLog?.runtimeVersion ?? 0, layout.runtimeVersion) : undefined,
    saveGuardVersion: isCurrentSaveGuard(sourceProject) ? 1 : undefined,
  };
}

export function detectBattleLogCompatibility(
  project: ProjectState,
  romBytes: Uint8Array | undefined = project.originalRomBytes,
): BattleLogCompatibilityReport {
  const layout = battleLogLayout(project.session.baseVersion);
  if ((project.session.baseRom !== "BW" && project.session.baseRom !== "BW2") || !layout) {
    return {
      supported: false,
      compatible: false,
      checked: false,
      passed: 0,
      checks: [],
      message: "The battle log supports US Black, White, Black 2, and White 2.",
    };
  }
  if (!romBytes) {
    return {
      supported: true,
      compatible: true,
      checked: false,
      passed: 0,
      checks: [],
      message: `${layout.displayName} detected; hook bytes will be checked during installation.`,
    };
  }

  let rom: NintendoDSRom;
  try {
    rom = new NintendoDSRom(romBytes, { fileData: "view" });
  } catch {
    return {
      supported: true,
      compatible: false,
      checked: true,
      passed: 0,
      checks: [],
      message: "The source ROM could not be parsed for battle-log compatibility.",
    };
  }
  if (rom.idCode !== layout.idCode || (project.session.baseRom === "BW" && rom.data[0x1e] !== 0)) {
    return {
      supported: false,
      compatible: false,
      checked: true,
      passed: 0,
      checks: [],
      message: `Expected US ${layout.displayName} (${layout.idCode})${project.session.baseRom === "BW" ? " revision 0" : ""}, but the source ROM is ${rom.idCode || "unknown"} revision ${rom.data[0x1e]}.`,
    };
  }

  let overlays: Map<number, { data: Uint8Array; ramAddress: number }>;
  try {
    overlays = rom.loadArm9Overlays([...new Set(layout.hooks.filter((hook) => hook.overlayId !== 0).map((hook) => hook.overlayId))]);
  } catch {
    overlays = new Map();
  }
  const guard = battleLogSaveGuard(project.session.baseVersion as BattleLogGuardVersion);
  const signatures: HookSignature[] = [guard.shadow, ...layout.hooks, ...guard.hooks, ...guard.imports, guard.daily];
  const checks = signatures.map((signature) => {
    const original = signature.overlayId === 0 ? undefined : overlays.get(signature.overlayId);
    const data = signature.overlayId === 0
      ? (project.arm9.length > 0 ? project.arm9 : decompressCode(rom.arm9))
      : project.overlays[signature.overlayId] ?? original?.data;
    const offset = signature.overlayId === 0
      ? signature.address - rom.arm9RamAddress
      : original ? signature.address - original.ramAddress : -1;
    const expected = hexToBytes(signature.expectedHex);
    const actual = data && offset >= 0 && offset + expected.length <= data.length
      ? data.subarray(offset, offset + expected.length)
      : undefined;
    const disabled = signature.disabledHex ? hexToBytes(signature.disabledHex) : undefined;
    const matched = Boolean(actual && (bytesEqual(actual, expected) || Boolean(disabled && bytesEqual(actual, disabled))));
    return {
      label: signature.label,
      overlayId: signature.overlayId,
      address: signature.address,
      matched,
      message: matched
        ? `${signature.overlayId === 0 ? "ARM9" : `Overlay ${signature.overlayId}`} matches at ${hexAddress(signature.address)}.`
        : `${signature.overlayId === 0 ? "ARM9" : `Overlay ${signature.overlayId}`} differs or is missing at ${hexAddress(signature.address)}.`,
    };
  });
  // Runtime DLL hooks are not reflected in the ROM's clean ARM9 bytes. Reject
  // another auto-loaded patch claiming an isolation entry (including a getter
  // import that was replaced in a ROM hack), rather than depending on load order.
  const auditProject = project.originalRomBytes === romBytes ? project : { ...project, originalRomBytes: romBytes };
  const counterHooks = project.session.baseRom === "BW"
    ? layout.hooks.filter(region => region.label === "Zero-EXP KO learning" || region.label === "Native KO move learning")
      .map(region => ({ ...region, expectedHex: region.expectedHex.slice(0, 8) }))
    : [];
  const auditRegions = [...guard.hooks, ...guard.imports, guard.daily, ...counterHooks];
  for (const module of listCodeInjectionDlls(auditProject)) {
    if (!/^patches\/[^/]+$/iu.test(module.path) || module.path.toLowerCase() === guard.path.toLowerCase()) continue;
    const bytes = effectiveRomPathBytes(auditProject, module.path);
    if (!bytes) continue;
    const ownsCounterHooks = module.path.toLowerCase() === layout.counterDllPath.toLowerCase()
      && matchesRuntimeFingerprint(bytes, layout.runtimeFingerprints.counters);
    try {
      const rpm = parseRpm(bytes, { allowedMagics: ["DLXF"] });
      for (const relocation of rpm.relocations) {
        const start = relocation.target.address & ~1;
        const size = relocation.target.type === "FULL_COPY"
          ? rpm.symbols[relocation.sourceSymbolIndex]?.size ?? 0
          : relocation.target.type.endsWith("LINK") ? 4 : 8;
        for (const region of auditRegions) {
          if (relocation.target.module !== (region.overlayId === 0 ? "ARM9" : String(region.overlayId))) continue;
          if (ownsCounterHooks && counterHooks.includes(region)) continue;
          if (start >= region.address + region.expectedHex.length / 2 || start + size <= region.address) continue;
          checks.push({label: region.label, overlayId: region.overlayId, address: start, matched: false,
            message: `${module.path} also patches ${region.label}; resolve the hook conflict before installing the battle log.`});
        }
      }
    } catch {
      checks.push({label: "Save ownership conflict audit", overlayId: 0, address: 0, matched: false,
        message: `Cannot inspect ${module.path} for conflicting save hooks.`});
    }
  }
  const passed = checks.filter((check) => check.matched).length;
  const compatible = passed === checks.length;
  return {
    supported: true,
    compatible,
    checked: true,
    passed,
    checks,
    message: compatible
      ? `All ${checks.length} battle-log hook regions match the US ${layout.displayName} layout.`
      : `Battle-log compatibility failed (${passed}/${checks.length} hook regions matched).`,
  };
}

export async function installBattleLog(project: ProjectState): Promise<BattleLogInstallResult> {
  const staged: ProjectState = { ...project, arm9: project.arm9.slice(),
    overlays: Object.fromEntries(Object.entries(project.overlays).map(([id, bytes]) => [id, bytes?.slice()])),
    narcs: structuredClone(project.narcs), texts: structuredClone(project.texts),
    fileSystem: structuredClone(project.fileSystem), codeInjection: structuredClone(project.codeInjection),
    patches: structuredClone(project.patches), actionChangelog: structuredClone(project.actionChangelog) };
  const result = await installBattleLogStaged(staged);
  Object.assign(project, { arm9: staged.arm9, arm9Dirty: staged.arm9Dirty, overlays: staged.overlays,
    narcs: staged.narcs, texts: staged.texts, fileSystem: staged.fileSystem, codeInjection: staged.codeInjection,
    patches: staged.patches, actionChangelog: staged.actionChangelog });
  return result;
}

async function installBattleLogStaged(project: ProjectState): Promise<BattleLogInstallResult> {
  const layout = battleLogLayout(project.session.baseVersion);
  if ((project.session.baseRom !== "BW" && project.session.baseRom !== "BW2") || !layout) {
    throw new Error("The battle log supports US Black, White, Black 2, and White 2.");
  }
  const romBytes = project.originalRomBytes ?? (await loadActiveRomBytes());
  if (!romBytes) throw new Error("Reload the ROM before installing the battle log.");

  const compatibility = detectBattleLogCompatibility(project, romBytes);
  if (!compatibility.compatible) throw new Error(compatibility.message);
  const rom = new NintendoDSRom(romBytes);
  // An existing combination can update its logger first, including older
  // projects where the Item Expansion check requires that update.
  if (!hasBattleCountersRuntime(project, rom)) {
    const { trainingItemsCounterConflict } = await import("./trainingItemsModel");
    const conflict = trainingItemsCounterConflict(project, rom);
    if (conflict) throw new Error(conflict);
  }

  const guard = battleLogSaveGuard(project.session.baseVersion as BattleLogGuardVersion);
  // Fetch/validate everything before staging or editing ARM9. A failed asset
  // request must not leave the project with only half of its protections.
  const responses = await Promise.all([layout.dllUrl, layout.counterDllUrl, layout.summaryDllUrl, guard.url].map((url) => fetch(url)));
  if (responses.some((response) => !response.ok)) throw new Error("Could not load all bundled battle-log runtime DLLs.");
  const [battleBytes, counterBytes, summaryBytes, guardBytes] = await Promise.all(responses.map(async (response) => new Uint8Array(await response.arrayBuffer())));
  if (!matchesRuntimeFingerprint(battleBytes!, layout.runtimeFingerprints.battle)
    || !matchesRuntimeFingerprint(counterBytes!, layout.runtimeFingerprints.counters)
    || !matchesRuntimeFingerprint(summaryBytes!, layout.runtimeFingerprints.summary)) {
    throw new Error("Bundled battle-log runtime is invalid; reload Pokeweb before installing.");
  }
  if (!matchesRuntimeFingerprint(guardBytes!, guardFingerprint(project.session.baseVersion as BattleLogGuardVersion))) {
    throw new Error("Bundled battle-log save guard is invalid; reload Pokeweb before installing.");
  }
  const evolutionMembers = currentEvolutionMembers(project, rom);
  const ancestryBytes = buildBattleLogAncestryNarc(evolutionMembers);
  const pmcStatus = getPmcInstallStatus(project);
  // Refresh BW1's bundled PMC even when an earlier browser session already
  // staged overlay 237. The initial BW1 release omitted GFLAppInit from its
  // bootstrap, and merely reinstalling the battle-log DLLs would otherwise
  // leave that broken overlay in the persistent project.
  if (project.session.baseRom === "BW" || !pmcStatus.installed) await installBundledPmc(project);
  stageBattleLogSaveGuard(project, rom, guardBytes!);
  stageCodeInjectionDll(project, layout.dllFilename, battleBytes!, "patches", romBytes);
  stageCodeInjectionDll(project, layout.counterDllFilename, counterBytes!, "patches", romBytes);
  stageCodeInjectionDll(project, layout.summaryDllFilename, summaryBytes!, "patches", romBytes);
  // Older installer builds staged this at the NitroFS root. A root file must
  // be inserted before the root's subdirectories, which shifts existing file
  // IDs and breaks consumers that cached the original IDs. Remove an
  // unexported legacy addition before staging the append-only directory path.
  if (project.fileSystem?.additions) delete project.fileSystem.additions[LEGACY_BATTLE_LOG_ANCESTRY_PATH];
  const ancestryFileId = rom.filenames.idOf(BATTLE_LOG_ANCESTRY_PATH);
  stageRomPath(project, rom, BATTLE_LOG_ANCESTRY_PATH, ancestryBytes);
  project.codeInjection ??= {};
  project.codeInjection.battleLog = {
    ancestryPath: BATTLE_LOG_ANCESTRY_PATH,
    ancestryFileId,
    runtimeVersion: layout.runtimeVersion,
    saveGuardVersion: 1,
  };

  recordGenericChange(
    project,
    "code_injection",
    `Battle-log runtime v${layout.runtimeVersion} staged with immediate KO-counter commits for companion KO moves, direct-damage-first KO attribution, AI-partner KO attribution, split safe-byte PK5 counters, ${evolutionMembers.length} evolution mappings, a ${BATTLE_LOG_CAPACITY}-record capacity, isolated Wi-Fi save blocks 29–31, and the daily Geonet rewrite disabled. Existing damaged records are not repaired.`,
    "Battle Log",
    { key: "code-injection:battle-log" },
  );
  return {
    dllPath: layout.dllPath,
    counterDllPath: layout.counterDllPath,
    summaryDllPath: layout.summaryDllPath,
    ancestryPath: BATTLE_LOG_ANCESTRY_PATH,
    ancestryBytes: ancestryBytes.length,
    evolutionMembers: evolutionMembers.length,
  };
}

export function uninstallBattleLog(project: ProjectState): void {
  const layout = battleLogLayout(project.session.baseVersion);
  if ((project.session.baseRom !== "BW" && project.session.baseRom !== "BW2") || !layout) {
    throw new Error("The battle log supports US Black, White, Black 2, and White 2.");
  }
  if (hasMenuEvolutionCompanion(project)) {
    throw new Error("Uninstall Enhanced Party Menu and Battle Log Integration before uninstalling its required battle-counter DLL.");
  }
  if (!canUninstallBattleLog(project)) {
    throw new Error("Battle-log DLLs already built into the loaded ROM cannot be removed by this editor yet.");
  }

  const keepGuard = hasItemExpansionSaveRuntime(project);
  if (!keepGuard) releaseBattleLogSaveGuard(project);
  removeStagedCodeInjectionDll(project, layout.dllPath);
  removeStagedCodeInjectionDll(project, layout.counterDllPath);
  removeStagedCodeInjectionDll(project, layout.summaryDllPath);

  const ancestry = project.codeInjection?.battleLog;
  if (ancestry?.ancestryFileId !== undefined) clearRomFileReplacement(project, ancestry.ancestryFileId);
  else if (project.fileSystem?.additions) delete project.fileSystem.additions[BATTLE_LOG_ANCESTRY_PATH];
  if (project.codeInjection) delete project.codeInjection.battleLog;

  recordGenericChange(
    project,
    "code_injection",
    keepGuard
      ? "Battle Log removed. Item Expansion retains the Wi-Fi and Pal Pad save guard."
      : "Battle Log removed and retail Geonet and Pal Pad save handling restored.",
    "Battle Log",
    { key: "code-injection:battle-log" },
  );
}

function hasMenuEvolutionCompanion(project: ProjectState): boolean {
  return listCodeInjectionDlls(project).some((module) => {
    const path = module.path.toLowerCase();
    return /^patches\/menuevolution(?:b|w|b2|w2)\.dll$/u.test(path);
  });
}

export function stageBattleLogSaveGuard(project: ProjectState, rom: NintendoDSRom, bytes: Uint8Array): void {
  const version = project.session.baseVersion as SupportedBattleLogVersion;
  if (!matchesRuntimeFingerprint(bytes, guardFingerprint(version))) {
    throw new Error("The bundled save guard is invalid. Reload Pokeweb before installing.");
  }
  const guard = battleLogSaveGuard(version);
  disableRetailWifiSaveWrites(project, rom, version);
  const installed = readCodeInjectionFile(project, rom, guard.path);
  if (!installed || !matchesRuntimeFingerprint(installed, guardFingerprint(version))) {
    stageCodeInjectionDll(project, guard.filename, bytes, "patches", rom.data);
  }
}

export function canReleaseBattleLogSaveGuard(project: ProjectState): boolean {
  const version = project.session.baseVersion as SupportedBattleLogVersion;
  const path = battleLogSaveGuard(version).path;
  const rom = project.originalRomBytes ? new NintendoDSRom(project.originalRomBytes, { fileData: "view" }) : undefined;
  const bytes = readCodeInjectionFile(project, rom, path);
  if (!bytes) return !listCodeInjectionDlls(project).some(module => module.path.toLowerCase() === path.toLowerCase());
  if (canRemoveStagedCodeInjectionDll(project, path)) return true;
  return matchesRuntimeFingerprint(bytes, guardFingerprint(version)) && !codeInjectionRemovalBlocker(project, rom, [path]);
}

export function releaseBattleLogSaveGuard(project: ProjectState): void {
  if (!canReleaseBattleLogSaveGuard(project)) throw new Error("The installed save guard could not be verified for removal.");
  const version = project.session.baseVersion as SupportedBattleLogVersion;
  const rom = project.originalRomBytes ? new NintendoDSRom(project.originalRomBytes, { fileData: "view" }) : undefined;
  const path = battleLogSaveGuard(version).path;
  const base = rom?.arm9RamAddress ?? GEN5_ARM9_RAM_ADDRESS;
  const original = project.arm9.length || !rom ? project.arm9 : decompressCode(rom.arm9);
  let arm9 = restoreBattleLogWifiListSync(original, base, version);
  if (isGeonetDisabled(project)) arm9 = patchBattleLogGeonet(arm9, base, version, true);
  if (canRemoveStagedCodeInjectionDll(project, path)) removeStagedCodeInjectionDll(project, path);
  else if (readCodeInjectionFile(project, rom, path)) removeOwnedCodeInjectionFiles(project, [path], rom);
  project.arm9 = arm9;
  project.arm9Dirty = true;
}

function disableRetailWifiSaveWrites(project: ProjectState, rom: NintendoDSRom, version: SupportedBattleLogVersion): void {
  const arm9 = project.arm9.length > 0 ? project.arm9 : decompressCode(rom.arm9);
  const withoutShadow = patchBattleLogWifiListSync(arm9, rom.arm9RamAddress, version);
  const guarded = patchBattleLogGeonet(withoutShadow, rom.arm9RamAddress, version);
  if (bytesEqual(arm9, guarded)) return;
  project.arm9 = guarded;
  project.arm9Dirty = true;
}

function isWifiListSyncDisabled(project: ProjectState, version: SupportedBattleLogVersion): boolean {
  let arm9 = project.arm9;
  let arm9RamAddress = GEN5_ARM9_RAM_ADDRESS;
  try {
    if (project.originalRomBytes) {
      const rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
      arm9RamAddress = rom.arm9RamAddress;
      if (arm9.length === 0) arm9 = decompressCode(rom.arm9);
    }
    if (arm9.length === 0) return false;
    const shadow = battleLogSaveGuard(version).shadow;
    const offset = shadow.address - arm9RamAddress;
    const disabled = hexToBytes(shadow.disabledHex);
    return offset >= 0
      && offset + disabled.length <= arm9.length
      && bytesEqual(arm9.subarray(offset, offset + disabled.length), disabled);
  } catch {
    return false;
  }
}

export function patchBattleLogWifiListSync(
  arm9: Uint8Array,
  arm9RamAddress: number,
  version: SupportedBattleLogVersion = "W2",
): Uint8Array {
  const output = arm9.slice();
  const layout = BATTLE_LOG_LAYOUTS[version];
  const shadow = battleLogSaveGuard(version).shadow;
  const offset = shadow.address - arm9RamAddress;
  const original = hexToBytes(shadow.expectedHex);
  const disabled = hexToBytes(shadow.disabledHex);
  if (offset < 0 || offset + original.length > output.length) {
    throw new Error(`The ${layout.displayName} Wi-Fi List copy routine is outside ARM9.`);
  }
  const current = output.subarray(offset, offset + original.length);
  if (!bytesEqual(current, original) && !bytesEqual(current, disabled)) {
    throw new Error(`The ${layout.displayName} Wi-Fi List copy routine changed after compatibility checking.`);
  }

  // `bx lr` retires the incompatible Pal Pad/Wi-Fi List shadow copy. The
  // remainder of the original routine is intentionally left untouched.
  output[offset] = 0x70;
  output[offset + 1] = 0x47;
  return output;
}

export function restoreBattleLogWifiListSync(
  arm9: Uint8Array,
  arm9RamAddress: number,
  version: SupportedBattleLogVersion = "W2",
): Uint8Array {
  const output = arm9.slice();
  const layout = BATTLE_LOG_LAYOUTS[version];
  const shadow = battleLogSaveGuard(version).shadow;
  const offset = shadow.address - arm9RamAddress;
  const original = hexToBytes(shadow.expectedHex);
  const disabled = hexToBytes(shadow.disabledHex);
  if (offset < 0 || offset + original.length > output.length) {
    throw new Error(`The ${layout.displayName} Wi-Fi List copy routine is outside ARM9.`);
  }
  const current = output.subarray(offset, offset + original.length);
  if (!bytesEqual(current, original) && !bytesEqual(current, disabled)) {
    throw new Error(`The ${layout.displayName} Wi-Fi List copy routine changed after battle-log installation.`);
  }
  output.set(original, offset);
  return output;
}

export function buildBattleLogAncestryNarc(evolutionMembers: Uint8Array[]): Uint8Array {
  validateEvolutionMembers(evolutionMembers);
  const parents = Array.from({ length: SPECIES_COUNT }, () => new Set<number>());
  evolutionMembers.slice(0, SPECIES_COUNT).forEach((member, source) => {
    for (let offset = 0; offset < member.length; offset += EVOLUTION_SLOT_SIZE) {
      const method = readU16(member, offset);
      const target = readU16(member, offset + 4);
      if (method !== 0 && target !== 0 && target < SPECIES_COUNT) parents[target]!.add(source);
    }
  });

  const ancestry = (species: number): number[] => {
    const family = new Set<number>([species]);
    const pending = [species];
    while (pending.length > 0) {
      const current = pending.pop()!;
      for (const parent of [...parents[current]!].sort((left, right) => right - left)) {
        if (family.has(parent)) continue;
        family.add(parent);
        pending.push(parent);
      }
    }
    const result = [...family].sort((left, right) => left - right);
    if (result.length > MAX_ANCESTORS) {
      throw new Error(`Species ${species} has ${result.length} ancestors; the battle-log limit is ${MAX_ANCESTORS}.`);
    }
    return result;
  };

  const narc = new NARC();
  narc.files = Array.from({ length: SPECIES_COUNT }, (_value, species) => {
    const family = ancestry(species);
    const member = new Uint8Array(2 + family.length * 2);
    member[0] = ANCESTRY_VERSION;
    member[1] = family.length;
    family.forEach((ancestor, index) => {
      member[2 + index * 2] = ancestor & 0xff;
      member[3 + index * 2] = ancestor >>> 8;
    });
    return member;
  });
  const bytes = narc.save();
  const reparsed = new NARC(bytes);
  if (reparsed.files.length !== SPECIES_COUNT) throw new Error("Generated battle-log ancestry NARC failed validation.");
  return bytes;
}

function validateEvolutionMembers(members: Uint8Array[]): void {
  if (members.length === 0) throw new Error("The evolution NARC has no members.");
  const memberSize = members[0]!.length;
  if (!EVOLUTION_MEMBER_SIZES.has(memberSize)) {
    throw new Error(`Evolution member 0 is ${memberSize} bytes; expected 42 or 48.`);
  }
  members.forEach((member, index) => {
    // A sparse member contributes no evolution edges but still occupies its species index.
    if (member.length !== 0 && member.length !== memberSize) {
      throw new Error(`Evolution member ${index} is ${member.length} bytes; expected ${memberSize}.`);
    }
  });
}

function currentEvolutionMembers(project: ProjectState, rom: NintendoDSRom): Uint8Array[] {
  const store = project.narcs.evolutions;
  if (store) return store.rawFiles;
  const fileId = rom.filenames.idOf(BATTLE_LOG_EVOLUTION_PATH);
  if (fileId === undefined) throw new Error(`The ROM does not contain ${BATTLE_LOG_EVOLUTION_PATH}.`);
  const bytes = project.fileSystem?.replacements?.[fileId] ?? rom.files[fileId];
  if (!bytes) throw new Error("The evolution NARC could not be loaded.");
  return new NARC(bytes).files;
}

function stageRomPath(project: ProjectState, rom: NintendoDSRom, path: string, bytes: Uint8Array): void {
  const fileId = rom.filenames.idOf(path);
  if (fileId === undefined) addRomFile(project, path, bytes);
  else setRomFileReplacement(project, fileId, bytes);
}

function hasRomPath(project: ProjectState, path: string): boolean {
  if (project.fileSystem?.additions?.[path]) return true;
  if (!project.originalRomBytes) return false;
  try {
    const rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
    const fileId = rom.filenames.idOf(path);
    return fileId !== undefined && Boolean(project.fileSystem?.replacements?.[fileId] ?? rom.files[fileId]);
  } catch {
    return false;
  }
}

function isCurrentBattleLogRuntime(
  project: ProjectState,
  layout: (typeof BATTLE_LOG_LAYOUTS)[SupportedBattleLogVersion],
): boolean {
  const markedVersion = project.codeInjection?.battleLog?.runtimeVersion;
  // Do not offer to replace a project written by a newer Pokeweb release.
  if (markedVersion !== undefined && markedVersion > layout.runtimeVersion) return true;

  const artifacts = [
    [layout.dllPath, layout.runtimeFingerprints.battle],
    [layout.counterDllPath, layout.runtimeFingerprints.counters],
    [layout.summaryDllPath, layout.runtimeFingerprints.summary],
  ] as const;
  let matchedArtifacts = 0;
  for (const [path, expected] of artifacts) {
    const bytes = effectiveRomPathBytes(project, path);
    if (!bytes) continue;
    if (!matchesRuntimeFingerprint(bytes, expected)) return false;
    matchedArtifacts += 1;
  }
  if (matchedArtifacts === artifacts.length) return true;
  return markedVersion === layout.runtimeVersion;
}

function guardFingerprint(version: BattleLogGuardVersion): RuntimeFingerprint {
  return { length: 432, fnv1a: { W2: 0xa855a5c9, B2: 0x7ba8c26d, W: 0x6dc7147c, B: 0xbca020c4 }[version] };
}

export function isCurrentSaveGuard(project: ProjectState): boolean {
  const version = project.session.baseVersion as BattleLogGuardVersion;
  const bytes = effectiveRomPathBytes(project, battleLogSaveGuard(version).path);
  if (bytes) return matchesRuntimeFingerprint(bytes, guardFingerprint(version));
  if (project.originalRomBytes) return false;
  return project.codeInjection?.battleLog?.saveGuardVersion === 1
    && listCodeInjectionDlls(project).some((module) => module.path === battleLogSaveGuard(version).path);
}

function isGeonetDisabled(project: ProjectState): boolean {
  if (!battleLogLayout(project.session.baseVersion)) return false;
  try {
    const rom = project.originalRomBytes ? new NintendoDSRom(project.originalRomBytes, { fileData: "view" }) : undefined;
    const arm9 = project.arm9.length ? project.arm9 : rom ? decompressCode(rom.arm9) : new Uint8Array();
    const daily = battleLogSaveGuard(project.session.baseVersion as BattleLogGuardVersion).daily;
    const offset = daily.address - (rom?.arm9RamAddress ?? GEN5_ARM9_RAM_ADDRESS);
    return bytesEqual(arm9.subarray(offset, offset + 16), hexToBytes(daily.disabledHex));
  } catch { return false; }
}

function effectiveRomPathBytes(project: ProjectState, path: string, rom?: NintendoDSRom): Uint8Array | undefined {
  try {
    const known = readCodeInjectionFile(project, rom, path);
    if (known || rom || !project.originalRomBytes) return known;
    return readCodeInjectionFile(project, new NintendoDSRom(project.originalRomBytes, { fileData: "view" }), path);
  } catch {
    return undefined;
  }
}

/** Only the reviewed BW2 counter RPC preserves ordinary IsFainted calls. */
export function isVerifiedBattleCounterImport(version: string, path: string, bytes: Uint8Array, address: number): boolean {
  if (version !== "B2" && version !== "W2") return false;
  const layout = BATTLE_LOG_LAYOUTS[version];
  const hook = layout.hooks.find(entry => entry.label === "Individual PK5 counter RPC")!;
  return path.toLowerCase() === layout.counterDllPath.toLowerCase()
    && address === hook.address
    && matchesRuntimeFingerprint(bytes, layout.runtimeFingerprints.counters);
}

function matchesRuntimeFingerprint(bytes: Uint8Array, expected: RuntimeFingerprint): boolean {
  if (bytes.length !== expected.length) return false;
  let hash = 0x811c9dc5;
  for (const value of bytes) {
    hash ^= value;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash === expected.fnv1a;
}

function hexToBytes(hex: string): Uint8Array {
  const output = new Uint8Array(hex.length / 2);
  for (let index = 0; index < output.length; index += 1) output[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  return output;
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function hexAddress(address: number): string {
  return `0x${address.toString(16).padStart(8, "0")}`;
}
