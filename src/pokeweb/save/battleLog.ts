/**
 * Pokeweb's Trainer Battle Log history in blocks 29-31 (format v2 on all four games). Each block starts with a 16-byte
 * header: "KLOG", u16 version 2, u16 used records, u16 capacity (350 / 140 / 110), u16 flags (bit 0: overflowed) and a
 * reserved u32. 14-byte records follow, bit-packed from the low bit of the first byte:
 *   0-9 opposing trainer ID, 10-12 starting party count, 13-72 six 10-bit player species IDs, 73-90 six 3-bit credits
 *   per enemy slot (0 none, 1-6 player slot, 7 the AI partner), 91-108 six 3-bit credits per player slot (0 none, 1-6
 *   enemy slot), 109-111 reserved.
 * Records fill block 29, then 30, then 31. The editor only reads blocks with a valid header and only writes the header
 * and record area (16 + capacity * 14 bytes); the rest of each block, owned by retail networking or nobody, is kept.
 */
import { BLOCKS, type SaveDocument } from "./document";
import { put16, u16, u32 } from "./bytes";

export const KLOG = 0x474f4c4b;
export const LOG_CAPACITY = [350, 140, 110];
const RECORD = 14;
const HEADER = 16;

export type BattleRecord = {
  trainer: number;
  partyCount: number;
  species: number[];
  /** Per enemy slot: 0 none, 1-6 the player's slot, 7 the AI partner. */
  enemyCredits: number[];
  /** Per player slot: 0 none, 1-6 the enemy's slot. */
  playerCredits: number[];
  /** Bits 109-111, kept as they were. */
  reserved: number;
};

export type LogBlock = { block: number; valid: boolean; problem?: string; used: number; capacity: number; overflow: boolean };
export type BattleLog = { blocks: LogBlock[]; records: BattleRecord[]; warnings: string[] };

function getBits(bytes: Uint8Array, start: number, count: number): number {
  let value = 0;
  for (let i = 0; i < count; i++) {
    const bit = start + i;
    if (bytes[bit >> 3] & (1 << (bit & 7))) value |= 1 << i;
  }
  return value;
}

function setBits(bytes: Uint8Array, start: number, count: number, value: number): void {
  for (let i = 0; i < count; i++) {
    const bit = start + i;
    if (value & (1 << i)) bytes[bit >> 3] |= 1 << (bit & 7);
    else bytes[bit >> 3] &= ~(1 << (bit & 7));
  }
}

export function decodeRecord(bytes: Uint8Array): BattleRecord {
  return {
    trainer: getBits(bytes, 0, 10),
    partyCount: getBits(bytes, 10, 3),
    species: Array.from({ length: 6 }, (_, i) => getBits(bytes, 13 + i * 10, 10)),
    enemyCredits: Array.from({ length: 6 }, (_, i) => getBits(bytes, 73 + i * 3, 3)),
    playerCredits: Array.from({ length: 6 }, (_, i) => getBits(bytes, 91 + i * 3, 3)),
    reserved: getBits(bytes, 109, 3),
  };
}

export function encodeRecord(record: BattleRecord): Uint8Array {
  const bytes = new Uint8Array(RECORD);
  setBits(bytes, 0, 10, record.trainer & 0x3ff);
  setBits(bytes, 10, 3, Math.min(6, record.partyCount) & 7);
  record.species.slice(0, 6).forEach((species, i) => setBits(bytes, 13 + i * 10, 10, species & 0x3ff));
  record.enemyCredits.slice(0, 6).forEach((credit, i) => setBits(bytes, 73 + i * 3, 3, credit & 7));
  record.playerCredits.slice(0, 6).forEach((credit, i) => setBits(bytes, 91 + i * 3, 3, Math.min(6, credit) & 7));
  setBits(bytes, 109, 3, record.reserved & 7);
  return bytes;
}

export function readBattleLog(doc: SaveDocument): BattleLog {
  const blocks: LogBlock[] = [];
  const records: BattleRecord[] = [];
  const warnings: string[] = [];
  BLOCKS.battleLog.forEach((index, n) => {
    const block = doc.block(index);
    const capacity = LOG_CAPACITY[n];
    const entry: LogBlock = { block: index, valid: false, used: 0, capacity, overflow: false };
    if (u32(block, 0) !== KLOG) entry.problem = "No log header: the block is unused, or belongs to the game's Wi-Fi features.";
    else if (u16(block, 4) !== 2) entry.problem = `Log format ${u16(block, 4)} isn't one the editor knows.`;
    else if (u16(block, 8) !== capacity) entry.problem = `The header says ${u16(block, 8)} records fit; this block holds ${capacity}.`;
    else if (u16(block, 6) > capacity) entry.problem = `The header counts ${u16(block, 6)} records, more than the ${capacity} that fit.`;
    else if (HEADER + capacity * RECORD > block.length) entry.problem = "The block is too small for its records.";
    else {
      entry.valid = true;
      entry.used = u16(block, 6);
      entry.overflow = (u16(block, 10) & 1) !== 0;
      for (let i = 0; i < entry.used; i++) records.push(decodeRecord(block.subarray(HEADER + i * RECORD, HEADER + (i + 1) * RECORD)));
    }
    blocks.push(entry);
  });
  const valid = blocks.filter((b) => b.valid);
  valid.forEach((b, i) => {
    if (i < valid.length - 1 && b.used < b.capacity && valid.slice(i + 1).some((later) => later.used > 0)) {
      warnings.push(`Block ${b.block} isn't full but a later block has records. Records may be out of order.`);
    }
  });
  if (valid.length && valid.length < 3) warnings.push("Only some of the log's blocks have a header. The others are left as they are.");
  return { blocks, records, warnings };
}

/**
 * Writes records back over the valid blocks, in order, filling each before the next. Freed record bytes are zeroed;
 * header reserved bytes and everything after the record area are kept.
 */
export function writeBattleLog(doc: SaveDocument, log: BattleLog, options: { clearOverflow?: boolean } = {}): void {
  const valid = log.blocks.filter((b) => b.valid);
  const room = valid.reduce((sum, b) => sum + b.capacity, 0);
  if (log.records.length > room) throw new Error(`The log holds ${room} records.`);
  let next = 0;
  for (const entry of valid) {
    const block = doc.block(entry.block);
    const take = Math.min(entry.capacity, log.records.length - next);
    for (let i = 0; i < entry.capacity; i++) {
      const at = HEADER + i * RECORD;
      if (i < take) block.set(encodeRecord(log.records[next + i]), at);
      else if (i < u16(block, 6)) block.fill(0, at, at + RECORD);
    }
    next += take;
    put16(block, 6, take);
    if (options.clearOverflow) put16(block, 10, u16(block, 10) & ~1);
  }
}
