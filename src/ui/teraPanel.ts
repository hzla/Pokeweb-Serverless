import { newTeraTrainer } from "../pokeweb/trainerTera";
import { canUseAiFeatures } from "../pokeweb/aiFeatureAccess";
import { guidedVersion } from "../pokeweb/guidedParticleRuntime";
import { TERA_INHERIT, TERA_NATURAL, TERA_TYPES, type TeraTrainer } from "../pokeweb/teraConfig";
import { installTeraPatch, saveTeraRules, teraInstallState } from "../pokeweb/teraModel";
import type { ProjectState } from "../pokeweb/projectStore";
import { escapeHtml } from "./dom";
import { renderInlineStatus } from "./inlineStatus";
import { teraAnimationPreview } from "./transformationPreviews";

function option(value: number, label: string, selected: number) {
  return `<option value="${value}" ${value === selected ? "selected" : ""}>${escapeHtml(label)}</option>`;
}
function row(project: ProjectState, id: number, type: number, trainer?: TeraTrainer) {
  const names = (trainer ? project.texts.banks.tr_names : project.texts.banks.pokedex) ?? [];
  const label = trainer ? "Trainer" : "Pokémon";
  const types = TERA_TYPES.slice(0, project.codeInjection!.megaEvolution!.tera!.effects.length);
  const typeOptions = (selected: number) => (trainer ? option(TERA_NATURAL, "Natural", selected) : "")
    + types.map((name, i) => option(i, name, selected)).join("");
  return `<div data-tera-row><div class="code-injection-actions">
    <select aria-label="${label}" data-id required><option value="0">Choose ${label}</option>
      ${names.map((name, i) => i && name?.trim() ? option(i, i + " · " + name, id) : "").join("")}
      ${id && !names[id]?.trim() ? option(id, "#" + id, id) : ""}</select>
    ${trainer ? `<label><input type="checkbox" data-enabled ${trainer.enabled ? "checked" : ""}> Tera Orb</label>` : ""}
    <label>${trainer ? "Team default" : "Tera Type"} <select data-type>${typeOptions(type)}</select></label>
    <button type="button" class="btn -default -remove" data-remove>Remove</button></div>
    ${trainer ? `<details ${id ? "" : "open"}><summary>Allowed Pokémon</summary>
      <div class="code-injection-actions">${trainer.slots.map((slot, j) => `<div data-position>
        <label><input type="checkbox" data-allowed ${slot.allowed ? "checked" : ""}> Slot ${j + 1}</label>
        <select aria-label="Slot ${j + 1} Tera Type" data-override>${option(TERA_INHERIT, "Team default", slot.type)}${typeOptions(slot.type)}</select>
      </div>`).join("")}</div></details>` : ""}</div>`;

}

export function teraPanel(project: ProjectState, visibility: string, conflict = "") {
  if (!canUseAiFeatures() || !guidedVersion(project)) return "";
  const config = project.codeInjection?.megaEvolution?.tera;
  const state = teraInstallState(project);
  const blocked = (!config || state.needsUpdate) && conflict;
  const status = blocked ? "Incompatible" : state.needsUpdate ? "Update Available" : config ? "Installed" : "Ready";
  const action = !config ? "Install Terastallization" : state.needsUpdate ? "Update Terastallization" : "Save Tera settings";
  return `<section id="tera-panel" class="code-injection-panel" ${visibility}>
    <div class="code-injection-panel__header"><h2>Terastallization</h2>
      ${renderInlineStatus(status, { className: "code-injection-status" })}</div>
    <div class="code-injection-facts">
      <div><span>Expanded animation engine</span><strong>${!config ? "Included" : state.engine ? "Installed" : "Update needed"}</strong></div>
      ${config ? `
      <div><span>Tera Orb</span><strong>Key Item #${config.orb}</strong></div>
      <div><span>Tera Shards</span><strong>${config.shards.length} types${state.needsTypes ? " · Fairy available" : ""}${!state.menu ? " · Menu update needed" : ""}</strong></div>
      <div><span>Default type</span><strong>Primary</strong></div>
      <div><span>Activation</span><strong>Fight · START or tap TERA</strong></div>` : `
      <div><span>Items</span><strong>Tera Orb + ${state.count} Tera Shards</strong></div>
      <div><span>Battle effects</span><strong>${state.count} types</strong></div>
      <div><span>Item Expansion</span><strong>Included</strong></div>`}
    </div>
    ${teraAnimationPreview()}
    ${config ? `
      <details class="code-injection-mega-routes"><summary>Shards and item IDs</summary>
      <div class="code-injection-facts">${config.shards.map((item, i) => `<div><span>${TERA_TYPES[i]} Shard</span><strong>#${item}</strong></div>`).join("")}</div></details>
      <details class="code-injection-mega-routes" open><summary>Species defaults</summary>
      <div data-species>${config.species.map(r => row(project, r.species, r.type)).join("")}</div>
      <button type="button" class="btn -default" data-new-species>Add Pokémon</button></details>
      <details class="code-injection-mega-routes" open><summary>Trainer permissions and types</summary>
      <div data-trainers>${config.trainers.map(r => row(project, r.trainer, r.type, r)).join("")}</div>
      <button type="button" class="btn -default" data-new-trainer>Add trainer</button></details>`:
      `<p>Use a new game or a converted save. Quick Launch and Test Battle include the Orb and two of each shard.</p>`}
    <div class="code-injection-actions"><button type="button" class="btn -primary" data-apply ${blocked ? "disabled" : ""}>${action}</button>
      <div class="code-injection-note" role="status">${blocked ? escapeHtml(conflict) : ""}</div></div></section>`;
}

export function bindTeraPanel(root: HTMLElement, project: ProjectState, refresh: () => void) {
  const panel = root.querySelector<HTMLElement>("#tera-panel");
  if (!panel || !canUseAiFeatures()) return;
  const list = (trainer: boolean) => panel.querySelector<HTMLElement>(trainer ? "[data-trainers]" : "[data-species]")!;
  const note = panel.querySelector<HTMLElement>('[role="status"]')!;
  panel.addEventListener("click", async event => {
    const button = (event.target as HTMLElement).closest("button");
    if (!button || button.disabled || !canUseAiFeatures()) return;
    if (button.hasAttribute("data-remove")) { button.closest("[data-tera-row]")?.remove(); return; }
    const trainer = button.hasAttribute("data-new-trainer");
    if (trainer || button.hasAttribute("data-new-species")) {
      const group = list(trainer);
      group.insertAdjacentHTML("beforeend", row(project, 0, trainer ? TERA_NATURAL : 0, trainer ? { ...newTeraTrainer(0), enabled: true } : undefined));
      group.lastElementChild?.querySelector("select")?.focus();
      return;
    }
    if (!button.hasAttribute("data-apply")) return;
    button.disabled = true;
    const installed = project.codeInjection?.megaEvolution?.tera;
    try {
      const update = installed && teraInstallState(project).needsUpdate;
      if (!installed) {
        note.textContent = "Installing animations, Tera Orb and shards…";
        await installTeraPatch(project);
      } else {
        const rows = (t: boolean) => Array.from(list(t).querySelectorAll("[data-tera-row]"));
        const num = (el: Element, key: string) => Number(el.querySelector<HTMLSelectElement>("[data-" + key + "]")!.value);
        const checked = (el: Element, key: string) => el.querySelector<HTMLInputElement>("[data-" + key + "]")!.checked;
        const rules = {
          species: rows(false).map(el => ({ species: num(el, "id"), type: num(el, "type") })),
          trainers: rows(true).map(el => ({
            trainer: num(el, "id"), enabled: checked(el, "enabled"), type: num(el, "type"),
            slots: Array.from(el.querySelectorAll("[data-position]"), pos => ({
              allowed: checked(pos, "allowed"), type: num(pos, "override"),
            })),
          })),
        };
        if (update) {
          note.textContent = "Updating Terastallization…";
          await installTeraPatch(project, rules);
        } else saveTeraRules(project, rules);
      }
      refresh();
      const text = root.querySelector<HTMLElement>('#tera-panel [role="status"]');
      if (text) text.textContent = update ? "Terastallization updated." : installed ? "Tera settings saved." : "Terastallization installed.";
    } catch (e) {
      button.disabled = false;
      note.textContent = e instanceof Error ? e.message : String(e);
    }
  });
}
