import { typeNamesForProject } from "../pokeweb/constants";
import { supportsDexAreas } from "../pokeweb/dexAreaModel";
import { downloadBytes } from "../pokeweb/fileSystemModel";
import { typeIconImage } from "../pokeweb/gen5UiImages";
import { pokemonSpeciesLabel } from "../pokeweb/pokemonLabels";
import { updatePokemonField } from "../pokeweb/pokemonModel";
import {
  dexDisplayText, dexEntryText, dexForms, dexNumber, dexNumericDimension, exportDexText, getDexPortrait, setDexDimension, setDexEntryText, setDexName,
  type DexTextLine,
} from "../pokeweb/pokedexEntries";
import { loadDexScreenAssets, renderDexInfoScreen, type DexRgb, type DexScreenAssets } from "../pokeweb/pokedexGraphics";
import { copyDexFootprint, importDexFootprint, readDexFootprint } from "../pokeweb/pokedexFootprint";
import { dexGame, dexRows, loadDexArchives, regionalDexResources, regionalDexRows, saveRegionalDex, VICTINI, type DexRow } from "../pokeweb/pokedexRoster";
import { getPokemonIconThumbnail, type RgbaImageData } from "../pokeweb/pokemonSpriteModel";
import { decodeRecord, type ProjectState } from "../pokeweb/projectStore";
import { escapeHtml } from "./dom";
import { observeNearViewport } from "./nearViewport";
import { installPokemonCryPanel, renderPokemonCryPanel } from "./pokemonCryEditor";
import { installSearchablePicker } from "./searchablePicker";
import "../styles/pokedex.css";

type View = "regional" | "national";
type State = { view: View; species: number; form: number; search: string };
const states = new WeakMap<ProjectState, State>();
const FIELD_LABELS = { name: "Name", category: "Category", description: "Flavor text", height: "Height shown", weight: "Weight shown" };
type Options = { onDirty: () => void; openArea?: (species: number) => void };

export async function renderPokedexEditor(project: ProjectState, root: HTMLElement, options: Options): Promise<(() => void) | undefined> {
  root.innerHTML = '<div class="encounter-data pokedex-data" id="pokedex-data"><section class="md-detail"><p role="status">Loading the Pokédex…</p></section></div>';
  // BW2's own list rows, grid, entry page and font (pokedexGraphics.ts); BW1, or a ROM without them, keeps the theme's.
  const gameArt = loadDexScreenAssets(project).then(async (assets) => {
    if (!assets) return undefined;
    const { installGameFonts } = await import("../mastersheetViewer/gameFonts");
    return { assets, fonts: await installGameFonts(project) };
  }).catch(() => undefined);
  let bytes: Uint8Array | undefined;
  let loaded: Awaited<typeof gameArt>;
  try { [bytes, loaded] = await Promise.all([loadDexArchives(project), gameArt]); }
  catch (error) {
    if (root.isConnected) root.innerHTML = `<div class="encounter-data pokedex-data" id="pokedex-data"><section class="md-detail"><p role="alert">${escapeHtml(errorText(error))}</p></section></div>`;
    return;
  }
  if (!root.isConnected) return;
  const game = dexGame(project, bytes);
  const rows = dexRows(project);
  const byId = new Map(rows.map((row) => [row.species, row]));
  const name = (species: number) => pokemonSpeciesLabel(project, species);
  let saved = regionalDexRows(rows).map(({ species }) => species);
  let rosterEditable = false;
  try { rosterEditable = Boolean(game && regionalDexResources(project)); } catch { /* Show available entries. */ }
  const state = states.get(project) ?? { view: "regional", species: saved[1] ?? rows[0]?.species ?? 1, form: 0, search: "" };
  if (state.view === "regional" && saved.length && !saved.includes(state.species)) {
    state.species = saved[1] ?? VICTINI;
    state.form = 0;
  }
  states.set(project, state);
  let draft = rosterEditable ? saved.slice() : undefined;
  let dragging: number | undefined;
  let busy = false;
  const art: DexScreenAssets | undefined = loaded?.assets;
  let paintScreen: (() => void) | undefined;
  const typeIcons = new Map<number, RgbaImageData | undefined>();

  root.innerHTML = `
    <div class="encounter-data pokedex-data" id="pokedex-data">
      <aside class="md-list dex-list" aria-label="Pokédex">
        <div class="md-filters">
          <div class="dex-switch" role="tablist" aria-label="Pokédex">
            <button class="uv-tab" type="button" role="tab" aria-controls="dex-rows" data-dex-view="regional">Regional</button>
            <button class="uv-tab" type="button" role="tab" aria-controls="dex-rows" data-dex-view="national">National</button>
          </div>
          <input class="md-search" data-dex-search type="search" value="${escapeHtml(state.search)}" placeholder="Search Pokémon or number" autocomplete="off" spellcheck="false" aria-label="Search Pokémon or number">
          <div class="dex-roster-tools" ${rosterEditable ? "" : "hidden"}>
            <div class="dex-add-controls">
              <div class="dex-add-picker">
                <input class="md-search" data-dex-add type="search" placeholder="Add a Pokémon…" autocomplete="off" spellcheck="false" aria-label="Add a Pokémon to the regional Pokédex">
                <div class="dex-add-options" id="dex-add-options" role="listbox" aria-label="Pokémon available to add" hidden></div>
              </div>
              <label class="dex-add-position">Insert at
                <input class="md-search" data-dex-add-position type="number" min="1" step="1" aria-label="Insert at regional number">
              </label>
            </div>
            <div class="dex-tool-actions">
              <button class="btn sm -primary" type="button" data-dex-apply disabled>Apply roster</button>
              <button class="btn sm" type="button" data-dex-discard disabled>Discard changes</button>
            </div>
          </div>
        </div>
        <div class="md-rows dex-rows" id="dex-rows" role="listbox" aria-label="Pokémon" tabindex="0"></div>
      </aside>
      <section class="md-detail dex-detail" aria-label="Pokédex entry"></section>
    </div>`;
  const page = root.querySelector<HTMLElement>("#pokedex-data")!;
  if (loaded) {
    const url = (image: RgbaImageData) => {
      const canvas = document.createElement("canvas");
      return drawDexImage(canvas, image) ? `url("${canvas.toDataURL()}")` : "none";
    };
    const color = ([r, g, b]: DexRgb) => `rgb(${r} ${g} ${b})`;
    const { rows: rowArt, ground, text } = loaded.assets.list;
    for (const [property, value] of [
      ["--dex-row", url(rowArt.normal)], ["--dex-row-hover", url(rowArt.hover)], ["--dex-row-on", url(rowArt.selected)], ["--dex-ground", url(ground)],
      ["--dex-ink", color(text.letter)], ["--dex-shadow", color(text.shadow)], ["--dex-ink-on", color(text.selectedLetter)], ["--dex-shadow-on", color(text.selectedShadow)],
    ]) page.style.setProperty(property, value);
    page.classList.add("-art");
    page.classList.toggle("-game-font", loaded.fonts);
  }
  const list = page.querySelector<HTMLElement>(".dex-rows")!;
  const detail = page.querySelector<HTMLElement>(".dex-detail")!;
  const search = page.querySelector<HTMLInputElement>("[data-dex-search]")!;
  const addSearch = page.querySelector<HTMLInputElement>("[data-dex-add]")!;
  const addPosition = page.querySelector<HTMLInputElement>("[data-dex-add-position]")!;
  const addOptions = page.querySelector<HTMLElement>("#dex-add-options")!;
  const applyButton = page.querySelector<HTMLButtonElement>("[data-dex-apply]")!;
  const discardButton = page.querySelector<HTMLButtonElement>("[data-dex-discard]")!;
  const addChoices: { species: number; label: string; search: string }[] = [];
  const viewButtons = [...page.querySelectorAll<HTMLButtonElement>("[data-dex-view]")];
  let status: HTMLElement | undefined;

  const pageActions = document.getElementById("page-actions");
  if (pageActions) {
    pageActions.innerHTML = `
      <button class="btn" type="button" data-dex-export="regional" ${saved.length ? "" : "disabled"}>Export regional .txt</button>
      <button class="btn" type="button" data-dex-export="national" ${rows.length ? "" : "disabled"}>Export national .txt</button>`;
    pageActions.querySelectorAll<HTMLButtonElement>("[data-dex-export]").forEach((button) => button.addEventListener("click", () => {
      const mode = button.dataset.dexExport === "national" ? "national" : "regional";
      const base = project.session.romName.replace(/[^\p{L}\p{N}._-]+/gu, "-");
      downloadBytes(new TextEncoder().encode(exportDexText(project, game, mode)), `${base}-${mode}-pokedex.txt`);
      showStatus(`${mode === "regional" ? "Regional" : "National"} Pokédex exported.`);
    }));
  }

  const showStatus = (message: string, error = false) => {
    if (!status) return;
    status.textContent = message;
    status.hidden = !message;
    status.classList.toggle("-error", error);
  };
  const currentIds = () => draft ?? saved;
  const numberFor = (species: number) => {
    if (!draft) return byId.get(species)?.regional;
    const n = draft.indexOf(species);
    return n < 0 ? undefined : n;
  };
  const digits = (number: number | undefined) => number === undefined ? "—" : String(number).padStart(3, "0");
  const optionsFor = (choices: DexRow[], placeholder: string) => `<option value="">${placeholder}</option>` +
    choices.map(({ species, national }) => `<option value="${species}">${dexNumber(national)} ${escapeHtml(name(species))}</option>`).join("");
  const normalizeSearch = (value: string) => value.toLocaleLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

  installSearchablePicker(addSearch, addOptions, addChoices, {
    matches: (choice, query) => choice.search.includes(normalizeSearch(query)),
    select: ({ species }) => addToRoster(species),
    selectSingleMatch: true,
    emptyMessage: "No matching Pokémon to add.",
  });

  function select(species: number): void {
    state.species = species;
    state.form = 0;
    list.querySelectorAll<HTMLElement>("[data-dex-select]").forEach((item) => {
      const selected = Number(item.dataset.dexSelect) === species;
      item.classList.toggle("is-selected", selected);
      item.setAttribute("aria-selected", String(selected));
    });
    showStatus("");
    renderDetail();
  }

  function renderList(): void {
    const term = state.search.trim().toLocaleLowerCase();
    const visible = (state.view === "national" ? rows : currentIds().map((id) => byId.get(id)!)).filter(({ species, national }) =>
      name(species).toLocaleLowerCase().includes(term) || digits(numberFor(species)).includes(term) || digits(national).includes(term));
    list.innerHTML = visible.length ? visible.map(({ species, national }) => {
      const shown = state.view === "regional" ? numberFor(species) : national;
      const draggable = draft && state.view === "regional" && species !== VICTINI && !busy;
      const selected = species === state.species;
      return `<div class="md-row dex-row${selected ? " is-selected" : ""}" role="option" aria-selected="${selected}" data-dex-select="${species}" ${draggable ? 'draggable="true"' : ""}>
        <span class="dex-row-icon" data-dex-icon="${species}" aria-hidden="true"></span>
        <span class="md-row-id dex-row-number">${digits(shown)}</span>
        <span class="md-row-name dex-row-name">${escapeHtml(name(species))}</span>
      </div>`;
    }).join("") : '<p class="dex-empty">No matching Pokémon.</p>';
  }

  function renderTools(): void {
    for (const button of viewButtons) button.setAttribute("aria-selected", String(button.dataset.dexView === state.view));
    if (!draft) return;
    const changed = draft.length !== saved.length || draft.some((species, index) => species !== saved[index]);
    addSearch.disabled = busy;
    addPosition.disabled = busy;
    addPosition.max = String(draft.length);
    addPosition.placeholder = digits(draft.length);
    applyButton.disabled = busy;
    discardButton.disabled = busy || !changed;
    applyButton.textContent = busy ? "Applying…" : "Apply roster";
    addChoices.length = 0;
    const members = new Set(draft);
    for (const { species, national } of rows) {
      if (members.has(species)) continue;
      const label = `${name(species)} · ${dexNumber(national)}`;
      addChoices.push({ species, label, search: normalizeSearch(label) });
    }
  }

  function repaint(): void { renderTools(); renderList(); renderDetail(); }

  function textControl(line: DexTextLine, index: number, label = FIELD_LABELS[line.field]): string {
    const attributes = `data-dex-line="${index}" aria-label="${escapeHtml(label)}${line.shared ? " (shared with the base form)" : ""}" ${game ? "" : "readonly"}`;
    return line.field === "description"
      ? `<textarea rows="3" wrap="off" ${attributes}>${escapeHtml(line.value.replaceAll("\\n", "\n"))}</textarea>`
      : `<input ${attributes} value="${escapeHtml(line.value)}">`;
  }

  function formRow(label: string, control: string): string {
    return `<span class="md-label">${label}</span><div class="md-value">${control}</div>`;
  }

  /** One note under a group of fields instead of a hint on each: "Shared with the base form: name and category." */
  function sharedNote(labels: string[]): string {
    if (!labels.length) return "";
    const list = labels.length > 1 ? `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}` : labels[0];
    return `<p class="dex-note">Shared with the base form: ${escapeHtml(list.toLowerCase())}.</p>`;
  }

  function renderDetail(): void {
    paintScreen = undefined;
    const row = byId.get(state.species);
    if (!row) {
      detail.innerHTML = '<article class="dex-card"><p class="dex-empty">Select a Pokémon.</p></article>';
      status = undefined;
      return;
    }
    const { species, national } = row;
    const forms = dexForms(project, species);
    const form = forms[state.form] ?? forms[0];
    const personal = decodeRecord(project, "personal", form.personalId).raw;
    const typeNames = typeNamesForProject(project);
    const primary = game ? dexEntryText(project, game, species, form.form) : [];
    const localized = game ? dexEntryText(project, game, species, form.form, true) : [];
    const allLines = [...primary, ...localized];
    const line = (field: DexTextLine["field"]) => primary.find((item) => item.field === field);
    const regional = numberFor(species);
    const disabled = busy ? "disabled" : "";
    const showArea = supportsDexAreas(project) && Boolean(options.openArea);
    let footprint: ReturnType<typeof readDexFootprint> | undefined;
    let footprintError = "";
    try { footprint = readDexFootprint(project, species, form.form); }
    catch (error) { footprintError = errorText(error); }
    const readonly = game ? "" : "readonly";

    const dimension = (field: "height" | "weight") => {
      const units = dexNumericDimension(project, form, field);
      const label = field === "height" ? "Height" : "Weight";
      const shown = line(field);
      return formRow(label, `<input type="number" step="0.1" min="0.1" max="6553.5" data-dex-dimension="${field}" aria-label="${label} in ${field === "height" ? "metres" : "kilograms"}" value="${units === undefined ? "" : (units / 10).toFixed(1)}" ${readonly}>
        <span class="md-unit">${field === "height" ? "m" : "kg"}</span>
        ${shown ? textControl(shown, allLines.indexOf(shown), `${label} as the game shows it`) : ""}`);
    };
    const types = (["type_1", "type_2"] as const).map((field, index) => formRow(`Type ${index + 1}`, `<select data-dex-type="${field}" aria-label="Type ${index + 1}" ${game && personal ? "" : "disabled"}>${typeNames.map((label, id) =>
      `<option value="${id}" ${id === personal?.[field] ? "selected" : ""}>${escapeHtml(label)}</option>`).join("")}</select>`)).join("");
    const rosterControls = draft && species !== VICTINI
      ? regional === undefined
        ? `<button class="btn sm" type="button" data-dex-add-current ${disabled}>Add to the regional roster</button>`
        : `<input type="number" min="1" max="${draft.length - 1}" value="${regional}" data-dex-position aria-label="Regional number" ${disabled}>
          <button class="btn sm" type="button" data-dex-move ${disabled}>Move</button>
          <button class="btn sm" type="button" data-dex-remove ${disabled}>Remove from roster</button>`
      : "";

    detail.innerHTML = `
      <article class="dex-card">
        <p class="dex-status" role="status" hidden></p>
        <div class="dex-head">
          <figure class="dex-screen${art ? "" : " -plain"}">
            ${art ? '<canvas width="256" height="168" data-dex-screen role="img"></canvas>' : `<div class="dex-sprite"><canvas data-dex-portrait role="img" hidden></canvas></div>`}
            <figcaption class="description-preview-warnings" data-dex-warnings role="status"></figcaption>
          </figure>
          <div class="dex-side">
            <div class="md-form dex-facts">
              ${formRow("Regional no.", rosterControls || `<span class="dex-fact">${regional === undefined ? "Not in the regional Pokédex" : digits(regional)}</span>`)}
              ${formRow("National no.", `<span class="dex-fact">${digits(national)}</span>`)}
              ${forms.length > 1 ? formRow("Form", `<select data-dex-form aria-label="Form">${forms.map(({ form: id, name: label }) => `<option value="${id}" ${id === form.form ? "selected" : ""}>${escapeHtml(label)}</option>`).join("")}</select>`) : ""}
              ${art ? "" : formRow("Types", `<span class="dex-types" data-dex-types></span>`)}
              ${showArea ? `<span class="md-label"></span><div class="md-value"><button type="button" class="btn sm" data-dex-area>Edit Pokédex areas</button></div>` : ""}
            </div>
            <section>
              <div class="section-bar">Entry</div>
              <div class="md-form">
                ${formRow("Name", `<input data-dex-name aria-label="Name${form.form ? " (shared with the base form)" : ""}" value="${escapeHtml(name(species))}" ${readonly}>`)}
                ${line("category") ? formRow("Category", textControl(line("category")!, allLines.indexOf(line("category")!))) : ""}
                ${line("description") ? formRow("Flavor text", textControl(line("description")!, allLines.indexOf(line("description")!))) : ""}
              </div>
              ${sharedNote([...(form.form ? ["Name"] : []), ...(["category", "description"] as const).filter((field) => line(field)?.shared).map((field) => FIELD_LABELS[field])])}
            </section>
          </div>
        </div>
        ${game ? "" : '<p class="dex-note">This ROM\'s Pokédex layout isn\'t recognised, so the entry is read-only.</p>'}
        <div class="md-grid dex-sections">
          <section>
            <div class="section-bar">Types and size</div>
            <div class="md-form">
              ${types}
              ${dimension("height")}
              ${dimension("weight")}
            </div>
            ${form.sharedPersonal ? sharedNote(["Types", "measurements"]) : sharedNote((["height", "weight"] as const).filter((field) => line(field)?.shared).map((field) => FIELD_LABELS[field]))}
          </section>
          <section>
            <div class="section-bar">Footprint</div>
            <div class="md-form">
              ${footprint ? `
                ${formRow("Image", `<canvas class="dex-footprint" width="16" height="16" data-dex-edit-footprint role="img" aria-label="Footprint"></canvas>${footprint.shared ? `<span class="md-unit">${form.form ? "Shared with the base form" : "Shared across forms"}</span>` : ""}`)}
                ${game ? formRow("Replace", `<label class="btn sm dex-upload">Import 16 × 16 PNG<input data-dex-png type="file" accept="image/png" hidden></label>`) : ""}
                ${game ? formRow("Copy from", `<select data-dex-copy aria-label="Copy the footprint of another Pokémon">${optionsFor(rows.filter(({ species: id }) => id !== species), "Choose a Pokémon…")}</select>`) : ""}`
                : formRow("Image", `<span class="dex-note">${escapeHtml(footprintError)}</span>`)}
            </div>
          </section>
        </div>
        <details class="dex-more dex-cry"><summary>Cry</summary>${renderPokemonCryPanel(form.personalId)}</details>
        ${localized.length ? `<details class="dex-more dex-languages"><summary>Other languages</summary>
          ${[...new Set(localized.map(({ language }) => language))].map((language) => `<section>
            <h3>${escapeHtml(language)}</h3>
            <div class="md-form">
              ${localized.filter((item) => item.language === language).map((item) => formRow(FIELD_LABELS[item.field], textControl(item, allLines.indexOf(item), `${language} ${FIELD_LABELS[item.field].toLowerCase()}`))).join("")}
            </div>
            ${sharedNote(localized.filter((item) => item.language === language && item.shared).map((item) => FIELD_LABELS[item.field]))}
          </section>`).join("")}
        </details>` : ""}
      </article>`;
    status = detail.querySelector<HTMLElement>(".dex-status")!;

    const portrait = getDexPortrait(project, form);
    const warnings = detail.querySelector<HTMLElement>("[data-dex-warnings]")!;
    const canvas = detail.querySelector<HTMLCanvasElement>("[data-dex-screen]");
    const nameInput = detail.querySelector<HTMLInputElement>("[data-dex-name]")!;
    const valueOf = (field: DexTextLine["field"]) => {
      const item = line(field);
      if (!item) return "";
      return (detail.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-dex-line="${allLines.indexOf(item)}"]`)?.value ?? item.value).replace(/\r\n?|\n/gu, "\\n");
    };
    const shownNumber = () => state.view === "regional" && regional !== undefined ? regional : national;

    if (canvas && art) {
      const assets = art;
      paintScreen = () => {
        const typeIds = personal ? [...new Set([personal.type_1, personal.type_2])] : [];
        const icons = typeIds.flatMap((type) => {
          if (!typeIcons.has(type)) {
            try { typeIcons.set(type, typeIconImage(project, type)); } catch { typeIcons.set(type, undefined); }
          }
          return typeIcons.get(type) ?? [];
        });
        const fallbackDimension = (field: "height" | "weight") => {
          const units = dexNumericDimension(project, form, field);
          return units ? `${(units / 10).toFixed(1)} ${field === "height" ? "m" : "kg"}` : "";
        };
        const result = renderDexInfoScreen(assets, {
          number: digits(shownNumber()),
          name: nameInput.value,
          category: valueOf("category"),
          height: valueOf("height") || fallbackDimension("height"),
          weight: valueOf("weight") || fallbackDimension("weight"),
          description: valueOf("description"),
          sprite: portrait && { image: portrait.image, mirror: portrait.mirror, scale: portrait.thumbnail ? 2 : 1 },
          types: icons,
          footprint: footprint && { width: footprint.width, height: footprint.height, pixels: footprint.data },
        });
        const context = canvas.getContext("2d");
        if (!context) return;
        const frame = context.createImageData(result.width, result.height);
        frame.data.set(result.rgba);
        context.putImageData(frame, 0, 0);
        canvas.setAttribute("aria-label", `${dexDisplayText(nameInput.value)}'s Pokédex entry as the game shows it: ${dexDisplayText(valueOf("category"))}. ${dexDisplayText(valueOf("description"))}`);
        warnings.textContent = result.warnings.join(" ");
      };
      paintScreen();
    } else {
      const portraitCanvas = detail.querySelector<HTMLCanvasElement>("[data-dex-portrait]");
      if (portrait && portraitCanvas && drawDexImage(portraitCanvas, portrait.image)) {
        portraitCanvas.style.width = `${portrait.image.width * (portrait.thumbnail ? 4 : 2)}px`;
        portraitCanvas.classList.toggle("-mirrored", portrait.mirror);
        portraitCanvas.setAttribute("aria-label", `${name(species)} sprite`);
        portraitCanvas.hidden = false;
      }
      const typeSlot = detail.querySelector<HTMLElement>("[data-dex-types]");
      if (typeSlot && personal) {
        typeSlot.innerHTML = [...new Set([personal.type_1, personal.type_2])].map((type) => typeNames[type]).filter(Boolean)
          .map((type) => `<span class="type-plate sm -${type!.toLowerCase().replace(/[^a-z0-9-]/gu, "")}">${escapeHtml(type!)}</span>`).join("");
      }
    }
    const footprintCanvas = detail.querySelector<HTMLCanvasElement>("[data-dex-edit-footprint]");
    if (footprint && footprintCanvas) drawDexImage(footprintCanvas, { width: footprint.width, height: footprint.height, pixels: footprint.data });

    detail.oninput = (event) => {
      const input = event.target;
      if (!game || busy || !(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return;
      if (input.dataset.dexName !== undefined || input.dataset.dexLine !== undefined) paintScreen?.();
    };
    const panel = detail.querySelector<HTMLElement>("[data-pokemon-cry-panel]")!;
    detail.querySelector(".dex-cry")?.addEventListener("toggle", (event) => {
      if ((event.currentTarget as HTMLDetailsElement).open && !panel.dataset.installed) {
        panel.dataset.installed = "true";
        void installPokemonCryPanel(panel, project, form.personalId, { onDirty: options.onDirty, readOnly: !game });
      }
    });

    detail.onkeydown = (event) => {
      if (event.key !== "Enter" || (event.target as HTMLInputElement).dataset.dexPosition === undefined) return;
      event.preventDefault();
      detail.querySelector<HTMLButtonElement>("[data-dex-move]")?.click();
    };
    detail.onchange = (event) => {
      const input = event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
      const { dataset, value } = input;
      try {
        if (busy) { renderDetail(); return; }
        if (dataset.dexForm !== undefined) { state.form = Number(value); renderDetail(); return; }
        if (!game) return;
        if (dataset.dexPng !== undefined) {
          const file = (input as HTMLInputElement).files?.[0];
          if (!file || !confirmShared(footprint?.shared)) return;
          void readPng(file).then((image) => {
            if (!root.isConnected) return;
            importDexFootprint(project, species, form.form, image);
            options.onDirty();
            if (state.species === species && state.form === form.form) renderDetail();
            showStatus("Footprint updated.");
          }).catch((error) => showStatus(errorText(error), true));
          return;
        }
        if (dataset.dexCopy !== undefined) {
          if (!value || !confirmShared(footprint?.shared)) { input.value = ""; return; }
          copyDexFootprint(project, species, form.form, Number(value));
        } else if (dataset.dexName !== undefined) {
          if (form.form && !confirmShared(true)) { input.value = name(species); paintScreen?.(); return; }
          setDexName(project, form, value);
          renderList();
          renderTools();
          input.value = name(species);
        } else if (dataset.dexDimension === "height" || dataset.dexDimension === "weight") {
          if (form.sharedPersonal && !confirmShared(true)) { renderDetail(); return; }
          setDexDimension(project, game, form, dataset.dexDimension, value);
          const refreshed = dexEntryText(project, game, species, form.form);
          primary.forEach((before, index) => {
            const after = refreshed.find((item) => item.field === before.field);
            if (after && after.value !== before.value) {
              before.value = after.value;
              detail.querySelector<HTMLInputElement>(`[data-dex-line="${index}"]`)!.value = after.value;
            }
          });
        } else if (dataset.dexType) {
          if (form.sharedPersonal && !confirmShared(true)) { renderDetail(); return; }
          updatePokemonField(project, form.personalId, "personal", dataset.dexType, typeNames[Number(value)]);
          options.onDirty();
          renderDetail();
          showStatus("Entry updated.");
          return;
        } else if (dataset.dexLine !== undefined) {
          const item = allLines[Number(dataset.dexLine)];
          if (!confirmShared(item.shared)) { input.value = item.field === "description" ? item.value.replaceAll("\\n", "\n") : item.value; paintScreen?.(); return; }
          setDexEntryText(project, item, value);
          item.value = value.replace(/\r\n?|\n/gu, "\\n");
        } else return;
        options.onDirty();
        if (dataset.dexCopy !== undefined) renderDetail();
        else paintScreen?.();
        showStatus("Entry updated.");
      } catch (error) {
        paintScreen?.();
        showStatus(errorText(error), true);
      }
    };
  }

  function move(species: number, position: number): void {
    if (!draft || busy || species === VICTINI || position < 1) return;
    const old = draft.indexOf(species);
    if (old < 1 || old === position) return;
    draft.splice(old, 1);
    draft.splice(position, 0, species);
    repaint();
  }

  function addToRoster(species: number): void {
    if (!draft || busy || !byId.has(species) || draft.includes(species) || !addPosition.reportValidity()) return;
    const position = addPosition.value === "" ? draft.length : addPosition.valueAsNumber;
    draft.splice(position, 0, species);
    addSearch.value = "";
    if (state.species !== species) { state.species = species; state.form = 0; }
    repaint();
    const selector = `[data-dex-select="${species}"]`;
    let item = list.querySelector(selector);
    if (!item && state.search) {
      search.value = state.search = "";
      renderList();
      item = list.querySelector(selector);
    }
    item?.scrollIntoView({ block: "nearest" });
    showStatus(`${name(species)} added at ${dexNumber(position)}.`);
  }

  function removeFromRoster(species: number): void {
    if (!draft || busy) return;
    const position = draft.indexOf(species);
    if (position < 1) return;
    if (draft.length <= 2) { showStatus("Keep at least one numbered Pokémon in the regional roster.", true); return; }
    draft.splice(position, 1);
    if (state.view === "regional" && state.species === species) {
      state.species = draft[Math.min(position, draft.length - 1)];
      state.form = 0;
    }
    repaint();
  }

  page.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const option = target.closest<HTMLElement>("[data-dex-select]");
    if (option && list.contains(option)) {
      if (!busy) select(Number(option.dataset.dexSelect));
      return;
    }
    const button = target.closest<HTMLButtonElement>("button");
    if (!button || busy) return;
    const data = button.dataset;
    if (data.dexView === "regional" || data.dexView === "national") {
      state.view = data.dexView;
      if (state.view === "regional" && !currentIds().includes(state.species)) {
        state.species = currentIds()[1] ?? VICTINI;
        state.form = 0;
      }
      repaint();
    } else if (data.dexArea !== undefined) options.openArea?.(state.species);
    else if (data.dexDiscard !== undefined) {
      draft = saved.slice();
      addSearch.value = "";
      addPosition.value = "";
      if (state.view === "regional" && !saved.includes(state.species)) { state.species = saved[1]; state.form = 0; }
      repaint();
    }
    else if (data.dexMove !== undefined) {
      const input = detail.querySelector<HTMLInputElement>("[data-dex-position]");
      const position = Number(input?.value);
      if (!draft || !Number.isInteger(position) || position < 1 || position >= draft.length) {
        showStatus("Choose an existing regional number from 001 onward.", true);
        return;
      }
      showStatus("");
      move(state.species, position);
    }
    else if (data.dexRemove !== undefined) removeFromRoster(state.species);
    else if (data.dexAddCurrent !== undefined) addToRoster(state.species);
    else if (data.dexApply !== undefined && draft && !busy) {
      const next = draft.slice();
      busy = true;
      repaint();
      detail.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement | HTMLTextAreaElement>("input, button, select, textarea").forEach((input) => { input.disabled = true; });
      void saveRegionalDex(project, next, bytes).then((changed) => {
        saved = next;
        saved.forEach((id, index) => { byId.get(id)!.regional = index; });
        const updated = new Set(saved);
        for (const row of rows) if (!updated.has(row.species)) row.regional = undefined;
        if (changed) options.onDirty();
        busy = false;
        if (root.isConnected) repaint();
        showStatus(changed ? "Regional roster applied." : "The regional roster is unchanged.");
      }).catch((error) => {
        busy = false;
        if (root.isConnected) repaint();
        showStatus(errorText(error), true);
      });
    }
  });
  search.addEventListener("input", () => { state.search = search.value; renderList(); });
  list.addEventListener("dragstart", (event) => {
    const from = (event.target as HTMLElement).closest<HTMLElement>("[draggable=true]");
    if (from && event.dataTransfer) {
      dragging = Number(from.dataset.dexSelect);
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", String(dragging));
    }
  });
  list.addEventListener("dragover", (event) => {
    if (dragging === undefined || !(event.target as HTMLElement).closest("[draggable=true]")) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  });
  list.addEventListener("drop", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[draggable=true]");
    if (target && draft && dragging !== undefined) {
      event.preventDefault();
      move(dragging, draft.indexOf(Number(target.dataset.dexSelect)));
    }
    dragging = undefined;
  });
  list.addEventListener("dragend", () => { dragging = undefined; });
  list.addEventListener("keydown", (event) => {
    if (busy || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    event.preventDefault();
    const items = [...list.querySelectorAll<HTMLElement>("[data-dex-select]")];
    const at = items.findIndex((item) => Number(item.dataset.dexSelect) === state.species);
    const next = items[Math.min(items.length - 1, Math.max(0, at + (event.key === "ArrowDown" ? 1 : -1)))];
    if (next) { select(Number(next.dataset.dexSelect)); next.scrollIntoView({ block: "nearest" }); }
  });
  repaint();
  list.querySelector(".is-selected")?.scrollIntoView({ block: "center" });

  if (!project.narcs.pokemon_icons) return;
  const icons = new Map<number, RgbaImageData | undefined>();
  return observeNearViewport(list, "[data-dex-icon]", (slot) => {
    const species = Number(slot.dataset.dexIcon);
    if (!icons.has(species)) {
      let image: RgbaImageData | undefined;
      try { image = getPokemonIconThumbnail(project, species, 0); }
      catch { /* The row remains usable when an icon is missing. */ }
      icons.set(species, image);
    }
    const image = icons.get(species);
    if (!image) return;
    const canvas = document.createElement("canvas");
    if (drawDexImage(canvas, image)) slot.append(canvas);
  });
}

function drawDexImage(canvas: HTMLCanvasElement, image: RgbaImageData): boolean {
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d");
  if (!context) return false;
  const frame = context.createImageData(image.width, image.height);
  frame.data.set(image.pixels);
  context.putImageData(frame, 0, 0);
  return true;
}

function confirmShared(shared: boolean | undefined): boolean {
  return !shared || window.confirm("Apply this change to the base form and any forms that share this field?");
}

async function readPng(file: File): Promise<ImageData> {
  const signature = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (![137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => signature[index] === byte)) throw new Error("Choose a PNG image.");
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width !== 16 || bitmap.height !== 16) throw new Error("Choose a 16 × 16 PNG.");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 16;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image decoding is unavailable.");
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, 16, 16);
  } finally { bitmap.close(); }
}

function errorText(error: unknown): string { return error instanceof Error ? error.message : String(error); }

