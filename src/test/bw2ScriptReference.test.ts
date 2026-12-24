import { describe, expect, it } from "vitest";
import { BW2_SCRIPT_MACROS } from "../pokeweb/bw2ScriptCompiler";
import { BW2_BASE_LAYOUTS, BW2_OVERLAY_LAYOUTS } from "../pokeweb/bw2ScriptCompiler/commandLayouts";
import { bw2CommandByOpcode } from "../pokeweb/bw2ScriptCompiler/commands";
import { compileReferenceExample, scriptReference, searchScriptReference } from "../pokeweb/bw2ScriptReference";

describe("BW2 script reference", () => {
  it("uses the compiler's name and widths for every field and overlay layout", () => {
    for (const [id, table] of Object.entries({ 0: BW2_BASE_LAYOUTS, ...BW2_OVERLAY_LAYOUTS })) {
      const overlay = Number(id) || undefined;
      for (const [key, layout] of Object.entries(table)) {
        const opcode = Number(key);
        const name = bw2CommandByOpcode(opcode, overlay)!.name;
        const row = scriptReference().find(r => r.overlay === overlay && r.name === name && r.opcode === opcode);
        expect(row?.parameters.map(p => p.width), name).toEqual(layout.widths);
        expect(row?.description, name).toBeTruthy();
      }
    }
  });
  it("shows actual instructions emitted for all macros, including variable menu rows and actor dialogue", () => {
    const macros = searchScriptReference("", "Macro");
    expect(macros.map(m => m.name)).toEqual(Object.keys(BW2_SCRIPT_MACROS));
    for (const m of macros) expect(m.examples[0]?.expansion?.length).toBeGreaterThan(0);
    expect(macros.find(m => m.name === "say")!.examples.map(e => e.expansion?.length)).toEqual([5, 3]);
    expect(macros.find(m => m.name === "choose")!.examples[0].expansion).toContain("list_menu_add 5, 65535, 64507");
    expect(macros.find(m => m.name === "move_actor")!.examples[0].expansion).toEqual([
      "apply_movement 255, :path", "wait_movement",
    ]);
    expect(macros.find(m => m.name === "give_item")!.examples[0].expansion).toContain("rt_call_global 2805");
    for (const row of scriptReference()) for (const ex of row.examples) expect(compileReferenceExample(ex.source).length).toBeGreaterThan(0);
  });
  it("finds IDs, descriptions, arguments and macros without mixing opcode namespaces", () => {
    expect(searchScriptReference("0x3D", "Field")[0].name).toBe("message_actor");
    expect(searchScriptReference("61", "Field")[0].name).toBe("message_actor");
    expect(searchScriptReference("61", "Movement")[0].name).toBe("wait_2");
    expect(searchScriptReference("TRAINER_CARD_HAS_BADGE")[0].signature).toBe("result = trainer_card_has_badge badge_index");
    expect(searchScriptReference("pokemon nickname").some(r => r.name === "call_poke_name_input")).toBe(true);
    expect(searchScriptReference("item check space")[0].name).toBe("item_check_space");
    expect(searchScriptReference("0x3e8","Overlay").some(r => r.overlay === 66 && r.name === "aspertia_start_petals")).toBe(true);
    expect(searchScriptReference("DIR_DOWN", "Field").some(row => row.name === "map_change_core")).toBe(true);
    expect(searchScriptReference("IV_ATTACK", "Field").some(row => row.name === "poke_party_set_iv")).toBe(true);
    expect(searchScriptReference("2805", "Macro")[0].name).toBe("give_item");
    for (const query of ["10110", "0x277e", "SHOP_BP_ITEMS", "GLOBAL_OPEN_SHOP"]) {
      expect(searchScriptReference(query, "Macro")[0].name).toBe("open_shop");
    }
    expect(searchScriptReference("pan_camera", "Macro")[0].parameters.map(p => p.width)).toEqual([2, 2, 4, 4, 4, 4, 2]);
    const gift = searchScriptReference("2800", "Macro")[0];
    expect(gift.signature).toBe("give_item_once item, quantity, flag, before_msg, after_msg, repeat_msg");
    expect(gift.examples[0].expansion).toHaveLength(22);
    expect(gift.examples[0].expansion?.slice(13, 15)).toEqual(["rt_get_text_file 0x8006", "rt_call_global 2800"]);
    expect(searchScriptReference("0x3e8","Macro")).toHaveLength(0);
  });
});
