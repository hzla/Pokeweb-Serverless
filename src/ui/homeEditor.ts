import { MANDATORY_NARCS, SELECTABLE_NARCS, type NarcName } from "../pokeweb/constants";
import { canUseLocalRomBridge, pickLocalRomFile, type LocalRomFile, type LocalRomSelection } from "../pokeweb/localRomBridge";
import { menuLabelUrl } from "../pokeweb/gen5MenuFont";
import type { ChangelogResult } from "../pokeweb/changelogModel";
import type { RomRepairResult } from "../pokeweb/romRepairModel";
import { bytesBlob, downloadBlob } from "./dom";
import { attachHomeTabs, homeTabUrl, type HomeTab } from "./homeTabs";
import { readRomFileGameCode, rejectBoundlessBlackRom } from "./romImportGuard";
import { showRomLoadProgressOverlay, waitForNextPaint } from "./romLoadProgress";

export type UploadSource = File | LocalRomFile;
type HomeOptions = {
  aboutPanelMarkup: string;
  initialTab: HomeTab;
  onSelect: (tab: HomeTab) => void;
  openRom: (source: UploadSource, selectedNarcs: NarcName[], progress: (message: string) => void) => Promise<void>;
  beforeCompare: () => Promise<void>;
};

export const DISCORD_INVITE_URL = "https://discord.gg/HqhxCgzXEu";
export const NARC_LABELS: Partial<Record<NarcName, string>> = {
  headers: "Headers",
  town_map: "Town Map Areas",
  town_map_graphics: "Town Map Graphics",
  town_map_habitat_graphics: "Town Map Habitat Graphics",
  message_texts: "Message Text",
  story_texts: "Story Text",
  scripts: "Scripts",
  personal: "Personal Data",
  move_spas: "Move SPAs",
  maps: "Map Layouts",
  area_data: "Area Data",
  map_textures: "Map Textures",
  matrix: "Matrices",
  overworlds: "Overworlds",
  ow_sprites: "Overworld Sprites",
  learnsets: "Learnsets",
  evolutions: "Evolutions",
  egg_moves: "Egg Moves",
  baby_species: "Baby Species",
  moves: "Moves",
  move_animations: "Move Animations",
  battle_animations: "Battle Animations",
  items: "Items",
  trtext_table: "Trainer Text Table",
  trtext_offsets: "Trainer Text Offsets",
  trdata: "Trainer Data",
  trpok: "Trainer Pokemon",
  trainer_sprites: "Trainer Sprites",
  trainer_back_sprites: "Player Back Sprites",
  encounters: "Encounters",
  marts: "Marts",
  mart_counts: "Mart Counts",
  grottos: "Hidden Grottoes",
  habitats: "Dex Habitats",
  tutor_moves: "Tutor Moves",
  type_chart: "Type Chart",
  starter_sprites: "Starter Sprites",
  pokemon_sprites: "Pokemon Sprites",
  pokemon_icons: "Pokemon Icons",
  ingame_trades: "In-game Trades (Scripted Pokemon)",
  subway_sets: "Battle Subway Sets",
  subway_trainers: "Battle Subway Trainers",
  pwt_portraits: "PWT Monitor Portraits",
  pwt_trainer_table: "PWT Trainers",
  pwt_regular_leads: "PWT Regular Lead Pokemon",
  pwt_regular_rosters: "PWT Regular Rosters",
  pwt_sets_0: "PWT Regular Sets",
  pwt_sets_3: "PWT Leaders Sets",
  pwt_sets_6: "PWT Masters Sets",
  pwt_sets_7: "PWT Rental Pokemon",
  pwt_map_1: "PWT Leaders Lead Pokemon",
  pwt_map_2: "PWT Leaders Rosters",
  pwt_tr1: "PWT Masters Lead Pokemon",
  pwt_tr6: "PWT Masters Rosters",
  regulations: "Battle Regulations",
  wbt_sets: "Black Tower / White Treehollow Sets",
  wbt_trainers: "Black Tower / White Treehollow Trainers",
  wbt_area_pools: "Black Tower / White Treehollow Area Pools",
};

type NarcLoadSection = {
  title: string;
  names: NarcName[];
  toggleable?: boolean;
};

const NARC_LOAD_SECTIONS: NarcLoadSection[] = [
  { title: "Required", names: [...MANDATORY_NARCS] },
  { title: "Sprites", names: ["pokemon_sprites", "pokemon_icons", "starter_sprites", "ow_sprites"], toggleable: true },
  { title: "Moves", names: ["moves", "tutor_moves", "move_animations", "battle_animations", "move_spas"], toggleable: true },
  { title: "Pokemon", names: ["personal", "learnsets", "evolutions", "egg_moves", "baby_species", "habitats", "ingame_trades"], toggleable: true },
  { title: "Trainers", names: ["trdata", "trpok", "trtext_table", "trtext_offsets", "trainer_sprites", "trainer_back_sprites"], toggleable: true },
  {
    title: "Battle Facilities",
    names: [
      "subway_sets",
      "subway_trainers",
      "pwt_trainer_table",
      "pwt_portraits",
      "pwt_regular_leads",
      "pwt_regular_rosters",
      "pwt_sets_0",
      "pwt_sets_3",
      "pwt_sets_6",
      "pwt_sets_7",
      "pwt_map_1",
      "pwt_map_2",
      "pwt_tr1",
      "pwt_tr6",
      "regulations",
      "wbt_sets",
      "wbt_trainers",
      "wbt_area_pools",
    ],
    toggleable: true,
  },
  { title: "Maps", names: ["maps", "matrix", "area_data", "map_textures"], toggleable: true },
];

export function renderHome(root: HTMLElement, options: HomeOptions): ReturnType<typeof attachHomeTabs> {
  const mandatoryNarcs = new Set<NarcName>(MANDATORY_NARCS);
  const sectionedNarcs = new Set<NarcName>(NARC_LOAD_SECTIONS.flatMap((section) => section.names));
  const otherNarcs = SELECTABLE_NARCS.map((definition) => definition.name).filter((name) => !sectionedNarcs.has(name));
  const narcSections = [...NARC_LOAD_SECTIONS, { title: "Other", names: otherNarcs }];
  root.innerHTML = `
    <section class="upload-page">
      <div class="home-shell">
        <nav class="home-tabs" role="tablist" aria-label="Homepage tools" aria-orientation="vertical">
          <a href="${homeTabUrl("upload")}" id="home-tab-upload" class="home-tab" role="tab" aria-selected="true" aria-controls="home-panel-upload" data-home-tab="upload">ROM Upload</a>
          <a href="${homeTabUrl("repair")}" id="home-tab-repair" class="home-tab" role="tab" aria-selected="false" aria-controls="home-panel-repair" tabindex="-1" data-home-tab="repair">Repair</a>
          <a href="${homeTabUrl("translation")}" id="home-tab-translation" class="home-tab" role="tab" aria-selected="false" aria-controls="home-panel-translation" tabindex="-1" data-home-tab="translation">Translation</a>
          <a href="${homeTabUrl("changelog")}" id="home-tab-changelog" class="home-tab" role="tab" aria-selected="false" aria-controls="home-panel-changelog" tabindex="-1" data-home-tab="changelog">Changelog Generator</a>
          <a href="${homeTabUrl("migration")}" id="home-tab-migration" class="home-tab" role="tab" aria-selected="false" aria-controls="home-panel-migration" tabindex="-1" data-home-tab="migration">Game Migration</a>
          <a href="${homeTabUrl("about")}" id="home-tab-about" class="home-tab" role="tab" aria-selected="false" aria-controls="home-panel-about" tabindex="-1" data-home-tab="about">About</a>
          <a href="${homeTabUrl("ai-use-disclaimer")}" id="home-tab-ai-use-disclaimer" class="home-tab" role="tab" aria-selected="false" aria-controls="home-panel-ai-use-disclaimer" tabindex="-1" data-home-tab="ai-use-disclaimer">AI Use Disclaimer</a>
        </nav>
        <a href="./save-editor.html" id="home-link-save-editor" class="home-tab home-link">Save Editor</a>
        <section id="home-panel-upload" class="home-tab-panel" role="tabpanel" aria-labelledby="home-tab-upload" data-home-panel="upload">
        <div class="upload-panel">
          <h1>Pokeweb</h1>
          <label class="upload-dropzone">
            <span>Upload .nds ROM</span>
            <input id="rom-input" type="file" accept=".nds" />
          </label>
          ${canUseLocalRomBridge() ? `<button class="btn -default local-rom-open-btn" id="local-rom-open-btn" type="button">Open Local ROM...</button>` : ""}
          <details class="narc-picker">
            <summary><h2>NARCs to Load</h2></summary>
            <div class="narc-picker__header">
              <button class="btn -default" id="minimal-narcs-btn" type="button">Core Only</button>
            </div>
            <div class="narc-picker__sections">
              ${narcSections.map((section) => renderNarcLoadSection(section, mandatoryNarcs)).join("")}
            </div>
          </details>
          <div class="upload-status" id="status"></div>
        </div>
        </section>
        <section id="home-panel-repair" class="home-tab-panel home-repair-panels" role="tabpanel" aria-labelledby="home-tab-repair" data-home-panel="repair" hidden>
          <div class="upload-panel repair-tool">
            <div class="changelog-generator__header">
              <div>
                <h2>ROM Repair</h2>
              </div>
            </div>
            <label class="changelog-file">
              <span>ROM</span>
              <input id="repair-rom-input" type="file" accept=".nds" />
            </label>
            <div class="changelog-actions repair-actions">
              <button class="btn -default" id="repair-rom-btn" type="button" disabled>Download Repaired ROM</button>
            </div>
            <div class="upload-status" id="repair-status"></div>
          </div>
        </section>
        <section id="home-panel-translation" class="home-tab-panel" role="tabpanel" aria-labelledby="home-tab-translation" data-home-panel="translation" hidden>
          
        </section>
        <section id="home-panel-changelog" class="home-tab-panel" role="tabpanel" aria-labelledby="home-tab-changelog" data-home-panel="changelog" hidden>
          
        </section>
        <section id="home-panel-migration" class="home-tab-panel" role="tabpanel" aria-labelledby="home-tab-migration" data-home-panel="migration" hidden></section>
        ${options.aboutPanelMarkup}
        <section id="home-panel-ai-use-disclaimer" class="home-tab-panel" role="tabpanel" aria-labelledby="home-tab-ai-use-disclaimer" data-home-panel="ai-use-disclaimer" hidden>
          <div class="upload-panel ai-use-disclaimer">
            <p><a href="https://github.com/hzla/Pokeweb" target="_blank" rel="noopener noreferrer">Pokeweb</a> was originally written in 2021 by hand by Hzla which included editors for</p>
            <p>Personals, Learnsets, Evos, Moves, Move Animations, Overworlds, Headers, Marts, Grottos, Trainers, Items, Texts, Encounters</p>
            <p>and included the following documentation generation features: Calc Export, Text Documentation export, Dex Export, Mastersheet Creation</p>
            <p>The original repo was written mostly in Ruby/Python/JS/Html/CSS (the only languages I was familiar with) and required running a local server or using a hosted server to access which led to user friction for non technical users to install, and required monthly hosting costs on my end to allow non technical users to access online without installation.</p>
            <p>in 2026 AI assistance was used to port the original repo to a JS only implementation that could be hosted for free on Github and as well as for future maintenance and the research and development of numerous Code Injection Patches (following Pokemon, streamed sprites/music etc.)</p>
            <div class="ai-breakdown-scroll" role="region" aria-label="Pokeweb Serverless AI Breakdown" tabindex="0">
              <table class="ai-breakdown-table">
                <caption>
                  Pokeweb Serverless AI Breakdown
                  <p>To be clear, this version of Pokeweb is near 100% AI generated code, the following table breaks down which parts of the code was ported from the previous handwritten Pokeweb version, and which parts have since been created fully with AI driven development.</p>
                </caption>
                <thead>
                  <tr><th scope="col">Development category</th><th scope="col">Editors and features</th></tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">Ported 1:1 from Pokeweb</th>
                    <td>
                      <ul>
                        <li>Headers</li>
                        <li>Personals</li>
                        <li>Learnsets</li>
                        <li>Evos</li>
                        <li>Trainers</li>
                        <li>Encounters</li>
                        <li>Grottos</li>
                        <li>Move Data</li>
                        <li>Move Effect Handler Addresses</li>
                        <li>TMs</li>
                        <li>Item Data</li>
                        <li>Marts</li>
                      </ul>
                    </td>
                  </tr>
                  <tr>
                    <th scope="row">Ported and refactored/enhanced with AI assistance</th>
                    <td>
                      <ul>
                        <li>Overworlds</li>
                        <li>Texts</li>
                        <li>Tutor/TM Compatibility UI</li>
                      </ul>
                    </td>
                  </tr>
                  <tr>
                    <th scope="row">New editors added with AI assistance</th>
                    <td>
                      <ul>
                        <li>Fly Destinations</li>
                        <li>Matrices</li>
                        <li>Maps and other 3D Assets</li>
                        <li>Town Map Graphics</li>
                        <li>Weather</li>
                        <li>Following Pokémon</li>
                        <li>Facilities</li>
                        <li>Pokémon/Trainer Sprites</li>
                        <li>Move/Ability/Item Effects</li>
                        <li>All Code Injection packages except Infinite Rare Candy, Hard Level Caps, and Single NPC Double Battle Fix</li>
                      </ul>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>
        <footer class="home-footer">
          <a class="home-discord-button" href="${DISCORD_INVITE_URL}" target="_blank" rel="noopener noreferrer">Discord</a>
          <p>For Tech Support/Feature Requests/Updates</p>
        </footer>
      </div>
    </section>
  `;
  const minimalNarcsButton = root.querySelector<HTMLButtonElement>("#minimal-narcs-btn");
  const status = root.querySelector<HTMLDivElement>("#status");
  const sectionToggles = [...root.querySelectorAll<HTMLInputElement>(".narc-section__toggle")];

  const syncSectionToggles = () => {
    sectionToggles.forEach((toggle) => {
      const section = toggle.closest<HTMLElement>(".narc-section");
      const checkboxes = [...(section?.querySelectorAll<HTMLInputElement>(".narc-input:not(:disabled)") ?? [])];
      const checkedCount = checkboxes.filter((checkbox) => checkbox.checked).length;
      toggle.checked = checkedCount > 0 && checkedCount === checkboxes.length;
      toggle.indeterminate = checkedCount > 0 && checkedCount < checkboxes.length;
    });
  };

  sectionToggles.forEach((toggle) => {
    toggle.addEventListener("change", () => {
      const section = toggle.closest<HTMLElement>(".narc-section");
      section?.querySelectorAll<HTMLInputElement>(".narc-input:not(:disabled)").forEach((checkbox) => {
        checkbox.checked = toggle.checked;
      });
      syncSectionToggles();
    });
  });

  root.querySelectorAll<HTMLInputElement>(".narc-input").forEach((checkbox) => {
    checkbox.addEventListener("change", syncSectionToggles);
  });

  syncSectionToggles();

  minimalNarcsButton?.addEventListener("click", () => {
    root.querySelectorAll<HTMLInputElement>(".narc-input").forEach((checkbox) => {
      if (!checkbox.disabled) checkbox.checked = false;
    });
    syncSectionToggles();
  });

  const repairInput = root.querySelector<HTMLInputElement>("#repair-rom-input");
  const repairButton = root.querySelector<HTMLButtonElement>("#repair-rom-btn");
  const repairStatus = root.querySelector<HTMLDivElement>("#repair-status");
  repairInput?.addEventListener("change", () => {
    if (repairButton) repairButton.disabled = !repairInput.files?.[0];
    statusText(repairStatus, "");
  });

  repairButton?.addEventListener("click", async () => {
    const file = repairInput?.files?.[0];
    if (!file) {
      statusText(repairStatus, "Please choose a ROM file.");
      return;
    }

    try {
      repairButton.disabled = true;
      statusText(repairStatus, "Reading ROM file");
      const bytes = new Uint8Array(await file.arrayBuffer());
      statusText(repairStatus, "Scanning NARCs");
      const { repairRomNarcs } = await import("../pokeweb/romRepairModel");
      const result = repairRomNarcs(bytes, (message) => statusText(repairStatus, message));
      const filename = repairedRomFilename(file.name);
      downloadBlob(bytesBlob(result.bytes, "application/octet-stream"), filename);
      statusText(repairStatus, await repairSummaryText(result));
    } catch (error) {
      statusText(repairStatus, error instanceof Error ? error.message : String(error));
    } finally {
      if (repairButton) repairButton.disabled = !repairInput?.files?.[0];
    }
  });

  const input = root.querySelector<HTMLInputElement>("#rom-input")!;
  const localRomButton = root.querySelector<HTMLButtonElement>("#local-rom-open-btn");
  const optionalPanels = new Map<HomeTab, Promise<void>>();
  const loadPanel = (tab: HomeTab) => {
    if (optionalPanels.has(tab) || (tab !== "repair" && tab !== "translation" && tab !== "migration" && tab !== "changelog")) return;
    const panel = root.querySelector<HTMLElement>(`[data-home-panel="${tab}"]`)!;
    const request = mountOptionalPanel(tab, panel, options.beforeCompare).catch((error) => {
      optionalPanels.delete(tab);
      if (panel.isConnected) statusText(panel.querySelector<HTMLElement>("#repair-status") ?? panel, error instanceof Error ? error.message : String(error));
    });
    optionalPanels.set(tab, request);
  };
  const tabs = attachHomeTabs(root, {
    initialTab: options.initialTab,
    onSelect: (tab) => {
      options.onSelect(tab);
      if (input.isConnected) loadPanel(tab);
    },
  });
  // History navigation also goes through this selector.
  const select = (tab: HomeTab) => { tabs.select(tab); loadPanel(tab); };
  loadPanel(options.initialTab);
  for (const tab of root.querySelectorAll<HTMLElement>(".home-tab")) {
    void menuLabelUrl(tab.textContent?.trim().toUpperCase() ?? "").then((image) => {
      if (!image || !tab.isConnected) return;
      tab.style.setProperty("--g5-label", `url("${image.url}")`);
      tab.style.setProperty("--g5-label-w", `${image.width * 2}px`);
      tab.style.setProperty("--g5-label-h", `${image.height * 2}px`);
      tab.classList.add("-g5-label");
    });
  }

  let uploading = false;
  const openRom = async (source: File | LocalRomSelection) => {
    uploadControls(true);
    let overlay: ReturnType<typeof showRomLoadProgressOverlay> | undefined;
    try {
      if (source instanceof File) {
        if (rejectBoundlessBlackRom(await readRomFileGameCode(source))) return;
      } else if (rejectBoundlessBlackRom(source.gameCode, source.cancel)) {
        return;
      }
      const progress = showRomLoadProgressOverlay(source instanceof File ? source.name : source.fileName);
      overlay = progress;
      const update = (message: string) => {
        statusText(status, message);
        progress.setStage(message);
      };
      update("Starting ROM load");
      await waitForNextPaint();
      const selectedNarcs = getSelectedNarcs(root);
      if (!(source instanceof File)) update("Reading ROM file");
      const upload = source instanceof File ? source : await source.read();
      await options.openRom(upload, selectedNarcs, update);
      progress.finish("ROM loaded");
      progress.close();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      statusText(status, message);
      overlay?.setError(message);
    } finally {
      input.value = "";
      uploadControls(false);
    }
  };
  const uploadControls = (busy: boolean) => {
    uploading = busy;
    input.disabled = busy;
    if (localRomButton) localRomButton.disabled = busy;
  };
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!uploading && file) void openRom(file);
  });
  localRomButton?.addEventListener("click", async () => {
    if (uploading) return;
    uploadControls(true);
    try {
      const source = await pickLocalRomFile();
      if (source) await openRom(source);
      else statusText(status, "Local ROM selection cancelled.");
    } catch (error) {
      statusText(status, error instanceof Error ? error.message : String(error));
    } finally {
      uploadControls(false);
    }
  });
  return { select };
}

const downloadRom = (bytes: Uint8Array, filename: string) => downloadBlob(bytesBlob(bytes, "application/octet-stream"), filename);

async function mountOptionalPanel(tab: "repair" | "translation" | "migration" | "changelog", root: HTMLElement, beforeCompare: () => Promise<void>): Promise<void> {
  if (tab === "translation") {
    const { renderTranslationCard, attachTranslationCard } = await import("./translation");
    if (!root.isConnected) return;
    root.innerHTML = renderTranslationCard();
    attachTranslationCard(root, downloadRom);
  } else if (tab === "migration") {
    const { mountRomMigration } = await import("./romMigration");
    if (root.isConnected) mountRomMigration(root, downloadRom);
  } else if (tab === "repair") {
    const { renderDsiRomRepairCard, attachDsiRomRepairCard } = await import("./dsiRomRepair");
    if (!root.isConnected) return;
    root.querySelector(".dsi-repair-tool")?.remove();
    root.insertAdjacentHTML("afterbegin", renderDsiRomRepairCard());
    attachDsiRomRepairCard(root, downloadRom);
  } else {
    await mountChangelogPanel(root, beforeCompare);
  }
}

async function mountChangelogPanel(root: HTMLElement, beforeCompare: () => Promise<void>): Promise<void> {
  const { attachChangelogNarcPicker, exportChangelogPdf, exportChangelogText, renderChangelogGenerator, renderGeneratedChangelog, selectedChangelogNarcsFromPicker } = await import("./changelogGenerator");
  const { clearChangelogTabs } = await import("./changelogView");
  if (!root.isConnected) return;
  root.innerHTML = renderChangelogGenerator();
  attachChangelogNarcPicker(root);
  const changelogBeforeInput = root.querySelector<HTMLInputElement>("#changelog-before-input");
  const changelogAfterInput = root.querySelector<HTMLInputElement>("#changelog-after-input");
  const generateChangelogButton = root.querySelector<HTMLButtonElement>("#generate-changelog-btn");
  const downloadChangelogButton = root.querySelector<HTMLButtonElement>("#download-changelog-btn");
  const downloadChangelogTextButton = root.querySelector<HTMLButtonElement>("#download-changelog-txt-btn");
  let generatedChangelog: ChangelogResult | undefined;
  const changelogStatus = root.querySelector<HTMLDivElement>("#changelog-status");
  generateChangelogButton?.addEventListener("click", async () => {
    const beforeFile = changelogBeforeInput?.files?.[0];
    const afterFile = changelogAfterInput?.files?.[0];
    if (!beforeFile || !afterFile) {
      statusText(changelogStatus, "Please choose both ROM files.");
      return;
    }

    const selectedNarcs = selectedChangelogNarcsFromPicker(root);
    if (selectedNarcs.length === 0) {
      statusText(changelogStatus, "Select at least one NARC to compare.");
      return;
    }

    try {
      await beforeCompare();
      generatedChangelog = undefined;
      clearChangelogTabs(root);
      setChangelogBusy(root, true);
      statusText(changelogStatus, "Cleared active editor session");
      const { generateChangelogFromRomFiles } = await import("../pokeweb/changelogModel");
      const result = await generateChangelogFromRomFiles(
        beforeFile,
        afterFile,
        { selectedNarcs },
        (message) => statusText(changelogStatus, message),
      );
      generatedChangelog = result;
      renderGeneratedChangelog(root, result);
      if (downloadChangelogButton) downloadChangelogButton.disabled = result.documents.length === 0;
      statusText(changelogStatus, `Generated ${result.summary.totalChanges} change${result.summary.totalChanges === 1 ? "" : "s"} across ${selectedNarcs.length} selected NARC${selectedNarcs.length === 1 ? "" : "s"} in ${result.documents.length} document${result.documents.length === 1 ? "" : "s"}.`);
    } catch (error) {
      statusText(changelogStatus, error instanceof Error ? error.message : String(error));
    } finally {
      setChangelogBusy(root, false);
    }
  });

  downloadChangelogButton?.addEventListener("click", () => {
    if (generatedChangelog) void exportChangelogPdf(root, generatedChangelog.documents, "pokeweb-changelog.pdf");
  });
  downloadChangelogTextButton?.addEventListener("click", () => {
    if (generatedChangelog) exportChangelogText(root, generatedChangelog.documents, "pokeweb-changelog.txt");
  });
}

function renderNarcLoadSection(section: NarcLoadSection, mandatoryNarcs: Set<NarcName>): string {
  return `
    <section class="narc-section">
      <div class="narc-section__header">
        <h3>${section.title}</h3>
        ${
          section.toggleable
            ? `<label class="narc-section__toggle-label">
                <input class="narc-section__toggle" type="checkbox" checked />
                <span>All</span>
              </label>`
            : ""
        }
      </div>
      <div class="narc-picker__grid">
        ${section.names
          .map((name) => {
            const mandatory = mandatoryNarcs.has(name);
            return `
              <label class="narc-choice ${mandatory ? "-mandatory" : ""}">
                <input class="narc-input" type="checkbox" value="${name}" ${mandatory ? "disabled" : ""} checked />
                <span>${NARC_LABELS[name] ?? name}</span>
                ${mandatory ? `<em>Required</em>` : ""}
              </label>
            `;
          })
          .join("")}
      </div>
    </section>
  `;
}

function repairedRomFilename(fileName: string): string {
  const baseName = fileName.replace(/\.nds$/iu, "") || "rom";
  return `${baseName}-repaired.nds`;
}

async function repairSummaryText(result: RomRepairResult): Promise<string> {
  const { repairReasonLabel, romHeaderRepairReasonLabel } = await import("../pokeweb/romRepairModel");
  const headerLine = result.headerRepair
    ? `Repaired ROM structure: ${result.headerRepair.reasons.map(romHeaderRepairReasonLabel).join(", ")}.`
    : "";
  if (result.repairedNarcs === 0) {
    return [`Scanned ${result.scannedNarcs} NARCs.`, headerLine || "No repairs were needed."].filter(Boolean).join(" ");
  }

  const shownEntries = result.entries.slice(0, 8).map((entry) => {
    const label = entry.path ?? `file ${entry.fileId}`;
    const reasons = entry.reasons.map(repairReasonLabel).join(", ");
    return `${label}: ${reasons}`;
  });
  const remaining = result.entries.length > shownEntries.length ? `\n...and ${result.entries.length - shownEntries.length} more.` : "";
  return [`Scanned ${result.scannedNarcs} NARCs. Repaired ${result.repairedNarcs}.`, headerLine, shownEntries.join("\n") + remaining].filter(Boolean).join("\n");
}

function getSelectedNarcs(root: HTMLElement): NarcName[] {
  const selected = new Set<NarcName>(MANDATORY_NARCS);
  root.querySelectorAll<HTMLInputElement>(".narc-input:checked").forEach((checkbox) => selected.add(checkbox.value as NarcName));
  if (selected.has("encounters")) selected.add("personal");
  return [...selected];
}

function statusText(status: HTMLElement | null | undefined, message: string): void {
  if (status) status.textContent = message;
}

function setChangelogBusy(root: HTMLElement, busy: boolean): void {
  const hasDocuments = !!root.querySelector(".changelog-document-panel");
  const generateButton = root.querySelector<HTMLButtonElement>("#generate-changelog-btn");
  if (generateButton) generateButton.disabled = busy;
  root.querySelectorAll<HTMLButtonElement>("#download-changelog-btn, #download-changelog-txt-btn").forEach((button) => {
    button.disabled = busy || !hasDocuments;
  });
  root.querySelectorAll<HTMLInputElement>("#changelog-before-input, #changelog-after-input, .changelog-narc-input").forEach((input) => {
    input.disabled = busy;
  });
  root.querySelectorAll<HTMLButtonElement>("[data-changelog-select]").forEach((button) => { button.disabled = busy; });
}

