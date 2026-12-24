import { macroGlobalId } from "./bw2ScriptCompiler/macros";
import { globalName } from "./bw2ScriptCompiler/globalScripts";
import { bw2CommandConstants } from "./bw2ScriptCompiler/scriptConstants";
import { bw2MovementCommandHelp, bw2ScriptCommandHelp, type Bw2ScriptCommandHelp } from "./bw2ScriptCommandHelp";
import { BW2_MOVEMENT_COMMANDS, BW2_SCRIPT_MACROS, compileBw2Script } from "./bw2ScriptCompiler";
import { BW2_BASE_LAYOUTS, BW2_OVERLAY_LAYOUTS } from "./bw2ScriptCompiler/commandLayouts";
import { bw2CommandByOpcode, bw2ResultCommand, BW2_SCRIPT_COMMANDS } from "./bw2ScriptCompiler/commands";

export const referenceExampleConstants = { ITEM_POTION: 17, ITEM_TM42: 369, SPECIES_TEPIG: 498, SPECIES_POLIWAG: 60 };

const examples: Record<string, string[]> = {
  say: ["say 2", "say 2, actor: 3"],
  say_cry: ["say_cry SPECIES_TEPIG, 2"],
  say_and_close_all: ["say_and_close_all 2"],
  say_and_close: ["say_and_close 2, actor: 3"],
  say_no_wait: ["say_no_wait 2, actor: 3"],
  show_info: ["show_info 2"],
  move_together: ["move_together 3, :path, ACTOR_PLAYER, :path"],
  pan_camera: ["pan_camera 9688, 0, 708608, 524288, 0, 720896, frames: 30"],
  return_camera: ["return_camera 60"],
  open_shop: ["open_shop SHOP_BP_ITEMS, dialogue_mode: 1", "open_shop SHOP_BP_TMS, dialogue_mode: 2"],
  give_item_unchecked: ["give_item_unchecked ITEM_POTION, 1"],
  give_item_unchecked_wait: ["give_item_unchecked_wait ITEM_POTION, 1"],
  give_item_wait: ["give_item_wait ITEM_POTION, 1"],
  receive_item: ["receive_item ITEM_TM42, 1"],
  receive_item_wait: ["receive_item_wait ITEM_POTION, 1"],
  give_funfest_item: ["give_funfest_item ITEM_POTION"],
  explain_team_restriction: ["explain_team_restriction 1"],
  start_companion_following: ["start_companion_following 13, 7, 1, trainer: 4, script: 10538"],
  prompt_save: ["save_status = prompt_save"],
  disconnect: ["disconnect_status = disconnect"],
  give_musical_prop: ["give_musical_prop 24, 0"],
  rt_call_global: ["rt_call_global GLOBAL_PROMPT_SAVE"],
  announce: ["announce 2"],
  move_actor: ["move_actor ACTOR_PLAYER, :path"],
  warp_to: ["warp_to zone: 128, x: 11, z: 9", "warp_to 128, 11, 9, height: 2, facing: DIR_LEFT"],
  ask: ["player_choice = ask 2"],
  choose: ["player_choice = choose message: 2, options: [3, 4], cancel: 5"],
  give_item: ["give_item ITEM_POTION, 2"],
  give_item_once: ["give_item_once ITEM_TM42, 1, flag: 343, before_msg: 2, after_msg: 3, repeat_msg: 3"],
  read_sign: ["read_sign 2, :road"],
  finish_interaction: ["finish_interaction"],
  stop_companion_following: ["stop_companion_following script: 1, movement: :none"],
  poke_add: ["delivery = poke_add species: SPECIES_TEPIG, level: 10, nature: :adamant, attack_iv: 31"],
  item_check_space: ["has_space = item_check_space ITEM_POTION, 1"],
  item_check_count: ["has_items = item_check_count ITEM_POTION, 1"],
  trainer_card_has_badge: ["has_badge = trainer_card_has_badge 0"],
  poke_party_add: ["gift_added = poke_party_add SPECIES_TEPIG, 0, 10"],
  word_set_poke_species: ["word_set_poke_species 0, SPECIES_POLIWAG"],
  list_menu_add: ["list_menu_add 6, NO_HINT, CANCEL"],
  call_trainer_battle: ["call_trainer_battle 5, 0, 0"],
  call_trainer_multi_battle: ["call_trainer_multi_battle 368, 376, 377, 0"],
  map_change_core: ["map_change_core 128, 11, 0, 9, DIR_DOWN"],
  game_get_difficulty: ["difficulty = game_get_difficulty"],
  set_flag: ["set_flag 1301"],
};

export const referenceKinds = ["Macro", "Field", "Overlay", "Movement"] as const;
export type ReferenceKind = typeof referenceKinds[number];
export type ReferenceEntry = Bw2ScriptCommandHelp & {
  kind: ReferenceKind;
  overlay?: number;
  signature: string;
  examples: { source: string; expansion?: string[] }[];
  search: string;
  constants: { label: string; values: [string, number][] }[];
};

export const opcodeLabel = (value: number) => "0x" + value.toString(16).padStart(4, "0");

// Compile only the fixed examples. No project, script draft or ROM is involved.
export function compileReferenceExample(source: string) {
  const bindings = Object.entries(referenceExampleConstants).map(([name, value]) => `${name} = ${value}`);
  const wrapper = ["preserve_layout", ...bindings, "script :example, entry: 1 do"];
  const movement = /^move_(actor|together) /.test(source) ? ["movement :path do", "  walk_up 1", "end"] : [];
  const compiled = compileBw2Script([...wrapper, source, "end", ...movement].join("\n"));
  return compiled.instructions
    .filter(inst => inst.line === wrapper.length + 1)
    .map(inst => {
      const command = bw2CommandByOpcode(inst.opcode);
      const name = command?.name ?? "cmd_" + opcodeLabel(inst.opcode).slice(2);
      let offset = inst.offset + 2;
      const args = inst.operands.map((value, index) => {
        const target = compiled.relocations.find(ref => ref.operandOffset === offset)?.target;
        offset += command?.definition.widths[index] ?? 2;
        if (target !== undefined) return ":" + target;
        return value >= 0x8000 && value < 0x8060 ? opcodeLabel(value) : String(value);
      });
      return name + (args.length ? " " + args.join(", ") : "");
    });
}

const normalize = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("_", " ");
function entry(help: Bw2ScriptCommandHelp, kind: ReferenceKind, overlay?: number): ReferenceEntry {
  const { name, parameters, opcode } = help;
  const macro = kind === "Macro" ? BW2_SCRIPT_MACROS[name] : undefined;
  const result = kind === "Field" ? bw2ResultCommand(name)?.resultIndex : undefined;
  const args = parameters.flatMap((p, i) => {
    if (i === result) return [];
    const optional = macro?.parameters.find(param => param.name === p.name)?.optional;
    return [optional ? `[${p.name}]` : p.name];
  });
  const output = macro?.result ?? (result !== undefined ? "result" : undefined);
  const signature = name === "flag_set?" ? "if flag_set?(flag_id)" : (output ? output + " = " : "") + name + (args.length ? " " + args.join(", ") : "");
  const samples = (examples[name] ?? []).map(source => ({ source, expansion: macro ? compileReferenceExample(source) : undefined }));
  const constants = kind === "Field" || kind === "Macro" ? bw2CommandConstants(name).map(use => ({
    label: use.context ?? parameters[use.operand!]?.name ?? "Parameter " + (use.operand! + 1),
    values: use.values,
  })) : [];
  const global = macroGlobalId(macro);
  if (global !== undefined) constants.push({ label: "Global script", values: [[globalName(global)!, global]] });
  const search = normalize([signature, kind, overlay, help.description, help.note,
    ...constants.flatMap(group => group.values.map(([name]) => name)),
    ...parameters.flatMap(p => [p.name, p.description]), ...samples.flatMap(s => [s.source, ...s.expansion ?? []]),
    kind === "Macro" || name === "raw_step" ? "" : "cmd_" + opcodeLabel(opcode).slice(2)].join(" "));
  return { ...help, kind, overlay, signature, examples: samples, constants, search };
}

export function macroExample(name: string) {
  const macro = BW2_SCRIPT_MACROS[name];
  return { source: examples[name][0], description: macro.description, global: macroGlobalId(macro) };
}

let cache: ReferenceEntry[] | undefined;
export function scriptReference(): readonly ReferenceEntry[] {
  if (cache) return cache;
  const entries = Object.keys(BW2_SCRIPT_MACROS).map(name => entry(bw2ScriptCommandHelp(name)!, "Macro"));
  function add(opcode: number, overlay?: number) {
    const command = bw2CommandByOpcode(opcode, overlay);
    if (!command) return;
    const help = bw2ScriptCommandHelp(command.name, overlay);
    if (help) entries.push(entry(help, overlay === undefined ? "Field" : "Overlay", overlay));
  }
  entries.push(entry(bw2ScriptCommandHelp("flag_set?")!, "Field"));
  const base = new Set([...Object.keys(BW2_BASE_LAYOUTS).map(Number),
    ...Object.values(BW2_SCRIPT_COMMANDS).filter(c => c.dispatchId === undefined).map(c => c.opcode)]);
  for (const opcode of [...base].sort((a, b) => a - b)) add(opcode);
  for (const [id, table] of Object.entries(BW2_OVERLAY_LAYOUTS))
    for (const opcode of Object.keys(table)) add(Number(opcode), Number(id));
  for (const { name } of BW2_MOVEMENT_COMMANDS) entries.push(entry(bw2MovementCommandHelp(name)!, "Movement"));
  entries.push(entry(bw2MovementCommandHelp("finish")!, "Movement"));
  entries.push(entry(bw2MovementCommandHelp("raw_step")!, "Movement"));
  cache = entries;
  return entries;
}

export function searchScriptReference(query: string, kind = "") {
  const text = normalize(query.trim());
  const words = text.split(/\s+/);
  const number = /^(0x[0-9a-f]+|\d+)$/.test(text) ? Number(text) : undefined;
  const results = scriptReference().filter(row => {
    if (kind && kind !== row.kind) return false;
    if (number === undefined) return words.every(word => row.search.includes(word));
    if (row.macro) return macroGlobalId(BW2_SCRIPT_MACROS[row.name]) === number || (!text.startsWith("0x") && row.search.split(/\D+/).includes(text));
    return row.name !== "raw_step" && row.opcode === number;
  });
  if (text && number === undefined) {
    const rank = (r: ReferenceEntry) => normalize(r.name) === text ? 0 : normalize(r.name).startsWith(text) ? 1 : 2;
    results.sort((a, b) => rank(a) - rank(b));
  }
  return results;
}
