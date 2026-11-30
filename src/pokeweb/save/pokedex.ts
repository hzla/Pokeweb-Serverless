/**
 * The Black 2 / White 2 Pokédex (block 54): caught, four seen lists (male, female, shiny male, shiny female) and four
 * shown lists, bit per national number. Retail's lists cover national 1-672; Species Expansion keeps 673-1025 in nine
 * 45-byte lists in the other languages' area, marked "PWDX". Without the mark that area is retail data and is never read
 * or written, unless the user asks to set the extension up (and the ROM has Species Expansion).
 * Black / White keep their Pokédex elsewhere; the editor doesn't change it yet.
 */
import { BLOCKS, type SaveDocument } from "./document";
import { preparePokedexExtension, pokedexFlag, POKEDEX_CAUGHT, POKEDEX_SEEN, POKEDEX_SHOWN, setPokedexFlag } from "../speciesExpansionSaveModel";
import { u32 } from "./bytes";

const EXT_MAGIC_AT = 0x4d4;
const EXT_MAGIC = 0x58445750;
export const RETAIL_DEX_LAST = 672;

export type DexEntry = { caught: boolean; seen: boolean[]; shown: number };

export class Pokedex {
  constructor(private readonly doc: SaveDocument) {
    if (doc.family !== "BW2") throw new Error("The Black / White Pokédex isn't editable yet.");
  }

  private get block(): Uint8Array { return this.doc.block(BLOCKS.block54); }

  /** The Species Expansion area is set up in this save. */
  get extended(): boolean { return u32(this.block, EXT_MAGIC_AT) === EXT_MAGIC; }

  /** National numbers this save can hold right now. */
  get last(): number { return this.extended ? 1025 : RETAIL_DEX_LAST; }

  /** Sets the extension up as the runtime would on first use (clears the other languages' bits). */
  prepareExtension(): void { preparePokedexExtension(this.block); }

  entry(national: number): DexEntry {
    if (national < 1 || national > this.last) return { caught: false, seen: [false, false, false, false], shown: -1 };
    const seen = [0, 1, 2, 3].map((kind) => pokedexFlag(this.block, POKEDEX_SEEN + kind, national));
    const shown = [0, 1, 2, 3].findIndex((kind) => pokedexFlag(this.block, POKEDEX_SHOWN + kind, national));
    return { caught: pokedexFlag(this.block, POKEDEX_CAUGHT, national), seen, shown };
  }

  setCaught(national: number, value: boolean): void {
    this.guard(national);
    setPokedexFlag(this.block, POKEDEX_CAUGHT, national, value);
    if (value && !this.entry(national).seen.some(Boolean)) this.setSeen(national, 0, true);
  }

  /** kind: 0 male, 1 female, 2 shiny male, 3 shiny female. The first seen kind becomes the shown one. */
  setSeen(national: number, kind: number, value: boolean): void {
    this.guard(national);
    setPokedexFlag(this.block, POKEDEX_SEEN + kind, national, value);
    const entry = this.entry(national);
    if (value && entry.shown < 0) setPokedexFlag(this.block, POKEDEX_SHOWN + kind, national, true);
    if (!value && entry.shown === kind) {
      setPokedexFlag(this.block, POKEDEX_SHOWN + kind, national, false);
      const other = entry.seen.findIndex((seen, k) => seen && k !== kind);
      if (other >= 0) setPokedexFlag(this.block, POKEDEX_SHOWN + other, national, true);
    }
    if (!value && !this.entry(national).seen.some(Boolean)) setPokedexFlag(this.block, POKEDEX_CAUGHT, national, false);
  }

  private guard(national: number): void {
    if (national < 1 || national > this.last) throw new Error(`National ${national} isn't in this save's Pokédex.`);
  }
}
