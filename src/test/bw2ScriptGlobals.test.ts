import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileBw2Script } from "../pokeweb/bw2ScriptCompiler";
import { decompileBw2Script } from "../pokeweb/bw2ScriptCompiler/decompiler";
import { globals } from "../pokeweb/bw2ScriptCompiler/globalScripts";
import { calledGlobal, globalArgumentHint, globalCallers, globalTarget, scriptGlobals } from "../pokeweb/bw2ScriptGlobals";
import { buildBw2ScriptSourceContext } from "../pokeweb/bw2ScriptContextModel";
import { decompileBw2ProjectScript } from "../pokeweb/bw2ScriptModel";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { romFixtureExists } from "./romFixtures";

it("follows raw, named and folded calls to the same global", () => {
  for (const line of ["open_shop SHOP_BP_ITEMS, 1", "rt_call_global 0x277e", "rt_call_global GLOBAL_OPEN_SHOP"]) {
    const context = buildBw2ScriptSourceContext("script :main, entry: 1 do\n" + line + "\nend");
    expect(calledGlobal(context.callAt(2), context.constantBindings)).toBe(10110);
  }
});

it("keeps the same work name and explains the current call's role even with a dynamic value", () => {
  const context = buildBw2ScriptSourceContext([
    "work :arg0, 0x8000", "work :arg1, 0x8001", "work :prize, 0x8010", "script :main, entry: 1 do",
    "work_set arg0, prize", "work_set arg1, 1", "rt_call_global GLOBAL_GIVE_ITEM",
    "work_set arg0, 254", "rt_call_global GLOBAL_OPEN_SHOP", "end",
  ].join("\n"));
  const ids = new Set([2805, 10110]);
  expect(globalArgumentHint(context, ids, 5, "arg0")).toContain("item for GLOBAL_GIVE_ITEM");
  expect(globalArgumentHint(context, ids, 6, "arg1")).toContain("quantity for GLOBAL_GIVE_ITEM");
  expect(globalArgumentHint(context, ids, 8, "arg0")).toContain("shop for GLOBAL_OPEN_SHOP");
  expect(globalArgumentHint(context, new Set(), 5, "arg0")).toBeUndefined();
});

it("infers the type of an immediate only for the current block and a verified destination", () => {
  const source = (body: string) => "preserve_layout\nscript :main, entry: 1 do\n" + body + "\nrt_call_global 2805\nhalt\nend";
  const nameBanks = { items: Array.from({ length: 370 }, (_, i) => i === 369 ? "TM42" : "") };
  const raw = "work_set 0x8000, 0x0171\nwork_set 0x8001, 1";
  const decode = (code: string, verified = [2805]) => {
    const bytes = compileBw2Script(source(code)).bytes;
    const { source: result } = decompileBw2Script(bytes, { nameBanks, globals: { verified: new Set(verified) } });
    expect(compileBw2Script(result).bytes).toEqual(bytes);
    return result;
  };
  expect(decode(raw)).toContain("ITEM_TM42");
  const joined = "jump_if 1, :other\nwork_set 0x8000, 369\njump :give\nlabel :other\nwork_set 0x8000, 369\nlabel :give\nwork_set 0x8001, 1";
  expect(decode(joined).match(/work_set common_script_param_0, ITEM_TM42/g)).toHaveLength(2);
  expect(decode(raw, [])).not.toMatch(/ITEM_TM42|GLOBAL_GIVE_ITEM/);
  expect(decode("jump_if 1, :other\n" + raw + "\nlabel :other")).not.toContain("ITEM_TM42");
  expect(decode("work_set 0x8000, 0x8010\nwork_set 0x8001, 369")).not.toContain("ITEM_TM42");
});

for (const name of ["cleanwhite2.nds", "cleanblack2.nds"]) {
  const path = new URL("../../../" + name, import.meta.url);
  it.skipIf(!romFixtureExists(path))("resolves and verifies shared scripts in " + name, async () => {
    const p = await loadProjectFromRomBytes(readFileSync(path), name, { selectedNarcs: ["headers", "scripts", "items"] });
    const context = scriptGlobals(p, 138);
    expect(globalTarget(p, context, 10110)).toEqual({ fileId: 1247, entry: 1 });
    expect(Object.values(globals).filter(id => !context.verified.has(id))).toEqual([]);
    expect(globalCallers(p, 10110).filter(hit => hit.fileId === 138)).toHaveLength(2);
    const read = (id: number) => decompileBw2ProjectScript(p, id).source;
    expect(read(138)).toContain("open_shop shop: SHOP_BP_ITEMS, dialogue_mode: 1");
    expect(read(942)).toContain("give_item_once");
    expect(read(1260)).toContain("common_script_param_0 = ITEM_PERMIT");
    expect(read(1240).match(/ = ITEM_/g)).toHaveLength(400);
    const target = p.narcs.scripts!.rawFiles[1247];
    target[target.length - 1] ^= 1;
    expect(read(138)).not.toMatch(/open_shop|SHOP_BP_ITEMS|GLOBAL_OPEN_SHOP/);
    expect(globalTarget(p, scriptGlobals(p, 138), 10110)).toEqual({ fileId: 1247, entry: 1 });
  }, 60000);
}
