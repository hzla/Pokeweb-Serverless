import { describe, expect, it } from "vitest";
import { readU16 } from "../nds/binary";
import { Folder } from "../nds/fnt";
import { NARC } from "../nds/narc";
import { clearActionChangelog } from "../pokeweb/actionChangelog";
import type { NarcName } from "../pokeweb/constants";
import { replaceRomFile } from "../pokeweb/fileSystemModel";
import { getNarcFormats, type FieldSpec } from "../pokeweb/formats";
import {
  addEncounter,
  copyEncounterData,
  copyEncounterSeason,
  deleteEncounter,
  encounterDeletionBlocker,
  encounterKindLabel,
  getEncounterAutofills,
  getEncounterRecord,
  normalizeEncounterFormReferences,
  syncEncountersToDexHabitats,
  updateEncounterField,
} from "../pokeweb/encounterModel";
import { getHeaderEncounterId, parseHeaders, updateHeaderField } from "../pokeweb/headerModel";
import { createProjectDocument } from "../pokeweb/projectDocument";
import { materializeProjectEdits } from "../pokeweb/projectMaterialize";
import { openProjectSession } from "../pokeweb/projectSession";
import { decodeRecord, type NarcStore, type ProjectState } from "../pokeweb/projectStore";

describe("encounterModel", () => {
  it("removes only appended tables in reverse order and reuses the ID without stale edits", () => {
    const project = makeProject();
    const store = project.narcs.encounters!;
    store.filenames = new Folder({ files: ["a.bin", "b.bin"] });
    const originalNames = store.filenames;
    const originals = store.rawFiles.slice();
    const first = addEncounter(project);
    const last = addEncounter(project);
    copyEncounterData(project, last, 1);
    updateEncounterField(project, last, "spring_grass_rate", "42");
    expect(() => deleteEncounter(project, first)).toThrow(/most recently added/u);
    expect(store.fileCount).toBe(4);
    expect(encounterDeletionBlocker(project, last)).toBeUndefined();
    deleteEncounter(project, last);
    expect(store.fileCount).toBe(3);
    expect(store.records.has(last)).toBe(false);
    expect(store.dirty).toEqual(new Set([first]));
    expect(addEncounter(project)).toBe(last);
    expect(getEncounterRecord(project, last).raw.spring_grass_rate).toBe(0);
    expect(project.actionChangelog!.entries.some(({ key }) => key === `encounter:${last}:spring_grass_rate`)).toBe(false);
    deleteEncounter(project, last);
    deleteEncounter(project, first);
    expect(store.filenames).toEqual(originalNames);
    expect(store.rawFiles).toEqual(originals);
    updateEncounterField(project, 1, "spring_grass_rate", "42");
    expect(() => deleteEncounter(project, 1)).toThrow(/most recently added/u);
  });

  it("keeps the deletion boundary across project saves, including earlier additions with changelog evidence", () => {
    const project = makeProject();
    project.narcs.headers = makeStore("headers", packRows(project.formats.headers!, [{ encounter_id: 1 }]), 1);
    const first = addEncounter(project);
    const last = addEncounter(project);
    const legacy = structuredClone(createProjectDocument(project, false));
    delete legacy.firstAddedEncounterId;
    const migrated = openProjectSession(legacy);
    clearActionChangelog(migrated);
    const reopened = openProjectSession(structuredClone(createProjectDocument(migrated, false)));
    deleteEncounter(reopened, last);
    deleteEncounter(reopened, first);
    expect(reopened.narcs.encounters!.fileCount).toBe(2);
    expect(() => deleteEncounter(reopened, 1)).toThrow(/most recently added/u);
  });

  it("blocks deletion if headers cannot be checked or a packed header still references the table", () => {
    const project = makeProject();
    const id = addEncounter(project);
    project.headers = undefined;
    expect(() => deleteEncounter(project, id)).toThrow(/Load map headers/u);
    project.narcs.headers = makeStore("headers", packRows(project.formats.headers!, [
      { encounter_id: 1 }, { encounter_id: id, unknown_4: 0xc0 },
    ]), 1);
    expect(() => deleteEncounter(project, id)).toThrow(/header #1/u);
    expect(project.narcs.encounters!.fileCount).toBe(3);
    updateHeaderField(project, 2, "encounter_id", "None");
    deleteEncounter(project, id);
    expect(project.narcs.encounters!.fileCount).toBe(2);
  });

  it("protects a replacement archive even when its last ID matches a previous addition", () => {
    const project = makeProject();
    const id = addEncounter(project);
    const replacement = new NARC();
    replacement.files = Array.from({ length: id + 1 }, () => new Uint8Array(232));
    replaceRomFile(project, { idCode: "TEST" }, project.narcs.encounters!.fileId, replacement.save());
    expect(() => deleteEncounter(project, id)).toThrow(/most recently added/u);
    deleteEncounter(project, addEncounter(project));
    expect(project.narcs.encounters!.fileCount).toBe(id + 1);
  });

  it("appends an independent blank table and saves its seasonal edits and header assignment", () => {
    const project = makeProject();
    const store = project.narcs.encounters!;
    const originals = store.rawFiles.map((file) => file.slice());
    project.texts.banks.locations = ["Route 1", "Route 1 Gate"];
    project.narcs.headers = makeStore("headers", packRows(project.formats.headers!, [
      { encounter_id: 1, unknown_4: 0xa0 }, { encounter_id: 1, location_name_id: 1 },
    ]), 1);
    project.headers = parseHeaders(project);

    const id = addEncounter(project);
    expect(id).toBe(2);
    expect(store.fileCount).toBe(3);
    expect(store.rawFiles[id]).toEqual(new Uint8Array(928));
    expect(store.dirty).toEqual(new Set([id]));
    expect(getEncounterRecord(project, id).locations).toEqual([]);
    expect(getEncounterRecord(project, 1).locations).toHaveLength(2);
    updateHeaderField(project, 1, "encounter_id", String(id));
    updateEncounterField(project, id, "winter_grass_rate", "20");
    updateEncounterField(project, id, "winter_grass_slot_0", "Ivysaur");

    const reopened = openProjectSession(structuredClone(createProjectDocument(project, false)));
    const encounter = getEncounterRecord(reopened, id);
    expect(encounter.locations).toEqual(["Route 1 (1)"]);
    expect(getHeaderEncounterId(reopened, reopened.headers!.rows[1])).toBe(id);
    expect(reopened.headers!.rows[1].unknown_4).toBe(0xa0);
    expect(getEncounterRecord(reopened, 1).locations).toEqual(["Route 1 Gate (2)"]);
    expect(encounter.raw.spring_grass_rate).toBe(0);
    expect(encounter.raw.winter_grass_rate).toBe(20);
    expect(encounter.readable.winter_grass_slot_0).toBe("Ivysaur");
    expect(reopened.narcs.encounters!.rawFiles.slice(0, id)).toEqual(originals);
    expect(addEncounter(reopened)).toBe(3);
  });

  it.each([["Pt", "Pt", 424], ["HG", "HGSS", 196]] as const)("creates editable %s encounter files", (version, rom, size) => {
    const project = makeGen4EncounterProject(version, rom, [new Uint8Array(size)]);
    const id = addEncounter(project);
    expect(project.narcs.encounters!.rawFiles[id]).toHaveLength(size);
    updateEncounterField(project, id, "spring_grass_rate", "25");
    const reopened = openProjectSession(structuredClone(createProjectDocument(project, false)));
    expect(getEncounterRecord(reopened, id).raw.spring_grass_rate).toBe(25);
  });

  it("stops before the reserved no-encounter ID without changing the archive", () => {
    const project = makeGen4EncounterProject("SS", "HGSS", Array.from({ length: 255 }, () => new Uint8Array(196)));
    expect(() => addEncounter(project)).toThrow(/No more encounter IDs/u);
    expect(project.narcs.encounters!.rawFiles).toHaveLength(255);
    expect(project.narcs.encounters!.dirty.size).toBe(0);
  });

  it("derives encounter locations, unique wilds, forms, and spring fallback values", () => {
    const project = makeProject();
    const rawRecord = decodeRecord(project, "encounters", 1);
    const encounter = getEncounterRecord(project, 1);

    expect(rawRecord.raw?.summer_grass_rate).toBe(10);
    expect(encounter.locations).toEqual(["Route 1 (1)", "Route 1 Gate (2)"]);
    expect(encounter.readable.spring_grass_slot_0).toBe("Bulbasaur");
    expect(encounter.readable.spring_grass_slot_0_form).toBe(2);
    expect(encounter.wilds).toEqual(["Bulbasaur", "Ivysaur"]);
    expect(encounter.grassWilds).toEqual(["Bulbasaur", "Ivysaur"]);
    expect(encounter.waterWilds).toEqual(["Ivysaur"]);
  });

  it("updates species, form, numeric fields, empty slots, and dirty state", () => {
    const project = makeProject();

    const species = updateEncounterField(project, 1, "spring_grass_slot_0", "Ivysaur");
    const form = updateEncounterField(project, 1, "spring_grass_slot_0_form", "3");
    const rate = updateEncounterField(project, 1, "spring_grass_rate", "35");
    const empty = updateEncounterField(project, 1, "spring_grass_slot_1", "-");

    const encounter = getEncounterRecord(project, 1);
    expect(species.rawValue).toBe(2 + 2 * 2048);
    expect(form.rawValue).toBe(2 + 3 * 2048);
    expect(rate.value).toBe(35);
    expect(empty.rawValue).toBe(0);
    expect(encounter.raw.spring_grass_slot_0).toBe(6146);
    expect(encounter.readable.spring_grass_slot_0).toBe("Ivysaur");
    expect(encounter.readable.spring_grass_slot_0_form).toBe(3);
    expect(encounter.raw.spring_grass_slot_1).toBe(0);
    expect(project.narcs.encounters?.dirty.has(1)).toBe(true);
  });

  it("rejects invalid encounter edits", () => {
    const project = makeProject();

    expect(() => updateEncounterField(project, 1, "spring_grass_slot_0", "Missingno")).toThrow(/Unknown Pokemon/u);
    expect(() => updateEncounterField(project, 1, "spring_grass_rate", "101")).toThrow(/between 0 and 100/u);
    expect(() => updateEncounterField(project, 1, "spring_grass_slot_0_form", "x")).toThrow(/integer/u);
  });

  it("uses only base species in encounter slots and keeps custom forms in the form field", () => {
    const project = makeCustomFormEncounterProject();

    const names = getEncounterAutofills(project).pokemon_names;
    expect(names.filter((name) => name === "Pikachu")).toHaveLength(1);
    expect(names.filter((name) => name === "Primeape")).toHaveLength(1);
    expect(() => updateEncounterField(project, 1, "spring_grass_slot_0", "722")).toThrow(/alternate-form personal record/u);

    const species = updateEncounterField(project, 1, "spring_grass_slot_0", "Primeape");
    const form = updateEncounterField(project, 1, "spring_grass_slot_0_form", "1");
    expect(species.rawValue).toBe(57 + 2048);
    expect(form.rawValue).toBe(57 + 2048);
    expect(getEncounterRecord(project, 1).raw.spring_grass_slot_0).toBe(57 + 2048);
  });

  it("normalizes legacy custom-form personal ids to base species plus form fields", () => {
    const project = makeCustomFormEncounterProject();

    const result = normalizeEncounterFormReferences(project);
    const encounter = getEncounterRecord(project, 1);
    expect(result).toEqual({ records: 1, slots: 4 });
    expect(encounter.raw.spring_grass_slot_0).toBe(57 + 2048);
    expect(encounter.readable.spring_grass_slot_0).toBe("Primeape");
    expect(encounter.readable.spring_grass_slot_0_form).toBe(1);
    expect(project.narcs.encounters?.dirty.has(1)).toBe(true);

    materializeProjectEdits(project);
    expect(readU16(project.narcs.encounters!.rawFiles[1], 8)).toBe(57 + 2048);
  });

  it("copies one season to the other seasons and keeps readable data in sync", () => {
    const project = makeProject();

    updateEncounterField(project, 1, "spring_grass_slot_0", "Ivysaur");
    updateEncounterField(project, 1, "spring_grass_slot_0_form", "4");
    updateEncounterField(project, 1, "spring_grass_rate", "44");
    copyEncounterSeason(project, 1, "spring");

    const encounter = getEncounterRecord(project, 1);
    expect(encounter.raw.spring_grass_slot_0).toBe(8194);
    expect(encounter.raw.summer_grass_slot_0).toBe(8194);
    expect(encounter.raw.fall_grass_rate).toBe(44);
    expect(encounter.raw.winter_grass_rate).toBe(44);
    expect(encounter.readable.summer_grass_slot_0).toBe("Ivysaur");
    expect(encounter.readable.summer_grass_slot_0_form).toBe(4);
    expect(project.narcs.encounters?.dirty.has(1)).toBe(true);
  });

  it("copies all encounter data from one area to another while retaining the target area identity", () => {
    const project = makeProject();

    updateEncounterField(project, 1, "spring_grass_slot_0", "Ivysaur");
    updateEncounterField(project, 1, "spring_grass_slot_0_form", "4");
    updateEncounterField(project, 1, "spring_grass_rate", "44");
    const copied = copyEncounterData(project, 0, 1);

    expect(copied.id).toBe(0);
    expect(copied.locations).toEqual([]);
    expect(copied.raw.spring_grass_slot_0).toBe(8194);
    expect(copied.raw.spring_grass_rate).toBe(44);
    expect(copied.readable.spring_grass_slot_0).toBe("Ivysaur");
    expect(copied.readable.spring_grass_slot_0_form).toBe(4);
    expect(getEncounterRecord(project, 1).locations).toEqual(["Route 1 (1)", "Route 1 Gate (2)"]);
    expect(project.narcs.encounters?.dirty.has(0)).toBe(true);
    materializeProjectEdits(project);
    expect(project.narcs.encounters?.rawFiles[0]).toEqual(project.narcs.encounters?.rawFiles[1]);
  });

  it("rejects unavailable or identical encounter copy sources", () => {
    const project = makeProject();

    expect(() => copyEncounterData(project, 0, -1)).toThrow(/No encounter data/u);
    expect(() => copyEncounterData(project, 0, 2)).toThrow(/No encounter data/u);
    expect(() => copyEncounterData(project, 0, 0)).toThrow(/different source/u);
  });

  it("syncs BW2 dex habitat entries from encounter pools", async () => {
    const project = makeProject();
    const files: Uint8Array[] = Array.from({ length: 135 }, () => new Uint8Array(232));
    files[1] = project.narcs.encounters!.rawFiles[1];
    project.narcs.encounters = makeFileStore("encounters", files);

    const result = await syncEncountersToDexHabitats(project);
    const habitat = project.narcs.habitats?.rawFiles[34];

    expect(result.habitats).toBe(58);
    expect(habitat).toBeDefined();
    expect(readU16(habitat!, 8)).toBe(2);
    expect(readU16(habitat!, 10)).toBe(1);
    expect(habitat![12]).toBe(1);
    expect(habitat![15]).toBe(1);
    expect(readU16(habitat!, 38)).toBe(2);
    expect(habitat![40]).toBe(1);
    expect(habitat![41]).toBe(1);
    expect(project.narcs.habitats?.dirty.has(34)).toBe(true);
  });

  it("parses and materializes DPPt encounter records", () => {
    const project = makeGen4EncounterProject("Pt", "Pt", [makeDpptEncounterBytes()]);

    const encounter = getEncounterRecord(project, 0);

    expect(encounter.locations).toEqual(["Route 201 (1)"]);
    expect(encounter.grassWilds).toContain("Bulbasaur");
    expect(encounter.grassWilds).toContain("Metapod");
    expect(encounter.grassWilds).toContain("Beedrill");
    expect(encounter.waterWilds).toEqual(["Venusaur", "Charmander"]);
    expect(encounter.readable.spring_grass_slot_0).toBe("Bulbasaur");
    expect(encounter.readable.spring_day_slot_0).toBe("Charmeleon");
    expect(encounter.readable.spring_poke_radar_slot_2).toBe("Weedle");
    expect(encounter.readable.spring_ruby_slot_0).toBe("Beedrill");
    expect(encounter.readable.spring_old_rod_slot_0).toBe("Charmander");
    expect(encounterKindLabel(project, "poke_radar")).toBe("Poke Radar");
    expect(encounterKindLabel(project, "old_rod")).toBe("Old Rod");

    updateEncounterField(project, 0, "spring_grass_slot_0", "Ivysaur");
    updateEncounterField(project, 0, "spring_grass_slot_0_max_level", "11");
    updateEncounterField(project, 0, "spring_day_slot_0", "Charizard");
    updateEncounterField(project, 0, "spring_poke_radar_slot_2", "Pidgey");
    updateEncounterField(project, 0, "spring_old_rod_slot_0_min_level", "7");
    materializeProjectEdits(project);

    const out = project.narcs.encounters!.rawFiles[0];
    expect(readInt(out, 4, 4)).toBe(11);
    expect(readInt(out, 8, 4)).toBe(2);
    expect(readInt(out, 0x6c, 4)).toBe(6);
    expect(readInt(out, 0x84, 4)).toBe(16);
    expect(readInt(out, 0x128 + 1, 1)).toBe(7);
    expect(readInt(out, 0x128 + 4, 4)).toBe(4);
  });

  it("parses and materializes HGSS encounter records", () => {
    const project = makeGen4EncounterProject("HG", "HGSS", [makeHgssEncounterBytes()]);

    const encounter = getEncounterRecord(project, 0);

    expect(encounter.grassWilds).toContain("Bulbasaur");
    expect(encounter.grassWilds).toContain("Squirtle");
    expect(encounter.grassWilds).toContain("Metapod");
    expect(encounter.waterWilds).toEqual(["Charmander", "Charmeleon"]);
    expect(encounter.readable.spring_grass_doubles_slot_0).toBe("Ivysaur");
    expect(encounter.readable.spring_hoenn_radio_slot_1).toBe("Squirtle");
    expect(encounter.readable.spring_swarm_slot_2).toBe("Butterfree");
    expect(encounter.readable.spring_rock_smash_slot_0).toBe("Charmeleon");
    expect(encounterKindLabel(project, "grass_doubles")).toBe("Day");
    expect(encounterKindLabel(project, "hoenn_radio")).toBe("Hoenn Radio");

    updateEncounterField(project, 0, "spring_rock_smash_slot_0", "Bulbasaur");
    updateEncounterField(project, 0, "spring_grass_special_slot_0_max_level", "9");
    updateEncounterField(project, 0, "spring_hoenn_radio_slot_1", "Pidgey");
    updateEncounterField(project, 0, "spring_swarm_slot_2", "Pidgeotto");
    materializeProjectEdits(project);

    const out = project.narcs.encounters!.rawFiles[0];
    expect(readInt(out, 94, 2)).toBe(16);
    expect(readInt(out, 122, 2)).toBe(1);
    expect(readInt(out, 192, 2)).toBe(17);
    expect(readInt(out, 8, 1)).toBe(9);
  });
});

function makeProject(): ProjectState {
  const formats = getNarcFormats("BW2");
  const encounters = packRows(formats.encounters!.filter(([, field]) => field.startsWith("spring_")), [
    {},
    {
      spring_grass_rate: 10,
      spring_grass_slot_0: 1 + 2 * 2048,
      spring_grass_slot_0_min_level: 5,
      spring_grass_slot_0_max_level: 7,
      spring_grass_slot_1: 2,
      spring_grass_slot_1_min_level: 6,
      spring_grass_slot_1_max_level: 8,
      spring_surf_slot_0: 2,
      spring_surf_rate: 20,
      spring_surf_slot_0_min_level: 10,
      spring_surf_slot_0_max_level: 12,
    },
  ]);

  return {
    session: {
      romName: "test",
      baseVersion: "W2",
      baseRom: "BW2",
      fairy: false,
      fileIds: { encounters: 1 },
      blacklist: [],
    },
    romInfo: { title: "test", idCode: "TEST", fileName: "test.nds", size: encounters.length },
    arm9: new Uint8Array(),
    overlays: {},
    narcs: {
      encounters: makeStore("encounters", encounters, 2),
      habitats: makeStore("habitats", new Uint8Array(10 * 58), 58),
    } as Partial<Record<NarcName, NarcStore>>,
    texts: {
      banks: {
        pokedex: ["", "Bulbasaur", "Ivysaur"],
      },
    },
    formats,
    trpokInfo: [],
    headers: {
      count: 2,
      rows: {
        1: { index: 0, location_name: "Route 1", encounter_id: 1 },
        2: { index: 1, location_name: "Route 1 Gate", encounter_id: 1 },
      },
    },
  };
}

function makeCustomFormEncounterProject(): ProjectState {
  const project = makeProject();
  const personalFormat = project.formats.personal!;
  const personalFiles: Uint8Array[] = Array.from({ length: 723 }, () => new Uint8Array());
  personalFiles[25] = packRows(personalFormat, [{ form_id: 721, form: 80, num_forms: 2 }]);
  personalFiles[57] = packRows(personalFormat, [{ form_id: 722, form: 81, num_forms: 2 }]);
  personalFiles[721] = packRows(personalFormat, [{ num_forms: 1 }]);
  personalFiles[722] = packRows(personalFormat, [{ num_forms: 1 }]);
  project.narcs.personal = makeFileStore("personal", personalFiles);

  const pokedex = Array.from({ length: 723 }, (_unused, id) => `Pokemon ${id}`);
  pokedex[25] = "Pikachu";
  pokedex[57] = "Primeape";
  pokedex[721] = "Pikachu";
  pokedex[722] = "Primeape";
  project.texts.banks.pokedex = pokedex;

  writeInt(project.narcs.encounters!.rawFiles[1], 8, 2, 722 + 2048);
  project.narcs.encounters!.records.clear();
  return project;
}

function makeStore(name: NarcName, data: Uint8Array, count: number): NarcStore {
  return {
    name,
    fileId: 1,
    sourcePath: "test",
    fileCount: count,
    rawFiles: splitRows(data, count),
    records: new Map(),
    dirty: new Set(),
  };
}

function makeGen4EncounterProject(baseVersion: "D" | "P" | "Pt" | "HG" | "SS", baseRom: "DP" | "Pt" | "HGSS", files: Uint8Array[]): ProjectState {
  return {
    session: {
      romName: "test",
      generation: "gen4",
      baseVersion,
      baseRom,
      fairy: false,
      fileIds: { encounters: 1 },
      blacklist: [],
    },
    romInfo: { title: "test", idCode: "TEST", fileName: "test.nds", size: files.reduce((sum, file) => sum + file.length, 0) },
    arm9: new Uint8Array(),
    overlays: {},
    narcs: {
      encounters: makeFileStore("encounters", files),
    } as Partial<Record<NarcName, NarcStore>>,
    texts: {
      banks: {
        pokedex: [
          "",
          "Bulbasaur",
          "Ivysaur",
          "Venusaur",
          "Charmander",
          "Charmeleon",
          "Charizard",
          "Squirtle",
          "Wartortle",
          "Blastoise",
          "Caterpie",
          "Metapod",
          "Butterfree",
          "Weedle",
          "Kakuna",
          "Beedrill",
          "Pidgey",
          "Pidgeotto",
        ],
      },
    },
    formats: getNarcFormats(baseRom),
    trpokInfo: [],
    headers: {
      count: 1,
      rows: {
        1: { index: 0, location_name: "Route 201", encounter_id: 0 },
      },
    },
  };
}

function makeFileStore(name: NarcName, files: Uint8Array[]): NarcStore {
  return {
    name,
    fileId: 1,
    sourcePath: "test",
    fileCount: files.length,
    rawFiles: files.map((file) => file.slice()),
    records: new Map(),
    dirty: new Set(),
  };
}

function makeDpptEncounterBytes(): Uint8Array {
  const out = new Uint8Array(0x1a8);
  writeInt(out, 0, 4, 25);
  writeInt(out, 4, 4, 5);
  writeInt(out, 8, 4, 1);
  writeInt(out, 12, 4, 6);
  writeInt(out, 16, 4, 2);
  writeGen4SpeciesOnlyGroup(out, 0x64, 4, [9, 10]);
  writeGen4SpeciesOnlyGroup(out, 0x6c, 4, [5, 6]);
  writeGen4SpeciesOnlyGroup(out, 0x74, 4, [7, 8]);
  writeGen4SpeciesOnlyGroup(out, 0x7c, 4, [11, 12, 13, 14]);
  writeGen4SpeciesOnlyGroup(out, 0xa4, 4, [15, 16]);
  writeDpptWaterSlot(out, 0xcc, 0xd0, 0, 3, 10, 16);
  writeDpptWaterSlot(out, 0x124, 0x128, 0, 4, 4, 8);
  return out;
}

function writeDpptWaterSlot(out: Uint8Array, rateOffset: number, slotsOffset: number, slot: number, species: number, minLevel: number, maxLevel: number): void {
  writeInt(out, rateOffset, 4, 30);
  const offset = slotsOffset + slot * 8;
  writeInt(out, offset, 1, maxLevel);
  writeInt(out, offset + 1, 1, minLevel);
  writeInt(out, offset + 4, 4, species);
}

function makeHgssEncounterBytes(): Uint8Array {
  const out = new Uint8Array(196);
  out.set([20, 30, 15, 40, 50, 60], 0);
  for (let slot = 0; slot < 12; slot += 1) out[8 + slot] = 5 + slot;
  writeInt(out, 20, 2, 1);
  writeInt(out, 44, 2, 2);
  writeInt(out, 68, 2, 3);
  writeGen4SpeciesOnlyGroup(out, 92, 2, [6, 7]);
  writeGen4SpeciesOnlyGroup(out, 96, 2, [8, 9]);
  writeHgssWaterSlot(out, 100, 0, 4, 10, 20);
  writeHgssWaterSlot(out, 120, 0, 5, 6, 8);
  writeGen4SpeciesOnlyGroup(out, 188, 2, [10, 11, 12, 13]);
  return out;
}

function writeHgssWaterSlot(out: Uint8Array, slotsOffset: number, slot: number, species: number, minLevel: number, maxLevel: number): void {
  const offset = slotsOffset + slot * 4;
  writeInt(out, offset, 1, minLevel);
  writeInt(out, offset + 1, 1, maxLevel);
  writeInt(out, offset + 2, 2, species);
}

function writeGen4SpeciesOnlyGroup(out: Uint8Array, offset: number, size: 2 | 4, speciesIds: number[]): void {
  speciesIds.forEach((species, slot) => writeInt(out, offset + slot * size, size, species));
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

function splitRows(data: Uint8Array, count: number): Uint8Array[] {
  const size = Math.floor(data.length / count);
  return Array.from({ length: count }, (_, index) => data.slice(index * size, (index + 1) * size));
}

function writeInt(out: Uint8Array, offset: number, size: number, value: number): void {
  for (let i = 0; i < size; i += 1) out[offset + i] = Math.floor(value / 2 ** (8 * i)) & 0xff;
}

function readInt(bytes: Uint8Array, offset: number, size: number): number {
  let value = 0;
  for (let i = 0; i < size; i += 1) value |= (bytes[offset + i] ?? 0) << (8 * i);
  return value >>> 0;
}
