import { equalBytes } from "../nds/binary";
import { compileBw2Script } from "./bw2ScriptCompiler/compiler";
import { parseBw2Script } from "./bw2ScriptCompiler/parser";
import { bw2CommandByName } from "./bw2ScriptCompiler/commands";
import type { Definition, MovementBlock, Statement } from "./bw2ScriptCompiler/types";
import { bw2EntryTableSignature, compileBw2ProjectScript, decompileBw2ProjectScript, type Bw2ScriptDraft } from "./bw2ScriptModel";
import { dialogueLookup, interactionScenes, messageOperands, nestedStatements, operandToken, sceneSource, scriptValues, type SceneName } from "./bw2EventBlocks";
import { eventUsers, npcContext, type NpcSelection } from "./bw2NpcAssignment";
import type { ProjectState } from "./projectStore";
import { groundItemEntryForScript, trainerIdForScript } from "./overworldShortcutModel";
import { resolveScriptId, type ScriptTarget } from "./scriptIdModel";
import { gen5ScriptEntries } from "./gen5ScriptCommands";

function appliedFile(project: ProjectState, file: number) {
  // A map preview must never select a file, overwrite a draft, or trust stale source.
  const draft = project.bw2ScriptEditor?.drafts[file];
  const bytes = project.narcs.scripts?.rawFiles[file];
  if (draft?.appliedSource && draft.imported && bytes && equalBytes(bytes, draft.imported.expectedCurrentBytes)) return draft;
  const preview = { ...project, bw2ScriptEditor: { drafts: {} as Record<number, Bw2ScriptDraft> } };
  decompileBw2ProjectScript(preview, file);
  return preview.bw2ScriptEditor.drafts[file];
}

function routine(project: ProjectState, target: ScriptTarget) {
  const draft = appliedFile(project, target.fileId);
  const source = draft.appliedSource!;
  const program = parseBw2Script(source);
  const compiled = compileBw2Script(source);
  const entry = compiled.entries[target.entry - 1];
  const root = entry && program.definitions.find(d => d.name === entry.name);
  if (!root) throw Error("Entry starts inside another routine or is missing. Open the source to inspect it.");
  const dependencies = new Set<Definition>([root]);
  const movements = new Set<MovementBlock>();
  let unsafe = "";
  // Include shared tails and transitively called helpers. Never transplant a
  // relative offset into a different file as an unverified number.
  for (const d of dependencies) {
    const span = compiled.codeBlocks?.find(b => b.name === d.name);
    if (!span) { unsafe = "Empty code anchor"; continue; }
    const inside = (offset: number) => offset >= span.offset && offset < span.endOffset;
    const last = compiled.instructions.filter(i => inside(i.offset)).at(-1);
    if (!last || ![2, 5, 0x1d, 0x1e].includes(last.opcode)) unsafe = "Code falls through to another section";
    for (const ref of compiled.relocations) {
      if (ref.kind === "entry" || !inside(ref.operandOffset) || inside(ref.targetOffset)) continue;
      const owns = (b: { offset: number; endOffset: number }) => b.offset <= ref.targetOffset && b.endOffset > ref.targetOffset;
      if (ref.kind === "movement") {
        const range = compiled.movementBlocks?.find(owns);
        const block = program.layout?.find(m => m.name === range?.name);
        if (block?.kind === "movement") movements.add(block);
        else unsafe = "Unresolved movement";
      } else {
        const range = compiled.codeBlocks?.find(owns);
        const other = program.definitions.find(x => x.name === range?.name);
        if (other) dependencies.add(other);
        else unsafe = "Embedded data or an unresolved branch";
      }
    }
  }
  return { root, source, program, dependencies, movements, unsafe, resolve: scriptValues(project, program) };
}

export type InteractionSummary = { says: string[]; does: string[]; users: string[]; warning?: string; special?: boolean };
export function inspectNpc(project: ProjectState, selected: NpcSelection): InteractionSummary {
  const { file, previous, bank, rows } = npcContext(project, selected);
  const target = resolveScriptId(project, previous, file);
  const summary: InteractionSummary = { says: [], does: [], users: [] };
  const trainer = trainerIdForScript(previous);
  const items = project.texts.banks.items, species = project.texts.banks.pokedex;
  if (trainer !== undefined) return { ...summary, special: true, does: [`Battles trainer ${trainer}`] };
  if (previous >= 7000 && previous < 7800) {
    const item = groundItemEntryForScript(project, previous);
    return { ...summary, special: true, does: [item ? `Gives ${items?.[item.itemId] ?? "item " + item.itemId} × ${item.quantity}` : "Item ball"] };
  }
  if (rows.length !== 1) summary.warning = "This event file is shared by multiple headers.";
  if (!target) {
    if (previous) summary.warning = "Unresolved script ID " + previous;
    return summary;
  }
  summary.users = target.kind === "global" ? ["Global script " + previous] : eventUsers(project, file, previous, selected);
  const { program, dependencies, root, resolve, unsafe } = routine(project, target);
  const read = dialogueLookup(project);
  const visit = (body: Statement[], conditional: boolean) => {
    for (const s of body) {
      const put = (list: string[], text: string) => {
        const value = (conditional ? "Sometimes · " : "") + text;
        if (!list.includes(value)) list.push(value);
      };
      for (const m of messageOperands(s, resolve, bank, program.overlayId)) {
        let text: string | undefined;
        try { text = read(m); } catch { /* bank unavailable */ }
        put(summary.says, text ?? (m.id === undefined ? "Chosen at runtime" : "Message " + m.id));
      }
      if (s.kind === "call" || s.kind === "macro") {
        const op = s.kind === "call" ? bw2CommandByName(s.name, true, program.overlayId)?.opcode : undefined;
        const get = (key: string, i: number) => {
          const value = s.kind === "macro" ? s.keywords[key] : s.args[i];
          const n = resolve(value);
          return n !== undefined && n < 0x4000 ? n : undefined;
        };
        const a = get("item", 0), mon = get("species", 0);
        const effect = (text: string) => put(summary.does, text);
        if (s.name.startsWith("give_item")) effect(`Gives ${a === undefined ? "an item" : items?.[a] ?? "item " + a} × ${get("quantity", 1) ?? "?"}${s.name === "give_item_once" ? " once · flag " + (get("flag", 2) ?? "?") : ""}`);
        if (s.name === "poke_add" || op === 0x174 || op === 0x297) effect(`${s.name === "poke_add" ? "Gives" : "Battles"} ${mon === undefined ? "Pokémon" : species?.[mon] ?? "species " + mon} · Lv. ${get("level", 1) ?? "?"}`);
        if (op === 0x85) effect("Battles trainer " + (a ?? "?"));
        if (op === 0x23 || op === 0x24) effect((op === 0x23 ? "Sets" : "Clears") + " flag " + (a ?? "?"));
        if (op === 0x104) effect("Heals the party");
        if (op === 0x98 || op === 0x9f) effect("Plays music " + (a ?? "?"));
        if (op === 0xc4 || s.name === "warp_to") effect("Warps to zone " + (get("zone", 0) ?? "?"));
        if (op === 0x64 || s.name === "move_actor" || s.name === "move_together") effect("Moves characters");
        if (s.name === "open_shop") effect("Opens shop " + (get("shop", 0) ?? "?"));
        if (op === 0x1c || op === 0x1b) effect("Runs global script " + (a ?? "?"));
      }
      for (const children of nestedStatements(s)) visit(children, true);
    }
  };
  for (const d of dependencies) visit(d.body, d !== root);
  if (unsafe) summary.warning ??= unsafe + ". Preview may be incomplete.";
  return summary;
}

function cloneRoutine(project: ProjectState, target: ScriptTarget, destination: string, bank: number, name: string, entry: number) {
  const { source, root, dependencies, movements, resolve, program, unsafe } = routine(project, target);
  if (unsafe) throw Error(unsafe + ". This interaction cannot be copied safely.");
  const lines = source.split("\n"), read = dialogueLookup(project);
  const names = new Map<string, string>([[root.name, name]]);
  const add = (key: string) => {
    if (names.has(key)) return;
    let next = name + "_" + key;
    while (destination.includes(next) || [...names.values()].includes(next)) next += "_";
    names.set(key, next);
  };
  const inspect = (body: Statement[]) => {
    for (const s of body) {
      if (s.kind === "label") add(s.target);
      if (s.kind === "call" && !s.helperOnly) {
        const op = bw2CommandByName(s.name, true, program.overlayId)?.opcode;
        if (op === 0xaf || op === 0x1d || op === 0x1c || op === 0x1b || (target.kind === "global" && op !== undefined && op >= 1000))
          throw Error("Unresolved menu, global command or overlay command. Use a template or edit the original.");
      }
      for (const m of messageOperands(s, resolve, bank, program.overlayId).sort((a,b) => b.value.column - a.value.column)) {
        const text = read(m);
        if (text === undefined) throw Error("A message is dynamic or varies between text blocks. Cannot isolate its dialogue.");
        const v = m.value, line = lines[v.line - 1], start = v.column - 1;
        lines[v.line - 1] = line.slice(0, start) + JSON.stringify(text) + line.slice(start + operandToken(line, v).length);
      }
      nestedStatements(s).forEach(inspect);
    }
  };
  for (const d of dependencies) { add(d.name); inspect(d.body); }
  for (const m of movements) { add(m.name); for (const step of m.body) if (step.kind === "label") add(step.target); }
  // Rename symbols and helper invocations only. An entry can have the
  // same name as a macro, keyword or work variable in its own body.
  const helpers = new Set([...dependencies].filter(d => d.kind === "helper").map(d => d.name));
  const rename = (text: string) => text.replace(/"(?:[^"\\]|\\.)*"|#[^\n]*|(:[ \t]*|^\s*(?:def[ \t]+)?)(\w+[?!]?)/gm,
    (token, prefix: string | undefined, key: string) => {
      if (prefix === undefined || !names.has(key)) return token;
      if (!prefix.includes(":") && !helpers.has(key)) return token;
      return prefix + names.get(key);
    });
  const sections = [...dependencies, ...movements].map(d => {
    const part = lines.slice(d.line - 1, d.endLine);
    if (d === root) part[0] = `script :${d.name}, entry: ${entry} do`;
    else if (d.kind === "movement") part[0] = `movement :${d.name} do`;
    else if (d.kind === "script") part[0] = `block :${d.name} do`;
    return rename(part.join("\n"));
  });
  // Imported global routines can use named work slots and constants absent
  // from the destination. Carry over only the bindings they actually use.
  const bindings: string[] = [];
  if (target.kind === "global") {
    const used = new Set(sections.join("\n").match(/\b\w+\b/g));
    const existing = parseBw2Script(destination).bindings;
    for (const b of program.bindings.filter(b => used.has(b.name))) {
      const prior = existing.find(x => x.name === b.name);
      if (prior && (prior.kind !== b.kind || prior.value !== b.value)) throw Error("Conflicting binding " + b.name);
      if (!prior) bindings.push(lines[b.line - 1]);
    }
  }
  return { bindings, body: sections.join("\n\n") };
}

/** Build a verified draft in isolation. The only live write here is the draft itself. */
export function stageNpcInteraction(project: ProjectState, selected: NpcSelection, scene: SceneName | "copy"): ScriptTarget {
  const { file, previous, bank, actor, sprite } = npcContext(project, selected);
  const current = project.bw2ScriptEditor?.drafts[file];
  if (current && (current.pendingNpc || current.entryMapping || current.source !== current.appliedSource))
    throw Error(`File ${file} has an unapplied draft. Apply or discard it first.`);
  if (previous >= 3000 && previous < 7800) throw Error("Use the trainer or item controls for this NPC.");
  const draft = appliedFile(project, file);
  const source = draft.appliedSource!;
  const entry = gen5ScriptEntries(project.narcs.scripts!.rawFiles[file]).length + 1;
  let name = `npc_${actor}_entry_${entry}`;
  while (source.includes(name)) name += "_";
  let body: string, bindings: string[] = [];
  if (scene === "copy") {
    const target = resolveScriptId(project, previous, file);
    if (!target) throw Error("Select an NPC with an assigned script.");
    ({ body, bindings } = cloneRoutine(project, target, source, bank, name, entry));
  } else {
    const lines = sceneSource(interactionScenes[scene], source).split("\n").map(line => "  " + line);
    body = [`script :${name}, entry: ${entry} do`, "  lock", ...lines, "  finish_interaction", "end"].join("\n");
  }
  const program = parseBw2Script(source);
  const last = program.definitions.at(-1)?.endLine ?? source.split("\n").length;
  const text = source.split("\n");
  text.splice(last, 0, "", body, "");
  const next: Bw2ScriptDraft = { ...draft, source: [...bindings, ...text].join("\n"),
    pendingNpc: { ...selected, previous, bank, actor, sprite, entry, name, copy: scene === "copy" } };
  const mapping = Array.from({ length: entry - 1 }, (_, i) => i + 1);
  const preview = { ...project, bw2ScriptEditor: { drafts: { [file]: next } } };
  const result = compileBw2ProjectScript(preview, file, next.source, { entryMapping: mapping });
  next.entryMapping = mapping;
  next.entryMappingSignature = bw2EntryTableSignature(result);
  (project.bw2ScriptEditor ??= { drafts: {} }).drafts[file] = next;
  return { fileId: file, entry, kind: "zone" };
}
