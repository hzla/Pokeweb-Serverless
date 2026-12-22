import { align, readU32, writeU32 } from "../nds/binary";
import { findHiddenItemArenaBlock, GEN5_HEAP_START_OFFSETS } from "./hiddenItemArena";

const MAGIC = Uint8Array.of(0x50, 0x57, 0x41, 0x39, 0x48, 0x4c, 0x50, 0x31);
const HEADER_BYTES = 16;
const MAX_HELPER_BYTES = 0x1000;

/** Return the end of a helper reservation recognized by the native installers and PMC. */
export function readNativeArm9HelperEnd(arm9: Uint8Array, start: number): number | undefined {
  if (start < 0 || start + HEADER_BYTES > arm9.length || !MAGIC.every((value, i) => arm9[start + i] === value)) return undefined;
  const size = readU32(arm9, start + 8);
  const end = start + align(HEADER_BYTES + size, 32);
  if (!size || size > MAX_HELPER_BYTES || end > arm9.length || readU32(arm9, start + 12) !== end - start) return undefined;
  return end;
}

/** Helpers can precede the hidden item table or exist without one. */
export function* nativeArm9Helpers(arm9: Uint8Array) {
  for (let start = 0x1f0000; start + 32 <= arm9.length; start += 32) {
    const end = readNativeArm9HelperEnd(arm9, start);
    if (end === undefined) continue;
    yield { start, end };
    start = end - 32;
  }
}

export function hasNativeArm9Arena(arm9: Uint8Array): boolean {
  return findHiddenItemArenaBlock(arm9) !== undefined || !nativeArm9Helpers(arm9).next().done;
}

/** Stock layouts keep their old helper positions. All tagged allocations share the live heap boundary. */
export function reserveArm9Helper(
  arm9: Uint8Array, arm9RamAddress: number, version: keyof typeof GEN5_HEAP_START_OFFSETS, size: number,
): { arm9: Uint8Array; helperOffset: number } | undefined {
  if (!hasNativeArm9Arena(arm9)) return undefined;
  const arenaAt = GEN5_HEAP_START_OFFSETS[version];
  const floor = readU32(arm9, arenaAt);
  const marker = align(floor - arm9RamAddress, 32);
  const end = marker + align(HEADER_BYTES + size, 32);
  if (!size || size > MAX_HELPER_BYTES || floor < arm9RamAddress + arm9.length || floor % 4 !== 0 || arm9RamAddress + end >= 0x02400000) {
    throw new Error("The ARM9 arena cannot safely reserve another native helper.");
  }

  const out = new Uint8Array(end);
  out.set(arm9);
  out.set(MAGIC, marker);
  writeU32(out, marker + 8, size);
  writeU32(out, marker + 12, end - marker);
  writeU32(out, arenaAt, arm9RamAddress + end);
  return { arm9: out, helperOffset: marker + HEADER_BYTES };
}
