/**
 * The trainer: block 27 holds the options halfword (CONFIG) at +0x00, the player's info from +0x04 (name, ID, version,
 * gender) and the play time from +0x24. Block 52 holds money (+0x00) and the Gym Badges (+0x04, first badge at bit 0).
 * The layout is the same in both families; Item Expansion moves the blocks, not the fields.
 *
 * CONFIG bits 11-13 belong to patches and are only changed when the patch's owner is confirmed (see profile.ts):
 * bit 11 Following Pokémon off, bit 12 Quick Actions Repel on (or old Autorun 1.0 off), bit 13 Autorun 1.1 off.
 */
import { BLOCKS, type SaveDocument } from "./document";
import { put16, put32, readGameString, u16, u32, writeGameString } from "./bytes";

export const CONFIG_BITS = { following: 11, repel: 12, autorun: 13 } as const;

export class Trainer {
  constructor(private readonly doc: SaveDocument) {}
  private get block(): Uint8Array { return this.doc.block(BLOCKS.trainer); }
  private get misc(): Uint8Array { return this.doc.block(BLOCKS.money); }

  get name(): string { return readGameString(this.block, 0x04, 16); }
  setName(value: string): void { writeGameString(this.block, 0x04, 16, value, 7); }
  get tid(): number { return u16(this.block, 0x14); }
  set tid(value: number) { put16(this.block, 0x14, value); }
  get sid(): number { return u16(this.block, 0x16); }
  set sid(value: number) { put16(this.block, 0x16, value); }
  get version(): number { return this.block[0x1f]; }
  get female(): boolean { return this.block[0x21] === 1; }
  set female(value: boolean) { this.block[0x21] = value ? 1 : 0; }
  get hours(): number { return u16(this.block, 0x24); }
  get minutes(): number { return this.block[0x26]; }
  get seconds(): number { return this.block[0x27]; }
  setPlayTime(hours: number, minutes: number, seconds: number): void {
    put16(this.block, 0x24, Math.max(0, Math.min(999, hours)));
    this.block[0x26] = Math.max(0, Math.min(59, minutes));
    this.block[0x27] = Math.max(0, Math.min(59, seconds));
  }

  get money(): number { return u32(this.misc, 0x00); }
  set money(value: number) { put32(this.misc, 0x00, Math.max(0, Math.min(9_999_999, Math.round(value)))); }
  get badges(): number { return this.misc[0x04]; }
  set badges(mask: number) { this.misc[0x04] = mask & 0xff; }

  get config(): number { return u16(this.block, 0x00); }
  configBit(bit: number): boolean { return (this.config & (1 << bit)) !== 0; }
  setConfigBit(bit: number, value: boolean): void {
    const next = value ? this.config | (1 << bit) : this.config & ~(1 << bit);
    if (next !== this.config) put16(this.block, 0x00, next);
  }
  /** Native options: text speed (bits 0-3), sound (4-5), battle scene off (6), battle style Set (7), C-Gear on (10). */
  get textSpeed(): number { return this.config & 0x0f; }
  set textSpeed(value: number) { put16(this.block, 0x00, (this.config & ~0x0f) | (value & 0x0f)); }
  get sound(): number { return (this.config >>> 4) & 3; }
  set sound(value: number) { put16(this.block, 0x00, (this.config & ~0x30) | ((value & 3) << 4)); }
}

/** Gym Badges of each family, first badge first. */
export const BADGES: Record<"BW1" | "BW2", string[]> = {
  BW2: ["Basic Badge (Cheren)", "Toxic Badge (Roxie)", "Insect Badge (Burgh)", "Bolt Badge (Elesa)", "Quake Badge (Clay)", "Jet Badge (Skyla)", "Legend Badge (Drayden)", "Wave Badge (Marlon)"],
  BW1: ["Trio Badge (Cilan, Chili or Cress)", "Basic Badge (Lenora)", "Insect Badge (Burgh)", "Bolt Badge (Elesa)", "Quake Badge (Clay)", "Jet Badge (Skyla)", "Freeze Badge (Brycen)", "Legend Badge (Drayden or Iris)"],
};
