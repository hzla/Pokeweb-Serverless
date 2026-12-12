import { addOverworldSpriteSlot, editablePokemonOverworldForms, overworldGrottoTargets, importPokemonOverworldSprite, pokemonOverworldSpriteSheet } from "../pokeweb/pokemonOverworldSprites";
import { pokemonSpeciesLabel } from "../pokeweb/pokemonLabels";
import type { ProjectState } from "../pokeweb/projectStore";
import { downloadOverworldSpritePng, encodeOverworldSpritePng } from "./overworldSpritePng";

export const overworldSpriteImportControls = `<details id="overworld-sprite-import">
  <summary>Custom overworld sprites</summary>
  <div class="code-injection-actions">
    <label>Species and form <select data-form disabled></select></label>
    <button class="btn" type="button" data-export disabled>Export PNG template</button>
    <button class="btn" type="button" data-import disabled>Import PNG</button>
  </div>
  <div class="code-injection-actions">
    <label>Hidden Grotto mapping <select data-grotto disabled><option>NPC only</option></select></label>
    <button class="btn" type="button" data-add-slot disabled>Add sprite slot from PNG</button>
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
  const grotto = panel.querySelector<HTMLSelectElement>("[data-grotto]")!;
  const add = panel.querySelector<HTMLButtonElement>("[data-add-slot]")!;
  const status = panel.querySelector<HTMLElement>("[data-status]")!;
  let forms: Awaited<ReturnType<typeof editablePokemonOverworldForms>> = [];
  let adding = false;
  const setBusy = (busy: boolean) => {
    select.disabled = save.disabled = upload.disabled = busy || !forms.length;
    grotto.disabled = add.disabled = busy;
  };
  const report = (reason: unknown) => { status.textContent = reason instanceof Error ? reason.message : String(reason); };

  panel.addEventListener("toggle", async () => {
    if (!panel.open || forms.length) return;
    try {
      forms = await editablePokemonOverworldForms(project);
      select.replaceChildren(...forms.map(({ species, form }) =>
        new Option(`${pokemonSpeciesLabel(project, species)} (#${species}) · Form ${form}`)));
      grotto.replaceChildren(new Option("NPC only"), ...overworldGrottoTargets(project).map(({ species, form }) =>
        new Option(`${pokemonSpeciesLabel(project, species)} (#${species}) · Form ${form}`, `${species}:${form}`)));
      setBusy(false);
    } catch (reason) { report(reason); }
  });
  select.addEventListener("change", () => { status.textContent = ""; });
  save.addEventListener("click", () => {
    try {
      const { species, form } = forms[select.selectedIndex];
      downloadOverworldSpritePng(pokemonOverworldSpriteSheet(project, species, form), `overworld-${species}-form-${form}.png`);
    } catch (reason) { report(reason); }
  });
  const chooseSheet = (newSlot: boolean) => { adding = newSlot; sheet.value = ""; sheet.click(); };
  upload.addEventListener("click", () => chooseSheet(false));
  add.addEventListener("click", () => chooseSheet(true));
  sheet.addEventListener("change", async () => {
    const file = sheet.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const artwork = await encodeOverworldSpritePng(file);
      if (adding) {
        const [species, form] = grotto.value.split(":").map(Number);
        const target = grotto.selectedIndex > 0 ? { species, form } : undefined;
        const id = await addOverworldSpriteSlot(project, artwork, file.name.replace(/\.png$/iu, ""), target);
        const mapping = target ? ` · ${pokemonSpeciesLabel(project, species)}, form ${form} (all genders)` : "";
        status.textContent = `Added ${file.name} as overworld sprite #${id}${mapping}.`;
      } else {
        const { species, form } = forms[select.selectedIndex];
        await importPokemonOverworldSprite(project, species, form, artwork);
        status.textContent = `Imported ${file.name} for ${pokemonSpeciesLabel(project, species)}, form ${form}.`;
      }
      onDirty();
      await editablePokemonOverworldForms(project);
    } catch (reason) { report(reason); }
    finally { setBusy(false); }
  });
}
