/** IDs used by retail BW2. These are names for the call operands, not new opcodes. */
export const globals = {
  GLOBAL_PROMPT_SAVE: 2003,
  GLOBAL_DISCONNECT: 2004,
  GLOBAL_SYSTEM_MESSAGE_22: 2005,
  GLOBAL_LINK_ENTRY_MOVEMENT: 2105,
  GLOBAL_LINK_EXIT_MOVEMENT: 2106,
  GLOBAL_MOVE_SERVICE: 2280,
  GLOBAL_TEACH_MOVE: 2288,
  GLOBAL_GIVE_ITEM_ONCE: 2800,
  GLOBAL_GIVE_ITEM_UNCHECKED: 2801,
  GLOBAL_GIVE_ITEM_UNCHECKED_WAIT: 2802,
  GLOBAL_BAG_FULL: 2803,
  GLOBAL_BAG_FULL_WAIT: 2804,
  GLOBAL_GIVE_ITEM: 2805,
  GLOBAL_GIVE_ITEM_WAIT: 2806,
  GLOBAL_RECEIVE_ITEM_WAIT: 2807,
  GLOBAL_ITEM_FANFARE: 2808,
  GLOBAL_ITEM_PLAYER_SEQUENCE: 2810,
  GLOBAL_RECEIVE_ITEM: 2814,
  GLOBAL_FUNFEST_ITEM: 2816,
  GLOBAL_OPEN_SHOP: 10110,
  GLOBAL_TEAM_RESTRICTION: 10260,
  GLOBAL_PLAYER_AND_NPC_MOVEMENT: 10295,
  GLOBAL_SUBWAY_5: 10334,
  GLOBAL_SUBWAY_6: 10335,
  GLOBAL_SUBWAY_7: 10336,
  GLOBAL_SUBWAY_8: 10337,
  GLOBAL_SUBWAY_10: 10339,
  GLOBAL_SUBWAY_16: 10345,
  GLOBAL_SUBWAY_17: 10346,
  GLOBAL_SUBWAY_18: 10347,
  GLOBAL_POKEDEX_EVALUATION: 10380,
  GLOBAL_POKEDEX_EVALUATION_ALT: 10381,
  GLOBAL_NATIONAL_DEX_EVALUATION: 10382,
  GLOBAL_POSTMAN: 10395,
  GLOBAL_DREAM_WORLD_FURNITURE: 10446,
  GLOBAL_GIVE_MUSICAL_PROP: 10466,
  GLOBAL_START_COMPANION: 10535,
  GLOBAL_STOP_COMPANION: 10536,
};

export const shops = {
  SHOP_BADGE_MART: 255, SHOP_BP_ITEMS: 254, SHOP_BP_TMS: 253,
  SHOP_TUTOR_DRIFTVEIL: 246, SHOP_TUTOR_LENTIMAS: 245, SHOP_TUTOR_HUMILAU: 244, SHOP_TUTOR_NACRENE: 243,
};

export const globalNames = new Map(Object.entries(globals).map(([name, id]) => [id, name]));
export const globalName = (id: number) => globalNames.get(id);
export type GlobalContext = { verified: ReadonlySet<number>; pickupRoutine?: number };

type Instruction = { opcode: number; offset: number; next: number; args: number[]; targets: Map<number, number> };
type Argument = { command: string; index: number };

/** Walk back through straight-line setup and unconditional jumps. At a
 * join every incoming path must supply the argument. Never propagate a
 * meaning across calls, conditional uses, loops or a second entry point. */
export function globalArgumentUses(instructions: ReadonlyMap<number, Instruction>, roots: ReadonlySet<number>,
  context?: GlobalContext): Map<number, Argument> {
  const uses = new Map<number, Argument>();
  const incoming = new Map<number, Instruction[]>();
  const edge = (to: number, from: Instruction) => {
    const list = incoming.get(to) ?? [];
    list.push(from);
    incoming.set(to, list);
  };
  for (const inst of instructions.values()) {
    if (![2, 5, 0x1d, 0x1e].includes(inst.opcode)) edge(inst.next, inst);
    for (const to of inst.targets.values()) edge(to, inst);
  }

  function setters(call: Instruction, slot: number) {
    const pending = [call.offset], seen = new Set<number>();
    const found: Instruction[] = [];
    while (pending.length) {
      const cursor = pending.pop()!;
      const previous = incoming.get(cursor);
      if (roots.has(cursor) || seen.has(cursor) || !previous) return [];
      seen.add(cursor);
      for (const inst of previous) {
        if (inst.opcode === 0x1e) { pending.push(inst.offset); continue; }
        if (![0x28, 0x29, 0x2a, 0xcc].includes(inst.opcode)) return [];
        const [dest, value] = inst.args;
        if (dest === slot) {
          if ((inst.opcode === 0x28 || inst.opcode === 0x2a) && value < 0x4000) found.push(inst);
          continue;
        }
        if (dest < slot || dest > slot + 6 || (inst.opcode !== 0x28 && value === slot)) return [];
        pending.push(inst.offset);
      }
    }
    return found;
  }

  for (const call of instructions.values()) {
    const pickup = call.opcode === 4 && context?.pickupRoutine !== undefined && call.targets.get(0) === context.pickupRoutine;
    const id = call.args[0];
    if (!pickup && (call.opcode !== 0x1c || (context && !context.verified.has(id)))) continue;
    const command = !pickup && id === globals.GLOBAL_OPEN_SHOP ? "open_shop" : "give_item";
    const slot = pickup ? 0x800c :
      [2800, 2801, 2802, 2805, 2806, 2807, 2814, 2816, 10110].includes(id) ? 0x8000 :
      [2803, 2804, 2808].includes(id) ? 0x8008 : undefined;
    if (slot === undefined) continue;
    for (const setter of setters(call, slot)) uses.set(setter.offset, { command, index: 0 });
    if (!pickup && id === globals.GLOBAL_GIVE_ITEM_ONCE) {
      for (const setter of setters(call, 0x8002)) uses.set(setter.offset, { command: "give_item_once", index: 2 });
    }
  }
  return uses;
}
