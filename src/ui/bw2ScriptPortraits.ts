import { bw2CommandByName } from "../pokeweb/bw2ScriptCompiler/commands";
import { bw2ScriptMacroByName } from "../pokeweb/bw2ScriptCompiler/macros";
import type { Bw2ScriptCall } from "../pokeweb/bw2ScriptTextModel";
import {
  dialoguePortraitCatalog, dialoguePortraitPreview, importCustomDialoguePortrait,
  installStockDialoguePortraits, loadStockPortraitPreviews,
} from "../pokeweb/dialoguePortraitsModel";
import { STOCK_VS_PORTRAITS } from "../pokeweb/dialoguePortraitStock";
import type { ProjectState } from "../pokeweb/projectStore";
import { openBw2PortraitImport } from "./bw2PortraitImport";
import { openBw2ScriptDialog } from "./bw2ScriptDialogs";
import { escapeHtml } from "./dom";

const actorMessages = [0x3c, 0x3d, 0x48, 0x49];

export function isPortraitDialogue(call: Bw2ScriptCall | undefined, overlayId?: number): boolean {
  if (!call || call.helperOnly) return false;
  const macro = bw2ScriptMacroByName(call.name);
  if (macro) return macro.sequence.some(command => actorMessages.includes(command.opcode));
  const command = bw2CommandByName(call.name, true, overlayId);
  return !!command && actorMessages.includes(command.opcode);
}

/** The portrait member set on the line just above a dialogue command, as insertPortraitBeforeDialogue writes it. */
export function portraitBeforeDialogue(source: string, line: number): number | undefined {
  const lines = source.split("\n");
  const indent = /^\s*/.exec(lines[line - 1] ?? "")![0];
  const prior = /^(\s*)set_portrait\s+(0x[\da-f]+|\d+)\s*(#.*)?$/i.exec(lines[line - 2] ?? "");
  return prior?.[1] === indent ? Number(prior[2]) : undefined;
}

export function insertPortraitBeforeDialogue(source: string, line: number, member: number): string {
  const lines = source.split("\n");
  const index = line - 1;
  const text = lines[index];
  if (!text) throw new Error("Select an actor dialogue command in the script.");
  const indent = /^\s*/.exec(text)![0];
  const prior = /^(\s*)set_portrait\s+(?:0x[\da-f]+|\d+)\s*(#.*)?$/i.exec(lines[index - 1] ?? "");
  if (prior?.[1] === indent)
    lines[index - 1] = `${indent}set_portrait ${member}${prior[2] ? " " + prior[2] : ""}`;
  else lines.splice(index, 0, `${indent}set_portrait ${member}`);
  return lines.join("\n");
}

/** line is in the whole source (Definitions + Script); displayLine is the line number the Script tab shows. */
type PortraitTarget = { source: string; line: number; fileId: number; displayLine?: number };

/**
 * The portrait row of the Scripts inspector. It shows only while the cursor is on actor dialogue: the portrait set for
 * that line and a Change… button. The picker, its preview and PNG import open in a dialog, so the inspector stays a
 * single line for a feature most scripts never use.
 */
export function installBw2ScriptPortraits(project: ProjectState, host: HTMLElement, options: {
  /** The actor dialogue under the cursor; ready is false while the source doesn't compile. */
  getTarget: () => (PortraitTarget & { ready: boolean }) | undefined;
  apply: (target: PortraitTarget, member: number) => void;
  onInstall: () => void;
}) {
  host.innerHTML = `<span class="bw2-portrait-label">Portrait</span>
    <span class="bw2-portrait-current"></span>
    <button type="button" class="btn sm -default bw2-portrait-change">Change…</button>
    <p class="bw2-portrait-status" role="status" aria-live="polite"></p>`;
  const current = host.querySelector<HTMLElement>(".bw2-portrait-current")!;
  const change = host.querySelector<HTMLButtonElement>(".bw2-portrait-change")!;
  const status = host.querySelector<HTMLElement>(".bw2-portrait-status")!;
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  let busy = false;
  let images: Promise<Awaited<ReturnType<typeof loadStockPortraitPreviews>>> | undefined;
  let shownLine: string | undefined;

  function portraitName(member: number): string {
    try {
      const entry = dialoguePortraitCatalog(project).find(candidate => candidate.member === member);
      if (entry) return entry.name;
    } catch { /* A damaged catalog still leaves the member number to show. */ }
    return `Portrait ${member}`;
  }
  function refresh() {
    const target = signal.aborted ? undefined : options.getTarget();
    host.hidden = !target;
    if (!target) { shownLine = undefined; return; }
    const key = `${target.fileId}:${target.line}`;
    if (key !== shownLine && !busy) status.textContent = "";
    shownLine = key;
    const member = portraitBeforeDialogue(target.source, target.line);
    current.textContent = member === undefined ? "None" : portraitName(member);
    change.disabled = busy || !target.ready;
    change.title = target.ready ? "" : "Fix the script so it compiles, then choose a portrait.";
  }

  function choose(target: PortraitTarget) {
    const member = portraitBeforeDialogue(target.source, target.line);
    const dialog = openBw2ScriptDialog(host, "-portrait", "Dialogue portrait", `<div class="bw2-dialog-body">
        <p class="bw2-dialog-note">Shown above the dialogue on line ${target.displayLine ?? target.line}. Assigning adds a <code>set_portrait</code> line before it.</p>
        <label class="bw2-dialog-field"><span>Portrait</span><select name="portrait" disabled><option>Loading portraits…</option></select></label>
        <canvas width="160" height="80" class="bw2-portrait-preview" aria-label="Selected portrait" hidden></canvas>
        <p class="bw2-portrait-report" role="status" aria-live="polite"></p>
        <input type="file" accept="image/png,.png" hidden>
      </div>
      <footer class="bw2-dialog-actions">
        <button type="button" class="btn -default bw2-portrait-browse" disabled>Import PNG…</button>
        <span class="bw2-dialog-spacer"></span>
        <button type="submit" value="cancel" class="btn -default" formnovalidate>Cancel</button>
        <button type="submit" value="assign" class="btn -primary" disabled>Assign portrait</button>
      </footer>`);
    const picker = dialog.querySelector("select")!;
    const preview = dialog.querySelector("canvas")!;
    const report = dialog.querySelector<HTMLElement>(".bw2-portrait-report")!;
    const browse = dialog.querySelector<HTMLButtonElement>(".bw2-portrait-browse")!;
    const assign = dialog.querySelector<HTMLButtonElement>('button[value="assign"]')!;
    const fileInput = dialog.querySelector<HTMLInputElement>('input[type="file"]')!;
    let loaded: Awaited<ReturnType<typeof loadStockPortraitPreviews>> | undefined;
    let importing = false;
    const enable = () => { picker.disabled = browse.disabled = assign.disabled = !loaded || importing; };

    function refreshChoices(selection: string) {
      const stock = STOCK_VS_PORTRAITS.map(({ name }, i) => `<option value="stock:${i}">${escapeHtml(name)}</option>`).join("");
      let custom = "";
      try {
        custom = dialoguePortraitCatalog(project).filter(entry => entry.custom)
          .map(({ member, name }) => `<option value="custom:${member}">${escapeHtml(name)}</option>`).join("");
      } catch (error) { report.textContent = error instanceof Error ? error.message : String(error); }
      picker.innerHTML = `<optgroup label="Stock VS portraits">${stock}</optgroup>`
        + (custom ? `<optgroup label="Custom PNG portraits">${custom}</optgroup>` : "");
      picker.value = selection;
      if (!picker.value) picker.value = "stock:0";
    }
    function currentChoice(): string {
      if (member === undefined) return "stock:0";
      try {
        const entry = dialoguePortraitCatalog(project).find(candidate => candidate.member === member);
        if (entry?.custom) return `custom:${member}`;
        const stock = entry && STOCK_VS_PORTRAITS.findIndex(({ name }) => name === entry.name);
        if (stock !== undefined && stock >= 0) return `stock:${stock}`;
      } catch { /* Fall back to the first stock portrait. */ }
      return "stock:0";
    }
    function draw() {
      const [kind, id] = picker.value.split(":");
      try {
        const image = kind === "custom" ? dialoguePortraitPreview(project, Number(id)) : loaded?.[Number(id)];
        if (!image) return;
        preview.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
        preview.hidden = false;
      } catch (error) {
        preview.hidden = true;
        report.textContent = error instanceof Error ? error.message : String(error);
      }
    }
    picker.addEventListener("change", () => { report.textContent = ""; draw(); });
    browse.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      fileInput.value = "";
      if (!file || importing || signal.aborted) return;
      importing = true;
      enable();
      try {
        report.textContent = "";
        const result = await openBw2PortraitImport(file, signal);
        if (!result || signal.aborted) return;
        report.textContent = "Saving portrait…";
        const entry = await importCustomDialoguePortrait(project, result.name, result.image);
        options.onInstall();
        if (signal.aborted) return;
        refreshChoices(`custom:${entry.member}`);
        report.textContent = "";
        draw();
      } catch (error) {
        if (!signal.aborted) report.textContent = error instanceof Error ? error.message : String(error);
      } finally { importing = false; enable(); }
    });
    dialog.addEventListener("close", () => {
      if (dialog.returnValue === "assign" && !signal.aborted) void assignPortrait(target, picker.value);
    }, { once: true });

    images ??= loadStockPortraitPreviews(project);
    images.then(result => {
      if (signal.aborted || !dialog.open) return;
      loaded = result;
      refreshChoices(currentChoice());
      draw();
      enable();
      picker.focus();
    }).catch(error => {
      images = undefined;
      if (!signal.aborted) report.textContent = error instanceof Error ? error.message : String(error);
    });
  }

  async function assignPortrait(target: PortraitTarget, choice: string) {
    busy = true;
    refresh();
    const [kind, id] = choice.split(":");
    status.textContent = "Preparing portrait…";
    try {
      const entries = await installStockDialoguePortraits(project);
      options.onInstall();
      const selection = Number(id);
      const member = kind === "stock" ? entries[selection].member : selection;
      if (signal.aborted) return;
      options.apply(target, member);
      status.textContent = "Portrait set in the source. Compile & Apply to keep it.";
    } catch (error) {
      if (!signal.aborted) status.textContent = error instanceof Error ? error.message : String(error);
    } finally { busy = false; refresh(); }
  }

  change.addEventListener("click", () => {
    const target = options.getTarget();
    if (!target?.ready || busy || signal.aborted) return;
    choose({ source: target.source, line: target.line, fileId: target.fileId, displayLine: target.displayLine });
  });
  refresh();
  return { refresh, destroy: () => lifecycle.abort() };
}
