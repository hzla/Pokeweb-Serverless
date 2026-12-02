import { getItemTextFields, updateItemText, type ItemTextRole } from "../pokeweb/itemTextModel";
import type { ProjectState } from "../pokeweb/projectStore";
import { escapeHtml } from "./dom";
import { bagDescriptionPreviewMarkup, installLazyDescriptionPreview } from "./lazyDescriptionPreview";

export function renderItemTextEditor(project: ProjectState, itemId: number): string {
  return `<div class="it-text" data-item-text-editor>
    ${getItemTextFields(project, itemId).map(({ role, label, bankId, text }) => {
      const field = `data-item-text="${role}" spellcheck="false"${text === undefined ? " disabled" : ""}`;
      const value = escapeHtml(text ?? "");
      const input = role === "descriptions"
        ? `<textarea ${field} rows="4">\n${value}</textarea>`
        : `<input type="text" ${field} value="${value}" autocomplete="off">`;
      return `<label><span>${label}<small>Bank ${bankId}</small></span>${input}</label>
        ${role === "descriptions" && text !== undefined ? bagDescriptionPreviewMarkup : ""}`;
    }).join("")}
    <p data-item-text-status role="status"></p>
  </div>`;
}

export function installItemTextEditor(root: HTMLElement, project: ProjectState, itemId: number, onChange: (role: ItemTextRole) => void): void {
  const panel = root.querySelector<HTMLElement>("[data-item-text-editor]");
  if (!panel || panel.dataset.installed) return;
  panel.dataset.installed = "true";
  const description = panel.querySelector<HTMLTextAreaElement>('[data-item-text="descriptions"]');
  const preview = panel.querySelector<HTMLDetailsElement>("[data-description-preview]");
  if (description && preview) {
    const renderer = installLazyDescriptionPreview(project, preview, "item", () => description.value);
    description.addEventListener("input", renderer.refresh);
  }
  const status = panel.querySelector<HTMLElement>("[data-item-text-status]")!;
  for (const field of panel.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-item-text]")) {
    field.addEventListener("change", () => {
      const role = field.dataset.itemText as ItemTextRole;
      try {
        const changed = updateItemText(project, itemId, role, field.value);
        field.removeAttribute("aria-invalid");
        if (status.dataset.field === role) status.textContent = "";
        if (changed) onChange(role);
      } catch (error) {
        field.setAttribute("aria-invalid", "true");
        status.dataset.field = role;
        status.textContent = error instanceof Error ? error.message : String(error);
      }
    });
    if (field instanceof HTMLInputElement) field.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) field.blur();
    });
  }
}
