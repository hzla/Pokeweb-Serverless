import { renderNpcInspector } from "./bw2NpcInspector";
import { resolveScriptId } from "../pokeweb/scriptIdModel";
import { installScriptBlocks } from "./bw2ScriptBlocks";
import { calledGlobal, globalArgumentHint, globalCallers, globalDetails, scriptGlobals, type ScriptGlobals } from "../pokeweb/bw2ScriptGlobals";
import { bw2RomScriptConstants } from "../pokeweb/bw2ScriptCompiler/scriptConstants";
import { installScriptReference } from "./bw2ScriptReference";
import { Bw2ScriptCompileError, compileBw2Script, type CompiledBw2Script, type SourcePosition } from "../pokeweb/bw2ScriptCompiler";
import { equalBytes } from "../nds/binary";
import { projectScriptSources } from "../pokeweb/scriptSources";
import { savedBw2ScriptSource, bw2EntryTableSignature, compileBw2ProjectScript, decompileBw2ProjectScript, applyBw2ProjectScript, saveBw2ScriptDraft } from "../pokeweb/bw2ScriptModel";
import { gen5ScriptEntries } from "../pokeweb/gen5ScriptCommands";
import { BW2_OVERLAY_COMMAND_BYTES } from "../pokeweb/gen5ScriptOverlayCommands";
import type { ProjectState } from "../pokeweb/projectStore";
import { buildBw2ScriptSourceContext, bw2ScriptMovementReferenceAt } from "../pokeweb/bw2ScriptContextModel";
import { bw2ScriptCommandHelp, bw2MovementCommandHelp } from "../pokeweb/bw2ScriptCommandHelp";
import { bw2WorkAlias } from "../pokeweb/bw2ScriptCompiler/workAliases";
import { resolveBw2ScriptOverlay, type Bw2ScriptOverlayContext } from "../pokeweb/bw2ScriptOverlayContext";
import { bw2ScriptPartPosition, bw2ScriptFullPosition, joinBw2ScriptSource, splitBw2ScriptSource, type Bw2ScriptSourcePart, type Bw2ScriptSourceParts } from "../pokeweb/bw2ScriptSourceParts";
import { downloadBlob, escapeHtml } from "./dom";
import { readEditorView, writeEditorView } from "./editorViewStorage";
import { installBw2ScriptCodeEditor, type Bw2ScriptCodeEditor, type Bw2ScriptCursor } from "./bw2ScriptCodeEditor";
import { installBw2ScriptMapPreview, type Bw2ScriptMapPreview } from "./bw2ScriptMapPreview";
import { bw2ScriptMessageReference, bw2ScriptWordLimits } from "../pokeweb/bw2ScriptTextModel";
import { installBw2ScriptTexts, type Bw2ScriptTexts } from "./bw2ScriptTexts";
import { addBw2ScriptEntry, removeBw2ScriptEntry, clearBw2ScriptEntry, addBw2ScriptMovement, removeBw2ScriptMovement, type Bw2ScriptStructureEdit } from "../pokeweb/bw2ScriptStructure";
import { supportsDialoguePortraits } from "../pokeweb/dialoguePortraitsModel";
import { insertPortraitBeforeDialogue, installBw2ScriptPortraits, isPortraitDialogue } from "./bw2ScriptPortraits";
import { prepareBw2ScriptEntryResources } from "../pokeweb/bw2ScriptEntryReferences";
import { installBw2ScriptFilePicker } from "./bw2ScriptFilePicker";
import { confirmBw2EntryRemoval } from "./bw2ScriptDialogs";

type Options = {
  onApply: () => void;
  onDraftChange: () => void;
  onFileChange?: () => void;
  /** Decompile a file when it opens without a draft of its own, so it is ready to read and edit. */
  autoDecompile?: boolean;
};
let dispose: (() => void) | undefined;
const SHOW_SCRIPT_BLOCKS = false;
let notesOpen = false;
/** Where the cursor was in each file, so leaving the tab and coming back returns to the same line. */
const cursorMemory = new WeakMap<ProjectState, Map<number, number>>();
const counted = (count: number, unit: string, plural = `${unit}s`): string => `${count} ${count === 1 ? unit : plural}`;

export function stopBw2ScriptEditor(): void { dispose?.(); dispose = undefined; }

export function renderBw2ScriptEditor(project: ProjectState, root: HTMLElement, options: Options): void {
  stopBw2ScriptEditor();
  const scripts = project.narcs.scripts;
  if (project.session.baseRom !== "BW2" || project.session.generation === "gen4" || !scripts?.rawFiles.length) {
    root.innerHTML = '<section class="bw2-script-empty"><h1>BW2 Scripts</h1><p>Load a Black 2 or White 2 ROM with its Scripts archive to open this editor.</p></section>';
    return;
  }
  const files = scripts.rawFiles.map((bytes, id) => ({ id, entries: gen5ScriptEntries(bytes).length, size: bytes.length }));
  const state = project.bw2ScriptEditor ??= { drafts: {} };
  const romConstants = bw2RomScriptConstants(project.texts.banks);
  let fileId = files.some((file) => file.id === state.selectedFileId) ? state.selectedFileId! : files.find((file) => file.entries > 0)?.id ?? 0;
  let globals: ScriptGlobals;
  let editor: Bw2ScriptCodeEditor | undefined;
  let partEditors: Partial<Record<Bw2ScriptSourcePart, Bw2ScriptCodeEditor>> = {};
  let activePart: Bw2ScriptSourcePart | "texts" | "reference" = "script";
  let blocks: ReturnType<typeof installScriptBlocks> | undefined;
  let mode: "source" | "both" | "blocks" = "source";
  let settingSource = false;
  let restoringCursor = false;
  let mapPreview: Bw2ScriptMapPreview | undefined;
  let texts: Bw2ScriptTexts | undefined;
  let portraits: ReturnType<typeof installBw2ScriptPortraits> | undefined;
  let sourceContext = buildBw2ScriptSourceContext("");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let lastError: SourcePosition | undefined;
  let previewEntryMapping: number[] | undefined;
  let overlayContext: Bw2ScriptOverlayContext | undefined;
  // The toolbar holds what applies to the whole file; the sidebar is an inspector for what the cursor is on: the
  // command's help first, then the dialogue it shows, its portrait, and the entry it belongs to.
  root.innerHTML = `
    <section class="bw2-script-page">
      <header class="bw2-script-toolbar">
        <div class="bw2-toolbar-file">
          <button type="button" id="bw2-script-file" class="bw2-file-picker" aria-haspopup="dialog" aria-expanded="false" aria-label="Script file"></button>
          <span id="bw2-draft-state"></span>
        </div>
        <div class="bw2-toolbar-entries">
          <select id="bw2-source-section" aria-label="Jump to script entry, helper or movement"><option value="">Jump to entry, helper or movement…</option></select>
          <button type="button" class="btn sm -default" id="bw2-add-entry" disabled>Add entry</button>
          <button type="button" class="btn sm -default" id="bw2-add-movement" disabled>Add movement</button>
        </div>
        <div class="bw2-toolbar-actions">
        <div class="bw2-file-menu-wrap">
          <button type="button" class="btn -default" id="bw2-file-menu-button" aria-haspopup="true" aria-expanded="false" aria-controls="bw2-file-menu">File</button>
          <div id="bw2-file-menu" class="bw2-file-menu" hidden>
            <button type="button" class="btn -default" id="bw2-decompile">Decompile from ROM</button>
            <p class="bw2-menu-note">Replaces the editor's source with the ROM's current bytes for this file.</p>
            <label for="bw2-command-overlay">Command overlay</label>
            <select id="bw2-command-overlay"><option value="auto">Auto — map overlay</option><option value="">Base commands only</option>${Object.keys(BW2_OVERLAY_COMMAND_BYTES).map((id) => `<option value="${id}">Overlay ${id}</option>`).join("")}</select>
            <p class="bw2-menu-note">The command set used to decompile. Auto reads it from the map that runs this file.</p>
            <button type="button" class="btn -default" id="bw2-saved-source" hidden>Download saved source</button>
          </div>
        </div>
        <div class="bw2-script-compile-actions">
          <button type="button" class="btn -default" id="bw2-compile">Compile</button>
          <button type="button" class="btn -primary" id="bw2-apply" disabled>Compile &amp; Apply</button>
        </div>
        </div>
      </header>
      <aside class="bw2-script-sidebar" aria-label="Inspector">
        <section id="bw2-npc-inspector" hidden></section>
        <section class="bw2-command-help" aria-labelledby="bw2-command-help-title"><h2 id="bw2-command-help-title" class="section-bar">Command &amp; work help</h2><div id="bw2-command-help">Click a command or work name in the source to see its meaning.</div></section>
        <section id="bw2-message-sidebar" class="bw2-script-message" aria-label="Referenced dialogue editor" hidden></section>
        ${supportsDialoguePortraits(project) ? '<section id="bw2-portraits" class="bw2-portrait-row" aria-label="Dialogue portrait" hidden></section>' : ""}
        <section id="bw2-entry-tools" class="bw2-entry-tools" aria-labelledby="bw2-entry-heading" hidden>
          <h2 id="bw2-entry-heading" class="section-bar"></h2>
          <div class="bw2-entry-actions">
            <button type="button" class="btn sm -ghost" id="bw2-clear-entry" disabled>Clear entry</button>
            <button type="button" class="btn sm -ghost" id="bw2-remove-entry" disabled>Remove entry…</button>
            <button type="button" class="btn sm -ghost" id="bw2-remove-movement" disabled hidden>Remove movement</button>
          </div>
          <p class="bw2-entry-note"></p>
        </section>
      </aside>
      <div class="bw2-script-workspace">
        <div class="bw2-script-diagnostics" aria-live="polite" aria-atomic="true">
          <p id="bw2-compile-status">Decompile from ROM or write a complete script to begin.</p>
          <div id="bw2-entry-impact" hidden></div>
          <button type="button" id="bw2-error-location" class="bw2-script-error-link" hidden></button>
        </div>
        <div class="bw2-visual-bar">
          ${SHOW_SCRIPT_BLOCKS ? `<div id="bw2-mode" role="group" aria-label="Script view">
            <button type="button" data-mode="blocks">Blocks</button>
            <button type="button" data-mode="both">Both</button>
            <button type="button" data-mode="source">Source</button>
          </div>` : ""}
          <span id="bw2-assignment"></span><button class="btn sm -ghost" type="button" id="bw2-discard-event" hidden>Discard draft</button>
        </div>
        <div class="bw2-script-split">
          ${SHOW_SCRIPT_BLOCKS ? '<div id="bw2-blocks" aria-label="Visual script editor" hidden></div>' : ""}
          <div class="bw2-script-source-pane">
            <div class="bw2-script-tabs" role="tablist" aria-label="Script source sections">
              <button type="button" role="tab" id="bw2-script-tab" aria-controls="bw2-source-editor" aria-selected="true">Script</button>
              <button type="button" role="tab" id="bw2-definitions-tab" aria-controls="bw2-definitions-editor" aria-selected="false" tabindex="-1">Definitions</button>
              <button type="button" role="tab" id="bw2-texts-tab" aria-controls="bw2-texts-editor" aria-selected="false" tabindex="-1">Texts</button>
              <button type="button" role="tab" id="bw2-reference-tab" aria-controls="bw2-reference" aria-selected="false" tabindex="-1">Command Reference</button>
            </div>
            <div id="bw2-source-editor" class="bw2-script-code" role="tabpanel" aria-labelledby="bw2-script-tab"></div>
            <div id="bw2-definitions-editor" class="bw2-script-code" role="tabpanel" aria-labelledby="bw2-definitions-tab" hidden></div>
            <div id="bw2-reference" role="tabpanel" aria-labelledby="bw2-reference-tab" hidden></div>
            <div id="bw2-texts-editor" class="bw2-script-texts" role="tabpanel" aria-labelledby="bw2-texts-tab" hidden></div>
          </div>
          <aside id="bw2-map-preview" class="bw2-script-map" aria-label="Script map preview"></aside>
        </div>
      </div>
    </section>`;
  const host = root.querySelector<HTMLElement>("#bw2-source-editor");
  const definitionsHost = root.querySelector<HTMLElement>("#bw2-definitions-editor");
  const scriptTab = root.querySelector<HTMLButtonElement>("#bw2-script-tab");
  const definitionsTab = root.querySelector<HTMLButtonElement>("#bw2-definitions-tab");
  const referenceTab = root.querySelector<HTMLButtonElement>("#bw2-reference-tab");
  const reference = root.querySelector<HTMLElement>("#bw2-reference");
  let referenceReady = false;
  const textsTab = root.querySelector<HTMLButtonElement>("#bw2-texts-tab");
  const textsHost = root.querySelector<HTMLElement>("#bw2-texts-editor");
  const messageSidebar = root.querySelector<HTMLElement>("#bw2-message-sidebar");
  const selector = root.querySelector<HTMLButtonElement>("#bw2-script-file");
  const overlaySelector = root.querySelector<HTMLSelectElement>("#bw2-command-overlay");
  const savedButton = root.querySelector<HTMLButtonElement>("#bw2-saved-source");
  savedButton?.addEventListener("click", () => {
    try {
      const text = savedBw2ScriptSource(project, fileId);
      if (text) downloadBlob(new Blob([text], { type: "text/plain;charset=utf-8" }), "script-" + fileId + ".txt");
    } catch (error) { showError(error); }
  });
  const applyButton = root.querySelector<HTMLButtonElement>("#bw2-apply");
  const compileButton = root.querySelector<HTMLButtonElement>("#bw2-compile");
  const status = root.querySelector<HTMLElement>("#bw2-compile-status");
  const mapHost = root.querySelector<HTMLElement>("#bw2-map-preview");
  const help = root.querySelector<HTMLElement>("#bw2-command-help");
  const sectionSelect = root.querySelector<HTMLSelectElement>("#bw2-source-section");
  const errorButton = root.querySelector<HTMLButtonElement>("#bw2-error-location");
  const draftStatus = root.querySelector<HTMLElement>("#bw2-draft-state");
  const impact = root.querySelector<HTMLElement>("#bw2-entry-impact");
  const entryTools = root.querySelector<HTMLElement>("#bw2-entry-tools"), entryHeading = root.querySelector<HTMLElement>("#bw2-entry-heading");
  const fileMenuButton = root.querySelector<HTMLButtonElement>("#bw2-file-menu-button"), fileMenu = root.querySelector<HTMLElement>("#bw2-file-menu");
  const addEntry = root.querySelector<HTMLButtonElement>("#bw2-add-entry"), removeEntry = root.querySelector<HTMLButtonElement>("#bw2-remove-entry"), clearEntry = root.querySelector<HTMLButtonElement>("#bw2-clear-entry"), addMovement = root.querySelector<HTMLButtonElement>("#bw2-add-movement"), removeMovement = root.querySelector<HTMLButtonElement>("#bw2-remove-movement");
  if (!host || !definitionsHost || !scriptTab || !definitionsTab || !selector || !applyButton || !compileButton || !status || !errorButton || !draftStatus) return;
  const blockHost = root.querySelector<HTMLElement>("#bw2-blocks");
  const modeBar = root.querySelector<HTMLElement>("#bw2-mode");
  const assignment = root.querySelector<HTMLElement>("#bw2-assignment");
  const discardEvent = root.querySelector<HTMLButtonElement>("#bw2-discard-event");
  const npcHost = root.querySelector<HTMLElement>("#bw2-npc-inspector");
  const sidebar = root.querySelector<HTMLElement>(".bw2-script-sidebar");
  mapHost?.addEventListener("change", event => {
    if ((event.target as HTMLElement).id === "bw2-map-choice" && npcHost) {
      npcHost.hidden = true;
      npcHost.replaceChildren();
    }
  });
  function installMap(preferredHeader?: number) {
    if (!mapHost) return;
    if (npcHost) { npcHost.hidden = true; npcHost.replaceChildren(); }
    return installBw2ScriptMapPreview(project, mapHost, fileId, (scene, index) => {
      if (stopped || !npcHost) return;
      const pending = state.drafts[fileId]?.pendingNpc;
      const npc = { events: scene.overworldId, header: scene.headerRowId, index };
      const target = resolveScriptId(project, Number(scene.raw[`npc_${index}_script_id`]), fileId);
      if (pending?.events === npc.events && index === pending.index) showEntry(pending.entry);
      else if (target?.fileId === fileId) showEntry(previewEntryMapping?.[target.entry - 1] ?? target.entry);
      const panel = document.createElement("div");
      panel.className = "ow-interaction";
      npcHost.hidden = false;
      npcHost.replaceChildren(panel);
      if (sidebar) sidebar.scrollTop = 0;
      void renderNpcInspector(panel, project, npc, next => {
        if (!panel.isConnected || stopped) return;
        // When the selected event already belongs to this draft, keep CodeMirror's history.
        if (next.fileId === fileId && editor?.getValue() === state.drafts[fileId]?.source) {
          showEntry(next.entry); syncBlocks();
        } else visitGlobal(next.fileId, next.entry);
      }, true).catch(error => { panel.textContent = error instanceof Error ? error.message : String(error); });
    }, preferredHeader);
  }
  function updateAssignment() {
    const event = state.drafts[fileId]?.pendingNpc;
    if (assignment) assignment.textContent = event
      ? `Apply to assign entry ${event.entry} to NPC ${event.index} · Events ${event.events} (was ${event.previous || "none"})` : "";
    if (discardEvent) discardEvent.hidden = !event;
  }
  function syncMode() {
    if (!blockHost || !modeBar) return;
    const visible = activePart === "script" ? mode : "source";
    blockHost.hidden = visible === "source";
    if (mapHost && sidebar) {
      if (visible === "both" && mapHost.parentElement !== sidebar) sidebar.prepend(mapHost);
      if (visible !== "both" && mapHost.parentElement === sidebar) blockHost.parentElement!.append(mapHost);
    }
    blockHost.parentElement!.dataset.view = visible;
    for (const button of modeBar.querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.mode === visible));
    if (visible !== "blocks") partEditors.script?.refreshLayout?.();
  }
  function syncBlocks() {
    if (!blocks || !editor || mode === "source") return;
    if (applyButton!.disabled) blocks.pause(status!.className === "-error" ? "Fix the source to resume editing." : "Waiting for editable source…");
    else blocks.update(editor.getValue(), editor.getCursor().line);
  }
  modeBar?.addEventListener("click", event => {
    const next = (event.target as HTMLElement).dataset.mode;
    if (next !== "source" && next !== "blocks" && next !== "both") return;
    mode = next; selectPart("script"); syncBlocks();
  });
  discardEvent?.addEventListener("click", () => {
    if (!state.drafts[fileId]?.pendingNpc || !window.confirm("Discard all unapplied changes in this file and keep the original NPC assignment?")) return;
    decompileFromRom();
  });
  const filePicker = installBw2ScriptFilePicker(project, selector, files, fileId);
  // A command's notes stay folded so the dialogue below stays in view; opening them keeps them open while moving on.
  help?.addEventListener("toggle", (event) => { const details = event.target as HTMLElement; if (details.matches?.(".bw2-command-more")) notesOpen = (details as HTMLDetailsElement).open; }, true);
  /** What the entry tools act on: the entry or movement the cursor is in. */
  let structureTarget: { kind: "entry"; entry: number; name: string } | { kind: "movement"; name: string } | undefined;
  function setStructureTarget(focus: ReturnType<typeof sourceContext.focusAt>): void {
    structureTarget = focus?.kind === "script" && focus.entries.length ? { kind: "entry", entry: focus.entries[0], name: focus.name } : focus?.kind === "movement" ? { kind: "movement", name: focus.name } : undefined;
    if (entryTools) entryTools.hidden = !structureTarget;
    if (entryHeading) entryHeading.textContent = structureTarget?.kind === "entry" ? `Entry ${structureTarget.entry} · ${structureTarget.name}` : structureTarget ? `Movement · ${structureTarget.name}` : "";
    if (clearEntry) clearEntry.hidden = structureTarget?.kind !== "entry";
    if (removeEntry) removeEntry.hidden = structureTarget?.kind !== "entry";
    if (removeMovement) removeMovement.hidden = structureTarget?.kind !== "movement";
  }
  function setFileMenu(open: boolean, refocus = false): void {
    if (!fileMenu || !fileMenuButton) return;
    fileMenu.hidden = !open;
    fileMenuButton.setAttribute("aria-expanded", String(open));
    if (open) document.addEventListener("pointerdown", outsideFileMenu, true);
    else document.removeEventListener("pointerdown", outsideFileMenu, true);
    if (refocus) fileMenuButton.focus();
  }
  function outsideFileMenu(event: Event): void {
    const target = event.target as Node;
    if (!fileMenu?.contains(target) && !fileMenuButton?.contains(target)) setFileMenu(false);
  }
  fileMenuButton?.addEventListener("click", () => setFileMenu(Boolean(fileMenu?.hidden)));
  fileMenu?.addEventListener("keydown", (event) => { if (event.key === "Escape") { event.preventDefault(); setFileMenu(false, true); } });

  function sourceParts(): Bw2ScriptSourceParts { return { script: partEditors.script?.getValue() ?? "", definitions: partEditors.definitions?.getValue() ?? "" }; }
  function fullCursor(part: Bw2ScriptSourcePart, cursor: Bw2ScriptCursor): Bw2ScriptCursor {
    return { ...cursor, ...bw2ScriptFullPosition(sourceParts(), part, cursor) };
  }
  const tabs = [["script", scriptTab], ["definitions", definitionsTab], ["texts", textsTab], ["reference", referenceTab]] as const;
  function selectPart(part: typeof tabs[number][0]): void {
    activePart = part;
    syncMode();
    host!.hidden = part !== "script";
    definitionsHost!.hidden = part !== "definitions";
    if (textsHost) textsHost.hidden = part !== "texts";
    if (reference) {
      reference.hidden = part !== "reference";
      if (!referenceReady && part === "reference") {
        installScriptReference(reference);
        referenceReady = true;
      }
    }
    for (const [name, tab] of tabs) {
      tab?.setAttribute("aria-selected", String(name === part));
      tab?.setAttribute("tabindex", name === part ? "0" : "-1");
    }
    portraits?.refresh();
    if (part === "texts" || part === "reference") return;
    partEditors[part]?.refreshLayout?.();
    const cursor = partEditors[part]?.getCursor();
    if (cursor) updateCursor(fullCursor(part, cursor));
  }
  scriptTab.addEventListener("click", () => selectPart("script"));
  definitionsTab.addEventListener("click", () => selectPart("definitions"));
  textsTab?.addEventListener("click", () => selectPart("texts"));
  referenceTab?.addEventListener("click", () => selectPart("reference"));
  for (const [, tab] of tabs) tab?.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const index = tabs.findIndex(([name]) => name === activePart);
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowLeft" ? tabs.length - 1 : 1)) % tabs.length;
    selectPart(tabs[next][0]); tabs[next][1]?.focus();
  });

  function clearTimer(): void { if (timer !== undefined) clearTimeout(timer); timer = undefined; }
  function showError(error: unknown): void {
    previewEntryMapping = undefined;
    const local = error instanceof Bw2ScriptCompileError ? bw2ScriptPartPosition(sourceParts(), error.position) : undefined;
    const section = local?.part === "definitions" ? "Definitions" : "Script";
    status!.textContent = local && error instanceof Error ? error.message.replace(/\(line \d+, column \d+\)$/, `(${section} line ${local.position.line}, column ${local.position.column})`) : error instanceof Error ? error.message : String(error);
    status!.className = "-error";
    blocks?.pause("Fix the source to resume editing.");
    applyButton!.disabled = true;
    if (impact) impact.hidden = true;
    lastError = error instanceof Bw2ScriptCompileError ? error.position : undefined;
    editor?.setError(lastError);
    portraits?.refresh();
    errorButton!.hidden = !lastError;
    if (lastError && local) errorButton!.textContent = `Go to ${section} line ${local.position.line}, column ${local.position.column}`;
  }
  function showResult(result: CompiledBw2Script, applied = false): void {
    previewEntryMapping = applied ? undefined : result.entryChanges?.mapping;
    status!.className = applied ? "-success" : "";
    const proof = result.roundTrip;
    status!.textContent = applied ? `Applied script file ${fileId}. Export the ROM to use it in game.` : proof ? `Byte-identical original round trip verified. ${proof.editable ? "Compiled successfully. Ready to apply." : "Read-only import; unsupported bytes are preserved."}` : "Compiled successfully. Ready to apply to the loaded ROM.";
    if (result.requiresPokeAddRuntime) status!.textContent += " Apply will install the poke_add runtime.";
    for (const { bankId, count } of result.inlineDialogue ?? []) {
      status!.textContent += ` ${counted(count, "message", "messages")} ${applied ? "added to" : "will be added to"} story bank ${bankId}.`;
    }
    status!.title = proof?.warnings.join("\n") ?? "";
    errorButton!.hidden = true;
    lastError = undefined;
    editor?.setError();
    applyButton!.disabled = proof?.editable === false;
    updateAssignment();
    syncBlocks();
    const editable = Boolean(state.drafts[fileId]?.imported) && !state.drafts[fileId]?.pendingNpc && proof?.editable !== false;
    for (const button of [addEntry, removeEntry, clearEntry, addMovement, removeMovement]) if (button) button.disabled = !editable;
    if (impact) {
      const change = result.entryChanges; impact.hidden = !change;
      impact.textContent = change ? `${change.oldCount} → ${change.newCount} entries · ${counted(change.references.length + Number(!!state.drafts[fileId]?.pendingNpc), "assignment")} ${applied ? "updated" : "will update"}` : "";
      if (change?.references.length) impact.innerHTML = `<p>${escapeHtml(impact.textContent)}</p><details><summary>View assignment changes</summary><ul>${change.references.map((ref) => `<li>${escapeHtml(ref.location)}: ${ref.before} → ${ref.after}</li>`).join("")}</ul></details>`;
    }
    if (editor) updateCursor(editor.getCursor());
  }
  function validate(): void {
    clearTimer();
    if (stopped || !editor) return;
    try {
      const source = editor.getValue();
      const result = compileBw2ProjectScript(project, fileId, source);
      showResult(result);
      const current = project.narcs.scripts!.rawFiles[fileId];
      const matches = current.length === result.bytes.length && current.every((byte, index) => byte === result.bytes[index]);
      draftStatus!.textContent = matches && state.drafts[fileId]?.appliedSource === source ? "Applied source" : "Source draft · not applied";
    } catch (error) { showError(error); }
  }
  function updateCursor(cursor: Bw2ScriptCursor): void {
    if (stopped) return;
    if (!restoringCursor) rememberCursorLine(cursor.line);
    const overlayId = state.drafts[fileId]?.imported?.overlayId ?? (overlaySelector?.value === "auto" ? overlayContext?.overlayId : overlaySelector?.value ? Number(overlaySelector.value) : undefined);
    const focus = sourceContext.focusAt(cursor.line);
    if (activePart === "script" && mode !== "source") blocks?.focus(cursor.line);
    setStructureTarget(focus);
    if (sectionSelect) sectionSelect.value = focus?.line.toString() ?? "";
    const pending = state.drafts[fileId]?.pendingNpc;
    const mapFocus = focus && pending && focus.entries.includes(pending.entry) ? focus : focus && previewEntryMapping ? { ...focus, entries: previewEntryMapping.flatMap((entry, index) => focus.entries.includes(entry) ? [index + 1] : []) } : focus;
    mapPreview?.setFocus(mapFocus, cursor.text, overlayId, sourceContext.constantBindings);
    const call = sourceContext.callAt(cursor.line);
    portraits?.refresh();
    const message = bw2ScriptMessageReference(call, sourceContext.constantBindings, overlayId, cursor);
    if (message && !message.reason) {
      const variables = bw2ScriptWordLimits(project, sourceContext.callsBefore(cursor.line), sourceContext.constantBindings);
      if (Object.keys(variables).length) message.variables = variables;
    }
    texts?.setReference(message);
    const workId = sourceContext.workBindings.get(cursor.word);
    if (help && workId !== undefined) {
      const work = bw2WorkAlias(workId);
      help.innerHTML = `<code class="bw2-command-name">${escapeHtml(cursor.word)}</code><span class="bw2-command-opcode">Work 0x${workId.toString(16).padStart(4, "0")} · ${escapeHtml(work.scope)} · integer</span><p>${escapeHtml(work.description)}</p>
        ${work.scope !== "unknown" && cursor.word !== work.name ? `<p>Catalog name: <code>${escapeHtml(work.name)}</code></p>` : ""}<p class="bw2-command-note">Work variables store numbers. Compare a stage with == or !=; flag_set? reads the separate event-flag storage.</p>`;
      return;
    }
    const command = focus?.kind === "movement"
      ? bw2MovementCommandHelp(cursor.word)
      : bw2ScriptCommandHelp(cursor.word, overlayId, call?.name === cursor.word ? call.args.length : undefined)
        ?? (call ? bw2ScriptCommandHelp(call.name, overlayId, call.args.length) : undefined);
    if (!help) return;
    if (focus?.kind === "script" && cursor.line === focus.line) {
      const range = globals.ranges.find(range => range.fileId === fileId);
      const id = range && range.start + focus.entries[0] - 1;
      if (range && id !== undefined && id <= range.end) {
        help.textContent = "";
        globalActions(help, id, true);
        return;
      }
    }
    if (!command) { help.textContent = "Click a command or work name in the source to see its meaning."; return; }
    help.innerHTML = `<code class="bw2-command-name">${escapeHtml(command.name)}</code><span class="bw2-command-opcode">${command.macro ? (command.commandCount ? `Macro · ${command.commandCount} commands` : "Macro") : `${focus?.kind === "movement" ? "Movement" : "Opcode"} ${command.name === "raw_step" ? "record" : `0x${command.opcode.toString(16).padStart(4, "0")}`}`}</span><p>${escapeHtml(command.description)}</p>
      ${command.parameters.length ? `<ol>${command.parameters.map((parameter) => `<li><strong>${escapeHtml(parameter.name)}</strong> <span class="bw2-command-width">${parameter.width * 8} bit</span><p>${escapeHtml(parameter.description)}</p></li>`).join("")}</ol>` : "<p>No arguments.</p>"}
      ${command.note ? `<details class="bw2-command-more"${notesOpen ? " open" : ""}><summary>Notes</summary><p class="bw2-command-note">${escapeHtml(command.note)}</p></details>` : ""}`;
    const id = globalAt(cursor.line);
    if (id !== undefined) globalActions(help, id, false, command.macro);
  }
  function updateSourceIndex(source: string): void {
    sourceContext = buildBw2ScriptSourceContext(source, romConstants);
    if (sectionSelect) sectionSelect.innerHTML = '<option value="">Jump to entry, helper or movement…</option>' + sourceContext.definitions.map((definition) => `<option value="${definition.line}">${escapeHtml(definition.kind === "script" ? `Entry ${definition.entries[0] ?? "?"}: ${definition.name}` : `${definition.kind === "helper" ? "Helper" : definition.kind === "movement" ? "Movement" : "Block"}: ${definition.name}`)}</option>`).join("");
  }
  /** Compiles a structural edit against the ROM's entry table without changing anything yet. */
  function planStructure(edit: Bw2ScriptStructureEdit) {
    const previous = compileBw2ProjectScript(project, fileId, editor!.getValue()).entryChanges?.mapping ?? gen5ScriptEntries(project.narcs.scripts!.rawFiles[fileId]).map((_, index) => index + 1);
    const mapping = edit.mapping ? previous.map((entry) => entry === 0 ? 0 : edit.mapping![entry - 1]) : previous;
    return { edit, mapping, compiled: compileBw2ProjectScript(project, fileId, edit.source, { entryMapping: mapping }) };
  }
  function stageStructure(edit: Bw2ScriptStructureEdit): void { commitStructure(planStructure(edit)); }
  function commitStructure({ edit, mapping, compiled }: ReturnType<typeof planStructure>): void {
    editor!.setValue(edit.source); saveBw2ScriptDraft(project, fileId, edit.source);
    state.drafts[fileId].entryMapping = mapping;
    state.drafts[fileId].entryMappingSignature = bw2EntryTableSignature(compiled);
    options.onDraftChange(); editor!.focusError(edit.position); validate();
  }
  addEntry?.addEventListener("click", () => { try { if (!stopped && editor) stageStructure(addBw2ScriptEntry(editor.getValue(), undefined, romConstants)); } catch (error) { showError(error); } });
  clearEntry?.addEventListener("click", () => {
    try {
      if (stopped || !editor || structureTarget?.kind !== "entry") return;
      stageStructure(clearBw2ScriptEntry(editor.getValue(), structureTarget.entry, romConstants));
    } catch (error) { showError(error); }
  });
  removeEntry?.addEventListener("click", async () => {
    const selectedFile = fileId, target = structureTarget;
    if (target?.kind !== "entry") return;
    try {
      await prepareBw2ScriptEntryResources(project);
      if (stopped || selectedFile !== fileId || !editor) return;
      const source = editor.getValue();
      const plan = (replacement: number) => planStructure(removeBw2ScriptEntry(source, target.entry, replacement, romConstants));
      plan(0); // Anything that blocks the removal (missing map headers, an unimported file) shows before asking.
      const choices = compileBw2Script(source, romConstants).entries.filter((entry) => entry.entry !== target.entry).map((entry) => ({ entry: entry.entry, name: entry.name }));
      const replacement = await confirmBw2EntryRemoval(root, { entry: target.entry, name: target.name, choices, impact: (choice) => {
        const change = plan(choice).compiled.entryChanges;
        return { oldCount: change?.oldCount ?? choices.length + 1, newCount: change?.newCount ?? choices.length, changes: change?.references.map((ref) => `${ref.location}: ${ref.before} → ${ref.after}`) ?? [] };
      } });
      if (replacement === undefined || stopped || selectedFile !== fileId || !editor || editor.getValue() !== source) return;
      commitStructure(plan(replacement));
    } catch (error) { if (!stopped && selectedFile === fileId) showError(error); }
  });
  addMovement?.addEventListener("click", () => { try { if (!stopped && editor) stageStructure(addBw2ScriptMovement(editor.getValue(), undefined, romConstants)); } catch (error) { showError(error); } });
  removeMovement?.addEventListener("click", () => {
    try { const focus = editor && sourceContext.focusAt(editor.getCursor().line); if (focus?.kind !== "movement") throw new Error("Place the cursor in the movement definition to remove it."); stageStructure(removeBw2ScriptMovement(editor!.getValue(), focus.name, romConstants)); } catch (error) { showError(error); }
  });
  function globalAt(line: number, word?: string) {
    const call = sourceContext.callAt(line);
    if (word !== undefined && call?.name !== word) {
      if (!call || !["rt_call_global", "rt_call_global_async"].includes(call.name)) return;
      const arg = call.args[0];
      if (!(arg?.kind === "name" && arg.name === word) && !(arg?.kind === "number" && Number(word) === arg.value)) return;
    }
    return calledGlobal(call, sourceContext.constantBindings);
  }
  function globalTooltip(line: number, word: string) {
    const id = globalAt(line, word);
    if (id === undefined) return globalArgumentHint(sourceContext, globals.verified, line, word);
    const { title, description } = globalDetails(project, globals, id);
    return [title, description].filter(Boolean).join(" · ");
  }
  function visitGlobal(next: number, entry?: number, offset?: number): void {
    rememberCursor();
    fileId = next;
    state.focusEntry = entry;
    openFile(true);
    if (offset !== undefined && editor) {
      // Applied offsets are only trustworthy if the draft still matches.
      let position: SourcePosition | undefined;
      try {
        const compiled = compileBw2ProjectScript(project, fileId, editor.getValue());
        if (equalBytes(compiled.bytes, project.narcs.scripts!.rawFiles[fileId]))
          position = compiled.instructions.find(i => i.offset === offset);
      } catch { /* Keep the draft and any diagnostics visible. */ }
      if (position) editor.focusError(position);
      else status!.textContent = "Couldn’t locate this ROM call in the current source.";
    }
    options.onDraftChange();
  }
  function globalActions(container: HTMLElement, id: number, atDefinition = false, macro = false) {
    const { title, description, target } = globalDetails(project, globals, id);
    const heading = document.createElement("p");
    heading.textContent = title;
    container.append(heading);
    if (description && (!macro || !globals.verified.has(id))) {
      const purpose = document.createElement("p");
      purpose.textContent = description;
      container.append(purpose);
    }
    const action = (label: string, run: () => void) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn sm -default";
      button.textContent = label;
      button.onclick = run;
      container.append(button);
      return button;
    };
    if (target && !atDefinition) action("Go to definition", () => visitGlobal(target.fileId, target.entry));
    const find = action("Find callers", () => {
      const hits = globalCallers(project, id);
      find.disabled = true;
      find.textContent = hits.length + " applied calls";
      for (const { fileId, offset } of hits)
        action(`File ${fileId} · 0x${offset.toString(16)}`, () => visitGlobal(fileId, undefined, offset));
    });
  }
  function navigate(cursor: Bw2ScriptCursor): boolean {
    if (stopped) return false;
    const call = sourceContext.callAt(cursor.line);
    if (call?.helperOnly && cursor.word === call.name && cursor.column <= cursor.text.split("#")[0].length) {
      const helper = sourceContext.definitions.find(d => d.kind === "helper" && d.name === call.name);
      if (helper) {
        editor?.focusError({ line: helper.line, column: 1 });
        return true;
      }
    }
    const id = globalAt(cursor.line, cursor.word);
    if (id !== undefined) {
      const target = globalDetails(project, globals, id).target;
      if (!target) return false;
      visitGlobal(target.fileId, target.entry);
      return true;
    }
    const overlayId = state.drafts[fileId]?.imported?.overlayId ?? (overlaySelector?.value ? Number(overlaySelector.value) : undefined);
    const target = bw2ScriptMovementReferenceAt(cursor.text, cursor.column, overlayId);
    const position = target ? sourceContext.movementDefinition(target) : undefined;
    if (!position) return false;
    editor?.focusError(position); return true;
  }
  sectionSelect?.addEventListener("change", () => {
    const line = Number(sectionSelect.value);
    if (line > 0 && sourceContext.definitions.some((definition) => definition.line === line)) editor?.focusError({ line, column: 1 });
  });
  function updateOverlaySelector(): void {
    if (!overlaySelector || !overlayContext) return;
    const imported = state.drafts[fileId]?.imported;
    const shared = overlayContext.unassigned && imported?.overlayContext === "shared";
    const autoId = shared ? imported.overlayId : overlayContext.overlayId;
    overlaySelector.value = imported?.overlayId !== undefined && imported.overlayId !== autoId ? String(imported.overlayId) : "auto";
    overlaySelector.title = shared ? "Shared script command table" : overlayContext.description;
    const auto = overlaySelector.querySelector<HTMLOptionElement>('option[value="auto"]');
    if (auto) auto.textContent = autoId !== undefined ? `Auto — Overlay ${autoId}` : shared || overlayContext.kind === "base" ? "Auto — Base commands" : overlayContext.kind === "ambiguous" ? "Auto — Conflicting maps" : "Auto — Context unavailable";
  }
  function openFile(navigating = false): void {
    globals = scriptGlobals(project, fileId);
    blocks = undefined;
    updateAssignment();
    if (savedButton) savedButton.hidden = !projectScriptSources(project)?.[fileId];
    const saved = readEditorView(project, "script", fileId);
    const line = cursorMemory.get(project)?.get(fileId) ?? (typeof saved === "number" && Number.isSafeInteger(saved) && saved > 0 ? saved : undefined);
    restoringCursor = true;
    state.selectedFileId = fileId;
    options.onFileChange?.();
    previewEntryMapping = undefined;
    clearTimer();
    editor?.destroy();
    mapPreview?.destroy();
    texts?.destroy();
    texts = messageSidebar && textsHost ? installBw2ScriptTexts(project, messageSidebar, textsHost, fileId, () => { options.onApply(); syncBlocks(); }, () => selectPart("texts")) : undefined;
    mapPreview = installMap();
    if (help) help.textContent = "Click a command or work name in the source to see its meaning.";
    overlayContext = resolveBw2ScriptOverlay(project, fileId);
    updateOverlaySelector();
    const count = gen5ScriptEntries(project.narcs.scripts!.rawFiles[fileId]).length;
    filePicker.setSelected(fileId);
    errorButton!.hidden = true;
    lastError = undefined;
    status!.className = "";
    status!.textContent = "Decompile from ROM or write a complete script to begin.";
    draftStatus!.textContent = state.drafts[fileId] ? "Source draft" : "No authored source";
    applyButton!.disabled = true;
    for (const button of [addEntry, removeEntry, clearEntry, addMovement, removeMovement]) if (button) button.disabled = true;
    if (impact) impact.hidden = true;
    const source = state.drafts[fileId]?.source ?? `# Author ${counted(count, "entry", "entries")} for script file ${fileId}.\n# Decompile from ROM or write your script below.\n`;
    updateSourceIndex(source);
    const parts = splitBw2ScriptSource(source);
    const changed = () => {
      if (stopped || settingSource) return;
      const text = joinBw2ScriptSource(sourceParts());
      clearTimer();
      applyButton!.disabled = true;
      errorButton!.hidden = true;
      lastError = undefined;
      status!.className = "";
      status!.textContent = "Checking source…";
      blocks?.pause("");
      draftStatus!.textContent = "Source draft · not applied";
      try { saveBw2ScriptDraft(project, fileId, text); options.onDraftChange(); }
      catch (error) { showError(error); return; }
      updateSourceIndex(text);
      timer = setTimeout(validate, 250);
    };
    partEditors = {};
    partEditors.script = installBw2ScriptCodeEditor(host!, parts.script, changed, (cursor) => { if (!settingSource && activePart === "script") updateCursor(fullCursor("script", cursor)); }, { romConstants, verifiedGlobals: globals.verified, globalTooltip, bindingSource: () => joinBw2ScriptSource(sourceParts()), bindingPosition: (position) => bw2ScriptFullPosition(sourceParts(), "script", position), onNavigate: cursor => navigate(fullCursor("script", cursor)) });
    partEditors.definitions = installBw2ScriptCodeEditor(definitionsHost!, parts.definitions, changed, (cursor) => { if (!settingSource && activePart === "definitions") updateCursor(fullCursor("definitions", cursor)); }, { romConstants, verifiedGlobals: globals.verified, globalTooltip, bindingSource: () => joinBw2ScriptSource(sourceParts()), bindingPosition: (position) => bw2ScriptFullPosition(sourceParts(), "definitions", position), label: "BW2 script definitions", onNavigate: cursor => navigate(fullCursor("definitions", cursor)) });
    editor = {
      getValue: () => joinBw2ScriptSource(sourceParts()),
      setValue: (text) => {
        const parts = splitBw2ScriptSource(text);
        settingSource = true;
        try { partEditors.definitions!.setValue(parts.definitions); partEditors.script!.setValue(parts.script); }
        finally { settingSource = false; }
        updateSourceIndex(text);
        selectPart("script");
      },
      getCursor: () => { const part = activePart === "texts" || activePart === "reference" ? "script" : activePart; return fullCursor(part, partEditors[part]!.getCursor()); },
      setError: (position) => {
        partEditors.script!.setError(); partEditors.definitions!.setError();
        if (position) { const local = bw2ScriptPartPosition(sourceParts(), position); partEditors[local.part]!.setError(local.position); }
      },
      focusError: (position) => {
        const local = bw2ScriptPartPosition(sourceParts(), position);
        selectPart(local.part); partEditors[local.part]!.focusError(local.position);
      },
      destroy: () => { partEditors.script?.destroy(); partEditors.definitions?.destroy(); partEditors = {}; },
    };
    if (blockHost) blocks = installScriptBlocks(project, blockHost, fileId, {
      replace: (before, text, line) => {
        if (!editor || before !== editor.getValue()) throw Error("Source changed. Select the block again.");
        const parts = sourceParts();
        const local = bw2ScriptPartPosition(parts, { line, column: 1 });
        const next = splitBw2ScriptSource(text);
        if (next.definitions !== parts.definitions || local.part !== "script" || joinBw2ScriptSource(next) !== text)
          throw Error("This edit crosses the Definitions boundary. Edit the source directly.");
        compileBw2ProjectScript(project, fileId, text);
        partEditors.script!.editBlock!(next.script, local.position.line);
        validate();
      },
      focus: line => editor?.focusError({ line, column: 1 }),
      history: forward => { partEditors.script?.history?.(forward); validate(); },
    });
    selectPart("script");
    if (editor.getCursor) updateCursor(editor.getCursor());
    // A file opens decompiled: there is nothing to edit until it is, and a draft of the user's own stays as it is.
    const draft = state.drafts[fileId];
    const stale = draft?.imported && draft.source === draft.appliedSource && !draft.entryMapping &&
      !equalBytes(draft.imported.expectedCurrentBytes, project.narcs.scripts!.rawFiles[fileId]);
    if ((navigating || options.autoDecompile) && count > 0 && (!draft || stale)) decompileFromRom();
    else if (draft) validate();
    else syncBlocks();
    const focus = state.focusEntry;
    delete state.focusEntry;
    restoringCursor = false;
    if (focus !== undefined) showEntry(focus);
    else if (line !== undefined && line > 1 && line <= editor.getValue().split("\n").length) editor.focusError({ line, column: 1 });
  }
  function rememberCursorLine(line: number): void {
    const lines = cursorMemory.get(project) ?? new Map<number, number>();
    if (lines.get(fileId) === line) return;
    lines.set(fileId, line);
    cursorMemory.set(project, lines);
    writeEditorView(project, "script", fileId, line);
  }
  function rememberCursor(): void {
    if (!editor) return;
    try { rememberCursorLine(editor.getCursor().line); } catch { /* A closed editor has no cursor to keep. */ }
  }
  /** Puts the cursor on the script that runs as this entry. */
  function showEntry(entry: number): void {
    const definition = sourceContext.definitions.find((candidate) => candidate.kind === "script" && candidate.entries.includes(entry));
    if (!definition) {
      status!.className = "";
      status!.textContent = `Entry ${entry} isn't in this file's source.`;
      return;
    }
    editor?.focusError({ line: definition.line, column: 1 });
    if (sectionSelect) sectionSelect.value = String(definition.line);
  }
  function decompileFromRom(): void {
    clearTimer();
    if (stopped || !editor) return;
    try {
      const hadNpc = state.drafts[fileId]?.pendingNpc;
      const result = decompileBw2ProjectScript(project, fileId, overlaySelector?.value === "auto" ? {} : { overlayId: overlaySelector?.value ? Number(overlaySelector.value) : undefined });
      if (overlaySelector?.value === "auto") updateOverlaySelector();
      editor.setValue(result.source);
      if (hadNpc) { mapPreview?.destroy(); mapPreview = installMap(hadNpc.header); }
      updateAssignment();
      options.onDraftChange();
      validate();
      draftStatus!.textContent = result.sourceStatus ?? `Imported from ROM · ${counted(result.stats.structuredBlocks, "recovered block")}`;
    } catch (error) { showError(error); }
  }
  selector.addEventListener("change", () => {
    const next = Number(selector.value);
    if (!Number.isInteger(next) || !files.some((file) => file.id === next)) return;
    rememberCursor();
    fileId = next;
    openFile();
    options.onDraftChange();
  });
  compileButton.addEventListener("click", validate);
  root.querySelector<HTMLButtonElement>("#bw2-decompile")?.addEventListener("click", () => {
    setFileMenu(false);
    const draft = state.drafts[fileId];
    // Decompiling replaces the source, so unapplied edits are confirmed first.
    if (draft && draft.source !== (draft.appliedSource ?? draft.imported?.baselineSource) && !window.confirm(`Decompile script file ${fileId} from the ROM? Your unapplied edits to this file will be replaced.`)) return;
    decompileFromRom();
  });
  let applying = false;
  applyButton.addEventListener("click", async () => {
    clearTimer();
    if (stopped || !editor || applying) return;
    const applyingFile = fileId;
    try {
      const source = editor.getValue();
      const npc = state.drafts[fileId]?.pendingNpc;
      const pending = applyBw2ProjectScript(project, applyingFile, source);
      if (pending instanceof Promise) {
        applying = true;
        applyButton.disabled = true;
        status.textContent = "Installing the poke_add runtime…";
      }
      const result = pending instanceof Promise ? await pending : pending;
      if (stopped || fileId !== applyingFile) { options.onApply(); return; }
      if (editor.getValue() !== source) {
        saveBw2ScriptDraft(project, fileId, editor.getValue());
        validate();
        options.onApply();
        return;
      }
      const appliedSource = state.drafts[fileId]?.appliedSource;
      if (appliedSource !== undefined && appliedSource !== source) editor.setValue(appliedSource);
      showResult(result, true);
      if (npc && impact) impact.textContent = `Assigned entry ${npc.entry} to NPC ${npc.index} · Events ${npc.events}`;
      if (savedButton) savedButton.hidden = false;
      draftStatus.textContent = "Applied source";
      filePicker.update({ id: fileId, entries: result.entries.length, size: result.bytes.length });
      options.onApply();
      if ((npc || result.entryChanges?.references.length) && mapHost) { mapPreview?.destroy(); mapPreview = installMap(npc?.header); updateCursor(editor.getCursor()); }
      if (npc) showEntry(npc.entry);
    } catch (error) { if (!stopped && fileId === applyingFile) showError(error); }
    finally { applying = false; }
  });
  errorButton.addEventListener("click", () => { if (mode === "blocks") mode = "both"; if (lastError) editor?.focusError(lastError); });
  const portraitHost = root.querySelector<HTMLElement>("#bw2-portraits");
  if (portraitHost) portraits = installBw2ScriptPortraits(project, portraitHost, {
    getTarget: () => {
      if (!editor || activePart !== "script") return;
      const line = editor.getCursor().line;
      const overlayId = state.drafts[fileId]?.imported?.overlayId ?? overlayContext?.overlayId;
      const call = sourceContext.callAt(line);
      if (!call || !isPortraitDialogue(call, overlayId)) return;
      return { source: editor.getValue(), line: call.line, fileId, displayLine: bw2ScriptPartPosition(sourceParts(), { line: call.line, column: 1 }).position.line, ready: !applyButton.disabled };
    },
    apply: (target, member) => {
      if (!editor || fileId !== target.fileId || editor.getValue() !== target.source)
        throw new Error("The script changed while preparing the portrait. Select the dialogue again.");
      const next = insertPortraitBeforeDialogue(target.source, target.line, member);
      compileBw2ProjectScript(project, fileId, next);
      editor.setValue(next);
      editor.focusError({ line: target.line, column: 1 });
      saveBw2ScriptDraft(project, fileId, next);
      options.onDraftChange();
      validate();
    },
    onInstall: options.onApply,
  });
  dispose = () => { rememberCursor(); stopped = true; filePicker.destroy(); setFileMenu(false); clearTimer(); editor?.destroy(); mapPreview?.destroy(); texts?.destroy(); portraits?.destroy(); editor = undefined; mapPreview = undefined; texts = undefined; };
  openFile();
}
