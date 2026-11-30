/**
 * Where Pokémon live in a save: the party (block 26: count at +0x04, six 220-byte records from +0x08), the 24 PC boxes
 * (blocks 1-24, thirty 136-byte records each) with their names and wallpapers (block 0), and the Battle Box (block 49:
 * six 136-byte records, a 20-character name at +0x330 and a lock mask at +0x358). The layout is the same in both
 * families and both save formats. Records are written encrypted straight back into the block they came from.
 */
import { BLOCKS, type SaveDocument } from "./document";
import { put32, readGameString, u32, writeGameString } from "./bytes";
import { emptyPk5, Pk5, PK5_PARTY_SIZE, PK5_STORED_SIZE } from "./pk5";

export type SlotArea = "party" | "box" | "battle";
export type SlotRef = { area: SlotArea; box: number; index: number };

export const BOX_COUNT = 24;
export const BOX_SLOTS = 30;
export const TEAM_SLOTS = 6;
const PARTY_COUNT = 0x04;
const PARTY_RECORDS = 0x08;
const BOX_NAMES = 0x04;
const BOX_NAME_STRIDE = 0x28;
const WALLPAPERS = 0x3c4;
const BOX_TRAY_COUNT = 0x3dd;
const BATTLE_NAME = 0x330;
const BATTLE_LOCKS = 0x358;

export const slotKey = (ref: SlotRef): string => (ref.area === "box" ? `x:${ref.box}:${ref.index}` : `${ref.area === "party" ? "p" : "b"}:${ref.index}`);
export function parseSlotKey(key: string): SlotRef {
  const [area, a, b] = key.split(":");
  if (area === "x") return { area: "box", box: Number(a), index: Number(b) };
  return { area: area === "p" ? "party" : "battle", box: 0, index: Number(a) };
}

export class PokemonStorage {
  constructor(private readonly doc: SaveDocument) {}

  private location(ref: SlotRef): { block: Uint8Array; at: number; size: number } {
    if (ref.index < 0) throw new Error("No such slot.");
    if (ref.area === "party") {
      if (ref.index >= TEAM_SLOTS) throw new Error("The party has six slots.");
      return { block: this.doc.block(BLOCKS.party), at: PARTY_RECORDS + ref.index * PK5_PARTY_SIZE, size: PK5_PARTY_SIZE };
    }
    if (ref.area === "battle") {
      if (ref.index >= TEAM_SLOTS) throw new Error("The Battle Box has six slots.");
      return { block: this.doc.block(BLOCKS.battleBox), at: ref.index * PK5_STORED_SIZE, size: PK5_STORED_SIZE };
    }
    if (ref.box < 0 || ref.box >= BOX_COUNT || ref.index >= BOX_SLOTS) throw new Error("No such box slot.");
    return { block: this.doc.block(BLOCKS.firstBox + ref.box), at: ref.index * PK5_STORED_SIZE, size: PK5_STORED_SIZE };
  }

  get partyCount(): number {
    return Math.min(TEAM_SLOTS, this.doc.block(BLOCKS.party)[PARTY_COUNT]);
  }

  /** The Pokémon in a slot, or undefined. Party slots past the count are empty whatever they hold. */
  get(ref: SlotRef): Pk5 | undefined {
    if (ref.area === "party" && ref.index >= this.partyCount) return undefined;
    const { block, at, size } = this.location(ref);
    const pk = Pk5.fromEncrypted(block.subarray(at, at + size));
    return pk.isEmpty ? undefined : pk;
  }

  /** The raw encrypted bytes of a slot (for slots whose record doesn't check out). */
  raw(ref: SlotRef): Uint8Array {
    const { block, at, size } = this.location(ref);
    return block.slice(at, at + size);
  }

  /** Writes a Pokémon (resized to the slot) or an empty record. The party count is the caller's (setParty). */
  private write(ref: SlotRef, pk: Pk5 | undefined): void {
    const { block, at, size } = this.location(ref);
    const record = pk ? (pk.data.length === size ? pk : pk.resized(size)).encrypt() : emptyPk5(size);
    block.set(record, at);
  }

  set(ref: SlotRef, pk: Pk5 | undefined): void {
    if (ref.area === "party") {
      const party = this.party();
      party[ref.index] = pk;
      this.setParty(party);
      return;
    }
    this.write(ref, pk);
  }

  party(): Array<Pk5 | undefined> {
    return Array.from({ length: TEAM_SLOTS }, (_, index) => this.get({ area: "party", box: 0, index }));
  }

  /** The party closes up: Pokémon first, in order, then empty records, and the count. */
  setParty(members: Array<Pk5 | undefined>): void {
    const present = members.filter((pk): pk is Pk5 => Boolean(pk));
    if (present.length > TEAM_SLOTS) throw new Error("The party holds six Pokémon.");
    const oldCount = this.partyCount;
    // Only records that change are rewritten, so untouched slots keep their exact bytes (stale records past the count
    // included).
    for (let index = 0; index < TEAM_SLOTS; index++) {
      const ref = { area: "party" as const, box: 0, index };
      const next = present[index];
      if (next) {
        const current = index < oldCount ? this.get(ref) : undefined;
        const resized = next.data.length === PK5_PARTY_SIZE ? next : next.resized(PK5_PARTY_SIZE);
        if (!current || !current.data.every((byte, i) => byte === resized.data[i]) || !current.checksumValid) this.write(ref, resized);
      } else if (index < oldCount) {
        this.write(ref, undefined);
      }
    }
    const block = this.doc.block(BLOCKS.party);
    if (block[PARTY_COUNT] !== present.length) block[PARTY_COUNT] = present.length;
  }

  box(box: number): Array<Pk5 | undefined> {
    return Array.from({ length: BOX_SLOTS }, (_, index) => this.get({ area: "box", box, index }));
  }

  battle(): Array<Pk5 | undefined> {
    return Array.from({ length: TEAM_SLOTS }, (_, index) => this.get({ area: "battle", box: 0, index }));
  }

  boxName(box: number): string {
    return readGameString(this.doc.block(BLOCKS.boxMain), BOX_NAMES + box * BOX_NAME_STRIDE, BOX_NAME_STRIDE);
  }

  setBoxName(box: number, name: string): void {
    writeGameString(this.doc.block(BLOCKS.boxMain), BOX_NAMES + box * BOX_NAME_STRIDE, BOX_NAME_STRIDE, name, 8);
  }

  wallpaper(box: number): number { return this.doc.block(BLOCKS.boxMain)[WALLPAPERS + box]; }
  setWallpaper(box: number, value: number): void { this.doc.block(BLOCKS.boxMain)[WALLPAPERS + box] = value; }
  get currentBox(): number { return u32(this.doc.block(BLOCKS.boxMain), 0); }
  set currentBox(value: number) { put32(this.doc.block(BLOCKS.boxMain), 0, value); }
  /** How many boxes the game has opened: 8, 16 or 24. */
  get openBoxes(): number { return this.doc.block(BLOCKS.boxMain)[BOX_TRAY_COUNT]; }
  set openBoxes(value: number) { this.doc.block(BLOCKS.boxMain)[BOX_TRAY_COUNT] = value; }

  get battleBoxName(): string { return readGameString(this.doc.block(BLOCKS.battleBox), BATTLE_NAME, 0x28); }
  setBattleBoxName(name: string): void { writeGameString(this.doc.block(BLOCKS.battleBox), BATTLE_NAME, 0x28, name, 8); }
  /** The Battle Box's native lock mask (kept on Pokémon edits). */
  get battleBoxLocks(): number { const b = this.doc.block(BLOCKS.battleBox); return b[BATTLE_LOCKS] | (b[BATTLE_LOCKS + 1] << 8); }

  /** Every occupied slot, for searches and counts. */
  *all(): Generator<{ ref: SlotRef; pk: Pk5 }> {
    for (let index = 0; index < TEAM_SLOTS; index++) {
      const ref = { area: "party" as const, box: 0, index };
      const pk = this.get(ref);
      if (pk) yield { ref, pk };
    }
    for (let box = 0; box < BOX_COUNT; box++) for (let index = 0; index < BOX_SLOTS; index++) {
      const ref = { area: "box" as const, box, index };
      const pk = this.get(ref);
      if (pk) yield { ref, pk };
    }
    for (let index = 0; index < TEAM_SLOTS; index++) {
      const ref = { area: "battle" as const, box: 0, index };
      const pk = this.get(ref);
      if (pk) yield { ref, pk };
    }
  }
}
