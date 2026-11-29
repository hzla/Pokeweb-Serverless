import { typeNamesForProject } from "./constants";
import { pokemonFormLabel } from "./pokemonFormLabels";
import { pokemonSpeciesLabel } from "./pokemonLabels";
import { isPokemonPersonalRecord, updatePokemonField } from "./pokemonModel";
import { getPokemonIconThumbnail, getPokemonSpriteImage, resolvePokemonSpriteId, type RgbaImageData } from "./pokemonSpriteModel";
import { getPokemonTextInfo, updatePokemonTextName } from "./pokemonTextModel";
import { dexRows, readDexWords, regionalDexRows, type DexGame } from "./pokedexRoster";
import { decodeRecord, type ProjectState } from "./projectStore";
import { isAddedSpecies, speciesExpansionConfig } from "./speciesExpansionIds";
import { FORM_TEXT_SHIFT } from "./speciesExpansionDexModel";
import { cleanDisplayText } from "./text";
import { applyTextReplacement, getTextBank, parseTextEntryId } from "./textModel";

export type DexForm = { species: number; form: number; personalId: number; name: string; sharedPersonal: boolean };
type DexTextField = "name" | "category" | "description" | "height" | "weight";
export type DexTextLine = {
  field: DexTextField;
  language: string;
  bankId: number;
  index: number;
  entryId: string;
  value: string;
  shared: boolean;
};

type BankSet = readonly [category: number, description: number, height: number, weight: number];
const TEXT_FIELDS = ["category", "description", "height", "weight"] as const;
const PRIMARY: Record<DexGame, BankSet> = {
  B: [260, 236, 245, 268],
  W: [260, 235, 245, 268],
  B2: [464, 442, 451, 471],
  W2: [464, 442, 451, 471],
};
const BW_LOCALIZED: ReadonlyArray<readonly [string, BankSet]> = [
  ["Japanese", [265, 241, 250, 273]],
  ["French", [262, 238, 247, 270]],
  ["German", [263, 239, 248, 271]],
  ["Italian", [264, 240, 249, 272]],
  ["Korean", [266, 242, 251, 274]],
  ["Spanish", [267, 243, 252, 275]],
];
const BW2_LOCALIZED: ReadonlyArray<readonly [string, BankSet]> = ["English", "French", "German", "Italian", "Korean", "Spanish"]
  .map((language, index) => [language, [465 + index, 444 + index, 452 + index, 472 + index]]);

export function dexForms(project: ProjectState, species: number): DexForm[] {
  const main = decodeRecord(project, "personal", species).raw;
  const count = Math.max(1, Math.min(main?.num_forms ?? 1, 32));
  return Array.from({ length: count }, (_, form) => {
    const candidate = (main?.form_id ?? 0) + form - 1;
    const personalId = form > 0 && main?.form_id && isPokemonPersonalRecord(project, candidate) ? candidate : species;
    const name = form === 0 ? "Base form" : personalId === species ? pokemonFormLabel(pokemonSpeciesLabel(project, species), form) : pokemonSpeciesLabel(project, personalId);
    return { species, form, personalId, name, sharedPersonal: form > 0 && personalId === species };
  });
}

export function getDexPortrait(project: ProjectState, { species, form, personalId }: DexForm): { image: RgbaImageData; thumbnail: boolean; mirror: boolean } | undefined {
  if (project.narcs.pokemon_sprites) {
    const id = resolvePokemonSpriteId(project, species, form);
    const personal = decodeRecord(project, "personal", personalId).raw;
    const mirror = (personal?.flip ?? ((personal?.color ?? 0) >>> 7)) === 0;
    const genders = personal?.gender === 254 ? ["female", "male"] as const : ["male", "female"] as const;
    for (const gender of genders) {
      try {
        const image = getPokemonSpriteImage(project, id, { kind: "sprite", side: "front", gender }, "normal");
        if (image.pixels.some((value, index) => index % 4 === 3 && value > 0)) return { image, thumbnail: false, mirror };
      } catch { /* Some species use the same artwork for both genders. */ }
    }
  }
  try {
    const image = getPokemonIconThumbnail(project, species, form);
    if (image) return { image, thumbnail: true, mirror: false };
  } catch { /* The preview can still show text when the graphics are unavailable. */ }
  return undefined;
}

export function dexMessageIndex(project: ProjectState, species: number, form: number): number {
  if (!form) return species;
  const chain = readDexWords(project.narcs.pokedex_search?.rawFiles[0]);
  let index = species;
  for (let step = 0; step < form; step++) {
    const next = chain[index];
    if (next === undefined || next <= 649 || next >= chain.length || next === index) return species;
    index = next;
  }
  return index;
}

function dexTextLine(project: ProjectState, field: DexTextField, language: string, bankId: number, base: number, index: number, form: number): DexTextLine | undefined {
  const bank = getTextBank(project, "message_texts", bankId);
  const find = (entry: number) => {
    const direct = bank[entry];
    if (direct && /^0_/u.test(direct[0]) && parseTextEntryId(direct[0]).entry === entry) return entry;
    return bank.findIndex(([id]) => { const key = parseTextEntryId(id); return key.block === 0 && key.entry === entry; });
  };
  let flat = find(index);
  if (flat < 0 && index !== base) {
    index = base;
    flat = find(base);
  }
  const entry = bank[flat];
  return entry ? { field, language, bankId, index: flat, entryId: entry[0], value: entry[1], shared: form > 0 && index === base } : undefined;
}

export function dexEntryText(project: ProjectState, game: DexGame, species: number, form = 0, localized = false): DexTextLine[] {
  if (!project.narcs.message_texts) return [];
  if (localized && isAddedSpecies(project, species)) return [];
  const activeMessage = dexMessageIndex(project, species, form);
  const message = localized && activeMessage !== species && speciesExpansionConfig(project) ? activeMessage - FORM_TEXT_SHIFT : activeMessage;
  const banks: ReadonlyArray<readonly [string, BankSet]> = localized
    ? project.session.baseRom === "BW" ? BW_LOCALIZED : BW2_LOCALIZED
    : [["", PRIMARY[game]]];
  const localNames = localized ? getPokemonTextInfo(project, species)?.sections.filter(({ role }) => role === "localized") ?? [] : [];
  return banks.flatMap(([language, ids]) => {
    const section = localNames.find((name) => name.language === language);
    const name = section?.lines[0];
    const rows = name ? [{ field: "name" as const, language, bankId: name.bankId, index: name.flatIndex, entryId: name.entryId, value: name.text, shared: form > 0 }] : [];
    return [...rows, ...TEXT_FIELDS.flatMap((field, at) => {
      const baseOnly = field === "category" || project.session.baseRom === "BW" && field === "description";
      const line = dexTextLine(project, field, language, ids[at], species, baseOnly ? species : message, form);
      return line ? [line] : [];
    })];
  });
}

export function setDexEntryText(project: ProjectState, line: DexTextLine, value: string): void {
  const after = value.replace(/\r\n?|\n/gu, "\\n");
  applyTextReplacement(project, {
    narcName: "message_texts", matches: [], replacementCount: Number(after !== line.value), bankCount: 1,
    changes: after === line.value ? [] : [{ bankId: line.bankId, entryIndex: line.index, entryId: line.entryId, before: line.value, after }],
  });
}

export function setDexName(project: ProjectState, form: DexForm, value: string): void {
  updatePokemonTextName(project, form.species, value);
}

export function dexNumericDimension(project: ProjectState, form: DexForm, field: "height" | "weight"): number | undefined {
  return decodeRecord(project, "personal", form.personalId).raw?.[field];
}

export function setDexDimension(project: ProjectState, game: DexGame, form: DexForm, field: "height" | "weight", value: string): void {
  if (!/^\d+(?:\.\d)?$/u.test(value)) throw new Error("Enter a positive measurement with up to one decimal place.");
  const units = Math.round(Number(value) * 10);
  if (units < 1 || units > 65535) throw new Error("The measurement must be between 0.1 and 6553.5.");
  if (units === dexNumericDimension(project, form, field)) return;
  const line = dexEntryText(project, game, form.species, form.form).find((item) => item.field === field);
  const sharedBase = form.sharedPersonal ? dexEntryText(project, game, form.species).find((item) => item.field === field) : undefined;
  if (line && !line.shared) setDexEntryText(project, line, dexImperialDimension(field, units));
  if (sharedBase) setDexEntryText(project, sharedBase, dexImperialDimension(field, units));
  updatePokemonField(project, form.personalId, "personal", field, String(units));
}

export function dexImperialDimension(field: "height" | "weight", units: number): string {
  if (field === "weight") return `${(units * 0.220462262).toFixed(1)} lbs.`;
  const inches = Math.round(units / 0.254);
  return `${Math.floor(inches / 12)}'${String(inches % 12).padStart(2, "0")}"`;
}

export function dexTypeNames(project: ProjectState, personalId: number): string[] {
  const types = typeNamesForProject(project);
  const raw = decodeRecord(project, "personal", personalId).raw;
  return raw ? [...new Set([types[raw.type_1], types[raw.type_2]].filter(Boolean))] : [];
}

export function dexDisplayText(value: string): string {
  return cleanDisplayText(value).replace(/\\[nfr]/gu, " ").replace(/\\x[\da-f]{4}|VAR\([^)]*\)/giu, "").replace(/\s+/gu, " ").trim();
}

function wrap(text: string, width: number): string {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && line.length + word.length + 1 > width) {
      lines.push(line);
      line = "";
    }
    line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.join("\n");
}

export function dexNumber(number: number): string {
  return `#${String(number).padStart(3, "0")}`;
}

export function exportDexText(project: ProjectState, game: DexGame | undefined, view: "regional" | "national"): string {
  const rows = dexRows(project);
  const entries = (view === "regional" ? regionalDexRows(rows) : rows).map((row) => ({
    ...row,
    name: dexDisplayText(pokemonSpeciesLabel(project, row.species)),
    number: dexNumber(view === "regional" ? row.regional! : row.national),
  }));
  const title = view === "regional" ? "Regional Pokedex" : "National Pokedex";
  const rule = "=".repeat(72), divider = "-".repeat(72);
  const out = [rule, `${title} - ${dexDisplayText(project.session.romName)}`, rule, "", "INDEX", divider];
  for (const entry of entries) out.push(`${entry.number}  ${entry.name}`);
  out.push("", "ENTRIES", divider);
  for (const entry of entries) {
    const text = game ? dexEntryText(project, game, entry.species) : [];
    const value = (field: DexTextField) => dexDisplayText(text.find((line) => line.field === field)?.value ?? "");
    const types = dexTypeNames(project, entry.species);
    out.push("", `${entry.number}  ${entry.name}`);
    out.push(`National ${dexNumber(entry.national)}${entry.regional === undefined ? "" : `  |  Regional ${dexNumber(entry.regional)}`}`);
    const category = value("category");
    if (category) out.push(`Category: ${category}`);
    if (types.length) out.push(`Type: ${types.join(" / ")}`);
    const form = { species: entry.species, form: 0, personalId: entry.species, name: "", sharedPersonal: false };
    const measurements = (["height", "weight"] as const).flatMap((field) => {
      const numeric = dexNumericDimension(project, form, field);
      const rendered = value(field) || (numeric ? `${(numeric / 10).toFixed(1)} ${field === "height" ? "m" : "kg"}` : "");
      return rendered ? [`${field === "height" ? "Height" : "Weight"}: ${rendered}`] : [];
    });
    if (measurements.length) out.push(measurements.join("  |  "));
    const description = value("description");
    if (description) out.push("", wrap(description, 72));
    out.push(divider);
  }
  return `${out.join("\n")}\n`;
}
