import { describe, expect, it, vi } from "vitest";
import type { ProjectState } from "../pokeweb/projectStore";

// Personal records by species: form_id (the first form's record) and num_forms.
const personal: Record<number, { form_id: number; num_forms: number }> = {
  6: { form_id: 700, num_forms: 3 }, // Charizard, Mega X and Y
  26: { form_id: 710, num_forms: 2 }, // Raichu, one extra form
  212: { form_id: 0, num_forms: 1 }, // Scizor without forms
};
vi.mock("../pokeweb/projectStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../pokeweb/projectStore")>()),
  decodeRecord: (_project: ProjectState, narc: string, id: number) => {
    if (narc !== "personal" || !personal[id]) throw new Error(`No ${narc} record ${id}`);
    return { raw: personal[id] };
  },
}));

const { megaFormPersonalIds } = await import("../pokeweb/megaEditorModel");
const { filterPokemon } = await import("../ui/pokemonInteractions");

const project = (routes: Array<{ species: number; trigger: number; sourceForm: number; targetForm: number }>) =>
  ({ session: { baseRom: "BW2", generation: "gen5" }, codeInjection: { megaEvolution: { routes } } }) as unknown as ProjectState;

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
});
