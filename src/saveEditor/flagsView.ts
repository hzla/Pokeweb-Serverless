/**
 * Flags and works: categories on the left (quick fixes first), the category's flags or works as a table, and the
 * selected one's details on the right: what it controls, where the ROM uses it, and where the label came from.
 */
import { BLOCKS } from "../pokeweb/save/document";
import { BW2_REBATTLE_TRAINERS, EventWork, EVENT_LAYOUTS } from "../pokeweb/save/eventWork";
import { buildCatalog, FLAG_CATEGORIES, WORK_CATEGORIES, type Catalog, type CatalogEntry } from "../pokeweb/save/flagCatalog";
import type { SaveEditorApp, SectionView } from "./app";
import { clampInt, h, options } from "./ui";

const PAGE = 60;
type View = "fixes" | "all" | "w-all" | CatalogEntry["category"];
type State = { view: View; q: string; show: "any" | "on" | "off"; place: string; page: number; sel?: string; storyTrainers: boolean; catalog?: Catalog; catalogFor?: unknown };

function state(app: SaveEditorApp): State {
  return (app.state.flags ??= { view: "fixes", q: "", show: "any", place: "", page: 0, storyTrainers: false }) as State;
}

function catalog(app: SaveEditorApp): Catalog {
  const s = state(app);
  if (!s.catalog || s.catalogFor !== app.profile) { s.catalog = buildCatalog(app.rom!, app.profile!); s.catalogFor = app.profile; }
  return s.catalog;
}

const events = (app: SaveEditorApp): EventWork => new EventWork(app.doc!);
const hex = (id: number): string => `0x${id.toString(16).toUpperCase().padStart(3, "0")}`;
const isWorkView = (view: View): boolean => view === "w-all" || String(view).startsWith("w-");

function entriesFor(app: SaveEditorApp, view: View): CatalogEntry[] {
  const cat = catalog(app);
  if (view === "all") return cat.flags;
  if (view === "w-all") return cat.works;
  if (isWorkView(view)) return cat.works.filter((e) => e.category === view);
  return cat.flags.filter((e) => e.category === view);
}

function matches(entry: CatalogEntry, q: string): boolean {
  const value = q.trim().toLowerCase();
  if (!value) return true;
  if (/^(0x[0-9a-f]+|\d+)$/iu.test(value)) return entry.id === Number(value);
  return `${entry.label} ${entry.place} ${entry.uses.join(" ")}`.toLowerCase().includes(value);
}

function filtered(app: SaveEditorApp): CatalogEntry[] {
  const s = state(app);
  const ev = events(app);
  return entriesFor(app, s.view).filter((e) => matches(e, s.q) && (!s.place || e.place.split(" / ").includes(s.place)) && (s.show === "any" || (e.kind === "flag" ? ev.flag(e.id) : ev.work(e.id) !== 0) === (s.show === "on")));
}

// ---------- Quick fixes ----------

type Fix = { id: string; title: string; text: string; flags: number[]; set: boolean; button: string; options?: boolean };

function fixes(app: SaveEditorApp): Fix[] {
  const cat = catalog(app);
  const ev = events(app);
  const s = state(app);
  const family = app.doc!.family;
  const layout = EVENT_LAYOUTS[family];
  const trainers = cat.flags.filter((e) => e.category === "trainers" && (s.storyTrainers || !e.story));
  const list: Fix[] = [
    { id: "trainers", title: "Let trainers battle again", text: "Clears the beaten flag of each trainer, so they challenge you again when they see you.", flags: trainers.map((e) => e.id).filter((id) => ev.flag(id)), set: false, button: "Reset trainers", options: true },
  ];
  if (family === "BW2") {
    list.push({ id: "rematch", title: "Rematch the trainers who battle again", text: "Black 2 and White 2 let some trainers battle once a day. This clears their flags now, as a new day would.", flags: BW2_REBATTLE_TRAINERS.map((t) => layout.trainerBase + t).filter((id) => ev.flag(id)), set: false, button: "Rematch them" });
  }
  const daily: number[] = [];
  for (let id = layout.daily[0]; id <= layout.daily[1]; id++) if (ev.flag(id)) daily.push(id);
  list.push({ id: "day", title: "Start a new day", text: `Clears the daily flags (${hex(layout.daily[0])} to ${hex(layout.daily[1])}) and lets hidden items that return come back, as the game does at midnight. Berry trees and the daily events in other blocks aren't changed.`, flags: daily, set: false, button: "Start a new day" });
  list.push({ id: "balls", title: "Put back the item balls", text: "Clears the picked-up flag of each item ball on the map, so the balls appear again.", flags: cat.flags.filter((e) => e.category === "items" && ev.flag(e.id)).map((e) => e.id), set: false, button: "Put them back" });
  list.push({ id: "hidden", title: "Put back the hidden items", text: "Clears the found flag of each hidden item, so the Dowsing MCHN finds them again.", flags: cat.flags.filter((e) => e.category === "hidden" && ev.flag(e.id)).map((e) => e.id), set: false, button: "Put them back" });
  const fly = cat.flags.filter((e) => e.category === "fly" && !ev.flag(e.id)).map((e) => e.id);
  if (cat.flags.some((e) => e.category === "fly")) list.push({ id: "fly", title: "Unlock every Fly destination", text: "Sets the arrival flag of each place on the Town Map, so you can Fly to it. The story isn't changed; a place the story hasn't opened may still block you.", flags: fly, set: true, button: "Unlock them" });
  return list;
}

function runFix(app: SaveEditorApp, fix: Fix): void {
  if (!fix.flags.length && fix.id !== "day") return;
  app.edit(`${fix.title}: ${fix.flags.length} ${fix.flags.length === 1 ? "flag" : "flags"}`, [BLOCKS.eventWork], () => {
    const ev = events(app);
    if (fix.id === "day") { const n = ev.startNewDay(); return `Started a new day: cleared ${n} daily ${n === 1 ? "flag" : "flags"}.`; }
    for (const id of fix.flags) ev.setFlag(id, fix.set);
    return `${fix.title}: ${fix.set ? "set" : "cleared"} ${fix.flags.length} ${fix.flags.length === 1 ? "flag" : "flags"}.`;
  });
}

function fixesHtml(app: SaveEditorApp): string {
  const s = state(app);
  return `<ul class="se-fixes">${fixes(app).map((fix) => `<li class="se-fix">
    <div><h3>${h(fix.title)}</h3><p>${h(fix.text)}</p>
      <p class="se-count">${fix.id === "day" ? `${fix.flags.length} daily ${fix.flags.length === 1 ? "flag is" : "flags are"} set now.` : fix.flags.length ? `${fix.flags.length} ${fix.flags.length === 1 ? "flag" : "flags"} will ${fix.set ? "be set" : "be cleared"}.` : "Nothing to change."}</p>
      ${fix.options ? `<div class="se-fix-opts" role="radiogroup" aria-label="Which trainers">
        <label><input type="radio" name="se-tr-scope" data-act="fl-story" value="0"${s.storyTrainers ? "" : " checked"}>Trainers on routes, in caves and in buildings. Gym Leaders, the Elite Four, the Champion, rivals and Team Plasma stay beaten.</label>
        <label><input type="radio" name="se-tr-scope" data-act="fl-story" value="1"${s.storyTrainers ? " checked" : ""}>Every trainer, story battles included</label></div>` : ""}
      ${fix.flags.length && fix.id !== "day" ? `<details class="se-fix-list"><summary>Show the flags</summary><p class="mono">${fix.flags.map(hex).join(", ")}</p></details>` : ""}
    </div>
    <div class="se-fix-run"><button type="button" class="btn ${fix.set ? "-add" : "-primary"}" data-act="fl-fix" data-arg="${fix.id}"${fix.flags.length || fix.id === "day" ? "" : " disabled"}>${h(fix.button)}</button></div>
  </li>`).join("")}</ul>`;
}

// ---------- The list ----------

function listHtml(app: SaveEditorApp): string {
  const s = state(app);
  const ev = events(app);
  const rows = filtered(app);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  s.page = Math.min(s.page, pages - 1);
  const pageRows = rows.slice(s.page * PAGE, (s.page + 1) * PAGE);
  const all = entriesFor(app, s.view);
  const places = [...new Set(all.flatMap((e) => e.place.split(" / ")).filter(Boolean))].sort();
  const works = isWorkView(s.view);
  const body = pageRows.map((e) => {
    const key = `${e.kind}:${e.id}`;
    const changed = e.kind === "flag" ? flagChanged(app, e.id) : workChanged(app, e.id);
    const control = e.kind === "flag"
      ? `<input type="checkbox" data-act="fl-flag" data-arg="${e.id}"${ev.flag(e.id) ? " checked" : ""} aria-label="${h(e.label)}: set">`
      : `<input type="number" data-act="fl-work" data-arg="${e.id}" min="0" max="65535" value="${ev.work(e.id)}" aria-label="${h(e.label)}: value">`;
    return `<tr class="${[s.sel === key ? "is-sel" : "", changed ? "is-chg" : ""].filter(Boolean).join(" ")}" data-act="fl-sel" data-arg="${key}">
      <td style="width:1%">${control}</td>
      <td class="se-f-id"><span class="mono">${hex(e.id)}</span><small>${e.id}</small></td>
      <td><button type="button" class="se-f-label" data-act="fl-sel" data-arg="${key}">${h(e.label)}</button>${e.source !== "None" ? `<span class="se-f-tag">${h(e.source)}</span>` : ""}</td>
      <td class="se-f-place">${h(e.place)}</td></tr>`;
  }).join("");
  const shownIds = rows.map((e) => e.id);
  return `<div class="se-tools">
      <input class="se-grow" type="search" data-act="fl-q" value="${h(s.q)}" placeholder="${works ? "Find a work by number or label" : "Find a flag by number, label or place"}" aria-label="Find a flag or work">
      <label><span class="se-hint">Show</span><select data-act="fl-show">${options([["any", works ? "Any value" : "Set and clear"], ["on", works ? "Not 0" : "Set only"], ["off", works ? "0 only" : "Clear only"]], s.show)}</select></label>
      ${places.length ? `<label><span class="se-hint">Place</span><select data-act="fl-place" style="max-width:220px">${options([["", "Everywhere"], ...places.map((p): [string, string] => [p, p])], s.place)}</select></label>` : ""}
    </div>
    <div class="se-tools">
      ${works ? `<button type="button" class="btn -remove" data-act="fl-zero"${shownIds.length ? "" : " disabled"}>Set the ${shownIds.length} shown to 0</button>`
        : `<button type="button" class="btn -add" data-act="fl-set-shown" data-arg="1"${shownIds.length ? "" : " disabled"}>Set the ${shownIds.length} shown</button>
           <button type="button" class="btn -remove" data-act="fl-set-shown" data-arg="0"${shownIds.length ? "" : " disabled"}>Clear the ${shownIds.length} shown</button>`}
    </div>
    <div class="se-table-wrap"><table class="se-flags"><thead><tr><th scope="col">${works ? "Value" : "Set"}</th><th scope="col">ID</th><th scope="col">What it controls</th><th scope="col">Where</th></tr></thead><tbody>${body}</tbody></table></div>
    ${rows.length ? "" : `<p class="se-hint" style="padding:20px 0">Nothing here matches. Clear the search or pick another place.</p>`}
    <div class="se-pager"><span class="se-hint">${rows.length ? `${s.page * PAGE + 1}–${Math.min(rows.length, (s.page + 1) * PAGE)} of ${rows.length}` : ""}</span>
      <span class="se-pager-btns"><button type="button" class="btn -sq" data-act="fl-page" data-arg="-1" aria-label="Previous page"${s.page ? "" : " disabled"}>◀</button><button type="button" class="btn -sq" data-act="fl-page" data-arg="1" aria-label="Next page"${s.page < pages - 1 ? "" : " disabled"}>▶</button></span></div>`;
}

function flagChanged(app: SaveEditorApp, id: number): boolean {
  const layout = EVENT_LAYOUTS[app.doc!.family];
  const at = layout.flagsAt + (id >> 3);
  const bit = 1 << (id & 7);
  return ((app.doc!.originalBlock(BLOCKS.eventWork)[at] ^ app.doc!.block(BLOCKS.eventWork)[at]) & bit) !== 0;
}

function workChanged(app: SaveEditorApp, id: number): boolean {
  const at = (id - 0x4000) * 2;
  const a = app.doc!.originalBlock(BLOCKS.eventWork), b = app.doc!.block(BLOCKS.eventWork);
  return a[at] !== b[at] || a[at + 1] !== b[at + 1];
}

function detailHtml(app: SaveEditorApp): string {
  const s = state(app);
  if (!s.sel) return "";
  const [kind, idText] = s.sel.split(":");
  const id = Number(idText);
  const cat = catalog(app);
  const entry = kind === "flag" ? cat.byFlag.get(id) : cat.byWork.get(id);
  if (!entry) return "";
  const ev = events(app);
  const doc = app.doc!;
  const categoryName = [...FLAG_CATEGORIES, ...WORK_CATEGORIES].find(([c]) => c === entry.category)?.[1] ?? "";
  const was = kind === "flag" ? (flagChanged(app, id) ? `Was ${ev.flag(id) ? "clear" : "set"} in the save you opened.` : "") : workChanged(app, id) ? `Was ${(doc.originalBlock(BLOCKS.eventWork)[(id - 0x4000) * 2] | (doc.originalBlock(BLOCKS.eventWork)[(id - 0x4000) * 2 + 1] << 8))} in the save you opened.` : "";
  return `<div class="se-flag-detail">
    <div class="se-d-head"><p><span class="mono">${hex(id)}</span> (${id})</p><h3>${h(entry.label)}</h3></div>
    <div class="se-d-body">
      <div class="se-d-toggle">${kind === "flag"
        ? `<label class="se-check"><input type="checkbox" data-act="fl-flag" data-arg="${id}"${ev.flag(id) ? " checked" : ""}>${ev.flag(id) ? "Set" : "Clear"}</label>`
        : `<label class="se-check"><span class="se-hint">Value</span><input type="number" data-act="fl-work" data-arg="${id}" min="0" max="65535" value="${ev.work(id)}"></label>`}
        <span class="se-hint">${h(was)}</span></div>
      <dl class="se-d-facts"><dt>Category</dt><dd>${h(categoryName)}</dd><dt>Where</dt><dd>${h(entry.place || "Not tied to a place")}</dd><dt>Label from</dt><dd>${h(entry.source === "None" ? "No source names it" : entry.source)}</dd></dl>
      <div><h4 class="bar">Where this ROM uses it</h4>${entry.uses.length ? `<ul class="se-uses">${entry.uses.map((u) => `<li>${h(u)}</li>`).join("")}</ul>` : `<p class="se-hint">No script or map event in this ROM reads or changes it${kind === "work" ? " directly (work usage isn't traced yet)" : ""}.</p>`}</div>
    </div></div>`;
}

function render(app: SaveEditorApp): string {
  const s = state(app);
  const ev = events(app);
  const cat = catalog(app);
  const count = (list: CatalogEntry[]): number => list.length;
  const flagCats = FLAG_CATEGORIES.map(([id, label]) => [id, label, count(cat.flags.filter((e) => e.category === id))] as const).filter(([, , n]) => n);
  const workCats = WORK_CATEGORIES.map(([id, label]) => [id, label, count(cat.works.filter((e) => e.category === id))] as const).filter(([, , n]) => n);
  const catButton = (id: string, label: string, n: number | string) => `<li><button type="button" class="se-cat${id === "fixes" ? " -fix" : ""}" data-act="fl-view" data-arg="${id}" aria-current="${s.view === id}"><span>${h(label)}</span><span class="se-cat-n">${n}</span></button></li>`;
  const fixCount = fixes(app).filter((f) => f.flags.length).length;
  const info = s.view === "fixes" ? ["Quick fixes", "Common changes, each over a known list of flags. Every fix can be undone until you export."]
    : s.view === "all" ? ["All flags", `Every flag the save keeps, 1 to ${EVENT_LAYOUTS[app.doc!.family].lastFlag}. Flags from 0x4000 are temporary; the game clears them on every map change, so the save doesn't hold them.`]
    : s.view === "w-all" ? ["All works", "Works are 16-bit values scripts keep: story steps, counters and choices."]
    : [...FLAG_CATEGORIES, ...WORK_CATEGORIES].find(([id]) => id === s.view)!.slice(1) as [string, string];
  const setCount = s.view === "fixes" ? "" : isWorkView(s.view) ? `${entriesFor(app, s.view).filter((e) => ev.work(e.id)).length} of ${entriesFor(app, s.view).length} not 0` : `${entriesFor(app, s.view).filter((e) => ev.flag(e.id)).length} of ${entriesFor(app, s.view).length} set`;
  return `<div class="se-flagsview">
    <nav class="se-nav-col" aria-label="Flag and work categories">
      <ul class="se-cats">${catButton("fixes", "Quick fixes", fixCount)}</ul>
      <h2 class="bar">Flags</h2>
      <ul class="se-cats">${catButton("all", "All flags", cat.flags.length)}${flagCats.map(([id, label, n]) => catButton(id, label, n)).join("")}</ul>
      <h2 class="bar">Works</h2>
      <ul class="se-cats">${catButton("w-all", "All works", cat.works.length)}${workCats.map(([id, label, n]) => catButton(id, label, n)).join("")}</ul>
    </nav>
    <section class="se-list-col se-panel" aria-label="${h(info[0])}">
      <div class="se-head"><h2>${h(info[0])}</h2><p class="se-hint">${setCount}</p></div>
      <p class="se-lede">${h(info[1])}</p>
      ${s.view === "fixes" ? fixesHtml(app) : listHtml(app)}
    </section>
    ${s.view === "fixes" ? "" : `<aside class="se-detail-col" aria-label="Selected flag or work">${detailHtml(app)}</aside>`}
  </div>`;
}

function handle(app: SaveEditorApp, action: string, el: HTMLElement): void {
  const s = state(app);
  const value = (el as HTMLInputElement).value;
  const checked = (el as HTMLInputElement).checked;
  const arg = el.dataset.arg ?? "";
  switch (action) {
    case "fl-view": s.view = arg as View; s.page = 0; s.place = ""; s.sel = undefined; app.render(); return;
    case "fl-q": s.q = value; s.page = 0; app.render(); return;
    case "fl-show": s.show = value as State["show"]; s.page = 0; app.render(); return;
    case "fl-place": s.place = value; s.page = 0; app.render(); return;
    case "fl-page": s.page = Math.max(0, s.page + Number(arg)); app.render(); return;
    case "fl-sel": s.sel = arg; app.render(); return;
    case "fl-story": s.storyTrainers = value === "1"; app.render(); return;
    case "fl-flag": {
      const id = Number(arg);
      s.sel = `flag:${id}`;
      app.edit(`${checked ? "Set" : "Cleared"} flag ${hex(id)}`, [BLOCKS.eventWork], () => events(app).setFlag(id, checked));
      return;
    }
    case "fl-work": {
      const id = Number(arg);
      const v = clampInt(value, 0, 65535);
      s.sel = `work:${id}`;
      app.edit(`Work ${hex(id)} set to ${v}`, [BLOCKS.eventWork], () => events(app).setWork(id, v));
      return;
    }
    case "fl-set-shown": {
      const on = arg === "1";
      const ids = filtered(app).map((e) => e.id);
      if (ids.length > 20 && !window.confirm(`${on ? "Set" : "Clear"} ${ids.length} flags? You can undo this until you export.`)) return;
      app.edit(`${on ? "Set" : "Cleared"} ${ids.length} flags`, [BLOCKS.eventWork], () => { const ev = events(app); for (const id of ids) ev.setFlag(id, on); });
      return;
    }
    case "fl-zero": {
      const ids = filtered(app).map((e) => e.id);
      if (!window.confirm(`Set ${ids.length} works to 0? Scripts may break if a story step goes back. You can undo this until you export.`)) return;
      app.edit(`Set ${ids.length} works to 0`, [BLOCKS.eventWork], () => { const ev = events(app); for (const id of ids) ev.setWork(id, 0); });
      return;
    }
    case "fl-fix": {
      const fix = fixes(app).find((f) => f.id === arg);
      if (fix) runFix(app, fix);
      return;
    }
    default:
  }
}

export const flagsView: SectionView = { render, handle };
