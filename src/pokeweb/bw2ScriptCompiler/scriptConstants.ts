import { globals, shops } from "./globalScripts";

/** ID labels come from the project. Built-in constants represent fixed BW2 values. */
export type ScriptNameBanks = Partial<Record<"pokedex" | "items" | "moves", readonly string[]>>;

const groups = {
  globals, shops,
  directions: { DIR_UP: 0, DIR_DOWN: 1, DIR_LEFT: 2, DIR_RIGHT: 3 },
  partyCount: { PARTY_COUNT_ALL: 0, PARTY_COUNT_NON_EGGS: 1, PARTY_COUNT_BATTLE_READY: 2 },
  ivFields: { IV_HP: 70, IV_ATTACK: 71, IV_DEFENSE: 72, IV_SPEED: 73, IV_SP_ATTACK: 74, IV_SP_DEFENSE: 75 },
  menuHint: { NO_HINT: 0xffff },
  menuResult: { CANCEL: 0xfffe },
  answers: { ANSWER_YES: 0, ANSWER_NO: 1 },
  difficulty: { DIFFICULTY_EASY: 0, DIFFICULTY_NORMAL: 1, DIFFICULTY_CHALLENGE: 2 },
  types: {
    TYPE_NORMAL: 0, TYPE_FIGHTING: 1, TYPE_FLYING: 2, TYPE_POISON: 3, TYPE_GROUND: 4,
    TYPE_ROCK: 5, TYPE_BUG: 6, TYPE_GHOST: 7, TYPE_STEEL: 8, TYPE_FIRE: 9, TYPE_WATER: 10,
    TYPE_GRASS: 11, TYPE_ELECTRIC: 12, TYPE_PSYCHIC: 13, TYPE_ICE: 14, TYPE_DRAGON: 15, TYPE_DARK: 16,
  },
  trainerBattle: { TRAINER_BATTLE_CONTINUE_ON_LOSS: 1 },
  wildBattle: {
    WILD_BATTLE_LEGENDARY: 0x0001,
    WILD_BATTLE_RETRY_UNTIL_CAUGHT: 0x0100,
    WILD_BATTLE_LEGENDARY_RETRY: 0x0101,
  },
  textBank: { CURRENT_TEXT_BANK: 0x0400 },
  actors: { ACTOR_COMPANION: 254, ACTOR_PLAYER: 255 },
} as const;

type ConstantGroup = keyof typeof groups;
type ConstantUse = { operand?: number; group: ConstantGroup; context?: string };
const uses: Readonly<Record<string, readonly ConstantUse[]>> = {
  poke_party_get_count: [{ operand: 1, group: "partyCount" }],
  actor_set_g_pos: [{ operand: 0, group: "actors" }, { operand: 4, group: "directions" }],
  map_change_core: [{ operand: 4, group: "directions" }],
  warp_to: [{ operand: 4, group: "directions" }],
  player_get_dir: [{ group: "directions", context: "Facing result" }],
  poke_party_set_iv: [{ operand: 1, group: "ivFields" }],
  list_menu_add: [{ operand: 1, group: "menuHint" }, { operand: 2, group: "menuResult" }],
  list_menu_show: [{ group: "menuResult", context: "B-button result" }],
  ask: [{ group: "answers", context: "Choice result" }],
  yes_no_win: [{ group: "answers", context: "Choice result" }],
  game_get_difficulty: [{ group: "difficulty", context: "Difficulty result" }],
  word_set_poke_type_name: [{ operand: 1, group: "types" }],
  poke_party_get_types: [{ group: "types", context: "Type results" }],
  poke_party_get_hidden_power_type: [{ group: "types", context: "Type result" }],
  call_trainer_battle: [{ operand: 2, group: "trainerBattle" }],
  call_wild_battle_ex: [{ operand: 3, group: "wildBattle" }],
  message_actor: [{ operand: 0, group: "textBank" }],
  msg_actor_ex: [{ operand: 0, group: "textBank" }, { operand: 2, group: "actors" }],
  apply_movement: [{ operand: 0, group: "actors" }],
  move_actor: [{ operand: 0, group: "actors" }],
  move_together: [{ operand: 0, group: "actors" }, { operand: 2, group: "actors" }],
  say_and_close: [{ operand: 1, group: "actors" }],
  say_no_wait: [{ operand: 1, group: "actors" }],
  open_shop: [{ operand: 0, group: "shops" }],
  rt_call_global: [{ operand: 0, group: "globals" }],
  rt_call_global_async: [{ operand: 0, group: "globals" }],
  say: [{ operand: 1, group: "actors" }],
};

export const BW2_SCRIPT_CONSTANTS: ReadonlyMap<string, number> = new Map(Object.values(groups).flatMap(Object.entries));

export function bw2CommandConstants(command: string) {
  return (uses[command] ?? []).map(({ group, ...use }) => ({ ...use, values: Object.entries(groups[group]) }));
}

type Kind = "SPECIES" | "MOVE" | "ITEM";
const kinds: Record<string, Record<number, Kind>> = {
  word_set_poke_species: { 1: "SPECIES" },
  word_set_poke_species_with_article: { 1: "SPECIES" },
  pv_play: { 0: "SPECIES" },
  call_pokemon_preview: { 0: "SPECIES" },
  poke_party_get_count_by_species: { 0: "SPECIES" },
  poke_add: { 0: "SPECIES", 9: "MOVE", 10: "MOVE", 11: "MOVE", 12: "MOVE" },
  poke_add_raw: { 1: "SPECIES", 10: "MOVE", 11: "MOVE", 12: "MOVE", 13: "MOVE" },
  poke_party_add: { 1: "SPECIES" },
  poke_party_find: { 0: "SPECIES" },
  poke_party_find_ex: { 0: "SPECIES" },
  poke_party_add_egg: { 1: "SPECIES" },
  poke_party_add_n_poke: { 1: "SPECIES" },
  poke_party_add_ex: { 1: "SPECIES", 7: "ITEM" },
  box_add: { 1: "SPECIES" },
  box_add_ex: { 1: "SPECIES", 7: "ITEM" },
  call_wild_battle: { 0: "SPECIES" },
  call_wild_battle_ex: { 0: "SPECIES" },
  word_set_move_name: { 1: "MOVE" },
  poke_party_learn_move: { 2: "MOVE" },
  poke_party_has_move: { 1: "MOVE" },
  poke_party_has_move_any: { 1: "MOVE" },
  word_set_item_name: { 1: "ITEM" },
  word_set_item_name_ex: { 1: "ITEM" },
  word_set_item_name_with_article: { 1: "ITEM" },
  word_set_tm_move_name: { 1: "ITEM" },
  word_set_item_pocket_name: { 1: "ITEM" },
  say_cry: { 0: "SPECIES" },
  give_item_unchecked: { 0: "ITEM" },
  give_item_unchecked_wait: { 0: "ITEM" },
  give_item_wait: { 0: "ITEM" },
  receive_item: { 0: "ITEM" },
  receive_item_wait: { 0: "ITEM" },
  give_funfest_item: { 0: "ITEM" },
  give_item: { 0: "ITEM" },
  give_item_once: { 0: "ITEM" },
  item_add: { 0: "ITEM" },
  item_sub: { 0: "ITEM" },
  item_check_space: { 0: "ITEM" },
  item_check_count: { 0: "ITEM" },
  item_get_count: { 0: "ITEM" },
  item_is_tmhm: { 0: "ITEM" },
  item_get_pocket: { 0: "ITEM" },
};

function identifier(label: string): string {
  return label
    .replace(/♀/g, "_F")
    .replace(/♂/g, "_M")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/['’]/g, "")
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
}

const nameBankKeys = { SPECIES: "pokedex", ITEM: "items", MOVE: "moves" } as const;

function bankConstantNames(kind: Kind, data: readonly string[] = []): Map<number, string> {
  const names = new Map<number, string>(), counts = new Map<string, number>();
  data.forEach((label, id) => {
    if (!label || id >= 0x4000 || /VAR\(|\\/.test(label)) return;
    const name = identifier(label);
    if (!name || /^\d+$/.test(name)) return;
    names.set(id, name);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  });
  for (const [id, name] of names) {
    names.set(id, kind + "_" + name + (counts.get(name)! > 1 ? "__" + id : ""));
  }
  return names;
}

export function bw2RomScriptConstants(banks?: ScriptNameBanks): ReadonlyMap<string, number> {
  const constants = new Map<string, number>();
  for (const kind of Object.keys(nameBankKeys) as Kind[]) {
    for (const [id, name] of bankConstantNames(kind, banks?.[nameBankKeys[kind]])) constants.set(name, id);
  }
  return constants;
}

export function scriptConstants(banks?: ScriptNameBanks) {
  const declarations = new Map<string, number>();
  const labels = new Map<Kind, Map<number, string>>();
  function literal(command: string, index: number, value: number): string | undefined {
    const use = uses[command]?.find(use => use.operand === index);
    const constant = use && Object.entries(groups[use.group]).find(([, code]) => code === value)?.[0];
    if (constant) return constant;
    const kind = kinds[command]?.[index];
    if (!banks || !kind || value <= 0 || value >= 0x4000) return;
    if (!labels.has(kind)) labels.set(kind, bankConstantNames(kind, banks[nameBankKeys[kind]]));
    const name = labels.get(kind)!.get(value);
    if (!name) return;
    declarations.set(name, value);
    return name;
  }
  return { literal, declarations };
}
