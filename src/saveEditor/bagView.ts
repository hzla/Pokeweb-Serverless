/**
 * The Bag: one tab per pocket (and Free Space in Black 2 / White 2), the pocket's items as the game's list rows, and the
 * selected item on a "top screen" with its description. Pockets come from the ROM's item data. Every change rewrites the
 * Bag through writeBag, which keeps the save's own encoding (retail pockets or the Item Expansion pool) and refuses
 * anything that encoding can't hold. Registering a key item to the Y button edits the shortcut list too.
 */
import { BLOCKS } from "../pokeweb/save/document";
import { bagProblems, isFree, maxCount, POCKET_NAMES, POCKET_SLOTS, POOL_SLOTS, readBag, setFree, writeBag, type BagModel } from "../pokeweb/save/bag";
import { itemsForShortcut, readYButton, shortcutForItem, writeYButton, Y_LAYOUTS } from "../pokeweb/save/cgear";
import type { SaveEditorApp, SectionView } from "./app";
import { itemIcon } from "./images";
import { check, clampInt, h, img, num, options } from "./ui";

const FREE_TAB = 5;
type State = { pocket: number; sel?: number; q: string; bulk: number; add?: number; addCount: number; drag?: number };

function state(app: SaveEditorApp): State {
  return (app.state.bag ??= { pocket: 0, q: "", bulk: 99, addCount: 1 }) as State;
}

const pocketOf = (app: SaveEditorApp) => (item: number): number | undefined => app.rom!.itemPocket(item);
const model = (app: SaveEditorApp): BagModel => readBag(app.doc!, pocketOf(app));
const yBlock = (app: SaveEditorApp): number => Y_LAYOUTS[app.doc!.family].block;
const fixedCount = (pocket: number): boolean => pocket === 2 || pocket === 4;

/** Rewrites the Bag (and the Y list, when `y` changes it) as one edit. */
function bagEdit(app: SaveEditorApp, label: string, fn: (bag: BagModel, y: number[]) => void | string): boolean {
  const doc = app.doc!;
  return app.edit(label, [BLOCKS.bag, yBlock(app)], () => {
    const bag = model(app);
    const y = readYButton(doc);
    const before = y.join(",");
    const note = fn(bag, y);
    writeBag(doc, bag, pocketOf(app));
    if (y.join(",") !== before) writeYButton(doc, y);
    return note;
  });
}

function capacity(app: SaveEditorApp, bag: BagModel, pocket: number): string {
  const used = bag.pockets[pocket].length;
  return bag.kind === "retail" ? `<strong>${used}</strong> of ${POCKET_SLOTS[pocket]} slots` : "";
}

function rowHtml(app: SaveEditorApp, bag: BagModel, pocket: number, index: number, item: number, count: number, registered: Set<number>, warnings: Map<number, string>): string {
  const s = state(app);
  const rom = app.rom!;
  const free = isFree(bag, item);
  const shortcut = shortcutForItem(item, app.doc!.family);
  const home = rom.itemPocket(item) ?? pocket;
  const cls = ["se-row", s.sel === item ? "is-sel" : "", free ? "is-free" : ""].filter(Boolean).join(" ");
  const name = rom.itemName(item);
  const fixed = fixedCount(home) && count === 1;
  const sub = home === 2 ? h(machineMove(app, item)) : "";
  const warn = warnings.get(item);
  return `<li class="${cls}" data-drag="row" data-row="${index}" draggable="${pocket !== FREE_TAB}" data-act="bag-sel" data-arg="${item}">
    <span class="se-grip" aria-hidden="true">${pocket === FREE_TAB ? "" : "⋮⋮"}</span>
    ${img(itemIcon(rom, item), "", "se-item")}
    <span class="se-row-main"><button type="button" class="se-row-name" data-act="bag-sel" data-arg="${item}" aria-label="${h(name)}, ${count}">${h(name)}</button>${sub ? `<span class="se-row-sub">${sub}</span>` : ""}${warn ? `<span class="se-row-warn">${h(warn)}</span>` : ""}</span>
    <span class="se-row-count">${fixed ? `<span class="se-row-fixed">×1</span>` : `<span aria-hidden="true">×</span>${num("bag-count", count, 0, maxCount(home), `${name} count`, "", String(item))}`}</span>
    <span class="se-cell-c">${bag.free ? `<input type="checkbox" data-act="bag-free" data-arg="${item}"${free ? " checked" : ""} aria-label="${h(name)} in Free Space">` : ""}</span>
    <span class="se-cell-c">${shortcut !== undefined ? `<button type="button" class="se-ybtn" data-act="bag-y" data-arg="${item}" aria-pressed="${registered.has(shortcut)}" aria-label="Register ${h(name)} to the Y button">Y</button>` : ""}</span>
  </li>`;
}

function machineMove(app: SaveEditorApp, item: number): string {
  const tm = item >= 328 && item <= 419 ? `TM${String(item - 327).padStart(2, "0")}` : item >= 420 && item <= 425 ? `HM0${item - 419}` : item >= 618 && item <= 620 ? `TM${93 + item - 618}` : "";
  return tm;
}

function render(app: SaveEditorApp): string {
  const s = state(app);
  const rom = app.rom!;
  const doc = app.doc!;
  const bag = model(app);
  const hasFree = Boolean(bag.free);
  if (s.pocket === FREE_TAB && !hasFree) s.pocket = 0;
  const y = readYButton(doc);
  const registered = new Set(y);
  const problems = bagProblems(bag, pocketOf(app), (item) => rom.knownItem(item));
  const warnings = new Map<number, string>();
  for (const p of problems) if (p.item !== undefined && !warnings.has(p.item)) warnings.set(p.item, p.message);
  const freeItems = hasFree ? bag.pockets.flatMap((list, pocket) => list.filter((e) => isFree(bag, e.item)).map((e) => ({ ...e, pocket }))) : [];
  const tabList: Array<[string, string]> = POCKET_NAMES.map((name, i): [string, string] => [String(i), name]);
  if (hasFree) tabList.push([String(FREE_TAB), "Free Space"]);
  const tabsHtml = `<div class="ftabs" role="tablist" aria-label="Bag pockets">${tabList.map(([id, label]) => {
    const n = Number(id) === FREE_TAB ? freeItems.length : bag.pockets[Number(id)].length;
    return `<button type="button" class="ftab" role="tab" data-act="bag-pocket" data-arg="${id}" aria-selected="${Number(id) === s.pocket}">${h(label)} <span class="ftab-n">${n}</span></button>`;
  }).join("")}</div>`;

  const pocket = s.pocket;
  const entries = pocket === FREE_TAB ? freeItems : bag.pockets[pocket].map((e) => ({ ...e, pocket }));
  const q = s.q.trim().toLowerCase();
  const shown = entries.map((e, index) => ({ ...e, index })).filter((e) => !q || rom.itemName(e.item).toLowerCase().includes(q) || String(e.item) === q);
  const rows = shown.map((e) => rowHtml(app, bag, pocket, e.index, e.item, e.count, registered, warnings)).join("");
  const blockers = problems.filter((p) => p.blocking && (p.pocket === pocket || p.item === undefined));
  const isFreeTab = pocket === FREE_TAB;
  const owned = new Set(bag.pockets.flat().map((e) => e.item));
  const addable: Array<[number, string]> = [];
  if (!isFreeTab) for (let id = 1; id < rom.itemCount; id++) if (!owned.has(id) && rom.itemPocket(id) === pocket && rom.knownItem(id)) addable.push([id, `${rom.itemName(id)} (${id})`]);
  addable.sort((a, b) => a[1].localeCompare(b[1]));
  if (s.add === undefined || !addable.some(([id]) => id === s.add)) s.add = addable[0]?.[0];
  const full = bag.kind === "retail" ? !isFreeTab && bag.pockets[pocket].length >= POCKET_SLOTS[pocket] : bag.pockets.reduce((n, l) => n + l.length, 0) >= POOL_SLOTS;
  const sel = s.sel !== undefined && owned.has(s.sel) ? s.sel : entries[0]?.item;
  s.sel = sel;

  const tools = isFreeTab ? "" : `<div class="se-tools">
      <input class="se-grow" type="search" data-act="bag-q" value="${h(s.q)}" placeholder="Find an item" aria-label="Find an item in this pocket">
      <label><span class="se-hint">Sort</span><select data-act="bag-sort" aria-label="Sort this pocket">${options([["", "Choose…"], ["name", "By name, A to Z"], ["count", "By count, most first"], ["index", "By item number"], ["reverse", "Reverse the order"]], "")}</select></label>
      <span class="se-tools-sep" aria-hidden="true"></span>
      ${fixedCount(pocket) ? "" : `<label><span class="se-hint">Count</span>${num("bag-bulk", s.bulk, 1, 999, "Count for Give every item and Set every count", ' style="width:72px"')}</label>`}
      <button type="button" class="btn -add" data-act="bag-give-all">Give every item</button>
      ${fixedCount(pocket) ? "" : `<button type="button" class="btn" data-act="bag-set-all"${entries.length ? "" : " disabled"}>Set every count</button>`}
      <button type="button" class="btn -remove" data-act="bag-clear"${entries.length ? "" : " disabled"}>Empty this pocket</button>
    </div>`;
  const list = `<div class="se-list-col">
      <div class="se-cols" aria-hidden="true"><span></span><span></span><span>Item</span><span>Count</span><span>${hasFree ? "Free Space" : ""}</span><span>Y</span></div>
      ${rows ? `<ul class="se-rows" data-keep-scroll="bag-rows" aria-label="${h(tabList.find(([id]) => Number(id) === pocket)?.[1] ?? "")}">${rows}</ul>`
        : `<p class="se-emptylist">${isFreeTab ? "No items are in Free Space. Tick Free Space on an item to put it there." : q ? "No item in this pocket matches. Clear the search." : "This pocket is empty. Add an item below."}</p>`}
      ${isFreeTab || !addable.length ? "" : `<div class="se-add">
        <select data-act="bag-add-id" aria-label="Item to add">${options(addable, s.add ?? "")}</select>
        ${fixedCount(pocket) ? "" : num("bag-add-count", s.addCount, 1, 999, "How many to add")}
        <button type="button" class="btn -add -primary" data-act="bag-add"${full ? " disabled" : ""}>Add to the Bag</button>
        ${full ? `<span class="se-hint">${bag.kind === "retail" ? "This pocket is full." : "The Bag is full."}</span>` : ""}
      </div>`}
    </div>`;

  const detail = sel !== undefined ? detailHtml(app, bag, sel, registered, entries.findIndex((e) => e.item === sel), entries.length, isFreeTab) : "";
  const yHtml = yPanel(app, y);
  return `<div class="se-bag">
    ${tabsHtml}
    <section class="fpanel se-pocket" role="tabpanel">
      <div class="se-pocket-head"><h2>${isFreeTab ? "Free Space" : POCKET_NAMES[pocket]}</h2><p>${isFreeTab ? "Items marked for the Free Space pocket. They stay in their own pocket too." : capacity(app, bag, pocket)}</p></div>
      ${blockers.map((p) => `<p class="se-banner -error">${h(p.message)}</p>`).join("")}
      ${tools}
      <div class="se-bag-body">${list}<aside class="se-detail-col" aria-label="Selected item">${detail}${yHtml}</aside></div>
    </section>
  </div>`;
}

function detailHtml(app: SaveEditorApp, bag: BagModel, item: number, registered: Set<number>, index: number, total: number, freeTab: boolean): string {
  const rom = app.rom!;
  const entry = bag.pockets.flat().find((e) => e.item === item)!;
  const home = rom.itemPocket(item) ?? 0;
  const price = rom.itemPrice(item);
  const shortcut = shortcutForItem(item, app.doc!.family);
  const desc = rom.itemDescription(item);
  return `<div class="se-topscreen">
    <div class="se-ts-art"><div class="se-ts-icon">${img(itemIcon(rom, item), rom.itemName(item), "se-item -big")}</div><div><h3>${h(rom.itemName(item))}</h3><p>${h(machineMove(app, item) || POCKET_NAMES[home])}</p></div></div>
    <p class="se-ts-text">${h(desc || "The ROM has no description for this item.")}</p>
    <dl class="se-ts-facts"><dt>Pocket</dt><dd>${POCKET_NAMES[home]}</dd><dt>Item number</dt><dd>${item}</dd><dt>Price</dt><dd>${price ? `${price.toLocaleString("en-US")} Pokédollars` : "Can't be bought"}</dd><dt>Sells for</dt><dd>${price ? `${Math.floor(price / 2).toLocaleString("en-US")} Pokédollars` : "Can't be sold"}</dd></dl>
    <div class="se-ts-edit">
      <label class="se-lab" for="se-bag-count">Count</label><div class="v">${fixedCount(home) && entry.count === 1 ? `<span>1</span><span class="se-hint">${home === 2 ? "TMs and HMs can't be used up" : "Key Items come one at a time"}</span>` : num("bag-count", entry.count, 0, maxCount(home), "Count", ' id="se-bag-count"', String(item))}</div>
      ${bag.free ? `<span class="se-lab">Free Space</span><div class="v">${check("bag-free", isFree(bag, item), "Show it in the Free Space pocket", "", String(item))}</div>` : ""}
      ${shortcut !== undefined ? `<span class="se-lab">Y button</span><div class="v">${check("bag-y", registered.has(shortcut), "Registered to the Y button", "", String(item))}</div>` : ""}
    </div>
    <div class="se-ts-actions">
      ${freeTab ? "" : `<button type="button" class="btn -sq" data-act="bag-move" data-arg="top" aria-label="Move to the top"${index <= 0 ? " disabled" : ""}>⤒</button>
      <button type="button" class="btn -sq" data-act="bag-move" data-arg="up" aria-label="Move up"${index <= 0 ? " disabled" : ""}>▲</button>
      <button type="button" class="btn -sq" data-act="bag-move" data-arg="down" aria-label="Move down"${index >= total - 1 ? " disabled" : ""}>▼</button>
      <button type="button" class="btn -sq" data-act="bag-move" data-arg="bottom" aria-label="Move to the bottom"${index >= total - 1 ? " disabled" : ""}>⤓</button>`}
      <button type="button" class="btn -remove" data-act="bag-remove" data-arg="${item}" style="margin-left:auto">Remove from the Bag</button>
    </div>
  </div>`;
}

function yPanel(app: SaveEditorApp, y: number[]): string {
  const rom = app.rom!;
  const family = app.doc!.family;
  const layout = Y_LAYOUTS[family];
  const count = rom.shortcutCount || (family === "BW2" ? 34 : 25);
  const menuCodes: Array<[number, string]> = [];
  for (let code = 0; code < count; code++) if (!y.includes(code) && !itemsForShortcut(code, family).length) menuCodes.push([code, rom.shortcutName(code)]);
  const chips = y.map((code, i) => {
    const item = itemsForShortcut(code, family)[0];
    return `<li class="se-ychip"><span class="se-ychip-n">${i + 1}</span>${item ? img(itemIcon(rom, item), "", "se-item") : "<span></span>"}<span>${h(rom.shortcutName(code))}</span>
      <span class="se-ychip-act"><button type="button" class="btn -sq" data-act="y-move" data-arg="${i}:-1" aria-label="Move ${h(rom.shortcutName(code))} up"${i === 0 ? " disabled" : ""}>▲</button><button type="button" class="btn -sq" data-act="y-move" data-arg="${i}:1" aria-label="Move ${h(rom.shortcutName(code))} down"${i === y.length - 1 ? " disabled" : ""}>▼</button><button type="button" class="btn -sq -remove" data-act="y-remove" data-arg="${i}" aria-label="Remove ${h(rom.shortcutName(code))}">✕</button></span></li>`;
  }).join("");
  return `<div class="se-yreg">
    <h3 class="bar">Y button, in menu order</h3>
    ${y.length ? `<ol class="se-ychips">${chips}</ol>` : `<p class="se-hint">Nothing is registered. The Y button opens nothing until something is.</p>`}
    ${menuCodes.length && y.length < layout.length ? `<div class="se-add"><select data-act="y-add-code" aria-label="Menu shortcut to register">${options(menuCodes, menuCodes[0][0])}</select><button type="button" class="btn -add" data-act="y-add">Register</button></div>` : ""}
  </div>`;
}

function moveWithin<T>(list: T[], from: number, to: number): void {
  const [entry] = list.splice(from, 1);
  list.splice(Math.max(0, Math.min(list.length, to)), 0, entry);
}

function findEntry(bag: BagModel, item: number): { pocket: number; index: number } | undefined {
  for (let pocket = 0; pocket < 5; pocket++) {
    const index = bag.pockets[pocket].findIndex((e) => e.item === item);
    if (index >= 0) return { pocket, index };
  }
  return undefined;
}

function toggleY(app: SaveEditorApp, item: number): void {
  const code = shortcutForItem(item, app.doc!.family);
  if (code === undefined) return;
  bagEdit(app, `Y button: ${app.rom!.itemName(item)}`, (_bag, y) => {
    const at = y.indexOf(code);
    if (at >= 0) { y.splice(at, 1); return `${app.rom!.itemName(item)} is no longer on the Y button.`; }
    if (y.length >= Y_LAYOUTS[app.doc!.family].length) throw new Error("The Y button list is full.");
    y.push(code);
    return `Registered ${app.rom!.itemName(item)} to the Y button.`;
  });
}

function handle(app: SaveEditorApp, action: string, el: HTMLElement): void {
  const s = state(app);
  const rom = app.rom!;
  const value = (el as HTMLInputElement).value;
  const checked = (el as HTMLInputElement).checked;
  const arg = el.dataset.arg ?? "";
  const family = app.doc!.family;
  switch (action) {
    case "bag-pocket": s.pocket = Number(arg); s.sel = undefined; s.q = ""; app.render(); return;
    case "bag-sel": s.sel = Number(arg); app.render(); return;
    case "bag-q": s.q = value; app.render(); return;
    case "bag-bulk": s.bulk = clampInt(value, 1, 999); return;
    case "bag-add-id": s.add = Number(value); return;
    case "bag-add-count": s.addCount = clampInt(value, 1, 999); return;
    case "bag-count": {
      const item = Number(arg);
      const count = clampInt(value, 0, maxCount(rom.itemPocket(item) ?? 0));
      bagEdit(app, `${rom.itemName(item)}: count ${count}`, (bag) => {
        const at = findEntry(bag, item);
        if (!at) return;
        if (count === 0) { bag.pockets[at.pocket].splice(at.index, 1); setFree(bag, item, false); return `Removed ${rom.itemName(item)}.`; }
        bag.pockets[at.pocket][at.index].count = count;
      });
      return;
    }
    case "bag-free": {
      const item = Number(arg);
      bagEdit(app, `${rom.itemName(item)}: Free Space`, (bag) => { setFree(bag, item, checked); });
      return;
    }
    case "bag-y": toggleY(app, Number(arg)); return;
    case "bag-remove": {
      const item = Number(arg);
      bagEdit(app, `Removed ${rom.itemName(item)}`, (bag, y) => {
        const at = findEntry(bag, item);
        if (at) bag.pockets[at.pocket].splice(at.index, 1);
        setFree(bag, item, false);
        const code = shortcutForItem(item, family);
        if (code !== undefined && y.includes(code) && !itemsForShortcut(code, family).some((other) => other !== item && findEntry(bag, other))) y.splice(y.indexOf(code), 1);
      });
      s.sel = undefined;
      app.render();
      return;
    }
    case "bag-move": {
      if (s.sel === undefined) return;
      const item = s.sel;
      bagEdit(app, `Moved ${rom.itemName(item)}`, (bag) => {
        const at = findEntry(bag, item);
        if (!at) return;
        const list = bag.pockets[at.pocket];
        const to = arg === "top" ? 0 : arg === "bottom" ? list.length - 1 : at.index + (arg === "up" ? -1 : 1);
        moveWithin(list, at.index, to);
      });
      return;
    }
    case "bag-sort": {
      if (!value || s.pocket === FREE_TAB) return;
      const pocket = s.pocket;
      bagEdit(app, `Sorted ${POCKET_NAMES[pocket]}`, (bag) => {
        const list = bag.pockets[pocket];
        if (value === "name") list.sort((a, b) => rom.itemName(a.item).localeCompare(rom.itemName(b.item)));
        else if (value === "count") list.sort((a, b) => b.count - a.count);
        else if (value === "index") list.sort((a, b) => a.item - b.item);
        else list.reverse();
      });
      return;
    }
    case "bag-add": {
      const item = s.add;
      if (item === undefined) return;
      const pocket = rom.itemPocket(item) ?? s.pocket;
      const count = fixedCount(pocket) ? 1 : s.addCount;
      bagEdit(app, `Added ${count} × ${rom.itemName(item)}`, (bag) => {
        if (findEntry(bag, item)) throw new Error(`${rom.itemName(item)} is already in the Bag.`);
        bag.pockets[pocket].push({ item, count });
      });
      s.sel = item;
      app.render();
      return;
    }
    case "bag-give-all": {
      const pocket = s.pocket;
      const count = fixedCount(pocket) ? 1 : s.bulk;
      bagEdit(app, `Gave every ${POCKET_NAMES[pocket]} item`, (bag) => {
        const owned = new Set(bag.pockets.flat().map((e) => e.item));
        const room = bag.kind === "retail" ? POCKET_SLOTS[pocket] - bag.pockets[pocket].length : POOL_SLOTS - owned.size;
        let added = 0, skipped = 0;
        for (let id = 1; id < rom.itemCount; id++) {
          if (owned.has(id) || rom.itemPocket(id) !== pocket || !rom.knownItem(id)) continue;
          if (added >= room) { skipped++; continue; }
          bag.pockets[pocket].push({ item: id, count });
          added++;
        }
        return `Added ${added} ${added === 1 ? "item" : "items"} to ${POCKET_NAMES[pocket]}${skipped ? `. ${skipped} more didn't fit.` : "."}`;
      });
      return;
    }
    case "bag-set-all": {
      const pocket = s.pocket;
      bagEdit(app, `Set every ${POCKET_NAMES[pocket]} count to ${s.bulk}`, (bag) => { for (const e of bag.pockets[pocket]) e.count = Math.min(s.bulk, maxCount(rom.itemPocket(e.item) ?? pocket)); });
      return;
    }
    case "bag-clear": {
      const pocket = s.pocket;
      if (!window.confirm(`Remove every item from ${POCKET_NAMES[pocket]}? You can undo this until you export.`)) return;
      bagEdit(app, `Emptied ${POCKET_NAMES[pocket]}`, (bag, y) => {
        for (const e of bag.pockets[pocket]) {
          setFree(bag, e.item, false);
          const code = shortcutForItem(e.item, family);
          if (code !== undefined && y.includes(code)) y.splice(y.indexOf(code), 1);
        }
        bag.pockets[pocket] = [];
      });
      return;
    }
    case "y-move": {
      const [i, step] = arg.split(":").map(Number);
      bagEdit(app, "Reordered the Y button", (_bag, y) => moveWithin(y, i, i + step));
      return;
    }
    case "y-remove": bagEdit(app, "Removed a Y button shortcut", (_bag, y) => { y.splice(Number(arg), 1); }); return;
    case "y-add": {
      const select = el.parentElement?.querySelector<HTMLSelectElement>("[data-act='y-add-code']");
      const code = Number(select?.value ?? NaN);
      if (!Number.isInteger(code)) return;
      bagEdit(app, `Registered ${rom.shortcutName(code)} to the Y button`, (_bag, y) => {
        if (y.length >= Y_LAYOUTS[family].length) throw new Error("The Y button list is full.");
        if (!y.includes(code)) y.push(code);
      });
      return;
    }
    case "y-add-code": return;
    default:
  }
}

/** Reordering rows by dragging; rows are marked with classes rather than re-rendered while the drag is under way. */
function drag(app: SaveEditorApp, type: string, el: HTMLElement, event: DragEvent): void {
  const s = state(app);
  if (s.pocket === FREE_TAB) return;
  const row = el?.dataset?.row !== undefined ? Number(el.dataset.row) : undefined;
  if (type === "dragstart" && row !== undefined) {
    s.drag = row;
    event.dataTransfer?.setData("text/plain", String(row));
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    return;
  }
  if (s.drag === undefined) return;
  if (type === "dragover" && row !== undefined) { event.preventDefault(); return; }
  if (type === "dragenter" && row !== undefined) {
    app.root.querySelectorAll(".se-row.is-drop").forEach((node) => node.classList.remove("is-drop"));
    if (row !== s.drag) el.classList.add("is-drop");
    return;
  }
  if (type === "drop" && row !== undefined) {
    event.preventDefault();
    const from = s.drag, pocket = s.pocket;
    s.drag = undefined;
    if (from !== row) bagEdit(app, `Moved an item in ${POCKET_NAMES[pocket]}`, (bag) => moveWithin(bag.pockets[pocket], from, row));
    else app.render();
    return;
  }
  if (type === "dragend") { s.drag = undefined; app.render(); }
}

export const bagView: SectionView = { render, handle, drag };
