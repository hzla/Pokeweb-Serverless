import { readU32 } from "../nds/binary";
import { loadOverlayTable } from "../nds/code";
import type { BaseRom } from "./constants";

// Identify FieldMapConfig by the dimensions and flags in the first two rows,
// independently of the ROM revision, overlay load address and patched capacities.
export function fieldMapLimits(data: Uint8Array, rows: number): number[] {
  const stride = 72;
  const first = [0x200000, 0x400000, 0x20002, 1, 8, 0x10001, 1];
  const second = [0x800000, 0x800000, 0x30002, 0, 8];
  let limits: number[] = [];
  for (let at = 0; at + stride * rows <= data.length; at += 4) {
    if (readU32(data, at) !== first[0] || !first.every((word, i) => readU32(data, at + 4 * i) === word)
      || !second.every((word, i) => readU32(data, at + stride + 4 * i) === word)) continue;
    if (limits.length) return []; // Ambiguous table, don't invent a limit.
    limits = Array.from({ length: rows }, (_, i) => readU32(data, at + i * stride + 52));
    if (limits.some(value => !value || value > 0x400000)) return [];
  }
  return limits;
}

export function loadFieldMapLimits(game: BaseRom, table: Uint8Array, file: (id: number) => Uint8Array, overlays?: Partial<Record<number, Uint8Array>>): number[] {
  const id = game === "BW2" ? 36 : 21;
  try {
    const data = overlays?.[id] ?? loadOverlayTable(table, (_, fileId) => file(fileId), new Set([id])).get(id)?.data;
    return data ? fieldMapLimits(data, game === "BW2" ? 29 : 21) : [];
  } catch { return []; }
}
