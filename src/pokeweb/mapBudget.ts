import { readU16 } from "../nds/binary";
import { parseMapMatrix, resolveMapMatrixZoneId } from "./map3dModel";
import { MAP_HEADER_SIZE } from "./mapHeaderLayout";
import { replacementRules } from "./seasonalMatrixModel";

export type MapBudget = { zone: number; limit: number };
export type BudgetZone = { zone: number; resource: number; matrix: number; parent: number; events: number };

export function budgetZones(headers: Uint8Array): BudgetZone[] {
  const zones: BudgetZone[] = [];
  for (let at = 0; at + MAP_HEADER_SIZE <= headers.length; at += MAP_HEADER_SIZE) {
    if (headers[at] === 255 && headers.subarray(at, at + MAP_HEADER_SIZE).every(x => x === 255)) continue;
    zones.push({ zone: at / MAP_HEADER_SIZE, resource: headers[at], matrix: readU16(headers, at + 4),
      parent: readU16(headers, at + 24), events: readU16(headers, at + 22) });
  }
  return zones;
}

/** Each container must fit every zone that actually loads it, including seasonal variants. */
export function mapBudgets(zones: BudgetZone[], limits: number[], matrices: Uint8Array[], seasons?: Uint8Array) {
  const budgets = new Map<number, MapBudget>();
  if (!limits.length) return budgets;
  const layouts = new Map<number, ReturnType<typeof parseMapMatrix>[]>();
  let rules: ReturnType<typeof replacementRules> = [];
  try { if (seasons?.length) rules = replacementRules(seasons); } catch { /* Still check base maps. */ }
  for (const { zone, resource, matrix, parent } of zones) {
    const limit = limits[resource];
    if (!limit || !matrices[matrix]?.length) continue;
    let variants = layouts.get(matrix);
    if (!variants) {
      variants = [];
      layouts.set(matrix, variants);
      for (let slot = 0; slot < 4; slot++) {
        try {
          let id = matrix, layout = parseMapMatrix(matrices[id]);
          for (const rule of rules) {
            const target = rule.values[slot];
            if (rule.condition || rule.matrixId !== id || target === rule.values[0]) continue;
            if (rule.patchType === 1) layout = parseMapMatrix(matrices[id = target]);
            else if (rule.patchType === 0) layout.chunkIds = layout.chunkIds.map(map => map === rule.values[0] ? target : map);
          }
          variants.push(layout);
        } catch { /* Skip unreadable matrices without dropping other zones. */ }
      }
    }
    for (const layout of variants) {
      const selected = resolveMapMatrixZoneId(layout, zone, parent);
      layout.chunkIds.forEach((id, i) => {
        if (id < 0 || (layout.hasZones && layout.zoneIds[i] !== selected)) return;
        if (limit < (budgets.get(id)?.limit ?? Infinity)) budgets.set(id, { zone, limit });
      });
    }
  }
  return budgets;
}
