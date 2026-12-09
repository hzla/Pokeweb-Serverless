import profiles from "../../runtime/auto-hm-field-usage/games.json";
import hashes from "../assets/codeinjection/autoHmFieldUsageManifest.json";
import { NintendoDSRom } from "../nds/rom";
import { sha256Hex } from "../nds/sha256";
import { recordGenericChange } from "./actionChangelog";
import { installCodeInjectionPatch, uninstallCodeInjectionPatch } from "./codeInjectionInstall";
import { getOverlayInfo, getOverlayWorkingBytes } from "./overlayEditModel";
import {
  codeInjectionRemovalBlocker, listCodeInjectionDlls, readCodeInjectionFile, removeOwnedCodeInjectionFiles, stageCodeInjectionDll,
} from "./pmcModel";
import type { ProjectState } from "./projectStore";
import { parseRpm } from "./rpm";

const bundles = {
  B: new URL("../assets/codeinjection/AutoHmFieldUsageB.dll", import.meta.url),
  W: new URL("../assets/codeinjection/AutoHmFieldUsageW.dll", import.meta.url),
  B2: new URL("../assets/codeinjection/AutoHmFieldUsageB2.dll", import.meta.url),
  W2: new URL("../assets/codeinjection/AutoHmFieldUsageW2.dll", import.meta.url),
};
type Version = keyof typeof bundles;
const title = "Auto HM Field Usage";
const supportedMessage = `${title} requires US revision-0 Black, White, Black 2 or White 2.`;
const fileName = (version: Version) => `AutoHmFieldUsage${version}.dll`;
const patchPath = (version: Version) => `patches/${fileName(version)}`;

function game(project: ProjectState): Version | undefined {
  const version = project.session.baseVersion;
  if (version !== "B" && version !== "W" && version !== "B2" && version !== "W2") return;
  if (project.romInfo.idCode === profiles.games[version].idCode && (project.originalRomBytes?.[30] ?? 0) === 0)
    return version;
}

function assertCompatible(project: ProjectState, rom: NintendoDSRom, version: Version): void {
  const profile = profiles.games[version];
  if (rom.idCode !== profile.idCode || rom.data[30] !== 0) throw new Error(supportedMessage);

  const regions = new Map([["ARM9", { base: rom.arm9RamAddress, data: project.arm9 }]]);
  const hooks = Object.values(profile.hooks);
  for (const site of [...hooks, ...Object.values(profile.bindings)]) {
    let region = regions.get(site.segment);
    if (!region) {
      const overlay = getOverlayInfo(project, rom, Number(site.segment));
      if (!overlay) throw new Error(`Required overlay ${site.segment} is missing.`);
      region = { base: overlay.ramAddress, data: getOverlayWorkingBytes(project, rom, overlay.overlayId) };
      regions.set(site.segment, region);
    }
    const start = (Number(site.address) & ~1) - region.base;
    const expected = site.bytes.match(/../gu)!;
    if (start < 0 || expected.some((byte, i) => region.data[start + i] !== Number.parseInt(byte, 16)))
      throw new Error(`The ROM changes a native field-move dependency at ${site.address}.`);
  }
  for (const module of listCodeInjectionDlls(project)) {
    if (module.path.toLowerCase() === patchPath(version).toLowerCase()) continue;
    const bytes = readCodeInjectionFile(project, rom, module.path);
    if (!bytes?.length) continue;
    const rpm = parseRpm(bytes, { allowedMagics: ["DLXF"] });
    for (const { target, sourceSymbolIndex } of rpm.relocations) {
      const start = target.address & ~1;
      const length = target.type === "FULL_COPY" ? rpm.symbols[sourceSymbolIndex]?.size ?? 0
        : target.type === "THUMB_BRANCH_SAFESTACK" ? 16 : target.type === "THUMB_BRANCH" ? 12 : 4;
      if (hooks.some(hook => hook.segment === target.module &&
          start < Number(hook.address) + hook.bytes.length / 2 && start + length > Number(hook.address)))
        throw new Error(`${module.fileName} already modifies a field-move hook.`);
    }
  }
}

export function getAutoHmFieldUsageStatus(project: ProjectState) {
  const version = game(project);
  let status = { supported: Boolean(version), installed: false, compatible: false, updateAvailable: false, canUninstall: false, message: supportedMessage };
  if (!version) return status;

  const path = patchPath(version);
  if (!project.originalRomBytes) {
    return { ...status, installed: listCodeInjectionDlls(project).some(module => module.path.toLowerCase() === path.toLowerCase()),
      message: "Reload the ROM to check field-move compatibility." };
  }
  try {
    const rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
    const existing = readCodeInjectionFile(project, rom, path);
    if (existing?.length) {
      const hash = sha256Hex(existing);
      const updateAvailable = profiles.previousHashes[version].includes(hash);
      if (hash !== hashes[version] && !updateAvailable)
        return { ...status, message: `The installed ${fileName(version)} could not be verified.` };
      const blocker = codeInjectionRemovalBlocker(project, rom, [path]);
      status = { ...status, installed: true, updateAvailable, canUninstall: !blocker,
        message: blocker ?? (updateAvailable ? `Update available for ${title}.` : `${title} is installed.`) };
      if (!updateAvailable) return { ...status, compatible: true };
    } else {
      status.message = `Ready to install ${title}.`;
    }
    assertCompatible(project, rom, version);
    return { ...status, compatible: true };
  } catch (error) {
    return { ...status, message: (error as Error).message };
  }
}

export function installAutoHmFieldUsage(project: ProjectState): Promise<void> {
  return installCodeInjectionPatch(project, async staged => {
    const version = game(staged);
    if (!version) throw new Error(supportedMessage);
    const status = getAutoHmFieldUsageStatus(staged);
    if (!status.compatible) throw new Error(status.message);
    if (status.installed && !status.updateAvailable) return;
    const response = await fetch(bundles[version]);
    if (!response.ok) throw new Error(`Could not load ${title}.`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (sha256Hex(bytes) !== hashes[version]) throw new Error(`The ${title} bundle failed its integrity check.`);
    stageCodeInjectionDll(staged, fileName(version), bytes);
    const action = status.updateAvailable ? "Updated" : "Installed";
    recordGenericChange(staged, "code_injection", `${action} ${title}.`, title, { key: "code-injection:auto-hm-field-usage" });
  });
}

export function uninstallAutoHmFieldUsage(project: ProjectState): Promise<void> {
  return uninstallCodeInjectionPatch(project, staged => {
    const version = game(staged);
    if (!version) throw new Error(supportedMessage);
    const status = getAutoHmFieldUsageStatus(staged);
    if (!status.canUninstall) throw new Error(status.message);
    removeOwnedCodeInjectionFiles(staged, [patchPath(version)]);
    recordGenericChange(staged, "code_injection", `Removed ${title}.`, title, { key: "code-injection:auto-hm-field-usage" });
  });
}
