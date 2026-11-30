/**
 * Party, Battle Box and PC boxes, laid out like the game's PC: the party (or Battle Box) as 2 × 3 plates, the open box
 * as a 6 × 5 grid with all 24 boxes below it, and the selected Pokémon's editor beside them.
 * Moving: drag a Pokémon onto a slot or a box, or choose Move and then a slot. Dropping on a Pokémon swaps the two.
 * The party closes up and keeps at least one Pokémon that isn't an Egg; records change size between party and box.
 */
import { NATURES } from "../pokeweb/constants";
import { BLOCKS } from "../pokeweb/save/document";
import { CONDITIONS, LANGUAGES, MARKINGS, ORIGIN_GAMES, Pk5, PK5_PARTY_SIZE, PK5_STORED_SIZE, RIBBONS, STAT_ORDER, decryptPk5, type StatKey } from "../pokeweb/save/pk5";
import { BALLS, ballItem, characteristic, expForLevel, hiddenPower, levelFromExp, levelOf, maxPp, natureEffect, newPokemon, refreshPartyStats, rerollPid, statsOf, toParty, toStored } from "../pokeweb/save/pokemonRules";
import { owns } from "../pokeweb/save/profile";
import { BOX_COUNT, BOX_SLOTS, parseSlotKey, PokemonStorage, slotKey, TEAM_SLOTS, type SlotRef } from "../pokeweb/save/storage";
import { Trainer } from "../pokeweb/save/trainer";
import { put16, u16 } from "../pokeweb/save/bytes";
import type { SaveEditorApp, SectionView } from "./app";
import { categoryIcon, genderIcon, itemIcon, pokemonIcon, pokemonSprite, statusIcon, typeIcon } from "./images";
import { check, clampInt, download, h, img, num, options, pickFile, tabs } from "./ui";

type Tab = "main" | "met" | "stats" | "moves" | "marks" | "ot";
type State = { side: "party" | "battle"; box: number; sel: string; tab: Tab; carry?: string; hover?: string; clip?: Pk5 };
const TABS: Array<[Tab, string]> = [["main", "Main"], ["met", "Met"], ["stats", "Stats"], ["moves", "Moves"], ["marks", "Marks and ribbons"], ["ot", "Trainer"]];
const STAT_NAMES: Record<StatKey, string> = { hp: "HP", atk: "Attack", def: "Defense", spe: "Speed", spa: "Sp. Atk", spd: "Sp. Def" };
const FIVE_BOX = 5;

function state(app: SaveEditorApp): State {
  return (app.state.pokemon ??= { side: "party", box: 0, sel: "p:0", tab: "main" }) as State;
}

const storageOf = (app: SaveEditorApp): PokemonStorage => new PokemonStorage(app.doc!);
const blocksOf = (ref: SlotRef): number[] => [ref.area === "party" ? BLOCKS.party : ref.area === "battle" ? BLOCKS.battleBox : BLOCKS.firstBox + ref.box];

function place(app: SaveEditorApp, ref: SlotRef): string {
  if (ref.area === "party") return `Party, slot ${ref.index + 1}`;
  if (ref.area === "battle") return `Battle Box, slot ${ref.index + 1}`;
  return `${storageOf(app).boxName(ref.box) || `Box ${ref.box + 1}`}, slot ${ref.index + 1}`;
}

function nameOf(app: SaveEditorApp, pk: Pk5): string {
  if (pk.isEgg) return "Egg";
  return pk.nickname || app.rom!.speciesName(pk.species);
}

function fiveBoxLocked(app: SaveEditorApp, ref: SlotRef): boolean {
  return ref.area === "box" && ref.box >= FIVE_BOX && owns(app.profile!, "fiveBox");
}

// ---------- Moving ----------

function drop(app: SaveEditorApp, fromKey: string, toKey: string): void {
  const s = state(app);
  s.carry = undefined;
  s.hover = undefined;
  if (fromKey === toKey) { app.render(); return; }
  const rom = app.rom!;
  const storage = storageOf(app);
  const from = parseSlotKey(fromKey);
  let to = parseSlotKey(toKey);
  const moving = storage.get(from);
  if (!moving) { app.render(); return; }
  if (fiveBoxLocked(app, to)) {
    app.say(`This ROM uses Five-Box Mode: the game empties boxes 6–24 at its next save. Put Pokémon in boxes 1–5, or turn Five-Box Mode off in the ROM first.`, "warn");
    app.render();
    return;
  }
  if (to.area === "party" && to.index >= storage.partyCount) to = { ...to, index: storage.partyCount };
  const target = storage.get(to);
  const party = storage.party();
  if (from.area === "party" && to.area !== "party" && !moving.isEgg && (!target || target.isEgg) && party.filter((pk) => pk && !pk.isEgg).length <= 1) {
    app.say("The party needs at least one Pokémon that isn't an Egg.", "warn");
    app.render();
    return;
  }
  const label = target ? `Swapped ${nameOf(app, moving)} and ${nameOf(app, target)}` : `Moved ${nameOf(app, moving)} to ${place(app, to)}`;
  const changed = app.edit(label, [...blocksOf(from), ...blocksOf(to)], () => {
    if (from.area === "party" && to.area === "party") {
      const next = party.slice();
      next[to.index] = moving;
      next[from.index] = target;
      storage.setParty(next);
      return;
    }
    if (from.area === "party") {
      const next = party.slice();
      next[from.index] = target ? toParty(rom, target) : undefined;
      storage.set(to, toStored(moving));
      storage.setParty(next);
      return;
    }
    if (to.area === "party") {
      const next = party.slice();
      next[to.index] = toParty(rom, moving);
      storage.setParty(next);
      storage.set(from, target ? toStored(target) : undefined);
      return;
    }
    storage.set(to, toStored(moving));
    storage.set(from, target ? toStored(target) : undefined);
  });
  if (changed) {
    // Follow the Pokémon to where it landed (the party may have closed up).
    const landed = [...storage.all()].find(({ pk }) => pk.pid === moving.pid && pk.species === moving.species && pk.exp === moving.exp);
    s.sel = landed ? slotKey(landed.ref) : toKey;
    if (landed?.ref.area === "box") s.box = landed.ref.box;
    app.render();
  }
}

function dropInBox(app: SaveEditorApp, fromKey: string, box: number): void {
  const free = storageOf(app).box(box).findIndex((pk) => !pk);
  if (free < 0) { state(app).carry = undefined; app.say(`${storageOf(app).boxName(box) || `Box ${box + 1}`} is full.`, "warn"); app.render(); return; }
  drop(app, fromKey, slotKey({ area: "box", box, index: free }));
}

// ---------- Editing the selected Pokémon ----------

/** Applies a change to the selected Pokémon and writes it back (party stats refreshed). */
function change(app: SaveEditorApp, label: string, fn: (pk: Pk5) => void | string): void {
  const ref = parseSlotKey(state(app).sel);
  const storage = storageOf(app);
  const pk = storage.get(ref);
  if (!pk) return;
  app.edit(`${nameOf(app, pk)}: ${label}`, blocksOf(ref), () => {
    const note = fn(pk);
    if (pk.isParty) refreshPartyStats(app.rom!, pk);
    if (ref.area === "party") {
      const party = storage.party();
      party[ref.index] = pk;
      storage.setParty(party);
    } else storage.set(ref, pk);
    return note;
  });
}

function partyRuleBlocks(app: SaveEditorApp, ref: SlotRef, pk: Pk5): boolean {
  if (ref.area !== "party" || pk.isEgg) return false;
  return storageOf(app).party().filter((p) => p && !p.isEgg).length <= 1;
}

function setNickname(app: SaveEditorApp, pk: Pk5, value: string): void {
  const species = app.rom!.speciesName(pk.species);
  const clean = value.trim();
  if (!clean || clean === species) { pk.setNickname(species); pk.isNicknamed = false; }
  else { pk.setNickname(clean); pk.isNicknamed = true; }
}

// ---------- Rendering ----------

function slotHtml(app: SaveEditorApp, ref: SlotRef, pk: Pk5 | undefined, kind: "slot" | "plate"): string {
  const s = state(app);
  const key = slotKey(ref);
  const rom = app.rom!;
  const carrying = s.carry;
  const classes = [kind === "slot" ? "se-slot" : "se-plate", !carrying && s.sel === key ? "is-sel" : "", carrying === key ? "is-origin" : "",
    carrying && s.hover === key && carrying !== key ? "is-target" : "", pk && !pk.checksumValid ? "is-bad" : "", !pk && kind === "plate" ? "-empty" : ""].filter(Boolean).join(" ");
  const carried = carrying && s.hover === key && carrying !== key ? storageOf(app).get(parseSlotKey(carrying)) : undefined;
  const label = pk ? `${nameOf(app, pk)}, level ${levelOf(rom, pk)}, ${place(app, ref)}` : `Empty, ${place(app, ref)}`;
  const icon = pk ? img(pokemonIcon(rom, pk.species, pk.form, pk.isEgg), "", "se-icon") : "";
  const lifted = carried ? img(pokemonIcon(rom, carried.species, carried.form, carried.isEgg), "", "se-icon -lifted") : "";
  const shiny = pk && pk.isShiny && !pk.isEgg ? '<span class="se-shiny" aria-hidden="true">★</span>' : "";
  if (kind === "slot") {
    return `<button type="button" class="${classes}" data-act="slot" data-arg="${key}" data-drag="slot" data-slot="${key}" draggable="${pk ? "true" : "false"}" aria-label="${h(label)}">${icon}${shiny}${lifted}</button>`;
  }
  if (!pk) return `<button type="button" class="${classes}" data-act="slot" data-arg="${key}" data-drag="slot" data-slot="${key}" draggable="false" aria-label="${h(label)}"><span class="se-plate-empty">Empty</span>${lifted}</button>`;
  const stats = pk.isParty ? pk.partyStats : statsOf(rom, pk);
  const hp = pk.isParty ? pk.currentHp : stats.hp;
  const pct = stats.hp ? Math.round((hp / stats.hp) * 100) : 0;
  const color = pct > 50 ? "var(--g5-mon)" : pct > 20 ? "var(--g5-bag)" : "var(--g5-fight)";
  const gender = pk.gender === 2 || pk.isEgg ? "" : img(genderIcon(rom, pk.gender === 1), pk.gender === 1 ? "Female" : "Male", "se-sex");
  const condition = pk.isParty && pk.status ? conditionIcon(app, pk.status) : "";
  return `<button type="button" class="${classes}" data-act="slot" data-arg="${key}" data-drag="slot" data-slot="${key}" draggable="true" aria-label="${h(label)}">
    ${icon}${pk.heldItem ? img(itemIcon(rom, pk.heldItem), rom.itemName(pk.heldItem), "se-plate-item") : ""}
    <span class="se-plate-text"><span class="se-plate-name">${h(nameOf(app, pk))}</span><span class="se-plate-sub">${gender}Lv ${levelOf(rom, pk)}${condition}</span></span>
    ${ref.area === "party" && !pk.isEgg ? `<span class="se-plate-hp"><span class="se-gauge"><span style="width:${pct}%;background:${color}"></span></span>${hp}/${stats.hp}</span>` : ""}
    ${shiny}${lifted}
  </button>`;
}

function conditionIcon(app: SaveEditorApp, status: number): string {
  const icon = status & 7 ? 3 : status & 0x80 ? 7 : status & 0x08 ? 4 : status & 0x10 ? 5 : status & 0x20 ? 2 : status & 0x40 ? 1 : -1;
  return icon < 0 ? "" : img(statusIcon(app.rom!, icon), "Condition", "se-cond");
}

function renderSide(app: SaveEditorApp): string {
  const s = state(app);
  const storage = storageOf(app);
  const list = s.side === "party" ? storage.party() : storage.battle();
  const area = s.side === "party" ? "party" : "battle";
  const plates = list.map((pk, index) => slotHtml(app, { area, box: 0, index }, pk, "plate")).join("");
  const note = s.side === "battle" && storage.battleBoxLocks ? "The game has locked this team." : "";
  return `<section class="se-col-side" aria-label="Party and Battle Box">
    ${tabs("side", [["party", "Party"], ["battle", "Battle Box"]], s.side, "Team")}
    <div class="fpanel"><div class="se-plates" data-drag="zone">${plates}</div>${note ? `<p class="se-side-note">${note}</p>` : ""}</div>
  </section>`;
}

function renderBox(app: SaveEditorApp): string {
  const s = state(app);
  const storage = storageOf(app);
  const box = storage.box(s.box);
  const used = box.filter(Boolean).length;
  const locked = owns(app.profile!, "fiveBox") && s.box >= FIVE_BOX;
  const minis = Array.from({ length: BOX_COUNT }, (_, b) => {
    const contents = storage.box(b);
    const dots = contents.map((pk) => `<span class="${pk ? "dot -on" : "dot"}"></span>`).join("");
    const target = s.carry && s.hover === `box:${b}`;
    const off = owns(app.profile!, "fiveBox") && b >= FIVE_BOX;
    return `<button type="button" class="se-mini${target ? " is-target" : ""}${off ? " -off" : ""}" data-act="box" data-arg="${b}" data-drag="box" data-box="${b}" aria-current="${b === s.box}" aria-label="${h(storage.boxName(b) || `Box ${b + 1}`)}, ${contents.filter(Boolean).length} of 30" title="${h(storage.boxName(b))}">
      <span class="se-dots" aria-hidden="true">${dots}</span><span class="se-mini-n">${b + 1}</span></button>`;
  }).join("");
  const carried = s.carry ? storageOf(app).get(parseSlotKey(s.carry)) : undefined;
  const status = carried
    ? `<div class="se-status -carry" role="status">${img(pokemonIcon(app.rom!, carried.species, carried.form, carried.isEgg), "", "se-icon")}<span>Moving ${h(nameOf(app, carried))} from ${h(place(app, parseSlotKey(s.carry!)))}. Choose a slot or a box to put it in.</span><button type="button" class="btn" data-act="cancel">Put it back</button></div>`
    : "";
  return `<section class="se-col-pc" aria-label="PC boxes">
    <div class="se-pc-head">
      <button type="button" class="btn -sq" data-act="box-step" data-arg="-1" aria-label="Previous box">◀</button>
      <input class="se-box-name" type="text" maxlength="8" value="${h(storage.boxName(s.box))}" data-act="box-name" aria-label="Box name">
      <button type="button" class="btn -sq" data-act="box-step" data-arg="1" aria-label="Next box">▶</button>
    </div>
    <p class="se-pc-meta"><span>Box <strong>${s.box + 1}</strong> of 24</span><span><strong>${used}</strong> of 30 slots used</span></p>
    ${locked ? `<p class="se-note -warn">Five-Box Mode: the game moves anything here into Box 5 and empties boxes 6–24 at its next save.</p>` : ""}
    <div class="se-box-wrap"><div class="se-box-grid">${box.map((pk, index) => slotHtml(app, { area: "box", box: s.box, index }, pk, "slot")).join("")}</div></div>
    <div class="se-boxes" aria-label="All boxes">${minis}</div>
    ${status}
  </section>`;
}

function renderEditor(app: SaveEditorApp): string {
  const s = state(app);
  const rom = app.rom!;
  const ref = parseSlotKey(s.sel);
  const pk = storageOf(app).get(ref);
  if (!pk) {
    return `<section class="se-col-ed" aria-label="Pokémon editor">
      <div class="se-ed-title"><h2>Empty slot</h2><p>${h(place(app, ref))}</p></div>
      <div class="fpanel se-empty-ed">
        <p>This slot is empty. Create a Pokémon here, import a .pk5 file, or drag a Pokémon onto the slot.</p>
        <div class="se-actions">
          <button type="button" class="btn -add -primary" data-act="create">Create a Pokémon</button>
          <button type="button" class="btn" data-act="import">Import .pk5</button>
          <button type="button" class="btn" data-act="paste"${s.clip ? "" : " disabled"}>Paste</button>
        </div>
      </div></section>`;
  }
  if (!pk.checksumValid) {
    return `<section class="se-col-ed" aria-label="Pokémon editor">
      <div class="se-ed-title"><h2>Damaged record</h2><p>${h(place(app, ref))}</p></div>
      <div class="fpanel se-empty-ed"><p>This record's checksum doesn't match its data, so the game treats it as a Bad Egg. The editor keeps it as it is. You can export it as a .pk5, or release it.</p>
      <div class="se-actions"><button type="button" class="btn" data-act="export-pk5">Export .pk5</button><button type="button" class="btn -remove" data-act="release">Release</button></div></div></section>`;
  }
  const female = pk.gender === 1;
  const sprite = pokemonSprite(rom, pk.isEgg ? 650 : pk.species, pk.isEgg ? 0 : pk.form, female, pk.isShiny);
  const ratio = rom.genderRatio(pk.species, pk.form);
  const speciesList: Array<[number, string]> = [];
  for (let id = 1; id < rom.speciesCount; id++) if (rom.isValidSpecies(id)) speciesList.push([id, `${rom.speciesName(id)} (${id})`]);
  const items: Array<[number, string]> = [[0, "No item"]];
  for (let id = 1; id < rom.itemCount; id++) if (rom.knownItem(id)) items.push([id, rom.itemName(id)]);
  const forms = rom.formCount(pk.species);
  const header = `<div class="se-ed-head">
    <div class="se-portrait">${img(sprite, `${rom.speciesName(pk.species)}, front sprite`, "se-front")}</div>
    <div class="se-form">
      <label for="se-nick">Nickname</label><div class="v"><input id="se-nick" type="text" maxlength="10" data-act="nick" value="${h(pk.isNicknamed ? pk.nickname : "")}" placeholder="${h(rom.speciesName(pk.species))}"${pk.isEgg ? " disabled" : ""}></div>
      <label for="se-species">Species</label><div class="v"><select id="se-species" data-act="species">${options(speciesList, pk.species)}</select>
        <span class="se-types">${rom.types(pk.species, pk.form).map((t) => img(typeIcon(rom, t), rom.typeNames[t] ?? `Type ${t}`, "se-type")).join("")}</span></div>
      ${forms > 1 ? `<label for="se-form">Form</label><div class="v"><select id="se-form" data-act="form">${options(Array.from({ length: forms }, (_, i): [number, string] => [i, i ? `Form ${i}` : "Normal"]), pk.form)}</select></div>` : ""}
      <label for="se-level">Level</label><div class="v">${num("level", levelOf(rom, pk), 1, 100, "Level", ' id="se-level"')}
        <button type="button" class="btn -sq" data-act="gender" data-arg="0" aria-pressed="${pk.gender === 0}" aria-label="Male"${ratio === 254 || ratio === 255 ? " disabled" : ""}>${img(genderIcon(rom, false), "Male", "se-sex")}</button>
        <button type="button" class="btn -sq" data-act="gender" data-arg="1" aria-pressed="${pk.gender === 1}" aria-label="Female"${ratio === 0 || ratio === 255 ? " disabled" : ""}>${img(genderIcon(rom, true), "Female", "se-sex")}</button>
        <button type="button" class="btn" data-act="shiny" aria-pressed="${pk.isShiny}"><span aria-hidden="true" class="se-star">★</span>Shiny</button></div>
      <label for="se-item">Held item</label><div class="v">${pk.heldItem ? img(itemIcon(rom, pk.heldItem), "", "se-item") : ""}<select id="se-item" data-act="item">${options(items, pk.heldItem)}</select></div>
      <label for="se-ball">Ball</label><div class="v">${img(itemIcon(rom, ballItem(pk.ball)), "", "se-item")}<select id="se-ball" data-act="ball">${options(BALLS.map(([id, item]): [number, string] => [id, rom.itemName(item)]), pk.ball)}</select></div>
    </div>
  </div>`;
  const actions = `<div class="se-actions">
    <button type="button" class="btn -primary" data-act="move">Move</button>
    <button type="button" class="btn" data-act="copy">Copy</button>
    <button type="button" class="btn" data-act="paste"${s.clip ? "" : " disabled"}>Paste over</button>
    <button type="button" class="btn" data-act="export-pk5">Export .pk5</button>
    <button type="button" class="btn" data-act="import">Import .pk5</button>
    <button type="button" class="btn -remove" data-act="release"${partyRuleBlocks(app, ref, pk) ? " disabled" : ""}>Release</button>
  </div>`;
  const panel = { main: mainTab, met: metTab, stats: statsTab, moves: movesTab, marks: marksTab, ot: otTab }[s.tab](app, pk, ref);
  return `<section class="se-col-ed" aria-label="Pokémon editor">
    <div class="se-ed-title"><h2>${h(nameOf(app, pk))}</h2><p>${h(place(app, ref))}</p></div>
    ${header}${actions}
    ${tabs("tab", TABS, s.tab, "Pokémon data")}
    <div class="fpanel se-tabpanel" role="tabpanel">${panel}</div>
  </section>`;
}

// ---------- Ability slots ----------
// The game works a Pokémon's ability out again whenever it evolves or changes form, from its slot (pokebw2
// poke_tool.c setAbilityForForm): the hidden-ability flag (0x42 bit 0), else one PID bit picks first or second (bit 16,
// or bit 0 for a Pokémon from a game before Black and White), and only when the species has a second ability.
// Training Items' Ability Capsule and Patch also save the chosen slot in the record (0xD5 first, 0xD6 second, 0xD7
// hidden: at 0x86 in v3, at 0x43 in v2); when that marker is there it wins (runtime/item-expansion/training/items.c
// refreshAbility). Setting the ability sets all of these together, so the choice survives evolution. Flipping either
// PID bit never changes whether a Pokémon is shiny.
const SLOT_MARKERS = [0xd5, 0xd6, 0xd7];
const VERSION_WHITE = 20;
const pidAbilityBit = (pk: Pk5): number => (pk.originGame < VERSION_WHITE ? 0x1 : 0x10000);

/** The byte Training Items keeps the slot in, when the editor may write it (v2's byte is also Battle Counters' KOs). */
function markerByte(app: SaveEditorApp): number | undefined {
  const profile = app.profile!;
  const training = profile.features.trainingItems;
  if (training.status !== "owned") return undefined;
  if (Number(training.version) >= 3) return 0x86;
  return profile.features.battleCounters.status === "owned" ? undefined : 0x43;
}

/** The slot (1 first, 2 second, 3 hidden) the game will use, and where that comes from. */
function abilitySlot(app: SaveEditorApp, pk: Pk5): { slot: number; marker: boolean } {
  const at = markerByte(app);
  const marker = at === undefined ? -1 : SLOT_MARKERS.indexOf(pk.data[at]);
  if (marker >= 0) return { slot: marker + 1, marker: true };
  const second = app.rom!.abilities(pk.species, pk.form)[1];
  return { slot: pk.hiddenAbility ? 3 : second && (pk.pid & pidAbilityBit(pk)) ? 2 : 1, marker: false };
}

/** Sets the ability slot everywhere the game reads it; the ability falls back to the first as the runtime's does. */
function setAbilitySlot(app: SaveEditorApp, pk: Pk5, slot: number): void {
  const abilities = app.rom!.abilities(pk.species, pk.form);
  pk.hiddenAbility = slot === 3 && Boolean(abilities[2]);
  const bit = pidAbilityBit(pk);
  if (slot !== 3) pk.pid = (slot === 2 ? pk.pid | bit : pk.pid & ~bit) >>> 0;
  pk.ability = abilities[slot - 1] || abilities[0] || abilities[1] || pk.ability;
  const at = markerByte(app);
  if (at !== undefined && SLOT_MARKERS.includes(pk.data[at])) pk.data[at] = SLOT_MARKERS[slot - 1];
}

/** The ability the record's slot gives this species and form. */
function slotAbility(app: SaveEditorApp, pk: Pk5): number {
  const abilities = app.rom!.abilities(pk.species, pk.form);
  return abilities[abilitySlot(app, pk).slot - 1] || abilities[0];
}

/**
 * The ability menu: the species' own abilities by slot, then every other ability. The record keeps the ability in one
 * byte (0x15), so any ability with an ID up to 255 can be given; choosing one leaves the slot as it is.
 */
/** As setAbilitySlot, keeping an ability given by hand. */
function setAbilitySlotKeeping(app: SaveEditorApp, pk: Pk5, slot: number, keep: boolean): void {
  const ability = pk.ability;
  setAbilitySlot(app, pk, slot);
  if (keep) pk.ability = ability;
}

function abilitySelect(app: SaveEditorApp, pk: Pk5): string {
  const rom = app.rom!;
  const [a1, a2, a3] = rom.abilities(pk.species, pk.form);
  const own: Array<[string, string]> = [["1", `${rom.abilityName(a1)} (first)`]];
  if (a2) own.push(["2", `${rom.abilityName(a2)} (second)`]);
  if (a3) own.push(["3", `${rom.abilityName(a3)} (hidden)`]);
  const value = pk.ability === slotAbility(app, pk) ? String(abilitySlot(app, pk).slot) : `id:${pk.ability}`;
  const others: Array<[string, string]> = [];
  for (let id = 1; id < Math.min(256, Math.max(rom.abilityCount, pk.ability + 1)); id++) {
    const name = rom.abilityName(id);
    if (!name.trim() || name === "-" || /^Ability \d+$/u.test(name) && id !== pk.ability) continue;
    others.push([`id:${id}`, name]);
  }
  others.sort((a, b) => a[1].localeCompare(b[1]));
  const opt = ([v, label]: [string, string]) => `<option value="${h(v)}"${v === value ? " selected" : ""}>${h(label)}</option>`;
  return `<select id="se-ability" data-act="ability"><optgroup label="${h(rom.speciesName(pk.species))}'s abilities">${own.map(opt).join("")}</optgroup><optgroup label="Any ability">${others.map(opt).join("")}</optgroup></select>`;
}

function mainTab(app: SaveEditorApp, pk: Pk5, ref: SlotRef): string {
  const rom = app.rom!;
  const level = levelOf(rom, pk);
  const next = level < 100 ? expForLevel(rom, pk, level + 1) - pk.exp : 0;
  const custom = pk.ability !== slotAbility(app, pk);
  const profile = app.profile!;
  const extensions: string[] = [];
  const training = profile.features.trainingItems;
  const markerAt = markerByte(app);
  if (training.status === "owned" && markerAt === undefined && SLOT_MARKERS.includes(pk.data[0x43])) {
    // v2's slot byte is also the low byte of Battle Counters' KOs, so a marker-like value there may be a KO count.
    extensions.push(`<span class="lab">Ability Capsule</span><div class="v"><span class="se-muted">Byte 0x43 may hold an Ability Capsule or Patch choice (${["first", "second", "hidden"][SLOT_MARKERS.indexOf(pk.data[0x43])]} ability), or it may be the KO count. It's left as it is.</span></div>`);
  }
  if (profile.features.battleCounters.status === "owned") {
    const split = pk.data[0x43] | (pk.data[0x5e] << 8);
    const kos = split || u16(pk.data, 0x64);
    const sharedLow = training.status === "owned" && Number(training.version) < 3;
    extensions.push(`<span class="lab">Battle Counters</span><div class="v">
      <label class="se-inline">KOs ${num("counter", kos, 0, 65535, "KOs", sharedLow ? " disabled" : "", "ko")}</label>
      <label class="se-inline">Brought ${num("counter", u16(pk.data, 0x44), 0, 65535, "Times brought", "", "brought")}</label>
      <label class="se-inline">Used ${num("counter", u16(pk.data, 0x46), 0, 65535, "Times used", "", "used")}</label></div>`);
  }
  if (profile.features.following.status === "owned") {
    const claims = u16(pk.data, 0x66);
    extensions.push(`<span class="lab">Following gifts</span><div class="v se-gifts">${Array.from({ length: 10 }, (_, i) => check("gift", (claims & (1 << i)) !== 0, `Gift ${i + 1}`, "", String(i))).join("")}<span class="se-hint">Gifts this Pokémon has already given while following</span></div>`);
  }
  const strain = pk.pokerusStrain, days = pk.pokerusDays;
  return `<h3 class="bar">Identity</h3>
    <div class="se-form">
      <label for="se-pid">PID</label><div class="v"><input id="se-pid" class="mono" type="text" maxlength="8" data-act="pid" value="${pk.pid.toString(16).toUpperCase().padStart(8, "0")}" style="flex:0 1 130px"><button type="button" class="btn" data-act="reroll">New PID</button><span class="se-hint">${pk.isShiny ? "Shiny with its trainer's IDs" : "Not shiny with its trainer's IDs"}</span></div>
      <label for="se-nature">Nature</label><div class="v"><select id="se-nature" data-act="nature">${options(NATURES.map((name, i): [number, string] => { const e = natureEffect(i); return [i, e ? `${name} (+${STAT_NAMES[STAT_ORDER[e.up]]} −${STAT_NAMES[STAT_ORDER[e.down]]})` : `${name} (no change)`]; }), pk.nature)}</select></div>
      <label for="se-ability">Ability</label><div class="v">${abilitySelect(app, pk)}${custom
        ? `<span class="se-hint">Not ${h(rom.speciesName(pk.species))}'s ${["first", "second", "hidden"][abilitySlot(app, pk).slot - 1]} ability. It keeps it until it evolves or changes form; then the game gives it ${h(rom.abilityName(slotAbility(app, pk)))}.</span>`
        : abilitySlot(app, pk).marker ? `<span class="se-hint">Chosen with an Ability Capsule or Patch; kept through evolution</span>` : ""}</div>
      <label for="se-exp">Exp. Points</label><div class="v">${num("exp", pk.exp, 0, 0xffffff, "Exp. Points", ' id="se-exp" style="width:120px"')}<span class="se-hint">${level >= 100 ? "Level 100" : `${next.toLocaleString("en-US")} to level ${level + 1}`}</span></div>
      <label for="se-friend">Friendship</label><div class="v">${num("friend", pk.friendship, 0, 255, "Friendship", ' id="se-friend"')}${pk.isEgg ? '<span class="se-hint">For an Egg, the steps left to hatch</span>' : ""}</div>
      <label for="se-lang">Language</label><div class="v"><select id="se-lang" data-act="lang">${options(LANGUAGES, pk.language)}</select></div>
    </div>
    ${ref.area === "party" ? `<h3 class="bar">In the party</h3><div class="se-form">
      <label for="se-hp">Current HP</label><div class="v">${num("hp", pk.currentHp, 0, pk.partyStats.hp, "Current HP", ' id="se-hp"')}<span class="se-hint">of ${pk.partyStats.hp}</span></div>
      <label for="se-status">Condition</label><div class="v"><select id="se-status" data-act="status">${options(CONDITIONS.map(({ value, name }): [number, string] => [value, profile.features.frostbite.status === "owned" && value === 0x20 ? "Frostbite" : name]), pk.status)}</select></div>
    </div>` : ""}
    <h3 class="bar">Pokérus and flags</h3>
    <div class="se-form">
      <label for="se-strain">Pokérus</label><div class="v"><select id="se-strain" data-act="pokerus">${options([[0, "None"], ...Array.from({ length: 15 }, (_, i): [number, string] => [i + 1, `Strain ${i + 1}`])], strain)}</select>
        <label class="se-inline">Days left ${num("pokerus-days", days, 0, 15, "Days left", strain ? "" : " disabled")}</label><span class="se-hint">${!strain ? "" : days ? "Infected" : "Cured"}</span></div>
      <span class="lab">Flags</span><div class="v se-wrap">${check("egg", pk.isEgg, "Egg")}${check("fateful", pk.fateful, "Fateful encounter")}${check("ns", pk.nsPokemon, "N’s Pokémon")}</div>
    </div>
    ${extensions.length ? `<h3 class="bar">Pokeweb patches</h3><div class="se-form">${extensions.join("")}</div>` : ""}`;
}

function metTab(app: SaveEditorApp, pk: Pk5): string {
  const rom = app.rom!;
  const places = rom.locationOptions();
  const hatched = pk.eggLocation !== 0;
  return `<h3 class="bar">Where it was met</h3>
    <div class="se-form">
      <label for="se-game">Origin game</label><div class="v"><select id="se-game" data-act="origin">${options(ORIGIN_GAMES, pk.originGame)}</select></div>
      <label for="se-metloc">Location</label><div class="v"><select id="se-metloc" data-act="met-loc">${options(places, pk.metLocation)}</select></div>
      <label for="se-metlv">Level met</label><div class="v">${num("met-level", pk.metLevel, 0, 100, "Level met", ' id="se-metlv"')}<span class="se-hint">0 for a Pokémon that hatched</span></div>
      <label for="se-metdate">Date met</label><div class="v"><input id="se-metdate" type="date" data-act="met-date" value="${pk.date(0x7b)}" min="2000-01-01" max="2099-12-31"></div>
    </div>
    <h3 class="bar">Egg</h3>
    <div class="se-form">
      <label for="se-eggloc">Egg received</label><div class="v"><select id="se-eggloc" data-act="egg-loc">${options([[0, "Not from an Egg"], ...places], pk.eggLocation)}</select></div>
      <label for="se-eggdate">Date received</label><div class="v"><input id="se-eggdate" type="date" data-act="egg-date" value="${pk.date(0x78)}"${hatched ? "" : " disabled"}></div>
    </div>`;
}

function statsTab(app: SaveEditorApp, pk: Pk5, ref: SlotRef): string {
  const rom = app.rom!;
  const stats = pk.isParty ? pk.partyStats : statsOf(rom, pk);
  const base = rom.baseStats(pk.species, pk.form);
  const ivs = pk.ivs, evs = pk.evs;
  const effect = natureEffect(pk.nature);
  const total = STAT_ORDER.reduce((sum, key) => sum + evs[key], 0);
  const power = hiddenPower(pk);
  const rows = STAT_ORDER.map((key, i) => {
    const cls = effect?.up === i ? "up" : effect?.down === i ? "down" : "";
    const arrow = effect?.up === i ? " ▲" : effect?.down === i ? " ▼" : "";
    return `<tr><th scope="row" class="${cls}">${STAT_NAMES[key]}${arrow}</th><td>${base[i]}</td>
      <td>${num("iv", ivs[key], 0, 31, `${STAT_NAMES[key]} IV`, "", key)}</td>
      <td>${num("ev", evs[key], 0, 255, `${STAT_NAMES[key]} EV`, "", key)}</td>
      <td class="se-stat ${cls}">${stats[key]}</td>
      <td><span class="se-stat-gauge"><span style="width:${Math.min(100, Math.round(stats[key] / (i === 0 ? 4.5 : 4)))}%"></span></span></td></tr>`;
  }).join("");
  return `<table class="se-stats"><thead><tr><th scope="col">Stat</th><th scope="col">Base</th><th scope="col">IV</th><th scope="col">EV</th><th scope="col">Value</th><th scope="col"><span class="visually-hidden">Bar</span></th></tr></thead><tbody>${rows}</tbody></table>
    <div class="se-stat-foot">
      <span class="${total > 510 ? "se-over" : ""}">EV total <strong>${total}</strong> of 510</span>
      <span class="se-inline">Hidden Power ${img(typeIcon(rom, power.type), rom.typeNames[power.type] ?? "", "se-type")} ${power.power}</span>
      <span>Characteristic: ${h(characteristic(pk))}</span>
    </div>
    <div class="se-actions"><button type="button" class="btn" data-act="max-ivs">Set all IVs to 31</button><button type="button" class="btn" data-act="clear-evs">Clear EVs</button></div>
    <p class="se-hint">${ref.area === "party" ? "Party Pokémon keep their stats in the save. The editor works them out again from these values whenever you change them." : "Boxed Pokémon store no stats; the game works them out when it takes them out of the box."}</p>`;
}

function movesTab(app: SaveEditorApp, pk: Pk5): string {
  const rom = app.rom!;
  const moves: Array<[number, string]> = [[0, "No move"]];
  for (let id = 1; id < rom.moveCount; id++) { const name = rom.moveName(id); if (!/^Move \d+$/u.test(name)) moves.push([id, name]); }
  moves.sort((a, b) => (a[0] === 0 ? -1 : b[0] === 0 ? 1 : a[1].localeCompare(b[1])));
  const list = moves.map(([id, name]): [number, string] => [id, name]);
  const rows = [0, 1, 2, 3].map((slot) => {
    const id = pk.move(slot);
    const info = rom.move(id);
    const ups = pk.ppUps(slot);
    const max = maxPp(rom, id, ups);
    return `<div class="se-move${info ? "" : " -none"}">
      <select data-act="move-id" data-arg="${slot}" aria-label="Move ${slot + 1}">${options(list, id)}</select>
      ${info ? `${img(typeIcon(rom, info.type), rom.typeNames[info.type] ?? "", "se-type")}${img(categoryIcon(rom, info.category), ["Physical", "Special", "Status"][info.category] ?? "", "se-cat")}` : ""}
      <div class="se-move-meta">
        <span>Power ${info && info.power > 1 ? info.power : "—"}</span><span>Accuracy ${info && info.accuracy <= 100 && info.accuracy > 0 ? info.accuracy : "—"}</span>
        <label class="se-inline">PP ${num("pp", Math.min(pk.pp(slot), Math.max(max, pk.pp(slot))), 0, Math.max(max, 1), `Move ${slot + 1} PP`, "", String(slot))} of ${max}</label>
        <label class="se-inline">PP Ups <select data-act="pp-ups" data-arg="${slot}" aria-label="Move ${slot + 1} PP Ups">${options([[0, "0"], [1, "1"], [2, "2"], [3, "3"]], ups)}</select></label>
      </div></div>`;
  }).join("");
  return `<div class="se-moves">${rows}</div><div class="se-actions"><button type="button" class="btn" data-act="restore-pp">Restore all PP</button></div>`;
}

function marksTab(_app: SaveEditorApp, pk: Pk5): string {
  const marks = MARKINGS.map((name, i) => `<button type="button" class="btn -sq" data-act="mark" data-arg="${i}" aria-pressed="${(pk.markings & (1 << i)) !== 0}" aria-label="${name}">${["●", "▲", "■", "♥", "★", "◆"][i]}</button>`).join("");
  const words = RIBBONS.map((word, w) => {
    const owned = word.names.filter((_, bit) => pk.ribbon(w, bit)).length;
    return `<h4 class="se-sub">${["Sinnoh and events", "Hoenn and battle", "Sinnoh contests"][w]} <span class="se-muted">${owned} of ${word.names.length}</span></h4>
      <div class="se-ribbons">${word.names.map((name, bit) => check("ribbon", pk.ribbon(w, bit), name, "", `${w}:${bit}`)).join("")}</div>`;
  }).join("");
  const contest = ["Cool", "Beauty", "Cute", "Smart", "Tough", "Sheen"].map((name, i) => `<label class="se-inline">${name} ${num("contest", pk.contest[i], 0, 255, name, "", String(i))}</label>`).join("");
  return `<h3 class="bar">Markings</h3><div class="se-marks">${marks}</div>
    <h3 class="bar">Ribbons</h3>${words}
    <h3 class="bar">Contest stats</h3><div class="v se-wrap">${contest}</div>`;
}

function otTab(app: SaveEditorApp, pk: Pk5): string {
  const trainer = new Trainer(app.doc!);
  const own = pk.otName === trainer.name && pk.tid === trainer.tid && pk.sid === trainer.sid;
  return `<h3 class="bar">Original trainer</h3>
    <div class="se-form">
      <label for="se-ot">Name</label><div class="v"><input id="se-ot" type="text" maxlength="7" data-act="ot-name" value="${h(pk.otName)}" style="flex:0 1 200px"></div>
      <span class="lab">Gender</span><div class="v">
        <button type="button" class="btn -sq" data-act="ot-gender" data-arg="0" aria-pressed="${!pk.otFemale}" aria-label="Male trainer">${img(genderIcon(app.rom!, false), "Male", "se-sex")}</button>
        <button type="button" class="btn -sq" data-act="ot-gender" data-arg="1" aria-pressed="${pk.otFemale}" aria-label="Female trainer">${img(genderIcon(app.rom!, true), "Female", "se-sex")}</button></div>
      <label for="se-tid">ID No.</label><div class="v">${num("tid", pk.tid, 0, 65535, "ID No.", ' id="se-tid" style="width:96px"')}</div>
      <label for="se-sid">Secret ID</label><div class="v">${num("sid", pk.sid, 0, 65535, "Secret ID", ' id="se-sid" style="width:96px"')}</div>
    </div>
    <div class="se-actions"><button type="button" class="btn" data-act="use-save-ot"${own ? " disabled" : ""}>Use this save's trainer</button>
</div>`;
}

function render(app: SaveEditorApp): string {
  const s = state(app);
  if (s.box >= BOX_COUNT) s.box = 0;
  return `<div class="se-pokemon${s.carry ? " -carrying" : ""}">${renderSide(app)}${renderBox(app)}${renderEditor(app)}</div>`;
}

// ---------- Events ----------

async function importPk5(app: SaveEditorApp): Promise<void> {
  const file = await pickFile(".pk5,.pkm,.bin");
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  let pk: Pk5 | undefined;
  if (bytes.length === PK5_STORED_SIZE || bytes.length === PK5_PARTY_SIZE) {
    const plain = new Pk5(bytes.slice());
    pk = plain.checksumValid && plain.species ? plain : new Pk5(decryptPk5(bytes));
    if (!pk.checksumValid) pk = undefined;
  }
  if (!pk || !app.rom!.isValidSpecies(pk.species)) {
    app.say(`${file.name} isn't a Generation 5 Pokémon this ROM has (a .pk5 is 136 or 220 bytes).`, "error");
    app.render();
    return;
  }
  putInSelected(app, pk, `Imported ${file.name}`);
}

function putInSelected(app: SaveEditorApp, pk: Pk5, label: string): void {
  const s = state(app);
  let ref = parseSlotKey(s.sel);
  const storage = storageOf(app);
  if (fiveBoxLocked(app, ref)) { app.say("This ROM uses Five-Box Mode. Put Pokémon in boxes 1–5.", "warn"); app.render(); return; }
  if (ref.area === "party" && ref.index >= storage.partyCount) ref = { ...ref, index: storage.partyCount };
  app.edit(`${label} into ${place(app, ref)}`, blocksOf(ref), () => {
    if (ref.area === "party") {
      const party = storage.party();
      party[ref.index] = toParty(app.rom!, pk);
      storage.setParty(party);
    } else storage.set(ref, toStored(pk));
  });
  s.sel = slotKey(ref);
  app.render();
}

function handle(app: SaveEditorApp, action: string, el: HTMLElement, event: Event): void {
  const s = state(app);
  const rom = app.rom!;
  const value = (el as HTMLInputElement).value;
  const checked = (el as HTMLInputElement).checked;
  const arg = el.dataset.arg ?? "";
  switch (action) {
    case "side": s.side = arg as State["side"]; app.render(); return;
    case "tab": s.tab = arg as Tab; app.render(); return;
    case "slot":
      if (s.carry) { drop(app, s.carry, arg); return; }
      s.sel = arg;
      app.message = "";
      app.render();
      return;
    case "box":
      if (s.carry) { dropInBox(app, s.carry, Number(arg)); return; }
      s.box = Number(arg);
      app.render();
      return;
    case "box-step": s.box = (s.box + Number(arg) + BOX_COUNT) % BOX_COUNT; app.render(); return;
    case "box-name": app.edit(`Renamed box ${s.box + 1}`, [BLOCKS.boxMain], () => storageOf(app).setBoxName(s.box, value.slice(0, 8))); return;
    case "cancel": s.carry = undefined; s.hover = undefined; app.render(); return;
    case "move": s.carry = s.sel; app.say("Choose where to put it."); app.render(); return;
    case "copy": { const pk = storageOf(app).get(parseSlotKey(s.sel)); if (pk) { s.clip = pk.clone(); app.say(`Copied ${nameOf(app, pk)}. Select a slot and choose Paste.`); app.render(); } return; }
    case "paste": if (s.clip) putInSelected(app, s.clip.clone(), `Pasted ${nameOf(app, s.clip)}`); return;
    case "import": void importPk5(app); return;
    case "export-pk5": {
      const pk = storageOf(app).get(parseSlotKey(s.sel));
      if (pk) download(`${nameOf(app, pk).replace(/[\\/:*?"<>|]/gu, "")}.pk5`, toStored(pk).data);
      return;
    }
    case "release": {
      const ref = parseSlotKey(s.sel);
      const pk = storageOf(app).get(ref);
      if (!pk) return;
      if (partyRuleBlocks(app, ref, pk)) { app.say("The party needs at least one Pokémon that isn't an Egg.", "warn"); app.render(); return; }
      if (!window.confirm(`Release ${nameOf(app, pk)}? You can undo this until you export.`)) return;
      app.edit(`Released ${nameOf(app, pk)}`, blocksOf(ref), () => storageOf(app).set(ref, undefined));
      return;
    }
    case "create": {
      const ref = parseSlotKey(s.sel);
      const trainer = new Trainer(app.doc!);
      const first = Array.from({ length: rom.speciesCount }, (_, i) => i).find((id) => rom.isValidSpecies(id)) ?? 1;
      const pk = newPokemon(rom, { species: first, level: 5, trainer: { name: trainer.name, tid: trainer.tid, sid: trainer.sid, female: trainer.female }, version: trainer.version, party: ref.area === "party" });
      putInSelected(app, pk, `Created ${rom.speciesName(first)}`);
      return;
    }
    // Header and tabs.
    case "nick": change(app, "nickname", (pk) => setNickname(app, pk, value)); return;
    case "species": change(app, "species", (pk) => {
      const wasNamed = pk.isNicknamed;
      pk.species = Number(value);
      if (pk.form >= rom.formCount(pk.species)) pk.form = 0;
      if (!wasNamed && !pk.isEgg) pk.setNickname(rom.speciesName(pk.species));
      // The ability follows its slot, as it would at evolution; an ability given by hand stays.
      const custom = pk.ability !== slotAbility(app, pk);
      setAbilitySlotKeeping(app, pk, abilitySlot(app, pk).slot, custom);
      return `Changed the species to ${rom.speciesName(pk.species)}. Moves, level, experience and the ability slot were kept.`;
    }); return;
    case "form": change(app, "form", (pk) => {
      const { slot } = abilitySlot(app, pk);
      const custom = pk.ability !== slotAbility(app, pk);
      pk.form = Number(value);
      setAbilitySlotKeeping(app, pk, slot, custom);
    }); return;
    case "level": change(app, "level", (pk) => { pk.exp = expForLevel(rom, pk, clampInt(value, 1, 100)); if (pk.isParty) pk.level = clampInt(value, 1, 100); }); return;
    case "exp": change(app, "experience", (pk) => { pk.exp = clampInt(value, 0, 0xffffff); if (pk.isParty) pk.level = levelFromExp(rom, pk, pk.exp); }); return;
    case "gender": change(app, "gender", (pk) => { pk.gender = Number(arg); }); return;
    case "shiny": change(app, "shininess", (pk) => { pk.pid = rerollPid(pk, !pk.isShiny); }); return;
    case "reroll": change(app, "PID", (pk) => { pk.pid = rerollPid(pk, pk.isShiny); }); return;
    case "pid": {
      const text = value.trim();
      if (!/^[0-9a-f]{1,8}$/iu.test(text)) { app.say("A PID is up to 8 hexadecimal digits.", "warn"); app.render(); return; }
      change(app, "PID", (pk) => { pk.pid = parseInt(text, 16) >>> 0; });
      return;
    }
    case "item": change(app, "held item", (pk) => { pk.heldItem = Number(value); }); return;
    case "ball": change(app, "ball", (pk) => { pk.ball = Number(value); }); return;
    case "nature": change(app, "nature", (pk) => { pk.nature = Number(value); }); return;
    case "ability": change(app, "ability", (pk) => {
      // Any ability: only the ability byte changes; the slot stays, for evolution.
      if (value.startsWith("id:")) { pk.ability = clampInt(value.slice(3), 0, 255); return; }
      setAbilitySlot(app, pk, Number(value));
    }); return;
    case "friend": change(app, "friendship", (pk) => { pk.friendship = clampInt(value, 0, 255); }); return;
    case "lang": change(app, "language", (pk) => { pk.language = Number(value); }); return;
    case "hp": change(app, "HP", (pk) => { pk.currentHp = clampInt(value, 0, pk.partyStats.hp); }); return;
    case "status": change(app, "condition", (pk) => { pk.status = Number(value); }); return;
    case "pokerus": change(app, "Pokérus", (pk) => { const strain = Number(value); pk.setPokerus(strain, strain ? pk.pokerusDays || (strain % 4) + 1 : 0); }); return;
    case "pokerus-days": change(app, "Pokérus days", (pk) => { pk.setPokerus(pk.pokerusStrain, clampInt(value, 0, 15)); }); return;
    case "egg": change(app, checked ? "made an Egg" : "hatched", (pk) => { pk.isEgg = checked; }); return;
    case "fateful": change(app, "fateful encounter", (pk) => { pk.fateful = checked; }); return;
    case "ns": change(app, "N's Pokémon", (pk) => { pk.nsPokemon = checked; }); return;
    case "counter": change(app, "Battle Counters", (pk) => {
      const v = clampInt(value, 0, 65535);
      if (arg === "ko") { pk.data[0x43] = v & 0xff; pk.data[0x5e] = v >> 8; if (!v) put16(pk.data, 0x64, 0); }
      else put16(pk.data, arg === "brought" ? 0x44 : 0x46, v);
    }); return;
    case "gift": change(app, "Following gifts", (pk) => { const claims = u16(pk.data, 0x66); put16(pk.data, 0x66, checked ? claims | (1 << Number(arg)) : claims & ~(1 << Number(arg))); }); return;
    case "origin": change(app, "origin game", (pk) => { pk.originGame = Number(value); }); return;
    case "met-loc": change(app, "met location", (pk) => { pk.metLocation = Number(value); }); return;
    case "met-level": change(app, "level met", (pk) => { pk.metLevel = clampInt(value, 0, 100); }); return;
    case "met-date": change(app, "date met", (pk) => pk.setDate(0x7b, value)); return;
    case "egg-loc": change(app, "Egg location", (pk) => { pk.eggLocation = Number(value); if (!pk.eggLocation) pk.setDate(0x78, ""); }); return;
    case "egg-date": change(app, "Egg date", (pk) => pk.setDate(0x78, value)); return;
    case "iv": change(app, `${STAT_NAMES[arg as StatKey]} IV`, (pk) => pk.setIv(arg as StatKey, clampInt(value, 0, 31))); return;
    case "ev": change(app, `${STAT_NAMES[arg as StatKey]} EV`, (pk) => pk.setEv(arg as StatKey, clampInt(value, 0, 255))); return;
    case "max-ivs": change(app, "IVs set to 31", (pk) => STAT_ORDER.forEach((k) => pk.setIv(k, 31))); return;
    case "clear-evs": change(app, "EVs cleared", (pk) => STAT_ORDER.forEach((k) => pk.setEv(k, 0))); return;
    case "move-id": change(app, `move ${Number(arg) + 1}`, (pk) => { const slot = Number(arg); pk.setMove(slot, Number(value)); pk.setPp(slot, maxPp(rom, Number(value), pk.ppUps(slot))); }); return;
    case "pp": change(app, "PP", (pk) => { const slot = Number(arg); pk.setPp(slot, clampInt(value, 0, Math.max(1, maxPp(rom, pk.move(slot), pk.ppUps(slot))))); }); return;
    case "pp-ups": change(app, "PP Ups", (pk) => { const slot = Number(arg); pk.setPpUps(slot, Number(value)); pk.setPp(slot, maxPp(rom, pk.move(slot), pk.ppUps(slot))); }); return;
    case "restore-pp": change(app, "PP restored", (pk) => { for (let slot = 0; slot < 4; slot++) pk.setPp(slot, maxPp(rom, pk.move(slot), pk.ppUps(slot))); }); return;
    case "mark": change(app, "markings", (pk) => { pk.markings ^= 1 << Number(arg); }); return;
    case "ribbon": change(app, "ribbons", (pk) => { const [w, bit] = arg.split(":").map(Number); pk.setRibbon(w, bit, checked); }); return;
    case "contest": change(app, "contest stats", (pk) => pk.setContest(Number(arg), clampInt(value, 0, 255))); return;
    case "ot-name": change(app, "original trainer", (pk) => pk.setOtName(value.trim())); return;
    case "ot-gender": change(app, "trainer gender", (pk) => { pk.otFemale = arg === "1"; }); return;
    case "tid": change(app, "ID No.", (pk) => { pk.tid = clampInt(value, 0, 65535); }); return;
    case "sid": change(app, "Secret ID", (pk) => { pk.sid = clampInt(value, 0, 65535); }); return;
    case "use-save-ot": change(app, "original trainer", (pk) => {
      const trainer = new Trainer(app.doc!);
      pk.setOtName(trainer.name); pk.tid = trainer.tid; pk.sid = trainer.sid; pk.otFemale = trainer.female;
    }); return;
    default: void event;
  }
}

/**
 * HTML drag and drop. The page isn't re-rendered while a drag is under way (replacing the dragged element would cancel
 * the drag in some browsers); the origin and the slot under the pointer are marked with classes instead.
 */
function drag(app: SaveEditorApp, type: string, el: HTMLElement, event: DragEvent): void {
  const s = state(app);
  const slot = el?.dataset?.slot;
  const box = el?.dataset?.box;
  const mark = (target: HTMLElement | undefined): void => {
    app.root.querySelectorAll(".is-target").forEach((node) => node.classList.remove("is-target"));
    target?.classList.add("is-target");
  };
  if (type === "dragstart" && slot) {
    if (!storageOf(app).get(parseSlotKey(slot))) { event.preventDefault(); return; }
    event.dataTransfer?.setData("text/plain", slot);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    s.carry = slot;
    el.classList.add("is-origin");
    return;
  }
  if (!s.carry) return;
  const over = slot !== undefined || box !== undefined;
  if (type === "dragover" && over) { event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = "move"; return; }
  if (type === "dragenter" && over) { mark(slot === s.carry ? undefined : el); return; }
  if (type === "drop") {
    event.preventDefault();
    const from = s.carry;
    if (slot) drop(app, from, slot);
    else if (box !== undefined) dropInBox(app, from, Number(box));
    return;
  }
  if (type === "dragend") { s.carry = undefined; s.hover = undefined; app.render(); }
}

function key(app: SaveEditorApp, event: KeyboardEvent): void {
  const s = state(app);
  if (event.key === "Escape" && s.carry) { s.carry = undefined; s.hover = undefined; app.render(); }
}

export const pokemonView: SectionView = { render, handle, drag, key };
export { TEAM_SLOTS, BOX_SLOTS };
