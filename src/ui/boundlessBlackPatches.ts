import { boundlessBlackPatchRows, type BoundlessBlackPatch } from "../pokeweb/boundlessBlack";
import { canUpdateBoundlessBlackParty, setBoundlessBlackPatch } from "../pokeweb/boundlessBlackPatchModel";
import type { ProjectState } from "../pokeweb/projectStore";

const cards: { id: BoundlessBlackPatch; title: string; description: string }[] = [
  { id: "party", title: "Party Quick Actions", description: "Adds the Party toolbar, including Rare Candy with no Bag item required." },
  { id: "gear", title: "C-Gear Quick Actions", description: "Adds PC, Party, Repel, Bag, Bike and Map. Bike and Map require their key items." },
];

export function renderBoundlessBlackPatches(project: ProjectState, root: HTMLElement, onChange: () => void): void {
  const installed = boundlessBlackPatchRows(project.arm9);
  const updateParty = canUpdateBoundlessBlackParty(installed?.get("party")?.code);
  const pending = project.session.pendingBoundlessBlackPatches ?? [];
  root.innerHTML = `
    <section class="patches-page">
      <header class="patches-header">
        <h1>Patches</h1>
        ${pending.length ? "<p role=\"status\">Export ROM to apply the queued patches.</p>" : ""}
      </header>
      <div class="patches-main">
        ${cards.map(({ id, title, description }) => {
          const isInstalled = installed?.has(id);
          const isPending = pending.includes(id);
          const update = id === "party" && updateParty;
          return `<article class="patch-card">
            <div class="patch-card__body">
              <div><h2>${title}</h2><p>${description}</p></div>
              ${isInstalled || isPending ? `<span class="patch-card__meta">${isPending ? "Queued" : "Installed"}</span>` : ""}
            </div>
            ${isInstalled && !update ? "" : `<div class="patch-card__actions">
              <button type="button" class="btn ${isPending ? "" : "-default"}" data-boundless-patch="${id}" ${installed ? "" : "disabled"}>${isPending ? "Undo" : update ? "Update" : "Install"}</button>
            </div>`}
          </article>`;
        }).join("")}
      </div>
    </section>`;
  for (const { id } of cards) {
    root.querySelector<HTMLButtonElement>(`[data-boundless-patch="${id}"]`)?.addEventListener("click", () => {
      setBoundlessBlackPatch(project, id, !pending.includes(id));
      renderBoundlessBlackPatches(project, root, onChange);
      root.querySelector<HTMLButtonElement>(`[data-boundless-patch="${id}"]`)?.focus();
      onChange();
    });
  }
}
