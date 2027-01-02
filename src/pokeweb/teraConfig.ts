import { readU16, readU32, writeU16 } from "../nds/binary";

export const TERA_TYPES = [
  "Normal", "Fighting", "Flying", "Poison", "Ground", "Rock", "Bug", "Ghost", "Steel",
  "Fire", "Water", "Grass", "Electric", "Psychic", "Ice", "Dragon", "Dark", "Fairy",
];

// ServerDisplay_SetMessage selects player, wild or trainer from each triplet.
export const TERA_BATTLE_MESSAGES = [
  "VAR(258, 0) is storing energy!",
  "The wild VAR(258, 0)\\nis storing energy!",
  "The opposing VAR(258, 0)\\nis storing energy!",
  "VAR(258, 0)\\nterastallized into the VAR(259, 1)-type!",
  "The wild VAR(258, 0)\\nterastallized into the VAR(259, 1)-type!",
  "The opposing VAR(258, 0)\\nterastallized into the VAR(259, 1)-type!",
] as const;

export interface TeraTrainer {
  trainer: number;
  enabled: boolean;
  type: number;
  slots: { allowed: boolean; type: number }[];
}

export interface TeraConfig {
  orb: number;
  message: number;
  blast: number;
  effects: number[];
  shards: number[];
  species: { species: number; type: number }[];
  trainers: TeraTrainer[];
}

// Logical PK5 Block D, byte 0x1d. Preserve the upper three bits, 0x86 (ability
// slot), and 0x87 (Pokéstar fame). Zero means use the configured default.
export function teraByte(previous: number, type: number | undefined): number {
  if (type !== undefined && !inRange(type, TERA_TYPES.length - 1)) throw Error("Invalid Tera Type.");
  return (previous & 0xe0) | (type === undefined ? 0 : type + 1);
}

// Match TeraConfig in runtime/mega-evolution/src/tera.h. The DLL always has
// space for Fairy, even when the ROM only has the 17 original types.
const LIMIT = 128;
const EFFECTS = 16;
const SPECIES = EFFECTS + 2 * TERA_TYPES.length;
const TRAINERS = SPECIES + 4 * LIMIT;
// Trainer ID, team default, six slot overrides, permissions. All six Pokémon
// share one trainer record, even when each has a different Tera Type.
const TRAINER_SIZE = 10;
const SHARDS = TRAINERS + TRAINER_SIZE * LIMIT;
const TABLE_LENGTH = SHARDS + 2 * TERA_TYPES.length;
const TRAINER_ENABLED = 0x80;
export const TERA_INHERIT = 253;
export const TERA_NATURAL = 255;

function table(bytes: Uint8Array): Uint8Array | undefined {
  for (let i = 0; i + TABLE_LENGTH <= bytes.length; i += 4) {
    if (readU32(bytes, i) === 0x41524554) return bytes.subarray(i, i + TABLE_LENGTH); // TERA
  }
}

function inRange(x: number, max: number, min = 0): boolean {
  return Number.isInteger(x) && x >= min && x <= max;
}

export function validateTeraConfig({ orb, message, blast, effects, shards, species, trainers }: TeraConfig): void {
  const n = effects.length;
  if (!inRange(n, 18, 17) || shards.length !== n || !inRange(orb, 1023, 1) || !inRange(message, 65535 - TERA_BATTLE_MESSAGES.length, 1)
      || !inRange(blast, 65535) || !effects.every(id => inRange(id, 65535, 1)) || !shards.every(id => inRange(id, 1023, 1))
      || new Set([orb, ...shards]).size !== n + 1) throw Error("Invalid Tera animation or item IDs.");
  if (trainers.length > LIMIT || species.length > LIMIT) throw Error("Up to 128 trainers and 128 species overrides are supported.");
  if (species.some(row => !inRange(row.species, 65535, 1) || !inRange(row.type, n - 1))
      || new Set(species.map(row => row.species)).size !== species.length) {
    throw Error("Choose a unique Pokémon and valid type for each override.");
  }
  const validType = (type: number) => type === TERA_NATURAL || inRange(type, n - 1);
  if (trainers.some(row => !inRange(row.trainer, 65535, 1) || typeof row.enabled !== "boolean"
      || !validType(row.type) || row.slots.length !== 6
      || row.slots.some(slot => typeof slot.allowed !== "boolean" || (slot.type !== TERA_INHERIT && !validType(slot.type))))
      || new Set(trainers.map(row => row.trainer)).size !== trainers.length) {
    throw Error("Choose each trainer once and set valid Tera Types for all six positions.");
  }
}

export function readTeraConfig(bytes: Uint8Array): TeraConfig | undefined {
  const data = table(bytes);
  if (!data || !readU16(data, 4)) return;
  const get = (i: number) => readU16(data, i);
  const n = get(10);
  if (!inRange(n, 18, 17) || get(12) > LIMIT || get(14) > LIMIT) throw Error("Invalid Terastallization data.");
  const result = {
    orb: get(4), message: get(6), blast: get(8),
    effects: Array.from({ length: n }, (_, i) => get(EFFECTS + 2 * i)),
    shards: Array.from({ length: n }, (_, i) => get(SHARDS + 2 * i)),
    species: Array.from({ length: get(12) }, (_, i) => {
      const at = SPECIES + 4 * i;
      return { species: get(at), type: data[at + 2] };
    }),
    trainers: Array.from({ length: get(14) }, (_, i) => {
      const at = TRAINERS + TRAINER_SIZE * i;
      const flags = data[at + 9];
      return {
        trainer: get(at), enabled: Boolean(flags & TRAINER_ENABLED), type: data[at + 2],
        slots: Array.from({ length: 6 }, (_, j) => ({ allowed: Boolean(flags & (1 << j)), type: data[at + 3 + j] })),
      };
    }),
  };
  validateTeraConfig(result);
  return result;
}

export function writeTeraConfig(bytes: Uint8Array, config: TeraConfig): void {
  const data = table(bytes);
  if (!data) throw Error("The Terastallization runtime is missing.");
  validateTeraConfig(config);
  const { orb, message, blast, effects, shards, species, trainers } = config;
  data.fill(0, EFFECTS);
  trainers.forEach((row, i) => {
    const at = TRAINERS + TRAINER_SIZE * i;
    writeU16(data, at, row.trainer);
    data[at + 2] = row.type;
    data[at + 9] = row.enabled ? TRAINER_ENABLED : 0;
    row.slots.forEach(({ type, allowed }, j) => {
      data[at + 3 + j] = type;
      if (allowed) data[at + 9] |= 1 << j;
    });
  });
  [orb, message, blast, effects.length, species.length, trainers.length].forEach((v, i) => writeU16(data, 4 + i * 2, v));
  effects.forEach((v, i) => writeU16(data, EFFECTS + 2 * i, v));
  shards.forEach((v, i) => writeU16(data, SHARDS + 2 * i, v));
  species.forEach((row, i) => {
    const at = SPECIES + 4 * i;
    writeU16(data, at, row.species);
    data[at + 2] = row.type;
  });
}
