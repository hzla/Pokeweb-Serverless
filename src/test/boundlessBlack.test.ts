import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { readU16, readU32, writeU16 } from "../nds/binary";
import { decompressCodeWithKnownSize } from "../nds/codeCompression";
import { NARC, replaceNarcMembers } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { boundlessBlackPatchRows, packedBoundlessBlackPersonalField, unpackBoundlessBlackPersonal } from "../pokeweb/boundlessBlack";
import { canUpdateBoundlessBlackParty, setBoundlessBlackPatch } from "../pokeweb/boundlessBlackPatchModel";
import { supportsDexAreas } from "../pokeweb/dexAreaModel";
import { getEncounterRecord, syncEncountersToDexHabitats, updateEncounterField } from "../pokeweb/encounterModel";
import { exportModifiedRom } from "../pokeweb/exportRom";
import { updateHeaderField } from "../pokeweb/headerModel";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { getGrottoRecord, getMartCount, getMartRecord, updateGrottoField, updateMartField } from "../pokeweb/martGrottoModel";
import { getItemRecord, getMoveRecord, updateItemField, updateMoveField } from "../pokeweb/moveItemModel";
import {
  getPokemonRecord, getPokemonSummaryRecord, getPokemonTmCompatibility, getPokemonTutorCompatibility,
  updatePokemonField, updatePokemonTmCompatibility, updatePokemonTutorCompatibility,
} from "../pokeweb/pokemonModel";
import { getTextBank, updateTextEntry } from "../pokeweb/textModel";
import { getTrainerRecord, updateTrainerField, updateTrainerPokemonField } from "../pokeweb/trainerModel";
import { getTrainerTextLines, updateTrainerText } from "../pokeweb/trainerTextModel";

describe("Boundless Black", () => {
  it("uses the ROM's expected RAM size to decode a zero-padded BLZ footer", () => {
    // Four literal bytes followed by two length-18 backreferences, then zero footer padding.
    const packed = Uint8Array.of(0, 0xf0, 0, 0xf0, 7, 7, 7, 7, 0x0c, 0, 0, 0, 20, 0, 0, 11, 20, 0, 0, 0);
    expect(decompressCodeWithKnownSize(packed, 40)).toEqual(new Uint8Array(40).fill(7));
    expect(() => decompressCodeWithKnownSize(packed, 39)).toThrow(/RAM size/);
  });

  it("preserves the HM bits while reading and writing the extended ability fields", () => {
    const raw = { ability_1: 51, ability_2: 70, ability_3: 26, "hm_2-6": 0x01000115, padding: 0x013242, item_1: 814 };
    unpackBoundlessBlackPersonal(raw);
    expect([raw.ability_1, raw.ability_2, raw.ability_3]).toEqual([307, 70, 282]);
    expect(packedBoundlessBlackPersonalField(raw, "item_1")).toBe(814);
    expect(packedBoundlessBlackPersonalField(raw, "hm_2-6")).toBe(0x01000115);
    raw.ability_2 = 283;
    expect(packedBoundlessBlackPersonalField(raw, "hm_2-6")).toBe(0x01010115);
  });

  it("can grow a NARC member without rewriting the other members", () => {
    const narc = new NARC();
    narc.files = [Uint8Array.of(1), Uint8Array.of(2, 3), Uint8Array.of(4)];
    const source = narc.save();
    const changed = Uint8Array.of(5, 6, 7, 8, 9);
    const result = replaceNarcMembers(source, new Map([[1, changed]]));
    expect(result.length).toBeGreaterThan(source.length);
    expect(readU32(result, 0x1c)).toBe(readU32(source, 0x1c));
    expect(readU32(result, 0x2c)).toBe(readU32(source, 0x2c));
    expect(new NARC(result).files).toEqual([narc.files[0], changed, narc.files[2]]);
    expect(replaceNarcMembers(source, new Map([[1, narc.files[1]]]))).toBe(source);
  });

  const romPath = process.env.POKEWEB_BOUNDLESS_BLACK_ROM;
  const baseRomPath = process.env.POKEWEB_BOUNDLESS_BLACK_BASE_ROM;
  const legacyPartyPath = process.env.POKEWEB_BOUNDLESS_BLACK_LEGACY_PARTY_ROM;

  it.skipIf(!legacyPartyPath)("updates the original Party runtime without replacing C-Gear or adding a duplicate archive", async () => {
    const original = new Uint8Array(await readFile(legacyPartyPath!));
    const project = await loadProjectFromRomBytes(original, "Boundless Black.nds", { selectedNarcs: ["personal"] });
    expect(canUpdateBoundlessBlackParty(boundlessBlackPatchRows(project.arm9)?.get("party")?.code)).toBe(true);
    setBoundlessBlackPatch(project, "party", true);
    const output = await exportModifiedRom(project);
    const reopened = await loadProjectFromRomBytes(output, "Updated.nds", { selectedNarcs: ["personal"] });
    const runtime = boundlessBlackPatchRows(reopened.arm9)!;
    expect(canUpdateBoundlessBlackParty(runtime.get("party")?.code)).toBe(false);
    expect(Buffer.compare(runtime.get("gear")!.code, boundlessBlackPatchRows(project.arm9)!.get("gear")!.code)).toBe(0);
    const oldRom = new NintendoDSRom(original, { fileData: "view" });
    const newRom = new NintendoDSRom(output, { fileData: "view" });
    expect(newRom.fntData).toEqual(oldRom.fntData);
    expect(newRom.files).toHaveLength(oldRom.files.length);
    expect(newRom.files.flatMap((bytes, id) => Buffer.compare(bytes, oldRom.files[id]) ? [id] : [])).toEqual([12, 165]);
    setBoundlessBlackPatch(reopened, "party", true);
    expect(await exportModifiedRom(reopened)).toBe(output);
  }, 30_000);

  it.skipIf(!baseRomPath)("installs either quick action on its own and adds the other after re-import", async () => {
    const original = new Uint8Array(await readFile(baseRomPath!));
    const originalRom = new NintendoDSRom(original, { fileData: "view" });
    const base = await loadProjectFromRomBytes(original, "Boundless Black.nds", { selectedNarcs: ["personal"] });
    expect([...boundlessBlackPatchRows(base.arm9)!.keys()]).toEqual([]);

    setBoundlessBlackPatch(base, "gear", true);
    const gearOnly = await exportModifiedRom(base);
    const gearProject = await loadProjectFromRomBytes(gearOnly, "C-Gear.nds", { selectedNarcs: ["personal"] });
    expect([...boundlessBlackPatchRows(gearProject.arm9)!.keys()]).toEqual(["gear"]);
    setBoundlessBlackPatch(base, "gear", false);
    expect(await exportModifiedRom(base)).toBe(original);

    setBoundlessBlackPatch(base, "party", true);
    const hp = getPokemonSummaryRecord(base, 495).rawPersonal.base_hp + 1;
    updatePokemonField(base, 495, "personal", "base_hp", String(hp));
    const partyOnly = await exportModifiedRom(base);
    const partyRom = new NintendoDSRom(partyOnly, { fileData: "view" });
    const partyProject = await loadProjectFromRomBytes(partyOnly, "Party.nds", { selectedNarcs: ["personal"] });
    expect([...boundlessBlackPatchRows(partyProject.arm9)!.keys()]).toEqual(["party"]);
    expect(partyRom.filenames.idOf("party-tools/ui.narc")).toBe(originalRom.files.length);
    expect(partyRom.filenames.idOf("quick-actions/ui.narc")).toBeUndefined();
    expect(Buffer.compare(partyRom.files[36], originalRom.files[36])).toBe(0);

    setBoundlessBlackPatch(partyProject, "gear", true);
    const both = await exportModifiedRom(partyProject);
    const reopened = await loadProjectFromRomBytes(both, "Both.nds", { selectedNarcs: ["personal"] });
    expect([...boundlessBlackPatchRows(reopened.arm9)!.keys()].sort()).toEqual(["gear", "party"]);
    expect(getPokemonSummaryRecord(reopened, 495).rawPersonal.base_hp).toBe(hp);
    expect(await exportModifiedRom(reopened)).toBe(both);
    const combined = new NintendoDSRom(both, { fileData: "view" });
    const oldGraphics = new NARC(originalRom.getFileByName("a/2/8/7"));
    const newGraphics = new NARC(combined.getFileByName("a/2/8/7"));
    expect(newGraphics.files.flatMap((bytes, id) => Buffer.compare(bytes, oldGraphics.files[id]) ? [id] : [])).toEqual([16, 17]);
    expect(readU16(both, 0x92) * 0x80000).toBeGreaterThanOrEqual(readU32(both, 0x80));
  }, 60_000);

  it.skipIf(!romPath)("imports, exports byte-identically, and reopens data edits on the supported ROM", async () => {
    const source = new Uint8Array(await readFile(romPath!));
    const project = await loadProjectFromRomBytes(source, "Boundless Black.nds");
    expect(project.session.romProfile).toBe("boundlessBlack");
    expect(project.session.fairy).toBe(true);
    expect(project.narcs.type_chart?.rawFiles[0]).toHaveLength(324);
    expect(project.overlays[167]).toHaveLength(268096);
    expect(project.tms?.readable.tm_1).toBe("Hone Claws");
    expect(supportsDexAreas(project)).toBe(false);
    await expect(syncEncountersToDexHabitats(project)).rejects.toThrow(/unavailable for Boundless Black/);
    expect(getPokemonSummaryRecord(project, 809).gen).toBe(6);
    expect(getPokemonSummaryRecord(project, 1085).rawPersonal.ability_1).toBe(307);
    expect(getEncounterRecord(project, 27).raw.winter_grass_slot_8).toBe(1028);
    expect(getMartCount(project)).toBe(80);
    expect(() => updateMartField(project, 83, "item_0", "Heavy-Duty Boots")).toThrow(/custom inventory/);
    const rockruffEvolution = getPokemonRecord(project, 723).evolutions[1];
    expect(String(rockruffEvolution.target)).toContain("Lycanroc");
    expect(await exportModifiedRom(project)).toBe(source);
    expect(updatePokemonField(project, 723, "evolutions", "target_1", `#${rockruffEvolution.targetId}`).rawValue).toBe(4820);
    expect(await exportModifiedRom(project)).toBe(source);
    project.tms!.dirty = true;
    await expect(exportModifiedRom(project)).rejects.toThrow(/native or file-system changes/);
    project.tms!.dirty = false;

    const species = 1085;
    const tm = getPokemonTmCompatibility(project, species)[0];
    const tutor = getPokemonTutorCompatibility(project, species).find((group) => group.group === "humilau")!.slots[0];
    expect(tutor.moveName).toBe("Bind");
    updatePokemonTmCompatibility(project, species, tm.kind, tm.index, !tm.enabled);
    updatePokemonTutorCompatibility(project, species, tutor.field, tutor.index, !tutor.enabled);
    const headerId = 617;
    const musicId = project.headers!.rows[headerId].music_spring_id === 1000 ? 1001 : 1000;
    const expectedHeaders = project.narcs.headers!.rawFiles[0].slice();
    writeU16(expectedHeaders, (headerId - 1) * 48 + 12, musicId);
    updateHeaderField(project, headerId, "music_spring_id", String(musicId));
    const expectedGrotto = project.narcs.grottos!.rawFiles[0].slice();
    writeU16(expectedGrotto, 156, 814);
    updateGrottoField(project, 0, "normal_superrare_item_0", "Heavy-Duty Boots");
    const dialogueTrainer = 20;
    const dialogue = getTrainerTextLines(project, dialogueTrainer);
    const line = dialogue.find((value) => value.exists)!;
    const unused = dialogue.find((value) => !value.exists)!;
    expect(() => updateTrainerText(project, dialogueTrainer, line.typeId, "")).toThrow(/existing trainer dialogue/);
    expect(() => updateTrainerText(project, dialogueTrainer, unused.typeId, "New line")).toThrow(/existing trainer dialogue/);
    const editedLine = `${line.value} A test line.`;
    updateTrainerText(project, dialogueTrainer, line.typeId, editedLine);

    const originalHp = getPokemonSummaryRecord(project, species).rawPersonal.base_hp;
    updatePokemonField(project, species, "personal", "base_hp", String(originalHp + 1));
    updatePokemonField(project, species, "personal", "ability_2", "Quark Drive");
    updateMoveField(project, 584, "power", "41");
    const price = getItemRecord(project, 814).raw.market_value + 1;
    updateItemField(project, 814, "market_value", String(price));
    const classId = 444;
    updateTrainerField(project, 834, "class", `Double Team (${classId})`);
    updateTrainerPokemonField(project, 1, 0, "species_id_0", "Pecharunt");
    const levelField = "winter_grass_slot_8_max_level";
    const maxLevel = getEncounterRecord(project, 27).raw[levelField] + 1;
    updateEncounterField(project, 27, levelField, String(maxLevel));
    updateMartField(project, 0, "item_0", "Heavy-Duty Boots");
    const bank = getTextBank(project, "story_texts", 9);
    const entry = bank.findIndex((value) => value[1].length > 0);
    const text = `${bank[entry][1]} A longer test message exercises archive growth.`;
    updateTextEntry(project, "story_texts", 9, entry, text);
    const exported = await exportModifiedRom(project);
    const original = new NintendoDSRom(source, { fileData: "view" });
    const edited = new NintendoDSRom(exported, { fileData: "view" });
    expect(exported).toHaveLength(source.length);
    expect(readU16(exported, 0x92) * 0x80000).toBeGreaterThanOrEqual(readU32(exported, 0x80));
    expect(readU32(exported, 0x20)).toBe(readU32(source, 0x20));
    expect(edited.arm9).toEqual(original.arm9);
    expect(edited.arm7).toEqual(original.arm7);
    expect(edited.arm9OverlayTable).toEqual(original.arm9OverlayTable);
    expect(edited.fntData).toEqual(original.fntData);
    const allowed = new Set(["personal", "moves", "items", "encounters", "trdata", "trpok", "marts", "mart_counts", "story_texts", "message_texts", "headers", "grottos"]
      .map((name) => Object.values(project.narcs).find((store) => store.name === name)!.fileId));
    const changed = edited.files.flatMap((file, id) => Buffer.compare(file, original.files[id]) ? [id] : []);
    expect(changed.every((id) => allowed.has(id))).toBe(true);
    const reopened = await loadProjectFromRomBytes(exported, "Edited.nds");
    expect(getPokemonTmCompatibility(reopened, species)[0].enabled).toBe(!tm.enabled);
    expect(getPokemonTutorCompatibility(reopened, species).find((group) => group.group === "humilau")!.slots[0].enabled).toBe(!tutor.enabled);
    expect(reopened.narcs.headers!.rawFiles[0]).toEqual(expectedHeaders);
    expect(reopened.headers!.rows[headerId].music_spring_id).toBe(musicId);
    expect(reopened.narcs.grottos!.rawFiles[0]).toEqual(expectedGrotto);
    expect(getGrottoRecord(reopened, 0).raw.normal_superrare_item_0).toBe(814);
    expect(getTrainerTextLines(reopened, dialogueTrainer).find((value) => value.typeId === line.typeId)?.value).toBe(editedLine);
    expect(getPokemonSummaryRecord(reopened, species).rawPersonal).toMatchObject({ ability_1: 307, ability_2: 282, base_hp: originalHp + 1 });
    expect(getMoveRecord(reopened, 584).raw.power).toBe(41);
    expect(getItemRecord(reopened, 814).raw.market_value).toBe(price);
    expect(getTrainerRecord(reopened, 834).raw.class).toBe(classId);
    expect(getTrainerRecord(reopened, 1).party[0].speciesId).toBe(species);
    expect(getEncounterRecord(reopened, 27).raw).toMatchObject({ winter_grass_slot_8: 1028, [levelField]: maxLevel });
    expect(getMartRecord(reopened, 0).raw.item_0).toBe(814);
    expect(reopened.narcs.marts!.rawFiles[83]).toEqual(project.narcs.marts!.rawFiles[83]);
    expect(getTextBank(reopened, "story_texts", 9)[entry][1]).toBe(text);
  }, 30_000);
});
