import shardManifest from "../assets/codeinjection/teraShardManifest.json";
import { requireAnimationAccess } from "./aiFeatureAccess";
import manifest from "../assets/codeinjection/trainingItemsManifest.json";
import { readU16, writeU16 } from "../nds/binary";
import { NintendoDSRom } from "../nds/rom";
import { sha256Hex } from "../nds/sha256";
import { recordGenericChange } from "./actionChangelog";
import { loadCodeInjectionNarcs } from "./codeInjectionInstall";
import { NATURES } from "./constants";
import {
  expandedItemArticle, getItemExpansionStatus, hydrateItemExpansionFromRom, ITEM_CAPACITY, itemExpansionVersion, itemFamily, materializeItemExpansionTables,
  stageItemExpansion,
} from "./itemExpansionModel";
import { writeExpandedItemIcons } from "./itemSpriteModel";
import { getOverlayInfo, getOverlayWorkingBytes } from "./overlayEditModel";
import { listCodeInjectionDlls, readCodeInjectionFile, stageCodeInjectionDll } from "./pmcModel";
import { markDirty, type ProjectState } from "./projectStore";
import { parseRpm } from "./rpm";
import { commitTextBank, getTextBank, parseTextEntryId } from "./textModel";

const GAMES = {
  B: { rom: "IRBO", dialog: 157, url: new URL("../assets/codeinjection/PokewebTrainingItemsB.dll", import.meta.url), ...manifest.B },
  W: { rom: "IRAO", dialog: 157, url: new URL("../assets/codeinjection/PokewebTrainingItemsW.dll", import.meta.url), ...manifest.W },
  B2: { rom: "IREO", dialog: 178, url: new URL("../assets/codeinjection/PokewebTrainingItemsB2.dll", import.meta.url), ...manifest.B2 },
  W2: { rom: "IRDO", dialog: 178, url: new URL("../assets/codeinjection/PokewebTrainingItemsW2.dll", import.meta.url), ...manifest.W2 },
};
type Profile = typeof GAMES[keyof typeof GAMES];

export const TRAINING_ITEMS = [
  ...NATURES.map(nature => ({ name: `${nature} Mint`, description: `Changes a Pokémon’s\\nnature to ${nature}.` })),
  { name: "Silver Bottle Cap", description: "Maxes out the IV of one\\nstat you choose." },
  { name: "Gold Bottle Cap", description: "Maxes out all six IVs." },
  { name: "Ability Capsule", description: "Swaps a Pokémon’s regular\\nAbility for its other one." },
  { name: "Ability Patch", description: "Grants a Hidden Ability.\\nUse again to restore the\\nfirst regular Ability." },
];
const DIALOG = [
  "Which stat?\\nIts IV will reach 31.",
  "Use this item?",
  "The item took effect!",
  "It won’t have any effect.",
  "HP", "Attack", "Defense", "Sp. Atk", "Sp. Def", "Speed", "Cancel",
];
// Keep the fixed Mega Stone region available regardless of installation order.
const FIRST_SLOT = 781;
const CONFIG_SIZE = 8 + TRAINING_ITEMS.length * 2;
const RUNTIME_VERSION = 3;
const pathOf = (profile: Profile) => `patches/${profile.fileName}`;
const profileFor = (project: ProjectState) => {
  const version = itemExpansionVersion(project);
  return version && GAMES[version];
};

function configOffset(bytes: Uint8Array): number {
  for (let offset = 0; offset <= bytes.length - CONFIG_SIZE; offset += 4) {
    if (bytes[offset] === 0x50 && bytes[offset + 1] === 0x57 && bytes[offset + 2] === 0x54
      && bytes[offset + 3] === 0x52) return offset;
  }
  return -1;
}

function shardProfile(profile:Profile) {
  return profile === GAMES.W2 ? shardManifest.W2 : profile === GAMES.B2 ? shardManifest.B2 : undefined;
}
function installedConfig(bytes: Uint8Array, profile: Profile) {
  const offset = configOffset(bytes);
  if (offset < 0) return undefined;
  const version = readU16(bytes, offset + 4);
  const variant = shardProfile(profile);
  const hasShards = version === RUNTIME_VERSION && variant?.size === bytes.length;
  const asset = hasShards ? variant : version === RUNTIME_VERSION ? profile : profile.previous.find(candidate => candidate.version === version);
  if (!asset || bytes.length !== asset.size) return undefined;
  const ids = TRAINING_ITEMS.map((_, index) => readU16(bytes, offset + 8 + 2 * index));
  const shards = hasShards ? Array.from({length:18},(_,i)=>readU16(bytes,offset+CONFIG_SIZE+2*i)).filter(Boolean) : [];
  const shardOnly = hasShards && ids.every(id=>!id);
  const used = [...(shardOnly ? [] : ids),...shards];
  if ((hasShards && shards.length<17) || new Set(used).size!==used.length || used.some(id => id < FIRST_SLOT || id >= ITEM_CAPACITY)) return undefined;
  const normalized = new Uint8Array(bytes);
  normalized.fill(0, offset + 6, offset + CONFIG_SIZE + (hasShards ? 36 : 0));
  if (sha256Hex(normalized) !== asset.sha256) return undefined;
  return { version, ids, shards, shardOnly, firstMessage: readU16(bytes, offset + 6) };
}

/** Check the effective Training Items DLL before adding Battle Counters or exporting both. */
export function trainingItemsCounterConflict(project: ProjectState, rom: NintendoDSRom): string | undefined {
  const profile = profileFor(project);
  if (!profile) return;
  const bytes = readCodeInjectionFile(project, rom, pathOf(profile));
  if (!bytes?.length) return;
  const config = installedConfig(bytes, profile);
  // v1 wrote the native ability fields only. v2 used the KO counter's low byte.
  if (!config || config.version === 2) return "Update Training Items before using it with Battle Counters.";
}

export function getTrainingItemsStatus(project: ProjectState): "available" | "installed" | "update" | "incompatible" {
  const profile = profileFor(project);
  if (!profile || !project.originalRomBytes || project.romInfo?.idCode !== profile.rom || project.originalRomBytes[30] !== 0) return "incompatible";
  if (!listCodeInjectionDlls(project).some(module => module.path.toLowerCase() === pathOf(profile).toLowerCase())) return "available";
  try {
    const bytes = readCodeInjectionFile(project, new NintendoDSRom(project.originalRomBytes, { fileData: "view" }), pathOf(profile));
    const config = bytes && installedConfig(bytes, profile);
    return config?.shardOnly ? "available" : config ? config.version < RUNTIME_VERSION ? "update" : "installed" : "incompatible";
  } catch {
    return "incompatible";
  }
}

/**
 * The installed runtime's verified configuration: its version (3 keeps the PK5 ability slot at 0x86, 2 at 0x43) and the
 * 29 item IDs it was given. Undefined when the ROM has no recognized Training Items runtime.
 */
export function readInstalledTrainingItems(project: ProjectState): { version: number; ids: number[] } | undefined {
  const profile = profileFor(project);
  if (!profile || !project.originalRomBytes) return undefined;
  if (!listCodeInjectionDlls(project).some(module => module.path.toLowerCase() === pathOf(profile).toLowerCase())) return undefined;
  try {
    const bytes = readCodeInjectionFile(project, new NintendoDSRom(project.originalRomBytes, { fileData: "view" }), pathOf(profile));
    const config = bytes && installedConfig(bytes, profile);
    return config && !config.shardOnly ? { version: config.version, ids: config.ids } : undefined;
  } catch {
    return undefined;
  }
}

function configureRuntime(bytes: Uint8Array, ids: readonly number[], firstMessage: number): void {
  const offset = configOffset(bytes);
  if (offset < 0 || readU16(bytes, offset + 4) !== RUNTIME_VERSION) {
    throw new Error("Invalid Training Items runtime configuration.");
  }
  writeU16(bytes, offset + 6, firstMessage);
  ids.forEach((id, index) => writeU16(bytes, offset + 8 + 2 * index, id));
}

function checkBindings(project: ProjectState, rom: NintendoDSRom, profile: Profile): void {
  const segments = new Map<string, { base: number; data: Uint8Array }>([["ARM9", { base: rom.arm9RamAddress, data: project.arm9 }]]);
  for (const check of profile.checks) {
    let segment = segments.get(check.segment);
    if (!segment) {
      const info = getOverlayInfo(project, rom, Number(check.segment));
      if (!info) throw new Error("The native Training Items party menu is missing.");
      segment = { base: info.ramAddress, data: getOverlayWorkingBytes(project, rom, info.overlayId) };
      segments.set(check.segment, segment);
    }
    const at = check.address - segment.base;
    const actual = segment.data.subarray(at, at + check.bytes.length / 2);
    if (at < 0 || Array.from(actual, byte => byte.toString(16).padStart(2, "0")).join("") !== check.bytes) {
      throw new Error(`The ROM changes a native Training Items dependency at 0x${check.address.toString(16)}.`);
    }
  }
  for (const module of listCodeInjectionDlls(project)) {
    if (module.target !== "patches" || module.path.toLowerCase() === pathOf(profile).toLowerCase()) continue;
    const bytes = readCodeInjectionFile(project, rom, module.path);
    if (!bytes?.length) continue;
    let rpm;
    try { rpm = parseRpm(bytes, { allowedMagics: ["DLXF"] }); } catch { continue; }
    for (const { target, sourceSymbolIndex } of rpm.relocations) {
      const at = target.address & ~1;
      const size = target.type === "FULL_COPY" ? rpm.symbols[sourceSymbolIndex]?.size ?? 0
        : target.type === "THUMB_BRANCH_SAFESTACK" ? 16 : target.type === "THUMB_BRANCH" ? 12 : 4;
      if (profile.targets.some(site => site.segment === target.module && at < Number(site.address) + 4 && at + size > Number(site.address))) {
        throw new Error(`Training Items conflicts with the party menu hook in ${module.fileName}.`);
      }
    }
  }
}

function appendPartyDialog(project: ProjectState, profile: Profile): number {
  const dialog = getTextBank(project, "message_texts", profile.dialog);
  if (!dialog.length) throw new Error("The native party menu text bank is missing.");
  const rows = dialog.map(([id]) => parseTextEntryId(id));
  const firstMessage = Math.max(...rows.map(row => row.entry)) + 1;
  if (firstMessage + DIALOG.length > 0xffff) throw new Error("The party menu text bank is full.");
  const blockCount = Math.max(...rows.map(row => row.block)) + 1;
  for (let block = 0; block < blockCount; block++) {
    DIALOG.forEach((line, index) => dialog.push([`${block}_${firstMessage + index}`, line, 0]));
  }
  commitTextBank(project, "message_texts", profile.dialog);
  return firstMessage;
}

/** Install on a transaction staged by installCodeInjectionPatch. Returns assigned ROM item IDs in pack order. */
export async function stageTrainingItems(project: ProjectState): Promise<number[]> {
  const profile = profileFor(project);
  if (!profile || !project.originalRomBytes || project.romInfo?.idCode !== profile.rom || project.originalRomBytes[30] !== 0) {
    throw new Error("Training Items supports US revision-0 Black, White, Black 2 and White 2.");
  }
  const rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
  const existing = readCodeInjectionFile(project, rom, pathOf(profile));
  const installed = existing?.length ? installedConfig(existing, profile) : undefined;
  if (existing?.length && !installed) throw new Error("The installed Training Items runtime is unrecognized.");
  if (installed?.version === RUNTIME_VERSION && !installed.shardOnly) return installed.ids;
  // Updates reuse the existing item data, dialogue and icons. Only a fresh pack needs Item Expansion staging.
  if (!installed || installed.shardOnly) {
    hydrateItemExpansionFromRom(project, rom);
    const expansion = getItemExpansionStatus(project);
    if (!expansion.compatible) throw new Error(expansion.message);
    if (!expansion.installed || !expansion.complete || expansion.updateAvailable) await stageItemExpansion(project);
    loadCodeInjectionNarcs(project, rom, ["items", "message_texts"]);
  }
  checkBindings(project, rom, profile);

  const [response, iconResponse] = await Promise.all([
    installed?.shardOnly ? new Response(existing!.slice()) : fetch(profile.url),
    installed && !installed.shardOnly ? undefined : fetch(new URL("../assets/codeinjection/trainingItemIcons.bin", import.meta.url)),
  ]);
  if (!response.ok || (iconResponse && !iconResponse.ok)) throw new Error("Could not load the Training Items pack.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!installed?.shardOnly && sha256Hex(bytes) !== profile.sha256) throw new Error("The bundled Training Items runtime failed its integrity check.");
  if (installed && !installed.shardOnly) {
    configureRuntime(bytes, installed.ids, installed.firstMessage);
    stageCodeInjectionDll(project, profile.fileName, bytes, "patches", project.originalRomBytes);
    recordGenericChange(project, "code_injection", "Updated Training Items to store ability choices separately from Battle Counters.", "Training Items", { key: "code-injection:training-items" });
    return installed.ids;
  }
  const store = project.narcs.items!;
  const banks = Object.values(itemFamily(project).textBanks).map(id => ({ id, entries: getTextBank(project, "message_texts", id) }));
  const ids: number[] = [];
  for (let id = ITEM_CAPACITY - 1; id >= FIRST_SLOT && ids.length < TRAINING_ITEMS.length; id--) {
    const edited = store.dirty.has(id) && Object.values(store.records.get(id)?.raw ?? {}).some(value => value !== 0);
    if (edited || !store.rawFiles[id]?.length || store.rawFiles[id].some(byte => byte !== 0)
      || project.codeInjection?.itemExpansion?.icons?.[id]
      || banks.some(({ entries }) => !entries[id] || !["", "???"].includes(entries[id][1]))) continue;
    ids.push(id);
  }
  if (ids.length !== TRAINING_ITEMS.length) throw new Error("Training Items needs 29 unused item slots above the Mega Stone range.");
  ids.reverse();

  const firstMessage = installed?.firstMessage ?? appendPartyDialog(project, profile);

  for (const [index, id] of ids.entries()) {
    const item = TRAINING_ITEMS[index];
    const data = store.rawFiles[id];
    writeU16(data, 8, 0x009f); // Medicine, no battle pocket.
    data[10] = 1; // Opens the party menu when used from the Bag.
    data[14] = 1; // Match other consumable field items.
    data[15] = 1; // Medicine sort order.
    store.records.delete(id);
    markDirty(project, "items", id);
    const text = [item.description, item.name, expandedItemArticle(item.name), `${item.name}s`];
    banks.forEach(({ entries }, bank) => { entries[id][1] = text[bank]; });
  }
  for (const { id } of banks) commitTextBank(project, "message_texts", id);
  configureRuntime(bytes, ids, firstMessage);
  writeExpandedItemIcons(project, project.originalRomBytes, ids, new Uint8Array(await iconResponse!.arrayBuffer()));
  stageCodeInjectionDll(project, profile.fileName, bytes, "patches", project.originalRomBytes);
  materializeItemExpansionTables(project, rom);
  recordGenericChange(project, "code_injection", "Installed 25 nature mints, two Bottle Caps, Ability Capsule and Ability Patch.", "Training Items", { key: "code-injection:training-items" });
  return ids;
}


// Reuse the one native party selection hook. A shards-only install leaves
// all 29 optional training slots empty until the training pack is added.
export function hasShardMenu(project: ProjectState, shards: number[], rom?: NintendoDSRom): boolean {
  const profile = profileFor(project);
  if (!profile || !shardProfile(profile)) return false;
  const bytes = readCodeInjectionFile(project, rom, pathOf(profile));
  const current = bytes && installedConfig(bytes, profile);
  return current?.shards.length === shards.length && shards.every((id, i) => current.shards[i] === id);
}

export async function stageShardMenu(project: ProjectState, shards: number[]) {
  requireAnimationAccess();
  const profile = profileFor(project);
  const asset = profile && shardProfile(profile);
  if (!profile || !asset || !project.originalRomBytes || shards.length<17 || shards.length>18) throw Error("Invalid shard menu profile.");
  const rom = new NintendoDSRom(project.originalRomBytes, {fileData:"view"});
  checkBindings(project,rom,profile);
  const old = readCodeInjectionFile(project,rom,pathOf(profile));
  const previous = old?.length ? installedConfig(old,profile) : undefined;
  if (old?.length && !previous) throw Error("Unrecognized Training Items runtime.");
  const url = profile===GAMES.W2 ? new URL("../assets/codeinjection/PokewebShardsW2.dll",import.meta.url)
    : new URL("../assets/codeinjection/PokewebShardsB2.dll",import.meta.url);
  const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
  if (sha256Hex(bytes)!==asset.sha256) throw Error("Invalid Tera Shard module.");
  const first = previous?.firstMessage ?? appendPartyDialog(project, profile);
  configureRuntime(bytes, [...(previous?.ids ?? TRAINING_ITEMS.map(() => 0)), ...shards], first);
  stageCodeInjectionDll(project,profile.fileName,bytes,"patches",project.originalRomBytes);
}
