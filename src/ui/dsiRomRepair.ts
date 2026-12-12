import { dsiRepairedRomFilename, repairDsiRom } from "../pokeweb/dsiRomRepairModel";
import { LAUNCHER_TITLE_MAX_LENGTH, normalizeLauncherTitle } from "../nds/bannerTitle";

export function renderDsiRomRepairCard(): string {
  return `<section class="upload-panel repair-tool dsi-repair-tool" aria-labelledby="dsi-repair-title">
    <h2 id="dsi-repair-title">DSi ROM Repair</h2>
    <p class="dsi-repair-description">Restore DSi data from a matching clean ROM.</p>
    <label class="changelog-file">
      <span>Edited or damaged ROM to repair</span>
      <input id="dsi-repair-source" type="file" accept=".nds" />
    </label>
    <label class="changelog-file">
      <span>Matching clean donor ROM (Black / White / Black 2 / White 2)</span>
      <input id="dsi-repair-donor" type="file" accept=".nds" />
    </label>
    <label class="changelog-file">
      <span>English launcher title (optional)</span>
      <textarea id="dsi-repair-launcher-title" rows="3" maxlength="${LAUNCHER_TITLE_MAX_LENGTH}"></textarea>
    </label>
    <label>
      <input id="dsi-repair-ap-fix" type="checkbox" />
      Apply Black 2 / White 2 AP fix
    </label>
    <div class="changelog-actions repair-actions">
      <button class="btn -default" id="dsi-repair-download" type="button" disabled>Download DSi-Repaired ROM</button>
    </div>
    <div class="upload-status" id="dsi-repair-status" role="status" aria-live="polite"></div>
  </section>`;
}

export function attachDsiRomRepairCard(root: HTMLElement, download: (bytes: Uint8Array, filename: string) => void): void {
  const source = root.querySelector<HTMLInputElement>("#dsi-repair-source");
  const donor = root.querySelector<HTMLInputElement>("#dsi-repair-donor");
  const apFix = root.querySelector<HTMLInputElement>("#dsi-repair-ap-fix");
  const title = root.querySelector<HTMLTextAreaElement>("#dsi-repair-launcher-title");
  const button = root.querySelector<HTMLButtonElement>("#dsi-repair-download");
  const status = root.querySelector<HTMLElement>("#dsi-repair-status");
  if (!source || !donor || !apFix || !title || !button || !status) return;
  let busy = false;
  const sync = () => {
    button.disabled = busy || !source.files?.[0] || !donor.files?.[0];
    source.disabled = donor.disabled = apFix.disabled = title.disabled = busy;
    button.textContent = busy ? "Repairing…" : "Download DSi-Repaired ROM";
    status.setAttribute("aria-busy", String(busy));
  };
  const progress = async (message: string) => {
    status.textContent = message;
    // Allow the progress message to paint before CPU-intensive validation.
    await new Promise<void>((resolve) => window.setTimeout(resolve, 20));
  };
  for (const input of [source, donor, apFix, title]) input.addEventListener("change", () => {
    status.textContent = "";
    status.classList.remove("dsi-repair-error");
    sync();
  });
  button.addEventListener("click", async () => {
    const sourceFile = source.files?.[0], donorFile = donor.files?.[0];
    if (busy || !sourceFile || !donorFile) return;
    busy = true;
    sync();
    status.classList.remove("dsi-repair-error");
    try {
      if (![sourceFile, donorFile].every((file) => /\.nds$/iu.test(file.name))) throw new Error("Choose two .nds ROM files.");
      const launcherTitle = normalizeLauncherTitle(title.value) || undefined;
      await progress("Reading the edited ROM and clean donor…");
      const bytes = new Uint8Array(await sourceFile.arrayBuffer());
      const clean = new Uint8Array(await donorFile.arrayBuffer());
      const result = await repairDsiRom(bytes, clean, progress, { applyApFix: apFix.checked, launcherTitle });
      const filename = dsiRepairedRomFilename(sourceFile.name);
      download(result.bytes, filename);
      status.textContent = `Downloaded ${filename}. ${result.game} DSi data restored.${apFix.checked ? " AP fix included." : ""}`;
    } catch (error) {
      status.classList.add("dsi-repair-error");
      status.textContent = `Repair failed. No ROM was downloaded. ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      busy = false;
      sync();
    }
  });
  sync();
}
