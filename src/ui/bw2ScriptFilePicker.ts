import { parseHeaders } from "../pokeweb/headerModel";
import type { ProjectState } from "../pokeweb/projectStore";
import { escapeHtml, formatBytes } from "./dom";

/**
 * The script file picker in the Scripts toolbar: a field-like button that opens a searchable list of the ROM's script
 * files, named by the maps whose headers run them. Files without an entry table are hidden unless asked for, since
 * they make up about half of the archive.
 *
 * The button keeps the chosen file in its `value` and fires `change` when the user picks one, like a select.
 */
export type Bw2ScriptFileChoice = { id: number; entries: number; size: number };

export type Bw2ScriptFilePicker = {
  setSelected: (id: number) => void;
  update: (file: Bw2ScriptFileChoice) => void;
  destroy: () => void;
};

let showEmpty = false;
const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
const counted = (count: number) =>
  `${count} ${count === 1 ? "entry" : "entries"}`;

/** Place names and zones per script file, from the map headers' script field. */
function placesByFile(
  project: ProjectState,
): Map<number, { names: string[]; zones: number[] }> {
  const places = new Map<number, { names: string[]; zones: number[] }>();
  try {
    if (!project.headers && project.narcs.headers && project.formats.headers)
      project.headers = parseHeaders(project);
  } catch {
    return places;
  }
  for (const row of Object.values(project.headers?.rows ?? {})) {
    const id = Number(row.script_id);
    const name = String(row.location_name ?? "").trim() || `Zone ${row.index}`;
    if (!Number.isInteger(id)) continue;
    const place = places.get(id) ?? { names: [], zones: [] };
    if (!place.names.includes(name)) place.names.push(name);
    place.zones.push(Number(row.index));
    places.set(id, place);
  }
  return places;
}

export function installBw2ScriptFilePicker(
  project: ProjectState,
  trigger: HTMLButtonElement,
  files: Bw2ScriptFileChoice[],
  selected: number,
): Bw2ScriptFilePicker {
  let places: Map<number, { names: string[]; zones: number[] }> | undefined;
  const placeOf = (id: number) => (places ??= placesByFile(project)).get(id);
  const placesOf = (id: number) => placeOf(id)?.names ?? [];
  const placeLabel = (id: number) => {
    const names = placesOf(id);
    return names.length
      ? names.slice(0, 2).join(", ") +
          (names.length > 2 ? ` +${names.length - 2}` : "")
      : "No map";
  };
  /** Many headers share a place name (a city and its buildings), so the zone tells them apart. */
  const zoneLabel = (id: number) => {
    const zones = placeOf(id)?.zones ?? [];
    return zones.length
      ? `Zone ${zones[0]}${zones.length > 1 ? ` +${zones.length - 1}` : ""}`
      : "";
  };
  let current = selected;
  let panel: HTMLElement | undefined;

  function drawTrigger(): void {
    const file = files.find((candidate) => candidate.id === current);
    trigger.value = String(current);
    trigger.innerHTML = `<span class="bw2-file-id">${current}</span><span class="bw2-file-place">${escapeHtml(placeLabel(current))}</span><span class="bw2-file-meta">${file ? (file.entries ? counted(file.entries) : "No entry table") : ""}</span>`;
    trigger.title = `Script file ${current} · ${[placesOf(current).join(", "), zoneLabel(current)].filter(Boolean).join(" · ") || "not used by a map header"}`;
  }

  function close(refocus = false): void {
    if (!panel) return;
    panel.remove();
    panel = undefined;
    trigger.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    if (refocus) trigger.focus();
  }

  function outside(event: Event): void {
    const target = event.target as Node;
    if (panel && !panel.contains(target) && !trigger.contains(target)) close();
  }

  function pick(id: number): void {
    close(true);
    if (id === current) return;
    current = id;
    drawTrigger();
    trigger.dispatchEvent(new Event("change"));
  }

  function open(): void {
    if (panel) return close(true);
    const emptyCount = files.filter((file) => !file.entries).length;
    panel = document.createElement("div");
    panel.className = "bw2-file-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Script files");
    panel.innerHTML = `<div class="bw2-file-tools">
        <input type="search" class="bw2-file-search" placeholder="Search by file number or map name" aria-label="Search script files" autocomplete="off" spellcheck="false">
        <label class="bw2-file-empty"><input type="checkbox" ${showEmpty ? "checked" : ""}> Show files without an entry table (${emptyCount})</label>
        <p class="bw2-file-summary" aria-live="polite"></p>
      </div>
      <div class="bw2-file-list" role="listbox" aria-label="Script files"></div>`;
    trigger.after(panel);
    trigger.setAttribute("aria-expanded", "true");
    const search = panel.querySelector<HTMLInputElement>(".bw2-file-search")!;
    const empty = panel.querySelector<HTMLInputElement>(
      ".bw2-file-empty input",
    )!;
    const summary = panel.querySelector<HTMLElement>(".bw2-file-summary")!;
    const list = panel.querySelector<HTMLElement>(".bw2-file-list")!;

    const draw = () => {
      const terms = fold(search.value).split(/\s+/).filter(Boolean);
      const shown = files.filter((file) => {
        if (!file.entries && !showEmpty && file.id !== current) return false;
        const text = fold(placesOf(file.id).join(" "));
        return terms.every((term) =>
          /^\d+$/.test(term)
            ? String(file.id).startsWith(term)
            : text.includes(term),
        );
      });
      summary.textContent = terms.length
        ? `${shown.length} matching ${shown.length === 1 ? "file" : "files"}`
        : `${shown.length} of ${files.length} files`;
      list.innerHTML = shown.length
        ? shown
            .map(
              (file) =>
                `<button type="button" role="option" class="bw2-file-row${file.id === current ? " is-current" : ""}" data-file="${file.id}" aria-selected="${file.id === current}"><b>${file.id}</b><span>${escapeHtml(placeLabel(file.id))}${zoneLabel(file.id) ? ` <small>${zoneLabel(file.id)}</small>` : ""}</span><em>${file.entries ? counted(file.entries) : "No entry table"} · ${formatBytes(file.size)}</em></button>`,
            )
            .join("")
        : `<p class="bw2-file-none">No script file matches “${escapeHtml(search.value.trim())}”.${showEmpty ? "" : " Files without an entry table are hidden."}</p>`;
    };
    draw();
    list
      .querySelector<HTMLElement>(".is-current")
      ?.scrollIntoView({ block: "center" });
    search.focus();

    search.addEventListener("input", draw);
    empty.addEventListener("change", () => {
      showEmpty = empty.checked;
      draw();
    });
    search.addEventListener("keydown", (event) => {
      const first = list.querySelector<HTMLButtonElement>(".bw2-file-row");
      if (event.key === "Enter" && first) {
        event.preventDefault();
        pick(Number(first.dataset.file));
      } else if (event.key === "ArrowDown" && first) {
        event.preventDefault();
        (list.querySelector<HTMLButtonElement>(".is-current") ?? first).focus();
      }
    });
    list.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const rows = [
        ...list.querySelectorAll<HTMLButtonElement>(".bw2-file-row"),
      ];
      const at = rows.indexOf(document.activeElement as HTMLButtonElement);
      if (at < 0) return;
      event.preventDefault();
      if (event.key === "ArrowUp" && at === 0) search.focus();
      else
        rows[
          Math.min(rows.length - 1, at + (event.key === "ArrowDown" ? 1 : -1))
        ]?.focus();
    });
    list.addEventListener("click", (event) => {
      const row = (event.target as HTMLElement).closest<HTMLButtonElement>(
        "[data-file]",
      );
      if (row) pick(Number(row.dataset.file));
    });
    panel.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    });
    document.addEventListener("pointerdown", outside, true);
  }

  trigger.addEventListener("click", open);
  drawTrigger();
  return {
    setSelected: (id) => {
      current = id;
      drawTrigger();
    },
    update: (file) => {
      const index = files.findIndex((candidate) => candidate.id === file.id);
      if (index >= 0) files[index] = file;
      if (file.id === current) drawTrigger();
    },
    destroy: () => close(),
  };
}
