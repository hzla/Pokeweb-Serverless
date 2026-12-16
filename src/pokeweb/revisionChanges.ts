import { deflateSync, inflateSync } from "fflate";

export type RevisionChange = { domain: string; subject?: string; text: string };
export type RevisionSummary = {
  parentId: number;
  count: number;
  counts: Record<string, number>;
  rawLength: number;
};
export type RevisionReport = { summary: RevisionSummary; changes: Blob };

const MAX_RAW = 32 * 1024 * 1024;
const MAX_ROWS = 100000;

function invalid(): never {
  throw new Error("Unable to read this version's changelog.");
}

function validDomain(key: string): boolean {
  return /^[a-z][a-z0-9_]{0,63}$/u.test(key) && !Object.hasOwn(Object.prototype, key);
}

export function validSummary(value: RevisionSummary, id: number): boolean {
  if (!value || value.parentId !== id - 1 || id <= 1 || !Number.isInteger(value.rawLength) ||
      value.rawLength < 2 || value.rawLength > MAX_RAW || !Number.isInteger(value.count) ||
      value.count < 0 || value.count > MAX_ROWS || !value.counts || typeof value.counts !== "object" ||
      Array.isArray(value.counts)) return false;
  const entries = Object.entries(value.counts);
  return entries.every(([key, n]) => validDomain(key) && Number.isInteger(n) && n > 0) &&
    entries.reduce((sum, [, n]) => sum + n, 0) === value.count;
}

export function packChanges(parentId: number, entries: RevisionChange[]): RevisionReport {
  const encoder = new TextEncoder();
  let raw = entries.length > MAX_ROWS ? undefined : encoder.encode(JSON.stringify(entries));
  if (!raw || raw.length > MAX_RAW) {
    entries = [{ domain: "file_system", text: `The detailed report exceeded the display limit (${entries.length} changes).` }];
    raw = encoder.encode(JSON.stringify(entries));
  }
  const counts: Record<string, number> = {};
  for (const { domain } of entries) counts[domain] = (counts[domain] ?? 0) + 1;
  return {
    summary: { parentId, count: entries.length, counts, rawLength: raw.length },
    changes: new Blob([new Uint8Array(deflateSync(raw, { level: 6 }))]),
  };
}

// Only expand a report when the user requests it. Treat imported text as data,
// never as live editor actions (in particular, don't accept undo keys or HTML).
export async function unpackChanges(report: RevisionReport): Promise<RevisionChange[]> {
  const { summary, changes } = report;
  if (!validSummary(summary, summary.parentId + 1)) invalid();
  const raw = inflateSync(new Uint8Array(await changes.arrayBuffer()), { out: new Uint8Array(summary.rawLength) });
  if (raw.length !== summary.rawLength) invalid();
  const list = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  if (!Array.isArray(list) || list.length !== summary.count) invalid();
  const remaining = { ...summary.counts };
  return list.map(entry => {
    if (!entry || typeof entry.domain !== "string" || !Object.hasOwn(remaining, entry.domain) ||
        --remaining[entry.domain] < 0 || typeof entry.text !== "string" ||
        (entry.subject !== undefined && typeof entry.subject !== "string")) invalid();
    return { domain: entry.domain, subject: entry.subject, text: entry.text };
  });
}

export async function compareRevisionImages(before: Uint8Array, after: Uint8Array, origin: "editor" | "external" = "editor"): Promise<RevisionChange[]> {
  if (origin === "external") {
    const binary = { domain: "file_system", subject: "External edits", text: "Imported changes to the ROM binary from outside Pokeweb." };
    try {
      const { compareExternalResources } = await import("./romChanges");
      return [...compareExternalResources(before, after), binary];
    } catch {
      // The binary rollback must still work if ROM resources are unreadable.
      return [binary];
    }
  }
  try {
    const { compareRomChanges } = await import("./romChanges");
    return compareRomChanges(before, after);
  } catch {
    return [{ domain: "file_system", text: "ROM changed. Detailed comparison unavailable." }];
  }
}
