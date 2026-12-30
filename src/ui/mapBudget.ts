import { narcFileName } from "../pokeweb/fileSystemModel";
import type { NarcStore } from "../pokeweb/projectStore";
import { MAP_CHUNKS_PATH, type Map3dChunk } from "../pokeweb/map3dModel";
import { mapContainerStats } from "../pokeweb/mapOptimization";
import { escapeHtml } from "./dom";

export function mapFilePath(id: number, store?: Pick<NarcStore, "filenames">) {
  return `${MAP_CHUNKS_PATH}/${narcFileName(store ?? {}, id, MAP_CHUNKS_PATH)}`;
}

const bytes = (size: number) => size.toLocaleString("en-US");
type Stats = ReturnType<typeof mapContainerStats>;
const POLYGONS = 2048, VERTICES = 6144;
const usage = ({ size, budget }: Stats) => budget ? size / budget.limit : 0;
const state = (fraction: number) => fraction > 1 ? "-over" : fraction >= 0.9 ? "-near" : "";
function geometry(row: Stats, limits = false) {
  const metric = (value: number, limit: number, label: string, singular: string) =>
    `<span class="${state(value / limit)}">${bytes(value)}${limits ? " / " + bytes(limit) : ""} ${value === 1 ? singular : label}</span>`;
  return `${metric(row.polygons, POLYGONS, "polygons", "polygon")} · ${metric(row.vertices, VERTICES, "vertices", "vertex")}`;
}
function capacity(row: Stats) {
  const { budget, size } = row;
  if (!budget) return `${bytes(size)} B · limit unknown`;
  const free = budget.limit - size;
  return `${bytes(size)} / ${bytes(budget.limit)} B · ${bytes(Math.abs(free))} B ${free < 0 ? "over" : "free"}`;
}

export function renderMapBudget(chunks: Pick<Map3dChunk, "chunkId" | "budget">[], files: Uint8Array[] | undefined, summary: string, store?: Pick<NarcStore, "filenames">, selectedId?: number) {
  const maps = new Map<number, Stats>();
  for (const { chunkId, budget } of chunks) {
    const file = files?.[chunkId];
    if (file?.length && !maps.has(chunkId)) maps.set(chunkId, mapContainerStats(chunkId, file, budget));
  }
  const rows = [...maps.values()].sort((a, b) => usage(b) - usage(a) || b.size - a.size);
  if (!rows.length) return "";
  const selected = rows.find(row => row.id === selectedId) ?? rows[0];
  return `<details class="mx-pop -up mx-budget" data-map-id="${selected.id}">
    <summary class="btn sm -ghost" title="Exported container and terrain geometry per map">
      <span>Map ${selected.id} · <code>${MAP_CHUNKS_PATH}/${selected.id}</code></span>
      <span class="${state(usage(selected))}">Container ${bytes(selected.size)}${selected.budget ? " / " + bytes(selected.budget.limit) : ""} B</span>
      <span>${geometry(selected)}</span>
    </summary>
    <div class="mx-pop-body">
      <div class="mx-group-title">Map containers at export</div>
      ${rows.map(row => `<div>
        <strong class="${state(usage(row))}">Map ${row.id} · ${capacity(row)}</strong>
        <div>File System · <code>${escapeHtml(mapFilePath(row.id, store))}</code></div>
        ${row.budget ? `<meter aria-label="Map ${row.id} size in bytes" min="0" max="${row.budget.limit}" value="${Math.min(row.size, row.budget.limit)}"></meter>` : ""}
        <div>${row.budget ? `Zone ${row.budget.zone} · ` : ""}${geometry(row, true)}</div>
        ${row.original > row.size ? `<div>Before optimization · ${bytes(row.original)} B</div>` : ""}
      </div>`).join("")}
      <div>${escapeHtml(summary)}</div>
    </div>
  </details>`;
}
