/**
 * The ROM a save belongs to. The save editor requires it: names (species, moves, items, abilities, places, trainers)
 * live in its text banks, and levels, stats and abilities come from its personal data, so a party Pokémon's stored
 * stats can be recalculated the way the game does. It also tells which Pokeweb patches own which save bytes (profile.ts).
 */
import { NATURES } from "../constants";
import { NintendoDSRom } from "../../nds/rom";
import { decodeRecord, type ProjectState, type RawRecord } from "../projectStore";
import { pokemonSpeciesLabel } from "../pokemonLabels";
import { nationalNumberOf, isAbsentExpansionSlot } from "../speciesExpansionIds";
import { cleanDisplayText } from "../text";
import { getTextBank } from "../textModel";
import type { SaveGame } from "./document";

/** The archives the editor reads (loading only these keeps a big ROM quick to open). */
export const SAVE_EDITOR_NARCS = ["personal", "moves", "items", "message_texts", "pokemon_icons", "pokemon_sprites", "trdata", "scripts", "overworlds", "learnsets", "headers", "town_map"] as const;

export type MoveInfo = { type: number; category: number; pp: number; power: number; accuracy: number };

export class RomContext {
  readonly rom: NintendoDSRom;
  private readonly personalCache = new Map<number, RawRecord>();

  constructor(readonly project: ProjectState, readonly fileName: string) {
    this.rom = new NintendoDSRom(project.originalRomBytes!, { fileData: "view" });
  }

  static async load(bytes: Uint8Array, fileName: string, onProgress?: (message: string) => void): Promise<RomContext> {
    const { loadProjectFromRomBytes } = await import("../loader");
    const project = await loadProjectFromRomBytes(bytes, fileName, { selectedNarcs: [...SAVE_EDITOR_NARCS] }, onProgress);
    if (project.session.generation !== "gen5") throw new Error("That ROM isn't Black, White, Black 2 or White 2.");
    return new RomContext(project, fileName);
  }

  get game(): SaveGame | undefined {
    const version = this.project.session.baseVersion;
    return version === "B" || version === "W" || version === "B2" || version === "W2" ? version : undefined;
  }

  get family(): "BW1" | "BW2" { return this.project.session.baseRom === "BW2" ? "BW2" : "BW1"; }
  get title(): string { return this.project.romInfo?.title ?? this.fileName; }
  get idCode(): string { return this.project.romInfo?.idCode ?? ""; }

  private bank(name: "moves" | "abilities" | "pokedex" | "items" | "locations" | "tr_names" | "tr_classes"): string[] {
    return this.project.texts.banks[name] ?? [];
  }

  private text(name: Parameters<RomContext["bank"]>[0], id: number, fallback: string): string {
    const value = this.bank(name)[id];
    const clean = value === undefined ? "" : cleanDisplayText(value).trim();
    return clean && clean !== "-" && clean !== "???" ? clean : fallback;
  }

  get speciesCount(): number { return this.project.narcs.personal?.rawFiles.length ?? 0; }
  get lastSpecies(): number { return Math.max(0, this.bank("pokedex").length - 1); }

  speciesName(id: number): string {
    try { return pokemonSpeciesLabel(this.project, id) || `Species ${id}`; } catch { return `Species ${id}`; }
  }

  /** A species the ROM can show: a name and personal data, and (Species Expansion) an installed slot. */
  isValidSpecies(id: number): boolean {
    if (id <= 0 || id >= this.speciesCount) return false;
    try { if (isAbsentExpansionSlot(this.project, id)) return false; } catch { /* no expansion */ }
    return Boolean(this.bank("pokedex")[id]);
  }

  nationalOf(species: number): number { return nationalNumberOf(this.project, species); }
  moveName(id: number): string { return id ? this.text("moves", id, `Move ${id}`) : "No move"; }
  itemName(id: number): string { return id ? this.text("items", id, `Item ${id}`) : "No item"; }
  abilityName(id: number): string { return id ? this.text("abilities", id, `Ability ${id}`) : "No ability"; }
  natureName(id: number): string { return NATURES[id] ?? `Nature ${id}`; }
  get moveCount(): number { return this.project.narcs.moves?.rawFiles.length ?? this.bank("moves").length; }
  get itemCount(): number { return this.project.narcs.items?.rawFiles.length ?? this.bank("items").length; }
  get abilityCount(): number { return this.bank("abilities").length; }

  locationName(id: number): string {
    if (id === 0) return "None";
    if (id < 30000) return this.text("locations", id, `Place ${id}`);
    const special: Record<number, string> = { 30001: "Link trade", 30002: "Link trade", 30003: "Kanto", 30004: "Johto", 30005: "Hoenn", 30006: "Sinnoh", 30007: "Distant land", 30008: "Traveling Man", 30009: "Riding Mountain", 30010: "Pokémon Movie", 30011: "Pokémon Dream Radar", 40001: "Lovely place", 60001: "Stranger", 60002: "Day Care Couple", 60003: "Treasure Hunter" };
    return special[id] ?? `Place ${id}`;
  }

  /** Met locations to offer: the ROM's places and the special ones. */
  locationOptions(): Array<[number, string]> {
    const places = this.bank("locations").map((_, id): [number, string] => [id, this.locationName(id)]).filter(([id, name]) => id > 0 && !/^Place /u.test(name));
    return [...places, ...[30001, 30003, 30004, 30005, 30006, 30007, 30011, 40001, 60001, 60002, 60003].map((id): [number, string] => [id, this.locationName(id)])];
  }

  trainerName(id: number): string {
    const name = this.text("tr_names", id, "");
    let trainerClass = "";
    try {
      const raw = decodeRecord(this.project, "trdata", id).raw as Record<string, unknown> | undefined;
      const cls = Number(raw?.class ?? raw?.trainer_class ?? -1);
      if (cls >= 0) trainerClass = this.text("tr_classes", cls, "");
    } catch { /* not a trainer */ }
    const label = `${trainerClass} ${name}`.trim();
    return label || `Trainer ${id}`;
  }

  get trainerCount(): number { return this.project.narcs.trdata?.rawFiles.length ?? 0; }

  /** The personal record of a species' form (forms after 0 come from form_id). */
  personal(species: number, form = 0): RawRecord {
    const base = this.record(species);
    const first = Number(base.form_id ?? 0);
    const count = Math.max(1, Number(base.num_forms ?? 1));
    if (form > 0 && form < count && first > 0) {
      const record = this.record(first + form - 1);
      if (Object.keys(record).length) return record;
    }
    return base;
  }

  formCount(species: number): number { return Math.max(1, Number(this.record(species).num_forms ?? 1)); }

  private record(id: number): RawRecord {
    let record = this.personalCache.get(id);
    if (!record) {
      try { record = decodeRecord(this.project, "personal", id).raw ?? {}; } catch { record = {}; }
      this.personalCache.set(id, record);
    }
    return record;
  }

  /** Abilities of a form: first, second, hidden (0 where it has none). */
  abilities(species: number, form = 0): [number, number, number] {
    const p = this.personal(species, form);
    return [Number(p.ability_1 ?? 0), Number(p.ability_2 ?? 0), Number(p.ability_3 ?? 0)];
  }

  /** 0-253 female chance in 254ths; 0 always male, 254 always female, 255 genderless. */
  genderRatio(species: number, form = 0): number { return Number(this.personal(species, form).gender ?? 0); }
  growthRate(species: number, form = 0): number { return Number(this.personal(species, form).exp_rate ?? 0); }
  baseFriendship(species: number): number { return Number(this.personal(species).base_happy ?? 70); }
  types(species: number, form = 0): number[] {
    const p = this.personal(species, form);
    const a = Number(p.type_1 ?? 0), b = Number(p.type_2 ?? a);
    return a === b ? [a] : [a, b];
  }
  /** Base stats in the record's order: HP, Attack, Defense, Speed, Sp. Atk, Sp. Def. */
  baseStats(species: number, form = 0): number[] {
    const p = this.personal(species, form);
    return [p.base_hp, p.base_atk, p.base_def, p.base_speed, p.base_spatk, p.base_spdef].map((v) => Number(v ?? 0));
  }

  move(id: number): MoveInfo | undefined {
    if (!id) return undefined;
    try {
      const raw = decodeRecord(this.project, "moves", id).raw as Record<string, unknown> | undefined;
      if (!raw) return undefined;
      return { type: Number(raw.type ?? 0), category: Number(raw.category ?? 0), pp: Number(raw.pp ?? 0), power: Number(raw.power ?? 0), accuracy: Number(raw.accuracy ?? 0) };
    } catch { return undefined; }
  }

  /** The Bag pocket of an item (0 Items, 1 Medicine, 2 TMs and HMs, 3 Berries, 4 Key Items), from its item data. */
  itemPocket(id: number): number | undefined {
    if (id <= 0 || id >= this.itemCount) return undefined;
    try {
      const raw = decodeRecord(this.project, "items", id).raw as Record<string, unknown> | undefined;
      if (!raw) return undefined;
      const pocket = (Number(raw.type_attribute ?? 0) >> 7) & 15;
      return pocket <= 4 ? pocket : undefined;
    } catch { return undefined; }
  }

  /** An item the ROM has: data and a real name. */
  knownItem(id: number): boolean {
    return this.itemPocket(id) !== undefined && !/^Item \d+$/u.test(this.itemName(id));
  }

  /** The Bag's description of an item (message bank 63 in Black 2 / White 2, 53 in Black / White). */
  itemDescription(id: number): string {
    if (!this.itemDescriptions) {
      try {
        this.itemDescriptions = getTextBank(this.project, "message_texts", this.family === "BW2" ? 63 : 53).map((entry) => cleanDisplayText(String(entry?.[1] ?? "")).replace(/\\[nr]/gu, " ").replace(/\s+/gu, " ").trim());
      } catch { this.itemDescriptions = []; }
    }
    return this.itemDescriptions[id] ?? "";
  }
  private itemDescriptions?: string[];

  /** The Y button's shortcut names by code (message bank 365 in Black 2 / White 2, 173 in Black / White). */
  shortcutName(code: number): string {
    if (!this.shortcutNames) {
      try {
        this.shortcutNames = getTextBank(this.project, "message_texts", this.family === "BW2" ? 365 : 173)
          .map((entry) => String(entry?.[1] ?? "").replace(/VAR\(65280, 1\)>VAR\(65280, 0\)/gu, " > ").replace(/VAR\([^)]*\)/gu, "").replace(/&/gu, "and").trim());
      } catch { this.shortcutNames = []; }
    }
    return this.shortcutNames[code] || `Shortcut ${code}`;
  }
  get shortcutCount(): number { this.shortcutName(0); return this.shortcutNames?.length ?? 0; }
  private shortcutNames?: string[];

  itemPrice(id: number): number {
    try { return Number((decodeRecord(this.project, "items", id).raw as Record<string, unknown> | undefined)?.market_value ?? 0) * 10; } catch { return 0; }
  }

  /** Level-up moves a species knows at a level: the last four learned, as the game gives a new Pokémon. */
  levelUpMoves(species: number, level: number): number[] {
    const bytes = this.project.narcs.learnsets?.rawFiles[species];
    if (!bytes) return [];
    const known: number[] = [];
    for (let at = 0; at + 4 <= bytes.length; at += 4) {
      const move = bytes[at] | (bytes[at + 1] << 8), learned = bytes[at + 2] | (bytes[at + 3] << 8);
      if (move === 0xffff || learned > level) break;
      if (!known.includes(move)) known.push(move);
    }
    return known.slice(-4);
  }

  /** The type names the ROM's type chart uses (index = type ID). */
  get typeNames(): string[] {
    return ["Normal", "Fighting", "Flying", "Poison", "Ground", "Rock", "Bug", "Ghost", "Steel", "Fire", "Water", "Grass", "Electric", "Psychic", "Ice", "Dragon", "Dark", "Fairy"];
  }
}
