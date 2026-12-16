import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { addFilePath, Folder, saveFnt } from "../nds/fnt";
import { NARC } from "../nds/narc";
import { BW2_MESSAGE_BANKS, GEN4_MESSAGE_BANKS, GEN4_TYPES, type NarcName } from "../pokeweb/constants";
import {
  generateCalcDownload,
  generateCalcBridgePayload,
  generateDexDownloads,
  generateTextDocsDownload,
  enrichItemLocations,
  enrichTrainerLocations,
  getCalcBridgeConfig,
  parseGroundItemScripts,
  parseTrainerBattleScripts,
  trainerPokemonExportName,
} from "../pokeweb/docGeneratorModel";
import { getNarcFormats, type FieldSpec } from "../pokeweb/formats";
import { loadProjectFromRomBytes, readCalcReferenceBanks, refreshDecodedTextState } from "../pokeweb/loader";
import { OVERWORLD_GROUP_FORMATS, OVERWORLD_HEADER_FORMAT } from "../pokeweb/overworldModel";
import { updatePokemonField } from "../pokeweb/pokemonModel";
import { materializeProjectEdits } from "../pokeweb/projectMaterialize";
import { decodeRecord, markDirty, type NarcStore, type ProjectState, type TextState } from "../pokeweb/projectStore";
import { encodeGen4TextBank, encodeGen5TextBank, type Gen5TextEntry } from "../pokeweb/text";
import { parseTms } from "../pokeweb/tmModel";
import { TYPE_CHART_OFFSET, TYPE_CHART_TYPES, updateTypeChartValue } from "../pokeweb/typeChartModel";
import { createTrainerFieldTable, writeTrainerFieldTable, TRAINER_FIELD_CONDITIONS_PATH } from "../pokeweb/trainerFieldConditionsModel";
import { getTrainerPokemonAbilityOptions, getTrainerRecord } from "../pokeweb/trainerModel";
import { romFixtureExists } from "./romFixtures";

describe("docGeneratorModel", () => {
  for (const romName of ["cleanblack2.nds", "cleanwhite2.nds"]) {
    const romUrl = new URL(`../../../${romName}`, import.meta.url);
    it.skipIf(!romFixtureExists(romUrl))(`shows and exports PID-selected trainer abilities in ${romName}`, async () => {
      const project = await loadProjectFromRomBytes(new Uint8Array(readFileSync(romUrl)), romName, {
        selectedNarcs: ["trdata", "trpok", "personal"],
      });
      const trainer = getTrainerRecord(project, 3, { includeTexts: false });
      expect(trainer.readable.name).toBe("Aspen");
      expect(trainer.party.map((pokemon) => pokemon.abilitySlot)).toEqual([0, 0]);
      expect(getTrainerPokemonAbilityOptions(project, trainer.party[0])[0].label).toBe("Default (INFILTRATOR)");

      const download = generateCalcDownload(project, "BW2");
      const bridge = generateCalcBridgePayload(project, "BW2");
      for (const payload of [JSON.parse(download.contents.slice(14, -2)), JSON.parse(bridge.scriptText.slice(18, -1))]) {
        expect(Object.values(payload.formatted_sets.Whimsicott)).toContainEqual(expect.objectContaining({
          tr_id: 3, sub_index: 0, ability: "Infiltrator", abilityId: 151,
        }));
        expect(Object.values(payload.formatted_sets.Whirlipede)).toContainEqual(expect.objectContaining({
          tr_id: 8, sub_index: 0, ability: "Swarm", abilityId: 68,
        }));
      }
    });
  }

  it("wraps calc payloads in backup_data and injects the ROM title", () => {
    const project = makeProject();
    const file = generateCalcDownload(project, "Volt White Plus");

    expect(file.filename).toBe("voltwhiteplus-calc.js");
    expect(file.contents.startsWith("backup_data = ")).toBe(true);
    expect(file.contents).toContain('"title": "Volt White Plus"');
  });

  it("exports BW2 genders resolved from the trainer class and earlier party overrides", () => {
    const project = makeProject();
    project.arm9 = new Uint8Array(0x400);
    project.arm9.set([0x81, 0, 1, 0x48, 0x40, 0x5c, 0x70, 0x47, 0x21, 0x40, 0, 2, 0x10, 0xb5, 1, 0x22, 0x11, 0x42]);
    project.arm9[0x25] = 1;
    decodeRecord(project, "personal", 1).raw!.gender = 127;
    decodeRecord(project, "personal", 5).raw!.gender = 127;

    const genders = () => {
      const { formatted_sets: sets } = JSON.parse(generateCalcDownload(project, "Genders").contents.slice(14, -2));
      const party = Object.values<Record<string, { sub_index: number; gender: string }>>(sets)
        .flatMap(species => Object.values(species));
      return party.sort((left, right) => left.sub_index - right.sub_index).map(set => set.gender);
    };

    expect(genders()).toEqual(["Female", "Female"]);
    decodeRecord(project, "trpok", 7).raw!.ability_0 = 1;
    expect(genders()).toEqual(["Male", "Male"]);
  });

  it("exports the ROM move IDs and the trainer’s field, weather, HP and status", () => {
    const project = makeProject();
    setProjectMoves(project, [{}, { properties: 0x1081 }], ["", "Test Swing"]);
    const settings = new Uint8Array(16 + 8 * 6 * 6);
    const header = new DataView(settings.buffer);
    header.setUint32(0, 0x43545750, true);
    header.setUint16(4, 1, true);
    settings.set([0, 4, 0, 1, 51, 0], 16 + 7 * 6 * 6);
    project.fileSystem = { replacements: {}, additions: {
      [TRAINER_FIELD_CONDITIONS_PATH]: writeTrainerFieldTable(createTrainerFieldTable(8), 7, {
        weather: 1, customField: 0, fields: 4, player: 3, opponent: 16, playerSpikes: 2, playerToxicSpikes: 0,
        opponentSpikes: 0, opponentToxicSpikes: 1,
      }),
      "battle/trainer-customization.bin": settings,
    }};
    const result = JSON.parse(generateCalcBridgePayload(project, "Opening conditions").scriptText.slice(18, -1));
    expect(result.pokewebBattleRules).toMatchObject({ version: 1, baseGame: "BW2", moveData: [[1, "Test Swing", 0x1081, 0]] });
    const set = Object.values(result.formatted_sets.Bulbasaur)[0];
    expect(set).toMatchObject({
      weather: "Clear", fieldGlobal: ["gravity"], fieldLeft: ["reflect", "lightscreen"], fieldRight: ["tailwind"],
      spikesLeft: 2, toxicSpikesRight: 1, startingHpPercent: 51, status: "brn",
    });
  });

  it("skips editor-only tutor move lookups for calc and dex Pokemon exports", () => {
    const project = makeProject();
    const moves = project.texts.banks.moves ?? [];
    let findIndexCalls = 0;
    project.texts.banks.moves = new Proxy(moves, {
      get(target, property, receiver) {
        if (property === "findIndex") findIndexCalls += 1;
        return Reflect.get(target, property, receiver);
      },
    });

    generateCalcDownload(project, "Volt White Plus");
    generateDexDownloads(project, "Volt White Plus");

    expect(findIndexCalls).toBe(0);
  });

  it("exports ability descriptions and BW2 tutor compatibility in the legacy dex payload shape", () => {
    const project = makeProject();
    project.texts.messageTexts = Array.from({ length: 376 }, () => []);
    project.texts.messageTexts[375] = [
      ["0_0", " -", 0],
      ["0_1", "Powers up Grass-type moves\\nwhen in trouble.", 0],
      ["0_2", "The Pokemon raises opposing PP usage.", 0],
    ];

    const bulbasaur = decodeRecord(project, "personal", 1).raw!;
    bulbasaur.tutors = 2 ** 0;
    bulbasaur.driftveil_tutor = 2 ** 6;
    bulbasaur.lentimas_tutor = 2 ** 12;
    bulbasaur.humilau_tutor = 2 ** 10;
    bulbasaur.nacrene_tutor = 2 ** 13;

    const tutorBytes = new Uint8Array(60 * 12);
    writeInt(tutorBytes, 19 * 12, 4, 6); // Driftveil slot 6 -> Solar Beam
    writeInt(tutorBytes, 55 * 12, 4, 4); // Lentimas slot 12 -> Razor Leaf
    writeInt(tutorBytes, 10 * 12, 4, 2); // Humilau slot 10 -> Vine Whip
    writeInt(tutorBytes, 41 * 12, 4, 3); // Nacrene slot 13 -> Growl
    project.narcs.tutor_moves = makeStore("tutor_moves", [tutorBytes], 1);

    const [file] = generateDexDownloads(project, "Volt White Plus");
    const payload = JSON.parse(String(file.contents).replace(/^overrides = /u, "").replace(/;\n$/u, ""));

    expect(payload.abilities.overgrow).toEqual({
      name: "Overgrow",
      desc: "Powers up Grass-type moves when in trouble.",
    });
    expect(payload.abilities.pressure).toEqual({
      name: "Pressure",
      desc: "The Pokemon raises opposing PP usage.",
    });
    expect(payload.poks.Bulbasaur.learnset_info.tutors).toEqual([
      "Grass Pledge",
      "Solar Beam",
      "Razor Leaf",
      "Vine Whip",
      "Growl",
    ]);
    expect(payload.poks.Ivysaur.learnset_info.tutors).toEqual([]);
  });

  it("builds Gen 5 Dynamic Calc bridge payloads from generated calc data", () => {
    const project = makeProject();
    const payload = generateCalcBridgePayload(project, "Volt White Plus");

    expect(payload).toMatchObject({
      type: "ddex:calc-sync",
      config: {
        gen: 5,
        damageGen: 5,
        typeChart: 5,
        critGen: 5,
        switchIn: 5,
        gameSwitchIn: 5,
        sourceType: "full",
        baseGame: "BW2",
        mechanics: "vanilla",
        customPoks: true,
      },
      fileName: "voltwhiteplus_npoint_data.js",
      sourceGen: 5,
      title: "Volt White Plus",
    });
    expect(payload.scriptText.startsWith("var backup_data = ")).toBe(true);
    expect(payload.scriptText.endsWith(";")).toBe(true);
    expect(payload.scriptText).toContain('"title": "Volt White Plus"');
  });

  it("selects the Nintendo DS save reader family from the ROM base", () => {
    expect(getCalcBridgeConfig("BW").baseGame).toBe("BW");
    expect(getCalcBridgeConfig("BW2").baseGame).toBe("BW2");
    expect(getCalcBridgeConfig("Pt").baseGame).toBe("");
  });

  it("exports trainer NARC member indexes as calc trainer IDs", () => {
    const project = makeProject();
    const file = generateCalcDownload(project, "Volt White Plus");
    const payload = JSON.parse(file.contents.replace(/^backup_data = /u, "").replace(/;\n$/u, ""));
    const exportedSets = Object.values(payload.formatted_sets as Record<string, Record<string, { tr_id: number }>>)
      .flatMap((sets) => Object.values(sets));

    // The fixture deliberately leaves trainer members 0-6 empty. Export must
    // retain member 7, rather than compacting it to the first populated row.
    expect(exportedSets.length).toBeGreaterThan(0);
    expect(new Set(exportedSets.map((set) => set.tr_id))).toEqual(new Set([7]));

    const bridge = generateCalcBridgePayload(project, "Volt White Plus");
    const bridgePayload = JSON.parse(bridge.scriptText.replace(/^var backup_data = /u, "").replace(/;$/u, ""));
    const bridgeSets = Object.values(bridgePayload.formatted_sets as Record<string, Record<string, { tr_id: number }>>)
      .flatMap((sets) => Object.values(sets));
    expect(new Set(bridgeSets.map((set) => set.tr_id))).toEqual(new Set([7]));
  });

  it("packages Pokemon, move, and trainer text docs in one zip", () => {
    const project = makeProject();
    const file = generateTextDocsDownload(project, "Volt White Plus");
    const zipText = new TextDecoder().decode(file.contents);

    expect(file.filename).toBe("voltwhiteplus_text_docs.zip");
    expect(file.mimeType).toBe("application/zip");
    expect(zipText).toContain("voltwhiteplus_pokedex.txt");
    expect(zipText).toContain("voltwhiteplus_moves.txt");
    expect(zipText).toContain("voltwhiteplus_trainers.txt");
    expect(zipText).toContain("1 - Bulbasaur");
  });

  it("preserves Spanish names from encrypted message banks in all three UTF-8 docs", () => {
    const project = makeProject();
    project.texts.banks.moves![1] = "DEMOLICIÓN";
    project.texts.banks.moves![2] = "PUÑO FUEGO";
    project.texts.banks.abilities![1] = "Clorofila áéíóúñü";
    project.texts.banks.tr_classes![1] = "Niña";
    project.texts.banks.tr_names![7] = "Íñigo";
    project.texts.banks.items![25] = "Poción";
    project.texts.banks.locations![0] = "Ciudad Mayólica";
    const messageFiles: Uint8Array[] = Array.from({ length: 488 }, () => new Uint8Array());
    for (const [source, bankName] of BW2_MESSAGE_BANKS) {
      const entries = project.texts.banks[bankName]!.map((text, index): Gen5TextEntry => [`0_${index}`, text, 0]);
      messageFiles[typeof source === "number" ? source : source[0]] = encodeGen5TextBank(entries);
    }
    project.narcs.message_texts = makeStore("message_texts", messageFiles, messageFiles.length);
    project.narcs.moves = makeStore("moves", Array.from({ length: 7 }, () => packRows(project.formats.moves!, [{}])), 7);
    refreshDecodedTextState(project);

    const zip = generateTextDocsDownload(project, "Black 2 Spain");
    const files = unzipSync(zip.contents);
    const pokedex = strFromU8(files["black2spain_pokedex.txt"]);
    const moves = strFromU8(files["black2spain_moves.txt"]);
    const trainers = strFromU8(files["black2spain_trainers.txt"]);

    expect(pokedex).toContain("1 - Demolición");
    expect(pokedex).toContain("15 - Puño Fuego");
    expect(pokedex).toContain("Clorofila áéíóúñü");
    expect(moves).toContain("Demolición");
    expect(moves).toContain("Puño Fuego");
    expect(trainers).toContain("Niña Íñigo");
    expect(trainers).toContain("Poción");
    expect(trainers).toContain("Ciudad Mayólica");
    expect(project.texts.messageTexts![403][1][1]).toBe("DEMOLICIÓN");
    expect(project.narcs.message_texts.dirty.size).toBe(0);
  });

  it("parses global item scripts for StoreInVar/WorkSetConst ground item ids", () => {
    const map = parseGroundItemScripts(makeGroundItemScriptBytes());

    expect(map.get(7001)).toBe(25);
    expect(map.has(7000)).toBe(false);
  });

  it("parses direct trainer battle commands from local script files", () => {
    expect(parseTrainerBattleScripts(makeTrainerBattleScriptBytes(), 20)).toEqual([7, 6]);
  });

  it("resolves trainer IDs assigned to work variables on reachable script paths", () => {
    const bytes = new Uint8Array(38);
    writeInt(bytes, 0, 4, 2);
    writeInt(bytes, 4, 2, 0xfd13);
    [
      0x28, 0x8000, 178,
      0x85, 0x8000, 0, 0,
      0x28, 0x8000, 179,
      0x94, 0x8000, 0, 0, 0,
      0x02,
    ].forEach((value, index) => writeInt(bytes, 6 + index * 2, 2, value));

    expect(parseTrainerBattleScripts(bytes, 813, "BW2")).toEqual([178, 179]);
  });

  it("uses the map overlay command layout before reading later battles", () => {
    const bytes = new Uint8Array(20);
    writeInt(bytes, 0, 4, 2);
    writeInt(bytes, 4, 2, 0xfd13);
    [1000, 0, 0x85, 341, 0, 0, 0x02].forEach((value, index) => writeInt(bytes, 6 + index * 2, 2, value));

    expect(parseTrainerBattleScripts(bytes, 813, "BW2")).toEqual([]);
    expect(parseTrainerBattleScripts(bytes, 813, "BW2", { overlayId: 52 })).toEqual([341]);
  });

  it("does not locate N from the Mistralton ItemSub operands or unreachable bytes", () => {
    const bytes = new Uint8Array(26);
    writeInt(bytes, 0, 4, 4);
    writeInt(bytes, 4, 2, 0xfd13);
    // cleanwhite2 script 222: ItemSub(item 134, quantity 5, result 0x802d).
    // The old byte scan read item 134 (0x86) as a multi-trainer battle opcode.
    [0xb6, 134, 5, 0x802d, 0x02, 0x85, 7, 0, 0].forEach((value, index) => writeInt(bytes, 8 + index * 2, 2, value));

    expect(parseTrainerBattleScripts(bytes, 813, "BW2")).toEqual([]);
    expect(parseTrainerBattleScripts(bytes, 813, "BW")).toEqual([]);
  });

  it("follows signed calls to trainer battles outside the entry's sequential range", () => {
    const bytes = new Uint8Array(28);
    writeInt(bytes, 0, 4, 16); // Entry starts at 20; its helper precedes it.
    writeInt(bytes, 4, 2, 0xfd13);
    [0x85, 7, 0, 0, 0x05].forEach((value, index) => writeInt(bytes, 8 + index * 2, 2, value));
    writeInt(bytes, 20, 2, 0x04);
    writeInt(bytes, 22, 4, -18);
    writeInt(bytes, 26, 2, 0x02);

    expect(parseTrainerBattleScripts(bytes, 20)).toEqual([7]);
  });

  it("stops at unknown commands rather than interpreting their operands as battles", () => {
    const bytes = new Uint8Array(18);
    writeInt(bytes, 0, 4, 4);
    writeInt(bytes, 4, 2, 0xfd13);
    [0xffff, 0x85, 7, 0, 0].forEach((value, index) => writeInt(bytes, 8 + index * 2, 2, value));

    expect(parseTrainerBattleScripts(bytes, 20)).toEqual([]);
  });

  it("finds odd-aligned trainer battle commands and applies their header difficulty", () => {
    const project = makeProject();
    const headerFormat = project.formats.headers!;
    project.narcs.headers = makeStore(
      "headers",
      [
        packRows(
          headerFormat,
          Array.from({ length: 64 }, (_, index): Record<string, number> =>
            index === 63 ? { script_id: 126, location_name_id: 1, name_icon: 2 << 13 } : {},
          ),
        ),
      ],
      1,
    );
    project.narcs.scripts!.rawFiles[126] = makeOddAlignedTrainerBattleScriptBytes();
    project.narcs.trdata = makeStore("trdata", Array.from({ length: 768 }, () => new Uint8Array()), 768);
    project.texts.banks.locations = ["Unknown Location", "Nimbasa City"];

    enrichTrainerLocations(project);

    expect(project.docs?.trainerLocations["767"]).toContain("Nimbasa City");
    expect(project.docs?.trainerDiffs["767"]).toBe(2);
  });

  it("enriches trainer locations from overworld script ids", () => {
    const project = makeProject();
    const result = enrichTrainerLocations(project);

    expect(result.count).toBe(3);
    expect(project.docs?.trainerLocations).toEqual({ "6": ["Black City"], "7": ["Black City"] });
    expect(project.docs?.trainerLocationSources).toEqual({
      "6": [{ location: "Black City", overworldId: 0 }],
      "7": [{ location: "Black City", overworldId: 0 }],
    });
    expect(project.docs?.trainerDiffs).toEqual({ "6": 3, "7": 3 });
  });

  it("keeps the exact script overworld for indirect stadium trainer locations", () => {
    const project = makeProject();
    project.headers = { count: 2, rows: {
      1: { index: 0, script_id: 0, overworlds_id: 0, location_name: "Nimbasa City" },
      2: { index: 1, script_id: 3, overworlds_id: 1, location_name: "Nimbasa City" },
    } } as ProjectState["headers"];
    project.narcs.overworlds!.fileCount = 2;
    project.narcs.overworlds!.rawFiles = [new Uint8Array(8), new Uint8Array(8)];
    const script = new Uint8Array(16);
    writeInt(script, 0, 4, 2);
    [0xfd13, 0x1e3, 0, 0, 1, 0x02].forEach((value, i) => writeInt(script, 4 + i * 2, 2, value));
    project.narcs.scripts!.rawFiles[3] = script;
    const archive = new NARC();
    archive.files = [new Uint8Array(8)];
    writeInt(archive.files[0]!, 2, 2, 1);
    writeInt(archive.files[0]!, 6, 2, 1);
    project.trainerLocationTables = { stadium: { fileId: 553, bytes: archive.save() } };

    enrichTrainerLocations(project);

    expect(project.docs?.trainerLocations["1"]).toEqual(["Nimbasa City"]);
    expect(project.docs?.trainerLocationSources?.["1"]).toEqual([{ location: "Nimbasa City", overworldId: 1 }]);
  });

  it("retains the originating overworld when several files have the same location name", () => {
    const project = makeProject();
    project.headers = {
      count: 2,
      rows: {
        1: { index: 0, location_name: "Castelia City", overworlds_id: 0, script_id: 0 },
        2: { index: 1, location_name: "Castelia City", overworlds_id: 1, script_id: 3 },
      },
    };
    project.narcs.overworlds = makeStore("overworlds", [new Uint8Array(8), makeOverworldBytes()], 2);

    enrichTrainerLocations(project);

    // Trainer 7 is an NPC; trainer 6 is found only in the second header's battle script.
    expect(project.docs?.trainerLocationSources).toEqual({
      "6": [{ location: "Castelia City", overworldId: 1 }],
      "7": [{ location: "Castelia City", overworldId: 1 }],
    });
    project.narcs.overworlds = makeStore("overworlds", [new Uint8Array(8), new Uint8Array(8)], 2);
    project.headers.rows[2].script_id = 0;
    enrichTrainerLocations(project);
    expect(project.docs?.trainerLocationSources).toEqual({});
  });

  it("adds trainer difficulty adjustments to generated calc sets", () => {
    const project = makeProject();
    const file = generateCalcDownload(project, "Volt White Plus");
    const payload = JSON.parse(file.contents.replace(/^backup_data = /u, "").replace(/;\n$/u, ""));

    expect(payload.formatted_sets.Bulbasaur["Lvl 42 Ace Trainer Dan - Black City"].diff).toBe(3);
  });

  it("uses the active battle's map instead of a parked duplicate with a larger delta", () => {
    const project = makeParkedTrainerProject();
    project.docs!.trainerDiffs[7] = 7; // A saved project's old enrichment must not survive export.
    const payload = JSON.parse(generateCalcDownload(project, "test").contents.slice(14, -2));
    expect(project.docs?.trainerLocationSources?.[7]).toEqual([{ location: "Inside", overworldId: 1 }]);
    expect(payload.formatted_sets.Bulbasaur["Lvl 42 Ace Trainer Dan - Inside"]).toMatchObject({ level: 42, diff: 0 });
  });

  it("filters parked standard trainer NPCs and works with retained matrix archives", () => {
    const project = makeParkedTrainerProject();
    const raw = decodeRecord(project, "overworlds", 0).raw!;
    raw.npc_0_script_id = 3007;
    project.narcs.scripts!.rawFiles[3] = new Uint8Array();
    const archive = new NARC();
    archive.files = project.narcs.matrix!.rawFiles;
    project.trainerLocationTables = { matrix: { fileId: 42, bytes: archive.save() } };
    delete project.narcs.matrix;
    enrichTrainerLocations(project);
    expect(project.docs?.trainerDiffs[7]).toBe(0);
    expect(project.docs?.trainerLocationSources?.[7]).toEqual([{ location: "Inside", overworldId: 1 }]);
  });

  it("retains a shared entry used by an active NPC and actors placed by scripts", () => {
    const project = makeParkedTrainerProject();
    const raw = decodeRecord(project, "overworlds", 0).raw!;
    raw.npc_count = 2;
    raw.npc_1_overworld_id = 1;
    raw.npc_1_script_id = 1;
    raw.npc_1_x_cord = 0;
    raw.npc_1_y_cord = 0;
    enrichTrainerLocations(project);
    expect(project.docs?.trainerDiffs[7]).toBe(4);

    raw.npc_count = 1;
    for (const placement of [[0x6d, 0, 0, 0, 0, 0], [0x24f, 0, 0, 0, 0, 0, 0]]) {
      project.narcs.scripts!.rawFiles[3] = simpleTrainerScript([...placement, 0x85, 7, 0, 0]);
      enrichTrainerLocations(project);
      expect(project.docs?.trainerDiffs[7]).toBe(4);
    }
  });

  it("keeps parent-zone variants and falls back conservatively without matrix data", () => {
    const project = makeParkedTrainerProject();
    const row = project.headers!.rows[1];
    row.index = 2;
    row.parent_map_id = 0;
    const raw = decodeRecord(project, "overworlds", 0).raw!;
    raw.npc_0_x_cord = 0;
    enrichTrainerLocations(project);
    expect(project.docs?.trainerDiffs[7]).toBe(4);

    raw.npc_0_x_cord = 64;
    delete project.narcs.matrix;
    enrichTrainerLocations(project);
    expect(project.docs?.trainerDiffs[7]).toBe(4);
  });

  it("does not give multi-battle allies the opponents' Challenge Mode delta", () => {
    const project = makeProject();
    project.narcs.overworlds = makeStore("overworlds", [new Uint8Array(8)], 1);
    project.narcs.scripts!.rawFiles[3] = simpleTrainerScript([0x86, 7, 6, 5, 0]);
    enrichTrainerLocations(project);
    expect(project.docs?.trainerDiffs).toEqual({ 7: 0, 6: 3, 5: 3 });
  });

  it("exports weather set before the actual battle without changing party levels", () => {
    const project = makeParkedTrainerProject();
    project.narcs.scripts!.rawFiles[4] = simpleTrainerScript([0x136, 2, 3, 0x85, 7, 0, 0]);
    const payload = JSON.parse(generateCalcDownload(project, "test").contents.slice(14, -2));
    expect(payload.formatted_sets.Bulbasaur["Lvl 42 Ace Trainer Dan - Inside"]).toMatchObject({ level: 42, diff: 0, weather: "Rain" });
  });

  it("ignores unbound old battle entries when inferring scripted weather", () => {
    const project = makeParkedTrainerProject();
    const first = simpleTrainerScript([0x85, 7, 0, 0]).subarray(6);
    const second = simpleTrainerScript([0x136, 12, 3, 0x85, 7, 0, 0]).subarray(6);
    const bytes = new Uint8Array(10 + first.length + second.length);
    writeInt(bytes, 0, 4, 6);
    writeInt(bytes, 4, 4, 2 + first.length);
    writeInt(bytes, 8, 2, 0xfd13);
    bytes.set(first, 10); bytes.set(second, 10 + first.length);
    project.narcs.scripts!.rawFiles[4] = bytes;
    decodeRecord(project, "overworlds", 1).raw!.npc_0_script_id = 2;
    const payload = JSON.parse(generateCalcDownload(project, "test").contents.slice(14, -2));
    expect(payload.formatted_sets.Bulbasaur["Lvl 42 Ace Trainer Dan - Inside"].weather).toBe("Sand");
  });

  it("exports constant calendar weather and omits weather that varies by date", () => {
    const project = makeParkedTrainerProject();
    const calendar = new NARC();
    calendar.files = [new Uint8Array(366).fill(2), new Uint8Array(6)];
    writeInt(calendar.files[1]!, 0, 2, 1);
    writeInt(calendar.files[1]!, 2, 2, 1); // The active indoor map's zone ID.
    project.trainerLocationTables = { weatherCalendar: { fileId: 42, bytes: calendar.save() } };
    const exportSet = () => JSON.parse(generateCalcDownload(project, "test").contents.slice(14, -2)).formatted_sets.Bulbasaur["Lvl 42 Ace Trainer Dan - Inside"];
    expect(exportSet().weather).toBe("Rain");
    calendar.files[0]![0] = 0;
    project.fileSystem = { replacements: { 42: calendar.save() } } as ProjectState["fileSystem"];
    expect(exportSet().weather).toBeUndefined();
  });

  it("keeps one-based Pokemon and move replacement maps aligned with vanilla names", () => {
    const project = makeProject();
    project.texts.banks.pokedex = ["None", "Bulbasaur", "Saplingasaur", "Venusaur", "Charmander"];
    project.texts.banks.moves = ["None", "Pound", "Karate Chop", "Double Slap", "Meteor Punch"];
    const file = generateCalcDownload(project, "Volt White Plus");
    const payload = JSON.parse(file.contents.replace(/^backup_data = /u, "").replace(/;\n$/u, ""));

    expect(payload.pok_replacements).toEqual({ ivysaur: "saplingasaur" });
    expect(payload.move_replacements).toEqual({ cometpunch: "meteorpunch" });
    expect(payload.pok_replacements).not.toMatchObject({ ivysaur: "bulbasaur", charmander: "venusaur" });
    expect(payload.move_replacements).not.toMatchObject({ karatechop: "pound", doubleslap: "karatechop" });
  });

  it("normalizes calc item names to Showdown spellings", () => {
    const project = makeProject();
    project.texts.banks.items![25] = "BlackGlasses";
    const file = generateCalcDownload(project, "Volt White Plus");
    const payload = JSON.parse(file.contents.replace(/^backup_data = /u, "").replace(/;\n$/u, ""));

    expect(Object.values(payload.item_replacements)).toContain("blackglasses");
    expect(payload.poks.Bulbasaur.items).toEqual(["Black Glasses", "None", "None"]);
    expect(payload.formatted_sets.Bulbasaur["Lvl 42 Ace Trainer Dan - Black City"].reward_item).toBe("Black Glasses");
  });

  it("canonicalizes calc held items, rewards, wild items and sync without changing dex or ROM names", () => {
    const project = makeProject();
    project.texts.banks.items![25] = "Tera K Rock";
    project.narcs.trdata!.rawFiles[7] = packRows(project.formats.trdata!, [
      { template: 2, class: 1, reward_item: 25, num_pokemon: 2 },
    ]);
    project.trpokInfo[7].template = 2;
    project.narcs.trpok!.rawFiles[7] = packRows(
      [[1, "ivs"], [1, "ability"], [1, "level"], [1, "padding"], [2, "species_id"], [2, "form"], [2, "item_id"]],
      [
        { ivs: 255, ability: 16, level: 42, species_id: 1, item_id: 25 },
        { ivs: 255, ability: 16, level: 43, species_id: 4, form: 1, item_id: 0 },
      ],
    );
    const file = generateCalcDownload(project, "Cascade");
    const payload = JSON.parse(file.contents.replace(/^backup_data = /u, "").replace(/;\n$/u, ""));
    const set = payload.formatted_sets.Bulbasaur["Lvl 42 Ace Trainer Dan - Black City"];
    expect(set.item).toBe("Tera K-Rock");
    expect(set.reward_item).toBe("Tera K-Rock");
    expect(payload.poks.Bulbasaur.items).toEqual(["Tera K-Rock", "None", "None"]);
    expect(Object.values(payload.item_replacements)).toContain("terakrock");
    expect(file.itemValidation!.normalized).toContainEqual({ from: "Tera K Rock", to: "Tera K-Rock" });
    expect(file.itemValidation!.unmatched).not.toContain("Tera K Rock");
    expect(payload).not.toHaveProperty("itemValidation");

    const bridge = generateCalcBridgePayload(project, "Cascade");
    expect(JSON.parse(bridge.scriptText.replace(/^var backup_data = /u, "").replace(/;$/u, ""))).toEqual(payload);
    expect(bridge.itemValidation).toEqual(file.itemValidation);
    const [dex] = generateDexDownloads(project, "Cascade");
    const dexPayload = JSON.parse(String(dex.contents).replace(/^overrides = /u, "").replace(/;\n$/u, ""));
    expect(dexPayload.poks.Bulbasaur.items[0]).toBe("Tera K Rock");
    expect(project.texts.banks.items![25]).toBe("Tera K Rock");
  });

  it("preserves and reports unknown calc item names rather than hiding them", () => {
    const project = makeProject();
    project.texts.banks.items![25] = "New Hack Item";
    const file = generateCalcDownload(project, "Test");
    const payload = JSON.parse(file.contents.replace(/^backup_data = /u, "").replace(/;\n$/u, ""));
    expect(payload.poks.Bulbasaur.items[0]).toBe("New Hack Item");
    expect(payload.formatted_sets.Bulbasaur["Lvl 42 Ace Trainer Dan - Black City"].reward_item).toBe("New Hack Item");
    expect(Object.values(payload.item_replacements)).toContain("newhackitem");
    expect(file.itemValidation!.unmatched.filter((name) => name === "New Hack Item")).toEqual(["New Hack Item"]);
  });

  it("accepts sparse item banks during calc validation", () => {
    const project = makeProject();
    delete project.texts.banks.items![10];
    expect(() => generateCalcDownload(project, "Test")).not.toThrow();
  });

  it("preserves the HP acronym in Hidden Power move names", () => {
    const project = makeProject();
    setProjectMoves(project, [{}, { type: 1, category: 1, power: 60, accuracy: 100, pp: 15 }], ["None", "HP FIGHTING"]);
    const file = generateCalcDownload(project, "Volt White Plus");
    const payload = JSON.parse(file.contents.replace(/^backup_data = /u, "").replace(/;\n$/u, ""));

    expect(payload.moves).toHaveProperty("HP Fighting");
    expect(payload.moves).not.toHaveProperty("Hp Fighting");
    expect(payload.formatted_sets.Bulbasaur["Lvl 42 Ace Trainer Dan - Black City"].moves).toContain("HP Fighting");
  });

  it("exports crit, recoil, drain, and heal metadata to calc and dex moves", () => {
    const project = makeProject();
    setProjectMoves(
      project,
      [
        {},
        { type: 1, category: 1, power: 90, accuracy: 100, pp: 20, crit: 1, recoil: 231 },
        { type: 11, effect_category: 8, category: 2, power: 75, accuracy: 100, pp: 10, recoil: 50 },
        { type: 0, effect_category: 3, category: 0, accuracy: 101, pp: 10, healing: 50, target: 7 },
        { type: 1, category: 1, power: 40, accuracy: 100, pp: 10, crit: 6 },
        { type: 0, category: 1, power: 120, accuracy: 100, pp: 15, recoil: 223 },
        { type: 1, category: 1, power: 40, accuracy: 100, pp: 10 },
        { type: 0, category: 1, power: 50, accuracy: 101, pp: 1, healing: 231 },
      ],
      ["None", "Take Down", "Giga Drain", "Recover", "Storm Throw", "Double-Edge", "Pound", "Struggle"],
    );

    const calcFile = generateCalcDownload(project, "Volt White Plus");
    const calcMoves = JSON.parse(calcFile.contents.replace(/^backup_data = /u, "").replace(/;\n$/u, "")).moves;
    const [dexFile] = generateDexDownloads(project, "Volt White Plus");
    const dexMoves = JSON.parse(String(dexFile.contents).replace(/^overrides = /u, "").replace(/;\n$/u, "")).moves;

    for (const moves of [calcMoves, dexMoves]) {
      expect(moves["Take Down"]).toMatchObject({ critRatio: 2, recoil: [1, 4] });
      expect(moves["Giga Drain"].drain).toEqual([1, 2]);
      expect(moves.Recover.heal).toEqual([1, 2]);
      expect(moves["Storm Throw"]).toMatchObject({ critRatio: 7, willCrit: true });
      expect(moves["Double-Edge"].recoil).toEqual([33, 100]);
      expect(moves.Pound).not.toHaveProperty("critRatio");
      expect(moves.Pound).not.toHaveProperty("recoil");
      expect(moves.Pound).not.toHaveProperty("drain");
      expect(moves.Pound).not.toHaveProperty("heal");
      expect(moves.Struggle).not.toHaveProperty("heal");
    }
  });

  it("exports Sheer Force secondaries only for target afflictions, target drops, and user boosts", () => {
    const project = makeProject();
    setProjectMoves(
      project,
      [
        {},
        {
          type: 1,
          effect_category: 7,
          category: 1,
          power: 120,
          accuracy: 100,
          pp: 5,
          target: 0,
          effect: 229,
          stat_1: 2,
          stat_2: 4,
          magnitude_1: 255,
          magnitude_2: 255,
          stat_chance_1: 100,
          stat_chance_2: 100,
        },
        {
          type: 1,
          effect_category: 7,
          category: 1,
          power: 100,
          accuracy: 90,
          pp: 10,
          target: 0,
          effect: 218,
          stat_1: 5,
          magnitude_1: 255,
          stat_chance_1: 100,
        },
        {
          type: 8,
          effect_category: 7,
          category: 1,
          power: 100,
          accuracy: 85,
          pp: 10,
          target: 0,
          effect: 139,
          stat_1: 1,
          magnitude_1: 1,
          stat_chance_1: 20,
        },
        {
          type: 7,
          effect_category: 6,
          category: 2,
          power: 80,
          accuracy: 100,
          pp: 15,
          target: 0,
          effect: 72,
          stat_1: 4,
          magnitude_1: 255,
          stat_chance_1: 20,
        },
        {
          type: 9,
          effect_category: 4,
          category: 2,
          power: 95,
          accuracy: 100,
          pp: 15,
          target: 0,
          result_effect: 4,
          effect_chance: 10,
          status: 1,
          effect: 4,
        },
        {
          type: 0,
          effect_category: 2,
          category: 0,
          power: 0,
          accuracy: 101,
          pp: 40,
          target: 7,
          effect: 10,
          stat_1: 1,
          magnitude_1: 1,
        },
        {
          type: 0,
          effect_category: 2,
          category: 0,
          power: 0,
          accuracy: 100,
          pp: 40,
          target: 5,
          effect: 18,
          stat_1: 1,
          magnitude_1: 255,
        },
      ],
      ["None", "Close Combat", "Hammer Arm", "Meteor Mash", "Shadow Ball", "Flamethrower", "Howl", "Growl"],
    );
    const calcFile = generateCalcDownload(project, "Volt White Plus");
    const calcPayload = JSON.parse(calcFile.contents.replace(/^backup_data = /u, "").replace(/;\n$/u, ""));
    const [dexFile] = generateDexDownloads(project, "Volt White Plus");
    const dexPayload = JSON.parse(String(dexFile.contents).replace(/^overrides = /u, "").replace(/;\n$/u, ""));

    expect(calcPayload.moves["Close Combat"]).not.toHaveProperty("secondaries");
    expect(calcPayload.moves["Hammer Arm"]).not.toHaveProperty("secondaries");
    expect(calcPayload.moves["Meteor Mash"].secondaries).toBe(true);
    expect(calcPayload.moves["Shadow Ball"].secondaries).toBe(true);
    expect(calcPayload.moves.Flamethrower.secondaries).toBe(true);
    expect(calcPayload.moves.Howl.secondaries).toBe(true);
    expect(calcPayload.moves.Growl.secondaries).toBe(true);
    expect(Object.values(calcPayload.moves).some((move) => Object.hasOwn(move as object, "sf"))).toBe(false);

    expect(dexPayload.moves["Close Combat"]).not.toHaveProperty("secondaries");
    expect(dexPayload.moves["Hammer Arm"]).not.toHaveProperty("secondaries");
    expect(dexPayload.moves["Meteor Mash"].secondaries).toBe(true);
    expect(dexPayload.moves["Shadow Ball"].secondaries).toBe(true);
    expect(dexPayload.moves.Flamethrower.secondaries).toBe(true);
    expect(Object.values(dexPayload.moves).some((move) => Object.hasOwn(move as object, "sf"))).toBe(false);
  });

  it("exports alt form personal records and trainer abilities to calc and dex data", () => {
    const project = makeProject();
    const calcFile = generateCalcDownload(project, "Volt White Plus");
    const calcPayload = JSON.parse(calcFile.contents.replace(/^backup_data = /u, "").replace(/;\n$/u, ""));
    const [dexFile] = generateDexDownloads(project, "Volt White Plus");
    const dexPayload = JSON.parse(String(dexFile.contents).replace(/^overrides = /u, "").replace(/;\n$/u, ""));

    expect(calcPayload.poks["Deoxys-Attack"]).toMatchObject({
      name: "Deoxys-Attack",
      num: 5,
      bs: { hp: 55, at: 100 },
      abs: ["Pressure", "None", "None"],
    });
    expect(dexPayload.poks.Deoxys).toMatchObject({
      baseForme: "Base",
      otherFormes: ["Deoxys-Attack"],
      formeOrder: ["Deoxys", "Deoxys-Attack"],
    });
    expect(dexPayload.poks["Deoxys-Attack"]).toMatchObject({
      name: "Deoxys-Attack",
      num: 5,
      baseSpecies: "Deoxys",
      forme: "Attack",
    });
    expect(calcPayload.formatted_sets["Deoxys-Attack"]["Lvl 43 Ace Trainer Dan - Black City"]).toMatchObject({
      ability: "Pressure",
      form: 1,
    });
    expect(calcPayload.formatted_sets.Deoxys).toBeUndefined();
  });

  it.each([2, 3])("defaults empty trainer ability slot %i to each form's first ability", (slot) => {
    const project = makeProject();
    project.texts.banks.abilities![0] = " -";
    // The base and alternate form deliberately have different first abilities.
    project.narcs.trpok!.rawFiles[7][1] = slot * 16;
    project.narcs.trpok!.rawFiles[7][9] = slot * 16;

    const file = generateCalcDownload(project, "Volt White Plus");
    const payload = JSON.parse(file.contents.replace(/^backup_data = /u, "").replace(/;\n$/u, ""));
    expect(payload.formatted_sets.Bulbasaur["Lvl 42 Ace Trainer Dan - Black City"].ability).toBe("Overgrow");
    expect(payload.formatted_sets["Deoxys-Attack"]["Lvl 43 Ace Trainer Dan - Black City"].ability).toBe("Pressure");

    const bridge = generateCalcBridgePayload(project, "Volt White Plus");
    expect(JSON.parse(bridge.scriptText.replace(/^var backup_data = /u, "").replace(/;$/u, ""))).toEqual(payload);
    expect(project.narcs.personal!.dirty.size).toBe(0);
    expect(project.narcs.trpok!.dirty.size).toBe(0);
    expect(project.narcs.trpok!.rawFiles[7][1]).toBe(slot * 16);
    expect(project.narcs.trpok!.rawFiles[7][9]).toBe(slot * 16);
  });

  it.each([2, 3])("exports an explicit trainer ability slot %i and resolves the next Default independently", (slot) => {
    const project = makeProject();
    project.texts.banks.abilities![0] = "EMPTY";
    updatePokemonField(project, 1, "personal", `ability_${slot}`, "2");
    project.narcs.trpok!.rawFiles[7][1] = slot * 16;
    project.narcs.trpok!.rawFiles[7][9] = 0;

    const payload = JSON.parse(generateCalcDownload(project, "Volt White Plus").contents.replace(/^backup_data = /u, "").replace(/;\n$/u, ""));
    expect(payload.formatted_sets.Bulbasaur["Lvl 42 Ace Trainer Dan - Black City"].ability).toBe("Pressure");
    expect(payload.formatted_sets["Deoxys-Attack"]["Lvl 43 Ace Trainer Dan - Black City"].ability).toBe("Overgrow");
  });

  it("invalidates cached form relationships after personal data changes", () => {
    const project = makeProject();
    expect(trainerPokemonExportName(project, trainerSlot(5, 0))).toBe("Deoxys-Attack");

    const base = decodeRecord(project, "personal", 4).raw!;
    base.form_id = 0;
    base.num_forms = 1;
    markDirty(project, "personal", 4);

    expect(trainerPokemonExportName(project, trainerSlot(5, 0))).toBe("Pokemon 5");
  });

  it("exports newly appended known-species and custom-species forms for DDex navigation", () => {
    const project = makeProject();
    const personal = project.narcs.personal!;
    const personalFormat = project.formats.personal!;
    personal.rawFiles[1] = packRows(personalFormat, [{ base_hp: 45, item_1: 25, ability_1: 1, form_id: 6, num_forms: 2 }]);
    personal.rawFiles.push(
      packRows(personalFormat, [{ base_hp: 46, item_1: 25, ability_1: 1 }]),
      packRows(personalFormat, [{ base_hp: 80, ability_1: 2, form_id: 8, num_forms: 2 }]),
      packRows(personalFormat, [{ base_hp: 90, ability_1: 2 }]),
    );
    personal.fileCount = personal.rawFiles.length;
    project.texts.banks.pokedex![6] = "Bulbasaur";
    project.texts.banks.pokedex![7] = "Fakemon";
    project.texts.banks.pokedex![8] = "Fakemon";

    const [dexFile, searchIndexFile] = generateDexDownloads(project, "Volt White Plus");
    const poks = JSON.parse(String(dexFile.contents).replace(/^overrides = /u, "").replace(/;\n$/u, "")).poks;

    expect(poks.Bulbasaur).toMatchObject({
      otherFormes: ["Bulbasaur Form 1"],
      formeOrder: ["Bulbasaur", "Bulbasaur Form 1"],
    });
    expect(poks["Bulbasaur Form 1"]).toMatchObject({ baseSpecies: "Bulbasaur", forme: "Form 1", bs: { hp: 46 } });
    expect(poks.Fakemon).toMatchObject({ otherFormes: ["Fakemon Form 1"] });
    expect(poks["Fakemon Form 1"]).toMatchObject({ baseSpecies: "Fakemon", forme: "Form 1", bs: { hp: 90 } });
    expect(String(searchIndexFile.contents)).toContain("bulbasaurform1");
    expect(String(searchIndexFile.contents)).toContain("fakemonform1");
  });

  it("exports the three battle-counter evolution method IDs and thresholds", () => {
    const project = makeProject();
    const evolutionFiles = Array.from({ length: 6 }, () => packRows(project.formats.evolutions!, [{}]));
    evolutionFiles[1] = packRows(project.formats.evolutions!, [{
      method_0: 29,
      param_0: 5,
      target_0: 2,
      method_1: 30,
      param_1: 6,
      target_1: 3,
      method_2: 31,
      param_2: 7,
      target_2: 4,
    }]);
    project.narcs.evolutions = makeStore("evolutions", evolutionFiles, evolutionFiles.length);

    const [dexFile] = generateDexDownloads(project, "Volt White Plus");
    const bulbasaur = JSON.parse(String(dexFile.contents).replace(/^overrides = /u, "").replace(/;\n$/u, "")).poks.Bulbasaur;

    expect(bulbasaur.evos).toEqual(["Ivysaur", "Pokemon 3", "Deoxys"]);
    expect(bulbasaur.evoMethods).toEqual(["KO Count", "Battle Count", "Battles Used Count"]);
    expect(bulbasaur.evoMethodIds).toEqual([29, 30, 31]);
    expect(bulbasaur.evoParams).toEqual([5, 6, 7]);
  });

  it("exports DSPRE Gen 4 trainer form bits as calc species names", () => {
    const project = makeGen4TrainerFormProject();
    const calcFile = generateCalcDownload(project, "Platinum Hack");
    const calcPayload = JSON.parse(calcFile.contents.replace(/^backup_data = /u, "").replace(/;\n$/u, ""));

    expect(calcPayload.formatted_sets.Wormadam["Lvl 40 Galactic Dia"]).toMatchObject({ form: 0, gender: "Female" });
    expect(calcPayload.formatted_sets["Wormadam-Sandy"]["Lvl 41 Galactic Dia"]).toMatchObject({ form: 1, gender: "Female" });
    expect(calcPayload.formatted_sets["Wormadam-Trash"]["Lvl 42 Galactic Dia"]).toMatchObject({ form: 2, gender: "Female" });
    expect(calcPayload.poks.Wormadam.types).toEqual(["Bug", "Grass"]);
    expect(calcPayload.poks["Deoxys-Defense"]).toMatchObject({
      name: "Deoxys-Defense",
      num: 497,
      bs: { hp: 50, at: 70, df: 160, sa: 70, sd: 160, sp: 90 },
    });
    expect(calcPayload.poks["Rotom-Frost"]).toMatchObject({ name: "Rotom-Frost", num: 505 });
    expect(calcPayload.poks).not.toHaveProperty("Pokemon 497");

    expect(trainerPokemonExportName(project, trainerSlot(413, 1))).toBe("Wormadam-Sandy");
    expect(trainerPokemonExportName(project, trainerSlot(412, 1))).toBe("Burmy");
    expect(trainerPokemonExportName(project, trainerSlot(412, 2))).toBe("Burmy");
    expect(trainerPokemonExportName(project, trainerSlot(422, 1))).toBe("Shellos");
    expect(trainerPokemonExportName(project, trainerSlot(479, 5))).toBe("Rotom-Mow");
  });

  it("uses a same-game US reference for both calc exports while preserving active edits and name caches", async () => {
    const project = makeGen4TrainerFormProject();
    const usRom = makePlatinumNameReference({
      ...project.texts.banks, types: [...GEN4_TYPES], items: ["None", "Leftovers"], locations: ["Twinleaf Town"],
    });
    await expect(readCalcReferenceBanks(usRom, "HG")).rejects.toThrow("same Pokémon game");
    const reference = await readCalcReferenceBanks(usRom, "Pt");
    project.texts.banks.types = [...GEN4_TYPES];
    project.texts.banks.types[6] = "Coleott.";
    project.texts.banks.types[12] = "Erba";
    project.texts.banks.moves = ["Nessuno", "Ronzio"];
    project.texts.banks.abilities = ["Nessuno", "Mantelneve", "Custom Ability"];
    project.texts.banks.items = ["Nessuno", "Avanzi"];
    project.texts.banks.tr_classes = ["Nessuno", "Galassia"];
    project.texts.banks.tr_names = ["Marte"];
    project.tms = parseTms(project);
    const species = decodeRecord(project, "personal", 413);
    species.raw!["tm_1-32"] = 1;
    species.raw!.ability_2 = 2;
    const move = decodeRecord(project, "moves", 1);
    move.raw!.power = 95;
    const party = decodeRecord(project, "trpok", 0);
    party.raw!.item_id_0 = 1;

    const data = JSON.parse(generateCalcDownload(project, "Platinum", reference).contents.slice(14, -2));
    const sync = generateCalcBridgePayload(project, "Platinum", undefined, reference);
    expect(JSON.parse(sync.scriptText.slice(18, -1))).toEqual(data);
    expect(data.moves["Bug Buzz"]).toMatchObject({ basePower: 95 });
    expect(data.poks.Wormadam).toMatchObject({
      types: ["Bug", "Grass"], abs: ["Snow Cloak", "Custom Ability", "None"], learnset_info: { tms: ["Bug Buzz"] },
    });
    expect(data.formatted_sets.Wormadam["Lvl 40 Galactic Dia"]).toMatchObject({ item: "Leftovers" });
    expect(project.tms.readable.tm_1).toBe("Ronzio");
    expect(species.readable?.type_1).toBe("Coleott.");
    expect(generateCalcDownload(project, "Platinum").contents).toContain('"Ronzio"');
  });

  it("exports Cascade White custom AI abilities to calc data", () => {
    const project = makeProject();
    project.codeInjection = {
      modules: [{ path: "patches/A2_AIChanges.dll", target: "patches", fileName: "A2_AIChanges.dll" }],
    };
    project.narcs.trpok!.rawFiles[7][1] = 64;
    project.narcs.trpok!.records.clear();

    const calcFile = generateCalcDownload(project, "Cascade White");
    const calcPayload = JSON.parse(calcFile.contents.replace(/^backup_data = /u, "").replace(/;\n$/u, ""));

    expect(calcPayload.poks.Bulbasaur.abs).toEqual(["Overgrow", "None", "None", "Drought", "Chlorophyll", "Flower Gift"]);
    expect(calcPayload.formatted_sets.Bulbasaur["Lvl 42 Ace Trainer Dan - Black City"].ability).toBe("Drought");
  });

  it.each([4, 5, 6])("exports migrated AI ability slot %i from current personal data, including forms and restored projects", (slot) => {
    const project = makeProject();
    project.codeInjection = {
      modules: [{ path: "patches/A2_AIChanges.dll", target: "patches", fileName: "A2_AIChanges.dll" }],
    };
    project.patches = { dirtyOverlayIds: [], applied: { cascadePersonalData: true } };
    const abilities = project.texts.banks.abilities!;
    ["Intimidate", "Download", "Technician"].forEach((name, index) => { abilities[201 + index] = name; });
    ["Snow Warning", "Huge Power", "Speed Boost"].forEach((name, index) => { abilities[211 + index] = name; });
    const editedBaseNames = ["Regenerator", "Magic Guard", "No Guard"];
    const editedFormNames = ["Water Absorb", "Volt Absorb", "Motor Drive"];
    const baseIds = [231, 232, 255];
    const formIds = [241, 242, 243];
    editedBaseNames.forEach((name, index) => { abilities[baseIds[index]] = name; });
    editedFormNames.forEach((name, index) => { abilities[formIds[index]] = name; });
    project.narcs.personal!.rawFiles[1].set([201, 202, 203], 0x39);
    project.narcs.personal!.rawFiles[4].set([201, 202, 203], 0x39);
    project.narcs.personal!.rawFiles[5].set([211, 212, 213], 0x39); // Deoxys-Attack.
    project.narcs.trpok!.rawFiles[7][1] = slot * 16;
    project.narcs.trpok!.rawFiles[7][9] = slot * 16;

    // Decode/export first to catch stale trainer or personal ability-name caches.
    const initial = JSON.parse(generateCalcDownload(project, "Cascade White").contents.replace(/^backup_data = /u, "").replace(/;\n$/u, ""));
    expect(initial.formatted_sets.Bulbasaur["Lvl 42 Ace Trainer Dan - Black City"].ability).toBe(abilities[197 + slot]);
    expect(initial.formatted_sets["Deoxys-Attack"]["Lvl 43 Ace Trainer Dan - Black City"].ability).toBe(abilities[207 + slot]);

    updatePokemonField(project, 1, "personal", `ability_${slot}`, String(baseIds[slot - 4]));
    updatePokemonField(project, 5, "personal", `ability_${slot}`, String(formIds[slot - 4]));
    const checkExports = (current: ProjectState): void => {
      const file = generateCalcDownload(current, "Cascade White");
      const payload = JSON.parse(file.contents.replace(/^backup_data = /u, "").replace(/;\n$/u, ""));
      expect(payload.formatted_sets.Bulbasaur["Lvl 42 Ace Trainer Dan - Black City"].ability).toBe(editedBaseNames[slot - 4]);
      expect(payload.formatted_sets["Deoxys-Attack"]["Lvl 43 Ace Trainer Dan - Black City"].ability).toBe(editedFormNames[slot - 4]);
      expect(payload.poks.Bulbasaur.abs[slot - 1]).toBe(editedBaseNames[slot - 4]);
      expect(payload.poks["Deoxys-Attack"].abs[slot - 1]).toBe(editedFormNames[slot - 4]);
      const bridge = generateCalcBridgePayload(current, "Cascade White");
      expect(JSON.parse(bridge.scriptText.replace(/^var backup_data = /u, "").replace(/;$/u, ""))).toEqual(payload);
    };
    checkExports(project); // Unsaved personal edits must be exported immediately.

    materializeProjectEdits(project);
    const restored = structuredClone(project);
    delete restored.patches!.applied!.cascadePersonalData; // Detect the durable migration marker instead.
    for (const store of Object.values(restored.narcs)) store?.records.clear();
    expect(restored.narcs.personal!.rawFiles[1][0x39 + slot - 4]).toBe(baseIds[slot - 4]);
    expect(restored.narcs.personal!.rawFiles[5][0x39 + slot - 4]).toBe(formIds[slot - 4]);
    checkExports(restored);
  });

  it("exports zero-valued migrated AI abilities without falling back to the historical Cascade table", () => {
    const project = makeProject();
    project.codeInjection = {
      modules: [{ path: "patches/A2_AIChanges.dll", target: "patches", fileName: "A2_AIChanges.dll" }],
    };
    project.patches = { dirtyOverlayIds: [], applied: { cascadePersonalData: true } };
    for (const slot of [4, 5, 6]) {
      project.narcs.trpok!.rawFiles[7][1] = slot * 16;
      project.narcs.trpok!.records.clear();
      const payload = JSON.parse(generateCalcDownload(project, "Cascade White").contents.replace(/^backup_data = /u, "").replace(/;\n$/u, ""));
      expect(payload.formatted_sets.Bulbasaur["Lvl 42 Ace Trainer Dan - Black City"].ability).toBe("None");
      expect(payload.poks.Bulbasaur.abs.slice(3)).toEqual(["None", "None", "None"]);
    }
  });

  it("exports edited type charts in calc backup data", () => {
    const project = makeProject();
    project.overlays[167] = makeTypeChartOverlay(TYPE_CHART_TYPES.length);
    updateTypeChartValue(project, 0, 0, 2);
    const file = generateCalcDownload(project, "Volt White Plus");
    const payload = JSON.parse(file.contents.replace(/^backup_data = /u, "").replace(/;\n$/u, ""));

    expect(payload.type_chart.Normal.Normal).toBe(0.5);
    expect(payload.type_chart.Normal.Ghost).toBe(1);
    expect(payload.type_chart).toHaveProperty("Dark");
    expect(payload.type_chart).not.toHaveProperty("Fairy");
  });

  it("exports ddex encounter tables with slot rates and levels", () => {
    const project = makeProject();
    const [overrideFile, searchIndexFile] = generateDexDownloads(project, "Volt White Plus");
    const overrideContents = String(overrideFile.contents);
    const searchIndexContents = String(searchIndexFile.contents);
    const overrides = JSON.parse(overrideContents.replace(/^overrides = /u, "").replace(/;\n$/u, ""));

    expect(overrides.encs.rates.grass).toEqual([20, 20, 10, 10, 10, 10, 5, 5, 4, 4, 1, 1]);
    expect(overrides.encs.blackcity).toMatchObject({
      name: "Black City",
      grass: {
        rates: [20, 10],
        encs: [
          { s: "Bulbasaur", mn: 5, mx: 7 },
          { s: "Ivysaur", mn: 6, mx: 8 },
        ],
      },
      gift: {
        rates: [100, 100],
        encs: [
          { s: "Bulbasaur", mn: 10 },
          { s: "Ivysaur", mn: 1 },
        ],
      },
      static: {
        rates: [100],
        encs: [{ s: "Bulbasaur", mn: 12 }],
      },
    });
    expect(overrides.encs.rates.gift).toEqual([100]);
    expect(overrides.encs.rates.static).toEqual([100]);
    expect(searchIndexContents).toContain("blackcity");
    expect(searchIndexContents).not.toContain('"rates","location"');
  });

  it("exports script encounters from level scripts when a location has no wild table", () => {
    const project = makeProject();
    delete project.narcs.encounters;
    project.headers = {
      count: 1,
      rows: {
        1: { index: 0, location_name: "Black City", script_id: 0, level_script_id: 3 },
      },
    } as ProjectState["headers"];

    const [overrideFile] = generateDexDownloads(project, "Volt White Plus");
    const overrides = JSON.parse(String(overrideFile.contents).replace(/^overrides = /u, "").replace(/;\n$/u, ""));

    expect(overrides.encs.blackcity).toMatchObject({
      name: "Black City",
      wilds: [],
      gift: {
        rates: [100, 100],
        encs: [
          { s: "Bulbasaur", mn: 10 },
          { s: "Ivysaur", mn: 1 },
        ],
      },
      static: {
        rates: [100],
        encs: [{ s: "Bulbasaur", mn: 12 }],
      },
    });
  });

  it("fills trainer calc moves from learnsets when trainers have no explicit moves", () => {
    const project = makeProject();
    const file = generateCalcDownload(project, "Volt White Plus");
    const payload = JSON.parse(file.contents.replace(/^backup_data = /u, "").replace(/;\n$/u, ""));

    expect(payload.formatted_sets.Bulbasaur["Lvl 42 Ace Trainer Dan - Black City"].moves).toEqual([
      "Sleep Powder",
      "Razor Leaf",
      "Vine Whip",
      "Tackle",
    ]);
    expect(project.narcs.trdata?.dirty.size).toBe(0);
    expect(project.narcs.trpok?.dirty.size).toBe(0);
  });

  it("enriches item locations from global item scripts and overworlds", () => {
    const project = makeProject();
    const result = enrichItemLocations(project);

    expect(result.count).toBe(4);
    expect(project.docs?.groundItemScriptMap).toEqual({ "7001": 25 });
    expect(project.docs?.itemLocations["25"]).toEqual(
      expect.arrayContaining(["Black City", "Wild held by Bulbasaur", "Reward from Ace Trainer Dan"]),
    );
    expect(project.docs?.itemLocations["25"].some((source) => source.startsWith("Sold at "))).toBe(true);
  });
});

function makeProject(): ProjectState {
  const formats = getNarcFormats("BW2");
  const headerFormat = formats.headers;
  if (!headerFormat) throw new Error("Missing header format");

  const scripts: Uint8Array[] = Array.from({ length: 1241 }, () => new Uint8Array());
  scripts[3] = makeTrainerBattleScriptBytes();
  scripts[1240] = makeGroundItemScriptBytes();
  const trpokFiles: Uint8Array[] = Array.from({ length: 8 }, () => new Uint8Array());
  trpokFiles[7] = packRows(
    [
      [1, "ivs"],
      [1, "ability"],
      [1, "level"],
      [1, "padding"],
      [2, "species_id"],
      [2, "form"],
    ],
    [
      { ivs: 255, ability: 16, level: 42, species_id: 1, form: 0 },
      { ivs: 255, ability: 16, level: 43, species_id: 4, form: 1 },
    ],
  );

  return {
    session: {
      romName: "test-rom",
      baseVersion: "W2",
      baseRom: "BW2",
      fairy: false,
      fileIds: {},
      blacklist: [],
    },
    romInfo: { title: "test", idCode: "TEST", fileName: "test.nds", size: 1 },
    arm9: new Uint8Array(),
    overlays: {},
    narcs: {
      headers: makeStore("headers", [packRows(headerFormat, [{ map_id: 0, script_id: 3, encounter_id: 0, location_name_id: 0, name_icon: 0x6000 }])], 1),
      overworlds: makeStore("overworlds", [makeOverworldBytes()], 1),
      scripts: makeStore("scripts", scripts, scripts.length),
      items: makeStore("items", Array.from({ length: 26 }, () => new Uint8Array()), 26),
      personal: makeStore(
        "personal",
        [
          packRows(formats.personal!, [{}]),
          packRows(formats.personal!, [{ base_hp: 45, item_1: 25, ability_1: 1 }]),
          packRows(formats.personal!, [{}]),
          packRows(formats.personal!, [{}]),
          packRows(formats.personal!, [{ base_hp: 50, ability_1: 1, form_id: 5, num_forms: 2 }]),
          packRows(formats.personal!, [{ base_hp: 55, base_atk: 100, ability_1: 2 }]),
        ],
        6,
      ),
      learnsets: makeStore(
        "learnsets",
        [
          new Uint8Array(),
          packRows(formats.learnsets!, [
            {
              move_id_0: 1,
              lvl_learned_0: 1,
              move_id_1: 2,
              lvl_learned_1: 15,
              move_id_2: 4,
              lvl_learned_2: 28,
              move_id_3: 5,
              lvl_learned_3: 35,
              move_id_4: 6,
              lvl_learned_4: 45,
            },
          ]),
        ],
        2,
      ),
      evolutions: makeStore("evolutions", [], 0),
      moves: makeStore("moves", [], 0),
      trdata: makeStore(
        "trdata",
        Array.from({ length: 8 }, (_, index) =>
          packRows(formats.trdata!, [index === 7 ? { class: 1, reward_item: 25, num_pokemon: 2 } : {}]),
        ),
        8,
      ),
      trpok: makeStore("trpok", trpokFiles, trpokFiles.length),
      encounters: makeStore(
        "encounters",
        [
          packRows(formats.encounters!, [
            {
              spring_grass_slot_0: 1,
              spring_grass_slot_0_min_level: 5,
              spring_grass_slot_0_max_level: 7,
              spring_grass_slot_2: 2,
              spring_grass_slot_2_min_level: 6,
              spring_grass_slot_2_max_level: 8,
            },
          ]),
        ],
        1,
      ),
      marts: makeStore("marts", [packRows(formats.marts!, [{ item_0: 25 }])], 1),
    } as Partial<Record<NarcName, NarcStore>>,
    texts: {
      banks: {
        locations: ["Black City"],
        pokedex: ["None", "Bulbasaur", "Ivysaur", "Pokemon 3", "Deoxys"],
        moves: ["None", "Tackle", "Vine Whip", "Growl", "Razor Leaf", "Sleep Powder", "Solar Beam"],
        items: Array.from({ length: 26 }, (_, index) => (index === 25 ? "Potion" : index === 0 ? "None" : `Item ${index}`)),
        abilities: ["None", "Overgrow", "Pressure"],
        tr_names: Array.from({ length: 8 }, (_, index) => (index === 7 ? "Dan" : `Trainer ${index}`)),
        tr_classes: ["None", "Ace Trainer"],
      },
    },
    formats,
    trpokInfo: Array.from({ length: 8 }, (_, index) => (index === 7 ? { template: 0, numPokemon: 2 } : { template: 0, numPokemon: 0 })),
    docs: { romTitle: "test-rom", trainerLocations: {}, trainerDiffs: {}, itemLocations: {}, groundItemScriptMap: {} },
  };
}

function makeGen4TrainerFormProject(): ProjectState {
  const formats = getNarcFormats("Pt");
  const personalRows: Record<number, Record<string, number>> = {
    413: {
      base_hp: 60,
      base_atk: 59,
      base_def: 85,
      base_speed: 36,
      base_spatk: 79,
      base_spdef: 105,
      type_1: 6,
      type_2: 12,
      ability_1: 1,
      gender: 254,
    },
    497: {
      base_hp: 50,
      base_atk: 70,
      base_def: 160,
      base_speed: 90,
      base_spatk: 70,
      base_spdef: 160,
      type_1: 14,
      type_2: 14,
      ability_1: 1,
      gender: 255,
    },
    505: {
      base_hp: 50,
      base_atk: 65,
      base_def: 107,
      base_speed: 86,
      base_spatk: 105,
      base_spdef: 107,
      type_1: 13,
      type_2: 7,
      ability_1: 1,
      gender: 255,
    },
  };
  const personalFiles = Array.from({ length: 508 }, (_unused, index) => packRows(formats.personal!, [personalRows[index] ?? {}]));
  const trdata = packRows(formats.trdata!, [{ template: 3, class: 1, num_pokemon: 3, ai: 1 }]);
  const trpok = packGen4Trpok(
    3,
    [
      { ivs: 255, ability: 16, level: 40, species_id: 413, form: 0, move_1: 1 },
      { ivs: 255, ability: 16, level: 41, species_id: 413, form: 1, move_1: 1 },
      { ivs: 255, ability: 16, level: 42, species_id: 413, form: 2, move_1: 1 },
    ],
    "Pt",
  );

  return {
    session: {
      romName: "platinum-hack",
      generation: "gen4",
      baseVersion: "Pt",
      baseRom: "Pt",
      fairy: false,
      fileIds: {},
      blacklist: [],
    },
    romInfo: { title: "PLATINUM", idCode: "CPUJ", fileName: "platinum.nds", size: 1 },
    arm9: makeGen4TmArm9(),
    overlays: {},
    narcs: {
      personal: makeStore("personal", personalFiles, personalFiles.length),
      moves: makeStore("moves", [packRows(formats.moves!, [{}]), packRows(formats.moves!, [{ power: 40, accuracy: 100 }])], 2),
      trdata: makeStore("trdata", [trdata], 1),
      trpok: makeStore("trpok", [trpok], 1),
    } as Partial<Record<NarcName, NarcStore>>,
    texts: {
      banks: {
        pokedex: namedRows(496, { 386: "Deoxys", 412: "Burmy", 413: "Wormadam", 422: "Shellos", 479: "Rotom", 487: "Giratina", 492: "Shaymin" }),
        moves: ["None", "Bug Buzz"],
        abilities: ["None", "Snow Cloak"],
        tr_names: ["Dia"],
        tr_classes: ["None", "Galactic"],
        items: ["None"],
      },
    },
    formats,
    trpokInfo: [{ template: 3, numPokemon: 3 }],
  };
}

function makeGroundItemScriptBytes(): Uint8Array {
  const out = new Uint8Array(26);
  writeInt(out, 0, 4, 6);
  writeInt(out, 4, 4, 10);
  writeInt(out, 8, 2, 0xfd13);
  writeInt(out, 10, 2, 0x0002);
  writeInt(out, 18, 2, 0x0028);
  writeInt(out, 20, 2, 32780);
  writeInt(out, 22, 2, 25);
  writeInt(out, 24, 2, 0x0002);
  return out;
}

function makeTrainerBattleScriptBytes(): Uint8Array {
  const out = new Uint8Array(54);
  writeInt(out, 0, 4, 4);
  writeInt(out, 4, 2, 0xfd13);
  writeInt(out, 8, 2, 0x0085);
  writeInt(out, 10, 2, 7);
  writeInt(out, 12, 2, 0);
  writeInt(out, 14, 2, 1);
  writeInt(out, 16, 2, 0x0086);
  writeInt(out, 18, 2, 0);
  writeInt(out, 20, 2, 6);
  writeInt(out, 22, 2, 0);
  writeInt(out, 24, 2, 1);
  writeInt(out, 26, 2, 0x010c);
  writeInt(out, 28, 2, 0x8010);
  writeInt(out, 30, 2, 1);
  writeInt(out, 32, 2, 0);
  writeInt(out, 34, 2, 10);
  writeInt(out, 36, 2, 0x010f);
  writeInt(out, 38, 2, 0x8010);
  writeInt(out, 40, 2, 2);
  writeInt(out, 42, 2, 0);
  writeInt(out, 44, 2, 0x0174);
  writeInt(out, 46, 2, 1);
  writeInt(out, 48, 2, 12);
  writeInt(out, 50, 2, 0);
  writeInt(out, 52, 2, 0x0002);
  return out;
}

function makeOddAlignedTrainerBattleScriptBytes(): Uint8Array {
  const out = new Uint8Array(25);
  writeInt(out, 0, 4, 4);
  writeInt(out, 4, 2, 0xfd13);
  writeInt(out, 8, 2, 0x0015); // VMRegSet32 has a byte operand and a four-byte operand.
  writeInt(out, 15, 2, 0x0085);
  writeInt(out, 17, 2, 767);
  writeInt(out, 19, 2, 0);
  writeInt(out, 21, 2, 0);
  writeInt(out, 23, 2, 0x0002);
  return out;
}

function simpleTrainerScript(words: number[]): Uint8Array {
  const out = new Uint8Array(8 + words.length * 2);
  writeInt(out, 0, 4, 2);
  [0xfd13, ...words, 0x02].forEach((word, i) => writeInt(out, 4 + i * 2, 2, word));
  return out;
}

function makeParkedTrainerProject(): ProjectState {
  const project = makeProject();
  project.headers = { count: 2, rows: {
    1: { index: 0, matrix_id: 0, script_id: 3, overworlds_id: 0, difficulty_level_adjustment: 4, location_name: "Outside" },
    2: { index: 1, matrix_id: 1, script_id: 4, overworlds_id: 1, difficulty_level_adjustment: 0, location_name: "Inside" },
  } };
  project.narcs.overworlds = makeStore("overworlds", [makeOverworldBytes(), makeOverworldBytes()], 2);
  for (const id of [0, 1]) {
    const raw = decodeRecord(project, "overworlds", id).raw!;
    raw.npc_count = 1;
    raw.npc_0_script_id = 1;
    raw.npc_0_overworld_id = 0;
    raw.npc_0_x_cord = id === 0 ? 64 : 0;
    raw.npc_0_y_cord = 0;
  }
  const outside = new Uint8Array(16), inside = new Uint8Array(12);
  writeInt(outside, 0, 4, 1); // Header table; this cell belongs to zone 0.
  for (const matrix of [outside, inside]) {
    writeInt(matrix, 4, 2, 1); writeInt(matrix, 6, 2, 1); writeInt(matrix, 8, 4, 10);
  }
  project.narcs.matrix = makeStore("matrix", [outside, inside], 2);
  project.narcs.scripts!.rawFiles[3] = simpleTrainerScript([0x85, 7, 0, 0]);
  project.narcs.scripts!.rawFiles[4] = simpleTrainerScript([0x85, 7, 0, 0]);
  return project;
}

function makeOverworldBytes(): Uint8Array {
  const out = new Uint8Array(8 + 36 * 2);
  let offset = 0;
  const raw: Record<string, number> = {
    file_length: out.length,
    furniture_count: 0,
    npc_count: 2,
    warp_count: 0,
    trigger_count: 0,
    npc_0_script_id: 3007,
    npc_1_script_id: 7001,
  };
  for (const [size, field] of OVERWORLD_HEADER_FORMAT) {
    writeInt(out, offset, size, raw[field] ?? 0);
    offset += size;
  }
  for (let npc = 0; npc < 2; npc += 1) {
    for (const [size, field] of OVERWORLD_GROUP_FORMATS.npc) {
      writeInt(out, offset, size, raw[`npc_${npc}_${field}`] ?? 0);
      offset += size;
    }
  }
  return out;
}

function makeStore(name: NarcName, data: Uint8Array[], count: number): NarcStore {
  return {
    name,
    fileId: 0,
    sourcePath: name,
    fileCount: count,
    rawFiles: data,
    records: new Map(),
    dirty: new Set(),
  };
}

function trainerSlot(speciesId: number, form: number): Parameters<typeof trainerPokemonExportName>[1] {
  return {
    slot: 0,
    speciesId,
    speciesName: "",
    spriteSlug: "",
    level: 1,
    ivs: 0,
    abilitySlot: 0,
    resolvedAbilitySlot: 0,
    abilityName: "",
    gender: "Default",
    form,
    itemName: "None",
    moves: [],
    nature: "Hardy",
    natureSetting: "Auto",
    natureValue: 0,
  };
}

function setProjectMoves(project: ProjectState, rows: Array<Record<string, number>>, names: string[]): void {
  const format = project.formats.moves;
  if (!format) throw new Error("Missing move format");
  project.narcs.moves = makeStore(
    "moves",
    rows.map((row) => packRows(format, [row])),
    rows.length,
  );
  project.texts.banks.moves = names;
}

function makeTypeChartOverlay(typeCount: number): Uint8Array {
  const out = new Uint8Array(TYPE_CHART_OFFSET + typeCount * typeCount + 16);
  out.fill(4, TYPE_CHART_OFFSET, TYPE_CHART_OFFSET + typeCount * typeCount);
  out.set([0, 2, 8], TYPE_CHART_OFFSET + typeCount);
  return out;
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

function makeGen4TmArm9(): Uint8Array {
  const offset = 0xf0bfc;
  const arm9 = new Uint8Array(offset + 200);
  for (let index = 0; index < 100; index += 1) writeInt(arm9, offset + index * 2, 2, 1);
  [15, 19, 57, 70, 432, 249, 127, 431].forEach((moveId, index) => {
    writeInt(arm9, offset + (92 + index) * 2, 2, moveId);
  });
  return arm9;
}

function makePlatinumNameReference(banks: TextState["banks"]): Blob {
  const archive = new NARC();
  archive.files = Array.from({ length: 717 }, () => new Uint8Array());
  for (const [source, name] of GEN4_MESSAGE_BANKS.Pt) {
    const index = typeof source === "number" ? source : source[0];
    archive.files[index] = encodeGen4TextBank(banks[name]!.map((label, id) => [`0_${id}`, label, 0]));
  }
  const data = archive.save();
  const fnt = saveFnt(addFilePath(new Folder(), "msgdata/pl_msg.narc", 0));
  const rom = new Uint8Array(0x400 + data.length);
  rom.set(new TextEncoder().encode("CPUE"), 0x0c);
  for (const [offset, value] of [[0x40, 0x200], [0x44, fnt.length], [0x48, 0x300], [0x4c, 8], [0x300, 0x400], [0x304, rom.length]]) {
    writeInt(rom, offset, 4, value);
  }
  rom.set(fnt, 0x200);
  rom.set(data, 0x400);
  return new Blob([rom]);
}

function namedRows(length: number, names: Record<number, string>): string[] {
  return Array.from({ length }, (_unused, index) => names[index] ?? String(index));
}

function writeInt(out: Uint8Array, offset: number, size: number, value: number): void {
  for (let i = 0; i < size; i += 1) out[offset + i] = Math.floor(value / 2 ** (8 * i)) & 0xff;
}
