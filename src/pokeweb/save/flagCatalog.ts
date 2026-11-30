/**
 * Labels for every flag and work a save keeps, in categories, from (best first): Pokeweb features the ROM has (level
 * cap, season, Debug Save Flag, the Redux Repel module's flag), the ROM's own data (trainers, item balls on the map, Town Map
 * arrival flags, script and NPC usage), labels from the decompilations, and PKHeX's notes. A flag no source mentions is
 * "unused": nothing in this ROM reads or sets it.
 */
import { parseHeaders } from "../headerModel";
import { projectFlagReference, publicFlagReference, type FlagEntry } from "../flagReferenceModel";
import { parseTownMapAreas } from "../townMapModel";
import { BW2_REBATTLE_TRAINERS, EVENT_LAYOUTS, FIRST_WORK } from "./eventWork";
import type { Profile } from "./profile";
import { owns } from "./profile";
import type { RomContext } from "./romContext";

export type FlagCategoryId = "story" | "trainers" | "pokemon" | "gifts" | "items" | "hidden" | "people" | "fly" | "daily" | "system" | "patches" | "unused";
export type WorkCategoryId = "w-patches" | "w-named" | "w-other";
export type CatalogEntry = {
  kind: "flag" | "work";
  id: number;
  label: string;
  category: FlagCategoryId | WorkCategoryId;
  /** The places the ROM uses it. */
  place: string;
  source: "Pokeweb patch" | "This ROM" | "Decompilation" | "PKHeX" | "None";
  uses: string[];
  /** For trainer flags: the trainer's ID. */
  trainer?: number;
  story?: boolean;
};

export const FLAG_CATEGORIES: Array<[FlagCategoryId, string, string]> = [
  ["story", "Story and events", "Steps of the story and of side events: conversations had, cutscenes seen, doors opened. Scripts test these to decide what happens next."],
  ["trainers", "Trainers", "One flag per trainer. Set means beaten: the trainer won't challenge you again."],
  ["pokemon", "Legendary and static Pokémon", "Whether a one-time Pokémon was caught, defeated or has left."],
  ["gifts", "Gifts and trades", "Pokémon and items received from people, and in-game trades done."],
  ["items", "Item balls", "Item balls on the map. Set means picked up, and the ball is gone."],
  ["hidden", "Hidden items", "Items the Dowsing MCHN finds. Set means found. Some come back on their own after a new day."],
  ["people", "People and objects", "Each hides a person or object on a map while it is set, so they can leave or appear as the story moves on."],
  ["fly", "Fly destinations and Town Map", "Set when you first arrive in a place: it becomes a Fly destination and shows on the Town Map."],
  ["daily", "Daily resets", "The game clears these at the start of each day."],
  ["system", "System", "Game-wide switches: the Hall of Fame, Running Shoes, trading, and so on."],
  ["patches", "Pokeweb patches", "Flags a Pokeweb patch in this ROM uses."],
  ["unused", "Unused in this ROM", "No script, map or patch in this ROM reads or sets these flags."],
];
export const WORK_CATEGORIES: Array<[WorkCategoryId, string, string]> = [
  ["w-patches", "Pokeweb patches", "Works a Pokeweb patch in this ROM keeps: the level cap and the season."],
  ["w-named", "Named works", "Works with a known purpose."],
  ["w-other", "Other works", "Works without a label. Scripts use them as counters and story steps; change them only if you know what they do."],
];

/** Labels from the decompilations (pokebw2 and aletheia), for flags and works PKHeX doesn't name. */
const DECOMP_FLAGS: Record<"BW1" | "BW2", Record<number, [string, FlagCategoryId]>> = {
  BW2: {
    0x960: ["Entered the Hall of Fame (game cleared)", "system"],
    0x963: ["Has the Running Shoes", "system"],
    0x965: ["Continue in the Battle Subway train (where Continue starts)", "system"],
  },
  BW1: {
    0x960: ["Entered the Hall of Fame (game cleared)", "system"],
    0x963: ["Has the Running Shoes", "system"],
  },
};
const DECOMP_WORKS: Record<"BW1" | "BW2", Record<number, string>> = {
  BW2: { 0x41ae: "The season (Pokeweb's persistent season keeps it here)" },
  BW1: {},
};

const STORY_CLASSES = /Leader|Elite Four|Champion|Pokémon Trainer|Plasma|Ghetsis|Colress|Shadow|Subway Boss|^N\b/u;

function safe<T>(fn: () => T, fallback: T): T {
  try { return fn(); } catch { return fallback; }
}

export type Catalog = { flags: CatalogEntry[]; works: CatalogEntry[]; byFlag: Map<number, CatalogEntry>; byWork: Map<number, CatalogEntry> };

export function buildCatalog(rom: RomContext, profile: Profile): Catalog {
  const family = rom.family;
  const layout = EVENT_LAYOUTS[family];
  const project = rom.project;
  if (!project.headers) safe(() => { project.headers = parseHeaders(project); }, undefined);
  const headerRows = Object.values(project.headers?.rows ?? {});
  const placeOfEvents = (file: number): string => [...new Set(headerRows.filter((row) => Number(row.overworlds_id ?? row.map_id) === file).map((row) => row.location_name).filter(Boolean))].join(" / ");
  const reference: FlagEntry[] = safe(() => projectFlagReference(project), safe(() => publicFlagReference(family === "BW2" ? "BW2" : "BW"), []));
  const byRef = new Map(reference.map((e) => [e.id, e]));

  const flags: CatalogEntry[] = [];
  const set = (id: number, entry: Omit<CatalogEntry, "kind" | "id">): void => { flags[id] = { kind: "flag", id, ...entry }; };
  const placeOf = (uses: string[] | undefined): string => {
    const places = new Set<string>();
    for (const use of uses ?? []) { const at = use.indexOf(" · "); const head = at > 0 ? use.slice(0, at) : ""; if (head && !/^(Script|Events|Patch) /u.test(head)) places.add(head); }
    return [...places].join(" / ");
  };

  for (let id = 1; id <= layout.lastFlag; id++) {
    const ref = byRef.get(id);
    const decomp = DECOMP_FLAGS[family][id];
    const uses = ref?.uses ?? [];
    let category: FlagCategoryId = "unused";
    let label = "Not used by this ROM";
    let source: CatalogEntry["source"] = "None";
    if (ref) {
      source = ref.source === "public-notes" ? "PKHeX" : ref.source === "patch" ? "Pokeweb patch" : "This ROM";
      label = ref.label;
      category = ({ story: "story", system: "system", pokemon: "pokemon", gifts: "gifts", actors: "people", items: "items", trainers: "trainers", daily: "daily", facilities: "story", patches: "patches", important: "system", other: "story", all: "story" } as Record<string, FlagCategoryId>)[ref.category] ?? "story";
      if (ref.source === "rom" && uses.every((u) => /Script \d+/u.test(u))) label = "Used by scripts; purpose unknown";
    }
    if (decomp && (!ref || ref.source !== "public-notes")) { label = decomp[0]; category = decomp[1]; source = "Decompilation"; }
    if (id >= layout.daily[0] && id <= layout.daily[1] && category !== "trainers") category = "daily";
    set(id, { label, category, place: placeOf(uses), source, uses: [...uses] });
  }

  // Trainers: one flag each, from the trainer base.
  for (let trainer = 1; trainer < rom.trainerCount; trainer++) {
    const id = layout.trainerBase + trainer;
    if (id > layout.lastFlag) break;
    const name = rom.trainerName(trainer);
    const entry = flags[id];
    set(id, { label: `Beat ${name}`, category: "trainers", place: entry?.place ?? "", source: "This ROM", uses: entry?.uses ?? [], trainer, story: STORY_CLASSES.test(name) });
  }

  // Hidden items.
  for (let i = 0; i < layout.hiddenCount; i++) {
    const id = layout.hiddenBase + i;
    if (id > layout.lastFlag) break;
    const entry = flags[id];
    set(id, { label: `Hidden item ${i}${entry?.source === "PKHeX" ? `: ${entry.label}` : ""}`, category: "hidden", place: entry?.place ?? "", source: entry?.source === "PKHeX" ? "PKHeX" : "This ROM", uses: entry?.uses ?? [] });
  }

  // Item balls (overworld sprite 110); the flag hides the ball once picked up.
  const balls = project.narcs.overworlds?.rawFiles ?? [];
  balls.forEach((bytes, file) => {
    if (bytes.length < 8) return;
    const first = 8 + bytes[4] * 20, count = bytes[5];
    if (first + count * 36 > bytes.length) return;
    for (let n = 0; n < count; n++) {
      const at = first + n * 36;
      if ((bytes[at + 2] | (bytes[at + 3] << 8)) !== 110) continue;
      const id = bytes[at + 8] | (bytes[at + 9] << 8);
      if (!id || id > layout.lastFlag) continue;
      const place = placeOfEvents(file);
      const entry = flags[id];
      set(id, { label: entry?.source === "PKHeX" ? entry.label : `Item ball${place ? ` in ${place}` : ""}`, category: "items", place: place || entry?.place || "", source: entry?.source === "PKHeX" ? "PKHeX" : "This ROM", uses: entry?.uses ?? [] });
    }
  });

  // Town Map arrival flags (Black 2 / White 2's Town Map data).
  const town = project.narcs.town_map?.rawFiles[0];
  if (town) {
    for (const area of safe(() => parseTownMapAreas(town), [])) {
      const id = area.arrivalFlag;
      if (!id || id > layout.lastFlag) continue;
      const place = project.headers?.rows[area.zone + 1]?.location_name ?? `Zone ${area.zone}`;
      const entry = flags[id];
      set(id, { label: `Arrived in ${place}${area.fly ? ", a Fly destination" : ""}`, category: "fly", place, source: "This ROM", uses: entry?.uses ?? [] });
    }
  }

  // Pokeweb features.
  if (profile.debugFlag && profile.debugFlag <= layout.lastFlag && owns(profile, "debugFlag")) {
    set(profile.debugFlag, { label: "Debug Save Flag (L + R + Y toggles it)", category: "patches", place: "", source: "Pokeweb patch", uses: flags[profile.debugFlag]?.uses ?? [] });
  }
  const repel = profile.repel;
  if (repel?.kind === "flag" && repel.flag <= layout.lastFlag) {
    set(repel.flag, { label: `Repel option: use another Repel when one runs out. Kept by ${repel.source}`, category: "patches", place: "", source: "This ROM", uses: flags[repel.flag]?.uses ?? [] });
  }
  if (family === "BW2") {
    for (const trainer of BW2_REBATTLE_TRAINERS) {
      const entry = flags[layout.trainerBase + trainer];
      if (entry) entry.label = `${entry.label} (rematch)`;
    }
  }

  const works: CatalogEntry[] = [];
  for (let i = 0; i < layout.works; i++) {
    const id = FIRST_WORK + i;
    let label = DECOMP_WORKS[family][id] ?? "No label";
    let category: WorkCategoryId = DECOMP_WORKS[family][id] ? "w-named" : "w-other";
    let source: CatalogEntry["source"] = DECOMP_WORKS[family][id] ? "Decompilation" : "None";
    if (id === 0x401f && (owns(profile, "levelCaps"))) { label = "Level cap (Level Caps)"; category = "w-patches"; source = "Pokeweb patch"; }
    if (id === 0x41ae && owns(profile, "season")) { label = "The season (Persistent Season)"; category = "w-patches"; source = "Pokeweb patch"; }
    works.push({ kind: "work", id, label, category, place: "", source, uses: [] });
  }

  const dense = flags.filter(Boolean);
  return { flags: dense, works, byFlag: new Map(dense.map((e) => [e.id, e])), byWork: new Map(works.map((e) => [e.id, e])) };
}
