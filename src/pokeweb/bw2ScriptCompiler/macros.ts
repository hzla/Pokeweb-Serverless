import { globals } from "./globalScripts";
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
export const GIVE_ITEM_ONCE_GLOBAL = globals.GLOBAL_GIVE_ITEM_ONCE;

type Parameter = Bw2ScriptMacro["parameters"][number];
const item = { name: "item", description: "Item ID, ITEM_ constant or work containing the item ID." };
const quantity = { name: "quantity", description: "Number of items to give." };
const message = { name: "message", description: "Story message ID, quoted text or work containing the message ID." };
const actor = { name: "actor", description: "Speaker’s overworld Object ID or a work containing it." };

function sharedCall(id: number, description: string, parameters: Parameter[], saved = parameters.length): Bw2ScriptMacro {
  const slots = giftSlots.slice(0, saved);
  const result = parameters.length === 0 ? "status" : undefined;
  return {
    description, parameters, result, allowTrailingKeywords: true,
    note: `Calls global script ${id}. Saves and restores ${saved} shared parameter slot${saved === 1 ? "" : "s"}.` +
      (result ? " Copies the status from slot 0 before restoring the slots." : " Arguments are loaded in slot order."),
    sequence: [
      ...slots.map(slot => ({ opcode: 9, args: [slot] })),
      ...parameters.map((param, i) => ({ opcode: 0x2a, args: [slots[i], param.name] })),
      { opcode: 0x1c, args: [id] },
      ...(result ? [{ opcode: 0x2a, args: [result, 0x8000] }] : []),
      ...slots.reverse().map(slot => ({ opcode: 10, args: [slot] })),
    ],
  };
}

export function macroGlobalId(macro: Bw2ScriptMacro | undefined): number | undefined {
  const id = macro?.sequence.find(step => step.opcode === 0x1c)?.args[0];
  return typeof id === "number" ? id : undefined;
}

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
  say_cry: {
    description: "Face the player, play a Pokémon’s cry and show dialogue. Wait for the cry and player input before closing the balloon.",
    parameters: [{ name: "species", description: "Species ID or SPECIES_ constant. Uses form 0." }, message],
    allowTrailingKeywords: true,
    sequence: [
      { opcode: 0xa6, args: [0x547] }, { opcode: 0x74, args: [] },
      { opcode: 0xab, args: ["species", 0] }, { opcode: 0x3d, args: [0x400, "message", 0, 0] },
      { opcode: 0xac, args: [] }, { opcode: 0x32, args: [] }, { opcode: 0x3e, args: [] },
    ],
  },
  show_info: {
    description: "Play the interaction sound, show a style 2 info box, wait for input and close it.",
    parameters: [{ name: "message", description: "Message ID or double-quoted text.", literalOnly: true, literalRange: [0, 0x3fff] }],
    sequence: [
      { opcode: 0xa6, args: [0x547] }, { opcode: 0x38, args: ["message", 2], widths: [2, 1] },
      { opcode: 0x32, args: [] }, { opcode: 0x39, args: [] },
    ],
  },
  say_and_close_all: {
    description: "Show dialogue from the current speaker, wait for input and close all message windows. Leaves the NPC facing the same direction.",
    parameters: [message],
    sequence: [{ opcode: 0x3d, args: [0x400, "message", 0, 0] }, { opcode: 0x32, args: [] }, { opcode: 0x3f, args: [] }],
  },
  say_and_close: {
    description: "Show the specified NPC’s dialogue, wait for input and close only the current balloon.",
    parameters: [message, actor], allowTrailingKeywords: true,
    sequence: [{ opcode: 0x3c, args: [0x400, "message", "actor", 0, 0] }, { opcode: 0x32, args: [] }, { opcode: 0x3e, args: [] }],
  },
  say_no_wait: {
    description: "Show the specified NPC’s dialogue and close all message windows without an extra wait_last command.",
    parameters: [message, actor], allowTrailingKeywords: true,
    sequence: [{ opcode: 0x3c, args: [0x400, "message", "actor", 0, 0] }, { opcode: 0x3f, args: [] }],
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
    note: "Use move_together for two actors. For larger groups, call apply_movement for each actor before one wait_movement.",
    parameters: [
      { name: "actor", description: "Overworld Object ID, ACTOR_PLAYER, ACTOR_COMPANION, or a work variable." },
      { name: "movement", description: "Symbolic movement label, such as :path.", movementTarget: true },
    ],
    sequence: [
      { opcode: 0x64, args: ["actor", "movement"], widths: [2, 4] },
      { opcode: 0x65, args: [] },
    ],
  },
  move_together: {
    description: "Start two movement lists and wait once for both actors to finish.",
    note: "Use separate apply_movement commands and one wait_movement for larger groups.",
    parameters: [
      { name: "actor", description: "First Object ID or ACTOR_PLAYER." },
      { name: "movement", description: "First movement label.", movementTarget: true },
      { name: "other_actor", description: "Second Object ID or ACTOR_PLAYER." },
      { name: "other_movement", description: "Second movement label.", movementTarget: true },
    ],
    sequence: [
      { opcode: 0x64, args: ["actor", "movement"], widths: [2, 4] },
      { opcode: 0x64, args: ["other_actor", "other_movement"], widths: [2, 4] },
      { opcode: 0x65, args: [] },
    ],
  },
  pan_camera: {
    description: "Detach the camera from the player, move it to a target and wait for the move to finish.",
    note: "Coordinates are raw camera units. Use return_camera afterwards to restore player tracking.",
    parameters: [
      { name: "pitch", description: "First camera angle in game units.", literalOnly: true },
      { name: "yaw", description: "Second camera angle in game units.", literalOnly: true },
      { name: "distance", description: "Raw camera distance.", literalOnly: true },
      ...["x", "y", "z"].map(name => ({ name, description: "Raw 32-bit target coordinate. One horizontal tile is 65536 units.", literalOnly: true })),
      { name: "frames", description: "Duration of the move in frames.", literalOnly: true },
    ],
    allowTrailingKeywords: true,
    sequence: [
      { opcode: 0x13f, args: [] }, { opcode: 0x141, args: [] },
      { opcode: 0x143, args: ["pitch", "yaw", "distance", "x", "y", "z", "frames"], widths: [2, 2, 4, 4, 4, 4, 2] },
      { opcode: 0x145, args: [] },
    ],
  },
  return_camera: {
    description: "Move the camera back to its default position, wait, reattach it to the player and end camera control.",
    parameters: [{ name: "frames", description: "Return time in frames.", literalOnly: true }],
    sequence: [{ opcode: 0x147, args: ["frames"] }, { opcode: 0x145, args: [] }, { opcode: 0x142, args: [] }, { opcode: 0x140, args: [] }],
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
  open_shop: sharedCall(globals.GLOBAL_OPEN_SHOP, "Open a mart, BP counter or move tutor. The shop ID selects the inventory and currency.", [
    { name: "shop", description: "Shop selector such as SHOP_BP_ITEMS, SHOP_BP_TMS or SHOP_BADGE_MART. Ordinary marts use numeric IDs." },
    { name: "dialogue_mode", description: "0 skips the greeting, 1 plays it and 2 also selects the alternate mart introduction. BP counters treat 1 and 2 alike." },
  ]),
  give_item_unchecked: sharedCall(globals.GLOBAL_GIVE_ITEM_UNCHECKED, "Attempt to add an item without checking Bag space. Use item_check_space first. Uses pocket message 10.", [item, quantity]),
  give_item_unchecked_wait: sharedCall(globals.GLOBAL_GIVE_ITEM_UNCHECKED_WAIT, "Attempt to add an item without checking Bag space. Wait for confirmation on pocket message 11.", [item, quantity]),
  give_item_wait: sharedCall(globals.GLOBAL_GIVE_ITEM_WAIT, "Check Bag space, give the item if it fits and wait for confirmation on the final message.", [item, quantity]),
  receive_item: sharedCall(globals.GLOBAL_RECEIVE_ITEM, "Show a received item, check space and send a wireless beacon request on success. Uses pocket message 10. Leaves the space check in script_result.", [item, quantity]),
  receive_item_wait: sharedCall(globals.GLOBAL_RECEIVE_ITEM_WAIT, "Show a received item and send a wireless beacon request on success. Wait on the last message. Leaves the space check in script_result.", [item, quantity]),
  give_funfest_item: sharedCall(globals.GLOBAL_FUNFEST_ITEM, "Broadcast the item for a Funfest mission and attempt to add one. Uses the special event messages.", [item]),
  explain_team_restriction: sharedCall(globals.GLOBAL_TEAM_RESTRICTION, "Show the battle regulation message and identify the affected Pokémon.", [
    { name: "restriction", description: "Regulation result code used to select the message and Pokémon." },
  ]),
  prompt_save: sharedCall(globals.GLOBAL_PROMPT_SAVE, "Ask the player to save. Returns 0 on success and 1 on cancellation or failure.", [], 6),
  disconnect: sharedCall(globals.GLOBAL_DISCONNECT, "Check communication status and disconnect if needed. Returns 0 if already offline and 1 if the player declines.", [], 1),
  start_companion_following: sharedCall(globals.GLOBAL_START_COMPANION, "Pair a companion with the player and keep the companion across map changes unless one is already active.", [
    { name: "actor", description: "Overworld Object ID passed to actor_pair_set." },
    { name: "partner", description: "Second actor_pair_set selector. Preserve the original partner value when editing a team." },
    { name: "mode", description: "Third actor_pair_set setting. Retail scripts use 0 or 1." },
    { name: "trainer", description: "Trainer ID used for the partner team." },
    { name: "script", description: "Interaction script ID assigned to the companion." },
  ]),
  give_musical_prop: {
    description: "Give a Pokémon Musical prop using global script 10466.",
    note: "Writes script_temp_0 and script_temp_1 directly. The global locks actors and displays the award.",
    parameters: [
      { name: "prop", description: "Musical prop ID.", literalOnly: true },
      { name: "mode", description: "1 selects message 28. Other values use message 27 and wait for input.", literalOnly: true },
    ],
    sequence: [{ opcode: 0x28, args: [0x8008, "prop"] }, { opcode: 0x28, args: [0x8009, "mode"] }, { opcode: 0x1c, args: [globals.GLOBAL_GIVE_MUSICAL_PROP] }],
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
