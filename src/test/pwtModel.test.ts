import { renderTrainerDetails } from "../ui/pwtEditor";
import { describe, expect, it } from "vitest";
import { readU16, writeU16 } from "../nds/binary";
import { getNarcFormats } from "../pokeweb/formats";
import type { NarcName } from "../pokeweb/constants";
import type { NarcStore, ProjectState } from "../pokeweb/projectStore";
import { getFacilitySetRecord, getPwtSetAbilityOptions, getPwtSetFormOptions, updateFacilitySetField } from "../pokeweb/battleFacilityModel";
import {
  addPwtTrainer,
  pwtIssues,
  usablePwtPicks,
  battleClassForObjCode,
  copyPwtSetForTrainer,
  createPwtTeam,
  getPwtSetUsers,
  getPwtTeam,
  getPwtTrainer,
  getTournamentTrainers,
  missingPwtArchives,
  setPwtTeamLead,
  setPwtTeamSets,
  updatePwtTrainerField,
  usesPlayerBattleClass,
  TYPE_ANY,
  PWT_TYPE_NAMES,
  pwtSpecialtyOptions,
} from "../pokeweb/pwtModel";

describe("pwtModel", () => {
  it("opens trainer details with ROM class names, sprite picker and both music links", () => {
    const project = makeProject();
    project.texts.banks.tr_classes = ["Custom & Class", "Custom & Class"];
    const html = renderTrainerDetails(project, { ...getPwtTrainer(project, 0), trainerClass: 1, objCode: 223, bgm: 1132, winBgm: 1263 });
    expect(html).toContain('<details class="pwt-details" open>');
    expect(html).toContain('<option value="1" selected>Custom &amp; Class (#1)</option>');
    expect(html).toContain('data-action="pick-pwt-sprite"');
    expect(html).toContain("data-sprite-frame");
    expect(html).toContain('data-track="bgm"');
    expect(html).toContain('data-track="winBgm"');
    expect(html).toContain("Open track #1132 in Music");
    expect(html).toContain("Open track #1263 in Music");
  });

  it("offers Mixed specialty to all trainers without adding a Type Expert type", () => {
    const project = makeProject();
    const before = getPwtTrainer(project, 0);
    expect(before.type).not.toBe(17);
    for (const current of [0, 16, 17, 255]) {
      const options = pwtSpecialtyOptions(current);
      expect(options.filter(([id]) => id === 17)).toEqual([[17, "Mixed (17)"]]);
      expect(options.some(([id]) => id === current)).toBe(true);
    }
    expect(PWT_TYPE_NAMES).toHaveLength(17);
    updatePwtTrainerField(project, 0, "type", 17);
    expect(getPwtTrainer(project, 0)).toMatchObject({ type: 17, expertType: before.expertType });
    updatePwtTrainerField(project, 0, "type", 16);
    expect(getPwtTrainer(project, 0).type).toBe(16);
  });

  it("offers named Rotom forms and stores the selected form in the unpatched set", () => {
    const project = makeProject();
    expect(missingPwtArchives(project)).toContain("personal");
    const species = 479;
    const bytes = new Uint8Array(76);
    const rawFiles: Uint8Array[] = [];
    rawFiles[species] = bytes;
    project.texts.banks.pokedex![species] = "Rotom";
    project.texts.banks.pokedex![696] = "Rotom-Custom";
    project.narcs.personal = {
      name: "personal", fileId: 2, sourcePath: "test", fileCount: 697, rawFiles, dirty: new Set(),
      records: new Map([[species, { id: species, bytes, raw: { form_id: 692, num_forms: 6 } }]]),
    };
    expect(getPwtSetFormOptions(project, species, 0)).toEqual([
      { form: 0, label: "Rotom" },
      { form: 1, label: "Rotom-Heat" },
      { form: 2, label: "Rotom-Wash" },
      { form: 3, label: "Rotom-Frost" },
      { form: 4, label: "Rotom-Fan" },
      { form: 5, label: "Rotom-Custom" },
    ]);
    expect(getPwtSetFormOptions(project, species, 65535).at(-1)).toEqual({ form: 65535, label: "Form 65535" });

    updateFacilitySetField(project, "pwt_sets_3", 1, "species", "Rotom");
    const updated = updateFacilitySetField(project, "pwt_sets_3", 1, "form", 1);
    expect(updated).toMatchObject({ speciesId: species, form: 1 });
    expect(updated.abilitySlot).toBeUndefined();
    expect(readU16(project.narcs.pwt_sets_3!.rawFiles[1], 14)).toBe(1);
  });

  it("preserves ability slots across EV edits and copies, and resets unavailable form slots", () => {
    const project = makeProject();
    project.romInfo.idCode = "IRDO";
    project.codeInjection = { modules: [{ path: "patches/PwtAbilitySelectionW2.dll", target: "patches", fileName: "PwtAbilitySelectionW2.dll", version: "1.0.0", gameId: "W2" }] };
    const rawFiles: Uint8Array[] = [];
    const records = new Map();
    project.narcs.personal = { name: "personal", fileId: 2, sourcePath: "test", fileCount: 510, rawFiles, records, dirty: new Set() };
    rawFiles[508] = rawFiles[509] = new Uint8Array(76);
    records.set(508, { id: 508, bytes: rawFiles[508], raw: { form_id: 509, num_forms: 2, ability_1: 1, ability_2: 2, ability_3: 3 } });
    records.set(509, { id: 509, bytes: rawFiles[509], raw: { ability_1: 4, ability_2: 0, ability_3: 0 } });

    expect(getPwtSetAbilityOptions(project, 508, 1)).toEqual([{ slot: 0, label: "Random" }, { slot: 1, label: "Slot 1 · Ability 4" }]);
    updateFacilitySetField(project, "pwt_sets_3", 1, "abilitySlot", 3);
    updateFacilitySetField(project, "pwt_sets_3", 1, "evSpread", 2);
    updateFacilitySetField(project, "pwt_sets_3", 1, "ev_0", true);
    expect(project.narcs.pwt_sets_3?.rawFiles[1][10]).toBe(0xc3);
    const copy = copyPwtSetForTrainer(project, "leaders", 0, 1);
    expect(getFacilitySetRecord(project, "pwt_sets_3", copy)).toMatchObject({ abilitySlot: 3, evSpread: 3 });
    expect(updateFacilitySetField(project, "pwt_sets_3", copy, "form", 1)).toMatchObject({ abilitySlot: 0, evSpread: 3 });
    expect(() => updateFacilitySetField(project, "pwt_sets_3", copy, "abilitySlot", 2)).toThrow(/unavailable/iu);
    expect(getFacilitySetRecord(project, "pwt_sets_3", 1).abilitySlot).toBe(3);
  });
  function editableProject() {
    const project = makeProject();
    project.romInfo.idCode = "IRDO";
    project.narcs.message_texts = { ...project.narcs.pwt_trainer_table!, name: "message_texts", rawFiles: [], dirty: new Set() };
    const banks = project.texts.messageTexts!;
    banks[407] = [];
    banks[409].forEach((entry, i) => { entry[0] = `0_${i}`; });
    banks[410] = structuredClone(banks[409]);
    return project;
  }

  it("assigns only the open tournament and starts with an eligible rank", () => {
    const project = editableProject();
    for (const tournamentId of [1, 4, 5, 11, 13]) {
      const id = addPwtTrainer(project, { tournamentId });
      expect(getPwtTrainer(project, id)).toMatchObject({ tournaments: [tournamentId], rank: tournamentId === 1 ? 4 : 3 });
    }
    project.codeInjection = { modules: [], pwtQuotas: { 4: [4,0,0,3,0,0,0] } };
    const custom = addPwtTrainer(project, { tournamentId: 4 });
    expect(getPwtTrainer(project, custom).rank).toBe(4);
    expect(getPwtTrainer(project, addPwtTrainer(project)).tournaments).toEqual([]);
  });

  it("requires a specific Type Expert grouping and rejects Download before adding a row", () => {
    const project = editableProject();
    expect(() => addPwtTrainer(project, { tournamentId: 3 })).toThrow(/editable/);
    expect(() => addPwtTrainer(project, { tournamentId: 2 })).toThrow(/type first/);
    for (const expertType of [0, 9]) {
      const id = addPwtTrainer(project, { tournamentId: 2, expertType });
      expect(id).toBe(expertType === 0 ? 3 : 4);
      expect(getPwtTrainer(project, id)).toMatchObject({ tournaments: [2], type: expertType, expertType });
    }
  });

  it("keeps duplicates independent and makes extra Champions selectable only with the patch", () => {
    const project = editableProject();
    const banks = project.texts.messageTexts!;
    const id = addPwtTrainer(project, 0);
    expect(getPwtTrainer(project, id).tournaments).toEqual([]);
    const team = getPwtTeam(project, "leaders", id);
    expect(team.setIds).toEqual([4, 5]);
    expect(team.leadSetId).toBe(4);
    updateFacilitySetField(project, "pwt_sets_3", 4, "nature", 5);
    expect(getFacilitySetRecord(project, "pwt_sets_3", 1).natureId).not.toBe(5);
    while (banks[409].length < 8) addPwtTrainer(project);
    for (let i = 0; i < 8; i++) updatePwtTrainerField(project, i, "tournament_1", true);
    expect(getTournamentTrainers(project, 1)).toHaveLength(7);
    project.codeInjection = { modules: [{ path: "patches/ExpandedChampionsW2.dll", target: "patches", fileName: "ExpandedChampionsW2.dll", version: "1.0.0", gameId: "W2" }] };
    expect(getTournamentTrainers(project, 1)).toHaveLength(8);
    expect(pwtIssues(project)).toContain("Unova Leaders needs 7 rank 3 trainers (has 0).");
    for (let i = 0; i < 8; i++) {
      updatePwtTrainerField(project, i, "rank", 3);
      updatePwtTrainerField(project, i, "expertType", TYPE_ANY);
    }
    expect(pwtIssues(project)).toContain("Type Expert · Normal has 8 rank 2–3 trainers (maximum 7).");
  });

  it("detects a random team pick that can strand the remaining slots", () => {
    const project = makeProject();
    const sets = project.narcs.pwt_sets_3!.rawFiles;
    sets[3] = sets[1].slice();
    writeU16(sets[1], 12, 1);
    writeU16(sets[2], 12, 1);
    writeU16(sets[3], 12, 2);
    const trainer = { ...getPwtTrainer(project, 0), hasLead: false };
    const team = { ...getPwtTeam(project, "leaders", 0), setIds: [1, 2, 3] };
    expect(usablePwtPicks(project, trainer, team)).toBe(1);
    expect(usablePwtPicks(project, trainer, { ...team, setIds: [2, 3] })).toBe(2);
  });

  it("excludes rank 4 from repeat Driftveil while keeping its story and Champions eligibility", () => {
    const project = makeProject();
    updatePwtTrainerField(project, 0, "rank", 4);
    updatePwtTrainerField(project, 0, "tournament_1", true);
    updatePwtTrainerField(project, 0, "tournament_11", true);
    expect(getTournamentTrainers(project, 4)).toEqual([]);
    expect(getTournamentTrainers(project, 11)[0].index).toBe(0);
    expect(getTournamentTrainers(project, 1)[0].index).toBe(0);
    expect(pwtIssues(project).join(" ")).toContain("cannot enter Driftveil at rank 4");
    updatePwtTrainerField(project, 0, "rank", 3);
    expect(getTournamentTrainers(project, 4)[0].name).toBe("Cheren");
  });

  it("reads trainer rows, names and tournament membership", () => {
    const project = makeProject();
    const cheren = getPwtTrainer(project, 0);
    expect(cheren).toMatchObject({ name: "Cheren", type: 0, trainerClass: 0x73, exclusive: 5, expertType: 0, hasLead: true });
    // Byte 5 = 0x7e: Driftveil, World Leaders, Rental, Mix, Rental Master, Mix Master (not the first-visit Driftveil).
    expect(cheren.tournaments).toEqual(expect.arrayContaining([4, 10, 12, 14, 13, 15, 5, 2]));
    expect(cheren.tournaments).not.toContain(11);
    expect(getPwtTrainer(project, 2).tournaments).toEqual([]);

    expect(getTournamentTrainers(project, 5).map((trainer) => trainer.name)).toEqual(["Cheren"]);
    expect(getTournamentTrainers(project, 2, 0).map((trainer) => trainer.name)).toEqual(["Cheren", "Roxie"]);
    expect(getTournamentTrainers(project, 2, 3).map((trainer) => trainer.name)).toEqual(["Roxie"]);
  });

  it("reads a trainer's team from file row + 1 of its pool", () => {
    const project = makeProject();
    expect(getPwtTeam(project, "leaders", 0)).toMatchObject({ exists: true, setIds: [1, 2], leadSetId: 1 });
    expect(getPwtTeam(project, "leaders", 5)).toMatchObject({ exists: false, setIds: [] });
  });

  it("edits membership, rank and the lead flag in the trainer row", () => {
    const project = makeProject();
    updatePwtTrainerField(project, 2, "tournament_10", true);
    updatePwtTrainerField(project, 2, "tournament_6", true);
    updatePwtTrainerField(project, 0, "tournament_5", false);
    updatePwtTrainerField(project, 0, "tournament_2", false);
    updatePwtTrainerField(project, 1, "rank", 5);
    updatePwtTrainerField(project, 1, "hasLead", false);
    expect(getPwtTrainer(project, 2).tournaments).toEqual(expect.arrayContaining([10, 6]));
    expect(getPwtTrainer(project, 0).tournaments).not.toContain(5);
    expect(getPwtTrainer(project, 0).tournaments).not.toContain(2);
    expect(getPwtTrainer(project, 1)).toMatchObject({ rank: 5, hasLead: false });
    expect(project.narcs.pwt_trainer_table?.dirty.has(0)).toBe(true);
    expect(project.actionChangelog?.entries.some((entry) => entry.key === "pwt-trainer:2:tournament_10")).toBe(true);
  });

  it("finds trainers sharing a set and gives one trainer its own copy", () => {
    const project = makeProject();
    expect(getPwtSetUsers(project, "leaders", 2).map((user) => user.name)).toEqual(["Cheren", "Roxie"]);

    const copyId = copyPwtSetForTrainer(project, "leaders", 0, 1);
    expect(copyId).toBe(4);
    expect(getPwtTeam(project, "leaders", 0)).toMatchObject({ setIds: [4, 2], leadSetId: 4 });
    expect(project.narcs.pwt_sets_3?.rawFiles[4]).toEqual(project.narcs.pwt_sets_3?.rawFiles[1]);
    expect(getPwtSetUsers(project, "leaders", 1).map((user) => user.name)).toEqual([]);
  });

  it("edits a roster, its lead, and creates a team from another pool", () => {
    const project = makeProject();
    setPwtTeamSets(project, "leaders", 0, [2, 3]);
    // The lead was dropped from the roster, so it follows the new first set.
    expect(getPwtTeam(project, "leaders", 0)).toMatchObject({ setIds: [2, 3], leadSetId: 2 });
    setPwtTeamLead(project, "leaders", 0, 3);
    expect(getPwtTeam(project, "leaders", 0).leadSetId).toBe(3);
    expect(() => setPwtTeamSets(project, "leaders", 0, [99])).toThrow(/not in the Leaders pool/u);

    const team = createPwtTeam(project, "masters", 1, "leaders");
    expect(team.exists).toBe(true);
    expect(team.setIds).toHaveLength(2);
    // Roxie's file is row 1 + 1; the archive grew to reach it.
    expect(project.narcs.pwt_tr6?.rawFiles.length).toBe(3);
    expect(project.narcs.pwt_sets_6?.rawFiles.length).toBe(1 + 2);
  });
});

describe("pwt battle classes", () => {
  it("flags player-class trainers and maps overworld models back to battle classes", () => {
    expect(usesPlayerBattleClass({ trainerClass: 0 })).toBe(true);
    expect(usesPlayerBattleClass({ trainerClass: 0x73 })).toBe(false);
    expect(battleClassForObjCode(11)).toBe(2); // Ted's model -> Youngster
    expect(battleClassForObjCode(15)).toBe(3); // Lass
    expect(battleClassForObjCode(0xdf)).toBeUndefined();
  });
});

function row(values: { type: number; gender: number; obj: number; cls: number; flags: number; exclusive: number; expert: number; rank: number; lead: number }): number[] {
  const out = new Uint8Array(16);
  out[0] = values.type;
  out[1] = values.gender;
  writeU16(out, 2, values.obj);
  out[4] = values.cls;
  out[5] = values.flags;
  out[6] = values.exclusive;
  out[7] = values.expert;
  out[8] = values.rank;
  writeU16(out, 10, 1132);
  writeU16(out, 12, 1263);
  writeU16(out, 14, values.lead);
  return [...out];
}

function list(header: number, ids: number[]): Uint8Array {
  const out = new Uint8Array(4 + ids.length * 2);
  writeU16(out, 0, header);
  writeU16(out, 2, ids.length);
  ids.forEach((id, index) => writeU16(out, 4 + index * 2, id));
  return out;
}

function set(species: number): Uint8Array {
  const out = new Uint8Array(16);
  writeU16(out, 0, species);
  return out;
}

function makeProject(): ProjectState {
  const table = Uint8Array.from([
    ...row({ type: 0, gender: 0, obj: 0xdf, cls: 0x73, flags: 0x7e, exclusive: 5, expert: 0, rank: 3, lead: 1 }),
    ...row({ type: 3, gender: 1, obj: 0xe0, cls: 0x74, flags: 0, exclusive: 0, expert: TYPE_ANY, rank: 3, lead: 1 }),
    ...row({ type: 6, gender: 0, obj: 0xe1, cls: 0x75, flags: 0, exclusive: 0, expert: 0xff, rank: 1, lead: 0 }),
  ]);
  const files: Partial<Record<NarcName, Uint8Array[]>> = {
    pwt_trainer_table: [table],
    pwt_regular_leads: [list(0, [0])],
    pwt_regular_rosters: [list(0, [0])],
    pwt_sets_0: [set(0)],
    pwt_map_1: [list(0, [0]), list(2, [1]), list(2, [3])],
    pwt_map_2: [list(0, [0]), list(2, [1, 2]), list(2, [2, 3])],
    pwt_sets_3: [set(0), set(508), set(506), set(573)],
    pwt_tr1: [list(0, [0])],
    pwt_tr6: [list(0, [0])],
    pwt_sets_6: [set(0)],
  };
  const narcs: Partial<Record<NarcName, NarcStore>> = {};
  for (const [name, rawFiles] of Object.entries(files)) {
    narcs[name as NarcName] = { name: name as NarcName, fileId: 1, sourcePath: "test", fileCount: rawFiles!.length, rawFiles: rawFiles!, records: new Map(), dirty: new Set() };
  }
  const messageTexts: Array<Array<[string, string, number]>> = [];
  messageTexts[409] = [["0", "Cheren", 0], ["1", "Roxie", 0], ["2", "Burgh", 0]];
  return {
    session: { romName: "test", baseVersion: "W2", baseRom: "BW2", fairy: false, fileIds: {}, blacklist: [] },
    romInfo: { title: "test", idCode: "TEST", fileName: "test.nds", size: 0 },
    arm9: new Uint8Array(),
    overlays: {},
    narcs,
    texts: { banks: { pokedex: ["None"], moves: ["None"], items: ["None"] }, messageTexts },
    formats: getNarcFormats("BW2"),
    trpokInfo: [],
  } as unknown as ProjectState;
}
