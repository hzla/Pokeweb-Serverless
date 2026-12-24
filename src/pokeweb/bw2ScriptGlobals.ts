import { readU16 } from "../nds/binary";
import { sha256Hex } from "../nds/sha256";
import { NintendoDSRom } from "../nds/rom";
import { globalNames, type GlobalContext } from "./bw2ScriptCompiler/globalScripts";
import { BW2_SCRIPT_MACROS, bw2ScriptMacroByName, macroGlobalId } from "./bw2ScriptCompiler/macros";
import { WHITE2_SCRIPT_SUMMARIES } from "./bw2ScriptSummaries";
import { cacheBw2ScriptRuntimeContext } from "./bw2ScriptOverlayContext";
import { gen5ScriptCommandOffsets, gen5ScriptEntries } from "./gen5ScriptCommands";
import { parseFieldScriptRuntime, type GlobalScriptRange } from "./gen5TrainerRuntime";
import { resolveScriptId } from "./scriptIdModel";
import type { ProjectState } from "./projectStore";
import type { Bw2ScriptCall } from "./bw2ScriptTextModel";

export type ScriptGlobals = GlobalContext & { ranges: GlobalScriptRange[] };

export function globalTarget(project: ProjectState, context: ScriptGlobals, id: number) {
  const range = context.ranges.find(range => range.start <= id && range.end >= id);
  if (!range) return;
  const entry = id - range.start + 1;
  const bytes = project.narcs.scripts?.rawFiles[range.fileId];
  if (bytes && gen5ScriptEntries(bytes)[entry - 1] !== undefined) return { fileId: range.fileId, entry };
}

/** Follow the project's dispatcher for navigation. Retail meanings additionally
 * require the target member (including local helpers) to match the catalog. */
export function scriptGlobals(project: ProjectState, caller: number): ScriptGlobals {
  const files = project.narcs.scripts?.rawFiles ?? [];
  const verified = new Set<number>();
  const context: ScriptGlobals = { verified, ranges: [] };
  if (project.session.baseRom !== "BW2") return context;
  try {
    if (!project.bw2ScriptRuntimeContext && project.originalRomBytes)
      cacheBw2ScriptRuntimeContext(project, new NintendoDSRom(project.originalRomBytes, { fileData: "view" }));
    const field = project.bw2ScriptRuntimeContext;
    if (!field) return context;
    context.ranges = parseFieldScriptRuntime(project.overlays[12] ?? field.fieldBytes, field.fieldRamAddress, files, project.headers?.count ?? 0).globals;
  } catch { return context; }
  const matched = new Map<string, boolean>();
  for (const id of globalNames.keys()) {
    const retail = resolveScriptId(project, id, undefined);
    const target = globalTarget(project, context, id);
    if (!retail || !target || target.entry !== retail.entry) continue;
    const file = target.fileId;
    const expected = WHITE2_SCRIPT_SUMMARIES.files[retail.fileId];
    if (!expected || files[file].length !== expected.byteLength) continue;
    const key = `${retail.fileId}:${file}`;
    if (!matched.has(key)) matched.set(key, sha256Hex(files[file]) === expected.sha256);
    if (matched.get(key)) verified.add(id);
  }
  // The item editor can append pickups. Check the shared routine independently
  // of its position, length of the entry table and the individual item IDs.
  if (caller === 1240 && files[caller]) {
    const routine = gen5ScriptEntries(files[caller])[400];
    if (routine !== undefined && sha256Hex(files[caller].subarray(routine, routine + 386)) ===
        "c2455eadb272f385b40d06a7878cb27ae90eb45efc0936751a99f3c07139f902") context.pickupRoutine = routine;
  }
  return context;
}

export function calledGlobal(call: Bw2ScriptCall | undefined, constants: ReadonlyMap<string, number>) {
  if (!call || call.helperOnly) return;
  if (call.name !== "rt_call_global" && call.name !== "rt_call_global_async") return macroGlobalId(bw2ScriptMacroByName(call.name));
  const value = call.args[0];
  return value?.kind === "number" ? value.value : value?.kind === "name" ? constants.get(value.name) : undefined;
}

function globalMacro(id: number) {
  return Object.values(BW2_SCRIPT_MACROS).find(value => macroGlobalId(value) === id);
}

/** A work's role is local to one call. Stop at a label, another write to
 * this slot, or any intervening code outside the argument setup. */
export function globalArgumentHint(source: {
  callAt(line: number): Bw2ScriptCall | undefined;
  workBindings: ReadonlyMap<string, number>;
  constantBindings: ReadonlyMap<string, number>;
}, verified: ReadonlySet<number>, line: number, word: string) {
  const first = source.callAt(line);
  if (first?.name !== "work_set" || first.helperOnly || first.result) return;
  const destination = first.args[0];
  if (destination?.kind !== "name" || destination.name !== word) return;
  const slot = source.workBindings.get(word);
  if (slot === undefined || slot < 0x8000 || slot > 0x8009) return;
  for (let next = line + 1; next <= line + 7; next++) {
    const call = source.callAt(next);
    if (!call || call.helperOnly || call.result || call.line !== next) return;
    if (call.name === "rt_call_global") {
      const id = calledGlobal(call, source.constantBindings);
      if (id === undefined || !verified.has(id)) return;
      const role = globalMacro(id)?.sequence.find(step => step.opcode === 0x2a && step.args[0] === slot)?.args[1];
      if (typeof role === "string") return `${word} · 0x${slot.toString(16)} · ${role} for ${globalNames.get(id)}`;
      return;
    }
    if (call.name !== "work_set" && call.name !== "rt_get_text_file") return;
    const arg = call.args[0];
    if (arg?.kind !== "name" || !source.workBindings.has(arg.name) || source.workBindings.get(arg.name) === slot) return;
  }
}

/** Shared slots read by the entry and reachable helpers. This deliberately
 * describes reads, not a guessed signature for an unfamiliar routine. */
export function globalDetails(project: ProjectState, context: ScriptGlobals, id: number) {
  const target = globalTarget(project, context, id);
  const known = context.verified.has(id);
  const name = known ? globalNames.get(id) : undefined;
  const macro = known ? globalMacro(id) : undefined;
  const reads = new Set<number>();
  if (target && !macro) {
    const bytes = project.narcs.scripts!.rawFiles[target.fileId];
    for (const at of gen5ScriptCommandOffsets(bytes, "BW2", { entryIndices: [target.entry - 1] })) {
      const op = readU16(bytes, at);
      // Stack pushes, comparisons and copies have unambiguous input operands.
      const offsets = op === 0x1a ? [2, 4] : op === 9 || op === 0x19 ? [2] : op === 0x29 || op === 0x2a ? [4] : [];
      for (const offset of offsets) {
        const slot = readU16(bytes, at + offset) - 0x8000;
        if (slot >= 0 && slot <= 6) reads.add(slot);
      }
    }
  }
  const parameters = macro?.sequence.flatMap(step =>
    [0x28, 0x2a].includes(step.opcode) && typeof step.args[0] === "number" && typeof step.args[1] === "string"
      ? [`0x${step.args[0].toString(16)} → ${step.args[1]}`] : []) ?? [];
  const title = [name ?? "Global script", id, target ? `File ${target.fileId} · Entry ${target.entry}` : "Unresolved target"].join(" · ");
  const description = [!known && target ? "Unverified global." : "", macro?.description, parameters.join(", "),
    reads.size ? "Reads shared slots " + [...reads].sort().join(", ") : ""].filter(Boolean).join(" ");
  return { target, title, description };
}

/** Direct calls in applied scripts only. Never scan arbitrary data for opcode bytes. */
export function globalCallers(project: ProjectState, id: number) {
  const hits: { fileId: number; offset: number }[] = [];
  project.narcs.scripts?.rawFiles.forEach((bytes, fileId) => {
    const overlayId = project.bw2ScriptEditor?.drafts[fileId]?.imported?.overlayId ?? WHITE2_SCRIPT_SUMMARIES.files[fileId]?.variants?.[0]?.overlay ?? undefined;
    for (const offset of gen5ScriptCommandOffsets(bytes, "BW2", { overlayId })) {
      const opcode = readU16(bytes, offset);
      if ((opcode === 27 || opcode === 28) && readU16(bytes, offset + 2) === id) hits.push({ fileId, offset });
    }
  });
  return hits;
}
