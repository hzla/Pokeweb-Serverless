import { isGen5Project } from "./constants";
import { isVanillaAbilityRule } from "./abilityNativeRuntime";
import type { AbilityRuleSet } from "./abilityRules";
import type { ProjectState } from "./projectStore";
import { encodeGen5TextBank } from "./text";
import { addTextEntries, getTextBank, parseTextEntryId, updateTextEntry } from "./textModel";
import vanillaAbilityNames from "../assets/data/vanilla_abilities.txt?raw";
import vanillaAbilityDescriptions from "../assets/data/vanilla_ability_descriptions.txt?raw";

const vanillaNames=vanillaAbilityNames.split(/\r?\n/u);
const vanillaDescriptions=vanillaAbilityDescriptions.split(/\r?\n/u);
/** Black, White, Black 2 and White 2 all ship abilities 1–164 with the same text; higher IDs are added ones. */
export const VANILLA_ABILITY_COUNT=164;
/** Display only: retain user capitalization and the ROM's original text. */
export function displayAbilityName(id:number,name:string):string {
  return id>0&&id<=164&&name===vanillaNames[id]
    ?name.toLowerCase().replace(/\b\w/gu,letter=>letter.toUpperCase()):name;
}

export function normalizeAbilityDescription(text: string): string {
  const value = text.replace(/\r\n?/gu, "\n").replace(/\n/gu, "\\n");
  // Validate controls before changing the project's decoded text or dirty state.
  encodeGen5TextBank([["0_0", value, 0]]);
  return value;
}

export function setAbilityName(project: ProjectState, id: number, name: string): void {
  const descriptionBank = project.session.baseRom === "BW" ? 183 : 375;
  for (const bankId of project.session.baseRom === "BW" ? [285, 182, 183] : [487, 374, 375]) {
    const bank = getTextBank(project, "message_texts", bankId);
    if (!bank.length)
      throw new Error("Ability name text banks are unavailable.");
    if (bank.length <= id)
      addTextEntries(project, "message_texts", bankId, id + 1 - bank.length);
    if (bankId !== descriptionBank || !bank[id]?.[1])
      updateTextEntry(project, "message_texts", bankId, id, bankId === descriptionBank ? "Custom battle ability." : name);
  }
  for (const record of project.narcs.personal?.records.values() ?? []) {
    if (!record.raw || !record.readable) continue;
    for (const [field, value] of Object.entries(record.raw)) {
      if (/^ability_\d+$/u.test(field) && value === id) record.readable[field] = name;
    }
  }
}

function descriptionEntry(project: ProjectState, id: number) {
  if (!isGen5Project(project) || !Number.isInteger(id) || id < 1 || id > 255) throw Error("Choose a Gen 5 ability ID between 1 and 255.");
  if (!project.narcs.message_texts) throw Error("Ability description text is unavailable. Load Message Texts with the ROM.");
  const bankId = project.session.baseRom === "BW" ? 183 : 375;
  const bank = getTextBank(project, "message_texts", bankId);
  const index = bank.findIndex(entry => { const key = parseTextEntryId(entry[0]); return key.block === 0 && key.entry === id; });
  if (index < 0) throw Error("This ability does not have a description text entry.");
  return { bankId, index, bank };
}
export function getAbilityDescription(project: ProjectState, id: number): string {
  const { bank, index } = descriptionEntry(project, id);
  return bank[index][1];
}
export function getAbilitySummaryName(project: ProjectState, id: number): string {
  const bank = getTextBank(project, "message_texts", project.session.baseRom === "BW" ? 182 : 374);
  return bank.find(entry => { const key = parseTextEntryId(entry[0]); return key.block === 0 && key.entry === id; })?.[1] ?? project.texts.banks.abilities?.[id] ?? "";
}
export function updateAbilityDescription(project: ProjectState, id: number, text: string): void {
  const { bankId, bank, index } = descriptionEntry(project, id);
  const value = normalizeAbilityDescription(text);
  // Preserve the bank's entry IDs, flags and other blocks, and preflight encoding.
  const entries = bank.map((entry, n) => n === index ? [entry[0], value, entry[2]] as typeof entry : entry);
  encodeGen5TextBank(entries);
  if (bank[index][1] !== value) updateTextEntry(project, "message_texts", bankId, index, value);
}

/** How an ability differs from the unmodified game. */
export type AbilityChange = { added: boolean; renamed: boolean; described: boolean; effects: boolean };

/**
 * Compare names and descriptions to the original text and saved rules to the
 * original handler settings. Normalize case and line wrapping for text.
 */
export function abilityChanges(project: ProjectState, rules: ReadonlyMap<number, AbilityRuleSet>): Map<number, AbilityChange> {
  const names = project.texts.banks.abilities ?? [];
  const descriptions = new Map<number, string>();
  if (isGen5Project(project) && project.narcs.message_texts) {
    for (const entry of getTextBank(project, "message_texts", project.session.baseRom === "BW" ? 183 : 375)) {
      const key = parseTextEntryId(entry[0]);
      if (key.block === 0) descriptions.set(key.entry, entry[1]);
    }
  }
  const changes = new Map<number, AbilityChange>();
  for (let id = 1; id < Math.min(names.length, 256); id += 1) {
    const name = names[id]?.trim() ?? "";
    if (!name) continue;
    const rule = rules.get(id);
    const change: AbilityChange = id > VANILLA_ABILITY_COUNT
      ? { added: true, renamed: false, described: false, effects: false }
      : {
          added: false,
          renamed: comparableName(name) !== comparableName(vanillaNames[id] ?? ""),
          described: descriptions.has(id) && comparableDescription(descriptions.get(id)!) !== comparableDescription(vanillaDescriptions[id] ?? ""),
          effects: rule !== undefined && !isVanillaAbilityRule(id, rule),
        };
    if (change.added || change.renamed || change.described || change.effects) changes.set(id, change);
  }
  return changes;
}

const comparableName = (name: string) => name.replace(/\s+/gu, " ").trim().toUpperCase();
/** Line breaks (`\n`), scrolls (`\r`) and clears (`\c`) only lay the text out. */
const comparableDescription = (text: string) => text.replace(/\\[nrc]/gu, " ").replace(/\s+/gu, " ").trim();
