import { readU16 } from "../nds/binary";
import { recordFieldChange, recordGenericChange } from "./actionChangelog";
import { BW2_MESSAGE_BANKS, BW_MESSAGE_BANKS, GEN4_MESSAGE_BANKS, isGen4Project, type Gen4Version, type NarcName, type TextBankSource } from "./constants";
import { markDirty, type ProjectState } from "./projectStore";
import { cleanDisplayText, decodeGen4TextBank, decodeGen5TextBank, encodeGen4TextBank, encodeGen5TextBank, type Gen5TextEntry } from "./text";

export type TextNarcName = "message_texts" | "story_texts";

export type TextBankSummary = {
  id: number;
  entries: Gen5TextEntry[];
  preview: Gen5TextEntry[];
};

export type TextReplacementMode = "ignore-case" | "match-case" | "capitalization-aware";

export type TextReplacementPlan = {
  narcName: TextNarcName;
  matches: { bankId: number; entryIndex: number; offset: number; length: number }[];
  changes: { bankId: number; entryIndex: number; entryId: string; before: string; after: string }[];
  replacementCount: number;
  bankCount: number;
};

/** Literal, non-overlapping matches. Only occurrences that change text count as replacements. */
export function previewTextReplacement(
  project: ProjectState,
  narcName: TextNarcName,
  find: string,
  replacement: string,
  mode: TextReplacementMode,
  bankId?: number,
): TextReplacementPlan {
  const plan: TextReplacementPlan = { narcName, matches: [], changes: [], replacementCount: 0, bankCount: 0 };
  if (!find) return plan;
  const pattern = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), mode === "match-case" ? "gu" : "giu");
  const banks = getTextBanks(project, narcName);
  const bankIds = bankId === undefined ? banks.map((_, id) => id) : [bankId];
  for (const id of bankIds) {
    const bank = banks[id];
    if (!bank) throw new Error(`Text bank ${id} does not exist.`);
    let changed = false;
    bank.forEach(([entryId, before], entryIndex) => {
      // A callback keeps replacement text such as $& and $1 literal.
      const after = before.replace(pattern, (match: string, offset: number) => {
        plan.matches.push({ bankId: id, entryIndex, offset, length: match.length });
        const value = mode === "capitalization-aware" ? matchTextCapitalization(match, replacement) : replacement;
        if (value !== match) plan.replacementCount += 1;
        return value;
      });
      if (before === after) return;
      plan.changes.push({ bankId: id, entryIndex, entryId, before, after });
      changed = true;
    });
    if (changed) plan.bankCount += 1;
  }
  return plan;
}

/** Validate and encode every affected bank before making any changes. */
export function applyTextReplacement(project: ProjectState, plan: TextReplacementPlan): void {
  if (plan.changes.length === 0) return;
  const store = project.narcs[plan.narcName];
  if (!store) throw new Error(`Text NARC is not loaded: ${plan.narcName}`);
  const staged = new Map<number, Gen5TextEntry[]>();
  for (const change of plan.changes) {
    const bank = getTextBank(project, plan.narcName, change.bankId);
    const entry = bank[change.entryIndex];
    if (!entry || entry[0] !== change.entryId || entry[1] !== change.before) {
      throw new Error("Text changed since the preview. Review replacements again.");
    }
    if (!staged.has(change.bankId)) staged.set(change.bankId, bank.map((value) => [...value]));
    staged.get(change.bankId)![change.entryIndex][1] = change.after;
  }
  const encode = isGen4Project(project) ? encodeGen4TextBank : encodeGen5TextBank;
  const encoded = Array.from(staged, ([bankId, bank]) => ({ bankId, bytes: encode(bank) }));
  for (const change of plan.changes) {
    getTextBank(project, plan.narcName, change.bankId)[change.entryIndex][1] = change.after;
  }
  for (const { bankId, bytes } of encoded) {
    store.rawFiles[bankId] = bytes;
    markDirty(project, plan.narcName, bankId);
    refreshKnownTextBank(project, plan.narcName, bankId, getTextBank(project, plan.narcName, bankId));
  }
  for (const change of plan.changes) {
    recordFieldChange(project, plan.narcName, `Text Bank ${change.bankId}`, `entry ${change.entryIndex}`, change.before, change.after, {
      key: `text:${plan.narcName}:${change.bankId}:${change.entryIndex}`,
    });
  }
}

function matchTextCapitalization(match: string, replacement: string): string {
  // Keep escaped line breaks, variables, and Gen IV control markers intact.
  const controls = /(\\(?:x[\da-fA-F]{4}|[nfr])|VAR\([^)]*\)|\{[\da-fA-F]{4}(?:\s[^}]*)?\}|\{TRAINER_NAME:)/gu;
  const plain = match.replace(controls, "");
  if (plain.toUpperCase() === plain.toLowerCase()) return replacement;
  const titleCase = (text: string) => text.replace(/\p{L}[\p{L}\p{M}'’]*/gu, (word) => {
    const [first, ...rest] = Array.from(word);
    return first.toUpperCase() + rest.join("").toLowerCase();
  });
  const convert = plain === plain.toUpperCase() ? (text: string) => text.toUpperCase()
    : plain === plain.toLowerCase() ? (text: string) => text.toLowerCase()
      : plain === titleCase(plain) ? titleCase : (text: string) => text;
  return replacement.split(controls).map((part, index) => index % 2 === 0 ? convert(part) : part).join("");
}

export function getTextBankCount(project: ProjectState, narcName: TextNarcName): number {
  const cached = project.texts[textStateKey(narcName)];
  const files = project.narcs[narcName]?.rawFiles;
  if (!cached && !files) throw new Error(`Text NARC is not loaded: ${narcName}`);
  return Math.max(cached?.length ?? 0, files?.length ?? 0);
}

export function getTextBanks(project: ProjectState, narcName: TextNarcName): Gen5TextEntry[][] {
  const count = getTextBankCount(project, narcName);
  const banks = project.texts[textStateKey(narcName)] ??= [];
  for (let bankId = 0; bankId < count; bankId += 1) {
    banks[bankId] ??= getTextBank(project, narcName, bankId);
  }
  return banks;
}

export function getTextBank(project: ProjectState, narcName: TextNarcName, bankId: number): Gen5TextEntry[] {
  const key = textStateKey(narcName);
  const cached = project.texts[key];
  const files = project.narcs[narcName]?.rawFiles;
  if (!cached && !files) throw new Error(`Text NARC is not loaded: ${narcName}`);
  if (cached?.[bankId]) return cached[bankId];
  const file = files?.[bankId];
  if (!file) return [];
  const decodeBank = isGen4Project(project) ? decodeGen4TextBank : decodeGen5TextBank;
  let bank: Gen5TextEntry[];
  try {
    bank = decodeBank(file);
  } catch {
    bank = [];
  }
  (project.texts[key] ??= [])[bankId] = bank;
  return bank;
}

export function getTextBankSummaries(project: ProjectState, narcName: TextNarcName, searchText = "", ignoreCase = false): TextBankSummary[] {
  return getTextBanks(project, narcName)
    .map((entries, id) => ({ id, entries, preview: textMatches(entries, searchText, ignoreCase) }))
    .filter((summary) => summary.entries.length > 0 && summary.preview.length > 0)
    .map((summary) => ({ ...summary, preview: summary.preview.slice(0, 5) }));
}

export function updateTextEntry(project: ProjectState, narcName: TextNarcName, bankId: number, flatEntryIndex: number, value: string): Gen5TextEntry {
  const bank = getTextBank(project, narcName, bankId);
  const entry = bank[flatEntryIndex];
  if (!entry) throw new Error(`Text entry ${flatEntryIndex} does not exist in bank ${bankId}`);
  const before = entry[1];
  entry[1] = value;
  try {
    commitTextBank(project, narcName, bankId);
  } catch (error) {
    entry[1] = before;
    throw error;
  }
  recordFieldChange(project, narcName, `Text Bank ${bankId}`, `entry ${flatEntryIndex}`, before, value, {
    key: `text:${narcName}:${bankId}:${flatEntryIndex}`,
  });
  return entry;
}

export function addTextEntries(project: ProjectState, narcName: TextNarcName, bankId: number, count: number): number {
  const bank = getTextBank(project, narcName, bankId);
  const { numBlocks, numEntries } = getBankShape(bank);
  const file = project.narcs[narcName]?.rawFiles[bankId];
  const blocks = !bank.length && !isGen4Project(project) && file && file.length >= 4
    ? Math.max(1, readU16(file, 0)) : numBlocks;
  const next = bank.slice();
  for (let n = 0; n < count; n += 1) {
    for (let block = 0; block < blocks; block += 1) {
      next.push([`${block}_${numEntries + n}`, "", 0]);
    }
  }
  sortTextBank(next);
  commitTextBank(project, narcName, bankId, next);
  recordGenericChange(project, narcName, `${count} text entr${count === 1 ? "y" : "ies"} added to bank ${bankId}.`, `Text Bank ${bankId}`, {
    key: `text-add:${narcName}:${bankId}`,
  });
  return numEntries;
}

export function deleteLastTextEntries(project: ProjectState, narcName: TextNarcName, bankId: number, count: number): void {
  const bank = getTextBank(project, narcName, bankId);
  const shape = getBankShape(bank);
  const nextEntryCount = Math.max(1, shape.numEntries - count);
  const removed = shape.numEntries - nextEntryCount;
  if (removed <= 0) return;
  const remaining = bank.filter((entry) => parseTextEntryId(entry[0]).entry < nextEntryCount);
  commitTextBank(project, narcName, bankId, remaining);
  recordGenericChange(project, narcName, `${removed} text entr${removed === 1 ? "y" : "ies"} removed from bank ${bankId}.`, `Text Bank ${bankId}`, {
    key: `text-delete:${narcName}:${bankId}`,
  });
}

export function textBankMatchesSearch(entries: Gen5TextEntry[], searchText: string, ignoreCase = false): boolean {
  return textMatches(entries, searchText, ignoreCase).length > 0;
}

export function parseTextEntryId(id: string): { block: number; entry: number; suffix: string } {
  const match = /^(\d+)_(\d+)(.*)$/u.exec(id);
  if (!match) throw new Error(`Invalid text entry id: ${id}`);
  return { block: Number(match[1]), entry: Number(match[2]), suffix: match[3] ?? "" };
}

export function commitTextBank(project: ProjectState, narcName: TextNarcName, bankId: number, next?: Gen5TextEntry[]): void {
  const store = project.narcs[narcName];
  if (!store) throw new Error(`Text NARC is not loaded: ${narcName}`);
  const bank = getTextBank(project, narcName, bankId);
  const encode = isGen4Project(project) ? encodeGen4TextBank : encodeGen5TextBank;
  const bytes = encode(next ?? bank);
  if (next && next !== bank) {
    bank.length = next.length;
    next.forEach((entry, index) => { bank[index] = entry; });
  }
  store.rawFiles[bankId] = bytes;
  markDirty(project, narcName, bankId);
  refreshKnownTextBank(project, narcName, bankId, bank);
}

/** Rebuild legacy saved BW labels from the two name banks, without rewriting ROM text. */
export function refreshBwMoveNames(project: ProjectState): void {
  if (project.session.baseRom !== "BW") return;
  let loaded: number | undefined;
  for (const id of [203, 286]) {
    if (!project.narcs.message_texts?.rawFiles[id]?.length) continue;
    try { getTextBank(project, "message_texts", id); loaded = id; }
    catch { /* Keep available labels when a name bank is malformed. */ }
  }
  if (loaded !== undefined) refreshKnownTextBank(project, "message_texts", loaded, getTextBank(project, "message_texts", loaded));
}

function refreshKnownTextBank(project: ProjectState, narcName: TextNarcName, bankId: number, bank: Gen5TextEntry[]): void {
  if (narcName !== "message_texts") return;
  const mappings = isGen4Project(project) ? GEN4_MESSAGE_BANKS[project.session.baseVersion as Gen4Version] : project.session.baseRom === "BW" ? BW_MESSAGE_BANKS : BW2_MESSAGE_BANKS;
  const mapping = mappings.find(([source]) => textBankSourceIncludes(source, bankId));
  if (!mapping) return;
  const [source, bankName] = mapping;
  const nameCase = bankName === "pokedex" || bankName === "moves";
  project.texts.banks[bankName] = textEntriesFromSource(project, source, bank).map((entry, index) => cleanDisplayText(entry?.[1] ?? `Entry ${index}`, nameCase));
}

function textBankSourceIncludes(source: TextBankSource, bankId: number): boolean {
  return typeof source === "number" ? source === bankId : source.includes(bankId);
}

function textEntriesFromSource(project: ProjectState, source: TextBankSource, fallback: Gen5TextEntry[]): Gen5TextEntry[] {
  if (typeof source === "number") return project.texts.messageTexts?.[source] ?? fallback;
  const merged: Gen5TextEntry[] = [];
  for (const sourceBankId of source) {
    const sourceBank = getTextBank(project, "message_texts", sourceBankId);
    sourceBank.forEach((entry, index) => {
      if (!entry) return;
      const existing = merged[index];
      if (!existing || !existing[1]) merged[index] = entry;
    });
  }
  return merged.length > 0 ? merged : fallback;
}

function getBankShape(bank: Gen5TextEntry[]): { numBlocks: number; numEntries: number } {
  const ids = bank.map((entry) => parseTextEntryId(entry[0]));
  return {
    numBlocks: Math.max(1, ...ids.map((id) => id.block + 1)),
    numEntries: Math.max(0, ...ids.map((id) => id.entry + 1)),
  };
}

function sortTextBank(bank: Gen5TextEntry[]): void {
  bank.sort((a, b) => {
    const left = parseTextEntryId(a[0]);
    const right = parseTextEntryId(b[0]);
    return left.block - right.block || left.entry - right.entry;
  });
}

function textMatches(entries: Gen5TextEntry[], searchText: string, ignoreCase: boolean): Gen5TextEntry[] {
  const terms = searchText
    .split(",")
    .map((term) => term.trim())
    .filter(Boolean);
  if (terms.length === 0) return entries;
  const normalizedTerms = ignoreCase ? terms.map((term) => term.toLowerCase()) : terms;
  return entries.filter((entry) => {
    const text = ignoreCase ? entry[1].toLowerCase() : entry[1];
    return normalizedTerms.some((term) => text.includes(term));
  });
}

function textStateKey(narcName: TextNarcName): "messageTexts" | "storyTexts" {
  return narcName === "message_texts" ? "messageTexts" : "storyTexts";
}
