/**
 * The mastersheet bundle: everything the sheet shows as one plain object, so the same renderer can draw it in Pokeweb,
 * in Dynamic Calc's Mastersheet tab or as a standalone site without the ROM. docs/mastersheet-bundle.md describes
 * every field and what other games put in them. Pokeweb builds it from a ROM (src/pokeweb/mastersheetBundle.ts).
 *
 * Moves and abilities are pointed at by ID (learnsets, parties), so their details are written once.
 */

export const MASTERSHEET_BUNDLE_FORMAT = "mastersheet";
export const MASTERSHEET_BUNDLE_VERSION = 1;

// ---------- Game ----------

/** The game's rules the renderer needs to know about, where they differ between generations. */
export type BundleGame = {
  /** Pokeweb's base ROM: "BW", "BW2", "HGSS", "Pt", "DP". */
  base: string;
  generation: number;
  rules: {
    /** "move": each move has its own category (Gen 4+). "type": the category comes from the type (Gen 3 and earlier). */
    categoryBy: "move" | "type";
    /** The ability slots a Pokémon has: Gen 5+ adds a hidden one. */
    abilitySlots: BundleAbilitySlot[];
  };
};

export type BundleAbilitySlot = 1 | 2 | "hidden";

/** A type's `id` is its type icon (`types/<id>.png`). `color` is for a type the stylesheet has no --msv-type-<name> for. */
export type BundleType = { id: number; name: string; color?: string };

// ---------- Sheet ----------

export type MsInline = { type: "text"; text: string } | { type: "link"; text: string; href: string };

/** Source lines (0-based, `end` exclusive), so the editor can find what it shows. */
export type MsSourceRange = { start: number; end: number };

export type MsBlock = MsBlockContent & { src: MsSourceRange };

export type MsBlockContent =
  | { kind: "heading"; id: string; level: 3 | 4; text: string }
  | { kind: "text"; parts: MsInline[] }
  | { kind: "list"; items: MsInline[][] }
  | { kind: "trainer"; trainerId: number; role: MsTrainerRole; notes: MsInline[] }
  | { kind: "encounter"; tableId: number }
  /**
   * An item entry's first value only chooses the icon; its text is free-form (it can list other items, places…).
   * `tmType` is set for icons written as "TM Fire" / "HM Water": a TM disc in that type's colour.
   */
  | { kind: "items"; title: string; description: string; entries: Array<{ name: string; itemId?: number; tmType?: string; note?: string }> }
  /** A gift's form selects its sprite even if it shares a personal record with the base form. */
  | { kind: "gifts"; title: string; description: string; entries: Array<{ name: string; personalId?: number; form?: number; note?: string }> }
  | { kind: "notice"; title: string; text: string; color?: string; frame: "sign" | "system" };

export type MsTrainerRole = "mandatory" | "optional" | "rematch" | "other";

export type MsPage = {
  id: string;
  kind: "intro" | "area";
  title: string;
  splitId?: string;
  blocks: MsBlock[];
  /** From its heading (the sheet's first line for the introduction) to the next page. */
  src: MsSourceRange;
  /** The `#`/`##` line naming it; none for an introduction that has no title line. */
  headingLine?: number;
  /** Zones linked with `!zones` under the heading, for Fill from the ROM. */
  zones: number[];
  zonesLine?: number;
  /** Fill suggestions marked not needed (`!skip`): "tr 180", "enc 44", "item 417". */
  skips: string[];
  skipLine?: number;
};

export type MsSplit = {
  id: string;
  title: string;
  detail?: string;
  pageIds: string[];
  /** From its `#` line to the next split. */
  src: MsSourceRange;
  headingLine: number;
};

/** A split, and the Gym Leader whose badge case portrait it wears (BW2's first eight splits). */
export type BundleSplit = MsSplit & { leader?: number };

export type BundleSheet = { title: string; splits: BundleSplit[]; pages: MsPage[] };

/** Names the author marked, by name in lowercase without spaces or punctuation ("razzberry"). */
export type MsHighlights = { changed?: Record<string, number>; minor?: Record<string, number>; new?: Record<string, number> };

// ---------- Trainers ----------

export type MsPlacement = {
  zoneId: number;
  zoneName: string;
  npcIndex: number;
  /** Tile coordinates: x east, z south, y height (as the overworld file stores them). */
  tileX: number;
  tileZ: number;
  height: number;
  /** 0 up, 1 down, 2 left, 3 right. */
  direction: number;
  objCode: number;
};

/**
 * A trainer's Pokémon. Moves are move IDs; `abilityId` is set when the ability's name is in the ROM's bank, and `mega`
 * (a personal ID) when it Mega Evolves in battle.
 */
export type BundlePartyMon = {
  slot: number;
  personalId: number;
  species: number;
  form: number;
  name: string;
  level: number;
  gender: string;
  ivs: number;
  nature: string;
  ability: string;
  abilityId?: number;
  item?: { id?: number; name: string };
  mega?: number;
  moves: number[];
};

export type BundleTrainer = {
  id: number;
  name: string;
  className: string;
  classId: number;
  battleType: string;
  party: BundlePartyMon[];
  placements: MsPlacement[];
};

// ---------- Wild Pokémon ----------

export type MsEncounterSlot = { personalId: number; species: number; form: number; name: string; minLevel: number; maxLevel: number; chance: number };

/** Something a group of slots depends on besides the method: a season, a time of day, a swarm, the weather. */
export type BundleEncounterCondition = { kind: string; label: string };

/**
 * One method under one set of conditions, with its own encounter rate: Gen 5 grass in spring, HGSS surfing at
 * night. `enc_type` is the method ("grass", "grass_doubles", "surf", "super_rod"...), `label` how it's shown.
 */
export type BundleEncounterGroup = { enc_type: string; label: string; rate: number; conditions: BundleEncounterCondition[]; slots: MsEncounterSlot[] };

export type BundleEncounterTable = { id: number; name: string; zones: Array<{ zoneId: number; name: string }>; groups: BundleEncounterGroup[] };

// ---------- Pokémon, moves, abilities, items ----------

export type BaseStats = { hp: number; atk: number; def: number; spa: number; spd: number; spe: number };

export type BundlePokemon = {
  personalId: number;
  /** The species and form its sprites are named by; a form's personal ID isn't a sprite number. */
  species: number;
  form: number;
  name: string;
  types: string[];
  stats: BaseStats;
  abilities: Array<{ id: number; slot: BundleAbilitySlot }>;
  height: number;
  weight: number;
  catchRate: number;
  genderRatio: number;
  eggGroups: string[];
  evolutions: Array<{ targetId: number; method: string }>;
  /** Level-up moves as [level, move ID]. */
  learnset: Array<[number, number]>;
  /** The base game's numbers, only when this hack changed them. */
  vanilla?: { stats: BaseStats };
};

export type MsMove = { id: number; name: string; type: string; category: string; power: number; accuracy: number; pp: number; priority: number };

/** A stat change the move makes, with its chance (100 when it always happens). */
export type MsMoveStatChange = { stat: string; stages: number; chance: number };

export type MsMoveDetail = MsMove & {
  description: string;
  /** The battle effect the move runs (its AI sequence label), and the kind of effect it has. */
  effect: string;
  effectCategory: string;
  target: string;
  /** The added effect (Chance to burn, Binding effect…), and its chance; 0 when the move has none. */
  secondary: string;
  effectChance: number;
  statusTurns?: { min: number; max: number };
  statChanges: MsMoveStatChange[];
  flinch: number;
  critStage: number;
  /** Percent of the damage dealt that the user takes as recoil, or that it drains back as HP. */
  recoil: number;
  drain: number;
  /** Percent of the user's max HP the move restores. */
  healing: number;
  hits?: { min: number; max: number };
  /** The move's flags, in the game's bit order, as short labels. */
  flags: string[];
};

export type BundleMove = MsMoveDetail & { vanilla?: { power: number; accuracy: number; pp: number } };

export type MsAbilityDetail = { name: string; description: string };

export type MsItemSourceKind = "ground" | "wild" | "reward" | "mart";

/** Where an item can be found, by method. `zoneName` / `personalId` / `trainerId` let the viewer link to the sheet. */
export type MsItemSource = {
  kind: MsItemSourceKind;
  place: string;
  zoneName?: string;
  personalId?: number;
  trainerId?: number;
  /** How many of this source there are, e.g. two item balls on one route. */
  count: number;
};

export type BundleItem = { name: string; description: string; sources: MsItemSource[] };

/** A Mega Evolution route between two personal records ("Holds Venusaurite", "Knows Dragon Ascent"). */
export type BundleMegaEvolution = { from: number; to: number; trigger: string };

// ---------- The bundle ----------

export type MastersheetBundle = {
  format: typeof MASTERSHEET_BUNDLE_FORMAT;
  version: typeof MASTERSHEET_BUNDLE_VERSION;
  game: BundleGame;
  sheet: BundleSheet;
  /** The trainers the sheet shows, by trainer ID. */
  trainers: Record<number, BundleTrainer>;
  /** Every wild table a zone uses, and any other table the sheet shows, by table ID. */
  encounters: Record<number, BundleEncounterTable>;
  /** Every Pokémon something in the bundle points at, by personal ID. */
  pokemon: Record<number, BundlePokemon>;
  moves: Record<number, BundleMove>;
  abilities: Record<number, MsAbilityDetail>;
  items: Record<number, BundleItem>;
  /** The ROM's types in type order. */
  types: BundleType[];
  megaEvolutions: BundleMegaEvolution[];
  /** What the dex lists, in order. Everything else is still there for links. */
  dex: { pokemon: number[]; moves: number[]; items: number[]; abilities: number[] };
  highlights: MsHighlights;
  /** Written by an export: the images that were made, so the renderer can skip asking for the rest. */
  assets?: { keys: string[] };
};

/**
 * Reads a bundle from parsed JSON (or the object a `mastersheet.data.js` set), refusing what this code can't draw: an
 * unknown format, or a newer version than it knows.
 */
export function readMastersheetBundle(value: unknown): MastersheetBundle {
  const bundle = value as Partial<MastersheetBundle> | null;
  if (!bundle || typeof bundle !== "object" || bundle.format !== MASTERSHEET_BUNDLE_FORMAT) {
    throw new Error("This file isn't a mastersheet bundle.");
  }
  if (typeof bundle.version !== "number" || bundle.version > MASTERSHEET_BUNDLE_VERSION) {
    throw new Error(`This mastersheet was made for bundle version ${String(bundle.version)}; this viewer reads up to version ${MASTERSHEET_BUNDLE_VERSION}. Update the viewer.`);
  }
  return bundle as MastersheetBundle;
}

/** The bundle as JSON, for hosts that fetch it. */
export function mastersheetBundleJson(bundle: MastersheetBundle): string {
  return JSON.stringify(bundle);
}

/**
 * The bundle as a script that sets `window.mastersheetData`, for pages that load data with a script tag (the calc)
 * and for an exported site opened from disk, where fetch can't read files.
 */
export function mastersheetBundleScript(bundle: MastersheetBundle): string {
  return `window.mastersheetData = ${JSON.stringify(bundle)};\n`;
}
