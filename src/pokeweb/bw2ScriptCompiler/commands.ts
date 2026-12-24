/**
 * Initial BW2 field-command subset. Layouts/condition IDs follow the
 * FrostsGen5Editor BW2 BeaterScript definitions (ScriptNARC.cs), with native
 * US White 2 callback corrections and semantic names in commandFacts.json.
 * The existing gen5ScriptCommands table independently checks emitted sizes.
 * Control-transfer opcodes are emitted only by structured lowering.
 */
import { FIELD_PORTRAIT_OPCODE } from "../dialoguePortraitArt";
import { bw2CommandFactByName, bw2CommandFactByOpcode } from "./commandFacts";
import { BW2_BASE_LAYOUTS, BW2_OVERLAY_LAYOUTS } from "./commandLayouts";
import { BW2_SCRIPT_MACROS } from "./macros";
import { BW2_COMMAND_RESULT_OPERANDS } from "./workAliases";
import type { RelocationKind } from "./types";
export type CommandDefinition = { opcode: number; widths: readonly (1 | 2 | 4)[]; relative?: Readonly<Record<number, Exclude<RelocationKind, "entry">>>; dispatchId?: number; workOperands?: readonly number[] };
export const BW2_SCRIPT_COMMANDS: Readonly<Record<string, CommandDefinition>> = Object.freeze({
  nop: { opcode: 0x00, widths: [] },
  sleep: { opcode: 0x03, widths: [2] },
  set_flag: { opcode: 0x23, widths: [2] },
  clear_flag: { opcode: 0x24, widths: [2] },
  lock: { opcode: 0x2e, widths: [] },
  unlock: { opcode: 0x2f, widths: [] },
  wait_moment: { opcode: 0x30, widths: [] },
  wait_buttons: { opcode: 0x31, widths: [] },
  wait_last: { opcode: 0x32, widths: [] },
  message_actor: { opcode: 0x3d, widths: [2, 2, 2, 2] },
  set_portrait: { opcode: FIELD_PORTRAIT_OPCODE, widths: [2] },
  close_message: { opcode: 0x3e, widths: [] },
  apply_movement: { opcode: 0x64, widths: [2, 4], relative: { 1: "movement" } },
  wait_movement: { opcode: 0x65, widths: [] },
  join_avenue_shop_menu: { opcode: 0x03f3, widths: [2, 2, 2, 2, 2, 2, 2, 2], dispatchId: 60, workOperands: [0, 1, 2, 3, 4, 5, 6, 7] },
  face_player: { opcode: 0x74, widths: [] },
  list_menu_init_top_left: { opcode: 0xae, widths: BW2_BASE_LAYOUTS[0xae].widths },
  list_menu_add: { opcode: 0xaf, widths: BW2_BASE_LAYOUTS[0xaf].widths },
  list_menu_show: { opcode: 0xb0, widths: BW2_BASE_LAYOUTS[0xb0].widths },
  list_menu_init_top_right: { opcode: 0xb2, widths: BW2_BASE_LAYOUTS[0xb2].widths },
  play_sound: { opcode: 0xa6, widths: [2] },
});

export const BW2_COMPARISON_IDS = { "<": 0, "==": 1, ">": 2, "<=": 3, ">=": 4, "!=": 5 } as const;

// Native overlay 66 handlers use only event work, with no VM operand reads.
export const BW2_OVERLAY_COMMAND_ALIASES: Readonly<Record<number, Readonly<Record<string, CommandDefinition>>>> = {
  66: {
    aspertia_start_petals: { opcode: 0x03e8, widths: [] },
    aspertia_initialize_ending: { opcode: 0x03f3, widths: [] },
  },
};

const layoutNames = new Map<string, CommandDefinition>();
const layoutOpcodes = new Map<number, { name: string; definition: CommandDefinition }>();
for (const [id, layout] of Object.entries(BW2_BASE_LAYOUTS)) {
  const opcode = Number(id);
  let relative: CommandDefinition["relative"];
  if (opcode === 4 || opcode === 0x1e || opcode === 0x1c1) relative = { 0: opcode === 4 ? "call" : opcode === 0x1e ? "jump" : "data" };
  else if (opcode === 0x1f || opcode === 0x20 || opcode === 0x64) relative = { 1: opcode === 0x20 ? "call" : opcode === 0x64 ? "movement" : "jump" };
  const definition: CommandDefinition = { opcode, widths: layout.widths, relative };
  let name = opcode === 2 ? "halt" : opcode === 5 ? "vm_return" : opcode === 0x1f ? "jump_if" : opcode === 0x20 ? "call_if" : opcode === 0x64 ? "apply_movement" : layout.name;
  if (layoutNames.has(name)) name = `cmd_${opcode.toString(16).padStart(4, "0")}`;
  // Numeric aliases avoid any collision between legacy command spellings.
  layoutNames.set(`cmd_${opcode.toString(16).padStart(4, "0")}`, definition);
  if (!layoutNames.has(name)) layoutNames.set(name, definition);
  layoutOpcodes.set(opcode, { name, definition });
}
for (const [name, definition] of Object.entries(BW2_SCRIPT_COMMANDS)) if (definition.dispatchId === undefined) layoutOpcodes.set(definition.opcode, { name, definition });

const macroOpcodes = new Set(Object.values(BW2_SCRIPT_MACROS).flatMap(macro =>
  [...macro.sequence, ...(macro.alternate?.sequence ?? [])].map(command => command.opcode)));

export function bw2ResultCommand(name: string) {
  const command = layoutNames.get(name);
  const resultIndex = command?.opcode === 0x2a ? 0 : command && BW2_COMMAND_RESULT_OPERANDS[command.opcode];
  if (command && resultIndex !== undefined) return { command, resultIndex };
}

export function bw2CommandByName(name: string, imported = false, overlayId?: number): CommandDefinition | undefined {
  if (name === "list_menu_init_tr") name = "list_menu_init_top_right";
  if (name === "list_menu_init_tl") name = "list_menu_init_top_left";
  const fact = bw2CommandFactByName(name);
  if (fact) {
    if (fact.overlayId !== undefined && fact.overlayId !== overlayId && !(fact.overlayId === 60 && overlayId === 58)) return;
    const definition = fact.overlayId !== undefined ? BW2_OVERLAY_LAYOUTS[fact.overlayId]?.[fact.opcode] : BW2_BASE_LAYOUTS[fact.opcode];
    if (definition) return { ...(fact.overlayId === undefined ? layoutOpcodes.get(fact.opcode)?.definition : {}), opcode: fact.opcode, widths: definition.widths, workOperands: fact.workOperands, ...(fact.overlayId !== undefined ? { dispatchId: fact.overlayId } : {}) };
  }
  if (imported && overlayId !== undefined && Object.hasOwn(BW2_OVERLAY_COMMAND_ALIASES[overlayId] ?? {}, name)) return BW2_OVERLAY_COMMAND_ALIASES[overlayId][name];
  if (imported && overlayId !== undefined && /^cmd_[0-9a-f]{4}$/.test(name)) {
    const opcode = parseInt(name.slice(4), 16);
    const layout = BW2_OVERLAY_LAYOUTS[overlayId]?.[opcode];
    if (layout) return { opcode, widths: layout.widths };
  }
  if (Object.hasOwn(BW2_SCRIPT_COMMANDS, name)) return BW2_SCRIPT_COMMANDS[name];
  const layout = layoutNames.get(name);
  return bw2ResultCommand(name)?.command ?? (layout && (imported || macroOpcodes.has(layout.opcode)) ? layout : undefined);
}
export function bw2CommandByOpcode(opcode: number, overlayId?: number): { name: string; definition: CommandDefinition } | undefined {
  if (opcode === 0x03f3 && overlayId === 60) return { name: "join_avenue_shop_menu", definition: BW2_SCRIPT_COMMANDS.join_avenue_shop_menu };
  if (opcode >= 1000 && overlayId !== undefined) {
    const alias = Object.entries(BW2_OVERLAY_COMMAND_ALIASES[overlayId] ?? {}).find(([, command]) => command.opcode === opcode);
    if (alias) return { name: alias[0], definition: alias[1] };
    const layout = BW2_OVERLAY_LAYOUTS[overlayId]?.[opcode], fact = bw2CommandFactByOpcode(opcode, overlayId);
    if (layout) return { name: fact?.name ?? layout.name, definition: { opcode, widths: layout.widths, ...(fact ? { workOperands: fact.workOperands } : {}) } };
  }
  const fact = bw2CommandFactByOpcode(opcode), command = layoutOpcodes.get(opcode);
  return fact && command ? { name: fact.name, definition: { ...command.definition, workOperands: fact.workOperands } } : command;
}
