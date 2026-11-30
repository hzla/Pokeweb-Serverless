/**
 * The Pokédex (Black 2 / White 2): caught and the four seen forms (male, female, shiny male, shiny female) for each
 * national number. With Species Expansion, national numbers past 672 are in the extension area, which is only edited
 * once the save has set it up ("PWDX") or the user asks for it.
 */
import { BLOCKS } from "../pokeweb/save/document";
import { Pokedex, RETAIL_DEX_LAST } from "../pokeweb/save/pokedex";
import { owns } from "../pokeweb/save/profile";
import type { SaveEditorApp, SectionView } from "./app";
import { pokemonIcon } from "./images";
import { h, img, options } from "./ui";

const PAGE = 120;
type State = { q: string; show: "all" | "caught" | "seen" | "unseen"; page: number };
const SEEN = ["Male", "Female", "Shiny male", "Shiny female"];

function state(app: SaveEditorApp): State {
  return (app.state.dex ??= { q: "", show: "all", page: 0 }) as State;
}

/** Species by national number, from the ROM. */
function speciesByNational(app: SaveEditorApp): Map<number, number> {
  const cached = app.state.dexSpecies as Map<number, number> | undefined;
  if (cached) return cached;
  const rom = app.rom!;
  const map = new Map<number, number>();
  for (let id = 1; id < rom.speciesCount; id++) {
    if (!rom.isValidSpecies(id)) continue;
    const national = rom.nationalOf(id);
    // Retail records past 649 are the Egg and alternate forms; added species have a national number of their own.
    if (id > 649 && national === id) continue;
    if (national > 0 && !map.has(national)) map.set(national, id);
  }
  app.state.dexSpecies = map;
  return map;
}

function render(app: SaveEditorApp): string {
  const doc = app.doc!;
  if (doc.family !== "BW2") {
    return `<section class="se-panel se-dex"><h1>Pokédex</h1><p class="se-lede">Black and White keep their Pokédex in a layout the editor doesn't change yet. It's kept exactly as it is.</p></section>`;
  }
  const s = state(app);
  const rom = app.rom!;
  const dex = new Pokedex(doc);
  const species = speciesByNational(app);
  const expansion = owns(app.profile!, "speciesExpansion");
  const top = Math.max(...species.keys(), RETAIL_DEX_LAST);
  const last = Math.min(dex.last, top);
  const q = s.q.trim().toLowerCase();
  const all: number[] = [];
  for (let n = 1; n <= last; n++) {
    const id = species.get(n);
    if (!id) continue;
    const entry = dex.entry(n);
    const seen = entry.seen.some(Boolean);
    if (s.show === "caught" && !entry.caught) continue;
    if (s.show === "seen" && !seen) continue;
    if (s.show === "unseen" && seen) continue;
    if (q && !(rom.speciesName(id).toLowerCase().includes(q) || String(n) === q)) continue;
    all.push(n);
  }
  const pages = Math.max(1, Math.ceil(all.length / PAGE));
  s.page = Math.min(s.page, pages - 1);
  let caught = 0, seenCount = 0;
  for (let n = 1; n <= last; n++) { if (!species.has(n)) continue; const e = dex.entry(n); if (e.caught) caught++; if (e.seen.some(Boolean)) seenCount++; }
  const cards = all.slice(s.page * PAGE, (s.page + 1) * PAGE).map((n) => {
    const id = species.get(n)!;
    const e = dex.entry(n);
    return `<li class="se-dexcard${e.caught ? " -caught" : e.seen.some(Boolean) ? " -seen" : ""}">
      ${img(pokemonIcon(rom, id, 0), "", "se-icon")}
      <span class="se-dex-n">${String(n).padStart(3, "0")}</span><span class="se-dex-name">${h(rom.speciesName(id))}</span>
      <span class="se-dex-checks">
        <label class="se-check"><input type="checkbox" data-act="dex-caught" data-arg="${n}"${e.caught ? " checked" : ""}>Caught</label>
        ${SEEN.map((label, kind) => `<label class="se-check -small" title="Seen: ${label}"><input type="checkbox" data-act="dex-seen" data-arg="${n}:${kind}"${e.seen[kind] ? " checked" : ""} aria-label="${h(rom.speciesName(id))} seen, ${label}">${["♂", "♀", "★♂", "★♀"][kind]}</label>`).join("")}
      </span></li>`;
  }).join("");
  const extension = expansion && !dex.extended && top > RETAIL_DEX_LAST
    ? `<p class="se-note -warn">This ROM has Species Expansion, but the save hasn't set up the Pokédex for numbers past ${RETAIL_DEX_LAST} yet. The game does it the first time it records one of them. <button type="button" class="btn" data-act="dex-prepare">Set it up now</button></p>` : "";
  return `<section class="se-panel se-dex">
    <div class="se-head"><h1>Pokédex</h1><p class="se-hint"><strong>${seenCount}</strong> seen, <strong>${caught}</strong> caught, of ${[...species.keys()].filter((n) => n <= last).length}</p></div>
    <p class="se-lede">Seen is kept per look: male, female and their shiny forms. The first one seen is the one the Pokédex shows.</p>
    ${extension}
    <div class="se-tools">
      <input class="se-grow" type="search" data-act="dex-q" value="${h(s.q)}" placeholder="Find by name or number" aria-label="Find a Pokémon">
      <label><span class="se-hint">Show</span><select data-act="dex-show">${options([["all", "Every Pokémon"], ["caught", "Caught"], ["seen", "Seen"], ["unseen", "Not seen"]], s.show)}</select></label>
      <button type="button" class="btn -add" data-act="dex-all" data-arg="seen">Mark all seen</button>
      <button type="button" class="btn -add" data-act="dex-all" data-arg="caught">Mark all caught</button>
      <button type="button" class="btn -remove" data-act="dex-all" data-arg="clear">Clear everything</button>
    </div>
    ${cards ? `<ul class="se-dexgrid">${cards}</ul>` : `<p class="se-hint">Nothing matches.</p>`}
    <div class="se-pager"><span class="se-hint">${all.length ? `${s.page * PAGE + 1}–${Math.min(all.length, (s.page + 1) * PAGE)} of ${all.length}` : ""}</span>
      <span class="se-pager-btns"><button type="button" class="btn -sq" data-act="dex-page" data-arg="-1" aria-label="Previous page"${s.page ? "" : " disabled"}>◀</button><button type="button" class="btn -sq" data-act="dex-page" data-arg="1" aria-label="Next page"${s.page < pages - 1 ? "" : " disabled"}>▶</button></span></div>
  </section>`;
}

function handle(app: SaveEditorApp, action: string, el: HTMLElement): void {
  const s = state(app);
  const value = (el as HTMLInputElement).value;
  const checked = (el as HTMLInputElement).checked;
  const arg = el.dataset.arg ?? "";
  const block = [BLOCKS.block54];
  const rom = app.rom!;
  switch (action) {
    case "dex-q": s.q = value; s.page = 0; app.render(); return;
    case "dex-show": s.show = value as State["show"]; s.page = 0; app.render(); return;
    case "dex-page": s.page = Math.max(0, s.page + Number(arg)); app.render(); return;
    case "dex-caught": {
      const n = Number(arg);
      app.edit(`${rom.speciesName(speciesByNational(app).get(n) ?? 0)}: ${checked ? "caught" : "not caught"}`, block, () => new Pokedex(app.doc!).setCaught(n, checked));
      return;
    }
    case "dex-seen": {
      const [n, kind] = arg.split(":").map(Number);
      app.edit(`${rom.speciesName(speciesByNational(app).get(n) ?? 0)}: seen ${SEEN[kind].toLowerCase()}`, block, () => new Pokedex(app.doc!).setSeen(n, kind, checked));
      return;
    }
    case "dex-prepare":
      if (!window.confirm("Set up the extended Pokédex in this save? It uses the area other languages' Pokédex data would use, as the game does.")) return;
      app.edit("Set up the extended Pokédex", block, () => new Pokedex(app.doc!).prepareExtension());
      return;
    case "dex-all": {
      if (arg === "clear" && !window.confirm("Clear every caught and seen mark? You can undo this until you export.")) return;
      const species = speciesByNational(app);
      app.edit(arg === "clear" ? "Cleared the Pokédex" : `Marked every Pokémon ${arg}`, block, () => {
        const dex = new Pokedex(app.doc!);
        for (const n of species.keys()) {
          if (n > dex.last) continue;
          if (arg === "clear") { for (let kind = 0; kind < 4; kind++) dex.setSeen(n, kind, false); dex.setCaught(n, false); }
          else if (arg === "caught") dex.setCaught(n, true);
          else if (!dex.entry(n).seen.some(Boolean)) dex.setSeen(n, rom.genderRatio(species.get(n)!) === 254 ? 1 : 0, true);
        }
      });
      return;
    }
    default:
  }
}

export const dexView: SectionView = { render, handle };
