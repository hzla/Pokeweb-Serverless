import { applyCodeInjectionUpdates, getCodeInjectionUpdates, selectCodeInjectionUpdates, type CodeInjectionUpdate } from "../pokeweb/codeInjectionUpdates";
import type { ProjectState } from "../pokeweb/projectStore";
import { escapeHtml } from "./dom";

function renderUpdateRows(updates: readonly CodeInjectionUpdate[], withActions = false): string {
  return updates.map(row => `<li>
    <div>
      <strong>${escapeHtml(row.title)}</strong>
      ${row.detail ? `<small>${escapeHtml(row.detail)}</small>` : ""}
      ${row.blocker ? `<small class="code-injection-update-blocker" id="update-blocker-${escapeHtml(row.id)}">${escapeHtml(row.blocker)}</small>` : ""}
    </div>
    ${withActions ? `<button class="btn -default" type="button" data-update-patch="${escapeHtml(row.id)}"
      aria-label="Update ${escapeHtml(row.title)}"${row.blocker ? ` aria-describedby="update-blocker-${escapeHtml(row.id)}" disabled` : ""}>Update</button>` : ""}
  </li>`).join("");
}

export function renderCodeInjectionUpdates(project: ProjectState, panel: HTMLElement, onUpdated: (count: number) => void): void {
  const status = panel.querySelector<HTMLElement>("[data-patch-update-status]")!;
  const content = panel.querySelector<HTMLElement>("[data-patch-update-content]")!;
  if (!project.originalRomBytes) {
    content.textContent = "The source ROM is needed to check for patch updates.";
    return;
  }

  let updates: CodeInjectionUpdate[];
  try {
    updates = getCodeInjectionUpdates(project);
  } catch (error) {
    content.textContent = `Could not check for updates. ${error instanceof Error ? error.message : String(error)}`;
    return;
  }
  if (!updates.length) {
    content.textContent = "No updates available for installed Pokeweb patches.";
    return;
  }

  const ready = selectCodeInjectionUpdates(updates);
  content.innerHTML = `
    <ul class="code-injection-update-list code-injection-update-list--actions">${renderUpdateRows(updates, true)}</ul>
    <div class="code-injection-actions">
      <button class="btn -primary" data-update-all type="button" ${ready.length ? "" : "disabled"}>Update All</button>
    </div>`;
  const openConfirmation = (requestedId?: string): void => {
    const selected = ready.find(row => row.id === requestedId);
    const plan = requestedId === undefined ? ready : selectCodeInjectionUpdates(updates, requestedId);
    if (!plan.length) return;
    const title = selected ? `Update ${selected.title}?` : "Update installed patches?";
    const label = selected ? "Update" : "Update All";
    const dialog = document.createElement("dialog");
    dialog.className = "export-changelog-dialog__panel code-injection-update-dialog";
    dialog.setAttribute("aria-labelledby", "code-injection-update-dialog-title");
    const blocked = selected ? 0 : updates.length - ready.length;
    const preview = selected && plan.length === 1
      ? selected.detail ? `<p>${escapeHtml(selected.detail)}</p>` : ""
      : `<ol class="code-injection-update-list">${renderUpdateRows(plan)}</ol>`;
    dialog.innerHTML = `
      <h2 id="code-injection-update-dialog-title">${escapeHtml(title)}</h2>
      ${blocked ? `<p>${blocked} ${blocked === 1 ? "update requires" : "updates require"} attention and will be skipped.</p>` : ""}
      ${preview}
      <p role="status"></p>
      <form method="dialog" class="export-changelog-dialog__actions">
        <button class="btn -default" type="submit" autofocus>Cancel</button>
        <button class="btn -primary" data-confirm-updates type="button">${label}</button>
      </form>`;
    panel.append(dialog);
    const confirm = dialog.querySelector<HTMLButtonElement>("[data-confirm-updates]")!;
    const cancel = dialog.querySelector<HTMLButtonElement>("[type=submit]")!;
    const progress = dialog.querySelector<HTMLElement>("[role=status]")!;
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.addEventListener("cancel", event => { if (cancel.disabled) event.preventDefault(); });
    confirm.addEventListener("click", async () => {
      confirm.disabled = true;
      cancel.disabled = true;
      status.textContent = "";
      progress.textContent = "Checking the update plan…";
      let count: number;
      try {
        count = await applyCodeInjectionUpdates(project, plan.map(update => update.id), (completed, total, title) => {
          progress.textContent = `Updating ${completed + 1} of ${total} · ${title}`;
        }, requestedId);
      } catch (error) {
        dialog.close();
        renderCodeInjectionUpdates(project, panel, onUpdated);
        status.textContent = `Update batch rolled back. ${error instanceof Error ? error.message : String(error)}`;
        const retry = [...panel.querySelectorAll<HTMLButtonElement>("[data-update-patch]:enabled")]
          .find(button => button.dataset.updatePatch === requestedId);
        (retry ?? panel.querySelector<HTMLButtonElement>("[data-update-all]:enabled") ?? panel).focus();
        return;
      }
      dialog.close();
      onUpdated(count);
    });
    dialog.showModal();
  };
  content.querySelector("[data-update-all]")?.addEventListener("click", () => openConfirmation());
  content.querySelectorAll<HTMLButtonElement>("[data-update-patch]:enabled").forEach(button => {
    button.addEventListener("click", () => openConfirmation(button.dataset.updatePatch));
  });
}
