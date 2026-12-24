import { buildGroundItemScriptMap, GROUND_ITEM_SCRIPT_FIRST, GROUND_ITEM_SCRIPT_LAST } from "./docGeneratorModel";
import { parseHeaders } from "./headerModel";
import { getMartCount, getMartRecord } from "./martGrottoModel";
import { evolutionSlotCount, getPokemonCount, getPokemonExportRecord, getPokemonSummaryRecord, isPokemonPersonalRecord, usesWhite2UpgradePokemonData } from "./pokemonModel";
import { findPokemonPersonalFormOwner, pokemonSpeciesLabel } from "./pokemonLabels";
import { isAddedSpecies } from "./speciesExpansionIds";
import { getTrainerCount } from "./trainerModel";
import type { ProjectState } from "./projectStore";
import { decodeRecord } from "./projectStore";
import { bankText, normalizeName, titleCase, type MsMove } from "./mastersheetDocument";
import { cleanDisplayText } from "./text";
import { EFFECT_CATEGORIES, PROPERTIES, STATS, TARGETS } from "./constants";
import effectsText from "../assets/data/effects.txt?raw";
import resultEffectsText from "../assets/data/result_effects.txt?raw";

/** The editor's labels for a move's battle effect and added effect (moveItemModel.ts reads the same files). */
const MOVE_EFFECTS = effectsText.split(/\r?\n/u).filter((line) => line.length > 0);
// Line index is the effect's ID; every ID keeps its line.
const RESULT_EFFECTS = resultEffectsText.trimEnd().split(/\r?\n/u);

/**
 * Details for the viewer's side drawer, read from the ROM on demand: a Pokémon's abilities, evolutions and level-up
 * moves, and the descriptions of moves, abilities and items. Plain data, like the document.
 */

type DescriptionBanks = { moves?: number; abilities?: number; items?: number };

/** Message banks holding descriptions. Black / White 1 only has a verified ability bank so far. */
function descriptionBanks(project: ProjectState): DescriptionBanks {
  if (project.session.baseRom === "BW2") return { moves: 402, abilities: 375, items: 63 };
  if (project.session.baseRom === "BW") return { abilities: 183 };
  return {};
}

export type MsAbilityDetail = { name: string; description: string };

/** A personal record as the viewer shows it: the species and form it is (for sprites and icons) and its name. */
export type MsPokemonRef = { personalId: number; species: number; form: number; name: string };

/** One Mega Evolution route: what changes into what, and what it takes ("Holds Venusaurite", "Knows Dragon Ascent"). */
export type MsMegaEvolution = { from: MsPokemonRef; to: MsPokemonRef; trigger: string };

export type MsPokemonDetail = MsPokemonRef & {
  types: string[];
  stats: { hp: number; atk: number; def: number; spa: number; spd: number; spe: number };
  abilities: Array<MsAbilityDetail & { hidden: boolean }>;
  height: number;
  weight: number;
  catchRate: number;
  genderRatio: number;
  eggGroups: string[];
  evolutions: Array<{ targetId: number; target: string; method: string; species: number; form: number }>;
  /** Routes from this Pokémon to its Mega forms, and, for a Mega form, the routes into it. */
  megaEvolutions: MsMegaEvolution[];
  megaEvolvesFrom: MsMegaEvolution[];
  learnset: Array<{ level: number; move: MsMove }>;
};

const NAME_PLACEHOLDER = /^(?:-|\?+)$/u;
/** Universal stone classes (megaEvolutionModel): 1 Megite, 2 X, 3 Y, 4 Z, 5 G. */
const MEGA_CLASS_SUFFIX = ["", "", "-X", "-Y", "-Z", "-G"];
const megaSuffix = (megaClass: number | undefined) => MEGA_CLASS_SUFFIX[megaClass ?? 0] ?? "";

function bankPokemonName(project: ProjectState, personalId: number): string {
  const name = cleanDisplayText(String(project.texts.banks.pokedex?.[personalId] ?? "")).trim();
  return NAME_PLACEHOLDER.test(name) ? "" : name;
}

/**
 * The species and form of a personal record, and its name. A form is often left with its species' name (or none) in
 * the name bank, so a form without a name of its own is named from the Mega route that leads to it ("Venusaur-Mega"),
 * else from the editor's form labels ("Rotom-Heat").
 */
export function mastersheetPokemonRef(project: ProjectState, personalId: number): MsPokemonRef {
  const owner = findPokemonPersonalFormOwner(project, personalId);
  if (!owner) return { personalId, species: personalId, form: 0, name: bankPokemonName(project, personalId) || `#${personalId}` };
  const { speciesId: species, formIndex: form } = owner;
  const own = bankPokemonName(project, personalId);
  const base = bankPokemonName(project, species) || cleanDisplayText(pokemonSpeciesLabel(project, species));
  const named = (name: string) => ({ personalId, species, form, name });
  // Trust the bank only for a name written for the form ("Venusaur-Mega", "Mega Venusaur"): the slots past 649 also
  // hold retail's leftovers ("Egg" at Deoxys' forms) and copies of the species' name.
  if (own && normalizeName(own) !== normalizeName(base) && normalizeName(own).includes(normalizeName(base))) return named(own);
  const mega = project.codeInjection?.megaEvolution;
  const packaged = mega?.content?.forms.find((entry) => entry.species === species && entry.form === form)?.name;
  if (packaged) return named(packaged);
  const itemRoutes = (mega?.routes ?? []).filter((route) => route.species === species && !route.moveTrigger);
  const route = itemRoutes.find((candidate) => candidate.targetForm === form);
  if (route) {
    const name = `${base}-Mega${megaSuffix(route.megaClass)}`;
    // Two Megas of one species with nothing in the table to tell them apart (no X / Y class).
    const shared = itemRoutes.some((other) => other.targetForm !== form && megaSuffix(other.megaClass) === megaSuffix(route.megaClass));
    return named(shared ? `${name} (form ${form})` : name);
  }
  return named(cleanDisplayText(pokemonSpeciesLabel(project, personalId)));
}

/**
 * The personal records the dex lists: the species, their forms, and records an evolution leads to. Retail's Egg and
 * Pokéstar Studios records, and form records no species points at (left behind when a form was re-added), are not
 * Pokémon a player can meet. White 2 Upgrade numbers its added species past 649 without form owners, so there every
 * named record is listed, as before.
 */
export function mastersheetDexPokemonIds(project: ProjectState): number[] {
  // Forms are named from their species, so they count even past the end of the name bank (retail's ends at 686).
  const count = getPokemonCount(project);
  const everyNamed = usesWhite2UpgradePokemonData(project);
  const listed = new Set<number>();
  for (let id = 1; id < count; id++) {
    if (!isPokemonPersonalRecord(project, id)) continue;
    const species = id < 650 || isAddedSpecies(project, id);
    if (species ? bankPokemonName(project, id) : everyNamed ? bankPokemonName(project, id) : findPokemonPersonalFormOwner(project, id)) listed.add(id);
  }
  // A record only an evolution leads to (a hack's species past 649) is still one you can get.
  const slots = evolutionSlotCount(project);
  for (const id of [...listed]) {
    if (!project.narcs.evolutions?.rawFiles[id]) continue;
    const raw = decodeRecord(project, "evolutions", id).raw ?? {};
    for (let slot = 0; slot < slots; slot++) {
      const target = Number(raw[`target_${slot}`] ?? 0);
      if (target > 0 && target < count && Number(raw[`method_${slot}`] ?? 0) > 0 && isPokemonPersonalRecord(project, target)) listed.add(target);
    }
  }
  return [...listed].sort((a, b) => a - b);
}

/** The personal record of a species' form: forms after the first live at form_id + form - 1. */
function formPersonalId(project: ProjectState, species: number, form: number): number | undefined {
  if (form <= 0) return species;
  try {
    const raw = decodeRecord(project, "personal", species).raw ?? {};
    const first = Number(raw.form_id ?? 0);
    return first > 0 && form < Math.max(1, Number(raw.num_forms ?? 1)) ? first + form - 1 : undefined;
  } catch {
    return undefined;
  }
}

/** The ROM's Mega Evolution routes that start or end at this personal record. */
export function mastersheetMegaEvolutions(project: ProjectState, personalId: number): { into: MsMegaEvolution[]; from: MsMegaEvolution[] } {
  const config = project.codeInjection?.megaEvolution;
  if (!config?.routes.length) return { into: [], from: [] };
  const { routes, universalStones } = config;
  const self = mastersheetPokemonRef(project, personalId);
  const items = project.texts.banks.items ?? [];
  const itemName = (id: number) => cleanDisplayText(String(items[id] ?? `Item ${id}`));
  const describe = (route: (typeof routes)[number]): MsMegaEvolution | undefined => {
    const fromId = formPersonalId(project, route.species, route.sourceForm);
    const toId = formPersonalId(project, route.species, route.targetForm);
    if (fromId === undefined || toId === undefined) return undefined;
    let trigger: string;
    if (route.moveTrigger) trigger = `Knows ${cleanDisplayText(String(project.texts.banks.moves?.[route.trigger] ?? `Move ${route.trigger}`))}`;
    else {
      const stones = [itemName(route.trigger)];
      // Megite, Megite X ... also trigger every route of their class.
      if (universalStones && route.megaClass) stones.push(itemName(universalStones + route.megaClass - 1));
      trigger = `Holds ${[...new Set(stones)].join(" or ")}`;
    }
    return { from: mastersheetPokemonRef(project, fromId), to: mastersheetPokemonRef(project, toId), trigger };
  };
  const pick = (match: (route: (typeof routes)[number]) => boolean) =>
    routes.filter(match).map(describe).filter((route): route is MsMegaEvolution => Boolean(route));
  const into = pick((route) => route.species === self.species && route.sourceForm === self.form);
  const from = self.form > 0 ? pick((route) => route.species === self.species && route.targetForm === self.form) : [];
  return { into, from };
}

export function getMastersheetPokemonDetail(project: ProjectState, personalId: number): MsPokemonDetail | undefined {
  let record;
  try {
    record = getPokemonExportRecord(project, personalId);
  } catch {
    return undefined;
  }
  const personal = record.personal;
  const abilityIds = [record.rawPersonal.ability_1, record.rawPersonal.ability_2, record.rawPersonal.ability_3].map((id) => Number(id ?? 0));
  const abilities = abilityIds
    .map((id, index) => ({ id, hidden: index === 2 }))
    .filter((entry, index) => entry.id > 0 && abilityIds.indexOf(entry.id) === index)
    .map((entry) => ({ hidden: entry.hidden, ...abilityById(project, entry.id) }));
  const eggGroups = [String(personal.egg_group_1 ?? ""), String(personal.egg_group_2 ?? "")].filter((group, index, all) => group && all.indexOf(group) === index);
  const ref = mastersheetPokemonRef(project, personalId);
  const mega = mastersheetMegaEvolutions(project, personalId);
  return {
    ...ref,
    name: ref.name.startsWith("#") ? cleanDisplayText(String(personal.name ?? ref.name)) : ref.name,
    types: [String(personal.type_1 ?? ""), String(personal.type_2 ?? "")].filter((type, index, all) => type && all.indexOf(type) === index),
    stats: {
      hp: Number(personal.base_hp ?? 0),
      atk: Number(personal.base_atk ?? 0),
      def: Number(personal.base_def ?? 0),
      spa: Number(personal.base_spatk ?? 0),
      spd: Number(personal.base_spdef ?? 0),
      spe: Number(personal.base_speed ?? 0),
    },
    abilities,
    height: Number(personal.height ?? 0) / 10,
    weight: Number(personal.weight ?? 0) / 10,
    catchRate: Number(personal.catchrate ?? 0),
    genderRatio: Number(record.rawPersonal.gender ?? 0),
    eggGroups,
    evolutions: record.evolutions
      .filter((evolution) => evolution.targetId > 0 && evolution.methodId > 0)
      .map((evolution) => {
        const target = mastersheetPokemonRef(project, evolution.targetId);
        return { targetId: evolution.targetId, target: target.name.startsWith("#") ? cleanDisplayText(String(evolution.target)) : target.name, method: evolutionText(evolution.method, evolution.param), species: target.species, form: target.form };
      }),
    megaEvolutions: mega.into,
    megaEvolvesFrom: mega.from,
    learnset: record.learnset
      .filter((entry) => entry.moveId > 0)
      .map((entry) => ({ level: entry.level, move: getMastersheetMove(project, entry.moveId) }))
      .filter((entry): entry is { level: number; move: MsMove } => Boolean(entry.move)),
  };
}

export function getMastersheetMove(project: ProjectState, id: number): MsMove | undefined {
  if (!project.narcs.moves || id <= 0 || id >= project.narcs.moves.fileCount) return undefined;
  const record = decodeRecord(project, "moves", id);
  const readable = record.readable ?? {};
  return {
    id,
    name: cleanDisplayText(String(project.texts.banks.moves?.[id] ?? readable.name ?? `Move ${id}`)),
    type: String(readable.type ?? ""),
    category: String(readable.category ?? ""),
    power: Number(readable.power ?? 0) || 0,
    accuracy: Number(readable.accuracy ?? 0) || 0,
    pp: Number(readable.pp ?? 0) || 0,
    priority: Number(record.raw?.priority ?? 0) << 24 >> 24,
  };
}

/** A stat change the move makes, with its chance (100 when it always happens). */
export type MsMoveStatChange = { stat: string; stages: number; chance: number };

export type MsMoveDetail = MsMove & {
  description: string;
  /** The battle effect the move runs (its AI sequence label), and the kind of effect it has. */
  effect: string;
  effectCategory: string;
  target: string;
  /** The added effect (Chance to burn, Binding effect…), and its chance; 0 when the move has none. */
  secondary: string;
  effectChance: number;
  statusTurns?: { min: number; max: number };
  statChanges: MsMoveStatChange[];
  flinch: number;
  critStage: number;
  /** Percent of the damage dealt that the user takes as recoil, or that it drains back as HP. */
  recoil: number;
  drain: number;
  /** Percent of the user's max HP the move restores. */
  healing: number;
  hits?: { min: number; max: number };
  /** The move's flags, in the game's bit order, as short labels. */
  flags: string[];
};

/** Labels for the move flags (constants.ts PROPERTIES, bit order). */
const MOVE_FLAG_LABELS: Record<string, string> = {
  contact: "Makes contact",
  requires_charge: "Charges first",
  recharge_turn: "Needs to recharge",
  blocked_by_protect: "Blocked by Protect",
  reflected_by_magic_coat: "Reflected by Magic Coat",
  stolen_by_snatch: "Stolen by Snatch",
  copied_by_mirror_move: "Copied by Mirror Move",
  punch_move: "Punch",
  sound_move: "Sound",
  grounded_by_gravity: "Fails under Gravity",
  defrosts_targets: "Thaws the user",
  "hits_non-adjacent_opponents": "Reaches non-adjacent foes",
  healing_move: "Healing",
  hits_through_substitute: "Bypasses Substitute",
};

export function getMastersheetMoveDetail(project: ProjectState, id: number): MsMoveDetail | undefined {
  const move = getMastersheetMove(project, id);
  if (!move) return undefined;
  const banks = descriptionBanks(project);
  // Read from the raw record, labelled with the editor's tables (moveItemModel.ts syncMoveReadable), without
  // pulling the editor's move code into the viewer.
  const raw = decodeRecord(project, "moves", id).raw ?? {};
  const number = (field: string) => Number(raw[field] ?? 0) || 0;
  const label = (table: readonly string[], value: number) => table[value] ?? "";
  // Signed: negative is recoil, positive drains.
  const recoilByte = number("recoil") << 24 >> 24;
  const resultEffect = number("result_effect");
  // 0xFFFF hands the added effect to the move's own battle effect (Tri Attack, Telekinesis, Smack Down), which the
  // Effect row already describes.
  const secondary = resultEffect === 0xffff ? "" : label(RESULT_EFFECTS, resultEffect);
  const statChanges: MsMoveStatChange[] = [1, 2, 3]
    .map((n) => ({ stat: label(STATS, number(`stat_${n}`)), stages: number(`magnitude_${n}`) << 24 >> 24, chance: number(`stat_chance_${n}`) }))
    .filter((change) => change.stat && change.stat !== "None" && change.stages !== 0)
    .map((change) => ({ ...change, chance: change.chance || 100 }));
  const minTurns = number("min_turns"), maxTurns = number("max_turns");
  const minHits = number("hits") & 0x0f, maxHits = (number("hits") >> 4) & 0x0f;
  return {
    ...move,
    description: banks.moves === undefined ? "" : bankText(project, banks.moves, id),
    effect: label(MOVE_EFFECTS, number("effect")),
    effectCategory: label(EFFECT_CATEGORIES, number("effect_category")),
    target: label(TARGETS, number("target")),
    secondary: secondary === "None" ? "" : secondary,
    effectChance: number("effect_chance"),
    statusTurns: maxTurns > 0 ? { min: minTurns || maxTurns, max: maxTurns } : undefined,
    statChanges,
    flinch: number("flinch"),
    critStage: number("crit"),
    recoil: recoilByte < 0 ? -recoilByte : 0,
    drain: recoilByte > 0 ? recoilByte : 0,
    healing: number("healing"),
    hits: maxHits > 1 ? { min: minHits || maxHits, max: maxHits } : undefined,
    flags: PROPERTIES.filter((_, bit) => (number("properties") >> bit) & 1).map((field) => MOVE_FLAG_LABELS[field] ?? field),
  };
}

/** By name, for abilities shown by name only (trainer Pokémon). Prefer IDs: hacks rename abilities. */
export function getMastersheetAbilityDetail(project: ProjectState, name: string): MsAbilityDetail | undefined {
  const names = project.texts.banks.abilities ?? [];
  const key = normalizeName(name);
  const id = names.findIndex((candidate) => normalizeName(String(candidate ?? "")) === key);
  return id > 0 ? abilityById(project, id) : undefined;
}

function abilityById(project: ProjectState, id: number): MsAbilityDetail {
  const banks = descriptionBanks(project);
  return { name: titleCase(String(project.texts.banks.abilities?.[id] ?? `Ability ${id}`)), description: banks.abilities === undefined ? "" : bankText(project, banks.abilities, id) };
}

export type MsItemDetail = { id: number; name: string; description: string };

export function getMastersheetItemDetail(project: ProjectState, id: number): MsItemDetail | undefined {
  const name = project.texts.banks.items?.[id];
  if (name === undefined || id <= 0) return undefined;
  const banks = descriptionBanks(project);
  return { id, name: cleanDisplayText(String(name)), description: banks.items === undefined ? "" : bankText(project, banks.items, id) };
}

function evolutionText(method: string | number, param: string | number): string {
  const text = String(method);
  if (/level/iu.test(text) && Number(param) > 0) return `Level ${param}`;
  if (param !== "" && param !== 0 && String(param) !== "None") return `${text}: ${param}`;
  return text;
}

export type MsItemSourceKind = "ground" | "wild" | "reward" | "mart";

/** Where an item can be found, by method. `zoneName` / `personalId` / `trainerId` let the viewer link to the sheet. */
export type MsItemSource = {
  kind: MsItemSourceKind;
  place: string;
  zoneName?: string;
  personalId?: number;
  trainerId?: number;
  /** How many of this source there are, e.g. two item balls on one route. */
  count: number;
};

export const ITEM_SOURCE_LABELS: Record<MsItemSourceKind, string> = {
  ground: "On the ground",
  wild: "Held by wild Pokémon",
  reward: "Trainer rewards",
  mart: "Poké Marts",
};

/**
 * Every source of every item, read once from the ROM: the same sources as the doc generators' item locations
 * (enrichItemLocations), kept structured.
 * - Ground items: overworld NPCs running item scripts 7000–7799, which give the item named in the global item script
 * - Wild held items: personal data item slots
 * - Trainer rewards: trainer data
 * - Mart stock: mart data
 * A source the ROM can't be read for is skipped, not fatal.
 */
/** Items lying on the ground (Poké Ball NPCs), by the overworld file that places them. */
export function getGroundItemsByOverworld(project: ProjectState): Map<number, number[]> {
  const byOverworld = new Map<number, number[]>();
  if (!project.narcs.overworlds || !project.narcs.scripts) return byOverworld;
  let scriptMap: Map<number, number>;
  try {
    scriptMap = buildGroundItemScriptMap(project);
  } catch {
    return byOverworld;
  }
  for (let overworldId = 0; overworldId < project.narcs.overworlds.fileCount; overworldId += 1) {
    let raw;
    try {
      raw = decodeRecord(project, "overworlds", overworldId).raw;
    } catch {
      continue;
    }
    if (!raw) continue;
    for (let npc = 0; npc < Number(raw.npc_count ?? 0); npc += 1) {
      const scriptId = Number(raw[`npc_${npc}_script_id`] ?? 0);
      if (scriptId < GROUND_ITEM_SCRIPT_FIRST || scriptId > GROUND_ITEM_SCRIPT_LAST) continue;
      const itemId = scriptMap.get(scriptId);
      if (itemId !== undefined && itemId > 0) byOverworld.set(overworldId, [...(byOverworld.get(overworldId) ?? []), itemId]);
    }
  }
  return byOverworld;
}

export function getMastersheetItemSources(project: ProjectState): Map<number, MsItemSource[]> {
  const sources = new Map<number, MsItemSource[]>();
  const add = (itemId: number, source: Omit<MsItemSource, "count">) => {
    if (!(itemId > 0)) return;
    const list = sources.get(itemId) ?? [];
    const same = list.find((entry) => entry.kind === source.kind && entry.place === source.place);
    if (same) {
      if (source.kind === "ground") same.count += 1;
    } else {
      list.push({ ...source, count: 1 });
    }
    sources.set(itemId, list);
  };
  const attempt = (read: () => void) => {
    try {
      read();
    } catch {
      // Missing archives (or a hack's unusual layout) leave that source out.
    }
  };

  attempt(() => {
    if (!project.narcs.overworlds || !project.narcs.scripts) return;
    const scriptMap = buildGroundItemScriptMap(project);
    project.headers ??= parseHeaders(project);
    const zoneByOverworld = new Map<number, string>();
    for (let rowId = 1; rowId <= project.headers.count; rowId += 1) {
      const row = project.headers.rows[rowId];
      const overworldId = Number(row?.overworlds_id ?? row?.map_id);
      if (row && !zoneByOverworld.has(overworldId)) zoneByOverworld.set(overworldId, cleanDisplayText(String(row.location_name ?? "")));
    }
    for (let overworldId = 0; overworldId < project.narcs.overworlds.fileCount; overworldId += 1) {
      const raw = decodeRecord(project, "overworlds", overworldId).raw;
      if (!raw) continue;
      const zoneName = zoneByOverworld.get(overworldId) || `Overworld ${overworldId}`;
      for (let npc = 0; npc < Number(raw.npc_count ?? 0); npc += 1) {
        const scriptId = Number(raw[`npc_${npc}_script_id`] ?? 0);
        if (scriptId < GROUND_ITEM_SCRIPT_FIRST || scriptId > GROUND_ITEM_SCRIPT_LAST) continue;
        const itemId = scriptMap.get(scriptId);
        if (itemId !== undefined) add(itemId, { kind: "ground", place: zoneName, zoneName });
      }
    }
  });

  attempt(() => {
    if (!project.narcs.personal) return;
    for (let personalId = 1; personalId < getPokemonCount(project); personalId += 1) {
      if (!isPokemonPersonalRecord(project, personalId)) continue;
      const record = getPokemonSummaryRecord(project, personalId);
      const name = cleanDisplayText(String(project.texts.banks.pokedex?.[personalId] ?? record.personal.name ?? `#${personalId}`));
      for (const field of ["item_1", "item_2", "item_3"]) add(Number(record.rawPersonal[field] ?? 0), { kind: "wild", place: name, personalId });
    }
  });

  attempt(() => {
    if (!project.narcs.trdata) return;
    for (let trainerId = 0; trainerId < getTrainerCount(project); trainerId += 1) {
      const trainer = decodeRecord(project, "trdata", trainerId);
      if (!trainer.raw) continue;
      const itemId = Number(trainer.raw.reward_item ?? 0);
      if (!(itemId > 0)) continue;
      const className = String(project.texts.banks.tr_classes?.[Number(trainer.raw.class)] ?? trainer.readable?.class ?? "");
      const name = String(project.texts.banks.tr_names?.[trainerId] ?? trainer.readable?.name ?? "");
      add(itemId, { kind: "reward", place: cleanDisplayText(`${className} ${name}`.trim()) || `Trainer ${trainerId}`, trainerId });
    }
  });

  attempt(() => {
    if (!project.narcs.marts) return;
    for (let martId = 0; martId < getMartCount(project); martId += 1) {
      const mart = getMartRecord(project, martId);
      const place = cleanDisplayText(String(mart.readable.name ?? `Mart ${martId}`));
      for (let slot = 0; slot < 20; slot += 1) add(Number(mart.raw[`item_${slot}`] ?? 0), { kind: "mart", place });
    }
  });

  return sources;
}
