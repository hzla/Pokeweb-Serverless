/**
 * C-Gear Quick Actions' saved layout, and the Y button's registered shortcuts.
 *
 * Quick Actions (Black 2 / White 2, and the White 2 Redux adapter): a 36-byte record at block 32 +0x38. A u16 marker
 * (0xA000 | skin ID, or the legacy 0x3251), eight {u16 button, u8 x, u8 y} entries, and a reflected CRC-16 (0xA001) of
 * the first 0x22 bytes at +0x22. Legacy "QAP1" records (coordinates for buttons 1-4) are recognized and kept as they
 * are.
 * Quick Actions (Black / White): a 48-byte record at block 68 +0xA4: "CQG1", version 1, length 48, the Repel byte at
 * +0x08, eight entries from +0x0C, the CRC at +0x2C and its complement at +0x2E. It's only written over owned bytes.
 *
 * The Y button: Black 2 / White 2 keep 34 one-byte shortcut codes at block 32 +0x5C (empty 0xFF); Black / White keep 25
 * at block 54 +0x00 (empty 0x19). Codes are kept in order, without gaps.
 */
import { BLOCKS, type SaveDocument } from "./document";
import { crc16Reflected, put16, u16, u32 } from "./bytes";

export type QuickActionsEntry = { button: number; x: number; y: number };
export type QuickActionsRecord =
  | { kind: "none" }
  | { kind: "empty" }
  | { kind: "foreign" }
  | { kind: "bw2"; skin: number; legacyMarker: boolean; entries: QuickActionsEntry[] }
  | { kind: "qap1"; entries: QuickActionsEntry[] }
  | { kind: "bw1"; repel: boolean; entries: QuickActionsEntry[] };

const BW2_AT = 0x38, BW2_SIZE = 0x24;
const BW1_AT = 0xa4, BW1_SIZE = 0x30;
const CQG1 = 0x31475143;

function entriesAt(bytes: Uint8Array, at: number): QuickActionsEntry[] {
  return Array.from({ length: 8 }, (_, i) => ({ button: u16(bytes, at + i * 4), x: bytes[at + i * 4 + 2], y: bytes[at + i * 4 + 3] }));
}

export function readQuickActions(doc: SaveDocument): QuickActionsRecord {
  if (doc.family === "BW2") {
    const record = doc.block(BLOCKS.cgear).subarray(BW2_AT, BW2_AT + BW2_SIZE);
    if (record.every((byte) => byte === 0)) return { kind: "empty" };
    const marker = u16(record, 0);
    if (((marker & 0xf000) === 0xa000 || marker === 0x3251) && crc16Reflected(record.subarray(0, 0x22)) === u16(record, 0x22)) {
      return { kind: "bw2", skin: marker === 0x3251 ? 0 : marker & 0x0fff, legacyMarker: marker === 0x3251, entries: entriesAt(record, 2) };
    }
    // The legacy coordinates are recognized and kept; the runtime reads them, the editor doesn't rewrite them.
    if (String.fromCharCode(...record.subarray(0, 4)) === "QAP1" && record[4] === 1) return { kind: "qap1", entries: [] };
    return { kind: "foreign" };
  }
  const block = doc.payloads[BLOCKS.metTrainers];
  if (!block || block.length < BW1_AT + BW1_SIZE) return { kind: "none" };
  const record = block.subarray(BW1_AT, BW1_AT + BW1_SIZE);
  if (record.every((byte) => byte === 0)) return { kind: "empty" };
  const crc = crc16Reflected(record.subarray(0, 0x2c));
  if (u32(record, 0) === CQG1 && u16(record, 4) === 1 && u16(record, 6) === BW1_SIZE && crc === u16(record, 0x2c) && (crc ^ 0xffff) === u16(record, 0x2e)) {
    return { kind: "bw1", repel: record[8] === 1, entries: entriesAt(record, 0x0c) };
  }
  return { kind: "foreign" };
}

/** Rewrites an owned record's entries (positions and buttons). Other kinds are never written. */
export function writeQuickActions(doc: SaveDocument, record: QuickActionsRecord): void {
  if (record.kind === "bw2") {
    const bytes = doc.block(BLOCKS.cgear);
    const at = BW2_AT;
    put16(bytes, at, record.legacyMarker ? 0x3251 : 0xa000 | (record.skin & 0x0fff));
    record.entries.slice(0, 8).forEach((entry, i) => { put16(bytes, at + 2 + i * 4, entry.button); bytes[at + 4 + i * 4] = entry.x; bytes[at + 5 + i * 4] = entry.y; });
    put16(bytes, at + 0x22, crc16Reflected(bytes.subarray(at, at + 0x22)));
    return;
  }
  if (record.kind === "bw1") {
    const bytes = doc.block(BLOCKS.metTrainers);
    const at = BW1_AT;
    bytes[at + 8] = record.repel ? 1 : 0;
    record.entries.slice(0, 8).forEach((entry, i) => { put16(bytes, at + 0x0c + i * 4, entry.button); bytes[at + 0x0e + i * 4] = entry.x; bytes[at + 0x0f + i * 4] = entry.y; });
    const crc = crc16Reflected(bytes.subarray(at, at + 0x2c));
    put16(bytes, at + 0x2c, crc);
    put16(bytes, at + 0x2e, crc ^ 0xffff);
    return;
  }
  throw new Error("This Quick Actions record isn't one the editor can write.");
}

export type YLayout = { block: number; at: number; length: number; empty: number };
export const Y_LAYOUTS: Record<"BW1" | "BW2", YLayout> = {
  BW2: { block: BLOCKS.cgear, at: 0x5c, length: 34, empty: 0xff },
  BW1: { block: BLOCKS.block54, at: 0x00, length: 25, empty: 0x19 },
};

/**
 * Key-item shortcut codes (pokebw2 shortcut_util.c; Black / White's ITEM_GetRegisterFlagId table at 0x020A02A8 holds
 * the first seven). Other codes are menu shortcuts: Bag pockets, Pokédex pages, Trainer Card sides and so on.
 */
export const BW2_ITEM_SHORTCUTS: ReadonlyArray<[number, number[]]> = [
  [0, [450]], [1, [442]], [2, [465]], [3, [437]], [4, [447]], [5, [471]], [6, [466]], [7, [628]], [8, [629]], [28, [621, 626]], [29, [627]], [33, [638]],
];

export function readYButton(doc: SaveDocument): number[] {
  const layout = Y_LAYOUTS[doc.family];
  const bytes = doc.block(layout.block).subarray(layout.at, layout.at + layout.length);
  // Native registration allows each code once. Keep the first occurrence without changing the save.
  const codes = new Set<number>();
  for (const code of bytes) {
    if (code === layout.empty) break;
    codes.add(code);
  }
  return [...codes];
}

export function writeYButton(doc: SaveDocument, codes: number[]): void {
  const layout = Y_LAYOUTS[doc.family];
  if (codes.length > layout.length) throw new Error(`The Y button holds ${layout.length} shortcuts.`);
  const bytes = doc.block(layout.block);
  for (let i = 0; i < layout.length; i++) bytes[layout.at + i] = i < codes.length ? codes[i] : layout.empty;
}

export const BW1_ITEM_SHORTCUTS: ReadonlyArray<[number, number[]]> = BW2_ITEM_SHORTCUTS.filter(([code]) => code <= 6);
const itemShortcuts = (family: "BW1" | "BW2") => (family === "BW2" ? BW2_ITEM_SHORTCUTS : BW1_ITEM_SHORTCUTS);

export function shortcutForItem(item: number, family: "BW1" | "BW2" = "BW2"): number | undefined {
  return itemShortcuts(family).find(([, items]) => items.includes(item))?.[0];
}

export function itemsForShortcut(code: number, family: "BW1" | "BW2" = "BW2"): number[] {
  return itemShortcuts(family).find(([value]) => value === code)?.[1] ?? [];
}
