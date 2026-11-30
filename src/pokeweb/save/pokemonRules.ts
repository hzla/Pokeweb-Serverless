/**
 * The game's rules for a Pokémon, from the ROM's data: level from experience, stats from base stats, IVs, EVs and nature,
 * a party record's stored stats, Hidden Power, the characteristic, and a new Pokémon for an empty slot.
 */
import { experienceForLevel, levelForExperience } from "../testBattleTeam";
import { Pk5, PK5_PARTY_SIZE, PK5_STORED_SIZE, STAT_ORDER, type Stats } from "./pk5";
import type { RomContext } from "./romContext";

export const BALLS: ReadonlyArray<[number, number]> = [
  [1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [8, 8], [9, 9], [10, 10], [11, 11], [12, 12], [13, 13], [14, 14], [15, 15], [16, 16],
  [17, 492], [18, 493], [19, 494], [20, 495], [21, 496], [22, 497], [23, 498], [24, 499], [25, 576],
];
/** The item a ball ID is (for its name and icon). */
export const ballItem = (ball: number): number => BALLS.find(([id]) => id === ball)?.[1] ?? 0;

export function levelOf(rom: RomContext, pk: Pk5): number {
  if (pk.isParty && pk.level >= 1 && pk.level <= 100) return pk.level;
  return levelForExperience(pk.exp, rom.growthRate(pk.species, pk.form));
}

export function expForLevel(rom: RomContext, pk: Pk5, level: number): number {
  return experienceForLevel(level, rom.growthRate(pk.species, pk.form));
}

export function levelFromExp(rom: RomContext, pk: Pk5, exp: number): number {
  return levelForExperience(exp, rom.growthRate(pk.species, pk.form));
}

/** Stats in the record's order (HP, Attack, Defense, Speed, Sp. Atk, Sp. Def), as the game works them out. */
export function statsOf(rom: RomContext, pk: Pk5, level = levelOf(rom, pk)): Stats {
  const base = rom.baseStats(pk.species, pk.form);
  const ivs = pk.ivs, evs = pk.evs;
  const up = 1 + Math.floor(pk.nature / 5), down = 1 + (pk.nature % 5);
  const out = {} as Stats;
  STAT_ORDER.forEach((key, i) => {
    const core = Math.floor(((2 * base[i] + ivs[key] + Math.floor(evs[key] / 4)) * level) / 100);
    if (i === 0) { out[key] = pk.species === 292 ? 1 : core + level + 10; return; }
    const raw = core + 5;
    out[key] = up === down ? raw : i === up ? Math.floor(raw * 1.1) : i === down ? Math.floor(raw * 0.9) : raw;
  });
  return out;
}

/** Natures raise and lower stats in this order: Attack, Defense, Speed, Sp. Atk, Sp. Def. */
export function natureEffect(nature: number): { up: number; down: number } | undefined {
  const up = 1 + Math.floor(nature / 5), down = 1 + (nature % 5);
  return up === down ? undefined : { up, down };
}

/** Rewrites a party record's level and stored stats, keeping the share of HP it had. */
export function refreshPartyStats(rom: RomContext, pk: Pk5): void {
  if (!pk.isParty) return;
  const level = levelFromExp(rom, pk, pk.exp);
  const before = pk.partyStats.hp;
  const ratio = before > 0 ? pk.currentHp / before : 1;
  pk.level = level;
  const stats = statsOf(rom, pk, level);
  pk.setPartyStats(stats);
  pk.currentHp = pk.isEgg ? 0 : Math.max(pk.currentHp > 0 ? 1 : 0, Math.min(stats.hp, Math.round(stats.hp * Math.min(1, ratio))));
}

/** A party copy of a stored Pokémon: full HP, no condition, its stats worked out. */
export function toParty(rom: RomContext, pk: Pk5): Pk5 {
  if (pk.isParty) return pk.clone();
  const party = pk.resized(PK5_PARTY_SIZE);
  party.level = levelFromExp(rom, party, party.exp);
  const stats = statsOf(rom, party, party.level);
  party.setPartyStats(stats);
  party.currentHp = party.isEgg ? 0 : stats.hp;
  party.status = 0;
  return party;
}

export function toStored(pk: Pk5): Pk5 {
  return pk.isParty ? pk.resized(PK5_STORED_SIZE) : pk.clone();
}

export function maxPp(rom: RomContext, move: number, ups: number): number {
  const info = rom.move(move);
  return info ? Math.floor((info.pp * (5 + ups)) / 5) : 0;
}

/** Hidden Power's type (1 Fighting … 16 Dark) and power from the IVs. */
export function hiddenPower(pk: Pk5): { type: number; power: number } {
  const ivs = pk.ivs;
  const order = [ivs.hp, ivs.atk, ivs.def, ivs.spe, ivs.spa, ivs.spd];
  const typeBits = order.reduce((sum, iv, i) => sum + ((iv & 1) << i), 0);
  const powerBits = order.reduce((sum, iv, i) => sum + (((iv >> 1) & 1) << i), 0);
  return { type: Math.floor((typeBits * 15) / 63) + 1, power: Math.floor((powerBits * 40) / 63) + 30 };
}

const CHARACTERISTICS: Record<string, string[]> = {
  hp: ["Loves to eat", "Takes plenty of siestas", "Nods off a lot", "Scatters things often", "Likes to relax"],
  atk: ["Proud of its power", "Likes to thrash about", "A little quick tempered", "Likes to fight", "Quick tempered"],
  def: ["Sturdy body", "Capable of taking hits", "Highly persistent", "Good endurance", "Good perseverance"],
  spe: ["Likes to run", "Alert to sounds", "Impetuous and silly", "Somewhat of a clown", "Quick to flee"],
  spa: ["Highly curious", "Mischievous", "Thoroughly cunning", "Often lost in thought", "Very finicky"],
  spd: ["Strong willed", "Somewhat vain", "Strongly defiant", "Hates to lose", "Somewhat stubborn"],
};

/** The characteristic: the highest IV (ties from PID % 6 in HP, Atk, Def, Spe, SpA, SpD order) and that IV % 5. */
export function characteristic(pk: Pk5): string {
  const ivs = pk.ivs;
  const order = ["hp", "atk", "def", "spe", "spa", "spd"] as const;
  const top = Math.max(...order.map((k) => ivs[k]));
  const start = (pk.pid >>> 0) % 6;
  for (let i = 0; i < 6; i++) {
    const key = order[(start + i) % 6];
    if (ivs[key] === top) return CHARACTERISTICS[key][top % 5];
  }
  return "";
}

/** A PID with the same gender byte and ability bit, shiny or not with the trainer's IDs. */
export function rerollPid(pk: Pk5, shiny: boolean): number {
  const keep = pk.pid & 0x000100ff;
  for (let tries = 0; tries < 100000; tries++) {
    let high = Math.floor(Math.random() * 0x10000);
    high = (high & ~0x0001) | ((keep >>> 16) & 1);
    let low = shiny ? (pk.tid ^ pk.sid ^ high ^ Math.floor(Math.random() * 8)) & 0xffff : Math.floor(Math.random() * 0x10000);
    low = (low & 0xff00) | (keep & 0xff);
    const pid = ((high << 16) | low) >>> 0;
    const isShiny = ((pk.tid ^ pk.sid ^ (pid >>> 16) ^ (pid & 0xffff)) >>> 0) < 8;
    if (isShiny === shiny) return pid;
  }
  return pk.pid;
}

/** A new Pokémon for an empty slot: caught by the save's trainer today, at level 5, with level-up moves. */
export function newPokemon(rom: RomContext, options: { species: number; level: number; trainer: { name: string; tid: number; sid: number; female: boolean }; version: number; party: boolean }): Pk5 {
  const pk = new Pk5(new Uint8Array(options.party ? PK5_PARTY_SIZE : PK5_STORED_SIZE));
  pk.species = options.species;
  pk.tid = options.trainer.tid;
  pk.sid = options.trainer.sid;
  pk.pid = rerollPid(pk, false);
  pk.exp = expForLevel(rom, pk, options.level);
  pk.friendship = rom.baseFriendship(options.species);
  pk.ability = rom.abilities(options.species)[0];
  pk.language = 2;
  pk.nature = Math.floor(Math.random() * 25);
  const ratio = rom.genderRatio(options.species);
  pk.gender = ratio === 255 ? 2 : ratio === 254 ? 1 : ratio === 0 ? 0 : (pk.pid & 0xff) < ratio ? 1 : 0;
  rom.levelUpMoves(options.species, options.level).forEach((move, slot) => { pk.setMove(slot, move); pk.setPp(slot, maxPp(rom, move, 0)); });
  for (const key of STAT_ORDER) pk.setIv(key, Math.floor(Math.random() * 32));
  pk.setNickname(rom.speciesName(options.species));
  pk.originGame = options.version;
  pk.setOtName(options.trainer.name);
  pk.otFemale = options.trainer.female;
  const today = new Date();
  pk.setDate(0x7b, `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`);
  pk.metLevel = options.level;
  pk.ball = 4;
  if (options.party) {
    pk.level = options.level;
    const stats = statsOf(rom, pk, options.level);
    pk.setPartyStats(stats);
    pk.currentHp = stats.hp;
  }
  return pk;
}
