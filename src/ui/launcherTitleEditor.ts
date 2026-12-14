import { LAUNCHER_TITLE_MAX_LENGTH, normalizeLauncherTitle } from "../nds/bannerTitle";

export function renderLauncherTitleEditor(
  root: HTMLElement,
  sourceTitle: string,
  override: string | undefined,
  onSave: (title: string | undefined) => void,
): void {
  root.innerHTML = `
    <form class="launcher-title-page">
      <h1>Launcher Title</h1>
      <label class="changelog-file">
        <span>English title</span>
        <textarea rows="3" maxlength="${LAUNCHER_TITLE_MAX_LENGTH}"></textarea>
      </label>
      <div class="export-changelog-dialog__actions">
        <span role="status"></span>
        <button class="btn" type="button" data-reset>Use original</button>
        <button class="btn" type="button" data-cancel>Cancel</button>
        <button class="btn -primary" type="submit">Save</button>
      </div>
    </form>`;
  const form = root.querySelector("form")!;
  const input = form.querySelector("textarea")!;
  const cancel = form.querySelector<HTMLButtonElement>("[data-cancel]")!;
  const save = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
  const status = form.querySelector<HTMLElement>('[role="status"]')!;
  let saved = override ?? sourceTitle;
  const update = () => {
    input.setCustomValidity("");
    save.disabled = cancel.disabled = input.value === saved;
    status.textContent = save.disabled ? "" : "Unsaved changes";
  };
  input.value = saved;
  update();
  input.addEventListener("input", update);
  form.querySelector("[data-reset]")!.addEventListener("click", () => {
    input.value = sourceTitle;
    update();
    input.focus();
  });
  cancel.addEventListener("click", () => {
    input.value = saved;
    update();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    let title: string | undefined;
    try {
      if (input.value !== sourceTitle) title = normalizeLauncherTitle(input.value) || undefined;
    } catch (error) {
      input.setCustomValidity(error instanceof Error ? error.message : String(error));
      input.reportValidity();
      return;
    }
    onSave(title === sourceTitle ? undefined : title);
    saved = title ?? sourceTitle;
    input.value = saved;
    update();
    status.textContent = "Saved";
  });
}
