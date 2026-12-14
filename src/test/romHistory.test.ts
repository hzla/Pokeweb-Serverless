import { deepStrictEqual } from "node:assert";
import { describe, expect, it } from "vitest";
import { concatBytes, readU32, writeU16, writeU32 } from "../nds/binary";
import { NintendoDSRom } from "../nds/rom";
import { HISTORY_PATH } from "../nds/romHistoryFile";
import { animationLoss, exportWithHistory, fitHistory, historySize, importHistory, newRomHistory, readRevision, stageRevision } from "../pokeweb/romHistory";
import { applyRomDeltas, makeRomDelta, mergeRomDeltas } from "../pokeweb/romHistoryDelta";
import { createProjectDocument } from "../pokeweb/projectDocument";
import { openProjectSession } from "../pokeweb/projectSession";
import { makePaddedRom } from "./fixtures/projectRom";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { exportModifiedRom } from "../pokeweb/exportRom";
import { makeEditProject } from "./fixtures/editProject";
import { makeTwlRom, verifyAllDigests } from "./fixtures/dsiRom";

const rom = (bytes: Uint8Array) => new NintendoDSRom(bytes, { fileData: "view" });
const ds = () => rom(makeTwlRom("IREO")).save({ stripDsi: true });
function noise(length: number, seed = 111) {
  return Uint8Array.from({ length }, () => (seed = Math.imul(1664525, seed) + 1013904223 | 0) >>> 24);
}

describe("ROM delta storage", () => {
  it("shares relocated data, compresses literals and preserves padding", async () => {
    const data = noise(1800000), target = concatBytes([noise(43, 21), data.subarray(99), new Uint8Array(8000000).fill(255)]);
    const delta = makeRomDelta(data, target);
    expect(delta.size).toBeLessThan(4096);
    deepStrictEqual(await applyRomDeltas(data, [{ delta, size: target.length }]), target);
  });
  it("round trips mixed changes through merged and unmerged chains", async () => {
    const base = noise(10240), mid = concatBytes([base.slice(124), new Uint8Array(2048), noise(773, 12)]);
    const end = concatBytes([noise(99), mid.slice(379), mid.slice(450, 709), new Uint8Array(3200).fill(33)]);
    const steps = [{ delta: makeRomDelta(base, mid), size: mid.length }, { delta: makeRomDelta(mid, end), size: end.length }];
    const combined = await mergeRomDeltas(base.length, steps);
    deepStrictEqual(await applyRomDeltas(base, steps), end);
    deepStrictEqual(await applyRomDeltas(base, [{ delta: combined, size: end.length }]), end);
  });
  it("rejects invalid copy spans and output lengths", async () => {
    const source = noise(3000);
    for (const bytes of [[0, 1, 0, 0, 0, 255, 255, 255, 255], [2, 4, 0, 0, 0, 4, 0, 0, 0], [0]]) {
      await expect(applyRomDeltas(source, [{ delta: new Blob([Uint8Array.from(bytes)]), size: 4 }])).rejects.toThrow();
    }
  });
});

describe("portable version history", () => {
  it.each([64,128,256] as const)("round trips %i MiB preferences, unchanged file IDs, and the exact DSi release", async budget => {
    const base = makeTwlRom("IREO");
    const release = rom(base).save({ addedFiles: [{ path: "patches/Example.dll", bytes: noise(16384) }] });
    const { history } = await stageRevision(base, { ...newRomHistory(), budget }, release, "Added a patch");
    history.revisions[0].pinned = true;
    const dev = await exportWithHistory(release, history), embedded = rom(dev);
    verifyAllDigests(dev);
    expect(embedded.fileId("patches/Example.dll")).toBe(rom(release).fileId("patches/Example.dll"));
    expect(embedded.getFileByName(HISTORY_PATH).length).toBe(historySize(history));
    const restored = (await importHistory(embedded))!;
    expect(restored.history.budget).toBe(budget);
    expect(restored.history.revisions[0].pinned).toBe(true);
    expect(restored.history.revisions[1].name).toBe("Added a patch");
    expect(restored.history.headPatch).toBeUndefined();
    deepStrictEqual(restored.bytes, release);
    expect(rom(restored.bytes).filenames.idOf(HISTORY_PATH)).toBeUndefined();
    deepStrictEqual(await readRevision(restored.bytes, restored.history, 1), base);
  });
  it("reopens the development ROM as an editable project and omits history on release", async () => {
    const source = makePaddedRom("IREO");
    const project = await loadProjectFromRomBytes(source, "test.nds", { selectedNarcs: ["personal"] });
    const store = project.narcs.personal!;
    store.rawFiles[1]![0] = 80;
    store.dirty.add(1);
    const edited = await exportModifiedRom(project);
    const { history } = await stageRevision(source, newRomHistory(), edited, "Changed HP");
    const portable = await exportWithHistory(edited, history);
    const reopened = await loadProjectFromRomBytes(portable, "test-development.nds", { selectedNarcs: ["personal"] });
    expect(reopened.narcs.personal!.rawFiles[1]![0]).toBe(80);
    deepStrictEqual(reopened.originalRomBytes, edited);
    const release = await exportModifiedRom(reopened);
    expect(rom(release).filenames.idOf(HISTORY_PATH)).toBeUndefined();
    expect(reopened.romHistory?.revisions).toHaveLength(2);
    deepStrictEqual(await readRevision(reopened.originalRomBytes!, reopened.romHistory!, 1), source);
  });
  it("persists successive exports from a single base and restores as a new version", async () => {
    const base = ds(), first = base.slice(), second = base.slice();
    first[0x4123] ^= 7; second[0x4123] ^= 9;
    const initial = newRomHistory();
    const v2 = (await stageRevision(base, initial, first)).history;
    const project = makeEditProject(); project.romHistory = v2;
    const saved = openProjectSession(structuredClone(createProjectDocument(project, true))).romHistory!;
    const v3 = (await stageRevision(base, saved, second)).history;
    expect(initial.revisions).toHaveLength(0);
    expect(v2.revisions).toHaveLength(2);
    deepStrictEqual(await readRevision(base, v3, 2), first);
    const reopened = (await importHistory(rom(await exportWithHistory(second, v3))))!;
    const v4 = (await stageRevision(reopened.bytes, reopened.history, first, "Restored #2", true)).history;
    expect(v4.revisions).toHaveLength(4);
    expect(v4.headPatch).toBeUndefined();
    for (const [i, expected] of [base, first, second, first].entries()) deepStrictEqual(await readRevision(first, v4, i + 1), expected);
  });
  it("prunes around pins and refuses to silently discard the immediate rollback", async () => {
    const base = ds();
    let history = newRomHistory();
    for (let i = 1; i <= 4; i++) {
      const edit = base.slice(); edit[0x4090] = i;
      history = (await stageRevision(base, history, edit)).history;
    }
    history.revisions[0].pinned = true;
    const pruned = await fitHistory(history, historySize(history) - 1);
    expect(pruned.revisions.map(r => r.id)).toEqual([1, 3, 4, 5]);
    deepStrictEqual(await readRevision(base, pruned, 1), base);
    await expect(fitHistory(pruned, 1)).rejects.toThrow(/full/);
    expect(history.revisions).toHaveLength(5);
  });
  it("detects corrupted history, changed game bytes, and incorrect local restore data", async () => {
    const base = ds(), edited = base.slice(); edited[0x4040] ^= 1;
    const { history } = await stageRevision(base, newRomHistory(), edited);
    const dev = await exportWithHistory(edited, history);
    const corrupt = dev.slice(); rom(corrupt).getFileByName(HISTORY_PATH)[99] ^= 1;
    await expect(importHistory(rom(corrupt))).rejects.toThrow(/Damaged/);
    const renamed = dev.slice(); renamed[0] ^= 1;
    await expect(importHistory(rom(renamed))).rejects.toThrow(/integrity/);
    const moved = dev.slice(); moved[readU32(moved, 0x48)] ^= 1;
    await expect(importHistory(rom(moved))).rejects.toThrow(/tables/);
    dev[0x4444] ^= 1;
    await expect(importHistory(rom(dev))).rejects.toThrow(/integrity/);
    history.revisions[0].hash = "0".repeat(64);
    await expect(readRevision(base, history, 1)).rejects.toThrow(/integrity/);
  });
  it("flags loss of animated sides even if species count stays the same", () => {
    const path = "w2anim/pokeweb_index.bin";
    const index = new Uint8Array(26);
    index.set(new TextEncoder().encode("PWNC"));
    writeU16(index, 4, 3); writeU16(index, 6, 2); writeU32(index, 12, 16);
    index[18] = index[23] = 3 << 5;
    const before = rom(ds()).save({ addedFiles: [{ path, bytes: index }] });
    const after = before.slice(), slot = rom(after).fileId(path);
    after[readU32(after, readU32(after, 0x48) + slot * 8) + 18] = 1 << 5;
    expect(animationLoss(before, after)).toMatch(/4 to 3/);
    expect(animationLoss(after, before)).toBeUndefined();
  });
});
