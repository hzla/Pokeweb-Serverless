import { describe, expect, it } from "vitest";
import { compileBw2Script } from "../pokeweb/bw2ScriptCompiler";
import { parseBw2Script } from "../pokeweb/bw2ScriptCompiler/parser";
import { editBlockLines, interactionScenes, sceneSource, statementRange, type SceneName } from "../pokeweb/bw2EventBlocks";
import { inspectNpc, stageNpcInteraction } from "../pokeweb/bw2NpcInteractions";
import { decompileBw2ProjectScript, replaceBw2ProjectScript } from "../pokeweb/bw2ScriptModel";
import { createFileStore, decodeRecord, type ProjectState } from "../pokeweb/projectStore";
import { decodeGen5TextBank, encodeGen5TextBank } from "../pokeweb/text";
import { materializeProjectEdits } from "../pokeweb/projectMaterialize";
import { writeU16, writeU32 } from "../nds/binary";
import type { HeaderRow } from "../pokeweb/headerModel";

const npc = { events: 0, index: 0, header: 1 };
function fixture(source = "script :shared, entry: 1 do\n  lock\n  say 0\n  finish_interaction\nend\n") {
  const events = new Uint8Array(80);
  writeU32(events, 0, events.length);
  events[5] = 2;
  writeU16(events, 18, 1);
  writeU16(events, 44, 1);
  writeU16(events, 54, 1);
  const project: ProjectState = {
    session: { romName: "test", baseVersion: "W2", baseRom: "BW2", fairy: false, fileIds: {}, blacklist: [] },
    romInfo: { title: "test", idCode: "IRDO", fileName: "fixture.nds", size: 1 },
    arm9: new Uint8Array(), overlays: {}, texts: { banks: {} }, formats: {}, trpokInfo: [],
    headers: { count: 1, rows: { 1: { index: 0, location_name: "Test", script_id: 0, overworlds_id: 0, text_bank_id: 0 } as HeaderRow } },
    narcs: {
      scripts: createFileStore("scripts", "test", 0, compileBw2Script(source).bytes),
      story_texts: createFileStore("story_texts", "test", 1, encodeGen5TextBank([["0_0", "Hello!", 0]])),
      overworlds: createFileStore("overworlds", "test", 2, events),
    },
  };
  return project;
}
describe("NPC interactions", () => {
  it.each(Object.keys(interactionScenes) as SceneName[])("opens %s without changing any archive", scene => {
    const p = fixture();
    expect(stageNpcInteraction(p, npc, scene).entry).toBe(2);
    expect(p.narcs.scripts!.dirty.size + p.narcs.overworlds!.dirty.size + p.narcs.story_texts!.dirty.size).toBe(0);
  });
  it("keeps shared text and the other NPC intact through apply and reload", () => {
    const p = fixture();
    expect(inspectNpc(p, npc)).toMatchObject({ says: ["Hello!"], does: [], users: ["NPC 1"] });
    expect(p.bw2ScriptEditor).toBeUndefined();
    stageNpcInteraction(p, npc, "copy");
    const draft = p.bw2ScriptEditor!.drafts[0];
    expect(draft.source).toContain('"Hello!"');
    replaceBw2ProjectScript(p, 0, draft.source);
    expect(draft.pendingNpc).toBeUndefined();
    expect(decodeGen5TextBank(p.narcs.story_texts!.rawFiles[0])).toHaveLength(2);
    materializeProjectEdits({ ...p, headers: undefined, narcs: { overworlds: p.narcs.overworlds } });
    p.narcs.overworlds!.records.clear();
    const raw = decodeRecord(p, "overworlds", 0).raw!;
    expect([raw.npc_0_script_id, raw.npc_1_script_id]).toEqual([2, 1]);
    expect(decompileBw2ProjectScript(p, 0).source).toMatch(/say message: 0[\s\S]*say message: 1/);
  });
  it("copies reachable helpers and movements with unique names", () => {
    const p = fixture("script :start, entry: 1 do\n  call :helper\n  finish_interaction\nend\ndef helper\n  say 0\n  move_actor 0, :walk\nend\nmovement :walk do\n  face_up 1\nend\n");
    stageNpcInteraction(p, npc, "copy");
    const source = p.bw2ScriptEditor!.drafts[0].source;
    expect(source.match(/^movement :/gm)).toHaveLength(2);
    expect(source.match(/^def /gm)).toHaveLength(2);
    replaceBw2ProjectScript(p, 0, source);
  });
  it("rejects a changed target and protects existing drafts", () => {
    const p = fixture();
    stageNpcInteraction(p, npc, "Dialogue");
    const draft = p.bw2ScriptEditor!.drafts[0];
    expect(() => stageNpcInteraction(p, npc, "copy")).toThrow(/unapplied/);
    decodeRecord(p, "overworlds", 0).raw!.npc_0_overworld_id = 4;
    expect(() => replaceBw2ProjectScript(p, 0, draft.source)).toThrow(/changed/);
    expect(p.narcs.story_texts!.dirty.size + p.narcs.scripts!.dirty.size).toBe(0);
  });
  it("assigns a new interaction to an NPC without a script only at Apply", () => {
    const p = fixture();
    const raw = decodeRecord(p, "overworlds", 0).raw!;
    raw.npc_0_script_id = 0;
    stageNpcInteraction(p, npc, "Item offer");
    expect(raw.npc_0_script_id).toBe(0);
    replaceBw2ProjectScript(p, 0, p.bw2ScriptEditor!.drafts[0].source);
    expect(inspectNpc(p, npc).says).toContain("Need supplies?");
    expect(inspectNpc(p, npc).does).toContain("Sometimes · Gives item 17 × 1");
    expect(inspectNpc(p, { ...npc, index: 1 }).says).toEqual(["Hello!"]);
  });
  it("protects shared event files and dangling references to a new slot", () => {
    const p = fixture();
    p.headers!.rows[2] = { ...p.headers!.rows[1] };
    expect(() => stageNpcInteraction(p, npc, "Dialogue")).toThrow(/Multiple headers/);
    delete p.headers!.rows[2];
    decodeRecord(p, "overworlds", 0).raw!.npc_1_script_id = 2;
    expect(() => stageNpcInteraction(p, npc, "copy")).toThrow(/Another event/);
    expect(p.bw2ScriptEditor).toBeUndefined();
  });
  it("refuses to isolate dialogue that is selected at runtime", () => {
    const p = fixture("script :shared, entry: 1 do\n  msg_actor_ex 0x400, 0x4000, 0xfe, 0, 0\n  finish_interaction\nend");
    expect(() => stageNpcInteraction(p, npc, "copy")).toThrow(/dynamic/);
    expect(p.bw2ScriptEditor).toBeUndefined();
  });
  it("avoids existing work names and other scenes when inserting a question", () => {
    const scene = sceneSource(interactionScenes["Yes or no"], "work :reply, 0x4001\nreply_2 = 0");
    expect(scene).toContain("reply_3 = ask");
    expect(scene).toContain("if reply_3 == ANSWER_YES");
  });
  it("moves a complete nested branch without stripping comments", () => {
    const source = "script :a, entry: 1 do\n  if true\n    say 0 # yes\n  else\n    nop\n  end\n  sleep 2\nend";
    const lines = source.split("\n");
    const s = parseBw2Script(source).definitions[0].body[0];
    const cut = statementRange(s, lines)!;
    expect(cut.end).toBe(6);
    expect(editBlockLines(source, 8, "  ", lines.slice(1,6).map(s => s.slice(2)).join("\n"), cut).text).toContain("  sleep 2\n  if true\n    say 0 # yes");
  });
});
