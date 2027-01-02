import type {
  BundleEncounterTable,
  BundleMegaEvolution,
  BundleMove,
  BundlePartyMon,
  BundleSplit,
  MastersheetBundle,
  MsBlock,
  MsEncounterSlot,
  MsHighlights,
  MsInline,
  MsItemSourceKind,
  MsPage,
} from "./bundle";
import { noticeFrameStyle } from "./noticeFrames";
import { assetKeys, encounterMapZone, type AssetProvider, type HackMark } from "./assetKeys";
import { normalizeName, titleCase } from "./names";
import { installMoveFrames, loadGameFonts } from "./themeAssets";
import { applyViewerSettings, TEXT_SIZES, updateViewerSettings, viewerSettings, type ViewerFont, type ViewerTextSize } from "./settings";

/**
 * The viewer UI: a sticky outline of splits and areas, one area per page, and a drawer for Pokémon, move,
 * ability, item and map details. Routes live in the hash: #/<page>[/<anchor>][?d=<kind>-<id>].
 *
 * It draws a mastersheet bundle (docs/mastersheet-bundle.md) and nothing else: it doesn't know about ROMs. Pokeweb
 * builds the bundle in memory (mastersheetBundle.ts) and hands its images over from the ROM (assets.ts).
 */

export type ViewerContext = {
  bundle: MastersheetBundle;
  assets: AssetProvider;
  /** ROM-file mode: forget the remembered ROM and go back to the open screen. */
  onOpenAnotherRom?: () => void;
  /** The editor, when this sheet can be edited (editor.ts). */
  editing?: ViewerEditingHooks;
  /** Aborted when the sheet is taken off the page: its listeners on the window and document go. */
  signal?: AbortSignal;
};

/** How the editor joins in: it decorates what the viewer draws and fills the panel with its forms. */
export type ViewerEditingHooks = {
  /** Whether edit mode is on. */
  active(): boolean;
  toggle(): void;
  /** After the page is drawn or patched. */
  pageRendered(host: HTMLElement, page: MsPage | undefined): void;
  /**
   * The source line where the block being typed into starts, if any: a patch leaves its element as it is (the editor
   * owns it while it is edited in place) until `redrawBlock`.
   */
  heldBlock(): number | undefined;
  /** After the outline is drawn. */
  navRendered(nav: HTMLElement): void;
  /** Every split, empty ones too: in edit mode the outline lists them so areas can be added (the bundle has only splits with something in them). */
  splits(): BundleSplit[];
  renderPanel(id: string): string;
  panelRendered(body: HTMLElement, id: string): void;
  /** A panel that should stay open (and be redrawn) when the page changes. */
  keepPanel(id: string): boolean;
  panelClosed(): void;
};

export type ViewerController = {
  /**
   * Shows a changed bundle: the page and outline are patched in place, keeping scroll. `redrawDetail` draws an open
   * detail again too (the game's data changed, as when vanilla White 2's numbers arrive).
   */
  update(next: MastersheetBundle, options?: { page?: string; line?: number; redrawDetail?: boolean }): void;
  bundle(): MastersheetBundle;
  currentPage(): MsPage | undefined;
  /** `replace` moves without a history entry (following the template's cursor). */
  goToPage(pageId: string, anchor?: string, replace?: boolean): void;
  openPanel(id: string): void;
  refreshPanel(): void;
  closePanel(): void;
  panelId(): string | undefined;
  refreshNav(): void;
  hydrate(scope: HTMLElement): void;
  /** Draws again the block that starts on `start` (all its elements), as the viewer shows it; false if it isn't on the page. */
  redrawBlock(start: number): boolean;
  elements: { shell: HTMLElement; main: HTMLElement; bar: HTMLElement; pageHost: HTMLElement; nav: HTMLElement; drawerBody: HTMLElement; editTab?: HTMLElement };
};

type Detail = { kind: "pokemon" | "move" | "item" | "ability" | "map" | "wild" | "dex" | "settings" | "edit"; id: string };
type DexCategory = "all" | "pokemon" | "move" | "item" | "ability" | "area";
type DexEntry = { kind: Exclude<DexCategory, "all">; id: string; name: string; terms: string; note?: string; page?: string; icon?: { species: number; form: number } };
const DEX_CATEGORIES: Array<[DexCategory, string]> = [["all", "All"], ["pokemon", "Pokémon"], ["move", "Moves"], ["item", "Items"], ["ability", "Abilities"], ["area", "Areas"]];

/** Types whose plates take white text; the rest take dark text. */
const LIGHT_INK_TYPES = new Set(["fighting", "poison", "ghost", "dragon", "dark"]);
/** Type name → the game's type index (the bundle's `types`), for the game's own type icons. Set when the viewer mounts. */
let typeIndexByName = new Map<string, number>();
/** Type name → the colour the bundle gives a type of the hack's own. */
let typeColors = new Map<string, string>();
const ROLE_LABELS: Record<string, string> = { mandatory: "Mandatory", optional: "Optional", rematch: "Rematch" };
/** What a wild table's condition rows are called, by condition kind (the bundle's `conditions[].kind`). */
const CONDITION_LABELS: Record<string, string> = { season: "Season" };
const ITEM_SOURCE_LABELS: Record<MsItemSourceKind, string> = {
  ground: "On the ground",
  wild: "Held by wild Pokémon",
  reward: "Trainer rewards",
  mart: "Poké Marts",
};

/** A wild table's tabs as chosen: the method (`enc_type`) and a label for each kind of condition. */
export type WildChoice = { method: string; conditions: Record<string, string> };

function readTypes(bundle: MastersheetBundle): void {
  typeIndexByName = new Map(bundle.types.map((type) => [normalizeName(type.name), type.id]));
  typeColors = new Map(bundle.types.flatMap((type) => (type.color ? [[normalizeName(type.name), type.color] as const] : [])));
}

export function mountViewer(root: HTMLElement, context: ViewerContext): ViewerController {
  let bundle = context.bundle;
  let sheet = bundle.sheet;
  readTypes(bundle);
  let pageIndex = new Map(sheet.pages.map((page, index) => [page.id, index]));
  let highlights = highlightIndex(bundle.highlights);
  let search = buildSearchIndex(bundle);
  const encounterState = new Map<number, WildChoice>();
  let observer: IntersectionObserver | undefined;

  root.innerHTML = `
    <div class="msv">
      <header class="msv-bar">
        <button class="msv-hex -nav" type="button" data-toggle-outline aria-expanded="false" aria-controls="msv-outline"><span>Contents</span></button>
        <span class="msv-bar__title">${esc(sheet.title)}</span>
      </header>
      <aside class="msv-outline" id="msv-outline" aria-label="Contents">
        <a class="msv-brand" href="#/${esc(sheet.pages[0]?.id ?? "")}"><span class="msv-brand__title">${esc(sheet.title)}</span><span class="msv-brand__sub">Mastersheet</span></a>
        <div class="msv-search"><input type="search" placeholder="Search this sheet" aria-label="Search this mastersheet's trainers, Pokémon and areas" autocomplete="off" spellcheck="false" /></div>
        <nav class="msv-nav" aria-label="Splits and areas"></nav>
        ${context.onOpenAnotherRom ? `<div class="msv-outline__foot"><button class="msv-hex -nav" type="button" data-open-another-rom><span>Open another ROM</span></button></div>` : ""}
      </aside>
      <main class="msv-main" tabindex="-1"><div class="msv-main__bar" hidden></div><div class="msv-main__page"></div></main>
      <button class="msv-side-tab -dex" type="button" data-dex-tab aria-expanded="false" aria-controls="msv-drawer" title="Dex: look up any Pokémon, move, item, ability or wild area (/)">
        <img data-asset="${assetKeys.dexTab}" alt="" decoding="async"><span class="msv-side-tab__text">Dex</span>
      </button>
      <button class="msv-side-tab -settings" type="button" data-settings-tab aria-expanded="false" aria-controls="msv-drawer" title="Settings">
        <img data-asset="${assetKeys.settingsTab}" alt="" decoding="async"><span class="msv-side-tab__text">Settings</span>
      </button>
      ${context.editing ? `<button class="msv-side-tab -edit" type="button" data-edit-tab aria-pressed="false" title="Edit this sheet">
        <img data-asset="${assetKeys.editTab}" alt="" decoding="async"><span class="msv-side-tab__text">Edit</span>
      </button>` : ""}
      <aside class="msv-drawer" id="msv-drawer" aria-label="Details" hidden>
        <div class="msv-drawer__bar"><button class="msv-hex -nav" type="button" data-drawer-back hidden><span>Back</span></button><button class="msv-hex -nav" type="button" data-open="dex-all" data-drawer-dex><span>Dex</span></button><button class="msv-hex -nav" type="button" data-drawer-close><span>Close</span></button></div>
        <div class="msv-drawer__body"></div>
      </aside>
    </div>
  `;
  const shell = root.querySelector<HTMLElement>(".msv")!;
  void installMoveFrames(shell, context.assets, bundle.types.map((type) => type.id));
  /** False once the game's fonts turned out not to load; the game font then shows as Barlow. */
  let gameFonts = true;
  applyViewerSettings(shell);
  void loadGameFonts(context.assets).then((loaded) => {
    gameFonts = loaded;
    applyViewerSettings(shell, gameFonts);
  });
  const nav = root.querySelector<HTMLElement>(".msv-nav")!;
  const main = root.querySelector<HTMLElement>(".msv-main")!;
  const bar = root.querySelector<HTMLElement>(".msv-main__bar")!;
  const pageHost = root.querySelector<HTMLElement>(".msv-main__page")!;
  const editTab = root.querySelector<HTMLElement>("[data-edit-tab]") ?? undefined;
  const drawer = root.querySelector<HTMLElement>(".msv-drawer")!;
  const drawerBody = root.querySelector<HTMLElement>(".msv-drawer__body")!;
  const searchInput = root.querySelector<HTMLInputElement>(".msv-search input")!;
  const outlineToggle = root.querySelector<HTMLButtonElement>("[data-toggle-outline]")!;
  const drawerBack = root.querySelector<HTMLButtonElement>("[data-drawer-back]")!;
  const dexTab = root.querySelector<HTMLButtonElement>("[data-dex-tab]")!;
  const settingsTab = root.querySelector<HTMLButtonElement>("[data-settings-tab]")!;
  let drawerStack: Detail[] = [];
  /** History entries this page pushed for open details, so Close can step back over them. */
  let pushedDetails = 0;
  let currentPage = "";

  const tableById = (id: number): BundleEncounterTable | undefined => bundle.encounters[id];
  /** The tables a zone uses: the bundle also has any a page shows that no zone does. */
  const wildTableIds = () => Object.values(bundle.encounters).filter((table) => table.zones.length).map((table) => table.id);
  const dex = { category: "all" as DexCategory, query: "" };
  let dexIndex: DexEntry[] | undefined;
  /** Wild tables by Pokémon, with the name the table gives it. */
  let wildIndex: Map<number, Array<{ tableId: number; name: string; methods: Set<string>; min: number; max: number }>> | undefined;
  /** Abilities by name, for trainer Pokémon (they name theirs) and for ?d=ability-<name> links. */
  let abilityByName: Map<string, number> | undefined;
  root.querySelector<HTMLButtonElement>("[data-open-another-rom]")?.addEventListener("click", () => context.onOpenAnotherRom?.());

  // ---------- Routing ----------

  const parseHash = (): { page: string; anchor?: string; detail?: Detail } => {
    const [path = "", query = ""] = window.location.hash.replace(/^#\/?/u, "").split("?");
    const [page = "", anchor] = path.split("/");
    const d = new URLSearchParams(query).get("d");
    const match = d ? /^(pokemon|move|item|ability|map|wild|dex|settings)-(.+)$/u.exec(d) : null;
    return { page: decodeURIComponent(page), anchor: anchor ? decodeURIComponent(anchor) : undefined, detail: match ? { kind: match[1] as Detail["kind"], id: match[2]! } : undefined };
  };

  const hrefFor = (page: string, anchor?: string, detail?: Detail) =>
    `#/${encodeURIComponent(page)}${anchor ? `/${encodeURIComponent(anchor)}` : ""}${detail ? `?d=${detail.kind}-${encodeURIComponent(detail.id)}` : ""}`;

  /*
   * The viewer scrolls the page itself: only a move to another page, or to another place on it, scrolls. Opening,
   * stepping back through and closing details leave the page where it is. Each history entry keeps the page's scroll
   * position, so stepping back to an earlier page returns to where you were on it.
   */
  try {
    history.scrollRestoration = "manual";
  } catch {
    // Not settable here; the browser keeps restoring scroll itself.
  }
  let currentAnchor: string | undefined;
  let scrollSaveTimer = 0;
  const { signal } = context;
  signal?.addEventListener("abort", () => {
    window.clearTimeout(scrollSaveTimer);
    observer?.disconnect();
  });
  window.addEventListener("scroll", () => {
    window.clearTimeout(scrollSaveTimer);
    scrollSaveTimer = window.setTimeout(() => {
      const state = (history.state ?? {}) as Record<string, unknown>;
      history.replaceState({ ...state, scrollY: window.scrollY }, "");
    }, 250);
  }, { passive: true, signal });

  const route = () => {
    const { page, anchor, detail } = parseHash();
    const target = pageIndex.has(page) ? page : sheet.pages[0]?.id ?? "";
    const savedScroll = (history.state as { scrollY?: number } | null)?.scrollY;
    if (target !== currentPage) {
      currentPage = target;
      currentAnchor = undefined;
      renderPage(target);
      renderNav();
      // The window scrolls, not <main>.
      if (!anchor) window.scrollTo({ top: savedScroll ?? 0 });
    }
    if (anchor && anchor !== currentAnchor) {
      window.requestAnimationFrame(() => {
        if (savedScroll !== undefined) window.scrollTo({ top: savedScroll });
        else root.querySelector(`#${CSS.escape(anchor)}`)?.scrollIntoView({ block: "start" });
      });
    }
    currentAnchor = anchor;
    if (detail) openDetail(detail, false);
    // The editor's area and split forms, Fill and Problems stay out (left as they are) when the page changes.
    else if (!(shownDetail?.kind === "edit" && context.editing?.keepPanel(shownDetail.id))) closeDrawer(false);
    shell.classList.remove("-outline-open");
    outlineToggle.setAttribute("aria-expanded", "false");
  };

  // ---------- Outline ----------

  const renderNav = () => {
    const query = searchInput.value.trim();
    if (query) {
      const results = searchSheet(search, query);
      nav.innerHTML = results.length
        ? `<ul class="msv-results">${results.map((result) => `<li><a href="${hrefFor(result.page, result.anchor)}"><span class="msv-results__name">${esc(result.label)}</span><span class="msv-results__where">${esc(result.where)}</span></a></li>`).join("")}</ul>`
        : `<p class="msv-empty">Nothing matches “${esc(query)}”.</p>`;
      lastNavHtml = "";
      return;
    }
    const intro = sheet.pages.filter((page) => page.kind === "intro" && !page.splitId);
    const editing = Boolean(context.editing?.active());
    // In edit mode the outline lists empty splits too, so areas can be added to them.
    const html = `
      ${intro.map((page) => navLink(page)).join("")}
      ${(editing && context.editing ? context.editing.splits() : sheet.splits).map((split) => {
        // A split can wear a Gym Leader's badge case portrait (BW2's first eight).
        const leader = split.leader;
        const splitIntro = sheet.pages.find((page) => page.splitId === split.id && page.kind === "intro");
        const pages = split.pageIds.map((id) => sheet.pages[pageIndex.get(id)!]!);
        const open = pages.some((page) => page.id === currentPage) || splitIntro?.id === currentPage;
        return `
          <section class="msv-split${open ? " -current" : ""}" data-split="${esc(split.id)}">
            <a class="msv-split__head${leader === undefined ? "" : " -leader"}" href="#/${esc(splitIntro?.id ?? pages[0]?.id ?? "")}"${splitIntro?.id === currentPage ? ' aria-current="page"' : ""}${splitIntro ? ` data-page="${esc(splitIntro.id)}"` : ""}>
              ${leader === undefined ? "" : `<span class="msv-split__leader">${asset(assetKeys.leader(leader), "", "")}</span>`}
              <span class="msv-split__name">${esc(split.title)}</span>
            </a>
            <ul>${pages.map((page) => `<li>${navLink(page)}</li>`).join("")}</ul>
          </section>`;
      }).join("")}
    `;
    // Redrawing an unchanged outline would reload its portraits; leave it be.
    if (html === lastNavHtml && nav.dataset.editing === String(editing)) return;
    lastNavHtml = html;
    nav.innerHTML = html;
    nav.dataset.editing = String(editing);
    hydrateAssets(nav);
    context.editing?.navRendered(nav);
    nav.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  };
  let lastNavHtml = "";

  const navLink = (page: MsPage) => `<a class="msv-nav__link" href="#/${esc(page.id)}" data-page="${esc(page.id)}"${page.id === currentPage ? ' aria-current="page"' : ""}>${esc(page.title)}</a>`;

  // ---------- Pages ----------

  /** What the page shows now, as the HTML of each part, so a changed document only redraws the blocks that changed. */
  let rendered: { pageId: string; head: string; blocks: string[]; tail: string } | undefined;

  const renderPage = (pageId: string, patch = false) => {
    const page = sheet.pages[pageIndex.get(pageId)!];
    if (!page) {
      observer?.disconnect();
      rendered = undefined;
      pageHost.innerHTML = `<p class="msv-empty">This mastersheet has no pages yet.</p>`;
      context.editing?.pageRendered(pageHost, undefined);
      return;
    }
    const index = pageIndex.get(pageId)!;
    const split = sheet.splits.find((candidate) => candidate.id === page.splitId) ?? context.editing?.splits().find((candidate) => candidate.id === page.splitId);
    const previous = sheet.pages[index - 1];
    const next = sheet.pages[index + 1];
    const head = `
        <header class="msv-titlebar -page -run">
          <h1>${esc(page.title)}</h1>
          ${split && (page.kind === "area" || split.detail) ? `<p class="msv-titlebar__meta">${page.kind === "area" ? `<span>${esc(split.title)}</span>` : ""}${split.detail ? `<span class="msv-plate">${esc(split.detail)}</span>` : ""}</p>` : ""}
          ${hatch()}
        </header>`;
    const blocks = page.blocks.map((block) => renderBlock(block, page).trim());
    const tail = `
        ${sheet.pages.length === 1 && !page.blocks.length && !context.editing?.active() ? `<p class="msv-empty">
This mastersheet has nothing in it yet. Write it in Pokeweb's Mastersheet editor; splits start with "#" and areas with "##".</p>` : ""}
        <nav class="msv-pager" aria-label="Pages">
          ${previous ? `<a class="msv-hex -nav -pager" href="#/${esc(previous.id)}" rel="prev"><span><small>Previous</small>${esc(previous.title)}</span></a>` : "<span></span>"}
          ${next ? `<a class="msv-hex -nav -pager" href="#/${esc(next.id)}" rel="next"><span><small>Next</small>${esc(next.title)}</span></a>` : "<span></span>"}
        </nav>`;
    const article = pageHost.querySelector<HTMLElement>(":scope > .msv-page");
    if (patch && rendered?.pageId === pageId && article) {
      const held = context.editing?.heldBlock();
      const keep = new Set(held === undefined ? [] : page.blocks.flatMap((block, n) => (block.src.start === held ? [n] : [])));
      patchPage(article, rendered, { pageId, head, blocks, tail }, keep);
    } else {
      observer?.disconnect();
      pageHost.innerHTML = `<article class="msv-page${page.kind === "intro" ? " -intro" : ""}">${head}${blocks.map((html, n) => markBlock(html, n)).join("")}<div class="msv-page__tail">${tail}</div></article>`;
    }
    rendered = { pageId, head, blocks, tail };
    hydrateAssets(pageHost);
    context.editing?.pageRendered(pageHost, page);
  };

  /** Gives a block's element its place in the page (`data-block`), which the editor maps back to the source. */
  const markBlock = (html: string, index: number) => html.replace(/^<([a-z0-9]+)/iu, `<$1 data-block="${index}"`);

  const elementFrom = (html: string): Element => {
    const template = document.createElement("template");
    template.innerHTML = html.trim();
    return template.content.firstElementChild ?? document.createElement("div");
  };

  /**
   * Replaces only what differs: the title bar, the run of blocks between an unchanged start and end, the pager. Blocks
   * in `keep` (one being typed into) stay as they are, as long as the run keeps its length.
   */
  const patchPage = (article: HTMLElement, before: NonNullable<typeof rendered>, after: NonNullable<typeof rendered>, keep: Set<number>) => {
    if (before.head !== after.head) article.querySelector(":scope > header")?.replaceWith(elementFrom(after.head));
    const elements = [...article.querySelectorAll<HTMLElement>(":scope > [data-block]")];
    let start = 0;
    while (start < before.blocks.length && start < after.blocks.length && before.blocks[start] === after.blocks[start]) start += 1;
    let endBefore = before.blocks.length;
    let endAfter = after.blocks.length;
    while (endBefore > start && endAfter > start && before.blocks[endBefore - 1] === after.blocks[endAfter - 1]) {
      endBefore -= 1;
      endAfter -= 1;
    }
    const anchor = elements[endBefore] ?? article.querySelector(":scope > .msv-page__tail");
    const kept = endBefore - start === endAfter - start ? [...keep].filter((index) => index >= start && index < endBefore) : [];
    for (const [offset, element] of elements.slice(start, endBefore).entries()) if (!kept.includes(start + offset)) element.remove();
    after.blocks.slice(start, endAfter).forEach((html, offset) => {
      const index = start + offset;
      if (kept.includes(index)) return;
      // In front of the next kept element, else where the run ends.
      const next = kept.find((candidate) => candidate > index);
      article.insertBefore(elementFrom(markBlock(html, 0)), next === undefined ? anchor : elements[next]!);
    });
    [...article.querySelectorAll<HTMLElement>(":scope > [data-block]")].forEach((element, index) => {
      element.dataset.block = String(index);
    });
    if (before.tail !== after.tail) {
      const tail = article.querySelector<HTMLElement>(":scope > .msv-page__tail");
      if (tail) tail.innerHTML = after.tail;
    }
  };

  const renderBlock = (block: MsBlock, page: MsPage): string => {
    switch (block.kind) {
      case "heading":
        return block.level === 3 ? `<h2 class="msv-band" id="${esc(block.id)}"><span>${esc(block.text)}</span>${hatch()}</h2>` : `<h3 class="msv-h4" id="${esc(block.id)}">${esc(block.text)}</h3>`;
      case "text":
        return `<p class="msv-text">${inline(block.parts)}</p>`;
      case "list":
        return `<ul class="msv-list">${block.items.map((item) => `<li>${inline(item)}</li>`).join("")}</ul>`;
      case "notice":
        return `<aside class="msv-notice -${block.frame}" style="${esc(noticeFrameStyle(block.frame, block.color))}"><strong>${esc(sentenceCase(block.title))}</strong><p>${esc(block.text)}</p></aside>`;
      case "items":
        return `
          <section class="msv-pickups">
            <h3 class="msv-band -bag"><span>${esc(block.title || "Items")}</span>${hatch()}</h3>
            ${block.description ? `<p class="msv-pickups__lead">${esc(block.description)}</p>` : ""}
            <ul class="msv-bag-grid">${block.entries.map((entry) => `
              <li class="msv-bag">
                <span class="msv-bag__face" aria-hidden="true"></span>
                <span class="msv-bag__plate">${entry.tmType ? asset(assetKeys.tm(entry.tmType), "", "msv-item-icon") : entry.itemId !== undefined ? asset(assetKeys.item(entry.itemId), "", "msv-item-icon") : ""}</span>
                <span class="msv-bag__text"><span class="msv-bag__desc">${esc(entry.note?.trim() || entry.name)}</span></span>
              </li>`).join("")}
            </ul>
          </section>`;
      case "gifts":
        return `
          <section class="msv-pickups -gifts">
            <h3 class="msv-band -mon"><span>${esc(block.title || "Gift Pokémon")}</span>${hatch()}</h3>
            ${block.description ? `<p class="msv-pickups__lead">${esc(block.description)}</p>` : ""}
            ${renderGiftList(block.entries)}
          </section>`;
      case "encounter":
        return renderEncounter(block.tableId, page);
      case "trainer":
        return renderTrainer(block);
    }
  };

  const renderEncounter = (tableId: number, page: MsPage): string => {
    const table = bundle.encounters[tableId];
    if (!table) return `<p class="msv-empty">Encounter table ${tableId} isn't in this ROM.</p>`;
    const zone = encounterMapZone(table.zones, page.title);
    return `
      <section class="msv-wild" id="e-${tableId}" data-table="${tableId}">
        <div class="msv-wild__layout${zone ? " -with-map" : ""}">
          <div class="msv-wild__data">${wildInner(table)}</div>
          ${zone ? `
            <figure class="msv-wild__map">
              <button type="button" data-open="map-${zone.zoneId}" aria-label="Larger map of ${esc(zone.name)}">${asset(assetKeys.map(zone.zoneId), "", "msv-map")}</button>
              <figcaption>${esc(zone.name)}</figcaption>
            </figure>` : ""}
        </div>
      </section>
    `;
  };

  const wildInner = (table: BundleEncounterTable): string => {
    if (!table.groups.length) return `<h3 class="msv-band -mon"><span>Wild Pokémon</span>${hatch()}</h3><p class="msv-empty">No wild Pokémon here.</p>`;
    const { kinds, conditions, methods, method, slots } = wildChoice(table, encounterState.get(table.id));
    const rows = aggregateSlots(slots);
    return `
      <h3 class="msv-band -mon"><span>Wild Pokémon</span>${hatch()}</h3>
      ${uniqueNames(table.zones.map((zone) => zone.name)).length > 1 ? `<p class="msv-wild__where">Used on ${esc(uniqueNames(table.zones.map((zone) => zone.name)).join(", "))}</p>` : ""}
      <div class="msv-tabs">
        <div class="msv-folders" role="tablist" aria-label="Encounter method">${methods.map((entry) => `<button type="button" class="msv-folder" role="tab" aria-selected="${entry.enc_type === method?.enc_type}" data-method="${esc(entry.enc_type)}"><span>${esc(entry.label)}</span></button>`).join("")}</div>
        ${[...kinds].map(([kind, labels]) => `<div class="msv-tabs__group -conditions" aria-label="${esc(CONDITION_LABELS[kind] ?? titleCase(kind))}">${labels.map((label) => `<button type="button" class="msv-hex -tab -condition" aria-pressed="${label === conditions[kind]}" data-condition="${esc(kind)}" data-value="${esc(label)}"><span>${esc(label)}</span></button>`).join("")}</div>`).join("")}
      </div>
      ${method ? "" : `<p class="msv-empty">No wild Pokémon then.</p>`}
      <table class="msv-wild__table">
        <thead><tr><th scope="col">Pokémon</th><th scope="col">Type</th><th scope="col" class="-num">Level</th><th scope="col" class="-num">Chance</th></tr></thead>
        <tbody>${rows.map((row) => `
          <tr>
            <th scope="row"><button type="button" class="msv-mon-link" data-open="pokemon-${row.personalId}">${asset(assetKeys.icon(row.species, row.form), "", "msv-icon")}<span>${esc(row.name)}</span></button></th>
            <td>${typeChips(bundle.pokemon[row.personalId]?.types ?? [])}</td>
            <td class="-num -level">${row.minLevel === row.maxLevel ? row.minLevel : `${row.minLevel}–${row.maxLevel}`}</td>
            <td class="-num">${row.chance}%</td>
          </tr>`).join("")}
        </tbody>
      </table>
    `;
  };

  /**
   * Gift Pokémon as party cards, like a trainer's team: front sprite, name and types, and the author's note where a
   * trainer's Pokémon shows its moves (left out when it only repeats the name). Cards line up in the party columns,
   * six to a row like a party; longer lists carry on in more rows.
   */
  const renderGiftList = (entries: Extract<MsBlock, { kind: "gifts" }>["entries"]): string =>
    Array.from({ length: Math.ceil(entries.length / 6) }, (_, row) => renderGiftRow(entries.slice(row * 6, row * 6 + 6))).join("");

  const renderGiftRow = (entries: Extract<MsBlock, { kind: "gifts" }>["entries"]): string => `
    <ol class="msv-party -gifts">${entries.map((entry) => {
      const mon = entry.personalId !== undefined ? bundle.pokemon[entry.personalId] : undefined;
      // The sheet's name for it (the builder resolved it from the species).
      const name = entry.name;
      const note = entry.note?.trim() ?? "";
      const open = mon ? ` data-open="pokemon-${mon.personalId}"` : "";
      return `
      <li class="msv-mon -gift">
        ${mon ? `<button type="button" class="msv-mon__sprite"${open} aria-label="${esc(name)} details">${asset(assetKeys.pokemon(mon.species, entry.form ?? mon.form), "", "msv-front")}</button>` : `<span class="msv-mon__sprite"></span>`}
        <p class="msv-mon__id">${mon ? `<button type="button" class="msv-mon__name"${open} title="${esc(name)}">${esc(name)}</button>` : `<span class="msv-mon__name">${esc(name)}</span>`}</p>
        ${typeChips(mon?.types ?? [])}
        ${note && normalizeName(note) !== normalizeName(name) ? `<p class="msv-gift__note">${esc(note)}</p>` : ""}
      </li>`;
    }).join("")}</ol>`;

  const renderTrainer = (block: Extract<MsBlock, { kind: "trainer" }>): string => {
    const trainer = bundle.trainers[block.trainerId];
    if (!trainer) return `<p class="msv-empty">Trainer ${block.trainerId} isn't in this ROM.</p>`;
    const scene = trainer.placements[0];
    const role = ROLE_LABELS[block.role];
    const slots = Array.from({ length: Math.max(6, trainer.party.length) }, (_, index) => trainer.party[index]);
    return `
      <article class="msv-trainer${block.role === "mandatory" ? " -mandatory" : ""}" id="t-${trainer.id}">
        <header class="msv-titlebar -fight">
          <h3><span class="msv-trainer__class">${esc(trainer.className)}</span> <span class="msv-trainer__name">${esc(trainer.name)}</span></h3>
          ${pokeballs(trainer.party.length)}
          <p class="msv-trainer__tags">
            ${role ? `<span class="msv-tag -${block.role}">${role}</span>` : ""}
            ${trainer.battleType !== "Singles" ? `<span class="msv-tag">${esc(trainer.battleType)}</span>` : ""}
          </p>
          ${hatch()}
        </header>
        <div class="msv-trainer__body">
          <div class="msv-trainer__info">
            <div class="msv-trainer__art${scene ? " -scene" : ""}">
              ${scene ? asset(assetKeys.scene(trainer.id), `${trainer.className} ${trainer.name} on ${scene.zoneName}`, "msv-scene") : asset(assetKeys.trainer(trainer.classId), `${trainer.className} ${trainer.name}`, "msv-battle-sprite")}
            </div>
            ${block.notes.length ? `<p class="msv-trainer__notes">${inline(block.notes)}</p>` : ""}
          </div>
          <ol class="msv-party">${slots.map((mon) => mon ? renderMon(mon) : `<li class="msv-mon -empty" aria-hidden="true"></li>`).join("")}</ol>
        </div>
      </article>
    `;
  };

  const renderMon = (mon: BundlePartyMon): string => {
    const pokemon = bundle.pokemon[mon.personalId];
    // The sprite is what it looks like in battle, so it shows (and opens) the Mega form. The rest is its own.
    const mega = mon.mega === undefined ? undefined : bundle.pokemon[mon.mega];
    const front = mega ?? mon;
    const frontName = mega ? displayName(mega.name) : mon.name;
    const ability = displayName(mon.ability);
    return `
      <li class="msv-mon">
        <button type="button" class="msv-mon__sprite" data-open="pokemon-${front.personalId}" aria-label="${esc(frontName)} details"${mega ? ` title="Mega Evolves into ${esc(frontName)}"` : ""}>${asset(assetKeys.pokemon(front.species, front.form), "", "msv-front")}</button>
        <p class="msv-mon__id">
          <button type="button" class="msv-mon__name" data-open="pokemon-${mon.personalId}" title="${esc(mon.name)}">${esc(mon.name)}</button>
          <span class="msv-mon__level">Lv ${mon.level}</span>
        </p>
        ${typeChips(pokemon?.types ?? [])}
        <button type="button" class="msv-mon__fact msv-plain${markClass(highlights, mon.ability)}" data-open="ability-${encodeURIComponent(mon.ability)}" title="Ability: ${esc(ability)}">${esc(ability)}</button>
        ${mon.item
          ? mon.item.id !== undefined
            ? `<button type="button" class="msv-mon__fact msv-held" data-open="item-${mon.item.id}" title="Held item: ${esc(mon.item.name)}">${asset(assetKeys.item(mon.item.id), "", "msv-item-icon")}<span>${esc(mon.item.name)}</span></button>`
            : `<span class="msv-mon__fact msv-held" title="Held item: ${esc(mon.item.name)}"><span>${esc(mon.item.name)}</span></span>`
          : `<span class="msv-mon__fact msv-held -none" title="No held item"><span>No item</span></span>`}
        <span class="msv-mon__fact msv-mon__nature" title="Nature: ${esc(mon.nature)}">${esc(mon.nature)}</span>
        <ul class="msv-moves">${Array.from({ length: 4 }, (_, index) => mon.moves[index]).map((id) => {
          if (id === undefined) return `<li><span class="msv-hex -move -empty msv-move" style="${moveFrameStyle("none")}"><span>—</span></span></li>`;
          const move = bundle.moves[id];
          const name = move?.name ?? `Move ${id}`;
          const mark = highlightOf(highlights, name);
          const label = mark === "new" ? "New in this hack" : mark ? "Changed in this hack" : "";
          const typeIndex = typeIndexByName.get(normalizeName(move?.type ?? ""));
          return `<li><button type="button" class="msv-hex -move msv-move${mark ? ` -${mark}` : ""}" style="${typeStyle(move?.type ?? "")};${moveFrameStyle(typeIndex === undefined ? "none" : String(typeIndex))}" data-open="move-${id}" title="${esc([name, move?.type, label].filter(Boolean).join(", "))}"><span>${esc(name)}</span></button></li>`;

        }).join("")}</ul>
      </li>
    `;
  };

  // ---------- Drawer ----------

  const sameDetail = (a: Detail | undefined, b: Detail | undefined) => Boolean(a && b && a.kind === b.kind && a.id === b.id);
  /** What the panel is showing now, if it is out. */
  let shownDetail: Detail | undefined;

  /**
   * Shows a detail in the panel. `push` adds it to the panel's history (Back steps out of it); otherwise it replaces
   * what's there, unless it is what's there already, which is then left as it is (scroll included).
   */
  const openDetail = (detail: Detail, push: boolean, redraw = false) => {
    if (push) {
      drawerStack.push(detail);
      pushedDetails += 1;
      const { page, anchor } = parseHash();
      history.pushState(null, "", hrefFor(page || currentPage, anchor, detail));
    } else {
      if (!drawer.hidden && sameDetail(shownDetail, detail) && !redraw) return;
      if (!sameDetail(drawerStack[drawerStack.length - 1], detail)) drawerStack = [detail];
    }
    if (drawer.hidden) {
      keepReadingPlace(() => {
        drawer.hidden = false;
        shell.classList.add("-drawer-open");
      });
    }
    // Each tab shows as pulled while the panel holds what it opens: settings for the cog, the editor's forms for
    // neither, anything else for the dex.
    dexTab.setAttribute("aria-expanded", String(detail.kind !== "settings" && detail.kind !== "edit"));
    settingsTab.setAttribute("aria-expanded", String(detail.kind === "settings"));
    drawerBack.hidden = drawerStack.length < 2;
    const sameEditPanel = detail.kind === "edit" && sameDetail(shownDetail, detail);
    const scroll = drawerBody.scrollTop;
    drawerBody.innerHTML = renderDetail(detail);
    shownDetail = detail;
    // A redrawn form keeps its scroll.
    drawerBody.scrollTop = sameEditPanel ? scroll : 0;
    hydrateAssets(drawerBody);
    if (detail.kind === "edit") {
      drawer.querySelector<HTMLElement>("[data-drawer-dex]")!.hidden = true;
      context.editing?.panelRendered(drawerBody, detail.id);
      return;
    }
    drawer.querySelector<HTMLElement>("[data-drawer-dex]")!.hidden = detail.kind === "dex";
    if (detail.kind === "dex") {
      const input = drawerBody.querySelector<HTMLInputElement>(".msv-dex__field input");
      input?.focus({ preventScroll: true });
      input?.setSelectionRange(input.value.length, input.value.length);
    } else {
      drawer.querySelector<HTMLElement>("[data-drawer-close]")?.focus({ preventScroll: true });
    }
  };

  /**
   * At 1600 px and wider the panel takes a column from the page, so the page re-wraps (six party columns become
   * three) and whatever you were reading moves. Keep the block at the top of the screen where it was.
   */
  const keepReadingPlace = (change: () => void) => {
    // The first block that starts on screen; if one block fills the screen, that block.
    const blocks = [...main.querySelectorAll<HTMLElement>(".msv-page > *")];
    const anchor = blocks.find((block) => block.getBoundingClientRect().top >= 0) ?? blocks.find((block) => block.getBoundingClientRect().bottom > 0);
    const before = anchor?.getBoundingClientRect().top;
    change();
    if (anchor && before !== undefined) {
      const shift = anchor.getBoundingClientRect().top - before;
      if (Math.abs(shift) >= 1) window.scrollBy({ top: shift, behavior: "instant" });
    }
  };

  const closeDrawer = (updateUrl: boolean) => {
    if (drawer.hidden) return;
    keepReadingPlace(() => {
      drawer.hidden = true;
      shell.classList.remove("-drawer-open");
    });
    dexTab.setAttribute("aria-expanded", "false");
    settingsTab.setAttribute("aria-expanded", "false");
    const wasEditing = shownDetail?.kind === "edit";
    drawerStack = [];
    shownDetail = undefined;
    if (wasEditing) context.editing?.panelClosed();
    if (updateUrl) {
      if (pushedDetails > 0) {
        const steps = pushedDetails;
        pushedDetails = 0;
        history.go(-steps);
      } else {
        const { page, anchor } = parseHash();
        history.replaceState(history.state, "", hrefFor(page || currentPage, anchor));
      }
    }
  };

  /** A Pokémon named in the drawer: its party icon and name, opening its details. */
  const monLink = (personalId: number, name: string, species: number, form: number) =>
    `<button type="button" class="msv-mon-link" data-open="pokemon-${personalId}">${asset(assetKeys.icon(species, form), "", "msv-icon")}<span>${esc(name)}</span></button>`;

  /** A Pokémon by personal ID, linked as `monLink` shows it. */
  const monLinkFor = (personalId: number) => {
    const mon = bundle.pokemon[personalId];
    return monLink(personalId, displayName(mon?.name ?? `#${personalId}`), mon?.species ?? personalId, mon?.form ?? 0);
  };

  /** The Mega forms a Pokémon changes into (side "to"), or, for a Mega form, what changes into it ("from"). */
  const megaSection = (title: string, routes: BundleMegaEvolution[], side: "to" | "from") => {
    if (!routes.length) return "";
    const rows = routes.map((route) => `<li>${monLinkFor(route[side])}<span>${esc(route.trigger)}</span></li>`);
    return `<section><h3 class="msv-band"><span>${title}</span>${hatch()}</h3><ul class="msv-evolutions">${rows.join("")}</ul></section>`;
  };

  const renderDetail = (detail: Detail): string => {
    if (detail.kind === "pokemon") {
      const personalId = Number(detail.id);
      const info = bundle.pokemon[personalId];
      if (!info) return `<p class="msv-empty">This Pokémon couldn't be read.</p>`;
      const found = whereFound(personalId);
      const abilities = info.abilities.map((entry) => ({ ...(bundle.abilities[entry.id] ?? { name: `Ability ${entry.id}`, description: "" }), hidden: entry.slot === "hidden" }));
      return `
        <div class="msv-detail -pokemon">
          <header class="msv-titlebar -mon"><h2>${esc(info.name)}</h2>${hatch()}</header>
          <div class="msv-detail__hero">
            ${asset(assetKeys.pokemon(info.species, info.form), "", "msv-front -large")}
            ${typeChips(info.types)}
          </div>
          <section><h3 class="msv-band"><span>Base stats</span>${hatch()}</h3>${statBars(info.stats, info.vanilla?.stats)}</section>
          <section><h3 class="msv-band"><span>Abilities</span>${hatch()}</h3><ul class="msv-abilities">${abilities.map((ability) => `<li><strong class="${markClass(highlights, ability.name).trim()}">${esc(displayName(ability.name))}</strong>${ability.hidden ? `<span class="msv-tag">Hidden</span>` : ""}<p>${esc(ability.description)}</p></li>`).join("")}</ul></section>
          ${info.evolutions.length ? `<section><h3 class="msv-band"><span>Evolves into</span>${hatch()}</h3><ul class="msv-evolutions">${info.evolutions.map((evolution) => `<li>${monLinkFor(evolution.targetId)}<span>${esc(evolution.method)}</span></li>`).join("")}</ul></section>` : ""}
          ${megaSection("Mega Evolution", bundle.megaEvolutions.filter((route) => route.from === personalId), "to")}
          ${megaSection("Mega Evolves from", bundle.megaEvolutions.filter((route) => route.to === personalId), "from")}
          ${found.length ? `<section><h3 class="msv-band -mon"><span>Locations</span>${hatch()}</h3><ul class="msv-found">${found.map((entry) => `<li><a href="${hrefFor(entry.page, entry.anchor)}">${esc(entry.label)}</a><span>${esc(entry.detail)}</span></li>`).join("")}</ul></section>` : ""}
          ${renderWildElsewhere(personalId)}
          <section><h3 class="msv-band"><span>Level-up moves</span>${hatch()}</h3>
            <table class="msv-learnset"><thead><tr><th scope="col" class="-num">Lv</th><th scope="col">Move</th><th scope="col">Type</th><th scope="col" class="-num">Power</th><th scope="col" class="-num">Acc</th></tr></thead>
            <tbody>${info.learnset.map(([level, moveId]) => {
              const move = bundle.moves[moveId];
              const name = move?.name ?? `Move ${moveId}`;
              return `<tr><td class="-num">${level}</td><th scope="row"><button type="button" class="msv-plain${markClass(highlights, name)}" data-open="move-${moveId}">${esc(name)}</button></th><td>${typeChips(move ? [move.type] : [])}</td><td class="-num">${move?.power || "—"}</td><td class="-num">${move?.accuracy || "—"}</td></tr>`;
            }).join("")}</tbody></table>
          </section>
          <dl class="msv-detail__facts">
            <div><dt>Height</dt><dd>${info.height.toFixed(1)} m</dd></div>
            <div><dt>Weight</dt><dd>${info.weight.toFixed(1)} kg</dd></div>
            <div><dt>Catch rate</dt><dd>${info.catchRate}</dd></div>
            <div><dt>Egg groups</dt><dd>${esc(info.eggGroups.join(", "))}</dd></div>
          </dl>
        </div>`;
    }
    if (detail.kind === "move") {
      const move = bundle.moves[Number(detail.id)];
      if (!move) return `<p class="msv-empty">This move couldn't be read.</p>`;
      const mark = highlightOf(highlights, move.name);
      const was = move.vanilla;
      const accuracy = (value: number) => (value === 0 || value > 100 ? "—" : `${value}%`);
      const effects = moveEffectRows(move);
      return `
        <div class="msv-detail -move">
          <header class="msv-titlebar"><h2>${esc(move.name)}</h2>${hatch()}</header>
          <p class="msv-detail__tags">${typeChips([move.type])}${categoryChip(move.category)}${mark ? hackMark(mark === "new" ? "new" : "changed") : ""}</p>
          <dl class="msv-detail__stats">
            <div><dt>Power</dt><dd>${move.power || "—"}${was ? delta(move.power, was.power, (value) => (value ? String(value) : "—")) : ""}</dd></div>
            <div><dt>Accuracy</dt><dd>${accuracy(move.accuracy)}${was ? delta(move.accuracy > 100 ? 0 : move.accuracy, was.accuracy > 100 ? 0 : was.accuracy, () => accuracy(was.accuracy)) : ""}</dd></div>
            <div><dt>PP</dt><dd>${move.pp}${was ? delta(move.pp, was.pp, String) : ""}</dd></div>
            <div><dt>Priority</dt><dd>${move.priority > 0 ? `+${move.priority}` : move.priority}</dd></div>
          </dl>
          ${move.description ? `<p class="msv-detail__desc">${esc(move.description)}</p>` : ""}
          ${effects.length ? `<section><h3 class="msv-band"><span>Effects</span>${hatch()}</h3><dl class="msv-effects">${effects.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl></section>` : ""}
          ${move.flags.length ? `<section><h3 class="msv-band"><span>Flags</span>${hatch()}</h3><ul class="msv-flags">${move.flags.map((flag) => `<li class="msv-tag">${esc(flag)}</li>`).join("")}</ul></section>` : ""}
        </div>`;
    }
    if (detail.kind === "settings") return renderSettings();
    if (detail.kind === "edit") return context.editing?.renderPanel(detail.id) ?? "";
    if (detail.kind === "dex") {
      if (DEX_CATEGORIES.some(([key]) => key === detail.id)) dex.category = detail.id as DexCategory;
      return renderDex();
    }
    if (detail.kind === "wild") {
      const table = tableById(Number(detail.id));
      if (!table) return `<p class="msv-empty">This wild area couldn't be read.</p>`;
      const zone = table.zones[0];
      return `
        <div class="msv-detail -wild">
          <header class="msv-titlebar -mon"><h2>${esc(uniqueNames(table.zones.map((entry) => entry.name)).join(", ") || table.name)}</h2>${hatch()}</header>
          <section class="msv-wild" data-table="${table.id}"><div class="msv-wild__data">${wildInner(table)}</div></section>
          ${zone ? `<figure class="msv-wild__map -drawer"><button type="button" data-open="map-${zone.zoneId}" aria-label="Larger map of ${esc(zone.name)}">${asset(assetKeys.map(zone.zoneId), "", "msv-map")}</button><figcaption>${esc(zone.name)}</figcaption></figure>` : ""}
        </div>`;
    }
    if (detail.kind === "item") {
      const itemId = Number(detail.id);
      const item = bundle.items[itemId];
      if (!item) return `<p class="msv-empty">This item couldn't be read.</p>`;
      return `
        <div class="msv-detail -item">
          <header class="msv-titlebar -bag"><h2>${esc(item.name)}</h2>${hatch()}</header>
          <div class="msv-detail__hero -item"><span class="msv-bag__plate">${asset(assetKeys.item(itemId), "", "msv-item-icon -large")}</span></div>
          ${item.description ? `<p class="msv-detail__desc">${esc(item.description)}</p>` : ""}
          ${renderItemSources(itemId)}
        </div>`;
    }
    if (detail.kind === "ability") {
      const name = decodeURIComponent(detail.id);
      const ability = abilityNamed(name);
      return `
        <div class="msv-detail -ability">
          <header class="msv-titlebar"><h2>${esc(displayName(ability?.name ?? name))}</h2>${hatch()}</header>
          <p class="msv-detail__desc">${esc(ability?.description || "No description in this ROM.")}</p>
        </div>`;
    }
    const zoneId = Number(detail.id);
    const zone = Object.values(bundle.encounters).flatMap((table) => table.zones).find((entry) => entry.zoneId === zoneId)
      ?? Object.values(bundle.trainers).flatMap((trainer) => trainer.placements).map((placement) => ({ zoneId: placement.zoneId, name: placement.zoneName })).find((entry) => entry.zoneId === zoneId);
    return `
      <div class="msv-detail -map">
        <header class="msv-titlebar -mon"><h2>${esc(zone?.name ?? `Zone ${zoneId}`)}</h2>${hatch()}</header>
        ${asset(assetKeys.map(zoneId), `Map of ${zone?.name ?? `zone ${zoneId}`}`, "msv-map -large")}
      </div>`;
  };

  /** An ability by its name, as a trainer's Pokémon names it. */
  const abilityNamed = (name: string) => {
    if (!abilityByName) {
      abilityByName = new Map();
      for (const [id, ability] of Object.entries(bundle.abilities)) {
        const key = normalizeName(ability.name);
        if (key && !abilityByName.has(key)) abilityByName.set(key, Number(id));
      }
    }
    const id = abilityByName.get(normalizeName(name));
    return id === undefined ? undefined : bundle.abilities[id];
  };

  // ---------- Item locations ----------

  /** Sheet pages by area name, and the page each trainer is on, so item sources can link into the sheet. */
  const sheetPlaces = () => ({
    byName: new Map(sheet.pages.filter((page) => page.kind === "area").map((page) => [normalizeName(page.title), page.id])),
    byTrainer: new Map(sheet.pages.flatMap((page) => page.blocks.flatMap((block) => block.kind === "trainer" ? [[block.trainerId, page.id] as const] : []))),
  });
  let places = sheetPlaces();

  const renderItemSources = (itemId: number): string => {
    const sources = bundle.items[itemId]?.sources ?? [];
    if (!sources.length) return `<section><h3 class="msv-band -bag"><span>Where to find it</span>${hatch()}</h3><p class="msv-empty">Not found on the ground, held by wild Pokémon, given by trainers or sold in this game.</p></section>`;
    const kinds: MsItemSourceKind[] = ["ground", "wild", "reward", "mart"];
    return kinds.map((kind) => {
      const list = sources.filter((source) => source.kind === kind);
      if (!list.length) return "";
      return `<section><h3 class="msv-band -bag"><span>${ITEM_SOURCE_LABELS[kind]}</span>${hatch()}</h3><ul class="msv-found">${list.map((source) => {
        const page = source.zoneName ? places.byName.get(normalizeName(source.zoneName)) : source.trainerId !== undefined ? places.byTrainer.get(source.trainerId) : undefined;
        const count = source.count > 1 ? `<span class="msv-found__count">×${source.count}</span>` : "";
        if (source.personalId !== undefined) return `<li><button type="button" class="msv-plain msv-found__link" data-open="pokemon-${source.personalId}">${esc(source.place)}</button></li>`;
        if (page) return `<li><a href="${hrefFor(page, source.trainerId !== undefined ? `t-${source.trainerId}` : undefined)}">${esc(source.place)}</a>${count}<span>In this sheet</span></li>`;
        return `<li><span class="msv-found__place">${esc(source.place)}</span>${count}</li>`;
      }).join("")}</ul></section>`;
    }).join("");
  };

  // ---------- Dex: look anything up, like the old ddex panel ----------

  /** What the bundle's dex lists (every Pokémon, move, item and ability the game names), the sheet's pages and every wild area in the game. */
  const buildDexIndex = (): DexEntry[] => {
    const entries: DexEntry[] = [];
    const named = (ids: number[], kind: DexEntry["kind"], nameOf: (id: number) => string | undefined) => {
      for (const id of ids) {
        const name = displayName(nameOf(id) ?? "");
        if (name) entries.push({ kind, id: String(id), name, terms: normalizeName(name) });
      }
    };
    // Species and their forms, named and pictured as the species and form they are (a form's own record number isn't
    // a sprite).
    for (const id of bundle.dex.pokemon) {
      const mon = bundle.pokemon[id];
      if (!mon) continue;
      const name = displayName(mon.name);
      // "Venusaur-Mega" is also found as "Mega Venusaur".
      const [base, ...suffix] = name.split("-");
      const terms = normalizeName(name) + (mon.form && suffix.length ? ` ${normalizeName(`${suffix.join(" ")} ${base}`)}` : "");
      entries.push({ kind: "pokemon", id: String(id), name, terms, icon: { species: mon.species, form: mon.form } });
    }
    named(bundle.dex.moves, "move", (id) => bundle.moves[id]?.name);
    named(bundle.dex.items, "item", (id) => bundle.items[id]?.name);
    named(bundle.dex.abilities, "ability", (id) => bundle.abilities[id]?.name);
    for (const page of sheet.pages) {
      if (page.kind === "area") entries.push({ kind: "area", id: page.id, page: page.id, name: page.title, note: "In this sheet", terms: normalizeName(page.title) });
    }
    for (const tableId of wildTableIds()) {
      const table = tableById(tableId);
      if (!table?.groups.length) continue;
      const name = uniqueNames(table.zones.map((zone) => zone.name)).join(", ") || table.name;
      entries.push({ kind: "area", id: String(tableId), name, note: "Wild Pokémon", terms: normalizeName(name) });
    }
    return entries;
  };

  const dexMatches = (category: DexCategory, query: string): DexEntry[] => {
    dexIndex ??= buildDexIndex();
    const pool = category === "all" ? dexIndex : dexIndex.filter((entry) => entry.kind === category);
    const needle = normalizeName(query);
    if (!needle) return pool;
    return [...pool.filter((entry) => entry.terms.startsWith(needle)), ...pool.filter((entry) => !entry.terms.startsWith(needle) && entry.terms.includes(needle))];
  };

  const dexRow = (entry: DexEntry): string => {
    switch (entry.kind) {
      case "pokemon": {
        const mon = bundle.pokemon[Number(entry.id)];
        return `<li><button type="button" class="msv-dex__row" data-open="pokemon-${entry.id}">${asset(assetKeys.icon(entry.icon?.species ?? Number(entry.id), entry.icon?.form ?? 0), "", "msv-icon")}<span class="msv-dex__name">${esc(entry.name)}</span>${typeChips(mon?.types ?? [])}</button></li>`;
      }
      case "move": {
        const move = bundle.moves[Number(entry.id)];
        return `<li><button type="button" class="msv-dex__row" data-open="move-${entry.id}"><span class="msv-dex__name${markClass(highlights, entry.name)}">${esc(entry.name)}</span>${typeChips(move ? [move.type] : [])}${move ? categoryChip(move.category) : ""}<span class="msv-dex__note">${move?.power ? esc(String(move.power)) : ""}</span></button></li>`;
      }
      case "item":
        return `<li><button type="button" class="msv-dex__row" data-open="item-${entry.id}">${asset(assetKeys.item(Number(entry.id)), "", "msv-item-icon")}<span class="msv-dex__name">${esc(entry.name)}</span></button></li>`;
      case "ability":
        return `<li><button type="button" class="msv-dex__row" data-open="ability-${encodeURIComponent(entry.name)}"><span class="msv-dex__name${markClass(highlights, entry.name)}">${esc(entry.name)}</span></button></li>`;
      case "area":
        return entry.page
          ? `<li><a class="msv-dex__row" href="${hrefFor(entry.page)}"><span class="msv-dex__name">${esc(entry.name)}</span><span class="msv-dex__note">${esc(entry.note ?? "")}</span></a></li>`
          : `<li><button type="button" class="msv-dex__row" data-open="wild-${entry.id}"><span class="msv-dex__name">${esc(entry.name)}</span><span class="msv-dex__note">${esc(entry.note ?? "")}</span></button></li>`;
    }
  };

  const renderDexResults = (): string => {
    const { category, query } = dex;
    if (category === "all") {
      if (!query.trim()) return `<p class="msv-dex__hint">Type a name to look up any Pokémon, move, item, ability or wild area in the game, or pick a list above.</p>`;
      const groups = DEX_CATEGORIES.slice(1).map(([kind, label]) => ({ kind, label, matches: dexMatches(kind, query) })).filter((group) => group.matches.length);
      if (!groups.length) return `<p class="msv-dex__hint">Nothing in the game matches “${esc(query)}”.</p>`;
      return groups.map((group) => `
        <section>
          <h3 class="msv-band"><span>${esc(group.label)}</span>${hatch()}</h3>
          <ul class="msv-dex__list">${group.matches.slice(0, 8).map(dexRow).join("")}</ul>
          ${group.matches.length > 8 ? `<button type="button" class="msv-hex -tab msv-dex__more" data-dex-category="${group.kind}"><span>Show all ${group.matches.length}</span></button>` : ""}
        </section>`).join("");
    }
    const matches = dexMatches(category, query);
    if (!matches.length) return `<p class="msv-dex__hint">No ${esc(DEX_CATEGORIES.find(([key]) => key === category)![1].toLowerCase())} match “${esc(query)}”.</p>`;
    const shown = matches.slice(0, 200);
    return `<ul class="msv-dex__list">${shown.map(dexRow).join("")}</ul>${matches.length > shown.length ? `<p class="msv-dex__hint">Showing ${shown.length} of ${matches.length}. Type to narrow the list.</p>` : ""}`;
  };

  // ---------- Settings ----------

  /** The viewer's settings (settings.ts). Each setting is a section; its choices are toggle buttons. */
  const renderSettings = (): string => {
    const settings = viewerSettings();
    const choice = (setting: string, value: string, on: boolean, label: string, className = "", disabled = false) =>
      `<button type="button" class="msv-hex -tab${className}" aria-pressed="${on}" data-setting="${setting}" data-value="${value}"${disabled ? " disabled" : ""}><span>${esc(label)}</span></button>`;
    return `
      <div class="msv-detail -settings">
        <header class="msv-titlebar -mon"><h2>Settings</h2>${hatch()}</header>
        <section class="msv-setting">
          <h3 class="msv-band -mon"><span>Font</span>${hatch()}</h3>
          <div class="msv-setting__choices" role="group" aria-label="Font">
            ${choice("font", "game", gameFonts && settings.font === "game", "Game font", " -game-font", !gameFonts)}
            ${choice("font", "barlow", settings.font === "barlow" || (!gameFonts && settings.font === "game"), "Barlow", " -barlow")}
            ${choice("font", "menlo", settings.font === "menlo", "Menlo", " -menlo")}
          </div>
          ${gameFonts ? "" : `<p class="msv-setting__note">The game's font couldn't be loaded, so it shows as Barlow.</p>`}
        </section>
        <section class="msv-setting">
          <h3 class="msv-band -mon"><span>Text size</span>${hatch()}</h3>
          <div class="msv-setting__choices" role="group" aria-label="Text size">
            ${TEXT_SIZES.map((size) => choice("textSize", size.id, settings.textSize === size.id, size.label)).join("")}
          </div>
        </section>
      </div>`;
  };

  const renderDex = (): string => `
    <div class="msv-detail -dex">
      <header class="msv-titlebar -run"><h2>Dex</h2>${hatch()}</header>
      <div class="msv-search msv-dex__field"><input type="search" value="${esc(dex.query)}" placeholder="Pokémon, move, item, ability or area" aria-label="Look up in the dex" autocomplete="off" spellcheck="false" /></div>
      <div class="msv-folders msv-dex__tabs" role="tablist" aria-label="What to look up">${DEX_CATEGORIES.map(([key, label]) => `<button type="button" class="msv-folder" role="tab" aria-selected="${key === dex.category}" data-dex-category="${key}"><span>${esc(label)}</span></button>`).join("")}</div>
      <div class="msv-dex__results" aria-live="polite">${renderDexResults()}</div>
    </div>`;

  const refreshDexResults = () => {
    const results = drawerBody.querySelector<HTMLElement>(".msv-dex__results");
    if (!results) return;
    results.innerHTML = renderDexResults();
    results.scrollTop = 0;
    hydrateAssets(results);
  };

  /** Wild tables across the whole game, by Pokémon: built once, when a Pokémon's details first ask. */
  const wildTablesFor = (personalId: number) => {
    if (!wildIndex) {
      wildIndex = new Map();
      for (const tableId of wildTableIds()) {
        for (const group of tableById(tableId)?.groups ?? []) {
          for (const slot of group.slots) {
            const list = wildIndex.get(slot.personalId) ?? [];
            let entry = list.find((candidate) => candidate.tableId === tableId);
            if (!entry) list.push(entry = { tableId, name: slot.name, methods: new Set(), min: slot.minLevel, max: slot.maxLevel });
            entry.methods.add(group.label);
            entry.min = Math.min(entry.min, slot.minLevel);
            entry.max = Math.max(entry.max, slot.maxLevel);
            wildIndex.set(slot.personalId, list);
          }
        }
      }
    }
    return wildIndex.get(personalId) ?? [];
  };

  /** Wild areas in the game that the sheet doesn't cover. */
  const renderWildElsewhere = (personalId: number): string => {
    const inSheet = new Set(sheet.pages.flatMap((page) => page.blocks.flatMap((block) => block.kind === "encounter" ? [block.tableId] : [])));
    const elsewhere = evolutionLine(personalId).flatMap((id) =>
      wildTablesFor(id).filter((entry) => !inSheet.has(entry.tableId)).map((entry) => ({ ...entry, who: id === personalId ? "" : `${entry.name}: ` })));
    if (!elsewhere.length) return "";
    return `<section><h3 class="msv-band"><span>Wild Encounters</span>${hatch()}</h3><ul class="msv-found">${elsewhere.map((entry) => {
      const table = tableById(entry.tableId);
      const name = uniqueNames((table?.zones ?? []).map((zone) => zone.name)).join(", ") || table?.name || `Table ${entry.tableId}`;
      return `<li><button type="button" class="msv-plain msv-found__link" data-open="wild-${entry.tableId}">${esc(name)}</button><span>${esc(`${entry.who}${[...entry.methods].join(", ")}, Lv ${entry.min === entry.max ? entry.min : `${entry.min}–${entry.max}`}`)}</span></li>`;
    }).join("")}</ul></section>`;
  };

  /** The Pokémon that evolve into each one, from the bundle's evolutions: built once, when first asked. */
  let preEvolutionIndex: Map<number, number[]> | undefined;

  /** A Pokémon and the ones it evolves from, nearest first (Charizard, Charmeleon, Charmander). */
  const evolutionLine = (personalId: number): number[] => {
    if (!preEvolutionIndex) {
      preEvolutionIndex = new Map();
      for (const [source, mon] of Object.entries(bundle.pokemon)) {
        for (const evolution of mon.evolutions) {
          if (evolution.targetId === Number(source)) continue;
          const sources = preEvolutionIndex.get(evolution.targetId) ?? [];
          if (!sources.includes(Number(source))) preEvolutionIndex.set(evolution.targetId, [...sources, Number(source)]);
        }
      }
    }
    // A Mega form is found wherever the Pokémon that Mega Evolves into it is.
    const line = [personalId, ...bundle.megaEvolutions.filter((route) => route.to === personalId).map((route) => route.from)];
    for (let index = 0; index < line.length; index++) {
      for (const source of preEvolutionIndex.get(line[index]!) ?? []) if (!line.includes(source)) line.push(source);
    }
    return line;
  };

  /** Pages where a Pokémon, or one it evolves from (named as the page names it), is wild or a gift. */
  const whereFound = (personalId: number) => evolutionLine(personalId).flatMap((id) =>
    whereFoundOne(id).map(({ name, ...entry }) => (id === personalId ? entry : { ...entry, detail: `${name}: ${entry.detail}` })));

  /** Pages where a Pokémon is wild or a gift, and the name the page gives it. */
  const whereFoundOne = (personalId: number): Array<{ page: string; anchor?: string; label: string; detail: string; name: string }> => {
    const out: Array<{ page: string; anchor?: string; label: string; detail: string; name: string }> = [];
    for (const page of sheet.pages) {
      for (const block of page.blocks) {
        if (block.kind === "encounter") {
          const methods = new Set<string>();
          const levels: number[] = [];
          let name = "";
          for (const group of bundle.encounters[block.tableId]?.groups ?? []) {
            for (const slot of group.slots) {
              if (slot.personalId !== personalId) continue;
              methods.add(group.label);
              levels.push(slot.minLevel, slot.maxLevel);
              name ||= slot.name;
            }
          }
          if (methods.size) out.push({ page: page.id, anchor: `e-${block.tableId}`, label: page.title, detail: `${[...methods].join(", ")}, Lv ${Math.min(...levels)}–${Math.max(...levels)}`, name });
        }
        const gift = block.kind === "gifts" ? block.entries.find((entry) => entry.personalId === personalId) : undefined;
        if (block.kind === "gifts" && gift) out.push({ page: page.id, label: page.title, detail: block.title || "Gift", name: gift.name });
      }
    }
    return out;
  };

  // ---------- Images ----------

  const hydrateAssets = (scope: HTMLElement) => {
    // Images already made (a patched page redrawing a block) load straight away; the rest as they near the screen.
    const images = [...scope.querySelectorAll<HTMLImageElement>("img[data-asset]:not([src])")].filter((image) => {
      if (!context.assets.peek?.(image.dataset.asset!)) return true;
      loadImage(image);
      return false;
    });
    if (!images.length) return;
    observer ??= new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const image = entry.target as HTMLImageElement;
        observer!.unobserve(image);
        loadImage(image);
      }
    }, { rootMargin: "600px 0px" });
    for (const image of images) observer.observe(image);
  };

  /** An image there isn't: its place shows what it shows without one. */
  const missing = (image: HTMLImageElement) => {
    const place = image.closest(".msv-asset");
    place?.classList.remove("-loading");
    place?.classList.add("-missing");
    // A type, category or mark goes back to its word.
    image.closest(".msv-type, .msv-category, .msv-mark, .msv-side-tab")?.classList.remove("-icon");
    image.remove();
  };

  const loadImage = (image: HTMLImageElement) => {
    const key = image.dataset.asset!;
    image.closest(".msv-asset")?.classList.add("-loading");
    context.assets.url(key).then((url) => {
      image.addEventListener("load", () => {
        // The image's own size; the stylesheet says how large to draw it (--msv-sprite-scale, --msv-ui-scale).
        image.style.setProperty("--w", String(image.naturalWidth));
        image.style.setProperty("--h", String(image.naturalHeight));
        // An icon takes the place of the word shown until now.
        image.closest(".msv-type, .msv-category, .msv-mark, .msv-side-tab")?.classList.add("-icon");
      }, { once: true });
      image.addEventListener("error", () => missing(image), { once: true });
      image.src = url;
      image.closest(".msv-asset")?.classList.remove("-loading");
    }, () => missing(image));
  };

  // ---------- Events ----------

  root.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    // With the panel out, links to places in the sheet keep it out, showing what it shows: the page moves under it.
    const pageLink = target.closest<HTMLAnchorElement>('a[href^="#/"]');
    const showing = drawerStack[drawerStack.length - 1];
    if (pageLink && !drawer.hidden && showing && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      const [path = ""] = pageLink.getAttribute("href")!.replace(/^#\/?/u, "").split("?");
      const [page = "", anchor] = path.split("/").map((part) => decodeURIComponent(part));
      // The details opened so far stay in the panel; its Back now steps through them there.
      pushedDetails = 0;
      window.location.hash = hrefFor(page, anchor, showing);
      return;
    }
    const open = target.closest<HTMLElement>("[data-open]");
    if (open) {
      const [kind, ...rest] = open.dataset.open!.split("-");
      openDetail({ kind: kind as Detail["kind"], id: rest.join("-") }, true);
      return;
    }
    if (target.closest("[data-edit-tab]")) {
      context.editing?.toggle();
      return;
    }
    const sideTab = target.closest<HTMLElement>("[data-dex-tab], [data-settings-tab]");
    if (sideTab) {
      // A tab pulls the panel out (to the dex, or to the settings) and pushes it back in. With the panel out on the
      // other tab's view, it turns the panel to its own.
      const settings = sideTab.matches("[data-settings-tab]");
      const showing = drawer.hidden ? undefined : drawerStack[drawerStack.length - 1]?.kind;
      if (showing !== undefined && (showing === "settings") === settings) closeDrawer(true);
      else openDetail(settings ? { kind: "settings", id: "viewer" } : { kind: "dex", id: dex.category }, true);
      return;
    }
    const setting = target.closest<HTMLButtonElement>("[data-setting]");
    if (setting && !setting.disabled) {
      if (setting.dataset.setting === "font") updateViewerSettings({ font: setting.dataset.value as ViewerFont });
      if (setting.dataset.setting === "textSize") updateViewerSettings({ textSize: setting.dataset.value as ViewerTextSize });
      applyViewerSettings(shell, gameFonts);
      drawerBody.innerHTML = renderSettings();
      drawerBody.querySelector<HTMLElement>(`[data-setting="${setting.dataset.setting}"][data-value="${setting.dataset.value}"]`)?.focus({ preventScroll: true });
      return;
    }
    const dexCategory = target.closest<HTMLElement>("[data-dex-category]");
    if (dexCategory) {
      dex.category = dexCategory.dataset.dexCategory as DexCategory;
      for (const tab of drawerBody.querySelectorAll<HTMLElement>(".msv-dex__tabs [data-dex-category]")) tab.setAttribute("aria-selected", String(tab.dataset.dexCategory === dex.category));
      refreshDexResults();
      return;
    }
    const tabButton = target.closest<HTMLButtonElement>("[data-method],[data-condition]");
    if (tabButton) {
      const section = tabButton.closest<HTMLElement>("[data-table]")!;
      const table = tableById(Number(section.dataset.table))!;
      // Keep what the tabs show now, and change the one clicked.
      const shown = wildChoice(table, encounterState.get(table.id));
      const state: WildChoice = { method: shown.method?.enc_type ?? "", conditions: { ...shown.conditions } };
      if (tabButton.dataset.method) state.method = tabButton.dataset.method;
      if (tabButton.dataset.condition) state.conditions[tabButton.dataset.condition] = tabButton.dataset.value ?? "";
      encounterState.set(table.id, state);
      const data = section.querySelector<HTMLElement>(".msv-wild__data")!;
      data.innerHTML = wildInner(table);
      hydrateAssets(data);
      const focus = tabButton.dataset.method
        ? `[data-method="${CSS.escape(state.method)}"]`
        : `[data-condition="${CSS.escape(tabButton.dataset.condition!)}"][data-value="${CSS.escape(tabButton.dataset.value ?? "")}"]`;
      section.querySelector<HTMLElement>(focus)?.focus();
      return;
    }
    if (target.closest("[data-drawer-close]")) {
      closeDrawer(true);
      return;
    }
    if (target.closest("[data-drawer-back]")) {
      // Step back through the browser's history while the panel's details are what it holds; after a move to
      // another place in the sheet, step back in the panel alone, leaving the page where it is.
      if (pushedDetails > 0) {
        history.back();
      } else if (drawerStack.length > 1) {
        drawerStack.pop();
        const previous = drawerStack[drawerStack.length - 1]!;
        const { page, anchor } = parseHash();
        history.replaceState(history.state, "", hrefFor(page || currentPage, anchor, previous));
        openDetail(previous, false, true);
      }
      return;
    }
    if (target.closest("[data-toggle-outline]")) {
      const open = !shell.classList.contains("-outline-open");
      shell.classList.toggle("-outline-open", open);
      outlineToggle.setAttribute("aria-expanded", String(open));
      if (open) searchInput.focus();
    }
  });
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !drawer.hidden) {
      closeDrawer(true);
    } else if (event.key === "Escape" && shell.classList.contains("-outline-open")) {
      shell.classList.remove("-outline-open");
      outlineToggle.setAttribute("aria-expanded", "false");
      outlineToggle.focus();
    }
  });
  let dexTimer = 0;
  drawerBody.addEventListener("input", (event) => {
    const input = (event.target as HTMLElement).closest<HTMLInputElement>(".msv-dex__field input");
    if (!input) return;
    dex.query = input.value;
    window.clearTimeout(dexTimer);
    dexTimer = window.setTimeout(refreshDexResults, 100);
  });
  document.addEventListener("keydown", (event) => {
    // Not while typing, wherever that is (inside a shadow root, event.target is only its host), nor while the page
    // around the sheet has it hidden.
    const target = event.composedPath()[0];
    const typing = target instanceof Element && target.closest("input, textarea, select, [contenteditable]");
    if (!shell.offsetParent && !shell.getClientRects().length) return;
    if (event.key !== "/" || typing || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    const current = drawerStack[drawerStack.length - 1];
    if (current?.kind === "dex") drawerBody.querySelector<HTMLInputElement>(".msv-dex__field input")?.focus();
    else openDetail({ kind: "dex", id: dex.category }, true);
  }, { signal });
  let searchTimer = 0;
  searchInput.addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(renderNav, 120);
  });
  window.addEventListener("popstate", () => {
    const { detail } = parseHash();
    if (pushedDetails > 0) pushedDetails -= 1;
    // Stepping back to the detail before this one: the panel steps back with it.
    if (detail && sameDetail(drawerStack[drawerStack.length - 2], detail)) drawerStack.pop();
    route();
  }, { signal });
  window.addEventListener("hashchange", route, { signal });

  route();
  hydrateAssets(dexTab);
  hydrateAssets(settingsTab);
  if (editTab) hydrateAssets(editTab);

  const pageForLine = (line: number) => sheet.pages.find((page) => line >= page.src.start && line < page.src.end);

  return {
    update(next, options = {}) {
      const previousIndex = pageIndex.get(currentPage) ?? 0;
      bundle = next;
      sheet = next.sheet;
      readTypes(bundle);
      pageIndex = new Map(sheet.pages.map((page, index) => [page.id, index]));
      highlights = highlightIndex(bundle.highlights);
      search = buildSearchIndex(bundle);
      places = sheetPlaces();
      dexIndex = undefined;
      wildIndex = undefined;
      abilityByName = undefined;
      preEvolutionIndex = undefined;
      // The page being edited can be renamed (its ID follows its title): follow it by the edited line.
      const byLine = options.line !== undefined ? pageForLine(options.line)?.id : undefined;
      const target = (options.page && pageIndex.has(options.page) ? options.page : undefined)
        ?? (pageIndex.has(currentPage) ? currentPage : undefined)
        ?? byLine
        ?? sheet.pages[Math.min(previousIndex, sheet.pages.length - 1)]?.id
        ?? "";
      if (target !== currentPage) {
        currentPage = target;
        currentAnchor = undefined;
        const { detail } = parseHash();
        history.replaceState(history.state, "", hrefFor(target, undefined, detail));
        renderPage(target);
      } else {
        renderPage(target, true);
      }
      renderNav();
      const current = drawerStack[drawerStack.length - 1];
      if (options.redrawDetail && !drawer.hidden && current && current.kind !== "dex" && current.kind !== "settings" && current.kind !== "edit") {
        const scroll = drawerBody.scrollTop;
        drawerBody.innerHTML = renderDetail(current);
        drawerBody.scrollTop = scroll;
        hydrateAssets(drawerBody);
      }
    },
    bundle: () => bundle,
    currentPage: () => sheet.pages[pageIndex.get(currentPage) ?? -1],
    goToPage(pageId, anchor, replace = false) {
      const href = hrefFor(pageId, anchor, shownDetail?.kind === "edit" ? undefined : parseHash().detail);
      if (!replace) {
        window.location.hash = href;
        return;
      }
      history.replaceState(history.state, "", href);
      route();
    },
    openPanel(id) {
      openDetail({ kind: "edit", id }, false, true);
    },
    refreshPanel() {
      if (shownDetail?.kind === "edit" && !drawer.hidden) openDetail(shownDetail, false, true);
    },
    closePanel() {
      if (shownDetail?.kind === "edit") closeDrawer(true);
    },
    panelId: () => (shownDetail?.kind === "edit" && !drawer.hidden ? shownDetail.id : undefined),
    refreshNav() {
      lastNavHtml = "";
      renderNav();
    },
    hydrate: hydrateAssets,
    redrawBlock(start) {
      const page = sheet.pages[pageIndex.get(currentPage) ?? -1];
      const article = pageHost.querySelector<HTMLElement>(":scope > .msv-page");
      if (!page || !article || rendered?.pageId !== page.id) return false;
      const elements = [...article.querySelectorAll<HTMLElement>(":scope > [data-block]")];
      let found = false;
      page.blocks.forEach((block, index) => {
        const element = elements[index];
        if (block.src.start !== start || !element) return;
        const html = renderBlock(block, page).trim();
        rendered!.blocks[index] = html;
        const fresh = elementFrom(markBlock(html, index)) as HTMLElement;
        element.replaceWith(fresh);
        hydrateAssets(fresh);
        found = true;
      });
      return found;
    },
    elements: { shell, main, bar, pageHost, nav, drawerBody, editTab },
  };
}

// ---------- Helpers ----------

/**
 * What a wild table's tabs show: a row of folders for its methods, and a row of toggles for each kind of condition
 * its groups have (Gen 5's seasons). Each condition is as chosen, else its first choice; the methods are those there
 * are under the chosen conditions, and the method is the one chosen if it's there, else the first.
 */
export function wildChoice(table: BundleEncounterTable, state: WildChoice | undefined) {
  const kinds = new Map<string, string[]>();
  for (const group of table.groups) {
    for (const condition of group.conditions) {
      const labels = kinds.get(condition.kind) ?? [];
      if (!labels.includes(condition.label)) labels.push(condition.label);
      kinds.set(condition.kind, labels);
    }
  }
  const conditions: Record<string, string> = {};
  for (const [kind, labels] of kinds) {
    const wanted = state?.conditions[kind];
    conditions[kind] = wanted !== undefined && labels.includes(wanted) ? wanted : labels[0]!;
  }
  // A group that doesn't name a kind of condition holds under all of them (HGSS surfing is the same day and night).
  const groups = table.groups.filter((group) => group.conditions.every((condition) => conditions[condition.kind] === condition.label));
  const methods = groups.filter((group, index) => groups.findIndex((other) => other.enc_type === group.enc_type) === index);
  const method = methods.find((group) => group.enc_type === state?.method) ?? methods[0];
  return { kinds, conditions, methods, method, slots: method ? groups.filter((group) => group.enc_type === method.enc_type).flatMap((group) => group.slots) : [] };
}


function asset(key: string, alt: string, className: string): string {
  return `<span class="msv-asset ${className}"><img data-asset="${esc(key)}" alt="${esc(alt)}" decoding="async"></span>`;
}

/** The start menu's red NEW!, or CHANGED! lettered the same way (hackMarks.ts), for what a hack added or changed. */
function hackMark(mark: HackMark): string {
  const label = mark === "new" ? "New in this hack" : "Changed in this hack";
  return `<span class="msv-mark -${mark}" title="${label}"><img data-asset="${assetKeys.mark(mark)}" alt="${label}" decoding="async"><span class="msv-mark__text" aria-hidden="true">${mark === "new" ? "New!" : "Changed!"}</span></span>`;
}

/** The menus' move category icon (Physical, Special, Status), with the word until it loads. */
function categoryChip(category: string): string {
  const index = CATEGORY_ICONS.indexOf(category.toLowerCase());
  if (index < 0) return category ? `<span class="msv-tag">${esc(category)}</span>` : "";
  return `<span class="msv-category" title="${esc(category)}"><img data-asset="${assetKeys.category(index)}" alt="${esc(category)}" decoding="async"><span class="msv-category__text" aria-hidden="true">${esc(category)}</span></span>`;
}

/** The game's move data order, which the icons follow (gen5UiImages.ts categoryIconImage). */
const CATEGORY_ICONS = ["status", "physical", "special"];

/** The move frame images for a type (moveFrames.ts sets them on the viewer once drawn). */
function moveFrameStyle(type: string): string {
  return `--msv-move-l:var(--msv-move-${type}-l);--msv-move-m:var(--msv-move-${type}-m);--msv-move-r:var(--msv-move-${type}-r)`;
}

/**
 * A type's colour, from the stylesheet's --msv-type-<name>. A hack's type the stylesheet doesn't know takes the bundle's
 * colour for it, else grey.
 */
function typeStyle(type: string): string {
  const name = normalizeName(type);
  return `--type:var(--msv-type-${name || "none"}, ${esc(typeColors.get(name) ?? "#a0a0a0")})`;
}

/** Types as the game draws them: its own type icons from the ROM, with a coloured plate as the fallback. */
function typeChips(types: string[]): string {
  return `<span class="msv-types">${types.filter(Boolean).map((type) => {
    const key = type.toLowerCase();
    const index = typeIndexByName.get(normalizeName(type));
    const icon = index !== undefined ? `<img data-asset="${esc(assetKeys.type(index))}" alt="${esc(type)}" decoding="async">` : "";
    return `<span class="msv-type${LIGHT_INK_TYPES.has(key) ? " -light-ink" : ""}" style="${typeStyle(type)}" title="${esc(type)}">${icon}<span class="msv-type__text"${icon ? ' aria-hidden="true"' : ""}>${esc(type)}</span></span>`;
  }).join("")}</span>`;
}

/** The diagonal hatching at the end of Gen 5 title bars. */
function hatch(): string {
  return `<svg class="msv-hatch" viewBox="0 0 40 16" aria-hidden="true" focusable="false"><path d="M0 16 6 0h4L4 16ZM10 16 16 0h4l-6 16ZM20 16 26 0h4l-6 16ZM30 16 36 0h4l-6 16Z"/></svg>`;
}

/** The battle screen's team row: a Poké Ball for each party member, an empty ring for each free slot. */
function pokeballs(count: number): string {
  const balls = Array.from({ length: Math.max(6, count) }, (_, index) => index < count
    ? `<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><circle cx="6" cy="6" r="5.25" fill="#f0f0f8" stroke="#181818" stroke-width="1.5"/><path d="M.75 6a5.25 5.25 0 0 1 10.5 0Z" fill="#f82018"/><path d="M.75 6h10.5" stroke="#181818" stroke-width="1.5"/><circle cx="6" cy="6" r="1.75" fill="#f0f0f8" stroke="#181818" stroke-width="1.25"/></svg>`
    : `<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><circle cx="6" cy="6" r="4.5" fill="none" stroke="#606060" stroke-width="1.5"/></svg>`).join("");
  return `<span class="msv-balls" role="img" aria-label="${count} Pokémon">${balls}</span>`;
}

/** Retail names are stored in capitals ("STURDY"); show them the way the hack's own names read. */
function displayName(name: string): string {
  return titleCase(name);
}

type BaseStats = { hp: number; atk: number; def: number; spa: number; spd: number; spe: number };

/** Base stats as bars, each with how far it moved from vanilla White 2 when that is known. */
function statBars(stats: BaseStats, was?: BaseStats): string {
  const keys: Array<[string, keyof BaseStats]> = [["HP", "hp"], ["Attack", "atk"], ["Defense", "def"], ["Sp. Atk", "spa"], ["Sp. Def", "spd"], ["Speed", "spe"]];
  const sum = (values: BaseStats) => keys.reduce((total, [, key]) => total + values[key], 0);
  const changed = was && keys.some(([, key]) => stats[key] !== was[key]);
  const change = (now: number, before: number) => (changed ? delta(now, before, String) || `<span class="msv-delta"></span>` : "");
  return `<dl class="msv-stats${changed ? " -deltas" : ""}">${keys.map(([label, key]) => `<div><dt>${label}</dt><dd><span class="msv-stats__value">${stats[key]}</span><span class="msv-stats__bar" aria-hidden="true"><span class="msv-stats__fill" style="--stat:${stats[key]}"></span></span>${changed ? change(stats[key], was[key]) : ""}</dd></div>`).join("")}<div class="-total"><dt>Total</dt><dd><span class="msv-stats__value">${sum(stats)}</span>${changed ? `<span class="msv-stats__spacer"></span>${change(sum(stats), sum(was))}` : ""}</dd></div></dl>`;
}

/**
 * How a number moved from vanilla White 2: "+15" or "−10", with the vanilla value in its tooltip; nothing when it
 * didn't. `format` writes the vanilla value.
 */
function delta(now: number, before: number, format: (value: number) => string): string {
  if (now === before) return "";
  const difference = now - before;
  return `<span class="msv-delta ${difference > 0 ? "-up" : "-down"}" title="White 2: ${esc(format(before))}">${difference > 0 ? "+" : "−"}${Math.abs(difference)}</span>`;
}

/** The move's added effects as label and value rows, the ones it has. */
function moveEffectRows(move: BundleMove): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  const range = (span: { min: number; max: number }) => (span.min === span.max ? String(span.max) : `${span.min}–${span.max}`);
  if (move.effect) rows.push(["Effect", move.effect]);
  if (move.secondary) rows.push(["Added effect", move.effectChance ? `${move.secondary}, ${move.effectChance}%` : move.secondary]);
  for (const change of move.statChanges) {
    rows.push(["Stat change", `${change.stat} ${change.stages > 0 ? "+" : "−"}${Math.abs(change.stages)}${change.chance < 100 ? `, ${change.chance}%` : ""}`]);
  }
  if (move.statusTurns) rows.push(["Lasts", `${range(move.statusTurns)} turns`]);
  if (move.flinch) rows.push(["Flinch", `${move.flinch}%`]);
  if (move.critStage) rows.push(["Critical-hit ratio", `+${move.critStage}`]);
  if (move.hits) rows.push(["Hits", `${range(move.hits)} times`]);
  if (move.recoil) rows.push(["Recoil", `${move.recoil}% of damage dealt`]);
  if (move.drain) rows.push(["Drains", `${move.drain}% of damage dealt`]);
  if (move.healing) rows.push(["Heals", `${move.healing}% of max HP`]);
  if (move.target) rows.push(["Target", move.target]);
  return rows;
}

function inline(parts: MsInline[]): string {
  return parts.map((part) => part.type === "link" ? `<a href="${esc(safeUrl(part.href))}" target="_blank" rel="noopener noreferrer">${esc(part.text)}</a>` : esc(part.text)).join("");
}

function safeUrl(href: string): string {
  return /^(https?:|mailto:|#)/iu.test(href) ? href : "#";
}

function sentenceCase(text: string): string {
  return text === text.toUpperCase() ? text.charAt(0) + text.slice(1).toLowerCase() : text;
}

function uniqueNames(names: string[]): string[] {
  return names.filter((name, index) => names.indexOf(name) === index);
}

/** One row per species: chances add up, levels span every slot. */
function aggregateSlots(slots: MsEncounterSlot[]) {
  const rows = new Map<number, { personalId: number; species: number; form: number; name: string; minLevel: number; maxLevel: number; chance: number }>();
  for (const slot of slots) {
    const row = rows.get(slot.personalId);
    if (row) {
      row.chance += slot.chance;
      row.minLevel = Math.min(row.minLevel, slot.minLevel);
      row.maxLevel = Math.max(row.maxLevel, slot.maxLevel);
    } else {
      rows.set(slot.personalId, { ...slot });
    }
  }
  return [...rows.values()].sort((a, b) => b.chance - a.chance);
}

type HighlightKind = "changed" | "minor" | "new";

function highlightIndex(highlights: MsHighlights): Map<string, HighlightKind> {
  const index = new Map<string, HighlightKind>();
  for (const kind of ["minor", "changed", "new"] as const) {
    for (const name of Object.keys(highlights[kind] ?? {})) index.set(normalizeName(name), kind);
  }
  return index;
}

function highlightOf(index: Map<string, HighlightKind>, name: string): HighlightKind | undefined {
  return index.get(normalizeName(name));
}

function markClass(index: Map<string, HighlightKind>, name: string): string {
  const kind = highlightOf(index, name);
  return kind ? ` -${kind}` : "";
}

type SearchEntry = { label: string; where: string; page: string; anchor?: string; terms: string };

function buildSearchIndex(bundle: MastersheetBundle): SearchEntry[] {
  const entries: SearchEntry[] = [];
  const { pages, splits } = bundle.sheet;
  for (const page of pages) {
    const split = splits.find((candidate) => candidate.id === page.splitId);
    const kind = page.kind === "intro" ? (split ? "Split" : "Introduction") : split?.title ?? "Area";
    entries.push({ label: page.title, where: kind, page: page.id, terms: normalizeName(page.title) });
    for (const block of page.blocks) {
      if (block.kind === "trainer") {
        const trainer = bundle.trainers[block.trainerId];
        if (!trainer) continue;
        entries.push({
          label: `${trainer.className} ${trainer.name}`,
          where: page.title,
          page: page.id,
          anchor: `t-${trainer.id}`,
          terms: normalizeName(`${trainer.className} ${trainer.name} ${trainer.party.map((mon) => mon.name).join(" ")}`),
        });
      }
      if (block.kind === "encounter") {
        const table = bundle.encounters[block.tableId];
        const names = uniqueNames((table?.groups ?? []).flatMap((group) => group.slots.map((slot) => slot.name)));

        for (const name of names) entries.push({ label: `Wild ${name}`, where: page.title, page: page.id, anchor: `e-${block.tableId}`, terms: normalizeName(name) });
      }
      if (block.kind === "items" || block.kind === "gifts") {
        for (const entry of block.entries) entries.push({ label: entry.name, where: page.title, page: page.id, terms: normalizeName(entry.name) });
      }
      if (block.kind === "heading") entries.push({ label: block.text, where: page.title, page: page.id, anchor: block.id, terms: normalizeName(block.text) });
    }
  }
  return entries;
}

function searchSheet(index: SearchEntry[], query: string): SearchEntry[] {
  const needle = normalizeName(query);
  if (!needle) return [];
  const starts = index.filter((entry) => entry.terms.startsWith(needle));
  const contains = index.filter((entry) => !entry.terms.startsWith(needle) && entry.terms.includes(needle));
  return [...starts, ...contains].slice(0, 60);
}

function esc(value: string): string {
  return value.replace(/[&<>"']/gu, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
