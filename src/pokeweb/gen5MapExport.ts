import { readAscii } from "../nds/binary";
import { NARC } from "../nds/narc";
import type { NintendoDSRom } from "../nds/rom";
import type { Gen5BaseRom } from "./constants";
import { loadFieldMapLimits } from "./fieldMapConfig";
import { budgetZones, mapBudgets } from "./mapBudget";
import { optimizeMapChunk } from "./mapOptimization";
import { invalidWarpLinks } from "./warpLinks";

/** Inspect final NARC members, including unchanged files in reopened ROMs and
 * archives that have never been opened in the editor. Only replace changed maps. */
export function prepareGen5MapExport(game: Gen5BaseRom, rom: NintendoDSRom, replacements: Map<number, Uint8Array>,
  table: Uint8Array, warn?: (message: string) => void) {
  const file = (id: number) => replacements.get(id) ?? rom.files[id];
  function archive(path: string) {
    const id = rom.filenames.idOf(path);
    if (id === undefined || !file(id)?.length || readAscii(file(id), 0, 4) !== "NARC") return;
    return new NARC(file(id), { fileData: "view" });
  }
  const headers = archive("a/0/1/2")?.files[0];
  const zones = headers ? budgetZones(headers) : [];
  const events = archive(game === "BW2" ? "a/1/2/6" : "a/1/2/5");
  if (events && zones.length) {
    const issues = invalidWarpLinks(zones, events.files);
    if (issues.length) warn?.([`Invalid warp destinations (${issues.length})`, ...issues.slice(0, 12),
      ...(issues.length > 12 ? [`…and ${issues.length - 12} more.`] : [])].join("\n"));
  }
  const maps = archive("a/0/0/8");
  if (!maps) return;
  const id = rom.fileId("a/0/0/8");
  const limits = loadFieldMapLimits(game, table, file);
  const budgets = mapBudgets(zones, limits, archive("a/0/0/9")?.files ?? [], archive("a/0/1/0")?.files[0]);
  let changed = false;
  const errors: string[] = [];
  maps.files.forEach((bytes, map) => {
    const result = optimizeMapChunk(bytes);
    if (result !== bytes) {
      maps.files[map] = result;
      changed = true;
    }
    const budget = budgets.get(map);
    if (budget && result.length > budget.limit) {
      errors.push(`Map ${map} (zone ${budget.zone}) uses ${result.length} / ${budget.limit} bytes. Reduce it by ${result.length - budget.limit} bytes.`);
    }
  });
  if (errors.length) throw new Error(["Map containers exceed the game's memory limit.", ...errors].join("\n"));
  if (!limits.length && (changed || replacements.has(id))) warn?.("Could not verify map container limits for this ROM.");
  if (changed) replacements.set(id, maps.save());
}
