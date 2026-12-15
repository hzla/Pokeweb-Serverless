import { decodeTrainerPools, trainerPoolSource, TRAINER_POOLS_PATH, type TrainerPartyPool } from "../pokeweb/trainerPartyPools";
import { getTrainerPartyPools, setTrainerPartyPool, getTrainerRosterChoices, getTrainerRosterRules, materializeTrainerRosters, setTrainerRosterChoices, setTrainerRosterRules, type TrainerRosterRule } from "../pokeweb/trainerRosterModel";
import type { NintendoDSRom } from "../nds/rom";
import { getTrainerMemberSettings, updateTrainerMemberSettings } from "../pokeweb/trainerCustomizationModel";
import { TRAINER_FIELD_CONDITIONS_PATH } from "../pokeweb/trainerFieldConditionsModel";
import { describe, expect, it } from "vitest";
import type { NarcName } from "../pokeweb/constants";
import { getNarcFormats, type FieldSpec } from "../pokeweb/formats";
import {
  addTrainer,
  canDeleteTrainer,
  canEditTrainerName,
  deleteTrainer,
  addTrainerPokemon,
  autofillTrainerPokemonMoves,
  calculateTrainerPokemonNature,
  deleteTrainerPokemon,
  duplicateTrainerPokemon,
  formatTrainerTeamShowdownText,
  importTrainerTeamShowdownText,
  moveTrainerPokemon,
  formatTrainerPokemonShowdownText,
  getTrainerPokemonAbilityOptions,
  getTrainerRecord,
  importTrainerPokemonShowdownText,
  resolveTrainerPokemonGender,
  setTrainerAiFlagForAll,
  trainerPokemonSpriteSlug,
  updateTrainerField,
  updateTrainerName,
  updateTrainerPokemonField,
} from "../pokeweb/trainerModel";
import { getTrainerTextLines, updateTrainerText } from "../pokeweb/trainerTextModel";
import { decodeRecord, type NarcStore, type ProjectState } from "../pokeweb/projectStore";
import { decodeGen4TextBank, decodeGen5TextBank, encodeGen4TextBank, encodeGen5TextBank, type Gen5TextEntry } from "../pokeweb/text";
import { getTextBank, updateTextEntry } from "../pokeweb/textModel";
import { materializeProjectEdits } from "../pokeweb/projectMaterialize";

const SHOWDOWN_IMPORT_TEXT = [
  "Partner (Ivysaur) (F) @ Potion",
  "Ability: Chlorophyll",
  "Level: 42",
  "Jolly Nature",
  "IVs: 31 HP / 30 Atk / 29 Def / 28 SpA / 27 SpD / 26 Spe",
  "Form: 2",
  "- Razor Leaf",
  "- Solar Beam",
].join("\n");

describe("trainerModel", () => {
  it("rejects a damaged field table before appending a cloned trainer", () => {
    const project = makeProject(0);
    project.fileSystem = { replacements: {}, additions: { [TRAINER_FIELD_CONDITIONS_PATH]: new Uint8Array([0]) } };
    const trainers = project.narcs.trdata!.fileCount, parties = project.narcs.trpok!.fileCount;
    expect(() => addTrainer(project, 1)).toThrow("Unrecognized trainer field conditions table");
    expect(project.narcs.trdata!.fileCount).toBe(trainers);
    expect(project.narcs.trdata!.rawFiles).toHaveLength(trainers);
    expect(project.narcs.trpok!.fileCount).toBe(parties);
    expect(project.narcs.trpok!.rawFiles).toHaveLength(parties);
  });
  it("uses the trainer form index for Pokemon sprite fallbacks", () => {
    expect(trainerPokemonSpriteSlug("Rotom", 0)).toBe("rotom");
    expect(trainerPokemonSpriteSlug("Rotom", 1)).toBe("rotom-heat");
    expect(trainerPokemonSpriteSlug("Rotom", 5)).toBe("rotom-mow");
    expect(trainerPokemonSpriteSlug("Bulbasaur", 1)).toBe("bulbasaur");
  });

  it("parses trpok records for all four trainer templates", () => {
    for (const template of [0, 1, 2, 3]) {
      const project = makeProject(template);
      const record = decodeRecord(project, "trpok", 1);
      expect(record.raw).toMatchObject({ ivs_0: 50, ability_0: 16, level_0: 5, species_id_0: 1, form_0: 0 });
      expect(record.readable).toMatchObject({ ability_0: 1, gender_0: "Default", species_id_0: "Bulbasaur", count: 1, template });
      expect(record.raw?.move_1_0).toBe(template & 1 ? 2 : undefined);
      expect(record.raw?.item_id_0).toBe(template & 2 ? 1 : undefined);
    }
  });

  it("updates trainer fields, template flags, and AI bit packing", () => {
    const project = makeProject(0);

    updateTrainerField(project, 1, "class", "Leader (2)");
    updateTrainerField(project, 1, "battle_type_1", "Doubles");
    updateTrainerField(project, 1, "item_1", "Potion");
    updateTrainerField(project, 1, "has_moves", true);
    updateTrainerField(project, 1, "Expert", true);

    const trainer = getTrainerRecord(project, 1);
    expect(trainer.raw.class).toBe(2);
    expect(trainer.raw.battle_type_1).toBe(1);
    expect(trainer.raw.item_1).toBe(1);
    expect(trainer.raw.template).toBe(1);
    expect(trainer.raw.ai).toBe(4);
    expect(project.trpokInfo[1]).toEqual({ template: 1, numPokemon: 1 });
    expect(project.narcs.trdata?.dirty.has(1)).toBe(true);
  });

  it("sets an AI flag for every trainer while preserving existing flags", () => {
    const project = makeProject(0);
    const trainerOne = decodeRecord(project, "trdata", 1);
    trainerOne.raw!.ai = 4;
    project.narcs.trdata?.dirty.clear();

    expect(setTrainerAiFlagForAll(project, "Evaluate Attacks")).toBe(2);
    expect(decodeRecord(project, "trdata", 0).raw?.ai).toBe(2);
    expect(decodeRecord(project, "trdata", 1).raw?.ai).toBe(6);
    expect(project.narcs.trdata?.dirty.has(0)).toBe(true);
    expect(project.narcs.trdata?.dirty.has(1)).toBe(true);

    expect(setTrainerAiFlagForAll(project, "Evaluate Attacks")).toBe(0);

    project.narcs.trdata?.dirty.clear();
    expect(setTrainerAiFlagForAll(project, "Evaluate Attacks", false)).toBe(2);
    expect(decodeRecord(project, "trdata", 0).raw?.ai).toBe(0);
    expect(decodeRecord(project, "trdata", 1).raw?.ai).toBe(4);
    expect(project.narcs.trdata?.dirty.has(0)).toBe(true);
    expect(project.narcs.trdata?.dirty.has(1)).toBe(true);
  });

  it("updates trainer Pokemon fields and auto-enables item/move templates", () => {
    const project = makeProject(0);

    updateTrainerPokemonField(project, 1, 0, "species_id_0", "Ivysaur");
    updateTrainerPokemonField(project, 1, 0, "item_id_0", "Potion");
    updateTrainerPokemonField(project, 1, 0, "move_1_0", "Vine Whip");
    updateTrainerPokemonField(project, 1, 0, "ability_0", "2");
    updateTrainerPokemonField(project, 1, 0, "gender_0", "Female");
    updateTrainerPokemonField(project, 1, 0, "nature_0", "Adamant");

    const trainer = getTrainerRecord(project, 1);
    expect(trainer.raw.template).toBe(3);
    expect(trainer.party[0]).toMatchObject({ speciesId: 2, itemName: "Potion", abilitySlot: 2, gender: "Female", nature: "Adamant", natureSetting: "Adamant", natureValue: 4 });
    expect(decodeRecord(project, "trpok", 1).raw?.ability_0).toBe(34);
    expect(decodeRecord(project, "trpok", 1).raw?.padding_0).toBe(4);
    expect(project.narcs.trpok?.dirty.has(1)).toBe(true);
    expect(project.actionChangelog?.entries.some((entry) => entry.domain === "trpok" && entry.text.includes("Pokemon 1 species id changed from Bulbasaur to Ivysaur."))).toBe(true);
  });

  it("allows Cascade White trainer ability slots 4-6 only when the AI patch is present", () => {
    const project = makeProject(0);

    expect(() => updateTrainerPokemonField(project, 1, 0, "ability_0", "4")).toThrow(/between 0 and 3/u);

    project.codeInjection = {
      modules: [{ path: "patches/A2_AIChanges.dll", target: "patches", fileName: "A2_AIChanges.dll" }],
    };
    updateTrainerPokemonField(project, 1, 0, "ability_0", "4");

    let trainer = getTrainerRecord(project, 1);
    expect(trainer.party[0]).toMatchObject({ abilitySlot: 4, resolvedAbilitySlot: 4, abilityName: "Drought" });
    expect(decodeRecord(project, "trpok", 1).raw?.ability_0).toBe(64);

    updateTrainerPokemonField(project, 1, 0, "ability_0", "6");
    trainer = getTrainerRecord(project, 1);
    expect(trainer.party[0]).toMatchObject({ abilitySlot: 6, resolvedAbilitySlot: 6, abilityName: "Flower Gift" });
    expect(decodeRecord(project, "trpok", 1).raw?.ability_0).toBe(96);
  });

  it("stores trainer Pokemon natures in the legacy padding byte and materializes the same trpok layout", () => {
    const project = makeProject(3);
    const originalLength = project.narcs.trpok!.rawFiles[1].length;

    expect(getTrainerRecord(project, 1).party[0]).toMatchObject({ nature: "Impish", natureSetting: "Auto", natureValue: 0 });

    updateTrainerPokemonField(project, 1, 0, "nature_0", "Jolly");
    expect(getTrainerRecord(project, 1).party[0]).toMatchObject({ nature: "Jolly", natureSetting: "Jolly", natureValue: 14 });

    materializeProjectEdits(project);
    expect(project.narcs.trpok!.rawFiles[1]).toHaveLength(originalLength);
    expect(project.narcs.trpok!.rawFiles[1][3]).toBe(14);

    updateTrainerPokemonField(project, 1, 0, "nature_0", "Auto");
    materializeProjectEdits(project);
    expect(project.narcs.trpok!.rawFiles[1]).toHaveLength(originalLength);
    expect(project.narcs.trpok!.rawFiles[1][3]).toBe(0);
    expect(getTrainerRecord(project, 1).party[0]).toMatchObject({ nature: "Impish", natureSetting: "Auto", natureValue: 0 });
  });

  it("formats a trainer Pokemon as Showdown import text", () => {
    const project = makeProject(3);

    expect(formatTrainerPokemonShowdownText(project, 1, 0)).toBe(
      [
        "Bulbasaur @ Potion",
        "Ability: Overgrow",
        "Level: 5",
        "Impish Nature",
        "IVs: 6 HP / 6 Atk / 6 Def / 6 SpA / 6 SpD / 6 Spe",
        "- Vine Whip",
      ].join("\n"),
    );
  });

  it("imports Showdown text without storing nature data when the ROM nature patch is absent", () => {
    const project = makeProject(0);

    importTrainerPokemonShowdownText(project, 1, 0, SHOWDOWN_IMPORT_TEXT);

    const trainer = getTrainerRecord(project, 1);
    expect(trainer.raw.template).toBe(3);
    expect(trainer.party[0]).toMatchObject({
      speciesId: 2,
      speciesName: "Ivysaur",
      itemName: "Potion",
      abilitySlot: 2,
      gender: "Female",
      level: 42,
      ivs: 235,
      natureSetting: "Auto",
      natureValue: 0,
      form: 2,
    });
    expect(decodeRecord(project, "trpok", 1).raw).toMatchObject({
      species_id_0: 2,
      item_id_0: 1,
      ability_0: 34,
      level_0: 42,
      ivs_0: 235,
      padding_0: 0,
      form_0: 2,
      move_1_0: 4,
      move_2_0: 6,
      move_3_0: 0,
      move_4_0: 0,
    });
    expect(project.narcs.trdata?.dirty.has(1)).toBe(true);
    expect(project.narcs.trpok?.dirty.has(1)).toBe(true);
    expect(project.actionChangelog?.entries.some((entry) => entry.domain === "trpok" && entry.text.includes("Pokemon 1 was imported from Showdown text."))).toBe(true);

    materializeProjectEdits(project);
    expect(project.narcs.trpok!.rawFiles[1][2]).toBe(42);
    expect(project.narcs.trpok!.rawFiles[1][3]).toBe(0);
    expect(readU16(project.narcs.trpok!.rawFiles[1], 2)).toBe(42);
  });

  it("stores an imported Showdown nature when the PMC nature runtime is installed", () => {
    const project = makeProject(0);
    project.codeInjection = {
      modules: [{ path: "patches/TrainerNatureW2.dll", target: "patches", fileName: "TrainerNatureW2.dll", gameId: "W2" }],
    };

    importTrainerPokemonShowdownText(project, 1, 0, SHOWDOWN_IMPORT_TEXT);

    expect(getTrainerRecord(project, 1).party[0]).toMatchObject({
      level: 42,
      nature: "Jolly",
      natureSetting: "Jolly",
      natureValue: 14,
    });
    expect(decodeRecord(project, "trpok", 1).raw).toMatchObject({ level_0: 42, padding_0: 14 });

    materializeProjectEdits(project);
    expect(project.narcs.trpok!.rawFiles[1][2]).toBe(42);
    expect(project.narcs.trpok!.rawFiles[1][3]).toBe(14);
  });

  it("keeps battle-start settings with the party member through moving, duplicating, and deleting", () => {
    const project = makeProject(0);
    addTrainerPokemon(project, 1);
    updateTrainerMemberSettings(project, 1, 0, "shiny", 1);
    updateTrainerMemberSettings(project, 1, 1, "status", 2);
    updateTrainerMemberSettings(project, 1, 1, "sleepTurns", 3);
    moveTrainerPokemon(project, 1, 1, 0);
    duplicateTrainerPokemon(project, 1, 0);
    deleteTrainerPokemon(project, 1, 0);
    expect(getTrainerMemberSettings(project, 1, 0)).toMatchObject({ shiny: 0, status: 2, sleepTurns: 3 });
    expect(getTrainerMemberSettings(project, 1, 1)).toMatchObject({ shiny: 1, status: 0, sleepTurns: 0 });
    expect(getTrainerMemberSettings(project, 1, 2)).toMatchObject({ shiny: 0, status: 0, sleepTurns: 0 });
  });

  it("keeps weighted roster references distinct and rejects an empty donor on export", () => {
    const project = makeProject(0);
    const donor = addTrainer(project, 1);
    const choices = [{ rosterId: 1, weight: 1 }, { rosterId: donor.id, weight: 3 }];
    setTrainerRosterChoices(project, 1, choices);
    expect(getTrainerRosterChoices(project, 1)).toEqual(choices);
    expect(() => setTrainerRosterChoices(project, 1, [...choices, { rosterId: donor.id, weight: 1 }])).toThrow(/distinct trainer ID/);
    expect(getTrainerRosterChoices(project, 1)).toEqual(choices);
    for (let slot = donor.party.length - 1; slot >= 0; slot--) deleteTrainerPokemon(project, donor.id, slot);
    materializeProjectEdits(project);
    const rom = { filenames: { idOf: () => undefined } } as unknown as NintendoDSRom;
    expect(() => materializeTrainerRosters(project, rom)).toThrow(`invalid or empty roster ${donor.id}`);
  });

  it("persists ordered conditional rules alongside the weighted fallback", () => {
    const project = makeProject(0);
    const donor = addTrainer(project, 1);
    const fallback = [{ rosterId: 1, weight: 1 }];
    const rules: TrainerRosterRule[] = [
      { match: "all", conditions: [
        { kind: 0, comparison: 0, subject: 25, value: 0 },
        { kind: 1, comparison: 4, subject: 10, value: 2 },
      ], choices: [{ rosterId: donor.id, weight: 3 }] },
      { match: "any", conditions: [
        { kind: 2, comparison: 5, subject: 0, value: 50 },
        { kind: 3, comparison: 1, subject: 0, value: 0 },
      ], choices: fallback },
    ];
    setTrainerRosterChoices(project, 1, fallback);
    setTrainerRosterRules(project, 1, rules);
    expect(getTrainerRosterRules(project, 1)).toEqual(rules);
    const badRule = { ...rules[0], conditions: [{ kind: 1, comparison: 0, subject: 10, value: 7 }] };
    expect(() => setTrainerRosterRules(project, 1, [badRule])).toThrow(/value and comparison/);
    expect(getTrainerRosterRules(project, 1)).toEqual(rules);
    setTrainerRosterRules(project, 1, []);
    expect(getTrainerRosterRules(project, 1)).toEqual([]);
    expect(getTrainerRosterChoices(project, 1)).toEqual(fallback);
  });

  it("shares a pool between roster lists and preserves its referenced Pokémon through slot edits", () => {
    const project = makeProject(0);
    const donor = addTrainer(project, 1).id;
    addTrainerPokemon(project, donor);
    updateTrainerPokemonField(project, donor, 1, "species_id_1", "Ivysaur");
    const pool: TrainerPartyPool = {
      size: 2, roleSlots: 1, speciesRule: 1, itemClause: true, itemExceptions: [],
      members: [{ trainerId: donor, slot: 0, role: 1 }, { trainerId: donor, slot: 1, role: 2 }],
    };
    setTrainerPartyPool(project, 1, pool);
    const choices = [{ rosterId: trainerPoolSource(1), weight: 1 }];
    setTrainerRosterChoices(project, 1, choices);
    setTrainerRosterRules(project, donor, [{
      match: "all", conditions: [{ kind: 0, comparison: 0, subject: 1, value: 0 }], choices,
    }]);
    expect(() => setTrainerPartyPool(project, 1, undefined)).toThrow(/roster choices/);
    expect(() => deleteTrainerPokemon(project, donor, 0)).toThrow(/Pool #1/);
    moveTrainerPokemon(project, donor, 0, 1);
    duplicateTrainerPokemon(project, donor, 0);
    expect(getTrainerPartyPools(project).get(1)?.members).toMatchObject([{ slot: 2, role: 1 }, { slot: 0, role: 2 }]);
    deleteTrainerPokemon(project, donor, 1);
    expect(getTrainerPartyPools(project).get(1)?.members).toMatchObject([{ slot: 1, role: 1 }, { slot: 0, role: 2 }]);
    expect(getTrainerRosterChoices(project, 1)).toEqual(choices);
    expect(getTrainerRosterRules(project, donor)[0].choices).toEqual(choices);
  });

  it("rechecks pool species, forms and item exceptions against edited trainer archives on export", () => {
    const project = makeProject(3);
    const donor = addTrainer(project, 1).id;
    const pool: TrainerPartyPool = {
      size: 2, roleSlots: 2, speciesRule: 2, itemClause: true, itemExceptions: [1],
      members: [{ trainerId: 1, slot: 0, role: 1 }, { trainerId: donor, slot: 0, role: 2 }],
    };
    const fields = decodeRecord(project, "trpok", donor).raw!;
    fields.form_0 = 1;
    expect(() => setTrainerPartyPool(project, 1, { ...pool, speciesRule: 1 })).toThrow(/cannot fill/);
    expect(() => setTrainerPartyPool(project, 1, { ...pool, itemExceptions: [] })).toThrow(/cannot fill/);
    setTrainerPartyPool(project, 1, pool);
    const rom = { filenames: { idOf: () => undefined } } as unknown as NintendoDSRom;
    const compiled = () => decodeTrainerPools(project.fileSystem?.additions?.[TRAINER_POOLS_PATH]).get(1);
    expect(compiled()).toMatchObject({ size: 2, leads: 1, aces: 1, fallback: [0, 1] });
    fields.form_0 = 2;
    materializeProjectEdits(project);
    materializeTrainerRosters(project, rom);
    expect(compiled()?.members[1].form).toBe(2);
    fields.form_0 = 0;
    materializeProjectEdits(project);
    expect(() => materializeTrainerRosters(project, rom)).toThrow(/cannot fill/);
  });

  it("saves and edits standalone pool Pokémon alongside legacy trainer slots", () => {
    const project = makeProject(3);
    const linked = { trainerId: 1, slot: 0, role: 1 };
    const pool: TrainerPartyPool = { size: 1, roleSlots: 1, speciesRule: 1, itemClause: true, itemExceptions: [], members: [linked] };
    const bytes = () => project.fileSystem!.additions![TRAINER_POOLS_PATH];
    setTrainerPartyPool(project, 1, pool);
    expect(readU16(bytes(), 4)).toBe(1);
    const direct = { role: 2, pokemon: {
      species: 2, form: 0, item: 0, level: 45, ivs: 180, gender: 2, ability: 3, nature: 4,
      moves: [5, 0, 0, 0], settings: { shiny: 1, status: 2, sleepTurns: 3, hpMode: 2, hp: 17 },
    } };
    pool.size = 2;
    pool.members.push(direct);
    setTrainerPartyPool(project, 1, pool);
    expect(readU16(bytes(), 4)).toBe(2);
    const updated = getTrainerPartyPools(project).get(1)!;
    expect(updated.members).toMatchObject([linked, direct]);
    const member = updated.members[1];
    if (!("pokemon" in member)) throw new Error("Expected a standalone candidate");
    member.pokemon.level = 38;
    member.pokemon.item = 1;
    expect(() => setTrainerPartyPool(project, 1, updated)).toThrow(/cannot fill/);
    member.pokemon.item = 0;
    setTrainerPartyPool(project, 1, updated);
    expect(decodeTrainerPools(bytes()).get(1)?.members[1]).toMatchObject({ pokemon: { level: 38, settings: { hp: 17 } } });
    expect(project.narcs.trdata!.fileCount).toBe(2);
    expect(project.trpokInfo[1].numPokemon).toBe(1);
  });

  it("keeps a fixed alternate party in authored order and restricts it to its trainer", () => {
    const project = makeProject(0);
    const other = addTrainer(project, 1).id;
    const pokemon = { species: 1, form: 0, item: 1, level: 30, ivs: 0, gender: 0, ability: 0, nature: 0,
      moves: [0, 0, 0, 0], settings: { shiny: 0, status: 0, sleepTurns: 0, hpMode: 0, hp: 0 } };
    setTrainerPartyPool(project, 1, {
      size: 1, roleSlots: 1, speciesRule: 0, itemClause: false, itemExceptions: [],
      members: [{ trainerId: other, slot: 0, role: 0 }],
    });
    const alternate: TrainerPartyPool = {
      owner: 1, size: 3, roleSlots: 1, speciesRule: 0, itemClause: false, itemExceptions: [],
      members: [2, 1, 2].map(species => ({ role: 0, pokemon: { ...pokemon, species } })),
    };
    setTrainerPartyPool(project, 256, alternate);
    const bytes = () => project.fileSystem!.additions![TRAINER_POOLS_PATH];
    const saved = decodeTrainerPools(bytes());
    expect(readU16(bytes(), 4)).toBe(3);
    expect(saved.get(1)?.members).toMatchObject([{ trainerId: other }]);
    expect(saved.get(256)).toMatchObject({ owner: 1, fallback: [0, 1, 2], members: alternate.members });

    const choices = [{ rosterId: trainerPoolSource(256), weight: 2 }, { rosterId: 1, weight: 1 }];
    const rules: TrainerRosterRule[] = [{ match: "all", conditions: [{ kind: 0, comparison: 0, subject: 1, value: 0 }], choices }];
    setTrainerRosterChoices(project, 1, choices);
    setTrainerRosterRules(project, 1, rules);
    expect(() => setTrainerRosterChoices(project, other, choices)).toThrow(/belonging to this trainer/);
    expect(() => setTrainerRosterRules(project, other, rules)).toThrow(/belonging to this trainer/);
    expect(() => setTrainerPartyPool(project, 256, undefined)).toThrow(/roster choices/);
    expect(() => setTrainerPartyPool(project, 256, { ...alternate, owner: other })).toThrow(/cannot change trainers/);
    expect(project.narcs.trdata!.fileCount).toBe(3);
    expect(getTrainerRosterChoices(project, 1)).toEqual(choices);
    setTrainerRosterChoices(project, 1, []);
    setTrainerRosterRules(project, 1, []);
    setTrainerPartyPool(project, 256, undefined);
    expect(readU16(bytes(), 4)).toBe(1);
  });

  it("treats invalid stored trainer Pokemon nature bytes as Auto", () => {
    const project = makeProject(0);
    const trpok = decodeRecord(project, "trpok", 1);
    trpok.raw!.padding_0 = 26;

    expect(getTrainerRecord(project, 1).party[0]).toMatchObject({ nature: "Impish", natureSetting: "Auto", natureValue: 0 });
  });

  it("autofills trainer Pokemon moves from the latest learnset moves and enables moves", () => {
    const project = makeProject(0);

    autofillTrainerPokemonMoves(project, 1, 0);

    const trainer = getTrainerRecord(project, 1);
    expect(trainer.hasMoves).toBe(true);
    expect(trainer.raw.template).toBe(1);
    expect(trainer.party[0].moves).toEqual(["Sleep Powder", "Razor Leaf", "Vine Whip", "Tackle"]);
    expect(decodeRecord(project, "trpok", 1).raw).toMatchObject({
      move_1_0: 5,
      move_2_0: 4,
      move_3_0: 2,
      move_4_0: 1,
    });
    expect(project.narcs.trdata?.dirty.has(1)).toBe(true);
    expect(project.narcs.trpok?.dirty.has(1)).toBe(true);
  });

  it("adds and deletes trainer Pokemon slots while keeping indexes compact", () => {
    const project = makeProject(3);

    const added = addTrainerPokemon(project, 1);
    expect(added.slot).toBe(1);
    expect(getTrainerRecord(project, 1).party).toHaveLength(2);

    updateTrainerPokemonField(project, 1, 1, "species_id_1", "Ivysaur");
    updateTrainerPokemonField(project, 1, 1, "nature_1", "Timid");
    deleteTrainerPokemon(project, 1, 0);

    const trainer = getTrainerRecord(project, 1);
    expect(trainer.raw.num_pokemon).toBe(1);
    expect(trainer.party[0].speciesName).toBe("Ivysaur");
    expect(trainer.party[0]).toMatchObject({ nature: "Timid", natureSetting: "Timid", natureValue: 11 });
    expect(project.trpokInfo[1]).toEqual({ template: 3, numPokemon: 1 });
  });

  it("clears the class changelog entry when the original class is restored", () => {
    const project = makeProject(3);
    const original = getTrainerRecord(project, 1).raw.class;
    updateTrainerField(project, 1, "class", "Leader (2)");
    expect(project.actionChangelog?.entries.some((entry) => entry.key === "trainer:1:data:class")).toBe(true);
    updateTrainerField(project, 1, "class", String(original));
    expect(project.actionChangelog?.entries.some((entry) => entry.key === "trainer:1:data:class")).toBe(false);
  });

  it("moves and duplicates trainer Pokemon without losing their fields", () => {
    const project = makeProject(3);
    addTrainerPokemon(project, 1);
    updateTrainerPokemonField(project, 1, 1, "species_id_1", "Ivysaur");
    updateTrainerPokemonField(project, 1, 1, "level_1", "30");

    moveTrainerPokemon(project, 1, 1, 0);
    let party = getTrainerRecord(project, 1).party;
    expect(party.map((pok) => [pok.speciesName, pok.level])).toEqual([["Ivysaur", 30], ["Bulbasaur", 5]]);
    expect(project.actionChangelog?.entries.some((entry) => entry.key === "trainer:1:party-order")).toBe(true);
    moveTrainerPokemon(project, 1, 0, 1);
    expect(project.actionChangelog?.entries.some((entry) => entry.key === "trainer:1:party-order")).toBe(false);
    moveTrainerPokemon(project, 1, 1, 0);

    const copy = duplicateTrainerPokemon(project, 1, 0);
    expect(copy.slot).toBe(1);
    party = getTrainerRecord(project, 1).party;
    expect(party.map((pok) => [pok.speciesName, pok.level])).toEqual([["Ivysaur", 30], ["Ivysaur", 30], ["Bulbasaur", 5]]);
    expect(party[1].itemName).toBe(party[0].itemName);
    expect(project.trpokInfo[1]).toEqual({ template: 3, numPokemon: 3 });
  });

  it("replaces the whole party from a Showdown team and round-trips it", () => {
    const project = makeProject(3);
    const team = `${SHOWDOWN_IMPORT_TEXT}\n\nBulbasaur @ Potion\nLevel: 7\n- Tackle`;

    importTrainerTeamShowdownText(project, 1, team);
    const party = getTrainerRecord(project, 1).party;
    expect(party.map((pok) => [pok.speciesName, pok.level])).toEqual([["Ivysaur", 42], ["Bulbasaur", 7]]);
    expect(formatTrainerTeamShowdownText(project, 1).split("\n\n")).toHaveLength(2);

    importTrainerTeamShowdownText(project, 1, "Bulbasaur\nLevel: 9");
    expect(getTrainerRecord(project, 1).party.map((pok) => pok.level)).toEqual([9]);
    expect(() => importTrainerTeamShowdownText(project, 1, "Missingmon\nLevel: 9")).toThrow();
    expect(getTrainerRecord(project, 1).party.map((pok) => pok.level)).toEqual([9]);
  });

  it("looks up trainer abilities on the chosen form and imports a form's own name", () => {
    const project = makeProject(3);
    const formats = project.formats!;
    project.narcs.personal = makeStore("personal", packRows(formats.personal!, [
      {},
      { ability_1: 1, ability_2: 2, ability_3: 3, gender: 127, form_id: 3, num_forms: 2 },
      { ability_1: 1, ability_2: 2, ability_3: 3, gender: 127 },
      { ability_1: 4, ability_2: 5, ability_3: 6, gender: 127 },
    ]), 4);
    project.texts.banks.pokedex = ["None", "Bulbasaur", "Ivysaur", "Bulbasaur-Alola"];
    project.texts.banks.abilities!.push("Levitate", "Flash Fire", "Air Lock");

    updateTrainerPokemonField(project, 1, 0, "form_0", "1");
    const alternate = getTrainerRecord(project, 1).party[0];
    expect(alternate.abilityName).toBe("Levitate");
    expect(getTrainerPokemonAbilityOptions(project, alternate).map(({ label }) => label))
      .toEqual(["Default", "Ability 1: Levitate", "Ability 2: Flash Fire", "Hidden: Air Lock"]);
    expect(formatTrainerPokemonShowdownText(project, 1, 0)).toContain("Ability: Levitate");

    importTrainerTeamShowdownText(project, 1, "Bulbasaur-Alola\nAbility: Flash Fire\nLevel: 9\n\nIvysaur\nLevel: 9");
    const trpok = decodeRecord(project, "trpok", 1).raw!;
    expect([trpok.species_id_0, trpok.form_0, trpok.species_id_1, trpok.form_1]).toEqual([1, 1, 2, 0]);
    expect(trpok.ability_0).toBe(2 * 16);
    expect(getTrainerRecord(project, 1).party[0].abilityName).toBe("Flash Fire");
    importTrainerPokemonShowdownText(project, 1, 0, "Bulbasaur\nAbility: Air Lock\nForm: 1");
    expect(getTrainerRecord(project, 1).party[0].abilityName).toBe("Air Lock");
    expect(() => importTrainerPokemonShowdownText(project, 1, 0, "Bulbasaur\nAbility: Air Lock")).toThrow(/Unknown ability/u);
    expect(getTrainerRecord(project, 1).party[0].form).toBe(1);
  });

  it("adds a trainer by cloning trainer data, party data, names, and BW2 text tables", () => {
    const project = makeProject(3);
    addTrainerTextFixtures(project);

    const added = addTrainer(project, 1);

    expect(added.id).toBe(2);
    expect(project.narcs.trdata?.fileCount).toBe(3);
    expect(project.narcs.trpok?.fileCount).toBe(3);
    expect(getTrainerRecord(project, 2).party[0]).toMatchObject({ speciesName: "Bulbasaur", level: 5, itemName: "Potion" });
    expect(project.texts.banks.tr_names?.[2]).toBe("Trainer");
    expect(project.narcs.trdata?.dirty.has(2)).toBe(true);
    expect(project.narcs.trpok?.dirty.has(2)).toBe(true);
    expect(project.narcs.message_texts?.dirty.has(382)).toBe(true);

    const copiedTexts = getTrainerTextLines(project, 2);
    expect(copiedTexts.find((line) => line.typeId === 0)).toMatchObject({ value: "Battle start", exists: true });
    expect(copiedTexts.find((line) => line.typeId === 1)).toMatchObject({ value: "Battle loss", exists: true });
    expect(readU16(project.narcs.trtext_offsets!.rawFiles[0], 4)).toBe(12);
    expect(readU16(project.narcs.trtext_table!.rawFiles[0], 12)).toBe(2);
    expect(readU16(project.narcs.trtext_table!.rawFiles[0], 14)).toBe(0);
  });

  it("renames cached and newly added trainers in the same bank as the Text Editor", () => {
    const project = makeProject(3);
    addTrainerTextFixtures(project);
    expect(getTrainerRecord(project, 1).readable.name).toBe("Cheren");

    const added = addTrainer(project, 1);
    expect(added.readable.name).toBe("Trainer");
    expect(canEditTrainerName(project, added.id)).toBe(true);
    expect(updateTrainerName(project, 1, "  Juniper  ")).toBe("Juniper");
    expect(updateTrainerName(project, added.id, "María")).toBe("María");
    expect(decodeGen5TextBank(project.narcs.message_texts!.rawFiles[382]).map((entry) => entry[1]))
      .toEqual(["None", "Juniper", "María"]);
    expect(getTrainerRecord(project, added.id).readable.name).toBe("María");
    expect(project.actionChangelog?.entries.some((entry) => entry.key === "text:message_texts:382:2")).toBe(true);

    expect(() => updateTrainerName(project, added.id, "VAR(")).toThrow("Unclosed VAR");
    expect(getTextBank(project, "message_texts", 382)[added.id][1]).toBe("María");
    updateTextEntry(project, "message_texts", 382, added.id, "Rei");
    expect(getTrainerRecord(project, added.id).readable.name).toBe("Rei");
  });

  it("uses the BW1 trainer name bank", () => {
    const project = makeProject(0);
    project.session.baseRom = "BW";
    project.session.baseVersion = "B";
    const files: Uint8Array[] = Array.from({ length: 191 }, () => new Uint8Array());
    files[190] = encodeGen5TextBank([["0_0", "None", 0], ["0_1", "Cheren", 0]]);
    project.narcs.message_texts = makeStore("message_texts", files, files.length);

    expect(updateTrainerName(project, 1, "Ren")).toBe("Ren");
    expect(decodeGen5TextBank(files[190])[1][1]).toBe("Ren");
  });

  it("preserves Gen IV trainer name encoding", () => {
    const project = makeProject(0);
    project.session.baseRom = "Pt";
    project.session.baseVersion = "Pt";
    const files: Uint8Array[] = Array.from({ length: 619 }, () => new Uint8Array());
    files[618] = encodeGen4TextBank([["0_0", "None", 0x1357], ["0_1dt", "{TRAINER_NAME:Tristan}", 0x1357]]);
    project.narcs.message_texts = makeStore("message_texts", files, files.length);

    expect(updateTrainerName(project, 1, "Cedric")).toBe("Cedric");
    expect(decodeGen4TextBank(files[618])[1]).toEqual(["0_1dt", "{TRAINER_NAME:Cedric}", 0x1357]);
  });

  it("deletes only the newest added trainer and clears its name, dialogue, and roster data", async () => {
    const project = makeProject(3);
    addTrainerTextFixtures(project);
    project.narcs.trtext_table!.rawFiles[0] = packLineTable([[1, 0], [1, 1]]);
    project.narcs.trtext_offsets!.rawFiles[0] = packOffsets([0, 0]);
    project.texts.messageTexts![381].pop();
    const first = addTrainer(project, 1).id;
    const last = addTrainer(project, 1).id;
    await expect(deleteTrainer(project, 1)).rejects.toThrow(/newest added/u);
    await expect(deleteTrainer(project, first)).rejects.toThrow(/newest added/u);

    const script = new Uint8Array(18);
    for (const [at, value] of [[0, 4], [4, 0xfd13], [8, 0x85], [10, last], [16, 2]]) writeInt(script, at, 2, value);
    project.narcs.scripts = makeStore("scripts", [script], 1);
    await expect(deleteTrainer(project, last)).rejects.toThrow(/script file #0/u);
    delete project.narcs.scripts;

    setTrainerRosterChoices(project, 1, [{ rosterId: last, weight: 1 }]);
    await expect(deleteTrainer(project, last)).rejects.toThrow(/Trainer #1 uses this trainer/u);
    expect(project.narcs.trpok!.fileCount).toBe(4);
    setTrainerRosterChoices(project, 1, []);
    setTrainerRosterChoices(project, last, [{ rosterId: first, weight: 1 }]);
    await deleteTrainer(project, last);

    expect(canDeleteTrainer(project, first)).toBe(true);
    expect(getTrainerRosterChoices(project, last)).toEqual([]);
    expect(project.narcs.trdata).toMatchObject({ fileCount: 3, structureDirty: true });
    expect(project.narcs.trpok).toMatchObject({ fileCount: 3, structureDirty: true });
    expect(project.narcs.trpok!.dirty.has(last)).toBe(false);
    expect(project.trpokInfo).toHaveLength(3);
    expect(project.texts.banks.tr_names).toEqual(["None", "Cheren", "Trainer"]);
    expect(project.narcs.trtext_offsets!.rawFiles[0]).toEqual(packOffsets([0, 0, 8]));
    expect(getTrainerTextLines(project, first).find((line) => line.typeId === 0)?.value).toBe("Battle start");

    await deleteTrainer(project, first);
    expect(canDeleteTrainer(project, 1)).toBe(false);
    expect(project.narcs.trtext_table!.rawFiles[0]).toEqual(packLineTable([[1, 0], [1, 1]]));
    expect(project.texts.messageTexts![381]).toHaveLength(2);
    expect(getTrainerRecord(project, 1).party[0]?.speciesName).toBe("Bulbasaur");
  });

  it("calculates Gen V trainer Pokemon natures with the old PID algorithm", () => {
    const project = makeProject(0);

    expect(calculateTrainerPokemonNature(project, 1, 0)).toBe("Impish");
  });

  it.each(["BW", "BW2"] as const)("uses the %s PID for defaults and applies explicit overrides to the selected form", (baseRom) => {
    const project = makeProject(0);
    project.session.baseRom = baseRom;
    project.session.baseVersion = baseRom === "BW" ? "B" : "W2";
    const trdata = decodeRecord(project, "trdata", 1).raw!;
    trdata.class = 0;
    project.narcs.personal = makeStore("personal", packRows(project.formats.personal!, [
      {},
      { ability_1: 1, ability_2: 2, ability_3: 3, form_id: 3, num_forms: 2 },
      { ability_1: 6 },
      { ability_1: 4, ability_2: 5 },
    ]), 4);
    const party = [
      { species_id: 1, form: 1, level: 5, ivs: 0, ability: 0x20 },
      { species_id: 1, form: 1, level: 5, ivs: 0, ability: 0x00 },
      { species_id: 1, form: 1, level: 5, ivs: 249, ability: 0x00 },
      { species_id: 1, form: 1, level: 5, ivs: 249, ability: 0x30 },
      { species_id: 2, form: 0, level: 5, ivs: 249, ability: 0x20 },
      { species_id: 2, form: 0, level: 5, ivs: 249, ability: 0x00 },
    ];
    trdata.num_pokemon = party.length;
    project.trpokInfo[1].numPokemon = party.length;
    project.narcs.trpok!.rawFiles[1] = packTrpok(0, party);

    expect(getTrainerRecord(project, 1).party.map((pokemon) => pokemon.resolvedAbilityId)).toEqual([5, 1, 2, 5, 6, 6]);
    const updated = updateTrainerPokemonField(project, 1, 2, "ivs_2", "248");
    expect(updated.slot).toMatchObject({ abilitySlot: 0, resolvedAbilitySlot: 1, resolvedAbilityId: 1 });
  });

  it("keeps a BW2 trainer's ability roll independent of nature with the PMC patch installed", () => {
    const project = makeProject(0);
    decodeRecord(project, "trdata", 1).raw!.class = 0;
    project.narcs.trpok!.rawFiles[1] = packTrpok(0, [{ species_id: 1, level: 5, ivs: 248, padding: 1 }]);
    expect(getTrainerRecord(project, 1).party[0].resolvedAbilityId).toBe(2);

    project.codeInjection = {
      modules: [{ path: "patches/trainernaturew2.dll", target: "patches", fileName: "trainernaturew2.dll" }],
    };
    expect(getTrainerRecord(project, 1).party[0].resolvedAbilityId).toBe(1);
  });

  it("resolves BW2 genders from the class and carries the PID value across species and forms", () => {
    const project = makeProject(0);
    // TrainerClass_GetSex and the start of GetTrSpriteBaseDatID, with a relocated class table at 0x20.
    project.arm9 = new Uint8Array(0x400);
    project.arm9.set([0x81, 0, 1, 0x48, 0x40, 0x5c, 0x70, 0x47, 0x21, 0x40, 0, 2, 0x10, 0xb5, 1, 0x22, 0x11, 0x42]);
    project.arm9[0x25] = 1;
    project.narcs.personal = makeStore("personal", packRows(project.formats.personal!, [
      {}, { gender: 127 }, { gender: 127, form_id: 3, num_forms: 2 }, { gender: 191 }, { gender: 255 },
    ]), 5);
    const party: Array<Record<string, number>> = [
      { species_id: 1, ability: 0 },
      { species_id: 2, form: 1, ability: 2 }, // Force female relative to its form's 191 cutoff, yielding 189.
      { species_id: 1, ability: 0 },
      { species_id: 1, ability: 0x11 }, // Force male and select ability 1, yielding 128.
      { species_id: 2, form: 1, ability: 0 },
      { species_id: 4, ability: 0 },
    ];
    decodeRecord(project, "trdata", 1).raw!.num_pokemon = party.length;
    project.trpokInfo[1].numPokemon = party.length;
    project.narcs.trpok!.rawFiles[1] = packTrpok(0, party);

    expect(party.map((_, slot) => resolveTrainerPokemonGender(project, 1, slot)))
      .toEqual(["Female", "Female", "Male", "Male", "Female", ""]);
    project.arm9[0x25] = 0x6a; // A legacy music byte fails the same equality check as a male class.
    expect(resolveTrainerPokemonGender(project, 1, 0)).toBe("Male");
  });

  it("carries normal ability bit edits without changing the PID byte for hidden abilities in BW2", () => {
    const project = makeProject(0);
    project.narcs.personal = makeStore("personal", packRows(project.formats.personal!, [
      {}, { gender: 127 }, { gender: 129 },
    ]), 3);
    const party = [
      { species_id: 1, ability: 1 }, // 129
      { species_id: 2, ability: 0x10 }, // Clear bit 0, yielding 128.
      { species_id: 2, ability: 0x30 }, // Hidden leaves the byte at 128.
      { species_id: 2, ability: 0x20 }, // Set bit 0, yielding 129.
      { species_id: 2, ability: 0 },
    ];
    decodeRecord(project, "trdata", 1).raw!.num_pokemon = party.length;
    project.trpokInfo[1].numPokemon = party.length;
    project.narcs.trpok!.rawFiles[1] = packTrpok(0, party);

    expect(party.map((_, slot) => resolveTrainerPokemonGender(project, 1, slot)))
      .toEqual(["Male", "Female", "Female", "Male", "Male"]);
  });

  it("calculates Gen IV JAK7 trainer natures and abilities from the Platinum trainer data", () => {
    const project = makeJak7Project();

    const trainer = getTrainerRecord(project, 338);
    expect(trainer.readable).toMatchObject({ class: "Idol", name: "Skylar" });
    expect(trainer.party.map((pokemon) => pokemon.nature)).toEqual(["Sassy", "Relaxed", "Calm", "Naughty", "Quiet", "Rash"]);
    expect(trainer.party.map((pokemon) => resolveTrainerPokemonGender(project, 338, pokemon.slot))).toEqual(["Female", "Female", "Female", "Female", "Female", "Female"]);
    expect(trainer.party[0]).toMatchObject({ speciesName: "Flygon", abilitySlot: 1, resolvedAbilitySlot: 1, abilityName: "Sand Stream" });
    expect(trainer.party[1]).toMatchObject({
      speciesName: "Aggron",
      level: 61,
      ivs: 252,
      itemName: "Leftovers",
      moves: ["Head Smash", "Giga Impact", "Superpower", "Avalanche"],
      abilitySlot: 0,
      abilityName: "Rock Head",
      gender: "Female",
      nature: "Relaxed",
      natureSetting: "Auto",
    });
    expect(trainer.party[3]).toMatchObject({ speciesName: "Butterfree", abilitySlot: 0, resolvedAbilitySlot: 2, abilityName: "Compound Eyes" });
    expect(calculateTrainerPokemonNature(project, 338, 1)).toBe("Relaxed");

    const carryTrainer = getTrainerRecord(project, 340);
    expect(carryTrainer.party[0]).toMatchObject({ speciesName: "Flygon", abilitySlot: 1, nature: "Adamant" });
  });

  it("reads, inserts, updates, and deletes BW2 trainer text through the table and offset indexer", () => {
    const project = makeProject(0);
    addTrainerTextFixtures(project);

    expect(getTrainerTextLines(project, 1).find((line) => line.typeId === 2)?.label).toBe("Fld - After Loss");
    expect(getTrainerTextLines(project, 1).find((line) => line.typeId === 16)?.label).toBe("Fld - After Loss (Item)");

    expect(getTrainerTextLines(project, 1).find((line) => line.typeId === 0)).toMatchObject({
      bankIndex: 0,
      entryIndex: 0,
      value: "Battle start",
      exists: true,
    });
    expect(getTrainerTextLines(project, 1).find((line) => line.typeId === 2)?.bankIndex).toBeUndefined();

    updateTrainerText(project, 1, 0, "New start");
    expect(getTrainerTextLines(project, 1).find((line) => line.typeId === 0)?.value).toBe("New start");

    updateTrainerText(project, 1, 2, "Field defeat");
    expect(getTrainerTextLines(project, 1).find((line) => line.typeId === 2)).toMatchObject({
      bankIndex: 2,
      entryIndex: 2,
      value: "Field defeat",
      exists: true,
    });
    expect(readU16(project.narcs.trtext_offsets!.rawFiles[0], 4)).toBe(12);
    expect(readU16(project.narcs.trtext_table!.rawFiles[0], 8)).toBe(1);
    expect(readU16(project.narcs.trtext_table!.rawFiles[0], 10)).toBe(2);

    updateTrainerText(project, 1, 1, "");
    const bank = decodeGen5TextBank(project.narcs.message_texts!.rawFiles[381]);
    expect(bank.map((entry) => entry[1])).toEqual(["New start", "Field defeat", "Other trainer"]);
    expect(getTrainerTextLines(project, 1).find((line) => line.typeId === 1)?.exists).toBe(false);
    expect(project.narcs.trtext_offsets?.dirty.has(0)).toBe(true);
    expect(project.narcs.trtext_table?.dirty.has(0)).toBe(true);
    expect(project.narcs.message_texts?.dirty.has(381)).toBe(true);
    expect(project.actionChangelog?.entries.some((entry) => entry.domain === "trainer_text" && entry.text.includes("Trainer 1 Pre Bttl changed from Battle start to New start."))).toBe(true);
  });

  it("can omit trainer text when a bulk reader only needs battle data", () => {
    const project = makeProject(0);
    addTrainerTextFixtures(project);

    expect(getTrainerRecord(project, 1).texts.some((line) => line.exists)).toBe(true);
    expect(getTrainerRecord(project, 1, { includeTexts: false }).texts).toEqual([]);
  });

  it("inserts and deletes BW2 trainer text for a trainer with no existing rows", () => {
    const project = makeProject(0);
    addTrainerTextFixtures(project);

    updateTrainerText(project, 2, 0, "New missing trainer start");

    expect(getTrainerTextLines(project, 2).find((line) => line.typeId === 0)).toMatchObject({
      entryIndex: 2,
      value: "New missing trainer start",
      exists: true,
    });
    expect(readLineTable(project.narcs.trtext_table!.rawFiles[0])).toEqual([
      [1, 0],
      [1, 1],
      [2, 0],
      [4, 0],
    ]);
    expect(readOffsets(project.narcs.trtext_offsets!.rawFiles[0])).toEqual([0, 0, 8, 12, 12]);
    expect(decodeGen5TextBank(project.narcs.message_texts!.rawFiles[381]).map((entry) => entry[1])).toEqual([
      "Battle start",
      "Battle loss",
      "New missing trainer start",
      "Other trainer",
    ]);

    updateTrainerText(project, 2, 0, "");

    expect(getTrainerTextLines(project, 2).find((line) => line.typeId === 0)).toMatchObject({
      entryIndex: 2,
      value: "",
      exists: false,
    });
    expect(readLineTable(project.narcs.trtext_table!.rawFiles[0])).toEqual([
      [1, 0],
      [1, 1],
      [4, 0],
    ]);
    expect(readOffsets(project.narcs.trtext_offsets!.rawFiles[0])).toEqual([0, 0, 8, 8, 8]);
    expect(decodeGen5TextBank(project.narcs.message_texts!.rawFiles[381]).map((entry) => entry[1])).toEqual([
      "Battle start",
      "Battle loss",
      "Other trainer",
    ]);
  });
});

function makeProject(template: number): ProjectState {
  const formats = getNarcFormats("BW2");
  const trdata = packRows(formats.trdata!, [
    {},
    { template, class: 1, battle_type_1: 0, num_pokemon: 1, item_1: 0, item_2: 0, item_3: 0, item_4: 0, ai: 0, heal: 0, money: 10, reward_item: 1 },
  ]);
  const trpok = [new Uint8Array(), packTrpok(template, [{ ivs: 50, ability: 16, level: 5, species_id: 1, form: 0, item_id: 1, move_1: 2, move_2: 0, move_3: 0, move_4: 0 }])];
  const personal = packRows(formats.personal!, [
    {},
    { ability_1: 1, ability_2: 2, ability_3: 3, gender: 127 },
    { ability_1: 1, ability_2: 2, ability_3: 3, gender: 127 },
  ]);

  return {
    session: {
      romName: "test",
      baseVersion: "W2",
      baseRom: "BW2",
      fairy: false,
      fileIds: { trdata: 1, trpok: 2, personal: 3, learnsets: 4 },
      blacklist: [],
    },
    romInfo: { title: "test", idCode: "TEST", fileName: "test.nds", size: trdata.length },
    arm9: new Uint8Array(),
    overlays: {},
    narcs: {
      trdata: makeStore("trdata", trdata, 2),
      trpok: makeStore("trpok", trpok, 2),
      personal: makeStore("personal", personal, 3),
      learnsets: makeStore("learnsets", [
        packLearnset([]),
        packLearnset([
          { moveId: 1, level: 1 },
          { moveId: 2, level: 3 },
          { moveId: 3, level: 6 },
          { moveId: 4, level: 4 },
          { moveId: 5, level: 5 },
          { moveId: 6, level: 10 },
        ]),
        packLearnset([{ moveId: 2, level: 1 }]),
      ], 3),
    } as Partial<Record<NarcName, NarcStore>>,
    texts: {
      banks: {
        tr_names: ["None", "Cheren"],
        tr_classes: ["None", "Ace Trainer", "Leader"],
        pokedex: ["None", "Bulbasaur", "Ivysaur"],
        abilities: ["None", "Overgrow", "Chlorophyll", "Hidden"],
        items: ["None", "Potion"],
        moves: ["None", "Tackle", "Vine Whip", "Growl", "Razor Leaf", "Sleep Powder", "Solar Beam"],
      },
    },
    formats,
    trpokInfo: [{ template: 0, numPokemon: 0 }, { template, numPokemon: 1 }],
  };
}

function makeJak7Project(): ProjectState {
  const formats = getNarcFormats("Pt");
  const trainerRows = Array.from({ length: 341 }, () => ({} as Record<string, number>));
  trainerRows[338] = { template: 3, class: 85, unknown_1: 0, num_pokemon: 6, item_1: 0, item_2: 0, item_3: 0, item_4: 0, ai: 15, double_battle: 0 };
  trainerRows[340] = { template: 3, class: 85, unknown_1: 0, num_pokemon: 1, item_1: 0, item_2: 0, item_3: 0, item_4: 0, ai: 15, double_battle: 0 };
  const trdata = packRows(formats.trdata!, trainerRows);
  const trpokRows = [
    { ivs: 255, ability: 18, level: 59, species_id: 330, item_id: 188, move_1: 434, move_2: 446, move_3: 89, move_4: 53 },
    { ivs: 252, ability: 2, level: 61, species_id: 306, item_id: 234, move_1: 457, move_2: 416, move_3: 276, move_4: 419 },
    { ivs: 252, ability: 2, level: 58, species_id: 227, item_id: 0, move_1: 0, move_2: 0, move_3: 0, move_4: 0 },
    { ivs: 255, ability: 0, level: 62, species_id: 12, item_id: 0, move_1: 0, move_2: 0, move_3: 0, move_4: 0 },
    { ivs: 255, ability: 2, level: 55, species_id: 472, item_id: 0, move_1: 0, move_2: 0, move_3: 0, move_4: 0 },
    { ivs: 255, ability: 2, level: 60, species_id: 205, item_id: 0, move_1: 0, move_2: 0, move_3: 0, move_4: 0 },
  ];
  const trpokFiles: Uint8Array[] = Array.from({ length: 341 }, () => new Uint8Array());
  trpokFiles[338] = packGen4Trpok(3, trpokRows, "Pt");
  trpokFiles[340] = packGen4Trpok(3, [
    { ivs: 255, ability: 16, level: 59, species_id: 330, item_id: 188, move_1: 434, move_2: 446, move_3: 89, move_4: 53 },
  ], "Pt");

  const personalRows = Array.from({ length: 473 }, () => ({} as Record<string, number>));
  personalRows[12] = { gender: 127, ability_1: 14, ability_2: 0 };
  personalRows[205] = { gender: 127, ability_1: 5, ability_2: 5 };
  personalRows[227] = { gender: 127, ability_1: 51, ability_2: 5 };
  personalRows[306] = { gender: 127, ability_1: 5, ability_2: 69 };
  personalRows[330] = { gender: 127, ability_1: 26, ability_2: 26 };
  personalRows[472] = { gender: 127, ability_1: 8, ability_2: 52 };
  const personal = packRows(formats.personal!, personalRows);
  const arm9 = new Uint8Array(0xf0714 + 105);
  arm9[0xf0714 + 85] = 1;
  arm9[0x0793b8] = 0xf0;
  arm9[0x0793b9] = 0xb5;
  arm9[0x0793ba] = 0x93;
  arm9[0x0793bb] = 0xb0;
  arm9[0x0795a2] = 0x1d;
  arm9[0x0795a3] = 0x1c;
  arm9[0x0795a4] = 0x0f;
  arm9[0x0795a5] = 0x23;

  const trNames = namedRows(341, { 338: "Skylar", 340: "Carry" });
  const trClasses = namedRows(106, { 85: "Idol" });
  const pokedex = namedRows(473, { 12: "Butterfree", 205: "Forretress", 227: "Skarmory", 306: "Aggron", 330: "Flygon", 472: "Gliscor" });
  const abilities = namedRows(70, { 5: "Filter", 8: "Sand Veil", 14: "Compound Eyes", 26: "Sand Stream", 51: "Keen Eye", 52: "Hyper Cutter", 69: "Rock Head" });
  const items = namedRows(235, { 188: "Yache Berry", 234: "Leftovers" });
  const moves = namedRows(458, { 53: "Flamethrower", 89: "Earthquake", 276: "Superpower", 416: "Giga Impact", 419: "Avalanche", 434: "Draco Meteor", 446: "Stealth Rock", 457: "Head Smash" });

  return {
    session: {
      romName: "pknightfinal",
      generation: "gen4",
      baseVersion: "Pt",
      baseRom: "Pt",
      fairy: false,
      fileIds: { trdata: 1, trpok: 2, personal: 3 },
      blacklist: [],
    },
    romInfo: { title: "PKNIGHT", idCode: "JAK7", fileName: "pknightfinal.nds", size: trdata.length },
    arm9,
    overlays: {},
    narcs: {
      trdata: makeStore("trdata", trdata, trainerRows.length),
      trpok: makeStore("trpok", trpokFiles, trpokFiles.length),
      personal: makeStore("personal", personal, personalRows.length),
    } as Partial<Record<NarcName, NarcStore>>,
    texts: { banks: { tr_names: trNames, tr_classes: trClasses, pokedex, abilities, items, moves } },
    formats,
    trpokInfo: Array.from({ length: 341 }, (_, trainerId) => {
      if (trainerId === 338) return { template: 3, numPokemon: 6 };
      if (trainerId === 340) return { template: 3, numPokemon: 1 };
      return { template: 0, numPokemon: 0 };
    }),
  };
}

function namedRows(length: number, names: Record<number, string>): string[] {
  return Array.from({ length }, (_unused, index) => names[index] ?? String(index));
}

function packLearnset(rows: Array<{ moveId: number; level: number }>): Uint8Array {
  const out = new Uint8Array((25 + 1) * 4);
  rows.forEach((row, index) => {
    writeInt(out, index * 4, 2, row.moveId);
    writeInt(out, index * 4 + 2, 2, row.level);
  });
  writeInt(out, rows.length * 4, 2, 65535);
  writeInt(out, rows.length * 4 + 2, 2, 65535);
  return out;
}

function addTrainerTextFixtures(project: ProjectState): void {
  const bank: Gen5TextEntry[] = [
    ["0_0", "Battle start", 0],
    ["0_1", "Battle loss", 0],
    ["0_2", "Other trainer", 0],
  ];
  const rawFiles: Uint8Array[] = Array.from({ length: 383 }, () => new Uint8Array(0));
  rawFiles[381] = new Uint8Array(encodeGen5TextBank(bank));
  rawFiles[382] = new Uint8Array(encodeGen5TextBank([["0_0", "None", 0], ["0_1", "Cheren", 0]]));
  const messageTexts: Gen5TextEntry[][] = [];
  messageTexts[381] = [...bank.map((entry) => [...entry] as Gen5TextEntry)];
  messageTexts[382] = [
    ["0_0", "None", 0],
    ["0_1", "Cheren", 0],
  ];
  project.narcs.message_texts = makeStore("message_texts", rawFiles, rawFiles.length);
  project.texts.messageTexts = messageTexts;

  project.narcs.trtext_table = makeStore("trtext_table", [packLineTable([[1, 0], [1, 1], [4, 0]])], 1, "a/0/8/9");
  project.narcs.trtext_offsets = makeStore("trtext_offsets", [packOffsets([0, 0, 8, 8, 8])], 1, "a/0/9/0");
}

function makeStore(name: NarcName, data: Uint8Array | Uint8Array[], count: number, sourcePath = "test"): NarcStore {
  return {
    name,
    fileId: 1,
    sourcePath,
    fileCount: count,
    rawFiles: Array.isArray(data) ? data : splitRows(data, count),
    records: new Map(),
    dirty: new Set(),
  };
}

function packRows(format: FieldSpec[], rows: Array<Record<string, number>>): Uint8Array {
  const rowLength = format.reduce((sum, [size]) => sum + size, 0);
  const out = new Uint8Array(rowLength * rows.length);
  rows.forEach((row, rowIndex) => {
    let offset = rowIndex * rowLength;
    for (const [size, field] of format) {
      writeInt(out, offset, size, row[field] ?? 0);
      offset += size;
    }
  });
  return out;
}

function packTrpok(template: number, rows: Array<Record<string, number>>): Uint8Array {
  const fields = ["ivs", "ability", "level", "padding", "species_id", "form", ...(template & 2 ? ["item_id"] : []), ...(template & 1 ? ["move_1", "move_2", "move_3", "move_4"] : [])];
  const sizes = fields.map((field) => (["ivs", "ability", "level", "padding"].includes(field) ? 1 : 2));
  const rowLength = sizes.reduce((sum, size) => sum + size, 0);
  const out = new Uint8Array(rowLength * rows.length);
  rows.forEach((row, rowIndex) => {
    let offset = rowIndex * rowLength;
    fields.forEach((field, index) => {
      writeInt(out, offset, sizes[index], row[field] ?? 0);
      offset += sizes[index];
    });
  });
  return out;
}

function packGen4Trpok(template: number, rows: Array<Record<string, number>>, baseRom: "DP" | "Pt" | "HGSS"): Uint8Array {
  const hasItems = (template & 2) !== 0;
  const hasMoves = (template & 1) !== 0;
  const hasBallSeals = baseRom !== "DP";
  const rowLength = 6 + (hasItems ? 2 : 0) + (hasMoves ? 8 : 0) + (hasBallSeals ? 2 : 0);
  const out = new Uint8Array(rowLength * rows.length);
  rows.forEach((row, rowIndex) => {
    let offset = rowIndex * rowLength;
    writeInt(out, offset, 1, row.ivs ?? 0);
    writeInt(out, offset + 1, 1, row.ability ?? 0);
    writeInt(out, offset + 2, 2, row.level ?? 0);
    writeInt(out, offset + 4, 2, (((row.form ?? 0) & 0x3f) << 10) | ((row.species_id ?? 0) & 0x03ff));
    offset += 6;
    if (hasItems) {
      writeInt(out, offset, 2, row.item_id ?? 0);
      offset += 2;
    }
    if (hasMoves) {
      for (let move = 1; move <= 4; move += 1) {
        writeInt(out, offset, 2, row[`move_${move}`] ?? 0);
        offset += 2;
      }
    }
    if (hasBallSeals) writeInt(out, offset, 2, row.ball_seals ?? 0);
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

function packLineTable(rows: Array<[number, number]>): Uint8Array {
  const out = new Uint8Array(rows.length * 4);
  rows.forEach(([trainerId, typeId], index) => {
    writeInt(out, index * 4, 2, trainerId);
    writeInt(out, index * 4 + 2, 2, typeId);
  });
  return out;
}

function packOffsets(offsets: number[]): Uint8Array {
  const out = new Uint8Array(offsets.length * 2);
  offsets.forEach((offset, index) => writeInt(out, index * 2, 2, offset));
  return out;
}

function readLineTable(bytes: Uint8Array): Array<[number, number]> {
  const rows: Array<[number, number]> = [];
  for (let offset = 0; offset + 4 <= bytes.length; offset += 4) rows.push([readU16(bytes, offset), readU16(bytes, offset + 2)]);
  return rows;
}

function readOffsets(bytes: Uint8Array): number[] {
  const offsets: number[] = [];
  for (let offset = 0; offset + 2 <= bytes.length; offset += 2) offsets.push(readU16(bytes, offset));
  return offsets;
}

function readU16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}
