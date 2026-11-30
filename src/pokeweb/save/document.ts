/**
 * One recovered main save: the family (Black / White or Black 2 / White 2), its layout (retail, or Pokeweb's Item
 * Expansion "PWI2"), and a working copy of every block's payload. Section codecs read and change these payloads; nothing
 * else in the file is touched. Writing rebuilds both main copies with encodeSave (which keeps the extra-save area and
 * every byte after it) and recovers the result again to prove each payload round-trips exactly.
 */
import { detectSaveFormat, encodeSave, recoverSave, saveLayout, type SaveFamily, type SaveLayout } from "../itemSaveFormat";
import { equalBytes as sameBytes } from "../../nds/binary";

export type SaveGame = "B" | "W" | "B2" | "W2";

const GAME_BY_VERSION: Record<number, SaveGame> = { 20: "W", 21: "B", 22: "W2", 23: "B2" };
export const GAME_NAMES: Record<SaveGame, string> = { B: "Black", W: "White", B2: "Black 2", W2: "White 2" };

/** Block numbers of the main save. Both families share the first ones; the rest differ where noted. */
export const BLOCKS = {
  boxMain: 0,
  firstBox: 1,
  bag: 25,
  party: 26,
  trainer: 27,
  battleLog: [29, 30, 31] as const,
  cgear: 32,
  eventWork: 45,
  battleBox: 49,
  money: 52,
  /** Black 2 / White 2: the Pokédex. Black / White: the Y button's shortcuts. */
  block54: 54,
  metTrainers: 68,
} as const;

export class SaveDocument {
  readonly family: SaveFamily;
  readonly format: "retail" | "expanded";
  readonly layout: SaveLayout;
  readonly game: SaveGame;
  readonly generation: number;
  readonly copy: number;
  readonly recoveredBlocks: number;
  readonly counts: number[];
  readonly source: Uint8Array;
  readonly payloads: Uint8Array[];
  private readonly original: Uint8Array[];

  private constructor(source: Uint8Array, family: SaveFamily, format: "retail" | "expanded") {
    this.source = source;
    this.family = family;
    this.format = format;
    this.layout = saveLayout(family, format);
    const recovered = recoverSave(source, this.layout);
    this.payloads = recovered.payloads.map((payload) => payload.slice());
    this.original = recovered.payloads.map((payload) => payload.slice());
    this.counts = recovered.counts;
    this.generation = recovered.generation;
    this.copy = recovered.copy;
    this.recoveredBlocks = recovered.recoveredBlocks;
    const version = this.payloads[BLOCKS.trainer][0x1f];
    const game = GAME_BY_VERSION[version];
    if (!game || (family === "BW2") !== game.endsWith("2")) {
      throw new Error(`This save's game version (${version}) doesn't match its ${family === "BW2" ? "Black 2 / White 2" : "Black / White"} layout.`);
    }
    this.game = game;
  }

  /** Finds the family and layout from the footers, as the game does at boot, and recovers one coherent generation. */
  static open(raw: Uint8Array): SaveDocument {
    const found: Array<{ family: SaveFamily; format: "retail" | "expanded" }> = [];
    const problems: string[] = [];
    for (const family of ["BW2", "BW1"] as const) {
      const format = detectSaveFormat(raw, family);
      if (format === "mixed") problems.push("This save has both a retail and an Item Expansion footer, so it can't be read safely. Restore an earlier copy of the file.");
      if (format === "retail" || format === "expanded") found.push({ family, format });
    }
    if (problems.length) throw new Error(problems[0]);
    if (!found.length) throw new Error("No Black, White, Black 2 or White 2 save was found in this file. It may be empty, from another game, or damaged.");
    let lastError: unknown;
    for (const { family, format } of found) {
      try { return new SaveDocument(raw, family, format); } catch (error) { lastError = error; }
    }
    const detail = lastError instanceof Error ? lastError.message : "";
    if (/coherent/u.test(detail)) {
      throw new Error("Neither copy of this save passes its checksums, so it can't be edited safely. The file may be damaged, or written by a tool or patch that changed blocks without updating them. Try an earlier copy of the save.");
    }
    throw lastError instanceof Error ? lastError : new Error("The save couldn't be recovered.");
  }

  block(index: number): Uint8Array {
    const payload = this.payloads[index];
    if (!payload) throw new Error(`The save has no block ${index}.`);
    return payload;
  }

  /** Block offsets within one main copy. */
  blockOffset(index: number): number {
    return this.layout.blocks[index]?.offset ?? 0;
  }

  changedBlocks(): number[] {
    return this.payloads.flatMap((payload, index) => (sameBytes(payload, this.original[index]) ? [] : [index]));
  }

  /** The byte ranges changed in a block, merged, for the review before export. */
  changedRanges(index: number): Array<[number, number]> {
    const now = this.payloads[index], was = this.original[index];
    const ranges: Array<[number, number]> = [];
    for (let i = 0; i < now.length; i++) {
      if (now[i] === was[i]) continue;
      const last = ranges[ranges.length - 1];
      if (last && i - last[1] <= 4) last[1] = i + 1;
      else ranges.push([i, i + 1]);
    }
    return ranges;
  }

  originalBlock(index: number): Uint8Array {
    return this.original[index].slice();
  }

  /** Puts a block back as the save had it. */
  revertBlock(index: number): void {
    this.payloads[index].set(this.original[index]);
  }

  /**
   * The edited flash image. Both main copies are rebuilt from the payloads with the recovered generation, the extra-save
   * area and the raw tail are kept, and the result is recovered again: any payload that doesn't come back exactly fails.
   */
  encode(): Uint8Array {
    const bytes = encodeSave(this.source, this.layout, this.payloads, this.counts, this.generation);
    const check = recoverSave(bytes, this.layout);
    check.payloads.forEach((payload, index) => {
      if (!sameBytes(payload, this.payloads[index])) throw new Error(`Block ${index} didn't survive writing. Nothing was saved.`);
    });
    const tail = this.layout.regionSize * 2;
    for (let i = tail; i < bytes.length; i++) {
      if (bytes[i] !== this.source[i]) throw new Error("The area after the main save changed while writing. Nothing was saved.");
    }
    return bytes;
  }
}
