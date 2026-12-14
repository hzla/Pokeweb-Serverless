import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { deepStrictEqual } from "node:assert";
import { describe, expect, it, vi } from "vitest";
import { concatBytes, writeU32 } from "../nds/binary";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { embedHistoryFile, HISTORY_PATH, SAVED_HEADER } from "../nds/romHistoryFile";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { nuzlockeEncountersArchive, NUZLOCKE_ENCOUNTERS_ARCHIVE } from "../pokeweb/nuzlockeEncountersModel";
import { expandBundledPmcWorkHeap } from "../pokeweb/pmcHeapRuntime";
import { PMC_OVERLAY_ID_PATH, PMC_SYMBOL_PATH } from "../pokeweb/pmcModel";
import { compareRomChanges } from "../pokeweb/romChanges";
import { appendExternalRevision, exportWithHistory, finishRevision, fitHistory, historySize, importHistory,
  newRomHistory, prepareRevision, readRevision, readVersionChanges, stageRevision } from "../pokeweb/romHistory";
import { packChanges, unpackChanges } from "../pokeweb/revisionChanges";
import { isCommitShortcut } from "../ui/romHistoryView";
import { makePaddedRom } from "./fixtures/projectRom";
import { makeTwlRom, verifyAllDigests } from "./fixtures/dsiRom";

const rom = (bytes: Uint8Array) => new NintendoDSRom(bytes, { fileData: "view" });
const base = () => makePaddedRom("IREO");
const asset = (name: string) => new Uint8Array(readFileSync(new URL(`../assets/codeinjection/${name}`, import.meta.url)));
const attack = (bytes: Uint8Array, value: number) => {
  const copy = bytes.slice();
  const archive = new NARC(rom(copy).getFileByName("a/0/1/6"), { fileData: "view" });
  archive.files[1][1] = value;
  return copy;
};

describe("local commits", () => {
  it("handles the platform shortcut without catching ordinary copy, repeats or AltGr text", () => {
    const key = (props: Partial<KeyboardEvent>) => isCommitShortcut({
      code: "KeyC", key: "c", altKey: true, getModifierState: () => false, ...props,
    } as KeyboardEvent);
    try {
      vi.stubGlobal("navigator", { platform: "MacIntel" });
      expect(key({ metaKey: true, key: "ç" })).toBe(true);
      expect(key({ metaKey: true, altKey: false })).toBe(false);
      expect(key({ metaKey: true, repeat: true })).toBe(false);
      vi.stubGlobal("navigator", { platform: "Win32" });
      expect(key({ ctrlKey: true })).toBe(true);
      expect(key({ ctrlKey: true, getModifierState: () => true })).toBe(true);
      expect(key({ ctrlKey: true, getModifierState: () => true, key: "ć" })).toBe(false);
      expect(key({ ctrlKey: true, altKey: false })).toBe(false);
      expect(key({ ctrlKey: true, isComposing: true })).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });

  it("keeps a local snapshot across project reload and includes it in a later development ROM", async () => {
    const original = attack(base(), 45), committed = attack(original, 65), final = attack(original, 100);
    const local = await stageRevision(original, { ...newRomHistory(), enabled: false }, committed, "Local");
    const saved = structuredClone(local.history);
    expect(saved.enabled).toBe(false);
    deepStrictEqual(await readRevision(original, saved, 2), committed);
    const next = await stageRevision(original, saved, final);
    const opened = (await importHistory(rom(await exportWithHistory(final, next.history))))!;
    expect((await readVersionChanges(undefined, opened.history, 3))[0].text).toMatch(/65 to 100/);
    deepStrictEqual(await readRevision(opened.bytes, opened.history, 2), committed);
  });
});

describe("version change reports", () => {
  it("shows the final edit against the actual last export even after its parent expires", async () => {
    const original = attack(base(), 45), first = attack(original, 65);
    const second = attack(attack(first, 90), 100);
    const saved = (await stageRevision(original, newRomHistory(), first)).history;
    saved.revisions[0].pinned = true;
    const draft = await prepareRevision(original, saved, second);
    expect(draft.entries.map(e => e.text)).toEqual(["Pokemon 1 base attack changed from 65 to 100."]);
    const notes = "Rebalance\n<starter>";
    const { history } = await finishRevision(original, saved, second, draft, "Test", notes);
    const next = (await stageRevision(original, history, attack(attack(second, 77), 100))).history;
    expect(next.revisions[3].summary?.count).toBe(0);
    const pruned = await fitHistory(next, historySize(next) - 1);
    expect(pruned.revisions.map(v => v.id)).toEqual([1, 3, 4]);
    const opened = (await importHistory(rom(await exportWithHistory(second, pruned))))!;
    const item = opened.history.revisions[1];
    expect(item.description).toBe(notes);
    expect(item.summary).toMatchObject({ parentId: 2, count: 1, counts: { personal: 1 } });
    expect(await readVersionChanges(undefined, opened.history, 3)).toEqual(draft.entries);
    const restored = (await stageRevision(second, opened.history, original, "Restored #1", true)).history;
    expect((await readVersionChanges(undefined, restored, 5))[0].text).toMatch(/100 to 45/);
  });

  it("reads legacy history, reconstructing reports only across consecutive versions", async () => {
    const original = attack(base(), 45), edited = attack(original, 100);
    const { history } = await stageRevision(original, newRomHistory(), edited);
    const meta = new TextEncoder().encode(JSON.stringify({ budget: 64,
      revisions: history.revisions.map(({ summary, changes, delta, ...r }) => ({ ...r, length: delta?.size ?? 0 })) }));
    const header = new Uint8Array(40);
    header.set(new TextEncoder().encode("PWH1"));
    writeU32(header, 4, meta.length);
    const payload = concatBytes([edited.slice(0, SAVED_HEADER), meta, new Uint8Array(await history.revisions[0].delta!.arrayBuffer())]);
    header.set(createHash("sha256").update(payload).digest(), 8);
    const opened = (await importHistory(rom(embedHistoryFile(edited, concatBytes([header, payload])))))!;
    expect((await readVersionChanges(opened.bytes, opened.history, 2))[0].text).toMatch(/45 to 100/);
    opened.history.revisions.shift();
    await expect(readVersionChanges(opened.bytes, opened.history, 2)).rejects.toThrow(/unavailable/);
  });

  it("groups patch dependencies and companion DLLs, and detects updates and removals", () => {
    const original = base();
    const withPatches = (heap: 5 | 6, variant: string) => rom(original).save({ addedFiles: [
      { path: PMC_OVERLAY_ID_PATH, bytes: new TextEncoder().encode("344") },
      { path: PMC_SYMBOL_PATH, bytes: expandBundledPmcWorkHeap(asset("PMC_B2.rpm"), heap) },
      { path: "patches/TypeIconsB2.dll", bytes: asset(`TypeIcons${variant}B2.dll`) },
      ...["Core", "Field", "Battle", "Bag"].map(name => ({ path: `patches/PokewebItems${name}B2.dll`, bytes: asset(`PokewebItems${name}B2.dll`) })),
    ] });
    const first = withPatches(5, ""), last = withPatches(6, "Circular");
    const patchRows = (a: Uint8Array, b: Uint8Array) => compareRomChanges(a, b).filter(r => r.domain === "code_injection").map(r => r.text);
    expect(patchRows(original, first)).toEqual([expect.stringContaining("Installed PMC"), expect.stringContaining("Installed Item Expansion"), expect.stringContaining("Installed Type Icons")]);
    expect(patchRows(first, last)).toEqual([expect.stringContaining("5 → 6 KiB"), expect.stringContaining("Updated Type Icons")]);
    expect(patchRows(last, original).every(line => line.startsWith("Removed"))).toBe(true);
    expect(patchRows(original, original)).toEqual([]);
  });

  it("identifies disabled features even when their DLL remains installed", () => {
    const withConfig = (enabled: boolean) => rom(base()).save({ addedFiles: [
      { path: "patches/NuzlockeStyleEncountersB2.dll", bytes: asset("NuzlockeStyleEncountersB2.dll") },
      { path: NUZLOCKE_ENCOUNTERS_ARCHIVE, bytes: nuzlockeEncountersArchive(enabled) },
    ] });
    expect(compareRomChanges(withConfig(true), withConfig(false)).map(r => r.text)).toContain("Disabled Nuzlocke Encounters.");
  });

  it("rejects untrusted report lengths and never exposes executable actions", async () => {
    const untrusted = { domain: "personal", text: "<em>test</em>", key: "action" };
    const packed = packChanges(1, [untrusted]);
    expect(await unpackChanges(packed)).toEqual([{ domain: "personal", text: "<em>test</em>" }]);
    packed.summary.rawLength = 0x7fffffff;
    await expect(unpackChanges(packed)).rejects.toThrow();
  });
});

describe("external edits", () => {
  it("records a binary revision for an in-place edit, then compares further edits only to that import", async () => {
    const original = attack(base(), 45), first = attack(original, 60);
    const saved = (await stageRevision(original, newRomHistory(), first)).history;
    const external = attack(await exportWithHistory(first, saved), 82);
    const p = await loadProjectFromRomBytes(external, "edited.nds", { selectedNarcs: ["personal"] });
    const h = p.romHistory!, source = p.originalRomBytes!;
    expect(h.revisions[2].name).toBe("External edits");
    expect(await readVersionChanges(undefined, h, 3)).toEqual([expect.objectContaining({ domain: "file_system", text: expect.stringContaining("ROM binary") })]);
    expect(p.narcs.personal!.rawFiles[1][1]).toBe(82);
    const next = attack(source, 100);
    const exported = (await stageRevision(source, h, next)).history;
    const reopened = (await importHistory(rom(await exportWithHistory(next, exported))))!;
    expect((await readVersionChanges(undefined, reopened.history, 4))[0].text).toMatch(/82 to 100/);
    for (const [index, bytes] of [original, first, source, next].entries())
      deepStrictEqual(await readRevision(reopened.bytes, reopened.history, index + 1), bytes);
  });

  it("handles a rebuilt filesystem with larger script and map archives and files after history", async () => {
    const original = makeTwlRom("IREO");
    const paths = ["a/0/5/6", "a/0/0/8", "a/1/2/6", "a/0/1/2"];
    const first = rom(original).save({ addedFiles: paths.map(path => ({ path, bytes: new NARC().save() })) });
    const { history } = await stageRevision(original, newRomHistory(), first);
    const dev = await exportWithHistory(first, history);
    const archive = new NARC();
    archive.files = [new Uint8Array(8192).fill(71), Uint8Array.of(4, 5)];
    const image = rom(dev);
    const rebuilt = image.save({ files: new Map(paths.map(path => [image.fileId(path), archive.save()])),
      addedFiles: [{ path: "external/new.bin", bytes: Uint8Array.of(5) }] });
    await expect(importHistory(rom(rebuilt), async () => original)).rejects.toThrow(/integrity/);
    const result = (await importHistory(rom(rebuilt), async () => first))!;
    expect(result.history.revisions.at(-1)?.summary?.count).toBe(1);
    expect(rom(result.bytes).filenames.idOf(HISTORY_PATH)).toBeUndefined();
    for (const path of paths) deepStrictEqual(rom(result.bytes).getFileByName(path), archive.save());
    expect(rom(result.bytes).fileId("external/new.bin")).toBe(rom(rebuilt).fileId("external/new.bin"));
    verifyAllDigests(result.bytes);
    deepStrictEqual(await readRevision(result.bytes, result.history, 2), first);
    const again = await exportWithHistory(result.bytes, result.history);
    deepStrictEqual((await importHistory(rom(again)))!.bytes, result.bytes);
    const fresh = (await importHistory(rom(rebuilt), async () => "fresh"))!;
    expect(fresh.history.revisions).toHaveLength(0);
  });

  it("refreshes DSi integrity and rejects unverified history after broad edits", async () => {
    const first = makeTwlRom("IREO");
    const history = (await stageRevision(first, newRomHistory(), first)).history;
    const dev = await exportWithHistory(first, history);
    dev[0x5600] ^= 1;
    const result = (await importHistory(rom(dev), async (_, recovered) => recovered!))!;
    verifyAllDigests(result.bytes);
    deepStrictEqual(await readRevision(result.bytes, result.history, 2), first);
    expect(result.bytes[0x5600]).toBe(dev[0x5600]);
    dev[0x5600 + Math.ceil(first.length / 256) * 4 * 16] ^= 1;
    await expect(importHistory(rom(dev), async (_, recovered) => {
      expect(recovered).toBeUndefined();
      return dev;
    })).rejects.toThrow(/integrity/);
  });

  it("links a history-free edit explicitly, retaining browser pins and rejecting mismatched games", async () => {
    const original = base(), first = attack(original, 88);
    const history = (await stageRevision(original, newRomHistory(), first)).history;
    history.revisions[1].pinned = true;
    const next = attack(first, 11);
    const result = await appendExternalRevision(original, history, next);
    expect(result.history.revisions[1].pinned).toBe(true);
    expect(result.history.revisions[2].summary?.count).toBe(1);
    deepStrictEqual(await readRevision(next, result.history, 2), first);
    await expect(appendExternalRevision(original, history, makePaddedRom("IRDO"))).rejects.toThrow(/mix games/);
  });
});
