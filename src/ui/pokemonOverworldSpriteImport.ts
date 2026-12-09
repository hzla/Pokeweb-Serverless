import { editablePokemonOverworldForms, importPokemonOverworldSprite, pokemonOverworldSpriteSheet } from "../pokeweb/pokemonOverworldSprites";
import { pokemonSpeciesLabel } from "../pokeweb/pokemonLabels";
import type { ProjectState } from "../pokeweb/projectStore";
import { downloadOverworldSpritePng, encodeOverworldSpritePng } from "./overworldSpritePng";

export const overworldSpriteImportControls = `<details id="overworld-sprite-import">
  <summary>Custom overworld sprites</summary>
  <div class="code-injection-actions">
    <label>Species and form <select data-form disabled></select></label>
    <button class="btn" type="button" data-export disabled>Export PNG template</button>
    <button class="btn" type="button" data-import disabled>Import PNG</button>
    <input type="file" accept="image/png,.png" data-sheet hidden>
  </div>
  <p>One sheet covers all genders of this form. Use 64×128 or 128×256 pixels, with idle and step columns and rows facing up, down, left and right. Use up to 15 opaque colors plus transparency.</p>
  <div class="code-injection-note" data-status role="status"></div>
</details>`;

export function attachOverworldSpriteImport(project: ProjectState, panel: HTMLDetailsElement, onDirty: () => void): void {
  const select = panel.querySelector<HTMLSelectElement>("[data-form]")!;
  const sheet = panel.querySelector<HTMLInputElement>("[data-sheet]")!;
  const save = panel.querySelector<HTMLButtonElement>("[data-export]")!;
  const upload = panel.querySelector<HTMLButtonElement>("[data-import]")!;
  const status = panel.querySelector<HTMLElement>("[data-status]")!;
  let forms: Awaited<ReturnType<typeof editablePokemonOverworldForms>> = [];
  const setBusy = (busy: boolean) => { select.disabled = save.disabled = upload.disabled = busy; };
  const report = (reason: unknown) => { status.textContent = reason instanceof Error ? reason.message : String(reason); };

  panel.addEventListener("toggle", async () => {
    if (!panel.open || forms.length) return;
    try {
      forms = await editablePokemonOverworldForms(project);
      select.replaceChildren(...forms.map(({ species, form }) =>
        new Option(`${pokemonSpeciesLabel(project, species)} (#${species}) · Form ${form}`)));
      setBusy(!forms.length);
    } catch (reason) { report(reason); }
  });
  select.addEventListener("change", () => { status.textContent = ""; });
  save.addEventListener("click", () => {
    try {
      const { species, form } = forms[select.selectedIndex];
      downloadOverworldSpritePng(pokemonOverworldSpriteSheet(project, species, form), `overworld-${species}-form-${form}.png`);
    } catch (reason) { report(reason); }
  });
  upload.addEventListener("click", () => { sheet.value = ""; sheet.click(); });
  sheet.addEventListener("change", async () => {
    const file = sheet.files?.[0];
    if (!file) return;
    const { species, form } = forms[select.selectedIndex];
    setBusy(true);
    try {
      const artwork = await encodeOverworldSpritePng(file);
      await importPokemonOverworldSprite(project, species, form, artwork);
      onDirty();
      await editablePokemonOverworldForms(project);
      status.textContent = `Imported ${file.name} for ${pokemonSpeciesLabel(project, species)}, form ${form}.`;
    } catch (reason) { report(reason); }
    finally { setBusy(false); }
  });
}
