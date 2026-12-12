import { LAUNCHER_TITLE_MAX_LENGTH, normalizeLauncherTitle } from "../nds/bannerTitle";

export function showLauncherTitleDialog(
  sourceTitle: string,
  override: string | undefined,
  onSave: (title: string | undefined) => void,
): void {
  const dialog = document.createElement("dialog");
  dialog.className = "export-changelog-dialog__panel launcher-title-dialog";
  dialog.setAttribute("aria-labelledby", "launcher-title-heading");
  dialog.innerHTML = `
    <form>
      <h2 id="launcher-title-heading">Launcher title</h2>
      <label class="changelog-file">
        <span>English title</span>
        <textarea rows="3" maxlength="${LAUNCHER_TITLE_MAX_LENGTH}" autofocus></textarea>
      </label>
      <div class="export-changelog-dialog__actions">
        <button class="btn" type="button" data-reset>Use original</button>
        <button class="btn" type="button" data-cancel>Cancel</button>
        <button class="btn -default" type="submit">Save</button>
      </div>
    </form>`;
  const input = dialog.querySelector("textarea")!;
  input.value = override ?? sourceTitle;
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  dialog.querySelector("[data-reset]")!.addEventListener("click", () => {
    input.value = sourceTitle;
    input.setCustomValidity("");
    input.focus();
  });
  dialog.querySelector("[data-cancel]")!.addEventListener("click", close);
  input.addEventListener("input", () => input.setCustomValidity(""));
  dialog.querySelector("form")!.addEventListener("submit", event => {
    event.preventDefault();
    let title: string | undefined;
    try {
      if (input.value !== sourceTitle) title = normalizeLauncherTitle(input.value) || undefined;
    } catch (error) {
      input.setCustomValidity(error instanceof Error ? error.message : String(error));
      input.reportValidity();
      return;
    }
    onSave(title);
    close();
  });
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}
