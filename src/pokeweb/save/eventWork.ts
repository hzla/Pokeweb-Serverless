/**
 * Saved event work (block 45): work words, then the saved flag bitmap, then bytes the editor never touches.
 * - Black 2 / White 2: u16[431] (works 0x4000-0x41AE), flags 1-0xBF7 in 0x17F bytes at +0x35E, the hidden-item
 *   respawn byte at +0x4DD.
 * - Black / White: u16[318] (works 0x4000-0x413D), flags 1-0xB5F in 0x16C bytes at +0x27C, the time-flag state at +0x3E8.
 * Flag IDs 0x4000-0x403F are temporary flags in RAM and aren't saved. Bit 0 of the flag bank is reserved.
 */
import type { SaveFamily } from "../itemSaveFormat";
import { BLOCKS, type SaveDocument } from "./document";
import { put16, u16 } from "./bytes";

export type EventLayout = {
  works: number;
  flagsAt: number;
  flagBytes: number;
  lastFlag: number;
  /** Flags the game clears at the start of each day. */
  daily: [number, number];
  /** The first trainer's flag; a trainer's flag is this plus its ID. */
  trainerBase: number;
  /** The first hidden item's flag, and how many the game has. */
  hiddenBase: number;
  hiddenCount: number;
  /** The byte the daily reset sets, so the hidden items that come back may come back. */
  respawnByte: number;
};

export const EVENT_LAYOUTS: Record<SaveFamily, EventLayout> = {
  BW2: { works: 431, flagsAt: 0x35e, flagBytes: 0x17f, lastFlag: 0xbf7, daily: [0xaa0, 0xb03], trainerBase: 0x5f0, hiddenBase: 0xb04, hiddenCount: 244, respawnByte: 0x4dd },
  BW1: { works: 318, flagsAt: 0x27c, flagBytes: 0x16c, lastFlag: 0xb5f, daily: [0xaa0, 0xb5f], trainerBase: 1420, hiddenBase: 900, hiddenCount: 177, respawnByte: 0x3e8 },
};

/** The trainers the game itself sets up for rematches (pokebw2 trainer_script.c). */
export const BW2_REBATTLE_TRAINERS = [0x5f, 0x60, 0xb7, 0xb8, 0xb9, 0xba, 0x128, 0x12b, 0x12e, 0x12f, 0x14d, 0x2f0];

export const FIRST_WORK = 0x4000;

export class EventWork {
  readonly layout: EventLayout;
  constructor(private readonly doc: SaveDocument) {
    this.layout = EVENT_LAYOUTS[doc.family];
  }

  private get block(): Uint8Array { return this.doc.block(BLOCKS.eventWork); }

  hasFlag(id: number): boolean { return id >= 1 && id <= this.layout.lastFlag; }

  flag(id: number): boolean {
    if (!this.hasFlag(id)) return false;
    return (this.block[this.layout.flagsAt + (id >> 3)] & (1 << (id & 7))) !== 0;
  }

  setFlag(id: number, value: boolean): void {
    if (!this.hasFlag(id)) throw new Error(`Flag ${id} isn't saved.`);
    const at = this.layout.flagsAt + (id >> 3), mask = 1 << (id & 7);
    this.block[at] = value ? this.block[at] | mask : this.block[at] & ~mask;
  }

  hasWork(id: number): boolean { return id >= FIRST_WORK && id < FIRST_WORK + this.layout.works; }

  work(id: number): number {
    if (!this.hasWork(id)) return 0;
    return u16(this.block, (id - FIRST_WORK) * 2);
  }

  setWork(id: number, value: number): void {
    if (!this.hasWork(id)) throw new Error(`Work ${id.toString(16)} isn't saved.`);
    put16(this.block, (id - FIRST_WORK) * 2, Math.max(0, Math.min(0xffff, Math.round(value))));
  }

  /** What the game does at the start of a day: clear the daily flags and let returning hidden items come back. */
  startNewDay(): number {
    let cleared = 0;
    for (let id = this.layout.daily[0]; id <= this.layout.daily[1]; id++) if (this.flag(id)) { this.setFlag(id, false); cleared++; }
    this.block[this.layout.respawnByte] = 1;
    return cleared;
  }
}
