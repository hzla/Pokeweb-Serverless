import { describe, expect, it } from "vitest";
import { readU16, readU32 } from "../nds/binary";
import type { NarcName } from "../pokeweb/constants";
import { getNarcFormats, type FieldSpec } from "../pokeweb/formats";
import {
  addPokemonForm,
  deletePokemonForm,
  getPokemonFormDeletionAvailability,
  repairAppendedPokemonFormNames,
} from "../pokeweb/pokemonFormModel";
import { findPokemonPersonalFormOwner, pokemonPersonalDisplayIds } from "../pokeweb/pokemonLabels";
import { getPokemonCount, getPokemonPersonalIds, setPokemonEvolutions, updatePokemonField } from "../pokeweb/pokemonModel";
import { BW2_MESSAGE_BANKS } from "../pokeweb/constants";
import { commitTextBank, getTextBank, parseTextEntryId } from "../pokeweb/textModel";
import { getPokemonIconPaletteAssignment, repairPokemonIconPaletteAssignmentPlacement, resolvePokemonIconAddress, resolvePokemonSpriteId, setPokemonIconPaletteAssignment } from "../pokeweb/pokemonSpriteModel";
import { materializeProjectEdits } from "../pokeweb/projectMaterialize";
import { materializePwanAnimations } from "../pokeweb/pwanAnimationModel";
import { decodeRecord, type NarcStore, type ProjectState, type PwanAnimationOverride } from "../pokeweb/projectStore";
import { decodeGen5TextBank, encodeGen5TextBank, type Gen5TextEntry } from "../pokeweb/text";

const SPINDA_ID = 327;
const BW2_ICON_HEADER_FILES = 8;
const BW2_ICON_PALETTE_OFFSET = 0x8c578;
const BW2_ICON_PALETTE_POINTER_OFFSET = 0x1d0e8;
const BW2_HEAP_START_POINTER_OFFSET = 0x7741c;
const GEN5_ARM9_RAM_ADDRESS = 0x02004000;

describe("pokemonFormModel", () => {
  it("appends a complete BW2 form with filler 709, an empty evolution, and copied base graphics", () => {
    const project = makeRetailBw2Project();
    const partialReservedSprite = project.narcs.pokemon_sprites!.rawFiles.slice(-5).map((file) => file.slice());
    const sourceSprite = project.narcs.pokemon_sprites!.rawFiles.slice(SPINDA_ID * 20, SPINDA_ID * 20 + 20).map((file) => file.slice());
    const sourceLearnset = project.narcs.learnsets!.rawFiles[SPINDA_ID].slice();
    const sourcePersonal = project.narcs.personal!.rawFiles[SPINDA_ID].slice();

    const result = addPokemonForm(project, SPINDA_ID);

    expect(result).toEqual({
      speciesId: SPINDA_ID,
      formIndex: 1,
      personalId: 710,
      spriteId: 754,
      relocatedForms: 0,
      paddedLearnsetEntries: 1,
      paddedEvolutionEntries: 1,
    });

    const base = decodeRecord(project, "personal", SPINDA_ID).raw;
    const form = decodeRecord(project, "personal", 710).raw;
    expect(base).toMatchObject({ form_id: 710, form: 69, num_forms: 2 });
    expect(form).toMatchObject({ base_hp: 60, base_atk: 60, form_id: 0, form: 0, num_forms: 2 });
    expect(project.narcs.personal!.rawFiles).toHaveLength(711);
    expect(project.narcs.personal!.rawFiles[709]).toHaveLength(1370);
    materializeProjectEdits(project);
    const expectedPersonal = sourcePersonal.slice();
    expectedPersonal[32] = 2;
    expect(project.narcs.personal!.rawFiles[710]).toEqual(expectedPersonal);
    expect(getPokemonCount(project)).toBe(711);
    expect(getPokemonPersonalIds(project)).toContain(710);
    expect(getPokemonPersonalIds(project)).not.toContain(709);
    const displayIds = pokemonPersonalDisplayIds(project);
    expect(displayIds.indexOf(710)).toBe(displayIds.indexOf(SPINDA_ID) + 1);

    expect(project.narcs.learnsets!.rawFiles).toHaveLength(711);
    expect(project.narcs.learnsets!.rawFiles[709]).toEqual(Uint8Array.of(0xff, 0xff, 0xff, 0xff));
    expect(project.narcs.learnsets!.rawFiles[710]).toEqual(sourceLearnset);
    expect(project.narcs.evolutions!.rawFiles).toHaveLength(711);
    expect(project.narcs.evolutions!.rawFiles[709]).toEqual(new Uint8Array(42));
    expect(project.narcs.evolutions!.rawFiles[710]).toEqual(new Uint8Array(42));
    const names = decodeGen5TextBank(project.narcs.message_texts!.rawFiles[90]);
    expect(names).toHaveLength(711);
    expect(names[709]?.[1]).toBe("");
    expect(names[710]?.[1]).toBe("SPINDA");
    expect(project.texts.banks.pokedex?.[710]).toBe("Spinda");

    const sprites = project.narcs.pokemon_sprites!;
    expect(sprites.rawFiles).toHaveLength(15100);
    expect(sprites.rawFiles.slice(15060, 15065)).toEqual(partialReservedSprite);
    expect(sprites.rawFiles.slice(15065, 15080)).toEqual(sourceSprite.slice(5));
    expect(sprites.rawFiles.slice(754 * 20, 755 * 20)).toEqual(sourceSprite);

    const icons = project.narcs.pokemon_icons!;
    expect(icons.rawFiles).toHaveLength(1518);
    expect(icons.rawFiles.slice(1510, 1516)).toEqual(Array.from({ length: 6 }, () => new Uint8Array()));
    expect(icons.rawFiles[1516]).toEqual(Uint8Array.of(3, 2, 7));
    expect(icons.rawFiles[1517]).toEqual(Uint8Array.of(4, 1));
    expect(getPokemonIconPaletteAssignment(project, 754, "male")).toEqual({ editable: true, paletteId: 1 });
    expect(getPokemonIconPaletteAssignment(project, 754, "female")).toEqual({ editable: true, paletteId: 2 });
    expect(project.arm9Dirty).toBe(true);
    const relocatedTableOffset = readU32(project.arm9, BW2_ICON_PALETTE_POINTER_OFFSET) - GEN5_ARM9_RAM_ADDRESS;
    expect(relocatedTableOffset).toBeGreaterThan(BW2_ICON_PALETTE_OFFSET + 756);
    expect(project.arm9[relocatedTableOffset + 756]).toBe(0x21);
    expect(readU32(project.arm9, BW2_HEAP_START_POINTER_OFFSET)).toBe(GEN5_ARM9_RAM_ADDRESS + project.arm9.length);

    for (const name of ["personal", "learnsets", "evolutions", "pokemon_sprites", "pokemon_icons", "message_texts"] as const) {
      expect(project.narcs[name]!.dirty.size).toBeGreaterThan(0);
      expect(project.narcs[name]!.fileCount).toBe(project.narcs[name]!.rawFiles.length);
    }
  });

  it("edits independent base and form palette nibbles in the active White 2 table after Add Form", () => {
    const project = makeRetailBw2Project();
    const form = addPokemonForm(project, SPINDA_ID);
    const baseKey = resolvePokemonIconAddress(project, SPINDA_ID).paletteKey;
    const formKey = resolvePokemonIconAddress(project, form.personalId).paletteKey;
    expect(formKey).toBe(resolvePokemonIconAddress(project, SPINDA_ID, form.formIndex).paletteKey);
    const table = readU32(project.arm9, BW2_ICON_PALETTE_POINTER_OFFSET) - GEN5_ARM9_RAM_ADDRESS;

    setPokemonIconPaletteAssignment(project, baseKey, "male", 0);
    setPokemonIconPaletteAssignment(project, formKey, "female", 1);
    expect(project.arm9[table + SPINDA_ID]).toBe(0x20);
    expect(project.arm9[table + form.spriteId + 2]).toBe(0x11);
    expect(project.arm9[BW2_ICON_PALETTE_OFFSET + SPINDA_ID]).toBe(0x21);
  });

  it("sets both palette assignments in a relocated Black table when the low nibble is already correct", () => {
    const project = makeRetailBw2Project("BW");
    const form = addPokemonForm(project, SPINDA_ID);
    const formKey = resolvePokemonIconAddress(project, form.personalId).paletteKey;
    const table = readU32(project.arm9, 0x17be4) - GEN5_ARM9_RAM_ADDRESS;
    setPokemonIconPaletteAssignment(project, formKey, "male", 0);
    expect(project.arm9[table + formKey]).toBe(0x20);

    setPokemonIconPaletteAssignment(project, formKey, "both", 0);
    expect(project.arm9[table + formKey]).toBe(0);
    expect(project.arm9[table + SPINDA_ID]).toBe(0x21);
  });

  it("continues appending aligned form blocks without adding another 709 filler", () => {
    const project = makeRetailBw2Project();
    addPokemonForm(project, SPINDA_ID);
    const result = addPokemonForm(project, SPINDA_ID);

    expect(result).toMatchObject({ personalId: 711, spriteId: 755, relocatedForms: 0, paddedLearnsetEntries: 0, paddedEvolutionEntries: 0 });
    expect(project.narcs.personal!.rawFiles).toHaveLength(712);
    expect(project.narcs.learnsets!.rawFiles).toHaveLength(712);
    expect(project.narcs.evolutions!.rawFiles).toHaveLength(712);
    expect(project.narcs.pokemon_sprites!.rawFiles).toHaveLength(15120);
    expect(project.narcs.pokemon_icons!.rawFiles).toHaveLength(1520);
    expect(getPokemonIconPaletteAssignment(project, 754, "male")).toEqual({ editable: true, paletteId: 1 });
    expect(getPokemonIconPaletteAssignment(project, 755, "female")).toEqual({ editable: true, paletteId: 2 });
    const names = decodeGen5TextBank(project.narcs.message_texts!.rawFiles[90]);
    expect(names[710]?.[1]).toBe("SPINDA");
    expect(names[711]?.[1]).toBe("SPINDA");
    expect(decodeRecord(project, "personal", 710).raw).toMatchObject({ form_id: 0, form: 0, num_forms: 3 });
    expect(decodeRecord(project, "personal", 711).raw).toMatchObject({ form_id: 0, form: 0, num_forms: 3 });
    materializeProjectEdits(project);
    expect(project.narcs.personal!.rawFiles[710][32]).toBe(3);
    expect(project.narcs.personal!.rawFiles[711][32]).toBe(3);
  });

  it("deletes an appended form, its generated files and name, its palette byte, and evolution references", () => {
    const project = makeRetailBw2Project();
    addPokemonForm(project, SPINDA_ID);
    const evolution = project.narcs.evolutions!.rawFiles[1];
    writeInt(evolution, 0, 2, 4);
    writeInt(evolution, 2, 2, 20);
    writeInt(evolution, 4, 2, 710);
    const paletteTablePointer = readU32(project.arm9, BW2_ICON_PALETTE_POINTER_OFFSET);
    const heapStartPointer = readU32(project.arm9, BW2_HEAP_START_POINTER_OFFSET);
    const relocatedArm9Length = project.arm9.length;

    expect(getPokemonFormDeletionAvailability(project, 710)).toMatchObject({
      deletable: true,
      speciesId: SPINDA_ID,
      formIndex: 1,
      personalId: 710,
      spriteId: 754,
    });
    const result = deletePokemonForm(project, 710);

    expect(result).toEqual({
      speciesId: SPINDA_ID,
      formIndex: 1,
      personalId: 710,
      spriteId: 754,
      remainingFormCount: 1,
      clearedEvolutionTargets: 1,
    });
    expect(decodeRecord(project, "personal", SPINDA_ID).raw).toMatchObject({ form_id: 0, form: 0, num_forms: 1 });
    expect(decodeRecord(project, "evolutions", 1).raw).toMatchObject({ method_0: 0, param_0: 0, target_0: 0 });
    expect(project.narcs.personal!.rawFiles).toHaveLength(710);
    expect(project.narcs.learnsets!.rawFiles).toHaveLength(710);
    expect(project.narcs.evolutions!.rawFiles).toHaveLength(710);
    expect(project.narcs.pokemon_sprites!.rawFiles).toHaveLength(15080);
    expect(project.narcs.pokemon_icons!.rawFiles).toHaveLength(1516);
    expect(decodeGen5TextBank(project.narcs.message_texts!.rawFiles[90])).toHaveLength(710);
    expect(project.texts.banks.pokedex).toHaveLength(710);
    expect(getPokemonPersonalIds(project)).not.toContain(710);
    expect(getPokemonIconPaletteAssignment(project, 754, "male")).toEqual({ editable: true, paletteId: 0 });
    expect(getPokemonIconPaletteAssignment(project, 754, "female")).toEqual({ editable: true, paletteId: 0 });
    expect(readU32(project.arm9, BW2_ICON_PALETTE_POINTER_OFFSET)).toBe(paletteTablePointer);
    expect(readU32(project.arm9, BW2_HEAP_START_POINTER_OFFSET)).toBe(heapStartPointer);
    expect(project.arm9).toHaveLength(relocatedArm9Length);
  });

  it("clears Mega and animation references when a form is deleted and repairs stale overrides during export", async () => {
    const project = makeRetailBw2Project();
    seedBaseGraphics(project, 20);
    const removed = addPokemonForm(project, SPINDA_ID);
    const kept = addPokemonForm(project, 20);
    const override = (speciesId: number, assetIndex: number): PwanAnimationOverride => ({
      speciesId, formIndex: 1, assetIndex, nativePaletteSource: "back", carrierTemplate: "w2u-gen6-placeholder",
    });
    const stale = override(SPINDA_ID, removed.spriteId);
    const current = override(20, kept.spriteId);
    const backup = { [removed.spriteId]: [Uint8Array.of(1)], [kept.spriteId]: [Uint8Array.of(2)] };
    project.pwanAnimations = { overrides: [stale, current], dirty: false, nativeCarrierBackups: { ...backup } };
    const routes = [
      { species: SPINDA_ID, sourceForm: 0, targetForm: 1, trigger: 234 },
      { species: 20, sourceForm: 0, targetForm: 1, trigger: 234 },
    ];
    project.codeInjection = { megaEvolution: {
      version: 4, routes, messages: { reacting: 0, evolved: 0, wish: 0 }, animationMove: 0, revealFrame: 0, autoFoes: false,
      content: { version: 1, forms: [
        { key: "SPINDA", name: "Mega Spinda", species: SPINDA_ID, form: 1 },
        { key: "RATICATE", name: "Mega Raticate", species: 20, form: 1 },
      ], stones: [] },
    } };

    deletePokemonForm(project, removed.personalId);

    expect(project.pwanAnimations).toMatchObject({ overrides: [current], dirty: true, nativeCarrierBackups: { [kept.spriteId]: backup[kept.spriteId] } });
    expect(project.pwanAnimations.nativeCarrierBackups).not.toHaveProperty(String(removed.spriteId));
    expect(project.codeInjection.megaEvolution?.routes).toEqual([routes[1]]);
    expect(project.codeInjection.megaEvolution?.content?.forms.map(({ key }) => key)).toEqual(["RATICATE"]);

    // Older projects can have a stale override even when animation edits are clean.
    project.pwanAnimations = { overrides: [stale, current], dirty: false, nativeCarrierBackups: { ...backup } };
    await materializePwanAnimations(project);

    expect(project.pwanAnimations.overrides).toEqual([current]);
    expect(project.pwanAnimations.nativeCarrierBackups).not.toHaveProperty(String(removed.spriteId));
    expect(project.narcs.pokemon_sprites!.rawFiles[removed.spriteId * 20 + 9]).toHaveLength(0);
  });

  it("hides blank, unowned personal slots in the Pokémon list while retaining their archive IDs", () => {
    const project = makeRetailBw2Project();
    const active = addPokemonForm(project, SPINDA_ID);
    const personal = project.narcs.personal!;
    const size = personal.rawFiles[active.personalId].length;
    personal.rawFiles.push(new Uint8Array(size), new Uint8Array(size), packRecord(project.formats.personal!, { base_hp: 42 }));
    personal.fileCount = personal.rawFiles.length;
    const blank = active.personalId + 1;
    project.texts.banks.pokedex![blank] = "";
    project.texts.banks.pokedex![blank + 1] = "Named record";

    const ids = pokemonPersonalDisplayIds(project);
    expect(ids).toContain(active.personalId);
    expect(ids).not.toContain(blank);
    expect(ids).toContain(blank + 1);
    expect(ids).toContain(blank + 2);
    expect(personal.rawFiles[blank]).toHaveLength(size);
  });

  it("deletes several forms in reverse order without leaving an orphan personal record", () => {
    const project = makeRetailBw2Project();
    addPokemonForm(project, SPINDA_ID);
    addPokemonForm(project, SPINDA_ID);

    expect(getPokemonFormDeletionAvailability(project, 710)).toMatchObject({
      deletable: false,
      reason: "Delete this Pokemon's forms in reverse order, starting with its last form.",
    });
    const newest = deletePokemonForm(project, 711);
    expect(newest).toMatchObject({ formIndex: 2, remainingFormCount: 2 });
    expect(decodeRecord(project, "personal", SPINDA_ID).raw).toMatchObject({ form_id: 710, form: 69, num_forms: 2 });
    expect(decodeRecord(project, "personal", 710).raw).toMatchObject({ form_id: 0, form: 0, num_forms: 2 });
    expect(project.narcs.personal!.rawFiles).toHaveLength(711);
    expect(project.narcs.pokemon_sprites!.rawFiles).toHaveLength(15100);
    expect(getPokemonFormDeletionAvailability(project, 710)).toMatchObject({ deletable: true });

    const oldest = deletePokemonForm(project, 710);
    expect(oldest).toMatchObject({ formIndex: 1, remainingFormCount: 1 });
    expect(decodeRecord(project, "personal", SPINDA_ID).raw).toMatchObject({ form_id: 0, form: 0, num_forms: 1 });
    expect(project.narcs.personal!.rawFiles).toHaveLength(710);
    expect(project.narcs.pokemon_sprites!.rawFiles).toHaveLength(15080);
    expect(project.narcs.pokemon_icons!.rawFiles).toHaveLength(1516);
    expect(getPokemonPersonalIds(project)).not.toContain(710);
  });

  it.each(["BW", "BW2"] as const)("deletes older %s forms without changing newer personal, graphics, or name IDs", baseRom => {
    const project = makeRetailBw2Project(baseRom);
    const reportedSpecies = [531, 523, 25, 57, 638, 639, 640];
    for (const id of [...reportedSpecies, 20]) seedBaseGraphics(project, id);
    const forms = reportedSpecies.map(id => addPokemonForm(project, id));
    const newer = addPokemonForm(project, 20);
    // Older Add Form versions wrote 1 in child records, as in the reported ROM.
    for (const form of forms) updatePokemonField(project, form.personalId, "personal", "num_forms", "1");
    updatePokemonField(project, newer.personalId, "personal", "base_hp", "123");
    materializeProjectEdits(project);
    const newerPersonal = project.narcs.personal!.rawFiles[newer.personalId].slice();
    const newerSprites = project.narcs.pokemon_sprites!.rawFiles.slice(newer.spriteId * 20, (newer.spriteId + 1) * 20).map(bytes => bytes.slice());
    const iconStart = (baseRom === "BW2" ? 8 : 7) + newer.spriteId * 2;
    const newerIcons = project.narcs.pokemon_icons!.rawFiles.slice(iconStart, iconStart + 2).map(bytes => bytes.slice());
    const counts = Object.fromEntries(Object.entries(project.narcs).map(([name, store]) => [name, store!.rawFiles.length]));
    const nameBankId = baseRom === "BW2" ? 90 : 284;
    const newerName = decodeGen5TextBank(project.narcs.message_texts!.rawFiles[nameBankId])[newer.personalId];
    const evolution = project.narcs.evolutions!.rawFiles[1];
    writeInt(evolution, 0, 2, 4);
    writeInt(evolution, 2, 2, 20);
    writeInt(evolution, 4, 2, forms[0].personalId);
    writeInt(evolution, 6, 2, 4);
    writeInt(evolution, 8, 2, 30);
    writeInt(evolution, 10, 2, newer.personalId);

    for (const form of forms) {
      expect(getPokemonFormDeletionAvailability(project, form.personalId)).toMatchObject({ deletable: true });
      deletePokemonForm(project, form.personalId);
      materializeProjectEdits(project);
      expect(getPokemonPersonalIds(project)).not.toContain(form.personalId);
      expect(pokemonPersonalDisplayIds(project)).not.toContain(form.personalId);
      expect(decodeRecord(project, "personal", form.speciesId).raw).toMatchObject({ form_id: 0, form: 0, num_forms: 1 });
      for (const name of ["personal", "learnsets", "evolutions"] as const) {
        expect(project.narcs[name]!.rawFiles[form.personalId]).toHaveLength(0);
        expect(project.narcs[name]!.records.has(form.personalId)).toBe(false);
      }
      expect(project.narcs.pokemon_sprites!.rawFiles.slice(form.spriteId * 20, (form.spriteId + 1) * 20).every(bytes => bytes.length === 0)).toBe(true);
      expect(getPokemonIconPaletteAssignment(project, form.spriteId, "male").paletteId).toBe(0);
      expect(getPokemonIconPaletteAssignment(project, form.spriteId, "female").paletteId).toBe(0);
      expect(decodeGen5TextBank(project.narcs.message_texts!.rawFiles[nameBankId])[form.personalId]?.[1]).toBe("");
    }
    expect(decodeRecord(project, "evolutions", 1).raw).toMatchObject({ method_0: 0, param_0: 0, target_0: 0, method_1: 4, param_1: 30, target_1: newer.personalId });
    expect(Object.fromEntries(Object.entries(project.narcs).map(([name, store]) => [name, store!.rawFiles.length]))).toEqual(counts);
    expect(project.narcs.personal!.rawFiles[newer.personalId]).toEqual(newerPersonal);
    expect(project.narcs.pokemon_sprites!.rawFiles.slice(newer.spriteId * 20, (newer.spriteId + 1) * 20)).toEqual(newerSprites);
    expect(project.narcs.pokemon_icons!.rawFiles.slice(iconStart, iconStart + 2)).toEqual(newerIcons);
    expect(decodeGen5TextBank(project.narcs.message_texts!.rawFiles[nameBankId])[newer.personalId]).toEqual(newerName);
    expect(resolvePokemonSpriteId(project, newer.personalId)).toBe(newer.spriteId);
    expect(findPokemonPersonalFormOwner(project, newer.personalId)).toMatchObject({ speciesId: 20, formIndex: 1 });

    // Simulate a reload with no decoded-record or form-owner caches.
    for (const store of Object.values(project.narcs)) store!.records.clear();
    expect(getPokemonPersonalIds(project)).not.toContain(forms[0].personalId);
    const replacement = addPokemonForm(project, reportedSpecies[0]);
    expect(replacement.personalId).toBe(newer.personalId + 1);
    expect(resolvePokemonSpriteId(project, newer.personalId)).toBe(newer.spriteId);
    expect(project.narcs.personal!.rawFiles[newer.personalId]).toEqual(newerPersonal);
  });

  it("protects original ROM forms and graphics shared with another form", () => {
    const project = makeRetailBw2Project();
    updatePokemonField(project, SPINDA_ID, "personal", "form_id", "685");
    updatePokemonField(project, SPINDA_ID, "personal", "num_forms", "2");
    expect(getPokemonFormDeletionAvailability(project, 685)).toMatchObject({ deletable: false, reason: expect.stringContaining("original ROM forms") });
    updatePokemonField(project, SPINDA_ID, "personal", "form_id", "0");
    updatePokemonField(project, SPINDA_ID, "personal", "num_forms", "1");
    const first = addPokemonForm(project, SPINDA_ID);
    seedBaseGraphics(project, 1);
    const second = addPokemonForm(project, 1);
    updatePokemonField(project, 1, "personal", "form", String(first.spriteId - 685));
    expect(getPokemonFormDeletionAvailability(project, first.personalId)).toMatchObject({ deletable: false, reason: expect.stringContaining("shared") });
    expect(() => deletePokemonForm(project, first.personalId)).toThrow("shared");
    expect(project.narcs.personal!.rawFiles).toHaveLength(second.personalId + 1);
    updatePokemonField(project, 1, "personal", "form", String(second.spriteId - 685));
    updatePokemonField(project, 1, "personal", "form_id", String(first.personalId));
    expect(getPokemonFormDeletionAvailability(project, first.personalId)).toMatchObject({ deletable: false, reason: expect.stringContaining("personal record is shared") });
  });

  it("moves an already-expanded icon palette table out of PMC overlay memory", () => {
    const project = makeRetailBw2Project();
    addPokemonForm(project, SPINDA_ID);
    const unsafeTableAddress = readU32(project.arm9, BW2_ICON_PALETTE_POINTER_OFFSET);
    const unsafeAssignment = getPokemonIconPaletteAssignment(project, 754, "male");

    project.codeInjection = {
      pmc: {
        overlayId: 344,
        overlayBaseAddress: unsafeTableAddress - 16,
        overlayPath: "overlay/overlay_0344.bin",
      },
    };
    writeInt(project.arm9, BW2_HEAP_START_POINTER_OFFSET, 4, unsafeTableAddress - 16 + 0x8000);

    expect(repairPokemonIconPaletteAssignmentPlacement(project)).toBe(true);

    const safeTableAddress = readU32(project.arm9, BW2_ICON_PALETTE_POINTER_OFFSET);
    expect(safeTableAddress).toBeGreaterThanOrEqual(unsafeTableAddress - 16 + 0x8000 + 16);
    expect(safeTableAddress).not.toBe(unsafeTableAddress);
    expect(getPokemonIconPaletteAssignment(project, 754, "male")).toEqual(unsafeAssignment);
  });

  it("repairs a missing name entry for a previously appended BW2 form", () => {
    const project = makeRetailBw2Project();
    addPokemonForm(project, SPINDA_ID);
    const originalNames = project.texts.messageTexts![90].slice(0, 650);
    project.texts.messageTexts![90] = originalNames;
    project.narcs.message_texts!.rawFiles[90] = encodeGen5TextBank(originalNames);
    project.texts.banks.pokedex = project.texts.banks.pokedex!.slice(0, 650);

    expect(repairAppendedPokemonFormNames(project)).toBe(true);

    const repaired = decodeGen5TextBank(project.narcs.message_texts!.rawFiles[90]);
    expect(repaired).toHaveLength(711);
    expect(repaired[710]?.[1]).toBe("SPINDA");
  });

  it.each(["BW", "BW2"] as const)("gives new %s forms independent sprites in Frost and supports manual repair", baseRom => {
    const project = makeRetailBw2Project(baseRom);
    const result = addPokemonForm(project, SPINDA_ID);
    materializeProjectEdits(project);
    const forms = readFrostFormMappings(project);
    expect(forms[result.personalId]).toEqual({ nameId: SPINDA_ID, formId: 1, spriteId: result.spriteId });
    expect(forms[SPINDA_ID].spriteId).toBe(SPINDA_ID);
    expect(resolvePokemonSpriteId(project, result.personalId)).toBe(result.spriteId);

    // Reproduce an older Pokeweb form and repair it through the editable field.
    updatePokemonField(project, result.personalId, "personal", "num_forms", "1");
    materializeProjectEdits(project);
    expect(readFrostFormMappings(project)[result.personalId]).toEqual({ nameId: SPINDA_ID, formId: 0, spriteId: SPINDA_ID });
    updatePokemonField(project, result.personalId, "personal", "num_forms", "2");
    materializeProjectEdits(project);
    expect(readFrostFormMappings(project)[result.personalId]).toEqual(forms[result.personalId]);

    const next = addPokemonForm(project, result.personalId);
    expect(decodeRecord(project, "personal", result.personalId).raw?.num_forms).toBe(3);
    expect(decodeRecord(project, "personal", next.personalId).raw?.num_forms).toBe(3);
    deletePokemonForm(project, next.personalId);
    materializeProjectEdits(project);
    expect(project.narcs.personal!.rawFiles[result.personalId][32]).toBe(2);
    expect(readFrostFormMappings(project)[result.personalId]).toEqual(forms[result.personalId]);
  });

  it.each(["BW", "BW2"] as const)("preserves %s form data and synchronizes counts when relocating an existing form block", baseRom => {
    const project = makeRetailBw2Project(baseRom);
    const first = addPokemonForm(project, SPINDA_ID);
    updatePokemonField(project, first.personalId, "personal", "base_hp", "95");
    updatePokemonField(project, first.personalId, "personal", "num_forms", "1");
    const sprites = project.narcs.pokemon_sprites!.rawFiles;
    const icons = project.narcs.pokemon_icons!.rawFiles;
    const headerCount = baseRom === "BW2" ? 8 : 7;
    for (let file = 0; file < 20; file++) sprites[20 + file] = sprites[SPINDA_ID * 20 + file].slice();
    for (let gender = 0; gender < 2; gender++) icons[headerCount + 2 + gender] = icons[headerCount + SPINDA_ID * 2 + gender].slice();
    const unrelated = addPokemonForm(project, 1);
    const added = addPokemonForm(project, SPINDA_ID);
    expect(added.relocatedForms).toBe(1);
    const relocatedId = Number(decodeRecord(project, "personal", SPINDA_ID).raw?.form_id);
    expect(decodeRecord(project, "personal", relocatedId).raw).toMatchObject({ base_hp: 95, form_id: 0, form: 0, num_forms: 3 });
    expect(decodeRecord(project, "personal", added.personalId).raw).toMatchObject({ base_hp: 60, form_id: 0, form: 0, num_forms: 3 });
    expect(decodeRecord(project, "personal", unrelated.personalId).raw?.num_forms).toBe(2);
    materializeProjectEdits(project);
    const mappings = readFrostFormMappings(project);
    expect(mappings[relocatedId]).toEqual({ nameId: SPINDA_ID, formId: 1, spriteId: added.spriteId - 1 });
    expect(mappings[added.personalId]).toEqual({ nameId: SPINDA_ID, formId: 2, spriteId: added.spriteId });
    expect(project.narcs.personal!.rawFiles[relocatedId][32]).toBe(3);
  });

  it("keeps a relocated form's name and the evolutions that target it", () => {
    const project = makeRetailBw2Project();
    const first = addPokemonForm(project, SPINDA_ID);
    const nameBank = BW2_MESSAGE_BANKS.find(([, name]) => name === "pokedex")![0] as number;
    const rename = (personalId: number, name: string) => {
      const bank = getTextBank(project, "message_texts", nameBank);
      for (const entry of bank) if (parseTextEntryId(entry[0]).entry === personalId) entry[1] = name;
      commitTextBank(project, "message_texts", nameBank);
    };
    rename(first.personalId, "Spinda-Alt");
    // Another Pokémon evolves into the form (a target naming its personal record).
    setPokemonEvolutions(project, 1, [{ method: 4, param: 16, target: first.personalId }]);
    const sprites = project.narcs.pokemon_sprites!.rawFiles, icons = project.narcs.pokemon_icons!.rawFiles;
    for (let file = 0; file < 20; file++) sprites[20 + file] = sprites[SPINDA_ID * 20 + file].slice();
    for (let gender = 0; gender < 2; gender++) icons[BW2_ICON_HEADER_FILES + 2 + gender] = icons[BW2_ICON_HEADER_FILES + SPINDA_ID * 2 + gender].slice();
    addPokemonForm(project, 1);
    const added = addPokemonForm(project, SPINDA_ID);
    expect(added.relocatedForms).toBe(1);
    const relocatedId = Number(decodeRecord(project, "personal", SPINDA_ID).raw?.form_id);
    expect(relocatedId).not.toBe(first.personalId);
    const names = getTextBank(project, "message_texts", nameBank).filter((entry) => parseTextEntryId(entry[0]).entry === relocatedId);
    expect(names.length).toBeGreaterThan(0);
    expect(names.every((entry) => entry[1] === "Spinda-Alt")).toBe(true);
    expect(decodeRecord(project, "evolutions", 1).raw?.target_0).toBe(relocatedId);
  });
});

function makeRetailBw2Project(baseRom: "BW" | "BW2" = "BW2"): ProjectState {
  const sequel = baseRom === "BW2";
  const formats = getNarcFormats(baseRom);
  const personalCount = sequel ? 709 : 669;
  const alignedCount = sequel ? 709 : 668;
  const spriteCount = sequel ? 753 : 711;
  const iconHeaderCount = sequel ? BW2_ICON_HEADER_FILES : 7;
  const paletteOffset = sequel ? BW2_ICON_PALETTE_OFFSET : 0x9a474;
  const palettePointerOffset = sequel ? BW2_ICON_PALETTE_POINTER_OFFSET : 0x17be4;
  const heapPointerOffset = sequel ? BW2_HEAP_START_POINTER_OFFSET : 0x82744;
  const nameBankId = sequel ? 90 : 284;
  const personalLength = byteLength(formats.personal!);
  const personal = Array.from({ length: personalCount }, (_unused, id) =>
    packRecord(formats.personal!, id === SPINDA_ID ? { base_hp: 60, base_atk: 60, num_forms: 1 } : { num_forms: 1 }),
  );
  if (sequel) personal.push(new Uint8Array(1370));

  const learnsets = Array.from({ length: alignedCount }, () => Uint8Array.of(0xff, 0xff, 0xff, 0xff));
  learnsets[SPINDA_ID] = Uint8Array.of(33, 0, 5, 0, 0xff, 0xff, 0xff, 0xff);
  const evolutions = Array.from({ length: alignedCount }, () => new Uint8Array(42));
  evolutions[SPINDA_ID][0] = 4;

  const spriteFiles = Array.from({ length: spriteCount * 20 + 5 }, () => new Uint8Array());
  for (let file = 0; file < 20; file += 1) spriteFiles[SPINDA_ID * 20 + file] = Uint8Array.of(0x80 + file, file);
  for (let file = 0; file < 5; file += 1) spriteFiles[spriteCount * 20 + file] = Uint8Array.of(0xf0 + file);

  const iconFiles = Array.from({ length: sequel ? 1510 : iconHeaderCount + (spriteCount + 1) * 2 }, () => new Uint8Array());
  const baseIconIndex = iconHeaderCount + SPINDA_ID * 2;
  iconFiles[baseIconIndex] = Uint8Array.of(3, 2, 7);
  iconFiles[baseIconIndex + 1] = Uint8Array.of(4, 1);

  const arm9 = new Uint8Array(paletteOffset + 800);
  arm9.fill(0x11, paletteOffset, paletteOffset + 16);
  arm9[paletteOffset + SPINDA_ID] = 0x21;
  writeInt(arm9, palettePointerOffset, 4, GEN5_ARM9_RAM_ADDRESS + paletteOffset);
  writeInt(arm9, heapPointerOffset, 4, GEN5_ARM9_RAM_ADDRESS + arm9.length + 0x100);

  const pokemonNames: Gen5TextEntry[] = Array.from({ length: 650 }, (_unused, id) => [
    `0_${id}`,
    id === SPINDA_ID ? "SPINDA" : `POKEMON ${id}`,
    0,
  ]);
  const messageTextFiles: Uint8Array[] = Array.from({ length: nameBankId + 1 }, () => new Uint8Array());
  messageTextFiles[nameBankId] = encodeGen5TextBank(pokemonNames);
  const messageTexts: Gen5TextEntry[][] = Array.from({ length: nameBankId + 1 }, () => []);
  messageTexts[nameBankId] = decodeGen5TextBank(messageTextFiles[nameBankId]);

  return {
    session: {
      romName: sequel ? "retail-white-2" : "retail-black",
      baseVersion: sequel ? "W2" : "B",
      baseRom,
      fairy: false,
      fileIds: { personal: 1, learnsets: 2, evolutions: 3, pokemon_sprites: 4, pokemon_icons: 5, message_texts: 6 },
      blacklist: [],
    },
    romInfo: { title: "test", idCode: sequel ? "IRDO" : "IRBO", fileName: "test.nds", size: personalLength },
    arm9,
    overlays: {},
    narcs: {
      personal: makeStore("personal", personal),
      learnsets: makeStore("learnsets", learnsets),
      evolutions: makeStore("evolutions", evolutions),
      pokemon_sprites: makeStore("pokemon_sprites", spriteFiles),
      pokemon_icons: makeStore("pokemon_icons", iconFiles),
      message_texts: makeStore("message_texts", messageTextFiles),
    },
    texts: {
      banks: { pokedex: Array.from({ length: 650 }, (_unused, id) => (id === SPINDA_ID ? "Spinda" : `Pokemon ${id}`)) },
      messageTexts,
    },
    formats,
    trpokInfo: [],
  };
}

function seedBaseGraphics(project: ProjectState, speciesId: number): void {
  const sprites = project.narcs.pokemon_sprites!.rawFiles;
  const icons = project.narcs.pokemon_icons!.rawFiles;
  const headerCount = project.session.baseRom === "BW2" ? 8 : 7;
  for (let file = 0; file < 20; file++) sprites[speciesId * 20 + file] = sprites[SPINDA_ID * 20 + file].slice();
  for (let gender = 0; gender < 2; gender++) icons[headerCount + speciesId * 2 + gender] = icons[headerCount + SPINDA_ID * 2 + gender].slice();
}

// Model Frost's personal-record parser at the serialized NARC boundary.
function readFrostFormMappings(project: ProjectState): Array<{ nameId: number; formId: number; spriteId: number }> {
  const files = project.narcs.personal!.rawFiles;
  const formNames = new Map<number, number>();
  const start = project.session.baseRom === "BW2" ? 685 : 652;
  return files.map((bytes, id) => {
    const parentId = formNames.get(id);
    const entry = { nameId: parentId ?? id, formId: 0, spriteId: parentId ?? id };
    const firstForm = readU16(bytes, 28);
    const count = bytes[32];
    if (count > 1 && firstForm !== 0) {
      for (let form = 0; form < count - 1; form++) formNames.set(firstForm + form, id);
    }
    if (count > 1 && firstForm === 0 && parentId !== undefined) {
      const form = id - readU16(files[parentId], 28);
      entry.formId = form + 1;
      entry.spriteId = start + readU16(files[parentId], 30) + form;
    }
    return entry;
  });
}

function makeStore(name: NarcName, rawFiles: Uint8Array[]): NarcStore {
  return {
    name,
    fileId: 1,
    sourcePath: "test",
    fileCount: rawFiles.length,
    rawFiles,
    records: new Map(),
    dirty: new Set(),
  };
}

function packRecord(format: FieldSpec[], values: Record<string, number>): Uint8Array {
  const out = new Uint8Array(byteLength(format));
  let offset = 0;
  for (const [size, field] of format) {
    writeInt(out, offset, size, values[field] ?? 0);
    offset += size;
  }
  return out;
}

function byteLength(format: FieldSpec[]): number {
  return format.reduce((sum, [size]) => sum + size, 0);
}

function writeInt(out: Uint8Array, offset: number, size: number, value: number): void {
  for (let index = 0; index < size; index += 1) out[offset + index] = Math.floor(value / 2 ** (index * 8)) & 0xff;
}
