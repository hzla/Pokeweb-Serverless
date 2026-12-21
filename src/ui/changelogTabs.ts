import { domainTitle, type ActionChangelogEntry } from "../pokeweb/actionChangelog";
import type { ChangelogEntry } from "../pokeweb/changelogModel";
import { escapeHtml } from "./dom";

type RenderableChangelogEntry = Pick<ChangelogEntry, "domain" | "subject" | "text" | "parts"> | ActionChangelogEntry;

export function renderChangelogTabs(
  root: HTMLElement,
  entries: RenderableChangelogEntry[],
  selector = "#changelog-tabs",
  emptyText = "No changes detected in the selected Pokeweb data.",
  options: { canUndo?: (entry: RenderableChangelogEntry) => boolean } = {},
): void {
  const container = root.querySelector<HTMLElement>(selector);
  if (!container) return;
  const groups = groupChangelogEntries(entries);
  if (groups.length === 0) {
    container.innerHTML = `<div class="changelog-empty">${escapeHtml(emptyText)}</div>`;
    return;
  }
  container.innerHTML = `
    <div class="changelog-tab-list" role="tablist">
      ${groups
        .map(
          (group, index) =>
            `<button class="changelog-tab ${index === 0 ? "-active" : ""}" type="button" role="tab" data-changelog-tab="${escapeHtml(group.key)}">${escapeHtml(group.label)} <span>${group.entries.length}</span></button>`,
        )
        .join("")}
    </div>
    <div class="changelog-tab-panels">
      ${groups
        .map(
          (group, index) =>
            `<section class="changelog-tab-panel ${index === 0 ? "-active" : ""}" data-changelog-panel="${escapeHtml(group.key)}">
              ${renderChangelogSubjectGroups(group.entries, options)}
            </section>`,
        )
        .join("")}
    </div>
  `;
  container.querySelectorAll<HTMLButtonElement>("[data-changelog-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      const key = button.dataset.changelogTab ?? "";
      container.querySelectorAll<HTMLElement>(".changelog-tab").forEach((tab) => tab.classList.toggle("-active", tab === button));
      container.querySelectorAll<HTMLElement>(".changelog-tab-panel").forEach((panel) => {
        panel.classList.toggle("-active", panel.dataset.changelogPanel === key);
      });
    });
  });
}

export function clearChangelogTabs(root: HTMLElement, selector = "#changelog-tabs"): void {
  const container = root.querySelector<HTMLElement>(selector);
  if (container) container.innerHTML = "";
}

export function downloadTextFile(filename: string, contents: string): void {
  const blob = new Blob([contents], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function groupChangelogEntries(entries: RenderableChangelogEntry[]): Array<{ key: string; label: string; entries: RenderableChangelogEntry[] }> {
  const keyFor = (domain: string): string => {
    if (domain === "learnsets" || domain === "evolutions" || domain === "egg_moves" || domain === "baby_species") return "personal";
    if (domain === "trdata" || domain === "trpok" || domain === "trainer_text") return "trainers";
    if (domain === "grotto_odds") return "grottos";
    if (domain === "tutor_moves") return "moves";
    if (domain === "matrix" || domain === "maps3d") return "maps";
    if (domain === "move_animations" || domain === "battle_animations" || domain === "move_spas") return "animations";
    if (domain === "pokemon_sprites" || domain === "pokemon_icons" || domain === "starter_sprites") return "sprites";
    if (domain.startsWith("pwt_") || domain.startsWith("subway_") || domain.startsWith("wbt_") || domain === "facilities") return "facilities";
    return domain;
  };
  const labels: Record<string, string> = {
    personal: "Pokemon",
    trainers: "Trainers",
    grottos: "Grottoes",
    moves: "Moves",
    maps: "Maps",
    animations: "Animations",
    sprites: "Sprites",
    facilities: "Facilities",
  };
  const grouped = new Map<string, RenderableChangelogEntry[]>();
  for (const entry of entries) {
    const key = keyFor(entry.domain);
    const group = grouped.get(key);
    if (group) group.push(entry);
    else grouped.set(key, [entry]);
  }
  return [...grouped.entries()].map(([key, groupEntries]) => ({ key, label: labels[key] ?? domainTitle(key), entries: groupEntries }));
}

function renderChangelogSubjectGroups(entries: RenderableChangelogEntry[], options: { canUndo?: (entry: RenderableChangelogEntry) => boolean } = {}): string {
  const grouped = new Map<string, RenderableChangelogEntry[]>();
  for (const entry of entries) {
    const key = entry.subject ?? "Changes";
    const group = grouped.get(key);
    if (group) group.push(entry);
    else grouped.set(key, [entry]);
  }
  return [...grouped.entries()]
    .map(
      ([subject, subjectEntries]) => `
        <article class="changelog-subject">
          <h3>${escapeHtml(subject)}</h3>
          <ul>
            ${subjectEntries.map((entry) => `<li>${renderChangelogEntryWithActions(entry, options)}</li>`).join("")}
          </ul>
        </article>
      `,
    )
    .join("");
}

function renderChangelogEntryWithActions(entry: RenderableChangelogEntry, options: { canUndo?: (entry: RenderableChangelogEntry) => boolean } = {}): string {
  const canUndo = options.canUndo?.(entry) ?? false;
  const undoButton =
    canUndo && "id" in entry
      ? `<button class="changelog-undo-btn" type="button" data-undo-change-id="${escapeHtml(entry.id)}">Undo</button>`
      : "";
  return `<div class="changelog-entry-row"><span>${renderChangelogEntry(entry)}</span>${undoButton}</div>`;
}

function renderChangelogEntry(entry: RenderableChangelogEntry): string {
  if (!entry.parts) return escapeHtml(entry.text);
  return entry.parts
    .map((part) => `${part.breakBefore ? "<br>" : ""}<span class="${part.changed ? "changelog-changed" : ""}">${escapeHtml(part.text)}</span>`)
    .join("");
}
