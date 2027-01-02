import { readU16, readU32, writeU16, writeU32 } from "../nds/binary";
import { recordGenericChange } from "./actionChangelog";
import { gen5ScriptEntries } from "./gen5ScriptCommands";
import { groupByteLength } from "./overworldModel";
import { decodeRecord, markDirty, type ProjectState } from "./projectStore";
import { FIRST_WORK, EVENT_LAYOUTS } from "./save/eventWork";
import { resolveScriptId } from "./scriptIdModel";

export type LevelScript = { type: 1; work: number; value: number; entry: number } | { type: 2 | 3 | 4; entry: number };

type TableLayout = { emptyAt?: number; padding?: number };

// One type 1 header points past the header terminator to all the work tests.
// Keep its position relative to the other headers, including repeated types.
export function readLevelScripts(bytes: Uint8Array): { rows: LevelScript[]; layout: TableLayout } {
  if (!bytes.length) return { rows: [], layout: {} };
  let emptyAt: number | undefined;
  const rows: LevelScript[] = [];
  let cursor = 0, conditions = -1, insertAt = 0;
  function word(offset: number) {
    if (offset + 2 > bytes.length) throw Error("Truncated level script table.");
    return readU16(bytes, offset);
  }
  while (word(cursor)) {
    const type = word(cursor);
    if (cursor + 6 > bytes.length) throw Error("Incomplete level script.");
    const arg = readU32(bytes, cursor + 2);
    cursor += 6;
    if (type === 1 && conditions < 0) {
      conditions = cursor + arg;
      insertAt = rows.length;
    } else if (type === 2 || type === 3 || type === 4) {
      rows.push({ type, entry: arg });
    } else throw Error("Unsupported level script type or extra conditional table.");
  }
  cursor += 2;
  if (conditions >= 0) {
    if (conditions !== cursor) throw Error("Unexpected level script condition offset.");
    const tests: LevelScript[] = [];
    while (word(cursor)) {
      tests.push({ type: 1, work: word(cursor), value: word(cursor + 2), entry: word(cursor + 4) });
      cursor += 6;
    }
    // A few vanilla maps reserve a conditional header with no tests.
    if (!tests.length) emptyAt = insertAt;
    rows.splice(insertAt, 0, ...tests);
    cursor += 2;
  }
  if (bytes.subarray(cursor).some(Boolean)) throw Error("Unrecognized data after the level scripts.");
  return { rows, layout: { emptyAt, padding: Math.max(0, bytes.length - Math.ceil(cursor / 4) * 4) } };
}

export function encodeLevelScripts(rows: LevelScript[], bw2: boolean, { emptyAt, padding = 0 }: TableLayout = {}): Uint8Array {
  const tests = rows.filter(row => row.type === 1);
  const firstTest = rows.findIndex(row => row.type === 1);
  const headers: (LevelScript | undefined)[] = rows.filter((row, i) => row.type !== 1 || i === firstTest);
  if (!tests.length && emptyAt !== undefined) headers.splice(emptyAt, 0, undefined);
  const start = 6 * headers.length + 2;
  const size = start + (tests.length || emptyAt !== undefined ? 6 * tests.length + 2 : 0);
  const bytes = new Uint8Array(Math.ceil(size / 4) * 4 + padding);
  const lastWork = FIRST_WORK + EVENT_LAYOUTS[bw2 ? "BW2" : "BW1"].works - 1;
  const seen = new Set<string>();
  const word = (n: number) => Number.isInteger(n) && n >= 0 && n <= 0xffff;
  for (const row of rows) {
    if (!word(row.entry) || !row.entry) throw Error("Enter a script ID starting at 1.");
    if (row.type === 1) {
      if (!Number.isInteger(row.work) || row.work < FIRST_WORK || row.work > lastWork)
        throw Error("Use a saved work from 0x4000 to 0x" + lastWork.toString(16).toUpperCase() + ".");
      if (!word(row.value)) throw Error("Fire when must be between 0 and 65535.");
      const key = row.work + "=" + row.value;
      if (seen.has(key)) throw Error("Another level script already checks this work for that value.");
      seen.add(key);
    } else if (![2, 3, 4].includes(row.type)) throw Error("Unknown level script type.");
  }
  headers.forEach((row, i) => {
    writeU16(bytes, i * 6, row?.type ?? 1);
    writeU32(bytes, i * 6 + 2, !row || row.type === 1 ? start - (i + 1) * 6 : row.entry);
  });
  tests.forEach((row, i) => {
    writeU16(bytes, start + i * 6, row.work);
    writeU16(bytes, start + i * 6 + 2, row.value);
    writeU16(bytes, start + i * 6 + 4, row.entry);
  });
  return bytes;
}

export function mapLevelScripts(project: ProjectState, headerRowId: number) {
  const headers = project.headers?.rows, header = headers?.[headerRowId];
  const { scripts, overworlds } = project.narcs;
  if (!header || !headers || !scripts || !overworlds || !["BW", "BW2"].includes(project.session.baseRom))
    throw Error("Load headers, scripts and overworlds for a Gen 5 map.");
  const file = Number(header.script_id), level = Number(header.level_script_id);
  const ow = Number(header.overworlds_id ?? header.map_id);
  const events = overworlds.rawFiles[ow], table = scripts.rawFiles[level];
  if (!table || level === 0xffff) throw Error("Assign a level script file in Headers first.");
  if (!events || events.length < 8) throw Error("Missing overworld data.");
  // The raw file may predate pending NPC/warp edits. Only replace its tail.
  const start = (["furniture", "npc", "warp", "trigger"] as const).reduce((offset, kind, i) => offset + events[4+i] * groupByteLength(kind), 8);
  if (start > events.length) throw Error("Truncated overworld data.");
  const { rows, layout } = readLevelScripts(table);
  const footer = readLevelScripts(events.subarray(start));
  const all = Object.values(headers);
  const shared = all.find(h => h !== header && (Number(h.overworlds_id ?? h.map_id) === ow || Number(h.level_script_id) === level));
  const draft = project.bw2ScriptEditor?.drafts[level];
  const readOnly = all.some(h => Number(h.script_id) === level) ? "This level script file is also a map’s main script file."
    : shared ? "Zone " + shared.index + " shares this overworld or level script file. Separate them in Headers before editing."
    : JSON.stringify(footer.rows) !== JSON.stringify(rows) ? "The overworld and level script file disagree. Editing is disabled to preserve both copies."
    : draft && draft.source !== draft.appliedSource ? "Resolve the pending script draft for this file before editing." : "";
  return { file, level, ow, rows, layout, readOnly, start, events, scripts, overworlds };
}

export function saveMapLevelScripts(project: ProjectState, headerRowId: number, rows: LevelScript[]) {
  const { file, level, ow, layout, readOnly, start, events, scripts, overworlds, rows: before } = mapLevelScripts(project, headerRowId);
  if (readOnly) throw Error(readOnly);
  const table = encodeLevelScripts(rows, project.session.baseRom === "BW2", layout);
  for (const row of rows) {
    if (before.some(old => old.entry === row.entry)) continue;
    const target = resolveScriptId(project, row.entry, file);
    const bytes = target && scripts.rawFiles[target.fileId];
    if (!target || !bytes || target.entry > gen5ScriptEntries(bytes).length)
      throw Error(`Script ID ${row.entry} is unavailable. Apply the target entry in the Script Editor first.`);
  }
  const record = decodeRecord(project, "overworlds", ow);
  if (!record.raw || Number(record.raw.footer_length) !== events.length - start)
    throw Error("Overworld data changed. Reopen the map before editing level scripts.");
  const updated = new Uint8Array(start + table.length);
  updated.set(events.subarray(0, start));
  updated.set(table, start);
  overworlds.rawFiles[ow] = updated;
  record.bytes = updated;
  record.raw.footer_length = table.length;
  scripts.rawFiles[level] = table;
  scripts.records.delete(level);
  if (project.bw2ScriptEditor) delete project.bw2ScriptEditor.drafts[level];
  markDirty(project, "scripts", level);
  markDirty(project, "overworlds", ow);
  recordGenericChange(project, "overworlds", `Updated level script file ${level} (${rows.length} rules).`, "Overworld " + ow,
    { key: "level-scripts:" + level });
}
