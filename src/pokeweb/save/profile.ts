/**
 * Which Pokeweb patches own which save bytes. Evidence comes from the ROM (Pokeweb's own install checks) and from the
 * save (markers some patches write). A feature is "owned" when either proves it, "absent" when the ROM shows it isn't
 * installed and the save has no sign of it, and "unknown" otherwise. Fields of unknown features stay read-only.
 * Conflicts (a save with a patch's mark and a ROM without the patch) are reported, never resolved silently.
 *
 * Variants: data-edit hacks such as White 2 Redux keep the vanilla save structure, so they get the retail profile plus
 * whatever the ROM has installed. The one save difference such a ROM can carry is the Redux Repel module (also used by
 * other hacks), which keeps the Repel option in saved flag 3063; it's found by its exact code, as Pokeweb finds it.
 * Boundless Black and White2Upgrade saves aren't supported, so those ROMs open the save read-only.
 */
import { getBattleLogInstallStatus } from "../battleLogModel";
import { getCGearQuickActionsStatus } from "../cgearQuickActionsModel";
import { findReduxRepel } from "../cgearReduxModel";
import reduxManifest from "../../assets/codeinjection/cgearQuickActionsReduxManifest.json";
import { getAutorunStatus, hasLegacyAutorunConfig } from "../autorunModel";
import { getDebugSaveFlagStatus } from "../debugSaveFlagModel";
import { frostbiteSnowStatus } from "../frostbiteSnowModel";
import { isItemExpansionInstalled } from "../itemExpansionModel";
import { getLevelCapsStatus } from "../levelCapsModel";
import { isMegaEvolutionInstalled } from "../megaEvolutionModel";
import { detectMoveExpansionPatch } from "../moveExpansionPatch";
import { getFiveBoxPmcStatus } from "../pmcModel";
import { getSpeciesExpansionStatus } from "../speciesExpansionModel";
import { getTrainerLevelCapsStatus } from "../trainerLevelCapsModel";
import { readInstalledTrainingItems } from "../trainingItemsModel";
import { listCodeInjectionDlls } from "../pmcModel";
import { BLOCKS, GAME_NAMES, type SaveDocument } from "./document";
import { readBattleLog } from "./battleLog";
import { readQuickActions } from "./cgear";
import { EventWork } from "./eventWork";
import type { RomContext } from "./romContext";
import { u32 } from "./bytes";

export type FeatureId =
  | "itemExpansion" | "trainingItems" | "megaEvolution" | "battleLog" | "battleCounters" | "speciesExpansion"
  | "following" | "autorun" | "autorunLegacy" | "quickActions" | "fiveBox" | "levelCaps" | "season" | "debugFlag"
  | "frostbite" | "moveExpansion";

export type Evidence = { source: "save" | "rom" | "user"; text: string };
export type FeatureStatus = "owned" | "absent" | "unknown";
export type Feature = { id: FeatureId; name: string; status: FeatureStatus; version?: number | string; evidence: Evidence[]; conflict?: string; affects: string };
export type RomProfile = "retail" | "boundless" | "white2upgrade";
export type Profile = {
  features: Record<FeatureId, Feature>;
  romProfile: RomProfile;
  /** Why the whole save opens read-only, when it does. */
  readOnly?: string;
  /** Problems with the ROM and save pairing. */
  mismatches: string[];
  notes: string[];
  /** Feature-owned values: the Debug Save Flag's flag, Training Items' item IDs. */
  debugFlag?: number;
  trainingItemIds?: number[];
  /**
   * Where the ROM keeps its "use another Repel" option: saved flag 3063 (`0x0BF7`) with the Redux Repel module (White 2
   * Redux and hacks that carry the same module, with or without Quick Actions), or options bit 12 with Pokeweb's Black 2
   * / White 2 Quick Actions. Undefined when the ROM has neither (Black / White Quick Actions keeps it in its own record).
   */
  repel?: { kind: "options"; bit: 12; source: string } | { kind: "flag"; flag: number; source: string };
};

export type Answers = Partial<Record<FeatureId, "owned" | "absent">>;

const NAMES: Record<FeatureId, [string, string]> = {
  itemExpansion: ["Item Expansion", "The Bag's layout, held items above the retail item list"],
  trainingItems: ["Training Items", "A Pokémon's chosen ability slot"],
  megaEvolution: ["Mega Evolution", "Mega Stones and the Mega Ring in the Bag"],
  battleLog: ["Trainer Battle Log", "The battle history in blocks 29–31"],
  battleCounters: ["Battle Counters", "Each Pokémon's KO, brought and used counts"],
  speciesExpansion: ["Species Expansion", "Added species and the Pokédex's extended lists"],
  following: ["Following Pokémon", "The Following option and each Pokémon's claimed gifts"],
  autorun: ["Autorun", "The Autorun option (options bit 13)"],
  autorunLegacy: ["Autorun 1.0", "Options bit 12, shared with Quick Actions' Repel"],
  quickActions: ["C-Gear Quick Actions", "Button positions and the Repel option"],
  fiveBox: ["Five-Box Mode", "Which PC boxes the game keeps"],
  levelCaps: ["Hard Level Caps", "The level cap in work 0x401F"],
  season: ["Persistent season", "The season kept in work 0x41AE"],
  debugFlag: ["Debug Save Flag", "One flag the ROM's debug toggle sets"],
  frostbite: ["Frostbite", "Freeze reads as Frostbite"],
  moveExpansion: ["Move Expansion", "Move IDs above the retail list"],
};

function feature(id: FeatureId): Feature {
  return { id, name: NAMES[id][0], affects: NAMES[id][1], status: "unknown", evidence: [] };
}

function romFile(rom: RomContext, path: string): boolean {
  if (rom.project.fileSystem?.additions?.[path]) return true;
  return rom.rom.filenames.idOf(path) !== undefined;
}

function dll(rom: RomContext, pattern: RegExp): boolean {
  try { return listCodeInjectionDlls(rom.project).some((module) => pattern.test(module.path)); } catch { return false; }
}

function safe<T>(read: () => T): T | undefined {
  try { return read(); } catch { return undefined; }
}

export function detectProfile(doc: SaveDocument, rom: RomContext, answers: Answers = {}): Profile {
  const f = Object.fromEntries((Object.keys(NAMES) as FeatureId[]).map((id) => [id, feature(id)])) as Record<FeatureId, Feature>;
  const mismatches: string[] = [];
  const notes: string[] = [];
  const set = (id: FeatureId, status: FeatureStatus, evidence?: Evidence, version?: number | string) => {
    const entry = f[id];
    if (evidence) entry.evidence.push(evidence);
    if (version !== undefined) entry.version = version;
    if (status === "owned" || entry.status === "unknown") entry.status = status;
  };

  // The game.
  if (rom.family !== doc.family) {
    mismatches.push(`The save is from ${GAME_NAMES[doc.game]}, but the ROM is ${rom.game ? GAME_NAMES[rom.game] : "another game"}. Open the ROM this save was made with.`);
  } else if (rom.game && rom.game !== doc.game) {
    notes.push(`The save was started in ${GAME_NAMES[doc.game]} and the ROM is ${GAME_NAMES[rom.game]}. The two games share a save format, so this works.`);
  }

  // Variants.
  let romProfile: RomProfile = "retail";
  let readOnly: string | undefined;
  if (rom.project.session.romProfile === "boundlessBlack") {
    romProfile = "boundless";
    readOnly = "This is a Boundless Black ROM. Its saves aren't supported, so this one opens read-only.";
  }
  const qa = safe(() => getCGearQuickActionsStatus(rom.project));
  if (romFile(rom, "patches/White2Upgrade.dll") || romFile(rom, "patches/Black2Upgrade.dll")) {
    romProfile = "white2upgrade";
    readOnly = "This ROM is a White2Upgrade or Black2Upgrade build. Its saves aren't supported, so this one opens read-only.";
  }

  // Item Expansion: the save's footer says it for certain.
  const romItems = safe(() => isItemExpansionInstalled(rom.project));
  if (doc.format === "expanded") set("itemExpansion", "owned", { source: "save", text: `The save's footer is "PWI2" (Item Expansion layout).` });
  if (romItems) set("itemExpansion", "owned", { source: "rom", text: "The ROM has Pokeweb's Item Expansion." });
  else if (romItems === false) set("itemExpansion", doc.format === "expanded" ? "owned" : "absent", { source: "rom", text: "The ROM doesn't have Item Expansion." });
  if (doc.format === "expanded" && romItems === false) f.itemExpansion.conflict = "The save uses Item Expansion's layout but the ROM doesn't have Item Expansion. The ROM won't load this save.";
  if (doc.format === "retail" && romItems) f.itemExpansion.conflict = "The ROM has Item Expansion but the save is in the retail layout. The ROM converts saves only through Pokeweb's own tools; it won't load this file as it is.";

  const training = safe(() => readInstalledTrainingItems(rom.project));
  if (training) set("trainingItems", "owned", { source: "rom", text: `The ROM has Training Items, configuration version ${training.version}.` }, training.version);
  else set("trainingItems", "absent", { source: "rom", text: "The ROM has no Training Items runtime." });

  const mega = safe(() => isMegaEvolutionInstalled(rom.project));
  set("megaEvolution", mega ? "owned" : mega === false ? "absent" : "unknown", mega !== undefined ? { source: "rom", text: mega ? "The ROM has Mega Evolution." : "The ROM doesn't have Mega Evolution." } : undefined);

  // Battle Log and counters.
  const log = readBattleLog(doc);
  const headers = log.blocks.filter((b) => b.valid).length;
  if (headers) set("battleLog", "owned", { source: "save", text: `${headers} of 3 log blocks have a "KLOG" header, holding ${log.records.length} records.` });
  const logStatus = safe(() => getBattleLogInstallStatus(rom.project));
  if (logStatus) {
    set("battleLog", logStatus.dllInstalled ? "owned" : "absent", { source: "rom", text: logStatus.dllInstalled ? "The ROM has the Battle Log." : "The ROM doesn't have the Battle Log." });
    set("battleCounters", logStatus.counterDllInstalled ? "owned" : "absent", { source: "rom", text: logStatus.counterDllInstalled ? "The ROM has Battle Counters." : "The ROM doesn't have Battle Counters." });
    if (headers && !logStatus.dllInstalled) f.battleLog.conflict = "The save has Battle Log history but the ROM doesn't have the Battle Log. The history is kept as it is.";
  }

  // Species Expansion.
  const dexMarked = doc.family === "BW2" && u32(doc.block(BLOCKS.block54), 0x4d4) === 0x58445750;
  if (dexMarked) set("speciesExpansion", "owned", { source: "save", text: `The Pokédex has the "PWDX" extension.` });
  const species = safe(() => getSpeciesExpansionStatus(rom.project));
  if (species) set("speciesExpansion", species.installed ? "owned" : "absent", { source: "rom", text: species.installed ? `The ROM has Species Expansion with ${species.count} added species.` : "The ROM doesn't have Species Expansion." });

  // Following Pokémon.
  const following = romFile(rom, "following/install.json") || dll(rom, /PokewebFollowing(Core|Field)/u);
  set("following", following ? "owned" : "absent", { source: "rom", text: following ? "The ROM has Following Pokémon." : "The ROM doesn't have Following Pokémon." });

  // Autorun and the old bit-12 Autorun.
  const autorun = safe(() => getAutorunStatus(rom.project));
  if (autorun) set("autorun", autorun.installed ? "owned" : "absent", { source: "rom", text: autorun.installed ? "The ROM has Autorun." : "The ROM doesn't have Autorun." });
  const legacyAutorun = safe(() => hasLegacyAutorunConfig(rom.project, rom.rom));
  if (legacyAutorun !== undefined) set("autorunLegacy", legacyAutorun ? "owned" : "absent", { source: "rom", text: legacyAutorun ? "The ROM's Autorun is the old 1.0, which uses options bit 12." : "The ROM's Autorun (if any) doesn't use bit 12." });

  // Quick Actions.
  const record = readQuickActions(doc);
  if (record.kind === "bw2" || record.kind === "bw1") set("quickActions", "owned", { source: "save", text: "The save has a checksummed Quick Actions layout record." });
  if (record.kind === "qap1") set("quickActions", "owned", { source: "save", text: "The save has an older Quick Actions record (QAP1)." });
  if (record.kind === "foreign") notes.push("The Quick Actions area holds data the editor doesn't recognize. It's kept as it is.");
  if (qa) set("quickActions", qa.installed ? "owned" : "absent", { source: "rom", text: qa.installed ? `The ROM has C-Gear Quick Actions${qa.romProfile === "redux" ? " (White 2 Redux)" : ""}.` : "The ROM doesn't have C-Gear Quick Actions." }, qa.runtimeVersion);

  // Five-Box Mode.
  const fiveBox = safe(() => getFiveBoxPmcStatus(rom.project));
  if (fiveBox) set("fiveBox", fiveBox.enabled ? "owned" : "absent", { source: "rom", text: fiveBox.enabled ? "The ROM uses Five-Box Mode." : "The ROM keeps all 24 boxes." });

  // Saved-work features.
  const caps = safe(() => getLevelCapsStatus(rom.project));
  const trainerCaps = safe(() => getTrainerLevelCapsStatus(rom.project));
  if (caps) set("levelCaps", caps.installed || trainerCaps?.installed ? "owned" : "absent", { source: "rom", text: caps.installed ? "The ROM has Hard Level Caps." : "The ROM doesn't have Hard Level Caps." });
  const work = new EventWork(doc);
  if (doc.family === "BW2") {
    const season = work.work(0x41ae);
    if ((season & 0xfffc) === 0xa7c0) set("season", "owned", { source: "save", text: `Work 0x41AE holds a kept season (${["spring", "summer", "autumn", "winter"][season & 3]}).` });
    else set("season", "absent", { source: "save", text: "Work 0x41AE holds no kept season." });
  } else {
    set("season", "absent");
  }
  const debug = safe(() => getDebugSaveFlagStatus(rom.project));
  if (debug) set("debugFlag", debug.installed ? "owned" : "absent", { source: "rom", text: debug.installed ? `The ROM's Debug Save Flag toggles flag ${debug.flag}.` : "The ROM has no Debug Save Flag." });
  const frost = safe(() => frostbiteSnowStatus(rom.project, "frostbite"));
  if (frost) set("frostbite", frost.installed ? "owned" : "absent", { source: "rom", text: frost.installed ? "The ROM has Frostbite: Freeze reads as Frostbite." : "The ROM doesn't have Frostbite." });
  const moves = safe(() => detectMoveExpansionPatch(rom.project));
  if (moves !== undefined) set("moveExpansion", moves === "patched" ? "owned" : moves === "unknown" ? "unknown" : "absent", { source: "rom", text: moves === "patched" ? "The ROM has Move Expansion." : moves === "unknown" ? "The ROM's move routing isn't one Pokeweb recognizes." : "The ROM doesn't have Move Expansion." });

  // The user's answers settle what the checks couldn't.
  for (const [id, answer] of Object.entries(answers) as Array<[FeatureId, "owned" | "absent"]>) {
    if (f[id] && f[id].status === "unknown") { f[id].status = answer; f[id].evidence.push({ source: "user", text: answer === "owned" ? "You said the ROM has it." : "You said the ROM doesn't have it." }); }
  }

  if (f.trainingItems.status === "owned" && f.battleCounters.status === "owned" && Number(f.trainingItems.version) < 3) {
    notes.push("Training Items 2 keeps the ability slot at byte 0x43, the same byte as Battle Counters' KO count. The editor shows the slot choice as possible and doesn't change that byte.");
  }
  let repel: Profile["repel"];
  const reduxRepel = doc.family === "BW2" ? safe(() => findReduxRepel(rom.project, rom.rom)) : undefined;
  if (reduxRepel || (qa?.installed && qa.romProfile === "redux")) {
    repel = { kind: "flag", flag: reduxManifest.repelFlag, source: reduxRepel ? `the Redux Repel module, ${reduxRepel.path}` : "Quick Actions for White 2 Redux" };
    notes.push(`The ROM keeps its Repel option in saved flag ${reduxManifest.repelFlag} (from ${repel.source}). Apart from that this save has the retail structure.`);
  } else if (f.quickActions.status === "owned" && doc.family === "BW2" && f.autorunLegacy.status !== "owned") {
    repel = { kind: "options", bit: 12, source: "C-Gear Quick Actions" };
  }

  return { features: f, romProfile, readOnly, mismatches, notes, debugFlag: debug?.installed ? debug.flag : undefined, trainingItemIds: training?.ids, repel };
}

/** Whether a feature's bytes may be edited. */
export function owns(profile: Profile, id: FeatureId): boolean {
  return !profile.readOnly && profile.features[id].status === "owned";
}
