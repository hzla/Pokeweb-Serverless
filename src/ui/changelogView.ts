import { clearActionChangelog, ensureActionChangelog, renderActionChangelogText } from "../pokeweb/actionChangelog";
import { canUndoActionChange, undoActionChange } from "../pokeweb/actionUndo";
import type { ProjectState } from "../pokeweb/projectStore";
import { renderRomHistory, type HistoryActions } from "./romHistoryView";
import { escapeHtml } from "./dom";
import { downloadTextFile, renderChangelogTabs } from "./changelogTabs";
export { clearChangelogTabs, downloadTextFile, renderChangelogTabs } from "./changelogTabs";

export function renderActionChangelogPage(project: ProjectState, root: HTMLElement, onDirty: () => void, actions?: HistoryActions): void {
  const state = ensureActionChangelog(project);
  const text = renderActionChangelogText(project);
  root.innerHTML = `
    <section class="changelog-page">
      <div class="changelog-page__header">
        <div>
          <h1>Changelog</h1>
          <p>${escapeHtml(state.romName)} · ${escapeHtml(state.baseVersion)} · ${state.entries.length} change${state.entries.length === 1 ? "" : "s"}</p>
        </div>
        <div class="changelog-actions">
          <button class="btn -default" id="copy-action-changelog-btn" type="button" ${text.length ? "" : "disabled"}>Copy</button>
          <button class="btn -default" id="download-action-changelog-btn" type="button" ${text.length ? "" : "disabled"}>Download TXT</button>
          <button class="btn -default" id="clear-action-changelog-btn" type="button" ${state.entries.length ? "" : "disabled"}>Clear Changelog</button>
        </div>
      </div>
      <section class="rom-history" aria-label="Version history" hidden></section>
      <textarea id="action-changelog-output" class="changelog-output" readonly>${escapeHtml(text)}</textarea>
      <div id="action-changelog-tabs" class="changelog-tabs"></div>
    </section>
  `;
  const history = root.querySelector<HTMLElement>(".rom-history");
  if (actions && history) {
    history.hidden = false;
    renderRomHistory(history, project, actions, onDirty);
  }
  renderChangelogTabs(root, state.entries, "#action-changelog-tabs", "No changes recorded since this ROM was loaded.", {
    canUndo: (entry) => "key" in entry && canUndoActionChange(entry),
  });

  root.querySelector<HTMLButtonElement>("#copy-action-changelog-btn")?.addEventListener("click", async () => {
    await copyText(text, root.querySelector<HTMLTextAreaElement>("#action-changelog-output"));
  });

  root.querySelector<HTMLButtonElement>("#download-action-changelog-btn")?.addEventListener("click", () => {
    downloadTextFile("pokeweb-changelog.txt", text);
  });

  root.querySelector<HTMLButtonElement>("#clear-action-changelog-btn")?.addEventListener("click", () => {
    if (!window.confirm("Clear the changelog for this editing session? ROM edits will not be changed.")) return;
    clearActionChangelog(project);
    onDirty();
    renderActionChangelogPage(project, root, onDirty, actions);
  });

  root.querySelectorAll<HTMLButtonElement>("[data-undo-change-id]").forEach((button) => {
    button.addEventListener("click", () => {
      const entry = ensureActionChangelog(project).entries.find((candidate) => candidate.id === button.dataset.undoChangeId);
      if (!entry) return;
      try {
        undoActionChange(project, entry);
        onDirty();
        renderActionChangelogPage(project, root, onDirty, actions);
      } catch (error) {
        window.alert(`Could not undo this change.\n\n${error instanceof Error ? error.message : String(error)}`);
      }
    });
  });
}

async function copyText(text: string, fallback?: HTMLTextAreaElement | null): Promise<void> {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    fallback?.select();
    document.execCommand("copy");
  }
}
