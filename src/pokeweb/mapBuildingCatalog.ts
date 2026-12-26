import catalog from "../assets/data/mapBuildings.json";
import type { MapPropType } from "./mapProps";

/**
 * Every building model in Black 2 / White 2, for the paint palette's search: a name, descriptive tags and the
 * places the game uses it. Built by scripts/build-map-building-catalog.ts; this file is large, so load it on demand.
 */
export type MapBuildingType = MapPropType & { tags: readonly string[]; locations: readonly string[]; size: readonly [width: number, height: number, depth: number];
  /** False for models the game loads but never places: `locations` are then the places that load them. */
  placed: boolean };

type Entry = { key: string; name: string; area: number; label: string; tags: string; blocked: string; origin: number[]; size: number[]; in: number[]; unplaced?: number };

export const MAP_BUILDING_PREFIX = "building-";

export const MAP_BUILDING_TYPES: readonly MapBuildingType[] = (catalog.buildings as Entry[]).map((entry): MapBuildingType => ({
  id: MAP_BUILDING_PREFIX + entry.key, label: entry.label, category: "Misc", rotatable: true,
  donor: { area: entry.area, uid: Number(entry.key.slice(1)), name: entry.name, ...(entry.key[0] === "i" ? { interior: true as const } : {}) },
  blocked: entry.blocked.split("/"), origin: [entry.origin[0], entry.origin[1]],
  tags: entry.tags.split(","), locations: entry.in.map(index => catalog.locations[index]), size: [entry.size[0], entry.size[1], entry.size[2]], placed: !entry.unplaced,
}));

const byId = new Map(MAP_BUILDING_TYPES.map((type, index) => [type.id, { type, index }]));
export const mapBuildingType = (id: string) => byId.get(id)?.type;
export const mapBuildingIndex = (id: string) => byId.get(id)?.index ?? -1;

/** Test shapes and stand-ins left in the ROM: listed last, whatever matched. */
const isPlaceholder = (type: MapBuildingType) => type.tags.includes("placeholder");

const SAME_WORD: Record<string, string> = { grey: "gray", centre: "center", big: "large", massive: "large", gigantic: "huge", bushes: "bush", colour: "color", colourful: "colorful", cosy: "small", tiny: "small", little: "small" };
/** Words that say nothing about the building. */
const FILLER = new Set(["a", "an", "the", "in", "of", "on", "at", "with", "and", "from", "near", "that", "thing"]);

function words(text: string): string[] {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['’]/g, "").split(/[^a-z0-9]+/).filter(Boolean).map(word => {
    const same = SAME_WORD[word] ?? word;
    return same.length > 3 && same.endsWith("s") && !same.endsWith("ss") ? same.slice(0, -1) : same;
  });
}

type Index = { label: string[]; tags: string[]; places: string[][]; name: string };
let index: Index[] | undefined;
const searchIndex = () => index ??= MAP_BUILDING_TYPES.map(type => ({ label: words(type.label), tags: type.tags.flatMap(words), places: type.locations.map(words), name: type.donor.name.toLowerCase() }));

/** How well one search word fits a building: 0 when it does not. */
function fit(word: string, entry: Index) {
  const at = (list: readonly string[], whole: number, start: number) => list.includes(word) ? whole : word.length > 1 && !/^\d+$/.test(word) && list.some(other => other.startsWith(word)) ? start : 0;
  return Math.max(at(entry.label, 6, 4), at(entry.tags, 5, 3), at(entry.places.flat(), 5, 3), word.length > 2 && entry.name.includes(word) ? 2 : 0);
}

/**
 * Buildings for a search such as "beige arch striaton", best first. Every word should fit the name, a tag, a place or
 * the model's own name; when no building fits them all, the closest ones are returned with `exact` false.
 */
export function searchMapBuildings(query: string): { types: MapBuildingType[]; exact: boolean } {
  const wanted = [...new Set(words(query).filter(word => !FILLER.has(word)))];
  if (!wanted.length) return { types: [], exact: true };
  // "Route 4": the number belongs to the word before it, so Route 14 and a second "4" elsewhere don't count.
  const place = /\broute\s+(\d+)\b/i.exec(query)?.[1];
  const scored = searchIndex().map((entry, i) => {
    const type = MAP_BUILDING_TYPES[i], fits = wanted.map(word => fit(word, entry));
    if (place && !entry.places.some(words => words[0] === "route" && words[1] === place)) wanted.forEach((word, k) => { if (word === "route" || word === place) fits[k] = 0; });
    const matched = fits.filter(Boolean).length;
    // "Pokémon Center" is that building before its door.
    const named = entry.label.filter(word => wanted.includes(word)).length / entry.label.length;
    // A building found in few places is more telling for a place than furniture found everywhere.
    const rarity = 1 / (1 + type.locations.length);
    return { type, i, matched, score: fits.reduce((sum, value) => sum + value, 0) + named * 2 + rarity + (type.placed ? 0.5 : 0), last: isPlaceholder(type) };
  });
  const most = Math.max(...scored.map(entry => entry.matched));
  if (!most) return { types: [], exact: false };
  const types = scored.filter(entry => entry.matched === most).sort((a, b) => Number(a.last) - Number(b.last) || b.score - a.score || a.i - b.i).map(entry => entry.type);
  return { types, exact: most === wanted.length };
}

/** Buildings the game places in a location, the ones special to it first. */
export function mapBuildingsIn(location: string): MapBuildingType[] {
  return MAP_BUILDING_TYPES.filter(type => type.placed && !isPlaceholder(type) && type.locations.includes(location)).sort((a, b) => a.locations.length - b.locations.length);
}
