import { describe, expect, it } from "vitest";
import { compileBw2Script } from "../pokeweb/bw2ScriptCompiler";
import { bw2ScriptMacroEditFinder, verifyBw2ScriptMacroEdit, type Bw2MacroEdit } from "../pokeweb/bw2ScriptCompiler/macroEditing";

const script = (body: string) => [
  "script :main, entry: 1 do", ...body.split("\n").map(line => "  " + line), "end",
  "movement :path do", "  walk_up 1", "end", "ITEM_POTION = 17", "SPECIES_TEPIG = 498", "",
].join("\n");

function apply(source: string, edit: Bw2MacroEdit) {
  const lines = source.split("\n");
  lines.splice(edit.firstLine - 1, edit.lastLine - edit.firstLine + 1, edit.replacement);
  return lines.join("\n");
}

describe("script macro editing", () => {
  it.each([
    ['say "Hello # there!" # Keep this comment.', "message_actor 1024,"],
    ['say "Hello \\"again\\"", actor: ACTOR_PLAYER', "msg_actor_ex 1024,"],
    ['talk 8', "message_actor 1024,"],
    ['announce "A message."', "msg_system"],
    ["move_actor ACTOR_PLAYER, :path", "apply_movement"],
    ["warp_to 3, 4, 5, facing: DIR_RIGHT", "map_change_core"],
    ['player_choice = ask "Ready?"', "player_choice = yes_no_win"],
    ['choice = choose message: "Pick", options: ["One", 27], cancel: "Cancel"', "choice = list_menu_init_top_right"],
    ['choice = choose 8, [9, 10]', "list_menu_add"],
    ['read_sign "Route 3", :road', "msg_place_sign"],
    ["give_item ITEM_POTION, 2", "work_set"],
    ["give_item_once ITEM_POTION, 1, flag: 343, before_msg: 2, after_msg: 3, repeat_msg: 4", "rt_call_global GLOBAL_GIVE_ITEM_ONCE"],
    ["open_shop SHOP_BP_ITEMS, dialogue_mode: 1", "GLOBAL_OPEN_SHOP"],
    ["give_item_unchecked ITEM_POTION, 1", "GLOBAL_GIVE_ITEM_UNCHECKED"],
    ["give_item_unchecked_wait ITEM_POTION, 1", "GLOBAL_GIVE_ITEM_UNCHECKED_WAIT"],
    ["give_item_wait ITEM_POTION, 2", "GLOBAL_GIVE_ITEM_WAIT"],
    ["receive_item ITEM_POTION, 1", "GLOBAL_RECEIVE_ITEM"],
    ["receive_item_wait ITEM_POTION, 1", "GLOBAL_RECEIVE_ITEM_WAIT"],
    ["give_funfest_item ITEM_POTION", "GLOBAL_FUNFEST_ITEM"],
    ["give_musical_prop 2, 1", "GLOBAL_GIVE_MUSICAL_PROP"],
    ["explain_team_restriction 1", "GLOBAL_TEAM_RESTRICTION"],
    ["start_companion_following 1, 2, 0, 50, 1", "GLOBAL_START_COMPANION"],
    ["save_status = prompt_save", "GLOBAL_PROMPT_SAVE"],
    ["disconnect_status = disconnect", "GLOBAL_DISCONNECT"],
    ["move_together ACTOR_PLAYER, :path, 2, :path", "apply_movement"],
    ["pan_camera 9688, 0, 708608, 65536, 0, 131072, 30", "ev_camera_move_to"],
    ["return_camera 30", "ev_camera_rebind"],
    ["say_and_close_all 1", "msg_win_close_all"],
    ["say_and_close 1, actor: 2", "close_message"],
    ["say_no_wait 1, actor: 3", "msg_win_close_all"],
    ["say_cry SPECIES_TEPIG, 1", "pv_play"],
    ["show_info 1", "wait_last"],
    ["finish_interaction", "halt"],
    ["stop_companion_following 1, :none", "stack_pop"],
    ["delivery = poke_add species: SPECIES_TEPIG, level: 10, nature: :adamant", "delivery = poke_add_raw"],
  ])("expands and collapses %s", (macro, rawCommand) => {
    const original = script(macro);
    const expand = bw2ScriptMacroEditFinder(original)(2)!;
    expect(expand?.kind).toBe("expand");
    expect(expand.replacement).toContain(rawCommand);
    const expanded = apply(original, expand);
    if (!macro.includes('"')) expect(compileBw2Script(expanded).bytes).toEqual(compileBw2Script(original).bytes);
    expect(verifyBw2ScriptMacroEdit(original, expanded)).toBe(true);
    const lastLine = 1 + expand.replacement.split("\n").length;
    const collapse = bw2ScriptMacroEditFinder(expanded)(lastLine)!;
    expect(collapse?.kind).toBe("collapse");
    expect(collapse.name).toBe(expand.name === "talk" ? "say" : expand.name);
    if (macro.includes("# Keep")) expect(collapse.replacement).toContain("# Keep this comment.");
    expect(verifyBw2ScriptMacroEdit(expanded, apply(expanded, collapse))).toBe(true);
  });

  it("leaves different operands, commented blocks, and shared movement waits alone", () => {
    for (const body of [
      "msg_system 2, 1\nwait_last\nmsg_system_close",
      "msg_system 2, 0 # important\nwait_last\nmsg_system_close",
      "msg_system 2, 0\n# important\nwait_last\nmsg_system_close",
      "apply_movement 1, :path\napply_movement 2, :path\napply_movement 3, :path\nwait_movement",
      "wait_last; say 2",
    ]) expect(bw2ScriptMacroEditFinder(script(body))(2)).toBeUndefined();
  });

  it("converts one nested macro without rewriting surrounding lines", () => {
    const before = script("if flag_set?(10)\n  say(\n    2,\n    actor: 3\n  ) # comment\nend");
    const expand = bw2ScriptMacroEditFinder(before)(4)!;
    const after = apply(before, expand);
    expect(expand.firstLine).toBe(3);
    expect(expand.lastLine).toBe(6);
    expect(after).toContain("  if flag_set?(10)\n    msg_actor_ex 1024, 2, 3, 0, 0");
    expect(after).toContain("    msg_win_close_all # comment\n  end");
    expect(verifyBw2ScriptMacroEdit(before, after)).toBe(true);
  });
});
