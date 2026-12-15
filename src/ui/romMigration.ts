import { exportRomMigration, planRomMigration, type MigrationPlan, type MigrationRow } from "../pokeweb/romMigration";
import { escapeHtml } from "./dom";
import { waitForNextPaint } from "./romLoadProgress";

const STATUS = { ready: "Transfer", current: "Already present", review: "Needs review" };

export function mountRomMigration(root: HTMLElement, download: (bytes: Uint8Array, filename: string) => void): void {
  root.innerHTML = `
    <div class="upload-panel">
      <h2>Game Migration</h2>
      <p>Black ↔ White · Black 2 ↔ White 2</p>
      <label class="changelog-file"><span>Edited source ROM</span><input data-migration-input="edited" type="file" accept=".nds"></label>
      <label class="changelog-file"><span>Vanilla copy of the source game</span><input data-migration-input="baseline" type="file" accept=".nds"></label>
      <label class="changelog-file"><span>Destination ROM</span><input data-migration-input="target" type="file" accept=".nds"></label>
      <div class="changelog-actions">
        <button class="btn -primary" type="button" data-migration-preview disabled>Compare ROMs</button>
        <button class="btn -default" type="button" data-migration-export hidden>Download migrated ROM</button>
        <button class="btn -default" type="button" data-migration-report hidden>Download report</button>
      </div>
      <div class="upload-status" role="status" data-migration-status></div>
      <div data-migration-result></div>
    </div>`;
  const inputs = [...root.querySelectorAll<HTMLInputElement>("[data-migration-input]")];
  const preview = root.querySelector<HTMLButtonElement>("[data-migration-preview]")!;
  const exportButton = root.querySelector<HTMLButtonElement>("[data-migration-export]")!;
  const report = root.querySelector<HTMLButtonElement>("[data-migration-report]")!;
  const status = root.querySelector<HTMLElement>("[data-migration-status]")!;
  const result = root.querySelector<HTMLElement>("[data-migration-result]")!;
  let plan: MigrationPlan | undefined;
  let rows: MigrationRow[] = [];
  const sync = (busy = false) => {
    for (const input of inputs) input.disabled = busy;
    preview.disabled = busy || inputs.some((input) => !input.files?.length);
    exportButton.disabled = report.disabled = busy;
    exportButton.hidden = !plan || (plan.files.size === 0 && plan.additions.size === 0 && plan.patches.length === 0);
    report.hidden = !plan || rows.length === 0;
    exportButton.textContent = rows.some((row) => row.status === "review")
      ? "Download compatible changes" : "Download migrated ROM";
  };
  const renderRows = () => {
    const needsReview = rows.filter((row) => row.status === "review").length;
    status.textContent = rows.length
      ? `${rows.filter((row) => row.status === "ready").length} transfers · ${needsReview} need review`
      : "No changes found.";
    result.innerHTML = rows.length ? `
      <div class="translation-assets-scroll"><table class="translation-assets-table">
        <thead><tr><th scope="col">File or patch</th><th scope="col">Result</th><th scope="col">Details</th></tr></thead>
        <tbody>${rows.map((row) => `<tr><th scope="row">${escapeHtml(row.path)}</th><td>${STATUS[row.status]}</td><td>${escapeHtml(row.detail)}</td></tr>`).join("")}</tbody>
      </table></div>` : "";
  };
  for (const input of inputs) input.addEventListener("change", () => {
    plan = undefined;
    rows = [];
    status.textContent = "";
    result.innerHTML = "";
    sync();
  });
  preview.addEventListener("click", async () => {
    const [edited, baseline, target] = inputs.map((input) => input.files?.[0]);
    if (!edited || !baseline || !target) return;
    plan = undefined;
    rows = [];
    result.innerHTML = "";
    sync(true);
    status.textContent = "Comparing ROMs…";
    try {
      await waitForNextPaint();
      const read = async (file: File) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
      plan = planRomMigration({ edited: await read(edited), baseline: await read(baseline), target: await read(target) });
      rows = plan.rows;
      renderRows();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error);
    } finally { sync(); }
  });
  exportButton.addEventListener("click", async () => {
    if (!plan) return;
    sync(true);
    status.textContent = "Building destination ROM…";
    try {
      await waitForNextPaint();
      const output = await exportRomMigration(plan);
      download(output.bytes, `${plan.target.name.replace(/\.nds$/iu, "")}-migrated.nds`);
      rows = output.rows;
      renderRows();
      status.textContent = "Migrated ROM downloaded. " + status.textContent;
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error);
    } finally { sync(); }
  });
  report.addEventListener("click", () => {
    if (!plan) return;
    const bytes = new TextEncoder().encode(JSON.stringify({ sourceVersion: plan.sourceVersion, targetVersion: plan.targetVersion, rows }, null, 2));
    download(bytes, `${plan.target.name.replace(/\.nds$/iu, "")}-migration.json`);
  });
}
