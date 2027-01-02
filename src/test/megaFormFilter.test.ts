import { describe, expect, it } from "vitest";
import { NARC } from "../nds/narc";
import { megaFormPersonalIds } from "../pokeweb/megaEditorModel";
import { createNarcStore, type ProjectState } from "../pokeweb/projectStore";
import { filterPokemon } from "../ui/pokemonInteractions";

// Personal records by species: form_id (the first form's record) and num_forms.
const personal: Record<number, { form_id: number; num_forms: number }> = {
  6: { form_id: 700, num_forms: 3 }, // Charizard, Mega X and Y
  26: { form_id: 710, num_forms: 2 }, // Raichu, one extra form
  212: { form_id: 0, num_forms: 1 }, // Scizor without forms
  700: { form_id: 0, num_forms: 1 },
  701: { form_id: 0, num_forms: 1 },
  710: { form_id: 0, num_forms: 1 },
};
const project = (routes: Array<{ species: number; trigger: number; sourceForm: number; targetForm: number }>) => {
  const store = createNarcStore("personal", "personal", 0, new NARC());
  for (const [index, raw] of Object.entries(personal)) {
    const id = Number(index);
    const bytes = Uint8Array.of(0);
    store.rawFiles[id] = bytes;
    store.records.set(id, { id, bytes, raw, readable: {} });
  }
  store.fileCount = store.rawFiles.length;
  return {
    session: { baseRom: "BW2", generation: "gen5" },
    codeInjection: { megaEvolution: { routes } },
    narcs: { personal: store },
    texts: { banks: {} },
    formats: {},
  } as unknown as ProjectState;
};

describe("Pokémon editor Megas filter", () => {
  it("lists the personal records the Mega routes lead to", () => {
    const ids = megaFormPersonalIds(project([
      { species: 6, trigger: 660, sourceForm: 0, targetForm: 1 },
      { species: 6, trigger: 661, sourceForm: 0, targetForm: 2 },
      { species: 26, trigger: 670, sourceForm: 0, targetForm: 1 },
      { species: 26, trigger: 671, sourceForm: 0, targetForm: 2 }, // a deleted form
      { species: 212, trigger: 694, sourceForm: 0, targetForm: 1 }, // no form records
      { species: 999, trigger: 700, sourceForm: 0, targetForm: 1 }, // not in the ROM
      { species: 6, trigger: 662, sourceForm: 1, targetForm: 0 }, // back to the base form
    ]));
    expect([...ids].sort((a, b) => a - b)).toEqual([700, 701, 710]);
    expect(megaFormPersonalIds(project([])).size).toBe(0);
  });

  it("shows only the Mega forms while it is on", () => {
    const root = { querySelectorAll: () => [6, 700, 701, 26, 710].map((id) => ({ dataset: { pokemonRow: String(id) }, style: { display: "" } })) };
    const visible = filterPokemon(root as unknown as HTMLElement, project([]), "", new Set(), new Set(), new Set([700, 701, 710]));
    expect(visible.map((row) => Number(row.dataset.pokemonRow))).toEqual([700, 701, 710]);
  });

  it("uses the source species' generation for Mega forms only", () => {
    const root = { querySelectorAll: () => [6, 700, 701, 26, 710].map((id) => ({ dataset: { pokemonRow: String(id) }, style: { display: "" } })) } as unknown as HTMLElement;
    const loaded = project([
      { species: 6, trigger: 660, sourceForm: 0, targetForm: 1 },
      { species: 6, trigger: 661, sourceForm: 0, targetForm: 2 },
    ]);
    expect(filterPokemon(root, loaded, "", new Set([1])).map((row) => Number(row.dataset.pokemonRow))).toEqual([6, 700, 701, 26]);
    expect(filterPokemon(root, loaded, "", new Set([6])).map((row) => Number(row.dataset.pokemonRow))).toEqual([710]);
    expect(filterPokemon(root, loaded, "", new Set([1]), new Set(), megaFormPersonalIds(loaded)).map((row) => Number(row.dataset.pokemonRow))).toEqual([700, 701]);
  });
});
