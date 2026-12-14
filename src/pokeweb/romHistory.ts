import { readAscii, readU16, readU32, writeU32 } from "../nds/binary";
import { NintendoDSRom } from "../nds/rom";
import { embedHistoryFile, HISTORY_PATH, SAVED_HEADER, refreshEditedHeader, stripRepackedHistory, unwrapHistoryFile, verifyHistoryTables } from "../nds/romHistoryFile";
import { applyRomDeltas, makeRomDelta, mergeRomDeltas, type RomDeltaStep } from "./romHistoryDelta";
import { recoveryData, recoverySize, recoverPreviousImage } from "./historyRecovery";
import { compareRevisionImages, packChanges, unpackChanges, validSummary, type RevisionChange, type RevisionSummary } from "./revisionChanges";

export const HISTORY_BUDGETS = [64, 128, 256] as const;
export type HistoryBudget = typeof HISTORY_BUDGETS[number];
export type Revision = {
  id: number;
  name: string;
  description?: string;
  summary?: RevisionSummary;
  changes?: Blob;
  time: number;
  pinned: boolean;
  hash: string;
  size: number;
  // From the next newer image to this one. The newest image is the ROM.
  delta?: Blob;
};
export type RomHistory = {
  enabled: boolean;
  budget: HistoryBudget;
  revisions: Revision[];
  // Browser only. The editor still applies its edits to the original input.
  // Keep the latest committed or exported ROM as a patch against that immutable source.
  headPatch?: Blob;
};
export const newRomHistory = (): RomHistory => ({ enabled: true, budget: 64, revisions: [] });

const MAGIC = "PWH2";
export const DESCRIPTION_LIMIT = 2000;
const PREFIX = 40;
const MIB = 1024 * 1024;
const MAX_METADATA = 8 * MIB;
const MAX_REVISIONS = 32768;
const encoder = new TextEncoder();

async function digest(bytes: Uint8Array): Promise<Uint8Array> {
  const view = bytes.buffer instanceof ArrayBuffer ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length) : new Uint8Array(bytes);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", view));
}
async function hash(bytes: Uint8Array): Promise<string> {
  return Array.from(await digest(bytes), n => n.toString(16).padStart(2, "0")).join("");
}

function storedBytes(r: Revision): number {
  return (r.delta?.size ?? 0) + (r.changes?.size ?? 0);
}

function revisionMetadata({ delta, changes, ...r }: Revision) {
  return { ...r, length: delta?.size ?? 0, reportLength: changes?.size ?? 0 };
}

function metadata(history: RomHistory): Uint8Array {
  return encoder.encode(JSON.stringify({
    budget: history.budget,
    revisions: history.revisions.map(revisionMetadata),
  }));
}

export function historySize(history: RomHistory): number {
  if (!history.revisions.length) return 0;
  return metadata(history).length + payloadSize(history.revisions);
}

function payloadSize(revisions: Revision[]): number {
  return PREFIX + SAVED_HEADER + recoverySize(revisions.at(-1)?.size ?? 0) + revisions.reduce((n, r) => n + storedBytes(r), 0);
}

function step(r: Revision): RomDeltaStep {
  if (!r.delta) throw new Error("Missing version history data.");
  return { delta: r.delta, size: r.size };
}

// Removing a revision between two retained versions must preserve the path
// back to every earlier pin. Never drop the head or its immediate rollback.
export async function fitHistory(history: RomHistory, limit = history.budget * MIB): Promise<RomHistory> {
  const revisions = history.revisions.slice();
  const result = { ...history, revisions };
  let metadataSize = metadata(result).length;
  let dataSize = payloadSize(revisions);
  let index = 0;
  while (dataSize + metadataSize > limit || revisions.length > MAX_REVISIONS || metadataSize > MAX_METADATA) {
    while (revisions[index]?.pinned) index++;
    if (index >= revisions.length - 2) throw new Error("Version history is full. Increase its budget, unpin older versions or export a release ROM.");
    const removed = revisions[index];
    metadataSize -= encoder.encode(JSON.stringify(revisionMetadata(removed))).length + 1; // including the comma
    dataSize -= storedBytes(removed);
    if (index > 0) {
      const older = revisions[index - 1];
      const previous = step(older);
      const delta = await mergeRomDeltas(revisions[index + 1].size, [step(removed), previous]);
      dataSize += delta.size - previous.delta.size;
      metadataSize += String(delta.size).length - String(previous.delta.size).length;
      revisions[index - 1] = { ...older, delta };
    }
    revisions.splice(index, 1);
  }
  return result;
}

async function verify(bytes: Uint8Array, r: Revision): Promise<void> {
  if (bytes.length !== r.size || await hash(bytes) !== r.hash) throw new Error(`Version ${r.id} failed its integrity check. Nothing was restored.`);
}

export async function readRevision(source: Uint8Array, history: RomHistory, id: number): Promise<Uint8Array> {
  const index = history.revisions.findIndex(r => r.id === id);
  if (index === -1) throw new Error("This version is unavailable.");
  const head = history.revisions.at(-1)!;
  const steps = history.revisions.slice(index, -1).reverse().map(step);
  if (history.headPatch) steps.unshift({ delta: history.headPatch, size: head.size });
  const bytes = await applyRomDeltas(source, steps);
  await verify(bytes, history.revisions[index]);
  if (readAscii(bytes, 12, 4) !== readAscii(source, 12, 4)) throw new Error("Version belongs to a different game.");
  return bytes;
}

async function record(bytes: Uint8Array, id: number, name: string): Promise<Revision> {
  return { id, name: name.trim().slice(0, 80), time: Date.now(), pinned: false, size: bytes.length, hash: await hash(bytes) };
}

function countSides(bytes: Uint8Array): number | undefined {
  const rom = new NintendoDSRom(bytes, { fileData: "view" });
  const id = rom.filenames.idOf("w2anim/pokeweb_index.bin");
  if (id === undefined) return 0;
  const index = rom.files[id];
  if (!index || index.length < 16 || readAscii(index, 0, 4) !== "PWNC" || readU16(index, 4) !== 3) return;
  const count = readU16(index, 6), start = readU32(index, 12) || 16;
  if (start + count * 5 > index.length) return;
  let total = 0;
  for (let i = 0; i < count; i++) {
    const flags = index[start + 5 * i + 2];
    total += ((flags >> 5) & 1) + ((flags >> 6) & 1);
  }
  return total;
}

export function animationLoss(before: Uint8Array, after: Uint8Array): string | undefined {
  const a = countSides(before), b = countSides(after);
  if (a !== undefined && b !== undefined && a > b)
    return `Animated Pokémon sides decreased from ${a} to ${b}. Continue?`;
}

export async function readVersionChanges(source: Uint8Array | undefined, history: RomHistory, id: number): Promise<RevisionChange[]> {
  const version = history.revisions.find(r => r.id === id);
  if (version?.changes && version.summary) return unpackChanges({ changes: version.changes, summary: version.summary });
  // PWH1 used consecutive IDs. Never compare a legacy revision across a pruned gap.
  if (!version || !source || !history.revisions.some(r => r.id === id - 1)) throw new Error("Version details unavailable.");
  const before = await readRevision(source, history, id - 1);
  const after = await readRevision(source, history, id);
  return compareRevisionImages(before, after);
}

export async function prepareRevision(source: Uint8Array, current: RomHistory, bytes: Uint8Array, origin: "editor" | "external" = "editor") {
  if (readAscii(source, 12, 4) !== readAscii(bytes, 12, 4)) throw new Error("Cannot mix games in version history.");
  const prior = current.revisions.at(-1);
  const previous = prior ? await readRevision(source, current, prior.id) : source;
  const base = prior ?? await record(source, 1, "Original ROM");
  const next = await record(bytes, base.id + 1, "");
  const entries = base.hash === next.hash ? [] : origin === "external"
    ? [{ domain: "file_system", subject: "External edits", text: "Imported changes to the ROM binary from outside Pokeweb." }]
    : await compareRevisionImages(previous, bytes);
  return { base, previous, next, entries, warning: origin === "external" ? undefined : animationLoss(previous, bytes) };
}

export async function stageRevision(source: Uint8Array, current: RomHistory, bytes: Uint8Array, name = "", restoring = false) {
  const draft = await prepareRevision(source, current, bytes);
  return finishRevision(source, current, bytes, draft, name, "", restoring);
}

// Stage only. Callers publish on local commit, successful download or restore.
// Never include the wrapper in a diff.
export async function finishRevision(source: Uint8Array, current: RomHistory, bytes: Uint8Array,
  draft: Awaited<ReturnType<typeof prepareRevision>>, name: string, description: string, restoring = false) {
  const { base, previous, entries } = draft;
  const next: Revision = { ...draft.next, name: name.trim().slice(0, 80),
    description: description.trim().slice(0, DESCRIPTION_LIMIT) || undefined, ...packChanges(base.id, entries) };
  const delta = makeRomDelta(bytes, previous);
  const history = await fitHistory({
    enabled: current.enabled, budget: current.budget,
    revisions: [...current.revisions.slice(0, -1), { ...base, delta }, next],
  });
  // Check the new rollback (and any recomposed pinned links) before publishing.
  await readRevision(bytes, history, base.id);
  for (const r of history.revisions.slice(0, -2)) {
    if (r.pinned && !current.revisions.includes(r)) await readRevision(bytes, history, r.id);
  }
  if (!restoring) {
    history.headPatch = makeRomDelta(source, bytes);
    await readRevision(source, history, next.id);
  }
  return { history, warning: restoring ? undefined : draft.warning };
}

export async function exportWithHistory(clean: Uint8Array, history: RomHistory): Promise<Uint8Array> {
  const head = history.revisions.at(-1);
  if (!head || historySize(history) > history.budget * MIB) throw new Error("Invalid version history size.");
  await verify(clean, head);
  const meta = metadata(history);
  const file = new Uint8Array(historySize(history));
  file.set(encoder.encode(MAGIC));
  writeU32(file, 4, meta.length);
  file.set(clean.subarray(0, SAVED_HEADER), PREFIX);
  file.set(meta, PREFIX + SAVED_HEADER);
  let pos = PREFIX + SAVED_HEADER + meta.length;
  for (const r of history.revisions) {
    for (const part of [r.delta, r.changes]) {
      if (!part) continue;
      file.set(new Uint8Array(await part.arrayBuffer()), pos);
      pos += part.size;
    }
  }
  file.set(recoveryData(clean), pos);
  file.set(await digest(file.subarray(PREFIX)), 8);
  return embedHistoryFile(clean, file);
}

function bad(): never { throw new Error("Damaged or unsupported ROM version history. Open an intact development ROM or a release copy."); }

export type ExternalEditResolver = (head: Revision, recovered?: Uint8Array) => Promise<Uint8Array | "fresh">;
export type ImportedHistory = { bytes: Uint8Array; history: RomHistory; external?: boolean };

export async function importHistory(rom: NintendoDSRom, resolveExternal?: ExternalEditResolver, activeHistory?: RomHistory): Promise<ImportedHistory | undefined> {
  const id = rom.filenames.idOf(HISTORY_PATH);
  if (id === undefined) return;
  const file = rom.files[id];
  if (!file || file.length < PREFIX + SAVED_HEADER || file.length > 256 * MIB) bad();
  const magic = readAscii(file, 0, 4);
  if (magic !== MAGIC && magic !== "PWH1") bad();
  const length = readU32(file, 4), start = PREFIX + SAVED_HEADER;
  if (!length || length > MAX_METADATA || start + length > file.length ||
      !(await digest(file.subarray(PREFIX))).every((v, i) => file[i + 8] === v)) bad();
  let meta;
  try { meta = JSON.parse(new TextDecoder().decode(file.subarray(start, start + length))); } catch { bad(); }
  if (!meta || !HISTORY_BUDGETS.includes(meta.budget) || file.length > meta.budget * MIB ||
      !Array.isArray(meta.revisions) || !meta.revisions.length || meta.revisions.length > MAX_REVISIONS) bad();
  const revisions: Revision[] = [];
  let at = start + length;
  for (const row of meta.revisions) {
    if (!row || !Number.isSafeInteger(row.id) || row.id <= (revisions.at(-1)?.id ?? 0) ||
        !Number.isInteger(row.size) || row.size < SAVED_HEADER || row.size > 0x7fffffff ||
        !Number.isSafeInteger(row.time) || row.time < 0 || row.time > 8640000000000000 ||
        typeof row.name !== "string" || row.name.length > 80 || typeof row.pinned !== "boolean" ||
        typeof row.hash !== "string" || !/^[a-f0-9]{64}$/.test(row.hash) ||
        !Number.isInteger(row.length) || row.length < 0 || at + row.length > file.length ||
        (row.length === 0) !== (revisions.length === meta.revisions.length - 1)) bad();
    const { id, name, time, pinned, hash, size } = row;
    const delta = row.length ? new Blob([new Uint8Array(file.subarray(at, at + row.length))]) : undefined;
    at += row.length;
    const revision: Revision = { id, name, time, pinned, hash, size, delta };
    if (magic === MAGIC) {
      const { description, summary, reportLength } = row;
      if (description !== undefined && (typeof description !== "string" || description.length > DESCRIPTION_LIMIT)) bad();
      if (!Number.isInteger(reportLength) || reportLength < 0 || at + reportLength > file.length ||
          (reportLength ? !validSummary(summary, id) : summary !== undefined)) bad();
      revision.description = description;
      if (reportLength) {
        revision.summary = summary;
        revision.changes = new Blob([new Uint8Array(file.subarray(at, at + reportLength))]);
        at += reportLength;
      }
    }
    revisions.push(revision);
  }
  const latest = revisions.at(-1)!;
  if (at + (magic === MAGIC ? recoverySize(latest.size) : 0) !== file.length) bad();
  const history: RomHistory = { enabled: true, budget: meta.budget, revisions };
  const header = file.subarray(PREFIX, start);
  if (readAscii(header, 12, 4) !== rom.idCode) bad();
  let edited: Uint8Array | undefined, candidate: Uint8Array | undefined;
  try {
    candidate = unwrapHistoryFile(rom.data, header, latest.size);
    verifyHistoryTables(rom, new NintendoDSRom(candidate, { fileData: "view" }));
    edited = candidate;
  } catch (error) {
    if (!resolveExternal) throw error;
  }
  const intact = candidate && await hash(candidate) === latest.hash;
  if (intact && edited) return { bytes: edited, history };
  if (!resolveExternal) throw new Error(`Version ${latest.id} failed its integrity check. Open the edited ROM through Import external edits.`);

  let recovered = intact ? candidate : undefined;
  if (!recovered && candidate && magic === MAGIC) {
    const repaired = recoverPreviousImage(candidate, file.subarray(at));
    if (repaired && await hash(repaired) === latest.hash) recovered = repaired;
  }
  const prior = await resolveExternal(latest, recovered);
  if (prior !== "fresh" && prior !== recovered) await verify(prior, latest);
  if (!edited) edited = stripRepackedHistory(rom);
  else refreshEditedHeader(edited);
  if (prior === "fresh") return { bytes: edited, history: { ...newRomHistory(), budget: history.budget }, external: true };
  if (activeHistory && activeHistory.revisions.at(-1)?.hash !== latest.hash)
    throw new Error("The edited file belongs to a different version.");
  return appendExternalRevision(prior, activeHistory ? { ...activeHistory, headPatch: undefined } : history, edited);
}

export async function appendExternalRevision(source: Uint8Array, history: RomHistory, bytes: Uint8Array): Promise<ImportedHistory> {
  const draft = await prepareRevision(source, history, bytes, "external");
  if (draft.base.hash === draft.next.hash) return { bytes, history: { ...history, headPatch: undefined } };
  const result = await finishRevision(source, history, bytes, draft, "External edits", "", true);
  return { bytes, history: result.history, external: true };
}
