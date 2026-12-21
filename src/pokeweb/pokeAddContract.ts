export const POKE_ADD_OPCODE = 0x02eb;
export const POKE_ADD_WIDTHS = [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2] as const;
export const POKE_ADD_DEFAULT = 0x3fff;

export const POKE_ADD_NATURES = Object.fromEntries([
  "hardy", "lonely", "brave", "adamant", "naughty", "bold", "docile", "relaxed", "impish",
  "lax", "timid", "hasty", "serious", "jolly", "naive", "modest", "mild", "quiet",
  "bashful", "rash", "calm", "gentle", "sassy", "careful", "quirky",
].map((name, index) => [name, index]));
