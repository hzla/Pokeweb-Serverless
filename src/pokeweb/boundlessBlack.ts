import { readU16, readU32, writeU32 } from "../nds/binary";
import { getArm9CompressedStaticEnd } from "../nds/arm9ModuleParams";
import { decompressCodeWithKnownSize } from "../nds/codeCompression";
import type { NintendoDSRom } from "../nds/rom";
import { sha256Hex } from "../nds/sha256";
import type { NarcName } from "./constants";
import type { NarcStore, RawRecord } from "./projectStore";

export const BOUNDLESS_BLACK_GAME_CODE = "IMWE";
// The later shop members carry a terminator and custom prices.
export const BOUNDLESS_BLACK_STANDARD_MART_COUNT = 80;

// Boundless Black 2 v1.0.8.
const ARM9_SHA256 = "c8ee4b6473736583cd237675370b974bdc7d1cd4ea92034c53bf15c63432726f";
const ARM9_DECOMPRESSED_SIZE = 0xc37b4;
const ARM9_DECOMPRESSED_SHA256 = "b9fe008578f0de692392f20f63f2af8b3dfd14860753bac9c5d394f66d6c6e2b";
const AUTOLOAD_TABLE_OFFSET = 0xc3754;
export const BOUNDLESS_ARM9 = {
  base: 0x02004000,
  params: 0xfb0,
  autoload: AUTOLOAD_TABLE_OFFSET,
  nativeRowsSize: ARM9_DECOMPRESSED_SIZE - AUTOLOAD_TABLE_OFFSET,
  arenaLow: 0x773f0,
};
const { base: ARM9_BASE, params: MODULE_PARAMS, autoload: AUTOLOAD_TABLE, nativeRowsSize, arenaLow: ARENA_LO_LITERAL } = BOUNDLESS_ARM9;
export const BOUNDLESS_BLACK_PATCHES = {
  gear: { start: 0x0221f220, limit: 0x02221c80, path: "quick-actions/ui.narc" },
  party: { start: 0x02232080, limit: 0x02234100, path: "party-tools/ui.narc" },
} as const;
export type BoundlessBlackPatch = keyof typeof BOUNDLESS_BLACK_PATCHES;
const ORIGINAL_CGEAR_CALLBACKS = [
  [0xb1a90, 0x02198525], [0xb1b70, 0x0219858d],
  [0xb1a94, 0x0219861d], [0xb1b74, 0x0219861d],
  [0xb1a9c, 0x02198675], [0xb1b7c, 0x02198675],
  [0xb1aa0, 0x021985fd], [0xb1b80, 0x021985fd],
] as const;
const TYPE_CHART_OFFSET = 0xadd26;
const NATIONAL_DEX_TABLE_OFFSET = 0xa3e46;
const EXPANDED_ABILITY_MARKER = 0x013242;
const ABILITY_FIELDS = ["ability_1", "ability_2", "ability_3"] as const;

export const BOUNDLESS_BLACK_EDITABLE_ARCHIVES: ReadonlySet<NarcName> = new Set([
  "personal", "learnsets", "evolutions", "egg_moves", "moves", "items",
  "encounters", "trdata", "trpok", "marts", "mart_counts", "message_texts", "story_texts",
  "headers", "grottos",
]);

export function readBoundlessBlackArm9(rom: NintendoDSRom): Uint8Array | undefined {
  if (rom.idCode !== BOUNDLESS_BLACK_GAME_CODE) return undefined;
  if (rom.arm9RamAddress === ARM9_BASE &&
      getArm9CompressedStaticEnd(rom.arm9) === ARM9_BASE + rom.arm9.length &&
      readU32(rom.arm9OverlayTable, 167 * 32) === 167) {
    if (sha256Hex(rom.arm9) === ARM9_SHA256) {
      return decompressCodeWithKnownSize(rom.arm9, ARM9_DECOMPRESSED_SIZE);
    }
    const patched = readBoundlessBlackQuickActions(rom);
    if (patched) return patched;
  }
  throw new Error("This Boundless Black build is unsupported. Load Boundless Black 2 v1.0.8.");
}

function readBoundlessBlackQuickActions(rom: NintendoDSRom): Uint8Array | undefined {
  const size = rom.arm9.length + readU32(rom.arm9, rom.arm9.length - 4);
  const table = readU32(rom.arm9, MODULE_PARAMS) - ARM9_BASE;
  const rowsLength = size - table - nativeRowsSize;
  if ((rowsLength !== 16 && rowsLength !== 32) || table <= AUTOLOAD_TABLE || size > ARM9_DECOMPRESSED_SIZE + 0x5000 ||
      readU32(rom.arm9, MODULE_PARAMS + 4) !== ARM9_BASE + size) return undefined;
  const arm9 = decompressCodeWithKnownSize(rom.arm9, size);
  const patches = boundlessBlackPatchRows(arm9);
  if (!patches || !patches.size || [...patches.keys()].some((id) => rom.filenames.idOf(BOUNDLESS_BLACK_PATCHES[id].path) === undefined)) return undefined;
  const partyStart = BOUNDLESS_BLACK_PATCHES.party.start;
  const party = patches.get("party");
  const arenaLow = party ? (partyStart + party.code.length + party.bss + 31) & ~31 : partyStart;
  if (readU32(arm9, ARENA_LO_LITERAL) !== arenaLow) return undefined;
  // Verify the original ARM9 apart from the quick actions' dispatch and
  // autoload changes and their arena reservation.
  const original = arm9.slice(0, ARM9_DECOMPRESSED_SIZE);
  original.set(arm9.subarray(table, table + nativeRowsSize), AUTOLOAD_TABLE);
  writeU32(original, MODULE_PARAMS, ARM9_BASE + AUTOLOAD_TABLE);
  writeU32(original, MODULE_PARAMS + 4, ARM9_BASE + ARM9_DECOMPRESSED_SIZE);
  writeU32(original, MODULE_PARAMS + 0x14, 0x020940a4);
  writeU32(original, ARENA_LO_LITERAL, partyStart);
  const cgear = patches.get("gear");
  if (cgear) {
    const cgearStart = BOUNDLESS_BLACK_PATCHES.gear.start;
    const cgearEnd = cgearStart + cgear.code.length;
    for (const [offset, callback] of ORIGINAL_CGEAR_CALLBACKS) {
      const replacement = readU32(arm9, offset);
      if (!(replacement & 1) || replacement < cgearStart || replacement >= cgearEnd) return undefined;
      writeU32(original, offset, callback);
    }
  }
  return sha256Hex(original) === ARM9_DECOMPRESSED_SHA256 ? arm9 : undefined;
}

/** Read added autoload records in file order. Each payload occupies its own RAM range. */
export function boundlessBlackPatchRows(arm9: Uint8Array): Map<BoundlessBlackPatch, { code: Uint8Array; bss: number }> | undefined {
  const table = readU32(arm9, MODULE_PARAMS) - ARM9_BASE;
  const end = readU32(arm9, MODULE_PARAMS + 4) - ARM9_BASE;
  if (table < AUTOLOAD_TABLE || end !== arm9.length || end < table + nativeRowsSize ||
      (end - table - nativeRowsSize) % 16) return undefined;
  const patches = new Map<BoundlessBlackPatch, { code: Uint8Array; bss: number }>();
  let codeAt = AUTOLOAD_TABLE;
  for (let offset = table + nativeRowsSize; offset < end; offset += 16) {
    const start = readU32(arm9, offset);
    const id = (Object.keys(BOUNDLESS_BLACK_PATCHES) as BoundlessBlackPatch[]).find((key) => BOUNDLESS_BLACK_PATCHES[key].start === start);
    const size = readU32(arm9, offset + 4), bss = readU32(arm9, offset + 12);
    if (!id || patches.has(id) || !size || size % 4 || bss % 4 || readU32(arm9, offset + 8) ||
        codeAt + size > table || start + size + bss > BOUNDLESS_BLACK_PATCHES[id].limit) return undefined;
    patches.set(id, { code: arm9.subarray(codeAt, codeAt + size), bss });
    codeAt += size;
  }
  return codeAt === table ? patches : undefined;
}

export function boundlessBlackTypeChart(arm9: Uint8Array): NarcStore {
  return {
    name: "type_chart",
    fileId: -1,
    sourcePath: `arm9:type_chart@0x${TYPE_CHART_OFFSET.toString(16)}`,
    fileCount: 1,
    rawFiles: [arm9.slice(TYPE_CHART_OFFSET, TYPE_CHART_OFFSET + 18 ** 2)],
    records: new Map(),
    dirty: new Set(),
  };
}

export function boundlessBlackNationalNumber(arm9: Uint8Array, species: number): number {
  // The native table includes flags in its high two bits.
  return species >= 710 && species <= 1085 ? readU16(arm9, NATIONAL_DEX_TABLE_OFFSET + (species - 710) * 2) & 0x3fff : species;
}

export function unpackBoundlessBlackPersonal(raw: RawRecord): void {
  for (const [i, field] of ABILITY_FIELDS.entries()) {
    if (raw[field] !== undefined) raw[field] = boundlessBlackAbilityId(raw[field], raw["hm_2-6"], raw.padding, i);
  }
}

export function boundlessBlackAbilityId(low: number, hmFlags: number, marker: number, slot: number): number {
  return marker === EXPANDED_ABILITY_MARKER ? low | (((hmFlags >>> ((slot + 1) * 8)) & 0xff) << 8) : low;
}

export function packedBoundlessBlackPersonalField(raw: RawRecord, field: string): number | undefined {
  const ability = ABILITY_FIELDS.find((name) => name === field);
  if (ability) return raw[ability] === undefined ? undefined : raw[ability] & 0xff;
  const encoded = raw.padding === EXPANDED_ABILITY_MARKER || ABILITY_FIELDS.some((name) => raw[name] > 255);
  if (!encoded) return raw[field];
  if (field === "padding") return EXPANDED_ABILITY_MARKER;
  if (field === "hm_2-6") {
    return ABILITY_FIELDS.reduce((packed, name, i) => packed | ((raw[name] >>> 8) << ((i + 1) * 8)), raw[field] & 0xff) >>> 0;
  }
  return raw[field];
}

export function unpackBoundlessBlackTrainer(raw: RawRecord): void {
  if (raw.heal === undefined) return;
  raw.class = boundlessBlackTrainerClass(raw.class, raw.heal);
  raw.heal &= ~2;
}

export function boundlessBlackTrainerClass(low: number, flags: number): number {
  return low | ((flags & 2) << 7);
}

export function packedBoundlessBlackTrainerField(raw: RawRecord, field: string): number | undefined {
  if (field === "class") return raw.class & 0xff;
  if (field === "heal" && raw.heal !== undefined) return (raw.heal & ~2) | ((raw.class >>> 7) & 2);
  return raw[field];
}
