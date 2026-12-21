/**
 * The save editor page: open a save and the ROM it belongs to, load them, edit, and
 * export. Every edit goes through `edit`, which snapshots the blocks it may change (for Undo) and refuses when the save
 * is read-only. Export downloads a new file straight away; the original is never changed.
 */
import { h } from "./ui";
import { readAscii } from "../nds/binary";
import { buildSaveContainer, editedSaveName, openSaveContainer, type SaveContainer } from "../pokeweb/save/container";
import { GAME_NAMES, SaveDocument } from "../pokeweb/save/document";
import { detectProfile, type Profile } from "../pokeweb/save/profile";
import { RomContext } from "../pokeweb/save/romContext";
import { convertSaveLayout } from "../pokeweb/save/conversion";
import { getItemExpansionStatus, itemSaveRules } from "../pokeweb/itemExpansionModel";
import { Trainer } from "../pokeweb/save/trainer";
import { readRomFileGameCode, rejectBoundlessBlackRom } from "../ui/romImportGuard";
import { clearImageCache } from "./images";
import { clearRememberedRom, loadRememberedRom, loadPokewebRom, rememberRom } from "./romStore";
import { pokemonView } from "./pokemonView";
import { bagView } from "./bagView";
import { flagsView } from "./flagsView";
import { trainerView } from "./trainerView";
import { dexView } from "./dexView";
import { logView } from "./logView";

export type Section = "pokemon" | "bag" | "flags" | "trainer" | "dex" | "log";

export type SectionView = {
  render(app: SaveEditorApp): string;
  handle(app: SaveEditorApp, action: string, element: HTMLElement, event: Event): void;
  /** Drag and drop (Pokémon slots, Bag rows). */
  drag?(app: SaveEditorApp, type: string, element: HTMLElement, event: DragEvent): void;
  key?(app: SaveEditorApp, event: KeyboardEvent): void;
};

const SECTIONS: Array<[Section, string]> = [["pokemon", "Pokémon"], ["bag", "Bag"], ["flags", "Flags and works"], ["trainer", "Trainer"], ["dex", "Pokédex"], ["log", "Battle Log"]];
const VIEWS: Record<Section, SectionView> = { pokemon: pokemonView, bag: bagView, flags: flagsView, trainer: trainerView, dex: dexView, log: logView };

type Snapshot = { label: string; blocks: Array<[number, Uint8Array]> };


export class SaveEditorApp {
  container?: SaveContainer;
  doc?: SaveDocument;
  rom?: RomContext;
  profile?: Profile;
  section: Section = "pokemon";
  /** Both files are open and the user chose Load. */
  private loaded = false;
  message = "";
  messageKind: "info" | "warn" | "error" = "info";
  /** Per-section state, kept across re-renders. */
  readonly state: Record<string, unknown> = {};
  private undoStack: Snapshot[] = [];
  private pendingSave?: { bytes: Uint8Array; name: string };
  private pendingRom?: { bytes: Uint8Array; name: string };
  private busy = "";

  constructor(readonly root: HTMLElement) {
    root.addEventListener("click", (event) => this.dispatch(event));
    root.addEventListener("change", (event) => this.dispatch(event));
    root.addEventListener("dragstart", (event) => this.dispatchDrag(event));
    root.addEventListener("dragover", (event) => this.dispatchDrag(event));
    root.addEventListener("dragenter", (event) => this.dispatchDrag(event));
    root.addEventListener("dragleave", (event) => this.dispatchDrag(event));
    root.addEventListener("drop", (event) => this.dispatchDrag(event));
    root.addEventListener("dragend", (event) => this.dispatchDrag(event));
    document.addEventListener("keydown", (event) => {
      if (this.loaded && this.doc) VIEWS[this.section].key?.(this, event);
    });
    window.addEventListener("beforeunload", (event) => {
      if (this.changeCount) { event.preventDefault(); event.returnValue = ""; }
    });
  }

  get readOnly(): string | undefined {
    if (!this.profile) return "Open a save first.";
    if (this.profile.readOnly) return this.profile.readOnly;
    if (this.profile.mismatches.length) return "The ROM doesn't match this save, so the save is read-only. Open the matching ROM.";
    return undefined;
  }

  get changeCount(): number { return this.undoStack.length; }

  say(message: string, kind: "info" | "warn" | "error" = "info"): void {
    this.message = message;
    this.messageKind = kind;
  }

  /**
   * Runs an edit against the save. Blocks listed are snapshotted first; when the edit throws they're put back and the
   * message says why. Returns whether anything changed.
   */
  edit(label: string, blocks: number[], change: () => void | string): boolean {
    const doc = this.doc;
    if (!doc) return false;
    const blocked = this.readOnly;
    if (blocked) { this.say(blocked, "warn"); this.render(); return false; }
    const snapshot: Snapshot = { label, blocks: [...new Set(blocks)].map((index) => [index, doc.block(index).slice()]) };
    try {
      const note = change();
      const changed = snapshot.blocks.some(([index, bytes]) => !bytes.every((b, i) => b === doc.block(index)[i]));
      if (changed) this.undoStack.push(snapshot);
      this.say(typeof note === "string" ? note : changed ? label : `${label}: nothing changed.`);
      this.render();
      return changed;
    } catch (error) {
      for (const [index, bytes] of snapshot.blocks) doc.block(index).set(bytes);
      this.say(error instanceof Error ? error.message : String(error), "error");
      this.render();
      return false;
    }
  }

  undo(): void {
    const snapshot = this.undoStack.pop();
    if (!snapshot || !this.doc) return;
    for (const [index, bytes] of snapshot.blocks) this.doc.block(index).set(bytes);
    this.say(`Undid: ${snapshot.label}`);
    this.render();
  }

  go(section: Section): void {
    this.section = section;
    this.message = "";
    this.render();
    window.scrollTo({ top: 0 });
  }

  // ---------- Opening ----------

  async init(): Promise<void> {
    this.render();
    const remembered = await loadRememberedRom();
    if (remembered) this.state.rememberedRom = remembered.name;
    this.state.pokewebRom = Boolean(await loadPokewebRom(true));
    this.render();
  }

  private async useFile(file: File): Promise<void> {
    const isRom = /\.nds$/iu.test(file.name);
    if (isRom && rejectBoundlessBlackRom(await readRomFileGameCode(file))) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (isRom) {
      this.rom = undefined;
      clearImageCache();
      this.pendingRom = { bytes, name: file.name };
    } else {
      this.container = undefined;
      this.doc = undefined;
      this.pendingSave = { bytes, name: file.name };
    }
    this.profile = undefined;
    await this.tryOpen();
  }

  private async tryOpen(): Promise<void> {
    if (!this.rom && this.pendingRom && rejectBoundlessBlackRom(readAscii(this.pendingRom.bytes, 12, 4))) {
      this.pendingRom = undefined;
      return;
    }
    this.message = "";
    if (this.pendingSave && !this.container) {
      try {
        this.container = openSaveContainer(this.pendingSave.bytes, this.pendingSave.name);
        this.doc = SaveDocument.open(this.container.raw);
      } catch (error) {
        this.container = undefined;
        this.doc = undefined;
        this.pendingSave = undefined;
        this.say(error instanceof Error ? error.message : String(error), "error");
      }
    }
    if (this.pendingRom && !this.rom && !this.busy) {
      const rom = this.pendingRom;
      this.busy = `Reading ${rom.name}…`;
      this.render();
      try {
        const context = await RomContext.load(rom.bytes, rom.name, (step) => { this.busy = `Reading ${rom.name}: ${step}`; this.render(); });
        if (rom !== this.pendingRom) { this.busy = ""; return this.tryOpen(); }
        this.rom = context;
        void rememberRom(rom.name, rom.bytes).catch(() => undefined);
      } catch (error) {
        if (rom !== this.pendingRom) { this.busy = ""; return this.tryOpen(); }
        this.say(`${rom.name} couldn't be read: ${error instanceof Error ? error.message : String(error)}`, "error");
        this.pendingRom = undefined;
      }
      this.busy = "";
    }
    if (this.doc && this.rom) {
      // Which patches own which bytes comes from the ROM; it's worked out here and used by the sections.
      this.profile = detectProfile(this.doc, this.rom, {});
    }
    this.render();
  }

  reset(): void {
    if (this.changeCount && !window.confirm("Close this save? Changes you haven't exported will be lost.")) return;
    this.container = undefined; this.doc = undefined; this.profile = undefined; this.pendingSave = undefined;
    this.undoStack = [];
    for (const key of Object.keys(this.state)) if (key !== "rememberedRom" && key !== "pokewebRom") delete this.state[key];
    this.section = "pokemon";
    this.loaded = false;
    this.message = "";
    this.render();
  }

  async changeRom(): Promise<void> {
    this.rom = undefined; this.pendingRom = undefined; this.profile = undefined; this.loaded = false;
    clearImageCache();
    await clearRememberedRom();
    this.state.rememberedRom = undefined;
    this.render();
  }

  // ---------- Export ----------

  private convertFile(): void {
    const { doc, rom, profile, container } = this;
    if (!doc || !rom || !profile || !container || this.readOnly || !profile.features.itemExpansion.conflict) return;
    try {
      const status = getItemExpansionStatus(rom.project);
      if (status.installed !== status.complete) throw Error("The ROM has an incomplete Item Expansion installation.");
      const target = status.installed ? "expanded" : "retail";
      const converted = convertSaveLayout(doc, target, itemSaveRules(rom.project), profile.features.fiveBox.status === "owned", rom);
      const next = detectProfile(converted, rom);
      if (next.features.itemExpansion.conflict || next.readOnly || next.mismatches.length) throw Error("The converted layout does not match this ROM.");
      this.doc = converted;
      this.profile = next;
      this.loaded = true;
      this.exportFile(true);
    } catch (error) {
      this.say(error instanceof Error ? error.message : String(error), "error");
      this.render();
    }
  }

  private exportFile(converted = false): void {
    const doc = this.doc, container = this.container;
    if (!doc || !container) return;
    try {
      const raw = doc.encode();
      const file = buildSaveContainer(container, raw);
      const url = URL.createObjectURL(new Blob([new Uint8Array(file)], { type: "application/octet-stream" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = converted
        ? container.name.replace(/(\.[^.]+)?$/u, ` (converted).${container.kind}`)
        : editedSaveName(container.name);
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.say(`Saved ${link.download}. Your original file wasn't changed.`);
    } catch (error) {
      this.say(error instanceof Error ? error.message : String(error), "error");
    }
    this.render();
  }

  // ---------- Rendering ----------

  render(): void {
    const scrollers = [...this.root.querySelectorAll<HTMLElement>("[data-keep-scroll]")].map((el) => [el.dataset.keepScroll, el.scrollTop] as const);
    this.root.innerHTML = this.html();
    for (const [key, top] of scrollers) {
      const el = this.root.querySelector<HTMLElement>(`[data-keep-scroll="${key}"]`);
      if (el) el.scrollTop = top;
    }
  }

  private html(): string {
    const doc = this.doc;
    const trainer = doc ? new Trainer(doc) : undefined;
    const ready = Boolean(doc && this.rom && this.profile && this.loaded);
    const nav = ready ? `<nav class="se-sections" aria-label="Save sections">${SECTIONS.map(([id, label]) => `<button type="button" data-act="go" data-arg="${id}"${this.section === id ? ' aria-current="page"' : ""}>${label}</button>`).join("")}</nav>` : "";
    const facts = doc && trainer ? `<dl class="se-facts">
        <div><dt>File</dt><dd>${h(this.container?.name)}</dd></div>
        <div><dt>Game</dt><dd>${GAME_NAMES[doc.game]}</dd></div>
        <div><dt>Trainer</dt><dd>${h(trainer.name)}</dd></div>
        <div><dt>ID No.</dt><dd>${String(trainer.tid).padStart(5, "0")}</dd></div>
      </dl>` : "";
    const actions = ready ? `<div class="se-top-actions">
        <button type="button" class="btn" data-act="undo"${this.changeCount ? "" : " disabled"}>Undo</button>
        <button type="button" class="btn" data-act="close">Open another save</button>
        <button type="button" class="btn -primary" data-act="export"${this.readOnly ? " disabled" : ""}>${this.changeCount ? `Export .${this.container?.kind} (${this.changeCount} ${this.changeCount === 1 ? "change" : "changes"})` : `Export .${this.container?.kind}`}</button>
      </div>` : "";
    const header = `<header class="se-top">
      <a class="se-brand" href="./">Pokeweb</a><span class="se-title">Save editor</span>${nav}${facts}${actions}
    </header>`;
    let body: string;
    if (!ready) body = this.openHtml();
    else body = VIEWS[this.section].render(this);
    const banner = ready && this.readOnly ? `<p class="se-banner -warn" role="status">${h(this.readOnly)}</p>` : "";
    const message = this.message ? `<p class="se-banner -${this.messageKind}" role="status">${h(this.message)}</p>` : "";
    return `${header}<main class="se-main">${banner}${message}${body}</main>`;
  }

  private openHtml(): string {
    const saveDone = this.doc && this.container;
    const romDone = this.rom;
    const remembered = this.state.rememberedRom as string | undefined;
    const pokeweb = this.state.pokewebRom as boolean | undefined;
    const convert = this.profile?.features.itemExpansion.conflict && !this.readOnly;
    const expanding = this.doc?.format === "retail";
    return `<section class="se-open">
      <h1>Open a save and its ROM</h1>
      <p class="se-lede">Choose the ROM you want to play. Pokeweb checks its save layout locally.</p>
      ${this.busy ? `<p class="se-banner -info" role="status">${h(this.busy)}</p>` : ""}
      <div class="se-open-grid">
        <div class="se-drop${saveDone ? " -done" : ""}" data-drop="file">
          <h2>Save</h2>
          ${saveDone ? `<p><strong>${h(this.container!.name)}</strong></p><p>${GAME_NAMES[this.doc!.game]}, ${this.doc!.format === "expanded" ? "Item Expansion layout" : "retail layout"}</p>`
            : `<p>A .sav file (512 KiB), or a DeSmuME .dsv. Drop it here or choose it.</p>`}
          <label class="btn${saveDone ? "" : " -primary"}"><input type="file" accept=".sav,.dsv,.bin" data-act="file" hidden>${saveDone ? "Choose another save" : "Choose a save"}</label>
        </div>
        <div class="se-drop${romDone ? " -done" : ""}" data-drop="file">
          <h2>ROM</h2>
          ${romDone ? `<p><strong>${h(this.rom!.fileName)}</strong></p><p>${h(this.rom!.title)} (${h(this.rom!.idCode)})</p><button type="button" class="btn" data-act="change-rom">Use another ROM</button>`
            : `<p>Choose a Black or White ROM for a BW save, or Black 2 or White 2 for a BW2 save.</p>
              <label class="btn -primary"><input type="file" accept=".nds" data-act="file" hidden>Choose a ROM</label>
              ${remembered ? `<button type="button" class="btn" data-act="use-remembered">Use ${h(remembered)} again</button>` : ""}
              ${pokeweb ? `<button type="button" class="btn" data-act="use-pokeweb">Use the ROM last opened in Pokeweb</button>` : ""}`}
        </div>
      </div>
      ${this.profile ? `<div class="se-load">
        ${[...this.profile.mismatches, ...(this.profile.readOnly ? [this.profile.readOnly] : [])].map((m) => `<p class="se-banner -warn">${h(m)}</p>`).join("")}
        ${convert ? `<p class="se-banner -warn">This ROM needs the ${expanding ? "Item Expansion" : "retail"} layout.
          ${expanding ? "Conversion clears Pal Pad trade history and keeps supported Battle Log records." : "Conversion stops if the retail Bag cannot hold your inventory."}</p>
          <button type="button" class="btn -primary se-load-btn" data-act="convert">Convert and download .${this.container!.kind}</button>` : ""}
        <button type="button" class="btn ${convert ? "" : "-primary"} se-load-btn" data-act="load">${convert ? "Edit original layout" : "Load"}</button>
      </div>` : ""}
    </section>`;
  }

  // ---------- Events ----------

  private dispatch(event: Event): void {
    const target = event.target as HTMLElement;
    const element = target.closest<HTMLElement>("[data-act]");
    if (!element) return;
    const isChange = event.type === "change";
    const isField = element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement;
    // Fields act on change; buttons and the rest on click. Checkboxes act on change only.
    if (isField && !isChange) return;
    if (!isField && isChange) return;
    const action = element.dataset.act!;
    switch (action) {
      case "file": {
        const input = element as HTMLInputElement;
        const file = input.files?.[0];
        if (file) {
          input.value = "";
          void this.useFile(file);
        }
        return;
      }
      case "use-remembered": void loadRememberedRom().then((rom) => { if (rom) { this.pendingRom = rom; void this.tryOpen(); } }); return;
      case "use-pokeweb": void loadPokewebRom().then((rom) => { if (rom) { this.pendingRom = rom; void this.tryOpen(); } else { this.say("Pokeweb has no ROM open in this browser.", "warn"); this.render(); } }); return;
      case "change-rom": void this.changeRom(); return;
      case "go": this.go(element.dataset.arg as Section); return;
      case "undo": this.undo(); return;
      case "close": this.reset(); return;
      case "export": this.exportFile(); return;
      case "convert": this.convertFile(); return;
      case "load": this.loaded = true; this.go("pokemon"); return;
      default:
        if (this.loaded && this.doc) VIEWS[this.section].handle(this, action, element, event);
    }
  }

  private dispatchDrag(event: DragEvent): void {
    const target = event.target as HTMLElement | null;
    if (!(this.doc && this.rom && this.profile && this.loaded)) {
      // Before both files are open, the whole page takes a dropped save or ROM.
      if (event.type === "dragover") event.preventDefault();
      if (event.type === "drop") {
        event.preventDefault();
        for (const file of Array.from(event.dataTransfer?.files ?? [])) void this.useFile(file);
      }
      return;
    }
    const element = target?.closest<HTMLElement>("[data-drag]");
    VIEWS[this.section].drag?.(this, event.type, element ?? (target as HTMLElement), event);
  }
}
