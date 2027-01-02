import { announceMastersheet } from "../pokeweb/mastersheetSync";
import { buildBw2MastersheetTemplate } from "../pokeweb/mastersheetTemplate";
import {
  buildMastersheetPreview,
  enrichMastersheetTrainerLocations,
  ensureMastersheetMarkdown,
  generateMastersheetDownload,
  mastersheetHighlightsFromLegacyJs,
  mastersheetMarkdownFromLegacyJs,
  setMastersheetHighlights,
  setMastersheetMarkdown,
  type MastersheetExport,
  type MastersheetWarning,
} from "../pokeweb/mastersheetModel";
import {
  hasAuthoredMastersheet,
  mastersheetRomFileForProject,
  mastersheetSavesInRom,
  resolveMastersheetRomConflict,
  setMastersheetSavesInRom,
} from "../pokeweb/mastersheetRomFile";
import type { MastersheetHighlightMap, ProjectState } from "../pokeweb/projectStore";
import type { TextDownloadFile } from "../pokeweb/docGeneratorModel";
import { bytesBlob, downloadBlob, escapeHtml } from "./dom";

type RenderOptions = {
  onDirty?: () => void;
  /** Saves pending edits; the viewer opens the saved project. */
  beforeOpenViewer?: () => Promise<void>;
};

/**
 * The Mastersheet page. The sheet is written in the Mastersheet Viewer (it edits in place, with the template beside
 * it), so this page opens the viewer and handles imports, calc exports, the website export, and the ROM option.
 */
export function renderMastersheetEditor(project: ProjectState, root: HTMLElement, options: RenderOptions = {}): void {
  let enrichmentStatus = "";

  root.innerHTML = `
    <section class="mastersheet-page">
      <aside class="mastersheet-sidebar">
        <div class="mastersheet-sidebar__header">
          <h1>Mastersheet</h1>
          <div class="mastersheet-actions">
            ${project.session.baseRom === "BW2" ? `<button class="btn -default" id="mastersheet-template-btn" type="button">Import Template</button>` : ""}
            <button class="btn -default" id="mastersheet-import-btn" type="button">Import JS</button>
            <button class="btn -default" id="mastersheet-download-btn" type="button">Download JS</button>
            <button class="btn -default" id="mastersheet-copy-btn" type="button">Copy JS</button>
            <input id="mastersheet-import-input" type="file" accept=".js,text/javascript,application/javascript,.txt,text/plain" hidden>
          </div>
        </div>
        <div class="mastersheet-rom" id="mastersheet-rom"></div>
        <div class="mastersheet-status" id="mastersheet-status">Ready.</div>
      </aside>
      <main class="mastersheet-launch">
        <div class="mastersheet-launch__card">
          <h2>Edit in the Mastersheet Viewer</h2>
          <button class="btn -primary" id="mastersheet-viewer-btn" type="button">Open in viewer</button>
        </div>
        <div class="mastersheet-launch__card">
          <h2>Export as a website</h2>
          <p>Downloads a zip with a page anyone can open, no ROM needed. Unzip it and open <code>index.html</code>, or upload the folder to a host like GitHub Pages.</p>
          <p>To update a site, choose its latest ZIP. The new ZIP keeps <code>custom.css</code> and reuses unchanged images.</p>
          <div class="mastersheet-site">
            <button class="btn -primary" id="mastersheet-site-btn" type="button">Export website</button>
            <button class="btn -default" id="mastersheet-update-btn" type="button">Export update</button>
            <input id="mastersheet-update-input" type="file" accept=".zip,application/zip" aria-label="Previous website ZIP" hidden>
            <progress id="mastersheet-site-progress" aria-label="Export progress" hidden></progress>
            <span id="mastersheet-site-status" role="status"></span>
          </div>
        </div>
      </main>
    </section>
  `;

  const status = root.querySelector<HTMLElement>("#mastersheet-status");
  const templateButton = root.querySelector<HTMLButtonElement>("#mastersheet-template-btn");
  const importButton = root.querySelector<HTMLButtonElement>("#mastersheet-import-btn");
  const importInput = root.querySelector<HTMLInputElement>("#mastersheet-import-input");
  const downloadButton = root.querySelector<HTMLButtonElement>("#mastersheet-download-btn");
  const copyButton = root.querySelector<HTMLButtonElement>("#mastersheet-copy-btn");
  const romPanel = root.querySelector<HTMLElement>("#mastersheet-rom");
  let lastExport: MastersheetExport | undefined;
  let enrichmentAttempted = false;

  const ensureTrainerLocationEnrichment = (): void => {
    if (enrichmentAttempted) return;
    enrichmentAttempted = true;
    if (!project.narcs.headers || !project.narcs.overworlds) return;
    try {
      enrichmentStatus = enrichMastersheetTrainerLocations(project);
    } catch (error) {
      enrichmentStatus = error instanceof Error ? error.message : String(error);
    }
  };

  /** The checks the calc export needs: its warnings, and whether it can be downloaded. */
  const checkSheet = (): void => {
    lastExport = buildMastersheetPreview(project, ensureMastersheetMarkdown(project));
    const blocking = lastExport.warnings.some((warning) => warning.blocking);
    if (downloadButton) downloadButton.disabled = blocking;
    if (copyButton) copyButton.disabled = blocking;
    renderStatus(status, lastExport.warnings, enrichmentStatus);
    renderRomPanel();
  };

  /** "Save in the ROM" and, when the source ROM carries a different copy, the choice between the two. */
  const renderRomPanel = (): void => {
    if (!romPanel) return;
    const docs = project.docs;
    const pending = docs?.mastersheetRomPending;
    const enabled = mastersheetSavesInRom(project);
    const bytes = enabled ? mastersheetRomFileForProject(project) : undefined;
    const note = !enabled
      ? "Export leaves it out of the ROM."
      : bytes
        ? `Saved in the exported ROM, compressed to ${formatBytes(bytes.length)}. Importing that ROM brings it back.`
        : hasAuthoredMastersheet(project) ? "" : "Nothing to save yet.";
    romPanel.innerHTML = `
      <label class="mastersheet-rom__toggle"><input type="checkbox" id="mastersheet-rom-toggle" ${enabled ? "checked" : ""}> Save in the ROM</label>
      <p class="mastersheet-rom__note">${escapeHtml(note)}</p>
      ${docs?.mastersheetRomError ? `<p class="mastersheet-rom__error">The ROM's saved mastersheet couldn't be read: ${escapeHtml(docs.mastersheetRomError)}</p>` : ""}
      ${pending ? `
        <div class="mastersheet-rom__conflict" role="alert">
          <p>This ROM has a different saved mastersheet: ${differingLines(pending.markdown, docs?.mastersheetMarkdown ?? "")} differ from this project's.</p>
          <div class="mastersheet-rom__choices">
            <button class="btn -default" type="button" data-rom-choice="rom">Use the ROM's</button>
            <button class="btn -default" type="button" data-rom-choice="project">Keep this one</button>
          </div>
        </div>` : ""}
    `;
  };

  romPanel?.addEventListener("change", (event) => {
    const input = event.target as HTMLInputElement;
    if (input.id !== "mastersheet-rom-toggle") return;
    setMastersheetSavesInRom(project, input.checked);
    renderRomPanel();
    options.onDirty?.();
  });
  romPanel?.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-rom-choice]");
    if (!button) return;
    const choice = button.dataset.romChoice === "rom" ? "rom" : "project";
    resolveMastersheetRomConflict(project, choice);
    if (choice === "rom") announceMastersheet(ensureMastersheetMarkdown(project));
    checkSheet();
    if (status) status.textContent = choice === "rom" ? "Loaded the mastersheet saved in the ROM." : "Kept this project's mastersheet.";
    options.onDirty?.();
  });

  const applyImportedSheet = (markdown: string, highlights: MastersheetHighlightMap | undefined, message: string): void => {
    setMastersheetMarkdown(project, markdown);
    setMastersheetHighlights(project, highlights);
    checkSheet();
    // An open viewer takes the imported sheet (unless it has unsaved edits of its own).
    announceMastersheet(markdown);
    if (status && !lastExport?.warnings.length) status.textContent = message;
    options.onDirty?.();
  };

  templateButton?.addEventListener("click", async () => {
    templateButton.disabled = true;
    try {
      const { markdown, unresolvedGifts } = await buildBw2MastersheetTemplate(project);
      if (!templateButton.isConnected) return;
      const hasExistingSheet = hasAuthoredMastersheet(project) || project.docs?.mastersheetHighlights;
      if (hasExistingSheet && !window.confirm("Replace this project's mastersheet with the BW2 template?")) return;
      const message = unresolvedGifts > 0
        ? `Imported the BW2 template. ${unresolvedGifts} gift ${unresolvedGifts === 1 ? "list needs" : "lists need"} review.`
        : "Imported the BW2 template.";
      applyImportedSheet(markdown, undefined, message);
    } catch (error) {
      if (status) status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      templateButton.disabled = false;
    }
  });

  importButton?.addEventListener("click", () => importInput?.click());
  importInput?.addEventListener("change", async () => {
    const file = importInput.files?.[0];
    if (!file) return;
    try {
      if (status) status.textContent = `Importing ${file.name}...`;
      const source = await file.text();
      const markdown = mastersheetMarkdownFromLegacyJs(source);
      applyImportedSheet(markdown, mastersheetHighlightsFromLegacyJs(source), `Imported ${file.name}.`);
    } catch (error) {
      if (status) status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      importInput.value = "";
    }
  });
  downloadButton?.addEventListener("click", () => {
    ensureTrainerLocationEnrichment();
    lastExport = buildMastersheetPreview(project, ensureMastersheetMarkdown(project));
    renderStatus(status, lastExport.warnings, enrichmentStatus);
    if (lastExport.warnings.some((warning) => warning.blocking)) return;
    runExportAction(status, () => {
      const file = generateMastersheetDownload(project);
      downloadFile(file);
      return `Downloaded ${file.filename}.`;
    });
  });
  copyButton?.addEventListener("click", async () => {
    ensureTrainerLocationEnrichment();
    lastExport = buildMastersheetPreview(project, ensureMastersheetMarkdown(project));
    if (lastExport.warnings.some((warning) => warning.blocking)) {
      renderStatus(status, lastExport.warnings, enrichmentStatus);
      return;
    }
    try {
      const file = generateMastersheetDownload(project);
      await copyText(file.contents);
      if (status) status.textContent = `Copied ${file.filename}.`;
    } catch (error) {
      if (status) status.textContent = error instanceof Error ? error.message : String(error);
    }
  });

  root.querySelector<HTMLButtonElement>("#mastersheet-viewer-btn")?.addEventListener("click", async () => {
    // Open the tab inside the click so popup blockers allow it, then point it at the viewer once saved.
    const viewer = window.open("about:blank", "_blank");
    try {
      await options.beforeOpenViewer?.();
      const url = new URL("./mastersheet.html?source=project", window.location.href).toString();
      if (viewer) viewer.location.href = url;
      else window.open(url, "_blank");
    } catch (error) {
      viewer?.close();
      if (status) status.textContent = error instanceof Error ? error.message : String(error);
    }
  });

  const siteButton = root.querySelector<HTMLButtonElement>("#mastersheet-site-btn")!;
  const siteProgress = root.querySelector<HTMLProgressElement>("#mastersheet-site-progress")!;
  const siteStatus = root.querySelector<HTMLElement>("#mastersheet-site-status")!;
  const updateButton = root.querySelector<HTMLButtonElement>("#mastersheet-update-btn")!;
  const updateInput = root.querySelector<HTMLInputElement>("#mastersheet-update-input")!;
  let siteExport: AbortController | undefined;
  siteButton.addEventListener("click", () => void exportSite());
  updateButton.addEventListener("click", () => {
    if (siteExport) siteExport.abort();
    else updateInput.click();
  });
  updateInput.addEventListener("change", () => {
    const file = updateInput.files?.[0];
    updateInput.value = "";
    if (file) void exportSite(file);
  });

  async function exportSite(previous?: File) {
    // While it runs the same button cancels it.
    if (siteExport) {
      siteExport.abort();
      return;
    }
    const { signal } = (siteExport = new AbortController());
    const active = previous ? updateButton : siteButton;
    const other = previous ? siteButton : updateButton;
    const label = active.textContent;
    active.textContent = "Cancel";
    other.disabled = true;
    siteStatus.textContent = previous ? "Reading website ZIP…" : "Reading the ROM…";
    try {
      if (previous && previous.size > (await import("../mastersheetViewer/siteUpdate")).MAX_SITE_BYTES) {
        throw new Error("Choose a website ZIP under 128 MB.");
      }
      const previousZip = previous && new Uint8Array(await previous.arrayBuffer());
      signal.throwIfAborted();
      const romBytes = await projectRomBytes(project);
      const { buildMastersheetSite, zipMastersheetSite } = await import("../mastersheetViewer/exportSite");
      const site = await buildMastersheetSite(project, romBytes, {
        signal, previousZip,
        onProgress: (done, total) => {
          // Leaving the page stops the export.
          if (!siteButton.isConnected) siteExport?.abort();
          siteProgress.hidden = false;
          siteProgress.max = total;
          siteProgress.value = done;
          siteStatus.textContent = `${previous ? "Updating" : "Drawing"} images: ${done} of ${total}`;
        },
      });
      signal.throwIfAborted();
      if (!siteButton.isConnected) return;
      const zip = zipMastersheetSite(site);
      downloadBlob(bytesBlob(zip.bytes, "application/zip"), zip.name);
      const left = site.missing.length;
      siteStatus.textContent = `Downloaded ${zip.name} (${formatBytes(zip.bytes.length)}).${left ? ` ${left} image${left === 1 ? "" : "s"} couldn't be drawn from this ROM; the page shows without ${left === 1 ? "it" : "them"}.` : ""}`;
      if (site.update) {
        siteStatus.textContent += ` Reused ${site.update.reused} images.`;
        if (site.update.legacy) siteStatus.textContent += " Older ZIP. Changes to existing artwork and map graphics couldn’t be verified.";
      }
    } catch (error) {
      siteStatus.textContent = signal.aborted ? "Export canceled." : `The export failed: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      siteExport = undefined;
      siteProgress.hidden = true;
      active.textContent = label;
      other.disabled = false;
    }
  }

  checkSheet();
}

/** The ROM the project was opened from; after a reload it's only in this browser's storage. */
async function projectRomBytes(project: ProjectState): Promise<Uint8Array> {
  if (project.originalRomBytes) return project.originalRomBytes;
  const { activeRomMatchesProject, loadActiveRomBytes } = await import("../pokeweb/persistence");
  const bytes = (await activeRomMatchesProject(project)) ? await loadActiveRomBytes() : undefined;
  if (!bytes) throw new Error("this project's ROM isn't stored in this browser. Open the ROM in Pokeweb again, then export.");
  return bytes;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return bytes < 1024 ? `${bytes} bytes` : `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
}

/** "3 lines": lines found in one copy but not the other, counted with repeats. */
function differingLines(a: string, b: string): string {
  const counts = new Map<string, number>();
  for (const line of a.split("\n")) counts.set(line, (counts.get(line) ?? 0) + 1);
  for (const line of b.split("\n")) counts.set(line, (counts.get(line) ?? 0) - 1);
  let total = 0;
  for (const value of counts.values()) total += Math.abs(value);
  return `${total} line${total === 1 ? "" : "s"}`;
}

function renderStatus(status: HTMLElement | null, warnings: MastersheetWarning[], enrichmentStatus: string): void {
  if (!status) return;
  if (warnings.length === 0) {
    status.textContent = enrichmentStatus || "Ready.";
    status.classList.remove("-warning");
    return;
  }
  status.classList.add("-warning");
  status.innerHTML = `
    <strong>${warnings.length} warning${warnings.length === 1 ? "" : "s"}</strong>
    <ul>
      ${warnings.map((warning) => `<li>Line ${warning.line}: ${escapeHtml(warning.message)}</li>`).join("")}
    </ul>
  `;
}

function runExportAction(status: HTMLElement | null, action: () => string): void {
  try {
    if (status) status.textContent = "Generating mastersheet JS...";
    const message = action();
    if (status) status.textContent = message;
  } catch (error) {
    if (status) status.textContent = error instanceof Error ? error.message : String(error);
  }
}

function downloadFile(file: TextDownloadFile): void {
  const blob = new Blob([file.contents], { type: file.mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = file.filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Without clipboard access, copy from a hidden text field.
    const fallback = document.createElement("textarea");
    fallback.value = text;
    fallback.setAttribute("readonly", "");
    fallback.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    document.body.append(fallback);
    fallback.select();
    document.execCommand("copy");
    fallback.remove();
  }
}
