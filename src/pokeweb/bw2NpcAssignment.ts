import { decodeRecord, type ProjectState } from "./projectStore";
import type { CompiledBw2Script } from "./bw2ScriptCompiler/types";
import { overworldZoneScriptFile } from "./scriptIdModel";

export type NpcSelection = { events: number; index: number; header?: number };
export type NpcAssignment = NpcSelection & {
  actor: number; sprite: number; previous: number; bank: number;
  entry: number; name: string; copy: boolean;
};

export function npcContext(project: ProjectState, selected: NpcSelection) {
  const { events, index, header } = selected;
  const raw = decodeRecord(project, "overworlds", events).raw!;
  const file = overworldZoneScriptFile(project, events, header);
  const rows = Object.values(project.headers?.rows ?? {}).filter(r => Number(r.overworlds_id ?? r.map_id) === events);
  const key = `npc_${index}_`;
  if (!Number.isSafeInteger(index) || index < 0 || index >= Number(raw.npc_count) || raw[key + "script_id"] === undefined) throw Error("Select an existing NPC.");
  if (file === undefined) throw Error("No local script file is assigned to this map.");
  const row = header === undefined ? rows[0] : project.headers?.rows[header];
  if (!row || !rows.includes(row)) throw Error("The selected map no longer uses this event file.");
  return { file, rows, raw, bank: Number(row.text_bank_id), actor: Number(raw[key + "overworld_id"]),
    sprite: Number(raw[key + "overworld_sprite"]), previous: Number(raw[key + "script_id"]) };
}

export function eventUsers(project: ProjectState, file: number, entry: number, selected: NpcSelection) {
  const users: string[] = [];
  const seen = new Set<number>();
  for (const row of Object.values(project.headers?.rows ?? {})) {
    const id = Number(row.overworlds_id ?? row.map_id);
    if (Number(row.script_id) !== file || seen.has(id) || !project.narcs.overworlds?.rawFiles[id]) continue;
    seen.add(id);
    const raw = decodeRecord(project, "overworlds", id).raw!;
    for (const [key, value] of Object.entries(raw)) {
      const match = /^(npc|furniture|trigger)_(\d+)_(?:script_id|entity_id)$/.exec(key);
      if (!match || Number(value) !== entry || (match[1] === "npc" && id === selected.events && Number(match[2]) === selected.index)) continue;
      users.push(`${id === selected.events ? "" : row.location_name + " · "}${match[1] === "npc" ? "NPC" : match[1]} ${match[2]}`);
    }
  }
  return users;
}

/** Check the live map again at Apply, including after a draft has been restored. */
export function checkNpcAssignment(project: ProjectState, file: number, pending: NpcAssignment, compiled: CompiledBw2Script) {
  const current = npcContext(project, pending);
  if (current.rows.length !== 1) throw Error("Multiple headers use this event file. A change would affect every copy of this NPC.");
  if (current.file !== file || current.actor !== pending.actor || current.previous !== pending.previous ||
      current.sprite !== pending.sprite || current.bank !== pending.bank) throw Error("The NPC or map assignment changed. Discard this draft and select the NPC again.");
  if (eventUsers(project, file, pending.entry, pending).length)
    throw Error("Another event already points to the new entry number. Check its script ID first.");
  if (pending.entry >= 2000 || compiled.entries.length !== pending.entry || compiled.entries[pending.entry - 1]?.name !== pending.name ||
      compiled.entryChanges?.oldCount !== pending.entry - 1 || compiled.entryChanges.mapping.some((id, i) => id !== i + 1))
    throw Error("Keep the pending NPC entry and existing entry numbers until you apply this interaction.");
}
