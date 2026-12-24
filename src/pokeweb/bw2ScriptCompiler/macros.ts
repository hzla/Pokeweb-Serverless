import { POKE_ADD_DEFAULT, POKE_ADD_NATURES, POKE_ADD_OPCODE } from "../pokeAddContract";

/** High-level spellings for verified, fixed BW2 command sequences.
 * Numbers in the template are encoded operands; strings name macro keywords.
 * Keep the original work/literal setter opcode, even for constant arguments. */
type MacroSequence = readonly { opcode: number; args: readonly (number | string)[]; widths?: readonly (1 | 2 | 4)[] }[];

export type Bw2ScriptMacro = {
  description: string;
  note?: string;
  result?: string;
  menu?: boolean;
  parameters: readonly { name: string; description: string; literalOnly?: boolean; movementTarget?: boolean; optional?: boolean; defaultValue?: number; literalRange?: readonly [number, number]; aliases?: Readonly<Record<string, number>> }[];
  sequence: MacroSequence;
  alternate?: { parameter: string; sequence: MacroSequence };
  allowTrailingKeywords?: boolean;
};
const giftIvs = ["hp_iv", "attack_iv", "defense_iv", "speed_iv", "sp_attack_iv", "sp_defense_iv"];
const giftMoves = ["move_1", "move_2", "move_3", "move_4"];
const giftSlots = [0x8000, 0x8001, 0x8002, 0x8003, 0x8004, 0x8005, 0x8006];
export const GIVE_ITEM_ONCE_GLOBAL = 2800;

export const BW2_SCRIPT_MACROS: Readonly<Record<string, Bw2ScriptMacro>> = {
  poke_add: {
    description: "Give a customized Pokémon. If the party is full, send the same Pokémon to the PC.",
    note: "Returns 1 for party, 2 for PC, or 0 if delivery fails. Omitted nature, IVs, and moves use the game’s generated values. Applying this command installs its BW2 runtime.",
    result: "delivery",
    parameters: [
      { name: "species", description: "Species ID or a SPECIES_ constant. Form is the standard form.", literalRange: [1, 649] },
      { name: "level", description: "Gift level from 1 to 100.", literalRange: [1, 100] },
      { name: "nature", description: "Nature from 0 to 24 or a name such as :adamant.", aliases: POKE_ADD_NATURES, optional: true, defaultValue: POKE_ADD_DEFAULT, literalRange: [0, 24] },
      ...giftIvs.map(name => ({ name, description: "Individual value from 0 to 31.", optional: true, defaultValue: POKE_ADD_DEFAULT, literalRange: [0, 31] as const })),
      ...giftMoves.map(name => ({ name, description: "Move ID or MOVE_ constant. Use 0 to clear the slot.", optional: true, defaultValue: POKE_ADD_DEFAULT, literalRange: [0, 559] as const })),
    ],
    sequence: [{ opcode: POKE_ADD_OPCODE, args: ["delivery", "species", "level", "nature", ...giftIvs, ...giftMoves] }],
  },
  say: {
    description: "Show dialogue, wait for confirmation, and close the balloon.",
    note: "Uses the current map’s story bank. Use say 2, actor: 3 for a specific speaker. When actor is omitted, the interaction sound plays and the NPC being spoken to faces the player.",
    allowTrailingKeywords: true,
    parameters: [
      { name: "message", description: "Message ID, double-quoted text, or a work variable containing the ID." },
      { name: "actor", optional: true, description: "Overworld Object ID or a work variable containing it. Defaults to the NPC in the current interaction." },
    ],
    alternate: {
      parameter: "actor",
      sequence: [
        { opcode: 0x3c, args: [0x0400, "message", "actor", 0, 0] },
        { opcode: 0x32, args: [] },
        { opcode: 0x3f, args: [] },
      ],
    },
    sequence: [
      { opcode: 0xa6, args: [0x0547] },
      { opcode: 0x74, args: [] },
      { opcode: 0x3d, args: [0x0400, "message", 0, 0] },
      { opcode: 0x32, args: [] },
      { opcode: 0x3e, args: [] },
    ],
  },
  announce: {
    description: "Show a system message, wait for confirmation, and close it.",
    note: "Uses the current map’s story bank. Useful for triggers and map-entry scenes without an NPC speaker.",
    parameters: [
      { name: "message", description: "Message ID or double-quoted text.", literalOnly: true, literalRange: [0, 0x3fff] },
    ],
    sequence: [
      { opcode: 0x34, args: ["message", 0] },
      { opcode: 0x32, args: [] },
      { opcode: 0x36, args: [] },
    ],
  },
  move_actor: {
    description: "Run one actor’s movement list and wait for it to finish.",
    note: "Use separate apply_movement commands followed by one wait_movement when actors should move together.",
    parameters: [
      { name: "actor", description: "Overworld Object ID, ACTOR_PLAYER, ACTOR_COMPANION, or a work variable." },
      { name: "movement", description: "Symbolic movement label, such as :path.", movementTarget: true },
    ],
    sequence: [
      { opcode: 0x64, args: ["actor", "movement"], widths: [2, 4] },
      { opcode: 0x65, args: [] },
    ],
  },
  warp_to: {
    description: "Fade to black, move the player to a destination tile, and fade back in.",
    note: "Coordinates use the destination zone’s grid. Height defaults to 0 and facing defaults to DIR_DOWN.",
    allowTrailingKeywords: true,
    parameters: [
      { name: "zone", description: "Destination zone header ID.", literalOnly: true },
      { name: "x", description: "East/west grid coordinate.", literalOnly: true },
      { name: "z", description: "North/south grid coordinate.", literalOnly: true },
      { name: "height", description: "Destination elevation.", literalOnly: true, optional: true, defaultValue: 0 },
      { name: "facing", description: "Facing direction from DIR_UP through DIR_RIGHT.", literalOnly: true, optional: true, defaultValue: 1, literalRange: [0, 3] },
    ],
    sequence: [
      { opcode: 0x1a4, args: [] },
      { opcode: 0x1a7, args: [] },
      { opcode: 0xc4, args: ["zone", "x", "height", "z", "facing"] },
      { opcode: 0x1a3, args: [] },
      { opcode: 0x1a7, args: [] },
    ],
  },
  ask: {
    description: "Face the player, display a question from the current story bank, wait for a Yes/No choice, and close the balloon.",
    note: "Assign the result to a variable with player_choice = ask message: 2. Yes writes 0 and No writes 1.",
    result: "choice",
    parameters: [{ name: "message", description: "Message ID or double-quoted question text." }],
    sequence: [
      { opcode: 0x74, args: [] },
      { opcode: 0x3d, args: [0x0400, "message", 0, 0] },
      { opcode: 0x47, args: ["choice"] },
      { opcode: 0x3f, args: [] },
    ],
  },
  choose: {
    description: "Display a question and a list of custom options from the current story text bank.",
    note: "Use choice = choose message: 2, options: [3, 4], cancel: 5. Options return 1, 2, and so on. The optional Cancel row returns 64507. Pressing B returns 65534.",
    result: "choice",
    menu: true,
    parameters: [
      { name: "message", description: "Message ID or double-quoted text for the question." },
      { name: "cancel", optional: true, description: "Optional message ID or double-quoted label for a visible Cancel row. Pressing B also cancels." },
    ],
    sequence: [
      { opcode: 0x3d, args: [0x0400, "message", 0, 0] },
      { opcode: 0xb2, args: [31, 5, 0, 1, "choice"], widths: [1, 1, 2, 1, 2] },
      { opcode: 0xb0, args: [] },
      { opcode: 0x3f, args: [] },
    ],
  },
  read_sign: {
    description: "Record the sign-reading action, play the interaction sound, display a sign from the current story bank, and close its window.",
    note: "Retains the original sign action-log operands (17, 0). Does not lock actors or terminate the event. The sidebar uses the standard dialogue preview; alternate sign frames are not simulated.",
    parameters: [
      { name: "message", description: "Sign message ID, double-quoted text, or a work variable containing the ID." },
      { name: "style", description: "Literal sign-window style: :info (0), :town (1), :post (2), or :road (3). Numeric values and constants are also accepted; this operand does not read a work variable.", literalOnly: true, aliases: { info: 0, town: 1, post: 2, road: 3 } },
    ],
    sequence: [
      { opcode: 0x276, args: [17, 0] },
      { opcode: 0xa6, args: [0x0547] },
      { opcode: 0x43, args: ["message", "style"] },
      { opcode: 0x44, args: [] },
    ],
  },
  give_item: {
    description: "Give an item through global script 2805, including its bag-capacity handling and confirmation. Save and restore shared parameter slots 0 and 1 around the call.",
    note: "Retains work_set opcode 0x002a and the original setter order. Work arguments are read in that order; shared parameter values are restored in reverse order. This is distinct from the item-success presentation helper.",
    parameters: [
      { name: "item", description: "Item ID to award. Literal below 0x4000, named constant, or bound runtime work variable." },
      { name: "quantity", description: "Number of items to award. Literal below 0x4000, constant, or bound runtime work variable." },
    ],
    sequence: [
      { opcode: 0x09, args: [0x8000] },
      { opcode: 0x09, args: [0x8001] },
      { opcode: 0x2a, args: [0x8000, "item"] },
      { opcode: 0x2a, args: [0x8001, "quantity"] },
      { opcode: 0x1c, args: [2805] },
      { opcode: 0x0a, args: [0x8001] },
      { opcode: 0x0a, args: [0x8000] },
    ],
  },
  give_item_once: {
    description: "Give an item once per flag. The NPC uses before_msg and after_msg on the first visit and repeat_msg on later visits.",
    note: "Saves shared slots 0–6, passes the current text bank to global script 2800 and restores the slots. In BW2 the flag gets set even if the Bag is full. For a retry, check item_check_space first. Keep lock and finish_interaction around the macro.",
    allowTrailingKeywords: true,
    parameters: [
      { name: "item", description: "Item ID, ITEM_ constant or work variable." },
      { name: "quantity", description: "Number of items to give." },
      { name: "flag", description: "Use an unused saved flag for a new gift. The game checks and sets this flag." },
      { name: "before_msg", description: "Message ID or quoted text shown before the item is offered." },
      { name: "after_msg", description: "Message ID or quoted text shown after the gift attempt." },
      { name: "repeat_msg", description: "Message ID or quoted text shown when the flag is already set." },
    ],
    sequence: [
      ...giftSlots.map(slot => ({ opcode: 0x09, args: [slot] })),
      { opcode: 0x2a, args: [0x8000, "item"] },
      { opcode: 0x2a, args: [0x8001, "quantity"] },
      { opcode: 0x2a, args: [0x8002, "flag"] },
      { opcode: 0x2a, args: [0x8003, "before_msg"] },
      { opcode: 0x2a, args: [0x8004, "after_msg"] },
      { opcode: 0x2a, args: [0x8005, "repeat_msg"] },
      { opcode: 0xcc, args: [0x8006] },
      { opcode: 0x1c, args: [GIVE_ITEM_ONCE_GLOBAL] },
      ...[...giftSlots].reverse().map(slot => ({ opcode: 0x0a, args: [slot] })),
    ],
  },
  finish_interaction: {
    description: "Perform the script completion check, unlock actors, and halt this script VM.",
    note: "Ends the event, including when invoked from a helper; it does not return to the caller. Keep it after message and movement cleanup. The completion check is not a one-frame delay.",
    parameters: [],
    sequence: [
      { opcode: 0x30, args: [] },
      { opcode: 0x2f, args: [] },
      { opcode: 0x02, args: [] },
    ],
  },
  stop_companion_following: {
    description: "End the trainer companion's following state through global script 10536. Save and restore shared parameter slots 0 and 1 around the call.",
    note: "Retains work_set opcode 0x002a and the original setter order, with reverse-order parameter restoration. The movement keyword is an actor behavior code, separate from a movement-list label.",
    parameters: [
      { name: "script", description: "Interaction script ID assigned to the released companion. Literal below 0x4000, constant, or bound work variable." },
      { name: "movement", description: "Actor movement behavior assigned to the released companion; :none means no autonomous movement (0). Other codes may be numeric, constant, or bound work values.", aliases: { none: 0 } },
    ],
    sequence: [
      { opcode: 0x09, args: [0x8000] },
      { opcode: 0x09, args: [0x8001] },
      { opcode: 0x2a, args: [0x8000, "script"] },
      { opcode: 0x2a, args: [0x8001, "movement"] },
      { opcode: 0x1c, args: [10536] },
      { opcode: 0x0a, args: [0x8001] },
      { opcode: 0x0a, args: [0x8000] },
    ],
  },
};
export function bw2ScriptMacroSequence(macro: Bw2ScriptMacro, args: Readonly<Record<string, unknown>>): MacroSequence {
  const alternate = macro.alternate;
  return alternate && Object.hasOwn(args, alternate.parameter) ? alternate.sequence : macro.sequence;
}

export function bw2ScriptMacroArgumentOrder(macro: Bw2ScriptMacro): string[] {
  const names = macro.parameters.map(parameter => parameter.name);
  if (macro.menu) names.splice(1, 0, "options");
  return names;
}

export function bw2ScriptMacroByName(name: string): Bw2ScriptMacro | undefined {
  if (name === "talk") return BW2_SCRIPT_MACROS.say;
  return Object.hasOwn(BW2_SCRIPT_MACROS, name) ? BW2_SCRIPT_MACROS[name] : undefined;
}
