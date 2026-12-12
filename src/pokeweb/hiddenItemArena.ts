import { readU32, writeU32 } from "../nds/binary";

export const HIDDEN_ITEM_ARENA_HEADER = 16;
export const HIDDEN_ITEM_ROW_BYTES = 10;
const MAGIC = Uint8Array.of(0x50, 0x57, 0x48, 0x49, 0x44, 0x45, 0x4e, 0x31);
export const HIDDEN_ITEM_ARENA_CAPACITY = 255;
const TABLE_BYTES = HIDDEN_ITEM_ARENA_CAPACITY * HIDDEN_ITEM_ROW_BYTES;
export const HIDDEN_ITEM_ARENA_SIZE = Math.ceil((HIDDEN_ITEM_ARENA_HEADER + TABLE_BYTES) / 32) * 32;

export const GEN5_HEAP_START_OFFSETS = { B: 0x82744, W: 0x8275c, B2: 0x773f0, W2: 0x7741c } as const;

export function readHiddenItemArenaBlock(arm9: Uint8Array, markerOffset: number): boolean {
  return markerOffset >= 0 && markerOffset + HIDDEN_ITEM_ARENA_SIZE <= arm9.length &&
    MAGIC.every((value, i) => arm9[markerOffset + i] === value) &&
    readU32(arm9, markerOffset + 8) === TABLE_BYTES &&
    readU32(arm9, markerOffset + 12) === HIDDEN_ITEM_ARENA_SIZE;
}

export function findHiddenItemArenaBlock(arm9: Uint8Array): number | undefined {
  // These tables live after the last retail main-memory overlay.
  for (let at = 0x1f0000; at + HIDDEN_ITEM_ARENA_SIZE <= arm9.length; at += 32) {
    if (readHiddenItemArenaBlock(arm9, at)) return at;
  }
  return undefined;
}

export function writeHiddenItemArenaBlock(arm9: Uint8Array, markerOffset: number, table: Uint8Array): void {
  arm9.set(MAGIC, markerOffset);
  writeU32(arm9, markerOffset + 8, TABLE_BYTES);
  writeU32(arm9, markerOffset + 12, HIDDEN_ITEM_ARENA_SIZE);
  arm9.set(table, markerOffset + HIDDEN_ITEM_ARENA_HEADER);
}
