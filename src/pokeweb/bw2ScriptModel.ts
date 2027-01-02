import { checkNpcAssignment, type NpcAssignment } from "./bw2NpcAssignment";
import { updateOverworldEntityField } from "./overworldModel";
import { BW2_SCRIPT_CONSTANTS, bw2RomScriptConstants } from "./bw2ScriptCompiler/scriptConstants";
import { packScriptSource, projectScriptSources, storeScriptSource, unpackScriptSource } from "./scriptSources";
import { recoverScriptComments } from "./bw2ScriptComments";
import { POKE_ADD_OPCODE } from "./pokeAddContract";
import { hasPokeAddRuntime, installPokeAddRuntime, supportsPokeAdd } from "./pokeAddRuntime";
import { FIELD_PORTRAIT_OPCODE } from "./dialoguePortraitArt";
import { dialoguePortraitCatalog, hasDialoguePortraitRuntime } from "./dialoguePortraitsModel";
import { recordGenericChange } from "./actionChangelog";
import { compileBw2Script, decompileBw2Script, bw2ScriptBytesEqual, type CompiledBw2Script, type DecompiledBw2Script } from "./bw2ScriptCompiler";
import { gen5ScriptEntries } from "./gen5ScriptCommands";
import { markDirty, type ProjectState } from "./projectStore";
import { resolveBw2ScriptOverlay } from "./bw2ScriptOverlayContext";
import { readU16 } from "../nds/binary";
import { parseBw2Script } from "./bw2ScriptCompiler/parser";
import { bw2CommandByName } from "./bw2ScriptCompiler/commands";
import { Bw2ScriptCompileError, type Statement, type Value } from "./bw2ScriptCompiler/types";
import { bw2ScriptTextBanks, bw2ScriptTextEntries, BW2_SCRIPT_MESSAGE_LIMIT } from "./bw2ScriptTextModel";
import { commitTextBank } from "./textModel";
import { encodeGen5TextBank, decodeGen5TextBank, type Gen5TextEntry } from "./text";
import { withoutVanillaNotes, annotateBw2VanillaScript, matchBlack2SharedOverlay, matchBw2VanillaScriptSummary, bw2VanillaScriptSummaryCandidate } from "./bw2ScriptSummaries";
import { planBw2ScriptEntryReferences, verifyBw2EmbeddedEntryReferences } from "./bw2ScriptEntryReferences";
import { vanillaScriptNames } from "./bw2ScriptNames";
import { scriptGlobals } from "./bw2ScriptGlobals";

/** Source and its verification baseline are user work, including unapplied drafts. */
export type Bw2ScriptDraft = { pendingNpc?: NpcAssignment; source: string; appliedSource?: string; entryMapping?: number[]; entryMappingSignature?: string; imported?: {
    baselineSource: string;
    baselineBytes: Uint8Array;
    expectedCurrentBytes: Uint8Array;
    overlayId?: number;
    overlayContext?: "map" | "shared";
  } };

export type Bw2ScriptEditorState = {
  selectedFileId?: number;
  /** An entry to show once the editor opens (a link from another editor); cleared when used. */
  focusEntry?: number;
  drafts: Record<number, Bw2ScriptDraft>;
};

export type Bw2ScriptApplyOptions = { entryMapping?: number[] };
export const bw2EntryTableSignature = (compiled: CompiledBw2Script): string => JSON.stringify(compiled.entries.map(({ name, entry }) => [name, entry]));
const decodeHints = (compiled: CompiledBw2Script) => ({ codeOffsets: compiled.codeBlocks?.map((block) => block.offset), codeRanges: compiled.codeBlocks, dispatchHints: compiled.instructions.filter((instruction) => instruction.dispatchId !== undefined).map((instruction) => ({ offset: instruction.offset, dispatchId: instruction.dispatchId! })), movementOffsets: compiled.movementBlocks?.map((block) => block.offset) });
/** Byte identity alone cannot make a raw jump relocatable. Older imports must
 * represent newly recovered pointers symbolically before any bytes can move. */
function verifyDecodedRelocations(compiled: CompiledBw2Script, decoded: DecompiledBw2Script): void {
  const key = (r: CompiledBw2Script["relocations"][number]) => `${r.operandOffset}:${r.kind}:${r.targetOffset}`;
  const represented = new Set(compiled.relocations.map(key));
  if (compileBw2Script(decoded.source).relocations.some((r) => !represented.has(key(r)))) throw new Error("Decoded code contains offsets stored as raw bytes. Decompile from ROM again to recover symbolic pointers before editing.");
}
const recognized = (bytes: Uint8Array) => gen5ScriptEntries(bytes).length > 0 || bytes.length >= 2 && readU16(bytes, 0) === 0xfd13;

function scriptMember(project: ProjectState, fileId: number): Uint8Array {
  if (project.session.baseRom !== "BW2" || project.session.generation === "gen4") throw new Error("Ruby-like field scripts currently support BW2 projects only.");
  const scripts = project.narcs.scripts;
  if (!scripts || !Number.isInteger(fileId) || fileId < 0 || fileId >= scripts.rawFiles.length) throw new Error("Select an existing script NARC member.");
  return scripts.rawFiles[fileId];
}

/** Persist source without changing the script bytecode or ROM dirty state. */
export function saveBw2ScriptDraft(project: ProjectState, fileId: number, source: string): void {
  scriptMember(project, fileId);
  if (source.length > 1_000_000) throw new Error("Source exceeds the one-million-character limit.");
  const state = project.bw2ScriptEditor ??= { drafts: {} };
  const previous = state.drafts[fileId];
  state.selectedFileId = fileId;
  state.drafts[fileId] = { ...previous, source, appliedSource: previous?.appliedSource };
}

export function savedBw2ScriptSource(project: ProjectState, fileId: number): string | undefined {
  const packed = projectScriptSources(project)?.[fileId];
  return packed && unpackScriptSource(packed);
}

/** Import current project bytecode only after a byte-identical round trip succeeds. */
export function decompileBw2ProjectScript(project: ProjectState, fileId: number, options: { overlayId?: number } = {}): DecompiledBw2Script & { sourceStatus?: string } {
  const original = scriptMember(project, fileId);
  const vanilla = matchBw2VanillaScriptSummary(project, fileId, original);
  const notes = vanilla ?? bw2VanillaScriptSummaryCandidate(project, fileId);
  let saved: string | undefined, compiled: CompiledBw2Script | undefined, sourceStatus: string | undefined;
  try {
    saved = savedBw2ScriptSource(project, fileId);
    if (saved) compiled = compileBw2Script(saved);
  } catch {
    // A damaged or obsolete registry entry must never prevent a ROM import.
    sourceStatus = "Saved source unavailable · imported ROM bytes";
  }
  const identical = compiled && bw2ScriptBytesEqual(compiled.bytes, original);
  let overlayId = options.overlayId;
  let overlayContext: "map" | "shared" | undefined;
  if (!Object.hasOwn(options, "overlayId")) {
    const context = resolveBw2ScriptOverlay(project, fileId);
    if (context.kind === "ambiguous") throw new Error(context.description);
    overlayId = context.overlayId;
    if (context.kind === "detected" || context.kind === "base") overlayContext = "map";
    // A verified original shared member can supply its native command context.
    // Keep the imported context through our own edits, while current bytes still match.
    if (context.unassigned) {
      const shared = vanilla?.variants.length === 1 ? vanilla.variants[0].overlay : matchBlack2SharedOverlay(project, fileId, original);
      if (shared !== undefined) { overlayId = shared ?? undefined; overlayContext = "shared"; }
      else {
        if (identical && compiled?.overlayId !== undefined) { overlayId = compiled.overlayId; overlayContext = "shared"; }
        const imported = project.bw2ScriptEditor?.drafts[fileId]?.imported;
        if (imported && imported.overlayContext === "shared" && bw2ScriptBytesEqual(original, imported.expectedCurrentBytes)) { overlayId = imported.overlayId; overlayContext = "shared"; }
      }
    }
  }
  let hints: Partial<ReturnType<typeof decodeHints>> = {};
  const previous = project.bw2ScriptEditor?.drafts[fileId]?.appliedSource;
  if (identical && compiled && compiled.overlayId === overlayId) hints = decodeHints(compiled);
  else if (previous) {
    try { const compiled = compileBw2Script(previous); if (compiled.overlayId === overlayId && bw2ScriptBytesEqual(compiled.bytes, original)) hints = decodeHints(compiled); } catch { /* A stale source does not supply decoding hints. */ }
  }
  const globals = scriptGlobals(project, fileId);
  const names = vanillaScriptNames(project, fileId, original, overlayId);
  const decode = (options: typeof hints) => {
    const settings = { overlayId, globals, nameBanks: project.texts.banks, ...options };
    const decoded = decompileBw2Script(original, { ...settings, names });
    if (names || identical) return decoded;
    const matched = vanillaScriptNames(project, fileId, original, overlayId, decoded.source);
    return matched ? decompileBw2Script(original, { ...settings, names: matched }) : decoded;
  };
  let result: DecompiledBw2Script;
  try { result = decode(hints); }
  catch (error) {
    if (!Object.keys(hints).length) throw error;
    result = decode({});
  }
  let exact = false;
  if (saved && compiled && identical && compiled.overlayId === overlayId) {
    try {
      // Old sources can encode newly understood branches as raw data. Keep
      // symbolic relocation coverage and the normal read-only checks intact.
      verifyDecodedRelocations(compiled, result);
      result.source = saved;
      sourceStatus = "Restored saved source";
      exact = true;
    } catch { /* Use the safer fresh decode and transfer the notes below. */ }
  }
  if (!exact) {
    if (notes) result.source = annotateBw2VanillaScript(result.source, original, notes, overlayId);
    if (saved) {
      try {
        const authored = notes ? withoutVanillaNotes(saved, notes) : saved;
        const recovered = recoverScriptComments(authored, authored === saved ? compiled : compileBw2Script(authored), result.source, original);
        result.source = recovered.source;
        sourceStatus = `Reimported from ROM · ${recovered.recovered} comment${recovered.recovered === 1 ? "" : "s"} restored`
          + (recovered.unmatched ? ` · ${recovered.unmatched} unmatched at end of file` : "");
      } catch {
        sourceStatus = "Could not restore comments · download saved source to review";
      }
    }
  }
  if (result.source.length > 1_000_000) throw new Error("Decompiled source exceeds the one-million-character limit.");
  const state = project.bw2ScriptEditor ??= { drafts: {} };
  state.selectedFileId = fileId;
  state.drafts[fileId] = { source: result.source, appliedSource: result.source, imported: {
    baselineSource: result.source, baselineBytes: Uint8Array.from(original), expectedCurrentBytes: Uint8Array.from(original), overlayId, overlayContext,
  } };
  return sourceStatus ? { ...result, sourceStatus } : result;
}

type TextLiteral = Extract<Value, { kind: "text" }>;
type InlineTextBank = NonNullable<CompiledBw2Script["inlineDialogue"]>[number] & { entries: Gen5TextEntry[] };

function planInlineDialogue(project: ProjectState, fileId: number, source: string, romConstants: ReadonlyMap<string, number>): { source: string; banks?: InlineTextBank[] } {
  if (!source.includes('"')) return { source };
  const program = parseBw2Script(source);
  const definitions = new Set(program.definitions.map(definition => definition.name));
  const constants = new Map([...romConstants, ...BW2_SCRIPT_CONSTANTS]);
  for (const binding of program.bindings) {
    if (binding.kind === "constant") constants.set(binding.name, binding.value);
    else constants.delete(binding.name);
  }
  const literals = new Map<number, TextLiteral[]>();
  let mapBanks: ReturnType<typeof bw2ScriptTextBanks> | undefined;

  function append(value: TextLiteral, bank: number | undefined): void {
    if (bank === undefined) throw new Bw2ScriptCompileError("This text literal needs a statically known story text bank. Use an existing message ID here.", value);
    if (bank === 0x400) {
      mapBanks ??= bw2ScriptTextBanks(project, fileId);
      if (mapBanks.length !== 1) {
        throw new Bw2ScriptCompileError("Inline dialogue requires exactly one connected story text bank. Use an existing message ID here.", value);
      }
      bank = mapBanks[0].bankId;
    }
    if (!project.narcs.story_texts?.rawFiles[bank]) throw new Bw2ScriptCompileError(`Story text bank ${bank} is not loaded`, value);
    const entries = literals.get(bank) ?? [];
    entries.push(value);
    literals.set(bank, entries);
  }

  function collect(body: readonly Statement[], parameters: ReadonlySet<string>, menuBank?: number): number | undefined {
    for (const statement of body) {
      if (statement.kind === "call") {
        const opcode = statement.helperOnly || (statement.result === undefined && definitions.has(statement.name))
          ? undefined : bw2CommandByName(statement.name, true, program.overlayId)?.opcode;
        let bank: number | undefined;
        let messageIndices: readonly number[] = [];
        if (opcode === 0xaf) {
          bank = menuBank;
          messageIndices = [0, 1];
        } else if (opcode === 0x3c || opcode === 0x3d || opcode === 0x48 || opcode === 0x49) {
          const arg = statement.args[0];
          bank = arg?.kind === "number" ? arg.value : arg?.kind === "name" && !parameters.has(arg.name) ? constants.get(arg.name) : undefined;
          if (bank !== undefined && (bank < 0 || bank >= BW2_SCRIPT_MESSAGE_LIMIT)) bank = undefined;
          messageIndices = opcode === 0x48 || opcode === 0x49 ? [1, 2] : [1];
        } else if (opcode !== undefined && [0x34, 0x35, 0x38, 0x3a, 0x43, 0x45, 0x4a].includes(opcode)) {
          bank = 0x400;
          messageIndices = [0];
        }
        statement.args.forEach((arg, index) => {
          if (arg.kind !== "text") return;
          if (!messageIndices.includes(index)) throw new Bw2ScriptCompileError(`'${statement.name}' argument ${index + 1} does not accept a text literal`, arg);
          append(arg, bank);
        });
        if (opcode === 0xae || opcode === 0xb2) menuBank = 0x400;
        else if (opcode !== 0xaf && opcode !== 0) menuBank = undefined;
      } else if (statement.kind === "macro") {
        const dialogue = ["say", "talk", "ask", "choose", "read_sign", "announce", "say_cry", "say_and_close", "say_and_close_all", "say_no_wait", "show_info"].includes(statement.name);
        for (const [key, value] of Object.entries(statement.keywords)) {
          if (value.kind !== "text") continue;
          if (statement.name === "choose" && key === "cancel") continue;
          const giftMessage = statement.name === "give_item_once" && ["before_msg", "after_msg", "repeat_msg"].includes(key);
          if (!giftMessage && !(dialogue && key === "message")) {
            throw new Bw2ScriptCompileError(`'${statement.name}' argument '${key}' does not accept a text literal`, value);
          }
          append(value, 0x400);
        }
        for (const option of statement.menuOptions ?? []) if (option.kind === "text") append(option, 0x400);
        // Allocate in the same order as the expanded menu rows.
        if (statement.name === "choose" && statement.keywords.cancel?.kind === "text") append(statement.keywords.cancel, 0x400);
        menuBank = undefined;
      } else if (statement.kind === "if" || statement.kind === "case") {
        const branches = statement.kind === "if" ? statement.branches : statement.cases;
        const outgoing = branches.map(branch => collect(branch.body, parameters, menuBank));
        const otherwise = collect(statement.otherwise, parameters, menuBank);
        menuBank = outgoing.every(bank => bank === otherwise) ? otherwise : undefined;
      } else if (statement.kind === "loop") {
        collect(statement.body, parameters);
        menuBank = undefined;
      } else if (statement.kind !== "assign") menuBank = undefined;
    }
    return menuBank;
  }
  for (const definition of program.definitions) {
    collect(definition.body, new Set(definition.parameters?.map(parameter => parameter.name)));
  }
  if (!literals.size) return { source };

  const replacements: { literal: TextLiteral; id: number }[] = [];
  const banks: InlineTextBank[] = [];
  for (const [bankId, references] of literals) {
    const existing = bw2ScriptTextEntries(project, bankId);
    const blocks = readU16(project.narcs.story_texts!.rawFiles[bankId], 0);
    const firstId = existing.reduce((count, entry) => Math.max(count, entry.entry + 1), 0);
    const byId = new Map<number, Map<number, string>>();
    for (const { entry, block, value } of existing) {
      if (entry >= BW2_SCRIPT_MESSAGE_LIMIT) continue;
      const texts = byId.get(entry) ?? new Map<number, string>();
      texts.set(block, value[1]);
      byId.set(entry, texts);
    }
    const ids = new Map<string, number>();
    for (const [id, texts] of byId) {
      const text = texts.get(0);
      // Reusing an ID must preserve the literal whichever bank block is read.
      if (text !== undefined && texts.size === blocks && [...texts.values()].every(value => value === text)) {
        ids.set(text, Math.min(ids.get(text) ?? id, id));
      }
    }
    // New interactions own their dialogue, even when a retail message has identical text.
    if (project.bw2ScriptEditor?.drafts[fileId]?.pendingNpc) ids.clear();
    const additions: TextLiteral[] = [];
    for (const literal of references) {
      let id = ids.get(literal.text);
      if (id === undefined) {
        id = firstId + additions.length;
        if (id >= BW2_SCRIPT_MESSAGE_LIMIT) {
          throw new Bw2ScriptCompileError("The connected story text bank has reached the script message limit", literal);
        }
        additions.push(literal);
        ids.set(literal.text, id);
      }
      replacements.push({ literal, id });
    }
    if (!additions.length) continue;
    const entries: Gen5TextEntry[] = [];
    for (let block = 0; block < blocks; block++) {
      entries.push(...existing.filter(entry => entry.block === block).map(entry => entry.value));
      additions.forEach((literal, index) => entries.push([`${block}_${firstId + index}`, literal.text, 0]));
    }
    const verified = decodeGen5TextBank(encodeGen5TextBank(entries));
    if (verified.length !== entries.length || verified.some((entry, index) => entry[0] !== entries[index][0] || entry[1] !== entries[index][1])) {
      throw new Bw2ScriptCompileError("Inline dialogue cannot be encoded without changing the connected text bank", additions[0]);
    }
    banks.push({ bankId, entries, firstId, count: additions.length });
  }
  const lines = source.split("\n");
  replacements.sort((a, b) => b.literal.line - a.literal.line || b.literal.column - a.literal.column);
  for (const { literal: { line, column, sourceLength }, id } of replacements) {
    const text = lines[line - 1];
    lines[line - 1] = text.slice(0, column - 1) + id + text.slice(column - 1 + sourceLength);
  }
  return { source: lines.join("\n"), banks: banks.length ? banks : undefined };
}

/** Read-only compile preview with the same validation used by apply. */
export function compileBw2ProjectScript(project: ProjectState, fileId: number, source: string, options: Bw2ScriptApplyOptions = {}): CompiledBw2Script {
  const romConstants = bw2RomScriptConstants(project.texts.banks);
  const planned = planInlineDialogue(project, fileId, source, romConstants);
  const result = compileResolvedBw2ProjectScript(project, fileId, planned.source, options, romConstants);
  if (planned.banks) result.inlineDialogue = planned.banks.map(({ bankId, firstId, count }) => ({ bankId, firstId, count }));
  return result;
}

function compileResolvedBw2ProjectScript(project: ProjectState, fileId: number, source: string, options: Bw2ScriptApplyOptions, romConstants: ReadonlyMap<string, number>): CompiledBw2Script {
  const original = scriptMember(project, fileId);
  const originalEntries = gen5ScriptEntries(original);
  if (!recognized(original)) throw new Error("The original script member has an unrecognized entry table.");
  const result = compileBw2Script(source, romConstants);
  if (result.instructions.some(instruction => instruction.opcode === POKE_ADD_OPCODE)) {
    if (!supportsPokeAdd(project)) throw new Error("poke_add requires US Black 2 or White 2 revision 0.");
    result.requiresPokeAddRuntime = !hasPokeAddRuntime(project);
  }
  const portraits = result.instructions.filter(instruction => instruction.opcode === FIELD_PORTRAIT_OPCODE);
  if (portraits.length) {
    if (!hasDialoguePortraitRuntime(project)) throw new Error("Import or assign a portrait in the Script editor to install the portrait runtime.");
    const members = new Set(dialoguePortraitCatalog(project).map(entry => entry.member));
    for (const { operands: [member] } of portraits) {
      if (member !== 0 && !members.has(member)) throw new Error(`Portrait ID ${member} is missing from the dialogue portrait catalog.`);
    }
  }
  if (result.entries.length > 9999) throw new Error("Local entry IDs must stay below 10000, where global-script IDs begin.");
  const imported = project.bw2ScriptEditor?.drafts[fileId]?.imported;
  if (result.entries.length !== originalEntries.length && !imported) throw new Error(`Decompile from ROM before changing entries; replacement must preserve all ${originalEntries.length} entry slots until the original is verified.`);
  if (result.preserveLayout && !imported) throw new Error("Decompile from ROM first to verify imported layout before applying edits.");
  if (imported) {
    if (imported.overlayContext === "map") {
      const context = resolveBw2ScriptOverlay(project, fileId);
      if ((context.kind !== "detected" && context.kind !== "base") || context.overlayId !== imported.overlayId) throw new Error("Map command overlay changed or cannot be verified. Decompile from ROM again before applying edits.");
    }
    if (imported.overlayContext === "shared" && !resolveBw2ScriptOverlay(project, fileId).unassigned) throw new Error("Shared script map context changed or cannot be verified. Decompile from ROM again before applying edits.");
    if (!bw2ScriptBytesEqual(original, imported.expectedCurrentBytes)) throw new Error("Script bytes changed since import. Decompile from ROM again before applying edits.");
    const originalSource = compileBw2Script(imported.baselineSource);
    if (!bw2ScriptBytesEqual(originalSource.bytes, imported.baselineBytes)) throw new Error("Original decompile/compile round trip failed. Decompile from ROM again.");
    const baseline = decompileBw2Script(imported.baselineBytes, { overlayId: imported.overlayId, ...decodeHints(originalSource) });
    const changed = !bw2ScriptBytesEqual(result.bytes, original);
    if (result.overlayId !== imported.overlayId) throw new Error("Command overlay changed. Select the matching overlay and Decompile from ROM again.");
    if (changed && !baseline.editable) throw new Error(`Imported script is read-only: ${baseline.warnings.join(" ")}`);
    if (changed) {
      verifyDecodedRelocations(originalSource, baseline);
      const proposed = decompileBw2Script(result.bytes, { overlayId: imported.overlayId, ...decodeHints(result) });
      if (!proposed.editable) throw new Error(`Edited bytecode cannot be safely verified: ${proposed.warnings.join(" ")}`);
      verifyDecodedRelocations(result, proposed);
    }
    result.roundTrip = { verified: true, editable: baseline.editable, warnings: baseline.warnings };
    const draft = project.bw2ScriptEditor!.drafts[fileId], current = compileBw2Script(draft.appliedSource ?? imported.baselineSource);
    if (!bw2ScriptBytesEqual(current.bytes, original)) throw new Error("Applied source no longer matches the current script bytes. Decompile from ROM again.");
    const explicit = options.entryMapping ?? (draft.entryMappingSignature === bw2EntryTableSignature(result) ? draft.entryMapping : undefined);
    const mapping = explicit ?? current.entries.map((old) => {
      if (result.entries.length === current.entries.length) return old.entry;
      const matches = result.entries.filter((entry) => entry.name === old.name);
      if (matches.length > 1 && result.entries.length !== current.entries.length) throw new Error("Shared entry aliases need an explicit mapping. Use the entry controls to remove a slot.");
      return matches.find((entry) => entry.entry === old.entry)?.entry ?? matches[0]?.entry ?? (result.entries.length >= current.entries.length ? old.entry : 0);
    });
    if (mapping.length !== current.entries.length || mapping.some((entry) => !Number.isInteger(entry) || entry < 0 || entry > result.entries.length)) throw new Error("Entry mapping does not match the old and new entry tables.");
    if (current.entries.length !== result.entries.length || mapping.some((entry, index) => entry !== index + 1)) {
      verifyBw2EmbeddedEntryReferences(result, mapping);
      const plan = planBw2ScriptEntryReferences(project, fileId, mapping);
      result.entryChanges = { oldCount: current.entries.length, newCount: result.entries.length, mapping: [...mapping], references: plan.references };
    }
  }
  const pending = project.bw2ScriptEditor?.drafts[fileId]?.pendingNpc;
  if (pending) checkNpcAssignment(project, fileId, pending, result);
  return result;
}

/** Validate first, then stage the script and its runtime together when needed. */
export function applyBw2ProjectScript(project: ProjectState, fileId: number, source: string, options: Bw2ScriptApplyOptions = {}): CompiledBw2Script | Promise<CompiledBw2Script> {
  const preview = compileBw2ProjectScript(project, fileId, source, options);
  if (!preview.requiresPokeAddRuntime) return replaceBw2ProjectScript(project, fileId, source, options);
  return installPokeAddRuntime(project, staged => replaceBw2ProjectScript(staged, fileId, source, options));
}

/**
 * Replace a complete existing BW2 script NARC member with authored source.
 * Compilation and entry-count validation finish before any project mutation.
 * Imported originals are reverified before any bytes, cache, or dirty state change.
 */
export function replaceBw2ProjectScript(project: ProjectState, fileId: number, source: string, options: Bw2ScriptApplyOptions = {}): CompiledBw2Script {
  if (source.length > 1_000_000) throw new Error("Source exceeds the one-million-character limit.");
  const romConstants = bw2RomScriptConstants(project.texts.banks);
  const planned = planInlineDialogue(project, fileId, source, romConstants);
  const result = compileResolvedBw2ProjectScript(project, fileId, planned.source, options, romConstants);
  if (result.requiresPokeAddRuntime) throw new Error("Apply from the Script editor to install the poke_add runtime.");
  // Inline dialogue has already been resolved to the message IDs that were
  // actually applied. Reopening must not reinsert text edited in another tool.
  let applied = planned.source;
  // Pin the IDs in saved source so it can be recompiled without the name
  // banks and still matches the applied bytes after a rename.
  if (result.romConstants) {
    const declarations = Object.entries(result.romConstants).map(([name, id]) => `${name} = ${id}`);
    applied = declarations.join("\n") + "\n\n" + applied;
  }
  if (applied.includes("# Vanilla White 2 notes:") && !bw2ScriptBytesEqual(result.bytes, scriptMember(project, fileId))) {
    const member = matchBw2VanillaScriptSummary(project, fileId, scriptMember(project, fileId)) ?? bw2VanillaScriptSummaryCandidate(project, fileId);
    if (member) applied = annotateBw2VanillaScript(withoutVanillaNotes(applied, member), result.bytes, member, result.overlayId);
  }
  const packed = packScriptSource(applied);
  const references = result.entryChanges ? planBw2ScriptEntryReferences(project, fileId, result.entryChanges.mapping) : undefined;
  if (planned.banks) {
    result.inlineDialogue = planned.banks.map(({ bankId, firstId, count }) => ({ bankId, firstId, count }));
    for (const { bankId, entries, count } of planned.banks) {
      commitTextBank(project, "story_texts", bankId, entries);
      recordGenericChange(project, "story_texts", `Added ${count} inline text entries to bank ${bankId}.`, `Text Bank ${bankId}`);
    }
  }
  const pending = project.bw2ScriptEditor?.drafts[fileId]?.pendingNpc;
  if (pending) {
    updateOverworldEntityField(project, pending.events, { kind: "npc", index: pending.index }, "script_id", pending.entry);
    delete project.bw2ScriptEditor!.drafts[fileId].pendingNpc;
  }
  const scripts = project.narcs.scripts!;
  scripts.rawFiles[fileId] = result.bytes.slice();
  scripts.records.delete(fileId);
  markDirty(project, "scripts", fileId);
  for (const patch of references?.patches ?? []) {
    const store = project.narcs[patch.archive]!; store.rawFiles[patch.id] = patch.bytes; store.records.delete(patch.id); markDirty(project, patch.archive, patch.id);
    if (patch.archive === "scripts" && project.bw2ScriptEditor?.drafts[patch.id]) delete project.bw2ScriptEditor.drafts[patch.id];
  }
  recordGenericChange(project, "scripts", `Compiled Ruby-like BW2 script file ${fileId} (${result.entries.length} entries).`, "Field Scripts", { key: `bw2-script-source:${fileId}` });
  storeScriptSource(project, fileId, packed);
  saveBw2ScriptDraft(project, fileId, applied);
  project.bw2ScriptEditor!.drafts[fileId].appliedSource = applied;
  delete project.bw2ScriptEditor!.drafts[fileId].entryMapping;
  delete project.bw2ScriptEditor!.drafts[fileId].entryMappingSignature;
  const imported = project.bw2ScriptEditor!.drafts[fileId].imported;
  if (imported) imported.expectedCurrentBytes = result.bytes.slice();
  return result;
}
