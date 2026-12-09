import manifestData from "../assets/codeinjection/battleTypeHudManifest.json";
import borderManifest from "../assets/codeinjection/typeIconBorderManifest.json";
import { addTypeIconBorder, stripTypeIconBorder, typeIconBorderChange } from "./typeIconBorderResources";
import { typeIconBorderRgb555, typeIconBorderHex } from "./typeIconAppearance";
import reduxManifest from "../assets/codeinjection/battleTypeHudReduxManifest.json";
import { readU32, writeU16 } from "../nds/binary";
import { loadOverlayTable } from "../nds/code";
import { decompressCode } from "../nds/codeCompression";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { sha256Hex } from "../nds/sha256";
import { localizedAssetVariant } from "./translationAssets";
import { recordGenericChange } from "./actionChangelog";
import { getRomFileBytes, replaceNarcFile } from "./fileSystemModel";
import { battleTypeHudPanelExpansion, transformBattleTypeHudPanel } from "./battleTypeHudResources";
import { loadActiveRomBytes } from "./persistence";
import { codeInjectionRemovalBlocker, getPmcInstallStatus, installBundledPmc, listCodeInjectionDlls, removeOwnedCodeInjectionFiles, stageCodeInjectionDll } from "./pmcModel";
import { decompressNitro } from "./pokemonSpriteModel";
import type { ProjectState } from "./projectStore";
import { parseRpm, type RpmModule } from "./rpm";

type Version = "B" | "W" | "B2" | "W2";
type Component = "icons" | "moves";
export type TypeIconVariant = "letters" | "circular" | "solid" | "chips";
/** Styles without a configurable outline color. */
export const typeIconVariantHasBorder = (variant: TypeIconVariant) => variant === "letters" || variant === "circular";
type Build = ConfigurableBuild & { codeHex: string; symbols: Pick<RpmModule["symbols"][number], "address" | "type" | "attributes">[];
  relocations: { module: string; address: number; type: string; symbol: number }[] };
type HudProfile = { rom_code: string; revision: number; overlay_id: number; overlay_base: number; graphicsArchive: string;
  dsAccepted?: boolean; version: string; dllSha256: string; builds: Record<string, Build>;
  variants: Partial<Record<TypeIconVariant, { label: string; version: string; dllSha256: string }>>;
  signatures: { name: string; segment: number; address: number; bytes: string }[];
  hooks: { name: string; address: number; bytes: string }[]; resources: Record<string, string> };
const manifest = manifestData as unknown as { version: string; games: Record<Version, HudProfile>; moveGames: Partial<Record<Version, HudProfile>> };
const isVersion = (v: unknown): v is Version => v === "B" || v === "W" || v === "B2" || v === "W2";
const URLS = {
  moves: { B2: new URL("../assets/codeinjection/MoveEffectivenessB2.dll", import.meta.url), W2: new URL("../assets/codeinjection/MoveEffectivenessW2.dll", import.meta.url), B: new URL("../assets/codeinjection/MoveEffectivenessB.dll", import.meta.url), W: new URL("../assets/codeinjection/MoveEffectivenessW.dll", import.meta.url) } as Partial<Record<Version, URL>>,
};
const ICON_URLS = {
  letters: { B2: new URL("../assets/codeinjection/TypeIconsB2.dll", import.meta.url), W2: new URL("../assets/codeinjection/TypeIconsW2.dll", import.meta.url), B: new URL("../assets/codeinjection/TypeIconsB.dll", import.meta.url), W: new URL("../assets/codeinjection/TypeIconsW.dll", import.meta.url) },
  circular: { B2: new URL("../assets/codeinjection/TypeIconsCircularB2.dll", import.meta.url), W2: new URL("../assets/codeinjection/TypeIconsCircularW2.dll", import.meta.url), B: new URL("../assets/codeinjection/TypeIconsCircularB.dll", import.meta.url), W: new URL("../assets/codeinjection/TypeIconsCircularW.dll", import.meta.url) },
  solid: { B2: new URL("../assets/codeinjection/TypeIconsSolidB2.dll", import.meta.url), W2: new URL("../assets/codeinjection/TypeIconsSolidW2.dll", import.meta.url), B: new URL("../assets/codeinjection/TypeIconsSolidB.dll", import.meta.url), W: new URL("../assets/codeinjection/TypeIconsSolidW.dll", import.meta.url) },
  // Black 2 and White 2 only.
  chips: { B2: new URL("../assets/codeinjection/TypeIconsChipsB2.dll", import.meta.url), W2: new URL("../assets/codeinjection/TypeIconsChipsW2.dll", import.meta.url) },
} as Record<TypeIconVariant, Partial<Record<Version, URL>>>;
const BORDER_URLS = {
  B2: { letters: new URL("../assets/codeinjection/TypeIconsBorderB2.dll", import.meta.url), circular: new URL("../assets/codeinjection/TypeIconsBorderCircularB2.dll", import.meta.url) },
  W2: { letters: new URL("../assets/codeinjection/TypeIconsBorderW2.dll", import.meta.url), circular: new URL("../assets/codeinjection/TypeIconsBorderCircularW2.dll", import.meta.url), "letters-redux": new URL("../assets/codeinjection/TypeIconsBorderReduxW2.dll", import.meta.url), "circular-redux": new URL("../assets/codeinjection/TypeIconsBorderCircularReduxW2.dll", import.meta.url) },
};
const REDUX_ICON_URLS = {
  letters: new URL("../assets/codeinjection/TypeIconsReduxW2.dll", import.meta.url),
  circular: new URL("../assets/codeinjection/TypeIconsCircularReduxW2.dll", import.meta.url),
  solid: new URL("../assets/codeinjection/TypeIconsSolidReduxW2.dll", import.meta.url),
  chips: new URL("../assets/codeinjection/TypeIconsChipsReduxW2.dll", import.meta.url),
};
type ReduxResource = { nativeSha256: string; nativeFingerprint: string; expandedSha256?: string; expandedFingerprint?: string };
const reduxResources: Record<string, ReduxResource> = reduxManifest.resources;
function fingerprint(bytes: Uint8Array): string {
  let value = 0x811c9dc5;
  for (const byte of bytes) value = Math.imul(value ^ byte, 0x01000193) >>> 0;
  return value.toString(16).padStart(8, "0");
}
/** Fast profile selection only; installation still verifies every full SHA-256. */
function hasReduxGraphics(project: ProjectState, rom: NintendoDSRom): boolean {
  try {
    const id = rom.filenames.idOf(reduxManifest.graphicsArchive);
    if (id === undefined) return false;
    const archive = new NARC(getRomFileBytes(project, rom, id));
    return Object.entries(reduxResources).every(([member, resource]) => {
      const packed = archive.files[Number(member)];
      if (!packed) return false;
      const raw = packed[0] === 0x10 || packed[0] === 0x11 ? decompressNitro(packed) : packed;
      const digest = fingerprint(stripTypeIconBorder(raw, member, true));
      return digest === resource.nativeFingerprint || digest === resource.expandedFingerprint;
    });
  } catch { return false; }
}
const title = (kind: Component) => kind === "icons" ? "Type Icons" : "Move Effectiveness Preview";
const profileFor = (v: Version, kind: Component) => kind === "icons" ? manifest.games[v] : manifest.moveGames[v];
export const BATTLE_TYPE_HUD_VERSION = manifest.version;
export type MoveHighlightColors = { superEffective: string; notVeryEffective: string; immune: string };
export const DEFAULT_MOVE_HIGHLIGHT_COLORS: MoveHighlightColors = { superEffective: "#f7d051", notVeryEffective: "#9eadc0", immune: "#ff4242" };
const COLOR_KEYS = ["superEffective", "notVeryEffective", "immune"] as const;
export function moveHighlightRgb555(color: string): number {
  if (!/^#[0-9a-f]{6}$/iu.test(color)) throw new Error("Choose a valid six-digit highlight color.");
  const rgb = Number.parseInt(color.slice(1), 16);
  return ((rgb >>> 19) & 31) | (((rgb >>> 11) & 31) << 5) | (((rgb >>> 3) & 31) << 10);
}
function readColors(code: Uint8Array, offset: number): MoveHighlightColors {
  return Object.fromEntries(COLOR_KEYS.map((key, i) => {
    const value = code[offset + i * 2]! | code[offset + i * 2 + 1]! << 8;
    const rgb = [0, 5, 10].map(shift => { const c = (value >>> shift) & 31; return ((c << 3) | (c >>> 2)).toString(16).padStart(2, "0"); });
    return [key, `#${rgb.join("")}`];
  })) as MoveHighlightColors;
}
type ConfigurableBuild = { colorOffset?: number; borderColorOffset?: number; bssSize?: number };
function matchesCode(rpm: RpmModule, build: ConfigurableBuild & { codeHex: string }): boolean {
  if (build.bssSize !== undefined && rpm.bssSize !== build.bssSize) return false;
  if (build.borderColorOffset !== undefined) {
    const at = build.borderColorOffset;
    if (at < 0 || at + 4 > rpm.code.length || readU32(rpm.code, at) > 0x7fff) return false;
    const code = hex(rpm.code);
    return code.length === build.codeHex.length && code.slice(0, at * 2) === build.codeHex.slice(0, at * 2)
      && code.slice((at + 4) * 2) === build.codeHex.slice((at + 4) * 2);
  }
  if (build.colorOffset === undefined) return hex(rpm.code) === build.codeHex;
  const offset = build.colorOffset;
  if (offset < 0 || offset + 6 > rpm.code.length || COLOR_KEYS.some((_, i) => (rpm.code[offset + i * 2 + 1]! & 0x80) !== 0)) return false;
  // Only the six RGB555 bytes may differ. Instructions and relocation sources
  // remain subject to the same exact verification as the bundled build.
  const code = hex(rpm.code);
  return code.length === build.codeHex.length && code.slice(0, offset * 2) === build.codeHex.slice(0, offset * 2)
    && code.slice((offset + 6) * 2) === build.codeHex.slice((offset + 6) * 2);
}
export type BattleTypeHudStatus = { supported: boolean; compatible: boolean; checked: boolean; installed: boolean;
  updateAvailable: boolean; canUninstall: boolean; pmcInstalled: boolean; message: string; dllPath?: string; legacyCombined?: boolean;
  borderColor?: string; colors?: MoveHighlightColors; iconVariant?: TypeIconVariant; graphicsProfile?: "retail" | "redux";
  /** Icon styles offered for this ROM, in display order. */
  iconVariants?: TypeIconVariant[] };
const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
const hash = async (bytes: Uint8Array) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes))));
function hookSize(rpm: RpmModule, r: RpmModule["relocations"][number]) {
  return r.target.type === "FULL_COPY" ? rpm.symbols[r.sourceSymbolIndex]?.size ?? 0
    : ["OFFSET", "OFFSET_REL31", "THUMB_BRANCH_LINK", "ARM_BRANCH_LINK", "ARM_BRANCH"].includes(r.target.type) ? 4 : 32;
}
function borderBuilds(version: Version): Record<string, Build> {
  if (version === "B" || version === "W") return Object.fromEntries(Object.entries(manifest.games[version].builds).map(([key, value]) =>
    [key, { ...value, borderColorOffset: borderManifest.bw1[version][key as keyof typeof borderManifest.bw1.B] }]));
  // Earlier border builds stay recognizable so their installs are offered the update.
  const game = borderManifest.games[version] as typeof borderManifest.games.W2 & { history?: Record<string, unknown> };
  return { ...Object.fromEntries(Object.entries(game.history ?? {}).map(([key, build]) => [key, build as Build])),
    ...Object.fromEntries(Object.values(game.variants).map(value => [value.version, value.build as unknown as Build])) };
}
function currentBorderVersions(version: Version): Set<string> {
  return version === "B2" || version === "W2" ? new Set(Object.values(borderManifest.games[version].variants).map(value => value.version)) : new Set();
}
function knownBuild(rpm: RpmModule, version: Version, kind: Component): string | undefined {
  if (rpm.metadata.PMCGameID !== version || rpm.symbols.some(s => s.attributes & 2)) return;
  const ordinary = kind === "icons" && version === "W2" ? { ...profileFor(version, kind)?.builds, ...reduxManifest.games.W2.builds as unknown as Record<string, Build> }
    : profileFor(version, kind)?.builds;
  const builds = kind === "icons" ? { ...ordinary, ...borderBuilds(version) } : ordinary;
  if (!builds || ((version === "B" || version === "W") && (rpm.metadata.PMCModulePriority !== 3 || rpm.baseAddress !== 0))) return;
  return Object.entries(builds).find(([v, build]) => rpm.metadata.PMCVersion === v && matchesCode(rpm, build)
    && rpm.relocations.length === build.relocations.length && build.relocations.every(r => rpm.relocations.filter(actual => {
      const symbol = rpm.symbols[actual.sourceSymbolIndex]; const expected = build.symbols[r.symbol];
      return actual.target.module === r.module && actual.target.address === r.address && actual.target.type === r.type
        && symbol?.address === expected?.address && symbol?.type === expected?.type && symbol?.attributes === expected?.attributes;
    }).length === 1))?.[0];
}
function iconVariantForBuild(version: Version, build: string): TypeIconVariant | undefined {
  const variants = manifest.games[version].variants;
  if (version === "B2" || version === "W2") {
    if (Object.hasOwn(borderBuilds(version), build)) return build.includes("-circular") ? "circular" : "letters";
  }
  if (version === "W2") {
    const reduxVariant = (Object.entries(reduxManifest.games.W2.variants) as [TypeIconVariant, { version: string }][]).find(([, value]) => value.version === build);
    if (reduxVariant) return reduxVariant[0];
  }
  const current = (Object.entries(variants) as [TypeIconVariant, { version: string }][]).find(([, value]) => value.version === build)?.[0];
  if (current) return current;
  if (/^0\.3\.\d+-solid(?:-redux)?$/u.test(build)) return "solid";
  if (/^0\.3\.\d+-circular(?:-redux)?$/u.test(build)) return "circular";
  if (/^0\.3\.\d+-chips(?:-redux)?$/u.test(build)) return "chips";
  const historical = /^0\.3\.(\d+)$/u.exec(build);
  if (historical) return Number(historical[1]) <= 11 ? "circular" : "letters";
  return build === "0.1.0" || build === "0.2.0" ? "circular" : undefined;
}
function getStatus(project: ProjectState, kind: Component, bytes = project.originalRomBytes): BattleTypeHudStatus {
  const status: BattleTypeHudStatus = { supported: false, compatible: false, checked: false, installed: false,
    updateAvailable: false, canUninstall: false, pmcInstalled: getPmcInstallStatus(project).installed,
    message: `${title(kind)} supports US Black, White, Black 2, and White 2 (revision 0).` };
  const v = project.session.baseVersion;
  if (!isVersion(v) || project.session.baseRom !== (v === "B" || v === "W" ? "BW" : "BW2")) return status;
  const profile = profileFor(v, kind); let rom: NintendoDSRom | undefined;
  try { if (bytes) rom = new NintendoDSRom(bytes, { fileData: "view" }); } catch { return { ...status, message: "Reload the ROM to check Battle HUD compatibility." }; }
  if (!profile || (rom?.idCode ?? project.romInfo.idCode) !== profile.rom_code) return status;
  if (rom && rom.data[0x1e] !== profile.revision) return { ...status, message: "Battle HUD requires English US revision 0." };
  if ((v === "B" || v === "W") && (!profileFor("B", kind)?.dsAccepted || !profileFor("W", kind)?.dsAccepted)) {
    return { ...status, message: `BW1 ${title(kind)} is awaiting DS gameplay and visual acceptance in Black and White.` };
  }
  status.supported = true;
  if (kind === "icons") status.graphicsProfile = v === "W2" && rom && hasReduxGraphics(project, rom) ? "redux" : "retail";
  const variants: HudProfile["variants"] = status.graphicsProfile === "redux" ? reduxManifest.games.W2.variants : manifest.games[v].variants;
  if (kind === "icons") status.iconVariants = (["letters", "circular", "solid", "chips"] as const).filter(variant => variants[variant] && (status.graphicsProfile === "redux" || ICON_URLS[variant][v]));
  let customBorder = false;
  for (const entry of listCodeInjectionDlls(project)) {
    const added = Object.keys(project.fileSystem?.additions ?? {}).find(p => p.toLowerCase() === entry.path.toLowerCase());
    const id = rom?.filenames.idOf(entry.path);
    const data = added ? project.fileSystem!.additions![added] : rom && id !== undefined ? getRomFileBytes(project, rom, id) : undefined;
    if (!data) return { ...status, message: `Reload the ROM to inspect ${entry.path}.` };
    let rpm: RpmModule;
    try { rpm = parseRpm(data, { allowedMagics: ["DLXF"] }); }
    catch { return { ...status, message: `Cannot check Battle HUD hook compatibility with ${entry.path}.` }; }
    const iconBuild = knownBuild(rpm, v, "icons");
    const moveBuild = knownBuild(rpm, v, "moves");
    const build = kind === "icons" ? iconBuild : moveBuild ?? (iconBuild === "0.2.0" ? iconBuild : undefined);
    if (build) {
      if (status.installed) return { ...status, canUninstall: false,
        message: "Multiple Battle HUD DLLs are present. Remove the duplicate before installing." };
      status.installed = true; status.dllPath = entry.path; status.legacyCombined = iconBuild === "0.2.0";
      if (kind === "icons" && iconBuild) {
        status.iconVariant = iconVariantForBuild(v, iconBuild);
        const at = borderBuilds(v)[iconBuild]?.borderColorOffset;
        if (at !== undefined) { status.borderColor = typeIconBorderHex(readU32(rpm.code, at)); customBorder = v === "B2" || v === "W2"; }
      }
      status.updateAvailable = kind === "icons"
        ? !Object.values(variants).some(variant => variant?.version === build) && !currentBorderVersions(v).has(build)
        : build !== profile.version;
      status.canUninstall = !status.legacyCombined && entry.target === "patches"
        && (kind === "moves" || !!rom) && !codeInjectionRemovalBlocker(project, rom, [entry.path]);
      if (kind === "icons" && v === "W2" && (Object.hasOwn(reduxManifest.games.W2.builds, build) || build.endsWith("-redux")) && status.graphicsProfile !== "redux") {
        return { ...status, canUninstall: false, message: "The installed Redux DLL requires its verified graphics profile. Reload matching artwork before updating or removing it." };
      }
      if (kind === "moves" && moveBuild) {
        const installed = manifest.moveGames[v]?.builds[moveBuild];
        if (installed?.colorOffset !== undefined) status.colors = readColors(rpm.code, installed.colorOffset);
      }
      continue;
    }
    if (iconBuild || moveBuild) continue; // Independently installed companion has disjoint hooks.
    if (/^(?:BattleTypeHud|TypeIcons(?:Circular|Solid|Chips)?|MoveEffectiveness)(?:B2|W2|B|W)(?:\.debug)?\.dll$/iu.test(entry.fileName)) return { ...status, message: `Unrecognized Battle HUD build: ${entry.path}.` };
    if (rpm.relocations.some(r => r.target.module !== "base" && profile.hooks.some(h => r.target.module === String(profile.overlay_id)
      && r.target.address < h.address + 4 && r.target.address + hookSize(rpm, r) > h.address))) {
      return { ...status, message: `Battle HUD conflicts with ${entry.path}. A required battle hook is already claimed.` };
    }
  }
  if (rom && kind === "icons" && status.canUninstall) {
    try { prepareIconRestoration(project, rom, profile, v, status.graphicsProfile === "redux"); }
    catch (error) { return { ...status, canUninstall: false, message: (error as Error).message }; }
  }
  if (rom) {
    status.checked = true;
    try {
      if (customBorder) {
        const id = rom.filenames.idOf(profile.graphicsArchive);
        if (id === undefined) throw new Error("Missing type-icon border graphics.");
        const archive = new NARC(getRomFileBytes(project, rom, id));
        for (const member of Object.keys(borderManifest.resources.retail)) if (Object.hasOwn(profile.resources, member)) {
          const packed = archive.files[Number(member)];
          if (!packed) return { ...status, canUninstall: false, message: "Missing type-icon border graphics." };
          const raw = packed[0] === 16 || packed[0] === 17 ? decompressNitro(packed) : packed;
          if (stripTypeIconBorder(raw, member, status.graphicsProfile === "redux").length === raw.length)
            return { ...status, canUninstall: false, message: `Unrecognized type-icon border graphics in member ${member}.` };
        }
      }
      const overlays = loadOverlayTable(project.patches?.arm9OverlayTable ?? rom.arm9OverlayTable,
        (_id, fileId) => getRomFileBytes(project, rom!, fileId), new Set([...profile.signatures.map(s => s.segment), profile.overlay_id].filter(id => id !== 0)));
      const checks = [...profile.signatures, ...(customBorder ? borderManifest.games[v as "B2" | "W2"].signatures : []), ...profile.hooks.map(h => ({ ...h, segment: profile.overlay_id }))];
      for (const s of checks) {
        const overlay = overlays.get(s.segment);
        const base = s.segment === 0 ? rom.arm9RamAddress : overlay?.ramAddress ?? 0;
        const offset = s.address - base;
        const candidates = s.segment === 0 ? [decompressCode(rom.arm9), project.arm9]
          : [overlay?.data, project.overlays[s.segment] ?? overlay?.data];
        if (candidates.some(data => !data || offset < 0 || hex(data.subarray(offset, offset + s.bytes.length / 2)) !== s.bytes)) {
          return { ...status, message: `Battle HUD compatibility failed at ${s.name}, 0x${s.address.toString(16)}.` };
        }
      }
    } catch { return { ...status, message: "Could not read the battle code for compatibility checks." }; }
  }
  status.compatible = true;
  status.message = status.legacyCombined ? `The combined patch is installed. Replace it with ${title(kind)} only, then install the other patch separately if wanted.`
    : status.updateAvailable ? `A ${title(kind)} update is available.`
    : status.installed ? kind === "icons" && status.iconVariant
      ? `${title(kind)} (${variants[status.iconVariant]?.label ?? status.iconVariant}) is installed.`
      : `${title(kind)} is installed.`
      : `${title(kind)} installs independently. PMC is installed automatically if needed.`;
  return status;
}
async function installHud(project: ProjectState, kind: Component, colors?: MoveHighlightColors, iconVariant: TypeIconVariant = "letters", borderColor?: string) {
  if (borderColor !== undefined) typeIconBorderRgb555(borderColor);
  const chosenColors = colors ? COLOR_KEYS.map(key => moveHighlightRgb555(colors[key])) : undefined;
  const bytes = project.originalRomBytes ?? await loadActiveRomBytes();
  if (!bytes) throw new Error("Reload the ROM before installing Battle HUD.");
  const status = getStatus(project, kind, bytes);
  if (!status.supported || !status.compatible) throw new Error(status.message);
  const v = project.session.baseVersion as Version; const profile = profileFor(v, kind)!;
  const redux = kind === "icons" && status.graphicsProfile === "redux";
  const variants: HudProfile["variants"] = redux ? reduxManifest.games.W2.variants : manifest.games[v].variants;
  const variant = kind === "icons" ? variants[iconVariant] : undefined;
  if (kind === "icons" && !variant) throw new Error(`${title(kind)} has no ${iconVariant} style for this ROM.`);
  const selectedBorder = typeIconVariantHasBorder(iconVariant) ? borderColor ?? status.borderColor : undefined;
  const borderKey = iconVariant + (redux ? "-redux" : "");
  const extra = kind === "icons" && selectedBorder !== undefined && typeIconBorderRgb555(selectedBorder) !== 0x0842 && (v === "B2" || v === "W2")
    ? (borderManifest.games[v].variants as Record<string, typeof borderManifest.games.W2.variants.letters>)[borderKey] : undefined;
  if (extra) {
    const rom = new NintendoDSRom(bytes), arm = project.arm9.length ? project.arm9 : decompressCode(rom.arm9);
    for (const signature of borderManifest.games[v as "B2" | "W2"].signatures) {
      const at = signature.address - rom.arm9RamAddress;
      if (hex(arm.subarray(at, at + signature.bytes.length / 2)) !== signature.bytes) throw new Error(`Type icon border compatibility failed at ${signature.name}.`);
    }
  }
  const panelEdits: { fileId: number; member: number; bytes: Uint8Array }[] = [];
  // Check native assets and the new DLL before staging PMC or changing files.
  if (Object.keys(profile.resources).length) {
    const rom = new NintendoDSRom(bytes); const id = rom.filenames.idOf(profile.graphicsArchive);
    if (id === undefined) throw new Error("Battle graphics archive is missing.");
    const archive = new NARC(getRomFileBytes(project, rom, id));
    for (const [member, expected] of Object.entries(profile.resources)) {
      const packed = archive.files[Number(member)];
      if (!packed) throw new Error(`Unsupported Battle HUD graphics/palette member ${member}.`);
      const packedRaw = packed[0] === 0x10 || packed[0] === 0x11 ? decompressNitro(packed) : packed;
      const raw = (v === "B2" || v === "W2") ? stripTypeIconBorder(packedRaw, member, redux) : packedRaw;
      const digest = await hash(raw);
      const key = member as keyof typeof battleTypeHudPanelExpansion;
      const reduxChange = reduxManifest.panelExpansion[key as keyof typeof reduxManifest.panelExpansion];
      const expansion = redux ? reduxChange : battleTypeHudPanelExpansion[key];
      const localized = v === "W2" || v === "B2" ? localizedAssetVariant(v, profile.graphicsArchive, Number(member), digest) : undefined;
      const isLocalized = !!localized && (digest === localized.nativeSha256 || digest === localized.expandedSha256);
      const expandedHash = isLocalized ? localized?.expandedSha256 : expansion?.patchedSha256;
      const accepted = redux ? digest === reduxResources[member]?.nativeSha256 || digest === reduxResources[member]?.expandedSha256
        : digest === expected || digest === expansion?.patchedSha256 || battleTypeHudPanelExpansion[key]?.previous.some(v => v.patchedSha256 === digest) || isLocalized;
      if (!accepted) throw new Error(`Unsupported Battle HUD graphics/palette member ${member}.`);
      let desired = raw;
      if (expansion && digest !== expandedHash) {
        const expanded = transformBattleTypeHudPanel(raw, key, false, expansion);
        if (await hash(expanded) !== expandedHash) throw new Error(`Type Icons panel expansion failed verification for member ${member}.`);
        desired = expanded;
      }
      if (extra) {
        desired = addTypeIconBorder(desired, member, redux);
        const change = typeIconBorderChange(member, redux);
        if (change && await hash(desired) !== change.patchedSha256) throw new Error(`Type icon border graphics failed verification for member ${member}.`);
      }
      if (hex(desired) !== hex(packedRaw)) panelEdits.push({ fileId: id, member: Number(member), bytes: desired });
    }
  }
  if (await hash(bytes) === "8279bed45bde3d0f9e0309d29d4246fd695a5c5d6fa55346c401c0bbc7043b50") {
    throw new Error("This Cascade build has insufficient PMC space. Use a non-Cascade ROM or the creator's optimized build.");
  }
  const assetUrl = extra ? (BORDER_URLS[v as "B2" | "W2"] as Record<string, URL>)[borderKey] : kind === "icons" ? redux ? REDUX_ICON_URLS[iconVariant] : ICON_URLS[iconVariant][v] : URLS.moves[v];
  if (!assetUrl) throw new Error(`No ${title(kind)} build is available for ${v}.`);
  const response = await fetch(assetUrl);
  if (!response.ok) throw new Error(`Could not load Battle HUD (${response.status}).`);
  const dll = new Uint8Array(await response.arrayBuffer());
  const expectedVersion = extra?.version ?? variant?.version ?? profile.version;
  const expectedHash = extra?.dllSha256 ?? variant?.dllSha256 ?? profile.dllSha256;
  if (await hash(dll) !== expectedHash || knownBuild(parseRpm(dll, { allowedMagics: ["DLXF"] }), v, kind) !== expectedVersion) throw new Error("The bundled Battle HUD DLL failed verification.");
  if (kind === "icons" && selectedBorder !== undefined && (v === "B" || v === "W" || extra)) {
    const build = borderBuilds(v)[expectedVersion];
    if (build?.borderColorOffset === undefined) throw new Error("This icon style has no configurable border.");
    const header = readU32(dll, 8), info = header + readU32(dll, header + 8);
    const at = readU32(dll, info + 16) + build.borderColorOffset;
    const color = typeIconBorderRgb555(selectedBorder);
    writeU16(dll, at, color); writeU16(dll, at + 2, 0);
    if (knownBuild(parseRpm(dll, { allowedMagics: ["DLXF"] }), v, kind) !== expectedVersion) throw new Error("The customized type-icon DLL failed verification.");
  }
  if (kind === "moves") {
    const build = (profile.builds as Record<string, ConfigurableBuild>)[profile.version];
    if (build?.colorOffset === undefined) throw new Error("This move-preview build has no verified color table.");
    const selected = chosenColors ?? COLOR_KEYS.map(key => moveHighlightRgb555((status.colors ?? DEFAULT_MOVE_HIGHLIGHT_COLORS)[key]));
    const header = readU32(dll, 8), info = header + readU32(dll, header + 8);
    const offset = readU32(dll, info + 16) + build.colorOffset;
    selected.forEach((color, i) => writeU16(dll, offset + i * 2, color));
    if (knownBuild(parseRpm(dll, { allowedMagics: ["DLXF"] }), v, kind) !== profile.version) throw new Error("The customized move-preview DLL failed verification.");
  }
  const staged: ProjectState = { ...project, originalRomBytes: bytes, arm9: project.arm9.slice(),
    overlays: Object.fromEntries(Object.entries(project.overlays).map(([id, data]) => [id, data?.slice()])),
    fileSystem: structuredClone(project.fileSystem), codeInjection: structuredClone(project.codeInjection),
    patches: structuredClone(project.patches), actionChangelog: structuredClone(project.actionChangelog) };
  if (!getPmcInstallStatus(staged).installed) await installBundledPmc(staged);
  const name = status.dllPath?.split("/").pop() ?? `${kind === "icons" ? "TypeIcons" : "MoveEffectiveness"}${v}.dll`;
  const result = stageCodeInjectionDll(staged, name, dll, "patches", bytes);
  const rom = new NintendoDSRom(bytes);
  for (const edit of panelEdits) replaceNarcFile(staged, rom, edit.fileId, edit.member, edit.bytes);
  const detail = variant ? ` (${variant.label}${redux ? "; Redux" : ""})` : "";
  recordGenericChange(staged, "code_injection", `${title(kind)}${detail} installed.`, title(kind), { key: `code-injection:${kind}` });
  Object.assign(project, { originalRomBytes: bytes, arm9: staged.arm9, arm9Dirty: staged.arm9Dirty, overlays: staged.overlays,
    fileSystem: staged.fileSystem, codeInjection: staged.codeInjection, patches: staged.patches, actionChangelog: staged.actionChangelog });
  return result;
}
function prepareIconRestoration(project: ProjectState, rom: NintendoDSRom, profile: HudProfile, version: Version, redux: boolean) {
  const restored: { member: number; bytes: Uint8Array }[] = [];
  const fileId = rom.filenames.idOf(profile.graphicsArchive);
  if (fileId === undefined) throw new Error("The Type Icons graphics archive is missing.");
  const archive = new NARC(getRomFileBytes(project, rom, fileId));
  for (const [member, retailDigest] of Object.entries(profile.resources)) {
    const key = member as keyof typeof battleTypeHudPanelExpansion;
    const change = redux ? reduxManifest.panelExpansion[key as keyof typeof reduxManifest.panelExpansion] : battleTypeHudPanelExpansion[key];
    const packed = archive.files[Number(member)];
    if (!packed) throw new Error(`Type Icons graphics member ${member} is missing.`);
    const packedRaw = packed[0] === 0x10 || packed[0] === 0x11 ? decompressNitro(packed) : packed;
    const raw = stripTypeIconBorder(packedRaw, member, redux);
    const hasBorder = raw.length !== packedRaw.length;
    if (!change && !hasBorder) continue;
    const isNative = (digest: string) => redux ? digest === reduxResources[member]?.nativeSha256
      : digest === retailDigest || ((version === "B2" || version === "W2")
        && digest === localizedAssetVariant(version, profile.graphicsArchive, Number(member), digest)?.nativeSha256);
    const native = change && !isNative(sha256Hex(raw)) ? transformBattleTypeHudPanel(raw, key, true, change) : raw;
    if (!isNative(sha256Hex(native))) throw new Error(`Type Icons graphics member ${member} could not be restored safely.`);
    if (native !== raw || hasBorder) restored.push({ member: Number(member), bytes: native });
  }
  return { fileId, restored };
}

export function uninstallBattleTypeHud(project: ProjectState): void {
  const status = getStatus(project, "icons");
  if (!status.canUninstall || !status.dllPath || !project.originalRomBytes) throw new Error("The installed Type Icons module and graphics could not be verified for removal.");
  const rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
  const version = project.session.baseVersion as Version;
  const { fileId, restored } = prepareIconRestoration(project, rom, profileFor(version, "icons")!, version, status.graphicsProfile === "redux");
  removeOwnedCodeInjectionFiles(project, [status.dllPath], rom);
  for (const edit of restored) replaceNarcFile(project, rom, fileId, edit.member, edit.bytes);
  recordGenericChange(project, "code_injection", "Type Icons removed.", title("icons"), { key: "code-injection:icons" });
}

export function uninstallMoveEffectiveness(project: ProjectState): void {
  const status = getStatus(project, "moves");
  const path = status.dllPath;
  if (!status.canUninstall || !path) throw new Error("Only a recognized standalone Move Effectiveness Preview DLL can be removed.");
  removeOwnedCodeInjectionFiles(project, [path]);
  recordGenericChange(project, "code_injection", "Move Effectiveness Preview removed.", title("moves"), { key: "code-injection:moves" });
}

export const getBattleTypeHudStatus = (project: ProjectState, bytes = project.originalRomBytes) => getStatus(project, "icons", bytes);
export const getMoveEffectivenessStatus = (project: ProjectState, bytes = project.originalRomBytes) => getStatus(project, "moves", bytes);
export const installBattleTypeHud = (project: ProjectState, variant: TypeIconVariant = "letters", borderColor?: string) => installHud(project, "icons", undefined, variant, borderColor);
export const installMoveEffectiveness = (project: ProjectState, colors?: MoveHighlightColors) => installHud(project, "moves", colors);
