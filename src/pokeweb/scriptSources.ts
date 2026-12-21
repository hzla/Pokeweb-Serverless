import { deflateSync, inflateSync } from "fflate";
import { equalBytes, readU32, writeU32 } from "../nds/binary";
import type { ProjectState } from "./projectStore";

// One compressed UTF-8 source per applied BW2 member. Treat both the record
// and its buffers as immutable so browser snapshots can share unchanged files.
export type ScriptSources = Readonly<Record<number, Uint8Array>>;
const MAX_SOURCE = 1_000_000;

export function packScriptSource(source: string): Uint8Array {
  if (source.length > MAX_SOURCE) throw new Error("Source exceeds the one-million-character limit.");
  const raw = new TextEncoder().encode(source);
  const compressed = deflateSync(raw, { level: 6 });
  const packed = new Uint8Array(4 + compressed.length);
  writeU32(packed, 0, raw.length);
  packed.set(compressed, 4);
  return packed;
}

export function validPackedSource(packed: Uint8Array): boolean {
  return packed.length > 4 && packed.length <= 4 * MAX_SOURCE && readU32(packed, 0) <= MAX_SOURCE * 3;
}

// Imported metadata is untrusted. Expand only the requested member with a
// fixed output bound and a spare byte to detect a longer than declared result.
export function unpackScriptSource(packed: Uint8Array): string {
  if (!validPackedSource(packed)) throw new Error("Invalid script source size.");
  const length = readU32(packed, 0);
  const raw = inflateSync(packed.subarray(4), { out: new Uint8Array(length + 1) });
  if (raw.length !== length) throw new Error("Invalid script source length.");
  const source = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  if (source.length > MAX_SOURCE) throw new Error("Invalid script source.");
  return source;
}

export function projectScriptSources(project: ProjectState): ScriptSources | undefined {
  return project.scriptSources ?? project.romHistory?.revisions.at(-1)?.scriptSources;
}

export function storeScriptSource(project: ProjectState, fileId: number, packed: Uint8Array): void {
  const previous = projectScriptSources(project);
  if (previous?.[fileId] && equalBytes(previous[fileId], packed)) return;
  project.scriptSources = { ...previous, [fileId]: packed };
}

// Older browser projects already kept the last applied source alongside a
// potentially unfinished draft. Never promote the draft or an untouched import.
export function migrateAppliedScripts(project: ProjectState): void {
  const previous = projectScriptSources(project);
  const additions: Record<number, Uint8Array> = {};
  for (const [file, draft] of Object.entries(project.bw2ScriptEditor?.drafts ?? {})) {
    if (!previous?.[Number(file)] && draft.appliedSource && draft.appliedSource !== draft.imported?.baselineSource)
      additions[Number(file)] = packScriptSource(draft.appliedSource);
  }
  if (Object.keys(additions).length) project.scriptSources = { ...previous, ...additions };
}
