import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compileBw2Script } from "../pokeweb/bw2ScriptCompiler";
import { encodeLevelScripts, mapLevelScripts, readLevelScripts, saveMapLevelScripts, type LevelScript } from "../pokeweb/levelScripts";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { addOverworldEntity } from "../pokeweb/overworldModel";
import { materializeProjectEdits } from "../pokeweb/projectMaterialize";
import { decodeRecord, type NarcStore } from "../pokeweb/projectStore";
import { makeEditProject } from "./fixtures/editProject";
import { romFixtureExists } from "./romFixtures";

const first = { type: 1, work: 0x4010, value: 0, entry: 1 } as const;
const rules: LevelScript[] = [{ type: 2, entry: 2 }, first, { ...first, value: 1, entry: 2 }];

function fixture() {
  const p = makeEditProject();
  const store = (name: NarcStore["name"], rawFiles: Uint8Array[]): NarcStore => ({
    name, rawFiles, fileCount: rawFiles.length, fileId: 0, sourcePath: name, dirty: new Set(), records: new Map(),
  });
  const main = compileBw2Script("script :first, entry: 1 do\n  halt\nend\nscript :second, entry: 2 do\n  halt\nend").bytes;
  p.headers = { count: 1, rows: { 1: { index: 0, location_name: "Test", script_id: 0, level_script_id: 1, overworlds_id: 0 } } };
  p.narcs.scripts = store("scripts", [main, new Uint8Array(4)]);
  p.narcs.overworlds = store("overworlds", [Uint8Array.of(4,0,0,0,0,0,0,0,0,0,0,0)]);
  return p;
}

describe("Gen 5 level scripts", () => {
  it("groups work checks under one pointer and preserves repeated static records and padding", () => {
    const bytes = encodeLevelScripts([...rules, {type: 4, entry: 10868}, {type: 4, entry: 1}], true);
    expect([...bytes.slice(6,12)]).toEqual([1,0,14,0,0,0]);
    expect([...bytes.slice(26,38)]).toEqual([16,64,0,0,1,0,16,64,1,0,2,0]);
    for (const table of [bytes, Uint8Array.of(1,0,2,0,0,0,0,0,0,0,0,0), new Uint8Array(8)]) {
      const { rows, layout } = readLevelScripts(table);
      expect(encodeLevelScripts(rows, true, layout)).toEqual(table);
    }
  });

  it("updates both copies around pending NPC additions and later edits", () => {
    const p = fixture();
    addOverworldEntity(p, 0, "npc");
    saveMapLevelScripts(p, 1, rules);
    addOverworldEntity(p, 0, "trigger");
    materializeProjectEdits(p);
    const { rows, events, scripts, start, overworlds, readOnly } = mapLevelScripts(p, 1);
    expect(readOnly).toBe("");
    expect(rows).toEqual(rules);
    expect(start).toBe(66);
    expect(events.slice(start)).toEqual(scripts.rawFiles[1]);
    expect(scripts.dirty.has(1) && overworlds.dirty.has(0)).toBe(true);
    saveMapLevelScripts(p, 1, []);
    materializeProjectEdits(p);
    expect(mapLevelScripts(p, 1).events.slice(start)).toEqual(new Uint8Array(4));
    overworlds.records.clear();
    expect(decodeRecord(p,"overworlds",0).raw).toMatchObject({npc_count:1, trigger_count:1, footer_length:4});
  });

  it("refuses invalid conditions, unavailable entries and truncated or unknown tables", () => {
    const p = fixture();
    for (const rows of [[first, first], [{...first, work:0x8000}], [{...first,value:-1}], [{...first,entry:3}]]) {
      expect(() => saveMapLevelScripts(p, 1, rows)).toThrow();
    }
    expect(() => encodeLevelScripts([{...first, work:0x413e}], false)).toThrow(/saved work/);
    expect(() => readLevelScripts(Uint8Array.of(1,0,4,0,0,0,0,0))).toThrow(/offset/);
    expect(() => readLevelScripts(Uint8Array.of(2,0))).toThrow(/Incomplete/);
    expect(() => readLevelScripts(Uint8Array.of(0,0,19,0))).toThrow(/Unrecognized/);
    expect(p.narcs.overworlds!.dirty.size + p.narcs.scripts!.dirty.size).toBe(0);
  });

  it("protects shared files and mismatched copies", () => {
    const p = fixture();
    const rows = p.headers!.rows;
    rows[2] = { ...rows[1], index: 1, overworlds_id: 2 };
    expect(() => saveMapLevelScripts(p, 1, rules)).toThrow(/shares/);
    delete rows[2];
    p.narcs.scripts!.rawFiles[1] = encodeLevelScripts(rules, true);
    expect(() => saveMapLevelScripts(p, 1, [])).toThrow(/disagree/);
    expect(p.narcs.overworlds!.dirty.size + p.narcs.scripts!.dirty.size).toBe(0);
  });
});

for (const name of ["cleanblack.nds", "cleanwhite.nds", "cleanblack2.nds", "cleanwhite2.nds"]) {
  const path = new URL("../../../" + name, import.meta.url);
  it.skipIf(!romFixtureExists(path))("round trips all level scripts in " + name, async () => {
    const p = await loadProjectFromRomBytes(new Uint8Array(readFileSync(path)), name, { selectedNarcs: ["headers", "overworlds"] });
    for (const key of Object.keys(p.headers!.rows)) {
      const { rows, layout, level, scripts, readOnly } = mapLevelScripts(p, Number(key));
      expect(readOnly).toBe("");
      expect(encodeLevelScripts(rows, p.session.baseRom === "BW2", layout)).toEqual(scripts.rawFiles[level]);
    }
  });
}
