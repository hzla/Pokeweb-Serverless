import type { Map3dChunk } from "../pokeweb/map3dModel";
import { mapContainerStats } from "../pokeweb/mapOptimization";
import { escapeHtml } from "./dom";

const bytes = (size: number) => size.toLocaleString("en-US");
type Stats = ReturnType<typeof mapContainerStats>;
const usage = ({ size, budget }: Stats) => budget ? size / budget.limit : 0;
function capacity(row: Stats) {
  const { budget, size } = row;
  if (!budget) return `${bytes(size)} B · limit unknown`;
  const free = budget.limit - size;
  return `${bytes(size)} / ${bytes(budget.limit)} B · ${bytes(Math.abs(free))} B ${free < 0 ? "over" : "free"}`;
}

export function renderMapBudget(chunks: Pick<Map3dChunk, "chunkId" | "budget">[], files: Uint8Array[] | undefined, summary: string) {
  const maps = new Map<number, Stats>();
  for (const { chunkId, budget } of chunks) {
    const file = files?.[chunkId];
    if (file?.length && !maps.has(chunkId)) maps.set(chunkId, mapContainerStats(chunkId, file, budget));
  }
  const rows = [...maps.values()].sort((a, b) => usage(b) - usage(a) || b.size - a.size);
  if (!rows.length) return "";
  const worst = rows[0];
  const state = (row: Stats) => usage(row) > 1 ? "-over" : usage(row) >= 0.9 ? "-near" : "";
  return `<details class="mx-pop -up mx-budget">
    <summary class="btn sm -ghost ${state(worst)}" title="Map container sizes at export">Map ${worst.id} · ${capacity(worst)}</summary>
    <div class="mx-pop-body">
      <div class="mx-group-title">Map containers at export</div>
      ${rows.map(row => `<div>
        <strong class="${state(row)}">Map ${row.id} · ${capacity(row)}</strong>
        ${row.budget ? `<meter aria-label="Map ${row.id} size in bytes" min="0" max="${row.budget.limit}" value="${Math.min(row.size, row.budget.limit)}"></meter>` : ""}
        <div>${row.budget ? `Zone ${row.budget.zone} · ` : ""}${bytes(row.polygons)} / 2,048 polygons · ${bytes(row.vertices)} / 6,144 vertices</div>
        ${row.original > row.size ? `<div>Before optimization · ${bytes(row.original)} B</div>` : ""}
      </div>`).join("")}
      <div>${escapeHtml(summary)}</div>
    </div>
  </details>`;
}
