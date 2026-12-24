import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { equalBytes } from "../nds/binary";
import { appendBw2ScriptText, bw2ScriptTextBanks, bw2ScriptMessageReference, bw2ScriptTextEntries, deleteLastBw2ScriptText, updateBw2ScriptText, bw2ScriptDisplayText, bw2ScriptWordLimits } from "../pokeweb/bw2ScriptTextModel";
import { buildBw2ScriptSourceContext } from "../pokeweb/bw2ScriptContextModel";
import { decodeGen5TextBank, encodeGen5TextBank, type Gen5TextEntry } from "../pokeweb/text";
import type { ProjectState } from "../pokeweb/projectStore";
import type { HeaderRow } from "../pokeweb/headerModel";
import { exportModifiedRom } from "../pokeweb/exportRom";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { romFixtureExists } from "./romFixtures";

function fixture(): ProjectState {
  const bank: Gen5TextEntry[] = [["0_0A", "Hello\\nVAR(256, 1)!\\r", 0], ["0_1c", "Short text", 0], ["1_0", "Alternate", 0], ["1_1", "Second block", 0]];
  return {
    session: { baseRom: "BW2", baseVersion: "W2", romName: "test", fairy: false, fileIds: {}, blacklist: [] },
    romInfo: { idCode: "IRDO", title: "test", fileName: "test.nds", size: 1 },
    arm9: new Uint8Array(), overlays: {}, formats: {}, trpokInfo: [], texts: { banks: {} },
    headers: { count: 3, rows: { 1: { index: 0, location_name: "Aspertia", script_id: 854, level_script_id: 855, text_bank_id: 0 } as HeaderRow, 2: { index: 1, location_name: "Other map", script_id: 854, text_bank_id: 1 } as HeaderRow, 3: { index: 2, location_name: "Shared bank", script_id: 100, level_script_id: 854, text_bank_id: 0 } as HeaderRow } },
    narcs: {
      story_texts: { name: "story_texts", sourcePath: "a/0/0/3", fileId: 0, fileCount: 2, rawFiles: [encodeGen5TextBank(bank), encodeGen5TextBank([["0_0", "Other bank", 0]])], records: new Map(), dirty: new Set() },
      scripts: { name: "scripts", sourcePath: "a/0/5/6", fileId: 1, fileCount: 1, rawFiles: [new Uint8Array([1, 2, 3])], records: new Map(), dirty: new Set() },
    },
  };
}

describe("BW2 script-linked dialogue", () => {
  it("groups all current map-header banks, including auxiliary assignments, and reflects header edits", () => {
    const project = fixture();
    expect(bw2ScriptTextBanks(project, 854)).toEqual([{ bankId: 0, maps: [{ zoneId: 0, name: "Aspertia" }, { zoneId: 2, name: "Shared bank" }] }, { bankId: 1, maps: [{ zoneId: 1, name: "Other map" }] }]);
    expect(bw2ScriptTextBanks(project, 855)).toHaveLength(1);
    project.headers!.rows[2].text_bank_id = 0;
    expect(bw2ScriptTextBanks(project, 854)).toHaveLength(1);
    expect(bw2ScriptTextBanks(project, 999)).toEqual([]);
  });
  it("resolves the exact message operands, constant aliases, numeric opcode aliases, and multiline arguments", () => {
    const source = "BANK = 0x0400\nMESSAGE = 17\nscript :main, entry: 1 do\nmsg_actor_ex(BANK,\nMESSAGE, 0xfe, 0, 0)\ncmd_003d 169, 3, 0, 0\nend";
    const context = buildBw2ScriptSourceContext(source);
    expect(bw2ScriptMessageReference(context.callAt(4), context.constantBindings)).toEqual({ entryId: 17, bankId: undefined, defaultBank: true });
    expect(bw2ScriptMessageReference(context.callAt(5), context.constantBindings)).toEqual({ entryId: 17, bankId: undefined, defaultBank: true });
    expect(bw2ScriptMessageReference(context.callAt(6), context.constantBindings)).toEqual({ entryId: 3, bankId: 169, defaultBank: false });
    expect(bw2ScriptMessageReference(context.callAt(7), context.constantBindings)).toBeUndefined();
  });
  it("resolves announce and CURRENT_TEXT_BANK in the linked Texts panel", () => {
    const source = "script :main, entry: 1 do\nannounce 2\nmessage_actor CURRENT_TEXT_BANK, 3, 0, 0\nend";
    const context = buildBw2ScriptSourceContext(source);
    for (const line of [2, 3]) {
      expect(bw2ScriptMessageReference(context.callAt(line), context.constantBindings))
        .toEqual({ entryId: line, defaultBank: true, bankId: undefined });
    }
  });
  it("does not confuse runtime work IDs or helpers with static text references", () => {
    const context = buildBw2ScriptSourceContext("work :message, 0x8000\nscript :main, entry: 1 do\nmsg_actor_ex 0x400, message, 0xfe, 0, 0\nmsg_actor_ex 0x4000, 1, 0xfe, 0, 0\nend");
    for (const line of [3, 4]) expect(bw2ScriptMessageReference(context.callAt(line), context.constantBindings)?.reason).toContain("runtime");
    expect(bw2ScriptMessageReference({ kind: "call", name: "msg_actor_ex", args: [], helperOnly: true, line: 1, column: 1 }, new Map())).toBeUndefined();
  });
  it("resolves say and sign macro text by parameter identity across reordered keywords and multiline calls", () => {
    const context = buildBw2ScriptSourceContext("MESSAGE = 17\nscript :main, entry: 1 do\nword_set_rival_name 1\ntalk(message: MESSAGE)\nread_sign(\nstyle: :road,\nmessage: MESSAGE,\n)\nfinish_interaction\ngive_item item: 465, quantity: 1\nmsg_place_sign 17, 1\nend");
    for (const line of [4, 5, 6, 7, 11]) {
      expect(bw2ScriptMessageReference(context.callAt(line), context.constantBindings)).toEqual({ entryId: 17, bankId: undefined, defaultBank: true });
      expect(bw2ScriptWordLimits(fixture(), context.callsBefore(line), context.constantBindings)[1]).toEqual({ length: 7, label: "rival name" });
    }
    for (const line of [9, 10]) expect(bw2ScriptMessageReference(context.callAt(line), context.constantBindings)).toBeUndefined();
    expect(context.callAt(6)?.args.map((arg) => arg.kind === "number" ? arg.value : arg.kind === "text" ? arg.text : arg.name)).toEqual(["MESSAGE", "road"]);
  });
  it.each(["say_cry 498, 17", "say_and_close_all 17", "say_and_close 17, actor: 2",
    "say_no_wait 17, actor: 2", "show_info 17", "msg_info 17, 2"])("links %s to its text", source => {
    const context = buildBw2ScriptSourceContext("script :main, entry: 1 do\n" + source + "\nend");
    expect(bw2ScriptMessageReference(context.callAt(2), context.constantBindings)).toMatchObject({ defaultBank: true, entryId: 17 });
  });
  it("previews each one-time gift message by cursor position, including reordered keywords", () => {
    const line = "  repeat_msg: 7, before_msg: 2, after_msg: AFTER";
    const context = buildBw2ScriptSourceContext("AFTER = 4\nscript :main, entry: 1 do\ngive_item_once 17, 1, flag: 343,\n" + line + "\nend");
    for (const [word, entryId] of [["7", 7], ["2", 2], ["AFTER", 4]] as const) {
      const cursor = { line: 4, column: line.indexOf(word) + 1 };
      expect(bw2ScriptMessageReference(context.callAt(4), context.constantBindings, undefined, cursor)).toMatchObject({ defaultBank: true, entryId });
    }
  });
  it("links dialogue from say with an explicit speaker to the same story text bank", () => {
    const context = buildBw2ScriptSourceContext("script :main, entry: 1 do\nsay 2, actor: 3\nsay actor: 3, message: 4\nend");
    expect(bw2ScriptMessageReference(context.callAt(2), context.constantBindings)).toMatchObject({ defaultBank: true, entryId: 2 });
    expect(bw2ScriptMessageReference(context.callAt(3), context.constantBindings)).toMatchObject({ defaultBank: true, entryId: 4 });
  });
  it("does not guess dynamic macro messages and retains complete macro navigation during unrelated invalid edits", () => {
    const context = buildBw2ScriptSourceContext("work :message, 0x8000\nscript :main, entry: 1 do\ntalk message: message\nread_sign style: :town, message: message\nend");
    for (const line of [3, 4]) expect(bw2ScriptMessageReference(context.callAt(line), context.constantBindings)?.reason).toContain("runtime");
    const draft = buildBw2ScriptSourceContext("MESSAGE = 17\nscript :main, entry: 1 do\ntalk message: MESSAGE\nread_sign style: :road, message: 17\nread_sign message: 17\nunknown(\n");
    for (const line of [3, 4]) expect(bw2ScriptMessageReference(draft.callAt(line), draft.constantBindings)?.entryId).toBe(17);
    expect(draft.callAt(5)).toBeUndefined();
    expect(draft.callAt(6)).toBeUndefined();
  });
  it("keeps valid message navigation during unrelated incomplete edits and clears incomplete operands", () => {
    const context = buildBw2ScriptSourceContext("script :main, entry: 1 do\nmsg_actor_ex 0x400, 17, 0xfe, 0, 0\nunknown(\n");
    expect(bw2ScriptMessageReference(context.callAt(2), context.constantBindings)?.entryId).toBe(17);
    expect(context.callAt(3)).toBeUndefined();
  });
  it("edits one entry atomically through the shared text store, preserving other entries, metadata, banks and script bytes", () => {
    const project = fixture(), other = project.narcs.story_texts!.rawFiles[1], script = project.narcs.scripts!.rawFiles[0];
    const entries = bw2ScriptTextEntries(project, 0);
    const before = entries[0].value[1], originalOthers = entries.slice(1).map(({ value }) => value.slice(0, 2));
    updateBw2ScriptText(project, 0, "0_0A", before, "Hi\\nVAR(256, 1)!\\r");
    expect(bw2ScriptTextEntries(project, 0)[0].value[1]).toBe("Hi\\nVAR(256, 1)!\\r");
    const decoded = decodeGen5TextBank(project.narcs.story_texts!.rawFiles[0]);
    expect(decoded[0].slice(0, 2)).toEqual(["0_0A", "Hi\\nVAR(256, 1)!\\r"]);
    expect(decoded.slice(1).map((entry) => entry.slice(0, 2))).toEqual(originalOthers);
    expect(project.narcs.story_texts!.rawFiles[1]).toBe(other);
    expect(project.narcs.scripts!.rawFiles[0]).toBe(script);
    expect([...project.narcs.story_texts!.dirty]).toEqual([0]);
    expect(project.narcs.scripts!.dirty.size).toBe(0);
    expect(() => updateBw2ScriptText(project, 0, "0_0A", before, "Stale overwrite")).toThrow(/Text changed/);
  });
  it("does not mutate a bank on encoding failures, lossy compressed text, or unchanged saves", () => {
    const project = fixture(), bytes = project.narcs.story_texts!.rawFiles[0];
    const before = bw2ScriptTextEntries(project, 0)[0].value[1];
    expect(() => updateBw2ScriptText(project, 0, "0_0A", before, "VAR(")).toThrow(/Unclosed/);
    const compressed = bw2ScriptTextEntries(project, 0)[1].value;
    expect(() => updateBw2ScriptText(project, 0, compressed[0], compressed[1], "漢字")).toThrow(/Cannot compress/);
    expect(() => updateBw2ScriptText(project, 0, "0_0A", before, "VAR(256, 65536)")).toThrow(/without changing/);
    updateBw2ScriptText(project, 0, "0_0A", before, before);
    expect(project.narcs.story_texts!.rawFiles[0]).toBe(bytes);
    expect(bw2ScriptTextEntries(project, 0)[0].value[1]).toBe(before);
    expect(project.narcs.story_texts!.dirty.size).toBe(0);
    expect(() => bw2ScriptTextEntries(project, 99)).toThrow(/not loaded/);
  });
  it("appends the same ID to every block and deletes only the last message without changing other text", () => {
    const project = fixture(), store = project.narcs.story_texts!, original = store.rawFiles[0].slice(), other = store.rawFiles[1];
    expect(appendBw2ScriptText(project, 0)).toBe(2);
    expect(bw2ScriptTextEntries(project, 0).filter(entry => entry.entry === 2).map(entry => entry.value.slice(0, 2)))
      .toEqual([["0_2", ""], ["1_2", ""]]);
    updateBw2ScriptText(project, 0, "1_2", "", "Block-specific dialogue");
    expect(() => deleteLastBw2ScriptText(project, 0, 1)).toThrow(/last message/);
    deleteLastBw2ScriptText(project, 0, 2);
    expect(store.rawFiles[0]).toEqual(original);
    expect(store.rawFiles[1]).toBe(other);
    expect(project.narcs.scripts!.dirty.size).toBe(0);
    expect(() => deleteLastBw2ScriptText(project, 1, 0)).toThrow(/at least one/);
  });
  it("starts an empty retail-shaped bank at message zero and rejects corrupt bank data", () => {
    const project = fixture(), store = project.narcs.story_texts!;
    store.rawFiles[0] = Uint8Array.of(1, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 16, 0, 0, 0, 4, 0, 0, 0);
    const corrupt = store.rawFiles[1] = Uint8Array.of(1, 0, 2, 0);
    expect(appendBw2ScriptText(project, 0)).toBe(0);
    expect(decodeGen5TextBank(store.rawFiles[0]).map(entry => entry.slice(0, 2))).toEqual([["0_0", ""]]);
    expect(() => appendBw2ScriptText(project, 1)).toThrow(/could not be decoded/);
    expect(store.rawFiles[1]).toBe(corrupt);
    expect([...store.dirty]).toEqual([0]);
  });
  it("renders line and page breaks while retaining runtime substitutions", () => {
    expect(bw2ScriptDisplayText("VAR(256, 1): Hi\\nthere\\r\\nBye\\f")).toBe("VAR(256, 1): Hi\nthere\n\nBye\n\n");
  });
  it("infers conservative variable limits from preceding writers in the focused routine and excludes later writes", () => {
    const source = "script :main, entry: 1 do\nword_set_rival_name 1\nword_set_party_poke_name 2, 0\nmsg_actor_ex 0x400, 17, 0xfe, 0, 0\nword_set_item_name 1, 0\nend";
    const context = buildBw2ScriptSourceContext(source);
    expect(bw2ScriptWordLimits(fixture(), context.callsBefore(4), context.constantBindings)).toEqual({ 1: { length: 7, label: "rival name" }, 2: { length: 10, label: "Pokémon nickname" } });
    expect(bw2ScriptWordLimits(fixture(), context.callsBefore(6), context.constantBindings)[1].length).toBe(20);
  });
});

for (const name of ["cleanblack2.nds", "cleanwhite2.nds"]) {
  const path = new URL(`../../../${name}`, import.meta.url);
  it.skipIf(!romFixtureExists(path))(`round-trips an appended script message in ${name}`, async () => {
    const load = (bytes: Uint8Array) => loadProjectFromRomBytes(bytes, name, { selectedNarcs: ["headers", "scripts", "story_texts"] });
    const fileId = 854;
    const project = await load(readFileSync(path));
    const bank = bw2ScriptTextBanks(project, fileId).find(({ bankId }) => bw2ScriptTextEntries(project, bankId).length)!;
    expect(bank).toBeDefined();
    const script = Uint8Array.from(project.narcs.scripts!.rawFiles[fileId]);
    const text = "New dialogue for this script.\\nIt saves with the ROM.";
    const id = appendBw2ScriptText(project, bank.bankId);
    updateBw2ScriptText(project, bank.bankId, `0_${id}`, "", text);
    const reopened = await load(await exportModifiedRom(project, { forDsi: false }));
    const context = buildBw2ScriptSourceContext(`script :greet, entry: 1 do\ntalk message: ${id}\nend`);
    const reference = bw2ScriptMessageReference(context.callAt(2), context.constantBindings)!;
    expect(bw2ScriptTextEntries(reopened, bank.bankId).find(entry => entry.entry === reference.entryId && entry.block === 0)?.value[1]).toBe(text);
    expect(equalBytes(reopened.narcs.scripts!.rawFiles[fileId], script)).toBe(true);
    deleteLastBw2ScriptText(reopened, bank.bankId, id);
    const withoutMessage = await load(await exportModifiedRom(reopened, { forDsi: false }));
    expect(bw2ScriptTextEntries(withoutMessage, bank.bankId).some(entry => entry.entry === id)).toBe(false);
  }, 30_000);
}
