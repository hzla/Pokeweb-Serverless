import "../styles/mastersheetViewer.css";
import { hasAuthoredMastersheet } from "../pokeweb/mastersheetRomFile";
import { applyAiFeaturesParam } from "../pokeweb/aiFeatureAccess";
import type { ProjectState } from "../pokeweb/projectStore";
import { ImageCache, RomAssetProvider } from "./assets";
import { mountViewer } from "../../packages/mastersheet/src/app";
import { MastersheetSession } from "./session";
import { ensureMastersheetMarkdown } from "../pokeweb/mastersheetModel";
import { rejectUnsupportedRomFile } from "../ui/romImportGuard";
import { addCacheAlias, cacheKeyFor, loadDraft } from "./editor/storage";
import { applyViewerSettings } from "../../packages/mastersheet/src/settings";
import { loadVanillaWhite2Stats } from "../pokeweb/vanillaWhite2Stats";
import { clearLastRom, loadLastRom, saveLastRom } from "./romStore";

/**
 * Mastersheet Viewer: opened from the editor's Mastersheet page with ?source=project, it shows and edits the project
 * open in the editor. Nothing links to it otherwise, but the page itself still opens a ROM file and shows the
 * mastersheet saved in it. The ROM never leaves the browser.
 */

const root = document.getElementById("mastersheet-viewer")!;
/** The diagonal hatching at the end of Gen 5 title bars (as in app.ts). */
const HATCH = `<svg class="msv-hatch" viewBox="0 0 40 16" aria-hidden="true" focusable="false"><path d="M0 16 6 0h4L4 16ZM10 16 16 0h4l-6 16ZM20 16 26 0h4l-6 16ZM30 16 36 0h4l-6 16Z"/></svg>`;

async function boot(): Promise<void> {
  applyAiFeaturesParam();
  const params = new URLSearchParams(window.location.search);
  if (params.get("source") === "project") {
    showStatus("Opening the project from the editor…");
    try {
      const project = await openEditorProject();
      if (!project) {
        showOpenScreen("There's no project open in the editor on this browser. Open a ROM file instead.");
        return;
      }
      await start(project, { source: "project" });
    } catch (error) {
      showOpenScreen(`The editor's project couldn't be opened: ${message(error)}`);
    }
    return;
  }
  const last = await loadLastRom();
  if (last) {
    await openRom(last.file, last.name, { remembered: true, cacheKey: last.cacheKey });
    return;
  }
  showOpenScreen();
}

async function openEditorProject(): Promise<ProjectState | undefined> {
  const persistence = await import("../pokeweb/persistence");
  const project = await persistence.loadActiveProject();
  if (!project) return undefined;
  project.originalRomBytes ??= await persistence.loadActiveRomBytes();
  if (!project.originalRomBytes) throw new Error("its ROM isn't stored in this browser. Open the project in the editor first.");
  return project;
}

async function openRomFile(file: File): Promise<void> {
  if (!/\.nds$/iu.test(file.name)) {
    showOpenScreen("That isn't a .nds ROM file.");
    return;
  }
  await openRom(file, file.name, { remembered: false });
}

/**
 * Opens a ROM and shows its mastersheet. A ROM chosen by the player is remembered so a refresh reopens it;
 * a remembered ROM that no longer opens is forgotten.
 */
async function openRom(file: Blob, name: string, from: { remembered: boolean; cacheKey?: string }): Promise<void> {
  try {
    if (await rejectUnsupportedRomFile(file, from.remembered ? "restore" : "selection")) {
      if (from.remembered) showOpenScreen();
      return;
    }
    showStatus(`${from.remembered ? "Reopening" : "Reading"} ${name}…`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { loadProjectFromRomBytes } = await import("../pokeweb/loader");
    const project = await loadProjectFromRomBytes(bytes, name);
    if (!hasAuthoredMastersheet(project)) {
      if (from.remembered) await clearLastRom();
      showOpenScreen(`${name} doesn't have a mastersheet saved in it. Authors can add one in Pokeweb (Mastersheet, "Save in the ROM") and export the ROM again.`);
      return;
    }
    // A ROM saved from the viewer's editor shares its renders with the ROM it was saved from.
    const cacheKey = from.cacheKey ?? (await ImageCache.keyForRom(bytes).then(cacheKeyFor).catch(() => undefined));
    if (!from.remembered) {
      // Best effort: without storage (private window, full disk) the viewer still works, it just asks again after a refresh.
      await saveLastRom({ name, file, cacheKey: cacheKey ?? "" }).catch((error) => console.warn("The ROM couldn't be kept for the next visit:", error));
    }
    await start(project, { source: "rom", name, cacheKey, cache: cacheKey ? new ImageCache(cacheKey) : undefined, onOpenAnotherRom: openAnotherRom });
  } catch (error) {
    if (from.remembered) await clearLastRom();
    showOpenScreen(`${name} couldn't be read: ${message(error)}`);
  }
}

async function openAnotherRom(): Promise<void> {
  await clearLastRom();
  // A fresh page, so the viewer's listeners and object URLs go with the old ROM.
  window.location.replace(`${window.location.pathname}${window.location.search}`);
}

type StartOptions =
  | { source: "project" }
  | { source: "rom"; name: string; cacheKey?: string; cache?: ImageCache; onOpenAnotherRom: () => Promise<void> };

/**
 * Shows the sheet, held in an editing session however it was opened: the Edit tab is always there, for a project opened
 * from the editor and for a ROM file alike (editor/editor.ts).
 */
async function start(project: ProjectState, options: StartOptions): Promise<void> {
  const markdown = ensureMastersheetMarkdown(project);
  // Edits to a ROM file not yet saved into it come back after a refresh, if the ROM still holds the sheet they began from.
  const draft = options.source === "rom" && options.cacheKey ? loadDraft(options.cacheKey) : undefined;
  const restored = draft && draft.base === markdown && draft.source !== markdown ? draft.source : undefined;
  const session = new MastersheetSession(project, restored ?? markdown, markdown);
  const document = session.document;
  const assets = new RomAssetProvider(project, document, options.source === "rom" ? options.cache : undefined);
  window.document.title = `${document.title} mastersheet`;
  const { createEditor } = await import("./editor/editor");
  const editor = createEditor({
    project,
    session,
    assets,
    source: options.source,
    romName: options.source === "rom" ? options.name : undefined,
    romKey: options.source === "rom" ? options.cacheKey : undefined,
    restoredDraft: Boolean(restored),
    onRomSaved: options.source === "rom" ? (bytes) => rememberSavedRom(options.name, bytes, options.cacheKey) : undefined,
  });
  const onOpenAnotherRom = options.source === "rom" ? options.onOpenAnotherRom : undefined;
  const controller = mountViewer(root, { bundle: session.bundle(), assets, onOpenAnotherRom: onOpenAnotherRom && (() => void onOpenAnotherRom()), editing: editor.hooks });
  editor.attach(controller);
  // Vanilla White 2's numbers, for showing what a BW2 hack changed. They load after the viewer opens; a detail open by
  // then is drawn again with them.
  if (project.session.baseRom === "BW2") {
    void loadVanillaWhite2Stats().then((vanilla) => {
      session.setVanilla(vanilla);
      controller.update(session.bundle(), { redrawDetail: true });
    }).catch((error: unknown) => console.warn("Vanilla White 2 stats couldn't be loaded.", error));
  }
}

/** After Save ROM: a refresh reopens the saved ROM, and its renders stay those of the ROM it came from. */
async function rememberSavedRom(name: string, bytes: Uint8Array, cacheKey: string | undefined): Promise<void> {
  const file = new Blob([bytes as Uint8Array<ArrayBuffer>]);
  await saveLastRom({ name, file, cacheKey: cacheKey ?? "" }).catch((error) => console.warn("The saved ROM couldn't be kept for the next visit:", error));
  if (cacheKey) void ImageCache.keyForRom(bytes).then((key) => addCacheAlias(key, cacheKey), () => undefined);
}

function showStatus(text: string): void {
  root.innerHTML = `<main class="msv msv-open"><p class="msv-open__status" role="status">${escapeText(text)}</p></main>`;
  applyViewerSettings(root.querySelector<HTMLElement>(".msv")!);
}

function showOpenScreen(problem?: string): void {
  root.innerHTML = `
    <main class="msv msv-open">
      <div class="msv-open__card">
        <header class="msv-titlebar -fight"><h1>Mastersheet Viewer</h1>${HATCH}</header>
        <div class="msv-open__body">
          <label class="msv-open__drop" id="msv-drop">
            <input type="file" accept=".nds" id="msv-file" hidden />
            <span class="msv-hex -fight"><span>Choose ROM file</span></span>
            <span class="msv-open__hint">or drop a .nds file here</span>
          </label>
          ${problem ? `<p class="msv-open__problem" role="alert">${escapeText(problem)}</p>` : ""}
        </div>
      </div>
    </main>
  `;
  applyViewerSettings(root.querySelector<HTMLElement>(".msv")!);
  const input = root.querySelector<HTMLInputElement>("#msv-file")!;
  const drop = root.querySelector<HTMLElement>("#msv-drop")!;
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.value = "";
    if (file) void openRomFile(file);
  });
  drop.addEventListener("dragover", (event) => {
    event.preventDefault();
    drop.classList.add("-over");
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("-over"));
  drop.addEventListener("drop", (event) => {
    event.preventDefault();
    drop.classList.remove("-over");
    const file = event.dataTransfer?.files[0];
    if (file) void openRomFile(file);
  });
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function escapeText(text: string): string {
  return text.replace(/[&<>"']/gu, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

void boot();
