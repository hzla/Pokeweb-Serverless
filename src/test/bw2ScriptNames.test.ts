import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { equalBytes } from "../nds/binary";
import { compileBw2Script, decompileBw2Script } from "../pokeweb/bw2ScriptCompiler";
import type { Bw2ScriptNames } from "../pokeweb/bw2ScriptCompiler/semanticNames";
import { decompileBw2ProjectScript, compileBw2ProjectScript } from "../pokeweb/bw2ScriptModel";
import { vanillaScriptNames } from "../pokeweb/bw2ScriptNames";
import { WHITE2_SCRIPT_SUMMARIES } from "../pokeweb/bw2ScriptSummaries";
import { packScriptSource } from "../pokeweb/scriptSources";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import catalog from "../assets/data/bw2ScriptNames.json";
import { romFixtureExists } from "./romFixtures";

it("keeps flag aliases scoped to flag operands and resolves named references across layout sections", () => {
  const compiled = compileBw2Script(`work :slot, 0x4000
script :main, entry: 1 do
  slot = 343
  if flag_set?(343)
    call :test
  end
  give_item_once 343, 1, flag: 343, before_msg: 2, after_msg: 3, repeat_msg: 4
end
def test
  set_flag 343
  clear_flag 343
  move_actor ACTOR_PLAYER, :walk
  return
end
movement :walk do
  walk_left 1
end`);
  const names = { flags: { 343: "FLAG_RECEIVED_GIFT" }, works: { 0x4000: "selected_item" },
    helpers: { [compiled.helpers[0].offset]: "collect_gift" }, movements: { [compiled.movementBlocks![0].offset]: "leave_counter" } };
  const { source } = decompileBw2Script(compiled.bytes, { names });
  for (const expected of ["work :selected_item, 0x4000", "selected_item = 0x0157", "stack_push_flag FLAG_RECEIVED_GIFT",
    "set_flag FLAG_RECEIVED_GIFT", "clear_flag FLAG_RECEIVED_GIFT", "give_item_once item: 343, quantity: 1, flag: FLAG_RECEIVED_GIFT",
    "call :collect_gift", "def collect_gift", "movement: :leave_counter", "movement :leave_counter"]) expect(source).toContain(expected);
  expect(compileBw2Script(source).bytes).toEqual(compiled.bytes);
  const raw = decompileBw2Script(compiled.bytes, { names, recoverMacros: false }).source;
  expect(raw).toContain("work_set common_script_param_2, FLAG_RECEIVED_GIFT");
  expect(compileBw2Script(raw).bytes).toEqual(compiled.bytes);
  expect(decompileBw2Script(compiled.bytes).source).not.toContain("FLAG_RECEIVED_GIFT");
});

it("pins the catalog to known members and assigns a unique symbol to every helper and movement", () => {
  const members: Record<string, Bw2ScriptNames & { sha256: string }> = catalog;
  const flags = new Map<string, string>();
  for (const [id, file] of Object.entries(WHITE2_SCRIPT_SUMMARIES.files)) {
    const record = members[id];
    if (record) {
      expect(record.sha256).toBe(file.sha256);
      for (const [flagId, name] of Object.entries(record.flags ?? {})) {
        if (flags.has(name)) expect(flags.get(name)).toBe(flagId);
        flags.set(name, flagId);
      }
      const labels = [record.flags, record.helpers, record.movements, record.works].flatMap(group => Object.values(group ?? {}));
      expect(new Set(labels).size).toBe(labels.length);
    }
    for (const routine of file.variants[0]?.routines ?? []) {
      if (routine.kind === "helper" || routine.kind === "movement")
        expect(record?.[routine.kind === "helper" ? "helpers" : "movements"]?.[routine.offset]).toMatch(/^[a-z]\w*$/);
    }
  }
});

for (const rom of ["cleanwhite2.nds", "cleanblack2.nds"]) {
  const path = new URL("../../../" + rom, import.meta.url);
  it.skipIf(!romFixtureExists(path))("round trips the catalog with project constants in " + rom, async () => {
    const p = await loadProjectFromRomBytes(readFileSync(path), rom, { selectedNarcs: ["headers", "scripts", "items"] });
    const members: Record<number, Bw2ScriptNames> = catalog;
    for (const [key, labels] of Object.entries(members)) {
      const file = Number(key);
      const { source } = decompileBw2ProjectScript(p, file);
      expect(equalBytes(compileBw2Script(source).bytes, p.narcs.scripts!.rawFiles[file]), key).toBe(true);
      const identifiers = new Set(source.replace(/#.*$/gm, "").match(/\b\w+\b/g));
      for (const group of [labels.helpers, labels.works, labels.flags, labels.movements])
        for (const name of Object.values(group ?? {})) expect(identifiers.has(name), key + " " + name).toBe(true);
    }
  }, 120000);

  it.skipIf(!romFixtureExists(path))("names the Striaton restaurant and preserves edits in " + rom, async () => {
    const p = await loadProjectFromRomBytes(readFileSync(path), rom, { selectedNarcs: ["headers", "scripts", "items"] });
    const files = p.narcs.scripts!.rawFiles, original = files[14];
    const { source } = decompileBw2ProjectScript(p, 14);
    for (const expected of ["call :restaurant_multi_battle", "def shuffle_monkeys", "if (correct_monkey == selected_monkey)",
      "set_flag FLAG_MONKEY_SHOW_WON_TODAY", "flag_set?(FLAG_RESTAURANT_BATTLE_WON_TODAY)",
      "movement :prize_monkey_exit do", "before: :start_memory_link_event"]) expect(source).toContain(expected);
    expect(source).not.toMatch(/\b(?:helper|movement)_[0-9a-f]+\b/);
    expect(equalBytes(compileBw2ProjectScript(p, 14, source).bytes, original)).toBe(true);
    expect(vanillaScriptNames(p, 14, original, 66)).toBeUndefined();
    expect(decompileBw2ProjectScript(p, 942).source).toContain("flag: FLAG_RECEIVED_TM42");
    const edited = source.replaceAll("restaurant_multi_battle", "my_battle");
    p.scriptSources = { 14: packScriptSource(edited) };
    expect(decompileBw2ProjectScript(p, 14).source).toBe(edited);
    delete p.scriptSources;

    // Relocate every helper, and change one helper's reward at its new address.
    const changed = source.replace("script :script_14, entry: 14 do", "script :script_14, entry: 14 do\n  sleep 1")
      .replace("give_item item: ITEM_BIG_MUSHROOM, quantity: 1", "give_item item: ITEM_BIG_MUSHROOM, quantity: 2");
    files[14] = compileBw2Script(changed).bytes;
    const imported = decompileBw2ProjectScript(p, 14).source;
    expect(imported).toContain("def restaurant_multi_battle");
    expect(imported).toContain("movement :prize_monkey_exit do");
    expect(imported).not.toMatch(/give_mushroom_reward|check_monkey_guess|FLAG_MONKEY_SHOW_WON_TODAY|work :selected_brother/);
    expect(equalBytes(compileBw2Script(imported).bytes, files[14])).toBe(true);
  }, 60000);
}
