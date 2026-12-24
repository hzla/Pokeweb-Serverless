import { describe, expect, it, vi } from "vitest";
import type { MastersheetDocument, MsEncounterTable, MsTrainer } from "../pokeweb/mastersheetDocument";
import type { MsMoveDetail, MsPokemonDetail } from "../pokeweb/mastersheetDetails";
import type { ProjectState } from "../pokeweb/projectStore";

// A small sheet: Route 1 with a seasonal wild table, Youngster Joey, a gift Eevee and two item entries.
const seasonal: MsEncounterTable = {
  id: 5,
  name: "Route 1",
  zones: [{ zoneId: 30, name: "Route 2" }, { zoneId: 31, name: "Route 1" }],
  seasons: [
    { season: "spring", methods: [{ kind: "grass", label: "Grass", rate: 10, slots: [{ personalId: 16, species: 16, form: 0, name: "Pidgey", minLevel: 2, maxLevel: 4, chance: 100 }] }] },
    { season: "winter", methods: [{ kind: "grass", label: "Grass", rate: 5, slots: [{ personalId: 16, species: 16, form: 0, name: "Pidgey", minLevel: 3, maxLevel: 5, chance: 100 }] }] },
  ],
};
// Not on the sheet, and the same all year.
const offSheet: MsEncounterTable = {
  id: 6,
  name: "Route 3",
  zones: [{ zoneId: 40, name: "Route 3" }],
  seasons: [{ season: "spring", methods: [{ kind: "surf", label: "Surfing", rate: 4, slots: [{ personalId: 16, species: 16, form: 0, name: "Pidgey", minLevel: 20, maxLevel: 25, chance: 100 }] }] }],
};
const joey: MsTrainer = {
  id: 7,
  name: "Joey",
  className: "Youngster",
  classId: 3,
  battleType: "Singles",
  placements: [],
  party: [{ slot: 0, personalId: 1, species: 1, form: 0, name: "Bulbasaur", level: 5, gender: "Male", ivs: 0, nature: "Hardy", ability: "OVERGROW", moves: [{ id: 33, name: "Tackle" }] }],
};
const split = (id: string, title: string) => ({ id, title, pageIds: [], src: { start: 0, end: 1 }, headingLine: 0 });
const doc = {
  title: "Test Sheet",
  baseRom: "BW2",
  splits: [split("split-cheren", "Cheren"), split("split-roxie", "Roxie")],
  allSplits: [],
  pages: [{
    id: "route-1",
    kind: "area",
    title: "Route 1",
    zones: [],
    skips: [],
    src: { start: 0, end: 10 },
    blocks: [
      { kind: "encounter", tableId: 5, src: { start: 1, end: 2 } },
      { kind: "trainer", trainerId: 7, role: "mandatory", notes: [], src: { start: 2, end: 3 } },
      { kind: "gifts", title: "Gift", description: "", entries: [{ name: "Eevee", personalId: 133 }], src: { start: 3, end: 4 } },
      { kind: "items", title: "Items", description: "", entries: [{ name: "TM Fire", tmType: "Fire" }, { name: "Potion", itemId: 17 }], src: { start: 4, end: 5 } },
    ],
  }],
  trainers: { 7: joey },
  encounters: { 5: seasonal },
  pokemon: { 1: { personalId: 1 } },
  moves: {},
  highlights: { changed: { Tackle: 1 } },
  warnings: [],
  lineCount: 10,
} as unknown as MastersheetDocument;

const stats = (hp: number) => ({ hp, atk: 49, def: 49, spa: 65, spd: 65, spe: 45 });
const mon = (personalId: number, name: string, extra: Partial<MsPokemonDetail> = {}): MsPokemonDetail => ({
  personalId, species: personalId, form: 0, name, types: ["Grass"], stats: stats(45), abilities: [{ id: 65, hidden: false, name: "Overgrow", description: "" }],
  height: 0.7, weight: 6.9, catchRate: 45, genderRatio: 31, eggGroups: ["Monster"], evolutions: [], megaEvolutions: [], megaEvolvesFrom: [], learnset: [], ...extra,
});
const move = (id: number, name: string, power: number): MsMoveDetail => ({
  id, name, type: "Normal", category: "Physical", power, accuracy: 100, pp: 35, priority: 0, description: "", effect: "", effectCategory: "", target: "",
  secondary: "", effectChance: 0, statChanges: [], flinch: 0, critStage: 0, recoil: 0, drain: 0, healing: 0, flags: [],
});
const ref = (personalId: number, name: string, species = personalId, form = 0) => ({ personalId, species, form, name });
const details: Record<number, MsPokemonDetail> = {
  // Bulbasaur's HP is changed from vanilla's 45; it learns a move the ROM names "-".
  1: mon(1, "Bulbasaur", { stats: stats(50), evolutions: [{ targetId: 2, target: "Ivysaur", method: "Level 16", species: 2, form: 0 }], learnset: [{ level: 1, move: move(33, "Tackle", 50) }, { level: 7, move: move(10, "-", 10) }] }),
  2: mon(2, "Ivysaur", { evolutions: [{ targetId: 3, target: "Venusaur", method: "Level 32", species: 3, form: 0 }] }),
  // Only an evolution leads to Venusaur, and only its Mega route leads to the Mega form.
  3: mon(3, "Venusaur", { megaEvolutions: [{ from: ref(3, "Venusaur"), to: ref(900, "Venusaur-Mega", 3, 1), trigger: "Holds Venusaurite" }] }),
  900: mon(900, "Venusaur-Mega", { species: 3, form: 1, abilities: [{ id: 47, hidden: false, name: "Thick Fat", description: "" }], megaEvolvesFrom: [{ from: ref(3, "Venusaur"), to: ref(900, "Venusaur-Mega", 3, 1), trigger: "Holds Venusaurite" }] }),
  16: mon(16, "Pidgey", { types: ["Normal", "Flying"], abilities: [{ id: 51, hidden: false, name: "Keen Eye", description: "" }, { id: 145, hidden: true, name: "Big Pecks", description: "" }] }),
  133: mon(133, "Eevee", { types: ["Normal"] }),
  // A record the dex would list but the bank doesn't name: it's only "#150".
  150: mon(150, "Mewtwo"),
  // Not in the dex, wild or on the sheet: only the item drawer leads here (it holds a Potion in the wild).
  151: mon(151, "Mew", { types: ["Psychic"] }),
  // Only a trainer added while editing has it.
  25: mon(25, "Pikachu", { types: ["Electric"], learnset: [{ level: 1, move: move(22, "Vine Whip", 45) }] }),
};
const detailReads: number[] = [];
const moves: Record<number, MsMoveDetail> = { 10: move(10, "-", 10), 11: move(11, "???", 0), 22: move(22, "Vine Whip", 45), 33: move(33, "Tackle", 50) };

vi.mock("../pokeweb/mastersheetDocument", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../pokeweb/mastersheetDocument")>()),
  buildMastersheetDocument: () => doc,
  createMastersheetCatalog: () => ({ wildTableIds: () => [5, 6], encounter: (id: number) => ({ 5: seasonal, 6: offSheet })[id] }),
}));
vi.mock("../pokeweb/mastersheetDetails", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../pokeweb/mastersheetDetails")>()),
  mastersheetDexPokemonIds: () => [1, 2, 16, 133, 150],
  getMastersheetPokemonDetail: (_project: ProjectState, id: number) => {
    detailReads.push(id);
    return details[id];
  },
  getMastersheetMoveDetail: (_project: ProjectState, id: number) => moves[id],
  getMastersheetAbilityById: (_project: ProjectState, id: number) => ({ name: `Ability ${id}`, description: "" }),
  getMastersheetItemDetail: (_project: ProjectState, id: number) => ({ id, name: id === 17 ? "Potion" : "Master Ball", description: "" }),
  getMastersheetItemSources: () => new Map([[17, [{ kind: "mart", place: "Route 1 Mart", count: 1 }, { kind: "wild", place: "Mew", personalId: 151, count: 1 }]]]),
}));
vi.mock("../pokeweb/pokemonLabels", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../pokeweb/pokemonLabels")>()),
  findPokemonPersonalFormOwner: (_project: ProjectState, id: number) => (id === 900 ? { speciesId: 3, formIndex: 1, formSpriteOffset: 0 } : undefined),
}));

const { buildMastersheetBundle, bundleSplits, createMastersheetBundleBuilder, mastersheetBundleAssetKeys, mastersheetBundleJson, mastersheetBundleScript, readMastersheetBundle } = await import("../pokeweb/mastersheetBundle");
const { wildChoice } = await import("../../packages/mastersheet/src/app");

const names = (entries: Record<number, string>, length: number) => Object.assign(Array.from({ length }, () => ""), entries);
const project = (baseRom: string) => ({
  session: { baseRom, generation: "gen5" },
  narcs: { moves: { fileCount: 40 } },
  texts: {
    banks: {
      types: ["Normal", "Fire", "Water", "Grass"],
      pokedex: names({ 1: "Bulbasaur", 2: "Ivysaur", 3: "Venusaur", 16: "Pidgey", 25: "Pikachu", 133: "Eevee", 151: "Mew" }, 200),
      moves: names({ 10: "-", 11: "???", 22: "Vine Whip", 33: "Tackle" }, 40),
      abilities: names({ 47: "Thick Fat", 51: "Keen Eye", 65: "Overgrow", 145: "Big Pecks" }, 165),
      items: names({ 1: "Master Ball", 17: "Potion", 18: "-" }, 20),
    },
  },
}) as unknown as ProjectState;
const vanilla = { pokemon: { bulbasaur: [45, 49, 49, 65, 65, 45] }, moves: { tackle: [50, 100, 35], vinewhip: [35, 100, 35] } };

describe("mastersheet bundle", () => {
  const bundle = buildMastersheetBundle(project("BW2"), { vanilla });

  it("says which game it is and what the renderer must know about it", () => {
    expect(bundle.format).toBe("mastersheet");
    expect(bundle.version).toBe(1);
    expect(bundle.game).toEqual({ base: "BW2", generation: 5, rules: { categoryBy: "move", abilitySlots: [1, 2, "hidden"] } });
    expect(bundle.types.map((type) => type.name)).toEqual(["Normal", "Fire", "Water", "Grass"]);
  });

  it("keeps the sheet, with BW2's first splits wearing their leader portraits", () => {
    expect(bundle.sheet.title).toBe("Test Sheet");
    expect(bundle.sheet.splits.map((split) => split.leader)).toEqual([0, 1]);
    expect(buildMastersheetBundle(project("BW")).sheet.splits.map((split) => split.leader)).toEqual([undefined, undefined]);
    expect(bundle.highlights).toEqual({ changed: { Tackle: 1 } });
  });

  it("points a trainer's Pokémon at moves and abilities by ID", () => {
    expect(bundle.trainers[7]!.party[0]).toMatchObject({ name: "Bulbasaur", ability: "OVERGROW", abilityId: 65, moves: [33] });
  });

  it("turns seasons into groups, with no season on a table that's the same all year", () => {
    expect(bundle.encounters[5]!.groups.map((group) => [group.enc_type, group.rate, group.conditions])).toEqual([
      ["grass", 10, [{ kind: "season", label: "Spring" }]],
      ["grass", 5, [{ kind: "season", label: "Winter" }]],
    ]);
    expect(bundle.encounters[6]!.groups).toEqual([{ enc_type: "surf", label: "Surfing", rate: 4, conditions: [], slots: offSheet.seasons[0]!.methods[0]!.slots }]);
  });

  it("includes every Pokémon something points at, by evolution, Mega route and held item too", () => {
    expect(Object.keys(bundle.pokemon).map(Number).sort((a, b) => a - b)).toEqual([1, 2, 3, 16, 133, 150, 151, 900]);
    // Venusaur and its Mega are reachable but the dex keeps its own list, without a record named only by its number.
    expect(bundle.dex.pokemon).toEqual([1, 2, 16, 133]);
    expect(bundle.megaEvolutions).toEqual([{ from: 3, to: 900, trigger: "Holds Venusaurite" }]);
    expect(bundle.pokemon[900]).toMatchObject({ species: 3, form: 1, name: "Venusaur-Mega" });
  });

  it("writes learnsets and abilities by ID, with ability slots", () => {
    expect(bundle.pokemon[1]!.learnset).toEqual([[1, 33], [7, 10]]);
    expect(bundle.pokemon[1]!.evolutions).toEqual([{ targetId: 2, method: "Level 16" }]);
    expect(bundle.pokemon[16]!.abilities).toEqual([{ id: 51, slot: 1 }, { id: 145, slot: "hidden" }]);
  });

  it("keeps vanilla numbers only where the hack changed them", () => {
    expect(bundle.pokemon[1]!.vanilla).toEqual({ stats: { hp: 45, atk: 49, def: 49, spa: 65, spd: 65, spe: 45 } });
    expect(bundle.pokemon[2]!.vanilla).toBeUndefined();
    expect(bundle.moves[22]!.vanilla).toEqual({ power: 35, accuracy: 100, pp: 35 });
    expect(bundle.moves[33]!.vanilla).toBeUndefined();
    expect(buildMastersheetBundle(project("BW2")).pokemon[1]!.vanilla).toBeUndefined();
  });

  it("lists named moves, items and abilities in the dex, and keeps unnamed moves something uses", () => {
    expect(Object.keys(bundle.moves).map(Number)).toEqual([10, 22, 33]);
    expect(bundle.dex.moves).toEqual([22, 33]);
    expect(bundle.dex.items).toEqual([1, 17]);
    expect(bundle.items[17]).toEqual({ name: "Potion", description: "", sources: [{ kind: "mart", place: "Route 1 Mart", count: 1 }, { kind: "wild", place: "Mew", personalId: 151, count: 1 }] });
    expect(bundle.dex.abilities).toEqual([47, 51, 65, 145]);
  });

  it("names every image the renderer can ask for", () => {
    const keys = mastersheetBundleAssetKeys(bundle);
    expect(keys).toEqual(expect.arrayContaining([
      "pokemon/3-1.png", "icons/3-1.png", "items/17.png", "items/tm-fire.png", "trainers/3.png",
      // the table's first zone for the wild drawer, and the zone named like the page for the sheet
      "maps/zone-30.webp", "maps/zone-31.webp", "maps/zone-40.webp",
      "types/3.png", "categories/2.png", "ui/leader-1.png", "ui/mark-changed.png",
    ]));
    expect(keys.filter((key) => key.startsWith("scenes/"))).toEqual([]);
    // a form that shares its species' record, in a party and in a wild slot
    const formed = structuredClone(bundle);
    formed.trainers[7]!.party[0]!.form = 2;
    formed.encounters[6]!.groups[0]!.slots[0]!.form = 3;
    expect(mastersheetBundleAssetKeys(formed)).toEqual(expect.arrayContaining(["pokemon/1-2.png", "icons/16-3.png"]));
    // the move buttons' frames for an empty slot and each type, and the game's fonts
    expect(keys).toEqual(expect.arrayContaining(["ui/move-none-l.png", "ui/move-3-r.png", "fonts/gen5-text.ttf", "fonts/gen5-small-bold.ttf"]));
  });

  it("survives JSON and the script form, and refuses what it can't read", () => {
    const json = mastersheetBundleJson(bundle);
    expect(readMastersheetBundle(JSON.parse(json))).toEqual(bundle);
    const window: { mastersheetData?: unknown } = {};
    new Function("window", mastersheetBundleScript(bundle))(window);
    expect(window.mastersheetData).toEqual(bundle);
    expect(() => readMastersheetBundle({ format: "other" })).toThrow("isn't a mastersheet bundle");
    expect(() => readMastersheetBundle({ ...bundle, version: 2 })).toThrow("bundle version 2");
  });
});

describe("mastersheet bundle while the sheet is edited", () => {
  const withTrainer = (party: MsTrainer["party"]): MastersheetDocument => {
    const trainer = { ...joey, id: 8, name: "Ash", party };
    const page = doc.pages[0]!;
    return {
      ...doc,
      pages: [{ ...page, blocks: [...page.blocks, { kind: "trainer", trainerId: 8, role: "optional", notes: [], src: { start: 5, end: 6 } }] }],
      trainers: { ...doc.trainers, 8: trainer },
      pokemon: { ...doc.pokemon, 25: { personalId: 25 } },
    } as unknown as MastersheetDocument;
  };
  const pikachu = { ...joey.party[0]!, personalId: 25, species: 25, name: "Pikachu", ability: "STATIC", moves: [{ id: 11, name: "???" }], item: { id: 18, name: "-" } };

  it("reads the game's data once, and only what a change newly points at", () => {
    const builder = createMastersheetBundleBuilder(project("BW2"));
    const first = builder.build(doc);
    expect(builder.build(doc)).toBe(first);
    detailReads.length = 0;
    const next = builder.build(withTrainer([pikachu]));
    expect(detailReads).toEqual([25]);
    expect(next.trainers[8]!.party[0]).toMatchObject({ name: "Pikachu", moves: [11] });
    // the move and held item the new trainer has, though the dex doesn't list them
    expect(next.moves[11]).toMatchObject({ name: "???" });
    expect(next.dex.moves).toEqual([22, 33]);
    expect(next.items[18]).toMatchObject({ name: "Master Ball" });
    expect(next.dex.pokemon).toEqual([1, 2, 16, 25, 133]);
    expect(next.sheet.pages[0]!.blocks).toHaveLength(5);
  });

  it("adds vanilla numbers when they arrive, and drops them where nothing changed", () => {
    const builder = createMastersheetBundleBuilder(project("BW2"));
    const before = builder.build(doc);
    expect(before.pokemon[1]!.vanilla).toBeUndefined();
    builder.setVanilla(vanilla);
    const after = builder.build(doc);
    expect(after).not.toBe(before);
    expect(after.pokemon[1]!.vanilla).toEqual({ stats: { hp: 45, atk: 49, def: 49, spa: 65, spd: 65, spe: 45 } });
    expect(after.moves[22]!.vanilla).toEqual({ power: 35, accuracy: 100, pp: 35 });
    builder.setVanilla({ pokemon: { bulbasaur: [50, 49, 49, 65, 65, 45] }, moves: {} });
    const same = builder.build(doc);
    expect(same.pokemon[1]!.vanilla).toBeUndefined();
    expect(same.moves[22]!.vanilla).toBeUndefined();
  });

  it("gives every split in edit mode its leader portrait by position", () => {
    const splits = [split("a", "A"), split("b", "B")];
    expect(bundleSplits(project("BW2"), splits).map((entry) => entry.leader)).toEqual([0, 1]);
    expect(bundleSplits(project("HGSS"), splits).map((entry) => entry.leader)).toEqual([undefined, undefined]);
  });
});

describe("wild table tabs", () => {
  const slot = (name: string) => ({ personalId: 1, species: 1, form: 0, name, minLevel: 2, maxLevel: 3, chance: 100 });
  const group = (enc_type: string, label: string, conditions: Array<{ kind: string; label: string }>, name: string) => ({ enc_type, label, rate: 10, conditions, slots: [slot(name)] });
  // HGSS-like: grass differs by time of day, surfing doesn't.
  const table = {
    id: 1,
    name: "Route 29",
    zones: [],
    groups: [
      group("grass", "Grass", [{ kind: "time", label: "Morning" }], "Pidgey"),
      group("grass", "Grass", [{ kind: "time", label: "Night" }], "Hoothoot"),
      group("surf", "Surfing", [], "Tentacool"),
    ],
  };

  it("starts on each condition's first choice and the first method there", () => {
    const shown = wildChoice(table, undefined);
    expect([...shown.kinds]).toEqual([["time", ["Morning", "Night"]]]);
    expect(shown.conditions).toEqual({ time: "Morning" });
    expect(shown.methods.map((entry) => entry.enc_type)).toEqual(["grass", "surf"]);
    expect(shown.slots.map((entry) => entry.name)).toEqual(["Pidgey"]);
  });

  it("keeps a method that holds under every condition, and falls back when one isn't there", () => {
    expect(wildChoice(table, { method: "grass", conditions: { time: "Night" } }).slots.map((entry) => entry.name)).toEqual(["Hoothoot"]);
    expect(wildChoice(table, { method: "surf", conditions: { time: "Night" } }).slots.map((entry) => entry.name)).toEqual(["Tentacool"]);
    expect(wildChoice(table, { method: "rock_smash", conditions: { time: "Dusk" } })).toMatchObject({ conditions: { time: "Morning" }, method: { enc_type: "grass" } });
  });
});
