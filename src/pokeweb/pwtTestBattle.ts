import { readU16, readU32, writeU16 } from "../nds/binary";
import { loadOverlayTable } from "../nds/code";
import { NintendoDSRom } from "../nds/rom";
import { loadCodeInjectionNarcs } from "./codeInjectionInstall";
import { getRomFileBytes } from "./fileSystemModel";
import { adaptSaveForProject } from "./itemExpansionModel";
import { loadActiveRomBytes } from "./persistence";
import { markDirty, type ProjectState } from "./projectStore";
import {
  ensurePwtArchives, getPwtTeam, getPwtTrainer, getPwtTrainers, PWT_POOLS, PWT_TYPE_NAMES,
  pwtTournament, trainerInTournament, usablePwtPicks,
} from "./pwtModel";
import { getPwtSixPokemonStatus, verifyPwtHooks } from "./pwtSixPokemonRuntime";
import { exportTestBattleBaseRom, getTestBattleConfigForProject, loadTestBattleSave, toDesmumeDsv } from "./testBattle";
import { normalizeTestBattleSavePartyNicknames } from "./testBattleTeam";
import { patchTestLocation } from "./testLocation";

export type PwtBattleSelection = { trainerId: number; tournamentId: number; expertType?: number };

function words(...values: number[]) {
  const bytes = new Uint8Array(2 * values.length);
  values.forEach((value, i) => writeU16(bytes, 2 * i, value));
  return bytes;
}

const LOBBY = 192;
const STADIUM = 193;

function stageScripts(project: ProjectState, tournament: number, type: number, rental: boolean) {
  const scripts = project.narcs.scripts!;
  const events = project.narcs.overworlds!;
  const headers = project.narcs.headers!.rawFiles[0];
  const entrance = scripts.rawFiles[1277];
  const arena = scripts.rawFiles[1278];
  const lobby = events.rawFiles[241];
  const unsupported = "PWT test battle requires the original lobby and stadium script layout.";
  if (readU16(headers, LOBBY * 48 + 22) !== 241 || readU16(headers, LOBBY * 48 + 8) !== 385 ||
      readU16(headers, STADIUM * 48 + 6) !== 386 || !lobby || !entrance || !arena ||
      readU32(entrance, 0) + 4 !== 0x166 || readU16(entrance, 0x166) !== 46 ||
      readU16(arena, 0x25a) !== 1047 || readU16(arena, 0x25e) !== 1003) throw Error(unsupported);

  // The packed map event footer is used on Continue. Keep the separate init table in sync.
  // patchTestLocation clears work 4041, which starts global script 10655 (1277 entry 1).
  const footer = readU32(lobby, 0) + 4;
  const init = words(1, 2, 0, 0, 0x4041, 0, 10655, 0);
  if (footer < 8 || footer + init.length > lobby.length) throw Error(unsupported);
  lobby.fill(0, footer);
  lobby.set(init, footer);
  scripts.rawFiles[385] = init;
  // Create the tournament under the lobby plugin, then reserve the native stadium script.
  entrance.set(words(
    46, 1000, 1015, 2, 1011, tournament, 1009, 0, 1013, type,
    ...(rental ? [1038, 0] : []), 1005, 1003, 1, 428, 423,
    196, STADIUM, 31, 0, 15, 2, 33, 10665, 47, 2,
  ), 0x166);
  // Skip the bracket UI. Leave the round advance, walk-up and battle commands intact.
  arena.set(words(1003, 1), 0x25a);
  for (const id of [385, 1277, 1278]) markDirty(project, "scripts", id);
  markDirty(project, "overworlds", 241);
}

function stageBracket(project: ProjectState, rom: NintendoDSRom, seats: number[]) {
  const overlays = loadOverlayTable(project.patches?.arm9OverlayTable ?? rom.arm9OverlayTable,
    (_, fileId) => getRomFileBytes(project, rom, fileId), new Set([55, 135]));
  if (!overlays.has(55) || !overlays.has(135)) throw Error("The ROM is missing a required PWT overlay.");
  const sites = [
    // Copy player party slots 1..N instead of looking up the skipped registration menu's choices.
    { module: 55, offset: 0x6de, bytes: words(0x5c09, 0x2900, 0xd100, 0x2101), patch: words(0x1c21) },
    // Replace the draw dispatcher with a fixed eight-seat bracket in r2. FF00 denotes the
    // player. The native first round pairs seats 0 and 1. All trainer IDs are zero extended.
    { module: 135, offset: 0x618, bytes: words(0xb570, 0x1c0d, 0x1c14, 0xf628,
        rom.idCode === "IREO" ? 0xfbab : 0xfb8b, 0x1c01, 0x8828, 0x1c2a, 0xf7ff, 0xfcea,
        0x6869, 0x1c06, 0x290f, 0xd815, 0x1849, 0x4479, 0x88c9, 0x0409),
      patch: words(0x20ff, 0x0200, 0x8010, ...seats.flatMap((id, i) => [0x2000 + id, 0x8050 + i * 64]), 0x4770) },
    // Don't reshuffle the entrants after creating their names, classes and sprites.
    { module: 135, offset: 0xcec, bytes: words(0xf7ff, 0xfd10), patch: words(0x46c0, 0x46c0) },
  ];
  verifyPwtHooks(project, rom, sites.map(site => ({
    ...site, address: overlays.get(site.module)!.ramAddress + site.offset,
  })), "PWT test battle", new Uint8Array());
  const patches = project.patches ??= { dirtyOverlayIds: [] };
  for (const { module, offset, patch } of sites) {
    const data = project.overlays[module] ??= overlays.get(module)!.data.slice();
    data.set(patch, offset);
    if (!patches.dirtyOverlayIds.includes(module)) patches.dirtyOverlayIds.push(module);
  }
}

async function stagePreview(project: ProjectState, { trainerId, tournamentId, expertType }: PwtBattleSelection) {
  const bytes = project.originalRomBytes ?? await loadActiveRomBytes();
  if (!bytes) throw Error("Reconnect the source ROM to test a PWT battle.");
  const rom = new NintendoDSRom(bytes, { fileData: "view" });
  if (!["IRDO", "IREO"].includes(rom.idCode) || bytes[30] !== 0) throw Error("PWT test battles require US Black 2 or White 2 revision 0.");
  project.originalRomBytes = bytes;
  await ensurePwtArchives(project);
  loadCodeInjectionNarcs(project, rom, ["scripts", "overworlds", "headers"]);
  const cup = pwtTournament(tournamentId);
  if (!cup || cup.membership === "download") throw Error("Select a built-in tournament.");
  if (!Number.isInteger(trainerId) || trainerId < 0 || trainerId > 254) throw Error("Invalid PWT trainer ID.");
  const trainer = getPwtTrainer(project, trainerId);
  const type = tournamentId === 2 ? expertType ?? trainer.expertType : 0;
  if (!PWT_TYPE_NAMES[type]) throw Error("Choose a Type Expert type.");
  const rental = tournamentId === 12 || tournamentId === 13;
  const needed = tournamentId !== 11 && getPwtSixPokemonStatus(project) === "installed" ? 6 : 3;
  if (!rental && usablePwtPicks(project, trainer, getPwtTeam(project, cup.pool, trainerId)) < needed) {
    throw Error(`Give ${trainer.name} at least ${needed} usable Pokémon in the ${PWT_POOLS[cup.pool].label} team to test ${cup.name}.`);
  }
  const others = getPwtTrainers(project).filter(t => t.index !== trainerId && trainerInTournament(t, tournamentId, type));
  if (others.length < 6) throw Error(`${cup.name} needs six other trainers to fill the test bracket.`);
  stageScripts(project, tournamentId, type, rental);
  stageBracket(project, rom, [trainerId, ...others.slice(0, 6).map(t => t.index)]);
}

export async function buildPwtTestBattle(project: ProjectState, selection: PwtBattleSelection) {
  if (project.session.baseRom !== "BW2") throw Error("PWT is only available in Black 2 and White 2.");
  const [romBytes, save] = await Promise.all([
    exportTestBattleBaseRom(project, { prepareBw2Preview: temporary => stagePreview(temporary, selection) }),
    loadTestBattleSave(getTestBattleConfigForProject(project)),
  ]);
  const raw = normalizeTestBattleSavePartyNicknames(save.rawSaveBytes, project, "BW2");
  const positioned = patchTestLocation(raw, "BW2", { zoneId: LOBBY, tileX: 15, tileZ: 8, height: 0, facing: "up" }, "continue");
  return { romBytes, saveBytes: toDesmumeDsv(adaptSaveForProject(project, positioned)) };
}
