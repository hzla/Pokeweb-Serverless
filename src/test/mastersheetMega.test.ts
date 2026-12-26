import { describe, expect, it, vi } from "vitest";
import type { ProjectState } from "../pokeweb/projectStore";

// Personal records (form_id: the first form's record) and evolution records, by personal ID.
const personal: Record<number, { form_id: number; num_forms: number }> = {
  2: { form_id: 0, num_forms: 1 }, // Ivysaur
  3: { form_id: 843, num_forms: 2 }, // Venusaur and its Mega
  6: { form_id: 700, num_forms: 3 }, // Charizard, Mega X and Y
  386: { form_id: 685, num_forms: 2 }, // Deoxys
  647: { form_id: 705, num_forms: 2 }, // Keldeo
};
const evolutions: Record<number, Record<string, number>> = {
  2: { method_0: 4, target_0: 3, method_1: 4, target_1: 760 }, // a hack's species past 649, only an evolution leads to it
};
const owners: Record<number, { speciesId: number; formIndex: number }> = {
  843: { speciesId: 3, formIndex: 1 },
  700: { speciesId: 6, formIndex: 1 },
  701: { speciesId: 6, formIndex: 2 },
  685: { speciesId: 386, formIndex: 1 },
  705: { speciesId: 647, formIndex: 1 },
};
const records = new Set([1, 2, 3, 6, 386, 647, 650, 685, 700, 701, 705, 735, 760, 843]);

vi.mock("../pokeweb/projectStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../pokeweb/projectStore")>()),
  decodeRecord: (_project: ProjectState, narc: string, id: number) => {
    if (narc === "personal" && personal[id]) return { raw: personal[id] };
    if (narc === "evolutions") return { raw: evolutions[id] ?? {} };
    throw new Error(`No ${narc} record ${id}`);
  },
}));
vi.mock("../pokeweb/pokemonLabels", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../pokeweb/pokemonLabels")>()),
  findPokemonPersonalFormOwner: (_project: ProjectState, id: number) => owners[id] && { ...owners[id], formSpriteOffset: 0 },
  pokemonSpeciesLabel: (_project: ProjectState, id: number) => ({ 685: "Deoxys-Attack", 705: "Keldeo-Resolute", 843: "Venusaur Form 1" })[id] ?? `#${id}`,
}));
vi.mock("../pokeweb/pokemonModel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../pokeweb/pokemonModel")>()),
  getPokemonCount: () => 900,
  isPokemonPersonalRecord: (_project: ProjectState, id: number) => records.has(id),
  usesWhite2UpgradePokemonData: () => false,
  evolutionSlotCount: () => 7,
}));

const { mastersheetDexPokemonIds, mastersheetMegaEvolutions, mastersheetPartyMega, mastersheetPokemonRef } = await import("../pokeweb/mastersheetDetails");

const pokedex: string[] = [];
Object.assign(pokedex, { 1: "Bulbasaur", 2: "Ivysaur", 3: "Venusaur", 6: "Charizard", 386: "Deoxys", 647: "Keldeo", 650: "Egg", 685: "Egg", 735: "Venusaur-Mega", 760: "Ivysaur-Hisui", 843: "Venusaur" });
pokedex.length = 900;
const items: string[] = [];
Object.assign(items, { 124: "Mega Ring", 639: "Megatite", 660: "Charizardite X", 661: "Charizardite Y", 740: "Megite", 741: "Megite X", 742: "Megite Y" });
const project = {
  session: { baseRom: "BW2", generation: "gen5" },
  narcs: { evolutions: { rawFiles: Object.assign([], { 2: new Uint8Array(1) }) } },
  texts: { banks: { pokedex, items, moves: Object.assign([], { 548: "Secret Sword" }) } },
  codeInjection: {
    megaEvolution: {
      ringItem: 124,
      universalStones: 740,
      autoFoes: true,
      routes: [
        { species: 3, trigger: 639, sourceForm: 0, targetForm: 1, megaClass: 0 },
        { species: 6, trigger: 660, sourceForm: 0, targetForm: 1, megaClass: 2 },
        { species: 6, trigger: 661, sourceForm: 0, targetForm: 2, megaClass: 3 },
        { species: 647, trigger: 548, sourceForm: 0, targetForm: 1, moveTrigger: true },
      ],
    },
  },
} as unknown as ProjectState;

describe("mastersheet Pokémon names and Mega Evolution", () => {
  it("names a form by its species and form, from its Mega route when the name bank doesn't tell it apart", () => {
    expect(mastersheetPokemonRef(project, 843)).toEqual({ personalId: 843, species: 3, form: 1, name: "Venusaur-Mega" });
    expect(mastersheetPokemonRef(project, 700).name).toBe("Charizard-Mega-X");
    expect(mastersheetPokemonRef(project, 701).name).toBe("Charizard-Mega-Y");
    // A move route isn't a Mega Stone's; retail's "Egg" left at Deoxys' form isn't its name.
    expect(mastersheetPokemonRef(project, 705).name).toBe("Keldeo-Resolute");
    expect(mastersheetPokemonRef(project, 685).name).toBe("Deoxys-Attack");
    expect(mastersheetPokemonRef(project, 3)).toEqual({ personalId: 3, species: 3, form: 0, name: "Venusaur" });
  });

  it("lists species, their forms and evolution targets, not the Egg or form records no species owns", () => {
    expect(mastersheetDexPokemonIds(project)).toEqual([1, 2, 3, 6, 386, 647, 685, 700, 701, 705, 760, 843]);
  });

  it("describes Mega Evolution both ways, with universal stones", () => {
    const venusaur = mastersheetMegaEvolutions(project, 3);
    expect(venusaur.into.map((route) => [route.to.name, route.to.species, route.to.form, route.trigger])).toEqual([["Venusaur-Mega", 3, 1, "Holds Megatite"]]);
    expect(mastersheetMegaEvolutions(project, 843).from.map((route) => [route.from.name, route.trigger])).toEqual([["Venusaur", "Holds Megatite"]]);
    expect(mastersheetMegaEvolutions(project, 6).into.map((route) => route.trigger)).toEqual(["Holds Charizardite X or Megite X", "Holds Charizardite Y or Megite Y"]);
    expect(mastersheetMegaEvolutions(project, 647).into.map((route) => route.trigger)).toEqual(["Knows Secret Sword"]);
    expect(mastersheetMegaEvolutions(project, 2)).toEqual({ into: [], from: [] });
  });

  it("finds the Mega form a trainer's Pokémon changes into, as the game does", () => {
    const mega = (species: number, form: number, itemId?: number, moves: number[] = [], from = project) =>
      mastersheetPartyMega(from, { species, form, item: itemId === undefined ? undefined : { id: itemId, name: "" }, moves: moves.map((id) => ({ id, name: "" })) });
    expect(mega(3, 0, 639)).toBe(843);
    expect(mega(6, 0, 661)).toBe(701);
    // Megite X and Y fit any Pokémon with a Mega of that kind; plain Megite doesn't fit Charizard
    expect(mega(6, 0, 741)).toBe(700);
    expect(mega(6, 0, 740)).toBeUndefined();
    expect(mega(647, 0, undefined, [33, 548])).toBe(705);
    // no stone, another Pokémon's stone, already a Mega
    expect(mega(3, 0)).toBeUndefined();
    expect(mega(3, 0, 660)).toBeUndefined();
    expect(mega(3, 1, 639)).toBeUndefined();
    // a move's ID isn't an item's
    expect(mega(647, 0, 548)).toBeUndefined();

    const megaEvolution = project.codeInjection!.megaEvolution!;
    const playerOnly = { ...project, codeInjection: { megaEvolution: { ...megaEvolution, autoFoes: false } } } as ProjectState;
    expect(mega(3, 0, 639, [], playerOnly)).toBeUndefined();
    expect(mega(3, 0, 639, [], { ...project, codeInjection: {} } as ProjectState)).toBeUndefined();
  });
});
