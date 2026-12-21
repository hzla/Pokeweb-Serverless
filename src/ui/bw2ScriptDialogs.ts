import { escapeHtml } from "./dom";

/**
 * Modal dialogs for the Scripts page. They open inside the page (so its scoped field and button styles reach them)
 * and remove themselves once closed.
 */
export function openBw2ScriptDialog(
  host: HTMLElement,
  className: string,
  title: string,
  body: string,
): HTMLDialogElement {
  const dialog = document.createElement("dialog");
  dialog.className = `bw2-dialog ${className}`;
  dialog.setAttribute("aria-label", title);
  dialog.innerHTML = `<form method="dialog">
    <header class="bw2-dialog-head"><h2>${escapeHtml(title)}</h2></header>
    ${body}
  </form>`;
  // A click on the backdrop lands on the dialog element itself.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close("cancel");
  });
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  (host.closest(".bw2-script-page") ?? host).append(dialog);
  dialog.showModal();
  return dialog;
}

export type EntryRemovalImpact = {
  oldCount: number;
  newCount: number;
  changes: string[];
};

/**
 * Asks before removing a script entry. Later entries move up by one, so the dialog asks what the events that ran the
 * removed entry should run instead, and lists the event assignments that will change for that choice.
 * Resolves with the replacement entry (0 detaches the events), or undefined when cancelled.
 */
export function confirmBw2EntryRemoval(
  host: HTMLElement,
  options: {
    entry: number;
    name: string;
    choices: { entry: number; name: string }[];
    impact: (replacement: number) => EntryRemovalImpact;
  },
): Promise<number | undefined> {
  const { entry, name } = options;
  const dialog = openBw2ScriptDialog(
    host,
    "-remove-entry",
    `Remove entry ${entry}?`,
    `<div class="bw2-dialog-body">
      <p class="bw2-dialog-note"><code>${escapeHtml(name)}</code> is deleted and the entries after it move up by one. Map events that point at them are renumbered.</p>
      <label class="bw2-dialog-field"><span>Events that ran entry ${entry} run</span>
        <select name="replacement"><option value="0">No script — detach events</option>${options.choices
          .map(
            (choice) =>
              `<option value="${choice.entry}">Entry ${choice.entry}: ${escapeHtml(choice.name)}</option>`,
          )
          .join("")}</select>
      </label>
      <div class="bw2-dialog-impact" aria-live="polite"></div>
    </div>
    <footer class="bw2-dialog-actions">
      <button type="submit" value="cancel" class="btn -default" formnovalidate>Cancel</button>
      <button type="submit" value="remove" class="btn -danger">Remove entry ${entry}</button>
    </footer>`,
  );
  const select = dialog.querySelector<HTMLSelectElement>("select")!;
  const impact = dialog.querySelector<HTMLElement>(".bw2-dialog-impact")!;
  const submit = dialog.querySelector<HTMLButtonElement>(
    'button[value="remove"]',
  )!;
  const draw = () => {
    try {
      const result = options.impact(Number(select.value));
      submit.disabled = false;
      impact.className = "bw2-dialog-impact";
      impact.innerHTML = `<p>${result.oldCount} → ${result.newCount} entries · ${result.changes.length ? `${result.changes.length} event ${result.changes.length === 1 ? "assignment changes" : "assignments change"}` : "no map events change"}</p>${
        result.changes.length
          ? `<ul>${result.changes.map((change) => `<li>${escapeHtml(change)}</li>`).join("")}</ul>`
          : ""
      }`;
    } catch (error) {
      submit.disabled = true;
      impact.className = "bw2-dialog-impact -error";
      impact.textContent =
        error instanceof Error ? error.message : String(error);
    }
  };
  select.addEventListener("change", draw);
  draw();
  dialog.querySelector<HTMLButtonElement>('button[value="cancel"]')?.focus();
  return new Promise((resolve) => {
    dialog.addEventListener(
      "close",
      () =>
        resolve(
          dialog.returnValue === "remove" ? Number(select.value) : undefined,
        ),
      {
        once: true,
      },
    );
  });
}
