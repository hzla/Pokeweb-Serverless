import { installCodeInjectionPatch } from "../pokeweb/codeInjectionInstall";
import {
  addMegaRoute, getMegaEditorState, megaFormOwner, megaTriggerNames, nameMegaForm, nextMegaSuffix, removeMegaRoute, resolveMegaTrigger, updateMegaRoute,
  type MegaEditorRoute, type MegaEditorState,
} from "../pokeweb/megaEditorModel";
import { getMegaContentStatus, installMegaContent, stageCustomMegaStone, stageMegaAnimationChoice, stagePrimalAnimations } from "../pokeweb/megaContentModel";
import { stageMegaRuntimeOnly } from "../pokeweb/megaBattleMessages";
import { guidedVersion } from "../pokeweb/guidedParticleRuntime";
import { changedMegaAnimation, megaAnimationPicker } from "./transformationPreviews";
import { defaultMegaAnimation, getMegaEvolutionStatus, isPrimalOrbRoute, MEGA_ANIMATION_NAMES, megaRouteAnimation, type MegaAnimationStyle, type MegaRoute } from "../pokeweb/megaEvolutionModel";
import { isItemExpansionInstalled } from "../pokeweb/itemExpansionModel";
import { addPokemonForm } from "../pokeweb/pokemonFormModel";
import { pokemonSpeciesLabel } from "../pokeweb/pokemonLabels";
import type { ProjectState } from "../pokeweb/projectStore";
import { escapeHtml } from "./dom";

/**
 * Mega Evolution section of the Pokémon editor's Evolutions tab: the Mega routes from the selected form (trigger item
 * or move, Mega form), a New form shortcut, New Mega Stone, and, for a Mega form, what it is reached from.
 * Uses the same feature gate as the Code Injection card.
 */

export type PokemonMegaPanelOptions = {
  onDirty?: () => void;
  /** Re-render the whole editor on a personal record (after forms or installs change the Pokémon list). */
  rerender: (personalId: number) => void;
  select: (personalId: number) => void;
  onEnsureFormAssets?: () => Promise<void>;
};

const NEW_FORM = "new";
type RouteDraft = { personalId: number; moveTrigger: boolean; text: string; target: number; animation?: MegaAnimationStyle };
const pendingForm = new WeakMap<ProjectState, RouteDraft>();
/** One status line per editor, kept across the section's re-renders. */
const statusMessages = new WeakMap<ProjectState, { personalId: number; text: string }>();

export function renderPokemonMegaSection(project: ProjectState, personalId: number): string {
  const state = getMegaEditorState(project, personalId);
  if (!state.available) return "";
  return `<section class="pd-mega" data-mega-section data-personal-id="${personalId}">${renderMegaSectionBody(project, personalId, state)}</section>`;
}

function renderMegaSectionBody(project: ProjectState, personalId: number, state: MegaEditorState): string {
  // A status line shows once, on the next render of the same Pokémon.
  const status = statusMessages.get(project);
  const statusText = status?.personalId === personalId ? status.text : "";
  statusMessages.delete(project);
  const head = `<div class="pd-mega-head"><h3>Mega Evolution</h3></div>`;
  const statusLine = `<p class="pd-note pd-mega-status" data-mega-status aria-live="polite">${escapeHtml(statusText)}</p>`;
  if (!state.installed) {
    const content = getMegaContentStatus(project);
    const runtime = getMegaEvolutionStatus(project);
    return `${head}
      ${content.installed ? "" : megaAnimationPicker(project, "pokemon")}
      <div class="pd-mega-actions">
        ${content.installed ? "" : `<button class="btn sm -primary" type="button" data-mega-install ${content.ready ? "" : `disabled title="${escapeHtml(content.message)}"`}>Install Mega Pokémon</button>`}
        <button class="btn sm" type="button" data-mega-install-runtime ${runtime.compatible ? "" : `disabled title="${escapeHtml(runtime.message)}"`}>${content.installed ? "Reinstall Mega Runtime" : "Install Runtime Only"}</button>
      </div>
      ${statusLine}`;
  }
  const config = project.codeInjection!.megaEvolution!;
  const primal = Boolean(config.primalAnimations && config.animationMove);
  const entryEnabled = project.session.baseRom === "BW2" && config.version >= 10;
  const installLabel = primal
    ? entryEnabled ? "Update Primal Abilities &amp; Text" : "Enable Switch-in Reversion"
    : config.animationMove ? "Install Primal Animations" : "Install Mega &amp; Primal Animations";
  const installPrimal = (!primal || !entryEnabled || !config.primalWeather) && guidedVersion(project)
    ? `<button class="btn sm" type="button" data-mega-install-primal>${installLabel}</button>` : "";
  const animationPicker = installPrimal && !config.animationMove ? megaAnimationPicker(project, "pokemon") : "";
  const items = project.texts.banks.items ?? [];
  const moves = project.texts.banks.moves ?? [];
  const reached = state.reachedBy.map((entry) => {
    const source = state.forms[entry.route.sourceForm];
    return `<p class="pd-mega-reached">${primal ? MEGA_ANIMATION_NAMES[megaRouteAnimation(entry.route)] : "Mega form"} of <button class="pd-mega-link" type="button" data-mega-goto="${source?.personalId ?? state.species}">${escapeHtml(source?.label ?? pokemonSpeciesLabel(project, state.species))}</button>, ${entry.route.moveTrigger ? "knowing" : "holding"} ${escapeHtml(triggerName(entry.route, items, moves))}.</p>`;
  }).join("");
  if (state.reachedBy.length && !state.routes.length) {
    return `${head}
      ${reached}
      ${animationPicker}
      ${installPrimal}
      ${statusLine}`;
  }
  const targets = state.forms.filter((form) => form.form !== state.form);
  const rows = state.routes.map((entry) => renderRoute(entry, targets, items, moves, primal, entryEnabled)).join("");
  const draftTarget = targets.find((form) => !state.routes.some((entry) => entry.route.targetForm === form.form) && !state.reachedBy.length)?.form;
  const pending = pendingForm.get(project);
  const draft = pending?.personalId === personalId ? pending : undefined;
  pendingForm.delete(project);
  const style = primal ? defaultMegaAnimation(state.species) : undefined;
  const orb = !state.routes.length && !state.form && (style === "alpha" || style === "omega") ? (style === "alpha" ? "Blue Orb" : "Red Orb") : "";
  const trigger = draft?.text ?? (orb && resolveMegaTrigger(items, orb) ? orb : "");
  const triggerId = resolveMegaTrigger(draft?.moveTrigger ? moves : items, trigger);
  return `${head}
    ${reached}
    <div class="pd-mega-table${primal ? " -styles" : ""}" role="table" aria-label="Mega Evolutions">
      <div class="pd-mega-headrow" role="row" aria-hidden="true"><span>Trigger</span><span>Item or move</span><span class="r">ID</span><span>Target form</span>${primal ? "<span>Animation</span>" : ""}<span></span></div>
      ${rows}
      ${state.capacityLeft > 0 ? renderDraft(targets, draft?.target ?? draftTarget, draft?.animation ?? style, draft?.moveTrigger ?? false, trigger, triggerId) : `<p class="pd-note">The route table is full (192 Mega Evolutions).</p>`}
    </div>
    ${animationPicker}
    <div class="pd-mega-actions">
      ${installPrimal}
      <button class="btn sm" type="button" data-mega-new-stone ${isItemExpansionInstalled(project) ? "" : 'disabled title="Install Item Expansion to create a Mega Stone."'}>New Mega Stone…</button>
    </div>
    ${statusLine}
    <datalist id="mega-item-names">${megaTriggerNames(items).map((item) => `<option value="${escapeHtml(item.name)}"></option>`).join("")}</datalist>
    <datalist id="mega-move-names">${megaTriggerNames(moves).map((move) => `<option value="${escapeHtml(move.name)}"></option>`).join("")}</datalist>`;
}

function triggerName(route: MegaRoute, items: readonly string[], moves: readonly string[]): string {
  return (route.moveTrigger ? moves : items)[route.trigger]?.trim() || `#${route.trigger}`;
}

function kindSelect(moveTrigger: boolean | undefined): string {
  return `<select class="pd-mega-input" data-mega-kind aria-label="Mega Evolution trigger">
    <option value="item"${moveTrigger ? "" : " selected"}>Held item</option>
    <option value="move"${moveTrigger ? " selected" : ""}>Knows move</option>
  </select>`;
}

function targetSelect(targets: MegaEditorState["forms"], selected: number | undefined, problem?: string): string {
  const options = targets.map((form) => `<option value="${form.form}"${form.form === selected ? " selected" : ""}>${escapeHtml(`${form.form}: ${form.label}`)}</option>`);
  if (problem && selected !== undefined && !targets.some((form) => form.form === selected)) options.unshift(`<option value="${selected}" selected>Form ${selected} (missing)</option>`);
  if (selected === undefined) options.unshift(`<option value="" selected disabled>Choose a form</option>`);
  return `<select class="pd-mega-input" data-mega-target aria-label="Target form">${options.join("")}<option value="${NEW_FORM}">New form…</option></select>`;
}

function animationSelect(style?: MegaAnimationStyle): string {
  if (!style) return "";
  return `<select class="pd-mega-input" data-mega-animation aria-label="Transformation animation">
    ${Object.entries(MEGA_ANIMATION_NAMES).map(([value, label]) =>
      `<option value="${value}"${value === style ? " selected" : ""}>${label}</option>`).join("")}
  </select>`;
}

function renderRoute(entry: MegaEditorRoute, targets: MegaEditorState["forms"], items: readonly string[], moves: readonly string[], primal: boolean, entryEnabled: boolean): string {
  const target = targets.find((form) => form.form === entry.route.targetForm && form.personalId !== undefined && form.form > 0);
  const onEntry = entryEnabled && target && isPrimalOrbRoute(entry.route);
  return `
    <div class="pd-mega-row${entry.problem ? " -problem" : ""}" role="row" data-mega-route="${entry.index}">
      <div>${kindSelect(entry.route.moveTrigger)}${onEntry ? `<small class="pd-mega-entry" title="Activates automatically without using the trainer’s Mega Evolution.">On switch-in</small>` : ""}</div>
      <input class="pd-mega-input" data-mega-trigger list="${entry.route.moveTrigger ? "mega-move-names" : "mega-item-names"}" value="${escapeHtml(triggerName(entry.route, items, moves))}" aria-label="${entry.route.moveTrigger ? "Move" : "Held item"}" autocomplete="off" spellcheck="false">
      <span class="r pd-mega-id">${entry.route.trigger}</span>
      <div class="pd-mega-target">
        ${targetSelect(targets, entry.route.targetForm, entry.problem)}
        ${target ? `<button class="btn sm" type="button" data-mega-goto="${target.personalId}" title="Open ${escapeHtml(target.label)} to edit its stats, types, ability and sprites">Open</button>` : ""}
      </div>
      ${animationSelect(primal ? megaRouteAnimation(entry.route) : undefined)}
      <button class="btn sm -danger" type="button" data-mega-remove aria-label="Remove this Mega Evolution">Remove</button>
    </div>`;
}

function renderDraft(targets: MegaEditorState["forms"], target: number | undefined, style: MegaAnimationStyle | undefined, moveTrigger: boolean, text: string, triggerId: number): string {
  return `
    <div class="pd-mega-row -draft" role="row" data-mega-draft>
      ${kindSelect(moveTrigger)}
      <input class="pd-mega-input" data-mega-trigger list="${moveTrigger ? "mega-move-names" : "mega-item-names"}" value="${escapeHtml(text)}" placeholder="${moveTrigger ? "Move" : "Item"} name" aria-label="${moveTrigger ? "Move" : "Held item"}" autocomplete="off" spellcheck="false">
      <span class="r pd-mega-id">${triggerId || ""}</span>
      <div class="pd-mega-target">${targetSelect(targets, target)}</div>
      ${animationSelect(style)}
      <button class="btn sm -primary" type="button" data-mega-add>Add</button>
    </div>`;
}

/** The route table's validation speaks of "Route N"; here the row is the route. */
function readableError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/duplicates an earlier route/u.test(message)) return "Another Mega Evolution of this Pokémon already uses that trigger.";
  return message.replace(/^Route \d+: /u, "");
}

/** Installs the section's listeners once on the editor's detail pane (delegated, so re-renders keep working). */
export function attachPokemonMegaSection(container: HTMLElement, project: ProjectState, options: PokemonMegaPanelOptions): void {
  if (container.dataset.megaSectionInstalled === "true") return;
  container.dataset.megaSectionInstalled = "true";

  const sectionOf = (element: Element) => element.closest<HTMLElement>("[data-mega-section]");
  const personalIdOf = (section: HTMLElement) => Number(section.dataset.personalId);
  const setStatus = (section: HTMLElement, text: string) => {
    statusMessages.set(project, { personalId: personalIdOf(section), text });
    const line = section.querySelector<HTMLElement>("[data-mega-status]");
    if (line) line.textContent = text;
  };
  const refresh = (section: HTMLElement, text?: string) => {
    const personalId = personalIdOf(section);
    if (text !== undefined) statusMessages.set(project, { personalId, text });
    section.innerHTML = renderMegaSectionBody(project, personalId, getMegaEditorState(project, personalId));
  };
  const fail = (section: HTMLElement, error: unknown) => refresh(section, readableError(error));
  const names = (moveTrigger: boolean) => (moveTrigger ? project.texts.banks.moves : project.texts.banks.items) ?? [];

  /** Adds a form to the species (New form…) and returns its index. */
  const newForm = async (section: HTMLElement, animation?: MegaAnimationStyle): Promise<number | undefined> => {
    const { species } = megaFormOwner(project, personalIdOf(section));
    const name = pokemonSpeciesLabel(project, species);
    const primal = animation === "alpha" || animation === "omega";
    if (!window.confirm(`Add a new form to ${name} for its ${primal ? "Primal Reversion" : "Mega Evolution"}? This appends personal, learnset, evolution, sprite and icon files copied from ${name}.`)) return undefined;
    await options.onEnsureFormAssets?.();
    const suffix = nextMegaSuffix(project, species, primal ? "Primal" : "Mega");
    const added = addPokemonForm(project, species);
    nameMegaForm(project, added.personalId, suffix);
    return added.formIndex;
  };

  /** Reads a row: kind, trigger ID (0 when the name doesn't match) and the chosen form. */
  const readRow = (row: HTMLElement) => {
    const moveTrigger = row.querySelector<HTMLSelectElement>("[data-mega-kind]")?.value === "move";
    const text = row.querySelector<HTMLInputElement>("[data-mega-trigger]")?.value ?? "";
    const target = row.querySelector<HTMLSelectElement>("[data-mega-target]")?.value ?? "";
    const animation = row.querySelector<HTMLSelectElement>("[data-mega-animation]")?.value as MegaAnimationStyle | undefined;
    return { moveTrigger, text, animation, trigger: resolveMegaTrigger(names(moveTrigger), text), target };
  };

  container.addEventListener("change", (event) => {
    const element = event.target as HTMLElement;
    const section = sectionOf(element);
    const row = element.closest<HTMLElement>("[data-mega-route], [data-mega-draft]");
    if (!section || !row) return;
    const read = readRow(row);
    if (element.matches("[data-mega-kind]")) {
      const input = row.querySelector<HTMLInputElement>("[data-mega-trigger]")!;
      input.setAttribute("list", read.moveTrigger ? "mega-move-names" : "mega-item-names");
      input.placeholder = read.moveTrigger ? "Move name" : "Item name";
      input.setAttribute("aria-label", read.moveTrigger ? "Move" : "Held item");
      if (row.hasAttribute("data-mega-draft") || !read.trigger) {
        input.value = "";
        row.querySelector<HTMLElement>(".pd-mega-id")!.textContent = "";
        return;
      }
    }
    if (element.matches("[data-mega-trigger]")) {
      const id = row.querySelector<HTMLElement>(".pd-mega-id");
      if (id) id.textContent = read.trigger ? String(read.trigger) : "";
      if (row.hasAttribute("data-mega-draft")) return;
      if (!read.trigger) { setStatus(section, `No ${read.moveTrigger ? "move" : "item"} is called "${read.text.trim()}".`); return; }
    }
    if (row.hasAttribute("data-mega-draft")) {
      if (element.matches("[data-mega-target]") && read.target === NEW_FORM) {
        void newForm(section, read.animation).then((form) => {
          if (form === undefined) { refresh(section); return; }
          options.onDirty?.();
          pendingForm.set(project, { ...read, personalId: personalIdOf(section), target: form });
          statusMessages.set(project, { personalId: personalIdOf(section), text: `Added form ${form}. Press Add to save the route.` });
          options.rerender(personalIdOf(section));
        }).catch((error) => fail(section, error));
      }
      return;
    }
    const index = Number(row.dataset.megaRoute);
    void (async () => {
      const change: Partial<MegaRoute> = {};
      if (element.matches("[data-mega-animation]")) {
        const { species } = megaFormOwner(project, personalIdOf(section));
        change.animation = read.animation === defaultMegaAnimation(species) ? undefined : read.animation;
      } else if (element.matches("[data-mega-target]")) {
        const form = read.target === NEW_FORM ? await newForm(section, read.animation) : Number(read.target);
        if (form === undefined) { refresh(section); return; }
        change.targetForm = form;
        if (read.target === NEW_FORM) options.onDirty?.();
      } else {
        if (!read.trigger) return;
        change.trigger = read.trigger;
        change.moveTrigger = read.moveTrigger;
      }
      updateMegaRoute(project, index, change);
      options.onDirty?.();
      if (read.target === NEW_FORM) {
        statusMessages.set(project, { personalId: personalIdOf(section), text: `Added form ${change.targetForm} as the target form.` });
        options.rerender(personalIdOf(section));
      } else {
        refresh(section, "Saved.");
      }
    })().catch((error) => fail(section, error));
  });

  container.addEventListener("keydown", (event) => {
    const element = event.target as HTMLElement;
    if (event.key === "Enter" && element.matches("[data-mega-section] [data-mega-trigger]")) {
      event.preventDefault();
      element.blur();
    }
  });

  container.addEventListener("click", (event) => {
    const element = event.target as HTMLElement;
    const section = sectionOf(element);
    if (!section) return;
    const button = element.closest<HTMLButtonElement>("button");
    if (!button) return;

    if (button.matches("[data-mega-goto]")) {
      options.select(Number(button.dataset.megaGoto));
      return;
    }

    if (button.matches("[data-mega-install-primal]")) {
      const upgrading = Boolean(project.codeInjection?.megaEvolution?.primalAnimations && project.codeInjection.megaEvolution.animationMove);
      section.inert = true;
      button.textContent = "Installing…";
      const animation = changedMegaAnimation(section);
      void installCodeInjectionPatch(project, async staged => {
        if (animation) await stageMegaAnimationChoice(staged, animation);
        return stagePrimalAnimations(staged);
      }).then(() => {
        options.onDirty?.();
        refresh(section, upgrading ? "Primal Reversion updated." : "Primal Alpha and Omega installed.");
      }).catch(error => fail(section, error)).finally(() => { section.inert = false; });
      return;
    }

    if (button.matches("[data-mega-install], [data-mega-install-runtime]")) {
      section.querySelectorAll<HTMLButtonElement>("[data-mega-install], [data-mega-install-runtime]").forEach((action) => { action.disabled = true; });
      button.textContent = "Installing…";
      const install = button.hasAttribute("data-mega-install-runtime")
        ? installCodeInjectionPatch(project, stageMegaRuntimeOnly).then(() => "Mega runtime ready. Choose a held item and a Mega form.")
        : installMegaContent(project, (stage) => installCodeInjectionPatch(project, stage), { animation: changedMegaAnimation(section) })
          .then((report) => `Installed ${report.forms.length} Mega Pokémon and their Mega Stones.`);
      void install.then((text) => {
        options.onDirty?.();
        statusMessages.set(project, { personalId: personalIdOf(section), text });
        options.rerender(personalIdOf(section));
      }).catch((error) => fail(section, error));
      return;
    }

    if (button.matches("[data-mega-remove]")) {
      const row = button.closest<HTMLElement>("[data-mega-route]");
      if (!row) return;
      try {
        removeMegaRoute(project, Number(row.dataset.megaRoute));
        options.onDirty?.();
        refresh(section, "Route removed. The target form is still available.");
      } catch (error) { fail(section, error); }
      return;
    }

    if (button.matches("[data-mega-add]")) {
      const row = button.closest<HTMLElement>("[data-mega-draft]");
      if (!row) return;
      const read = readRow(row);
      const { species, form } = megaFormOwner(project, personalIdOf(section));
      if (!read.trigger) { setStatus(section, read.text.trim() ? `No ${read.moveTrigger ? "move" : "item"} is called "${read.text.trim()}".` : `Choose the ${read.moveTrigger ? "move" : "held item"}.`); return; }
      if (!read.target || read.target === NEW_FORM) { setStatus(section, "Choose a target form or create one with New form…"); return; }
      try {
        const animation = read.animation === defaultMegaAnimation(species) ? undefined : read.animation;
        addMegaRoute(project, { species, sourceForm: form, trigger: read.trigger, targetForm: Number(read.target), moveTrigger: read.moveTrigger, animation });
        options.onDirty?.();
        refresh(section, `${MEGA_ANIMATION_NAMES[read.animation ?? "mega"]} added.`);
      } catch (error) { fail(section, error); }
      return;
    }

    if (button.matches("[data-mega-new-stone]")) {
      const { species } = megaFormOwner(project, personalIdOf(section));
      const pokemon = pokemonSpeciesLabel(project, species);
      const name = window.prompt(`Name of the new Mega Stone for ${pokemon} (up to 16 characters):`, `${pokemon.replace(/[^A-Za-z0-9 .'-]+/gu, "").slice(0, 12)}ite`);
      if (!name?.trim()) return;
      button.disabled = true;
      void stageCustomMegaStone(project, { name, pokemon }).then((id) => {
        options.onDirty?.();
        refresh(section, `Created ${name.trim()} (item ${id}). Pick it as the held item below; edit its description in the Item editor.`);
        const draft = section.querySelector<HTMLElement>("[data-mega-draft]");
        const input = draft?.querySelector<HTMLInputElement>("[data-mega-trigger]");
        if (draft && input && draft.querySelector<HTMLSelectElement>("[data-mega-kind]")?.value !== "move") {
          input.value = name.trim();
          const idCell = draft.querySelector<HTMLElement>(".pd-mega-id");
          if (idCell) idCell.textContent = String(id);
        }
      }).catch((error) => fail(section, error));
    }
  });
}
