/**
 * The Bag (block 25) in its three encodings:
 * - retail: five fixed pockets in save order (Items 310, Key Items 83, TMs and HMs 109, Medicine 48, Berries 64 slots
 *   of {u16 item, u16 count}); Black 2 / White 2 then keep the Free Space as an 84-byte bitmap by item ID at +0x998,
 *   and Black / White keep 0x28 reserved bytes there;
 * - Item Expansion, Black 2 / White 2: version word 2, 1,023 slots, and a 128-byte Free Space bitmap at +0x1000;
 * - Item Expansion, Black / White: version word "PWB1" and 1,023 slots (no Free Space).
 * The editor keeps one list per pocket. Pockets come from the ROM's item data; a retail save's own pocket placement is
 * kept and reported when it disagrees. Bits of the Free Space bitmap are changed one item at a time, so bits for items
 * not in the Bag stay as they were.
 */
import { validateExpandedBag, type SaveFamily } from "../itemSaveFormat";
import { BLOCKS, type SaveDocument } from "./document";
import { put16, u16, u32 } from "./bytes";

export const POCKET_NAMES = ["Items", "Medicine", "TMs and HMs", "Berries", "Key Items"] as const;
/** Retail pockets in save order: [pocket, slots]. */
export const RETAIL_POCKETS: ReadonlyArray<readonly [number, number]> = [[0, 310], [4, 83], [2, 109], [1, 48], [3, 64]];
export const POCKET_SLOTS = [310, 48, 109, 64, 83];
export const POOL_SLOTS = 1023;
const RETAIL_FREE = 0x998, RETAIL_FREE_BYTES = 84;
const POOL_FREE = 0x1000, POOL_FREE_BYTES = 128;

export type BagEntry = { item: number; count: number };

export type BagModel = {
  kind: "retail" | "expanded";
  family: SaveFamily;
  /** Items by pocket (0 Items, 1 Medicine, 2 TMs and HMs, 3 Berries, 4 Key Items), in Bag order. */
  pockets: BagEntry[][];
  /** The Free Space bitmap by item ID, or undefined (Black / White). */
  free?: Uint8Array;
};

export type PocketOf = (item: number) => number | undefined;

export function maxCount(pocket: number): number {
  return pocket === 2 ? 1 : 999;
}

export function readBag(doc: SaveDocument, pocketOf: PocketOf): BagModel {
  const block = doc.block(BLOCKS.bag);
  const pockets: BagEntry[][] = [[], [], [], [], []];
  if (doc.format === "retail") {
    let at = 0;
    for (const [pocket, slots] of RETAIL_POCKETS) {
      for (let i = 0; i < slots; i++, at += 4) {
        const item = u16(block, at), count = u16(block, at + 2);
        if (item) pockets[pocket].push({ item, count });
      }
    }
    return { kind: "retail", family: doc.family, pockets, free: doc.family === "BW2" ? block.slice(RETAIL_FREE, RETAIL_FREE + RETAIL_FREE_BYTES) : undefined };
  }
  for (let slot = 0; slot < POOL_SLOTS; slot++) {
    const item = u16(block, 4 + slot * 4), count = u16(block, 6 + slot * 4);
    if (!item) continue;
    const pocket = pocketOf(item);
    // An item the ROM doesn't know is kept in Items, where the checks report it.
    pockets[pocket !== undefined && pocket >= 0 && pocket <= 4 ? pocket : 0].push({ item, count });
  }
  return { kind: "expanded", family: doc.family, pockets, free: doc.family === "BW2" ? block.slice(POOL_FREE, POOL_FREE + POOL_FREE_BYTES) : undefined };
}

export function isFree(model: BagModel, item: number): boolean {
  if (!model.free || item <= 0 || item >> 3 >= model.free.length) return false;
  return (model.free[item >> 3] & (1 << (item & 7))) !== 0;
}

export function setFree(model: BagModel, item: number, value: boolean): void {
  if (!model.free || item <= 0 || item >> 3 >= model.free.length) return;
  if (value) model.free[item >> 3] |= 1 << (item & 7);
  else model.free[item >> 3] &= ~(1 << (item & 7));
}

export type BagProblem = { pocket: number; item?: number; message: string; blocking: boolean };

/** Problems that would make the game reject or mishandle the Bag. Blocking ones stop export. */
export function bagProblems(model: BagModel, pocketOf: PocketOf, knownItem: (item: number) => boolean): BagProblem[] {
  const problems: BagProblem[] = [];
  const seen = new Map<number, number>();
  let total = 0;
  model.pockets.forEach((entries, pocket) => {
    total += entries.length;
    if (model.kind === "retail" && entries.length > POCKET_SLOTS[pocket]) {
      problems.push({ pocket, message: `${POCKET_NAMES[pocket]} holds ${entries.length} items; the pocket has ${POCKET_SLOTS[pocket]} slots.`, blocking: true });
    }
    for (const { item, count } of entries) {
      if (seen.has(item)) problems.push({ pocket, item, message: `Item ${item} is in the Bag twice.`, blocking: model.kind === "expanded" });
      seen.set(item, pocket);
      if (!knownItem(item)) problems.push({ pocket, item, message: `Item ${item} isn't in this ROM.`, blocking: model.kind === "expanded" });
      const home = pocketOf(item);
      if (home !== undefined && home !== pocket) problems.push({ pocket, item, message: `It belongs in ${POCKET_NAMES[home]}.`, blocking: false });
      const limit = maxCount(home ?? pocket);
      if (count < 1) problems.push({ pocket, item, message: "A count of 0 is dropped when you export.", blocking: false });
      if (count > limit) problems.push({ pocket, item, message: `Holds at most ${limit}.`, blocking: true });
    }
  });
  if (model.kind === "expanded" && total > POOL_SLOTS) problems.push({ pocket: 0, message: `The Bag holds ${total} items; it has ${POOL_SLOTS} slots.`, blocking: true });
  if (model.free && model.free[0] & 1) problems.push({ pocket: 0, message: "The Free Space marks item 0. It will be cleared.", blocking: false });
  return problems;
}

/** Writes the Bag back. Entries with a count of 0 are dropped. Throws on anything the format can't hold. */
export function writeBag(doc: SaveDocument, model: BagModel, pocketOf: PocketOf): void {
  const block = doc.block(BLOCKS.bag);
  const kept = model.pockets.map((entries) => entries.filter((entry) => entry.count > 0));
  if (model.free) model.free[0] &= ~1;
  if (model.kind === "retail") {
    if (doc.format !== "retail") throw new Error("This Bag doesn't match the save's format.");
    let at = 0;
    for (const [pocket, slots] of RETAIL_POCKETS) {
      const entries = kept[pocket];
      if (entries.length > slots) throw new Error(`${POCKET_NAMES[pocket]} has ${slots} slots.`);
      for (let i = 0; i < slots; i++, at += 4) {
        const entry = entries[i];
        const item = entry?.item ?? 0, count = entry?.count ?? 0;
        if (u16(block, at) !== item) put16(block, at, item);
        if (u16(block, at + 2) !== count) put16(block, at + 2, count);
      }
    }
    if (model.free) block.set(model.free, RETAIL_FREE);
    return;
  }
  if (doc.format !== "expanded") throw new Error("This Bag doesn't match the save's format.");
  // The pool: entries grouped by the ROM's pocket in pocket order, each pocket in its Bag order, then zero pairs.
  const ordered: BagEntry[] = [];
  for (let pocket = 0; pocket < 5; pocket++) {
    for (const entry of kept[pocket]) ordered.push(entry);
  }
  ordered.sort((a, b) => (pocketOf(a.item) ?? 0) - (pocketOf(b.item) ?? 0));
  if (ordered.length > POOL_SLOTS) throw new Error(`The Bag has ${POOL_SLOTS} slots.`);
  const next = block.slice();
  for (let slot = 0; slot < POOL_SLOTS; slot++) {
    put16(next, 4 + slot * 4, ordered[slot]?.item ?? 0);
    put16(next, 6 + slot * 4, ordered[slot]?.count ?? 0);
  }
  if (model.free) next.set(model.free, POOL_FREE);
  const problem = validateExpandedBag(next, { family: doc.family, pocketOf });
  if (problem) throw new Error(problem);
  block.set(next);
}

/** The pool version word, for the save check screen. */
export function poolVersion(doc: SaveDocument): number | undefined {
  return doc.format === "expanded" ? u32(doc.block(BLOCKS.bag), 0) : undefined;
}
