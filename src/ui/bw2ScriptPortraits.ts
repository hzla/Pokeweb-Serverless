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
import { escapeHtml } from "./dom";

const actorMessages = [0x3c, 0x3d, 0x48, 0x49];

export function isPortraitDialogue(call: Bw2ScriptCall | undefined, overlayId?: number): boolean {
  if (!call || call.helperOnly) return false;
  const macro = bw2ScriptMacroByName(call.name);
  if (macro) return macro.sequence.some(command => actorMessages.includes(command.opcode));
  const command = bw2CommandByName(call.name, true, overlayId);
  return !!command && actorMessages.includes(command.opcode);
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

export function installBw2ScriptPortraits(project: ProjectState, host: HTMLElement, options: {
  getTarget: () => { source: string; line: number; fileId: number } | undefined;
  apply: (target: { source: string; line: number; fileId: number }, member: number) => void;
  onInstall: () => void;
  onReady: () => void;
}) {
  host.innerHTML = `<label for="bw2-portrait-choice">Dialogue portrait</label>
    <select id="bw2-portrait-choice" disabled></select>
    <canvas width="160" height="80" class="bw2-portrait-preview" aria-label="Selected portrait" hidden></canvas>
    <button type="button" class="btn -default bw2-portrait-browse" disabled>Import PNG…</button>
    <input type="file" accept="image/png,.png" hidden>
    <button type="button" class="btn -default bw2-portrait-assign" disabled>Assign to dialogue</button>
    <p role="status" aria-live="polite"></p>`;
  const picker = host.querySelector("select")!;
  const assign = host.querySelector<HTMLButtonElement>(".bw2-portrait-assign")!;
  const browse = host.querySelector<HTMLButtonElement>(".bw2-portrait-browse")!;
  const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  const preview = host.querySelector("canvas")!;
  const status = host.querySelector("p")!;
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  let busy = false;
  let images: Awaited<ReturnType<typeof loadStockPortraitPreviews>> | undefined;

  function refresh() {
    const available = !signal.aborted && !busy && !!images;
    picker.disabled = browse.disabled = !available;
    assign.disabled = !available || !options.getTarget();
  }
  function refreshChoices(selection = picker.value || "stock:0") {
    const stock = STOCK_VS_PORTRAITS.map(({ name }, i) => `<option value="stock:${i}">${name}</option>`).join("");
    const custom = dialoguePortraitCatalog(project).filter(entry => entry.custom)
      .map(({ member, name }) => `<option value="custom:${member}">${escapeHtml(name)}</option>`).join("");
    picker.innerHTML = `<optgroup label="Stock VS portraits">${stock}</optgroup>`
      + (custom ? `<optgroup label="Custom PNG portraits">${custom}</optgroup>` : "");
    picker.value = selection;
    if (!picker.value) picker.value = "stock:0";
  }
  function draw() {
    const [kind, id] = picker.value.split(":");
    try {
      const image = kind === "custom" ? dialoguePortraitPreview(project, Number(id)) : images?.[Number(id)];
      if (!image) return;
      preview.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
      preview.hidden = false;
    } catch (error) {
      preview.hidden = true;
      status.textContent = error instanceof Error ? error.message : String(error);
    }
  }
  picker.addEventListener("change", draw);
  browse.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file || busy || signal.aborted) return;
    busy = true;
    refresh();
    try {
      status.textContent = "";
      const result = await openBw2PortraitImport(file, signal);
      if (!result || signal.aborted) return;
      status.textContent = "Saving portrait…";
      const entry = await importCustomDialoguePortrait(project, result.name, result.image);
      options.onInstall();
      if (signal.aborted) return;
      refreshChoices(`custom:${entry.member}`);
      status.textContent = "";
      draw();
    } catch (error) {
      if (!signal.aborted) status.textContent = error instanceof Error ? error.message : String(error);
    } finally { busy = false; refresh(); }
  });
  assign.addEventListener("click", async () => {
    const target = options.getTarget();
    if (!target || busy || signal.aborted) return;
    busy = true;
    refresh();
    const [kind, id] = picker.value.split(":");
    status.textContent = "Preparing portrait…";
    try {
      const entries = await installStockDialoguePortraits(project);
      options.onInstall();
      const selection = Number(id);
      const member = kind === "stock" ? entries[selection].member : selection;
      if (signal.aborted) return;
      options.apply(target, member);
      status.textContent = "Portrait assigned in source. Compile & Apply to keep it.";
    } catch (error) {
      if (!signal.aborted) status.textContent = error instanceof Error ? error.message : String(error);
    } finally { busy = false; refresh(); }
  });
  void loadStockPortraitPreviews(project).then(loaded => {
    if (signal.aborted) return;
    refreshChoices();
    images = loaded;
    draw();
    options.onReady();
    refresh();
  }).catch(error => {
    if (!signal.aborted) status.textContent = error instanceof Error ? error.message : String(error);
  });
  return { refresh, destroy: () => lifecycle.abort() };
}
