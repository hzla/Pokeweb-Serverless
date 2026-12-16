import { equalBytes } from "../nds/binary";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { bw2CommandByOpcode } from "./bw2ScriptCompiler/commands";
import { compileBw2Script } from "./bw2ScriptCompiler/compiler";
import { decompileBw2Script } from "./bw2ScriptCompiler/decompiler";
import { bw2ScriptOverlayLookup } from "./bw2ScriptOverlayContext";
import { readOptionalNativeData } from "./nativeRomData";
import type { RevisionChange } from "./revisionChanges";

// Bound optional decoding on bulk rebuilds. Every changed member still gets a row.
const MAX_SCRIPT_BYTES = 64 * 1024;
const MAX_DECODE_BYTES = 512 * 1024;
const MAX_DETAILS = 32;

function decode(bytes: Uint8Array, overlayId?: number) {
  const decoded = decompileBw2Script(bytes, { overlayId, recoverMacros: false });
  if (!decoded.editable) return;
  const compiled = compileBw2Script(decoded.source);
  const entries = new Map<number, number[]>();
  for (const { entry, offset } of compiled.entries) {
    const slots = entries.get(offset) ?? [];
    slots.push(entry);
    entries.set(offset, slots);
  }
  const helpers = new Set(compiled.helpers.map(h => h.offset));
  const blocks = new Map<string, string[]>();
  let cursor = 0;
  for (const { offset, endOffset } of compiled.codeBlocks ?? []) {
    const slots = entries.get(offset);
    // Public IDs survive relocation. A private helper has no stored name, so
    // only compare it at a matching address. Skip detached or unlabeled data.
    const label = slots ? `${slots.length === 1 ? "entry" : "entries"} ${slots.join(", ")}`
      : helpers.has(offset) ? `helper at 0x${offset.toString(16)}` : undefined;
    if (!label) continue;
    const commands: string[] = [];
    while (cursor < compiled.instructions.length && compiled.instructions[cursor].offset < endOffset) {
      const i = compiled.instructions[cursor++];
      if (i.offset < offset) continue;
      const command = bw2CommandByOpcode(i.opcode, i.dispatchId ?? overlayId);
      if (!command) return;
      // Relative displacements shift when CTRMap inserts code or moves data.
      // Do not describe pointer movement as an edit to a command argument.
      const args = i.operands.map((value, n) => command.definition.relative?.[n] ?? value);
      commands.push(`${command.name}(${args.join(", ")})`);
    }
    blocks.set(label, commands);
  }
  return { count: compiled.entries.length, blocks };
}

// Trim the common ends, then align edits within this one routine. A command
// inserted near the beginning must not mark every subsequent line as changed.
function commandChanges(a: string[], b: string[]): string[] {
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const m = endA - start, n = endB - start;
  if (!m && !n) return [];
  if (Math.abs(m - n) > MAX_DETAILS || m * n > 65536) return ["changed"];
  const cost = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m; i >= 0; i--) {
    for (let j = n; j >= 0; j--) {
      cost[i][j] = i === m ? n - j : j === n ? m - i
        : a[start + i] === b[start + j] ? cost[i + 1][j + 1]
        : 1 + Math.min(cost[i + 1][j], cost[i][j + 1], cost[i + 1][j + 1]);
    }
  }
  if (cost[0][0] > MAX_DETAILS) return ["changed"];
  const changes: string[] = [];
  for (let i = 0, j = 0; i < m || j < n;) {
    const before = a[start + i], after = b[start + j];
    if (i < m && j < n && before === after) { i++; j++; continue; }
    if (j < n && cost[i][j] === 1 + cost[i][j + 1]) {
      changes.push(`command ${start + j + 1} added ${after}`);
      j++;
    } else if (i < m && cost[i][j] === 1 + cost[i + 1][j]) {
      changes.push(`command ${start + i + 1} removed ${before}`);
      i++;
    } else {
      changes.push(`command ${start + j + 1} changed from ${before} to ${after}`);
      i++; j++;
    }
  }
  return changes;
}

function describeCommands(a: Uint8Array, b: Uint8Array, overlayId?: number): string[] {
  const left = decode(a, overlayId);
  if (!left) return [];
  const right = decode(b, overlayId);
  if (!right) return [];
  if (left.count !== right.count) return [`entry count changed from ${left.count} to ${right.count}`];
  const details: string[] = [];
  for (const [label, old] of left.blocks) {
    const next = right.blocks.get(label);
    if (!next) continue;
    for (const change of commandChanges(old, next)) {
      details.push(change === "changed" ? `${label} changed` : `${label}, ${change}`);
      if (details.length > MAX_DETAILS) return [];
    }
  }
  return details;
}

export function compareScriptArchives(oldRom: NintendoDSRom, newRom: NintendoDSRom, path: string, bw2: boolean): RevisionChange[] {
  const files = (rom: NintendoDSRom) => {
    const id = rom.filenames.idOf(path);
    return id === undefined ? [] : new NARC(rom.files[id], { fileData: "view" }).files;
  };
  const left = files(oldRom), right = files(newRom);
  const rows: RevisionChange[] = [];
  let budget = MAX_DECODE_BYTES;
  let contexts: ReturnType<typeof bw2ScriptOverlayLookup>[] | undefined;
  for (let id = 0; id < Math.max(left.length, right.length); id++) {
    const a = left[id], b = right[id];
    if (a && b && equalBytes(a, b)) continue;
    const subject = `Script file ${id}`;
    const add = (text: string) => rows.push({ domain: "scripts", subject, text: `${subject}${text}.` });
    if (!a || !b) { add(a ? " removed" : " added"); continue; }
    let details: string[] | undefined;
    if (bw2 && Math.max(a.length, b.length) <= MAX_SCRIPT_BYTES && a.length + b.length <= budget) {
      budget -= a.length + b.length;
      contexts ??= [oldRom, newRom].map(rom => readOptionalNativeData(() => bw2ScriptOverlayLookup(rom)));
      const [from, to] = contexts.map(lookup => lookup?.(id));
      if (from?.kind !== "ambiguous" && to?.kind !== "ambiguous" && from?.overlayId === to?.overlayId) {
        details = readOptionalNativeData(() => describeCommands(a, b, from?.overlayId));
      }
    }
    if (details?.length) for (const change of details) add(`, ${change}`);
    else add(" changed");
  }
  return rows;
}
