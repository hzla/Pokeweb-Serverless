import { equalBytes } from "../nds/binary";
import { getSemanticEntityField, groupByteLength, NPC_FIELDS, type OverworldEntityKind } from "./overworldModel";
import { parseOverworlds, type RawRecord } from "./projectStore";

const groups = ["furniture", "npc", "warp", "trigger"] as const;
const names = { furniture: "furniture", npc: "NPC", warp: "warp", trigger: "trigger" };
const labels: Record<string, string> = {
  overworld_id: "object ID", overworld_sprite: "sprite", script_id: "script", overworld_flag: "event flag",
  movement_permissions: "movement", movement_permissions_2: "event type", direction: "facing", sight: "sight range",
  unknown_1: "parameter 1", unknown_2: "parameter 2", unknown_3: "position type", unknown_4: "position type high",
  unknown_5: "height low", horizontal_leash: "move limit X", vertical_leash: "move limit Y",
  x_cord: "X", y_cord: "Y", z_cord: "Z", gridX: "grid X", gridZ: "grid Z", worldY: "world Y",
  targetZone: "destination zone", targetWarpId: "destination warp", contactDirection: "contact direction",
  transitionType: "transition type", isRail: "rail placement", railLineNo: "rail line",
  railFrontPos: "rail front position", railSidePos: "rail side position", railUnused: "unused rail value",
};

function fields(raw: RawRecord, kind: OverworldEntityKind, index: number) {
  // Compare native coordinates, independent of the editor's matrix viewport.
  const value = (field: string) => getSemanticEntityField(raw, kind, index, field, { translateX: 0, translateY: 0 });
  const rail = kind !== "npc" && value("isRail") !== 0;
  const position = rail ? ["railLineNo", "railFrontPos", "railSidePos"] : ["gridX", "gridZ"];
  const keys = kind === "npc" ? NPC_FIELDS
    : kind === "furniture" ? ["script", "condition", "interactibility", "isRail", ...position, ...(rail ? ["railUnused"] : []), "altitude"]
    : kind === "warp" ? ["targetZone", "targetWarpId", "contactDirection", "transitionType", "isRail", ...position,
        ...(!rail ? ["worldY"] : []), "width", "height", "unknown"]
    : ["script", "variable", "value", "type", "isRail", ...position, ...(!rail ? ["worldY"] : []), "width", "height", "unknown"];
  return Object.fromEntries(keys.map(key => [key, value(key)])) as Record<string, number>;
}

function events(bytes: Uint8Array) {
  if (bytes.length < 8) throw new Error("Missing event table.");
  const end = groups.reduce((n, kind, i) => n + bytes[4 + i] * groupByteLength(kind), 8);
  if (end > bytes.length) throw new Error("Truncated event table.");
  const raw = parseOverworlds(bytes);
  const group = (kind: OverworldEntityKind) =>
    Array.from({ length: raw[`${kind}_count`] }, (_, i) => fields(raw, kind, i));
  return { group, footer: bytes.subarray(end) };
}

export function describeOverworld(a: Uint8Array, b: Uint8Array): string[] {
  const left = events(a), right = events(b), changes: string[] = [];
  for (const kind of groups) {
    const old = left.group(kind), next = right.group(kind);
    const unique = (rows: typeof old) => new Set(rows.map(r => r.overworld_id)).size === rows.length;
    const byId = kind === "npc" && unique(old) && unique(next);
    const index = (rows: typeof old) => new Map(rows.map((row, i) => [byId ? row.overworld_id : i, row]));
    const from = index(old), to = index(next);
    const name = names[kind] + (kind === "npc" && !byId ? " slot" : "");
    // Warps, furniture and triggers have positional IDs. An insertion can
    // renumber the whole list, so avoid pairing unrelated records.
    if (!byId && old.length !== next.length) {
      changes.push(`${name} count changed from ${old.length} to ${next.length}`);
      continue;
    }
    for (const id of new Set([...from.keys(), ...to.keys()])) {
      const before = from.get(id), after = to.get(id);
      if (!before || !after) {
        const row = (after ?? before)!;
        changes.push(`${name} ${id} ${after ? "added" : "removed"} (sprite ${row.overworld_sprite}, script ${row.script_id})`);
        continue;
      }
      for (const [key, value] of Object.entries(before)) {
        if (after[key] !== undefined && value !== after[key])
          changes.push(`${name} ${id} ${labels[key] ?? key} changed from ${value} to ${after[key]}`);
      }
    }
    if (byId && old.length === next.length && old.every(row => to.has(row.overworld_id)) &&
        old.some((row, index) => row.overworld_id !== next[index].overworld_id)) changes.push("NPC order changed");
  }
  if (!equalBytes(left.footer, right.footer)) changes.push("event footer changed");
  return changes;
}
