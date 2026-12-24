import { readU16 } from "../nds/binary";
import { bw2CommandByName } from "./bw2ScriptCompiler/commands";
import { bw2ScriptMacroByName, bw2ScriptMacroSequence } from "./bw2ScriptCompiler/macros";
import type { SourcePosition, Statement, Value } from "./bw2ScriptCompiler/types";
import { parseHeaders } from "./headerModel";
import type { ProjectState } from "./projectStore";
import { decodeGen5TextBank, encodeGen5TextBank, type Gen5TextEntry } from "./text";
import { addTextEntries, applyTextReplacement, deleteLastTextEntries, getTextBank, parseTextEntryId } from "./textModel";

export type Bw2ScriptTextBank = { bankId: number; maps: { zoneId: number; name: string }[] };
export type Bw2ScriptMessageReference = { entryId?: number; bankId?: number; defaultBank: boolean; reason?: string; variables?: Record<number, { length: number; label: string }> };
export type Bw2ScriptCall = Extract<Statement, { kind: "call" }>;
export const BW2_SCRIPT_MESSAGE_LIMIT = 0x4000;

/** Headers are the current project headers, including edits made in the map editor. */
export function bw2ScriptTextBanks(project: ProjectState, fileId: number): Bw2ScriptTextBank[] {
  if (!project.headers && project.narcs.headers && project.formats.headers) project.headers = parseHeaders(project);
  const banks = new Map<number, Bw2ScriptTextBank>();
  for (const header of Object.values(project.headers?.rows ?? {})) {
    if (Number(header.script_id) !== fileId && Number(header.level_script_id) !== fileId) continue;
    const bankId = Number(header.text_bank_id);
    if (!Number.isInteger(bankId) || bankId < 0 || bankId === 0xffff) continue;
    const bank = banks.get(bankId) ?? { bankId, maps: [] };
    bank.maps.push({ zoneId: header.index, name: header.location_name });
    banks.set(bankId, bank);
  }
  return [...banks.values()].sort((a, b) => a.bankId - b.bankId);
}

/** Resolve documented actor/sign messages, and system messages, including their verified macro
 * expansions. Runtime work values are never guessed as static text IDs. */
export function bw2ScriptMessageReference(call: Bw2ScriptCall | undefined, constants: ReadonlyMap<string, number>, overlayId?: number, cursor?: SourcePosition & { word?: string }): Bw2ScriptMessageReference | undefined {
  if (!call || call.helperOnly) return;
  let opcode = bw2CommandByName(call.name, true, overlayId)?.opcode;
  let args = call.args;
  const macro = bw2ScriptMacroByName(call.name);
  if (call.name === "give_item_once") {
    // The global script reads all three messages from the caller's story bank.
    const messages = args.slice(3);
    if (messages.length !== 3) return;
    const line = messages.filter(arg => arg.line === cursor?.line).sort((a, b) => b.column - a.column);
    const keyword = macro?.parameters.findIndex(param => param.name === cursor?.word) ?? -1;
    const message = keyword >= 3 ? args[keyword] : line.find(arg => arg.column <= (cursor?.column ?? 0)) ?? line.at(-1) ?? messages[0];
    return messageReference(message, 0x400, constants);
  }
  if (macro) {
    const parameters = Object.fromEntries(macro.parameters.flatMap((parameter, index) =>
      args[index] === undefined ? [] : [[parameter.name, args[index]] as const],
    ));
    const message = bw2ScriptMacroSequence(macro, parameters).find((command) => [0x34, 0x38, 0x3c, 0x3d, 0x43].includes(command.opcode));
    if (!message) return;
    if (args.length < macro.parameters.filter(parameter => !parameter.optional).length || args.length > macro.parameters.length) return { defaultBank: false, reason: "Complete the macro's arguments to resolve its text." };
    opcode = message.opcode;
    args = message.args.map((arg) => typeof arg === "number" ? { kind: "number", value: arg, line: call.line, column: call.column } : parameters[arg]);
  }
  if (opcode !== 0x34 && opcode !== 0x38 && opcode !== 0x3c && opcode !== 0x3d && opcode !== 0x43) return;
  const implicitBank = opcode === 0x34 || opcode === 0x38 || opcode === 0x43;
  if (args.length !== (opcode === 0x3c ? 5 : implicitBank ? 2 : 4)) return { defaultBank: false, reason: "Complete the message command's arguments to resolve its text." };
  return messageReference(args[implicitBank ? 0 : 1], implicitBank ? 0x400 : args[0], constants);
}

function messageReference(message: Value, bank: number | Value, constants: ReadonlyMap<string, number>): Bw2ScriptMessageReference {
  const value = (arg: Value): number | undefined => {
    const number = arg?.kind === "number" ? arg.value : arg?.kind === "name" ? constants.get(arg.name) : undefined;
    return number !== undefined && Number.isInteger(number) && number >= 0 && number < BW2_SCRIPT_MESSAGE_LIMIT ? number : undefined;
  };
  const bankId = typeof bank === "number" ? bank : value(bank), entryId = value(message);
  if (bankId === undefined || entryId === undefined) return { defaultBank: false, reason: "The bank or message ID reads a runtime work variable or an unresolved value." };
  return { entryId, defaultBank: bankId === 0x400, bankId: bankId === 0x400 ? undefined : bankId };
}

export function bw2ScriptTextEntries(project: ProjectState, bankId: number): { flatIndex: number; block: number; entry: number; value: Gen5TextEntry }[] {
  const bytes = project.narcs.story_texts?.rawFiles[bankId];
  if (!bytes) throw new Error(`Story text bank ${bankId} is not loaded.`);
  const entries = getTextBank(project, "story_texts", bankId);
  if (bytes.length < 4 || (!entries.length && (readU16(bytes, 2) !== 0 || bytes.length < 12 + 8 * readU16(bytes, 0)))) {
    throw new Error(`Story text bank ${bankId} could not be decoded.`);
  }
  return entries.map((value, flatIndex) => ({ flatIndex, ...parseTextEntryId(value[0]), value }));
}

export function appendBw2ScriptText(project: ProjectState, bankId: number): number {
  const last = bw2ScriptTextEntries(project, bankId).at(-1)?.entry ?? -1;
  if (last >= BW2_SCRIPT_MESSAGE_LIMIT - 1) throw new Error("This bank has reached the limit for script message IDs.");
  return addTextEntries(project, "story_texts", bankId, 1);
}

export function deleteLastBw2ScriptText(project: ProjectState, bankId: number, entryId: number): void {
  const last = bw2ScriptTextEntries(project, bankId).at(-1)?.entry;
  if (last !== entryId || entryId <= 0) throw new Error("Only the last message can be deleted, and the bank must keep at least one message.");
  deleteLastTextEntries(project, "story_texts", bankId, 1);
}

/** Encode and verify the staged bank before the shared text model commits it.
 * Match entry identity and baseline text to prevent stale sidebar edits. */
export function updateBw2ScriptText(project: ProjectState, bankId: number, entryId: string, before: string, after: string): void {
  const entries = bw2ScriptTextEntries(project, bankId);
  const selected = entries.find((entry) => entry.value[0] === entryId);
  if (!selected || selected.value[1] !== before) throw new Error("Text changed since this entry was opened. Reopen it before saving.");
  if (before === after) return;
  const staged = entries.map(({ value }) => [...value] as Gen5TextEntry);
  staged[selected.flatIndex][1] = after;
  const decoded = decodeGen5TextBank(encodeGen5TextBank(staged));
  if (decoded.length !== staged.length || decoded.some((value, index) => value[0] !== staged[index][0] || value[1] !== staged[index][1])) {
    throw new Error("Text cannot be encoded without changing its contents. Check control codes and character support.");
  }
  applyTextReplacement(project, {
    narcName: "story_texts", matches: [], replacementCount: 1, bankCount: 1,
    changes: [{ bankId, entryIndex: selected.flatIndex, entryId, before, after }],
  });
}

export function bw2ScriptDisplayText(value: string): string {
  return value.replace(/\\r\\n|\\r|\\f/g, "\n\n").replace(/\\n/g, "\n");
}

/** Static maximums for the word-buffer writers preceding the selected message.
 * Branches/calls are not executed; conflicting writes use the largest limit.
 * Unidentified slots retain the field script's 64-character buffer bound. */
export function bw2ScriptWordLimits(project: ProjectState, calls: readonly Bw2ScriptCall[], constants: ReadonlyMap<string, number>): Record<number, { length: number; label: string }> {
  const result: Record<number, { length: number; label: string }> = {};
  const value = (call: Bw2ScriptCall, index: number) => { const arg = call.args[index]; return arg?.kind === "number" ? arg.value : arg?.kind === "name" ? constants.get(arg.name) : undefined; };
  const longest = (bank: string, fallback: number) => Math.min(64, Math.max(fallback, ...(project.texts.banks[bank] ?? []).map((name) => name.length)));
  for (const call of calls) {
    const opcode = bw2CommandByName(call.name, true)?.opcode;
    if (call.helperOnly || opcode === undefined) continue;
    const slot = value(call, 0);
    if (slot === undefined || !Number.isInteger(slot) || slot < 0 || slot >= 32) continue;
    let limit: { length: number; label: string } | undefined;
    if (opcode === 0x4c || opcode === 0x290) limit = { length: 7, label: opcode === 0x4c ? "player name" : "rival name" };
    else if ([0x54, 0x5b].includes(opcode)) limit = { length: 10, label: "Pokémon nickname" };
    else if ([0x53, 0x55, 0x57].includes(opcode)) limit = { length: longest("pokemon", 10), label: "Pokémon species" };
    else if ([0x50, 0x51].includes(opcode)) limit = { length: longest("moves", 13), label: "move name" };
    else if (opcode === 0x4d) limit = { length: longest("items", 20), label: "item name" };
    else if (opcode === 0x5c) limit = { length: Math.min(10, Math.max(1, value(call, 2) ?? 10)), label: "number" };
    else if (call.name.startsWith("word_set_")) limit = { length: 64, label: "unknown word buffer (conservative bound)" };
    if (limit && (!result[slot] || result[slot].length < limit.length)) result[slot] = limit;
  }
  return result;
}
