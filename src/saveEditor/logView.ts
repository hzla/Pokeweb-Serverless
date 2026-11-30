/**
 * Pokeweb's Trainer Battle Log: one record per trainer battle, kept in blocks 29-31 when the ROM has the logger. Each
 * record holds the opponent, the six Pokémon the player started with, and which Pokémon knocked out which. Records can be
 * edited, removed, added and exported as CSV; blocks without a valid log header are never written.
 */
import { BLOCKS } from "../pokeweb/save/document";
import { readBattleLog, writeBattleLog, type BattleLog, type BattleRecord } from "../pokeweb/save/battleLog";
import { owns } from "../pokeweb/save/profile";
import type { SaveEditorApp, SectionView } from "./app";
import { pokemonIcon } from "./images";
import { clampInt, download, h, img, options } from "./ui";

type State = { sel: number; q: string };
const state = (app: SaveEditorApp): State => (app.state.log ??= { sel: -1, q: "" }) as State;

function logEdit(app: SaveEditorApp, label: string, fn: (log: BattleLog) => void | string, clearOverflow = false): void {
  app.edit(label, [...BLOCKS.battleLog], () => {
    const log = readBattleLog(app.doc!);
    const note = fn(log);
    writeBattleLog(app.doc!, log, { clearOverflow });
    return note;
  });
}

function trainerOptions(app: SaveEditorApp): Array<[number, string]> {
  const cached = app.state.logTrainers as Array<[number, string]> | undefined;
  if (cached) return cached;
  const rom = app.rom!;
  const list: Array<[number, string]> = [];
  for (let id = 1; id < Math.min(rom.trainerCount, 1024); id++) list.push([id, `${rom.trainerName(id)} (${id})`]);
  app.state.logTrainers = list;
  return list;
}

function speciesOptions(app: SaveEditorApp): Array<[number, string]> {
  const cached = app.state.logSpecies as Array<[number, string]> | undefined;
  if (cached) return cached;
  const rom = app.rom!;
  const list: Array<[number, string]> = [[0, "None"]];
  for (let id = 1; id < Math.min(rom.speciesCount, 1024); id++) if (rom.isValidSpecies(id)) list.push([id, `${rom.speciesName(id)} (${id})`]);
  app.state.logSpecies = list;
  return list;
}

function creditText(app: SaveEditorApp, record: BattleRecord): string {
  const rom = app.rom!;
  const parts: string[] = [];
  record.enemyCredits.forEach((credit, slot) => {
    if (!credit) return;
    const by = credit === 7 ? "the partner" : rom.speciesName(record.species[credit - 1] ?? 0);
    parts.push(`Enemy ${slot + 1} by ${by}`);
  });
  return parts.join(", ");
}

function render(app: SaveEditorApp): string {
  const s = state(app);
  const rom = app.rom!;
  const log = readBattleLog(app.doc!);
  const valid = log.blocks.filter((b) => b.valid);
  const room = valid.reduce((sum, b) => sum + b.capacity, 0);
  if (!valid.length) {
    const owned = owns(app.profile!, "battleLog");
    return `<section class="se-panel se-log"><h1>Battle Log</h1>
      <p class="se-lede">${owned ? "The ROM has Pokeweb's Trainer Battle Log, but this save hasn't started a log yet. The game sets the log up after the first trainer battle." : "This save has no Battle Log. Pokeweb's Trainer Battle Log keeps one when the ROM has it."}</p>
      <ul class="se-evidence">${log.blocks.map((b) => `<li>Block ${b.block}: ${h(b.problem ?? "")}</li>`).join("")}</ul></section>`;
  }
  const q = s.q.trim().toLowerCase();
  const rows = log.records.map((r, i) => ({ r, i })).filter(({ r }) => !q || rom.trainerName(r.trainer).toLowerCase().includes(q) || r.species.some((sp) => sp && rom.speciesName(sp).toLowerCase().includes(q)));
  const overflow = valid.some((b) => b.overflow);
  const body = rows.map(({ r, i }) => `<tr class="${s.sel === i ? "is-sel" : ""}" data-act="log-sel" data-arg="${i}">
    <td class="num">${i + 1}</td>
    <td><button type="button" class="se-f-label" data-act="log-sel" data-arg="${i}">${h(rom.trainerName(r.trainer))}</button><span class="se-f-tag">Trainer ${r.trainer}</span></td>
    <td class="se-log-team">${r.species.slice(0, Math.max(1, r.partyCount)).map((sp) => sp ? img(pokemonIcon(rom, sp, 0), rom.speciesName(sp), "se-icon -small") : "").join("")}</td>
    <td class="se-f-place">${h(creditText(app, r))}</td></tr>`).join("");
  const sel = log.records[s.sel];
  return `<div class="se-logview">
    <section class="se-panel se-log">
      <div class="se-head"><h1>Battle Log</h1><p class="se-hint"><strong>${log.records.length}</strong> of ${room} records</p></div>
      <p class="se-lede">One record per trainer battle: who you fought, the team you started with, and which of your Pokémon knocked out each of theirs. Species are kept as 10-bit IDs.</p>
      ${log.warnings.map((w) => `<p class="se-note -warn">${h(w)}</p>`).join("")}
      ${overflow ? `<p class="se-note">The log has filled up before, so the oldest battles were dropped. <button type="button" class="btn" data-act="log-overflow">Clear the "filled up" mark</button></p>` : ""}
      <div class="se-tools">
        <input class="se-grow" type="search" data-act="log-q" value="${h(s.q)}" placeholder="Find by trainer or Pokémon" aria-label="Find a battle">
        <button type="button" class="btn -add" data-act="log-add"${log.records.length < room ? "" : " disabled"}>Add a record</button>
        <button type="button" class="btn" data-act="log-csv"${log.records.length ? "" : " disabled"}>Export CSV</button>
        <button type="button" class="btn -remove" data-act="log-clear"${log.records.length ? "" : " disabled"}>Clear the log</button>
      </div>
      <div class="se-table-wrap" data-keep-scroll="log"><table class="se-flags se-logtable"><thead><tr><th scope="col" class="num">#</th><th scope="col">Opponent</th><th scope="col">Your team</th><th scope="col">Knockouts</th></tr></thead><tbody>${body}</tbody></table></div>
      ${rows.length ? "" : `<p class="se-hint" style="padding:20px 0">${log.records.length ? "No battle matches." : "No battles are logged yet."}</p>`}
    </section>
    <aside class="se-detail-col" aria-label="Selected battle">${sel ? detailHtml(app, sel, s.sel) : ""}</aside>
  </div>`;
}

function detailHtml(app: SaveEditorApp, r: BattleRecord, index: number): string {
  const rom = app.rom!;
  const species = speciesOptions(app);
  const slots = r.species.map((sp, slot) => `<div class="se-log-slot">
    ${sp ? img(pokemonIcon(rom, sp, 0), "", "se-icon -small") : "<span class=\"se-icon -small -missing\"></span>"}
    <select data-act="log-species" data-arg="${slot}" aria-label="Your Pokémon ${slot + 1}">${options(species, sp)}</select>
    <label class="se-inline">KO'd enemy <select data-act="log-pc" data-arg="${slot}" aria-label="Enemy your Pokémon ${slot + 1} knocked out">${options([[0, "None"], ...[1, 2, 3, 4, 5, 6].map((n): [number, string] => [n, String(n)])], r.playerCredits[slot])}</select></label>
  </div>`).join("");
  const enemy = r.enemyCredits.map((credit, slot) => `<label class="se-inline">Enemy ${slot + 1} <select data-act="log-ec" data-arg="${slot}" aria-label="Who knocked out enemy ${slot + 1}">${options([[0, "No one"], ...[1, 2, 3, 4, 5, 6].map((n): [number, string] => [n, `Your ${n}`]), [7, "Partner"]], credit)}</select></label>`).join("");
  return `<div class="se-flag-detail">
    <div class="se-d-head"><p>Battle ${index + 1}</p><h3>${h(rom.trainerName(r.trainer))}</h3></div>
    <div class="se-d-body">
      <div class="se-form">
        <label for="se-log-tr">Opponent</label><div class="v"><select id="se-log-tr" data-act="log-trainer">${options(trainerOptions(app), r.trainer)}</select></div>
        <label for="se-log-pc">Team size</label><div class="v"><select id="se-log-pc" data-act="log-count">${options([1, 2, 3, 4, 5, 6].map((n): [number, string] => [n, String(n)]), r.partyCount)}</select></div>
      </div>
      <h4 class="bar">Your team</h4>${slots}
      <h4 class="bar">Who knocked out each enemy</h4><div class="se-wrap">${enemy}</div>
      <div class="se-actions"><button type="button" class="btn -remove" data-act="log-remove">Remove this record</button></div>
    </div></div>`;
}

function handle(app: SaveEditorApp, action: string, el: HTMLElement): void {
  const s = state(app);
  const value = (el as HTMLInputElement).value;
  const slot = Number(el.dataset.arg ?? 0);
  const rec = (fn: (r: BattleRecord) => void) => logEdit(app, `Battle ${s.sel + 1}`, (log) => { const r = log.records[s.sel]; if (r) fn(r); });
  switch (action) {
    case "log-q": s.q = value; app.render(); return;
    case "log-sel": s.sel = Number(el.dataset.arg); app.render(); return;
    case "log-trainer": rec((r) => { r.trainer = clampInt(value, 0, 1023); }); return;
    case "log-count": rec((r) => { r.partyCount = clampInt(value, 1, 6); }); return;
    case "log-species": rec((r) => { r.species[slot] = clampInt(value, 0, 1023); }); return;
    case "log-pc": rec((r) => { r.playerCredits[slot] = clampInt(value, 0, 6); }); return;
    case "log-ec": rec((r) => { r.enemyCredits[slot] = clampInt(value, 0, 7); }); return;
    case "log-remove": logEdit(app, `Removed battle ${s.sel + 1}`, (log) => { log.records.splice(s.sel, 1); }); s.sel = -1; app.render(); return;
    case "log-add": logEdit(app, "Added a battle record", (log) => {
      log.records.push({ trainer: 1, partyCount: 1, species: [0, 0, 0, 0, 0, 0], enemyCredits: [0, 0, 0, 0, 0, 0], playerCredits: [0, 0, 0, 0, 0, 0], reserved: 0 });
      s.sel = log.records.length - 1;
    }); return;
    case "log-clear":
      if (!window.confirm("Remove every battle from the log? You can undo this until you export.")) return;
      logEdit(app, "Cleared the Battle Log", (log) => { log.records = []; }, true);
      s.sel = -1;
      app.render();
      return;
    case "log-overflow": logEdit(app, "Cleared the log's \"filled up\" mark", () => undefined, true); return;
    case "log-csv": {
      const rom = app.rom!;
      const log = readBattleLog(app.doc!);
      const quote = (v: unknown) => `"${String(v).replace(/"/gu, '""')}"`;
      const lines = [["Battle", "Trainer ID", "Trainer", "Team size", ...[1, 2, 3, 4, 5, 6].map((n) => `Pokémon ${n}`), ...[1, 2, 3, 4, 5, 6].map((n) => `Enemy ${n} knocked out by`)].map(quote).join(",")];
      log.records.forEach((r, i) => lines.push([i + 1, r.trainer, rom.trainerName(r.trainer), r.partyCount, ...r.species.map((sp) => (sp ? rom.speciesName(sp) : "")), ...r.enemyCredits.map((c) => (c === 7 ? "Partner" : c ? `Pokémon ${c}` : ""))].map(quote).join(",")));
      download(`${(app.container?.name ?? "save").replace(/\.[^.]+$/u, "")} battle log.csv`, new TextEncoder().encode(lines.join("\r\n")));
      return;
    }
    default:
  }
}

export const logView: SectionView = { render, handle };
