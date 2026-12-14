import { buttonAssets, ensureCGearButtons, hydrateCGearButtons, validateButtonArchive, disableButtonArchive, stageNativeButtonGraphics, restoreNativeButtonGraphics, installedNativeButtonGraphics } from "./cgearButtonsModel";
import { compile } from "../cgearButtons/compiler";
import { originalGraphics, sameGraphics, packNativeGraphics } from "../cgearButtons/nativeGraphics";
import { uiFieldCompanion, uiSymbolHash, matchesUiFieldCompanion, loadUiFieldCompanion, type UiFieldCompanion } from "./uiRuntimeCompanion";
import manifest from "../assets/codeinjection/cgearQuickActionsManifest.json";
import reduxManifest from "../assets/codeinjection/cgearQuickActionsReduxManifest.json";
import { readU16, readU32, writeU16, writeU32 } from "../nds/binary";
import { loadOverlayTable } from "../nds/code";
import { decompressCode } from "../nds/codeCompression";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { recordGenericChange } from "./actionChangelog";
import { AUTORUN_REPEL_CONFLICT, hasLegacyAutorunConfig } from "./autorunModel";
import { addRomFile, getRomFileBytes, replaceNarcFile, replaceRomFile } from "./fileSystemModel";
import { materializeProjectEdits } from "./projectMaterialize";
import { loadActiveRomBytes } from "./persistence";
import { adoptExistingPmcInstall, codeInjectionRemovalBlocker, getPmcInstallStatus, installPmcBytes,
  listCodeInjectionDlls, loadBundledPmcBytes, readCodeInjectionFile, removeOwnedCodeInjectionFiles, stageCodeInjectionDll,
  installBundledBgmToggleDll, assertBundledBgmRuntimeCompatibility,
  type CodeInjectionDllInstallResult } from "./pmcModel";
import type { ProjectState } from "./projectStore";
import { getBw1CGearStatus, installBw1CGear, disableBw1CGear, removeBw1CGear } from "./cgearQuickActionsBw1Model";
import { parseRpm, type RpmModule } from "./rpm";
import { ensureSystemShops, hydrateSystemShops, stageSystemShops } from "./systemShopsModel";
import { findReduxRepel, isReduxRepel } from "./cgearReduxModel";
import { sha256Hex } from "../nds/sha256";
import { isVerifiedItemExpansionModule } from "./itemExpansionModel";
import followingWhite2 from "../assets/following/runtime.json";
import followingBlack2 from "../assets/following/black2/runtime.json";
import followingUpgrade from "../assets/following/white2upgrade/runtime.json";

type Version = "B2" | "W2";
type Profile = Omit<typeof manifest.games.W2, "field" | "exports"> & { field?: UiFieldCompanion; exports?: string[] };
export const CGEAR_QUICK_ACTIONS_VERSION = manifest.version;
export const CGEAR_QUICK_ACTIONS_ARCHIVE = manifest.archivePath;
export const CGEAR_QUICK_ACTIONS_DEFAULT_PC_HIDE_FLAG = manifest.defaultPcHideFlag;
export type CGearQuickActionsOptions = { pcHideFlag?: number; applySystemShops?: boolean };
export type CGearQuickActionsStatus = {
  supported: boolean; compatible: boolean; installed: boolean; enabled: boolean;
  pmcInstalled: boolean; updateAvailable: boolean; canRemove: boolean; pcHideFlag: number; dllPath?: string; message: string;
  fieldPaths?: string[];
  romProfile?: "retail" | "redux";
  runtimeVersion?: string;
};
const urls = { W2: new URL("../assets/codeinjection/CGearQuickActionsW2.dll", import.meta.url),
  B2: new URL("../assets/codeinjection/CGearQuickActionsB2.dll", import.meta.url) };
const fieldUrls = { W2: new URL("../assets/codeinjection/CGearQuickActionsFieldW2.dll", import.meta.url),
  B2: new URL("../assets/codeinjection/CGearQuickActionsFieldB2.dll", import.meta.url) };
const graphicsUrl = new URL("../assets/codeinjection/cgearQuickActions.narc", import.meta.url);
const reduxUrl = new URL("../assets/codeinjection/CGearQuickActionsReduxW2.dll", import.meta.url);
const hex = (b: Uint8Array) => Array.from(b, v => v.toString(16).padStart(2, "0")).join("");
const hash = async (b: Uint8Array) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(b))));
function fingerprint(b: Uint8Array): string {
  let h = 0x811c9dc5;for (const v of b) h = Math.imul(h ^ v, 0x1000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}
function recognized(rpm: RpmModule, version: Version): boolean {
  const candidates=[{version:manifest.version,profile:manifest.games[version]},...manifest.previousVersions.map(p=>({version:p.version,profile:p.games[version]})),
    ...(version === "W2" ? [{ version: reduxManifest.version, profile: reduxManifest.games.W2 },
      ...reduxManifest.previousVersions.map(p => ({ version: p.version, profile: p.games.W2 }))] : [])];
  const found=candidates.find(c=>rpm.metadata.PMCVersion===c.version && rpm.bssSize===c.profile.bssSize && fingerprint(rpm.code)===c.profile.codeFingerprint);
  if(!found)return false;
  const p = found.profile;
  if (rpm.baseAddress || rpm.bssSize !== p.bssSize || rpm.metadata.PMCGameID !== version
    || rpm.metadata.PMCModulePriority !== 4
    || rpm.symbols.some(s => (s.attributes & 2) && !new Set([uiSymbolHash("PokewebBgmMute"), ...(uiFieldCompanion(p)?.exports.map(uiSymbolHash) ?? [])]).has(s.address)) || fingerprint(rpm.code) !== p.codeFingerprint) return false;
  const expected = p.signatures.filter(s => s.patchSize && (!uiFieldCompanion(p) || s.module !== "12")).map(s => `${s.module}:${s.address}:${s.label.startsWith("QaRepel") || s.label.startsWith("QaPhenomenon") || s.label.startsWith("QaShop") && !["QaShopChoiceAdd","QaShopBuyCommand","QaShopRowPrice","QaShopTmRowPrice"].includes(s.label) || ["QaInput", "QaButtonHit", "QaGearUnit", "QaGearEnd"].includes(s.label) ? "THUMB_BRANCH_LINK" : "FULL_COPY"}`).sort();
  const actual = rpm.relocations.filter(r => r.target.module !== "base").map(r => `${r.target.module}:${r.target.address}:${r.target.type}`).sort();
  return expected.join("|") === actual.join("|");
}

export function assertCGearRepelConfigCompatible(project: ProjectState, rom: NintendoDSRom): void {
  const version = project.session.baseVersion;
  if ((version !== "B2" && version !== "W2") || !hasLegacyAutorunConfig(project, rom)) return;
  const retailVersions = [manifest, ...manifest.previousVersions].map(bundle => bundle.version);
  const source = project.originalRomBytes ? project : { ...project, originalRomBytes: rom.data };
  const conflict = listCodeInjectionDlls(source).some(entry => {
    if (entry.target !== "patches") return false;
    const bytes = readCodeInjectionFile(project, rom, entry.path);
    if (!bytes) return false;
    try {
      const rpm = parseRpm(bytes, { allowedMagics: ["DLXF"] });
      return retailVersions.includes(String(rpm.metadata.PMCVersion)) && recognized(rpm, version);
    } catch { return false; }
  });
  if (conflict) throw new Error(AUTORUN_REPEL_CONFLICT);
}
function bytesAt(p: ProjectState, rom: NintendoDSRom | undefined, path: string): Uint8Array | undefined {
  const added = Object.keys(p.fileSystem?.additions ?? {}).find(n => n.toLowerCase() === path.toLowerCase());
  if (added) return p.fileSystem!.additions![added];
  const id = rom?.filenames.idOf(path);return id !== undefined ? getRomFileBytes(p, rom!, id) : undefined;
}
function archiveState(bytes: Uint8Array): boolean {
  const arc = new NARC(bytes), h = arc.files[0];
  if(h && [5,6,7].includes(readU16(h,4)))return validateButtonArchive(bytes);
  const legacy=h?.length===36 && readU16(h,4)===3;
  if (arc.files.length !== 9 || !h || (!legacy && (h.length!==40 || readU16(h,4)!==4)) || readU32(h, 0) !== 0x41475143
    || readU16(h, 6) !== h.length || readU32(h, 8) > 1
    || readU32(h, 12) !== (0x41475143 ^ readU32(h, 8))) throw new Error("Unrecognized Quick Actions archive. Restore its private graphics archive before updating.");
  if(!legacy) {validatePCFlag(readU16(h,36));if(readU16(h,38))throw new Error('Unrecognized Quick Actions button configuration.');}
  const graphicsFingerprint=fingerprint(arc.files.slice(1,8).reduce((a, b) => {
    const joined = new Uint8Array(a.length + b.length);joined.set(a);joined.set(b, a.length);return joined;
  }, new Uint8Array()));
  if(graphicsFingerprint!==manifest.graphicsFingerprint && !manifest.previousVersions.some(p=>p.graphicsFingerprint===graphicsFingerprint))
    throw new Error("Quick Actions graphics have unrecognized modifications.");
  if(arc.files[8].length!==5120 || fingerprint(arc.files[8])!==readU32(h,32).toString(16).padStart(8,'0'))
    throw new Error('Quick Actions pattern data failed its integrity check. Reinstall its private graphics archive.');
  return Boolean(readU32(h, 8));
}
function validatePCFlag(flag:number):void {
  if(!Number.isInteger(flag) || flag<1 || flag>manifest.maxSaveFlag)
    throw new Error(`PC hide flag must be a saved flag from 1 to ${manifest.maxSaveFlag} (decimal or hexadecimal).`);
}
function nativePatterns(project:ProjectState,rom:NintendoDSRom):Uint8Array {
  const id=rom.filenames.idOf('a/2/8/7');if(id===undefined)throw new Error('The native C-Gear graphics archive is missing.');
  const arc=new NARC(getRomFileBytes(project,rom,id)),out=new Uint8Array(5120);
  for(let i=0;i<10;i++) {
    const b=arc.files[19+i],body=b?.subarray(176,688);
    if(!b || String.fromCharCode(...b.subarray(0,4))!=='RGCN' || body?.length!==512
      || body.some(v=>![0,9,13].includes(v&15)||![0,9,13].includes(v>>>4)))
      throw new Error(`Unrecognized native C-Gear pattern ${i+1}. Restore a compatible 32×32 native pattern before installing.`);
    out.set(body,i*512);
  }
  return out;
}
// These entry points keep their calling convention when the verified
// expanded Bag and shop renderer replace the retail implementations.
const sharedBagEntryPoints = new Set([0x2007fd0, 0x2008238, 0x2008268, 0x200842c, 0x2008474, 0x2008538]);
function conflicts(rpm: RpmModule, profile: Profile, followingCore: boolean, itemExpansion: boolean): boolean {
  const sharedMusic=rpm.metadata.PMCGameID===(profile.idCode==="IRDO"?"W2":"B2")
    && ["3.0.0","3.0.1"].includes(String(rpm.metadata.PMCVersion))
    && rpm.symbols.some(s=>s.nameHash===0x59ce771e&&(s.attributes&1)&&s.size===32);
  return rpm.relocations.some(({ target, sourceSymbolIndex }) => {
    const size = target.type === "FULL_COPY" ? rpm.symbols[sourceSymbolIndex]?.size ?? 0
      : target.type === "THUMB_BRANCH_SAFESTACK" ? 16 : target.type === "THUMB_BRANCH" ? 12 : 4;
    // Verified Item Expansion replaces callees while preserving their ABI.
    // The follower wraps two event functions within this read-only signature;
    // C-Gear uses the same native event ABI but does not write at those sites.
    return profile.signatures.some(s => !(itemExpansion && !s.patchSize && (
      s.label === "Native bag add/remove ownership" || s.label === "Native shop balance/price renderers"
      || (s.label === "Native API" && s.module === "ARM9" && sharedBagEntryPoints.has(s.address))))
      && !(sharedMusic&&s.label==="Shared music runtime hook")
      && !(followingCore && !s.patchSize && s.label === "Native event allocation and destruction layout" && target.module === "ARM9"
        && target.type === "FULL_COPY" && size === 8 && [0x02016cf8, 0x02016d08].includes(target.address)) && s.module === target.module
      && target.address < s.address + s.expectedHex.length / 2 && target.address + size > s.address);
  });
}
function isVerifiedFollowingCore(path: string, bytes: Uint8Array | undefined, version: Version): boolean {
  if (!bytes || path !== `patches/PokewebFollowingCore${version}.dll`) return false;
  const hash = sha256Hex(bytes);
  const manifests = version === "W2" ? [followingWhite2, followingUpgrade] : [followingBlack2];
  return manifests.some(follower => follower.coreSha256 === hash || follower.previousVersions.some(previous =>
    "coreSha256" in previous && previous.coreSha256 === hash));
}
function checkCGearPaletteSpace(project: ProjectState, rom: NintendoDSRom): void {
  const id=rom.filenames.idOf("a/2/8/7");
  if(id===undefined) throw new Error("The native C-Gear graphics archive is missing.");
  const arc=new NARC(getRomFileBytes(project,rom,id));
  const prior=bytesAt(project,rom,manifest.archivePath);
  // Only the hash-checked owned common pair may reference the dial's bank 7.
  const owned=prior&&new NARC(prior).files[14]&&sameGraphics(originalGraphics(arc),installedNativeButtonGraphics(prior));
  if(prior&&!owned){const backup=new NARC(new NARC(prior).files[14]);if(!sameGraphics(originalGraphics(arc),backup)&&!sameGraphics(originalGraphics(arc),packNativeGraphics(backup)))throw new Error("Native C-Gear graphics changed after installation. Restore the owned graphics before updating or disabling.");}
  // Native actor palette offsets may add one for a dim appearance. Banks
  // 0..6 remain native; custom actors use 7..14; the network icon keeps 15.
  for(const member of [17,29]) {
    const b=arc.files[member];
    if(!b || b.length<48 || String.fromCharCode(...b.subarray(0,4))!=="RECN") throw new Error("Unrecognized native C-Gear cell resources.");
    const count=readU16(b,24),stride=readU16(b,26)===1?16:8,first=24+readU32(b,28),oam=first+count*stride;
    if(first<48 || oam>b.length) throw new Error("Invalid native C-Gear cell layout.");
    for(let c=0;c<count;c++) {
      const n=readU16(b,first+c*stride),at=oam+readU32(b,first+c*stride+4);
      if(at+n*6>b.length) throw new Error("Invalid native C-Gear OAM layout.");
      for(let j=0;j<n;j++) if(readU16(b,at+j*6)&0x2000 || (readU16(b,at+j*6+4)>>>12>5&&!(owned&&member===17&&[31,32,33,34,36,37].includes(c)&&readU16(b,at+j*6+4)>>>12===7)))
        throw new Error("Custom C-Gear graphics already use the palette space required for Quick Actions. Restore compatible C-Gear graphics before installing.");
    }
  }
  for(const member of [14,15]) {
    const b=arc.files[member];
    if(!b || b.length<392 || b.subarray(40+7*32,40+15*32).some(v=>v!==0))
      throw new Error("C-Gear palette banks 7–14 are already in use. Restore compatible C-Gear graphics before installing.");
  }
}
export function getCGearQuickActionsStatus(project: ProjectState): CGearQuickActionsStatus {
  if(project.session.baseRom==="BW")return getBw1CGearStatus(project);
  const state: CGearQuickActionsStatus = { supported: false, compatible: false, installed: false, enabled: false,
    pmcInstalled: getPmcInstallStatus(project).installed, updateAvailable: false, canRemove: false, pcHideFlag:manifest.defaultPcHideFlag,
    message: "C-Gear Quick Actions supports US Black, White, Black 2, and White 2 (revision 0)." };
  const v = project.session.baseVersion;
  if (project.session.baseRom !== "BW2" || (v !== "W2" && v !== "B2")) return state;
  let rom: NintendoDSRom | undefined;
  try {if (project.originalRomBytes) rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });}
  catch {return { ...state, message: "Reload the ROM to check C-Gear compatibility." };}
  const redux = v === "W2" && rom ? findReduxRepel(project, rom) : undefined;
  const profile: Profile = redux ? reduxManifest.games.W2 : manifest.games[v];
  const targetVersion = redux ? reduxManifest.version : manifest.version;
  if ((rom?.idCode ?? project.romInfo.idCode) !== profile.idCode || (rom && rom.data[0x1e] !== 0)) return state;
  state.supported = true;
  state.romProfile = redux ? "redux" : "retail";
  state.runtimeVersion = targetVersion;
  const owned: string[] = [];
  const fieldPaths: string[] = [];
  for (const entry of listCodeInjectionDlls(project)) {
    let rpm: RpmModule | undefined;
    let bytes: Uint8Array | undefined;
    try {bytes = bytesAt(project, rom, entry.path);if (bytes) rpm = parseRpm(bytes, { allowedMagics: ["DLXF"] });} catch { /* Names still checked below. */ }
    if (!bytes && !redux && entry.path === `patches/${uiFieldCompanion(profile)?.fileName}`) continue;
    if (!redux && rpm && [manifest, ...manifest.previousVersions].some(bundle =>
      entry.path === `patches/${uiFieldCompanion(bundle.games[v])?.fileName}`
      && matchesUiFieldCompanion(rpm!, bundle.games[v], v, bundle.version))) { fieldPaths.push(entry.path); continue; }
    if (redux && entry.target === "patches" && entry.path === redux.path && rpm && isReduxRepel(rpm)) continue;
    if (entry.target === "patches" && rpm && recognized(rpm, v)) {
      if (String(rpm.metadata.PMCVersion).endsWith("-redux") && !redux) return { ...state, installed: true,
        message: "The Redux C-Gear adapter requires its matching Redux repel runtime. Restore that runtime before updating." };
      owned.push(entry.path);state.updateAvailable=rpm.metadata.PMCVersion!==targetVersion;
    }
    else if ((rpm && conflicts(rpm, profile, isVerifiedFollowingCore(entry.path, bytes, v), isVerifiedItemExpansionModule(entry.path, bytes, v))) || /^CGearQuickActions(?:Field)?[WB]2\.dll$/iu.test(entry.fileName)) {
      return { ...state, message: `Conflicting C-Gear, encounter, or field action code in ${entry.path}. Remove that conflicting module or use a compatible version.` };
    }
  }
  if (owned.length > 1) return { ...state, installed: true, message: "Multiple Quick Actions runtimes are present. Remove the duplicate before updating." };
  state.installed = owned.length === 1;state.dllPath = owned[0];
  const field = !redux && uiFieldCompanion(profile);
  if (state.installed && field) {
    const bytes = bytesAt(project, rom, `patches/${field.fileName}`);
    if (!bytes || !matchesUiFieldCompanion(parseRpm(bytes, { allowedMagics: ["DLXF"] }), profile, v, manifest.version)) state.updateAvailable = true;
  }

  const archive = bytesAt(project, rom, manifest.archivePath);
  if (archive) {
    try {
      state.enabled = archiveState(archive);
      const h=new NARC(archive).files[0];if(h.length===40)state.pcHideFlag=readU16(h,36);
      if([5,6,7].includes(readU16(h,4))){if(rom)hydrateCGearButtons(project,rom);const pc=ensureCGearButtons(project).document.buttons.find(b=>b.action==="pc");state.pcHideFlag=pc?.flag?.id??1517;}
    } catch (e) {return { ...state, message: String(e instanceof Error ? e.message : e) };}
    if (!state.installed && (state.enabled || ![5,6,7].includes(readU16(new NARC(archive).files[0],4)))) return { ...state, message: "An orphan Quick Actions archive is present. Remove it before installing a fresh runtime." };
  } else if (state.installed) return { ...state, message: "Quick Actions runtime has no private graphics archive. Restore the archive before updating." };
  if (!rom) return { ...state, message: "Reload the ROM to verify native C-Gear hooks before installation." };
  try {
    hydrateSystemShops(project,rom);
    assertBundledBgmRuntimeCompatibility(project,project.originalRomBytes!);
    checkCGearPaletteSpace(project,rom);
    nativePatterns(project,rom);
    const overlays = loadOverlayTable(project.patches?.arm9OverlayTable ?? rom.arm9OverlayTable,
      (_id, fileId) => getRomFileBytes(project, rom!, fileId), new Set([12, 36, 79]));
    const arm = project.arm9.length ? project.arm9 : decompressCode(rom.arm9);
    for (const s of profile.signatures) {
      const o = overlays.get(Number(s.module));const base = s.module === "ARM9" ? rom.arm9RamAddress : o?.ramAddress;
      const data = s.module === "ARM9" ? [arm] : [o?.data, project.overlays[Number(s.module)] ?? o?.data];
      const offset = base === undefined ? -1 : s.address - base;
      // Some White 2 hacks use Redux's phenomenon edits without its Repel
      // module or PC script. Their remaining hooks use the stock runtime.
      const alternate = !redux && v === "W2" && s.label === "Native phenomenon generator"
        ? reduxManifest.games.W2.signatures.find(signature => signature.label === s.label)?.expectedHex : undefined;
      const matches = [s.expectedHex, ...(alternate ? [alternate] : [])].some(expected =>
        data.every(b => !!b && offset >= 0 && hex(b.subarray(offset, offset + expected.length / 2)) === expected));
      if (!matches) {
        return { ...state, message: `Unrecognized ${s.label} code in ${s.module === "ARM9" ? "ARM9" : `overlay ${s.module}`} at 0x${s.address.toString(16)}. Restore the native hook or use a compatible build.` };
      }
    }
  } catch (e) {return { ...state, message: e instanceof Error ? e.message : "Could not read native C-Gear resources. Reload the ROM before installing." };}
  state.compatible = true;
  if (state.dllPath && archive && fieldPaths.length <= 1) {
    const embedded = rom.filenames.idOf(manifest.archivePath) !== undefined;
    const verifiableGraphics = Boolean(new NARC(archive).files[14]);
    state.fieldPaths = fieldPaths;
    const paths = [state.dllPath, ...fieldPaths, ...(embedded ? [] : [manifest.archivePath])];
    state.canRemove = (!embedded || verifiableGraphics) && !codeInjectionRemovalBlocker(project, rom, paths);
  }
  state.message = state.updateAvailable ? `Quick Actions update ${targetVersion} is available. Choose Update / Enable to install the fixes.`
    : state.installed ? state.enabled ? "Quick Actions is enabled. The wrench also rearranges custom buttons, including with wireless off."
    : redux ? "Quick Actions is disabled. Redux's own Repel toggle remains available."
    : "Quick Actions is disabled. Saved Repel and button positions remain dormant."
    : "";
  return state;
}
function cloneInstallState(project: ProjectState): ProjectState {
  return { ...project, arm9: project.arm9.slice(),
    narcs: { ...project.narcs },
    overlays: Object.fromEntries(Object.entries(project.overlays).map(([id, b]) => [id, b?.slice()])),
    fileSystem: structuredClone(project.fileSystem), codeInjection: structuredClone(project.codeInjection),
    patches: structuredClone(project.patches), actionChangelog: structuredClone(project.actionChangelog) };
}
function stageArchive(project: ProjectState, rom: NintendoDSRom, bytes: Uint8Array) {
  const added = Object.keys(project.fileSystem?.additions ?? {}).find(p => p.toLowerCase() === manifest.archivePath.toLowerCase());
  const id = rom.filenames.idOf(manifest.archivePath);
  if (added) project.fileSystem!.additions![added] = bytes;
  else if (id !== undefined) {project.fileSystem ??= { replacements: {} };project.fileSystem.replacements[id] = bytes;}
  else addRomFile(project, manifest.archivePath, bytes);
}
function nativeMartStock(project: ProjectState, rom: NintendoDSRom): Uint8Array {
  // Match export's pending item records without flushing the working project.
  let source = project;
  if (project.narcs.marts?.dirty.size) {
    source = { ...project, narcs: { marts: structuredClone(project.narcs.marts) } };
    materializeProjectEdits(source);
  }
  return getRomFileBytes(source, rom, rom.fileId(manifest.shopInventory.archive));
}
function prepareMartInventory(project: ProjectState, rom: NintendoDSRom) {
  const stockId = rom.fileId(manifest.shopInventory.archive);
  const countsId = rom.fileId(manifest.shopInventory.countsArchive);
  const stockBytes = nativeMartStock(project, rom).slice();
  const countsBytes = getRomFileBytes(project, rom, countsId).slice();
  const stock = new NARC(stockBytes), counts = new NARC(countsBytes);
  const items = new NARC(getRomFileBytes(project, rom, rom.fileId("a/0/2/4")));
  const previous = counts.files[0] ?? new Uint8Array();
  const next = new Uint8Array(Math.max(previous.length, stock.files.length));
  next.set(previous);
  const compactedRows: number[] = [];
  for (const [row, data] of stock.files.entries()) {
    if (data.length % 2) throw new Error(`Mart stock ${row} has an odd inventory size of ${data.length} bytes.`);
    let count = 0;
    let packed: Uint8Array | undefined;
    for (let offset = 0; offset < data.length; offset += 2) {
      const item = readU16(data, offset);
      if (item === 0) continue;
      if (!items.files[item]?.length) throw new Error(`Mart stock ${row} contains an invalid item (${item}).`);
      const destination = count * 2;
      if (destination !== offset) {
        packed ??= data.slice();
        writeU16(packed, destination, item);
      }
      count++;
    }
    if (count > 255) throw new Error(`Mart stock ${row} has ${count} items; its count must fit in one byte.`);
    if (packed) {
      packed.fill(0, count * 2);
      stock.files[row] = packed;
      compactedRows.push(row);
    }
    next[row] = count;
  }
  const changed = previous.length !== next.length || next.some((value, index) => value !== previous[index]);
  counts.files[0] = next;
  return { stockId, countsId, stockBytes, countsBytes, stock, compactedRows,
    countsReplacement: changed ? counts.save() : undefined };
}

/** Preview the same inventory checks and compaction used by the BW2 installer. */
export function inspectCGearMartUpdate(project: ProjectState): { compactedMarts?: number; blocker?: string } {
  if (project.session.baseRom !== "BW2" || !project.originalRomBytes) return {};
  try {
    const rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
    return { compactedMarts: prepareMartInventory(project, rom).compactedRows.length };
  } catch (error) {
    return { blocker: error instanceof Error ? error.message : String(error) };
  }
}

function assertMartSourcesUnchanged(project: ProjectState, rom: NintendoDSRom, before: ReturnType<typeof prepareMartInventory>): void {
  const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((value, index) => value === b[index]);
  if (!same(nativeMartStock(project, rom), before.stockBytes) || !same(getRomFileBytes(project, rom, before.countsId), before.countsBytes))
    throw new Error("The mart inventories changed while staging. Apply again.");
}
function validateSystemShopResources(project: ProjectState, rom: NintendoDSRom, includePokemart = true): void {
  const archive = (path: string) => {
    const id = rom.filenames.idOf(path);
    if (id === undefined) throw new Error(`System Shop requires native archive ${path}.`);
    return new NARC(getRomFileBytes(project, rom, id));
  };
  const expected = manifest.shopScript;
  const script = archive(expected.archive).files[expected.member];
  if (!script || script.length !== expected.length || fingerprint(script) !== expected.fingerprint)
    throw new Error("The native shop script has unrecognized changes. Restore a compatible script, or remove System Shop before applying.");
  if (!includePokemart) return;
  const stock = new NARC(nativeMartStock(project, rom));
  const counts = archive(manifest.shopInventory.countsArchive).files[0];
  const items = archive("a/0/2/4");
  for (const row of new Set(manifest.shopInventory.badgeRows)) {
    const data = stock.files[row], count = counts?.[row];
    // Native shops read count entries; the editor can retain unused slots after
    // them. Retail stores at most 45 item/price records before its UI fields.
    if (!count || count > 45 || !data || data.length < count * 2 || data.length % 2) {
      const problem = count === undefined ? "item count is missing"
        : count === 0 || count > 45 ? `item count is ${count}; supported range is 1–45`
        : !data ? `inventory file is missing (item count ${count})`
        : data.length % 2 ? `inventory has an odd size of ${data.length} bytes (item count ${count})`
        : `item count ${count} requires ${count * 2} bytes, but the inventory has ${data.length}`;
      throw new Error(`Pokémart stock ${row}: ${problem}.`);
    }
    for (let i = 0; i < count; i++) {
      const item = readU16(data, i * 2);
      if (!item || !items.files[item]?.length)
        throw new Error(`Pokémart stock ${row} contains an invalid item (${item}).`);
    }
  }
}
export async function installCGearQuickActions(project: ProjectState, options:CGearQuickActionsOptions={}): Promise<CodeInjectionDllInstallResult> {
  if(project.session.baseRom==="BW")return installBw1CGear(project,options);
  const romBytes = project.originalRomBytes ?? await loadActiveRomBytes();
  if (!romBytes) throw new Error("Reload the ROM before installing Quick Actions.");
  const input = { ...project, originalRomBytes: romBytes }, status = getCGearQuickActionsStatus(input);
  if (!status.supported || !status.compatible) throw new Error(status.message);
  const rom = new NintendoDSRom(romBytes, { fileData: "view" });
  const redux = status.romProfile === "redux";
  if (!redux && hasLegacyAutorunConfig(input, rom)) throw new Error(AUTORUN_REPEL_CONFLICT);
  if (redux) {
    const source = findReduxRepel(input, rom);
    if (!source || await hash(source.bytes) !== reduxManifest.repelModule.sha256) throw new Error("The Redux repel runtime failed its integrity check.");
  }
  hydrateCGearButtons(project,rom);
  hydrateSystemShops(project,rom);
  const state=structuredClone(ensureCGearButtons(project));
  if(options.pcHideFlag!==undefined){validatePCFlag(options.pcHideFlag);const pc=state.document.buttons.find(b=>b.action==="pc");if(pc)pc.flag={id:options.pcHideFlag,when:"clear"};}
  const before=JSON.stringify(project.cgearButtons?.document);
  state.applied=structuredClone(state.document);state.enabled=true;
  const compiled=compile(state.document,buttonAssets(project,rom),true,state);
  if(!compiled.archive)throw new Error(compiled.diagnostics.filter(d=>d.severity==="error").map(d=>d.message).join("\n"));
  if(state.document.buttons.some(b=>b.action==="systemShop"))ensureSystemShops(project);
  const shopsBefore=JSON.stringify(project.systemShops);
  if(state.document.buttons.some(b=>b.action==="pc")) {
    const p=redux ? reduxManifest.pcScript : manifest.pcScript,id=rom.filenames.idOf(p.archive);
    const script=id===undefined?undefined:new NARC(getRomFileBytes(project,rom,id)).files[p.member];
    if(!script || script.length!==p.length || fingerprint(script)!==p.fingerprint || (redux && await hash(script) !== reduxManifest.pcScript.sha256))
      throw new Error("The PC storage script has unrecognized changes. Restore a compatible native PC script, or remove PC from the button design before applying.");
  }
  const mart = prepareMartInventory(project, rom);
  const staged = cloneInstallState(input);
  if (mart.compactedRows.length) {
    if (staged.narcs.marts) {
      staged.narcs.marts = structuredClone(staged.narcs.marts);
      for (const row of mart.compactedRows) replaceNarcFile(staged, rom, mart.stockId, row, mart.stock.files[row]);
    } else {
      replaceRomFile(staged, rom, mart.stockId, mart.stock.save());
    }
  }
  if (mart.countsReplacement) {
    if (staged.narcs.mart_counts) staged.narcs.mart_counts = structuredClone(staged.narcs.mart_counts);
    replaceRomFile(staged, rom, mart.countsId, mart.countsReplacement);
  }
  if (state.document.buttons.some(b => b.action === "systemShop")) {
    const shopDocument = options.applySystemShops ? project.systemShops?.document : project.systemShops?.applied;
    validateSystemShopResources(staged, rom, shopDocument?.includePokemart !== false);
  }
  const v = input.session.baseVersion as Version, profile: Profile = redux ? reduxManifest.games.W2 : manifest.games[v];
  const [dllResponse, archiveResponse] = await Promise.all([fetch(redux ? reduxUrl : urls[v]), fetch(graphicsUrl)]);
  if (!dllResponse.ok || !archiveResponse.ok) throw new Error("Could not load the bundled Quick Actions files.");
  const [dll, graphics] = await Promise.all([dllResponse.arrayBuffer().then(b => new Uint8Array(b)), archiveResponse.arrayBuffer().then(b => new Uint8Array(b))]);
  if (await hash(dll) !== profile.sha256)
    throw new Error(`Quick Actions bundle failed its integrity check: ${profile.fileName} does not match version ${status.runtimeVersion}. Restore or rebuild the bundled C-Gear files together.`);
  if (await hash(graphics) !== manifest.archiveSha256)
    throw new Error(`Quick Actions bundle failed its integrity check: cgearQuickActions.narc does not match version ${manifest.version}. Restore or rebuild the bundled C-Gear files together.`);
  if (!recognized(parseRpm(dll, { allowedMagics: ["DLXF"] }), v) || !archiveState(graphics))
    throw new Error("Quick Actions bundle failed its integrity check.");
  let shops = project.systemShops && structuredClone(project.systemShops);
  if (state.document.buttons.some(b => b.action === "systemShop") || shops) {
    shops ??= structuredClone(ensureSystemShops(project));
    if (options.applySystemShops) shops.applied=structuredClone(shops.document);
    stageSystemShops(staged,rom,shops);
  }
  if (state.document.buttons.some(b => b.action === "pokenav")) {
    staged.narcs = structuredClone(staged.narcs); staged.texts = structuredClone(project.texts);
    await (await import("./pokenavModel")).stagePokenavRuntime(staged);
  }
  adoptExistingPmcInstall(staged, romBytes);
  if (!getPmcInstallStatus(staged).installed) installPmcBytes(staged, await loadBundledPmcBytes(v), romBytes);
  await installBundledBgmToggleDll(staged,{preserveShortcut:true});
  if (!redux) {
    const field = uiFieldCompanion(profile)!;
    const bytes = await loadUiFieldCompanion(profile, fieldUrls[v]);
    if (!matchesUiFieldCompanion(parseRpm(bytes, { allowedMagics: ["DLXF"] }), profile, v, manifest.version)) throw new Error("Unrecognized C-Gear field companion.");
    stageCodeInjectionDll(staged, field.fileName, bytes, "patches", romBytes);
  }
  const result = stageCodeInjectionDll(staged, status.dllPath?.split("/").pop() ?? profile.fileName, dll, "patches", romBytes);
  const backup=new NARC(new NARC(compiled.archive).files[14]);
  const prior=bytesAt(input,rom,manifest.archivePath),priorArc=prior&&new NARC(prior);
  stageNativeButtonGraphics(staged,rom,backup,compiled.nativeGraphics!,true,priorArc?.files[14]?installedNativeButtonGraphics(prior!):undefined);
  stageArchive(staged, rom, compiled.archive);
  recordGenericChange(staged, "code_injection", `C-Gear Buttons applied: ${state.document.buttons.map(b=>b.label).join(", ") || "no buttons"}.`, "C-Gear Buttons", { key: "code-injection:cgear-quick-actions" });
  if (mart.compactedRows.length) {
    const rows = mart.compactedRows.join(", ");
    recordGenericChange(staged, "code_injection", `Compacted Pokémart inventories ${rows} and synchronized item counts.`, "Pokémart inventories", { key: "code-injection:cgear-mart-compaction" });
  }
  assertMartSourcesUnchanged(project, rom, mart);
  if(JSON.stringify(project.cgearButtons?.document)!==before)throw new Error("The button design changed while staging. Apply again.");
  if(JSON.stringify(project.systemShops)!==shopsBefore)throw new Error("The shop design changed while staging. Apply again.");
  project.cgearButtons=state;
  if(shops)project.systemShops=shops;
  Object.assign(project, { originalRomBytes: romBytes, arm9: staged.arm9, arm9Dirty: staged.arm9Dirty,
    overlays: staged.overlays, narcs: staged.narcs, texts: staged.texts, fileSystem: staged.fileSystem, codeInjection: staged.codeInjection,
    patches: staged.patches, actionChangelog: staged.actionChangelog });
  return result;
}
export function disableCGearQuickActions(project: ProjectState): void {
  if(project.session.baseRom==="BW"){disableBw1CGear(project);return;}
  const status = getCGearQuickActionsStatus(project);
  if (!status.installed || !status.compatible || !project.originalRomBytes) throw new Error(status.message);
  const rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
  const prior=bytesAt(project,rom,manifest.archivePath)!;
  restoreNativeButtonGraphics(project,rom,prior);
  if([5,6,7].includes(readU16(new NARC(prior).files[0],4)))stageArchive(project,rom,disableButtonArchive(prior));
  else {const arc=new NARC(prior);writeU32(arc.files[0],8,0);writeU32(arc.files[0],12,0x41475143);stageArchive(project,rom,arc.save());}
  if(project.cgearButtons)project.cgearButtons.enabled=false;
  recordGenericChange(project, "code_injection", "C-Gear Quick Actions disabled; saved preferences remain dormant.", "C-Gear Quick Actions", { key: "code-injection:cgear-quick-actions" });
}
export function removeCGearQuickActions(project: ProjectState): void {
  if (project.session.baseRom === "BW") { removeBw1CGear(project); return; }
  const status = getCGearQuickActionsStatus(project);
  if (!status.canRemove || !status.dllPath || !project.originalRomBytes) {
    throw new Error("The installed C-Gear modules and native graphics could not be verified for removal.");
  }
  const rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
  const prior = bytesAt(project, rom, manifest.archivePath)!;
  const embedded = rom.filenames.idOf(manifest.archivePath) !== undefined;
  const staged = cloneInstallState(project);
  restoreNativeButtonGraphics(staged, rom, prior);
  if (embedded) stageArchive(staged, rom, disableButtonArchive(prior));
  removeOwnedCodeInjectionFiles(staged, [status.dllPath, ...(status.fieldPaths ?? []), ...(embedded ? [] : [manifest.archivePath])], rom);
  if (project.cgearButtons) {
    project.cgearButtons.enabled = false;
    if (!embedded) project.cgearButtons.applied = undefined;
  }
  recordGenericChange(staged, "code_injection", "C-Gear Quick Actions removed.", "C-Gear Quick Actions", { key: "code-injection:cgear-quick-actions" });
  Object.assign(project, { fileSystem: staged.fileSystem, codeInjection: staged.codeInjection, actionChangelog: staged.actionChangelog });
}
