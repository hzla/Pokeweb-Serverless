/**
 * Generation 5 Pokémon records (PK5): 136 bytes in a box, 220 in the party. The first eight bytes are the PID, the
 * sanity flags and the checksum (the sum of the 64 words at logical 0x08-0x87). The core is encrypted with the checksum
 * as its seed, in four 32-byte blocks whose order the PID chooses; the party tail is encrypted with the PID.
 *
 * Pk5 wraps a decrypted, de-shuffled record. Its accessors change only their own bits, so bytes that patches own
 * (Battle Counters, Training Items, Following gifts, White2Upgrade's ability bits) and bytes nobody knows survive every
 * edit, transfer and export.
 */
import { put16, put32, readGameString, u16, u32, writeGameString } from "./bytes";

export const PK5_STORED_SIZE = 136;
export const PK5_PARTY_SIZE = 220;
const BLOCK = 32;

const BLOCK_POSITION = [
  0, 1, 2, 3, 0, 1, 3, 2, 0, 2, 1, 3, 0, 3, 1, 2,
  0, 2, 3, 1, 0, 3, 2, 1, 1, 0, 2, 3, 1, 0, 3, 2,
  2, 0, 1, 3, 3, 0, 1, 2, 2, 0, 3, 1, 3, 0, 2, 1,
  1, 2, 0, 3, 1, 3, 0, 2, 2, 1, 0, 3, 3, 1, 0, 2,
  2, 3, 0, 1, 3, 2, 0, 1, 1, 2, 3, 0, 1, 3, 2, 0,
  2, 1, 3, 0, 3, 1, 2, 0, 2, 3, 1, 0, 3, 2, 1, 0,
  0, 1, 2, 3, 0, 1, 3, 2, 0, 2, 1, 3, 0, 3, 1, 2,
  0, 2, 3, 1, 0, 3, 2, 1, 1, 0, 2, 3, 1, 0, 3, 2,
];
const BLOCK_POSITION_INVERT = [0, 1, 2, 4, 3, 5, 6, 7, 12, 18, 13, 19, 8, 10, 14, 20, 16, 22, 9, 11, 15, 21, 17, 23, 0, 1, 2, 4, 3, 5, 6, 7];

function crypt(bytes: Uint8Array, offset: number, length: number, seed: number): void {
  let state = seed >>> 0;
  for (let at = offset; at < offset + length; at += 2) {
    state = (Math.imul(0x41c64e6d, state) + 0x6073) >>> 0;
    put16(bytes, at, u16(bytes, at) ^ (state >>> 16));
  }
}

function shuffle(bytes: Uint8Array, offset: number, value: number): void {
  if (!value) return;
  const order = [0, 1, 2, 3], slotOf = [0, 1, 2, 3];
  for (let index = 0; index < 3; index++) {
    const desired = BLOCK_POSITION[value * 4 + index];
    const swap = slotOf[desired];
    if (swap === index) continue;
    for (let i = 0; i < BLOCK; i++) {
      const a = offset + index * BLOCK + i, b = offset + swap * BLOCK + i;
      const t = bytes[a]; bytes[a] = bytes[b]; bytes[b] = t;
    }
    const moved = order[index];
    order[swap] = moved;
    slotOf[moved] = swap;
  }
}

export function pk5Checksum(logical: Uint8Array): number {
  let sum = 0;
  for (let at = 8; at < PK5_STORED_SIZE; at += 2) sum = (sum + u16(logical, at)) & 0xffff;
  return sum;
}

/** Decrypts a stored (136) or party (220) record. */
export function decryptPk5(encrypted: Uint8Array): Uint8Array {
  const out = encrypted.slice();
  const pid = u32(out, 0), checksum = u16(out, 6);
  crypt(out, 8, PK5_STORED_SIZE - 8, checksum);
  if (out.length >= PK5_PARTY_SIZE) crypt(out, PK5_STORED_SIZE, PK5_PARTY_SIZE - PK5_STORED_SIZE, pid);
  shuffle(out, 8, (pid >>> 13) & 31);
  return out;
}

/** Encrypts a logical record of either size, after setting its checksum. */
export function encryptPk5(logical: Uint8Array): Uint8Array {
  const out = logical.slice();
  put16(out, 6, pk5Checksum(out));
  const pid = u32(out, 0), checksum = u16(out, 6);
  shuffle(out, 8, BLOCK_POSITION_INVERT[(pid >>> 13) & 31]);
  crypt(out, 8, PK5_STORED_SIZE - 8, checksum);
  if (out.length >= PK5_PARTY_SIZE) crypt(out, PK5_STORED_SIZE, PK5_PARTY_SIZE - PK5_STORED_SIZE, pid);
  return out;
}

export const decryptPk5Party = (encrypted: Uint8Array): Uint8Array => decryptPk5(encrypted.subarray(0, PK5_PARTY_SIZE));
export const decryptPk5Stored = (encrypted: Uint8Array): Uint8Array => decryptPk5(encrypted.subarray(0, PK5_STORED_SIZE));
export const encryptPk5Party = (logical: Uint8Array): Uint8Array => encryptPk5(logical.subarray(0, PK5_PARTY_SIZE));
export const encryptPk5Stored = (logical: Uint8Array): Uint8Array => encryptPk5(logical.subarray(0, PK5_STORED_SIZE));

/** An empty slot, as the game writes one: a zeroed record, encrypted. */
export function emptyPk5(size: number): Uint8Array {
  return encryptPk5(new Uint8Array(size));
}

export const STAT_ORDER = ["hp", "atk", "def", "spe", "spa", "spd"] as const;
export type StatKey = (typeof STAT_ORDER)[number];
/** The order the record keeps EVs, IVs and party stats in: HP, Attack, Defense, Speed, Sp. Atk, Sp. Def. */
export type Stats = Record<StatKey, number>;

export const LANGUAGES: ReadonlyArray<[number, string]> = [[1, "Japanese"], [2, "English"], [3, "French"], [4, "Italian"], [5, "German"], [7, "Spanish"], [8, "Korean"]];
export const ORIGIN_GAMES: ReadonlyArray<[number, string]> = [
  [22, "White 2"], [23, "Black 2"], [20, "White"], [21, "Black"], [10, "Diamond"], [11, "Pearl"], [12, "Platinum"],
  [7, "HeartGold"], [8, "SoulSilver"], [1, "Sapphire"], [2, "Ruby"], [3, "Emerald"], [4, "FireRed"], [5, "LeafGreen"], [15, "Colosseum or XD"],
];
export const MARKINGS = ["Circle", "Triangle", "Square", "Heart", "Star", "Diamond"] as const;

/** The three ribbon words, bit by bit (PKHeX's PK5 names). */
export const RIBBONS: ReadonlyArray<{ offset: number; names: readonly string[] }> = [
  { offset: 0x24, names: ["Sinnoh Champion", "Ability", "Great Ability", "Double Ability", "Multi Ability", "Pair Ability", "World Ability", "Alert", "Shock", "Downcast", "Careless", "Relax", "Snooze", "Smile", "Gorgeous", "Royal", "Gorgeous Royal", "Footprint", "Record", "Event", "Legend", "World Champion", "Birthday", "Special", "Souvenir", "Wishing", "Classic", "Premier"] },
  { offset: 0x3c, names: ["Cool (Hoenn)", "Cool Super", "Cool Hyper", "Cool Master", "Beauty (Hoenn)", "Beauty Super", "Beauty Hyper", "Beauty Master", "Cute (Hoenn)", "Cute Super", "Cute Hyper", "Cute Master", "Smart (Hoenn)", "Smart Super", "Smart Hyper", "Smart Master", "Tough (Hoenn)", "Tough Super", "Tough Hyper", "Tough Master", "Hoenn Champion", "Winning", "Victory", "Artist", "Effort", "Battle Champion", "Regional Champion", "National Champion", "Country", "National", "Earth", "World"] },
  { offset: 0x60, names: ["Cool (Sinnoh)", "Cool Great", "Cool Ultra", "Cool Master (Sinnoh)", "Beauty (Sinnoh)", "Beauty Great", "Beauty Ultra", "Beauty Master (Sinnoh)", "Cute (Sinnoh)", "Cute Great", "Cute Ultra", "Cute Master (Sinnoh)", "Smart (Sinnoh)", "Smart Great", "Smart Ultra", "Smart Master (Sinnoh)", "Tough (Sinnoh)", "Tough Great", "Tough Ultra", "Tough Master (Sinnoh)"] },
];

/** Party status byte: sleep turns in bits 0-2, then poison, burn, freeze, paralysis, bad poison. */
export const CONDITIONS: ReadonlyArray<{ value: number; name: string }> = [
  { value: 0, name: "Healthy" }, { value: 0x03, name: "Asleep" }, { value: 0x08, name: "Poisoned" },
  { value: 0x80, name: "Badly poisoned" }, { value: 0x10, name: "Burned" }, { value: 0x20, name: "Frozen" }, { value: 0x40, name: "Paralyzed" },
];

export class Pk5 {
  /** The logical (decrypted, ordered) bytes: 136, or 220 for a party record. */
  readonly data: Uint8Array;

  constructor(logical: Uint8Array) {
    if (logical.length !== PK5_STORED_SIZE && logical.length !== PK5_PARTY_SIZE) throw new Error("A Pokémon record is 136 or 220 bytes.");
    this.data = logical;
  }

  static fromEncrypted(encrypted: Uint8Array): Pk5 {
    return new Pk5(decryptPk5(encrypted));
  }

  get isParty(): boolean { return this.data.length === PK5_PARTY_SIZE; }
  get isEmpty(): boolean { return this.species === 0; }
  get checksumValid(): boolean { return u16(this.data, 6) === pk5Checksum(this.data); }
  encrypt(): Uint8Array { return encryptPk5(this.data); }

  /** A stored copy (the party tail dropped), or a party copy (a zeroed tail the caller fills with stats). */
  resized(size: number): Pk5 {
    const out = new Uint8Array(size);
    out.set(this.data.subarray(0, Math.min(size, this.data.length)));
    return new Pk5(out);
  }

  clone(): Pk5 { return new Pk5(this.data.slice()); }

  get pid(): number { return u32(this.data, 0x00); }
  set pid(value: number) { put32(this.data, 0x00, value >>> 0); }
  get species(): number { return u16(this.data, 0x08); }
  set species(value: number) { put16(this.data, 0x08, value); }
  get heldItem(): number { return u16(this.data, 0x0a); }
  set heldItem(value: number) { put16(this.data, 0x0a, value); }
  get tid(): number { return u16(this.data, 0x0c); }
  set tid(value: number) { put16(this.data, 0x0c, value); }
  get sid(): number { return u16(this.data, 0x0e); }
  set sid(value: number) { put16(this.data, 0x0e, value); }
  get exp(): number { return u32(this.data, 0x10); }
  set exp(value: number) { put32(this.data, 0x10, value); }
  get friendship(): number { return this.data[0x14]; }
  set friendship(value: number) { this.data[0x14] = value & 0xff; }
  /** The native one-byte ability (White2Upgrade's two extra bits in 0x42 are kept, never read). */
  get ability(): number { return this.data[0x15]; }
  set ability(value: number) { this.data[0x15] = value & 0xff; }
  get markings(): number { return this.data[0x16]; }
  set markings(value: number) { this.data[0x16] = value & 0xff; }
  get language(): number { return this.data[0x17]; }
  set language(value: number) { this.data[0x17] = value & 0xff; }

  stat(base: number, key: StatKey): number { return this.data[base + STAT_ORDER.indexOf(key)]; }
  get evs(): Stats { return Object.fromEntries(STAT_ORDER.map((k, i) => [k, this.data[0x18 + i]])) as Stats; }
  setEv(key: StatKey, value: number): void { this.data[0x18 + STAT_ORDER.indexOf(key)] = Math.max(0, Math.min(255, value)); }
  /** Contest stats: Cool, Beauty, Cute, Smart, Tough, Sheen. */
  get contest(): number[] { return Array.from(this.data.subarray(0x1e, 0x24)); }
  setContest(index: number, value: number): void { this.data[0x1e + index] = Math.max(0, Math.min(255, value)); }

  move(slot: number): number { return u16(this.data, 0x28 + slot * 2); }
  setMove(slot: number, move: number): void { put16(this.data, 0x28 + slot * 2, move); }
  pp(slot: number): number { return this.data[0x30 + slot]; }
  setPp(slot: number, value: number): void { this.data[0x30 + slot] = value & 0xff; }
  ppUps(slot: number): number { return this.data[0x34 + slot]; }
  setPpUps(slot: number, value: number): void { this.data[0x34 + slot] = Math.max(0, Math.min(3, value)); }

  private get ivWord(): number { return u32(this.data, 0x38); }
  private set ivWord(value: number) { put32(this.data, 0x38, value >>> 0); }
  get ivs(): Stats { const w = this.ivWord; return Object.fromEntries(STAT_ORDER.map((k, i) => [k, (w >>> (i * 5)) & 31])) as Stats; }
  setIv(key: StatKey, value: number): void {
    const shift = STAT_ORDER.indexOf(key) * 5;
    this.ivWord = (this.ivWord & ~(31 << shift)) | ((Math.max(0, Math.min(31, value)) & 31) << shift);
  }
  get isEgg(): boolean { return (this.ivWord & 0x40000000) !== 0; }
  set isEgg(value: boolean) { this.ivWord = value ? this.ivWord | 0x40000000 : this.ivWord & ~0x40000000; }
  get isNicknamed(): boolean { return (this.ivWord & 0x80000000) !== 0; }
  set isNicknamed(value: boolean) { this.ivWord = value ? this.ivWord | 0x80000000 : this.ivWord & 0x7fffffff; }

  ribbon(word: number, bit: number): boolean { return (u32(this.data, RIBBONS[word].offset) & (1 << bit)) !== 0; }
  setRibbon(word: number, bit: number, value: boolean): void {
    const at = RIBBONS[word].offset;
    const current = u32(this.data, at);
    put32(this.data, at, value ? current | (1 << bit) : current & ~(1 << bit));
  }

  get fateful(): boolean { return (this.data[0x40] & 1) !== 0; }
  set fateful(value: boolean) { this.data[0x40] = (this.data[0x40] & ~1) | (value ? 1 : 0); }
  /** 0 male, 1 female, 2 genderless. */
  get gender(): number { return (this.data[0x40] >>> 1) & 3; }
  set gender(value: number) { this.data[0x40] = (this.data[0x40] & ~0x06) | ((value & 3) << 1); }
  get form(): number { return this.data[0x40] >>> 3; }
  set form(value: number) { this.data[0x40] = (this.data[0x40] & 0x07) | ((value & 31) << 3); }
  get nature(): number { return this.data[0x41]; }
  set nature(value: number) { this.data[0x41] = value; }
  /** 0x42 bit 0. Bits 2-7 are kept as they are (bits 6-7 hold White2Upgrade's wide ability). */
  get hiddenAbility(): boolean { return (this.data[0x42] & 1) !== 0; }
  set hiddenAbility(value: boolean) { this.data[0x42] = (this.data[0x42] & ~1) | (value ? 1 : 0); }
  get nsPokemon(): boolean { return (this.data[0x42] & 2) !== 0; }
  set nsPokemon(value: boolean) { this.data[0x42] = (this.data[0x42] & ~2) | (value ? 2 : 0); }

  get nickname(): string { return readGameString(this.data, 0x48, 22); }
  setNickname(value: string): void { writeGameString(this.data, 0x48, 22, value, 10); }
  get originGame(): number { return this.data[0x5f]; }
  set originGame(value: number) { this.data[0x5f] = value; }
  get otName(): string { return readGameString(this.data, 0x68, 16); }
  setOtName(value: string): void { writeGameString(this.data, 0x68, 16, value, 7); }
  date(at: 0x78 | 0x7b): string {
    const [y, m, d] = [this.data[at], this.data[at + 1], this.data[at + 2]];
    return y || m || d ? `${2000 + y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : "";
  }
  setDate(at: 0x78 | 0x7b, iso: string): void {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(iso);
    if (!match) { this.data.fill(0, at, at + 3); return; }
    this.data[at] = Math.max(0, Math.min(99, Number(match[1]) - 2000));
    this.data[at + 1] = Number(match[2]);
    this.data[at + 2] = Number(match[3]);
  }
  get eggLocation(): number { return u16(this.data, 0x7e); }
  set eggLocation(value: number) { put16(this.data, 0x7e, value); }
  get metLocation(): number { return u16(this.data, 0x80); }
  set metLocation(value: number) { put16(this.data, 0x80, value); }
  get pokerusStrain(): number { return this.data[0x82] >>> 4; }
  get pokerusDays(): number { return this.data[0x82] & 15; }
  setPokerus(strain: number, days: number): void { this.data[0x82] = ((strain & 15) << 4) | (days & 15); }
  get ball(): number { return this.data[0x83]; }
  set ball(value: number) { this.data[0x83] = value; }
  get metLevel(): number { return this.data[0x84] & 0x7f; }
  set metLevel(value: number) { this.data[0x84] = (this.data[0x84] & 0x80) | (value & 0x7f); }
  get otFemale(): boolean { return (this.data[0x84] & 0x80) !== 0; }
  set otFemale(value: boolean) { this.data[0x84] = (this.data[0x84] & 0x7f) | (value ? 0x80 : 0); }

  // Party tail.
  get status(): number { return this.isParty ? this.data[0x88] : 0; }
  set status(value: number) { if (this.isParty) this.data[0x88] = value; }
  get level(): number { return this.isParty ? this.data[0x8c] : 0; }
  set level(value: number) { if (this.isParty) this.data[0x8c] = value; }
  get currentHp(): number { return this.isParty ? u16(this.data, 0x8e) : 0; }
  set currentHp(value: number) { if (this.isParty) put16(this.data, 0x8e, value); }
  get partyStats(): Stats { return Object.fromEntries(STAT_ORDER.map((k, i) => [k, this.isParty ? u16(this.data, 0x90 + i * 2) : 0])) as Stats; }
  setPartyStats(stats: Stats): void { if (this.isParty) STAT_ORDER.forEach((k, i) => put16(this.data, 0x90 + i * 2, stats[k])); }

  get isShiny(): boolean {
    const pid = this.pid;
    return ((this.tid ^ this.sid ^ (pid >>> 16) ^ (pid & 0xffff)) >>> 0) < 8;
  }
}

/** The bytes outside every named field of a record, for tests: where patches keep their data. */
export const PK5_UNNAMED_RANGES: ReadonlyArray<[number, number]> = [[0x04, 0x06], [0x43, 0x48], [0x5e, 0x5f], [0x64, 0x68], [0x85, 0x88]];
