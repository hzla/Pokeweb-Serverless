import { describe, expect, it } from "vitest";
import { deepStrictEqual } from "node:assert";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { HISTORY_PATH } from "../nds/romHistoryFile";
import { compileBw2Script } from "../pokeweb/bw2ScriptCompiler";
import {
  decompileBw2ProjectScript,
  replaceBw2ProjectScript,
  savedBw2ScriptSource,
  saveBw2ScriptDraft,
} from "../pokeweb/bw2ScriptModel";
import { packScriptSource, projectScriptSources, unpackScriptSource } from "../pokeweb/scriptSources";
import { createProjectDocument } from "../pokeweb/projectDocument";
import { openProjectSession } from "../pokeweb/projectSession";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { exportModifiedRom } from "../pokeweb/exportRom";
import {
  appendExternalRevision,
  exportWithHistory,
  fitHistory,
  historySize,
  importHistory,
  newRomHistory,
  readRevision,
  readVersionChanges,
  stageRevision,
} from "../pokeweb/romHistory";
import { makePaddedRom } from "./fixtures/projectRom";

const src = `GREETING = 2

script :hugh, entry: 1 do
  lock
  # A comment above
  # with two lines ★
  say GREETING, actor: 3 # An inline comment
  say 3, actor: 3
  finish_interaction
end
`;
const rom = (b: Uint8Array) => new NintendoDSRom(b, { fileData: "view" });
function image(source = src) {
  const narc = new NARC();
  narc.files = [compileBw2Script(source).bytes, compileBw2Script(src).bytes];
  return rom(makePaddedRom("IREO")).save({ addedFiles: [{ path: "a/0/5/6", bytes: narc.save() }] });
}
const load = (bytes: Uint8Array) => loadProjectFromRomBytes(bytes, "comments.nds", { selectedNarcs: ["scripts"] });
const decode = (p: Awaited<ReturnType<typeof load>>) => decompileBw2ProjectScript(p, 0, { overlayId: undefined });

describe("applied BW2 script source", () => {
  it("keeps original syntax across a reload without exporting drafts, failed applies or read-only visits", async () => {
    const p = await load(image());
    decode(p);
    decompileBw2ProjectScript(p, 1, { overlayId: undefined });
    expect(projectScriptSources(p)).toBeUndefined();
    replaceBw2ProjectScript(p, 0, src);
    expect(decode(p).source).toBe(src);
    expect(() => replaceBw2ProjectScript(p, 0, src.replace("lock", "bad_command"))).toThrow();
    saveBw2ScriptDraft(p, 0, "# private draft");
    const reopened = openProjectSession(structuredClone(createProjectDocument(p, false)));
    expect(reopened.bw2ScriptEditor!.drafts[0].source).toBe("# private draft");
    expect(savedBw2ScriptSource(reopened, 0)).toBe(src);
    expect(savedBw2ScriptSource(reopened, 1)).toBeUndefined();
    const old = createProjectDocument(p, false);
    delete old.scriptSources;
    old.scriptDrafts![0].imported = undefined;
    expect(savedBw2ScriptSource(openProjectSession(old), 0)).toBe(src);
  });
  it("commits a comment-only revision, reloads a development ROM, restores by ID and strips the registry on release", async () => {
    const base = image();
    const p = await load(base);
    replaceBw2ProjectScript(p, 0, src);
    const first = await exportModifiedRom(p);
    p.romHistory = (await stageRevision(base, newRomHistory(), first, "First", false, projectScriptSources(p))).history;
    const second = src.replace("inline comment", "edited comment");
    replaceBw2ProjectScript(p, 0, second);
    saveBw2ScriptDraft(p, 0, "# unfinished");
    const bytes = await exportModifiedRom(p);
    deepStrictEqual(bytes, first);
    const { history } = await stageRevision(base, p.romHistory, bytes, "Notes", false, projectScriptSources(p));
    expect(history.revisions[1].hash).toEqual(history.revisions[2].hash);
    expect(await readVersionChanges(undefined, history, 3)).toContainEqual(
      expect.objectContaining({ domain: "scripts", subject: "Script file 0" }),
    );
    const dev = await exportWithHistory(bytes, history);
    expect(rom(dev).getFileByName(HISTORY_PATH).length).toBe(historySize(history));
    const fresh = await load(dev);
    expect(decode(fresh).source).toBe(second);
    expect(decode(fresh).source).not.toContain("unfinished");
    const release = await exportModifiedRom(fresh);
    expect(rom(release).filenames.idOf(HISTORY_PATH)).toBeUndefined();
    expect(decode(await load(release)).source).not.toContain("edited comment");
    const h = fresh.romHistory!;
    const prev = await readRevision(fresh.originalRomBytes!, h, 2);
    const restored = await stageRevision(fresh.originalRomBytes!, h, prev, "Restored #2", true, h.revisions[1].scriptSources!);
    const roundtrip = await load(await exportWithHistory(prev, restored.history));
    expect(decode(roundtrip).source).toBe(src);
    const clean = await stageRevision(prev, roundtrip.romHistory!, base, "Restored original", true, {});
    expect(clean.history.revisions.at(-1)?.scriptSources).toBeUndefined();
  });
  it("shares unchanged sources across versions and keeps pinned source readable after budget pruning", async () => {
    const base = image();
    const a = packScriptSource(src),
      b = packScriptSource(src + "# changed\n");
    let history = newRomHistory();
    for (const saved of [a, b, b, b]) {
      history = (await stageRevision(base, history, base, "", false, { 0: saved, 1: a })).history;
    }
    history.revisions[1].pinned = true;
    const pruned = await fitHistory(history, historySize(history) - 1);
    const prunedAgain = await fitHistory(pruned, historySize(pruned) - 1);
    expect(prunedAgain.revisions.map((r) => r.id)).toEqual([2, 4, 5]);
    const dev = await exportWithHistory(base, prunedAgain);
    expect(rom(dev).getFileByName(HISTORY_PATH).length).toBe(historySize(prunedAgain));
    const { revisions } = (await importHistory(rom(dev)))!.history;
    expect(revisions[0].scriptSources![0]).toBe(revisions[2].scriptSources![1]);
    expect(revisions[1].scriptSources![0]).toBe(revisions[2].scriptSources![0]);
    expect(unpackScriptSource(revisions[0].scriptSources![0])).toBe(src);
    expect(unpackScriptSource(revisions[2].scriptSources![0])).toBe(src + "# changed\n");
  });
  it("reimports a history-bearing file changed in place and never substitutes stale code", async () => {
    const base = image();
    const first = await stageRevision(base, newRomHistory(), base, "", false, { 0: packScriptSource(src) });
    const portable = await exportWithHistory(base, first.history);
    const file = rom(portable).getFileByName("a/0/5/6");
    const edited = rom(image(src.replace("say 3,", "say 4,"))).getFileByName("a/0/5/6");
    expect(file.length).toBe(edited.length);
    file.set(edited);
    const p = await load(portable);
    expect(p.romHistory!.revisions.at(-1)?.name).toBe("External edits");
    const recovered = decode(p);
    expect(recovered.source).toContain("say message: 4, actor: 3");
    expect(recovered.source).toContain("# An inline comment");
    expect(compileBw2Script(recovered.source).bytes).toEqual(p.narcs.scripts!.rawFiles[0]);
    deepStrictEqual(await readRevision(p.originalRomBytes!, p.romHistory!, 2), base);
  });
  it("follows an external insertion, preserving both note placements and the new ROM bytes", async () => {
    const base = image(),
      edited = image(src.replace("  lock", "  lock\n  say 1, actor: 3"));
    const first = await stageRevision(base, newRomHistory(), base, "", false, { 0: packScriptSource(src) });
    const external = await appendExternalRevision(base, first.history, edited);
    const next = await load(await exportWithHistory(edited, external.history));
    const recovered = decode(next);
    expect(recovered.source).toContain(
      "say message: 1, actor: 3\n  # A comment above\n  # with two lines ★\n  say message: 2, actor: 3 # An inline comment",
    );
    expect(recovered.sourceStatus).toContain("3 comments restored");
    expect(compileBw2Script(recovered.source).bytes).toEqual(next.narcs.scripts!.rawFiles[0]);
    expect(decode(next).source).toBe(recovered.source);
    replaceBw2ProjectScript(next, 0, recovered.source);
    expect(decode(next).source).toBe(recovered.source);
  });
  it.each(["removed", "duplicated"])("leaves %s targets for manual recovery", async (kind) => {
    const p = await load(image());
    replaceBw2ProjectScript(p, 0, src);
    const line = "say GREETING, actor: 3";
    const changed = src.replace(line, kind === "removed" ? "nop" : line + "\n  " + line);
    p.narcs.scripts!.rawFiles[0] = compileBw2Script(changed).bytes;
    const result = decode(p);
    expect(result.sourceStatus).toContain("3 unmatched");
    expect(result.source.split("# Unmatched comments")[0]).not.toContain("inline comment");
    expect(result.source.split("# Unmatched comments")[1]).toContain("# An inline comment");
    expect(compileBw2Script(result.source).bytes).toEqual(p.narcs.scripts!.rawFiles[0]);
  });
  it("matches repeated commands by branch and entry even when offsets shift", async () => {
    const source = `script :first, entry: 1 do
  if flag_set?(800)
    say 2, actor: 3
  else
    say 2, actor: 3 # Second branch only
  end
  finish_interaction
end
script :second, entry: 2 do
  say 2, actor: 3 # Different NPC
  finish_interaction
end`;
    const p = await load(image(source));
    replaceBw2ProjectScript(p, 0, source);
    p.narcs.scripts!.rawFiles[0] = compileBw2Script(source.replace("  if", "  lock\n  if")).bytes;
    const recovered = decode(p);
    expect(recovered.source).toMatch(/else[^#]*say message: 2, actor: 3 # Second branch only/);
    expect(recovered.source).toMatch(/entry: 2 do[^#]*say message: 2, actor: 3 # Different NPC/);
  });
  it("does not let broken source replace good ROM data", async () => {
    const p = await load(image());
    p.scriptSources = { 0: packScriptSource("bad_command # preserve me") };
    const result = decode(p);
    expect(result.source).toContain("# preserve me");
    expect(compileBw2Script(result.source).bytes).toEqual(p.narcs.scripts!.rawFiles[0]);
    p.scriptSources = { 0: new Uint8Array(8).fill(255) };
    expect(decode(p).sourceStatus).toContain("unavailable");
  });
});
