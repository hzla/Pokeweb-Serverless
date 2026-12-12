import { readU16, readU32, writeU16, writeU32 } from "../nds/binary";
import { HIDDEN_ITEM_ARENA_CAPACITY } from "./hiddenItemArena";
import type { ProjectState } from "./projectStore";
import { resolveScriptId } from "./scriptIdModel";

export const FIRST_HIDDEN_ITEM_SCRIPT = 8000;
export const MAX_HIDDEN_ITEM_COUNT = HIDDEN_ITEM_ARENA_CAPACITY;
const FIRST_SCRIPT = FIRST_HIDDEN_ITEM_SCRIPT;
const REWARD_BYTES = 30;
const REWARD_SIGNATURE = [0x2e, 0x2a, 0x8000, null, 0x2a, 0x8001, null, 0x2a, 0x8002, null, 0x1c, 2811, 0x30, 0x2f, 0x02];

export type HiddenItemReward = { scriptId: number; itemId: number; quantity: number; flag: number };

export function stockHiddenItemCount(project: ProjectState): number {
  return project.session.baseRom === "BW" ? 177 : project.session.baseRom === "BW2" ? 213 : 0;
}

/** The global hidden-item script loads item, quantity and found flag, then runs common script 2811. */
export function readHiddenItemScript(project: ProjectState, scriptId: number) {
  const slot = scriptId - FIRST_SCRIPT;
  if (!Number.isInteger(slot) || slot < 0 || slot >= MAX_HIDDEN_ITEM_COUNT) return undefined;
  const target = resolveScriptId(project, scriptId, undefined);
  if (!target) return undefined;
  const bytes = project.narcs.scripts?.rawFiles[target.fileId];
  const pointer = slot * 4;
  if (!bytes || pointer + 4 > bytes.length) return undefined;
  // Retail uses a pointer table with no end opcode. Some builders insert the standard 0xFD13.
  const first = readU32(bytes, 0) + 4;
  if (pointer + 4 > first || first > bytes.length || readU16(bytes, pointer) === 0xfd13) return undefined;
  const start = pointer + 4 + (readU32(bytes, pointer) | 0);
  if (start < first || start + REWARD_BYTES > bytes.length) return undefined;
  if (!REWARD_SIGNATURE.every((word, i) => word === null || readU16(bytes, start + i * 2) === word)) return undefined;

  return {
    bytes, start, fileId: target.fileId,
    reward: {
      scriptId,
      itemId: readU16(bytes, start + 6),
      quantity: readU16(bytes, start + 12),
      flag: readU16(bytes, start + 18),
    },
  };
}

export function hiddenItemReward(project: ProjectState, scriptId: number): HiddenItemReward | undefined {
  return readHiddenItemScript(project, scriptId)?.reward;
}

export function sharedHiddenItemBytecode(entry: NonNullable<ReturnType<typeof readHiddenItemScript>>): boolean {
  const first = readU32(entry.bytes, 0) + 4;
  const ownPointer = (entry.reward.scriptId - FIRST_SCRIPT) * 4;
  for (let pointer = 0; pointer + 4 <= first; pointer += 4) {
    if (pointer !== ownPointer && Math.abs(pointer + 4 + (readU32(entry.bytes, pointer) | 0) - entry.start) < REWARD_BYTES) return true;
  }
  return false;
}

/** First reward starts directly after the pointers (and optional end marker). */
export function hiddenItemScriptCount(bytes: Uint8Array): number {
  const first = readU32(bytes, 0) + 4;
  if (first > bytes.length || first < 4) return 0;
  if (first % 4 === 0) return first / 4;
  return first % 4 === 2 && readU16(bytes, first - 2) === 0xfd13 ? (first - 2) / 4 : 0;
}

export function appendHiddenItemScript(bytes: Uint8Array, count: number, itemId: number, quantity: number, flag: number): Uint8Array {
  if (hiddenItemScriptCount(bytes) !== count) throw new Error("The hidden item script and Dowsing counts differ.");
  const tableEnd = count * 4;
  const start = bytes.length + 4;
  const out = new Uint8Array(start + REWARD_BYTES);
  // Keep all relative jumps within the existing code valid by moving it as a unit.
  for (let at = 0; at < tableEnd; at += 4) writeU32(out, at, readU32(bytes, at) + 4);
  writeU32(out, tableEnd, start - tableEnd - 4);
  out.set(bytes.subarray(tableEnd), tableEnd + 4);
  REWARD_SIGNATURE.forEach((word, i) => { if (word !== null) writeU16(out, start + i * 2, word); });
  writeU16(out, start + 6, itemId);
  writeU16(out, start + 12, quantity);
  writeU16(out, start + 18, flag);
  return out;
}

export function hiddenItemRewardFlags(project: ProjectState): number[] {
  const flags: number[] = [];
  for (let id = FIRST_SCRIPT; id < FIRST_SCRIPT + MAX_HIDDEN_ITEM_COUNT; id += 1) {
    const reward = hiddenItemReward(project, id);
    if (reward) flags.push(reward.flag);
  }
  return flags;
}
