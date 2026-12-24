import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { deepStrictEqual } from "node:assert";
import { describe, expect, it, vi } from "vitest";
import { concatBytes, writeU16, writeU32 } from "../nds/binary";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { embedHistoryFile, HISTORY_PATH, SAVED_HEADER } from "../nds/romHistoryFile";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { compileBw2Script } from "../pokeweb/bw2ScriptCompiler";
import { packGameFreakContainer } from "../pokeweb/map3dModel";
import { nuzlockeEncountersArchive, NUZLOCKE_ENCOUNTERS_ARCHIVE } from "../pokeweb/nuzlockeEncountersModel";
import { expandBundledPmcWorkHeap } from "../pokeweb/pmcHeapRuntime";
import { PMC_OVERLAY_ID_PATH, PMC_SYMBOL_PATH } from "../pokeweb/pmcModel";
import { compareExternalResources, compareRomChanges } from "../pokeweb/romChanges";
import { appendExternalRevision, exportWithHistory, finishRevision, fitHistory, historySize, importHistory,
  newRomHistory, prepareRevision, readRevision, readVersionChanges, stageRevision } from "../pokeweb/romHistory";
import { packChanges, unpackChanges } from "../pokeweb/revisionChanges";
import { packScriptSource, unpackScriptSource } from "../pokeweb/scriptSources";
import { isCommitShortcut, renderRevisionRow, revisionText } from "../ui/romHistoryView";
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

describe("external field resources", () => {
  const archive = (...files: Uint8Array[]) => {
    const narc = new NARC();
    narc.files = files;
    return narc.save();
  };
  const build = (resources: Record<string, Uint8Array>, game = "IREO") => {
    const header = new Uint8Array(0x4000);
    header.set(new TextEncoder().encode(game), 12);
    const image = rom(header);
    image.arm9 = new Uint8Array(64);
    return image.save({ addedFiles: Object.entries(resources).sort(([a], [b]) => a.localeCompare(b)).map(([path, bytes]) => ({ path, bytes })) });
  };

  it("compares zero-based headers, packed flags, matrix cells and area assignments across a repack", async () => {
    const world = (edited: boolean) => {
      const headers = new Uint8Array(96);
      const matrix = new Uint8Array(24);
      writeU32(matrix, 0, 1); writeU16(matrix, 4, 2); writeU16(matrix, 6, 1);
      writeU32(matrix, 12, 0xffffffff);
      const areas = new Uint8Array(10);
      if (edited) {
        writeU16(headers, 48 + 6, 474);
        writeU16(headers, 48 + 20, 0x2005);
        writeU16(headers, 48 + 28, (7 << 9) | 3);
        writeU16(headers, 48 + 30, 1 << 10);
        writeU32(matrix, 12, 85); writeU32(matrix, 20, 1);
        writeU16(areas, 2, 28);
      }
      return build({ "a/0/1/2": archive(headers), "a/0/0/9": archive(matrix), "a/0/1/3": areas });
    };
    const before = world(false), after = world(true);
    const { history } = await appendExternalRevision(before, newRomHistory(), after);
    const reopened = (await importHistory(rom(await exportWithHistory(after, history))))!;
    const changes = await readVersionChanges(undefined, reopened.history, 2);
    const text = revisionText(reopened.history.revisions[1], changes);
    for (const expected of ["Header 1 Script ID changed from 0 to 474", "Header 1 Bicycle Allowed changed from 0 to 1",
      "Header 1 Weather ID changed from 0 to 3", "Header 1 Camera ID changed from 0 to 7", "Encounter Data ID changed from 0 to 5",
      "Funfest pattern changed from 0 to 1", "Matrix file 0 cell (1, 0) map changed from empty to 85",
      "cell (1, 0) header changed from 0 to 1", "Map area 0 texture set changed from 0 to 28"]) expect(text).toContain(expected);
    expect(compareRomChanges(before, after)).toEqual(changes.filter(e => e.domain !== "file_system"));
    deepStrictEqual(await readRevision(reopened.bytes, reopened.history, 1), before);
    const repacked = rom(before).save({ addedFiles: [{ path: "other.bin", bytes: new Uint8Array(123) }] });
    expect(compareExternalResources(before, repacked)).toEqual([]);
  });

  it.each(["IREO", "IRBO"])("matches NPCs by ID and separates warps, triggers and furniture in %s", game => {
    const world = (edited: boolean) => {
      const header = Uint8Array.of(0, 0, 0, 0, 1, edited ? 2 : 1, 1, 1);
      const furniture = new Uint8Array(20), npc = new Uint8Array(36), warp = new Uint8Array(20), trigger = new Uint8Array(22);
      writeU16(npc, 0, 17);
      const extra = new Uint8Array(edited ? 36 : 0);
      if (edited) {
        writeU16(furniture, 0, 9);
        writeU16(extra, 0, 42); writeU16(extra, 2, 81);
        writeU16(npc, 10, 47); writeU16(npc, 28, 10);
        writeU16(warp, 0, 300); writeU16(warp, 2, 5);
        writeU16(trigger, 4, 0x4080);
      }
      const data = concatBytes([header, furniture, extra, npc, warp, trigger, new Uint8Array(4)]);
      writeU32(data, 0, data.length - 8);
      return build({ [game === "IRBO" ? "a/1/2/5" : "a/1/2/6"]: archive(data) }, game);
    };
    const changes = compareExternalResources(world(false), world(true));
    expect(changes.map(row => row.text)).toEqual([
      "Overworld file 0 furniture 0 script changed from 0 to 9.",
      "Overworld file 0 NPC 17 script changed from 0 to 47.",
      "Overworld file 0 NPC 17 X changed from 0 to 10.",
      "Overworld file 0 NPC 42 added (sprite 81, script 0).",
      "Overworld file 0 warp 0 destination zone changed from 0 to 300.",
      "Overworld file 0 warp 0 destination warp changed from 0 to 5.",
      "Overworld file 0 trigger 0 variable changed from 0 to 16512.",
    ]);
  });

  it("reports map layers and buildings, bounds bulk edits and isolates malformed resources", () => {
    const world = (edited: boolean) => {
      const layer = new Uint8Array(8196);
      writeU16(layer, 0, 32); writeU16(layer, 2, 32);
      const second = layer.slice(), placements = new Uint8Array(20);
      writeU32(placements, 0, 1);
      if (edited) {
        for (let i = 0; i < 200; i++) writeU16(layer, 10 + i * 8, 1);
        writeU16(second, 10 + 33 * 8, 2);
        writeU32(placements, 4, 4096);
        placements[19] = 3;
      }
      const model = Uint8Array.of(66, 77, 68, 48, Number(edited));
      const map = packGameFreakContainer("GC", [model, layer, second, placements]);
      return build({ "a/0/0/8": archive(map, Uint8Array.of(Number(edited))),
        "a/1/2/6": archive(new Uint8Array(edited ? 2 : 1)), "a/0/5/6": Uint8Array.of(Number(edited)) });
    };
    const rows = compareExternalResources(world(false), world(true)).map(row => row.text);
    expect(rows).toContain("Map file 0 3D model changed.");
    expect(rows).toContain("Map file 0 terrain layer 1 changed on 200 tiles.");
    expect(rows).toContain("Map file 0 terrain layer 2 tile (1, 1) flags changed from none to Water.");
    expect(rows).toContain("Map file 0 building 0 position changed from (0, 0, 0) to (1, 0, 0).");
    expect(rows).toContain("Map file 0 building 0 model ID changed from 0 to 3.");
    expect(rows).toContain("Map file 1 changed.");
    expect(rows).toContain("Overworld file 0 changed.");
  });
});

describe("external edits", () => {
  const script = (body: string, rest = "") => compileBw2Script(
    `preserve_layout\nscript :start, entry: 1 do\n${body}\nhalt\nend\n${rest}`
  ).bytes;
  const withScripts = (files: Uint8Array[], bw1 = false) => {
    const archive = new NARC();
    archive.files = files;
    return rom(makePaddedRom(bw1 ? "IRBO" : "IREO")).save({
      addedFiles: [{ path: bw1 ? "a/0/5/7" : "a/0/5/6", bytes: archive.save() }],
    });
  };

  it("keeps entry and command details through export, TXT download and rollback", async () => {
    const fixed = script("sleep 12");
    const member = (flag: number) => script("lock\nunlock", `script :second, entry: 2 do\nset_flag ${flag}\nhalt\nend`);
    const first = withScripts([fixed, member(20)]), changed = withScripts([fixed, member(30)]);
    const { history } = await appendExternalRevision(first, newRomHistory(), changed);
    const opened = (await importHistory(rom(await exportWithHistory(changed, history))))!;
    const changes = await readVersionChanges(undefined, opened.history, 2);
    expect(changes.filter(e => e.domain === "scripts")).toEqual([{
      domain: "scripts", subject: "Script file 1", text: "Script file 1, entry 2, command 1 changed from set_flag(20) to set_flag(30).",
    }]);
    expect(revisionText(opened.history.revisions[1], changes)).toContain(changes[0].text);
    expect(compareRomChanges(first, changed).filter(e => e.domain === "scripts")).toEqual([changes[0]]);
    deepStrictEqual(await readRevision(opened.bytes, opened.history, 1), first);
  });

  it("aligns insertions and ignores relocated calls and unchanged later entries", async () => {
    const rest = "script :second, entry: 2 do\nset_flag 8\nhalt\nend\ndef tick\nsleep 4\nvm_return\nend";
    const a = withScripts([script("call :tick\nlock\nunlock", rest)]);
    const b = withScripts([script("call :tick\nsleep 9\nlock\nunlock", rest)]);
    const changes = async (from: Uint8Array, to: Uint8Array) =>
      (await prepareRevision(from, newRomHistory(), to, "external")).entries.filter(e => e.domain === "scripts").map(e => e.text);
    expect(await changes(a, b)).toEqual(["Script file 0, entry 1, command 2 added sleep(9)."]);
    expect(await changes(b, a)).toEqual(["Script file 0, entry 1, command 2 removed sleep(9)."]);
    const c = withScripts([script("call :tick\nlock\nunlock", rest.replace("sleep 4", "sleep 5"))]);
    expect(await changes(a, c)).toEqual([expect.stringMatching(/helper at 0x[0-9a-f]+, command 1 changed from sleep\(4\) to sleep\(5\)/)]);
  });

  it("keeps file-level fallbacks independent for unsupported scripts, BW1 and removed members", async () => {
    const from = [Uint8Array.of(1), script("sleep 1"), script("lock")];
    const to = [Uint8Array.of(2), script("sleep 2")];
    for (const bw1 of [true, false]) {
      const draft = await prepareRevision(withScripts(from, bw1), newRomHistory(), withScripts(to, bw1), "external");
      expect(draft.entries.filter(e => e.domain === "scripts").map(e => e.text)).toEqual([
        "Script file 0 changed.",
        bw1 ? "Script file 1 changed." : "Script file 1, entry 1, command 1 changed from sleep(1) to sleep(2).",
        "Script file 2 removed.",
      ]);
    }
  });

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
    expect(result.history.revisions.at(-1)?.summary?.counts).toEqual({ scripts: 2, headers: 2, maps: 2, overworlds: 2, file_system: 1 });
    expect((await readVersionChanges(undefined, result.history, 3)).filter(e => e.domain === "scripts").map(e => e.text))
      .toEqual(["Script file 0 added.", "Script file 1 added."]);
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

  it("keeps reports from an unrecoverable export and starts a restorable chain with the edited game", async () => {
    const original = attack(base(), 45), first = attack(original, 60);
    const saved = (await stageRevision(original, newRomHistory(), first, "Before", false, { 5: packScriptSource("# note") })).history;
    saved.revisions[1].description = "Original notes";
    saved.revisions[1].pinned = true;
    const entries = await readVersionChanges(undefined, saved, 2);
    const dev = await exportWithHistory(first, saved);
    const rebuilt = rom(attack(dev, 82)).save({ addedFiles: [{ path: "external/outside.bin", bytes: Uint8Array.of(5) }] });
    const project = await loadProjectFromRomBytes(rebuilt, "edited.nds", { selectedNarcs: ["personal"],
      resolveExternal: async (head, recovered) => {
        expect(head.id).toBe(2);
        expect(recovered).toBeUndefined();
        return "changelog";
      } });
    const h = structuredClone(project.romHistory!), source = project.originalRomBytes!;
    expect(project.narcs.personal!.rawFiles[1][1]).toBe(82);
    expect(h.revisions.map(r => [r.id, !!r.changelogOnly])).toEqual([[1, true], [2, true], [3, false]]);
    expect(h.revisions.every(r => !r.delta)).toBe(true);
    expect(h.revisions[2].name).toBe("External edits");
    expect((await readVersionChanges(undefined, h, 3))[0].text).toContain("original version #2");
    deepStrictEqual(await readRevision(source, h, 3), source);
    const portable = await exportWithHistory(source, h);
    const opened = (await importHistory(rom(portable)))!;
    expect(opened.history.revisions[1]).toMatchObject({ name: "Before", description: "Original notes", pinned: true });
    expect(unpackScriptSource(opened.history.revisions[2].scriptSources![5])).toBe("# note");
    expect(await readVersionChanges(undefined, opened.history, 2)).toEqual(entries);
    const [baseline, archived, latest] = opened.history.revisions;
    const row = renderRevisionRow(archived, baseline);
    expect(row).toContain("Changelog only");
    expect(row).toContain("View changes");
    expect(row).toContain("Download TXT");
    expect(row).toContain('data-version-action="download" disabled');
    expect(row).toContain('data-version-action="restore" disabled');
    expect(renderRevisionRow(latest, archived)).not.toContain("disabled");
    expect(renderRevisionRow({ ...archived, summary: undefined }, baseline)).not.toContain("View changes");
    for (const id of [1, 2]) await expect(readRevision(source, opened.history, id)).rejects.toThrow(/changelog only/);
    const next = attack(source, 100);
    const v4 = (await stageRevision(source, opened.history, next)).history;
    const reopened = (await importHistory(rom(await exportWithHistory(next, v4))))!;
    expect((await readVersionChanges(undefined, reopened.history, 4))[0].text).toContain("82 to 100");
    deepStrictEqual(await readRevision(next, reopened.history, 3), source);
    const v5 = (await stageRevision(next, reopened.history, source, "Restored #3", true)).history;
    deepStrictEqual(await readRevision(source, v5, 4), next);
    // Expiring the first restorable revision must never merge it into an archived report.
    v5.revisions[0].pinned = true;
    const pruned = await fitHistory(v5, historySize(v5) - 1);
    expect(pruned.revisions.map(r => r.id)).toEqual([1, 2, 4, 5]);
    expect(await readVersionChanges(undefined, pruned, 2)).toEqual(entries);
    deepStrictEqual(await readRevision(source, pruned, 4), next);
    // Earlier formats must still require every rollback.
    const invalid = rom(portable);
    invalid.getFileByName(HISTORY_PATH).set(new TextEncoder().encode("PWH3"));
    await expect(importHistory(invalid, async () => "changelog")).rejects.toThrow(/Damaged/);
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
