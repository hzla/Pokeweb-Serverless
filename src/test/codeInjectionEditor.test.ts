import * as typeIcons from "../pokeweb/battleTypeHudModel";
import { typeIconPreview } from "../pokeweb/typeIconAppearance";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createNarcStore, type ProjectState } from "../pokeweb/projectStore";
import { decodeGen5TextBank, encodeGen5TextBank } from "../pokeweb/text";
import { renderCodeInjectionEditor } from "../ui/codeInjectionEditor";
import { MENU_EVOLUTION_TITLE } from "../pokeweb/menuEvolutionModel";
import * as menuEvolution from "../pokeweb/menuEvolutionModel";
import * as battleLog from "../pokeweb/battleLogModel";
import * as candyModel from "../pokeweb/infiniteCandyModel";
import * as levelCapsModel from "../pokeweb/levelCapsModel";
import * as trainerLevelCapsModel from "../pokeweb/trainerLevelCapsModel";
import * as itemExpansionModel from "../pokeweb/itemExpansionModel";
import * as trainingItemsModel from "../pokeweb/trainingItemsModel";
import * as pmcModel from "../pokeweb/pmcModel";
import { FIVE_BOX_PMC_VERSION } from "../pokeweb/pmcFiveBoxRuntime";
import * as megaEvolutionModel from "../pokeweb/megaEvolutionModel";
import { saveMegaBattleMessageText, stageMegaRuntimeOnly, upgradeDefaultMegaResult } from "../pokeweb/megaBattleMessages";
import * as speciesExpansionModel from "../pokeweb/speciesExpansionModel";
import * as abilityExpansionModel from "../pokeweb/abilityExpansionModel";
import * as bw2ApFix from "../pokeweb/bw2ApFixModel";
import * as autoHmFieldUsage from "../pokeweb/autoHmFieldUsageModel";
import { readFileSync } from "node:fs";
import manifest from "../assets/codeinjection/quickPokeBallManifest.json";
import { NARC } from "../nds/narc";
import { addFilePath } from "../nds/fnt";
import { NintendoDSRom } from "../nds/rom";
import { exportModifiedRom } from "../pokeweb/exportRom";
import { addRomFile } from "../pokeweb/fileSystemModel";
import { getQuickPokeBallStatus, uninstallQuickPokeBall } from "../pokeweb/quickPokeBallModel";
import { parseRpm, writeRpm } from "../pokeweb/rpm";
import { uiSymbolHash } from "../pokeweb/uiRuntimeCompanion";

afterEach(() => vi.restoreAllMocks());

it.each([["B2", "black2ApFix"], ["W2", "white2ApFix"]] as const)("enables the %s AP fix on export only when requested", async (version, patchId) => {
  const project = makeProject(version);
  const setApFix = vi.spyOn(bw2ApFix, "setBw2ApFix");
  let click = async (_event: { currentTarget: unknown }) => {};
  const button = { disabled: false, textContent: "Enable on Export", addEventListener: (_event: string, fn: typeof click) => { click = fn; } };
  const root = { innerHTML: "", querySelectorAll: () => [], querySelector: (selector: string) =>
    selector === "#apply-bw2-ap-fix-btn" ? button : null };
  const dirty = vi.fn();
  renderCodeInjectionEditor(project, root as unknown as HTMLElement, dirty);
  expect(setApFix).not.toHaveBeenCalled();
  await click({ currentTarget: button });
  expect(setApFix).toHaveBeenCalledWith(project, true);
  expect(project.patches?.applied?.[patchId]).toBe(true);
  expect(root.innerHTML).toContain("Disable on Export");
  expect(dirty).toHaveBeenCalledOnce();
});

describe("optional PMC heap expansion", () => {
  it.each(["B", "W", "B2", "W2"] as const)("shows a separate opt-in sidebar action for %s", version => {
    const suffix = version === "B" || version === "W" ? "-bw1" : "";
    const project = makeProject(version, true); project.codeInjection!.pmc!.version = `13.2.4${suffix}`;
    const expand = vi.spyOn(pmcModel, "expandPmcHeapAllocation");
    const root = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
    renderCodeInjectionEditor(project, root as unknown as HTMLElement, () => {});
    const sidebar = root.innerHTML.slice(root.innerHTML.indexOf("<aside"), root.innerHTML.indexOf("</aside>"));
    expect(sidebar).toContain("Expand PMC Heap Allocation (+60kb)");
    expect(sidebar).not.toMatch(/id="expand-pmc-heap-btn"[^>]*disabled/);
    expect(expand).not.toHaveBeenCalled();
    project.codeInjection!.pmc!.version = `13.2.4-heap200${suffix}`;
    renderCodeInjectionEditor(project, root as unknown as HTMLElement, () => {});
    expect(root.innerHTML).toContain("Expand PMC Heap Allocation (+20kb)");
    expect(root.innerHTML).not.toMatch(/id="expand-pmc-heap-btn"[^>]*disabled/);
    expect(root.innerHTML).toContain("<strong>200 KiB</strong>");
    project.codeInjection!.pmc!.version = `13.2.4-heap220${suffix}`;
    renderCodeInjectionEditor(project, root as unknown as HTMLElement, () => {});
    expect(root.innerHTML).toContain(">Expand PMC Heap Allocation</button>");
    expect(root.innerHTML).toMatch(/id="expand-pmc-heap-btn"[^>]*disabled/);
    expect(root.innerHTML).toContain("<strong>220 KiB</strong>");
    expect(expand).not.toHaveBeenCalled();
  });
  it.each(["B2", "W2"] as const)("toggles native battle effects independently on %s", async version => {
    const project = makeProject(version, true);
    project.codeInjection!.pmc!.overlayId = 344;
    let click = async () => {};
    const button = { disabled: false, addEventListener: (_: string, fn: typeof click) => { click = fn; } };
    const root = { innerHTML: "", querySelectorAll: () => [],
      querySelector: (selector: string) => selector === "#effects-heap-btn" ? button : null };
    const change = vi.spyOn(pmcModel, "setEffectsGameHeap").mockImplementation(async (p, enabled) => {
      p.codeInjection!.pmc!.effectsGameHeap = enabled;
    });
    const dirty = vi.fn();
    renderCodeInjectionEditor(project, root as unknown as HTMLElement, dirty);
    expect(root.innerHTML).toContain("Use Game Heap for Battle Effects");
    expect(change).not.toHaveBeenCalled();
    await click();
    expect(root.innerHTML).toContain("Use PMC for Battle Effects");
    await click();
    expect(change.mock.calls.map(args => args[1])).toEqual([true, false]);
    expect(dirty).toHaveBeenCalledTimes(2);
  });
  it("installs expansion only after the dedicated button is pressed", async () => {
    const project = makeProject("W2", true); project.codeInjection!.pmc!.version = "13.2.4";
    let click: () => Promise<void> = async () => {};
    const button = { disabled: false, addEventListener: (_: string, fn: () => Promise<void>) => { click = fn; } }, note = { textContent: "" };
    const root = { innerHTML: "", querySelector: (selector: string) => selector === "#expand-pmc-heap-btn" ? button : selector === "#pmc-install-note" ? note : null, querySelectorAll: () => [] };
    const expand = vi.spyOn(pmcModel, "expandPmcHeapAllocation").mockResolvedValue({ overlayId: 344, overlayBaseAddress: 0x021f8000, symbolPath: "codeinjection/RPMSYM-PMC.rpm" });
    const dirty = vi.fn(); renderCodeInjectionEditor(project, root as unknown as HTMLElement, dirty);
    expect(expand).not.toHaveBeenCalled(); await click();
    expect(expand).toHaveBeenCalledOnce(); expect(expand).toHaveBeenCalledWith(project); expect(dirty).toHaveBeenCalledOnce();
  });
  it("disables expansion until PMC is installed", () => expect(renderFixture("W2")).toMatch(/id="expand-pmc-heap-btn"[^>]*disabled/));
  it("toggles five-box mode from the White 2 PMC sidebar and shows its estimated budget", async () => {
    const project = makeProject("W2", true);
    let click: () => Promise<void> = async () => {};
    const button = { disabled: false, addEventListener: (_: string, fn: () => Promise<void>) => { click = fn; } };
    const root = { innerHTML: "", querySelector: (selector: string) => selector === "#five-box-pmc-btn" ? button : null,
      querySelectorAll: () => [] };
    const change = vi.spyOn(pmcModel, "setFiveBoxPmcMode").mockImplementation(async (state, enabled) => {
      const version = enabled ? FIVE_BOX_PMC_VERSION : "13.2.4-heap220";
      state.codeInjection!.pmc!.version = version;
      return { version, overlayId: 344, overlayBaseAddress: 0x021fd0c0, symbolPath: pmcModel.PMC_SYMBOL_PATH };
    });
    const dirty = vi.fn();
    renderCodeInjectionEditor(project, root as unknown as HTMLElement, dirty);
    expect(root.innerHTML).toContain("Enable Five-Box Mode (+72kb)");
    expect(root.innerHTML).toContain("Repurposes PC box 6-24 for more PMC Heap");
    expect(change).not.toHaveBeenCalled();
    await click();
    expect(change).toHaveBeenLastCalledWith(project, true);
    expect(root.innerHTML).toContain("Restore 24 PC Boxes");
    expect(root.innerHTML).toContain("276 KiB budget");
    expect(root.innerHTML).not.toContain('id="expand-pmc-heap-btn"');
    await click();
    expect(change).toHaveBeenLastCalledWith(project, false);
    expect(dirty).toHaveBeenCalledTimes(2);
    expect(renderFixture("B2", true)).not.toContain('id="five-box-pmc-btn"');
  });
});

describe("Training Items updates", () => {
  it("allows an existing Training Items update when legacy C-Gear blocks Item Expansion installation", () => {
    vi.spyOn(itemExpansionModel, "getItemExpansionStatus").mockReturnValue({
      supported: true, installed: true, complete: true, updateAvailable: false, compatible: false,
      canUninstall: false, authoredExtraItems: 29, message: "Update C-Gear Quick Actions before installing Item Expansion.",
    });
    const training = vi.spyOn(trainingItemsModel, "getTrainingItemsStatus").mockReturnValue("update");
    expect(renderFixture("B2", true)).toMatch(/id="install-training-items-btn" type="button"\s*>\s*Update Training Items/u);
    training.mockReturnValue("available");
    expect(renderFixture("B2", true)).toMatch(/id="install-training-items-btn" type="button" disabled>\s*Add Training Items/u);
  });
});

describe("Hard Level Caps updates", () => {
  it("installs the optional trainer companion only from its own button", async () => {
    vi.spyOn(trainerLevelCapsModel, "getTrainerLevelCapsStatus").mockReturnValue({
      supported: true, compatible: true, installed: false, message: "Ready.",
    });
    const install = vi.spyOn(trainerLevelCapsModel, "installTrainerLevelCaps").mockResolvedValue();
    let click: () => Promise<void> = async () => {};
    const button = { disabled: false, addEventListener: (_: string, handler: typeof click) => { click = handler; } };
    const root = { innerHTML: "", querySelector: (selector: string) => selector === "#install-trainer-level-caps-btn" ? button : null, querySelectorAll: () => [] };
    const project = makeProject("W2", true), dirty = vi.fn();
    renderCodeInjectionEditor(project, root as unknown as HTMLElement, dirty);
    expect(root.innerHTML).toContain("Lvl Cap after Win");
    expect(install).not.toHaveBeenCalled(); await click();
    expect(install).toHaveBeenCalledOnce(); expect(install).toHaveBeenCalledWith(project); expect(dirty).toHaveBeenCalledOnce();
  });
  it("offers an update when the installed cap DLL needs to match Candy", () => {
    vi.spyOn(levelCapsModel, "getLevelCapsStatus").mockReturnValue({
      supported: true, compatible: true, installed: true, updateAvailable: true, candyItemId: 113, message: "Update available",
    });
    const html = renderFixture("W2");
    const card = html.slice(html.indexOf("<h2>Hard Level Caps</h2>"), html.indexOf("<h2>Trainer Level Caps</h2>"));
    expect(card).toContain("Update available");
    expect(card).toMatch(/id="install-level-caps-btn" type="button"\s*>\s*Update Hard Level Caps/u);
  });
});

describe("Type Icons appearance picker", () => {
  it("switches the Singles and Triples captures and recolors both outlined swatches", () => {
    vi.spyOn(typeIcons, "getBattleTypeHudStatus").mockReturnValue({ supported: true, compatible: true, checked: true,
      installed: false, updateAvailable: false, canUninstall: false, pmcInstalled: false, message: "Ready" });
    const listeners = new Map<string, () => void>(), picker = { hidden: false };
    const input = { value: "#d6d6d6", addEventListener: (event: string, fn: () => void) => listeners.set(event, fn) };
    const cards = ["letters", "circular", "solid", "chips"].map(variant => ({
      dataset: { typeIconVariantCard: variant }, image: { src: "" }, selected: false, pressed: "",
      classList: { toggle: (_name: string, value: boolean) => { cards.find(c => c.dataset.typeIconVariantCard === variant)!.selected = value; } },
      setAttribute: (_name: string, value: string) => { cards.find(c => c.dataset.typeIconVariantCard === variant)!.pressed = value; },
      addEventListener: (_event: string, fn: () => void) => listeners.set(variant, fn),
      querySelector: (): { src: string } => cards.find(c => c.dataset.typeIconVariantCard === variant)!.image,
    }));
    const previews = ["singles", "triples"].map(format => ({ dataset: { typeIconBattlePreview: format }, src: "" }));
    const root = { innerHTML: "", querySelector: (selector: string) => selector === "#type-icon-border-color" ? input : selector === ".type-icon-border-color" ? picker : null,
      querySelectorAll: (selector: string) => selector === "[data-type-icon-variant-card]" ? cards : selector === "[data-type-icon-battle-preview]" ? previews : [] };
    const project = makeProject("W2"); renderCodeInjectionEditor(project, root as unknown as HTMLElement, () => {});
    expect(root.innerHTML).not.toContain('<select id="type-icon-variant"');
    expect(root.innerHTML).toContain('data-type-icon-variant-card="circular"');
    expect(root.innerHTML).toContain('data-type-icon-variant-card="chips"');
    expect(root.innerHTML).toMatch(/data-type-icon-battle-preview="singles"[^>]+type-icons-letters-singles\.png[^>]+loading="lazy"/u);
    expect(root.innerHTML).toMatch(/data-type-icon-battle-preview="triples"[^>]+type-icons-letters-triples\.png[^>]+loading="lazy"/u);
    listeners.get("circular")!(); expect(cards[1]!.selected).toBe(true); expect(cards[1]!.pressed).toBe("true"); expect(picker.hidden).toBe(false);
    expect(previews.map(({ src }) => src)).toEqual([expect.stringMatching(/type-icons-circular-singles\.png$/u), expect.stringMatching(/type-icons-circular-triples\.png$/u)]);
    listeners.get("input")!();
    expect(cards[0]!.image.src).toBe(typeIconPreview("letters", "#d6d6d6"));
    expect(cards[1]!.image.src).toBe(typeIconPreview("circular", "#d6d6d6")); expect(cards[2]!.image.src).toBe("");
    listeners.get("solid")!(); expect(picker.hidden).toBe(true);
    expect(previews.map(({ src }) => src)).toEqual([expect.stringMatching(/type-icons-solid-singles\.png$/u), expect.stringMatching(/type-icons-solid-triples\.png$/u)]);
    listeners.get("chips")!(); expect(picker.hidden).toBe(true); expect(cards[3]!.selected).toBe(true);
    expect(previews.map(({ src }) => src)).toEqual([expect.stringMatching(/type-icons-chips-singles\.png$/u), expect.stringMatching(/type-icons-chips-triples\.png$/u)]);
    listeners.get("letters")!(); expect(picker.hidden).toBe(false);
    renderCodeInjectionEditor(project, root as unknown as HTMLElement, () => {});
    expect(root.innerHTML).toContain('value="#d6d6d6"');
  });
});

describe("Move Effectiveness Preview", () => {
  it("recolors the battle glyphs and restores the defaults without changing the Doubles example", () => {
    const keys = ["superEffective", "notVeryEffective", "immune"] as const;
    const defaults = typeIcons.DEFAULT_MOVE_HIGHLIGHT_COLORS;
    const colors = ["#05fe0b", "#224b86", "#6720a3"];
    const expected = ["#00ff08", "#214a84", "#6321a5"];
    const glyphs = keys.map(() => ({ style: { backgroundColor: "" } }));
    const samples = keys.map(() => ({ style: { color: "" } }));
    const changes: (() => void)[] = [];
    const inputs = keys.map((key, index) => ({
      value: defaults[key], dataset: { moveHighlightColor: key },
      addEventListener: (_event: string, handler: () => void) => { changes[index] = handler; },
      dispatchEvent: () => changes[index]!(),
    }));
    let reset = () => {};
    const nodes = Object.fromEntries(keys.flatMap((key, index) => [
      [`[data-move-highlight-glyph="${key}"]`, glyphs[index]],
      [`[data-move-highlight-sample="${key}"]`, samples[index]],
    ]));
    const root = {
      innerHTML: "",
      querySelector: (selector: string) => selector === "#reset-move-highlight-colors"
        ? { addEventListener: (_event: string, handler: () => void) => { reset = handler; } }
        : nodes[selector] ?? null,
      querySelectorAll: (selector: string) => selector === "[data-move-highlight-color]" ? inputs : [],
    };
    renderCodeInjectionEditor(makeProject("W2"), root as unknown as HTMLElement, () => {});
    expect(root.innerHTML).toContain("Doubles target selection");
    expect(root.innerHTML).toContain("move-effectiveness-doubles.png");
    expect(root.innerHTML.match(/data-move-highlight-glyph=/gu)).toHaveLength(3);
    inputs.forEach((input, index) => {
      input.value = colors[index]!;
      input.dispatchEvent();
    });
    expect(glyphs.map(glyph => glyph.style.backgroundColor)).toEqual(expected);
    expect(samples.map(sample => sample.style.color)).toEqual(expected);
    reset();
    expect(inputs.map(input => input.value)).toEqual(keys.map(key => defaults[key]));
    expect(glyphs.map(glyph => glyph.style.backgroundColor)).toEqual(["#f7d652", "#9cadc6", "#ff4242"]);
  });
});

describe("Infinite Candy item selection", () => {
  it("shows no badge for the validated default slot when item 622 is occupied", () => {
    const status = vi.spyOn(candyModel, "getInfiniteCandyStatus").mockReturnValue({ supported: true, compatible: true,
      installed: false, itemId: 113, message: "Ready" });
    const html = renderFixture("W2");
    expect(status).toHaveBeenCalledWith(expect.anything(), undefined);
    expect(html).toMatch(/id="infinite-candy-item-id"[^>]*value="113"/u);
    expect(html).toMatch(/id="infinite-candy-status"><\/span>/u);
    expect(html).toMatch(/id="install-infinite-candy-btn" type="button"\s*>/u);
  });
  it("updates compatibility and the install button when the selected ID changes", () => {
    vi.spyOn(candyModel, "getInfiniteCandyStatus").mockImplementation((_project, itemId = 622) => ({
      supported: true, compatible: itemId === 113, installed: false, itemId, message: itemId === 113 ? "Ready" : "Occupied item slot",
    }));
    const handlers = new Map<string, () => void>();
    const input = { valueAsNumber: 113, addEventListener: (name: string, action: () => void) => handlers.set(name, action) };
    const button = { disabled: true, addEventListener: () => {} }, note = { textContent: "" }, badge = { innerHTML: "" };
    const nodes: Record<string, unknown> = { "#infinite-candy-item-id": input, "#install-infinite-candy-btn": button,
      "#infinite-candy-note": note, "#infinite-candy-status": badge };
    const root = { innerHTML: "", querySelector: (selector: string) => nodes[selector] ?? null, querySelectorAll: () => [] };
    renderCodeInjectionEditor(makeProject("W2"), root as unknown as HTMLElement, () => {});
    expect(root.innerHTML).toContain('id="infinite-candy-item-id" type="number"');
    handlers.get("input")!();
    expect(button.disabled).toBe(false); expect(note.textContent).toBe(""); expect(badge.innerHTML).toBe("");
    input.valueAsNumber = 50; handlers.get("input")!();
    expect(button.disabled).toBe(true); expect(note.textContent).toBe("Occupied item slot");
  });
  it("retains and locks the installed item ID on reopening the editor", () => {
    vi.spyOn(candyModel, "getInstalledInfiniteCandyItemId").mockReturnValue(113);
    vi.spyOn(candyModel, "getInfiniteCandyStatus").mockReturnValue({ supported: true, compatible: true, installed: true, itemId: 113, message: "Installed" });
    const html = renderFixture("W2");
    expect(html).toMatch(/id="infinite-candy-item-id"[^>]*value="113"[^>]*readonly/u);
  });
});

function makeProject(version: "W2" | "B2" | "B" | "W", pmcInstalled = false): ProjectState {
  const idCode = { W2: "IRDO", B2: "IREO", B: "IRBO", W: "IRAO" }[version];
  const bytes = new Uint8Array(0x200);
  bytes.set(new TextEncoder().encode(idCode), 12);
  const project: ProjectState = {
    originalRomBytes: bytes,
    session: { romName: "fixture", baseRom: version === "B" || version === "W" ? "BW" : "BW2", baseVersion: version, fairy: false, fileIds: {}, blacklist: [] },
    romInfo: { title: "fixture", idCode, fileName: "fixture.nds", size: 0x200 },
    arm9: new Uint8Array(), overlays: {}, narcs: {}, texts: { banks: {} }, formats: {}, trpokInfo: [],
  };
  if (pmcInstalled) project.codeInjection = { pmc: { overlayId: 237, overlayBaseAddress: 0x02217d20, overlayPath: "overlay/overlay_0237.bin", symbolPath: "codeinjection/RPMSYM-PMC.rpm" } };
  return project;
}

function renderFixture(version: "W2" | "B2" | "B" | "W", pmcInstalled = false): string {
  const project = makeProject(version, pmcInstalled);
  const root = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
  renderCodeInjectionEditor(project, root as unknown as HTMLElement, () => {});
  return root.innerHTML;
}

describe("Terastallization patch access", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each(["B2", "W2"] as const)("exposes one gated install in Major Features on %s", version => {
    vi.stubGlobal("location", { hostname: "example.invalid", search: "" });
    expect(renderFixture(version)).not.toContain('id="tera-panel"');
    vi.stubGlobal("location", { hostname: "example.invalid", search: "?okWithAI=true" });
    const html = renderFixture(version);
    const category = html.slice(html.indexOf('id="code-injection-panel-major-features"'), html.indexOf('id="code-injection-panel-add-ons"'));
    expect(category.match(/id="tera-panel"/g)).toHaveLength(1);
    expect(category).toMatch(/data-apply\s*>Install Terastallization</);
    expect(category).toContain("Tera Orb + 17 Tera Shards");
    expect(category).toContain("Expanded animation engine");
    expect(category).toContain("teraWater.gif");
    expect(category).toContain("megaEnhanced.gif");
    expect(category).toContain("megaOriginal.gif");
    expect(category).toContain('data-mega-choice value="enhanced" checked');
    expect(category).toContain('data-mega-choice value="original"');
    expect(renderFixture("W")).not.toContain("data-mega-picker");
    expect(renderFixture("W")).not.toContain('id="tera-panel"');
  });
});

describe("supported ROM labels", () => {
  it.each(["B", "W", "B2", "W2"] as const)("shows each patch's base support on %s", version => {
    const cards = renderFixture(version).match(/<section class="code-injection-panel"[^>]*>[\s\S]*?<\/section>/gu) ?? [];
    const card = (title: string) => cards.find(html => html.includes(`<h2>${title}</h2>`)) ?? "";
    const allGames = "US Black, White, Black 2, and White 2 (revision 0)";
    for (const title of ["Type Icons", "Move Effectiveness Preview", "Summary IV/EV Viewer", "Infinite Rare Candy", "Trainer Level Caps"]) {
      const html = card(title);
      expect(html).toContain(`<span>Supported ROMs</span><strong>${allGames}</strong>`);
      expect(html).toContain('data-code-injection-supported="true"');
    }
    expect(card("Trainer Battle Log")).toContain("<span>Supported ROMs</span><strong>US Black, White, Black 2, and White 2</strong>");
    expect(card("Party Menu Learnset/Dex Viewer")).toContain(`<span>Supported ROMs</span><strong>${allGames}</strong>`);
    expect(card("Party Menu Learnset/Dex Viewer")).toContain('data-code-injection-supported="true"');
    expect(card("Trainer Field Conditions")).toContain("<span>Supported ROMs</span><strong>US Black 2 and White 2 (revision 0)</strong>");
    expect(card("Trainer Field Conditions")).toContain(`data-code-injection-supported="${version.endsWith("2")}"`);
    expect(card("Instant Fast Text")).toContain("<span>Supported ROMs</span><strong>US White 2 (revision 0)</strong>");
    expect(card("Instant Fast Text")).toContain(`data-code-injection-supported="${version === "W2"}"`);
  });

  it.each([
    ["B2", "Black2Upgrade.dll"],
    ["W2", "White2Upgrade.dll"],
  ] as const)("describes existing expansion conflicts on %s in feature terms", (version, dll) => {
    vi.spyOn(megaEvolutionModel, "canUseMegaEvolutionInstaller").mockReturnValue(true);
    vi.spyOn(speciesExpansionModel, "canUseSpeciesExpansionInstaller").mockReturnValue(true);
    const project = makeProject(version);
    addRomFile(project, `patches/${dll}`, new Uint8Array());
    const root = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
    renderCodeInjectionEditor(project, root as unknown as HTMLElement, () => {});
    const cards = root.innerHTML.match(/<section class="code-injection-panel"[^>]*>[\s\S]*?<\/section>/gu) ?? [];
    expect(cards.find(html => html.includes("<h2>Item Expansion</h2>"))).toContain("The installed expansion already manages items and the save format.");
    expect(cards.find(html => html.includes("<h2>Regional Forms</h2>"))).toContain("This ROM already includes regional forms from an expansion.");
    expect(cards.find(html => html.includes("<h2>Species Expansion</h2>"))).toContain("This ROM already includes a species expansion.");
    expect(cards.find(html => html.includes("<h2>Infinite Rare Candy</h2>"))).toContain("The installed expansion reserves item 622.");
    const copy = cards.join("").replaceAll(`patches/${dll}`, "");
    expect(copy.match(/(?:Black|White)\s*2\s*Upgrade/giu) ?? []).toEqual([]);
  });
});

describe("Quick Poké Ball bundle", () => {
  const bundle = (name: string) => new Uint8Array(readFileSync(new URL(`../assets/codeinjection/${name}`, import.meta.url)));

  it.each(["B", "W", "B2", "W2"] as const)("recognizes and removes the staged %s runtime pair and art together", async version => {
    const project = makeProject(version);
    project.originalRomBytes = undefined;
    const profile = manifest.games[version];
    addRomFile(project, `patches/${profile.fileName}`, bundle(profile.fileName));
    addRomFile(project, manifest.archivePath, bundle("quickPokeBall.narc"));
    expect(getQuickPokeBallStatus(project)).toMatchObject({ installed: false, compatible: true, canUninstall: true });
    addRomFile(project, `patches/${profile.session.fileName}`, bundle(profile.session.fileName));
    expect(getQuickPokeBallStatus(project)).toMatchObject({ installed: true, compatible: true, canUninstall: true });
    await uninstallQuickPokeBall(project);
    expect(project.fileSystem?.additions).toEqual({});
  });

  it("removes embedded Quick Poké Ball files as a group and protects external consumers", async () => {
    const project = makeProject("W2");
    const profile = manifest.games.W2;
    const paths = [`patches/${profile.fileName}`, `patches/${profile.session.fileName}`, manifest.archivePath];
    const rom = new NintendoDSRom(project.originalRomBytes!);
    const files = [bundle(profile.fileName), bundle(profile.session.fileName), bundle("quickPokeBall.narc"), new Uint8Array([42])];
    rom.files = files;
    for (const [index, path] of [...paths, "other/untouched.bin"].entries()) rom.filenames = addFilePath(rom.filenames, path, index);
    project.originalRomBytes = rom.save({ filenames: rom.filenames });

    const consumerPath = "lib/QuickBallConsumer.dll";
    addRomFile(project, consumerPath, writeRpm({
      code: new Uint8Array(),
      bssSize: 0,
      baseAddress: 0,
      metadata: {},
      relocations: [],
      symbols: [{ name: null, address: uiSymbolHash("PokewebQuickBallChoice"), type: "VALUE", size: 2, attributes: 2 }],
    }, { ident: "DLXF" }));
    expect(getQuickPokeBallStatus(project)).toMatchObject({ installed: true, canUninstall: false });
    await expect(uninstallQuickPokeBall(project)).rejects.toThrow(/could not be verified/u);
    expect(project.fileSystem?.tombstones).toBeUndefined();
    delete project.fileSystem!.additions![consumerPath];
    expect(getQuickPokeBallStatus(project).canUninstall).toBe(true);
    await uninstallQuickPokeBall(project);
    const exported = new NintendoDSRom(await exportModifiedRom(project));
    for (const path of paths) expect(exported.filenames.idOf(path)).toBeUndefined();
    for (const id of [0, 1, 2]) expect(exported.files[id]).toHaveLength(0);
    expect(exported.fileId("other/untouched.bin")).toBe(3);
    expect(exported.getFileByName("other/untouched.bin")).toEqual(files[3]);
  });

  it("recognizes reserialized graphics and rejects changed sprite bytes", () => {
    const project = makeProject("W2");
    project.originalRomBytes = undefined;
    addRomFile(project, `patches/${manifest.games.W2.fileName}`, bundle(manifest.games.W2.fileName));
    addRomFile(project, `patches/${manifest.games.W2.session.fileName}`, bundle(manifest.games.W2.session.fileName));
    const archive = new NARC(bundle("quickPokeBall.narc"));
    addRomFile(project, manifest.archivePath, archive.save());
    expect(getQuickPokeBallStatus(project)).toMatchObject({ installed: true, compatible: true });
    archive.files[3]![12] ^= 1;
    addRomFile(project, manifest.archivePath, archive.save());
    expect(getQuickPokeBallStatus(project)).toMatchObject({ installed: false, compatible: false });
  });

  it.each(["B", "W", "B2", "W2"] as const)("keeps only the %s session companion resident", version => {
    const profile = manifest.games[version];
    const battle = parseRpm(bundle(profile.fileName), { allowedMagics: ["DLXF"] });
    const session = parseRpm(bundle(profile.session.fileName), { allowedMagics: ["DLXF"] });
    const segments = (rpm: typeof battle) => [...new Set(rpm.relocations.map(r => r.target.module).filter(m => m !== "base"))];
    const choice = uiSymbolHash("PokewebQuickBallChoice");
    expect(segments(battle)).toEqual([version.length === 1 ? "93" : "167"]);
    expect(segments(session)).toEqual(["ARM9"]);
    expect(battle.symbols.filter(s => s.attributes & 2).map(s => s.address)).toEqual([choice]);
    expect(session.symbols.some(s => (s.attributes & 1) && s.nameHash === choice && s.size === 2)).toBe(true);
    expect(Number(session.metadata.PMCModulePriority)).toBeLessThan(Number(battle.metadata.PMCModulePriority));
  });

  it("rejects a corrupt session companion", () => {
    const project = makeProject("W2");
    project.originalRomBytes = undefined;
    const name = manifest.games.W2.session.fileName;
    const session = bundle(name);
    session[32] ^= 1;
    const path = `patches/${name}`;
    addRomFile(project, path, session);
    expect(getQuickPokeBallStatus(project)).toMatchObject({
      installed: false, compatible: false, message: `Quick Poké Ball does not recognize ${path}.`,
    });
  });

  it("keeps the arrow backing and quantity area inside every tab's border", () => {
    const archive = new NARC(bundle("quickPokeBall.narc"));
    for (const sprite of archive.files.slice(3)) {
      const pixel = (x: number, y: number) => {
        const offset = (Math.floor(y / 8) * 4 + Math.floor(x / 8)) * 32 + (y % 8) * 4 + Math.floor(x % 8 / 2);
        return (sprite[offset]! >>> ((x % 2) * 4)) & 15;
      };
      for (let y = 14; y < 29; y++) {
        expect(pixel(27, y)).toBe(2 + ((13 + Math.floor(y / 2)) & 1));
        expect([pixel(28, y), pixel(29, y), pixel(30, y), pixel(31, y)]).toEqual([4, 4, 5, 6]);
      }
      expect([pixel(24, 15), pixel(24, 26)]).toEqual([7, 7]);
      for (let y = 31; y <= 35; y++) {
        for (let x = 7; x <= 21; x++) {
          expect(pixel(x, y)).toBe(2 + ((Math.floor(x / 2) + Math.floor(y / 2)) & 1));
        }
        expect(pixel(30, y)).toBe(5);
      }
      expect(pixel(14, 40)).toBe(4);
    }
  });

  it("rejects a different module claiming the same battle hooks", () => {
    const project = makeProject("W2");
    project.originalRomBytes = undefined;
    const changedDll = bundle(manifest.games.W2.fileName);
    changedDll[32] ^= 1;
    addRomFile(project, "patches/OtherBattlePatch.dll", changedDll);
    expect(getQuickPokeBallStatus(project)).toMatchObject({
      compatible: false, message: "Quick Poké Ball conflicts with patches/OtherBattlePatch.dll.",
    });
  });
});

describe("archived save-menu patch", () => {
  it.each(["B", "W", "B2", "W2"] as const)("offers no save-menu installer or settings on %s", version => {
    const html = renderFixture(version);
    expect(html).not.toContain("Interactive Save Menu");
    expect(html).not.toContain("install-save-menu-btn");
    expect(html).not.toContain("save-menu-version-label");
    expect(html).not.toContain("save-menu-song");
  });
});

describe("code-injection design credits", () => {
  it.each(["W2", "B2"] as const)("credits TrustyPeaches only on the requested %s cards", (version) => {
    const cards = renderFixture(version).match(/<section class="code-injection-panel"[^>]*>[\s\S]*?<\/section>/g) ?? [];
    for (const title of ["Party Menu Learnset/Dex Viewer", "Type Icons"]) {
      const card = cards.find(html => html.includes(`<h2>${title}</h2>`));
      expect(card).toBeDefined();
      expect(card).toContain(`class="code-injection-credits" aria-label="${title} credits"`);
      expect(card!.replace(/<[^>]*>/g, " ").replace(/\s+/g, " "))
        .toContain("Designed in collaboration with TrustyPeaches");
    }
    expect(cards.filter(html => html.includes("TrustyPeaches"))).toHaveLength(2);
    expect(cards.find(html => html.includes("<h2>Move Effectiveness Preview</h2>")))
      .not.toContain("TrustyPeaches");
  });
});

describe("BW1 Learnset layout previews", () => {
  it.each(["B", "W"] as const)("shows the BW1 captures and both layout choices on %s", version => {
    const card = renderFixture(version).match(/<section class="code-injection-panel"[^>]*>[\s\S]*?<\/section>/g)!
      .find(html => html.includes("<h2>Party Menu Learnset/Dex Viewer</h2>"))!;
    expect(card).toContain('data-learnset-upper-layout="classic" aria-pressed="false"');
    expect(card).toContain('data-learnset-upper-layout="three-cards" aria-pressed="true"');
    expect(card).toContain("learnset-bw1-classic.png");
    expect(card).toContain("learnset-bw1-three-cards.png");
  });
});

describe("unsupported patch visibility", () => {
  it.each(["B", "W", "B2", "W2"] as const)("shows Nature Palettes by default only for supported %s ROMs", version => {
    const card = renderFixture(version).match(/<section class="code-injection-panel"[^>]*>[\s\S]*?<\/section>/g)!
      .find(html => html.includes("<h2>Nature Palettes</h2>"))!;
    expect(card).toBeDefined();
    const opening = card.slice(0, card.indexOf(">"));
    const supported = version === "B2" || version === "W2";
    expect(opening).toContain(`data-code-injection-supported="${supported}"`);
    expect(/\bhidden\b/u.test(opening)).toBe(!supported);
  });
  it.each(["B", "W"] as const)("shows all five released graphical patches by default on %s", version => {
    const cards = renderFixture(version).match(/<section class="code-injection-panel"[^>]*>[\s\S]*?<\/section>/g)!;
    for (const title of ["Summary IV/EV Viewer", "Type Icons", "Move Effectiveness Preview", "Party Menu Learnset/Dex Viewer", MENU_EVOLUTION_TITLE]) {
      const card = cards.find(html => html.includes(`<h2>${title}</h2>`));
      expect(card, title).toBeDefined();
      const opening = card!.slice(0, card!.indexOf(">"));
      expect(opening, title).toContain('data-code-injection-supported="true"');
      expect(opening, title).not.toMatch(/\bhidden\b/u);
    }
  });
  it.each(["B", "W"] as const)("hides unsupported patches on %s while keeping supported patches and PMC visible", version => {
    const html = renderFixture(version);
    const cards = html.match(/<section class="code-injection-panel"[^>]*>[\s\S]*?<\/section>/g)!;
    for (const card of cards) {
      const opening = card.slice(0, card.indexOf(">"));
      expect(opening).toContain("data-code-injection-supported=");
      expect(/\bhidden\b/u.test(opening)).toBe(opening.includes('data-code-injection-supported="false"'));
    }
    expect(cards.find(card => card.includes("<h2>Trainer Battle Log</h2>")))
      .toContain('data-code-injection-supported="true"');
    expect(cards.find(card => card.includes("<h2>C-Gear Quick Actions</h2>")))
      .toContain('data-code-injection-supported="true"');
    expect(html.slice(html.indexOf("<aside"), html.indexOf("</aside>")))
      .toContain('id="show-unsupported-patches"');
    expect(html).not.toMatch(/id="show-unsupported-patches" checked/u);
    expect(html).toContain("<h2>PMC Runtime</h2>");
  });

  it.each(["B2", "W2"] as const)("preserves the existing %s default with all patches shown", version => {
    const html = renderFixture(version);
    expect(html).toMatch(/id="show-unsupported-patches" checked/u);
    expect(html).not.toMatch(/data-code-injection-supported="false" hidden/u);
  });

  it("toggles existing cards without redrawing or dirtying the ROM, remembers the choice, and explains empty categories", () => {
    const project = makeProject("B");
    const supported = { hidden: false, dataset: { codeInjectionSupported: "true" } };
    const unsupported = { hidden: false, dataset: { codeInjectionSupported: "false" } };
    const message = { hidden: true };
    const emptyPanel = {
      insertAdjacentHTML: vi.fn(),
      querySelector: () => message,
      querySelectorAll: () => [unsupported],
    };
    let change = () => {};
    const toggle = { checked: false, addEventListener: (_event: string, callback: () => void) => { change = callback; } };
    const root = {
      innerHTML: "",
      querySelector: (selector: string) => selector === "#show-unsupported-patches" ? toggle : null,
      querySelectorAll: (selector: string) => selector === "[data-code-injection-supported]" ? [supported, unsupported]
        : selector === ".code-injection-tab-panel" ? [emptyPanel] : [],
    };
    const onDirty = vi.fn();
    const render = () => renderCodeInjectionEditor(project, root as unknown as HTMLElement, onDirty);
    render();
    const initialMarkup = root.innerHTML;
    expect(supported.hidden).toBe(false);
    expect(unsupported.hidden).toBe(true);
    expect(message.hidden).toBe(false);
    expect(emptyPanel.insertAdjacentHTML).toHaveBeenCalledWith("beforeend", expect.stringContaining("No supported patches in this category"));

    toggle.checked = true;
    change();
    expect(supported.hidden).toBe(false);
    expect(unsupported.hidden).toBe(false);
    expect(message.hidden).toBe(true);
    expect(root.innerHTML).toBe(initialMarkup);
    expect(onDirty).not.toHaveBeenCalled();
    render();
    expect(root.innerHTML).toMatch(/id="show-unsupported-patches" checked/u);

    toggle.checked = false;
    change();
    expect(unsupported.hidden).toBe(true);
    expect(message.hidden).toBe(false);
    render();
    expect(root.innerHTML).not.toMatch(/id="show-unsupported-patches" checked/u);
  });
});

describe("code-injection patch categories", () => {
  it.each([false, true])("allows Enhanced Party Menu when Battle Log is compatible (already installed: %s)", installed => {
    const project = makeProject("W2");
    vi.spyOn(menuEvolution, "getMenuEvolutionInstallStatus").mockReturnValue({
      ...menuEvolution.getMenuEvolutionInstallStatus(project), supported: true, compatible: true, dependencyInstalled: installed,
    });
    vi.spyOn(battleLog, "getBattleLogInstallStatus").mockReturnValue({
      ...battleLog.getBattleLogInstallStatus(project), supported: true, compatible: true, installed, upToDate: false,
    });
    const html = renderFixture("W2");
    expect(html).not.toMatch(/id="install-menu-evolution-btn"[^>]*disabled/u);
    expect(html).toContain(installed ? "Will Update" : "Will Install");
    expect(html).not.toContain("Dependency Missing");
  });

  it("blocks Enhanced Party Menu when its Battle Log dependency is incompatible", () => {
    const project = makeProject("W2");
    vi.spyOn(menuEvolution, "getMenuEvolutionInstallStatus").mockReturnValue({
      ...menuEvolution.getMenuEvolutionInstallStatus(project), supported: true, compatible: true,
    });
    vi.spyOn(battleLog, "getBattleLogInstallStatus").mockReturnValue({
      ...battleLog.getBattleLogInstallStatus(project), supported: true, compatible: false,
    });
    expect(renderFixture("W2")).toMatch(/id="install-menu-evolution-btn"[^>]*disabled/u);
  });

  it("offers form support and DLL uploads without first installing PMC", () => {
    const html = renderFixture("W2");
    expect(html).not.toMatch(/id="install-form-evolution-btn"[^>]*disabled/u);
    expect(html).not.toMatch(/data-dll-target="(?:patches|lib)"[^>]*disabled/u);
    // Evolution by form supports Black / White too.
    expect(renderFixture("W")).not.toMatch(/id="install-form-evolution-btn"[^>]*disabled/u);
  });

  it.each(["B2", "W2"] as const)("shows the concise toolbar description and optional hide flag on %s", version => {
    const html = renderFixture(version);
    expect(html).toContain("Party Toolbar: Leveling, Edging, Pre-dmg, Pre-status, Heal Team<br>Press L to access or use Touch screen");
    expect(html).toContain('id="party-tools-hide-flag" type="text" value=""');
    expect(html).toContain("Hide toolbar when save flag is set (optional)");
    expect(html).toContain("Hide sections when save flag is set (optional)");
    for (const id of ["candy", "heal", "hp", "exp", "statuses"]) expect(html).toContain(`id="party-tools-${id}-hide-flag" type="text" value=""`);
    expect(html).not.toContain("Full Restore needs no item.");
  });
  it("enables Black 1 doubles without PMC and leaves White 1 unavailable", () => {
    const card = (version: "B" | "W", installed: boolean) => renderFixture(version, installed)
      .match(/<section class="code-injection-panel"[^>]*>[\s\S]*?<\/section>/g)!
      .find(html => html.includes("<h2>Single-NPC Double Battle Fix</h2>"))!;
    expect(card("B", false)).not.toMatch(/id="install-double-battle-fix-btn"[^>]*disabled/u);
    expect(card("B", true)).not.toMatch(/id="install-double-battle-fix-btn"[^>]*disabled/u);
    expect(card("B", true)).toContain("<span>Supported ROMs</span><strong>US Black, Black 2, and White 2</strong>");
    expect(card("W", true)).toContain("Unsupported");
    expect(card("W", true)).toContain("<span>Supported ROMs</span><strong>US Black, Black 2, and White 2</strong>");
    expect(card("W", true)).toMatch(/id="install-double-battle-fix-btn"[^>]*disabled/u);
  });
  it.each(["W2", "B2"] as const)("offers the EV option by default on the %s Summary card", version => {
    const card = renderFixture(version).match(/<section class="code-injection-panel"[^>]*>[\s\S]*?<\/section>/g)
      ?.find(html => html.includes("<h2>Summary IV/EV Viewer</h2>"));
    expect(card).toContain("Include EV view");
    expect(card).toMatch(/id="summary-stat-evs" checked/u);
    expect(card).toContain("Install Summary IV/EV Viewer");
  });

  it("places every patch in its functional tab and keeps PMC in the sidebar", () => {
    vi.spyOn(megaEvolutionModel, "canUseMegaEvolutionInstaller").mockReturnValue(true);
    vi.spyOn(speciesExpansionModel, "canUseSpeciesExpansionInstaller").mockReturnValue(true);
    vi.spyOn(autoHmFieldUsage, "getAutoHmFieldUsageStatus").mockReturnValue({
      supported: true, installed: false, compatible: true, updateAvailable: false, canUninstall: false, message: "",
    });
    const html = renderFixture("W2");
    const headings = (section: string) => [...section.matchAll(/<h2>([^<]+)<\/h2>/g)].map(match => match[1]);
    const panelIds = ["infrastructure", "graphics", "quality-of-life", "major-features", "add-ons", "pwt-enhancements", "debug-helpers", "updates"];
    const panels = panelIds.map((id, index) => {
      const start = html.indexOf(`id="code-injection-panel-${id}"`);
      const end = index + 1 < panelIds.length
        ? html.indexOf(`id="code-injection-panel-${panelIds[index + 1]}"`)
        : html.indexOf("</main>", start);
      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);
      return html.slice(start, end);
    });

    expect(headings(panels[0])).toEqual([
      "PWAN GIF Support", "Trainer PWAN GIF Support", "Overworld Weather Runtime", "Trainer Battle Log", "Item Expansion",
      "Single-NPC Double Battle Fix", "Tag Battle Stabilization", "Rotation Battle AI", "Ability Storage Fix", "Added-Form Evolution Support", "Trainer Customization",
    ]);
    expect(headings(panels[1])).toEqual([
      "Expanded VS Banners", "Nature Palettes", "Summary IV/EV Viewer", "Enhanced Party Menu and Battle Log Integration", "Type Icons", "Party Menu Learnset/Dex Viewer", "Move Effectiveness Preview", "C-Gear Quick Actions", "Pokenav",
    ]);
    expect(headings(panels[2])).toEqual([
      "Season", "Quick Poké Ball", "Instant Fast Text", "Background Music Toggle", "Shiny Odds", "Black 2 / White 2 AP Fix",
      "Challenge Mode Stat Fix", "Early Challenge Mode", "Early National Pokédex",
      "Auto HM Field Usage", "Forgettable HMs", "Make HM Moves Forgettable", "Autorun", "Skip Intro",
    ]);
    expect(headings(panels[3])).toEqual(["Frostbite", "Snow", "Modern Status Effects", "Fairy Type Support", "Move Expansion", "Mega Evolution", "Regional Forms", "Species Expansion"]);
    expect(headings(panels[4])).toEqual([
      "Pokémon Overworld Sprites", "Critical Hits", "Infinite Rare Candy", "Hard Level Caps", "Trainer Level Caps",
      "Trainer Field Conditions", "Nuzlocke Style Encounters", "Porta PC",
    ]);
    expect(html).toContain(">PWT Enhancements</button>");
    expect(headings(panels[5])).toEqual([
      "Expanded PWT Champions Roster", "Custom PWT Matchmaking", "PWT Trainer Dialogue", "Six-Pokémon PWT", "PWT Ability Selection",
    ]);
    expect(headings(panels[6])).toEqual(["Debug Save Flag", "Walk Through Walls", "Instant Battle Victory"]);
    for (const card of html.matchAll(/<section class="code-injection-panel"[^>]*>[\s\S]*?<\/section>/gu)) {
      expect(card[0].match(/<span>Supported ROMs<\/span>/gu)).toHaveLength(1);
      expect(card[0]).not.toMatch(/(?:Black|White)\s*2\s*Upgrade/iu);
    }
    expect(html).toContain(">Major Features/Expansions</button>");
    expect(html).toContain(">Minor Features/Add-ons</button>");
    expect(panels[3]).toContain("Move animation credits");
    expect(panels[3].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ")).toContain("Blaze Black/Volt White 2 Redux (11) Cascade White (17) Log(n) (157) Hzla (100)");
    expect(html).toContain(">Debug Helpers</button>");
    expect(html).toContain(">Updates Available</button>");
    expect(panels[7]).toContain('aria-labelledby="code-injection-tab-updates" tabindex="0" hidden');
    expect(panels[7]).toContain("data-patch-update-content");
    expect(html.slice(html.indexOf("<aside"), html.indexOf("</aside>"))).toContain("<h2>PMC Runtime</h2>");
    expect(html.slice(html.indexOf("<main"), html.indexOf("</main>"))).not.toContain("<h2>PMC Runtime</h2>");
    expect(html).toContain("<div><span>Version</span>");
    expect(html).not.toContain("<span>Overlay</span>");
    expect(html).not.toContain("<span>Base Address</span>");
    expect(html).not.toContain("Install runtime support for prebuilt Gen V patch modules.");
    expect(html).not.toContain("Prebuilt DLL upload will use the ROM filesystem support added for /patches and /lib.");
    expect(html).not.toContain("Patch DLLs are staged in patches/. Library DLLs are staged in lib/.");
    const actionNotes = [...html.matchAll(/<div class="code-injection-note" id="[^"]+-note" aria-live="polite">([\s\S]*?)<\/div>/g)];
    expect(actionNotes.filter(match => !match[0].includes('id="infinite-candy-note"')).every(match => match[1] === "")).toBe(true);
    expect(actionNotes.find(match => match[0].includes('id="infinite-candy-note"'))?.[1]).not.toBe("");
  });

  it("shows Mega Evolution only on localhost, like Map Studio", () => {
    vi.spyOn(megaEvolutionModel, "canUseMegaEvolutionInstaller").mockReturnValue(false);
    const html = renderFixture("W2");
    expect(html).not.toContain("<h2>Mega Evolution</h2>");
    expect(html).not.toContain('id="install-mega-btn"');
    expect(html).not.toContain('data-mega-picker');
    expect(html).toContain("<h2>Added-Form Evolution Support</h2>");
    vi.restoreAllMocks();
    for (const host of ["localhost", "127.0.0.1", "::1", "[::1]"]) expect(megaEvolutionModel.canUseMegaEvolutionInstaller(host)).toBe(true);
    for (const host of ["", "hzla.github.io", "localhost.example"]) expect(megaEvolutionModel.canUseMegaEvolutionInstaller(host)).toBe(false);
  });

  it("upgrades only the unchanged Mega result and synchronizes the native two-name variants", async () => {
    vi.spyOn(megaEvolutionModel, "canUseMegaEvolutionInstaller").mockReturnValue(true);
    const project = makeProject("W2", true);
    const archive = new NARC();
    archive.files = Array.from({ length: 19 }, () => new Uint8Array());
    archive.files[18] = encodeGen5TextBank([
      ["0_0", "Retail", 0], ["0_1", "VAR(258, 0) has Mega Evolved!", 0],
      ["0_2", "The wild VAR(258, 0) has Mega Evolved!", 0], ["0_3", "Custom trainer result", 0],
      ["0_4", "Primal Reversion", 0],
    ]);
    project.narcs.message_texts = createNarcStore("message_texts", "a/0/0/2", 1, archive);
    const dll = Uint8Array.from(readFileSync(new URL("../assets/codeinjection/PokewebMegaW2.dll", import.meta.url)));
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(dll));
    await stageMegaRuntimeOnly(project);
    megaEvolutionModel.setMegaEvolutionConfig(project, { messages: { reacting: 5, evolved: 1, wish: 15 } });
    const messages = () => decodeGen5TextBank(project.narcs.message_texts!.rawFiles[18]);
    const next = messages().length;
    upgradeDefaultMegaResult(project);
    expect(project.codeInjection!.megaEvolution!.messages.evolved).toBe(1);
    expect(messages()[3][1]).toBe("Custom trainer result");
    saveMegaBattleMessageText(project, new Map([[3, "The foe's VAR(258, 0) has Mega Evolved!"]]));
    upgradeDefaultMegaResult(project);
    expect(project.codeInjection!.megaEvolution!.messages.evolved).toBe(next);
    expect(messages()[next + 6][1]).toContain("into Mega VAR(257, 1)!");
    saveMegaBattleMessageText(project, new Map([[next + 2, "Opponent"], [next + 1, "Wild"]]));
    expect(messages()[next + 4][1]).toBe("Wild");
    expect(messages()[next + 6][1]).toBe("Opponent");
    expect(messages()[4][1]).toBe("Primal Reversion");
  });

  it.each([["W", 14], ["W2", 18]] as const)("installs and edits %s Mega runtime dialogue in bank %d", async (version, bankId) => {
    vi.spyOn(megaEvolutionModel, "canUseMegaEvolutionInstaller").mockReturnValue(true);
    const project = makeProject(version, true);
    const archive = new NARC();
    archive.files = Array.from({ length: bankId + 1 }, () => new Uint8Array());
    archive.files[bankId] = encodeGen5TextBank([["0_0", "Retail battle message", 0]]);
    project.narcs.message_texts = createNarcStore("message_texts", "a/0/0/2", 1, archive);
    const dll = Uint8Array.from(readFileSync(new URL(`../assets/codeinjection/PokewebMega${version}.dll`, import.meta.url)));
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      expect(String(url)).toMatch(new RegExp(`/PokewebMega${version}\\.dll$`, "u"));
      return new Response(dll);
    });
    const actions = new Map<string, () => void | Promise<void>>();
    const button = (selector: string) => ({
      disabled: false, textContent: "", addEventListener: (_event: string, callback: () => void | Promise<void>) => { actions.set(selector, callback); },
    });
    const buttons = Object.fromEntries(["#install-mega-runtime-btn", "#save-mega-messages-btn", "#add-mega-messages-btn"].map((selector) => [selector, button(selector)]));
    const field = {
      dataset: { megaMessageEntry: "4" }, defaultValue: "VAR(258, 0) has mega evolved\\ninto Mega VAR(257, 1)!",
      value: "VAR(258, 0)\ntransformed!",
    };
    const root = { innerHTML: "",
      querySelectorAll: (selector: string) => selector === "[data-mega-message-entry]" ? [field] : [],
      querySelector: (selector: string) => buttons[selector] ?? null,
    };
    const dirty = vi.fn();

    renderCodeInjectionEditor(project, root as unknown as HTMLElement, dirty);
    expect(root.innerHTML).toContain("Install Runtime Only");
    expect(root.innerHTML).toContain("Install Mega Pokémon");
    await actions.get("#install-mega-runtime-btn")!();

    const messages = () => decodeGen5TextBank(project.narcs.message_texts!.rawFiles[bankId]);
    expect(fetch).toHaveBeenCalledOnce();
    expect(dirty).toHaveBeenCalledOnce();
    expect(project.codeInjection?.megaEvolution).toMatchObject({ routes: [], animationMove: 0,
      messages: { reacting: 1, evolved: 4, wish: 11 } });
    expect(project.codeInjection?.megaEvolution?.content).toBeUndefined();
    expect(project.codeInjection?.megaEvolution?.ringItem ?? 0).toBe(0);
    expect(Object.keys(project.fileSystem?.additions ?? {})).toEqual([`patches/PokewebMega${version}.dll`]);
    expect(messages()).toHaveLength(14);
    expect(messages()[0][1]).toBe("Retail battle message");
    expect(messages()[1][1]).not.toContain("Mega Ring");
    expect(messages()[4][1]).toBe("VAR(258, 0) has mega evolved\\ninto Mega VAR(257, 1)!");
    expect(messages()[6][1]).toBe("The foe's VAR(258, 0) has mega evolved\\ninto Mega VAR(257, 1)!");
    expect(messages()[8][1]).toBe(messages()[5][1]);
    expect(messages()[10][1]).toBe(messages()[6][1]);
    expect(root.innerHTML).toContain(`Battle messages (Bank ${bankId})`);
    expect(root.innerHTML.match(/data-mega-message-entry=/gu)).toHaveLength(9);
    expect(root.innerHTML).toContain("Routes (0) and settings");
    expect(root.innerHTML).not.toMatch(/id="add-mega-route-btn"[^>]*disabled/u);
    expect(root.innerHTML).toContain("Install Mega Pokémon");
    await actions.get("#save-mega-messages-btn")!();
    expect(messages()[4][1]).toBe("VAR(258, 0)\\ntransformed!");
    expect(messages()[5][1]).toBe("The wild VAR(258, 0) has mega evolved\\ninto Mega VAR(257, 1)!");

    megaEvolutionModel.setMegaEvolutionConfig(project, { messages: { reacting: 1, evolved: 4, wish: 0 } });
    renderCodeInjectionEditor(project, root as unknown as HTMLElement, dirty);
    expect(root.innerHTML).toContain("Add Default Messages");
    await actions.get("#add-mega-messages-btn")!();
    expect(root.innerHTML).not.toContain("Add Default Messages");
    expect(project.codeInjection?.megaEvolution?.messages).toEqual({ reacting: 1, evolved: 4, wish: 14 });
    expect(messages()).toHaveLength(17);
    expect(messages()[4][1]).toBe("VAR(258, 0)\\ntransformed!");
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("shows Species Expansion only when Pokeweb runs locally, on its own gate", () => {
    vi.spyOn(megaEvolutionModel, "canUseMegaEvolutionInstaller").mockReturnValue(true);
    vi.spyOn(speciesExpansionModel, "canUseSpeciesExpansionInstaller").mockReturnValue(false);
    const html = renderFixture("W2");
    expect(html).toContain("<h2>Mega Evolution</h2>");
    expect(html).not.toContain("<h2>Species Expansion</h2>");
    expect(html).not.toContain('id="install-species-expansion-btn"');
    vi.restoreAllMocks();
    for (const host of ["localhost", "127.0.0.1", "::1", "[::1]"]) expect(speciesExpansionModel.canUseSpeciesExpansionInstaller(host)).toBe(true);
    for (const host of ["", "hzla.github.io", "localhost.example"]) expect(speciesExpansionModel.canUseSpeciesExpansionInstaller(host)).toBe(false);
  });

  it("lets the user pick species, and add more to a partial install", () => {
    vi.spyOn(speciesExpansionModel, "canUseSpeciesExpansionInstaller").mockReturnValue(true);
    const families = [
      { family: 650, label: "Chespin", generation: 6 as const, members: [{ national: 650, name: "Chespin", installed: false }, { national: 651, name: "Quilladin", installed: false }] },
      { family: 133, label: "Eevee's line", generation: 6 as const, members: [{ national: 700, name: "Sylveon", installed: false }] },
    ];
    const fresh = { supported: true, installed: false, ready: true, count: 0, nationals: [], message: "Ready to install." };
    vi.spyOn(speciesExpansionModel, "getSpeciesExpansionStatus").mockReturnValue(fresh);
    vi.spyOn(speciesExpansionModel, "speciesExpansionFamilies").mockReturnValue(families);
    let html = renderFixture("W2");
    expect(html).toContain("Install Selected Species");
    expect(html).toMatch(/data-species-expansion="650" checked>/u); // all chosen by default
    expect(html).toContain("<strong>Eevee&#039;s line</strong>");
    families[0]!.members[0]!.installed = true;
    vi.mocked(speciesExpansionModel.getSpeciesExpansionStatus).mockReturnValue({ ...fresh, installed: true, count: 1, nationals: [650], message: "1 of 3 species are installed." });
    html = renderFixture("W2");
    expect(html).toContain("Add Selected Species");
    expect(html).toMatch(/data-species-expansion="650" checked disabled>/u);
    expect(html).toMatch(/data-species-expansion="651" >/u); // nothing new chosen by default
    expect(html).toContain("Partly Installed");
    vi.restoreAllMocks();
  });

  it("shows Ability Expansion's ability table only behind its gate", () => {
    vi.spyOn(abilityExpansionModel, "canUseAbilityExpansionInstaller").mockReturnValue(false);
    expect(renderFixture("W2")).not.toContain("<h2>Ability Expansion</h2>");
    vi.spyOn(abilityExpansionModel, "canUseAbilityExpansionInstaller").mockReturnValue(true);
    vi.spyOn(abilityExpansionModel, "getAbilityExpansionStatus").mockReturnValue({ supported: true, ready: true, installed: 1, freeSlots: 90, message: "" });
    vi.spyOn(abilityExpansionModel, "abilityExpansionRows").mockReturnValue([
      { id: 170, name: "Magician", label: "Magician", generation: 6, description: "Steals the item of a\nPokémon it hits.", installedAs: 165 },
      { id: 306, name: "SupersweetSyrup", label: "Supersweet Syrup", generation: 9, description: "Lowers foes' evasion when\nit first enters." },
    ]);
    const html = renderFixture("W2");
    expect(html).toContain("<h2>Ability Expansion</h2>");
    expect(html).toContain("<td>Installed (#165)</td>");
    expect(html).toMatch(/data-ability-expansion="170"[^>]*checked disabled/u);
    expect(html).toMatch(/data-ability-expansion="306" aria-label="Add SupersweetSyrup" >/u);
    expect(html).toContain("<strong>Supersweet Syrup</strong>");
    expect(html).toContain("Lowers foes&#039; evasion when it first enters.");
    expect(html).toContain('id="install-ability-expansion-btn" type="button" disabled');
    vi.restoreAllMocks();
  });
});
