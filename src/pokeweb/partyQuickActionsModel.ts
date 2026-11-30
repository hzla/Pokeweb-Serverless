import { uiFieldCompanion, matchesUiFieldCompanion, loadUiFieldCompanion, type UiFieldCompanion } from "./uiRuntimeCompanion";
import previous17 from "../../runtime/party-quick-actions/previous-0.1.7.json";
import previous16 from "../../runtime/party-quick-actions/previous-0.1.6.json";
import manifest from "../assets/codeinjection/partyQuickActionsManifest.json";
import bw1Manifest from "../assets/codeinjection/partyQuickActionsBw1Manifest.json";
import previous from "../../runtime/party-quick-actions/previous.json";
import previous11 from "../../runtime/party-quick-actions/previous-0.1.1.json";
import previous12 from "../../runtime/party-quick-actions/previous-0.1.2.json";
import previous13 from "../../runtime/party-quick-actions/previous-0.1.3.json";
import previous14 from "../../runtime/party-quick-actions/previous-0.1.4.json";
import previous15 from "../../runtime/party-quick-actions/previous-0.1.5.json";
import previous18 from "../../runtime/party-quick-actions/previous-0.1.8.json";
import previousBw1 from "../../runtime/party-quick-actions/previous-0.1.0-bw1.json";
import { readU16, readU32, writeU32 } from "../nds/binary";
import { loadOverlayTable } from "../nds/code";
import { decompressCode } from "../nds/codeCompression";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { addRomFile, getRomFileBytes } from "./fileSystemModel";
import { loadActiveRomBytes } from "./persistence";
import { recordGenericChange } from "./actionChangelog";
import { getInfiniteCandyStatus, getInstalledInfiniteCandyItemId, INFINITE_CANDY_ITEM_ID, installInfiniteCandy } from "./infiniteCandyModel";
import { adoptExistingPmcInstall, getPmcInstallStatus, installPmcBytes, codeInjectionRemovalBlocker, listCodeInjectionDlls, readCodeInjectionFile, removeOwnedCodeInjectionFiles, loadBundledPmcBytes, stageCodeInjectionDll } from "./pmcModel";
import { createNarcStore, type ProjectState } from "./projectStore";
import { parseRpm, type RpmModule } from "./rpm";
type Version = "B" | "W" | "B2" | "W2";
type Profile = {
  field?: UiFieldCompanion; idCode: string; fileName: string; sha256: string; codeFingerprint: string; bssSize: number;
  signatures: { label: string; module: string; address: number; expectedHex: string; patchSize: number; patchType?: string }[];
  archiveSha256?: string; graphicsFingerprints?: string[];
};
type Bundle = { version: string; archivePath: string; archiveSha256?: string; graphicsFingerprints?: string[]; games: Partial<Record<Version, Profile>> };
export const PARTY_QUICK_ACTIONS_VERSION = manifest.version;
export const PARTY_QUICK_ACTIONS_BW1_VERSION = bw1Manifest.version;
export const PARTY_QUICK_ACTIONS_MAX_SAVE_FLAG = 3059;
export const PARTY_TOOLBAR_SECTIONS = [
  { id: "candy", label: "Candy" }, { id: "heal", label: "Heal" }, { id: "hp", label: "HP" },
  { id: "exp", label: "EXP" }, { id: "statuses", label: "Statuses" },
] as const;
export type PartyToolbarSection = typeof PARTY_TOOLBAR_SECTIONS[number]["id"];
export type PartyToolbarSectionFlags = Record<PartyToolbarSection, number | null>;
export type PartyQuickActionsOptions = { hideFlag?: number | null; sectionHideFlags?: Partial<PartyToolbarSectionFlags> };
const emptySectionFlags = (): PartyToolbarSectionFlags => ({ candy: null, heal: null, hp: null, exp: null, statuses: null });
export type PartyQuickActionsStatus = {
  supported: boolean;
  compatible: boolean;
  installed: boolean;
  enabled: boolean;
  updateAvailable: boolean;
  canUninstall: boolean;
  fieldPaths?: string[];
  candyInstalled: boolean;
  candyCompatible: boolean;
  hideFlag: number | null;
  sectionHideFlags: PartyToolbarSectionFlags;
  dllPath?: string;
  message: string;
};
const urls = { B: new URL("../assets/codeinjection/PartyQuickActionsB.dll", import.meta.url), W: new URL("../assets/codeinjection/PartyQuickActionsW.dll", import.meta.url), W2: new URL("../assets/codeinjection/PartyQuickActionsW2.dll", import.meta.url), B2: new URL("../assets/codeinjection/PartyQuickActionsB2.dll", import.meta.url) };
const fieldUrls = { W2: new URL("../assets/codeinjection/PartyQuickActionsFieldW2.dll", import.meta.url),
  B2: new URL("../assets/codeinjection/PartyQuickActionsFieldB2.dll", import.meta.url) };
const archiveUrl = new URL("../assets/codeinjection/partyQuickActions.narc", import.meta.url);
const archiveUrls = { B: new URL("../assets/codeinjection/partyQuickActionsB.narc", import.meta.url), W: new URL("../assets/codeinjection/partyQuickActionsW.narc", import.meta.url), B2: archiveUrl, W2: archiveUrl };
const bundles: Bundle[] = [manifest, previous, previous11, previous12, previous13, previous14, previous15, previous16, previous17, previous18, previousBw1, bw1Manifest];
const currentBundle = (version: Version): Bundle => version === "B" || version === "W" ? bw1Manifest : manifest;
const graphics = (bundle: Bundle, version: Version) => bundle.games[version]?.graphicsFingerprints ?? bundle.graphicsFingerprints ?? [];
export const getPartyToolbarMaxSaveFlag = (version: string) => version === "B" || version === "W" ? 2911 : PARTY_QUICK_ACTIONS_MAX_SAVE_FLAG;
const hex = (b: Uint8Array) => Array.from(b, n => n.toString(16).padStart(2, "0")).join("");
const hash = async (b: Uint8Array) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(b))));
function fingerprint(bytes: Uint8Array) {
  let hash = 0x811c9dc5;
  for (const value of bytes) hash = Math.imul(hash ^ value, 0x1000193) >>> 0;
  return hash.toString(16).padStart(8, "0");
}

function matchesModule(module: RpmModule, version: Version, bundle: Bundle) {
  const profile = bundle.games[version];
  if (!profile) return false;
  const hooks = module.relocations.filter(({ target }) => target.module !== "base")
    .map(({ target }) => `${target.module}:${target.address}:${target.type}`).sort();
  const expected = profile.signatures.filter(s => s.patchSize && (!uiFieldCompanion(profile) || s.module !== "12"))
    .map(s => `${s.module}:${s.address}:${s.patchType ?? (s.label.endsWith("Return") ? "FULL_COPY" : "THUMB_BRANCH_LINK")}`).sort();
  return module.metadata.PMCGameID === version && module.metadata.PMCVersion === bundle.version
    && module.metadata.PMCModulePriority === 4 && !module.baseAddress
    && module.bssSize === profile.bssSize && fingerprint(module.code) === profile.codeFingerprint
    && hooks.join("|") === expected.join("|");
}
function recognized(module: RpmModule, version: Version) {
  return bundles.some(bundle => matchesModule(module, version, bundle));
}

function verifyBw1CompressedPalette(project: ProjectState, rom: NintendoDSRom) {
  const id = rom.filenames.idOf("a/0/0/7");
  if (id === undefined) throw new Error("The native Pokémon icon archive is missing.");
  const palette = new NARC(getRomFileBytes(project, rom, id)).files[0];
  // BW1's compressed palette registration does not initialize its size field.
  // Verify the resource's three banks before using the audited native span.
  if (!palette || palette.length < 158 || hex(palette.subarray(0, 4)) !== "524c434e"
    || hex(palette.subarray(16, 20)) !== "54544c50" || readU32(palette, 20) !== 120
    || readU32(palette, 24) !== 3 || readU32(palette, 28) !== 0 || readU32(palette, 32) !== 96
    || readU32(palette, 36) !== 16 || hex(palette.subarray(136, 140)) !== "504d4350"
    || readU16(palette, 144) !== 3 || readU32(palette, 148) !== 8
    || [152, 154, 156].some(at => readU16(palette, at) > 2))
    throw new Error("The compressed Pokémon icon palette must retain the native three-bank layout.");
}
function loadCandyArchives(project: ProjectState, rom: NintendoDSRom) {
  for (const [name, path] of [["items", "a/0/2/4"], ["message_texts", "a/0/0/2"]] as const) {
    if (project.narcs[name]) continue;
    const id = rom.filenames.idOf(path);
    if (id === undefined) throw new Error(`Required Infinite Rare Candy archive is missing: ${path}.`);
    project.narcs[name] = createNarcStore(name, path, id, new NARC(getRomFileBytes(project, rom, id)));
  }
}

export function parsePartyToolbarHideFlag(value: string, version: string = "W2"): number | null {
  const text = value.trim();
  if (!text) return null;
  if (!/^(?:\d+|0x[\da-f]+)$/iu.test(text)) throw new Error("Enter a save flag in decimal or hexadecimal, or leave it blank.");
  const flag = Number(text);
  validateHideFlag(flag, version);
  return flag;
}
function validateHideFlag(flag: number | null, version: string) {
  const max = getPartyToolbarMaxSaveFlag(version);
  if (flag !== null && (!Number.isInteger(flag) || flag < 1 || flag > max))
    throw new Error(`Toolbar hide flag must be a saved flag from 1 to ${max}, or blank.`);
}
function configuration(bytes: Uint8Array, version: Version) {
  const archive = new NARC(bytes), header = archive.files[0];
  const legacy = header?.length === 20 && readU32(header, 4) === 1 && readU32(header, 8) === 20;
  const wholeFlag = header?.length === 24 && readU32(header, 4) === 2 && readU32(header, 8) === 24;
  const configuredCandy = (version === "B2" || version === "W2")
    && header?.length === 48 && readU32(header, 4) === 4 && readU32(header, 8) === 48;
  const sections = configuredCandy || (header?.length === 44 && readU32(header, 4) === 3 && readU32(header, 8) === 44);
  const candyItemId = configuredCandy ? readU32(header, 40) : INFINITE_CANDY_ITEM_ID;
  const flag = wholeFlag || sections ? readU32(header, 16) : 0;
  const sectionHideFlags = emptySectionFlags();
  if (sections) PARTY_TOOLBAR_SECTIONS.forEach(({ id }, i) => { sectionHideFlags[id] = readU32(header, 20 + i * 4) || null; });
  const flags = [flag, ...Object.values(sectionHideFlags).map(value => value ?? 0)];
  const sum = flags.reduce((checksum, value) => checksum ^ value, 0x51415050 ^ (header ? readU32(header, 12) : 0) ^ (configuredCandy ? candyItemId : 0));
  if (!bundles.some(bundle => bundle.games[version] && archive.files.length === graphics(bundle, version).length + 1) || !header || (!legacy && !wholeFlag && !sections)
      || readU32(header, 0) !== 0x51415050 || readU32(header, 12) > 1 || flags.some(value => value > getPartyToolbarMaxSaveFlag(version))
      || !candyItemId || candyItemId === 50 || candyItemId > 638
      || readU32(header, header.length - 4) !== sum) {
    throw new Error("Unrecognized Party toolbar archive. Restore its private graphics archive.");
  }
  if (!bundles.some(bundle => bundle.games[version] && archive.files.length === graphics(bundle, version).length + 1 && archive.files.slice(1).every((file, index) => fingerprint(file) === graphics(bundle, version)[index]))) {
    throw new Error("Party toolbar graphics are altered or incomplete. Restore the private graphics archive.");
  }
  return { enabled: !!readU32(header, 12), hideFlag: flag || null, sectionHideFlags, candyItemId };
}

export function getPartyQuickActionsStatus(p: ProjectState): PartyQuickActionsStatus {
  const state: PartyQuickActionsStatus = { supported: false, compatible: false, installed: false, enabled: false, updateAvailable: false, canUninstall: false, candyInstalled: false, candyCompatible: false, hideFlag: null, sectionHideFlags: emptySectionFlags(), message: "Party toolbar supports US Black, White, Black 2 and White 2 revision 0." };
  const v = p.session.baseVersion;
  if ((p.session.baseRom !== "BW2" && p.session.baseRom !== "BW") || (v !== "B2" && v !== "W2" && v !== "B" && v !== "W") || !p.originalRomBytes)
    return state;
  const bw1 = v === "B" || v === "W";
  if ((p.session.baseRom === "BW") !== bw1) return state;
  if (bw1 && (!bw1Manifest.games.B.dsAccepted || !bw1Manifest.games.W.dsAccepted)) {
    state.message = "BW1 Party Toolbar awaits gameplay acceptance in both Black and White.";
    return state;
  }
  try {
    const bundle = currentBundle(v), r = new NintendoDSRom(p.originalRomBytes, { fileData: "view" }), profile = bundle.games[v]!;
    if (r.idCode !== profile.idCode || r.data[0x1e])
      return state;
    state.supported = true;
    let configuredCandyItemId: number | undefined;
    const fieldPaths: string[] = [];
    for (const entry of listCodeInjectionDlls(p)) {
      const b = readCodeInjectionFile(p, r, entry.path);
      let rpm: RpmModule | undefined;
      try {
        if (b)
          rpm = parseRpm(b, { allowedMagics: ["DLXF"] });
      }
      catch { }
      if (!b && entry.path === `patches/${uiFieldCompanion(profile)?.fileName}`) continue;
      if (rpm && bundles.some(candidate => {
        const companionProfile = candidate.games[v];
        return companionProfile && entry.path === `patches/${uiFieldCompanion(companionProfile)?.fileName}`
          && matchesUiFieldCompanion(rpm!, companionProfile, v, candidate.version);
      })) { fieldPaths.push(entry.path); continue; }
      if (rpm && recognized(rpm, v) && entry.target === "patches") {
        if (state.installed)
          throw new Error("Duplicate Party toolbar modules. Remove the duplicate before installing.");
        state.installed = true;
        state.dllPath = entry.path;
        state.updateAvailable = !matchesModule(rpm, v, bundle);
      }
      else if (/^PartyQuickActions(?:Field)?[WB]2?\.dll$/iu.test(entry.fileName) || rpm?.relocations.some(({ target, sourceSymbolIndex }) => {
        const size = target.type === "FULL_COPY" ? rpm!.symbols[sourceSymbolIndex]?.size ?? 0 : target.type === "THUMB_BRANCH" ? 12 : target.type === "THUMB_BRANCH_SAFESTACK" ? 16 : 4;
        return profile.signatures.filter(s => s.patchSize).some(s => s.module === target.module && target.address < s.address + s.patchSize && target.address + size > s.address);
      }))
        throw new Error(`Conflicting Party toolbar hooks in ${entry.path}. Remove that conflicting module or use a compatible version.`);
    }
    const field = uiFieldCompanion(profile);
    if (state.installed && field) {
      const bytes = readCodeInjectionFile(p, r, `patches/${field.fileName}`);
      if (!bytes || !matchesUiFieldCompanion(parseRpm(bytes, { allowedMagics: ["DLXF"] }), profile, v, bundle.version)) state.updateAvailable = true;
    }
    const archive = readCodeInjectionFile(p, r, manifest.archivePath);
    if (archive) {
      const { candyItemId, ...settings } = configuration(archive, v);
      configuredCandyItemId = candyItemId;
      Object.assign(state, settings);
      if (state.dllPath && fieldPaths.length <= 1) {
        state.fieldPaths = fieldPaths;
        state.canUninstall = !codeInjectionRemovalBlocker(p, r, [state.dllPath, ...fieldPaths, manifest.archivePath]);
      }
      if (state.installed && new NARC(archive).files.slice(1).some((file, index) => fingerprint(file) !== graphics(bundle, v)[index])) state.updateAvailable = true;
    }
    else if (state.installed)
      throw new Error("Party toolbar graphics archive is missing.");
    const overlays = loadOverlayTable(p.patches?.arm9OverlayTable ?? r.arm9OverlayTable, (_id, fileId) => getRomFileBytes(p, r, fileId), new Set(bw1 ? [10, 91] : [12, 165]));
    const arm = p.arm9.length ? p.arm9 : decompressCode(r.arm9);
    for (const s of profile.signatures) {
      const o = overlays.get(Number(s.module)), base = s.module === "ARM9" ? r.arm9RamAddress : o?.ramAddress;
      const data = s.module === "ARM9" ? [arm] : [o?.data, p.overlays[Number(s.module)] ?? o?.data];
      const offset = base === undefined ? -1 : s.address - base;
      if (data.some(b => !b || offset < 0 || hex(b.subarray(offset, offset + s.expectedHex.length / 2)) !== s.expectedHex))
        throw new Error(`Unrecognized ${s.label} in ${s.module} at 0x${s.address.toString(16)}. Restore the native hook or use a compatible build.`);
    }
    if (bw1) verifyBw1CompressedPalette(p, r);
    state.compatible = true;
    // Status reads can lazily decode item text without changing the project.
    const dependencyProject = { ...p, narcs: { ...p.narcs }, texts: { ...p.texts, banks: { ...p.texts.banks } } };
    loadCandyArchives(dependencyProject, r);
    const candy = getInfiniteCandyStatus(dependencyProject);
    state.candyInstalled = candy.installed;
    state.candyCompatible = candy.supported && candy.compatible;
    if (state.installed && (!candy.installed || configuredCandyItemId !== candy.itemId)) state.updateAvailable = true;
    state.message = !state.candyCompatible ? `Requires Infinite Rare Candy: ${candy.message}`
      : state.updateAvailable ? "Party toolbar update available."
      : state.installed ? (state.enabled ? "Party toolbar enabled. Candy requires Infinite Candy in Key Items; tap a status again to clear it." : "Party toolbar disabled.")
      : "Native hooks match. Installs Infinite Rare Candy and PMC when needed.";
  }
  catch (e) {
    state.message = (e as Error).message;
  }
  return state;
}
function stageArchive(project: ProjectState, rom: NintendoDSRom, bytes: Uint8Array) {
  const addition = Object.keys(project.fileSystem?.additions ?? {})
    .find(name => name.toLowerCase() === manifest.archivePath.toLowerCase());
  const id = rom.filenames.idOf(manifest.archivePath);
  if (addition) {
    project.fileSystem!.additions![addition] = bytes;
  } else if (id !== undefined) {
    project.fileSystem ??= { replacements: {} };
    project.fileSystem.replacements[id] = bytes;
    delete project.fileSystem.tombstones?.[id];
  } else {
    addRomFile(project, manifest.archivePath, bytes);
  }
}

export async function installPartyQuickActions(p: ProjectState, options: PartyQuickActionsOptions = {}) {
  if (options.hideFlag !== undefined) validateHideFlag(options.hideFlag, p.session.baseVersion);
  for (const [id, flag] of Object.entries(options.sectionHideFlags ?? {})) {
    if (!PARTY_TOOLBAR_SECTIONS.some(section => section.id === id)) throw new Error(`Unknown toolbar section: ${id}.`);
    if (flag !== undefined) validateHideFlag(flag, p.session.baseVersion);
  }
  const romBytes = p.originalRomBytes ?? await loadActiveRomBytes();
  if (!romBytes)
    throw new Error("Reload the ROM before installing the Party toolbar.");
  const input = { ...p, originalRomBytes: romBytes }, s = getPartyQuickActionsStatus(input);
  if (!s.supported || !s.compatible || !s.candyCompatible)
    throw new Error(s.message);
  const v = p.session.baseVersion as Version, r = new NintendoDSRom(romBytes, { fileData: "view" }), bundle = currentBundle(v), profile = bundle.games[v]!;
  const [dr, ar] = await Promise.all([fetch(urls[v]), fetch(archiveUrls[v])]);
  if (!dr.ok || !ar.ok)
    throw new Error("Could not load the bundled Party toolbar.");
  const [dll, archive] = await Promise.all([dr.arrayBuffer().then(b => new Uint8Array(b)), ar.arrayBuffer().then(b => new Uint8Array(b))]);
  if (await hash(dll) !== profile.sha256 || await hash(archive) !== (profile.archiveSha256 ?? bundle.archiveSha256) || !recognized(parseRpm(dll, { allowedMagics: ["DLXF"] }), v) || !configuration(archive, v).enabled)
    throw new Error("Party toolbar bundle failed its integrity check.");
  const configuredArchive = new NARC(archive), hideFlag = (options.hideFlag === undefined ? s.hideFlag : options.hideFlag) ?? 0;
  const sectionHideFlags = { ...s.sectionHideFlags };
  PARTY_TOOLBAR_SECTIONS.forEach(({ id }, i) => {
    if (options.sectionHideFlags?.[id] !== undefined) sectionHideFlags[id] = options.sectionHideFlags[id]!;
    writeU32(configuredArchive.files[0], 20 + i * 4, sectionHideFlags[id] ?? 0);
  });
  writeU32(configuredArchive.files[0], 16, hideFlag);

  // Commit only after the PMC, module and private archive have all staged successfully.
  const staged: ProjectState = { ...input, arm9: p.arm9.slice(), overlays: Object.fromEntries(Object.entries(p.overlays).map(([id, b]) => [id, b?.slice()])), narcs: structuredClone(p.narcs), texts: structuredClone(p.texts), fileSystem: structuredClone(p.fileSystem), codeInjection: structuredClone(p.codeInjection), patches: structuredClone(p.patches), actionChangelog: structuredClone(p.actionChangelog) };
  adoptExistingPmcInstall(staged, romBytes);
  if (!getPmcInstallStatus(staged).installed)
    installPmcBytes(staged, await loadBundledPmcBytes(v), romBytes);
  loadCandyArchives(staged, r);
  if (!s.candyInstalled) await installInfiniteCandy(staged);
  const candyItemId = getInstalledInfiniteCandyItemId(staged);
  if (candyItemId === undefined) throw new Error("Could not verify the installed Infinite Rare Candy item ID.");
  const header = configuredArchive.files[0];
  if (readU32(header, 4) === 4) writeU32(header, 40, candyItemId);
  updateConfigurationChecksum(header);
  const field = uiFieldCompanion(profile);
  if (field && (v === "B2" || v === "W2")) {
    const bytes = await loadUiFieldCompanion(profile, fieldUrls[v]);
    if (!matchesUiFieldCompanion(parseRpm(bytes, { allowedMagics: ["DLXF"] }), profile, v, bundle.version)) throw new Error("Unrecognized Party field companion.");
    stageCodeInjectionDll(staged, field.fileName, bytes, "patches", romBytes);
  }
  const result = stageCodeInjectionDll(staged, s.dllPath?.split("/").pop() ?? profile.fileName, dll, "patches", romBytes);
  stageArchive(staged, r, configuredArchive.save());
  recordGenericChange(staged, "code_injection", `Party toolbar installed with Infinite Rare Candy: Candy, confirmed Heal Team, HP adjustment, confirmed XP edging, L/A navigation and five status toggles.${hideFlag ? ` Hidden when save flag 0x${hideFlag.toString(16).toUpperCase()} is set.` : ""}`, "Party Toolbar", { key: "code-injection:party-quick-actions" });
  Object.assign(p, { originalRomBytes: romBytes, arm9: staged.arm9, arm9Dirty: staged.arm9Dirty, overlays: staged.overlays, narcs: staged.narcs, texts: staged.texts, fileSystem: staged.fileSystem, codeInjection: staged.codeInjection, patches: staged.patches, actionChangelog: staged.actionChangelog });
  return result;
}
function updateConfigurationChecksum(header: Uint8Array): void {
  let checksum = readU32(header, 0) ^ readU32(header, 12);
  for (let offset = 16; offset < header.length - 4; offset += 4) checksum ^= readU32(header, offset);
  writeU32(header, header.length - 4, checksum);
}

export function disablePartyQuickActions(project: ProjectState) {
  const status = getPartyQuickActionsStatus(project);
  if (!status.installed || !status.compatible || !project.originalRomBytes) throw new Error(status.message);
  const rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
  const archive = new NARC(readCodeInjectionFile(project, rom, manifest.archivePath)!);
  writeU32(archive.files[0], 12, 0);
  updateConfigurationChecksum(archive.files[0]);
  stageArchive(project, rom, archive.save());
  recordGenericChange(project, "code_injection", "Party toolbar disabled.", "Party Toolbar", { key: "code-injection:party-quick-actions" });
}


/** Remove the toolbar's private runtime and archive. Infinite Candy may be used independently. */
export function uninstallPartyQuickActions(project: ProjectState): void {
  const status = getPartyQuickActionsStatus(project);
  if (!status.canUninstall || !status.dllPath) throw new Error("The installed Party Toolbar files could not be verified for removal.");
  removeOwnedCodeInjectionFiles(project, [status.dllPath, ...(status.fieldPaths ?? []), manifest.archivePath]);
  recordGenericChange(project, "code_injection", "Party Toolbar removed. Infinite Rare Candy was retained.", "Party Toolbar", { key: "code-injection:party-quick-actions" });
}
