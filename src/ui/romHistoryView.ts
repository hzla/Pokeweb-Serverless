import { DESCRIPTION_LIMIT, HISTORY_BUDGETS, readVersionChanges, historySize, newRomHistory, type HistoryBudget, type Revision, type RomHistory } from "../pokeweb/romHistory";
import type { ProjectState } from "../pokeweb/projectStore";
import { domainTitle } from "../pokeweb/actionChangelog";
import { loadActiveRomBytes } from "../pokeweb/persistence";
import type { RevisionChange } from "../pokeweb/revisionChanges";
import { renderChangelogTabs, downloadTextFile } from "./changelogTabs";
import { escapeHtml } from "./dom";
import "../styles/romHistory.css";

export type HistoryActions = {
  busy: () => boolean;
  saveRom: (mode: "commit" | "history" | "release") => Promise<void>;
  importExternal: (file: File) => Promise<void>;
  openRevision: (id: number, restore: boolean) => Promise<void>;
};

function usesCommandKey(): boolean {
  return /Mac|iPhone|iPad/u.test(navigator.platform);
}

export function commitButtonAttributes(): string {
  return `aria-keyshortcuts="${usesCommandKey() ? "Meta+Alt+C" : "Control+Alt+C"}" title="Save a version in this browser (${usesCommandKey() ? "⌘⌥C" : "Ctrl+Alt+C"})"`;
}

export function isCommitShortcut(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.shiftKey || !event.altKey || event.code !== "KeyC") return false;
  if (usesCommandKey()) return event.metaKey && !event.ctrlKey;
  // Some Windows layouts report Ctrl+Alt as AltGraph. Leave composed characters alone.
  return event.ctrlKey && !event.metaKey && (!event.getModifierState("AltGraph") || event.key.toLowerCase() === "c");
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1048576).toFixed(1)} MiB`;
}

function changeCount(count: number): string {
  return `${count} change${count === 1 ? "" : "s"}`;
}

export function revisionText(version: Revision, entries: RevisionChange[]): string {
  const lines = [`#${version.id} · ${version.name || "Version " + version.id}`, new Date(version.time).toLocaleString()];
  if (version.description) lines.push("", version.description);
  lines.push("", `${changeCount(entries.length)} since #${version.id - 1}`);
  const domains = new Set(entries.map(e => e.domain));
  for (const domain of domains) {
    lines.push("", domainTitle(domain));
    for (const entry of entries) if (entry.domain === domain) lines.push(`- ${entry.text}`);
  }
  return lines.join("\n") + "\n";
}

export function downloadRevisionText(baseName: string, version: Revision, entries: RevisionChange[]): void {
  downloadTextFile(`${baseName}-v${version.id}-changelog.txt`, revisionText(version, entries));
}

function showEntries(container: HTMLElement, entries: RevisionChange[]): void {
  renderChangelogTabs(container, entries, ".revision-entries", "No detected changes.");
}

type VersionNotes = { name: string; description: string; download: boolean };
export function promptVersionNotes(id: number, entries: RevisionChange[], commit: boolean): Promise<VersionNotes | undefined> {
  return new Promise(resolve => {
    const dialog = document.createElement("dialog");
    dialog.className = "revision-dialog";
    dialog.setAttribute("aria-labelledby", "revision-title");
    dialog.innerHTML = `
      <form>
        <h2 id="revision-title">${commit ? "Commit" : "Save new version"} · #${id}</h2>
        <label>Version name <span>(optional)</span>
          <input autofocus data-history-name maxlength="80" type="text" autocomplete="off">
        </label>
        <label>Description <span>(optional)</span>
          <textarea data-history-description maxlength="${DESCRIPTION_LIMIT}" rows="3" placeholder="What changed in this version?"></textarea>
        </label>
        <details>
          <summary>${changeCount(entries.length)} since #${id - 1}</summary>
          <div class="revision-entries changelog-tabs"></div>
        </details>
        <label class="revision-download"><input type="checkbox" data-history-txt> Download version changelog (.txt)</label>
        <div class="export-changelog-dialog__actions">
          <button class="btn -default" type="button" data-history-cancel>Cancel</button>
          <button class="btn -primary" type="submit" data-history-confirm>${commit ? "Commit" : "Export ROM"}</button>
        </div>
      </form>`;
    const details = dialog.querySelector("details")!;
    details.ontoggle = () => {
      if (details.open && !details.querySelector(".revision-entries")!.childElementCount) showEntries(details, entries);
    };
    let result: VersionNotes | undefined;
    dialog.querySelector("form")!.onsubmit = event => {
      event.preventDefault();
      result = {
        name: dialog.querySelector<HTMLInputElement>("[data-history-name]")!.value.trim(),
        description: dialog.querySelector<HTMLTextAreaElement>("[data-history-description]")!.value.trim(),
        download: dialog.querySelector<HTMLInputElement>("[data-history-txt]")!.checked,
      };
      dialog.close();
    };
    dialog.querySelector<HTMLButtonElement>("[data-history-cancel]")!.onclick = () => dialog.close();
    dialog.onclose = () => { dialog.remove(); resolve(result); };
    document.body.append(dialog);
    dialog.showModal();
  });
}

export function renderRevisionRow(version: Revision, parent?: Revision): string {
  const label = version.name || `Version ${version.id}`;
  const sources = Object.keys(version.scriptSources ?? {}).length;
  const available = Boolean(version.summary || (!version.changelogOnly && !parent?.changelogOnly && parent?.id === version.id - 1));
  const storage = version.changelogOnly ? "Changelog only" : version.delta ? size(version.delta.size) + " rollback" : "Latest version";
  const disabled = version.changelogOnly ? 'disabled title="ROM unavailable"' : "";
  const details = version.id === 1 ? "Baseline" : version.summary ? changeCount(version.summary.count)
    : available ? "Earlier format" : "Details unavailable";
  return `<li data-revision="${version.id}">
    <strong>#${version.id}</strong>
    <div class="rom-history-name">
      <b>${escapeHtml(label)}</b>
      <small>${escapeHtml(new Date(version.time).toLocaleString())} · ${details}${sources ? ` · ${sources} saved script${sources === 1 ? "" : "s"}` : ""} · ${storage}</small>
    </div>
    <div class="rom-history-actions">
      ${available ? `<button type="button" data-version-action="changes" aria-expanded="false">View changes</button>
      <button type="button" data-version-action="txt">Download TXT</button>` : ""}
      <button type="button" data-version-action="pin" aria-pressed="${version.pinned}">${version.pinned ? "Unpin" : "Pin"}</button>
      <button type="button" data-version-action="rename">Rename</button>
      <button type="button" data-version-action="download" ${disabled}>${sources ? "Download ROM only" : "Download"}</button>
      <button type="button" data-version-action="restore" ${disabled}>Restore</button>
    </div>
    ${version.description ? `<p class="revision-message">${escapeHtml(version.description)}</p>` : ""}
    <div class="revision-entries changelog-tabs" hidden></div>
  </li>`;
}

export function renderRomHistory(root: HTMLElement, project: ProjectState, actions: HistoryActions, changed: () => void): void {
  const history = project.romHistory ?? newRomHistory();
  const used = historySize(history);
  const count = history.revisions.length;
  const redraw = () => {
    const scroll = root.querySelector("ol")?.scrollTop ?? 0;
    renderRomHistory(root, project, actions, changed);
    const list = root.querySelector("ol");
    if (list) list.scrollTop = scroll;
  };
  const update = (next: RomHistory) => {
    if (actions.busy()) { redraw(); return; }
    project.romHistory = next;
    changed();
    redraw();
  };
  root.innerHTML = `
    <div class="rom-history-heading">
      <h2>Version history <span>${count}</span></h2>
      <label><input type="checkbox" data-history-enabled ${history.enabled ? "checked" : ""}> Include history in Export ROM</label>
      <label>Budget <select data-history-budget>${HISTORY_BUDGETS.map(n => `<option value="${n}" ${history.budget === n ? "selected" : ""}>${n} MiB</option>`).join("")}</select></label>
    </div>
    <div class="rom-history-meter"><progress max="${history.budget * 1048576}" value="${used}" aria-label="History storage"></progress>
      <span>${size(used)} used · ${history.revisions.filter(r => r.pinned).length} pinned</span>
    </div>
    <div class="rom-history-tools">
      <input type="file" accept=".nds" data-external-file hidden>
      <button class="btn -primary" type="button" data-history-commit ${commitButtonAttributes()}>Commit</button>
      <button class="btn -default" type="button" data-history-export>Export with history</button>
      <button class="btn -default" type="button" data-history-import>Import external edits</button>
      <button class="btn -default" type="button" data-history-release>Export release ROM</button>
    </div>
    <p>Commits stay in this browser until you export with history. Development ROMs include applied script source and comments. Older unpinned versions expire when the budget fills.</p>
    ${count ? `<ol>${history.revisions.map((r, i) => renderRevisionRow(r, history.revisions[i - 1])).reverse().join("")}</ol>` : '<p class="rom-history-empty">Your first commit or export with history saves the original ROM and your edited version.</p>'}`;
  const enabled = root.querySelector<HTMLInputElement>("[data-history-enabled]")!;
  const budget = root.querySelector<HTMLSelectElement>("[data-history-budget]")!;
  enabled.onchange = () => update({ ...history, enabled: enabled.checked });
  budget.onchange = () => {
    const value = Number(budget.value) as HistoryBudget;
    if (used > value * 1048576 && !window.confirm("Older unpinned versions will be pruned when the next version is saved. Lower the budget?")) {
      budget.value = String(history.budget);
      return;
    }
    update({ ...history, budget: value });
  };
  const run = async (action: () => Promise<void>) => {
    if (actions.busy()) return;
    const controls = root.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>("input:enabled,button:enabled,select:enabled");
    controls.forEach(control => { control.disabled = true; });
    root.setAttribute("aria-busy", "true");
    try { await action(); }
    catch (error) { window.alert(error instanceof Error ? error.message : String(error)); }
    finally {
      controls.forEach(control => { control.disabled = false; });
      root.removeAttribute("aria-busy");
    }
  };
  const file = root.querySelector<HTMLInputElement>("[data-external-file]")!;
  root.querySelector<HTMLButtonElement>("[data-history-import]")!.onclick = () => file.click();
  file.onchange = () => {
    const selected = file.files?.[0];
    file.value = "";
    if (!selected || !window.confirm(`Import ${selected.name} as a new version of this project? Choose an edited copy of the same ROM. This replaces unexported edits and drafts.`)) return;
    void run(() => actions.importExternal(selected));
  };
  root.querySelector<HTMLButtonElement>("[data-history-commit]")!.onclick = () => run(() => actions.saveRom("commit"));
  root.querySelector<HTMLButtonElement>("[data-history-export]")!.onclick = () => run(() => actions.saveRom("history"));
  root.querySelector<HTMLButtonElement>("[data-history-release]")!.onclick = () => run(() => actions.saveRom("release"));
  root.querySelectorAll<HTMLButtonElement>("[data-version-action]").forEach(button => {
    button.onclick = () => {
      if (actions.busy()) return;
      const id = Number(button.closest<HTMLElement>("[data-revision]")!.dataset.revision);
      const revision = history.revisions.find(r => r.id === id)!;
      const action = button.dataset.versionAction;
      if (action === "pin" || action === "rename") {
        const edit = action === "pin" ? { ...revision, pinned: !revision.pinned } : { ...revision };
        if (action === "rename") {
          const label = window.prompt("Version name", revision.name);
          if (label === null) return;
          edit.name = label.trim().slice(0, 80);
        }
        update({ ...history, revisions: history.revisions.map(r => r.id === id ? edit : r) });
        return;
      }
      if (action === "changes" || action === "txt") {
        const item = button.closest<HTMLElement>("[data-revision]")!;
        const panel = item.querySelector<HTMLElement>(".revision-entries")!;
        if (action === "changes" && !panel.hidden) {
          panel.hidden = true;
          panel.replaceChildren();
          button.setAttribute("aria-expanded", "false");
          button.textContent = "View changes";
          return;
        }
        void run(async () => {
          const source = revision.summary ? undefined : project.originalRomBytes ?? await loadActiveRomBytes();
          const entries = await readVersionChanges(source, history, id);
          if (action === "txt") downloadRevisionText(project.session.romName, revision, entries);
          else {
            showEntries(item, entries);
            panel.hidden = false;
            button.setAttribute("aria-expanded", "true");
            button.textContent = "Hide changes";
          }
        });
        return;
      }
      const restore = action === "restore";
      if (restore && !window.confirm(`Restore version #${id} as a new version? This replaces the active project, including uncommitted edits and drafts. Commit first to keep your current ROM changes.`)) return;
      void run(() => actions.openRevision(id, restore));
    };
  });
}

export function requestOriginalExport(id: number): Promise<File | "fresh" | "changelog"> {
  return new Promise((resolve, reject) => {
    const dialog = document.createElement("dialog");
    dialog.className = "revision-dialog";
    dialog.setAttribute("aria-labelledby", "external-title");
    dialog.innerHTML = `
      <form>
        <h2 id="external-title">External changes detected</h2>
        <p>Without the unedited export, you can keep the changelog. Restore and ROM downloads will start at #${id + 1}.</p>
        <button class="btn -primary" type="button" data-changelog>Keep changelog and start #${id + 1}</button>
        <label>To keep earlier restore points, choose the unedited export of #${id}.
          <input type="file" accept=".nds" aria-label="Unedited export" required>
        </label>
        <div class="export-changelog-dialog__actions">
          <button class="btn -default" type="button" data-cancel>Cancel</button>
          <button class="btn -default" type="button" data-fresh>Start new history</button>
          <button class="btn -default" type="submit">Keep full history</button>
        </div>
      </form>`;
    let result: File | "fresh" | "changelog" | undefined;
    dialog.querySelector("form")!.onsubmit = event => {
      event.preventDefault();
      result = dialog.querySelector("input")!.files?.[0];
      dialog.close();
    };
    dialog.querySelector<HTMLButtonElement>("[data-cancel]")!.onclick = () => dialog.close();
    dialog.querySelector<HTMLButtonElement>("[data-changelog]")!.onclick = () => { result = "changelog"; dialog.close(); };
    dialog.querySelector<HTMLButtonElement>("[data-fresh]")!.onclick = () => { result = "fresh"; dialog.close(); };
    dialog.onclose = () => {
      dialog.remove();
      if (result) resolve(result);
      else reject(new Error("Import cancelled."));
    };
    document.body.append(dialog);
    dialog.showModal();
  });
}
