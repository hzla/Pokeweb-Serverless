import { describe, expect, it } from "vitest";
import { renderPokemonExpandedSections } from "../ui/pokemonEditor";
import { writeU32 } from "../nds/binary";
import type { NarcName } from "../pokeweb/constants";
import { getNarcFormats, type FieldSpec } from "../pokeweb/formats";
import { materializeProjectEdits } from "../pokeweb/projectMaterialize";
import { undoActionChange } from "../pokeweb/actionUndo";
import {
  appendPokemonEggMove,
  clearAllPokemonEvYields,
  EV_YIELD_FIELDS,
  appendPokemonLearnsetMove,
  copyPokemonLearnset,
  copyPokemonTmCompatibility,
  copyPokemonTutorCompatibility,
  deletePokemonEggMove,
  deletePokemonLearnsetMove,
  evolutionSlotCount,
  getPokemonCount,
  getPokemonBabySpecies,
  updatePokemonBabySpecies,
  getPokemonExportRecord,
  getPokemonAutofills,
  getPokemonMachineCompatibilityRoster,
  getPokemonRecord,
  getPokemonTutorCompatibilityRoster,
  insertPokemonEggMove,
  insertPokemonLearnsetMove,
  learnsetMoveLimit,
  pokemonMatchesSearch,
  updatePokemonEggMove,
  updatePokemonField,
  updatePokemonTmCompatibility,
  updatePokemonTutorCompatibility,
} from "../pokeweb/pokemonModel";
import type { NarcStore, ProjectState } from "../pokeweb/projectStore";
import { BW2_TUTOR_MOVE_OVERLAY_ID, BW2_TUTOR_MOVE_TABLE_LENGTH, tutorMoveTableOffset } from "../pokeweb/tutorMoveModel";

describe("pokemonModel", () => {
  it("derives personal, learnset, and evolution editor data from their NARCs", () => {
    const project = makeProject();
    const bulbasaur = getPokemonRecord(project, 1);

    expect(bulbasaur.personal.name).toBe("Bulbasaur");
    expect(bulbasaur.personal.type_1).toBe("Grass");
    expect(bulbasaur.personal.ability_1).toBe("Overgrow");
    expect(bulbasaur.learnset[0]).toMatchObject({ moveName: "Tackle", level: 1, type: "Normal", power: 40 });
    expect(bulbasaur.evolutions[0]).toMatchObject({ method: "Level Requirement", param: 16, targetId: 2, target: "Ivysaur" });
    expect(bulbasaur.evolutions).toHaveLength(7);
  });

  it.each(["BW", "BW2"] as const)("edits %s baby species by name or ID and supports undo", (baseRom) => {
    const project = makeProject();
    project.session.baseRom = baseRom;
    project.formats = getNarcFormats(baseRom);
    const personal = project.narcs.personal!;
    personal.rawFiles = [0, 1, 2].map(() => packRows(project.formats.personal!, [{}]));
    personal.fileCount = personal.rawFiles.length;
    const babies = makeStore("baby_species", [Uint8Array.of(0, 0), Uint8Array.of(1, 0), Uint8Array.of(1, 0)], 3);
    project.narcs.baby_species = babies;
    expect(getPokemonBabySpecies(project, 2)).toBe(1);
    expect(getPokemonAutofills(project).baby_species_names).toEqual(["Bulbasaur #1", "Ivysaur #2"]);
    expect(updatePokemonField(project, 2, "baby_species", "baby_species", "Ivysaur")).toEqual({ value: "Ivysaur #2", rawValue: 2 });
    materializeProjectEdits(project);
    expect(babies.rawFiles[2]).toEqual(Uint8Array.of(2, 0));
    expect(babies.rawFiles[1]).toEqual(Uint8Array.of(1, 0));
    expect(babies.dirty).toEqual(new Set([2]));
    const entry = project.actionChangelog!.entries.find((entry) => entry.domain === "baby_species")!;
    undoActionChange(project, entry);
    expect(getPokemonBabySpecies(project, 2)).toBe(1);
    expect(updatePokemonBabySpecies(project, 2, "2").rawValue).toBe(2);
  });

  it("renders the baby species field in the Personal panel only when a lookup is available", () => {
    const project = makeProject();
    expect(renderPokemonExpandedSections(project, 1)).not.toContain('data-narc="baby_species"');
    project.narcs.baby_species = makeStore("baby_species", [Uint8Array.of(0, 0), Uint8Array.of(1, 0)], 2);
    const html = renderPokemonExpandedSections(project, 1);
    expect(html).toContain('data-narc="baby_species" data-field-name="baby_species"');
    expect(html).toContain('data-autofill="baby_species_names"');
    expect(html).toContain("Bulbasaur #1");
  });

  it("rejects missing, malformed, reserved and alternate-form baby species", () => {
    const project = makeProject();
    const personal = project.narcs.personal!;
    personal.rawFiles[1] = packRows(project.formats.personal!, [{ num_forms: 2, form_id: 710 }]);
    personal.rawFiles[710] = packRows(project.formats.personal!, [{}]);
    personal.rawFiles[650] = packRows(project.formats.personal!, [{}]);
    personal.fileCount = personal.rawFiles.length;
    const babies = makeStore("baby_species", [Uint8Array.of(0, 0), Uint8Array.of(1, 0)], 2);
    expect(getPokemonBabySpecies(project, 1)).toBeUndefined();
    project.narcs.baby_species = babies;
    babies.rawFiles[650] = Uint8Array.of(1, 0);
    babies.rawFiles[710] = Uint8Array.of(1, 0);
    babies.fileCount = babies.rawFiles.length;
    for (const input of ["", "0", "650", "710", "999", "Venusaur", "unknown"]) {
      expect(() => updatePokemonBabySpecies(project, 1, input)).toThrow();
    }
    expect(() => updatePokemonBabySpecies(project, 710, "1")).toThrow();
    expect(babies.dirty.size).toBe(0);
    expect(babies.rawFiles[1]).toEqual(Uint8Array.of(1, 0));
    babies.rawFiles[1] = Uint8Array.of(1);
    expect(getPokemonBabySpecies(project, 1)).toBeUndefined();
    expect(() => updatePokemonBabySpecies(project, 1, "1")).toThrow();
  });

  it("builds lean export data without editor-only tutor and egg-move collections", () => {
    const record = getPokemonExportRecord(makeProject(), 1);

    expect(record.personal.name).toBe("Bulbasaur");
    expect(record.learnset[0]).toMatchObject({ moveName: "Tackle", level: 1 });
    expect(record.evolutions[0]).toMatchObject({ targetId: 2, target: "Ivysaur" });
    expect(record.tmCompatibility).toHaveLength(101);
    expect(record).not.toHaveProperty("tutorCompatibility");
    expect(record).not.toHaveProperty("eggMoves");
    expect(record).not.toHaveProperty("eggMovesLoaded");
  });

  it.each([
    ["retail BW2", 1370],
    ["expanded White2Upgrade", 2048],
  ])("excludes the trailing regional-Dex table from the %s Pokemon count", (_layout, tableLength) => {
    const project = makeProject();
    const personal = project.narcs.personal!;
    const regionalDexTable = new Uint8Array(tableLength);
    regionalDexTable.fill(0xe7);
    personal.rawFiles.push(regionalDexTable);
    personal.fileCount = personal.rawFiles.length;

    expect(getPokemonCount(project)).toBe(2);
    expect(personal.rawFiles).toHaveLength(3);
    expect(personal.rawFiles.at(-1)).toBe(regionalDexTable);
  });

  it("recognizes the shorter BW personal-record layout before its regional-Dex table", () => {
    const project = makeProject();
    project.session.baseRom = "BW";
    project.formats = getNarcFormats("BW");
    const recordLength = project.formats.personal!.reduce((sum, [size]) => sum + size, 0);
    expect(recordLength).toBe(60);
    const personal = project.narcs.personal!;
    personal.rawFiles = [new Uint8Array(recordLength), new Uint8Array(recordLength), new Uint8Array(1300)];
    personal.fileCount = personal.rawFiles.length;

    expect(getPokemonCount(project)).toBe(2);
    expect(personal.rawFiles).toHaveLength(3);
  });

  it("updates personal text, packed EV yields, learnset moves, and evolution targets in memory", () => {
    const project = makeProject();

    const type = updatePokemonField(project, 1, "personal", "type_1", "Poison");
    const ev = updatePokemonField(project, 1, "personal", "hp_yield", "3");
    const move = updatePokemonField(project, 1, "learnset", "move_id_0", "Vine Whip");
    const evo = updatePokemonField(project, 1, "evolution", "target_0", "Venusaur");

    const record = getPokemonRecord(project, 1);
    expect(type.rawValue).toBe(3);
    expect(ev.value).toBe(3);
    expect(move.movePreview).toMatchObject({ type: "Grass", power: 45 });
    expect(evo.rawValue).toBe(3);
    expect(record.personal.type_1).toBe("Poison");
    expect(record.rawPersonal.evs & 0b11).toBe(3);
    expect(record.learnset[0].moveName).toBe("Vine Whip");
    expect(record.evolutions[0].targetId).toBe(3);
    expect(record.evolutions[0].target).toBe("Venusaur");
    expect(project.narcs.personal?.dirty.has(1)).toBe(true);
    expect(project.narcs.learnsets?.dirty.has(1)).toBe(true);
    expect(project.narcs.evolutions?.dirty.has(1)).toBe(true);
    expect(project.actionChangelog?.entries.map((entry) => entry.domain)).toEqual(expect.arrayContaining(["personal", "learnsets", "evolutions"]));
    expect(project.actionChangelog?.entries.some((entry) => entry.text.includes("Bulbasaur type 1 changed from Grass to Poison."))).toBe(true);
  });

  it("clears EV yields from every Pokemon with a single changelog entry", () => {
    const project = makeProject();

    expect(clearAllPokemonEvYields(project)).toBe(1);
    const record = getPokemonRecord(project, 1);
    expect(record.rawPersonal.evs).toBe(0);
    expect(EV_YIELD_FIELDS.every(([, field]) => Number(record.personal[field]) === 0)).toBe(true);
    expect(project.narcs.personal?.dirty.has(1)).toBe(true);
    expect(project.actionChangelog?.entries).toHaveLength(1);
    expect(project.actionChangelog?.entries[0].text).toBe("Removed EV yields from 1 Pokémon.");
    expect(clearAllPokemonEvYields(project)).toBe(0);
  });

  it("formats and updates evolution parameters by method type", () => {
    const project = makeProject();

    const method = updatePokemonField(project, 1, "evolution", "method_0", "Trade with Held Item");
    const item = updatePokemonField(project, 1, "evolution", "param_0", "Moon Stone");

    let record = getPokemonRecord(project, 1);
    expect(method.rawValue).toBe(6);
    expect(item.rawValue).toBe(1);
    expect(record.evolutions[0]).toMatchObject({ method: "Trade with Held Item", param: "Moon Stone", paramRaw: 1 });

    updatePokemonField(project, 1, "evolution", "method_0", "After Learning Specific Move");
    const move = updatePokemonField(project, 1, "evolution", "param_0", "Vine Whip");

    record = getPokemonRecord(project, 1);
    expect(move.rawValue).toBe(2);
    expect(record.evolutions[0]).toMatchObject({ method: "After Learning Specific Move", param: "Vine Whip", paramRaw: 2 });
  });

  it("distinguishes Samurott and its appended Hisui form even when their ROM names are identical", () => {
    const project = makeSamurottProject();
    const options = getPokemonAutofills(project).evolution_targets;
    const samurottOptions = options.filter((name) => name.startsWith("Samurott"));
    expect(samurottOptions).toEqual(["Samurott #503", "Samurott-Hisui #710"]);
    expect(options).not.toContain("Pokemon 709 #709");

    for (const input of [samurottOptions[1], "Samurott-Hisui", "710", "#710"]) {
      const result = updatePokemonField(project, 502, "evolution", "target_0", input);
      expect(result).toEqual({ value: "Samurott-Hisui", rawValue: 710 });
      expect(getPokemonRecord(project, 502).evolutions[0]).toMatchObject({ targetId: 710, target: "Samurott-Hisui" });
    }
    materializeProjectEdits(project);
    expect(readInt(project.narcs.evolutions!.rawFiles[502], 4, 2)).toBe(710);
    project.narcs.evolutions!.records.clear();
    expect(getPokemonRecord(project, 502).evolutions[0]).toMatchObject({ targetId: 710, target: "Samurott-Hisui" });

    for (const input of [samurottOptions[0], "Samurott", "503"]) {
      expect(updatePokemonField(project, 502, "evolution", "target_0", input)).toEqual({ value: "Samurott", rawValue: 503 });
    }
  });

  it("offers form targets without appended names and rejects invalid target IDs without changing the evolution", () => {
    const project = makeSamurottProject();
    project.texts.banks.pokedex!.length = 650;
    expect(getPokemonAutofills(project).evolution_targets).toContain("Samurott-Hisui #710");
    updatePokemonField(project, 502, "evolution", "target_0", "710");
    for (const input of ["709", "#709", "711", "Samurott #65536", "-1", "710.5", ""]) {
      expect(() => updatePokemonField(project, 502, "evolution", "target_0", input)).toThrow();
      expect(getPokemonRecord(project, 502).evolutions[0].targetId).toBe(710);
    }
  });

  it("keeps the exact original form target in the changelog so undo restores it", () => {
    const project = makeSamurottProject();
    project.narcs.evolutions!.rawFiles[502][4] = 710 & 0xff;
    project.narcs.evolutions!.rawFiles[502][5] = 710 >>> 8;
    updatePokemonField(project, 502, "evolution", "target_0", "503");
    const entry = project.actionChangelog!.entries.find((change) => change.key === "pokemon:502:evolutions:target_0")!;
    expect(entry).toMatchObject({ before: "Samurott-Hisui #710", after: "Samurott #503" });
    undoActionChange(project, entry);
    expect(getPokemonRecord(project, 502).evolutions[0].targetId).toBe(710);
    expect(project.actionChangelog!.entries).not.toContain(entry);
  });

  it("toggles TM/HM compatibility bits without changing TM move names", () => {
    const project = makeProject();

    updatePokemonTmCompatibility(project, 1, "tm", 1, true);
    updatePokemonTmCompatibility(project, 1, "tm", 65, true);
    updatePokemonTmCompatibility(project, 1, "hm", 1, true);
    updatePokemonTmCompatibility(project, 1, "hm", 6, true);

    const record = getPokemonRecord(project, 1);
    expect(record.rawPersonal["tm_1-32"]).toBe(1);
    expect(record.rawPersonal["tm_65-95+hm_1"]).toBe(2 ** 31 + 1);
    expect(record.rawPersonal["hm_2-6"]).toBe(16);
    expect(record.tmCompatibility.find((slot) => slot.label === "TM1")).toMatchObject({ enabled: true, moveName: "" });
    expect(record.tmCompatibility.find((slot) => slot.label === "HM1")).toMatchObject({ enabled: true, moveName: "" });
    expect(getPokemonMachineCompatibilityRoster(project, "tm", 1)).toEqual([
      { speciesId: 1, type1: "Grass", type2: "Poison", enabled: true },
    ]);
    expect(project.narcs.personal?.dirty.has(1)).toBe(true);
  });

  it("includes each machine move's type for the compatibility editor", () => {
    const project = makeProject();
    project.tms = {
      offset: 0,
      byteLength: 202,
      raw: { tm_1: 2 },
      readable: { tm_1: "Vine Whip" },
      dirty: false,
    };

    expect(getPokemonRecord(project, 1).tmCompatibility[0]).toMatchObject({
      label: "TM1",
      moveName: "Vine Whip",
      moveType: "Grass",
      moveCategory: "Physical",
      basePower: 45,
    });
  });

  it("toggles BW2 tutor compatibility bits from personal data", () => {
    const project = makeProject();
    project.texts.banks.moves?.push("Bug Bite");
    project.narcs.moves?.rawFiles.push(packRows(project.formats.moves!, [{ type: 6, category: 1, power: 60, accuracy: 100 }]));
    if (project.narcs.moves) project.narcs.moves.fileCount += 1;
    seedTutorTable(project, 3);

    updatePokemonTutorCompatibility(project, 1, "driftveil_tutor", 0, true);
    updatePokemonTutorCompatibility(project, 1, "lentimas_tutor", 16, true);

    const record = getPokemonRecord(project, 1);
    expect(record.rawPersonal.driftveil_tutor).toBe(1);
    expect(record.rawPersonal.lentimas_tutor).toBe(2 ** 16);
    expect(record.tutorCompatibility.find((group) => group.group === "driftveil")?.slots[0]).toMatchObject({ enabled: true, moveName: "Bug Bite", moveType: "Bug" });
    expect(getPokemonTutorCompatibilityRoster(project, "driftveil_tutor", 0)).toEqual([
      { speciesId: 1, type1: "Grass", type2: "Poison", enabled: true },
    ]);
    expect(project.narcs.personal?.dirty.has(1)).toBe(true);
  });

  it("maps known BW2 personal tutor masks to their physical tutor rows", () => {
    const project = makeProject();
    const rawPersonal = getPokemonRecord(project, 1).rawPersonal;
    rawPersonal.tutors = 1;
    rawPersonal.humilau_tutor = 1039;

    const groups = getPokemonRecord(project, 1).tutorCompatibility;
    const enabledMoves = (group: string) => groups.find((candidate) => candidate.group === group)?.slots.filter((slot) => slot.enabled).map((slot) => slot.moveName);

    expect(enabledMoves("special")).toEqual(["Grass Pledge"]);
    expect(enabledMoves("humilau")).toEqual(["Bind", "Snore", "Knock Off", "Synthesis", "Giga Drain"]);
    expect(groups.find((group) => group.group === "humilau")?.slots[0]).toMatchObject({ unverified: true });
    expect(() => updatePokemonTutorCompatibility(project, 1, "humilau_tutor", 0, false)).toThrow(/unverified/);
    expect(rawPersonal.humilau_tutor).toBe(1039);
  });

  it("copies TM/HM and tutor compatibility from another species", () => {
    const project = makeProject();
    seedTutorTable(project, 1);
    const personal = project.narcs.personal!;
    personal.rawFiles.push(personal.rawFiles[1].slice());
    personal.fileCount = 3;

    updatePokemonTmCompatibility(project, 1, "tm", 2, true);
    updatePokemonTmCompatibility(project, 2, "tm", 1, true);
    updatePokemonTmCompatibility(project, 2, "hm", 1, true);
    updatePokemonTutorCompatibility(project, 1, "driftveil_tutor", 1, true);
    updatePokemonTutorCompatibility(project, 2, "driftveil_tutor", 0, true);
    updatePokemonTutorCompatibility(project, 2, "lentimas_tutor", 16, true);

    copyPokemonTmCompatibility(project, 1, 2);
    copyPokemonTutorCompatibility(project, 1, 2);

    const record = getPokemonRecord(project, 1);
    expect(record.tmCompatibility.find((slot) => slot.label === "TM1")?.enabled).toBe(true);
    expect(record.tmCompatibility.find((slot) => slot.label === "TM2")?.enabled).toBe(false);
    expect(record.tmCompatibility.find((slot) => slot.label === "HM1")?.enabled).toBe(true);
    expect(record.tutorCompatibility.find((group) => group.group === "driftveil")?.slots[0].enabled).toBe(true);
    expect(record.tutorCompatibility.find((group) => group.group === "driftveil")?.slots[1].enabled).toBe(false);
    expect(record.tutorCompatibility.find((group) => group.group === "lentimas")?.slots.at(-1)?.enabled).toBe(true);
    expect(project.actionChangelog?.entries.some((entry) => entry.text.includes("TM/HM compatibility was copied from Ivysaur"))).toBe(true);
    expect(project.actionChangelog?.entries.some((entry) => entry.text.includes("tutor compatibility was copied from Ivysaur"))).toBe(true);
    expect(project.narcs.personal?.dirty.has(1)).toBe(true);
  });

  it("decodes and serializes expanded personal ability ids above 255", () => {
    const formats = getNarcFormats("BW2");
    const project = makeProject({ abilityNames: abilityNames({ 274: "wind rider" }) });
    const personalFile = project.narcs.personal?.rawFiles[1];
    if (!personalFile) throw new Error("Missing test personal file");

    writePackedPersonalAbility(formats.personal!, personalFile, "item_1", "ability_1", 1, 274);
    project.narcs.personal?.records.clear();

    let record = getPokemonRecord(project, 1);
    expect(record.rawPersonal.item_1).toBe(1);
    expect(record.rawPersonal.ability_1).toBe(274);
    expect(record.personal.item_1).toBe("Moon Stone");
    expect(record.personal.ability_1).toBe("Wind Rider");

    updatePokemonField(project, 1, "personal", "ability_1", "1");
    materializeProjectEdits(project);
    let materializedPersonalFile = project.narcs.personal?.rawFiles[1];
    if (!materializedPersonalFile) throw new Error("Missing materialized test personal file");
    expect(readInt(materializedPersonalFile, fieldOffset(formats.personal!, "item_1"), 2)).toBe(1);
    expect(readInt(materializedPersonalFile, fieldOffset(formats.personal!, "ability_1"), 1)).toBe(1);

    updatePokemonField(project, 1, "personal", "ability_1", "274");
    materializeProjectEdits(project);
    record = getPokemonRecord(project, 1);
    expect(record.rawPersonal.ability_1).toBe(274);
    materializedPersonalFile = project.narcs.personal?.rawFiles[1];
    if (!materializedPersonalFile) throw new Error("Missing materialized test personal file");
    expect(readInt(materializedPersonalFile, fieldOffset(formats.personal!, "item_1"), 2)).toBe(0x4001);
    expect(readInt(materializedPersonalFile, fieldOffset(formats.personal!, "ability_1"), 1)).toBe(18);
  });

  it("round-trips vanilla personal ability and held item bytes unchanged", () => {
    const formats = getNarcFormats("BW2");
    const project = makeProject();
    const personalFile = project.narcs.personal?.rawFiles[1];
    if (!personalFile) throw new Error("Missing test personal file");

    for (let slot = 1; slot <= 3; slot += 1) writeInt(personalFile, fieldOffset(formats.personal!, `item_${slot}`), 2, 1);
    const original = personalFile.slice();
    project.narcs.personal?.records.clear();

    const record = getPokemonRecord(project, 1);
    expect(record.rawPersonal.item_1).toBe(1);
    expect(record.rawPersonal.item_2).toBe(1);
    expect(record.rawPersonal.item_3).toBe(1);
    expect(record.rawPersonal.ability_1).toBe(1);
    expect(record.rawPersonal.ability_2).toBe(2);
    expect(record.rawPersonal.ability_3).toBe(3);

    updatePokemonField(project, 1, "personal", "ability_1", "overgrow");
    materializeProjectEdits(project);

    expect(project.narcs.personal?.rawFiles[1]).toEqual(original);
  });

  it("inserts, appends, updates, and deletes egg move rows", () => {
    const project = makeProject();

    insertPokemonEggMove(project, 1, 0);
    updatePokemonEggMove(project, 1, 0, "Vine Whip");
    appendPokemonEggMove(project, 1);
    deletePokemonEggMove(project, 1, 1);

    const record = getPokemonRecord(project, 1);
    expect(record.eggMoves.map((move) => move.moveName)).toEqual(["Vine Whip", "Tackle"]);
    expect(project.narcs.egg_moves?.rawFiles[1]).toEqual(new Uint8Array([2, 0, 2, 0, 1, 0]));
    expect(project.narcs.egg_moves?.dirty.has(1)).toBe(true);
  });

  it("inserts, appends, deletes, and serializes learnset move rows", () => {
    const project = makeProject();

    insertPokemonLearnsetMove(project, 1, 0);
    updatePokemonField(project, 1, "learnset", "move_id_0", "Vine Whip");
    appendPokemonLearnsetMove(project, 1);
    deletePokemonLearnsetMove(project, 1, 1);

    const record = getPokemonRecord(project, 1);
    expect(record.learnset.map((move) => [move.moveName, move.level])).toEqual([
      ["Vine Whip", 1],
      ["Tackle", 1],
    ]);

    materializeProjectEdits(project);
    const bytes = project.narcs.learnsets?.rawFiles[1];
    expect(bytes).toEqual(new Uint8Array([2, 0, 1, 0, 1, 0, 1, 0, 0xff, 0xff, 0xff, 0xff]));
  });

  it("overwrites a Pokemon learnset from another species", () => {
    const project = makeProject();
    const format = project.formats.learnsets!;
    project.narcs.learnsets!.rawFiles.push(
      packRows(format, [{ move_id_0: 2, lvl_learned_0: 5, move_id_1: 1, lvl_learned_1: 12 }], 1, true),
    );
    project.narcs.learnsets!.fileCount = 3;

    const result = copyPokemonLearnset(project, 1, 2);

    expect(result.map((move) => [move.moveName, move.level])).toEqual([
      ["Vine Whip", 5],
      ["Tackle", 12],
    ]);
    expect(project.narcs.learnsets?.dirty.has(1)).toBe(true);
    expect(project.actionChangelog?.entries.at(-1)?.text).toContain("copied from Ivysaur (species 2)");

    materializeProjectEdits(project);
    expect(project.narcs.learnsets?.rawFiles[1]).toEqual(new Uint8Array([2, 0, 5, 0, 1, 0, 12, 0, 0xff, 0xff, 0xff, 0xff]));
  });

  it("rejects copying from a species without a learnset", () => {
    const project = makeProject();
    expect(() => copyPokemonLearnset(project, 1, 999)).toThrow(/No learnset is available/u);
  });

  it("exposes W2U-sized learnset and evolution slots", () => {
    const project = makeProject({ white2Upgrade: true, learnsetEntryCount: 25 });

    expect(learnsetMoveLimit(project)).toBe(32);
    expect(evolutionSlotCount(project)).toBe(8);
    expect(getPokemonRecord(project, 1).learnset).toHaveLength(25);
    expect(getPokemonRecord(project, 1).evolutions).toHaveLength(8);

    appendPokemonLearnsetMove(project, 1);
    updatePokemonField(project, 1, "evolution", "method_7", "Level Requirement");
    updatePokemonField(project, 1, "evolution", "param_7", "42");
    updatePokemonField(project, 1, "evolution", "target_7", "Venusaur");

    const record = getPokemonRecord(project, 1);
    expect(record.learnset).toHaveLength(26);
    expect(record.evolutions[7]).toMatchObject({ method: "Level Requirement", param: 42, target: "Venusaur" });

    materializeProjectEdits(project);
    expect(project.narcs.learnsets?.rawFiles[1]).toHaveLength(26 * 4 + 4);
    expect(project.narcs.evolutions?.rawFiles[1]).toHaveLength(8 * 6);
  });

  it("rejects invalid values and filters by old comma search plus generation/type buttons", () => {
    const project = makeProject();
    const bulbasaur = getPokemonRecord(project, 1);

    expect(() => updatePokemonField(project, 1, "personal", "base_hp", "300")).toThrow(/between 0 and 255/u);
    expect(() => updatePokemonField(project, 1, "learnset", "move_id_0", "Nope")).toThrow(/Unknown move/u);
    expect(pokemonMatchesSearch(bulbasaur, "nope, bulb", new Set([1]), new Set(["grass"]))).toBe(true);
    expect(pokemonMatchesSearch(bulbasaur, "bulb", new Set([2]), new Set(["grass"]))).toBe(false);
    expect(pokemonMatchesSearch(bulbasaur, "bulb", new Set([1]), new Set(["fire"]))).toBe(false);
    expect(pokemonMatchesSearch(bulbasaur, "rotom", new Set(), new Set())).toBe(false);
    expect(pokemonMatchesSearch(bulbasaur, "rotom", new Set(), new Set(), ["Rotom-Heat"])).toBe(true);
  });
});

function makeProject(options: { white2Upgrade?: boolean; learnsetEntryCount?: number; abilityNames?: string[] } = {}): ProjectState {
  const formats = getNarcFormats("BW2");
  const personal = packRows(formats.personal!, [
    {},
    { base_hp: 45, base_atk: 49, base_def: 49, base_speed: 45, base_spatk: 65, base_spdef: 65, type_1: 11, type_2: 3, ability_1: 1, ability_2: 2, ability_3: 3, evs: 1 },
  ]);
  const learnsets = [
    new Uint8Array(),
    packRows(formats.learnsets!, [learnsetRow(options.learnsetEntryCount ?? 1)], 1, true),
  ];
  const evolutions = [
    new Uint8Array(),
    packRows(evolutionFormat(formats.evolutions!, Boolean(options.white2Upgrade)), [{ method_0: 4, param_0: 16, target_0: 2 }]),
  ];
  const moves = packRows(formats.moves!, [
    {},
    { type: 0, category: 1, power: 40, accuracy: 100 },
    { type: 11, category: 1, power: 45, accuracy: 100 },
  ]);
  const eggMoves = [new Uint8Array([0, 0]), new Uint8Array([1, 0, 1, 0])];

  return {
    session: {
      romName: "test",
      baseVersion: "W2",
      baseRom: "BW2",
      fairy: false,
      fileIds: { personal: 1, learnsets: 2, evolutions: 3, moves: 4, egg_moves: 5 },
      blacklist: [],
    },
    romInfo: { title: "test", idCode: "TEST", fileName: "test.nds", size: personal.length },
    arm9: new Uint8Array(),
    overlays: {},
    narcs: {
      personal: makeStore("personal", personal, 2),
      learnsets: makeStore("learnsets", learnsets, 2),
      evolutions: makeStore("evolutions", evolutions, 2),
      egg_moves: makeStore("egg_moves", eggMoves, 2),
      moves: makeStore("moves", moves, 3),
    } as Partial<Record<NarcName, NarcStore>>,
    texts: {
      banks: {
        pokedex: ["None", "Bulbasaur", "Ivysaur", "Venusaur"],
        abilities: options.abilityNames ?? ["None", "overgrow", "chlorophyll", "hidden"],
        items: ["None", "Moon Stone"],
        moves: ["None", "Tackle", "Vine Whip"],
      },
    },
    formats,
    trpokInfo: [],
  };
}

function seedTutorTable(project: ProjectState, driftveilFirstMoveId: number): void {
  const offset = tutorMoveTableOffset(project.session.baseVersion);
  const overlay = new Uint8Array(offset + BW2_TUTOR_MOVE_TABLE_LENGTH);
  writeU32(overlay, offset + 13 * 12, driftveilFirstMoveId);
  project.overlays[BW2_TUTOR_MOVE_OVERLAY_ID] = overlay;
}

function makeSamurottProject(): ProjectState {
  const project = makeProject();
  const personal = project.narcs.personal!;
  personal.rawFiles = Array.from({ length: 711 }, () => packRows(project.formats.personal!, [{ num_forms: 1 }]));
  personal.rawFiles[503] = packRows(project.formats.personal!, [{ num_forms: 2, form_id: 710 }]);
  personal.rawFiles[709] = new Uint8Array(1370);
  personal.fileCount = personal.rawFiles.length;
  project.texts.banks.pokedex = Array.from({ length: 711 }, (_unused, id) => `Pokemon ${id}`);
  project.texts.banks.pokedex[502] = "Dewott";
  project.texts.banks.pokedex[503] = "Samurott";
  project.texts.banks.pokedex[710] = "Samurott";
  const evolutions = project.narcs.evolutions!;
  evolutions.rawFiles = Array.from({ length: 711 }, () => new Uint8Array(42));
  evolutions.fileCount = evolutions.rawFiles.length;
  return project;
}

function learnsetRow(count: number): Record<string, number> {
  const row: Record<string, number> = {};
  for (let index = 0; index < count; index += 1) {
    row[`move_id_${index}`] = (index % 2) + 1;
    row[`lvl_learned_${index}`] = index + 1;
  }
  return row;
}

function evolutionFormat(format: FieldSpec[], white2Upgrade: boolean): FieldSpec[] {
  return white2Upgrade ? format : format.slice(0, 7 * 3);
}

function abilityNames(overrides: Record<number, string>): string[] {
  const max = Math.max(3, ...Object.keys(overrides).map(Number));
  const names = Array.from({ length: max + 1 }, (_, index) => `Ability ${index}`);
  names[0] = "None";
  names[1] = "overgrow";
  names[2] = "chlorophyll";
  names[3] = "hidden";
  for (const [index, value] of Object.entries(overrides)) names[Number(index)] = value;
  return names;
}

function writePackedPersonalAbility(format: FieldSpec[], bytes: Uint8Array, itemField: string, abilityField: string, itemId: number, abilityId: number): void {
  writeInt(bytes, fieldOffset(format, itemField), 2, (itemId & 0x3fff) | ((abilityId & 0x300) << 6));
  writeInt(bytes, fieldOffset(format, abilityField), 1, abilityId & 0xff);
}

function fieldOffset(format: FieldSpec[], field: string): number {
  let offset = 0;
  for (const [size, candidate] of format) {
    if (candidate === field) return offset;
    offset += size;
  }
  throw new Error(`Unknown field: ${field}`);
}

function readInt(bytes: Uint8Array, offset: number, size: number): number {
  let value = 0;
  for (let i = 0; i < size; i += 1) value |= (bytes[offset + i] ?? 0) << (i * 8);
  return value;
}

function makeStore(name: NarcName, data: Uint8Array | Uint8Array[], count: number): NarcStore {
  return {
    name,
    fileId: 1,
    sourcePath: "test",
    fileCount: count,
    rawFiles: Array.isArray(data) ? data : splitRows(data, count),
    records: new Map(),
    dirty: new Set(),
  };
}

function packRows(format: FieldSpec[], rows: Array<Record<string, number>>, rowCount = rows.length, learnset = false): Uint8Array {
  const rowLength = format.reduce((sum, [size]) => sum + size, 0) + (learnset ? 4 : 0);
  const out = new Uint8Array(rowLength * rowCount);
  rows.forEach((row, rowIndex) => {
    let offset = rowIndex * rowLength;
    for (const [size, field] of format) {
      writeInt(out, offset, size, row[field] ?? 0);
      offset += size;
    }
    if (learnset) {
      writeInt(out, offset, 2, 65535);
      writeInt(out, offset + 2, 2, 65535);
    }
  });
  return out;
}

function splitRows(data: Uint8Array, count: number): Uint8Array[] {
  const size = Math.floor(data.length / count);
  return Array.from({ length: count }, (_, index) => data.slice(index * size, (index + 1) * size));
}

function writeInt(out: Uint8Array, offset: number, size: number, value: number): void {
  for (let i = 0; i < size; i += 1) out[offset + i] = Math.floor(value / 2 ** (8 * i)) & 0xff;
}
