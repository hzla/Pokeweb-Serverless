import { typeNamesForProject } from "./constants";
import {
  MASTERSHEET_BUNDLE_FORMAT,
  MASTERSHEET_BUNDLE_VERSION,
  type BaseStats,
  type BundleAbilitySlot,
  type BundleEncounterGroup,
  type BundleEncounterTable,
  type BundleGame,
  type BundleItem,
  type BundleMegaEvolution,
  type BundleMove,
  type BundlePartyMon,
  type BundlePokemon,
  type BundleSplit,
  type BundleTrainer,
  type MastersheetBundle,
} from "../../packages/mastersheet/src/bundle";
import { buildMastersheetDocument, createMastersheetCatalog, normalizeName, type MastersheetDocument, type MsEncounterTable, type MsPartyMon, type MsSplit, type MsTrainer } from "./mastersheetDocument";
import {
  getMastersheetAbilityById,
  getMastersheetItemDetail,
  getMastersheetItemSources,
  getMastersheetMoveDetail,
  getMastersheetPokemonDetail,
  mastersheetDexPokemonIds,
  mastersheetPartyMega,
  mastersheetPokemonRef,
  type MsAbilityDetail,
  type MsMoveDetail,
  type MsPokemonDetail,
} from "./mastersheetDetails";
import { findPokemonPersonalFormOwner } from "./pokemonLabels";
import type { ProjectState } from "./projectStore";
import { cleanDisplayText } from "./text";
import { vanillaMove, vanillaPokemonStats, type VanillaData } from "./vanillaWhite2Stats";

/**
 * Builds the mastersheet bundle from a ROM and a sheet: everything the viewer shows, resolved into one plain object
 * the renderer (packages/mastersheet) can draw without the ROM. The bundle's types, and what reads and writes it, are
 * the renderer's; docs/mastersheet-bundle.md describes every field and what other games put in them.
 */
export * from "../../packages/mastersheet/src/bundle";
// Which images a bundle needs is the renderer's to say: it asks for them.
export { mastersheetBundleAssetKeys } from "../../packages/mastersheet/src/assetKeys";

export type MastersheetBundleOptions = {
  /** The document already built (the viewer keeps one); otherwise it is built from `markdown` or the project's sheet. */
  document?: MastersheetDocument;
  markdown?: string;
  /** Vanilla White 2's numbers (loadVanillaWhite2Stats), to record what a BW2 hack changed. */
  vanilla?: VanillaData;
};

/** Keeps a bundle in step with a sheet being edited. */
export type MastersheetBundleBuilder = {
  /** The bundle for this document: the sheet's parts redone, the game's data kept, plus whatever the sheet newly points at. */
  build(doc: MastersheetDocument): MastersheetBundle;
  /** Records what a BW2 hack changed from vanilla White 2, in what's read already and what's read later. */
  setVanilla(vanilla: VanillaData): void;
};

const SEASON_LABELS: Record<string, string> = { spring: "Spring", summer: "Summer", fall: "Autumn", winter: "Winter" };
const ABILITY_SLOTS: BundleAbilitySlot[] = [1, 2, "hidden"];
const NAME_PLACEHOLDER = /^(?:-|\?+)$/u;

/** Builds the bundle for a project: about a second on a full hack, most of it the document the viewer builds anyway. */
export function buildMastersheetBundle(project: ProjectState, options: MastersheetBundleOptions = {}): MastersheetBundle {
  const doc = options.document ?? buildMastersheetDocument(project, options.markdown);
  return createMastersheetBundleBuilder(project, { vanilla: options.vanilla }).build(doc);
}

/**
 * Reads the game's data once (every wild table, every Pokémon the dex lists or a wild table, an item or an evolution
 * leads to, every named move, ability and item: 0.4 s on Radiant Chrome), then turns each document into a bundle in a
 * millisecond or two, so the viewer's editor can rebuild it while the author types. The ROM doesn't change while the
 * viewer has it open, so nothing read goes stale.
 */
export function createMastersheetBundleBuilder(project: ProjectState, options: { vanilla?: VanillaData } = {}): MastersheetBundleBuilder {
  let vanilla = options.vanilla;
  const generation = project.session.generation === "gen4" ? 4 : 5;
  const game: BundleGame = {
    base: project.session.baseRom,
    generation,
    // Gen 4 split physical and special by move; Gen 5 added hidden abilities
    rules: { categoryBy: "move", abilitySlots: generation >= 5 ? [1, 2, "hidden"] : [1, 2] },
  };
  const types = typeNamesForProject(project).map((name, id) => ({ id, name: cleanDisplayText(name) }));

  // every wild table a zone uses; a table only the sheet shows is added when it does
  const catalog = createMastersheetCatalog(project);
  const encounters: Record<number, BundleEncounterTable> = {};
  for (const tableId of catalog.wildTableIds()) {
    const table = catalog.encounter(tableId);
    if (table) encounters[tableId] = bundleEncounterTable(table);
  }

  const moves: Record<number, BundleMove> = {};
  const abilities: Record<number, MsAbilityDetail> = {};
  const items: Record<number, BundleItem> = {};
  const pokemon: Record<number, BundlePokemon> = {};
  const megaEvolutions: BundleMegaEvolution[] = [];
  const itemSources = getMastersheetItemSources(project);

  const addMove = (id: number) => {
    if (moves[id]) return;
    const move = getMastersheetMoveDetail(project, id);
    if (move) moves[id] = bundleMove(move, vanilla);
  };
  const addAbility = (id: number) => {
    if (!abilities[id]) abilities[id] = getMastersheetAbilityById(project, id);
  };
  const addItem = (id: number) => {
    if (items[id]) return;
    const item = getMastersheetItemDetail(project, id);
    if (item) items[id] = { name: item.name, description: item.description, sources: itemSources.get(id) ?? [] };
  };
  /** Pokémon, and whatever their evolutions and Megas lead to, with the moves and abilities they have. */
  const addPokemon = (ids: Iterable<number>) => {
    const queued = new Set([...ids].filter((id) => !pokemon[id]));
    const queue = [...queued];
    for (let index = 0; index < queue.length; index++) {
      const personalId = queue[index]!;
      const detail = getMastersheetPokemonDetail(project, personalId);
      if (!detail) continue;
      const mon = bundlePokemon(project, detail, vanilla);
      pokemon[personalId] = mon;
      for (const [, moveId] of mon.learnset) addMove(moveId);
      for (const ability of mon.abilities) addAbility(ability.id);
      const leadsTo = [
        ...detail.evolutions.map((evolution) => evolution.targetId),
        ...detail.megaEvolutions.flatMap((route) => [route.from.personalId, route.to.personalId]),
        ...detail.megaEvolvesFrom.flatMap((route) => [route.from.personalId, route.to.personalId]),
      ];
      for (const id of leadsTo) {
        if (pokemon[id] || queued.has(id)) continue;
        queued.add(id);
        queue.push(id);
      }
      for (const route of detail.megaEvolutions) {
        const known = megaEvolutions.some((entry) => entry.from === route.from.personalId && entry.to === route.to.personalId && entry.trigger === route.trigger);
        if (!known) megaEvolutions.push({ from: route.from.personalId, to: route.to.personalId, trigger: route.trigger });
      }
    }
  };

  // what the dex lists: every named move, item and ability
  const dexMoves: number[] = [];
  const moveCount = project.narcs.moves?.fileCount ?? 0;
  for (let id = 1; id < moveCount; id++) {
    if (!isNamed(project.texts.banks.moves?.[id])) continue;
    addMove(id);
    if (moves[id]) dexMoves.push(id);
  }
  const dexAbilities: number[] = [];
  (project.texts.banks.abilities ?? []).forEach((name, id) => {
    if (id === 0 || !isNamed(name)) return;
    addAbility(id);
    dexAbilities.push(id);
  });
  const dexItems: number[] = [];
  (project.texts.banks.items ?? []).forEach((name, id) => {
    if (id === 0 || !isNamed(name)) return;
    addItem(id);
    if (items[id]) dexItems.push(id);
  });

  // Pokémon: the dex's, every wild slot, and the wild Pokémon that hold items (the item drawer links to them)
  const dexBase = mastersheetDexPokemonIds(project);
  const wild = Object.values(encounters).flatMap((table) => table.groups.flatMap((group) => group.slots.map((slot) => slot.personalId)));
  const holders = [...itemSources.values()].flatMap((list) => list.flatMap((source) => (source.personalId === undefined ? [] : [source.personalId])));
  addPokemon([...dexBase, ...wild, ...holders]);
  /** Records the dex can list: a form named only by its number ("#912") isn't one. */
  const listable = new Map<number, boolean>();
  const isListable = (id: number) => {
    let known = listable.get(id);
    if (known === undefined) {
      const name = mastersheetPokemonRef(project, id).name;
      known = Boolean(name.trim()) && !name.startsWith("#");
      listable.set(id, known);
    }
    return known;
  };

  const abilityIdByName = new Map<string, number>();
  (project.texts.banks.abilities ?? []).forEach((name, id) => {
    const key = normalizeName(String(name ?? ""));
    if (id > 0 && key && !abilityIdByName.has(key)) abilityIdByName.set(key, id);
  });

  let last: { doc: MastersheetDocument; vanilla?: VanillaData; bundle: MastersheetBundle } | undefined;

  return {
    build(doc) {
      if (last?.doc === doc && last.vanilla === vanilla) return last.bundle;
      // a table no zone uses can still be on a page
      for (const id of Object.keys(doc.encounters).map(Number)) {
        if (!encounters[id]) encounters[id] = bundleEncounterTable(doc.encounters[id]!);
      }
      const trainers: Record<number, BundleTrainer> = {};
      for (const trainer of Object.values(doc.trainers)) {
        trainers[trainer.id] = { ...trainer, party: trainer.party.map((mon) => bundlePartyMon(project, mon, abilityIdByName)) };
      }
      const sheetPokemon = new Set(Object.keys(doc.pokemon).map(Number));
      for (const trainer of Object.values(trainers)) {
        for (const mon of trainer.party) {
          sheetPokemon.add(mon.personalId);
          for (const moveId of mon.moves) addMove(moveId);
          if (mon.item?.id !== undefined) addItem(mon.item.id);
        }
      }
      for (const page of doc.pages) {
        for (const block of page.blocks) {
          if (block.kind !== "gifts") continue;
          for (const entry of block.entries) if (entry.personalId !== undefined) sheetPokemon.add(entry.personalId);
        }
      }
      addPokemon(sheetPokemon);
      // records a trainer or table in this sheet uses are listed even if nothing else leads to them
      const dexPokemon = [...new Set([...dexBase, ...Object.keys(doc.pokemon).map(Number)])]
        .filter((id) => pokemon[id] && isListable(id))
        .sort((a, b) => a - b);
      const bundle: MastersheetBundle = {
        format: MASTERSHEET_BUNDLE_FORMAT,
        version: MASTERSHEET_BUNDLE_VERSION,
        game,
        sheet: { title: doc.title, splits: bundleSplits(project, doc.splits), pages: doc.pages },
        trainers,
        encounters,
        pokemon,
        moves,
        abilities,
        items,
        types,
        megaEvolutions,
        dex: { pokemon: dexPokemon, moves: dexMoves, items: dexItems, abilities: dexAbilities },
        highlights: doc.highlights,
      };
      last = { doc, vanilla, bundle };
      return bundle;
    },
    setVanilla(next) {
      vanilla = next;
      for (const [id, mon] of Object.entries(pokemon)) {
        const was = vanillaStatsOf(project, next, Number(id));
        if (was && (Object.keys(was) as Array<keyof BaseStats>).some((stat) => was[stat] !== mon.stats[stat])) mon.vanilla = { stats: was };
        else delete mon.vanilla;
      }
      for (const [id, move] of Object.entries(moves)) moves[Number(id)] = bundleMove(move, next);
    },
  };
}

/** A sheet's splits; BW2's are the eight Gym Leaders in order, so the first eight wear their badge case portraits. */
export function bundleSplits(project: ProjectState, splits: MsSplit[]): BundleSplit[] {
  return splits.map((split, index) => (project.session.baseRom === "BW2" && index < 8 ? { ...split, leader: index } : split));
}

function isNamed(raw: unknown): boolean {
  const name = cleanDisplayText(String(raw ?? "")).trim();
  return name !== "" && !NAME_PLACEHOLDER.test(name);
}

function bundlePartyMon(project: ProjectState, mon: MsPartyMon, abilityIdByName: Map<string, number>): BundlePartyMon {
  const abilityId = abilityIdByName.get(normalizeName(mon.ability));
  const mega = mastersheetPartyMega(project, mon);
  return { ...mon, ...(abilityId === undefined ? {} : { abilityId }), ...(mega === undefined ? {} : { mega }), moves: mon.moves.map((move) => move.id) };
}

/**
 * The document keeps Gen 5's seasons around methods; the bundle has one group per method and season, so a game with
 * times of day or weather fits the same shape. A table that's the same all year has no season condition.
 */
function bundleEncounterTable(table: MsEncounterTable): BundleEncounterTable {
  const groups: BundleEncounterGroup[] = [];
  const seasonal = table.seasons.length > 1;
  for (const season of table.seasons) {
    const conditions = seasonal ? [{ kind: "season", label: SEASON_LABELS[season.season] ?? season.season }] : [];
    for (const method of season.methods) {
      groups.push({ enc_type: method.kind, label: method.label, rate: method.rate, conditions, slots: method.slots });
    }
  }
  return { id: table.id, name: table.name, zones: table.zones, groups };
}

function bundlePokemon(project: ProjectState, detail: MsPokemonDetail, vanilla: VanillaData | undefined): BundlePokemon {
  const { abilities, evolutions, learnset, megaEvolutions: _into, megaEvolvesFrom: _from, ...rest } = detail;
  const mon: BundlePokemon = {
    ...rest,
    abilities: abilities.map((ability, index) => ({ id: ability.id, slot: ability.hidden ? "hidden" : ABILITY_SLOTS[Math.min(index, 1)]! })),
    evolutions: evolutions.map((evolution) => ({ targetId: evolution.targetId, method: evolution.method })),
    learnset: learnset.map((entry) => [entry.level, entry.move.id]),
  };
  const was = vanilla && vanillaStatsOf(project, vanilla, detail.personalId);
  if (was && (Object.keys(was) as Array<keyof BaseStats>).some((stat) => was[stat] !== detail.stats[stat])) mon.vanilla = { stats: was };
  return mon;
}

/** Vanilla looks Pokémon up by their species' name and form number, since hacks move them to other IDs. */
function vanillaStatsOf(project: ProjectState, vanilla: VanillaData, personalId: number): BaseStats | undefined {
  const owner = findPokemonPersonalFormOwner(project, personalId) ?? { speciesId: personalId, formIndex: 0 };
  const name = String(project.texts.banks.pokedex?.[owner.speciesId] ?? "");
  return name ? vanillaPokemonStats(vanilla, name, owner.formIndex) : undefined;
}

function bundleMove(detail: MsMoveDetail | BundleMove, vanilla: VanillaData | undefined): BundleMove {
  const { vanilla: _before, ...move } = detail as BundleMove;
  const was = vanilla && vanillaMove(vanilla, move.name);
  if (!was || (was.power === move.power && was.accuracy === move.accuracy && was.pp === move.pp)) return move;
  return { ...move, vanilla: was };
}
